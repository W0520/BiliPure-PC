import type {
  GridDensityMode,
  HomeSectionPage,
  LeftRailPageId,
  MineTabId,
  PlayerToolbarId,
  UiPreferences,
} from "../types/bilibili";
import { normalizeCustomShortcuts } from "./customShortcuts";
import {
  DEFAULT_PLAYER_KEY_BINDINGS,
  normalizePlayerKeyBindings,
  normalizePlayerShortcutScope,
} from "./playerShortcuts";

export const UI_PREFS_STORAGE_KEY = "bilipure_ui_preferences_v1";

export const ALL_MINE_TABS: MineTabId[] = ["history", "fav", "watchlater", "message"];
export const ALL_TOP_NAV_CHANNELS: HomeSectionPage[] = ["home", "popular", "anime", "cinema", "live"];
export const ALL_LEFT_RAIL_PAGES: LeftRailPageId[] = ["home", "dynamic", "mine", "downloads"];
export const ALL_PLAYER_TOOLBAR_ITEMS: PlayerToolbarId[] = [
  "part",
  "quality",
  "rate",
  "subtitle",
  "danmaku",
  "enhance",
  "skipOp",
  "screenshot",
  "abLoop",
  "aspect",
  "listenEye",
  "miniFloat",
  "alwaysOnTop",
  "pip",
  "widescreen",
  "webFullscreen",
];

export const MINE_TAB_META: Record<MineTabId, { label: string; shortLabel: string }> = {
  history: { label: "历史记录", shortLabel: "历史" },
  fav: { label: "我的收藏夹", shortLabel: "收藏" },
  watchlater: { label: "稍后再看", shortLabel: "稍后再看" },
  message: { label: "消息中心", shortLabel: "消息" },
};

export const TOP_NAV_META: Record<HomeSectionPage, { label: string; routeTitle: string }> = {
  home: { label: "推荐", routeTitle: "推荐首页" },
  popular: { label: "热门", routeTitle: "全站热门" },
  anime: { label: "追番", routeTitle: "追番" },
  cinema: { label: "影视", routeTitle: "影视" },
  live: { label: "直播", routeTitle: "纯净直播" },
};

export const LEFT_RAIL_META: Record<LeftRailPageId, { label: string }> = {
  home: { label: "首页" },
  dynamic: { label: "动态" },
  mine: { label: "我的" },
  downloads: { label: "离线" },
};

export const PLAYER_TOOLBAR_META: Record<PlayerToolbarId, { label: string; desc: string }> = {
  part: { label: "选集", desc: "多P视频分集抽屉（多P视频时显示）" },
  quality: { label: "清晰度", desc: "清晰度与编码格式切换" },
  rate: { label: "倍速", desc: "播放倍速选择" },
  subtitle: { label: "字幕", desc: "双语字幕与 AI 翻译设置" },
  danmaku: { label: "弹幕", desc: "弹幕开关与高级过滤设置" },
  enhance: { label: "画质增强", desc: "帧彩视界滤镜与锐化预设" },
  skipOp: { label: "跳过片头", desc: "一键快进片头或空降高能峰值" },
  screenshot: { label: "一帧截图", desc: "截取纯净画面或含弹幕帧" },
  abLoop: { label: "AB 循环", desc: "设置区间锚点自动循环复读" },
  aspect: { label: "画面调整", desc: "画面比例、90° 旋转与水平/垂直翻转" },
  listenEye: { label: "听视频/护眼", desc: "纯音频后台模式与深夜暖色护眼" },
  miniFloat: { label: "应用内小窗", desc: "跨标签悬浮迷你播放器" },
  alwaysOnTop: { label: "桌面置顶", desc: "窗口置顶显示开关" },
  pip: { label: "画中画", desc: "系统级画中画悬浮窗" },
  widescreen: { label: "宽屏模式", desc: "展开宽屏播放视野" },
  webFullscreen: { label: "网页全屏", desc: "铺满应用窗口播放" },
};

export const GRID_DENSITY_OPTIONS: Array<{
  id: GridDensityMode;
  label: string;
  shortLabel: string;
  desc: string;
}> = [
  { id: "auto", label: "自动响应式", shortLabel: "自动", desc: "随窗口宽度自适应 2~5 列" },
  { id: "5", label: "紧凑 5 列", shortLabel: "5列", desc: "高信息密度，一屏浏览更多" },
  { id: "4", label: "舒适 4 列", shortLabel: "4列", desc: "均衡封面与标题可读性" },
  { id: "3", label: "大图 3 列", shortLabel: "3列", desc: "大尺寸封面，适合远距观看" },
];

export const DEFAULT_PLAYER_TOOLBAR_HIDDEN: PlayerToolbarId[] = [
  "enhance",
  "listenEye",
];

export const DEFAULT_UI_PREFERENCES: UiPreferences = {
  mineTabsOrder: [...ALL_MINE_TABS],
  mineHiddenTabs: [],
  topNavOrder: [...ALL_TOP_NAV_CHANNELS],
  topNavHidden: [],
  defaultHomeChannel: "home",
  leftRailOrder: [...ALL_LEFT_RAIL_PAGES],
  leftRailCompact: false,
  gridDensity: "auto",
  playerToolbarOrder: [...ALL_PLAYER_TOOLBAR_ITEMS],
  playerToolbarHidden: [...DEFAULT_PLAYER_TOOLBAR_HIDDEN],
  customShortcuts: [],
  playerShortcutScope: "player-only",
  playerKeyBindings: { ...DEFAULT_PLAYER_KEY_BINDINGS },
  miniPlayerPos: null,
};

function normalizeOrder<T extends string>(raw: unknown, allowed: readonly T[]): T[] {
  const allowedSet = new Set<T>(allowed);
  const result: T[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string" && allowedSet.has(item as T) && !result.includes(item as T)) {
        result.push(item as T);
      }
    }
  }
  for (const fallback of allowed) {
    if (!result.includes(fallback)) {
      result.push(fallback);
    }
  }
  return result;
}

function normalizeHidden<T extends string>(
  raw: unknown,
  order: readonly T[],
  requireAtLeastOneVisible: boolean
): T[] {
  const allowedSet = new Set<T>(order);
  const hidden: T[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string" && allowedSet.has(item as T) && !hidden.includes(item as T)) {
        hidden.push(item as T);
      }
    }
  }
  if (requireAtLeastOneVisible && hidden.length >= order.length) {
    // 至少保留排在最前的 1 项可见
    const keepId = order[0];
    return hidden.filter((id) => id !== keepId);
  }
  return hidden;
}

export function normalizeMineTabId(raw?: string, fallback: MineTabId = "history"): MineTabId {
  if (raw === "toview" || raw === "watchlater") return "watchlater";
  if (raw === "messages" || raw === "message") return "message";
  if (raw === "history" || raw === "fav") return raw;
  return fallback;
}

export function normalizeUiPreferences(raw?: Partial<UiPreferences> | null): UiPreferences {
  const input = raw || {};
  const mappedMineOrder = Array.isArray(input.mineTabsOrder)
    ? input.mineTabsOrder.map((x) => normalizeMineTabId(x))
    : undefined;
  const mappedMineHidden = Array.isArray(input.mineHiddenTabs)
    ? input.mineHiddenTabs.map((x) => normalizeMineTabId(x))
    : undefined;

  const mineTabsOrder = normalizeOrder(mappedMineOrder, ALL_MINE_TABS);
  const mineHiddenTabs = normalizeHidden(mappedMineHidden, mineTabsOrder, true);

  const topNavOrder = normalizeOrder(input.topNavOrder, ALL_TOP_NAV_CHANNELS);
  const topNavHidden = normalizeHidden(input.topNavHidden, topNavOrder, true);
  const visibleTopNav = topNavOrder.filter((id) => !topNavHidden.includes(id));

  const rawDefault = input.defaultHomeChannel;
  const defaultHomeChannel: HomeSectionPage =
    rawDefault && ALL_TOP_NAV_CHANNELS.includes(rawDefault) && visibleTopNav.includes(rawDefault)
      ? rawDefault
      : visibleTopNav[0] || "home";

  const leftRailOrder = normalizeOrder(input.leftRailOrder, ALL_LEFT_RAIL_PAGES);
  const leftRailCompact = Boolean(input.leftRailCompact);

  const validDensities: GridDensityMode[] = ["auto", "5", "4", "3"];
  const gridDensity: GridDensityMode =
    input.gridDensity && validDensities.includes(input.gridDensity) ? input.gridDensity : "auto";

  const playerToolbarOrder = normalizeOrder(input.playerToolbarOrder, ALL_PLAYER_TOOLBAR_ITEMS);
  const playerToolbarHidden =
    input.playerToolbarHidden === undefined
      ? [...DEFAULT_PLAYER_TOOLBAR_HIDDEN]
      : normalizeHidden(input.playerToolbarHidden, playerToolbarOrder, false);

  const customShortcuts = normalizeCustomShortcuts(input.customShortcuts);
  const playerShortcutScope = normalizePlayerShortcutScope(input.playerShortcutScope);
  const playerKeyBindings = normalizePlayerKeyBindings(input.playerKeyBindings);
  const rawMiniPos = input.miniPlayerPos;
  const miniPlayerPos =
    rawMiniPos &&
    typeof rawMiniPos === "object" &&
    Number.isFinite(rawMiniPos.right) &&
    Number.isFinite(rawMiniPos.bottom)
      ? { right: Math.round(rawMiniPos.right), bottom: Math.round(rawMiniPos.bottom) }
      : null;

  return {
    mineTabsOrder,
    mineHiddenTabs,
    topNavOrder,
    topNavHidden,
    defaultHomeChannel,
    leftRailOrder,
    leftRailCompact,
    gridDensity,
    playerToolbarOrder,
    playerToolbarHidden,
    customShortcuts,
    playerShortcutScope,
    playerKeyBindings,
    miniPlayerPos,
  };
}

export function loadUiPreferencesFromStorage(): UiPreferences {
  if (typeof window === "undefined") {
    return structuredClone(DEFAULT_UI_PREFERENCES);
  }
  try {
    const raw = window.localStorage.getItem(UI_PREFS_STORAGE_KEY);
    if (raw) {
      return normalizeUiPreferences(JSON.parse(raw) as Partial<UiPreferences>);
    }
    // 尝试从 bilipure_pc_local_data_v2 读取兼容数据
    const localRaw = window.localStorage.getItem("bilipure_pc_local_data_v2");
    if (localRaw) {
      const parsed = JSON.parse(localRaw);
      if (parsed?.uiPreferences) {
        return normalizeUiPreferences(parsed.uiPreferences);
      }
    }
  } catch {
    // ignore
  }
  return structuredClone(DEFAULT_UI_PREFERENCES);
}

export function saveUiPreferencesToStorage(prefs: UiPreferences): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(UI_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
}

export function getGridColumnsClass(density: GridDensityMode): string {
  switch (density) {
    case "5":
      return "grid-cols-2 md:grid-cols-3 lg:grid-cols-5";
    case "4":
      return "grid-cols-2 md:grid-cols-3 lg:grid-cols-4";
    case "3":
      return "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3";
    case "auto":
    default:
      return "grid-cols-2 md:grid-cols-3 lg:grid-cols-4 min-[1380px]:grid-cols-5";
  }
}

export function moveOrderItem<T>(list: readonly T[], id: T, delta: -1 | 1): T[] {
  const idx = list.indexOf(id);
  if (idx < 0) return [...list];
  const targetIdx = idx + delta;
  if (targetIdx < 0 || targetIdx >= list.length) return [...list];
  const next = [...list];
  const [item] = next.splice(idx, 1);
  next.splice(targetIdx, 0, item);
  return next;
}

export function reorderByDrop<T>(list: readonly T[], dragId: T, targetId: T): T[] {
  if (dragId === targetId) return [...list];
  const fromIdx = list.indexOf(dragId);
  const toIdx = list.indexOf(targetId);
  if (fromIdx < 0 || toIdx < 0) return [...list];
  const next = [...list];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}
