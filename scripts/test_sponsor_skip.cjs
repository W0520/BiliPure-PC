const assert = require("assert");
const esbuild = require("../node_modules/esbuild");

function loadTsModule(entryPoint) {
  const built = esbuild.buildSync({
    entryPoints: [entryPoint],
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
  return mod.exports;
}

const { queryCommunitySponsorSegments } = loadTsModule("src/services/sponsorBlockClient.ts");
const { SponsorSkipGuard, evaluateAutoSkipDecision } = loadTsModule("src/utils/sponsorSkipGuard.ts");

async function runTests() {
  // 1. 社区库 404 静默降级（绝不抛错，标记 fallbackToDanmaku = true）
  let capturedParams = null;
  const res404 = await queryCommunitySponsorSegments(
    {
      bvid: "BV1JMkRzyEjW",
      cid: 44259344536,
      pageNum: 1,
      totalPages: 1,
      categories: ["sponsor"],
      enabled: true,
      mockMode: false,
      serverUrl: "https://bsbsb.top",
    },
    async (params) => {
      capturedParams = params;
      return {
        segments: [],
        status: "not_found",
        httpStatus: 404,
        elapsedMs: 120,
        endpoint: "https://bsbsb.top/api/skipSegments",
        detail: "社区暂无该视频标注 HTTP 404",
      };
    }
  );
  assert.strictEqual(res404.status, "not_found");
  assert.strictEqual(res404.httpStatus, 404);
  assert.deepStrictEqual(res404.segments, []);
  assert.strictEqual(res404.fallbackToDanmaku, true);
  assert.strictEqual(res404.aborted, false);
  assert.strictEqual(capturedParams.allowNoCidFallback, true, "单 P 视频允许无 cid 回退");

  // 2. 多 P 非 P1 分集严格禁止无 cid 回退（防止串用 P1 片段）
  let multiPageParams = null;
  await queryCommunitySponsorSegments(
    {
      bvid: "BV1JMkRzyEjW",
      cid: 999888777,
      pageNum: 2,
      totalPages: 5,
      categories: [],
      enabled: true,
      mockMode: false,
      serverUrl: "https://bsbsb.top",
    },
    async (params) => {
      multiPageParams = params;
      return {
        segments: [],
        status: "not_found",
        httpStatus: 404,
        elapsedMs: 80,
        endpoint: "https://bsbsb.top/api/skipSegments",
        detail: "404",
      };
    }
  );
  assert.strictEqual(multiPageParams.allowNoCidFallback, false, "多 P 非 P1 必须禁止无 cid 回退");
  assert.deepStrictEqual(multiPageParams.categories, ["sponsor"], "默认类别应收敛为仅 sponsor");

  // 3. 社区库请求超时降级
  const resTimeout = await queryCommunitySponsorSegments(
    {
      bvid: "BV1JMkRzyEjW",
      cid: 123,
      enabled: true,
      mockMode: false,
      timeoutMs: 40,
    },
    () => new Promise(() => {})
  );
  assert.strictEqual(resTimeout.status, "network_error");
  assert.strictEqual(resTimeout.fallbackToDanmaku, true);
  assert.strictEqual(resTimeout.aborted, false);

  // 4. 切视频 / 切 P AbortController 取消丢弃过期结果
  const ac = new AbortController();
  const pendingPromise = queryCommunitySponsorSegments(
    {
      bvid: "BV1JMkRzyEjW",
      cid: 123,
      enabled: true,
      mockMode: false,
      signal: ac.signal,
      timeoutMs: 1000,
    },
    () => new Promise((resolve) => setTimeout(() => resolve({
      segments: [{ uuid: "late", category: "sponsor", actionType: "skip", startTime: 10, endTime: 50 }],
      status: "hit",
      httpStatus: 200,
      elapsedMs: 200,
      endpoint: "x",
      detail: "ok",
    }), 200))
  );
  ac.abort();
  const resAborted = await pendingPromise;
  assert.strictEqual(resAborted.aborted, true);
  assert.deepStrictEqual(resAborted.segments, []);

  // 5. 防死循环守卫 SponsorSkipGuard + evaluateAutoSkipDecision
  const guard = new SponsorSkipGuard();
  const baseSettings = {
    sponsorBlockEnabled: true,
    sponsorBlockAutoSkip: true,
    sponsorCategories: ["sponsor", "selfpromo", "intro", "outro"],
    sponsorAutoSkipCategories: ["sponsor"],
    skipIntroOutro: false,
    danmakuAirdropMode: "auto",
  };
  const segSponsor = {
    uuid: "danmaku-airdrop-120-180",
    category: "sponsor",
    actionType: "skip",
    startTime: 120,
    endTime: 180,
    source: "danmaku",
  };
  const segSelfPromo = {
    uuid: "server-selfpromo-200-240",
    category: "selfpromo",
    actionType: "skip",
    startTime: 200,
    endTime: 240,
    source: "server",
  };

  // 首次命中应触发自动跳过
  const d1 = evaluateAutoSkipDecision({
    currentTime: 121,
    duration: 600,
    segments: [segSponsor, segSelfPromo],
    guard,
    mediaReady: true,
    isSeeking: false,
    settings: baseSettings,
  });
  assert.strictEqual(d1.action, "skip");
  assert.strictEqual(d1.segment.uuid, segSponsor.uuid);

  // 标记已跳过后，即使弹幕增量加载导致 uuid 漂移（121-182），仍不得二次跳走
  guard.mark(segSponsor, "auto_skipped");
  const driftedSeg = {
    ...segSponsor,
    uuid: "danmaku-airdrop-121-182",
    startTime: 121,
    endTime: 182,
  };
  const d2 = evaluateAutoSkipDecision({
    currentTime: 125,
    duration: 600,
    segments: [driftedSeg],
    guard,
    mediaReady: true,
    isSeeking: false,
    settings: baseSettings,
  });
  assert.strictEqual(d2.action, "none");
  assert.strictEqual(d2.reason, "already_handled");

  // selfpromo 默认仅预留开关不自动跳过
  const dSelf = evaluateAutoSkipDecision({
    currentTime: 210,
    duration: 600,
    segments: [segSelfPromo],
    guard,
    mediaReady: true,
    isSeeking: false,
    settings: baseSettings,
  });
  assert.strictEqual(dSelf.action, "none");
  assert.strictEqual(dSelf.reason, "category_not_auto");

  // 用户手动拖回新片段内部后应立即豁免
  guard.reset();
  const segNew = {
    uuid: "server-sponsor-300-350",
    category: "sponsor",
    actionType: "skip",
    startTime: 300,
    endTime: 350,
    source: "server",
  };
  const exempted = guard.markAtTime([segNew], 310, "user_seeked");
  assert.strictEqual(exempted.length, 1);
  const dAfterSeek = evaluateAutoSkipDecision({
    currentTime: 312,
    duration: 600,
    segments: [segNew],
    guard,
    mediaReady: true,
    isSeeking: false,
    settings: baseSettings,
  });
  assert.strictEqual(dAfterSeek.action, "none");
  assert.strictEqual(dAfterSeek.reason, "already_handled");

  // 撤销跳过后也不再重复跳走
  guard.reset();
  guard.mark(segNew, "user_undone");
  const dAfterUndo = evaluateAutoSkipDecision({
    currentTime: 302,
    duration: 600,
    segments: [segNew],
    guard,
    mediaReady: true,
    isSeeking: false,
    settings: baseSettings,
  });
  assert.strictEqual(dAfterUndo.action, "none");
  assert.strictEqual(dAfterUndo.reason, "already_handled");

  console.log("All sponsor skip client & guard tests passed!");
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
