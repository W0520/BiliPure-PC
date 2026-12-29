import type {
  CustomShortcutItem,
  LocalFavFolder,
  LocalVideoItem,
  RouteEntry,
  VideoNoteRecord,
} from "../types/bilibili";
import { extractB23ShortUrl, parseBiliVideoInput, type ParsedBiliVideoTarget } from "./format";
import { SETTINGS_MENU_GROUPS } from "./settingsMenu";
import { formatTxtTimestamp } from "./transcriptExport";

export type CommandPaletteGroupId = "direct" | "page" | "settings" | "notes" | "local" | "search";

export interface CommandPaletteItem {
  id: string;
  groupId: CommandPaletteGroupId;
  title: string;
  subtitle?: string;
  badge?: string;
  route?: RouteEntry;
  action?: "open-shortcut-cheatsheet";
  customShortcut?: CustomShortcutItem;
  directTarget?: {
    kind: "b23" | "direct";
    shortUrl?: string;
    parsed?: ParsedBiliVideoTarget;
  };
  searchKeyword?: string;
  score: number;
}

export interface CommandPaletteGroup {
  id: CommandPaletteGroupId;
  label: string;
  items: CommandPaletteItem[];
}

export interface BuildCommandPaletteInput {
  query: string;
  customShortcuts: CustomShortcutItem[];
  localHistory: LocalVideoItem[];
  localFolders: LocalFavFolder[];
  videoNotes?: VideoNoteRecord[];
  userMid?: number;
}

interface BuiltinPageEntry {
  id: string;
  title: string;
  subtitle: string;
  route: RouteEntry;
  keywords: string[];
}

const BUILTIN_PAGES: BuiltinPageEntry[] = [
  { id: "page-home", title: "推荐首页", subtitle: "首页个性推荐流", route: { page: "home" }, keywords: ["home", "sy", "推荐", "首页"] },
  { id: "page-popular", title: "全站热门", subtitle: "综合热门、排行榜与每周必看", route: { page: "popular" }, keywords: ["popular", "hot", "rm", "热门", "排行"] },
  { id: "page-anime", title: "追番", subtitle: "番剧与国创频道", route: { page: "anime" }, keywords: ["anime", "bangumi", "zf", "追番", "番剧", "国创"] },
  { id: "page-cinema", title: "影视", subtitle: "电影、电视剧与纪录片", route: { page: "cinema" }, keywords: ["cinema", "movie", "ys", "影视", "电影", "纪录片"] },
  { id: "page-live", title: "纯净直播", subtitle: "关注开播列表与直播间直达（零礼物纯净模式）", route: { page: "live" }, keywords: ["live", "zb", "直播", "开播", "纯净直播"] },
  { id: "page-dynamic", title: "关注动态", subtitle: "已关注 UP 主最新动态", route: { page: "dynamic" }, keywords: ["dynamic", "dt", "动态", "关注"] },
  { id: "page-mine", title: "我的", subtitle: "个人中心总览", route: { page: "mine" }, keywords: ["mine", "wd", "我的", "个人中心"] },
  { id: "page-history", title: "观看历史", subtitle: "本地历史与云端历史双源切换", route: { page: "mine", mineTab: "history" }, keywords: ["history", "ls", "历史", "观看历史", "记录"] },
  { id: "page-fav", title: "我的收藏夹", subtitle: "本地与云端收藏夹", route: { page: "mine", mineTab: "fav" }, keywords: ["fav", "sc", "收藏", "收藏夹"] },
  { id: "page-watchlater", title: "稍后再看", subtitle: "云端稍后再看列表", route: { page: "mine", mineTab: "watchlater" }, keywords: ["watchlater", "toview", "shzk", "稍后再看"] },
  { id: "page-message", title: "消息中心", subtitle: "回复、@我、点赞与系统通知", route: { page: "mine", mineTab: "message" }, keywords: ["message", "msg", "xx", "消息", "通知"] },
  { id: "page-downloads", title: "离线缓存", subtitle: "离线下载管理与本地缓存连播", route: { page: "downloads" }, keywords: ["downloads", "offline", "lx", "离线", "下载", "缓存"] },
  { id: "page-notes", title: "笔记书签", subtitle: "查看与导出全部视频时间轴笔记", route: { page: "mine", mineTab: "notes" }, keywords: ["notes", "bookmark", "bj", "sq", "笔记", "书签"] },
  { id: "page-settings", title: "应用设置", subtitle: "主题、解码、AI 与净化中心", route: { page: "settings" }, keywords: ["settings", "sz", "设置", "偏好"] },
];

function computeMatchScore(fields: string[], tokens: string[]): number {
  if (tokens.length === 0) return 1;
  const haystacks = fields.map((f) => f.toLowerCase());
  const joined = haystacks.join(" ");
  let total = 0;

  for (const token of tokens) {
    if (!token) continue;
    let best = 0;
    for (let i = 0; i < haystacks.length; i++) {
      const h = haystacks[i];
      if (!h) continue;
      if (h === token) {
        best = Math.max(best, i === 0 ? 120 : 80);
      } else if (h.startsWith(token)) {
        best = Math.max(best, i === 0 ? 90 : 55);
      } else if (h.includes(token)) {
        best = Math.max(best, i === 0 ? 60 : 30);
      }
    }
    if (best === 0 && !joined.includes(token)) {
      return 0;
    }
    total += best;
  }
  return total;
}

/**
 * 构建 Ctrl+K 全局命令面板的 5 类分组检索结果。
 */
export function buildCommandPaletteGroups(
  input: BuildCommandPaletteInput
): CommandPaletteGroup[] {
  const rawQuery = input.query.trim();
  const tokens = rawQuery
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const groups: CommandPaletteGroup[] = [];

  // 1. 直达视频 / 链接（命中 BV / av / ep / ss / b23.tv 时绝对置顶）
  if (rawQuery) {
    const shortUrl = extractB23ShortUrl(rawQuery);
    const parsed = parseBiliVideoInput(rawQuery);
    if (shortUrl) {
      groups.push({
        id: "direct",
        label: "直达视频 / 链接",
        items: [
          {
            id: "direct-b23",
            groupId: "direct",
            title: "立即打开播放",
            subtitle: `解析短链：${shortUrl.replace(/^https:\/\//i, "")}`,
            badge: "b23.tv",
            directTarget: { kind: "b23", shortUrl },
            score: 1000,
          },
        ],
      });
    } else if (parsed) {
      const desc = parsed.liveRoomId
        ? `直播间 ${parsed.liveRoomId}`
        : parsed.bvid
        ? parsed.bvid
        : parsed.epId
        ? `ep${parsed.epId}`
        : parsed.seasonId
        ? `ss${parsed.seasonId}`
        : `av${parsed.aid}`;
      groups.push({
        id: "direct",
        label: parsed.liveRoomId ? "直达直播间" : "直达视频 / 链接",
        items: [
          {
            id: `direct-${parsed.liveRoomId ? `live-${parsed.liveRoomId}` : desc}`,
            groupId: "direct",
            title: parsed.liveRoomId ? "立即进入直播间" : "立即打开播放",
            subtitle: `识别目标：${desc}`,
            badge: parsed.liveRoomId ? "直播" : parsed.epId || parsed.seasonId ? "番剧" : "视频",
            directTarget: { kind: "direct", parsed },
            score: 1000,
          },
        ],
      });
    }
  }

  // 2. 页面与自定义快捷方式
  const pageItems: CommandPaletteItem[] = [];
  const cheatsheetScore = computeMatchScore(
    [
      "查看全部快捷键速查 (?)",
      "动态浏览当前播放、弹幕、书签与全局效率快捷键",
      "shortcut",
      "shortcuts",
      "hotkey",
      "cheatsheet",
      "kjj",
      "?",
      "快捷键",
      "热键",
      "速查",
      "键位",
    ],
    tokens
  );
  if (cheatsheetScore > 0) {
    pageItems.push({
      id: "action-shortcut-cheatsheet",
      groupId: "page",
      title: "查看全部快捷键速查 (?)",
      subtitle: "动态浏览当前播放、弹幕、书签与全局效率快捷键",
      badge: "?",
      action: "open-shortcut-cheatsheet",
      score: cheatsheetScore + (tokens.length > 0 ? 10 : 0),
    });
  }
  for (const p of BUILTIN_PAGES) {
    const score = computeMatchScore([p.title, p.subtitle, ...p.keywords], tokens);
    if (score > 0) {
      pageItems.push({
        id: p.id,
        groupId: "page",
        title: p.title,
        subtitle: p.subtitle,
        badge: "页面",
        route: p.route,
        score,
      });
    }
  }

  for (const sc of input.customShortcuts || []) {
    if (!sc.enabled) continue;
    const score = computeMatchScore(
      [sc.label, sc.targetValue, sc.hotkey || "", sc.targetType, "快捷方式"],
      tokens
    );
    if (score > 0) {
      pageItems.push({
        id: `shortcut-${sc.id}`,
        groupId: "page",
        title: sc.label,
        subtitle: `自定义快捷方式 · ${sc.targetValue}`,
        badge: sc.hotkey || "快捷",
        customShortcut: sc,
        score: score + (tokens.length > 0 ? 5 : 0),
      });
    }
  }

  pageItems.sort((a, b) => b.score - a.score);
  const limitedPages = tokens.length === 0 ? pageItems.slice(0, 8) : pageItems.slice(0, 10);
  if (limitedPages.length > 0) {
    groups.push({
      id: "page",
      label: "页面与快捷方式",
      items: limitedPages,
    });
  }

  // 3. 设置直达（完整覆盖 settingsMenu.ts 全部 13 个二级设置项）
  const settingItems: CommandPaletteItem[] = [];
  for (const grp of SETTINGS_MENU_GROUPS) {
    for (const item of grp.items) {
      const score = computeMatchScore(
        [item.label, item.desc, ...item.keywords, grp.label, item.id],
        tokens
      );
      if (score > 0) {
        settingItems.push({
          id: `setting-${item.id}`,
          groupId: "settings",
          title: item.label,
          subtitle: `${grp.label} · ${item.desc}`,
          badge: "设置",
          route: { page: "settings", settingsSection: item.id, title: `设置 · ${item.label}` },
          score,
        });
      }
    }
  }
  settingItems.sort((a, b) => b.score - a.score);
  const limitedSettings = tokens.length === 0 ? settingItems.slice(0, 6) : settingItems;
  if (limitedSettings.length > 0) {
    groups.push({
      id: "settings",
      label: "设置直达",
      items: limitedSettings,
    });
  }

  // 4. 笔记书签（匹配内容、视频标题、UP 主、BV 号与时间戳，直达对应秒）
  const noteItems: CommandPaletteItem[] = [];
  for (const note of input.videoNotes || []) {
    if (!note || !note.bvid) continue;
    const ts = formatTxtTimestamp(note.timeSec);
    const snippet = (note.content || "").trim() || "时间书签";
    const score = computeMatchScore(
      [snippet, note.videoTitle, note.ownerName, note.bvid, ts, "笔记", "书签"],
      tokens
    );
    if (score > 0) {
      noteItems.push({
        id: `note-${note.id}`,
        groupId: "notes",
        title: `[${ts}] ${snippet}`,
        subtitle: `${note.videoTitle || note.bvid}${note.ownerName ? ` · ${note.ownerName}` : ""}`,
        badge: note.page > 1 ? `P${note.page}` : "书签",
        route: {
          page: "video",
          bvid: note.bvid,
          cid: note.cid > 0 ? note.cid : undefined,
          pageNumber: note.page >= 1 ? note.page : 1,
          initialTime: note.timeSec,
          title: note.videoTitle || note.bvid,
        },
        score: score + (tokens.length > 0 ? 4 : 0),
      });
    }
  }
  noteItems.sort((a, b) => b.score - a.score);
  const limitedNotes = tokens.length === 0 ? noteItems.slice(0, 5) : noteItems.slice(0, 8);
  if (limitedNotes.length > 0) {
    groups.push({
      id: "notes",
      label: "笔记书签",
      items: limitedNotes,
    });
  }

  // 5. 本地历史与本地收藏夹（按 bvid 去重，最多 8 条）
  const seenBvids = new Set<string>();
  const localItems: CommandPaletteItem[] = [];

  for (const h of input.localHistory || []) {
    if (!h.bvid || seenBvids.has(h.bvid)) continue;
    const score = computeMatchScore([h.title, h.ownerName, h.bvid], tokens);
    if (score > 0) {
      seenBvids.add(h.bvid);
      localItems.push({
        id: `local-history-${h.bvid}`,
        groupId: "local",
        title: h.title,
        subtitle: `${h.ownerName || "未知 UP 主"} · ${h.bvid}`,
        badge: "本地历史",
        route: { page: "video", bvid: h.bvid, cid: h.cid, title: h.title },
        score: score + 2,
      });
    }
  }

  for (const folder of input.localFolders || []) {
    for (const v of folder.items || []) {
      if (!v.bvid || seenBvids.has(v.bvid)) continue;
      const score = computeMatchScore([v.title, v.ownerName, v.bvid, folder.title], tokens);
      if (score > 0) {
        seenBvids.add(v.bvid);
        localItems.push({
          id: `local-fav-${folder.id}-${v.bvid}`,
          groupId: "local",
          title: v.title,
          subtitle: `${v.ownerName || "未知 UP 主"} · ${v.bvid}`,
          badge: `收藏夹 · ${folder.title}`,
          route: { page: "video", bvid: v.bvid, cid: v.cid, title: v.title },
          score,
        });
      }
    }
  }

  localItems.sort((a, b) => b.score - a.score);
  const limitedLocal = localItems.slice(0, 8);
  if (limitedLocal.length > 0) {
    groups.push({
      id: "local",
      label: "本地历史与收藏",
      items: limitedLocal,
    });
  }

  // 5. 全站搜索兜底
  if (rawQuery) {
    groups.push({
      id: "search",
      label: "全站搜索",
      items: [
        {
          id: "search-fallback",
          groupId: "search",
          title: `全站搜索 “${rawQuery}”`,
          subtitle: "回车直接跳转到搜索结果页",
          badge: "搜索",
          searchKeyword: rawQuery,
          score: 1,
        },
      ],
    });
  }

  return groups;
}
