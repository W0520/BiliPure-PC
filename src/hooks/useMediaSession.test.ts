import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildMediaArtwork,
  buildSafePositionState,
  claimMediaSessionOwner,
  clearMediaSessionIfOwner,
  getMediaSessionOwnerForTest,
  hasMediaSessionControl,
  resetMediaSessionOwnerForTest,
  resolveTrackActions,
  shouldEmitPositionUpdate,
} from "./useMediaSession";

describe("useMediaSession helpers", () => {
  afterEach(() => {
    resetMediaSessionOwnerForTest();
    vi.unstubAllGlobals();
  });

  it("enforces exclusive multi-tab control and pause-in-background retention", () => {
    // activePlayingTabId 非空时，仅正在播放的标签拥有控制权
    expect(hasMediaSessionControl("tab-a", false, "tab-a")).toBe(true);
    expect(hasMediaSessionControl("tab-b", true, "tab-a")).toBe(false);

    // 视频 B 开始播放触发 claimPlayback 后控制权立即切换
    expect(hasMediaSessionControl("tab-a", false, "tab-b")).toBe(false);
    expect(hasMediaSessionControl("tab-b", true, "tab-b")).toBe(true);

    // activePlayingTabId 为空时，仅当前激活标签拥有控制权
    expect(hasMediaSessionControl("tab-a", true, null)).toBe(true);
    expect(hasMediaSessionControl("tab-b", false, null)).toBe(false);

    // 无 tabId 时跟随 isTabActive
    expect(hasMediaSessionControl(undefined, true, "tab-other")).toBe(true);
    expect(hasMediaSessionControl(undefined, false, null)).toBe(false);
  });

  it("prevents background tab unmount from clearing active tab media session", () => {
    const handlers = new Map<string, MediaSessionActionHandler | null>();
    const fakeSession = {
      playbackState: "playing" as MediaSessionPlaybackState,
      metadata: { title: "Active Video B" } as unknown as MediaMetadata | null,
      setActionHandler: vi.fn((action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
        handlers.set(action, handler);
      }),
    };
    vi.stubGlobal("navigator", { mediaSession: fakeSession });

    const ownerA = Symbol("tab-a");
    const ownerB = Symbol("tab-b");
    claimMediaSessionOwner(ownerA);
    claimMediaSessionOwner(ownerB);

    // 后台旧标签 A 卸载时，不得误清正在播放的活跃标签 B
    clearMediaSessionIfOwner(ownerA);
    expect(getMediaSessionOwnerForTest()).toBe(ownerB);
    expect(fakeSession.playbackState).toBe("playing");
    expect(fakeSession.metadata).not.toBeNull();
    expect(fakeSession.setActionHandler).not.toHaveBeenCalled();

    // 真正的持有者 B 卸载时，才清空会话与回调
    clearMediaSessionIfOwner(ownerB);
    expect(getMediaSessionOwnerForTest()).toBeNull();
    expect(fakeSession.playbackState).toBe("none");
    expect(fakeSession.metadata).toBeNull();
    expect(handlers.get("play")).toBeNull();
    expect(handlers.get("pause")).toBeNull();
    expect(handlers.get("previoustrack")).toBeNull();
    expect(handlers.get("nexttrack")).toBeNull();
  });

  it("proxies artwork URLs and omits invalid/empty covers", () => {
    const proxy = { port: 43210, token: "tok123", baseUrl: "http://127.0.0.1:43210" };
    const artwork = buildMediaArtwork("https://i0.hdslb.com/bfs/archive/demo.jpg", proxy);
    expect(artwork).toHaveLength(1);
    expect(artwork![0].src).toContain("http://127.0.0.1:43210/img?");
    expect(artwork![0].src).toContain("token=tok123");

    expect(buildMediaArtwork(undefined, proxy)).toBeUndefined();
    expect(buildMediaArtwork("   ", proxy)).toBeUndefined();
    expect(buildMediaArtwork("javascript:alert(1)", proxy)).toBeUndefined();
  });

  it("dynamically toggles previoustrack and nexttrack for multi-part videos", () => {
    expect(resolveTrackActions(1, 1)).toEqual({ hasPrev: false, hasNext: false });
    expect(resolveTrackActions(3, 1)).toEqual({ hasPrev: false, hasNext: true });
    expect(resolveTrackActions(3, 2)).toEqual({ hasPrev: true, hasNext: true });
    expect(resolveTrackActions(3, 3)).toEqual({ hasPrev: true, hasNext: false });
  });

  it("guards invalid duration/rate/position and throttles position updates", () => {
    expect(buildSafePositionState(10, 0, 1)).toBeNull();
    expect(buildSafePositionState(10, Number.NaN, 1)).toBeNull();
    expect(buildSafePositionState(10, 100, 0)).toBeNull();
    expect(buildSafePositionState(-5, 100, 1.5)).toEqual({
      position: 0,
      duration: 100,
      playbackRate: 1.5,
    });
    expect(buildSafePositionState(200, 100, 1)).toEqual({
      position: 100,
      duration: 100,
      playbackRate: 1,
    });
    expect(buildSafePositionState(Number.POSITIVE_INFINITY, 100, 1)).toEqual({
      position: 0,
      duration: 100,
      playbackRate: 1,
    });

    const base = {
      isPlaying: true,
      position: 10,
      duration: 100,
      playbackRate: 1,
      updatedAtMs: 1000,
    };
    expect(shouldEmitPositionUpdate(null, base)).toBe(true);
    expect(shouldEmitPositionUpdate(base, { ...base, position: 10.4 })).toBe(false);
    expect(shouldEmitPositionUpdate(base, { ...base, position: 11.1 })).toBe(true);
    expect(shouldEmitPositionUpdate(base, { ...base, isPlaying: false })).toBe(true);
    expect(shouldEmitPositionUpdate(base, { ...base, playbackRate: 1.5 })).toBe(true);
    expect(shouldEmitPositionUpdate(base, { ...base, duration: 120 })).toBe(true);
  });
});
