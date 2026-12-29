import { describe, expect, it } from "vitest";
import {
  clampBangumiSkipSec,
  shouldTriggerIntroSkip,
  shouldTriggerOutroSkip,
} from "../../utils/bangumiSkip";
import { filterDynamicItems, isForwardDynamicItem } from "../../utils/dynamicFilter";
import {
  filterAndSortWatchLater,
  pickRandomWatchLaterItem,
} from "../../utils/watchLater";
import type { DynamicItem, VideoCardItem } from "../../types/bilibili";

function makeVideo(overrides: Partial<VideoCardItem> & { bvid: string; title: string }): VideoCardItem {
  return {
    duration: 300,
    pic: "",
    owner: { mid: 1, name: "UP主" },
    stat: { view: 100, danmaku: 10 },
    ...overrides,
  };
}

function makeDynamic(overrides: Partial<DynamicItem> & { id_str: string; type: string }): DynamicItem {
  return {
    modules: {
      module_author: { mid: 1, name: "作者", face: "" },
      module_dynamic: {},
    },
    ...overrides,
  };
}

describe("v0.4.5 Wave 2 - 稍后再看筛选、排序与随机抽取", () => {
  const sample: VideoCardItem[] = [
    makeVideo({
      bvid: "BV1A",
      title: "Rust 入门教程",
      owner: { mid: 1, name: "张三" },
      duration: 600,
      progress: 0,
    }),
    makeVideo({
      bvid: "BV1B",
      title: "Tauri 实战指南",
      owner: { mid: 2, name: "李四" },
      duration: 180,
      progress: -1, // 已看完
    }),
    makeVideo({
      bvid: "BV1C",
      title: "前端性能优化",
      owner: { mid: 3, name: "王五" },
      duration: 400,
      progress: 390, // 390/400 = 97.5% 已看完
    }),
    makeVideo({
      bvid: "BV1D",
      title: "Rust 异步编程",
      owner: { mid: 4, name: "赵六" },
      duration: 900,
      progress: 120, // 未看完
    }),
  ];

  it("按标题或 UP 主关键词实时过滤", () => {
    expect(
      filterAndSortWatchLater(sample, {
        keyword: "rust",
        onlyUnwatched: false,
        sortBy: "default",
      }).map((x) => x.bvid)
    ).toEqual(["BV1A", "BV1D"]);

    expect(
      filterAndSortWatchLater(sample, {
        keyword: "李四",
        onlyUnwatched: false,
        sortBy: "default",
      }).map((x) => x.bvid)
    ).toEqual(["BV1B"]);
  });

  it("仅未看完筛选排除 progress=-1 与 >=95% 条目", () => {
    expect(
      filterAndSortWatchLater(sample, {
        keyword: "",
        onlyUnwatched: true,
        sortBy: "default",
      }).map((x) => x.bvid)
    ).toEqual(["BV1A", "BV1D"]);
  });

  it("支持默认顺序 / 时长从短到长 / 时长从长到短", () => {
    expect(
      filterAndSortWatchLater(sample, {
        keyword: "",
        onlyUnwatched: false,
        sortBy: "duration_asc",
      }).map((x) => x.bvid)
    ).toEqual(["BV1B", "BV1C", "BV1A", "BV1D"]);

    expect(
      filterAndSortWatchLater(sample, {
        keyword: "",
        onlyUnwatched: false,
        sortBy: "duration_desc",
      }).map((x) => x.bvid)
    ).toEqual(["BV1D", "BV1A", "BV1C", "BV1B"]);
  });

  it("随机抽取优先未看完，全看完回退全体，空列表返回 null", () => {
    expect(pickRandomWatchLaterItem([])).toBeNull();

    const firstUnwatched = pickRandomWatchLaterItem(sample, () => 0);
    expect(firstUnwatched?.bvid).toBe("BV1A");

    const lastUnwatched = pickRandomWatchLaterItem(sample, () => 0.99);
    expect(lastUnwatched?.bvid).toBe("BV1D");

    const allWatched = sample.filter((x) => x.bvid === "BV1B" || x.bvid === "BV1C");
    expect(pickRandomWatchLaterItem(allWatched, () => 0.7)?.bvid).toBe("BV1C");
  });
});

describe("v0.4.5 Wave 2 - 番剧跳过片头 / 片尾边界与防死循环", () => {
  it("clampBangumiSkipSec 正确钳制 0..=300 与异常输入", () => {
    expect(clampBangumiSkipSec(undefined)).toBe(0);
    expect(clampBangumiSkipSec(-20)).toBe(0);
    expect(clampBangumiSkipSec(NaN)).toBe(0);
    expect(clampBangumiSkipSec(Infinity)).toBe(0);
    expect(clampBangumiSkipSec(85.4)).toBe(85);
    expect(clampBangumiSkipSec(90)).toBe(90);
    expect(clampBangumiSkipSec(999)).toBe(300);
  });

  it("跳过片头满足时间窗、最小片长且每集只触发一次", () => {
    expect(
      shouldTriggerIntroSkip({
        skipIntroSec: 0,
        currentTime: 5,
        duration: 1400,
        alreadyTriggeredForEp: false,
      })
    ).toBe(false);

    expect(
      shouldTriggerIntroSkip({
        skipIntroSec: 90,
        currentTime: 0.1,
        duration: 1400,
        alreadyTriggeredForEp: false,
      })
    ).toBe(false);

    expect(
      shouldTriggerIntroSkip({
        skipIntroSec: 90,
        currentTime: 10,
        duration: 95, // 未满足 duration > skipIntroSec + 10
        alreadyTriggeredForEp: false,
      })
    ).toBe(false);

    expect(
      shouldTriggerIntroSkip({
        skipIntroSec: 90,
        currentTime: 10,
        duration: 1400,
        alreadyTriggeredForEp: false,
      })
    ).toBe(true);

    // 已触发过本集后不再重复跳（防拖回片头死循环）
    expect(
      shouldTriggerIntroSkip({
        skipIntroSec: 90,
        currentTime: 10,
        duration: 1400,
        alreadyTriggeredForEp: true,
      })
    ).toBe(false);
  });

  it("跳过片尾满足剩余时长、存在下一集且每集只触发一次", () => {
    expect(
      shouldTriggerOutroSkip({
        skipOutroSec: 85,
        currentTime: 1320,
        duration: 1400,
        hasNextEpisode: false,
        alreadyTriggeredForEp: false,
      })
    ).toBe(false);

    expect(
      shouldTriggerOutroSkip({
        skipOutroSec: 85,
        currentTime: 20,
        duration: 95, // 未满足 duration > skipOutroSec + 15
        hasNextEpisode: true,
        alreadyTriggeredForEp: false,
      })
    ).toBe(false);

    expect(
      shouldTriggerOutroSkip({
        skipOutroSec: 85,
        currentTime: 1310,
        duration: 1400, // 剩余 90s > 85s
        hasNextEpisode: true,
        alreadyTriggeredForEp: false,
      })
    ).toBe(false);

    expect(
      shouldTriggerOutroSkip({
        skipOutroSec: 85,
        currentTime: 1316,
        duration: 1400, // 剩余 84s <= 85s
        hasNextEpisode: true,
        alreadyTriggeredForEp: false,
      })
    ).toBe(true);

    expect(
      shouldTriggerOutroSkip({
        skipOutroSec: 85,
        currentTime: 1316,
        duration: 1400,
        hasNextEpisode: true,
        alreadyTriggeredForEp: true,
      })
    ).toBe(false);
  });
});

describe("v0.4.5 Wave 2 - 动态隐藏转发过滤", () => {
  const originalAv = makeDynamic({ id_str: "1", type: "DYNAMIC_TYPE_AV" });
  const forwardByType = makeDynamic({ id_str: "2", type: "DYNAMIC_TYPE_FORWARD" });
  const forwardByOrig = makeDynamic({
    id_str: "3",
    type: "DYNAMIC_TYPE_WORD",
    orig: originalAv,
  });

  it("识别 DYNAMIC_TYPE_FORWARD 与含 orig 字段的转发动态", () => {
    expect(isForwardDynamicItem(originalAv)).toBe(false);
    expect(isForwardDynamicItem(forwardByType)).toBe(true);
    expect(isForwardDynamicItem(forwardByOrig)).toBe(true);
  });

  it("关闭过滤时保留全部，开启时仅保留原创并返回隐藏数", () => {
    const all = [originalAv, forwardByType, forwardByOrig];
    expect(filterDynamicItems(all, false)).toEqual({
      visible: all,
      hiddenCount: 0,
    });
    expect(filterDynamicItems(all, true)).toEqual({
      visible: [originalAv],
      hiddenCount: 2,
    });
  });
});
