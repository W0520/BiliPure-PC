import React, { useEffect, useRef, useState } from "react";
import {
  ChevronRight,
  Compass,
  Loader2,
  LogOut,
  Play,
  RefreshCw,
  User,
} from "lucide-react";
import {
  apiGetDynamicFeed,
  apiGetUserFollowers,
  apiGetUserFollowings,
} from "../services/api";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import { useNavStore } from "../store/navStore";
import type {
  DynamicItem,
  RelationUserItem,
  SpaceTabId,
} from "../types/bilibili";
import { formatRelativeTime } from "../utils/format";
import { BiliImage } from "./BiliImage";

type SubmenuKind = "following" | "followers" | "dynamics";

interface CacheEntry<T> {
  ts: number;
  data: T;
}

const CACHE_TTL_MS = 60_000;

function extractDynamicPreview(dyn: DynamicItem): {
  title: string;
  sub: string;
  cover?: string;
  bvid?: string;
} {
  const major = dyn.modules.module_dynamic.major;
  const author = dyn.modules.module_author;
  const timeText = author.pub_time || (author.pub_ts ? formatRelativeTime(author.pub_ts) : "");
  if (major?.archive?.bvid) {
    return {
      title: major.archive.title || "视频动态",
      sub: timeText ? `投稿视频 · ${timeText}` : "投稿视频",
      cover: major.archive.cover,
      bvid: major.archive.bvid,
    };
  }
  const desc = dyn.modules.module_dynamic.desc?.text?.trim();
  const opusText = major?.opus?.summary?.text?.trim() || major?.opus?.title?.trim();
  const cover =
    major?.opus?.pics?.[0]?.url ||
    major?.draw?.items?.[0]?.src ||
    major?.article?.covers?.[0];
  return {
    title: desc || opusText || "发布了一条动态",
    sub: timeText || "个人动态",
    cover,
  };
}

export const ProfileHoverMenu: React.FC<{ compact: boolean }> = ({ compact }) => {
  const { push } = useNavStore();
  const { user, proxyInfo, setLoginModalOpen, logout } = useAppStore();
  const { data: localData } = useLocalStore();
  const mockMode = localData.settings.mockMode;

  const [open, setOpen] = useState(false);
  const [activeSubmenu, setActiveSubmenu] = useState<SubmenuKind | null>(null);
  const [loadingSub, setLoadingSub] = useState<SubmenuKind | null>(null);
  const [errorSub, setErrorSub] = useState<string | null>(null);

  const [followings, setFollowings] = useState<RelationUserItem[]>([]);
  const [followers, setFollowers] = useState<RelationUserItem[]>([]);
  const [dynamics, setDynamics] = useState<DynamicItem[]>([]);

  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const submenuTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cacheRef = useRef<{
    mid?: number;
    following?: CacheEntry<RelationUserItem[]>;
    followers?: CacheEntry<RelationUserItem[]>;
    dynamics?: CacheEntry<DynamicItem[]>;
  }>({});

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
      if (submenuTimerRef.current) clearTimeout(submenuTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (cacheRef.current.mid !== user.mid) {
      cacheRef.current = { mid: user.mid };
      setFollowings([]);
      setFollowers([]);
      setDynamics([]);
    }
  }, [user.mid]);

  const clearCloseTimer = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const handleContainerEnter = () => {
    if (!user.isLogin) return;
    clearCloseTimer();
    setOpen(true);
  };

  const handleContainerLeave = () => {
    if (!user.isLogin) return;
    clearCloseTimer();
    closeTimerRef.current = setTimeout(() => {
      setOpen(false);
      setActiveSubmenu(null);
    }, 180);
  };

  const closeImmediately = () => {
    clearCloseTimer();
    if (submenuTimerRef.current) {
      clearTimeout(submenuTimerRef.current);
      submenuTimerRef.current = null;
    }
    setOpen(false);
    setActiveSubmenu(null);
  };

  const loadSubmenuData = async (kind: SubmenuKind, force = false) => {
    if (!user.mid || user.mid <= 0) return;
    const now = Date.now();
    const cached = cacheRef.current[kind];
    if (!force && cached && now - cached.ts < CACHE_TTL_MS) {
      if (kind === "following") setFollowings(cached.data as RelationUserItem[]);
      if (kind === "followers") setFollowers(cached.data as RelationUserItem[]);
      if (kind === "dynamics") setDynamics(cached.data as DynamicItem[]);
      setErrorSub(null);
      return;
    }

    setLoadingSub(kind);
    setErrorSub(null);
    try {
      if (kind === "following") {
        const res = await apiGetUserFollowings(user.mid, 1, 12, mockMode);
        cacheRef.current.following = { ts: Date.now(), data: res.list };
        setFollowings(res.list);
      } else if (kind === "followers") {
        const res = await apiGetUserFollowers(user.mid, 1, 12, mockMode);
        cacheRef.current.followers = { ts: Date.now(), data: res.list };
        setFollowers(res.list);
      } else {
        const res = await apiGetDynamicFeed(mockMode, undefined, "all", user.mid);
        const sliced = res.items.slice(0, 10);
        cacheRef.current.dynamics = { ts: Date.now(), data: sliced };
        setDynamics(sliced);
      }
    } catch (e: any) {
      setErrorSub(String(e?.message || e || "加载失败"));
    } finally {
      setLoadingSub((prev) => (prev === kind ? null : prev));
    }
  };

  const handleStatEnter = (kind: SubmenuKind) => {
    if (submenuTimerRef.current) clearTimeout(submenuTimerRef.current);
    setActiveSubmenu(kind);
    void loadSubmenuData(kind);
  };

  const goToSpaceTab = (tab: SpaceTabId) => {
    if (!user.mid) return;
    closeImmediately();
    push({ page: "space", mid: user.mid, spaceTab: tab, title: user.uname });
  };

  const renderStatButton = (kind: SubmenuKind, label: string, count: number) => {
    const active = activeSubmenu === kind;
    return (
      <button
        key={kind}
        type="button"
        data-testid={`profile-stat-${kind}`}
        onMouseEnter={() => handleStatEnter(kind)}
        onFocus={() => handleStatEnter(kind)}
        onClick={() => goToSpaceTab(kind)}
        className={`group rounded-lg py-1.5 px-1 transition-colors flex flex-col items-center justify-center ${
          active
            ? "bg-[var(--accent-soft)] text-[var(--accent)]"
            : "hover:bg-[var(--bg-hover)] text-[var(--text-primary)]"
        }`}
        title={`悬停预览 · 点击查看全部${label}`}
      >
        <div className="font-semibold text-xs leading-tight">{count}</div>
        <div
          className={`text-[11px] flex items-center gap-0.5 mt-0.5 ${
            active ? "text-[var(--accent)]" : "text-[var(--text-muted)] group-hover:text-[var(--text-secondary)]"
          }`}
        >
          <span>{label}</span>
          <ChevronRight className="w-2.5 h-2.5 opacity-60" />
        </div>
      </button>
    );
  };

  const submenuTitle =
    activeSubmenu === "following"
      ? `我的关注 (${user.following ?? 0})`
      : activeSubmenu === "followers"
      ? `我的粉丝 (${user.follower ?? 0})`
      : `我的动态 (${user.dynamicCount ?? 0})`;

  return (
    <div
      className="relative"
      onMouseEnter={handleContainerEnter}
      onMouseLeave={handleContainerLeave}
    >
      <button
        type="button"
        data-testid="left-rail-avatar-btn"
        onClick={() => {
          if (user.isLogin) {
            if (user.mid) {
              goToSpaceTab("videos");
            }
          } else {
            setLoginModalOpen(true);
          }
        }}
        title={user.isLogin ? `${user.uname}（悬停展开 · 点击进入我的空间）` : "点击扫码登录"}
        className={`${
          compact ? "w-8 h-8" : "w-10 h-10"
        } rounded-full overflow-hidden border-2 transition-all bg-[var(--bg-elevated)] flex items-center justify-center bp-btn-press ${
          open && user.isLogin
            ? "border-[var(--accent)]"
            : "border-transparent hover:border-[var(--accent)]"
        }`}
      >
        {user.isLogin && user.face ? (
          <BiliImage
            src={user.face}
            proxyInfo={proxyInfo}
            fallbackType="avatar"
            alt={user.uname || "头像"}
            className="w-full h-full object-cover"
          />
        ) : user.isLogin ? (
          <span className="w-full h-full bg-[var(--accent)] text-[var(--accent-foreground)] font-bold text-sm flex items-center justify-center">
            {user.uname?.slice(0, 1) || "B"}
          </span>
        ) : (
          <div className="flex flex-col items-center justify-center text-[var(--text-secondary)]">
            <User className="w-5 h-5" />
          </div>
        )}
      </button>

      {!user.isLogin && !compact && (
        <div className="text-[10px] text-center mt-0.5 text-[var(--text-muted)]">登录</div>
      )}

      {/* 悬停展开：一级个人卡片 + 隐形桥接区 + 右侧二级子菜单 */}
      {open && user.isLogin && (
        <div
          data-testid="profile-hover-popover"
          className={`absolute ${
            compact ? "left-full pl-3" : "left-full pl-3.5"
          } top-0 z-50 flex items-start bp-popover-enter`}
        >
          {/* 一级菜单卡片 */}
          <div className="w-60 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-2xl p-3.5">
            <button
              type="button"
              onClick={() => goToSpaceTab("videos")}
              className="w-full flex items-center gap-2.5 pb-2.5 border-b border-[var(--border-color)] text-left hover:opacity-90 transition-opacity"
            >
              <div className="w-9 h-9 rounded-full bg-[var(--accent)] text-[var(--accent-foreground)] font-bold flex items-center justify-center overflow-hidden shrink-0">
                {user.face ? (
                  <BiliImage
                    src={user.face}
                    proxyInfo={proxyInfo}
                    fallbackType="avatar"
                    alt={user.uname}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  user.uname?.slice(0, 1) || "B"
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
                  {user.uname}
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  LV{user.level ?? 6} · 硬币 {user.money ?? 0}
                </div>
              </div>
            </button>

            <div className="grid grid-cols-3 gap-1 py-2 border-b border-[var(--border-color)]">
              {renderStatButton("following", "关注", user.following ?? 0)}
              {renderStatButton("followers", "粉丝", user.follower ?? 0)}
              {renderStatButton("dynamics", "动态", user.dynamicCount ?? 0)}
            </div>

            {user.mid && (
              <button
                type="button"
                onClick={() => goToSpaceTab("videos")}
                className="w-full mt-2 py-1.5 rounded-lg text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors flex items-center justify-between px-2.5"
              >
                <span>进入我的空间</span>
                <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                closeImmediately();
                push({ page: "dynamic" });
              }}
              className="w-full mt-0.5 py-1.5 rounded-lg text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors flex items-center justify-between px-2.5"
            >
              <span className="flex items-center gap-1.5">
                <Compass className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                关注动态流
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
            </button>

            <button
              type="button"
              onClick={() => {
                closeImmediately();
                void logout(mockMode);
              }}
              className="w-full mt-1.5 pt-2 border-t border-[var(--divider-color)] flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--accent)] transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              退出登录
            </button>
          </div>

          {/* 二级多级菜单浮层（带透明桥接区 pl-2 防止鼠标穿过缝隙关闭） */}
          {activeSubmenu && (
            <div className="pl-2">
              <div
                data-testid={`profile-submenu-${activeSubmenu}`}
                className="w-72 max-h-[380px] flex flex-col rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden bp-popover-enter"
              >
                <div className="px-3.5 py-2.5 border-b border-[var(--divider-color)] flex items-center justify-between shrink-0">
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    {submenuTitle}
                  </span>
                  <button
                    type="button"
                    onClick={() => void loadSubmenuData(activeSubmenu, true)}
                    title="刷新列表"
                    className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-hover)] transition-colors"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${loadingSub === activeSubmenu ? "animate-spin" : ""}`}
                    />
                  </button>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1">
                  {loadingSub === activeSubmenu ? (
                    <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
                      <Loader2 className="w-5 h-5 animate-spin text-[var(--accent)]" />
                      <span>正在加载列表...</span>
                    </div>
                  ) : errorSub ? (
                    <div className="py-8 px-3 text-center space-y-2">
                      <p className="text-xs text-red-400 break-words">{errorSub}</p>
                      <button
                        type="button"
                        onClick={() => void loadSubmenuData(activeSubmenu, true)}
                        className="px-3 py-1 rounded-lg text-[11px] bg-[var(--bg-hover)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] transition-colors"
                      >
                        重试
                      </button>
                    </div>
                  ) : activeSubmenu === "following" ? (
                    followings.length === 0 ? (
                      <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                        暂无关注 UP 主
                      </div>
                    ) : (
                      followings.map((item) => (
                        <button
                          key={item.mid}
                          type="button"
                          onClick={() => {
                            closeImmediately();
                            push({
                              page: "space",
                              mid: item.mid,
                              spaceTab: "videos",
                              title: item.uname,
                            });
                          }}
                          className="w-full p-2 rounded-lg hover:bg-[var(--bg-hover)] transition-colors flex items-center gap-2.5 text-left"
                        >
                          <BiliImage
                            src={item.face}
                            proxyInfo={proxyInfo}
                            fallbackType="avatar"
                            alt={item.uname}
                            className="w-8 h-8 rounded-full object-cover shrink-0 bg-[var(--bg-elevated)]"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                              {item.uname}
                            </div>
                            <div className="text-[10px] text-[var(--text-muted)] truncate">
                              {item.sign || "暂无个性签名"}
                            </div>
                          </div>
                        </button>
                      ))
                    )
                  ) : activeSubmenu === "followers" ? (
                    followers.length === 0 ? (
                      <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                        暂无粉丝记录
                      </div>
                    ) : (
                      followers.map((item) => (
                        <button
                          key={item.mid}
                          type="button"
                          onClick={() => {
                            closeImmediately();
                            push({
                              page: "space",
                              mid: item.mid,
                              spaceTab: "videos",
                              title: item.uname,
                            });
                          }}
                          className="w-full p-2 rounded-lg hover:bg-[var(--bg-hover)] transition-colors flex items-center gap-2.5 text-left"
                        >
                          <BiliImage
                            src={item.face}
                            proxyInfo={proxyInfo}
                            fallbackType="avatar"
                            alt={item.uname}
                            className="w-8 h-8 rounded-full object-cover shrink-0 bg-[var(--bg-elevated)]"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                              {item.uname}
                            </div>
                            <div className="text-[10px] text-[var(--text-muted)] truncate">
                              {item.sign || "暂无个性签名"}
                            </div>
                          </div>
                        </button>
                      ))
                    )
                  ) : dynamics.length === 0 ? (
                    <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                      暂未获取到个人动态
                    </div>
                  ) : (
                    dynamics.map((dyn) => {
                      const prev = extractDynamicPreview(dyn);
                      return (
                        <button
                          key={dyn.id_str}
                          type="button"
                          onClick={() => {
                            if (prev.bvid) {
                              closeImmediately();
                              push({ page: "video", bvid: prev.bvid, title: prev.title });
                            } else {
                              goToSpaceTab("dynamics");
                            }
                          }}
                          className="w-full p-2 rounded-lg hover:bg-[var(--bg-hover)] transition-colors flex items-center gap-2.5 text-left"
                        >
                          {prev.cover ? (
                            <div className="relative w-14 h-9 rounded-md overflow-hidden shrink-0 bg-[var(--bg-elevated)]">
                              <BiliImage
                                src={prev.cover}
                                proxyInfo={proxyInfo}
                                fallbackType="cover"
                                alt={prev.title}
                                className="w-full h-full object-cover"
                              />
                              {prev.bvid && (
                                <Play className="w-3 h-3 text-white drop-shadow absolute bottom-0.5 right-0.5 fill-white" />
                              )}
                            </div>
                          ) : (
                            <div className="w-9 h-9 rounded-md bg-[var(--bg-elevated)] flex items-center justify-center shrink-0 text-[var(--text-muted)]">
                              <Compass className="w-4 h-4" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-medium text-[var(--text-primary)] line-clamp-2 leading-snug">
                              {prev.title}
                            </div>
                            <div className="text-[10px] text-[var(--text-muted)] mt-0.5 truncate">
                              {prev.sub}
                            </div>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>

                {/* 底部固定跳转操作 */}
                <div className="p-2 border-t border-[var(--divider-color)] bg-[var(--bg-card)] shrink-0 flex flex-col gap-1">
                  <button
                    type="button"
                    onClick={() => goToSpaceTab(activeSubmenu)}
                    className="w-full py-1.5 px-2.5 rounded-lg text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] transition-colors flex items-center justify-center gap-1"
                  >
                    <span>
                      {activeSubmenu === "following"
                        ? "查看全部关注"
                        : activeSubmenu === "followers"
                        ? "查看全部粉丝"
                        : "查看全部我的动态"}
                    </span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  {activeSubmenu === "dynamics" && (
                    <button
                      type="button"
                      onClick={() => {
                        closeImmediately();
                        push({ page: "dynamic" });
                      }}
                      className="w-full py-1 px-2.5 rounded-lg text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition-colors"
                    >
                      前往关注动态流
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
