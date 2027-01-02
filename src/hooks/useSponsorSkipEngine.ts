import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { detectAtmosphereSponsors } from "../core/sponsorAtmosphere";
import {
  fuseSponsorSegments,
  type SponsorFusionDiagnostics,
} from "../core/sponsorFusion";
import {
  apiDetectAiSponsorSegments,
  apiFetchSubtitleJson,
  apiGetVideoAiConclusion,
} from "../services/api";
import {
  queryCommunitySponsorSegments,
  type SponsorBlockQueryResult,
} from "../services/sponsorBlockClient";
import type {
  AiSponsorDetectResponse,
  DanmakuItem,
  ProxyInfo,
  SponsorSegment,
  SubtitleCue,
  SubtitleMeta,
  ViewPointChapter,
} from "../types/bilibili";
import {
  calcTotalDanmakuSegments,
  loadAllDanmakuSegments,
  mergeAndDedupeDanmakus,
} from "../utils/danmakuSegments";
import { isSponsorDebugEnabled, logSponsorDebug } from "../utils/sponsorDebug";

export interface UseSponsorSkipEngineOptions {
  bvid?: string;
  cid: number;
  title?: string;
  upName?: string;
  upMid?: number;
  chapters?: ViewPointChapter[];
  subtitles?: SubtitleMeta[];
  proxyInfo?: ProxyInfo | null;
  pageNum: number;
  totalPages: number;
  durationSec: number;
  expectedDanmakuCount?: number;
  startHintSec?: number;
  mockMode: boolean;
  sponsorBlockEnabled: boolean;
  sponsorBlockAutoSkip?: boolean;
  sponsorCategories: string[];
  sponsorAutoSkipCategories?: string[];
  skipIntroOutro?: boolean;
  sponsorServerUrl?: string;
  danmakuAirdropMode: "prompt" | "auto" | "off";
  danmakuComplementEnabled?: boolean;
  atmosphereSponsorMode?: "prompt" | "auto" | "off";
  aiSponsorEnabled?: boolean;
  aiSponsorMode?: "auto" | "prompt";
  aiSponsorModel?: string;
  hasAiApiKey?: boolean;
  sponsorDebugLog?: boolean;
}

export interface DanmakuLoadStats {
  totalSegments: number;
  loadedSegments: number;
  failedSegments: number;
}

export interface UseSponsorSkipEngineResult {
  danmakus: DanmakuItem[];
  appendLocalDanmaku: (dm: DanmakuItem) => void;
  sponsorSegments: SponsorSegment[];
  communityMeta: SponsorBlockQueryResult | null;
  aiMeta: AiSponsorDetectResponse | null;
  aiLoading: boolean;
  triggerAiSponsorDetect: (forceRefresh?: boolean) => Promise<void>;
  diagnostics: SponsorFusionDiagnostics & { danmakuLoadStats: DanmakuLoadStats };
}

/** 构造精简弹幕切片：优先取氛围候选窗前后 40s 全量（最多 120 条），否则抽样含转折/恰饭词的弹幕 */
function buildDanmakuSliceForAi(
  danmakus: DanmakuItem[],
  atmosphereWindows: Array<{ startTime: number; endTime: number }>
): string[] {
  if (danmakus.length === 0) return [];
  const fmt = (sec: number) => `${Math.floor(sec)}`;

  if (atmosphereWindows.length > 0) {
    const inWin = danmakus
      .filter((dm) =>
        atmosphereWindows.some((w) => dm.time >= w.startTime - 40 && dm.time <= w.endTime + 40)
      )
      .sort((a, b) => a.time - b.time);
    const sampled =
      inWin.length <= 120
        ? inWin
        : Array.from({ length: 120 }, (_, i) => inWin[Math.floor((i * inWin.length) / 120)]);
    return sampled.map((dm) => `${fmt(dm.time)}|${dm.content.trim().slice(0, 60)}`);
  }

  const hintRe = /警觉|要来|恰饭|广子|广告|甲方|金主|商单|带货|软广|推广|赞助|正片|转折|指挥部|空降|指路|课代表|bgm/i;
  const hinted = danmakus.filter((dm) => hintRe.test(dm.content)).sort((a, b) => a.time - b.time);
  const target =
    hinted.length >= 12
      ? hinted.slice(0, 80)
      : [...danmakus]
          .sort((a, b) => a.time - b.time)
          .filter((_, idx, arr) => idx % Math.max(1, Math.floor(arr.length / 80)) === 0)
          .slice(0, 80);

  return target.map((dm) => `${fmt(dm.time)}|${dm.content.trim().slice(0, 60)}`);
}

/** 将字幕抽样压缩至 <= 180 条且总字符 <= 3600 */
function buildSubtitleSliceForAi(cues: SubtitleCue[]): string[] {
  if (cues.length === 0) return [];
  const step = Math.max(1, Math.ceil(cues.length / 180));
  const out: string[] = [];
  let charCount = 0;
  for (let i = 0; i < cues.length && out.length < 180; i += step) {
    const c = cues[i];
    const line = `${Math.floor(c.from)}|${(c.content || "").replace(/\s+/g, " ").trim().slice(0, 60)}`;
    if (!line || charCount + line.length > 3600) break;
    out.push(line);
    charCount += line.length + 1;
  }
  return out;
}

/**
 * 四层空降调度 Hook：
 * 1) BSB 社区数据库（默认停服域名 bsbsb.top 已短路）
 * 2) 全分段弹幕坐标聚类引擎
 * 3) AI 智能识广（仅在前两层未命中且有信号/章节/字幕时防抖触发，永久本地缓存）
 * 4) 纯本地「恰饭氛围弹幕 + 章节边界」引擎
 */
export function useSponsorSkipEngine(
  options: UseSponsorSkipEngineOptions
): UseSponsorSkipEngineResult {
  const {
    bvid,
    cid,
    title = "",
    upName = "",
    upMid = 0,
    chapters = [],
    subtitles = [],
    proxyInfo = null,
    pageNum,
    totalPages,
    durationSec,
    expectedDanmakuCount,
    startHintSec = 0,
    mockMode,
    sponsorBlockEnabled,
    sponsorBlockAutoSkip = true,
    sponsorCategories,
    sponsorAutoSkipCategories = ["sponsor"],
    skipIntroOutro = false,
    sponsorServerUrl,
    danmakuAirdropMode,
    danmakuComplementEnabled = true,
    atmosphereSponsorMode = "prompt",
    aiSponsorEnabled = true,
    aiSponsorMode = "auto",
    aiSponsorModel = "deepseek-v4.1-flash-1214",
    hasAiApiKey = false,
    sponsorDebugLog,
  } = options;

  const debugEnabled = isSponsorDebugEnabled(sponsorDebugLog);
  const categoriesKey = sponsorCategories.join(",");
  const autoCategoriesKey = sponsorAutoSkipCategories.join(",");

  const [danmakus, setDanmakus] = useState<DanmakuItem[]>([]);
  const [serverSegments, setServerSegments] = useState<SponsorSegment[]>([]);
  const [communityMeta, setCommunityMeta] = useState<SponsorBlockQueryResult | null>(null);
  const [aiSegments, setAiSegments] = useState<SponsorSegment[]>([]);
  const [aiMeta, setAiMeta] = useState<AiSponsorDetectResponse | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [loadStats, setLoadStats] = useState<DanmakuLoadStats>({
    totalSegments: 1,
    loadedSegments: 0,
    failedSegments: 0,
  });

  const sessionIdRef = useRef(0);
  const loadedIdentityRef = useRef<string>("");
  const fetchedSegmentsRef = useRef<Set<number>>(new Set());
  const failedSegmentsRef = useRef<Set<number>>(new Set());
  const autoAiAttemptedIdentityRef = useRef<string>("");
  const aiSessionRef = useRef(0);

  const startHintRef = useRef(startHintSec);
  startHintRef.current = startHintSec;
  const debugRef = useRef(debugEnabled);
  debugRef.current = debugEnabled;

  // 第一层：社区库 BilibiliSponsorBlock（bsbsb.top 已由后端短路）
  useEffect(() => {
    if (!bvid || !cid) {
      setServerSegments([]);
      setCommunityMeta(null);
      return;
    }

    const controller = new AbortController();
    const mySessionId = ++sessionIdRef.current;
    setServerSegments([]);
    setCommunityMeta(null);

    void queryCommunitySponsorSegments({
      bvid,
      cid,
      pageNum,
      totalPages,
      categories: sponsorCategories,
      enabled: sponsorBlockEnabled,
      mockMode,
      serverUrl: sponsorServerUrl,
      signal: controller.signal,
    }).then((res) => {
      if (controller.signal.aborted || mySessionId !== sessionIdRef.current) return;
      setCommunityMeta(res);
      setServerSegments(res.segments);
      logSponsorDebug(debugRef.current, "Community", "社区库查询完成", {
        bvid,
        cid,
        status: res.status,
        httpStatus: res.httpStatus,
        elapsedMs: res.elapsedMs,
        detail: res.detail,
      });
    });

    return () => {
      controller.abort();
    };
  }, [bvid, cid, pageNum, totalPages, mockMode, sponsorBlockEnabled, sponsorServerUrl, categoriesKey]);

  // 切视频 / 切 P 时重置 AI 识广状态
  useEffect(() => {
    aiSessionRef.current += 1;
    setAiSegments([]);
    setAiMeta(null);
    setAiLoading(false);
    autoAiAttemptedIdentityRef.current = "";
  }, [bvid, cid]);

  const targetTotalSegments = calcTotalDanmakuSegments(durationSec);

  // 第二层前置：全分段拉取 B 站弹幕
  useEffect(() => {
    const identity = bvid && cid ? `${bvid}:${cid}` : "";
    if (!identity) {
      loadedIdentityRef.current = "";
      fetchedSegmentsRef.current = new Set();
      failedSegmentsRef.current = new Set();
      setDanmakus([]);
      setLoadStats({ totalSegments: 1, loadedSegments: 0, failedSegments: 0 });
      return;
    }

    const isNewIdentity = loadedIdentityRef.current !== identity;
    if (isNewIdentity) {
      loadedIdentityRef.current = identity;
      fetchedSegmentsRef.current = new Set();
      failedSegmentsRef.current = new Set();
      setDanmakus([]);
      setLoadStats({
        totalSegments: targetTotalSegments,
        loadedSegments: 0,
        failedSegments: 0,
      });
    } else {
      let hasMissing = false;
      for (let i = 1; i <= targetTotalSegments; i++) {
        if (!fetchedSegmentsRef.current.has(i)) {
          hasMissing = true;
          break;
        }
      }
      if (!hasMissing) return;
      setLoadStats((prev) => ({
        ...prev,
        totalSegments: Math.max(prev.totalSegments, targetTotalSegments),
      }));
    }

    const controller = new AbortController();
    const myIdentity = identity;
    const alreadyFetched = new Set(fetchedSegmentsRef.current);

    void loadAllDanmakuSegments({
      cid,
      durationSec,
      startTimeSec: startHintRef.current,
      mockMode,
      concurrency: 2,
      skipSegments: alreadyFetched,
      signal: controller.signal,
      isCancelled: () => controller.signal.aborted || loadedIdentityRef.current !== myIdentity,
      onUpdate: (incomingMerged) => {
        if (!controller.signal.aborted && loadedIdentityRef.current === myIdentity) {
          setDanmakus((prev) =>
            prev.length === 0 ? incomingMerged : mergeAndDedupeDanmakus(prev, incomingMerged)
          );
        }
      },
      onSegmentLoaded: (info) => {
        if (controller.signal.aborted || loadedIdentityRef.current !== myIdentity) return;
        if (info.failed) {
          failedSegmentsRef.current.add(info.segmentIndex);
        } else {
          fetchedSegmentsRef.current.add(info.segmentIndex);
          failedSegmentsRef.current.delete(info.segmentIndex);
        }
        setLoadStats({
          totalSegments: info.totalSegments,
          loadedSegments: fetchedSegmentsRef.current.size,
          failedSegments: failedSegmentsRef.current.size,
        });
      },
    });

    return () => {
      controller.abort();
    };
  }, [bvid, cid, mockMode, targetTotalSegments]);

  const appendLocalDanmaku = useCallback((dm: DanmakuItem) => {
    setDanmakus((prev) => mergeAndDedupeDanmakus(prev, [dm]));
  }, []);

  // 四层融合：BSB > 弹幕坐标聚类 > AI 识广 > 氛围+章节
  const fusionResult = useMemo(() => {
    const res = fuseSponsorSegments({
      serverSegments,
      serverMeta: communityMeta
        ? {
            status: communityMeta.status,
            httpStatus: communityMeta.httpStatus,
            elapsedMs: communityMeta.elapsedMs,
            detail: communityMeta.detail,
          }
        : null,
      aiSegments,
      aiMeta: aiMeta
        ? {
            status: aiMeta.status,
            model: aiMeta.model,
            fromCache: aiMeta.fromCache,
            elapsedMs: aiMeta.elapsedMs,
            detail: aiMeta.detail,
          }
        : null,
      chapters,
      danmakus,
      durationSec,
      expectedTotalDanmaku: expectedDanmakuCount,
      settings: {
        sponsorBlockEnabled,
        sponsorBlockAutoSkip,
        sponsorCategories,
        sponsorAutoSkipCategories,
        skipIntroOutro,
        danmakuAirdropMode,
        danmakuComplementEnabled,
        atmosphereSponsorMode,
        aiSponsorEnabled,
        aiSponsorMode,
      },
    });

    logSponsorDebug(debugEnabled, "Merge", "完成四层片段融合与诊断", {
      bvid,
      cid,
      ...res.diagnostics,
    });
    return res;
  }, [
    serverSegments,
    communityMeta,
    aiSegments,
    aiMeta,
    chapters,
    danmakus,
    durationSec,
    expectedDanmakuCount,
    sponsorBlockEnabled,
    sponsorBlockAutoSkip,
    categoriesKey,
    autoCategoriesKey,
    skipIntroOutro,
    danmakuAirdropMode,
    danmakuComplementEnabled,
    atmosphereSponsorMode,
    aiSponsorEnabled,
    aiSponsorMode,
    debugEnabled,
    bvid,
    cid,
  ]);

  // 供自动防抖与诊断面板手动触发共用
  const danmakusRef = useRef(danmakus);
  danmakusRef.current = danmakus;
  const chaptersRef = useRef(chapters);
  chaptersRef.current = chapters;
  const subtitlesRef = useRef(subtitles);
  subtitlesRef.current = subtitles;

  const aiInFlightRef = useRef<string | null>(null);
  const triggerAiSponsorDetect = useCallback(
    async (forceRefresh = false) => {
      if (!bvid || !cid || mockMode) return;
      const inFlightKey = `${bvid}:${cid}`;
      if (aiInFlightRef.current === inFlightKey) return;
      aiInFlightRef.current = inFlightKey;
      const mySession = aiSessionRef.current;
      setAiLoading(true);
      try {
        const curDanmakus = danmakusRef.current;
        const curChapters = chaptersRef.current;
        const curSubtitles = subtitlesRef.current;

        const atmoPreview = detectAtmosphereSponsors(curDanmakus, durationSec, curChapters);
        const danmakuLines = buildDanmakuSliceForAi(curDanmakus, atmoPreview.clusters);

        let subtitleLines: string[] = [];
        const zhSub =
          curSubtitles.find((s) => s.lan.includes("zh")) || curSubtitles[0];
        if (zhSub?.subtitle_url) {
          try {
            const cues = await apiFetchSubtitleJson(zhSub.subtitle_url, proxyInfo, mockMode);
            subtitleLines = buildSubtitleSliceForAi(cues);
          } catch {
            // 字幕获取失败静默忽略，仅用章节和弹幕
          }
        }

        let aiSummary: string | undefined;
        if (upMid > 0) {
          try {
            const conclusion = await apiGetVideoAiConclusion(bvid, cid, upMid, mockMode);
            const rawSummary = conclusion?.model_result?.summary;
            if (typeof rawSummary === "string" && rawSummary.trim()) {
              aiSummary = rawSummary.trim();
            }
          } catch {
            // 官方 AI 摘要不可用时静默忽略
          }
        }

        if (mySession !== aiSessionRef.current) return;

        const resp = await apiDetectAiSponsorSegments(
          {
            bvid,
            cid,
            title,
            upName,
            durationSec,
            chapters: curChapters.map((c) => ({
              from: c.from,
              to: c.to,
              content: c.content,
            })),
            subtitleLines,
            danmakuLines,
            aiSummary,
            forceRefresh,
          },
          mockMode
        );

        if (mySession !== aiSessionRef.current) return;
        setAiMeta(resp);
        setAiSegments(
          (resp.segments || []).map((s) => ({
            ...s,
            source: "ai" as const,
            category: s.category || "sponsor",
            actionType: s.actionType || "skip",
          }))
        );
        logSponsorDebug(debugRef.current, "AI", "AI 智能识广完成", resp);
      } catch (err) {
        if (mySession !== aiSessionRef.current) return;
        setAiMeta({
          segments: [],
          status: "error",
          model: aiSponsorModel,
          fromCache: false,
          elapsedMs: 0,
          detail: `调用失败: ${err instanceof Error ? err.message : String(err)}`,
        });
      } finally {
        if (aiInFlightRef.current === `${bvid}:${cid}`) {
          aiInFlightRef.current = null;
        }
        if (mySession === aiSessionRef.current) {
          setAiLoading(false);
        }
      }
    },
    [bvid, cid, title, upName, upMid, durationSec, proxyInfo, mockMode, aiSponsorModel]
  );

  // 智能防抖自动触发：仅在前两层未命中、配置了 Key、且存在氛围信号/章节/字幕时触发一次
  useEffect(() => {
    const identity = bvid && cid ? `${bvid}:${cid}` : "";
    if (
      !identity ||
      mockMode ||
      !aiSponsorEnabled ||
      !hasAiApiKey ||
      durationSec < 90 ||
      autoAiAttemptedIdentityRef.current === identity
    ) {
      return;
    }

    // 必须等社区库已有结论（避免白调 AI）
    if (!communityMeta) return;
    // 若 BSB 或弹幕坐标已命中，无需额外花钱调 AI
    const hasHighConf =
      fusionResult.diagnostics.bsbMergedCount > 0 ||
      fusionResult.diagnostics.danmakuAcceptedCount > 0;
    if (hasHighConf) return;

    // 尽量等待弹幕分片完成（至少加载完成一半或全部）
    const { loadedSegments, totalSegments, failedSegments } = loadStats;
    const danmakuReady = loadedSegments + failedSegments >= totalSegments;
    if (!danmakuReady && loadedSegments === 0) return;

    const hasAtmosphereSignal = fusionResult.diagnostics.atmosphereClusters.some(
      (c) => c.confirmCount >= 1
    );
    const hasChaptersOrSubs = chapters.length >= 2 || subtitles.length > 0;
    if (!hasAtmosphereSignal && !hasChaptersOrSubs) return;

    const timer = window.setTimeout(() => {
      if (autoAiAttemptedIdentityRef.current === identity) return;
      autoAiAttemptedIdentityRef.current = identity;
      void triggerAiSponsorDetect(false);
    }, 1600);

    return () => window.clearTimeout(timer);
  }, [
    bvid,
    cid,
    mockMode,
    aiSponsorEnabled,
    hasAiApiKey,
    durationSec,
    communityMeta,
    loadStats,
    chapters.length,
    subtitles.length,
    fusionResult.diagnostics.bsbMergedCount,
    fusionResult.diagnostics.danmakuAcceptedCount,
    fusionResult.diagnostics.atmosphereClusters,
    triggerAiSponsorDetect,
  ]);

  return {
    danmakus,
    appendLocalDanmaku,
    sponsorSegments: fusionResult.segments,
    communityMeta,
    aiMeta,
    aiLoading,
    triggerAiSponsorDetect,
    diagnostics: {
      ...fusionResult.diagnostics,
      danmakuLoadStats: loadStats,
    },
  };
}
