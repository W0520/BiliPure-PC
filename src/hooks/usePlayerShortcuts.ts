import { useEffect, useRef } from "react";
import { apiListenGlobalPlayerHotkey } from "../services/api";
import type { PlayerKeyBindings, PlayerShortcutActionId } from "../types/bilibili";
import {
  DEFAULT_PLAYER_KEY_BINDINGS,
  matchPlayerKeyEvent,
} from "../utils/playerShortcuts";
import { HOLD_SPEED_LEVELS } from "../utils/subtitles";

export interface ShortcutHandlers {
  enabled: boolean;
  /** 当为 true 时，即使不在播放页或应用不在前台，也响应后端 RegisterHotKey 派发的全局动作 */
  desktopGlobal?: boolean;
  keyBindings?: PlayerKeyBindings;
  holdSpeed: number;
  onTogglePlay: () => void;
  onSeekDelta: (deltaSeconds: number) => void;
  onVolumeDelta: (delta: number) => void;
  onToggleMute: () => void;
  onToggleDanmaku: () => void;
  onToggleWidescreen: () => void;
  onToggleWebFullscreen: () => void;
  onToggleSystemFullscreen: () => void;
  onTogglePip: () => void;
  onToggleLightOff: () => void;
  onPrevPart: () => void;
  onNextPart: () => void;
  onStartHoldSpeed: (speed: number) => void;
  onChangeHoldSpeed?: (speed: number) => void;
  onStopHoldSpeed: () => void;
  onRateDelta?: (delta: number) => void;
  onResetRate?: () => void;
  onFrameStep?: (direction: -1 | 1) => void;
  onManualAirdrop?: () => void;
  onUndoSponsorSkip?: () => boolean;
  onAddBookmark?: () => void;
  onEscapeFullscreen: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select" || target.isContentEditable) {
    return true;
  }
  return Boolean(target.closest('[contenteditable="true"], [role="textbox"]'));
}

function dispatchPlayerAction(actionId: PlayerShortcutActionId, h: ShortcutHandlers): void {
  switch (actionId) {
    case "togglePlay":
      h.onTogglePlay();
      break;
    case "prevPart":
      h.onPrevPart();
      break;
    case "nextPart":
      h.onNextPart();
      break;
    case "seekBackward":
      h.onSeekDelta(-5);
      break;
    case "seekForward":
      h.onSeekDelta(5);
      break;
    case "volumeUp":
      h.onVolumeDelta(0.05);
      break;
    case "volumeDown":
      h.onVolumeDelta(-0.05);
      break;
    case "toggleMute":
      h.onToggleMute();
      break;
    case "toggleFullscreen":
      h.onToggleSystemFullscreen();
      break;
    case "toggleWebFullscreen":
      h.onToggleWebFullscreen();
      break;
    case "toggleWidescreen":
      h.onToggleWidescreen();
      break;
    case "toggleDanmaku":
      h.onToggleDanmaku();
      break;
    case "togglePip":
      h.onTogglePip();
      break;
    case "toggleLightOff":
      h.onToggleLightOff();
      break;
    case "rateUp":
      h.onRateDelta?.(0.25);
      break;
    case "rateDown":
      h.onRateDelta?.(-0.25);
      break;
    case "rateReset":
      h.onResetRate?.();
      break;
    case "seekBackward10":
      h.onSeekDelta(-10);
      break;
    case "seekForward10":
      h.onSeekDelta(10);
      break;
    case "frameBackward":
      h.onFrameStep?.(-1);
      break;
    case "frameForward":
      h.onFrameStep?.(1);
      break;
    case "manualAirdrop":
      h.onManualAirdrop?.();
      break;
    case "undoSponsorSkip":
      h.onUndoSponsorSkip?.();
      break;
    case "addBookmark":
      h.onAddBookmark?.();
      break;
  }
}

export function usePlayerShortcuts(handlers: ShortcutHandlers) {
  const latestRef = useRef(handlers);
  latestRef.current = handlers;

  const rightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rightHoldActiveRef = useRef(false);
  const rightPressedRef = useRef(false);
  const activeHoldSpeedRef = useRef(handlers.holdSpeed);

  useEffect(() => {
    const clearHoldState = () => {
      if (rightTimerRef.current) {
        clearTimeout(rightTimerRef.current);
        rightTimerRef.current = null;
      }
      if (rightHoldActiveRef.current) {
        rightHoldActiveRef.current = false;
        latestRef.current.onStopHoldSpeed();
      }
      rightPressedRef.current = false;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const h = latestRef.current;
      if (!h.enabled) return;
      if (isEditableTarget(e.target)) return;

      const bindings = h.keyBindings || DEFAULT_PLAYER_KEY_BINDINGS;

      if (e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        h.onEscapeFullscreen();
        return;
      }

      // 优先处理长按快进触发临时倍速与上下调倍速
      if (bindings.seekForward && matchPlayerKeyEvent(e, bindings.seekForward)) {
        e.preventDefault();
        if (e.repeat || rightPressedRef.current) return;
        rightPressedRef.current = true;
        rightHoldActiveRef.current = false;
        rightTimerRef.current = setTimeout(() => {
          rightHoldActiveRef.current = true;
          const initial = HOLD_SPEED_LEVELS.includes(latestRef.current.holdSpeed as any)
            ? latestRef.current.holdSpeed
            : 2.0;
          activeHoldSpeedRef.current = initial;
          latestRef.current.onStartHoldSpeed(initial);
        }, 280);
        return;
      }

      if (bindings.volumeUp && matchPlayerKeyEvent(e, bindings.volumeUp)) {
        e.preventDefault();
        if (rightHoldActiveRef.current) {
          if (e.repeat) return;
          const idx = HOLD_SPEED_LEVELS.indexOf(activeHoldSpeedRef.current as any);
          const curIdx = idx >= 0 ? idx : 1;
          const nextIdx = Math.min(HOLD_SPEED_LEVELS.length - 1, curIdx + 1);
          const nextSpeed = HOLD_SPEED_LEVELS[nextIdx];
          activeHoldSpeedRef.current = nextSpeed;
          h.onChangeHoldSpeed?.(nextSpeed);
          return;
        }
        h.onVolumeDelta(0.05);
        return;
      }

      if (bindings.volumeDown && matchPlayerKeyEvent(e, bindings.volumeDown)) {
        e.preventDefault();
        if (rightHoldActiveRef.current) {
          if (e.repeat) return;
          const idx = HOLD_SPEED_LEVELS.indexOf(activeHoldSpeedRef.current as any);
          const curIdx = idx >= 0 ? idx : 1;
          const nextIdx = Math.max(0, curIdx - 1);
          const nextSpeed = HOLD_SPEED_LEVELS[nextIdx];
          activeHoldSpeedRef.current = nextSpeed;
          h.onChangeHoldSpeed?.(nextSpeed);
          return;
        }
        h.onVolumeDelta(-0.05);
        return;
      }

      // 允许长按重复触发快退
      if (bindings.seekBackward && matchPlayerKeyEvent(e, bindings.seekBackward)) {
        e.preventDefault();
        h.onSeekDelta(-5);
        return;
      }

      // 允许长按连续逐帧后退 / 前进（兼容中文标点 ， / 。）
      if (bindings.frameBackward && matchPlayerKeyEvent(e, bindings.frameBackward)) {
        e.preventDefault();
        h.onFrameStep?.(-1);
        return;
      }

      if (bindings.frameForward && matchPlayerKeyEvent(e, bindings.frameForward)) {
        e.preventDefault();
        h.onFrameStep?.(1);
        return;
      }

      if (e.repeat) return;

      // 逐项匹配其余动作
      const checkList: PlayerShortcutActionId[] = [
        "togglePlay",
        "prevPart",
        "nextPart",
        "toggleMute",
        "toggleFullscreen",
        "toggleWebFullscreen",
        "toggleWidescreen",
        "toggleDanmaku",
        "togglePip",
        "toggleLightOff",
        "rateUp",
        "rateDown",
        "rateReset",
        "seekBackward10",
        "seekForward10",
        "manualAirdrop",
        "undoSponsorSkip",
        "addBookmark",
      ];
      for (const actionId of checkList) {
        const spec = bindings[actionId];
        if (!spec) continue;
        if (matchPlayerKeyEvent(e, spec)) {
          if (actionId === "undoSponsorSkip") {
            if (h.onUndoSponsorSkip?.()) {
              e.preventDefault();
            }
          } else {
            e.preventDefault();
            dispatchPlayerAction(actionId, h);
          }
          return;
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const h = latestRef.current;
      const bindings = h.keyBindings || DEFAULT_PLAYER_KEY_BINDINGS;
      if (bindings.seekForward && matchPlayerKeyEvent(e, bindings.seekForward)) {
        if (!rightPressedRef.current) return;
        if (rightTimerRef.current) {
          clearTimeout(rightTimerRef.current);
          rightTimerRef.current = null;
        }
        if (rightHoldActiveRef.current) {
          rightHoldActiveRef.current = false;
          latestRef.current.onStopHoldSpeed();
        } else {
          latestRef.current.onSeekDelta(5);
        }
        rightPressedRef.current = false;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", clearHoldState);

    return () => {
      clearHoldState();
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", clearHoldState);
    };
  }, []);

  // 订阅桌面全局热键事件（仅在 desktopGlobal=true 且启用时分发动作）
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void apiListenGlobalPlayerHotkey((actionId) => {
      const h = latestRef.current;
      if (!h.enabled || !h.desktopGlobal) return;
      dispatchPlayerAction(actionId as PlayerShortcutActionId, h);
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
}

export const usePlayerHotkeys = usePlayerShortcuts;
