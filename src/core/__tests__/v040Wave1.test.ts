import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalVideoItem } from "../../types/bilibili";

const apiSaveLocalDataMock = vi.fn(async (data: unknown) => data);

vi.mock("../../services/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/api")>();
  return {
    ...actual,
    apiSaveLocalData: (...args: unknown[]) => apiSaveLocalDataMock(args[0]),
  };
});

import { useLocalStore } from "../../store/localStore";
import {
  applyAudioEnhancement,
  clampAudioGain,
  computeAudioNodeParams,
  hasAudioEnhancerGraph,
  needsAudioEnhancerGraph,
  normalizeAudioPreset,
} from "../../utils/audioEnhancer";
import {
  DEFAULT_PLAYER_KEY_BINDINGS,
  FRAME_STEP_SECONDS,
  PLAYER_SHORTCUT_ITEMS,
  computeFrameStepTarget,
  formatFrameTimestamp,
  formatPlayerKeyDisplay,
  formatPlayerKeyFromEvent,
  matchPlayerKeyEvent,
  normalizePlayerKeyBindings,
  normalizePlayerKeySpec,
} from "../../utils/playerShortcuts";
import {
  DEFAULT_SLEEP_TIMER_STATE,
  SLEEP_TIMER_OPTIONS,
  createSleepTimerState,
  formatSleepTimerBadge,
  getSleepTimerRemainingSec,
  isSleepTimerExpired,
} from "../../utils/sleepTimer";

function makeHistoryItem(bvid: string, title: string): LocalVideoItem {
  return {
    bvid,
    title,
    pic: "https://i0.hdslb.com/bfs/archive/demo.jpg",
    ownerName: "测试UP",
    addedAt: 1700000000,
  };
}

describe("v0.4.0-w1 localStore 本地历史删除与清空", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    apiSaveLocalDataMock.mockClear();
    useLocalStore.setState((state) => ({
      ...state,
      data: { ...state.data, localHistory: [] },
    }));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("支持新增、单条删除与清空并触发 apiSaveLocalData 持久化", () => {
    const store = useLocalStore.getState();
    store.addLocalHistory(makeHistoryItem("BV1AAA000001", "视频A"));
    store.addLocalHistory(makeHistoryItem("BV1BBB000002", "视频B"));
    expect(useLocalStore.getState().data.localHistory.map((h) => h.bvid)).toEqual([
      "BV1BBB000002",
      "BV1AAA000001",
    ]);

    // 删除不存在的 BV 号不应误触发无意义写入
    vi.advanceTimersByTime(300);
    apiSaveLocalDataMock.mockClear();
    useLocalStore.getState().removeLocalHistory("BV1NOTEXIST");
    vi.advanceTimersByTime(300);
    expect(apiSaveLocalDataMock).not.toHaveBeenCalled();

    // 单条删除
    useLocalStore.getState().removeLocalHistory("BV1BBB000002");
    expect(useLocalStore.getState().data.localHistory.map((h) => h.bvid)).toEqual([
      "BV1AAA000001",
    ]);
    vi.advanceTimersByTime(300);
    expect(apiSaveLocalDataMock).toHaveBeenCalledTimes(1);
    expect(
      (apiSaveLocalDataMock.mock.calls[0][0] as { localHistory: LocalVideoItem[] }).localHistory
    ).toHaveLength(1);

    // 清空本地历史
    useLocalStore.getState().clearLocalHistory();
    expect(useLocalStore.getState().data.localHistory).toEqual([]);
    vi.advanceTimersByTime(300);
    expect(apiSaveLocalDataMock).toHaveBeenCalledTimes(2);
    expect(
      (apiSaveLocalDataMock.mock.calls[1][0] as { localHistory: LocalVideoItem[] }).localHistory
    ).toEqual([]);
  });
});

describe("v0.4.0-w1 audioEnhancer 参数边界、懒初始化与安全降级", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("钳制增益在 [1.0, 3.0] 并规范化音效预设", () => {
    expect(clampAudioGain(Number.NaN)).toBe(1);
    expect(clampAudioGain(-2)).toBe(1);
    expect(clampAudioGain(0.5)).toBe(1);
    expect(clampAudioGain(1.5)).toBe(1.5);
    expect(clampAudioGain(4.2)).toBe(3);

    expect(normalizeAudioPreset("night")).toBe("night");
    expect(normalizeAudioPreset("vocal")).toBe("vocal");
    expect(normalizeAudioPreset("bass")).toBe("off");
    expect(normalizeAudioPreset(undefined)).toBe("off");

    expect(needsAudioEnhancerGraph(1, "off")).toBe(false);
    expect(needsAudioEnhancerGraph(1.5, "off")).toBe(true);
    expect(needsAudioEnhancerGraph(1, "night")).toBe(true);
    expect(needsAudioEnhancerGraph(1, "vocal")).toBe(true);

    const vocal = computeAudioNodeParams(2, "vocal");
    expect(vocal.highpassFreq).toBe(120);
    expect(vocal.vocalFreq).toBe(2500);
    expect(vocal.vocalGainDb).toBeGreaterThan(0);
    expect(vocal.gainValue).toBe(2);

    const night = computeAudioNodeParams(1, "night");
    expect(night.compressor.ratio).toBeGreaterThanOrEqual(8);
    expect(night.compressor.threshold).toBeLessThanOrEqual(-24);

    const pureBoost = computeAudioNodeParams(3, "off");
    expect(pureBoost.gainValue).toBe(3);
    expect(pureBoost.vocalGainDb).toBe(0);
    expect(pureBoost.compressor.ratio).toBeGreaterThan(1);
  });

  it("默认 100% + 关闭时懒初始化不创建 AudioContext，同一 video 仅创建一次 source", () => {
    const connections: Array<{ from: string; to: string }> = [];
    const makeParam = (init = 0) => ({
      value: init,
      setValueAtTime: vi.fn(function (this: { value: number }, v: number) {
        this.value = v;
      }),
    });
    const makeNode = (name: string) => ({
      name,
      type: "",
      frequency: makeParam(),
      Q: makeParam(),
      gain: makeParam(1),
      threshold: makeParam(),
      knee: makeParam(),
      ratio: makeParam(),
      attack: makeParam(),
      release: makeParam(),
      connect: vi.fn((target: { name?: string }) => {
        connections.push({ from: name, to: target?.name || "destination" });
      }),
    });

    let createSourceCount = 0;
    const resumeMock = vi.fn(async () => undefined);
    const ctorMock = vi.fn(function (this: Record<string, unknown>) {
      this.state = "suspended";
      this.currentTime = 1.2;
      this.destination = { name: "destination" };
      this.resume = resumeMock;
      this.createMediaElementSource = vi.fn(() => {
        createSourceCount += 1;
        return makeNode("source");
      });
      this.createBiquadFilter = vi.fn(() => makeNode("biquad"));
      this.createDynamicsCompressor = vi.fn(() => makeNode("compressor"));
      this.createGain = vi.fn(() => makeNode("gain"));
    });
    vi.stubGlobal("AudioContext", ctorMock);

    const fakeVideo = {} as HTMLVideoElement;

    // 默认直通：零开销不建图
    const idleRes = applyAudioEnhancement(fakeVideo, { gain: 1, preset: "off" });
    expect(idleRes).toEqual({ active: false, supported: true, degraded: false });
    expect(ctorMock).not.toHaveBeenCalled();
    expect(hasAudioEnhancerGraph(fakeVideo)).toBe(false);

    // 首次开启：创建唯一链路并唤醒 ctx.resume()
    const boostRes = applyAudioEnhancement(fakeVideo, { gain: 2, preset: "vocal" });
    expect(boostRes).toEqual({ active: true, supported: true, degraded: false });
    expect(ctorMock).toHaveBeenCalledTimes(1);
    expect(createSourceCount).toBe(1);
    expect(resumeMock).toHaveBeenCalledTimes(1);
    expect(hasAudioEnhancerGraph(fakeVideo)).toBe(true);
    expect(connections).toEqual([
      { from: "source", to: "gain" },
      { from: "gain", to: "biquad" },
      { from: "biquad", to: "biquad" },
      { from: "biquad", to: "biquad" },
      { from: "biquad", to: "biquad" },
      { from: "biquad", to: "compressor" },
      { from: "compressor", to: "gain" },
      { from: "gain", to: "destination" },
    ]);

    // 反复切换预设与恢复默认均复用同一 WeakMap source
    applyAudioEnhancement(fakeVideo, { gain: 3, preset: "night" });
    applyAudioEnhancement(fakeVideo, { gain: 1, preset: "off" });
    expect(ctorMock).toHaveBeenCalledTimes(1);
    expect(createSourceCount).toBe(1);
  });

  it("缺少 AudioContext 或 createMediaElementSource 抛异常时安全降级", () => {
    vi.stubGlobal("AudioContext", undefined);
    vi.stubGlobal("webkitAudioContext", undefined);
    const v1 = {} as HTMLVideoElement;
    expect(applyAudioEnhancement(v1, { gain: 2, preset: "off" })).toEqual({
      active: false,
      supported: false,
      degraded: true,
    });

    const brokenCtx = vi.fn(function (this: Record<string, unknown>) {
      this.createMediaElementSource = vi.fn(() => {
        throw new Error("InvalidStateError");
      });
    });
    vi.stubGlobal("AudioContext", brokenCtx);
    const v2 = {} as HTMLVideoElement;
    expect(() => applyAudioEnhancement(v2, { gain: 1.5, preset: "night" })).not.toThrow();
    expect(applyAudioEnhancement(v2, { gain: 1.5, preset: "night" }).degraded).toBe(true);
  });
});

describe("v0.4.0-w1 逐帧步进快捷键与时间戳钳制", () => {
  it("默认绑定 , / . 并归入 rate 分组，兼容中文标点 ， / 。", () => {
    expect(DEFAULT_PLAYER_KEY_BINDINGS.frameBackward).toBe(",");
    expect(DEFAULT_PLAYER_KEY_BINDINGS.frameForward).toBe(".");

    const prevMeta = PLAYER_SHORTCUT_ITEMS.find((i) => i.id === "frameBackward");
    const nextMeta = PLAYER_SHORTCUT_ITEMS.find((i) => i.id === "frameForward");
    expect(prevMeta?.group).toBe("rate");
    expect(nextMeta?.group).toBe("rate");

    expect(normalizePlayerKeySpec("，")).toBe(",");
    expect(normalizePlayerKeySpec("。")).toBe(".");
    expect(formatPlayerKeyDisplay(",")).toBe(", / ，");
    expect(formatPlayerKeyDisplay(".")).toBe(". / 。");

    expect(
      formatPlayerKeyFromEvent({
        key: "，",
        code: "Comma",
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        metaKey: false,
      })
    ).toBe(",");
    expect(
      matchPlayerKeyEvent(
        {
          key: "。",
          code: "Period",
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
          metaKey: false,
        },
        "."
      )
    ).toBe(true);

    const merged = normalizePlayerKeyBindings({
      frameBackward: "，",
      frameForward: "。",
    });
    expect(merged.frameBackward).toBe(",");
    expect(merged.frameForward).toBe(".");
  });

  it("按 1/30 秒前后步进并严格钳制在 [0, duration]", () => {
    expect(computeFrameStepTarget(0.01, -1, 60)).toBe(0);
    expect(computeFrameStepTarget(59.99, 1, 60)).toBe(60);
    expect(computeFrameStepTarget(10, 1, 60)).toBeCloseTo(10 + FRAME_STEP_SECONDS, 5);
    expect(computeFrameStepTarget(10, -1, 60)).toBeCloseTo(10 - FRAME_STEP_SECONDS, 5);

    expect(formatFrameTimestamp(0)).toBe("00:00.000");
    expect(formatFrameTimestamp(65.25)).toBe("01:05.250");
    expect(formatFrameTimestamp(3661.04)).toBe("1:01:01.040");
  });
});

describe("v0.4.0-w1 sleepTimer 睡眠定时纯逻辑", () => {
  it("支持关闭、倒计时档位与播完当前集，正确计算剩余与到期", () => {
    expect(SLEEP_TIMER_OPTIONS.map((o) => o.id)).toEqual([
      "off",
      "15m",
      "30m",
      "60m",
      "end-of-episode",
    ]);

    expect(formatSleepTimerBadge(DEFAULT_SLEEP_TIMER_STATE)).toBeNull();
    expect(isSleepTimerExpired(DEFAULT_SLEEP_TIMER_STATE, Date.now())).toBe(false);

    const endEp = createSleepTimerState("end-of-episode", 1000);
    expect(endEp.targetEndAtMs).toBeNull();
    expect(formatSleepTimerBadge(endEp, 2000)).toBe("本集停");
    expect(isSleepTimerExpired(endEp, 9999999)).toBe(false);

    const t15 = createSleepTimerState("15m", 10_000);
    expect(t15.targetEndAtMs).toBe(10_000 + 15 * 60 * 1000);
    expect(getSleepTimerRemainingSec(t15, 10_000)).toBe(900);
    expect(formatSleepTimerBadge(t15, 10_000)).toBe("15:00");
    expect(isSleepTimerExpired(t15, 10_000 + 899_000)).toBe(false);
    expect(formatSleepTimerBadge(t15, 10_000 + 899_000)).toBe("00:01");
    expect(isSleepTimerExpired(t15, 10_000 + 900_000)).toBe(true);
    expect(getSleepTimerRemainingSec(t15, 10_000 + 950_000)).toBe(0);
    expect(formatSleepTimerBadge(t15, 10_000 + 950_000)).toBe("00:00");
  });
});
