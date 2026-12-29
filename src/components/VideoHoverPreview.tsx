import React, { useEffect, useRef, useState } from "react";
import { apiGetVideoDetail, apiGetVideoshot } from "../services/api";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import type { VideoshotData } from "../types/bilibili";
import { formatDuration, getImageUrl } from "../utils/format";
import { videoshotCache } from "../utils/videoshotCache";
import { BiliImage } from "./BiliImage";

const videoshotPending = new Map<string, Promise<VideoshotData | null>>();

async function loadVideoshotForCard(
  bvid: string,
  cid: number | undefined,
  mockMode: boolean
): Promise<VideoshotData | null> {
  if (!bvid) return null;
  const cacheKey = `${mockMode ? "mock" : "real"}:${bvid}:${cid || 0}`;
  if (videoshotCache.has(cacheKey)) {
    return videoshotCache.get(cacheKey) || null;
  }
  const existing = videoshotPending.get(cacheKey);
  if (existing) return existing;

  const task = (async () => {
    try {
      let targetCid = cid || 0;
      if (!targetCid && !mockMode) {
        const detail = await apiGetVideoDetail(bvid, false);
        targetCid = detail?.cid || 0;
      }
      if (!targetCid && !mockMode) {
        videoshotCache.set(cacheKey, null);
        return null;
      }
      const res = await apiGetVideoshot(bvid, targetCid, mockMode);
      const valid = res?.image?.length ? res : null;
      videoshotCache.set(cacheKey, valid);
      return valid;
    } catch {
      videoshotCache.set(cacheKey, null);
      return null;
    } finally {
      videoshotPending.delete(cacheKey);
    }
  })();

  videoshotPending.set(cacheKey, task);
  return task;
}

interface VideoHoverPreviewProps {
  bvid: string;
  cid?: number;
  pic: string;
  alt: string;
  duration?: number;
  className?: string;
  imgClassName?: string;
  onPreviewActiveChange?: (active: boolean) => void;
  onFinalLoad?: () => void;
  onFinalError?: () => void;
  children?: React.ReactNode;
}

export const VideoHoverPreview: React.FC<VideoHoverPreviewProps> = ({
  bvid,
  cid,
  pic,
  alt,
  duration = 0,
  className = "",
  imgClassName = "",
  onPreviewActiveChange,
  onFinalLoad,
  onFinalError,
  children,
}) => {
  const { proxyInfo } = useAppStore();
  const { data: localData } = useLocalStore();
  const hoverPreviewEnabled = localData.settings.hoverPreview;
  const mockMode = localData.settings.mockMode;

  const [hovered, setHovered] = useState(false);
  const [scrubRatio, setScrubRatio] = useState<number | null>(null);
  const [videoshot, setVideoshot] = useState<VideoshotData | null>(null);
  const mountedRef = useRef(true);
  const requestedRef = useRef(false);
  const onPreviewActiveChangeRef = useRef(onPreviewActiveChange);
  onPreviewActiveChangeRef.current = onPreviewActiveChange;

  useEffect(() => {
    mountedRef.current = true;
    requestedRef.current = false;
    setVideoshot(null);
    return () => {
      mountedRef.current = false;
    };
  }, [bvid, cid, mockMode]);

  const handleMouseEnter = () => {
    setHovered(true);
    if (!hoverPreviewEnabled || requestedRef.current || !bvid) return;
    requestedRef.current = true;
    void loadVideoshotForCard(bvid, cid, mockMode).then((res) => {
      if (mountedRef.current && res?.image?.length) {
        setVideoshot(res);
      }
    });
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!hoverPreviewEnabled) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setScrubRatio(ratio);
  };

  const handleMouseLeave = () => {
    setHovered(false);
    setScrubRatio(null);
  };

  const previewFrame = (() => {
    if (!hoverPreviewEnabled || !hovered || scrubRatio === null || !videoshot?.image?.length) {
      return null;
    }
    const xLen = videoshot.img_x_len || 10;
    const yLen = videoshot.img_y_len || 10;
    const perPage = xLen * yLen;
    const totalCount = Math.min(
      videoshot.image.length * perPage,
      videoshot.index?.length || perPage
    );
    const frameIdx = Math.min(
      Math.max(0, totalCount - 1),
      Math.max(0, Math.floor(scrubRatio * totalCount))
    );
    const pageIdx = Math.min(videoshot.image.length - 1, Math.floor(frameIdx / perPage));
    const localIdx = frameIdx % perPage;
    const col = localIdx % xLen;
    const row = Math.floor(localIdx / xLen);

    const maxIndexSec =
      videoshot.index?.length && videoshot.index[videoshot.index.length - 1] > 0
        ? videoshot.index[videoshot.index.length - 1]
        : 0;
    const effectiveDuration = duration > 0 ? duration : maxIndexSec;
    const previewTimeSec =
      videoshot.index?.[frameIdx] !== undefined && duration <= 0
        ? videoshot.index[frameIdx]
        : effectiveDuration * scrubRatio;

    return {
      style: {
        backgroundImage: `url("${getImageUrl(videoshot.image[pageIdx], proxyInfo)}")`,
        backgroundSize: `${xLen * 100}% ${yLen * 100}%`,
        backgroundPosition: `${(col / Math.max(1, xLen - 1)) * 100}% ${(row / Math.max(1, yLen - 1)) * 100}%`,
      } as React.CSSProperties,
      ratio: scrubRatio,
      previewTimeSec,
      hasDuration: effectiveDuration > 0,
    };
  })();

  const isPreviewActive = Boolean(previewFrame);

  useEffect(() => {
    onPreviewActiveChangeRef.current?.(isPreviewActive);
  }, [isPreviewActive]);

  return (
    <div
      className={`relative overflow-hidden bg-[var(--bg-elevated)] ${className}`}
      onMouseEnter={handleMouseEnter}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
    >
      <BiliImage
        src={pic}
        proxyInfo={proxyInfo}
        fallbackType="cover"
        alt={alt}
        loading="lazy"
        onFinalLoad={onFinalLoad}
        onFinalError={onFinalError}
        className={`w-full h-full object-cover transition-transform duration-300 ${
          hovered ? "scale-[1.03]" : "scale-100"
        } ${imgClassName}`}
      />

      {previewFrame && (
        <div
          data-testid="video-hover-preview-layer"
          className="absolute inset-0 bg-black pointer-events-none z-[5]"
          style={previewFrame.style}
        >
          {previewFrame.hasDuration && (
            <div
              style={{
                left: `${Math.min(86, Math.max(14, previewFrame.ratio * 100))}%`,
              }}
              className="absolute bottom-2 -translate-x-1/2 px-1.5 py-0.5 rounded bg-black/80 text-white text-[10px] font-mono tabular-nums shadow backdrop-blur-xs whitespace-nowrap"
            >
              {formatDuration(previewFrame.previewTimeSec)}
            </div>
          )}
          <div className="absolute bottom-0 inset-x-0 h-[3px] bg-white/25">
            <div
              style={{ width: `${previewFrame.ratio * 100}%` }}
              className="h-full bg-[var(--accent)] transition-[width] duration-75"
            />
          </div>
        </div>
      )}

      {children}
    </div>
  );
};
