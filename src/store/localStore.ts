import { create } from "zustand";
import {
  DEFAULT_LOCAL_DATA,
  apiLoadLocalData,
  apiSaveLocalData,
  clampVolume,
  normalizeContentFilter,
} from "../services/api";
import type {
  AppSettings,
  BlockedUpRecord,
  ContentFilterConfig,
  DanmakuConfig,
  FavoriteLiveRoomRecord,
  LocalUserData,
  LocalVideoItem,
  ReportedVideoRecord,
  SubtitleConfig,
  UiPreferences,
  VideoNoteRecord,
  WatchProgressEntry,
} from "../types/bilibili";
import { applyAccentThemeToDom } from "../utils/accentTheme";
import { clampBangumiSkipSec } from "../utils/bangumiSkip";
import {
  DEFAULT_UI_PREFERENCES,
  loadUiPreferencesFromStorage,
  normalizeUiPreferences,
  saveUiPreferencesToStorage,
} from "../utils/uiPreferences";
import {
  MAX_VIDEO_NOTES,
  normalizeVideoNoteTime,
  normalizeVideoNotesList,
  sanitizeVideoNoteContent,
} from "../utils/videoNotes";

export const DEFAULT_LOCAL_FOLDER_ID = "local-default";
export const MAX_LOCAL_FOLDER_TITLE_LEN = 40;
export const MAX_FAVORITE_LIVE_ROOMS = 100;

function normalizeFavoriteLiveRooms(raw?: FavoriteLiveRoomRecord[]): FavoriteLiveRoomRecord[] {
  if (!Array.isArray(raw)) return [];
  const sorted = [...raw]
    .filter((r) => r && Number.isInteger(r.roomId) && r.roomId > 0)
    .map((r) => ({
      roomId: r.roomId,
      uname: (r.uname || "").trim(),
      face: (r.face || "").trim(),
      title: (r.title || "").trim(),
      addedAt: Number.isFinite(r.addedAt) ? r.addedAt : Math.floor(Date.now() / 1000),
    }))
    .sort((a, b) => b.addedAt - a.addedAt);
  const seen = new Set<number>();
  const out: FavoriteLiveRoomRecord[] = [];
  for (const item of sorted) {
    if (seen.has(item.roomId)) continue;
    seen.add(item.roomId);
    out.push(item);
    if (out.length >= MAX_FAVORITE_LIVE_ROOMS) break;
  }
  return out;
}

interface LocalState {
  data: LocalUserData;
  loaded: boolean;
  load: () => Promise<LocalUserData>;
  updateSettings: (partial: Partial<AppSettings>) => void;
  updateUiPreferences: (partial: Partial<UiPreferences>) => void;
  resetUiPreferences: () => void;
  incrementSponsorSkipCount: () => void;
  updateDanmakuConfig: (partial: Partial<DanmakuConfig>) => void;
  updateSubtitleConfig: (partial: Partial<SubtitleConfig>) => void;
  resetSubtitleConfig: () => void;
  addSearchHistory: (kw: string) => void;
  removeSearchHistory: (kw: string) => void;
  clearSearchHistory: () => void;
  addBlockedKeyword: (kw: string) => void;
  removeBlockedKeyword: (kw: string) => void;
  updateContentFilter: (partial: Partial<ContentFilterConfig>) => void;
  addContentTitleRule: (rule: string) => void;
  removeContentTitleRule: (rule: string) => void;
  replaceContentFilterAndBlockedUps: (
    config: ContentFilterConfig,
    blockedUps: BlockedUpRecord[],
    mode?: "merge" | "replace"
  ) => void;
  dislikeVideo: (bvid: string) => void;
  undoDislikeVideo: (bvid: string) => void;
  clearDislikedVideos: () => void;
  blockUp: (mid: number, name: string) => void;
  unblockUp: (mid: number) => void;
  reportVideo: (record: Omit<ReportedVideoRecord, "reportedAt">) => void;
  saveWatchProgress: (entry: WatchProgressEntry) => void;
  addLocalHistory: (item: LocalVideoItem) => void;
  removeLocalHistory: (bvid: string) => void;
  clearLocalHistory: () => void;
  createLocalFolder: (title: string) => void;
  renameLocalFolder: (folderId: string, newTitle: string) => boolean;
  deleteLocalFolder: (folderId: string) => boolean;
  removeItemFromLocalFolder: (folderId: string, bvid: string) => boolean;
  toggleItemInLocalFolder: (folderId: string, item: LocalVideoItem) => boolean;
  addVideoNote: (input: {
    bvid: string;
    cid: number;
    page?: number;
    videoTitle: string;
    pic?: string;
    ownerName?: string;
    timeSec: number;
    content?: string;
  }) => VideoNoteRecord;
  updateVideoNote: (id: string, content: string) => boolean;
  deleteVideoNote: (id: string) => boolean;
  clearVideoNotesForVideo: (bvid: string) => number;
  toggleFavoriteLiveRoom: (room: Omit<FavoriteLiveRoomRecord, "addedAt">) => boolean;
  removeFavoriteLiveRoom: (roomId: number) => void;
  replaceAllData: (next: LocalUserData) => Promise<void>;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingPersistData: LocalUserData | null = null;

function flushPendingPersist() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (!pendingPersistData) return;
  const payload = pendingPersistData;
  pendingPersistData = null;
  void apiSaveLocalData(payload).catch((err) => {
    console.warn("[localStore] 持久化本地数据失败:", err);
  });
}

function schedulePersist(data: LocalUserData) {
  pendingPersistData = data;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    flushPendingPersist();
  }, 250);
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", () => {
    flushPendingPersist();
  });
}

export function applyThemeToDom(theme: "light" | "dark") {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("dark", theme === "dark");
}

applyAccentThemeToDom(DEFAULT_LOCAL_DATA.settings.accentTheme);

export const useLocalStore = create<LocalState>((set) => ({
  data: {
    ...structuredClone(DEFAULT_LOCAL_DATA),
    uiPreferences: loadUiPreferencesFromStorage(),
  },
  loaded: false,
  load: async () => {
    const data = await apiLoadLocalData();
    const normalizedPrefs = normalizeUiPreferences(data.uiPreferences);
    saveUiPreferencesToStorage(normalizedPrefs);
    const merged: LocalUserData = {
      ...data,
      uiPreferences: normalizedPrefs,
      videoNotes: normalizeVideoNotesList(data.videoNotes),
      favoriteLiveRooms: normalizeFavoriteLiveRooms(data.favoriteLiveRooms),
    };
    applyThemeToDom(merged.settings.theme);
    applyAccentThemeToDom(merged.settings.accentTheme);
    set({ data: merged, loaded: true });
    return merged;
  },
  updateSettings: (partial) =>
    set((state) => {
      const nextSettings: AppSettings = {
        ...state.data.settings,
        ...partial,
      };
      if (partial.volume !== undefined) {
        nextSettings.volume = clampVolume(partial.volume);
      }
      if (partial.bangumiSkipIntroSec !== undefined) {
        nextSettings.bangumiSkipIntroSec = clampBangumiSkipSec(partial.bangumiSkipIntroSec);
      }
      if (partial.bangumiSkipOutroSec !== undefined) {
        nextSettings.bangumiSkipOutroSec = clampBangumiSkipSec(partial.bangumiSkipOutroSec);
      }
      const next: LocalUserData = {
        ...state.data,
        settings: nextSettings,
      };
      if (partial.theme) applyThemeToDom(partial.theme);
      if (partial.accentTheme !== undefined) applyAccentThemeToDom(next.settings.accentTheme);
      schedulePersist(next);
      return { data: next };
    }),
  updateUiPreferences: (partial) =>
    set((state) => {
      const nextPrefs = normalizeUiPreferences({
        ...state.data.uiPreferences,
        ...partial,
      });
      saveUiPreferencesToStorage(nextPrefs);
      const next: LocalUserData = {
        ...state.data,
        uiPreferences: nextPrefs,
      };
      schedulePersist(next);
      return { data: next };
    }),
  resetUiPreferences: () =>
    set((state) => {
      const nextPrefs = structuredClone(DEFAULT_UI_PREFERENCES);
      saveUiPreferencesToStorage(nextPrefs);
      const next: LocalUserData = {
        ...state.data,
        uiPreferences: nextPrefs,
      };
      schedulePersist(next);
      return { data: next };
    }),
  incrementSponsorSkipCount: () =>
    set((state) => {
      const next: LocalUserData = {
        ...state.data,
        settings: {
          ...state.data.settings,
          sponsorSkipCount: (state.data.settings.sponsorSkipCount || 0) + 1,
        },
      };
      schedulePersist(next);
      return { data: next };
    }),
  updateDanmakuConfig: (partial) =>
    set((state) => {
      const next: LocalUserData = {
        ...state.data,
        danmakuConfig: { ...state.data.danmakuConfig, ...partial },
      };
      schedulePersist(next);
      return { data: next };
    }),
  updateSubtitleConfig: (partial) =>
    set((state) => {
      const next: LocalUserData = {
        ...state.data,
        subtitleConfig: { ...state.data.subtitleConfig, ...partial },
      };
      schedulePersist(next);
      return { data: next };
    }),
  resetSubtitleConfig: () =>
    set((state) => {
      const next: LocalUserData = {
        ...state.data,
        subtitleConfig: {
          ...state.data.subtitleConfig,
          fontScale: 1.0,
          bgOpacity: 0.65,
          textStroke: true,
          posX: 50,
          posY: 82,
        },
      };
      schedulePersist(next);
      return { data: next };
    }),
  addSearchHistory: (kw) =>
    set((state) => {
      const trimmed = kw.trim();
      if (!trimmed) return state;
      const list = [
        trimmed,
        ...state.data.searchHistory.filter((item) => item !== trimmed),
      ].slice(0, 16);
      const next = { ...state.data, searchHistory: list };
      schedulePersist(next);
      return { data: next };
    }),
  removeSearchHistory: (kw) =>
    set((state) => {
      const next = {
        ...state.data,
        searchHistory: state.data.searchHistory.filter((item) => item !== kw),
      };
      schedulePersist(next);
      return { data: next };
    }),
  clearSearchHistory: () =>
    set((state) => {
      const next = { ...state.data, searchHistory: [] };
      schedulePersist(next);
      return { data: next };
    }),
  addBlockedKeyword: (kw) =>
    set((state) => {
      const trimmed = kw.trim();
      if (!trimmed || state.data.blockedKeywords.includes(trimmed)) return state;
      const next = {
        ...state.data,
        blockedKeywords: [trimmed, ...state.data.blockedKeywords],
      };
      schedulePersist(next);
      return { data: next };
    }),
  removeBlockedKeyword: (kw) =>
    set((state) => {
      const next = {
        ...state.data,
        blockedKeywords: state.data.blockedKeywords.filter((item) => item !== kw),
      };
      schedulePersist(next);
      return { data: next };
    }),
  updateContentFilter: (partial) =>
    set((state) => {
      const next = {
        ...state.data,
        contentFilter: normalizeContentFilter({
          ...state.data.contentFilter,
          ...partial,
        }),
      };
      schedulePersist(next);
      return { data: next };
    }),
  addContentTitleRule: (rule) =>
    set((state) => {
      const trimmed = rule.trim();
      const current = state.data.contentFilter?.titleRules || [];
      if (!trimmed || current.includes(trimmed)) return state;
      const next = {
        ...state.data,
        contentFilter: normalizeContentFilter({
          ...state.data.contentFilter,
          titleRules: [trimmed, ...current],
        }),
      };
      schedulePersist(next);
      return { data: next };
    }),
  removeContentTitleRule: (rule) =>
    set((state) => {
      const current = state.data.contentFilter?.titleRules || [];
      const next = {
        ...state.data,
        contentFilter: normalizeContentFilter({
          ...state.data.contentFilter,
          titleRules: current.filter((item) => item !== rule),
        }),
      };
      schedulePersist(next);
      return { data: next };
    }),
  replaceContentFilterAndBlockedUps: (config, blockedUps, mode = "merge") =>
    set((state) => {
      const mergedRules =
        mode === "replace"
          ? config.titleRules
          : Array.from(new Set([...(state.data.contentFilter?.titleRules || []), ...config.titleRules]));
      const mergedUpsMap = new Map<number, BlockedUpRecord>();
      if (mode === "merge") {
        for (const up of state.data.blockedUps || []) {
          if (up.mid > 0) mergedUpsMap.set(up.mid, up);
        }
      }
      for (const up of blockedUps || []) {
        if (up.mid > 0 && !mergedUpsMap.has(up.mid)) {
          mergedUpsMap.set(up.mid, up);
        }
      }
      const next: LocalUserData = {
        ...state.data,
        contentFilter: normalizeContentFilter({
          ...config,
          titleRules: mergedRules,
        }),
        blockedUps: Array.from(mergedUpsMap.values()),
      };
      schedulePersist(next);
      return { data: next };
    }),
  dislikeVideo: (bvid) =>
    set((state) => {
      if (!bvid) return state;
      const list = [bvid, ...(state.data.dislikedBvids || []).filter((x) => x !== bvid)].slice(0, 500);
      const next = { ...state.data, dislikedBvids: list };
      schedulePersist(next);
      return { data: next };
    }),
  undoDislikeVideo: (bvid) =>
    set((state) => {
      const next = {
        ...state.data,
        dislikedBvids: (state.data.dislikedBvids || []).filter((x) => x !== bvid),
      };
      schedulePersist(next);
      return { data: next };
    }),
  clearDislikedVideos: () =>
    set((state) => {
      const next = { ...state.data, dislikedBvids: [] };
      schedulePersist(next);
      return { data: next };
    }),
  blockUp: (mid, name) =>
    set((state) => {
      if (!mid || mid <= 0) return state;
      const filtered = (state.data.blockedUps || []).filter((u) => u.mid !== mid);
      const record: BlockedUpRecord = {
        mid,
        name: name || `UID:${mid}`,
        addedAt: Math.floor(Date.now() / 1000),
      };
      const next = { ...state.data, blockedUps: [record, ...filtered] };
      schedulePersist(next);
      return { data: next };
    }),
  unblockUp: (mid) =>
    set((state) => {
      const next = {
        ...state.data,
        blockedUps: (state.data.blockedUps || []).filter((u) => u.mid !== mid),
      };
      schedulePersist(next);
      return { data: next };
    }),
  reportVideo: (record) =>
    set((state) => {
      const entry: ReportedVideoRecord = {
        ...record,
        reportedAt: Math.floor(Date.now() / 1000),
      };
      const disliked = [
        record.bvid,
        ...(state.data.dislikedBvids || []).filter((x) => x !== record.bvid),
      ].slice(0, 500);
      const next = {
        ...state.data,
        dislikedBvids: disliked,
        reportedVideos: [entry, ...(state.data.reportedVideos || [])].slice(0, 200),
      };
      schedulePersist(next);
      return { data: next };
    }),
  saveWatchProgress: (entry) =>
    set((state) => {
      const next = {
        ...state.data,
        watchProgress: {
          ...state.data.watchProgress,
          [entry.bvid]: entry,
        },
      };
      schedulePersist(next);
      return { data: next };
    }),
  addLocalHistory: (item) =>
    set((state) => {
      const filtered = state.data.localHistory.filter((h) => h.bvid !== item.bvid);
      const next = {
        ...state.data,
        localHistory: [item, ...filtered].slice(0, 80),
      };
      schedulePersist(next);
      return { data: next };
    }),
  removeLocalHistory: (bvid) =>
    set((state) => {
      if (!bvid) return state;
      const filtered = state.data.localHistory.filter((h) => h.bvid !== bvid);
      if (filtered.length === state.data.localHistory.length) return state;
      const next = { ...state.data, localHistory: filtered };
      schedulePersist(next);
      return { data: next };
    }),
  clearLocalHistory: () =>
    set((state) => {
      if (state.data.localHistory.length === 0) return state;
      const next = { ...state.data, localHistory: [] };
      schedulePersist(next);
      return { data: next };
    }),
  createLocalFolder: (title) =>
    set((state) => {
      const trimmed = title.trim().slice(0, MAX_LOCAL_FOLDER_TITLE_LEN);
      if (!trimmed) return state;
      const folder = {
        id: `local-${Date.now()}`,
        title: trimmed,
        createdAt: Math.floor(Date.now() / 1000),
        items: [],
      };
      const next = {
        ...state.data,
        localFolders: [...state.data.localFolders, folder],
      };
      schedulePersist(next);
      return { data: next };
    }),
  renameLocalFolder: (folderId, newTitle) => {
    const trimmed = newTitle.trim().slice(0, MAX_LOCAL_FOLDER_TITLE_LEN);
    if (!trimmed) return false;
    let updated = false;
    set((state) => {
      const exists = state.data.localFolders.some((f) => f.id === folderId);
      if (!exists) return state;
      updated = true;
      const folders = state.data.localFolders.map((f) =>
        f.id === folderId ? { ...f, title: trimmed } : f
      );
      const next = { ...state.data, localFolders: folders };
      schedulePersist(next);
      return { data: next };
    });
    return updated;
  },
  deleteLocalFolder: (folderId) => {
    if (folderId === DEFAULT_LOCAL_FOLDER_ID) return false;
    let deleted = false;
    set((state) => {
      if (state.data.localFolders.length <= 1) return state;
      const exists = state.data.localFolders.some((f) => f.id === folderId);
      if (!exists) return state;
      deleted = true;
      const next = {
        ...state.data,
        localFolders: state.data.localFolders.filter((f) => f.id !== folderId),
      };
      schedulePersist(next);
      return { data: next };
    });
    return deleted;
  },
  removeItemFromLocalFolder: (folderId, bvid) => {
    let removed = false;
    set((state) => {
      const target = state.data.localFolders.find((f) => f.id === folderId);
      if (!target || !target.items.some((x) => x.bvid === bvid)) return state;
      removed = true;
      const folders = state.data.localFolders.map((f) =>
        f.id === folderId
          ? { ...f, items: f.items.filter((x) => x.bvid !== bvid) }
          : f
      );
      const next = { ...state.data, localFolders: folders };
      schedulePersist(next);
      return { data: next };
    });
    return removed;
  },
  toggleItemInLocalFolder: (folderId, item) => {
    let added = false;
    set((state) => {
      const folders = state.data.localFolders.map((f) => {
        if (f.id !== folderId) return f;
        const exists = f.items.some((x) => x.bvid === item.bvid);
        if (exists) {
          added = false;
          return { ...f, items: f.items.filter((x) => x.bvid !== item.bvid) };
        }
        added = true;
        return { ...f, items: [item, ...f.items] };
      });
      const next = { ...state.data, localFolders: folders };
      schedulePersist(next);
      return { data: next };
    });
    return added;
  },
  addVideoNote: (input) => {
    const now = Math.floor(Date.now() / 1000);
    const record: VideoNoteRecord = {
      id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      bvid: input.bvid.trim(),
      cid: Number.isFinite(input.cid) && input.cid > 0 ? Math.floor(input.cid) : 0,
      page: input.page && input.page >= 1 ? Math.floor(input.page) : 1,
      videoTitle: (input.videoTitle || "").trim(),
      pic: (input.pic || "").trim(),
      ownerName: (input.ownerName || "").trim(),
      timeSec: normalizeVideoNoteTime(input.timeSec),
      content: sanitizeVideoNoteContent(input.content || ""),
      createdAt: now,
      updatedAt: now,
    };
    set((state) => {
      const existing = Array.isArray(state.data.videoNotes) ? state.data.videoNotes : [];
      const merged = [record, ...existing];
      merged.sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
      const next: LocalUserData = {
        ...state.data,
        videoNotes: merged.slice(0, MAX_VIDEO_NOTES),
      };
      schedulePersist(next);
      return { data: next };
    });
    return record;
  },
  updateVideoNote: (id, content) => {
    let updated = false;
    const sanitized = sanitizeVideoNoteContent(content);
    const now = Math.floor(Date.now() / 1000);
    set((state) => {
      const existing = Array.isArray(state.data.videoNotes) ? state.data.videoNotes : [];
      if (!existing.some((n) => n.id === id)) return state;
      updated = true;
      const nextNotes = existing.map((n) =>
        n.id === id ? { ...n, content: sanitized, updatedAt: now } : n
      );
      const next: LocalUserData = { ...state.data, videoNotes: nextNotes };
      schedulePersist(next);
      return { data: next };
    });
    return updated;
  },
  deleteVideoNote: (id) => {
    let removed = false;
    set((state) => {
      const existing = Array.isArray(state.data.videoNotes) ? state.data.videoNotes : [];
      const nextNotes = existing.filter((n) => n.id !== id);
      if (nextNotes.length === existing.length) return state;
      removed = true;
      const next: LocalUserData = { ...state.data, videoNotes: nextNotes };
      schedulePersist(next);
      return { data: next };
    });
    return removed;
  },
  clearVideoNotesForVideo: (bvid) => {
    let removedCount = 0;
    set((state) => {
      const existing = Array.isArray(state.data.videoNotes) ? state.data.videoNotes : [];
      const nextNotes = existing.filter((n) => n.bvid !== bvid);
      removedCount = existing.length - nextNotes.length;
      if (removedCount === 0) return state;
      const next: LocalUserData = { ...state.data, videoNotes: nextNotes };
      schedulePersist(next);
      return { data: next };
    });
    return removedCount;
  },
  toggleFavoriteLiveRoom: (room) => {
    let added = false;
    set((state) => {
      const existing = normalizeFavoriteLiveRooms(state.data.favoriteLiveRooms);
      const exists = existing.some((r) => r.roomId === room.roomId);
      let nextRooms: FavoriteLiveRoomRecord[];
      if (exists) {
        added = false;
        nextRooms = existing.filter((r) => r.roomId !== room.roomId);
      } else {
        added = true;
        nextRooms = normalizeFavoriteLiveRooms([
          {
            roomId: room.roomId,
            uname: room.uname,
            face: room.face,
            title: room.title,
            addedAt: Math.floor(Date.now() / 1000),
          },
          ...existing,
        ]);
      }
      const next: LocalUserData = { ...state.data, favoriteLiveRooms: nextRooms };
      schedulePersist(next);
      return { data: next };
    });
    return added;
  },
  removeFavoriteLiveRoom: (roomId) =>
    set((state) => {
      const existing = normalizeFavoriteLiveRooms(state.data.favoriteLiveRooms);
      const nextRooms = existing.filter((r) => r.roomId !== roomId);
      if (nextRooms.length === existing.length) return state;
      const next: LocalUserData = { ...state.data, favoriteLiveRooms: nextRooms };
      schedulePersist(next);
      return { data: next };
    }),
  replaceAllData: async (next) => {
    const normalized: LocalUserData = {
      ...next,
      contentFilter: normalizeContentFilter(next.contentFilter),
      uiPreferences: normalizeUiPreferences(next.uiPreferences),
      videoNotes: normalizeVideoNotesList(next.videoNotes),
      favoriteLiveRooms: normalizeFavoriteLiveRooms(next.favoriteLiveRooms),
    };
    saveUiPreferencesToStorage(normalized.uiPreferences);
    applyThemeToDom(normalized.settings.theme);
    applyAccentThemeToDom(normalized.settings.accentTheme);
    await apiSaveLocalData(normalized);
    set({ data: normalized, loaded: true });
  },
}));
