import { compileSafeFilterMatchers } from "../core/contentFilter";
import type { DanmakuItem, LiveDanmakuEvent } from "../types/bilibili";
import { parseBiliVideoInput } from "./format";

export const MAX_LIVE_CHAT_MESSAGES = 300;

/**
 * 追加实时聊天室弹幕并做去重与上限截断（默认保留最近 300 条，防长时间观看内存增长）。
 */
export function appendLiveChatMessage(
  list: LiveDanmakuEvent[],
  incoming: LiveDanmakuEvent,
  maxLen = MAX_LIVE_CHAT_MESSAGES
): LiveDanmakuEvent[] {
  if (!incoming || incoming.kind !== "danmaku" || !incoming.content.trim()) {
    return list;
  }
  if (list.some((item) => item.id === incoming.id)) {
    return list;
  }
  const next = [...list, incoming];
  if (next.length > maxLen) {
    return next.slice(next.length - maxLen);
  }
  return next;
}

/**
 * 批量合并历史弹幕（用于冷启动与 WS 断线低频兜底拉取）。
 */
export function mergeLiveChatBatch(
  list: LiveDanmakuEvent[],
  batch: LiveDanmakuEvent[],
  maxLen = MAX_LIVE_CHAT_MESSAGES
): LiveDanmakuEvent[] {
  let next = list;
  for (const item of batch) {
    next = appendLiveChatMessage(next, item, maxLen);
  }
  return next;
}

/**
 * 按全局屏蔽词（含安全正则）与右侧聊天室搜索关键词过滤弹幕列表。
 */
export function filterLiveChatMessages(
  list: LiveDanmakuEvent[],
  blockedKeywords: string[],
  searchKeyword: string
): LiveDanmakuEvent[] {
  const matchers = compileSafeFilterMatchers(blockedKeywords);
  const kw = searchKeyword.trim().toLowerCase();
  return list.filter((item) => {
    if (matchers.some((fn) => fn(item.content))) return false;
    if (kw) {
      const hitContent = item.content.toLowerCase().includes(kw);
      const hitUser = (item.uname || "").toLowerCase().includes(kw);
      if (!hitContent && !hitUser) return false;
    }
    return true;
  });
}

/**
 * 将实时直播弹幕事件转换为 DanmakuCanvas 所需的 DanmakuItem（赋予当前画布时钟 + 0.05s 立即发射）。
 */
export function liveEventToCanvasDanmaku(
  evt: LiveDanmakuEvent,
  currentCanvasTime: number
): DanmakuItem {
  const mode = evt.mode === 4 || evt.mode === 5 ? evt.mode : 1;
  return {
    id: evt.id,
    time: Math.max(0, currentCanvasTime + 0.05),
    mode,
    fontSize: 25,
    color: evt.color || 0xffffff,
    colorHex: evt.colorHex || "#FFFFFF",
    content: evt.content,
    ctime: evt.timestamp,
    weight: 10,
  };
}

/**
 * 解析纯净直播大厅的直达输入框：兼容纯数字房间号、`live.bilibili.com/...`、`live:<id>`。
 */
export function parseLiveLobbyInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{1,12}$/.test(trimmed)) {
    const id = Number(trimmed);
    return Number.isInteger(id) && id > 0 ? id : null;
  }
  const parsed = parseBiliVideoInput(trimmed);
  if (parsed?.liveRoomId && parsed.liveRoomId > 0) {
    return parsed.liveRoomId;
  }
  return null;
}

export function liveStatusLabel(status: number): {
  text: string;
  dotClass: string;
} {
  if (status === 1) {
    return { text: "直播中", dotClass: "bg-emerald-500 animate-pulse" };
  }
  if (status === 2) {
    return { text: "轮播中", dotClass: "bg-amber-500" };
  }
  return { text: "未开播", dotClass: "bg-zinc-400" };
}
