import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  Bookmark,
  BookmarkCheck,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FastForward,
  Pencil,
  Trash2,
  X,
} from "lucide-react";
import { BiliImage } from "../components/BiliImage";
import { CommentsSection } from "../components/CommentsSection";
import { DanmakuBar } from "../components/DanmakuBar";
import { VideoPlayer } from "../components/VideoPlayer";
import {
  apiFollowPgcSeason,
  apiGetPgcPlayUrl,
  apiGetPgcSeason,
} from "../services/api";
import { loadAllDanmakuSegments, mergeAndDedupeDanmakus } from "../utils/danmakuSegments";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import { useNavStore } from "../store/navStore";
import { useTabStore } from "../store/tabStore";
import type { DanmakuItem, PlayUrlData } from "../types/bilibili";
import {
  computeMiniPlayerVisible,
  isMiniPlayerNearDefaultCorner,
  normalizeAutoMiniMode,
} from "../utils/miniPlayer";
import {
  BANGUMI_SKIP_PRESETS,
  MAX_BANGUMI_SKIP_SEC,
  clampBangumiSkipSec,
  shouldTriggerIntroSkip,
  shouldTriggerOutroSkip,
} from "../utils/bangumiSkip";
import { formatDuration } from "../utils/format";
import {
  formatTxtTimestamp,
  sanitizeExportFilename,
  triggerTextFileDownload,
} from "../utils/transcriptExport";
import {
  formatVideoNotesMarkdown,
  getVideoNotesForVideo,
} from "../utils/videoNotes";

interface Props {
  seasonId?: number;
  epId?: number;
  tabId?: string;
  isTabActive?: boolean;
  tabRefreshKey?: number;
}

export const BangumiView: React.FC<Props> = ({
  seasonId,
  epId,
  tabId,
  isTabActive = true,
  tabRefreshKey = 0,
}) => {
  const { updateTitle, updateTabTitle } = useNavStore();
  const { activeTab, switchTab } = useTabStore();
  const {
    proxyInfo,
    immersiveMode,
    showToast,
    floatingMiniTabId,
    setFloatingMiniTabId,
  } = useAppStore();
  const {
    data: localData,
    updateSettings,
    addVideoNote,
    updateVideoNote,
    deleteVideoNote,
  } = useLocalStore();
  const mockMode = localData.settings.mockMode;

  const [season, setSeason] = useState<any>(null);
  const [activeEp, setActiveEp] = useState<any>(null);
  const [playUrlData, setPlayUrlData] = useState<PlayUrlData | null>(null);
  const [playUrlError, setPlayUrlError] = useState<string | null>(null);
  const [activeQuality, setActiveQuality] = useState<number>(
    localData.settings.defaultQuality || 80
  );
  const [playUrlRefreshNonce, setPlayUrlRefreshNonce] = useState(0);
  const [danmakus, setDanmakus] = useState<DanmakuItem[]>([]);
  const [followed, setFollowed] = useState(false);
  const [followPending, setFollowPending] = useState(false);
  const [widescreen, setWidescreen] = useState(false);
  const [webFullscreen, setWebFullscreen] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const playerAnchorRef = useRef<HTMLDivElement>(null);
  const externalSeekRef = useRef<((sec: number) => void) | null>(null);
  const introSkippedEpRef = useRef<string | null>(null);
  const outroSkippedEpRef = useRef<string | null>(null);
  const prevTimeRef = useRef<number>(0);
  const [notesExpanded, setNotesExpanded] = useState(false);
  const [noteDraft, setNoteDraft] = useState("");
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingNoteContent, setEditingNoteContent] = useState("");
  const [skipIntroDraft, setSkipIntroDraft] = useState<string>(() =>
    String(clampBangumiSkipSec(localData.settings.bangumiSkipIntroSec))
  );
  const [skipOutroDraft, setSkipOutroDraft] = useState<string>(() =>
    String(clampBangumiSkipSec(localData.settings.bangumiSkipOutroSec))
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [isScrolledOut, setIsScrolledOut] = useState(false);
  const [manualMini, setManualMini] = useState(false);
  const [dismissedForCurrentLeave, setDismissedForCurrentLeave] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [loading, setLoading] = useState(true);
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
    hasActiveVideoTab: Boolean(!loading && season && activeEp),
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
  }, [season?.season_id, activeEp?.id]);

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
    const load = async () => {
      setLoading(true);
      setShowBackToTop(false);
      setIsPlaying(false);
      setIsScrolledOut(false);
      setManualMini(false);
      setDismissedForCurrentLeave(false);
      try {
        const res = await apiGetPgcSeason(seasonId, epId, mockMode);
        if (!active) return;
        setSeason(res);
        setFollowed(Boolean(res?.user_status?.follow));
        const nextTitle = res?.title || "番剧影视";
        if (tabId) updateTabTitle(tabId, nextTitle);
        else updateTitle(nextTitle);
        const eps = Array.isArray(res?.episodes) ? res.episodes : [];
        let matchedSectionEps: any[] = eps;
        let target = epId ? eps.find((e: any) => e.id === epId) : null;
        if (!target && epId && Array.isArray(res?.section)) {
          for (const sec of res.section) {
            const secEps = Array.isArray(sec?.episodes) ? sec.episodes : [];
            const found = secEps.find((e: any) => e.id === epId);
            if (found) {
              target = found;
              matchedSectionEps = secEps;
              break;
            }
          }
        }
        if (!target) {
          target = eps[0] || (Array.isArray(res?.section) ? res.section[0]?.episodes?.[0] : null) || null;
          if (target && matchedSectionEps.length === 0 && Array.isArray(res?.section?.[0]?.episodes)) {
            matchedSectionEps = res.section[0].episodes;
          }
        }
        if (matchedSectionEps !== eps) {
          setSeason({ ...res, episodes: matchedSectionEps });
        }
        setActiveEp(target);
      } catch (e: any) {
        showToast(`番剧信息加载失败：${String(e?.message || e)}`, "error");
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [seasonId, epId, mockMode, tabRefreshKey]);

  const skipIntroSec = clampBangumiSkipSec(localData.settings.bangumiSkipIntroSec);
  const skipOutroSec = clampBangumiSkipSec(localData.settings.bangumiSkipOutroSec);

  useEffect(() => {
    setSkipIntroDraft(String(skipIntroSec));
  }, [skipIntroSec]);

  useEffect(() => {
    setSkipOutroDraft(String(skipOutroSec));
  }, [skipOutroSec]);

  useEffect(() => {
    prevTimeRef.current = 0;
  }, [activeEp?.id]);

  const currentEpBvid = activeEp ? activeEp.bvid || `ep${activeEp.id}` : "";
  const currentEpCid = activeEp?.cid || 0;
  const currentEpNotes = useMemo(
    () =>
      currentEpBvid
        ? getVideoNotesForVideo(localData.videoNotes || [], currentEpBvid, currentEpCid)
        : [],
    [localData.videoNotes, currentEpBvid, currentEpCid]
  );

  useEffect(() => {
    if (!activeEp) return;
    let active = true;
    setDanmakus([]);
    setPlayUrlError(null);

    const loadStream = async () => {
      try {
        const p = await apiGetPgcPlayUrl(
          activeEp.id,
          activeEp.cid,
          activeQuality,
          mockMode
        );
        if (!active) return;
        setPlayUrlData(p);
        setPlayUrlError(null);

        const durationSec =
          p?.dash?.duration && p.dash.duration > 0
            ? Math.ceil(p.dash.duration)
            : p?.timelength && p.timelength > 0
            ? Math.ceil(p.timelength / 1000)
            : activeEp.duration > 10000
            ? Math.ceil(activeEp.duration / 1000)
            : activeEp.duration || 0;

        void loadAllDanmakuSegments({
          cid: activeEp.cid,
          durationSec,
          startTimeSec: 0,
          mockMode,
          concurrency: 2,
          isCancelled: () => !active,
          onUpdate: (merged) => {
            if (active) setDanmakus(merged);
          },
        });
      } catch (e: any) {
        if (!active) return;
        const msg = String(e?.message || e || "番剧流加载失败");
        setPlayUrlError(msg);
        showToast(`番剧流加载失败：${msg}`, "error");
      }
    };
    void loadStream();
    return () => {
      active = false;
    };
  }, [activeEp?.id, activeEp?.cid, activeQuality, mockMode, playUrlRefreshNonce]);

  const handleToggleFollow = async () => {
    if (!season?.season_id || followPending) return;
    setFollowPending(true);
    const next = !followed;
    setFollowed(next);
    try {
      await apiFollowPgcSeason(season.season_id, next, mockMode);
      showToast(next ? "已追番 / 追剧" : "已取消追番", "success");
    } catch (e: any) {
      setFollowed(!next);
      showToast(String(e?.message || e), "error");
    } finally {
      setFollowPending(false);
    }
  };

  if (loading || !season) {
    return (
      <div className="h-full flex items-center justify-center text-sm text-[var(--text-muted)]">
        正在加载番剧影视剧集...
      </div>
    );
  }

  const episodes = season.episodes || [];
  const activeEpIdx = activeEp ? episodes.findIndex((e: any) => e.id === activeEp.id) : -1;
  const nextEp = activeEpIdx >= 0 && activeEpIdx < episodes.length - 1 ? episodes[activeEpIdx + 1] : null;
  const epKey = `${season.season_id}_${activeEp?.id ?? ""}`;
  const currentPageNum = Math.max(1, activeEpIdx + 1);
  const epDisplayTitle = activeEp
    ? `${season.title} - ${activeEp.title} ${activeEp.long_title || ""}`.trim()
    : season.title;

  const handleQuickAddBookmark = (timeSec: number, content = "") => {
    if (!activeEp || !currentEpBvid) return;
    const saved = addVideoNote({
      bvid: currentEpBvid,
      cid: currentEpCid,
      page: currentPageNum,
      videoTitle: epDisplayTitle,
      pic: season.cover || "",
      ownerName: season.title || "番剧影视",
      timeSec,
      content,
    });
    if (!content.trim()) {
      showToast(`已在 ${formatDuration(saved.timeSec)} 添加时间书签`, "success", {
        label: "去写备注",
        onClick: () => {
          setNotesExpanded(true);
          setEditingNoteId(saved.id);
          setEditingNoteContent(saved.content);
        },
      });
    } else {
      showToast(`已记录 ${formatDuration(saved.timeSec)} 书签笔记`, "success");
    }
  };

  const applySkipSetting = (kind: "intro" | "outro", raw: number) => {
    const clamped = clampBangumiSkipSec(raw);
    if (kind === "intro") {
      setSkipIntroDraft(String(clamped));
      updateSettings({ bangumiSkipIntroSec: clamped });
    } else {
      setSkipOutroDraft(String(clamped));
      updateSettings({ bangumiSkipOutroSec: clamped });
    }
  };

  const isFullViewport = webFullscreen || immersiveMode === "system-fullscreen" || immersiveMode === "web-fullscreen";
  const shouldOffsetBackToTop =
    miniFloating && isMiniPlayerNearDefaultCorner(localData.uiPreferences?.miniPlayerPos);

  return (
    <div
      ref={scrollContainerRef}
      onScroll={(e) => {
        const next = e.currentTarget.scrollTop > 220;
        if (next !== showBackToTop) setShowBackToTop(next);
      }}
      className={isFullViewport ? "h-full w-full overflow-hidden bg-black" : "h-full overflow-y-auto px-6 py-4"}
    >
      <div className={isFullViewport ? "h-full w-full" : "max-w-[1440px] mx-auto flex flex-col lg:flex-row gap-6"}>
        <div className={isFullViewport ? "h-full w-full" : "flex-1 min-w-0"}>
          {activeEp && (
            <>
              <div
                ref={playerAnchorRef}
                className={isFullViewport ? "w-full h-full relative" : "w-full aspect-video relative"}
              >
                <VideoPlayer
                  bvid={currentEpBvid}
                  aid={activeEp.aid || 0}
                  cid={activeEp.cid}
                  tabId={tabId}
                  isTabActive={isTabActive}
                  pgcEpId={activeEp.id}
                  pgcSeasonId={season.season_id}
                  miniFloating={miniFloating}
                  coverUrl={season.cover}
                  title={epDisplayTitle}
                  artist={season.title}
                  album="BiliPure PC"
                  videoNotes={currentEpNotes}
                  onQuickAddBookmark={(sec) => handleQuickAddBookmark(sec)}
                  externalSeekRef={externalSeekRef}
                  pages={episodes.map((e: any, idx: number) => ({
                    cid: e.cid,
                    page: idx + 1,
                    part: `第${e.title}话 ${e.long_title || ""}`,
                    duration: Math.floor((e.duration || 0) / 1000),
                  }))}
                  currentPage={currentPageNum}
                  playUrlData={playUrlData}
                  playUrlError={playUrlError}
                  onRefreshPlayUrl={() => {
                    setPlayUrlError(null);
                    setPlayUrlRefreshNonce((n) => n + 1);
                  }}
                  danmakus={danmakus}
                  sponsorSegments={[]}
                  widescreen={widescreen}
                  webFullscreen={webFullscreen}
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
                  onSelectPage={(pn) => {
                    const target = episodes[pn - 1];
                    if (target) setActiveEp(target);
                  }}
                  onQualityChange={(qn) => {
                    setActiveQuality(qn);
                    setPlayUrlError(null);
                  }}
                  onTimeUpdateExternal={(t, dur) => {
                    setCurrentTime(t);
                    if (
                      skipIntroSec > 0 &&
                      prevTimeRef.current >= skipIntroSec &&
                      t < skipIntroSec - 1
                    ) {
                      introSkippedEpRef.current = epKey;
                    }
                    prevTimeRef.current = t;

                    if (
                      shouldTriggerIntroSkip({
                        skipIntroSec,
                        currentTime: t,
                        duration: dur,
                        alreadyTriggeredForEp: introSkippedEpRef.current === epKey,
                      })
                    ) {
                      introSkippedEpRef.current = epKey;
                      externalSeekRef.current?.(skipIntroSec);
                      showToast(`已自动跳过片头（${skipIntroSec}s）`, "info", {
                        label: "回到片头",
                        onClick: () => {
                          introSkippedEpRef.current = epKey;
                          externalSeekRef.current?.(0);
                        },
                      });
                    } else if (
                      shouldTriggerOutroSkip({
                        skipOutroSec,
                        currentTime: t,
                        duration: dur,
                        hasNextEpisode: Boolean(nextEp),
                        alreadyTriggeredForEp: outroSkippedEpRef.current === epKey,
                      })
                    ) {
                      outroSkippedEpRef.current = epKey;
                      if (nextEp) {
                        setActiveEp(nextEp);
                        showToast(
                          `已跳过片尾，自动播放下一集：${nextEp.title}`,
                          "info"
                        );
                      }
                    }
                  }}
                />
              </div>

              {!isFullViewport && (
                <>
                  <DanmakuBar
                    bvid={activeEp.bvid || ""}
                    cid={activeEp.cid}
                    danmakuCount={danmakus.length}
                    currentTime={currentTime}
                    onLocalDanmakuAppend={(dm) => setDanmakus((prev) => mergeAndDedupeDanmakus(prev, [dm]))}
                  />

                  <div className="mt-4 p-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] flex gap-4">
                    {season.cover && (
                      <BiliImage
                        src={season.cover}
                        proxyInfo={proxyInfo}
                        fallbackType="cover"
                        alt={season.title}
                        className="w-24 h-32 rounded-lg object-cover shrink-0 border border-[var(--border-color)]"
                      />
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-3">
                        <h1 className="text-lg font-semibold">{season.title}</h1>
                        <button
                          type="button"
                          disabled={followPending}
                          onClick={() => void handleToggleFollow()}
                          className={`px-3.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 shrink-0 disabled:opacity-60 disabled:cursor-not-allowed transition-colors bp-btn-press ${
                            followed
                              ? "bg-[var(--bg-hover)] text-[var(--text-secondary)]"
                              : "bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)]"
                          }`}
                        >
                          {followed ? <BookmarkCheck className="w-3.5 h-3.5" /> : <BookmarkPlus className="w-3.5 h-3.5" />}
                          {followed ? "已追番" : "追番"}
                        </button>
                      </div>
                      <p className="text-xs text-[var(--text-muted)] mt-2 leading-relaxed">{season.evaluate}</p>
                    </div>
                  </div>

                  {activeEp.aid && (
                    <div className="mt-5">
                      <CommentsSection
                        oid={activeEp.aid}
                        totalCount={0}
                        onSeekToTime={(sec) => externalSeekRef.current?.(sec)}
                      />
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>

        {!isFullViewport && (
          <aside className="w-full lg:w-[340px] shrink-0 space-y-4">
            <div className="p-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] space-y-3">
              <div className="text-sm font-semibold">正片选集（共 {episodes.length} 集）</div>
              <div className="grid grid-cols-3 gap-2 max-h-[380px] overflow-y-auto">
                {episodes.map((ep: any) => {
                  const selected = activeEp?.id === ep.id;
                  return (
                    <button
                      key={ep.id}
                      type="button"
                      onClick={() => setActiveEp(ep)}
                      title={ep.long_title || ep.title}
                      className={`px-2.5 py-2 rounded-lg text-xs border text-left truncate transition-colors ${
                        selected
                          ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium"
                          : "border-[var(--border-color)] hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      {ep.title} {ep.long_title ? `· ${ep.long_title}` : ""}
                    </button>
                  );
                })}
              </div>

              {/* 紧凑自动跳片头 / 片尾设定条 */}
              <div
                data-testid="bangumi-skip-settings"
                className="pt-3 border-t border-[var(--divider-color)] space-y-2 text-[11px]"
              >
                <div className="flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
                  <FastForward className="w-3.5 h-3.5 text-[var(--accent)]" />
                  <span>自动跳片头 / 片尾（0–{MAX_BANGUMI_SKIP_SEC}s）</span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--text-muted)] shrink-0 w-7">片头</span>
                  <div className="flex items-center gap-1">
                    {BANGUMI_SKIP_PRESETS.map((preset) => (
                      <button
                        key={`intro-${preset}`}
                        type="button"
                        data-testid={`btn-skip-intro-${preset}`}
                        onClick={() => applySkipSetting("intro", preset)}
                        className={`px-1.5 py-0.5 rounded border tabular-nums transition-colors ${
                          skipIntroSec === preset
                            ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                            : "border-[var(--border-color)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        {preset}s
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={0}
                      max={MAX_BANGUMI_SKIP_SEC}
                      data-testid="input-bangumi-skip-intro"
                      value={skipIntroDraft}
                      onChange={(e) => {
                        setSkipIntroDraft(e.target.value);
                      }}
                      onBlur={() => applySkipSetting("intro", Number(skipIntroDraft))}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          applySkipSetting("intro", Number(skipIntroDraft));
                        }
                      }}
                      className="w-12 px-1.5 py-0.5 rounded border border-[var(--border-color)] bg-[var(--bg-window)] text-right tabular-nums outline-none focus:border-[var(--accent)]"
                    />
                    <span className="text-[var(--text-muted)]">s</span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--text-muted)] shrink-0 w-7">片尾</span>
                  <div className="flex items-center gap-1">
                    {BANGUMI_SKIP_PRESETS.map((preset) => (
                      <button
                        key={`outro-${preset}`}
                        type="button"
                        data-testid={`btn-skip-outro-${preset}`}
                        onClick={() => applySkipSetting("outro", preset)}
                        className={`px-1.5 py-0.5 rounded border tabular-nums transition-colors ${
                          skipOutroSec === preset
                            ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                            : "border-[var(--border-color)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        {preset}s
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={0}
                      max={MAX_BANGUMI_SKIP_SEC}
                      data-testid="input-bangumi-skip-outro"
                      value={skipOutroDraft}
                      onChange={(e) => {
                        setSkipOutroDraft(e.target.value);
                      }}
                      onBlur={() => applySkipSetting("outro", Number(skipOutroDraft))}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          applySkipSetting("outro", Number(skipOutroDraft));
                        }
                      }}
                      className="w-12 px-1.5 py-0.5 rounded border border-[var(--border-color)] bg-[var(--bg-window)] text-right tabular-nums outline-none focus:border-[var(--accent)]"
                    />
                    <span className="text-[var(--text-muted)]">s</span>
                  </div>
                </div>
              </div>
            </div>

            {/* 紧凑折叠的本集笔记书签卡片 */}
            <div
              data-testid="bangumi-notes-card"
              className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] overflow-hidden"
            >
              <button
                type="button"
                data-testid="btn-toggle-bangumi-notes"
                onClick={() => setNotesExpanded((v) => !v)}
                className="w-full px-4 py-3 flex items-center justify-between text-xs font-semibold hover:bg-[var(--bg-hover)]/60 transition-colors"
              >
                <span className="flex items-center gap-1.5">
                  <Bookmark className="w-3.5 h-3.5 text-[var(--accent)]" />
                  <span>本集笔记书签</span>
                  <span className="px-1.5 py-px rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[10px] tabular-nums">
                    {currentEpNotes.length}
                  </span>
                </span>
                {notesExpanded ? (
                  <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                )}
              </button>

              {notesExpanded && (
                <div className="px-3.5 pb-3.5 pt-2 border-t border-[var(--divider-color)] space-y-2.5 text-xs">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      data-testid="input-bangumi-note-draft"
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          handleQuickAddBookmark(currentTime, noteDraft);
                          setNoteDraft("");
                        }
                      }}
                      placeholder={`在 ${formatTxtTimestamp(currentTime)} 记录笔记（留空打书签）`}
                      className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)] outline-none focus:border-[var(--accent)] text-[11px]"
                    />
                    <button
                      type="button"
                      data-testid="btn-add-bangumi-note"
                      onClick={() => {
                        handleQuickAddBookmark(currentTime, noteDraft);
                        setNoteDraft("");
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-[11px] font-medium shrink-0 bp-btn-press"
                    >
                      打点
                    </button>
                  </div>

                  {currentEpNotes.length > 0 && (
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          const md = formatVideoNotesMarkdown(
                            {
                              bvid: currentEpBvid,
                              title: epDisplayTitle,
                              ownerName: season.title || "番剧影视",
                            },
                            currentEpNotes
                          );
                          try {
                            await navigator.clipboard.writeText(md);
                            showToast("已复制本集 Markdown 笔记", "success");
                          } catch {
                            showToast("复制失败，请检查剪贴板权限", "error");
                          }
                        }}
                        className="px-2 py-1 rounded border border-[var(--border-color)] hover:border-[var(--accent)] text-[11px] flex items-center gap-1"
                      >
                        <Copy className="w-3 h-3" />
                        复制 MD
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const md = formatVideoNotesMarkdown(
                            {
                              bvid: currentEpBvid,
                              title: epDisplayTitle,
                              ownerName: season.title || "番剧影视",
                            },
                            currentEpNotes
                          );
                          triggerTextFileDownload(
                            `${sanitizeExportFilename(epDisplayTitle)}_笔记.md`,
                            md,
                            "text/markdown;charset=utf-8"
                          );
                          showToast("已导出本集 Markdown 笔记", "success");
                        }}
                        className="px-2 py-1 rounded border border-[var(--border-color)] hover:border-[var(--accent)] text-[11px] flex items-center gap-1"
                      >
                        <Download className="w-3 h-3" />
                        导出 .md
                      </button>
                    </div>
                  )}

                  {currentEpNotes.length === 0 ? (
                    <div className="py-4 text-center text-[11px] text-[var(--text-muted)]">
                      暂无本集书签，按 B 键或点击「打点」快速标记精彩时刻
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-[260px] overflow-y-auto pr-0.5">
                      {currentEpNotes.map((note) => {
                        const isEditing = editingNoteId === note.id;
                        return (
                          <div
                            key={note.id}
                            className="p-2 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)] space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => externalSeekRef.current?.(note.timeSec)}
                                className="px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] font-mono text-[10px] hover:underline tabular-nums"
                              >
                                {formatTxtTimestamp(note.timeSec)}
                              </button>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingNoteId(note.id);
                                    setEditingNoteContent(note.content);
                                  }}
                                  title="编辑"
                                  className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    deleteVideoNote(note.id);
                                    showToast("已删除该条书签", "success");
                                  }}
                                  title="删除"
                                  className="p-1 rounded hover:bg-red-500/10 text-[var(--text-muted)] hover:text-red-500"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>

                            {isEditing ? (
                              <div className="flex items-center gap-1">
                                <input
                                  type="text"
                                  autoFocus
                                  value={editingNoteContent}
                                  onChange={(e) => setEditingNoteContent(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      updateVideoNote(note.id, editingNoteContent);
                                      setEditingNoteId(null);
                                    } else if (e.key === "Escape") {
                                      setEditingNoteId(null);
                                    }
                                  }}
                                  className="flex-1 min-w-0 px-2 py-1 rounded border border-[var(--accent)] bg-[var(--bg-card)] text-[11px] outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    updateVideoNote(note.id, editingNoteContent);
                                    setEditingNoteId(null);
                                  }}
                                  className="p-1 rounded bg-[var(--accent)] text-[var(--accent-foreground)]"
                                >
                                  <Check className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingNoteId(null)}
                                  className="p-1 rounded border border-[var(--border-color)]"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ) : (
                              <div className="text-[11px] text-[var(--text-secondary)] break-words">
                                {note.content || "（无备注书签）"}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {!isFullViewport && isTabActive && showBackToTop && (
        <button
          type="button"
          data-testid="bangumi-back-to-top"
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
