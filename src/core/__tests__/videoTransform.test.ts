import { describe, expect, it } from "vitest";
import {
  DEFAULT_VIDEO_TRANSFORM,
  computeVideoRenderStyle,
  isDefaultVideoTransform,
  resetVideoTransformOnSwitch,
  rotateStep,
} from "../../utils/videoTransform";

describe("videoTransform 画面比例、旋转与翻转几何计算", () => {
  it("rotateStep 支持顺逆时针 90° 循环", () => {
    expect(rotateStep(0, 90)).toBe(90);
    expect(rotateStep(90, 90)).toBe(180);
    expect(rotateStep(180, 90)).toBe(270);
    expect(rotateStep(270, 90)).toBe(0);

    expect(rotateStep(0, -90)).toBe(270);
    expect(rotateStep(270, -90)).toBe(180);
    expect(rotateStep(180, -90)).toBe(90);
    expect(rotateStep(90, -90)).toBe(0);
  });

  it("contain / cover / 16:9 / 4:3 返回准确尺寸与 objectFit（16:9 原片切 4:3 明确生效）", () => {
    const contain = computeVideoRenderStyle({
      containerWidth: 1600,
      containerHeight: 900,
      videoWidth: 1920,
      videoHeight: 1080,
      aspectMode: "contain",
      rotationDeg: 0,
      flipH: false,
      flipV: false,
    });
    expect(contain.objectFit).toBe("contain");
    expect(contain.width).toBe("1600px");
    expect(contain.height).toBe("900px");
    expect(contain.transform).toBeUndefined();

    const cover = computeVideoRenderStyle({
      containerWidth: 1600,
      containerHeight: 900,
      videoWidth: 1920,
      videoHeight: 1080,
      aspectMode: "cover",
      rotationDeg: 0,
      flipH: false,
      flipV: false,
    });
    expect(cover.objectFit).toBe("cover");
    expect(cover.width).toBe("100%");
    expect(cover.height).toBe("100%");
    expect(cover.transform).toBeUndefined();

    // 16:9 视频切 4:3 必须在 1600x900 容器中约束为 1200x900 并 fill 拉伸
    const fourThree = computeVideoRenderStyle({
      containerWidth: 1600,
      containerHeight: 900,
      videoWidth: 1920,
      videoHeight: 1080,
      aspectMode: "4:3",
      rotationDeg: 0,
      flipH: false,
      flipV: false,
    });
    expect(fourThree.objectFit).toBe("fill");
    expect(fourThree.width).toBe("1200px");
    expect(fourThree.height).toBe("900px");

    // 4:3 容器内切 16:9 约束为 1200x675
    const sixteenNine = computeVideoRenderStyle({
      containerWidth: 1200,
      containerHeight: 900,
      videoWidth: 640,
      videoHeight: 480,
      aspectMode: "16:9",
      rotationDeg: 0,
      flipH: false,
      flipV: false,
    });
    expect(sixteenNine.objectFit).toBe("fill");
    expect(sixteenNine.width).toBe("1200px");
    expect(sixteenNine.height).toBe("675px");
  });

  it("90° / 270° 旋转正确计算 rotateScale（横屏防裁切，竖屏防缩水）", () => {
    // 16:9 横屏视频在 16:9 容器中旋转 90°，需按 9/16 = 0.5625 缩小防止上下裁切
    const landscapeRot90 = computeVideoRenderStyle({
      containerWidth: 1600,
      containerHeight: 900,
      videoWidth: 1920,
      videoHeight: 1080,
      aspectMode: "contain",
      rotationDeg: 90,
      flipH: false,
      flipV: false,
    });
    expect(landscapeRot90.rotateScale).toBeCloseTo(0.5625, 4);
    expect(landscapeRot90.transform).toBe("rotate(90deg) scale(0.5625)");

    // 9:16 横放竖屏视频在 16:9 容器中旋转 270°，需按 16/9 ≈ 1.7778 放大贴满容器
    const portraitRot270 = computeVideoRenderStyle({
      containerWidth: 1600,
      containerHeight: 900,
      videoWidth: 1080,
      videoHeight: 1920,
      aspectMode: "contain",
      rotationDeg: 270,
      flipH: false,
      flipV: false,
    });
    expect(portraitRot270.rotateScale).toBeCloseTo(16 / 9, 4);
    expect(portraitRot270.transform).toBe("rotate(270deg) scale(1.7778)");

    // cover 模式 90° 旋转交换盒宽高，rotateScale 保持 1
    const coverRot90 = computeVideoRenderStyle({
      containerWidth: 1600,
      containerHeight: 900,
      videoWidth: 1920,
      videoHeight: 1080,
      aspectMode: "cover",
      rotationDeg: 90,
      flipH: false,
      flipV: false,
    });
    expect(coverRot90.width).toBe("900px");
    expect(coverRot90.height).toBe("1600px");
    expect(coverRot90.rotateScale).toBe(1);
    expect(coverRot90.transform).toBe("rotate(90deg)");
  });

  it("合并 transform 字符串顺序严格为 rotate -> scale -> scaleX -> scaleY", () => {
    const res = computeVideoRenderStyle({
      containerWidth: 1600,
      containerHeight: 900,
      videoWidth: 1920,
      videoHeight: 1080,
      aspectMode: "contain",
      rotationDeg: 90,
      flipH: true,
      flipV: true,
    });
    expect(res.transform).toBe("rotate(90deg) scale(0.5625) scaleX(-1) scaleY(-1)");
  });

  it("isDefaultVideoTransform 与 resetVideoTransformOnSwitch 正确复位旋转与翻转", () => {
    expect(isDefaultVideoTransform(DEFAULT_VIDEO_TRANSFORM)).toBe(true);
    const modified = {
      aspectMode: "4:3" as const,
      rotationDeg: 90 as const,
      flipH: true,
      flipV: true,
    };
    expect(isDefaultVideoTransform(modified)).toBe(false);
    const reset = resetVideoTransformOnSwitch(modified);
    expect(reset).toEqual({
      aspectMode: "4:3",
      rotationDeg: 0,
      flipH: false,
      flipV: false,
    });
  });
});
