import React, { useEffect, useState } from "react";
import { Clapperboard, Film, RefreshCw, Sparkles, Tv } from "lucide-react";
import { EmptyState } from "../components/ui/EmptyState";
import { apiGetPgcFollowList, apiGetPgcIndex } from "../services/api";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import { useNavStore } from "../store/navStore";
import type { PgcCardItem } from "../types/bilibili";
import { BiliImage } from "../components/BiliImage";

interface Props {
  mode: "anime" | "cinema";
}

const CINEMA_CATEGORIES: Array<{ seasonType: number; label: string }> = [
  { seasonType: 2, label: "电影" },
  { seasonType: 5, label: "电视剧" },
  { seasonType: 3, label: "纪录片" },
  { seasonType: 7, label: "综艺" },
];

export const PgcChannelView: React.FC<Props> = ({ mode }) => {
  const { push, openInNewTab, refreshKey } = useNavStore();
  const { user, proxyInfo, setLoginModalOpen, showToast } = useAppStore();
  const { data: localData } = useLocalStore();
  const mockMode = localData.settings.mockMode;

  const [followItems, setFollowItems] = useState<PgcCardItem[]>([]);
  const [followNeedLogin, setFollowNeedLogin] = useState(false);

  // 追番模式双区数据：番剧 (st=1) + 国创 (st=4)
  const [bangumiList, setBangumiList] = useState<PgcCardItem[]>([]);
  const [guochuangList, setGuochuangList] = useState<PgcCardItem[]>([]);

  // 影视模式分类数据：电影(2) / 电视剧(5) / 纪录片(3) / 综艺(7)
  const [cinemaType, setCinemaType] = useState<number>(2);
  const [cinemaList, setCinemaList] = useState<PgcCardItem[]>([]);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);

  const openSeason = (item: PgcCardItem) => {
    push({
      page: "bangumi",
      seasonId: item.seasonId,
      epId: item.epId,
      title: item.title,
    });
  };

  useEffect(() => {
    let active = true;
    const followType = mode === "anime" ? 1 : 2;
    apiGetPgcFollowList(user.mid || 0, followType, mockMode, 1)
      .then((res) => {
        if (!active) return;
        setFollowNeedLogin(res.needLogin);
        setFollowItems(res.items);
      })
      .catch(() => {
        if (active) setFollowItems([]);
      });
    return () => {
      active = false;
    };
  }, [mode, user.isLogin, user.mid, mockMode, refreshKey]);

  useEffect(() => {
    let active = true;
    setLoading(true);

    const loadIndex = async () => {
      if (mode === "anime") {
        const [bg, gc] = await Promise.all([
          apiGetPgcIndex(1, page, mockMode),
          apiGetPgcIndex(4, page, mockMode),
        ]);
        if (!active) return;
        setBangumiList(bg);
        setGuochuangList(gc);
      } else {
        const list = await apiGetPgcIndex(cinemaType, page, mockMode);
        if (!active) return;
        setCinemaList(list);
      }
    };

    loadIndex()
      .catch((e: any) => {
        if (active) showToast(`频道列表加载失败：${String(e?.message || e)}`, "error");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [mode, cinemaType, page, mockMode, refreshKey]);

  const renderPosterCard = (item: PgcCardItem) => (
    <article
      key={item.seasonId}
      data-testid="pgc-card"
      data-season-id={item.seasonId}
      onClick={() => openSeason(item)}
      onAuxClick={(e) => {
        if (e.button === 1) {
          e.preventDefault();
          openInNewTab(
            {
              page: "bangumi",
              seasonId: item.seasonId,
              epId: item.epId,
              title: item.title,
            },
            true
          );
        }
      }}
      className="group cursor-pointer flex flex-col rounded-xl p-1 -m-1 transition-all duration-200 hover:bg-[var(--bg-elevated)] hover:shadow-md"
    >
      <div className="relative aspect-[3/4] w-full rounded-lg overflow-hidden bg-[var(--bg-elevated)]">
        <BiliImage
          src={item.cover}
          proxyInfo={proxyInfo}
          fallbackType="cover"
          alt={item.title}
          loading="lazy"
          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
        {item.badge && (
          <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-[var(--accent)] text-[var(--accent-foreground)] text-[10px] font-semibold shadow">
            {item.badge}
          </span>
        )}
        <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/80 via-black/35 to-transparent px-2.5 pb-2 flex items-end justify-between text-[11px] text-white">
          <span className="truncate">{item.indexShow || item.order || ""}</span>
          {item.score && (
            <span className="font-bold text-[#FFB027] shrink-0 ml-1">{item.score}</span>
          )}
        </div>
      </div>
      <h3
        title={item.title}
        className="mt-2 px-0.5 text-[13px] font-medium leading-[18px] text-[var(--text-primary)] group-hover:text-[var(--accent)] transition-colors line-clamp-2"
      >
        {item.title}
      </h3>
      {item.order && (
        <div className="px-0.5 mt-0.5 text-[11px] text-[var(--text-muted)] truncate">
          {item.order}
        </div>
      )}
    </article>
  );

  return (
    <div
      data-testid={mode === "anime" ? "anime-view" : "cinema-view"}
      className="h-full overflow-y-auto px-6 py-4"
    >
      <div className="max-w-[1440px] mx-auto space-y-6 pb-12">
        {/* 顶部：我的追番 / 我的追剧 */}
        <section className="p-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)]">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              {mode === "anime" ? (
                <Tv className="w-4 h-4 text-[var(--accent)]" />
              ) : (
                <Film className="w-4 h-4 text-[#00AEEC]" />
              )}
              <span>{mode === "anime" ? "我的追番" : "我的追剧"}</span>
            </h2>
            {followItems.length > 0 && (
              <span className="text-[11px] text-[var(--text-muted)]">
                共 {followItems.length} 部
              </span>
            )}
          </div>

          {followNeedLogin ? (
            <div className="py-3">
              <EmptyState
                variant="login"
                title={`登录后查看我的${mode === "anime" ? "追番" : "追剧"}`}
                description={`自动同步你的 B 站${mode === "anime" ? "追番列表与看到第几话" : "追剧进度"}。`}
                action={
                  <button
                    type="button"
                    onClick={() => setLoginModalOpen(true)}
                    className="bp-btn-press px-4 py-1.5 rounded-full bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-medium transition-colors"
                  >
                    扫码登录
                  </button>
                }
                className="!py-4"
              />
            </div>
          ) : followItems.length === 0 ? (
            <div className="py-2">
              <EmptyState
                variant="fav"
                title={`暂无${mode === "anime" ? "追番" : "追剧"}记录`}
                description="点击下方作品详情即可一键订阅。"
                className="!py-4"
              />
            </div>
          ) : (
            <div className="flex gap-3.5 overflow-x-auto pb-1">
              {followItems.map((item) => (
                <button
                  key={`follow-${item.seasonId}`}
                  type="button"
                  onClick={() => openSeason(item)}
                  className="w-[210px] shrink-0 flex items-center gap-3 p-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-window)] hover:border-[var(--accent)] transition-colors text-left"
                >
                  <BiliImage
                    src={item.cover}
                    proxyInfo={proxyInfo}
                    fallbackType="cover"
                    alt={item.title}
                    className="w-12 h-16 rounded-md object-cover shrink-0 bg-[var(--bg-elevated)]"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                      {item.title}
                    </div>
                    <div className="text-[11px] text-[var(--accent)] truncate">
                      {item.progress || "未观看"}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)] truncate">
                      {item.indexShow || ""}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* 主内容推荐海报墙 */}
        {mode === "anime" ? (
          <>
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[var(--accent)]" />
                  <span>番剧推荐</span>
                </h2>
                <button
                  type="button"
                  onClick={() => setPage((p) => (p >= 5 ? 1 : p + 1))}
                  className="px-3 py-1 rounded-lg border border-[var(--border-color)] text-xs text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] flex items-center gap-1"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
                  换一批
                </button>
              </div>
              {loading ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="aspect-[3/4] rounded-lg bp-shimmer" />
                  ))}
                </div>
              ) : bangumiList.length === 0 ? (
                <EmptyState variant="generic" title="暂无番剧推荐" className="!py-6" />
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-x-4 gap-y-6">
                  {bangumiList.map(renderPosterCard)}
                </div>
              )}
            </section>

            <section className="space-y-3">
              <h2 className="text-base font-semibold flex items-center gap-2">
                <Clapperboard className="w-4 h-4 text-[#00AEEC]" />
                <span>国创推荐</span>
              </h2>
              {!loading && (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-x-4 gap-y-6">
                  {guochuangList.map(renderPosterCard)}
                </div>
              )}
            </section>
          </>
        ) : (
          <section className="space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-3">
              <div className="flex items-center gap-2">
                {CINEMA_CATEGORIES.map((cat) => (
                  <button
                    key={cat.seasonType}
                    type="button"
                    data-testid={`cinema-cat-${cat.seasonType}`}
                    onClick={() => {
                      setCinemaType(cat.seasonType);
                      setPage(1);
                    }}
                    className={`px-3.5 py-1.5 rounded-full text-xs transition-colors ${
                      cinemaType === cat.seasonType
                        ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-semibold"
                        : "bg-[var(--bg-card)] border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setPage((p) => (p >= 5 ? 1 : p + 1))}
                className="px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] flex items-center gap-1"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
                换一批
              </button>
            </div>

            {loading ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
                {Array.from({ length: 12 }).map((_, i) => (
                  <div key={i} className="aspect-[3/4] rounded-lg bp-shimmer" />
                ))}
              </div>
            ) : cinemaList.length === 0 ? (
              <EmptyState variant="generic" title="暂无影视内容" className="!py-8" />
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-x-4 gap-y-6">
                {cinemaList.map(renderPosterCard)}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
};
