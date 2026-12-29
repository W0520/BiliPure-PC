import type { SponsorSegment, ViewPointChapter } from "../types/bilibili";

/** 起势/预警信号词（权重 1.2，单独出现绝不触发，需配合确认恰饭强词） */
const LEAD_SIGNAL_WORDS = [
  "警觉",
  "bgm变化",
  "bgm变了",
  "要来了",
  "要来力",
  "来啦",
  "布豪",
  "工程总指挥",
  "总指挥呢",
  "指挥部呢",
  "指路呢",
  "课代表呢",
  "盲猜",
  "防不胜防",
  "猝不及防",
  "图穷匕见",
  "熟悉的转折",
  "连招",
  "丝滑",
];

/** 确认恰饭强信号词（权重 2.2） */
const CONFIRM_SPONSOR_WORDS = [
  "广子",
  "接广",
  "接到大厂",
  "恰饭",
  "恰烂饭",
  "甲方",
  "金主",
  "商单",
  "带货",
  "软广",
  "硬广",
  "广告",
  "推销",
  "安利",
  "大厂广",
  "赞助",
  "免广告",
  "恰饱",
  "恰个饭",
  "正片开始",
  "广告结束",
  "恰饭结束",
];

/** 否定/反例短语：命中时跳过该条弹幕防止误判 */
const NEGATIVE_PHRASES = [
  "不要广告",
  "不是广告",
  "没有广告",
  "无广",
  "没恰饭",
  "不是恰饭",
  "没有恰饭",
  "不接广",
  "别打广告",
  "不是广子",
];

const LEAD_WEIGHT = 1.2;
const CONFIRM_WEIGHT = 2.2;
const MAX_GAP_SEC = 65;
const MAX_WINDOW_SPAN_SEC = 240;
const MIN_TOTAL_SIGNALS = 3;
const MIN_SCORE = 4.5;
const MIN_SEGMENT_DURATION_NO_CHAPTER = 20;
const MIN_SEGMENT_DURATION_WITH_CHAPTER = 25;

interface AtmosphereSignal {
  time: number;
  kind: "lead" | "confirm";
  weight: number;
  matchedWord: string;
  text: string;
}

export interface AtmosphereClusterDiag {
  startTime: number;
  endTime: number;
  firstSignalTime: number;
  lastSignalTime: number;
  firstConfirmTime: number;
  totalCount: number;
  leadCount: number;
  confirmCount: number;
  score: number;
  confidence: number;
  alignedChapter?: string;
  accepted: boolean;
  rejectReason?: string;
  samples: string[];
}

export interface AtmosphereDetectResult {
  segments: SponsorSegment[];
  clusters: AtmosphereClusterDiag[];
  scannedDanmakuCount: number;
  signalCount: number;
}

/** 归一化弹幕文本：转小写并把全角常见字符收敛 */
function normalizeText(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\u3000]/g, " ")
    .replace(/！/g, "!")
    .replace(/？/g, "?")
    .replace(/\s+/g, " ");
}

function isNegated(norm: string): boolean {
  return NEGATIVE_PHRASES.some((phrase) => norm.includes(phrase));
}

function classifyDanmakuSignal(
  rawText: string,
  time: number
): AtmosphereSignal | null {
  if (!Number.isFinite(time) || time < 0) return null;
  const norm = normalizeText(rawText);
  if (!norm || norm.length > 80) return null;
  if (isNegated(norm)) return null;

  for (const word of CONFIRM_SPONSOR_WORDS) {
    if (norm.includes(word)) {
      return {
        time,
        kind: "confirm",
        weight: CONFIRM_WEIGHT,
        matchedWord: word,
        text: rawText.trim(),
      };
    }
  }
  for (const word of LEAD_SIGNAL_WORDS) {
    if (norm.includes(word)) {
      return {
        time,
        kind: "lead",
        weight: LEAD_WEIGHT,
        matchedWord: word,
        text: rawText.trim(),
      };
    }
  }
  return null;
}

/**
 * 纯本地「恰饭氛围弹幕 + 章节边界」检测引擎
 * 专门兜底“BSB 不可用且观众未发明确空降时间戳，但弹幕密集吐槽恰饭/广子/甲方”的视频
 */
export function detectAtmosphereSponsors(
  danmakus: Array<{ time: number; content: string }>,
  durationSec: number,
  chapters: ViewPointChapter[] = []
): AtmosphereDetectResult {
  const safeDuration = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  const signals: AtmosphereSignal[] = [];

  for (const dm of danmakus) {
    if (safeDuration > 0 && dm.time > safeDuration) continue;
    const sig = classifyDanmakuSignal(dm.content, dm.time);
    if (sig) signals.push(sig);
  }

  signals.sort((a, b) => a.time - b.time);

  if (signals.length === 0) {
    return {
      segments: [],
      clusters: [],
      scannedDanmakuCount: danmakus.length,
      signalCount: 0,
    };
  }

  // 1. 按相邻间隔 <= 45s 且总跨度 <= 240s 划分候选时间窗
  const rawWindows: AtmosphereSignal[][] = [];
  for (const sig of signals) {
    const lastWin = rawWindows[rawWindows.length - 1];
    if (
      lastWin &&
      sig.time - lastWin[lastWin.length - 1].time <= MAX_GAP_SEC &&
      sig.time - lastWin[0].time <= MAX_WINDOW_SPAN_SEC
    ) {
      lastWin.push(sig);
    } else {
      rawWindows.push([sig]);
    }
  }

  const validChapters = chapters
    .filter((c) => Number.isFinite(c.from) && c.from > 0)
    .sort((a, b) => a.from - b.from);

  const clusters: AtmosphereClusterDiag[] = [];
  const segments: SponsorSegment[] = [];

  for (const win of rawWindows) {
    const firstSignalTime = win[0].time;
    const lastSignalTime = win[win.length - 1].time;
    const confirmSignals = win.filter((s) => s.kind === "confirm");
    const confirmCount = confirmSignals.length;
    const leadCount = win.length - confirmCount;
    const totalCount = win.length;
    const score = Number(win.reduce((acc, s) => acc + s.weight, 0).toFixed(2));
    const firstConfirmTime = confirmSignals[0]?.time ?? firstSignalTime;

    // 起点计算：若最早起势信号比首个确认强词早超过 35s，则向确认词前 15s 收敛
    let startTime = firstSignalTime;
    if (confirmCount > 0 && firstConfirmTime - firstSignalTime > 35) {
      startTime = Math.max(firstSignalTime, firstConfirmTime - 15);
    }
    startTime = Math.max(0, startTime);

    // 样本去重展示
    const samples: string[] = [];
    for (const s of win) {
      const label = `${formatMmSs(s.time)} ${s.text}`;
      if (!samples.includes(label)) samples.push(label);
      if (samples.length >= 6) break;
    }

    // 硬门槛检查：必须至少 1 条确认恰饭强词，总条数 >= 3，加权总分 >= 4.5
    if (confirmCount < 1) {
      clusters.push({
        startTime,
        endTime: lastSignalTime,
        firstSignalTime,
        lastSignalTime,
        firstConfirmTime,
        totalCount,
        leadCount,
        confirmCount,
        score,
        confidence: 0,
        accepted: false,
        rejectReason: "缺少确认恰饭强词",
        samples,
      });
      continue;
    }

    if (totalCount < MIN_TOTAL_SIGNALS) {
      clusters.push({
        startTime,
        endTime: lastSignalTime,
        firstSignalTime,
        lastSignalTime,
        firstConfirmTime,
        totalCount,
        leadCount,
        confirmCount,
        score,
        confidence: 0,
        accepted: false,
        rejectReason: `信号不足(${totalCount}<${MIN_TOTAL_SIGNALS})`,
        samples,
      });
      continue;
    }

    if (score < MIN_SCORE) {
      clusters.push({
        startTime,
        endTime: lastSignalTime,
        firstSignalTime,
        lastSignalTime,
        firstConfirmTime,
        totalCount,
        leadCount,
        confirmCount,
        score,
        confidence: 0,
        accepted: false,
        rejectReason: `加权分不足(${score}<${MIN_SCORE})`,
        samples,
      });
      continue;
    }

    // 终点计算：优先对齐官方章节起点（[lastSignal-15, lastSignal+35] 且跨度在 [25, 240]）
    let alignedChapter: ViewPointChapter | undefined;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const ch of validChapters) {
      const inRange = ch.from >= lastSignalTime - 15 && ch.from <= lastSignalTime + 35;
      const span = ch.from - startTime;
      if (inRange && span >= MIN_SEGMENT_DURATION_WITH_CHAPTER && span <= MAX_WINDOW_SPAN_SEC) {
        const dist = Math.abs(ch.from - lastSignalTime);
        if (dist < bestDist) {
          bestDist = dist;
          alignedChapter = ch;
        }
      }
    }

    let endTime: number;
    let minDuration: number;
    if (alignedChapter) {
      endTime = safeDuration > 0 ? Math.min(safeDuration, alignedChapter.from) : alignedChapter.from;
      minDuration = MIN_SEGMENT_DURATION_WITH_CHAPTER;
    } else {
      endTime = safeDuration > 0 ? Math.min(safeDuration, lastSignalTime + 4) : lastSignalTime + 4;
      minDuration = MIN_SEGMENT_DURATION_NO_CHAPTER;
    }

    const span = endTime - startTime;
    if (span < minDuration || span > MAX_WINDOW_SPAN_SEC) {
      clusters.push({
        startTime,
        endTime,
        firstSignalTime,
        lastSignalTime,
        firstConfirmTime,
        totalCount,
        leadCount,
        confirmCount,
        score,
        confidence: 0,
        alignedChapter: alignedChapter?.content,
        accepted: false,
        rejectReason: `时长越界(${Math.round(span)}s)`,
        samples,
      });
      continue;
    }

    // 置信度评分：无章节 0.55~0.72；对齐官方章节额外 +0.18（封顶 0.88）
    const baseConf = Math.min(
      0.72,
      Math.max(0.55, 0.45 + (score - MIN_SCORE) * 0.025 + Math.min(confirmCount, 4) * 0.025)
    );
    const confidence = Number(
      (alignedChapter ? Math.min(0.88, baseConf + 0.18) : baseConf).toFixed(2)
    );

    const roundedStart = Math.round(startTime);
    const roundedEnd = Math.round(endTime);
    const reason = alignedChapter
      ? `命中 ${totalCount} 条氛围弹幕（含 ${confirmCount} 条恰饭强词），并对齐章节《${alignedChapter.content}》`
      : `命中 ${totalCount} 条氛围弹幕（含 ${confirmCount} 条恰饭强词，无章节边界参考）`;

    clusters.push({
      startTime,
      endTime,
      firstSignalTime,
      lastSignalTime,
      firstConfirmTime,
      totalCount,
      leadCount,
      confirmCount,
      score,
      confidence,
      alignedChapter: alignedChapter?.content,
      accepted: true,
      samples,
    });

    segments.push({
      uuid: `atmo-${roundedStart}-${roundedEnd}`,
      category: "sponsor",
      actionType: "skip",
      startTime,
      endTime,
      source: "atmosphere",
      evidenceCount: totalCount,
      confidence,
      matchedSamples: samples,
      recommendedAction: "prompt",
      reason,
    });
  }

  return {
    segments,
    clusters,
    scannedDanmakuCount: danmakus.length,
    signalCount: signals.length,
  };
}

function formatMmSs(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}
