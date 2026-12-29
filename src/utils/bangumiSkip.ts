export const MAX_BANGUMI_SKIP_SEC = 300;
export const BANGUMI_SKIP_PRESETS = [0, 85, 90] as const;

/** 将番剧自动跳过片头/片尾秒数钳制到 0..=300 的整数。 */
export function clampBangumiSkipSec(raw: unknown): number {
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num) || num <= 0) {
    return 0;
  }
  return Math.min(MAX_BANGUMI_SKIP_SEC, Math.round(num));
}

export interface IntroSkipCheckParams {
  skipIntroSec: number;
  currentTime: number;
  duration: number;
  alreadyTriggeredForEp: boolean;
}

/** 判断当前播放进度是否应自动触发跳片头（每集仅触发一次）。 */
export function shouldTriggerIntroSkip(params: IntroSkipCheckParams): boolean {
  const { skipIntroSec, currentTime, duration, alreadyTriggeredForEp } = params;
  if (alreadyTriggeredForEp) return false;
  if (!Number.isFinite(skipIntroSec) || skipIntroSec <= 0) return false;
  if (!Number.isFinite(currentTime) || !Number.isFinite(duration)) return false;
  return (
    currentTime >= 0.2 &&
    currentTime < skipIntroSec &&
    duration > skipIntroSec + 10
  );
}

export interface OutroSkipCheckParams {
  skipOutroSec: number;
  currentTime: number;
  duration: number;
  hasNextEpisode: boolean;
  alreadyTriggeredForEp: boolean;
}

/** 判断当前播放进度是否应自动触发跳片尾并切下一集（每集仅触发一次）。 */
export function shouldTriggerOutroSkip(params: OutroSkipCheckParams): boolean {
  const { skipOutroSec, currentTime, duration, hasNextEpisode, alreadyTriggeredForEp } = params;
  if (alreadyTriggeredForEp) return false;
  if (!hasNextEpisode) return false;
  if (!Number.isFinite(skipOutroSec) || skipOutroSec <= 0) return false;
  if (!Number.isFinite(currentTime) || !Number.isFinite(duration)) return false;
  return (
    duration > skipOutroSec + 15 &&
    currentTime > 0 &&
    duration - currentTime <= skipOutroSec
  );
}
