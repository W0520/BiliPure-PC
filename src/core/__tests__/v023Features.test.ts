import { describe, expect, it } from "vitest";
import {
  ACCENT_THEMES,
  ACCENT_THEME_LIST,
  DEFAULT_ACCENT_THEME,
  normalizeAccentTheme,
} from "../../utils/accentTheme";
import {
  AI_CLIENT_GROUPS,
  AI_CLIENT_PRESETS,
  buildClientStarterPrompt,
  getAiClientActionLabel,
  getAiClientDisplayName,
  normalizeAiTargetClient,
  sanitizeCustomClientName,
} from "../../utils/aiPresets";
import {
  computeMiniPlayerVisible,
  normalizeAutoMiniMode,
  type MiniPlayerVisibilityInput,
} from "../../utils/miniPlayer";
import {
  DEFAULT_PLAYER_TOOLBAR_HIDDEN,
  DEFAULT_UI_PREFERENCES,
  normalizeUiPreferences,
} from "../../utils/uiPreferences";

function makeMiniInput(
  overrides: Partial<MiniPlayerVisibilityInput> = {}
): MiniPlayerVisibilityInput {
  return {
    hasActiveVideoTab: true,
    isTabActive: false,
    activeTabIsPlayer: false,
    isPlaying: true,
    autoMiniMode: "playing",
    manualMini: false,
    isScrolledOut: false,
    dismissedForCurrentLeave: false,
    immersiveMode: "none",
    anotherTabHasMini: false,
    ...overrides,
  };
}

describe("miniPlayer 可见性计算与模式规范化", () => {
  it("normalizeAutoMiniMode 规范化合法值并安全回退 playing", () => {
    expect(normalizeAutoMiniMode("playing")).toBe("playing");
    expect(normalizeAutoMiniMode("ALWAYS")).toBe("always");
    expect(normalizeAutoMiniMode(" off ")).toBe("off");
    expect(normalizeAutoMiniMode("invalid")).toBe("playing");
    expect(normalizeAutoMiniMode(undefined)).toBe("playing");
    expect(normalizeAutoMiniMode(123)).toBe("playing");
  });

  it("切到非视频标签页时遵循 playing / always / off 策略", () => {
    // playing 模式：仅播放中自动弹出
    expect(computeMiniPlayerVisible(makeMiniInput({ autoMiniMode: "playing", isPlaying: true }))).toBe(true);
    expect(computeMiniPlayerVisible(makeMiniInput({ autoMiniMode: "playing", isPlaying: false }))).toBe(false);

    // always 模式：暂停切走也自动弹出
    expect(computeMiniPlayerVisible(makeMiniInput({ autoMiniMode: "always", isPlaying: false }))).toBe(true);

    // off 模式：切走不自动弹出，但手动开启小窗仍可显示
    expect(computeMiniPlayerVisible(makeMiniInput({ autoMiniMode: "off", isPlaying: true }))).toBe(false);
    expect(
      computeMiniPlayerVisible(makeMiniInput({ autoMiniMode: "off", isPlaying: false, manualMini: true }))
    ).toBe(true);
  });

  it("切到另一个视频/番剧标签页时不叠窗", () => {
    expect(
      computeMiniPlayerVisible(
        makeMiniInput({
          isTabActive: false,
          activeTabIsPlayer: true,
          isPlaying: true,
          autoMiniMode: "always",
          manualMini: true,
        })
      )
    ).toBe(false);
  });

  it("关闭小窗后防反复打扰，直到离开标志重置", () => {
    expect(
      computeMiniPlayerVisible(
        makeMiniInput({
          isTabActive: false,
          activeTabIsPlayer: false,
          isPlaying: true,
          autoMiniMode: "always",
          manualMini: true,
          dismissedForCurrentLeave: true,
        })
      )
    ).toBe(false);
  });

  it("当前视频标签页内：评论区滚出保持小窗，回归顶部收回", () => {
    // 滚出播放器进入评论区
    expect(
      computeMiniPlayerVisible(
        makeMiniInput({
          isTabActive: true,
          isScrolledOut: true,
          manualMini: false,
        })
      )
    ).toBe(true);

    // 滚动回到页面顶部，小窗自动收回
    expect(
      computeMiniPlayerVisible(
        makeMiniInput({
          isTabActive: true,
          isScrolledOut: false,
          manualMini: false,
        })
      )
    ).toBe(false);

    // 顶部手动开启小窗保持显示
    expect(
      computeMiniPlayerVisible(
        makeMiniInput({
          isTabActive: true,
          isScrolledOut: false,
          manualMini: true,
        })
      )
    ).toBe(true);
  });

  it("无视频标签、沉浸模式或已有其他小窗时均不显示", () => {
    expect(computeMiniPlayerVisible(makeMiniInput({ hasActiveVideoTab: false }))).toBe(false);
    expect(computeMiniPlayerVisible(makeMiniInput({ immersiveMode: "fullscreen" }))).toBe(false);
    expect(computeMiniPlayerVisible(makeMiniInput({ immersiveMode: "widescreen" }))).toBe(false);
    expect(computeMiniPlayerVisible(makeMiniInput({ anotherTabHasMini: true }))).toBe(false);
  });
});

describe("aiPresets 客户端预设映射与自定义名称净化", () => {
  it("AI_CLIENT_GROUPS 结构完整且覆盖 4 个分组与 10 个预设", () => {
    expect(AI_CLIENT_GROUPS.map((g) => g.group)).toEqual([
      "通用",
      "编程 Agent",
      "IDE 助手",
      "扩展",
    ]);
    expect(AI_CLIENT_PRESETS).toHaveLength(10);
    for (const item of AI_CLIENT_PRESETS) {
      expect(item.id).toBeTruthy();
      expect(item.label).toBeTruthy();
      expect(item.shortLabel).toBeTruthy();
      expect(item.group).toBeTruthy();
      expect(item.badge).toBeTruthy();
      expect(item.desc).toBeTruthy();
    }
  });

  it("normalizeAiTargetClient 兼容旧版配置并安全回退 local", () => {
    expect(normalizeAiTargetClient("dsh")).toBe("dsh");
    expect(normalizeAiTargetClient("antigravity")).toBe("antigravity");
    expect(normalizeAiTargetClient("CODEX")).toBe("codex");
    expect(normalizeAiTargetClient("claude_code")).toBe("claude-code");
    expect(normalizeAiTargetClient("gemini_cli")).toBe("gemini-cli");
    expect(normalizeAiTargetClient("roo-code")).toBe("cline");
    expect(normalizeAiTargetClient("unknown-client")).toBe("local");
    expect(normalizeAiTargetClient("")).toBe("local");
    expect(normalizeAiTargetClient(undefined)).toBe("local");
  });

  it("sanitizeCustomClientName 过滤控制字符与路径非法字符并限制 <= 32 字符", () => {
    expect(sanitizeCustomClientName('  My/AI\\Tool:*?"<>|\n\tBot  ')).toBe("MyAIToolBot");
    const longName = "一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十12345";
    const sanitized = sanitizeCustomClientName(longName);
    expect(Array.from(sanitized).length).toBe(32);
    expect(sanitizeCustomClientName("///:::")).toBe("");
    expect(sanitizeCustomClientName(undefined)).toBe("");
  });

  it("getAiClientDisplayName 与 getAiClientActionLabel 正确映射文案", () => {
    expect(getAiClientActionLabel("local")).toBe("导出至本地 AI");
    expect(getAiClientActionLabel("dsh")).toBe("喂给 dsh");
    expect(getAiClientActionLabel("antigravity")).toBe("喂给 反重力");
    expect(getAiClientActionLabel("codex")).toBe("喂给 Codex");
    expect(getAiClientActionLabel("claude-code")).toBe("喂给 Claude");
    expect(getAiClientActionLabel("custom", "OpenCode/v2")).toBe("喂给 OpenCodev2");
    expect(getAiClientActionLabel("custom", "")).toBe("喂给 自定义");

    expect(getAiClientDisplayName("local")).toBe("通用本地目录");
    expect(getAiClientDisplayName("cursor")).toBe("Cursor");
    expect(getAiClientDisplayName("custom", "MyAgent")).toBe("MyAgent");
    expect(getAiClientDisplayName("custom", "///")).toBe("通用本地目录");
  });

  it("buildClientStarterPrompt 根据客户端与模式生成对应引导指令", () => {
    const codexPrompt = buildClientStarterPrompt("codex", undefined, "D:\\AI\\BV1xx", "summary", false);
    expect(codexPrompt).toContain("AGENTS.md");
    expect(codexPrompt).toContain("context.md");

    const claudePrompt = buildClientStarterPrompt("claude-code", undefined, "/tmp/ai/BV1xx", "meme", true);
    expect(claudePrompt).toContain("CLAUDE.md");
    expect(claudePrompt).toContain("frame.png");

    const cursorPrompt = buildClientStarterPrompt("cursor", undefined, "/tmp/ai/BV1xx", "segment", false);
    expect(cursorPrompt).toContain(".cursor/rules/bilipure-task.mdc");

    const dshPrompt = buildClientStarterPrompt("dsh", undefined, "D:\\AI\\BV1xx", "meme", true);
    expect(dshPrompt).toContain("D:/AI/BV1xx/context.md");
    expect(dshPrompt).toContain("D:/AI/BV1xx/frame.png");

    const customPrompt = buildClientStarterPrompt("custom", "Aider<cli>", "/tmp/ai/BV1xx", "summary", false);
    expect(customPrompt).toContain("[Aidercli]");
    expect(customPrompt).toContain("/tmp/ai/BV1xx/context.md");
  });
});

describe("accentTheme 10 色预设、默认樱粉与规范化", () => {
  it("包含 10 套全光谱 RGB 预设且默认主题为 sakura-pink", () => {
    expect(DEFAULT_ACCENT_THEME).toBe("sakura-pink");
    expect(ACCENT_THEME_LIST).toHaveLength(10);
    expect(ACCENT_THEME_LIST.map((t) => t.id)).toEqual([
      "sakura-pink",
      "crimson-red",
      "flame-orange",
      "amber-yellow",
      "emerald-green",
      "prism-cyan",
      "sky-blue",
      "indigo-blue",
      "aurora-purple",
      "neon-magenta",
    ]);
    expect(ACCENT_THEMES["sakura-pink"]).toMatchObject({
      accent: "#FB7299",
      hover: "#FC8BAB",
      foreground: "#FFFFFF",
      isDefault: true,
    });
    // 高亮主题使用深色前景保证文字清晰可读
    expect(ACCENT_THEMES["amber-yellow"].foreground).toBe("#18181B");
    expect(ACCENT_THEMES["emerald-green"].foreground).toBe("#052E16");
    expect(ACCENT_THEMES["prism-cyan"].foreground).toBe("#083344");
  });

  it("normalizeAccentTheme 兼容旧主题 ID 并对非法值安全回退 sakura-pink", () => {
    expect(normalizeAccentTheme("sakura-pink")).toBe("sakura-pink");
    expect(normalizeAccentTheme("SAKURA")).toBe("sakura-pink");
    expect(normalizeAccentTheme("prism")).toBe("prism-cyan");
    expect(normalizeAccentTheme("aurora")).toBe("aurora-purple");
    expect(normalizeAccentTheme("amber")).toBe("amber-yellow");
    expect(normalizeAccentTheme("amber-gold")).toBe("amber-yellow");
    expect(normalizeAccentTheme("neon")).toBe("sakura-pink");
    expect(normalizeAccentTheme(null)).toBe("sakura-pink");
  });
});

describe("uiPreferences 播放器工具栏默认折叠与老配置兼容", () => {
  it("全新配置默认隐藏低频工具 enhance / listenEye（aspect 已放出至底栏）", () => {
    expect(DEFAULT_PLAYER_TOOLBAR_HIDDEN).toEqual(["enhance", "listenEye"]);
    expect(DEFAULT_UI_PREFERENCES.playerToolbarHidden).toEqual(["enhance", "listenEye"]);

    expect(normalizeUiPreferences(undefined).playerToolbarHidden).toEqual([
      "enhance",
      "listenEye",
    ]);
    expect(normalizeUiPreferences({}).playerToolbarHidden).toEqual([
      "enhance",
      "listenEye",
    ]);
  });

  it("老配置显式保存过空数组 [] 或自定义数组时不被覆盖", () => {
    const legacyAllVisible = normalizeUiPreferences({ playerToolbarHidden: [] });
    expect(legacyAllVisible.playerToolbarHidden).toEqual([]);

    const customHidden = normalizeUiPreferences({ playerToolbarHidden: ["pip", "alwaysOnTop"] });
    expect(customHidden.playerToolbarHidden).toEqual(["pip", "alwaysOnTop"]);
  });
});
