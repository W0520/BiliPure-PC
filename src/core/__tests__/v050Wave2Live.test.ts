import { describe, expect, it } from "vitest";
import {
  apiGetLiveDanmuHistory,
  apiGetLiveFollowing,
  apiGetLivePlayUrl,
  apiGetLiveRoomInfo,
} from "../../services/api";
import type { LiveDanmakuEvent } from "../../types/bilibili";
import { buildCommandPaletteGroups } from "../../utils/commandPalette";
import {
  extractBiliLinkFromClipboard,
  getProxyLiveHlsUrl,
  parseBiliVideoInput,
} from "../../utils/format";
import {
  MAX_LIVE_CHAT_MESSAGES,
  appendLiveChatMessage,
  filterLiveChatMessages,
  parseLiveLobbyInput,
} from "../../utils/liveRoom";
import { ALL_TOP_NAV_CHANNELS, normalizeUiPreferences } from "../../utils/uiPreferences";

function makeDm(id: string, content: string, uname = "观众"): LiveDanmakuEvent {
  return {
    id,
    roomId: 223344,
    kind: "danmaku",
    content,
    uname,
    uid: 100,
    color: 0xffffff,
    colorHex: "#FFFFFF",
    mode: 1,
    timestamp: 1700000000,
  };
}

describe("v0.5.0 第 2 波：纯净直播间", () => {
  it("准确识别 live.bilibili.com 与 live:id，绝不误判普通纯数字", () => {
    expect(parseBiliVideoInput("https://live.bilibili.com/223344")).toEqual({
      liveRoomId: 223344,
    });
    expect(parseBiliVideoInput("https://live.bilibili.com/blanc/556677?liteVersion=true")).toEqual({
      liveRoomId: 556677,
    });
    expect(parseBiliVideoInput("https://live.bilibili.com/h5/889900")).toEqual({
      liveRoomId: 889900,
    });
    expect(parseBiliVideoInput("live:123456")).toEqual({ liveRoomId: 123456 });
    expect(parseBiliVideoInput("live/777888")).toEqual({ liveRoomId: 777888 });
    expect(parseBiliVideoInput("123456")).toBeNull();

    const clipUrl = extractBiliLinkFromClipboard("来看看 https://live.bilibili.com/223344 啦");
    expect(clipUrl?.kind).toBe("direct");
    expect(clipUrl?.normalizedKey).toBe("live:223344");
    expect(clipUrl?.parsed).toEqual({ liveRoomId: 223344 });

    const clipPrefix = extractBiliLinkFromClipboard("live:654321");
    expect(clipPrefix?.normalizedKey).toBe("live:654321");
    expect(extractBiliLinkFromClipboard("123456")).toBeNull();

    // 大厅直达框额外允许纯数字房间号
    expect(parseLiveLobbyInput("223344")).toBe(223344);
    expect(parseLiveLobbyInput("https://live.bilibili.com/blanc/9988")).toBe(9988);
    expect(parseLiveLobbyInput("hello")).toBeNull();
  });

  it("生成本地 /live-hls 代理 URL", () => {
    const url = getProxyLiveHlsUrl("https://d1.bilivideo.com/live-bvc/test.m3u8?a=1", {
      port: 18888,
      token: "tok",
      baseUrl: "http://127.0.0.1:18888",
    });
    expect(url).toContain("http://127.0.0.1:18888/live-hls?token=tok&url=");
    expect(url).toContain(encodeURIComponent("https://d1.bilivideo.com/live-bvc/test.m3u8?a=1"));
  });

  it("直播弹幕队列支持去重、上限 300 截断与屏蔽词/关键词过滤", () => {
    let list: LiveDanmakuEvent[] = [];
    for (let i = 0; i < MAX_LIVE_CHAT_MESSAGES + 25; i++) {
      list = appendLiveChatMessage(list, makeDm(`dm-${i}`, `消息 ${i}`, `用户${i}`));
    }
    expect(list.length).toBe(MAX_LIVE_CHAT_MESSAGES);
    expect(list[0].id).toBe("dm-25");
    expect(list[list.length - 1].id).toBe(`dm-${MAX_LIVE_CHAT_MESSAGES + 24}`);

    // 重复 id 不重复追加
    const dup = appendLiveChatMessage(list, makeDm(list[list.length - 1].id, "重复"));
    expect(dup.length).toBe(MAX_LIVE_CHAT_MESSAGES);

    // 屏蔽词（含安全正则）与关键词筛选
    const filtered = filterLiveChatMessages(
      [
        makeDm("a", "正常学习弹幕", "示例观众"),
        makeDm("b", "加微领券福利", "营销号"),
        makeDm("c", "剧透警告", "剧透党"),
      ],
      ["剧透", "/(加微|vx|领券)/i"],
      "学习"
    );
    expect(filtered.map((x) => x.id)).toEqual(["a"]);
  });

  it("CommandPalette 支持检索纯净直播与直达直播间链接", () => {
    for (const q of ["直播", "live", "zb"]) {
      const groups = buildCommandPaletteGroups({
        query: q,
        customShortcuts: [],
        localHistory: [],
        localFolders: [],
      });
      const pageItems = groups.find((g) => g.id === "page")?.items || [];
      expect(pageItems.some((i) => i.id === "page-live" && i.route?.page === "live")).toBe(true);
    }

    const directGroups = buildCommandPaletteGroups({
      query: "https://live.bilibili.com/223344",
      customShortcuts: [],
      localHistory: [],
      localFolders: [],
    });
    const directItem = directGroups.find((g) => g.id === "direct")?.items[0];
    expect(directItem?.directTarget?.parsed).toEqual({ liveRoomId: 223344 });
    expect(directItem?.badge).toBe("直播");
  });

  it("旧顶栏配置自动补入 live 频道", () => {
    expect(ALL_TOP_NAV_CHANNELS).toContain("live");
    const prefs = normalizeUiPreferences({
      topNavOrder: ["home", "popular", "anime", "cinema"],
    });
    expect(prefs.topNavOrder).toEqual(["home", "popular", "anime", "cinema", "live"]);
  });

  it("Mock 直播 API 返回完整结构", async () => {
    const following = await apiGetLiveFollowing(1, 30, true);
    expect(following.needLogin).toBe(false);
    expect(following.list.length).toBeGreaterThan(0);

    const room = await apiGetLiveRoomInfo(223344, true);
    expect(room.roomId).toBe(223344);
    expect(room.liveStatus).toBe(1);

    const play = await apiGetLivePlayUrl(223344, 10000, true);
    expect(play.roomId).toBe(223344);
    expect(play.qnDesc.length).toBeGreaterThan(0);

    const history = await apiGetLiveDanmuHistory(223344, true);
    expect(history.length).toBeGreaterThan(0);
    expect(history[0].kind).toBe("danmaku");
  });
});
