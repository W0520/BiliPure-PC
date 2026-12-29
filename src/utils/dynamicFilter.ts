import type { DynamicItem } from "../types/bilibili";

/** 判断某条动态是否为转发动态。 */
export function isForwardDynamicItem(
  item: Pick<DynamicItem, "type" | "orig">
): boolean {
  return item.type === "DYNAMIC_TYPE_FORWARD" || Boolean(item.orig);
}

/** 按「隐藏转发（仅看原创）」开关过滤动态列表并统计隐藏条数。 */
export function filterDynamicItems(
  items: DynamicItem[],
  hideForward: boolean
): { visible: DynamicItem[]; hiddenCount: number } {
  if (!hideForward) {
    return { visible: items, hiddenCount: 0 };
  }
  const visible: DynamicItem[] = [];
  let hiddenCount = 0;
  for (const item of items) {
    if (isForwardDynamicItem(item)) {
      hiddenCount += 1;
    } else {
      visible.push(item);
    }
  }
  return { visible, hiddenCount };
}
