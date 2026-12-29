import type { DanmakuItem } from "../types/bilibili";

const FULLWIDTH_OFFSET = 0xfee0;

/**
 * 归一化弹幕文本，用于识别同义、去标点或短词连刷弹幕
 */
export function normalizeDanmakuText(raw: string): string {
  const halfWidth = raw
    .trim()
    .replace(/[\uff01-\uff5e]/g, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - FULLWIDTH_OFFSET)
    )
    .replace(/\u3000/g, " ")
    .toLowerCase();

  // 去掉所有空白与常见中英文标点符号
  let cleaned = halfWidth
    .replace(/[\s!?,.:;'"~`@#$%^&*()_+\-=\[\]{}\\|/<>！￥…（）—【】‘’“”；：、。《》，？～·]/g, "")
    .trim();

  if (!cleaned) return "";

  // 特判常见纯情绪连串刷屏
  if (/^哈{2,}$/.test(cleaned)) return "哈哈";
  if (/^233+$/.test(cleaned)) return "233";
  if (/^666+$/.test(cleaned)) return "666";
  if (/^w{3,}$/.test(cleaned)) return "www";

  // 折叠如「来了来了」「念头通达念头通达」的整段重复短词（长度 1..6）
  const repeatMatch = cleaned.match(/^(.{1,6})\1+$/);
  if (repeatMatch) {
    cleaned = repeatMatch[1];
  }

  return cleaned;
}

function levenshteinBounded(a: string, b: string, maxDist: number): number {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  if (la === 0) return lb;
  if (lb === 0) return la;

  const prev = new Array<number>(lb + 1);
  const curr = new Array<number>(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;

  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
    for (let j = 0; j <= lb; j++) prev[j] = curr[j];
  }

  return prev[lb];
}

function isSimilarNormalized(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length < 3 || b.length < 3 || a.length > 16 || b.length > 16) return false;

  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  if (longer.includes(shorter) && shorter.length / longer.length >= 0.72) {
    return true;
  }
  if (longer.length - shorter.length <= 2) {
    return levenshteinBounded(shorter, longer, 1) <= 1;
  }
  return false;
}

function modeBucket(mode: number): number {
  if (mode === 4) return 4;
  if (mode === 5) return 5;
  return 1;
}

interface MergeCluster {
  bucket: number;
  rep: DanmakuItem;
  repNorm: string;
  firstTime: number;
  lastTime: number;
  count: number;
  variants: Map<string, number>;
}

/**
 * 在时间滑窗内对同模式相似/重复弹幕做折叠汇总（例如 `念头通达 ×18`）
 */
export function mergeSimilarDanmakus(
  items: DanmakuItem[],
  windowSec = 5.0,
  maxClusterSpanSec = 8.0
): DanmakuItem[] {
  if (items.length <= 1) return items;

  const sorted = [...items].sort((a, b) => a.time - b.time);
  const activeClusters: MergeCluster[] = [];
  const finalized: DanmakuItem[] = [];

  const finalizeCluster = (c: MergeCluster): DanmakuItem => {
    if (c.count <= 1) {
      return { ...c.rep, repeatCount: 1 };
    }
    // 选取出现次数最多（平局时选文本更短、无尾部冗余标点）的展示原文
    let bestText = c.rep.content;
    let bestScore = -1;
    for (const [text, cnt] of c.variants.entries()) {
      if (cnt > bestScore || (cnt === bestScore && text.length < bestText.length)) {
        bestScore = cnt;
        bestText = text;
      }
    }
    return {
      ...c.rep,
      content: bestText,
      repeatCount: c.count,
    };
  };

  for (const dm of sorted) {
    const trimmed = dm.content.trim();
    if (!trimmed) continue;

    // 清理已超出时间窗的簇
    for (let i = activeClusters.length - 1; i >= 0; i--) {
      const c = activeClusters[i];
      if (dm.time - c.lastTime > windowSec || dm.time - c.firstTime > maxClusterSpanSec) {
        finalized.push(finalizeCluster(c));
        activeClusters.splice(i, 1);
      }
    }

    // 超过 24 字的长句（多为科普/剧情分析）不合并，保留完整语义
    if (trimmed.length > 24) {
      finalized.push({ ...dm, repeatCount: 1 });
      continue;
    }

    const norm = normalizeDanmakuText(trimmed);
    if (!norm) {
      finalized.push({ ...dm, repeatCount: 1 });
      continue;
    }

    const bucket = modeBucket(dm.mode);
    let matched: MergeCluster | null = null;
    for (let i = activeClusters.length - 1; i >= 0; i--) {
      const c = activeClusters[i];
      if (c.bucket !== bucket) continue;
      if (isSimilarNormalized(c.repNorm, norm)) {
        matched = c;
        break;
      }
    }

    if (matched) {
      matched.count += 1;
      matched.lastTime = dm.time;
      matched.variants.set(trimmed, (matched.variants.get(trimmed) || 0) + 1);
    } else {
      const variants = new Map<string, number>();
      variants.set(trimmed, 1);
      activeClusters.push({
        bucket,
        rep: dm,
        repNorm: norm,
        firstTime: dm.time,
        lastTime: dm.time,
        count: 1,
        variants,
      });
    }
  }

  for (const c of activeClusters) {
    finalized.push(finalizeCluster(c));
  }

  return finalized.sort((a, b) => a.time - b.time);
}
