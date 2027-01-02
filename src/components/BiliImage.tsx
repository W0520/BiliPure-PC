import React, { useEffect, useMemo, useRef, useState } from "react";
import { useAppStore } from "../store/appStore";
import type { ProxyInfo } from "../types/bilibili";
import {
  extractOriginalUrlFromProxy,
  getDirectImageFallbackUrl,
  getImageUrl,
} from "../utils/format";

export type BiliImageFallbackType = "cover" | "avatar" | "emote" | "banner";

export const IMAGE_PROXY_LOAD_TIMEOUT_MS = 6000;

/** 判断候选图片地址是否为本地代理 /image URL（仅代理候选启用挂起超时兜底） */
export function isProxyImageCandidate(url: string): boolean {
  return /^http:\/\/127\.0\.0\.1:\d+\/image\?/i.test(url.trim());
}

const FALLBACK_SVGS: Record<BiliImageFallbackType, string> = {
  cover:
    "data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 160 100'%3E%3Crect width='160' height='100' fill='%2327272a'/%3E%3Cg fill='none' stroke='%2371717a' stroke-width='3' stroke-linecap='round' stroke-linejoin='round' opacity='0.7'%3E%3Crect x='54' y='30' width='52' height='40' rx='6'/%3E%3Cpath d='M74 42l14 8-14 8z' fill='%2371717a' stroke='none'/%3E%3C/g%3E%3C/svg%3E",
  avatar:
    "data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 80 80'%3E%3Crect width='80' height='80' fill='%233f3f46'/%3E%3Ccircle cx='40' cy='31' r='13' fill='%23a1a1aa' opacity='0.75'/%3E%3Cpath d='M18 68c2-14 11-21 22-21s20 7 22 21' fill='%23a1a1aa' opacity='0.75'/%3E%3C/svg%3E",
  emote:
    "data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40'%3E%3Crect width='40' height='40' rx='8' fill='%233f3f46'/%3E%3Ccircle cx='20' cy='20' r='10' fill='none' stroke='%23a1a1aa' stroke-width='2'/%3E%3Ccircle cx='16.5' cy='18' r='1.3' fill='%23a1a1aa'/%3E%3Ccircle cx='23.5' cy='18' r='1.3' fill='%23a1a1aa'/%3E%3Cpath d='M16 23.5c1.2 1.4 2.5 2 4 2s2.8-.6 4-2' fill='none' stroke='%23a1a1aa' stroke-width='1.8' stroke-linecap='round'/%3E%3C/svg%3E",
  banner:
    "data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 320 90'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0%25' stop-color='%2327272a'/%3E%3Cstop offset='100%25' stop-color='%233f3f46'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='320' height='90' fill='url(%23g)'/%3E%3C/svg%3E",
};

/**
 * 去除 B 站图片缩放/转码后缀（如 @412w_232h_1c.webp / @120w.avif），得到原图 HTTPS URL。
 */
function stripBiliImageSuffix(url: string): string {
  if (!url || url.startsWith("data:") || url.startsWith("blob:")) return "";
  try {
    const parsed = new URL(url);
    const cleanedPath = parsed.pathname.replace(/@[^/]+\.(webp|avif|jpg|jpeg|png)$/i, "");
    if (cleanedPath === parsed.pathname) return "";
    parsed.pathname = cleanedPath;
    return parsed.toString();
  } catch {
    return "";
  }
}

/**
 * 生成图片多级容错回退链：
 * 1. 首选本地防盗链代理 URL（若传入本身已是代理 URL，保留其为候选 0）
 * 2. 直连 HTTPS URL（绕过本地代理异常）
 * 3. 剥离 @...webp/avif 缩放后缀的原始 HTTPS URL（兼容部分老旧解码器不支持 avif/webp）
 */
export function buildImageFallbackChain(
  rawSrc?: string,
  proxyInfo?: ProxyInfo | null
): string[] {
  const trimmed = rawSrc?.trim() || "";
  if (!trimmed) return [];

  const chain: string[] = [];
  const pushUnique = (u: string) => {
    if (u && !chain.includes(u)) chain.push(u);
  };

  const unwrapped = extractOriginalUrlFromProxy(trimmed);
  if (unwrapped) {
    // 调用方已提前拼接了代理 URL：先走原代理，再直连 HTTPS，最后去缩放后缀
    pushUnique(trimmed);
    pushUnique(getDirectImageFallbackUrl(unwrapped));
    const stripped = stripBiliImageSuffix(unwrapped);
    if (stripped) pushUnique(stripped);
    return chain;
  }

  const primary = getImageUrl(trimmed, proxyInfo);
  pushUnique(primary);

  const direct = getDirectImageFallbackUrl(trimmed);
  pushUnique(direct);

  const stripped = stripBiliImageSuffix(direct);
  if (stripped) pushUnique(stripped);

  return chain;
}

export interface BiliImageProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, "src"> {
  src?: string;
  proxyInfo?: ProxyInfo | null;
  fallbackType?: BiliImageFallbackType;
  /** 真实候选图片最终加载成功时触发（不含内置占位 SVG） */
  onFinalLoad?: () => void;
  /** 所有回退候选全部失败（或无有效候选）时触发 */
  onFinalError?: () => void;
}

/**
 * 计算图片失败后的下一回退状态（便于单测独立验证状态转换）。
 */
export function advanceImageFallbackState(
  currentAttemptIdx: number,
  candidateCount: number
): { nextIdx: number; exhausted: boolean } {
  const nextIdx = currentAttemptIdx + 1;
  return {
    nextIdx,
    exhausted: nextIdx >= candidateCount,
  };
}

export const BiliImage: React.FC<BiliImageProps> = ({
  src,
  proxyInfo: propProxyInfo,
  fallbackType = "cover",
  onLoad,
  onError,
  onFinalLoad,
  onFinalError,
  alt = "",
  ...rest
}) => {
  const storeProxyInfo = useAppStore((s) => s.proxyInfo);
  const effectiveProxy = propProxyInfo !== undefined ? propProxyInfo : storeProxyInfo;
  const imgRef = useRef<HTMLImageElement>(null);

  const candidates = useMemo(
    () => buildImageFallbackChain(src, effectiveProxy),
    [src, effectiveProxy?.baseUrl, effectiveProxy?.token]
  );

  const [attemptIdx, setAttemptIdx] = useState(0);
  const settledRef = useRef(false);

  useEffect(() => {
    setAttemptIdx(0);
    settledRef.current = false;
    if (candidates.length === 0) {
      onFinalError?.();
      return;
    }
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0 && img.currentSrc === candidates[0]) {
      settledRef.current = true;
      onFinalLoad?.();
    }
  }, [src, effectiveProxy?.baseUrl, effectiveProxy?.token, candidates.length]);

  const placeholder = FALLBACK_SVGS[fallbackType] || FALLBACK_SVGS.cover;
  const currentSrc = attemptIdx < candidates.length ? candidates[attemptIdx] : placeholder;
  const isShowingPlaceholder = attemptIdx >= candidates.length;

  useEffect(() => {
    settledRef.current = false;
    if (isShowingPlaceholder || attemptIdx + 1 >= candidates.length) return;
    if (!isProxyImageCandidate(currentSrc)) return;

    const timer = window.setTimeout(() => {
      if (settledRef.current) return;
      const img = imgRef.current;
      if (img && img.complete && img.naturalWidth > 0) {
        settledRef.current = true;
        return;
      }
      useAppStore.getState().incrementImageProxyTimeout();
      setAttemptIdx((prev) => (prev === attemptIdx ? prev + 1 : prev));
    }, IMAGE_PROXY_LOAD_TIMEOUT_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [src, currentSrc, attemptIdx, candidates.length, isShowingPlaceholder]);

  return (
    <img
      {...rest}
      ref={imgRef}
      src={currentSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      onLoad={(e) => {
        settledRef.current = true;
        if (!isShowingPlaceholder) {
          onFinalLoad?.();
        }
        onLoad?.(e);
      }}
      onError={(e) => {
        settledRef.current = true;
        if (!isShowingPlaceholder) {
          const { nextIdx, exhausted } = advanceImageFallbackState(
            attemptIdx,
            candidates.length
          );
          setAttemptIdx(nextIdx);
          if (exhausted) {
            useAppStore.getState().incrementImageFallbackExhausted();
            onFinalError?.();
          }
        }
        onError?.(e);
      }}
    />
  );
};
