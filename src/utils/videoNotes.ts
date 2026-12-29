//! 视频时间轴书签 / 随手笔记清洗、检索、聚合与 Markdown 导出纯工具函数

import type { VideoNoteRecord } from "../types/bilibili";
import { formatTxtTimestamp } from "./transcriptExport";

export const MAX_VIDEO_NOTES = 1000;
export const MAX_VIDEO_NOTE_CONTENT_LEN = 1000;

export function normalizeVideoNoteTime(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return Math.round(raw * 10) / 10;
}

export function sanitizeVideoNoteContent(raw: string): string {
  return (raw ?? "").trim().slice(0, MAX_VIDEO_NOTE_CONTENT_LEN);
}

/** 规范化单条笔记并按上限（1000 条，按 updatedAt 降序保留最新）裁剪。 */
export function normalizeVideoNotesList(notes?: VideoNoteRecord[] | null): VideoNoteRecord[] {
  if (!Array.isArray(notes) || notes.length === 0) return [];
  const cleaned: VideoNoteRecord[] = [];
  for (const raw of notes) {
    if (!raw || typeof raw !== "object") continue;
    const id = typeof raw.id === "string" ? raw.id.trim() : "";
    const bvid = typeof raw.bvid === "string" ? raw.bvid.trim() : "";
    if (!id || !bvid) continue;
    const pageNum = Number.isFinite(raw.page) && raw.page >= 1 ? Math.floor(raw.page) : 1;
    const cidNum = Number.isFinite(raw.cid) && raw.cid > 0 ? Math.floor(raw.cid) : 0;
    const createdAt = Number.isFinite(raw.createdAt) && raw.createdAt > 0 ? Math.floor(raw.createdAt) : 0;
    const updatedAt =
      Number.isFinite(raw.updatedAt) && raw.updatedAt > 0 ? Math.floor(raw.updatedAt) : createdAt;
    cleaned.push({
      id,
      bvid,
      cid: cidNum,
      page: pageNum,
      videoTitle: typeof raw.videoTitle === "string" ? raw.videoTitle.trim() : "",
      pic: typeof raw.pic === "string" ? raw.pic.trim() : "",
      ownerName: typeof raw.ownerName === "string" ? raw.ownerName.trim() : "",
      timeSec: normalizeVideoNoteTime(raw.timeSec),
      content: sanitizeVideoNoteContent(raw.content),
      createdAt,
      updatedAt,
    });
  }
  if (cleaned.length > MAX_VIDEO_NOTES) {
    cleaned.sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
    return cleaned.slice(0, MAX_VIDEO_NOTES);
  }
  return cleaned;
}

export function sortVideoNotesByTime(notes: VideoNoteRecord[]): VideoNoteRecord[] {
  return [...notes].sort(
    (a, b) =>
      normalizeVideoNoteTime(a.timeSec) - normalizeVideoNoteTime(b.timeSec) ||
      a.createdAt - b.createdAt
  );
}

/** 获取指定视频（及可选分 P cid）的时间轴笔记，按 timeSec 升序排列。 */
export function getVideoNotesForVideo(
  notes: VideoNoteRecord[],
  bvid: string,
  cid?: number
): VideoNoteRecord[] {
  if (!bvid || !Array.isArray(notes) || notes.length === 0) return [];
  const filtered = notes.filter((n) => {
    if (n.bvid !== bvid) return false;
    if (cid && cid > 0) {
      return n.cid === cid || n.cid === 0;
    }
    return true;
  });
  return sortVideoNotesByTime(filtered);
}

/** 进度条悬停时查找容差范围内最近的笔记标记。 */
export function findNearestVideoNote(
  notes: VideoNoteRecord[],
  timeSec: number,
  duration: number
): VideoNoteRecord | null {
  if (!Array.isArray(notes) || notes.length === 0 || !Number.isFinite(timeSec)) return null;
  const tolerance = Math.max(1.8, Math.min(8, (duration > 0 ? duration : 0) * 0.015));
  let best: VideoNoteRecord | null = null;
  let bestDiff = tolerance;
  for (const note of notes) {
    const diff = Math.abs(normalizeVideoNoteTime(note.timeSec) - timeSec);
    if (diff <= bestDiff) {
      bestDiff = diff;
      best = note;
    }
  }
  return best;
}

/** 按关键词（支持空格分词、忽略大小写）检索笔记内容、视频标题、UP 主或 BV 号。 */
export function filterVideoNotesByKeyword(
  notes: VideoNoteRecord[],
  keyword: string
): VideoNoteRecord[] {
  if (!Array.isArray(notes) || notes.length === 0) return [];
  const tokens = (keyword ?? "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return [...notes];
  return notes.filter((note) => {
    const ts = formatTxtTimestamp(note.timeSec);
    const haystack = [note.content, note.videoTitle, note.ownerName, note.bvid, ts]
      .join(" ")
      .toLowerCase();
    return tokens.every((t) => haystack.includes(t));
  });
}

export interface VideoNoteGroup {
  bvid: string;
  videoTitle: string;
  pic: string;
  ownerName: string;
  latestUpdatedAt: number;
  notes: VideoNoteRecord[];
}

/** 按视频 BV 号聚合笔记，组内按时间升序，组间按最新修改时间降序。 */
export function groupVideoNotesByVideo(notes: VideoNoteRecord[]): VideoNoteGroup[] {
  const map = new Map<string, VideoNoteGroup>();
  for (const note of notes) {
    if (!note.bvid) continue;
    const existing = map.get(note.bvid);
    if (!existing) {
      map.set(note.bvid, {
        bvid: note.bvid,
        videoTitle: note.videoTitle || note.bvid,
        pic: note.pic || "",
        ownerName: note.ownerName || "未知 UP 主",
        latestUpdatedAt: note.updatedAt || note.createdAt || 0,
        notes: [note],
      });
    } else {
      existing.notes.push(note);
      if (!existing.pic && note.pic) existing.pic = note.pic;
      if (!existing.videoTitle && note.videoTitle) existing.videoTitle = note.videoTitle;
      if (existing.ownerName === "未知 UP 主" && note.ownerName) existing.ownerName = note.ownerName;
      const ts = note.updatedAt || note.createdAt || 0;
      if (ts > existing.latestUpdatedAt) existing.latestUpdatedAt = ts;
    }
  }
  const groups = Array.from(map.values());
  for (const g of groups) {
    g.notes = sortVideoNotesByTime(g.notes);
  }
  groups.sort((a, b) => b.latestUpdatedAt - a.latestUpdatedAt);
  return groups;
}

/**
 * 生成单个视频的结构化 Markdown 笔记（适配 Obsidian / Notion / 思源笔记）。
 */
export function formatVideoNotesMarkdown(
  video: { bvid: string; title: string; ownerName?: string },
  notes: VideoNoteRecord[],
  aiSummaryMarkdown?: string
): string {
  const title = (video.title || video.bvid).trim();
  const owner = (video.ownerName || "未知 UP 主").trim();
  const url = `https://www.bilibili.com/video/${video.bvid}`;
  const sorted = sortVideoNotesByTime(notes);

  const lines: string[] = [
    `# ${title}`,
    "",
    `- **UP 主**：${owner}`,
    `- **BV 号**：${video.bvid}`,
    `- **原视频链接**：${url}`,
    "",
    "## 时间轴笔记",
    "",
  ];

  if (sorted.length === 0) {
    lines.push("- 暂无笔记或时间书签");
  } else {
    for (const note of sorted) {
      const ts = formatTxtTimestamp(note.timeSec);
      const body = sanitizeVideoNoteContent(note.content).replace(/\r?\n+/g, " ") || "时间书签";
      const pagePrefix = note.page > 1 ? `P${note.page} · ` : "";
      lines.push(`- **[${ts}]** ${pagePrefix}${body}`);
    }
  }

  const summary = (aiSummaryMarkdown ?? "").trim();
  if (summary) {
    lines.push("", "## AI 伴读总结", "", summary);
  }

  return lines.join("\n").trim() + "\n";
}

/** 按视频聚合导出全部笔记为单个 Markdown 文档。 */
export function formatAllVideoNotesMarkdown(notes: VideoNoteRecord[]): string {
  const groups = groupVideoNotesByVideo(notes);
  if (groups.length === 0) {
    return "# BiliPure PC 视频笔记合集\n\n暂无笔记或时间书签。\n";
  }
  const sections = groups.map((g) => {
    const url = `https://www.bilibili.com/video/${g.bvid}`;
    const header = [
      `## ${g.videoTitle}`,
      "",
      `- **UP 主**：${g.ownerName}`,
      `- **BV 号**：${g.bvid}`,
      `- **原视频链接**：${url}`,
      "",
    ];
    for (const note of g.notes) {
      const ts = formatTxtTimestamp(note.timeSec);
      const body = sanitizeVideoNoteContent(note.content).replace(/\r?\n+/g, " ") || "时间书签";
      const pagePrefix = note.page > 1 ? `P${note.page} · ` : "";
      header.push(`- **[${ts}]** ${pagePrefix}${body}`);
    }
    return header.join("\n");
  });

  return `# BiliPure PC 视频笔记合集\n\n共 ${groups.length} 个视频 · ${notes.length} 条笔记/书签\n\n${sections.join("\n\n---\n\n")}\n`;
}
