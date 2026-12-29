import React, { useEffect, useMemo, useState } from "react";
import { Award, Flame, RefreshCw, Sparkles, Trophy } from "lucide-react";
import { CustomSelect } from "../components/ui/CustomSelect";
import { EmptyState } from "../components/ui/EmptyState";
import { filterVideoCards } from "../core/contentFilter";
import { GridDensityButton } from "../components/GridDensityButton";
import { VideoCard } from "../components/VideoCard";
import {
  apiGetPopularVideos,
  apiGetPreciousVideos,
  apiGetRanking,
  apiGetWeeklyDetail,
  apiGetWeeklySeries,
} from "../services/api";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import { useNavStore } from "../store/navStore";
import type { VideoCardItem } from "../types/bilibili";
import { getGridColumnsClass } from "../utils/uiPreferences";

type PopularTab = "popular" | "ranking" | "weekly" | "precious";

const RANKING_REGIONS = [
  { rid: 0, label: "全站" },
  { rid: 1, label: "动画" },
  { rid: 3, label: "音乐" },
  { rid: 4, label: "游戏" },
  { rid: 36, label: "知识" },
  { rid: 188, label: "科技" },
  { rid: 119, label: "鬼畜" },
  { rid: 181, label: "影视" },
];

export const PopularView: React.FC = () => {
  const { refreshKey } = useNavStore();
  const { showToast } = useAppStore();
  const { data: localData } = useLocalStore();
  const mockMode = localData.settings.mockMode;
  const gridClass = getGridColumnsClass(localData.uiPreferences?.gridDensity || "auto");

  const [tab, setTab] = useState<PopularTab>("popular");
  const [rankingRid, setRankingRid] = useState(0);
  const [weeklyList, setWeeklyList] = useState<Array<{ number: number; name: string; subject: string }>>([]);
  const [weeklyNumber, setWeeklyNumber] = useState<number>(0);
  const [weeklySubject, setWeeklySubject] = useState("");
  const [items, setItems] = useState<VideoCardItem[]>([]);
  const [loading, setLoading] = useState(true);

  const filterResult = useMemo(
    () =>
      filterVideoCards(
        items,
        localData.contentFilter,
        localData.blockedUps || [],
        localData.dislikedBvids || []
      ),
    [items, localData.contentFilter, localData.blockedUps, localData.dislikedBvids]
  );
  const visibleItems = filterResult.items;

  const load = async () => {
    setLoading(true);
    try {
      if (tab === "popular") {
        setItems(await apiGetPopularVideos(1, mockMode));
      } else if (tab === "ranking") {
        setItems(await apiGetRanking(rankingRid, mockMode));
      } else if (tab === "weekly") {
        let num = weeklyNumber;
        if (!num || weeklyList.length === 0) {
          const series = await apiGetWeeklySeries(mockMode);
          setWeeklyList(series);
          num = series[0]?.number || 1;
          setWeeklyNumber(num);
        }
        const detail = await apiGetWeeklyDetail(num, mockMode);
        setWeeklySubject(detail.subject);
        setItems(detail.list);
      } else {
        setItems(await apiGetPreciousVideos(mockMode));
      }
    } catch (e: any) {
      showToast(`榜单加载失败：${String(e?.message || e)}`, "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [tab, rankingRid, weeklyNumber, mockMode, refreshKey]);

  return (
    <div className="h-full overflow-y-auto px-6 py-4">
      <div className="max-w-[1440px] mx-auto">
        <div className="flex items-center justify-between gap-4 flex-wrap mb-4">
          <div className="flex items-center gap-2">
            {[
              { id: "popular", label: "综合热门", icon: <Flame className="w-4 h-4" /> },
              { id: "ranking", label: "全站排行榜", icon: <Trophy className="w-4 h-4" /> },
              { id: "weekly", label: "每周必看", icon: <Sparkles className="w-4 h-4" /> },
              { id: "precious", label: "入站必刷", icon: <Award className="w-4 h-4" /> },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id as PopularTab)}
                className={`px-4 py-1.5 rounded-full text-sm flex items-center gap-1.5 transition-colors ${
                  tab === t.id
                    ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-medium"
                    : "bg-[var(--bg-card)] border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {t.icon}
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <GridDensityButton />
            <button
              type="button"
              onClick={() => void load()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              刷新榜单
            </button>
          </div>
        </div>

        {tab === "ranking" && (
          <div className="flex items-center gap-2 flex-wrap mb-4">
            {RANKING_REGIONS.map((r) => (
              <button
                key={r.rid}
                type="button"
                onClick={() => setRankingRid(r.rid)}
                className={`px-3 py-1 rounded-lg text-xs transition-colors ${
                  rankingRid === r.rid
                    ? "bg-[#00AEEC]/15 text-[#00AEEC] font-medium border border-[#00AEEC]/40"
                    : "bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        )}

        {tab === "weekly" && weeklyList.length > 0 && (
          <div className="flex items-center justify-between gap-3 mb-4 p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)]">
            <div className="text-xs text-[var(--text-secondary)]">
              专题：<span className="font-medium text-[var(--text-primary)]">{weeklySubject || "每周必看精选"}</span>
            </div>
            <CustomSelect
              value={String(weeklyNumber)}
              onChange={(val) => setWeeklyNumber(Number(val))}
              options={weeklyList.map((w) => ({
                value: String(w.number),
                label: w.subject ? `${w.name} · ${w.subject}` : w.name,
              }))}
              ariaLabel="选择每周必看期数"
              testId="weekly-series-select"
              className="min-w-[200px] max-w-[340px]"
            />
          </div>
        )}

        {loading ? (
          <div className={`grid ${gridClass} gap-4`}>
            {Array.from({ length: 10 }).map((_, i) => (
              <div key={i}>
                <div className="aspect-video rounded-xl bp-shimmer" />
                <div className="mt-2 h-4 rounded bp-shimmer w-5/6" />
                <div className="mt-1.5 h-3 rounded bp-shimmer w-1/2" />
              </div>
            ))}
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="py-10">
            <EmptyState
              variant="generic"
              title="暂无榜单内容"
              description="当前分区暂无可展示的视频，请稍后刷新重试。"
              action={
                <button
                  type="button"
                  onClick={() => void load()}
                  className="bp-btn-press px-4 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-medium transition-colors"
                >
                  重新加载
                </button>
              }
            />
          </div>
        ) : (
          <div className={`grid ${gridClass} gap-x-4 gap-y-6`}>
            {visibleItems.map((item, idx) => (
              <div key={`${item.bvid}-${idx}`} className="relative">
                {tab === "ranking" && idx < 3 && (
                  <span
                    className={`absolute left-2 top-2 z-10 w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shadow ${
                      idx === 0
                        ? "bg-[var(--accent)] text-[var(--accent-foreground)]"
                        : idx === 1
                        ? "bg-amber-500 text-slate-950"
                        : "bg-[#00AEEC] text-white"
                    }`}
                  >
                    {idx + 1}
                  </span>
                )}
                <VideoCard video={item} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
