import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Film,
  Forward,
  MessageSquare,
  MoreVertical,
  Play,
  RefreshCw,
  ThumbsUp,
  Trash2,
  UserMinus,
  UserPlus,
} from "lucide-react";
import { CommentsSection } from "../components/CommentsSection";
import { ImageLightbox } from "../components/ImageLightbox";
import { EmptyState } from "../components/ui/EmptyState";
import { VideoHoverPreview } from "../components/VideoHoverPreview";
import {
  apiGetDynamicFeed,
  apiGetDynamicPortal,
  apiModifyRelation,
  apiRemoveWatchLater,
  apiToggleWatchLater,
} from "../services/api";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import { useNavStore } from "../store/navStore";
import type { DynamicItem, VideoCardItem } from "../types/bilibili";
import { BiliImage } from "../components/BiliImage";
import { formatRelativeTime, getImageUrl } from "../utils/format";
import { filterDynamicItems } from "../utils/dynamicFilter";

function parseDurationTextToSeconds(text?: string): number {
  if (!text) return 0;
  const parts = text.trim().split(":").map((n) => Number(n));
  if (parts.length < 2 || parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  return parts.reduce((acc, v) => acc * 60 + v, 0);
}

function extractBvidFromUrl(url?: string): string {
  if (!url) return "";
  const m = url.match(/(BV[0-9A-Za-z]{8,})/i);
  return m ? m[1] : "";
}

function parsePgcIds(pgc: NonNullable<DynamicItem["modules"]["module_dynamic"]["major"]>["pgc"]): {
  seasonId?: number;
  epId?: number;
} {
  if (!pgc) return {};
  let seasonId = Number(pgc.season_id || 0) || undefined;
  let epId = Number(pgc.epid || pgc.ep_id || 0) || undefined;
  if (pgc.jump_url) {
    if (!epId) {
      const epMatch = pgc.jump_url.match(/\/ep(\d+)/i);
      if (epMatch) epId = Number(epMatch[1]) || undefined;
    }
    if (!seasonId) {
      const ssMatch = pgc.jump_url.match(/\/ss(\d+)/i);
      if (ssMatch) seasonId = Number(ssMatch[1]) || undefined;
    }
  }
  return { seasonId, epId };
}

function getPgcSubTypeLabel(subType?: number, badgeText?: string): string {
  if (badgeText?.trim()) return badgeText.trim();
  switch (subType) {
    case 1:
      return "番剧";
    case 2:
      return "电影";
    case 3:
      return "纪录片";
    case 4:
      return "国创";
    case 5:
      return "电视剧";
    case 7:
      return "综艺";
    default:
      return "影视";
  }
}

function extractDirectVideoFromDyn(dyn: DynamicItem): VideoCardItem | null {
  const major = dyn.modules.module_dynamic.major;
  const author = dyn.modules.module_author;
  if (major?.archive?.bvid) {
    return {
      bvid: major.archive.bvid,
      aid: Number(major.archive.aid || 0) || 0,
      cid: major.archive.cid,
      title: major.archive.title,
      pic: major.archive.cover,
      duration: parseDurationTextToSeconds(major.archive.duration_text),
      pubdate: author.pub_ts,
      owner: { mid: author.mid || 0, name: author.name || "UP主", face: author.face },
      stat: { view: 0, danmaku: 0 },
      progress: 0,
    };
  }
  if (major?.ugc_season) {
    const ugc = major.ugc_season;
    const bvid = ugc.bvid || extractBvidFromUrl(ugc.jump_url);
    if (bvid) {
      return {
        bvid,
        aid: Number(ugc.aid || 0) || 0,
        title: ugc.title || "合集视频",
        pic: ugc.cover || "",
        duration: parseDurationTextToSeconds(ugc.duration_text),
        pubdate: author.pub_ts,
        owner: { mid: author.mid || 0, name: author.name || "UP主", face: author.face },
        stat: { view: 0, danmaku: 0 },
        progress: 0,
      };
    }
  }
  return null;
}

function extractWatchLaterTarget(dyn: DynamicItem): VideoCardItem | null {
  return extractDirectVideoFromDyn(dyn) || (dyn.orig ? extractDirectVideoFromDyn(dyn.orig) : null);
}

interface PgcTarget {
  seasonId?: number;
  epId?: number;
  title: string;
  badgeLabel: string;
  cover: string;
  showTitle?: string;
  stat?: { play?: string; danmaku?: string };
}

function extractDirectPgcFromDyn(dyn: DynamicItem): PgcTarget | null {
  const pgc = dyn.modules.module_dynamic.major?.pgc;
  if (!pgc) return null;
  const { seasonId, epId } = parsePgcIds(pgc);
  if (!seasonId && !epId) return null;
  return {
    seasonId,
    epId,
    title: pgc.title || dyn.modules.module_author.name || "番剧影视",
    badgeLabel: getPgcSubTypeLabel(pgc.sub_type, pgc.badge?.text),
    cover: pgc.cover || dyn.modules.module_author.face || "",
    showTitle: pgc.show_title,
    stat: pgc.stat,
  };
}

function extractPgcTarget(dyn: DynamicItem): PgcTarget | null {
  return extractDirectPgcFromDyn(dyn) || (dyn.orig ? extractDirectPgcFromDyn(dyn.orig) : null);
}

export const DynamicView: React.FC = () => {
  const { push, openInNewTab, refreshKey } = useNavStore();
  const {
    proxyInfo,
    setLoginModalOpen,
    showToast,
    watchLaterItems,
    addWatchLaterLocal,
    removeWatchLaterLocal,
  } = useAppStore();
  const { data: localData } = useLocalStore();
  const mockMode = localData.settings.mockMode;

  const [typeFilter, setTypeFilter] = useState<"all" | "video">("all");
  const [hideForward, setHideForward] = useState(false);
  const [selectedUpMid, setSelectedUpMid] = useState<number | undefined>(undefined);
  const [upList, setUpList] = useState<Array<{ mid: number; uname: string; face: string; has_update?: boolean }>>([]);
  const [items, setItems] = useState<DynamicItem[]>([]);
  const [offset, setOffset] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [needLogin, setNeedLogin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [openCommentsId, setOpenCommentsId] = useState<string | null>(null);
  const [lightboxImages, setLightboxImages] = useState<{ images: string[]; index: number } | null>(null);
  const [openMoreId, setOpenMoreId] = useState<string | null>(null);
  const [unfollowPendingMid, setUnfollowPendingMid] = useState<number | null>(null);
  const [previewingCardId, setPreviewingCardId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    video?: VideoCardItem | null;
    pgc?: PgcTarget | null;
    dynId: string;
  } | null>(null);

  const moreMenuRef = useRef<HTMLDivElement>(null);
  const ctxMenuRef = useRef<HTMLDivElement>(null);

  const loadData = async (nextOffset = "", append = false) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    try {
      if (!append) {
        const portal = await apiGetDynamicPortal(mockMode);
        if (!portal.needLogin) {
          setUpList(portal.upList || []);
        }
      }
      const res = await apiGetDynamicFeed(mockMode, nextOffset || undefined, typeFilter, selectedUpMid);
      setNeedLogin(res.needLogin);
      setItems((prev) => (append ? [...prev, ...res.items] : res.items));
      setOffset(res.offset);
      setHasMore(res.hasMore);
    } catch (e: any) {
      showToast(`动态加载失败：${String(e?.message || e)}`, "error");
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    void loadData("", false);
  }, [typeFilter, selectedUpMid, mockMode, refreshKey]);

  useEffect(() => {
    if (!openMoreId && !contextMenu) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (moreMenuRef.current && moreMenuRef.current.contains(target)) return;
      if (ctxMenuRef.current && ctxMenuRef.current.contains(target)) return;
      setOpenMoreId(null);
      setContextMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenMoreId(null);
        setContextMenu(null);
      }
    };
    const onWheel = () => {
      setOpenMoreId(null);
      setContextMenu(null);
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("wheel", onWheel);
    };
  }, [openMoreId, contextMenu]);

  const isInWatchLater = (bvid: string, aid?: number) =>
    watchLaterItems.some(
      (item) => (aid && aid > 0 && item.aid === aid) || item.bvid === bvid
    );

  const handleToggleDynamicWatchLater = async (target: VideoCardItem) => {
    const exists = isInWatchLater(target.bvid, target.aid);
    try {
      if (exists) {
        await apiRemoveWatchLater(target.aid || 0, mockMode, target.bvid);
        removeWatchLaterLocal(target.aid, target.bvid);
        showToast("已移出稍后再看", "success");
      } else {
        await apiToggleWatchLater(target.bvid, true, mockMode);
        addWatchLaterLocal(target);
        showToast("已添加到稍后再看", "success");
      }
    } catch (e: any) {
      showToast(String(e?.message || e || "稍后再看操作失败"), "error");
    }
  };

  const openPgcPlayer = (pgc: PgcTarget, newTab = false) => {
    if (!pgc.seasonId && !pgc.epId) {
      showToast("暂无法解析该影视内容标识", "info");
      return;
    }
    const route = {
      page: "bangumi" as const,
      seasonId: pgc.seasonId,
      epId: pgc.epId,
      title: pgc.title,
    };
    if (newTab) openInNewTab(route, true);
    else push(route);
  };

  const handleCardContextMenu = (
    e: React.MouseEvent,
    opts: { dynId: string; video?: VideoCardItem | null; pgc?: PgcTarget | null }
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setOpenMoreId(null);
    const menuWidth = 220;
    const menuHeight = 160;
    setContextMenu({
      x: Math.max(8, Math.min(window.innerWidth - menuWidth - 8, e.clientX)),
      y: Math.max(8, Math.min(window.innerHeight - menuHeight - 8, e.clientY)),
      video: opts.video,
      pgc: opts.pgc,
      dynId: opts.dynId,
    });
  };

  const handleUnfollowUp = async (mid: number, uname: string) => {
    if (unfollowPendingMid === mid) return;
    setOpenMoreId(null);
    setUnfollowPendingMid(mid);
    try {
      await apiModifyRelation(mid, false, mockMode);
      setUpList((prev) => prev.filter((u) => u.mid !== mid));
      if (selectedUpMid === mid) setSelectedUpMid(undefined);
      showToast(`已取消关注「${uname}」`, "info");
    } catch (e: any) {
      showToast(String(e?.message || e || "取消关注失败"), "error");
    } finally {
      setUnfollowPendingMid((cur) => (cur === mid ? null : cur));
    }
  };

  const copyLink = (url: string, label: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(url);
    }
    showToast(`已复制${label}`, "success");
  };

  const extractPics = (dyn: DynamicItem): string[] => {
    const opusPics = dyn.modules.module_dynamic.major?.opus?.pics || [];
    const drawItems = dyn.modules.module_dynamic.major?.draw?.items || [];
    return [
      ...opusPics.map((p) => getImageUrl(p.url, proxyInfo)),
      ...drawItems.map((p) => getImageUrl(p.src, proxyInfo)),
    ].filter(Boolean);
  };

  const renderPlayableVideoCard = (
    video: VideoCardItem,
    opts: {
      dynId: string;
      desc?: string;
      durationText?: string;
      statPlay?: string;
      statDanmaku?: string;
      badge?: string;
    }
  ) => {
    const added = isInWatchLater(video.bvid, video.aid);
    const cardKey = `${opts.dynId}:${video.bvid}`;
    const isPreviewing = previewingCardId === cardKey;
    return (
      <div
        data-testid="dyn-video-card"
        data-bvid={video.bvid}
        onClick={() =>
          push({ page: "video", bvid: video.bvid, cid: video.cid, title: video.title })
        }
        onAuxClick={(e) => {
          if (e.button === 1) {
            e.preventDefault();
            openInNewTab(
              { page: "video", bvid: video.bvid, cid: video.cid, title: video.title },
              true
            );
          }
        }}
        onContextMenu={(e) => handleCardContextMenu(e, { dynId: opts.dynId, video })}
        className="mt-2.5 flex flex-col sm:flex-row gap-3 p-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] hover:border-[var(--accent)]/60 cursor-pointer transition-colors group"
      >
        <VideoHoverPreview
          bvid={video.bvid}
          cid={video.cid}
          pic={video.pic}
          alt={video.title}
          duration={video.duration}
          onPreviewActiveChange={(active) =>
            setPreviewingCardId((prev) =>
              active ? cardKey : prev === cardKey ? null : prev
            )
          }
          className="w-full sm:w-52 aspect-video rounded-lg shrink-0 bg-black/10"
        >
          {opts.badge && (
            <span className="absolute left-1.5 top-1.5 px-1.5 py-0.5 rounded bg-[#00AEEC] text-white text-[10px] font-medium z-20 pointer-events-none">
              {opts.badge}
            </span>
          )}
          <button
            type="button"
            data-testid="dyn-add-watch-later"
            onClick={(e) => {
              e.stopPropagation();
              void handleToggleDynamicWatchLater(video);
            }}
            title={added ? "已加入稍后再看（点击移出）" : "添加到稍后再看"}
            className={`absolute top-1.5 right-1.5 w-7 h-7 rounded-md flex items-center justify-center transition-all z-20 ${
              added
                ? "bg-[var(--accent)] text-[var(--accent-foreground)] opacity-100 shadow"
                : "bg-black/65 text-white opacity-0 group-hover:opacity-100 hover:bg-[var(--accent)] hover:text-[var(--accent-foreground)]"
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
          </button>
          {opts.durationText && !isPreviewing && (
            <span className="absolute right-1.5 bottom-1.5 px-1.5 py-0.5 rounded bg-black/75 text-white text-[11px] font-mono z-[4] pointer-events-none">
              {opts.durationText}
            </span>
          )}
          {!isPreviewing && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/20 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none z-[4]">
              <Play className="w-8 h-8 text-white fill-white" />
            </span>
          )}
        </VideoHoverPreview>
        <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
          <div>
            <h4 className="text-[14px] font-medium line-clamp-2 group-hover:text-[var(--accent)]">
              {video.title}
            </h4>
            {opts.desc && (
              <p className="text-xs text-[var(--text-muted)] line-clamp-2 mt-1">{opts.desc}</p>
            )}
          </div>
          <div className="flex items-center gap-4 text-xs text-[var(--text-muted)] mt-2">
            <span>播放 {opts.statPlay || "0"}</span>
            <span>弹幕 {opts.statDanmaku || "0"}</span>
          </div>
        </div>
      </div>
    );
  };

  const renderCardBody = (dyn: DynamicItem, isNested = false) => {
    const mod = dyn.modules.module_dynamic;
    const major = mod.major;
    const text = mod.desc?.text || major?.opus?.summary?.text || "";
    const opusTitle = major?.opus?.title;
    const archive = major?.archive;
    const ugcSeason = major?.ugc_season;
    const directVideo = extractDirectVideoFromDyn(dyn);
    const pgcTarget = extractDirectPgcFromDyn(dyn);
    const article = major?.article;
    const medialist = major?.medialist;
    const common = major?.common;
    const pics = extractPics(dyn);

    return (
      <div className={isNested ? "mt-2 p-3 rounded-xl bg-[var(--bg-hover)] border border-[var(--border-color)]" : "mt-2"}>
        {isNested && (
          <div className="flex items-center gap-2 mb-1.5 text-xs">
            <button
              type="button"
              onClick={() => {
                if (pgcTarget) {
                  openPgcPlayer(pgcTarget);
                } else {
                  push({
                    page: "space",
                    mid: dyn.modules.module_author.mid,
                    title: dyn.modules.module_author.name,
                  });
                }
              }}
              className="font-medium text-[#00AEEC] hover:underline"
            >
              @{dyn.modules.module_author.name}
            </button>
            <span className="text-[var(--text-muted)]">转发自原动态</span>
          </div>
        )}

        {opusTitle && <div className="text-[14px] font-semibold mb-1">{opusTitle}</div>}
        {text && (
          <p className="text-[13.5px] leading-relaxed whitespace-pre-wrap break-words text-[var(--text-primary)]">
            {text}
          </p>
        )}

        {/* 普通投稿视频 */}
        {archive && directVideo &&
          renderPlayableVideoCard(directVideo, {
            dynId: dyn.id_str,
            desc: archive.desc,
            durationText: archive.duration_text,
            statPlay: archive.stat?.play,
            statDanmaku: archive.stat?.danmaku,
          })}

        {/* 合集更新视频 */}
        {!archive && ugcSeason && directVideo &&
          renderPlayableVideoCard(directVideo, {
            dynId: dyn.id_str,
            desc: ugcSeason.desc,
            durationText: ugcSeason.duration_text,
            statPlay: ugcSeason.stat?.play,
            statDanmaku: ugcSeason.stat?.danmaku,
            badge: ugcSeason.badge?.text || "合集",
          })}

        {/* PGC 影视更新：番剧 / 国创 / 电影 / 纪录片 / 电视剧 / 综艺 */}
        {pgcTarget && (
          <div
            data-testid="dyn-pgc-card"
            onClick={() => openPgcPlayer(pgcTarget)}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                openPgcPlayer(pgcTarget, true);
              }
            }}
            onContextMenu={(e) => handleCardContextMenu(e, { dynId: dyn.id_str, pgc: pgcTarget })}
            className="mt-2.5 flex flex-col sm:flex-row gap-3 p-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] hover:border-[var(--accent)]/60 cursor-pointer transition-colors group"
          >
            <div className="relative w-full sm:w-52 aspect-video rounded-lg overflow-hidden bg-black/10 shrink-0">
              <BiliImage
                src={pgcTarget.cover}
                proxyInfo={proxyInfo}
                fallbackType="cover"
                alt={pgcTarget.title}
                className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform"
              />
              <span className="absolute left-1.5 top-1.5 px-1.5 py-0.5 rounded bg-[var(--accent)] text-[var(--accent-foreground)] text-[10px] font-medium flex items-center gap-1 z-10">
                <Film className="w-2.5 h-2.5" />
                {pgcTarget.badgeLabel}
              </span>
              <span className="absolute inset-0 flex items-center justify-center bg-black/20 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
                <Play className="w-8 h-8 text-white fill-white" />
              </span>
            </div>
            <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
              <div>
                <h4 className="text-[14px] font-medium line-clamp-2 group-hover:text-[var(--accent)]">
                  {pgcTarget.title}
                </h4>
                {pgcTarget.showTitle && (
                  <p className="text-xs text-[var(--text-muted)] line-clamp-2 mt-1">
                    {pgcTarget.showTitle}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-4 text-xs text-[var(--text-muted)] mt-2">
                {pgcTarget.stat?.play && <span>播放 {pgcTarget.stat.play}</span>}
                {pgcTarget.stat?.danmaku && <span>弹幕 {pgcTarget.stat.danmaku}</span>}
                <span className="text-[var(--accent)] font-medium">点击观看正片</span>
              </div>
            </div>
          </div>
        )}

        {/* 专栏 / 播单 / 通用卡片兜底渲染（避免中间空白） */}
        {!archive && !pgcTarget && !directVideo && (article || medialist || common) && (() => {
          const cardTitle = article?.title || medialist?.title || common?.title || "";
          const cardDesc = article?.desc || medialist?.sub_title || common?.desc || "";
          const cardCover = article?.covers?.[0] || medialist?.cover || common?.cover || "";
          const cardBadge = article
            ? "专栏"
            : medialist?.badge?.text || common?.badge?.text || (medialist ? "播单" : "动态");
          const jumpUrl = article?.jump_url || medialist?.jump_url || common?.jump_url || "";
          const bv = extractBvidFromUrl(jumpUrl);

          if (!cardTitle && !cardCover) return null;
          return (
            <div
              onClick={() => {
                if (bv) {
                  push({ page: "video", bvid: bv, title: cardTitle || bv });
                } else if (jumpUrl) {
                  copyLink(jumpUrl.startsWith("//") ? `https:${jumpUrl}` : jumpUrl, "内容链接");
                }
              }}
              className="mt-2.5 flex flex-col sm:flex-row gap-3 p-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] hover:border-[var(--accent)]/60 cursor-pointer transition-colors"
            >
              {cardCover && (
                <div className="relative w-full sm:w-44 aspect-video rounded-lg overflow-hidden bg-black/10 shrink-0">
                  <BiliImage
                    src={cardCover}
                    proxyInfo={proxyInfo}
                    fallbackType="cover"
                    alt={cardTitle}
                    className="w-full h-full object-cover"
                  />
                  <span className="absolute left-1.5 top-1.5 px-1.5 py-0.5 rounded bg-black/70 text-white text-[10px]">
                    {cardBadge}
                  </span>
                </div>
              )}
              <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                <div>
                  <div className="flex items-center gap-1.5 mb-1">
                    {!cardCover && (
                      <span className="px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] text-[10px] font-medium">
                        {cardBadge}
                      </span>
                    )}
                    <FileText className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                    <span className="text-[13.5px] font-medium line-clamp-2">{cardTitle}</span>
                  </div>
                  {cardDesc && (
                    <p className="text-xs text-[var(--text-muted)] line-clamp-2 mt-1">{cardDesc}</p>
                  )}
                </div>
                {jumpUrl && !bv && (
                  <span className="text-[11px] text-[var(--text-muted)] mt-1">
                    点击复制专栏/专题链接
                  </span>
                )}
              </div>
            </div>
          );
        })()}

        {pics.length > 0 && (
          <div
            className={`mt-2.5 grid gap-2 ${
              pics.length === 1
                ? "grid-cols-1 max-w-[340px]"
                : pics.length === 2 || pics.length === 4
                ? "grid-cols-2 max-w-[440px]"
                : "grid-cols-3 max-w-[500px]"
            }`}
          >
            {pics.slice(0, 9).map((src, i) => (
              <button
                key={`${src}-${i}`}
                type="button"
                onClick={() => setLightboxImages({ images: pics, index: i })}
                className="relative aspect-square rounded-lg overflow-hidden bg-black/5 border border-[var(--border-color)] hover:opacity-90"
              >
                <BiliImage
                  src={src}
                  proxyInfo={proxyInfo}
                  fallbackType="cover"
                  alt="动态图片"
                  className="w-full h-full object-cover"
                  loading="lazy"
                />
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };

  if (needLogin) {
    return (
      <div className="h-full flex items-center justify-center p-6">
        <EmptyState
          variant="login"
          title="登录后查看关注 UP 主的纯净动态"
          description="已自动屏蔽商品橱窗、好物推荐与商业转发动态。"
          action={
            <button
              type="button"
              onClick={() => setLoginModalOpen(true)}
              className="bp-btn-press px-5 py-2 rounded-full bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-sm font-medium transition-colors"
            >
              立即扫码登录
            </button>
          }
        />
      </div>
    );
  }

  const { visible: visibleItems, hiddenCount } = useMemo(
    () => filterDynamicItems(items, hideForward),
    [items, hideForward]
  );

  return (
    <div className="h-full overflow-y-auto px-6 py-4">
      <div className="max-w-[920px] mx-auto">
        <div className="flex items-center justify-between gap-4 mb-4 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            {[
              { id: "all", label: "全部动态" },
              { id: "video", label: "视频投稿" },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTypeFilter(t.id as "all" | "video")}
                className={`px-4 py-1.5 rounded-full text-sm transition-colors ${
                  typeFilter === t.id
                    ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-medium"
                    : "bg-[var(--bg-card)] border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {t.label}
              </button>
            ))}

            <button
              type="button"
              data-testid="btn-dynamic-hide-forward"
              aria-pressed={hideForward}
              onClick={() => setHideForward((v) => !v)}
              className={`px-3.5 py-1.5 rounded-full text-xs border transition-colors flex items-center gap-1.5 bp-btn-press ${
                hideForward
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                  : "bg-[var(--bg-card)] border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <span>隐藏转发（仅看原创）</span>
            </button>

            {hideForward && hiddenCount > 0 && (
              <span
                data-testid="dynamic-hidden-forward-badge"
                className="text-[11px] text-[var(--text-muted)] tabular-nums"
              >
                已隐藏 {hiddenCount} 条转发
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => void loadData("", false)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            刷新动态
          </button>
        </div>

        {/* UP 主横向头像筛选项 */}
        {upList.length > 0 && (
          <div className="flex items-center gap-3 overflow-x-auto pb-3 mb-4 border-b border-[var(--border-color)]">
            <button
              type="button"
              onClick={() => setSelectedUpMid(undefined)}
              className={`shrink-0 flex flex-col items-center gap-1 px-2 py-1 rounded-lg ${
                selectedUpMid === undefined ? "text-[var(--accent)] font-medium" : "text-[var(--text-secondary)]"
              }`}
            >
              <div
                className={`w-11 h-11 rounded-full flex items-center justify-center border-2 ${
                  selectedUpMid === undefined ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border-color)]"
                }`}
              >
                <UserPlus className="w-4 h-4" />
              </div>
              <span className="text-[11px] max-w-[60px] truncate">全部 UP</span>
            </button>
            {upList.map((u) => {
              const active = selectedUpMid === u.mid;
              return (
                <button
                  key={u.mid}
                  type="button"
                  onClick={() => setSelectedUpMid(active ? undefined : u.mid)}
                  className={`shrink-0 flex flex-col items-center gap-1 px-1.5 py-1 rounded-lg ${
                    active ? "text-[var(--accent)] font-medium" : "text-[var(--text-secondary)]"
                  }`}
                >
                  <div className="relative">
                    <BiliImage
                      src={u.face}
                      proxyInfo={proxyInfo}
                      fallbackType="avatar"
                      alt={u.uname}
                      className={`w-11 h-11 rounded-full object-cover border-2 ${
                        active ? "border-[var(--accent)]" : "border-transparent"
                      }`}
                    />
                    {u.has_update && (
                      <span className="absolute right-0 top-0 w-2.5 h-2.5 rounded-full bg-[var(--accent)] ring-2 ring-[var(--bg-window)]" />
                    )}
                  </div>
                  <span className="text-[11px] max-w-[64px] truncate">{u.uname}</span>
                </button>
              );
            })}
          </div>
        )}

        {loading ? (
          <div className="space-y-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="p-4 rounded-xl border border-[var(--border-color)] bp-shimmer h-36" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="py-10">
            <EmptyState
              variant="generic"
              title="暂无动态内容"
              description="当前筛选条件下没有可显示的动态，可切换 UP 主或点击刷新。"
            />
          </div>
        ) : (
          <div className="space-y-4">
            {visibleItems.length === 0 && (
              <div className="py-10 border border-dashed border-[var(--border-color)] rounded-xl bg-[var(--bg-card)]/40">
                <EmptyState
                  variant="generic"
                  title="当前已加载的动态均为转发"
                  description={`已隐藏 ${hiddenCount} 条转发动态，可点击下方「加载更多动态」继续获取原创内容，或关闭隐藏转发。`}
                  action={
                    <button
                      type="button"
                      onClick={() => setHideForward(false)}
                      className="px-4 py-1.5 rounded-full bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-medium bp-btn-press transition-colors"
                    >
                      显示全部动态
                    </button>
                  }
                />
              </div>
            )}
            {visibleItems.map((dyn) => {
              const author = dyn.modules.module_author;
              const stat = dyn.modules.module_stat;
              const commentOid = Number(dyn.basic?.comment_id_str || dyn.id_str || 0);
              const commentType = dyn.basic?.comment_type || 17;
              const commentsExpanded = openCommentsId === dyn.id_str;
              const watchLaterTarget = extractWatchLaterTarget(dyn);
              const topPgc = extractPgcTarget(dyn);
              const isPgcAuthor =
                Boolean(topPgc) &&
                (dyn.type === "DYNAMIC_TYPE_PGC" ||
                  dyn.type === "DYNAMIC_TYPE_PGC_UNION" ||
                  author.type === "AUTHOR_TYPE_PGC");
              const addedToWatchLater = watchLaterTarget
                ? isInWatchLater(watchLaterTarget.bvid, watchLaterTarget.aid)
                : false;

              const handleAuthorClick = () => {
                if (isPgcAuthor && topPgc) {
                  openPgcPlayer(topPgc);
                } else if (author.mid > 0) {
                  push({ page: "space", mid: author.mid, title: author.name });
                }
              };

              return (
                <article
                  key={dyn.id_str}
                  data-testid="dynamic-item"
                  className="p-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] shadow-sm relative"
                >
                  <div className="flex items-center gap-3">
                    <BiliImage
                      src={author.face}
                      proxyInfo={proxyInfo}
                      fallbackType="avatar"
                      alt={author.name}
                      onClick={handleAuthorClick}
                      className="w-10 h-10 rounded-full object-cover cursor-pointer border border-[var(--border-color)]"
                    />
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={handleAuthorClick}
                        className="text-sm font-medium hover:text-[var(--accent)] transition-colors text-left"
                      >
                        {author.name}
                      </button>
                      <div className="text-xs text-[var(--text-muted)]">
                        {author.pub_time || (author.pub_ts ? formatRelativeTime(author.pub_ts) : "刚刚")}
                      </div>
                    </div>

                    {/* 右上角 ⋮ 更多操作菜单（对齐官方客户端：稍后再看 / 新标签打开 / 复制动态地址 / 取消关注） */}
                    <div className="relative shrink-0">
                      <button
                        type="button"
                        data-testid="dyn-more-btn"
                        aria-label="更多操作"
                        onClick={(e) => {
                          e.stopPropagation();
                          setContextMenu(null);
                          setOpenMoreId((prev) => (prev === dyn.id_str ? null : dyn.id_str));
                        }}
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>

                      {openMoreId === dyn.id_str && (
                        <div
                          ref={moreMenuRef}
                          data-testid="dyn-more-menu"
                          onClick={(e) => e.stopPropagation()}
                          className="absolute right-0 top-9 w-44 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-2xl py-1.5 text-xs text-[var(--text-primary)] z-30"
                        >
                          {watchLaterTarget && (
                            <button
                              type="button"
                              data-testid="dyn-menu-watch-later"
                              onClick={() => {
                                setOpenMoreId(null);
                                void handleToggleDynamicWatchLater(watchLaterTarget);
                              }}
                              className="w-full px-3 py-2 text-left hover:bg-[var(--bg-hover)] flex items-center gap-2 transition-colors"
                            >
                              {addedToWatchLater ? (
                                <>
                                  <Trash2 className="w-3.5 h-3.5 text-[var(--accent)]" />
                                  <span className="text-[var(--accent)]">移出稍后再看</span>
                                </>
                              ) : (
                                <>
                                  <Clock className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                                  <span>稍后再看</span>
                                </>
                              )}
                            </button>
                          )}

                          {(watchLaterTarget || topPgc) && (
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMoreId(null);
                                if (watchLaterTarget) {
                                  openInNewTab(
                                    {
                                      page: "video",
                                      bvid: watchLaterTarget.bvid,
                                      cid: watchLaterTarget.cid,
                                      title: watchLaterTarget.title,
                                    },
                                    true
                                  );
                                } else if (topPgc) {
                                  openPgcPlayer(topPgc, true);
                                }
                              }}
                              className="w-full px-3 py-2 text-left hover:bg-[var(--bg-hover)] flex items-center gap-2 transition-colors"
                            >
                              <ExternalLink className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                              <span>在新标签页打开</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              setOpenMoreId(null);
                              copyLink(`https://t.bilibili.com/${dyn.id_str}`, "动态地址");
                            }}
                            className="w-full px-3 py-2 text-left hover:bg-[var(--bg-hover)] flex items-center gap-2 transition-colors"
                          >
                            <Copy className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                            <span>复制动态地址</span>
                          </button>

                          {!isPgcAuthor && author.mid > 0 && (
                            <>
                              <div className="my-1 border-t border-[var(--divider-color)]" />
                              <button
                                type="button"
                                disabled={unfollowPendingMid === author.mid}
                                onClick={() => void handleUnfollowUp(author.mid, author.name)}
                                className="w-full px-3 py-2 text-left hover:bg-red-500/10 text-red-500 flex items-center gap-2 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                <UserMinus className="w-3.5 h-3.5" />
                                <span>取消关注</span>
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {renderCardBody(dyn, false)}
                  {dyn.orig && renderCardBody(dyn.orig, true)}

                  <div className="mt-3 pt-2.5 border-t border-[var(--border-color)] flex items-center gap-6 text-xs text-[var(--text-secondary)]">
                    <span className="flex items-center gap-1.5">
                      <Forward className="w-3.5 h-3.5" />
                      {stat?.forward?.count ?? 0}
                    </span>
                    <button
                      type="button"
                      onClick={() => setOpenCommentsId(commentsExpanded ? null : dyn.id_str)}
                      className={`flex items-center gap-1.5 hover:text-[var(--accent)] ${
                        commentsExpanded ? "text-[var(--accent)] font-medium" : ""
                      }`}
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      {stat?.comment?.count ?? 0} {commentsExpanded ? "收起评论" : "评论"}
                    </button>
                    <span className="flex items-center gap-1.5">
                      <ThumbsUp className="w-3.5 h-3.5" />
                      {stat?.like?.count ?? 0}
                    </span>
                  </div>

                  {commentsExpanded && commentOid > 0 && (
                    <div className="mt-3 pt-3 border-t border-[var(--border-color)]">
                      <CommentsSection
                        oid={commentOid}
                        replyType={commentType}
                        totalCount={stat?.comment?.count ?? 0}
                        upMid={author.mid}
                      />
                    </div>
                  )}
                </article>
              );
            })}

            {hasMore && (
              <div className="py-4 flex justify-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadData(offset, true)}
                  className="px-6 py-2 rounded-full border border-[var(--border-color)] text-sm hover:bg-[var(--bg-hover)] disabled:opacity-50"
                >
                  {loadingMore ? "加载中..." : "加载更多动态"}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 动态视频 / PGC 卡片右键菜单 */}
      {contextMenu &&
        createPortal(
          <div
            ref={ctxMenuRef}
            data-testid="dyn-card-context-menu"
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onContextMenu={(e) => e.preventDefault()}
            className="fixed w-[220px] rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-2xl py-1.5 text-xs text-[var(--text-primary)] z-[80] select-none"
          >
            <button
              type="button"
              onClick={() => {
                const target = contextMenu;
                setContextMenu(null);
                if (target.video) {
                  openInNewTab(
                    {
                      page: "video",
                      bvid: target.video.bvid,
                      cid: target.video.cid,
                      title: target.video.title,
                    },
                    true
                  );
                } else if (target.pgc) {
                  openPgcPlayer(target.pgc, true);
                }
              }}
              className="w-full px-3 py-2 text-left hover:bg-[var(--bg-hover)] flex items-center gap-2 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
              <span>在新标签页打开</span>
            </button>

            {contextMenu.video && (() => {
              const added = isInWatchLater(contextMenu.video.bvid, contextMenu.video.aid);
              return (
                <button
                  type="button"
                  data-testid="dyn-ctx-watch-later"
                  onClick={() => {
                    const v = contextMenu.video!;
                    setContextMenu(null);
                    void handleToggleDynamicWatchLater(v);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-[var(--bg-hover)] flex items-center gap-2 transition-colors"
                >
                  {added ? (
                    <>
                      <Trash2 className="w-3.5 h-3.5 text-[var(--accent)]" />
                      <span className="text-[var(--accent)]">移出稍后再看</span>
                    </>
                  ) : (
                    <>
                      <Clock className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                      <span>加入稍后再看</span>
                    </>
                  )}
                </button>
              );
            })()}

            <button
              type="button"
              onClick={() => {
                const target = contextMenu;
                setContextMenu(null);
                if (target.video) {
                  copyLink(`https://www.bilibili.com/video/${target.video.bvid}`, "视频链接");
                } else if (target.pgc?.epId) {
                  copyLink(`https://www.bilibili.com/bangumi/play/ep${target.pgc.epId}`, "剧集链接");
                } else if (target.pgc?.seasonId) {
                  copyLink(`https://www.bilibili.com/bangumi/play/ss${target.pgc.seasonId}`, "剧集链接");
                } else {
                  copyLink(`https://t.bilibili.com/${target.dynId}`, "动态地址");
                }
              }}
              className="w-full px-3 py-2 text-left hover:bg-[var(--bg-hover)] flex items-center gap-2 transition-colors"
            >
              <Copy className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
              <span>{contextMenu.video ? "复制视频链接" : "复制播放链接"}</span>
            </button>
          </div>,
          document.body
        )}

      {lightboxImages && (
        <ImageLightbox
          images={lightboxImages.images}
          initialIndex={lightboxImages.index}
          onClose={() => setLightboxImages(null)}
        />
      )}
    </div>
  );
};
