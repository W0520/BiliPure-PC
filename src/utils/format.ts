import type { ProxyInfo } from "../types/bilibili";

export function formatCount(num?: number | string): string {
  if (typeof num === "string") {
    const parsed = Number(num);
    if (Number.isNaN(parsed)) return num;
    num = parsed;
  }
  if (num === undefined || num === null || Number.isNaN(num)) return "0";
  if (num >= 100_000_000) {
    return `${(num / 100_000_000).toFixed(1).replace(/\.0$/, "")}亿`;
  }
  if (num >= 10_000) {
    return `${(num / 10_000).toFixed(1).replace(/\.0$/, "")}万`;
  }
  return String(num);
}

export function formatDuration(seconds?: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (hrs > 0) {
    return `${hrs}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

export function formatBytes(bytes?: number): string {
  const b = Math.max(0, bytes || 0);
  if (b >= 1024 * 1024 * 1024) return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  if (b >= 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${b} B`;
}

export function formatRelativeTime(unixSecs?: number): string {
  if (!unixSecs) return "";
  const now = Math.floor(Date.now() / 1000);
  const diff = Math.max(0, now - unixSecs);
  if (diff < 60) return "刚刚";
  if (diff < 3600) return `${Math.floor(diff / 60)}分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}小时前`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)}天前`;
  const d = new Date(unixSecs * 1000);
  const y = d.getFullYear();
  const m = d.getMonth() + 1;
  const day = d.getDate();
  const currentYear = new Date().getFullYear();
  return y === currentYear ? `${m}-${day}` : `${y}-${m}-${day}`;
}

export function parseTimestampToSeconds(ts: string): number | null {
  const parts = ts.split(":").map((n) => Number(n));
  if (parts.some((n) => Number.isNaN(n) || n < 0)) return null;
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return null;
}

export function parseBiliVideoInput(
  raw: string
): ParsedBiliVideoTarget | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // 直播间完整链接：live.bilibili.com/<id> / blanc/<id> / h5/<id>
  const liveUrlMatch = trimmed.match(
    /https?:\/\/live\.bilibili\.com\/(?:blanc\/|h5\/)?(\d{1,12})(?:[/?#]|$)/i
  );
  if (liveUrlMatch) {
    const roomId = Number(liveUrlMatch[1]);
    if (Number.isInteger(roomId) && roomId > 0) {
      return { liveRoomId: roomId };
    }
  }

  // 快捷输入：live:<id> 或 live/<id>（纯数字绝不误判）
  const livePrefixMatch = trimmed.match(/^live[:/](\d{1,12})$/i);
  if (livePrefixMatch) {
    const roomId = Number(livePrefixMatch[1]);
    if (Number.isInteger(roomId) && roomId > 0) {
      return { liveRoomId: roomId };
    }
  }

  const bvMatch = trimmed.match(/BV1[0-9A-Za-z]{9}/i);
  if (bvMatch) {
    return { bvid: `BV${bvMatch[0].slice(2)}` };
  }

  const avMatch = trimmed.match(/(?:^|\/|\b)av(\d{3,12})(?:\b|$)/i);
  if (avMatch) {
    return { aid: avMatch[1] };
  }

  const epMatch = trimmed.match(/(?:bangumi\/play\/|ep)(\d{3,10})/i);
  if (epMatch && trimmed.toLowerCase().includes("ep")) {
    return { epId: Number(epMatch[1]) };
  }

  const ssMatch = trimmed.match(/(?:bangumi\/play\/|ss)(\d{3,10})/i);
  if (ssMatch && trimmed.toLowerCase().includes("ss")) {
    return { seasonId: Number(ssMatch[1]) };
  }

  return null;
}

export type ParsedBiliVideoTarget = {
  bvid?: string;
  aid?: string;
  seasonId?: number;
  epId?: number;
  liveRoomId?: number;
};

export interface DetectedBiliLink {
  kind: "b23" | "direct";
  normalizedKey: string;
  displayText: string;
  shortUrl?: string;
  parsed?: ParsedBiliVideoTarget;
}

/**
 * 从任意分享文本中精确提取 b23.tv 短链（严格校验主机边界并升级 https）。
 */
export function extractB23ShortUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const regex = /https?:\/\/b23\.tv\/([A-Za-z0-9_-]+)/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(trimmed)) !== null) {
    const candidate = match[0];
    const startIdx = match.index;
    const prevChar = startIdx > 0 ? trimmed[startIdx - 1] : "";
    if (prevChar && /[A-Za-z0-9.-]/.test(prevChar)) continue;
    try {
      const parsed = new URL(candidate.replace(/^http:\/\//i, "https://"));
      if (parsed.hostname.toLowerCase() === "b23.tv" && !parsed.username && !parsed.password) {
        parsed.protocol = "https:";
        if (parsed.port === "80" || parsed.port === "443") parsed.port = "";
        return parsed.toString();
      }
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * 从剪贴板或拖入文本中识别 B 站视频/番剧/短链，避免把普通英文单词误判为链接。
 */
export function extractBiliLinkFromClipboard(raw: string): DetectedBiliLink | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // 1. 优先识别 b23.tv 短链
  const shortUrl = extractB23ShortUrl(trimmed);
  if (shortUrl) {
    const cleanKey = shortUrl.split("?")[0].split("#")[0];
    return {
      kind: "b23",
      normalizedKey: `b23:${cleanKey}`,
      displayText: cleanKey.replace(/^https:\/\//i, ""),
      shortUrl,
    };
  }

  // 2. 识别包含 bilibili.com 域名的完整 URL
  const biliUrlMatch = trimmed.match(/https?:\/\/(?:[A-Za-z0-9-]+\.)*bilibili\.com\/[^\s"'<>]+/i);
  if (biliUrlMatch) {
    try {
      const u = new URL(biliUrlMatch[0]);
      const host = u.hostname.toLowerCase();
      if (host === "bilibili.com" || host.endsWith(".bilibili.com")) {
        const parsed = parseBiliVideoInput(biliUrlMatch[0]);
        if (parsed) {
          const normalizedKey = parsed.liveRoomId
            ? `live:${parsed.liveRoomId}`
            : parsed.bvid
            ? `bv:${parsed.bvid}`
            : parsed.epId
            ? `ep:${parsed.epId}`
            : parsed.seasonId
            ? `ss:${parsed.seasonId}`
            : `av:${parsed.aid}`;
          const displayText = parsed.liveRoomId
            ? `直播间 ${parsed.liveRoomId}`
            : parsed.bvid
            ? parsed.bvid
            : parsed.epId
            ? `ep${parsed.epId}`
            : parsed.seasonId
            ? `ss${parsed.seasonId}`
            : `av${parsed.aid}`;
          return {
            kind: "direct",
            normalizedKey,
            displayText,
            parsed,
          };
        }
      }
    } catch {
      // ignore invalid URL
    }
  }

  // 3. 识别独立边界的 BV 号（避免嵌入超长随机串中误判）
  const bvMatch = trimmed.match(/(?:^|[^A-Za-z0-9])(BV1[0-9A-Za-z]{9})(?=$|[^A-Za-z0-9])/i);
  if (bvMatch) {
    const bvid = `BV${bvMatch[1].slice(2)}`;
    return {
      kind: "direct",
      normalizedKey: `bv:${bvid}`,
      displayText: bvid,
      parsed: { bvid },
    };
  }

  // 4. 整段纯 ID（av / ep / ss）才匹配，避免普通英文如 "step1000" 误触发
  const exactAv = trimmed.match(/^av(\d{3,12})$/i);
  if (exactAv) {
    return {
      kind: "direct",
      normalizedKey: `av:${exactAv[1]}`,
      displayText: `av${exactAv[1]}`,
      parsed: { aid: exactAv[1] },
    };
  }
  const exactEp = trimmed.match(/^ep(\d{3,10})$/i);
  if (exactEp) {
    const epId = Number(exactEp[1]);
    return {
      kind: "direct",
      normalizedKey: `ep:${epId}`,
      displayText: `ep${epId}`,
      parsed: { epId },
    };
  }
  const exactSs = trimmed.match(/^ss(\d{3,10})$/i);
  if (exactSs) {
    const seasonId = Number(exactSs[1]);
    return {
      kind: "direct",
      normalizedKey: `ss:${seasonId}`,
      displayText: `ss${seasonId}`,
      parsed: { seasonId },
    };
  }
  const exactLive = trimmed.match(/^live[:/](\d{1,12})$/i);
  if (exactLive) {
    const liveRoomId = Number(exactLive[1]);
    if (Number.isInteger(liveRoomId) && liveRoomId > 0) {
      return {
        kind: "direct",
        normalizedKey: `live:${liveRoomId}`,
        displayText: `直播间 ${liveRoomId}`,
        parsed: { liveRoomId },
      };
    }
  }

  return null;
}

export function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const PROXIED_IMAGE_HOSTS = ["hdslb.com", "biliimg.com", "bilibili.com", "bilivideo.com"];

function isLoopbackHostname(hostname: string): boolean {
  const clean = hostname.trim().replace(/^\[|\]$/g, "").toLowerCase();
  return clean === "127.0.0.1" || clean === "localhost" || clean === "::1";
}

function hostMatchesImageSuffix(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return PROXIED_IMAGE_HOSTS.some(
    (suffix) => lower === suffix || lower.endsWith(`.${suffix}`)
  );
}

/**
 * 仅将协议相对路径 // 补全为 https://，保留已有的 http:// 与 https:// 协议原样（防止部分 PCDN 节点强改 HTTPS 触发 TLS 失败）。
 */
export function upgradeToHttps(rawUrl?: string): string {
  if (!rawUrl) return "";
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    return trimmed;
  }
  return trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;
}

/**
 * 若入参为本地代理 URL（/img、/image、/stream、/subtitle），提取并解码其 url 参数并升级 HTTPS。
 */
export function extractOriginalUrlFromProxy(url?: string): string {
  if (!url) return "";
  const trimmed = url.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (!isLoopbackHostname(parsed.hostname)) return "";
    if (!/^\/(img|image|stream|subtitle|live-hls)$/i.test(parsed.pathname)) return "";
    const target = parsed.searchParams.get("url");
    if (!target) return "";
    const upgraded = upgradeToHttps(target);
    if (!/^https?:\/\//i.test(upgraded)) return "";
    return upgraded;
  } catch {
    return "";
  }
}

/**
 * 提取脱敏后的纯 CDN hostname（若为本地代理 URL 则先解出目标 url），严禁暴露 query 鉴权参数、token 或 Cookie。
 */
export function extractSafeHost(rawUrl?: string): string {
  if (!rawUrl) return "";
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  const unwrapped = extractOriginalUrlFromProxy(trimmed) || trimmed;
  const normalized = unwrapped.startsWith("//") ? `https:${unwrapped}` : unwrapped;
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return parsed.hostname.toLowerCase();
  } catch {
    return "";
  }
}

export function redactUrlToken(url?: string): string {
  if (!url) return "";
  return url.replace(/([?&]token=)[^&#]*/gi, "$1***");
}

function sanitizeAllowedImageUrl(url?: string): { safe: string; parsed?: URL } {
  if (!url) return { safe: "" };
  const trimmed = url.trim();
  if (!trimmed) return { safe: "" };

  // 剥离控制字符用于检测伪造协议，仅放行 https: / http: / data:image/ / blob: / 规范化 //
  const compact = trimmed.replace(/[\u0000-\u001f\u007f\s]+/g, "").toLowerCase();
  if (compact.startsWith("data:image/")) {
    return { safe: trimmed };
  }
  if (compact.startsWith("blob:")) {
    return { safe: trimmed };
  }

  let normalized = trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;
  if (/[\u0000-\u001f\u007f]/.test(normalized) || !/^https?:\/\//i.test(normalized)) {
    return { safe: "" };
  }

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return { safe: "" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { safe: "" };
  }

  if (parsed.protocol === "http:" && !isLoopbackHostname(parsed.hostname)) {
    normalized = normalized.replace(/^http:\/\//i, "https://");
    parsed = new URL(normalized);
  }
  return { safe: normalized, parsed };
}

/**
 * 获取不经本地代理、经过协议白名单校验且强制升级 HTTPS 的直连图片地址（用于失败回退与外部打开）。
 */
export function getDirectImageFallbackUrl(url?: string): string {
  if (!url) return "";
  const unwrapped = extractOriginalUrlFromProxy(url);
  const candidate = unwrapped || url;
  return sanitizeAllowedImageUrl(candidate).safe;
}

export function getImageUrl(url?: string, proxyBase?: ProxyInfo | null): string {
  const { safe, parsed } = sanitizeAllowedImageUrl(url);
  if (!safe) return "";
  if (
    proxyBase &&
    parsed &&
    !isLoopbackHostname(parsed.hostname) &&
    hostMatchesImageSuffix(parsed.hostname)
  ) {
    return `${proxyBase.baseUrl}/img?token=${encodeURIComponent(proxyBase.token)}&url=${encodeURIComponent(safe)}`;
  }
  return safe;
}

export function getProxyStreamUrl(rawUrl: string, proxy: ProxyInfo): string {
  const normalized = upgradeToHttps(rawUrl);
  return `${proxy.baseUrl}/stream?token=${encodeURIComponent(proxy.token)}&url=${encodeURIComponent(normalized)}`;
}

export function getProxyLiveHlsUrl(rawUrl: string, proxy: ProxyInfo): string {
  const normalized = upgradeToHttps(rawUrl);
  return `${proxy.baseUrl}/live-hls?token=${encodeURIComponent(proxy.token)}&url=${encodeURIComponent(normalized)}`;
}

export function getProxySubtitleUrl(rawUrl: string, proxy: ProxyInfo): string {
  const normalized = upgradeToHttps(rawUrl);
  return `${proxy.baseUrl}/subtitle?token=${encodeURIComponent(proxy.token)}&url=${encodeURIComponent(normalized)}`;
}

export function getLocalFileStreamUrl(taskId: string, proxy: ProxyInfo): string {
  return `${proxy.baseUrl}/local?token=${encodeURIComponent(proxy.token)}&id=${encodeURIComponent(taskId)}`;
}
