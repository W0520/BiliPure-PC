import { describe, expect, it } from "vitest";
import type { DanmakuItem, SponsorSegment } from "../../types/bilibili";
import {
  detectDanmakuAirdrops,
  detectDanmakuAirdropsWithDebug,
  extractTargetTimesFromText,
  normalizeAirdropText,
} from "../../utils/danmakuAirdrop";
import {
  SponsorSkipGuard,
  evaluateAutoSkipDecision,
} from "../../utils/sponsorSkipGuard";

function mk(id: string | number, time: number, content: string): DanmakuItem {
  return {
    id: String(id),
    time,
    mode: 1,
    fontSize: 25,
    color: 0xffffff,
    colorHex: "#FFFFFF",
    content,
    ctime: 1700000000,
    weight: 5,
  };
}

describe("danmakuAirdrop 全格式时间解析与边界归一化", () => {
  it("01. 全角数字、全角冒号与全角空格归一化", () => {
    expect(normalizeAirdropText("　０３：２０　　是辆好车 ")).toBe("03:20 是辆好车");
  });

  it("02. 标准冒号 MM:SS 解析", () => {
    expect(extractTargetTimesFromText("07:45 空降", false).map((x) => x.targetTime)).toEqual([465]);
  });

  it("03. 全角冒号解析", () => {
    expect(extractTargetTimesFromText("０３：２０ 是辆好车", true).map((x) => x.targetTime)).toEqual([200]);
  });

  it("04. 时分秒 HH:MM:SS 解析", () => {
    expect(extractTargetTimesFromText("1:03:20 空降指挥部", true).map((x) => x.targetTime)).toEqual([3800]);
  });

  it("05. 中文 X分Y秒 解析", () => {
    expect(extractTargetTimesFromText("1分23秒正片开始", true).map((x) => x.targetTime)).toEqual([83]);
  });

  it("06. 中文 X分Y（无秒字）解析", () => {
    expect(extractTargetTimesFromText("7分45空降", false).map((x) => x.targetTime)).toEqual([465]);
  });

  it("07. 中文 X分半 解析", () => {
    expect(extractTargetTimesFromText("空降2分半", true).map((x) => x.targetTime)).toEqual([150]);
  });

  it("08. 中文 X小时Y分半 解析", () => {
    expect(extractTargetTimesFromText("1小时2分半 回来", true).map((x) => x.targetTime)).toEqual([3750]);
  });

  it("09. 中文 X分整 解析", () => {
    expect(extractTargetTimesFromText("恰饭结束 3分整", true).map((x) => x.targetTime)).toEqual([180]);
  });

  it("10. 英文 1m23s 解析", () => {
    expect(extractTargetTimesFromText("skip to 1m23s", true).map((x) => x.targetTime)).toEqual([83]);
  });

  it("11. 英文 1h02m15s 解析", () => {
    expect(extractTargetTimesFromText("空降 1h02m15s", true).map((x) => x.targetTime)).toEqual([3735]);
  });

  it("12. 英文 1m23 无 s（仅在空降语境下解析）", () => {
    expect(extractTargetTimesFromText("空降 1m23", true).map((x) => x.targetTime)).toEqual([83]);
    expect(extractTargetTimesFromText("身高 1m23", false)).toEqual([]);
  });

  it("13. 撇号格式 1'23\" 解析", () => {
    expect(extractTargetTimesFromText("空降 1'23\"", true).map((x) => x.targetTime)).toEqual([83]);
  });

  it("14. 点分格式 空降1.23 解析", () => {
    expect(extractTargetTimesFromText("空降1.23", true).map((x) => x.targetTime)).toEqual([83]);
  });

  it("15. 紧凑数字格式 空降320 解析", () => {
    expect(extractTargetTimesFromText("空降320", true).map((x) => x.targetTime)).toEqual([200]);
  });

  it("16. 工程黑话 1040工程 解析", () => {
    expect(extractTargetTimesFromText("1040工程", true).map((x) => x.targetTime)).toEqual([640]);
  });

  it("17. 非时间小数/金额/版本号/倍数拦截", () => {
    for (const bad of ["v3.20 好产品", "售价3.20元 好车", "提升了3.20倍 好产品", "3.20% 空降"]) {
      expect(extractTargetTimesFromText(bad, true)).toEqual([]);
    }
  });

  it("18. 常见玩梗数字与年份拦截", () => {
    for (const bad of ["233", "666", "888", "999", "1145", "1949", "2026"]) {
      expect(extractTargetTimesFromText(bad, false)).toEqual([]);
    }
  });
});

describe("danmakuAirdrop 双向时间窗口聚类与抗噪", () => {
  it("19. 丢弃倒跳 target <= send + 5s", () => {
    const dms = [
      mk(1, 100, "空降 01:30"),
      mk(2, 100, "空降 01:44"),
      mk(3, 101, "好车 01:45"),
      mk(4, 102, "课代表 01:45"),
    ];
    expect(detectDanmakuAirdrops(dms, 600)).toHaveLength(0);
  });

  it("20. 放行 8s 短口播指路弹幕（满足 target > send + 5s）", () => {
    const dms = [
      mk(1, 200, "空降 03:28"),
      mk(2, 200.5, "好产品 03:28"),
      mk(3, 201, "右右右 03:28"),
    ];
    const segs = detectDanmakuAirdrops(dms, 600);
    expect(segs).toHaveLength(1);
    expect(segs[0].endTime).toBe(208);
  });

  it("21. 丢弃超出视频总时长的目标时间", () => {
    const dms = [
      mk(1, 500, "空降 12:00"),
      mk(2, 502, "好车 12:00"),
      mk(3, 504, "右拐 12:00"),
    ];
    expect(detectDanmakuAirdrops(dms, 600)).toHaveLength(0);
  });

  it("22. 丢弃单次异常超长跨度 (> 300s)", () => {
    const dms = [
      mk(1, 10, "空降 10:00"),
      mk(2, 12, "好车 10:00"),
      mk(3, 14, "右拐 10:00"),
    ];
    expect(detectDanmakuAirdrops(dms, 1200)).toHaveLength(0);
  });

  it("23. 提前 50s 的孤立弹幕不得分裂广告开头密集主簇", () => {
    const dms = [
      mk("early", 120, "空降 03:40"), // 提前 60s 的孤立点
      mk("m1", 180, "03:40 是辆好车"),
      mk("m2", 181, "空降 3分40秒"),
      mk("m3", 182, "右右右 03:40 省流"),
      mk("m4", 184, "感谢指路 3:41"),
    ];
    const segs = detectDanmakuAirdrops(dms, 900);
    expect(segs).toHaveLength(1);
    expect(segs[0].startTime).toBeGreaterThanOrEqual(178);
    expect(segs[0].endTime).toBeGreaterThanOrEqual(220);
    expect(segs[0].endTime).toBeLessThanOrEqual(221);
  });

  it("24. 高播放量视频伴随大量 00:00 刷屏时，高共识强信号好车/好产品仍不得被误杀", () => {
    const filler = Array.from({ length: 1500 }, (_, i) => mk(`f${i}`, (i * 0.6) % 900, `普通弹幕 ${i}`));
    const zeroSpam = Array.from({ length: 12 }, (_, i) => mk(`z${i}`, 300 + i * 0.5, "00:00"));
    const real = [
      mk("r1", 301, "06:30 是辆好车"),
      mk("r2", 302, "是个好产品 06:30"),
      mk("r3", 303, "右右右 6分半"),
      mk("r4", 304, "免广告 06:30"),
    ];
    const segs = detectDanmakuAirdrops([...filler, ...zeroSpam, ...real], 900);
    expect(segs).toHaveLength(1);
    expect(segs[0].endTime).toBe(390);
  });

  it("25. 高播放量无正向语义的玩梗（跳伞2:00）必须拦截", () => {
    const filler = Array.from({ length: 1200 }, (_, i) => mk(`g${i}`, (i * 0.17) % 210, `高能 ${i}`));
    const trolls = [
      mk("t1", 66, "跳伞00:00"),
      mk("t2", 67, "跳伞2：00"),
      mk("t3", 68, "跳楼00:00"),
      mk("t4", 70, "跳伞2：00"),
      mk("t5", 72, "00:00"),
      mk("t6", 74, "跳伞2：00"),
    ];
    expect(detectDanmakuAirdrops([...filler, ...trolls], 213)).toHaveLength(0);
  });

  it("26. 报时/歌词/单曲循环弹幕必须拦截", () => {
    const dms = [
      mk(1, 30, "北京时间 02:30 空降"),
      mk(2, 31, "现在是 02:30 空降"),
      mk(3, 32, "单曲循环 02:30 空降"),
      mk(4, 33, "歌词 02:30 空降"),
    ];
    expect(detectDanmakuAirdrops(dms, 600)).toHaveLength(0);
  });

  it("27. 强指挥部词不被弱情绪词「笑死」误杀", () => {
    const dms = [
      mk(1, 100, "笑死 03:20 空降指挥部"),
      mk(2, 101, "高能 03:20 是辆好车"),
      mk(3, 102, "名场面 03:20 省流"),
    ];
    const segs = detectDanmakuAirdrops(dms, 600);
    expect(segs).toHaveLength(1);
    expect(segs[0].endTime).toBe(200);
  });

  it("28. 低播放量稀疏视频单条强语义标准时间弹幕降级为 prompt 提示", () => {
    const filler = Array.from({ length: 80 }, (_, i) => mk(`l${i}`, i * 5, `观众评论 ${i}`));
    const single = mk("s1", 120, "03:00 是辆好车");
    const dbg = detectDanmakuAirdropsWithDebug([...filler, single], 600, {
      expectedTotalDanmaku: 81,
    });
    expect(dbg.segments).toHaveLength(1);
    expect(dbg.segments[0].recommendedAction).toBe("prompt");
    expect(dbg.segments[0].endTime).toBe(180);
  });

  it("29. 高热预期视频缺佐证时不得放行单条弹幕", () => {
    const single = mk("s1", 120, "03:00 是辆好车");
    const dbg = detectDanmakuAirdropsWithDebug([single], 600, {
      expectedTotalDanmaku: 5000,
    });
    expect(dbg.segments).toHaveLength(0);
  });

  it("30. 重叠/相邻的多个恰饭聚类区间应合并为平滑跳转段", () => {
    const dms = [
      mk(1, 100, "空降 02:30"),
      mk(2, 101, "好车 02:30"),
      mk(3, 102, "省流 02:30"),
      mk(4, 152, "空降 03:20"),
      mk(5, 153, "好产品 03:20"),
      mk(6, 154, "右右右 03:20"),
    ];
    const segs = detectDanmakuAirdrops(dms, 600);
    expect(segs).toHaveLength(1);
    expect(segs[0].endTime).toBe(200);
    expect(segs[0].evidenceCount).toBe(6);
  });

  it("31. 空弹幕列表返回安全空结果", () => {
    const dbg = detectDanmakuAirdropsWithDebug([], 600);
    expect(dbg.segments).toEqual([]);
    expect(dbg.scannedDanmakuCount).toBe(0);
  });
});

describe("SponsorSkipGuard 防死循环与豁免状态机", () => {
  const baseSettings = {
    sponsorBlockEnabled: true,
    sponsorBlockAutoSkip: true,
    sponsorCategories: ["sponsor", "selfpromo", "intro", "outro"],
    sponsorAutoSkipCategories: ["sponsor"],
    skipIntroOutro: false,
    danmakuAirdropMode: "auto" as const,
  };

  const seg: SponsorSegment = {
    uuid: "dm-100-160",
    category: "sponsor",
    actionType: "skip",
    startTime: 100,
    endTime: 160,
    source: "danmaku",
  };

  it("32. 首次进入未处理区间触发自动跳过", () => {
    const guard = new SponsorSkipGuard();
    const d = evaluateAutoSkipDecision({
      currentTime: 101,
      duration: 600,
      segments: [seg],
      guard,
      mediaReady: true,
      isSeeking: false,
      settings: baseSettings,
    });
    expect(d.action).toBe("skip");
  });

  it("33. 已跳过片段即使 UUID 漂移也不得二次跳出", () => {
    const guard = new SponsorSkipGuard();
    guard.mark(seg, "auto_skipped");
    const drifted = { ...seg, uuid: "dm-102-162", startTime: 102, endTime: 162 };
    const d = evaluateAutoSkipDecision({
      currentTime: 105,
      duration: 600,
      segments: [drifted],
      guard,
      mediaReady: true,
      isSeeking: false,
      settings: baseSettings,
    });
    expect(d.action).toBe("none");
    if (d.action === "none") expect(d.reason).toBe("already_handled");
  });

  it("34. 用户手动拖回或撤回后严禁再次强制弹出", () => {
    const guard = new SponsorSkipGuard();
    guard.markAtTime([seg], 115, "user_seeked");
    const d1 = evaluateAutoSkipDecision({
      currentTime: 118,
      duration: 600,
      segments: [seg],
      guard,
      mediaReady: true,
      isSeeking: false,
      settings: baseSettings,
    });
    expect(d1.action).toBe("none");

    guard.reset();
    guard.mark(seg, "user_undone");
    const d2 = evaluateAutoSkipDecision({
      currentTime: 103,
      duration: 600,
      segments: [seg],
      guard,
      mediaReady: true,
      isSeeking: false,
      settings: baseSettings,
    });
    expect(d2.action).toBe("none");
  });

  it("35. recommendedAction/strategy 为 prompt 时不触发自动跳过", () => {
    const guard = new SponsorSkipGuard();
    const promptSeg: SponsorSegment = { ...seg, recommendedAction: "prompt", strategy: "prompt" };
    const d = evaluateAutoSkipDecision({
      currentTime: 105,
      duration: 600,
      segments: [promptSeg],
      guard,
      mediaReady: true,
      isSeeking: false,
      settings: baseSettings,
    });
    expect(d.action).toBe("none");
    if (d.action === "none") expect(d.reason).toBe("prompt_only");
  });

  it("36. mediaReady 为 false 时不得提前写入跳过决策", () => {
    const guard = new SponsorSkipGuard();
    const d = evaluateAutoSkipDecision({
      currentTime: 105,
      duration: 600,
      segments: [seg],
      guard,
      mediaReady: false,
      isSeeking: false,
      settings: baseSettings,
    });
    expect(d.action).toBe("none");
    if (d.action === "none") expect(d.reason).toBe("media_not_ready");
  });
});
