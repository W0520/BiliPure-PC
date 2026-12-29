//! Whisper 语音转写配置判定与字幕轨注入纯工具函数

import type {
  AppSettings,
  SubtitleMeta,
  WhisperLanguage,
  WhisperTranscriptResult,
} from "../types/bilibili";
import { isKeylessLocalLoopbackUrl } from "./transcriptExport";

export const WHISPER_TRACK_LAN = "whisper-local";
export const WHISPER_TRACK_ID = 98001;
export const DEFAULT_WHISPER_MODEL = "whisper-1";

export function normalizeWhisperLanguage(raw?: string): WhisperLanguage {
  const lower = (raw ?? "").trim().toLowerCase();
  if (lower === "zh" || lower === "zh-cn" || lower === "zh-hans" || lower === "zh-tw" || lower === "zh-hant") {
    return "zh";
  }
  if (lower === "en" || lower === "en-us" || lower === "en-gb") {
    return "en";
  }
  if (lower === "ja" || lower === "jp" || lower === "ja-jp") {
    return "ja";
  }
  return "auto";
}

export function normalizeWhisperModel(raw?: string): string {
  const trimmed = (raw ?? "").trim();
  return trimmed || DEFAULT_WHISPER_MODEL;
}

export interface WhisperConfigStatus {
  configured: boolean;
  mode: "dedicated" | "shared" | "loopback" | "unconfigured";
  effectiveBaseUrl: string;
  usesSharedKey: boolean;
}

/**
 * 与后端 whisper_asr::resolve_whisper_config 保持 100% 一致：
 * - whisperBaseUrl 留空时回退复用 subtitleTranslateBaseUrl（且 whisperApiKey 留空时回退共享 Key）；
 * - whisperBaseUrl 非空时仅使用独立 whisperApiKey，绝不把主 AI Key 发往自定义域名；
 * - 仅无 Key 本地回环地址（http://localhost / http://127.0.0.1）免 Key 放行。
 */
export function getWhisperConfigStatus(
  settings: Pick<
    AppSettings,
    | "subtitleTranslateBaseUrl"
    | "subtitleTranslateApiKey"
    | "whisperBaseUrl"
    | "whisperApiKey"
  >
): WhisperConfigStatus {
  const rawWhisperBase = (settings.whisperBaseUrl ?? "").trim();
  const rawWhisperKey = (settings.whisperApiKey ?? "").trim();
  const sharedBase = (settings.subtitleTranslateBaseUrl ?? "").trim();
  const sharedKey = (settings.subtitleTranslateApiKey ?? "").trim();

  const isDedicatedBase = rawWhisperBase.length > 0;
  const effBase = isDedicatedBase ? rawWhisperBase : sharedBase;
  const usesSharedKey = !isDedicatedBase && rawWhisperKey.length === 0 && sharedKey.length > 0;
  const effKey = isDedicatedBase ? rawWhisperKey : rawWhisperKey || sharedKey;

  if (!effBase) {
    return {
      configured: false,
      mode: "unconfigured",
      effectiveBaseUrl: "",
      usesSharedKey: false,
    };
  }

  let parsedProtocol = "";
  try {
    parsedProtocol = new URL(effBase).protocol;
  } catch {
    return {
      configured: false,
      mode: "unconfigured",
      effectiveBaseUrl: effBase,
      usesSharedKey: false,
    };
  }

  if (effKey.length === 0) {
    if (isKeylessLocalLoopbackUrl(effBase)) {
      return {
        configured: true,
        mode: "loopback",
        effectiveBaseUrl: effBase,
        usesSharedKey: false,
      };
    }
    return {
      configured: false,
      mode: "unconfigured",
      effectiveBaseUrl: effBase,
      usesSharedKey: false,
    };
  }

  if (parsedProtocol !== "https:" && !isKeylessLocalLoopbackUrl(effBase)) {
    return {
      configured: false,
      mode: "unconfigured",
      effectiveBaseUrl: effBase,
      usesSharedKey: false,
    };
  }

  return {
    configured: true,
    mode: isDedicatedBase || rawWhisperKey.length > 0 ? "dedicated" : "shared",
    effectiveBaseUrl: effBase,
    usesSharedKey,
  };
}

export function buildWhisperSubtitleTrack(result: WhisperTranscriptResult): SubtitleMeta {
  return {
    id: WHISPER_TRACK_ID,
    lan: WHISPER_TRACK_LAN,
    lan_doc: result.fromCache ? "AI 语音转写 (本地缓存)" : "AI 语音转写",
    subtitle_url: `whisper://${result.bvid}/${result.cid}`,
    isWhisper: true,
    cues: result.cues,
    isComplete: true,
  };
}

export function mergeWhisperTrackIntoSubtitles(
  officialSubtitles: SubtitleMeta[],
  whisperTrack: SubtitleMeta | null
): SubtitleMeta[] {
  const base = (officialSubtitles || []).filter(
    (s) => !s.isWhisper && s.lan !== WHISPER_TRACK_LAN
  );
  if (!whisperTrack || !whisperTrack.cues?.length) {
    return base;
  }
  return [...base, whisperTrack];
}
