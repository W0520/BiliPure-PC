import type { DanmakuItem, SponsorSegment } from "../types/bilibili";

const FULLWIDTH_OFFSET = 0xfee0;

const POSITIVE_AIRDROP_WORDS = [
  "空降",
  "空降指挥部",
  "指路",
  "传送门",
  "正片",
  "正片开始",
  "跳过",
  "跳过广告",
  "广告结束",
  "恰饭结束",
  "回来",
  "结束",
  "指挥部",
  "课代表",
  "右拐",
  "左转",
  "坐标",
  "落地",
  "安全落地",
  "感谢指路",
  "谢谢指路",
  "空降成功",
  "右拐",
  "右右右",
  "省流",
  "免广告",
  "记得说谢谢",
  "说谢谢",
];

const POSITIVE_SPONSOR_SLANG_WORDS = [
  "是个好东西",
  "是个好车",
  "是辆好车",
  "是台好车",
  "好东西",
  "好产品",
  "好车",
  "好道路",
  "恰饭",
  "恰烂饭",
  "商单",
  "带货",
  "赞助",
  "推广",
  "广告",
  "广子",
  "硬广",
  "软广",
  "丝滑",
  "防不胜防",
  "猝不及防",
  "图穷匕见",
  "转折",
  "尊贵的",
  "法拉利",
  "工程",
  "国道",
];

const COMPACT_CONTEXT_WORDS = [
  "空降",
  "空降指挥部",
  "指路",
  "传送门",
  "坐标",
  "正片",
  "回来",
  "结束",
  "广告结束",
  "恰饭结束",
  "跳过",
  "指挥部",
  "课代表",
  "右拐",
  "记得说谢谢",
  "说谢谢",
  "恰饭",
  "商单",
  "带货",
  "赞助",
  "推广",
  "广告",
  "广子",
  "好东西",
  "好产品",
  "好车",
  "好道路",
  "法拉利",
  "工程",
  "国道",
  "防不胜防",
  "猝不及防",
];

const STRONG_EXPLICIT_WORDS = [
  "空降",
  "空降指挥部",
  "指路",
  "传送门",
  "正片",
  "正片开始",
  "跳过",
  "跳过广告",
  "广告结束",
  "恰饭结束",
  "回来",
  "指挥部",
  "课代表",
  "右拐",
  "右右右",
  "省流",
  "免广告",
  "坐标",
  "恰饭",
  "商单",
  "带货",
  "赞助",
  "推广",
  "广告",
  "广子",
  "好东西",
  "好产品",
  "好车",
  "好道路",
  "防不胜防",
  "猝不及防",
  "记得说谢谢",
  "说谢谢",
  "工程",
];

/**
 * 极高置信度明确指挥部话术：在低热视频中即使仅有 1 条显式时间弹幕也可触发
 */
const COMMAND_CENTER_WORDS = [
  "空降指挥部",
  "指挥部",
  "课代表",
  "广告结束",
  "恰饭结束",
  "跳过广告",
  "正片开始",
  "空降坐标",
  "空降成功",
];

const LANDING_ACK_WORDS = ["谢谢", "感谢", "空降成功", "安全落地", "说谢谢"];

const NEGATIVE_EXCLUSION_WORDS = [
  "高能",
  "名场面",
  "名台词",
  "笑死",
  "泪目",
  "神回",
  "打卡",
  "第几遍",
  "几刷",
  "多刷",
  "泪奔",
  "破防",
  "燃起来",
  "伏笔",
  "回顾",
  "北京时间",
  "现在是",
  "报时",
  "单曲循环",
  "循环播放",
  "歌词",
];

/** 硬负向词（报时/歌词/循环）：无论是否包含“空降”等词一律直接丢弃 */
const HARD_NEGATIVE_EXCLUSION_WORDS = [
  "北京时间",
  "现在是",
  "报时",
  "单曲循环",
  "循环播放",
  "歌词",
];

/** 极弱情绪词：仅当弹幕同时包含明确指挥部/强空降信号时不得误杀 */
const SOFT_NEGATIVE_WORDS = ["笑死", "泪目", "破防", "名场面", "高能"];

const COMPACT_NUMBER_BLACKLIST = new Set([
  110, 114, 119, 120, 128, 211, 233, 251, 328, 404, 514, 520, 555, 648, 666, 777, 810, 888, 985,
  996, 999, 1080, 1145, 1314, 1440, 1660, 1919, 2060, 2070, 2080, 2160, 3060, 3070, 3080, 3090,
  4060, 4070, 4080, 4090, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000,
]);

const DECIMAL_NON_TIME_SUFFIXES = [
  "元",
  "块",
  "万",
  "w",
  "W",
  "亿",
  "倍",
  "x",
  "X",
  "分",
  "%",
  "kg",
  "g",
  "m",
  "cm",
  "mm",
  "km",
  "G",
  "GB",
  "MB",
  "KB",
  "Hz",
  "寸",
  "岁",
  "年",
  "版本",
  "版",
  "度",
  "米",
  "吨",
];

const DECIMAL_NON_TIME_PREFIXES = new Set(["v", "V", "第", "$", "¥", "￥", "+", "-"]);

export interface ExtractedTargetTime {
  targetTime: number;
  isExplicitFormat: boolean;
  format: "colon" | "chinese" | "english" | "decimal" | "compact";
}

export interface AirdropDetectOptions {
  /** 视频接口返回的预期总弹幕数，防止仅加载第 1 分段时误判为低热视频 */
  expectedTotalDanmaku?: number;
}

export interface AirdropMatchedSample {
  sendTime: number;
  targetTime: number;
  format: ExtractedTargetTime["format"];
  text: string;
}

export interface AirdropClusterDiag {
  count: number;
  explicitCount: number;
  positiveCount: number;
  strongCount: number;
  commandCenterCount: number;
  nearbySlangCount: number;
  nearbyLandingAckCount: number;
  startTime: number;
  endTime: number;
  confidence: number;
  accepted: boolean;
  rejectReason?: string;
  samples: string[];
}

export interface AirdropDetectionDebug {
  segments: SponsorSegment[];
  scannedDanmakuCount: number;
  effectiveTotalDanmaku: number;
  rawMatchCount: number;
  matchedSamples: AirdropMatchedSample[];
  clusters: AirdropClusterDiag[];
}

interface CandidateTime {
  sendTime: number;
  targetTime: number;
  isExplicitFormat: boolean;
  format: ExtractedTargetTime["format"];
  hasPositive: boolean;
  hasStrongPositive: boolean;
  hasCommandCenter: boolean;
  hitNegative: boolean;
  text: string;
}

interface CandidateCluster {
  items: CandidateTime[];
  minSendTime: number;
  maxSendTime: number;
  medianTargetTime: number;
}

/**
 * 归一化弹幕文本：全角 ASCII（数字/冒号/点号/字母/符号）转半角，全角空格与连续空白压缩为单空格
 */
export function normalizeAirdropText(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/[\uff01-\uff5e]/g, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - FULLWIDTH_OFFSET)
    )
    .replace(/\u3000/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function includesAny(text: string, words: string[]): boolean {
  for (const w of words) {
    if (text.includes(w)) return true;
  }
  return false;
}

function isLikelyNonTimeNumber(
  num: number,
  text: string,
  matchIndex: number,
  matchLen: number
): boolean {
  if (COMPACT_NUMBER_BLACKLIST.has(num)) return true;
  if (num >= 1900 && num <= 2040) return true;
  const before = matchIndex > 0 ? text[matchIndex - 1] : "";
  const after = matchIndex + matchLen < text.length ? text[matchIndex + matchLen] : "";
  if (before === "." || after === ".") return true;
  if (/[0-9a-zA-Z]/.test(before) && !["p", "P", "t", "T"].includes(before)) {
    if (/\d/.test(before)) return true;
  }
  if (
    /\d/.test(after) ||
    [
      "年",
      "月",
      "日",
      "号",
      "集",
      "期",
      "届",
      "次",
      "遍",
      "w",
      "W",
      "万",
      "元",
      "块",
      "米",
      "吨",
      "岁",
      "人",
      "%",
    ].includes(after)
  ) {
    return true;
  }
  return false;
}

function isLikelyNonTimeDecimal(text: string, matchIndex: number, matchLen: number): boolean {
  const before = matchIndex > 0 ? text[matchIndex - 1] : "";
  if (DECIMAL_NON_TIME_PREFIXES.has(before)) return true;
  const afterSlice = text.slice(matchIndex + matchLen);
  for (const suf of DECIMAL_NON_TIME_SUFFIXES) {
    if (afterSlice.startsWith(suf)) {
      // 避免英文单位误伤普通英文单词前缀（如 "3.20m" 算非时间，但 "3.20 good" 不受影响）
      if (suf.length === 1 && /[a-zA-Z]/.test(suf)) {
        const nextChar = afterSlice[1] || "";
        if (/[a-zA-Z]/.test(nextChar)) continue;
      }
      return true;
    }
  }
  return false;
}

/**
 * 从单条弹幕文本提取候选跳转时间（秒）
 * 支持：全角字符归一化、HH:MM:SS / MM:SS / M:SS、M分S秒 / H时M分S秒、M.SS 点分格式、紧凑数字及 XX工程 黑话
 */
export function extractTargetTimesFromText(
  rawText: string,
  allowLooseCompact: boolean
): ExtractedTargetTime[] {
  const text = normalizeAirdropText(rawText);
  if (!text) return [];

  const results: ExtractedTargetTime[] = [];
  const usedRanges: Array<[number, number]> = [];
  const markRange = (start: number, len: number) => usedRanges.push([start, start + len]);
  const overlapsUsed = (start: number, len: number) =>
    usedRanges.some(([s, e]) => start < e && start + len > s);

  // 1. 标准冒号格式: 07:45, 3:20, 1:03:20（已通过归一化统一处理全角冒号与全角数字，并容忍冒号两侧空白）
  const colonRe = /(?<!\d)(\d{1,2})\s*:\s*(\d{2})(?:\s*:\s*(\d{2}))?(?!\d)/g;
  let m: RegExpExecArray | null;
  while ((m = colonRe.exec(text)) !== null) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const c = m[3] !== undefined ? Number(m[3]) : null;
    if (c !== null) {
      if (b < 60 && c < 60) {
        results.push({
          targetTime: a * 3600 + b * 60 + c,
          isExplicitFormat: true,
          format: "colon",
        });
        markRange(m.index, m[0].length);
      }
    } else if (b < 60) {
      results.push({ targetTime: a * 60 + b, isExplicitFormat: true, format: "colon" });
      markRange(m.index, m[0].length);
    }
  }

  // 2. 中文格式: 1小时2分30秒 / 3分20秒 / 3 分 20 秒 / 7分45 / 2分半 / 1小时2分半 / 2分整
  const cnHalfRe = /(?<!\d)(?:(\d{1,2})\s*(?:小时|时)\s*)?(\d{1,2})\s*分\s*(半|整)(?:钟)?/g;
  while ((m = cnHalfRe.exec(text)) !== null) {
    if (overlapsUsed(m.index, m[0].length)) continue;
    const hours = m[1] !== undefined ? Number(m[1]) : 0;
    const mins = Number(m[2]);
    const secs = m[3] === "半" ? 30 : 0;
    if (mins < 60 || hours === 0) {
      results.push({
        targetTime: hours * 3600 + mins * 60 + secs,
        isExplicitFormat: true,
        format: "chinese",
      });
      markRange(m.index, m[0].length);
    }
  }

  const cnRe = /(?<!\d)(?:(\d{1,2})\s*(?:小时|时)\s*)?(\d{1,2})\s*分\s*(\d{1,2})\s*秒?/g;
  while ((m = cnRe.exec(text)) !== null) {
    if (overlapsUsed(m.index, m[0].length)) continue;
    const hours = m[1] !== undefined ? Number(m[1]) : 0;
    const mins = Number(m[2]);
    const secs = Number(m[3]);
    if (mins < 60 || hours === 0) {
      if (secs < 60) {
        results.push({
          targetTime: hours * 3600 + mins * 60 + secs,
          isExplicitFormat: true,
          format: "chinese",
        });
        markRange(m.index, m[0].length);
      }
    }
  }

  // 2.5 英文缩写与撇号格式: 1m23s / 1m23 / 1h02m15s / 1'23" / 1′23
  const enTimeRe = /(?<![a-zA-Z0-9])(?:(\d{1,2})\s*h\s*)?(\d{1,2})\s*m\s*(\d{1,2})(?:\s*s)?(?![a-zA-Z0-9])/gi;
  while ((m = enTimeRe.exec(text)) !== null) {
    if (overlapsUsed(m.index, m[0].length)) continue;
    const hasSecondUnit = /s$/i.test(m[0].trim());
    if (!hasSecondUnit && !allowLooseCompact) continue;
    const hours = m[1] !== undefined ? Number(m[1]) : 0;
    const mins = Number(m[2]);
    const secs = Number(m[3]);
    if ((mins < 60 || hours === 0) && secs < 60) {
      results.push({
        targetTime: hours * 3600 + mins * 60 + secs,
        isExplicitFormat: true,
        format: "english",
      });
      markRange(m.index, m[0].length);
    }
  }

  const primeRe = /(?<!\d)(\d{1,2})\s*['′]\s*(\d{2})\s*["″]?(?!\d)/g;
  while ((m = primeRe.exec(text)) !== null) {
    if (overlapsUsed(m.index, m[0].length)) continue;
    const mins = Number(m[1]);
    const secs = Number(m[2]);
    if (secs < 60 && mins <= 180) {
      results.push({
        targetTime: mins * 60 + secs,
        isExplicitFormat: true,
        format: "colon",
      });
      markRange(m.index, m[0].length);
    }
  }

  // 3. 点分格式: 3.20 / 04.15（仅在具备正向空降语境或整条独立为 M.SS 时采纳，防价格/版本号误报）
  const bareText = text.replace(/[!.,?~…]+$/g, "").trim();
  const isBareDecimal = /^\d{1,2}\.\d{2}$/.test(bareText);
  if (allowLooseCompact || isBareDecimal) {
    const decimalRe = /(?<!\d|\.)(\d{1,2})\.(\d{2})(?!\d|\.)/g;
    while ((m = decimalRe.exec(text)) !== null) {
      if (overlapsUsed(m.index, m[0].length)) continue;
      if (isLikelyNonTimeDecimal(text, m.index, m[0].length)) continue;
      const mins = Number(m[1]);
      const secs = Number(m[2]);
      if (secs < 60 && mins <= 180) {
        results.push({
          targetTime: mins * 60 + secs,
          isExplicitFormat: allowLooseCompact,
          format: "decimal",
        });
        markRange(m.index, m[0].length);
      }
    }
  }

  // 4. 紧凑数字格式（紧跟空降关键词如 空降0745，或 XX工程 如 812工程/1040工程）
  const keywordCompactRe =
    /(?:空降|指路|坐标|正片|回来|结束|跳转|右拐|课代表|好车|好产品)[^\d]{0,4}(\d{3,4})/g;
  while ((m = keywordCompactRe.exec(text)) !== null) {
    const numStr = m[1];
    const numStart = m.index + m[0].lastIndexOf(numStr);
    if (overlapsUsed(numStart, numStr.length)) continue;
    const mins = Number(numStr.slice(0, numStr.length - 2));
    const secs = Number(numStr.slice(-2));
    if (secs < 60 && !isLikelyNonTimeNumber(Number(numStr), text, numStart, numStr.length)) {
      results.push({
        targetTime: mins * 60 + secs,
        isExplicitFormat: true,
        format: "compact",
      });
      markRange(numStart, numStr.length);
    }
  }

  const projectCompactRe = /(\d{3,4})\s*工程/g;
  while ((m = projectCompactRe.exec(text)) !== null) {
    const numStr = m[1];
    if (overlapsUsed(m.index, numStr.length)) continue;
    const numVal = Number(numStr);
    const mins = Number(numStr.slice(0, numStr.length - 2));
    const secs = Number(numStr.slice(-2));
    if (
      secs < 60 &&
      mins <= 180 &&
      !COMPACT_NUMBER_BLACKLIST.has(numVal) &&
      !(numVal >= 1900 && numVal <= 2039)
    ) {
      results.push({
        targetTime: mins * 60 + secs,
        isExplicitFormat: true,
        format: "compact",
      });
      markRange(m.index, numStr.length);
    }
  }

  if (allowLooseCompact) {
    const looseCompactRe = /\d{3,4}/g;
    while ((m = looseCompactRe.exec(text)) !== null) {
      const numStr = m[0];
      if (overlapsUsed(m.index, numStr.length)) continue;
      const numVal = Number(numStr);
      if (isLikelyNonTimeNumber(numVal, text, m.index, numStr.length)) continue;
      const mins = Number(numStr.slice(0, numStr.length - 2));
      const secs = Number(numStr.slice(-2));
      if (secs < 60 && mins <= 180) {
        results.push({
          targetTime: mins * 60 + secs,
          isExplicitFormat: false,
          format: "compact",
        });
        markRange(m.index, numStr.length);
      }
    }
  } else if (results.length === 0) {
    // 整条独立纯 3-4 位数字坐标（例如 "1042"、"815"）
    if (/^\d{3,4}$/.test(bareText)) {
      const numVal = Number(bareText);
      const mins = Number(bareText.slice(0, bareText.length - 2));
      const secs = Number(bareText.slice(-2));
      if (
        secs < 60 &&
        mins <= 180 &&
        !COMPACT_NUMBER_BLACKLIST.has(numVal) &&
        !(numVal >= 1900 && numVal <= 2039)
      ) {
        results.push({
          targetTime: mins * 60 + secs,
          isExplicitFormat: false,
          format: "compact",
        });
      }
    }
  }

  return results;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function quantile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * q)));
  return sorted[idx];
}

function computeClusterStartTime(sendTimes: number[]): number {
  if (sendTimes.length === 0) return 0;
  if (sendTimes.length <= 2) return Math.min(...sendTimes);
  const med = median(sendTimes);
  // 剔除明显偏早的离群发送点（早于中位发送时间 20 秒以上），避免提前误跳进正片
  const filtered = sendTimes.filter((t) => t >= med - 20);
  const pool = filtered.length >= 2 ? filtered : sendTimes;
  return pool.length <= 3 ? Math.min(...pool) : quantile(pool, 0.15);
}

function computeClusterConfidence(params: {
  count: number;
  explicitCount: number;
  positiveCount: number;
  strongCount: number;
  commandCenterCount: number;
  nearbySlangCount: number;
  nearbyLandingAckCount: number;
}): number {
  let score = 0;
  score += Math.min(0.4, params.count * 0.12);
  if (params.explicitCount > 0) score += 0.2;
  if (params.positiveCount > 0) score += 0.15;
  if (params.strongCount > 0) score += 0.12;
  if (params.commandCenterCount > 0) score += 0.18;
  score += Math.min(0.1, params.nearbySlangCount * 0.03);
  score += Math.min(0.1, params.nearbyLandingAckCount * 0.03);
  return Number(Math.min(1, score).toFixed(2));
}

/**
 * 基于全片原始弹幕识别「弹幕空降」推广/广告区间，并附带完整调试诊断信息
 */
export function detectDanmakuAirdropsWithDebug(
  danmakus: DanmakuItem[],
  videoDurationSec: number,
  options?: AirdropDetectOptions
): AirdropDetectionDebug {
  if (!danmakus || danmakus.length === 0) {
    return {
      segments: [],
      scannedDanmakuCount: 0,
      effectiveTotalDanmaku: options?.expectedTotalDanmaku ?? 0,
      rawMatchCount: 0,
      matchedSamples: [],
      clusters: [],
    };
  }

  const duration = Number.isFinite(videoDurationSec) && videoDurationSec > 0 ? videoDurationSec : 0;
  const effectiveTotalDanmaku = Math.max(danmakus.length, options?.expectedTotalDanmaku ?? 0);
  const candidates: CandidateTime[] = [];
  const matchedSamples: AirdropMatchedSample[] = [];
  const slangTimes: number[] = [];
  const landingAckTimes: number[] = [];
  const explicitMentionTimes: number[] = [];
  const negativeTimes: number[] = [];

  for (const dm of danmakus) {
    const text = normalizeAirdropText(dm.content);
    if (!text) continue;
    const sendTime = dm.time;
    if (!Number.isFinite(sendTime) || sendTime < 0) continue;

    const hitAirdrop = includesAny(text, POSITIVE_AIRDROP_WORDS);
    const hitSlang = includesAny(text, POSITIVE_SPONSOR_SLANG_WORDS);
    const hasPositive = hitAirdrop || hitSlang;
    const allowLooseCompact = includesAny(text, COMPACT_CONTEXT_WORDS);
    const hasStrongPositive = includesAny(text, STRONG_EXPLICIT_WORDS);
    const hasCommandCenter = includesAny(text, COMMAND_CENTER_WORDS);
    if (includesAny(text, HARD_NEGATIVE_EXCLUSION_WORDS)) continue;
    const rawHitNegative = includesAny(text, NEGATIVE_EXCLUSION_WORDS);
    const onlySoftNegative =
      rawHitNegative &&
      !NEGATIVE_EXCLUSION_WORDS.some(
        (w) => !SOFT_NEGATIVE_WORDS.includes(w) && text.includes(w)
      );
    if (rawHitNegative) negativeTimes.push(sendTime);
    // 命中指挥部/明确强空降词时，不被“笑死/高能”等弱情绪词误杀
    const hitNegative = rawHitNegative && !(onlySoftNegative && (hasCommandCenter || hasStrongPositive));

    if (hitSlang) slangTimes.push(sendTime);
    if (includesAny(text, LANDING_ACK_WORDS)) landingAckTimes.push(sendTime);

    const extracted = extractTargetTimesFromText(text, allowLooseCompact);
    if (extracted.length === 0) continue;

    if (extracted.some((x) => x.isExplicitFormat)) {
      explicitMentionTimes.push(sendTime);
    }

    // 负向排除词且未命中正向空降/恰饭词时直接丢弃
    if (hitNegative && !hasPositive) continue;

    for (const item of extracted) {
      const targetTime = item.targetTime;
      if (matchedSamples.length < 40) {
        matchedSamples.push({
          sendTime,
          targetTime,
          format: item.format,
          text,
        });
      }
      // 严禁向回跳转（防死循环）与超出视频时长
      if (targetTime <= sendTime + 5) continue;
      if (duration > 0 && targetTime > duration) continue;
      const jumpSpan = targetTime - sendTime;
      // 跳过跨度边界约束：5s < span <= 300s（过滤极短口播误报及片头剧透跳废全片）
      if (jumpSpan <= 5 || jumpSpan > 300) continue;

      candidates.push({
        sendTime,
        targetTime,
        isExplicitFormat: item.isExplicitFormat,
        format: item.format,
        hasPositive,
        hasStrongPositive,
        hasCommandCenter,
        hitNegative,
        text,
      });
    }
  }

  if (candidates.length === 0) {
    return {
      segments: [],
      scannedDanmakuCount: danmakus.length,
      effectiveTotalDanmaku,
      rawMatchCount: matchedSamples.length,
      matchedSamples,
      clusters: [],
    };
  }

  // 双向时间窗口聚类：
  // 1) 先按 targetTime 收敛在 ±3.5s 窗口内形成目标组（允许边缘容差合并到最近组）
  // 2) 每个目标组内再按 sendTime 寻找最密集的 60s 主发送簇，避免单条提前 50s 的孤立弹幕把主簇撕裂
  candidates.sort((a, b) => a.targetTime - b.targetTime || a.sendTime - b.sendTime);
  const targetGroups: CandidateTime[][] = [];
  for (const cand of candidates) {
    const lastGroup = targetGroups[targetGroups.length - 1];
    if (lastGroup) {
      const groupMed = median(lastGroup.map((x) => x.targetTime));
      if (Math.abs(cand.targetTime - groupMed) <= 3.5) {
        lastGroup.push(cand);
        continue;
      }
    }
    targetGroups.push([cand]);
  }

  const clusters: CandidateCluster[] = [];
  for (const group of targetGroups) {
    const bySend = [...group].sort((a, b) => a.sendTime - b.sendTime);
    const remaining = [...bySend];
    while (remaining.length > 0) {
      // 滑动窗口寻找覆盖样本最多的 45s 主发送密度簇；同票数时优先跨度更紧凑的簇
      let bestStart = 0;
      let bestEnd = 0;
      let bestSpan = Infinity;
      let right = 0;
      for (let left = 0; left < remaining.length; left++) {
        while (
          right < remaining.length &&
          remaining[right].sendTime - remaining[left].sendTime <= 45
        ) {
          right++;
        }
        const count = right - left;
        const span = count > 0 ? remaining[right - 1].sendTime - remaining[left].sendTime : Infinity;
        if (count > bestEnd - bestStart || (count === bestEnd - bestStart && span < bestSpan)) {
          bestStart = left;
          bestEnd = right;
          bestSpan = span;
        }
      }
      const picked = remaining.splice(bestStart, bestEnd - bestStart);
      clusters.push({
        items: picked,
        minSendTime: picked[0].sendTime,
        maxSendTime: picked[picked.length - 1].sendTime,
        medianTargetTime: median(picked.map((x) => x.targetTime)),
      });
    }
  }

  const countInRange = (sortedTimes: number[], lo: number, hi: number): number => {
    let cnt = 0;
    for (const t of sortedTimes) {
      if (t >= lo && t <= hi) cnt += 1;
    }
    return cnt;
  };
  slangTimes.sort((a, b) => a - b);
  landingAckTimes.sort((a, b) => a - b);
  negativeTimes.sort((a, b) => a - b);

  const isLowDanmakuVideo = effectiveTotalDanmaku < 1000;
  const isVeryLowDanmakuVideo = effectiveTotalDanmaku < 800;

  const rawSegments: SponsorSegment[] = [];
  const clusterDiags: AirdropClusterDiag[] = [];

  const highConsensusEndTimes: number[] = [];
  for (const c of clusters) {
    if (c.items.length >= 2) {
      highConsensusEndTimes.push(c.medianTargetTime);
    }
  }

  for (const cluster of clusters) {
    const count = cluster.items.length;
    // 若同目标终点已存在高票主簇（>=2 条），孤立的单条离群发送点不再独立成段，严禁拉偏主簇起点
    if (
      count === 1 &&
      highConsensusEndTimes.some((t) => Math.abs(t - cluster.medianTargetTime) <= 10)
    ) {
      clusterDiags.push({
        count,
        explicitCount: cluster.items.filter((x) => x.isExplicitFormat).length,
        positiveCount: cluster.items.filter((x) => x.hasPositive).length,
        strongCount: cluster.items.filter((x) => x.hasStrongPositive).length,
        commandCenterCount: cluster.items.filter((x) => x.hasCommandCenter).length,
        nearbySlangCount: 0,
        nearbyLandingAckCount: 0,
        startTime: cluster.items[0].sendTime,
        endTime: cluster.medianTargetTime,
        confidence: 0,
        accepted: false,
        rejectReason: "outlier_of_main_cluster",
        samples: [cluster.items[0].text],
      });
      continue;
    }
    const explicitCount = cluster.items.filter((x) => x.isExplicitFormat).length;
    const positiveCount = cluster.items.filter((x) => x.hasPositive).length;
    const strongCount = cluster.items.filter((x) => x.hasStrongPositive).length;
    const commandCenterCount = cluster.items.filter((x) => x.hasCommandCenter).length;
    const hasAnyNegative = cluster.items.some((x) => x.hitNegative);
    const sendSpan = cluster.maxSendTime - cluster.minSendTime;
    const samples = Array.from(new Set(cluster.items.map((x) => x.text))).slice(0, 5);

    let endTime = median(cluster.items.map((x) => x.targetTime));
    if (duration > 0) endTime = Math.min(endTime, duration);
    let startTime = computeClusterStartTime(cluster.items.map((x) => x.sendTime));

    const nearbySlangCount = countInRange(slangTimes, startTime - 15, startTime + 15);
    const nearbyLandingAckCount = countInRange(landingAckTimes, endTime - 3, endTime + 20);
    const confidence = computeClusterConfidence({
      count,
      explicitCount,
      positiveCount,
      strongCount,
      commandCenterCount,
      nearbySlangCount,
      nearbyLandingAckCount,
    });

    // 同发送时间窗内的向后跳转目标集中度校验：防止钓鱼/整蛊视频里弹幕乱刷十几个分散时间点误报
    const windowCands = candidates.filter(
      (x) => x.sendTime >= cluster.minSendTime - 15 && x.sendTime <= cluster.maxSendTime + 15
    );
    const concentration = windowCands.length > 0 ? count / windowCands.length : 1;
    if (windowCands.length >= 6 && concentration < 0.45 && nearbySlangCount < 3) {
      clusterDiags.push({
        count,
        explicitCount,
        positiveCount,
        strongCount,
        commandCenterCount,
        nearbySlangCount,
        nearbyLandingAckCount,
        startTime,
        endTime,
        confidence,
        accepted: false,
        rejectReason: `window_dispersion(${concentration.toFixed(2)})`,
        samples,
      });
      continue;
    }

    // 同时间窗总显式时间提及集中度校验（包含 00:00 等非向后跳转的玩梗刷屏）
    // 但当真实广告簇本身已具备 >= 3 条强信号语义弹幕且目标高度收敛时，不被无关玩梗刷屏稀释误杀
    const mentionCount = countInRange(
      explicitMentionTimes,
      cluster.minSendTime - 15,
      cluster.maxSendTime + 15
    );
    const hasHighConsensusStrong = strongCount >= 3 && explicitCount >= 2;
    if (
      mentionCount >= 8 &&
      count / mentionCount < 0.35 &&
      nearbySlangCount < 3 &&
      nearbyLandingAckCount < 3 &&
      !hasHighConsensusStrong
    ) {
      clusterDiags.push({
        count,
        explicitCount,
        positiveCount,
        strongCount,
        commandCenterCount,
        nearbySlangCount,
        nearbyLandingAckCount,
        startTime,
        endTime,
        confidence,
        accepted: false,
        rejectReason: `mention_dispersion(${(count / mentionCount).toFixed(2)})`,
        samples,
      });
      continue;
    }

    // 置信度门槛：
    // 1) >= 3 条独立弹幕，且至少有 1 条显式时间格式或正向词/落地答谢支撑；高弹幕视频额外要求正向语义或落地答谢支撑
    // 2) >= 2 条独立弹幕且命中明确强词，并在起止点附近有高密度恰饭黑话或落地答谢支撑
    // 3) 低弹幕视频自适应门槛（< 1000 含强词或显式格式，或 < 800 且 25s 内纯数字指向一致）
    // 4) 单条极高置信度明确指挥部弹幕（低热视频直接 auto，高热视频需周围恰饭/答谢弹幕佐证）
    // 5) 低热稀疏视频单条“强空降语义 + 明确标准时间格式”降级为 prompt（弹出手动空降按钮，既不漏跳也不乱跳）
    const hasSemanticSupport =
      positiveCount >= 1 || nearbySlangCount >= 2 || nearbyLandingAckCount >= 3;
    const passThreeRule =
      count >= 3 &&
      (explicitCount >= 1 || positiveCount >= 2 || nearbyLandingAckCount >= 3) &&
      (isLowDanmakuVideo || hasSemanticSupport);
    const passTwoRule =
      count >= 2 &&
      strongCount >= 1 &&
      (nearbySlangCount >= 3 || nearbyLandingAckCount >= 3);
    const passLowWithStrong =
      isLowDanmakuVideo && count >= 2 && sendSpan <= 45 && (strongCount >= 1 || explicitCount >= 1);
    const passLowPureNumeric = isVeryLowDanmakuVideo && count >= 2 && sendSpan <= 25;
    const passSingleCommandCenter =
      count === 1 &&
      explicitCount === 1 &&
      commandCenterCount === 1 &&
      !hasAnyNegative &&
      (isVeryLowDanmakuVideo || nearbySlangCount >= 2 || nearbyLandingAckCount >= 2);
    const isStandardTimeFormat = cluster.items.some(
      (x) => x.format === "colon" || x.format === "chinese" || x.format === "english"
    );
    const nearbyNegativeCount = countInRange(
      negativeTimes,
      cluster.minSendTime - 15,
      cluster.maxSendTime + 15
    );
    const passLowSinglePromptOnly =
      isLowDanmakuVideo &&
      count === 1 &&
      explicitCount === 1 &&
      strongCount === 1 &&
      isStandardTimeFormat &&
      !hasAnyNegative &&
      nearbyNegativeCount === 0 &&
      windowCands.length === 1 &&
      !passSingleCommandCenter;

    if (
      !passThreeRule &&
      !passTwoRule &&
      !passLowWithStrong &&
      !passLowPureNumeric &&
      !passSingleCommandCenter &&
      !passLowSinglePromptOnly
    ) {
      clusterDiags.push({
        count,
        explicitCount,
        positiveCount,
        strongCount,
        commandCenterCount,
        nearbySlangCount,
        nearbyLandingAckCount,
        startTime,
        endTime,
        confidence,
        accepted: false,
        rejectReason: "insufficient_confidence",
        samples,
      });
      continue;
    }

    // 往前适当锚定至恰饭黑话弹幕起爆点（低样本簇略微前置 2s 确保进入广告即触发）
    const earlySlang = slangTimes.find((t) => t >= startTime - 3 && t <= startTime);
    if (earlySlang !== undefined) {
      startTime = Math.max(0, Math.min(startTime, earlySlang));
    }
    if (count <= 3) {
      startTime = Math.max(0, startTime - 2);
    } else {
      startTime = Math.max(0, startTime);
    }

    const recommendedAction: "auto" | "prompt" = passLowSinglePromptOnly ? "prompt" : "auto";
    if (endTime - startTime <= 5) {
      clusterDiags.push({
        count,
        explicitCount,
        positiveCount,
        strongCount,
        commandCenterCount,
        nearbySlangCount,
        nearbyLandingAckCount,
        startTime,
        endTime,
        confidence,
        accepted: false,
        rejectReason: "span_too_short",
        samples,
      });
      continue;
    }

    clusterDiags.push({
      count,
      explicitCount,
      positiveCount,
      strongCount,
      commandCenterCount,
      nearbySlangCount,
      nearbyLandingAckCount,
      startTime,
      endTime,
      confidence,
      accepted: true,
      samples,
    });

    rawSegments.push({
      uuid: `danmaku-airdrop-${Math.round(startTime)}-${Math.round(endTime)}`,
      category: "sponsor",
      actionType: "skip",
      startTime,
      endTime,
      source: "danmaku",
      evidenceCount: count,
      confidence,
      matchedSamples: samples,
      recommendedAction,
    });
  }

  if (rawSegments.length === 0) {
    return {
      segments: [],
      scannedDanmakuCount: danmakus.length,
      effectiveTotalDanmaku,
      rawMatchCount: matchedSamples.length,
      matchedSamples,
      clusters: clusterDiags,
    };
  }

  // 合并重叠或相邻（间隔 < 5s）的片段
  rawSegments.sort((a, b) => a.startTime - b.startTime);
  const merged: SponsorSegment[] = [];
  for (const seg of rawSegments) {
    const prev = merged[merged.length - 1];
    if (prev && seg.startTime <= prev.endTime + 5) {
      prev.endTime = Math.max(prev.endTime, seg.endTime);
      prev.evidenceCount = (prev.evidenceCount || 0) + (seg.evidenceCount || 0);
      prev.confidence = Math.max(prev.confidence || 0, seg.confidence || 0);
      prev.matchedSamples = Array.from(
        new Set([...(prev.matchedSamples || []), ...(seg.matchedSamples || [])])
      ).slice(0, 6);
      prev.uuid = `danmaku-airdrop-${Math.round(prev.startTime)}-${Math.round(prev.endTime)}`;
    } else {
      merged.push({ ...seg });
    }
  }

  return {
    segments: merged,
    scannedDanmakuCount: danmakus.length,
    effectiveTotalDanmaku,
    rawMatchCount: matchedSamples.length,
    matchedSamples,
    clusters: clusterDiags,
  };
}

/**
 * 基于全片原始弹幕识别「弹幕空降」推广/广告区间（纯本地零服务器依赖）
 */
export function detectDanmakuAirdrops(
  danmakus: DanmakuItem[],
  videoDurationSec: number,
  options?: AirdropDetectOptions
): SponsorSegment[] {
  return detectDanmakuAirdropsWithDebug(danmakus, videoDurationSec, options).segments;
}
