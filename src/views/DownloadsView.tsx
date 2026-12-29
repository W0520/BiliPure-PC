import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FolderOpen,
  HardDrive,
  Headphones,
  Pause,
  Play,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { EmptyState } from "../components/ui/EmptyState";
import {
  apiClearCompletedDownloadTasks,
  apiDeleteDownloadTask,
  apiGetDownloadTasks,
  apiGetDownloadsDiskUsage,
  apiGetFfmpegStatus,
  apiOpenDownloadTaskDir,
  apiOpenDownloadsRootDir,
  apiPauseAllDownloadTasks,
  apiPauseDownloadTask,
  apiResumeAllDownloadTasks,
  apiResumeDownloadTask,
  type FfmpegStatus,
} from "../services/api";
import type { DownloadsDiskUsageDto } from "../types/bilibili";
import { formatErrorMessage } from "../utils/biliError";
import { useAppStore } from "../store/appStore";
import { useNavStore } from "../store/navStore";
import { BiliImage } from "../components/BiliImage";
import { formatBytes } from "../utils/format";

export const DownloadsView: React.FC = () => {
  const { push } = useNavStore();
  const {
    proxyInfo,
    downloadTasks,
    upsertDownloadTaskLocal,
    setDownloadTasks,
    removeDownloadTaskLocal,
    createPlaybackQueue,
    showToast,
  } = useAppStore();

  const completedTasks = downloadTasks.filter((t) => t.status === "completed");
  const activeCount = downloadTasks.filter(
    (t) => t.status === "downloading" || t.status === "queued"
  ).length;
  const pausedOrFailedCount = downloadTasks.filter(
    (t) => t.status === "paused" || t.status === "failed"
  ).length;

  const handlePlayAllOffline = () => {
    if (completedTasks.length === 0) return;
    const queueId = createPlaybackQueue({
      title: "离线缓存列表",
      source: "offline",
      mode: "order",
      items: completedTasks.map((t) => ({
        bvid: t.bvid,
        cid: t.cid,
        title: `${t.title}${t.partTitle ? ` - P${t.page} ${t.partTitle}` : ""}`,
        pic: t.coverUrl,
        localTaskId: t.id,
        audioOnly: Boolean(t.audioOnly),
      })),
    });
    const first = completedTasks[0];
    push({
      page: "video",
      bvid: first.bvid,
      cid: first.cid,
      localTaskId: first.id,
      localAudioOnly: Boolean(first.audioOnly),
      title: first.title,
      playbackQueueId: queueId,
    });
  };

  const [ffmpegStatus, setFfmpegStatus] = useState<FfmpegStatus | null>(null);
  const [diskUsage, setDiskUsage] = useState<DownloadsDiskUsageDto | null>(null);
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [clearingCompleted, setClearingCompleted] = useState(false);

  const refreshDiskUsage = async () => {
    try {
      const usage = await apiGetDownloadsDiskUsage();
      setDiskUsage(usage);
    } catch {
      // ignore in web preview
    }
  };

  const refresh = async () => {
    try {
      const list = await apiGetDownloadTasks();
      setDownloadTasks(list);
    } catch {
      // ignore in web preview
    }
    void refreshDiskUsage();
  };

  useEffect(() => {
    void refresh();
    void apiGetFfmpegStatus().then(setFfmpegStatus);
  }, []);

  const handlePause = async (id: string) => {
    await apiPauseDownloadTask(id);
    showToast("已发送暂停请求");
  };

  const handleResume = async (id: string) => {
    try {
      const task = await apiResumeDownloadTask(id);
      if (task) upsertDownloadTaskLocal(task);
      showToast("已恢复下载", "success");
    } catch (e: any) {
      showToast(formatErrorMessage("恢复下载失败", e), "error");
    }
  };

  const handlePauseAll = async () => {
    try {
      const count = await apiPauseAllDownloadTasks();
      showToast(count > 0 ? `已暂停 ${count} 个任务` : "当前没有进行中的任务", "info");
      void refresh();
    } catch (e: any) {
      showToast(formatErrorMessage("全部暂停失败", e), "error");
    }
  };

  const handleResumeAll = async () => {
    try {
      const resumed = await apiResumeAllDownloadTasks();
      resumed.forEach((t) => upsertDownloadTaskLocal(t));
      showToast(
        resumed.length > 0 ? `已继续 ${resumed.length} 个任务` : "当前没有可继续的任务",
        "success"
      );
      void refreshDiskUsage();
    } catch (e: any) {
      showToast(formatErrorMessage("全部继续失败", e), "error");
    }
  };

  const handleOpenRootDir = async () => {
    try {
      await apiOpenDownloadsRootDir();
    } catch (e: any) {
      showToast(formatErrorMessage("打开总目录失败", e), "error");
    }
  };

  const handleClearCompleted = async (deleteFiles: boolean) => {
    if (clearingCompleted) return;
    setClearingCompleted(true);
    try {
      const count = await apiClearCompletedDownloadTasks(deleteFiles);
      setClearModalOpen(false);
      await refresh();
      showToast(
        deleteFiles
          ? `已清除 ${count} 条已完成记录并删除本地文件`
          : `已清除 ${count} 条已完成记录（保留本地文件）`,
        "success"
      );
    } catch (e: any) {
      showToast(formatErrorMessage("清理已完成任务失败", e), "error");
    } finally {
      setClearingCompleted(false);
    }
  };

  const handleDelete = async (id: string) => {
    await apiDeleteDownloadTask(id, true);
    removeDownloadTaskLocal(id);
    void refreshDiskUsage();
    showToast("已删除下载任务", "success");
  };

  const handleOpenDir = async (id: string) => {
    try {
      await apiOpenDownloadTaskDir(id);
    } catch (e: any) {
      showToast(formatErrorMessage("打开目录失败", e), "error");
    }
  };

  const statusText: Record<string, string> = {
    queued: "排队中",
    downloading: "下载中",
    paused: "已暂停",
    muxing: "混流封装中",
    completed: "已完成（含 XML/ASS 弹幕）",
    failed: "下载失败",
  };

  return (
    <div className="h-full overflow-y-auto px-6 py-5">
      <div className="max-w-[1000px] mx-auto">
        <div className="flex items-start justify-between gap-3 flex-wrap mb-5">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-lg font-semibold flex items-center gap-2">
                <Download className="w-5 h-5 text-[var(--accent)]" />
                离线下载管理
              </h1>
              {diskUsage !== null && (
                <span
                  data-testid="downloads-disk-usage-badge"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border border-[var(--border-color)] bg-[var(--bg-card)] text-[11px] text-[var(--text-secondary)] tabular-nums"
                >
                  <HardDrive className="w-3 h-3 text-[var(--accent)]" />
                  总占用 {formatBytes(diskUsage.totalBytes)}
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              支持断点续传、独立 XML/ASS 弹幕落盘，以及已完成视频本地代理离线播放
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {completedTasks.length > 0 && (
              <button
                type="button"
                data-testid="btn-play-all-offline"
                onClick={handlePlayAllOffline}
                className="px-3.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-medium flex items-center gap-1.5 bp-btn-press transition-colors"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                离线连播 ({completedTasks.length})
              </button>
            )}
            <button
              type="button"
              data-testid="btn-pause-all-downloads"
              disabled={activeCount === 0}
              onClick={() => void handlePauseAll()}
              className="px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs flex items-center gap-1.5 hover:bg-[var(--bg-hover)] disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Pause className="w-3.5 h-3.5" />
              全部暂停
            </button>
            <button
              type="button"
              data-testid="btn-resume-all-downloads"
              disabled={pausedOrFailedCount === 0}
              onClick={() => void handleResumeAll()}
              className="px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs flex items-center gap-1.5 hover:bg-[var(--bg-hover)] disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Play className="w-3.5 h-3.5" />
              全部继续
            </button>
            {completedTasks.length > 0 && (
              <button
                type="button"
                data-testid="btn-clear-completed-downloads"
                onClick={() => setClearModalOpen(true)}
                className="px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs flex items-center gap-1.5 hover:border-red-500 hover:text-red-500 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                清理已完成
              </button>
            )}
            <button
              type="button"
              data-testid="btn-open-downloads-root"
              onClick={() => void handleOpenRootDir()}
              className="px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              打开总目录
            </button>
            <button
              type="button"
              onClick={() => void refresh()}
              className="px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              刷新队列
            </button>
          </div>
        </div>

        {/* 本机 FFmpeg 状态提示 */}
        {ffmpegStatus && (
          ffmpegStatus.available ? (
            <div className="mb-4 px-3.5 py-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                FFmpeg 已就绪{ffmpegStatus.version ? `（${ffmpegStatus.version}）` : ""}，离线下载支持高画质 DASH 音视频自动混流。
              </span>
            </div>
          ) : (
            <div className="mb-4 px-3.5 py-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2 leading-relaxed">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                未检测到本机 FFmpeg（<strong>不影响普通在线观影</strong>；离线下载将自动回退 MP4 单流）。如需高画质 DASH 自动混流，请安装 FFmpeg 并将其 <span className="font-mono">bin</span> 目录加入系统环境变量 <span className="font-mono">PATH</span> 后重启客户端。
              </span>
            </div>
          )
        )}

        {downloadTasks.length === 0 ? (
          <div className="border border-dashed border-[var(--border-color)] rounded-xl bg-[var(--bg-card)]/40">
            <EmptyState
              variant="downloads"
              title="暂无离线下载任务"
              description="可在视频播放页点击「离线下载」加入任务队列，支持断点续传与独立弹幕落盘。"
            />
          </div>
        ) : (
          <div className="space-y-3">
            {downloadTasks.map((task) => {
              const pct = Math.min(100, Math.max(0, Math.round(task.progress || 0)));
              return (
                <div
                  key={task.id}
                  className="p-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] flex flex-col sm:flex-row items-start sm:items-center gap-4"
                >
                  <BiliImage
                    src={task.coverUrl}
                    proxyInfo={proxyInfo}
                    fallbackType="cover"
                    alt={task.title}
                    className="w-32 aspect-video rounded-lg object-cover bg-black/10 shrink-0"
                  />
                  <div className="flex-1 min-w-0 w-full">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-medium truncate">{task.title}</h3>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {task.audioOnly && (
                          <span
                            data-testid="badge-audio-only"
                            className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                          >
                            <Headphones className="w-3 h-3" />
                            M4A 音频
                          </span>
                        )}
                        <span className="text-[11px] px-2 py-0.5 rounded bg-[var(--bg-hover)]">
                          {task.qualityLabel}
                        </span>
                      </div>
                    </div>
                    <div className="text-xs text-[var(--text-muted)] mt-0.5 truncate">
                      P{task.page} {task.partTitle} · {statusText[task.status] || task.status}
                    </div>

                    <div className="mt-2.5 h-2 rounded-full bg-[var(--bg-hover)] overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          task.status === "failed"
                            ? "bg-red-500"
                            : task.status === "completed"
                            ? "bg-emerald-500"
                            : "bg-[var(--accent)]"
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>

                    <div className="mt-1.5 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                      <span>
                        {formatBytes(task.downloadedBytes)} / {task.totalBytes ? formatBytes(task.totalBytes) : "--"} ({pct}%)
                      </span>
                      <span>
                        {task.status === "downloading" && task.speedBytesPerSec > 0
                          ? `${formatBytes(task.speedBytesPerSec)}/s`
                          : task.errorMessage || task.outputDir}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {task.status === "completed" && (
                      <button
                        type="button"
                        onClick={() =>
                          push({
                            page: "video",
                            bvid: task.bvid,
                            cid: task.cid,
                            localTaskId: task.id,
                            localAudioOnly: Boolean(task.audioOnly),
                            title: task.title,
                          })
                        }
                        className="px-3 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-medium flex items-center gap-1 bp-btn-press transition-colors"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        播放本地缓存
                      </button>
                    )}
                    {(task.status === "completed" || Boolean(task.outputDir)) && (
                      <button
                        type="button"
                        data-testid={`btn-open-download-dir-${task.id}`}
                        onClick={() => void handleOpenDir(task.id)}
                        className="p-2 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-hover)]"
                        title="打开所在目录"
                      >
                        <FolderOpen className="w-4 h-4" />
                      </button>
                    )}
                    {task.status === "downloading" && (
                      <button
                        type="button"
                        onClick={() => void handlePause(task.id)}
                        className="p-2 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-hover)]"
                        title="暂停"
                      >
                        <Pause className="w-4 h-4" />
                      </button>
                    )}
                    {(task.status === "paused" || task.status === "failed") && (
                      <button
                        type="button"
                        onClick={() => void handleResume(task.id)}
                        className="p-2 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-hover)]"
                        title="继续下载"
                      >
                        <Play className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleDelete(task.id)}
                      className="p-2 rounded-lg border border-[var(--border-color)] hover:bg-red-500/10 hover:text-red-500"
                      title="删除任务及文件"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {clearModalOpen && (
        <div
          data-testid="clear-completed-downloads-modal"
          className="fixed inset-0 z-[90] bg-black/55 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !clearingCompleted && setClearModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-2xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-500" />
                <span>清理已完成的离线任务（{completedTasks.length} 条）</span>
              </h3>
              <button
                type="button"
                disabled={clearingCompleted}
                onClick={() => setClearModalOpen(false)}
                className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[var(--text-secondary)] leading-relaxed">
              请选择清理方式：仅清除列表记录会保留本地视频、音频与弹幕文件；删除文件仅会移除离线根目录内受校验的任务目录，且不影响进行中或已暂停任务。
            </p>
            <div className="flex items-center justify-end gap-2 flex-wrap pt-1">
              <button
                type="button"
                disabled={clearingCompleted}
                onClick={() => setClearModalOpen(false)}
                className="px-3.5 py-1.5 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-hover)]"
              >
                取消
              </button>
              <button
                type="button"
                data-testid="btn-clear-completed-keep-files"
                disabled={clearingCompleted}
                onClick={() => void handleClearCompleted(false)}
                className="px-3.5 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] hover:border-[var(--accent)] hover:text-[var(--accent)] font-medium disabled:opacity-50"
              >
                仅清除记录（保留文件）
              </button>
              <button
                type="button"
                data-testid="btn-clear-completed-delete-files"
                disabled={clearingCompleted}
                onClick={() => void handleClearCompleted(true)}
                className="px-3.5 py-1.5 rounded-lg bg-red-500 hover:bg-red-600 text-white font-medium disabled:opacity-50"
              >
                {clearingCompleted ? "清理中..." : "清除记录并删除文件"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
