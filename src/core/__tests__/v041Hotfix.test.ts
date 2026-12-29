import { afterEach, describe, expect, it, vi } from "vitest";
import { advanceImageFallbackState } from "../../components/BiliImage";
import { apiGetProxyInfoResult } from "../../services/api";
import { useAppStore } from "../../store/appStore";
import { formatBufferingProgressText } from "../../utils/streamFailover";

describe("v0.4.1 热修回归测试", () => {
  afterEach(() => {
    useAppStore.setState({
      proxyInfo: null,
      proxyReady: false,
      proxyInitError: null,
      toasts: [],
    });
    vi.useRealTimers();
  });

  it("BiliImage 回退状态推进仅在全部候选耗尽时标记 exhausted", () => {
    expect(advanceImageFallbackState(0, 3)).toEqual({ nextIdx: 1, exhausted: false });
    expect(advanceImageFallbackState(1, 3)).toEqual({ nextIdx: 2, exhausted: false });
    expect(advanceImageFallbackState(2, 3)).toEqual({ nextIdx: 3, exhausted: true });
    expect(advanceImageFallbackState(0, 1)).toEqual({ nextIdx: 1, exhausted: true });
  });

  it("formatBufferingProgressText 生成脱敏节点尝试进度文案", () => {
    expect(formatBufferingProgressText(null)).toBe("");
    expect(
      formatBufferingProgressText({
        attempt: 2,
        total: 6,
        host: "upos-sz-mirrorcos.bilivideo.com",
        codecLabel: "H.264",
      })
    ).toBe("正在尝试节点 2/6（upos-sz-mirrorcos.bilivideo.com · H.264）");
  });

  it("apiGetProxyInfoResult 与 appStore.retryInitProxy 显式返回并存储 proxyInitError", async () => {
    const res = await apiGetProxyInfoResult();
    expect(res.info).toBeNull();
    expect(res.error).toBeTruthy();

    const retried = await useAppStore.getState().retryInitProxy();
    expect(retried).toBeNull();
    expect(useAppStore.getState().proxyReady).toBe(true);
    expect(useAppStore.getState().proxyInitError).toBeTruthy();
  });

  it("showToast 在 1500ms 内对同类型同文案进行去重，防止双击并发重复弹错", () => {
    vi.useFakeTimers();
    const { showToast } = useAppStore.getState();

    showToast("投币失败：账号触发 B 站临时风控", "error");
    showToast("投币失败：账号触发 B 站临时风控", "error");
    expect(useAppStore.getState().toasts).toHaveLength(1);

    vi.advanceTimersByTime(1600);
    showToast("投币失败：账号触发 B 站临时风控", "error");
    expect(useAppStore.getState().toasts).toHaveLength(2);
  });
});
