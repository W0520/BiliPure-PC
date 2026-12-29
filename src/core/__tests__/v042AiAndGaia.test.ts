import { describe, expect, it } from "vitest";
import {
  BiliRiskVerifyError,
  DEFAULT_LOCAL_DATA,
  apiAiCompanionAsk,
  apiAiCompanionSummarize,
  apiOpenBiliVideoUrl,
  apiRegisterGaiaVgate,
  apiValidateGaiaVgate,
  extractRiskVerifyFromResponse,
  isBiliRiskVerifyError,
  validateBiliVideoUrlClient,
} from "../../services/api";
import { filterSettingsMenuGroups, findSettingsItemBySection } from "../../utils/settingsMenu";
import {
  formatOfficialAiSummaryText,
  selectHighlightDanmakus,
} from "../../utils/transcriptExport";
import type { DanmakuItem } from "../../types/bilibili";

describe("v0.4.2 AI 接口配置改名统一与伴读开关", () => {
  it("设置菜单保持 id=ai-translate，label 改为 AI 接口配置，并命中新增关键词", () => {
    const item = findSettingsItemBySection("ai-translate");
    expect(item.id).toBe("ai-translate");
    expect(item.label).toBe("AI 接口配置");
    expect(item.desc).toContain("伴读");
    expect(item.desc).toContain("翻译");
    expect(item.desc).toContain("识广");

    for (const kw of ["伴读", "Token", "识广", "Qwen", "Ollama", "字幕"]) {
      const groups = filterSettingsMenuGroups(kw);
      const ids = groups.flatMap((g) => g.items.map((i) => i.id));
      expect(ids, `关键词 "${kw}" 应命中 ai-translate`).toContain("ai-translate");
    }
  });

  it("DEFAULT_LOCAL_DATA.settings.aiCompanionEnabled 默认为 true，关闭时 Mock 门禁拦截", async () => {
    expect(DEFAULT_LOCAL_DATA.settings.aiCompanionEnabled).toBe(true);

    await expect(
      apiAiCompanionSummarize(
        {
          bvid: "BV1V042Gate",
          cid: 1001,
          title: "门禁测试",
          upName: "UP",
          durationSec: 60,
          cues: [{ from: 1, to: 4, content: "测试字幕" }],
        },
        true,
        true,
        false
      )
    ).rejects.toThrow("AI_COMPANION_DISABLED");

    await expect(
      apiAiCompanionAsk(
        {
          bvid: "BV1V042Gate",
          cid: 1001,
          title: "门禁测试",
          cues: [{ from: 1, to: 4, content: "测试字幕" }],
          history: [],
          question: "核心结论是什么？",
        },
        true,
        true,
        false
      )
    ).rejects.toThrow("AI_COMPANION_DISABLED");
  });
});

describe("v0.4.2 无软字幕 AI 伴读降级兜底与缓存隔离", () => {
  it("无字幕但有简介/章节/弹幕时返回 metadata_fallback，并与 subtitle 缓存隔离", async () => {
    const cues = [{ from: 5, to: 10, content: "真实字幕内容" }];

    // 1. 先生成无软字幕兜底版
    const fb1 = await apiAiCompanionSummarize(
      {
        bvid: "BV1V042Iso",
        cid: 2002,
        title: "无字幕视频",
        upName: "UP",
        durationSec: 120,
        cues: [],
        desc: "这是一段视频简介说明",
        chapters: [{ from: 12, to: 40, content: "开场背景" }],
        danmakuHighlights: [{ time: 20, content: "前方高能" }],
      },
      true,
      true,
      true
    );
    expect(fb1.sourceMode).toBe("metadata_fallback");
    expect(fb1.fromCache).toBe(false);
    expect(fb1.summaryMarkdown).toContain("无软字幕概览模式");

    // 2. 再次调用兜底版应命中缓存
    const fb2 = await apiAiCompanionSummarize(
      {
        bvid: "BV1V042Iso",
        cid: 2002,
        title: "无字幕视频",
        upName: "UP",
        durationSec: 120,
        cues: [],
        desc: "这是一段视频简介说明",
      },
      true,
      true,
      true
    );
    expect(fb2.fromCache).toBe(true);
    expect(fb2.sourceMode).toBe("metadata_fallback");

    // 3. 同一 bvid/cid 传入真实字幕时，不得串到兜底缓存
    const sub1 = await apiAiCompanionSummarize(
      {
        bvid: "BV1V042Iso",
        cid: 2002,
        title: "有字幕视频",
        upName: "UP",
        durationSec: 120,
        cues,
      },
      true,
      true,
      true
    );
    expect(sub1.sourceMode).toBe("subtitle");
    expect(sub1.fromCache).toBe(false);

    // 4. 无字幕追问也支持 metadata_fallback
    const askFb = await apiAiCompanionAsk(
      {
        bvid: "BV1V042Iso",
        cid: 2002,
        title: "无字幕视频",
        cues: [],
        history: [],
        question: "弹幕都在说什么？",
        danmakuHighlights: [{ time: 20, content: "前方高能" }],
      },
      true,
      true,
      true
    );
    expect(askFb.sourceMode).toBe("metadata_fallback");
    expect(askFb.answer).toContain("[00:20]");

    // 5. 字幕与四大兜底素材全空时报错
    await expect(
      apiAiCompanionSummarize(
        {
          bvid: "BV1V042Empty",
          cid: 2003,
          title: "空视频",
          upName: "UP",
          durationSec: 60,
          cues: [],
        },
        true,
        true,
        true
      )
    ).rejects.toThrow("暂无可用字幕");
  });

  it("selectHighlightDanmakus 与 formatOfficialAiSummaryText 正确去重抽样与截断", () => {
    const rawDanmakus: DanmakuItem[] = [
      { id: "1", time: 1, mode: 1, fontSize: 25, color: 0xffffff, colorHex: "#ffffff", content: "6", ctime: 1, weight: 5 },
      { id: "2", time: 5, mode: 1, fontSize: 25, color: 0xffffff, colorHex: "#ffffff", content: "高能来啦", ctime: 2, weight: 5 },
      { id: "3", time: 6, mode: 1, fontSize: 25, color: 0xffffff, colorHex: "#ffffff", content: "高能来啦", ctime: 3, weight: 5 },
      ...Array.from({ length: 80 }, (_, idx) => ({
        id: `d-${idx}`,
        time: 10 + idx * 2,
        mode: 1,
        fontSize: 25,
        color: 0xffffff,
        colorHex: "#ffffff",
        content: `弹幕切片_${idx}`,
        ctime: idx,
        weight: 5,
      })),
    ];
    const picked = selectHighlightDanmakus(rawDanmakus, 60);
    expect(picked.length).toBe(60);
    expect(picked.every((d) => d.content.length >= 2)).toBe(true);
    expect(picked[0].time).toBeLessThanOrEqual(picked[picked.length - 1].time);

    expect(formatOfficialAiSummaryText(null)).toBeUndefined();
    const formatted = formatOfficialAiSummaryText(
      {
        code: 0,
        model_result: {
          summary: "核心摘要".repeat(400),
          outline: [
            {
              title: "第一节",
              timestamp: 15,
              part_outline: [{ timestamp: 25, content: "子要点" }],
            },
          ],
        },
      },
      1500
    );
    expect(formatted).toBeDefined();
    expect(formatted!.length).toBeLessThanOrEqual(1500);
  });
});

describe("v0.4.2 B 站 Gaia 风控解析与白名单校验", () => {
  it("extractRiskVerifyFromResponse 与 BiliRiskVerifyError 正确识别 -401 / -352 风控", () => {
    expect(extractRiskVerifyFromResponse({ code: 0, data: {} })).toBeNull();
    expect(extractRiskVerifyFromResponse({ code: -101, message: "未登录" })).toBeNull();

    const risk401 = extractRiskVerifyFromResponse({
      code: -401,
      message: "非法访问",
      data: {
        ga_data: {
          risk_level: 2,
          decisions: ["verify_captcha_level2"],
          decision_ctx: { v_voucher: "voucher_mock_401" },
        },
      },
    });
    expect(risk401).not.toBeNull();
    expect(risk401!.needRiskVerify).toBe(true);
    expect(risk401!.vVoucher).toBe("voucher_mock_401");
    expect(risk401!.riskLevel).toBe(2);

    const err = new BiliRiskVerifyError("非法访问 (code: -401)", risk401!);
    expect(isBiliRiskVerifyError(err)).toBe(true);
    expect(isBiliRiskVerifyError(new Error("普通错误"))).toBe(false);

    const risk352 = extractRiskVerifyFromResponse({
      code: -352,
      message: "风控校验失败",
      data: { v_voucher: "voucher_mock_352" },
    });
    expect(risk352?.vVoucher).toBe("voucher_mock_352");
  });

  it("Mock 模式下 register / validate 闭环与视频页白名单校验", async () => {
    const reg = await apiRegisterGaiaVgate("voucher_mock", true);
    expect(reg.verifyType).toBe("geetest");
    expect(reg.token).toBeTruthy();

    await expect(
      apiValidateGaiaVgate({ token: "", challenge: "c", validate: "v", seccode: "s" }, true)
    ).rejects.toThrow("不完整");

    const val = await apiValidateGaiaVgate(
      { token: reg.token, challenge: "c", validate: "v", seccode: "s|jordan" },
      true
    );
    expect(val.valid).toBe(true);
    expect(val.gaiaVtoken).toBeTruthy();

    expect(validateBiliVideoUrlClient("https://www.bilibili.com/video/BV1xx411c7mD?p=2")).toBe(
      "https://www.bilibili.com/video/BV1xx411c7mD?p=2"
    );
    await expect(
      apiOpenBiliVideoUrl("https://www.bilibili.com/video/BV1xx411c7mD", true)
    ).resolves.toBeUndefined();
    expect(() => validateBiliVideoUrlClient("https://evil.com/video/BV1xx411c7mD")).toThrow();
    expect(() =>
      validateBiliVideoUrlClient("https://www.bilibili.com/video/BV1xx411c7mD?p=1&x=2")
    ).toThrow();
  });
});
