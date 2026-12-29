import type { CoreSubtitleLang, DanmakuItem, SubtitleCue } from "../types/bilibili";

export const HOLD_SPEED_LEVELS = [1.5, 2.0, 2.5, 3.0] as const;

export function classifyCoreLang(lan: string): CoreSubtitleLang | "other" {
  const lower = (lan || "").trim().toLowerCase();
  const core = lower.startsWith("ai-trans-")
    ? lower.slice("ai-trans-".length)
    : lower.startsWith("ai-")
    ? lower.slice("ai-".length)
    : lower;
  if (core.startsWith("zh") || core.includes("hans") || core.includes("hant")) {
    return "zh";
  }
  if (core.startsWith("en")) {
    return "en";
  }
  if (core.startsWith("ja") || core.startsWith("jp")) {
    return "ja";
  }
  return "other";
}

export function getCoreLangLabel(lang: CoreSubtitleLang): string {
  if (lang === "zh") return "中文";
  if (lang === "en") return "英语";
  return "日语";
}

/**
 * 基于已按 from 排序的字幕数组执行 O(log N) 二分查找，返回当前视频时间点生效的字幕条。
 */
export function findActiveCueBinary(cues: SubtitleCue[], time: number): SubtitleCue | null {
  if (!cues || cues.length === 0) return null;
  let lo = 0;
  let hi = cues.length - 1;
  let candidate = -1;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].from <= time) {
      candidate = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (candidate < 0) return null;
  // 向前回看几条，以防存在轻微重叠时间戳的字幕条
  for (let i = candidate; i >= Math.max(0, candidate - 3); i--) {
    const cue = cues[i];
    if (time >= cue.from && time <= cue.to) {
      return cue;
    }
  }
  return null;
}

/**
 * 优先抽取当前时间点 ±60s 内高能弹幕切片（若不足 15 条则找全片密度最高的 120s 窗口），
 * 返回 40~60 条极具代表性的高能弹幕。
 */
export function selectHighlightDanmakus(
  danmakus: DanmakuItem[],
  currentTime: number,
  targetCount = 50
): DanmakuItem[] {
  if (!danmakus.length) return [];
  const sorted = [...danmakus].sort((a, b) => a.time - b.time);

  let slice = sorted.filter((d) => d.time >= currentTime - 60 && d.time <= currentTime + 60);
  if (slice.length < 15 && sorted.length >= 15) {
    // 滑窗寻找密度最高的 120s 区间
    let bestStart = 0;
    let bestLen = 0;
    let right = 0;
    for (let left = 0; left < sorted.length; left++) {
      while (right < sorted.length && sorted[right].time - sorted[left].time <= 120) {
        right++;
      }
      const len = right - left;
      if (len > bestLen) {
        bestLen = len;
        bestStart = left;
      }
    }
    slice = sorted.slice(bestStart, bestStart + bestLen);
  }
  if (slice.length === 0) slice = sorted;

  const limit = Math.min(60, Math.max(40, targetCount));
  if (slice.length <= limit) return slice;

  // 均匀跨时间抽样 + 优先保留权重较高弹幕
  const step = slice.length / limit;
  const picked: DanmakuItem[] = [];
  for (let i = 0; i < limit; i++) {
    const start = Math.floor(i * step);
    const end = Math.min(slice.length, Math.floor((i + 1) * step));
    let best = slice[start];
    for (let j = start + 1; j < end; j++) {
      if ((slice[j].weight || 0) > (best.weight || 0)) {
        best = slice[j];
      }
    }
    if (best) picked.push(best);
  }
  return picked;
}
