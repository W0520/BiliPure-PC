import React from "react";

export interface ToggleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
  size?: "sm" | "md";
  className?: string;
  id?: string;
  testId?: string;
}

export const ToggleSwitch: React.FC<ToggleSwitchProps> = ({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
  size = "md",
  className = "",
  id,
  testId,
}) => {
  const isSm = size === "sm";

  const handleToggle = () => {
    if (disabled) return;
    onChange(!checked);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      handleToggle();
    }
  };

  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      data-testid={testId}
      disabled={disabled}
      onClick={handleToggle}
      onKeyDown={handleKeyDown}
      className={`relative inline-flex shrink-0 items-center rounded-full border transition-[background-color,border-color,box-shadow,opacity] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--bg-window)] ${
        isSm ? "h-[18px] w-8" : "h-[22px] w-10"
      } ${
        checked
          ? "border-transparent bg-[var(--accent)] shadow-[0_0_12px_var(--accent-glow)]"
          : "border-[var(--border-color)] bg-[var(--bg-hover)]"
      } ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"} ${className}`}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none inline-block rounded-full bg-white shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          isSm ? "h-3.5 w-3.5" : "h-4 w-4"
        } ${
          checked
            ? isSm
              ? "translate-x-[15px]"
              : "translate-x-[21px]"
            : isSm
            ? "translate-x-[1px]"
            : "translate-x-[2px]"
        }`}
      />
    </button>
  );
};
