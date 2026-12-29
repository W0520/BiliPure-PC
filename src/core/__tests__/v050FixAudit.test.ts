import { afterEach, describe, expect, it, vi } from "vitest";
import { probeWebviewProxyHealth } from "../../store/appStore";
import {
  buildDiagnosticExtraSecrets,
  buildFullDiagnosticText,
  buildGithubBugReportUrl,
  buildVersionEnvText,
} from "../../utils/diagnostics";

describe("v0.5.0-fix diagnostics DPR 格式化与探活状态输出", () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    if (originalWindow === undefined) {
      // @ts-expect-error restore undefined window in node test env
      delete globalThis.window;
    } else {
      Object.defineProperty(globalThis, "window", {
        value: originalWindow,
        configurable: true,
        writable: true,
      });
    }
    vi.restoreAllMocks();
  });

  function mockWindowSize(innerWidth: number, innerHeight: number, devicePixelRatio: number) {
    Object.defineProperty(globalThis, "window", {
      value: { innerWidth, innerHeight, devicePixelRatio },
      configurable: true,
      writable: true,
    });
  }

  it("将冗长浮点 DPR 格式化为最多两位小数", () => {
    mockWindowSize(1280, 760, 1.2500000476837158);
    expect(buildVersionEnvText({ appVersion: "0.4.5" })).toContain("窗口与缩放: 1280x760 @ 1.25x");

    mockWindowSize(1920, 1080, 1.5);
    expect(buildVersionEnvText({ appVersion: "0.4.5" })).toContain("窗口与缩放: 1920x1080 @ 1.5x");

    mockWindowSize(1920, 1080, 2);
    expect(buildVersionEnvText({ appVersion: "0.4.5" })).toContain("窗口与缩放: 1920x1080 @ 2x");
  });

  it("准确输出 WebView->本地代理 可达 / 不可达(脱敏) / 未检测 三态", () => {
    mockWindowSize(1280, 760, 1);

    const unknownText = buildFullDiagnosticText(null, {
      appVersion: "0.4.5",
    });
    expect(unknownText).toContain("--- 前端运行环境 ---");
    expect(unknownText).toContain("WebView->本地代理: 未检测");

    const okText = buildFullDiagnosticText(null, {
      appVersion: "0.4.5",
      webviewProxyReachable: true,
      webviewProxyProbeError: null,
    });
    expect(okText).toContain("WebView->本地代理: 可达");

    const failText = buildFullDiagnosticText(null, {
      appVersion: "0.4.5",
      webviewProxyReachable: false,
      webviewProxyProbeError: "Failed to fetch token=abc123456",
    });
    expect(failText).toContain("WebView->本地代理: 不可达");
    expect(failText).not.toContain("abc123456");
  });
});

describe("v0.5.0-fix Whisper 诊断脱敏统一收口", () => {
  it("buildDiagnosticExtraSecrets 收集 Whisper 私钥与私有域名且不误伤官方/回环域名", () => {
    const secrets = buildDiagnosticExtraSecrets({
      subtitleTranslateApiKey: "main_secret_key_001",
      subtitleTranslateBaseUrl: "https://api.deepseek.com/v1",
      whisperApiKey: "whisper_secret_key_002",
      whisperBaseUrl: "https://asr.private-corp.internal/v1",
      sponsorServerUrl: "https://bsb.private-node.local",
      aiInboxDir: "C:\\Users\\Alice\\AiInbox",
    });

    expect(secrets).toContain("main_secret_key_001");
    expect(secrets).toContain("whisper_secret_key_002");
    expect(secrets).toContain("asr.private-corp.internal");
    expect(secrets).toContain("bsb.private-node.local");
    expect(secrets).toContain("C:\\Users\\Alice\\AiInbox");
    expect(secrets).not.toContain("api.deepseek.com");

    const loopbackSecrets = buildDiagnosticExtraSecrets({
      whisperBaseUrl: "http://127.0.0.1:8000/v1",
      subtitleTranslateBaseUrl: "https://api.openai.com/v1",
    });
    expect(loopbackSecrets).toHaveLength(0);
  });

  it("buildVersionEnvText / buildFullDiagnosticText / buildGithubBugReportUrl 均彻底剥离 Whisper 敏感项", () => {
    const settings = {
      subtitleTranslateApiKey: "main_key_9999",
      whisperApiKey: "wh_secret_8888",
      whisperBaseUrl: "https://my-whisper.internal.example/v1",
      sponsorServerUrl: "https://sponsor.internal.example",
    };
    const extraSecrets = buildDiagnosticExtraSecrets(settings);
    const report = {
      reportText:
        "err=wh_secret_8888 endpoint=https://my-whisper.internal.example/v1 main=main_key_9999",
      ffmpeg: { available: false, version: null },
      recentErrorCount: 1,
    } as any;
    const ctx = {
      appVersion: "0.4.5",
      webviewProxyReachable: false,
      webviewProxyProbeError: "connect failed https://my-whisper.internal.example/v1",
      extraSecrets,
    };

    const envText = buildVersionEnvText(ctx);
    const fullText = buildFullDiagnosticText(report, ctx);
    const bugUrl = buildGithubBugReportUrl(report, ctx);
    const decodedBugUrl = decodeURIComponent(bugUrl);

    for (const out of [envText, fullText, decodedBugUrl]) {
      expect(out).not.toContain("wh_secret_8888");
      expect(out).not.toContain("my-whisper.internal.example");
      expect(out).not.toContain("main_key_9999");
    }
    expect(fullText).toContain("<REDACTED>");
  });
});

describe("v0.5.0-fix probeWebviewProxyHealth 探针", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const sampleProxy = {
    port: 18999,
    token: "super_secret_proxy_token_xyz",
    baseUrl: "http://127.0.0.1:18999",
  };

  it("200 {ok:true} 返回可达", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await probeWebviewProxyHealth(sampleProxy);
    expect(res).toEqual({ reachable: true, error: null });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      "http://127.0.0.1:18999/health?token=super_secret_proxy_token_xyz"
    );
  });

  it("403 返回不可达与 HTTP 状态", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        json: async () => ({ ok: false }),
      })
    );

    const res = await probeWebviewProxyHealth(sampleProxy);
    expect(res).toEqual({ reachable: false, error: "HTTP 403" });
  });

  it("网络异常抛出带 token 错误时自动脱敏", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(
        new Error("TypeError: Failed to fetch http://127.0.0.1:18999/health?token=super_secret_proxy_token_xyz")
      )
    );

    const res = await probeWebviewProxyHealth(sampleProxy);
    expect(res.reachable).toBe(false);
    expect(res.error).toBeTruthy();
    expect(res.error).not.toContain("super_secret_proxy_token_xyz");
    expect(res.error).toContain("<REDACTED>");
  });
});
