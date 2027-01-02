import type { DashMediaStream, PlayUrlData, ProxyInfo } from "../types/bilibili";
import { escapeXml, extractSafeHost, getProxyStreamUrl, upgradeToHttps } from "../utils/format";

export type VideoCodecKind = "avc" | "hevc" | "av1";

export interface MpdBuildResult {
  mpdUrl: string;
  activeQuality: number;
  codec: string;
  codecKind: VideoCodecKind;
  codecid: number;
  width: number;
  height: number;
  bandwidth: number;
  videoStreamUrl: string;
  audioStreamUrl: string;
  videoRawUrl: string;
  audioRawUrl: string;
  videoHost: string;
  audioHost: string;
  videoCandidateIndex: number;
  videoCandidateCount: number;
  audioCandidateIndex: number;
  audioCandidateCount: number;
  hasAudioTrack: boolean;
  cleanup: () => void;
}

export interface MpdBuildOptions {
  excludeCodecs?: VideoCodecKind[];
  audioQualityPreference?: "auto" | "high" | "normal";
  videoCandidateIndex?: number;
  audioCandidateIndex?: number;
}

export interface CdnHostPriority {
  tier: 0 | 1 | 2;
  host: string;
  isOfficialMirror: boolean;
  isPcdn: boolean;
}

const OFFICIAL_MIRROR_PATTERNS = [
  "upos-sz-mirror",
  "upos-hz-mirror",
  "upos-bj-mirror",
  "mirrorali",
  "mirrorcos",
  "mirrorhw",
  "mirrorbd",
  "mirrorakm",
  "mirrorov",
  "upos-sz-estg",
  "upos-sz-static",
];

const PCDN_RISK_PATTERNS = [
  "mcdn",
  "pcdn",
  "szbdyd",
  "mountaintoys",
  "bcache",
  "xycdn",
  "p2p",
];

const CODEC_PROBES: Record<VideoCodecKind, string[]> = {
  av1: ['video/mp4; codecs="av01.0.04M.08"', 'video/mp4; codecs="av01.0.08M.08"'],
  hevc: ['video/mp4; codecs="hev1.1.6.L93.B0"', 'video/mp4; codecs="hvc1.1.6.L93.B0"'],
  avc: ['video/mp4; codecs="avc1.640028"', 'video/mp4; codecs="avc1.4d401f"'],
};

function isRawIpHost(host: string): boolean {
  const clean = host.trim().replace(/^\[|\]$/g, "");
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(clean)) return true;
  if (clean.includes(":")) return true;
  return false;
}

/**
 * 对 CDN 节点域名进行稳定性分级：
 * - tier 0：官方主干镜像 CDN（upos-sz-mirror* / upos-hz-mirror* / mirrorali / mirrorcos / mirrorhw 等）
 * - tier 1：常规未知节点
 * - tier 2：PCDN / 高风险节点（mcdn / pcdn / szbdyd / mountaintoys / bcache / 纯 IP 等）
 */
export function classifyCdnHostPriority(rawUrl: string): CdnHostPriority {
  const normalized = upgradeToHttps(rawUrl);
  const host = extractSafeHost(normalized);
  if (!host) {
    return { tier: 2, host: "", isOfficialMirror: false, isPcdn: false };
  }
  const isPcdn =
    isRawIpHost(host) || PCDN_RISK_PATTERNS.some((kw) => host.includes(kw));
  if (isPcdn) {
    return { tier: 2, host, isOfficialMirror: false, isPcdn: true };
  }
  const isOfficialMirror = OFFICIAL_MIRROR_PATTERNS.some((kw) => host.includes(kw));
  if (isOfficialMirror) {
    return { tier: 0, host, isOfficialMirror: true, isPcdn: false };
  }
  return { tier: 1, host, isOfficialMirror: false, isPcdn: false };
}

function stableDedupeAndSortUrls(rawUrls: string[]): string[] {
  const seen = new Set<string>();
  const items: Array<{ url: string; tier: 0 | 1 | 2; order: number }> = [];
  for (const raw of rawUrls) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;
    const upgraded = upgradeToHttps(trimmed);
    if (!upgraded || seen.has(upgraded)) continue;
    seen.add(upgraded);
    const info = classifyCdnHostPriority(upgraded);
    items.push({ url: upgraded, tier: info.tier, order: items.length });
  }
  items.sort((a, b) => (a.tier !== b.tier ? a.tier - b.tier : a.order - b.order));
  return items.map((x) => x.url);
}

/**
 * 提取单个 DASH 轨道（video 或 audio）的 baseUrl + backupUrl，统一升级 HTTPS、去重并按 CDN 优先级排序。
 */
export function sortAndDedupeStreamUrls(
  stream: Pick<DashMediaStream, "baseUrl" | "base_url" | "backupUrl" | "backup_url">
): string[] {
  const rawList: string[] = [];
  const primary = stream.baseUrl || stream.base_url;
  if (primary) rawList.push(primary);
  const backups = stream.backupUrl || stream.backup_url || [];
  for (const b of backups) {
    if (b) rawList.push(b);
  }
  return stableDedupeAndSortUrls(rawList);
}

/**
 * 整理 durl / fallback_durl 单文件兜底流候选池（HTTPS 升级、去重、官方 CDN 优先、PCDN 末尾）。
 */
export function sortAndDedupeDurlUrls(
  durls?: Array<{ url: string; backup_url?: string[]; backupUrl?: string[] }> | null
): string[] {
  if (!durls || durls.length === 0) return [];
  const rawList: string[] = [];
  for (const entry of durls) {
    if (entry.url) rawList.push(entry.url);
    const backups = entry.backup_url || entry.backupUrl || [];
    for (const b of backups) {
      if (b) rawList.push(b);
    }
  }
  return stableDedupeAndSortUrls(rawList);
}

/**
 * 通过 MediaSource.isTypeSupported 检测当前运行环境对 AV1 / HEVC / H.264 的真实支持情况。
 * 若运行环境不存在 MediaSource（如纯 Node 单测环境），保守回退为仅 avc 可用。
 */
export function probeEnvironmentCodecSupport(): Record<VideoCodecKind, boolean> {
  if (
    typeof MediaSource === "undefined" ||
    typeof MediaSource.isTypeSupported !== "function"
  ) {
    return { avc: true, hevc: false, av1: false };
  }
  const probe = (kind: VideoCodecKind): boolean => {
    try {
      return CODEC_PROBES[kind].some((mime) => MediaSource.isTypeSupported(mime));
    } catch {
      return kind === "avc";
    }
  };
  return {
    avc: probe("avc"),
    hevc: probe("hevc"),
    av1: probe("av1"),
  };
}

export function getCodecFallbackChain(pref: VideoCodecKind): VideoCodecKind[] {
  if (pref === "av1") return ["av1", "hevc", "avc"];
  if (pref === "hevc") return ["hevc", "avc", "av1"];
  return ["avc", "hevc", "av1"];
}

export function detectStreamCodecKind(stream: DashMediaStream): VideoCodecKind {
  const c = (stream.codecs || "").toLowerCase();
  const id = stream.codecid;
  if (id === 13 || c.startsWith("av01")) return "av1";
  if (id === 12 || c.startsWith("hev1") || c.startsWith("hvc1")) return "hevc";
  return "avc";
}

function resolveDefaultCodecsString(codecs: string | undefined, codecid?: number): string {
  const trimmed = (codecs || "").trim();
  if (trimmed) return trimmed;
  if (codecid === 13) return "av01.0.04M.08";
  if (codecid === 12) return "hev1.1.6.L93.B0";
  return "avc1.640028";
}

export function isCodecSupported(
  mimeType: string,
  codecs: string,
  codecid?: number
): boolean {
  const resolved = resolveDefaultCodecsString(codecs, codecid);
  if (
    typeof MediaSource === "undefined" ||
    typeof MediaSource.isTypeSupported !== "function"
  ) {
    // 与 probeEnvironmentCodecSupport 保持一致：无 MediaSource 时仅默认支持 avc
    return resolved.toLowerCase().startsWith("avc1");
  }
  try {
    return MediaSource.isTypeSupported(`${mimeType}; codecs="${resolved}"`);
  } catch {
    return false;
  }
}

function getSegmentRanges(stream: DashMediaStream): { initRange: string; indexRange: string } | null {
  const sb = stream.SegmentBase || stream.segmentBase || stream.segment_base;
  if (!sb) return null;
  const initRange = sb.Initialization || sb.initialization;
  const indexRange = sb.indexRange || sb.index_range;
  if (!initRange || !indexRange) return null;
  return { initRange, indexRange };
}

function matchCodecPreference(stream: DashMediaStream, pref: VideoCodecKind): boolean {
  const c = (stream.codecs || "").toLowerCase();
  const id = stream.codecid;
  if (pref === "avc") return id === 7 || c.startsWith("avc1");
  if (pref === "hevc") return id === 12 || c.startsWith("hev1") || c.startsWith("hvc1");
  if (pref === "av1") return id === 13 || c.startsWith("av01");
  return false;
}

/**
 * 检查当前 playurl 中是否存在可播放的 H.264（AVC / codecid: 7）DASH 视频流。
 */
export function hasPlayableAvcStream(playUrl?: PlayUrlData | null): boolean {
  const videos = playUrl?.dash?.video;
  if (!videos || videos.length === 0) return false;
  return videos.some((v) => {
    if (detectStreamCodecKind(v) !== "avc") return false;
    const urls = sortAndDedupeStreamUrls(v);
    const seg = getSegmentRanges(v);
    const mime = v.mimeType || v.mime_type || "video/mp4";
    return urls.length > 0 && seg !== null && isCodecSupported(mime, v.codecs, v.codecid);
  });
}

function pickBestAudioStream(
  audios: DashMediaStream[] | null | undefined,
  audioPref: "auto" | "high" | "normal"
): DashMediaStream | null {
  if (!audios || audios.length === 0) return null;
  const validAudios = audios.filter((a) => {
    const urls = sortAndDedupeStreamUrls(a);
    const seg = getSegmentRanges(a);
    const mime = a.mimeType || a.mime_type || "audio/mp4";
    return (
      urls.length > 0 &&
      seg !== null &&
      isCodecSupported(mime, a.codecs || "mp4a.40.2", a.codecid)
    );
  });

  const sortedByBw = [...validAudios].sort((a, b) => b.bandwidth - a.bandwidth);
  return (
    (audioPref === "normal"
      ? sortedByBw.find((a) => a.bandwidth <= 196_000) || sortedByBw[sortedByBw.length - 1]
      : sortedByBw[0]) ||
    audios.find((a) => sortAndDedupeStreamUrls(a).length > 0 && getSegmentRanges(a) !== null) ||
    null
  );
}

/**
 * 将 B 站真实 DASH 音视频流数据精准拼装为合法 MPEG-DASH MPD 清单（Blob URL）。
 * 支持双轨 PCDN 降权排序、独立候选索引（禁止回绕）、MediaSource 能力检测与全部 HTTPS 代理重写。
 */
export function buildDashMpdBlobUrl(
  playUrl: PlayUrlData,
  proxy: ProxyInfo,
  preferredQuality: number,
  codecPreference: VideoCodecKind = "avc",
  urlCandidateIndex = 0,
  options?: MpdBuildOptions
): MpdBuildResult | null {
  const dash = playUrl.dash;
  if (!dash || !dash.video || dash.video.length === 0) {
    return null;
  }

  const excluded = new Set<VideoCodecKind>(options?.excludeCodecs || []);
  const audioPref = options?.audioQualityPreference || "auto";
  const envCodecSupport = probeEnvironmentCodecSupport();

  // 仅保留带有合法 SegmentBase 字节范围、浏览器 MSE 可解码且未被降级拉黑的流
  const validVideos = dash.video.filter((v) => {
    const urls = sortAndDedupeStreamUrls(v);
    const seg = getSegmentRanges(v);
    const mime = v.mimeType || v.mime_type || "video/mp4";
    const kind = detectStreamCodecKind(v);
    return (
      urls.length > 0 &&
      seg !== null &&
      !excluded.has(kind) &&
      isCodecSupported(mime, v.codecs, v.codecid)
    );
  });

  if (validVideos.length === 0) {
    return null;
  }

  const uniqueQualities = Array.from(new Set(validVideos.map((v) => v.id))).sort((a, b) => b - a);
  const chosenQuality =
    uniqueQualities.find((q) => q === preferredQuality) ??
    uniqueQualities.find((q) => q <= preferredQuality) ??
    uniqueQualities[0];

  const sameQualityStreams = validVideos.filter((v) => v.id === chosenQuality);
  const rawOrder = getCodecFallbackChain(codecPreference).filter((k) => !excluded.has(k));
  // 未通过环境能力探针的编码排在通过探针的编码之后，绝不作为默认首选
  const fallbackOrder = [
    ...rawOrder.filter((k) => envCodecSupport[k]),
    ...rawOrder.filter((k) => !envCodecSupport[k]),
  ];

  let primaryVideo = sameQualityStreams[0];
  for (const pref of fallbackOrder) {
    const hit = sameQualityStreams.find((s) => matchCodecPreference(s, pref));
    if (hit) {
      primaryVideo = hit;
      break;
    }
  }

  const vUrls = sortAndDedupeStreamUrls(primaryVideo);
  const rawVIdx = options?.videoCandidateIndex ?? urlCandidateIndex;
  const clampedVIdx = Math.max(0, Math.min(rawVIdx, vUrls.length - 1));
  const vRawUrl = vUrls[clampedVIdx];
  const vSeg = getSegmentRanges(primaryVideo)!;
  const vMime = primaryVideo.mimeType || primaryVideo.mime_type || "video/mp4";
  const vCodecs = resolveDefaultCodecsString(primaryVideo.codecs, primaryVideo.codecid);
  const vFrameRate = primaryVideo.frameRate || primaryVideo.frame_rate || "30";
  const vProxyUrl = getProxyStreamUrl(vRawUrl, proxy);

  const durationSecs = Math.max(1, dash.duration || 1);
  const minBuffer = Math.max(1.5, dash.minBufferTime || dash.min_buffer_time || 1.5);

  const videoRepXml = `
      <Representation id="v_${primaryVideo.id}_${primaryVideo.codecid || 7}" mimeType="${escapeXml(vMime)}" codecs="${escapeXml(vCodecs)}" bandwidth="${primaryVideo.bandwidth}" width="${primaryVideo.width || 1920}" height="${primaryVideo.height || 1080}" frameRate="${escapeXml(vFrameRate)}">
        <BaseURL>${escapeXml(vProxyUrl)}</BaseURL>
        <SegmentBase indexRange="${escapeXml(vSeg.indexRange)}">
          <Initialization range="${escapeXml(vSeg.initRange)}"/>
        </SegmentBase>
      </Representation>`;

  let audioAdaptationXml = "";
  let aProxyUrl = "";
  let aRawUrl = "";
  let clampedAIdx = 0;
  let audioCandidateCount = 0;
  const bestAudio = pickBestAudioStream(dash.audio, audioPref);
  if (bestAudio) {
    const aUrls = sortAndDedupeStreamUrls(bestAudio);
    audioCandidateCount = aUrls.length;
    const rawAIdx = options?.audioCandidateIndex ?? urlCandidateIndex;
    clampedAIdx = Math.max(0, Math.min(rawAIdx, aUrls.length - 1));
    aRawUrl = aUrls[clampedAIdx];
    const aSeg = getSegmentRanges(bestAudio)!;
    const aMime = bestAudio.mimeType || bestAudio.mime_type || "audio/mp4";
    const aCodecs = bestAudio.codecs || "mp4a.40.2";
    aProxyUrl = getProxyStreamUrl(aRawUrl, proxy);
    audioAdaptationXml = `
    <AdaptationSet id="2" contentType="audio" segmentAlignment="true">
      <Representation id="a_${bestAudio.id}" mimeType="${escapeXml(aMime)}" codecs="${escapeXml(aCodecs)}" bandwidth="${bestAudio.bandwidth}">
        <BaseURL>${escapeXml(aProxyUrl)}</BaseURL>
        <SegmentBase indexRange="${escapeXml(aSeg.indexRange)}">
          <Initialization range="${escapeXml(aSeg.initRange)}"/>
        </SegmentBase>
      </Representation>
    </AdaptationSet>`;
  }

  const mpdXml = `<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011" type="static" mediaPresentationDuration="PT${durationSecs}S" minBufferTime="PT${minBuffer}S">
  <Period id="0" start="PT0S">
    <AdaptationSet id="1" contentType="video" segmentAlignment="true" subsegmentAlignment="true">
      ${videoRepXml}
    </AdaptationSet>
    ${audioAdaptationXml}
  </Period>
</MPD>`;

  const blob = new Blob([mpdXml], { type: "application/dash+xml" });
  const mpdUrl = URL.createObjectURL(blob);

  return {
    mpdUrl,
    activeQuality: chosenQuality,
    codec: vCodecs,
    codecKind: detectStreamCodecKind(primaryVideo),
    codecid: primaryVideo.codecid || 7,
    width: primaryVideo.width || 1920,
    height: primaryVideo.height || 1080,
    bandwidth: primaryVideo.bandwidth,
    videoStreamUrl: vProxyUrl,
    audioStreamUrl: aProxyUrl,
    videoRawUrl: vRawUrl,
    audioRawUrl: aRawUrl,
    videoHost: extractSafeHost(vRawUrl),
    audioHost: extractSafeHost(aRawUrl),
    videoCandidateIndex: clampedVIdx,
    videoCandidateCount: vUrls.length,
    audioCandidateIndex: clampedAIdx,
    audioCandidateCount,
    hasAudioTrack: Boolean(bestAudio),
    cleanup: () => URL.revokeObjectURL(mpdUrl),
  };
}
