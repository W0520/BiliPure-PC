import { isWatchLaterItemWatched } from "../services/api";
import type { VideoCardItem } from "../types/bilibili";

export type WatchLaterSortMode = "default" | "duration_asc" | "duration_desc";

export interface WatchLaterFilterOptions {
  keyword: string;
  onlyUnwatched: boolean;
  sortBy: WatchLaterSortMode;
}

/** 按关键词、未看完状态与时长排序过滤稍后再看列表。 */
export function filterAndSortWatchLater(
  items: VideoCardItem[],
  opts: WatchLaterFilterOptions
): VideoCardItem[] {
  const kw = (opts.keyword ?? "").trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (opts.onlyUnwatched && isWatchLaterItemWatched(item)) {
      return false;
    }
    if (kw) {
      const title = (item.title || "").toLowerCase();
      const ownerName = (item.owner?.name || "").toLowerCase();
      const bvid = (item.bvid || "").toLowerCase();
      if (!title.includes(kw) && !ownerName.includes(kw) && !bvid.includes(kw)) {
        return false;
      }
    }
    return true;
  });

  if (opts.sortBy === "default") {
    return filtered;
  }

  return [...filtered].sort((a, b) => {
    const da = a.duration || 0;
    const db = b.duration || 0;
    return opts.sortBy === "duration_asc" ? da - db : db - da;
  });
}

/** 从过滤后的稍后再看列表中随机抽取一条（优先未看完）。 */
export function pickRandomWatchLaterItem(
  filteredItems: VideoCardItem[],
  rng: () => number = Math.random
): VideoCardItem | null {
  if (!Array.isArray(filteredItems) || filteredItems.length === 0) {
    return null;
  }
  const unwatched = filteredItems.filter((item) => !isWatchLaterItemWatched(item));
  const pool = unwatched.length > 0 ? unwatched : filteredItems;
  const idx = Math.min(pool.length - 1, Math.max(0, Math.floor(rng() * pool.length)));
  return pool[idx] ?? null;
}
