//! 字幕文稿导出（.srt / .txt）、关键词搜索高亮、时间锚点解析与 BYOK 配置检测纯工具函数

import type {
  AiCompanionDanmakuInput,
  AiConclusionResult,
  DanmakuItem,
  SubtitleCue,
} from "../types/bilibili";

function clampSeconds(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return raw;
}

/**
 * 格式化标准 SRT 时间戳：HH:MM:SS,mmm
 * 先按总毫秒四舍五入，避免 59.9996 进位为 00:00:59,1000。
 */
export function formatSrtTimestamp(seconds: number): string {
  const totalMs = Math.round(clampSeconds(seconds) * 1000);
  const hrs = Math.floor(totalMs / 3_600_000);
  const mins = Math.floor((totalMs % 3_600_000) / 60_000);
  const secs = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  return (
    `${String(hrs).padStart(2, "0")}:` +
    `${String(mins).padStart(2, "0")}:` +
    `${String(secs).padStart(2, "0")},` +
    `${String(ms).padStart(3, "0")}`
  );
}

/**
 * 格式化 TXT 文稿时间戳：不足 1 小时输出 MM:SS，跨小时输出 HH:MM:SS
 */
export function formatTxtTimestamp(seconds: number): string {
  const totalSecs = Math.floor(clampSeconds(seconds));
  const hrs = Math.floor(totalSecs / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (hrs > 0) {
    return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

/**
 * 将 SubtitleCue[] 导出为标准 .srt 字符串（空字幕返回空字符串）
 */
export function exportSubtitlesToSrt(cues: SubtitleCue[]): string {
  if (!cues || cues.length === 0) return "";
  return cues
    .map((cue, idx) => {
      const from = clampSeconds(cue.from);
      const rawTo = clampSeconds(cue.to);
      const to = rawTo < from ? from : rawTo;
      const content = (cue.content ?? "").replace(/\r\n/g, "\n").trim();
      return `${idx + 1}\n${formatSrtTimestamp(from)} --> ${formatSrtTimestamp(to)}\n${content}`;
    })
    .join("\n\n");
}

/**
 * 将 SubtitleCue[] 导出为纯净带时间戳 .txt 文稿（空字幕返回空字符串）
 */
export function exportSubtitlesToTxt(cues: SubtitleCue[]): string {
  if (!cues || cues.length === 0) return "";
  return cues
    .map((cue) => {
      const ts = formatTxtTimestamp(cue.from);
      const line = (cue.content ?? "").replace(/\s+/g, " ").trim();
      return `[${ts}] ${line}`;
    })
    .join("\n");
}

/**
 * 清洗跨平台安全文件名（移除非法字符、尾随点与空格，限制长度）
 */
export function sanitizeExportFilename(raw: string, fallback = "subtitles"): string {
  const cleaned = (raw ?? "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "")
    .slice(0, 80)
    .replace(/[. ]+$/g, "");
  return cleaned || fallback;
}

export interface FilteredSubtitleCue {
  cue: SubtitleCue;
  index: number;
}

/**
 * 按关键词大小写不敏感过滤字幕，保留原始索引用于精准跳播与高亮
 */
export function filterSubtitleCues(
  cues: SubtitleCue[],
  keyword: string
): FilteredSubtitleCue[] {
  const q = (keyword ?? "").trim().toLowerCase();
  if (!q) {
    return cues.map((cue, index) => ({ cue, index }));
  }
  const out: FilteredSubtitleCue[] = [];
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    if ((cue.content ?? "").toLowerCase().includes(q)) {
      out.push({ cue, index: i });
    }
  }
  return out;
}

export interface HighlightSegment {
  text: string;
  match: boolean;
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 安全拆分高亮文本片段（纯数据驱动，严禁使用 dangerouslySetInnerHTML）
 */
export function splitTextByKeyword(text: string, keyword: string): HighlightSegment[] {
  const safeText = text ?? "";
  const q = (keyword ?? "").trim();
  if (!q || !safeText) {
    return [{ text: safeText, match: false }];
  }
  const re = new RegExp(`(${escapeRegExp(q)})`, "gi");
  const parts = safeText.split(re);
  const lowerQ = q.toLowerCase();
  return parts
    .filter((p) => p.length > 0)
    .map((part) => ({
      text: part,
      match: part.toLowerCase() === lowerQ,
    }));
}

export interface TextAnchorToken {
  type: "text" | "timestamp";
  value: string;
  seconds?: number;
}

function parseValidAnchorSeconds(raw: string): number | null {
  const parts = raw.split(":").map((p) => Number(p));
  if (parts.some((n) => !Number.isInteger(n) || n < 0)) return null;
  if (parts.length === 2) {
    const [mm, ss] = parts;
    if (ss >= 60) return null;
    return mm * 60 + ss;
  }
  if (parts.length === 3) {
    const [hh, mm, ss] = parts;
    if (mm >= 60 || ss >= 60) return null;
    return hh * 3600 + mm * 60 + ss;
  }
  return null;
}

/**
 * 解析文本中的 `[mm:ss]`、`[HH:MM:SS]` 及独立时间戳，忽略非法分/秒与 URL 内数字
 */
export function parseTimestampAnchors(text: string): TextAnchorToken[] {
  if (!text) return [];
  const pattern =
    /(\[(?:\d{1,2}:)?\d{1,2}:\d{2}\]|(?<![A-Za-z0-9/:_.])(?:\d{1,2}:)?\d{1,2}:\d{2}(?![A-Za-z0-9/:_.]))/g;
  const tokens: TextAnchorToken[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(pattern)) {
    const matchIndex = match.index ?? 0;
    const raw = match[0];
    if (matchIndex > lastIndex) {
      tokens.push({ type: "text", value: text.slice(lastIndex, matchIndex) });
    }
    const inner = raw.startsWith("[") && raw.endsWith("]") ? raw.slice(1, -1) : raw;
    const seconds = parseValidAnchorSeconds(inner);
    if (seconds !== null) {
      tokens.push({ type: "timestamp", value: inner, seconds });
    } else {
      tokens.push({ type: "text", value: raw });
    }
    lastIndex = matchIndex + raw.length;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: "text", value: text.slice(lastIndex) });
  }
  return tokens;
}

/**
 * 仅允许 http://localhost 或 http://127.0.0.1（无 userinfo）免 Key 访问
 */
export function isKeylessLocalLoopbackUrl(baseUrl?: string): boolean {
  const trimmed = (baseUrl ?? "").trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:") return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1";
  } catch {
    return false;
  }
}

/**
 * 判断应用内 AI 伴读是否已具备可用的 BYOK 配置
 */
export function isAiCompanionConfigured(baseUrl?: string, apiKey?: string): boolean {
  const cleanBase = (baseUrl ?? "").trim();
  const cleanKey = (apiKey ?? "").trim();
  if (!cleanBase) return false;
  if (cleanKey.length > 0) {
    try {
      const parsed = new URL(cleanBase);
      return parsed.protocol === "https:" || isKeylessLocalLoopbackUrl(cleanBase);
    } catch {
      return false;
    }
  }
  return isKeylessLocalLoopbackUrl(cleanBase);
}

/**
 * 使用 UTF-8 BOM + Blob 在浏览器/WebView 侧直接触发文本文件下载（零额外权限）
 */
export function triggerTextFileDownload(
  filename: string,
  content: string,
  mimeType = "text/plain;charset=utf-8"
): void {
  if (typeof document === "undefined" || typeof URL === "undefined") return;
  const blob = new Blob([`\uFEFF${content}`], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

/**
 * 精选无软字幕兜底用的高能弹幕切片：清洗空白、去过短与重复刷屏、按时间均匀抽样
 */
export function selectHighlightDanmakus(
  danmakus: DanmakuItem[] | undefined | null,
  maxCount = 60
): AiCompanionDanmakuInput[] {
  if (!danmakus || danmakus.length === 0 || maxCount <= 0) return [];
  const seen = new Set<string>();
  const cleaned: AiCompanionDanmakuInput[] = [];
  for (const dm of danmakus) {
    const text = (dm.content ?? "").replace(/\s+/g, " ").trim();
    if (text.length < 2) continue;
    const dedupeKey = text.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const time = Number.isFinite(dm.time) && dm.time > 0 ? dm.time : 0;
    cleaned.push({ time, content: text.slice(0, 120) });
  }
  cleaned.sort((a, b) => a.time - b.time);
  if (cleaned.length <= maxCount) return cleaned;
  const out: AiCompanionDanmakuInput[] = [];
  if (maxCount === 1) return [cleaned[0]];
  const step = (cleaned.length - 1) / (maxCount - 1);
  for (let i = 0; i < maxCount; i++) {
    out.push(cleaned[Math.round(i * step)]);
  }
  return out;
}

/**
 * 将已加载的 B 站官方 AI 摘要对象拼装为纯文本参考（仅读现有数据，不额外发请求）
 */
export function formatOfficialAiSummaryText(
  aiData: AiConclusionResult | null | undefined,
  maxChars = 1500
): string | undefined {
  const mr = aiData?.model_result;
  if (!mr) return undefined;
  const parts: string[] = [];
  const summary = (mr.summary ?? "").replace(/\s+/g, " ").trim();
  if (summary) parts.push(summary);
  if (Array.isArray(mr.outline)) {
    for (const item of mr.outline) {
      const title = (item?.title ?? "").replace(/\s+/g, " ").trim();
      if (title) {
        parts.push(`[${formatTxtTimestamp(item.timestamp ?? 0)}] ${title}`);
      }
      if (Array.isArray(item?.part_outline)) {
        for (const sub of item.part_outline) {
          const content = (sub?.content ?? "").replace(/\s+/g, " ").trim();
          if (content) {
            parts.push(`- [${formatTxtTimestamp(sub.timestamp ?? 0)}] ${content}`);
          }
        }
      }
    }
  }
  const merged = parts.join("\n").trim();
  if (!merged) return undefined;
  return merged.length <= maxChars ? merged : `${merged.slice(0, maxChars - 1)}…`;
}
