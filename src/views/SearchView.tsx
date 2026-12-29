import React, { useEffect, useMemo, useState } from "react";
import { Play, Tv, UserCheck } from "lucide-react";
import { filterVideoCards } from "../core/contentFilter";
import { GridDensityButton } from "../components/GridDensityButton";
import { EmptyState } from "../components/ui/EmptyState";
import { VideoCard } from "../components/VideoCard";
import { apiSearchAdvanced } from "../services/api";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import { useNavStore } from "../store/navStore";
import { BiliImage } from "../components/BiliImage";
import { formatCount } from "../utils/format";
import { getGridColumnsClass } from "../utils/uiPreferences";

interface Props {
  keyword: string;
}

const SEARCH_TABS = [
  { id: "video", label: "视频" },
  { id: "media_bangumi", label: "番剧" },
  { id: "media_ft", label: "影视" },
  { id: "bili_user", label: "用户" },
  { id: "article", label: "专栏" },
];

const ORDER_OPTIONS = [
  { id: "totalrank", label: "综合排序" },
  { id: "click", label: "最多播放" },
  { id: "pubdate", label: "最新发布" },
  { id: "dm", label: "最多弹幕" },
  { id: "stow", label: "最多收藏" },
];

const DURATION_OPTIONS = [
  { id: 0, label: "全部时长" },
  { id: 1, label: "10分钟以下" },
  { id: 2, label: "10-30分钟" },
  { id: 3, label: "30-60分钟" },
  { id: 4, label: "60分钟以上" },
];

const REGION_OPTIONS = [
  { id: 0, label: "全部分区" },
  { id: 1, label: "动画" },
  { id: 3, label: "音乐" },
  { id: 4, label: "游戏" },
  { id: 36, label: "知识" },
  { id: 188, label: "科技" },
  { id: 119, label: "鬼畜" },
  { id: 181, label: "影视" },
];

function stripEmHtml(str = ""): string {
  return str.replace(/<[^>]+>/g, "");
}

export const SearchView: React.FC<Props> = ({ keyword }) => {
  const { push, refreshKey, updateTitle } = useNavStore();
  const { proxyInfo, showToast } = useAppStore();
  const { data: localData } = useLocalStore();
  const mockMode = localData.settings.mockMode;
  const gridClass = getGridColumnsClass(localData.uiPreferences?.gridDensity || "auto");

  const [searchType, setSearchType] = useState("video");
  const [order, setOrder] = useState("totalrank");
  const [duration, setDuration] = useState(0);
  const [tids, setTids] = useState(0);
  const [page, setPage] = useState(1);
  const [results, setResults] = useState<any[]>([]);
  const [numResults, setNumResults] = useState(0);
  const [loading, setLoading] = useState(true);

  const filteredVideoResult = useMemo(() => {
    if (searchType !== "video") {
      return { items: [], filteredCount: 0 };
    }
    return filterVideoCards(
      results,
      localData.contentFilter,
      localData.blockedUps || [],
      localData.dislikedBvids || []
    );
  }, [results, searchType, localData.contentFilter, localData.blockedUps, localData.dislikedBvids]);

  const visibleResults = useMemo(() => {
    if (searchType === "video") return filteredVideoResult.items;
    if (searchType === "bili_user") {
      const blocked = new Set((localData.blockedUps || []).map((u) => u.mid));
      return results.filter((u: any) => !blocked.has(Number(u.mid || 0)));
    }
    return results;
  }, [searchType, filteredVideoResult.items, results, localData.blockedUps]);

  useEffect(() => {
    setPage(1);
    updateTitle(keyword ? `搜索：${keyword}` : "搜索");
  }, [keyword]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const res = await apiSearchAdvanced(keyword, searchType, order, duration, tids, page, mockMode);
        if (!active) return;
        setResults(res.list);
        setNumResults(res.numResults);
      } catch (e: any) {
        if (active) showToast(`搜索失败：${String(e?.message || e)}`, "error");
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [keyword, searchType, order, duration, tids, page, mockMode, refreshKey]);

  return (
    <div className="h-full overflow-y-auto px-6 py-4">
      <div className="max-w-[1440px] mx-auto">
        <div className="flex items-center justify-between flex-wrap gap-3 pb-3 border-b border-[var(--border-color)]">
          <div className="flex items-center gap-2 flex-wrap">
            {SEARCH_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setSearchType(t.id);
                  setPage(1);
                }}
                className={`px-3.5 py-1.5 rounded-full text-xs transition-colors bp-btn-press ${
                  searchType === t.id
                    ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-medium"
                    : "bg-[var(--bg-card)] border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-3">
            {searchType === "video" && <GridDensityButton />}
            {(localData.contentFilter?.showFilteredNotice ?? true) &&
              searchType === "video" &&
              filteredVideoResult.filteredCount > 0 && (
                <button
                  type="button"
                  onClick={() => push({ page: "settings" })}
                  className="px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-[11px] text-emerald-700 dark:text-emerald-300"
                >
                  已过滤 {filteredVideoResult.filteredCount} 条干扰视频
                </button>
              )}
            <span className="text-xs text-[var(--text-muted)]">
              关键词“{keyword}”共找到 {numResults} 条纯净结果
            </span>
          </div>
        </div>

        {searchType === "video" && (
          <div className="mt-3 space-y-2 pb-3 border-b border-[var(--border-color)]">
            <div className="flex items-center gap-2 flex-wrap text-xs">
              {ORDER_OPTIONS.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => {
                    setOrder(o.id);
                    setPage(1);
                  }}
                  className={`px-2.5 py-1 rounded ${
                    order === o.id
                      ? "bg-[#00AEEC]/15 text-[#00AEEC] font-medium"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  {o.label}
                </button>
              ))}
              <span className="text-[var(--border-color)]">|</span>
              {DURATION_OPTIONS.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => {
                    setDuration(d.id);
                    setPage(1);
                  }}
                  className={`px-2.5 py-1 rounded ${
                    duration === d.id
                      ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 flex-wrap text-xs">
              {REGION_OPTIONS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setTids(r.id);
                    setPage(1);
                  }}
                  className={`px-2.5 py-1 rounded ${
                    tids === r.id
                      ? "bg-[var(--bg-hover)] text-[var(--text-primary)] font-medium border border-[var(--border-color)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="mt-5">
          {loading ? (
            <div className={`grid ${gridClass} gap-4`}>
              {Array.from({ length: 10 }).map((_, i) => (
                <div key={i} className="aspect-video rounded-xl bg-[var(--bg-card)] bp-shimmer" />
              ))}
            </div>
          ) : visibleResults.length === 0 ? (
            <EmptyState
              variant="search"
              title="没有找到符合条件的内容"
              description={
                keyword
                  ? `未找到与“${keyword}”相关的纯净结果，可尝试更换关键词或放宽筛选条件。`
                  : "请输入关键词或粘贴 BV / AV 号开始搜索。"
              }
            />
          ) : searchType === "video" ? (
            <div className={`grid ${gridClass} gap-x-4 gap-y-6`}>
              {visibleResults.map((item) => (
                <VideoCard key={item.bvid} video={item} />
              ))}
            </div>
          ) : searchType === "media_bangumi" || searchType === "media_ft" ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {visibleResults.map((m: any) => (
                <div
                  key={m.season_id || m.media_id}
                  onClick={() => push({ page: "bangumi", seasonId: m.season_id, epId: m.eps?.[0]?.id, title: stripEmHtml(m.title) })}
                  className="flex gap-4 p-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] hover:border-[var(--accent)] cursor-pointer transition-colors"
                >
                  <BiliImage
                    src={m.cover}
                    proxyInfo={proxyInfo}
                    fallbackType="cover"
                    alt={stripEmHtml(m.title)}
                    className="w-28 h-36 rounded-lg object-cover shrink-0 bg-black/10"
                  />
                  <div className="flex-1 min-w-0 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <Tv className="w-4 h-4 text-[var(--accent)] shrink-0" />
                        <h3 className="text-sm font-semibold truncate">{stripEmHtml(m.title)}</h3>
                      </div>
                      <p className="text-xs text-[var(--text-muted)] mt-1">{m.areas || m.styles}</p>
                      <p className="text-xs text-[var(--text-secondary)] line-clamp-3 mt-1.5">{m.desc}</p>
                    </div>
                    <div className="text-xs text-[#00AEEC] flex items-center gap-1 mt-2">
                      <Play className="w-3.5 h-3.5" />
                      立即选集播放
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : searchType === "bili_user" ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {visibleResults.map((u: any) => (
                <div
                  key={u.mid}
                  onClick={() => push({ page: "space", mid: u.mid, title: u.uname })}
                  className="flex items-center gap-3.5 p-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] hover:border-[var(--accent)] cursor-pointer transition-colors"
                >
                  <BiliImage
                    src={u.upic}
                    proxyInfo={proxyInfo}
                    fallbackType="avatar"
                    alt={u.uname}
                    className="w-12 h-12 rounded-full object-cover shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold truncate flex items-center gap-1.5">
                      {u.uname}
                      <UserCheck className="w-3.5 h-3.5 text-[#00AEEC]" />
                    </div>
                    <div className="text-xs text-[var(--text-muted)] truncate mt-0.5">{u.usign || "暂无简介"}</div>
                    <div className="text-[11px] text-[var(--text-secondary)] mt-1">
                      粉丝 {formatCount(u.fans)} · 视频 {u.videos || 0}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-3">
              {results.map((a: any) => (
                <div
                  key={a.id}
                  className="p-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)]"
                >
                  <h3 className="text-sm font-medium">{stripEmHtml(a.title)}</h3>
                  <p className="text-xs text-[var(--text-muted)] mt-1 line-clamp-2">{stripEmHtml(a.desc || "")}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        {results.length > 0 && (
          <div className="mt-6 flex items-center justify-center gap-3 text-xs">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-4 py-1.5 rounded-lg border border-[var(--border-color)] disabled:opacity-40"
            >
              上一页
            </button>
            <span>第 {page} 页</span>
            <button
              type="button"
              onClick={() => setPage((p) => p + 1)}
              className="px-4 py-1.5 rounded-lg border border-[var(--border-color)]"
            >
              下一页
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
