import type {
  PlayerKeyBindings,
  PlayerShortcutActionId,
  PlayerShortcutScope,
} from "../types/bilibili";

export type PlayerShortcutGroup = "playback" | "display" | "rate" | "assist";

export interface PlayerShortcutMeta {
  id: PlayerShortcutActionId;
  label: string;
  desc: string;
  group: PlayerShortcutGroup;
  defaultKey: string;
  supportsHold?: boolean;
}

/** 严格对齐 B 站官方默认播放快捷键 */
export const DEFAULT_PLAYER_KEY_BINDINGS: PlayerKeyBindings = {
  togglePlay: "Space",
  prevPart: "[",
  nextPart: "]",
  seekBackward: "ArrowLeft",
  seekForward: "ArrowRight",
  volumeUp: "ArrowUp",
  volumeDown: "ArrowDown",
  toggleFullscreen: "F",
  toggleWebFullscreen: "W",
  toggleWidescreen: "T",
  toggleDanmaku: "D",
  toggleMute: "M",
  togglePip: "P",
  toggleLightOff: "I",
  rateUp: "C",
  rateDown: "X",
  rateReset: "Z",
  seekBackward10: "J",
  seekForward10: "L",
  frameBackward: ",",
  frameForward: ".",
  manualAirdrop: "G",
  undoSponsorSkip: "Backspace",
  addBookmark: "B",
};

export const PLAYER_SHORTCUT_GROUP_LABELS: Record<PlayerShortcutGroup, string> = {
  playback: "播放与分集控制",
  display: "画面与弹幕开关",
  rate: "倍速与精调跳转",
  assist: "空降助手与辅助",
};

export const PLAYER_SHORTCUT_ITEMS: PlayerShortcutMeta[] = [
  {
    id: "togglePlay",
    label: "播放 / 暂停",
    desc: "切换视频播放或暂停状态",
    group: "playback",
    defaultKey: "Space",
  },
  {
    id: "prevPart",
    label: "上一集 / 上一 P",
    desc: "在多 P 或合集中切换上一集（兼容中文 【）",
    group: "playback",
    defaultKey: "[",
  },
  {
    id: "nextPart",
    label: "下一集 / 下一 P",
    desc: "在多 P 或合集中切换下一集（兼容中文 】）",
    group: "playback",
    defaultKey: "]",
  },
  {
    id: "seekBackward",
    label: "快退 5 秒",
    desc: "短按向后跳转 5 秒",
    group: "playback",
    defaultKey: "ArrowLeft",
    supportsHold: true,
  },
  {
    id: "seekForward",
    label: "快进 5 秒 / 长按倍速",
    desc: "短按快进 5 秒，长按触发临时高速倍速",
    group: "playback",
    defaultKey: "ArrowRight",
    supportsHold: true,
  },
  {
    id: "volumeUp",
    label: "音量 +5%",
    desc: "普通状态提高音量；长按快进期间提高临时倍速",
    group: "playback",
    defaultKey: "ArrowUp",
    supportsHold: true,
  },
  {
    id: "volumeDown",
    label: "音量 -5%",
    desc: "普通状态降低音量；长按快进期间降低临时倍速",
    group: "playback",
    defaultKey: "ArrowDown",
    supportsHold: true,
  },
  {
    id: "toggleMute",
    label: "静音开关",
    desc: "快速切换静音 / 恢复音量",
    group: "playback",
    defaultKey: "M",
  },
  {
    id: "toggleFullscreen",
    label: "系统全屏",
    desc: "进入或退出全屏播放",
    group: "display",
    defaultKey: "F",
  },
  {
    id: "toggleWebFullscreen",
    label: "网页全屏",
    desc: "铺满应用窗口播放",
    group: "display",
    defaultKey: "W",
  },
  {
    id: "toggleWidescreen",
    label: "宽屏模式",
    desc: "展开或收起宽屏播放视野",
    group: "display",
    defaultKey: "T",
  },
  {
    id: "toggleDanmaku",
    label: "弹幕开关",
    desc: "显示或隐藏实时弹幕",
    group: "display",
    defaultKey: "D",
  },
  {
    id: "togglePip",
    label: "画中画",
    desc: "开启或关闭系统级画中画悬浮窗",
    group: "display",
    defaultKey: "P",
  },
  {
    id: "toggleLightOff",
    label: "关灯模式",
    desc: "调暗播放器周围区域突出画面",
    group: "display",
    defaultKey: "I",
  },
  {
    id: "rateUp",
    label: "加速 +0.25x",
    desc: "提高基础播放倍速",
    group: "rate",
    defaultKey: "C",
  },
  {
    id: "rateDown",
    label: "减速 -0.25x",
    desc: "降低基础播放倍速",
    group: "rate",
    defaultKey: "X",
  },
  {
    id: "rateReset",
    label: "重置 1.0x 倍速",
    desc: "立即恢复常速播放",
    group: "rate",
    defaultKey: "Z",
  },
  {
    id: "seekBackward10",
    label: "快退 10 秒",
    desc: "大步向后跳转 10 秒",
    group: "rate",
    defaultKey: "J",
  },
  {
    id: "seekForward10",
    label: "快进 10 秒",
    desc: "大步向前跳转 10 秒",
    group: "rate",
    defaultKey: "L",
  },
  {
    id: "frameBackward",
    label: "上一帧（逐帧后退）",
    desc: "暂停并后退约 1 帧（1/30 秒，兼容中文 ，）",
    group: "rate",
    defaultKey: ",",
    supportsHold: true,
  },
  {
    id: "frameForward",
    label: "下一帧（逐帧前进）",
    desc: "暂停并前进约 1 帧（1/30 秒，兼容中文 。）",
    group: "rate",
    defaultKey: ".",
    supportsHold: true,
  },
  {
    id: "manualAirdrop",
    label: "手动空降跳过恰饭",
    desc: "立即跳过当前或下一处恰饭片段",
    group: "assist",
    defaultKey: "G",
  },
  {
    id: "undoSponsorSkip",
    label: "撤销恰饭跳过",
    desc: "刚自动跳过恰饭时回退到跳过前位置",
    group: "assist",
    defaultKey: "Backspace",
  },
  {
    id: "addBookmark",
    label: "添加时间书签",
    desc: "在当前播放时间点快速打书签并记录笔记",
    group: "assist",
    defaultKey: "B",
  },
];

export const ALL_PLAYER_SHORTCUT_ACTION_IDS: PlayerShortcutActionId[] = PLAYER_SHORTCUT_ITEMS.map(
  (i) => i.id
);

const MODIFIER_KEYS = new Set(["Control", "Alt", "Shift", "Meta"]);
const MODIFIER_CODES = new Set([
  "ControlLeft",
  "ControlRight",
  "AltLeft",
  "AltRight",
  "ShiftLeft",
  "ShiftRight",
  "MetaLeft",
  "MetaRight",
]);

const CODE_TO_KEY_MAP: Record<string, string> = {
  Space: "Space",
  BracketLeft: "[",
  BracketRight: "]",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Semicolon: ";",
  Quote: "'",
  Backslash: "\\",
  Minus: "-",
  Equal: "=",
  Backquote: "`",
  ArrowLeft: "ArrowLeft",
  ArrowRight: "ArrowRight",
  ArrowUp: "ArrowUp",
  ArrowDown: "ArrowDown",
  Backspace: "Backspace",
  Delete: "Delete",
  Enter: "Enter",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
};

const CHINESE_PUNCT_MAP: Record<string, string> = {
  "【": "[",
  "】": "]",
  "，": ",",
  "。": ".",
  "；": ";",
  "：": ";",
  "、": "\\",
  "“": "'",
  "”": "'",
  "‘": "'",
  "’": "'",
};

function normalizeBaseKeyToken(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || MODIFIER_KEYS.has(trimmed)) return null;
  if (CHINESE_PUNCT_MAP[trimmed]) return CHINESE_PUNCT_MAP[trimmed];
  if (trimmed === " ") return "Space";
  const lower = trimmed.toLowerCase();
  if (lower === "space" || lower === "spacebar" || lower === "空格") return "Space";
  if (lower === "arrowleft" || lower === "left") return "ArrowLeft";
  if (lower === "arrowright" || lower === "right") return "ArrowRight";
  if (lower === "arrowup" || lower === "up") return "ArrowUp";
  if (lower === "arrowdown" || lower === "down") return "ArrowDown";
  if (lower === "backspace" || lower === "退格") return "Backspace";
  if (lower === "delete" || lower === "del") return "Delete";
  if (lower === "enter") return "Enter";
  if (lower === "home") return "Home";
  if (lower === "end") return "End";
  if (lower === "pageup") return "PageUp";
  if (lower === "pagedown") return "PageDown";
  if (/^f([1-9]|1[0-2])$/.test(lower)) return lower.toUpperCase();
  if (/^[a-z0-9]$/i.test(trimmed)) return trimmed.toUpperCase();
  if (/^[\[\],./;'\-=`\\]$/.test(trimmed)) return trimmed;
  return null;
}

/** 规范化单键或组合键字符串；空串表示禁用该动作。 */
export function normalizePlayerKeySpec(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";

  const parts = trimmed
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return "";

  let hasCtrl = false;
  let hasAlt = false;
  let hasShift = false;
  let baseKey: string | null = null;

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === "ctrl" || lower === "control" || lower === "meta" || lower === "cmd") {
      hasCtrl = true;
    } else if (lower === "alt" || lower === "option") {
      hasAlt = true;
    } else if (lower === "shift") {
      hasShift = true;
    } else if (!baseKey) {
      baseKey = normalizeBaseKeyToken(part);
    } else {
      return "";
    }
  }

  if (!baseKey) return "";
  const tokens: string[] = [];
  if (hasCtrl) tokens.push("Ctrl");
  if (hasAlt) tokens.push("Alt");
  if (hasShift) tokens.push("Shift");
  tokens.push(baseKey);
  return tokens.join("+");
}

/** 优先按物理键 `code` 解析键盘事件，彻底兼容中文输入法下的 【】 及字母键。 */
export function formatPlayerKeyFromEvent(
  e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">
): string | null {
  if (e.code && MODIFIER_CODES.has(e.code)) return null;
  if (MODIFIER_KEYS.has(e.key)) return null;

  let baseKey: string | null = null;
  const code = e.code || "";
  if (CODE_TO_KEY_MAP[code]) {
    baseKey = CODE_TO_KEY_MAP[code];
  } else if (/^Key[A-Z]$/.test(code)) {
    baseKey = code.slice(3);
  } else if (/^Digit[0-9]$/.test(code)) {
    baseKey = code.slice(5);
  } else if (/^F([1-9]|1[0-2])$/.test(code)) {
    baseKey = code;
  } else if (/^Numpad[0-9]$/.test(code)) {
    baseKey = code.slice(6);
  } else {
    baseKey = normalizeBaseKeyToken(e.key);
  }

  if (!baseKey) return null;
  const tokens: string[] = [];
  if (e.ctrlKey || e.metaKey) tokens.push("Ctrl");
  if (e.altKey) tokens.push("Alt");
  if (e.shiftKey) tokens.push("Shift");
  tokens.push(baseKey);
  return tokens.join("+");
}

export function matchPlayerKeyEvent(
  e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">,
  spec?: string
): boolean {
  const expected = normalizePlayerKeySpec(spec);
  if (!expected) return false;
  const actual = formatPlayerKeyFromEvent(e);
  return actual !== null && actual === expected;
}

export function normalizePlayerShortcutScope(raw?: unknown): PlayerShortcutScope {
  return raw === "desktop-global" ? "desktop-global" : "player-only";
}

/** 与 B 站官方默认合并；显式传入 "" 会保留禁用状态。 */
export function normalizePlayerKeyBindings(raw?: unknown): PlayerKeyBindings {
  const next: PlayerKeyBindings = { ...DEFAULT_PLAYER_KEY_BINDINGS };
  if (!raw || typeof raw !== "object") return next;
  const record = raw as Record<string, unknown>;
  for (const id of ALL_PLAYER_SHORTCUT_ACTION_IDS) {
    if (Object.prototype.hasOwnProperty.call(record, id)) {
      const val = record[id];
      if (typeof val === "string") {
        next[id] = val.trim() === "" ? "" : normalizePlayerKeySpec(val) || DEFAULT_PLAYER_KEY_BINDINGS[id];
      }
    }
  }
  return next;
}

export function formatPlayerKeyDisplay(spec: string): string {
  const norm = normalizePlayerKeySpec(spec);
  if (!norm) return "未绑定";
  const parts = norm.split("+");
  const displayParts = parts.map((p) => {
    switch (p) {
      case "Space":
        return "空格";
      case "[":
        return "[ / 【";
      case "]":
        return "] / 】";
      case ",":
        return ", / ，";
      case ".":
        return ". / 。";
      case "ArrowLeft":
        return "←";
      case "ArrowRight":
        return "→";
      case "ArrowUp":
        return "↑";
      case "ArrowDown":
        return "↓";
      case "Backspace":
        return "退格";
      default:
        return p;
    }
  });
  return displayParts.join(" + ");
}

/** 逐帧步进默认间隔（约 1/30 秒） */
export const FRAME_STEP_SECONDS = 1 / 30;

/** 按方向前后步进一帧并严格钳制在 [0, duration] 区间 */
export function computeFrameStepTarget(
  currentTime: number,
  direction: -1 | 1,
  duration: number
): number {
  const safeCurrent = Number.isFinite(currentTime) ? Math.max(0, currentTime) : 0;
  const raw = safeCurrent + direction * FRAME_STEP_SECONDS;
  if (Number.isFinite(duration) && duration > 0) {
    return Math.max(0, Math.min(duration, raw));
  }
  return Math.max(0, raw);
}

/** 格式化逐帧步进 HUD 精确时间戳（MM:SS.mmm 或 H:MM:SS.mmm） */
export function formatFrameTimestamp(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad2 = (n: number) => String(n).padStart(2, "0");
  const pad3 = (n: number) => String(n).padStart(3, "0");
  if (hrs > 0) {
    return `${hrs}:${pad2(mins)}:${pad2(secs)}.${pad3(ms)}`;
  }
  return `${pad2(mins)}:${pad2(secs)}.${pad3(ms)}`;
}
