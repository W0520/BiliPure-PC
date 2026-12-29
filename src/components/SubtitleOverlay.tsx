import React, { useRef, useState } from "react";
import type { SubtitleConfig, SubtitleCue } from "../types/bilibili";

interface Props {
  containerRef: React.RefObject<HTMLDivElement>;
  primaryCue: SubtitleCue | null;
  secondaryCue: SubtitleCue | null;
  config: SubtitleConfig;
  isFullscreen: boolean;
  onUpdatePosition: (posX: number, posY: number) => void;
  onDragStateChange?: (dragging: boolean) => void;
}

function clampPct(val: number): number {
  return Math.max(5, Math.min(95, Number(val.toFixed(2))));
}

export const SubtitleOverlay: React.FC<Props> = ({
  containerRef,
  primaryCue,
  secondaryCue,
  config,
  isFullscreen,
  onUpdatePosition,
  onDragStateChange,
}) => {
  const [dragging, setDragging] = useState(false);
  const [livePos, setLivePos] = useState<{ x: number; y: number } | null>(null);
  const dragOriginRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startPosX: number;
    startPosY: number;
    rectW: number;
    rectH: number;
  } | null>(null);

  if (!config.enabled) return null;
  if (!primaryCue && !(config.dualMode && secondaryCue)) return null;

  const posX = clampPct(livePos ? livePos.x : config.posX);
  const posY = clampPct(livePos ? livePos.y : config.posY);

  const basePx = isFullscreen ? 24 : 16;
  const primaryFontPx = Math.round(basePx * config.fontScale);
  const secondaryFontPx = Math.max(11, Math.round(primaryFontPx * 0.85));

  const textShadow = config.textStroke
    ? "0 1px 3px rgba(0,0,0,0.95), 0 0 2px rgba(0,0,0,0.95)"
    : undefined;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    dragOriginRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPosX: posX,
      startPosY: posY,
      rectW: rect.width,
      rectH: rect.height,
    };
    setDragging(true);
    onDragStateChange?.(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin || origin.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const dxPct = ((e.clientX - origin.startClientX) / origin.rectW) * 100;
    const dyPct = ((e.clientY - origin.startClientY) / origin.rectH) * 100;
    setLivePos({
      x: clampPct(origin.startPosX + dxPct),
      y: clampPct(origin.startPosY + dyPct),
    });
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin || origin.pointerId !== e.pointerId) return;
    e.stopPropagation();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const dxPct = ((e.clientX - origin.startClientX) / origin.rectW) * 100;
    const dyPct = ((e.clientY - origin.startClientY) / origin.rectH) * 100;
    const finalX = clampPct(origin.startPosX + dxPct);
    const finalY = clampPct(origin.startPosY + dyPct);
    dragOriginRef.current = null;
    setDragging(false);
    setLivePos(null);
    onDragStateChange?.(false);
    onUpdatePosition(finalX, finalY);
  };

  return (
    <div
      data-testid="subtitle-overlay"
      data-pos-x={String(posX)}
      data-pos-y={String(posY)}
      data-font-scale={String(config.fontScale)}
      style={{
        left: `${posX}%`,
        top: `${posY}%`,
        transform: "translate(-50%, -50%)",
        backgroundColor: `rgba(0, 0, 0, ${config.bgOpacity})`,
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      title="按住可自由拖动字幕位置"
      className={`absolute z-20 max-w-[88%] px-3.5 py-1.5 rounded-lg text-white text-center select-none transition-colors border ${
        dragging
          ? "cursor-grabbing border-[var(--accent)] ring-2 ring-[rgba(var(--accent-rgb),0.4)]"
          : "cursor-grab border-transparent hover:border-white/35"
      }`}
    >
      {primaryCue && (
        <div
          data-testid="subtitle-primary"
          style={{ fontSize: `${primaryFontPx}px`, textShadow }}
          className="font-medium leading-snug whitespace-pre-wrap"
        >
          {primaryCue.content}
        </div>
      )}
      {config.dualMode && secondaryCue && (
        <div
          data-testid="subtitle-secondary"
          style={{ fontSize: `${secondaryFontPx}px`, textShadow }}
          className="mt-0.5 text-white/90 font-normal leading-snug whitespace-pre-wrap"
        >
          {secondaryCue.content}
        </div>
      )}
    </div>
  );
};
