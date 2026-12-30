import type { AccentThemeId } from "../utils/accentTheme";
import type { AutoMiniOnTabLeave, MiniPlayerPos } from "../utils/miniPlayer";

export type { AccentThemeId, AutoMiniOnTabLeave, MiniPlayerPos };

export type HomeSectionPage = "home" | "popular" | "anime" | "cinema" | "live";

export type MineTabId = "history" | "fav" | "watchlater" | "message";
export type LeftRailPageId = "home" | "dynamic" | "mine" | "downloads";
export type GridDensityMode = "auto" | "5" | "4" | "3";
export type SpaceTabId = "videos" | "dynamics" | "following" | "followers";
export type PlayerShortcutScope = "player-only" | "desktop-global";
export type PlayerShortcutActionId =
  | "togglePlay"
  | "prevPart"
  | "nextPart"
  | "seekBackward"
  | "seekForward"
  | "volumeUp"
  | "volumeDown"
  | "toggleFullscreen"
  | "toggleWebFullscreen"
  | "toggleWidescreen"
  | "toggleDanmaku"
  | "toggleMute"
  | "togglePip"
  | "toggleLightOff"
  | "rateUp"
  | "rateDown"
  | "rateReset"
  | "seekBackward10"
  | "seekForward10"
  | "frameBackward"
  | "frameForward"
  | "manualAirdrop"
  | "undoSponsorSkip"
  | "addBookmark";
export type PlayerKeyBindings = Record<PlayerShortcutActionId, string>;
export type CustomShortcutTargetType = "route" | "up" | "search" | "video";
export type CustomShortcutIconId =
  | "star"
  | "heart"
  | "bookmark"
  | "compass"
  | "flame"
  | "tv"
  | "clock"
  | "user"
  | "search"
  | "play"
  | "sparkles"
  | "zap"
  | "folder";

export interface CustomShortcutItem {
  id: string;
  label: string;
  icon: CustomShortcutIconId;
  targetType: CustomShortcutTargetType;
  targetValue: string;
  hotkey: string;
  openInNewTab: boolean;
  enabled: boolean;
}

export interface RelationUserItem {
  mid: number;
  uname: string;
  face: string;
  sign?: string;
  attribute?: number;
  mtime?: number;
}

export type PlayerToolbarId =
  | "part"
  | "quality"
  | "rate"
  | "subtitle"
  | "danmaku"
  | "enhance"
  | "skipOp"
  | "screenshot"
  | "abLoop"
  | "aspect"
  | "listenEye"
  | "miniFloat"
  | "alwaysOnTop"
  | "pip"
  | "widescreen"
  | "webFullscreen";

export interface UiPreferences {
  mineTabsOrder: MineTabId[];
  mineHiddenTabs: MineTabId[];
  topNavOrder: HomeSectionPage[];
  topNavHidden: HomeSectionPage[];
  defaultHomeChannel: HomeSectionPage;
  leftRailOrder: LeftRailPageId[];
  leftRailCompact: boolean;
  gridDensity: GridDensityMode;
  playerToolbarOrder: PlayerToolbarId[];
  playerToolbarHidden: PlayerToolbarId[];
  customShortcuts: CustomShortcutItem[];
  playerShortcutScope: PlayerShortcutScope;
  playerKeyBindings: PlayerKeyBindings;
  miniPlayerPos?: MiniPlayerPos | null;
}

export type NavPage =
  | HomeSectionPage
  | "dynamic"
  | "mine"
  | "downloads"
  | "search"
  | "video"
  | "bangumi"
  | "live-room"
  | "space"
  | "settings";

export interface RouteEntry {
  page: NavPage;
  bvid?: string;
  cid?: number;
  pageNumber?: number;
  initialTime?: number;
  localTaskId?: string;
  localAudioOnly?: boolean;
  seasonId?: number;
  epId?: number;
  liveRoomId?: number;
  mid?: number;
  spaceTab?: SpaceTabId;
  settingsSection?: string;
  keyword?: string;
  mineTab?: MineTabId | "toview" | "messages" | "notes";
  title?: string;
  fromWatchLater?: boolean;
  watchLaterQueueId?: string;
  playbackQueueId?: string;
}

export interface WatchLaterQueueEntry {
  bvid: string;
  aid?: number;
  cid?: number;
  title: string;
}

export interface TabItem {
  id: string;
  history: RouteEntry[];
  index: number;
  refreshKey: number;
  scrollTop: number;
}

export interface VideoCardItem {
  bvid: string;
  aid?: number;
  cid?: number;
  title: string;
  pic: string;
  duration: number;
  pubdate?: number;
  owner: {
    mid: number;
    name: string;
    face?: string;
  };
  stat: {
    view: number;
    danmaku: number;
    like?: number;
  };
  rcmdReason?: string;
  historyKid?: string;
  progress?: number;
  hideStats?: boolean;
  progressText?: string;
  seasonId?: number;
  epId?: number;
  isPgc?: boolean;
}

export interface PgcCardItem {
  seasonId: number;
  mediaId?: number;
  epId?: number;
  title: string;
  cover: string;
  badge?: string;
  indexShow?: string;
  order?: string;
  score?: string;
  progress?: string;
}

export interface HistoryCursor {
  max: number;
  viewAt: number;
  business: string;
}

export interface VideoPagePart {
  cid: number;
  page: number;
  part: string;
  duration: number;
}

export interface VideoDetailData {
  bvid: string;
  aid: number;
  cid: number;
  title: string;
  desc: string;
  pic: string;
  pubdate: number;
  duration: number;
  owner: {
    mid: number;
    name: string;
    face: string;
    sign?: string;
    fans?: number;
    following?: boolean;
  };
  stat: {
    view: number;
    danmaku: number;
    reply: number;
    favorite: number;
    coin: number;
    share: number;
    like: number;
  };
  pages: VideoPagePart[];
  ugcSeason?: {
    id: number;
    title: string;
    sections: Array<{
      id: number;
      title: string;
      episodes: Array<{
        bvid: string;
        aid: number;
        cid: number;
        title: string;
        duration: number;
      }>;
    }>;
  };
  tags: string[];
  related: VideoCardItem[];
  userRelation?: {
    liked: boolean;
    coins: number;
    favored: boolean;
  };
}

export interface DashMediaStream {
  id: number;
  codecid?: number;
  baseUrl?: string;
  base_url?: string;
  backupUrl?: string[];
  backup_url?: string[];
  bandwidth: number;
  mimeType?: string;
  mime_type?: string;
  codecs: string;
  width?: number;
  height?: number;
  frameRate?: string;
  frame_rate?: string;
  sar?: string;
  SegmentBase?: {
    Initialization?: string;
    initialization?: string;
    indexRange?: string;
    index_range?: string;
  };
  segmentBase?: {
    Initialization?: string;
    initialization?: string;
    indexRange?: string;
    index_range?: string;
  };
  segment_base?: {
    Initialization?: string;
    initialization?: string;
    indexRange?: string;
    index_range?: string;
  };
}

export interface PlayUrlData {
  quality: number;
  timelength?: number;
  accept_description: string[];
  accept_quality: number[];
  dash?: {
    duration: number;
    minBufferTime?: number;
    min_buffer_time?: number;
    video: DashMediaStream[];
    audio: DashMediaStream[] | null;
  };
  durl?: Array<{
    url: string;
    backup_url?: string[];
    size: number;
    length: number;
  }>;
  fallback_durl?: Array<{
    url: string;
    size?: number;
    length?: number;
  }>;
}

export interface SubtitleMeta {
  id: number;
  lan: string;
  lan_doc: string;
  subtitle_url: string;
  isTranslated?: boolean;
  isWhisper?: boolean;
  sourceLang?: string;
  cues?: SubtitleCue[];
  completedBatches?: number;
  totalBatches?: number;
  isComplete?: boolean;
}

export type WhisperLanguage = "auto" | "zh" | "en" | "ja";

export type WhisperTranscribeStage =
  | "downloading"
  | "compressing"
  | "transcribing"
  | "done"
  | "error";

export interface WhisperTranscribeProgressEvent {
  bvid: string;
  cid: number;
  stage: WhisperTranscribeStage;
  progress: number;
  message: string;
  chunkIndex?: number | null;
  totalChunks?: number | null;
}

export interface WhisperTranscriptResult {
  bvid: string;
  cid: number;
  model: string;
  language: WhisperLanguage | string;
  cues: SubtitleCue[];
  updatedAt: number;
  fromCache?: boolean;
}

export interface SubtitleTranslationProgress {
  cid: number;
  srcLang: string;
  targetLang: string;
  lanDoc: string;
  cues: SubtitleCue[];
  completedBatches: number;
  totalBatches: number;
  isComplete: boolean;
  failedBatches: number;
  error?: string | null;
}

export interface SubtitleCue {
  from: number;
  to: number;
  content: string;
}

export type CoreSubtitleLang = "zh" | "en" | "ja";

export interface SubtitleConfig {
  enabled: boolean;
  dualMode: boolean;
  primaryLang: string;
  secondaryLang: string;
  fontScale: number;
  bgOpacity: number;
  textStroke: boolean;
  posX: number;
  posY: number;
}

export type AiFeedMode = "summary" | "meme" | "segment";
export type AiTargetClient =
  | "local"
  | "codex"
  | "claude-code"
  | "gemini-cli"
  | "antigravity"
  | "dsh"
  | "cursor"
  | "windsurf"
  | "cline"
  | "custom";

export interface AiConclusionOutlineItem {
  title: string;
  timestamp: number;
  part_outline: Array<{
    timestamp: number;
    content: string;
  }>;
}

export interface AiConclusionResult {
  code: number;
  model_result?: {
    result_type?: number;
    summary?: string;
    outline?: AiConclusionOutlineItem[];
  };
}

export interface AiFeedExportRequest {
  mode: AiFeedMode;
  targetClient: AiTargetClient;
  customClientName?: string;
  inboxDir: string;
  bvid: string;
  aid: number;
  cid: number;
  currentPage: number;
  currentTime: number;
  title: string;
  upName: string;
  upMid: number;
  desc: string;
  pages: Array<{ page: number; part: string; duration: number }>;
  subtitleLangLabel?: string;
  subtitles: SubtitleCue[];
  comments: Array<{
    uname: string;
    like: number;
    location?: string;
    message: string;
    isUpTop?: boolean;
  }>;
  danmakus: Array<{ time: number; content: string }>;
  framePngBytes?: number[];
}

export interface AiFeedExportResult {
  folderPath: string;
  contextMdPath: string;
  framePngPath?: string | null;
  clipboardPrompt: string;
}

export type AiCompanionSourceMode = "subtitle" | "metadata_fallback";

export interface AiCompanionChapterInput {
  from: number;
  to: number;
  content: string;
}

export interface AiCompanionDanmakuInput {
  time: number;
  content: string;
}

export interface AiCompanionChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AiCompanionSummarizeRequest {
  bvid: string;
  cid: number;
  title: string;
  upName: string;
  durationSec: number;
  cues: SubtitleCue[];
  forceRefresh?: boolean;
  desc?: string;
  chapters?: AiCompanionChapterInput[];
  danmakuHighlights?: AiCompanionDanmakuInput[];
  officialAiSummary?: string;
}

export interface AiCompanionSummarizeResponse {
  bvid: string;
  cid: number;
  summaryMarkdown: string;
  model: string;
  fromCache: boolean;
  updatedAt: number;
  cueCount: number;
  sourceMode?: AiCompanionSourceMode;
}

export interface AiCompanionAskRequest {
  bvid: string;
  cid: number;
  title: string;
  upName?: string;
  durationSec?: number;
  cues: SubtitleCue[];
  history: AiCompanionChatMessage[];
  question: string;
  desc?: string;
  chapters?: AiCompanionChapterInput[];
  danmakuHighlights?: AiCompanionDanmakuInput[];
  officialAiSummary?: string;
}

export interface AiCompanionAskResponse {
  answer: string;
  model: string;
  historyUsed: number;
  sourceMode?: AiCompanionSourceMode;
}

export interface GaiaRiskVerifyInfo {
  needRiskVerify: boolean;
  code: number;
  message: string;
  riskLevel?: number | null;
  decisions?: string[];
  vVoucher?: string | null;
  token?: string | null;
  gt?: string | null;
  challenge?: string | null;
  verifyType?: string | null;
}

export interface GaiaRegisterResult {
  verifyType: string;
  token: string;
  gt?: string | null;
  challenge?: string | null;
  message?: string | null;
}

export interface GaiaValidateResult {
  valid: boolean;
  gaiaVtoken?: string | null;
  message: string;
}

export interface ViewPointChapter {
  type: number;
  from: number;
  to: number;
  content: string;
  imgUrl?: string;
}

export interface VideoshotData {
  pvdata?: string;
  img_x_len: number;
  img_y_len: number;
  img_x_size: number;
  img_y_size: number;
  image: string[];
  index: number[];
}

export interface DanmakuItem {
  id: string;
  time: number;
  mode: number;
  fontSize: number;
  color: number;
  colorHex: string;
  content: string;
  ctime: number;
  weight: number;
  repeatCount?: number;
}

export interface CommentPicture {
  img_src: string;
  img_width: number;
  img_height: number;
  img_size?: number;
}

export interface CommentEmote {
  id: number;
  text: string;
  url: string;
  gif_url?: string;
  meta?: { size?: number };
}

export interface CommentReplyItem {
  rpid: number;
  oid: number;
  mid: number;
  like: number;
  action: number;
  ctime: number;
  rcount: number;
  member: {
    mid: string;
    uname: string;
    avatar: string;
    level_info?: {
      current_level: number;
    };
    is_senior_member?: number;
    vip?: {
      vipStatus?: number;
      vipType?: number;
      label?: { text?: string };
    };
    fans_detail?: {
      medal_name?: string;
      level?: number;
    };
  };
  content: {
    message: string;
    pictures?: CommentPicture[];
    emote?: Record<string, CommentEmote>;
    members?: Array<{ mid: string; uname: string }>;
  };
  reply_control?: {
    location?: string;
    is_up_top?: boolean;
    time_desc?: string;
  };
  up_action?: {
    like?: boolean;
    reply?: boolean;
  };
  replies?: CommentReplyItem[];
}

export interface HotSearchItem {
  keyword: string;
  show_name: string;
  icon?: string;
  is_commercial?: number;
}

export interface UserNavInfo {
  isLogin: boolean;
  mid?: number;
  uname?: string;
  face?: string;
  money?: number;
  level?: number;
  following?: number;
  follower?: number;
  dynamicCount?: number;
}

export type SponsorFetchStatus =
  | "hit"
  | "not_found"
  | "server_unavailable"
  | "network_error"
  | "invalid_input"
  | "disabled"
  | "mock";

export interface SponsorSegment {
  uuid: string;
  category: string;
  actionType: string;
  startTime: number;
  endTime: number;
  source?: "server" | "danmaku" | "atmosphere" | "ai";
  evidenceCount?: number;
  confidence?: number;
  matchedSamples?: string[];
  /** 融合引擎计算后的生效策略：auto 自动跳过 / prompt 仅提示 / ignore 忽略 */
  strategy?: "auto" | "prompt" | "ignore";
  /** 识别引擎给出的建议动作（如低置信度/氛围推测仅建议 prompt，避免误跳） */
  recommendedAction?: "auto" | "prompt";
  /** 识别依据说明（如对齐章节名、AI 简短判断理由） */
  reason?: string;
}

export interface AiSponsorSegmentRequest {
  bvid: string;
  cid: number;
  title: string;
  upName: string;
  durationSec: number;
  chapters: Array<{ from: number; to: number; content: string }>;
  subtitleLines: string[];
  danmakuLines: string[];
  aiSummary?: string;
  forceRefresh?: boolean;
}

export type AiSponsorStatus =
  | "hit"
  | "no_sponsor"
  | "cached_hit"
  | "cached_empty"
  | "no_api_key"
  | "error"
  | "disabled"
  | "pending"
  | "mock";

export interface AiSponsorDetectResponse {
  segments: SponsorSegment[];
  status: AiSponsorStatus;
  model: string;
  fromCache: boolean;
  elapsedMs: number;
  detail: string;
}

export interface SponsorFetchResponse {
  segments: SponsorSegment[];
  status: SponsorFetchStatus;
  httpStatus?: number | null;
  elapsedMs: number;
  endpoint: string;
  detail: string;
}

export interface WindowBounds {
  width: number;
  height: number;
  x?: number;
  y?: number;
}

export interface AppSettings {
  theme: "light" | "dark";
  closeBehavior: "tray" | "exit";
  defaultQuality: number;
  codecPreference: "avc" | "hevc" | "av1";
  audioQualityPreference?: "auto" | "high" | "normal";
  playbackRate?: number;
  holdSpeed: number;
  autoResume: boolean;
  autoPlayNext: boolean;
  loopPlay: boolean;
  hoverPreview: boolean;
  syncCloudHistory: boolean;
  skipIntroOutro: boolean;
  globalShortcutsEnabled: boolean;
  sponsorBlockEnabled: boolean;
  sponsorBlockAutoSkip: boolean;
  sponsorCategories: string[];
  sponsorAutoSkipCategories: string[];
  sponsorSkipCount: number;
  sponsorServerUrl?: string;
  sponsorDefaultsMigrated?: boolean;
  sponsorV2Migrated?: boolean;
  sponsorDebugLog?: boolean;
  danmakuAirdropMode?: "prompt" | "auto" | "off";
  danmakuComplementEnabled?: boolean;
  atmosphereSponsorMode?: "prompt" | "auto" | "off";
  aiSponsorEnabled?: boolean;
  aiSponsorMode?: "auto" | "prompt";
  aiSponsorModel?: string;
  focusMode?: boolean;
  windowBounds?: WindowBounds;
  mockMode: boolean;
  aiInboxDir: string;
  aiTargetClient: AiTargetClient;
  aiCustomClientName?: string;
  aiDefaultMode: AiFeedMode;
  autoMiniOnTabLeave?: AutoMiniOnTabLeave;
  accentTheme?: AccentThemeId;
  autoCheckUpdate?: boolean;
  clipboardLinkDetect?: boolean;
  aiCompanionEnabled?: boolean;
  volume?: number;
  muted?: boolean;
  bangumiSkipIntroSec?: number;
  bangumiSkipOutroSec?: number;
  subtitleTranslateBaseUrl: string;
  subtitleTranslateApiKey: string;
  subtitleTranslateModel: string;
  whisperBaseUrl?: string;
  whisperApiKey?: string;
  whisperModel?: string;
  whisperLanguage?: WhisperLanguage;
  disableHardwareAcceleration?: boolean;
}

export interface DanmakuConfig {
  enabled: boolean;
  opacity: number;
  fontScale: number;
  areaRatio: number;
  speed: number;
  blockTop: boolean;
  blockBottom: boolean;
  blockScroll: boolean;
  blockColor: boolean;
  blockLargeFont?: boolean;
  preventMask: boolean;
  protectSubtitle?: boolean;
  subtitleSafeBottomRatio?: number;
  maxOnScreen?: number;
  mergeSimilar: boolean;
}

export interface ContentFilterConfig {
  enabled: boolean;
  titleRules: string[];
  minDurationSec: number;
  maxDurationSec: number;
  showFilteredNotice: boolean;
}

export interface CacheStatsDto {
  videoDetailEntries: number;
  danmakuSegEntries: number;
  bsbEntries: number;
  bsbDiskBytes: number;
  totalHits: number;
  totalMisses: number;
  totalEvictions: number;
  hitRate: number;
  rateLimited: boolean;
  rateLimitCooldownMs: number;
  consecutiveRateLimits: number;
}

export interface BlockedUpRecord {
  mid: number;
  name: string;
  addedAt: number;
}

export interface ReportedVideoRecord {
  bvid: string;
  title: string;
  reason: string;
  detail: string;
  reportedAt: number;
}

export interface LocalVideoItem {
  bvid: string;
  aid?: number;
  title: string;
  pic: string;
  ownerName: string;
  ownerMid?: number;
  duration?: number;
  cid?: number;
  page?: number;
  view?: number;
  danmaku?: number;
  addedAt: number;
}

export interface LocalFavFolder {
  id: string;
  title: string;
  createdAt: number;
  items: LocalVideoItem[];
}

export interface WatchProgressEntry {
  bvid: string;
  cid: number;
  page: number;
  time: number;
  duration: number;
  updatedAt: number;
}

export interface DownloadTaskRecord {
  id: string;
  bvid: string;
  cid: number;
  page: number;
  title: string;
  partTitle: string;
  coverUrl: string;
  qualityLabel: string;
  status: "queued" | "downloading" | "paused" | "muxing" | "completed" | "failed";
  progress: number;
  downloadedBytes: number;
  totalBytes: number;
  speedBytesPerSec: number;
  outputDir: string;
  videoFilePath: string;
  danmakuXmlPath?: string;
  danmakuAssPath?: string;
  errorMessage?: string;
  createdAt: number;
  audioOnly?: boolean;
}

export interface DownloadsDiskUsageDto {
  totalBytes: number;
  completedCount: number;
}

export interface VideoNoteRecord {
  id: string;
  bvid: string;
  cid: number;
  page: number;
  videoTitle: string;
  pic: string;
  ownerName: string;
  timeSec: number;
  content: string;
  createdAt: number;
  updatedAt: number;
}

export interface FavoriteLiveRoomRecord {
  roomId: number;
  uname: string;
  face: string;
  title: string;
  addedAt: number;
}

export interface LiveFollowingItem {
  roomId: number;
  uid: number;
  uname: string;
  face: string;
  title: string;
  cover: string;
  areaName: string;
  liveStatus: number;
  online: number;
  liveTime: string;
}

export interface LiveFollowingResponse {
  needLogin: boolean;
  total: number;
  liveCount: number;
  list: LiveFollowingItem[];
}

export interface LiveRoomInfo {
  inputRoomId: number;
  roomId: number;
  shortId: number;
  uid: number;
  uname: string;
  face: string;
  title: string;
  cover: string;
  keyframe: string;
  areaName: string;
  parentAreaName: string;
  liveStatus: number; // 0 未开播 / 1 直播中 / 2 轮播中
  online: number;
  liveTime: string;
  attention: number;
}

export interface LiveQnDesc {
  qn: number;
  desc: string;
}

export interface LiveStreamCandidate {
  url: string;
  protocol: string;
  format: string;
  codec: string;
  currentQn: number;
}

export interface LivePlayUrlData {
  roomId: number;
  liveStatus: number;
  currentQn: number;
  acceptQn: number[];
  qnDesc: LiveQnDesc[];
  candidates: LiveStreamCandidate[];
}

export interface LiveDanmakuEvent {
  id: string;
  roomId: number;
  kind: "danmaku" | "online" | "status" | "ws_status";
  content: string;
  uname: string;
  uid: number;
  color: number;
  colorHex: string;
  mode: number;
  timestamp: number;
  medalName?: string | null;
  medalLevel?: number | null;
  online?: number | null;
  liveStatus?: number | null;
  wsStatus?: string | null;
}

export interface LocalUserData {
  settings: AppSettings;
  danmakuConfig: DanmakuConfig;
  subtitleConfig: SubtitleConfig;
  blockedKeywords: string[];
  contentFilter: ContentFilterConfig;
  dislikedBvids: string[];
  blockedUps: BlockedUpRecord[];
  reportedVideos: ReportedVideoRecord[];
  searchHistory: string[];
  localFolders: LocalFavFolder[];
  watchProgress: Record<string, WatchProgressEntry>;
  localHistory: LocalVideoItem[];
  downloadTasks: DownloadTaskRecord[];
  uiPreferences: UiPreferences;
  videoNotes: VideoNoteRecord[];
  favoriteLiveRooms: FavoriteLiveRoomRecord[];
}

export interface ProxyInfo {
  port: number;
  token: string;
  baseUrl: string;
}

export interface FavFolderInfo {
  id: number;
  title: string;
  media_count: number;
}

export interface DynamicItem {
  id_str: string;
  type: string;
  basic?: {
    comment_id_str?: string;
    comment_type?: number;
  };
  modules: {
    module_author: {
      mid: number;
      name: string;
      face: string;
      pub_time?: string;
      pub_ts?: number;
      type?: string;
      jump_url?: string;
    };
    module_dynamic: {
      desc?: { text?: string };
      major?: {
        type?: string;
        archive?: {
          aid: string | number;
          bvid: string;
          cid?: number;
          title: string;
          cover: string;
          desc?: string;
          duration_text?: string;
          stat?: { play?: string; danmaku?: string };
        };
        pgc?: {
          season_id?: number;
          epid?: number;
          ep_id?: number;
          title?: string;
          show_title?: string;
          cover?: string;
          jump_url?: string;
          sub_type?: number;
          badge?: { text?: string; bg_color?: string };
          stat?: { play?: string; danmaku?: string };
        };
        ugc_season?: {
          id?: number;
          aid?: number | string;
          bvid?: string;
          title?: string;
          cover?: string;
          desc?: string;
          duration_text?: string;
          jump_url?: string;
          badge?: { text?: string };
          stat?: { play?: string; danmaku?: string };
        };
        article?: {
          id?: number;
          title?: string;
          desc?: string;
          covers?: string[];
          jump_url?: string;
          label?: string;
        };
        medialist?: {
          id?: number;
          title?: string;
          sub_title?: string;
          cover?: string;
          jump_url?: string;
          badge?: { text?: string };
        };
        common?: {
          title?: string;
          desc?: string;
          cover?: string;
          jump_url?: string;
          badge?: { text?: string };
        };
        opus?: {
          title?: string;
          summary?: { text?: string };
          pics?: Array<{ url: string; width: number; height: number }>;
        };
        draw?: {
          items?: Array<{ src: string; width: number; height: number }>;
        };
      };
    };
    module_stat?: {
      comment?: { count?: number };
      forward?: { count?: number };
      like?: { count?: number };
    };
  };
  orig?: DynamicItem;
}
