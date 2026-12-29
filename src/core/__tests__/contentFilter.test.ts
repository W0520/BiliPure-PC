import { describe, expect, it } from "vitest";
import type { BlockedUpRecord, ContentFilterConfig, VideoCardItem } from "../../types/bilibili";
import {
  exportContentFilterJson,
  filterVideoCards,
  importContentFilterJson,
  validateRulePattern,
} from "../contentFilter";

const sampleVideos: VideoCardItem[] = [
  {
    bvid: "BV1aaa",
    title: "Rust Tauri 2 桌面端实战教程",
    pic: "",
    duration: 900,
    owner: { mid: 101, name: "示例创作者" },
    stat: { view: 12000, danmaku: 100 },
  },
  {
    bvid: "BV1bbb",
    title: "震惊！必看！30秒看懂某热点事件",
    pic: "",
    duration: 45,
    owner: { mid: 102, name: "标题党营销号" },
    stat: { view: 50000, danmaku: 300 },
  },
  {
    bvid: "BV1ccc",
    title: "游戏直播精彩切片合集",
    pic: "",
    duration: 900,
    owner: { mid: 103, name: "切片君" },
    stat: { view: 8000, danmaku: 50 },
  },
  {
    bvid: "BV1ddd",
    title: "安静学习音乐 1 小时",
    pic: "",
    duration: 3600,
    owner: { mid: 104, name: "学习博主" },
    stat: { view: 20000, danmaku: 80 },
  },
];

describe("contentFilter 多维过滤与规则校验/备份", () => {
  it("validateRulePattern 正确校验普通词、合法正则与非法正则", () => {
    expect(validateRulePattern("震惊").valid).toBe(true);
    expect(validateRulePattern("/(震惊|必看)/i").valid).toBe(true);
    expect(validateRulePattern("/[unclosed/i").valid).toBe(false);
    expect(validateRulePattern("/abc/z").valid).toBe(false);
    expect(validateRulePattern("   ").valid).toBe(false);
  });

  it("支持标题关键词、正则、非法正则容错、UP 黑名单、不感兴趣与时长过滤", () => {
    const config: ContentFilterConfig = {
      enabled: true,
      titleRules: ["震惊", "/[invalid/", "/切片/i"],
      minDurationSec: 60,
      maxDurationSec: 7200,
      showFilteredNotice: true,
    };
    const blockedUps: BlockedUpRecord[] = [{ mid: 104, name: "学习博主", addedAt: 1700000000 }];
    const result = filterVideoCards(sampleVideos, config, blockedUps, []);
    expect(result.items.map((v) => v.bvid)).toEqual(["BV1aaa"]);
    expect(result.filteredCount).toBe(3);
    expect(result.breakdown).toEqual({
      disliked: 0,
      blockedUp: 1,
      titleRule: 1, // BV1ccc 命中时长过滤先于标题
      duration: 1,
    });
  });

  it("JSON 导出与导入往返一致，且过滤非法正则", () => {
    const cfg: ContentFilterConfig = {
      enabled: true,
      titleRules: ["标题党", "/(引战|撕逼)/i"],
      minDurationSec: 60,
      maxDurationSec: 0,
      showFilteredNotice: true,
    };
    const ups: BlockedUpRecord[] = [{ mid: 999, name: "黑名单UP", addedAt: 1700000000 }];
    const json = exportContentFilterJson(cfg, ups);
    const restored = importContentFilterJson(json);
    expect(restored.contentFilter).toEqual(cfg);
    expect(restored.blockedUps).toEqual(ups);

    expect(() => importContentFilterJson("not-json")).toThrow();
    expect(() => importContentFilterJson("{}")).toThrow();
  });
});
