import type { SponsorFetchResponse, SponsorFetchStatus, SponsorSegment } from "../types/bilibili";
import { mergeOverlappingSponsorSegments } from "../core/sponsorFusion";
import { apiGetSponsorSegmentsWithMeta, isTauriEnv } from "./api";

export const DEFAULT_SPONSOR_BASE_URL = "https://bsbsb.top";
export const DEFAULT_COMMUNITY_TIMEOUT_MS = 2500;
export const RETIRED_BSB_DETAIL =
  "原 BSB 官方服务端 bsbsb.top 已于 2026-12-04 停服；已跳过网络等待并交由本地弹幕/氛围/AI 引擎接管（可在设置中填入自建或镜像地址）";

/** 判断地址是否指向已停服的原官方默认节点 bsbsb.top */
export function isRetiredDefaultBsbServer(rawUrl?: string): boolean {
  const trimmed = (rawUrl || DEFAULT_SPONSOR_BASE_URL).trim();
  if (!trimmed) return true;
  try {
    const normalized = trimmed.startsWith("http://") || trimmed.startsWith("https://")
      ? trimmed
      : `https://${trimmed}`;
    const host = new URL(normalized).hostname.toLowerCase();
    return host === "bsbsb.top" || host === "www.bsbsb.top";
  } catch {
    return true;
  }
}

export interface SponsorBlockQueryOptions {
  bvid: string;
  cid?: number;
  pageNum?: number;
  totalPages?: number;
  categories?: string[];
  enabled: boolean;
  mockMode: boolean;
  serverUrl?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface SponsorBlockQueryResult {
  segments: SponsorSegment[];
  status: SponsorFetchStatus;
  httpStatus: number | null;
  elapsedMs: number;
  endpoint: string;
  detail: string;
  aborted: boolean;
  fallbackToDanmaku: boolean;
  allowNoCidFallback: boolean;
}

export type SponsorFetcher = (params: {
  bvid: string;
  cid?: number;
  categories: string[];
  enabled: boolean;
  mockMode: boolean;
  serverUrl?: string;
  allowNoCidFallback: boolean;
}) => Promise<SponsorFetchResponse>;

function normalizeCategories(categories?: string[]): string[] {
  if (!categories || categories.length === 0) return ["sponsor"];
  const deduped = Array.from(new Set(categories.map((c) => c.trim()).filter(Boolean)));
  return deduped.length > 0 ? deduped : ["sponsor"];
}

function sanitizeServerSegments(raw: SponsorSegment[]): SponsorSegment[] {
  const valid: SponsorSegment[] = [];
  for (const seg of raw) {
    if (
      typeof seg.startTime === "number" &&
      typeof seg.endTime === "number" &&
      Number.isFinite(seg.startTime) &&
      Number.isFinite(seg.endTime) &&
      seg.startTime >= 0 &&
      seg.endTime > seg.startTime
    ) {
      valid.push({
        ...seg,
        actionType: (seg.actionType || "skip").toLowerCase(),
        source: "server",
      });
    }
  }
  return mergeOverlappingSponsorSegments(valid);
}

/**
 * 查询社区库 BilibiliSponsorBlock 跳过片段
 * - 统一走 Rust invoke 通道（规避 WebView CORS/CSP 拦截）
 * - 多 P 非 P1 分集严格禁止无 cid 回退，避免串用 P1 片段
 * - 404 / 超时 / 停服 / 网络错误均静默降级至本地弹幕兜底，绝不抛错
 */
export async function queryCommunitySponsorSegments(
  options: SponsorBlockQueryOptions,
  fetcher: SponsorFetcher = apiGetSponsorSegmentsWithMeta
): Promise<SponsorBlockQueryResult> {
  const {
    bvid,
    cid,
    pageNum = 1,
    totalPages = 1,
    enabled,
    mockMode,
    serverUrl,
    signal,
    timeoutMs = DEFAULT_COMMUNITY_TIMEOUT_MS,
  } = options;

  const normalizedServer = serverUrl?.trim() || DEFAULT_SPONSOR_BASE_URL;
  const categories = normalizeCategories(options.categories);
  const allowNoCidFallback = totalPages <= 1 || pageNum <= 1;

  if (signal?.aborted) {
    return {
      segments: [],
      status: "disabled",
      httpStatus: null,
      elapsedMs: 0,
      endpoint: normalizedServer,
      detail: "请求在发起前已取消",
      aborted: true,
      fallbackToDanmaku: false,
      allowNoCidFallback,
    };
  }

  if (!enabled) {
    return {
      segments: [],
      status: "disabled",
      httpStatus: null,
      elapsedMs: 0,
      endpoint: normalizedServer,
      detail: "社区库查询未启用，直接使用本地弹幕检测",
      aborted: false,
      fallbackToDanmaku: true,
      allowNoCidFallback,
    };
  }

  if (!bvid || !bvid.startsWith("BV")) {
    return {
      segments: [],
      status: "invalid_input",
      httpStatus: null,
      elapsedMs: 0,
      endpoint: normalizedServer,
      detail: `非 BV 号标识，跳过社区库查询: ${bvid}`,
      aborted: false,
      fallbackToDanmaku: true,
      allowNoCidFallback,
    };
  }

  // 非桌面端且使用默认 fetcher 时，对已停服的 bsbsb.top 直接前端短路（桌面端由 Rust 侧短路，自定义测试 fetcher 不受影响）
  if (
    !mockMode &&
    fetcher === apiGetSponsorSegmentsWithMeta &&
    !isTauriEnv() &&
    isRetiredDefaultBsbServer(normalizedServer)
  ) {
    return {
      segments: [],
      status: "server_unavailable",
      httpStatus: 410,
      elapsedMs: 0,
      endpoint: normalizedServer,
      detail: RETIRED_BSB_DETAIL,
      aborted: false,
      fallbackToDanmaku: true,
      allowNoCidFallback,
    };
  }

  const startedAt = Date.now();
  let timerId: ReturnType<typeof setTimeout> | null = null;
  let onAbort: (() => void) | null = null;

  try {
    const raceTargets: Array<Promise<SponsorFetchResponse | "__ABORT__" | "__TIMEOUT__">> = [
      fetcher({
        bvid,
        cid: cid && cid > 0 ? cid : undefined,
        categories,
        enabled,
        mockMode,
        serverUrl: normalizedServer,
        allowNoCidFallback,
      }),
    ];

    if (timeoutMs > 0) {
      raceTargets.push(
        new Promise<"__TIMEOUT__">((resolve) => {
          timerId = setTimeout(() => resolve("__TIMEOUT__"), timeoutMs);
        })
      );
    }

    if (signal) {
      raceTargets.push(
        new Promise<"__ABORT__">((resolve) => {
          onAbort = () => resolve("__ABORT__");
          signal.addEventListener("abort", onAbort, { once: true });
        })
      );
    }

    const winner = await Promise.race(raceTargets);

    if (winner === "__ABORT__" || signal?.aborted) {
      return {
        segments: [],
        status: "disabled",
        httpStatus: null,
        elapsedMs: Date.now() - startedAt,
        endpoint: normalizedServer,
        detail: "视频/分 P 已切换，取消过期社区库结果",
        aborted: true,
        fallbackToDanmaku: false,
        allowNoCidFallback,
      };
    }

    if (winner === "__TIMEOUT__") {
      return {
        segments: [],
        status: "network_error",
        httpStatus: null,
        elapsedMs: Date.now() - startedAt,
        endpoint: normalizedServer,
        detail: `社区库请求超时 (>${timeoutMs}ms)，静默降级到本地弹幕检测`,
        aborted: false,
        fallbackToDanmaku: true,
        allowNoCidFallback,
      };
    }

    const cleanSegments = sanitizeServerSegments(winner.segments || []);
    const hasHit = cleanSegments.length > 0;
    const status: SponsorFetchStatus =
      winner.status === "hit" && !hasHit ? "not_found" : winner.status;

    return {
      segments: cleanSegments,
      status,
      httpStatus: winner.httpStatus ?? null,
      elapsedMs: winner.elapsedMs ?? Date.now() - startedAt,
      endpoint: winner.endpoint || normalizedServer,
      detail: winner.detail || (hasHit ? `命中 ${cleanSegments.length} 个社区片段` : "社区暂无标注"),
      aborted: false,
      fallbackToDanmaku: !hasHit,
      allowNoCidFallback,
    };
  } catch (err) {
    return {
      segments: [],
      status: "network_error",
      httpStatus: null,
      elapsedMs: Date.now() - startedAt,
      endpoint: normalizedServer,
      detail: `社区库异常，静默降级到本地弹幕检测: ${err instanceof Error ? err.message : String(err)}`,
      aborted: false,
      fallbackToDanmaku: true,
      allowNoCidFallback,
    };
  } finally {
    if (timerId !== null) clearTimeout(timerId);
    if (signal && onAbort) {
      signal.removeEventListener("abort", onAbort);
    }
  }
}
