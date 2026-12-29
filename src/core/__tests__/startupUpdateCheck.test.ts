import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UpdateCheckResult } from "../../services/api";
import {
  resetStartupUpdateCheckForTest,
  scheduleStartupUpdateCheck,
} from "../../utils/startupUpdateCheck";

function makeResult(hasUpdate: boolean, latestVersion = "0.3.4"): UpdateCheckResult {
  return {
    currentVersion: "0.3.3",
    latestVersion,
    hasUpdate,
    releaseName: `BiliPure PC v${latestVersion}`,
    releaseNotes: "",
    publishedAt: "2026-12-27T05:00:00Z",
    releaseUrl: `https://github.com/W0520/BiliPure-PC/releases/tag/v${latestVersion}`,
    assetName: `BiliPure-PC-v${latestVersion}-win64-portable.zip`,
    assetSize: 1024,
    downloadUrl: `https://github.com/W0520/BiliPure-PC/releases/download/v${latestVersion}/BiliPure-PC-v${latestVersion}-win64-portable.zip`,
  };
}

describe("startupUpdateCheck 启动自动检查更新", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetStartupUpdateCheckForTest();
  });

  afterEach(() => {
    vi.useRealTimers();
    resetStartupUpdateCheckForTest();
  });

  it("默认开启时延迟 2000ms 检查，有新版本时回调且防重复触发", async () => {
    const checkUpdate = vi.fn().mockResolvedValue(makeResult(true, "0.3.4"));
    const onUpdateAvailable = vi.fn();

    const first = scheduleStartupUpdateCheck({
      isTauri: true,
      isMock: false,
      autoCheckUpdate: undefined,
      checkUpdate,
      onUpdateAvailable,
    });
    const second = scheduleStartupUpdateCheck({
      isTauri: true,
      isMock: false,
      autoCheckUpdate: true,
      checkUpdate,
      onUpdateAvailable,
    });

    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(checkUpdate).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2000);
    expect(checkUpdate).toHaveBeenCalledTimes(1);
    expect(onUpdateAvailable).toHaveBeenCalledTimes(1);
    expect(onUpdateAvailable.mock.calls[0][0].latestVersion).toBe("0.3.4");
  });

  it("autoCheckUpdate 为 false、非 Tauri 或 Mock 模式时不触发检查", async () => {
    const checkUpdate = vi.fn().mockResolvedValue(makeResult(true));
    const onUpdateAvailable = vi.fn();

    expect(
      scheduleStartupUpdateCheck({
        isTauri: true,
        isMock: false,
        autoCheckUpdate: false,
        checkUpdate,
        onUpdateAvailable,
      })
    ).toBe(false);
    expect(
      scheduleStartupUpdateCheck({
        isTauri: false,
        isMock: false,
        autoCheckUpdate: true,
        checkUpdate,
        onUpdateAvailable,
      })
    ).toBe(false);
    expect(
      scheduleStartupUpdateCheck({
        isTauri: true,
        isMock: true,
        autoCheckUpdate: true,
        checkUpdate,
        onUpdateAvailable,
      })
    ).toBe(false);

    await vi.advanceTimersByTimeAsync(5000);
    expect(checkUpdate).not.toHaveBeenCalled();
    expect(onUpdateAvailable).not.toHaveBeenCalled();
  });

  it("已是最新版本时不回调，网络报错时完全静默吞错", async () => {
    const checkUpToDate = vi.fn().mockResolvedValue(makeResult(false, "0.3.3"));
    const onUpdateAvailable = vi.fn();

    scheduleStartupUpdateCheck({
      isTauri: true,
      isMock: false,
      checkUpdate: checkUpToDate,
      onUpdateAvailable,
    });
    await vi.advanceTimersByTimeAsync(2000);
    expect(checkUpToDate).toHaveBeenCalledTimes(1);
    expect(onUpdateAvailable).not.toHaveBeenCalled();

    resetStartupUpdateCheckForTest();
    const checkFail = vi.fn().mockRejectedValue(new Error("timeout"));
    scheduleStartupUpdateCheck({
      isTauri: true,
      isMock: false,
      checkUpdate: checkFail,
      onUpdateAvailable,
    });
    await vi.advanceTimersByTimeAsync(2000);
    expect(checkFail).toHaveBeenCalledTimes(1);
    expect(onUpdateAvailable).not.toHaveBeenCalled();
  });
});
