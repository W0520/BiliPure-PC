import type { VideoshotData } from "../types/bilibili";

export const MAX_VIDEOSHOT_CACHE_ENTRIES = 200;

/**
 * 轻量有界 LRU 缓存：基于 JS Map 插入顺序语义，命中时刷新至最新位置，超限时淘汰最旧条目。
 */
export class BoundedLruCache<K, V> {
  private readonly store = new Map<K, V>();
  private readonly maxEntries: number;

  constructor(maxEntries: number = MAX_VIDEOSHOT_CACHE_ENTRIES) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
  }

  get size(): number {
    return this.store.size;
  }

  has(key: K): boolean {
    return this.store.has(key);
  }

  get(key: K): V | undefined {
    if (!this.store.has(key)) return undefined;
    const value = this.store.get(key) as V;
    this.store.delete(key);
    this.store.set(key, value);
    return value;
  }

  set(key: K, value: V): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    }
    this.store.set(key, value);
    while (this.store.size > this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      this.store.delete(oldestKey);
    }
  }

  clear(): void {
    this.store.clear();
  }

  keys(): IterableIterator<K> {
    return this.store.keys();
  }
}

export const videoshotCache = new BoundedLruCache<string, VideoshotData | null>(
  MAX_VIDEOSHOT_CACHE_ENTRIES
);
