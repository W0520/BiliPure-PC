import { afterEach, describe, expect, it, vi } from "vitest";
import { buildImageFallbackChain } from "../../components/BiliImage";
import {
  buildDashMpdBlobUrl,
  classifyCdnHostPriority,
  probeEnvironmentCodecSupport,
  sortAndDedupeDurlUrls,
  sortAndDedupeStreamUrls,
} from "../../services/mpdBuilder";
import type { PlayUrlData, ProxyInfo } from "../../types/bilibili";
import {
  extractOriginalUrlFromProxy,
  extractSafeHost,
  getDirectImageFallbackUrl,
  getImageUrl,
  getProxyStreamUrl,
  getProxySubtitleUrl,
  upgradeToHttps,
} from "../../utils/format";
import {
  MAX_PLAYURL_REFRESH,
  MAX_TOTAL_FAILOVER_ATTEMPTS,
  STARTUP_TIMEOUT_MS,
  classifyPlaybackError,
  decideNextFailoverStep,
  type FailoverState,
} from "../../utils/streamFailover";

const MOCK_PROXY: ProxyInfo = {
  port: 18080,
  token: "secret_token_abc",
  baseUrl: "http://127.0.0.1:18080",
};

function makeBaseFailoverState(overrides: Partial<FailoverState> = {}): FailoverState {
  return {
    playMode: "dash",
    activeCodecKind: "hevc",
    failedCodecs: [],
    hasAvcFallback: true,
    videoCandidateIdx: 0,
    videoCandidateCount: 3,
    audioCandidateIdx: 0,
    audioCandidateCount: 2,
    mp4CandidateIdx: 0,
    mp4CandidateCount: 2,
    playUrlRefreshCount: 0,
    canRefreshPlayUrl: true,
    totalAttempts: 0,
    sawAuthError: false,
    sawNonAuthError: false,
    ...overrides,
  };
}

describe("3.1 URL HTTPS 升级、代理还原、脱敏域名与图片回退链", () => {
  it("upgradeToHttps 仅补全协议相对 //，保留 http/https 与回环地址原样", () => {
    expect(upgradeToHttps("http://i0.hdslb.com/bfs/archive/a.jpg")).toBe(
      "http://i0.hdslb.com/bfs/archive/a.jpg"
    );
    expect(upgradeToHttps("https://i0.hdslb.com/bfs/archive/a.jpg")).toBe(
      "https://i0.hdslb.com/bfs/archive/a.jpg"
    );
    expect(upgradeToHttps("//upos-sz-mirrorcos.bilivideo.com/v.m4s")).toBe(
      "https://upos-sz-mirrorcos.bilivideo.com/v.m4s"
    );
    expect(upgradeToHttps("http://127.0.0.1:18080/stream?x=1")).toBe(
      "http://127.0.0.1:18080/stream?x=1"
    );
    expect(upgradeToHttps("http://localhost:5173/test")).toBe("http://localhost:5173/test");
  });

  it("getImageUrl 仅按域名后缀精确匹配代理，不误代理伪造子串或回环", () => {
    const proxied = getImageUrl("http://i1.hdslb.com/bfs/face/u.jpg", MOCK_PROXY);
    expect(proxied).toContain("http://127.0.0.1:18080/img?token=secret_token_abc&url=");
    expect(decodeURIComponent(proxied.split("url=")[1])).toBe(
      "https://i1.hdslb.com/bfs/face/u.jpg"
    );

    expect(getImageUrl("https://evil.com/?next=hdslb.com", MOCK_PROXY)).toBe(
      "https://evil.com/?next=hdslb.com"
    );
    expect(getImageUrl("http://127.0.0.1:18080/img?token=x&url=a", MOCK_PROXY)).toBe(
      "http://127.0.0.1:18080/img?token=x&url=a"
    );
  });

  it("getProxyStreamUrl 保留原始 http:// 协议，getProxySubtitleUrl 补全 // 并拼代理", () => {
    const s = getProxyStreamUrl("http://upos-sz-mirrorali.bilivideo.com/v.m4s?sign=1", MOCK_PROXY);
    expect(decodeURIComponent(s.split("url=")[1])).toBe(
      "http://upos-sz-mirrorali.bilivideo.com/v.m4s?sign=1"
    );
    const sub = getProxySubtitleUrl("//aisubtitle.hdslb.com/bfs/sub.json", MOCK_PROXY);
    expect(decodeURIComponent(sub.split("url=")[1])).toBe(
      "https://aisubtitle.hdslb.com/bfs/sub.json"
    );
    // 安全边界：危险协议仍被图片回退校验拦截
    expect(getDirectImageFallbackUrl("javascript:alert(1)")).toBe("");
    expect(getDirectImageFallbackUrl("data:text/html,<script>alert(1)</script>")).toBe("");
  });

  it("extractOriginalUrlFromProxy / extractSafeHost / getDirectImageFallbackUrl 严格剥离敏感参数", () => {
    const proxied = getProxyStreamUrl(
      "http://upos-sz-mirrorhw.bilivideo.com/upgcxcode/1.m4s?sign=TOPSECRET&upsig=XYZ&e=999",
      MOCK_PROXY
    );
    expect(extractOriginalUrlFromProxy(proxied)).toBe(
      "http://upos-sz-mirrorhw.bilivideo.com/upgcxcode/1.m4s?sign=TOPSECRET&upsig=XYZ&e=999"
    );
    expect(extractSafeHost(proxied)).toBe("upos-sz-mirrorhw.bilivideo.com");
    expect(getDirectImageFallbackUrl(getImageUrl("http://i0.hdslb.com/a.jpg", MOCK_PROXY))).toBe(
      "https://i0.hdslb.com/a.jpg"
    );
  });

  it("buildImageFallbackChain 按 代理 -> 直连 HTTPS -> 剥离缩放后缀 依次去重回退", () => {
    const raw = "http://i0.hdslb.com/bfs/archive/demo.jpg@412w_232h_1c.webp";
    const chain = buildImageFallbackChain(raw, MOCK_PROXY);
    expect(chain).toHaveLength(3);
    expect(chain[0]).toContain("http://127.0.0.1:18080/img?");
    expect(chain[1]).toBe("https://i0.hdslb.com/bfs/archive/demo.jpg@412w_232h_1c.webp");
    expect(chain[2]).toBe("https://i0.hdslb.com/bfs/archive/demo.jpg");

    // 已代理 URL 同样可以还原直连与原图
    const fromProxied = buildImageFallbackChain(chain[0], MOCK_PROXY);
    expect(fromProxied).toEqual(chain);
  });
});

describe("3.2 & 3.3 双轨 PCDN 降权排序、MediaSource 检测与 MPD 构建", () => {
  const originalMediaSource = (globalThis as any).MediaSource;

  afterEach(() => {
    if (originalMediaSource === undefined) {
      delete (globalThis as any).MediaSource;
    } else {
      (globalThis as any).MediaSource = originalMediaSource;
    }
    vi.restoreAllMocks();
  });

  it("classifyCdnHostPriority 与 sortAndDedupeStreamUrls 将官方镜像前置、PCDN 排至末尾", () => {
    expect(classifyCdnHostPriority("https://upos-sz-mirrorcos.bilivideo.com/v.m4s").tier).toBe(0);
    expect(classifyCdnHostPriority("https://upos-hz-mirrorakam.akamaized.net/v.m4s").tier).toBe(0);
    expect(classifyCdnHostPriority("https://upos-sz-mirrorali.bilivideo.com/v.m4s").tier).toBe(0);
    expect(classifyCdnHostPriority("https://upos-sz-mirrorhw.bilivideo.com/v.m4s").tier).toBe(0);
    expect(classifyCdnHostPriority("https://xy123.mcdn.bilivideo.cn/v.m4s").tier).toBe(2);
    expect(classifyCdnHostPriority("https://test.pcdn.bilivideo.cn/v.m4s").tier).toBe(2);
    expect(classifyCdnHostPriority("https://foo.szbdyd.com/v.m4s").tier).toBe(2);
    expect(classifyCdnHostPriority("https://a.mountaintoys.cn/v.m4s").tier).toBe(2);
    expect(classifyCdnHostPriority("https://bcache.bilivideo.com/v.m4s").tier).toBe(2);

    const sorted = sortAndDedupeStreamUrls({
      baseUrl: "http://xy1.mcdn.bilivideo.cn/v.m4s?id=1",
      backupUrl: [
        "http://test.szbdyd.com/v.m4s?id=1",
        "http://other-cdn.bilivideo.com/v.m4s?id=1",
        "http://upos-sz-mirrorali.bilivideo.com/v.m4s?id=1",
        "http://upos-sz-mirrorali.bilivideo.com/v.m4s?id=1", // 完全重复项须去重
        "http://upos-hz-mirrorcos.bilivideo.com/v.m4s?id=1",
        "http://node.mountaintoys.cn/v.m4s?id=1",
        "http://node.bcache.bilivideo.com/v.m4s?id=1",
      ],
    });

    expect(sorted).toEqual([
      "http://upos-sz-mirrorali.bilivideo.com/v.m4s?id=1",
      "http://upos-hz-mirrorcos.bilivideo.com/v.m4s?id=1",
      "http://other-cdn.bilivideo.com/v.m4s?id=1",
      "http://xy1.mcdn.bilivideo.cn/v.m4s?id=1",
      "http://test.szbdyd.com/v.m4s?id=1",
      "http://node.mountaintoys.cn/v.m4s?id=1",
      "http://node.bcache.bilivideo.com/v.m4s?id=1",
    ]);

    const sortedDurl = sortAndDedupeDurlUrls([
      {
        url: "http://xy.pcdn.bilivideo.cn/f.mp4",
        backup_url: ["http://upos-sz-mirrorhw.bilivideo.com/f.mp4"],
      },
    ]);
    expect(sortedDurl[0]).toBe("http://upos-sz-mirrorhw.bilivideo.com/f.mp4");
    expect(sortedDurl[1]).toBe("http://xy.pcdn.bilivideo.cn/f.mp4");
  });

  it("probeEnvironmentCodecSupport 与 buildDashMpdBlobUrl 过滤不支持编码并支持双轨独立索引不回绕", () => {
    (globalThis as any).MediaSource = {
      isTypeSupported: (mime: string) => mime.includes("avc1") || mime.includes("mp4a"),
    };

    const support = probeEnvironmentCodecSupport();
    expect(support).toEqual({ avc: true, hevc: false, av1: false });

    const playUrl: PlayUrlData = {
      quality: 80,
      accept_description: ["1080P"],
      accept_quality: [80],
      dash: {
        duration: 120,
        video: [
          {
            id: 80,
            codecid: 13,
            codecs: "av01.0.04M.08",
            bandwidth: 2000000,
            mimeType: "video/mp4",
            baseUrl: "http://upos-sz-mirrorcos.bilivideo.com/av1.m4s",
            SegmentBase: { Initialization: "0-999", indexRange: "1000-1200" },
          },
          {
            id: 80,
            codecid: 7,
            codecs: "avc1.640028",
            bandwidth: 3000000,
            mimeType: "video/mp4",
            baseUrl: "http://xy.mcdn.bilivideo.cn/avc.m4s",
            backupUrl: [
              "http://upos-sz-mirrorali.bilivideo.com/avc.m4s",
              "http://upos-sz-mirrorhw.bilivideo.com/avc.m4s",
            ],
            SegmentBase: { Initialization: "0-999", indexRange: "1000-1200" },
          },
        ],
        audio: [
          {
            id: 30280,
            codecs: "mp4a.40.2",
            bandwidth: 192000,
            mimeType: "audio/mp4",
            baseUrl: "http://upos-hz-mirrorcos.bilivideo.com/a1.m4s",
            backupUrl: ["http://upos-sz-mirrorhw.bilivideo.com/a2.m4s"],
            SegmentBase: { Initialization: "0-500", indexRange: "501-800" },
          },
        ],
      },
    };

    const res = buildDashMpdBlobUrl(playUrl, MOCK_PROXY, 80, "av1", 0, {
      videoCandidateIndex: 1,
      audioCandidateIndex: 99, // 越界须钳制到最后一条，不得 % 回绕
    });
    expect(res).not.toBeNull();
    expect(res!.codecKind).toBe("avc");
    expect(res!.codecid).toBe(7);
    expect(res!.videoHost).toBe("upos-sz-mirrorhw.bilivideo.com");
    expect(res!.videoCandidateIndex).toBe(1);
    expect(res!.videoCandidateCount).toBe(3);
    expect(res!.audioHost).toBe("upos-sz-mirrorhw.bilivideo.com");
    expect(res!.audioCandidateIndex).toBe(1);
    expect(res!.audioCandidateCount).toBe(2);
    res!.cleanup();
  });
});

describe("3.2, 3.3 & 3.4 错误分类、双轨故障切换状态机与脱敏验证", () => {
  it("首帧起播超时常数为 6000ms，刷新上限为 1 次", () => {
    expect(STARTUP_TIMEOUT_MS).toBe(6000);
    expect(MAX_PLAYURL_REFRESH).toBe(1);
  });

  it("classifyPlaybackError 正确识别 403 / 410 / TLS / 超时 / 解码错误并严格脱敏 host", () => {
    const e403 = classifyPlaybackError({
      source: "dash",
      event: {
        error: {
          code: 27,
          message: "HTTP 403",
          data: {
            request: {
              mediaType: "video",
              url: "http://127.0.0.1:18080/stream?token=TOPSECRET&url=https%3A%2F%2Fupos-sz-mirrorcos.bilivideo.com%2Fv.m4s%3Fsign%3DSECRET999%26SESSDATA%3DCOOKIE888",
            },
            response: { status: 403 },
          },
        },
      },
    });
    expect(e403.category).toBe("http_403");
    expect(e403.isAuthExpired).toBe(true);
    expect(e403.failedTrack).toBe("video");
    expect(e403.failedHost).toBe("upos-sz-mirrorcos.bilivideo.com");
    expect(e403.detail).not.toContain("TOPSECRET");
    expect(e403.detail).not.toContain("SECRET999");

    const e410 = classifyPlaybackError({
      source: "dash",
      event: {
        error: {
          message: "status 410 Gone",
          data: { request: { mediaType: "audio" }, response: { status: 410 } },
        },
      },
      activeAudioHost: "upos-sz-mirrorali.bilivideo.com",
    });
    expect(e410.category).toBe("http_410");
    expect(e410.isAuthExpired).toBe(true);
    expect(e410.failedTrack).toBe("audio");
    expect(e410.failedHost).toBe("upos-sz-mirrorali.bilivideo.com");

    const eTls = classifyPlaybackError({
      source: "dash",
      event: { error: { message: "[TLS_ERROR] certificate verify failed" } },
      activeVideoHost: "xy.mcdn.bilivideo.cn",
    });
    expect(eTls.category).toBe("tls");
    expect(eTls.label).toBe("证书校验失败");

    // 精简版 Windows：HEVC 有视频分片/缓冲但 6s 无首帧 → 判定为解码不支持
    const eBlackScreen = classifyPlaybackError({
      source: "timeout",
      activeCodecKind: "hevc",
      activeVideoHost: "upos-sz-mirrorcos.bilivideo.com",
      videoChunksLoaded: 2,
      hasBufferedData: true,
    });
    expect(eBlackScreen.category).toBe("decode");
    expect(eBlackScreen.isDecodeError).toBe(true);
  });

  it("decideNextFailoverStep 严格执行解码降级、双轨独立切线、403/410 限刷一次与上限防死循环", () => {
    // 1. 运行时解码失败立即降级 H.264
    const decodeErr = classifyPlaybackError({
      source: "native",
      nativeErrorCode: 3,
      activeVideoHost: "upos-sz-mirrorcos.bilivideo.com",
    });
    const d1 = decideNextFailoverStep(makeBaseFailoverState({ activeCodecKind: "hevc" }), decodeErr);
    expect(d1.action).toBe("fallback_h264");

    // 2. 仅音频轨失败只推进 audioCandidateIdx
    const audioErr = classifyPlaybackError({
      source: "dash",
      event: { error: { message: "network", data: { request: { mediaType: "audio" } } } },
    });
    const d2 = decideNextFailoverStep(
      makeBaseFailoverState({ videoCandidateIdx: 1, videoCandidateCount: 3, audioCandidateIdx: 0, audioCandidateCount: 2 }),
      audioErr
    );
    expect(d2).toEqual({ action: "switch_dash_candidate", nextVideoIdx: 1, nextAudioIdx: 1 });

    // 3. 全部候选均为 403/410 时最多允许刷新 1 次 playurl
    const authErr = classifyPlaybackError({
      source: "dash",
      event: { error: { message: "HTTP 403", data: { response: { status: 403 } } } },
    });
    const d3 = decideNextFailoverStep(
      makeBaseFailoverState({
        activeCodecKind: "avc",
        hasAvcFallback: false,
        videoCandidateIdx: 2,
        videoCandidateCount: 3,
        audioCandidateIdx: 1,
        audioCandidateCount: 2,
        sawAuthError: true,
        sawNonAuthError: false,
        playUrlRefreshCount: 0,
      }),
      authErr
    );
    expect(d3.action).toBe("refresh_playurl");

    // 已刷新过 1 次后不得再次刷新，转向 mp4 或 fatal
    const d4 = decideNextFailoverStep(
      makeBaseFailoverState({
        activeCodecKind: "avc",
        hasAvcFallback: false,
        videoCandidateIdx: 2,
        videoCandidateCount: 3,
        audioCandidateIdx: 1,
        audioCandidateCount: 2,
        mp4CandidateCount: 0,
        sawAuthError: true,
        sawNonAuthError: false,
        playUrlRefreshCount: MAX_PLAYURL_REFRESH,
      }),
      authErr
    );
    expect(d4.action).toBe("fatal");

    // 4. 达到总重试次数上限强制 fatal，杜绝死循环
    const d5 = decideNextFailoverStep(
      makeBaseFailoverState({ totalAttempts: MAX_TOTAL_FAILOVER_ATTEMPTS }),
      audioErr
    );
    expect(d5.action).toBe("fatal");

    // 5. 连续 2 次官方节点 tls/network/timeout 失败且无 H.264 降级空间时，快速收敛到 MP4 兜底
    const netErr = classifyPlaybackError({
      source: "dash",
      event: { error: { message: "[TLS_ERROR] handshake failure" } },
    });
    const d6 = decideNextFailoverStep(
      makeBaseFailoverState({
        activeCodecKind: "avc",
        hasAvcFallback: false,
        videoCandidateIdx: 1,
        videoCandidateCount: 5,
        mp4CandidateCount: 2,
        consecutiveNetworkFailures: 1,
        currentVideoHostIsOfficial: true,
      }),
      netErr
    );
    expect(d6.action).toBe("switch_to_mp4");
  });
});
