import { describe, expect, it } from "vitest";
import {
  decideLiveMediaRecovery,
  isStaleRoomResponse,
} from "../../utils/liveResilience";
import { isCodecSupported } from "../../services/mpdBuilder";

describe("LiveRoomView 容错与竞态守卫", () => {
  it("MEDIA_ERROR 超过 2 次恢复后必须熔断，禁止无限循环", () => {
    const s1 = decideLiveMediaRecovery(0);
    expect(s1).toEqual({ action: "recover", nextAttempts: 1 });

    const s2 = decideLiveMediaRecovery(s1.nextAttempts);
    expect(s2).toEqual({ action: "swap_and_recover", nextAttempts: 2 });

    const s3 = decideLiveMediaRecovery(s2.nextAttempts);
    expect(s3).toEqual({ action: "failover_or_abort", nextAttempts: 2 });
  });

  it("旧房间或已卸载异步响应必须丢弃，避免覆写新房间状态", () => {
    expect(isStaleRoomResponse(1, 2, false)).toBe(true);
    expect(isStaleRoomResponse(2, 2, true)).toBe(true);
    expect(isStaleRoomResponse(2, 2, false)).toBe(false);
  });

  it("无 MediaSource 环境下 isCodecSupported 仅默认允许 avc", () => {
    if (typeof MediaSource === "undefined") {
      expect(isCodecSupported("video/mp4", "avc1.640028")).toBe(true);
      expect(isCodecSupported("video/mp4", "hev1.1.6.L120.90")).toBe(false);
      expect(isCodecSupported("video/mp4", "av01.0.08M.08")).toBe(false);
    }
  });
});
