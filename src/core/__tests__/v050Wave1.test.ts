import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_LOCAL_DATA, clampVolume } from "../../services/api";
import {
  DEFAULT_LOCAL_FOLDER_ID,
  MAX_LOCAL_FOLDER_TITLE_LEN,
  useLocalStore,
} from "../../store/localStore";
import { MAX_CLOSED_TABS, useTabStore } from "../../store/tabStore";
import { RESERVED_HOTKEYS } from "../../utils/customShortcuts";
import { buildPlaybackQueueRoute, type PlaybackQueue } from "../../utils/playbackQueue";

function resetLocalStore() {
  useLocalStore.setState({
    data: structuredClone(DEFAULT_LOCAL_DATA),
    loaded: true,
  });
}

function resetTabStore() {
  useTabStore.setState({
    tabs: [
      {
        id: "tab-0",
        history: [{ page: "home", title: "推荐首页" }],
        index: 0,
        refreshKey: 0,
        scrollTop: 0,
      },
    ],
    closedTabs: [],
    activeTabId: "tab-0",
    lastHomeSection: "home",
  });
}

describe("v0.5.0-w1 音量与静音持久化", () => {
  beforeEach(resetLocalStore);

  it("默认音量 0.8 且非静音，clampVolume 正确钳制边界与异常值", () => {
    expect(DEFAULT_LOCAL_DATA.settings.volume).toBe(0.8);
    expect(DEFAULT_LOCAL_DATA.settings.muted).toBe(false);

    expect(clampVolume(0.356)).toBe(0.36);
    expect(clampVolume(0)).toBe(0);
    expect(clampVolume(1)).toBe(1);
    expect(clampVolume(-0.5)).toBe(0);
    expect(clampVolume(1.5)).toBe(1);
    expect(clampVolume(Number.NaN)).toBe(0.8);
    expect(clampVolume(Number.POSITIVE_INFINITY)).toBe(0.8);
    expect(clampVolume(undefined)).toBe(0.8);
    expect(clampVolume("0.5")).toBe(0.8);
  });

  it("updateSettings 对越界音量钳制并保存静音状态", () => {
    const store = useLocalStore.getState();
    store.updateSettings({ volume: 1.4, muted: true });
    expect(useLocalStore.getState().data.settings.volume).toBe(1);
    expect(useLocalStore.getState().data.settings.muted).toBe(true);

    store.updateSettings({ volume: -0.2, muted: false });
    expect(useLocalStore.getState().data.settings.volume).toBe(0);
    expect(useLocalStore.getState().data.settings.muted).toBe(false);
  });
});

describe("v0.5.0-w1 本地收藏夹完整管理", () => {
  beforeEach(resetLocalStore);

  it("支持创建、重命名（去空白/40字截断/拒空名）", () => {
    const store = useLocalStore.getState();
    store.createLocalFolder("  学习资料  ");
    const folders = useLocalStore.getState().data.localFolders;
    expect(folders.length).toBe(2);
    const created = folders[1];
    expect(created.title).toBe("学习资料");

    expect(store.renameLocalFolder(created.id, "   ")).toBe(false);
    expect(store.renameLocalFolder("not-exist", "新名字")).toBe(false);

    const longName = `  ${"长".repeat(55)}  `;
    expect(store.renameLocalFolder(created.id, longName)).toBe(true);
    const renamed = useLocalStore
      .getState()
      .data.localFolders.find((f) => f.id === created.id);
    expect(renamed?.title.length).toBe(MAX_LOCAL_FOLDER_TITLE_LEN);
    expect(renamed?.title).toBe("长".repeat(MAX_LOCAL_FOLDER_TITLE_LEN));
  });

  it("保护默认收藏夹与最后一个收藏夹不可删除", () => {
    const store = useLocalStore.getState();
    expect(store.deleteLocalFolder(DEFAULT_LOCAL_FOLDER_ID)).toBe(false);
    expect(useLocalStore.getState().data.localFolders.length).toBe(1);

    store.createLocalFolder("临时夹");
    const addedId = useLocalStore.getState().data.localFolders[1].id;
    expect(store.deleteLocalFolder(DEFAULT_LOCAL_FOLDER_ID)).toBe(false);
    expect(store.deleteLocalFolder(addedId)).toBe(true);
    expect(useLocalStore.getState().data.localFolders.length).toBe(1);
    expect(useLocalStore.getState().data.localFolders[0].id).toBe(
      DEFAULT_LOCAL_FOLDER_ID
    );
  });

  it("支持便捷单条移出收藏夹视频", () => {
    const store = useLocalStore.getState();
    store.toggleItemInLocalFolder(DEFAULT_LOCAL_FOLDER_ID, {
      bvid: "BV1Test001",
      title: "视频一",
      pic: "",
      ownerName: "UP1",
      addedAt: 1,
    });
    store.toggleItemInLocalFolder(DEFAULT_LOCAL_FOLDER_ID, {
      bvid: "BV1Test002",
      title: "视频二",
      pic: "",
      ownerName: "UP2",
      addedAt: 2,
    });

    expect(
      store.removeItemFromLocalFolder(DEFAULT_LOCAL_FOLDER_ID, "BV1NotExist")
    ).toBe(false);
    expect(
      store.removeItemFromLocalFolder(DEFAULT_LOCAL_FOLDER_ID, "BV1Test001")
    ).toBe(true);

    const items = useLocalStore.getState().data.localFolders[0].items;
    expect(items.map((x) => x.bvid)).toEqual(["BV1Test002"]);
  });
});

describe("v0.5.0-w1 多标签页增强与快捷键", () => {
  beforeEach(resetTabStore);

  it("RESERVED_HOTKEYS 包含 Ctrl+W 与 Ctrl+Shift+T", () => {
    expect(RESERVED_HOTKEYS.has("Ctrl+W")).toBe(true);
    expect(RESERVED_HOTKEYS.has("Ctrl+Shift+T")).toBe(true);
  });

  it("duplicateTab 在右侧相邻插入独立副本且不影响原标签 history", () => {
    const store = useTabStore.getState();
    store.openNewTab({ page: "video", bvid: "BV1A", title: "视频A" }, true);
    const tabAId = useTabStore.getState().activeTabId;
    store.openNewTab({ page: "video", bvid: "BV1B", title: "视频B" }, false);

    store.duplicateTab(tabAId);
    const state = useTabStore.getState();
    expect(state.tabs.length).toBe(4);
    expect(state.tabs[2].id).toBe(state.activeTabId);
    expect(state.tabs[2].id).not.toBe(tabAId);
    expect(state.tabs[2].history[0].bvid).toBe("BV1A");

    // 修改副本 history 不污染原标签
    state.pushRoute({ page: "video", bvid: "BV1C", title: "视频C" });
    const after = useTabStore.getState();
    expect(after.tabs[1].history.length).toBe(1);
    expect(after.tabs[2].history.length).toBe(2);
  });

  it("closeOtherTabs / closeTabsToRight / reopenClosedTab 均正确入栈并恢复", () => {
    const store = useTabStore.getState();
    store.openNewTab({ page: "video", bvid: "BV11", title: "视频1" }, true);
    const t1 = useTabStore.getState().activeTabId;
    store.openNewTab({ page: "video", bvid: "BV12", title: "视频2" }, true);
    store.openNewTab({ page: "video", bvid: "BV13", title: "视频3" }, true);

    store.closeTabsToRight(t1);
    let state = useTabStore.getState();
    expect(state.tabs.length).toBe(2);
    expect(state.activeTabId).toBe(t1);
    expect(state.closedTabs.length).toBe(2);

    expect(state.reopenClosedTab()).toBe(true);
    state = useTabStore.getState();
    expect(state.tabs.length).toBe(3);
    expect(state.tabs[state.tabs.length - 1].history[0].bvid).toBe("BV13");

    state.closeOtherTabs(t1);
    state = useTabStore.getState();
    expect(state.tabs.length).toBe(1);
    expect(state.tabs[0].id).toBe(t1);
    expect(state.closedTabs.length).toBe(3);

    // 关闭最后一个非首页标签时重置回首页并入栈
    state.closeTab(t1);
    state = useTabStore.getState();
    expect(state.tabs.length).toBe(1);
    expect(state.tabs[0].history[0].page).toBe("home");
    expect(state.closedTabs[state.closedTabs.length - 1].history[0].bvid).toBe("BV11");
  });

  it("closedTabs 栈上限严格保持 10 条", () => {
    const store = useTabStore.getState();
    for (let i = 1; i <= 14; i++) {
      store.openNewTab({ page: "video", bvid: `BV1CAP${i}`, title: `T${i}` }, true);
      const id = useTabStore.getState().activeTabId;
      store.closeTab(id);
    }
    const closed = useTabStore.getState().closedTabs;
    expect(closed.length).toBe(MAX_CLOSED_TABS);
    expect(closed[0].history[0].bvid).toBe("BV1CAP5");
    expect(closed[closed.length - 1].history[0].bvid).toBe("BV1CAP14");
  });

  it("switchTabByOffset 支持前后循环切换", () => {
    const store = useTabStore.getState();
    store.openNewTab({ page: "popular", title: "热门" }, false);
    store.openNewTab({ page: "dynamic", title: "动态" }, false);
    const ids = useTabStore.getState().tabs.map((t) => t.id);

    store.switchTab(ids[0]);
    store.switchTabByOffset(-1);
    expect(useTabStore.getState().activeTabId).toBe(ids[2]);

    store.switchTabByOffset(1);
    expect(useTabStore.getState().activeTabId).toBe(ids[0]);

    store.switchTabByOffset(1);
    expect(useTabStore.getState().activeTabId).toBe(ids[1]);
  });
});

describe("v0.5.0-w1 纯音频离线播单路由透传", () => {
  it("buildPlaybackQueueRoute 透传 localAudioOnly 标识", () => {
    const queue: PlaybackQueue = {
      id: "q-offline",
      title: "离线缓存列表",
      source: "offline",
      mode: "order",
      createdAt: 1,
      items: [
        {
          bvid: "BV1Audio",
          cid: 111,
          title: "播客音频",
          localTaskId: "BV1Audio_111_80_audio",
          audioOnly: true,
        },
        {
          bvid: "BV1Video",
          cid: 222,
          title: "完整视频",
          localTaskId: "BV1Video_222_80",
          audioOnly: false,
        },
      ],
    };

    const audioRoute = buildPlaybackQueueRoute(queue.items[0], queue);
    expect(audioRoute.localAudioOnly).toBe(true);
    expect(audioRoute.localTaskId).toBe("BV1Audio_111_80_audio");

    const videoRoute = buildPlaybackQueueRoute(queue.items[1], queue);
    expect(videoRoute.localAudioOnly).toBe(false);
    expect(videoRoute.localTaskId).toBe("BV1Video_222_80");
  });
});
