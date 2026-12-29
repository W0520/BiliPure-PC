import React, { useEffect, useMemo, useRef } from "react";
import { compileSafeFilterMatchers } from "../core/contentFilter";
import type { DanmakuConfig, DanmakuItem } from "../types/bilibili";
import { mergeSimilarDanmakus } from "../utils/danmakuMerge";

interface Props {
  danmakus: DanmakuItem[];
  currentTime: number;
  isPlaying: boolean;
  isBuffering: boolean;
  hasFrame: boolean;
  playbackRate: number;
  config: DanmakuConfig;
  blockedKeywords: string[];
  isVisible?: boolean;
}

export interface ActiveSprite {
  item: DanmakuItem;
  lane: number;
  x: number;
  width: number;
  baseTextWidth: number;
  badgeText: string;
  badgeTextWidth: number;
  badgeFontSize: number;
  itemFontSize: number;
  mainFont: string;
  badgeFont: string;
  speedPxPerSec: number;
  spawnTime: number;
}

const SCROLL_LANE_GAP_PX = 28;
const SCROLL_SPAWN_OFFSET_PX = 12;
const MAX_SPAWN_PER_FRAME = 6;
const EMIT_BACK_WINDOW_SEC = 0.35;
const EMIT_AHEAD_WINDOW_SEC = 0.08;

export function lowerBoundDanmakuTime(items: DanmakuItem[], targetTime: number): number {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (items[mid].time < targetTime) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * 严格判定滚动弹幕轨道是否可放置新弹幕：
 * 1) 上一条尾部必须已进入画布且留出安全间距；
 * 2) 新弹幕即使文本更长速度更快，也绝不能在穿越画布期间追尾上一条弹幕。
 */
export function canPlaceScrollOnLane(
  lastOnLane: Pick<ActiveSprite, "x" | "width" | "speedPxPerSec"> | undefined,
  canvasWidth: number,
  newSpeedPxPerSec: number,
  playbackRate: number
): boolean {
  if (!lastOnLane) return true;
  const lastTail = lastOnLane.x + lastOnLane.width;
  if (lastTail + SCROLL_LANE_GAP_PX > canvasWidth) {
    return false;
  }

  const rate = Math.max(0.25, playbackRate);
  if (newSpeedPxPerSec <= lastOnLane.speedPxPerSec) {
    return true;
  }

  const newHeadStart = canvasWidth + SCROLL_SPAWN_OFFSET_PX;
  const currentGap = newHeadStart - lastTail;
  const oldRemainingTime = Math.max(0, lastTail / (lastOnLane.speedPxPerSec * rate));
  const catchupDistance = (newSpeedPxPerSec - lastOnLane.speedPxPerSec) * rate * oldRemainingTime;
  return currentGap - catchupDistance >= SCROLL_LANE_GAP_PX;
}

export const DanmakuCanvas: React.FC<Props> = ({
  danmakus,
  currentTime,
  isPlaying,
  isBuffering,
  hasFrame,
  playbackRate,
  config,
  blockedKeywords,
  isVisible = true,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const canAdvance = isPlaying && !isBuffering && hasFrame && isVisible;

  const stateRef = useRef({
    currentTime,
    canAdvance,
    playbackRate,
    config,
  });
  stateRef.current = { currentTime, canAdvance, playbackRate, config };

  const filteredDanmakus = useMemo(() => {
    const matchers = compileSafeFilterMatchers(blockedKeywords);
    return danmakus.filter((dm) => {
      if (config.blockTop && dm.mode === 5) return false;
      if (config.blockBottom && dm.mode === 4) return false;
      if (config.blockScroll && (dm.mode <= 3 || dm.mode === 6)) return false;
      if (config.blockColor && (dm.color & 0xffffff) !== 0xffffff) return false;
      if (config.blockLargeFont && dm.fontSize > 25) return false;
      if (matchers.some((fn) => fn(dm.content))) return false;
      return true;
    });
  }, [
    danmakus,
    blockedKeywords,
    config.blockTop,
    config.blockBottom,
    config.blockScroll,
    config.blockColor,
    config.blockLargeFont,
  ]);

  const displayDanmakus = useMemo(() => {
    if (config.mergeSimilar) {
      return mergeSimilarDanmakus(filteredDanmakus);
    }
    return [...filteredDanmakus].sort((a, b) => a.time - b.time);
  }, [filteredDanmakus, config.mergeSimilar]);

  const maxRepeatCount = useMemo(() => {
    let maxVal = 1;
    for (const dm of displayDanmakus) {
      if ((dm.repeatCount || 1) > maxVal) maxVal = dm.repeatCount || 1;
    }
    return maxVal;
  }, [displayDanmakus]);

  const displayDanmakusRef = useRef<DanmakuItem[]>(displayDanmakus);
  const spritesRef = useRef<ActiveSprite[]>([]);
  const spawnedIdsRef = useRef<Set<string>>(new Set());
  const cursorRef = useRef(0);
  const needCursorSyncRef = useRef(true);
  const smoothTimeRef = useRef(currentTime);
  const prevPropTimeRef = useRef(currentTime);
  const drawOnceRef = useRef<(() => void) | null>(null);
  const lastFontScaleRef = useRef(config.fontScale);

  // 当弹幕数据增量到达（多分片合并）或清空时更新引用并请求游标重新对齐
  useEffect(() => {
    displayDanmakusRef.current = displayDanmakus;
    if (displayDanmakus.length === 0) {
      spritesRef.current.length = 0;
      spawnedIdsRef.current.clear();
      cursorRef.current = 0;
    }
    needCursorSyncRef.current = true;
    drawOnceRef.current?.();
  }, [displayDanmakus]);

  // 字号变化时清理缓存宽度，确保下一帧按新字号重测
  useEffect(() => {
    if (lastFontScaleRef.current !== config.fontScale) {
      lastFontScaleRef.current = config.fontScale;
      spritesRef.current.length = 0;
      spawnedIdsRef.current.clear();
      needCursorSyncRef.current = true;
      drawOnceRef.current?.();
    }
  }, [config.fontScale]);

  // 时间跳变（起播定位 / 云端续播 / 拖拽 Seek / 空降跳过 / 重播）时清空画布并对齐游标
  useEffect(() => {
    if (Math.abs(currentTime - prevPropTimeRef.current) > 1.0) {
      spritesRef.current.length = 0;
      spawnedIdsRef.current.clear();
      smoothTimeRef.current = currentTime;
      needCursorSyncRef.current = true;
      drawOnceRef.current?.();
    }
    prevPropTimeRef.current = currentTime;
  }, [currentTime]);

  useEffect(() => {
    spritesRef.current.length = 0;
    spawnedIdsRef.current.clear();
    smoothTimeRef.current = stateRef.current.currentTime;
    needCursorSyncRef.current = true;
    drawOnceRef.current?.();
  }, [config.mergeSimilar]);

  // 标签页从后台切回可见时立即清空并对齐当前时间轴
  const wasVisibleRef = useRef(isVisible);
  useEffect(() => {
    if (isVisible && !wasVisibleRef.current) {
      spritesRef.current.length = 0;
      spawnedIdsRef.current.clear();
      smoothTimeRef.current = stateRef.current.currentTime;
      needCursorSyncRef.current = true;
      drawOnceRef.current?.();
    }
    wasVisibleRef.current = isVisible;
  }, [isVisible]);

  // 配置变更时在暂停态也按需重绘 1 帧
  useEffect(() => {
    drawOnceRef.current?.();
  }, [
    config.enabled,
    config.opacity,
    config.areaRatio,
    config.preventMask,
    config.protectSubtitle,
    config.subtitleSafeBottomRatio,
    config.maxOnScreen,
  ]);

  // 核心渲染循环：仅在播放中且弹幕开启且页面可见时运行 RAF；暂停/隐藏立即停绘降功耗
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let lastFrameTs = performance.now();
    let logicalW = 0;
    let logicalH = 0;

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = window.devicePixelRatio || 1;
      const w = parent.clientWidth;
      const h = parent.clientHeight;
      logicalW = w;
      logicalH = h;
      const targetW = Math.floor(w * dpr);
      const targetH = Math.floor(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    };

    const renderFrame = (nowTs: number, allowScheduleNext: boolean) => {
      const rawDt = Math.max(0, (nowTs - lastFrameTs) / 1000);
      lastFrameTs = nowTs;
      if (logicalW === 0 || logicalH === 0) {
        resize();
      }

      const { currentTime: propTime, canAdvance: advancing, playbackRate: rate, config: cfg } =
        stateRef.current;

      if (rawDt > 1.0 && advancing) {
        spritesRef.current.length = 0;
        spawnedIdsRef.current.clear();
        smoothTimeRef.current = propTime;
        needCursorSyncRef.current = true;
      }

      const dt = Math.min(0.08, rawDt);
      if (advancing) {
        smoothTimeRef.current += dt * rate;
        if (Math.abs(smoothTimeRef.current - propTime) > 0.35) {
          smoothTimeRef.current = propTime;
        }
      } else {
        smoothTimeRef.current = propTime;
      }

      const t = smoothTimeRef.current;
      const w = logicalW || canvas.clientWidth;
      const h = logicalH || canvas.clientHeight;
      ctx.clearRect(0, 0, w, h);

      if (cfg.enabled && w > 0 && h > 0) {
        const fontSize = Math.round(22 * cfg.fontScale);
        const lineHeight = fontSize + 8;

        // 防挡字幕保护区：底部保留 15%~30%（默认 20%）不排布滚动/底部弹幕
        const protectSub = cfg.protectSubtitle ?? true;
        const safeRatio = protectSub
          ? Math.max(0.15, Math.min(0.3, cfg.subtitleSafeBottomRatio ?? 0.2))
          : 0;
        const usableBottomY = Math.max(lineHeight, Math.floor(h * (1 - safeRatio)));
        const maxAreaH = Math.max(lineHeight, Math.min(usableBottomY, Math.floor(h * cfg.areaRatio)));
        const totalLanes = Math.max(1, Math.floor(maxAreaH / lineHeight));
        const configuredMax = Math.max(12, Math.min(120, cfg.maxOnScreen ?? 60));
        const maxActiveSprites = Math.min(configuredMax, Math.max(12, totalLanes * 4));

        ctx.textBaseline = "top";

        if (advancing) {
          const items = displayDanmakusRef.current;
          if (needCursorSyncRef.current) {
            cursorRef.current = lowerBoundDanmakuTime(
              items,
              Math.max(0, t - EMIT_BACK_WINDOW_SEC)
            );
            needCursorSyncRef.current = false;
          }

          let spawnedThisFrame = 0;
          const sprites = spritesRef.current;
          while (cursorRef.current < items.length) {
            const dm = items[cursorRef.current];
            if (dm.time > t + EMIT_AHEAD_WINDOW_SEC) break;

            if (dm.time < t - EMIT_BACK_WINDOW_SEC) {
              cursorRef.current += 1;
              continue;
            }
            if (spawnedIdsRef.current.has(dm.id)) {
              cursorRef.current += 1;
              continue;
            }
            if (spawnedThisFrame >= MAX_SPAWN_PER_FRAME || sprites.length >= maxActiveSprites) {
              break;
            }

            cursorRef.current += 1;
            spawnedIdsRef.current.add(dm.id);

            const repeat = dm.repeatCount || 1;
            const boostScale = repeat >= 15 ? 1.14 : repeat >= 5 ? 1.07 : 1.0;
            const itemFontSize = Math.round(fontSize * boostScale);
            const mainFont = `600 ${itemFontSize}px "Microsoft YaHei", "PingFang SC", sans-serif`;
            ctx.font = mainFont;
            const baseTextWidth = ctx.measureText(dm.content).width;

            let badgeTotalWidth = 0;
            let badgeText = "";
            let badgeFontSize = 12;
            let badgeFont = "";
            let badgeTextWidth = 0;
            if (repeat > 1) {
              badgeText = `×${repeat}`;
              badgeFontSize = Math.max(12, Math.round(itemFontSize * 0.72));
              badgeFont = `700 ${badgeFontSize}px "Microsoft YaHei", "Segoe UI", sans-serif`;
              ctx.font = badgeFont;
              badgeTextWidth = ctx.measureText(badgeText).width;
              badgeTotalWidth = 6 + badgeTextWidth + 10;
            }
            const totalWidth = baseTextWidth + badgeTotalWidth;
            const speedPxPerSec = (135 + Math.min(110, totalWidth * 0.25)) * cfg.speed;

            let chosenLane = -1;
            if (dm.mode === 4 || dm.mode === 5) {
              const maxFixedLanes = dm.mode === 4 ? Math.max(1, Math.min(totalLanes, Math.floor(usableBottomY / lineHeight))) : totalLanes;
              const occupied = new Set<number>();
              for (let i = 0; i < sprites.length; i++) {
                const s = sprites[i];
                if (s.item.mode === dm.mode) occupied.add(s.lane);
              }
              for (let l = 0; l < maxFixedLanes; l++) {
                if (!occupied.has(l)) {
                  chosenLane = l;
                  break;
                }
              }
            } else {
              const lastByLane: Array<ActiveSprite | undefined> = new Array(totalLanes);
              for (let i = 0; i < sprites.length; i++) {
                const s = sprites[i];
                if (s.item.mode === 4 || s.item.mode === 5) continue;
                if (s.lane < 0 || s.lane >= totalLanes) continue;
                const cur = lastByLane[s.lane];
                if (!cur || s.x + s.width > cur.x + cur.width) {
                  lastByLane[s.lane] = s;
                }
              }
              for (let l = 0; l < totalLanes; l++) {
                if (canPlaceScrollOnLane(lastByLane[l], w, speedPxPerSec, rate)) {
                  chosenLane = l;
                  break;
                }
              }
            }

            if (chosenLane < 0) continue;

            sprites.push({
              item: dm,
              lane: chosenLane,
              x: dm.mode === 4 || dm.mode === 5 ? (w - totalWidth) / 2 : w + SCROLL_SPAWN_OFFSET_PX,
              width: totalWidth,
              baseTextWidth,
              badgeText,
              badgeTextWidth,
              badgeFontSize,
              itemFontSize,
              mainFont,
              badgeFont,
              speedPxPerSec,
              spawnTime: t,
            });
            spawnedThisFrame += 1;
          }
        }

        const sprites = spritesRef.current;
        let writeIdx = 0;
        ctx.globalAlpha = Math.max(0.1, Math.min(1, cfg.opacity));

        if (cfg.preventMask) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 0, w, h);
          ctx.rect(w * 0.32, h * 0.24, w * 0.36, h * 0.62);
          ctx.clip("evenodd");
        }

        const bottomAnchorY = protectSub ? usableBottomY - 6 : h - 52;
        ctx.lineWidth = 3;
        ctx.strokeStyle = "rgba(0, 0, 0, 0.78)";

        for (let i = 0; i < sprites.length; i++) {
          const sp = sprites[i];
          if (sp.lane >= totalLanes) continue;

          let y = sp.lane * lineHeight + 10;
          if (sp.item.mode === 4) {
            y = bottomAnchorY - (sp.lane + 1) * lineHeight;
            if (advancing && t - sp.spawnTime > 4.0) continue;
          } else if (sp.item.mode === 5) {
            if (advancing && t - sp.spawnTime > 4.0) continue;
          } else {
            if (advancing) {
              sp.x -= sp.speedPxPerSec * rate * dt;
            }
            if (sp.x + sp.width < -20) continue;
          }

          if (ctx.font !== sp.mainFont) ctx.font = sp.mainFont;
          ctx.strokeText(sp.item.content, sp.x, y);
          ctx.fillStyle = sp.item.colorHex || "#FFFFFF";
          ctx.fillText(sp.item.content, sp.x, y);

          if (sp.badgeText) {
            if (ctx.font !== sp.badgeFont) ctx.font = sp.badgeFont;
            const bx = sp.x + sp.baseTextWidth + 6;
            const bh = sp.badgeFontSize + 6;
            const by = y + Math.max(0, (sp.itemFontSize - bh) / 2);
            const bw = sp.badgeTextWidth + 10;

            ctx.fillStyle = "rgba(0, 0, 0, 0.56)";
            ctx.beginPath();
            if (typeof ctx.roundRect === "function") {
              ctx.roundRect(bx, by, bw, bh, bh / 2);
            } else {
              ctx.rect(bx, by, bw, bh);
            }
            ctx.fill();

            const accentCss =
              typeof document !== "undefined"
                ? getComputedStyle(document.documentElement).getPropertyValue("--accent").trim()
                : "";
            ctx.fillStyle = (sp.item.repeatCount || 1) >= 10 ? "#FFB027" : (accentCss || "#FB7299");
            ctx.fillText(sp.badgeText, bx + 5, by + 3);
          }

          // 原地压缩活跃数组，减少每帧分配 GC 抖动
          sprites[writeIdx++] = sp;
        }
        sprites.length = writeIdx;

        if (cfg.preventMask) {
          ctx.restore();
        }
        ctx.globalAlpha = 1;
      }

      if (allowScheduleNext && stateRef.current.canAdvance && stateRef.current.config.enabled) {
        rafId = requestAnimationFrame((ts) => renderFrame(ts, true));
      } else {
        rafId = 0;
      }
    };

    const drawOnce = () => {
      renderFrame(performance.now(), false);
    };
    drawOnceRef.current = drawOnce;

    resize();
    drawOnce();

    // 仅在尺寸变化时按需重绘，无谓轮询降为零
    const parent = canvas.parentElement;
    const resizeObserver =
      parent && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            resize();
            drawOnce();
          })
        : null;
    if (resizeObserver && parent) {
      resizeObserver.observe(parent);
    }

    if (canAdvance && config.enabled) {
      lastFrameTs = performance.now();
      rafId = requestAnimationFrame((ts) => renderFrame(ts, true));
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (resizeObserver) resizeObserver.disconnect();
      drawOnceRef.current = null;
    };
  }, [canAdvance, config.enabled]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="danmaku-canvas"
      data-danmaku-raw-count={filteredDanmakus.length}
      data-danmaku-merged-count={displayDanmakus.length}
      data-danmaku-max-repeat={maxRepeatCount}
      data-advancing={String(canAdvance)}
      className="pointer-events-none absolute inset-0 w-full h-full z-10"
    />
  );
};
