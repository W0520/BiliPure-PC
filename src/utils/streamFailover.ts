import type { VideoCodecKind } from "../services/mpdBuilder";
import { extractSafeHost, redactUrlToken } from "./format";

export const STARTUP_TIMEOUT_MS = 6000;
export const MAX_PLAYURL_REFRESH = 1;
export const MAX_TOTAL_FAILOVER_ATTEMPTS = 12;

export type PlaybackErrorCategory =
  | "http_403"
  | "http_410"
  | "http_status"
  | "timeout"
  | "tls"
  | "network"
  | "decode"
  | "unsupported"
  | "unknown";

export type FailedTrackKind = "video" | "audio" | "both";

export interface PlaybackErrorInfo {
  category: PlaybackErrorCategory;
  statusCode?: number;
  failedTrack: FailedTrackKind;
  failedHost: string;
  label: string;
  detail: string;
  isAuthExpired: boolean;
  isDecodeError: boolean;
}

export interface ClassifyPlaybackErrorInput {
  source: "dash" | "native" | "timeout" | "playurl" | "empty";
  event?: any;
  nativeErrorCode?: number;
  nativeErrorMessage?: string;
  rawMessage?: string;
  activeVideoHost?: string;
  activeAudioHost?: string;
  activeCodecKind?: VideoCodecKind;
  videoChunksLoaded?: number;
  audioChunksLoaded?: number;
  hasBufferedData?: boolean;
}

export interface FailoverState {
  playMode: "dash" | "mp4" | "local" | "mock";
  activeCodecKind: VideoCodecKind;
  failedCodecs: VideoCodecKind[];
  hasAvcFallback: boolean;
  videoCandidateIdx: number;
  videoCandidateCount: number;
  audioCandidateIdx: number;
  audioCandidateCount: number;
  mp4CandidateIdx: number;
  mp4CandidateCount: number;
  playUrlRefreshCount: number;
  canRefreshPlayUrl: boolean;
  totalAttempts: number;
  sawAuthError: boolean;
  sawNonAuthError: boolean;
  consecutiveNetworkFailures?: number;
  currentVideoHostIsOfficial?: boolean;
}

export type FailoverDecision =
  | { action: "fallback_h264"; excludeCodecs: VideoCodecKind[]; toast: string }
  | { action: "switch_dash_candidate"; nextVideoIdx: number; nextAudioIdx: number }
  | { action: "switch_to_mp4"; nextMp4Idx: number; toast: string }
  | { action: "switch_mp4_candidate"; nextMp4Idx: number }
  | { action: "refresh_playurl"; toast: string }
  | { action: "fatal"; error: PlaybackErrorInfo };

function normalizeTrack(mediaType?: string): FailedTrackKind {
  const lower = (mediaType || "").toLowerCase();
  if (lower.includes("audio")) return "audio";
  if (lower.includes("video")) return "video";
  return "both";
}

function resolveFallbackHost(
  track: FailedTrackKind,
  rawUrl: string | undefined,
  activeVideoHost: string,
  activeAudioHost: string
): string {
  const fromUrl = extractSafeHost(rawUrl);
  if (fromUrl) return fromUrl;
  if (track === "audio") return activeAudioHost || activeVideoHost || "";
  if (track === "video") return activeVideoHost || "";
  return activeVideoHost || activeAudioHost || "";
}

function extractHttpStatus(ev: any, msgLower: string): number | undefined {
  const candidates = [
    ev?.error?.data?.response?.status,
    ev?.error?.data?.request?.responsecode,
    ev?.event?.request?.status,
    ev?.request?.responsecode,
    ev?.response?.status,
  ];
  for (const c of candidates) {
    if (typeof c === "number" && c >= 100 && c <= 599) {
      return c;
    }
  }
  const m = msgLower.match(/\b(?:http|status)\s*[:=]?\s*(403|404|410|412|429|500|502|503|504)\b/i);
  if (m) return Number(m[1]);
  return undefined;
}

function sanitizeDetail(text: string): string {
  return redactUrlToken(text)
    .replace(/(SESSDATA|bili_jct|DedeUserID|sign|signature|upsig|uparams|key)=[^&\s"']*/gi, "$1=***")
    .trim()
    .slice(0, 180);
}

/**
 * 将 dashjs 错误事件、HTMLVideoElement MediaError 或 6 秒起播超时精确归类，并输出严格脱敏的诊断结构。
 */
export function classifyPlaybackError(input: ClassifyPlaybackErrorInput): PlaybackErrorInfo {
  const activeVideoHost = input.activeVideoHost || "";
  const activeAudioHost = input.activeAudioHost || "";

  if (input.source === "timeout") {
    const vChunks = input.videoChunksLoaded || 0;
    const aChunks = input.audioChunksLoaded || 0;
    const hasBuf = Boolean(input.hasBufferedData);
    const codec = input.activeCodecKind || "avc";

    // 精简版 Windows 常见现象：已收到视频数据或有缓冲但 6 秒仍无解码帧 → 视为解码器不支持/黑屏卡死
    if ((vChunks > 0 || hasBuf) && codec !== "avc") {
      return {
        category: "decode",
        failedTrack: "video",
        failedHost: activeVideoHost,
        label: "解码器不支持（起播黑屏/卡缓冲）",
        detail: `${codec.toUpperCase()} 流已拉取数据但 6 秒内未输出解码帧`,
        isAuthExpired: false,
        isDecodeError: true,
      };
    }

    let failedTrack: FailedTrackKind = "both";
    if (vChunks === 0 && aChunks > 0) failedTrack = "video";
    else if (vChunks > 0 && aChunks === 0) failedTrack = "audio";

    return {
      category: "timeout",
      failedTrack,
      failedHost: resolveFallbackHost(failedTrack, undefined, activeVideoHost, activeAudioHost),
      label: "连接超时 (6s)",
      detail:
        failedTrack === "audio"
          ? "音频轨 6 秒内未收到首帧数据"
          : failedTrack === "video"
          ? "视频轨 6 秒内未收到首帧数据"
          : "6 秒内未收到有效音视频首帧数据",
      isAuthExpired: false,
      isDecodeError: false,
    };
  }

  if (input.source === "empty") {
    const detail = sanitizeDetail(input.rawMessage || "未获取到可播放的音视频流地址");
    return {
      category: "unsupported",
      failedTrack: "both",
      failedHost: activeVideoHost,
      label: "无可用播放流",
      detail,
      isAuthExpired: false,
      isDecodeError: false,
    };
  }

  if (input.source === "playurl") {
    const raw = input.rawMessage || "获取播放地址失败";
    const lower = raw.toLowerCase();
    const statusCode = extractHttpStatus(undefined, lower);
    if (statusCode === 403) {
      return {
        category: "http_403",
        statusCode: 403,
        failedTrack: "both",
        failedHost: "api.bilibili.com",
        label: "HTTP 403",
        detail: sanitizeDetail(raw),
        isAuthExpired: true,
        isDecodeError: false,
      };
    }
    if (statusCode === 410) {
      return {
        category: "http_410",
        statusCode: 410,
        failedTrack: "both",
        failedHost: "api.bilibili.com",
        label: "HTTP 410",
        detail: sanitizeDetail(raw),
        isAuthExpired: true,
        isDecodeError: false,
      };
    }
    const isTimeout = lower.includes("timeout") || lower.includes("timed out") || raw.includes("超时");
    const isTls =
      lower.includes("certificate") ||
      lower.includes("tls") ||
      lower.includes("ssl") ||
      raw.includes("证书");
    return {
      category: isTimeout ? "timeout" : isTls ? "tls" : "network",
      statusCode,
      failedTrack: "both",
      failedHost: "api.bilibili.com",
      label: isTimeout ? "连接超时" : isTls ? "证书校验失败" : "播放接口请求失败",
      detail: sanitizeDetail(raw),
      isAuthExpired: false,
      isDecodeError: false,
    };
  }

  if (input.source === "native") {
    const code = input.nativeErrorCode;
    const rawMsg = input.nativeErrorMessage || input.rawMessage || "";
    const host = activeVideoHost;
    if (code === 3) {
      return {
        category: "decode",
        failedTrack: "video",
        failedHost: host,
        label: "解码器不支持 (MEDIA_ERR=3)",
        detail: sanitizeDetail(rawMsg || "原生视频解码器报错 (MEDIA_ERR_DECODE)"),
        isAuthExpired: false,
        isDecodeError: true,
      };
    }
    if (code === 4) {
      return {
        category: "unsupported",
        failedTrack: "video",
        failedHost: host,
        label: "格式/编码不支持 (MEDIA_ERR=4)",
        detail: sanitizeDetail(rawMsg || "当前环境不支持此视频流格式 (MEDIA_ERR_SRC_NOT_SUPPORTED)"),
        isAuthExpired: false,
        isDecodeError: true,
      };
    }
    if (code === 2) {
      return {
        category: "network",
        failedTrack: "both",
        failedHost: host,
        label: "网络加载中断 (MEDIA_ERR=2)",
        detail: sanitizeDetail(rawMsg || "媒体流网络传输中断 (MEDIA_ERR_NETWORK)"),
        isAuthExpired: false,
        isDecodeError: false,
      };
    }
    return {
      category: "unknown",
      failedTrack: "both",
      failedHost: host,
      label: code ? `播放错误 (MEDIA_ERR=${code})` : "播放错误",
      detail: sanitizeDetail(rawMsg || "未知原生播放器错误"),
      isAuthExpired: false,
      isDecodeError: false,
    };
  }

  // source === "dash"
  const ev = input.event;
  const errObj = ev?.error;
  const rawTrack =
    ev?.error?.data?.request?.mediaType ||
    ev?.mediaType ||
    ev?.request?.mediaType ||
    ev?.error?.data?.request?._stream ||
    ev?.event?.mediaType;
  const failedTrack = normalizeTrack(typeof rawTrack === "string" ? rawTrack : undefined);
  const reqUrl =
    ev?.error?.data?.request?.url ||
    ev?.error?.data?.request?.actualurl ||
    ev?.event?.url ||
    ev?.request?.url ||
    undefined;

  const responseText =
    typeof ev?.error?.data?.response === "string"
      ? ev.error.data.response
      : typeof ev?.error?.data?.response?.responseText === "string"
      ? ev.error.data.response.responseText
      : typeof ev?.event?.request?.responseText === "string"
      ? ev.event.request.responseText
      : "";

  const errMsg = [
    typeof errObj === "string" ? errObj : errObj?.message,
    typeof ev?.event === "string" ? ev.event : "",
    responseText.slice(0, 240),
    input.rawMessage || "",
  ]
    .filter(Boolean)
    .join(" | ");
  const lower = errMsg.toLowerCase();

  const statusCode = extractHttpStatus(ev, lower);
  const failedHost = resolveFallbackHost(failedTrack, reqUrl, activeVideoHost, activeAudioHost);

  // 27/28 为 dashjs APPEND_ERROR_CODE / REMOVE_ERROR_CODE，或 mediasource/capability 报错
  const dashCode = typeof errObj === "object" && typeof errObj?.code === "number" ? errObj.code : undefined;
  const isMseDecode =
    dashCode === 27 ||
    errObj === "capability" ||
    errObj === "mediasource" ||
    lower.includes("append") ||
    lower.includes("sourcebuffer") ||
    lower.includes("codec") ||
    lower.includes("decoder") ||
    lower.includes("mediasource") ||
    lower.includes("notsupportederror") ||
    lower.includes("decode");

  if (statusCode === 403) {
    return {
      category: "http_403",
      statusCode: 403,
      failedTrack,
      failedHost,
      label: "HTTP 403",
      detail: sanitizeDetail(errMsg || "CDN 拒绝访问或签名已失效 (403)"),
      isAuthExpired: true,
      isDecodeError: false,
    };
  }
  if (statusCode === 410) {
    return {
      category: "http_410",
      statusCode: 410,
      failedTrack,
      failedHost,
      label: "HTTP 410",
      detail: sanitizeDetail(errMsg || "CDN 链接已过期失效 (410)"),
      isAuthExpired: true,
      isDecodeError: false,
    };
  }
  if (statusCode === 504 || lower.includes("[timeout]") || lower.includes("timeout") || lower.includes("timed out")) {
    return {
      category: "timeout",
      statusCode,
      failedTrack,
      failedHost,
      label: statusCode === 504 ? "连接超时 (HTTP 504)" : "连接超时",
      detail: sanitizeDetail(errMsg || "上游 CDN 节点响应超时"),
      isAuthExpired: false,
      isDecodeError: false,
    };
  }
  if (
    lower.includes("[tls_error]") ||
    lower.includes("certificate") ||
    lower.includes("tls") ||
    lower.includes("ssl") ||
    lower.includes("schannel") ||
    lower.includes("x509")
  ) {
    return {
      category: "tls",
      statusCode,
      failedTrack,
      failedHost,
      label: "证书校验失败",
      detail: sanitizeDetail(errMsg || "TLS/SSL 证书校验失败"),
      isAuthExpired: false,
      isDecodeError: false,
    };
  }
  if (isMseDecode) {
    return {
      category: "decode",
      statusCode,
      failedTrack: failedTrack === "both" ? "video" : failedTrack,
      failedHost,
      label: "解码器不支持",
      detail: sanitizeDetail(errMsg || "MSE 缓冲区追加或解码失败"),
      isAuthExpired: false,
      isDecodeError: true,
    };
  }
  if (statusCode) {
    return {
      category: "http_status",
      statusCode,
      failedTrack,
      failedHost,
      label: `HTTP ${statusCode}`,
      detail: sanitizeDetail(errMsg || `上游 CDN 返回 HTTP ${statusCode}`),
      isAuthExpired: false,
      isDecodeError: false,
    };
  }
  if (lower.includes("[connect_error]") || lower.includes("network") || lower.includes("failed to load") || errObj === "download") {
    return {
      category: "network",
      failedTrack,
      failedHost,
      label: "网络连接失败",
      detail: sanitizeDetail(errMsg || "音视频分片加载失败"),
      isAuthExpired: false,
      isDecodeError: false,
    };
  }

  return {
    category: "unknown",
    failedTrack,
    failedHost,
    label: "播放异常",
    detail: sanitizeDetail(errMsg || "未知 DASH 播放错误"),
    isAuthExpired: false,
    isDecodeError: false,
  };
}

/**
 * 纯函数故障切换决策器：
 * 1. 总重试次数硬上限防死循环；
 * 2. 运行时解码失败立即降级 H.264；
 * 3. DASH 视频轨 / 音频轨独立推进备用线路；
 * 4. 所有候选线路均返回 403/410 时最多允许重新请求一次 playurl；
 * 5. 最终尝试 H.264 与 MP4 兜底流，全部失败后返回 fatal 停止转圈。
 */
export function decideNextFailoverStep(
  state: FailoverState,
  error: PlaybackErrorInfo
): FailoverDecision {
  if (state.totalAttempts >= MAX_TOTAL_FAILOVER_ATTEMPTS) {
    return { action: "fatal", error };
  }

  const canFallbackToH264 =
    state.playMode === "dash" &&
    state.activeCodecKind !== "avc" &&
    state.hasAvcFallback &&
    !state.failedCodecs.includes("avc");

  // 解码器错误 / 精简版 Windows 起播黑屏卡死 → 立即降级至 H.264
  if (error.isDecodeError && canFallbackToH264) {
    return {
      action: "fallback_h264",
      excludeCodecs: Array.from(new Set<VideoCodecKind>([...state.failedCodecs, "av1", "hevc"])),
      toast: `当前 ${state.activeCodecKind.toUpperCase()} 解码异常，已自动切换至 H.264（AVC）重试`,
    };
  }

  // 连续 2 次官方节点 tls/network/timeout 失败且已有 MP4 兜底时，更快收敛到 MP4 兜底轨避免干等
  const isConnFailure =
    error.category === "tls" ||
    error.category === "network" ||
    error.category === "timeout";
  if (
    state.playMode === "dash" &&
    state.mp4CandidateCount > 0 &&
    isConnFailure &&
    (state.consecutiveNetworkFailures ?? 0) >= 1 &&
    (state.currentVideoHostIsOfficial || state.videoCandidateIdx >= 1) &&
    !canFallbackToH264
  ) {
    return {
      action: "switch_to_mp4",
      nextMp4Idx: 0,
      toast: "连续多个节点连接失败，已自动切换 MP4 兜底流重试",
    };
  }

  // DASH 双轨独立切线（视频或音频任一轨道失败只推进对应轨道，双轨超时同时推进未耗尽轨道）
  if (state.playMode === "dash") {
    const canNextVideo = state.videoCandidateIdx + 1 < state.videoCandidateCount;
    const canNextAudio = state.audioCandidateIdx + 1 < state.audioCandidateCount;

    if (error.failedTrack === "audio" && canNextAudio) {
      return {
        action: "switch_dash_candidate",
        nextVideoIdx: state.videoCandidateIdx,
        nextAudioIdx: state.audioCandidateIdx + 1,
      };
    }
    if (error.failedTrack === "video" && canNextVideo) {
      return {
        action: "switch_dash_candidate",
        nextVideoIdx: state.videoCandidateIdx + 1,
        nextAudioIdx: state.audioCandidateIdx,
      };
    }
    if (error.failedTrack === "both" && (canNextVideo || canNextAudio)) {
      return {
        action: "switch_dash_candidate",
        nextVideoIdx: canNextVideo ? state.videoCandidateIdx + 1 : state.videoCandidateIdx,
        nextAudioIdx: canNextAudio ? state.audioCandidateIdx + 1 : state.audioCandidateIdx,
      };
    }
  }

  // MP4 兜底候选切换
  if (state.playMode === "mp4" && state.mp4CandidateIdx + 1 < state.mp4CandidateCount) {
    return {
      action: "switch_mp4_candidate",
      nextMp4Idx: state.mp4CandidateIdx + 1,
    };
  }

  const allFailuresAuthExpired =
    (state.sawAuthError || error.isAuthExpired) &&
    !state.sawNonAuthError &&
    error.isAuthExpired;

  // 若全部候选地址均返回 403 / 410，允许重新请求一次 playurl 刷新签名（严禁无限刷新）
  if (
    allFailuresAuthExpired &&
    state.canRefreshPlayUrl &&
    state.playUrlRefreshCount < MAX_PLAYURL_REFRESH
  ) {
    return {
      action: "refresh_playurl",
      toast: "播放链接已失效 (403/410)，正在自动刷新播放地址重试...",
    };
  }

  // 非解码错误导致当前编码全部节点失败时，也尝试降级至 H.264 节点池
  if (canFallbackToH264) {
    return {
      action: "fallback_h264",
      excludeCodecs: Array.from(new Set<VideoCodecKind>([...state.failedCodecs, "av1", "hevc"])),
      toast: `当前 ${state.activeCodecKind.toUpperCase()} 线路不可用，已自动切换至 H.264（AVC）重试`,
    };
  }

  // DASH 彻底耗尽后尝试单文件 MP4 兜底
  if (state.playMode === "dash" && state.mp4CandidateCount > 0) {
    return {
      action: "switch_to_mp4",
      nextMp4Idx: 0,
      toast: "DASH 线路全部失败，已自动切换 MP4 兼容流重试",
    };
  }

  return { action: "fatal", error };
}

export interface BufferingNodeProgress {
  attempt: number;
  total: number;
  host: string;
  codecLabel: string;
}

/**
 * 格式化「正在缓冲加载视频流...」下方的脱敏节点重试进度文案。
 */
export function formatBufferingProgressText(progress: BufferingNodeProgress | null): string {
  if (!progress) return "";
  const safeHost = progress.host || "未知节点";
  const countPart = progress.total > 0 ? `正在尝试节点 ${progress.attempt}/${progress.total}` : "正在连接节点";
  return `${countPart}（${safeHost} · ${progress.codecLabel}）`;
}
