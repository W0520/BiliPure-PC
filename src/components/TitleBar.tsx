import React, { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Copy,
  Flame,
  GripVertical,
  Home,
  Keyboard,
  Minus,
  Moon,
  Plus,
  RotateCcw,
  RotateCw,
  Search,
  SlidersHorizontal,
  Square,
  Sun,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { apiGetHotSearch, apiGetSearchSuggest, apiResolveB23ShortUrl, isTauriEnv } from "../services/api";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import { useNavStore } from "../store/navStore";
import { useTabStore } from "../store/tabStore";
import type { HomeSectionPage, HotSearchItem } from "../types/bilibili";
import { extractB23ShortUrl, parseBiliVideoInput } from "../utils/format";
import {
  ALL_TOP_NAV_CHANNELS,
  TOP_NAV_META,
  moveOrderItem,
  reorderByDrop,
} from "../utils/uiPreferences";

export const TitleBar: React.FC = () => {
  const { current, canGoBack, canGoForward, back, forward, refresh, push, navigateHomeSection } =
    useNavStore();
  const {
    tabs,
    closedTabs,
    activeTabId,
    switchTab,
    closeTab,
    openNewTab,
    refreshTab,
    reopenClosedTab,
    closeOtherTabs,
    closeTabsToRight,
    duplicateTab,
  } = useTabStore();
  const {
    data: localData,
    updateSettings,
    updateUiPreferences,
    addSearchHistory,
    removeSearchHistory,
    clearSearchHistory,
  } = useLocalStore();
  const { showToast, searchDraft, searchDraftNonce, clearSearchDraft, setCommandPaletteOpen } =
    useAppStore();

  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const [hotList, setHotList] = useState<HotSearchItem[]>([]);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [isMaximized, setIsMaximized] = useState(false);
  const [navCustomizeOpen, setNavCustomizeOpen] = useState(false);
  const [dragChannel, setDragChannel] = useState<HomeSectionPage | null>(null);
  const [tabMenu, setTabMenu] = useState<{ tabId: string; x: number; y: number } | null>(null);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const navCustomizeRef = useRef<HTMLDivElement>(null);
  const tabMenuRef = useRef<HTMLDivElement>(null);
  const togglingMaxRef = useRef(false);

  const theme = localData.settings.theme;
  const mockMode = localData.settings.mockMode;
  const focusMode = Boolean(localData.settings.focusMode);
  const uiPrefs = localData.uiPreferences;
  const visibleTopNav = uiPrefs.topNavOrder.filter((id) => !uiPrefs.topNavHidden.includes(id));

  useEffect(() => {
    if (focusMode || !focused || hotList.length > 0) return;
    apiGetHotSearch(mockMode)
      .then(setHotList)
      .catch(() => {});
  }, [focusMode, focused, hotList.length, mockMode]);

  useEffect(() => {
    if (!focused || !query.trim()) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(() => {
      apiGetSearchSuggest(query, mockMode)
        .then(setSuggestions)
        .catch(() => {});
    }, 180);
    return () => clearTimeout(timer);
  }, [query, focused, mockMode]);

  useEffect(() => {
    if (!isTauriEnv()) return;
    const win = getCurrentWindow();
    let mounted = true;
    void win
      .isMaximized()
      .then((maxed) => {
        if (mounted) setIsMaximized(maxed);
      })
      .catch(() => {});
    const unlistenPromise = win.onResized(async () => {
      try {
        const maxed = await win.isMaximized();
        if (mounted) setIsMaximized(maxed);
      } catch {
        // ignore
      }
    });
    return () => {
      mounted = false;
      void unlistenPromise.then((fn) => fn()).catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (searchDraftNonce === 0) return;
    const draft = searchDraft;
    clearSearchDraft();
    setQuery(draft);
    setFocused(true);
    requestAnimationFrame(() => {
      const el = searchInputRef.current;
      if (el) {
        el.focus();
        const len = draft.length;
        el.setSelectionRange(len, len);
      }
    });
  }, [searchDraftNonce, searchDraft, clearSearchDraft]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setFocused(false);
      }
      if (navCustomizeRef.current && !navCustomizeRef.current.contains(e.target as Node)) {
        setNavCustomizeOpen(false);
      }
      if (tabMenuRef.current && !tabMenuRef.current.contains(e.target as Node)) {
        setTabMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setNavCustomizeOpen(false);
        setTabMenu(null);
      }
    };
    const closeTabMenu = () => setTabMenu(null);
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", closeTabMenu);
    window.addEventListener("scroll", closeTabMenu, true);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", closeTabMenu);
      window.removeEventListener("scroll", closeTabMenu, true);
    };
  }, []);

  const submitSearch = async (rawTerm: string) => {
    const trimmed = rawTerm.trim();
    if (!trimmed) return;
    clearSearchDraft();
    setFocused(false);
    searchInputRef.current?.blur();

    const parsed = parseBiliVideoInput(trimmed);
    if (parsed) {
      addSearchHistory(trimmed);
      if (parsed.liveRoomId) {
        push({
          page: "live-room",
          liveRoomId: parsed.liveRoomId,
          title: `直播间 ${parsed.liveRoomId}`,
        });
      } else if (parsed.epId || parsed.seasonId) {
        push({ page: "bangumi", seasonId: parsed.seasonId, epId: parsed.epId });
      } else {
        const id = parsed.bvid || `av${parsed.aid}`;
        push({ page: "video", bvid: id });
      }
      return;
    }

    const shortUrl = extractB23ShortUrl(trimmed);
    if (shortUrl) {
      addSearchHistory(trimmed);
      showToast("正在安全解析 b23.tv 短链...", "info");
      try {
        const resolved = await apiResolveB23ShortUrl(shortUrl, mockMode);
        const resolvedParsed = parseBiliVideoInput(resolved);
        if (resolvedParsed) {
          if (resolvedParsed.liveRoomId) {
            push({
              page: "live-room",
              liveRoomId: resolvedParsed.liveRoomId,
              title: `直播间 ${resolvedParsed.liveRoomId}`,
            });
          } else if (resolvedParsed.epId || resolvedParsed.seasonId) {
            push({ page: "bangumi", seasonId: resolvedParsed.seasonId, epId: resolvedParsed.epId });
          } else {
            push({ page: "video", bvid: resolvedParsed.bvid || `av${resolvedParsed.aid}` });
          }
          return;
        }
        showToast("短链已解析，但未识别到有效视频/番剧编号", "error");
      } catch (e: any) {
        showToast(`解析 b23.tv 短链失败：${String(e?.message || e)}`, "error");
      }
      return;
    }

    addSearchHistory(trimmed);
    push({ page: "search", keyword: trimmed });
  };

  const handleMinimize = async () => {
    if (!isTauriEnv()) return;
    try {
      await getCurrentWindow().minimize();
    } catch {
      // ignore
    }
  };

  const handleToggleMaximize = async () => {
    if (!isTauriEnv() || togglingMaxRef.current) return;
    togglingMaxRef.current = true;
    try {
      const win = getCurrentWindow();
      const maxed = await win.isMaximized();
      if (maxed) {
        await win.unmaximize();
      } else {
        await win.maximize();
      }
      setIsMaximized(!maxed);
    } catch {
      // ignore
    } finally {
      setTimeout(() => {
        togglingMaxRef.current = false;
      }, 250);
    }
  };

  const handleClose = async () => {
    if (!isTauriEnv()) {
      showToast("浏览器预览模式无法关闭桌面窗口", "info");
      return;
    }
    try {
      await getCurrentWindow().close();
    } catch {
      // ignore
    }
  };

  return (
    <div className="shrink-0 bg-[var(--bg-surface)] border-b border-[var(--border-color)] select-none z-40">
      {/* 顶部主栏（54px）：原生 data-tauri-drag-region 已处理拖拽与双击最大化，不再叠加 React onDoubleClick */}
      <header
        data-tauri-drag-region
        className="h-[54px] px-3 flex items-center justify-between"
      >
        {/* 左侧：Logo + 浏览器式后退/前进/刷新按钮 + 一级板块入口 */}
        <div className="flex items-center gap-2.5 shrink-0" data-tauri-drag-region>
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={() => navigateHomeSection(uiPrefs.defaultHomeChannel || visibleTopNav[0] || "home")}
            className="no-drag flex items-center gap-2 pl-1 pr-2 py-1 rounded-lg hover:bg-[var(--bg-hover)] transition-colors bp-btn-press"
            title="回到首页"
          >
            <span className="w-7 h-7 rounded-lg flex items-center justify-center overflow-hidden shrink-0">
              <svg viewBox="0 0 32 32" className="w-7 h-7" fill="none" aria-hidden="true">
                <defs>
                  <linearGradient id="bp-brand-bg" x1="3" y1="4" x2="29" y2="28" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#FB7299" />
                    <stop offset="100%" stopColor="#FF85A8" />
                  </linearGradient>
                  <linearGradient id="bp-brand-play" x1="12" y1="11" x2="20" y2="21" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#FB7299" />
                    <stop offset="100%" stopColor="#F43F5E" />
                  </linearGradient>
                </defs>
                {/* 极简微鼓圆屏外框（无天线、无小脚、无表情） */}
                <path
                  d="M16 4.6C23.5 4.6 28.4 5.2 29.4 10.6C29.8 12.8 29.8 19.2 29.4 21.4C28.4 26.8 23.5 27.4 16 27.4C8.5 27.4 3.6 26.8 2.6 21.4C2.2 19.2 2.2 12.8 2.6 10.6C3.6 5.2 8.5 4.6 16 4.6Z"
                  fill="url(#bp-brand-bg)"
                />
                {/* 微透纯白圆角内屏 */}
                <path
                  d="M16 7.4C21.8 7.4 25.6 7.9 26.3 11.9C26.6 13.7 26.6 18.3 26.3 20.1C25.6 24.1 21.8 24.6 16 24.6C10.2 24.6 6.4 24.1 5.7 20.1C5.4 18.3 5.4 13.7 5.7 11.9C6.4 7.9 10.2 7.4 16 7.4Z"
                  fill="#FFFFFF"
                  fillOpacity="0.96"
                />
                {/* 居中圆角播放三角 */}
                <path
                  d="M13.6 11.9C13.05 11.58 12.4 11.97 12.4 12.6V19.4C12.4 20.03 13.05 20.42 13.6 20.1L19.65 16.7C20.2 16.38 20.2 15.62 19.65 15.3L13.6 11.9Z"
                  fill="url(#bp-brand-play)"
                />
              </svg>
            </span>
            <span className="font-bold text-[15px] tracking-tight text-[var(--text-primary)]">
              BiliPure
            </span>
          </button>

          <div className="no-drag flex items-center gap-0.5">
            <button
              type="button"
              disabled={!canGoBack()}
              onMouseDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={back}
              aria-label="后退"
              title="后退"
              className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-35 disabled:pointer-events-none transition-colors bp-btn-press"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={!canGoForward()}
              onMouseDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={forward}
              aria-label="前进"
              title="前进"
              className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-35 disabled:pointer-events-none transition-colors bp-btn-press"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={refresh}
              aria-label="刷新"
              title="刷新当前页"
              className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition-colors bp-btn-press"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>
          </div>

          {!focusMode && (
          <nav
            aria-label="顶栏一级板块"
            className="no-drag flex items-center gap-1 ml-1 pl-2 border-l border-[var(--divider-color)]"
          >
            {visibleTopNav.map((secId) => {
              const sec = TOP_NAV_META[secId];
              const active = current().page === secId;
              return (
                <button
                  key={secId}
                  type="button"
                  data-testid={`top-nav-${secId}`}
                  onMouseDown={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onClick={() => navigateHomeSection(secId)}
                  className={`relative px-2.5 py-1.5 text-[13px] rounded-md transition-colors bp-btn-press ${
                    active
                      ? "text-[var(--accent)] font-semibold"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <span>{sec.label}</span>
                  <span
                    aria-hidden="true"
                    className={`absolute left-2.5 right-2.5 bottom-0 h-[2px] rounded-full bg-[var(--accent)] transition-all duration-200 origin-center ${
                      active ? "opacity-100 scale-x-100" : "opacity-0 scale-x-0"
                    }`}
                  />
                </button>
              );
            })}

            {/* 顶栏频道栏微型个性化按钮 */}
            <div ref={navCustomizeRef} className="relative ml-0.5">
              <button
                type="button"
                data-testid="top-nav-customize-btn"
                onMouseDown={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                onClick={() => setNavCustomizeOpen((v) => !v)}
                title="自定义顶部频道顺序、显示与默认页"
                aria-label="自定义顶部频道"
                className={`w-6 h-6 rounded-md border flex items-center justify-center transition-colors bp-btn-press ${
                  navCustomizeOpen
                    ? "border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-soft)]"
                    : "border-transparent hover:border-[var(--border-color)] text-[var(--text-muted)]/75 hover:text-[var(--accent)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>

              {navCustomizeOpen && (
                <div
                  data-testid="top-nav-customizer"
                  onMouseDown={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  className="absolute left-0 top-full mt-2 w-72 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-2xl p-3 z-50 text-xs bp-popover-enter"
                >
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-[var(--divider-color)]">
                    <span className="font-semibold text-[var(--text-primary)]">顶部频道定制</span>
                    <button
                      type="button"
                      onClick={() =>
                        updateUiPreferences({
                          topNavOrder: [...ALL_TOP_NAV_CHANNELS],
                          topNavHidden: [],
                          defaultHomeChannel: "home",
                        })
                      }
                      className="text-[11px] text-[var(--text-muted)] hover:text-[var(--accent)] flex items-center gap-1"
                    >
                      <RotateCcw className="w-3 h-3" />
                      恢复默认
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    {uiPrefs.topNavOrder.map((chId, idx) => {
                      const isHidden = uiPrefs.topNavHidden.includes(chId);
                      const isDefault = uiPrefs.defaultHomeChannel === chId;
                      const isLastVisible = !isHidden && visibleTopNav.length <= 1;
                      return (
                        <div
                          key={chId}
                          draggable
                          onDragStart={() => setDragChannel(chId)}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={() => {
                            if (dragChannel && dragChannel !== chId) {
                              updateUiPreferences({
                                topNavOrder: reorderByDrop(uiPrefs.topNavOrder, dragChannel, chId),
                              });
                            }
                            setDragChannel(null);
                          }}
                          onDragEnd={() => setDragChannel(null)}
                          className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg border transition-colors ${
                            dragChannel === chId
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
                              title={isLastVisible ? "至少保留 1 个可见频道" : "显示/隐藏频道"}
                              onChange={(e) => {
                                const show = e.target.checked;
                                if (!show && isLastVisible) return;
                                const nextHidden = show
                                  ? uiPrefs.topNavHidden.filter((x) => x !== chId)
                                  : [...uiPrefs.topNavHidden, chId];
                                updateUiPreferences({ topNavHidden: nextHidden });
                              }}
                              className="accent-[var(--accent)] cursor-pointer"
                            />
                            <span className={isHidden ? "text-[var(--text-muted)] line-through" : "font-medium"}>
                              {TOP_NAV_META[chId].label}
                            </span>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                const nextHidden = uiPrefs.topNavHidden.filter((x) => x !== chId);
                                updateUiPreferences({
                                  topNavHidden: nextHidden,
                                  defaultHomeChannel: chId,
                                });
                              }}
                              title="设为启动及新标签默认页"
                              className={`px-1.5 py-0.5 rounded text-[10px] flex items-center gap-0.5 transition-colors ${
                                isDefault
                                  ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-semibold"
                                  : "bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--accent)]"
                              }`}
                            >
                              <Home className="w-2.5 h-2.5" />
                              {isDefault ? "默认" : "设默认"}
                            </button>
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() =>
                                updateUiPreferences({
                                  topNavOrder: moveOrderItem(uiPrefs.topNavOrder, chId, -1),
                                })
                              }
                              title="左移 / 靠前"
                              className="p-1 rounded hover:bg-[var(--bg-hover)] disabled:opacity-30"
                            >
                              <ArrowLeft className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === uiPrefs.topNavOrder.length - 1}
                              onClick={() =>
                                updateUiPreferences({
                                  topNavOrder: moveOrderItem(uiPrefs.topNavOrder, chId, 1),
                                })
                              }
                              title="右移 / 靠后"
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
          </nav>
          )}
        </div>

        {/* 中间：居中圆角搜索框（含联想词、本地历史与纯净热搜下拉） */}
        <div ref={searchBoxRef} className="no-drag relative flex-1 max-w-[460px] mx-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitSearch(query);
            }}
            className={`h-[34px] flex items-center rounded-full px-3.5 border transition-colors ${
              focused
                ? "bg-[var(--bg-surface)] border-[var(--accent)] ring-2 ring-[rgba(var(--accent-rgb),0.2)]"
                : "bg-[var(--bg-input)] border-transparent hover:border-[var(--border-color)]"
            }`}
          >
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onFocus={() => setFocused(true)}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索视频/UP主，或粘贴 BV / AV / 番剧链接直达"
              aria-label="搜索框"
              className="w-full bg-transparent text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setSuggestions([]);
                  clearSearchDraft();
                }}
                className="p-0.5 mr-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                aria-label="清除输入"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="submit"
              aria-label="搜索"
              className="p-1 text-[var(--text-secondary)] hover:text-[var(--accent)] transition-colors"
            >
              <Search className="w-4 h-4" />
            </button>
            <button
              type="button"
              data-testid="btn-open-command-palette"
              onClick={() => setCommandPaletteOpen(true)}
              title="打开全局命令面板 (Ctrl+K)"
              className="ml-1 px-1.5 py-0.5 rounded border border-[var(--border-color)] bg-[var(--bg-surface)]/80 hover:border-[var(--accent)] hover:text-[var(--accent)] text-[10px] font-medium text-[var(--text-muted)] shrink-0 transition-colors"
            >
              Ctrl+K
            </button>
          </form>

          {focused && (
            <div className="absolute left-0 right-0 top-[42px] rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-2xl p-4 z-50">
              {suggestions.length > 0 && (
                <div className="mb-3 pb-2 border-b border-[var(--border-color)] space-y-1">
                  <div className="text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                    搜索建议
                  </div>
                  {suggestions.slice(0, 6).map((sg) => (
                    <button
                      key={sg}
                      type="button"
                      onClick={() => {
                        setQuery(sg);
                        submitSearch(sg);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-md text-left text-xs hover:bg-[var(--bg-elevated)] flex items-center gap-2"
                    >
                      <Search className="w-3 h-3 text-[var(--text-muted)]" />
                      <span className="truncate">{sg}</span>
                    </button>
                  ))}
                </div>
              )}

              {localData.searchHistory.length > 0 && (
                <div className="mb-3.5">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-semibold text-[var(--text-secondary)]">
                      搜索历史
                    </span>
                    <button
                      type="button"
                      onClick={clearSearchHistory}
                      className="flex items-center gap-1 text-xs text-[var(--text-muted)] hover:text-[var(--accent)]"
                    >
                      <Trash2 className="w-3 h-3" />
                      清空
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {localData.searchHistory.map((item) => (
                      <span
                        key={item}
                        className="group inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-xs text-[var(--text-primary)] cursor-pointer"
                      >
                        <span
                          onClick={() => {
                            setQuery(item);
                            submitSearch(item);
                          }}
                        >
                          {item}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeSearchHistory(item);
                          }}
                          aria-label={`删除历史 ${item}`}
                          className="opacity-60 group-hover:opacity-100 hover:text-[var(--accent)]"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {!focusMode && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="flex items-center gap-1 text-xs font-semibold text-[var(--text-secondary)]">
                    <Flame className="w-3.5 h-3.5 text-[var(--accent)]" />
                    纯净热搜榜
                  </span>
                  <span className="text-[11px] text-[#00AEEC]">已过滤商业推广词</span>
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                  {hotList.slice(0, 10).map((item, idx) => (
                    <button
                      key={item.keyword}
                      type="button"
                      onClick={() => {
                        setQuery(item.keyword);
                        submitSearch(item.keyword);
                      }}
                      className="flex items-center gap-2 px-2 py-1.5 rounded-md text-left hover:bg-[var(--bg-elevated)] transition-colors"
                    >
                      <span
                        className={`w-4 text-xs font-bold ${
                          idx < 3 ? "text-[var(--accent)]" : "text-[var(--text-muted)]"
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <span className="text-xs text-[var(--text-primary)] truncate">
                        {item.show_name}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
              )}
            </div>
          )}
        </div>

        {/* 右侧：快捷键作用域切换 + 专注模式开关 + 主题切换 + 原生窗口控制按钮 */}
        <div className="no-drag flex items-center gap-1 min-w-[260px] justify-end">
          <button
            type="button"
            data-testid="btn-toggle-shortcut-scope"
            onClick={() => {
              const nextScope =
                uiPrefs.playerShortcutScope === "desktop-global" ? "player-only" : "desktop-global";
              updateUiPreferences({ playerShortcutScope: nextScope });
              showToast(
                nextScope === "desktop-global"
                  ? "已切换为桌面全局热键（切到桌面也能控播，打字时可点此切回）"
                  : "已切换为仅当前播放页热键",
                nextScope === "desktop-global" ? "success" : "info"
              );
            }}
            title={
              uiPrefs.playerShortcutScope === "desktop-global"
                ? "当前：桌面全局可识别播放快捷键（点击切回仅当前播放页）"
                : "当前：仅当前播放页识别快捷键（点击切换为桌面全局可识别）"
            }
            className={`h-7 px-2 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors border shrink-0 ${
              uiPrefs.playerShortcutScope === "desktop-global"
                ? "bg-[var(--accent-soft)] border-[var(--accent)]/40 text-[var(--accent)]"
                : "border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--accent)]"
            }`}
          >
            <Keyboard className="w-3.5 h-3.5" />
            <span>
              {uiPrefs.playerShortcutScope === "desktop-global" ? "桌面全局" : "页内热键"}
            </span>
          </button>

          <button
            type="button"
            data-testid="toggle-focus-mode"
            onClick={() => {
              const next = !focusMode;
              updateSettings({ focusMode: next });
              showToast(
                next ? "已开启专注学习模式 (Alt+F)" : "已退出专注学习模式",
                next ? "success" : "info"
              );
            }}
            title={focusMode ? "退出专注学习模式 (Alt+F)" : "开启专注学习模式：隐藏推荐流、热搜与评论区 (Alt+F)"}
            className={`h-7 px-2.5 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors mr-1 border ${
              focusMode
                ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300"
                : "border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-emerald-600"
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>专注</span>
          </button>

          <button
            type="button"
            onClick={() =>
              updateSettings({ theme: theme === "light" ? "dark" : "light" })
            }
            aria-label="切换主题"
            title={theme === "light" ? "切换到官方暗夜深色模式" : "切换到官方经典浅色模式"}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--accent)] transition-colors mr-1 bp-btn-press"
          >
            {theme === "light" ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={handleMinimize}
            aria-label="最小化"
            title="最小化"
            className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            <Minus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={handleToggleMaximize}
            aria-label="最大化"
            title={isMaximized ? "还原" : "最大化"}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            {isMaximized ? <Copy className="w-3.5 h-3.5" /> : <Square className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={handleClose}
            aria-label="关闭"
            title="关闭"
            className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:bg-[#E81123] hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* 桌面端多标签页条 */}
      <div
        data-testid="tab-strip"
        onScroll={() => setTabMenu(null)}
        className="h-[32px] px-2 bg-[var(--bg-rail)] border-t border-[var(--divider-color)] flex items-center gap-1 overflow-x-auto"
      >
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          const curr = tab.history[tab.index] || { page: "home", title: "推荐首页" };
          return (
            <div
              key={tab.id}
              onClick={() => switchTab(tab.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const menuW = 216;
                const menuH = 196;
                const clampedX = Math.max(8, Math.min(e.clientX, window.innerWidth - menuW));
                const clampedY = Math.max(8, Math.min(e.clientY, window.innerHeight - menuH));
                setTabMenu({ tabId: tab.id, x: clampedX, y: clampedY });
              }}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  closeTab(tab.id);
                }
              }}
              className={`relative group h-[25px] max-w-[190px] min-w-[96px] px-2.5 rounded-md flex items-center justify-between gap-2 text-[11px] cursor-pointer transition-colors ${
                active
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold shadow-xs border border-[var(--border-color)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              <span className="truncate">{curr.title || "新标签页"}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(tab.id);
                }}
                aria-label="关闭标签"
                className="opacity-50 group-hover:opacity-100 hover:text-[var(--accent)] shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
              {active && (
                <span
                  aria-hidden="true"
                  data-testid="active-tab-indicator"
                  className="absolute left-2 right-2 bottom-0 h-[2px] rounded-full bg-[var(--accent)] pointer-events-none"
                />
              )}
            </div>
          );
        })}

        <button
          type="button"
          onClick={() => openNewTab(undefined, true)}
          title="新建标签页"
          aria-label="新建标签页"
          className="w-6 h-6 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--accent)] shrink-0 bp-btn-press"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>

        {closedTabs.length > 0 && (
          <button
            type="button"
            data-testid="btn-reopen-closed-tab"
            onClick={() => reopenClosedTab()}
            title="恢复关闭的标签页 (Ctrl+Shift+T)"
            aria-label="恢复关闭的标签页"
            className="w-6 h-6 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--accent)] shrink-0 bp-btn-press"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* 标签页右键菜单（全实心背景，点击外部/Esc/滚动自动关闭） */}
      {tabMenu && (() => {
        const idx = tabs.findIndex((t) => t.id === tabMenu.tabId);
        if (idx < 0) return null;
        const canCloseOthers = tabs.length > 1;
        const canCloseRight = idx < tabs.length - 1;
        const canReopen = closedTabs.length > 0;
        const itemClass =
          "w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:pointer-events-none transition-colors";
        return (
          <div
            ref={tabMenuRef}
            data-testid="tab-context-menu"
            style={{ left: tabMenu.x, top: tabMenu.y }}
            onContextMenu={(e) => e.preventDefault()}
            className="fixed z-[80] w-52 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-2xl py-1.5 text-xs select-none"
          >
            <button
              type="button"
              data-testid="tab-menu-refresh"
              onClick={() => {
                refreshTab(tabMenu.tabId);
                setTabMenu(null);
              }}
              className={itemClass}
            >
              <span>刷新当前标签</span>
            </button>
            <button
              type="button"
              data-testid="tab-menu-duplicate"
              onClick={() => {
                duplicateTab(tabMenu.tabId);
                setTabMenu(null);
              }}
              className={itemClass}
            >
              <span>复制标签页</span>
            </button>
            <div className="my-1 border-t border-[var(--divider-color)]" />
            <button
              type="button"
              data-testid="tab-menu-close-others"
              disabled={!canCloseOthers}
              onClick={() => {
                closeOtherTabs(tabMenu.tabId);
                setTabMenu(null);
              }}
              className={itemClass}
            >
              <span>关闭其他标签页</span>
            </button>
            <button
              type="button"
              data-testid="tab-menu-close-right"
              disabled={!canCloseRight}
              onClick={() => {
                closeTabsToRight(tabMenu.tabId);
                setTabMenu(null);
              }}
              className={itemClass}
            >
              <span>关闭右侧标签页</span>
            </button>
            <div className="my-1 border-t border-[var(--divider-color)]" />
            <button
              type="button"
              data-testid="tab-menu-reopen"
              disabled={!canReopen}
              onClick={() => {
                reopenClosedTab();
                setTabMenu(null);
              }}
              className={itemClass}
            >
              <span>重新打开刚关闭的标签页</span>
              <span className="text-[10px] text-[var(--text-muted)] shrink-0">Ctrl+Shift+T</span>
            </button>
          </div>
        );
      })()}
    </div>
  );
};
