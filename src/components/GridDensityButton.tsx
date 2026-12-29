import React, { useEffect, useRef, useState } from "react";
import { Check, LayoutGrid } from "lucide-react";
import { useLocalStore } from "../store/localStore";
import { GRID_DENSITY_OPTIONS } from "../utils/uiPreferences";

interface Props {
  className?: string;
}

export const GridDensityButton: React.FC<Props> = ({ className = "" }) => {
  const { data, updateUiPreferences } = useLocalStore();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const currentDensity = data.uiPreferences?.gridDensity || "auto";
  const currentMeta =
    GRID_DENSITY_OPTIONS.find((o) => o.id === currentDensity) || GRID_DENSITY_OPTIONS[0];

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className={`relative inline-block ${className}`}>
      <button
        type="button"
        data-testid="grid-density-btn"
        onClick={() => setOpen((v) => !v)}
        title={`视频网格密度：${currentMeta.label}`}
        className={`h-7 px-2.5 rounded-lg border text-xs flex items-center gap-1.5 transition-colors ${
          open
            ? "border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-soft)]"
            : "border-[var(--border-color)] bg-[var(--bg-card)]/70 text-[var(--text-muted)] hover:text-[var(--accent)] hover:border-[var(--accent)]/60"
        }`}
      >
        <LayoutGrid className="w-3.5 h-3.5" />
        <span>{currentMeta.shortLabel}</span>
      </button>

      {open && (
        <div
          data-testid="grid-density-popover"
          className="absolute right-0 top-full mt-1.5 w-48 rounded-xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-2xl p-1.5 z-50 text-xs"
        >
          <div className="px-2.5 py-1 text-[11px] font-medium text-[var(--text-muted)] border-b border-[var(--divider-color)] mb-1">
            视频网格密度
          </div>
          {GRID_DENSITY_OPTIONS.map((opt) => {
            const active = currentDensity === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`grid-density-option-${opt.id}`}
                onClick={() => {
                  updateUiPreferences({ gridDensity: opt.id });
                  setOpen(false);
                }}
                className={`w-full px-2.5 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 transition-colors ${
                  active
                    ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                    : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                <div>
                  <div>{opt.label}</div>
                  <div className="text-[10px] text-[var(--text-muted)]">{opt.desc}</div>
                </div>
                {active && <Check className="w-3.5 h-3.5 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
