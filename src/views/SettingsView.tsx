import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Ban,
  BookOpen,
  Bug,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  Download,
  Eraser,
  Eye,
  EyeOff,
  Filter,
  FolderOpen,
  GripVertical,
  HardDrive,
  Home,
  Info,
  Languages,
  LayoutGrid,
  Lightbulb,
  Mic,
  Palette,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  SkipForward,
  Sparkles,
  Trash2,
  Upload,
  UserX,
  X,
} from "lucide-react";
import { CustomShortcutsSettings } from "../components/CustomShortcutsSettings";
import { UpdateSettingsPanel } from "../components/UpdateSettingsPanel";
import {
  CustomSelect,
  type CustomSelectGroup,
  type CustomSelectOption,
} from "../components/ui/CustomSelect";
import { ToggleSwitch } from "../components/ui/ToggleSwitch";
import {
  type SettingsGroupId,
  type SettingsSectionId,
  filterSettingsMenuGroups,
  findSettingsGroupBySection,
  findSettingsItemBySection,
  normalizeSettingsSectionId,
} from "../utils/settingsMenu";
import {
  exportContentFilterJson,
  importContentFilterJson,
  validateRulePattern,
} from "../core/contentFilter";
import {
  apiClearBackendCache,
  apiExportBackup,
  apiGetCacheStats,
  apiGetDiagnosticReport,
  apiGetFfmpegStatus,
  apiImportBackup,
  apiOpenAppDataDir,
  apiOpenFeedbackUrl,
  apiOpenLocalDir,
  apiTestTranslateApiConnection,
  type FfmpegStatus,
} from "../services/api";
import {
  buildFullDiagnosticText,
  buildGithubBugReportUrl,
  buildDiagnosticExtraSecrets,
  buildGithubFeatureRequestUrl,
  buildVersionEnvText,
} from "../utils/diagnostics";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import type {
  AiFeedMode,
  AiTargetClient,
  CacheStatsDto,
  HomeSectionPage,
  LeftRailPageId,
  MineTabId,
  PlayerToolbarId,
  WhisperLanguage,
} from "../types/bilibili";
import { getWhisperConfigStatus, normalizeWhisperLanguage } from "../utils/whisper";
import { ACCENT_THEME_LIST, normalizeAccentTheme } from "../utils/accentTheme";
import {
  AI_CLIENT_GROUPS,
  normalizeAiTargetClient,
  sanitizeCustomClientName,
} from "../utils/aiPresets";
import { type AutoMiniOnTabLeave, normalizeAutoMiniMode } from "../utils/miniPlayer";
import {
  GRID_DENSITY_OPTIONS,
  LEFT_RAIL_META,
  MINE_TAB_META,
  PLAYER_TOOLBAR_META,
  TOP_NAV_META,
  moveOrderItem,
  reorderByDrop,
} from "../utils/uiPreferences";

const THEME_OPTIONS: CustomSelectOption<"light" | "dark">[] = [
  { value: "light", label: "经典粉白浅色" },
  { value: "dark", label: "官方暗夜深色" },
];

const CLOSE_BEHAVIOR_OPTIONS: CustomSelectOption<"tray" | "exit">[] = [
  { value: "tray", label: "最小化到系统托盘" },
  { value: "exit", label: "直接退出程序" },
];

const CODEC_PREFERENCE_OPTIONS: CustomSelectOption<"avc" | "hevc" | "av1">[] = [
  { value: "avc", label: "AVC / H.264", badge: "兼容推荐" },
  { value: "hevc", label: "HEVC / H.265", desc: "高画质需系统硬解支持" },
  { value: "av1", label: "AV1", desc: "超省流高压缩效率" },
];

const AUDIO_QUALITY_OPTIONS: CustomSelectOption<"auto" | "high" | "normal">[] = [
  { value: "auto", label: "自动最优", badge: "推荐" },
  { value: "high", label: "最高音质（高码率优先）" },
  { value: "normal", label: "标准省流（≤192kbps）" },
];

const DEFAULT_QUALITY_OPTIONS: CustomSelectOption<string>[] = [
  { value: "120", label: "4K 超清" },
  { value: "116", label: "1080P60" },
  { value: "80", label: "1080P 高清" },
  { value: "64", label: "720P 高清" },
  { value: "32", label: "480P 清晰" },
];

const HOLD_SPEED_OPTIONS: CustomSelectOption<string>[] = [
  { value: "1.5", label: "1.5x" },
  { value: "2", label: "2.0x" },
  { value: "2.5", label: "2.5x" },
  { value: "3", label: "3.0x" },
];

const AUTO_MINI_OPTIONS: CustomSelectOption<AutoMiniOnTabLeave>[] = [
  {
    value: "playing",
    label: "仅播放中自动弹出",
    badge: "默认推荐",
    desc: "离开当前播放标签页且正在播放时自动浮出小窗",
  },
  {
    value: "always",
    label: "播放或暂停均弹出",
    desc: "只要切换离开该视频标签页即自动弹出小窗",
  },
  {
    value: "off",
    label: "关闭（仅滚动或手动小窗）",
    desc: "切标签页不自动触发，仅保留同页滚动与手动小窗",
  },
];

const AI_FEED_MODE_OPTIONS: CustomSelectOption<AiFeedMode>[] = [
  { value: "summary", label: "模式 A：硬核总结", desc: "完整字幕 + 高赞评论" },
  { value: "meme", label: "模式 B：快乐玩梗", desc: "当前帧截图 + 高能弹幕 + 神评" },
  { value: "segment", label: "模式 C：精读当前片段", desc: "±120s 局部字幕 + 当前帧截图" },
];

const WHISPER_LANGUAGE_OPTIONS: CustomSelectOption<WhisperLanguage>[] = [
  { value: "auto", label: "自动检测 (Auto)", badge: "推荐" },
  { value: "zh", label: "中文 (zh)" },
  { value: "en", label: "英语 (en)" },
  { value: "ja", label: "日语 (ja)" },
];

const AI_CLIENT_SELECT_GROUPS: CustomSelectGroup<AiTargetClient>[] = AI_CLIENT_GROUPS.map(
  (grp) => ({
    label: grp.group,
    options: grp.items.map((item) => ({
      value: item.id,
      label: item.label,
      desc: item.desc,
      badge: item.badge,
    })),
  })
);

const SPONSOR_CATEGORY_OPTIONS = [
  { id: "sponsor", label: "恰饭广告 (Sponsor)" },
  { id: "selfpromo", label: "自我推广 / 卖课引流" },
  { id: "interaction", label: "三连/关注提醒" },
  { id: "intro", label: "片头动画" },
  { id: "outro", label: "片尾鸣谢" },
];

export interface SettingsViewProps {
  initialSection?: string;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ initialSection }) => {
  const [activeSection, setActiveSection] = useState<SettingsSectionId>(() =>
    normalizeSettingsSectionId(initialSection)
  );
  const [menuQuery, setMenuQuery] = useState("");
  const [expandedGroups, setExpandedGroups] = useState<Record<SettingsGroupId, boolean>>({
    general: true,
    playback: true,
    ai: true,
    clean: true,
    system: true,
  });
  const contentScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!initialSection) return;
    const normalized = normalizeSettingsSectionId(initialSection);
    setActiveSection(normalized);
    const grp = findSettingsGroupBySection(normalized);
    setExpandedGroups((prev) => ({ ...prev, [grp.id]: true }));
  }, [initialSection]);

  const selectSection = (sectionId: SettingsSectionId) => {
    setActiveSection(sectionId);
    const grp = findSettingsGroupBySection(sectionId);
    setExpandedGroups((prev) => ({ ...prev, [grp.id]: true }));
    contentScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  };

  const toggleGroup = (groupId: SettingsGroupId) => {
    setExpandedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const filteredMenuGroups = useMemo(() => filterSettingsMenuGroups(menuQuery), [menuQuery]);
  const activeMenuGroup = findSettingsGroupBySection(activeSection);
  const activeMenuItem = findSettingsItemBySection(activeSection);
  const {
    data,
    updateSettings,
    updateUiPreferences,
    resetUiPreferences,
    addBlockedKeyword,
    removeBlockedKeyword,
    updateContentFilter,
    addContentTitleRule,
    removeContentTitleRule,
    replaceContentFilterAndBlockedUps,
    clearDislikedVideos,
    unblockUp,
    replaceAllData,
  } = useLocalStore();
  const {
    adBlockedTotal,
    webviewProxyReachable,
    webviewProxyProbeError,
    initApp,
    showToast,
  } = useAppStore();

  const [newKw, setNewKw] = useState("");
  const [kwError, setKwError] = useState<string | null>(null);
  const [newTitleRule, setNewTitleRule] = useState("");
  const [titleRuleError, setTitleRuleError] = useState<string | null>(null);
  const [cacheStats, setCacheStats] = useState<CacheStatsDto | null>(null);
  const [loadingCache, setLoadingCache] = useState(false);
  const [showBaseUrl, setShowBaseUrl] = useState(true);
  const [showApiKey, setShowApiKey] = useState(false);
  const [testingApi, setTestingApi] = useState(false);
  const [showWhisperBaseUrl, setShowWhisperBaseUrl] = useState(false);
  const [showWhisperApiKey, setShowWhisperApiKey] = useState(false);
  const [whisperExpanded, setWhisperExpanded] = useState(true);

  const refreshCacheStats = async () => {
    setLoadingCache(true);
    try {
      const stats = await apiGetCacheStats();
      setCacheStats(stats);
    } catch {
      // ignore
    } finally {
      setLoadingCache(false);
    }
  };

  const [ffmpegStatus, setFfmpegStatus] = useState<FfmpegStatus | null>(null);
  const [exportingDiag, setExportingDiag] = useState(false);

  useEffect(() => {
    void refreshCacheStats();
    void apiGetFfmpegStatus().then(setFfmpegStatus);
  }, []);
  const [dragTopNav, setDragTopNav] = useState<HomeSectionPage | null>(null);
  const [dragLeftRail, setDragLeftRail] = useState<LeftRailPageId | null>(null);
  const [dragMineTab, setDragMineTab] = useState<MineTabId | null>(null);
  const [dragPlayerTool, setDragPlayerTool] = useState<PlayerToolbarId | null>(null);
  const settings = data.settings;
  const uiPrefs = data.uiPreferences;
  const activeAccentTheme = normalizeAccentTheme(settings.accentTheme);
  const activeAutoMiniMode = normalizeAutoMiniMode(settings.autoMiniOnTabLeave);
  const normalizedTargetClient = normalizeAiTargetClient(settings.aiTargetClient);
  const rawCustomClientName = settings.aiCustomClientName ?? "";
  const sanitizedCustomClientName = sanitizeCustomClientName(rawCustomClientName);
  const trimmedInboxDir = (settings.aiInboxDir || "").trim();

  const inboxPathNotice = useMemo<{
    tone: "info" | "warn" | "ok";
    text: string;
  }>(() => {
    if (!trimmedInboxDir) {
      return {
        tone: "info",
        text: "未配置本地目录时「喂给 AI」按钮将被拦截，请填写本机可读写的目录路径。",
      };
    }
    if (trimmedInboxDir.startsWith("\\\\") || trimmedInboxDir.startsWith("//")) {
      return {
        tone: "warn",
        text: "检测到网络共享（UNC）路径，部分本地 AI 工具可能受权限或性能限制，建议优先使用本机磁盘目录。",
      };
    }
    const isWindowsAbs = /^[A-Za-z]:[\\/]/.test(trimmedInboxDir);
    const isPosixAbs = trimmedInboxDir.startsWith("/");
    const tail = isWindowsAbs ? trimmedInboxDir.slice(2) : trimmedInboxDir;
    if (/[*?"<>|:]/.test(tail)) {
      return {
        tone: "warn",
        text: '路径中包含非法字符（如 * ? " < > | :），请检查后修正。',
      };
    }
    if (!isWindowsAbs && !isPosixAbs) {
      return {
        tone: "warn",
        text: "请填写完整的本地绝对路径（如 Windows 盘符路径或 macOS/Linux 绝对路径）。",
      };
    }
    return {
      tone: "ok",
      text: "路径格式有效，导出时将在该目录下按 BV 号与时间戳自动创建独立上下文子目录。",
    };
  }, [trimmedInboxDir]);
  const visibleTopNavCount = uiPrefs.topNavOrder.filter(
    (id) => !uiPrefs.topNavHidden.includes(id)
  ).length;
  const visibleMineTabCount = uiPrefs.mineTabsOrder.filter(
    (id) => !uiPrefs.mineHiddenTabs.includes(id)
  ).length;

  const setSponsorCategoryBehavior = (
    id: string,
    mode: "auto" | "prompt" | "ignore"
  ) => {
    const baseCats = (settings.sponsorCategories || []).filter((x) => x !== id);
    const baseAuto = (settings.sponsorAutoSkipCategories || []).filter((x) => x !== id);
    if (mode === "auto") {
      updateSettings({
        sponsorCategories: [...baseCats, id],
        sponsorAutoSkipCategories: [...baseAuto, id],
      });
    } else if (mode === "prompt") {
      updateSettings({
        sponsorCategories: [...baseCats, id],
        sponsorAutoSkipCategories: baseAuto,
      });
    } else {
      updateSettings({
        sponsorCategories: baseCats,
        sponsorAutoSkipCategories: baseAuto,
      });
    }
  };

  const getSponsorCategoryBehavior = (id: string): "auto" | "prompt" | "ignore" => {
    const shown = (settings.sponsorCategories || []).includes(id);
    const auto = (settings.sponsorAutoSkipCategories || []).includes(id);
    if (shown && auto) return "auto";
    if (shown) return "prompt";
    return "ignore";
  };

  const handleExport = async () => {
    try {
      const json = await apiExportBackup(data);
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `bilipure-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast("本地数据导出成功", "success");
    } catch (e: any) {
      showToast(`导出失败：${String(e?.message || e)}`, "error");
    }
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const restored = await apiImportBackup(text);
      await replaceAllData(restored);
      showToast("配置与本地收藏已恢复", "success");
    } catch (err: any) {
      showToast(`导入失败：${String(err?.message || err)}`, "error");
    } finally {
      e.target.value = "";
    }
  };

  const handleExportFilterRules = () => {
    try {
      const json = exportContentFilterJson(data.contentFilter, data.blockedUps || []);
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `bilipure-filter-rules-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast("信息流过滤规则导出成功", "success");
    } catch (e: any) {
      showToast(`导出规则失败：${String(e?.message || e)}`, "error");
    }
  };

  const handleImportFilterRules = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = importContentFilterJson(text);
      replaceContentFilterAndBlockedUps(parsed.contentFilter, parsed.blockedUps, "merge");
      showToast(
        `已合并导入 ${parsed.contentFilter.titleRules.length} 条标题规则与 ${parsed.blockedUps.length} 个 UP 黑名单`,
        "success"
      );
    } catch (err: any) {
      showToast(`导入规则失败：${String(err?.message || err)}`, "error");
    } finally {
      e.target.value = "";
    }
  };

  return (
    <div className="h-full flex overflow-hidden">
      {/* 左侧多级菜单导航 */}
      <aside
        data-testid="settings-multilevel-nav"
        className="w-60 shrink-0 border-r border-[var(--border-color)] bg-[var(--bg-surface)] flex flex-col overflow-hidden"
      >
        <div className="px-4 pt-4 pb-3 border-b border-[var(--divider-color)] space-y-2.5 shrink-0">
          <div>
            <h1 className="text-sm font-semibold text-[var(--text-primary)]">设置与净化中心</h1>
            <p className="text-[11px] text-[var(--text-muted)] mt-0.5">零遥测 · 纯本地配置</p>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              data-testid="settings-menu-search"
              value={menuQuery}
              onChange={(e) => setMenuQuery(e.target.value)}
              placeholder="搜索设置项..."
              className="w-full h-8 pl-8 pr-7 rounded-lg text-xs border border-[var(--border-color)] bg-[var(--bg-window)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            />
            {menuQuery && (
              <button
                type="button"
                onClick={() => setMenuQuery("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <nav className="flex-1 min-h-0 overflow-y-auto px-2.5 py-2.5 space-y-1.5">
          {filteredMenuGroups.length === 0 ? (
            <div className="py-8 px-3 text-center text-xs text-[var(--text-muted)]">
              未找到匹配的设置项
            </div>
          ) : (
            filteredMenuGroups.map((group) => {
              const isExpanded = Boolean(menuQuery.trim()) || expandedGroups[group.id];
              const hasActiveChild = group.items.some((i) => i.id === activeSection);
              return (
                <div key={group.id} className="space-y-0.5">
                  <button
                    type="button"
                    data-testid={`settings-group-${group.id}`}
                    onClick={() => toggleGroup(group.id)}
                    className={`w-full px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-between transition-colors ${
                      hasActiveChild
                        ? "text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    } hover:bg-[var(--bg-hover)]/70`}
                  >
                    <span>{group.label}</span>
                    {isExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    )}
                  </button>

                  {isExpanded && (
                    <div className="pl-2 space-y-0.5">
                      {group.items.map((item) => {
                        const active = activeSection === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            data-testid={`settings-nav-${item.id}`}
                            onClick={() => selectSection(item.id)}
                            className={`relative w-full px-3 py-1.5 rounded-lg text-xs text-left transition-colors flex items-center ${
                              active
                                ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            {active && (
                              <span
                                aria-hidden="true"
                                className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-[var(--accent)]"
                              />
                            )}
                            <span className="truncate">{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </nav>

        <div className="px-3.5 py-2.5 border-t border-[var(--divider-color)] text-[11px] text-emerald-700 dark:text-emerald-300 bg-emerald-500/5 shrink-0 flex items-start gap-2">
          <ShieldCheck className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <div className="leading-snug">
            <div>已拦截广告 {adBlockedTotal} 条</div>
            <div className="text-[10px] text-[var(--text-muted)]">
              累计跳过恰饭 {settings.sponsorSkipCount} 次
            </div>
          </div>
        </div>
      </aside>

      {/* 右侧内容区 */}
      <div ref={contentScrollRef} className="flex-1 min-w-0 overflow-y-auto px-6 py-5">
        <div className="max-w-[860px] mx-auto space-y-4 pb-10">
          {/* 面包屑与子菜单说明 */}
          <div className="pb-3 border-b border-[var(--divider-color)] flex items-end justify-between gap-3 flex-wrap">
            <div>
              <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
                <span>{activeMenuGroup.label}</span>
                <ChevronRight className="w-3 h-3" />
                <span className="text-[var(--accent)] font-medium">{activeMenuItem.label}</span>
              </div>
              <h2 className="text-base font-semibold text-[var(--text-primary)] mt-1">
                {activeMenuItem.label}
              </h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">{activeMenuItem.desc}</p>
            </div>
          </div>

          {activeSection === "shortcuts" && <CustomShortcutsSettings />}
          {activeSection === "update" && <UpdateSettingsPanel />}

        {/* 界面与个性化布局总控台 */}
        {activeSection === "layout" && (
        <section
          data-testid="settings-ui-customization"
          className="bp-surface-card bp-card-enter p-4 rounded-xl space-y-5"
        >
          <div className="flex items-center justify-between flex-wrap gap-3 pb-3 border-b border-[var(--border-color)]">
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
                <LayoutGrid className="w-4 h-4" strokeWidth={1.75} />
              </span>
              <div>
                <h2 className="text-sm font-semibold">界面与个性化布局</h2>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  与各页面快捷个性化按钮实时双向同步，修改后自动保存至本地
                </p>
              </div>
            </div>
            <button
              type="button"
              data-testid="btn-reset-all-ui"
              onClick={() => {
                resetUiPreferences();
                updateSettings({ autoMiniOnTabLeave: "playing", accentTheme: "sakura-pink" });
                showToast("已恢复全部默认界面布局", "success");
              }}
              className="bp-btn-press px-3.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-medium flex items-center gap-1.5 shadow-sm transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              恢复全部默认布局
            </button>
          </div>

          {/* 1. 视频网格密度 */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors text-xs">
            <div>
              <div className="font-medium text-[var(--text-primary)]">视频列表网格密度</div>
              <div className="text-[11px] text-[var(--text-muted)]">
                统一控制首页、热门、个人中心、搜索与空间页的视频卡片列数
              </div>
            </div>
            <div className="inline-flex rounded-lg border border-[var(--border-color)] overflow-hidden shrink-0">
              {GRID_DENSITY_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`settings-density-${opt.id}`}
                  onClick={() => updateUiPreferences({ gridDensity: opt.id })}
                  className={`bp-btn-press px-3 py-1.5 text-xs transition-colors ${
                    uiPrefs.gridDensity === opt.id
                      ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-semibold"
                      : "bg-[var(--bg-window)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  {opt.shortLabel}
                </button>
              ))}
            </div>
          </div>

          {/* 2. 顶部频道栏 & 个人中心子栏 & 左侧边栏 */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
            {/* 顶部频道栏 */}
            <div className="p-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-window)] space-y-2">
              <div className="font-semibold text-[var(--text-primary)]">
                顶部频道栏与启动默认页
              </div>
              <div className="space-y-1.5">
                {uiPrefs.topNavOrder.map((chId, idx) => {
                  const isHidden = uiPrefs.topNavHidden.includes(chId);
                  const isDefault = uiPrefs.defaultHomeChannel === chId;
                  const isLastVisible = !isHidden && visibleTopNavCount <= 1;
                  return (
                    <div
                      key={chId}
                      draggable
                      onDragStart={() => setDragTopNav(chId)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (dragTopNav && dragTopNav !== chId) {
                          updateUiPreferences({
                            topNavOrder: reorderByDrop(uiPrefs.topNavOrder, dragTopNav, chId),
                          });
                        }
                        setDragTopNav(null);
                      }}
                      onDragEnd={() => setDragTopNav(null)}
                      className="flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)]"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <GripVertical className="w-3.5 h-3.5 text-[var(--text-muted)] cursor-grab shrink-0" />
                        <ToggleSwitch
                          size="sm"
                          checked={!isHidden}
                          disabled={isLastVisible}
                          ariaLabel={`显示${TOP_NAV_META[chId].label}`}
                          onChange={(show) => {
                            if (!show && isLastVisible) return;
                            const nextHidden = show
                              ? uiPrefs.topNavHidden.filter((x) => x !== chId)
                              : [...uiPrefs.topNavHidden, chId];
                            updateUiPreferences({ topNavHidden: nextHidden });
                          }}
                        />
                        <span className={isHidden ? "text-[var(--text-muted)] line-through" : "font-medium"}>
                          {TOP_NAV_META[chId].label}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            updateUiPreferences({
                              topNavHidden: uiPrefs.topNavHidden.filter((x) => x !== chId),
                              defaultHomeChannel: chId,
                            })
                          }
                          className={`px-1.5 py-0.5 rounded text-[10px] flex items-center gap-0.5 ${
                            isDefault
                              ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-semibold"
                              : "bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--accent)]"
                          }`}
                        >
                          <Home className="w-2.5 h-2.5" />
                          {isDefault ? "默认" : "设为默认"}
                        </button>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() =>
                            updateUiPreferences({
                              topNavOrder: moveOrderItem(uiPrefs.topNavOrder, chId, -1),
                            })
                          }
                          className="p-0.5 rounded hover:bg-[var(--bg-hover)] disabled:opacity-30"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === uiPrefs.topNavOrder.length - 1}
                          onClick={() =>
                            updateUiPreferences({
                              topNavOrder: moveOrderItem(uiPrefs.topNavOrder, chId, 1),
                            })
                          }
                          className="p-0.5 rounded hover:bg-[var(--bg-hover)] disabled:opacity-30"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 个人中心子栏 */}
            <div className="p-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-window)] space-y-2">
              <div className="font-semibold text-[var(--text-primary)]">
                个人中心子栏排序（首位默认打开）
              </div>
              <div className="space-y-1.5">
                {uiPrefs.mineTabsOrder.map((tabId, idx) => {
                  const isHidden = uiPrefs.mineHiddenTabs.includes(tabId);
                  const isLastVisible = !isHidden && visibleMineTabCount <= 1;
                  return (
                    <div
                      key={tabId}
                      draggable
                      onDragStart={() => setDragMineTab(tabId)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (dragMineTab && dragMineTab !== tabId) {
                          updateUiPreferences({
                            mineTabsOrder: reorderByDrop(uiPrefs.mineTabsOrder, dragMineTab, tabId),
                          });
                        }
                        setDragMineTab(null);
                      }}
                      onDragEnd={() => setDragMineTab(null)}
                      className="flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)]"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <GripVertical className="w-3.5 h-3.5 text-[var(--text-muted)] cursor-grab shrink-0" />
                        <ToggleSwitch
                          size="sm"
                          checked={!isHidden}
                          disabled={isLastVisible}
                          ariaLabel={`显示${MINE_TAB_META[tabId].label}`}
                          onChange={(show) => {
                            if (!show && isLastVisible) return;
                            const nextHidden = show
                              ? uiPrefs.mineHiddenTabs.filter((x) => x !== tabId)
                              : [...uiPrefs.mineHiddenTabs, tabId];
                            updateUiPreferences({ mineHiddenTabs: nextHidden });
                          }}
                        />
                        <span className={isHidden ? "text-[var(--text-muted)] line-through" : "font-medium"}>
                          {MINE_TAB_META[tabId].label}
                        </span>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() =>
                            updateUiPreferences({
                              mineTabsOrder: moveOrderItem(uiPrefs.mineTabsOrder, tabId, -1),
                            })
                          }
                          className="p-0.5 rounded hover:bg-[var(--bg-hover)] disabled:opacity-30"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === uiPrefs.mineTabsOrder.length - 1}
                          onClick={() =>
                            updateUiPreferences({
                              mineTabsOrder: moveOrderItem(uiPrefs.mineTabsOrder, tabId, 1),
                            })
                          }
                          className="p-0.5 rounded hover:bg-[var(--bg-hover)] disabled:opacity-30"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 左侧边栏 */}
            <div className="p-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-window)] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--text-primary)]">左侧边栏布局</span>
                <div className="flex items-center gap-1.5 text-[11px]">
                  <span className="text-[var(--text-secondary)]">紧凑模式</span>
                  <ToggleSwitch
                    size="sm"
                    checked={uiPrefs.leftRailCompact}
                    ariaLabel="左侧边栏紧凑模式"
                    onChange={(checked) => updateUiPreferences({ leftRailCompact: checked })}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                {uiPrefs.leftRailOrder.map((page, idx) => (
                  <div
                    key={page}
                    draggable
                    onDragStart={() => setDragLeftRail(page)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragLeftRail && dragLeftRail !== page) {
                        updateUiPreferences({
                          leftRailOrder: reorderByDrop(uiPrefs.leftRailOrder, dragLeftRail, page),
                        });
                      }
                      setDragLeftRail(null);
                    }}
                    onDragEnd={() => setDragLeftRail(null)}
                    className="flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)]"
                  >
                    <div className="flex items-center gap-1.5">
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
                        className="p-0.5 rounded hover:bg-[var(--bg-hover)] disabled:opacity-30"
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
                        className="p-0.5 rounded hover:bg-[var(--bg-hover)] disabled:opacity-30"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* 3. 播放器底栏工具按钮定制 */}
          <div className="p-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-window)] space-y-2.5 text-xs">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div>
                <div className="font-semibold text-[var(--text-primary)]">
                  播放器底栏工具排序与显隐
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  取消勾选的按钮将收纳进播放器「更多 ⋮」菜单；播放/暂停、音量、全屏保持常驻
                </div>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {uiPrefs.playerToolbarOrder.map((toolId, idx) => {
                const isHidden = uiPrefs.playerToolbarHidden.includes(toolId);
                return (
                  <div
                    key={toolId}
                    draggable
                    onDragStart={() => setDragPlayerTool(toolId)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragPlayerTool && dragPlayerTool !== toolId) {
                        updateUiPreferences({
                          playerToolbarOrder: reorderByDrop(
                            uiPrefs.playerToolbarOrder,
                            dragPlayerTool,
                            toolId
                          ),
                        });
                      }
                      setDragPlayerTool(null);
                    }}
                    onDragEnd={() => setDragPlayerTool(null)}
                    title={PLAYER_TOOLBAR_META[toolId].desc}
                    className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border transition-colors ${
                      dragPlayerTool === toolId
                        ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                        : "border-[var(--border-color)] bg-[var(--bg-card)]"
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <GripVertical className="w-3.5 h-3.5 text-[var(--text-muted)] cursor-grab shrink-0" />
                      <ToggleSwitch
                        size="sm"
                        checked={!isHidden}
                        ariaLabel={`显示${PLAYER_TOOLBAR_META[toolId].label}`}
                        onChange={(show) => {
                          const nextHidden = show
                            ? uiPrefs.playerToolbarHidden.filter((x) => x !== toolId)
                            : [...uiPrefs.playerToolbarHidden, toolId];
                          updateUiPreferences({ playerToolbarHidden: nextHidden });
                        }}
                      />
                      <span
                        className={`truncate ${
                          isHidden ? "text-[var(--text-muted)] line-through" : "font-medium"
                        }`}
                      >
                        {PLAYER_TOOLBAR_META[toolId].label}
                      </span>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() =>
                          updateUiPreferences({
                            playerToolbarOrder: moveOrderItem(uiPrefs.playerToolbarOrder, toolId, -1),
                          })
                        }
                        className="p-0.5 rounded hover:bg-[var(--bg-hover)] disabled:opacity-30"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === uiPrefs.playerToolbarOrder.length - 1}
                        onClick={() =>
                          updateUiPreferences({
                            playerToolbarOrder: moveOrderItem(uiPrefs.playerToolbarOrder, toolId, 1),
                          })
                        }
                        className="p-0.5 rounded hover:bg-[var(--bg-hover)] disabled:opacity-30"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
        )}

        {/* 外观与窗口 */}
        {activeSection === "appearance" && (
        <section className="bp-surface-card bp-card-enter p-4 rounded-xl space-y-4">
          <div className="flex items-center gap-2.5">
            <span className="w-7 h-7 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
              <Palette className="w-4 h-4" strokeWidth={1.75} />
            </span>
            <div>
              <h2 className="text-sm font-semibold">外观与窗口行为</h2>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                主题模式、强调色与系统托盘窗口策略
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors">
              <span className="text-[var(--text-primary)]">界面主题</span>
              <CustomSelect
                value={settings.theme}
                onChange={(v) => updateSettings({ theme: v })}
                options={THEME_OPTIONS}
                ariaLabel="界面主题"
                className="w-44"
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors">
              <span className="text-[var(--text-primary)]">点击右上角关闭按钮</span>
              <CustomSelect
                value={settings.closeBehavior}
                onChange={(v) => updateSettings({ closeBehavior: v })}
                options={CLOSE_BEHAVIOR_OPTIONS}
                ariaLabel="点击右上角关闭按钮"
                className="w-44"
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors">
              <span className="text-[var(--text-primary)]">启用全局媒体快捷键</span>
              <ToggleSwitch
                checked={settings.globalShortcutsEnabled}
                onChange={(checked) => updateSettings({ globalShortcutsEnabled: checked })}
                ariaLabel="启用全局媒体快捷键"
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors">
              <div>
                <div className="text-[var(--text-primary)]">切回窗口识别剪贴板 B 站链接</div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  检测到新 BV / av / ep / ss / b23.tv 链接时仅轻提示，绝不自动切页
                </div>
              </div>
              <ToggleSwitch
                data-testid="toggle-clipboard-link-detect"
                checked={settings.clipboardLinkDetect ?? true}
                onChange={(checked) => updateSettings({ clipboardLinkDetect: checked })}
                ariaLabel="切回窗口识别剪贴板 B 站链接"
              />
            </div>

            {import.meta.env.DEV && (
              <div className="flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors">
                <span className="text-[var(--text-primary)]">Mock 离线演示模式（排查 UI 用）</span>
                <ToggleSwitch
                  checked={settings.mockMode}
                  onChange={(checked) => {
                    updateSettings({ mockMode: checked });
                    void initApp(checked);
                  }}
                  ariaLabel="Mock 离线演示模式"
                />
              </div>
            )}

            {/* 主题强调色切换 */}
            <div className="sm:col-span-2 rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-[var(--text-primary)]">主题强调色</div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    实时切换全局高光、选中态与交互点缀色
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {ACCENT_THEME_LIST.map((t) => {
                  const active = activeAccentTheme === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      data-testid={`accent-theme-${t.id}`}
                      aria-pressed={active}
                      title={t.desc}
                      onClick={() => updateSettings({ accentTheme: t.id })}
                      className={`bp-btn-press flex items-center gap-2 px-2.5 py-2 rounded-xl border text-left transition-all ${
                        active
                          ? "border-[var(--accent)] bg-[var(--accent-soft)] ring-2 ring-[var(--accent)]/35 shadow-sm"
                          : "border-[var(--border-color)] bg-[var(--bg-window)] hover:bg-[var(--bg-hover)]/60"
                      }`}
                    >
                      <span
                        className="w-5 h-5 rounded-full flex items-center justify-center shrink-0 shadow-inner ring-1 ring-black/10 dark:ring-white/15"
                        style={{ backgroundColor: t.accent }}
                      >
                        {active && (
                          <Check
                            className="w-3 h-3"
                            style={{ color: t.foreground }}
                            strokeWidth={2.75}
                          />
                        )}
                      </span>
                      <div className="min-w-0 flex items-center gap-1">
                        <span
                          className={`text-xs leading-tight truncate ${
                            active
                              ? "text-[var(--accent)] font-semibold"
                              : "text-[var(--text-primary)] font-medium"
                          }`}
                        >
                          {t.label}
                        </span>
                        {t.isDefault && (
                          <span className="text-[9px] px-1 py-px rounded bg-[var(--bg-elevated)] text-[var(--text-muted)] shrink-0">
                            默认
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
        )}

        {/* 播放与解码引擎 */}
        {activeSection === "player" && (
        <section className="bp-surface-card bp-card-enter p-4 rounded-xl space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
                <Play className="w-4 h-4" strokeWidth={1.75} />
              </span>
              <div>
                <h2 className="text-sm font-semibold">播放与解码偏好</h2>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  视频编码、画质策略、倍速与小窗行为控制
                </p>
              </div>
            </div>
            <button
              type="button"
              data-testid="btn-reset-playback"
              onClick={() => {
                updateSettings({
                  codecPreference: "avc",
                  audioQualityPreference: "auto",
                  defaultQuality: 80,
                  holdSpeed: 2.0,
                  autoMiniOnTabLeave: "playing",
                  autoResume: true,
                  autoPlayNext: true,
                  skipIntroOutro: false,
                  hoverPreview: true,
                });
                showToast("已恢复播放与解码默认设置", "success");
              }}
              className="bp-btn-press px-2.5 py-1 rounded-lg border border-[var(--border-color)] text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              恢复默认
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors">
              <span className="text-[var(--text-primary)]">视频编码偏好（兼容性）</span>
              <CustomSelect
                value={settings.codecPreference}
                onChange={(v) => updateSettings({ codecPreference: v })}
                options={CODEC_PREFERENCE_OPTIONS}
                ariaLabel="视频编码偏好"
                className="w-44"
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors">
              <span className="text-[var(--text-primary)]">音质偏好</span>
              <CustomSelect
                value={settings.audioQualityPreference ?? "auto"}
                onChange={(v) => updateSettings({ audioQualityPreference: v })}
                options={AUDIO_QUALITY_OPTIONS}
                ariaLabel="音质偏好"
                className="w-44"
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors">
              <span className="text-[var(--text-primary)]">默认起播清晰度</span>
              <CustomSelect
                value={String(settings.defaultQuality || 80)}
                onChange={(v) => updateSettings({ defaultQuality: Number(v) })}
                options={DEFAULT_QUALITY_OPTIONS}
                ariaLabel="默认起播清晰度"
                className="w-44"
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors">
              <span className="text-[var(--text-primary)]">长按右方向键倍速</span>
              <CustomSelect
                value={String(Number(settings.holdSpeed || 2))}
                onChange={(v) => updateSettings({ holdSpeed: Number(v) })}
                options={HOLD_SPEED_OPTIONS}
                ariaLabel="长按右方向键倍速"
                className="w-44"
              />
            </div>

            <div className="sm:col-span-2 flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors">
              <div>
                <div className="font-medium text-[var(--text-primary)]">切标签页自动小窗</div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  控制切换至其他标签页时是否自动弹出悬浮小窗继续观看
                </div>
              </div>
              <CustomSelect
                value={activeAutoMiniMode}
                onChange={(v) => updateSettings({ autoMiniOnTabLeave: v })}
                options={AUTO_MINI_OPTIONS}
                ariaLabel="切标签页自动小窗"
                testId="select-auto-mini"
                className="w-56 shrink-0"
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors">
              <span className="text-[var(--text-primary)]">自动续播上次观看进度</span>
              <ToggleSwitch
                checked={settings.autoResume}
                onChange={(checked) => updateSettings({ autoResume: checked })}
                ariaLabel="自动续播上次观看进度"
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors">
              <span className="text-[var(--text-primary)]">自动连播下一集/推荐</span>
              <ToggleSwitch
                checked={settings.autoPlayNext}
                onChange={(checked) => updateSettings({ autoPlayNext: checked })}
                ariaLabel="自动连播下一集或推荐"
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors">
              <span className="text-[var(--text-primary)]">自动跳过片头/片尾章节</span>
              <ToggleSwitch
                checked={settings.skipIntroOutro}
                onChange={(checked) => updateSettings({ skipIntroOutro: checked })}
                ariaLabel="自动跳过片头片尾章节"
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors">
              <span className="text-[var(--text-primary)]">首页卡片悬停进度预览</span>
              <ToggleSwitch
                checked={settings.hoverPreview}
                onChange={(checked) => updateSettings({ hoverPreview: checked })}
                ariaLabel="首页卡片悬停进度预览"
              />
            </div>
          </div>
        </section>
        )}

        {/* 本地 AI 投喂设置 */}
        {activeSection === "ai-feed" && (
        <section className="bp-surface-card bp-card-enter p-4 rounded-xl space-y-4">
          <div className="flex items-center gap-2.5">
            <span className="w-7 h-7 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" strokeWidth={1.75} />
            </span>
            <div>
              <h2 className="text-sm font-semibold">本地 AI 投喂设置</h2>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                导出字幕/关键帧/元数据至本机目录供外部 AI 读取，默认留空，不主动外发网络请求
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-xs">
            <div className="sm:col-span-2 rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors space-y-2">
              <label htmlFor="ai-inbox-dir" className="block font-medium text-[var(--text-primary)]">
                共享落盘目录（自动创建视频上下文子目录）
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="ai-inbox-dir"
                  data-testid="input-ai-inbox-dir"
                  type="text"
                  value={settings.aiInboxDir}
                  onChange={(e) => updateSettings({ aiInboxDir: e.target.value })}
                  placeholder="例如：C:\Users\你\Documents\BiliPure-AI"
                  className="flex-1 px-3 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)] outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="button"
                  data-testid="btn-open-ai-inbox"
                  disabled={!trimmedInboxDir}
                  onClick={() => trimmedInboxDir && void apiOpenLocalDir(trimmedInboxDir)}
                  className="bp-btn-press px-2.5 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)] hover:bg-[var(--bg-hover)] text-xs inline-flex items-center gap-1 disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
                  title="打开共享落盘目录"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  打开目录
                </button>
                <button
                  type="button"
                  data-testid="btn-clear-ai-inbox"
                  disabled={!settings.aiInboxDir}
                  onClick={() => updateSettings({ aiInboxDir: "" })}
                  className="bp-btn-press px-2.5 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)] hover:bg-[var(--bg-hover)] text-xs inline-flex items-center gap-1 disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
                  title="清空目录路径"
                >
                  <Eraser className="w-3.5 h-3.5" />
                  清空
                </button>
              </div>
              <div
                data-testid="ai-inbox-path-notice"
                className={`flex items-start gap-1.5 text-[11px] leading-relaxed ${
                  inboxPathNotice.tone === "warn"
                    ? "text-amber-600 dark:text-amber-400"
                    : inboxPathNotice.tone === "ok"
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-[var(--text-muted)]"
                }`}
              >
                {inboxPathNotice.tone === "warn" ? (
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                ) : (
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                )}
                <span>{inboxPathNotice.text}</span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors">
              <span className="text-[var(--text-primary)]">默认目标客户端</span>
              <CustomSelect
                value={normalizedTargetClient}
                onChange={(v) => updateSettings({ aiTargetClient: v })}
                groups={AI_CLIENT_SELECT_GROUPS}
                ariaLabel="默认目标客户端"
                testId="select-ai-target-client"
                className="w-52"
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors">
              <span className="text-[var(--text-primary)]">默认投喂模式</span>
              <CustomSelect
                value={settings.aiDefaultMode}
                onChange={(v) => updateSettings({ aiDefaultMode: v })}
                options={AI_FEED_MODE_OPTIONS}
                ariaLabel="默认投喂模式"
                testId="select-ai-default-mode"
                className="w-52"
              />
            </div>

            {normalizedTargetClient === "custom" && (
              <div className="sm:col-span-2 rounded-xl border border-[var(--accent)]/30 bg-[var(--accent-soft)]/50 p-3 space-y-1.5 bp-card-enter">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <label
                      htmlFor="custom-ai-client-name"
                      className="font-medium text-[var(--text-primary)]"
                    >
                      自定义客户端名称
                    </label>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      将显示在播放页投喂按钮与开场提示词前缀中（最多 32 字，自动过滤路径非法字符）
                    </p>
                  </div>
                  <input
                    id="custom-ai-client-name"
                    data-testid="input-ai-custom-client-name"
                    type="text"
                    maxLength={32}
                    value={rawCustomClientName}
                    onChange={(e) => updateSettings({ aiCustomClientName: e.target.value })}
                    onBlur={(e) => {
                      const cleaned = sanitizeCustomClientName(e.target.value);
                      if (cleaned !== rawCustomClientName) {
                        updateSettings({ aiCustomClientName: cleaned });
                      }
                    }}
                    placeholder="例如：OpenCode / Goose / 本地脚本"
                    className="w-full sm:w-64 px-3 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)] outline-none focus:border-[var(--accent)]"
                  />
                </div>
                {rawCustomClientName && (
                  <div className="text-[11px] text-[var(--text-muted)] flex flex-wrap items-center justify-between gap-2">
                    <span>
                      实际生效名称：
                      <strong className="text-[var(--accent)] font-medium ml-1">
                        {sanitizedCustomClientName || "通用本地目录"}
                      </strong>
                    </span>
                    {sanitizedCustomClientName !== rawCustomClientName.trim() && (
                      <span className="text-amber-600 dark:text-amber-400">
                        含不支持字符（如 \ / : * ? &quot; &lt; &gt; |），失焦或导出时将自动清理
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
        )}

        {/* AI 接口配置（伴读 / 翻译 / 识广共用 · 纯本地保存） */}
        {activeSection === "ai-translate" && (
        <section className="bp-surface-card bp-card-enter p-4 rounded-xl space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
                <Languages className="w-4 h-4" strokeWidth={1.75} />
              </span>
              <div>
                <div className="flex items-center flex-wrap gap-2">
                  <h2 className="text-sm font-semibold">
                    AI 接口配置（伴读 / 翻译 / 识广共用 · 纯本地保存）
                  </h2>
                  {(() => {
                    const hasKey = Boolean((settings.subtitleTranslateApiKey || "").trim());
                    const isLocalHost = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(
                      (settings.subtitleTranslateBaseUrl || "").trim()
                    );
                    const configured = hasKey || isLocalHost;
                    return (
                      <span
                        data-testid="status-badge-ai-translate"
                        className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                          configured
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "bg-[var(--bg-hover)] text-[var(--text-muted)]"
                        }`}
                      >
                        {configured ? "已配置自定义服务" : "未配置 API Key（默认不出站）"}
                      </span>
                    );
                  })()}
                </div>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  字幕翻译、播放页右侧栏 AI 伴读、AI 智能识广共用同一套 Base URL、Model 与本机 DPAPI 加密 Key；未配置 Key（且非本机回环）绝不出站
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={testingApi}
              onClick={async () => {
                setTestingApi(true);
                try {
                  const msg = await apiTestTranslateApiConnection(
                    settings.subtitleTranslateBaseUrl,
                    settings.subtitleTranslateApiKey,
                    settings.subtitleTranslateModel,
                    settings.mockMode
                  );
                  showToast(msg, "success");
                } catch (e: any) {
                  showToast(String(e?.message || e), "error");
                } finally {
                  setTestingApi(false);
                }
              }}
              className="bp-btn-press px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs hover:bg-[var(--bg-hover)] disabled:opacity-50 shrink-0"
            >
              {testingApi ? "测试中..." : "测试连通性"}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="subtitle-translate-base-url">API Base URL</label>
              <div className="flex items-center gap-2">
                <input
                  id="subtitle-translate-base-url"
                  data-testid="input-subtitle-base-url"
                  type={showBaseUrl ? "text" : "password"}
                  value={settings.subtitleTranslateBaseUrl}
                  onChange={(e) => updateSettings({ subtitleTranslateBaseUrl: e.target.value })}
                  placeholder="https://api.deepseek.com/v1"
                  className="flex-1 px-3 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)] outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="button"
                  data-testid="btn-toggle-base-url-visibility"
                  onClick={() => setShowBaseUrl((v) => !v)}
                  className="bp-btn-press p-2 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-hover)]"
                  title={showBaseUrl ? "遮蔽 Base URL（方便截图分享）" : "显示 Base URL"}
                  aria-label={showBaseUrl ? "遮蔽 Base URL" : "显示 Base URL"}
                >
                  {showBaseUrl ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <label className="flex flex-col gap-1.5">
              <span>模型名称 (Model)</span>
              <input
                type="text"
                value={settings.subtitleTranslateModel}
                onChange={(e) => updateSettings({ subtitleTranslateModel: e.target.value })}
                placeholder="deepseek-chat"
                className="px-3 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)] outline-none focus:border-[var(--accent)]"
              />
            </label>

            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <label htmlFor="subtitle-translate-api-key">API Key（Windows DPAPI 当前用户加密存于本机应用数据目录）</label>
              <div className="flex items-center gap-2">
                <input
                  id="subtitle-translate-api-key"
                  type={showApiKey ? "text" : "password"}
                  value={settings.subtitleTranslateApiKey}
                  onChange={(e) => updateSettings({ subtitleTranslateApiKey: e.target.value })}
                  placeholder="sk-..."
                  className="flex-1 px-3 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)] outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="button"
                  onClick={() => setShowApiKey((v) => !v)}
                  className="bp-btn-press p-2 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-hover)]"
                  title={showApiKey ? "隐藏 Key" : "显示 Key"}
                  aria-label={showApiKey ? "隐藏 Key" : "显示 Key"}
                >
                  {showApiKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          </div>

          {/* Token 消耗与功能开关总览 */}
          <div className="pt-3 border-t border-[var(--border-color)] space-y-2.5 text-xs">
            <div className="text-[11px] font-semibold text-[var(--text-primary)]">
              Token 消耗与功能开关总览
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3 p-2.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)]">
                <div className="min-w-0">
                  <div className="font-medium text-[var(--text-primary)]">应用内 AI 伴读</div>
                  <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    仅手动点击生成总结或发送追问时调用；关闭后前后端双重拦截，零 Token 消耗
                  </div>
                </div>
                <ToggleSwitch
                  size="sm"
                  testId="toggle-ai-companion-enabled"
                  checked={settings.aiCompanionEnabled !== false}
                  ariaLabel="应用内 AI 伴读开关"
                  onChange={(checked) => updateSettings({ aiCompanionEnabled: checked })}
                />
              </div>

              <div className="flex items-center justify-between gap-3 p-2.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)]">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium text-[var(--text-primary)]">AI 智能识广</span>
                    <button
                      type="button"
                      onClick={() => selectSection("sponsor")}
                      className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] hover:opacity-85 transition-opacity"
                    >
                      去「恰饭片段跳过」微调
                    </button>
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    开启时会在打开视频且弹幕无坐标时自动兜底调用（可在「恰饭片段跳过」微调模型或模式）；关闭可彻底省 Token
                  </div>
                </div>
                <ToggleSwitch
                  size="sm"
                  testId="toggle-ai-sponsor-overview"
                  checked={settings.aiSponsorEnabled ?? true}
                  ariaLabel="启用 AI 智能识广"
                  onChange={(checked) => updateSettings({ aiSponsorEnabled: checked })}
                />
              </div>

              <div className="flex items-center justify-between gap-3 p-2.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)]">
                <div className="min-w-0">
                  <div className="font-medium text-[var(--text-primary)]">字幕翻译兜底</div>
                  <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    仅在手动点击生成缺失语种字幕时触发，按批翻译并本地缓存
                  </div>
                </div>
                <span className="shrink-0 px-2 py-0.5 rounded-full text-[10px] bg-[var(--bg-hover)] text-[var(--text-muted)]">
                  按需手动触发
                </span>
              </div>
            </div>
          </div>

          {/* 语音转写（Whisper 兼容 API · 无软字幕专属） */}
          <div className="pt-3 border-t border-[var(--border-color)] space-y-3 text-xs">
            {(() => {
              const whisperStatus = getWhisperConfigStatus(settings);
              const badgeClass = whisperStatus.configured
                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                : "bg-[var(--bg-hover)] text-[var(--text-muted)]";
              const badgeText =
                whisperStatus.mode === "dedicated"
                  ? "已配置独立转写服务"
                  : whisperStatus.mode === "shared"
                  ? "复用上方 AI 接口"
                  : whisperStatus.mode === "loopback"
                  ? "本地回环免 Key 就绪"
                  : "未配置 Key（默认不出站）";
              return (
                <>
                  <button
                    type="button"
                    data-testid="btn-toggle-whisper-section"
                    onClick={() => setWhisperExpanded((v) => !v)}
                    className="w-full flex items-center justify-between gap-2 text-left"
                  >
                    <div className="flex items-center flex-wrap gap-2 min-w-0">
                      <Mic className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" strokeWidth={1.75} />
                      <span className="text-[12px] font-semibold text-[var(--text-primary)]">
                        语音转写（Whisper 兼容 API · 无软字幕专属）
                      </span>
                      <span
                        data-testid="status-badge-whisper"
                        className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${badgeClass}`}
                      >
                        {badgeText}
                      </span>
                    </div>
                    {whisperExpanded ? (
                      <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                    )}
                  </button>

                  {whisperExpanded && (
                    <div className="p-3 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)] space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div className="flex flex-col gap-1.5">
                          <label htmlFor="whisper-base-url">Whisper Base URL</label>
                          <div className="flex items-center gap-2">
                            <input
                              id="whisper-base-url"
                              data-testid="input-whisper-base-url"
                              type={showWhisperBaseUrl ? "text" : "password"}
                              value={settings.whisperBaseUrl || ""}
                              onChange={(e) => updateSettings({ whisperBaseUrl: e.target.value })}
                              placeholder="留空则复用上方 AI 接口地址"
                              className="flex-1 px-3 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] outline-none focus:border-[var(--accent)]"
                            />
                            <button
                              type="button"
                              onClick={() => setShowWhisperBaseUrl((v) => !v)}
                              className="bp-btn-press p-2 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-hover)]"
                              title={showWhisperBaseUrl ? "遮蔽地址（方便截图分享）" : "显示地址"}
                              aria-label={showWhisperBaseUrl ? "遮蔽 Whisper Base URL" : "显示 Whisper Base URL"}
                            >
                              {showWhisperBaseUrl ? (
                                <EyeOff className="w-3.5 h-3.5" />
                              ) : (
                                <Eye className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </div>

                        <label className="flex flex-col gap-1.5">
                          <span>Whisper Model</span>
                          <input
                            data-testid="input-whisper-model"
                            type="text"
                            value={settings.whisperModel ?? "whisper-1"}
                            onChange={(e) => updateSettings({ whisperModel: e.target.value })}
                            placeholder="whisper-1（兼容 whisper-large-v3-turbo / FunAudioLLM/SenseVoiceSmall）"
                            className="px-3 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] outline-none focus:border-[var(--accent)]"
                          />
                        </label>

                        <div className="flex flex-col gap-1.5">
                          <label htmlFor="whisper-api-key">Whisper API Key（DPAPI 加密落盘）</label>
                          <div className="flex items-center gap-2">
                            <input
                              id="whisper-api-key"
                              data-testid="input-whisper-api-key"
                              type={showWhisperApiKey ? "text" : "password"}
                              value={settings.whisperApiKey || ""}
                              onChange={(e) => updateSettings({ whisperApiKey: e.target.value })}
                              placeholder="留空且地址为空时复用上方 AI Key"
                              className="flex-1 px-3 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] outline-none focus:border-[var(--accent)]"
                            />
                            <button
                              type="button"
                              onClick={() => setShowWhisperApiKey((v) => !v)}
                              className="bp-btn-press p-2 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-hover)]"
                              title={showWhisperApiKey ? "隐藏 Key" : "显示 Key"}
                              aria-label={showWhisperApiKey ? "隐藏 Whisper API Key" : "显示 Whisper API Key"}
                            >
                              {showWhisperApiKey ? (
                                <EyeOff className="w-3.5 h-3.5" />
                              ) : (
                                <Eye className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-col gap-1.5">
                          <span>识别语言</span>
                          <CustomSelect
                            value={normalizeWhisperLanguage(settings.whisperLanguage)}
                            options={WHISPER_LANGUAGE_OPTIONS}
                            onChange={(val) => updateSettings({ whisperLanguage: val })}
                            ariaLabel="Whisper 识别语言"
                          />
                        </div>
                      </div>

                      <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                        仅在播放页手动点击「AI 语音转写」时按需调用，绝不自动在后台烧额度。
                        {ffmpegStatus?.available
                          ? " 已检测到本机 FFmpeg，将自动压缩并分片支持超长视频（最高 180 分钟）。"
                          : " 未检测到本机 FFmpeg 时仅支持 ≤ 24 MB 音频直接转写（约 45 分钟以内）。"}
                      </p>
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </section>
        )}

        {/* SponsorBlock & 隐私过滤 */}
        {activeSection === "sponsor" && (
        <section className="bp-surface-card bp-card-enter p-4 rounded-xl space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
                <SkipForward className="w-4 h-4" strokeWidth={1.75} />
              </span>
              <div>
                <div className="flex items-center flex-wrap gap-2">
                  <h2 className="text-sm font-semibold">SponsorBlock 恰饭片段识别与自动跳过</h2>
                  {(() => {
                    const serverUrl = (settings.sponsorServerUrl || "").trim();
                    const hasCustomServer = Boolean(serverUrl && !serverUrl.includes("bsbsb.top"));
                    const localActive =
                      settings.sponsorBlockEnabled !== false ||
                      (settings.danmakuAirdropMode ?? "auto") !== "off" ||
                      (settings.atmosphereSponsorMode ?? "prompt") !== "off";
                    if (!localActive && !hasCustomServer) {
                      return (
                        <span
                          data-testid="status-badge-sponsor"
                          className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[var(--bg-hover)] text-[var(--text-muted)]"
                        >
                          已暂停识别
                        </span>
                      );
                    }
                    return (
                      <span
                        data-testid="status-badge-sponsor"
                        className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                          hasCustomServer
                            ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                            : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        }`}
                      >
                        {hasCustomServer
                          ? "本地规则 + 自定义外部服务端"
                          : "本地规则就绪 · 未配置外部服务端（默认不出站）"}
                      </span>
                    );
                  })()}
                </div>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  弹幕坐标聚类 + AI 智能识广 + 氛围与章节边界三层引擎
                </p>
              </div>
            </div>
            <div className="flex items-center gap-4 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-[var(--text-secondary)]">启用进度条标记</span>
                <ToggleSwitch
                  size="sm"
                  checked={settings.sponsorBlockEnabled}
                  ariaLabel="启用进度条标记"
                  onChange={(checked) => updateSettings({ sponsorBlockEnabled: checked })}
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[var(--text-secondary)]">自动跳过勾选片段</span>
                <ToggleSwitch
                  size="sm"
                  checked={settings.sponsorBlockAutoSkip}
                  ariaLabel="自动跳过勾选片段"
                  onChange={(checked) => updateSettings({ sponsorBlockAutoSkip: checked })}
                />
              </div>
            </div>
          </div>

          <div className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-[11px] text-amber-800 dark:text-amber-200 leading-relaxed">
            提示：原 BSB 官方服务端 <span className="font-mono">bsbsb.top</span> 已于 2026-12-04 宣布停服。客户端已自动跳过对失效默认域名的网络等待，改由「弹幕坐标聚类 + AI 智能识广 + 恰饭氛围与章节边界」三层本地/智能引擎接管；若你有自建或社区镜像地址，可填在下方 API 地址框中继续使用。
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            {SPONSOR_CATEGORY_OPTIONS.map((c) => {
              const mode = getSponsorCategoryBehavior(c.id);
              return (
                <div
                  key={c.id}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)]"
                >
                  <span className="font-medium">{c.label}</span>
                  <div className="inline-flex rounded-md border border-[var(--border-color)] overflow-hidden shrink-0">
                    {(
                      [
                        { key: "auto", label: "自动跳过" },
                        { key: "prompt", label: "仅提示" },
                        { key: "ignore", label: "忽略" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setSponsorCategoryBehavior(c.id, opt.key)}
                        className={`px-2 py-1 text-[11px] transition-colors ${
                          mode === opt.key
                            ? opt.key === "auto"
                              ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-semibold"
                              : opt.key === "prompt"
                              ? "bg-[#00AEEC] text-white font-semibold"
                              : "bg-[var(--bg-hover)] text-[var(--text-primary)] font-semibold"
                            : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-[var(--border-color)] rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors text-xs">
            <div>
              <div className="font-medium text-[var(--text-primary)]">本地弹幕空降识别（免服务器）</div>
              <div className="text-[11px] text-[var(--text-muted)]">
                基于全片弹幕中的空降坐标与恰饭提示自动识别推广片段，无需依赖外部 SponsorBlock 服务器
              </div>
            </div>
            <div className="inline-flex rounded-md border border-[var(--border-color)] overflow-hidden shrink-0">
              {(
                [
                  { key: "auto", label: "自动跳过（默认）" },
                  { key: "prompt", label: "弹窗提示" },
                  { key: "off", label: "关闭" },
                ] as const
              ).map((opt) => {
                const currentMode = settings.danmakuAirdropMode ?? "auto";
                return (
                  <button
                    key={opt.key}
                    type="button"
                    data-testid={`danmaku-airdrop-mode-${opt.key}`}
                    onClick={() => updateSettings({ danmakuAirdropMode: opt.key })}
                    className={`px-2.5 py-1.5 text-[11px] transition-colors ${
                      currentMode === opt.key
                        ? opt.key === "auto"
                          ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-semibold"
                          : opt.key === "prompt"
                          ? "bg-[#00AEEC] text-white font-semibold"
                          : "bg-[var(--bg-hover)] text-[var(--text-primary)] font-semibold"
                        : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-[var(--border-color)] rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors text-xs">
            <div>
              <div className="font-medium text-[var(--text-primary)]">恰饭氛围 + 章节边界识别（免服务器）</div>
              <div className="text-[11px] text-[var(--text-muted)]">
                当弹幕无空降坐标时，自动识别「警觉 / 广子 / 甲方 / 金主」等密集吐槽并尝试对齐 B 站官方章节边界
              </div>
            </div>
            <div className="inline-flex rounded-md border border-[var(--border-color)] overflow-hidden shrink-0">
              {(
                [
                  { key: "prompt", label: "仅提示（默认）" },
                  { key: "auto", label: "自动跳过" },
                  { key: "off", label: "关闭" },
                ] as const
              ).map((opt) => {
                const currentMode = settings.atmosphereSponsorMode ?? "prompt";
                return (
                  <button
                    key={opt.key}
                    type="button"
                    data-testid={`atmosphere-sponsor-mode-${opt.key}`}
                    onClick={() => updateSettings({ atmosphereSponsorMode: opt.key })}
                    className={`px-2.5 py-1.5 text-[11px] transition-colors ${
                      currentMode === opt.key
                        ? opt.key === "auto"
                          ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-semibold"
                          : opt.key === "prompt"
                          ? "bg-[#F59E0B] text-slate-950 font-semibold"
                          : "bg-[var(--bg-hover)] text-[var(--text-primary)] font-semibold"
                        : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2.5 pt-2 border-t border-[var(--border-color)] text-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors">
              <div>
                <div className="flex items-center flex-wrap gap-2">
                  <div className="font-medium text-[var(--text-primary)]">AI 智能识广（自动关闭思考模式）</div>
                  {(() => {
                    const hasKey = Boolean((settings.subtitleTranslateApiKey || "").trim());
                    return (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                          hasKey
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "bg-[var(--bg-hover)] text-[var(--text-muted)]"
                        }`}
                      >
                        {hasKey ? "复用自定义服务就绪" : "未配置 API Key（仅走本地规则）"}
                      </span>
                    );
                  })()}
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  直接复用「设置 → AI 接口配置」的接口地址与 API Key，仅在弹幕无坐标时兜底调用，并永久缓存在本地避免重复计费
                </div>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[var(--text-secondary)]">启用</span>
                  <ToggleSwitch
                    size="sm"
                    checked={settings.aiSponsorEnabled ?? true}
                    ariaLabel="启用 AI 智能识广"
                    onChange={(checked) => updateSettings({ aiSponsorEnabled: checked })}
                  />
                </div>
                <div className="inline-flex rounded-md border border-[var(--border-color)] overflow-hidden">
                  {(
                    [
                      { key: "auto", label: "自动跳过" },
                      { key: "prompt", label: "仅提示" },
                    ] as const
                  ).map((opt) => {
                    const currentAiMode = settings.aiSponsorMode ?? "auto";
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => updateSettings({ aiSponsorMode: opt.key })}
                        className={`px-2 py-1 text-[11px] transition-colors ${
                          currentAiMode === opt.key
                            ? "bg-[#A855F7] text-white font-semibold"
                            : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            <label className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors">
              <span className="text-[11px] text-[var(--text-muted)]">
                AI 识广模型名（独立可换；请求会自动携带 <span className="font-mono">enable_thinking: false</span>）
              </span>
              <input
                type="text"
                value={settings.aiSponsorModel ?? "deepseek-v4.1-flash-1214"}
                onChange={(e) => updateSettings({ aiSponsorModel: e.target.value })}
                placeholder="deepseek-v4.1-flash-1214"
                className="w-full sm:w-64 px-2.5 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)] text-xs font-mono outline-none focus:border-[var(--accent)]"
              />
            </label>
          </div>

          <label className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors text-xs">
            <div>
              <div className="font-medium text-[var(--text-primary)]">空降助手 API 服务地址（可选自建/镜像）</div>
              <div className="text-[11px] text-[var(--text-muted)]">
                默认地址 bsbsb.top 已停服并自动短路；如填入自定义兼容地址将自动恢复社区库查询
              </div>
            </div>
            <input
              type="url"
              value={settings.sponsorServerUrl ?? "https://bsbsb.top"}
              onChange={(e) => updateSettings({ sponsorServerUrl: e.target.value })}
              placeholder="https://bsbsb.top"
              className="w-full sm:w-64 px-2.5 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)] text-xs outline-none focus:border-[var(--accent)]"
            />
          </label>

          <div className="flex items-center justify-between gap-3 pt-2 border-t border-[var(--border-color)] rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors text-xs">
            <div>
              <div className="font-medium text-[var(--text-primary)]">双引擎互补模式</div>
              <div className="text-[11px] text-[var(--text-muted)]">
                即使 BSB 已命中部分片段，仍允许本地弹幕聚类补充未被覆盖的恰饭区间
              </div>
            </div>
            <ToggleSwitch
              checked={settings.danmakuComplementEnabled ?? true}
              ariaLabel="双引擎互补模式"
              onChange={(checked) => updateSettings({ danmakuComplementEnabled: checked })}
            />
          </div>

          <div className="flex items-center justify-between gap-3 pt-1 border-t border-[var(--border-color)] rounded-lg px-2.5 py-2 hover:bg-[var(--bg-hover)]/50 transition-colors text-xs">
            <div>
              <div className="font-medium text-[var(--text-primary)]">输出跳过调试日志（控制台）</div>
              <div className="text-[11px] text-[var(--text-muted)]">
                开启后在开发者控制台打印社区库状态、弹幕分片统计、正则命中样本、聚类得分与触发/拦截原因
              </div>
            </div>
            <ToggleSwitch
              checked={Boolean(settings.sponsorDebugLog)}
              ariaLabel="输出跳过调试日志"
              onChange={(checked) => updateSettings({ sponsorDebugLog: checked })}
            />
          </div>
        </section>
        )}

        {/* 关键词 / 正则屏蔽 */}
        {activeSection === "danmaku-block" && (
        <section className="bp-surface-card bp-card-enter p-4 rounded-xl space-y-3">
          <div className="flex items-center gap-2.5">
            <span className="w-7 h-7 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
              <Ban className="w-4 h-4" strokeWidth={1.75} />
            </span>
            <div>
              <h2 className="text-sm font-semibold">弹幕与评论关键词/正则屏蔽规则</h2>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                支持纯关键词或 /正则/i 表达式，实时过滤弹幕与评论区垃圾内容
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            <input
              value={newKw}
              onChange={(e) => {
                const v = e.target.value;
                setNewKw(v);
                if (!v.trim()) {
                  setKwError(null);
                } else {
                  const res = validateRulePattern(v);
                  setKwError(res.valid ? null : res.error || "规则无效");
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && newKw.trim()) {
                  const res = validateRulePattern(newKw);
                  if (!res.valid) {
                    setKwError(res.error || "规则无效");
                    return;
                  }
                  addBlockedKeyword(newKw.trim());
                  setNewKw("");
                  setKwError(null);
                }
              }}
              placeholder="输入屏蔽词或 /正则/i，例如：/领券|加微/i"
              className={`flex-1 px-3 py-1.5 rounded-lg border bg-[var(--bg-window)] text-xs outline-none focus:border-[var(--accent)] ${
                kwError ? "border-red-500" : "border-[var(--border-color)]"
              }`}
            />
            <button
              type="button"
              onClick={() => {
                if (!newKw.trim()) return;
                const res = validateRulePattern(newKw);
                if (!res.valid) {
                  setKwError(res.error || "规则无效");
                  showToast(res.error || "规则语法错误", "error");
                  return;
                }
                addBlockedKeyword(newKw.trim());
                setNewKw("");
                setKwError(null);
              }}
              className="bp-btn-press px-3.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs flex items-center gap-1 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              添加规则
            </button>
          </div>
          {kwError && <p className="text-[11px] text-red-500">{kwError}</p>}
          <div className="flex flex-wrap gap-2">
            {data.blockedKeywords.map((kw) => (
              <span
                key={kw}
                className="px-2.5 py-1 rounded-full bg-[var(--bg-hover)] border border-[var(--border-color)] text-xs flex items-center gap-1.5"
              >
                {kw}
                <button
                  type="button"
                  onClick={() => removeBlockedKeyword(kw)}
                  className="text-[var(--text-muted)] hover:text-red-500"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        </section>
        )}

        {/* 首页推荐屏蔽与举报管理 */}
        {activeSection === "home-block" && (
        <section
          data-testid="settings-feed-block-section"
          className="bp-surface-card bp-card-enter p-4 rounded-xl space-y-3"
        >
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
                <UserX className="w-4 h-4" strokeWidth={1.75} />
              </span>
              <div>
                <h2 className="text-sm font-semibold">首页推荐屏蔽与举报管理</h2>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  已标记“不感兴趣/已举报”视频 {data.dislikedBvids?.length || 0} 条 · 本地累计举报{" "}
                  {data.reportedVideos?.length || 0} 条
                </p>
              </div>
            </div>
            {(data.dislikedBvids?.length || 0) > 0 && (
              <button
                type="button"
                data-testid="btn-clear-disliked"
                onClick={() => {
                  clearDislikedVideos();
                  showToast("已恢复全部隐藏推荐视频", "success");
                }}
                className="bp-btn-press px-3 py-1 rounded-lg border border-[var(--border-color)] text-xs hover:bg-[var(--bg-hover)]"
              >
                清空已隐藏视频
              </button>
            )}
          </div>

          <div className="space-y-1.5 text-xs">
            <div className="text-[var(--text-secondary)] font-medium">
              已屏蔽 UP 主（{data.blockedUps?.length || 0}）
            </div>
            {(data.blockedUps?.length || 0) === 0 ? (
              <div className="text-[11px] text-[var(--text-muted)]">
                暂无屏蔽 UP 主，可在首页视频卡片右键菜单中屏蔽。
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {data.blockedUps.map((up) => (
                  <span
                    key={up.mid}
                    className="px-2.5 py-1 rounded-full bg-[var(--bg-hover)] border border-[var(--border-color)] text-xs flex items-center gap-1.5"
                  >
                    <span>{up.name}</span>
                    <button
                      type="button"
                      onClick={() => {
                        unblockUp(up.mid);
                        showToast(`已解除屏蔽「${up.name}」`, "info");
                      }}
                      title="解除屏蔽"
                      className="text-[var(--text-muted)] hover:text-[var(--accent)]"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </section>
        )}

        {/* 纯净信息流过滤与专注学习模式 */}
        {activeSection === "content-filter" && (
        <section
          data-testid="settings-content-filter-section"
          className="bp-surface-card bp-card-enter p-4 rounded-xl space-y-4"
        >
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
                <Filter className="w-4 h-4" strokeWidth={1.75} />
              </span>
              <div>
                <h2 className="text-sm font-semibold">纯净信息流过滤与专注学习模式</h2>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  统一作用于首页推荐、热门榜单、搜索结果与播放页右侧相关推荐
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportFilterRules}
                className="bp-btn-press px-2.5 py-1 rounded-lg border border-[var(--border-color)] text-[11px] hover:bg-[var(--bg-hover)] inline-flex items-center gap-1"
              >
                <Download className="w-3 h-3" /> 导出规则
              </button>
              <label className="bp-btn-press px-2.5 py-1 rounded-lg border border-[var(--border-color)] text-[11px] hover:bg-[var(--bg-hover)] inline-flex items-center gap-1 cursor-pointer">
                <Upload className="w-3 h-3" /> 导入规则
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={handleImportFilterRules}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <div className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-[11px] text-amber-800 dark:text-amber-200 leading-relaxed">
            提示：原 BSB 官方服务端 <span className="font-mono">bsbsb.top</span> 已于 2026-12-04 宣布停服。客户端已自动跳过对失效默认域名的网络等待，改由「弹幕坐标聚类 + AI 智能识广 + 恰饭氛围与章节边界」三层本地/智能引擎接管；若你有自建或社区镜像地址，可填在下方 API 地址框中继续使用。
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="flex items-center justify-between gap-3 p-2.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)] hover:bg-[var(--bg-hover)]/50 transition-colors">
              <span className="flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 text-emerald-500" />
                <span>专注学习模式 (Alt+F)</span>
              </span>
              <ToggleSwitch
                checked={Boolean(settings.focusMode)}
                ariaLabel="专注学习模式"
                onChange={(checked) => updateSettings({ focusMode: checked })}
              />
            </div>

            <div className="flex items-center justify-between gap-3 p-2.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)] hover:bg-[var(--bg-hover)]/50 transition-colors">
              <span>启用标题/时长信息流过滤</span>
              <ToggleSwitch
                checked={data.contentFilter?.enabled ?? true}
                ariaLabel="启用标题或时长信息流过滤"
                onChange={(checked) => updateContentFilter({ enabled: checked })}
              />
            </div>

            <div className="flex items-center justify-between gap-3 p-2.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)] hover:bg-[var(--bg-hover)]/50 transition-colors">
              <span>屏蔽短于指定秒数的短视频/切片</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    updateContentFilter({
                      minDurationSec: (data.contentFilter?.minDurationSec || 0) === 60 ? 0 : 60,
                    })
                  }
                  className={`px-2 py-0.5 rounded text-[10px] ${
                    (data.contentFilter?.minDurationSec || 0) === 60
                      ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-semibold"
                      : "bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                  }`}
                >
                  &lt;60s
                </button>
                <input
                  type="number"
                  min={0}
                  max={36000}
                  value={data.contentFilter?.minDurationSec || 0}
                  onChange={(e) =>
                    updateContentFilter({ minDurationSec: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-16 px-2 py-0.5 rounded border border-[var(--border-color)] bg-[var(--bg-card)] text-right tabular-nums"
                />
                <span className="text-[11px] text-[var(--text-muted)]">秒</span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 p-2.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)] hover:bg-[var(--bg-hover)]/50 transition-colors">
              <span>显示“本次已为你过滤 X 条”轻提示</span>
              <ToggleSwitch
                checked={data.contentFilter?.showFilteredNotice ?? true}
                ariaLabel="显示已过滤轻提示"
                onChange={(checked) => updateContentFilter({ showFilteredNotice: checked })}
              />
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <div className="font-medium text-[var(--text-secondary)]">
              视频标题关键词 / 正则黑名单（屏蔽引战、标题党、营销号）
            </div>
            <div className="flex gap-2">
              <input
                value={newTitleRule}
                onChange={(e) => {
                  const v = e.target.value;
                  setNewTitleRule(v);
                  if (!v.trim()) {
                    setTitleRuleError(null);
                  } else {
                    const res = validateRulePattern(v);
                    setTitleRuleError(res.valid ? null : res.error || "规则无效");
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newTitleRule.trim()) {
                    const res = validateRulePattern(newTitleRule);
                    if (!res.valid) {
                      setTitleRuleError(res.error || "规则无效");
                      return;
                    }
                    addContentTitleRule(newTitleRule.trim());
                    setNewTitleRule("");
                    setTitleRuleError(null);
                  }
                }}
                placeholder="例如：震惊 或 /(必看|速看|全网首发)/i"
                className={`flex-1 px-3 py-1.5 rounded-lg border bg-[var(--bg-window)] text-xs outline-none focus:border-[var(--accent)] ${
                  titleRuleError ? "border-red-500" : "border-[var(--border-color)]"
                }`}
              />
              <button
                type="button"
                onClick={() => {
                  if (!newTitleRule.trim()) return;
                  const res = validateRulePattern(newTitleRule);
                  if (!res.valid) {
                    setTitleRuleError(res.error || "规则无效");
                    showToast(res.error || "规则语法错误", "error");
                    return;
                  }
                  addContentTitleRule(newTitleRule.trim());
                  setNewTitleRule("");
                  setTitleRuleError(null);
                }}
                className="bp-btn-press px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                添加标题规则
              </button>
            </div>
            {titleRuleError && <p className="text-[11px] text-red-500">{titleRuleError}</p>}
            {(data.contentFilter?.titleRules?.length || 0) > 0 && (
              <div className="flex flex-wrap gap-2">
                {data.contentFilter.titleRules.map((rule) => (
                  <span
                    key={rule}
                    className="px-2.5 py-1 rounded-full bg-[var(--bg-hover)] border border-[var(--border-color)] text-xs flex items-center gap-1.5"
                  >
                    <span>{rule}</span>
                    <button
                      type="button"
                      onClick={() => removeContentTitleRule(rule)}
                      className="text-[var(--text-muted)] hover:text-red-500"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </section>
        )}

        {/* Rust 后端缓存与防风控状态 */}
        {activeSection === "cache-backup" && (
        <>
        <section
          data-testid="settings-cache-section"
          className="bp-surface-card bp-card-enter p-4 rounded-xl space-y-3"
        >
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
                <Database className="w-4 h-4" strokeWidth={1.75} />
              </span>
              <div>
                <h2 className="text-sm font-semibold">后端缓存与防风控状态</h2>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  分层 TTL/LRU 内存缓存 + BSB 轻量磁盘缓存 + 并发去重合并 + 412/429 指数退避熔断
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void refreshCacheStats()}
                disabled={loadingCache}
                className="bp-btn-press px-3 py-1 rounded-lg border border-[var(--border-color)] text-xs hover:bg-[var(--bg-hover)] inline-flex items-center gap-1"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingCache ? "animate-spin" : ""}`} />
                刷新
              </button>
              <button
                type="button"
                data-testid="btn-clear-backend-cache"
                onClick={async () => {
                  try {
                    const cleared = await apiClearBackendCache();
                    setCacheStats(cleared);
                    showToast("已清理后端内存、AI 伴读/识广/语音转写、字幕翻译及 BSB 磁盘缓存", "success");
                  } catch (e: any) {
                    showToast(`清理失败：${String(e?.message || e)}`, "error");
                  }
                }}
                className="bp-btn-press px-3 py-1 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs inline-flex items-center gap-1 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                一键清理缓存
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div className="p-2.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)]">
              <div className="text-[11px] text-[var(--text-muted)]">视频元信息</div>
              <div className="text-sm font-semibold tabular-nums mt-0.5">
                {cacheStats?.videoDetailEntries ?? 0} 条
              </div>
            </div>
            <div className="p-2.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)]">
              <div className="text-[11px] text-[var(--text-muted)]">弹幕分片缓存</div>
              <div className="text-sm font-semibold tabular-nums mt-0.5">
                {cacheStats?.danmakuSegEntries ?? 0} 片
              </div>
            </div>
            <div className="p-2.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)]">
              <div className="text-[11px] text-[var(--text-muted)]">BSB 缓存 / 磁盘</div>
              <div className="text-sm font-semibold tabular-nums mt-0.5">
                {cacheStats?.bsbEntries ?? 0} 条 · {((cacheStats?.bsbDiskBytes ?? 0) / 1024).toFixed(1)} KB
              </div>
            </div>
            <div className="p-2.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)]">
              <div className="text-[11px] text-[var(--text-muted)]">命中率 / 风控状态</div>
              <div
                className={`text-sm font-semibold tabular-nums mt-0.5 ${
                  cacheStats?.rateLimited ? "text-amber-500" : "text-emerald-600 dark:text-emerald-400"
                }`}
              >
                {cacheStats?.hitRate ?? 0}% · {cacheStats?.rateLimited ? "冷却中" : "正常"}
              </div>
            </div>
          </div>
        </section>

        {/* 数据备份 */}
        <section className="bp-surface-card bp-card-enter p-4 rounded-xl flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-7 h-7 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
              <HardDrive className="w-4 h-4" strokeWidth={1.75} />
            </span>
            <div>
              <h2 className="text-sm font-semibold">纯本地配置与收藏夹备份</h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                可随时导出或导入 JSON 备份（包含本地收藏、时间轴笔记书签、观看进度、弹幕与屏蔽配置；出于安全考虑，备份文件不包含 API Key）
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <button
              type="button"
              data-testid="btn-open-app-data-dir"
              onClick={async () => {
                try {
                  await apiOpenAppDataDir();
                } catch (e: any) {
                  showToast(`打开数据目录失败：${String(e?.message || e)}`, "error");
                }
              }}
              className="bp-btn-press px-3.5 py-1.5 rounded-lg border border-[var(--border-color)] text-xs flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              打开数据目录
            </button>
            <button
              type="button"
              onClick={() => void handleExport()}
              className="bp-btn-press px-3.5 py-1.5 rounded-lg border border-[var(--border-color)] text-xs flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
            >
              <Download className="w-3.5 h-3.5" />
              导出 JSON
            </button>
            <label className="bp-btn-press px-3.5 py-1.5 rounded-lg bg-[#00AEEC] text-white text-xs flex items-center gap-1.5 cursor-pointer hover:opacity-90">
              <Upload className="w-3.5 h-3.5" />
              导入恢复
              <input type="file" accept=".json,application/json" onChange={handleImport} className="hidden" />
            </label>
          </div>
        </section>
        </>
        )}

        {/* 关于与排障 */}
        {activeSection === "about" && (
        <section
          data-testid="settings-about-diagnostics"
          className="bp-surface-card bp-card-enter p-4 rounded-xl space-y-3"
        >
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
                <Info className="w-4 h-4" strokeWidth={1.75} />
              </span>
              <div>
                <h2 className="text-sm font-semibold">关于与排障</h2>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  纯本地环境检测与脱敏诊断导出 · 绝不静默下载或强制安装
                </p>
              </div>
            </div>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-mono bg-[var(--accent-soft)] text-[var(--accent)]">
              v{typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.5.1"}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="p-2.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)] flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">本机 FFmpeg</span>
              {ffmpegStatus?.available ? (
                <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium truncate">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  已就绪{ffmpegStatus.version ? ` (${ffmpegStatus.version.split("-")[0]})` : ""}
                </span>
              ) : (
                <span className="text-amber-600 dark:text-amber-400 font-medium">未检测到</span>
              )}
            </div>
            <div className="p-2.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)] flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">本地凭据保护</span>
              <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                DPAPI 加密
              </span>
            </div>
            <div className="p-2.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)] flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">启动检查更新</span>
              <span className="text-[var(--text-secondary)] font-medium">
                {settings.autoCheckUpdate !== false ? "已开启（仅提示）" : "已关闭"}
              </span>
            </div>
          </div>

          <div className="p-3 rounded-lg border border-[var(--border-color)] bg-[var(--bg-window)] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-medium text-[var(--text-primary)]">
                兼容渲染模式（关闭 GPU 硬件加速）
              </div>
              <div className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-relaxed">
                若遇首页封面发灰、只显示顶部几像素或视频黑屏/花屏（常见于新版 WebView2 与显卡驱动或悬浮工具冲突），请开启后重启应用。
              </div>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0">
              <input
                type="checkbox"
                data-testid="toggle-disable-hardware-accel"
                checked={Boolean(settings.disableHardwareAcceleration)}
                onChange={(e) => {
                  const next = e.target.checked;
                  updateSettings({ disableHardwareAcceleration: next });
                  showToast(
                    next
                      ? "已开启兼容渲染模式，请完全退出并重新打开 BiliPure 生效"
                      : "已关闭兼容渲染模式，重启应用后恢复 GPU 硬件加速",
                    "info"
                  );
                }}
                className="sr-only peer"
              />
              <div className="w-9 h-5 bg-[var(--border-color)] peer-focus:outline-none rounded-full peer peer-checked:bg-[var(--accent)] transition-colors after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform peer-checked:after:translate-x-4" />
            </label>
          </div>

          <div className="flex items-center flex-wrap gap-2.5 pt-1">
            <button
              type="button"
              data-testid="btn-report-bug-github"
              onClick={async () => {
                try {
                  const appVer = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.5.1";
                  const report = await apiGetDiagnosticReport();
                  const appSnap = useAppStore.getState();
                  const url = buildGithubBugReportUrl(report, {
                    appVersion: appVer,
                    ffmpeg: report?.ffmpeg ?? ffmpegStatus,
                    webviewProxyReachable,
                    webviewProxyProbeError,
                    theme: settings.theme,
                    accentTheme: activeAccentTheme,
                    codecPreference: settings.codecPreference,
                    autoMiniOnTabLeave: activeAutoMiniMode,
                    lastPlaybackSnapshot: appSnap.lastPlaybackSnapshot,
                    frontendPlaybackErrors: appSnap.frontendPlaybackErrors,
                    imageFallbackExhaustedCount: appSnap.imageFallbackExhaustedCount,
                    imageProxyTimeoutCount: appSnap.imageProxyTimeoutCount,
                    extraSecrets: buildDiagnosticExtraSecrets(settings),
                  });
                  await apiOpenFeedbackUrl(url);
                  showToast("已在浏览器打开 Bug 反馈页（已自动填充脱敏环境信息）", "success");
                } catch (e: any) {
                  showToast(`打开反馈页失败：${String(e?.message || e)}`, "error");
                }
              }}
              className="bp-btn-press px-3.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
            >
              <Bug className="w-3.5 h-3.5" />
              反馈 Bug（自动带诊断）
            </button>
            <button
              type="button"
              data-testid="btn-feature-request-github"
              onClick={async () => {
                try {
                  await apiOpenFeedbackUrl(buildGithubFeatureRequestUrl());
                } catch (e: any) {
                  showToast(`打开建议页失败：${String(e?.message || e)}`, "error");
                }
              }}
              className="bp-btn-press px-3.5 py-1.5 rounded-lg border border-[var(--border-color)] text-xs inline-flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
            >
              <Lightbulb className="w-3.5 h-3.5 text-amber-500" />
              功能建议
            </button>
            <button
              type="button"
              data-testid="btn-export-diagnostics"
              disabled={exportingDiag}
              onClick={async () => {
                setExportingDiag(true);
                try {
                  const appVer = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.5.1";
                  const report = await apiGetDiagnosticReport();
                  const appSnap = useAppStore.getState();
                  const text = buildFullDiagnosticText(report, {
                    appVersion: appVer,
                    ffmpeg: report?.ffmpeg ?? ffmpegStatus,
                    webviewProxyReachable,
                    webviewProxyProbeError,
                    theme: settings.theme,
                    accentTheme: activeAccentTheme,
                    codecPreference: settings.codecPreference,
                    autoMiniOnTabLeave: activeAutoMiniMode,
                    lastPlaybackSnapshot: appSnap.lastPlaybackSnapshot,
                    frontendPlaybackErrors: appSnap.frontendPlaybackErrors,
                    imageFallbackExhaustedCount: appSnap.imageFallbackExhaustedCount,
                    imageProxyTimeoutCount: appSnap.imageProxyTimeoutCount,
                    extraSecrets: buildDiagnosticExtraSecrets(settings),
                  });
                  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = `bilipure-diagnostic-v${appVer}.txt`;
                  document.body.appendChild(a);
                  a.click();
                  document.body.removeChild(a);
                  URL.revokeObjectURL(url);
                  showToast("已导出脱敏诊断报告（已自动剔除密钥/Cookie/路径用户名）", "success");
                } catch (e: any) {
                  showToast(`导出诊断信息失败：${String(e?.message || e)}`, "error");
                } finally {
                  setExportingDiag(false);
                }
              }}
              className="bp-btn-press px-3.5 py-1.5 rounded-lg border border-[var(--border-color)] text-xs inline-flex items-center gap-1.5 disabled:opacity-50 hover:bg-[var(--bg-hover)] transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              {exportingDiag ? "生成中..." : "一键导出脱敏诊断信息"}
            </button>
            <button
              type="button"
              data-testid="btn-copy-diagnostics"
              onClick={async () => {
                try {
                  const appVer = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.5.1";
                  const report = await apiGetDiagnosticReport();
                  const appSnap = useAppStore.getState();
                  const text = buildFullDiagnosticText(report, {
                    appVersion: appVer,
                    ffmpeg: report?.ffmpeg ?? ffmpegStatus,
                    webviewProxyReachable,
                    webviewProxyProbeError,
                    theme: settings.theme,
                    accentTheme: activeAccentTheme,
                    codecPreference: settings.codecPreference,
                    autoMiniOnTabLeave: activeAutoMiniMode,
                    lastPlaybackSnapshot: appSnap.lastPlaybackSnapshot,
                    frontendPlaybackErrors: appSnap.frontendPlaybackErrors,
                    imageFallbackExhaustedCount: appSnap.imageFallbackExhaustedCount,
                    imageProxyTimeoutCount: appSnap.imageProxyTimeoutCount,
                    extraSecrets: buildDiagnosticExtraSecrets(settings),
                  });
                  await navigator.clipboard.writeText(text);
                  showToast("已复制脱敏诊断报告到剪贴板", "success");
                } catch {
                  showToast("复制失败，请使用「一键导出脱敏诊断信息」", "error");
                }
              }}
              className="bp-btn-press px-3.5 py-1.5 rounded-lg border border-[var(--border-color)] text-xs inline-flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
            >
              <Copy className="w-3.5 h-3.5" />
              复制脱敏诊断报告
            </button>
            <button
              type="button"
              data-testid="btn-copy-version-env"
              onClick={async () => {
                try {
                  const appVer = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.5.1";
                  const appSnap = useAppStore.getState();
                  const summary = buildVersionEnvText({
                    appVersion: appVer,
                    ffmpeg: ffmpegStatus,
                    webviewProxyReachable,
                    webviewProxyProbeError,
                    theme: settings.theme,
                    accentTheme: activeAccentTheme,
                    codecPreference: settings.codecPreference,
                    autoMiniOnTabLeave: activeAutoMiniMode,
                    lastPlaybackSnapshot: appSnap.lastPlaybackSnapshot,
                    frontendPlaybackErrors: appSnap.frontendPlaybackErrors,
                    imageFallbackExhaustedCount: appSnap.imageFallbackExhaustedCount,
                    imageProxyTimeoutCount: appSnap.imageProxyTimeoutCount,
                    extraSecrets: buildDiagnosticExtraSecrets(settings),
                  });
                  await navigator.clipboard.writeText(summary);
                  showToast("已复制版本与环境信息", "success");
                } catch {
                  showToast("剪贴板写入受限", "error");
                }
              }}
              className="bp-btn-press px-3.5 py-1.5 rounded-lg border border-[var(--border-color)] text-xs inline-flex items-center gap-1.5 hover:bg-[var(--bg-hover)]"
            >
              <Copy className="w-3.5 h-3.5" />
              复制版本与环境信息
            </button>
          </div>
          <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
            导出报告前自动剥离 Cookie / SESSDATA / API Key / 代理 token / 私有域名 / 用户 UID 及 Windows 路径用户名（<span className="font-mono">C:\Users\&lt;REDACTED&gt;\</span>），可放心附于问题反馈中。
          </p>
        </section>
        )}

        {/* 版本信息（仅在「版本更新」子菜单中显示） */}
        {activeSection === "update" && (
          <footer
            data-testid="settings-app-version"
            className="pt-2 pb-1 text-center text-[11px] text-[var(--text-muted)] select-text"
          >
            BiliPure PC v{typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.5.1"}
            {typeof __BUILD_TIME__ !== "undefined" ? ` · 构建时间 ${__BUILD_TIME__}` : ""}
          </footer>
        )}
        </div>
      </div>
    </div>
  );
};
