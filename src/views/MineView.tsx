import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bell,
  Bookmark,
  Check,
  CheckCheck,
  Clock,
  Cloud,
  Copy,
  Download,
  FolderHeart,
  GripVertical,
  HardDrive,
  History,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Search,
  Shuffle,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { GridDensityButton } from "../components/GridDensityButton";
import { EmptyState } from "../components/ui/EmptyState";
import { VideoCard } from "../components/VideoCard";
import {
  apiClearAllWatchLater,
  apiClearWatchedWatchLater,
  apiDeleteWatchHistory,
  apiGetFavFolders,
  apiGetFavResources,
  apiGetMessageFeed,
  apiGetWatchHistory,
  apiGetWatchLater,
  apiRemoveWatchLater,
} from "../services/api";
import { useAppStore } from "../store/appStore";
import {
  DEFAULT_LOCAL_FOLDER_ID,
  MAX_LOCAL_FOLDER_TITLE_LEN,
  useLocalStore,
} from "../store/localStore";
import { useNavStore } from "../store/navStore";
import type { FavFolderInfo, HistoryCursor, MineTabId, VideoCardItem } from "../types/bilibili";
import { BiliImage } from "../components/BiliImage";
import { formatDuration, formatRelativeTime } from "../utils/format";
import {
  formatTxtTimestamp,
  sanitizeExportFilename,
  triggerTextFileDownload,
} from "../utils/transcriptExport";
import {
  filterVideoNotesByKeyword,
  formatAllVideoNotesMarkdown,
  formatVideoNotesMarkdown,
  groupVideoNotesByVideo,
} from "../utils/videoNotes";
import {
  type WatchLaterSortMode,
  filterAndSortWatchLater,
  pickRandomWatchLaterItem,
} from "../utils/watchLater";
import {
  ALL_MINE_TABS,
  MINE_TAB_META,
  getGridColumnsClass,
  moveOrderItem,
  normalizeMineTabId,
  reorderByDrop,
} from "../utils/uiPreferences";

interface Props {
  initialTab?: MineTabId | "toview" | "messages" | "notes";
}

const MINE_TAB_ICONS: Record<MineTabId, React.ReactNode> = {
  history: <History className="w-4 h-4" />,
  fav: <FolderHeart className="w-4 h-4" />,
  watchlater: <Clock className="w-4 h-4" />,
  message: <Bell className="w-4 h-4" />,
};

export const MineView: React.FC<Props> = ({ initialTab }) => {
  const { push, refreshKey } = useNavStore();
  const {
    user,
    proxyInfo,
    setLoginModalOpen,
    refreshUnread,
    showToast,
    watchLaterItems,
    setWatchLaterItems,
    removeWatchLaterLocal,
    createWatchLaterQueue,
    createPlaybackQueue,
  } = useAppStore();
  const {
    data: localData,
    createLocalFolder,
    renameLocalFolder,
    deleteLocalFolder,
    removeItemFromLocalFolder,
    updateUiPreferences,
    removeLocalHistory,
    clearLocalHistory,
    deleteVideoNote,
  } = useLocalStore();
  const mockMode = localData.settings.mockMode;
  const uiPrefs = localData.uiPreferences;
  const syncCloudHistory = Boolean(localData.settings.syncCloudHistory);
  const defaultHistorySource: "local" | "cloud" =
    !user.isLogin || !syncCloudHistory ? "local" : "cloud";

  const visibleTabs = useMemo(() => {
    const list = uiPrefs.mineTabsOrder.filter((id) => !uiPrefs.mineHiddenTabs.includes(id));
    return list.length > 0 ? list : ([uiPrefs.mineTabsOrder[0] || "history"] as MineTabId[]);
  }, [uiPrefs.mineTabsOrder, uiPrefs.mineHiddenTabs]);

  const [tab, setTab] = useState<MineTabId | "notes">(() =>
    initialTab === "notes"
      ? "notes"
      : initialTab
      ? normalizeMineTabId(initialTab, visibleTabs[0])
      : visibleTabs[0]
  );
  const [notesKeyword, setNotesKeyword] = useState("");
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [dragTabId, setDragTabId] = useState<MineTabId | null>(null);
  const customizeWrapRef = useRef<HTMLDivElement>(null);
  const gridClass = getGridColumnsClass(uiPrefs.gridDensity);
  const [historySource, setHistorySource] = useState<"local" | "cloud">(
    () => defaultHistorySource
  );
  const userPickedHistorySourceRef = useRef(false);
  const [confirmClearLocalHistoryOpen, setConfirmClearLocalHistoryOpen] = useState(false);
  const [historyKeyword, setHistoryKeyword] = useState("");
  const [cloudHistory, setCloudHistory] = useState<VideoCardItem[]>([]);
  const [historyCursor, setHistoryCursor] = useState<HistoryCursor | null>(null);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false);
  const [clearingWatched, setClearingWatched] = useState(false);
  const [clearingAll, setClearingAll] = useState(false);
  const [confirmClearAllOpen, setConfirmClearAllOpen] = useState(false);
  const [cloudFolders, setCloudFolders] = useState<FavFolderInfo[]>([]);
  const [collectedFolders, setCollectedFolders] = useState<FavFolderInfo[]>([]);
  const [selectedCloudFolderId, setSelectedCloudFolderId] = useState<number | null>(null);
  const [cloudFavVideos, setCloudFavVideos] = useState<VideoCardItem[]>([]);
  const [selectedLocalFolderId, setSelectedLocalFolderId] = useState<string>(
    localData.localFolders[0]?.id || DEFAULT_LOCAL_FOLDER_ID
  );
  const [newFolderName, setNewFolderName] = useState("");
  const [localFavKeyword, setLocalFavKeyword] = useState("");
  const [cloudFavKeyword, setCloudFavKeyword] = useState("");
  const [watchLaterKeyword, setWatchLaterKeyword] = useState("");
  const [watchLaterOnlyUnwatched, setWatchLaterOnlyUnwatched] = useState(false);
  const [watchLaterSortBy, setWatchLaterSortBy] = useState<WatchLaterSortMode>("default");
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameFolderDraft, setRenameFolderDraft] = useState("");
  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState<{
    id: string;
    title: string;
    count: number;
  } | null>(null);
  const [msgKind, setMsgKind] = useState<"reply" | "at" | "like" | "system">("reply");
  const [msgItems, setMsgItems] = useState<any[]>([]);
  const [needLogin, setNeedLogin] = useState(false);

  useEffect(() => {
    if (initialTab === "notes") {
      setTab("notes");
    } else if (initialTab) {
      setTab(normalizeMineTabId(initialTab, visibleTabs[0]));
    } else {
      setTab(visibleTabs[0]);
    }
  }, [initialTab, refreshKey]);

  useEffect(() => {
    if (!userPickedHistorySourceRef.current) {
      setHistorySource(defaultHistorySource);
    }
  }, [defaultHistorySource]);

  useEffect(() => {
    if (tab !== "notes" && !visibleTabs.includes(tab)) {
      setTab(visibleTabs[0]);
    }
  }, [visibleTabs, tab]);

  useEffect(() => {
    if (!customizeOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (customizeWrapRef.current && !customizeWrapRef.current.contains(e.target as Node)) {
        setCustomizeOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCustomizeOpen(false);
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [customizeOpen]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setNeedLogin(false);
      try {
        if (tab === "history") {
          if (historySource === "local") {
            setNeedLogin(false);
            return;
          }
          const res = await apiGetWatchHistory(mockMode, historyKeyword, null);
          if (!active) return;
          setNeedLogin(res.needLogin);
          setCloudHistory(res.items);
          setHistoryCursor(res.nextCursor);
          setHistoryHasMore(res.hasMore);
        } else if (tab === "watchlater") {
          const res = await apiGetWatchLater(mockMode);
          if (!active) return;
          setNeedLogin(res.needLogin);
          setWatchLaterItems(res.items);
        } else if (tab === "fav" && (user.isLogin || mockMode)) {
          const res = await apiGetFavFolders(user.mid || 0, mockMode);
          if (!active) return;
          setCloudFolders(res.folders);
          setCollectedFolders(res.collected);
          const firstId = selectedCloudFolderId || res.folders[0]?.id || null;
          setSelectedCloudFolderId(firstId);
          if (firstId) {
            const vids = await apiGetFavResources(firstId, mockMode);
            if (active) setCloudFavVideos(vids);
          }
        } else if (tab === "message") {
          const res = await apiGetMessageFeed(msgKind, mockMode);
          if (!active) return;
          setNeedLogin(res.needLogin);
          setMsgItems(res.items);
          void refreshUnread(mockMode);
        }
      } catch (e: any) {
        if (active) showToast(`加载失败：${String(e?.message || e)}`, "error");
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [tab, historySource, historyKeyword, msgKind, mockMode, user.isLogin, user.mid, refreshKey]);

  const filteredLocalHistory = useMemo(() => {
    const kw = historyKeyword.trim().toLowerCase();
    if (!kw) return localData.localHistory;
    return localData.localHistory.filter(
      (item) =>
        item.title.toLowerCase().includes(kw) ||
        item.ownerName.toLowerCase().includes(kw) ||
        item.bvid.toLowerCase().includes(kw)
    );
  }, [localData.localHistory, historyKeyword]);

  const handleLoadMoreHistory = async () => {
    if (historyLoadingMore || !historyCursor) return;
    setHistoryLoadingMore(true);
    try {
      const res = await apiGetWatchHistory(mockMode, "", historyCursor);
      setCloudHistory((prev) => {
        const seen = new Set(prev.map((x) => x.historyKid || x.bvid));
        const appended = res.items.filter((x) => !seen.has(x.historyKid || x.bvid));
        return [...prev, ...appended];
      });
      setHistoryCursor(res.nextCursor);
      setHistoryHasMore(res.hasMore);
    } catch (e: any) {
      showToast(String(e?.message || e), "error");
    } finally {
      setHistoryLoadingMore(false);
    }
  };

  const handleSelectCloudFolder = async (id: number) => {
    setSelectedCloudFolderId(id);
    try {
      const vids = await apiGetFavResources(id, mockMode);
      setCloudFavVideos(vids);
    } catch (e: any) {
      showToast(String(e?.message || e), "error");
    }
  };

  const handleDeleteCloudHistory = async (kid?: string) => {
    if (!kid) return;
    try {
      await apiDeleteWatchHistory(kid, mockMode);
      setCloudHistory((prev) => prev.filter((item) => item.historyKid !== kid));
      showToast("已删除该条云端历史", "success");
    } catch (e: any) {
      showToast(String(e?.message || e), "error");
    }
  };

  const handleRemoveWatchLater = async (item: VideoCardItem) => {
    const prevSnapshot = [...watchLaterItems];
    removeWatchLaterLocal(item.aid, item.bvid);
    try {
      await apiRemoveWatchLater(item.aid || 0, mockMode, item.bvid);
      showToast("已移出稍后再看", "success");
    } catch (e: any) {
      setWatchLaterItems(prevSnapshot);
      showToast(String(e?.message || e), "error");
    }
  };

  const handleClearWatched = async () => {
    if (clearingWatched || watchLaterItems.length === 0) return;
    setClearingWatched(true);
    try {
      await apiClearWatchedWatchLater(mockMode);
      const res = await apiGetWatchLater(mockMode);
      setWatchLaterItems(res.items);
      showToast("已清除已观看的视频", "success");
    } catch (e: any) {
      showToast(String(e?.message || e), "error");
    } finally {
      setClearingWatched(false);
    }
  };

  const handleClearAll = async () => {
    if (clearingAll) return;
    setClearingAll(true);
    try {
      await apiClearAllWatchLater(mockMode);
      setWatchLaterItems([]);
      setConfirmClearAllOpen(false);
      showToast("已清空全部稍后再看", "success");
    } catch (e: any) {
      showToast(String(e?.message || e), "error");
    } finally {
      setClearingAll(false);
    }
  };

  const filteredWatchLaterItems = useMemo(
    () =>
      filterAndSortWatchLater(watchLaterItems, {
        keyword: watchLaterKeyword,
        onlyUnwatched: watchLaterOnlyUnwatched,
        sortBy: watchLaterSortBy,
      }),
    [watchLaterItems, watchLaterKeyword, watchLaterOnlyUnwatched, watchLaterSortBy]
  );

  const filteredCloudFavVideos = useMemo(() => {
    const kw = cloudFavKeyword.trim().toLowerCase();
    if (!kw) return cloudFavVideos;
    return cloudFavVideos.filter(
      (v) =>
        v.title.toLowerCase().includes(kw) ||
        v.owner.name.toLowerCase().includes(kw) ||
        v.bvid.toLowerCase().includes(kw)
    );
  }, [cloudFavVideos, cloudFavKeyword]);

  const handleRandomWatchLater = () => {
    const picked = pickRandomWatchLaterItem(filteredWatchLaterItems);
    if (!picked) {
      showToast("当前筛选条件下暂无可播放的视频", "info");
      return;
    }
    push({
      page: "video",
      bvid: picked.bvid,
      cid: picked.cid,
      title: picked.title,
      fromWatchLater: true,
    });
    showToast(`随机播放：${picked.title}`, "info");
  };

  const handlePlayAllWatchLater = () => {
    if (watchLaterItems.length === 0) return;
    const queueId = createWatchLaterQueue(
      watchLaterItems.map((i) => ({
        bvid: i.bvid,
        aid: i.aid,
        cid: i.cid,
        title: i.title,
      }))
    );
    const first = watchLaterItems[0];
    push({
      page: "video",
      bvid: first.bvid,
      cid: first.cid,
      title: first.title,
      fromWatchLater: true,
      watchLaterQueueId: queueId,
      playbackQueueId: queueId,
    });
  };

  const handlePlayAllLocalFav = () => {
    const items = activeLocalFolder?.items || [];
    if (items.length === 0) return;
    const queueId = createPlaybackQueue({
      title: activeLocalFolder?.title || "本地收藏夹",
      source: "fav",
      mode: "order",
      items: items.map((i) => ({
        bvid: i.bvid,
        aid: i.aid,
        cid: i.cid,
        title: i.title,
        duration: i.duration,
        pic: i.pic,
        ownerName: i.ownerName,
      })),
    });
    const first = items[0];
    push({
      page: "video",
      bvid: first.bvid,
      cid: first.cid,
      title: first.title,
      playbackQueueId: queueId,
    });
  };

  const handlePlayAllCloudFav = () => {
    if (cloudFavVideos.length === 0) return;
    const currentFolder =
      cloudFolders.find((f) => f.id === selectedCloudFolderId) ||
      collectedFolders.find((f) => f.id === selectedCloudFolderId);
    const queueId = createPlaybackQueue({
      title: currentFolder?.title || "云端收藏夹",
      source: "fav",
      mode: "order",
      items: cloudFavVideos.map((v) => ({
        bvid: v.bvid,
        aid: v.aid,
        cid: v.cid,
        title: v.title,
        duration: v.duration,
        pic: v.pic,
        ownerName: v.owner.name,
      })),
    });
    const first = cloudFavVideos[0];
    push({
      page: "video",
      bvid: first.bvid,
      cid: first.cid,
      title: first.title,
      playbackQueueId: queueId,
    });
  };

  const activeLocalFolder =
    localData.localFolders.find((f) => f.id === selectedLocalFolderId) || localData.localFolders[0];

  useEffect(() => {
    if (
      selectedLocalFolderId &&
      !localData.localFolders.some((f) => f.id === selectedLocalFolderId)
    ) {
      setSelectedLocalFolderId(localData.localFolders[0]?.id || DEFAULT_LOCAL_FOLDER_ID);
    }
  }, [localData.localFolders, selectedLocalFolderId]);

  const filteredLocalFavItems = useMemo(() => {
    const items = activeLocalFolder?.items || [];
    const kw = localFavKeyword.trim().toLowerCase();
    if (!kw) return items;
    return items.filter(
      (i) =>
        i.title.toLowerCase().includes(kw) ||
        i.ownerName.toLowerCase().includes(kw) ||
        i.bvid.toLowerCase().includes(kw)
    );
  }, [activeLocalFolder, localFavKeyword]);

  const allVideoNotes = localData.videoNotes || [];
  const filteredVideoNotes = useMemo(
    () => filterVideoNotesByKeyword(allVideoNotes, notesKeyword),
    [allVideoNotes, notesKeyword]
  );
  const groupedVideoNotes = useMemo(
    () => groupVideoNotesByVideo(filteredVideoNotes),
    [filteredVideoNotes]
  );

  const handleConfirmRenameLocalFolder = () => {
    if (!renamingFolderId) return;
    const trimmed = renameFolderDraft.trim();
    if (!trimmed) {
      showToast("收藏夹名称不能为空", "error");
      return;
    }
    const ok = renameLocalFolder(renamingFolderId, trimmed);
    if (ok) {
      showToast(`已重命名为「${trimmed.slice(0, MAX_LOCAL_FOLDER_TITLE_LEN)}」`, "success");
    }
    setRenamingFolderId(null);
    setRenameFolderDraft("");
  };

  const handleConfirmDeleteLocalFolder = () => {
    if (!confirmDeleteFolder) return;
    const ok = deleteLocalFolder(confirmDeleteFolder.id);
    if (ok) {
      setSelectedLocalFolderId(DEFAULT_LOCAL_FOLDER_ID);
      showToast(`已删除收藏夹「${confirmDeleteFolder.title}」`, "success");
    } else {
      showToast("默认收藏夹或最后一个收藏夹不可删除", "error");
    }
    setConfirmDeleteFolder(null);
  };

  return (
    <div className="h-full overflow-y-auto px-6 py-4">
      <div className="max-w-[1440px] mx-auto">
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border-color)] pb-3 mb-5 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            {visibleTabs.map((tabId) => (
              <button
                key={tabId}
                type="button"
                data-testid={`mine-tab-${tabId}`}
                onClick={() => setTab(tabId)}
                className={`px-4 py-1.5 rounded-full text-sm flex items-center gap-1.5 transition-colors bp-btn-press ${
                  tab === tabId
                    ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-medium"
                    : "bg-[var(--bg-card)] border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {MINE_TAB_ICONS[tabId]}
                {MINE_TAB_META[tabId].label}
              </button>
            ))}
            <button
              type="button"
              data-testid="mine-tab-notes"
              onClick={() => setTab("notes")}
              className={`px-4 py-1.5 rounded-full text-sm flex items-center gap-1.5 transition-colors bp-btn-press ${
                tab === "notes"
                  ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-medium"
                  : "bg-[var(--bg-card)] border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Bookmark className="w-4 h-4" />
              <span>笔记书签</span>
              {allVideoNotes.length > 0 && (
                <span
                  className={`px-1.5 py-px rounded-full text-[11px] tabular-nums ${
                    tab === "notes"
                      ? "bg-white/20 text-[var(--accent-foreground)]"
                      : "bg-[var(--accent-soft)] text-[var(--accent)]"
                  }`}
                >
                  {allVideoNotes.length}
                </span>
              )}
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <GridDensityButton />

            <div ref={customizeWrapRef} className="relative">
              <button
                type="button"
                data-testid="mine-customize-btn"
                onClick={() => setCustomizeOpen((v) => !v)}
                title="个性化排序与显示"
                aria-label="个性化排序与显示"
                className={`w-7 h-7 rounded-lg border flex items-center justify-center transition-colors ${
                  customizeOpen
                    ? "border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-soft)]"
                    : "border-[var(--border-color)] bg-[var(--bg-card)]/70 text-[var(--text-muted)] hover:text-[var(--accent)] hover:border-[var(--accent)]"
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>

              {customizeOpen && (
                <div
                  data-testid="mine-customize-popover"
                  className="absolute right-0 top-full mt-1.5 w-72 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-2xl p-3 z-50 text-xs bp-popover-enter"
                >
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-[var(--divider-color)]">
                    <span className="font-semibold text-[var(--text-primary)]">
                      个人中心子栏定制
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        updateUiPreferences({
                          mineTabsOrder: [...ALL_MINE_TABS],
                          mineHiddenTabs: [],
                        })
                      }
                      className="text-[11px] text-[var(--text-muted)] hover:text-[var(--accent)] flex items-center gap-1"
                    >
                      <RotateCcw className="w-3 h-3" />
                      恢复默认
                    </button>
                  </div>

                  <p className="text-[11px] text-[var(--text-muted)] mb-2">
                    排在第一位的可见板块将在进入「我的」时默认打开
                  </p>

                  <div className="space-y-1.5">
                    {uiPrefs.mineTabsOrder.map((tabId, idx) => {
                      const isHidden = uiPrefs.mineHiddenTabs.includes(tabId);
                      const isLastVisible = !isHidden && visibleTabs.length <= 1;
                      const isFirstVisible = visibleTabs[0] === tabId;
                      return (
                        <div
                          key={tabId}
                          draggable
                          onDragStart={() => setDragTabId(tabId)}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={() => {
                            if (dragTabId && dragTabId !== tabId) {
                              updateUiPreferences({
                                mineTabsOrder: reorderByDrop(uiPrefs.mineTabsOrder, dragTabId, tabId),
                              });
                            }
                            setDragTabId(null);
                          }}
                          onDragEnd={() => setDragTabId(null)}
                          className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg border transition-colors ${
                            dragTabId === tabId
                              ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                              : "border-[var(--border-color)] bg-[var(--bg-card)]/60 hover:border-[rgba(var(--accent-rgb),0.4)]"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <GripVertical className="w-3.5 h-3.5 text-[var(--text-muted)] cursor-grab shrink-0" />
                            <input
                              type="checkbox"
                              checked={!isHidden}
                              disabled={isLastVisible}
                              title={isLastVisible ? "至少保留 1 项可见" : "显示/隐藏"}
                              onChange={(e) => {
                                const show = e.target.checked;
                                if (!show && isLastVisible) return;
                                const nextHidden = show
                                  ? uiPrefs.mineHiddenTabs.filter((x) => x !== tabId)
                                  : [...uiPrefs.mineHiddenTabs, tabId];
                                updateUiPreferences({ mineHiddenTabs: nextHidden });
                              }}
                              className="accent-[var(--accent)] cursor-pointer"
                            />
                            <span
                              className={`truncate ${
                                isHidden ? "text-[var(--text-muted)] line-through" : "font-medium"
                              }`}
                            >
                              {MINE_TAB_META[tabId].label}
                            </span>
                            {isFirstVisible && (
                              <span className="px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] text-[10px] font-medium shrink-0">
                                默认
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              disabled={idx === 0}
                              data-testid={`mine-move-prev-${tabId}`}
                              onClick={() =>
                                updateUiPreferences({
                                  mineTabsOrder: moveOrderItem(uiPrefs.mineTabsOrder, tabId, -1),
                                })
                              }
                              title="前移"
                              className="p-1 rounded hover:bg-[var(--bg-hover)] disabled:opacity-30"
                            >
                              <ArrowLeft className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === uiPrefs.mineTabsOrder.length - 1}
                              data-testid={`mine-move-next-${tabId}`}
                              onClick={() =>
                                updateUiPreferences({
                                  mineTabsOrder: moveOrderItem(uiPrefs.mineTabsOrder, tabId, 1),
                                })
                              }
                              title="后移"
                              className="p-1 rounded hover:bg-[var(--bg-hover)] disabled:opacity-30"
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
            </div>
          </div>
        </div>

        {needLogin && tab !== "history" && tab !== "notes" ? (
          <EmptyState
            variant="login"
            title="需要登录 B 站账号查看云端数据"
            description="登录后即可同步云端观看历史、收藏夹、稍后再看与消息通知。"
            action={
              <button
                type="button"
                onClick={() => setLoginModalOpen(true)}
                className="px-5 py-2 rounded-full bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-medium bp-btn-press transition-colors"
              >
                扫码登录
              </button>
            }
          />
        ) : tab === "history" ? (
          <div data-testid="history-panel">
            <div className="flex items-center justify-between gap-4 flex-wrap mb-4">
              <div className="flex items-center gap-3 flex-wrap text-xs text-[var(--text-secondary)]">
                {/* 双源切换胶囊：本地历史 / 云端历史 */}
                <div
                  data-testid="history-source-toggle"
                  className="inline-flex items-center p-0.5 rounded-full border border-[var(--border-color)] bg-[var(--bg-card)]"
                >
                  <button
                    type="button"
                    data-testid="history-source-local"
                    onClick={() => {
                      userPickedHistorySourceRef.current = true;
                      setHistorySource("local");
                    }}
                    className={`px-3 py-1 rounded-full text-xs flex items-center gap-1.5 transition-colors bp-btn-press ${
                      historySource === "local"
                        ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-medium shadow-sm"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <HardDrive className="w-3.5 h-3.5" />
                    <span>本地历史 ({localData.localHistory.length})</span>
                  </button>
                  <button
                    type="button"
                    data-testid="history-source-cloud"
                    onClick={() => {
                      userPickedHistorySourceRef.current = true;
                      setHistorySource("cloud");
                    }}
                    className={`px-3 py-1 rounded-full text-xs flex items-center gap-1.5 transition-colors bp-btn-press ${
                      historySource === "cloud"
                        ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-medium shadow-sm"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Cloud className="w-3.5 h-3.5" />
                    <span>云端历史</span>
                  </button>
                </div>

                <span
                  data-testid="history-sync-hint"
                  className="text-[11px] text-[var(--text-muted)]"
                >
                  {syncCloudHistory
                    ? "已开启云端同步"
                    : "仅本地记录进度，可在设置中开启云端同步"}
                </span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)]">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  <input
                    data-testid="history-search-input"
                    value={historyKeyword}
                    onChange={(e) => setHistoryKeyword(e.target.value)}
                    placeholder={
                      historySource === "local"
                        ? "搜索本地历史标题 / UP 主..."
                        : "搜索云端历史标题..."
                    }
                    className="bg-transparent text-xs outline-none w-48"
                  />
                  {historyKeyword && (
                    <button
                      type="button"
                      onClick={() => setHistoryKeyword("")}
                      aria-label="清空搜索"
                      className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                {historySource === "local" && localData.localHistory.length > 0 && (
                  <button
                    type="button"
                    data-testid="btn-clear-local-history"
                    onClick={() => setConfirmClearLocalHistoryOpen(true)}
                    className="px-3 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] hover:border-red-500 hover:text-red-500 text-xs flex items-center gap-1.5 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>清空本地历史</span>
                  </button>
                )}
              </div>
            </div>

            {historySource === "local" ? (
              <div data-testid="local-history-panel">
                {filteredLocalHistory.length === 0 ? (
                  <div className="py-16 text-center text-xs text-[var(--text-muted)]">
                    {localData.localHistory.length === 0
                      ? "暂无本地观看历史记录"
                      : "未找到匹配的本地历史记录"}
                  </div>
                ) : (
                  <div className={`grid ${gridClass} gap-x-4 gap-y-6`}>
                    {filteredLocalHistory.map((item) => {
                      const wp = localData.watchProgress[item.bvid];
                      const effectiveDuration = wp?.duration || item.duration || 0;
                      const watchedSec = wp && wp.time > 0 ? wp.time : 0;
                      const progressPct =
                        effectiveDuration > 0 && watchedSec > 0
                          ? Math.min(100, Math.max(0, (watchedSec / effectiveDuration) * 100))
                          : 0;
                      const progressLabel =
                        watchedSec > 0
                          ? effectiveDuration > 0 && watchedSec / effectiveDuration >= 0.95
                            ? `已看完 · ${formatDuration(watchedSec)}`
                            : `看到 ${formatDuration(watchedSec)}`
                          : null;

                      return (
                        <div key={item.bvid} className="relative group flex flex-col">
                          <VideoCard
                            video={{
                              bvid: item.bvid,
                              aid: item.aid,
                              cid: wp?.cid || item.cid,
                              title: item.title,
                              pic: item.pic,
                              duration: effectiveDuration,
                              pubdate: wp?.updatedAt || item.addedAt,
                              owner: { mid: item.ownerMid || 0, name: item.ownerName },
                              stat: { view: item.view ?? 0, danmaku: item.danmaku ?? 0 },
                              hideStats: item.view === undefined && item.danmaku === undefined,
                              progress: watchedSec || undefined,
                              progressText: progressLabel || undefined,
                            }}
                          />
                          {watchedSec > 0 && (
                            <div className="mt-1.5 px-0.5 space-y-1">
                              {effectiveDuration > 0 && (
                                <div className="h-1 w-full rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                                  <div
                                    className="h-full rounded-full bg-[var(--accent)] transition-all"
                                    style={{ width: `${progressPct}%` }}
                                  />
                                </div>
                              )}
                              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] tabular-nums">
                                <span>{progressLabel}</span>
                                {wp && wp.page > 1 && <span>P{wp.page}</span>}
                              </div>
                            </div>
                          )}
                          <button
                            type="button"
                            data-testid={`btn-remove-local-history-${item.bvid}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              removeLocalHistory(item.bvid);
                              showToast("已删除该条本地历史", "success");
                            }}
                            title="删除本地记录"
                            className="absolute left-2 top-2 z-30 p-1.5 rounded-full bg-black/70 text-white opacity-0 group-hover:opacity-100 transition-opacity hover:bg-red-500"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {confirmClearLocalHistoryOpen && (
                  <div
                    data-testid="clear-local-history-modal"
                    className="fixed inset-0 z-[90] bg-black/55 backdrop-blur-sm flex items-center justify-center p-4"
                    onClick={() => setConfirmClearLocalHistoryOpen(false)}
                  >
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="w-full max-w-sm rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-2xl p-5 space-y-4 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-semibold flex items-center gap-2">
                          <AlertTriangle className="w-4 h-4 text-red-500" />
                          <span>确认清空本地观看历史？</span>
                        </h3>
                        <button
                          type="button"
                          onClick={() => setConfirmClearLocalHistoryOpen(false)}
                          className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)]"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      <p className="text-[var(--text-secondary)] leading-relaxed">
                        将清空本机保存的全部 {localData.localHistory.length} 条本地历史记录（不会影响云端账号历史），此操作不可撤销。
                      </p>
                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setConfirmClearLocalHistoryOpen(false)}
                          className="px-4 py-1.5 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-hover)]"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          data-testid="confirm-clear-local-history"
                          onClick={() => {
                            clearLocalHistory();
                            setConfirmClearLocalHistoryOpen(false);
                            showToast("已清空本地观看历史", "success");
                          }}
                          className="px-4 py-1.5 rounded-lg bg-red-500 hover:bg-red-600 text-white font-medium"
                        >
                          确认清空
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div data-testid="cloud-history-panel">
                {needLogin ? (
                  <EmptyState
                    variant="login"
                    title="扫码登录以同步云端观看历史"
                    description="登录后即可查看并同步 B 站账号下的云端观看历史；未登录时可切回「本地历史」查看本机观看记录。"
                    action={
                      <button
                        type="button"
                        onClick={() => setLoginModalOpen(true)}
                        className="px-5 py-2 rounded-full bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-medium bp-btn-press transition-colors"
                      >
                        扫码登录
                      </button>
                    }
                  />
                ) : cloudHistory.length === 0 ? (
                  <div className="py-16 text-center text-xs text-[var(--text-muted)]">
                    暂无云端观看历史记录
                  </div>
                ) : (
                  <>
                    <div className={`grid ${gridClass} gap-x-4 gap-y-6`}>
                      {cloudHistory.map((item) => (
                        <div key={`${item.bvid}-${item.historyKid || ""}`} className="relative group">
                          <VideoCard video={item} />
                          {item.historyKid && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleDeleteCloudHistory(item.historyKid);
                              }}
                              title="删除记录"
                              className="absolute right-2 top-2 p-1.5 rounded-full bg-black/70 text-white opacity-0 group-hover:opacity-100 transition-opacity hover:bg-red-500"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>

                    {historyHasMore && !historyKeyword.trim() && (
                      <div className="mt-6 flex justify-center">
                        <button
                          type="button"
                          disabled={historyLoadingMore}
                          onClick={() => void handleLoadMoreHistory()}
                          className="px-5 py-2 rounded-full border border-[var(--border-color)] text-xs text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50 transition-colors"
                        >
                          {historyLoadingMore ? "正在加载更多..." : "加载更多历史记录"}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        ) : tab === "fav" ? (
          <div className="space-y-8">
            <section>
              <div className="flex items-center justify-between flex-wrap gap-3 mb-3">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className="text-sm font-semibold">本地收藏夹（无需登录）</h2>
                  {(activeLocalFolder?.items || []).length > 0 && (
                    <button
                      type="button"
                      data-testid="btn-play-all-local-fav"
                      onClick={handlePlayAllLocalFav}
                      className="px-3 py-1 rounded-full bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-medium flex items-center gap-1 transition-colors bp-btn-press"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      全部连播
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    placeholder="新建本地收藏夹名称"
                    className="px-2.5 py-1 rounded border border-[var(--border-color)] bg-[var(--bg-card)] text-xs outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newFolderName.trim()) return;
                      createLocalFolder(newFolderName.trim());
                      setNewFolderName("");
                    }}
                    className="px-3 py-1 rounded bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs flex items-center gap-1 bp-btn-press transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    新建
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
                <div className="flex items-center gap-2 flex-wrap">
                  {localData.localFolders.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      data-testid={`local-folder-tab-${f.id}`}
                      onClick={() => {
                        setSelectedLocalFolderId(f.id);
                        setRenamingFolderId(null);
                      }}
                      className={`px-3 py-1 rounded-lg text-xs border transition-colors ${
                        activeLocalFolder?.id === f.id
                          ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                          : "border-[var(--border-color)]"
                      }`}
                    >
                      {f.title} ({f.items.length})
                    </button>
                  ))}

                  {activeLocalFolder &&
                    activeLocalFolder.id !== DEFAULT_LOCAL_FOLDER_ID &&
                    (renamingFolderId === activeLocalFolder.id ? (
                      <div className="flex items-center gap-1.5 ml-1">
                        <input
                          type="text"
                          data-testid="input-rename-local-folder"
                          value={renameFolderDraft}
                          maxLength={MAX_LOCAL_FOLDER_TITLE_LEN}
                          autoFocus
                          onChange={(e) => setRenameFolderDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleConfirmRenameLocalFolder();
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              setRenamingFolderId(null);
                              setRenameFolderDraft("");
                            }
                          }}
                          placeholder="输入新名称（最多40字）"
                          className="w-40 px-2 py-1 rounded-lg border border-[var(--accent)] bg-[var(--bg-card)] text-xs outline-none"
                        />
                        <button
                          type="button"
                          data-testid="btn-confirm-rename-local-folder"
                          onClick={handleConfirmRenameLocalFolder}
                          title="确认重命名"
                          className="p-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)]"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingFolderId(null);
                            setRenameFolderDraft("");
                          }}
                          title="取消"
                          className="p-1.5 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-hover)] text-[var(--text-muted)]"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 ml-1">
                        <button
                          type="button"
                          data-testid="btn-rename-local-folder"
                          onClick={() => {
                            setRenamingFolderId(activeLocalFolder.id);
                            setRenameFolderDraft(activeLocalFolder.title);
                          }}
                          className="px-2.5 py-1 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] hover:border-[var(--accent)] hover:text-[var(--accent)] text-xs flex items-center gap-1 transition-colors"
                        >
                          <Pencil className="w-3 h-3" />
                          重命名
                        </button>
                        {localData.localFolders.length > 1 && (
                          <button
                            type="button"
                            data-testid="btn-delete-local-folder"
                            onClick={() =>
                              setConfirmDeleteFolder({
                                id: activeLocalFolder.id,
                                title: activeLocalFolder.title,
                                count: activeLocalFolder.items.length,
                              })
                            }
                            className="px-2.5 py-1 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] hover:border-red-500 hover:text-red-500 text-xs flex items-center gap-1 transition-colors"
                          >
                            <Trash2 className="w-3 h-3" />
                            删除收藏夹
                          </button>
                        )}
                      </div>
                    ))}
                </div>

                <div className="flex items-center gap-2 px-3 py-1 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)]">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  <input
                    data-testid="local-fav-search-input"
                    value={localFavKeyword}
                    onChange={(e) => setLocalFavKeyword(e.target.value)}
                    placeholder="搜索当前收藏夹标题 / UP 主..."
                    className="bg-transparent text-xs outline-none w-48"
                  />
                  {localFavKeyword && (
                    <button
                      type="button"
                      onClick={() => setLocalFavKeyword("")}
                      aria-label="清空收藏夹搜索"
                      className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
              {(activeLocalFolder?.items || []).length === 0 ? (
                <div className="border border-dashed border-[var(--border-color)] rounded-xl bg-[var(--bg-card)]/40">
                  <EmptyState
                    variant="fav"
                    title="该本地收藏夹暂无视频"
                    description="在视频播放页点击「本地收藏」即可将喜欢的内容收入当前收藏夹。"
                  />
                </div>
              ) : filteredLocalFavItems.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--text-muted)] border border-dashed border-[var(--border-color)] rounded-xl bg-[var(--bg-card)]/40">
                  未找到匹配的收藏视频
                </div>
              ) : (
                <div className={`grid ${gridClass} gap-4`}>
                  {filteredLocalFavItems.map((i) => (
                    <div key={i.bvid} className="relative group">
                      <VideoCard
                        video={{
                          bvid: i.bvid,
                          aid: i.aid,
                          cid: i.cid,
                          title: i.title,
                          pic: i.pic,
                          duration: i.duration || 0,
                          pubdate: i.addedAt,
                          owner: { mid: i.ownerMid || 0, name: i.ownerName },
                          stat: { view: i.view ?? 0, danmaku: i.danmaku ?? 0 },
                          hideStats: i.view === undefined && i.danmaku === undefined,
                        }}
                      />
                      <button
                        type="button"
                        data-testid={`btn-remove-local-fav-${i.bvid}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!activeLocalFolder) return;
                          const ok = removeItemFromLocalFolder(activeLocalFolder.id, i.bvid);
                          if (ok) {
                            showToast(`已从「${activeLocalFolder.title}」移出`, "success");
                          }
                        }}
                        title="移出本收藏夹"
                        aria-label={`移出本收藏夹 ${i.title}`}
                        className="absolute left-2 top-2 z-30 p-1.5 rounded-full bg-black/70 text-white opacity-0 group-hover:opacity-100 transition-opacity hover:bg-red-500"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {confirmDeleteFolder && (
                <div
                  data-testid="delete-local-folder-modal"
                  className="fixed inset-0 z-[90] bg-black/55 backdrop-blur-sm flex items-center justify-center p-4"
                  onClick={() => setConfirmDeleteFolder(null)}
                >
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="w-full max-w-sm rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-2xl p-5 space-y-4 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 text-red-500" />
                        <span>确认删除收藏夹？</span>
                      </h3>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteFolder(null)}
                        className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)]"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <p className="text-[var(--text-secondary)] leading-relaxed">
                      即将删除本地收藏夹「{confirmDeleteFolder.title}」
                      {confirmDeleteFolder.count > 0
                        ? `及其中的 ${confirmDeleteFolder.count} 条收藏记录`
                        : ""}
                      ，此操作不可撤销。
                    </p>
                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteFolder(null)}
                        className="px-4 py-1.5 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-hover)]"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        data-testid="confirm-delete-local-folder"
                        onClick={handleConfirmDeleteLocalFolder}
                        className="px-4 py-1.5 rounded-lg bg-red-500 hover:bg-red-600 text-white font-medium"
                      >
                        确认删除
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </section>

            {(user.isLogin || mockMode) && (
              <section className="pt-6 border-t border-[var(--border-color)]">
                <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
                  <h2 className="text-sm font-semibold">云端收藏与订阅合集</h2>
                  {cloudFavVideos.length > 0 && (
                    <button
                      type="button"
                      data-testid="btn-play-all-cloud-fav"
                      onClick={handlePlayAllCloudFav}
                      className="px-3 py-1 rounded-full bg-[#00AEEC] hover:bg-[#40C5F1] text-white text-xs font-medium flex items-center gap-1 transition-colors bp-btn-press"
                    >
                      <Play className="w-3 h-3 fill-white" />
                      全部连播
                    </button>
                  )}
                </div>
                <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
                  <div className="flex items-center gap-2 flex-wrap">
                    {cloudFolders.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => void handleSelectCloudFolder(f.id)}
                        className={`px-3 py-1 rounded-lg text-xs border ${
                          selectedCloudFolderId === f.id
                            ? "border-[#00AEEC] bg-[#00AEEC]/10 text-[#00AEEC] font-medium"
                            : "border-[var(--border-color)]"
                        }`}
                      >
                        {f.title} ({f.media_count})
                      </button>
                    ))}
                    {collectedFolders.map((f) => (
                      <button
                        key={`col-${f.id}`}
                        type="button"
                        onClick={() => void handleSelectCloudFolder(f.id)}
                        className={`px-3 py-1 rounded-lg text-xs border ${
                          selectedCloudFolderId === f.id
                            ? "border-[#00AEEC] bg-[#00AEEC]/10 text-[#00AEEC] font-medium"
                            : "border-[var(--border-color)]"
                        }`}
                      >
                        [订阅] {f.title} ({f.media_count})
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2 px-3 py-1 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)]">
                    <Search className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    <input
                      data-testid="cloud-fav-search-input"
                      value={cloudFavKeyword}
                      onChange={(e) => setCloudFavKeyword(e.target.value)}
                      placeholder="搜索当前云端夹标题 / UP 主..."
                      className="bg-transparent text-xs outline-none w-48"
                    />
                    {cloudFavKeyword && (
                      <button
                        type="button"
                        onClick={() => setCloudFavKeyword("")}
                        aria-label="清空云端收藏夹搜索"
                        className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
                {cloudFavVideos.length === 0 ? (
                  <div className="border border-dashed border-[var(--border-color)] rounded-xl bg-[var(--bg-card)]/40">
                    <EmptyState
                      variant="fav"
                      title="该云端收藏夹暂无内容"
                      description="可切换其他云端收藏夹或订阅合集查看视频。"
                    />
                  </div>
                ) : filteredCloudFavVideos.length === 0 ? (
                  <div className="py-12 text-center text-xs text-[var(--text-muted)] border border-dashed border-[var(--border-color)] rounded-xl bg-[var(--bg-card)]/40">
                    未找到匹配的云端收藏视频
                  </div>
                ) : (
                  <div className={`grid ${gridClass} gap-4`}>
                    {filteredCloudFavVideos.map((v) => (
                      <VideoCard key={v.bvid} video={v} />
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>
        ) : tab === "watchlater" ? (
          <div data-testid="watch-later-panel">
            <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
              <span
                data-testid="watch-later-count"
                className="text-xs text-[var(--text-muted)]"
              >
                {filteredWatchLaterItems.length === watchLaterItems.length
                  ? `共 ${watchLaterItems.length} 个稍后再看视频`
                  : `匹配 ${filteredWatchLaterItems.length} / ${watchLaterItems.length} 个视频`}
              </span>
              {watchLaterItems.length > 0 && (
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    data-testid="btn-watch-later-random"
                    disabled={filteredWatchLaterItems.length === 0}
                    onClick={handleRandomWatchLater}
                    className="px-3.5 py-1.5 rounded-full border border-[var(--border-color)] bg-[var(--bg-card)] hover:border-[var(--accent)] hover:text-[var(--accent)] text-xs font-medium flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed transition-colors bp-btn-press"
                  >
                    <Shuffle className="w-3.5 h-3.5" />
                    随机看一条
                  </button>
                  <button
                    type="button"
                    data-testid="btn-clear-watched"
                    disabled={clearingWatched}
                    onClick={() => void handleClearWatched()}
                    className="px-3.5 py-1.5 rounded-full border border-[var(--border-color)] bg-[var(--bg-card)] hover:border-[var(--accent)] hover:text-[var(--accent)] text-xs font-medium flex items-center gap-1.5 disabled:opacity-50 transition-colors"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    {clearingWatched ? "清除中..." : "清除已观看"}
                  </button>
                  <button
                    type="button"
                    data-testid="btn-clear-all-watch-later"
                    onClick={() => setConfirmClearAllOpen(true)}
                    className="px-3.5 py-1.5 rounded-full border border-[var(--border-color)] bg-[var(--bg-card)] hover:border-red-500 hover:text-red-500 text-xs font-medium flex items-center gap-1.5 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    清空列表
                  </button>
                  <button
                    type="button"
                    data-testid="btn-play-all-watch-later"
                    onClick={handlePlayAllWatchLater}
                    className="px-4 py-1.5 rounded-full bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-medium flex items-center gap-1.5 transition-colors bp-btn-press"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    全部播放（从首条开始）
                  </button>
                </div>
              )}
            </div>

            {watchLaterItems.length > 0 && (
              <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="inline-flex items-center p-0.5 rounded-full border border-[var(--border-color)] bg-[var(--bg-card)]">
                    <button
                      type="button"
                      data-testid="watch-later-filter-all"
                      onClick={() => setWatchLaterOnlyUnwatched(false)}
                      className={`px-3 py-1 rounded-full text-xs transition-colors ${
                        !watchLaterOnlyUnwatched
                          ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-medium"
                          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      全部
                    </button>
                    <button
                      type="button"
                      data-testid="watch-later-filter-unwatched"
                      onClick={() => setWatchLaterOnlyUnwatched(true)}
                      className={`px-3 py-1 rounded-full text-xs transition-colors ${
                        watchLaterOnlyUnwatched
                          ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-medium"
                          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      仅未看完
                    </button>
                  </div>

                  <div className="inline-flex items-center p-0.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] text-xs">
                    {(
                      [
                        { id: "default", label: "默认顺序" },
                        { id: "duration_asc", label: "时长↑" },
                        { id: "duration_desc", label: "时长↓" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`watch-later-sort-${opt.id}`}
                        onClick={() => setWatchLaterSortBy(opt.id)}
                        className={`px-2.5 py-1 rounded-md transition-colors ${
                          watchLaterSortBy === opt.id
                            ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                            : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)]">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  <input
                    data-testid="watch-later-search-input"
                    value={watchLaterKeyword}
                    onChange={(e) => setWatchLaterKeyword(e.target.value)}
                    placeholder="搜索标题 / UP 主..."
                    className="bg-transparent text-xs outline-none w-48"
                  />
                  {watchLaterKeyword && (
                    <button
                      type="button"
                      onClick={() => setWatchLaterKeyword("")}
                      aria-label="清空稍后再看搜索"
                      className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            )}

            {watchLaterItems.length === 0 ? (
              <div className="border border-dashed border-[var(--border-color)] rounded-xl bg-[var(--bg-card)]/40">
                <EmptyState
                  variant="generic"
                  title="暂无稍后再看视频"
                  description="在首页、动态或视频卡片上点击「稍后再看」即可把想看的内容加入待看清单。"
                />
              </div>
            ) : filteredWatchLaterItems.length === 0 ? (
              <div className="border border-dashed border-[var(--border-color)] rounded-xl bg-[var(--bg-card)]/40">
                <EmptyState
                  variant="search"
                  title="未找到匹配的稍后再看视频"
                  description="请尝试调整搜索关键词或切换「全部 / 仅未看完」筛选条件。"
                  action={
                    <button
                      type="button"
                      onClick={() => {
                        setWatchLaterKeyword("");
                        setWatchLaterOnlyUnwatched(false);
                        setWatchLaterSortBy("default");
                      }}
                      className="px-4 py-1.5 rounded-full bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-medium bp-btn-press transition-colors"
                    >
                      重置筛选
                    </button>
                  }
                />
              </div>
            ) : (
              <div
                data-testid="watch-later-grid"
                className={`grid ${gridClass} gap-x-4 gap-y-6`}
              >
                {filteredWatchLaterItems.map((item) => (
                  <VideoCard
                    key={item.bvid}
                    video={item}
                    scene="watchLater"
                    onRemoveWatchLater={(v) => void handleRemoveWatchLater(v)}
                    onOpenVideo={(v) =>
                      push({
                        page: "video",
                        bvid: v.bvid,
                        cid: v.cid,
                        title: v.title,
                        fromWatchLater: true,
                      })
                    }
                  />
                ))}
              </div>
            )}

            {confirmClearAllOpen && (
              <div
                data-testid="clear-all-watch-later-modal"
                className="fixed inset-0 z-[90] bg-black/55 backdrop-blur-sm flex items-center justify-center p-4"
                onClick={() => !clearingAll && setConfirmClearAllOpen(false)}
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-sm rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-2xl p-5 space-y-4 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-red-500" />
                      <span>确认清空稍后再看列表？</span>
                    </h3>
                    <button
                      type="button"
                      disabled={clearingAll}
                      onClick={() => setConfirmClearAllOpen(false)}
                      className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <p className="text-[var(--text-secondary)] leading-relaxed">
                    将清空云端「稍后再看」中的全部 {watchLaterItems.length} 个视频，此操作不可撤销。
                  </p>
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      disabled={clearingAll}
                      onClick={() => setConfirmClearAllOpen(false)}
                      className="px-4 py-1.5 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-hover)]"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      data-testid="confirm-clear-all-watch-later"
                      disabled={clearingAll}
                      onClick={() => void handleClearAll()}
                      className="px-4 py-1.5 rounded-lg bg-red-500 hover:bg-red-600 text-white font-medium disabled:opacity-50"
                    >
                      {clearingAll ? "清空中..." : "确认清空"}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : tab === "message" ? (
          <div>
            <div className="flex items-center gap-2 mb-4">
              {[
                { id: "reply", label: "回复我的" },
                { id: "at", label: "@我的" },
                { id: "like", label: "收到的赞" },
                { id: "system", label: "系统通知" },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMsgKind(m.id as any)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs ${
                    msgKind === m.id
                      ? "bg-[#00AEEC]/15 text-[#00AEEC] font-medium"
                      : "border border-[var(--border-color)] text-[var(--text-secondary)]"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <div className="space-y-3">
              {msgItems.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--text-muted)]">暂无此类消息</div>
              ) : (
                msgItems.map((m, idx) => (
                  <div
                    key={m.id || idx}
                    className="p-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] flex items-start gap-3"
                  >
                    {m.user?.avatar && (
                      <BiliImage
                        src={m.user.avatar}
                        proxyInfo={proxyInfo}
                        fallbackType="avatar"
                        alt={m.user.nickname || "用户"}
                        className="w-9 h-9 rounded-full object-cover shrink-0"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium">{m.user?.nickname || m.title || "系统通知"}</div>
                      <div className="text-xs text-[var(--text-secondary)] mt-1 break-words">
                        {m.item?.source_content || m.item?.title || m.content || "互动通知"}
                      </div>
                      {(m.reply_time || m.time_at) && (
                        <div className="text-[11px] text-[var(--text-muted)] mt-1">
                          {formatRelativeTime(m.reply_time || m.time_at)}
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : tab === "notes" ? (
          <div data-testid="mine-notes-panel" className="space-y-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="text-xs text-[var(--text-secondary)]">
                共 {groupedVideoNotes.length} 个视频 · {filteredVideoNotes.length} 条笔记/时间书签（纯本地保存）
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)]">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  <input
                    data-testid="mine-notes-search-input"
                    value={notesKeyword}
                    onChange={(e) => setNotesKeyword(e.target.value)}
                    placeholder="搜索笔记内容 / 视频标题 / UP 主..."
                    className="bg-transparent text-xs outline-none w-52"
                  />
                  {notesKeyword && (
                    <button
                      type="button"
                      onClick={() => setNotesKeyword("")}
                      aria-label="清空搜索"
                      className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  data-testid="btn-export-all-notes-md"
                  disabled={allVideoNotes.length === 0}
                  onClick={() => {
                    const md = formatAllVideoNotesMarkdown(allVideoNotes);
                    triggerTextFileDownload(
                      `BiliPure_全部视频笔记_${new Date().toISOString().slice(0, 10)}.md`,
                      md,
                      "text/markdown;charset=utf-8"
                    );
                    showToast("已导出全部视频笔记 Markdown", "success");
                  }}
                  className="px-3 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50 disabled:cursor-not-allowed text-xs flex items-center gap-1.5 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>导出全部 .md</span>
                </button>
              </div>
            </div>

            {groupedVideoNotes.length === 0 ? (
              <div className="py-16 text-center text-xs text-[var(--text-muted)]">
                {allVideoNotes.length === 0
                  ? "暂无视频笔记或时间书签，播放视频时按 B 或打开右侧栏「笔记书签」即可记录"
                  : "未匹配到符合关键词的笔记"}
              </div>
            ) : (
              <div className="space-y-4">
                {groupedVideoNotes.map((group) => (
                  <div
                    key={group.bvid}
                    data-testid={`mine-note-group-${group.bvid}`}
                    className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] overflow-hidden"
                  >
                    <div className="p-3 border-b border-[var(--divider-color)] flex items-center justify-between gap-3 flex-wrap bg-[var(--bg-elevated)]">
                      <button
                        type="button"
                        onClick={() =>
                          push({
                            page: "video",
                            bvid: group.bvid,
                            title: group.videoTitle,
                          })
                        }
                        className="flex items-center gap-3 min-w-0 flex-1 text-left group/head"
                      >
                        <div className="w-24 h-14 rounded-md overflow-hidden bg-[var(--bg-elevated)] shrink-0">
                          <BiliImage
                            src={group.pic}
                            proxyInfo={proxyInfo}
                            fallbackType="cover"
                            alt={group.videoTitle}
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold text-[var(--text-primary)] group-hover/head:text-[var(--accent)] truncate">
                            {group.videoTitle}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] mt-0.5 flex items-center gap-2">
                            <span>{group.ownerName}</span>
                            <span>·</span>
                            <span>{group.bvid}</span>
                            <span>·</span>
                            <span className="tabular-nums">{group.notes.length} 条</span>
                          </div>
                        </div>
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0 text-xs">
                        <button
                          type="button"
                          onClick={async () => {
                            const md = formatVideoNotesMarkdown(
                              {
                                bvid: group.bvid,
                                title: group.videoTitle,
                                ownerName: group.ownerName,
                              },
                              group.notes
                            );
                            try {
                              await navigator.clipboard.writeText(md);
                              showToast("已复制该视频 Markdown 笔记", "success");
                            } catch {
                              showToast("复制失败，请检查剪贴板权限", "error");
                            }
                          }}
                          className="px-2.5 py-1 rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] hover:border-[var(--accent)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>复制 MD</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const md = formatVideoNotesMarkdown(
                              {
                                bvid: group.bvid,
                                title: group.videoTitle,
                                ownerName: group.ownerName,
                              },
                              group.notes
                            );
                            const name = sanitizeExportFilename(`${group.videoTitle}_${group.bvid}_notes`);
                            triggerTextFileDownload(
                              `${name}.md`,
                              md,
                              "text/markdown;charset=utf-8"
                            );
                            showToast("已导出该视频 .md 笔记", "success");
                          }}
                          className="px-2.5 py-1 rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] hover:border-[var(--accent)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>导出 .md</span>
                        </button>
                      </div>
                    </div>

                    <div className="p-2.5 space-y-1.5">
                      {group.notes.map((note) => (
                        <div
                          key={note.id}
                          className="group/row px-2.5 py-2 rounded-lg hover:bg-[var(--bg-elevated)] flex items-start justify-between gap-3 text-xs transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              push({
                                page: "video",
                                bvid: note.bvid,
                                cid: note.cid > 0 ? note.cid : undefined,
                                pageNumber: note.page >= 1 ? note.page : 1,
                                initialTime: note.timeSec,
                                title: note.videoTitle || group.videoTitle,
                              })
                            }
                            className="flex-1 min-w-0 flex items-start gap-2.5 text-left"
                          >
                            <span className="px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] font-mono text-[11px] font-semibold tabular-nums shrink-0 mt-0.5">
                              {formatTxtTimestamp(note.timeSec)}
                            </span>
                            <span className="flex-1 leading-relaxed break-words text-[var(--text-primary)]">
                              {note.page > 1 && (
                                <span className="text-[11px] text-[var(--text-muted)] mr-1.5">
                                  P{note.page}
                                </span>
                              )}
                              {note.content || (
                                <span className="text-[var(--text-muted)] italic">时间书签</span>
                              )}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              deleteVideoNote(note.id);
                              showToast("已删除该条笔记", "success");
                            }}
                            title="删除笔记"
                            className="p-1 rounded text-[var(--text-muted)] hover:text-red-500 opacity-60 group-hover/row:opacity-100 shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
};
