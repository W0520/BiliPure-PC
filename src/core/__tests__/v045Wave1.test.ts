import { afterEach, describe, expect, it, vi } from "vitest";
import { apiGetComments } from "../../services/api";
import type { CommentReplyItem } from "../../types/bilibili";
import {
  applyAudioEnhancement,
  computeAudioNodeParams,
  needsAudioEnhancerGraph,
  normalizeAudioPreset,
} from "../../utils/audioEnhancer";
import {
  commentHasTimestamp,
  countCommentFilterHits,
  dedupeCommentsByRpid,
  filterComments,
} from "../../utils/commentFilter";
import {
  DEFAULT_MINI_PLAYER_POS,
  MINI_PLAYER_MIN_EDGE,
  MINI_PLAYER_TOP_SAFE_MARGIN,
  clampMiniPlayerPosition,
  isMiniPlayerNearDefaultCorner,
} from "../../utils/miniPlayer";
import { DEFAULT_UI_PREFERENCES, normalizeUiPreferences } from "../../utils/uiPreferences";

function makeComment(overrides: Partial<CommentReplyItem> & { rpid: number }): CommentReplyItem {
  return {
    oid: 100,
    mid: 10,
    like: 0,
    action: 0,
    ctime: 1700000000,
    rcount: 0,
    member: {
      mid: "10",
      uname: "普通观众",
      avatar: "",
    },
    content: {
      message: "普通评论内容",
    },
    ...overrides,
  };
}

describe("v0.4.5-w1 miniPlayer 边界钳制与默认角判定", () => {
  it("正常坐标保留并四舍五入，null/非法值回退默认右下角", () => {
    expect(clampMiniPlayerPosition(null, 1280, 720, 340, 191)).toEqual(DEFAULT_MINI_PLAYER_POS);
    expect(
      clampMiniPlayerPosition({ right: Number.NaN, bottom: 50 }, 1280, 720, 340, 191)
    ).toEqual({ right: DEFAULT_MINI_PLAYER_POS.right, bottom: 50 });
    expect(clampMiniPlayerPosition({ right: 200.6, bottom: 120.2 }, 1280, 720, 340, 191)).toEqual({
      right: 201,
      bottom: 120,
    });
  });

  it("超出左/右/顶栏(84px)/底边(12px)时严格钳制在可视区内", () => {
    const clampedHigh = clampMiniPlayerPosition({ right: 9999, bottom: 9999 }, 1280, 720, 340, 191);
    expect(clampedHigh).toEqual({
      right: 1280 - 340 - MINI_PLAYER_MIN_EDGE,
      bottom: 720 - 191 - MINI_PLAYER_TOP_SAFE_MARGIN,
    });

    const clampedLow = clampMiniPlayerPosition({ right: -50, bottom: -30 }, 1280, 720, 340, 191);
    expect(clampedLow).toEqual({
      right: MINI_PLAYER_MIN_EDGE,
      bottom: MINI_PLAYER_MIN_EDGE,
    });
  });

  it("正确判定小窗是否仍位于默认右下角附近以决定返回顶部按钮避让", () => {
    expect(isMiniPlayerNearDefaultCorner(null)).toBe(true);
    expect(isMiniPlayerNearDefaultCorner({ right: 24, bottom: 24 })).toBe(true);
    expect(isMiniPlayerNearDefaultCorner({ right: 140, bottom: 90 })).toBe(true);
    expect(isMiniPlayerNearDefaultCorner({ right: 141, bottom: 24 })).toBe(false);
    expect(isMiniPlayerNearDefaultCorner({ right: 24, bottom: 91 })).toBe(false);
  });

  it("UiPreferences 默认与规范化兼容 miniPlayerPos", () => {
    expect(DEFAULT_UI_PREFERENCES.miniPlayerPos).toBeNull();
    expect(normalizeUiPreferences({}).miniPlayerPos).toBeNull();
    expect(normalizeUiPreferences({ miniPlayerPos: { right: 80.4, bottom: 60.8 } }).miniPlayerPos).toEqual({
      right: 80,
      bottom: 61,
    });
    expect(
      normalizeUiPreferences({ miniPlayerPos: { right: Number.POSITIVE_INFINITY, bottom: 10 } }).miniPlayerPos
    ).toBeNull();
  });
});

describe("v0.4.5-w1 audioEnhancer 5档预设与单声道合并", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("支持 off/night/vocal/music/cinema 5 档预设且单声道独立触发建图", () => {
    expect(normalizeAudioPreset("music")).toBe("music");
    expect(normalizeAudioPreset("cinema")).toBe("cinema");
    expect(normalizeAudioPreset("unknown")).toBe("off");

    expect(needsAudioEnhancerGraph(1, "off", false)).toBe(false);
    expect(needsAudioEnhancerGraph(1, "off", true)).toBe(true);
    expect(needsAudioEnhancerGraph(1, "music", false)).toBe(true);
    expect(needsAudioEnhancerGraph(1, "cinema", false)).toBe(true);

    const music = computeAudioNodeParams(1, "music", false);
    expect(music.lowshelfGainDb).toBeGreaterThan(0);
    expect(music.highshelfGainDb).toBeGreaterThan(0);
    expect(music.compressor.ratio).toBeGreaterThan(1);

    const cinema = computeAudioNodeParams(1.5, "cinema", true);
    expect(cinema.lowshelfGainDb).toBeGreaterThan(music.lowshelfGainDb);
    expect(cinema.compressor.ratio).toBeGreaterThan(music.compressor.ratio);
    expect(cinema.mono).toBe(true);
    expect(cinema.gainValue).toBe(1.5);
  });

  it("开启与关闭 mono 切换 monoNode 声道模式，缺少 AudioContext 时安全降级", () => {
    const makeParam = (init = 0) => ({
      value: init,
      setValueAtTime: vi.fn(function (this: { value: number }, v: number) {
        this.value = v;
      }),
    });
    const createdGains: Array<{
      channelCount: number;
      channelCountMode: string;
      channelInterpretation: string;
      gain: ReturnType<typeof makeParam>;
      connect: ReturnType<typeof vi.fn>;
    }> = [];
    const ctorMock = vi.fn(function (this: Record<string, unknown>) {
      this.state = "running";
      this.currentTime = 0.5;
      this.destination = { name: "destination" };
      this.resume = vi.fn(async () => undefined);
      this.createMediaElementSource = vi.fn(() => ({ connect: vi.fn() }));
      this.createBiquadFilter = vi.fn(() => ({
        type: "",
        frequency: makeParam(),
        Q: makeParam(),
        gain: makeParam(),
        connect: vi.fn(),
      }));
      this.createDynamicsCompressor = vi.fn(() => ({
        threshold: makeParam(),
        knee: makeParam(),
        ratio: makeParam(),
        attack: makeParam(),
        release: makeParam(),
        connect: vi.fn(),
      }));
      this.createGain = vi.fn(() => {
        const g = {
          channelCount: 2,
          channelCountMode: "max",
          channelInterpretation: "speakers",
          gain: makeParam(1),
          connect: vi.fn(),
        };
        createdGains.push(g);
        return g;
      });
    });
    vi.stubGlobal("AudioContext", ctorMock);

    const videoEl = {} as HTMLVideoElement;
    const monoOn = applyAudioEnhancement(videoEl, { gain: 1, preset: "off", mono: true });
    expect(monoOn).toEqual({ active: true, supported: true, degraded: false });
    const monoNode = createdGains[0];
    expect(monoNode.channelCount).toBe(1);
    expect(monoNode.channelCountMode).toBe("explicit");
    expect(monoNode.channelInterpretation).toBe("speakers");

    const monoOff = applyAudioEnhancement(videoEl, { gain: 1, preset: "off", mono: false });
    expect(monoOff).toEqual({ active: false, supported: true, degraded: false });
    expect(monoNode.channelCount).toBe(2);
    expect(monoNode.channelCountMode).toBe("max");
    expect(monoNode.channelInterpretation).toBe("speakers");

    vi.stubGlobal("AudioContext", undefined);
    vi.stubGlobal("webkitAudioContext", undefined);
    const degradedRes = applyAudioEnhancement({} as HTMLVideoElement, {
      gain: 1,
      preset: "off",
      mono: true,
    });
    expect(degradedRes).toEqual({ active: false, supported: false, degraded: true });
  });
});

describe("v0.4.5-w1 评论区排序、去重与神级筛选", () => {
  it("准确识别合法时间戳并拒绝非法秒/分", () => {
    expect(commentHasTimestamp("空降 03:45 太神了")).toBe(true);
    expect(commentHasTimestamp("1:02:30 这里反转")).toBe(true);
    expect(commentHasTimestamp("00:00 开始")).toBe(true);
    expect(commentHasTimestamp("非法时间 12:99 不算")).toBe(false);
    expect(commentHasTimestamp("非法小时 1:60:00 不算")).toBe(false);
    expect(commentHasTimestamp("普通文字 1234")).toBe(false);
  });

  it("按 rpid 严格去重并保留首次顺序", () => {
    const a = makeComment({ rpid: 1, content: { message: "first" } });
    const b = makeComment({ rpid: 2, content: { message: "second" } });
    const aDup = makeComment({ rpid: 1, content: { message: "dup" } });
    const c = makeComment({ rpid: 3, content: { message: "third" } });

    const merged = dedupeCommentsByRpid([a, b], [aDup, c]);
    expect(merged.map((x) => x.rpid)).toEqual([1, 2, 3]);
    expect(merged[0].content.message).toBe("first");
  });

  it("支持 UP 主、时间戳、关键词筛选及已展开楼中楼匹配与命中计数", () => {
    const c1 = makeComment({
      rpid: 1,
      member: { mid: "999", uname: "测试UP", avatar: "" },
      content: { message: "谢谢大家支持" },
    });
    const c2 = makeComment({
      rpid: 2,
      member: { mid: "20", uname: "课代表", avatar: "" },
      content: { message: "省流：02:15 直接看结论" },
    });
    const c3 = makeComment({
      rpid: 3,
      member: { mid: "30", uname: "路人甲", avatar: "" },
      content: { message: "求 BGM" },
    });
    const expandedMap: Record<number, CommentReplyItem[]> = {
      3: [
        makeComment({
          rpid: 301,
          member: { mid: "999", uname: "测试UP", avatar: "" },
          content: { message: "在 05:20 有歌名" },
        }),
      ],
    };

    const list = [c1, c2, c3];
    expect(countCommentFilterHits(list, 999, expandedMap)).toEqual({
      upCount: 2,
      timestampCount: 2,
    });
    expect(filterComments(list, { mode: "up", keyword: "", upMid: 999, expandedMap }).map((x) => x.rpid)).toEqual([
      1, 3,
    ]);
    expect(
      filterComments(list, { mode: "timestamp", keyword: "", upMid: 999, expandedMap }).map((x) => x.rpid)
    ).toEqual([2, 3]);
    expect(
      filterComments(list, { mode: "all", keyword: "歌名", upMid: 999, expandedMap }).map((x) => x.rpid)
    ).toEqual([3]);
    expect(
      filterComments(list, { mode: "all", keyword: "课代表", upMid: 999, expandedMap }).map((x) => x.rpid)
    ).toEqual([2]);
  });

  it("Mock 模式下最热含置顶，最新严格按 ctime 倒序不混置顶", async () => {
    const hot = await apiGetComments(123, 3, 0, true);
    expect(hot.isEnd).toBe(true);
    expect(hot.nextOffset).toBe("");
    expect(hot.allCount).toBe(hot.replies.length);
    expect(hot.replies.some((r) => Boolean(r.reply_control?.is_up_top))).toBe(true);

    const latest = await apiGetComments(123, 0, 0, true);
    expect(latest.isEnd).toBe(true);
    expect(latest.allCount).toBe(latest.replies.length);
    expect(latest.replies.some((r) => Boolean(r.reply_control?.is_up_top))).toBe(false);
    for (let i = 1; i < latest.replies.length; i++) {
      expect(latest.replies[i - 1].ctime).toBeGreaterThanOrEqual(latest.replies[i].ctime);
    }
  });
});
