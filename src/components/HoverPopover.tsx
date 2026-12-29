import React, { useEffect, useRef, useState } from "react";

interface Props {
  trigger: React.ReactNode;
  children: React.ReactNode;
  align?: "center" | "right" | "left";
  className?: string;
  onOpenChange?: (open: boolean) => void;
}

/**
 * B 站官方级悬停弹出容器：
 * 鼠标移入触发器立即展开，自带隐形桥接区（pt/pb）与 150ms 延迟收起，防止移动到面板时闪烁关闭。
 */
export const HoverPopover: React.FC<Props> = ({
  trigger,
  children,
  align = "center",
  className = "",
  onOpenChange,
}) => {
  const [open, setOpen] = useState(false);
  const openRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  const setOpenSafe = (next: boolean) => {
    if (openRef.current === next) return;
    openRef.current = next;
    setOpen(next);
    onOpenChangeRef.current?.(next);
  };

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (openRef.current) {
        openRef.current = false;
        onOpenChangeRef.current?.(false);
      }
    };
  }, []);

  const handleEnter = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setOpenSafe(true);
  };

  const handleLeave = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setOpenSafe(false);
    }, 150);
  };

  const alignClass =
    align === "left"
      ? "left-0"
      : align === "right"
      ? "right-0"
      : "left-1/2 -translate-x-1/2";

  return (
    <div
      className={`relative inline-flex items-center ${className}`}
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
    >
      {trigger}
      <div
        className={`absolute bottom-full ${alignClass} pb-2.5 z-50 transition-all duration-150 ${
          open
            ? "visible opacity-100 translate-y-0 scale-100 pointer-events-auto"
            : "invisible opacity-0 translate-y-1.5 scale-95 pointer-events-none"
        }`}
      >
        <div className="rounded-xl bg-[#18191C]/95 backdrop-blur-md border border-white/15 shadow-2xl text-white">
          {children}
        </div>
      </div>
    </div>
  );
};
