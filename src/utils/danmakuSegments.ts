import { apiGetDanmakuSegment } from "../services/api";
import type { DanmakuItem } from "../types/bilibili";

export const DANMAKU_SEGMENT_SECONDS = 360;

export function calcTotalDanmakuSegments(durationSec: number): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 1;
  return Math.max(1, Math.ceil(durationSec / DANMAKU_SEGMENT_SECONDS));
}

/**
 * 计算分段拉取顺序：优先拉取起播时间所在分片，再由近及远拉取其余分片
 */
export function buildSegmentFetchOrder(totalSegments: number, startTimeSec = 0): number[] {
  const total = Math.max(1, Math.floor(totalSegments));
  const safeTime = Number.isFinite(startTimeSec) && startTimeSec > 0 ? startTimeSec : 0;
  const preferred = Math.min(total, Math.max(1, Math.floor(safeTime / DANMAKU_SEGMENT_SECONDS) + 1));

  const rest: number[] = [];
  for (let i = 1; i <= total; i++) {
    if (i !== preferred) rest.push(i);
  }
  rest.sort((a, b) => {
    const da = Math.abs(a - preferred);
    const db = Math.abs(b - preferred);
    if (da !== db) return da - db;
    // 同距离优先后面的分片，符合顺向观看预期
    return b - a;
  });

  return [preferred, ...rest];
}

/**
 * 按 id 去重合并增量弹幕并严格按 time 升序排序
 */
export function mergeAndDedupeDanmakus(
  existing: DanmakuItem[],
  incoming: DanmakuItem[]
): DanmakuItem[] {
  if (incoming.length === 0) return existing;
  const map = new Map<string, DanmakuItem>();
  for (const dm of existing) {
    if (!map.has(dm.id)) map.set(dm.id, dm);
  }
  for (const dm of incoming) {
    if (!map.has(dm.id)) map.set(dm.id, dm);
  }
  return Array.from(map.values()).sort((a, b) => a.time - b.time);
}

export interface SegmentLoadedInfo {
  segmentIndex: number;
  totalSegments: number;
  segmentCount: number;
  mergedCount: number;
  failed: boolean;
}

export interface LoadDanmakuSegmentsOptions {
  cid: number;
  durationSec: number;
  startTimeSec?: number;
  mockMode: boolean;
  concurrency?: number;
  /** 跳过已成功拉取过的分片索引（用于视频时长延迟就绪后的增量补拉） */
  skipSegments?: Set<number>;
  signal?: AbortSignal;
  isCancelled: () => boolean;
  onUpdate: (merged: DanmakuItem[]) => void;
  onSegmentLoaded?: (info: SegmentLoadedInfo) => void;
}

async function fetchSegmentWithRetry(
  cid: number,
  segIdx: number,
  mockMode: boolean,
  cancelled: () => boolean
): Promise<{ items: DanmakuItem[]; failed: boolean }> {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (cancelled()) return { items: [], failed: false };
    try {
      const items = await apiGetDanmakuSegment(cid, segIdx, mockMode);
      return { items, failed: false };
    } catch {
      if (attempt === 0 && !cancelled()) {
        await new Promise((r) => setTimeout(r, 800));
        continue;
      }
      return { items: [], failed: true };
    }
  }
  return { items: [], failed: true };
}

/**
 * 启动优先加载当前起播所在分片，再以有限并发拉取全片其余 6 分钟分片（支持增量补拉与失败退避重试）
 */
export async function loadAllDanmakuSegments({
  cid,
  durationSec,
  startTimeSec = 0,
  mockMode,
  concurrency = 2,
  skipSegments,
  signal,
  isCancelled,
  onUpdate,
  onSegmentLoaded,
}: LoadDanmakuSegmentsOptions): Promise<void> {
  if (!cid || cid <= 0) return;

  const cancelled = () => isCancelled() || Boolean(signal?.aborted);
  if (cancelled()) return;

  const total = calcTotalDanmakuSegments(durationSec);
  const fullOrder = buildSegmentFetchOrder(total, startTimeSec);
  const order = skipSegments ? fullOrder.filter((idx) => !skipSegments.has(idx)) : fullOrder;
  if (order.length === 0) return;
  let merged: DanmakuItem[] = [];

  // 第一步：优先拉取当前起播时间所在分片，保证开播/续播秒出弹幕
  const firstRes = await fetchSegmentWithRetry(cid, order[0], mockMode, cancelled);
  if (cancelled()) return;
  if (!firstRes.failed) {
    merged = mergeAndDedupeDanmakus(merged, firstRes.items);
    onUpdate(merged);
  }
  onSegmentLoaded?.({
    segmentIndex: order[0],
    totalSegments: total,
    segmentCount: firstRes.items.length,
    mergedCount: merged.length,
    failed: firstRes.failed,
  });

  const remaining = order.slice(1);
  if (remaining.length === 0) return;

  // 第二步：并发限流拉取其余分片并增量合并
  const workerCount = Math.max(1, Math.min(3, concurrency, remaining.length));
  let cursor = 0;

  const worker = async () => {
    while (!cancelled()) {
      const idx = cursor;
      cursor += 1;
      if (idx >= remaining.length) break;
      const segIdx = remaining[idx];
      const segRes = await fetchSegmentWithRetry(cid, segIdx, mockMode, cancelled);
      if (cancelled()) return;
      if (!segRes.failed && segRes.items.length > 0) {
        merged = mergeAndDedupeDanmakus(merged, segRes.items);
        onUpdate(merged);
      }
      onSegmentLoaded?.({
        segmentIndex: segIdx,
        totalSegments: total,
        segmentCount: segRes.items.length,
        mergedCount: merged.length,
        failed: segRes.failed,
      });
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
}
