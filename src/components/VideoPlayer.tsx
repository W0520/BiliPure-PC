import React, { useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import dashjs from "dashjs";
import {
  ArrowLeft,
  ArrowRight,
  BookmarkPlus,
  Camera,
  Captions,
  Check,
  Copy,
  FastForward,
  FlipHorizontal,
  FlipVertical,
  GripVertical,
  Headphones,
  Info,
  Keyboard,
  LayoutGrid,
  Lightbulb,
  ListVideo,
  Loader2,
  Maximize,
  Minimize,
  Monitor,
  Moon,
  MoreVertical,
  Pause,
  PictureInPicture2,
  Pin,
  Play,
  Ratio,
  Repeat,
  RotateCcw,
  RotateCw,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Timer,
  Volume2,
  VolumeX,
  Wand2,
  X,
  Zap,
} from "lucide-react";
import type { DanmakuLoadStats } from "../hooks/useSponsorSkipEngine";
import type { SponsorFusionDiagnostics } from "../core/sponsorFusion";
import { useMediaSession } from "../hooks/useMediaSession";
import { usePlayerShortcuts } from "../hooks/usePlayerShortcuts";
import {
  AUDIO_GAIN_PRESETS,
  applyAudioEnhancement,
  resumeAudioEnhancer,
  type AudioPresetId,
} from "../utils/audioEnhancer";
import {
  clampMiniPlayerPosition,
  type MiniPlayerPos,
} from "../utils/miniPlayer";
import {
  DEFAULT_SLEEP_TIMER_STATE,
  SLEEP_TIMER_OPTIONS,
  createSleepTimerState,
  formatSleepTimerBadge,
  isSleepTimerExpired,
  type SleepTimerMode,
  type SleepTimerState,
} from "../utils/sleepTimer";
import {
  computeFrameStepTarget,
  formatFrameTimestamp,
} from "../utils/playerShortcuts";
import {
  apiFetchSubtitleJson,
  apiGetCachedTranslatedSubtitles,
  apiListenSubtitleTranslationProgress,
  apiReportPlayProgress,
  apiTranslateSubtitleTrack,
  clampVolume,
  isTauriEnv,
  shouldUseMockMode,
} from "../services/api";
import {
  buildDashMpdBlobUrl,
  classifyCdnHostPriority,
  hasPlayableAvcStream,
  probeEnvironmentCodecSupport,
  sortAndDedupeDurlUrls,
  type VideoCodecKind,
} from "../services/mpdBuilder";
import { formatMseSupport } from "../utils/diagnostics";
import {
  STARTUP_TIMEOUT_MS,
  classifyPlaybackError,
  decideNextFailoverStep,
  formatBufferingProgressText,
  type BufferingNodeProgress,
  type PlaybackErrorInfo,
} from "../utils/streamFailover";
import { BiliImage } from "./BiliImage";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import type {
  CoreSubtitleLang,
  DanmakuItem,
  PlayUrlData,
  PlayerToolbarId,
  SponsorSegment,
  SubtitleCue,
  SubtitleMeta,
  VideoNoteRecord,
  VideoPagePart,
  VideoshotData,
  ViewPointChapter,
} from "../types/bilibili";
import { findNearestVideoNote, normalizeVideoNoteTime } from "../utils/videoNotes";
import {
  extractSafeHost,
  formatDuration,
  getImageUrl,
  getLocalFileStreamUrl,
  getProxyStreamUrl,
  redactUrlToken,
} from "../utils/format";
import { humanizeBiliError } from "../utils/biliError";
import { isSponsorDebugEnabled, logSponsorDebug } from "../utils/sponsorDebug";
import {
  SponsorSkipGuard,
  evaluateAutoSkipDecision,
} from "../utils/sponsorSkipGuard";
import {
  classifyCoreLang,
  findActiveCueBinary,
  getCoreLangLabel,
} from "../utils/subtitles";
import {
  ALL_PLAYER_TOOLBAR_ITEMS,
  DEFAULT_PLAYER_TOOLBAR_HIDDEN,
  PLAYER_TOOLBAR_META,
  moveOrderItem,
  reorderByDrop,
} from "../utils/uiPreferences";
import { DanmakuCanvas } from "./DanmakuCanvas";
import { HoverPopover } from "./HoverPopover";
import { SubtitleOverlay } from "./SubtitleOverlay";
import { EmptyState } from "./ui/EmptyState";
import { ToggleSwitch } from "./ui/ToggleSwitch";
import {
  DEFAULT_VIDEO_TRANSFORM,
  VIDEO_ASPECT_MODES,
  computeVideoRenderStyle,
  isDefaultVideoTransform,
  resetVideoTransformOnSwitch,
  rotateStep,
  type VideoAspectMode,
  type VideoRotationDeg,
} from "../utils/videoTransform";

interface Props {
  bvid: string;
  aid: number;
  cid: number;
  title: string;
  artist?: string;
  album?: string;
  coverUrl?: string;
  pages: VideoPagePart[];
  currentPage: number;
  playUrlData: PlayUrlData | null;
  playUrlError?: string | null;
  onRefreshPlayUrl?: () => void | Promise<void>;
  danmakus: DanmakuItem[];
  sponsorSegments: SponsorSegment[];
  sponsorDiagnostics?: SponsorFusionDiagnostics & { danmakuLoadStats: DanmakuLoadStats };
  aiSponsorLoading?: boolean;
  onTriggerAiSponsor?: (forceRefresh?: boolean) => void | Promise<void>;
  subtitles?: SubtitleMeta[];
  chapters?: ViewPointChapter[];
  videoshot?: VideoshotData | null;
  localTaskId?: string;
  initialAudioOnly?: boolean;
  tabId?: string;
  isTabActive?: boolean;
  pgcEpId?: number;
  pgcSeasonId?: number;
  initialTime?: number;
  videoNotes?: VideoNoteRecord[];
  onQuickAddBookmark?: (timeSec: number) => void;
  cloudResumeTime?: number | null;
  miniFloating?: boolean;
  widescreen: boolean;
  webFullscreen: boolean;
  externalSeekRef?: React.MutableRefObject<((sec: number) => void) | null>;
  captureFrameRef?: React.MutableRefObject<(() => Promise<Uint8Array | null>) | null>;
  subtitleSnapshotRef?: React.MutableRefObject<(() => { langLabel: string; cues: SubtitleCue[] } | null) | null>;
  onToggleWidescreen: () => void;
  onToggleWebFullscreen: () => void;
  onToggleMiniFloating?: () => void;
  onCloseMiniFloating?: () => void;
  onReturnToTab?: () => void;
  onSelectPage: (pageNum: number) => void;
  onQualityChange: (qn: number) => void;
  onTimeUpdateExternal?: (time: number, duration: number) => void;
  onPlaybackEnded?: () => void | Promise<void>;
  onPlayingChange?: (playing: boolean) => void;
}

const QUALITY_LABELS: Record<number, string> = {
  120: "4K 超清",
  116: "1080P60",
  112: "1080P高码",
  80: "1080P",
  64: "720P",
  32: "480P",
  16: "360P",
};

const RATES = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0, 3.0];

const SPONSOR_COLORS: Record<string, { color: string; label: string }> = {
  sponsor: { color: "#00D400", label: "恰饭广告" },
  selfpromo: { color: "#F59E0B", label: "自我推广" },
  interaction: { color: "#A855F7", label: "三连提醒" },
  intro: { color: "#06B6D4", label: "片头" },
  outro: { color: "#06B6D4", label: "片尾" },
  preview: { color: "#3B82F6", label: "预告/回顾" },
  filler: { color: "#6B7280", label: "闲聊注水" },
  music_offtopic: { color: "#EC4899", label: "非音乐片段" },
  poi_highlight: { color: "#F97316", label: "精彩看点" },
};

export const VideoPlayer: React.FC<Props> = ({
  bvid,
  aid,
  cid,
  title,
  artist,
  album,
  coverUrl,
  pages,
  currentPage,
  playUrlData,
  playUrlError = null,
  onRefreshPlayUrl,
  danmakus,
  sponsorSegments,
  sponsorDiagnostics,
  aiSponsorLoading = false,
  onTriggerAiSponsor,
  subtitles = [],
  chapters = [],
  videoshot = null,
  localTaskId,
  initialAudioOnly = false,
  tabId,
  isTabActive = true,
  pgcEpId,
  pgcSeasonId,
  initialTime,
  videoNotes = [],
  onQuickAddBookmark,
  cloudResumeTime = null,
  miniFloating = false,
  widescreen,
  webFullscreen,
  externalSeekRef,
  captureFrameRef,
  subtitleSnapshotRef,
  onToggleWidescreen,
  onToggleWebFullscreen,
  onToggleMiniFloating,
  onCloseMiniFloating,
  onReturnToTab,
  onSelectPage,
  onQualityChange,
  onTimeUpdateExternal,
  onPlaybackEnded,
  onPlayingChange,
}) => {
  const {
    user,
    proxyInfo,
    proxyReady,
    proxyInitError,
    webviewProxyReachable,
    webviewProxyProbeError,
    retryInitProxy,
    showToast,
    immersiveMode,
    setImmersiveMode,
    activePlayingTabId,
    claimPlayback,
    releasePlayback,
    setShortcutCheatsheetOpen,
  } = useAppStore();
  const {
    data: localData,
    updateDanmakuConfig,
    updateSubtitleConfig,
    resetSubtitleConfig,
    updateSettings,
    updateUiPreferences,
    saveWatchProgress,
    incrementSponsorSkipCount,
  } = useLocalStore();

  const isMock =
    !localTaskId &&
    shouldUseMockMode(localData.settings.mockMode) &&
    !playUrlData?.dash &&
    !playUrlData?.durl?.length &&
    !playUrlData?.fallback_durl?.length;

  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const mockCanvasRef = useRef<HTMLCanvasElement>(null);
  const seekBarRef = useRef<HTMLDivElement>(null);
  const dashPlayerRef = useRef<dashjs.MediaPlayerClass | null>(null);
  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handlePlaybackFailureRef = useRef<((info: PlaybackErrorInfo) => void) | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(() => {
    onPlayingChange?.(isPlaying);
  }, [isPlaying, onPlayingChange]);
  const [isBuffering, setIsBuffering] = useState(false);
  const [hasFrame, setHasFrame] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const initialPartDuration = pages.find((item) => item.page === currentPage)?.duration || 0;
  const [duration, setDuration] = useState(initialPartDuration);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(() => clampVolume(localData.settings.volume));
  const [muted, setMuted] = useState(() => Boolean(localData.settings.muted));
  const applyUserVolume = (rawVol: number, explicitMuted?: boolean) => {
    const nextVol = clampVolume(rawVol);
    const nextMuted = explicitMuted !== undefined ? explicitMuted : nextVol === 0;
    setVolume(nextVol);
    setMuted(nextMuted);
    updateSettings({ volume: nextVol, muted: nextMuted });
    return { nextVol, nextMuted };
  };
  const toggleUserMute = () => {
    setMuted((prev) => {
      const next = !prev;
      updateSettings({ muted: next });
      return next;
    });
  };
  const [audioGain, setAudioGain] = useState(1);
  const [audioPreset, setAudioPreset] = useState<AudioPresetId>("off");
  const [audioMono, setAudioMono] = useState(false);
  const [audioDegraded, setAudioDegraded] = useState(false);
  const audioDegradeToastShownRef = useRef(false);
  const savedMiniPos = localData.uiPreferences?.miniPlayerPos ?? null;
  const [miniDragPos, setMiniDragPos] = useState<MiniPlayerPos | null>(null);
  const [isDraggingMini, setIsDraggingMini] = useState(false);
  const [viewportTick, setViewportTick] = useState(0);
  const miniDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startRight: number;
    startBottom: number;
    moved: boolean;
  } | null>(null);
  const suppressSurfaceClickRef = useRef(false);
  const [sleepTimer, setSleepTimer] = useState<SleepTimerState>(DEFAULT_SLEEP_TIMER_STATE);
  const [sleepNowMs, setSleepNowMs] = useState(() => Date.now());
  const sleepTimerRef = useRef<SleepTimerState>(sleepTimer);
  sleepTimerRef.current = sleepTimer;
  const [baseRate, setBaseRate] = useState(() => {
    const saved = localData.settings.playbackRate;
    return typeof saved === "number" && saved >= 0.5 && saved <= 3.0 ? saved : 1.0;
  });
  const [holdSpeedActive, setHoldSpeedActive] = useState<number | null>(null);
  const [systemFullscreen, setSystemFullscreen] = useState(false);
  const [alwaysOnTopMini, setAlwaysOnTopMini] = useState(false);
  const [lightOff, setLightOff] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [cursorHidden, setCursorHidden] = useState(false);
  const [miniHovered, setMiniHovered] = useState(false);
  const [showPartDrawer, setShowPartDrawer] = useState(false);
  const [showNerdsPanel, setShowNerdsPanel] = useState(false);
  const [nerdsTab, setNerdsTab] = useState<"stats" | "sponsor">("stats");
  const [failedCodecs, setFailedCodecs] = useState<VideoCodecKind[]>([]);
  const activeCodecKindRef = useRef<VideoCodecKind>(localData.settings.codecPreference);
  const [playMode, setPlayMode] = useState<"dash" | "mp4" | "local" | "mock">("dash");
  const [videoCandidateIdx, setVideoCandidateIdx] = useState(0);
  const [audioCandidateIdx, setAudioCandidateIdx] = useState(0);
  const [mp4CandidateIdx, setMp4CandidateIdx] = useState(0);
  const [retryNonce, setRetryNonce] = useState(0);
  const [playbackError, setPlaybackError] = useState<PlaybackErrorInfo | null>(null);
  const [bufferingDetail, setBufferingDetail] = useState<BufferingNodeProgress | null>(null);
  const [bufferingStalled, setBufferingStalled] = useState(false);
  const [retryingProxy, setRetryingProxy] = useState(false);
  const sessionSeqRef = useRef(0);
  const playUrlRefreshCountRef = useRef(0);
  const totalFailoverAttemptsRef = useRef(0);
  const sawAuthErrorRef = useRef(false);
  const sawNonAuthErrorRef = useRef(false);
  const consecutiveNetFailRef = useRef(0);
  const videoChunksLoadedRef = useRef(0);
  const audioChunksLoadedRef = useRef(0);
  const activeTrackMetaRef = useRef({
    videoHost: "",
    audioHost: "",
    videoCandidateCount: 0,
    audioCandidateCount: 0,
    mp4CandidateCount: 0,
    hasAvcFallback: false,
  });
  const onRefreshPlayUrlRef = useRef(onRefreshPlayUrl);
  onRefreshPlayUrlRef.current = onRefreshPlayUrl;
  const resetFailoverBudget = () => {
    playUrlRefreshCountRef.current = 0;
    totalFailoverAttemptsRef.current = 0;
    sawAuthErrorRef.current = false;
    sawNonAuthErrorRef.current = false;
    consecutiveNetFailRef.current = 0;
    videoChunksLoadedRef.current = 0;
    audioChunksLoadedRef.current = 0;
  };
  const [wheelHud, setWheelHud] = useState<{ label: string; ratio?: number } | null>(null);
  const wheelHudTimerRef = useRef<number | null>(null);
  const skipVerifyTimerRef = useRef<number | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [activeQuality, setActiveQuality] = useState(localData.settings.defaultQuality);
  const [transformState, setTransformState] = useState(DEFAULT_VIDEO_TRANSFORM);
  const { aspectMode, rotationDeg, flipH, flipV } = transformState;
  const [moreTransformExpanded, setMoreTransformExpanded] = useState(false);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [videoIntrinsicSize, setVideoIntrinsicSize] = useState({ width: 16, height: 9 });
  const [enhancePreset, setEnhancePreset] = useState<"off" | "vivid" | "cinema" | "sharpen">("off");
  const [skipOpStep, setSkipOpStep] = useState<15 | 30 | 85 | "peak">(85);
  const [screenshotIncludeDanmaku, setScreenshotIncludeDanmaku] = useState(false);
  const [screenshotPreview, setScreenshotPreview] = useState<{
    dataUrl: string;
    savedToClipboard: boolean;
    timeSec: number;
  } | null>(null);
  const [abLoop, setAbLoop] = useState<{ a: number | null; b: number | null }>({ a: null, b: null });
  const [audioOnlyMode, setAudioOnlyMode] = useState(() => Boolean(initialAudioOnly));
  const prevInitialAudioOnlyRef = useRef(Boolean(initialAudioOnly));
  const [eyeCareMode, setEyeCareMode] = useState(false);
  const [showToolbarCustomizer, setShowToolbarCustomizer] = useState(false);
  const [dragToolId, setDragToolId] = useState<PlayerToolbarId | null>(null);
  const abSeekCooldownRef = useRef<number>(0);
  const screenshotTimerRef = useRef<number | null>(null);
  const [nerdsInfo, setNerdsInfo] = useState({
    codec: "avc1",
    resolution: "1920x1080",
    bitrateKbps: 0,
    proxyUrl: "",
  });

  // 字幕轨道与翻译缓存状态
  const [translatedTracks, setTranslatedTracks] = useState<SubtitleMeta[]>([]);
  const [trackCuesMap, setTrackCuesMap] = useState<Record<string, SubtitleCue[]>>({});
  const [translatingLang, setTranslatingLang] = useState<CoreSubtitleLang | null>(null);
  const [bgTranslateProgress, setBgTranslateProgress] = useState<
    Record<string, { completed: number; total: number }>
  >({});
  const [showOtherSubLangs, setShowOtherSubLangs] = useState(false);

  // 空降助手跳过与撤销浮卡（使用 UUID + 区间重叠双重防死循环守卫）
  const sponsorGuardRef = useRef<SponsorSkipGuard>(new SponsorSkipGuard());
  const [, bumpSponsorGuardVersion] = useState(0);
  const lastSkipBlockLogKeyRef = useRef<string>("");
  const mutedBySponsorUuidRef = useRef<string | null>(null);
  const prevMutedBeforeSponsorRef = useRef<boolean>(false);
  const undoBannerTimerRef = useRef<number | null>(null);
  const [undoBanner, setUndoBanner] = useState<{
    segment: SponsorSegment;
    sourceLabel: string;
    detailLabel: string;
    rangeLabel: string;
    fromTime: number;
  } | null>(null);
  const [hoverSeek, setHoverSeek] = useState<{ ratio: number; time: number } | null>(null);
  const [dragSeekRatio, setDragSeekRatio] = useState<number | null>(null);
  const dragSeekRatioRef = useRef<number | null>(null);

  const effectiveRate = holdSpeedActive ?? baseRate;
  const mockDuration = useMemo(() => {
    const p = pages.find((item) => item.page === currentPage);
    return p?.duration || 180;
  }, [pages, currentPage]);

  const mockTimeRef = useRef(0);
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const effectiveRateRef = useRef(effectiveRate);
  effectiveRateRef.current = effectiveRate;
  const autoPlayNextRef = useRef(localData.settings.autoPlayNext);
  autoPlayNextRef.current = localData.settings.autoPlayNext;
  const currentPageRef = useRef(currentPage);
  currentPageRef.current = currentPage;
  const pagesLenRef = useRef(pages.length);
  pagesLenRef.current = pages.length;
  const onSelectPageRef = useRef(onSelectPage);
  onSelectPageRef.current = onSelectPage;
  const onPlaybackEndedRef = useRef(onPlaybackEnded);
  onPlaybackEndedRef.current = onPlaybackEnded;
  const endedDispatchedRef = useRef(false);
  const lastSavedBucketRef = useRef<number>(-1);
  const lastCloudReportTsRef = useRef<number>(0);
  const lastCloudReportSecRef = useRef<number>(-1);
  const resumeTimeRef = useRef<number | null>(null);
  const initialTimeAppliedKeyRef = useRef<string>("");
  const latestProgressRef = useRef({
    aid,
    cid,
    pgcEpId,
    pgcSeasonId,
    isMock,
    isLogin: Boolean(user.isLogin),
    time: 0,
  });
  latestProgressRef.current = {
    aid,
    cid,
    pgcEpId,
    pgcSeasonId,
    isMock,
    isLogin: Boolean(user.isLogin),
    time: currentTime,
  };

  const reportProgressNow = async (sec: number, force = false): Promise<void> => {
    if (isMock || !user.isLogin) return;
    if (aid <= 0 && !(pgcEpId && pgcSeasonId)) return;
    const nowMs = Date.now();
    const rounded = Math.max(0, Math.floor(sec));
    if (!force) {
      if (nowMs - lastCloudReportTsRef.current < 14500) return;
      if (rounded === lastCloudReportSecRef.current) return;
    }
    lastCloudReportTsRef.current = nowMs;
    lastCloudReportSecRef.current = rounded;
    await apiReportPlayProgress(aid, cid, rounded, isMock, pgcEpId, pgcSeasonId);
  };

  useEffect(() => {
    endedDispatchedRef.current = false;
  }, [bvid, cid, currentPage]);

  const triggerTerminalPlaybackEnded = async (finalSec: number) => {
    if (endedDispatchedRef.current) return;
    endedDispatchedRef.current = true;
    await reportProgressNow(finalSec, true);
    await onPlaybackEndedRef.current?.();
  };

  // 绑定外部时间戳空降方法
  useEffect(() => {
    if (externalSeekRef) {
      externalSeekRef.current = (sec: number) => seekTo(sec);
    }
  });

  // 全模式（普通窗口 / 小窗 / 网页全屏 / 系统全屏）鼠标静止 3 秒自动隐藏光标与控制栏
  const lastPointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const pointerInsideRef = useRef(false);
  const openPopoversRef = useRef<Set<string>>(new Set());
  const isSeekingRef = useRef(false);
  const isDraggingSubtitleRef = useRef(false);
  const contextMenuRef = useRef(contextMenu);
  contextMenuRef.current = contextMenu;
  const showPartDrawerRef = useRef(showPartDrawer);
  showPartDrawerRef.current = showPartDrawer;
  const showToolbarCustomizerRef = useRef(showToolbarCustomizer);
  showToolbarCustomizerRef.current = showToolbarCustomizer;

  const clearIdleTimer = () => {
    if (idleTimerRef.current) {
      clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  };

  const canHideIdle = () =>
    pointerInsideRef.current &&
    isPlayingRef.current &&
    openPopoversRef.current.size === 0 &&
    !isSeekingRef.current &&
    !isDraggingSubtitleRef.current &&
    !contextMenuRef.current &&
    !showPartDrawerRef.current &&
    !showToolbarCustomizerRef.current;

  const scheduleIdleHide = () => {
    clearIdleTimer();
    if (!canHideIdle()) return;
    idleTimerRef.current = setTimeout(() => {
      if (canHideIdle()) {
        setShowControls(false);
        setCursorHidden(true);
      }
    }, 3000);
  };

  const wakeInteraction = () => {
    setShowControls(true);
    setCursorHidden(false);
    scheduleIdleHide();
  };

  const handleContainerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const wasOutside = !pointerInsideRef.current;
    pointerInsideRef.current = true;
    const prev = lastPointerPosRef.current;
    // 严格过滤相同坐标的合成 mousemove/pointermove，避免隐身重排时瞬间唤醒光标；
    // 但指针从容器外重新进入属于真实交互，必须放行并重新计时
    if (!wasOutside && prev && prev.x === e.clientX && prev.y === e.clientY) {
      return;
    }
    lastPointerPosRef.current = { x: e.clientX, y: e.clientY };
    wakeInteraction();
  };

  const handleContainerPointerLeave = () => {
    pointerInsideRef.current = false;
    lastPointerPosRef.current = null;
    clearIdleTimer();
    setCursorHidden(false);
    if (isPlayingRef.current && openPopoversRef.current.size === 0) {
      setShowControls(false);
    }
  };

  const handlePopoverOpenChange = (id: string, open: boolean) => {
    if (open) {
      openPopoversRef.current.add(id);
      clearIdleTimer();
      setShowControls(true);
      setCursorHidden(false);
    } else {
      openPopoversRef.current.delete(id);
      scheduleIdleHide();
    }
  };

  useEffect(() => {
    const closeMenu = () => {
      setContextMenu(null);
      setShowToolbarCustomizer(false);
    };
    const handleBlur = () => {
      pointerInsideRef.current = false;
      lastPointerPosRef.current = null;
      clearIdleTimer();
      setCursorHidden(false);
    };
    window.addEventListener("click", closeMenu);
    window.addEventListener("blur", handleBlur);
    return () => {
      clearIdleTimer();
      window.removeEventListener("click", closeMenu);
      window.removeEventListener("blur", handleBlur);
    };
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize((prev) =>
          Math.abs(prev.width - rect.width) < 0.5 && Math.abs(prev.height - rect.height) < 0.5
            ? prev
            : { width: rect.width, height: rect.height }
        );
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!isTabActive) {
      clearIdleTimer();
      setCursorHidden(false);
    } else if (isPlaying && pointerInsideRef.current) {
      scheduleIdleHide();
    }
  }, [isTabActive, isPlaying]);

  // 多视频严格互斥仲裁：任意其他标签页开始播放时，立刻暂停当前实例
  useEffect(() => {
    if (!tabId || !activePlayingTabId || activePlayingTabId === tabId) return;
    if (isPlayingRef.current) {
      if (playMode === "mock") {
        setIsPlaying(false);
      } else if (videoRef.current && !videoRef.current.paused) {
        videoRef.current.pause();
      }
    }
  }, [activePlayingTabId, tabId, playMode]);

  // 标签页销毁或组件卸载时：立即停止播放、清理全部定时器、上报最终进度并释放播放权
  useEffect(() => {
    return () => {
      if (clickTimerRef.current) {
        window.clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
      }
      if (skipVerifyTimerRef.current) {
        window.clearTimeout(skipVerifyTimerRef.current);
        skipVerifyTimerRef.current = null;
      }
      if (undoBannerTimerRef.current) {
        window.clearTimeout(undoBannerTimerRef.current);
        undoBannerTimerRef.current = null;
      }
      if (screenshotTimerRef.current) {
        window.clearTimeout(screenshotTimerRef.current);
        screenshotTimerRef.current = null;
      }
      if (wheelHudTimerRef.current) {
        window.clearTimeout(wheelHudTimerRef.current);
        wheelHudTimerRef.current = null;
      }
      if (suppressClickTimerRef.current) {
        window.clearTimeout(suppressClickTimerRef.current);
        suppressClickTimerRef.current = null;
      }
      const snap = latestProgressRef.current;
      if (!snap.isMock && snap.isLogin && snap.time > 1 && (snap.aid > 0 || (snap.pgcEpId && snap.pgcSeasonId))) {
        void apiReportPlayProgress(snap.aid, snap.cid, snap.time, snap.isMock, snap.pgcEpId, snap.pgcSeasonId);
      }
      if (videoRef.current && !videoRef.current.paused) {
        videoRef.current.pause();
      }
      if (tabId) {
        releasePlayback(tabId);
      }
    };
  }, [tabId]);

  // 自动续播恢复 + 重置 AB 循环与跳过守卫
  useEffect(() => {
    setAbLoop({ a: null, b: null });
    sponsorGuardRef.current.reset();
    lastSkipBlockLogKeyRef.current = "";
    bumpSponsorGuardVersion((v) => v + 1);
    if (mutedBySponsorUuidRef.current) {
      mutedBySponsorUuidRef.current = null;
      setMuted(prevMutedBeforeSponsorRef.current);
      if (videoRef.current) videoRef.current.muted = prevMutedBeforeSponsorRef.current;
    }
    if (undoBannerTimerRef.current !== null) {
      window.clearTimeout(undoBannerTimerRef.current);
      undoBannerTimerRef.current = null;
    }
    setUndoBanner(null);
    const nextPartDur = pages.find((item) => item.page === currentPage)?.duration || 0;
    setDuration(nextPartDur);
    lastSavedBucketRef.current = -1;
    setVideoCandidateIdx(0);
    setAudioCandidateIdx(0);
    setMp4CandidateIdx(0);
    setFailedCodecs([]);
    resetFailoverBudget();
    setTransformState((prev) => resetVideoTransformOnSwitch(prev));
    setMoreTransformExpanded(false);
    setVideoIntrinsicSize({ width: 16, height: 9 });
    activeCodecKindRef.current = localData.settings.codecPreference;
    setPlayMode(localTaskId ? "local" : isMock ? "mock" : "dash");
    if (initialAudioOnly) {
      setAudioOnlyMode(true);
    } else if (prevInitialAudioOnlyRef.current) {
      setAudioOnlyMode(false);
    }
    prevInitialAudioOnlyRef.current = Boolean(initialAudioOnly);
    setPlaybackError(null);

    const validInitialTime =
      typeof initialTime === "number" && Number.isFinite(initialTime) && initialTime > 0
        ? initialTime
        : null;
    const initialKey = validInitialTime !== null ? `${bvid}|${cid}|${validInitialTime}` : "";
    const localSaved = localData.watchProgress[bvid];
    const cloudValid =
      cloudResumeTime !== null &&
      cloudResumeTime > 3 &&
      (localSaved?.duration ? cloudResumeTime < localSaved.duration - 5 : true);
    const localValid =
      localSaved &&
      localSaved.cid === cid &&
      localSaved.time > 3 &&
      localSaved.time < localSaved.duration - 5;

    if (validInitialTime !== null && initialTimeAppliedKeyRef.current !== initialKey) {
      initialTimeAppliedKeyRef.current = initialKey;
      mockTimeRef.current = validInitialTime;
      setCurrentTime(validInitialTime);
      resumeTimeRef.current = validInitialTime;
      showToast(`已空降至 ${formatDuration(validInitialTime)}`, "info");
    } else {
      const resumeTarget =
        validInitialTime !== null && initialTimeAppliedKeyRef.current.startsWith(`${bvid}|${cid}|`)
          ? null
          : localData.settings.autoResume && cloudValid
          ? cloudResumeTime
          : localData.settings.autoResume && localValid
          ? localSaved.time
          : null;

      if (resumeTarget !== null && resumeTarget > 3) {
        mockTimeRef.current = resumeTarget;
        setCurrentTime(resumeTarget);
        resumeTimeRef.current = resumeTarget;
        showToast(`已定位至上次观看进度 ${formatDuration(resumeTarget)}`, "info");
      } else {
        mockTimeRef.current = 0;
        setCurrentTime(0);
        resumeTimeRef.current = null;
      }
    }
  }, [bvid, cid, localTaskId, initialAudioOnly]);

  // 路由内同一视频更新 initialTime 时精准空降（仅触发一次）
  useEffect(() => {
    const validInitialTime =
      typeof initialTime === "number" && Number.isFinite(initialTime) && initialTime > 0
        ? initialTime
        : null;
    if (validInitialTime === null) return;
    const initialKey = `${bvid}|${cid}|${validInitialTime}`;
    if (initialTimeAppliedKeyRef.current === initialKey) return;
    initialTimeAppliedKeyRef.current = initialKey;
    resumeTimeRef.current = validInitialTime;
    seekTo(validInitialTime);
    showToast(`已空降至 ${formatDuration(validInitialTime)}`, "info");
  }, [bvid, cid, initialTime]);

  useEffect(() => {
    if (initialTimeAppliedKeyRef.current.startsWith(`${bvid}|${cid}|`)) return;
    if (
      cloudResumeTime &&
      cloudResumeTime > 3 &&
      localData.settings.autoResume &&
      currentTime < 2 &&
      resumeTimeRef.current === null
    ) {
      resumeTimeRef.current = cloudResumeTime;
      seekTo(cloudResumeTime);
    }
  }, [cloudResumeTime, cid, bvid]);

  useEffect(() => {
    if (localTaskId) {
      setPlayMode("local");
    } else if (isMock) {
      setPlayMode("mock");
    } else if (playUrlData) {
      setPlayMode((prev) => {
        if (prev === "mp4" && !playUrlData.dash) return "mp4";
        return playUrlData.dash ? "dash" : "mp4";
      });
    }
  }, [isMock, localTaskId, playUrlData]);

  // 合并原文字幕与本地缓存 AI 翻译轨
  const allSubtitleTracks = useMemo(() => {
    const map = new Map<string, SubtitleMeta>();
    for (const s of subtitles) map.set(s.lan, s);
    for (const t of translatedTracks) {
      if (!map.has(t.lan)) map.set(t.lan, t);
    }
    return Array.from(map.values());
  }, [subtitles, translatedTracks]);

  const resolveTrackByLangPref = (pref: string): SubtitleMeta | undefined => {
    if (!allSubtitleTracks.length) return undefined;
    const exact = allSubtitleTracks.find((t) => t.lan === pref);
    if (exact) return exact;
    const coreMatch = allSubtitleTracks.find(
      (t) => classifyCoreLang(t.lan) === pref && !t.isTranslated
    );
    if (coreMatch) return coreMatch;
    return allSubtitleTracks.find((t) => classifyCoreLang(t.lan) === pref);
  };

  const primaryTrack =
    resolveTrackByLangPref(localData.subtitleConfig.primaryLang) || allSubtitleTracks[0];
  const secondaryTrack = localData.subtitleConfig.dualMode
    ? resolveTrackByLangPref(localData.subtitleConfig.secondaryLang)
    : undefined;

  // 进入新 cid 时拉取本地已缓存翻译轨
  useEffect(() => {
    setTrackCuesMap({});
    setTranslatedTracks([]);
    setBgTranslateProgress({});
    if (!cid) return;
    let active = true;
    apiGetCachedTranslatedSubtitles(cid, isMock)
      .then((cached) => {
        if (!active || !cached.length) return;
        setTranslatedTracks(cached);
        setTrackCuesMap((prev) => {
          const next = { ...prev };
          for (const t of cached) {
            if (t.cues?.length) next[t.lan] = t.cues;
          }
          return next;
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [cid, isMock]);

  // 订阅后台字幕小批次并发翻译进度事件，增量热更新到播放器
  useEffect(() => {
    if (!cid) return;
    let disposed = false;
    let unlistenFn: (() => void) | null = null;
    void apiListenSubtitleTranslationProgress((evt) => {
      if (disposed || evt.cid !== cid) return;
      const lan = `ai-trans-${evt.targetLang}`;
      setTranslatedTracks((prev) => {
        const existing = prev.find((t) => t.lan === lan);
        const nextItem: SubtitleMeta = {
          id: existing?.id ?? 95000 + (evt.targetLang.charCodeAt(0) || 1),
          lan,
          lan_doc: evt.lanDoc,
          subtitle_url: `cached://${evt.cid}/${evt.srcLang}/${evt.targetLang}`,
          isTranslated: true,
          sourceLang: evt.srcLang,
          cues: evt.cues,
          completedBatches: evt.completedBatches,
          totalBatches: evt.totalBatches,
          isComplete: evt.isComplete,
        };
        return [...prev.filter((t) => t.lan !== lan), nextItem];
      });
      if (evt.cues?.length) {
        setTrackCuesMap((prev) => ({ ...prev, [lan]: evt.cues }));
      }
      const finished =
        evt.isComplete || evt.completedBatches + evt.failedBatches >= evt.totalBatches;
      if (finished) {
        setBgTranslateProgress((prev) => {
          if (!(lan in prev)) return prev;
          const next = { ...prev };
          delete next[lan];
          return next;
        });
        if (evt.isComplete) {
          showToast(`已补全并缓存 ${evt.lanDoc}`, "success");
        } else if (evt.failedBatches > 0) {
          showToast(
            `${evt.lanDoc} 有 ${evt.failedBatches} 个片段翻译失败，可点击继续补全`,
            "info"
          );
        }
      } else {
        setBgTranslateProgress((prev) => ({
          ...prev,
          [lan]: { completed: evt.completedBatches, total: evt.totalBatches },
        }));
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlistenFn = fn;
    });
    return () => {
      disposed = true;
      if (unlistenFn) unlistenFn();
    };
  }, [cid]);

  const playerMountedRef = useRef(true);
  useEffect(() => {
    playerMountedRef.current = true;
    return () => {
      playerMountedRef.current = false;
    };
  }, []);
  const latestCidRef = useRef(cid);
  latestCidRef.current = cid;
  const loadedTrackCuesRef = useRef<Map<string, SubtitleCue[]>>(new Map());
  const inFlightTrackKeysRef = useRef<Set<string>>(new Set());

  // 切换分 P / 视频时重置已加载与在途轨道记录，防止旧视频同语言字幕串轨
  useEffect(() => {
    loadedTrackCuesRef.current.clear();
    inFlightTrackKeysRef.current.clear();
  }, [cid]);

  // 按需加载主轨与副轨字幕 JSON（内联 cues 按引用变更同步更新；远端请求按 cid 隔离避免双轨切换丢轨）
  useEffect(() => {
    const reqCid = cid;
    const targets = [primaryTrack, secondaryTrack].filter(
      (t): t is SubtitleMeta => Boolean(t)
    );
    for (const track of targets) {
      const key = `${reqCid}:${track.lan}`;
      if (track.cues && track.cues.length > 0) {
        if (loadedTrackCuesRef.current.get(key) !== track.cues) {
          loadedTrackCuesRef.current.set(key, track.cues);
          setTrackCuesMap((prev) => ({ ...prev, [track.lan]: track.cues! }));
        }
        continue;
      }
      if (loadedTrackCuesRef.current.has(key) || inFlightTrackKeysRef.current.has(key)) continue;
      if (
        !track.subtitle_url ||
        track.subtitle_url.startsWith("whisper://") ||
        track.subtitle_url.startsWith("cached://")
      ) {
        continue;
      }
      inFlightTrackKeysRef.current.add(key);
      apiFetchSubtitleJson(track.subtitle_url, proxyInfo, isMock)
        .then((cues) => {
          inFlightTrackKeysRef.current.delete(key);
          if (!playerMountedRef.current || latestCidRef.current !== reqCid) return;
          loadedTrackCuesRef.current.set(key, cues);
          setTrackCuesMap((prev) => ({ ...prev, [track.lan]: cues }));
        })
        .catch(() => {
          inFlightTrackKeysRef.current.delete(key);
        });
    }
  }, [
    cid,
    primaryTrack?.lan,
    primaryTrack?.cues,
    primaryTrack?.subtitle_url,
    secondaryTrack?.lan,
    secondaryTrack?.cues,
    secondaryTrack?.subtitle_url,
    proxyInfo,
    isMock,
  ]);

  // 暴露给「喂给 AI」按钮：捕获当前帧 PNG bytes 与当前已加载字幕快照
  useEffect(() => {
    if (captureFrameRef) {
      captureFrameRef.current = async () => {
        const sourceEl = playMode === "mock" ? mockCanvasRef.current : videoRef.current;
        if (!sourceEl) return null;
        const w =
          sourceEl instanceof HTMLVideoElement
            ? sourceEl.videoWidth || 0
            : sourceEl.width;
        const h =
          sourceEl instanceof HTMLVideoElement
            ? sourceEl.videoHeight || 0
            : sourceEl.height;
        if (w <= 0 || h <= 0) return null;
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        try {
          ctx.drawImage(sourceEl, 0, 0, w, h);
          const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob((b) => resolve(b), "image/png")
          );
          if (!blob) return null;
          return new Uint8Array(await blob.arrayBuffer());
        } catch {
          return null;
        }
      };
    }
    if (subtitleSnapshotRef) {
      subtitleSnapshotRef.current = () => {
        const zhTrack = resolveTrackByLangPref("zh") || primaryTrack || allSubtitleTracks[0];
        if (!zhTrack) return null;
        const cues = trackCuesMap[zhTrack.lan] || zhTrack.cues;
        if (!cues || !cues.length) return null;
        return { langLabel: zhTrack.lan_doc, cues };
      };
    }
  });

  const handleTranslateMissingLang = async (targetLang: CoreSubtitleLang) => {
    const sourceTrack =
      allSubtitleTracks.find((t) => !t.isTranslated && classifyCoreLang(t.lan) !== targetLang) ||
      allSubtitleTracks.find((t) => !t.isTranslated) ||
      allSubtitleTracks[0];
    if (!sourceTrack) {
      showToast("当前视频无可用原文字幕，无法发起 AI 翻译", "info");
      return;
    }
    const reqCid = cid;
    setTranslatingLang(targetLang);
    try {
      let srcCues = trackCuesMap[sourceTrack.lan] || sourceTrack.cues;
      if (!srcCues?.length) {
        srcCues = await apiFetchSubtitleJson(sourceTrack.subtitle_url, proxyInfo, isMock);
        if (latestCidRef.current !== reqCid) return;
        setTrackCuesMap((prev) => ({ ...prev, [sourceTrack.lan]: srcCues! }));
      }
      if (!srcCues.length) {
        showToast("原文字幕内容为空", "error");
        return;
      }
      const playSec =
        playMode === "mock"
          ? mockTimeRef.current
          : videoRef.current?.currentTime ?? currentTime;
      const generated = await apiTranslateSubtitleTrack(
        {
          cid: reqCid,
          srcLang: sourceTrack.lan,
          targetLang,
          cues: srcCues,
          currentTime: playSec,
          baseUrl: localData.settings.subtitleTranslateBaseUrl,
          apiKey: localData.settings.subtitleTranslateApiKey,
          model: localData.settings.subtitleTranslateModel,
        },
        isMock
      );
      if (latestCidRef.current !== reqCid) return;
      setTranslatedTracks((prev) => [
        ...prev.filter((t) => t.lan !== generated.lan),
        generated,
      ]);
      if (generated.cues) {
        setTrackCuesMap((prev) => ({ ...prev, [generated.lan]: generated.cues! }));
      }
      if (localData.subtitleConfig.dualMode) {
        updateSubtitleConfig({ enabled: true, secondaryLang: generated.lan });
      } else {
        updateSubtitleConfig({ enabled: true, primaryLang: generated.lan });
      }
      if (generated.isComplete === false && (generated.totalBatches || 1) > 1) {
        const done = generated.completedBatches || 1;
        const total = generated.totalBatches || 1;
        setBgTranslateProgress((prev) => ({
          ...prev,
          [generated.lan]: { completed: done, total },
        }));
        showToast(
          `已优先译出当前片段，剩余片段后台静默补全中 (${done}/${total})`,
          "success"
        );
      } else {
        showToast(`已生成并缓存 ${generated.lan_doc}`, "success");
      }
    } catch (e: any) {
      showToast(String(e?.message || e), "error");
    } finally {
      setTranslatingLang(null);
    }
  };

  // 缓冲停滞二次看门狗（8 秒）：解决假首帧/onWaiting 死锁，防止卡在 00:00 无限转圈
  useEffect(() => {
    if (!isBuffering) {
      setBufferingStalled(false);
      return;
    }
    if (playMode === "mock" || playMode === "local" || playbackError || !proxyInfo) {
      return;
    }
    const videoEl = videoRef.current;
    const startTime = videoEl?.currentTime ?? 0;
    const timer = window.setTimeout(() => {
      const v = videoRef.current;
      if (!v) return;
      if (v.paused && v.readyState >= 2) return;
      const progressed = Math.abs((v.currentTime || 0) - startTime) >= 0.05;
      if (progressed) return;

      const safeHost = extractSafeHost(activeTrackMetaRef.current.videoHost) || activeTrackMetaRef.current.videoHost || "";
      setBufferingStalled(true);
      useAppStore.getState().setLastPlaybackSnapshot({
        source: "video",
        playMode,
        codec: activeCodecKindRef.current,
        quality: activeQuality,
        host: safeHost,
        hasFrame: v.videoWidth > 0,
        isBuffering: true,
        readyState: v.readyState,
        networkState: v.networkState,
        videoWidth: v.videoWidth,
        videoHeight: v.videoHeight,
        bufferedSec:
          v.buffered.length > 0
            ? Math.max(
                0,
                Number(
                  (v.buffered.end(v.buffered.length - 1) - (v.currentTime || 0)).toFixed(1)
                )
              )
            : 0,
        videoChunks: videoChunksLoadedRef.current,
        audioChunks: audioChunksLoadedRef.current,
        mseSupport: formatMseSupport(probeEnvironmentCodecSupport()),
        updatedAtSecs: Math.floor(Date.now() / 1000),
      });
      useAppStore
        .getState()
        .recordFrontendPlaybackError(
          "player_stall",
          `mode=${playMode} codec=${activeCodecKindRef.current} host=${safeHost || "-"} ready=${v.readyState} net=${v.networkState} ct=${(v.currentTime || 0).toFixed(1)} size=${v.videoWidth}x${v.videoHeight}`
        );

      if (playMode === "dash" && (v.currentTime || 0) < 1 && handlePlaybackFailureRef.current) {
        // 统一走 classifyPlaybackError -> decideNextFailoverStep 决策器，避免双看门狗竞态直切 MP4
        const info = classifyPlaybackError({
          source: "timeout",
          activeVideoHost: activeTrackMetaRef.current.videoHost,
          activeAudioHost: activeTrackMetaRef.current.audioHost,
          activeCodecKind: activeCodecKindRef.current,
          hasBufferedData: v.buffered.length > 0 && v.buffered.end(0) > 0,
          videoChunksLoaded: videoChunksLoadedRef.current,
          audioChunksLoaded: audioChunksLoadedRef.current,
        });
        handlePlaybackFailureRef.current(info);
      }
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [isBuffering, playMode, playbackError, proxyInfo, retryNonce, activeQuality, playUrlData]);

  // 播放接口本身报错时立即结束无限缓冲并展示可视化诊断（含刷新 playurl 失败场景）
  useEffect(() => {
    if (localTaskId || isMock || playMode === "mock" || playMode === "local") return;
    if (playUrlError) {
      if (dashPlayerRef.current) {
        dashPlayerRef.current.reset();
        dashPlayerRef.current = null;
      }
      const info = classifyPlaybackError({
        source: "playurl",
        rawMessage: playUrlError,
      });
      setIsBuffering(false);
      setHasFrame(false);
      setPlaybackError(info);
      const videoEl = videoRef.current;
      const safeHost = extractSafeHost(info.failedHost) || activeTrackMetaRef.current.videoHost || "";
      useAppStore.getState().setLastPlaybackSnapshot({
        source: "video",
        playMode,
        codec: activeCodecKindRef.current,
        quality: activeQuality,
        host: safeHost,
        hasFrame: false,
        isBuffering: false,
        readyState: videoEl?.readyState ?? 0,
        networkState: videoEl?.networkState ?? 0,
        videoWidth: videoEl?.videoWidth ?? 0,
        videoHeight: videoEl?.videoHeight ?? 0,
        bufferedSec:
          videoEl && videoEl.buffered.length > 0
            ? Math.max(
                0,
                Number(
                  (videoEl.buffered.end(videoEl.buffered.length - 1) - (videoEl.currentTime || 0)).toFixed(1)
                )
              )
            : 0,
        videoChunks: videoChunksLoadedRef.current,
        audioChunks: audioChunksLoadedRef.current,
        mseSupport: formatMseSupport(probeEnvironmentCodecSupport()),
        updatedAtSecs: Math.floor(Date.now() / 1000),
      });
      useAppStore
        .getState()
        .recordFrontendPlaybackError(
          "player_playurl",
          `mode=${playMode} codec=${activeCodecKindRef.current} host=${safeHost || "-"} label=${info.label} detail=${info.detail}`
        );
    }
  }, [playUrlError, localTaskId, isMock, playMode]);

  // Web Audio 300% 增益 + 防炸耳 + 人声/音乐/影院预设 + 单声道合并（默认 100% + 关闭 + 立体声时零开销直通）
  useEffect(() => {
    if (playMode === "mock") return;
    const res = applyAudioEnhancement(videoRef.current, {
      gain: audioGain,
      preset: audioPreset,
      mono: audioMono,
    });
    setAudioDegraded(res.degraded);
    if (res.degraded && !audioDegradeToastShownRef.current) {
      audioDegradeToastShownRef.current = true;
      showToast("当前环境不支持 Web Audio 增强，已回退原生音频", "info");
    }
  }, [audioGain, audioPreset, audioMono, playMode]);

  useEffect(() => {
    if (!miniFloating) {
      miniDragRef.current = null;
      setMiniDragPos(null);
      setIsDraggingMini(false);
      return;
    }
    const onResize = () => setViewportTick((v) => v + 1);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [miniFloating]);

  const pauseForSleepTimer = (message: string) => {
    if (playMode === "mock") {
      setIsPlaying(false);
      void reportProgressNow(mockTimeRef.current, true);
    } else if (videoRef.current && !videoRef.current.paused) {
      videoRef.current.pause();
    }
    setSleepTimer(DEFAULT_SLEEP_TIMER_STATE);
    showToast(message, "info");
  };

  // 睡眠定时倒计时检查（到时自动暂停播放，不强退进程）
  useEffect(() => {
    if (sleepTimer.mode === "off" || sleepTimer.mode === "end-of-episode") return;
    setSleepNowMs(Date.now());
    const timer = window.setInterval(() => {
      const now = Date.now();
      setSleepNowMs(now);
      if (isSleepTimerExpired(sleepTimerRef.current, now)) {
        window.clearInterval(timer);
        pauseForSleepTimer("睡眠定时已到，已自动暂停播放");
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sleepTimer.mode, sleepTimer.targetEndAtMs, playMode]);

  const handleSelectSleepTimer = (mode: SleepTimerMode) => {
    const now = Date.now();
    setSleepNowMs(now);
    const next = createSleepTimerState(mode, now);
    setSleepTimer(next);
    if (mode === "off") {
      showToast("已取消睡眠定时", "info");
    } else if (mode === "end-of-episode") {
      showToast("已设置：播完当前集自动暂停", "success");
    } else {
      const opt = SLEEP_TIMER_OPTIONS.find((item) => item.id === mode);
      showToast(`睡眠定时已开启：${opt?.label || mode}后自动暂停`, "success");
    }
  };

  const sleepTimerBadge = formatSleepTimerBadge(sleepTimer, sleepNowMs);

  // 真实模式：DASH MPD 双轨候选池 / MP4 兜底 / 本地离线流挂载
  useEffect(() => {
    if (playMode === "mock") return;
    const videoEl = videoRef.current;
    if (!proxyInfo) {
      if (proxyReady) {
        setIsBuffering(false);
        setHasFrame(false);
        setBufferingDetail(null);
      }
      return;
    }
    if (!videoEl) return;

    const mySession = ++sessionSeqRef.current;
    let disposed = false;
    let failureHandled = false;
    let firstFrameReported = false;
    let cleanupMpd: (() => void) | null = null;
    let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
    let nativeErrHandler: (() => void) | null = null;

    const mseSupportText = formatMseSupport(probeEnvironmentCodecSupport());
    const computeBufferedSec = (): number => {
      try {
        const ranges = videoEl.buffered;
        if (!ranges || ranges.length === 0) return 0;
        const ct = videoEl.currentTime || 0;
        for (let i = 0; i < ranges.length; i++) {
          const s = ranges.start(i);
          const e = ranges.end(i);
          if (ct >= s && ct <= e) return Math.max(0, e - ct);
        }
        return Math.max(0, ranges.end(ranges.length - 1) - ct);
      } catch {
        return 0;
      }
    };
    const reportSnapshot = (opts: {
      hasFrame: boolean;
      isBuffering: boolean;
      host?: string;
      codec?: string;
    }) => {
      const rawHost = opts.host ?? activeTrackMetaRef.current.videoHost;
      const safeHost = extractSafeHost(rawHost) || rawHost || "";
      useAppStore.getState().setLastPlaybackSnapshot({
        source: "video",
        playMode,
        codec: opts.codec || activeCodecKindRef.current,
        quality: activeQuality,
        host: safeHost,
        hasFrame: opts.hasFrame,
        isBuffering: opts.isBuffering,
        readyState: videoEl.readyState,
        networkState: videoEl.networkState,
        videoWidth: videoEl.videoWidth,
        videoHeight: videoEl.videoHeight,
        bufferedSec: computeBufferedSec(),
        videoChunks: videoChunksLoadedRef.current,
        audioChunks: audioChunksLoadedRef.current,
        mseSupport: mseSupportText,
        updatedAtSecs: Math.floor(Date.now() / 1000),
      });
    };

    videoChunksLoadedRef.current = 0;
    audioChunksLoadedRef.current = 0;

    if (playUrlError && playMode !== "local") {
      setIsBuffering(false);
      setHasFrame(false);
      setBufferingDetail(null);
      setPlaybackError(
        classifyPlaybackError({ source: "playurl", rawMessage: playUrlError })
      );
      return;
    }

    setHasFrame(false);
    setIsBuffering(true);
    setBufferingStalled(false);
    setPlaybackError(null);

    if (dashPlayerRef.current) {
      dashPlayerRef.current.reset();
      dashPlayerRef.current = null;
    }

    const mp4Candidates = sortAndDedupeDurlUrls([
      ...(playUrlData?.fallback_durl || []),
      ...(playUrlData?.durl || []),
    ]);
    const hasAvc = hasPlayableAvcStream(playUrlData);
    activeTrackMetaRef.current.mp4CandidateCount = mp4Candidates.length;
    activeTrackMetaRef.current.hasAvcFallback = hasAvc;

    const clearWatchdog = () => {
      if (watchdogTimer) {
        clearTimeout(watchdogTimer);
        watchdogTimer = null;
      }
    };

    const restorePos = () => {
      if (disposed || sessionSeqRef.current !== mySession) return;
      if (Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
        setDuration(videoEl.duration);
      }
      if (resumeTimeRef.current !== null && resumeTimeRef.current > 0) {
        videoEl.currentTime = resumeTimeRef.current;
        resumeTimeRef.current = null;
      }
      const frameReady = videoEl.videoWidth > 0 || videoEl.readyState >= 2;
      if (frameReady) {
        clearWatchdog();
        consecutiveNetFailRef.current = 0;
        setHasFrame(true);
        setIsBuffering(false);
        setBufferingDetail(null);
        setPlaybackError(null);
        if (!firstFrameReported) {
          firstFrameReported = true;
          reportSnapshot({ hasFrame: true, isBuffering: false });
        }
      }
    };
    const onFirstFrame = () => {
      if (disposed || sessionSeqRef.current !== mySession) return;
      if (videoEl.videoWidth > 0 || videoEl.readyState >= 2) {
        clearWatchdog();
        consecutiveNetFailRef.current = 0;
        setHasFrame(true);
        setIsBuffering(false);
        setBufferingDetail(null);
        setPlaybackError(null);
        if (!firstFrameReported) {
          firstFrameReported = true;
          reportSnapshot({ hasFrame: true, isBuffering: false });
        }
      }
    };
    videoEl.addEventListener("loadedmetadata", restorePos, { once: true });
    videoEl.addEventListener("loadeddata", onFirstFrame);
    videoEl.addEventListener("playing", onFirstFrame);

    const handlePlaybackFailure = (info: PlaybackErrorInfo) => {
      if (disposed || failureHandled || sessionSeqRef.current !== mySession) return;
      failureHandled = true;
      clearWatchdog();

      const failedHostSafe =
        extractSafeHost(info.failedHost) || info.failedHost || activeTrackMetaRef.current.videoHost || "";
      reportSnapshot({
        hasFrame: false,
        isBuffering: false,
        host: failedHostSafe,
      });
      useAppStore
        .getState()
        .recordFrontendPlaybackError(
          `player_${info.category}`,
          `mode=${playMode} codec=${activeCodecKindRef.current} host=${failedHostSafe || "-"} ready=${videoEl.readyState} size=${videoEl.videoWidth}x${videoEl.videoHeight} label=${info.label} detail=${info.detail}`
        );

      if (videoEl.currentTime > 3 && resumeTimeRef.current === null) {
        resumeTimeRef.current = videoEl.currentTime;
      }

      if (info.isAuthExpired) sawAuthErrorRef.current = true;
      else sawNonAuthErrorRef.current = true;

      const isNetFail =
        info.category === "tls" ||
        info.category === "network" ||
        info.category === "timeout";
      const prevConsecutiveNet = consecutiveNetFailRef.current;
      consecutiveNetFailRef.current = isNetFail ? prevConsecutiveNet + 1 : 0;
      const isOfficialHost = activeTrackMetaRef.current.videoHost
        ? classifyCdnHostPriority(`https://${activeTrackMetaRef.current.videoHost}/`).isOfficialMirror
        : false;

      const decision = decideNextFailoverStep(
        {
          playMode,
          activeCodecKind: activeCodecKindRef.current,
          failedCodecs,
          hasAvcFallback: activeTrackMetaRef.current.hasAvcFallback,
          videoCandidateIdx,
          videoCandidateCount: activeTrackMetaRef.current.videoCandidateCount,
          audioCandidateIdx,
          audioCandidateCount: activeTrackMetaRef.current.audioCandidateCount,
          mp4CandidateIdx,
          mp4CandidateCount: activeTrackMetaRef.current.mp4CandidateCount,
          playUrlRefreshCount: playUrlRefreshCountRef.current,
          canRefreshPlayUrl: Boolean(onRefreshPlayUrlRef.current),
          totalAttempts: totalFailoverAttemptsRef.current,
          sawAuthError: sawAuthErrorRef.current,
          sawNonAuthError: sawNonAuthErrorRef.current,
          consecutiveNetworkFailures: prevConsecutiveNet,
          currentVideoHostIsOfficial: isOfficialHost,
        },
        info
      );

      if (decision.action === "fatal") {
        setIsBuffering(false);
        setHasFrame(false);
        setBufferingDetail(null);
        setPlaybackError(decision.error);
        if (dashPlayerRef.current) {
          dashPlayerRef.current.reset();
          dashPlayerRef.current = null;
        }
        return;
      }

      totalFailoverAttemptsRef.current += 1;

      if (decision.action === "fallback_h264") {
        setFailedCodecs(decision.excludeCodecs);
        setVideoCandidateIdx(0);
        setAudioCandidateIdx(0);
        sawAuthErrorRef.current = false;
        sawNonAuthErrorRef.current = false;
        consecutiveNetFailRef.current = 0;
        showToast(decision.toast, "info");
        return;
      }

      if (decision.action === "switch_dash_candidate") {
        setVideoCandidateIdx(decision.nextVideoIdx);
        setAudioCandidateIdx(decision.nextAudioIdx);
        return;
      }

      if (decision.action === "refresh_playurl") {
        if (dashPlayerRef.current) {
          dashPlayerRef.current.reset();
          dashPlayerRef.current = null;
        }
        playUrlRefreshCountRef.current += 1;
        setVideoCandidateIdx(0);
        setAudioCandidateIdx(0);
        setMp4CandidateIdx(0);
        sawAuthErrorRef.current = false;
        sawNonAuthErrorRef.current = false;
        showToast(decision.toast, "info");
        void onRefreshPlayUrlRef.current?.();
        return;
      }

      if (decision.action === "switch_to_mp4") {
        setPlayMode("mp4");
        setMp4CandidateIdx(decision.nextMp4Idx);
        showToast(decision.toast, "info");
        return;
      }

      if (decision.action === "switch_mp4_candidate") {
        setMp4CandidateIdx(decision.nextMp4Idx);
      }
    };
    handlePlaybackFailureRef.current = handlePlaybackFailure;

    const bindNativeError = () => {
      nativeErrHandler = () => {
        const err = videoEl.error;
        if (!err) return;
        const info = classifyPlaybackError({
          source: "native",
          nativeErrorCode: err.code,
          nativeErrorMessage: err.message,
          activeVideoHost: activeTrackMetaRef.current.videoHost,
          activeAudioHost: activeTrackMetaRef.current.audioHost,
          activeCodecKind: activeCodecKindRef.current,
        });
        handlePlaybackFailure(info);
      };
      videoEl.addEventListener("error", nativeErrHandler);
    };

    const startFirstFrameWatchdog = () => {
      watchdogTimer = setTimeout(() => {
        if (disposed || sessionSeqRef.current !== mySession) return;
        if (videoEl.videoWidth === 0 || videoEl.readyState < 2) {
          const hasBuf = videoEl.buffered.length > 0 && videoEl.buffered.end(0) > 0;
          const info = classifyPlaybackError({
            source: "timeout",
            activeVideoHost: activeTrackMetaRef.current.videoHost,
            activeAudioHost: activeTrackMetaRef.current.audioHost,
            activeCodecKind: activeCodecKindRef.current,
            videoChunksLoaded: videoChunksLoadedRef.current,
            audioChunksLoaded: audioChunksLoadedRef.current,
            hasBufferedData: hasBuf,
          });
          handlePlaybackFailure(info);
        }
      }, STARTUP_TIMEOUT_MS);
    };

    if (playMode === "local" && localTaskId) {
      const localUrl = getLocalFileStreamUrl(localTaskId, proxyInfo);
      activeTrackMetaRef.current = {
        videoHost: "127.0.0.1",
        audioHost: "",
        videoCandidateCount: 1,
        audioCandidateCount: 0,
        mp4CandidateCount: 0,
        hasAvcFallback: false,
      };
      videoEl.src = localUrl;
      bindNativeError();
      setNerdsInfo({
        codec: initialAudioOnly ? "M4A (Local Audio)" : "MP4 (Local)",
        resolution: initialAudioOnly ? "纯音频离线缓存" : "离线缓存",
        bitrateKbps: 0,
        proxyUrl: localUrl,
      });
      reportSnapshot({
        hasFrame: false,
        isBuffering: true,
        host: "127.0.0.1",
        codec: "local",
      });
      void videoEl.play().catch(() => {});
    } else if (playMode === "dash" && playUrlData?.dash) {
      if (videoEl.getAttribute("src")) {
        videoEl.removeAttribute("src");
        videoEl.load();
      }
      const mpdResult = buildDashMpdBlobUrl(
        playUrlData,
        proxyInfo,
        activeQuality,
        localData.settings.codecPreference,
        0,
        {
          excludeCodecs: failedCodecs,
          audioQualityPreference: localData.settings.audioQualityPreference,
          videoCandidateIndex: videoCandidateIdx,
          audioCandidateIndex: audioCandidateIdx,
        }
      );
      if (mpdResult) {
        cleanupMpd = mpdResult.cleanup;
        activeCodecKindRef.current = mpdResult.codecKind;
        activeTrackMetaRef.current = {
          videoHost: mpdResult.videoHost,
          audioHost: mpdResult.audioHost,
          videoCandidateCount: mpdResult.videoCandidateCount,
          audioCandidateCount: mpdResult.audioCandidateCount,
          mp4CandidateCount: mp4Candidates.length,
          hasAvcFallback: hasAvc,
        };
        setActiveQuality(mpdResult.activeQuality);
        const codecLabel =
          mpdResult.codecKind === "avc"
            ? "H.264"
            : mpdResult.codecKind === "hevc"
            ? "HEVC"
            : "AV1";
        setBufferingDetail({
          attempt: mpdResult.videoCandidateIndex + 1,
          total: mpdResult.videoCandidateCount,
          host: mpdResult.videoHost,
          codecLabel,
        });
        setNerdsInfo({
          codec: mpdResult.codec,
          resolution: `${mpdResult.width}x${mpdResult.height}`,
          bitrateKbps: Math.round(mpdResult.bandwidth / 1000),
          proxyUrl: mpdResult.videoStreamUrl,
        });

        const player = dashjs.MediaPlayer().create();
        player.updateSettings({
          streaming: {
            buffer: { fastSwitchEnabled: true },
            retryAttempts: { MPD: 1, MediaSegment: 1 },
          },
        });
        player.on(dashjs.MediaPlayer.events.FRAGMENT_LOADING_COMPLETED, (ev: any) => {
          if (disposed || sessionSeqRef.current !== mySession) return;
          const mType = String(ev?.request?.mediaType || "").toLowerCase();
          if (mType === "audio") audioChunksLoadedRef.current += 1;
          else if (mType === "video") videoChunksLoadedRef.current += 1;
        });
        player.on(dashjs.MediaPlayer.events.ERROR, (ev: any) => {
          const info = classifyPlaybackError({
            source: "dash",
            event: ev,
            activeVideoHost: mpdResult.videoHost,
            activeAudioHost: mpdResult.audioHost,
            activeCodecKind: mpdResult.codecKind,
          });
          handlePlaybackFailure(info);
        });
        player.initialize(videoEl, mpdResult.mpdUrl, true);
        dashPlayerRef.current = player;
        reportSnapshot({
          hasFrame: false,
          isBuffering: true,
          host: mpdResult.videoHost,
          codec: mpdResult.codecKind,
        });

        bindNativeError();
        startFirstFrameWatchdog();
      } else {
        handlePlaybackFailure(
          classifyPlaybackError({
            source: "empty",
            rawMessage: "当前编码不受本机 MediaSource 支持或缺少 SegmentBase",
            activeCodecKind: activeCodecKindRef.current,
          })
        );
      }
    } else if (playMode === "mp4" && mp4Candidates.length > 0) {
      const clampedIdx = Math.max(0, Math.min(mp4CandidateIdx, mp4Candidates.length - 1));
      const mp4Url = mp4Candidates[clampedIdx];
      const proxied = getProxyStreamUrl(mp4Url, proxyInfo);
      const mp4Host = extractSafeHost(mp4Url);
      activeTrackMetaRef.current = {
        videoHost: mp4Host,
        audioHost: "",
        videoCandidateCount: 0,
        audioCandidateCount: 0,
        mp4CandidateCount: mp4Candidates.length,
        hasAvcFallback: false,
      };
      setBufferingDetail({
        attempt: clampedIdx + 1,
        total: mp4Candidates.length,
        host: mp4Host,
        codecLabel: "MP4 兜底",
      });
      videoEl.src = proxied;
      bindNativeError();
      startFirstFrameWatchdog();
      setNerdsInfo({
        codec: "MP4 Fallback",
        resolution: QUALITY_LABELS[activeQuality] || "720P",
        bitrateKbps: 0,
        proxyUrl: proxied,
      });
      reportSnapshot({
        hasFrame: false,
        isBuffering: true,
        host: mp4Host,
        codec: "mp4",
      });
      void videoEl.play().catch((err: any) => {
        if (err?.name === "NotAllowedError") {
          videoEl.muted = true;
          setMuted(true);
          void videoEl.play().catch(() => {});
        }
      });
    } else if (playUrlData) {
      setIsBuffering(false);
      setHasFrame(false);
      const emptyInfo = classifyPlaybackError({
        source: "empty",
        rawMessage: "接口未返回可用的 DASH 或 MP4 播放地址",
      });
      setPlaybackError(emptyInfo);
      reportSnapshot({ hasFrame: false, isBuffering: false });
      useAppStore
        .getState()
        .recordFrontendPlaybackError(
          "player_empty",
          `mode=${playMode} codec=${activeCodecKindRef.current} host=- label=${emptyInfo.label} detail=${emptyInfo.detail}`
        );
    }

    return () => {
      disposed = true;
      clearWatchdog();
      videoEl.removeEventListener("loadedmetadata", restorePos);
      videoEl.removeEventListener("loadeddata", onFirstFrame);
      videoEl.removeEventListener("playing", onFirstFrame);
      if (nativeErrHandler) {
        videoEl.removeEventListener("error", nativeErrHandler);
      }
      if (dashPlayerRef.current) {
        dashPlayerRef.current.reset();
        dashPlayerRef.current = null;
      }
      if (cleanupMpd) cleanupMpd();
      handlePlaybackFailureRef.current = null;
    };
  }, [
    playMode,
    playUrlData,
    playUrlError,
    proxyInfo,
    proxyReady,
    activeQuality,
    localData.settings.codecPreference,
    localData.settings.audioQualityPreference,
    failedCodecs,
    videoCandidateIdx,
    audioCandidateIdx,
    mp4CandidateIdx,
    retryNonce,
    cid,
    localTaskId,
  ]);

  // Mock 沙盒初始化与 60fps 演示渲染
  useEffect(() => {
    if (playMode !== "mock") return;
    setDuration(mockDuration);
    setBufferedEnd(Math.min(mockDuration, mockTimeRef.current + 45));
    setHasFrame(true);
    setIsBuffering(false);
    setIsPlaying(true);
    if (tabId) claimPlayback(tabId);
    setNerdsInfo({
      codec: `${localData.settings.codecPreference.toUpperCase()} (Sandbox)`,
      resolution: "1920x1080@60",
      bitrateKbps: 4850,
      proxyUrl: "mock://127.0.0.1/stream",
    });
  }, [playMode, cid, mockDuration, localData.settings.codecPreference]);

  useEffect(() => {
    if (playMode !== "mock") return;
    let raf = 0;
    let lastTs = performance.now();
    let lastUiSyncTs = performance.now();

    const drawMockFrame = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;

      if (isPlayingRef.current) {
        const nextT = Math.min(mockDuration, mockTimeRef.current + dt * effectiveRateRef.current);
        mockTimeRef.current = nextT;
        if (nextT >= mockDuration) {
          setCurrentTime(nextT);
          if (sleepTimerRef.current.mode === "end-of-episode") {
            setIsPlaying(false);
            void reportProgressNow(mockDuration, true);
            setSleepTimer(DEFAULT_SLEEP_TIMER_STATE);
            showToast("当前集已播完，睡眠定时已自动暂停播放", "info");
          } else if (localData.settings.loopPlay) {
            mockTimeRef.current = 0;
            endedDispatchedRef.current = false;
          } else {
            setIsPlaying(false);
            if (autoPlayNextRef.current && currentPageRef.current < pagesLenRef.current) {
              onSelectPageRef.current(currentPageRef.current + 1);
            } else {
              void triggerTerminalPlaybackEnded(mockDuration);
            }
          }
        }
      }

      if (now - lastUiSyncTs >= 100) {
        lastUiSyncTs = now;
        const synced = mockTimeRef.current;
        setCurrentTime(synced);
        setBufferedEnd(Math.min(mockDuration, synced + 45));
      }

      const canvas = mockCanvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          const t = mockTimeRef.current;
          const grad = ctx.createLinearGradient(0, 0, w, h);
          grad.addColorStop(0, "#101828");
          grad.addColorStop(0.5, "#1E293B");
          grad.addColorStop(1, "#31102F");
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, w, h);

          const phase = t * 1.8;
          ctx.strokeStyle = "rgba(251, 114, 153, 0.35)";
          ctx.lineWidth = 2;
          ctx.beginPath();
          for (let x = 0; x <= w; x += 16) {
            const y = h * 0.62 + Math.sin(x * 0.015 + phase) * 24 + Math.cos(x * 0.008 - phase) * 14;
            if (x === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();

          ctx.fillStyle = "rgba(255,255,255,0.92)";
          ctx.font = 'bold 22px "Microsoft YaHei", sans-serif';
          ctx.textAlign = "center";
          ctx.fillText(title.slice(0, 32), w / 2, h * 0.42);
          ctx.fillStyle = "rgba(255,255,255,0.62)";
          ctx.font = '14px "Segoe UI", sans-serif';
          ctx.fillText(
            `BiliPure 本地引擎沙盒演示  |  ${bvid} · P${currentPage}  |  ${formatDuration(t)} / ${formatDuration(mockDuration)}`,
            w / 2,
            h * 0.50
          );
        }
      }

      raf = requestAnimationFrame(drawMockFrame);
    };

    raf = requestAnimationFrame(drawMockFrame);
    return () => cancelAnimationFrame(raf);
  }, [playMode, mockDuration, bvid, currentPage, title, localData.settings.loopPlay]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || playMode === "mock") return;
    v.playbackRate = effectiveRate;
    v.volume = volume;
    v.muted = muted;
    v.loop = localData.settings.loopPlay && sleepTimer.mode !== "end-of-episode";
  }, [effectiveRate, volume, muted, playMode, localData.settings.loopPlay, sleepTimer.mode]);

  const performSeek = (target: number, exemptSponsorAtTarget: boolean) => {
    const mediaDur = videoRef.current?.duration;
    const maxDur =
      typeof mediaDur === "number" && Number.isFinite(mediaDur) && mediaDur > 0
        ? mediaDur
        : duration || mockDuration || 0;
    const clamped =
      maxDur > 0 ? Math.max(0, Math.min(maxDur, target)) : Math.max(0, target);
    if (maxDur > 0 && clamped < maxDur - 0.5) endedDispatchedRef.current = false;

    // 手动拖入或撤销回到空降区间内时，立即将命中的片段加入守卫豁免集，避免再次强制跳出
    if (exemptSponsorAtTarget && sponsorSegments.length > 0) {
      const hitAtTarget = sponsorGuardRef.current.markAtTime(
        sponsorSegments,
        clamped,
        "user_seeked"
      );
      if (hitAtTarget.length > 0) {
        bumpSponsorGuardVersion((v) => v + 1);
        logSponsorDebug(
          isSponsorDebugEnabled(localData.settings.sponsorDebugLog),
          "Player",
          "用户定位到片段内部，已豁免自动跳过",
          { target: clamped, uuids: hitAtTarget.map((s) => s.uuid) }
        );
      }
    }

    mockTimeRef.current = clamped;
    setCurrentTime(clamped);
    if (playMode !== "mock" && videoRef.current) {
      if (videoRef.current.readyState < 1) {
        resumeTimeRef.current = clamped;
      } else if (
        playMode === "dash" &&
        dashPlayerRef.current &&
        typeof dashPlayerRef.current.seek === "function" &&
        (typeof dashPlayerRef.current.isReady !== "function" || dashPlayerRef.current.isReady())
      ) {
        try {
          dashPlayerRef.current.seek(clamped);
        } catch {
          videoRef.current.currentTime = clamped;
        }
      } else {
        videoRef.current.currentTime = clamped;
      }
    }
    reportProgressNow(clamped, true);
  };

  const seekTo = (target: number) => performSeek(target, true);

  const calcSeekRatio = (clientX: number): number => {
    const rect = seekBarRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  // 每 5 秒落盘进度、每 15 秒自动同步云端历史 + SponsorBlock 自动跳过/区间静音
  useEffect(() => {
    onTimeUpdateExternal?.(currentTime, duration);
    if (isPlaying && currentTime > 1) {
      reportProgressNow(currentTime, false);
    }
    const bucket = Math.floor(currentTime / 5);
    if (currentTime > 1 && bucket > 0 && bucket !== lastSavedBucketRef.current) {
      lastSavedBucketRef.current = bucket;
      saveWatchProgress({
        bvid,
        cid,
        page: currentPage,
        time: currentTime,
        duration,
        updatedAt: Math.floor(Date.now() / 1000),
      });
    }

    const danmakuAirdropMode = localData.settings.danmakuAirdropMode ?? "auto";
    const atmosphereSponsorMode = localData.settings.atmosphereSponsorMode ?? "prompt";
    const aiSponsorEnabled = localData.settings.aiSponsorEnabled ?? true;
    const aiSponsorMode = localData.settings.aiSponsorMode ?? "auto";
    const debugEnabled = isSponsorDebugEnabled(localData.settings.sponsorDebugLog);

    const isSegmentVisible = (seg: SponsorSegment) => {
      if (seg.source === "danmaku") return danmakuAirdropMode !== "off";
      if (seg.source === "atmosphere") return atmosphereSponsorMode !== "off";
      if (seg.source === "ai") return aiSponsorEnabled;
      return (
        localData.settings.sponsorBlockEnabled &&
        localData.settings.sponsorCategories.includes(seg.category)
      );
    };

    const isAutoCategory = (cat: string) =>
      localData.settings.sponsorAutoSkipCategories.includes(cat) ||
      (localData.settings.skipIntroOutro && (cat === "intro" || cat === "outro"));

    const shouldAutoSkipSegment = (seg: SponsorSegment) => {
      if (seg.strategy === "prompt" || seg.strategy === "ignore") return false;
      if (seg.source === "danmaku") return danmakuAirdropMode === "auto";
      if (seg.source === "atmosphere") return atmosphereSponsorMode === "auto";
      if (seg.source === "ai") return aiSponsorEnabled && aiSponsorMode === "auto";
      return (
        localData.settings.sponsorBlockEnabled &&
        localData.settings.sponsorBlockAutoSkip &&
        isAutoCategory(seg.category)
      );
    };

    const mediaReadyForSponsor =
      playMode === "mock" || (!!videoRef.current && videoRef.current.readyState >= 2);
    const isMediaSeeking = playMode !== "mock" && Boolean(videoRef.current?.seeking);

    if (
      mediaReadyForSponsor &&
      !isMediaSeeking &&
      (localData.settings.sponsorBlockEnabled || danmakuAirdropMode !== "off")
    ) {
      // 处理 actionType === "mute" 的区间静音与离开恢复
      const activeMuteSeg = sponsorSegments.find(
        (seg) =>
          seg.actionType === "mute" &&
          (isSegmentVisible(seg) || shouldAutoSkipSegment(seg)) &&
          currentTime >= seg.startTime &&
          currentTime < seg.endTime - 0.1 &&
          !sponsorGuardRef.current.isHandled(seg)
      );

      if (activeMuteSeg) {
        if (mutedBySponsorUuidRef.current !== activeMuteSeg.uuid) {
          if (mutedBySponsorUuidRef.current === null) {
            prevMutedBeforeSponsorRef.current = muted;
          }
          mutedBySponsorUuidRef.current = activeMuteSeg.uuid;
          if (!muted) {
            setMuted(true);
            if (videoRef.current) videoRef.current.muted = true;
          }
        }
      } else if (mutedBySponsorUuidRef.current !== null) {
        const restoreMuted = prevMutedBeforeSponsorRef.current;
        mutedBySponsorUuidRef.current = null;
        setMuted(restoreMuted);
        if (videoRef.current) videoRef.current.muted = restoreMuted;
      }
    } else if (!localData.settings.sponsorBlockEnabled && mutedBySponsorUuidRef.current !== null) {
      const restoreMuted = prevMutedBeforeSponsorRef.current;
      mutedBySponsorUuidRef.current = null;
      setMuted(restoreMuted);
      if (videoRef.current) videoRef.current.muted = restoreMuted;
    }

    // 处理 actionType === "skip" 自动跳过判定（单次防死循环 + 调试原因记录）
    const decision = evaluateAutoSkipDecision({
      currentTime,
      duration,
      segments: sponsorSegments,
      guard: sponsorGuardRef.current,
      mediaReady: mediaReadyForSponsor,
      isSeeking: isMediaSeeking,
      settings: {
        sponsorBlockEnabled: localData.settings.sponsorBlockEnabled,
        sponsorBlockAutoSkip: localData.settings.sponsorBlockAutoSkip,
        sponsorCategories: localData.settings.sponsorCategories,
        sponsorAutoSkipCategories: localData.settings.sponsorAutoSkipCategories,
        skipIntroOutro: localData.settings.skipIntroOutro,
        danmakuAirdropMode,
        atmosphereSponsorMode,
        aiSponsorEnabled,
        aiSponsorMode,
      },
    });

    if (decision.action === "skip") {
      const hit = decision.segment;
      const from = currentTime;
      const safeTarget = duration > 1 ? Math.min(hit.endTime, duration - 0.2) : hit.endTime;
      sponsorGuardRef.current.mark(hit, "auto_skipped");
      bumpSponsorGuardVersion((v) => v + 1);
      performSeek(safeTarget, false);
      // 350ms 兜底校验：防止 dashjs 刚就绪时静默吞掉 seek 导致仍在广告区间内
      if (skipVerifyTimerRef.current !== null) {
        window.clearTimeout(skipVerifyTimerRef.current);
      }
      if (playMode !== "mock") {
        skipVerifyTimerRef.current = window.setTimeout(() => {
          skipVerifyTimerRef.current = null;
          const v = videoRef.current;
          if (!v) return;
          const entry = sponsorGuardRef.current
            .getEntries()
            .find((e) => e.uuid === hit.uuid);
          if (entry && entry.reason === "auto_skipped") {
            if (v.currentTime >= hit.startTime && v.currentTime < safeTarget - 2) {
              v.currentTime = safeTarget;
            }
          }
        }, 350);
      }
      incrementSponsorSkipCount();
      const sourceLabel =
        hit.source === "danmaku"
          ? "弹幕坐标"
          : hit.source === "ai"
          ? "AI 识广"
          : hit.source === "atmosphere"
          ? "氛围推测"
          : "BSB 社区";
      const detailLabel =
        hit.source === "danmaku" || hit.source === "atmosphere"
          ? "恰饭"
          : hit.source === "ai"
          ? SPONSOR_COLORS[hit.category]?.label || "恰饭推广"
          : SPONSOR_COLORS[hit.category]?.label || "恰饭广告";
      const rangeLabel = `${formatDuration(hit.startTime)} → ${formatDuration(hit.endTime)}`;
      logSponsorDebug(debugEnabled, "Player", "触发自动跳过", {
        source: hit.source || "server",
        uuid: hit.uuid,
        category: hit.category,
        fromTime: from,
        targetTime: safeTarget,
        rangeLabel,
        confidence: hit.confidence,
        evidenceCount: hit.evidenceCount,
      });
      setUndoBanner({
        segment: hit,
        sourceLabel,
        detailLabel,
        rangeLabel,
        fromTime: from,
      });
      if (undoBannerTimerRef.current !== null) {
        window.clearTimeout(undoBannerTimerRef.current);
      }
      undoBannerTimerRef.current = window.setTimeout(() => {
        setUndoBanner(null);
        undoBannerTimerRef.current = null;
      }, 5000);
    } else if (decision.blockedSegment && debugEnabled) {
      const logKey = `${decision.blockedSegment.uuid}:${decision.reason}`;
      if (lastSkipBlockLogKeyRef.current !== logKey) {
        lastSkipBlockLogKeyRef.current = logKey;
        logSponsorDebug(debugEnabled, "Player", "命中片段但跳过被拦截", {
          reason: decision.reason,
          uuid: decision.blockedSegment.uuid,
          source: decision.blockedSegment.source || "server",
          category: decision.blockedSegment.category,
          currentTime,
          startTime: decision.blockedSegment.startTime,
          endTime: decision.blockedSegment.endTime,
        });
      }
    }
  }, [
    currentTime,
    duration,
    sponsorSegments,
    playMode,
    localData.settings.sponsorBlockEnabled,
    localData.settings.sponsorBlockAutoSkip,
    localData.settings.sponsorCategories,
    localData.settings.sponsorAutoSkipCategories,
    localData.settings.skipIntroOutro,
    localData.settings.danmakuAirdropMode,
    localData.settings.atmosphereSponsorMode,
    localData.settings.aiSponsorEnabled,
    localData.settings.aiSponsorMode,
    localData.settings.sponsorDebugLog,
  ]);

  // AB 循环复读自动回跳
  useEffect(() => {
    if (
      abLoop.a !== null &&
      abLoop.b !== null &&
      abLoop.b > abLoop.a + 0.3 &&
      currentTime >= abLoop.b
    ) {
      const now = Date.now();
      if (now - abSeekCooldownRef.current > 350) {
        abSeekCooldownRef.current = now;
        performSeek(abLoop.a, false);
      }
    }
  }, [currentTime, abLoop.a, abLoop.b]);

  const togglePlay = () => {
    wakeInteraction();
    if (playMode === "mock") {
      setIsPlaying((p) => {
        const next = !p;
        if (next && tabId) claimPlayback(tabId);
        if (!next) reportProgressNow(mockTimeRef.current, true);
        return next;
      });
      return;
    }
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      if (tabId) claimPlayback(tabId);
      void v.play().catch(() => {});
    } else {
      v.pause();
    }
  };

  // 单击暂停 vs 双击全屏防误触（小窗拖拽松手后屏蔽本次点击）
  const handleSurfaceClick = () => {
    if (suppressSurfaceClickRef.current) {
      suppressSurfaceClickRef.current = false;
      return;
    }
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
      void toggleSystemFullscreen();
      return;
    }
    clickTimerRef.current = setTimeout(() => {
      clickTimerRef.current = null;
      togglePlay();
    }, 220);
  };

  const toggleSystemFullscreen = async () => {
    const next = !systemFullscreen;
    setSystemFullscreen(next);
    setImmersiveMode(next ? "system-fullscreen" : webFullscreen ? "web-fullscreen" : "none");
    try {
      if (isTauriEnv()) {
        await getCurrentWindow().setFullscreen(next);
      } else if (containerRef.current) {
        if (next && !document.fullscreenElement) {
          await containerRef.current.requestFullscreen();
        } else if (!next && document.fullscreenElement) {
          await document.exitFullscreen();
        }
      }
    } catch {
      // ignore
    }
  };

  const toggleAlwaysOnTopMini = async () => {
    const next = !alwaysOnTopMini;
    setAlwaysOnTopMini(next);
    setImmersiveMode(next ? "mini-ontop" : "none");
    if (isTauriEnv()) {
      try {
        const win = getCurrentWindow();
        await win.setAlwaysOnTop(next);
      } catch {
        // ignore
      }
    }
  };

  const togglePip = async () => {
    if (!videoRef.current || playMode === "mock") {
      showToast("仅真实视频流模式支持系统画中画", "info");
      return;
    }
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await videoRef.current.requestPictureInPicture();
      }
    } catch {
      showToast("当前环境不支持画中画", "error");
    }
  };

  const findNextEnergyPeakTime = (): number | null => {
    const totalDur = Math.max(1, duration);
    if (!danmakus.length || totalDur <= 10) return null;
    const bins = new Array(40).fill(0);
    for (const dm of danmakus) {
      const idx = Math.min(39, Math.max(0, Math.floor((dm.time / totalDur) * 40)));
      bins[idx] += 1;
    }
    const minBin = Math.min(39, Math.floor(((currentTime + 5) / totalDur) * 40));
    let bestBin = -1;
    let bestCount = 0;
    for (let i = minBin; i < 40; i++) {
      if (bins[i] > bestCount) {
        bestCount = bins[i];
        bestBin = i;
      }
    }
    if (bestBin < 0 || bestCount <= 0) return null;
    return Math.min(totalDur - 1, ((bestBin + 0.5) / 40) * totalDur);
  };

  const handleSkipOp = (stepOverride?: 15 | 30 | 85 | "peak") => {
    const mode = stepOverride ?? skipOpStep;
    if (mode === "peak") {
      const peakSec = findNextEnergyPeakTime();
      if (peakSec !== null) {
        seekTo(peakSec);
        showToast(`已空降下一高能峰值 ${formatDuration(peakSec)}`, "success");
        return;
      }
      const fallbackTarget = Math.min(duration || currentTime + 85, currentTime + 85);
      seekTo(fallbackTarget);
      showToast("未检测到后续弹幕峰值，已快进 +85s", "info");
      return;
    }
    const target = Math.min(duration || currentTime + mode, currentTime + mode);
    seekTo(target);
    showToast(`已快进 +${mode}s`, "success");
  };

  const handleAbLoopToggle = () => {
    if (abLoop.a === null) {
      setAbLoop({ a: currentTime, b: null });
      showToast(`已标记 A 点 ${formatDuration(currentTime)}，再次点击标记 B 点`, "info");
    } else if (abLoop.b === null) {
      if (currentTime <= abLoop.a + 0.5) {
        setAbLoop({ a: currentTime, b: null });
        showToast(`B 点需晚于 A 点，已重设 A 点为 ${formatDuration(currentTime)}`, "info");
      } else {
        setAbLoop({ a: abLoop.a, b: currentTime });
        showToast(
          `AB 循环已开启：${formatDuration(abLoop.a)} → ${formatDuration(currentTime)}`,
          "success"
        );
      }
    } else {
      setAbLoop({ a: null, b: null });
      showToast("已取消 AB 循环复读", "info");
    }
  };

  const handleScreenshot = async (withDanmaku = screenshotIncludeDanmaku) => {
    const sourceEl = playMode === "mock" ? mockCanvasRef.current : videoRef.current;
    if (!sourceEl) return;
    const canvas = document.createElement("canvas");
    const w = sourceEl instanceof HTMLVideoElement ? sourceEl.videoWidth || 1280 : sourceEl.width;
    const h = sourceEl instanceof HTMLVideoElement ? sourceEl.videoHeight || 720 : sourceEl.height;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(sourceEl, 0, 0, w, h);

    if (withDanmaku) {
      const dmCanvas = containerRef.current?.querySelector<HTMLCanvasElement>(
        '[data-testid="danmaku-canvas"]'
      );
      if (dmCanvas && dmCanvas.width > 0 && dmCanvas.height > 0) {
        ctx.drawImage(dmCanvas, 0, 0, w, h);
      }
    }

    const previewDataUrl = canvas.toDataURL("image/png");
    const snapTime = currentTime;

    canvas.toBlob(async (blob) => {
      if (!blob) return;
      let copied = false;
      try {
        if (navigator.clipboard && "ClipboardItem" in window) {
          await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
          copied = true;
        }
      } catch {
        // fallback download
      }
      if (!copied) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${bvid}_${Math.floor(snapTime)}s.png`;
        a.click();
        URL.revokeObjectURL(url);
      }
      setScreenshotPreview({
        dataUrl: previewDataUrl,
        savedToClipboard: copied,
        timeSec: snapTime,
      });
      if (screenshotTimerRef.current !== null) {
        window.clearTimeout(screenshotTimerRef.current);
      }
      screenshotTimerRef.current = window.setTimeout(() => {
        setScreenshotPreview(null);
        screenshotTimerRef.current = null;
      }, 4000);
      showToast(
        copied
          ? withDanmaku
            ? "含弹幕截图已复制到剪贴板"
            : "纯净视频截图已复制到剪贴板"
          : "已保存视频截图",
        "success"
      );
    }, "image/png");
  };

  const showWheelHud = (label: string, ratio?: number) => {
    setWheelHud({ label, ratio });
    if (wheelHudTimerRef.current !== null) {
      window.clearTimeout(wheelHudTimerRef.current);
    }
    wheelHudTimerRef.current = window.setTimeout(() => {
      setWheelHud(null);
      wheelHudTimerRef.current = null;
    }, 1200);
  };

  // 使用原生 non-passive wheel 监听，彻底阻止 Chromium/WebView2 下调节音量或进度时外层播放页同步滚动
  const wheelHandlerRef = useRef<(e: WheelEvent) => void>(() => {});
  wheelHandlerRef.current = (e: WheelEvent) => {
    wakeInteraction();
    if (miniFloating) return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        '[data-testid="popover-subtitle"], [data-testid="player-toolbar-customizer"], [data-testid="video-nerds-panel"], [data-testid="part-drawer"]'
      )
    ) {
      return;
    }
    e.preventDefault();
    if (e.shiftKey || target?.closest('[data-testid="player-seekbar"]')) {
      const delta = e.deltaY < 0 ? 5 : -5;
      const base = playMode === "mock" ? mockTimeRef.current : currentTime;
      const nextTime = Math.max(0, Math.min(duration || base + delta, base + delta));
      seekTo(nextTime);
      showWheelHud(
        `${delta > 0 ? `+${delta}s` : `${delta}s`} · ${formatDuration(nextTime)}`,
        duration > 0 ? nextTime / duration : undefined
      );
      return;
    }
    const volDelta = e.deltaY < 0 ? 0.05 : -0.05;
    const { nextVol } = applyUserVolume(volume + volDelta);
    if (!target?.closest('[data-testid="popover-volume"]')) {
      showWheelHud(`音量 ${Math.round(nextVol * 100)}%`, nextVol);
    }
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onNativeWheel = (e: WheelEvent) => {
      wheelHandlerRef.current(e);
    };
    el.addEventListener("wheel", onNativeWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onNativeWheel);
    };
  }, []);

  const changeBaseRate = (nextRaw: number) => {
    const clamped = Math.max(0.5, Math.min(3.0, Math.round(nextRaw * 4) / 4));
    setBaseRate(clamped);
    updateSettings({ playbackRate: clamped });
    showWheelHud(`倍速 ${clamped.toFixed(2).replace(/\.00$/, ".0")}x`);
  };

  const executeUndoSkip = (): boolean => {
    if (!undoBanner) return false;
    const banner = undoBanner;
    sponsorGuardRef.current.mark(banner.segment, "user_undone");
    bumpSponsorGuardVersion((v) => v + 1);
    if (undoBannerTimerRef.current !== null) {
      window.clearTimeout(undoBannerTimerRef.current);
      undoBannerTimerRef.current = null;
    }
    if (skipVerifyTimerRef.current !== null) {
      window.clearTimeout(skipVerifyTimerRef.current);
      skipVerifyTimerRef.current = null;
    }
    logSponsorDebug(
      isSponsorDebugEnabled(localData.settings.sponsorDebugLog),
      "Player",
      "用户点击撤销跳过，回退并锁定豁免",
      { uuid: banner.segment.uuid, backTo: banner.fromTime }
    );
    performSeek(banner.fromTime, true);
    setUndoBanner(null);
    return true;
  };

  const handleFrameStep = (direction: -1 | 1) => {
    wakeInteraction();
    // 逐帧步进前先暂停，便于配合一帧截图精确停格
    if (playMode === "mock") {
      if (isPlayingRef.current) {
        setIsPlaying(false);
      }
    } else if (videoRef.current && !videoRef.current.paused) {
      videoRef.current.pause();
    }
    const base =
      playMode === "mock"
        ? mockTimeRef.current
        : (videoRef.current?.currentTime ?? currentTime);
    const mediaDur = videoRef.current?.duration;
    const maxDur =
      typeof mediaDur === "number" && Number.isFinite(mediaDur) && mediaDur > 0
        ? mediaDur
        : duration || mockDuration || 0;
    const target = computeFrameStepTarget(base, direction, maxDur);
    performSeek(target, true);
    showWheelHud(
      `${direction < 0 ? "上一帧" : "下一帧"} · ${formatFrameTimestamp(target)}`,
      maxDur > 0 ? target / maxDur : undefined
    );
  };

  // 接入 Windows 系统级媒体控制（SMTC / MediaSession）
  useMediaSession({
    enabled: true,
    tabId,
    isTabActive,
    activePlayingTabId,
    title,
    artist,
    album,
    coverUrl,
    proxyInfo,
    isPlaying,
    currentTime,
    duration,
    playbackRate: effectiveRate,
    pagesCount: pages.length,
    currentPage,
    onPlay: () => {
      if (playMode === "mock") {
        if (tabId) claimPlayback(tabId);
        setIsPlaying(true);
        return;
      }
      const v = videoRef.current;
      if (!v) return;
      if (tabId) claimPlayback(tabId);
      resumeAudioEnhancer(v);
      void v.play().catch(() => {});
    },
    onPause: () => {
      if (playMode === "mock") {
        setIsPlaying(false);
        void reportProgressNow(mockTimeRef.current, true);
        return;
      }
      videoRef.current?.pause();
    },
    onSeekBy: (deltaSec) => {
      const base =
        playMode === "mock"
          ? mockTimeRef.current
          : (videoRef.current?.currentTime ?? currentTime);
      seekTo(base + deltaSec);
    },
    onSeekTo: (targetSec) => {
      seekTo(targetSec);
    },
    onPrevTrack: () => {
      if (currentPage > 1) onSelectPage(currentPage - 1);
    },
    onNextTrack: () => {
      if (currentPage < pages.length) onSelectPage(currentPage + 1);
    },
  });

  const shortcutScope = localData.uiPreferences?.playerShortcutScope || "player-only";
  const isDesktopGlobalShortcuts = shortcutScope === "desktop-global";

  usePlayerShortcuts({
    enabled:
      localData.settings.globalShortcutsEnabled &&
      (isDesktopGlobalShortcuts
        ? isTabActive || miniFloating || !document.hasFocus()
        : isTabActive || (miniFloating && miniHovered)),
    desktopGlobal: isDesktopGlobalShortcuts && (isTabActive || miniFloating),
    keyBindings: localData.uiPreferences?.playerKeyBindings,
    holdSpeed: localData.settings.holdSpeed || 2.0,
    onTogglePlay: togglePlay,
    onSeekDelta: (delta) => {
      const base = playMode === "mock" ? mockTimeRef.current : currentTime;
      const target = Math.max(0, Math.min(duration || base + delta, base + delta));
      seekTo(target);
      showWheelHud(
        `${delta > 0 ? `+${delta}s` : `${delta}s`} · ${formatDuration(target)}`,
        duration > 0 ? target / duration : undefined
      );
    },
    onVolumeDelta: (delta) => {
      const { nextVol } = applyUserVolume(volume + delta);
      showWheelHud(`音量 ${Math.round(nextVol * 100)}%`, nextVol);
    },
    onToggleMute: () => toggleUserMute(),
    onToggleDanmaku: () =>
      updateDanmakuConfig({ enabled: !localData.danmakuConfig.enabled }),
    onToggleWidescreen,
    onToggleWebFullscreen,
    onToggleSystemFullscreen: () => void toggleSystemFullscreen(),
    onTogglePip: () => void togglePip(),
    onToggleLightOff: () => setLightOff((l) => !l),
    onPrevPart: () => {
      if (currentPage > 1) onSelectPage(currentPage - 1);
    },
    onNextPart: () => {
      if (currentPage < pages.length) onSelectPage(currentPage + 1);
    },
    onStartHoldSpeed: (spd) => setHoldSpeedActive(spd),
    onChangeHoldSpeed: (spd) => {
      setHoldSpeedActive(spd);
      updateSettings({ holdSpeed: spd });
    },
    onStopHoldSpeed: () => setHoldSpeedActive(null),
    onRateDelta: (delta) => changeBaseRate(baseRate + delta),
    onResetRate: () => changeBaseRate(1.0),
    onFrameStep: handleFrameStep,
    onManualAirdrop: () => {
      if (activeManualSponsor) {
        sponsorGuardRef.current.mark(activeManualSponsor, "manual_skipped");
        bumpSponsorGuardVersion((v) => v + 1);
        performSeek(activeManualSponsor.endTime, false);
        incrementSponsorSkipCount();
        showToast(`已空降至 ${formatDuration(activeManualSponsor.endTime)}`, "success");
        return;
      }
      const nextSeg = sponsorSegments.find(
        (seg) =>
          (seg.actionType || "skip").toLowerCase() === "skip" &&
          seg.strategy !== "ignore" &&
          !sponsorGuardRef.current.isHandled(seg) &&
          seg.endTime > currentTime + 2
      );
      if (nextSeg) {
        sponsorGuardRef.current.mark(nextSeg, "manual_skipped");
        bumpSponsorGuardVersion((v) => v + 1);
        performSeek(nextSeg.endTime, false);
        incrementSponsorSkipCount();
        showToast(`已空降至 ${formatDuration(nextSeg.endTime)}`, "success");
        return;
      }
      handleSkipOp("peak");
    },
    onUndoSponsorSkip: executeUndoSkip,
    onAddBookmark: () => {
      if (!onQuickAddBookmark) return;
      const base = playMode === "mock" ? mockTimeRef.current : currentTime;
      onQuickAddBookmark(normalizeVideoNoteTime(base));
    },
    onEscapeFullscreen: () => {
      if (systemFullscreen) void toggleSystemFullscreen();
      else if (webFullscreen) onToggleWebFullscreen();
      else if (lightOff) setLightOff(false);
    },
  });

  const danmakuAirdropMode = localData.settings.danmakuAirdropMode ?? "auto";
  const atmosphereSponsorMode = localData.settings.atmosphereSponsorMode ?? "prompt";
  const aiSponsorEnabled = localData.settings.aiSponsorEnabled ?? true;

  const activeManualSponsor = sponsorSegments.find((seg) => {
    if ((seg.actionType || "skip").toLowerCase() !== "skip") return false;
    if (sponsorGuardRef.current.isHandled(seg)) return false;
    if (seg.strategy === "ignore") return false;
    if (seg.source === "danmaku") {
      return (
        danmakuAirdropMode !== "off" &&
        (danmakuAirdropMode === "prompt" || seg.strategy === "prompt" || seg.recommendedAction === "prompt") &&
        currentTime >= seg.startTime &&
        currentTime < seg.endTime - 2
      );
    }
    if (seg.source === "atmosphere") {
      return (
        atmosphereSponsorMode !== "off" &&
        (atmosphereSponsorMode === "prompt" || seg.strategy === "prompt") &&
        currentTime >= seg.startTime &&
        currentTime < seg.endTime - 2
      );
    }
    if (seg.source === "ai") {
      return (
        aiSponsorEnabled &&
        (seg.strategy === "prompt" || seg.recommendedAction === "prompt") &&
        currentTime >= seg.startTime &&
        currentTime < seg.endTime - 1
      );
    }
    if (seg.strategy === "prompt") {
      return currentTime >= seg.startTime && currentTime < seg.endTime - 0.5;
    }
    const isAuto =
      localData.settings.sponsorBlockAutoSkip &&
      (localData.settings.sponsorAutoSkipCategories.includes(seg.category) ||
        (localData.settings.skipIntroOutro &&
          (seg.category === "intro" || seg.category === "outro")));
    return (
      localData.settings.sponsorBlockEnabled &&
      !isAuto &&
      localData.settings.sponsorCategories.includes(seg.category) &&
      currentTime >= seg.startTime &&
      currentTime < seg.endTime - 0.5
    );
  });

  const primaryCues = primaryTrack ? trackCuesMap[primaryTrack.lan] || [] : [];
  const secondaryCues = secondaryTrack ? trackCuesMap[secondaryTrack.lan] || [] : [];
  const primaryCue = localData.subtitleConfig.enabled
    ? findActiveCueBinary(primaryCues, currentTime)
    : null;
  const secondaryCue =
    localData.subtitleConfig.enabled && localData.subtitleConfig.dualMode
      ? findActiveCueBinary(secondaryCues, currentTime)
      : null;

  const availableQualities = playUrlData?.accept_quality?.length
    ? playUrlData.accept_quality
    : [120, 116, 112, 80, 64, 32, 16];

  // 高能曲线 SVG path（基于弹幕密度模拟分布）
  const energyPath = useMemo(() => {
    const bins = new Array(40).fill(1);
    const totalDur = Math.max(1, duration);
    for (const dm of danmakus) {
      const idx = Math.min(39, Math.max(0, Math.floor((dm.time / totalDur) * 40)));
      bins[idx] += 2.5;
    }
    const maxVal = Math.max(...bins, 1);
    const pts = bins.map((v, i) => {
      const x = (i / 39) * 100;
      const y = 100 - (v / maxVal) * 85;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    return `M0,100 L${pts.join(" L")} L100,100 Z`;
  }, [danmakus, duration]);

  // 悬停进度条章节、空降片段与雪碧图信息
  const hoverChapter = hoverSeek
    ? chapters.find((ch) => hoverSeek.time >= ch.from && hoverSeek.time <= ch.to)
    : undefined;
  const hoverSponsor = hoverSeek
    ? sponsorSegments.find((seg) => {
        if (hoverSeek.time < seg.startTime || hoverSeek.time > seg.endTime) return false;
        if (seg.source === "danmaku") return danmakuAirdropMode !== "off";
        if (seg.source === "atmosphere") return atmosphereSponsorMode !== "off";
        if (seg.source === "ai") return aiSponsorEnabled;
        return (
          localData.settings.sponsorBlockEnabled &&
          localData.settings.sponsorCategories.includes(seg.category)
        );
      })
    : undefined;
  const hoverNote = hoverSeek
    ? findNearestVideoNote(videoNotes, hoverSeek.time, duration)
    : null;

  const videoshotFrameStyle = useMemo(() => {
    if (!hoverSeek || !videoshot?.image?.length) return null;
    const xLen = videoshot.img_x_len || 10;
    const yLen = videoshot.img_y_len || 10;
    const perPage = xLen * yLen;
    let frameIdx = 0;
    if (videoshot.index?.length) {
      frameIdx = videoshot.index.findIndex((t) => t >= hoverSeek.time);
      if (frameIdx < 0) frameIdx = videoshot.index.length - 1;
    } else {
      frameIdx = Math.floor((hoverSeek.ratio || 0) * Math.min(perPage - 1, 20));
    }
    const pageIdx = Math.min(videoshot.image.length - 1, Math.floor(frameIdx / perPage));
    const localIdx = frameIdx % perPage;
    const col = localIdx % xLen;
    const row = Math.floor(localIdx / xLen);
    return {
      url: getImageUrl(videoshot.image[pageIdx], proxyInfo),
      col,
      row,
      xLen,
      yLen,
    };
  }, [hoverSeek, videoshot, proxyInfo]);

  const isFullscreenLayout =
    systemFullscreen || webFullscreen || immersiveMode === "mini-ontop";

  const resolvedMiniPos = useMemo(() => {
    const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
    const vh = typeof window !== "undefined" ? window.innerHeight : 720;
    const el = containerRef.current;
    const miniW = miniFloating && el?.offsetWidth ? el.offsetWidth : 340;
    const miniH = miniFloating && el?.offsetHeight ? el.offsetHeight : 191;
    return clampMiniPlayerPosition(miniDragPos ?? savedMiniPos, vw, vh, miniW, miniH);
  }, [miniFloating, miniDragPos, savedMiniPos, viewportTick]);

  const handleMiniPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!miniFloating || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, a, [data-testid="player-seekbar"]')) return;
    miniDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startRight: resolvedMiniPos.right,
      startBottom: resolvedMiniPos.bottom,
      moved: false,
    };
  };

  const handleMiniPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = miniDragRef.current;
    if (!miniFloating || !drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) <= 5) return;
      drag.moved = true;
      suppressSurfaceClickRef.current = true;
      setIsDraggingMini(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore capture error
      }
    }
    const el = containerRef.current;
    const nextPos = clampMiniPlayerPosition(
      {
        right: drag.startRight - dx,
        bottom: drag.startBottom - dy,
      },
      window.innerWidth,
      window.innerHeight,
      el?.offsetWidth || 340,
      el?.offsetHeight || 191
    );
    setMiniDragPos(nextPos);
  };

  const finishMiniDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = miniDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    miniDragRef.current = null;
    if (!drag.moved) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore release error
    }
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const el = containerRef.current;
    const finalPos = clampMiniPlayerPosition(
      {
        right: drag.startRight - dx,
        bottom: drag.startBottom - dy,
      },
      window.innerWidth,
      window.innerHeight,
      el?.offsetWidth || 340,
      el?.offsetHeight || 191
    );
    setMiniDragPos(null);
    setIsDraggingMini(false);
    updateUiPreferences({ miniPlayerPos: finalPos });
    if (suppressClickTimerRef.current) {
      clearTimeout(suppressClickTimerRef.current);
    }
    suppressClickTimerRef.current = setTimeout(() => {
      suppressSurfaceClickRef.current = false;
      suppressClickTimerRef.current = null;
    }, 120);
  };

  const containerLayoutClass = isFullscreenLayout
    ? "fixed inset-0 z-50 w-screen h-screen rounded-none"
    : miniFloating
    ? `fixed z-40 w-[340px] max-w-[calc(100vw-24px)] aspect-video rounded-xl shadow-2xl border border-[var(--border-color)] bp-mini-enter ${
        isDraggingMini ? "cursor-grabbing" : ""
      }`
    : "relative w-full aspect-video rounded-lg shadow-sm";

  const hasCustomTransform = !isDefaultVideoTransform(transformState);

  const videoRenderStyle = useMemo(() => {
    const intrinsic =
      playMode === "mock"
        ? { width: 960, height: 540 }
        : videoIntrinsicSize;
    return computeVideoRenderStyle({
      containerWidth: stageSize.width,
      containerHeight: stageSize.height,
      videoWidth: intrinsic.width,
      videoHeight: intrinsic.height,
      aspectMode,
      rotationDeg,
      flipH,
      flipV,
    });
  }, [playMode, videoIntrinsicSize, stageSize, aspectMode, rotationDeg, flipH, flipV]);

  const combinedVideoFilter = useMemo(() => {
    const parts: string[] = [];
    if (enhancePreset === "vivid") {
      parts.push("saturate(1.26) contrast(1.08) brightness(1.03)");
    } else if (enhancePreset === "cinema") {
      parts.push("contrast(1.14) saturate(1.08) sepia(0.08) brightness(0.97)");
    } else if (enhancePreset === "sharpen") {
      parts.push("url(#bilipure-sharpen-filter) contrast(1.08) saturate(1.1)");
    }
    if (eyeCareMode) {
      parts.push("sepia(0.24) brightness(0.92) saturate(0.95)");
    }
    return parts.length > 0 ? parts.join(" ") : undefined;
  }, [enhancePreset, eyeCareMode]);

  const uiPrefs = localData.uiPreferences;
  const toolbarOrder = uiPrefs.playerToolbarOrder;
  const hiddenToolbarSet = new Set(uiPrefs.playerToolbarHidden);
  const listenEyeVisibleOnBar = !hiddenToolbarSet.has("listenEye");

  const renderSleepTimerSection = () => (
    <div
      data-testid="sleep-timer-section"
      className="pt-2 border-t border-white/10 space-y-1.5"
    >
      <div className="flex items-center justify-between text-[11px]">
        <span className="flex items-center gap-1.5 text-white/80 font-medium">
          <Timer className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
          <span>睡眠定时</span>
        </span>
        {sleepTimerBadge ? (
          <button
            type="button"
            data-testid="sleep-timer-cancel-btn"
            onClick={() => handleSelectSleepTimer("off")}
            className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-mono tabular-nums hover:bg-emerald-500/30 transition-colors"
            title="点击取消睡眠定时"
          >
            {sleepTimerBadge} ×
          </button>
        ) : (
          <span className="text-[10px] text-white/45">未开启</span>
        )}
      </div>
      <div className="grid grid-cols-3 gap-1">
        {SLEEP_TIMER_OPTIONS.map((opt) => {
          const active = sleepTimer.mode === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              data-testid={`sleep-timer-opt-${opt.id}`}
              onClick={() => handleSelectSleepTimer(opt.id)}
              className={`px-1.5 py-1 rounded text-[10px] transition-colors bp-btn-press ${
                opt.id === "end-of-episode" ? "col-span-2" : ""
              } ${
                active
                  ? "bg-emerald-500/25 border border-emerald-400/50 text-emerald-200 font-medium"
                  : "bg-white/10 border border-transparent text-white/80 hover:bg-white/15"
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );

  const renderVideoTransformPanel = (embedded = false) => {
    const canReset = !isDefaultVideoTransform(transformState);
    const setAspect = (mode: VideoAspectMode) =>
      setTransformState((prev) => ({ ...prev, aspectMode: mode }));
    const handleRotate = (delta: -90 | 90) =>
      setTransformState((prev) => ({ ...prev, rotationDeg: rotateStep(prev.rotationDeg, delta) }));
    const handleResetRotation = () =>
      setTransformState((prev) => ({ ...prev, rotationDeg: 0 as VideoRotationDeg }));
    const handleResetAll = () => setTransformState({ ...DEFAULT_VIDEO_TRANSFORM });

    return (
      <div
        data-testid="popover-aspect"
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        className={embedded ? "w-full p-2.5 rounded-lg bg-white/[0.06] border border-white/10 text-xs space-y-3" : "w-64 p-3 text-xs space-y-3"}
      >
        <div className="flex items-center justify-between border-b border-white/10 pb-2">
          <span className="font-semibold text-white/90">画面调整</span>
          <button
            type="button"
            disabled={!canReset}
            data-testid="btn-transform-reset"
            onClick={handleResetAll}
            className={`text-[11px] px-2 py-0.5 rounded-md transition-colors bp-btn-press ${
              canReset
                ? "text-[var(--accent)] bg-[var(--accent-soft)] hover:opacity-90 cursor-pointer"
                : "text-white/35 cursor-not-allowed"
            }`}
          >
            还原默认
          </button>
        </div>

        {/* 1. 画面比例：分段胶囊选择 */}
        <div className="space-y-1.5">
          <div className="text-[11px] text-white/60">画面比例</div>
          <div className="grid grid-cols-4 gap-1 p-0.5 rounded-lg bg-white/[0.07]">
            {VIDEO_ASPECT_MODES.map((m) => {
              const selected = aspectMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  data-testid={`transform-aspect-${m.id}`}
                  onClick={() => setAspect(m.id)}
                  className={`py-1 rounded-md text-[11px] font-medium transition-colors bp-btn-press ${
                    selected
                      ? "bg-[var(--accent)] text-[var(--accent-foreground)] shadow-sm"
                      : "text-white/75 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  {m.id === "cover" ? "铺满" : m.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 2. 画面旋转（竖屏矫正） */}
        <div className="space-y-1.5">
          <div className="text-[11px] text-white/60">画面旋转</div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="transform-rotate-left"
              onClick={() => handleRotate(-90)}
              title="向左旋转 90°"
              className="flex-1 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white flex items-center justify-center gap-1 transition-colors bp-btn-press"
            >
              <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>左转 90°</span>
            </button>
            <button
              type="button"
              data-testid="transform-rotate-angle"
              onClick={handleResetRotation}
              disabled={rotationDeg === 0}
              title={rotationDeg === 0 ? "当前未旋转" : "点击归零"}
              className={`min-w-[52px] py-1.5 px-2 rounded-lg text-[11px] font-mono tabular-nums transition-colors ${
                rotationDeg !== 0
                  ? "bg-[var(--accent-soft)] text-[var(--accent)] font-semibold hover:opacity-90 cursor-pointer"
                  : "bg-white/5 text-white/55 cursor-default"
              }`}
            >
              {rotationDeg}°
            </button>
            <button
              type="button"
              data-testid="transform-rotate-right"
              onClick={() => handleRotate(90)}
              title="向右旋转 90°"
              className="flex-1 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white flex items-center justify-center gap-1 transition-colors bp-btn-press"
            >
              <RotateCw className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>右转 90°</span>
            </button>
          </div>
        </div>

        {/* 3. 镜像与翻转 */}
        <div className="space-y-2 pt-1.5 border-t border-white/10">
          <div className="flex items-center justify-between px-0.5">
            <span className="flex items-center gap-1.5 text-white/85">
              <FlipHorizontal className="w-3.5 h-3.5 text-white/70" strokeWidth={1.75} />
              <span>水平镜像</span>
            </span>
            <ToggleSwitch
              size="sm"
              ariaLabel="水平镜像"
              testId="transform-flip-h"
              checked={flipH}
              onChange={(checked) => setTransformState((prev) => ({ ...prev, flipH: checked }))}
            />
          </div>
          <div className="flex items-center justify-between px-0.5">
            <span className="flex items-center gap-1.5 text-white/85">
              <FlipVertical className="w-3.5 h-3.5 text-white/70" strokeWidth={1.75} />
              <span>垂直翻转</span>
            </span>
            <ToggleSwitch
              size="sm"
              ariaLabel="垂直翻转"
              testId="transform-flip-v"
              checked={flipV}
              onChange={(checked) => setTransformState((prev) => ({ ...prev, flipV: checked }))}
            />
          </div>
        </div>
      </div>
    );
  };

  const renderCustomizableTool = (toolId: PlayerToolbarId): React.ReactNode => {
    switch (toolId) {
      case "part":
        if (pages.length <= 1) return null;
        return (
          <button
            key="part"
            type="button"
            onClick={() => setShowPartDrawer((v) => !v)}
            className="px-2 py-1 rounded hover:bg-white/15 flex items-center gap-1"
          >
            <ListVideo className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>选集</span>
          </button>
        );
      case "quality":
        return (
          <HoverPopover
            key="quality"
            align="center"
            onOpenChange={(open) => handlePopoverOpenChange("quality", open)}
            trigger={
              <button
                type="button"
                data-testid="ctrl-quality"
                className="px-2 py-1 rounded hover:bg-white/15 font-medium"
              >
                {QUALITY_LABELS[activeQuality] || "1080P"}
              </button>
            }
          >
            <div className="w-36 py-1.5 flex flex-col text-xs" data-testid="popover-quality">
              {availableQualities.map((qn) => (
                <button
                  key={qn}
                  type="button"
                  onClick={() => {
                    resumeTimeRef.current = currentTime;
                    setActiveQuality(qn);
                    onQualityChange(qn);
                  }}
                  className={`px-3 py-1.5 text-left hover:bg-white/10 flex items-center justify-between ${
                    qn === activeQuality ? "text-[var(--accent)] font-semibold" : "text-white"
                  }`}
                >
                  <span>{QUALITY_LABELS[qn] || `${qn}P`}</span>
                  {qn === activeQuality && <Check className="w-3.5 h-3.5" />}
                </button>
              ))}
              <div className="my-1 border-t border-white/10" />
              <div className="px-3 py-1 text-[10px] text-white/50">优先编码</div>
              <div className="px-2 pb-1 flex gap-1">
                {(["avc", "hevc", "av1"] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => updateSettings({ codecPreference: c })}
                    className={`flex-1 py-1 rounded text-[10px] uppercase ${
                      localData.settings.codecPreference === c
                        ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-semibold"
                        : "bg-white/10 text-white/75"
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>
          </HoverPopover>
        );
      case "rate":
        return (
          <HoverPopover
            key="rate"
            align="center"
            onOpenChange={(open) => handlePopoverOpenChange("rate", open)}
            trigger={
              <button
                type="button"
                data-testid="ctrl-rate"
                className="px-2 py-1 rounded hover:bg-white/15 font-medium"
              >
                {effectiveRate === 1 ? "倍速" : `${effectiveRate}x`}
              </button>
            }
          >
            <div className="w-20 py-1.5 flex flex-col text-xs" data-testid="popover-rate">
              {RATES.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => changeBaseRate(r)}
                  className={`px-3 py-1.5 text-center hover:bg-white/10 ${
                    r === baseRate ? "text-[var(--accent)] font-semibold" : "text-white"
                  }`}
                >
                  {r}x
                </button>
              ))}
            </div>
          </HoverPopover>
        );
      case "subtitle":
        return (
          <HoverPopover
            key="subtitle"
            align="center"
            onOpenChange={(open) => handlePopoverOpenChange("subtitle", open)}
            trigger={
              <button
                type="button"
                data-testid="ctrl-subtitle"
                onClick={() => updateSubtitleConfig({ enabled: !localData.subtitleConfig.enabled })}
                className={`p-1.5 rounded hover:bg-white/15 ${
                  localData.subtitleConfig.enabled && allSubtitleTracks.length
                    ? "text-[var(--accent)]"
                    : "text-white/80"
                }`}
                title="字幕设置"
              >
                <Captions className="w-4 h-4" strokeWidth={1.75} />
              </button>
            }
          >
            <div className="w-72 p-3.5 text-xs space-y-2.5" data-testid="popover-subtitle">
              <div className="grid grid-cols-2 gap-1.5 pb-2 border-b border-white/10 text-[11px]">
                <button
                  type="button"
                  role="switch"
                  aria-checked={localData.subtitleConfig.enabled}
                  data-testid="toggle-subtitle-enabled"
                  onClick={() =>
                    updateSubtitleConfig({ enabled: !localData.subtitleConfig.enabled })
                  }
                  className={`px-2.5 py-1.5 rounded-full border flex items-center justify-between gap-1.5 transition-colors bp-btn-press ${
                    localData.subtitleConfig.enabled
                      ? "bg-[rgba(var(--accent-rgb),0.22)] border-[var(--accent)] text-white font-medium"
                      : "bg-white/[0.07] border-white/15 text-white/75 hover:bg-white/15 hover:text-white"
                  }`}
                >
                  <span>显示字幕</span>
                  <span
                    aria-hidden="true"
                    className={`w-1.5 h-1.5 rounded-full shrink-0 transition-colors ${
                      localData.subtitleConfig.enabled ? "bg-[var(--accent)]" : "bg-white/35"
                    }`}
                  />
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-checked={localData.subtitleConfig.dualMode}
                  data-testid="toggle-dual-subtitle"
                  onClick={() =>
                    updateSubtitleConfig({
                      dualMode: !localData.subtitleConfig.dualMode,
                      enabled: true,
                    })
                  }
                  className={`px-2.5 py-1.5 rounded-full border flex items-center justify-between gap-1.5 transition-colors bp-btn-press ${
                    localData.subtitleConfig.dualMode
                      ? "bg-[#00AEEC]/20 border-[#00AEEC] text-white font-medium"
                      : "bg-white/[0.07] border-white/15 text-white/75 hover:bg-white/15 hover:text-white"
                  }`}
                >
                  <span>双语对照</span>
                  <span
                    aria-hidden="true"
                    className={`w-1.5 h-1.5 rounded-full shrink-0 transition-colors ${
                      localData.subtitleConfig.dualMode ? "bg-[#00AEEC]" : "bg-white/35"
                    }`}
                  />
                </button>
              </div>

              {(() => {
                const coreTracks = allSubtitleTracks.filter(
                  (t) => classifyCoreLang(t.lan) !== "other"
                );
                const otherTracks = allSubtitleTracks.filter(
                  (t) => classifyCoreLang(t.lan) === "other"
                );
                const presentCoreLangs = new Set(
                  allSubtitleTracks
                    .map((t) => classifyCoreLang(t.lan))
                    .filter((x): x is CoreSubtitleLang => x !== "other")
                );
                const missingCoreLangs = (["zh", "en", "ja"] as CoreSubtitleLang[]).filter(
                  (l) => !presentCoreLangs.has(l)
                );
                const incompleteCoreLangs = (["zh", "en", "ja"] as CoreSubtitleLang[]).filter(
                  (l) => {
                    const t = translatedTracks.find((item) => classifyCoreLang(item.lan) === l);
                    return t && t.isComplete === false && !bgTranslateProgress[t.lan];
                  }
                );
                const translatableLangs = Array.from(
                  new Set([...missingCoreLangs, ...incompleteCoreLangs])
                );

                return (
                  <div className="space-y-2">
                    {coreTracks.length > 0 ? (
                      <>
                        <div>
                          <div className="text-[11px] text-white/60 mb-1">
                            {localData.subtitleConfig.dualMode
                              ? "主字幕（上行）"
                              : "选择字幕语言（中/英/日）"}
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {coreTracks.map((t) => {
                              const active = primaryTrack?.lan === t.lan;
                              const bgProg = bgTranslateProgress[t.lan];
                              return (
                                <button
                                  key={`pri-${t.lan}`}
                                  type="button"
                                  data-testid={`sub-primary-${t.lan}`}
                                  onClick={() =>
                                    updateSubtitleConfig({ enabled: true, primaryLang: t.lan })
                                  }
                                  className={`px-2 py-1 rounded text-[11px] transition-colors ${
                                    active
                                      ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-medium"
                                      : "bg-white/10 text-white/80 hover:bg-white/20"
                                  }`}
                                >
                                  {t.lan_doc}
                                  {bgProg ? ` (${bgProg.completed}/${bgProg.total})` : ""}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {localData.subtitleConfig.dualMode && (
                          <div>
                            <div className="text-[11px] text-white/60 mb-1">副字幕（下行）</div>
                            <div className="flex flex-wrap gap-1">
                              {coreTracks.map((t) => {
                                const active = secondaryTrack?.lan === t.lan;
                                return (
                                  <button
                                    key={`sec-${t.lan}`}
                                    type="button"
                                    data-testid={`sub-secondary-${t.lan}`}
                                    onClick={() =>
                                      updateSubtitleConfig({
                                        enabled: true,
                                        dualMode: true,
                                        secondaryLang: t.lan,
                                      })
                                    }
                                    className={`px-2 py-1 rounded text-[11px] transition-colors ${
                                      active
                                        ? "bg-[#00AEEC] text-white font-medium"
                                        : "bg-white/10 text-white/80 hover:bg-white/20"
                                    }`}
                                  >
                                    {t.lan_doc}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="text-white/50 text-[11px]">当前视频暂无中/英/日字幕</div>
                    )}

                    {otherTracks.length > 0 && (
                      <div>
                        <button
                          type="button"
                          onClick={() => setShowOtherSubLangs((v) => !v)}
                          className="text-[11px] text-white/60 hover:text-white underline"
                        >
                          {showOtherSubLangs ? "收起其他语种" : `其他语种 (${otherTracks.length})`}
                        </button>
                        {showOtherSubLangs && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {otherTracks.map((t) => (
                              <button
                                key={`oth-${t.lan}`}
                                type="button"
                                onClick={() =>
                                  updateSubtitleConfig({ enabled: true, primaryLang: t.lan })
                                }
                                className={`px-2 py-0.5 rounded text-[11px] ${
                                  primaryTrack?.lan === t.lan
                                    ? "bg-[var(--accent)] text-[var(--accent-foreground)]"
                                    : "bg-white/10 text-white/75"
                                }`}
                              >
                                {t.lan_doc}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {allSubtitleTracks.length > 0 && translatableLangs.length > 0 && (
                      <div className="pt-1.5 border-t border-white/10">
                        <div className="text-[11px] text-white/60 mb-1 flex items-center gap-1">
                          <Sparkles className="w-3 h-3 text-[var(--accent)]" />
                          AI 翻译生成缺失语种
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {translatableLangs.map((lang) => {
                            const isResume = incompleteCoreLangs.includes(lang);
                            return (
                              <button
                                key={`gen-${lang}`}
                                type="button"
                                disabled={translatingLang !== null}
                                onClick={() => void handleTranslateMissingLang(lang)}
                                className="px-2 py-1 rounded bg-white/10 hover:bg-[#00AEEC] text-[11px] text-white disabled:opacity-50"
                              >
                                {translatingLang === lang
                                  ? "翻译中..."
                                  : isResume
                                  ? `补全 ${getCoreLangLabel(lang)}`
                                  : `+ ${getCoreLangLabel(lang)}`}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              <div className="pt-2 border-t border-white/10 space-y-2">
                <div>
                  <div className="flex items-center justify-between text-[11px] text-white/75 mb-1">
                    <span>字幕大小</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        data-testid="btn-sub-smaller"
                        onClick={() =>
                          updateSubtitleConfig({
                            fontScale: Math.max(
                              0.6,
                              Number((localData.subtitleConfig.fontScale - 0.1).toFixed(2))
                            ),
                          })
                        }
                        className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20"
                      >
                        A-
                      </button>
                      <span className="w-10 text-center tabular-nums">
                        {Math.round(localData.subtitleConfig.fontScale * 100)}%
                      </span>
                      <button
                        type="button"
                        data-testid="btn-sub-larger"
                        onClick={() =>
                          updateSubtitleConfig({
                            fontScale: Math.min(
                              2.2,
                              Number((localData.subtitleConfig.fontScale + 0.1).toFixed(2))
                            ),
                          })
                        }
                        className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20"
                      >
                        A+
                      </button>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0.6}
                    max={2.2}
                    step={0.05}
                    value={localData.subtitleConfig.fontScale}
                    onChange={(e) => updateSubtitleConfig({ fontScale: Number(e.target.value) })}
                    className="w-full accent-[var(--accent)]"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-white/75 mb-1">
                    <span>背景透明度</span>
                    <span>{Math.round(localData.subtitleConfig.bgOpacity * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={localData.subtitleConfig.bgOpacity}
                    onChange={(e) => updateSubtitleConfig({ bgOpacity: Number(e.target.value) })}
                    className="w-full accent-[var(--accent)]"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={localData.subtitleConfig.textStroke}
                    data-testid="toggle-subtitle-stroke"
                    onClick={() =>
                      updateSubtitleConfig({ textStroke: !localData.subtitleConfig.textStroke })
                    }
                    className={`px-2.5 py-1 rounded-full border flex items-center justify-between gap-2 text-[11px] transition-colors bp-btn-press ${
                      localData.subtitleConfig.textStroke
                        ? "bg-[rgba(var(--accent-rgb),0.22)] border-[var(--accent)] text-white font-medium"
                        : "bg-white/[0.07] border-white/15 text-white/75 hover:bg-white/15 hover:text-white"
                    }`}
                  >
                    <span>文字描边阴影</span>
                    <span
                      aria-hidden="true"
                      className={`w-1.5 h-1.5 rounded-full shrink-0 transition-colors ${
                        localData.subtitleConfig.textStroke ? "bg-[var(--accent)]" : "bg-white/35"
                      }`}
                    />
                  </button>
                  <button
                    type="button"
                    data-testid="btn-sub-reset"
                    onClick={resetSubtitleConfig}
                    className="px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-[11px] flex items-center gap-1 shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    重置位置与大小
                  </button>
                </div>
              </div>
            </div>
          </HoverPopover>
        );
      case "danmaku":
        return (
          <HoverPopover
            key="danmaku"
            align="right"
            onOpenChange={(open) => handlePopoverOpenChange("danmaku", open)}
            trigger={
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => updateDanmakuConfig({ enabled: !localData.danmakuConfig.enabled })}
                  title="开关弹幕 (D)"
                  className={`px-1.5 py-0.5 rounded text-[11px] font-bold border ${
                    localData.danmakuConfig.enabled
                      ? "border-[var(--accent)] text-[var(--accent)]"
                      : "border-white/40 text-white/60"
                  }`}
                >
                  弹
                </button>
                <button type="button" className="p-1 hover:text-[var(--accent)]" title="弹幕设置">
                  <SlidersHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              </div>
            }
          >
            <div className="w-60 p-3.5 text-xs space-y-2.5">
              <div>
                <div className="flex justify-between mb-1 text-white/80">
                  <span>不透明度</span>
                  <span>{Math.round(localData.danmakuConfig.opacity * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.2}
                  max={1}
                  step={0.05}
                  value={localData.danmakuConfig.opacity}
                  onChange={(e) => updateDanmakuConfig({ opacity: Number(e.target.value) })}
                  className="w-full accent-[var(--accent)]"
                />
              </div>
              <div>
                <div className="flex justify-between mb-1 text-white/80">
                  <span>字号缩放</span>
                  <span>{Math.round(localData.danmakuConfig.fontScale * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.7}
                  max={1.4}
                  step={0.1}
                  value={localData.danmakuConfig.fontScale}
                  onChange={(e) => updateDanmakuConfig({ fontScale: Number(e.target.value) })}
                  className="w-full accent-[var(--accent)]"
                />
              </div>
              <div>
                <div className="flex justify-between mb-1 text-white/80">
                  <span>弹幕速度</span>
                  <span>{localData.danmakuConfig.speed}x</span>
                </div>
                <div className="flex gap-1">
                  {[0.75, 1.0, 1.25].map((sp) => (
                    <button
                      key={sp}
                      type="button"
                      onClick={() => updateDanmakuConfig({ speed: sp })}
                      className={`flex-1 py-0.5 rounded ${
                        localData.danmakuConfig.speed === sp
                          ? "bg-[var(--accent)] text-[var(--accent-foreground)]"
                          : "bg-white/10 text-white/75"
                      }`}
                    >
                      {sp}x
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="flex justify-between mb-1 text-white/80">
                  <span>显示区域</span>
                  <span>{Math.round(localData.danmakuConfig.areaRatio * 100)}%</span>
                </div>
                <div className="flex gap-1">
                  {[0.1, 0.25, 0.5, 0.75, 1.0].map((a) => (
                    <button
                      key={a}
                      type="button"
                      onClick={() => updateDanmakuConfig({ areaRatio: a })}
                      className={`flex-1 py-0.5 rounded text-[11px] ${
                        Math.abs(localData.danmakuConfig.areaRatio - a) < 0.01
                          ? "bg-[var(--accent)] text-[var(--accent-foreground)]"
                          : "bg-white/10 text-white/75"
                      }`}
                    >
                      {Math.round(a * 100)}%
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5 pt-1.5 border-t border-white/10 text-[11px]">
                {(
                  [
                    {
                      key: "blockTop",
                      label: "屏蔽顶部",
                      checked: Boolean(localData.danmakuConfig.blockTop),
                      toggle: () => updateDanmakuConfig({ blockTop: !localData.danmakuConfig.blockTop }),
                    },
                    {
                      key: "blockBottom",
                      label: "屏蔽底部",
                      checked: Boolean(localData.danmakuConfig.blockBottom),
                      toggle: () => updateDanmakuConfig({ blockBottom: !localData.danmakuConfig.blockBottom }),
                    },
                    {
                      key: "blockScroll",
                      label: "屏蔽滚动",
                      checked: Boolean(localData.danmakuConfig.blockScroll),
                      toggle: () => updateDanmakuConfig({ blockScroll: !localData.danmakuConfig.blockScroll }),
                    },
                    {
                      key: "blockColor",
                      label: "屏蔽彩色",
                      checked: Boolean(localData.danmakuConfig.blockColor),
                      toggle: () => updateDanmakuConfig({ blockColor: !localData.danmakuConfig.blockColor }),
                    },
                    {
                      key: "blockLargeFont",
                      label: "屏蔽大字",
                      checked: Boolean(localData.danmakuConfig.blockLargeFont),
                      toggle: () => updateDanmakuConfig({ blockLargeFont: !localData.danmakuConfig.blockLargeFont }),
                    },
                    {
                      key: "preventMask",
                      label: "人像防挡",
                      checked: Boolean(localData.danmakuConfig.preventMask),
                      toggle: () => updateDanmakuConfig({ preventMask: !localData.danmakuConfig.preventMask }),
                    },
                    {
                      key: "mergeSimilar",
                      label: "刷屏折叠",
                      testId: "toggle-merge-danmaku",
                      checked: Boolean(localData.danmakuConfig.mergeSimilar),
                      toggle: () => updateDanmakuConfig({ mergeSimilar: !localData.danmakuConfig.mergeSimilar }),
                    },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    role="switch"
                    aria-checked={item.checked}
                    data-testid={"testId" in item ? item.testId : undefined}
                    onClick={item.toggle}
                    className={`px-2 py-1 rounded-full border flex items-center justify-between gap-1.5 transition-colors bp-btn-press ${
                      item.checked
                        ? "bg-[rgba(var(--accent-rgb),0.22)] border-[var(--accent)] text-white font-medium"
                        : "bg-white/[0.07] border-white/15 text-white/75 hover:bg-white/15 hover:text-white"
                    }`}
                  >
                    <span className="truncate">{item.label}</span>
                    <span
                      aria-hidden="true"
                      className={`w-1.5 h-1.5 rounded-full shrink-0 transition-colors ${
                        item.checked ? "bg-[var(--accent)]" : "bg-white/35"
                      }`}
                    />
                  </button>
                ))}
                <button
                  type="button"
                  role="switch"
                  aria-checked={localData.danmakuConfig.protectSubtitle ?? true}
                  data-testid="toggle-protect-subtitle"
                  onClick={() =>
                    updateDanmakuConfig({
                      protectSubtitle: !(localData.danmakuConfig.protectSubtitle ?? true),
                    })
                  }
                  className={`col-span-2 mt-0.5 px-2.5 py-1.5 rounded-full border flex items-center justify-between gap-2 transition-colors bp-btn-press ${
                    localData.danmakuConfig.protectSubtitle ?? true
                      ? "bg-[#00AEEC]/20 border-[#00AEEC] text-white font-medium"
                      : "bg-white/[0.07] border-white/15 text-white/75 hover:bg-white/15 hover:text-white"
                  }`}
                >
                  <span>防挡字幕保护区（底部留空）</span>
                  <span className="text-[10px] opacity-90 shrink-0">
                    {localData.danmakuConfig.protectSubtitle ?? true ? "已开启" : "已关闭"}
                  </span>
                </button>
                {(localData.danmakuConfig.protectSubtitle ?? true) && (
                  <div className="col-span-2 flex gap-1">
                    {[0.15, 0.2, 0.25, 0.3].map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => updateDanmakuConfig({ subtitleSafeBottomRatio: r })}
                        className={`flex-1 py-0.5 rounded text-[10px] ${
                          Math.abs((localData.danmakuConfig.subtitleSafeBottomRatio ?? 0.2) - r) < 0.01
                            ? "bg-[#00AEEC] text-white font-semibold"
                            : "bg-white/10 text-white/75"
                        }`}
                      >
                        {Math.round(r * 100)}%
                      </button>
                    ))}
                  </div>
                )}
                <div className="col-span-2 pt-1 border-t border-white/10">
                  <div className="flex justify-between text-[10px] text-white/70 mb-0.5">
                    <span>最大同屏密度</span>
                    <span>{localData.danmakuConfig.maxOnScreen ?? 60} 条</span>
                  </div>
                  <input
                    type="range"
                    min={20}
                    max={120}
                    step={10}
                    value={localData.danmakuConfig.maxOnScreen ?? 60}
                    onChange={(e) => updateDanmakuConfig({ maxOnScreen: Number(e.target.value) })}
                    className="w-full accent-[var(--accent)]"
                  />
                </div>
              </div>
            </div>
          </HoverPopover>
        );
      case "enhance": {
        const ENHANCE_MODES: Array<{
          id: "off" | "vivid" | "cinema" | "sharpen";
          label: string;
          desc: string;
        }> = [
          { id: "off", label: "关闭增强", desc: "原始视频色彩输出" },
          { id: "vivid", label: "鲜艳通透", desc: "提升色彩饱和度与明快对比" },
          { id: "cinema", label: "影院质感", desc: "胶片高反差与柔和色调" },
          { id: "sharpen", label: "锐化超清", desc: "边缘卷积锐化改善低码率糊感" },
        ];
        const active = enhancePreset !== "off";
        return (
          <HoverPopover
            key="enhance"
            align="center"
            onOpenChange={(open) => handlePopoverOpenChange("enhance", open)}
            trigger={
              <button
                type="button"
                data-testid="ctrl-enhance"
                onClick={() => {
                  const order: Array<"off" | "vivid" | "cinema" | "sharpen"> = [
                    "off",
                    "vivid",
                    "cinema",
                    "sharpen",
                  ];
                  const next = order[(order.indexOf(enhancePreset) + 1) % order.length];
                  setEnhancePreset(next);
                  const meta = ENHANCE_MODES.find((m) => m.id === next);
                  showToast(`帧彩视界：${meta?.label || next}`, next === "off" ? "info" : "success");
                }}
                title="画质增强（帧彩视界）"
                className={`p-1.5 rounded hover:bg-white/15 transition-all ${
                  active
                    ? "text-[var(--accent)] drop-shadow-[0_0_6px_var(--accent-glow)]"
                    : "text-white/85"
                }`}
              >
                <Wand2 className="w-4 h-4" strokeWidth={1.75} />
              </button>
            }
          >
            <div className="w-48 p-2 text-xs space-y-1" data-testid="popover-enhance">
              <div className="px-2 py-1 text-[11px] font-semibold text-white/70 border-b border-white/10">
                帧彩视界 · 画质增强
              </div>
              {ENHANCE_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setEnhancePreset(m.id)}
                  className={`w-full px-2.5 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 transition-colors ${
                    enhancePreset === m.id
                      ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                      : "hover:bg-white/10 text-white"
                  }`}
                >
                  <div>
                    <div>{m.label}</div>
                    <div className="text-[10px] text-white/50">{m.desc}</div>
                  </div>
                  {enhancePreset === m.id && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
              ))}
            </div>
          </HoverPopover>
        );
      }
      case "skipOp": {
        const SKIP_OPTS: Array<{ id: 15 | 30 | 85 | "peak"; label: string }> = [
          { id: 15, label: "快进 +15s" },
          { id: 30, label: "快进 +30s" },
          { id: 85, label: "跳过片头 +85s" },
          { id: "peak", label: "跳转下一高能峰值" },
        ];
        return (
          <HoverPopover
            key="skipOp"
            align="center"
            onOpenChange={(open) => handlePopoverOpenChange("skipOp", open)}
            trigger={
              <button
                type="button"
                data-testid="ctrl-skip-op"
                onClick={() => handleSkipOp()}
                title={
                  skipOpStep === "peak"
                    ? "点击空降下一弹幕高能峰值"
                    : `点击快进 +${skipOpStep}s（跳过片头）`
                }
                className="px-1.5 py-1 rounded hover:bg-white/15 hover:text-[var(--accent)] flex items-center gap-0.5 text-[11px] font-medium"
              >
                {skipOpStep === "peak" ? (
                  <Zap className="w-3.5 h-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                ) : (
                  <FastForward className="w-3.5 h-3.5" strokeWidth={1.75} />
                )}
                <span className="tabular-nums">
                  {skipOpStep === "peak" ? "高能" : `+${skipOpStep}s`}
                </span>
              </button>
            }
          >
            <div className="w-44 p-2 text-xs space-y-1" data-testid="popover-skip-op">
              <div className="px-2 py-1 text-[11px] font-semibold text-white/70 border-b border-white/10">
                跳过片头 / 高能空降
              </div>
              {SKIP_OPTS.map((opt) => (
                <button
                  key={String(opt.id)}
                  type="button"
                  onClick={() => {
                    setSkipOpStep(opt.id);
                    handleSkipOp(opt.id);
                  }}
                  className={`w-full px-2.5 py-1.5 rounded-lg text-left flex items-center justify-between transition-colors ${
                    skipOpStep === opt.id
                      ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                      : "hover:bg-white/10 text-white"
                  }`}
                >
                  <span>{opt.label}</span>
                  {skipOpStep === opt.id && <Check className="w-3.5 h-3.5" />}
                </button>
              ))}
            </div>
          </HoverPopover>
        );
      }
      case "screenshot":
        return (
          <HoverPopover
            key="screenshot"
            align="center"
            onOpenChange={(open) => handlePopoverOpenChange("screenshot", open)}
            trigger={
              <button
                type="button"
                data-testid="ctrl-screenshot"
                onClick={() => void handleScreenshot(screenshotIncludeDanmaku)}
                title={
                  screenshotIncludeDanmaku
                    ? "一帧截图（含弹幕层）"
                    : "一帧截图（纯净画面）"
                }
                className="p-1.5 rounded hover:bg-white/15 hover:text-[var(--accent)] transition-colors"
              >
                <Camera className="w-4 h-4" strokeWidth={1.75} />
              </button>
            }
          >
            <div className="w-44 p-2 text-xs space-y-1" data-testid="popover-screenshot">
              <div className="px-2 py-1 text-[11px] font-semibold text-white/70 border-b border-white/10">
                一帧截图
              </div>
              <button
                type="button"
                onClick={() => {
                  setScreenshotIncludeDanmaku(false);
                  void handleScreenshot(false);
                }}
                className={`w-full px-2.5 py-1.5 rounded-lg text-left flex items-center justify-between hover:bg-white/10 ${
                  !screenshotIncludeDanmaku ? "text-[var(--accent)] font-medium" : "text-white"
                }`}
              >
                <span>截取纯净画面</span>
                {!screenshotIncludeDanmaku && <Check className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setScreenshotIncludeDanmaku(true);
                  void handleScreenshot(true);
                }}
                className={`w-full px-2.5 py-1.5 rounded-lg text-left flex items-center justify-between hover:bg-white/10 ${
                  screenshotIncludeDanmaku ? "text-[var(--accent)] font-medium" : "text-white"
                }`}
              >
                <span>截取含当前弹幕层</span>
                {screenshotIncludeDanmaku && <Check className="w-3.5 h-3.5" />}
              </button>
            </div>
          </HoverPopover>
        );
      case "abLoop": {
        const hasA = abLoop.a !== null;
        const hasB = abLoop.b !== null;
        return (
          <HoverPopover
            key="abLoop"
            align="center"
            onOpenChange={(open) => handlePopoverOpenChange("abLoop", open)}
            trigger={
              <button
                type="button"
                data-testid="ctrl-ab-loop"
                onClick={handleAbLoopToggle}
                title={
                  hasA && hasB
                    ? `AB 循环中 (${formatDuration(abLoop.a!)} - ${formatDuration(abLoop.b!)})，点击取消`
                    : hasA
                    ? `已标记 A 点 (${formatDuration(abLoop.a!)})，点击标记 B 点`
                    : "AB 循环复读"
                }
                className={`p-1.5 rounded hover:bg-white/15 flex items-center gap-0.5 transition-colors ${
                  hasA ? "text-[var(--accent)]" : "text-white/85"
                }`}
              >
                <Repeat className="w-4 h-4" strokeWidth={1.75} />
                {hasA && (
                  <span className="text-[10px] font-bold leading-none">
                    {hasB ? "AB" : "A"}
                  </span>
                )}
              </button>
            }
          >
            <div className="w-52 p-2.5 text-xs space-y-2" data-testid="popover-ab-loop">
              <div className="font-semibold text-white/80 border-b border-white/10 pb-1">
                AB 循环复读
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-white/65">A 起点</span>
                <span className="font-mono text-[#00AEEC]">
                  {abLoop.a !== null ? formatDuration(abLoop.a) : "未设置"}
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-white/65">B 终点</span>
                <span className="font-mono text-[var(--accent)]">
                  {abLoop.b !== null ? formatDuration(abLoop.b) : "未设置"}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setAbLoop((prev) => ({
                      a: currentTime,
                      b: prev.b !== null && prev.b > currentTime + 0.5 ? prev.b : null,
                    }));
                    showToast(`已设 A 点：${formatDuration(currentTime)}`, "info");
                  }}
                  className="px-2 py-1 rounded bg-white/10 hover:bg-[#00AEEC]/30 text-[11px]"
                >
                  设当前为 A
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const start = abLoop.a ?? 0;
                    if (currentTime <= start + 0.5) {
                      showToast("B 点需晚于 A 点", "info");
                      return;
                    }
                    setAbLoop({ a: start, b: currentTime });
                    showToast(
                      `AB 循环：${formatDuration(start)} → ${formatDuration(currentTime)}`,
                      "success"
                    );
                  }}
                  className="px-2 py-1 rounded bg-white/10 hover:bg-[rgba(var(--accent-rgb),0.3)] text-[11px]"
                >
                  设当前为 B
                </button>
              </div>
              {(hasA || hasB) && (
                <button
                  type="button"
                  onClick={() => {
                    setAbLoop({ a: null, b: null });
                    showToast("已清除 AB 循环", "info");
                  }}
                  className="w-full py-1 rounded bg-white/10 hover:bg-red-500/30 text-[11px] text-white/85"
                >
                  清除循环区间
                </button>
              )}
            </div>
          </HoverPopover>
        );
      }
      case "aspect": {
        return (
          <HoverPopover
            key="aspect"
            align="center"
            onOpenChange={(open) => handlePopoverOpenChange("aspect", open)}
            trigger={
              <button
                type="button"
                data-testid="ctrl-aspect"
                onClick={(e) => e.stopPropagation()}
                title={
                  rotationDeg !== 0
                    ? `画面调整（已旋转 ${rotationDeg}°）`
                    : "画面调整（比例 / 旋转 / 翻转）"
                }
                className={`relative p-1.5 rounded hover:bg-white/15 transition-colors bp-btn-press ${
                  hasCustomTransform ? "text-[var(--accent)]" : "text-white/85"
                }`}
              >
                <Ratio className="w-4 h-4" strokeWidth={1.75} />
                {hasCustomTransform && (
                  <span
                    aria-hidden="true"
                    className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[var(--accent)]"
                  />
                )}
              </button>
            }
          >
            {renderVideoTransformPanel(false)}
          </HoverPopover>
        );
      }
      case "listenEye": {
        const active = audioOnlyMode || eyeCareMode || Boolean(sleepTimerBadge);
        return (
          <HoverPopover
            key="listenEye"
            align="center"
            onOpenChange={(open) => handlePopoverOpenChange("listenEye", open)}
            trigger={
              <button
                type="button"
                data-testid="ctrl-listen-eye"
                onClick={() => {
                  setAudioOnlyMode((v) => {
                    const next = !v;
                    showToast(next ? "已切换至听视频模式" : "已恢复视频画面", "info");
                    return next;
                  });
                }}
                title={
                  sleepTimerBadge
                    ? `听视频 / 护眼 / 睡眠定时（${sleepTimerBadge}）`
                    : "听视频 / 深夜护眼 / 睡眠定时"
                }
                className={`p-1.5 rounded hover:bg-white/15 transition-colors flex items-center gap-1 ${
                  active ? "text-[var(--accent)]" : "text-white/85"
                }`}
              >
                {eyeCareMode && !audioOnlyMode ? (
                  <Moon className="w-4 h-4" strokeWidth={1.75} />
                ) : (
                  <Headphones className="w-4 h-4" strokeWidth={1.75} />
                )}
                {listenEyeVisibleOnBar && sleepTimerBadge && (
                  <span
                    data-testid="sleep-timer-badge"
                    className="px-1 py-0.5 rounded bg-emerald-500/25 text-emerald-300 text-[10px] leading-none font-mono tabular-nums"
                  >
                    {sleepTimerBadge}
                  </span>
                )}
              </button>
            }
          >
            <div className="w-56 p-2.5 text-xs space-y-2" data-testid="popover-listen-eye">
              <div className="font-semibold text-white/75 border-b border-white/10 pb-1">
                听视频 / 深夜护眼
              </div>
              <div className="flex items-center justify-between px-1 py-1 rounded hover:bg-white/5">
                <span className="flex items-center gap-1.5">
                  <Headphones className="w-3.5 h-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                  <span>纯音频听视频</span>
                </span>
                <ToggleSwitch
                  size="sm"
                  ariaLabel="纯音频听视频"
                  checked={audioOnlyMode}
                  onChange={(checked) => setAudioOnlyMode(checked)}
                />
              </div>
              <div className="flex items-center justify-between px-1 py-1 rounded hover:bg-white/5">
                <span className="flex items-center gap-1.5">
                  <Moon className="w-3.5 h-3.5 text-amber-400" strokeWidth={1.75} />
                  <span>深夜暖色温护眼</span>
                </span>
                <ToggleSwitch
                  size="sm"
                  ariaLabel="深夜暖色温护眼"
                  checked={eyeCareMode}
                  onChange={(checked) => setEyeCareMode(checked)}
                />
              </div>
              {renderSleepTimerSection()}
            </div>
          </HoverPopover>
        );
      }
      case "miniFloat":
        if (!onToggleMiniFloating) return null;
        return (
          <button
            key="miniFloat"
            type="button"
            data-testid="ctrl-mini-float"
            onClick={onToggleMiniFloating}
            title="应用内悬浮小窗（切换标签保持播放）"
            className={`px-1.5 py-1 rounded text-[11px] hover:bg-white/15 ${
              miniFloating ? "text-[var(--accent)]" : ""
            }`}
          >
            小窗
          </button>
        );
      case "alwaysOnTop":
        return (
          <button
            key="alwaysOnTop"
            type="button"
            onClick={() => void toggleAlwaysOnTopMini()}
            title="桌面置顶迷你小窗"
            className={`p-1.5 rounded hover:bg-white/15 ${alwaysOnTopMini ? "text-[var(--accent)]" : ""}`}
          >
            <Pin className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
        );
      case "pip":
        return (
          <button
            key="pip"
            type="button"
            onClick={() => void togglePip()}
            title="画中画 (P)"
            className="p-1.5 rounded hover:bg-white/15"
          >
            <PictureInPicture2 className="w-4 h-4" strokeWidth={1.75} />
          </button>
        );
      case "widescreen":
        return (
          <button
            key="widescreen"
            type="button"
            onClick={onToggleWidescreen}
            title="宽屏模式 (T)"
            className={`p-1.5 rounded hover:bg-white/15 ${widescreen ? "text-[var(--accent)]" : ""}`}
          >
            <Monitor className="w-4 h-4" strokeWidth={1.75} />
          </button>
        );
      case "webFullscreen":
        return (
          <button
            key="webFullscreen"
            type="button"
            onClick={onToggleWebFullscreen}
            title="网页全屏 (W)"
            className={`px-1.5 py-1 rounded text-[11px] hover:bg-white/15 ${
              webFullscreen ? "text-[var(--accent)]" : ""
            }`}
          >
            {webFullscreen ? "退出全屏" : "网页全屏"}
          </button>
        );
      default:
        return null;
    }
  };

  return (
    <>
      <svg className="hidden" aria-hidden="true">
        <defs>
          <filter id="bilipure-sharpen-filter">
            <feConvolveMatrix
              order="3"
              kernelMatrix="0 -0.45 0 -0.45 2.8 -0.45 0 -0.45 0"
              preserveAlpha="true"
            />
          </filter>
        </defs>
      </svg>

      {lightOff && !isFullscreenLayout && (
        <div
          onClick={() => setLightOff(false)}
          className="fixed inset-0 z-40 bg-black/88 transition-opacity"
        />
      )}

      <div
        ref={containerRef}
        data-testid="video-player"
        data-tab-id={tabId || ""}
        data-bvid={bvid}
        data-mini-floating={String(miniFloating)}
        data-playing={String(isPlaying)}
        data-rate={String(effectiveRate)}
        data-time={currentTime.toFixed(1)}
        data-volume={String(Math.round(volume * 100))}
        data-muted={String(muted)}
        data-danmaku={String(localData.danmakuConfig.enabled)}
        data-widescreen={String(widescreen)}
        data-webfullscreen={String(webFullscreen)}
        data-sysfullscreen={String(systemFullscreen)}
        data-page={String(currentPage)}
        data-playmode={playMode}
        data-cursor-hidden={String(cursorHidden)}
        style={
          miniFloating
            ? {
                visibility: "visible",
                pointerEvents: "auto",
                right: `${resolvedMiniPos.right}px`,
                bottom: `${resolvedMiniPos.bottom}px`,
              }
            : undefined
        }
        onPointerEnter={() => {
          if (miniFloating) setMiniHovered(true);
        }}
        onPointerMove={(e) => {
          handleContainerPointerMove(e);
          handleMiniPointerMove(e);
        }}
        onPointerDown={(e) => {
          wakeInteraction();
          handleMiniPointerDown(e);
        }}
        onPointerUp={finishMiniDrag}
        onPointerCancel={finishMiniDrag}
        onPointerLeave={() => {
          setMiniHovered(false);
          handleContainerPointerLeave();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          const rect = e.currentTarget.getBoundingClientRect();
          setContextMenu({
            x: Math.min(rect.width - 200, Math.max(8, e.clientX - rect.left)),
            y: Math.min(rect.height - 190, Math.max(8, e.clientY - rect.top)),
          });
        }}
        className={`bg-black select-none overflow-hidden ${containerLayoutClass} ${
          lightOff && !isFullscreenLayout ? "z-50" : ""
        } ${cursorHidden ? "player-cursor-hidden" : ""}`}
      >
        <div className="w-full h-full flex items-center justify-center overflow-hidden">
          {playMode === "mock" ? (
            <canvas
              ref={mockCanvasRef}
              width={960}
              height={540}
              onClick={handleSurfaceClick}
              style={{
                width: videoRenderStyle.width,
                height: videoRenderStyle.height,
                objectFit: videoRenderStyle.objectFit,
                transform: videoRenderStyle.transform,
                filter: combinedVideoFilter,
              }}
              className="shrink-0 cursor-pointer transition-[filter] duration-200"
            />
          ) : (
            <video
              ref={videoRef}
              crossOrigin="anonymous"
              onClick={handleSurfaceClick}
              onLoadedMetadata={() => {
                const v = videoRef.current;
                if (v && v.videoWidth > 0 && v.videoHeight > 0) {
                  setVideoIntrinsicSize({ width: v.videoWidth, height: v.videoHeight });
                }
              }}
              onResize={() => {
                const v = videoRef.current;
                if (v && v.videoWidth > 0 && v.videoHeight > 0) {
                  setVideoIntrinsicSize({ width: v.videoWidth, height: v.videoHeight });
                }
              }}
              onPlay={() => {
                setIsPlaying(true);
                if (tabId) claimPlayback(tabId);
                resumeAudioEnhancer(videoRef.current);
                reportProgressNow(videoRef.current?.currentTime || currentTime, true);
              }}
              onPause={() => {
                setIsPlaying(false);
                reportProgressNow(videoRef.current?.currentTime || currentTime, true);
              }}
              onWaiting={() => setIsBuffering(true)}
              onPlaying={() => {
                setIsBuffering(false);
                setHasFrame(true);
              }}
              onLoadedData={() => {
                const v = videoRef.current;
                setIsBuffering(false);
                setHasFrame((v?.videoWidth || 0) > 0);
                if (v && v.videoWidth > 0 && v.videoHeight > 0) {
                  setVideoIntrinsicSize({ width: v.videoWidth, height: v.videoHeight });
                }
              }}
              onTimeUpdate={() => {
                const v = videoRef.current;
                if (!v) return;
                setCurrentTime(v.currentTime);
                setDuration(v.duration || 0);
                if (v.videoWidth > 0 && !hasFrame) setHasFrame(true);
                if (v.buffered.length > 0) {
                  setBufferedEnd(v.buffered.end(v.buffered.length - 1));
                }
              }}
              onEnded={() => {
                if (sleepTimerRef.current.mode === "end-of-episode") {
                  setIsPlaying(false);
                  void reportProgressNow(duration || currentTime, true);
                  setSleepTimer(DEFAULT_SLEEP_TIMER_STATE);
                  showToast("当前集已播完，睡眠定时已自动暂停播放", "info");
                  return;
                }
                if (localData.settings.loopPlay) return;
                setIsPlaying(false);
                if (localData.settings.autoPlayNext && currentPage < pages.length) {
                  void reportProgressNow(duration || currentTime, true);
                  onSelectPage(currentPage + 1);
                } else {
                  void triggerTerminalPlaybackEnded(duration || currentTime);
                }
              }}
              style={{
                width: videoRenderStyle.width,
                height: videoRenderStyle.height,
                objectFit: videoRenderStyle.objectFit,
                transform: videoRenderStyle.transform,
                filter: combinedVideoFilter,
              }}
              className="shrink-0 cursor-pointer transition-[filter] duration-200"
            />
          )}
        </div>

        {/* 深夜暖色温护眼遮罩层 */}
        {eyeCareMode && (
          <div
            data-testid="player-eyecare-overlay"
            className="pointer-events-none absolute inset-0 bg-amber-500/[0.08] mix-blend-multiply z-[8]"
          />
        )}

        {/* 纯音频听视频模式遮罩 */}
        {audioOnlyMode && (
          <div
            data-testid="player-audio-only-overlay"
            onClick={handleSurfaceClick}
            className="absolute inset-0 z-[15] bg-[#101218]/95 flex flex-col items-center justify-center p-6 cursor-pointer overflow-hidden"
          >
            {coverUrl && (
              <BiliImage
                src={coverUrl}
                proxyInfo={proxyInfo}
                fallbackType="cover"
                alt={title}
                className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-20 blur-2xl scale-110"
              />
            )}
            <div className="relative z-10 flex flex-col items-center gap-3 max-w-md text-center">
              <div className="w-24 h-24 rounded-2xl overflow-hidden border border-white/20 shadow-2xl bg-black/40 flex items-center justify-center">
                {coverUrl ? (
                  <BiliImage
                    src={coverUrl}
                    proxyInfo={proxyInfo}
                    fallbackType="cover"
                    alt={title}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <EmptyState
                    variant="audio"
                    title=""
                    className="!p-0 [&_>div]:mb-0 [&_h3]:hidden"
                  />
                )}
              </div>
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[var(--accent-soft)] border border-[rgba(var(--accent-rgb),0.4)] text-[var(--accent)] text-[11px] font-medium">
                <Headphones className="w-3 h-3" strokeWidth={1.75} />
                <span>
                  {initialAudioOnly
                    ? "离线纯音频 (M4A) 播放中"
                    : "听视频模式 · 纯音频播放中"}
                </span>
              </div>
              <div className="text-sm font-medium text-white line-clamp-2">{title}</div>
              <div className="flex items-end gap-1 h-6 mt-1">
                {[0.4, 0.9, 0.6, 1, 0.5, 0.85, 0.45, 0.95, 0.65, 0.75, 0.5, 0.8].map((h, i) => (
                  <span
                    key={i}
                    style={{
                      height: `${Math.round(h * 22)}px`,
                      animationDelay: `${i * 0.09}s`,
                      animationPlayState: isPlaying ? "running" : "paused",
                    }}
                    className="w-1 rounded-full bg-gradient-to-t from-[var(--accent)] to-[#00AEEC] animate-audio-bar"
                  />
                ))}
              </div>
              {!initialAudioOnly && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setAudioOnlyMode(false);
                  }}
                  className="mt-1 px-3 py-1 rounded-full bg-white/10 hover:bg-white/20 text-white/85 text-[11px] backdrop-blur-md transition-colors"
                >
                  返回视频画面
                </button>
              )}
            </div>
          </div>
        )}

        {/* 悬浮小窗操作按钮：回到原标签页 / 复位位置 / 关闭悬浮小窗 */}
        {miniFloating && (
          <div
            className={`absolute top-0 left-0 right-0 z-40 p-2 flex items-center justify-between ${
              isDraggingMini ? "cursor-grabbing" : "cursor-grab"
            }`}
          >
            {!isTabActive && onReturnToTab ? (
              <button
                type="button"
                data-testid="mini-return-tab"
                onClick={(e) => {
                  e.stopPropagation();
                  onReturnToTab();
                }}
                className="pointer-events-auto px-2 py-0.5 rounded-full bg-black/75 hover:bg-[var(--accent)] text-[var(--accent-foreground)] text-[11px] font-medium shadow transition-colors"
                title="回到视频详情页"
              >
                回到原标签
              </button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-1.5">
              {savedMiniPos && (
                <button
                  type="button"
                  data-testid="mini-reset-pos"
                  onClick={(e) => {
                    e.stopPropagation();
                    setMiniDragPos(null);
                    updateUiPreferences({ miniPlayerPos: null });
                  }}
                  className="pointer-events-auto w-6 h-6 rounded-full bg-black/70 hover:bg-[var(--accent)] text-[var(--accent-foreground)] flex items-center justify-center transition-colors"
                  title="复位到右下角默认位置"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              )}
              {onCloseMiniFloating && (
                <button
                  type="button"
                  data-testid="mini-close-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseMiniFloating();
                  }}
                  className="pointer-events-auto w-6 h-6 rounded-full bg-black/70 hover:bg-[var(--accent)] text-[var(--accent-foreground)] flex items-center justify-center transition-colors"
                  title="关闭悬浮小窗"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* 严格同步视频时钟的 60fps 弹幕层 */}
        <DanmakuCanvas
          danmakus={danmakus}
          currentTime={currentTime}
          isPlaying={isPlaying}
          isBuffering={isBuffering}
          hasFrame={hasFrame}
          playbackRate={effectiveRate}
          config={localData.danmakuConfig}
          blockedKeywords={localData.blockedKeywords}
          isVisible={isTabActive || miniFloating}
        />

        {/* 三语自由双字幕层（支持独立时间轴、无级缩放与画幅内自由拖动） */}
        <SubtitleOverlay
          containerRef={containerRef}
          primaryCue={primaryCue}
          secondaryCue={secondaryCue}
          config={localData.subtitleConfig}
          isFullscreen={isFullscreenLayout}
          onUpdatePosition={(posX, posY) => updateSubtitleConfig({ posX, posY })}
          onDragStateChange={(d) => {
            isDraggingSubtitleRef.current = d;
            if (d) {
              clearIdleTimer();
              setCursorHidden(false);
            } else {
              scheduleIdleHide();
            }
          }}
        />

        {/* 本地流媒体代理未就绪报错浮层（禁止纯黑屏静默 return） */}
        {proxyReady && !proxyInfo && playMode !== "mock" && (
          <div
            data-testid="player-proxy-error-overlay"
            className="absolute inset-0 z-25 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="max-w-md w-full rounded-xl border border-white/15 bg-zinc-900/95 p-4 text-center space-y-3 shadow-2xl">
              <div className="text-sm font-semibold text-white">本地流媒体代理未就绪</div>
              <div className="text-[11px] text-white/70 leading-relaxed break-words">
                {proxyInitError || "无法连接到本地 127.0.0.1 流媒体代理服务，音视频与图片暂不可用。"}
              </div>
              <div className="flex items-center justify-center gap-2 pt-0.5">
                <button
                  type="button"
                  data-testid="btn-player-retry-proxy"
                  disabled={retryingProxy}
                  onClick={async () => {
                    setRetryingProxy(true);
                    try {
                      const info = await retryInitProxy();
                      if (info) {
                        resetFailoverBudget();
                        setPlaybackError(null);
                        setRetryNonce((n) => n + 1);
                        void onRefreshPlayUrl?.();
                      }
                    } finally {
                      setRetryingProxy(false);
                    }
                  }}
                  className="bp-btn-press px-3.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-medium disabled:opacity-60 transition-colors"
                >
                  {retryingProxy ? "重连中..." : "重试连接本地代理"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 加载缓冲指示（实时显示当前尝试节点与快捷降级按钮） */}
        {isBuffering && playMode !== "mock" && !playbackError && proxyInfo && (() => {
          const progressText = formatBufferingProgressText(bufferingDetail);
          const canSwitchH264 =
            playMode === "dash" &&
            activeCodecKindRef.current !== "avc" &&
            hasPlayableAvcStream(playUrlData);
          const hasMp4Fallback =
            playMode === "dash" &&
            Boolean(playUrlData?.fallback_durl?.length || playUrlData?.durl?.length);
          return (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center z-20 p-4">
              <div
                className="pointer-events-auto px-4 py-3 rounded-xl bg-black/80 border border-white/10 text-white flex flex-col items-center gap-2 shadow-xl max-w-sm"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="text-xs flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
                  <span>正在缓冲加载视频流...</span>
                </div>
                {progressText && (
                  <div
                    data-testid="player-buffering-progress"
                    className="text-[11px] text-white/65 font-mono text-center break-all"
                  >
                    {progressText}
                  </div>
                )}
                {bufferingStalled && (
                  <div
                    data-testid="player-buffering-stalled-tip"
                    className="text-[11px] text-amber-300/90 text-center"
                  >
                    缓冲停滞，可尝试切换编码、MP4 兜底或重新加载流
                  </div>
                )}
                {(canSwitchH264 || hasMp4Fallback || bufferingStalled) && (
                  <div className="flex items-center justify-center flex-wrap gap-2 pt-0.5">
                    {canSwitchH264 && (
                      <button
                        type="button"
                        data-testid="btn-loading-switch-h264"
                        onClick={() => {
                          resetFailoverBudget();
                          setFailedCodecs(["av1", "hevc"]);
                          setVideoCandidateIdx(0);
                          setAudioCandidateIdx(0);
                          setMp4CandidateIdx(0);
                          setPlayMode("dash");
                          setBufferingStalled(false);
                          setRetryNonce((n) => n + 1);
                        }}
                        className="bp-btn-press px-2.5 py-1 rounded-md border border-white/25 hover:bg-white/15 text-[11px] text-white/90 transition-colors"
                      >
                        立即切换 H.264
                      </button>
                    )}
                    {hasMp4Fallback && (
                      <button
                        type="button"
                        data-testid="btn-loading-switch-mp4"
                        onClick={() => {
                          resetFailoverBudget();
                          setMp4CandidateIdx(0);
                          setPlayMode("mp4");
                          setBufferingStalled(false);
                          setRetryNonce((n) => n + 1);
                        }}
                        className="bp-btn-press px-2.5 py-1 rounded-md border border-white/25 hover:bg-white/15 text-[11px] text-white/90 transition-colors"
                      >
                        切换 MP4 兜底
                      </button>
                    )}
                    {bufferingStalled && (
                      <button
                        type="button"
                        data-testid="btn-loading-retry-stream"
                        onClick={() => {
                          resetFailoverBudget();
                          setBufferingStalled(false);
                          setRetryNonce((n) => n + 1);
                        }}
                        className="bp-btn-press px-2.5 py-1 rounded-md border border-white/25 hover:bg-white/15 text-[11px] text-white/90 transition-colors"
                      >
                        重新加载流
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* 终态可视化诊断报错浮层（停止转圈，仅显示脱敏 CDN 域名与快捷恢复按钮） */}
        {playbackError && !hasFrame && playMode !== "mock" && proxyInfo && (() => {
          const friendly = humanizeBiliError(playbackError.detail || playbackError.label);
          const hasMp4Fallback =
            playMode !== "mp4" &&
            Boolean(playUrlData?.fallback_durl?.length || playUrlData?.durl?.length);
          return (
            <div
              data-testid="player-stream-error-overlay"
              className="absolute inset-0 z-25 flex items-center justify-center bg-black/82 backdrop-blur-sm p-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="max-w-md w-full rounded-xl border border-white/15 bg-zinc-900/95 p-4 text-center space-y-3 shadow-2xl">
                <div className="text-sm font-semibold text-white">{friendly.title}</div>
                <div className="rounded-lg bg-black/45 border border-white/10 px-3 py-2 text-left text-[11px] font-mono space-y-1 text-white/80">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-white/50 font-sans">失败类型</span>
                    <span className="text-amber-300 font-semibold">{playbackError.label}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-white/50 font-sans">CDN 节点</span>
                    <span className="truncate max-w-[220px]">{playbackError.failedHost || "未知节点"}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-white/50 font-sans">当前流信息</span>
                    <span>
                      {playMode.toUpperCase()} · {activeCodecKindRef.current.toUpperCase()}
                    </span>
                  </div>
                </div>
                <div className="text-[11px] text-white/65 leading-relaxed">{friendly.advice}</div>
                {webviewProxyReachable === false && (
                  <div
                    data-testid="player-proxy-blocked-hint"
                    className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-left text-[11px] text-amber-200 leading-relaxed space-y-0.5"
                  >
                    <div>
                      检测到 WebView 无法访问本地回环代理（127.0.0.1），请检查系统防火墙、安全软件或代理工具是否拦截了 msedgewebview2.exe 访问 127.0.0.1。
                    </div>
                    {webviewProxyProbeError && (
                      <div className="font-mono text-[10px] text-amber-300/90 break-all">
                        探活详情：{webviewProxyProbeError}
                      </div>
                    )}
                  </div>
                )}
                <div className="flex items-center justify-center flex-wrap gap-2 pt-0.5">
                  <button
                    type="button"
                    data-testid="btn-player-retry"
                    onClick={() => {
                      resetFailoverBudget();
                      setFailedCodecs([]);
                      setVideoCandidateIdx(0);
                      setAudioCandidateIdx(0);
                      setMp4CandidateIdx(0);
                      setPlaybackError(null);
                      setIsBuffering(true);
                      setPlayMode(localTaskId ? "local" : "dash");
                      setRetryNonce((n) => n + 1);
                      void onRefreshPlayUrl?.();
                    }}
                    className="bp-btn-press px-3.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-medium transition-colors"
                  >
                    重试加载
                  </button>
                  <button
                    type="button"
                    data-testid="btn-player-force-h264"
                    onClick={() => {
                      resetFailoverBudget();
                      updateSettings({ codecPreference: "avc" });
                      setFailedCodecs(["av1", "hevc"]);
                      setVideoCandidateIdx(0);
                      setAudioCandidateIdx(0);
                      setMp4CandidateIdx(0);
                      setPlaybackError(null);
                      setIsBuffering(true);
                      setPlayMode("dash");
                      setRetryNonce((n) => n + 1);
                      if (!playUrlData) {
                        void onRefreshPlayUrl?.();
                      }
                    }}
                    className="bp-btn-press px-3.5 py-1.5 rounded-lg border border-[rgba(var(--accent-rgb),0.55)] bg-[rgba(var(--accent-rgb),0.15)] text-white hover:bg-[rgba(var(--accent-rgb),0.28)] text-xs font-medium transition-colors"
                  >
                    强制切换 H.264
                  </button>
                  {hasMp4Fallback && (
                    <button
                      type="button"
                      data-testid="btn-player-switch-mp4"
                      onClick={() => {
                        resetFailoverBudget();
                        setMp4CandidateIdx(0);
                        setPlaybackError(null);
                        setIsBuffering(true);
                        setPlayMode("mp4");
                        setRetryNonce((n) => n + 1);
                      }}
                      className="bp-btn-press px-3.5 py-1.5 rounded-lg border border-white/25 text-white/90 hover:bg-white/10 text-xs font-medium transition-colors"
                    >
                      切换 MP4 兜底
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })()}

        {/* 长按 → 临时加速 HUD（支持 ↑/↓ 动态调速） */}
        {holdSpeedActive !== null && (
          <div
            data-testid="hold-speed-hud"
            className="absolute top-4 left-1/2 -translate-x-1/2 z-30 px-3.5 py-1.5 rounded-full bg-black/75 text-white text-xs font-semibold flex items-center gap-1.5 shadow-lg backdrop-blur-sm"
          >
            <FastForward className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span>{holdSpeedActive.toFixed(1)}x 快进中 · 按 ↑/↓ 调速</span>
          </div>
        )}

        {/* 滚轮调节音量 / 微调进度 / 倍速切换轻量中央 HUD */}
        {wheelHud && (
          <div
            data-testid="player-wheel-hud"
            className="pointer-events-none absolute inset-0 flex items-center justify-center z-30"
          >
            <div className="px-4 py-2.5 rounded-xl bg-black/78 text-white text-xs font-semibold shadow-xl backdrop-blur-md flex flex-col items-center gap-1.5 min-w-[128px]">
              <span className="tabular-nums">{wheelHud.label}</span>
              {wheelHud.ratio !== undefined && (
                <div className="w-24 h-1 rounded-full bg-white/25 overflow-hidden">
                  <div
                    className="h-full bg-[var(--accent)] transition-all duration-75"
                    style={{ width: `${Math.max(0, Math.min(100, wheelHud.ratio * 100))}%` }}
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {/* 空降助手自动跳过轻提示（来源标记 + 跳过区间 + 一键回跳 + 本视频不再跳过此段） */}
        {undoBanner && (
          <div
            data-testid="sponsor-undo-toast"
            className="absolute bottom-16 left-4 z-30 flex items-center flex-wrap gap-2 px-3 py-2 rounded-lg bg-black/86 text-white text-xs border border-white/15 shadow-lg backdrop-blur-sm max-w-[92%]"
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                undoBanner.segment.source === "danmaku"
                  ? "bg-[#38BDF8]"
                  : undoBanner.segment.source === "ai"
                  ? "bg-[#A855F7]"
                  : undoBanner.segment.source === "atmosphere"
                  ? "bg-[#F59E0B]"
                  : "bg-[#00D400]"
              }`}
            />
            <span className="px-1.5 py-0.5 rounded bg-white/12 text-[10px] font-medium text-white/90 shrink-0">
              {undoBanner.sourceLabel}
            </span>
            <span>
              已跳过{undoBanner.detailLabel}{" "}
              <span className="tabular-nums font-medium">{undoBanner.rangeLabel}</span>
            </span>
            <button
              type="button"
              data-testid="sponsor-undo-btn"
              onClick={() => void executeUndoSkip()}
              className="text-[#00AEEC] hover:underline font-semibold shrink-0"
            >
              跳错了？回退 (Backspace)
            </button>
            <button
              type="button"
              data-testid="sponsor-never-skip-btn"
              onClick={() => {
                sponsorGuardRef.current.mark(undoBanner.segment, "dismissed");
                bumpSponsorGuardVersion((v) => v + 1);
                if (undoBannerTimerRef.current !== null) {
                  window.clearTimeout(undoBannerTimerRef.current);
                  undoBannerTimerRef.current = null;
                }
                setUndoBanner(null);
                showToast("本视频将不再自动跳过此区间", "info");
              }}
              className="text-white/65 hover:text-white text-[11px] shrink-0"
            >
              本视频不再跳过此段
            </button>
          </div>
        )}

        {/* 手动空降提示浮卡（本地弹幕指路弹窗或外置仅提示分类） */}
        {activeManualSponsor && (
          <div
            data-testid={
              activeManualSponsor.source === "danmaku"
                ? "danmaku-airdrop-prompt"
                : "manual-sponsor-prompt"
            }
            className="absolute bottom-16 right-4 z-30 flex items-center gap-2 px-3 py-2 rounded-lg bg-black/84 text-white text-xs border border-white/15 shadow-lg backdrop-blur-sm"
          >
            {activeManualSponsor.source === "danmaku" ||
            activeManualSponsor.source === "atmosphere" ||
            activeManualSponsor.source === "ai" ? (
              <button
                type="button"
                data-testid={
                  activeManualSponsor.source === "danmaku"
                    ? "danmaku-airdrop-jump-btn"
                    : `${activeManualSponsor.source}-sponsor-jump-btn`
                }
                onClick={() => {
                  sponsorGuardRef.current.mark(activeManualSponsor, "manual_skipped");
                  bumpSponsorGuardVersion((v) => v + 1);
                  performSeek(activeManualSponsor.endTime, false);
                  incrementSponsorSkipCount();
                }}
                className={`px-2.5 py-1 rounded font-semibold transition-colors ${
                  activeManualSponsor.source === "ai"
                    ? "bg-[#A855F7] hover:bg-[#B975F9] text-white"
                    : activeManualSponsor.source === "atmosphere"
                    ? "bg-[#F59E0B] hover:bg-[#FBBF24] text-slate-950"
                    : "bg-[#00D1FF] hover:bg-[#33DBFF] text-slate-950"
                }`}
              >
                {activeManualSponsor.source === "ai"
                  ? "AI 识广"
                  : activeManualSponsor.source === "atmosphere"
                  ? "疑似恰饭"
                  : "弹幕识别"}
                ：跳过至 {formatDuration(activeManualSponsor.endTime)}
                {activeManualSponsor.evidenceCount
                  ? `（${activeManualSponsor.evidenceCount}条）`
                  : activeManualSponsor.confidence !== undefined
                  ? `（${Math.round(activeManualSponsor.confidence * 100)}%）`
                  : ""}
              </button>
            ) : (
              <>
                <span className="text-[#00AEEC] font-medium">
                  社区标记 · {SPONSOR_COLORS[activeManualSponsor.category]?.label || "推广"} (
                  {formatDuration(activeManualSponsor.startTime)} →{" "}
                  {formatDuration(activeManualSponsor.endTime)})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    sponsorGuardRef.current.mark(activeManualSponsor, "manual_skipped");
                    bumpSponsorGuardVersion((v) => v + 1);
                    performSeek(activeManualSponsor.endTime, false);
                    incrementSponsorSkipCount();
                  }}
                  className="px-2.5 py-1 rounded bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] font-semibold"
                >
                  空降跳过
                </button>
              </>
            )}
            <button
              type="button"
              aria-label="忽略此次空降提示"
              onClick={() => {
                sponsorGuardRef.current.mark(activeManualSponsor, "dismissed");
                bumpSponsorGuardVersion((v) => v + 1);
              }}
              className="p-0.5 rounded hover:bg-white/15 text-white/70 hover:text-white"
              title="本次播放不再提示"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* 视频统计信息与空降诊断面板 */}
        {showNerdsPanel && (
          <div
            data-testid="video-nerds-panel"
            onClick={(e) => e.stopPropagation()}
            className="absolute top-3 left-3 z-40 w-96 max-h-[75%] overflow-y-auto p-3 rounded-xl bg-black/88 border border-white/15 text-[11px] text-white/90 space-y-1.5 font-mono backdrop-blur-md shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/15 pb-1.5 mb-1">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setNerdsTab("stats")}
                  className={`px-2 py-0.5 rounded text-[11px] font-sans font-semibold ${
                    nerdsTab === "stats" ? "bg-[var(--accent)] text-[var(--accent-foreground)]" : "text-white/65 hover:text-white"
                  }`}
                >
                  视频信息
                </button>
                <button
                  type="button"
                  data-testid="tab-sponsor-diag"
                  onClick={() => setNerdsTab("sponsor")}
                  className={`px-2 py-0.5 rounded text-[11px] font-sans font-semibold ${
                    nerdsTab === "sponsor" ? "bg-[#00AEEC] text-white" : "text-white/65 hover:text-white"
                  }`}
                >
                  空降诊断
                </button>
              </div>
              <button type="button" onClick={() => setShowNerdsPanel(false)}>
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {nerdsTab === "stats" ? (
              <div className="space-y-1">
                <div>播放模式: {playMode.toUpperCase()} · {QUALITY_LABELS[activeQuality] || activeQuality}</div>
                <div>编码与分辨率: {nerdsInfo.codec} · {nerdsInfo.resolution}</div>
                <div>当前倍速: {effectiveRate}x{failedCodecs.length ? ` · 已降级排除: ${failedCodecs.join(",")}` : ""}</div>
                <div>码率: {nerdsInfo.bitrateKbps ? `${nerdsInfo.bitrateKbps} kbps` : "自适应"}</div>
                <div>缓冲进度: {formatDuration(bufferedEnd)} (超前 {(bufferedEnd - currentTime).toFixed(1)}s)</div>
                <div className="truncate">代理: {nerdsInfo.proxyUrl ? redactUrlToken(nerdsInfo.proxyUrl) : "Mock"}</div>
                {playbackError && (
                  <div className="text-amber-400">
                    诊断: {playbackError.label} · {playbackError.failedHost || "未知节点"}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-1.5 font-sans text-[11px]" data-testid="sponsor-diag-content">
                {sponsorDiagnostics ? (
                  <>
                    <div className="p-2 rounded bg-white/8 space-y-0.5">
                      <div className="font-semibold text-[#00AEEC]">结论：{sponsorDiagnostics.skipReasonSummary}</div>
                      <div>BSB 社区：{sponsorDiagnostics.bsbStatus}{sponsorDiagnostics.bsbHttpStatus ? ` (HTTP ${sponsorDiagnostics.bsbHttpStatus})` : ""} · {sponsorDiagnostics.bsbElapsedMs}ms · 原始 {sponsorDiagnostics.bsbRawCount} / 合并 {sponsorDiagnostics.bsbMergedCount} 段</div>
                      <div className="text-white/60 text-[10px]">{sponsorDiagnostics.bsbDetail}</div>
                    </div>
                    <div className="p-2 rounded bg-white/8 space-y-0.5">
                      <div>弹幕分片：{sponsorDiagnostics.danmakuLoadStats.loadedSegments}/{sponsorDiagnostics.danmakuLoadStats.totalSegments} 段（失败 {sponsorDiagnostics.danmakuLoadStats.failedSegments}）</div>
                      <div>已扫描：{sponsorDiagnostics.danmakuScannedCount} 条（预期总量 {sponsorDiagnostics.danmakuExpectedTotal}）· 命中时间戳 {sponsorDiagnostics.danmakuRawMatchCount} 条</div>
                      <div>坐标聚类：{sponsorDiagnostics.danmakuAcceptedCount} 段（补充 {sponsorDiagnostics.danmakuComplementedCount}）· 氛围推测：{sponsorDiagnostics.atmosphereAcceptedCount} 段（候选 {sponsorDiagnostics.atmosphereClusters.length} 簇）</div>
                    </div>
                    <div className="p-2 rounded bg-white/8 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#C084FC]">
                          AI 识广：{aiSponsorLoading ? "识别中..." : sponsorDiagnostics.aiStatus}
                          {sponsorDiagnostics.aiFromCache ? " · 缓存" : ""}
                        </span>
                        {onTriggerAiSponsor && (
                          <button
                            type="button"
                            disabled={aiSponsorLoading}
                            onClick={() => void onTriggerAiSponsor(sponsorDiagnostics.aiStatus !== "idle" && sponsorDiagnostics.aiStatus !== "no_api_key")}
                            className="px-2 py-0.5 rounded bg-[#A855F7]/80 hover:bg-[#A855F7] text-white text-[10px] disabled:opacity-50"
                          >
                            {aiSponsorLoading
                              ? "分析中"
                              : sponsorDiagnostics.aiStatus === "idle" || sponsorDiagnostics.aiStatus === "no_api_key"
                              ? "AI 立即识广"
                              : "强制重识"}
                          </button>
                        )}
                      </div>
                      <div className="text-white/70 text-[10px]">
                        模型：{sponsorDiagnostics.aiModel || localData.settings.aiSponsorModel || "deepseek-v4.1-flash-1214"} · 耗时 {sponsorDiagnostics.aiElapsedMs}ms · 采纳 {sponsorDiagnostics.aiAcceptedCount} 段
                      </div>
                      <div className="text-white/55 text-[10px]">{sponsorDiagnostics.aiDetail}</div>
                    </div>
                    {sponsorDiagnostics.effectiveSegments.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-white/70 font-semibold">生效区间 ({sponsorDiagnostics.effectiveSegments.length})</div>
                        {sponsorDiagnostics.effectiveSegments.map((s) => (
                          <div key={s.uuid} className="px-2 py-1 rounded bg-white/6 flex items-center justify-between gap-2">
                            <span className="truncate">
                              [
                              {s.source === "danmaku"
                                ? "弹幕"
                                : s.source === "ai"
                                ? "AI"
                                : s.source === "atmosphere"
                                ? "氛围"
                                : "BSB"}
                              ] {SPONSOR_COLORS[s.category]?.label || s.category}{" "}
                              {formatDuration(s.startTime)}→{formatDuration(s.endTime)}
                            </span>
                            <span className="shrink-0 text-[10px] text-[#00D1FF]">
                              {s.strategy === "prompt" ? "仅提示" : "自动跳"}
                              {s.confidence !== undefined ? ` ${Math.round(s.confidence * 100)}%` : ""}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    {sponsorDiagnostics.atmosphereClusters.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-white/70 font-semibold">氛围候选簇 ({sponsorDiagnostics.atmosphereClusters.length})</div>
                        {sponsorDiagnostics.atmosphereClusters.slice(0, 4).map((c, idx) => (
                          <div key={idx} className="px-2 py-1 rounded bg-white/5 text-[10px] space-y-0.5">
                            <div className="flex justify-between gap-1">
                              <span>
                                {formatDuration(c.startTime)}→{formatDuration(c.endTime)} · {c.totalCount}条(强{c.confirmCount}) · 分{c.score}
                                {c.alignedChapter ? ` · 对齐《${c.alignedChapter}》` : ""}
                              </span>
                              <span className={c.accepted ? "text-emerald-400 shrink-0" : "text-amber-400 shrink-0"}>
                                {c.accepted ? `${Math.round(c.confidence * 100)}%` : c.rejectReason || "拒绝"}
                              </span>
                            </div>
                            <div className="text-white/50 truncate">{c.samples.join(" | ")}</div>
                          </div>
                        ))}
                      </div>
                    )}
                    {sponsorDiagnostics.danmakuClusters.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-white/70 font-semibold">弹幕候选簇 ({sponsorDiagnostics.danmakuClusters.length})</div>
                        {sponsorDiagnostics.danmakuClusters.slice(0, 5).map((c, idx) => (
                          <div key={idx} className="px-2 py-1 rounded bg-white/5 text-[10px] space-y-0.5">
                            <div className="flex justify-between">
                              <span>
                                {formatDuration(c.startTime)}→{formatDuration(c.endTime)} · {c.count}票(强{c.strongCount}) · 置信{Math.round(c.confidence * 100)}%
                              </span>
                              <span className={c.accepted ? "text-emerald-400" : "text-amber-400"}>
                                {c.accepted ? "采纳" : c.rejectReason || "拒绝"}
                              </span>
                            </div>
                            <div className="text-white/50 truncate">{c.samples.join(" | ")}</div>
                          </div>
                        ))}
                      </div>
                    )}
                    {sponsorGuardRef.current.getEntries().length > 0 && (
                      <div className="text-[10px] text-white/60">
                        已处理/豁免记录：{sponsorGuardRef.current.getEntries().map((e) => `${formatDuration(e.startTime)}-${formatDuration(e.endTime)}(${e.reason})`).join("、")}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="text-white/60">暂无空降诊断数据</div>
                )}
              </div>
            )}
          </div>
        )}

        {/* 自定义 B 站风格右键菜单 */}
        {contextMenu && (
          <div
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onClick={(e) => e.stopPropagation()}
            className="absolute z-50 w-48 py-1.5 rounded-xl bg-[#18191C]/95 border border-white/15 shadow-2xl text-xs text-white backdrop-blur-md"
          >
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(`https://www.bilibili.com/video/${bvid}`);
                showToast("已复制视频链接", "success");
                setContextMenu(null);
              }}
              className="w-full px-3.5 py-2 text-left hover:bg-white/10 flex items-center gap-2"
            >
              <Copy className="w-3.5 h-3.5" /> 复制视频链接
            </button>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(
                  `https://www.bilibili.com/video/${bvid}?t=${Math.floor(currentTime)}`
                );
                showToast(`已复制空降时间链接 (${formatDuration(currentTime)})`, "success");
                setContextMenu(null);
              }}
              className="w-full px-3.5 py-2 text-left hover:bg-white/10 flex items-center gap-2"
            >
              <Copy className="w-3.5 h-3.5 text-[#00AEEC]" /> 复制当前时间点链接
            </button>
            <button
              type="button"
              onClick={() => {
                void handleScreenshot();
                setContextMenu(null);
              }}
              className="w-full px-3.5 py-2 text-left hover:bg-white/10 flex items-center gap-2"
            >
              <Camera className="w-3.5 h-3.5" /> 视频截图
            </button>
            {onQuickAddBookmark && (
              <button
                type="button"
                data-testid="ctx-add-bookmark"
                onClick={() => {
                  const base = playMode === "mock" ? mockTimeRef.current : currentTime;
                  onQuickAddBookmark(normalizeVideoNoteTime(base));
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 text-left hover:bg-white/10 flex items-center gap-2"
              >
                <BookmarkPlus className="w-3.5 h-3.5 text-[var(--accent)]" /> 打时间书签 (B)
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setTransformState((prev) => ({ ...prev, flipH: !prev.flipH }));
                setContextMenu(null);
              }}
              className="w-full px-3.5 py-2 text-left hover:bg-white/10 flex items-center gap-2"
            >
              <FlipHorizontal className="w-3.5 h-3.5" /> {flipH ? "关闭水平镜像" : "开启水平镜像"}
            </button>
            <div className="my-1 border-t border-white/10" />
            <button
              type="button"
              onClick={() => {
                setNerdsTab("stats");
                setShowNerdsPanel((v) => !v);
                setContextMenu(null);
              }}
              className="w-full px-3.5 py-2 text-left hover:bg-white/10 flex items-center gap-2 text-[var(--accent)]"
            >
              <Info className="w-3.5 h-3.5" /> 视频统计信息
            </button>
            <button
              type="button"
              data-testid="ctx-open-sponsor-diag"
              onClick={() => {
                setNerdsTab("sponsor");
                setShowNerdsPanel(true);
                setContextMenu(null);
              }}
              className="w-full px-3.5 py-2 text-left hover:bg-white/10 flex items-center gap-2 text-[#00AEEC]"
            >
              <Zap className="w-3.5 h-3.5" /> 空降诊断日志
            </button>
            <button
              type="button"
              data-testid="ctx-open-shortcut-cheatsheet"
              onClick={() => {
                setShortcutCheatsheetOpen(true);
                setContextMenu(null);
              }}
              className="w-full px-3.5 py-2 text-left hover:bg-white/10 flex items-center gap-2 text-white/90"
            >
              <Keyboard className="w-3.5 h-3.5" /> 快捷键速查 (?)
            </button>
          </div>
        )}

        {/* 中央暂停按钮 */}
        {!isPlaying && !isBuffering && !playbackError && (
          <button
            type="button"
            onClick={togglePlay}
            aria-label="播放视频"
            className="absolute inset-0 m-auto w-14 h-14 rounded-full bg-black/55 hover:bg-[rgba(var(--accent-rgb),0.9)] text-white flex items-center justify-center z-20 transition-colors"
          >
            <Play className="w-7 h-7 fill-white ml-0.5" />
          </button>
        )}

        {/* 右下角一帧截图缩略图轻提示 */}
        {screenshotPreview && !miniFloating && (
          <div
            data-testid="screenshot-preview-toast"
            onClick={(e) => e.stopPropagation()}
            className="absolute bottom-16 right-3 z-40 w-52 rounded-xl border border-white/20 bg-[#18191C]/92 backdrop-blur-md shadow-2xl p-2 text-white text-[11px]"
          >
            <div className="relative aspect-video rounded-lg overflow-hidden bg-black mb-1.5">
              <img
                src={screenshotPreview.dataUrl}
                alt="截图预览"
                className="w-full h-full object-cover"
              />
              <button
                type="button"
                onClick={() => setScreenshotPreview(null)}
                className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/70 hover:bg-[var(--accent)] flex items-center justify-center"
                title="关闭预览"
              >
                <X className="w-3 h-3" />
              </button>
              <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono tabular-nums">
                {formatDuration(screenshotPreview.timeSec)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 px-0.5">
              <span className="text-white/85 truncate">
                {screenshotPreview.savedToClipboard ? "已复制到剪贴板" : "已下载截图"}
              </span>
              <a
                href={screenshotPreview.dataUrl}
                download={`${bvid}_${Math.floor(screenshotPreview.timeSec)}s.png`}
                className="text-[var(--accent)] hover:underline font-medium shrink-0"
              >
                另存
              </a>
            </div>
          </div>
        )}

        {/* 播放器底栏工具定制悬浮面板 */}
        {showToolbarCustomizer && !miniFloating && (
          <div
            data-testid="player-toolbar-customizer"
            onClick={(e) => e.stopPropagation()}
            className="absolute bottom-14 right-3 z-40 w-80 max-h-[75%] overflow-y-auto rounded-xl border border-white/15 bg-[#18191C]/95 backdrop-blur-md shadow-2xl p-3 text-xs text-white bp-popover-enter"
          >
            <div className="flex items-center justify-between pb-2 mb-2 border-b border-white/10">
              <span className="font-semibold text-white">底栏工具定制</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    updateUiPreferences({
                      playerToolbarOrder: [...ALL_PLAYER_TOOLBAR_ITEMS],
                      playerToolbarHidden: [...DEFAULT_PLAYER_TOOLBAR_HIDDEN],
                    })
                  }
                  className="text-[11px] text-white/65 hover:text-[var(--accent)] flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  恢复默认
                </button>
                <button
                  type="button"
                  onClick={() => setShowToolbarCustomizer(false)}
                  className="p-0.5 rounded hover:bg-white/10 text-white/70"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <p className="text-[11px] text-white/55 mb-2">
              取消勾选的按钮将收纳进「更多 ⋮」；播放、音量、全屏常驻保留
            </p>
            <div className="space-y-1">
              {toolbarOrder.map((toolId, idx) => {
                const isHidden = hiddenToolbarSet.has(toolId);
                return (
                  <div
                    key={toolId}
                    draggable
                    onDragStart={() => setDragToolId(toolId)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragToolId && dragToolId !== toolId) {
                        updateUiPreferences({
                          playerToolbarOrder: reorderByDrop(toolbarOrder, dragToolId, toolId),
                        });
                      }
                      setDragToolId(null);
                    }}
                    onDragEnd={() => setDragToolId(null)}
                    className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg border transition-colors ${
                      dragToolId === toolId
                        ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                        : "border-white/10 bg-white/5 hover:border-white/25"
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <GripVertical className="w-3.5 h-3.5 text-white/45 cursor-grab shrink-0" />
                      <ToggleSwitch
                        size="sm"
                        ariaLabel={PLAYER_TOOLBAR_META[toolId].label}
                        checked={!isHidden}
                        onChange={(show) => {
                          const nextHidden = show
                            ? uiPrefs.playerToolbarHidden.filter((x) => x !== toolId)
                            : [...uiPrefs.playerToolbarHidden, toolId];
                          updateUiPreferences({ playerToolbarHidden: nextHidden });
                        }}
                      />
                      <span className={isHidden ? "text-white/45 line-through" : "font-medium"}>
                        {PLAYER_TOOLBAR_META[toolId].label}
                      </span>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() =>
                          updateUiPreferences({
                            playerToolbarOrder: moveOrderItem(toolbarOrder, toolId, -1),
                          })
                        }
                        title="左移 / 靠前"
                        className="p-1 rounded hover:bg-white/15 disabled:opacity-30"
                      >
                        <ArrowLeft className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === toolbarOrder.length - 1}
                        onClick={() =>
                          updateUiPreferences({
                            playerToolbarOrder: moveOrderItem(toolbarOrder, toolId, 1),
                          })
                        }
                        title="右移 / 靠后"
                        className="p-1 rounded hover:bg-white/15 disabled:opacity-30"
                      >
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 选集侧边抽屉 */}
        {showPartDrawer && pages.length > 1 && (
          <div
            data-testid="part-drawer"
            className="absolute right-0 top-0 bottom-12 w-64 bg-black/88 backdrop-blur-md z-30 p-3 overflow-y-auto border-l border-white/10"
          >
            <div className="text-xs font-semibold text-white mb-2">选集 ({pages.length})</div>
            <div className="flex flex-col gap-1.5">
              {pages.map((p) => (
                <button
                  key={p.cid}
                  type="button"
                  onClick={() => {
                    onSelectPage(p.page);
                    setShowPartDrawer(false);
                  }}
                  className={`text-left px-2.5 py-2 rounded text-xs transition-colors ${
                    p.page === currentPage
                      ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-medium"
                      : "text-white/80 hover:bg-white/10"
                  }`}
                >
                  P{p.page} {p.part}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* 底部全悬停控制栏（加强雪地/高光画面底部渐变遮罩与轻微阴影） */}
        <div
          style={{
            background:
              "linear-gradient(to top, rgba(0,0,0,0.82) 0%, rgba(0,0,0,0.45) 55%, transparent 100%)",
          }}
          className={`pointer-events-none absolute inset-x-0 bottom-0 z-30 pt-10 pb-2.5 px-3 transition-opacity duration-200 ${
            showControls || !isPlaying ? "opacity-100" : "opacity-0"
          }`}
        >
          {/* 进度条 + 指针捕获平滑拖拽 + 雪碧图预览 + 高能曲线 + 章节分割 + SponsorBlock 颜色段 */}
          {(() => {
            const displayRatio =
              dragSeekRatio !== null
                ? dragSeekRatio
                : duration > 0
                ? Math.min(1, Math.max(0, currentTime / duration))
                : 0;
            return (
              <div
                ref={seekBarRef}
                data-testid="player-seekbar"
                className={`relative h-5 -my-0.5 flex items-center cursor-pointer group/seek touch-none select-none ${
                  showControls || !isPlaying ? "pointer-events-auto" : "pointer-events-none"
                }`}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.preventDefault();
                  e.stopPropagation();
                  isSeekingRef.current = true;
                  clearIdleTimer();
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // ignore
                  }
                  const ratio = calcSeekRatio(e.clientX);
                  dragSeekRatioRef.current = ratio;
                  setDragSeekRatio(ratio);
                  setHoverSeek({ ratio, time: ratio * (duration || 0) });
                }}
                onPointerMove={(e) => {
                  const ratio = calcSeekRatio(e.clientX);
                  setHoverSeek({ ratio, time: ratio * (duration || 0) });
                  if (isSeekingRef.current) {
                    dragSeekRatioRef.current = ratio;
                    setDragSeekRatio(ratio);
                  }
                }}
                onPointerUp={(e) => {
                  if (!isSeekingRef.current) return;
                  e.stopPropagation();
                  try {
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    }
                  } catch {
                    // ignore
                  }
                  const ratio = dragSeekRatioRef.current ?? calcSeekRatio(e.clientX);
                  isSeekingRef.current = false;
                  dragSeekRatioRef.current = null;
                  setDragSeekRatio(null);
                  seekTo(ratio * (duration || 0));
                  scheduleIdleHide();
                }}
                onPointerCancel={(e) => {
                  if (!isSeekingRef.current) return;
                  try {
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    }
                  } catch {
                    // ignore
                  }
                  isSeekingRef.current = false;
                  dragSeekRatioRef.current = null;
                  setDragSeekRatio(null);
                  scheduleIdleHide();
                }}
                onPointerLeave={() => {
                  if (!isSeekingRef.current) {
                    setHoverSeek(null);
                  }
                }}
                onClick={(e) => e.stopPropagation()}
              >
                {/* 悬停/拖拽缩略图与时间胶囊 */}
                {hoverSeek && (
                  <div
                    style={{ left: `${Math.min(92, Math.max(8, hoverSeek.ratio * 100))}%` }}
                    className="absolute bottom-6 -translate-x-1/2 flex flex-col items-center pointer-events-none z-40"
                  >
                    {videoshotFrameStyle && (
                      <div
                        className="w-[160px] h-[90px] rounded-md border border-white/30 bg-black overflow-hidden shadow-xl mb-1"
                        style={{
                          backgroundImage: `url("${videoshotFrameStyle.url}")`,
                          backgroundSize: `${videoshotFrameStyle.xLen * 100}% ${videoshotFrameStyle.yLen * 100}%`,
                          backgroundPosition: `${(videoshotFrameStyle.col / Math.max(1, videoshotFrameStyle.xLen - 1)) * 100}% ${(videoshotFrameStyle.row / Math.max(1, videoshotFrameStyle.yLen - 1)) * 100}%`,
                        }}
                      />
                    )}
                    <div className="px-2 py-0.5 rounded bg-black/90 text-white text-[11px] tabular-nums whitespace-nowrap shadow">
                      {formatDuration(hoverSeek.time)}
                      {hoverChapter ? ` · ${hoverChapter.content}` : ""}
                      {hoverSponsor
                        ? ` · ${
                            hoverSponsor.source === "danmaku"
                              ? `弹幕坐标${
                                  hoverSponsor.confidence !== undefined
                                    ? ` (${Math.round(hoverSponsor.confidence * 100)}%)`
                                    : ""
                                }`
                              : hoverSponsor.source === "ai"
                              ? `AI 识广${
                                  hoverSponsor.confidence !== undefined
                                    ? ` (${Math.round(hoverSponsor.confidence * 100)}%)`
                                    : ""
                                }${hoverSponsor.reason ? ` · ${hoverSponsor.reason}` : ""}`
                              : hoverSponsor.source === "atmosphere"
                              ? `氛围推测疑似恰饭${
                                  hoverSponsor.confidence !== undefined
                                    ? ` (${Math.round(hoverSponsor.confidence * 100)}%)`
                                    : ""
                                }`
                              : `BSB · ${
                                  SPONSOR_COLORS[hoverSponsor.category]?.label ||
                                  hoverSponsor.category
                                }`
                          }`
                        : ""}
                    </div>
                    {hoverNote && (
                      <div className="mt-1 px-2 py-0.5 rounded bg-[var(--accent)] text-[var(--accent-foreground)] text-[10px] font-medium max-w-[220px] truncate shadow">
                        书签 {formatDuration(hoverNote.timeSec)} ·{" "}
                        {hoverNote.content || "时间书签"}
                      </div>
                    )}
                  </div>
                )}

                {/* 高能曲线（悬停进度条时柔和浮现） */}
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="absolute inset-x-0 bottom-2.5 h-4 w-full opacity-0 group-hover/seek:opacity-55 transition-opacity pointer-events-none"
                >
                  <path d={energyPath} fill="rgba(255,255,255,0.45)" />
                </svg>

                <div
                  className={`relative w-full transition-all bg-white/25 rounded-full overflow-hidden ${
                    dragSeekRatio !== null ? "h-[6px]" : "h-[3px] group-hover/seek:h-[5px]"
                  }`}
                >
                  <div
                    style={{ width: `${duration ? (bufferedEnd / duration) * 100 : 0}%` }}
                    className="absolute inset-y-0 left-0 bg-white/40"
                  />
                  {duration > 0 &&
                    sponsorSegments
                      .filter((seg) => {
                        if (seg.source === "danmaku") return danmakuAirdropMode !== "off";
                        if (seg.source === "atmosphere") return atmosphereSponsorMode !== "off";
                        if (seg.source === "ai") return aiSponsorEnabled;
                        return (
                          localData.settings.sponsorBlockEnabled &&
                          localData.settings.sponsorCategories.includes(seg.category)
                        );
                      })
                      .map((seg) => {
                        const src = seg.source || "server";
                        const meta = SPONSOR_COLORS[seg.category];
                        const confPct =
                          seg.confidence !== undefined ? ` · 置信度${Math.round(seg.confidence * 100)}%` : "";
                        const titleText =
                          src === "danmaku"
                            ? `弹幕坐标空降 (${formatDuration(seg.startTime)} → ${formatDuration(seg.endTime)}${
                                seg.evidenceCount ? ` · ${seg.evidenceCount}条弹幕` : ""
                              }${confPct})`
                            : src === "ai"
                            ? `AI 识广 (${formatDuration(seg.startTime)} → ${formatDuration(seg.endTime)}${confPct}${
                                seg.reason ? ` · ${seg.reason}` : ""
                              })`
                            : src === "atmosphere"
                            ? `氛围推测疑似恰饭 (${formatDuration(seg.startTime)} → ${formatDuration(seg.endTime)}${confPct}${
                                seg.reason ? ` · ${seg.reason}` : ""
                              })`
                            : `BSB ${meta?.label || seg.category} (${formatDuration(seg.startTime)} - ${formatDuration(seg.endTime)})`;
                        const bgColor =
                          src === "danmaku"
                            ? "#38BDF8"
                            : src === "ai"
                            ? "#A855F7"
                            : src === "atmosphere"
                            ? "#F59E0B"
                            : meta?.color || "#00D400";
                        const bgImage =
                          src === "danmaku" || src === "atmosphere"
                            ? "repeating-linear-gradient(45deg, rgba(255,255,255,0.28) 0 3px, transparent 3px 6px)"
                            : src === "ai"
                            ? "repeating-linear-gradient(-45deg, rgba(255,255,255,0.22) 0 2px, transparent 2px 5px)"
                            : undefined;
                        return (
                          <div
                            key={seg.uuid}
                            data-sponsor-source={src}
                            title={titleText}
                            style={{
                              left: `${(seg.startTime / duration) * 100}%`,
                              width: `${((seg.endTime - seg.startTime) / duration) * 100}%`,
                              backgroundColor: bgColor,
                              backgroundImage: bgImage,
                            }}
                            className="absolute inset-y-0 z-10 opacity-90"
                          />
                        );
                      })}
                  {/* 章节分割点 */}
                  {duration > 0 &&
                    chapters.map((ch, idx) => (
                      <div
                        key={`${ch.from}-${idx}`}
                        style={{ left: `${(ch.from / duration) * 100}%` }}
                        className="absolute inset-y-0 w-[2px] bg-black/80 z-20"
                      />
                    ))}
                  {/* AB 循环区间高亮色带与锚点 */}
                  {duration > 0 && abLoop.a !== null && abLoop.b !== null && (
                    <div
                      data-testid="seek-ab-range"
                      style={{
                        left: `${(abLoop.a / duration) * 100}%`,
                        width: `${((abLoop.b - abLoop.a) / duration) * 100}%`,
                      }}
                      className="absolute inset-y-0 bg-gradient-to-r from-[#00AEEC] to-[var(--accent)] opacity-85 z-20"
                    />
                  )}
                  {duration > 0 && abLoop.a !== null && (
                    <div
                      style={{ left: `${(abLoop.a / duration) * 100}%` }}
                      title={`A点：${formatDuration(abLoop.a)}`}
                      className="absolute inset-y-0 w-[3px] bg-[#00AEEC] z-25"
                    />
                  )}
                  {duration > 0 && abLoop.b !== null && (
                    <div
                      style={{ left: `${(abLoop.b / duration) * 100}%` }}
                      title={`B点：${formatDuration(abLoop.b)}`}
                      className="absolute inset-y-0 w-[3px] bg-[var(--accent)] z-25"
                    />
                  )}
                  <div
                    data-testid="seek-progress-fill"
                    style={{ width: `${displayRatio * 100}%` }}
                    className="absolute inset-y-0 left-0 bg-[var(--accent)] z-10"
                  />
                </div>

                {/* 进度条时间轴笔记/书签标记（置于 overflow-hidden 轨道外侧避免裁切） */}
                {duration > 0 &&
                  videoNotes.map((note) => {
                    const pct = Math.min(100, Math.max(0, (note.timeSec / duration) * 100));
                    return (
                      <div
                        key={note.id}
                        data-testid="seek-note-marker"
                        title={`书签 ${formatDuration(note.timeSec)}：${note.content || "时间书签"}`}
                        style={{ left: `${pct}%` }}
                        className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-2 h-2 rotate-45 rounded-[1px] bg-[var(--accent)] border border-white shadow-sm z-25"
                      />
                    );
                  })}

                {/* 可拖拽滑块圆点 */}
                <div
                  data-testid="seek-thumb"
                  style={{ left: `${displayRatio * 100}%` }}
                  className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-[var(--accent)] border-2 border-white shadow-md z-30 transition-transform duration-100 ${
                    dragSeekRatio !== null
                      ? "opacity-100 scale-125"
                      : "opacity-0 group-hover/seek:opacity-100 scale-100"
                  }`}
                />
              </div>
            );
          })()}

          <div
            className={`mt-0.5 flex items-center justify-between text-white text-xs [text-shadow:0_1px_3px_rgba(0,0,0,0.85)] [&_svg]:drop-shadow-[0_1px_2px_rgba(0,0,0,0.75)] ${
              showControls || !isPlaying ? "pointer-events-auto" : "pointer-events-none"
            }`}
          >
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={isPlaying ? "暂停" : "播放"}
                className="p-1 hover:text-[var(--accent)] transition-colors"
              >
                {isPlaying ? <Pause className="w-4 h-4 fill-white" /> : <Play className="w-4 h-4 fill-white" />}
              </button>

              {pages.length > 1 && (
                <button
                  type="button"
                  disabled={currentPage >= pages.length}
                  onClick={() => onSelectPage(currentPage + 1)}
                  title="下一P (])"
                  className="p-1 hover:text-[var(--accent)] disabled:opacity-40"
                >
                  <SkipForward className="w-4 h-4" />
                </button>
              )}

              <span className="tabular-nums text-[12px] text-white/90" data-testid="player-time-display">
                {formatDuration(dragSeekRatio !== null ? dragSeekRatio * (duration || 0) : currentTime)} / {formatDuration(duration)}
              </span>

              {!miniFloating && onQuickAddBookmark && (
                <button
                  type="button"
                  data-testid="btn-player-add-bookmark"
                  onClick={() => {
                    const base = playMode === "mock" ? mockTimeRef.current : currentTime;
                    onQuickAddBookmark(normalizeVideoNoteTime(base));
                  }}
                  title="在当前时间点打书签 (B)"
                  aria-label="打时间书签"
                  className="p-1 rounded hover:bg-white/15 hover:text-[var(--accent)] transition-colors"
                >
                  <BookmarkPlus className="w-4 h-4" strokeWidth={1.75} />
                </button>
              )}
            </div>

            {!miniFloating && (
              <div className="flex items-center gap-1 flex-wrap justify-end">
                {toolbarOrder
                  .filter((id) => !hiddenToolbarSet.has(id))
                  .map((id) => renderCustomizableTool(id))}

                {/* 核心常驻：音量滑块 + Web Audio 音频增强（300% 增益 / 5档预设 / 单声道合并） */}
                {(() => {
                  const hasAudioEnhancement = audioGain > 1 || audioPreset !== "off" || audioMono;
                  const badgeLabel =
                    audioGain > 1
                      ? audioMono
                        ? `${Math.round(audioGain * 100)}%·单`
                        : `${Math.round(audioGain * 100)}%`
                      : audioMono
                      ? "单"
                      : audioPreset !== "off"
                      ? "EQ"
                      : "";
                  const titleParts = ["静音 (M)"];
                  if (audioGain > 1) titleParts.push(`音量增益 ${Math.round(audioGain * 100)}%`);
                  if (audioPreset !== "off") titleParts.push(`音效 ${audioPreset}`);
                  if (audioMono) titleParts.push("单声道合并");
                  return (
                    <HoverPopover
                      align="center"
                      onOpenChange={(open) => handlePopoverOpenChange("volume", open)}
                      trigger={
                        <button
                          type="button"
                          data-testid="ctrl-volume"
                          onClick={() => toggleUserMute()}
                          title={titleParts.join(" · ")}
                          className={`p-1.5 rounded hover:bg-white/15 hover:text-[var(--accent)] flex items-center gap-1 transition-colors ${
                            hasAudioEnhancement ? "text-[var(--accent)]" : ""
                          }`}
                        >
                          {muted || volume === 0 ? (
                            <VolumeX className="w-4 h-4" strokeWidth={1.75} />
                          ) : (
                            <Volume2 className="w-4 h-4" strokeWidth={1.75} />
                          )}
                          {badgeLabel && (
                            <span
                              data-testid="volume-gain-badge"
                              className="px-1 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] text-[10px] leading-none font-mono tabular-nums"
                            >
                              {badgeLabel}
                            </span>
                          )}
                        </button>
                      }
                    >
                      <div
                        data-testid="popover-volume"
                        onClick={(e) => e.stopPropagation()}
                        onMouseDown={(e) => e.stopPropagation()}
                        className="w-60 p-3 text-xs space-y-2.5"
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-white/75">基础音量</span>
                            <span className="font-mono tabular-nums text-white/95">
                              {muted ? "静音" : `${Math.round(volume * 100)}%`}
                              {!muted && audioGain > 1 ? ` ×${audioGain}` : ""}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.05}
                            value={muted ? 0 : volume}
                            onChange={(e) => {
                              applyUserVolume(Number(e.target.value));
                            }}
                            className="w-full accent-[var(--accent)] cursor-pointer"
                          />
                        </div>

                        <div className="pt-2 border-t border-white/10 space-y-2">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-semibold text-white/80">音频增强</span>
                            {audioDegraded ? (
                              <span className="text-[10px] text-amber-300">已回退原生</span>
                            ) : hasAudioEnhancement ? (
                              <span className="text-[10px] text-[var(--accent)]">Web Audio</span>
                            ) : (
                              <span className="text-[10px] text-white/45">直通零开销</span>
                            )}
                          </div>

                          <div className="grid grid-cols-4 gap-1">
                            {AUDIO_GAIN_PRESETS.map((g) => {
                              const active = Math.abs(audioGain - g) < 0.01;
                              return (
                                <button
                                  key={g}
                                  type="button"
                                  data-testid={`audio-gain-${Math.round(g * 100)}`}
                                  onClick={() => setAudioGain(g)}
                                  className={`py-1 rounded text-[10px] font-mono tabular-nums transition-colors bp-btn-press ${
                                    active
                                      ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-semibold"
                                      : "bg-white/10 text-white/80 hover:bg-white/15"
                                  }`}
                                >
                                  {Math.round(g * 100)}%
                                </button>
                              );
                            })}
                          </div>

                          <div className="grid grid-cols-6 gap-1">
                            {(
                              [
                                { id: "off", label: "关闭", span: "col-span-2" },
                                { id: "night", label: "深夜防炸耳", span: "col-span-2" },
                                { id: "vocal", label: "人声增强", span: "col-span-2" },
                                { id: "music", label: "音乐现场", span: "col-span-3" },
                                { id: "cinema", label: "影院低音", span: "col-span-3" },
                              ] as Array<{ id: AudioPresetId; label: string; span: string }>
                            ).map((preset) => {
                              const active = audioPreset === preset.id;
                              return (
                                <button
                                  key={preset.id}
                                  type="button"
                                  data-testid={`audio-preset-${preset.id}`}
                                  onClick={() => setAudioPreset(preset.id)}
                                  className={`${preset.span} px-1.5 py-1 rounded text-[10px] transition-colors bp-btn-press ${
                                    active
                                      ? "bg-[#00AEEC]/30 border border-[#00AEEC]/60 text-[#7DD3FC] font-medium"
                                      : "bg-white/10 border border-transparent text-white/80 hover:bg-white/15"
                                  }`}
                                >
                                  {preset.label}
                                </button>
                              );
                            })}
                          </div>

                          <button
                            type="button"
                            role="switch"
                            aria-checked={audioMono}
                            data-testid="toggle-audio-mono"
                            onClick={() => setAudioMono((v) => !v)}
                            className={`w-full px-2.5 py-1.5 rounded-full border flex items-center justify-between gap-2 text-[10px] transition-colors bp-btn-press ${
                              audioMono
                                ? "bg-[rgba(var(--accent-rgb),0.22)] border-[var(--accent)] text-white font-medium"
                                : "bg-white/[0.07] border-white/15 text-white/75 hover:bg-white/15 hover:text-white"
                            }`}
                          >
                            <span className="truncate">单声道合并（修复单耳视频）</span>
                            <span
                              aria-hidden="true"
                              className={`w-1.5 h-1.5 rounded-full shrink-0 transition-colors ${
                                audioMono ? "bg-[var(--accent)]" : "bg-white/35"
                              }`}
                            />
                          </button>
                        </div>
                      </div>
                    </HoverPopover>
                  );
                })()}

                {/* 核心常驻：更多设置 + 睡眠定时 + 已收纳工具 + 工具栏定制入口 */}
                <HoverPopover
                  align="right"
                  onOpenChange={(open) => handlePopoverOpenChange("more", open)}
                  trigger={
                    <button
                      type="button"
                      data-testid="ctrl-more"
                      className={`p-1.5 rounded hover:bg-white/15 flex items-center gap-1 ${
                        !listenEyeVisibleOnBar && sleepTimerBadge ? "text-emerald-300" : ""
                      }`}
                      title={
                        !listenEyeVisibleOnBar && sleepTimerBadge
                          ? `更多设置 · 睡眠定时（${sleepTimerBadge}）`
                          : "更多设置与收纳工具"
                      }
                    >
                      <MoreVertical className="w-4 h-4" strokeWidth={1.75} />
                      {!listenEyeVisibleOnBar && sleepTimerBadge && (
                        <span
                          data-testid="sleep-timer-badge"
                          className="px-1 py-0.5 rounded bg-emerald-500/25 text-emerald-300 text-[10px] leading-none font-mono tabular-nums"
                        >
                          {sleepTimerBadge}
                        </span>
                      )}
                    </button>
                  }
                >
                  <div
                    onClick={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    className="w-64 p-3 text-xs space-y-2.5"
                  >
                    <div className="flex items-center justify-between">
                      <span>洗脑循环</span>
                      <ToggleSwitch
                        size="sm"
                        ariaLabel="洗脑循环"
                        checked={localData.settings.loopPlay}
                        onChange={(checked) => updateSettings({ loopPlay: checked })}
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <span>自动连播</span>
                      <ToggleSwitch
                        size="sm"
                        ariaLabel="自动连播"
                        checked={localData.settings.autoPlayNext}
                        onChange={(checked) => updateSettings({ autoPlayNext: checked })}
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <span>跳过片头片尾</span>
                      <ToggleSwitch
                        size="sm"
                        ariaLabel="跳过片头片尾"
                        checked={localData.settings.skipIntroOutro}
                        onChange={(checked) => updateSettings({ skipIntroOutro: checked })}
                      />
                    </div>
                    {renderSleepTimerSection()}
                    <button
                      type="button"
                      onClick={() => setLightOff((l) => !l)}
                      className="w-full py-1.5 rounded bg-white/10 hover:bg-white/20 flex items-center justify-center gap-1.5 bp-btn-press"
                    >
                      <Lightbulb className="w-3.5 h-3.5" strokeWidth={1.75} />
                      {lightOff ? "开灯 (I)" : "关灯模式 (I)"}
                    </button>

                    {uiPrefs.playerToolbarHidden.length > 0 && (
                      <div className="pt-1.5 border-t border-white/10 space-y-1.5">
                        <div className="text-[10px] text-white/55">已收纳至更多的工具</div>
                        <div className="flex flex-wrap items-center gap-1">
                          {toolbarOrder
                            .filter((id) => hiddenToolbarSet.has(id))
                            .map((id) =>
                              id === "aspect" ? (
                                <button
                                  key="hidden-aspect"
                                  type="button"
                                  data-testid="more-toggle-transform-panel"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setMoreTransformExpanded((v) => !v);
                                  }}
                                  className={`px-2 py-1 rounded text-[11px] flex items-center gap-1 transition-colors bp-btn-press ${
                                    moreTransformExpanded || hasCustomTransform
                                      ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                                      : "bg-white/10 text-white/85 hover:bg-white/15"
                                  }`}
                                >
                                  <Ratio className="w-3.5 h-3.5" strokeWidth={1.75} />
                                  <span>画面调整</span>
                                </button>
                              ) : (
                                <div key={`hidden-${id}`} className="bg-white/10 rounded px-1">
                                  {renderCustomizableTool(id)}
                                </div>
                              )
                            )}
                        </div>
                        {hiddenToolbarSet.has("aspect") &&
                          moreTransformExpanded &&
                          renderVideoTransformPanel(true)}
                      </div>
                    )}

                    <button
                      type="button"
                      data-testid="more-open-shortcut-cheatsheet"
                      onClick={(e) => {
                        e.stopPropagation();
                        setShortcutCheatsheetOpen(true);
                      }}
                      className="w-full py-1.5 rounded bg-white/10 hover:bg-white/20 text-white/90 font-medium flex items-center justify-center gap-1.5 transition-colors bp-btn-press"
                    >
                      <Keyboard className="w-3.5 h-3.5" strokeWidth={1.75} />
                      快捷键速查 (?)
                    </button>

                    <button
                      type="button"
                      data-testid="more-open-toolbar-customizer"
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowToolbarCustomizer((v) => !v);
                      }}
                      className="w-full py-1.5 rounded bg-[var(--accent-soft)] hover:bg-[rgba(var(--accent-rgb),0.3)] text-[var(--accent)] font-medium flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <LayoutGrid className="w-3.5 h-3.5" strokeWidth={1.75} />
                      工具栏定制（排序/显隐）
                    </button>
                  </div>
                </HoverPopover>

                <button
                  type="button"
                  data-testid="ctrl-toolbar-customize"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowToolbarCustomizer((v) => !v);
                  }}
                  title="底栏工具定制"
                  className={`p-1.5 rounded hover:bg-white/15 transition-colors ${
                    showToolbarCustomizer ? "text-[var(--accent)]" : "text-white/70 hover:text-white"
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>

                {/* 核心常驻：系统全屏 */}
                <button
                  type="button"
                  data-testid="ctrl-fullscreen"
                  onClick={() => void toggleSystemFullscreen()}
                  title="系统全屏 (F)"
                  className="p-1.5 rounded hover:bg-white/15"
                >
                  {systemFullscreen ? (
                    <Minimize className="w-4 h-4" strokeWidth={1.75} />
                  ) : (
                    <Maximize className="w-4 h-4" strokeWidth={1.75} />
                  )}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
};
