import { useEffect, useRef } from "react";
import type { ProxyInfo } from "../types/bilibili";
import { getImageUrl } from "../utils/format";

export interface UseMediaSessionOptions {
  enabled?: boolean;
  tabId?: string;
  isTabActive?: boolean;
  activePlayingTabId: string | null;
  title: string;
  artist?: string;
  album?: string;
  coverUrl?: string;
  proxyInfo: ProxyInfo | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  playbackRate: number;
  pagesCount: number;
  currentPage: number;
  onPlay: () => void;
  onPause: () => void;
  onSeekBy: (deltaSec: number) => void;
  onSeekTo: (targetSec: number) => void;
  onPrevTrack: () => void;
  onNextTrack: () => void;
}

const ACTION_LIST: MediaSessionAction[] = [
  "play",
  "pause",
  "seekbackward",
  "seekforward",
  "seekto",
  "previoustrack",
  "nexttrack",
];

// 模块级当前持有系统媒体会话的实例标识，避免后台标签卸载误清活跃媒体卡片
let activeSessionOwner: symbol | null = null;

/** 仅用于单元测试重置模块级会话持有者 */
export function resetMediaSessionOwnerForTest(): void {
  activeSessionOwner = null;
}

export function getMediaSessionOwnerForTest(): symbol | null {
  return activeSessionOwner;
}

/**
 * 判定当前播放器实例是否拥有系统级媒体会话控制权：
 * - 若 tabId 存在且 activePlayingTabId 非空：仅正在播放的标签拥有控制权
 * - 若 tabId 存在且 activePlayingTabId 为空：仅当前激活标签拥有控制权（暂停切后台仍可控）
 * - 若 tabId 缺失：跟随 isTabActive
 */
export function hasMediaSessionControl(
  tabId: string | undefined,
  isTabActive: boolean | undefined,
  activePlayingTabId: string | null
): boolean {
  if (tabId) {
    if (activePlayingTabId) {
      return activePlayingTabId === tabId;
    }
    return Boolean(isTabActive);
  }
  return Boolean(isTabActive);
}

/** 使用本地代理转换封面地址，防止 B 站防盗链导致系统媒体浮层裂图 */
export function buildMediaArtwork(
  coverUrl: string | undefined,
  proxyInfo: ProxyInfo | null
): MediaImage[] | undefined {
  if (!coverUrl || !coverUrl.trim()) return undefined;
  const proxied = getImageUrl(coverUrl, proxyInfo);
  if (!proxied || !proxied.trim()) return undefined;
  return [{ src: proxied }];
}

/** 生成合法的 setPositionState 参数；非法 duration / playbackRate 返回 null */
export function buildSafePositionState(
  position: number,
  duration: number,
  playbackRate: number
): MediaPositionState | null {
  if (!Number.isFinite(duration) || duration <= 0) return null;
  if (!Number.isFinite(playbackRate) || playbackRate <= 0) return null;
  const safePos = Number.isFinite(position)
    ? Math.max(0, Math.min(duration, position))
    : 0;
  return {
    duration,
    playbackRate,
    position: safePos,
  };
}

/** 根据分 P/剧集数量与当前页号判断是否启用上一曲/下一曲动作 */
export function resolveTrackActions(
  pagesCount: number,
  currentPage: number
): { hasPrev: boolean; hasNext: boolean } {
  if (pagesCount <= 1) {
    return { hasPrev: false, hasNext: false };
  }
  return {
    hasPrev: currentPage > 1,
    hasNext: currentPage < pagesCount,
  };
}

export interface PositionSnapshot {
  isPlaying: boolean;
  position: number;
  duration: number;
  playbackRate: number;
  updatedAtMs: number;
}

/** 节流判定是否需要向系统同步 setPositionState */
export function shouldEmitPositionUpdate(
  prev: PositionSnapshot | null,
  next: PositionSnapshot,
  minDeltaSec = 1.0
): boolean {
  if (!prev) return true;
  if (prev.isPlaying !== next.isPlaying) return true;
  if (Math.abs(next.duration - prev.duration) > 0.5) return true;
  if (Math.abs(next.playbackRate - prev.playbackRate) > 0.01) return true;
  if (Math.abs(next.position - prev.position) >= minDeltaSec) return true;
  return false;
}

function getNavigatorMediaSession(): MediaSession | null {
  try {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) {
      return null;
    }
    return navigator.mediaSession ?? null;
  } catch {
    return null;
  }
}

function safeSetActionHandler(
  ms: MediaSession,
  action: MediaSessionAction,
  handler: MediaSessionActionHandler | null
): void {
  try {
    ms.setActionHandler(action, handler);
  } catch {
    // 兼容部分平台/内核不支持特定动作
  }
}

export function claimMediaSessionOwner(owner: symbol): void {
  activeSessionOwner = owner;
}

export function clearMediaSessionIfOwner(owner: symbol): void {
  if (activeSessionOwner !== owner) return;
  activeSessionOwner = null;
  const ms = getNavigatorMediaSession();
  if (!ms) return;
  try {
    ms.playbackState = "none";
  } catch {
    // ignore
  }
  try {
    ms.metadata = null;
  } catch {
    // ignore
  }
  for (const action of ACTION_LIST) {
    safeSetActionHandler(ms, action, null);
  }
}

/** 接入 Windows 系统级媒体控制（SMTC / navigator.mediaSession） */
export function useMediaSession(options: UseMediaSessionOptions): void {
  const {
    enabled = true,
    tabId,
    isTabActive = true,
    activePlayingTabId,
    title,
    artist,
    album,
    coverUrl,
    proxyInfo,
    isPlaying,
    currentTime,
    duration,
    playbackRate,
    pagesCount,
    currentPage,
    onPlay,
    onPause,
    onSeekBy,
    onSeekTo,
    onPrevTrack,
    onNextTrack,
  } = options;

  const ownerRef = useRef<symbol>(Symbol("bilipure-media-session"));
  const lastPosRef = useRef<PositionSnapshot | null>(null);
  const callbacksRef = useRef({
    onPlay,
    onPause,
    onSeekBy,
    onSeekTo,
    onPrevTrack,
    onNextTrack,
  });
  callbacksRef.current = {
    onPlay,
    onPause,
    onSeekBy,
    onSeekTo,
    onPrevTrack,
    onNextTrack,
  };

  const hasControl =
    enabled && hasMediaSessionControl(tabId, isTabActive, activePlayingTabId);
  const { hasPrev, hasNext } = resolveTrackActions(pagesCount, currentPage);

  // 1. 持有控制权时绑定媒体动作回调；失去控制权时仅当前持有者清理
  useEffect(() => {
    const owner = ownerRef.current;
    if (!hasControl) {
      lastPosRef.current = null;
      clearMediaSessionIfOwner(owner);
      return;
    }

    activeSessionOwner = owner;
    const ms = getNavigatorMediaSession();
    if (!ms) return;

    safeSetActionHandler(ms, "play", () => {
      callbacksRef.current.onPlay();
    });
    safeSetActionHandler(ms, "pause", () => {
      callbacksRef.current.onPause();
    });
    safeSetActionHandler(ms, "seekbackward", (details) => {
      const offset =
        typeof details?.seekOffset === "number" && Number.isFinite(details.seekOffset) && details.seekOffset > 0
          ? details.seekOffset
          : 10;
      callbacksRef.current.onSeekBy(-offset);
    });
    safeSetActionHandler(ms, "seekforward", (details) => {
      const offset =
        typeof details?.seekOffset === "number" && Number.isFinite(details.seekOffset) && details.seekOffset > 0
          ? details.seekOffset
          : 10;
      callbacksRef.current.onSeekBy(offset);
    });
    safeSetActionHandler(ms, "seekto", (details) => {
      if (typeof details?.seekTime === "number" && Number.isFinite(details.seekTime)) {
        callbacksRef.current.onSeekTo(details.seekTime);
      }
    });
    safeSetActionHandler(
      ms,
      "previoustrack",
      hasPrev ? () => callbacksRef.current.onPrevTrack() : null
    );
    safeSetActionHandler(
      ms,
      "nexttrack",
      hasNext ? () => callbacksRef.current.onNextTrack() : null
    );
  }, [hasControl, hasPrev, hasNext]);

  // 2. 更新媒体元数据（封面走本地代理地址防裂图）
  useEffect(() => {
    if (!hasControl || activeSessionOwner !== ownerRef.current) return;
    const ms = getNavigatorMediaSession();
    if (!ms || typeof MediaMetadata === "undefined") return;
    try {
      const artwork = buildMediaArtwork(coverUrl, proxyInfo);
      const init: MediaMetadataInit = {
        title: title || "BiliPure PC",
        artist: artist || "",
        album: album || "BiliPure PC",
      };
      if (artwork) {
        init.artwork = artwork;
      }
      ms.metadata = new MediaMetadata(init);
      // 切换视频/分集元数据后重置位置节流快照，确保首秒即可同步系统媒体卡片进度条
      lastPosRef.current = null;
    } catch {
      // ignore unsupported MediaMetadata environment
    }
  }, [hasControl, title, artist, album, coverUrl, proxyInfo]);

  // 3. 同步播放状态与节流同步进度条
  useEffect(() => {
    if (!hasControl || activeSessionOwner !== ownerRef.current) return;
    const ms = getNavigatorMediaSession();
    if (!ms) return;

    try {
      ms.playbackState = isPlaying ? "playing" : "paused";
    } catch {
      // ignore
    }

    const posState = buildSafePositionState(currentTime, duration, playbackRate);
    if (!posState) return;

    const nextSnap: PositionSnapshot = {
      isPlaying,
      position: posState.position ?? 0,
      duration: posState.duration ?? 0,
      playbackRate: posState.playbackRate ?? 1,
      updatedAtMs: Date.now(),
    };
    if (!shouldEmitPositionUpdate(lastPosRef.current, nextSnap)) {
      return;
    }
    lastPosRef.current = nextSnap;
    try {
      if (typeof ms.setPositionState === "function") {
        ms.setPositionState(posState);
      }
    } catch {
      // ignore
    }
  }, [hasControl, isPlaying, currentTime, duration, playbackRate]);

  // 4. 组件卸载时仅当前真正持有会话的实例才允许清空
  useEffect(() => {
    const owner = ownerRef.current;
    return () => {
      clearMediaSessionIfOwner(owner);
    };
  }, []);
}
