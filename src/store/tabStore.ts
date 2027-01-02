import { create } from "zustand";
import type { HomeSectionPage, RouteEntry, TabItem } from "../types/bilibili";
import { loadUiPreferencesFromStorage } from "../utils/uiPreferences";

const HOME_SECTION_PAGES = new Set<HomeSectionPage>(["home", "popular", "anime", "cinema", "live"]);

function getDefaultHomeChannel(): HomeSectionPage {
  return loadUiPreferencesFromStorage().defaultHomeChannel || "home";
}

export function isHomeSectionPage(page: string): page is HomeSectionPage {
  return HOME_SECTION_PAGES.has(page as HomeSectionPage);
}

function defaultTitleForRoute(entry: RouteEntry): string {
  if (entry.title) return entry.title;
  switch (entry.page) {
    case "home":
      return "推荐首页";
    case "popular":
      return "全站热门";
    case "anime":
      return "追番";
    case "cinema":
      return "影视";
    case "live":
      return "纯净直播";
    case "live-room":
      return entry.liveRoomId ? `直播间 ${entry.liveRoomId}` : "纯净直播间";
    case "dynamic":
      return "关注动态";
    case "mine":
      return "个人中心";
    case "downloads":
      return "离线缓存";
    case "search":
      return `搜索：${entry.keyword || ""}`;
    case "video":
      return entry.bvid || "视频播放";
    case "bangumi":
      return "番剧影视";
    case "space":
      return "UP主空间";
    case "settings":
      return "应用设置";
    default:
      return "BiliPure";
  }
}

export const MAX_CLOSED_TABS = 10;

let tabSeq = 1;

function cloneTabSnapshot(tab: TabItem): TabItem {
  return {
    ...tab,
    history: tab.history.map((h) => ({ ...h })),
  };
}

function appendClosedTabs(existing: TabItem[], removed: TabItem[]): TabItem[] {
  if (removed.length === 0) return existing;
  return [...existing, ...removed.map(cloneTabSnapshot)].slice(-MAX_CLOSED_TABS);
}

interface TabStoreState {
  tabs: TabItem[];
  closedTabs: TabItem[];
  activeTabId: string;
  lastHomeSection: HomeSectionPage;
  activeTab: () => TabItem;
  currentRoute: () => RouteEntry;
  canGoBack: () => boolean;
  canGoForward: () => boolean;
  pushRoute: (entry: RouteEntry) => void;
  replaceRoute: (entry: RouteEntry) => void;
  navigateHomeSection: (section: HomeSectionPage) => void;
  updateActiveTitle: (title: string) => void;
  updateTabTitle: (tabId: string, title: string) => void;
  setActiveScrollTop: (scrollTop: number) => void;
  back: () => void;
  forward: () => void;
  refresh: () => void;
  refreshTab: (tabId: string) => void;
  openNewTab: (entry?: RouteEntry, switchTo?: boolean) => void;
  syncInitialHomeChannel: (channel: HomeSectionPage) => void;
  switchTab: (id: string) => void;
  switchTabByOffset: (delta: -1 | 1) => void;
  duplicateTab: (tabId: string) => void;
  closeTab: (id: string) => void;
  closeOtherTabs: (tabId: string) => void;
  closeTabsToRight: (tabId: string) => void;
  reopenClosedTab: () => boolean;
}

const initialHomeChannel = getDefaultHomeChannel();

export const useTabStore = create<TabStoreState>((set, get) => ({
  tabs: [
    {
      id: "tab-0",
      history: [{ page: initialHomeChannel, title: defaultTitleForRoute({ page: initialHomeChannel }) }],
      index: 0,
      refreshKey: 0,
      scrollTop: 0,
    },
  ],
  closedTabs: [],
  activeTabId: "tab-0",
  lastHomeSection: initialHomeChannel,
  activeTab: () => {
    const s = get();
    return s.tabs.find((t) => t.id === s.activeTabId) || s.tabs[0];
  },
  currentRoute: () => {
    const tab = get().activeTab();
    return tab.history[tab.index] || { page: "home" };
  },
  canGoBack: () => get().activeTab().index > 0,
  canGoForward: () => {
    const tab = get().activeTab();
    return tab.index < tab.history.length - 1;
  },
  pushRoute: (entry) =>
    set((state) => {
      const normalized = { ...entry, title: defaultTitleForRoute(entry) };
      const nextHomeSection = isHomeSectionPage(normalized.page)
        ? normalized.page
        : state.lastHomeSection;
      return {
        lastHomeSection: nextHomeSection,
        tabs: state.tabs.map((tab) => {
          if (tab.id !== state.activeTabId) return tab;
          const curr = tab.history[tab.index];
          if (
            curr &&
            curr.page === normalized.page &&
            curr.bvid === normalized.bvid &&
            curr.keyword === normalized.keyword &&
            curr.cid === normalized.cid &&
            curr.mineTab === normalized.mineTab &&
            curr.mid === normalized.mid &&
            curr.spaceTab === normalized.spaceTab &&
            curr.settingsSection === normalized.settingsSection &&
            curr.seasonId === normalized.seasonId &&
            curr.epId === normalized.epId &&
            curr.liveRoomId === normalized.liveRoomId &&
            curr.localTaskId === normalized.localTaskId &&
            curr.playbackQueueId === normalized.playbackQueueId &&
            curr.initialTime === normalized.initialTime &&
            curr.fromWatchLater === normalized.fromWatchLater &&
            curr.watchLaterQueueId === normalized.watchLaterQueueId &&
            curr.localAudioOnly === normalized.localAudioOnly
          ) {
            return { ...tab, refreshKey: tab.refreshKey + 1 };
          }
          const nextHistory = tab.history.slice(0, tab.index + 1);
          nextHistory.push(normalized);
          return {
            ...tab,
            history: nextHistory,
            index: nextHistory.length - 1,
            scrollTop: 0,
          };
        }),
      };
    }),
  replaceRoute: (entry) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== state.activeTabId) return tab;
        const nextHistory = [...tab.history];
        nextHistory[tab.index] = { ...entry, title: defaultTitleForRoute(entry) };
        return { ...tab, history: nextHistory };
      }),
    })),
  navigateHomeSection: (section) =>
    set((state) => {
      const entry: RouteEntry = { page: section, title: defaultTitleForRoute({ page: section }) };
      const active = state.tabs.find((t) => t.id === state.activeTabId) || state.tabs[0];
      const activeCurr = active?.history[active.index];
      if (activeCurr && isHomeSectionPage(activeCurr.page)) {
        if (activeCurr.page === section) {
          return {
            lastHomeSection: section,
            tabs: state.tabs.map((t) =>
              t.id === active.id ? { ...t, refreshKey: t.refreshKey + 1 } : t
            ),
          };
        }
        const nextHistory = active.history.slice(0, active.index + 1);
        nextHistory.push(entry);
        return {
          lastHomeSection: section,
          tabs: state.tabs.map((t) =>
            t.id === active.id
              ? { ...t, history: nextHistory, index: nextHistory.length - 1, scrollTop: 0 }
              : t
          ),
        };
      }

      // 当前位于视频/搜索等独立标签页：优先切换到已有的首页类标签，保留当前播放标签不被覆盖
      const homeTab = state.tabs.find((t) => {
        const curr = t.history[t.index];
        return curr && isHomeSectionPage(curr.page);
      });
      if (homeTab) {
        const curr = homeTab.history[homeTab.index];
        if (curr.page === section) {
          return { lastHomeSection: section, activeTabId: homeTab.id };
        }
        const nextHistory = homeTab.history.slice(0, homeTab.index + 1);
        nextHistory.push(entry);
        return {
          lastHomeSection: section,
          activeTabId: homeTab.id,
          tabs: state.tabs.map((t) =>
            t.id === homeTab.id
              ? { ...t, history: nextHistory, index: nextHistory.length - 1, scrollTop: 0 }
              : t
          ),
        };
      }

      // 若全部为视频等其他标签，则新建首页标签并切换过去
      const id = `tab-${tabSeq++}`;
      const newTab: TabItem = {
        id,
        history: [entry],
        index: 0,
        refreshKey: 0,
        scrollTop: 0,
      };
      return {
        lastHomeSection: section,
        tabs: [...state.tabs, newTab],
        activeTabId: id,
      };
    }),
  updateActiveTitle: (title) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== state.activeTabId) return tab;
        const curr = tab.history[tab.index];
        if (!curr || curr.title === title) return tab;
        const nextHistory = [...tab.history];
        nextHistory[tab.index] = { ...curr, title };
        return { ...tab, history: nextHistory };
      }),
    })),
  updateTabTitle: (tabId, title) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== tabId) return tab;
        const curr = tab.history[tab.index];
        if (!curr || curr.title === title) return tab;
        const nextHistory = [...tab.history];
        nextHistory[tab.index] = { ...curr, title };
        return { ...tab, history: nextHistory };
      }),
    })),
  setActiveScrollTop: (scrollTop) =>
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.id === state.activeTabId ? { ...tab, scrollTop } : tab
      ),
    })),
  back: () =>
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.id === state.activeTabId && tab.index > 0
          ? { ...tab, index: tab.index - 1 }
          : tab
      ),
    })),
  forward: () =>
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.id === state.activeTabId && tab.index < tab.history.length - 1
          ? { ...tab, index: tab.index + 1 }
          : tab
      ),
    })),
  refresh: () =>
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.id === state.activeTabId
          ? { ...tab, refreshKey: tab.refreshKey + 1 }
          : tab
      ),
    })),
  refreshTab: (tabId) =>
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.id === tabId ? { ...tab, refreshKey: tab.refreshKey + 1 } : tab
      ),
    })),
  openNewTab: (entry, switchTo = true) =>
    set((state) => {
      const defChannel = getDefaultHomeChannel();
      const targetEntry = entry || {
        page: defChannel,
        title: defaultTitleForRoute({ page: defChannel }),
      };
      const id = `tab-${tabSeq++}`;
      const newTab: TabItem = {
        id,
        history: [{ ...targetEntry, title: defaultTitleForRoute(targetEntry) }],
        index: 0,
        refreshKey: 0,
        scrollTop: 0,
      };
      return {
        tabs: [...state.tabs, newTab],
        activeTabId: switchTo ? id : state.activeTabId,
      };
    }),
  syncInitialHomeChannel: (channel) =>
    set((state) => {
      if (state.tabs.length !== 1) return state;
      const first = state.tabs[0];
      if (!first || first.id !== "tab-0" || first.history.length !== 1 || first.index !== 0) {
        return state;
      }
      const curr = first.history[0];
      if (!curr || !isHomeSectionPage(curr.page) || curr.page === channel) {
        return { lastHomeSection: channel };
      }
      return {
        lastHomeSection: channel,
        tabs: [
          {
            ...first,
            history: [{ page: channel, title: defaultTitleForRoute({ page: channel }) }],
          },
        ],
      };
    }),
  switchTab: (id) =>
    set((state) => (state.tabs.some((t) => t.id === id) ? { activeTabId: id } : state)),
  switchTabByOffset: (delta) =>
    set((state) => {
      const len = state.tabs.length;
      if (len <= 1) return state;
      const idx = state.tabs.findIndex((t) => t.id === state.activeTabId);
      const currIdx = idx >= 0 ? idx : 0;
      const nextIdx = (currIdx + delta + len) % len;
      return { activeTabId: state.tabs[nextIdx].id };
    }),
  duplicateTab: (tabId) =>
    set((state) => {
      const idx = state.tabs.findIndex((t) => t.id === tabId);
      if (idx < 0) return state;
      const source = state.tabs[idx];
      const newId = `tab-${tabSeq++}`;
      const copy: TabItem = {
        id: newId,
        history: source.history.map((h) => ({ ...h })),
        index: source.index,
        refreshKey: 0,
        scrollTop: 0,
      };
      const nextTabs = [...state.tabs];
      nextTabs.splice(idx + 1, 0, copy);
      return { tabs: nextTabs, activeTabId: newId };
    }),
  closeTab: (id) =>
    set((state) => {
      if (state.tabs.length <= 1) {
        const only = state.tabs[0];
        const defChannel = getDefaultHomeChannel();
        const isFreshDefaultHome =
          only.history.length === 1 && only.index === 0 && only.history[0]?.page === defChannel;
        return {
          closedTabs: isFreshDefaultHome
            ? state.closedTabs
            : appendClosedTabs(state.closedTabs, [only]),
          tabs: [
            {
              id: only.id,
              history: [{ page: defChannel, title: defaultTitleForRoute({ page: defChannel }) }],
              index: 0,
              refreshKey: only.refreshKey + 1,
              scrollTop: 0,
            },
          ],
          activeTabId: only.id,
        };
      }
      const idx = state.tabs.findIndex((t) => t.id === id);
      if (idx < 0) return state;
      const removed = state.tabs[idx];
      const remaining = state.tabs.filter((t) => t.id !== id);
      let nextActive = state.activeTabId;
      if (state.activeTabId === id) {
        nextActive = remaining[Math.min(idx, remaining.length - 1)].id;
      }
      return {
        tabs: remaining,
        closedTabs: appendClosedTabs(state.closedTabs, [removed]),
        activeTabId: nextActive,
      };
    }),
  closeOtherTabs: (tabId) =>
    set((state) => {
      if (state.tabs.length <= 1) return state;
      const target = state.tabs.find((t) => t.id === tabId);
      if (!target) return state;
      const removed = state.tabs.filter((t) => t.id !== tabId);
      return {
        tabs: [target],
        closedTabs: appendClosedTabs(state.closedTabs, removed),
        activeTabId: target.id,
      };
    }),
  closeTabsToRight: (tabId) =>
    set((state) => {
      const idx = state.tabs.findIndex((t) => t.id === tabId);
      if (idx < 0 || idx >= state.tabs.length - 1) return state;
      const kept = state.tabs.slice(0, idx + 1);
      const removed = state.tabs.slice(idx + 1);
      const stillActive = kept.some((t) => t.id === state.activeTabId);
      return {
        tabs: kept,
        closedTabs: appendClosedTabs(state.closedTabs, removed),
        activeTabId: stillActive ? state.activeTabId : kept[kept.length - 1].id,
      };
    }),
  reopenClosedTab: () => {
    let reopened = false;
    set((state) => {
      if (state.closedTabs.length === 0) return state;
      reopened = true;
      const nextClosed = state.closedTabs.slice(0, -1);
      const last = state.closedTabs[state.closedTabs.length - 1];
      const id = `tab-${tabSeq++}`;
      const restored: TabItem = {
        ...cloneTabSnapshot(last),
        id,
        refreshKey: 0,
      };
      return {
        tabs: [...state.tabs, restored],
        closedTabs: nextClosed,
        activeTabId: id,
      };
    });
    return reopened;
  },
}));
