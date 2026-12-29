import { describe, expect, it } from "vitest";
import type { ViewPointChapter } from "../../types/bilibili";
import { detectAtmosphereSponsors } from "../sponsorAtmosphere";

const BV1XxkfBZEnJ_CHAPTERS: ViewPointChapter[] = [
  { type: 2, from: 0, to: 119, content: "纳粹蓝图", imgUrl: "" },
  { type: 2, from: 119, to: 395, content: "中世纪早期：日耳曼与东方", imgUrl: "" },
  { type: 2, from: 395, to: 769, content: "中世纪盛期：东欧德意志人的形成", imgUrl: "" },
  { type: 2, from: 769, to: 1277, content: "德意志东方神话", imgUrl: "" },
  { type: 2, from: 1277, to: 1568, content: "东方不再", imgUrl: "" },
];

describe("sponsorAtmosphere 恰饭氛围 + 章节边界引擎", () => {
  it("回归测试：BV1XxkfBZEnJ 真实弹幕 + 官方 769s 章节边界应精准识别并对齐 12:49", () => {
    const dms = [
      { time: 664.0, content: "bgm变化警觉！" },
      { time: 671.4, content: "警觉" },
      { time: 675.0, content: "要来了" },
      { time: 678.6, content: "要来力" },
      { time: 678.7, content: "要来力" },
      { time: 680.3, content: "工程总指挥呢" },
      { time: 683.0, content: "盲猜阿里千问" },
      { time: 692.0, content: "恭喜UP主接到大厂广子" },
      { time: 706.7, content: "可以，感谢甲方催更" },
      { time: 765.0, content: "感谢金主" },
      { time: 770.0, content: "这安利我吃了" },
      { time: 771.0, content: "伯爵你开我文明6了？" },
    ];

    const res = detectAtmosphereSponsors(dms, 1569, BV1XxkfBZEnJ_CHAPTERS);
    expect(res.segments).toHaveLength(1);
    const seg = res.segments[0];
    expect(seg.source).toBe("atmosphere");
    expect(seg.category).toBe("sponsor");
    expect(seg.recommendedAction).toBe("prompt");
    // 起点在 11:04 ~ 11:20 间，终点精准对齐官方章节 769s（12:49）
    expect(seg.startTime).toBeGreaterThanOrEqual(664);
    expect(seg.startTime).toBeLessThanOrEqual(680);
    expect(seg.endTime).toBe(769);
    expect(seg.confidence).toBeGreaterThanOrEqual(0.75);
    expect(seg.reason).toContain("德意志东方神话");
  });

  it("抗误报：纯剧情高能「警觉 / 要来了 / 来啦」无确认恰饭强词时绝不触发", () => {
    const dms = [
      { time: 120, content: "bgm变了" },
      { time: 123, content: "警觉" },
      { time: 126, content: "要来了" },
      { time: 128, content: "要来力" },
      { time: 132, content: "来啦" },
      { time: 145, content: "布豪" },
    ];
    const res = detectAtmosphereSponsors(dms, 600);
    expect(res.segments).toHaveLength(0);
    expect(res.clusters).toHaveLength(1);
    expect(res.clusters[0].rejectReason).toContain("确认恰饭强词");
  });

  it("否定短语拦截：无广/不是广告/没恰饭不计入信号", () => {
    const dms = [
      { time: 100, content: "竟然无广好评" },
      { time: 105, content: "这不是广告吧" },
      { time: 110, content: "这次没恰饭" },
      { time: 115, content: "不要广告" },
    ];
    const res = detectAtmosphereSponsors(dms, 600);
    expect(res.segments).toHaveLength(0);
    expect(res.signalCount).toBe(0);
  });

  it("无官方章节时回落至末条氛围信号 + 4s，置信度处于 0.55~0.72", () => {
    const dms = [
      { time: 200, content: "熟悉的转折" },
      { time: 205, content: "恰饭啦" },
      { time: 225, content: "广子好丝滑" },
      { time: 250, content: "感谢金主爸爸" },
    ];
    const res = detectAtmosphereSponsors(dms, 600, []);
    expect(res.segments).toHaveLength(1);
    expect(res.segments[0].startTime).toBe(200);
    expect(res.segments[0].endTime).toBe(254);
    expect(res.segments[0].confidence).toBeGreaterThanOrEqual(0.55);
    expect(res.segments[0].confidence).toBeLessThanOrEqual(0.72);
  });

  it("起势信号提前过久（>35s）时收敛起点至首个确认强词前 15s", () => {
    const dms = [
      { time: 100, content: "警觉" },
      { time: 140, content: "要来了" },
      { time: 170, content: "接广子了" },
      { time: 195, content: "恰饭环节" },
      { time: 215, content: "感谢甲方" },
    ];
    const res = detectAtmosphereSponsors(dms, 600);
    expect(res.segments).toHaveLength(1);
    expect(res.segments[0].startTime).toBe(155);
    expect(res.segments[0].endTime).toBe(219);
  });

  it("过短窗口（<20s）应拒绝输出", () => {
    const dms = [
      { time: 300, content: "广子" },
      { time: 302, content: "恰饭" },
      { time: 305, content: "感谢金主" },
    ];
    const res = detectAtmosphereSponsors(dms, 600);
    expect(res.segments).toHaveLength(0);
    expect(res.clusters[0].rejectReason).toContain("时长越界");
  });

  it("信号条数不足 3 条时拒绝触发", () => {
    const dms = [
      { time: 200, content: "恰饭" },
      { time: 230, content: "广子" },
    ];
    const res = detectAtmosphereSponsors(dms, 600);
    expect(res.segments).toHaveLength(0);
    expect(res.clusters[0].rejectReason).toContain("信号不足");
  });

  it("多个相隔 >45s 的广告窗口可分别独立识别", () => {
    const dms = [
      { time: 100, content: "警觉" },
      { time: 112, content: "接广子" },
      { time: 135, content: "恰饭" },
      { time: 400, content: "又来商单了" },
      { time: 418, content: "感谢甲方" },
      { time: 440, content: "恰饭结束" },
    ];
    const res = detectAtmosphereSponsors(dms, 600);
    expect(res.segments).toHaveLength(2);
    expect(res.segments[0].endTime).toBe(139);
    expect(res.segments[1].startTime).toBe(400);
  });
});
