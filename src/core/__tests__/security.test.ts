import { describe, expect, it } from "vitest";
import type { ContentFilterConfig, VideoCardItem } from "../../types/bilibili";
import { getImageUrl, redactUrlToken } from "../../utils/format";
import {
  MAX_REGEX_PATTERN_LENGTH,
  compileSafeFilterMatchers,
  filterVideoCards,
  validateRulePattern,
} from "../contentFilter";

describe("getImageUrl 协议白名单与 token 脱敏", () => {
  it("放行 https / http / data:image/ / blob: 与 // 规范化", () => {
    expect(getImageUrl("https://example.com/a.png")).toBe("https://example.com/a.png");
    expect(getImageUrl("http://example.com/a.png")).toBe("https://example.com/a.png");
    expect(getImageUrl("http://127.0.0.1:9527/img?id=1")).toBe("http://127.0.0.1:9527/img?id=1");
    expect(getImageUrl("//i0.hdslb.com/bfs/face/demo.jpg")).toBe(
      "https://i0.hdslb.com/bfs/face/demo.jpg"
    );
    expect(getImageUrl("data:image/png;base64,iVBORw0KGgo=")).toBe(
      "data:image/png;base64,iVBORw0KGgo="
    );
    expect(getImageUrl("data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C/svg%3E")).toBe(
      "data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C/svg%3E"
    );
    expect(getImageUrl("blob:https://localhost/1234-5678")).toBe(
      "blob:https://localhost/1234-5678"
    );
  });

  it("拦截 javascript: / data:text/html / vbscript: / file: 等非安全协议", () => {
    expect(getImageUrl("")).toBe("");
    expect(getImageUrl("   ")).toBe("");
    expect(getImageUrl("javascript:alert(1)")).toBe("");
    expect(getImageUrl("  JaVaScRiPt:alert(1)")).toBe("");
    expect(getImageUrl("java\tscript:alert(1)")).toBe("");
    expect(getImageUrl("data:text/html,<script>alert(1)</script>")).toBe("");
    expect(getImageUrl("vbscript:msgbox(1)")).toBe("");
    expect(getImageUrl("file:///C:/Windows/win.ini")).toBe("");
    expect(getImageUrl("ftp://example.com/a.png")).toBe("");
  });

  it("redactUrlToken 对代理 URL 中的 token 参数进行脱敏", () => {
    expect(
      redactUrlToken("http://127.0.0.1:18080/stream?token=secret123&url=https%3A%2F%2Fa.com")
    ).toBe("http://127.0.0.1:18080/stream?token=***&url=https%3A%2F%2Fa.com");
    expect(redactUrlToken("http://127.0.0.1:18080/local?id=1&TOKEN=abc")).toBe(
      "http://127.0.0.1:18080/local?id=1&TOKEN=***"
    );
    expect(redactUrlToken("mock://127.0.0.1/stream")).toBe("mock://127.0.0.1/stream");
  });
});

describe("contentFilter 正则安全加固 (P2-3)", () => {
  it("拒绝超过长度上限的自定义正则表达式", () => {
    const tooLong = `/${"a".repeat(MAX_REGEX_PATTERN_LENGTH + 1)}/i`;
    const exactMax = `/${"a".repeat(MAX_REGEX_PATTERN_LENGTH)}/i`;

    expect(validateRulePattern(tooLong).valid).toBe(false);
    expect(validateRulePattern(exactMax).valid).toBe(true);
    expect(compileSafeFilterMatchers([tooLong])).toHaveLength(0);
  });

  it("拒绝常见 ReDoS 嵌套量词正则，并放行安全正则", () => {
    const redosPatterns = [
      "/(a+)+/",
      "/([^x]*)*$/",
      "/(\\w+\\s?)+/",
      "/((?:a+)\\s*)+/",
      "/(a{1,5})+/",
    ];
    for (const pat of redosPatterns) {
      const res = validateRulePattern(pat);
      expect(res.valid, `期望拒绝高风险正则: ${pat}`).toBe(false);
      expect(compileSafeFilterMatchers([pat])).toHaveLength(0);
    }

    const safePatterns = ["/(震惊|必看)/i", "/[a-z]+\\d+/", "/第(\\d+)集/"];
    for (const pat of safePatterns) {
      expect(validateRulePattern(pat).valid, `期望放行安全正则: ${pat}`).toBe(true);
    }

    const sample: VideoCardItem[] = [
      {
        bvid: "BV1safe0001",
        title: "aaaaaaaaaaaaaaaaaaaaaaaaaaaa!",
        pic: "",
        duration: 120,
        owner: { mid: 1, name: "测试UP" },
        stat: { view: 100, danmaku: 1 },
      },
    ];
    const cfg: ContentFilterConfig = {
      enabled: true,
      titleRules: ["/(a+)+$/"],
      minDurationSec: 0,
      maxDurationSec: 0,
      showFilteredNotice: true,
    };
    const filtered = filterVideoCards(sample, cfg, [], []);
    expect(filtered.items).toHaveLength(1);
    expect(filtered.filteredCount).toBe(0);
  });
});
