import type {
  AiSponsorDetectResponse,
  AppSettings,
  SponsorSegment,
  ViewPointChapter,
} from "../types/bilibili";
import {
  detectDanmakuAirdropsWithDebug,
  type AirdropClusterDiag,
  type AirdropMatchedSample,
} from "../utils/danmakuAirdrop";
import {
  detectAtmosphereSponsors,
  type AtmosphereClusterDiag,
} from "./sponsorAtmosphere";

export type SponsorCategoryPolicy = "auto" | "prompt" | "ignore";
export type SponsorCategoryPolicies = Record<string, SponsorCategoryPolicy>;

export interface SponsorFusionDiagnostics {
  bsbStatus: string;
  bsbHttpStatus: number | null;
  bsbElapsedMs: number;
  bsbRawCount: number;
  bsbMergedCount: number;
  bsbDetail: string;
  danmakuScannedCount: number;
  danmakuExpectedTotal: number;
  danmakuRawMatchCount: number;
  danmakuMatchedSamples: AirdropMatchedSample[];
  danmakuClusters: AirdropClusterDiag[];
  danmakuAcceptedCount: number;
  danmakuComplementedCount: number;
  atmosphereClusters: AtmosphereClusterDiag[];
  atmosphereAcceptedCount: number;
  aiStatus: string;
  aiModel: string;
  aiFromCache: boolean;
  aiElapsedMs: number;
  aiDetail: string;
  aiAcceptedCount: number;
  effectiveSegments: SponsorSegment[];
  skipReasonSummary: string;
}

export interface SponsorFusionInput {
  serverSegments: SponsorSegment[];
  serverMeta?: {
    status: string;
    httpStatus: number | null;
    elapsedMs: number;
    detail: string;
  } | null;
  aiSegments?: SponsorSegment[];
  aiMeta?: Pick<
    AiSponsorDetectResponse,
    "status" | "model" | "fromCache" | "elapsedMs" | "detail"
  > | null;
  chapters?: ViewPointChapter[];
  danmakus: Array<{
    id: string;
    time: number;
    mode: number;
    fontSize: number;
    color: number;
    colorHex: string;
    content: string;
    ctime: number;
    weight: number;
  }>;
  durationSec: number;
  expectedTotalDanmaku?: number;
  settings: Pick<
    AppSettings,
    | "sponsorBlockEnabled"
    | "sponsorBlockAutoSkip"
    | "sponsorCategories"
    | "sponsorAutoSkipCategories"
    | "skipIntroOutro"
    | "danmakuAirdropMode"
    | "danmakuComplementEnabled"
    | "atmosphereSponsorMode"
    | "aiSponsorEnabled"
    | "aiSponsorMode"
  >;
}

/**
 * 从应用设置推导各 BSB 片段类别的三态策略（自动跳过 / 仅提示 / 忽略）
 */
export function resolveSponsorCategoryPolicies(
  settings: Pick<
    AppSettings,
    | "sponsorBlockEnabled"
    | "sponsorBlockAutoSkip"
    | "sponsorCategories"
    | "sponsorAutoSkipCategories"
    | "skipIntroOutro"
  >
): SponsorCategoryPolicies {
  const knownCategories = [
    "sponsor",
    "selfpromo",
    "interaction",
    "intro",
    "outro",
    "preview",
    "filler",
    "music_offtopic",
    "poi_highlight",
  ];
  const enabledCats = new Set(settings.sponsorCategories || []);
  const autoCats = new Set(settings.sponsorAutoSkipCategories || []);
  if (settings.skipIntroOutro) {
    autoCats.add("intro");
    autoCats.add("outro");
  }

  const policies: SponsorCategoryPolicies = {};
  for (const cat of knownCategories) {
    if (!settings.sponsorBlockEnabled) {
      policies[cat] = "ignore";
    } else if (autoCats.has(cat) && settings.sponsorBlockAutoSkip) {
      policies[cat] = "auto";
    } else if (enabledCats.has(cat)) {
      policies[cat] = "prompt";
    } else {
      policies[cat] = "ignore";
    }
  }
  return policies;
}

/**
 * 对 BSB 或融合后的片段做合法性校验与重叠/相邻区间合并（间隔 <= gapSec 视为连续）
 */
export function mergeOverlappingSponsorSegments(
  segments: SponsorSegment[],
  gapSec = 1.5
): SponsorSegment[] {
  const valid = segments.filter(
    (s) =>
      Number.isFinite(s.startTime) &&
      Number.isFinite(s.endTime) &&
      s.startTime >= 0 &&
      s.endTime > s.startTime
  );
  if (valid.length <= 1) return valid.map((s) => ({ ...s }));

  valid.sort((a, b) => {
    const srcA = a.source || "server";
    const srcB = b.source || "server";
    if (srcA !== srcB) return srcA.localeCompare(srcB);
    if (a.category !== b.category) return a.category.localeCompare(b.category);
    const actA = (a.actionType || "skip").toLowerCase();
    const actB = (b.actionType || "skip").toLowerCase();
    if (actA !== actB) return actA.localeCompare(actB);
    return a.startTime - b.startTime;
  });

  const merged: SponsorSegment[] = [];
  for (const seg of valid) {
    const prev = merged[merged.length - 1];
    const sameGroup =
      prev &&
      (prev.source || "server") === (seg.source || "server") &&
      prev.category === seg.category &&
      (prev.actionType || "skip").toLowerCase() === (seg.actionType || "skip").toLowerCase();

    if (sameGroup && seg.startTime <= prev.endTime + gapSec) {
      prev.endTime = Math.max(prev.endTime, seg.endTime);
      prev.evidenceCount = Math.max(prev.evidenceCount || 0, seg.evidenceCount || 0) || undefined;
      prev.confidence =
        prev.confidence !== undefined || seg.confidence !== undefined
          ? Math.max(prev.confidence || 0, seg.confidence || 0)
          : undefined;
      if (seg.matchedSamples?.length || prev.matchedSamples?.length) {
        prev.matchedSamples = Array.from(
          new Set([...(prev.matchedSamples || []), ...(seg.matchedSamples || [])])
        ).slice(0, 6);
      }
      if (prev.strategy === "auto" || seg.strategy === "auto") {
        prev.strategy = "auto";
      }
      if (prev.recommendedAction === "auto" || seg.recommendedAction === "auto") {
        prev.recommendedAction = "auto";
      }
    } else {
      merged.push({
        ...seg,
        actionType: (seg.actionType || "skip").toLowerCase(),
      });
    }
  }

  return merged.sort((a, b) => a.startTime - b.startTime);
}

/**
 * 双引擎融合核心函数：
 * 1) BSB 社区数据库优先，按类别策略过滤（被忽略类别不遮挡弹幕识别）；
 * 2) 重叠区间平滑合并；
 * 3) BSB 未命中或开启「双引擎互补」时，由弹幕聚类引擎补充未覆盖区间；
 * 4) 输出每个片段的最终 strategy（auto / prompt）以及完整诊断信息。
 */
export function fuseSponsorSegments(input: SponsorFusionInput): {
  segments: SponsorSegment[];
  diagnostics: SponsorFusionDiagnostics;
} {
  const {
    serverSegments,
    serverMeta,
    aiSegments = [],
    aiMeta,
    chapters = [],
    danmakus,
    durationSec,
    expectedTotalDanmaku,
    settings,
  } = input;
  const policies = resolveSponsorCategoryPolicies(settings);
  const danmakuMode = settings.danmakuAirdropMode ?? "auto";
  const complementEnabled = settings.danmakuComplementEnabled ?? true;
  const atmosphereMode = settings.atmosphereSponsorMode ?? "prompt";
  const aiEnabled = settings.aiSponsorEnabled ?? true;
  const aiMode = settings.aiSponsorMode ?? "auto";

  const overlapsAny = (candidate: SponsorSegment, existing: SponsorSegment[]) =>
    existing.some((s) => candidate.startTime < s.endTime - 2 && candidate.endTime > s.startTime + 2);

  // 1. 第一层：BSB 社区数据库（最高优先级，过滤 ignore 类别并合并交叠区间）
  const activeServerRaw: SponsorSegment[] = [];
  if (settings.sponsorBlockEnabled) {
    for (const seg of serverSegments) {
      const catPolicy =
        policies[seg.category] ?? (settings.sponsorCategories.includes(seg.category) ? "prompt" : "ignore");
      if (catPolicy === "ignore") continue;
      activeServerRaw.push({
        ...seg,
        actionType: (seg.actionType || "skip").toLowerCase(),
        source: "server",
        strategy: catPolicy,
      });
    }
  }
  const mergedServer = mergeOverlappingSponsorSegments(activeServerRaw);
  const serverSkipSegments = mergedServer.filter((s) => s.actionType === "skip");

  // 2. 第二层：弹幕坐标聚类引擎
  const shouldRunDanmaku =
    danmakuMode !== "off" &&
    danmakus.length > 0 &&
    (serverSkipSegments.length === 0 || complementEnabled);

  let danmakuDebug: ReturnType<typeof detectDanmakuAirdropsWithDebug> = {
    segments: [],
    scannedDanmakuCount: danmakus.length,
    effectiveTotalDanmaku: Math.max(danmakus.length, expectedTotalDanmaku ?? 0),
    rawMatchCount: 0,
    matchedSamples: [],
    clusters: [],
  };

  let complementedDanmaku: SponsorSegment[] = [];
  if (shouldRunDanmaku) {
    danmakuDebug = detectDanmakuAirdropsWithDebug(danmakus, durationSec, {
      expectedTotalDanmaku,
    });

    complementedDanmaku = danmakuDebug.segments
      .filter((d) => !overlapsAny(d, serverSkipSegments))
      .map((d) => {
        const effectiveStrategy: "auto" | "prompt" =
          danmakuMode === "prompt" || d.recommendedAction === "prompt" ? "prompt" : "auto";
        return {
          ...d,
          source: "danmaku" as const,
          strategy: effectiveStrategy,
        };
      });
  }

  const coveredAfterDanmaku = [...serverSkipSegments, ...complementedDanmaku];

  // 3. 第三层：AI 智能识广（低于 BSB 与弹幕坐标，高于氛围推测；置信度 < 0.70 保守降级为仅提示）
  let acceptedAi: SponsorSegment[] = [];
  if (aiEnabled && aiSegments.length > 0) {
    acceptedAi = aiSegments
      .filter((a) => !overlapsAny(a, coveredAfterDanmaku))
      .map((a) => {
        const conf = typeof a.confidence === "number" ? a.confidence : 0.7;
        const strategy: "auto" | "prompt" =
          aiMode === "auto" && conf >= 0.7 && a.recommendedAction !== "prompt" ? "auto" : "prompt";
        return {
          ...a,
          actionType: (a.actionType || "skip").toLowerCase(),
          source: "ai" as const,
          strategy,
          recommendedAction: conf < 0.7 ? "prompt" : a.recommendedAction,
        };
      });
  }

  const coveredAfterAi = [...coveredAfterDanmaku, ...acceptedAi];

  // 4. 第四层：恰饭氛围弹幕 + 官方章节边界引擎（最低优先级，兜底无坐标且无 AI 命中的视频）
  const shouldRunAtmosphere = atmosphereMode !== "off" && danmakus.length > 0;
  let atmosphereResult: ReturnType<typeof detectAtmosphereSponsors> = {
    segments: [],
    clusters: [],
    scannedDanmakuCount: danmakus.length,
    signalCount: 0,
  };
  let acceptedAtmosphere: SponsorSegment[] = [];
  if (shouldRunAtmosphere) {
    atmosphereResult = detectAtmosphereSponsors(danmakus, durationSec, chapters);
    acceptedAtmosphere = atmosphereResult.segments
      .filter((at) => !overlapsAny(at, coveredAfterAi))
      .map((at) => ({
        ...at,
        source: "atmosphere" as const,
        strategy: atmosphereMode === "auto" ? "auto" : "prompt",
        recommendedAction: atmosphereMode === "auto" ? "auto" : "prompt",
      }));
  }

  const effectiveSegments = [
    ...mergedServer,
    ...complementedDanmaku,
    ...acceptedAi,
    ...acceptedAtmosphere,
  ].sort((a, b) => a.startTime - b.startTime);

  // 5. 生成可读的诊断结论
  let skipReasonSummary: string;
  if (
    !settings.sponsorBlockEnabled &&
    danmakuMode === "off" &&
    atmosphereMode === "off" &&
    !aiEnabled
  ) {
    skipReasonSummary = "全部空降识别引擎均已关闭";
  } else if (effectiveSegments.length > 0) {
    const autoCnt = effectiveSegments.filter((s) => s.strategy === "auto").length;
    const promptCnt = effectiveSegments.filter((s) => s.strategy === "prompt").length;
    skipReasonSummary = `已就绪 ${effectiveSegments.length} 段区间（自动跳过 ${autoCnt} 段，仅提示 ${promptCnt} 段）`;
  } else if (danmakuDebug.clusters.length > 0) {
    const reasons = Array.from(
      new Set(danmakuDebug.clusters.map((c) => c.rejectReason).filter(Boolean))
    );
    skipReasonSummary = `弹幕坐标候选簇未通过门槛：${reasons.join(", ") || "置信度不足"}`;
  } else if (atmosphereResult.clusters.length > 0) {
    const reasons = Array.from(
      new Set(atmosphereResult.clusters.map((c) => c.rejectReason).filter(Boolean))
    );
    skipReasonSummary = `氛围信号未达门槛：${reasons.join(", ") || "信号不足"}`;
  } else if (danmakuDebug.rawMatchCount > 0) {
    skipReasonSummary = `命中 ${danmakuDebug.rawMatchCount} 条含时间弹幕，但因方向/跨度边界过滤无有效簇`;
  } else if (aiMeta?.status === "no_sponsor" || aiMeta?.status === "cached_empty") {
    skipReasonSummary = "四层引擎均未发现明确恰饭推广";
  } else {
    skipReasonSummary = "BSB 不可用且弹幕无有效空降坐标/恰饭氛围簇";
  }

  return {
    segments: effectiveSegments,
    diagnostics: {
      bsbStatus: serverMeta?.status || (settings.sponsorBlockEnabled ? "pending" : "disabled"),
      bsbHttpStatus: serverMeta?.httpStatus ?? null,
      bsbElapsedMs: serverMeta?.elapsedMs ?? 0,
      bsbRawCount: serverSegments.length,
      bsbMergedCount: mergedServer.length,
      bsbDetail: serverMeta?.detail || (settings.sponsorBlockEnabled ? "查询中或暂无结果" : "已禁用"),
      danmakuScannedCount: danmakuDebug.scannedDanmakuCount,
      danmakuExpectedTotal: danmakuDebug.effectiveTotalDanmaku,
      danmakuRawMatchCount: danmakuDebug.rawMatchCount,
      danmakuMatchedSamples: danmakuDebug.matchedSamples.slice(0, 15),
      danmakuClusters: danmakuDebug.clusters,
      danmakuAcceptedCount: danmakuDebug.segments.length,
      danmakuComplementedCount: complementedDanmaku.length,
      atmosphereClusters: atmosphereResult.clusters,
      atmosphereAcceptedCount: acceptedAtmosphere.length,
      aiStatus: aiMeta?.status || (aiEnabled ? "idle" : "disabled"),
      aiModel: aiMeta?.model || "",
      aiFromCache: aiMeta?.fromCache ?? false,
      aiElapsedMs: aiMeta?.elapsedMs ?? 0,
      aiDetail: aiMeta?.detail || (aiEnabled ? "等待触发或暂无需调用" : "已禁用"),
      aiAcceptedCount: acceptedAi.length,
      effectiveSegments,
      skipReasonSummary,
    },
  };
}
