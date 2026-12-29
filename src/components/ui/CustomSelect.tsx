import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

export interface CustomSelectOption<T extends string = string> {
  value: T;
  label: string;
  desc?: string;
  badge?: string;
  disabled?: boolean;
}

export interface CustomSelectGroup<T extends string = string> {
  label: string;
  options: CustomSelectOption<T>[];
}

export interface CustomSelectProps<T extends string = string> {
  value: T;
  onChange: (value: T) => void;
  options?: CustomSelectOption<T>[];
  groups?: CustomSelectGroup<T>[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
  testId?: string;
}

interface MenuCoords {
  left: number;
  top?: number;
  bottom?: number;
  width: number;
  maxHeight: number;
  placement: "top" | "bottom";
}

export function CustomSelect<T extends string = string>({
  value,
  onChange,
  options,
  groups,
  placeholder = "请选择",
  disabled = false,
  className = "",
  ariaLabel,
  testId,
}: CustomSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [coords, setCoords] = useState<MenuCoords | null>(null);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const normalizedGroups = useMemo<CustomSelectGroup<T>[]>(() => {
    if (groups && groups.length > 0) return groups;
    if (options && options.length > 0) return [{ label: "", options }];
    return [];
  }, [groups, options]);

  const flatEnabledOptions = useMemo(() => {
    const list: CustomSelectOption<T>[] = [];
    for (const grp of normalizedGroups) {
      for (const opt of grp.options) {
        if (!opt.disabled) list.push(opt);
      }
    }
    return list;
  }, [normalizedGroups]);

  const selectedOption = useMemo(() => {
    for (const grp of normalizedGroups) {
      const found = grp.options.find((opt) => opt.value === value);
      if (found) return found;
    }
    return undefined;
  }, [normalizedGroups, value]);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger || typeof window === "undefined") return;
    const rect = trigger.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;
    const margin = 8;
    const gap = 6;
    const idealMaxH = 300;
    const spaceBelow = viewportH - rect.bottom - margin - gap;
    const spaceAbove = rect.top - margin - gap;
    const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;

    const width = Math.min(Math.max(rect.width, 220), Math.max(220, viewportW - margin * 2));
    const left = Math.max(margin, Math.min(rect.left, viewportW - width - margin));

    if (openUp) {
      setCoords({
        left,
        bottom: viewportH - rect.top + gap,
        width,
        maxHeight: Math.max(120, Math.min(idealMaxH, spaceAbove)),
        placement: "top",
      });
    } else {
      setCoords({
        left,
        top: rect.bottom + gap,
        width,
        maxHeight: Math.max(120, Math.min(idealMaxH, spaceBelow)),
        placement: "bottom",
      });
    }
  }, []);

  const openMenu = useCallback(() => {
    if (disabled) return;
    updatePosition();
    const idx = flatEnabledOptions.findIndex((o) => o.value === value);
    setActiveIndex(idx >= 0 ? idx : flatEnabledOptions.length > 0 ? 0 : -1);
    setOpen(true);
  }, [disabled, flatEnabledOptions, updatePosition, value]);

  const closeMenu = useCallback((restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      closeMenu(false);
    };
    const handleReposition = () => updatePosition();

    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [open, updatePosition, closeMenu]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    const targetBtn = optionRefs.current[activeIndex];
    targetBtn?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex]);

  const handleSelect = (opt: CustomSelectOption<T>) => {
    if (opt.disabled) return;
    onChange(opt.value);
    closeMenu(true);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openMenu();
      }
      return;
    }

    if (e.key === "Escape") {
      e.preventDefault();
      closeMenu(true);
      return;
    }

    if (flatEnabledOptions.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % flatEnabledOptions.length);
      return;
    }

    if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? flatEnabledOptions.length - 1 : prev - 1));
      return;
    }

    if (e.key === "Enter") {
      e.preventDefault();
      const current = flatEnabledOptions[activeIndex];
      if (current) handleSelect(current);
    }
  };

  let enabledCursor = -1;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={ariaLabel}
        data-testid={testId}
        disabled={disabled}
        onClick={() => (open ? closeMenu(false) : openMenu())}
        onKeyDown={handleKeyDown}
        className={`bp-btn-press inline-flex items-center justify-between gap-2 rounded-lg border border-[var(--border-color)] bg-[var(--bg-input)] px-3 py-1.5 text-left text-xs text-[var(--text-primary)] transition-[border-color,background-color,box-shadow] duration-150 hover:border-[var(--accent)]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50 ${
          open ? "border-[var(--accent)] ring-2 ring-[var(--accent-soft)]" : ""
        } ${className}`}
      >
        <span className="flex min-w-0 items-center gap-2 truncate">
          <span className={`truncate ${selectedOption ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]"}`}>
            {selectedOption ? selectedOption.label : placeholder}
          </span>
          {selectedOption?.badge && (
            <span className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium bg-[var(--accent-soft)] text-[var(--accent)]">
              {selectedOption.badge}
            </span>
          )}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform duration-200 ${
            open ? "rotate-180 text-[var(--accent)]" : ""
          }`}
        />
      </button>

      {open &&
        coords &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            onKeyDown={handleKeyDown}
            style={{
              position: "fixed",
              left: `${coords.left}px`,
              top: coords.top !== undefined ? `${coords.top}px` : undefined,
              bottom: coords.bottom !== undefined ? `${coords.bottom}px` : undefined,
              width: `${coords.width}px`,
              maxHeight: `${coords.maxHeight}px`,
              transformOrigin: coords.placement === "top" ? "bottom center" : "top center",
              zIndex: 9999,
            }}
            className="bp-glass-popover bp-popover-enter overflow-y-auto rounded-xl p-1.5 text-xs"
          >
            {normalizedGroups.map((grp, gIdx) => (
              <div key={grp.label || `group-${gIdx}`} className={gIdx > 0 ? "mt-1.5 pt-1.5 border-t border-[var(--divider-color)]" : ""}>
                {grp.label && (
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    {grp.label}
                  </div>
                )}
                <div className="space-y-0.5">
                  {grp.options.map((opt) => {
                    const isSelected = opt.value === value;
                    const myEnabledIdx = opt.disabled ? -1 : ++enabledCursor;
                    const isFocused = !opt.disabled && myEnabledIdx === activeIndex;

                    return (
                      <button
                        key={opt.value}
                        ref={(el) => {
                          if (myEnabledIdx >= 0) {
                            optionRefs.current[myEnabledIdx] = el;
                          }
                        }}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        disabled={opt.disabled}
                        onMouseEnter={() => {
                          if (myEnabledIdx >= 0) setActiveIndex(myEnabledIdx);
                        }}
                        onClick={() => handleSelect(opt)}
                        className={`flex w-full items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors ${
                          opt.disabled
                            ? "cursor-not-allowed opacity-45"
                            : isSelected
                            ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                            : isFocused
                            ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                            : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className={`truncate ${isSelected ? "font-semibold" : "font-medium"}`}>
                              {opt.label}
                            </span>
                            {opt.badge && (
                              <span
                                className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                  isSelected
                                    ? "bg-[var(--accent)] text-white"
                                    : "bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                                }`}
                              >
                                {opt.badge}
                              </span>
                            )}
                          </div>
                          {opt.desc && (
                            <p className="mt-0.5 text-[11px] leading-snug text-[var(--text-muted)] line-clamp-2">
                              {opt.desc}
                            </p>
                          )}
                        </div>
                        {isSelected && <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>,
          document.body
        )}
    </>
  );
}
