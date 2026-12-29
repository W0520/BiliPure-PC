import type { CommentReplyItem } from "../types/bilibili";
import { parseTimestampToSeconds } from "./format";

export type CommentFilterMode = "all" | "up" | "timestamp";

export interface CommentFilterOptions {
  mode: CommentFilterMode;
  keyword: string;
  upMid?: number;
  expandedMap?: Record<number, CommentReplyItem[]>;
}

export interface CommentFilterHits {
  upCount: number;
  timestampCount: number;
}

function isValidTimestampToken(token: string): boolean {
  const secs = parseTimestampToSeconds(token);
  if (secs === null) return false;
  const parts = token.split(":").map((n) => Number(n));
  if (parts.length === 2) {
    return parts[1] >= 0 && parts[1] < 60;
  }
  if (parts.length === 3) {
    return parts[1] >= 0 && parts[1] < 60 && parts[2] >= 0 && parts[2] < 60;
  }
  return false;
}

/**
 * 识别评论正文是否包含合法时间戳（mm:ss 或 hh:mm:ss）。
 * 每次调用创建局部正则，避免全局 /g lastIndex 状态残留。
 */
export function commentHasTimestamp(text: string): boolean {
  if (!text) return false;
  const regex = /\b(?:[0-9]{1,2}:)?[0-9]{1,2}:[0-9]{2}\b/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (isValidTimestampToken(match[0])) {
      return true;
    }
  }
  return false;
}

/**
 * 按 rpid 严格去重，保留首次出现顺序，防止翻页热评位移导致重复楼层。
 */
export function dedupeCommentsByRpid(
  existing: CommentReplyItem[],
  incoming: CommentReplyItem[]
): CommentReplyItem[] {
  const seen = new Set<number>();
  const result: CommentReplyItem[] = [];
  for (const item of existing) {
    if (seen.has(item.rpid)) continue;
    seen.add(item.rpid);
    result.push(item);
  }
  for (const item of incoming) {
    if (seen.has(item.rpid)) continue;
    seen.add(item.rpid);
    result.push(item);
  }
  return result;
}

function getSubReplies(
  comment: CommentReplyItem,
  expandedMap?: Record<number, CommentReplyItem[]>
): CommentReplyItem[] {
  return expandedMap?.[comment.rpid] || comment.replies || [];
}

function matchesUp(
  comment: CommentReplyItem,
  upMid: number | undefined,
  expandedMap?: Record<number, CommentReplyItem[]>
): boolean {
  if (!upMid || !Number.isFinite(upMid) || upMid <= 0) return false;
  if (Number(comment.member.mid) === upMid) return true;
  const subs = getSubReplies(comment, expandedMap);
  return subs.some((sub) => Number(sub.member.mid) === upMid);
}

function matchesTimestamp(
  comment: CommentReplyItem,
  expandedMap?: Record<number, CommentReplyItem[]>
): boolean {
  if (commentHasTimestamp(comment.content.message)) return true;
  const subs = getSubReplies(comment, expandedMap);
  return subs.some((sub) => commentHasTimestamp(sub.content.message));
}

function matchesKeyword(
  comment: CommentReplyItem,
  normalizedKeyword: string,
  expandedMap?: Record<number, CommentReplyItem[]>
): boolean {
  if (!normalizedKeyword) return true;
  if (
    comment.content.message.toLowerCase().includes(normalizedKeyword) ||
    comment.member.uname.toLowerCase().includes(normalizedKeyword)
  ) {
    return true;
  }
  const subs = getSubReplies(comment, expandedMap);
  return subs.some(
    (sub) =>
      sub.content.message.toLowerCase().includes(normalizedKeyword) ||
      sub.member.uname.toLowerCase().includes(normalizedKeyword)
  );
}

export function countCommentFilterHits(
  comments: CommentReplyItem[],
  upMid?: number,
  expandedMap?: Record<number, CommentReplyItem[]>
): CommentFilterHits {
  let upCount = 0;
  let timestampCount = 0;
  for (const comment of comments) {
    if (matchesUp(comment, upMid, expandedMap)) upCount += 1;
    if (matchesTimestamp(comment, expandedMap)) timestampCount += 1;
  }
  return { upCount, timestampCount };
}

export function filterComments(
  comments: CommentReplyItem[],
  options: CommentFilterOptions
): CommentReplyItem[] {
  const { mode, keyword, upMid, expandedMap } = options;
  const normalizedKeyword = keyword.trim().toLowerCase();

  return comments.filter((comment) => {
    if (mode === "up" && !matchesUp(comment, upMid, expandedMap)) {
      return false;
    }
    if (mode === "timestamp" && !matchesTimestamp(comment, expandedMap)) {
      return false;
    }
    if (normalizedKeyword && !matchesKeyword(comment, normalizedKeyword, expandedMap)) {
      return false;
    }
    return true;
  });
}
