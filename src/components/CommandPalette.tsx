import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  Compass,
  CornerDownLeft,
  History,
  Link2,
  Loader2,
  Search,
  Settings,
  X,
} from "lucide-react";
import { apiResolveB23ShortUrl } from "../services/api";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import { useNavStore } from "../store/navStore";
import {
  buildCommandPaletteGroups,
  type CommandPaletteGroupId,
  type CommandPaletteItem,
} from "../utils/commandPalette";
import { resolveCustomShortcutRoute } from "../utils/customShortcuts";
import { parseBiliVideoInput } from "../utils/format";

const GROUP_ICONS: Record<CommandPaletteGroupId, React.ReactNode> = {
  direct: <Link2 className="w-4 h-4 text-[var(--accent)]" />,
  page: <Compass className="w-4 h-4 text-[#00AEEC]" />,
  settings: <Settings className="w-4 h-4 text-amber-500" />,
  notes: <Bookmark className="w-4 h-4 text-[var(--accent)]" />,
  local: <History className="w-4 h-4 text-emerald-500" />,
  search: <Search className="w-4 h-4 text-[var(--text-muted)]" />,
};

export const CommandPalette: React.FC = () => {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    setShortcutCheatsheetOpen,
    user,
    setLoginModalOpen,
    showToast,
  } = useAppStore();
  const { data: localData, addSearchHistory } = useLocalStore();
  const { push, openInNewTab } = useNavStore();

  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [resolving, setResolving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Record<number, HTMLButtonElement | null>>({});

  const groups = useMemo(
    () =>
      buildCommandPaletteGroups({
        query,
        customShortcuts: localData.uiPreferences?.customShortcuts || [],
        localHistory: localData.localHistory || [],
        localFolders: localData.localFolders || [],
        videoNotes: localData.videoNotes || [],
        userMid: user.mid,
      }),
    [
      query,
      localData.uiPreferences?.customShortcuts,
      localData.localHistory,
      localData.localFolders,
      localData.videoNotes,
      user.mid,
    ]
  );

  const flatItems = useMemo(() => {
    const out: CommandPaletteItem[] = [];
    for (const grp of groups) {
      for (const item of grp.items) out.push(item);
    }
    return out;
  }, [groups]);

  useEffect(() => {
    if (!commandPaletteOpen) return;
    setQuery("");
    setActiveIndex(0);
    setResolving(false);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [commandPaletteOpen]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!commandPaletteOpen) return;
    itemRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, commandPaletteOpen]);

  if (!commandPaletteOpen) return null;

  const closePalette = () => {
    setCommandPaletteOpen(false);
  };

  const executeItem = async (item: CommandPaletteItem) => {
    if (resolving) return;

    if (item.action === "open-shortcut-cheatsheet") {
      closePalette();
      setShortcutCheatsheetOpen(true);
      return;
    }

    if (item.directTarget) {
      if (item.directTarget.kind === "b23" && item.directTarget.shortUrl) {
        setResolving(true);
        try {
          const resolved = await apiResolveB23ShortUrl(
            item.directTarget.shortUrl,
            localData.settings.mockMode
          );
          const parsed = parseBiliVideoInput(resolved);
          if (!parsed) {
            showToast("短链已解析，但未识别到有效视频/番剧编号", "error");
            return;
          }
          addSearchHistory(query.trim());
          closePalette();
          if (parsed.liveRoomId) {
            push({
              page: "live-room",
              liveRoomId: parsed.liveRoomId,
              title: `直播间 ${parsed.liveRoomId}`,
            });
          } else if (parsed.epId || parsed.seasonId) {
            push({ page: "bangumi", seasonId: parsed.seasonId, epId: parsed.epId });
          } else {
            push({ page: "video", bvid: parsed.bvid || `av${parsed.aid}` });
          }
        } catch (e: any) {
          showToast(`解析 b23.tv 短链失败：${String(e?.message || e)}`, "error");
        } finally {
          setResolving(false);
        }
        return;
      }

      const parsed = item.directTarget.parsed;
      if (parsed) {
        addSearchHistory(query.trim());
        closePalette();
        if (parsed.liveRoomId) {
          push({
            page: "live-room",
            liveRoomId: parsed.liveRoomId,
            title: `直播间 ${parsed.liveRoomId}`,
          });
        } else if (parsed.epId || parsed.seasonId) {
          push({ page: "bangumi", seasonId: parsed.seasonId, epId: parsed.epId });
        } else {
          push({ page: "video", bvid: parsed.bvid || `av${parsed.aid}` });
        }
      }
      return;
    }

    if (item.customShortcut) {
      const sc = item.customShortcut;
      const route = resolveCustomShortcutRoute(sc, user.mid);
      if (!route) {
        closePalette();
        if (sc.targetType === "route" && sc.targetValue === "my-space") {
          setLoginModalOpen(true);
          showToast("请先登录后再访问我的空间", "info");
        } else {
          showToast(`快捷方式「${sc.label}」目标无效`, "error");
        }
        return;
      }
      closePalette();
      if (sc.openInNewTab) {
        openInNewTab(route, true);
      } else {
        push(route);
      }
      return;
    }

    if (item.route) {
      closePalette();
      push(item.route);
      return;
    }

    if (item.searchKeyword) {
      addSearchHistory(item.searchKeyword);
      closePalette();
      push({ page: "search", keyword: item.searchKeyword });
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closePalette();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (flatItems.length === 0) return;
      setActiveIndex((idx) => (idx + 1) % flatItems.length);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (flatItems.length === 0) return;
      setActiveIndex((idx) => (idx - 1 + flatItems.length) % flatItems.length);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const target = flatItems[activeIndex];
      if (target) {
        void executeItem(target);
      }
    }
  };

  let runningIndex = 0;

  return (
    <div
      data-testid="command-palette-overlay"
      onClick={closePalette}
      className="fixed inset-0 z-[85] bg-black/45 backdrop-blur-sm flex items-start justify-center pt-[12vh] px-4"
    >
      <div
        data-testid="command-palette"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[620px] rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden bp-popover-enter"
      >
        <div className="h-12 px-4 border-b border-[var(--divider-color)] flex items-center gap-2.5">
          {resolving ? (
            <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)] shrink-0" />
          ) : (
            <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          )}
          <input
            ref={inputRef}
            data-testid="command-palette-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="输入页面、设置项（如 代理/热更新/快捷键/字幕）、历史标题，或粘贴 BV / b23.tv 直达..."
            className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="清空输入"
              className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={closePalette}
            className="px-1.5 py-0.5 rounded border border-[var(--border-color)] text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            Esc
          </button>
        </div>

        <div className="max-h-[420px] overflow-y-auto py-2 px-2 space-y-2">
          {groups.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              未找到匹配入口
            </div>
          ) : (
            groups.map((grp) => (
              <div key={grp.id} className="space-y-0.5">
                <div className="px-2.5 py-1 text-[11px] font-semibold text-[var(--text-muted)]">
                  {grp.label}
                </div>
                {grp.items.map((item) => {
                  const idx = runningIndex++;
                  const active = idx === activeIndex;
                  return (
                    <button
                      key={item.id}
                      ref={(el) => {
                        itemRefs.current[idx] = el;
                      }}
                      type="button"
                      data-testid={`command-item-${item.id}`}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => void executeItem(item)}
                      className={`w-full px-3 py-2 rounded-xl flex items-center gap-3 text-left transition-colors ${
                        active
                          ? "bg-[var(--accent-soft)] text-[var(--text-primary)]"
                          : "hover:bg-[var(--bg-hover)] text-[var(--text-primary)]"
                      }`}
                    >
                      <span className="w-7 h-7 rounded-lg bg-[var(--bg-elevated)] flex items-center justify-center shrink-0">
                        {GROUP_ICONS[item.groupId]}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-medium truncate">{item.title}</div>
                        {item.subtitle && (
                          <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                            {item.subtitle}
                          </div>
                        )}
                      </div>
                      {item.badge && (
                        <span className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] text-[10px] text-[var(--text-secondary)] shrink-0">
                          {item.badge}
                        </span>
                      )}
                      {active && (
                        <CornerDownLeft className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="h-8 px-4 border-t border-[var(--divider-color)] bg-[var(--bg-rail)]/60 flex items-center justify-between text-[10px] text-[var(--text-muted)]">
          <span>↑ ↓ 选择 · Enter 打开 · Esc 关闭</span>
          <span>支持 BV / av / ep / ss / b23.tv 直达播放</span>
        </div>
      </div>
    </div>
  );
};
