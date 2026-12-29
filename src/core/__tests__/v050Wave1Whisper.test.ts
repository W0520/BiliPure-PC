import { describe, expect, it } from "vitest";
import {
  DEFAULT_LOCAL_DATA,
  apiExportBackup,
  apiGetCachedWhisperTranscript,
  apiListenWhisperProgress,
  apiTranscribeVideoAudio,
} from "../../services/api";
import type { SubtitleMeta, WhisperTranscribeProgressEvent } from "../../types/bilibili";
import { humanizeBiliError } from "../../utils/biliError";
import { redactDiagnosticText } from "../../utils/diagnostics";
import {
  WHISPER_TRACK_LAN,
  buildWhisperSubtitleTrack,
  getWhisperConfigStatus,
  mergeWhisperTrackIntoSubtitles,
} from "../../utils/whisper";

describe("v0.5.0-w1 Whisper 配置判定与轨道注入", () => {
  it("准确区分未配置、复用共享 Key、独立配置与本地回环免 Key", () => {
    // 1. 默认无 Key 公网地址 -> unconfigured
    const def = getWhisperConfigStatus(DEFAULT_LOCAL_DATA.settings);
    expect(def.configured).toBe(false);
    expect(def.mode).toBe("unconfigured");

    // 2. 仅填共享 AI Key，Whisper 留空 -> shared
    const shared = getWhisperConfigStatus({
      subtitleTranslateBaseUrl: "https://api.deepseek.com/v1",
      subtitleTranslateApiKey: "sk-shared-123456",
      whisperBaseUrl: "",
      whisperApiKey: "",
    });
    expect(shared.configured).toBe(true);
    expect(shared.mode).toBe("shared");
    expect(shared.usesSharedKey).toBe(true);

    // 3. 填了独立 whisperBaseUrl 但未填 whisperApiKey -> 绝不串用共享 Key
    const isolated = getWhisperConfigStatus({
      subtitleTranslateBaseUrl: "https://api.deepseek.com/v1",
      subtitleTranslateApiKey: "sk-shared-should-not-leak",
      whisperBaseUrl: "https://api.openai.com/v1",
      whisperApiKey: "",
    });
    expect(isolated.configured).toBe(false);
    expect(isolated.mode).toBe("unconfigured");

    // 4. 独立公网 URL + 独立 Key -> dedicated
    const dedicated = getWhisperConfigStatus({
      subtitleTranslateBaseUrl: "https://api.deepseek.com/v1",
      subtitleTranslateApiKey: "",
      whisperBaseUrl: "https://api.openai.com/v1",
      whisperApiKey: "sk-whisper-own-12345",
    });
    expect(dedicated.configured).toBe(true);
    expect(dedicated.mode).toBe("dedicated");
    expect(dedicated.usesSharedKey).toBe(false);

    // 5. 无 Key 本地回环 -> loopback
    const loopback = getWhisperConfigStatus({
      subtitleTranslateBaseUrl: "https://api.deepseek.com/v1",
      subtitleTranslateApiKey: "",
      whisperBaseUrl: "http://127.0.0.1:8000/v1",
      whisperApiKey: "",
    });
    expect(loopback.configured).toBe(true);
    expect(loopback.mode).toBe("loopback");
  });

  it("正确将转写轨道合并进字幕列表并去重替换", () => {
    const track = buildWhisperSubtitleTrack({
      bvid: "BV1WhisperDemo",
      cid: 1001,
      model: "whisper-1",
      language: "zh",
      cues: [{ from: 0, to: 2.5, content: "转写第一句" }],
      updatedAt: 1700000000,
      fromCache: true,
    });
    expect(track.lan).toBe(WHISPER_TRACK_LAN);
    expect(track.lan_doc).toContain("本地缓存");
    expect(track.isWhisper).toBe(true);

    // 无官方字幕时注入为唯一轨
    const mergedEmpty = mergeWhisperTrackIntoSubtitles([], track);
    expect(mergedEmpty).toHaveLength(1);
    expect(mergedEmpty[0].lan).toBe(WHISPER_TRACK_LAN);

    // 有官方字幕时共存，且重新转写时替换旧 Whisper 轨
    const official: SubtitleMeta[] = [
      { id: 1, lan: "ai-zh", lan_doc: "中文（自动生成）", subtitle_url: "https://aisubtitle.hdslb.com/a.json" },
      { id: 98001, lan: WHISPER_TRACK_LAN, lan_doc: "旧转写", subtitle_url: "whisper://old", isWhisper: true, cues: [{ from: 0, to: 1, content: "旧" }] },
    ];
    const merged = mergeWhisperTrackIntoSubtitles(official, track);
    expect(merged).toHaveLength(2);
    expect(merged[0].lan).toBe("ai-zh");
    expect(merged[1].cues?.[0].content).toBe("转写第一句");
  });

  it("诊断脱敏与备份导出剥离 whisperApiKey", async () => {
    const raw =
      "whisper_api_key=wk_secret_abc whisperApiKey: wk_secret_xyz host=my-asr.internal.local";
    const safe = redactDiagnosticText(raw, ["my-asr.internal.local"]);
    expect(safe).not.toContain("wk_secret_abc");
    expect(safe).not.toContain("wk_secret_xyz");
    expect(safe).not.toContain("my-asr.internal.local");

    const data = structuredClone(DEFAULT_LOCAL_DATA);
    data.settings.whisperApiKey = "sk-whisper-backup-must-strip";
    const exported = await apiExportBackup(data);
    expect(exported).not.toContain("sk-whisper-backup-must-strip");
  });

  it("Mock 模式下支持未配置拦截、进度事件派发与本地缓存命中", async () => {
    await expect(
      apiTranscribeVideoAudio("BV1MockBlocked", 2001, false, true, false)
    ).rejects.toThrow("WHISPER_NO_API_KEY");

    const stages: string[] = [];
    const hasWindow = typeof window !== "undefined";
    let unlisten: (() => void) | null = null;
    if (hasWindow) {
      unlisten = await apiListenWhisperProgress((evt: WhisperTranscribeProgressEvent) => {
        if (evt.bvid === "BV1MockOk" && evt.cid === 2002) {
          stages.push(evt.stage);
        }
      });
    }

    const res = await apiTranscribeVideoAudio("BV1MockOk", 2002, false, true, true);
    expect(res.cues.length).toBeGreaterThan(0);
    expect(res.fromCache).toBe(false);

    if (hasWindow) {
      expect(stages).toEqual(["downloading", "compressing", "transcribing", "done"]);
      unlisten?.();
    }

    const cached = await apiGetCachedWhisperTranscript("BV1MockOk", 2002, true);
    expect(cached).not.toBeNull();
    expect(cached?.fromCache).toBe(true);
    expect(cached?.cues.length).toBe(res.cues.length);
  });

  it("Whisper 404 端点错误经 humanizeBiliError 映射后完整展示且命中设置引导条件", () => {
    const backendErr =
      "WHISPER_UNSUPPORTED_ENDPOINT: 当前 AI 接口不支持 OpenAI 兼容语音转写端点 (/audio/transcriptions, HTTP 404)。DeepSeek / 百炼等聊天接口默认不提供该路径，请在「设置 → AI 接口配置 → 语音转写」中单独填写兼容服务（如硅基流动、Groq、OpenAI 或本机 Faster-Whisper）。";
    const friendly = humanizeBiliError(backendErr);
    expect(friendly.code).toBe(404);
    expect(friendly.title).toContain("语音转写");
    expect(friendly.title).not.toContain("下架");
    expect(friendly.message.length).toBeLessThanOrEqual(260);
    expect(friendly.message).toContain("/audio/transcriptions");
    expect(friendly.message).toContain("单独填写");
  });
});
