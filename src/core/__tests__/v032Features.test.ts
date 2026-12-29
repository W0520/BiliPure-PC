import { describe, expect, it } from "vitest";
import {
  MAX_CUSTOM_SHORTCUTS,
  formatHotkeyFromEvent,
  matchShortcutHotkey,
  normalizeCustomShortcuts,
  normalizeHotkeyString,
  parseUpMidInput,
  resolveCustomShortcutRoute,
} from "../../utils/customShortcuts";
import {
  ALL_SETTINGS_SECTION_IDS,
  SETTINGS_MENU_GROUPS,
  filterSettingsMenuGroups,
  findSettingsGroupBySection,
  findSettingsItemBySection,
  normalizeSettingsSectionId,
} from "../../utils/settingsMenu";
import {
  DEFAULT_PLAYER_KEY_BINDINGS,
  formatPlayerKeyDisplay,
  formatPlayerKeyFromEvent,
  matchPlayerKeyEvent,
  normalizePlayerKeyBindings,
  normalizePlayerKeySpec,
  normalizePlayerShortcutScope,
} from "../../utils/playerShortcuts";
import { normalizeUiPreferences } from "../../utils/uiPreferences";

describe("v0.3.2 customShortcuts 工具函数", () => {
  it("normalizeCustomShortcuts 应过滤非法项、去重 ID、裁剪字段并限制上限", () => {
    const raw = [
      null,
      { id: "a", label: "   ", targetType: "route", targetValue: "home" },
      { id: "b", label: "非法路由", targetType: "route", targetValue: "not-exist" },
      { id: "c", label: "非法UP", targetType: "up", targetValue: "abc" },
      {
        id: "dup",
        label: "  一个非常非常非常非常非常非常非常长的名称123456  ",
        icon: "invalid-icon",
        targetType: "up",
        targetValue: "https://space.bilibili.com/546195",
        hotkey: "shift + alt + 1",
        openInNewTab: true,
        enabled: true,
      },
      {
        id: "dup",
        label: "我的收藏",
        icon: "folder",
        targetType: "route",
        targetValue: "mine:fav",
        hotkey: "a", // 无修饰键，应被清空
        enabled: false,
      },
    ];

    const normalized = normalizeCustomShortcuts(raw);
    expect(normalized).toHaveLength(2);
    expect(normalized[0].label.length).toBeLessThanOrEqual(24);
    expect(normalized[0].icon).toBe("star");
    expect(normalized[0].targetValue).toBe("546195");
    expect(normalized[0].hotkey).toBe("Alt+Shift+1");
    expect(normalized[0].openInNewTab).toBe(true);
    expect(normalized[0].enabled).toBe(true);

    expect(normalized[1].id).not.toBe(normalized[0].id);
    expect(normalized[1].hotkey).toBe("");
    expect(normalized[1].enabled).toBe(false);

    const overflow = Array.from({ length: 30 }, (_, idx) => ({
      id: `item-${idx}`,
      label: `快捷${idx}`,
      targetType: "search",
      targetValue: `关键词${idx}`,
    }));
    expect(normalizeCustomShortcuts(overflow)).toHaveLength(MAX_CUSTOM_SHORTCUTS);
  });

  it("normalizeUiPreferences 对旧版缺失 customShortcuts 字段平滑兼容", () => {
    const prefs = normalizeUiPreferences({});
    expect(prefs.customShortcuts).toEqual([]);
  });

  it("parseUpMidInput 支持纯数字与空间 URL", () => {
    expect(parseUpMidInput("546195")).toBe(546195);
    expect(parseUpMidInput("https://space.bilibili.com/12345678?spm_id_from=333")).toBe(12345678);
    expect(parseUpMidInput("0")).toBeNull();
    expect(parseUpMidInput("invalid")).toBeNull();
  });

  it("resolveCustomShortcutRoute 正确解析 route / up / search / video 四种目标", () => {
    expect(
      resolveCustomShortcutRoute({ label: "稍后再看", targetType: "route", targetValue: "mine:watchlater" })
    ).toEqual({ page: "mine", mineTab: "watchlater", title: "个人中心" });

    expect(
      resolveCustomShortcutRoute({ label: "快捷方式", targetType: "route", targetValue: "settings:shortcuts" })
    ).toEqual({ page: "settings", settingsSection: "shortcuts", title: "应用设置" });

    expect(
      resolveCustomShortcutRoute({ label: "我的空间", targetType: "route", targetValue: "my-space" })
    ).toBeNull();
    expect(
      resolveCustomShortcutRoute({ label: "我的空间", targetType: "route", targetValue: "my-space" }, 888)
    ).toEqual({ page: "space", mid: 888, spaceTab: "videos", title: "我的空间" });

    expect(
      resolveCustomShortcutRoute({ label: "常用UP", targetType: "up", targetValue: "546195" })
    ).toEqual({ page: "space", mid: 546195, spaceTab: "videos", title: "常用UP" });

    expect(
      resolveCustomShortcutRoute({ label: "搜Rust", targetType: "search", targetValue: "Rust 教程" })
    ).toEqual({ page: "search", keyword: "Rust 教程", title: "搜Rust" });

    expect(
      resolveCustomShortcutRoute({ label: "视频", targetType: "video", targetValue: "BV1xx411c7mD" })
    ).toEqual({ page: "video", bvid: "BV1xx411c7mD", title: "视频" });

    expect(
      resolveCustomShortcutRoute({ label: "番剧", targetType: "video", targetValue: "ep12345" })
    ).toEqual({ page: "bangumi", epId: 12345, seasonId: undefined, title: "番剧" });
  });

  it("formatHotkeyFromEvent 与 matchShortcutHotkey 强制要求修饰键且大小写规范化", () => {
    expect(normalizeHotkeyString("ctrl+shift+k")).toBe("Ctrl+Shift+K");
    expect(normalizeHotkeyString("k")).toBe("");
    expect(normalizeHotkeyString("Shift+K")).toBe("");

    expect(
      formatHotkeyFromEvent({ key: "k", ctrlKey: true, altKey: false, shiftKey: true, metaKey: false })
    ).toBe("Ctrl+Shift+K");
    expect(
      formatHotkeyFromEvent({ key: "k", ctrlKey: false, altKey: false, shiftKey: true, metaKey: false })
    ).toBeNull();
    expect(
      formatHotkeyFromEvent({ key: "Control", ctrlKey: true, altKey: false, shiftKey: false, metaKey: false })
    ).toBeNull();

    expect(
      matchShortcutHotkey(
        { key: "1", ctrlKey: false, altKey: true, shiftKey: false, metaKey: false },
        "alt+1"
      )
    ).toBe(true);
    expect(
      matchShortcutHotkey(
        { key: "2", ctrlKey: false, altKey: true, shiftKey: false, metaKey: false },
        "Alt+1"
      )
    ).toBe(false);
  });
});

describe("v0.3.2 多级设置菜单元数据与检索", () => {
  it("包含 5 个一级分组与 13 个唯一二级子菜单", () => {
    expect(SETTINGS_MENU_GROUPS).toHaveLength(5);
    expect(ALL_SETTINGS_SECTION_IDS).toHaveLength(13);
    expect(new Set(ALL_SETTINGS_SECTION_IDS).size).toBe(13);
  });

  it("normalizeSettingsSectionId 与 lookup 函数正常工作", () => {
    expect(normalizeSettingsSectionId("shortcuts")).toBe("shortcuts");
    expect(normalizeSettingsSectionId("unknown")).toBe("appearance");
    expect(findSettingsGroupBySection("shortcuts").id).toBe("general");
    expect(findSettingsItemBySection("ai-translate").label).toContain("AI 接口配置");
  });

  it("filterSettingsMenuGroups 支持按组名、子菜单名和关键词过滤", () => {
    expect(filterSettingsMenuGroups("")).toHaveLength(5);
    const hitShortcut = filterSettingsMenuGroups("热键");
    expect(hitShortcut).toHaveLength(1);
    expect(hitShortcut[0].items.map((i) => i.id)).toContain("shortcuts");

    const hitAi = filterSettingsMenuGroups("AI 增强");
    expect(hitAi).toHaveLength(1);
    expect(hitAi[0].items).toHaveLength(2);

    const hitUpdate = filterSettingsMenuGroups("热更新");
    expect(hitUpdate).toHaveLength(1);
    expect(hitUpdate[0].items.map((i) => i.id)).toContain("update");

    expect(filterSettingsMenuGroups("肯定搜不到的关键词XYZ")).toHaveLength(0);
  });
});

describe("v0.3.2 playerShortcuts（默认 B 站官方 + 中文输入法兼容）", () => {
  it("默认按键严格遵循 B 站官方", () => {
    expect(DEFAULT_PLAYER_KEY_BINDINGS.togglePlay).toBe("Space");
    expect(DEFAULT_PLAYER_KEY_BINDINGS.prevPart).toBe("[");
    expect(DEFAULT_PLAYER_KEY_BINDINGS.nextPart).toBe("]");
    expect(DEFAULT_PLAYER_KEY_BINDINGS.seekBackward).toBe("ArrowLeft");
    expect(DEFAULT_PLAYER_KEY_BINDINGS.seekForward).toBe("ArrowRight");
    expect(DEFAULT_PLAYER_KEY_BINDINGS.volumeUp).toBe("ArrowUp");
    expect(DEFAULT_PLAYER_KEY_BINDINGS.volumeDown).toBe("ArrowDown");
    expect(DEFAULT_PLAYER_KEY_BINDINGS.toggleFullscreen).toBe("F");
    expect(DEFAULT_PLAYER_KEY_BINDINGS.toggleDanmaku).toBe("D");
  });

  it("优先按物理 code 解析，兼容中文输入法 【】 与字母键", () => {
    expect(
      formatPlayerKeyFromEvent({
        key: "【",
        code: "BracketLeft",
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        metaKey: false,
      })
    ).toBe("[");
    expect(
      formatPlayerKeyFromEvent({
        key: "】",
        code: "BracketRight",
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        metaKey: false,
      })
    ).toBe("]");
    expect(
      matchPlayerKeyEvent(
        {
          key: "【",
          code: "BracketLeft",
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
          metaKey: false,
        },
        "["
      )
    ).toBe(true);
    expect(
      matchPlayerKeyEvent(
        {
          key: " ",
          code: "Space",
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
          metaKey: false,
        },
        "Space"
      )
    ).toBe(true);
    expect(normalizePlayerKeySpec("【")).toBe("[");
    expect(normalizePlayerKeySpec("ctrl+shift+p")).toBe("Ctrl+Shift+P");
  });

  it("normalizePlayerKeyBindings 合并默认值并保留显式空串禁用项", () => {
    const merged = normalizePlayerKeyBindings({
      togglePlay: "K",
      prevPart: "",
      nextPart: "】",
      toggleDanmaku: "invalid-key-name",
    });
    expect(merged.togglePlay).toBe("K");
    expect(merged.prevPart).toBe("");
    expect(merged.nextPart).toBe("]");
    expect(merged.toggleDanmaku).toBe("D");
    expect(merged.toggleFullscreen).toBe("F");
  });

  it("normalizePlayerShortcutScope 与展示文本正确", () => {
    expect(normalizePlayerShortcutScope("desktop-global")).toBe("desktop-global");
    expect(normalizePlayerShortcutScope("other")).toBe("player-only");
    expect(formatPlayerKeyDisplay("Space")).toBe("空格");
    expect(formatPlayerKeyDisplay("[")).toBe("[ / 【");
    expect(formatPlayerKeyDisplay("]")).toBe("] / 】");
    expect(formatPlayerKeyDisplay("")).toBe("未绑定");
  });

  it("normalizeUiPreferences 对旧版缺失快捷键作用域与映射字段平滑兼容", () => {
    const prefs = normalizeUiPreferences({});
    expect(prefs.playerShortcutScope).toBe("player-only");
    expect(prefs.playerKeyBindings.togglePlay).toBe("Space");
    expect(prefs.playerKeyBindings.prevPart).toBe("[");
    expect(prefs.playerKeyBindings.nextPart).toBe("]");
  });
});
