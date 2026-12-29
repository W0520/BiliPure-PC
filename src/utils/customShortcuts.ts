import type {
  CustomShortcutIconId,
  CustomShortcutItem,
  CustomShortcutTargetType,
  RouteEntry,
} from "../types/bilibili";
import { parseBiliVideoInput } from "./format";

export const MAX_CUSTOM_SHORTCUTS = 20;
export const RESERVED_HOTKEYS = new Set(["Alt+F", "Ctrl+K", "Ctrl+W", "Ctrl+Shift+T"]);

export const CUSTOM_SHORTCUT_ICON_IDS: CustomShortcutIconId[] = [
  "star",
  "heart",
  "bookmark",
  "compass",
  "flame",
  "tv",
  "clock",
  "user",
  "search",
  "play",
  "sparkles",
  "zap",
  "folder",
];

export const CUSTOM_SHORTCUT_ICON_LABELS: Record<CustomShortcutIconId, string> = {
  star: "星标",
  heart: "喜欢",
  bookmark: "书签",
  compass: "探索",
  flame: "热门",
  tv: "番剧",
  clock: "时间",
  user: "用户",
  search: "搜索",
  play: "播放",
  sparkles: "精选",
  zap: "闪电",
  folder: "文件夹",
};

export interface CustomShortcutRouteOption {
  value: string;
  label: string;
  desc: string;
}

export const CUSTOM_SHORTCUT_ROUTE_OPTIONS: CustomShortcutRouteOption[] = [
  { value: "home", label: "推荐首页", desc: "返回首页推荐流" },
  { value: "popular", label: "全站热门", desc: "浏览全站热门与排行榜" },
  { value: "anime", label: "追番", desc: "打开番剧与国创频道" },
  { value: "cinema", label: "影视", desc: "打开电影/纪录片/电视剧频道" },
  { value: "live", label: "纯净直播", desc: "关注开播列表与直播间直达" },
  { value: "dynamic", label: "关注动态", desc: "查看已关注 UP 主的最新动态" },
  { value: "mine:history", label: "历史记录", desc: "打开个人中心历史记录" },
  { value: "mine:fav", label: "我的收藏夹", desc: "打开个人中心收藏夹" },
  { value: "mine:watchlater", label: "稍后再看", desc: "打开个人中心稍后再看列表" },
  { value: "mine:message", label: "消息中心", desc: "打开回复、@与点赞消息" },
  { value: "downloads", label: "离线缓存", desc: "打开离线下载与已缓存视频" },
  { value: "my-space", label: "我的空间", desc: "直达当前登录账号的主页空间" },
  { value: "settings", label: "应用设置", desc: "打开应用设置页" },
  { value: "settings:shortcuts", label: "快捷方式设置", desc: "直达个性化快捷方式管理" },
];

export const CUSTOM_SHORTCUT_PRESETS: Array<Omit<CustomShortcutItem, "id">> = [
  {
    label: "稍后再看",
    icon: "clock",
    targetType: "route",
    targetValue: "mine:watchlater",
    hotkey: "",
    openInNewTab: false,
    enabled: true,
  },
  {
    label: "我的收藏",
    icon: "folder",
    targetType: "route",
    targetValue: "mine:fav",
    hotkey: "",
    openInNewTab: false,
    enabled: true,
  },
  {
    label: "观看历史",
    icon: "bookmark",
    targetType: "route",
    targetValue: "mine:history",
    hotkey: "",
    openInNewTab: false,
    enabled: true,
  },
  {
    label: "全站热门",
    icon: "flame",
    targetType: "route",
    targetValue: "popular",
    hotkey: "",
    openInNewTab: false,
    enabled: true,
  },
  {
    label: "追番频道",
    icon: "tv",
    targetType: "route",
    targetValue: "anime",
    hotkey: "",
    openInNewTab: false,
    enabled: true,
  },
  {
    label: "我的空间",
    icon: "user",
    targetType: "route",
    targetValue: "my-space",
    hotkey: "",
    openInNewTab: false,
    enabled: true,
  },
  {
    label: "关注动态",
    icon: "compass",
    targetType: "route",
    targetValue: "dynamic",
    hotkey: "",
    openInNewTab: false,
    enabled: true,
  },
];

const VALID_TARGET_TYPES = new Set<CustomShortcutTargetType>([
  "route",
  "up",
  "search",
  "video",
]);

const VALID_ICONS = new Set<CustomShortcutIconId>(CUSTOM_SHORTCUT_ICON_IDS);

const VALID_ROUTES = new Set(CUSTOM_SHORTCUT_ROUTE_OPTIONS.map((o) => o.value));

const MODIFIER_KEYS = new Set(["Control", "Alt", "Shift", "Meta"]);

function normalizeKeyToken(rawKey: string): string | null {
  const key = rawKey.trim();
  if (!key || MODIFIER_KEYS.has(key)) return null;
  if (key === " ") return "Space";
  if (key.length === 1) {
    if (/^[a-z0-9]$/i.test(key)) return key.toUpperCase();
    return key;
  }
  const lower = key.toLowerCase();
  if (/^f([1-9]|1[0-2])$/.test(lower)) return lower.toUpperCase();
  const specialMap: Record<string, string> = {
    arrowup: "ArrowUp",
    arrowdown: "ArrowDown",
    arrowleft: "ArrowLeft",
    arrowright: "ArrowRight",
    enter: "Enter",
    escape: "Escape",
    esc: "Escape",
    tab: "Tab",
    backspace: "Backspace",
    delete: "Delete",
    home: "Home",
    end: "End",
    pageup: "PageUp",
    pagedown: "PageDown",
    space: "Space",
    spacebar: "Space",
  };
  return specialMap[lower] || null;
}

/**
 * 将快捷键字符串规范化为 `Ctrl+Alt+Shift+Key` 形式。
 * 强制要求至少包含 Ctrl / Alt / Meta 修饰键，防止劫持单键输入与播放器快捷键。
 */
export function normalizeHotkeyString(raw?: unknown): string {
  if (typeof raw !== "string") return "";
  const parts = raw
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length < 2) return "";

  let hasCtrl = false;
  let hasAlt = false;
  let hasShift = false;
  let mainKey: string | null = null;

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === "ctrl" || lower === "control" || lower === "meta" || lower === "cmd") {
      hasCtrl = true;
    } else if (lower === "alt" || lower === "option") {
      hasAlt = true;
    } else if (lower === "shift") {
      hasShift = true;
    } else if (!mainKey) {
      mainKey = normalizeKeyToken(part);
    } else {
      return "";
    }
  }

  if (!mainKey || (!hasCtrl && !hasAlt)) return "";

  const tokens: string[] = [];
  if (hasCtrl) tokens.push("Ctrl");
  if (hasAlt) tokens.push("Alt");
  if (hasShift) tokens.push("Shift");
  tokens.push(mainKey);
  return tokens.join("+");
}

/** 从键盘事件生成标准化快捷键字符串；不满足修饰键约束时返回 null。 */
export function formatHotkeyFromEvent(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">): string | null {
  const key = normalizeKeyToken(e.key);
  if (!key) return null;
  const hasCtrl = Boolean(e.ctrlKey || e.metaKey);
  const hasAlt = Boolean(e.altKey);
  if (!hasCtrl && !hasAlt) return null;

  const tokens: string[] = [];
  if (hasCtrl) tokens.push("Ctrl");
  if (hasAlt) tokens.push("Alt");
  if (e.shiftKey) tokens.push("Shift");
  tokens.push(key);
  return tokens.join("+");
}

/** 判断键盘事件是否精准匹配配置的快捷键字符串。 */
export function matchShortcutHotkey(
  e: Pick<KeyboardEvent, "key" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">,
  hotkey?: string
): boolean {
  const expected = normalizeHotkeyString(hotkey);
  if (!expected) return false;
  const actual = formatHotkeyFromEvent(e);
  return actual !== null && actual === expected;
}

/** 从纯数字或 UP 主空间链接中提取 UID。 */
export function parseUpMidInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{1,16}$/.test(trimmed)) {
    const n = Number(trimmed);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  const match = trimmed.match(/space\.bilibili\.com\/(\d{1,16})/i);
  if (match) {
    const n = Number(match[1]);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  return null;
}

/** 归一化自定义快捷方式列表（去重、字段裁剪、非法项过滤、上限 20 条）。 */
export function normalizeCustomShortcuts(raw: unknown): CustomShortcutItem[] {
  if (!Array.isArray(raw)) return [];
  const seenIds = new Set<string>();
  const result: CustomShortcutItem[] = [];

  for (let i = 0; i < raw.length; i++) {
    if (result.length >= MAX_CUSTOM_SHORTCUTS) break;
    const item = raw[i];
    if (!item || typeof item !== "object") continue;

    const record = item as Partial<CustomShortcutItem>;
    const rawLabel = typeof record.label === "string" ? record.label.trim() : "";
    const label = rawLabel.slice(0, 24);
    if (!label) continue;

    const rawType = typeof record.targetType === "string" ? record.targetType.trim() : "route";
    const targetType: CustomShortcutTargetType = VALID_TARGET_TYPES.has(
      rawType as CustomShortcutTargetType
    )
      ? (rawType as CustomShortcutTargetType)
      : "route";

    const rawValue = typeof record.targetValue === "string" ? record.targetValue.trim() : "";
    let targetValue = rawValue.slice(0, 240);

    if (targetType === "route") {
      if (!VALID_ROUTES.has(targetValue)) {
        continue;
      }
    } else if (targetType === "up") {
      const mid = parseUpMidInput(targetValue);
      if (!mid) continue;
      targetValue = String(mid);
    } else if (targetType === "search") {
      if (!targetValue) continue;
    } else if (targetType === "video") {
      if (!parseBiliVideoInput(targetValue)) continue;
    }

    const rawIcon = typeof record.icon === "string" ? record.icon.trim() : "star";
    const icon: CustomShortcutIconId = VALID_ICONS.has(rawIcon as CustomShortcutIconId)
      ? (rawIcon as CustomShortcutIconId)
      : "star";

    const rawId = typeof record.id === "string" ? record.id.trim() : "";
    let id = rawId.slice(0, 64) || `sc-${i + 1}-${targetType}`;
    while (seenIds.has(id)) {
      id = `${id}-${seenIds.size + 1}`;
    }
    seenIds.add(id);

    result.push({
      id,
      label,
      icon,
      targetType,
      targetValue,
      hotkey: normalizeHotkeyString(record.hotkey),
      openInNewTab: Boolean(record.openInNewTab),
      enabled: record.enabled !== false,
    });
  }

  return result;
}

/** 将自定义快捷方式解析为应用内路由；需要登录但未登录时返回 null。 */
export function resolveCustomShortcutRoute(
  item: Pick<CustomShortcutItem, "label" | "targetType" | "targetValue">,
  currentUserMid?: number
): RouteEntry | null {
  const value = item.targetValue.trim();
  const title = item.label.trim() || undefined;

  if (item.targetType === "route") {
    switch (value) {
      case "home":
        return { page: "home", title: "推荐首页" };
      case "popular":
        return { page: "popular", title: "全站热门" };
      case "anime":
        return { page: "anime", title: "追番" };
      case "cinema":
        return { page: "cinema", title: "影视" };
      case "live":
        return { page: "live", title: "纯净直播" };
      case "dynamic":
        return { page: "dynamic", title: "关注动态" };
      case "mine:history":
        return { page: "mine", mineTab: "history", title: "个人中心" };
      case "mine:fav":
        return { page: "mine", mineTab: "fav", title: "个人中心" };
      case "mine:watchlater":
        return { page: "mine", mineTab: "watchlater", title: "个人中心" };
      case "mine:message":
        return { page: "mine", mineTab: "message", title: "个人中心" };
      case "downloads":
        return { page: "downloads", title: "离线缓存" };
      case "my-space":
        if (!currentUserMid || currentUserMid <= 0) return null;
        return { page: "space", mid: currentUserMid, spaceTab: "videos", title: "我的空间" };
      case "settings":
        return { page: "settings", title: "应用设置" };
      case "settings:shortcuts":
        return { page: "settings", settingsSection: "shortcuts", title: "应用设置" };
      default:
        return null;
    }
  }

  if (item.targetType === "up") {
    const mid = parseUpMidInput(value);
    if (!mid) return null;
    return { page: "space", mid, spaceTab: "videos", title };
  }

  if (item.targetType === "search") {
    if (!value) return null;
    return { page: "search", keyword: value, title: title || `搜索：${value}` };
  }

  if (item.targetType === "video") {
    const parsed = parseBiliVideoInput(value);
    if (!parsed) return null;
    if (parsed.epId || parsed.seasonId) {
      return { page: "bangumi", seasonId: parsed.seasonId, epId: parsed.epId, title };
    }
    return { page: "video", bvid: parsed.bvid || `av${parsed.aid}`, title };
  }

  return null;
}

export function describeCustomShortcutTarget(
  item: Pick<CustomShortcutItem, "targetType" | "targetValue">
): string {
  if (item.targetType === "route") {
    const found = CUSTOM_SHORTCUT_ROUTE_OPTIONS.find((o) => o.value === item.targetValue);
    return found ? `页面 · ${found.label}` : `页面 · ${item.targetValue}`;
  }
  if (item.targetType === "up") {
    return `UP 主 · UID ${item.targetValue}`;
  }
  if (item.targetType === "search") {
    return `搜索 · ${item.targetValue}`;
  }
  return `直达 · ${item.targetValue}`;
}

export function createShortcutId(): string {
  return `sc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}
