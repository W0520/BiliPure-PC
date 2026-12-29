import { describe, expect, it } from "vitest";
import { apiAiCompanionAsk, apiAiCompanionSummarize } from "../../services/api";
import type { SubtitleCue } from "../../types/bilibili";
import {
  exportSubtitlesToSrt,
  exportSubtitlesToTxt,
  filterSubtitleCues,
  formatSrtTimestamp,
  formatTxtTimestamp,
  isAiCompanionConfigured,
  isKeylessLocalLoopbackUrl,
  parseTimestampAnchors,
  sanitizeExportFilename,
  splitTextByKeyword,
} from "../../utils/transcriptExport";

describe("v0.4.0-w2 字幕导出格式化（.srt / .txt）", () => {
  it("SRT 时间戳支持常规、跨小时、毫秒进位与非法值钳制", () => {
    expect(formatSrtTimestamp(0)).toBe("00:00:00,000");
    expect(formatSrtTimestamp(-5)).toBe("00:00:00,000");
    expect(formatSrtTimestamp(Number.NaN)).toBe("00:00:00,000");
    expect(formatSrtTimestamp(65.345)).toBe("00:01:05,345");
    expect(formatSrtTimestamp(59.9996)).toBe("00:01:00,000");
    expect(formatSrtTimestamp(3599.9999)).toBe("01:00:00,000");
    expect(formatSrtTimestamp(3723.08)).toBe("01:02:03,080");
  });

  it("exportSubtitlesToSrt 正确处理空数组、to < from 钳制与多行字幕", () => {
    expect(exportSubtitlesToSrt([])).toBe("");
    const cues: SubtitleCue[] = [
      { from: 1.2, to: 3.45, content: "第一句\r\n换行" },
      { from: 3599.9999, to: 3590, content: "跨小时且结束时间倒挂" },
    ];
    const srt = exportSubtitlesToSrt(cues);
    expect(srt).toBe(
      "1\n00:00:01,200 --> 00:00:03,450\n第一句\n换行\n\n" +
        "2\n01:00:00,000 --> 01:00:00,000\n跨小时且结束时间倒挂"
    );
  });

  it("TXT 时间戳与 exportSubtitlesToTxt 支持跨小时、换行清洗与空字幕", () => {
    expect(formatTxtTimestamp(0)).toBe("00:00");
    expect(formatTxtTimestamp(125.9)).toBe("02:05");
    expect(formatTxtTimestamp(3661)).toBe("01:01:01");
    expect(exportSubtitlesToTxt([])).toBe("");

    const txt = exportSubtitlesToTxt([
      { from: 12.5, to: 15, content: "你好\n  世界" },
      { from: 3665, to: 3670, content: "一小时后" },
    ]);
    expect(txt).toBe("[00:12] 你好 世界\n[01:01:05] 一小时后");
  });

  it("sanitizeExportFilename 去除非法字符、尾随点空格并限制长度", () => {
    expect(sanitizeExportFilename('a<b>c:d"e/f\\g|h?i*j... ')).toBe("a_b_c_d_e_f_g_h_i_j");
    expect(sanitizeExportFilename("   ...")).toBe("subtitles");
    expect(sanitizeExportFilename("长".repeat(120)).length).toBe(80);
  });
});

describe("v0.4.0-w2 文稿搜索高亮与时间锚点解析", () => {
  const sampleCues: SubtitleCue[] = [
    { from: 0, to: 4, content: "欢迎使用 BiliPure PC" },
    { from: 5, to: 9, content: "使用 regex (a+b)* 匹配关键词" },
    { from: 10, to: 14, content: "第三句纯文本" },
  ];

  it("忽略大小写过滤并保留原始索引", () => {
    expect(filterSubtitleCues(sampleCues, "  ")).toHaveLength(3);
    const hits = filterSubtitleCues(sampleCues, "bilipure");
    expect(hits).toHaveLength(1);
    expect(hits[0].index).toBe(0);
    expect(filterSubtitleCues(sampleCues, "(a+b)*")).toHaveLength(1);
    expect(filterSubtitleCues(sampleCues, "不存在")).toEqual([]);
  });

  it("splitTextByKeyword 安全处理正则元字符", () => {
    const parts = splitTextByKeyword("测试 (a+b)* 和 (A+B)*", "(a+b)*");
    expect(parts.filter((p) => p.match).map((p) => p.text)).toEqual(["(a+b)*", "(A+B)*"]);
    expect(splitTextByKeyword("原样文本", "")).toEqual([{ text: "原样文本", match: false }]);
  });

  it("parseTimestampAnchors 解析 [mm:ss]、[HH:MM:SS] 与独立时间戳并忽略非法时间/URL", () => {
    const tokens = parseTimestampAnchors(
      "详见 [01:23] 与 01:02:03，访问 https://example.com:8080/a，忽略 [12:99] 和 02:70:10"
    );
    const anchors = tokens
      .filter((t) => t.type === "timestamp")
      .map((t) => ({ value: t.value, seconds: t.seconds }));
    expect(anchors).toEqual([
      { value: "01:23", seconds: 83 },
      { value: "01:02:03", seconds: 3723 },
    ]);
  });
});

describe("v0.4.0-w2 BYOK 配置态检测与 Mock 降级行为", () => {
  it("严格区分无 Key 外网与无 Key 本地回环", () => {
    expect(isKeylessLocalLoopbackUrl("http://localhost:11434/v1")).toBe(true);
    expect(isKeylessLocalLoopbackUrl("http://127.0.0.1:8000/v1")).toBe(true);
    expect(isKeylessLocalLoopbackUrl("http://user:pass@127.0.0.1:8000/v1")).toBe(false);
    expect(isKeylessLocalLoopbackUrl("http://127.0.0.1.evil.com/v1")).toBe(false);
    expect(isKeylessLocalLoopbackUrl("http://192.168.1.5:8000/v1")).toBe(false);

    expect(isAiCompanionConfigured("https://api.deepseek.com/v1", "")).toBe(false);
    expect(isAiCompanionConfigured("https://api.deepseek.com/v1", "sk-demo-key")).toBe(true);
    expect(isAiCompanionConfigured("http://api.deepseek.com/v1", "sk-demo-key")).toBe(false);
    expect(isAiCompanionConfigured("http://127.0.0.1:11434/v1", "")).toBe(true);
    expect(isAiCompanionConfigured("", "sk-demo-key")).toBe(false);
  });

  it("Mock 模式下支持无 Key 阻断、空字幕拦截、500 字上限与缓存/6 轮历史限制", async () => {
    const cues: SubtitleCue[] = [
      { from: 5, to: 10, content: "本地代理解决防盗链问题" },
      { from: 25, to: 30, content: "DPAPI 加密保存 API Key" },
    ];

    await expect(
      apiAiCompanionSummarize(
        {
          bvid: "BV1Mock001",
          cid: 101,
          title: "演示",
          upName: "UP",
          durationSec: 60,
          cues,
        },
        true,
        false
      )
    ).rejects.toThrow("NO_API_KEY");

    await expect(
      apiAiCompanionSummarize(
        {
          bvid: "BV1Mock002",
          cid: 102,
          title: "空字幕",
          upName: "UP",
          durationSec: 60,
          cues: [],
        },
        true,
        true
      )
    ).rejects.toThrow("暂无可用字幕");

    const s1 = await apiAiCompanionSummarize(
      {
        bvid: "BV1Mock003",
        cid: 103,
        title: "架构拆解",
        upName: "UP",
        durationSec: 60,
        cues,
      },
      true,
      true
    );
    expect(s1.fromCache).toBe(false);
    expect(s1.summaryMarkdown).toContain("[00:05]");

    const s2 = await apiAiCompanionSummarize(
      {
        bvid: "BV1Mock003",
        cid: 103,
        title: "架构拆解",
        upName: "UP",
        durationSec: 60,
        cues,
      },
      true,
      true
    );
    expect(s2.fromCache).toBe(true);

    const s3 = await apiAiCompanionSummarize(
      {
        bvid: "BV1Mock003",
        cid: 103,
        title: "架构拆解",
        upName: "UP",
        durationSec: 60,
        cues,
        forceRefresh: true,
      },
      true,
      true
    );
    expect(s3.fromCache).toBe(false);

    await expect(
      apiAiCompanionAsk(
        {
          bvid: "BV1Mock003",
          cid: 103,
          title: "架构拆解",
          cues,
          history: [],
          question: "问".repeat(501),
        },
        true,
        true
      )
    ).rejects.toThrow("500");

    const longHistory = Array.from({ length: 16 }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: `msg-${i}`,
    }));
    const askRes = await apiAiCompanionAsk(
      {
        bvid: "BV1Mock003",
        cid: 103,
        title: "架构拆解",
        cues,
        history: longHistory,
        question: "DPAPI",
      },
      true,
      true
    );
    expect(askRes.historyUsed).toBe(12);
    expect(askRes.answer).toContain("[00:25]");
  });
});
