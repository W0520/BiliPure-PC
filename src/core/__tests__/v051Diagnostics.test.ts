import { describe, expect, it, beforeEach } from "vitest";
import {
  buildFullDiagnosticText,
  buildGithubBugReportUrl,
  buildVersionEnvText,
  formatMseSupport,
  type FrontendDiagnosticEvent,
  type FrontendPlaybackSnapshot,
} from "../../utils/diagnostics";
import { useAppStore } from "../../store/appStore";
import { IMAGE_PROXY_LOAD_TIMEOUT_MS, isProxyImageCandidate } from "../../components/BiliImage";
import { DEFAULT_LOCAL_DATA } from "../../services/api";

function makeSnapshot(overrides: Partial<FrontendPlaybackSnapshot> = {}): FrontendPlaybackSnapshot {
  return {
    source: "video",
    playMode: "dash",
    codec: "avc",
    quality: 80,
    host: "upos-sz-mirrorhw.bilivideo.com",
    hasFrame: false,
    isBuffering: false,
    readyState: 2,
    networkState: 2,
    videoWidth: 1920,
    videoHeight: 1080,
    bufferedSec: 4.25,
    videoChunks: 3,
    audioChunks: 2,
    mseSupport: formatMseSupport({ avc: true, hevc: false, av1: true }),
    updatedAtSecs: 1700000100,
    ...overrides,
  };
}

describe("v0.5.1 frontend diagnostics snapshot, errors, and redaction", () => {
  beforeEach(() => {
    useAppStore.setState({
      proxyInfo: null,
      lastPlaybackSnapshot: null,
      frontendPlaybackErrors: [],
      imageFallbackExhaustedCount: 0,
      imageProxyTimeoutCount: 0,
    });
  });

  it("formats MSE support flags compactly", () => {
    expect(formatMseSupport({ avc: true, hevc: false, av1: true })).toBe("avc=1 hevc=0 av1=1");
    expect(formatMseSupport({ avc: false, hevc: false, av1: false })).toBe("avc=0 hevc=0 av1=0");
  });

  it("includes playback snapshot, image exhaustion count (>0), and last 8 frontend errors before WebView/UA", () => {
    const errors: FrontendDiagnosticEvent[] = Array.from({ length: 12 }, (_, idx) => ({
      timestampSecs: 1700000000 + idx,
      scope: `player_timeout`,
      message: `err_idx_${idx} token=secret_proxy_tok`,
    }));

    const text = buildVersionEnvText({
      appVersion: "0.5.0",
      lastPlaybackSnapshot: makeSnapshot(),
      frontendPlaybackErrors: errors,
      imageFallbackExhaustedCount: 4,
      extraSecrets: ["secret_proxy_tok"],
    });

    expect(text).toContain(
      "播放器快照: src=video mode=dash codec=avc qn=80 host=upos-sz-mirrorhw.bilivideo.com frame=false buf=false ready=2 net=2 size=1920x1080 buffered=4.3s chunks=v3/a2 mse=[avc=1 hevc=0 av1=1]"
    );
    expect(text).toContain("封面回退耗尽计数: 4");
    expect(text).toContain("前端播放错误 (最近 8 条):");
    expect(text).not.toContain("err_idx_3");
    expect(text).toContain("err_idx_4");
    expect(text).toContain("err_idx_11");
    expect(text).not.toContain("secret_proxy_tok");
    expect(text.indexOf("播放器快照:")).toBeLessThan(text.indexOf("WebView/UA:"));
  });

  it("omits image exhaustion count when zero", () => {
    const text = buildVersionEnvText({
      appVersion: "0.5.0",
      imageFallbackExhaustedCount: 0,
    });
    expect(text).not.toContain("封面回退耗尽计数");
    expect(text).not.toContain("播放器快照");
    expect(text).not.toContain("前端播放错误");
  });

  it("redacts secrets in buildFullDiagnosticText and preserves compact frontend summary in truncated GitHub URL", () => {
    const longBackend = `SESSDATA=cookie_val_xyz sk-abcdef1234567890 C:\\Users\\Alice\\secret.txt private.internal.local ${"B".repeat(3200)}`;
    const ctx = {
      appVersion: "0.5.0",
      lastPlaybackSnapshot: makeSnapshot({ host: "upos-hz-mirrorakam.akamaized.net" }),
      frontendPlaybackErrors: [
        {
          timestampSecs: 1700000200,
          scope: "player_http_403",
          message: "mode=dash codec=avc host=upos-hz-mirrorakam.akamaized.net token=tok_secret_99",
        },
      ],
      imageFallbackExhaustedCount: 2,
      extraSecrets: ["tok_secret_99", "private.internal.local"],
    };

    const full = buildFullDiagnosticText(
      {
        appVersion: "0.5.0",
        generatedAtSecs: 1700000200,
        os: "windows",
        arch: "x86_64",
        ffmpeg: { available: false, version: null },
        cacheStats: {
          videoDetailEntries: 0,
          danmakuSegEntries: 0,
          bsbEntries: 0,
          bsbDiskBytes: 0,
          totalHits: 0,
          totalMisses: 0,
          totalEvictions: 0,
          hitRate: 0,
          rateLimited: false,
          rateLimitCooldownMs: 0,
          consecutiveRateLimits: 0,
        },
        settingsSummary: "dpapiProtected=true",
        recentErrors: [],
        reportText: longBackend,
      },
      ctx
    );

    for (const secret of [
      "cookie_val_xyz",
      "sk-abcdef1234567890",
      "C:\\Users\\Alice\\",
      "private.internal.local",
      "tok_secret_99",
    ]) {
      expect(full).not.toContain(secret);
    }

    const url = buildGithubBugReportUrl(
      {
        appVersion: "0.5.0",
        generatedAtSecs: 1700000200,
        os: "windows",
        arch: "x86_64",
        ffmpeg: { available: false, version: null },
        cacheStats: {
          videoDetailEntries: 0,
          danmakuSegEntries: 0,
          bsbEntries: 0,
          bsbDiskBytes: 0,
          totalHits: 0,
          totalMisses: 0,
          totalEvictions: 0,
          hitRate: 0,
          rateLimited: false,
          rateLimitCooldownMs: 0,
          consecutiveRateLimits: 0,
        },
        settingsSummary: "dpapiProtected=true",
        recentErrors: [],
        reportText: longBackend,
      },
      ctx
    );

    expect(url.length).toBeLessThanOrEqual(3800);
    const parsed = new URL(url);
    const diagParam = parsed.searchParams.get("diagnostics") || "";
    expect(diagParam).toContain("播放器快照:");
    expect(diagParam).toContain("player_http_403");
    expect(diagParam).toContain("封面回退耗尽计数: 2");
    expect(diagParam).not.toContain("tok_secret_99");
    expect(diagParam).not.toContain("cookie_val_xyz");
    expect(diagParam).not.toContain("private.internal.local");
  });

  it("appStore enforces 15-entry ring buffer, redacts proxy token, truncates message to 220 chars, and tracks snapshot & image counter", () => {
    useAppStore.setState({
      proxyInfo: { baseUrl: "http://127.0.0.1:45678", port: 45678, token: "my_super_proxy_token" },
    });

    const snap = makeSnapshot({ hasFrame: true, videoWidth: 1280, videoHeight: 720 });
    useAppStore.getState().setLastPlaybackSnapshot(snap);
    expect(useAppStore.getState().lastPlaybackSnapshot).toEqual(snap);

    for (let i = 0; i < 20; i++) {
      useAppStore
        .getState()
        .recordFrontendPlaybackError(
          "player_network",
          `evt_${i} token=my_super_proxy_token line1\nline2 ${"x".repeat(300)}`
        );
    }

    const stored = useAppStore.getState().frontendPlaybackErrors;
    expect(stored).toHaveLength(15);
    expect(stored[0].message.startsWith("evt_5 ")).toBe(true);
    expect(stored[14].message.startsWith("evt_19 ")).toBe(true);
    expect(stored[14].message.length).toBeLessThanOrEqual(220);
    expect(stored[14].message).not.toContain("my_super_proxy_token");
    expect(stored[14].message).not.toContain("\n");

    useAppStore.getState().incrementImageFallbackExhausted();
    useAppStore.getState().incrementImageFallbackExhausted();
    expect(useAppStore.getState().imageFallbackExhaustedCount).toBe(2);

    useAppStore.getState().setLastPlaybackSnapshot(null);
    expect(useAppStore.getState().lastPlaybackSnapshot).toBeNull();
  });

  it("tracks image proxy timeout fallback counter, detects proxy image URLs, and defaults GPU compat mode to false", () => {
    expect(IMAGE_PROXY_LOAD_TIMEOUT_MS).toBe(6000);
    expect(isProxyImageCandidate("http://127.0.0.1:45678/image?token=abc&url=https%3A%2F%2Fi0.hdslb.com%2Fa.jpg")).toBe(true);
    expect(isProxyImageCandidate("https://i0.hdslb.com/a.jpg")).toBe(false);
    expect(isProxyImageCandidate("http://127.0.0.1:45678/stream?token=abc")).toBe(false);

    useAppStore.getState().incrementImageProxyTimeout();
    useAppStore.getState().incrementImageProxyTimeout();
    expect(useAppStore.getState().imageProxyTimeoutCount).toBe(2);

    const text = buildVersionEnvText({
      appVersion: "0.5.0",
      imageProxyTimeoutCount: useAppStore.getState().imageProxyTimeoutCount,
    });
    expect(text).toContain("封面代理超时切直连计数: 2");

    const textZero = buildVersionEnvText({
      appVersion: "0.5.0",
      imageProxyTimeoutCount: 0,
    });
    expect(textZero).not.toContain("封面代理超时切直连计数");

    expect(DEFAULT_LOCAL_DATA.settings.disableHardwareAcceleration).toBe(false);
  });
});
