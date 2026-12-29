import { describe, expect, it } from "vitest";
import {
  buildFullDiagnosticText,
  buildGithubBugReportUrl,
  buildGithubFeatureRequestUrl,
  extractCustomHostIfPrivate,
  redactDiagnosticText,
} from "./diagnostics";

describe("diagnostics redaction", () => {
  it("strips cookies, keys, proxy tokens, uid, private hosts, and local usernames", () => {
    const sample = [
      "Cookie: SESSDATA=secret_s1; bili_jct=secret_j2",
      "Authorization: Bearer sk-1234567890abcdef",
      "http://127.0.0.1:45678/stream?token=proxy_secret_tok&url=https://upos.bilivideo.com/v.m4s",
      "path=C:\\Users\\测试用户\\AppData\\Roaming\\bilipure\\local_data.json",
      "pub=C:\\Users\\Public\\BiliPure-PC\\bilipure-pc.exe",
      "custom=https://private-llm.company.local/v1",
      "DedeUserID=123456789 mid=99887766",
    ].join("\n");

    const host = extractCustomHostIfPrivate("https://private-llm.company.local/v1");
    expect(host).toBe("private-llm.company.local");
    expect(extractCustomHostIfPrivate("https://api.deepseek.com/v1")).toBeNull();

    const cleaned = redactDiagnosticText(sample, [
      host!,
      "proxy_secret_tok",
      "123456789",
    ]);

    for (const bad of [
      "secret_s1",
      "secret_j2",
      "sk-1234567890abcdef",
      "proxy_secret_tok",
      "C:\\Users\\测试用户\\",
      "private-llm.company.local",
      "123456789",
      "99887766",
    ]) {
      expect(cleaned).not.toContain(bad);
    }
    expect(cleaned).toContain("<REDACTED>");
    expect(cleaned).toContain("C:\\Users\\Public\\BiliPure-PC");
  });

  it("produces redacted full report text", () => {
    const out = buildFullDiagnosticText(
      {
        appVersion: "0.3.0",
        generatedAtSecs: 1700000000,
        os: "windows",
        arch: "x86_64",
        ffmpeg: { available: true, version: "7.1" },
        cacheStats: {
          videoDetailEntries: 2,
          danmakuSegEntries: 3,
          bsbEntries: 0,
          bsbDiskBytes: 0,
          totalHits: 5,
          totalMisses: 1,
          totalEvictions: 0,
          hitRate: 83.3,
          rateLimited: false,
          rateLimitCooldownMs: 0,
          consecutiveRateLimits: 0,
        },
        settingsSummary: "dpapiProtected=true",
        recentErrors: [
          {
            timestampSecs: 1700000000,
            scope: "play",
            message: "failed token=abc123",
          },
        ],
        reportText: "版本: v0.3.0\nerr: sk-9999999999999",
      },
      {
        appVersion: "0.3.0",
        ffmpeg: { available: true, version: "7.1" },
        codecPreference: "avc",
      }
    );

    expect(out).not.toContain("sk-9999999999999");
    expect(out).toContain("v0.3.0");
    expect(out).toContain("FFmpeg: 就绪 (7.1)");
  });

  it("builds safe pre-filled GitHub issue URLs within length limit", () => {
    const bugUrl = buildGithubBugReportUrl(
      {
        appVersion: "0.3.1",
        generatedAtSecs: 1700000000,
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
        reportText: `SESSDATA=secret_abc ${"x".repeat(3000)}`,
      },
      { appVersion: "0.3.1", ffmpeg: { available: false, version: null } }
    );
    expect(bugUrl.startsWith("https://github.com/W0520/BiliPure-PC/issues/new?")).toBe(true);
    expect(bugUrl).toContain("template=bug_report.yml");
    expect(bugUrl).toContain("version=v0.3.1");
    expect(bugUrl).not.toContain("secret_abc");
    expect(bugUrl.length).toBeLessThanOrEqual(3800);

    expect(buildGithubFeatureRequestUrl()).toBe(
      "https://github.com/W0520/BiliPure-PC/issues/new?template=feature_request.yml&labels=enhancement"
    );
  });
});
