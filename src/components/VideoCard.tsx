import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Ban,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  EyeOff,
  Flag,
  MessageSquareText,
  Play,
  Trash2,
  User,
  X,
} from "lucide-react";
import {
  apiToggleWatchLater,
  isWatchLaterItemWatched,
} from "../services/api";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import { useNavStore } from "../store/navStore";
import type { VideoCardItem } from "../types/bilibili";
import { formatCount, formatDuration, formatRelativeTime } from "../utils/format";
import { VideoHoverPreview } from "./VideoHoverPreview";
import { formatErrorMessage } from "../utils/biliError";

interface Props {
  video: VideoCardItem;
  enableFeedContextMenu?: boolean;
  scene?: "feed" | "watchLater";
  onRemoveWatchLater?: (video: VideoCardItem) => void;
  onOpenVideo?: (video: VideoCardItem) => void;
}

const DISLIKE_REASONS = [
  "内容不感兴趣",
  "视频质量差 / 标题党",
  "已经看过了",
];

const REPORT_REASONS = [
  "违法违禁",
  "色情低俗",
  "引战或人身攻击",
  "标题党或封面党",
  "搬运抄袭",
  "垃圾广告推广",
  "内容不实 / 误导信息",
];

export const VideoCard: React.FC<Props> = ({
  video,
  enableFeedContextMenu = true,
  scene = "feed",
  onRemoveWatchLater,
  onOpenVideo,
}) => {
  const { push, openInNewTab } = useNavStore();
  const { showToast, addWatchLaterLocal } = useAppStore();
  const {
    data: localData,
    dislikeVideo,
    undoDislikeVideo,
    blockUp,
    unblockUp,
    reportVideo,
  } = useLocalStore();

  const [previewActive, setPreviewActive] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [showDislikeSub, setShowDislikeSub] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [reportReason, setReportReason] = useState(REPORT_REASONS[0]);
  const [reportDetail, setReportDetail] = useState("");
  const coverWrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const gridDensity = localData.uiPreferences?.gridDensity || "auto";

  useEffect(() => {
    setImgLoaded(!video.pic);
  }, [video.pic]);

  useEffect(() => {
    const onCloseOthers = (ev: Event) => {
      const detail = (ev as CustomEvent<string>).detail;
      if (detail !== video.bvid) {
        setMenuPos(null);
        setShowDislikeSub(false);
      }
    };
    window.addEventListener("bilipure-close-card-menus", onCloseOthers);
    return () => window.removeEventListener("bilipure-close-card-menus", onCloseOthers);
  }, [video.bvid]);

  useEffect(() => {
    if (!menuPos) return;
    const onMouseDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuPos(null);
        setShowDislikeSub(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuPos(null);
        setShowDislikeSub(false);
      }
    };
    const onScroll = () => {
      setMenuPos(null);
      setShowDislikeSub(false);
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("wheel", onScroll, { passive: true });
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("wheel", onScroll);
    };
  }, [menuPos]);

  const openVideo = () => {
    if (onOpenVideo) {
      onOpenVideo(video);
      return;
    }
    if (video.isPgc && (video.seasonId || video.epId)) {
      push({ page: "bangumi", seasonId: video.seasonId, epId: video.epId, title: video.title });
      return;
    }
    push({
      page: "video",
      bvid: video.bvid,
      cid: video.cid,
      title: video.title,
      fromWatchLater: scene === "watchLater",
    });
  };

  const handleWatchLater = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await apiToggleWatchLater(video.bvid, true, localData.settings.mockMode);
      addWatchLaterLocal(video);
      showToast("已添加到稍后再看", "success");
    } catch (err: any) {
      showToast(formatErrorMessage("添加稍后再看失败", err), "error");
    }
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    if (!enableFeedContextMenu) return;
    e.preventDefault();
    e.stopPropagation();
    window.dispatchEvent(new CustomEvent("bilipure-close-card-menus", { detail: video.bvid }));
    const menuWidth = 228;
    const menuHeight = scene === "watchLater" ? 196 : 250;
    const clampedX = Math.max(8, Math.min(window.innerWidth - menuWidth - 8, e.clientX));
    const clampedY = Math.max(8, Math.min(window.innerHeight - menuHeight - 8, e.clientY));
    setShowDislikeSub(false);
    setMenuPos({ x: clampedX, y: clampedY });
  };

  const handleDislike = (reason: string) => {
    setMenuPos(null);
    setShowDislikeSub(false);
    dislikeVideo(video.bvid);
    showToast(`已减少类似推荐（${reason}）`, "info", {
      label: "撤销",
      onClick: () => undoDislikeVideo(video.bvid),
    });
  };

  const handleBlockUp = () => {
    setMenuPos(null);
    setShowDislikeSub(false);
    if (!video.owner.mid) return;
    blockUp(video.owner.mid, video.owner.name);
    showToast(`已屏蔽 UP 主「${video.owner.name}」的推荐`, "info", {
      label: "撤销",
      onClick: () => unblockUp(video.owner.mid),
    });
  };

  const handleSubmitReport = (e: React.FormEvent) => {
    e.preventDefault();
    reportVideo({
      bvid: video.bvid,
      title: video.title,
      reason: reportReason,
      detail: reportDetail.trim(),
    });
    setReportModalOpen(false);
    setReportDetail("");
    showToast(`已收到举报反馈（${reportReason}），并已隐藏该视频`, "success");
  };

  const isWatchedInWatchLater = scene === "watchLater" && isWatchLaterItemWatched(video);

  return (
    <>
      <article
        data-testid="video-card"
        data-bvid={video.bvid}
        onClick={openVideo}
        onContextMenu={handleContextMenu}
        onAuxClick={(e) => {
          if (e.button === 1) {
            e.preventDefault();
            if (video.isPgc && (video.seasonId || video.epId)) {
              openInNewTab({ page: "bangumi", seasonId: video.seasonId, epId: video.epId, title: video.title }, true);
            } else {
              openInNewTab(
                {
                  page: "video",
                  bvid: video.bvid,
                  cid: video.cid,
                  title: video.title,
                  fromWatchLater: scene === "watchLater",
                },
                true
              );
            }
          }
        }}
        className="group cursor-pointer flex flex-col rounded-xl p-1 -m-1 border border-transparent hover:border-[rgba(var(--accent-rgb),0.4)] hover:bg-[var(--bg-elevated)] hover:-translate-y-0.5 hover:shadow-[0_12px_28px_-14px_rgba(15,23,42,0.22),0_4px_12px_-6px_var(--accent-glow)] transition-[transform,border-color,box-shadow,background-color] duration-200"
      >
      {/* 16:9 圆角封面（含悬停雪碧图预览与进度条） */}
      <div ref={coverWrapRef} className="w-full">
        <VideoHoverPreview
          bvid={video.bvid}
          cid={video.cid}
          pic={video.pic}
          alt={video.title}
          duration={video.duration}
          onPreviewActiveChange={setPreviewActive}
          onFinalLoad={() => setImgLoaded(true)}
          onFinalError={() => setImgLoaded(true)}
          className="aspect-video w-full rounded-lg border border-transparent hover:border-[var(--accent)]/40 group-hover:border-[var(--accent)]/40 transition-colors duration-200"
        >
          {/* 封面未加载完成时的骨架扫光占位 */}
          <div
            aria-hidden="true"
            className={`absolute inset-0 bg-[var(--bg-elevated)] bp-shimmer z-[2] pointer-events-none transition-opacity duration-300 ${
              imgLoaded ? "opacity-0" : "opacity-100"
            }`}
          />
        {/* 稍后再看「已看完」徽标 */}
        {isWatchedInWatchLater && (
          <div
            data-testid="badge-watched"
            className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/75 text-white/95 text-[10px] font-medium flex items-center gap-1 z-20 backdrop-blur-xs"
          >
            <CheckCircle2 className="w-3 h-3 text-emerald-400" />
            <span>已看完</span>
          </div>
        )}

        {/* 右上角悬停快捷按钮：稍后再看页显示「移出」，其他页面显示「加入稍后再看」 */}
        {scene === "watchLater" ? (
          <button
            type="button"
            data-testid="card-remove-watch-later"
            onClick={(e) => {
              e.stopPropagation();
              onRemoveWatchLater?.(video);
            }}
            title="移出稍后再看"
            className="absolute top-2 right-2 w-7 h-7 rounded-md bg-black/70 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 hover:bg-red-500 transition-all z-20"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        ) : (
          <div className="absolute top-2 right-2 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-all z-20">
            {video.owner.mid > 0 && (
              <button
                type="button"
                data-testid="card-block-up-quick"
                onClick={(e) => {
                  e.stopPropagation();
                  handleBlockUp();
                }}
                title={`屏蔽该 UP 主：${video.owner.name}`}
                className="w-7 h-7 rounded-md bg-black/65 text-white flex items-center justify-center hover:bg-red-500 transition-colors"
              >
                <Ban className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              data-testid="card-add-watch-later"
              onClick={handleWatchLater}
              title="稍后再看"
              className="w-7 h-7 rounded-md bg-black/65 text-white flex items-center justify-center hover:bg-[var(--accent)] hover:text-[var(--accent-foreground)] transition-colors"
            >
              <Clock className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* 底部渐变统计遮罩 */}
        <div
          className={`absolute inset-x-0 bottom-0 h-11 bg-gradient-to-t from-black/75 via-black/30 to-transparent px-2.5 pb-1.5 flex items-end justify-between text-[12px] text-white z-[4] transition-opacity duration-150 ${
            previewActive ? "opacity-0" : "opacity-100"
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            {!(video.hideStats || (video.stat.view <= 0 && video.stat.danmaku <= 0)) ? (
              <>
                <span className="inline-flex items-center gap-1" data-testid="card-view-count">
                  <Play className="w-3 h-3 fill-white/90" />
                  {formatCount(video.stat.view)}
                </span>
                <span className="inline-flex items-center gap-1">
                  <MessageSquareText className="w-3 h-3" />
                  {formatCount(video.stat.danmaku)}
                </span>
              </>
            ) : video.progressText ? (
              <span className="truncate text-[11px] text-white/90">{video.progressText}</span>
            ) : null}
          </div>
          {video.duration > 0 && (
            <span className="font-medium tabular-nums">
              {formatDuration(video.duration)}
            </span>
          )}
        </div>
        </VideoHoverPreview>
      </div>

      {/* 最多两行粗体标题（随网格密度微调排版） */}
      <h3
        title={video.title}
        className={`mt-2 px-0.5 font-medium text-[var(--text-primary)] group-hover:text-[var(--accent)] transition-colors line-clamp-2 break-words ${
          gridDensity === "3"
            ? "text-[15px] leading-[22px] h-[44px]"
            : gridDensity === "5"
            ? "text-[13px] leading-[18px] h-[36px]"
            : "text-[14px] leading-[20px] h-[40px]"
        }`}
      >
        {video.title}
      </h3>

      {/* 底部单行 UP 主（点击进入空间）+ 发布时间 */}
      <div className="mt-1.5 px-0.5 flex items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
        <button
          type="button"
          onClick={(e) => {
            if (!video.owner.mid) return;
            e.stopPropagation();
            push({ page: "space", mid: video.owner.mid, title: video.owner.name });
          }}
          className="flex items-center gap-1.5 min-w-0 hover:text-[var(--accent)] transition-colors"
        >
          <span className="shrink-0 px-1 py-[1px] rounded border border-[var(--border-color)] text-[10px] leading-none font-semibold">
            UP
          </span>
          <span className="truncate">{video.owner.name}</span>
        </button>
        {video.pubdate ? (
          <span className="shrink-0">{formatRelativeTime(video.pubdate)}</span>
        ) : null}
      </div>
    </article>

      {/* 右键上下文菜单（Portal 渲染避免被网格 overflow 裁切） */}
      {menuPos &&
        createPortal(
          <div
            ref={menuRef}
            data-testid="video-card-context-menu"
            style={{ left: menuPos.x, top: menuPos.y }}
            onContextMenu={(e) => e.preventDefault()}
            className="fixed w-[228px] rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-2xl py-1.5 text-xs text-[var(--text-primary)] z-[80] select-none"
          >
            <div className="px-3 py-1.5 text-[11px] text-[var(--text-muted)] truncate border-b border-[var(--divider-color)] mb-1">
              {video.title}
            </div>
            <button
              type="button"
              onClick={() => {
                setMenuPos(null);
                if (video.isPgc && (video.seasonId || video.epId)) {
                  openInNewTab(
                    { page: "bangumi", seasonId: video.seasonId, epId: video.epId, title: video.title },
                    true
                  );
                } else {
                  openInNewTab(
                    {
                      page: "video",
                      bvid: video.bvid,
                      cid: video.cid,
                      title: video.title,
                      fromWatchLater: scene === "watchLater",
                    },
                    true
                  );
                }
              }}
              className="w-full px-3 py-2 text-left hover:bg-[var(--bg-hover)] flex items-center gap-2 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
              <span>在新标签页打开</span>
            </button>

            {scene === "watchLater" ? (
              <>
                <button
                  type="button"
                  data-testid="ctx-remove-watch-later"
                  onClick={() => {
                    setMenuPos(null);
                    onRemoveWatchLater?.(video);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-red-500/10 text-red-500 flex items-center gap-2 transition-colors font-medium"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>移出稍后再看</span>
                </button>

                <div className="my-1 border-t border-[var(--divider-color)]" />

                <button
                  type="button"
                  onClick={() => {
                    setMenuPos(null);
                    const url = `https://www.bilibili.com/video/${video.bvid}`;
                    if (navigator.clipboard?.writeText) {
                      void navigator.clipboard.writeText(url);
                    }
                    showToast("已复制视频链接", "success");
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-[var(--bg-hover)] flex items-center gap-2 transition-colors"
                >
                  <Copy className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                  <span>复制视频链接</span>
                </button>

                {video.owner.mid > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuPos(null);
                      push({ page: "space", mid: video.owner.mid, title: video.owner.name });
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-[var(--bg-hover)] flex items-center gap-2 transition-colors"
                  >
                    <User className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                    <span className="truncate">进入 UP 主空间</span>
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    setMenuPos(null);
                    void handleWatchLater(e);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-[var(--bg-hover)] flex items-center gap-2 transition-colors"
                >
                  <Clock className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                  <span>加入稍后再看</span>
                </button>

                <div className="my-1 border-t border-[var(--divider-color)]" />

                <div>
                  <button
                    type="button"
                    data-testid="ctx-dislike-btn"
                    onClick={() => handleDislike("内容不感兴趣")}
                    onMouseEnter={() => setShowDislikeSub(true)}
                    className="w-full px-3 py-2 text-left hover:bg-[var(--bg-hover)] flex items-center justify-between transition-colors"
                  >
                    <span className="flex items-center gap-2">
                      <EyeOff className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                      <span>不感兴趣 / 不推荐</span>
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  </button>
                  {showDislikeSub && (
                    <div className="px-2 pb-1 space-y-0.5">
                      {DISLIKE_REASONS.map((reason) => (
                        <button
                          key={reason}
                          type="button"
                          onClick={() => handleDislike(reason)}
                          className="w-full px-3 py-1.5 rounded-md text-left text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors"
                        >
                          · {reason}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {video.owner.mid > 0 && (
                  <button
                    type="button"
                    data-testid="ctx-block-up-btn"
                    onClick={handleBlockUp}
                    className="w-full px-3 py-2 text-left hover:bg-[var(--bg-hover)] flex items-center gap-2 transition-colors"
                  >
                    <Ban className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                    <span className="truncate">不想看此 UP 主：{video.owner.name}</span>
                  </button>
                )}

                <button
                  type="button"
                  data-testid="ctx-report-btn"
                  onClick={() => {
                    setMenuPos(null);
                    setShowDislikeSub(false);
                    setReportModalOpen(true);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-red-500/10 text-red-500 flex items-center gap-2 transition-colors"
                >
                  <Flag className="w-3.5 h-3.5" />
                  <span>举报视频...</span>
                </button>
              </>
            )}
          </div>,
          document.body
        )}

      {/* 举报视频弹窗 */}
      {reportModalOpen &&
        createPortal(
          <div
            data-testid="video-report-modal"
            className="fixed inset-0 z-[90] bg-black/55 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setReportModalOpen(false)}
          >
            <form
              onSubmit={handleSubmitReport}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-2xl p-5 space-y-4 text-xs text-[var(--text-primary)]"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold flex items-center gap-2">
                  <Flag className="w-4 h-4 text-red-500" />
                  <span>举报与屏蔽该视频</span>
                </h3>
                <button
                  type="button"
                  onClick={() => setReportModalOpen(false)}
                  className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-2.5 rounded-lg bg-[var(--bg-elevated)] text-[11px] text-[var(--text-secondary)] line-clamp-2">
                {video.title}（{video.bvid}）
              </div>

              <div className="space-y-1.5">
                <div className="font-medium text-[var(--text-secondary)]">请选择举报原因</div>
                <div className="grid grid-cols-2 gap-2">
                  {REPORT_REASONS.map((reason) => (
                    <label
                      key={reason}
                      className={`flex items-center gap-2 px-3 py-2 rounded-lg border cursor-pointer transition-colors ${
                        reportReason === reason
                          ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                          : "border-[var(--border-color)] hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <input
                        type="radio"
                        name={`report-${video.bvid}`}
                        checked={reportReason === reason}
                        onChange={() => setReportReason(reason)}
                        className="accent-[var(--accent)]"
                      />
                      <span>{reason}</span>
                    </label>
                  ))}
                </div>
              </div>

              <label className="block space-y-1">
                <span className="font-medium text-[var(--text-secondary)]">补充说明（可选）</span>
                <textarea
                  rows={2}
                  value={reportDetail}
                  onChange={(e) => setReportDetail(e.target.value)}
                  placeholder="仅保存于本地举报与屏蔽清单，不会上传任何个人隐私..."
                  className="w-full px-3 py-2 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)] outline-none resize-none"
                />
              </label>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setReportModalOpen(false)}
                  className="px-4 py-1.5 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-hover)]"
                >
                  取消
                </button>
                <button
                  type="submit"
                  data-testid="submit-report-btn"
                  className="px-4 py-1.5 rounded-lg bg-[var(--accent)] text-[var(--accent-foreground)] font-medium hover:bg-[var(--accent-hover)] bp-btn-press"
                >
                  确认举报并隐藏
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}
    </>
  );
};
