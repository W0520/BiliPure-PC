import type { SponsorSegment } from "../types/bilibili";

export type SponsorHandledReason =
  | "auto_skipped"
  | "manual_skipped"
  | "user_seeked"
  | "user_undone"
  | "dismissed";

export interface HandledSegmentEntry {
  uuid: string;
  startTime: number;
  endTime: number;
  reason: SponsorHandledReason;
}

/**
 * 跳过防死循环守卫：
 * 同一播放会话内按 uuid 与区间重叠双重判定，防止弹幕增量加载造成 UUID 漂移引发重复跳过，
 * 并确保用户主动拖回或撤销后不再强行跳走。
 */
export class SponsorSkipGuard {
  private entries: HandledSegmentEntry[] = [];

  reset(): void {
    this.entries = [];
  }

  isHandled(seg: Pick<SponsorSegment, "uuid" | "startTime" | "endTime">): boolean {
    for (const entry of this.entries) {
      if (entry.uuid === seg.uuid) return true;
      const overlap = Math.min(entry.endTime, seg.endTime) - Math.max(entry.startTime, seg.startTime);
      if (overlap >= 4) return true;
      if (Math.abs(entry.startTime - seg.startTime) <= 8 && Math.abs(entry.endTime - seg.endTime) <= 8) {
        return true;
      }
    }
    return false;
  }

  mark(
    seg: Pick<SponsorSegment, "uuid" | "startTime" | "endTime">,
    reason: SponsorHandledReason
  ): void {
    const existing = this.entries.find((e) => e.uuid === seg.uuid);
    if (existing) {
      existing.reason = reason;
      existing.startTime = Math.min(existing.startTime, seg.startTime);
      existing.endTime = Math.max(existing.endTime, seg.endTime);
      return;
    }
    this.entries.push({
      uuid: seg.uuid,
      startTime: seg.startTime,
      endTime: seg.endTime,
      reason,
    });
  }

  markAtTime(
    segments: SponsorSegment[],
    timeSec: number,
    reason: SponsorHandledReason
  ): SponsorSegment[] {
    const matched = segments.filter((seg) => timeSec >= seg.startTime && timeSec < seg.endTime);
    for (const seg of matched) {
      this.mark(seg, reason);
    }
    return matched;
  }

  getEntries(): ReadonlyArray<HandledSegmentEntry> {
    return this.entries;
  }
}

export interface AutoSkipPolicySettings {
  sponsorBlockEnabled: boolean;
  sponsorBlockAutoSkip: boolean;
  sponsorCategories: string[];
  sponsorAutoSkipCategories: string[];
  skipIntroOutro: boolean;
  danmakuAirdropMode: "prompt" | "auto" | "off";
  atmosphereSponsorMode?: "prompt" | "auto" | "off";
  aiSponsorEnabled?: boolean;
  aiSponsorMode?: "auto" | "prompt";
}

export type AutoSkipBlockReason =
  | "disabled"
  | "media_not_ready"
  | "seeking"
  | "category_not_auto"
  | "prompt_only"
  | "already_handled"
  | "no_hit";

export type AutoSkipDecision =
  | { action: "skip"; segment: SponsorSegment }
  | { action: "none"; reason: AutoSkipBlockReason; blockedSegment?: SponsorSegment };

export function shouldAutoSkipSponsorSegment(
  seg: SponsorSegment,
  settings: AutoSkipPolicySettings
): boolean {
  if (seg.strategy === "prompt" || seg.strategy === "ignore") {
    return false;
  }
  if (seg.recommendedAction === "prompt") {
    return false;
  }
  if (seg.source === "ai") {
    return (settings.aiSponsorEnabled ?? true) && (settings.aiSponsorMode ?? "auto") === "auto";
  }
  if (seg.source === "atmosphere") {
    return (settings.atmosphereSponsorMode ?? "prompt") === "auto";
  }
  if (seg.source === "danmaku") {
    return settings.danmakuAirdropMode === "auto";
  }
  const isAutoCategory =
    settings.sponsorAutoSkipCategories.includes(seg.category) ||
    (settings.skipIntroOutro && (seg.category === "intro" || seg.category === "outro"));
  return settings.sponsorBlockEnabled && settings.sponsorBlockAutoSkip && isAutoCategory;
}

export function evaluateAutoSkipDecision(params: {
  currentTime: number;
  duration: number;
  segments: SponsorSegment[];
  guard: SponsorSkipGuard;
  mediaReady: boolean;
  isSeeking: boolean;
  settings: AutoSkipPolicySettings;
}): AutoSkipDecision {
  const { currentTime, duration, segments, guard, mediaReady, isSeeking, settings } = params;

  if (
    !settings.sponsorBlockEnabled &&
    settings.danmakuAirdropMode === "off" &&
    (settings.atmosphereSponsorMode ?? "prompt") === "off" &&
    !(settings.aiSponsorEnabled ?? true)
  ) {
    return { action: "none", reason: "disabled" };
  }
  if (!mediaReady) {
    return { action: "none", reason: "media_not_ready" };
  }
  if (isSeeking) {
    return { action: "none", reason: "seeking" };
  }

  let firstBlocked: { reason: AutoSkipBlockReason; segment: SponsorSegment } | null = null;

  for (const seg of segments) {
    const action = (seg.actionType || "skip").toLowerCase();
    if (action !== "skip") continue;

    const effectiveEnd = duration > 0 ? Math.min(seg.endTime, duration) : seg.endTime;
    if (currentTime < seg.startTime || currentTime >= effectiveEnd - 0.5) continue;

    if (!shouldAutoSkipSponsorSegment(seg, settings)) {
      if (!firstBlocked) {
        firstBlocked = {
          reason:
            seg.strategy === "prompt" || seg.recommendedAction === "prompt"
              ? "prompt_only"
              : "category_not_auto",
          segment: seg,
        };
      }
      continue;
    }

    if (guard.isHandled(seg)) {
      if (!firstBlocked) {
        firstBlocked = { reason: "already_handled", segment: seg };
      }
      continue;
    }

    return { action: "skip", segment: seg };
  }

  if (firstBlocked) {
    return {
      action: "none",
      reason: firstBlocked.reason,
      blockedSegment: firstBlocked.segment,
    };
  }
  return { action: "none", reason: "no_hit" };
}
