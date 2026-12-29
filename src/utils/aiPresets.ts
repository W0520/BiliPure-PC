import type { AiFeedMode, AiTargetClient } from "../types/bilibili";

export type { AiFeedMode, AiTargetClient };

export interface AiClientPreset {
  id: AiTargetClient;
  label: string;
  shortLabel: string;
  group: string;
  badge: string;
  desc: string;
}

export interface AiClientGroup {
  group: string;
  items: AiClientPreset[];
}

export const AI_CLIENT_GROUPS: AiClientGroup[] = [
  {
    group: "通用",
    items: [
      {
        id: "local",
        label: "通用本地目录（默认）",
        shortLabel: "本地 AI",
        group: "通用",
        badge: "context.md",
        desc: "导出标准 context.md 与 context.json，适配任意本地大模型与对话工具",
      },
    ],
  },
  {
    group: "编程 Agent",
    items: [
      {
        id: "codex",
        label: "OpenAI Codex",
        shortLabel: "Codex",
        group: "编程 Agent",
        badge: "AGENTS.md",
        desc: "随包生成 AGENTS.md 协作规范与时间轴约束",
      },
      {
        id: "claude-code",
        label: "Claude Code",
        shortLabel: "Claude",
        group: "编程 Agent",
        badge: "CLAUDE.md",
        desc: "随包生成 CLAUDE.md 指令指南，适配终端工作流",
      },
      {
        id: "gemini-cli",
        label: "Gemini CLI",
        shortLabel: "Gemini",
        group: "编程 Agent",
        badge: "GEMINI.md",
        desc: "随包生成 GEMINI.md 上下文说明，支持帧截图视觉联合分析",
      },
      {
        id: "antigravity",
        label: "Antigravity（反重力）",
        shortLabel: "反重力",
        group: "编程 Agent",
        badge: "AGY",
        desc: "兼容反重力工作区规则的上下文与帧截图读取提示",
      },
      {
        id: "dsh",
        label: "DeepSeek Harness (dsh)",
        shortLabel: "dsh",
        group: "编程 Agent",
        badge: "dsh",
        desc: "沿用 dsh 习惯的正斜杠路径与吐槽/总结口令格式",
      },
    ],
  },
  {
    group: "IDE 助手",
    items: [
      {
        id: "cursor",
        label: "Cursor",
        shortLabel: "Cursor",
        group: "IDE 助手",
        badge: ".cursor/rules",
        desc: "生成 .cursor/rules/bilipure-task.mdc 规则文件",
      },
      {
        id: "windsurf",
        label: "Windsurf",
        shortLabel: "Windsurf",
        group: "IDE 助手",
        badge: "prompt.md",
        desc: "附带适配 Windsurf Cascade 的 prompt.md 任务指南",
      },
      {
        id: "cline",
        label: "Cline / Roo Code",
        shortLabel: "Cline",
        group: "IDE 助手",
        badge: "prompt.md",
        desc: "附带面向 VS Code Agent 的 prompt.md 上下文说明",
      },
    ],
  },
  {
    group: "扩展",
    items: [
      {
        id: "custom",
        label: "自定义客户端...",
        shortLabel: "自定义",
        group: "扩展",
        badge: "自定义",
        desc: "填写任意本地 AI 客户端或终端助手名称",
      },
    ],
  },
];

export const AI_CLIENT_PRESETS: AiClientPreset[] = AI_CLIENT_GROUPS.flatMap((g) => g.items);

const AI_CLIENT_MAP = new Map<AiTargetClient, AiClientPreset>(
  AI_CLIENT_PRESETS.map((preset) => [preset.id, preset])
);

const MAX_CUSTOM_CLIENT_NAME_CHARS = 32;

export function normalizeAiTargetClient(raw?: unknown): AiTargetClient {
  if (typeof raw !== "string") return "local";
  switch (raw.trim().toLowerCase()) {
    case "local":
      return "local";
    case "codex":
      return "codex";
    case "claude-code":
    case "claude_code":
    case "claudecode":
      return "claude-code";
    case "gemini-cli":
    case "gemini_cli":
    case "geminicli":
      return "gemini-cli";
    case "antigravity":
      return "antigravity";
    case "dsh":
      return "dsh";
    case "cursor":
      return "cursor";
    case "windsurf":
      return "windsurf";
    case "cline":
    case "roo-code":
    case "roo":
      return "cline";
    case "custom":
      return "custom";
    default:
      return "local";
  }
}

export function sanitizeCustomClientName(raw?: string): string {
  if (typeof raw !== "string") return "";
  const cleaned = Array.from(raw.trim())
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      if (code < 0x20 || code === 0x7f) return false;
      return !/[\\/:*?"<>|]/.test(ch);
    })
    .slice(0, MAX_CUSTOM_CLIENT_NAME_CHARS)
    .join("")
    .trim();
  return cleaned;
}

export function getAiClientDisplayName(
  client?: AiTargetClient | unknown,
  customName?: string
): string {
  const normalized = normalizeAiTargetClient(client);
  if (normalized === "custom") {
    const clean = sanitizeCustomClientName(customName);
    return clean || "通用本地目录";
  }
  if (normalized === "local") {
    return "通用本地目录";
  }
  return AI_CLIENT_MAP.get(normalized)?.label || "通用本地目录";
}

export function getAiClientActionLabel(
  client?: AiTargetClient | unknown,
  customName?: string
): string {
  const normalized = normalizeAiTargetClient(client);
  if (normalized === "local") {
    return "导出至本地 AI";
  }
  if (normalized === "custom") {
    const clean = sanitizeCustomClientName(customName);
    return `喂给 ${clean || AI_CLIENT_MAP.get("custom")?.shortLabel || "自定义"}`;
  }
  const shortName = AI_CLIENT_MAP.get(normalized)?.shortLabel || "本地 AI";
  return `喂给 ${shortName}`;
}

export function buildClientStarterPrompt(
  client: AiTargetClient | unknown,
  customName: string | undefined,
  folderPath: string,
  mode: AiFeedMode,
  hasFrame = false
): string {
  const normalized = normalizeAiTargetClient(client);
  const cleanFolder = folderPath.replace(/[\\/]+$/, "");
  const sep = cleanFolder.includes("\\") ? "\\" : "/";
  const joinPath = (rel: string) =>
    cleanFolder ? `${cleanFolder}${sep}${rel.replace(/\//g, sep)}` : rel;

  const action =
    mode === "meme"
      ? "结合截图、弹幕和神评带我一起拆梗吐槽、写几条神回复"
      : mode === "segment"
      ? "帮我精读当前截取的片段和截图，讲透关键细节"
      : "帮我做硬核总结、提取关键时间点并对照评论区核查逻辑漏洞";

  const guideFileMap: Partial<Record<AiTargetClient, string>> = {
    codex: "AGENTS.md",
    "claude-code": "CLAUDE.md",
    "gemini-cli": "GEMINI.md",
    cursor: ".cursor/rules/bilipure-task.mdc",
  };

  const guideFile = guideFileMap[normalized];
  const contextMdPath = joinPath("context.md");
  const framePngPath = joinPath("frame.png");

  if (guideFile) {
    const guidePath = joinPath(guideFile);
    if (hasFrame) {
      return `请遵循任务说明 ${guidePath} 并读取 ${contextMdPath} 与截图 ${framePngPath}，${action}。`;
    }
    return `请遵循任务说明 ${guidePath} 并读取 ${contextMdPath}，${action}。`;
  }

  if (normalized === "dsh") {
    const normFolder = cleanFolder.replace(/\\/g, "/");
    const prefix = normFolder ? `${normFolder}/` : "";
    if (hasFrame) {
      return `请读取本地视频上下文文件 ${prefix}context.md 以及当前画面截图 ${prefix}frame.png，${action}。`;
    }
    return `请读取本地视频上下文文件 ${prefix}context.md，${action}。`;
  }

  const cleanCustom = normalized === "custom" ? sanitizeCustomClientName(customName) : "";
  const prefix = cleanCustom ? `[${cleanCustom}] ` : "";

  if (hasFrame) {
    return `${prefix}请读取本地视频上下文文件 ${contextMdPath} 以及当前画面截图 ${framePngPath}，${action}。`;
  }
  return `${prefix}请读取本地视频上下文文件 ${contextMdPath}，${action}。`;
}
