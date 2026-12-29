import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Ban,
  Check,
  List,
  ListVideo,
  Loader2,
  MessageSquareText,
  Plus,
  Repeat,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  X,
} from "lucide-react";
import { filterVideoCards } from "../core/contentFilter";
import { apiGetVideoAiConclusion, apiModifyRelation } from "../services/api";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import { useNavStore } from "../store/navStore";
import type {
  AiConclusionResult,
  DanmakuItem,
  ProxyInfo,
  SubtitleCue,
  SubtitleMeta,
  VideoDetailData,
  ViewPointChapter,
  WhisperTranscriptResult,
} from "../types/bilibili";
import { formatOfficialAiSummaryText } from "../utils/transcriptExport";
import { formatCount, formatDuration } from "../utils/format";
import {
  PLAYBACK_QUEUE_MODE_LABELS,
  PLAYBACK_QUEUE_SOURCE_LABELS,
  cyclePlaybackQueueMode,
  findPlaybackQueueIndex,
  getNextPlaybackQueueItem,
  getPrevPlaybackQueueItem,
  type PlaybackQueueItem,
  type PlaybackQueueMode,
} from "../utils/playbackQueue";
import { BiliImage } from "./BiliImage";
import { VideoTranscriptAiPanel } from "./VideoTranscriptAiPanel";
import { ToggleSwitch } from "./ui/ToggleSwitch";
import { formatErrorMessage } from "../utils/biliError";

interface Props {
  video: VideoDetailData;
  activeCid?: number;
  currentPage: number;
  danmakus: DanmakuItem[];
  chapters?: ViewPointChapter[];
  subtitles?: SubtitleMeta[];
  currentTime?: number;
  subtitleSnapshotRef?: React.MutableRefObject<
    (() => { langLabel: string; cues: SubtitleCue[] } | null) | null
  >;
  proxyInfo?: ProxyInfo | null;
  playbackQueueId?: string;
  localTaskId?: string;
  openNotesSignal?: number;
  onSelectPage: (pageNum: number) => void;
  onSeekToTime?: (secs: number) => void;
  onSelectQueueItem?: (item: PlaybackQueueItem) => void;
  onStartCollectionQueue?: (mode?: PlaybackQueueMode) => void;
  onExitPlaybackQueue?: () => void;
  onWhisperTranscriptReady?: (result: WhisperTranscriptResult) => void;
}

export const VideoRightRail: React.FC<Props> = ({
  video,
  activeCid,
  currentPage,
  danmakus,
  chapters = [],
  subtitles,
  currentTime,
  subtitleSnapshotRef,
  proxyInfo: proxyInfoProp,
  playbackQueueId,
  localTaskId,
  openNotesSignal = 0,
  onSelectPage,
  onSeekToTime,
  onSelectQueueItem,
  onStartCollectionQueue,
  onExitPlaybackQueue,
  onWhisperTranscriptReady,
}) => {
  const { push } = useNavStore();
  const {
    proxyInfo: storeProxyInfo,
    showToast,
    playbackQueues,
    setPlaybackQueueMode,
  } = useAppStore();
  const proxyInfo = proxyInfoProp ?? storeProxyInfo;
  const { data: localData, updateSettings, addBlockedKeyword, blockUp, unblockUp } = useLocalStore();
  const focusMode = Boolean(localData.settings.focusMode);
  const filteredRelated = useMemo(
    () =>
      filterVideoCards(
        video.related || [],
        localData.contentFilter,
        localData.blockedUps || [],
        localData.dislikedBvids || []
      ),
    [video.related, localData.contentFilter, localData.blockedUps, localData.dislikedBvids]
  );
  const [following, setFollowing] = useState(Boolean(video.owner.following));
  const [followPending, setFollowPending] = useState(false);
  const [dmListOpen, setDmListOpen] = useState(false);
  const [dmSortBy, setDmSortBy] = useState<"time" | "ctime">("time");
  const [dmMenu, setDmMenu] = useState<{ x: number; y: number; content: string } | null>(null);

  // B 站官方 AI 视频摘要（点击按需加载，避免自动高频请求触发风控）
  const [aiOpen, setAiOpen] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiData, setAiData] = useState<AiConclusionResult | null>(null);
  const officialAiSummary = useMemo(() => formatOfficialAiSummaryText(aiData), [aiData]);
  const targetCid = activeCid || video.cid;

  const partScrollRef = useRef<HTMLDivElement>(null);
  const activePartRef = useRef<HTMLButtonElement>(null);
  const seasonScrollRef = useRef<HTMLDivElement>(null);
  const activeSeasonEpRef = useRef<HTMLButtonElement>(null);
  const queueScrollRef = useRef<HTMLDivElement>(null);
  const activeQueueItemRef = useRef<HTMLButtonElement>(null);

  const activeQueue = playbackQueueId ? playbackQueues[playbackQueueId] : undefined;
  const activeQueueIdx = activeQueue
    ? findPlaybackQueueIndex(activeQueue, { bvid: video.bvid, localTaskId, cid: targetCid })
    : -1;
  const isCollectionQueueActive = Boolean(
    activeQueue &&
      activeQueue.source === "collection" &&
      video.ugcSeason &&
      activeQueue.title === video.ugcSeason.title
  );

  const alignScrollContainerToActive = (
    container: HTMLDivElement | null,
    activeEl: HTMLElement | null
  ) => {
    if (!container || !activeEl) return;
    const containerRect = container.getBoundingClientRect();
    const activeRect = activeEl.getBoundingClientRect();
    const nextTop = activeRect.top - containerRect.top + container.scrollTop;
    container.scrollTop = Math.max(0, nextTop);
  };

  useLayoutEffect(() => {
    alignScrollContainerToActive(partScrollRef.current, activePartRef.current);
  }, [video.bvid, currentPage]);

  useLayoutEffect(() => {
    alignScrollContainerToActive(seasonScrollRef.current, activeSeasonEpRef.current);
  }, [video.bvid, video.ugcSeason?.id]);

  useLayoutEffect(() => {
    alignScrollContainerToActive(queueScrollRef.current, activeQueueItemRef.current);
  }, [video.bvid, localTaskId, activeQueue?.id]);

  useEffect(() => {
    setAiOpen(false);
    setAiData(null);
    setAiError(null);
  }, [video.bvid, targetCid]);

  const handleToggleAiSummary = async () => {
    const nextOpen = !aiOpen;
    setAiOpen(nextOpen);
    if (!nextOpen || aiData || aiLoading) return;
    setAiLoading(true);
    setAiError(null);
    try {
      const res = await apiGetVideoAiConclusion(
        video.bvid,
        targetCid,
        video.owner.mid,
        localData.settings.mockMode
      );
      setAiData(res);
    } catch (e: any) {
      setAiError(String(e?.message || "当前视频暂不支持 AI 摘要或触发接口限制"));
    } finally {
      setAiLoading(false);
    }
  };

  const sortedDanmakus = useMemo(() => {
    const arr = [...danmakus];
    if (dmSortBy === "ctime") arr.sort((a, b) => b.ctime - a.ctime);
    else arr.sort((a, b) => a.time - b.time);
    return arr;
  }, [danmakus, dmSortBy]);

  const toggleFollow = async () => {
    if (followPending) return;
    setFollowPending(true);
    try {
      const next = !following;
      await apiModifyRelation(video.owner.mid, next, localData.settings.mockMode);
      setFollowing(next);
      showToast(next ? `已关注 ${video.owner.name}` : "已取消关注", "success");
    } catch (err: any) {
      showToast(formatErrorMessage("操作失败", err), "error");
    } finally {
      setFollowPending(false);
    }
  };

  return (
    <aside className="w-[320px] xl:w-[360px] shrink-0 space-y-4">
      {/* 当前播单控制条 */}
      {activeQueue && activeQueue.items.length > 0 && (() => {
        const prevTarget = getPrevPlaybackQueueItem(activeQueue, activeQueueIdx);
        const nextTarget = getNextPlaybackQueueItem(activeQueue, activeQueueIdx);
        const modeLabel = PLAYBACK_QUEUE_MODE_LABELS[activeQueue.mode];
        const sourceLabel = PLAYBACK_QUEUE_SOURCE_LABELS[activeQueue.source];
        return (
          <div
            data-testid="playback-queue-panel"
            className="p-3.5 rounded-xl border border-[rgba(var(--accent-rgb),0.45)] bg-[var(--bg-surface)] space-y-2.5 shadow-sm"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                  <ListVideo className="w-4 h-4 text-[var(--accent)] shrink-0" />
                  <span className="truncate">{activeQueue.title}</span>
                </div>
                <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                  <span className="px-1.5 py-px rounded bg-[var(--accent-soft)] text-[var(--accent)] text-[10px]">
                    {sourceLabel}
                  </span>
                  <span className="tabular-nums">
                    当前第 {activeQueueIdx >= 0 ? activeQueueIdx + 1 : 1} / {activeQueue.items.length} 个
                  </span>
                </div>
              </div>
              {onExitPlaybackQueue && (
                <button
                  type="button"
                  data-testid="btn-exit-playback-queue"
                  onClick={onExitPlaybackQueue}
                  title="退出播单"
                  className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                data-testid="btn-queue-cycle-mode"
                onClick={() => {
                  const nextMode = cyclePlaybackQueueMode(activeQueue.mode);
                  setPlaybackQueueMode(activeQueue.id, nextMode);
                  showToast(`播单模式：${PLAYBACK_QUEUE_MODE_LABELS[nextMode]}连播`, "info");
                }}
                className="px-2.5 py-1 rounded-lg border border-[var(--border-color)] hover:border-[var(--accent)] hover:text-[var(--accent)] text-[11px] font-medium flex items-center gap-1 transition-colors"
              >
                {activeQueue.mode === "shuffle" ? (
                  <Shuffle className="w-3 h-3" />
                ) : activeQueue.mode === "loop" ? (
                  <Repeat className="w-3 h-3" />
                ) : (
                  <List className="w-3 h-3" />
                )}
                <span>{modeLabel}</span>
              </button>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  data-testid="btn-queue-prev"
                  disabled={!prevTarget}
                  onClick={() => {
                    if (prevTarget && onSelectQueueItem) {
                      onSelectQueueItem(prevTarget.item);
                    }
                  }}
                  title="上一个"
                  className="px-2 py-1 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-hover)] disabled:opacity-35 disabled:pointer-events-none flex items-center gap-1 text-[11px]"
                >
                  <SkipBack className="w-3 h-3" />
                  <span>上个</span>
                </button>
                <button
                  type="button"
                  data-testid="btn-queue-next"
                  disabled={!nextTarget}
                  onClick={() => {
                    if (nextTarget && onSelectQueueItem) {
                      onSelectQueueItem(nextTarget.item);
                    }
                  }}
                  title="下一个"
                  className="px-2 py-1 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-hover)] disabled:opacity-35 disabled:pointer-events-none flex items-center gap-1 text-[11px]"
                >
                  <span>下个</span>
                  <SkipForward className="w-3 h-3" />
                </button>
              </div>
            </div>

            <div
              ref={queueScrollRef}
              className="space-y-1 max-h-48 overflow-y-auto pr-1 border-t border-[var(--divider-color)] pt-2"
            >
              {activeQueue.items.map((item, idx) => {
                const isActive = idx === activeQueueIdx;
                return (
                  <button
                    key={`${item.localTaskId || item.bvid}-${item.cid || idx}`}
                    ref={isActive ? activeQueueItemRef : undefined}
                    type="button"
                    onClick={() => onSelectQueueItem?.(item)}
                    className={`w-full px-2 py-1.5 rounded-lg flex items-center gap-2 text-left text-xs transition-colors ${
                      isActive
                        ? "bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <span className="w-4 text-[10px] tabular-nums opacity-70 shrink-0">
                      {idx + 1}
                    </span>
                    <span className="flex-1 truncate">{item.title}</span>
                    {item.duration && item.duration > 0 ? (
                      <span className="text-[10px] tabular-nums text-[var(--text-muted)] shrink-0">
                        {formatDuration(item.duration)}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* 顶部：UP 主信息卡片（点击头像/名字进入 UP 主空间） */}
      <div className="p-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] flex items-center gap-3">
        <button
          type="button"
          onClick={() =>
            push({ page: "space", mid: video.owner.mid, title: video.owner.name })
          }
          className="w-12 h-12 rounded-full overflow-hidden bg-[var(--accent)] shrink-0 flex items-center justify-center text-[var(--accent-foreground)] font-bold"
        >
          {video.owner.face ? (
            <BiliImage
              src={video.owner.face}
              proxyInfo={proxyInfo}
              fallbackType="avatar"
              alt={video.owner.name}
              className="w-full h-full object-cover"
            />
          ) : (
            video.owner.name.slice(0, 1)
          )}
        </button>

        <div className="flex-1 min-w-0">
          <button
            type="button"
            onClick={() =>
              push({ page: "space", mid: video.owner.mid, title: video.owner.name })
            }
            className="text-sm font-semibold text-[var(--accent)] truncate hover:underline block max-w-full text-left"
          >
            {video.owner.name}
          </button>
          <div className="text-xs text-[var(--text-muted)] truncate mt-0.5">
            {video.owner.sign || "这个 UP 主很懒，什么都没写"}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {video.owner.mid > 0 && (
            <button
              type="button"
              data-testid="right-rail-block-up"
              onClick={() => {
                blockUp(video.owner.mid, video.owner.name);
                showToast(`已屏蔽 UP 主「${video.owner.name}」`, "info", {
                  label: "撤销",
                  onClick: () => unblockUp(video.owner.mid),
                });
              }}
              title="屏蔽该 UP 主（推荐流/搜索不再显示）"
              className="w-7 h-7 rounded-lg border border-[var(--border-color)] text-[var(--text-muted)] hover:text-red-500 hover:border-red-500/50 flex items-center justify-center transition-colors"
            >
              <Ban className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            disabled={followPending}
            onClick={() => void toggleFollow()}
            className={`shrink-0 px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
              following
                ? "bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                : "bg-[#00AEEC] hover:bg-[#40C5F1] text-white"
            }`}
          >
            {following ? (
              <>
                <Check className="w-3.5 h-3.5" />
                已关注
              </>
            ) : (
              <>
                <Plus className="w-3.5 h-3.5" />
                关注 {video.owner.fans ? formatCount(video.owner.fans) : ""}
              </>
            )}
          </button>
        </div>
      </div>

      {/* 可折叠 B 站官方 AI 摘要面板（点击按需加载） */}
      <div
        data-testid="ai-conclusion-panel"
        className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] overflow-hidden"
      >
        <button
          type="button"
          data-testid="btn-ai-conclusion-toggle"
          onClick={() => void handleToggleAiSummary()}
          className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-semibold hover:bg-[var(--bg-elevated)] transition-colors"
        >
          <span className="flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-[var(--accent)]" />
            AI 视频摘要（B 站官方）
          </span>
          <span className="text-[var(--text-muted)]">{aiOpen ? "收起" : "点击加载"}</span>
        </button>

        {aiOpen && (
          <div className="border-t border-[var(--border-color)] p-3 space-y-2.5 text-xs">
            {aiLoading ? (
              <div className="py-4 flex items-center justify-center gap-2 text-[var(--text-muted)]">
                <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
                <span>正在获取官方 AI 摘要...</span>
              </div>
            ) : aiError ? (
              <div className="text-[var(--text-muted)] leading-relaxed">{aiError}</div>
            ) : !aiData || aiData.code !== 0 || !aiData.model_result?.summary ? (
              <div className="text-[var(--text-muted)] leading-relaxed">
                当前视频暂无官方 AI 摘要（可能尚未生成、未登录或暂未覆盖该分区）。
              </div>
            ) : (
              <>
                <p className="leading-relaxed text-[var(--text-primary)] bg-[var(--bg-elevated)] p-2.5 rounded-lg">
                  {aiData.model_result.summary}
                </p>
                {aiData.model_result.outline && aiData.model_result.outline.length > 0 && (
                  <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                    {aiData.model_result.outline.map((sec, sIdx) => (
                      <div key={sIdx} className="space-y-1">
                        <button
                          type="button"
                          onClick={() => onSeekToTime?.(sec.timestamp || 0)}
                          className="text-left font-medium text-[var(--accent)] hover:underline flex items-center gap-1.5"
                        >
                          <span className="text-[11px] font-mono text-[#00AEEC]">
                            [{formatDuration(sec.timestamp || 0)}]
                          </span>
                          <span>{sec.title}</span>
                        </button>
                        {sec.part_outline?.map((pt, pIdx) => (
                          <button
                            key={pIdx}
                            type="button"
                            onClick={() => onSeekToTime?.(pt.timestamp || 0)}
                            className="w-full text-left pl-3 py-0.5 rounded hover:bg-[var(--bg-elevated)] text-[11px] text-[var(--text-secondary)] flex items-start gap-1.5"
                          >
                            <span className="font-mono text-[#00AEEC] shrink-0">
                              {formatDuration(pt.timestamp || 0)}
                            </span>
                            <span className="leading-snug">{pt.content}</span>
                          </button>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* 可折叠弹幕列表面板 */}
      <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] overflow-hidden">
        <button
          type="button"
          onClick={() => setDmListOpen((v) => !v)}
          className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-semibold hover:bg-[var(--bg-elevated)] transition-colors"
        >
          <span className="flex items-center gap-1.5">
            <MessageSquareText className="w-4 h-4 text-[#00AEEC]" />
            弹幕列表 ({danmakus.length})
          </span>
          <span className="text-[var(--text-muted)]">{dmListOpen ? "收起" : "展开"}</span>
        </button>

        {dmListOpen && (
          <div
            className="border-t border-[var(--border-color)] p-2.5 relative"
            onClick={() => setDmMenu(null)}
          >
            <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] px-1 pb-2">
              <button
                type="button"
                onClick={() => setDmSortBy("time")}
                className={dmSortBy === "time" ? "text-[var(--accent)] font-semibold" : ""}
              >
                按视频时间
              </button>
              <button
                type="button"
                onClick={() => setDmSortBy("ctime")}
                className={dmSortBy === "ctime" ? "text-[var(--accent)] font-semibold" : ""}
              >
                按发送时间
              </button>
            </div>
            <div className="max-h-56 overflow-y-auto space-y-1">
              {sortedDanmakus.slice(0, 120).map((dm) => (
                <div
                  key={dm.id}
                  onClick={() => onSeekToTime?.(dm.time)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setDmMenu({ x: 16, y: 32, content: dm.content });
                  }}
                  title="左键点击空降，右键加入屏蔽词"
                  className="px-2 py-1 rounded hover:bg-[var(--bg-elevated)] flex items-center justify-between gap-2 text-xs cursor-pointer"
                >
                  <span className="text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">
                    {formatDuration(dm.time)}
                  </span>
                  <span className="flex-1 truncate text-[var(--text-primary)]">{dm.content}</span>
                </div>
              ))}
            </div>

            {dmMenu && (
              <div
                style={{ left: dmMenu.x, top: dmMenu.y }}
                className="absolute z-20 p-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-color)] shadow-xl text-xs"
              >
                <button
                  type="button"
                  onClick={() => {
                    addBlockedKeyword(dmMenu.content);
                    setDmMenu(null);
                    showToast(`已添加弹幕屏蔽词: ${dmMenu.content.slice(0, 14)}`, "success");
                  }}
                  className="px-2.5 py-1.5 rounded hover:bg-[var(--accent-soft)] text-[var(--accent)] flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Ban className="w-3.5 h-3.5" /> 屏蔽该弹幕词条
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 可折叠交互式字幕文稿 + 应用内 BYOK AI 伴读 + 笔记书签 */}
      <VideoTranscriptAiPanel
        video={video}
        activeCid={targetCid}
        currentPage={currentPage}
        openNotesSignal={openNotesSignal}
        subtitles={subtitles}
        chapters={chapters}
        danmakus={danmakus}
        officialAiSummary={officialAiSummary}
        currentTime={currentTime}
        subtitleSnapshotRef={subtitleSnapshotRef}
        proxyInfo={proxyInfo}
        onSeekToTime={onSeekToTime}
        onWhisperTranscriptReady={onWhisperTranscriptReady}
      />

      {/* 中部：分 P 选集列表 */}
      {video.pages.length > 1 && (
        <div className="p-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-elevated)]">
          <div className="flex items-center justify-between mb-2.5">
            <span className="text-sm font-semibold text-[var(--text-primary)]">
              视频选集 ({currentPage}/{video.pages.length})
            </span>
            <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
              <span>自动连播</span>
              <ToggleSwitch
                size="sm"
                ariaLabel="自动连播"
                checked={localData.settings.autoPlayNext}
                onChange={(checked) => updateSettings({ autoPlayNext: checked })}
              />
            </div>
          </div>
          <div ref={partScrollRef} className="space-y-1 max-h-60 overflow-y-auto pr-1">
            {video.pages.map((p) => {
              const active = p.page === currentPage;
              return (
                <button
                  key={p.cid}
                  ref={active ? activePartRef : undefined}
                  type="button"
                  onClick={() => onSelectPage(p.page)}
                  className={`w-full px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-left text-xs transition-colors ${
                    active
                      ? "bg-[var(--bg-surface)] text-[var(--accent)] font-semibold shadow-xs"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <span className="truncate">
                    P{p.page} {p.part}
                  </span>
                  <span className="shrink-0 tabular-nums text-[11px] text-[var(--text-muted)]">
                    {formatDuration(p.duration)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 合集 / 订阅列表 */}
      {video.ugcSeason && video.ugcSeason.sections.length > 0 && (() => {
        const seasonEps = video.ugcSeason.sections.flatMap((s) => s.episodes);
        const currentSeasonIdx = seasonEps.findIndex((ep) => ep.bvid === video.bvid);
        return (
          <div className="p-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-elevated)]">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)] min-w-0">
                <List className="w-4 h-4 text-[var(--accent)] shrink-0" />
                <span className="truncate">{video.ugcSeason.title}</span>
              </div>
              {seasonEps.length > 0 && (
                <span className="text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">
                  {currentSeasonIdx >= 0 ? `${currentSeasonIdx + 1}/${seasonEps.length}` : `${seasonEps.length}集`}
                </span>
              )}
            </div>
            {seasonEps.length > 1 && onStartCollectionQueue && (
              <div className="flex items-center gap-1.5 mb-2">
                {(["order", "loop", "shuffle"] as PlaybackQueueMode[]).map((mode) => {
                  const selected = isCollectionQueueActive && activeQueue?.mode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      data-testid={`btn-collection-mode-${mode}`}
                      onClick={() => onStartCollectionQueue(mode)}
                      className={`px-2 py-0.5 rounded-md text-[11px] border transition-colors ${
                        selected
                          ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                          : "border-[var(--border-color)] bg-[var(--bg-surface)]/70 text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                      }`}
                    >
                      {PLAYBACK_QUEUE_MODE_LABELS[mode]}连播
                    </button>
                  );
                })}
              </div>
            )}
            <div
              ref={seasonScrollRef}
              data-testid="season-episode-list"
              className="space-y-1 max-h-48 overflow-y-auto pr-1"
            >
              {seasonEps.map((ep) => {
                const active = ep.bvid === video.bvid;
                return (
                  <button
                    key={`${ep.bvid}-${ep.cid}`}
                    ref={active ? activeSeasonEpRef : undefined}
                    data-active={active ? "true" : undefined}
                    type="button"
                    onClick={() =>
                      push({
                        page: "video",
                        bvid: ep.bvid,
                        cid: ep.cid,
                        title: ep.title,
                        playbackQueueId: isCollectionQueueActive ? activeQueue?.id : undefined,
                      })
                    }
                    className={`w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-left text-xs ${
                      active
                        ? "bg-[var(--bg-surface)] text-[var(--accent)] font-semibold"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]"
                    }`}
                  >
                    <span className="truncate">{ep.title}</span>
                    {ep.duration > 0 && (
                      <span className="shrink-0 text-[11px] text-[var(--text-muted)] tabular-nums">
                        {formatDuration(ep.duration)}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* 下部：接下来播放（专注模式隐藏；接入本地多维内容过滤与一键屏蔽 UP） */}
      {focusMode ? (
        <div
          data-testid="focus-related-hidden"
          className="p-3.5 rounded-xl border border-dashed border-[var(--border-color)] text-xs text-[var(--text-muted)] text-center"
        >
          专注模式已隐藏右侧相关推荐
        </div>
      ) : (
        <div>
          <div className="flex items-center justify-between mb-2.5">
            <h4 className="text-sm font-semibold text-[var(--text-primary)]">接下来播放</h4>
            {(localData.contentFilter?.showFilteredNotice ?? true) &&
              filteredRelated.filteredCount > 0 && (
                <span className="text-[11px] text-[var(--text-muted)]">
                  已过滤 {filteredRelated.filteredCount} 条
                </span>
              )}
          </div>
          <div className="space-y-3">
            {filteredRelated.items.slice(0, 12).map((item) => (
              <div
                key={item.bvid}
                onClick={() => push({ page: "video", bvid: item.bvid, title: item.title })}
                className="group relative flex gap-2.5 cursor-pointer rounded-lg p-1 -m-1 hover:bg-[var(--bg-elevated)] transition-colors"
              >
                <div className="relative w-[140px] h-[80px] rounded-md overflow-hidden bg-[var(--bg-elevated)] shrink-0">
                  <BiliImage
                    src={item.pic}
                    proxyInfo={proxyInfo}
                    fallbackType="cover"
                    alt={item.title}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                  />
                  {item.duration > 0 && (
                    <span className="absolute right-1 bottom-1 px-1 py-0.5 rounded bg-black/70 text-white text-[10px] tabular-nums">
                      {formatDuration(item.duration)}
                    </span>
                  )}
                </div>
                <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                  <div className="text-[13px] font-medium leading-[18px] text-[var(--text-primary)] group-hover:text-[var(--accent)] line-clamp-2 pr-5">
                    {item.title}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] truncate">
                    {item.owner.name} · {formatCount(item.stat.view)}播放
                  </div>
                </div>
                {item.owner.mid > 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      blockUp(item.owner.mid, item.owner.name);
                      showToast(`已屏蔽 UP 主「${item.owner.name}」`, "info", {
                        label: "撤销",
                        onClick: () => unblockUp(item.owner.mid),
                      });
                    }}
                    title={`屏蔽该 UP 主：${item.owner.name}`}
                    className="absolute top-1.5 right-1.5 w-6 h-6 rounded bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-red-500 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-all"
                  >
                    <Ban className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
};
