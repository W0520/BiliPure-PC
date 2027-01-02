//! 前端脱敏工具与版本/诊断报告生成（纯本地，零网络请求）

import type { DiagnosticReport, FfmpegStatus } from "../services/api";

const SENSITIVE_KEY_PATTERN =
  /\b(SESSDATA|bili_jct|DedeUserID__ckMd5|DedeUserID|bili_ticket|refresh_token|ac_time_value|access_key|whisper_api_key|whisperApiKey|api_key|apiKey|token|mid|uid)(\s*[=:]\s*["']?)([^&\s;"',)\]}]+)/gi;

export function redactDiagnosticText(input: string, extraSecrets: string[] = []): string {
  let out = input;

  for (const secret of extraSecrets) {
    const trimmed = secret.trim();
    if (trimmed.length >= 4) {
      out = out.split(trimmed).join("<REDACTED>");
    }
  }

  // Cookie 请求头整行脱敏
  out = out.replace(/(cookie\s*:\s*)([^\r\n]+)/gi, "$1<REDACTED>");

  // Bearer token 脱敏
  out = out.replace(/(bearer\s+)([^\s;"',)\]}]+)/gi, "$1<REDACTED>");

  // 已知敏感键值对与查询参数
  out = out.replace(SENSITIVE_KEY_PATTERN, "$1$2<REDACTED>");

  // sk- 开头 API Key 模式
  out = out.replace(/\bsk-[A-Za-z0-9_-]{8,}/gi, "sk-<REDACTED>");

  // 本地用户名路径（保留 Public / Default）
  out = out.replace(/([\\/]Users[\\/])([^\\/\s"':;]+)/gi, (_m, prefix: string, user: string) => {
    if (/^(public|default)$/i.test(user)) return `${prefix}${user}`;
    return `${prefix}<REDACTED>`;
  });
  out = out.replace(/(\/home\/)([^/\s"':;]+)/gi, "$1<REDACTED>");

  return out;
}

export function extractCustomHostIfPrivate(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (
      host === "api.deepseek.com" ||
      host === "api.openai.com" ||
      host === "bsbsb.top" ||
      host === "localhost" ||
      host === "127.0.0.1"
    ) {
      return null;
    }
    return parsed.hostname;
  } catch {
    return null;
  }
}

export interface DiagnosticSecretsSource {
  subtitleTranslateApiKey?: string;
  subtitleTranslateBaseUrl?: string;
  whisperApiKey?: string;
  whisperBaseUrl?: string;
  sponsorServerUrl?: string;
  aiInboxDir?: string;
}

/** 统一收集所有需脱敏的私钥与私有服务域名（含 Whisper 配置），避免各调用点遗漏 */
export function buildDiagnosticExtraSecrets(s: DiagnosticSecretsSource): string[] {
  const privateHost = extractCustomHostIfPrivate(s.subtitleTranslateBaseUrl || "");
  const whisperPrivateHost = extractCustomHostIfPrivate(s.whisperBaseUrl || "");
  const sponsorHost = extractCustomHostIfPrivate(s.sponsorServerUrl || "");
  return [
    s.subtitleTranslateApiKey || "",
    s.whisperApiKey || "",
    privateHost || "",
    whisperPrivateHost || "",
    sponsorHost || "",
    s.aiInboxDir || "",
  ].filter(Boolean);
}

export interface FrontendPlaybackSnapshot {
  source: "video" | "live";
  playMode: "dash" | "mp4" | "local" | "hls" | "mock";
  codec: string;
  quality: number;
  host: string;
  hasFrame: boolean;
  isBuffering: boolean;
  readyState: number;
  networkState: number;
  videoWidth: number;
  videoHeight: number;
  bufferedSec: number;
  videoChunks: number;
  audioChunks: number;
  mseSupport: string;
  updatedAtSecs: number;
}

export interface FrontendDiagnosticEvent {
  timestampSecs: number;
  scope: string;
  message: string;
}

export function formatMseSupport(support: { avc: boolean; hevc: boolean; av1: boolean }): string {
  return `avc=${support.avc ? 1 : 0} hevc=${support.hevc ? 1 : 0} av1=${support.av1 ? 1 : 0}`;
}

function formatPlaybackSnapshotLine(s: FrontendPlaybackSnapshot): string {
  const buf = Number.isFinite(s.bufferedSec) ? s.bufferedSec.toFixed(1) : "0.0";
  return `播放器快照: src=${s.source} mode=${s.playMode} codec=${s.codec || "-"} qn=${s.quality} host=${s.host || "-"} frame=${s.hasFrame} buf=${s.isBuffering} ready=${s.readyState} net=${s.networkState} size=${s.videoWidth}x${s.videoHeight} buffered=${buf}s chunks=v${s.videoChunks}/a${s.audioChunks} mse=[${s.mseSupport || "-"}]`;
}

function buildCompactFrontendDiagLines(
  ctx: DiagnosticEnvContext,
  maxErrors: number
): string[] {
  const lines: string[] = [];
  if (ctx.lastPlaybackSnapshot) {
    lines.push(formatPlaybackSnapshotLine(ctx.lastPlaybackSnapshot));
  }
  if ((ctx.imageFallbackExhaustedCount ?? 0) > 0) {
    lines.push(`封面回退耗尽计数: ${ctx.imageFallbackExhaustedCount}`);
  }
  if ((ctx.imageProxyTimeoutCount ?? 0) > 0) {
    lines.push(`封面代理超时切直连计数: ${ctx.imageProxyTimeoutCount}`);
  }
  if (ctx.frontendPlaybackErrors && ctx.frontendPlaybackErrors.length > 0) {
    const recent = ctx.frontendPlaybackErrors.slice(-maxErrors);
    lines.push(`前端播放错误 (最近 ${recent.length} 条):`);
    for (const ev of recent) {
      lines.push(`  [${ev.timestampSecs}] ${ev.scope}: ${ev.message}`);
    }
  }
  return lines;
}

export interface DiagnosticEnvContext {
  appVersion: string;
  ffmpeg?: FfmpegStatus | null;
  webviewProxyReachable?: boolean | null;
  webviewProxyProbeError?: string | null;
  theme?: string;
  accentTheme?: string;
  codecPreference?: string;
  autoMiniOnTabLeave?: string;
  lastPlaybackSnapshot?: FrontendPlaybackSnapshot | null;
  frontendPlaybackErrors?: FrontendDiagnosticEvent[];
  imageFallbackExhaustedCount?: number;
  imageProxyTimeoutCount?: number;
  extraSecrets?: string[];
}

export function buildVersionEnvText(ctx: DiagnosticEnvContext): string {
  const winW = typeof window !== "undefined" ? window.innerWidth : 0;
  const winH = typeof window !== "undefined" ? window.innerHeight : 0;
  const rawDpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const dpr = Number(rawDpr.toFixed(2));
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "unknown";
  const ffmpegLine = ctx.ffmpeg?.available
    ? `就绪 (${ctx.ffmpeg.version || "unknown"})`
    : "未检测到";
  const proxyProbeLine =
    ctx.webviewProxyReachable === true
      ? "可达"
      : ctx.webviewProxyReachable === false
      ? `不可达 (${ctx.webviewProxyProbeError || "未知原因"})`
      : "未检测";

  const lines = [
    `BiliPure PC v${ctx.appVersion}`,
    `窗口与缩放: ${winW}x${winH} @ ${dpr}x`,
    `FFmpeg: ${ffmpegLine}`,
    `WebView->本地代理: ${proxyProbeLine}`,
    `偏好: theme=${ctx.theme ?? "-"} accent=${ctx.accentTheme ?? "-"} codec=${ctx.codecPreference ?? "-"} autoMini=${ctx.autoMiniOnTabLeave ?? "-"}`,
    ...buildCompactFrontendDiagLines(ctx, 8),
    `WebView/UA: ${ua}`,
  ];

  return redactDiagnosticText(lines.join("\n"), ctx.extraSecrets ?? []);
}

export function buildFullDiagnosticText(
  backendReport: DiagnosticReport | null,
  ctx: DiagnosticEnvContext
): string {
  const envSection = buildVersionEnvText(ctx);
  const parts: string[] = [];

  if (backendReport?.reportText) {
    parts.push(backendReport.reportText.trim());
  } else {
    parts.push(`=== BiliPure PC 脱敏诊断报告 ===\n版本: v${ctx.appVersion}\n(当前为浏览器预览或未获取到后端状态)`);
  }

  parts.push("\n--- 前端运行环境 ---\n" + envSection);
  return redactDiagnosticText(parts.join("\n"), ctx.extraSecrets ?? []);
}

import { GITHUB_ISSUES_URL as APP_GITHUB_ISSUES_URL } from "../config/appIdentity";
export const GITHUB_ISSUES_URL = APP_GITHUB_ISSUES_URL;

export function buildGithubBugReportUrl(
  backendReport: DiagnosticReport | null,
  ctx: DiagnosticEnvContext
): string {
  const full = buildFullDiagnosticText(backendReport, ctx);
  const maxDiagChars = 1600;
  const suffix = "\n...(已截断，完整报告可通过设置页导出)";
  const compactFrontLines = buildCompactFrontendDiagLines(ctx, 3);
  const compactFrontBlock = compactFrontLines.length
    ? `\n--- 关键前端摘要 ---\n${compactFrontLines.join("\n")}`
    : "";

  const composeTruncated = (limitChars: number): string => {
    if (compactFrontBlock && compactFrontBlock.length < limitChars - 120) {
      const headBudget = Math.max(80, limitChars - suffix.length - compactFrontBlock.length);
      return `${full.slice(0, headBudget)}${suffix}${compactFrontBlock}`;
    }
    return `${full.slice(0, Math.max(0, limitChars - suffix.length))}${suffix}`;
  };

  const trimmed = full.length > maxDiagChars ? composeTruncated(maxDiagChars) : full;
  const safeDiag = redactDiagnosticText(trimmed, ctx.extraSecrets ?? []);

  const params = new URLSearchParams();
  params.set("template", "bug_report.yml");
  params.set("labels", "bug");
  params.set("version", `v${ctx.appVersion}`);
  params.set("diagnostics", safeDiag);

  let url = `${GITHUB_ISSUES_URL}/new?${params.toString()}`;
  // 双保险限制 URL 长度 ≤ 3800 字节，避免 Windows ShellExecute / 浏览器截断
  if (url.length > 3800) {
    const shorter = composeTruncated(600);
    params.set("diagnostics", redactDiagnosticText(shorter, ctx.extraSecrets ?? []));
    url = `${GITHUB_ISSUES_URL}/new?${params.toString()}`;
  }
  if (url.length > 3800) {
    const tiny = `${safeDiag.slice(0, 360)}${suffix}`;
    params.set("diagnostics", redactDiagnosticText(tiny, ctx.extraSecrets ?? []));
    url = `${GITHUB_ISSUES_URL}/new?${params.toString()}`;
  }
  return url;
}

export function buildGithubFeatureRequestUrl(): string {
  return `${GITHUB_ISSUES_URL}/new?template=feature_request.yml&labels=enhancement`;
}
