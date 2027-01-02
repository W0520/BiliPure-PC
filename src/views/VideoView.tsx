import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, ChevronDown, ChevronUp, MessageSquareText, Play } from "lucide-react";
import { ActionBar } from "../components/ActionBar";
import { CommentsSection } from "../components/CommentsSection";
import { DanmakuBar } from "../components/DanmakuBar";
import { VideoPlayer } from "../components/VideoPlayer";
import { VideoRightRail } from "../components/VideoRightRail";
import {
  apiGetCachedWhisperTranscript,
  apiGetPlayUrl,
  apiGetPlayerV2,
  apiGetVideoDetail,
  apiGetVideoshot,
  apiRemoveWatchLater,
} from "../services/api";
import { useSponsorSkipEngine } from "../hooks/useSponsorSkipEngine";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import { useNavStore } from "../store/navStore";
import { useTabStore } from "../store/tabStore";
import type {
  PlayUrlData,
  SubtitleCue,
  SubtitleMeta,
  VideoDetailData,
  VideoshotData,
  ViewPointChapter,
  WhisperTranscriptResult,
} from "../types/bilibili";
import {
  buildWhisperSubtitleTrack,
  mergeWhisperTrackIntoSubtitles,
} from "../utils/whisper";
import {
  formatCount,
  formatDuration,
  formatRelativeTime,
  parseTimestampToSeconds,
} from "../utils/format";
import { getVideoNotesForVideo } from "../utils/videoNotes";
import {
  computeMiniPlayerVisible,
  isMiniPlayerNearDefaultCorner,
  normalizeAutoMiniMode,
} from "../utils/miniPlayer";
import {
  PLAYBACK_QUEUE_MODE_LABELS,
  buildPlaybackQueueRoute,
  findPlaybackQueueIndex,
  getNextPlaybackQueueItem,
  type PlaybackQueueItem,
  type PlaybackQueueMode,
} from "../utils/playbackQueue";

interface Props {
  bvid: string;
  initialPage?: number;
  initialTime?: number;
  localTaskId?: string;
  localAudioOnly?: boolean;
  tabId?: string;
  isTabActive?: boolean;
  tabRefreshKey?: number;
  fromWatchLater?: boolean;
  watchLaterQueueId?: string;
  playbackQueueId?: string;
}

export const VideoView: React.FC<Props> = ({
  bvid,
  initialPage,
  initialTime,
  localTaskId,
  localAudioOnly = false,
  tabId,
  isTabActive = true,
  tabRefreshKey = 0,
  fromWatchLater = false,
  watchLaterQueueId,
  playbackQueueId,
}) => {
  const { push, replace, updateTitle, updateTabTitle } = useNavStore();
  const effectiveQueueId = playbackQueueId || watchLaterQueueId;
  const { activeTab, switchTab } = useTabStore();
  const {
    immersiveMode,
    fillSearchInput,
    showToast,
    floatingMiniTabId,
    setFloatingMiniTabId,
    proxyInfo,
    downloadTasks,
  } = useAppStore();
  const isLocalAudioOnly = Boolean(
    localAudioOnly ||
      (localTaskId &&
        downloadTasks.find((t) => t.id === localTaskId)?.audioOnly)
  );
  const { data: localData, addLocalHistory, addVideoNote } = useLocalStore();
  const mockMode = localData.settings.mockMode;

  const [detail, setDetail] = useState<VideoDetailData | null>(null);
  const [currentPage, setCurrentPage] = useState(
    initialPage && initialPage >= 1 ? initialPage : 1
  );
  const [openNotesSignal, setOpenNotesSignal] = useState(0);
  const [playUrlData, setPlayUrlData] = useState<PlayUrlData | null>(null);
  const [officialSubtitles, setOfficialSubtitles] = useState<SubtitleMeta[]>([]);
  const [whisperTrack, setWhisperTrack] = useState<SubtitleMeta | null>(null);
  const subtitles = useMemo(
    () => mergeWhisperTrackIntoSubtitles(officialSubtitles, whisperTrack),
    [officialSubtitles, whisperTrack]
  );
  const [chapters, setChapters] = useState<ViewPointChapter[]>([]);
  const [videoshot, setVideoshot] = useState<VideoshotData | null>(null);
  const [cloudResumeTime, setCloudResumeTime] = useState<number | null>(null);

  const [currentTime, setCurrentTime] = useState(0);
  const [widescreen, setWidescreen] = useState(false);
  const [webFullscreen, setWebFullscreen] = useState(false);
  const [descExpanded, setDescExpanded] = useState(false);
  const [focusCommentsRevealed, setFocusCommentsRevealed] = useState(false);
  const [quality, setQuality] = useState(localData.settings.defaultQuality);
  const [playUrlError, setPlayUrlError] = useState<string | null>(null);
  const [playUrlRefreshNonce, setPlayUrlRefreshNonce] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // 页面向下滚动看评论时或手动开启悬浮小窗
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const playerAnchorRef = useRef<HTMLDivElement>(null);
  const autoEndedBvidRef = useRef<string | null>(null);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const externalSeekRef = useRef<((sec: number) => void) | null>(null);
  const captureFrameRef = useRef<(() => Promise<Uint8Array | null>) | null>(null);
  const subtitleSnapshotRef = useRef<(() => { langLabel: string; cues: SubtitleCue[] } | null) | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isScrolledOut, setIsScrolledOut] = useState(false);
  const [manualMini, setManualMini] = useState(false);
  const [dismissedForCurrentLeave, setDismissedForCurrentLeave] = useState(false);
  const isTabActiveRef = useRef(isTabActive);
  isTabActiveRef.current = isTabActive;
  const prevTabActiveRef = useRef(isTabActive);
  const prevPlayingRef = useRef(isPlaying);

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
    hasActiveVideoTab: Boolean(detail && !loading && !error),
    isTabActive,
    activeTabIsPlayer,
    isPlaying,
    autoMiniMode,
    manualMini,
    isScrolledOut,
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
    if (!prevPlayingRef.current && isPlaying) {
      setDismissedForCurrentLeave(false);
    }
    prevPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    const el = playerAnchorRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!isTabActiveRef.current) return;
        const entry = entries[0];
        if (!entry) return;
        const scrolledOut = !entry.isIntersecting;
        setIsScrolledOut(scrolledOut);
        if (!scrolledOut) {
          setDismissedForCurrentLeave(false);
        }
      },
      { threshold: 0.1 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [detail?.bvid]);

  useEffect(() => {
    if (!tabId) return;
    if (miniFloating) {
      if (floatingMiniTabId !== tabId) {
        setFloatingMiniTabId(tabId);
      }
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
    };
  }, [tabId]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setDetail(null);
    setPlayUrlData(null);
    setPlayUrlError(null);
    setPlayUrlRefreshNonce(0);
    setOfficialSubtitles([]);
    setWhisperTrack(null);
    setChapters([]);
    setVideoshot(null);
    setCloudResumeTime(null);
    setCurrentPage(initialPage && initialPage >= 1 ? initialPage : 1);
    setShowBackToTop(false);
    setIsPlaying(false);
    setIsScrolledOut(false);
    setManualMini(false);
    setDismissedForCurrentLeave(false);
    autoEndedBvidRef.current = null;

    apiGetVideoDetail(bvid, mockMode)
      .then((res) => {
        if (!active) return;
        setDetail(res);
        if (tabId) updateTabTitle(tabId, res.title);
        else updateTitle(res.title);
        addLocalHistory({
          bvid: res.bvid,
          aid: res.aid,
          title: res.title,
          pic: res.pic,
          ownerName: res.owner.name,
          ownerMid: res.owner.mid,
          duration: res.duration,
          cid: res.cid,
          view: res.stat.view,
          danmaku: res.stat.danmaku,
          addedAt: Math.floor(Date.now() / 1000),
        });
      })
      .catch((err: any) => {
        if (active) setError(err?.message || "加载视频详情失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [bvid, tabRefreshKey, mockMode]);

  const activePart = detail?.pages.find((p) => p.page === currentPage) || detail?.pages[0];
  const activeCid = activePart?.cid || detail?.cid || 0;
  const handleWhisperTranscriptReady = useCallback(
    (result: WhisperTranscriptResult) => {
      // 双重校验视频与分 P 匹配，避免切视频/切 P 后旧转写结果串轨
      if (result.bvid !== detail?.bvid || result.cid !== activeCid) return;
      setWhisperTrack(buildWhisperSubtitleTrack(result));
    },
    [detail?.bvid, activeCid]
  );
  const currentVideoNotes = detail
    ? getVideoNotesForVideo(localData.videoNotes || [], detail.bvid, activeCid)
    : [];
  const handleQuickAddBookmark = (timeSec: number) => {
    if (!detail) return;
    const saved = addVideoNote({
      bvid: detail.bvid,
      cid: activeCid,
      page: currentPage,
      videoTitle: detail.title,
      pic: detail.pic,
      ownerName: detail.owner.name,
      timeSec,
      content: "",
    });
    showToast(`已在 ${formatDuration(saved.timeSec)} 添加时间书签`, "success", {
      label: "去写备注",
      onClick: () => setOpenNotesSignal((n) => n + 1),
    });
  };
  const danmakuAirdropMode = localData.settings.danmakuAirdropMode ?? "auto";
  const effectivePartDuration = activePart?.duration || detail?.duration || 0;
  const localProgressHint = detail ? localData.watchProgress[detail.bvid] : undefined;
  const startHintSec =
    localData.settings.autoResume &&
    localProgressHint &&
    localProgressHint.cid === activeCid &&
    localProgressHint.time > 3
      ? localProgressHint.time
      : 0;

  // 四层空降调度：BSB 社区（停服短路） > 弹幕坐标聚类 > AI 识广 > 恰饭氛围+章节边界
  const {
    danmakus,
    appendLocalDanmaku,
    sponsorSegments,
    aiLoading,
    triggerAiSponsorDetect,
    diagnostics: sponsorDiagnostics,
  } = useSponsorSkipEngine({
    bvid: detail?.bvid,
    cid: activeCid,
    title: detail?.title,
    upName: detail?.owner?.name,
    upMid: detail?.owner?.mid,
    chapters,
    subtitles,
    proxyInfo,
    pageNum: currentPage,
    totalPages: detail?.pages.length || 1,
    durationSec: effectivePartDuration,
    expectedDanmakuCount: detail?.stat.danmaku,
    startHintSec,
    mockMode,
    sponsorBlockEnabled: localData.settings.sponsorBlockEnabled,
    sponsorBlockAutoSkip: localData.settings.sponsorBlockAutoSkip,
    sponsorCategories: localData.settings.sponsorCategories,
    sponsorAutoSkipCategories: localData.settings.sponsorAutoSkipCategories,
    skipIntroOutro: localData.settings.skipIntroOutro,
    sponsorServerUrl: localData.settings.sponsorServerUrl,
    danmakuAirdropMode,
    danmakuComplementEnabled: localData.settings.danmakuComplementEnabled ?? true,
    atmosphereSponsorMode: localData.settings.atmosphereSponsorMode ?? "prompt",
    aiSponsorEnabled: localData.settings.aiSponsorEnabled ?? true,
    aiSponsorMode: localData.settings.aiSponsorMode ?? "auto",
    aiSponsorModel: localData.settings.aiSponsorModel || "deepseek-v4.1-flash-1214",
    hasAiApiKey: Boolean(localData.settings.subtitleTranslateApiKey?.trim()),
    sponsorDebugLog: localData.settings.sponsorDebugLog,
  });

  const prevCidRef = useRef<number | null>(null);
  // 播放流获取独立依赖 quality，切换清晰度不重拉弹幕与跳过片段
  useEffect(() => {
    if (!detail || !activeCid || localTaskId) return;
    let active = true;
    setPlayUrlError(null);
    // 切换分 P 时立即清空上一分 P 的 playUrlData，避免新 cid 瞬时错播旧流并污染进度
    if (prevCidRef.current !== null && prevCidRef.current !== activeCid) {
      setPlayUrlData(null);
    }
    prevCidRef.current = activeCid;

    apiGetPlayUrl(detail.bvid, activeCid, quality, mockMode)
      .then((res) => {
        if (!active) return;
        setPlayUrlData(res);
        setPlayUrlError(null);
      })
      .catch((err: any) => {
        if (!active) return;
        setPlayUrlError(String(err?.message || err || "获取播放地址失败"));
      });

    return () => {
      active = false;
    };
  }, [detail?.bvid, activeCid, quality, mockMode, localTaskId, playUrlRefreshNonce]);

  // 字幕、章节、断点、Whisper 缓存与雪碧图仅绑定视频与分 P
  useEffect(() => {
    if (!detail || !activeCid) return;
    let active = true;
    setOfficialSubtitles([]);
    setWhisperTrack(null);

    apiGetPlayerV2(detail.bvid, activeCid, mockMode)
      .then((v2) => {
        if (!active) return;
        setOfficialSubtitles(v2.subtitles || []);
        setChapters(v2.chapters || []);
        if (v2.lastPlayTimeSec > 3 && (!v2.lastPlayCid || v2.lastPlayCid === activeCid)) {
          setCloudResumeTime(v2.lastPlayTimeSec);
        } else {
          setCloudResumeTime(null);
        }
      })
      .catch(() => {});

    apiGetCachedWhisperTranscript(detail.bvid, activeCid, mockMode)
      .then((cached) => {
        if (!active || !cached || !cached.cues?.length) return;
        setWhisperTrack(buildWhisperSubtitleTrack(cached));
      })
      .catch(() => {});

    apiGetVideoshot(detail.bvid, activeCid, mockMode)
      .then((shot) => {
        if (active) setVideoshot(shot);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [detail?.bvid, activeCid, mockMode]);

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center text-sm text-[var(--text-muted)]">
        正在加载纯净播放页...
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="h-full flex items-center justify-center text-sm text-red-500">
        {error || "视频不存在或暂不可用"}
      </div>
    );
  }

  const handleSeekTo = (secs: number) => {
    externalSeekRef.current?.(secs);
  };

  // 渲染可点击空降时间点的视频简介
  const renderDescWithTimestamps = (text: string) => {
    const parts = text.split(/(\b(?:[0-9]{1,2}:)?[0-9]{1,2}:[0-9]{2}\b)/g);
    return parts.map((p, i) => {
      if (/^(?:[0-9]{1,2}:)?[0-9]{1,2}:[0-9]{2}$/.test(p)) {
        const secs = parseTimestampToSeconds(p);
        if (secs !== null) {
          return (
            <button
              key={i}
              type="button"
              onClick={() => handleSeekTo(secs)}
              className="text-[#00AEEC] hover:underline font-medium tabular-nums mx-0.5"
            >
              {p}
            </button>
          );
        }
      }
      return <React.Fragment key={i}>{p}</React.Fragment>;
    });
  };

  const isFullViewport =
    webFullscreen ||
    immersiveMode === "system-fullscreen" ||
    immersiveMode === "web-fullscreen";

  const playerBlock = (
    <div className={isFullViewport ? "w-full h-full" : undefined}>
      <div
        ref={playerAnchorRef}
        className={isFullViewport ? "w-full h-full relative" : "w-full aspect-video relative"}
      >
        <VideoPlayer
          bvid={detail.bvid}
          aid={detail.aid}
          cid={activeCid}
          title={detail.title}
          artist={detail.owner?.name}
          album={detail.ugcSeason?.title || "BiliPure PC"}
          coverUrl={detail.pic}
          pages={detail.pages}
          currentPage={currentPage}
          playUrlData={playUrlData}
          playUrlError={playUrlError}
          onRefreshPlayUrl={() => {
            setPlayUrlError(null);
            setPlayUrlRefreshNonce((n) => n + 1);
          }}
          danmakus={danmakus}
          sponsorSegments={sponsorSegments}
          sponsorDiagnostics={sponsorDiagnostics}
          aiSponsorLoading={aiLoading}
          onTriggerAiSponsor={triggerAiSponsorDetect}
          subtitles={subtitles}
          chapters={chapters}
          videoshot={videoshot}
          localTaskId={localTaskId}
          initialAudioOnly={isLocalAudioOnly}
          initialTime={initialTime}
          videoNotes={currentVideoNotes}
          onQuickAddBookmark={handleQuickAddBookmark}
          tabId={tabId}
          isTabActive={isTabActive}
          cloudResumeTime={cloudResumeTime}
          miniFloating={miniFloating}
          widescreen={widescreen}
          webFullscreen={webFullscreen}
          externalSeekRef={externalSeekRef}
          captureFrameRef={captureFrameRef}
          subtitleSnapshotRef={subtitleSnapshotRef}
          onToggleWidescreen={() => setWidescreen((w) => !w)}
          onToggleWebFullscreen={() => setWebFullscreen((f) => !f)}
          onPlayingChange={setIsPlaying}
          onToggleMiniFloating={() => {
            if (miniFloating) {
              setManualMini(false);
              if (isScrolledOut || !isTabActive) {
                setDismissedForCurrentLeave(true);
              }
            } else {
              setManualMini(true);
              setDismissedForCurrentLeave(false);
            }
          }}
          onCloseMiniFloating={() => {
            setManualMini(false);
            setDismissedForCurrentLeave(true);
          }}
          onReturnToTab={() => {
            setManualMini(false);
            setDismissedForCurrentLeave(false);
            if (tabId) switchTab(tabId);
          }}
          onSelectPage={(p) => setCurrentPage(p)}
          onQualityChange={(qn) => setQuality(qn)}
          onTimeUpdateExternal={(t) => setCurrentTime(t)}
          onPlaybackEnded={async () => {
            if (!detail) return;
            const endedBvid = detail.bvid;
            const endedCid = activeCid;
            if (autoEndedBvidRef.current === endedBvid) return;
            autoEndedBvidRef.current = endedBvid;

            const {
              watchLaterItems,
              watchLaterQueues,
              playbackQueues,
              removeWatchLaterLocal,
              clearWatchLaterQueue,
              removePlaybackQueue,
            } = useAppStore.getState();

            const matched = watchLaterItems.find(
              (i) => (detail.aid > 0 && i.aid === detail.aid) || i.bvid === endedBvid
            );
            if (fromWatchLater || matched) {
              const effectiveAid = detail.aid || matched?.aid || 0;
              try {
                await apiRemoveWatchLater(effectiveAid, mockMode, endedBvid);
                removeWatchLaterLocal(effectiveAid, endedBvid);
                showToast("已自动移出稍后再看", "success");
              } catch (err) {
                console.debug("[VideoView] 自动移出稍后再看失败:", err);
              }
            }

            // 异步返回后校验视频未切换，防止旧闭包触发错误连播
            if (autoEndedBvidRef.current !== endedBvid || prevCidRef.current !== endedCid) {
              return;
            }

            if (effectiveQueueId) {
              const unifiedQueue = playbackQueues[effectiveQueueId];
              if (unifiedQueue && unifiedQueue.items.length > 0) {
                const idx = findPlaybackQueueIndex(unifiedQueue, {
                  bvid: detail.bvid,
                  localTaskId,
                  cid: activeCid,
                });
                const next = getNextPlaybackQueueItem(unifiedQueue, idx);
                if (next) {
                  const isSameEntry =
                    next.item.bvid === detail.bvid &&
                    (next.item.localTaskId || "") === (localTaskId || "");
                  if (isSameEntry) {
                    autoEndedBvidRef.current = null;
                    externalSeekRef.current?.(0);
                  } else {
                    push(buildPlaybackQueueRoute(next.item, unifiedQueue));
                  }
                } else {
                  removePlaybackQueue(effectiveQueueId);
                  showToast(`播单「${unifiedQueue.title}」已全部播放完毕`, "info");
                }
                return;
              }
            }

            if (watchLaterQueueId) {
              const queue = watchLaterQueues[watchLaterQueueId];
              if (queue && queue.length > 0) {
                const idx = queue.findIndex((q) => q.bvid === detail.bvid);
                const next = idx >= 0 ? queue[idx + 1] : undefined;
                if (next) {
                  push({
                    page: "video",
                    bvid: next.bvid,
                    cid: next.cid,
                    title: next.title,
                    fromWatchLater: true,
                    watchLaterQueueId,
                    playbackQueueId: watchLaterQueueId,
                  });
                } else {
                  clearWatchLaterQueue(watchLaterQueueId);
                  showToast("稍后再看队列已全部播放完毕", "info");
                }
              }
            }
          }}
        />
      </div>
      {!isFullViewport && (
        <DanmakuBar
          bvid={detail.bvid}
          cid={activeCid}
          danmakuCount={danmakus.length}
          currentTime={currentTime}
          onLocalDanmakuAppend={appendLocalDanmaku}
        />
      )}
    </div>
  );

  const metaAndCommentsBlock = (
    <div className="mt-4">
      <h1 className="text-[20px] font-bold leading-snug text-[var(--text-primary)] select-text">
        {detail.title}
      </h1>

      <div className="mt-2 flex items-center flex-wrap gap-4 text-xs text-[var(--text-muted)]">
        <span className="inline-flex items-center gap-1">
          <Play className="w-3.5 h-3.5" />
          {formatCount(detail.stat.view)} 播放
        </span>
        <span className="inline-flex items-center gap-1">
          <MessageSquareText className="w-3.5 h-3.5" />
          {formatCount(detail.stat.danmaku)} 弹幕
        </span>
        <span>{formatRelativeTime(detail.pubdate)}</span>
        <span className="select-text text-[11px] px-1.5 py-0.5 rounded bg-[var(--bg-elevated)]">
          {detail.bvid}
        </span>
        {localTaskId && (
          <span className="text-[11px] px-2 py-0.5 rounded bg-[#00AEEC]/15 text-[#00AEEC] font-medium">
            {isLocalAudioOnly ? "离线纯音频 (M4A) 播放中" : "离线缓存播放中"}
          </span>
        )}
      </div>

      <ActionBar
        video={detail}
        activeCid={activeCid}
        currentPage={currentPage}
        currentTime={currentTime}
        danmakus={danmakus}
        subtitles={subtitles}
        captureFrameRef={captureFrameRef}
        subtitleSnapshotRef={subtitleSnapshotRef}
      />

      {/* 可折叠简介与时间戳章节目录 */}
      <div className="mt-3 pb-3 border-b border-[var(--border-color)]">
        <p
          className={`text-[13px] leading-6 text-[var(--text-secondary)] whitespace-pre-wrap select-text ${
            descExpanded ? "" : "line-clamp-3"
          }`}
        >
          {detail.desc ? renderDescWithTimestamps(detail.desc) : "暂无视频简介"}
        </p>
        {detail.desc && detail.desc.length > 60 && (
          <button
            type="button"
            onClick={() => setDescExpanded((v) => !v)}
            className="mt-1 text-xs text-[var(--text-muted)] hover:text-[#00AEEC] flex items-center gap-0.5"
          >
            {descExpanded ? (
              <>
                收起 <ChevronUp className="w-3.5 h-3.5" />
              </>
            ) : (
              <>
                展开更多 <ChevronDown className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        )}

        {detail.tags.length > 0 && (
          <div className="mt-2.5 flex items-center flex-wrap gap-2">
            {detail.tags.map((tag) => (
              <button
                key={tag}
                type="button"
                data-testid="video-tag"
                onClick={() => {
                  fillSearchInput(tag);
                  showToast(`已填入搜索框「${tag}」，按回车即可搜索`, "info");
                }}
                title="点击填入搜索框，按回车即可搜索"
                className="px-2.5 py-1 rounded-full bg-[var(--bg-elevated)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] text-xs text-[var(--text-secondary)] transition-colors cursor-pointer"
              >
                {tag}
              </button>
            ))}
          </div>
        )}
      </div>

      {localData.settings.focusMode && !focusCommentsRevealed ? (
        <div
          data-testid="focus-comments-placeholder"
          className="mt-4 py-4 px-4 rounded-xl border border-dashed border-[var(--border-color)] bg-[var(--bg-card)]/60 flex items-center justify-between text-xs text-[var(--text-muted)]"
        >
          <span>专注学习模式已隐藏评论区，减少干扰</span>
          <button
            type="button"
            onClick={() => setFocusCommentsRevealed(true)}
            className="text-[#00AEEC] hover:underline font-medium"
          >
            临时展开评论
          </button>
        </div>
      ) : (
        <CommentsSection
          oid={detail.aid}
          totalCount={detail.stat.reply}
          upMid={detail.owner.mid}
          onSeekToTime={handleSeekTo}
        />
      )}
    </div>
  );

  const handleSelectQueueItem = (item: PlaybackQueueItem) => {
    if (!effectiveQueueId) return;
    const queue = useAppStore.getState().playbackQueues[effectiveQueueId];
    if (!queue) return;
    push(buildPlaybackQueueRoute(item, queue));
  };

  const handleStartCollectionQueue = (mode: PlaybackQueueMode = "order") => {
    if (!detail?.ugcSeason) return;
    const seasonEps = detail.ugcSeason.sections.flatMap((s) => s.episodes);
    if (seasonEps.length === 0) return;

    const { playbackQueues, createPlaybackQueue, setPlaybackQueueMode } = useAppStore.getState();
    const existing = effectiveQueueId ? playbackQueues[effectiveQueueId] : undefined;
    if (existing && existing.source === "collection" && existing.title === detail.ugcSeason.title) {
      setPlaybackQueueMode(existing.id, mode);
      showToast(`已切换合集为${PLAYBACK_QUEUE_MODE_LABELS[mode]}连播`, "success");
      return;
    }

    const queueId = createPlaybackQueue({
      title: detail.ugcSeason.title,
      source: "collection",
      mode,
      items: seasonEps.map((ep) => ({
        bvid: ep.bvid,
        aid: ep.aid,
        cid: ep.cid,
        title: ep.title,
        duration: ep.duration,
      })),
    });
    replace({
      page: "video",
      bvid: detail.bvid,
      cid: activeCid,
      localTaskId,
      title: detail.title,
      playbackQueueId: queueId,
    });
    showToast(`已开启合集「${detail.ugcSeason.title}」${PLAYBACK_QUEUE_MODE_LABELS[mode]}连播`, "success");
  };

  const handleExitPlaybackQueue = () => {
    if (effectiveQueueId) {
      useAppStore.getState().removePlaybackQueue(effectiveQueueId);
    }
    replace({
      page: "video",
      bvid: detail.bvid,
      cid: activeCid,
      localTaskId,
      title: detail.title,
      fromWatchLater: fromWatchLater || undefined,
    });
    showToast("已退出播单模式", "info");
  };

  const rightRailNode = (
    <VideoRightRail
      video={detail}
      activeCid={activeCid}
      currentPage={currentPage}
      danmakus={danmakus}
      chapters={chapters}
      subtitles={subtitles}
      currentTime={currentTime}
      subtitleSnapshotRef={subtitleSnapshotRef}
      proxyInfo={proxyInfo}
      playbackQueueId={effectiveQueueId}
      localTaskId={localTaskId}
      openNotesSignal={openNotesSignal}
      onSelectPage={(p) => setCurrentPage(p)}
      onSeekToTime={handleSeekTo}
      onSelectQueueItem={handleSelectQueueItem}
      onStartCollectionQueue={handleStartCollectionQueue}
      onExitPlaybackQueue={handleExitPlaybackQueue}
      onWhisperTranscriptReady={handleWhisperTranscriptReady}
    />
  );

  const shouldOffsetBackToTop =
    miniFloating && isMiniPlayerNearDefaultCorner(localData.uiPreferences?.miniPlayerPos);

  return (
    <div
      ref={scrollContainerRef}
      onScroll={(e) => {
        const next = e.currentTarget.scrollTop > 220;
        if (next !== showBackToTop) setShowBackToTop(next);
      }}
      className={
        isFullViewport
          ? "h-full w-full overflow-hidden bg-black"
          : "h-full overflow-y-auto px-6 py-4"
      }
      data-testid="video-view"
    >
      <div className={isFullViewport ? "h-full w-full" : "max-w-[1440px] mx-auto"}>
        {widescreen ? (
          <>
            <div className={isFullViewport ? "h-full w-full" : "mb-4"}>{playerBlock}</div>
            {!isFullViewport && (
              <div className="flex gap-6 items-start">
                <div className="flex-1 min-w-0">{metaAndCommentsBlock}</div>
                {rightRailNode}
              </div>
            )}
          </>
        ) : (
          <div className={isFullViewport ? "h-full w-full" : "flex gap-6 items-start"}>
            <div className={isFullViewport ? "h-full w-full" : "flex-1 min-w-0"}>
              {playerBlock}
              {!isFullViewport && metaAndCommentsBlock}
            </div>
            {!isFullViewport && rightRailNode}
          </div>
        )}
      </div>

      {!isFullViewport && isTabActive && showBackToTop && (
        <button
          type="button"
          data-testid="video-back-to-top"
          onClick={() => scrollContainerRef.current?.scrollTo({ top: 0, behavior: "smooth" })}
          title="返回顶部"
          className={`fixed right-6 z-40 px-3 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-lg hover:border-[var(--accent)] hover:text-[var(--accent)] text-xs font-medium flex items-center gap-1.5 transition-all duration-200 bp-btn-press ${
            shouldOffsetBackToTop ? "bottom-[244px]" : "bottom-6"
          }`}
        >
          <ArrowUp className="w-3.5 h-3.5" />
          <span>返回顶部</span>
        </button>
      )}
    </div>
  );
};
