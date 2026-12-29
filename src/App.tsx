import React, { useEffect } from "react";
import { Check, Loader2 } from "lucide-react";
import { LeftRail } from "./components/LeftRail";
import { CommandPalette } from "./components/CommandPalette";
import { QrLoginModal } from "./components/QrLoginModal";
import { ShortcutCheatsheetModal } from "./components/ShortcutCheatsheetModal";
import { TitleBar } from "./components/TitleBar";
import { useClipboardLinkDetector } from "./hooks/useClipboardLinkDetector";
import { useAppStore } from "./store/appStore";
import { useLocalStore } from "./store/localStore";
import { useNavStore } from "./store/navStore";
import { useTabStore } from "./store/tabStore";
import { apiCheckGithubUpdate, apiSyncDesktopPlayerHotkeys, isTauriEnv, shouldUseMockMode } from "./services/api";
import { matchShortcutHotkey, resolveCustomShortcutRoute } from "./utils/customShortcuts";
import { scheduleStartupUpdateCheck } from "./utils/startupUpdateCheck";
import { BangumiView } from "./views/BangumiView";
import { DownloadsView } from "./views/DownloadsView";
import { DynamicView } from "./views/DynamicView";
import { HomeView } from "./views/HomeView";
import { LiveLobbyView } from "./views/LiveLobbyView";
import { LiveRoomView } from "./views/LiveRoomView";
import { MineView } from "./views/MineView";
import { PgcChannelView } from "./views/PgcChannelView";
import { PopularView } from "./views/PopularView";
import { SearchView } from "./views/SearchView";
import { SettingsView } from "./views/SettingsView";
import { SpaceView } from "./views/SpaceView";
import { VideoView } from "./views/VideoView";

export const App: React.FC = () => {
  const { current, refreshKey, push, openInNewTab } = useNavStore();
  const { tabs, activeTabId, syncInitialHomeChannel } = useTabStore();
  const { load, data: localData, updateSettings } = useLocalStore();
  const { initApp, toasts, proxyReady, immersiveMode, floatingMiniTabId, user, setLoginModalOpen, showToast, toggleCommandPalette, toggleShortcutCheatsheet } =
    useAppStore();

  useClipboardLinkDetector({
    enabled: proxyReady && (localData.settings.clipboardLinkDetect ?? true),
    mockMode: localData.settings.mockMode,
  });

  useEffect(() => {
    void load().then(async (loaded) => {
      syncInitialHomeChannel(loaded.uiPreferences.defaultHomeChannel);
      await initApp(loaded.settings.mockMode);
      scheduleStartupUpdateCheck({
        isTauri: isTauriEnv(),
        isMock: shouldUseMockMode(loaded.settings.mockMode),
        autoCheckUpdate: loaded.settings.autoCheckUpdate,
        delayMs: 2000,
        checkUpdate: apiCheckGithubUpdate,
        onUpdateAvailable: (res) => {
          useAppStore.getState().setLatestUpdateResult(res);
          showToast(`发现新版本 v${res.latestVersion}`, "success", {
            label: "立即更新",
            onClick: () => push({ page: "settings", settingsSection: "update" }),
          });
        },
      });
    });
  }, []);

  // 同步播放器快捷键作用域（桌面全局 vs 仅当前播放页）至 Rust 原生热键线程
  useEffect(() => {
    if (!proxyReady) return;
    const enabled =
      Boolean(localData.settings.globalShortcutsEnabled) &&
      localData.uiPreferences?.playerShortcutScope === "desktop-global";
    const bindings = localData.uiPreferences?.playerKeyBindings || {};
    void apiSyncDesktopPlayerHotkeys(enabled, bindings).then((res) => {
      if (enabled && res.failedKeys && res.failedKeys.length > 0) {
        showToast(
          `部分桌面全局热键被系统或其他软件占用（${res.failedKeys.length} 项），可在设置中调整`,
          "info"
        );
      }
    });
  }, [
    proxyReady,
    localData.settings.globalShortcutsEnabled,
    localData.uiPreferences?.playerShortcutScope,
    localData.uiPreferences?.playerKeyBindings,
    showToast,
  ]);

  // 全局快捷键：Ctrl+K 命令面板 + Alt+F 专注学习模式 + 用户自定义个性化快捷方式热键
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const target = e.target as HTMLElement | null;

      if (
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === "k"
      ) {
        if (
          target &&
          (target.tagName === "TEXTAREA" || target.isContentEditable) &&
          !useAppStore.getState().commandPaletteOpen
        ) {
          return;
        }
        e.preventDefault();
        toggleCommandPalette();
        return;
      }

      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      // 浏览器级多标签页快捷键：Ctrl+W / Ctrl+Shift+T / Ctrl+Tab / Ctrl+Shift+Tab
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const lower = e.key.toLowerCase();
        if (!e.shiftKey && lower === "w") {
          e.preventDefault();
          const st = useTabStore.getState();
          st.closeTab(st.activeTabId);
          return;
        }
        if (e.shiftKey && lower === "t") {
          e.preventDefault();
          const reopened = useTabStore.getState().reopenClosedTab();
          if (reopened) {
            showToast("已恢复最近关闭的标签页", "info");
          }
          return;
        }
        if (e.key === "Tab") {
          e.preventDefault();
          useTabStore.getState().switchTabByOffset(e.shiftKey ? -1 : 1);
          return;
        }
      }

      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        const next = !useLocalStore.getState().data.settings.focusMode;
        updateSettings({ focusMode: next });
        showToast(
          next ? "已开启专注学习模式 (Alt+F)" : "已退出专注学习模式",
          next ? "success" : "info"
        );
        return;
      }

      // ? / Shift+/ 全局快捷键速查浮层（避开输入态、命令面板与快捷键录制态）
      if (
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !useAppStore.getState().shortcutRecordingActive &&
        !useAppStore.getState().commandPaletteOpen &&
        (e.key === "?" || e.key === "？" || (e.shiftKey && e.code === "Slash"))
      ) {
        e.preventDefault();
        toggleShortcutCheatsheet();
        return;
      }

      const shortcuts = useLocalStore.getState().data.uiPreferences?.customShortcuts || [];
      for (const sc of shortcuts) {
        if (!sc.enabled || !sc.hotkey) continue;
        if (!matchShortcutHotkey(e, sc.hotkey)) continue;
        e.preventDefault();
        const route = resolveCustomShortcutRoute(sc, useAppStore.getState().user.mid);
        if (!route) {
          if (sc.targetType === "route" && sc.targetValue === "my-space") {
            setLoginModalOpen(true);
            showToast("请先登录后再访问我的空间", "info");
          } else {
            showToast(`快捷方式「${sc.label}」目标无效`, "error");
          }
          return;
        }
        if (sc.openInNewTab) {
          openInNewTab(route, true);
        } else {
          push(route);
        }
        showToast(`已直达：${sc.label}`, "info");
        return;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [updateSettings, showToast, push, openInNewTab, setLoginModalOpen, user.mid, toggleCommandPalette, toggleShortcutCheatsheet]);

  const route = current();
  const isImmersive =
    immersiveMode === "system-fullscreen" ||
    immersiveMode === "web-fullscreen" ||
    immersiveMode === "mini-ontop";

  const activeIsPlayer =
    route.page === "video" || route.page === "bangumi" || route.page === "live-room";
  const playerTabs = tabs.filter((tab) => {
    const r = tab.history[tab.index];
    return (
      r && (r.page === "video" || r.page === "bangumi" || r.page === "live-room")
    );
  });

  const renderNonPlayerPage = () => {
    switch (route.page) {
      case "home":
        return <HomeView />;
      case "popular":
        return <PopularView />;
      case "anime":
        return <PgcChannelView mode="anime" />;
      case "cinema":
        return <PgcChannelView mode="cinema" />;
      case "live":
        return <LiveLobbyView />;
      case "dynamic":
        return <DynamicView />;
      case "mine":
        return <MineView initialTab={route.mineTab} />;
      case "downloads":
        return <DownloadsView />;
      case "search":
        return <SearchView keyword={route.keyword || ""} />;
      case "space":
        return <SpaceView mid={route.mid || 0} initialTab={route.spaceTab} />;
      case "settings":
        return <SettingsView initialSection={route.settingsSection} />;
      default:
        return <HomeView />;
    }
  };

  const routeCacheKey = `${activeTabId}-${route.page}-${route.mid || ""}-${route.keyword || ""}-${refreshKey}`;

  return (
    <div className="relative h-screen w-screen flex flex-col overflow-hidden bg-[var(--bg-window)] text-[var(--text-primary)]">
      <div className="bp-ambient-glow fixed inset-0 z-0 pointer-events-none" aria-hidden="true" />
      <div className="bp-noise-overlay fixed inset-0 z-0 pointer-events-none" aria-hidden="true" />
      {!isImmersive && <TitleBar />}
      <div className="relative z-10 flex-1 flex min-h-0 overflow-hidden">
        {!isImmersive && <LeftRail />}
        <main className="relative flex-1 min-w-0 min-h-0 overflow-hidden">
          {!proxyReady ? (
            <div className="h-full w-full flex flex-col items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
              <Loader2 className="w-6 h-6 animate-spin text-[var(--accent)]" />
              <span>正在初始化本地安全代理与配置...</span>
            </div>
          ) : (
            <>
              {/* 播放类标签 Keep-Alive 池：切换非播放标签不断流，切视频互斥，支持小窗跨标签悬浮 */}
              {playerTabs.map((tab) => {
                const r = tab.history[tab.index];
                const isActiveTab = tab.id === activeTabId;
                const hasFloatingMini = !isActiveTab && floatingMiniTabId === tab.id;
                const playerKey =
                  r.page === "video"
                    ? `${tab.id}-video-${r.bvid || ""}-${r.localTaskId || ""}`
                    : r.page === "live-room"
                    ? `${tab.id}-live-${r.liveRoomId || ""}`
                    : `${tab.id}-bangumi-${r.seasonId || ""}-${r.epId || ""}`;

                return (
                  <div
                    key={playerKey}
                    data-testid={`player-tab-host-${tab.id}`}
                    data-tab-active={String(isActiveTab)}
                    className={
                      isActiveTab
                        ? "absolute inset-0 z-10 w-full h-full bg-[var(--bg-window)]"
                        : "fixed inset-0 w-screen h-screen"
                    }
                    style={
                      isActiveTab
                        ? { visibility: "visible", pointerEvents: "auto" }
                        : {
                            visibility: "hidden",
                            pointerEvents: "none",
                            zIndex: hasFloatingMini ? 45 : -1,
                          }
                    }
                  >
                    {r.page === "video" ? (
                      <VideoView
                        bvid={r.bvid || ""}
                        initialPage={r.pageNumber}
                        initialTime={r.initialTime}
                        localTaskId={r.localTaskId}
                        localAudioOnly={r.localAudioOnly}
                        tabId={tab.id}
                        isTabActive={isActiveTab}
                        tabRefreshKey={tab.refreshKey}
                        fromWatchLater={r.fromWatchLater}
                        watchLaterQueueId={r.watchLaterQueueId}
                        playbackQueueId={r.playbackQueueId || r.watchLaterQueueId}
                      />
                    ) : r.page === "live-room" ? (
                      <LiveRoomView
                        roomId={r.liveRoomId || 0}
                        tabId={tab.id}
                        isTabActive={isActiveTab}
                        tabRefreshKey={tab.refreshKey}
                      />
                    ) : (
                      <BangumiView
                        seasonId={r.seasonId}
                        epId={r.epId}
                        tabId={tab.id}
                        isTabActive={isActiveTab}
                        tabRefreshKey={tab.refreshKey}
                      />
                    )}
                  </div>
                );
              })}

              {/* 非播放类活动标签页 */}
              {!activeIsPlayer && (
                <div key={routeCacheKey} className="h-full w-full relative z-10 bp-view-enter">
                  {renderNonPlayerPage()}
                </div>
              )}
            </>
          )}
        </main>
      </div>

      <CommandPalette />
      <ShortcutCheatsheetModal />
      <QrLoginModal />

      {/* 轻量 Toast 提示层 */}
      <div className="fixed top-16 right-5 z-[60] flex flex-col gap-2 pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`bp-toast-enter px-4 py-2 rounded-lg text-xs font-medium shadow-lg text-white backdrop-blur-sm flex items-center gap-2 pointer-events-auto ${
              t.type === "error"
                ? "bg-red-500/90 text-white"
                : t.type === "success"
                ? "bg-[rgba(var(--accent-rgb),0.95)] text-[var(--accent-foreground)]"
                : "bg-black/80 text-white"
            }`}
          >
            {t.type === "success" && <Check className="w-3.5 h-3.5 shrink-0" />}
            <span>{t.text}</span>
            {t.actionLabel && t.onAction && (
              <button
                type="button"
                onClick={t.onAction}
                className="px-2 py-0.5 rounded bg-white/20 hover:bg-white/30 text-white font-semibold underline-offset-2 shrink-0"
              >
                {t.actionLabel}
              </button>
            )}
          </div>
        ))}
      </div>

      {/* 隐藏调试标识（供验证） */}
      <span className="hidden" data-mock-mode={String(localData.settings.mockMode)} />
    </div>
  );
};

export default App;
