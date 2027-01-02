import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import Hls from "hls.js";
import {
  Camera,
  ChevronDown,
  EyeOff,
  Headphones,
  Heart,
  Loader2,
  Maximize2,
  MessageSquare,
  MessageSquareOff,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  PictureInPicture2,
  Pin,
  Play,
  Radio,
  RotateCcw,
  RotateCw,
  Search,
  Send,
  SlidersHorizontal,
  Users,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { BiliImage } from "../components/BiliImage";
import { DanmakuCanvas } from "../components/DanmakuCanvas";
import { useMediaSession } from "../hooks/useMediaSession";
import {
  decideLiveMediaRecovery,
  isStaleRoomResponse,
} from "../utils/liveResilience";
import {
  apiGetLiveDanmuHistory,
  apiGetLivePlayUrl,
  apiGetLiveRoomInfo,
  apiSendLiveDanmaku,
  apiStartLiveDanmaku,
  apiStopLiveDanmaku,
  isTauriEnv,
  shouldUseMockMode,
} from "../services/api";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import { useNavStore } from "../store/navStore";
import { useTabStore } from "../store/tabStore";
import type {
  DanmakuItem,
  LiveDanmakuEvent,
  LivePlayUrlData,
  LiveRoomInfo,
} from "../types/bilibili";
import {
  AUDIO_GAIN_PRESETS,
  applyAudioEnhancement,
  resumeAudioEnhancer,
  type AudioPresetId,
} from "../utils/audioEnhancer";
import { formatCount, extractSafeHost, getProxyLiveHlsUrl } from "../utils/format";
import { formatMseSupport } from "../utils/diagnostics";
import { probeEnvironmentCodecSupport } from "../services/mpdBuilder";
import {
  appendLiveChatMessage,
  filterLiveChatMessages,
  liveEventToCanvasDanmaku,
  liveStatusLabel,
  mergeLiveChatBatch,
} from "../utils/liveRoom";
import {
  clampMiniPlayerPosition,
  computeMiniPlayerVisible,
  normalizeAutoMiniMode,
  type MiniPlayerPos,
} from "../utils/miniPlayer";
import {
  DEFAULT_VIDEO_TRANSFORM,
  VIDEO_ASPECT_MODES,
  computeVideoRenderStyle,
  rotateStep,
  type VideoTransformState,
} from "../utils/videoTransform";

interface LiveRoomViewProps {
  roomId: number;
  tabId?: string;
  isTabActive?: boolean;
  tabRefreshKey?: number;
}

const AUDIO_PRESET_LABELS: Array<{ id: AudioPresetId; label: string }> = [
  { id: "off", label: "原声" },
  { id: "night", label: "深夜防炸耳" },
  { id: "vocal", label: "人声增强" },
  { id: "music", label: "音乐" },
  { id: "cinema", label: "影院" },
];

export const LiveRoomView: React.FC<LiveRoomViewProps> = ({
  roomId,
  tabId,
  isTabActive = true,
  tabRefreshKey = 0,
}) => {
  const {
    proxyInfo,
    user,
    immersiveMode,
    activePlayingTabId,
    floatingMiniTabId,
    webviewProxyReachable,
    webviewProxyProbeError,
    setImmersiveMode,
    claimPlayback,
    releasePlayback,
    setFloatingMiniTabId,
    setLoginModalOpen,
    showToast,
  } = useAppStore();
  const {
    data: localData,
    updateSettings,
    updateDanmakuConfig,
    updateUiPreferences,
    addBlockedKeyword,
    toggleFavoriteLiveRoom,
  } = useLocalStore();
  const { push } = useNavStore();
  const { activeTab, updateTabTitle, switchTab } = useTabStore();

  const mockMode = localData.settings.mockMode;
  const isMockEnv = shouldUseMockMode(mockMode);

  const [roomInfo, setRoomInfo] = useState<LiveRoomInfo | null>(null);
  const [playData, setPlayData] = useState<LivePlayUrlData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedQn, setSelectedQn] = useState<number>(10000);
  const [candidateIdx, setCandidateIdx] = useState(0);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [hasFrame, setHasFrame] = useState(false);
  const [onlineCount, setOnlineCount] = useState<number>(0);
  const [liveStatus, setLiveStatus] = useState<number>(0);

  // 聊天室与弹幕状态
  const [chatMessages, setChatMessages] = useState<LiveDanmakuEvent[]>([]);
  const [canvasDanmakus, setCanvasDanmakus] = useState<DanmakuItem[]>([]);
  const [canvasClock, setCanvasClock] = useState(0);
  const canvasClockRef = useRef(0);
  const [wsStatus, setWsStatus] = useState<"connecting" | "connected" | "reconnecting" | "disconnected">("connecting");
  const [chatKeyword, setChatKeyword] = useState("");
  const [chatHidden, setChatHidden] = useState(false);
  const [autoFollowChat, setAutoFollowChat] = useState(true);
  const [dmInput, setDmInput] = useState("");
  const [sendingDm, setSendingDm] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    item: LiveDanmakuEvent;
  } | null>(null);

  // 播放器增强与布局状态
  const [listenOnly, setListenOnly] = useState(false);
  const [audioGain, setAudioGain] = useState(1.0);
  const [audioPreset, setAudioPreset] = useState<AudioPresetId>("off");
  const [audioMono, setAudioMono] = useState(false);
  const [showEnhancePopover, setShowEnhancePopover] = useState(false);
  const [showAspectPopover, setShowAspectPopover] = useState(false);
  const [showQnPopover, setShowQnPopover] = useState(false);
  const [transformState, setTransformState] = useState<VideoTransformState>(DEFAULT_VIDEO_TRANSFORM);
  const [webFullscreen, setWebFullscreen] = useState(false);
  const [systemFullscreen, setSystemFullscreen] = useState(false);
  const [alwaysOnTopMini, setAlwaysOnTopMini] = useState(false);
  const [manualMini, setManualMini] = useState(false);
  const [dismissedForCurrentLeave, setDismissedForCurrentLeave] = useState(false);
  const [miniDragPos, setMiniDragPos] = useState<MiniPlayerPos | null>(null);
  const [isDraggingMini, setIsDraggingMini] = useState(false);
  const [viewportTick, setViewportTick] = useState(0);
  const [containerSize, setContainerSize] = useState({ w: 960, h: 540 });
  const [videoSize, setVideoSize] = useState({ w: 1280, h: 720 });
  const [retryNonce, setRetryNonce] = useState(0);

  const playerWrapRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const firstFrameReportedRef = useRef(false);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const miniDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startRight: number;
    startBottom: number;
    moved: boolean;
  } | null>(null);
  const prevTabActiveRef = useRef(isTabActive);

  const volume = localData.settings.volume ?? 0.8;
  const muted = Boolean(localData.settings.muted);
  const savedMiniPos = localData.uiPreferences?.miniPlayerPos ?? null;
  const realRoomId = roomInfo?.roomId || roomId;
  const isFavorited = (localData.favoriteLiveRooms || []).some(
    (r) => r.roomId === realRoomId || r.roomId === roomId
  );

  // 小窗与跨标签 Keep-Alive 判定
  const currentActiveTab = activeTab();
  const activeRoute = currentActiveTab?.history?.[currentActiveTab.index];
  const activeTabIsPlayer =
    activeRoute?.page === "video" ||
    activeRoute?.page === "bangumi" ||
    activeRoute?.page === "live-room";
  const autoMiniMode = normalizeAutoMiniMode(localData.settings.autoMiniOnTabLeave);
  const anotherTabHasMini = Boolean(
    tabId && floatingMiniTabId && floatingMiniTabId !== tabId
  );

  const miniFloating = computeMiniPlayerVisible({
    hasActiveVideoTab: Boolean(roomInfo && !loading && !error),
    isTabActive,
    activeTabIsPlayer,
    isPlaying,
    autoMiniMode,
    manualMini,
    isScrolledOut: false,
    dismissedForCurrentLeave,
    immersiveMode,
    anotherTabHasMini,
  });

  useEffect(() => {
    if (!prevTabActiveRef.current && isTabActive) {
      setDismissedForCurrentLeave(false);
    }
    prevTabActiveRef.current = isTabActive;
  }, [isTabActive]);

  useEffect(() => {
    if (!tabId) return;
    if (miniFloating) {
      if (floatingMiniTabId !== tabId) setFloatingMiniTabId(tabId);
    } else if (floatingMiniTabId === tabId) {
      setFloatingMiniTabId(null);
    }
  }, [miniFloating, tabId, floatingMiniTabId, setFloatingMiniTabId]);

  useEffect(() => {
    if ((anotherTabHasMini || (activeTabIsPlayer && !isTabActive)) && manualMini) {
      setManualMini(false);
    }
  }, [anotherTabHasMini, activeTabIsPlayer, isTabActive, manualMini]);

  useEffect(() => {
    return () => {
      if (tabId && useAppStore.getState().floatingMiniTabId === tabId) {
        setFloatingMiniTabId(null);
      }
      if (tabId) releasePlayback(tabId);
    };
  }, [tabId, releasePlayback, setFloatingMiniTabId]);

  // 另一播放标签开始播放时自动静音/暂停互斥
  useEffect(() => {
    if (!tabId || !activePlayingTabId || activePlayingTabId === tabId) return;
    const v = videoRef.current;
    if (v && !v.paused) {
      v.pause();
    }
  }, [activePlayingTabId, tabId]);

  // 监听容器与视口尺寸变化
  useEffect(() => {
    const onResize = () => setViewportTick((t) => t + 1);
    window.addEventListener("resize", onResize);
    const el = playerWrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") {
      return () => window.removeEventListener("resize", onResize);
    }
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setContainerSize({ w: rect.width, h: rect.height });
      }
    });
    ro.observe(el);
    return () => {
      window.removeEventListener("resize", onResize);
      ro.disconnect();
    };
  }, []);

  const mountedRef = useRef(true);
  // 进房、刷新与切换清晰度共用单一请求代次，杜绝跨操作旧响应覆写新房间
  const playRequestSeqRef = useRef(0);
  const mediaRecoverAttemptsRef = useRef(0);
  const webFullscreenRef = useRef(false);
  const systemFullscreenRef = useRef(false);
  const alwaysOnTopRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      // 仅当本直播间实例确实开启过全屏/置顶/网页全屏时才复位，严禁误伤其他标签页或主窗口
      if (isTauriEnv()) {
        if (systemFullscreenRef.current) {
          void getCurrentWindow().setFullscreen(false).catch(() => {});
        }
        if (alwaysOnTopRef.current) {
          void getCurrentWindow().setAlwaysOnTop(false).catch(() => {});
        }
      }
      if (webFullscreenRef.current || systemFullscreenRef.current || alwaysOnTopRef.current) {
        setImmersiveMode("none");
      }
    };
  }, [setImmersiveMode]);

  // 加载房间详情与播放地址（带请求代次守卫，防止快速切房旧响应覆写新房间）
  const loadRoom = useCallback(
    async (qnOverride?: number) => {
      const seq = ++playRequestSeqRef.current;
      setLoading(true);
      setError(null);
      setStreamError(null);
      try {
        const info = await apiGetLiveRoomInfo(roomId, mockMode);
        if (isStaleRoomResponse(seq, playRequestSeqRef.current, !mountedRef.current)) return;
        setRoomInfo(info);
        setLiveStatus(info.liveStatus);
        setOnlineCount(info.online);
        if (tabId) {
          updateTabTitle(tabId, info.uname ? `直播 · ${info.uname}` : `直播间 ${info.roomId}`);
        }
        const targetQn = qnOverride ?? selectedQn;
        if (info.liveStatus === 1) {
          const play = await apiGetLivePlayUrl(info.roomId, targetQn, mockMode);
          if (isStaleRoomResponse(seq, playRequestSeqRef.current, !mountedRef.current)) return;
          setPlayData(play);
          setCandidateIdx(0);
          mediaRecoverAttemptsRef.current = 0;
          if (play.currentQn > 0) setSelectedQn(play.currentQn);
        } else {
          setPlayData(null);
        }
      } catch (e: any) {
        if (isStaleRoomResponse(seq, playRequestSeqRef.current, !mountedRef.current)) return;
        setError(String(e?.message || e || "加载直播间信息失败"));
      } finally {
        if (!isStaleRoomResponse(seq, playRequestSeqRef.current, !mountedRef.current)) {
          setLoading(false);
        }
      }
    },
    [roomId, mockMode, selectedQn, tabId, updateTabTitle]
  );

  useEffect(() => {
    setChatMessages([]);
    setCanvasDanmakus([]);
    setCandidateIdx(0);
    setHasFrame(false);
    setIsPlaying(false);
    void loadRoom();
  }, [roomId, tabRefreshKey, mockMode]);

  // 稳定推进实时弹幕画布时钟（每 250ms 递增）
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (isPlaying || isMockEnv) {
        canvasClockRef.current += 0.25;
        setCanvasClock(canvasClockRef.current);
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [isPlaying, isMockEnv]);

  // 进房冷启动历史弹幕 + WS 实时订阅 + 卸载必停 WS（等待真实房间号就绪避免短号进房双启停）
  useEffect(() => {
    const activeId = roomInfo?.roomId;
    if (!activeId || activeId <= 0) return;

    let cancelled = false;
    let unlisten: (() => void) | null = null;

    void apiGetLiveDanmuHistory(activeId, mockMode)
      .then((hist) => {
        if (cancelled || !hist.length) return;
        setChatMessages((prev) => mergeLiveChatBatch(prev, hist));
      })
      .catch(() => {});

    if (isTauriEnv() && !isMockEnv) {
      setWsStatus("connecting");
      void listen<LiveDanmakuEvent>("live-danmaku", (event) => {
        if (cancelled) return;
        const evt = event.payload;
        if (!evt || evt.roomId !== activeId) return;
        if (evt.kind === "ws_status") {
          const st = evt.wsStatus;
          if (st === "connected" || st === "connecting" || st === "reconnecting" || st === "disconnected") {
            setWsStatus(st);
          }
          return;
        }
        if (evt.kind === "online" && typeof evt.online === "number") {
          setOnlineCount(evt.online);
          return;
        }
        if (evt.kind === "status" && typeof evt.liveStatus === "number") {
          setLiveStatus(evt.liveStatus);
          return;
        }
        if (evt.kind === "danmaku") {
          setChatMessages((prev) => appendLiveChatMessage(prev, evt));
          const dm = liveEventToCanvasDanmaku(evt, canvasClockRef.current);
          setCanvasDanmakus((prev) => [...prev.slice(-149), dm]);
        }
      }).then((fn) => {
        if (cancelled) {
          fn();
        } else {
          unlisten = fn;
        }
      });

      void apiStartLiveDanmaku(activeId, mockMode).catch(() => {
        if (!cancelled) setWsStatus("disconnected");
      });
    } else {
      setWsStatus("connected");
    }

    return () => {
      cancelled = true;
      unlisten?.();
      void apiStopLiveDanmaku(activeId, mockMode).catch(() => {});
    };
  }, [roomInfo?.roomId, mockMode, isMockEnv]);

  // WS 断开时降级为低频历史弹幕兜底轮询（每 8 秒）
  useEffect(() => {
    if (wsStatus !== "disconnected") return;
    const activeId = roomInfo?.roomId;
    if (!activeId) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      void apiGetLiveDanmuHistory(activeId, mockMode)
        .then((hist) => {
          if (cancelled || !hist.length) return;
          setChatMessages((prev) => mergeLiveChatBatch(prev, hist));
        })
        .catch(() => {});
    }, 8000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [wsStatus, roomInfo?.roomId, mockMode]);

  // 挂载 HLS 代理流
  const candidates = playData?.candidates || [];
  const activeCandidate = candidates[candidateIdx] || candidates[0] || null;
  const proxiedHlsUrl =
    activeCandidate && proxyInfo ? getProxyLiveHlsUrl(activeCandidate.url, proxyInfo) : "";

  const reportLiveSnapshot = useCallback(
    (videoEl: HTMLVideoElement | null, hasFrameFlag: boolean, isBufferingFlag: boolean) => {
      let bufferedSec = 0;
      if (videoEl) {
        try {
          const ranges = videoEl.buffered;
          if (ranges && ranges.length > 0) {
            const ct = videoEl.currentTime || 0;
            for (let i = 0; i < ranges.length; i++) {
              const s = ranges.start(i);
              const e = ranges.end(i);
              if (ct >= s && ct <= e) {
                bufferedSec = Math.max(0, e - ct);
                break;
              }
            }
          }
        } catch {
          bufferedSec = 0;
        }
      }
      useAppStore.getState().setLastPlaybackSnapshot({
        source: "live",
        playMode: "hls",
        codec: "hls",
        quality: selectedQn,
        host: extractSafeHost(activeCandidate?.url),
        hasFrame: hasFrameFlag,
        isBuffering: isBufferingFlag,
        readyState: videoEl?.readyState ?? 0,
        networkState: videoEl?.networkState ?? 0,
        videoWidth: videoEl?.videoWidth ?? 0,
        videoHeight: videoEl?.videoHeight ?? 0,
        bufferedSec,
        videoChunks: 0,
        audioChunks: 0,
        mseSupport: formatMseSupport(probeEnvironmentCodecSupport()),
        updatedAtSecs: Math.floor(Date.now() / 1000),
      });
    },
    [selectedQn, activeCandidate?.url]
  );

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !proxiedHlsUrl || liveStatus !== 1) return;

    firstFrameReportedRef.current = false;
    setStreamError(null);
    setIsBuffering(true);
    setHasFrame(false);

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    if (Hls.isSupported()) {
      const hls = new Hls({
        lowLatencyMode: true,
        enableWorker: true,
        backBufferLength: 30,
        maxBufferLength: 12,
        liveSyncDurationCount: 2,
      });
      hlsRef.current = hls;
      hls.loadSource(proxiedHlsUrl);
      hls.attachMedia(video);
      reportLiveSnapshot(video, false, true);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        setIsBuffering(false);
        video.volume = volume;
        video.muted = muted;
        void video.play().catch(() => {});
      });
      hls.on(Hls.Events.FRAG_LOADED, () => {
        mediaRecoverAttemptsRef.current = 0;
      });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return;
        const safeHost = extractSafeHost(activeCandidate?.url) || "-";
        reportLiveSnapshot(video, false, false);
        useAppStore
          .getState()
          .recordFrontendPlaybackError(
            "live_hls",
            `type=${data.type} details=${data.details} host=${safeHost} cand=${candidateIdx + 1}/${candidates.length} ready=${video.readyState}`
          );
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          if (candidateIdx + 1 < candidates.length) {
            setCandidateIdx((i) => i + 1);
            return;
          }
          setStreamError("直播流网络异常，请检查网络或点击重试拉流");
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          const decision = decideLiveMediaRecovery(mediaRecoverAttemptsRef.current, 2);
          mediaRecoverAttemptsRef.current = decision.nextAttempts;
          if (decision.action === "recover") {
            hls.recoverMediaError();
            return;
          }
          if (decision.action === "swap_and_recover") {
            hls.swapAudioCodec();
            hls.recoverMediaError();
            return;
          }
          if (candidateIdx + 1 < candidates.length) {
            mediaRecoverAttemptsRef.current = 0;
            setCandidateIdx((i) => i + 1);
            return;
          }
          setStreamError("直播流解码多次异常，已停止自动重试，请尝试切换路线或清晰度");
        } else {
          setStreamError("直播流解码失败，已尝试切换备用路线");
        }
        setIsBuffering(false);
        hls.destroy();
        if (hlsRef.current === hls) {
          hlsRef.current = null;
        }
      });
      return () => {
        hls.destroy();
        hlsRef.current = null;
      };
    }

    // 原生 HLS 兜底
    video.src = proxiedHlsUrl;
    reportLiveSnapshot(video, false, true);
    void video.play().catch(() => {});
    return () => {
      video.pause();
      video.removeAttribute("src");
    };
  }, [proxiedHlsUrl, liveStatus, retryNonce, candidateIdx, candidates.length]);

  // 同步音量与静音
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = Math.max(0, Math.min(1, volume));
    v.muted = muted;
  }, [volume, muted]);

  // 同步 Web Audio 音频增强
  useEffect(() => {
    applyAudioEnhancement(videoRef.current, {
      gain: audioGain,
      preset: audioPreset,
      mono: audioMono,
    });
  }, [audioGain, audioPreset, audioMono, hasFrame]);

  // 系统级媒体控制
  useMediaSession({
    enabled: Boolean(roomInfo),
    tabId,
    isTabActive,
    activePlayingTabId,
    title: roomInfo?.title || `直播间 ${realRoomId}`,
    artist: roomInfo?.uname || "",
    album: "BiliPure 纯净直播",
    coverUrl: roomInfo?.cover || roomInfo?.face,
    proxyInfo,
    isPlaying,
    currentTime: 0,
    duration: 0,
    playbackRate: 1,
    pagesCount: 1,
    currentPage: 1,
    onPlay: () => {
      const v = videoRef.current;
      if (v) {
        resumeAudioEnhancer(v);
        void v.play().catch(() => {});
      }
    },
    onPause: () => {
      videoRef.current?.pause();
    },
    onSeekBy: () => {},
    onSeekTo: () => {},
    onPrevTrack: () => {},
    onNextTrack: () => {},
  });

  // 聊天室自动滚底
  const filteredChat = useMemo(
    () => filterLiveChatMessages(chatMessages, localData.blockedKeywords || [], chatKeyword),
    [chatMessages, localData.blockedKeywords, chatKeyword]
  );

  useEffect(() => {
    if (!autoFollowChat || chatHidden) return;
    const el = chatScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [filteredChat.length, autoFollowChat, chatHidden]);

  // 关闭右键菜单
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [contextMenu]);

  const handleTogglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      resumeAudioEnhancer(v);
      if (tabId) claimPlayback(tabId);
      void v.play().catch(() => {});
    } else {
      v.pause();
    }
  };

  const handleSwitchQuality = async (qn: number) => {
    const prevQn = selectedQn;
    setShowQnPopover(false);
    setSelectedQn(qn);
    const seq = ++playRequestSeqRef.current;
    try {
      const play = await apiGetLivePlayUrl(realRoomId, qn, mockMode);
      if (isStaleRoomResponse(seq, playRequestSeqRef.current, !mountedRef.current)) return;
      mediaRecoverAttemptsRef.current = 0;
      setPlayData(play);
      setCandidateIdx(0);
      showToast("已切换直播清晰度", "success");
    } catch (e: any) {
      if (isStaleRoomResponse(seq, playRequestSeqRef.current, !mountedRef.current)) return;
      setSelectedQn(prevQn);
      showToast(`切换清晰度失败：${String(e?.message || e)}`, "error");
    }
  };

  const handleScreenshot = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) {
      showToast("当前暂无可截取的视频画面", "info");
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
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
        a.download = `live_${realRoomId}_${Date.now()}.png`;
        a.click();
        URL.revokeObjectURL(url);
      }
      showToast(copied ? "纯净直播截图已复制到剪贴板" : "已保存直播截图", "success");
    }, "image/png");
  };

  const handleToggleWebFullscreen = () => {
    const next = !webFullscreen;
    webFullscreenRef.current = next;
    setWebFullscreen(next);
    setImmersiveMode(next ? "web-fullscreen" : "none");
  };

  const handleToggleSystemFullscreen = async () => {
    const next = !systemFullscreen;
    systemFullscreenRef.current = next;
    setSystemFullscreen(next);
    setImmersiveMode(next ? "system-fullscreen" : "none");
    if (isTauriEnv()) {
      try {
        await getCurrentWindow().setFullscreen(next);
      } catch {
        // ignore
      }
    }
  };

  const handleToggleAlwaysOnTop = async () => {
    const next = !alwaysOnTopMini;
    alwaysOnTopRef.current = next;
    setAlwaysOnTopMini(next);
    setImmersiveMode(next ? "mini-ontop" : "none");
    if (isTauriEnv()) {
      try {
        await getCurrentWindow().setAlwaysOnTop(next);
      } catch {
        // ignore
      }
    }
  };

  const handleTogglePip = async () => {
    const video = videoRef.current;
    if (!video) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await video.requestPictureInPicture();
      }
    } catch {
      showToast("当前环境不支持画中画", "error");
    }
  };

  const handleSendDanmaku = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = dmInput.trim();
    if (!trimmed || sendingDm) return;
    if (!user.isLogin && !isMockEnv) {
      setLoginModalOpen(true);
      showToast("请先扫码登录后发送弹幕", "info");
      return;
    }
    if (Array.from(trimmed).length > 30) {
      showToast("直播弹幕长度不能超过 30 字", "error");
      return;
    }
    setSendingDm(true);
    try {
      const res = await apiSendLiveDanmaku(realRoomId, trimmed, mockMode);
      if (res && typeof res.code === "number" && res.code !== 0) {
        showToast(res.message || "发送弹幕失败", "error");
        return;
      }
      setDmInput("");
      if (isMockEnv) {
        const selfEvt: LiveDanmakuEvent = {
          id: `self-${Date.now()}`,
          roomId: realRoomId,
          kind: "danmaku",
          content: trimmed,
          uname: user.uname || "我",
          uid: user.mid || 0,
          color: 0xffffff,
          colorHex: "#FFFFFF",
          mode: 1,
          timestamp: Math.floor(Date.now() / 1000),
        };
        setChatMessages((prev) => appendLiveChatMessage(prev, selfEvt));
        setCanvasDanmakus((prev) => [
          ...prev.slice(-149),
          liveEventToCanvasDanmaku(selfEvt, canvasClockRef.current),
        ]);
      }
      showToast("弹幕已发送", "success");
    } catch (err: any) {
      showToast(String(err?.message || err || "发送弹幕失败"), "error");
    } finally {
      setSendingDm(false);
    }
  };

  // 应用内小窗拖拽
  const resolvedMiniPos = useMemo(() => {
    const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
    const vh = typeof window !== "undefined" ? window.innerHeight : 720;
    const el = playerWrapRef.current;
    const miniW = miniFloating && el?.offsetWidth ? el.offsetWidth : 340;
    const miniH = miniFloating && el?.offsetHeight ? el.offsetHeight : 191;
    return clampMiniPlayerPosition(miniDragPos ?? savedMiniPos, vw, vh, miniW, miniH);
  }, [miniFloating, miniDragPos, savedMiniPos, viewportTick]);

  const handleMiniPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!miniFloating || e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest("button, input, a")) return;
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
      setIsDraggingMini(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    const el = playerWrapRef.current;
    setMiniDragPos(
      clampMiniPlayerPosition(
        { right: drag.startRight - dx, bottom: drag.startBottom - dy },
        window.innerWidth,
        window.innerHeight,
        el?.offsetWidth || 340,
        el?.offsetHeight || 191
      )
    );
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
      // ignore
    }
    const el = playerWrapRef.current;
    const finalPos = clampMiniPlayerPosition(
      {
        right: drag.startRight - (e.clientX - drag.startX),
        bottom: drag.startBottom - (e.clientY - drag.startY),
      },
      window.innerWidth,
      window.innerHeight,
      el?.offsetWidth || 340,
      el?.offsetHeight || 191
    );
    setMiniDragPos(null);
    setIsDraggingMini(false);
    updateUiPreferences({ miniPlayerPos: finalPos });
  };

  const renderStyle = computeVideoRenderStyle({
    ...transformState,
    containerWidth: containerSize.w,
    containerHeight: containerSize.h,
    videoWidth: videoSize.w,
    videoHeight: videoSize.h,
  });

  const isFullscreenLayout =
    systemFullscreen || webFullscreen || immersiveMode === "mini-ontop";

  const stMeta = liveStatusLabel(liveStatus);
  const currentQnLabel =
    playData?.qnDesc.find((d) => d.qn === selectedQn)?.desc ||
    (selectedQn === 10000 ? "原画" : `${selectedQn}`);

  return (
    <div
      className="h-full w-full flex overflow-hidden bg-[var(--bg-window)]"
      data-testid="live-room-view"
    >
      {/* 左主栏：HLS 纯净播放器 + 底部极简控制条 */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden p-3 gap-2.5">
        {/* 播放器容器（支持跨标签悬浮小窗） */}
        <div
          ref={playerWrapRef}
          onPointerDown={handleMiniPointerDown}
          onPointerMove={handleMiniPointerMove}
          onPointerUp={finishMiniDrag}
          onPointerCancel={finishMiniDrag}
          data-mini-floating={String(miniFloating)}
          style={
            miniFloating
              ? {
                  position: "fixed",
                  right: `${resolvedMiniPos.right}px`,
                  bottom: `${resolvedMiniPos.bottom}px`,
                  visibility: "visible",
                  pointerEvents: "auto",
                }
              : undefined
          }
          className={
            isFullscreenLayout
              ? "fixed inset-0 z-50 w-screen h-screen bg-black flex items-center justify-center"
              : miniFloating
              ? `fixed z-40 w-[340px] max-w-[calc(100vw-24px)] aspect-video rounded-xl overflow-hidden bg-black shadow-2xl border border-[var(--border-color)] ${
                  isDraggingMini ? "cursor-grabbing" : "cursor-grab"
                }`
              : "relative flex-1 min-h-0 rounded-xl overflow-hidden bg-black flex items-center justify-center shadow-sm"
          }
        >
          {/* 真实 HLS <video> */}
          <video
            ref={videoRef}
            playsInline
            style={{
              width: renderStyle.width,
              height: renderStyle.height,
              objectFit: renderStyle.objectFit,
              transform: renderStyle.transform,
              opacity: listenOnly ? 0 : 1,
            }}
            onClick={handleTogglePlay}
            onPlay={() => {
              setIsPlaying(true);
              setIsBuffering(false);
              if (tabId) claimPlayback(tabId);
            }}
            onPause={() => setIsPlaying(false)}
            onWaiting={() => setIsBuffering(true)}
            onPlaying={(e) => {
              setIsBuffering(false);
              setHasFrame(true);
              if (!firstFrameReportedRef.current) {
                firstFrameReportedRef.current = true;
                reportLiveSnapshot(e.currentTarget, true, false);
              }
            }}
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              if (v.videoWidth > 0 && v.videoHeight > 0) {
                setVideoSize({ w: v.videoWidth, h: v.videoHeight });
              }
            }}
          />

          {/* 纯听模式覆盖层 */}
          {listenOnly && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-gradient-to-br from-zinc-900 via-zinc-950 to-black text-white gap-3">
              <div className="relative">
                <BiliImage
                  src={roomInfo?.face}
                  proxyInfo={proxyInfo}
                  fallbackType="avatar"
                  alt={roomInfo?.uname}
                  className="w-20 h-20 rounded-full object-cover border-2 border-[var(--accent)]/60 shadow-xl"
                />
                <span className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-[var(--accent)] flex items-center justify-center">
                  <Headphones className="w-3.5 h-3.5 text-white" />
                </span>
              </div>
              <div className="text-sm font-semibold">{roomInfo?.uname || `直播间 ${realRoomId}`}</div>
              <div className="text-xs text-white/60">纯听模式已开启 · 低功耗聆听直播</div>
              <button
                type="button"
                onClick={() => setListenOnly(false)}
                className="mt-1 px-3 py-1 rounded-full bg-white/10 hover:bg-white/20 text-xs transition-colors"
              >
                恢复画面
              </button>
            </div>
          )}

          {/* 60fps 实时弹幕画布 */}
          {!listenOnly && (
            <DanmakuCanvas
              danmakus={canvasDanmakus}
              currentTime={canvasClock}
              isPlaying={isPlaying || isMockEnv}
              isBuffering={isBuffering}
              hasFrame={hasFrame || isMockEnv}
              playbackRate={1}
              config={localData.danmakuConfig}
              blockedKeywords={localData.blockedKeywords || []}
              isVisible={isTabActive || miniFloating}
            />
          )}

          {/* 待机 / 未开播 / 演示状态封面 */}
          {!loading && !error && (liveStatus !== 1 || (!proxiedHlsUrl && !streamError)) && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-zinc-950/88 text-white p-6 text-center gap-3">
              {roomInfo?.cover && (
                <BiliImage
                  src={roomInfo.cover}
                  proxyInfo={proxyInfo}
                  fallbackType="banner"
                  alt={roomInfo.title}
                  className="absolute inset-0 w-full h-full object-cover opacity-20 blur-sm pointer-events-none"
                />
              )}
              <div className="relative z-10 flex flex-col items-center gap-2.5">
                <Radio className="w-9 h-9 text-[var(--accent)] opacity-85" />
                <div className="text-sm font-semibold">
                  {liveStatus === 2
                    ? "主播正在轮播中"
                    : liveStatus === 1
                    ? isMockEnv
                      ? "演示模式 · 直播间预览"
                      : "未获取到可用 HLS 直播流"
                    : "主播暂未开播"}
                </div>
                <div className="text-xs text-white/65 max-w-sm">
                  {roomInfo?.title || `房间号 #${realRoomId}`}
                </div>
                <button
                  type="button"
                  onClick={() => void loadRoom()}
                  className="mt-1 px-3.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-medium flex items-center gap-1.5"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span>刷新状态</span>
                </button>
              </div>
            </div>
          )}

          {/* 加载中 */}
          {loading && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/75 text-white gap-2 text-xs">
              <Loader2 className="w-6 h-6 animate-spin text-[var(--accent)]" />
              <span>正在进入纯净直播间 #{roomId}...</span>
            </div>
          )}

          {/* 错误 / 防火墙拦截提示 */}
          {(error || streamError) && (
            <div
              data-testid="live-stream-error-overlay"
              className="absolute inset-0 z-20 flex items-center justify-center bg-black/82 backdrop-blur-sm p-4"
            >
              <div className="max-w-md w-full rounded-xl border border-white/15 bg-zinc-900/95 p-4 text-center space-y-3 shadow-2xl text-white">
                <div className="text-sm font-semibold">{error ? "直播间加载失败" : "直播流播放失败"}</div>
                <div className="text-xs text-white/70">{error || streamError}</div>
                {webviewProxyReachable === false && (
                  <div
                    data-testid="live-proxy-blocked-hint"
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
                <button
                  type="button"
                  onClick={() => {
                    setStreamError(null);
                    setRetryNonce((n) => n + 1);
                    void loadRoom();
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-medium"
                >
                  重试拉流
                </button>
              </div>
            </div>
          )}

          {/* 小窗顶部悬浮关闭/返回条 */}
          {miniFloating && (
            <div className="absolute top-0 inset-x-0 z-30 h-8 px-2 bg-gradient-to-b from-black/80 to-transparent flex items-center justify-between text-white text-[11px]">
              <span className="truncate pr-2">{roomInfo?.uname || `直播间 ${realRoomId}`}</span>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  title="回到直播间"
                  onClick={() => {
                    setManualMini(false);
                    if (tabId) switchTab(tabId);
                  }}
                  className="px-1.5 py-0.5 rounded bg-white/15 hover:bg-white/25"
                >
                  返回
                </button>
                <button
                  type="button"
                  title="关闭小窗"
                  onClick={() => {
                    setManualMini(false);
                    setDismissedForCurrentLeave(true);
                  }}
                  className="p-1 rounded hover:bg-white/20"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* 播放器内部悬停底部控制条（仅基础播放控制，零礼物按钮） */}
          {!miniFloating && (
            <div className="absolute inset-x-0 bottom-0 z-20 px-3 py-2 bg-gradient-to-t from-black/85 via-black/45 to-transparent flex items-center justify-between gap-2 text-white text-xs">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  title={isPlaying ? "暂停" : "播放"}
                  className="p-1.5 rounded hover:bg-white/15"
                >
                  {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRetryNonce((n) => n + 1);
                    void loadRoom();
                  }}
                  title="刷新直播流"
                  className="p-1.5 rounded hover:bg-white/15"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => updateSettings({ muted: !muted })}
                  title={muted ? "取消静音" : "静音"}
                  className="p-1.5 rounded hover:bg-white/15"
                >
                  {muted || volume <= 0 ? (
                    <VolumeX className="w-4 h-4" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={muted ? 0 : volume}
                  onChange={(e) => {
                    const nextV = Number(e.target.value);
                    updateSettings({ volume: nextV, muted: nextV === 0 });
                  }}
                  className="w-16 accent-[var(--accent)] cursor-pointer"
                />
                <span className="ml-1.5 flex items-center gap-1 text-[11px] text-white/80">
                  <span className={`w-1.5 h-1.5 rounded-full ${stMeta.dotClass}`} />
                  <span>{stMeta.text}</span>
                </span>
              </div>

              <div className="flex items-center gap-1">
                {/* 清晰度 */}
                {playData && playData.qnDesc.length > 0 && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => {
                        setShowQnPopover((v) => !v);
                        setShowEnhancePopover(false);
                        setShowAspectPopover(false);
                      }}
                      className="px-2 py-1 rounded hover:bg-white/15 flex items-center gap-0.5 text-[11px]"
                    >
                      <span>{currentQnLabel}</span>
                      <ChevronDown className="w-3 h-3" />
                    </button>
                    {showQnPopover && (
                      <div className="absolute right-0 bottom-full mb-2 w-24 rounded-lg border border-white/15 bg-zinc-900/95 p-1 shadow-2xl space-y-0.5">
                        {playData.qnDesc.map((q) => (
                          <button
                            key={q.qn}
                            type="button"
                            onClick={() => void handleSwitchQuality(q.qn)}
                            className={`w-full px-2 py-1 rounded text-left text-[11px] ${
                              selectedQn === q.qn
                                ? "bg-[var(--accent)] text-white"
                                : "hover:bg-white/10"
                            }`}
                          >
                            {q.desc}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* 音频增强 */}
                <div className="relative">
                  <button
                    type="button"
                    title="音频增强（300% 增益 / 预设 / 单声道）"
                    onClick={() => {
                      setShowEnhancePopover((v) => !v);
                      setShowQnPopover(false);
                      setShowAspectPopover(false);
                    }}
                    className={`p-1.5 rounded hover:bg-white/15 ${
                      audioGain > 1 || audioPreset !== "off" || audioMono
                        ? "text-[var(--accent)]"
                        : ""
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                  </button>
                  {showEnhancePopover && (
                    <div className="absolute right-0 bottom-full mb-2 w-56 rounded-xl border border-white/15 bg-zinc-900/95 p-3 shadow-2xl space-y-2.5 text-[11px]">
                      <div className="font-semibold">音频增强</div>
                      <div className="flex items-center gap-1 flex-wrap">
                        {AUDIO_GAIN_PRESETS.map((g) => (
                          <button
                            key={g}
                            type="button"
                            onClick={() => setAudioGain(g)}
                            className={`px-2 py-0.5 rounded ${
                              Math.abs(audioGain - g) < 0.01
                                ? "bg-[var(--accent)] text-white"
                                : "bg-white/10 hover:bg-white/20"
                            }`}
                          >
                            {Math.round(g * 100)}%
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-1 flex-wrap">
                        {AUDIO_PRESET_LABELS.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setAudioPreset(p.id)}
                            className={`px-2 py-0.5 rounded ${
                              audioPreset === p.id
                                ? "bg-[var(--accent)] text-white"
                                : "bg-white/10 hover:bg-white/20"
                            }`}
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                      <label className="flex items-center justify-between cursor-pointer pt-1 border-t border-white/10">
                        <span>单声道合并（防单边耳机）</span>
                        <input
                          type="checkbox"
                          checked={audioMono}
                          onChange={(e) => setAudioMono(e.target.checked)}
                          className="accent-[var(--accent)]"
                        />
                      </label>
                    </div>
                  )}
                </div>

                {/* 画面比例与旋转镜像 */}
                <div className="relative">
                  <button
                    type="button"
                    title="画面比例 / 旋转 / 镜像"
                    onClick={() => {
                      setShowAspectPopover((v) => !v);
                      setShowEnhancePopover(false);
                      setShowQnPopover(false);
                    }}
                    className="p-1.5 rounded hover:bg-white/15"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                  {showAspectPopover && (
                    <div className="absolute right-0 bottom-full mb-2 w-48 rounded-xl border border-white/15 bg-zinc-900/95 p-2.5 shadow-2xl space-y-2 text-[11px]">
                      <div className="flex flex-wrap gap-1">
                        {VIDEO_ASPECT_MODES.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() =>
                              setTransformState((s) => ({ ...s, aspectMode: m.id }))
                            }
                            className={`px-2 py-0.5 rounded ${
                              transformState.aspectMode === m.id
                                ? "bg-[var(--accent)] text-white"
                                : "bg-white/10 hover:bg-white/20"
                            }`}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-1 pt-1 border-t border-white/10">
                        <button
                          type="button"
                          onClick={() =>
                            setTransformState((s) => ({
                              ...s,
                              rotationDeg: rotateStep(s.rotationDeg, 90),
                            }))
                          }
                          className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20"
                        >
                          旋转 90°
                        </button>
                        <button
                          type="button"
                          onClick={() => setTransformState((s) => ({ ...s, flipH: !s.flipH }))}
                          className={`px-2 py-0.5 rounded ${
                            transformState.flipH ? "bg-[var(--accent)]" : "bg-white/10"
                          }`}
                        >
                          水平镜像
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* 纯听模式 */}
                <button
                  type="button"
                  title={listenOnly ? "恢复画面" : "纯听模式"}
                  onClick={() => setListenOnly((v) => !v)}
                  className={`p-1.5 rounded hover:bg-white/15 ${listenOnly ? "text-[var(--accent)]" : ""}`}
                >
                  <Headphones className="w-3.5 h-3.5" />
                </button>

                {/* 纯净截图 */}
                <button
                  type="button"
                  title="一帧纯净截图"
                  onClick={() => void handleScreenshot()}
                  className="p-1.5 rounded hover:bg-white/15"
                >
                  <Camera className="w-3.5 h-3.5" />
                </button>

                {/* 应用内小窗 */}
                <button
                  type="button"
                  title="应用内悬浮小窗"
                  onClick={() => setManualMini((v) => !v)}
                  className={`p-1.5 rounded hover:bg-white/15 ${manualMini ? "text-[var(--accent)]" : ""}`}
                >
                  <EyeOff className="w-3.5 h-3.5" />
                </button>

                {/* 桌面置顶 */}
                <button
                  type="button"
                  title="桌面置顶"
                  onClick={() => void handleToggleAlwaysOnTop()}
                  className={`p-1.5 rounded hover:bg-white/15 ${alwaysOnTopMini ? "text-[var(--accent)]" : ""}`}
                >
                  <Pin className="w-3.5 h-3.5" />
                </button>

                {/* 系统画中画 */}
                <button
                  type="button"
                  title="系统画中画"
                  onClick={() => void handleTogglePip()}
                  className="p-1.5 rounded hover:bg-white/15"
                >
                  <PictureInPicture2 className="w-3.5 h-3.5" />
                </button>

                {/* 网页全屏 */}
                <button
                  type="button"
                  title="网页全屏"
                  onClick={handleToggleWebFullscreen}
                  className="p-1.5 rounded hover:bg-white/15"
                >
                  {webFullscreen ? (
                    <Minimize2 className="w-3.5 h-3.5" />
                  ) : (
                    <Maximize2 className="w-3.5 h-3.5" />
                  )}
                </button>

                {/* 系统全屏 */}
                <button
                  type="button"
                  title="系统全屏"
                  onClick={() => void handleToggleSystemFullscreen()}
                  className="px-1.5 py-0.5 rounded hover:bg-white/15 text-[10px]"
                >
                  {systemFullscreen ? "退出" : "全屏"}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 底部极简纯文本弹幕发送条（零礼物/零特效按钮） */}
        {!isFullscreenLayout && (
          <div className="h-11 px-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                updateDanmakuConfig({ enabled: !localData.danmakuConfig.enabled })
              }
              title={localData.danmakuConfig.enabled ? "关闭画面弹幕" : "开启画面弹幕"}
              className={`p-1.5 rounded-lg transition-colors ${
                localData.danmakuConfig.enabled
                  ? "text-[var(--accent)] bg-[var(--accent-soft)]"
                  : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              {localData.danmakuConfig.enabled ? (
                <MessageSquare className="w-4 h-4" />
              ) : (
                <MessageSquareOff className="w-4 h-4" />
              )}
            </button>

            <form onSubmit={(e) => void handleSendDanmaku(e)} className="flex-1 flex items-center gap-2">
              <input
                data-testid="live-danmaku-input"
                value={dmInput}
                onChange={(e) => setDmInput(e.target.value)}
                maxLength={30}
                placeholder="发送纯净弹幕（最多 30 字）..."
                className="flex-1 h-8 px-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
              />
              <button
                type="submit"
                disabled={sendingDm || !dmInput.trim()}
                className="h-8 px-3 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-medium flex items-center gap-1 disabled:opacity-45 transition-colors"
              >
                <Send className="w-3.5 h-3.5" />
                <span>发送</span>
              </button>
            </form>

            <button
              type="button"
              onClick={() => {
                const added = toggleFavoriteLiveRoom({
                  roomId: realRoomId,
                  uname: roomInfo?.uname || "",
                  face: roomInfo?.face || "",
                  title: roomInfo?.title || "",
                });
                showToast(added ? "已加入常看直播间" : "已从常看列表移除", "success");
              }}
              title={isFavorited ? "取消收藏常看" : "收藏到常看直播间"}
              className={`h-8 px-2.5 rounded-lg border text-xs flex items-center gap-1 transition-colors ${
                isFavorited
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--accent)]"
              }`}
            >
              <Heart className={`w-3.5 h-3.5 ${isFavorited ? "fill-current" : ""}`} />
              <span>{isFavorited ? "已常看" : "常看"}</span>
            </button>

            <button
              type="button"
              onClick={() => setChatHidden((v) => !v)}
              title={chatHidden ? "展开聊天室" : "隐藏聊天室"}
              className="h-8 px-2 rounded-lg border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--accent)]"
            >
              {chatHidden ? (
                <PanelRightOpen className="w-4 h-4" />
              ) : (
                <PanelRightClose className="w-4 h-4" />
              )}
            </button>
          </div>
        )}
      </div>

      {/* 右副栏：极简纯净实时聊天室（宽屏/全屏可隐藏） */}
      {!chatHidden && !isFullscreenLayout && (
        <aside
          data-testid="live-chat-panel"
          className="w-80 xl:w-[340px] shrink-0 border-l border-[var(--divider-color)] bg-[var(--bg-surface)] flex flex-col overflow-hidden"
        >
          {/* 主播与房间精简头部 */}
          <div className="p-3 border-b border-[var(--divider-color)] space-y-2 shrink-0">
            <div className="flex items-start gap-2.5">
              <BiliImage
                src={roomInfo?.face}
                proxyInfo={proxyInfo}
                fallbackType="avatar"
                alt={roomInfo?.uname}
                className="w-9 h-9 rounded-full object-cover shrink-0 border border-[var(--border-color)] cursor-pointer"
                onClick={() => {
                  if (roomInfo?.uid) push({ page: "space", mid: roomInfo.uid });
                }}
              />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-[var(--text-primary)] line-clamp-2 leading-snug">
                  {roomInfo?.title || `直播间 #${realRoomId}`}
                </div>
                <div className="mt-1 flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                  <button
                    type="button"
                    onClick={() => {
                      if (roomInfo?.uid) push({ page: "space", mid: roomInfo.uid });
                    }}
                    className="hover:text-[var(--accent)] truncate"
                  >
                    {roomInfo?.uname || `房间 ${realRoomId}`}
                  </button>
                  {roomInfo?.areaName && (
                    <span className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] text-[10px] shrink-0">
                      {roomInfo.areaName}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
              <span className="flex items-center gap-1.5">
                <span className={`w-1.5 h-1.5 rounded-full ${stMeta.dotClass}`} />
                <span>{stMeta.text}</span>
                {onlineCount > 0 && (
                  <span className="flex items-center gap-0.5 ml-1">
                    <Users className="w-3 h-3" />
                    {formatCount(onlineCount)}
                  </span>
                )}
              </span>
              <span
                className={`text-[10px] ${
                  wsStatus === "connected"
                    ? "text-emerald-500"
                    : wsStatus === "disconnected"
                    ? "text-amber-500"
                    : "text-[var(--text-muted)]"
                }`}
              >
                {wsStatus === "connected"
                  ? "实时弹幕"
                  : wsStatus === "reconnecting"
                  ? "重连中..."
                  : wsStatus === "disconnected"
                  ? "历史兜底轮询"
                  : "连接中..."}
              </span>
            </div>

            {/* 聊天室关键词筛选 */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={chatKeyword}
                onChange={(e) => setChatKeyword(e.target.value)}
                placeholder="筛选弹幕关键词或观众..."
                className="w-full h-7 pl-7 pr-6 rounded-lg bg-[var(--bg-card)] border border-[var(--border-color)] text-[11px] focus:outline-none focus:border-[var(--accent)]"
              />
              {chatKeyword && (
                <button
                  type="button"
                  onClick={() => setChatKeyword("")}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {/* 纯净弹幕列表 */}
          <div
            ref={chatScrollRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
              setAutoFollowChat(nearBottom);
            }}
            className="flex-1 overflow-y-auto px-3 py-2 space-y-1.5 text-xs relative"
          >
            {filteredChat.length === 0 ? (
              <div className="h-full flex items-center justify-center text-[11px] text-[var(--text-muted)]">
                暂无纯文本弹幕
              </div>
            ) : (
              filteredChat.map((item) => (
                <div
                  key={item.id}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setContextMenu({ x: e.clientX, y: e.clientY, item });
                  }}
                  className="leading-relaxed break-words rounded px-1.5 py-0.5 hover:bg-[var(--bg-hover)] transition-colors"
                >
                  {item.medalName && (
                    <span className="inline-flex items-center px-1 mr-1 rounded bg-[var(--accent-soft)] text-[var(--accent)] text-[10px] font-medium">
                      {item.medalName}
                    </span>
                  )}
                  <span className="text-[var(--text-muted)] mr-1.5 font-medium">
                    {item.uname || "观众"}:
                  </span>
                  <span className="text-[var(--text-primary)]">{item.content}</span>
                </div>
              ))
            )}
          </div>

          {!autoFollowChat && (
            <div className="px-3 pb-2 shrink-0 flex justify-center">
              <button
                type="button"
                onClick={() => {
                  setAutoFollowChat(true);
                  const el = chatScrollRef.current;
                  if (el) el.scrollTop = el.scrollHeight;
                }}
                className="px-2.5 py-1 rounded-full bg-[var(--accent)] text-[var(--accent-foreground)] text-[10px] shadow"
              >
                回到最新弹幕
              </button>
            </div>
          )}
        </aside>
      )}

      {/* 右键单条弹幕：复制或一键加入屏蔽词 */}
      {contextMenu && (
        <div
          style={{ left: contextMenu.x, top: contextMenu.y }}
          className="fixed z-[90] w-44 rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-2xl p-1 text-xs"
        >
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(contextMenu.item.content);
              showToast("已复制弹幕文本", "info");
              setContextMenu(null);
            }}
            className="w-full px-2.5 py-1.5 rounded text-left hover:bg-[var(--bg-hover)]"
          >
            复制弹幕文本
          </button>
          <button
            type="button"
            onClick={() => {
              addBlockedKeyword(contextMenu.item.content);
              showToast("已将该条弹幕加入全局屏蔽词", "success");
              setContextMenu(null);
            }}
            className="w-full px-2.5 py-1.5 rounded text-left text-red-500 hover:bg-red-500/10"
          >
            加入全局弹幕屏蔽词
          </button>
        </div>
      )}
    </div>
  );
};
