import React, { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Bug,
  Compass,
  Copy,
  Download,
  FolderHeart,
  GripVertical,
  Home,
  Lightbulb,
  MessageSquarePlus,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RotateCcw,
  Settings,
} from "lucide-react";
import { CustomShortcutIcon } from "./CustomShortcutIcon";
import { ProfileHoverMenu } from "./ProfileHoverMenu";
import { ToggleSwitch } from "./ui/ToggleSwitch";
import {
  apiGetDiagnosticReport,
  apiGetFfmpegStatus,
  apiOpenFeedbackUrl,
} from "../services/api";
import {
  buildDiagnosticExtraSecrets,
  buildFullDiagnosticText,
  buildGithubBugReportUrl,
  buildGithubFeatureRequestUrl,
} from "../utils/diagnostics";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import { useNavStore } from "../store/navStore";
import { isHomeSectionPage } from "../store/tabStore";
import type { LeftRailPageId } from "../types/bilibili";
import { resolveCustomShortcutRoute } from "../utils/customShortcuts";
import {
  ALL_LEFT_RAIL_PAGES,
  LEFT_RAIL_META,
  moveOrderItem,
  reorderByDrop,
} from "../utils/uiPreferences";

const NAV_ICON_MAP: Record<LeftRailPageId, React.FC<{ className?: string }>> = {
  home: Home,
  dynamic: Compass,
  mine: FolderHeart,
  downloads: Download,
};

export const LeftRail: React.FC = () => {
  const { current, push, openInNewTab, navigateHomeSection, lastHomeSection } = useNavStore();
  const {
    user,
    unreadCount,
    downloadTasks,
    webviewProxyReachable,
    webviewProxyProbeError,
    setLoginModalOpen,
    showToast,
  } = useAppStore();
  const { data: localData, updateUiPreferences } = useLocalStore();
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [dragItem, setDragItem] = useState<LeftRailPageId | null>(null);
  const layoutWrapRef = useRef<HTMLDivElement>(null);
  const feedbackWrapRef = useRef<HTMLDivElement>(null);

  const uiPrefs = localData.uiPreferences;
  const compact = uiPrefs.leftRailCompact;
  const activePage = current().page;
  const activeDownloading = downloadTasks.filter(
    (t) => t.status === "downloading" || t.status === "muxing"
  ).length;

  useEffect(() => {
    if (!layoutOpen && !feedbackOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (layoutOpen && layoutWrapRef.current && !layoutWrapRef.current.contains(e.target as Node)) {
        setLayoutOpen(false);
      }
      if (feedbackOpen && feedbackWrapRef.current && !feedbackWrapRef.current.contains(e.target as Node)) {
        setFeedbackOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setLayoutOpen(false);
        setFeedbackOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [layoutOpen, feedbackOpen]);

  const enabledShortcuts = (uiPrefs.customShortcuts || []).filter((s) => s.enabled);

  const handleTriggerShortcut = (
    shortcut: (typeof enabledShortcuts)[number],
    forceNewTab = false
  ) => {
    const target = resolveCustomShortcutRoute(shortcut, user.mid);
    if (!target) {
      if (shortcut.targetType === "route" && shortcut.targetValue === "my-space") {
        setLoginModalOpen(true);
        showToast("请先登录后再访问我的空间", "info");
      } else {
        showToast("该快捷方式目标无效，请在设置中检查", "error");
      }
      return;
    }
    if (forceNewTab || shortcut.openInNewTab) {
      openInNewTab(target, true);
    } else {
      push(target);
    }
  };

  const buildFeedbackContext = async () => {
    const appVer = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.5.1";
    const [report, ffmpeg] = await Promise.all([
      apiGetDiagnosticReport(),
      apiGetFfmpegStatus(),
    ]);
    const s = localData.settings;
    const appSnap = useAppStore.getState();
    return {
      report,
      ctx: {
        appVersion: appVer,
        ffmpeg: report?.ffmpeg ?? ffmpeg,
        webviewProxyReachable,
        webviewProxyProbeError,
        theme: s.theme,
        accentTheme: s.accentTheme,
        codecPreference: s.codecPreference,
        autoMiniOnTabLeave: s.autoMiniOnTabLeave,
        lastPlaybackSnapshot: appSnap.lastPlaybackSnapshot,
        frontendPlaybackErrors: appSnap.frontendPlaybackErrors,
        imageFallbackExhaustedCount: appSnap.imageFallbackExhaustedCount,
        imageProxyTimeoutCount: appSnap.imageProxyTimeoutCount,
        extraSecrets: buildDiagnosticExtraSecrets(s),
      },
    };
  };

  return (
    <aside
      data-testid="left-rail"
      data-compact={String(compact)}
      onContextMenu={(e) => {
        e.preventDefault();
        setLayoutOpen((v) => !v);
      }}
      className={`${
        compact ? "w-[52px]" : "w-[68px]"
      } shrink-0 bg-[var(--bg-rail)] border-r border-[var(--border-color)] flex flex-col items-center justify-between py-3 select-none z-30 transition-[width] duration-200`}
    >
      <div className="flex flex-col items-center w-full gap-2.5 flex-1 min-h-0">
        {/* 顶部用户头像（悬停展开个人卡片及关注/粉丝/动态多级菜单） */}
        <ProfileHoverMenu compact={compact} />

        <nav className="flex flex-col items-center w-full gap-1 px-1.5 mt-1 shrink-0">
          {uiPrefs.leftRailOrder.map((page) => {
            const Icon = NAV_ICON_MAP[page];
            const label = LEFT_RAIL_META[page].label;
            const isActive =
              page === "home" ? isHomeSectionPage(activePage) : activePage === page;
            const focusMode = Boolean(localData.settings.focusMode);
            const badgeCount = focusMode
              ? 0
              : page === "mine"
              ? unreadCount
              : page === "downloads"
              ? activeDownloading
              : 0;

            return (
              <button
                key={page}
                type="button"
                data-testid={`rail-${page}`}
                title={compact ? label : undefined}
                onClick={() => {
                  if (page === "home") {
                    navigateHomeSection(lastHomeSection);
                  } else {
                    push({ page });
                  }
                }}
                className={`relative w-full ${
                  compact ? "py-2.5" : "py-2"
                } rounded-xl flex flex-col items-center justify-center gap-1 transition-colors duration-200 bp-btn-press ${
                  isActive
                    ? "bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-[var(--accent)] transition-all duration-200 origin-center ${
                    isActive ? "opacity-100 scale-y-100" : "opacity-0 scale-y-0"
                  }`}
                />
                <Icon className="w-5 h-5" />
                {!compact && <span className="text-[11px] leading-none">{label}</span>}
                {badgeCount > 0 && (
                  <span
                    className={`absolute ${
                      compact ? "top-1 right-1" : "top-1 right-2"
                    } min-w-[16px] h-4 px-1 rounded-full bg-[var(--accent)] text-[var(--accent-foreground)] text-[10px] leading-4 text-center font-bold`}
                  >
                    {badgeCount > 99 ? "99+" : badgeCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* 自定义个性化快捷方式区 */}
        {enabledShortcuts.length > 0 && (
          <div className="w-full px-1.5 flex-1 min-h-0 flex flex-col">
            <div className="w-8 h-px bg-[var(--divider-color)] mx-auto my-1 shrink-0" />
            <div
              data-testid="left-rail-shortcuts"
              className="flex flex-col items-center gap-1 overflow-y-auto overflow-x-hidden pr-0.5 flex-1 min-h-0"
            >
              {enabledShortcuts.map((sc) => {
                const titleText = sc.hotkey ? `${sc.label}（${sc.hotkey}）` : sc.label;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    data-testid={`rail-shortcut-${sc.id}`}
                    title={titleText}
                    onClick={() => handleTriggerShortcut(sc, false)}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        handleTriggerShortcut(sc, true);
                      }
                    }}
                    className={`w-full ${
                      compact ? "py-2" : "py-1.5 px-0.5"
                    } rounded-xl flex flex-col items-center justify-center gap-0.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--accent)] transition-colors bp-btn-press shrink-0`}
                  >
                    <CustomShortcutIcon icon={sc.icon} className="w-4 h-4 shrink-0" />
                    {!compact && (
                      <span className="text-[10px] leading-tight truncate max-w-full px-0.5">
                        {sc.label}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* 底部：布局/紧凑切换 + 反馈 + 设置 */}
      <div className="w-full px-1.5 flex flex-col items-center gap-1.5 shrink-0 pt-2">
        <div ref={layoutWrapRef} className="relative w-full flex justify-center">
          <button
            type="button"
            data-testid="left-rail-customize-btn"
            onClick={() => setLayoutOpen((v) => !v)}
            title="侧边栏紧凑模式与顺序定制（也可右键侧边栏）"
            className={`w-full py-1.5 rounded-lg border flex items-center justify-center transition-colors bp-btn-press ${
              layoutOpen
                ? "border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-soft)]"
                : "border-transparent hover:border-[var(--border-color)] text-[var(--text-muted)]/75 hover:text-[var(--accent)] hover:bg-[var(--bg-hover)]"
            }`}
          >
            {compact ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>

          {layoutOpen && (
            <div
              data-testid="left-rail-customizer"
              className={`absolute ${
                compact ? "left-[46px]" : "left-[62px]"
              } bottom-0 w-60 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-2xl p-3 z-50 text-xs bp-popover-enter`}
            >
              <div className="flex items-center justify-between pb-2 mb-2 border-b border-[var(--divider-color)]">
                <span className="font-semibold text-[var(--text-primary)]">侧边栏布局定制</span>
                <button
                  type="button"
                  onClick={() =>
                    updateUiPreferences({
                      leftRailOrder: [...ALL_LEFT_RAIL_PAGES],
                      leftRailCompact: false,
                    })
                  }
                  className="text-[11px] text-[var(--text-muted)] hover:text-[var(--accent)] flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  默认
                </button>
              </div>

              <div className="flex items-center justify-between px-2 py-1.5 mb-2 rounded-lg bg-[var(--bg-card)] border border-[var(--border-color)]">
                <span>紧凑模式（仅显示图标）</span>
                <ToggleSwitch
                  size="sm"
                  testId="left-rail-compact-toggle"
                  ariaLabel="紧凑模式（仅显示图标）"
                  checked={compact}
                  onChange={(checked) => updateUiPreferences({ leftRailCompact: checked })}
                />
              </div>

              <div className="text-[11px] text-[var(--text-muted)] mb-1 px-0.5">导航上下排序</div>
              <div className="space-y-1">
                {uiPrefs.leftRailOrder.map((page, idx) => (
                  <div
                    key={page}
                    draggable
                    onDragStart={() => setDragItem(page)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragItem && dragItem !== page) {
                        updateUiPreferences({
                          leftRailOrder: reorderByDrop(uiPrefs.leftRailOrder, dragItem, page),
                        });
                      }
                      setDragItem(null);
                    }}
                    onDragEnd={() => setDragItem(null)}
                    className={`flex items-center justify-between px-2 py-1.5 rounded-lg border transition-colors ${
                      dragItem === page
                        ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                        : "border-[var(--border-color)] bg-[var(--bg-card)]/60"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <GripVertical className="w-3.5 h-3.5 text-[var(--text-muted)] cursor-grab" />
                      <span className="font-medium">{LEFT_RAIL_META[page].label}</span>
                    </div>
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() =>
                          updateUiPreferences({
                            leftRailOrder: moveOrderItem(uiPrefs.leftRailOrder, page, -1),
                          })
                        }
                        title="上移"
                        className="p-1 rounded hover:bg-[var(--bg-hover)] disabled:opacity-30"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === uiPrefs.leftRailOrder.length - 1}
                        onClick={() =>
                          updateUiPreferences({
                            leftRailOrder: moveOrderItem(uiPrefs.leftRailOrder, page, 1),
                          })
                        }
                        title="下移"
                        className="p-1 rounded hover:bg-[var(--bg-hover)] disabled:opacity-30"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <button
                type="button"
                data-testid="btn-rail-manage-shortcuts"
                onClick={() => {
                  setLayoutOpen(false);
                  push({ page: "settings", settingsSection: "shortcuts", title: "应用设置" });
                }}
                className="w-full mt-2.5 pt-2 border-t border-[var(--divider-color)] text-[11px] font-medium text-[var(--accent)] hover:opacity-85 flex items-center justify-center gap-1"
              >
                <Plus className="w-3 h-3" />
                管理个性化快捷方式
              </button>
            </div>
          )}
        </div>

        <div ref={feedbackWrapRef} className="relative w-full flex justify-center">
          <button
            type="button"
            data-testid="left-rail-feedback-btn"
            onClick={() => {
              setLayoutOpen(false);
              setFeedbackOpen((v) => !v);
            }}
            title="反馈 Bug 或提出功能建议"
            className={`w-full py-1.5 rounded-lg border flex items-center justify-center transition-colors bp-btn-press ${
              feedbackOpen
                ? "border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-soft)]"
                : "border-transparent hover:border-[var(--border-color)] text-[var(--text-muted)]/75 hover:text-[var(--accent)] hover:bg-[var(--bg-hover)]"
            }`}
          >
            <MessageSquarePlus className="w-4 h-4" />
          </button>

          {feedbackOpen && (
            <div
              data-testid="left-rail-feedback-popover"
              className={`absolute ${
                compact ? "left-[46px]" : "left-[62px]"
              } bottom-0 w-64 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-2xl p-2 z-50 text-xs space-y-1 bp-popover-enter`}
            >
              <div className="px-2 py-1 text-[11px] font-semibold text-[var(--text-muted)] border-b border-[var(--divider-color)] mb-1">
                反馈与排障
              </div>
              <button
                type="button"
                data-testid="btn-rail-report-bug"
                onClick={async () => {
                  setFeedbackOpen(false);
                  try {
                    const { report, ctx } = await buildFeedbackContext();
                    await apiOpenFeedbackUrl(buildGithubBugReportUrl(report, ctx));
                    showToast("已在浏览器打开 Bug 反馈页（已自动填充脱敏环境信息）", "success");
                  } catch (e: any) {
                    showToast(`打开反馈页失败：${String(e?.message || e)}`, "error");
                  }
                }}
                className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-[var(--bg-hover)] flex items-start gap-2 transition-colors"
              >
                <Bug className="w-3.5 h-3.5 text-[var(--accent)] shrink-0 mt-0.5" />
                <div>
                  <div className="font-medium text-[var(--text-primary)]">反馈 Bug（GitHub）</div>
                  <div className="text-[10px] text-[var(--text-muted)]">自动附带脱敏版本与错误摘要</div>
                </div>
              </button>
              <button
                type="button"
                data-testid="btn-rail-feature-request"
                onClick={async () => {
                  setFeedbackOpen(false);
                  try {
                    await apiOpenFeedbackUrl(buildGithubFeatureRequestUrl());
                  } catch (e: any) {
                    showToast(`打开建议页失败：${String(e?.message || e)}`, "error");
                  }
                }}
                className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-[var(--bg-hover)] flex items-start gap-2 transition-colors"
              >
                <Lightbulb className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                <div>
                  <div className="font-medium text-[var(--text-primary)]">提交功能建议（GitHub）</div>
                  <div className="text-[10px] text-[var(--text-muted)]">打开功能建议表单模板</div>
                </div>
              </button>
              <button
                type="button"
                data-testid="btn-rail-copy-diag"
                onClick={async () => {
                  setFeedbackOpen(false);
                  try {
                    const { report, ctx } = await buildFeedbackContext();
                    const text = buildFullDiagnosticText(report, ctx);
                    await navigator.clipboard.writeText(text);
                    showToast("已复制脱敏诊断报告，可粘贴至酷安或交流群", "success");
                  } catch {
                    showToast("复制失败，请前往「设置 → 关于与排障」导出", "error");
                  }
                }}
                className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-[var(--bg-hover)] flex items-start gap-2 transition-colors"
              >
                <Copy className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0 mt-0.5" />
                <div>
                  <div className="font-medium text-[var(--text-primary)]">复制脱敏诊断报告</div>
                  <div className="text-[10px] text-[var(--text-muted)]">无 GitHub 账号时贴到酷安/群聊</div>
                </div>
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          title={compact ? "设置" : undefined}
          onClick={() => push({ page: "settings" })}
          className={`relative w-full ${
            compact ? "py-2.5" : "py-2"
          } rounded-xl flex flex-col items-center justify-center gap-1 transition-colors duration-200 bp-btn-press ${
            activePage === "settings"
              ? "bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <span
            aria-hidden="true"
            className={`absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-[var(--accent)] transition-all duration-200 origin-center ${
              activePage === "settings" ? "opacity-100 scale-y-100" : "opacity-0 scale-y-0"
            }`}
          />
          <Settings className="w-5 h-5" />
          {!compact && <span className="text-[11px] leading-none">设置</span>}
        </button>
      </div>
    </aside>
  );
};
