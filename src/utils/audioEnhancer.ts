export type AudioPresetId = "off" | "night" | "vocal" | "music" | "cinema";

export const AUDIO_GAIN_PRESETS = [1, 1.5, 2, 3] as const;
export const MIN_AUDIO_GAIN = 1.0;
export const MAX_AUDIO_GAIN = 3.0;

export interface AudioEnhancerState {
  gain: number;
  preset: AudioPresetId;
  mono?: boolean;
}

export interface AudioNodeParams {
  gainValue: number;
  highpassFreq: number;
  highpassQ: number;
  lowshelfFreq: number;
  lowshelfGainDb: number;
  vocalFreq: number;
  vocalQ: number;
  vocalGainDb: number;
  highshelfFreq: number;
  highshelfGainDb: number;
  mono: boolean;
  compressor: {
    threshold: number;
    knee: number;
    ratio: number;
    attack: number;
    release: number;
  };
}

export interface AudioEnhancerApplyResult {
  active: boolean;
  supported: boolean;
  degraded: boolean;
}

interface AudioEnhancerGraph {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
  monoNode: GainNode;
  highpass: BiquadFilterNode;
  lowshelf: BiquadFilterNode;
  vocalPeak: BiquadFilterNode;
  highshelf: BiquadFilterNode;
  compressor: DynamicsCompressorNode;
  gainNode: GainNode;
}

// 同一个 <video> 元素一生只能调用一次 createMediaElementSource，必须用 WeakMap 缓存复用
const mediaSourceCache = new WeakMap<HTMLVideoElement, MediaElementAudioSourceNode>();
const audioGraphCache = new WeakMap<HTMLVideoElement, AudioEnhancerGraph>();

export function clampAudioGain(raw: unknown): number {
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num)) return MIN_AUDIO_GAIN;
  const clamped = Math.max(MIN_AUDIO_GAIN, Math.min(MAX_AUDIO_GAIN, num));
  return Math.round(clamped * 100) / 100;
}

export function normalizeAudioPreset(raw: unknown): AudioPresetId {
  if (raw === "night" || raw === "vocal" || raw === "music" || raw === "cinema") return raw;
  return "off";
}

export function needsAudioEnhancerGraph(
  gain: number,
  preset: AudioPresetId,
  mono = false
): boolean {
  return (
    clampAudioGain(gain) > MIN_AUDIO_GAIN + 0.001 ||
    normalizeAudioPreset(preset) !== "off" ||
    Boolean(mono)
  );
}

export function computeAudioNodeParams(
  gain: number,
  preset: AudioPresetId,
  mono = false
): AudioNodeParams {
  const gainValue = clampAudioGain(gain);
  const safePreset = normalizeAudioPreset(preset);
  const safeMono = Boolean(mono);

  if (safePreset === "vocal") {
    return {
      gainValue,
      highpassFreq: 120,
      highpassQ: 0.707,
      lowshelfFreq: 110,
      lowshelfGainDb: 0,
      vocalFreq: 2500,
      vocalQ: 1.2,
      vocalGainDb: 5.5,
      highshelfFreq: 9500,
      highshelfGainDb: 0,
      mono: safeMono,
      compressor: {
        threshold: -18,
        knee: 12,
        ratio: 4,
        attack: 0.005,
        release: 0.2,
      },
    };
  }

  if (safePreset === "night") {
    return {
      gainValue,
      highpassFreq: 20,
      highpassQ: 0.707,
      lowshelfFreq: 110,
      lowshelfGainDb: 0,
      vocalFreq: 2500,
      vocalQ: 1.0,
      vocalGainDb: 1.5,
      highshelfFreq: 9500,
      highshelfGainDb: 0,
      mono: safeMono,
      compressor: {
        threshold: -28,
        knee: 18,
        ratio: 10,
        attack: 0.003,
        release: 0.22,
      },
    };
  }

  if (safePreset === "music") {
    return {
      gainValue,
      highpassFreq: 25,
      highpassQ: 0.707,
      lowshelfFreq: 110,
      lowshelfGainDb: 3.5,
      vocalFreq: 2500,
      vocalQ: 1.0,
      vocalGainDb: 0.5,
      highshelfFreq: 9500,
      highshelfGainDb: 3.0,
      mono: safeMono,
      compressor: {
        threshold: -14,
        knee: 14,
        ratio: 2.5,
        attack: 0.008,
        release: 0.2,
      },
    };
  }

  if (safePreset === "cinema") {
    return {
      gainValue,
      highpassFreq: 20,
      highpassQ: 0.707,
      lowshelfFreq: 85,
      lowshelfGainDb: 6.5,
      vocalFreq: 2500,
      vocalQ: 1.0,
      vocalGainDb: 1.0,
      highshelfFreq: 8000,
      highshelfGainDb: 1.5,
      mono: safeMono,
      compressor: {
        threshold: -20,
        knee: 14,
        ratio: 4.5,
        attack: 0.005,
        release: 0.25,
      },
    };
  }

  if (gainValue > MIN_AUDIO_GAIN + 0.001) {
    // 纯增益模式下启用柔和防削波限幅，避免 200%/300% 直接破音炸耳
    return {
      gainValue,
      highpassFreq: 20,
      highpassQ: 0.707,
      lowshelfFreq: 110,
      lowshelfGainDb: 0,
      vocalFreq: 2500,
      vocalQ: 1.0,
      vocalGainDb: 0,
      highshelfFreq: 9500,
      highshelfGainDb: 0,
      mono: safeMono,
      compressor: {
        threshold: -6,
        knee: 6,
        ratio: 8,
        attack: 0.003,
        release: 0.15,
      },
    };
  }

  return {
    gainValue: 1.0,
    highpassFreq: 20,
    highpassQ: 0.707,
    lowshelfFreq: 110,
    lowshelfGainDb: 0,
    vocalFreq: 2500,
    vocalQ: 1.0,
    vocalGainDb: 0,
    highshelfFreq: 9500,
    highshelfGainDb: 0,
    mono: safeMono,
    compressor: {
      threshold: 0,
      knee: 0,
      ratio: 1,
      attack: 0.003,
      release: 0.1,
    },
  };
}

function getAudioContextConstructor(): (new () => AudioContext) | null {
  try {
    if (typeof globalThis === "undefined") return null;
    const w = globalThis as unknown as {
      AudioContext?: new () => AudioContext;
      webkitAudioContext?: new () => AudioContext;
    };
    return w.AudioContext || w.webkitAudioContext || null;
  } catch {
    return null;
  }
}

export function isWebAudioSupported(): boolean {
  return getAudioContextConstructor() !== null;
}

export function hasAudioEnhancerGraph(videoEl: HTMLVideoElement | null): boolean {
  if (!videoEl) return false;
  return audioGraphCache.has(videoEl);
}

function setAudioParam(param: AudioParam | undefined, value: number, currentTime: number): void {
  if (!param) return;
  try {
    if (typeof param.setValueAtTime === "function") {
      param.setValueAtTime(value, currentTime);
    } else {
      param.value = value;
    }
  } catch {
    try {
      param.value = value;
    } catch {
      // 忽略异常节点参数写入
    }
  }
}

function applyMonoNodeConfig(monoNode: GainNode, enabled: boolean): void {
  try {
    if (enabled) {
      monoNode.channelCount = 1;
      monoNode.channelCountMode = "explicit";
      monoNode.channelInterpretation = "speakers";
    } else {
      monoNode.channelCount = 2;
      monoNode.channelCountMode = "max";
      monoNode.channelInterpretation = "speakers";
    }
  } catch {
    // 部分旧环境限制动态调整声道数，安全降级
  }
}

function ensureGraph(videoEl: HTMLVideoElement): AudioEnhancerGraph | null {
  const cached = audioGraphCache.get(videoEl);
  if (cached) return cached;

  const Ctx = getAudioContextConstructor();
  if (!Ctx) return null;

  try {
    const ctx = new Ctx();
    let source = mediaSourceCache.get(videoEl);
    if (!source) {
      source = ctx.createMediaElementSource(videoEl);
      mediaSourceCache.set(videoEl, source);
    }

    const monoNode = ctx.createGain();
    const highpass = ctx.createBiquadFilter();
    highpass.type = "highpass";

    const lowshelf = ctx.createBiquadFilter();
    lowshelf.type = "lowshelf";

    const vocalPeak = ctx.createBiquadFilter();
    vocalPeak.type = "peaking";

    const highshelf = ctx.createBiquadFilter();
    highshelf.type = "highshelf";

    const compressor = ctx.createDynamicsCompressor();
    const gainNode = ctx.createGain();

    // 音频节点链路：source -> monoNode -> highpass -> lowshelf -> vocalPeak -> highshelf -> compressor -> gainNode -> destination
    source.connect(monoNode);
    monoNode.connect(highpass);
    highpass.connect(lowshelf);
    lowshelf.connect(vocalPeak);
    vocalPeak.connect(highshelf);
    highshelf.connect(compressor);
    compressor.connect(gainNode);
    gainNode.connect(ctx.destination);

    const graph: AudioEnhancerGraph = {
      ctx,
      source,
      monoNode,
      highpass,
      lowshelf,
      vocalPeak,
      highshelf,
      compressor,
      gainNode,
    };
    audioGraphCache.set(videoEl, graph);
    return graph;
  } catch {
    return null;
  }
}

export function resumeAudioEnhancer(videoEl: HTMLVideoElement | null): void {
  if (!videoEl) return;
  const graph = audioGraphCache.get(videoEl);
  if (!graph) return;
  try {
    if (graph.ctx.state === "suspended" && typeof graph.ctx.resume === "function") {
      void graph.ctx.resume().catch(() => {});
    }
  } catch {
    // 忽略浏览器自动播放策略限制引发的异常
  }
}

export function applyAudioEnhancement(
  videoEl: HTMLVideoElement | null,
  state: AudioEnhancerState
): AudioEnhancerApplyResult {
  const supported = isWebAudioSupported();
  if (!videoEl) {
    return { active: false, supported, degraded: false };
  }

  const wantsActive = needsAudioEnhancerGraph(state.gain, state.preset, state.mono);
  const existing = audioGraphCache.get(videoEl);

  // 默认 100% + 关闭 + 立体声 且未曾初始化时保持零开销原生直通
  if (!existing && !wantsActive) {
    return { active: false, supported, degraded: false };
  }

  const graph = existing || ensureGraph(videoEl);
  if (!graph) {
    return { active: false, supported: false, degraded: wantsActive };
  }

  const params = computeAudioNodeParams(state.gain, state.preset, state.mono);
  const now = Number.isFinite(graph.ctx.currentTime) ? graph.ctx.currentTime : 0;

  applyMonoNodeConfig(graph.monoNode, params.mono);
  setAudioParam(graph.highpass.frequency, params.highpassFreq, now);
  setAudioParam(graph.highpass.Q, params.highpassQ, now);
  setAudioParam(graph.lowshelf.frequency, params.lowshelfFreq, now);
  setAudioParam(graph.lowshelf.gain, params.lowshelfGainDb, now);
  setAudioParam(graph.vocalPeak.frequency, params.vocalFreq, now);
  setAudioParam(graph.vocalPeak.Q, params.vocalQ, now);
  setAudioParam(graph.vocalPeak.gain, params.vocalGainDb, now);
  setAudioParam(graph.highshelf.frequency, params.highshelfFreq, now);
  setAudioParam(graph.highshelf.gain, params.highshelfGainDb, now);
  setAudioParam(graph.compressor.threshold, params.compressor.threshold, now);
  setAudioParam(graph.compressor.knee, params.compressor.knee, now);
  setAudioParam(graph.compressor.ratio, params.compressor.ratio, now);
  setAudioParam(graph.compressor.attack, params.compressor.attack, now);
  setAudioParam(graph.compressor.release, params.compressor.release, now);
  setAudioParam(graph.gainNode.gain, params.gainValue, now);

  resumeAudioEnhancer(videoEl);
  return { active: wantsActive, supported: true, degraded: false };
}
