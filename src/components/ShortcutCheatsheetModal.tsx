import React, { useEffect, useMemo } from "react";
import { Keyboard, SlidersHorizontal, X } from "lucide-react";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import { useNavStore } from "../store/navStore";
import {
  GLOBAL_EFFICIENCY_SHORTCUTS,
  buildPlayerShortcutCheatsheetSections,
} from "../utils/shortcutCheatsheet";

export const ShortcutCheatsheetModal: React.FC = () => {
  const { shortcutCheatsheetOpen, setShortcutCheatsheetOpen } = useAppStore();
  const { data: localData } = useLocalStore();
  const { push } = useNavStore();

  const sections = useMemo(
    () => buildPlayerShortcutCheatsheetSections(localData.uiPreferences?.playerKeyBindings),
    [localData.uiPreferences?.playerKeyBindings]
  );

  const scopeLabel =
    localData.uiPreferences?.playerShortcutScope === "desktop-global"
      ? "桌面全局热键"
      : "仅当前播放页";

  useEffect(() => {
    if (!shortcutCheatsheetOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setShortcutCheatsheetOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [shortcutCheatsheetOpen, setShortcutCheatsheetOpen]);

  if (!shortcutCheatsheetOpen) return null;

  const leftSections = sections.filter((s) => s.group === "playback" || s.group === "display");
  const rightSections = sections.filter((s) => s.group === "rate" || s.group === "assist");

  const renderSection = (section: (typeof sections)[number]) => (
    <section
      key={section.group}
      data-testid={`cheatsheet-group-${section.group}`}
      className="space-y-2"
    >
      <h3 className="text-xs font-semibold text-[var(--text-secondary)] flex items-center justify-between">
        <span>{section.title}</span>
        <span className="text-[10px] font-normal text-[var(--text-muted)]">
          {section.items.length} 项
        </span>
      </h3>
      <div className="space-y-1">
        {section.items.map((item) => (
          <div
            key={item.id}
            data-testid={`cheatsheet-item-${item.id}`}
            className="flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)]/90 border border-[var(--border-color)]/70"
          >
            <div className="min-w-0">
              <div className="text-xs font-medium text-[var(--text-primary)] flex items-center gap-1.5 truncate">
                <span className="truncate">{item.label}</span>
                {item.isCustomized && (
                  <span className="px-1 py-0 rounded text-[9px] font-medium bg-[var(--accent-soft)] text-[var(--accent)] shrink-0">
                    已改
                  </span>
                )}
              </div>
              <div className="text-[10px] text-[var(--text-muted)] truncate">{item.desc}</div>
            </div>
            <kbd
              className={`px-2 py-0.5 rounded-md border text-[11px] font-mono font-medium whitespace-nowrap shrink-0 ${
                item.isDisabled
                  ? "border-[var(--border-color)] text-[var(--text-muted)] bg-[var(--bg-surface)] opacity-70"
                  : "border-[var(--border-color)] text-[var(--text-primary)] bg-[var(--bg-surface)] shadow-xs"
              }`}
            >
              {item.displayKey}
            </kbd>
          </div>
        ))}
      </div>
    </section>
  );

  return (
    <div
      data-testid="shortcut-cheatsheet-overlay"
      onClick={() => setShortcutCheatsheetOpen(false)}
      className="fixed inset-0 z-[88] bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="快捷键速查"
        data-testid="shortcut-cheatsheet-modal"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl max-h-[85vh] rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)]/95 backdrop-blur-xl shadow-2xl flex flex-col overflow-hidden bp-popover-enter"
      >
        {/* 头部 */}
        <div className="px-5 py-3.5 border-b border-[var(--divider-color)] flex items-center justify-between gap-3 shrink-0 bg-[var(--bg-surface)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
              <Keyboard className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">快捷键速查</h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[var(--bg-elevated)] border border-[var(--border-color)] text-[var(--text-secondary)]">
                  播放作用域：{scopeLabel}
                </span>
              </div>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                实时读取当前自定义键位配置（兼容中文输入法 【】 与 ，。）
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭快捷键速查"
            onClick={() => setShortcutCheatsheetOpen(false)}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 双栏主体 */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* 左栏：全局效率 + 播放控制 + 画面弹幕 */}
          <div className="space-y-5">
            <section data-testid="cheatsheet-group-global" className="space-y-2">
              <h3 className="text-xs font-semibold text-[var(--accent)] flex items-center justify-between">
                <span>全局效率快捷键</span>
                <span className="text-[10px] font-normal text-[var(--text-muted)]">
                  {GLOBAL_EFFICIENCY_SHORTCUTS.length} 项
                </span>
              </h3>
              <div className="space-y-1">
                {GLOBAL_EFFICIENCY_SHORTCUTS.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)]/90 border border-[var(--border-color)]/70"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                        {item.label}
                      </div>
                      <div className="text-[10px] text-[var(--text-muted)] truncate">
                        {item.desc}
                      </div>
                    </div>
                    <kbd className="px-2 py-0.5 rounded-md border border-[var(--border-color)] bg-[var(--bg-surface)] text-[11px] font-mono font-medium text-[var(--text-primary)] shadow-xs whitespace-nowrap shrink-0">
                      {item.displayKey}
                    </kbd>
                  </div>
                ))}
              </div>
            </section>

            {leftSections.map(renderSection)}
          </div>

          {/* 右栏：倍速精调 + 辅助书签 */}
          <div className="space-y-5">{rightSections.map(renderSection)}</div>
        </div>

        {/* 底部操作栏 */}
        <div className="px-5 py-3 border-t border-[var(--divider-color)] bg-[var(--bg-rail)] flex items-center justify-between gap-3 shrink-0 text-xs">
          <span className="text-[var(--text-muted)]">
            按 <kbd className="px-1.5 py-0.5 rounded border border-[var(--border-color)] bg-[var(--bg-surface)] font-mono text-[10px]">?</kbd>{" "}
            或 <kbd className="px-1.5 py-0.5 rounded border border-[var(--border-color)] bg-[var(--bg-surface)] font-mono text-[10px]">Esc</kbd>{" "}
            关闭此浮层
          </span>
          <button
            type="button"
            data-testid="btn-goto-custom-shortcuts"
            onClick={() => {
              setShortcutCheatsheetOpen(false);
              push({ page: "settings", settingsSection: "shortcuts", title: "应用设置" });
            }}
            className="px-3.5 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] font-medium flex items-center gap-1.5 transition-colors bp-btn-press"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>去自定义快捷键</span>
          </button>
        </div>
      </div>
    </div>
  );
};
