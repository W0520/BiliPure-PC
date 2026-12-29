import React, { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, MessageCircle, RotateCcw, Search, Smile, ThumbsUp, X } from "lucide-react";
import {
  apiGetCommentReplies,
  apiGetComments,
  apiLikeComment,
  apiPostComment,
} from "../services/api";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import { useNavStore } from "../store/navStore";
import type { CommentEmote, CommentReplyItem } from "../types/bilibili";
import {
  countCommentFilterHits,
  dedupeCommentsByRpid,
  filterComments,
  type CommentFilterMode,
} from "../utils/commentFilter";
import {
  formatCount,
  formatRelativeTime,
  getImageUrl,
  parseTimestampToSeconds,
} from "../utils/format";
import { BiliImage } from "./BiliImage";
import { ImageLightbox } from "./ImageLightbox";
import { formatErrorMessage } from "../utils/biliError";

interface Props {
  oid: number;
  replyType?: number;
  totalCount: number;
  upMid?: number;
  onSeekToTime?: (secs: number) => void;
}

const QUICK_EMOTES = ["[doge]", "[打call]", "[支持]", "[妙啊]", "[笑哭]", "[星星眼]", "[点赞]", "[脱单doge]"];

export const CommentsSection: React.FC<Props> = ({
  oid,
  replyType = 1,
  totalCount,
  upMid,
  onSeekToTime,
}) => {
  const { user, proxyInfo, showToast } = useAppStore();
  const { push } = useNavStore();
  const { data: localData } = useLocalStore();
  const mockMode = localData.settings.mockMode;

  const [sort, setSort] = useState<number>(3);
  const [comments, setComments] = useState<CommentReplyItem[]>([]);
  const [nextCursor, setNextCursor] = useState(0);
  const [nextOffset, setNextOffset] = useState("");
  const [remoteAllCount, setRemoteAllCount] = useState(0);
  const [isEnd, setIsEnd] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  const [filterMode, setFilterMode] = useState<CommentFilterMode>("all");
  const [searchKeyword, setSearchKeyword] = useState("");

  const [expandedMap, setExpandedMap] = useState<Record<number, CommentReplyItem[]>>({});
  const [subPageMap, setSubPageMap] = useState<Record<number, number>>({});
  const [likedSet, setLikedSet] = useState<Set<number>>(new Set());
  const [likingRpids, setLikingRpids] = useState<Set<number>>(new Set());
  const [postPending, setPostPending] = useState(false);

  const [draft, setDraft] = useState("");
  const [replyTarget, setReplyTarget] = useState<{
    root: number;
    parent: number;
    uname: string;
  } | null>(null);
  const [showEmotePicker, setShowEmotePicker] = useState(false);
  const [lightbox, setLightbox] = useState<{ images: string[]; index: number } | null>(null);

  const fetchComments = async (cursor: number, offset: string, reset: boolean) => {
    if (!oid) return;
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setErrorMsg(null);
    if (reset) {
      setComments([]);
      setNextCursor(0);
      setNextOffset("");
      setIsEnd(false);
    }
    try {
      const res = await apiGetComments(oid, sort, cursor, mockMode, replyType, offset || undefined);
      if (seq !== requestSeqRef.current) return;
      setComments((prev) =>
        reset ? dedupeCommentsByRpid([], res.replies) : dedupeCommentsByRpid(prev, res.replies)
      );
      setNextCursor(res.nextCursor);
      setNextOffset(res.nextOffset);
      setIsEnd(res.isEnd);
      if (res.allCount > 0) {
        setRemoteAllCount(res.allCount);
      }
    } catch (err: any) {
      if (seq !== requestSeqRef.current) return;
      setErrorMsg(formatErrorMessage("加载评论失败", err));
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    setRemoteAllCount(0);
    setFilterMode("all");
    setSearchKeyword("");
  }, [oid, replyType]);

  useEffect(() => {
    setExpandedMap({});
    setSubPageMap({});
    void fetchComments(0, "", true);
  }, [oid, replyType, sort, mockMode]);

  const filterHits = useMemo(
    () => countCommentFilterHits(comments, upMid, expandedMap),
    [comments, upMid, expandedMap]
  );

  const visibleComments = useMemo(
    () =>
      filterComments(comments, {
        mode: filterMode,
        keyword: searchKeyword,
        upMid,
        expandedMap,
      }),
    [comments, filterMode, searchKeyword, upMid, expandedMap]
  );

  const hasActiveFilter = filterMode !== "all" || searchKeyword.trim().length > 0;
  const displayTotalCount = totalCount > 0 ? totalCount : remoteAllCount;

  const loadSubReplies = async (rootRpid: number, pn = 1) => {
    try {
      const list = await apiGetCommentReplies(oid, rootRpid, pn, mockMode, replyType);
      setExpandedMap((prev) => ({
        ...prev,
        [rootRpid]: pn === 1 ? list : dedupeCommentsByRpid(prev[rootRpid] || [], list),
      }));
      setSubPageMap((prev) => ({ ...prev, [rootRpid]: pn }));
    } catch {
      showToast("加载楼中楼回复失败", "error");
    }
  };

  const handleToggleLike = async (rpid: number) => {
    if (likingRpids.has(rpid)) return;
    setLikingRpids((prev) => new Set(prev).add(rpid));
    const nextLiked = !likedSet.has(rpid);
    try {
      await apiLikeComment(oid, rpid, nextLiked, mockMode, replyType);
      setLikedSet((prev) => {
        const s = new Set(prev);
        if (nextLiked) s.add(rpid);
        else s.delete(rpid);
        return s;
      });
      setComments((prev) =>
        prev.map((c) =>
          c.rpid === rpid ? { ...c, like: c.like + (nextLiked ? 1 : -1) } : c
        )
      );
    } catch (err: any) {
      showToast(formatErrorMessage("操作失败", err), "error");
    } finally {
      setLikingRpids((prev) => {
        const s = new Set(prev);
        s.delete(rpid);
        return s;
      });
    }
  };

  const handlePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (postPending) return;
    const rawMsg = draft.trim();
    if (!rawMsg) return;
    const message = replyTarget ? `回复 @${replyTarget.uname} :${rawMsg}` : rawMsg;

    setPostPending(true);
    try {
      await apiPostComment(
        oid,
        message,
        mockMode,
        replyType,
        replyTarget?.root,
        replyTarget?.parent
      );
      const fallbackMid = user.mid || 0;
      const fakeNew: CommentReplyItem = {
        rpid: Date.now(),
        oid,
        mid: fallbackMid,
        like: 0,
        action: 0,
        ctime: Math.floor(Date.now() / 1000),
        rcount: 0,
        reply_control: { location: "IP属地：本机" },
        member: {
          mid: String(fallbackMid),
          uname: user.uname || "演示用户",
          avatar: user.face || "",
          level_info: { current_level: user.level || 0 },
        },
        content: { message },
      };
      if (replyTarget) {
        setExpandedMap((prev) => ({
          ...prev,
          [replyTarget.root]: [fakeNew, ...(prev[replyTarget.root] || [])],
        }));
      } else {
        setComments((prev) => [fakeNew, ...prev]);
      }
      setDraft("");
      setReplyTarget(null);
      setShowEmotePicker(false);
      showToast("评论发表成功", "success");
    } catch (err: any) {
      showToast(formatErrorMessage("发表评论失败", err), "error");
    } finally {
      setPostPending(false);
    }
  };

  /** 渲染富文本：官方表情包 [xxx]、@用户、可空降时间戳 03:45、BV号跳转 */
  const renderRichText = (
    text: string,
    emoteMap?: Record<string, CommentEmote>,
    members?: Array<{ mid: string; uname: string }>
  ) => {
    const tokenRegex = /(\[[^\[\]\n]{1,20}\]|@[^\s:：,，@]{1,24}|\b(?:[0-9]{1,2}:)?[0-9]{1,2}:[0-9]{2}\b|BV1[0-9A-Za-z]{9})/g;
    const parts = text.split(tokenRegex);

    return parts.map((part, idx) => {
      if (!part) return null;

      // 官方表情包（支持动态 GIF 表情）
      if (part.startsWith("[") && part.endsWith("]") && emoteMap?.[part]) {
        const em = emoteMap[part];
        const emUrl = getImageUrl(em.gif_url || em.url, proxyInfo);
        return (
          <BiliImage
            key={idx}
            src={emUrl}
            proxyInfo={proxyInfo}
            fallbackType="emote"
            alt={part}
            title={part}
            className="inline-block w-5 h-5 align-text-bottom mx-0.5 object-contain"
          />
        );
      }

      // @用户 跳转到 UP 主空间
      if (part.startsWith("@")) {
        const name = part.slice(1);
        const found = members?.find((m) => m.uname === name);
        return (
          <button
            key={idx}
            type="button"
            onClick={() => {
              if (found?.mid) {
                push({ page: "space", mid: Number(found.mid), title: name });
              }
            }}
            className="text-[#00AEEC] hover:underline mx-0.5 font-medium"
          >
            {part}
          </button>
        );
      }

      // 时间戳空降（03:45 / 1:02:30）
      if (/^(?:[0-9]{1,2}:)?[0-9]{1,2}:[0-9]{2}$/.test(part)) {
        const secs = parseTimestampToSeconds(part);
        if (secs !== null && onSeekToTime) {
          return (
            <button
              key={idx}
              type="button"
              onClick={() => onSeekToTime(secs)}
              className="text-[#00AEEC] hover:underline font-medium tabular-nums mx-0.5"
              title={`点击空降至 ${part}`}
            >
              {part}
            </button>
          );
        }
      }

      // BV 号直接跳转
      if (/^BV1[0-9A-Za-z]{9}$/.test(part)) {
        return (
          <button
            key={idx}
            type="button"
            onClick={() => push({ page: "video", bvid: part })}
            className="text-[#00AEEC] hover:underline font-medium mx-0.5"
          >
            {part}
          </button>
        );
      }

      return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
  };

  return (
    <section className="mt-5" data-testid="comments-section">
      {/* 标题与官方级排序切换 */}
      <div className="flex items-center justify-between gap-4 flex-wrap mb-3">
        <div className="flex items-center gap-6">
          <div className="flex items-baseline gap-2">
            <h3 className="text-base font-semibold text-[var(--text-primary)]">评论</h3>
            <span className="text-xs text-[var(--text-muted)] tabular-nums">
              {formatCount(displayTotalCount)}
            </span>
          </div>

          <div className="flex items-center gap-4 text-xs">
            <button
              type="button"
              data-testid="comment-sort-hot"
              title="最热（默认排序）"
              onClick={() => setSort(3)}
              className={`pb-1 border-b-2 transition-colors flex items-baseline gap-1 ${
                sort === 3
                  ? "border-[var(--accent)] text-[var(--text-primary)] font-semibold"
                  : "border-transparent text-[var(--text-muted)] hover:text-[var(--accent)] font-medium"
              }`}
            >
              <span>最热</span>
              <span className="text-[10px] opacity-65 font-normal">默认排序</span>
            </button>
            <button
              type="button"
              data-testid="comment-sort-latest"
              title="最新（按时间倒序）"
              onClick={() => setSort(0)}
              className={`pb-1 border-b-2 transition-colors flex items-baseline gap-1 ${
                sort === 0
                  ? "border-[var(--accent)] text-[var(--text-primary)] font-semibold"
                  : "border-transparent text-[var(--text-muted)] hover:text-[var(--accent)] font-medium"
              }`}
            >
              <span>最新</span>
              <span className="text-[10px] opacity-65 font-normal">按时间</span>
            </button>
          </div>
        </div>
      </div>

      {/* 评论区神级筛选条：全部 / 仅看 UP 主 / 含时间戳 + 关键词搜索 */}
      <div
        data-testid="comment-filter-bar"
        className="flex items-center justify-between gap-2.5 flex-wrap mb-4"
      >
        <div className="flex items-center gap-1.5 flex-wrap text-xs">
          <button
            type="button"
            data-testid="comment-filter-all"
            onClick={() => setFilterMode("all")}
            className={`px-2.5 py-1 rounded-full border transition-colors bp-btn-press ${
              filterMode === "all"
                ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium"
                : "bg-[var(--bg-card)] border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            全部
          </button>

          {upMid && upMid > 0 ? (
            <button
              type="button"
              data-testid="comment-filter-up"
              onClick={() => setFilterMode("up")}
              className={`px-2.5 py-1 rounded-full border flex items-center gap-1 transition-colors bp-btn-press ${
                filterMode === "up"
                  ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium"
                  : "bg-[var(--bg-card)] border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <span>仅看 UP 主</span>
              <span className="px-1 rounded-full bg-[var(--bg-elevated)] text-[10px] leading-4 tabular-nums">
                {filterHits.upCount}
              </span>
            </button>
          ) : null}

          <button
            type="button"
            data-testid="comment-filter-timestamp"
            onClick={() => setFilterMode("timestamp")}
            className={`px-2.5 py-1 rounded-full border flex items-center gap-1 transition-colors bp-btn-press ${
              filterMode === "timestamp"
                ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)] font-medium"
                : "bg-[var(--bg-card)] border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <span>含时间戳</span>
            <span className="px-1 rounded-full bg-[var(--bg-elevated)] text-[10px] leading-4 tabular-nums">
              {filterHits.timestampCount}
            </span>
          </button>
        </div>

        <div className="relative w-full sm:w-52">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            data-testid="comment-filter-search"
            value={searchKeyword}
            onChange={(e) => setSearchKeyword(e.target.value)}
            placeholder="筛选已加载评论/作者"
            className="w-full h-8 pl-8 pr-7 rounded-full bg-[var(--bg-input)] border border-[var(--border-color)] focus:border-[var(--accent)] text-xs outline-none transition-colors"
          />
          {searchKeyword && (
            <button
              type="button"
              data-testid="comment-filter-clear"
              onClick={() => setSearchKeyword("")}
              title="清空关键词"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* 发评论输入框（含回复目标提示与常用表情选择器） */}
      <form onSubmit={handlePost} className="mb-5 relative">
        {replyTarget && (
          <div className="mb-1.5 flex items-center gap-2 text-xs text-[#00AEEC]">
            <span>正在回复 @{replyTarget.uname}</span>
            <button
              type="button"
              onClick={() => setReplyTarget(null)}
              className="text-[var(--text-muted)] hover:text-[var(--accent)]"
            >
              取消
            </button>
          </div>
        )}
        <div className="flex gap-2.5 items-center">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={replyTarget ? `回复 @${replyTarget.uname}...` : "发一条友善的评论"}
            className="flex-1 h-10 px-3.5 rounded-lg bg-[var(--bg-input)] border border-[var(--border-color)] focus:border-[var(--accent)] text-sm outline-none"
          />
          <button
            type="button"
            onClick={() => setShowEmotePicker((v) => !v)}
            className="w-10 h-10 rounded-lg border border-[var(--border-color)] bg-[var(--bg-elevated)] hover:text-[var(--accent)] flex items-center justify-center"
            title="插入表情"
          >
            <Smile className="w-4 h-4" />
          </button>
          <button
            type="submit"
            disabled={!draft.trim() || postPending}
            className="px-5 h-10 rounded-lg bg-[#00AEEC] hover:bg-[#40C5F1] disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium transition-colors"
          >
            {postPending ? "发布中..." : "发布"}
          </button>
        </div>

        {showEmotePicker && (
          <div className="mt-2 p-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-lg flex flex-wrap gap-1.5">
            {QUICK_EMOTES.map((em) => (
              <button
                key={em}
                type="button"
                onClick={() => setDraft((d) => `${d}${em}`)}
                className="px-2 py-1 rounded-md bg-[var(--bg-elevated)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] text-xs"
              >
                {em}
              </button>
            ))}
          </div>
        )}
      </form>

      {/* 错误提示（不再静默吞错） */}
      {errorMsg && (
        <div
          data-testid="comments-error"
          className="mb-4 px-3.5 py-2.5 rounded-xl border border-red-500/30 bg-red-500/10 flex items-center justify-between gap-3 text-xs"
        >
          <div className="flex items-center gap-2 text-red-500 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="truncate">{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() =>
              void fetchComments(
                comments.length === 0 ? 0 : nextCursor,
                comments.length === 0 ? "" : nextOffset,
                comments.length === 0
              )
            }
            className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-color)] text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors"
          >
            <RotateCcw className="w-3 h-3" />
            重试
          </button>
        </div>
      )}

      {loading && comments.length === 0 ? (
        <div className="space-y-4 py-2" data-testid="comments-loading">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className="flex gap-3 pb-4 border-b border-[var(--divider-color)]">
              <div className="w-9 h-9 rounded-full bp-shimmer shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-3 w-28 rounded bp-shimmer" />
                <div className="h-3.5 w-4/5 rounded bp-shimmer" />
                <div className="h-3 w-2/5 rounded bp-shimmer" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-4">
          {visibleComments.map((c) => {
            const subList = expandedMap[c.rpid] || c.replies || [];
            const hasMoreSub = c.rcount > subList.length;
            const pics = (c.content.pictures || []).map((p) => getImageUrl(p.img_src, proxyInfo));
            const isVip = (c.member.vip?.vipStatus || 0) === 1;
            const isUp = upMid ? Number(c.member.mid) === upMid : false;

            return (
              <div
                key={c.rpid}
                data-testid="comment-item"
                className="flex gap-3 pb-4 border-b border-[var(--divider-color)]"
              >
                <button
                  type="button"
                  onClick={() =>
                    push({ page: "space", mid: Number(c.member.mid), title: c.member.uname })
                  }
                  className="w-9 h-9 rounded-full overflow-hidden bg-[var(--accent-soft)] shrink-0 flex items-center justify-center text-xs font-bold text-[var(--accent)]"
                >
                  {c.member.avatar ? (
                    <BiliImage
                      src={c.member.avatar}
                      proxyInfo={proxyInfo}
                      fallbackType="avatar"
                      alt={c.member.uname}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    c.member.uname.slice(0, 1)
                  )}
                </button>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center flex-wrap gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() =>
                        push({ page: "space", mid: Number(c.member.mid), title: c.member.uname })
                      }
                      className={`font-semibold hover:underline ${
                        isVip ? "text-[var(--accent)]" : "text-[var(--text-secondary)]"
                      }`}
                    >
                      {c.member.uname}
                    </button>

                    {isUp && (
                      <span className="px-1 py-[1px] rounded bg-[var(--accent)] text-[var(--accent-foreground)] text-[10px] font-bold">
                        UP主
                      </span>
                    )}

                    {c.member.level_info && (
                      <span className="px-1 py-[1px] rounded bg-[var(--accent-soft)] text-[var(--accent)] text-[10px] font-bold">
                        LV{c.member.level_info.current_level}
                        {c.member.is_senior_member ? "⚡" : ""}
                      </span>
                    )}

                    {c.member.fans_detail?.medal_name && (
                      <span className="px-1.5 py-[1px] rounded bg-[#00AEEC]/15 text-[#00AEEC] text-[10px] font-medium">
                        {c.member.fans_detail.medal_name} Lv.{c.member.fans_detail.level}
                      </span>
                    )}

                    {c.reply_control?.is_up_top && (
                      <span className="px-1.5 py-[1px] rounded bg-[var(--accent-soft)] text-[var(--accent)] text-[10px] font-semibold">
                        置顶
                      </span>
                    )}
                  </div>

                  <p className="mt-1.5 text-[14px] leading-6 text-[var(--text-primary)] whitespace-pre-wrap break-words select-text">
                    {renderRichText(c.content.message, c.content.emote, c.content.members)}
                  </p>

                  {/* 评论区多图 & GIF 动图网格 */}
                  {pics.length > 0 && (
                    <div
                      data-testid="comment-pictures"
                      className={`mt-2 grid gap-2 max-w-[420px] ${
                        pics.length === 1 ? "grid-cols-1 max-w-[260px]" : "grid-cols-3"
                      }`}
                    >
                      {pics.map((picUrl, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setLightbox({ images: pics, index: idx })}
                          className="rounded-lg overflow-hidden border border-[var(--border-color)] bg-[var(--bg-elevated)] hover:opacity-90 transition-opacity text-left"
                        >
                          <BiliImage
                            src={picUrl}
                            proxyInfo={proxyInfo}
                            fallbackType="cover"
                            alt={`评论图片 ${idx + 1}`}
                            className="w-full max-h-[240px] object-cover"
                          />
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="mt-2 flex items-center flex-wrap gap-4 text-xs text-[var(--text-muted)]">
                    <span>{formatRelativeTime(c.ctime)}</span>
                    {c.reply_control?.location && (
                      <span data-testid="comment-location">{c.reply_control.location}</span>
                    )}
                    <button
                      type="button"
                      disabled={likingRpids.has(c.rpid)}
                      onClick={() => void handleToggleLike(c.rpid)}
                      className={`inline-flex items-center gap-1 hover:text-[var(--accent)] disabled:opacity-50 disabled:cursor-not-allowed ${
                        likedSet.has(c.rpid) ? "text-[var(--accent)] font-medium" : ""
                      }`}
                    >
                      <ThumbsUp className="w-3.5 h-3.5" />
                      {formatCount(c.like)}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setReplyTarget({
                          root: c.rpid,
                          parent: c.rpid,
                          uname: c.member.uname,
                        })
                      }
                      className="hover:text-[#00AEEC]"
                    >
                      回复
                    </button>
                    {c.up_action?.like && (
                      <span className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] text-[10px] text-[var(--text-secondary)]">
                        UP主觉得很赞
                      </span>
                    )}
                  </div>

                  {/* 楼中楼 */}
                  {(subList.length > 0 || c.rcount > 0) && (
                    <div className="mt-2.5 pl-3 border-l-2 border-[var(--border-color)] space-y-2">
                      {subList.map((sub) => (
                        <div key={sub.rpid} className="text-xs leading-5">
                          <span className="font-semibold text-[#00AEEC] mr-1.5">
                            {sub.member.uname}
                            {sub.reply_control?.location
                              ? ` (${sub.reply_control.location.replace("IP属地：", "")})`
                              : ""}
                            :
                          </span>
                          <span className="text-[var(--text-primary)] select-text">
                            {renderRichText(
                              sub.content.message,
                              sub.content.emote,
                              sub.content.members
                            )}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setReplyTarget({
                                root: c.rpid,
                                parent: sub.rpid,
                                uname: sub.member.uname,
                              })
                            }
                            className="ml-2 text-[11px] text-[var(--text-muted)] hover:text-[#00AEEC]"
                          >
                            回复
                          </button>
                        </div>
                      ))}

                      {hasMoreSub && (
                        <button
                          type="button"
                          onClick={() =>
                            void loadSubReplies(c.rpid, (subPageMap[c.rpid] || 0) + 1)
                          }
                          className="inline-flex items-center gap-1 text-xs text-[#00AEEC] hover:underline"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          {expandedMap[c.rpid]
                            ? `继续加载更多回复 (${subList.length}/${c.rcount})`
                            : `展开 ${c.rcount} 条回复`}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {visibleComments.length === 0 && comments.length > 0 && hasActiveFilter && (
            <div
              data-testid="comments-filter-empty"
              className="py-8 px-4 rounded-xl border border-dashed border-[var(--border-color)] text-center space-y-3"
            >
              <div className="text-xs text-[var(--text-muted)]">
                {!isEnd ? "当前已加载评论中无匹配项" : "没有找到符合筛选条件的评论"}
              </div>
              <div className="flex items-center justify-center gap-2">
                {!isEnd && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void fetchComments(nextCursor, nextOffset, false)}
                    className="px-4 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-medium disabled:opacity-50"
                  >
                    {loading ? "加载中..." : "加载更多继续筛选"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setFilterMode("all");
                    setSearchKeyword("");
                  }}
                  className="px-4 py-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-xs text-[var(--text-secondary)]"
                >
                  重置筛选
                </button>
              </div>
            </div>
          )}

          {!loading && !errorMsg && comments.length === 0 && (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              暂无评论，来发第一条吧
            </div>
          )}

          {!isEnd && comments.length > 0 && !(visibleComments.length === 0 && hasActiveFilter) && (
            <div className="pt-2 text-center">
              <button
                type="button"
                disabled={loading}
                onClick={() => void fetchComments(nextCursor, nextOffset, false)}
                className="px-6 py-2 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-secondary)] disabled:opacity-50"
              >
                {loading ? "加载中..." : "加载更多评论"}
              </button>
            </div>
          )}
        </div>
      )}

      {lightbox && (
        <ImageLightbox
          images={lightbox.images}
          initialIndex={lightbox.index}
          onClose={() => setLightbox(null)}
        />
      )}
    </section>
  );
};
