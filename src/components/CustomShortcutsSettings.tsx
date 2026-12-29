import React, { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ExternalLink,
  Globe,
  GripVertical,
  Keyboard,
  MonitorPlay,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { CustomShortcutIcon } from "./CustomShortcutIcon";
import { CustomSelect, type CustomSelectOption } from "./ui/CustomSelect";
import { EmptyState } from "./ui/EmptyState";
import { ToggleSwitch } from "./ui/ToggleSwitch";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import { useNavStore } from "../store/navStore";
import type {
  CustomShortcutIconId,
  CustomShortcutItem,
  CustomShortcutTargetType,
  PlayerShortcutActionId,
} from "../types/bilibili";
import {
  CUSTOM_SHORTCUT_ICON_IDS,
  CUSTOM_SHORTCUT_ICON_LABELS,
  CUSTOM_SHORTCUT_PRESETS,
  CUSTOM_SHORTCUT_ROUTE_OPTIONS,
  MAX_CUSTOM_SHORTCUTS,
  RESERVED_HOTKEYS,
  createShortcutId,
  describeCustomShortcutTarget,
  formatHotkeyFromEvent,
  parseUpMidInput,
  resolveCustomShortcutRoute,
} from "../utils/customShortcuts";
import {
  DEFAULT_PLAYER_KEY_BINDINGS,
  PLAYER_SHORTCUT_GROUP_LABELS,
  PLAYER_SHORTCUT_ITEMS,
  type PlayerShortcutGroup,
  formatPlayerKeyDisplay,
  formatPlayerKeyFromEvent,
} from "../utils/playerShortcuts";
import { parseBiliVideoInput } from "../utils/format";
import { moveOrderItem, reorderByDrop } from "../utils/uiPreferences";

const TARGET_TYPE_OPTIONS: CustomSelectOption<CustomShortcutTargetType>[] = [
  { value: "route", label: "应用内页面", desc: "跳转到首页、热门、个人中心、动态或设置" },
  { value: "up", label: "指定 UP 主空间", desc: "输入 UID 或空间主页链接直达" },
  { value: "search", label: "关键词搜索", desc: "一键打开指定关键词搜索结果" },
  { value: "video", label: "视频 / 番剧直达", desc: "支持 BV 号、AV 号或 ep/ss 链接" },
];

const ROUTE_SELECT_OPTIONS: CustomSelectOption<string>[] = CUSTOM_SHORTCUT_ROUTE_OPTIONS.map((o) => ({
  value: o.value,
  label: o.label,
  desc: o.desc,
}));

const GROUP_ORDER: PlayerShortcutGroup[] = ["playback", "display", "rate", "assist"];

interface FormState {
  editingId: string | null;
  label: string;
  icon: CustomShortcutIconId;
  targetType: CustomShortcutTargetType;
  targetValue: string;
  hotkey: string;
  openInNewTab: boolean;
}

const DEFAULT_FORM: FormState = {
  editingId: null,
  label: "",
  icon: "star",
  targetType: "route",
  targetValue: "mine:watchlater",
  hotkey: "",
  openInNewTab: false,
};

export const CustomShortcutsSettings: React.FC = () => {
  const { data, updateSettings, updateUiPreferences } = useLocalStore();
  const { user, setLoginModalOpen, setShortcutRecordingActive, showToast } = useAppStore();
  const { push, openInNewTab } = useNavStore();

  const [activeTab, setActiveTab] = useState<"player-keys" | "rail-shortcuts">("player-keys");

  // 播放器按键映射状态
  const playerScope = data.uiPreferences.playerShortcutScope || "player-only";
  const playerBindings = data.uiPreferences.playerKeyBindings || DEFAULT_PLAYER_KEY_BINDINGS;
  const globalEnabled = Boolean(data.settings.globalShortcutsEnabled);
  const [recordingAction, setRecordingAction] = useState<PlayerShortcutActionId | null>(null);
  const [keyMapError, setKeyMapError] = useState<string | null>(null);

  // 侧边栏直达快捷方式状态
  const shortcuts = data.uiPreferences.customShortcuts || [];
  const [form, setForm] = useState<FormState>(DEFAULT_FORM);
  const [recordingHotkey, setRecordingHotkey] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);

  // 同步录制状态至全局 Store，避免录制 "?" 等键位时误触发速查浮层
  useEffect(() => {
    setShortcutRecordingActive(Boolean(recordingAction || recordingHotkey));
    return () => setShortcutRecordingActive(false);
  }, [recordingAction, recordingHotkey, setShortcutRecordingActive]);

  // 录制播放器按键（支持单键与组合键，兼容中文输入法 【】）
  useEffect(() => {
    if (!recordingAction) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setRecordingAction(null);
        setKeyMapError(null);
        return;
      }
      const spec = formatPlayerKeyFromEvent(e);
      if (!spec) return;
      if (RESERVED_HOTKEYS.has(spec)) {
        setKeyMapError(`按键 ${spec} 已被系统保留（专注学习模式），请换一个`);
        return;
      }
      const conflictItem = PLAYER_SHORTCUT_ITEMS.find(
        (item) => item.id !== recordingAction && playerBindings[item.id] === spec
      );
      if (conflictItem) {
        setKeyMapError(
          `按键 ${formatPlayerKeyDisplay(spec)} 已被「${conflictItem.label}」占用，请先修改或清空它`
        );
        return;
      }
      setKeyMapError(null);
      updateUiPreferences({
        playerKeyBindings: { ...playerBindings, [recordingAction]: spec },
      });
      const currentMeta = PLAYER_SHORTCUT_ITEMS.find((i) => i.id === recordingAction);
      showToast(
        `已将「${currentMeta?.label || recordingAction}」设为 ${formatPlayerKeyDisplay(spec)}`,
        "success"
      );
      setRecordingAction(null);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [recordingAction, playerBindings, updateUiPreferences, showToast]);

  // 录制侧边栏直达快捷方式全局热键
  useEffect(() => {
    if (!recordingHotkey) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setRecordingHotkey(false);
        return;
      }
      if (e.key === "Backspace" || e.key === "Delete") {
        if (!e.ctrlKey && !e.altKey && !e.metaKey) {
          setForm((prev) => ({ ...prev, hotkey: "" }));
          setRecordingHotkey(false);
          return;
        }
      }
      const combo = formatHotkeyFromEvent(e);
      if (!combo) return;
      if (RESERVED_HOTKEYS.has(combo)) {
        setFormError(`快捷键 ${combo} 已被系统保留（专注学习模式），请换一个组合键`);
        return;
      }
      const conflict = shortcuts.find(
        (item) => item.id !== form.editingId && item.hotkey === combo
      );
      if (conflict) {
        setFormError(`快捷键 ${combo} 与「${conflict.label}」冲突`);
        return;
      }
      setFormError(null);
      setForm((prev) => ({ ...prev, hotkey: combo }));
      setRecordingHotkey(false);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [recordingHotkey, shortcuts, form.editingId]);

  const handleAddPreset = (preset: Omit<CustomShortcutItem, "id">) => {
    if (shortcuts.length >= MAX_CUSTOM_SHORTCUTS) {
      showToast(`最多可添加 ${MAX_CUSTOM_SHORTCUTS} 个自定义快捷方式`, "error");
      return;
    }
    const exists = shortcuts.some(
      (s) => s.targetType === preset.targetType && s.targetValue === preset.targetValue
    );
    if (exists) {
      showToast(`已存在指向「${preset.label}」的快捷方式`, "info");
      return;
    }
    const nextItem: CustomShortcutItem = { ...preset, id: createShortcutId() };
    updateUiPreferences({ customShortcuts: [...shortcuts, nextItem] });
    showToast(`已添加快捷方式「${preset.label}」`, "success");
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const label = form.label.trim().slice(0, 24);
    if (!label) {
      setFormError("请填写快捷方式名称");
      return;
    }
    if (!form.editingId && shortcuts.length >= MAX_CUSTOM_SHORTCUTS) {
      setFormError(`最多可添加 ${MAX_CUSTOM_SHORTCUTS} 个自定义快捷方式`);
      return;
    }

    let targetValue = form.targetValue.trim();
    if (form.targetType === "route") {
      if (!targetValue) {
        setFormError("请选择目标页面");
        return;
      }
    } else if (form.targetType === "up") {
      const mid = parseUpMidInput(targetValue);
      if (!mid) {
        setFormError("请输入有效的数字 UID 或 space.bilibili.com/UID 链接");
        return;
      }
      targetValue = String(mid);
    } else if (form.targetType === "search") {
      if (!targetValue) {
        setFormError("请输入要搜索的关键词");
        return;
      }
    } else if (form.targetType === "video") {
      if (!parseBiliVideoInput(targetValue)) {
        setFormError("请输入有效的 BV 号、AV 号或番剧链接（ep/ss）");
        return;
      }
    }

    if (form.hotkey) {
      if (RESERVED_HOTKEYS.has(form.hotkey)) {
        setFormError(`快捷键 ${form.hotkey} 已被系统保留（专注学习模式）`);
        return;
      }
      const conflict = shortcuts.find(
        (item) => item.id !== form.editingId && item.hotkey === form.hotkey
      );
      if (conflict) {
        setFormError(`快捷键 ${form.hotkey} 与「${conflict.label}」冲突`);
        return;
      }
    }

    setFormError(null);
    if (form.editingId) {
      const next = shortcuts.map((item) =>
        item.id === form.editingId
          ? {
              ...item,
              label,
              icon: form.icon,
              targetType: form.targetType,
              targetValue,
              hotkey: form.hotkey,
              openInNewTab: form.openInNewTab,
            }
          : item
      );
      updateUiPreferences({ customShortcuts: next });
      showToast(`已更新快捷方式「${label}」`, "success");
    } else {
      const created: CustomShortcutItem = {
        id: createShortcutId(),
        label,
        icon: form.icon,
        targetType: form.targetType,
        targetValue,
        hotkey: form.hotkey,
        openInNewTab: form.openInNewTab,
        enabled: true,
      };
      updateUiPreferences({ customShortcuts: [...shortcuts, created] });
      showToast(`已添加快捷方式「${label}」`, "success");
    }
    setForm(DEFAULT_FORM);
    setRecordingHotkey(false);
  };

  const handleTest = (item: CustomShortcutItem) => {
    const route = resolveCustomShortcutRoute(item, user.mid);
    if (!route) {
      if (item.targetType === "route" && item.targetValue === "my-space") {
        setLoginModalOpen(true);
        showToast("请先登录后再访问我的空间", "info");
      } else {
        showToast("目标无效，无法跳转", "error");
      }
      return;
    }
    if (item.openInNewTab) {
      openInNewTab(route, true);
    } else {
      push(route);
    }
  };

  return (
    <div className="space-y-4">
      {/* 顶部：快捷键生效范围切换卡片 */}
      <section className="bp-surface-card p-4 rounded-xl space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              播放器快捷键生效范围
            </h3>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              控制播放/暂停、上下集、音量、快进快退等快捷键是在当前播放页生效，还是切到桌面/其他软件时也能全局识别。
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer shrink-0">
            <ToggleSwitch
              checked={globalEnabled}
              onChange={(checked) => updateSettings({ globalShortcutsEnabled: checked })}
            />
            <span>启用快捷键</span>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            data-testid="shortcut-scope-player-only"
            onClick={() => {
              updateUiPreferences({ playerShortcutScope: "player-only" });
              showToast("已切换为：仅当前播放页识别快捷键", "info");
            }}
            className={`p-3 rounded-xl border text-left transition-colors flex items-start gap-2.5 ${
              playerScope === "player-only"
                ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                : "border-[var(--border-color)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:border-[var(--accent)]"
            }`}
          >
            <MonitorPlay className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <div className="text-xs font-semibold">仅当前播放页（推荐）</div>
              <div className="text-[11px] opacity-80 mt-0.5 leading-snug">
                仅在观看视频或悬停小窗时生效，不影响在其他软件里正常打字。
              </div>
            </div>
          </button>

          <button
            type="button"
            data-testid="shortcut-scope-desktop-global"
            onClick={() => {
              updateUiPreferences({ playerShortcutScope: "desktop-global" });
              showToast("已切换为：桌面全局可识别（也可随时点顶栏按钮切回）", "success");
            }}
            className={`p-3 rounded-xl border text-left transition-colors flex items-start gap-2.5 ${
              playerScope === "desktop-global"
                ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                : "border-[var(--border-color)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:border-[var(--accent)]"
            }`}
          >
            <Globe className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <div className="text-xs font-semibold">桌面全局可识别</div>
              <div className="text-[11px] opacity-80 mt-0.5 leading-snug">
                切回桌面或其他窗口也能按快捷键暂停/切换上下集；打字时可点顶栏「桌面全局」一键切回。
              </div>
            </div>
          </button>
        </div>

        {playerScope === "desktop-global" && (
          <p className="text-[11px] text-amber-600 dark:text-amber-400">
            提示：桌面全局模式下，若保留了「空格 / F / D / [ / ]」等单键，系统会全局接管该按键；如要在其他应用打字，请点击顶栏右侧「桌面全局」按钮随时切回，或改为 Ctrl/Alt 组合键。
          </p>
        )}
      </section>

      {/* 双标签页切换：播放器按键映射 / 侧边栏直达快捷方式 */}
      <div className="flex items-center gap-1 border-b border-[var(--divider-color)]">
        <button
          type="button"
          data-testid="shortcuts-tab-player-keys"
          onClick={() => setActiveTab("player-keys")}
          className={`relative px-4 py-2 text-xs font-medium flex items-center gap-1.5 transition-colors ${
            activeTab === "player-keys"
              ? "text-[var(--accent)]"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Keyboard className="w-3.5 h-3.5" />
          <span>播放器按键映射（默认 B 站官方）</span>
          {activeTab === "player-keys" && (
            <span className="absolute left-3 right-3 bottom-0 h-[2px] rounded-full bg-[var(--accent)]" />
          )}
        </button>

        <button
          type="button"
          data-testid="shortcuts-tab-rail-shortcuts"
          onClick={() => setActiveTab("rail-shortcuts")}
          className={`relative px-4 py-2 text-xs font-medium flex items-center gap-1.5 transition-colors ${
            activeTab === "rail-shortcuts"
              ? "text-[var(--accent)]"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Plus className="w-3.5 h-3.5" />
          <span>侧边栏直达快捷方式（{shortcuts.length}）</span>
          {activeTab === "rail-shortcuts" && (
            <span className="absolute left-3 right-3 bottom-0 h-[2px] rounded-full bg-[var(--accent)]" />
          )}
        </button>
      </div>

      {/* Tab 1：播放器按键映射 */}
      {activeTab === "player-keys" && (
        <section className="bp-surface-card p-4 rounded-xl space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                自定义播放器快捷键
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                默认遵循 B 站官方按键（空格暂停播放、[ / ] 切换上下集，兼容中文输入法 【 / 】）。点击右侧按键即可录制新键位。
              </p>
            </div>
            <button
              type="button"
              data-testid="btn-reset-all-player-keys"
              onClick={() => {
                setRecordingAction(null);
                setKeyMapError(null);
                updateUiPreferences({ playerKeyBindings: { ...DEFAULT_PLAYER_KEY_BINDINGS } });
                showToast("已恢复全部 B 站官方默认快捷键", "success");
              }}
              className="px-3 py-1.5 rounded-lg text-xs border border-[var(--border-color)] hover:border-[var(--accent)] hover:text-[var(--accent)] flex items-center gap-1.5 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              恢复全部 B 站官方默认
            </button>
          </div>

          {keyMapError && (
            <div className="px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-500">
              {keyMapError}
            </div>
          )}

          <div className="space-y-4">
            {GROUP_ORDER.map((grp) => {
              const items = PLAYER_SHORTCUT_ITEMS.filter((i) => i.group === grp);
              return (
                <div key={grp} className="space-y-2">
                  <div className="text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wide">
                    {PLAYER_SHORTCUT_GROUP_LABELS[grp]}
                  </div>
                  <div className="space-y-1.5">
                    {items.map((item) => {
                      const currentKey = playerBindings[item.id] ?? item.defaultKey;
                      const isRecording = recordingAction === item.id;
                      const isModified = currentKey !== item.defaultKey;
                      return (
                        <div
                          key={item.id}
                          data-testid={`player-key-row-${item.id}`}
                          className="px-3 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] flex items-center justify-between gap-3 flex-wrap"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-medium text-[var(--text-primary)] flex items-center gap-2">
                              <span>{item.label}</span>
                              {isModified && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)]">
                                  已自定义
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                              {item.desc}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              data-testid={`player-key-btn-${item.id}`}
                              onClick={() => {
                                setKeyMapError(null);
                                setRecordingAction((prev) => (prev === item.id ? null : item.id));
                              }}
                              className={`min-w-[110px] h-8 px-3 rounded-lg text-xs font-mono border transition-colors ${
                                isRecording
                                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                                  : "border-[var(--border-color)] bg-[var(--bg-window)] text-[var(--text-primary)] hover:border-[var(--accent)]"
                              }`}
                            >
                              {isRecording
                                ? "请按键 (Esc取消)"
                                : formatPlayerKeyDisplay(currentKey)}
                            </button>

                            {isModified && (
                              <button
                                type="button"
                                title={`恢复默认（${formatPlayerKeyDisplay(item.defaultKey)}）`}
                                onClick={() => {
                                  setKeyMapError(null);
                                  updateUiPreferences({
                                    playerKeyBindings: {
                                      ...playerBindings,
                                      [item.id]: item.defaultKey,
                                    },
                                  });
                                }}
                                className="h-8 px-2 rounded-lg text-xs border border-[var(--border-color)] hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--accent)]"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {currentKey && (
                              <button
                                type="button"
                                title="清空禁用此快捷键"
                                onClick={() => {
                                  setKeyMapError(null);
                                  updateUiPreferences({
                                    playerKeyBindings: { ...playerBindings, [item.id]: "" },
                                  });
                                }}
                                className="h-8 px-2 rounded-lg text-xs border border-[var(--border-color)] hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-red-500"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Tab 2：侧边栏直达快捷方式（完整保留原有功能） */}
      {activeTab === "rail-shortcuts" && (
        <div className="space-y-4">
          {/* 一键添加常用预设 */}
          <section className="bp-surface-card p-4 rounded-xl space-y-3">
            <div>
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">常用快捷方式预设</h3>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                点击即可加入左侧边栏快捷区（最多 {MAX_CUSTOM_SHORTCUTS} 条，已添加 {shortcuts.length} 条）。
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {CUSTOM_SHORTCUT_PRESETS.map((preset) => {
                const exists = shortcuts.some(
                  (s) => s.targetType === preset.targetType && s.targetValue === preset.targetValue
                );
                return (
                  <button
                    key={`${preset.targetType}-${preset.targetValue}`}
                    type="button"
                    disabled={exists}
                    onClick={() => handleAddPreset(preset)}
                    className={`px-3 py-1.5 rounded-lg text-xs border flex items-center gap-1.5 transition-colors ${
                      exists
                        ? "border-[var(--border-color)] bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-default opacity-70"
                        : "border-[var(--border-color)] bg-[var(--bg-card)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    }`}
                  >
                    <CustomShortcutIcon icon={preset.icon} className="w-3.5 h-3.5" />
                    <span>{preset.label}</span>
                    {exists ? <span className="text-[10px]">已添加</span> : <Plus className="w-3 h-3" />}
                  </button>
                );
              })}
            </div>
          </section>

          {/* 新建 / 编辑表单 */}
          <section className="bp-surface-card p-4 rounded-xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                {form.editingId ? "编辑快捷方式" : "新建自定义快捷方式"}
              </h3>
              {form.editingId && (
                <button
                  type="button"
                  onClick={() => {
                    setForm(DEFAULT_FORM);
                    setRecordingHotkey(false);
                    setFormError(null);
                  }}
                  className="text-xs text-[var(--text-muted)] hover:text-[var(--accent)] flex items-center gap-1"
                >
                  <X className="w-3.5 h-3.5" />
                  取消编辑
                </button>
              )}
            </div>

            <form onSubmit={handleSubmit} className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs text-[var(--text-secondary)]">显示名称（必填，≤24 字）</span>
                  <input
                    type="text"
                    maxLength={24}
                    data-testid="shortcut-label-input"
                    value={form.label}
                    onChange={(e) => setForm((prev) => ({ ...prev, label: e.target.value }))}
                    placeholder="例如：常看UP、Rust教程、稍后再看"
                    className="w-full h-9 px-3 rounded-lg text-xs border border-[var(--border-color)] bg-[var(--bg-window)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </label>

                <div className="space-y-1">
                  <span className="text-xs text-[var(--text-secondary)] block">目标类型</span>
                  <CustomSelect
                    value={form.targetType}
                    options={TARGET_TYPE_OPTIONS}
                    onChange={(nextType) =>
                      setForm((prev) => ({
                        ...prev,
                        targetType: nextType,
                        targetValue: nextType === "route" ? "mine:watchlater" : "",
                      }))
                    }
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <span className="text-xs text-[var(--text-secondary)] block">
                    {form.targetType === "route"
                      ? "选择目标页面"
                      : form.targetType === "up"
                      ? "UP 主 UID 或空间链接"
                      : form.targetType === "search"
                      ? "搜索关键词"
                      : "BV / AV / 番剧链接"}
                  </span>
                  {form.targetType === "route" ? (
                    <CustomSelect
                      value={form.targetValue}
                      options={ROUTE_SELECT_OPTIONS}
                      onChange={(val) => {
                        const matched = CUSTOM_SHORTCUT_ROUTE_OPTIONS.find((o) => o.value === val);
                        setForm((prev) => ({
                          ...prev,
                          targetValue: val,
                          label: prev.label.trim() ? prev.label : matched?.label || "",
                        }));
                      }}
                    />
                  ) : (
                    <input
                      type="text"
                      data-testid="shortcut-target-input"
                      value={form.targetValue}
                      onChange={(e) => setForm((prev) => ({ ...prev, targetValue: e.target.value }))}
                      placeholder={
                        form.targetType === "up"
                          ? "例如：546195 或 https://space.bilibili.com/546195"
                          : form.targetType === "search"
                          ? "例如：Tauri 2 教程"
                          : "例如：BV1xx411c7mD 或 ep12345"
                      }
                      className="w-full h-9 px-3 rounded-lg text-xs border border-[var(--border-color)] bg-[var(--bg-window)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                    />
                  )}
                </div>

                <div className="space-y-1">
                  <span className="text-xs text-[var(--text-secondary)] block">
                    全局快捷键（可选，需含 Ctrl 或 Alt）
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid="shortcut-hotkey-btn"
                      onClick={() => setRecordingHotkey((v) => !v)}
                      className={`flex-1 h-9 px-3 rounded-lg text-xs border flex items-center gap-2 transition-colors ${
                        recordingHotkey
                          ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                          : "border-[var(--border-color)] bg-[var(--bg-window)] text-[var(--text-primary)] hover:border-[var(--accent)]"
                      }`}
                    >
                      <Keyboard className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">
                        {recordingHotkey
                          ? "请按下组合键（Esc 取消）..."
                          : form.hotkey || "点击录制快捷键（如 Alt+1）"}
                      </span>
                    </button>
                    {form.hotkey && (
                      <button
                        type="button"
                        onClick={() => setForm((prev) => ({ ...prev, hotkey: "" }))}
                        className="h-9 px-2.5 rounded-lg text-xs border border-[var(--border-color)] hover:bg-[var(--bg-hover)] text-[var(--text-muted)]"
                      >
                        清除
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="text-xs text-[var(--text-secondary)] block">选择图标</span>
                <div className="flex flex-wrap gap-1.5">
                  {CUSTOM_SHORTCUT_ICON_IDS.map((iconId) => {
                    const active = form.icon === iconId;
                    return (
                      <button
                        key={iconId}
                        type="button"
                        title={CUSTOM_SHORTCUT_ICON_LABELS[iconId]}
                        onClick={() => setForm((prev) => ({ ...prev, icon: iconId }))}
                        className={`w-9 h-9 rounded-lg border flex items-center justify-center transition-colors ${
                          active
                            ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                            : "border-[var(--border-color)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:border-[var(--accent)]"
                        }`}
                      >
                        <CustomShortcutIcon icon={iconId} className="w-4 h-4" />
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between flex-wrap gap-3 pt-1">
                <label className="flex items-center gap-2.5 text-xs text-[var(--text-secondary)] cursor-pointer">
                  <ToggleSwitch
                    checked={form.openInNewTab}
                    onChange={(checked) => setForm((prev) => ({ ...prev, openInNewTab: checked }))}
                  />
                  <span>默认在新标签页中打开</span>
                </label>

                <button
                  type="submit"
                  data-testid="shortcut-submit-btn"
                  className="px-4 py-2 rounded-lg text-xs font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] transition-colors flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {form.editingId ? "保存修改" : "添加快捷方式"}
                </button>
              </div>

              {formError && <p className="text-xs text-red-500">{formError}</p>}
            </form>
          </section>

          {/* 已添加快捷方式列表 */}
          <section className="bp-surface-card p-4 rounded-xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                已添加的快捷方式（{shortcuts.length}）
              </h3>
              <span className="text-[11px] text-[var(--text-muted)]">支持拖拽或按钮调整侧边栏展示顺序</span>
            </div>

            {shortcuts.length === 0 ? (
              <div className="py-4">
                <EmptyState
                  variant="generic"
                  title="暂无自定义快捷方式"
                  description="可以从上方一键添加常用预设，或在表单中自定义直达 UP 主、关键词或视频。"
                />
              </div>
            ) : (
              <div className="space-y-2">
                {shortcuts.map((item, idx) => (
                  <div
                    key={item.id}
                    draggable
                    onDragStart={() => setDragId(item.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragId && dragId !== item.id) {
                        const ids = shortcuts.map((s) => s.id);
                        const reorderedIds = reorderByDrop(ids, dragId, item.id);
                        const map = new Map(shortcuts.map((s) => [s.id, s]));
                        updateUiPreferences({
                          customShortcuts: reorderedIds
                            .map((id) => map.get(id))
                            .filter((x): x is CustomShortcutItem => Boolean(x)),
                        });
                      }
                      setDragId(null);
                    }}
                    onDragEnd={() => setDragId(null)}
                    className={`p-3 rounded-xl border flex items-center justify-between gap-3 flex-wrap transition-colors ${
                      dragId === item.id
                        ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                        : "border-[var(--border-color)] bg-[var(--bg-card)]"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <GripVertical className="w-4 h-4 text-[var(--text-muted)] cursor-grab shrink-0" />
                      <div className="w-8 h-8 rounded-lg bg-[var(--bg-hover)] flex items-center justify-center text-[var(--accent)] shrink-0">
                        <CustomShortcutIcon icon={item.icon} className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`text-xs font-semibold truncate ${
                              item.enabled ? "text-[var(--text-primary)]" : "text-[var(--text-muted)] line-through"
                            }`}
                          >
                            {item.label}
                          </span>
                          {item.hotkey && (
                            <span className="px-1.5 py-0.5 rounded bg-[var(--bg-hover)] border border-[var(--border-color)] text-[10px] font-mono text-[var(--text-secondary)]">
                              {item.hotkey}
                            </span>
                          )}
                          {item.openInNewTab && (
                            <span className="text-[10px] text-[var(--text-muted)]">新标签</span>
                          )}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                          {describeCustomShortcutTarget(item)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <ToggleSwitch
                        checked={item.enabled}
                        onChange={(checked) =>
                          updateUiPreferences({
                            customShortcuts: shortcuts.map((s) =>
                              s.id === item.id ? { ...s, enabled: checked } : s
                            ),
                          })
                        }
                      />
                      <button
                        type="button"
                        title="立即测试跳转"
                        onClick={() => handleTest(item)}
                        className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--accent)]"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === 0}
                        title="上移"
                        onClick={() => {
                          const ids = moveOrderItem(
                            shortcuts.map((s) => s.id),
                            item.id,
                            -1
                          );
                          const map = new Map(shortcuts.map((s) => [s.id, s]));
                          updateUiPreferences({
                            customShortcuts: ids
                              .map((id) => map.get(id))
                              .filter((x): x is CustomShortcutItem => Boolean(x)),
                          });
                        }}
                        className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] disabled:opacity-30"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === shortcuts.length - 1}
                        title="下移"
                        onClick={() => {
                          const ids = moveOrderItem(
                            shortcuts.map((s) => s.id),
                            item.id,
                            1
                          );
                          const map = new Map(shortcuts.map((s) => [s.id, s]));
                          updateUiPreferences({
                            customShortcuts: ids
                              .map((id) => map.get(id))
                              .filter((x): x is CustomShortcutItem => Boolean(x)),
                          });
                        }}
                        className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] disabled:opacity-30"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="编辑"
                        onClick={() => {
                          setForm({
                            editingId: item.id,
                            label: item.label,
                            icon: item.icon,
                            targetType: item.targetType,
                            targetValue: item.targetValue,
                            hotkey: item.hotkey,
                            openInNewTab: item.openInNewTab,
                          });
                          setFormError(null);
                          setRecordingHotkey(false);
                        }}
                        className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--accent)]"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="删除"
                        onClick={() => {
                          updateUiPreferences({
                            customShortcuts: shortcuts.filter((s) => s.id !== item.id),
                          });
                          if (form.editingId === item.id) {
                            setForm(DEFAULT_FORM);
                          }
                          showToast(`已删除快捷方式「${item.label}」`, "info");
                        }}
                        className="p-1.5 rounded-lg hover:bg-red-500/10 text-[var(--text-secondary)] hover:text-red-500"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
