import type { PlayerKeyBindings } from "../types/bilibili";
import {
  PLAYER_SHORTCUT_GROUP_LABELS,
  PLAYER_SHORTCUT_ITEMS,
  formatPlayerKeyDisplay,
  normalizePlayerKeyBindings,
  type PlayerShortcutGroup,
} from "./playerShortcuts";

export interface GlobalEfficiencyShortcutItem {
  id: string;
  label: string;
  desc: string;
  displayKey: string;
}

export interface PlayerShortcutCheatsheetItem {
  id: string;
  label: string;
  desc: string;
  rawKey: string;
  displayKey: string;
  isDisabled: boolean;
  isCustomized: boolean;
}

export interface PlayerShortcutCheatsheetSection {
  group: PlayerShortcutGroup;
  title: string;
  items: PlayerShortcutCheatsheetItem[];
}

export const GLOBAL_EFFICIENCY_SHORTCUTS: GlobalEfficiencyShortcutItem[] = [
  {
    id: "command-palette",
    label: "全局命令面板",
    desc: "快速跳转页面、设置项、笔记书签与直达链接",
    displayKey: "Ctrl + K",
  },
  {
    id: "close-tab",
    label: "关闭当前标签页",
    desc: "关闭当前激活的标签页",
    displayKey: "Ctrl + W",
  },
  {
    id: "reopen-tab",
    label: "恢复关闭标签页",
    desc: "重新打开最近关闭的标签页",
    displayKey: "Ctrl + Shift + T",
  },
  {
    id: "switch-tab",
    label: "切换标签页",
    desc: "在已打开标签页间循环前后切换",
    displayKey: "Ctrl + Tab / Shift + Tab",
  },
  {
    id: "focus-mode",
    label: "专注学习模式",
    desc: "一键隐藏推荐流、热搜与评论干扰",
    displayKey: "Alt + F",
  },
  {
    id: "cheatsheet",
    label: "快捷键速查浮层",
    desc: "随时呼出或关闭当前快捷键一览",
    displayKey: "?",
  },
];

const GROUP_ORDER: PlayerShortcutGroup[] = ["playback", "display", "rate", "assist"];

/**
 * 动态读取用户当前播放器键位配置并按四大功能分组输出速查表数据。
 */
export function buildPlayerShortcutCheatsheetSections(
  bindings?: Partial<PlayerKeyBindings>
): PlayerShortcutCheatsheetSection[] {
  const normalized = normalizePlayerKeyBindings(bindings);
  return GROUP_ORDER.map((group) => {
    const items = PLAYER_SHORTCUT_ITEMS.filter((item) => item.group === group).map((item) => {
      const rawKey = normalized[item.id] ?? "";
      return {
        id: item.id,
        label: item.label,
        desc: item.desc,
        rawKey,
        displayKey: formatPlayerKeyDisplay(rawKey),
        isDisabled: !rawKey,
        isCustomized: rawKey !== item.defaultKey,
      };
    });
    return {
      group,
      title: PLAYER_SHORTCUT_GROUP_LABELS[group],
      items,
    };
  });
}
