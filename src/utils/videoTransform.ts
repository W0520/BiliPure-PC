export type VideoAspectMode = "contain" | "cover" | "16:9" | "4:3";
export type VideoRotationDeg = 0 | 90 | 180 | 270;

export interface VideoTransformState {
  aspectMode: VideoAspectMode;
  rotationDeg: VideoRotationDeg;
  flipH: boolean;
  flipV: boolean;
}

export const DEFAULT_VIDEO_TRANSFORM: VideoTransformState = {
  aspectMode: "contain",
  rotationDeg: 0,
  flipH: false,
  flipV: false,
};

export const VIDEO_ASPECT_MODES: ReadonlyArray<{
  id: VideoAspectMode;
  label: string;
}> = [
  { id: "contain", label: "自适应" },
  { id: "cover", label: "铺满裁切" },
  { id: "16:9", label: "16:9" },
  { id: "4:3", label: "4:3" },
];

export function rotateStep(deg: VideoRotationDeg, delta: -90 | 90): VideoRotationDeg {
  const next = (((deg + delta) % 360) + 360) % 360;
  if (next === 90 || next === 180 || next === 270) return next;
  return 0;
}

export function isDefaultVideoTransform(state: VideoTransformState): boolean {
  return (
    state.aspectMode === "contain" &&
    state.rotationDeg === 0 &&
    !state.flipH &&
    !state.flipV
  );
}

/**
 * 切换新视频或分 P 时自动复位旋转角度与镜像/翻转，保留当前会话的画面比例偏好。
 */
export function resetVideoTransformOnSwitch(prev: VideoTransformState): VideoTransformState {
  return {
    aspectMode: prev.aspectMode,
    rotationDeg: 0,
    flipH: false,
    flipV: false,
  };
}

export interface VideoRenderStyleInput extends VideoTransformState {
  containerWidth: number;
  containerHeight: number;
  videoWidth: number;
  videoHeight: number;
}

export interface VideoRenderStyleResult {
  width: string;
  height: string;
  objectFit: "contain" | "cover" | "fill";
  rotateScale: number;
  transform?: string;
}

/**
 * 统一计算 <video> / <canvas> 的显示宽高、object-fit 以及单一内联 transform。
 * - 修复 CSS 规范下 width/height 均为 100% 时 aspect-ratio 被忽略的问题；
 * - 在 90° / 270° 旋转时基于容器与源视频实际宽高比计算 rotateScale，既防裁切又防缩水；
 * - transform 顺序固定：rotate -> scale -> scaleX -> scaleY。
 */
export function computeVideoRenderStyle(input: VideoRenderStyleInput): VideoRenderStyleResult {
  const cw = input.containerWidth > 0 ? input.containerWidth : 16;
  const ch = input.containerHeight > 0 ? input.containerHeight : 9;
  const vw = input.videoWidth > 0 ? input.videoWidth : 16;
  const vh = input.videoHeight > 0 ? input.videoHeight : 9;
  const isQuarterTurn = input.rotationDeg === 90 || input.rotationDeg === 270;

  let width: string;
  let height: string;
  let objectFit: "contain" | "cover" | "fill";
  let rotateScale = 1;

  if (input.aspectMode === "cover") {
    objectFit = "cover";
    if (isQuarterTurn) {
      width = `${ch}px`;
      height = `${cw}px`;
      rotateScale = 1;
    } else {
      width = "100%";
      height = "100%";
      rotateScale = 1;
    }
  } else if (input.aspectMode === "16:9" || input.aspectMode === "4:3") {
    const targetRatio = input.aspectMode === "16:9" ? 16 / 9 : 4 / 3;
    let boxW: number;
    let boxH: number;
    if (cw / ch > targetRatio) {
      boxH = ch;
      boxW = ch * targetRatio;
    } else {
      boxW = cw;
      boxH = cw / targetRatio;
    }
    objectFit = "fill";
    width = `${boxW}px`;
    height = `${boxH}px`;
    rotateScale = isQuarterTurn ? Math.min(cw / boxH, ch / boxW) : 1;
  } else {
    const srcRatio = vw / vh;
    let boxW: number;
    let boxH: number;
    if (cw / ch > srcRatio) {
      boxH = ch;
      boxW = ch * srcRatio;
    } else {
      boxW = cw;
      boxH = cw / srcRatio;
    }
    objectFit = "contain";
    width = `${boxW}px`;
    height = `${boxH}px`;
    rotateScale = isQuarterTurn ? Math.min(cw / boxH, ch / boxW) : 1;
  }

  const transforms: string[] = [];
  if (input.rotationDeg !== 0) {
    transforms.push(`rotate(${input.rotationDeg}deg)`);
  }
  if (Math.abs(rotateScale - 1) > 0.0005) {
    transforms.push(`scale(${Number(rotateScale.toFixed(4))})`);
  }
  if (input.flipH) {
    transforms.push("scaleX(-1)");
  }
  if (input.flipV) {
    transforms.push("scaleY(-1)");
  }

  return {
    width,
    height,
    objectFit,
    rotateScale,
    transform: transforms.length > 0 ? transforms.join(" ") : undefined,
  };
}
