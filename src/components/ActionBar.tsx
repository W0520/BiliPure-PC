import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  CircleDollarSign,
  Copy,
  Download,
  FolderOpen,
  FolderPlus,
  Headphones,
  Loader2,
  Share2,
  Sparkles,
  Star,
  ThumbsUp,
  X,
} from "lucide-react";
import {
  apiCoinVideo,
  apiExportAiFeedPack,
  apiFavVideoCloud,
  apiFetchSubtitleJson,
  apiGetComments,
  apiGetFavFolders,
  apiLikeVideo,
  apiOpenLocalDir,
  apiStartDownloadTask,
  apiTripleAction,
  isBiliRiskVerifyError,
} from "../services/api";
import { GaiaRiskVerifyModal } from "./GaiaRiskVerifyModal";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import { formatErrorMessage } from "../utils/biliError";
import type {
  AiFeedMode,
  AiTargetClient,
  DanmakuItem,
  FavFolderInfo,
  GaiaRiskVerifyInfo,
  SubtitleCue,
  SubtitleMeta,
  VideoDetailData,
} from "../types/bilibili";
import {
  AI_CLIENT_GROUPS,
  buildClientStarterPrompt,
  getAiClientActionLabel,
  getAiClientDisplayName,
  normalizeAiTargetClient,
} from "../utils/aiPresets";
import { formatCount } from "../utils/format";
import { classifyCoreLang, selectHighlightDanmakus } from "../utils/subtitles";

interface Props {
  video: VideoDetailData;
  activeCid?: number;
  currentPage?: number;
  currentTime?: number;
  danmakus?: DanmakuItem[];
  subtitles?: SubtitleMeta[];
  captureFrameRef?: React.MutableRefObject<(() => Promise<Uint8Array | null>) | null>;
  subtitleSnapshotRef?: React.MutableRefObject<(() => { langLabel: string; cues: SubtitleCue[] } | null) | null>;
}

const DL_QUALITIES = [
  { qn: 120, label: "4K 超清" },
  { qn: 116, label: "1080P 60帧" },
  { qn: 80, label: "1080P 高清" },
  { qn: 64, label: "720P 高清" },
];

const AI_FEED_MODES: Array<{ id: AiFeedMode; label: string; desc: string }> = [
  { id: "summary", label: "模式 A：硬核总结", desc: "完整字幕 + 高赞评论" },
  { id: "meme", label: "模式 B：快乐玩梗", desc: "当前帧截图 + 高能弹幕 + 神评" },
  { id: "segment", label: "模式 C：精读当前片段", desc: "±120s 局部字幕 + 当前帧截图" },
];

export const ActionBar: React.FC<Props> = ({
  video,
  activeCid,
  currentPage = 1,
  currentTime = 0,
  danmakus = [],
  subtitles = [],
  captureFrameRef,
  subtitleSnapshotRef,
}) => {
  const { user, proxyInfo, showToast, upsertDownloadTaskLocal } = useAppStore();
  const {
    data: localData,
    toggleItemInLocalFolder,
    createLocalFolder,
    updateSettings,
  } = useLocalStore();
  const mockMode = localData.settings.mockMode;

  const [liked, setLiked] = useState(Boolean(video.userRelation?.liked));
  const [coined, setCoined] = useState((video.userRelation?.coins || 0) > 0);
  const [favored, setFavored] = useState(Boolean(video.userRelation?.favored));
  const [likeCount, setLikeCount] = useState(video.stat.like);
  const [coinCount, setCoinCount] = useState(video.stat.coin);
  const [favCount, setFavCount] = useState(video.stat.favorite);
  const [tripleProgress, setTripleProgress] = useState(0);
  const likeLockRef = useRef(false);
  const tripleLockRef = useRef(false);
  const coinLockRef = useRef(false);
  const favLockRef = useRef(false);

  const [showCoinModal, setShowCoinModal] = useState(false);
  const [riskPrompt, setRiskPrompt] = useState<{
    kind: "like" | "coin" | "triple";
    num?: number;
    nextLike?: boolean;
    riskInfo: GaiaRiskVerifyInfo;
  } | null>(null);
  const [showFavModal, setShowFavModal] = useState(false);
  const [showDownloadModal, setShowDownloadModal] = useState(false);
  const [cloudFolders, setCloudFolders] = useState<FavFolderInfo[]>([]);
  const [selectedCloudIds, setSelectedCloudIds] = useState<Set<number>>(new Set());
  const [newFolderName, setNewFolderName] = useState("");
  const [dlQn, setDlQn] = useState(localData.settings.defaultQuality || 80);
  const [dlPages, setDlPages] = useState<Set<number>>(new Set([1]));
  const [dlAudioOnly, setDlAudioOnly] = useState(false);
  const [aiMenuOpen, setAiMenuOpen] = useState(false);
  const [aiExporting, setAiExporting] = useState(false);
  const [lastAiExport, setLastAiExport] = useState<{
    folderPath: string;
    prompt: string;
    clientName: string;
  } | null>(null);
  const [likePending, setLikePending] = useState(false);
  const [triplePending, setTriplePending] = useState(false);
  const [coinPending, setCoinPending] = useState(false);
  const [favPending, setFavPending] = useState(false);
  const aiMenuRef = useRef<HTMLDivElement>(null);

  const normalizedAiClient = normalizeAiTargetClient(localData.settings.aiTargetClient);
  const customClientName = localData.settings.aiCustomClientName;
  const aiActionLabel = getAiClientActionLabel(normalizedAiClient, customClientName);

  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (aiMenuRef.current && !aiMenuRef.current.contains(e.target as Node)) {
        setAiMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    return () => document.removeEventListener("mousedown", onDocDown);
  }, []);

  const holdTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const holdTriggeredRef = useRef(false);

  useEffect(() => {
    setLiked(Boolean(video.userRelation?.liked));
    setCoined((video.userRelation?.coins || 0) > 0);
    setFavored(Boolean(video.userRelation?.favored));
    setLikeCount(video.stat.like);
    setCoinCount(video.stat.coin);
    setFavCount(video.stat.favorite);
    setDlPages(new Set([video.pages[0]?.page || 1]));
    setDlAudioOnly(false);
    setLastAiExport(null);
  }, [video.bvid]);

  useEffect(() => {
    if (!showFavModal || !user.mid) return;
    apiGetFavFolders(user.mid, mockMode)
      .then((res) => setCloudFolders(res.folders || []))
      .catch(() => {});
  }, [showFavModal, user.mid, mockMode]);

  const startLikeHold = () => {
    if (likePending || triplePending) return;
    holdTriggeredRef.current = false;
    const start = Date.now();
    holdTimerRef.current = setInterval(() => {
      const elapsed = Date.now() - start;
      const pct = Math.min(100, Math.round((elapsed / 1200) * 100));
      setTripleProgress(pct);
      if (pct >= 100) {
        if (holdTimerRef.current) clearInterval(holdTimerRef.current);
        holdTimerRef.current = null;
        holdTriggeredRef.current = true;
        setTripleProgress(0);
        void handleTriple();
      }
    }, 40);
  };

  const stopLikeHold = () => {
    if (holdTimerRef.current) {
      clearInterval(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    setTripleProgress(0);
    if (likePending || triplePending) return;
    if (!holdTriggeredRef.current) {
      void handleLikeToggle();
    }
  };

  const handleLikeToggle = async (gaiaVtoken?: string, isReplay = false) => {
    if (!isReplay && (likeLockRef.current || tripleLockRef.current || likePending || triplePending)) {
      return;
    }
    likeLockRef.current = true;
    setLikePending(true);
    const next = isReplay && riskPrompt?.kind === "like" ? Boolean(riskPrompt.nextLike) : !liked;
    try {
      await apiLikeVideo(video.bvid, next, mockMode, video.aid, gaiaVtoken);
      setLiked(next);
      setLikeCount((c) => c + (next ? 1 : -1));
      if (isReplay) setRiskPrompt(null);
      showToast(
        isReplay
          ? next
            ? "验证通过，点赞成功"
            : "验证通过，已取消点赞"
          : next
          ? "点赞成功（长按可一键三连）"
          : "已取消点赞",
        "success"
      );
    } catch (err: any) {
      if (!isReplay && isBiliRiskVerifyError(err)) {
        setRiskPrompt({ kind: "like", nextLike: next, riskInfo: err.riskVerify });
        return;
      }
      if (isReplay) {
        showToast("验证后仍受风控限制，请在弹窗中点击「在默认浏览器打开该视频页手动操作」", "error");
        return;
      }
      showToast(formatErrorMessage("操作失败", err), "error");
    } finally {
      likeLockRef.current = false;
      setLikePending(false);
    }
  };

  const handleTriple = async (gaiaVtoken?: string, isReplay = false) => {
    if (!isReplay && (tripleLockRef.current || likeLockRef.current || triplePending || likePending)) {
      return;
    }
    tripleLockRef.current = true;
    setTriplePending(true);
    try {
      await apiTripleAction(video.bvid, mockMode, video.aid, gaiaVtoken);
      if (!liked) setLikeCount((c) => c + 1);
      if (!coined) setCoinCount((c) => c + 2);
      if (!favored) setFavCount((c) => c + 1);
      setLiked(true);
      setCoined(true);
      setFavored(true);
      if (isReplay) setRiskPrompt(null);
      showToast(
        isReplay ? "验证通过，一键三连成功！" : "一键三连成功！感谢支持 UP 主",
        "success"
      );
    } catch (err: any) {
      if (!isReplay && isBiliRiskVerifyError(err)) {
        setRiskPrompt({ kind: "triple", riskInfo: err.riskVerify });
        return;
      }
      if (isReplay) {
        showToast("验证后仍受风控限制，请在弹窗中点击「在默认浏览器打开该视频页手动操作」", "error");
        return;
      }
      showToast(formatErrorMessage("一键三连失败", err), "error");
    } finally {
      tripleLockRef.current = false;
      setTriplePending(false);
    }
  };

  const handleCoin = async (num: number, gaiaVtoken?: string, isReplay = false) => {
    if (!isReplay && (coinLockRef.current || coinPending)) return;
    coinLockRef.current = true;
    setCoinPending(true);
    try {
      // 已点赞视频不再重复绑定 select_like=1，降低触发风控概率
      await apiCoinVideo(video.bvid, num, mockMode, !liked, video.aid, gaiaVtoken);
      if (!coined) setCoinCount((c) => c + num);
      setCoined(true);
      setShowCoinModal(false);
      if (isReplay) setRiskPrompt(null);
      showToast(isReplay ? `验证通过，已投 ${num} 枚硬币` : `已投 ${num} 枚硬币`, "success");
    } catch (err: any) {
      if (!isReplay && isBiliRiskVerifyError(err)) {
        setShowCoinModal(false);
        setRiskPrompt({ kind: "coin", num, riskInfo: err.riskVerify });
        return;
      }
      if (isReplay) {
        showToast("验证后仍受风控限制，请在弹窗中点击「在默认浏览器打开该视频页手动操作」", "error");
        return;
      }
      showToast(formatErrorMessage("投币失败", err), "error");
    } finally {
      coinLockRef.current = false;
      setCoinPending(false);
    }
  };

  const handleConfirmCloudFav = async () => {
    if (favLockRef.current || favPending) return;
    if (selectedCloudIds.size === 0) {
      setShowFavModal(false);
      return;
    }
    favLockRef.current = true;
    setFavPending(true);
    try {
      await apiFavVideoCloud(video.aid, Array.from(selectedCloudIds).join(","), "", mockMode);
      if (!favored) setFavCount((c) => c + 1);
      setFavored(true);
      setShowFavModal(false);
      showToast("已同步收藏到 B 站云端收藏夹", "success");
    } catch (err: any) {
      showToast(formatErrorMessage("云端收藏失败", err), "error");
    } finally {
      favLockRef.current = false;
      setFavPending(false);
    }
  };

  const handleStartDownloads = async () => {
    if (dlPages.size === 0) return;
    const qLabel = dlAudioOnly
      ? "仅音频 (M4A)"
      : DL_QUALITIES.find((q) => q.qn === dlQn)?.label || `${dlQn}P`;
    try {
      for (const pageNum of Array.from(dlPages)) {
        const part = video.pages.find((p) => p.page === pageNum) || {
          cid: video.cid,
          page: pageNum,
          part: video.title,
        };
        const task = await apiStartDownloadTask({
          bvid: video.bvid,
          cid: part.cid,
          page: part.page,
          title: video.title,
          partTitle: part.part,
          coverUrl: video.pic,
          qn: dlQn,
          qualityLabel: qLabel,
          audioOnly: dlAudioOnly,
        });
        upsertDownloadTaskLocal(task);
      }
      setShowDownloadModal(false);
      showToast(
        dlAudioOnly
          ? `已添加 ${dlPages.size} 个纯音频 M4A 离线缓存任务`
          : `已添加 ${dlPages.size} 个离线缓存任务，可在左侧「离线」查看`,
        "success"
      );
    } catch (err: any) {
      showToast(formatErrorMessage("创建下载任务失败", err), "error");
    }
  };

  const handleShare = async () => {
    const link = `https://www.bilibili.com/video/${video.bvid}`;
    try {
      await navigator.clipboard.writeText(link);
      showToast(`已复制视频链接: ${link}`, "success");
    } catch {
      showToast(link, "info");
    }
  };

  const handleCopyStarterPrompt = async (prompt: string, clientName: string) => {
    if (!prompt) return;
    try {
      await navigator.clipboard.writeText(prompt);
      showToast(`已复制「${clientName}」开场提示词`, "success");
    } catch {
      showToast("剪贴板写入受限，请在菜单或导出目录查看 context.md", "error");
    }
  };

  const handleFeedAi = async (
    overrideMode?: AiFeedMode,
    overrideClient?: AiTargetClient
  ) => {
    if (aiExporting) return;
    const inboxDir = (localData.settings.aiInboxDir || "").trim();
    if (!inboxDir) {
      setAiMenuOpen(false);
      showToast("请先在设置页配置本地导出目录", "error");
      return;
    }
    const mode = overrideMode || localData.settings.aiDefaultMode || "summary";
    const targetClient = normalizeAiTargetClient(
      overrideClient || localData.settings.aiTargetClient
    );
    const clientDisplayName = getAiClientDisplayName(targetClient, customClientName);
    setAiMenuOpen(false);
    setAiExporting(true);

    try {
      // 1. 字幕收集（优先取播放器当前快照或中文轨）
      let subtitleLangLabel: string | undefined;
      let subtitleCues: SubtitleCue[] = [];
      const snap = subtitleSnapshotRef?.current?.();
      if (snap && snap.cues.length > 0) {
        subtitleLangLabel = snap.langLabel;
        subtitleCues = snap.cues;
      } else if (subtitles.length > 0) {
        const preferred =
          subtitles.find((s) => classifyCoreLang(s.lan) === "zh") || subtitles[0];
        subtitleLangLabel = preferred.lan_doc;
        subtitleCues = await apiFetchSubtitleJson(
          preferred.subtitle_url,
          proxyInfo,
          mockMode
        ).catch(() => []);
      }

      // 2. 高赞评论收集（mode A / mode B 需要，已走 ad_filter 广告过滤）
      let topComments: Array<{
        uname: string;
        like: number;
        location?: string;
        message: string;
        isUpTop?: boolean;
      }> = [];
      if (mode !== "segment") {
        const commentRes = await apiGetComments(video.aid, 1, 0, mockMode).catch(() => ({
          replies: [],
        }));
        topComments = commentRes.replies.slice(0, 20).map((c) => ({
          uname: c.member.uname,
          like: c.like,
          location: c.reply_control?.location,
          message: c.content.message,
          isUpTop: c.reply_control?.is_up_top,
        }));
      }

      // 3. 高能弹幕切片（mode B）
      const pickedDanmakus =
        mode === "meme"
          ? selectHighlightDanmakus(danmakus, currentTime, 50).map((d) => ({
              time: d.time,
              content: d.content,
            }))
          : [];

      // 4. 当前帧截图（mode B / mode C）
      let frameBytes: number[] | undefined;
      let frameSkipped = false;
      if (mode === "meme" || mode === "segment") {
        const bytes = await captureFrameRef?.current?.().catch(() => null);
        if (bytes && bytes.length > 0) {
          frameBytes = Array.from(bytes);
        } else {
          frameSkipped = true;
        }
      }

      const result = await apiExportAiFeedPack(
        {
          mode,
          targetClient,
          customClientName,
          inboxDir,
          bvid: video.bvid,
          aid: video.aid,
          cid: activeCid || video.cid,
          currentPage,
          currentTime,
          title: video.title,
          upName: video.owner.name,
          upMid: video.owner.mid,
          desc: video.desc,
          pages: video.pages.map((p) => ({
            page: p.page,
            part: p.part,
            duration: p.duration,
          })),
          subtitleLangLabel,
          subtitles: subtitleCues,
          comments: topComments,
          danmakus: pickedDanmakus,
          framePngBytes: frameBytes,
        },
        mockMode
      );

      const hasFrame = Boolean(frameBytes && frameBytes.length > 0);
      const starterPrompt =
        result.clipboardPrompt ||
        buildClientStarterPrompt(
          targetClient,
          customClientName,
          result.folderPath,
          mode,
          hasFrame
        );

      setLastAiExport({
        folderPath: result.folderPath,
        prompt: starterPrompt,
        clientName: clientDisplayName,
      });

      let copied = false;
      if (navigator.clipboard?.writeText) {
        copied = await navigator.clipboard
          .writeText(starterPrompt)
          .then(() => true)
          .catch(() => false);
      }

      const tipSuffix = frameSkipped ? "（当前画面未能截图，已仅导出文本）" : "";
      showToast(
        copied
          ? `已导出至「${clientDisplayName}」并复制开场提示词${tipSuffix}`
          : `已导出至「${clientDisplayName}」${tipSuffix}`,
        "success",
        copied
          ? {
              label: "打开目录",
              onClick: () => void apiOpenLocalDir(result.folderPath),
            }
          : {
              label: "一键复制开场提示词",
              onClick: () => void handleCopyStarterPrompt(starterPrompt, clientDisplayName),
            }
      );
    } catch (err: any) {
      showToast(`AI 投喂导出失败：${String(err?.message || err)}`, "error");
    } finally {
      setAiExporting(false);
    }
  };

  return (
    <div className="mt-3 pb-3 border-b border-[var(--border-color)] flex items-center justify-between flex-wrap gap-3">
      <div className="flex items-center gap-6">
        <button
          type="button"
          data-testid="btn-like"
          disabled={likePending || triplePending}
          onMouseDown={startLikeHold}
          onMouseUp={stopLikeHold}
          onMouseLeave={() => {
            if (holdTimerRef.current) {
              clearInterval(holdTimerRef.current);
              holdTimerRef.current = null;
              setTripleProgress(0);
            }
          }}
          title="点击点赞，长按一键三连"
          className={`bp-btn-press relative flex items-center gap-2 text-sm font-medium transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
            liked ? "text-[var(--accent)]" : "text-[var(--text-secondary)] hover:text-[var(--accent)]"
          }`}
        >
          <ThumbsUp className={`w-5 h-5 ${liked ? "fill-[var(--accent)]" : ""}`} />
          <span>{formatCount(likeCount)}</span>
          {tripleProgress > 0 && (
            <span className="absolute -top-7 left-0 text-[10px] px-2 py-0.5 rounded-full bg-[var(--accent)] text-[var(--accent-foreground)] whitespace-nowrap shadow">
              蓄力三连 {tripleProgress}%
            </span>
          )}
        </button>

        <button
          type="button"
          data-testid="btn-coin"
          onClick={() => setShowCoinModal(true)}
          className={`bp-btn-press flex items-center gap-2 text-sm font-medium transition-colors ${
            coined ? "text-[var(--accent)]" : "text-[var(--text-secondary)] hover:text-[var(--accent)]"
          }`}
        >
          <CircleDollarSign className="w-5 h-5" />
          <span>{formatCount(coinCount)}</span>
        </button>

        <button
          type="button"
          data-testid="btn-fav"
          onClick={() => setShowFavModal(true)}
          className={`bp-btn-press flex items-center gap-2 text-sm font-medium transition-colors ${
            favored ? "text-[var(--accent)]" : "text-[var(--text-secondary)] hover:text-[var(--accent)]"
          }`}
        >
          <Star className={`w-5 h-5 ${favored ? "fill-[var(--accent)]" : ""}`} />
          <span>{formatCount(favCount)}</span>
        </button>

        <button
          type="button"
          data-testid="btn-share"
          onClick={() => void handleShare()}
          className="bp-btn-press flex items-center gap-2 text-sm font-medium text-[var(--text-secondary)] hover:text-[#00AEEC] transition-colors"
        >
          <Share2 className="w-5 h-5" />
          <span>{formatCount(video.stat.share)}</span>
        </button>

        <button
          type="button"
          data-testid="btn-download"
          onClick={() => setShowDownloadModal(true)}
          className="bp-btn-press flex items-center gap-1.5 text-sm font-medium text-[var(--text-secondary)] hover:text-[#00AEEC] transition-colors"
        >
          <Download className="w-5 h-5" />
          <span>缓存</span>
        </button>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        {/* 一键喂给 AI（复合按钮：主按钮按上次偏好执行，下拉切模式与客户端） */}
        <div ref={aiMenuRef} className="relative inline-flex items-center">
          <button
            type="button"
            data-testid="btn-feed-ai"
            disabled={aiExporting}
            onClick={() => void handleFeedAi()}
            title="一键打包并复制提示词喂给本地 AI 助手"
            className="bp-btn-press pl-3 pr-2.5 py-1.5 rounded-l-full text-xs font-semibold bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--accent-foreground)] transition-colors flex items-center gap-1.5 disabled:opacity-60"
          >
            {aiExporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>{aiActionLabel}</span>
          </button>
          <button
            type="button"
            data-testid="btn-feed-ai-toggle"
            onClick={() => setAiMenuOpen((v) => !v)}
            aria-label="展开 AI 投喂模式与目标选择"
            className="bp-btn-press pl-1.5 pr-2.5 py-1.5 rounded-r-full border-l border-[var(--accent)]/25 text-xs bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--accent-foreground)] transition-colors"
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>

          {aiMenuOpen && (
            <div
              data-testid="btn-feed-ai-menu"
              className="bp-glass-popover bp-popover-enter absolute right-0 top-full mt-2 w-72 rounded-xl shadow-2xl p-2.5 z-50 text-xs space-y-2.5"
            >
              <div>
                <div className="text-[11px] text-[var(--text-muted)] px-1 mb-1">投喂内容模式</div>
                <div className="space-y-1">
                  {AI_FEED_MODES.map((m) => {
                    const active = localData.settings.aiDefaultMode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        data-testid={`ai-mode-${m.id}`}
                        onClick={() => {
                          updateSettings({ aiDefaultMode: m.id });
                          void handleFeedAi(m.id);
                        }}
                        className={`bp-btn-press w-full text-left px-2.5 py-1.5 rounded-lg transition-colors ${
                          active
                            ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                            : "hover:bg-[var(--bg-hover)] text-[var(--text-primary)]"
                        }`}
                      >
                        <div>{m.label}</div>
                        <div className="text-[10px] text-[var(--text-muted)]">{m.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2 border-t border-[var(--border-color)] space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11px] text-[var(--text-muted)]">目标客户端指令格式</span>
                  <span className="text-[10px] text-[var(--accent)] font-medium truncate max-w-[120px]">
                    {getAiClientDisplayName(normalizedAiClient, customClientName)}
                  </span>
                </div>
                <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5">
                  {AI_CLIENT_GROUPS.map((grp) => (
                    <div key={grp.group} className="space-y-1">
                      <div className="px-1 text-[10px] font-semibold text-[var(--text-muted)]">
                        {grp.group}
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        {grp.items.map((item) => {
                          const active = normalizedAiClient === item.id;
                          const customSuffix =
                            item.id === "custom" && customClientName?.trim()
                              ? ` (${customClientName.trim()})`
                              : "";
                          return (
                            <button
                              key={item.id}
                              type="button"
                              data-testid={`ai-client-${item.id}`}
                              title={item.desc}
                              onClick={() => updateSettings({ aiTargetClient: item.id })}
                              className={`bp-btn-press py-1.5 px-2 rounded-lg text-[11px] font-medium border text-left truncate transition-colors ${
                                active
                                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                                  : "border-[var(--border-color)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                              }`}
                            >
                              {item.shortLabel}
                              {customSuffix}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {lastAiExport && (
                <div className="pt-2 border-t border-[var(--border-color)] flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="btn-menu-copy-ai-prompt"
                    onClick={() =>
                      void handleCopyStarterPrompt(lastAiExport.prompt, lastAiExport.clientName)
                    }
                    className="bp-btn-press flex-1 py-1.5 px-2 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--accent-foreground)] text-[11px] font-medium flex items-center justify-center gap-1 transition-colors"
                  >
                    <Copy className="w-3 h-3" />
                    一键复制开场提示词
                  </button>
                  <button
                    type="button"
                    onClick={() => void apiOpenLocalDir(lastAiExport.folderPath)}
                    className="bp-btn-press py-1.5 px-2 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-hover)] text-[11px] flex items-center gap-1"
                    title="打开导出目录"
                  >
                    <FolderOpen className="w-3 h-3" />
                    目录
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {lastAiExport && (
          <button
            type="button"
            data-testid="btn-copy-ai-prompt"
            onClick={() =>
              void handleCopyStarterPrompt(lastAiExport.prompt, lastAiExport.clientName)
            }
            title={`再次复制 ${lastAiExport.clientName} 开场提示词`}
            className="bp-btn-press px-2.5 py-1.5 rounded-full text-xs font-medium border border-[var(--accent)]/35 bg-[var(--accent-soft)]/70 text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--accent-foreground)] transition-colors flex items-center gap-1"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>一键复制开场提示词</span>
          </button>
        )}

        <button
          type="button"
          data-testid="btn-triple"
          disabled={triplePending || likePending}
          onClick={() => void handleTriple()}
          className="bp-btn-press px-3.5 py-1.5 rounded-full text-xs font-semibold bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--accent-foreground)] transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
        >
          一键三连
        </button>
      </div>

      {/* B 站 Gaia 人机安全验证弹窗（用户亲自完成验证，或一键在默认浏览器手动操作） */}
      <GaiaRiskVerifyModal
        open={Boolean(riskPrompt)}
        bvid={video.bvid}
        actionLabel={
          riskPrompt?.kind === "coin"
            ? `投 ${riskPrompt.num ?? 1} 枚硬币`
            : riskPrompt?.kind === "triple"
            ? "一键三连"
            : riskPrompt?.nextLike
            ? "点赞"
            : "取消点赞"
        }
        riskInfo={riskPrompt?.riskInfo ?? null}
        mockMode={mockMode}
        onClose={() => setRiskPrompt(null)}
        onVerified={async (gaiaVtoken) => {
          if (!riskPrompt) return;
          if (riskPrompt.kind === "coin") {
            await handleCoin(riskPrompt.num ?? 1, gaiaVtoken, true);
          } else if (riskPrompt.kind === "triple") {
            await handleTriple(gaiaVtoken, true);
          } else {
            await handleLikeToggle(gaiaVtoken, true);
          }
        }}
        onRetryDirectly={async () => {
          if (!riskPrompt) return;
          if (riskPrompt.kind === "coin") {
            await handleCoin(riskPrompt.num ?? 1, undefined, true);
          } else if (riskPrompt.kind === "triple") {
            await handleTriple(undefined, true);
          } else {
            await handleLikeToggle(undefined, true);
          }
        }}
      />

      {/* 投币弹窗 */}
      {showCoinModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-72 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-5 shadow-xl bp-popover-enter">
            <div className="flex justify-between items-center mb-3">
              <span className="font-semibold text-sm">给 UP 主投币</span>
              <button type="button" onClick={() => setShowCoinModal(false)}>
                <X className="w-4 h-4 text-[var(--text-muted)]" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {[1, 2].map((n) => (
                <button
                  key={n}
                  type="button"
                  disabled={coinPending}
                  onClick={() => void handleCoin(n)}
                  className="bp-btn-press py-3 rounded-lg border border-[var(--border-color)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] text-sm font-semibold transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  投 {n} 枚硬币
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 云端 + 本地收藏弹窗 */}
      {showFavModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-96 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-5 shadow-xl space-y-4 bp-popover-enter">
            <div className="flex justify-between items-center">
              <span className="font-semibold text-sm">收藏到云端或本地分组</span>
              <button type="button" onClick={() => setShowFavModal(false)}>
                <X className="w-4 h-4 text-[var(--text-muted)]" />
              </button>
            </div>

            {cloudFolders.length > 0 && (
              <div>
                <div className="text-xs font-semibold text-[#00AEEC] mb-1.5">B 站云端收藏夹</div>
                <div className="space-y-1.5 max-h-32 overflow-y-auto">
                  {cloudFolders.map((cf) => {
                    const checked = selectedCloudIds.has(cf.id);
                    return (
                      <label
                        key={cf.id}
                        className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-[var(--bg-elevated)] text-xs cursor-pointer"
                      >
                        <span>
                          {cf.title} ({cf.media_count})
                        </span>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedCloudIds((prev) => {
                              const next = new Set(prev);
                              if (checked) next.delete(cf.id);
                              else next.add(cf.id);
                              return next;
                            })
                          }
                          className="accent-[var(--accent)]"
                        />
                      </label>
                    );
                  })}
                </div>
                <button
                  type="button"
                  disabled={favPending}
                  onClick={() => void handleConfirmCloudFav()}
                  className="bp-btn-press mt-2 w-full py-1.5 rounded-lg bg-[#00AEEC] hover:bg-[#40C5F1] text-white text-xs font-medium disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  确认同步到云端收藏夹
                </button>
              </div>
            )}

            <div>
              <div className="text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                本机私密收藏分组
              </div>
              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {localData.localFolders.map((folder) => {
                  const exists = folder.items.some((i) => i.bvid === video.bvid);
                  return (
                    <button
                      key={folder.id}
                      type="button"
                      onClick={() => {
                        const added = toggleItemInLocalFolder(folder.id, {
                          bvid: video.bvid,
                          aid: video.aid,
                          title: video.title,
                          pic: video.pic,
                          ownerName: video.owner.name,
                          ownerMid: video.owner.mid,
                          duration: video.duration,
                          cid: video.cid,
                          view: video.stat.view,
                          danmaku: video.stat.danmaku,
                          addedAt: Math.floor(Date.now() / 1000),
                        });
                        setFavored(added || favored);
                        showToast(
                          added ? `已收藏到「${folder.title}」` : `已从「${folder.title}」移出`,
                          "success"
                        );
                      }}
                      className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-xs"
                    >
                      <span>
                        {folder.title} ({folder.items.length})
                      </span>
                      {exists && <Check className="w-4 h-4 text-[var(--accent)]" />}
                    </button>
                  );
                })}
              </div>
              <div className="mt-2.5 flex gap-2">
                <input
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="新建本地收藏夹名称"
                  className="flex-1 px-2.5 py-1.5 rounded-lg bg-[var(--bg-input)] border border-[var(--border-color)] text-xs outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newFolderName.trim()) return;
                    createLocalFolder(newFolderName);
                    setNewFolderName("");
                  }}
                  className="bp-btn-press px-2.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs flex items-center gap-1"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  新建
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 离线缓存选择弹窗 */}
      {showDownloadModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-[410px] max-w-full rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-5 shadow-xl space-y-4 bp-popover-enter">
            <div className="flex justify-between items-center">
              <span className="font-semibold text-sm">离线下载缓存（含封面与弹幕 ASS）</span>
              <button type="button" onClick={() => setShowDownloadModal(false)}>
                <X className="w-4 h-4 text-[var(--text-muted)]" />
              </button>
            </div>

            {/* 模式胶囊切换：完整视频 / 仅音频 */}
            <div className="grid grid-cols-2 gap-1 p-1 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-color)]">
              <button
                type="button"
                data-testid="dl-mode-video"
                onClick={() => setDlAudioOnly(false)}
                className={`py-1.5 rounded-full text-xs font-medium transition-colors bp-btn-press ${
                  !dlAudioOnly
                    ? "bg-[var(--accent)] text-[var(--accent-foreground)] shadow-sm"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                完整视频 (MP4)
              </button>
              <button
                type="button"
                data-testid="dl-mode-audio"
                onClick={() => setDlAudioOnly(true)}
                className={`py-1.5 rounded-full text-xs font-medium flex items-center justify-center gap-1 transition-colors bp-btn-press ${
                  dlAudioOnly
                    ? "bg-[var(--accent)] text-[var(--accent-foreground)] shadow-sm"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Headphones className="w-3.5 h-3.5" />
                仅音频 (M4A · 免 FFmpeg)
              </button>
            </div>

            {dlAudioOnly ? (
              <div className="px-3 py-2.5 rounded-lg border border-[var(--accent)]/30 bg-[var(--accent-soft)] text-xs text-[var(--text-primary)] leading-relaxed">
                体积小、无需 FFmpeg、适合播客/音乐离线听（同时保留封面与弹幕 XML/ASS）。
              </div>
            ) : (
              <div>
                <div className="text-xs text-[var(--text-secondary)] mb-1.5">选择清晰度</div>
                <div className="grid grid-cols-2 gap-2">
                  {DL_QUALITIES.map((q) => (
                    <button
                      key={q.qn}
                      type="button"
                      onClick={() => setDlQn(q.qn)}
                      className={`bp-btn-press py-1.5 rounded-lg border text-xs ${
                        dlQn === q.qn
                          ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                          : "border-[var(--border-color)]"
                      }`}
                    >
                      {q.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)] mb-1.5">
                <span>
                  选择分 P（已选 {dlPages.size}/{video.pages.length || 1}）
                </span>
                {video.pages.length > 1 && (
                  <button
                    type="button"
                    data-testid="dl-toggle-all-pages"
                    onClick={() => {
                      if (dlPages.size === video.pages.length) {
                        setDlPages(new Set());
                      } else {
                        setDlPages(new Set(video.pages.map((p) => p.page)));
                      }
                    }}
                    className="text-[11px] font-medium text-[var(--accent)] hover:underline"
                  >
                    {dlPages.size === video.pages.length ? "取消全选" : "全选"}
                  </button>
                )}
              </div>
              <div className="space-y-1 max-h-40 overflow-y-auto pr-0.5">
                {video.pages.map((p) => {
                  const checked = dlPages.has(p.page);
                  return (
                    <button
                      key={p.cid}
                      type="button"
                      data-testid={`dl-page-item-${p.page}`}
                      onClick={() =>
                        setDlPages((prev) => {
                          const next = new Set(prev);
                          if (checked) next.delete(p.page);
                          else next.add(p.page);
                          return next;
                        })
                      }
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-left transition-colors border ${
                        checked
                          ? "bg-[var(--accent-soft)] border-[var(--accent)]/40 text-[var(--text-primary)]"
                          : "bg-[var(--bg-elevated)] border-transparent hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]"
                      }`}
                    >
                      <span className="truncate">
                        P{p.page} {p.part}
                      </span>
                      <span
                        className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border transition-colors ${
                          checked
                            ? "bg-[var(--accent)] border-[var(--accent)] text-[var(--accent-foreground)]"
                            : "border-[var(--border-color)] bg-[var(--bg-surface)]"
                        }`}
                      >
                        {checked && <Check className="w-3 h-3" strokeWidth={3} />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              disabled={dlPages.size === 0}
              onClick={() => void handleStartDownloads()}
              className="bp-btn-press w-full py-2 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {dlAudioOnly ? "开始离线缓存（纯音频 M4A）" : "开始离线缓存"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
