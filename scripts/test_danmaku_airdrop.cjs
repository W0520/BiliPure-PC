const assert = require("assert");
const esbuild = require("../node_modules/esbuild");

const built = esbuild.buildSync({
  entryPoints: ["src/utils/danmakuAirdrop.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  write: false,
});

const mod = { exports: {} };
new Function("exports", "require", "module", built.outputFiles[0].text)(
  mod.exports,
  require,
  mod
);
const {
  detectDanmakuAirdrops,
  detectDanmakuAirdropsWithDebug,
  extractTargetTimesFromText,
  normalizeAirdropText,
} = mod.exports;

const mk = (id, time, content) => ({
  id: String(id),
  time,
  mode: 1,
  fontSize: 25,
  color: 0xffffff,
  colorHex: "#FFFFFF",
  content,
  ctime: 1700000000,
  weight: 5,
});

// 1. 归一化 & 全角字符（全角数字、全角冒号、全角点号、全角空格）
assert.strictEqual(normalizeAirdropText("　０３：２０　　是辆好车 "), "03:20 是辆好车");
assert.deepStrictEqual(
  extractTargetTimesFromText("０３：２０ 是辆好车", true).map((x) => x.targetTime),
  [200]
);
assert.deepStrictEqual(
  extractTargetTimesFromText("04：15 好产品", true).map((x) => x.targetTime),
  [255]
);
assert.deepStrictEqual(
  extractTargetTimesFromText("０４．１５ 空降", true).map((x) => x.targetTime),
  [255]
);

// 2. HH:MM:SS / MM:SS / M分S秒 / H时M分S秒 / M.SS / 句中时间戳 / 工程黑话 / 独立纯数字
assert.deepStrictEqual(
  extractTargetTimesFromText("1:03:20 空降指挥部", true).map((x) => x.targetTime),
  [3800]
);
assert.deepStrictEqual(
  extractTargetTimesFromText("01:05:10 广告结束", true).map((x) => x.targetTime),
  [3910]
);
assert.deepStrictEqual(
  extractTargetTimesFromText("07:45 空降", false).map((x) => x.targetTime),
  [465]
);
assert.deepStrictEqual(
  extractTargetTimesFromText("7分45秒正片", false).map((x) => x.targetTime),
  [465]
);
assert.deepStrictEqual(
  extractTargetTimesFromText("4 分 15 秒回来", true).map((x) => x.targetTime),
  [255]
);
assert.deepStrictEqual(
  extractTargetTimesFromText("1小时2分30秒正片开始", true).map((x) => x.targetTime),
  [3750]
);
assert.deepStrictEqual(
  extractTargetTimesFromText("讲得好好的突然恰饭，空降 3:20 感谢课代表", true).map((x) => x.targetTime),
  [200]
);
assert.deepStrictEqual(
  extractTargetTimesFromText("3.20 好车", true).map((x) => x.targetTime),
  [200]
);
assert.deepStrictEqual(
  extractTargetTimesFromText("04.15", false).map((x) => x.targetTime),
  [255]
);
assert.deepStrictEqual(
  extractTargetTimesFromText("这是个好东西，空降0745", true).map((x) => x.targetTime),
  [465]
);
assert.deepStrictEqual(
  extractTargetTimesFromText("1040工程", true).map((x) => x.targetTime),
  [640]
);
assert.deepStrictEqual(
  extractTargetTimesFromText("812工程启动", true).map((x) => x.targetTime),
  [492]
);
assert.deepStrictEqual(
  extractTargetTimesFromText("1042", false).map((x) => x.targetTime),
  [642]
);

// 非时间小数/版本号/金额/倍数与梗数字过滤
for (const blocked of ["233", "666", "888", "999", "1145", "1919", "1949", "2026"]) {
  assert.deepStrictEqual(extractTargetTimesFromText(blocked, false), [], `不应提取 ${blocked}`);
}
for (const blockedDec of ["v3.20 好产品", "价格3.20元 好车", "提升了3.20倍 好产品", "3.20% 空降"]) {
  assert.deepStrictEqual(extractTargetTimesFromText(blockedDec, true), [], `不应提取非时间小数 ${blockedDec}`);
}

// 3. 防倒跳（T_target <= T_dm）与跨度边界（<10s 过滤、12s 放行、>300s 过滤、超 duration 过滤）
const boundaryDms = [
  // 倒跳：目标 100s < 发送 150s
  mk("b1", 150, "空降 01:40"),
  mk("b2", 152, "好车 01:40"),
  mk("b3", 154, "课代表 01:40"),
  // 跨度过短（仅 5s）
  mk("s1", 200, "空降 03:25"),
  mk("s2", 201, "03:25 好产品"),
  mk("s3", 202, "课代表 03:25"),
  // 跨度过长（> 300s）
  mk("l1", 10, "空降 10:00"),
  mk("l2", 12, "好车 10:00"),
  mk("l3", 14, "右拐 10:00"),
  // 超出视频总时长（duration=700）
  mk("o1", 650, "空降 12:00"),
  mk("o2", 652, "好产品 12:00"),
  mk("o3", 654, "课代表 12:00"),
];
assert.strictEqual(detectDanmakuAirdrops(boundaryDms, 700).length, 0, "非法跨度/倒跳/越界必须全部过滤");

// 12s 短口播广告（10s <= span <= 300s）应能命中
const shortAdDms = [
  mk("ad1", 300, "空降 05:12"),
  mk("ad2", 301, "好产品 05:12"),
  mk("ad3", 301.5, "右拐 05:12"),
];
const segsShort = detectDanmakuAirdrops(shortAdDms, 900);
assert.strictEqual(segsShort.length, 1, "12s 短广告应被放行并命中");

// 4. BV1JMkRzyEjW 典型高弹幕多条聚合场景 + 黑话变体（好车/好产品/右拐/课代表/防不胜防/感谢指路）
const positiveDms = [
  mk(1, 405, "这是个好东西，空降0745"),
  mk(2, 408, "０７：４５ 是辆好车"),
  mk(3, 410, "7分45秒正片"),
  mk(4, 412, "好产品，07:46见"),
  mk(5, 414, "右拐 7.45 课代表来了"),
  mk(6, 465, "感谢指路"),
];
const segs1 = detectDanmakuAirdrops(positiveDms, 1200);
assert.strictEqual(segs1.length, 1);
assert.strictEqual(segs1[0].source, "danmaku");
assert.ok(segs1[0].endTime >= 464 && segs1[0].endTime <= 466);
assert.ok(segs1[0].confidence > 0.7, "高置信度簇得分应 > 0.7");

// 5. 前置离群发送点剔除：1 条极早弹幕 + 4 条正常集中弹幕，起始点不得被早弹幕拉偏 30s
const outlierDms = [
  mk("out0", 150, "空降 03:20"), // 离群提前 30s
  mk("out1", 180, "空降 03:20"),
  mk("out2", 181, "03:20 好车"),
  mk("out3", 182, "课代表 3:20"),
  mk("out4", 184, "防不胜防 03:20"),
];
const segsOutlier = detectDanmakuAirdrops(outlierDms, 600);
assert.strictEqual(segsOutlier.length, 1);
assert.ok(segsOutlier[0].startTime >= 179, `离群前置点应被剔除，实际 startTime=${segsOutlier[0].startTime}`);

// 6. 2条明确正向词 + 周围高密度恰饭黑话
const twoPlusSlangDms = [
  mk(10, 198, "丝滑转折防不胜防"),
  mk(11, 200, "是个好东西，猝不及防"),
  mk(12, 202, "图穷匕见恰饭了"),
  mk(13, 204, "04:10 空降"),
  mk(14, 208, "好产品，4分11秒回来"),
];
assert.strictEqual(detectDanmakuAirdrops(twoPlusSlangDms, 900).length, 1);

// 7. BV1FpkQzBEBq 低弹幕新视频场景（324条总量 + 1040工程 + 独立 1042）
const lowDensityFiller = Array.from({ length: 320 }, (_, idx) =>
  mk(1000 + idx, (idx * 3.4) % 1100, `普通弹幕 ${idx}`)
);
const fpkDms = [
  ...lowDensityFiller,
  mk(2001, 589.8, "1040工程"),
  mk(2002, 591.2, "1042"),
];
const segsFpk = detectDanmakuAirdrops(fpkDms, 1128);
assert.strictEqual(segsFpk.length, 1, "低弹幕视频 1040工程 + 1042 必须命中");
assert.ok(segsFpk[0].startTime <= 589.8, "起始锚点应前置确保刚进广告即可触发");
assert.ok(segsFpk[0].endTime >= 640 && segsFpk[0].endTime <= 642);

// 低弹幕纯数字两条一致指向
const fpkPureNumericDms = [
  ...lowDensityFiller,
  mk(2011, 590.0, "1040"),
  mk(2012, 593.0, "1042"),
];
assert.strictEqual(detectDanmakuAirdrops(fpkPureNumericDms, 1128).length, 1);

// 低弹幕极高置信度单条明确指挥部弹幕（03:20 空降指挥部）
const singleCmdDms = [
  ...lowDensityFiller.slice(0, 120),
  mk(2100, 150, "03:20 空降指挥部"),
];
const segsSingleCmd = detectDanmakuAirdropsWithDebug(singleCmdDms, 900, {
  expectedTotalDanmaku: 150,
});
assert.strictEqual(segsSingleCmd.segments.length, 1, "低热视频单条明确指挥部弹幕应可命中");
assert.strictEqual(segsSingleCmd.segments[0].endTime, 200);

// 高热预期视频（expectedTotalDanmaku=3000）仅凭第 1 分段少量弹幕时，不得误触发低热单条规则
const singleCmdHighExpected = detectDanmakuAirdropsWithDebug(singleCmdDms, 900, {
  expectedTotalDanmaku: 3000,
});
assert.strictEqual(singleCmdHighExpected.segments.length, 0, "高热视频缺周围佐证时不应放行单条弹幕");

// 8. 负向防误判测试（高能/笑死/梗数字/年份/单条恶搞/高弹幕分散整蛊）
const negativeDms = [
  mk(21, 100, "12:30 高能预警"),
  mk(22, 102, "12:30 名场面打卡"),
  mk(23, 103, "12:30 笑死"),
  mk(24, 104, "01:20 笑死"),
  mk(25, 105, "05:00 空降"),
  mk(26, 106, "11:58 空降"),
  mk(27, 2, "谢谢 233"),
  mk(28, 3, "感谢UP 233"),
  mk(29, 4, "233 好车"),
  mk(30, 50, "2026"),
  mk(31, 51, "2026"),
  mk(32, 52, "1949"),
  mk(33, 53, "1145"),
  // 同一时间窗散乱整蛊
  mk(40, 2, "空降 02:33"),
  mk(41, 2.5, "空降 02:33"),
  mk(42, 3, "空降 02:33"),
  mk(43, 3.5, "传送 00:45"),
  mk(44, 4, "传送 01:05"),
  mk(45, 4.5, "传送 01:25"),
  mk(46, 5, "传送 01:45"),
  mk(47, 5.5, "传送 02:05"),
  mk(48, 6, "传送 03:10"),
];
assert.strictEqual(detectDanmakuAirdrops(negativeDms, 720).length, 0);

// 9. BV1GJ411x7h7 高弹幕玩梗误报回归测试（"跳伞2：00" x3 + "跳伞00:00" 刷屏，无恰饭语义支撑）
const highDensityMemeFiller = Array.from({ length: 1200 }, (_, idx) =>
  mk(5000 + idx, (idx * 0.17) % 210, `前方高能 弹幕 ${idx}`)
);
const gjTrollDms = [
  ...highDensityMemeFiller,
  mk(6301, 66.0, "跳伞00:00"),
  mk(6302, 67.08, "跳伞2：00"),
  mk(6303, 68.5, "跳楼00:00"),
  mk(6304, 70.78, "跳伞2：00"),
  mk(6305, 72.0, "00:00"),
  mk(6306, 74.98, "跳伞2：00"),
  mk(6307, 76.0, "03:32"),
];
assert.strictEqual(
  detectDanmakuAirdrops(gjTrollDms, 213).length,
  0,
  "高弹幕玩梗视频中无正向语义支撑的 跳伞2:00 不应误报"
);

// 10. 高弹幕真实恰饭回归（>1000 条弹幕中含 812工程 + 正向空降 + 好产品 + 感谢弹幕）
const highDensityRealSponsorDms = [
  ...highDensityMemeFiller,
  mk(7001, 408.0, "812工程"),
  mk(7002, 410.0, "0812 空降"),
  mk(7003, 412.0, "法拉利812是辆好车"),
  mk(7004, 492.0, "感谢指路"),
  mk(7005, 493.0, "空降成功"),
  mk(7006, 494.0, "谢谢指挥部"),
];
assert.strictEqual(detectDanmakuAirdrops(highDensityRealSponsorDms, 1393).length, 1);

console.log("All danmakuAirdrop tests passed! BV1FpkQzBEBq sim:", segsFpk[0]);
