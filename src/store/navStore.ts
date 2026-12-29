import type { HomeSectionPage, RouteEntry } from "../types/bilibili";
import { useTabStore } from "./tabStore";

/** 兼容层：统一映射到当前活动标签页的独立路由历史栈 */
export function useNavStore() {
  const store = useTabStore();
  const activeTab = store.activeTab();
  const currentRoute = activeTab.history[activeTab.index] || { page: "home" };

  return {
    history: activeTab.history,
    index: activeTab.index,
    refreshKey: activeTab.refreshKey,
    lastHomeSection: store.lastHomeSection,
    current: () => currentRoute,
    canGoBack: () => activeTab.index > 0,
    canGoForward: () => activeTab.index < activeTab.history.length - 1,
    push: (entry: RouteEntry) => store.pushRoute(entry),
    replace: (entry: RouteEntry) => store.replaceRoute(entry),
    navigateHomeSection: (section: HomeSectionPage) => store.navigateHomeSection(section),
    back: store.back,
    forward: store.forward,
    refresh: store.refresh,
    openInNewTab: (entry: RouteEntry, switchTo = true) => store.openNewTab(entry, switchTo),
    updateTitle: store.updateActiveTitle,
    updateTabTitle: store.updateTabTitle,
  };
}
