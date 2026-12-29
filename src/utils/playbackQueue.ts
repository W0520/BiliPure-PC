import type { RouteEntry } from "../types/bilibili";

export type PlaybackQueueSource = "watchlater" | "fav" | "collection" | "offline";
export type PlaybackQueueMode = "order" | "loop" | "shuffle";

export interface PlaybackQueueItem {
  bvid: string;
  aid?: number;
  cid?: number;
  title: string;
  duration?: number;
  pic?: string;
  ownerName?: string;
  localTaskId?: string;
  audioOnly?: boolean;
  fromWatchLater?: boolean;
}

export interface PlaybackQueue {
  id: string;
  title: string;
  source: PlaybackQueueSource;
  mode: PlaybackQueueMode;
  items: PlaybackQueueItem[];
  createdAt: number;
}

export const PLAYBACK_QUEUE_MODE_LABELS: Record<PlaybackQueueMode, string> = {
  order: "顺序",
  loop: "循环",
  shuffle: "随机",
};

export const PLAYBACK_QUEUE_SOURCE_LABELS: Record<PlaybackQueueSource, string> = {
  watchlater: "稍后再看",
  fav: "收藏夹",
  collection: "合集",
  offline: "离线缓存",
};

export function cyclePlaybackQueueMode(mode: PlaybackQueueMode): PlaybackQueueMode {
  if (mode === "order") return "loop";
  if (mode === "loop") return "shuffle";
  return "order";
}

export function findPlaybackQueueIndex(
  queue: PlaybackQueue,
  target: { bvid?: string; localTaskId?: string; cid?: number }
): number {
  if (!queue || queue.items.length === 0) return -1;
  if (target.localTaskId) {
    const byTask = queue.items.findIndex((item) => item.localTaskId === target.localTaskId);
    if (byTask >= 0) return byTask;
  }
  if (target.bvid) {
    if (target.cid && target.cid > 0) {
      const exact = queue.items.findIndex(
        (item) => item.bvid === target.bvid && item.cid === target.cid
      );
      if (exact >= 0) return exact;
    }
    return queue.items.findIndex((item) => item.bvid === target.bvid);
  }
  return -1;
}

export function getNextPlaybackQueueItem(
  queue: PlaybackQueue,
  currentIndex: number,
  rng: () => number = Math.random
): { index: number; item: PlaybackQueueItem } | null {
  const len = queue.items.length;
  if (len === 0) return null;

  if (queue.mode === "shuffle") {
    if (len === 1) return { index: 0, item: queue.items[0] };
    const safeCurr = currentIndex >= 0 && currentIndex < len ? currentIndex : -1;
    const poolSize = safeCurr >= 0 ? len - 1 : len;
    const rawPick = Math.floor(Math.max(0, Math.min(0.9999999, rng())) * poolSize);
    const nextIdx = safeCurr >= 0 && rawPick >= safeCurr ? rawPick + 1 : rawPick;
    return { index: nextIdx, item: queue.items[nextIdx] };
  }

  if (currentIndex < 0 || currentIndex >= len) {
    return { index: 0, item: queue.items[0] };
  }

  const nextIdx = currentIndex + 1;
  if (nextIdx < len) {
    return { index: nextIdx, item: queue.items[nextIdx] };
  }

  if (queue.mode === "loop") {
    return { index: 0, item: queue.items[0] };
  }

  return null;
}

export function getPrevPlaybackQueueItem(
  queue: PlaybackQueue,
  currentIndex: number,
  rng: () => number = Math.random
): { index: number; item: PlaybackQueueItem } | null {
  const len = queue.items.length;
  if (len === 0) return null;

  if (queue.mode === "shuffle") {
    if (len === 1) return { index: 0, item: queue.items[0] };
    const safeCurr = currentIndex >= 0 && currentIndex < len ? currentIndex : -1;
    const poolSize = safeCurr >= 0 ? len - 1 : len;
    const rawPick = Math.floor(Math.max(0, Math.min(0.9999999, rng())) * poolSize);
    const prevIdx = safeCurr >= 0 && rawPick >= safeCurr ? rawPick + 1 : rawPick;
    return { index: prevIdx, item: queue.items[prevIdx] };
  }

  if (currentIndex < 0 || currentIndex >= len) {
    return { index: 0, item: queue.items[0] };
  }

  const prevIdx = currentIndex - 1;
  if (prevIdx >= 0) {
    return { index: prevIdx, item: queue.items[prevIdx] };
  }

  if (queue.mode === "loop") {
    return { index: len - 1, item: queue.items[len - 1] };
  }

  return null;
}

export function buildPlaybackQueueRoute(
  item: PlaybackQueueItem,
  queue: PlaybackQueue
): RouteEntry {
  const isWatchLater = queue.source === "watchlater" || Boolean(item.fromWatchLater);
  return {
    page: "video",
    bvid: item.bvid,
    cid: item.cid,
    localTaskId: item.localTaskId,
    localAudioOnly: item.audioOnly,
    title: item.title,
    playbackQueueId: queue.id,
    fromWatchLater: isWatchLater ? true : undefined,
    watchLaterQueueId: queue.source === "watchlater" ? queue.id : undefined,
  };
}
