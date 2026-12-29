export type SleepTimerMode = "off" | "15m" | "30m" | "60m" | "end-of-episode";

export interface SleepTimerOption {
  id: SleepTimerMode;
  label: string;
  minutes?: number;
}

export const SLEEP_TIMER_OPTIONS: SleepTimerOption[] = [
  { id: "off", label: "关闭" },
  { id: "15m", label: "15 分钟", minutes: 15 },
  { id: "30m", label: "30 分钟", minutes: 30 },
  { id: "60m", label: "60 分钟", minutes: 60 },
  { id: "end-of-episode", label: "播完当前集" },
];

export interface SleepTimerState {
  mode: SleepTimerMode;
  targetEndAtMs: number | null;
}

export const DEFAULT_SLEEP_TIMER_STATE: SleepTimerState = {
  mode: "off",
  targetEndAtMs: null,
};

export function createSleepTimerState(mode: SleepTimerMode, nowMs = Date.now()): SleepTimerState {
  if (mode === "off" || mode === "end-of-episode") {
    return { mode, targetEndAtMs: null };
  }
  const opt = SLEEP_TIMER_OPTIONS.find((item) => item.id === mode);
  if (!opt?.minutes || opt.minutes <= 0) {
    return { ...DEFAULT_SLEEP_TIMER_STATE };
  }
  return {
    mode,
    targetEndAtMs: nowMs + opt.minutes * 60 * 1000,
  };
}

export function getSleepTimerRemainingSec(
  state: SleepTimerState,
  nowMs = Date.now()
): number | null {
  if (state.mode === "off" || state.mode === "end-of-episode") return null;
  if (state.targetEndAtMs === null || !Number.isFinite(state.targetEndAtMs)) return null;
  return Math.max(0, Math.ceil((state.targetEndAtMs - nowMs) / 1000));
}

export function isSleepTimerExpired(state: SleepTimerState, nowMs = Date.now()): boolean {
  if (state.mode === "off" || state.mode === "end-of-episode") return false;
  if (state.targetEndAtMs === null || !Number.isFinite(state.targetEndAtMs)) return false;
  return nowMs >= state.targetEndAtMs;
}

export function formatSleepTimerBadge(state: SleepTimerState, nowMs = Date.now()): string | null {
  if (state.mode === "off") return null;
  if (state.mode === "end-of-episode") return "本集停";
  const remaining = getSleepTimerRemainingSec(state, nowMs);
  if (remaining === null) return null;
  const mins = Math.floor(remaining / 60);
  const secs = remaining % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}
