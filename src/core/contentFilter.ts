import type { BlockedUpRecord, ContentFilterConfig, VideoCardItem } from "../types/bilibili";

export interface RuleValidationResult {
  valid: boolean;
  isRegex: boolean;
  error?: string;
}

export interface VideoFilterBreakdown {
  disliked: number;
  blockedUp: number;
  titleRule: number;
  duration: number;
}

export interface VideoFilterResult {
  items: VideoCardItem[];
  filteredCount: number;
  breakdown: VideoFilterBreakdown;
}

export interface ContentFilterBackupPayload {
  version: 1;
  exportedAt: string;
  contentFilter: ContentFilterConfig;
  blockedUps: BlockedUpRecord[];
}

export const MAX_REGEX_PATTERN_LENGTH = 200;

function readQuantifierAt(
  pattern: string,
  startIdx: number
): { endIdx: number; repeating: boolean } | null {
  const ch = pattern[startIdx];
  if (!ch) return null;
  if (ch === "*" || ch === "+") {
    const next = pattern[startIdx + 1];
    return {
      endIdx: next === "?" || next === "+" ? startIdx + 1 : startIdx,
      repeating: true,
    };
  }
  if (ch === "?") {
    const next = pattern[startIdx + 1];
    return {
      endIdx: next === "?" || next === "+" ? startIdx + 1 : startIdx,
      repeating: false,
    };
  }
  if (ch === "{") {
    const match = pattern.slice(startIdx).match(/^\{(\d+)(?:,(\d*))?\}([?+]?)/);
    if (!match) return null;
    const min = Number(match[1]);
    const maxRaw = match[2];
    const repeating =
      maxRaw === "" ||
      (maxRaw !== undefined && Number(maxRaw) > 1) ||
      (maxRaw === undefined && min > 1);
    return {
      endIdx: startIdx + match[0].length - 1,
      repeating,
    };
  }
  return null;
}

/**
 * 检测自定义正则长度与明显易引发 ReDoS 的嵌套量词结构
 */
export function checkRegexSafety(pattern: string): string | null {
  if (pattern.length > MAX_REGEX_PATTERN_LENGTH) {
    return `正则表达式过长（最多 ${MAX_REGEX_PATTERN_LENGTH} 个字符）`;
  }

  const groupStack: Array<{ hasQuantifier: boolean }> = [];
  let inCharClass = false;

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (inCharClass) {
      if (ch === "]") inCharClass = false;
      continue;
    }
    if (ch === "[") {
      inCharClass = true;
      continue;
    }
    if (ch === "(") {
      groupStack.push({ hasQuantifier: false });
      if (pattern[i + 1] === "?") {
        i += 1;
      }
      continue;
    }
    if (ch === ")") {
      const closed = groupStack.pop();
      const quant = readQuantifierAt(pattern, i + 1);
      if (closed && quant) {
        if (closed.hasQuantifier && quant.repeating) {
          return "正则表达式包含高风险嵌套量词，请简化后再试";
        }
        if (groupStack.length > 0) {
          groupStack[groupStack.length - 1].hasQuantifier = true;
        }
        i = quant.endIdx;
      } else if (closed?.hasQuantifier && groupStack.length > 0) {
        groupStack[groupStack.length - 1].hasQuantifier = true;
      }
      continue;
    }

    const quant = readQuantifierAt(pattern, i);
    if (quant) {
      if (groupStack.length > 0) {
        groupStack[groupStack.length - 1].hasQuantifier = true;
      }
      i = quant.endIdx;
    }
  }

  return null;
}

/**
 * 校验单条关键词或 `/pattern/flags` 正则表达式规则是否合法
 */
export function validateRulePattern(raw: string): RuleValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, isRegex: false, error: "规则不能为空" };
  }
  if (trimmed.startsWith("/") && trimmed.length > 2) {
    const lastSlash = trimmed.lastIndexOf("/");
    if (lastSlash > 0) {
      const pattern = trimmed.slice(1, lastSlash);
      const flags = trimmed.slice(lastSlash + 1);
      if (!pattern) {
        return { valid: false, isRegex: true, error: "正则表达式内容不能为空" };
      }
      if (!/^[dgimsuvy]*$/.test(flags)) {
        return { valid: false, isRegex: true, error: `不支持的正则标志: ${flags}` };
      }
      const safetyError = checkRegexSafety(pattern);
      if (safetyError) {
        return { valid: false, isRegex: true, error: safetyError };
      }
      try {
        // eslint-disable-next-line no-new
        new RegExp(pattern, flags);
        return { valid: true, isRegex: true };
      } catch (err) {
        return {
          valid: false,
          isRegex: true,
          error: `正则语法错误: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }
  }
  return { valid: true, isRegex: false };
}

/**
 * 编译过滤规则列表；非法正则会被安全跳过，绝不抛出未捕获异常
 */
export function compileSafeFilterMatchers(rules: string[]): Array<(text: string) => boolean> {
  const matchers: Array<(text: string) => boolean> = [];
  for (const raw of rules || []) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("/") && trimmed.lastIndexOf("/") > 0) {
      const lastSlash = trimmed.lastIndexOf("/");
      const pattern = trimmed.slice(1, lastSlash);
      const flags = trimmed.slice(lastSlash + 1);
      if (!pattern) continue;
      if (checkRegexSafety(pattern)) continue;
      try {
        const re = new RegExp(pattern, flags);
        matchers.push((text: string) => re.test(text));
        continue;
      } catch {
        // 非法正则安全跳过，防止崩溃或误杀所有视频
        continue;
      }
    }
    const lower = trimmed.toLowerCase();
    matchers.push((text: string) => text.toLowerCase().includes(lower));
  }
  return matchers;
}

/**
 * 统一本地多维内容过滤管道：
 * - 不感兴趣 BV 列表
 * - UP 主黑名单
 * - 标题关键词 / 正则规则
 * - 视频时长区间（最短/最长秒数）
 */
export function filterVideoCards(
  items: VideoCardItem[],
  config: ContentFilterConfig | undefined,
  blockedUps: BlockedUpRecord[] = [],
  dislikedBvids: string[] = []
): VideoFilterResult {
  const breakdown: VideoFilterBreakdown = {
    disliked: 0,
    blockedUp: 0,
    titleRule: 0,
    duration: 0,
  };
  if (!items || items.length === 0) {
    return { items: [], filteredCount: 0, breakdown };
  }

  const dislikedSet = new Set(dislikedBvids);
  const blockedMidSet = new Set(blockedUps.map((u) => u.mid).filter((m) => m > 0));
  const filterEnabled = config?.enabled ?? true;
  const matchers = filterEnabled ? compileSafeFilterMatchers(config?.titleRules || []) : [];
  const minDur = filterEnabled ? Math.max(0, config?.minDurationSec || 0) : 0;
  const maxDur = filterEnabled ? Math.max(0, config?.maxDurationSec || 0) : 0;

  const kept: VideoCardItem[] = [];
  for (const item of items) {
    if (dislikedSet.has(item.bvid)) {
      breakdown.disliked += 1;
      continue;
    }
    if (item.owner?.mid > 0 && blockedMidSet.has(item.owner.mid)) {
      breakdown.blockedUp += 1;
      continue;
    }
    if (filterEnabled) {
      if (minDur > 0 && item.duration > 0 && item.duration < minDur) {
        breakdown.duration += 1;
        continue;
      }
      if (maxDur > 0 && item.duration > 0 && item.duration > maxDur) {
        breakdown.duration += 1;
        continue;
      }
      if (matchers.length > 0 && matchers.some((fn) => fn(item.title || ""))) {
        breakdown.titleRule += 1;
        continue;
      }
    }
    kept.push(item);
  }

  const filteredCount =
    breakdown.disliked + breakdown.blockedUp + breakdown.titleRule + breakdown.duration;
  return { items: kept, filteredCount, breakdown };
}

export function exportContentFilterJson(
  config: ContentFilterConfig,
  blockedUps: BlockedUpRecord[]
): string {
  const payload: ContentFilterBackupPayload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    contentFilter: {
      enabled: Boolean(config.enabled),
      titleRules: Array.from(new Set((config.titleRules || []).map((s) => s.trim()).filter(Boolean))),
      minDurationSec: Math.max(0, Math.floor(config.minDurationSec || 0)),
      maxDurationSec: Math.max(0, Math.floor(config.maxDurationSec || 0)),
      showFilteredNotice: config.showFilteredNotice ?? true,
    },
    blockedUps: (blockedUps || []).filter((u) => u && u.mid > 0),
  };
  return JSON.stringify(payload, null, 2);
}

export function importContentFilterJson(rawJson: string): {
  contentFilter: ContentFilterConfig;
  blockedUps: BlockedUpRecord[];
} {
  let parsed: any;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error("备份文件不是合法的 JSON 格式");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("备份文件内容结构无效");
  }
  const rawCfg = parsed.contentFilter;
  if (!rawCfg || typeof rawCfg !== "object") {
    throw new Error("缺少 contentFilter 字段，请确认导入的是信息流过滤规则备份文件");
  }
  const titleRules = Array.isArray(rawCfg.titleRules)
    ? Array.from(
        new Set(
          rawCfg.titleRules
            .map((x: unknown) => String(x || "").trim())
            .filter((x: string) => x.length > 0 && validateRulePattern(x).valid)
        )
      ) as string[]
    : [];

  const contentFilter: ContentFilterConfig = {
    enabled: rawCfg.enabled !== false,
    titleRules,
    minDurationSec:
      typeof rawCfg.minDurationSec === "number" && Number.isFinite(rawCfg.minDurationSec)
        ? Math.max(0, Math.floor(rawCfg.minDurationSec))
        : 0,
    maxDurationSec:
      typeof rawCfg.maxDurationSec === "number" && Number.isFinite(rawCfg.maxDurationSec)
        ? Math.max(0, Math.floor(rawCfg.maxDurationSec))
        : 0,
    showFilteredNotice: rawCfg.showFilteredNotice !== false,
  };

  const blockedUps: BlockedUpRecord[] = Array.isArray(parsed.blockedUps)
    ? parsed.blockedUps
        .filter((u: any) => u && typeof u.mid === "number" && u.mid > 0)
        .map((u: any) => ({
          mid: Math.floor(u.mid),
          name: String(u.name || `UID:${Math.floor(u.mid)}`),
          addedAt: typeof u.addedAt === "number" ? u.addedAt : Math.floor(Date.now() / 1000),
        }))
    : [];

  return { contentFilter, blockedUps };
}
