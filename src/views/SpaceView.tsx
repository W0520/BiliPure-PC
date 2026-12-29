import React, { useEffect, useState } from "react";
import { Compass, Loader2, Play, UserCheck, UserPlus, Users, Video } from "lucide-react";
import { EmptyState } from "../components/ui/EmptyState";
import { GridDensityButton } from "../components/GridDensityButton";
import { VideoCard } from "../components/VideoCard";
import {
  apiGetDynamicFeed,
  apiGetSpaceInfo,
  apiGetSpaceVideos,
  apiGetUserFollowers,
  apiGetUserFollowings,
  apiModifyRelation,
} from "../services/api";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import { useNavStore } from "../store/navStore";
import type {
  DynamicItem,
  RelationUserItem,
  SpaceTabId,
  VideoCardItem,
} from "../types/bilibili";
import { BiliImage } from "../components/BiliImage";
import { formatCount, formatRelativeTime } from "../utils/format";
import { getGridColumnsClass } from "../utils/uiPreferences";

interface Props {
  mid: number;
  initialTab?: SpaceTabId;
}

const SPACE_TABS: Array<{ id: SpaceTabId; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: "videos", label: "投稿视频", icon: Video },
  { id: "dynamics", label: "动态", icon: Compass },
  { id: "following", label: "关注", icon: Users },
  { id: "followers", label: "粉丝", icon: Users },
];

export const SpaceView: React.FC<Props> = ({ mid, initialTab = "videos" }) => {
  const { updateTitle, push, refreshKey } = useNavStore();
  const { proxyInfo, showToast } = useAppStore();
  const { data: localData } = useLocalStore();
  const mockMode = localData.settings.mockMode;
  const gridClass = getGridColumnsClass(localData.uiPreferences?.gridDensity || "auto");

  const [activeTab, setActiveTab] = useState<SpaceTabId>(initialTab);
  const [spaceInfo, setSpaceInfo] = useState<any>(null);
  const [followed, setFollowed] = useState(false);
  const [followPending, setFollowPending] = useState(false);

  // 投稿视频状态
  const [order, setOrder] = useState<"pubdate" | "click" | "stow">("pubdate");
  const [videos, setVideos] = useState<VideoCardItem[]>([]);
  const [videoPage, setVideoPage] = useState(1);
  const [videosLoading, setVideosLoading] = useState(true);

  // 动态状态
  const [dynamics, setDynamics] = useState<DynamicItem[]>([]);
  const [dynOffset, setDynOffset] = useState("");
  const [dynHasMore, setDynHasMore] = useState(false);
  const [dynLoading, setDynLoading] = useState(false);
  const [dynLoadedMid, setDynLoadedMid] = useState<number | null>(null);

  // 关注 / 粉丝状态
  const [followings, setFollowings] = useState<RelationUserItem[]>([]);
  const [followingPage, setFollowingPage] = useState(1);
  const [followingTotal, setFollowingTotal] = useState(0);
  const [followingHasMore, setFollowingHasMore] = useState(false);
  const [followingLoading, setFollowingLoading] = useState(false);

  const [followers, setFollowers] = useState<RelationUserItem[]>([]);
  const [followerPage, setFollowerPage] = useState(1);
  const [followerTotal, setFollowerTotal] = useState(0);
  const [followerHasMore, setFollowerHasMore] = useState(false);
  const [followerLoading, setFollowerLoading] = useState(false);

  useEffect(() => {
    setActiveTab(initialTab || "videos");
  }, [mid, initialTab]);

  useEffect(() => {
    setVideoPage(1);
    setFollowingPage(1);
    setFollowerPage(1);
    setDynamics([]);
    setDynOffset("");
    setDynHasMore(false);
    setDynLoadedMid(null);
  }, [mid]);

  useEffect(() => {
    let active = true;
    const loadInfo = async () => {
      try {
        const res = await apiGetSpaceInfo(mid, mockMode);
        if (!active) return;
        setSpaceInfo(res);
        setFollowed(Boolean(res?.info?.is_followed));
        updateTitle(`${res?.info?.name || "UP主"}的空间`);
      } catch (e: any) {
        showToast(`空间信息加载失败：${String(e?.message || e)}`, "error");
      }
    };
    void loadInfo();
    return () => {
      active = false;
    };
  }, [mid, mockMode, refreshKey]);

  useEffect(() => {
    if (activeTab !== "videos") return;
    let active = true;
    const loadVideos = async () => {
      setVideosLoading(true);
      try {
        const list = await apiGetSpaceVideos(mid, order, videoPage, mockMode);
        if (active) setVideos(list);
      } catch (e: any) {
        showToast(`投稿列表加载失败：${String(e?.message || e)}`, "error");
      } finally {
        if (active) setVideosLoading(false);
      }
    };
    void loadVideos();
    return () => {
      active = false;
    };
  }, [mid, activeTab, order, videoPage, mockMode, refreshKey]);

  const loadDynamics = async (reset = false) => {
    if (!mid || mid <= 0) return;
    setDynLoading(true);
    try {
      const res = await apiGetDynamicFeed(mockMode, reset ? undefined : dynOffset, "all", mid);
      setDynamics((prev) => (reset ? res.items : [...prev, ...res.items]));
      setDynOffset(res.offset);
      setDynHasMore(res.hasMore);
      setDynLoadedMid(mid);
    } catch (e: any) {
      showToast(`动态加载失败：${String(e?.message || e)}`, "error");
    } finally {
      setDynLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab !== "dynamics") return;
    if (dynLoadedMid === mid && refreshKey === 0) return;
    void loadDynamics(true);
  }, [mid, activeTab, mockMode, refreshKey]);

  useEffect(() => {
    if (activeTab !== "following") return;
    let active = true;
    const load = async () => {
      setFollowingLoading(true);
      try {
        const res = await apiGetUserFollowings(mid, followingPage, 24, mockMode);
        if (!active) return;
        setFollowings(res.list);
        setFollowingTotal(res.total);
        setFollowingHasMore(res.hasMore);
      } catch (e: any) {
        showToast(`关注列表加载失败：${String(e?.message || e)}`, "error");
      } finally {
        if (active) setFollowingLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [mid, activeTab, followingPage, mockMode, refreshKey]);

  useEffect(() => {
    if (activeTab !== "followers") return;
    let active = true;
    const load = async () => {
      setFollowerLoading(true);
      try {
        const res = await apiGetUserFollowers(mid, followerPage, 24, mockMode);
        if (!active) return;
        setFollowers(res.list);
        setFollowerTotal(res.total);
        setFollowerHasMore(res.hasMore);
      } catch (e: any) {
        showToast(`粉丝列表加载失败：${String(e?.message || e)}`, "error");
      } finally {
        if (active) setFollowerLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [mid, activeTab, followerPage, mockMode, refreshKey]);

  const handleToggleFollow = async () => {
    if (followPending) return;
    setFollowPending(true);
    const next = !followed;
    setFollowed(next);
    try {
      await apiModifyRelation(mid, next, mockMode);
      showToast(next ? "已关注 UP 主" : "已取消关注", "success");
    } catch (e: any) {
      setFollowed(!next);
      showToast(String(e?.message || e), "error");
    } finally {
      setFollowPending(false);
    }
  };

  const info = spaceInfo?.info;
  const relation = spaceInfo?.relation;
  const upstat = spaceInfo?.upstat;

  const renderUserGrid = (
    list: RelationUserItem[],
    loading: boolean,
    pageNum: number,
    hasMore: boolean,
    total: number,
    setPageNum: React.Dispatch<React.SetStateAction<number>>,
    emptyTitle: string
  ) => (
    <div className="space-y-4">
      <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
        <span>共 {total} 人</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={pageNum <= 1 || loading}
            onClick={() => setPageNum((p) => Math.max(1, p - 1))}
            className="px-3 py-1 rounded border border-[var(--border-color)] disabled:opacity-40"
          >
            上一页
          </button>
          <span>第 {pageNum} 页</span>
          <button
            type="button"
            disabled={!hasMore || loading}
            onClick={() => setPageNum((p) => p + 1)}
            className="px-3 py-1 rounded border border-[var(--border-color)] disabled:opacity-40"
          >
            下一页
          </button>
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {Array.from({ length: 9 }).map((_, i) => (
            <div key={i} className="h-20 rounded-xl bp-shimmer" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <div className="py-10">
          <EmptyState
            variant="generic"
            title={emptyTitle}
            description="该用户的此列表当前为空或设置为隐私不可见。"
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {list.map((u) => (
            <button
              key={u.mid}
              type="button"
              onClick={() => push({ page: "space", mid: u.mid, spaceTab: "videos", title: u.uname })}
              className="bp-surface-card p-3.5 rounded-xl flex items-center gap-3 text-left hover:border-[var(--accent)] transition-colors"
            >
              <BiliImage
                src={u.face}
                proxyInfo={proxyInfo}
                fallbackType="avatar"
                alt={u.uname}
                className="w-12 h-12 rounded-full object-cover shrink-0 bg-[var(--bg-elevated)]"
              />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
                  {u.uname}
                </div>
                <div className="text-xs text-[var(--text-muted)] line-clamp-2 mt-0.5">
                  {u.sign || "这个人很懒，什么都没有写"}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="h-full overflow-y-auto px-6 py-4">
      <div className="max-w-[1440px] mx-auto">
        {/* 头部名片 */}
        <div className="rounded-xl overflow-hidden border border-[var(--border-color)] bg-[var(--bg-card)] mb-4">
          <div className="h-32 w-full relative bg-gradient-to-r from-[var(--accent-soft)] via-[#00AEEC]/20 to-[var(--accent-soft)] overflow-hidden">
            {info?.top_photo && (
              <BiliImage
                src={info.top_photo}
                proxyInfo={proxyInfo}
                fallbackType="banner"
                alt="空间头图"
                className="w-full h-full object-cover opacity-80"
              />
            )}
          </div>
          <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <BiliImage
                src={info?.face || ""}
                proxyInfo={proxyInfo}
                fallbackType="avatar"
                alt={info?.name || "UP主"}
                className="w-16 h-16 rounded-full object-cover border-2 border-white shadow -mt-8 relative bg-[var(--bg-card)]"
              />
              <div>
                <h1 className="text-lg font-semibold">{info?.name || `UID ${mid}`}</h1>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  {info?.sign || "这个人很懒，什么都没有写"}
                </p>
                <div className="flex items-center gap-4 text-xs text-[var(--text-secondary)] mt-1.5">
                  <button
                    type="button"
                    onClick={() => setActiveTab("followers")}
                    className="hover:text-[var(--accent)] transition-colors"
                  >
                    粉丝 {formatCount(relation?.follower || 0)}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab("following")}
                    className="hover:text-[var(--accent)] transition-colors"
                  >
                    关注 {formatCount(relation?.following || 0)}
                  </button>
                  <span>获赞 {formatCount(upstat?.likes || 0)}</span>
                  <span>总播放 {formatCount(upstat?.archive?.view || 0)}</span>
                </div>
              </div>
            </div>

            <button
              type="button"
              disabled={followPending}
              onClick={() => void handleToggleFollow()}
              className={`px-4 py-2 rounded-lg text-xs font-medium flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed ${
                followed
                  ? "bg-[var(--bg-hover)] text-[var(--text-secondary)] border border-[var(--border-color)]"
                  : "bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)]"
              }`}
            >
              {followed ? <UserCheck className="w-4 h-4" /> : <UserPlus className="w-4 h-4" />}
              {followed ? "已关注" : "关注"}
            </button>
          </div>

          {/* 空间多标签栏 */}
          <div className="px-6 border-t border-[var(--divider-color)] flex items-center gap-1 overflow-x-auto">
            {SPACE_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`space-tab-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  className={`relative px-4 py-2.5 text-xs font-medium flex items-center gap-1.5 transition-colors shrink-0 ${
                    active
                      ? "text-[var(--accent)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                  {active && (
                    <span className="absolute left-3 right-3 bottom-0 h-[2px] rounded-full bg-[var(--accent)]" />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* 内容区 */}
        {activeTab === "videos" && (
          <>
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                {[
                  { id: "pubdate", label: "最新发布" },
                  { id: "click", label: "最多播放" },
                  { id: "stow", label: "最多收藏" },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setOrder(item.id as "pubdate" | "click" | "stow");
                      setVideoPage(1);
                    }}
                    className={`px-3.5 py-1.5 rounded-full text-xs ${
                      order === item.id
                        ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-medium"
                        : "bg-[var(--bg-card)] border border-[var(--border-color)] text-[var(--text-secondary)]"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 text-xs">
                <GridDensityButton />
                <button
                  type="button"
                  disabled={videoPage <= 1}
                  onClick={() => setVideoPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1 rounded border border-[var(--border-color)] disabled:opacity-40"
                >
                  上一页
                </button>
                <span>第 {videoPage} 页</span>
                <button
                  type="button"
                  disabled={videos.length === 0}
                  onClick={() => setVideoPage((p) => p + 1)}
                  className="px-3 py-1 rounded border border-[var(--border-color)] disabled:opacity-40"
                >
                  下一页
                </button>
              </div>
            </div>

            {videosLoading ? (
              <div className={`grid ${gridClass} gap-4`}>
                {Array.from({ length: 10 }).map((_, i) => (
                  <div key={i}>
                    <div className="aspect-video rounded-xl bp-shimmer" />
                    <div className="mt-2 h-4 rounded bp-shimmer w-5/6" />
                    <div className="mt-1.5 h-3 rounded bp-shimmer w-1/2" />
                  </div>
                ))}
              </div>
            ) : videos.length === 0 ? (
              <div className="py-10">
                <EmptyState
                  variant="generic"
                  title="暂无投稿视频"
                  description="该 UP 主当前页面没有可显示的视频投稿。"
                />
              </div>
            ) : (
              <div className={`grid ${gridClass} gap-x-4 gap-y-6`}>
                {videos.map((v) => (
                  <VideoCard key={v.bvid} video={v} />
                ))}
              </div>
            )}
          </>
        )}

        {activeTab === "dynamics" && (
          <div className="max-w-3xl space-y-3">
            {dynLoading && dynamics.length === 0 ? (
              <div className="py-16 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
                <Loader2 className="w-5 h-5 animate-spin text-[var(--accent)]" />
                <span>正在加载动态...</span>
              </div>
            ) : dynamics.length === 0 ? (
              <div className="py-10">
                <EmptyState
                  variant="generic"
                  title="暂无可显示的动态"
                  description="暂未获取到该用户发布的动态，或需要登录后查看。"
                />
              </div>
            ) : (
              <>
                {dynamics.map((dyn) => {
                  const author = dyn.modules.module_author;
                  const major = dyn.modules.module_dynamic.major;
                  const descText = dyn.modules.module_dynamic.desc?.text?.trim();
                  const archive = major?.archive;
                  const pics =
                    major?.opus?.pics?.map((p) => p.url) ||
                    major?.draw?.items?.map((p) => p.src) ||
                    [];
                  const timeLabel =
                    author.pub_time || (author.pub_ts ? formatRelativeTime(author.pub_ts) : "");
                  return (
                    <div
                      key={dyn.id_str}
                      className="bp-surface-card p-4 rounded-xl space-y-2.5"
                    >
                      <div className="flex items-center gap-2.5">
                        <BiliImage
                          src={author.face}
                          proxyInfo={proxyInfo}
                          fallbackType="avatar"
                          alt={author.name}
                          className="w-9 h-9 rounded-full object-cover bg-[var(--bg-elevated)]"
                        />
                        <div>
                          <div className="text-sm font-semibold text-[var(--text-primary)]">
                            {author.name}
                          </div>
                          {timeLabel && (
                            <div className="text-[11px] text-[var(--text-muted)]">{timeLabel}</div>
                          )}
                        </div>
                      </div>

                      {(descText || major?.opus?.summary?.text) && (
                        <p className="text-sm text-[var(--text-primary)] whitespace-pre-wrap leading-relaxed">
                          {descText || major?.opus?.summary?.text}
                        </p>
                      )}

                      {archive?.bvid && (
                        <button
                          type="button"
                          onClick={() =>
                            push({ page: "video", bvid: archive.bvid, title: archive.title })
                          }
                          className="w-full rounded-xl overflow-hidden border border-[var(--border-color)] bg-[var(--bg-surface)] hover:border-[var(--accent)] transition-colors flex flex-col sm:flex-row text-left"
                        >
                          <div className="relative sm:w-56 aspect-video shrink-0 bg-[var(--bg-elevated)]">
                            <BiliImage
                              src={archive.cover}
                              proxyInfo={proxyInfo}
                              fallbackType="cover"
                              alt={archive.title}
                              className="w-full h-full object-cover"
                            />
                            <div className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/70 text-white text-[10px] flex items-center gap-1">
                              <Play className="w-2.5 h-2.5 fill-white" />
                              {archive.duration_text || "视频"}
                            </div>
                          </div>
                          <div className="p-3 min-w-0 flex-1 flex flex-col justify-between">
                            <div className="text-sm font-medium text-[var(--text-primary)] line-clamp-2">
                              {archive.title}
                            </div>
                            {archive.desc && (
                              <div className="text-xs text-[var(--text-muted)] line-clamp-2 mt-1">
                                {archive.desc}
                              </div>
                            )}
                          </div>
                        </button>
                      )}

                      {!archive?.bvid && pics.length > 0 && (
                        <div className="grid grid-cols-3 gap-2 max-w-md">
                          {pics.slice(0, 6).map((src, i) => (
                            <BiliImage
                              key={i}
                              src={src}
                              proxyInfo={proxyInfo}
                              fallbackType="cover"
                              alt="动态图片"
                              className="aspect-square rounded-lg object-cover bg-[var(--bg-elevated)]"
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}

                {dynHasMore && (
                  <div className="pt-2 flex justify-center">
                    <button
                      type="button"
                      disabled={dynLoading}
                      onClick={() => void loadDynamics(false)}
                      className="px-5 py-2 rounded-lg text-xs font-medium border border-[var(--border-color)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                    >
                      {dynLoading ? "加载中..." : "加载更多动态"}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {activeTab === "following" &&
          renderUserGrid(
            followings,
            followingLoading,
            followingPage,
            followingHasMore,
            followingTotal,
            setFollowingPage,
            "暂无关注列表"
          )}

        {activeTab === "followers" &&
          renderUserGrid(
            followers,
            followerLoading,
            followerPage,
            followerHasMore,
            followerTotal,
            setFollowerPage,
            "暂无粉丝列表"
          )}
      </div>
    </div>
  );
};
