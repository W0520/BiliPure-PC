import { GITHUB_RELEASES_URL } from "../config/appIdentity";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { formatDuration } from "../utils/format";
import { formatTxtTimestamp } from "../utils/transcriptExport";
import { normalizeAccentTheme } from "../utils/accentTheme";
import {
  buildClientStarterPrompt,
  normalizeAiTargetClient,
  sanitizeCustomClientName,
} from "../utils/aiPresets";
import { normalizeAutoMiniMode } from "../utils/miniPlayer";
import { clampBangumiSkipSec } from "../utils/bangumiSkip";
import { normalizeWhisperLanguage, normalizeWhisperModel } from "../utils/whisper";
import {
  DEFAULT_UI_PREFERENCES,
  loadUiPreferencesFromStorage,
  normalizeUiPreferences,
  saveUiPreferencesToStorage,
} from "../utils/uiPreferences";
import type {
  AiCompanionAskRequest,
  AiCompanionAskResponse,
  AiCompanionSummarizeRequest,
  AiCompanionSummarizeResponse,
  AiConclusionResult,
  AiFeedExportRequest,
  AiFeedExportResult,
  AiSponsorDetectResponse,
  AiSponsorSegmentRequest,
  CacheStatsDto,
  CommentReplyItem,
  ContentFilterConfig,
  DanmakuItem,
  DownloadTaskRecord,
  DownloadsDiskUsageDto,
  DynamicItem,
  FavFolderInfo,
  GaiaRegisterResult,
  GaiaRiskVerifyInfo,
  GaiaValidateResult,
  HistoryCursor,
  HotSearchItem,
  LocalUserData,
  PgcCardItem,
  PlayUrlData,
  ProxyInfo,
  RelationUserItem,
  SponsorFetchResponse,
  SponsorSegment,
  SubtitleCue,
  SubtitleMeta,
  SubtitleTranslationProgress,
  UserNavInfo,
  VideoCardItem,
  VideoDetailData,
  VideoshotData,
  ViewPointChapter,
  WhisperTranscribeProgressEvent,
  WhisperTranscriptResult,
} from "../types/bilibili";
import {
  filterRawComments,
  filterRawDynamicItems,
  filterRawFeedItems,
  filterRawHotSearch,
} from "./adFilter";
import {
  MOCK_AI_CONCLUSION,
  MOCK_CHAPTERS,
  MOCK_DANMAKU,
  MOCK_DYNAMIC_ITEMS,
  MOCK_PGC_FOLLOW_ANIME,
  MOCK_PGC_FOLLOW_CINEMA,
  MOCK_PGC_INDEX_MAP,
  MOCK_PLAY_URL,
  MOCK_RAW_COMMENTS,
  MOCK_RAW_HOME_FEED,
  MOCK_RAW_HOT_SEARCH,
  MOCK_RAW_TOP_COMMENTS,
  MOCK_SPONSOR_SEGMENTS,
  MOCK_SUBTITLE_CUES_MAP,
  MOCK_SUBTITLES,
  MOCK_VIDEOSHOT,
  MOCK_WATCH_LATER_ITEMS,
  getMockVideoDetail,
} from "./mockData";

let mockWatchLaterStore: VideoCardItem[] = MOCK_WATCH_LATER_ITEMS.map((v) => ({ ...v }));

export function isWatchLaterItemWatched(item: Pick<VideoCardItem, "progress" | "duration">): boolean {
  if (item.progress === -1) return true;
  if (typeof item.progress === "number" && item.duration > 0) {
    return item.progress / item.duration >= 0.95;
  }
  return false;
}

export function clampVolume(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 0.8;
  return Number(Math.max(0, Math.min(1, raw)).toFixed(2));
}

export const DEFAULT_LOCAL_DATA: LocalUserData = {
  settings: {
    theme: "light",
    closeBehavior: "tray",
    defaultQuality: 80,
    codecPreference: "avc",
    audioQualityPreference: "auto",
    playbackRate: 1.0,
    holdSpeed: 2.0,
    autoResume: true,
    autoPlayNext: true,
    loopPlay: false,
    hoverPreview: true,
    syncCloudHistory: false,
    skipIntroOutro: false,
    globalShortcutsEnabled: true,
    sponsorBlockEnabled: true,
    sponsorBlockAutoSkip: true,
    sponsorCategories: ["sponsor", "selfpromo", "interaction", "intro", "outro"],
    sponsorAutoSkipCategories: ["sponsor"],
    sponsorSkipCount: 0,
    sponsorServerUrl: "https://bsbsb.top",
    sponsorDefaultsMigrated: true,
    sponsorV2Migrated: true,
    sponsorDebugLog: false,
    danmakuAirdropMode: "auto",
    danmakuComplementEnabled: true,
    atmosphereSponsorMode: "prompt",
    aiSponsorEnabled: true,
    aiSponsorMode: "auto",
    aiSponsorModel: "deepseek-v4.1-flash-1214",
    focusMode: false,
    mockMode: false,
    aiInboxDir: "",
    aiTargetClient: "local",
    aiCustomClientName: "",
    aiDefaultMode: "summary",
    autoMiniOnTabLeave: "playing",
    accentTheme: "sakura-pink",
    autoCheckUpdate: true,
    clipboardLinkDetect: true,
    aiCompanionEnabled: true,
    volume: 0.8,
    muted: false,
    bangumiSkipIntroSec: 0,
    bangumiSkipOutroSec: 0,
    subtitleTranslateBaseUrl: "https://api.deepseek.com/v1",
    subtitleTranslateApiKey: "",
    subtitleTranslateModel: "deepseek-chat",
    whisperBaseUrl: "",
    whisperApiKey: "",
    whisperModel: "whisper-1",
    whisperLanguage: "auto",
    disableHardwareAcceleration: false,
  },
  danmakuConfig: {
    enabled: true,
    opacity: 0.85,
    fontScale: 1.0,
    areaRatio: 0.5,
    speed: 1.0,
    blockTop: false,
    blockBottom: false,
    blockScroll: false,
    blockColor: false,
    blockLargeFont: false,
    preventMask: false,
    protectSubtitle: true,
    subtitleSafeBottomRatio: 0.2,
    maxOnScreen: 60,
    mergeSimilar: true,
  },
  subtitleConfig: {
    enabled: false,
    dualMode: false,
    primaryLang: "zh",
    secondaryLang: "en",
    fontScale: 1.0,
    bgOpacity: 0.65,
    textStroke: true,
    posX: 50,
    posY: 82,
  },
  blockedKeywords: ["剧透", "/(加微|vx|领券)/i"],
  contentFilter: {
    enabled: true,
    titleRules: [],
    minDurationSec: 0,
    maxDurationSec: 0,
    showFilteredNotice: true,
  },
  dislikedBvids: [],
  blockedUps: [],
  reportedVideos: [],
  searchHistory: ["Rust Tauri 2", "MPEG-DASH 原理"],
  localFolders: [
    {
      id: "local-default",
      title: "本地默认收藏夹",
      createdAt: 1700000000,
      items: [],
    },
  ],
  watchProgress: {},
  localHistory: [],
  downloadTasks: [],
  uiPreferences: structuredClone(DEFAULT_UI_PREFERENCES),
  videoNotes: [],
  favoriteLiveRooms: [],
};

const LOCAL_STORAGE_KEY = "bilipure_pc_local_data_v2";

export function isTauriEnv(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function shouldUseMockMode(forceSettingMock?: boolean): boolean {
  if (!isTauriEnv()) return true;
  // 生产 Release 桌面包下彻底关闭 Mock 模式，避免公测用户因旧配置误看到演示假数据
  if (!import.meta.env.DEV) return false;
  if (typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);
    if (params.get("mock") === "1") return true;
    if (window.localStorage.getItem("bilipure_force_mock") === "1") return true;
  }
  return Boolean(forceSettingMock);
}

let adBlockedCallback: ((count: number) => void) | null = null;
export function registerAdBlockedReporter(cb: (count: number) => void) {
  adBlockedCallback = cb;
}
function reportBlocked(count: number) {
  if (count > 0 && adBlockedCallback) {
    adBlockedCallback(count);
  }
}

export interface ProxyInitResult {
  info: ProxyInfo | null;
  error: string | null;
}

export async function apiGetProxyInfoResult(): Promise<ProxyInitResult> {
  if (typeof window !== "undefined" && (window as any).__MOCK_PROXY_INFO__) {
    return { info: (window as any).__MOCK_PROXY_INFO__ as ProxyInfo, error: null };
  }
  if (!isTauriEnv()) {
    return {
      info: null,
      error: "当前未运行在 Tauri 桌面环境中，无法连接本地流媒体代理",
    };
  }
  try {
    const info = await invoke<ProxyInfo>("get_proxy_info");
    if (!info || typeof info.port !== "number" || info.port <= 0 || !info.baseUrl) {
      return { info: null, error: "本地流媒体代理返回了无效端口信息" };
    }
    return { info, error: null };
  } catch (err) {
    return { info: null, error: String(err instanceof Error ? err.message : err) };
  }
}

export async function apiGetProxyInfo(): Promise<ProxyInfo | null> {
  const res = await apiGetProxyInfoResult();
  return res.info;
}

export async function apiLoadLocalData(): Promise<LocalUserData> {
  if (isTauriEnv()) {
    try {
      const loaded = await invoke<LocalUserData>("get_local_data");
      return {
        ...DEFAULT_LOCAL_DATA,
        ...loaded,
        dislikedBvids: Array.isArray(loaded.dislikedBvids) ? loaded.dislikedBvids : [],
        blockedUps: Array.isArray(loaded.blockedUps) ? loaded.blockedUps : [],
        reportedVideos: Array.isArray(loaded.reportedVideos) ? loaded.reportedVideos : [],
        settings: {
          ...DEFAULT_LOCAL_DATA.settings,
          ...loaded.settings,
          aiTargetClient: normalizeAiTargetClient(loaded.settings?.aiTargetClient),
          aiCustomClientName: sanitizeCustomClientName(loaded.settings?.aiCustomClientName),
          autoMiniOnTabLeave: normalizeAutoMiniMode(loaded.settings?.autoMiniOnTabLeave),
          accentTheme: normalizeAccentTheme(loaded.settings?.accentTheme),
          autoCheckUpdate: loaded.settings?.autoCheckUpdate ?? true,
          clipboardLinkDetect: loaded.settings?.clipboardLinkDetect ?? true,
          volume: clampVolume(loaded.settings?.volume),
          muted: Boolean(loaded.settings?.muted),
          bangumiSkipIntroSec: clampBangumiSkipSec(loaded.settings?.bangumiSkipIntroSec),
          bangumiSkipOutroSec: clampBangumiSkipSec(loaded.settings?.bangumiSkipOutroSec),
          whisperBaseUrl: typeof loaded.settings?.whisperBaseUrl === "string" ? loaded.settings.whisperBaseUrl : "",
          whisperApiKey: typeof loaded.settings?.whisperApiKey === "string" ? loaded.settings.whisperApiKey : "",
          whisperModel: normalizeWhisperModel(loaded.settings?.whisperModel),
          whisperLanguage: normalizeWhisperLanguage(loaded.settings?.whisperLanguage),
          disableHardwareAcceleration: Boolean(loaded.settings?.disableHardwareAcceleration),
        },
        danmakuConfig: { ...DEFAULT_LOCAL_DATA.danmakuConfig, ...loaded.danmakuConfig },
        subtitleConfig: { ...DEFAULT_LOCAL_DATA.subtitleConfig, ...(loaded.subtitleConfig || {}) },
        contentFilter: normalizeContentFilter(loaded.contentFilter),
        uiPreferences: normalizeUiPreferences(loaded.uiPreferences || loadUiPreferencesFromStorage()),
        videoNotes: Array.isArray(loaded.videoNotes) ? loaded.videoNotes : [],
        favoriteLiveRooms: Array.isArray(loaded.favoriteLiveRooms) ? loaded.favoriteLiveRooms : [],
      };
    } catch {
      // fallback
    }
  }
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_LOCAL_DATA,
        ...parsed,
        dislikedBvids: Array.isArray(parsed.dislikedBvids) ? parsed.dislikedBvids : [],
        blockedUps: Array.isArray(parsed.blockedUps) ? parsed.blockedUps : [],
        reportedVideos: Array.isArray(parsed.reportedVideos) ? parsed.reportedVideos : [],
        settings: {
          ...DEFAULT_LOCAL_DATA.settings,
          ...parsed.settings,
          aiTargetClient: normalizeAiTargetClient(parsed.settings?.aiTargetClient),
          aiCustomClientName: sanitizeCustomClientName(parsed.settings?.aiCustomClientName),
          autoMiniOnTabLeave: normalizeAutoMiniMode(parsed.settings?.autoMiniOnTabLeave),
          accentTheme: normalizeAccentTheme(parsed.settings?.accentTheme),
          autoCheckUpdate: parsed.settings?.autoCheckUpdate ?? true,
          volume: clampVolume(parsed.settings?.volume),
          muted: Boolean(parsed.settings?.muted),
          bangumiSkipIntroSec: clampBangumiSkipSec(parsed.settings?.bangumiSkipIntroSec),
          bangumiSkipOutroSec: clampBangumiSkipSec(parsed.settings?.bangumiSkipOutroSec),
          whisperBaseUrl: typeof parsed.settings?.whisperBaseUrl === "string" ? parsed.settings.whisperBaseUrl : "",
          whisperApiKey: typeof parsed.settings?.whisperApiKey === "string" ? parsed.settings.whisperApiKey : "",
          whisperModel: normalizeWhisperModel(parsed.settings?.whisperModel),
          whisperLanguage: normalizeWhisperLanguage(parsed.settings?.whisperLanguage),
          disableHardwareAcceleration: Boolean(parsed.settings?.disableHardwareAcceleration),
        },
        danmakuConfig: { ...DEFAULT_LOCAL_DATA.danmakuConfig, ...parsed.danmakuConfig },
        subtitleConfig: { ...DEFAULT_LOCAL_DATA.subtitleConfig, ...(parsed.subtitleConfig || {}) },
        contentFilter: normalizeContentFilter(parsed.contentFilter),
        uiPreferences: normalizeUiPreferences(parsed.uiPreferences || loadUiPreferencesFromStorage()),
        videoNotes: Array.isArray(parsed.videoNotes) ? parsed.videoNotes : [],
        favoriteLiveRooms: Array.isArray(parsed.favoriteLiveRooms) ? parsed.favoriteLiveRooms : [],
      };
    }
  } catch {
    // ignore
  }
  const fallback = structuredClone(DEFAULT_LOCAL_DATA);
  fallback.uiPreferences = loadUiPreferencesFromStorage();
  return fallback;
}

function redactSensitiveLocalData(data: LocalUserData): LocalUserData {
  if (!data?.settings?.subtitleTranslateApiKey && !data?.settings?.whisperApiKey) return data;
  return {
    ...data,
    settings: {
      ...data.settings,
      subtitleTranslateApiKey: "",
      whisperApiKey: "",
    },
  };
}

export async function apiSaveLocalData(data: LocalUserData): Promise<LocalUserData> {
  saveUiPreferencesToStorage(normalizeUiPreferences(data.uiPreferences));
  if (isTauriEnv()) {
    try {
      return await invoke<LocalUserData>("save_local_data", { data });
    } catch {
      // fallback
    }
  }
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(redactSensitiveLocalData(data)));
  } catch {
    // ignore
  }
  return data;
}

export async function apiExportBackup(data: LocalUserData): Promise<string> {
  if (isTauriEnv()) return await invoke<string>("export_local_backup");
  return JSON.stringify(redactSensitiveLocalData(data), null, 2);
}

export async function apiImportBackup(rawJson: string): Promise<LocalUserData> {
  if (isTauriEnv()) return await invoke<LocalUserData>("import_local_backup", { rawJson });
  return apiSaveLocalData(JSON.parse(rawJson) as LocalUserData);
}

// ==================== 登录与用户 ====================

export async function apiGetNavUser(mockMode: boolean): Promise<UserNavInfo> {
  if (shouldUseMockMode(mockMode)) {
    const logged = window.localStorage.getItem("bilipure_mock_login") === "1";
    if (!logged) return { isLogin: false };
    return {
      isLogin: true,
      mid: 8801,
      uname: "纯净版体验官",
      money: 256,
      level: 6,
      following: 42,
      follower: 128,
      dynamicCount: 18,
    };
  }
  const res = await invoke<any>("get_nav_user");
  if (!res?.isLogin) return { isLogin: false };
  return {
    isLogin: true,
    mid: res.nav?.mid,
    uname: res.nav?.uname,
    face: res.nav?.face,
    money: res.nav?.money,
    level: res.nav?.level_info?.current_level,
    following: res.stat?.following,
    follower: res.stat?.follower,
    dynamicCount: res.stat?.dynamic_count,
  };
}

export async function apiGenerateQrCode(mockMode: boolean): Promise<{ url: string; qrcode_key: string }> {
  if (shouldUseMockMode(mockMode)) {
    return { url: "https://passport.bilibili.com/h5-app/passport/login/scan?mock=1", qrcode_key: "mock_qr_key_001" };
  }
  const res = await invoke<any>("generate_qr_code");
  return res.data;
}

export async function apiPollQrCode(qrcodeKey: string, mockMode: boolean): Promise<{ code: number; message: string }> {
  if (shouldUseMockMode(mockMode)) {
    window.localStorage.setItem("bilipure_mock_login", "1");
    return { code: 0, message: "模拟扫码登录成功" };
  }
  const res = await invoke<any>("poll_qr_code", { qrcodeKey });
  return { code: res?.data?.code ?? -1, message: res?.data?.message ?? "" };
}

export async function apiLogout(mockMode: boolean): Promise<void> {
  if (shouldUseMockMode(mockMode)) {
    window.localStorage.removeItem("bilipure_mock_login");
    return;
  }
  await invoke("logout");
}

// ==================== 首页 / 排行 / 每周必看 / 入站必刷 ====================

export async function apiGetHomeFeed(freshIdx: number, rid: number, mockMode: boolean): Promise<VideoCardItem[]> {
  if (shouldUseMockMode(mockMode)) {
    const filteredMock =
      rid > 0
        ? MOCK_RAW_HOME_FEED.filter((item) => !item.is_ad && !item.ad_info && !item.cm_mark && item.goto === "av" && item.rid === rid)
        : [];
    const base = filteredMock.length > 0 ? filteredMock : MOCK_RAW_HOME_FEED;
    const { items, removedCount } = filterRawFeedItems(base);
    reportBlocked(removedCount);
    const shift = items.length > 0 ? (freshIdx - 1 + (filteredMock.length === 0 ? rid : 0)) % items.length : 0;
    return [...items.slice(shift), ...items.slice(0, shift)];
  }
  const res = await invoke<{ data: any[]; removedAdCount: number }>("get_home_feed", { freshIdx, rid, ps: 20 });
  const { items, removedCount } = filterRawFeedItems(res.data);
  reportBlocked((res.removedAdCount || 0) + removedCount);
  return items;
}

export async function apiGetPopularVideos(pn: number, mockMode: boolean): Promise<VideoCardItem[]> {
  if (shouldUseMockMode(mockMode)) {
    const { items, removedCount } = filterRawFeedItems(MOCK_RAW_HOME_FEED);
    reportBlocked(removedCount);
    return [...items].sort((a, b) => b.stat.view - a.stat.view);
  }
  const res = await invoke<{ data: any[]; removedAdCount: number }>("get_popular_videos", { pn, ps: 20 });
  const { items, removedCount } = filterRawFeedItems(res.data);
  reportBlocked((res.removedAdCount || 0) + removedCount);
  return items;
}

export async function apiGetRanking(rid: number, mockMode: boolean): Promise<VideoCardItem[]> {
  if (shouldUseMockMode(mockMode)) {
    return apiGetPopularVideos(1, true);
  }
  const res = await invoke<{ data: any[]; removedAdCount: number }>("get_ranking", { rid });
  const { items, removedCount } = filterRawFeedItems(res.data);
  reportBlocked((res.removedAdCount || 0) + removedCount);
  return items;
}

export async function apiGetWeeklySeries(mockMode: boolean): Promise<Array<{ number: number; name: string; subject: string }>> {
  if (shouldUseMockMode(mockMode)) {
    return [{ number: 299, name: "第299期", subject: "每周必看精选" }];
  }
  return await invoke<any[]>("get_weekly_series");
}

export async function apiGetWeeklyDetail(number: number, mockMode: boolean): Promise<{ subject: string; list: VideoCardItem[] }> {
  if (shouldUseMockMode(mockMode)) {
    const list = await apiGetPopularVideos(1, true);
    return { subject: "每周必看精选合集", list };
  }
  const res = await invoke<{ data: { config: any; list: any[] }; removedAdCount: number }>("get_weekly_detail", { number });
  const { items, removedCount } = filterRawFeedItems(res.data.list);
  reportBlocked((res.removedAdCount || 0) + removedCount);
  return { subject: res.data.config?.subject || "", list: items };
}

export async function apiGetPreciousVideos(mockMode: boolean): Promise<VideoCardItem[]> {
  if (shouldUseMockMode(mockMode)) {
    const { items } = filterRawFeedItems(MOCK_RAW_HOME_FEED);
    return items.slice(0, 10);
  }
  const res = await invoke<{ data: any[]; removedAdCount: number }>("get_precious_videos");
  const { items, removedCount } = filterRawFeedItems(res.data);
  reportBlocked((res.removedAdCount || 0) + removedCount);
  return items;
}

// ==================== 搜索 ====================

export async function apiGetHotSearch(mockMode: boolean): Promise<HotSearchItem[]> {
  if (shouldUseMockMode(mockMode)) {
    const { items, removedCount } = filterRawHotSearch(MOCK_RAW_HOT_SEARCH);
    reportBlocked(removedCount);
    return items;
  }
  const res = await invoke<{ data: any[]; removedAdCount: number }>("get_hot_search");
  const { items, removedCount } = filterRawHotSearch(res.data);
  reportBlocked((res.removedAdCount || 0) + removedCount);
  return items;
}

export async function apiGetSearchSuggest(term: string, mockMode: boolean): Promise<string[]> {
  if (!term.trim()) return [];
  if (shouldUseMockMode(mockMode)) {
    return MOCK_RAW_HOT_SEARCH.filter((x) => !x.is_commercial && x.keyword.toLowerCase().includes(term.toLowerCase())).map(
      (x) => x.keyword
    );
  }
  const tags = await invoke<any[]>("get_search_suggest", { term });
  return (tags || []).map((t) => t.value || t.name).filter(Boolean);
}

export async function apiSearchAdvanced(
  keyword: string,
  searchType: string,
  order: string,
  duration: number,
  tids: number,
  page: number,
  mockMode: boolean
): Promise<{ list: any[]; numResults: number }> {
  if (shouldUseMockMode(mockMode)) {
    const { items, removedCount } = filterRawFeedItems(MOCK_RAW_HOME_FEED);
    reportBlocked(removedCount);
    const kw = keyword.trim().toLowerCase();
    const filtered = kw
      ? items.filter(
          (v) => v.title.toLowerCase().includes(kw) || v.owner.name.toLowerCase().includes(kw) || v.bvid.toLowerCase() === kw
        )
      : items;
    if (order === "click") filtered.sort((a, b) => b.stat.view - a.stat.view);
    if (order === "pubdate") filtered.sort((a, b) => (b.pubdate || 0) - (a.pubdate || 0));
    if (order === "dm") filtered.sort((a, b) => b.stat.danmaku - a.stat.danmaku);
    return { list: filtered, numResults: filtered.length };
  }

  const res = await invoke<{ data: { list: any[]; numResults: number }; removedAdCount: number }>("search_advanced", {
    keyword,
    searchType,
    order,
    duration,
    tids,
    page,
  });
  if (searchType === "video") {
    const { items, removedCount } = filterRawFeedItems(res.data.list);
    reportBlocked((res.removedAdCount || 0) + removedCount);
    return { list: items, numResults: res.data.numResults || items.length };
  }
  return { list: res.data.list || [], numResults: res.data.numResults || 0 };
}

// ==================== 视频详情 / 播放流 / 字幕 / 雪碧图 / 弹幕 / 评论 ====================

export async function apiGetVideoDetail(id: string, mockMode: boolean): Promise<VideoDetailData> {
  let raw: any;
  if (shouldUseMockMode(mockMode)) {
    raw = getMockVideoDetail(id);
  } else {
    const res = await invoke<{ data: any; removedAdCount: number }>("get_video_detail", { id });
    reportBlocked(res.removedAdCount || 0);
    raw = res.data;
  }

  const view = raw.View || raw;
  const card = raw.Card?.card || {};
  const { items: relatedClean, removedCount } = filterRawFeedItems(raw.Related || []);
  reportBlocked(removedCount);

  return {
    bvid: view.bvid,
    aid: view.aid,
    cid: view.cid || view.pages?.[0]?.cid || 0,
    title: view.title,
    desc: view.desc || "",
    pic: view.pic || "",
    pubdate: view.pubdate || 0,
    duration: view.duration || 0,
    owner: {
      mid: view.owner?.mid || Number(card.mid || 0),
      name: view.owner?.name || card.name || "UP主",
      face: view.owner?.face || card.face || "",
      sign: card.sign || "",
      fans: raw.Card?.follower ?? card.fans ?? 0,
      following: Boolean(raw.Card?.following),
    },
    stat: {
      view: view.stat?.view || 0,
      danmaku: view.stat?.danmaku || 0,
      reply: view.stat?.reply || 0,
      favorite: view.stat?.favorite || 0,
      coin: view.stat?.coin || 0,
      share: view.stat?.share || 0,
      like: view.stat?.like || 0,
    },
    pages: (view.pages || []).map((p: any) => ({
      cid: p.cid,
      page: p.page,
      part: p.part || `P${p.page}`,
      duration: p.duration || view.duration || 0,
    })),
    ugcSeason: view.ugc_season
      ? {
          id: view.ugc_season.id,
          title: view.ugc_season.title,
          sections: (view.ugc_season.sections || []).map((sec: any) => ({
            id: sec.id,
            title: sec.title,
            episodes: (sec.episodes || []).map((ep: any) => ({
              bvid: ep.bvid,
              aid: ep.aid,
              cid: ep.cid,
              title: ep.title,
              duration: ep.arc?.duration || 0,
            })),
          })),
        }
      : undefined,
    tags: (raw.Tags || []).map((t: any) => t.tag_name).filter(Boolean),
    related: relatedClean,
    userRelation: raw.UserRelation,
  };
}

export async function apiGetPlayUrl(bvid: string, cid: number, qn: number, mockMode: boolean): Promise<PlayUrlData> {
  if (typeof window !== "undefined" && (window as any).__MOCK_PLAY_URL__) {
    return (window as any).__MOCK_PLAY_URL__ as PlayUrlData;
  }
  if (shouldUseMockMode(mockMode)) {
    return { ...MOCK_PLAY_URL, quality: qn || 80 };
  }
  return await invoke<PlayUrlData>("get_play_url", { bvid, cid, qn });
}

export async function apiGetPlayerV2(
  bvid: string,
  cid: number,
  mockMode: boolean
): Promise<{
  subtitles: SubtitleMeta[];
  chapters: ViewPointChapter[];
  lastPlayTimeSec: number;
  lastPlayCid: number;
}> {
  if (shouldUseMockMode(mockMode)) {
    return {
      subtitles: MOCK_SUBTITLES,
      chapters: MOCK_CHAPTERS,
      lastPlayTimeSec: 0,
      lastPlayCid: 0,
    };
  }
  try {
    const res = await invoke<any>("get_player_v2", { bvid, cid });
    const rawMs = Number(res?.last_play_time || 0);
    return {
      subtitles: res?.subtitle?.subtitles || [],
      chapters: res?.view_points || [],
      lastPlayTimeSec: rawMs > 0 ? Math.floor(rawMs / 1000) : 0,
      lastPlayCid: Number(res?.last_play_cid || 0),
    };
  } catch {
    return { subtitles: [], chapters: [], lastPlayTimeSec: 0, lastPlayCid: 0 };
  }
}

export async function apiGetVideoshot(bvid: string, cid: number, mockMode: boolean): Promise<VideoshotData | null> {
  if (shouldUseMockMode(mockMode)) {
    return MOCK_VIDEOSHOT;
  }
  try {
    const res = await invoke<VideoshotData>("get_videoshot", { bvid, cid });
    return res?.image?.length ? res : null;
  } catch {
    return null;
  }
}

export async function apiGetDanmakuSegment(cid: number, segmentIndex: number, mockMode: boolean): Promise<DanmakuItem[]> {
  if (shouldUseMockMode(mockMode)) {
    return segmentIndex <= 1 ? MOCK_DANMAKU : [];
  }
  return await invoke<DanmakuItem[]>("get_danmaku_segment", { cid, segmentIndex });
}

export async function apiSendDanmaku(
  bvid: string,
  cid: number,
  msg: string,
  progressMs: number,
  color: number,
  mode: number,
  mockMode: boolean
): Promise<void> {
  if (shouldUseMockMode(mockMode)) return;
  const res = await invoke<any>("send_danmaku", { bvid, cid, msg, progressMs, color, mode, fontsize: 25 });
  if (res?.code !== 0) throw new Error(res?.message || "发送弹幕失败");
}

export async function apiGetComments(
  oid: number,
  sort: number,
  nextCursor: number,
  mockMode: boolean,
  replyType = 1,
  paginationOffset?: string
): Promise<{
  replies: CommentReplyItem[];
  isEnd: boolean;
  nextCursor: number;
  nextOffset: string;
  allCount: number;
}> {
  const isLatest = sort === 0 || sort === 2;
  if (shouldUseMockMode(mockMode)) {
    const { items: topClean, removedCount: topRm } = filterRawComments(MOCK_RAW_TOP_COMMENTS, true);
    const { items, removedCount } = filterRawComments(MOCK_RAW_COMMENTS, false);
    reportBlocked(topRm + removedCount);
    const sorted = [...items];
    if (isLatest) {
      sorted.sort((a, b) => b.ctime - a.ctime);
      return {
        replies: sorted,
        isEnd: true,
        nextCursor: 0,
        nextOffset: "",
        allCount: sorted.length,
      };
    }
    sorted.sort((a, b) => b.like - a.like);
    const merged = [...topClean, ...sorted];
    return {
      replies: merged,
      isEnd: true,
      nextCursor: 0,
      nextOffset: "",
      allCount: merged.length,
    };
  }
  const res = await invoke<{ data: { replies: any[]; topReplies: any[]; cursor: any }; removedAdCount: number }>(
    "get_comments",
    {
      oid,
      replyType,
      sort,
      nextCursor,
      paginationOffset: paginationOffset || null,
    }
  );
  const { items: topClean, removedCount: r1 } = filterRawComments(res.data.topReplies, true);
  const { items: mainClean, removedCount: r2 } = filterRawComments(res.data.replies, false);
  reportBlocked((res.removedAdCount || 0) + r1 + r2);
  const cursorObj = res.data.cursor || {};
  const next = Number(cursorObj.next ?? 0);
  const nextOffset = String(cursorObj.pagination_reply?.next_offset ?? "");
  const rawAllCount = Number(cursorObj.all_count ?? 0);
  const allCount = Number.isFinite(rawAllCount) && rawAllCount > 0 ? rawAllCount : 0;
  const isFirstPage = nextCursor === 0 && !paginationOffset;
  const isEnd =
    cursorObj.is_end !== undefined && cursorObj.is_end !== null
      ? Boolean(cursorObj.is_end)
      : mainClean.length === 0;
  return {
    replies: isFirstPage && !isLatest ? [...topClean, ...mainClean] : mainClean,
    isEnd,
    nextCursor: next,
    nextOffset,
    allCount,
  };
}

export async function apiGetCommentReplies(
  oid: number,
  root: number,
  pn: number,
  mockMode: boolean,
  replyType = 1
): Promise<CommentReplyItem[]> {
  if (shouldUseMockMode(mockMode)) {
    const parent = MOCK_RAW_COMMENTS.find((c) => c.rpid === root);
    return parent?.replies || [];
  }
  const res = await invoke<any>("get_comment_replies", { oid, replyType, root, pn });
  return res?.replies || [];
}

export async function apiPostComment(
  oid: number,
  message: string,
  mockMode: boolean,
  replyType = 1,
  root?: number,
  parent?: number
): Promise<void> {
  if (shouldUseMockMode(mockMode)) return;
  const res = await invoke<any>("post_comment", { oid, replyType, message, root, parent });
  if (res?.code !== 0) throw new Error(res?.message || "评论发送失败");
}

export async function apiLikeComment(
  oid: number,
  rpid: number,
  like: boolean,
  mockMode: boolean,
  replyType = 1
): Promise<void> {
  if (shouldUseMockMode(mockMode)) return;
  const res = await invoke<any>("like_comment", { oid, replyType, rpid, like });
  if (res?.code !== 0) throw new Error(res?.message || "操作失败");
}

export class BiliRiskVerifyError extends Error {
  readonly riskVerify: GaiaRiskVerifyInfo;
  constructor(message: string, riskVerify: GaiaRiskVerifyInfo) {
    super(message);
    this.name = "BiliRiskVerifyError";
    this.riskVerify = riskVerify;
  }
}

export function isBiliRiskVerifyError(err: unknown): err is BiliRiskVerifyError {
  return (
    err instanceof BiliRiskVerifyError ||
    (typeof err === "object" &&
      err !== null &&
      "riskVerify" in err &&
      Boolean((err as { riskVerify?: GaiaRiskVerifyInfo }).riskVerify?.needRiskVerify))
  );
}

export function extractRiskVerifyFromResponse(res: any): GaiaRiskVerifyInfo | null {
  if (!res || res.code === 0) return null;
  if (res.riskVerify?.needRiskVerify) {
    return res.riskVerify as GaiaRiskVerifyInfo;
  }
  const code = typeof res.code === "number" ? res.code : Number(res.code ?? -1);
  const gaData = res?.data?.ga_data;
  const topVoucher = typeof res?.data?.v_voucher === "string" ? res.data.v_voucher.trim() : "";
  const ctxVoucher =
    typeof gaData?.decision_ctx?.v_voucher === "string"
      ? gaData.decision_ctx.v_voucher.trim()
      : "";
  const innerVoucher = typeof gaData?.v_voucher === "string" ? gaData.v_voucher.trim() : "";
  const vVoucher = ctxVoucher || innerVoucher || topVoucher || null;

  if ((code === -401 || code === -352) && (gaData || vVoucher)) {
    const decisions = Array.isArray(gaData?.decisions)
      ? gaData.decisions.filter((x: unknown): x is string => typeof x === "string" && x.trim().length > 0)
      : typeof gaData?.decision === "string" && gaData.decision.trim()
      ? [gaData.decision.trim()]
      : [];
    return {
      needRiskVerify: true,
      code,
      message: String(res.message || "触发 B 站安全验证"),
      riskLevel: typeof gaData?.risk_level === "number" ? gaData.risk_level : null,
      decisions,
      vVoucher,
      token: typeof gaData?.token === "string" ? gaData.token.trim() || null : null,
      gt: typeof gaData?.geetest?.gt === "string" ? gaData.geetest.gt.trim() || null : null,
      challenge:
        typeof gaData?.geetest?.challenge === "string"
          ? gaData.geetest.challenge.trim() || null
          : null,
      verifyType: typeof gaData?.type === "string" ? gaData.type.trim() || null : null,
    };
  }
  return null;
}

export function validateBiliVideoUrlClient(raw: string): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || trimmed.length > 512 || /[\r\n\0]/.test(trimmed)) {
    throw new Error("视频链接格式不合法");
  }
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "https:" || parsed.hostname !== "www.bilibili.com") {
    throw new Error("仅允许打开 https://www.bilibili.com 的视频链接");
  }
  if (parsed.username || parsed.password || parsed.port || parsed.hash) {
    throw new Error("视频链接不允许包含凭据、自定义端口或锚点");
  }
  const match = parsed.pathname.match(/^\/video\/(BV[0-9A-Za-z]{10})\/?$/);
  if (!match) {
    throw new Error("仅允许打开 B 站 BV 视频页面");
  }
  const keys = Array.from(parsed.searchParams.keys());
  if (keys.length > 1 || (keys.length === 1 && keys[0] !== "p")) {
    throw new Error("视频链接仅允许包含单一 p 分 P 参数");
  }
  if (keys.length === 1) {
    const p = parsed.searchParams.get("p") ?? "";
    if (!/^[1-9]\d*$/.test(p)) {
      throw new Error("视频分 P 参数格式不合法");
    }
  }
  return parsed.toString();
}

export async function apiLikeVideo(
  bvid: string,
  like: boolean,
  mockMode: boolean,
  aid?: number,
  gaiaVtoken?: string
): Promise<void> {
  if (shouldUseMockMode(mockMode)) return;
  const payload: Record<string, unknown> = { bvid, like };
  if (typeof aid === "number" && Number.isInteger(aid) && aid > 0) {
    payload.aid = aid;
  }
  if (gaiaVtoken && gaiaVtoken.trim()) {
    payload.gaiaVtoken = gaiaVtoken.trim();
  }
  const res = await invoke<any>("like_video", payload);
  if (res?.code !== 0) {
    const msg = `${res?.message || "点赞操作失败"} (code: ${res?.code ?? "unknown"})`;
    const risk = extractRiskVerifyFromResponse(res);
    if (risk) throw new BiliRiskVerifyError(msg, risk);
    throw new Error(msg);
  }
}

export async function apiCoinVideo(
  bvid: string,
  multiply: number,
  mockMode: boolean,
  selectLike?: boolean,
  aid?: number,
  gaiaVtoken?: string
): Promise<void> {
  if (shouldUseMockMode(mockMode)) return;
  const payload: Record<string, unknown> = { bvid, multiply };
  if (typeof selectLike === "boolean") {
    payload.selectLike = selectLike;
  }
  if (typeof aid === "number" && Number.isInteger(aid) && aid > 0) {
    payload.aid = aid;
  }
  if (gaiaVtoken && gaiaVtoken.trim()) {
    payload.gaiaVtoken = gaiaVtoken.trim();
  }
  const res = await invoke<any>("coin_video", payload);
  if (res?.code !== 0) {
    const gaFlag = res?.data?.ga_data ? " [ga_data]" : "";
    const msg = `${res?.message || "投币失败"} (code: ${res?.code ?? "unknown"})${gaFlag}`;
    const risk = extractRiskVerifyFromResponse(res);
    if (risk) throw new BiliRiskVerifyError(msg, risk);
    throw new Error(msg);
  }
}

export async function apiTripleAction(
  bvid: string,
  mockMode: boolean,
  aid?: number,
  gaiaVtoken?: string
): Promise<void> {
  if (shouldUseMockMode(mockMode)) return;
  const payload: Record<string, unknown> = { bvid };
  if (typeof aid === "number" && Number.isInteger(aid) && aid > 0) {
    payload.aid = aid;
  }
  if (gaiaVtoken && gaiaVtoken.trim()) {
    payload.gaiaVtoken = gaiaVtoken.trim();
  }
  const res = await invoke<any>("triple_action", payload);
  if (res?.code !== 0) {
    const gaFlag = res?.data?.ga_data ? " [ga_data]" : "";
    const msg = `${res?.message || "一键三连失败"} (code: ${res?.code ?? "unknown"})${gaFlag}`;
    const risk = extractRiskVerifyFromResponse(res);
    if (risk) throw new BiliRiskVerifyError(msg, risk);
    throw new Error(msg);
  }
}

export async function apiRegisterGaiaVgate(
  vVoucher: string | null | undefined,
  mockMode: boolean
): Promise<GaiaRegisterResult> {
  if (!isTauriEnv() || shouldUseMockMode(mockMode)) {
    return {
      verifyType: "geetest",
      token: "mock-gaia-token",
      gt: "0123456789abcdef0123456789abcdef",
      challenge: "fedcba9876543210fedcba9876543210",
      message: "mock",
    };
  }
  return await invoke<GaiaRegisterResult>("register_gaia_vgate", {
    vVoucher: vVoucher?.trim() || null,
  });
}

export async function apiValidateGaiaVgate(
  payload: { token: string; challenge: string; validate: string; seccode: string },
  mockMode: boolean
): Promise<GaiaValidateResult> {
  if (
    !payload.token.trim() ||
    !payload.challenge.trim() ||
    !payload.validate.trim() ||
    !payload.seccode.trim()
  ) {
    throw new Error("验证参数不完整，请重新完成人机验证");
  }
  if (!isTauriEnv() || shouldUseMockMode(mockMode)) {
    return {
      valid: true,
      gaiaVtoken: "mock-gaia-vtoken",
      message: "验证通过（演示模式）",
    };
  }
  return await invoke<GaiaValidateResult>("validate_gaia_vgate", payload);
}

export async function apiOpenBiliVideoUrl(url: string, mockMode: boolean): Promise<void> {
  const safeUrl = validateBiliVideoUrlClient(url);
  if (!isTauriEnv() || shouldUseMockMode(mockMode)) {
    return;
  }
  await invoke("open_bili_video_url", { url: safeUrl });
}

export async function apiFavVideoCloud(
  rid: number,
  addMediaIds: string,
  delMediaIds: string,
  mockMode: boolean
): Promise<void> {
  if (shouldUseMockMode(mockMode)) return;
  const res = await invoke<any>("fav_video", { rid, addMediaIds, delMediaIds });
  if (res?.code !== 0) throw new Error(res?.message || "云端收藏失败");
}

export async function apiModifyRelation(fid: number, follow: boolean, mockMode: boolean): Promise<void> {
  if (shouldUseMockMode(mockMode)) return;
  const res = await invoke<any>("modify_relation", { fid, follow });
  if (res?.code !== 0) throw new Error(res?.message || "关注操作失败");
}

export async function apiToggleWatchLater(bvid: string, add: boolean, mockMode: boolean): Promise<void> {
  if (shouldUseMockMode(mockMode)) {
    if (add) {
      if (!mockWatchLaterStore.some((x) => x.bvid === bvid)) {
        const raw = MOCK_RAW_HOME_FEED.find((v) => v.bvid === bvid);
        if (raw) {
          mockWatchLaterStore = [
            {
              bvid: raw.bvid,
              aid: raw.aid || 0,
              cid: raw.cid,
              title: raw.title,
              pic: raw.pic,
              duration: raw.duration || 0,
              pubdate: raw.pubdate,
              owner: raw.owner || { mid: 0, name: "UP主" },
              stat: raw.stat || { view: 0, danmaku: 0 },
              progress: 0,
            },
            ...mockWatchLaterStore,
          ];
        }
      }
    } else {
      mockWatchLaterStore = mockWatchLaterStore.filter((x) => x.bvid !== bvid);
    }
    return;
  }
  const res = await invoke<any>("toggle_watch_later", { bvid, add });
  if (res?.code !== 0) throw new Error(res?.message || "稍后再看操作失败");
}

export async function apiRemoveWatchLater(
  aid: number,
  mockMode: boolean,
  bvidFallback?: string
): Promise<void> {
  if (shouldUseMockMode(mockMode)) {
    mockWatchLaterStore = mockWatchLaterStore.filter((x) => {
      if (aid > 0 && x.aid === aid) return false;
      if (bvidFallback && x.bvid === bvidFallback) return false;
      return true;
    });
    return;
  }
  if (aid > 0) {
    const res = await invoke<any>("remove_watch_later", { aid });
    if (res?.code !== undefined && res.code !== 0) {
      throw new Error(res?.message || "移出稍后再看失败");
    }
    return;
  }
  if (bvidFallback) {
    await apiToggleWatchLater(bvidFallback, false, mockMode);
    return;
  }
  throw new Error("缺少视频 aid，无法移出稍后再看");
}

export async function apiClearWatchedWatchLater(mockMode: boolean): Promise<void> {
  if (shouldUseMockMode(mockMode)) {
    mockWatchLaterStore = mockWatchLaterStore.filter((x) => !isWatchLaterItemWatched(x));
    return;
  }
  const res = await invoke<any>("clear_watched_watch_later");
  if (res?.code !== undefined && res.code !== 0) {
    throw new Error(res?.message || "清除已观看失败");
  }
}

export async function apiClearAllWatchLater(mockMode: boolean): Promise<void> {
  if (shouldUseMockMode(mockMode)) {
    mockWatchLaterStore = [];
    return;
  }
  const res = await invoke<any>("clear_all_watch_later");
  if (res?.code !== undefined && res.code !== 0) {
    throw new Error(res?.message || "清空稍后再看失败");
  }
}

// ==================== 动态 / 个人中心 / 消息 ====================

export async function apiGetDynamicPortal(mockMode: boolean): Promise<{ needLogin: boolean; upList: any[] }> {
  if (shouldUseMockMode(mockMode)) {
    return {
      needLogin: false,
      upList: [
        { mid: 8801, uname: "示例创作者", face: MOCK_RAW_HOME_FEED[0].owner.face },
        { mid: 8802, uname: "硬核科学社", face: MOCK_RAW_HOME_FEED[2].owner.face },
      ],
    };
  }
  return await invoke<any>("get_dynamic_portal");
}

export async function apiGetDynamicFeed(
  mockMode: boolean,
  offset?: string,
  typeFilter = "all",
  hostMid?: number
): Promise<{ needLogin: boolean; items: DynamicItem[]; offset: string; hasMore: boolean }> {
  if (shouldUseMockMode(mockMode)) {
    const { items, removedCount } = filterRawDynamicItems(MOCK_DYNAMIC_ITEMS);
    reportBlocked(removedCount);
    const byType =
      typeFilter === "video"
        ? items.filter(
            (d) =>
              d.type === "DYNAMIC_TYPE_AV" ||
              d.type === "DYNAMIC_TYPE_PGC" ||
              d.type === "DYNAMIC_TYPE_PGC_UNION" ||
              Boolean(d.modules.module_dynamic.major?.archive) ||
              Boolean(d.modules.module_dynamic.major?.pgc) ||
              Boolean(d.modules.module_dynamic.major?.ugc_season)
          )
        : items;
    const byUp = hostMid ? byType.filter((d) => d.modules.module_author.mid === hostMid) : byType;
    return { needLogin: false, items: byUp, offset: "", hasMore: false };
  }
  const res = await invoke<{ data: any; removedAdCount: number }>("get_dynamic_feed", {
    offset: offset || null,
    typeFilter,
    hostMid: hostMid || null,
  });
  const { items, removedCount } = filterRawDynamicItems(res.data?.items || []);
  reportBlocked((res.removedAdCount || 0) + removedCount);
  return {
    needLogin: Boolean(res.data?.needLogin),
    items,
    offset: res.data?.offset || "",
    hasMore: Boolean(res.data?.hasMore),
  };
}

export async function apiGetWatchHistory(
  mockMode: boolean,
  keyword?: string,
  cursor?: HistoryCursor | null
): Promise<{
  needLogin: boolean;
  items: VideoCardItem[];
  nextCursor: HistoryCursor | null;
  hasMore: boolean;
}> {
  if (shouldUseMockMode(mockMode)) {
    const { items } = filterRawFeedItems(MOCK_RAW_HOME_FEED.slice(0, 6));
    const withProgress = items.map((item, idx) => ({
      ...item,
      historyKid: `archive_${item.aid || idx + 1}`,
      progressText: idx === 0 ? "看到 03:45" : idx === 1 ? "已看完" : "看到 01:12",
    }));
    const filtered = keyword
      ? withProgress.filter((i) => i.title.toLowerCase().includes(keyword.toLowerCase()))
      : withProgress;
    return { needLogin: false, items: filtered, nextCursor: null, hasMore: false };
  }
  const res = await invoke<any>("get_watch_history", {
    keyword: keyword || null,
    max: cursor?.max || null,
    viewAt: cursor?.viewAt || null,
    business: cursor?.business || null,
  });
  if (res?.needLogin) return { needLogin: true, items: [], nextCursor: null, hasMore: false };
  const mapped: VideoCardItem[] = (res?.list || [])
    .filter((i: any) => i?.history?.bvid || i?.history?.epid || i?.history?.oid)
    .map((i: any) => {
      const biz = String(i.history?.business || "archive");
      const isPgc = biz === "pgc";
      const prog = Number(i.progress ?? 0);
      const progressText =
        prog === -1
          ? "已看完"
          : prog > 0
          ? i.show_title
            ? `${i.show_title} · ${formatDuration(prog)}`
            : `看到 ${formatDuration(prog)}`
          : i.show_title || undefined;
      return {
        bvid: i.history?.bvid || (isPgc ? `ep${i.history?.epid || i.history?.cid || i.history?.oid}` : `av${i.history?.oid}`),
        aid: i.history?.oid,
        cid: i.history?.cid,
        title: i.title || i.long_title || "未命名视频",
        pic: i.cover || (Array.isArray(i.covers) ? i.covers[0] : "") || "",
        duration: i.duration || 0,
        pubdate: i.view_at,
        historyKid: i.kid || `${biz}_${i.history?.oid}`,
        owner: {
          mid: i.author_mid || 0,
          name: i.author_name || (isPgc ? "番剧影视" : "UP主"),
          face: i.author_face,
        },
        stat: { view: 0, danmaku: 0 },
        hideStats: true,
        progressText,
        seasonId: isPgc ? Number(i.history?.oid || 0) : undefined,
        epId: isPgc ? Number(i.history?.epid || 0) : undefined,
        isPgc,
      };
    });
  const c = res?.cursor;
  const nextCursor: HistoryCursor | null =
    c && Number(c.max) > 0
      ? {
          max: Number(c.max),
          viewAt: Number(c.view_at || 0),
          business: String(c.business || ""),
        }
      : null;
  return {
    needLogin: false,
    items: mapped,
    nextCursor,
    hasMore: Boolean(res?.hasMore && nextCursor),
  };
}

export async function apiDeleteWatchHistory(kid: string, mockMode: boolean): Promise<void> {
  if (shouldUseMockMode(mockMode)) return;
  await invoke("delete_watch_history", { kid });
}

export async function apiReportPlayProgress(
  aid: number,
  cid: number,
  progressSecs: number,
  mockMode: boolean,
  epid?: number,
  sid?: number
): Promise<void> {
  if (shouldUseMockMode(mockMode)) return;
  await invoke("report_play_progress", {
    aid: aid || 0,
    cid: cid || 0,
    progressSecs: Math.max(0, Math.floor(progressSecs)),
    epid: epid && epid > 0 ? epid : null,
    sid: sid && sid > 0 ? sid : null,
  }).catch((err) => {
    console.debug("[api] report_play_progress 失败:", err);
  });
}

export async function apiGetWatchLater(mockMode: boolean): Promise<{ needLogin: boolean; items: VideoCardItem[] }> {
  if (shouldUseMockMode(mockMode)) {
    return { needLogin: false, items: mockWatchLaterStore.map((x) => ({ ...x })) };
  }
  const res = await invoke<any>("get_watch_later");
  if (res?.needLogin) return { needLogin: true, items: [] };
  const mapped: VideoCardItem[] = (res?.list || [])
    .filter((i: any) => i?.bvid)
    .map((i: any) => ({
      bvid: i.bvid,
      aid: Number(i.aid) || 0,
      cid: i.cid,
      title: i.title,
      pic: i.pic,
      duration: i.duration || 0,
      pubdate: i.pubdate,
      progress: typeof i.progress === "number" ? i.progress : undefined,
      owner: { mid: i.owner?.mid || 0, name: i.owner?.name || "UP主", face: i.owner?.face },
      stat: { view: i.stat?.view || 0, danmaku: i.stat?.danmaku || 0 },
    }));
  return { needLogin: false, items: mapped };
}

export async function apiGetFavFolders(
  upMid: number,
  mockMode: boolean
): Promise<{ needLogin: boolean; folders: FavFolderInfo[]; collected: FavFolderInfo[] }> {
  if (shouldUseMockMode(mockMode)) {
    return {
      needLogin: false,
      folders: [{ id: 1, title: "默认收藏夹 (Cloud Mock)", media_count: 4 }],
      collected: [],
    };
  }
  const res = await invoke<any>("get_fav_folders", { upMid });
  return {
    needLogin: Boolean(res?.needLogin),
    folders: res?.list || [],
    collected: res?.collected || [],
  };
}

export async function apiGetFavResources(mediaId: number, mockMode: boolean): Promise<VideoCardItem[]> {
  if (shouldUseMockMode(mockMode)) {
    const { items } = filterRawFeedItems(MOCK_RAW_HOME_FEED.slice(0, 4));
    return items;
  }
  const res = await invoke<any>("get_fav_resources", { mediaId, pn: 1 });
  return (res?.medias || [])
    .filter((m: any) => m?.bvid)
    .map((m: any) => ({
      bvid: m.bvid,
      aid: m.id,
      title: m.title,
      pic: m.cover,
      duration: m.duration || 0,
      pubdate: m.pubtime,
      owner: { mid: m.upper?.mid || 0, name: m.upper?.name || "UP主", face: m.upper?.face },
      stat: { view: m.cnt_info?.play || 0, danmaku: m.cnt_info?.danmaku || 0 },
    }));
}

export async function apiGetMessageUnread(mockMode: boolean): Promise<{ reply: number; at: number; like: number; sys_msg: number }> {
  if (shouldUseMockMode(mockMode)) {
    return { reply: 2, at: 1, like: 5, sys_msg: 0 };
  }
  try {
    const res = await invoke<any>("get_message_unread");
    return {
      reply: res?.reply || 0,
      at: res?.at || 0,
      like: res?.like || 0,
      sys_msg: res?.sys_msg || 0,
    };
  } catch {
    return { reply: 0, at: 0, like: 0, sys_msg: 0 };
  }
}

export async function apiGetMessageFeed(kind: string, mockMode: boolean): Promise<{ needLogin: boolean; items: any[] }> {
  if (shouldUseMockMode(mockMode)) {
    return {
      needLogin: false,
      items: [
        {
          id: 1,
          user: { nickname: "Rustacean小张", avatar: MOCK_RAW_HOME_FEED[0].owner.face },
          item: { title: "回复了你的评论：本地 HTTP Range 代理配合大小写 SegmentBase 解析直接跑通！", business: "视频" },
          reply_time: Math.floor(Date.now() / 1000) - 3600,
        },
      ],
    };
  }
  const res = await invoke<any>("get_message_feed", { kind });
  return {
    needLogin: Boolean(res?.needLogin),
    items: res?.data?.items || res?.data?.total?.items || res?.data?.system_notify_list || [],
  };
}

// ==================== 番剧 / UP 空间 / 下载 ====================

export async function apiGetPgcSeason(seasonId?: number, epId?: number, mockMode = false): Promise<any> {
  if (shouldUseMockMode(mockMode)) {
    return {
      season_id: seasonId || 40001,
      title: "孤独摇滚！（BiliPure 番剧播放演示）",
      cover: MOCK_RAW_HOME_FEED[3].pic,
      evaluate: "作为网络吉他手「吉他英雄」而小有名气的后藤一里，在加入纽带乐队后展开的青春音乐日常。",
      user_status: { follow: 0 },
      episodes: [
        { id: 700001, cid: 200001, bvid: "BV1Q5411W7Zk", title: "1", long_title: "翻滚吧孤独", duration: 180000 },
      ],
    };
  }
  return await invoke<any>("get_pgc_season", { seasonId: seasonId || null, epId: epId || null });
}

export async function apiGetPgcPlayUrl(epId: number, cid: number, qn: number, mockMode: boolean): Promise<PlayUrlData> {
  if (shouldUseMockMode(mockMode)) return { ...MOCK_PLAY_URL, quality: qn };
  return await invoke<PlayUrlData>("get_pgc_play_url", { epId, cid, qn });
}

export async function apiFollowPgcSeason(seasonId: number, follow: boolean, mockMode: boolean): Promise<void> {
  if (shouldUseMockMode(mockMode)) return;
  await invoke("follow_pgc_season", { seasonId, follow });
}

function mapRawPgcItem(raw: any): PgcCardItem {
  return {
    seasonId: Number(raw.season_id || 0),
    mediaId: raw.media_id ? Number(raw.media_id) : undefined,
    epId: raw.new_ep?.id ? Number(raw.new_ep.id) : undefined,
    title: String(raw.title || ""),
    cover: String(raw.cover || raw.new_ep?.cover || ""),
    badge: raw.badge || raw.badge_info?.text || undefined,
    indexShow: raw.index_show || raw.new_ep?.index_show || undefined,
    order: raw.order || undefined,
    score: raw.score ? String(raw.score) : undefined,
    progress: raw.progress ? String(raw.progress) : undefined,
  };
}

export async function apiGetPgcFollowList(
  vmid: number,
  followType: 1 | 2,
  mockMode: boolean,
  pn = 1
): Promise<{ needLogin: boolean; items: PgcCardItem[]; total: number }> {
  if (shouldUseMockMode(mockMode)) {
    const items = followType === 1 ? MOCK_PGC_FOLLOW_ANIME : MOCK_PGC_FOLLOW_CINEMA;
    return { needLogin: false, items, total: items.length };
  }
  const res = await invoke<any>("get_pgc_follow_list", {
    vmid: vmid || 0,
    followType,
    pn,
    ps: 20,
  });
  const list = Array.isArray(res?.list) ? res.list : [];
  return {
    needLogin: Boolean(res?.needLogin),
    items: list.map(mapRawPgcItem).filter((i: PgcCardItem) => i.seasonId > 0),
    total: Number(res?.total || list.length),
  };
}

export async function apiGetPgcIndex(
  seasonType: number,
  page: number,
  mockMode: boolean
): Promise<PgcCardItem[]> {
  if (shouldUseMockMode(mockMode)) {
    return MOCK_PGC_INDEX_MAP[seasonType] || MOCK_PGC_INDEX_MAP[1] || [];
  }
  const res = await invoke<{ data: any[]; removedAdCount: number }>("get_pgc_index", {
    seasonType,
    page,
    pageSize: 20,
  });
  reportBlocked(res.removedAdCount || 0);
  return (res.data || []).map(mapRawPgcItem).filter((i: PgcCardItem) => i.seasonId > 0);
}

export async function apiGetSpaceInfo(mid: number, mockMode: boolean): Promise<any> {
  if (shouldUseMockMode(mockMode)) {
    return {
      info: { mid, name: "示例创作者", face: MOCK_RAW_HOME_FEED[0].owner.face, sign: "专注于 Rust + Tauri 2 高性能桌面端研发", top_photo: MOCK_RAW_HOME_FEED[0].pic, is_followed: false },
      relation: { follower: 482900, following: 42 },
      upstat: { likes: 1920000, archive: { view: 12800000 } },
    };
  }
  return await invoke<any>("get_space_info", { mid });
}

export async function apiGetSpaceVideos(mid: number, order: string, pn: number, mockMode: boolean): Promise<VideoCardItem[]> {
  if (shouldUseMockMode(mockMode)) {
    const { items } = filterRawFeedItems(MOCK_RAW_HOME_FEED);
    return items.slice(0, 8);
  }
  const res = await invoke<any>("get_space_videos", { mid, order, pn, keyword: null });
  return (res?.list?.vlist || []).map((v: any) => ({
    bvid: v.bvid,
    aid: v.aid,
    title: v.title,
    pic: v.pic,
    duration: 0,
    pubdate: v.created,
    owner: { mid, name: v.author },
    stat: { view: v.play || 0, danmaku: v.video_review || 0 },
  }));
}

export interface RelationListResult {
  list: RelationUserItem[];
  total: number;
  hasMore: boolean;
}

function buildMockRelationUsers(prefix: string, total: number, pn: number, ps: number): RelationListResult {
  const start = (Math.max(1, pn) - 1) * ps;
  const count = Math.max(0, Math.min(ps, total - start));
  const list: RelationUserItem[] = Array.from({ length: count }).map((_, idx) => {
    const num = start + idx + 1;
    const sample = MOCK_RAW_HOME_FEED[idx % MOCK_RAW_HOME_FEED.length];
    return {
      mid: 100000 + num,
      uname: `${prefix} ${num}`,
      face: sample?.owner?.face || "",
      sign: idx % 2 === 0 ? "分享硬核技术与开源桌面端体验" : "每周更新高质量教程与工具评测",
      attribute: prefix === "关注 UP 主" ? 2 : 0,
      mtime: Math.floor(Date.now() / 1000) - num * 3600,
    };
  });
  return { list, total, hasMore: start + count < total };
}

export async function apiGetUserFollowings(
  vmid: number,
  pn = 1,
  ps = 20,
  mockMode = false
): Promise<RelationListResult> {
  if (shouldUseMockMode(mockMode)) {
    return buildMockRelationUsers("关注 UP 主", 28, pn, ps);
  }
  if (!isTauriEnv()) {
    return { list: [], total: 0, hasMore: false };
  }
  const res = await invoke<any>("get_user_followings", { vmid, pn, ps });
  const rawList: any[] = Array.isArray(res?.list) ? res.list : [];
  const list: RelationUserItem[] = rawList
    .filter((u) => Number(u?.mid) > 0)
    .map((u) => ({
      mid: Number(u.mid),
      uname: String(u.uname || u.name || `UID ${u.mid}`),
      face: String(u.face || ""),
      sign: typeof u.sign === "string" ? u.sign : "",
      attribute: typeof u.attribute === "number" ? u.attribute : undefined,
      mtime: typeof u.mtime === "number" ? u.mtime : undefined,
    }));
  const total = Number(res?.total ?? list.length);
  return {
    list,
    total,
    hasMore: Boolean(res?.hasMore ?? pn * ps < total),
  };
}

export async function apiGetUserFollowers(
  vmid: number,
  pn = 1,
  ps = 20,
  mockMode = false
): Promise<RelationListResult> {
  if (shouldUseMockMode(mockMode)) {
    return buildMockRelationUsers("粉丝用户", 16, pn, ps);
  }
  if (!isTauriEnv()) {
    return { list: [], total: 0, hasMore: false };
  }
  const res = await invoke<any>("get_user_followers", { vmid, pn, ps });
  const rawList: any[] = Array.isArray(res?.list) ? res.list : [];
  const list: RelationUserItem[] = rawList
    .filter((u) => Number(u?.mid) > 0)
    .map((u) => ({
      mid: Number(u.mid),
      uname: String(u.uname || u.name || `UID ${u.mid}`),
      face: String(u.face || ""),
      sign: typeof u.sign === "string" ? u.sign : "",
      attribute: typeof u.attribute === "number" ? u.attribute : undefined,
      mtime: typeof u.mtime === "number" ? u.mtime : undefined,
    }));
  const total = Number(res?.total ?? list.length);
  return {
    list,
    total,
    hasMore: Boolean(res?.hasMore ?? pn * ps < total),
  };
}

export async function apiGetSponsorSegmentsWithMeta(params: {
  bvid: string;
  cid?: number;
  categories: string[];
  enabled: boolean;
  mockMode: boolean;
  serverUrl?: string;
  allowNoCidFallback: boolean;
}): Promise<SponsorFetchResponse> {
  const { bvid, cid, categories, enabled, mockMode, serverUrl, allowNoCidFallback } = params;
  const endpoint = serverUrl?.trim() || "https://bsbsb.top";
  if (!enabled) {
    return {
      segments: [],
      status: "disabled",
      httpStatus: null,
      elapsedMs: 0,
      endpoint,
      detail: "社区库查询已在设置中关闭",
    };
  }
  if (shouldUseMockMode(mockMode)) {
    const allowed = new Set(categories.length > 0 ? categories : ["sponsor"]);
    const filtered = MOCK_SPONSOR_SEGMENTS.filter((s) => allowed.has(s.category));
    return {
      segments: filtered.map((s) => ({ ...s, source: "server" })),
      status: "mock",
      httpStatus: 200,
      elapsedMs: 0,
      endpoint: "mock://sponsorblock",
      detail: `Mock 模式返回 ${filtered.length} 个片段`,
    };
  }
  try {
    return await invoke<SponsorFetchResponse>("get_sponsor_segments_with_meta", {
      bvid,
      cid: cid && cid > 0 ? cid : null,
      categories,
      serverUrl: serverUrl?.trim() ? serverUrl.trim() : null,
      allowNoCidFallback,
    });
  } catch (err) {
    return {
      segments: [],
      status: "network_error",
      httpStatus: null,
      elapsedMs: 0,
      endpoint,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function apiGetSponsorSegments(
  bvid: string,
  categories: string[],
  enabled: boolean,
  mockMode: boolean,
  cid?: number,
  serverUrl?: string
): Promise<SponsorSegment[]> {
  const res = await apiGetSponsorSegmentsWithMeta({
    bvid,
    cid,
    categories,
    enabled,
    mockMode,
    serverUrl,
    allowNoCidFallback: false,
  });
  return res.segments;
}

export async function apiStartDownloadTask(params: {
  bvid: string;
  cid: number;
  page: number;
  title: string;
  partTitle: string;
  coverUrl: string;
  qn: number;
  qualityLabel: string;
  audioOnly?: boolean;
}): Promise<DownloadTaskRecord> {
  if (!isTauriEnv()) {
    throw new Error("离线下载管理仅在桌面端运行时可用");
  }
  return await invoke<DownloadTaskRecord>("start_download_task", params);
}

export async function apiOpenDownloadTaskDir(taskId: string): Promise<void> {
  if (!isTauriEnv()) return;
  await invoke("open_download_task_dir", { taskId });
}

export async function apiPauseDownloadTask(taskId: string): Promise<void> {
  if (isTauriEnv()) await invoke("pause_download_task", { taskId });
}

export async function apiResumeDownloadTask(taskId: string): Promise<DownloadTaskRecord | null> {
  if (!isTauriEnv()) return null;
  return await invoke<DownloadTaskRecord>("resume_download_task", { taskId });
}

export async function apiDeleteDownloadTask(taskId: string, deleteFiles = true): Promise<void> {
  if (isTauriEnv()) await invoke("delete_download_task", { taskId, deleteFiles });
}

export async function apiGetDownloadTasks(): Promise<DownloadTaskRecord[]> {
  if (!isTauriEnv()) return [];
  return await invoke<DownloadTaskRecord[]>("get_download_tasks");
}

export async function apiGetDownloadsDiskUsage(): Promise<DownloadsDiskUsageDto> {
  if (!isTauriEnv()) return { totalBytes: 0, completedCount: 0 };
  return await invoke<DownloadsDiskUsageDto>("get_downloads_disk_usage");
}

export async function apiOpenDownloadsRootDir(): Promise<void> {
  if (!isTauriEnv()) return;
  await invoke("open_downloads_root_dir");
}

export async function apiOpenAppDataDir(): Promise<void> {
  if (!isTauriEnv()) return;
  await invoke("open_app_data_dir");
}

export async function apiPauseAllDownloadTasks(): Promise<number> {
  if (!isTauriEnv()) return 0;
  return await invoke<number>("pause_all_download_tasks");
}

export async function apiResumeAllDownloadTasks(): Promise<DownloadTaskRecord[]> {
  if (!isTauriEnv()) return [];
  return await invoke<DownloadTaskRecord[]>("resume_all_download_tasks");
}

export async function apiClearCompletedDownloadTasks(deleteFiles: boolean): Promise<number> {
  if (!isTauriEnv()) return 0;
  return await invoke<number>("clear_completed_download_tasks", { deleteFiles });
}

// ==================== AI 摘要 / AI 投喂导出 / 字幕代理与翻译 ====================

export async function apiGetVideoAiConclusion(
  bvid: string,
  cid: number,
  upMid: number,
  mockMode: boolean
): Promise<AiConclusionResult> {
  if (shouldUseMockMode(mockMode)) {
    return MOCK_AI_CONCLUSION;
  }
  return await invoke<AiConclusionResult>("get_video_ai_conclusion", { bvid, cid, upMid });
}

export async function apiFetchSubtitleJson(
  url: string,
  proxyInfo: ProxyInfo | null,
  mockMode: boolean
): Promise<SubtitleCue[]> {
  if (!url) return [];
  if (url.startsWith("mock://")) {
    return MOCK_SUBTITLE_CUES_MAP[url] || MOCK_SUBTITLE_CUES_MAP["mock://sub-zh"] || [];
  }
  if (isTauriEnv() && !shouldUseMockMode(mockMode)) {
    try {
      return await invoke<SubtitleCue[]>("fetch_subtitle_json", { url });
    } catch {
      // fallback proxy fetch
    }
  }
  if (!proxyInfo) return [];
  const normalized = url.startsWith("//") ? `https:${url}` : url.replace(/^http:\/\//i, "https://");
  const resp = await fetch(
    `${proxyInfo.baseUrl}/subtitle?token=${encodeURIComponent(proxyInfo.token)}&url=${encodeURIComponent(normalized)}`
  );
  if (!resp.ok) return [];
  const data = await resp.json();
  return Array.isArray(data?.body) ? data.body : [];
}

export type ExportAiFeedPackPayload = AiFeedExportRequest;

function fmtSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export async function apiExportAiFeedPack(
  req: ExportAiFeedPackPayload,
  mockMode: boolean
): Promise<AiFeedExportResult> {
  if (!isTauriEnv() || shouldUseMockMode(mockMode)) {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const ts = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const folderName = `${req.bvid}_${req.mode}_${ts}`;
    const sep = req.inboxDir.includes("\\") ? "\\" : "/";
    const base = req.inboxDir.replace(/[\\/]+$/, "");
    const folderPath = `${base}${sep}${folderName}`;
    const contextMdPath = `${folderPath}${sep}context.md`;
    const hasFrame = Boolean(req.framePngBytes && req.framePngBytes.length > 0);
    const framePngPath = hasFrame ? `${folderPath}${sep}frame.png` : null;

    const lines = [
      `# BiliPure AI 投喂数据包 — ${req.title}`,
      `- 模式: ${req.mode}`,
      `- 视频: ${req.bvid} (av${req.aid}, cid=${req.cid}) · P${req.currentPage} ${fmtSec(req.currentTime)}`,
      hasFrame ? `- 截图: frame.png (${req.framePngBytes!.length} bytes)` : "",
      req.mode === "meme" ? `## 高能弹幕切片 (${req.danmakus.length} 条)` : "",
      ...((req.mode === "meme" ? req.danmakus : []).map((d) => `- [${fmtSec(d.time)}] ${d.content}`)),
      `## 字幕 (${req.subtitleLangLabel || "无"})`,
      ...(req.subtitles.length
        ? req.subtitles.map((c) => `- [${fmtSec(c.from)}] ${c.content}`)
        : ["（当前无可用字幕）"]),
      `## 高赞评论 (${req.comments.length} 条)`,
      ...req.comments.map((c, i) => `${i + 1}. **${c.uname}** (👍 ${c.like}): ${c.message}`),
    ].filter(Boolean);
    const markdown = lines.join("\n");

    const clipboardPrompt = buildClientStarterPrompt(
      req.targetClient,
      req.customClientName,
      folderPath,
      req.mode,
      hasFrame
    );

    const result: AiFeedExportResult = {
      folderPath,
      contextMdPath,
      framePngPath,
      clipboardPrompt,
    };
    if (typeof window !== "undefined") {
      (window as any).__LAST_AI_FEED_EXPORT__ = { ...result, markdown, req };
    }
    return result;
  }

  const sanitizedCustomName = sanitizeCustomClientName(req.customClientName);
  return await invoke<AiFeedExportResult>("export_ai_feed_pack", {
    req: {
      ...req,
      targetClient: normalizeAiTargetClient(req.targetClient),
      customClientName: sanitizedCustomName || undefined,
    },
  });
}

export async function apiOpenLocalDir(path: string): Promise<void> {
  if (!isTauriEnv()) return;
  await invoke("open_local_dir", { path });
}

const mockCompanionSummaryCache = new Map<string, AiCompanionSummarizeResponse>();

function hasFallbackContext(req: {
  desc?: string;
  chapters?: Array<{ from: number; to: number; content: string }>;
  danmakuHighlights?: Array<{ time: number; content: string }>;
  officialAiSummary?: string;
}): boolean {
  return Boolean(
    req.desc?.trim() ||
      (req.chapters && req.chapters.some((c) => c.content?.trim())) ||
      (req.danmakuHighlights && req.danmakuHighlights.some((d) => d.content?.trim())) ||
      req.officialAiSummary?.trim()
  );
}

export async function apiAiCompanionSummarize(
  req: AiCompanionSummarizeRequest,
  mockMode: boolean,
  hasConfig = true,
  companionEnabled = true
): Promise<AiCompanionSummarizeResponse> {
  if (!isTauriEnv() || shouldUseMockMode(mockMode)) {
    if (!companionEnabled) {
      throw new Error(
        "AI_COMPANION_DISABLED: 应用内 AI 伴读已关闭，请在右侧栏或「设置 → AI 接口配置」中开启"
      );
    }
    if (!hasConfig) {
      throw new Error(
        "NO_API_KEY: 未配置 AI 服务 API Key，请前往「设置 → AI 接口配置」完成配置"
      );
    }
    const hasCues = Boolean(req.cues && req.cues.length > 0);
    const hasFallback = hasFallbackContext(req);
    if (!hasCues && !hasFallback) {
      throw new Error("当前视频暂无可用字幕，且缺少简介/章节/弹幕等可分析上下文");
    }
    const sourceMode = hasCues ? "subtitle" : "metadata_fallback";
    const cacheKey = `${req.bvid}_${req.cid}_${sourceMode}`;
    if (!req.forceRefresh) {
      const cached = mockCompanionSummaryCache.get(cacheKey);
      if (cached) {
        return { ...cached, fromCache: true };
      }
    }
    const resp: AiCompanionSummarizeResponse = hasCues
      ? {
          bvid: req.bvid,
          cid: req.cid,
          summaryMarkdown: [
            `**核心结论**：基于当前视频《${req.title}》的 ${req.cues.length} 条字幕提炼（本地演示结果）。`,
            "**时间轴要点**：",
            ...req.cues.slice(0, 4).map((c) => {
              const snippet = c.content.replace(/\s+/g, " ").trim().slice(0, 40);
              return `- [${formatTxtTimestamp(c.from)}] ${snippet}`;
            }),
            "**关键干货**：请配置真实 BYOK API Key 以获取完整语义分析。",
          ].join("\n"),
          model: "mock-companion",
          fromCache: false,
          updatedAt: Math.floor(Date.now() / 1000),
          cueCount: req.cues.length,
          sourceMode: "subtitle",
        }
      : {
          bvid: req.bvid,
          cid: req.cid,
          summaryMarkdown: [
            "**当前为无软字幕概览模式**：基于简介 / 章节 / 高能弹幕（本地演示结果）。",
            ...(req.desc?.trim() ? [`**简介要点**：${req.desc.trim().slice(0, 80)}`] : []),
            ...(req.chapters?.slice(0, 3).map(
              (ch) => `- [${formatTxtTimestamp(ch.from)}] ${ch.content}`
            ) || []),
            ...(req.danmakuHighlights?.slice(0, 3).map(
              (dm) => `- [${formatTxtTimestamp(dm.time)}] 弹幕：${dm.content}`
            ) || []),
          ].join("\n"),
          model: "mock-companion",
          fromCache: false,
          updatedAt: Math.floor(Date.now() / 1000),
          cueCount: 0,
          sourceMode: "metadata_fallback",
        };
    mockCompanionSummaryCache.set(cacheKey, resp);
    return resp;
  }
  return await invoke<AiCompanionSummarizeResponse>("ai_companion_summarize", { req });
}

export async function apiAiCompanionAsk(
  req: AiCompanionAskRequest,
  mockMode: boolean,
  hasConfig = true,
  companionEnabled = true
): Promise<AiCompanionAskResponse> {
  if (!isTauriEnv() || shouldUseMockMode(mockMode)) {
    if (!companionEnabled) {
      throw new Error(
        "AI_COMPANION_DISABLED: 应用内 AI 伴读已关闭，请在右侧栏或「设置 → AI 接口配置」中开启"
      );
    }
    if (!hasConfig) {
      throw new Error(
        "NO_API_KEY: 未配置 AI 服务 API Key，请前往「设置 → AI 接口配置」完成配置"
      );
    }
    const q = (req.question ?? "").trim();
    if (!q) {
      throw new Error("请输入想追问的问题");
    }
    if (q.length > 500) {
      throw new Error("问题长度不能超过 500 个字符");
    }
    const hasCues = Boolean(req.cues && req.cues.length > 0);
    const hasFallback = hasFallbackContext(req);
    if (!hasCues && !hasFallback) {
      throw new Error("当前视频暂无可用字幕，且缺少简介/章节/弹幕等可分析上下文");
    }
    const qLower = q.toLowerCase();
    const historyUsed = Math.min(req.history.length, 12);
    if (hasCues) {
      const matched =
        req.cues.find((c) => c.content.toLowerCase().includes(qLower)) || req.cues[0];
      return {
        answer: `围绕你的问题「${q.slice(0, 30)}」，相关字幕位置在 [${formatTxtTimestamp(matched.from)}]：${matched.content.replace(/\s+/g, " ").trim()}。`,
        model: "mock-companion",
        historyUsed,
        sourceMode: "subtitle",
      };
    }
    const dmHit = req.danmakuHighlights?.[0];
    return {
      answer: dmHit
        ? `当前无软字幕，仅基于已有简介/章节/弹幕参考 [${formatTxtTimestamp(dmHit.time)}]：${dmHit.content}`
        : `当前无软字幕，仅基于简介参考：${(req.desc || req.officialAiSummary || "暂无更多细节").slice(0, 80)}`,
      model: "mock-companion",
      historyUsed,
      sourceMode: "metadata_fallback",
    };
  }
  return await invoke<AiCompanionAskResponse>("ai_companion_ask", { req });
}

export async function apiGetCachedTranslatedSubtitles(
  cid: number,
  mockMode: boolean
): Promise<SubtitleMeta[]> {
  if (!isTauriEnv() || shouldUseMockMode(mockMode)) return [];
  try {
    const tracks = await invoke<
      Array<{
        cid: number;
        srcLang: string;
        targetLang: string;
        lanDoc: string;
        cues: SubtitleCue[];
        completedBatches?: number;
        totalBatches?: number;
        isComplete?: boolean;
      }>
    >("get_cached_translated_subtitles", { cid });
    return (tracks || []).map((t, idx) => ({
      id: 90000 + idx,
      lan: `ai-trans-${t.targetLang}`,
      lan_doc: t.lanDoc,
      subtitle_url: `cached://${cid}/${t.srcLang}/${t.targetLang}`,
      isTranslated: true,
      sourceLang: t.srcLang,
      cues: t.cues,
      completedBatches: t.completedBatches,
      totalBatches: t.totalBatches,
      isComplete: t.isComplete ?? true,
    }));
  } catch {
    return [];
  }
}

export async function apiTranslateSubtitleTrack(
  params: {
    cid: number;
    srcLang: string;
    targetLang: "zh" | "en" | "ja";
    cues: SubtitleCue[];
    currentTime?: number;
    baseUrl?: string;
    apiKey?: string;
    model?: string;
  },
  mockMode: boolean
): Promise<SubtitleMeta> {
  if (!isTauriEnv() || shouldUseMockMode(mockMode)) {
    const labelMap = { zh: "中文 (AI 翻译)", en: "English (AI 翻译)", ja: "日本語 (AI 翻译)" };
    const prefixMap = { zh: "[AI中译] ", en: "[AI EN] ", ja: "[AI日訳] " };
    const batchSize = 25;
    const batches: SubtitleCue[][] = [];
    for (let i = 0; i < params.cues.length; i += batchSize) {
      batches.push(params.cues.slice(i, i + batchSize));
    }
    const totalBatches = Math.max(1, batches.length);
    const playSec = params.currentTime ?? 0;
    const anchorCueIdx = params.cues.findIndex((c) => c.to >= playSec);
    const anchorBatch =
      anchorCueIdx >= 0
        ? Math.min(totalBatches - 1, Math.floor(anchorCueIdx / batchSize))
        : totalBatches - 1;

    const order: number[] = [anchorBatch];
    let fwd = anchorBatch + 1;
    let bwd = anchorBatch - 1;
    while (order.length < totalBatches) {
      if (fwd < totalBatches) order.push(fwd++);
      if (bwd >= 0) order.push(bwd--);
      if (fwd < totalBatches && order.length < totalBatches) order.push(fwd++);
    }

    const doneMap = new Map<number, SubtitleCue[]>();
    const translateMockBatch = (bIdx: number) =>
      (batches[bIdx] || []).map((c) => ({
        ...c,
        content: `${prefixMap[params.targetLang]}${c.content}`,
      }));

    doneMap.set(order[0], translateMockBatch(order[0]));
    const mergeDone = () =>
      Array.from(doneMap.keys())
        .sort((a, b) => a - b)
        .flatMap((idx) => doneMap.get(idx) || []);

    const remaining = order.slice(1);
    if (remaining.length > 0 && typeof window !== "undefined") {
      remaining.forEach((bIdx, step) => {
        setTimeout(() => {
          doneMap.set(bIdx, translateMockBatch(bIdx));
          const isComplete = doneMap.size >= totalBatches;
          const detail: SubtitleTranslationProgress = {
            cid: params.cid,
            srcLang: params.srcLang,
            targetLang: params.targetLang,
            lanDoc: labelMap[params.targetLang],
            cues: mergeDone(),
            completedBatches: doneMap.size,
            totalBatches,
            isComplete,
            failedBatches: 0,
            error: null,
          };
          window.dispatchEvent(
            new CustomEvent("bilipure:subtitle-translation-progress", { detail })
          );
        }, (step + 1) * 180);
      });
    }

    return {
      id: 95000 + (Date.now() % 1000),
      lan: `ai-trans-${params.targetLang}`,
      lan_doc: labelMap[params.targetLang],
      subtitle_url: `cached://${params.cid}/${params.srcLang}/${params.targetLang}`,
      isTranslated: true,
      sourceLang: params.srcLang,
      cues: mergeDone(),
      completedBatches: 1,
      totalBatches,
      isComplete: remaining.length === 0,
    };
  }
  const res = await invoke<{
    cid: number;
    srcLang: string;
    targetLang: string;
    lanDoc: string;
    cues: SubtitleCue[];
    completedBatches?: number;
    totalBatches?: number;
    isComplete?: boolean;
  }>("translate_subtitle_track", {
    cid: params.cid,
    srcLang: params.srcLang,
    targetLang: params.targetLang,
    cues: params.cues,
    currentTime: params.currentTime ?? 0,
    baseUrl: params.baseUrl || null,
    apiKey: params.apiKey || null,
    model: params.model || null,
  });
  return {
    id: 95000 + (res.targetLang.charCodeAt(0) || 1),
    lan: `ai-trans-${res.targetLang}`,
    lan_doc: res.lanDoc,
    subtitle_url: `cached://${res.cid}/${res.srcLang}/${res.targetLang}`,
    isTranslated: true,
    sourceLang: res.srcLang,
    cues: res.cues,
    completedBatches: res.completedBatches,
    totalBatches: res.totalBatches,
    isComplete: res.isComplete ?? true,
  };
}

export async function apiListenSubtitleTranslationProgress(
  handler: (evt: SubtitleTranslationProgress) => void
): Promise<() => void> {
  if (!isTauriEnv()) {
    const onBrowserEvt = (e: Event) => {
      const detail = (e as CustomEvent<SubtitleTranslationProgress>).detail;
      if (detail) handler(detail);
    };
    window.addEventListener("bilipure:subtitle-translation-progress", onBrowserEvt);
    return () => {
      window.removeEventListener("bilipure:subtitle-translation-progress", onBrowserEvt);
    };
  }
  const unlisten = await listen<SubtitleTranslationProgress>(
    "subtitle-translation-progress",
    (event) => {
      handler(event.payload);
    }
  );
  return () => {
    unlisten();
  };
}

export function normalizeContentFilter(raw?: Partial<ContentFilterConfig> | null): ContentFilterConfig {
  const titleRules = Array.isArray(raw?.titleRules)
    ? Array.from(new Set(raw!.titleRules.map((s) => String(s).trim()).filter(Boolean)))
    : [];
  return {
    enabled: raw?.enabled ?? true,
    titleRules,
    minDurationSec:
      typeof raw?.minDurationSec === "number" && Number.isFinite(raw.minDurationSec)
        ? Math.max(0, Math.floor(raw.minDurationSec))
        : 0,
    maxDurationSec:
      typeof raw?.maxDurationSec === "number" && Number.isFinite(raw.maxDurationSec)
        ? Math.max(0, Math.floor(raw.maxDurationSec))
        : 0,
    showFilteredNotice: raw?.showFilteredNotice ?? true,
  };
}

export async function apiTestTranslateApiConnection(
  baseUrl: string,
  apiKey: string,
  model: string,
  mockMode: boolean
): Promise<string> {
  if (!isTauriEnv() || shouldUseMockMode(mockMode)) {
    if (!apiKey.trim()) throw new Error("请先填写 API Key");
    return "模拟连接测试成功：OpenAI 兼容接口可用";
  }
  return await invoke<string>("test_translate_api_connection", { baseUrl, apiKey, model });
}

const mockWhisperCache = new Map<string, WhisperTranscriptResult>();

export async function apiGetCachedWhisperTranscript(
  bvid: string,
  cid: number,
  mockMode: boolean
): Promise<WhisperTranscriptResult | null> {
  if (!bvid || !cid) return null;
  if (!isTauriEnv() || shouldUseMockMode(mockMode)) {
    const cached = mockWhisperCache.get(`${bvid}_${cid}`);
    return cached ? { ...cached, fromCache: true } : null;
  }
  try {
    return await invoke<WhisperTranscriptResult | null>("get_cached_whisper_transcript", {
      bvid,
      cid,
    });
  } catch {
    return null;
  }
}

export async function apiTranscribeVideoAudio(
  bvid: string,
  cid: number,
  forceRefresh: boolean,
  mockMode: boolean,
  configured?: boolean
): Promise<WhisperTranscriptResult> {
  if (!isTauriEnv() || shouldUseMockMode(mockMode)) {
    if (configured === false) {
      throw new Error("WHISPER_NO_API_KEY: 尚未配置语音转写 API Key，请先在「设置 → AI 接口配置」中填写");
    }
    const key = `${bvid}_${cid}`;
    if (!forceRefresh) {
      const existing = mockWhisperCache.get(key);
      if (existing) {
        const hit = { ...existing, fromCache: true };
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent<WhisperTranscribeProgressEvent>("bilipure:whisper-transcribe-progress", {
              detail: {
                bvid,
                cid,
                stage: "done",
                progress: 100,
                message: `已加载本地转写缓存（${hit.cues.length} 条）`,
              },
            })
          );
        }
        return hit;
      }
    }
    const emitMock = (evt: WhisperTranscribeProgressEvent) => {
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent<WhisperTranscribeProgressEvent>("bilipure:whisper-transcribe-progress", {
            detail: evt,
          })
        );
      }
    };
    emitMock({ bvid, cid, stage: "downloading", progress: 20, message: "正在下载音频流（演示）..." });
    emitMock({ bvid, cid, stage: "compressing", progress: 45, message: "正在压缩音频（演示）..." });
    emitMock({
      bvid,
      cid,
      stage: "transcribing",
      progress: 75,
      message: "正在调用 Whisper API 识别语音（演示）...",
      chunkIndex: 1,
      totalChunks: 1,
    });
    const result: WhisperTranscriptResult = {
      bvid,
      cid,
      model: "whisper-1",
      language: "zh",
      cues: [
        { from: 0.0, to: 3.2, content: "欢迎观看本视频，这是离线演示模式生成的语音转写文稿。" },
        { from: 3.5, to: 7.4, content: "转写结果会自动注入播放器字幕层、文稿面板与 AI 伴读。" },
        { from: 7.8, to: 12.0, content: "配置真实 API Key 后，即可对任意无软字幕视频按需转写。" },
      ],
      updatedAt: Math.floor(Date.now() / 1000),
      fromCache: false,
    };
    mockWhisperCache.set(key, result);
    emitMock({
      bvid,
      cid,
      stage: "done",
      progress: 100,
      message: `转写完成，共生成 ${result.cues.length} 条字幕`,
      chunkIndex: 1,
      totalChunks: 1,
    });
    return result;
  }
  return await invoke<WhisperTranscriptResult>("transcribe_video_audio", {
    bvid,
    cid,
    forceRefresh,
  });
}

export async function apiListenWhisperProgress(
  handler: (evt: WhisperTranscribeProgressEvent) => void
): Promise<() => void> {
  if (!isTauriEnv()) {
    const onBrowserEvt = (e: Event) => {
      const detail = (e as CustomEvent<WhisperTranscribeProgressEvent>).detail;
      if (detail) handler(detail);
    };
    window.addEventListener("bilipure:whisper-transcribe-progress", onBrowserEvt);
    return () => {
      window.removeEventListener("bilipure:whisper-transcribe-progress", onBrowserEvt);
    };
  }
  const unlisten = await listen<WhisperTranscribeProgressEvent>(
    "whisper-transcribe-progress",
    (event) => {
      handler(event.payload);
    }
  );
  return () => {
    unlisten();
  };
}

export async function apiGetCacheStats(): Promise<CacheStatsDto> {
  if (!isTauriEnv()) {
    return {
      videoDetailEntries: 0,
      danmakuSegEntries: 0,
      bsbEntries: 0,
      bsbDiskBytes: 0,
      totalHits: 0,
      totalMisses: 0,
      totalEvictions: 0,
      hitRate: 0,
      rateLimited: false,
      rateLimitCooldownMs: 0,
      consecutiveRateLimits: 0,
    };
  }
  return await invoke<CacheStatsDto>("get_cache_stats");
}

export async function apiClearBackendCache(): Promise<CacheStatsDto> {
  if (!isTauriEnv()) {
    return apiGetCacheStats();
  }
  return await invoke<CacheStatsDto>("clear_backend_cache");
}

export async function apiDetectAiSponsorSegments(
  req: AiSponsorSegmentRequest,
  mockMode: boolean
): Promise<AiSponsorDetectResponse> {
  if (!isTauriEnv() || shouldUseMockMode(mockMode)) {
    return {
      segments: [],
      status: mockMode ? "mock" : "disabled",
      model: "",
      fromCache: false,
      elapsedMs: 0,
      detail: mockMode ? "Mock 模式跳过 AI 识广请求" : "非桌面端环境不可调用 AI 识广",
    };
  }
  return await invoke<AiSponsorDetectResponse>("detect_ai_sponsor_segments", { req });
}

export interface FfmpegStatus {
  available: boolean;
  version: string | null;
}

export interface DiagnosticEntry {
  timestampSecs: number;
  scope: string;
  message: string;
}

export interface DiagnosticReport {
  appVersion: string;
  generatedAtSecs: number;
  os: string;
  arch: string;
  ffmpeg: FfmpegStatus;
  cacheStats: CacheStatsDto;
  settingsSummary: string;
  recentErrors: DiagnosticEntry[];
  reportText: string;
}

export async function apiGetFfmpegStatus(): Promise<FfmpegStatus> {
  if (!isTauriEnv()) {
    return { available: false, version: null };
  }
  try {
    return await invoke<FfmpegStatus>("get_ffmpeg_status");
  } catch {
    return { available: false, version: null };
  }
}

export async function apiGetDiagnosticReport(): Promise<DiagnosticReport | null> {
  if (!isTauriEnv()) {
    return null;
  }
  try {
    return await invoke<DiagnosticReport>("get_diagnostic_report");
  } catch {
    return null;
  }
}

export async function apiOpenFeedbackUrl(url: string): Promise<void> {
  if (!isTauriEnv()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  await invoke("open_feedback_url", { url });
}

export interface GlobalHotkeySyncResult {
  enabled: boolean;
  registeredCount: number;
  failedKeys: string[];
}

export async function apiSyncDesktopPlayerHotkeys(
  enabled: boolean,
  bindings: Record<string, string>
): Promise<GlobalHotkeySyncResult> {
  if (!isTauriEnv()) {
    return { enabled, registeredCount: 0, failedKeys: [] };
  }
  try {
    return await invoke<GlobalHotkeySyncResult>("sync_desktop_player_hotkeys", {
      enabled,
      bindings,
    });
  } catch {
    return { enabled, registeredCount: 0, failedKeys: [] };
  }
}

export async function apiListenGlobalPlayerHotkey(
  handler: (actionId: string) => void
): Promise<() => void> {
  if (!isTauriEnv()) {
    return () => {};
  }
  try {
    const unlisten = await listen<string>("global-player-hotkey", (event) => {
      if (event.payload) handler(event.payload);
    });
    return () => {
      unlisten();
    };
  } catch {
    return () => {};
  }
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseName: string;
  releaseNotes: string;
  publishedAt: string;
  releaseUrl: string;
  assetName?: string | null;
  assetSize?: number | null;
  downloadUrl?: string | null;
}

export interface UpdateProgressEvent {
  stage: "downloading" | "verifying" | "applying" | "done" | "error";
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  message: string;
}

export async function apiCheckGithubUpdate(): Promise<UpdateCheckResult> {
  if (!isTauriEnv()) {
    const appVer = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.5.0";
    return {
      currentVersion: appVer,
      latestVersion: appVer,
      hasUpdate: false,
      releaseName: `BiliPure PC v${appVer}`,
      releaseNotes: "当前为浏览器预览模式，请在桌面端使用手动检查更新与一键热更新。",
      publishedAt: new Date().toISOString(),
      releaseUrl: GITHUB_RELEASES_URL,
      assetName: null,
      assetSize: null,
      downloadUrl: null,
    };
  }
  return await invoke<UpdateCheckResult>("check_github_update");
}

export async function apiDownloadAndApplyUpdate(
  downloadUrl: string,
  assetName: string
): Promise<string> {
  if (!isTauriEnv()) {
    throw new Error("请在 Windows 桌面端使用一键热更新");
  }
  return await invoke<string>("download_and_apply_update", { downloadUrl, assetName });
}

export async function apiOpenReleaseUrl(url: string): Promise<void> {
  if (!isTauriEnv()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  await invoke("open_release_url", { url });
}

export async function apiExitAppForUpdate(): Promise<void> {
  if (!isTauriEnv()) return;
  await invoke("exit_app_for_update");
}

export async function apiResolveB23ShortUrl(
  url: string,
  mockMode?: boolean
): Promise<string> {
  const trimmed = url.trim();
  if (!trimmed) {
    throw new Error("短链地址不能为空");
  }
  if (!isTauriEnv() || shouldUseMockMode(mockMode)) {
    const parsed = new URL(trimmed.replace(/^http:\/\//i, "https://"));
    if (parsed.hostname.toLowerCase() !== "b23.tv") {
      throw new Error("仅允许解析 b23.tv 官方短链");
    }
    const bvMatch = trimmed.match(/BV1[0-9A-Za-z]{9}/i);
    if (bvMatch) {
      return `https://www.bilibili.com/video/BV${bvMatch[0].slice(2)}`;
    }
    return "https://www.bilibili.com/video/BV1GJ411x7h7";
  }
  return await invoke<string>("resolve_b23_short_url", { url: trimmed });
}

export async function apiListenUpdateProgress(
  handler: (evt: UpdateProgressEvent) => void
): Promise<() => void> {
  if (!isTauriEnv()) return () => {};
  try {
    const unlisten = await listen<UpdateProgressEvent>("app-update-progress", (event) => {
      if (event.payload) handler(event.payload);
    });
    return () => {
      unlisten();
    };
  } catch {
    return () => {};
  }
}

// ==================== 纯净直播间 API（Mock + Tauri） ====================

export async function apiGetLiveFollowing(
  page = 1,
  pageSize = 30,
  mockMode?: boolean
): Promise<import("../types/bilibili").LiveFollowingResponse> {
  if (shouldUseMockMode(mockMode)) {
    return {
      needLogin: false,
      total: 1,
      liveCount: 2,
      list: [
        {
          roomId: 223344,
          uid: 10001,
          uname: "演示主播·林汐",
          face: "https://i0.hdslb.com/bfs/face/member/noface.jpg",
          title: "Rust 桌宠与桌面端源码漫游（纯净无礼物示范）",
          cover: "https://i0.hdslb.com/bfs/archive/4c2d5e8e3f9a1b2c.jpg",
          areaName: "科技·编程",
          liveStatus: 1,
          online: 18240,
          liveTime: "2026-12-29 11:00:00",
        },
        {
          roomId: 556677,
          uid: 10002,
          uname: "深夜电台·阿澈",
          face: "https://i0.hdslb.com/bfs/face/member/noface.jpg",
          title: "纯听钢琴与雨声白噪音 · 学习陪伴",
          cover: "https://i0.hdslb.com/bfs/archive/8a1b2c3d4e5f6a7b.jpg",
          areaName: "电台·学习",
          liveStatus: 1,
          online: 6420,
          liveTime: "2026-12-29 10:30:00",
        },
        {
          roomId: 889900,
          uid: 10003,
          uname: "离线示例主播",
          face: "https://i0.hdslb.com/bfs/face/member/noface.jpg",
          title: "晚八点准时开播",
          cover: "",
          areaName: "闲聊",
          liveStatus: 0,
          online: 0,
          liveTime: "",
        },
      ],
    };
  }
  return await invoke<import("../types/bilibili").LiveFollowingResponse>("get_live_following", {
    page,
    pageSize,
  });
}

export async function apiGetLiveRoomInfo(
  roomId: number,
  mockMode?: boolean
): Promise<import("../types/bilibili").LiveRoomInfo> {
  if (shouldUseMockMode(mockMode)) {
    return {
      inputRoomId: roomId,
      roomId,
      shortId: 0,
      uid: 10001,
      uname: "演示主播·林汐",
      face: "https://i0.hdslb.com/bfs/face/member/noface.jpg",
      title: `纯净直播间 #${roomId}（演示模式）`,
      cover: "https://i0.hdslb.com/bfs/archive/4c2d5e8e3f9a1b2c.jpg",
      keyframe: "",
      areaName: "科技·编程",
      parentAreaName: "知识",
      liveStatus: 1,
      online: 18240,
      liveTime: "2026-12-29 11:00:00",
      attention: 128000,
    };
  }
  return await invoke<import("../types/bilibili").LiveRoomInfo>("get_live_room_info", {
    roomId,
  });
}

export async function apiGetLivePlayUrl(
  roomId: number,
  qn = 10000,
  mockMode?: boolean
): Promise<import("../types/bilibili").LivePlayUrlData> {
  if (shouldUseMockMode(mockMode)) {
    return {
      roomId,
      liveStatus: 1,
      currentQn: qn || 10000,
      acceptQn: [10000, 400, 250, 150],
      qnDesc: [
        { qn: 10000, desc: "原画" },
        { qn: 400, desc: "蓝光" },
        { qn: 250, desc: "超清" },
        { qn: 150, desc: "高清" },
      ],
      candidates: [],
    };
  }
  return await invoke<import("../types/bilibili").LivePlayUrlData>("get_live_play_url", {
    roomId,
    qn,
  });
}

export async function apiGetLiveDanmuHistory(
  roomId: number,
  mockMode?: boolean
): Promise<import("../types/bilibili").LiveDanmakuEvent[]> {
  if (shouldUseMockMode(mockMode)) {
    const now = Math.floor(Date.now() / 1000);
    return [
      {
        id: `mock-dm-1-${roomId}`,
        roomId,
        kind: "danmaku",
        content: "画面好清爽，完全没有礼物弹窗！",
        uname: "纯净观众A",
        uid: 101,
        color: 0xffffff,
        colorHex: "#FFFFFF",
        mode: 1,
        timestamp: now - 18,
      },
      {
        id: `mock-dm-2-${roomId}`,
        roomId,
        kind: "danmaku",
        content: "这个纯听模式拿来挂背景音太舒服了",
        uname: "夜读同学",
        uid: 102,
        color: 0x66ccff,
        colorHex: "#66CCFF",
        mode: 1,
        timestamp: now - 7,
      },
    ];
  }
  return await invoke<import("../types/bilibili").LiveDanmakuEvent[]>("get_live_danmu_history", {
    roomId,
  });
}

export async function apiSendLiveDanmaku(
  roomId: number,
  msg: string,
  mockMode?: boolean
): Promise<{ code?: number; message?: string }> {
  if (shouldUseMockMode(mockMode)) {
    return { code: 0, message: "ok" };
  }
  return await invoke<{ code?: number; message?: string }>("send_live_danmaku", {
    roomId,
    msg,
  });
}

export async function apiStartLiveDanmaku(roomId: number, mockMode?: boolean): Promise<void> {
  if (!isTauriEnv() || shouldUseMockMode(mockMode)) return;
  await invoke("start_live_danmaku", { roomId });
}

export async function apiStopLiveDanmaku(roomId: number, mockMode?: boolean): Promise<void> {
  if (!isTauriEnv() || shouldUseMockMode(mockMode)) return;
  await invoke("stop_live_danmaku", { roomId });
}
