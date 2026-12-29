import { describe, expect, it } from "vitest";
import { shouldPromptClipboardLink } from "../../hooks/useClipboardLinkDetector";
import type { CustomShortcutItem, LocalFavFolder, LocalVideoItem } from "../../types/bilibili";
import { buildCommandPaletteGroups } from "../../utils/commandPalette";
import { extractB23ShortUrl, extractBiliLinkFromClipboard } from "../../utils/format";
import {
  buildPlaybackQueueRoute,
  cyclePlaybackQueueMode,
  findPlaybackQueueIndex,
  getNextPlaybackQueueItem,
  getPrevPlaybackQueueItem,
  type PlaybackQueue,
} from "../../utils/playbackQueue";

describe("v0.4.0-w3 Ctrl+K 全局命令面板检索排序", () => {
  const sampleHistory: LocalVideoItem[] = [
    {
      bvid: "BV1History001",
      title: "Tauri 2 桌面端实战教程",
      pic: "",
      ownerName: "技术频道",
      duration: 600,
      addedAt: 1700000000,
    },
    {
      bvid: "BV1Shared0001",
      title: "Rust 异步编程详解",
      pic: "",
      ownerName: "编程教室",
      duration: 900,
      addedAt: 1700000100,
    },
  ];

  const sampleFolders: LocalFavFolder[] = [
    {
      id: "local-default",
      title: "默认收藏",
      createdAt: 1700000000,
      items: [
        {
          bvid: "BV1Shared0001",
          title: "Rust 异步编程详解",
          pic: "",
          ownerName: "编程教室",
          addedAt: 1700000050,
        },
        {
          bvid: "BV1FavOnly001",
          title: "前端性能优化专题",
          pic: "",
          ownerName: "Web 开发者",
          addedAt: 1700000020,
        },
      ],
    },
  ];

  const sampleShortcuts: CustomShortcutItem[] = [
    {
      id: "sc-1",
      label: "常用科技搜索",
      icon: "search",
      targetType: "search",
      targetValue: "Rust",
      hotkey: "Alt+R",
      openInNewTab: false,
      enabled: true,
    },
  ];

  it("输入 BV 号或 b23.tv 短链时，直达播放绝对置顶且末尾保留全站搜索兜底", () => {
    const bvGroups = buildCommandPaletteGroups({
      query: "BV1GJ411x7h7",
      customShortcuts: sampleShortcuts,
      localHistory: sampleHistory,
      localFolders: sampleFolders,
    });
    expect(bvGroups[0].id).toBe("direct");
    expect(bvGroups[0].items[0].title).toBe("立即打开播放");
    expect(bvGroups[0].items[0].directTarget?.kind).toBe("direct");
    expect(bvGroups[bvGroups.length - 1].id).toBe("search");

    const b23Groups = buildCommandPaletteGroups({
      query: "快来看这个视频 https://b23.tv/AbCd1234",
      customShortcuts: sampleShortcuts,
      localHistory: sampleHistory,
      localFolders: sampleFolders,
    });
    expect(b23Groups[0].id).toBe("direct");
    expect(b23Groups[0].items[0].directTarget).toEqual({
      kind: "b23",
      shortUrl: "https://b23.tv/AbCd1234",
    });
  });

  it("关键词可准确直达 13 个二级设置项（代理 / 热更新 / 快捷键 / 字幕）", () => {
    const cases: Array<[string, string]> = [
      ["代理", "about"],
      ["热更新", "update"],
      ["快捷键", "shortcuts"],
      ["字幕", "ai-translate"],
    ];
    for (const [kw, expectedSection] of cases) {
      const groups = buildCommandPaletteGroups({
        query: kw,
        customShortcuts: sampleShortcuts,
        localHistory: sampleHistory,
        localFolders: sampleFolders,
      });
      const settingGrp = groups.find((g) => g.id === "settings");
      expect(settingGrp, `关键词 ${kw} 应命中设置分组`).toBeTruthy();
      expect(
        settingGrp!.items.some((i) => i.route?.settingsSection === expectedSection),
        `关键词 ${kw} 应命中子菜单 ${expectedSection}`
      ).toBe(true);
    }
  });

  it("本地历史与本地收藏夹按 bvid 去重，自定义快捷方式可被检索", () => {
    const groups = buildCommandPaletteGroups({
      query: "Rust",
      customShortcuts: sampleShortcuts,
      localHistory: sampleHistory,
      localFolders: sampleFolders,
    });
    const localGrp = groups.find((g) => g.id === "local");
    expect(localGrp).toBeTruthy();
    const sharedHits = localGrp!.items.filter((i) => i.route?.bvid === "BV1Shared0001");
    expect(sharedHits).toHaveLength(1);
    expect(sharedHits[0].badge).toBe("本地历史");

    const pageGrp = groups.find((g) => g.id === "page");
    expect(pageGrp?.items.some((i) => i.id === "shortcut-sc-1")).toBe(true);
  });
});

describe("v0.4.0-w3 剪贴板与 b23.tv 链接识别及去重", () => {
  it("严格识别合法 b23.tv 并拒绝伪造域名，自动升级 https", () => {
    expect(extractB23ShortUrl("http://b23.tv/XyZ_99?vd_source=abc")).toBe(
      "https://b23.tv/XyZ_99"
    );
    expect(extractB23ShortUrl("https://evil-b23.tv/XyZ")).toBeNull();
    expect(extractB23ShortUrl("https://b23.tv.evil.com/XyZ")).toBeNull();
  });

  it("准确提取剪贴板视频链接并避免普通英文单词误触发", () => {
    expect(extractBiliLinkFromClipboard("hello world step1000")).toBeNull();
    expect(extractBiliLinkFromClipboard("https://example.com/av12345")).toBeNull();

    const b23 = extractBiliLinkFromClipboard("【标题】https://b23.tv/Demo01?share_source=copy");
    expect(b23?.kind).toBe("b23");
    expect(b23?.normalizedKey).toBe("b23:https://b23.tv/Demo01");

    const bv = extractBiliLinkFromClipboard("https://www.bilibili.com/video/BV1GJ411x7h7/?p=1");
    expect(bv?.kind).toBe("direct");
    expect(bv?.parsed?.bvid).toBe("BV1GJ411x7h7");

    const exactAv = extractBiliLinkFromClipboard("av170001");
    expect(exactAv?.parsed?.aid).toBe("170001");
  });

  it("同链接不重复提示，当前正在播放同一 BV 号时静默跳过", () => {
    const first = shouldPromptClipboardLink("https://www.bilibili.com/video/BV1GJ411x7h7", "");
    expect(first.shouldPrompt).toBe(true);
    expect(first.nextPromptedKey).toBe("bv:BV1GJ411x7h7");

    // 同一链接再次 focus 不重复打扰
    const second = shouldPromptClipboardLink(
      "https://www.bilibili.com/video/BV1GJ411x7h7?t=20",
      first.nextPromptedKey
    );
    expect(second.shouldPrompt).toBe(false);

    // 正在播放该 BV 时不弹提示
    const playingSame = shouldPromptClipboardLink(
      "BV1GJ411x7h7",
      "",
      "BV1GJ411x7h7"
    );
    expect(playingSame.shouldPrompt).toBe(false);
    expect(playingSame.nextPromptedKey).toBe("bv:BV1GJ411x7h7");
  });
});

describe("v0.4.0-w3 统一连续播单引擎", () => {
  const makeQueue = (mode: PlaybackQueue["mode"], count = 3): PlaybackQueue => ({
    id: "pq-test",
    title: "测试播单",
    source: "fav",
    mode,
    items: Array.from({ length: count }, (_, idx) => ({
      bvid: `BV1Test00000${idx + 1}`,
      cid: 100 + idx,
      title: `视频 ${idx + 1}`,
      localTaskId: `task-${idx + 1}`,
    })),
    createdAt: 1700000000,
  });

  it("mode 循环切换 order -> loop -> shuffle -> order", () => {
    expect(cyclePlaybackQueueMode("order")).toBe("loop");
    expect(cyclePlaybackQueueMode("loop")).toBe("shuffle");
    expect(cyclePlaybackQueueMode("shuffle")).toBe("order");
  });

  it("顺序模式到达首尾返回 null，循环模式首尾回绕", () => {
    const orderQ = makeQueue("order", 3);
    expect(getNextPlaybackQueueItem(orderQ, 0)?.index).toBe(1);
    expect(getNextPlaybackQueueItem(orderQ, 2)).toBeNull();
    expect(getPrevPlaybackQueueItem(orderQ, 0)).toBeNull();
    expect(getPrevPlaybackQueueItem(orderQ, 2)?.index).toBe(1);

    const loopQ = makeQueue("loop", 3);
    expect(getNextPlaybackQueueItem(loopQ, 2)?.index).toBe(0);
    expect(getPrevPlaybackQueueItem(loopQ, 0)?.index).toBe(2);
  });

  it("随机模式多条时避开当前索引，单条时返回自身", () => {
    const shuffleQ = makeQueue("shuffle", 3);
    expect(getNextPlaybackQueueItem(shuffleQ, 1, () => 0)?.index).toBe(0);
    expect(getNextPlaybackQueueItem(shuffleQ, 1, () => 0.99)?.index).toBe(2);
    expect(getPrevPlaybackQueueItem(shuffleQ, 0, () => 0)?.index).toBe(1);

    const singleQ = makeQueue("shuffle", 1);
    expect(getNextPlaybackQueueItem(singleQ, 0, () => 0.5)?.index).toBe(0);
  });

  it("支持 localTaskId 精确匹配及 watchlater 路由兼容字段", () => {
    const q = makeQueue("order", 3);
    expect(findPlaybackQueueIndex(q, { localTaskId: "task-2" })).toBe(1);
    expect(findPlaybackQueueIndex(q, { bvid: "BV1Test000003", cid: 102 })).toBe(2);

    const wlQ: PlaybackQueue = { ...q, id: "wlq-9", source: "watchlater" };
    const route = buildPlaybackQueueRoute(wlQ.items[0], wlQ);
    expect(route.playbackQueueId).toBe("wlq-9");
    expect(route.watchLaterQueueId).toBe("wlq-9");
    expect(route.fromWatchLater).toBe(true);

    const favRoute = buildPlaybackQueueRoute(q.items[0], q);
    expect(favRoute.playbackQueueId).toBe("pq-test");
    expect(favRoute.watchLaterQueueId).toBeUndefined();
    expect(favRoute.fromWatchLater).toBeUndefined();
  });
});
