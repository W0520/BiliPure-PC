import React from "react";

export type EmptyStateVariant =
  | "search"
  | "fav"
  | "downloads"
  | "login"
  | "ai-inbox"
  | "audio"
  | "generic";

export interface EmptyStateProps {
  variant: EmptyStateVariant;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}

function renderIllustration(variant: EmptyStateVariant) {
  const glowStyle: React.CSSProperties = {
    filter: "drop-shadow(0 0 10px var(--accent-glow))",
  };

  switch (variant) {
    case "search":
      return (
        <svg viewBox="0 0 80 80" fill="none" className="h-16 w-16" style={glowStyle} aria-hidden="true">
          <circle cx="36" cy="36" r="24" fill="var(--accent-soft)" />
          <circle cx="35" cy="35" r="16" stroke="var(--accent)" strokeWidth="2.5" />
          <path d="M46.5 46.5L60 60" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" />
          <path d="M29 31C30.8 28.6 33.4 27.5 36 27.5" stroke="currentColor" strokeOpacity="0.45" strokeWidth="2" strokeLinecap="round" />
          <circle cx="58" cy="22" r="2" fill="var(--accent)" />
        </svg>
      );
    case "fav":
      return (
        <svg viewBox="0 0 80 80" fill="none" className="h-16 w-16" style={glowStyle} aria-hidden="true">
          <rect x="14" y="22" width="52" height="40" rx="8" fill="var(--accent-soft)" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
          <path d="M14 28C14 24.686 16.686 22 20 22H31L36 28H60C63.314 28 66 30.686 66 34V54C66 57.314 63.314 60 60 60H20C16.686 60 14 57.314 14 54V28Z" stroke="currentColor" strokeOpacity="0.35" strokeWidth="2" />
          <path
            d="M40 35L42.6 40.3L48.5 41.1L44.2 45.2L45.2 51L40 48.2L34.8 51L35.8 45.2L31.5 41.1L37.4 40.3L40 35Z"
            stroke="var(--accent)"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "downloads":
      return (
        <svg viewBox="0 0 80 80" fill="none" className="h-16 w-16" style={glowStyle} aria-hidden="true">
          <circle cx="40" cy="34" r="20" fill="var(--accent-soft)" />
          <path d="M40 20V44" stroke="var(--accent)" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M31 36L40 45L49 36" stroke="var(--accent)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M20 50V55C20 57.761 22.239 60 25 60H55C57.761 60 60 57.761 60 55V50" stroke="currentColor" strokeOpacity="0.4" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      );
    case "login":
      return (
        <svg viewBox="0 0 80 80" fill="none" className="h-16 w-16" style={glowStyle} aria-hidden="true">
          <circle cx="40" cy="40" r="24" fill="var(--accent-soft)" />
          <circle cx="40" cy="32" r="9" stroke="var(--accent)" strokeWidth="2.4" />
          <path d="M24 55C26.5 47.8 32.6 44 40 44C47.4 44 53.5 47.8 56 55" stroke="var(--accent)" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M18 24V18H24M56 18H62V24M18 56V62H24M56 62H62V56" stroke="currentColor" strokeOpacity="0.35" strokeWidth="2" strokeLinecap="round" />
        </svg>
      );
    case "ai-inbox":
      return (
        <svg viewBox="0 0 80 80" fill="none" className="h-16 w-16" style={glowStyle} aria-hidden="true">
          <rect x="18" y="34" width="44" height="26" rx="7" fill="var(--accent-soft)" stroke="currentColor" strokeOpacity="0.3" strokeWidth="2" />
          <path d="M18 45H31L34 50H46L49 45H62" stroke="currentColor" strokeOpacity="0.4" strokeWidth="2" strokeLinejoin="round" />
          <path d="M40 16L42.8 23.2L50 26L42.8 28.8L40 36L37.2 28.8L30 26L37.2 23.2L40 16Z" stroke="var(--accent)" strokeWidth="2.2" strokeLinejoin="round" />
          <circle cx="56" cy="21" r="2" fill="var(--accent)" />
        </svg>
      );
    case "audio":
      return (
        <svg viewBox="0 0 80 80" fill="none" className="h-16 w-16" style={glowStyle} aria-hidden="true">
          <circle cx="40" cy="40" r="24" fill="var(--accent-soft)" />
          <path d="M22 44V39C22 29.059 30.059 21 40 21C49.941 21 58 29.059 58 39V44" stroke="currentColor" strokeOpacity="0.4" strokeWidth="2.4" strokeLinecap="round" />
          <rect x="18" y="42" width="8" height="16" rx="4" stroke="var(--accent)" strokeWidth="2.2" />
          <rect x="54" y="42" width="8" height="16" rx="4" stroke="var(--accent)" strokeWidth="2.2" />
          <path d="M34 45V39M40 48V35M46 44V40" stroke="var(--accent)" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      );
    case "generic":
    default:
      return (
        <svg viewBox="0 0 80 80" fill="none" className="h-16 w-16" style={glowStyle} aria-hidden="true">
          <rect x="16" y="22" width="48" height="36" rx="10" fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth="2.2" />
          <path d="M29 40H51" stroke="var(--accent)" strokeWidth="2.5" strokeLinecap="round" opacity="0.7" />
          <circle cx="30" cy="32" r="2" fill="var(--accent)" />
          <circle cx="50" cy="32" r="2" fill="var(--accent)" />
        </svg>
      );
  }
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  variant,
  title,
  description,
  action,
  className = "",
}) => {
  return (
    <div
      className={`flex flex-col items-center justify-center px-6 py-12 text-center select-none ${className}`}
    >
      <div className="mb-3 text-[var(--text-muted)]">{renderIllustration(variant)}</div>
      <h3 className="text-sm font-semibold text-[var(--text-primary)]">{title}</h3>
      {description && (
        <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-[var(--text-muted)]">
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
};
