import { describe, expect, it } from "vitest";
import { formatErrorMessage, humanizeBiliError } from "./biliError";

describe("biliError", () => {
  it("maps common Bilibili risk and auth error codes to friendly advice", () => {
    expect(humanizeBiliError("请求失败 (-352): 风控校验").title).toContain("风控");
    expect(humanizeBiliError("HTTP 412 Precondition Failed").advice).toContain("冷却");
    expect(humanizeBiliError("接口返回 (-412): 请求被拦截").code).toBe(-412);
    expect(humanizeBiliError("请求失败 (429): 限流中").title).toContain("限流");
    expect(humanizeBiliError("获取失败 (-101): 账号未登录").advice).toContain("扫码登录");
    expect(humanizeBiliError("清晰度受限，需要大会员").advice).toContain("可用画质");
    expect(humanizeBiliError("账号异常,操作失败 (code: -403)").title).toContain("风控");
    expect(humanizeBiliError("账号异常,操作失败 (code: -403)").advice).not.toContain("可用画质");
    expect(humanizeBiliError("非法访问 (code: -401)").title).toContain("-401");
    expect(humanizeBiliError("非法访问 (code: -401)").advice).toContain("人机验证");
    expect(humanizeBiliError("请求失败 (-404): 啥都木有").title).toContain("不存在");
    expect(humanizeBiliError("请求失败 (-400): 请求错误").title).toContain("参数");
    expect(humanizeBiliError("操作失败 (-111): csrf 校验失败").code).toBe(-111);
  });

  it("maps media decoder and network errors cleanly", () => {
    expect(humanizeBiliError("原生解码器错误 (MEDIA_ERR=3)").advice).toContain("AVC");
    expect(humanizeBiliError("MEDIA_ERR_SRC_NOT_SUPPORTED").title).toContain("解码器");
    expect(humanizeBiliError("request timed out").title).toContain("网络");
  });

  it("maps Whisper 404 unsupported endpoint without confusing it with video -404", () => {
    const tagged = humanizeBiliError(
      "WHISPER_UNSUPPORTED_ENDPOINT: 当前 AI 接口不支持 OpenAI 兼容语音转写端点 (/audio/transcriptions, HTTP 404)。"
    );
    expect(tagged.code).toBe(404);
    expect(tagged.title).toContain("语音转写");
    expect(tagged.title).not.toContain("下架");
    expect(tagged.advice).toContain("单独填写");

    const raw404 = humanizeBiliError(
      "请求 POST https://api.deepseek.com/v1/audio/transcriptions 返回 404: 路径不存在"
    );
    expect(raw404.code).toBe(404);
    expect(raw404.code).not.toBe(-404);
    expect(raw404.title).toContain("语音转写");
    expect(raw404.title).not.toContain("下架");
    expect(raw404.advice).toContain("单独填写");
  });

  it("falls back gracefully for unknown errors", () => {
    const res = formatErrorMessage("操作失败", "某个未知原因");
    expect(res).toBe("操作失败：某个未知原因");
  });
});
