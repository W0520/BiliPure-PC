import { describe, expect, it } from "vitest";
import { buildCommandPaletteGroups } from "../../utils/commandPalette";
import {
  GLOBAL_EFFICIENCY_SHORTCUTS,
  buildPlayerShortcutCheatsheetSections,
} from "../../utils/shortcutCheatsheet";
import {
  BoundedLruCache,
  MAX_VIDEOSHOT_CACHE_ENTRIES,
  videoshotCache,
} from "../../utils/videoshotCache";

describe("v0.4.4 BoundedLruCache & videoshotCache", () => {
  it("默认容量上限为 200 且超出时淘汰最旧条目", () => {
    expect(MAX_VIDEOSHOT_CACHE_ENTRIES).toBe(200);
    expect(videoshotCache).toBeInstanceOf(BoundedLruCache);

    const cache = new BoundedLruCache<string, number>(200);
    for (let i = 0; i < 205; i++) {
      cache.set(`k${i}`, i);
    }
    expect(cache.size).toBe(200);
    for (let i = 0; i < 5; i++) {
      expect(cache.has(`k${i}`)).toBe(false);
    }
    expect(cache.has("k5")).toBe(true);
    expect(cache.get("k204")).toBe(204);
  });

  it("命中旧条目会刷新 LRU 顺序并避免被优先淘汰", () => {
    const cache = new BoundedLruCache<string, string>(3);
    cache.set("a", "1");
    cache.set("b", "2");
    cache.set("c", "3");

    expect(cache.get("a")).toBe("1");
    cache.set("d", "4");

    expect(cache.has("a")).toBe(true);
    expect(cache.has("b")).toBe(false);
    expect(cache.has("c")).toBe(true);
    expect(cache.has("d")).toBe(true);
  });
});

describe("v0.4.4 命令面板快捷键速查入口", () => {
  it("检索“快捷键”/“速查”/“?”命中 action-shortcut-cheatsheet", () => {
    for (const query of ["快捷键", "速查", "?"]) {
      const groups = buildCommandPaletteGroups({
        query,
        customShortcuts: [],
        localHistory: [],
        localFolders: [],
      });
      const allItems = groups.flatMap((g) => g.items);
      const hit = allItems.find((item) => item.id === "action-shortcut-cheatsheet");
      expect(hit, `查询 "${query}" 应命中速查入口`).toBeDefined();
      expect(hit?.action).toBe("open-shortcut-cheatsheet");
    }
  });
});

describe("v0.4.4 快捷键速查动态读取自定义键位", () => {
  it("全局效率快捷键包含核心项", () => {
    const keys = GLOBAL_EFFICIENCY_SHORTCUTS.map((i) => i.displayKey).join(" | ");
    expect(keys).toContain("Ctrl + K");
    expect(keys).toContain("Ctrl + W");
    expect(keys).toContain("Ctrl + Shift + T");
    expect(keys).toContain("Alt + F");
    expect(keys).toContain("?");
  });

  it("正确反映自定义修改、禁用项与未改默认值", () => {
    const sections = buildPlayerShortcutCheatsheetSections({
      togglePlay: "K",
      addBookmark: "N",
      toggleLightOff: "",
    });
    expect(sections.map((s) => s.group)).toEqual([
      "playback",
      "display",
      "rate",
      "assist",
    ]);

    const allItems = sections.flatMap((s) => s.items);
    const togglePlay = allItems.find((i) => i.id === "togglePlay");
    expect(togglePlay?.displayKey).toBe("K");
    expect(togglePlay?.isCustomized).toBe(true);
    expect(togglePlay?.isDisabled).toBe(false);

    const addBookmark = allItems.find((i) => i.id === "addBookmark");
    expect(addBookmark?.displayKey).toBe("N");
    expect(addBookmark?.isCustomized).toBe(true);

    const toggleLightOff = allItems.find((i) => i.id === "toggleLightOff");
    expect(toggleLightOff?.displayKey).toBe("未绑定");
    expect(toggleLightOff?.isDisabled).toBe(true);
    expect(toggleLightOff?.isCustomized).toBe(true);

    const toggleMute = allItems.find((i) => i.id === "toggleMute");
    expect(toggleMute?.displayKey).toBe("M");
    expect(toggleMute?.isCustomized).toBe(false);
  });
});
