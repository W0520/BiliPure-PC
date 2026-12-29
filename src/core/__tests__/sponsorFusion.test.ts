import { describe, expect, it } from "vitest";
import type { DanmakuItem, SponsorSegment } from "../../types/bilibili";
import {
  fuseSponsorSegments,
  mergeOverlappingSponsorSegments,
  resolveSponsorCategoryPolicies,
} from "../sponsorFusion";

const mkDm = (id: number, time: number, content: string): DanmakuItem => ({
  id: String(id),
  time,
  mode: 1,
  fontSize: 25,
  color: 0xffffff,
  colorHex: "#FFFFFF",
  content,
  ctime: 1700000000,
  weight: 5,
});

const defaultSettings = {
  sponsorBlockEnabled: true,
  sponsorBlockAutoSkip: true,
  sponsorCategories: ["sponsor", "selfpromo", "interaction", "intro", "outro"],
  sponsorAutoSkipCategories: ["sponsor"],
  skipIntroOutro: false,
  danmakuAirdropMode: "auto" as const,
  danmakuComplementEnabled: true,
};

describe("sponsorFusion 双引擎融合与策略", () => {
  it("BSB 优先命中并合并交叠区间", () => {
    const merged = mergeOverlappingSponsorSegments([
      { uuid: "a", category: "sponsor", actionType: "skip", startTime: 60, endTime: 120, source: "server" },
      { uuid: "b", category: "sponsor", actionType: "skip", startTime: 115, endTime: 145, source: "server" },
      { uuid: "c", category: "sponsor", actionType: "skip", startTime: 146, endTime: 155, source: "server" },
      { uuid: "d", category: "intro", actionType: "skip", startTime: 0, endTime: 18, source: "server" },
    ]);
    expect(merged).toHaveLength(2);
    expect(merged[0].startTime).toBe(0);
    expect(merged[1].startTime).toBe(60);
    expect(merged[1].endTime).toBe(155);
  });

  it("BSB 无命中时（如 404/超时）无缝降级弹幕引擎", () => {
    const dms = [
      mkDm(1, 200, "04:10 空降"),
      mkDm(2, 201, "04:10 是辆好车"),
      mkDm(3, 202, "省流 4分10秒"),
    ];
    const { segments, diagnostics } = fuseSponsorSegments({
      serverSegments: [],
      serverMeta: { status: "not_found", httpStatus: 404, elapsedMs: 120, detail: "HTTP 404" },
      danmakus: dms,
      durationSec: 600,
      settings: defaultSettings,
    });
    expect(segments).toHaveLength(1);
    expect(segments[0].source).toBe("danmaku");
    expect(segments[0].strategy).toBe("auto");
    expect(diagnostics.bsbStatus).toBe("not_found");
    expect(diagnostics.danmakuComplementedCount).toBe(1);
  });

  it("开启双引擎互补时，BSB 命中前段、弹幕可补充后段未覆盖区间", () => {
    const bsb: SponsorSegment[] = [
      { uuid: "s1", category: "sponsor", actionType: "skip", startTime: 30, endTime: 70, source: "server" },
    ];
    const dms = [
      mkDm(1, 30, "01:10 空降"),
      mkDm(2, 31, "01:10 好车"),
      mkDm(3, 32, "01:10 省流"),
      mkDm(4, 300, "06:00 空降"),
      mkDm(5, 301, "06:00 是个好产品"),
      mkDm(6, 302, "右右右 6分整"),
    ];
    const { segments, diagnostics } = fuseSponsorSegments({
      serverSegments: bsb,
      danmakus: dms,
      durationSec: 600,
      settings: { ...defaultSettings, danmakuComplementEnabled: true },
    });
    expect(segments).toHaveLength(2);
    expect(segments[0].source).toBe("server");
    expect(segments[1].source).toBe("danmaku");
    expect(diagnostics.danmakuComplementedCount).toBe(1);
  });

  it("被设为「忽略」的 BSB 类别不会反向阻断弹幕识别补充", () => {
    const bsb: SponsorSegment[] = [
      { uuid: "ign", category: "interaction", actionType: "skip", startTime: 195, endTime: 255, source: "server" },
    ];
    const dms = [
      mkDm(1, 200, "04:10 空降"),
      mkDm(2, 201, "04:10 好车"),
      mkDm(3, 202, "04:10 省流"),
    ];
    const { segments } = fuseSponsorSegments({
      serverSegments: bsb,
      danmakus: dms,
      durationSec: 600,
      settings: {
        ...defaultSettings,
        sponsorCategories: ["sponsor"], // interaction 被忽略
      },
    });
    expect(segments).toHaveLength(1);
    expect(segments[0].source).toBe("danmaku");
  });

  it("类别策略准确区分 auto / prompt / ignore", () => {
    const policies = resolveSponsorCategoryPolicies({
      sponsorBlockEnabled: true,
      sponsorBlockAutoSkip: true,
      sponsorCategories: ["sponsor", "selfpromo", "intro"],
      sponsorAutoSkipCategories: ["sponsor"],
      skipIntroOutro: true,
    });
    expect(policies.sponsor).toBe("auto");
    expect(policies.selfpromo).toBe("prompt");
    expect(policies.intro).toBe("auto");
    expect(policies.outro).toBe("auto");
    expect(policies.interaction).toBe("ignore");
  });

  it("四层优先级：AI 识广覆盖同区间氛围推测；低置信 AI 自动降级为 prompt", () => {
    const dms = [
      mkDm(1, 664, "bgm变化警觉！"),
      mkDm(2, 675, "要来了"),
      mkDm(3, 692, "恭喜接到大厂广子"),
      mkDm(4, 706, "感谢甲方催更"),
      mkDm(5, 765, "感谢金主"),
    ];
    const chapters = [
      { type: 2, from: 0, to: 769, content: "正片", imgUrl: "" },
      { type: 2, from: 769, to: 1200, content: "下一章", imgUrl: "" },
    ];
    const aiHighConf: SponsorSegment[] = [
      {
        uuid: "ai-670-769",
        category: "sponsor",
        actionType: "skip",
        startTime: 670,
        endTime: 769,
        source: "ai",
        confidence: 0.91,
        reason: "夸克软广",
      },
    ];
    const res1 = fuseSponsorSegments({
      serverSegments: [],
      aiSegments: aiHighConf,
      chapters,
      danmakus: dms,
      durationSec: 1200,
      settings: {
        ...defaultSettings,
        atmosphereSponsorMode: "prompt",
        aiSponsorEnabled: true,
        aiSponsorMode: "auto",
      },
    });
    expect(res1.segments).toHaveLength(1);
    expect(res1.segments[0].source).toBe("ai");
    expect(res1.segments[0].strategy).toBe("auto");
    expect(res1.diagnostics.atmosphereAcceptedCount).toBe(0);

    // 低置信 AI (< 0.70) 即使全局选了 auto 也保守降级为 prompt
    const resLow = fuseSponsorSegments({
      serverSegments: [],
      aiSegments: [{ ...aiHighConf[0], confidence: 0.62 }],
      chapters,
      danmakus: dms,
      durationSec: 1200,
      settings: {
        ...defaultSettings,
        atmosphereSponsorMode: "prompt",
        aiSponsorEnabled: true,
        aiSponsorMode: "auto",
      },
    });
    expect(resLow.segments).toHaveLength(1);
    expect(resLow.segments[0].source).toBe("ai");
    expect(resLow.segments[0].strategy).toBe("prompt");
  });

  it("无 BSB、无坐标、无 AI 时由氛围推测+章节边界兜底，且默认策略为 prompt", () => {
    const dms = [
      mkDm(1, 664, "bgm变化警觉！"),
      mkDm(2, 675, "要来力"),
      mkDm(3, 692, "大厂广子"),
      mkDm(4, 706, "感谢甲方"),
      mkDm(5, 765, "感谢金主"),
    ];
    const chapters = [
      { type: 2, from: 0, to: 769, content: "中世纪", imgUrl: "" },
      { type: 2, from: 769, to: 1200, content: "德意志东方神话", imgUrl: "" },
    ];
    const res = fuseSponsorSegments({
      serverSegments: [],
      chapters,
      danmakus: dms,
      durationSec: 1200,
      settings: {
        ...defaultSettings,
        atmosphereSponsorMode: "prompt",
        aiSponsorEnabled: false,
      },
    });
    expect(res.segments).toHaveLength(1);
    expect(res.segments[0].source).toBe("atmosphere");
    expect(res.segments[0].endTime).toBe(769);
    expect(res.segments[0].strategy).toBe("prompt");
  });
});
