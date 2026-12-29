import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, BookOpen, Clock, Compass, FolderHeart, History, RefreshCw, Search } from "lucide-react";
import { filterVideoCards } from "../core/contentFilter";
import { GridDensityButton } from "../components/GridDensityButton";
import { EmptyState } from "../components/ui/EmptyState";
import { VideoCard } from "../components/VideoCard";
import { apiGetHomeFeed } from "../services/api";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import { useNavStore } from "../store/navStore";
import { useTabStore } from "../store/tabStore";
import type { VideoCardItem } from "../types/bilibili";
import { getGridColumnsClass } from "../utils/uiPreferences";

export const HomeView: React.FC = () => {
  const { refreshKey, push } = useNavStore();
  const { activeTab, setActiveScrollTop } = useTabStore();
  const { data: localData, updateSettings } = useLocalStore();
  const { showToast } = useAppStore();

  const [freshIdx, setFreshIdx] = useState(1);
  const [videos, setVideos] = useState<VideoCardItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const mockMode = localData.settings.mockMode;
  const focusMode = Boolean(localData.settings.focusMode);
  const gridClass = getGridColumnsClass(localData.uiPreferences?.gridDensity || "auto");
  const filterResult = useMemo(
    () =>
      filterVideoCards(
        videos,
        localData.contentFilter,
        localData.blockedUps || [],
        localData.dislikedBvids || []
      ),
    [videos, localData.contentFilter, localData.blockedUps, localData.dislikedBvids]
  );
  const visibleVideos = filterResult.items;

  useEffect(() => {
    if (focusMode) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);

    apiGetHomeFeed(freshIdx, 0, mockMode)
      .then((list) => {
        if (!active) return;
        setVideos(list);
        requestAnimationFrame(() => {
          const saved = activeTab().scrollTop;
          if (scrollRef.current && saved > 0) {
            scrollRef.current.scrollTop = saved;
          }
        });
      })
      .catch((err: any) => {
        if (active) setError(err?.message || "加载个性推荐列表失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [freshIdx, refreshKey, mockMode, focusMode]);

  if (focusMode) {
    return (
      <div
        data-testid="focus-home-view"
        className="h-full overflow-y-auto px-6 py-10 flex flex-col items-center justify-center"
      >
        <div className="max-w-xl w-full text-center space-y-6">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-emerald-500/12 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-medium">
            <BookOpen className="w-3.5 h-3.5" />
            <span>专注学习模式已开启 · 已隐藏首页算法推荐流</span>
          </div>
          <h1 className="text-xl font-semibold text-[var(--text-primary)]">
            只看你想看的内容，远离信息流打扰
          </h1>
          <p className="text-xs text-[var(--text-muted)]">
            使用上方搜索框直达目标视频/UP 主，或通过下方快捷入口进入订阅与收藏
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
            {[
              { label: "关注动态", icon: Compass, action: () => push({ page: "dynamic" }) },
              { label: "收藏夹", icon: FolderHeart, action: () => push({ page: "mine", mineTab: "fav" }) },
              { label: "稍后再看", icon: Clock, action: () => push({ page: "mine", mineTab: "watchlater" }) },
              { label: "历史记录", icon: History, action: () => push({ page: "mine", mineTab: "history" }) },
            ].map((entry) => (
              <button
                key={entry.label}
                type="button"
                onClick={entry.action}
                className="p-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] hover:border-emerald-500/50 hover:text-emerald-600 dark:hover:text-emerald-300 flex flex-col items-center gap-2 text-xs font-medium transition-colors"
              >
                <entry.icon className="w-5 h-5" />
                <span>{entry.label}</span>
              </button>
            ))}
          </div>
          <div className="flex items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                const input = document.querySelector<HTMLInputElement>('input[aria-label="搜索框"]');
                input?.focus();
              }}
              className="px-4 py-1.5 rounded-lg bg-[#00AEEC] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:opacity-90"
            >
              <Search className="w-3.5 h-3.5" />
              聚焦搜索框
            </button>
            <button
              type="button"
              onClick={() => {
                updateSettings({ focusMode: false });
                showToast("已退出专注学习模式", "info");
              }}
              className="px-4 py-1.5 rounded-lg border border-[var(--border-color)] text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              退出专注模式
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={scrollRef}
      data-testid="home-view"
      onScroll={(e) => setActiveScrollTop(e.currentTarget.scrollTop)}
      className="h-full overflow-y-auto px-6 py-4 relative"
    >
      <div className="flex items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2.5">
          <span className="text-xs text-[var(--text-muted)]">个性推荐流</span>
          {(localData.contentFilter?.showFilteredNotice ?? true) && filterResult.filteredCount > 0 && (
            <button
              type="button"
              data-testid="home-filtered-notice"
              onClick={() => push({ page: "settings" })}
              className="px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-[11px] text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 transition-colors"
              title="点击前往设置页管理过滤规则"
            >
              本次已为你过滤 {filterResult.filteredCount} 条干扰视频
            </button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <GridDensityButton />
          <button
            type="button"
            onClick={() => setFreshIdx((n) => n + 1)}
            title="换一换"
            className="h-7 px-2.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)]/70 text-[var(--text-muted)] hover:border-[var(--accent)]/60 hover:text-[var(--accent)] text-xs flex items-center gap-1.5 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>换一换</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="mb-4 p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-sm text-red-500 flex items-center justify-between">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setFreshIdx((i) => i + 1)}
            className="px-3 py-1 rounded bg-red-500 text-white text-xs"
          >
            重试
          </button>
        </div>
      )}

      {loading ? (
        <div className={`grid ${gridClass} gap-x-4 gap-y-6`}>
          {Array.from({ length: 10 }).map((_, idx) => (
            <div key={idx}>
              <div className="aspect-video rounded-lg bp-shimmer" />
              <div className="mt-2 h-4 bp-shimmer rounded w-5/6" />
              <div className="mt-1.5 h-3 bp-shimmer rounded w-1/2" />
            </div>
          ))}
        </div>
      ) : visibleVideos.length === 0 ? (
        <div data-testid="home-empty-state" className="py-10">
          <EmptyState
            variant="generic"
            title="当前推荐流暂无可显示的视频"
            description="可能已被过滤规则全部隐藏，或网络暂不可用。"
            action={
              <button
                type="button"
                onClick={() => setFreshIdx((n) => n + 1)}
                className="bp-btn-press px-4 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-medium transition-colors"
              >
                换一批视频
              </button>
            }
          />
        </div>
      ) : (
        <div
          data-testid="home-video-grid"
          className={`grid ${gridClass} gap-x-4 gap-y-6 pb-16`}
        >
          {visibleVideos.map((video) => (
            <VideoCard key={video.bvid} video={video} />
          ))}
        </div>
      )}

      {/* 右下角悬浮：换一换 / 回到顶部 */}
      <div className="fixed right-6 bottom-6 flex flex-col gap-2 z-20">
        <button
          type="button"
          onClick={() => setFreshIdx((n) => n + 1)}
          title="换一换"
          className="px-3 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-lg hover:border-[var(--accent)] hover:text-[var(--accent)] text-xs font-medium flex items-center gap-1.5 transition-colors backdrop-blur-sm"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>换一换</span>
        </button>
        <button
          type="button"
          onClick={() => scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" })}
          title="回到顶部"
          className="w-10 h-10 self-end rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-lg hover:border-[var(--accent)] hover:text-[var(--accent)] flex items-center justify-center transition-colors backdrop-blur-sm"
        >
          <ArrowUp className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
