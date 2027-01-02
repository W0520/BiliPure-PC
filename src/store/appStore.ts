import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import {
  apiGetDownloadTasks,
  apiGetMessageUnread,
  apiGetNavUser,
  apiGetProxyInfoResult,
  apiGetWatchLater,
  apiLogout,
  isTauriEnv,
  registerAdBlockedReporter,
  type UpdateCheckResult,
} from "../services/api";
import type {
  DownloadTaskRecord,
  ProxyInfo,
  UserNavInfo,
  VideoCardItem,
  WatchLaterQueueEntry,
} from "../types/bilibili";
import type {
  PlaybackQueue,
  PlaybackQueueItem,
  PlaybackQueueMode,
  PlaybackQueueSource,
} from "../utils/playbackQueue";
import {
  redactDiagnosticText,
  type FrontendDiagnosticEvent,
  type FrontendPlaybackSnapshot,
} from "../utils/diagnostics";

export interface ToastMessage {
  id: number;
  text: string;
  type: "info" | "success" | "error";
  actionLabel?: string;
  onAction?: () => void;
}

export type ImmersiveMode = "none" | "web-fullscreen" | "system-fullscreen" | "mini-ontop";

interface AppState {
  user: UserNavInfo;
  proxyInfo: ProxyInfo | null;
  proxyReady: boolean;
  proxyInitError: string | null;
  webviewProxyReachable: boolean | null;
  webviewProxyProbeError: string | null;
  lastPlaybackSnapshot: FrontendPlaybackSnapshot | null;
  frontendPlaybackErrors: FrontendDiagnosticEvent[];
  imageFallbackExhaustedCount: number;
  imageProxyTimeoutCount: number;
  setLastPlaybackSnapshot: (snap: FrontendPlaybackSnapshot | null) => void;
  recordFrontendPlaybackError: (scope: string, message: string) => void;
  incrementImageFallbackExhausted: () => void;
  incrementImageProxyTimeout: () => void;
  loginModalOpen: boolean;
  adBlockedTotal: number;
  immersiveMode: ImmersiveMode;
  activePlayingTabId: string | null;
  floatingMiniTabId: string | null;
  unreadCount: number;
  downloadTasks: DownloadTaskRecord[];
  watchLaterItems: VideoCardItem[];
  watchLaterQueues: Record<string, WatchLaterQueueEntry[]>;
  playbackQueues: Record<string, PlaybackQueue>;
  commandPaletteOpen: boolean;
  shortcutCheatsheetOpen: boolean;
  shortcutRecordingActive: boolean;
  toasts: ToastMessage[];
  searchDraft: string;
  searchDraftNonce: number;
  latestUpdateResult: UpdateCheckResult | null;
  setLatestUpdateResult: (res: UpdateCheckResult | null) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  toggleCommandPalette: () => void;
  setShortcutCheatsheetOpen: (open: boolean) => void;
  toggleShortcutCheatsheet: () => void;
  setShortcutRecordingActive: (active: boolean) => void;
  initApp: (mockMode: boolean) => Promise<void>;
  retryInitProxy: () => Promise<ProxyInfo | null>;
  refreshUser: (mockMode: boolean) => Promise<void>;
  refreshUnread: (mockMode: boolean) => Promise<void>;
  refreshWatchLater: (mockMode: boolean) => Promise<{ needLogin: boolean; items: VideoCardItem[] }>;
  setWatchLaterItems: (items: VideoCardItem[]) => void;
  addWatchLaterLocal: (item: VideoCardItem) => void;
  removeWatchLaterLocal: (aid?: number, bvid?: string) => void;
  createWatchLaterQueue: (items: WatchLaterQueueEntry[]) => string;
  clearWatchLaterQueue: (queueId: string) => void;
  createPlaybackQueue: (payload: {
    title: string;
    source: PlaybackQueueSource;
    mode?: PlaybackQueueMode;
    items: PlaybackQueueItem[];
  }) => string;
  setPlaybackQueueMode: (queueId: string, mode: PlaybackQueueMode) => void;
  removePlaybackQueue: (queueId: string) => void;
  setLoginModalOpen: (open: boolean) => void;
  setImmersiveMode: (mode: ImmersiveMode) => void;
  claimPlayback: (tabId: string) => void;
  releasePlayback: (tabId: string) => void;
  setFloatingMiniTabId: (tabId: string | null) => void;
  upsertDownloadTaskLocal: (task: DownloadTaskRecord) => void;
  setDownloadTasks: (tasks: DownloadTaskRecord[]) => void;
  removeDownloadTaskLocal: (taskId: string) => void;
  logout: (mockMode: boolean) => Promise<void>;
  addAdBlocked: (count: number) => void;
  fillSearchInput: (keyword: string) => void;
  clearSearchDraft: () => void;
  showToast: (
    text: string,
    type?: "info" | "success" | "error",
    action?: { label: string; onClick: () => void }
  ) => void;
}

let toastSeq = 1;
let queueSeq = 1;
let proxyProbeSeq = 0;
let downloadListenerBound = false;
let lastToast: { key: string; ts: number } | null = null;
const TOAST_DEDUPE_WINDOW_MS = 1500;

/** 向本地代理 /health 发起实机探活，定位 WebView2 -> 127.0.0.1 被防火墙/PNA 拦截问题 */
export async function probeWebviewProxyHealth(
  proxyInfo: ProxyInfo
): Promise<{ reachable: boolean; error: string | null }> {
  const url = `${proxyInfo.baseUrl}/health?token=${encodeURIComponent(proxyInfo.token)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const resp = await fetch(url, {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    });
    if (!resp.ok) {
      return {
        reachable: false,
        error: redactDiagnosticText(`HTTP ${resp.status}`, [proxyInfo.token]),
      };
    }
    const body = (await resp.json().catch(() => null)) as { ok?: boolean } | null;
    if (body && body.ok === true) {
      return { reachable: true, error: null };
    }
    return { reachable: false, error: "invalid_health_payload" };
  } catch (err: any) {
    const raw =
      err?.name === "AbortError"
        ? "探活超时 (3000ms)"
        : String(err?.message || err || "unknown_error");
    return {
      reachable: false,
      error: redactDiagnosticText(raw, [proxyInfo.token]),
    };
  } finally {
    clearTimeout(timer);
  }
}

export const useAppStore = create<AppState>((set, get) => {
  registerAdBlockedReporter((count) => {
    get().addAdBlocked(count);
  });

  return {
    user: { isLogin: false },
    proxyInfo: null,
    proxyReady: false,
    proxyInitError: null,
    webviewProxyReachable: null,
    webviewProxyProbeError: null,
    lastPlaybackSnapshot: null,
    frontendPlaybackErrors: [],
    imageFallbackExhaustedCount: 0,
    imageProxyTimeoutCount: 0,
    setLastPlaybackSnapshot: (snap) => set({ lastPlaybackSnapshot: snap }),
    recordFrontendPlaybackError: (scope, message) =>
      set((state) => {
        const extraSecrets = state.proxyInfo?.token ? [state.proxyInfo.token] : [];
        const normalized = message.replace(/\r?\n/g, " ").trim();
        const safeMsg = redactDiagnosticText(normalized, extraSecrets).slice(0, 220);
        const entry: FrontendDiagnosticEvent = {
          timestampSecs: Math.floor(Date.now() / 1000),
          scope: scope.trim() || "player",
          message: safeMsg,
        };
        const next = [...state.frontendPlaybackErrors, entry].slice(-15);
        return { frontendPlaybackErrors: next };
      }),
    incrementImageFallbackExhausted: () =>
      set((state) => ({ imageFallbackExhaustedCount: state.imageFallbackExhaustedCount + 1 })),
    incrementImageProxyTimeout: () =>
      set((state) => ({ imageProxyTimeoutCount: state.imageProxyTimeoutCount + 1 })),
    loginModalOpen: false,
    adBlockedTotal: 0,
    immersiveMode: "none",
    activePlayingTabId: null,
    floatingMiniTabId: null,
    unreadCount: 0,
    downloadTasks: [],
    watchLaterItems: [],
    watchLaterQueues: {},
    playbackQueues: {},
    commandPaletteOpen: false,
    shortcutCheatsheetOpen: false,
    shortcutRecordingActive: false,
    toasts: [],
    searchDraft: "",
    searchDraftNonce: 0,
    latestUpdateResult: null,
    setLatestUpdateResult: (res) => set({ latestUpdateResult: res }),
    setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
    toggleCommandPalette: () =>
      set((state) => ({ commandPaletteOpen: !state.commandPaletteOpen })),
    setShortcutCheatsheetOpen: (open) => set({ shortcutCheatsheetOpen: open }),
    toggleShortcutCheatsheet: () =>
      set((state) => ({ shortcutCheatsheetOpen: !state.shortcutCheatsheetOpen })),
    setShortcutRecordingActive: (active) => set({ shortcutRecordingActive: active }),
    initApp: async (mockMode) => {
      const [proxyRes, user, tasks] = await Promise.all([
        mockMode
          ? Promise.resolve({ info: null as ProxyInfo | null, error: null as string | null })
          : apiGetProxyInfoResult(),
        apiGetNavUser(mockMode).catch(() => ({ isLogin: false } as UserNavInfo)),
        apiGetDownloadTasks().catch(() => []),
      ]);
      const probeSeq = ++proxyProbeSeq;
      set({
        proxyInfo: proxyRes.info,
        proxyReady: true,
        proxyInitError: mockMode ? null : proxyRes.error,
        webviewProxyReachable: null,
        webviewProxyProbeError: null,
        user,
        downloadTasks: Array.isArray(tasks) ? tasks : [],
      });
      if (!mockMode && proxyRes.info) {
        const infoToProbe = proxyRes.info;
        void probeWebviewProxyHealth(infoToProbe).then((res) => {
          if (probeSeq !== proxyProbeSeq) return;
          set({
            webviewProxyReachable: res.reachable,
            webviewProxyProbeError: res.error,
          });
        });
      }
      if (user.isLogin) {
        void get().refreshUnread(mockMode);
        void get().refreshWatchLater(mockMode);
      } else if (mockMode) {
        void get().refreshWatchLater(mockMode);
      }

      if (isTauriEnv() && !downloadListenerBound) {
        downloadListenerBound = true;
        void listen<DownloadTaskRecord>("download-progress", (event) => {
          get().upsertDownloadTaskLocal(event.payload);
        }).catch(() => {
          downloadListenerBound = false;
        });
      }
    },
    retryInitProxy: async () => {
      const proxyRes = await apiGetProxyInfoResult();
      const probeSeq = ++proxyProbeSeq;
      set({
        proxyInfo: proxyRes.info,
        proxyReady: true,
        proxyInitError: proxyRes.error,
        webviewProxyReachable: null,
        webviewProxyProbeError: null,
      });
      if (proxyRes.info) {
        const infoToProbe = proxyRes.info;
        void probeWebviewProxyHealth(infoToProbe).then((res) => {
          if (probeSeq !== proxyProbeSeq) return;
          set({
            webviewProxyReachable: res.reachable,
            webviewProxyProbeError: res.error,
          });
        });
      }
      return proxyRes.info;
    },
    refreshUser: async (mockMode) => {
      const user = await apiGetNavUser(mockMode).catch(() => ({ isLogin: false } as UserNavInfo));
      set({ user });
      if (user.isLogin) {
        void get().refreshUnread(mockMode);
        void get().refreshWatchLater(mockMode);
      } else {
        set((state) => {
          const nextQueues: Record<string, PlaybackQueue> = {};
          for (const [k, q] of Object.entries(state.playbackQueues)) {
            if (q.source !== "watchlater") nextQueues[k] = q;
          }
          return {
            unreadCount: 0,
            watchLaterItems: [],
            watchLaterQueues: {},
            playbackQueues: nextQueues,
          };
        });
      }
    },
    refreshUnread: async (mockMode) => {
      const u = await apiGetMessageUnread(mockMode);
      set({ unreadCount: (u.reply || 0) + (u.at || 0) + (u.like || 0) + (u.sys_msg || 0) });
    },
    refreshWatchLater: async (mockMode) => {
      const res = await apiGetWatchLater(mockMode);
      if (!res.needLogin) {
        set({ watchLaterItems: res.items });
      } else {
        set({ watchLaterItems: [] });
      }
      return res;
    },
    setWatchLaterItems: (items) => set({ watchLaterItems: items }),
    addWatchLaterLocal: (item) =>
      set((state) => {
        if (state.watchLaterItems.some((x) => x.bvid === item.bvid)) return state;
        return { watchLaterItems: [item, ...state.watchLaterItems] };
      }),
    removeWatchLaterLocal: (aid, bvid) =>
      set((state) => ({
        watchLaterItems: state.watchLaterItems.filter((x) => {
          if (aid && aid > 0 && x.aid === aid) return false;
          if (bvid && x.bvid === bvid) return false;
          return true;
        }),
      })),
    createWatchLaterQueue: (items) => {
      const id = `wlq-${queueSeq++}`;
      const snapshot = items.map((x) => ({ ...x }));
      const playbackQueue: PlaybackQueue = {
        id,
        title: "稍后再看",
        source: "watchlater",
        mode: "order",
        items: snapshot.map((x) => ({
          bvid: x.bvid,
          aid: x.aid,
          cid: x.cid,
          title: x.title,
          fromWatchLater: true,
        })),
        createdAt: Date.now(),
      };
      set((state) => ({
        watchLaterQueues: { ...state.watchLaterQueues, [id]: snapshot },
        playbackQueues: { ...state.playbackQueues, [id]: playbackQueue },
      }));
      return id;
    },
    clearWatchLaterQueue: (queueId) =>
      set((state) => {
        if (!(queueId in state.watchLaterQueues) && !(queueId in state.playbackQueues)) {
          return state;
        }
        const nextWl = { ...state.watchLaterQueues };
        delete nextWl[queueId];
        const nextPq = { ...state.playbackQueues };
        delete nextPq[queueId];
        return { watchLaterQueues: nextWl, playbackQueues: nextPq };
      }),
    createPlaybackQueue: ({ title, source, mode = "order", items }) => {
      const id = `${source === "watchlater" ? "wlq" : "pq"}-${queueSeq++}`;
      const snapshot = items.map((x) => ({
        ...x,
        fromWatchLater: source === "watchlater" ? true : x.fromWatchLater,
      }));
      const queue: PlaybackQueue = {
        id,
        title: title.trim() || "连续播单",
        source,
        mode,
        items: snapshot,
        createdAt: Date.now(),
      };
      set((state) => ({
        playbackQueues: { ...state.playbackQueues, [id]: queue },
        watchLaterQueues:
          source === "watchlater"
            ? {
                ...state.watchLaterQueues,
                [id]: snapshot.map((x) => ({
                  bvid: x.bvid,
                  aid: x.aid,
                  cid: x.cid,
                  title: x.title,
                })),
              }
            : state.watchLaterQueues,
      }));
      return id;
    },
    setPlaybackQueueMode: (queueId, mode) =>
      set((state) => {
        const existing = state.playbackQueues[queueId];
        if (!existing || existing.mode === mode) return state;
        return {
          playbackQueues: {
            ...state.playbackQueues,
            [queueId]: { ...existing, mode },
          },
        };
      }),
    removePlaybackQueue: (queueId) =>
      set((state) => {
        if (!(queueId in state.playbackQueues) && !(queueId in state.watchLaterQueues)) {
          return state;
        }
        const nextPq = { ...state.playbackQueues };
        delete nextPq[queueId];
        const nextWl = { ...state.watchLaterQueues };
        delete nextWl[queueId];
        return { playbackQueues: nextPq, watchLaterQueues: nextWl };
      }),
    setLoginModalOpen: (open) => set({ loginModalOpen: open }),
    setImmersiveMode: (mode) => set({ immersiveMode: mode }),
    claimPlayback: (tabId) => set({ activePlayingTabId: tabId }),
    releasePlayback: (tabId) =>
      set((state) => ({
        activePlayingTabId: state.activePlayingTabId === tabId ? null : state.activePlayingTabId,
      })),
    setFloatingMiniTabId: (tabId) => set({ floatingMiniTabId: tabId }),
    upsertDownloadTaskLocal: (task) =>
      set((state) => {
        const exists = state.downloadTasks.some((t) => t.id === task.id);
        return {
          downloadTasks: exists
            ? state.downloadTasks.map((t) => (t.id === task.id ? task : t))
            : [task, ...state.downloadTasks],
        };
      }),
    setDownloadTasks: (tasks) => set({ downloadTasks: tasks }),
    removeDownloadTaskLocal: (taskId) =>
      set((state) => ({
        downloadTasks: state.downloadTasks.filter((t) => t.id !== taskId),
      })),
    logout: async (mockMode) => {
      await apiLogout(mockMode);
      set((state) => {
        const nextQueues: Record<string, PlaybackQueue> = {};
        for (const [k, q] of Object.entries(state.playbackQueues)) {
          if (q.source !== "watchlater") nextQueues[k] = q;
        }
        return {
          user: { isLogin: false },
          unreadCount: 0,
          watchLaterItems: [],
          watchLaterQueues: {},
          playbackQueues: nextQueues,
        };
      });
      get().showToast("已退出登录", "info");
    },
    addAdBlocked: (count) =>
      set((state) => ({ adBlockedTotal: state.adBlockedTotal + count })),
    fillSearchInput: (keyword) =>
      set((state) => ({
        searchDraft: keyword,
        searchDraftNonce: state.searchDraftNonce + 1,
      })),
    clearSearchDraft: () => set({ searchDraft: "", searchDraftNonce: 0 }),
    showToast: (text, type = "info", action) => {
      const now = Date.now();
      const dedupeKey = `${type}:${text}`;
      if (!action && lastToast && lastToast.key === dedupeKey && now - lastToast.ts < TOAST_DEDUPE_WINDOW_MS) {
        return;
      }
      lastToast = { key: dedupeKey, ts: now };
      const id = toastSeq++;
      set((state) => ({
        toasts: [
          ...state.toasts,
          {
            id,
            text,
            type,
            actionLabel: action?.label,
            onAction: action?.onClick,
          },
        ],
      }));
      const timer = setTimeout(() => {
        set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
      }, action ? 5200 : 2600);
      if (typeof (timer as any).unref === "function") {
        (timer as any).unref();
      }
    },
  };
});
