import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Heart,
  Loader2,
  Radio,
  RotateCw,
  Trash2,
  Users,
} from "lucide-react";
import { BiliImage } from "../components/BiliImage";
import { GridDensityButton } from "../components/GridDensityButton";
import { EmptyState } from "../components/ui/EmptyState";
import { apiGetLiveFollowing, apiResolveB23ShortUrl } from "../services/api";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import { useNavStore } from "../store/navStore";
import type { LiveFollowingItem } from "../types/bilibili";
import { extractB23ShortUrl, formatCount } from "../utils/format";
import { liveStatusLabel, parseLiveLobbyInput } from "../utils/liveRoom";
import { getGridColumnsClass } from "../utils/uiPreferences";

export const LiveLobbyView: React.FC = () => {
  const { user, proxyInfo, setLoginModalOpen, showToast } = useAppStore();
  const { data: localData, removeFavoriteLiveRoom } = useLocalStore();
  const { push } = useNavStore();

  const mockMode = localData.settings.mockMode;
  const gridClass = getGridColumnsClass(localData.uiPreferences?.gridDensity || "auto");
  const favorites = localData.favoriteLiveRooms || [];

  const [roomInput, setRoomInput] = useState("");
  const [resolving, setResolving] = useState(false);

  const [loading, setLoading] = useState(false);
  const [needLogin, setNeedLogin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [followingList, setFollowingList] = useState<LiveFollowingItem[]>([]);
  const [showOffline, setShowOffline] = useState(false);

  const loadFollowing = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiGetLiveFollowing(1, 40, mockMode);
      setNeedLogin(res.needLogin);
      setFollowingList(Array.isArray(res.list) ? res.list : []);
    } catch (e: any) {
      setError(String(e?.message || e || "加载关注直播列表失败"));
    } finally {
      setLoading(false);
    }
  }, [mockMode]);

  useEffect(() => {
    void loadFollowing();
  }, [loadFollowing, user.isLogin]);

  const liveItems = useMemo(
    () => followingList.filter((item) => item.liveStatus === 1),
    [followingList]
  );
  const offlineItems = useMemo(
    () => followingList.filter((item) => item.liveStatus !== 1),
    [followingList]
  );

  const enterRoom = (roomId: number, title?: string) => {
    if (!roomId || roomId <= 0) return;
    push({
      page: "live-room",
      liveRoomId: roomId,
      title: title ? `直播 · ${title}` : `直播间 ${roomId}`,
    });
  };

  const handleDirectSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = roomInput.trim();
    if (!trimmed || resolving) return;

    const directRoomId = parseLiveLobbyInput(trimmed);
    if (directRoomId) {
      setRoomInput("");
      enterRoom(directRoomId);
      return;
    }

    const shortUrl = extractB23ShortUrl(trimmed);
    if (shortUrl) {
      setResolving(true);
      try {
        const resolved = await apiResolveB23ShortUrl(shortUrl, mockMode);
        const resolvedRoomId = parseLiveLobbyInput(resolved);
        if (resolvedRoomId) {
          setRoomInput("");
          enterRoom(resolvedRoomId);
          return;
        }
        showToast("短链已解析，但不是有效的直播间链接", "error");
      } catch (err: any) {
        showToast(`解析短链失败：${String(err?.message || err)}`, "error");
      } finally {
        setResolving(false);
      }
      return;
    }

    showToast("请输入有效的直播间房间号、live.bilibili.com 链接或 live:房间号", "error");
  };

  return (
    <div className="h-full overflow-y-auto px-6 py-5 space-y-6" data-testid="live-lobby-view">
      {/* 顶部紧凑工具条：房间号/链接直达 + 刷新 + 密度 */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--divider-color)]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
            <Radio className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-bold text-[var(--text-primary)] leading-tight">
              纯净直播
            </h1>
            <p className="text-[11px] text-[var(--text-muted)] truncate">
              零礼物栏 · 零大航海弹窗 · 零进场刷屏 · 支持小窗与音频增强
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <form onSubmit={(e) => void handleDirectSubmit(e)} className="flex items-center gap-1.5">
            <input
              data-testid="live-lobby-room-input"
              value={roomInput}
              onChange={(e) => setRoomInput(e.target.value)}
              placeholder="输入房间号或 live.bilibili.com 链接..."
              className="h-8 w-64 sm:w-72 px-3 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)] transition-colors"
            />
            <button
              type="submit"
              data-testid="live-lobby-enter-btn"
              disabled={resolving || !roomInput.trim()}
              className="h-8 px-3.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-medium flex items-center gap-1.5 disabled:opacity-45 transition-colors bp-btn-press"
            >
              {resolving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>立即进入</span>
            </button>
          </form>

          <button
            type="button"
            onClick={() => void loadFollowing()}
            title="刷新关注开播列表"
            className="h-8 px-2.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)]/70 text-[var(--text-secondary)] hover:text-[var(--accent)] hover:border-[var(--accent)]/60 flex items-center gap-1 text-xs transition-colors"
          >
            <RotateCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>刷新</span>
          </button>

          <GridDensityButton />
        </div>
      </div>

      {/* 本地常看直播间（免登录可用） */}
      {favorites.length > 0 && (
        <section className="space-y-3" data-testid="live-favorites-section">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
            <Heart className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span>本地常看直播间</span>
            <span className="text-[11px] font-normal text-[var(--text-muted)]">
              ({favorites.length})
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
            {favorites.map((room) => (
              <div
                key={room.roomId}
                onClick={() => enterRoom(room.roomId, room.uname || String(room.roomId))}
                className="group relative flex items-center gap-2.5 p-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] hover:border-[rgba(var(--accent-rgb),0.5)] hover:shadow-md transition-all cursor-pointer"
              >
                <BiliImage
                  src={room.face}
                  proxyInfo={proxyInfo}
                  fallbackType="avatar"
                  alt={room.uname}
                  className="w-9 h-9 rounded-full object-cover shrink-0 border border-[var(--border-color)]"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                    {room.uname || `房间 ${room.roomId}`}
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)] truncate mt-0.5">
                    #{room.roomId} {room.title ? `· ${room.title}` : ""}
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="移除常看"
                  title="从常看列表移除"
                  onClick={(e) => {
                    e.stopPropagation();
                    removeFavoriteLiveRoom(room.roomId);
                    showToast(`已移除常看直播间 #${room.roomId}`, "info");
                  }}
                  className="opacity-0 group-hover:opacity-100 p-1 rounded-md text-[var(--text-muted)] hover:text-red-500 hover:bg-red-500/10 transition-all"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 我关注的正在直播 */}
      <section className="space-y-3" data-testid="live-following-section">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            <span>我关注的正在直播</span>
            {!needLogin && (
              <span className="text-[11px] font-normal text-[var(--text-muted)]">
                ({liveItems.length})
              </span>
            )}
          </div>
        </div>

        {loading && followingList.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
            <Loader2 className="w-5 h-5 animate-spin text-[var(--accent)]" />
            <span>正在获取关注主播开播状态...</span>
          </div>
        ) : needLogin ? (
          <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)]/60">
            <EmptyState
              variant="login"
              title="登录后可同步关注的开播列表"
              description="未登录也不影响观播，您可以直接在上方输入房间号或 live.bilibili.com 链接纯净直达。"
              action={
                <button
                  type="button"
                  onClick={() => setLoginModalOpen(true)}
                  className="px-4 py-2 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-medium transition-colors bp-btn-press"
                >
                  扫码登录 B 站
                </button>
              }
            />
          </div>
        ) : error ? (
          <div className="rounded-2xl border border-red-500/30 bg-red-500/5 p-6 text-center space-y-2">
            <div className="text-xs text-red-500">{error}</div>
            <button
              type="button"
              onClick={() => void loadFollowing()}
              className="px-3 py-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-xs"
            >
              重新加载
            </button>
          </div>
        ) : liveItems.length === 0 ? (
          <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)]/50">
            <EmptyState
              variant="generic"
              title="当前没有关注的主播正在直播"
              description="您可在上方输入任意房间号或直播间链接直接进入观看。"
            />
          </div>
        ) : (
          <div className={`grid ${gridClass} gap-4`}>
            {liveItems.map((item) => {
              const st = liveStatusLabel(item.liveStatus);
              return (
                <div
                  key={item.roomId}
                  data-testid={`live-card-${item.roomId}`}
                  onClick={() => enterRoom(item.roomId, item.uname)}
                  className="group rounded-xl overflow-hidden bg-[var(--bg-card)] border border-[var(--border-color)] hover:border-[rgba(var(--accent-rgb),0.45)] hover:-translate-y-0.5 hover:shadow-lg transition-all cursor-pointer flex flex-col"
                >
                  <div className="relative aspect-video bg-zinc-900 overflow-hidden">
                    <BiliImage
                      src={item.cover}
                      proxyInfo={proxyInfo}
                      fallbackType="cover"
                      alt={item.title}
                      className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                    />
                    <div className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/65 backdrop-blur-sm text-[10px] font-medium text-white flex items-center gap-1">
                      <span className={`w-1.5 h-1.5 rounded-full ${st.dotClass}`} />
                      <span>{st.text}</span>
                    </div>
                    {item.areaName && (
                      <div className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-black/55 backdrop-blur-sm text-[10px] text-white/90 max-w-[45%] truncate">
                        {item.areaName}
                      </div>
                    )}
                    {item.online > 0 && (
                      <div className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/60 text-[10px] text-white/95 flex items-center gap-1">
                        <Users className="w-2.5 h-2.5" />
                        <span>{formatCount(item.online)}</span>
                      </div>
                    )}
                  </div>
                  <div className="p-2.5 flex items-start gap-2.5">
                    <BiliImage
                      src={item.face}
                      proxyInfo={proxyInfo}
                      fallbackType="avatar"
                      alt={item.uname}
                      className="w-8 h-8 rounded-full object-cover shrink-0 mt-0.5 border border-[var(--border-color)]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium text-[var(--text-primary)] line-clamp-2 leading-snug group-hover:text-[var(--accent)] transition-colors">
                        {item.title || `${item.uname} 的直播间`}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] truncate mt-1">
                        {item.uname}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* 未开播关注折叠区 */}
        {!needLogin && offlineItems.length > 0 && (
          <div className="pt-2">
            <button
              type="button"
              onClick={() => setShowOffline((v) => !v)}
              className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
            >
              {showOffline ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
              <span>未开播主播 ({offlineItems.length})</span>
            </button>
            {showOffline && (
              <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5">
                {offlineItems.map((item) => (
                  <div
                    key={item.roomId}
                    onClick={() => enterRoom(item.roomId, item.uname)}
                    className="flex items-center gap-2 p-2 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)]/40 hover:bg-[var(--bg-hover)] opacity-75 hover:opacity-100 transition-all cursor-pointer"
                  >
                    <BiliImage
                      src={item.face}
                      proxyInfo={proxyInfo}
                      fallbackType="avatar"
                      alt={item.uname}
                      className="w-7 h-7 rounded-full object-cover shrink-0 grayscale"
                    />
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium truncate">{item.uname}</div>
                      <div className="text-[10px] text-[var(--text-muted)]">未开播</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
