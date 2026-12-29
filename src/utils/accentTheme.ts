export type AccentThemeId =
  | "sakura-pink"
  | "crimson-red"
  | "flame-orange"
  | "amber-yellow"
  | "emerald-green"
  | "prism-cyan"
  | "sky-blue"
  | "indigo-blue"
  | "aurora-purple"
  | "neon-magenta";

export interface AccentThemePreset {
  id: AccentThemeId;
  label: string;
  desc: string;
  accent: string;
  hover: string;
  rgb: string;
  soft: string;
  glow: string;
  foreground: string;
  isDefault?: boolean;
}

export const DEFAULT_ACCENT_THEME: AccentThemeId = "sakura-pink";

export const ACCENT_THEMES: Record<AccentThemeId, AccentThemePreset> = {
  "sakura-pink": {
    id: "sakura-pink",
    label: "樱粉",
    desc: "经典 B 站主打樱花粉（默认）",
    accent: "#FB7299",
    hover: "#FC8BAB",
    rgb: "251, 114, 153",
    soft: "rgba(251, 114, 153, 0.14)",
    glow: "rgba(251, 114, 153, 0.28)",
    foreground: "#FFFFFF",
    isDefault: true,
  },
  "crimson-red": {
    id: "crimson-red",
    label: "正红",
    desc: "热忱鲜明正红，醒目锐利",
    accent: "#EF4444",
    hover: "#F87171",
    rgb: "239, 68, 68",
    soft: "rgba(239, 68, 68, 0.14)",
    glow: "rgba(239, 68, 68, 0.28)",
    foreground: "#FFFFFF",
  },
  "flame-orange": {
    id: "flame-orange",
    label: "亮橙",
    desc: "元气炽热亮橙，温暖活力",
    accent: "#F97316",
    hover: "#FB923C",
    rgb: "249, 115, 22",
    soft: "rgba(249, 115, 22, 0.14)",
    glow: "rgba(249, 115, 22, 0.28)",
    foreground: "#FFFFFF",
  },
  "amber-yellow": {
    id: "amber-yellow",
    label: "明黄",
    desc: "清朗明快柠檬琥珀黄（深色前景）",
    accent: "#EAB308",
    hover: "#FACC15",
    rgb: "234, 179, 8",
    soft: "rgba(234, 179, 8, 0.14)",
    glow: "rgba(234, 179, 8, 0.28)",
    foreground: "#18181B",
  },
  "emerald-green": {
    id: "emerald-green",
    label: "翠绿",
    desc: "清新自然翡翠绿（深色前景）",
    accent: "#22C55E",
    hover: "#4ADE80",
    rgb: "34, 197, 94",
    soft: "rgba(34, 197, 94, 0.14)",
    glow: "rgba(34, 197, 94, 0.28)",
    foreground: "#052E16",
  },
  "prism-cyan": {
    id: "prism-cyan",
    label: "亮青",
    desc: "通透冷萃棱镜青（深色前景）",
    accent: "#06B6D4",
    hover: "#22D3EE",
    rgb: "6, 182, 212",
    soft: "rgba(6, 182, 212, 0.14)",
    glow: "rgba(6, 182, 212, 0.28)",
    foreground: "#083344",
  },
  "sky-blue": {
    id: "sky-blue",
    label: "纯蓝",
    desc: "澄澈晴空纯蓝，清爽耐看",
    accent: "#3B82F6",
    hover: "#60A5FA",
    rgb: "59, 130, 246",
    soft: "rgba(59, 130, 246, 0.14)",
    glow: "rgba(59, 130, 246, 0.28)",
    foreground: "#FFFFFF",
  },
  "indigo-blue": {
    id: "indigo-blue",
    label: "靛蓝",
    desc: "沉稳理性靛蓝，适合长时专注",
    accent: "#6366F1",
    hover: "#818CF8",
    rgb: "99, 102, 241",
    soft: "rgba(99, 102, 241, 0.14)",
    glow: "rgba(99, 102, 241, 0.28)",
    foreground: "#FFFFFF",
  },
  "aurora-purple": {
    id: "aurora-purple",
    label: "极光紫",
    desc: "深邃极光紫韵，沉浸高级感",
    accent: "#A855F7",
    hover: "#C084FC",
    rgb: "168, 85, 247",
    soft: "rgba(168, 85, 247, 0.14)",
    glow: "rgba(168, 85, 247, 0.28)",
    foreground: "#FFFFFF",
  },
  "neon-magenta": {
    id: "neon-magenta",
    label: "品红",
    desc: "明艳霓虹品红，潮流张力",
    accent: "#EC4899",
    hover: "#F472B6",
    rgb: "236, 72, 153",
    soft: "rgba(236, 72, 153, 0.14)",
    glow: "rgba(236, 72, 153, 0.28)",
    foreground: "#FFFFFF",
  },
};

export const ACCENT_THEME_LIST: AccentThemePreset[] = [
  ACCENT_THEMES["sakura-pink"],
  ACCENT_THEMES["crimson-red"],
  ACCENT_THEMES["flame-orange"],
  ACCENT_THEMES["amber-yellow"],
  ACCENT_THEMES["emerald-green"],
  ACCENT_THEMES["prism-cyan"],
  ACCENT_THEMES["sky-blue"],
  ACCENT_THEMES["indigo-blue"],
  ACCENT_THEMES["aurora-purple"],
  ACCENT_THEMES["neon-magenta"],
];

const LEGACY_THEME_MAP: Record<string, AccentThemeId> = {
  sakura: "sakura-pink",
  pink: "sakura-pink",
  prism: "prism-cyan",
  cyan: "prism-cyan",
  aurora: "aurora-purple",
  purple: "aurora-purple",
  amber: "amber-yellow",
  "amber-gold": "amber-yellow",
  gold: "amber-yellow",
  red: "crimson-red",
  orange: "flame-orange",
  green: "emerald-green",
  blue: "sky-blue",
  indigo: "indigo-blue",
  magenta: "neon-magenta",
};

export function normalizeAccentTheme(raw?: unknown): AccentThemeId {
  if (typeof raw !== "string") return DEFAULT_ACCENT_THEME;
  const key = raw.trim().toLowerCase();
  if (key in ACCENT_THEMES) {
    return key as AccentThemeId;
  }
  if (key in LEGACY_THEME_MAP) {
    return LEGACY_THEME_MAP[key];
  }
  return DEFAULT_ACCENT_THEME;
}

export function applyAccentThemeToDom(id?: AccentThemeId | unknown): void {
  if (typeof document === "undefined") return;
  const normalized = normalizeAccentTheme(id);
  const preset = ACCENT_THEMES[normalized];
  const root = document.documentElement;
  root.style.setProperty("--accent", preset.accent);
  root.style.setProperty("--accent-hover", preset.hover);
  root.style.setProperty("--accent-soft", preset.soft);
  root.style.setProperty("--accent-glow", preset.glow);
  root.style.setProperty("--accent-rgb", preset.rgb);
  root.style.setProperty("--accent-foreground", preset.foreground);
  root.style.setProperty("--brand-pink", preset.accent);
  root.style.setProperty("--brand-pink-hover", preset.hover);
  root.setAttribute("data-accent-theme", normalized);
}
