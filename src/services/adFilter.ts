import type { CommentReplyItem, DynamicItem, HotSearchItem, VideoCardItem } from "../types/bilibili";

const AD_KEYWORDS = ["广告", "推广", "商业", "创作推广", "软广", "赞助", "会员购", "游戏中心"];

function containsAdKeyword(text?: string): boolean {
  if (!text) return false;
  const lower = text.toLowerCase();
  return AD_KEYWORDS.some((kw) => lower.includes(kw));
}

function isCommercialUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return [
    "mall.bilibili.com",
    "cm.bilibili.com",
    "taobao.com",
    "tmall.com",
    "jd.com",
    "pinduoduo.com",
    "yangkeduo.com",
    "b23.tv/mall",
    "game.bilibili.com",
  ].some((d) => lower.includes(d));
}

function parseDurationSeconds(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.max(0, Math.floor(raw));
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return 0;
    if (/^\d+$/.test(trimmed)) return Number(trimmed);
    const parts = trimmed.split(":").map((p) => Number(p));
    if (parts.length >= 2 && parts.every((n) => Number.isFinite(n) && n >= 0)) {
      return parts.reduce((acc, val) => acc * 60 + val, 0);
    }
  }
  return 0;
}

function parsePubdateSeconds(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.max(0, Math.floor(raw));
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return 0;
    if (/^\d+$/.test(trimmed)) return Number(trimmed);
    const ms = Date.parse(trimmed.replace(" ", "T"));
    if (Number.isFinite(ms) && ms > 0) return Math.floor(ms / 1000);
  }
  return 0;
}

/** 前端双重广告过滤保险丝：确保即使上游或 Mock 混入广告条目也不会渲染到 UI */
export function filterRawFeedItems(rawItems: any[]): {
  items: VideoCardItem[];
  removedCount: number;
} {
  let removedCount = 0;
  const items: VideoCardItem[] = [];

  for (const raw of rawItems || []) {
    if (!raw || typeof raw !== "object") {
      removedCount++;
      continue;
    }
    const isAdFlag =
      Boolean(raw.is_ad) ||
      (raw.ad_info && Object.keys(raw.ad_info).length > 0) ||
      (raw.business_info && Object.keys(raw.business_info).length > 0) ||
      (typeof raw.cm_mark === "number" && raw.cm_mark !== 0) ||
      (raw.goto && raw.goto !== "av");

    const uri = String(raw.uri || "").toLowerCase();
    const isCommercialUri = uri.includes("live.bilibili.com") || isCommercialUrl(uri);

    const reasonText =
      typeof raw.rcmd_reason === "string"
        ? raw.rcmd_reason
        : raw.rcmd_reason?.content || "";

    const bvid = String(raw.bvid || "");
    if (isAdFlag || isCommercialUri || containsAdKeyword(reasonText) || !bvid.startsWith("BV")) {
      removedCount++;
      continue;
    }

    items.push({
      bvid,
      aid: Number(raw.aid || raw.id || 0),
      cid: raw.cid,
      title: String(raw.title || "").replace(/<[^>]+>/g, ""),
      pic: raw.pic || "",
      duration: parseDurationSeconds(raw.duration),
      pubdate: parsePubdateSeconds(raw.pubdate ?? raw.ctime ?? raw.create),
      owner: {
        mid: Number(raw.owner?.mid || raw.mid || 0),
        name: String(raw.owner?.name || raw.author || "UP主"),
        face: raw.owner?.face || "",
      },
      stat: {
        view: Number(raw.stat?.view ?? raw.play ?? 0),
        danmaku: Number(raw.stat?.danmaku ?? raw.video_review ?? 0),
        like: Number(raw.stat?.like ?? 0),
      },
      rcmdReason: reasonText || undefined,
    });
  }

  return { items, removedCount };
}

export function filterRawHotSearch(rawList: any[]): {
  items: HotSearchItem[];
  removedCount: number;
} {
  let removedCount = 0;
  const items: HotSearchItem[] = [];
  for (const raw of rawList || []) {
    if (!raw || raw.is_commercial || raw.is_ad || containsAdKeyword(raw.show_name)) {
      removedCount++;
      continue;
    }
    items.push({
      keyword: raw.keyword || raw.show_name,
      show_name: raw.show_name || raw.keyword,
      icon: raw.icon,
      is_commercial: 0,
    });
  }
  return { items, removedCount };
}

export function filterRawDynamicItems(rawList: any[]): {
  items: DynamicItem[];
  removedCount: number;
} {
  let removedCount = 0;
  const items: DynamicItem[] = [];
  for (const raw of rawList || []) {
    if (!raw || typeof raw !== "object") {
      removedCount++;
      continue;
    }
    const additional = raw.modules?.module_dynamic?.additional;
    if (
      additional &&
      (additional.type === "ADDITIONAL_TYPE_GOODS" ||
        additional.type === "ADDITIONAL_TYPE_AD" ||
        Boolean(additional.goods))
    ) {
      removedCount++;
      continue;
    }
    items.push(raw as DynamicItem);
  }
  return { items, removedCount };
}

/** 剔除评论区置顶商单及电商跳转评论，保留 UP 主正常勘误/资料补充置顶 */
export function filterRawComments(rawList: any[], isTop = false): {
  items: CommentReplyItem[];
  removedCount: number;
} {
  let removedCount = 0;
  const items: CommentReplyItem[] = [];
  for (const raw of rawList || []) {
    if (!raw) {
      removedCount++;
      continue;
    }
    const msg = String(raw.content?.message || "");
    const jumpMap = raw.content?.jump_url || {};
    const hasCommercialJump = Object.entries(jumpMap).some(([k, v]: [string, any]) => {
      const title = String(v?.title || "");
      const hasGoodsId = Boolean(v?.extra?.goods_item_id);
      return (
        isCommercialUrl(k) ||
        hasGoodsId ||
        title.includes("领券") ||
        title.includes("下单") ||
        title.includes("同款") ||
        title.includes("立即购买")
      );
    });

    const isTopAd =
      isTop &&
      ["领券", "下单", "优惠券", "买同款", "店铺链接", "商品链接", "拼多多", "百亿补贴"].some(
        (k) => msg.includes(k)
      );

    if (hasCommercialJump || isTopAd) {
      removedCount++;
      continue;
    }
    items.push(raw as CommentReplyItem);
  }
  return { items, removedCount };
}
