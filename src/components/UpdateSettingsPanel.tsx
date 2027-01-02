import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import {
  apiCheckGithubUpdate,
  apiDownloadAndApplyUpdate,
  apiExitAppForUpdate,
  apiListenUpdateProgress,
  apiOpenReleaseUrl,
  type UpdateProgressEvent,
} from "../services/api";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import { APP_REPO_SLUG, GITHUB_RELEASES_URL } from "../config/appIdentity";
import { ToggleSwitch } from "./ui/ToggleSwitch";

const RELEASES_PAGE_URL = GITHUB_RELEASES_URL;

function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return "未知大小";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatPublishedDate(raw?: string): string {
  if (!raw) return "";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export const UpdateSettingsPanel: React.FC = () => {
  const { showToast, latestUpdateResult, setLatestUpdateResult } = useAppStore();
  const { data: localData, updateSettings } = useLocalStore();
  const autoCheckUpdate = localData.settings.autoCheckUpdate !== false;
  const currentVersion = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.5.0";
  const buildTime = typeof __BUILD_TIME__ !== "undefined" ? __BUILD_TIME__ : "";

  const [checking, setChecking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<string>("");
  const result = latestUpdateResult;
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [progress, setProgress] = useState<UpdateProgressEvent | null>(null);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void apiListenUpdateProgress((evt) => {
      if (!disposed) setProgress(evt);
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const handleCheckUpdate = async () => {
    if (checking || applying) return;
    setChecking(true);
    setErrorMsg(null);
    setProgress(null);
    try {
      const res = await apiCheckGithubUpdate();
      setLatestUpdateResult(res);
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, "0");
      setLastCheckedAt(`${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`);
      if (res.hasUpdate) {
        showToast(`发现新版本 v${res.latestVersion}，可一键热更新`, "success");
      } else {
        showToast(`当前已是最新版本 v${res.currentVersion}`, "info");
      }
    } catch (e: any) {
      const msg = String(e?.message || e || "检查更新失败");
      setErrorMsg(msg);
      showToast(`检查更新失败：${msg}`, "error");
    } finally {
      setChecking(false);
    }
  };

  const handleApplyUpdate = async () => {
    if (!result?.downloadUrl || !result?.assetName || applying) return;
    setApplying(true);
    setErrorMsg(null);
    setProgress({
      stage: "downloading",
      downloadedBytes: 0,
      totalBytes: result.assetSize || 0,
      percent: 0,
      message: "正在准备下载更新包...",
    });
    try {
      await apiDownloadAndApplyUpdate(result.downloadUrl, result.assetName);
      showToast("更新包校验完成，正在重启应用完成热更新...", "success");
      setTimeout(() => {
        void apiExitAppForUpdate();
      }, 600);
    } catch (e: any) {
      const msg = String(e?.message || e || "热更新失败");
      setErrorMsg(msg);
      setProgress(null);
      setApplying(false);
      showToast(`热更新失败：${msg}`, "error");
    }
  };

  const handleOpenRelease = async (url?: string) => {
    try {
      await apiOpenReleaseUrl(url || RELEASES_PAGE_URL);
    } catch (e: any) {
      showToast(`打开发布页失败：${String(e?.message || e)}`, "error");
    }
  };

  return (
    <div className="space-y-4">
      {/* 当前版本概览卡片 */}
      <section className="bp-surface-card p-5 rounded-xl space-y-4">
        <div className="flex items-start justify-between flex-wrap gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
              <Rocket className="w-6 h-6" strokeWidth={1.75} />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-base font-semibold text-[var(--text-primary)]">
                  BiliPure PC
                </h3>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold bg-[var(--accent-soft)] text-[var(--accent)]">
                  v{currentVersion}
                </span>
              </div>
              <div className="text-xs text-[var(--text-muted)] mt-1 flex items-center flex-wrap gap-x-3 gap-y-1">
                <span>发布渠道：GitHub Releases（{APP_REPO_SLUG}）</span>
                {buildTime && <span>构建时间：{buildTime}</span>}
                {lastCheckedAt && <span>上次检查：{lastCheckedAt}</span>}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              data-testid="btn-check-update"
              disabled={checking || applying}
              onClick={() => void handleCheckUpdate()}
              className="bp-btn-press px-4 py-2 rounded-lg text-xs font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] disabled:opacity-60 inline-flex items-center gap-1.5 transition-colors"
            >
              {checking ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>{checking ? "正在检查..." : "检查更新"}</span>
            </button>

            <button
              type="button"
              data-testid="btn-open-github-releases"
              onClick={() => void handleOpenRelease(result?.releaseUrl)}
              className="bp-btn-press px-3.5 py-2 rounded-lg text-xs border border-[var(--border-color)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>查看 GitHub 发布页</span>
            </button>
          </div>
        </div>

        <div className="pt-3 border-t border-[var(--divider-color)] flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-xs font-medium text-[var(--text-primary)]">
              每次启动时自动检查更新
            </div>
            <p className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-relaxed">
              仅在打开应用时轻量化检测新版本并提示，不会自动下载或强制重启
            </p>
          </div>
          <ToggleSwitch
            size="sm"
            testId="toggle-auto-check-update"
            ariaLabel="每次启动时自动检查更新"
            checked={autoCheckUpdate}
            onChange={(checked) => updateSettings({ autoCheckUpdate: checked })}
          />
        </div>

        <div className="pt-3 border-t border-[var(--divider-color)] flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          <span>
            隐私承诺：仅在你开启启动自检或主动点击「检查更新」时请求 GitHub Releases，绝不静默下载安装或遥测上报；下载链接严格锁定官方 Release 白名单并校验文件魔数。
          </span>
        </div>
      </section>

      {/* 错误提示卡片 */}
      {errorMsg && (
        <section
          data-testid="update-error-card"
          className="p-4 rounded-xl border border-red-500/30 bg-red-500/10 flex items-start justify-between gap-3 flex-wrap"
        >
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-red-500">检查或更新失败</div>
              <p className="text-xs text-[var(--text-secondary)] mt-1 break-words">{errorMsg}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleCheckUpdate()}
              className="px-3 py-1.5 rounded-lg text-xs border border-red-500/40 text-red-500 hover:bg-red-500/10"
            >
              重试
            </button>
            <button
              type="button"
              onClick={() => void handleOpenRelease(RELEASES_PAGE_URL)}
              className="px-3 py-1.5 rounded-lg text-xs border border-[var(--border-color)] hover:bg-[var(--bg-hover)]"
            >
              手动打开 Releases
            </button>
          </div>
        </section>
      )}

      {/* 检查结果卡片 */}
      {!result && !errorMsg && (
        <section className="bp-surface-card p-6 rounded-xl text-center space-y-2">
          <div className="w-10 h-10 rounded-full bg-[var(--bg-elevated)] text-[var(--text-muted)] flex items-center justify-center mx-auto">
            <Sparkles className="w-5 h-5" />
          </div>
          <div className="text-sm font-medium text-[var(--text-primary)]">
            点击上方「检查更新」查询 GitHub 最新版本
          </div>
          <p className="text-xs text-[var(--text-muted)] max-w-md mx-auto leading-relaxed">
            若检测到更高版本，可在此预览更新日志并一键下载热更新包，自动覆盖当前程序并重启（保留全部本地配置、收藏与登录状态）。
          </p>
        </section>
      )}

      {result && !result.hasUpdate && (
        <section
          data-testid="update-uptodate-card"
          className="bp-surface-card p-5 rounded-xl space-y-3"
        >
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-lg bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-4 h-4" />
              </span>
              <div>
                <div className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                  当前已是最新版本（v{result.currentVersion}）
                </div>
                <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  GitHub 最新发布：v{result.latestVersion}
                  {result.publishedAt ? ` · 发布于 ${formatPublishedDate(result.publishedAt)}` : ""}
                </div>
              </div>
            </div>
          </div>

          {result.releaseNotes.trim() && (
            <div className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)] p-3 max-h-60 overflow-y-auto">
              <div className="text-[11px] font-semibold text-[var(--text-muted)] mb-1.5">
                {result.releaseName} 更新说明
              </div>
              <pre className="text-xs text-[var(--text-secondary)] whitespace-pre-wrap font-sans leading-relaxed">
                {result.releaseNotes}
              </pre>
            </div>
          )}
        </section>
      )}

      {result && result.hasUpdate && (
        <section
          data-testid="update-available-card"
          className="p-5 rounded-xl border border-[var(--accent)] bg-[var(--bg-surface)] space-y-4 shadow-sm"
        >
          <div className="flex items-start justify-between flex-wrap gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--accent)] text-[var(--accent-foreground)]">
                  发现新版本
                </span>
                <span className="text-sm font-semibold text-[var(--text-primary)]">
                  {result.releaseName || `v${result.latestVersion}`}
                </span>
                <span className="text-xs font-mono text-[var(--text-muted)]">
                  v{result.currentVersion} → v{result.latestVersion}
                </span>
              </div>
              <div className="text-[11px] text-[var(--text-muted)] flex items-center flex-wrap gap-x-3 gap-y-1">
                {result.publishedAt && <span>发布时间：{formatPublishedDate(result.publishedAt)}</span>}
                {result.assetName && (
                  <span>
                    安装包：{result.assetName}（{formatBytes(result.assetSize)}）
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              {result.downloadUrl && result.assetName && (
                <button
                  type="button"
                  data-testid="btn-apply-update"
                  disabled={applying}
                  onClick={() => void handleApplyUpdate()}
                  className="bp-btn-press px-4 py-2 rounded-lg text-xs font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] disabled:opacity-60 inline-flex items-center gap-1.5 transition-colors"
                >
                  {applying ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{applying ? "正在热更新..." : "一键热更新并重启"}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleOpenRelease(result.releaseUrl)}
                className="bp-btn-press px-3.5 py-2 rounded-lg text-xs border border-[var(--border-color)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>浏览器下载</span>
              </button>
            </div>
          </div>

          {/* 下载与替换进度条 */}
          {progress && (
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                <span>{progress.message}</span>
                <span className="font-mono">
                  {progress.totalBytes > 0
                    ? `${Math.round(progress.percent)}% (${formatBytes(
                        progress.downloadedBytes
                      )} / ${formatBytes(progress.totalBytes)})`
                    : formatBytes(progress.downloadedBytes)}
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                <div
                  className="h-full bg-[var(--accent)] transition-all duration-200 rounded-full"
                  style={{ width: `${Math.max(4, Math.min(100, progress.percent || 10))}%` }}
                />
              </div>
            </div>
          )}

          {result.releaseNotes.trim() && (
            <div className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)] p-3.5 max-h-72 overflow-y-auto">
              <div className="text-[11px] font-semibold text-[var(--text-muted)] mb-1.5">
                更新内容
              </div>
              <pre className="text-xs text-[var(--text-secondary)] whitespace-pre-wrap font-sans leading-relaxed">
                {result.releaseNotes}
              </pre>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
