import type {
  AiConclusionResult,
  DanmakuItem,
  DynamicItem,
  PgcCardItem,
  PlayUrlData,
  SponsorSegment,
  SubtitleCue,
  SubtitleMeta,
  VideoCardItem,
  VideoshotData,
  ViewPointChapter,
} from "../types/bilibili";

function makeSvgCover(title: string, bg1: string, bg2: string, tag: string): string {
  const safeTitle = title.replace(/[<>&"]/g, "");
  const safeTag = tag.replace(/[<>&"]/g, "");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
  <defs>
    <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${bg1}"/>
      <stop offset="100%" stop-color="${bg2}"/>
    </linearGradient>
  </defs>
  <rect width="640" height="360" fill="url(#g)"/>
  <circle cx="540" cy="70" r="90" fill="rgba(255,255,255,0.09)"/>
  <circle cx="90" cy="290" r="110" fill="rgba(255,255,255,0.07)"/>
  <rect x="28" y="24" rx="8" ry="8" width="96" height="30" fill="rgba(0,0,0,0.42)"/>
  <text x="76" y="44" font-family="sans-serif" font-size="14" font-weight="bold" fill="#ffffff" text-anchor="middle">${safeTag}</text>
  <text x="320" y="190" font-family="sans-serif" font-size="26" font-weight="bold" fill="#ffffff" text-anchor="middle">${safeTitle.slice(0, 16)}</text>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function makeAvatar(text: string, bg: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120">
  <rect width="120" height="120" rx="60" fill="${bg}"/>
  <text x="60" y="72" font-family="sans-serif" font-size="44" font-weight="bold" fill="#ffffff" text-anchor="middle">${text.slice(0, 1)}</text>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const now = Math.floor(Date.now() / 1000);

export const MOCK_RAW_HOME_FEED: any[] = [
  {
    bvid: "BV1Q5411W7Zk",
    aid: 100001,
    cid: 200001,
    goto: "av",
    rid: 188,
    title: "从零用 Rust + Tauri 2 构建高性能桌面播放器：零内存泄漏实战",
    pic: makeSvgCover("Rust + Tauri 2 实战", "#1D4ED8", "#0EA5E9", "科技 · 硬核"),
    duration: 1245,
    pubdate: now - 3600 * 3,
    owner: { mid: 8801, name: "示例创作者", face: makeAvatar("示", "#FB7299") },
    stat: { view: 428000, danmaku: 3120, like: 38200 },
  },
  {
    bvid: "BV1AD0000001",
    goto: "av",
    is_ad: true,
    title: "【商业推广】超值机械键盘限时五折抢购",
    pic: makeSvgCover("广告卡片1", "#7C3AED", "#EC4899", "广告"),
    duration: 45,
    owner: { mid: 90001, name: "某品牌官方", face: makeAvatar("广", "#999") },
    stat: { view: 1200, danmaku: 2 },
  },
  {
    bvid: "BV1Xy411p7Qm",
    aid: 100002,
    cid: 200002,
    goto: "av",
    rid: 36,
    title: "【深度纪录】人类是怎么一步步制造出 2nm 光刻机的？物理极限解析",
    pic: makeSvgCover("2nm 光刻机物理极限", "#0F172A", "#334155", "知识 · 科学"),
    duration: 1840,
    pubdate: now - 3600 * 8,
    owner: { mid: 8802, name: "硬核科学社", face: makeAvatar("科", "#00AEEC") },
    stat: { view: 1265000, danmaku: 8940, like: 95000 },
  },
  {
    bvid: "BV1Mn4y1d7Ab",
    aid: 100003,
    cid: 200003,
    goto: "av",
    rid: 1,
    title: "【高燃混剪】四月是你的谎言 × 孤独摇滚：重拾乐器那一刻的感动",
    pic: makeSvgCover("高燃动画混剪", "#BE185D", "#FB7299", "动画 · MAD"),
    duration: 274,
    pubdate: now - 3600 * 14,
    owner: { mid: 8803, name: "夜樱剪辑室", face: makeAvatar("樱", "#EC4899") },
    stat: { view: 682000, danmaku: 4510, like: 61000 },
  },
  {
    id: 99002,
    goto: "live",
    uri: "https://live.bilibili.com/99002",
    title: "深夜情感连麦直播间 · 快来点关注",
    pic: makeSvgCover("直播推广", "#DC2626", "#F59E0B", "直播"),
    duration: 0,
    owner: { mid: 90002, name: "直播推广号", face: makeAvatar("直", "#F59E0B") },
    stat: { view: 8900, danmaku: 0 },
  },
  {
    bvid: "BV1Kp421R7Lc",
    aid: 100004,
    cid: 200004,
    goto: "av",
    rid: 4,
    title: "只狼无伤速通世界纪录解析：每一帧都是精确到毫秒的肌肉记忆",
    pic: makeSvgCover("只狼无伤速通解析", "#7F1D1D", "#B91C1C", "游戏 · 攻略"),
    duration: 930,
    pubdate: now - 86400,
    owner: { mid: 8804, name: "苇名剑圣研究院", face: makeAvatar("剑", "#EF4444") },
    stat: { view: 534000, danmaku: 2790, like: 44100 },
  },
  {
    bvid: "BV1Tz421B7Wq",
    aid: 100005,
    cid: 200005,
    goto: "av",
    rid: 119,
    title: "【鬼畜全明星】当全村人都在用 Vim 写代码时的离谱交响曲",
    pic: makeSvgCover("Vim 鬼畜交响曲", "#4C1D95", "#8B5CF6", "鬼畜 · 调教"),
    duration: 196,
    pubdate: now - 86400 * 2,
    owner: { mid: 8805, name: "音MAD老法师", face: makeAvatar("音", "#8B5CF6") },
    stat: { view: 912000, danmaku: 12300, like: 88300 },
  },
  {
    bvid: "BV1AD0000003",
    goto: "av",
    ad_info: { creative_id: 556677 },
    title: "【手游广告】开局十连抽，登录送神装",
    pic: makeSvgCover("手游广告", "#047857", "#10B981", "广告"),
    duration: 30,
    owner: { mid: 90003, name: "游戏发行商", face: makeAvatar("游", "#10B981") },
    stat: { view: 3200, danmaku: 5 },
  },
  {
    bvid: "BV1Hs421G7Ne",
    aid: 100006,
    cid: 200006,
    goto: "av",
    rid: 177,
    title: "【BBC/4K】深海幽灵：马里亚纳海沟万米之下藏着怎样的远古生态？",
    pic: makeSvgCover("深海万米纪录片", "#0C4A6E", "#0284C7", "纪录片 · 自然"),
    duration: 2680,
    pubdate: now - 86400 * 3,
    owner: { mid: 8806, name: "蓝星观察局", face: makeAvatar("蓝", "#0284C7") },
    stat: { view: 1840000, danmaku: 15200, like: 132000 },
  },
  {
    bvid: "BV1Qw411E7Rt",
    aid: 100007,
    cid: 200007,
    goto: "av",
    rid: 3,
    title: "一个人一台合成器：用纯正弦波还原经典《千本樱》弦乐编曲",
    pic: makeSvgCover("合成器编曲千本樱", "#9D174D", "#F43F5E", "音乐 · 演奏"),
    duration: 342,
    pubdate: now - 86400 * 4,
    owner: { mid: 8807, name: "声波实验室", face: makeAvatar("声", "#F43F5E") },
    stat: { view: 315000, danmaku: 1840, like: 29000 },
  },
  {
    bvid: "BV1Zp4y1f7Yx",
    aid: 100008,
    cid: 200008,
    goto: "av",
    rid: 188,
    title: "为什么浏览器渲染 60fps 动画要优先使用 Canvas 与 Transform？",
    pic: makeSvgCover("60fps 浏览器渲染原理", "#1E293B", "#475569", "科技 · 前端"),
    duration: 785,
    pubdate: now - 86400 * 5,
    owner: { mid: 8808, name: "像素工坊", face: makeAvatar("像", "#475569") },
    stat: { view: 248000, danmaku: 1420, like: 21500 },
  },
  {
    bvid: "BV1AD0000004",
    goto: "av",
    cm_mark: 1,
    rcmd_reason: { content: "创作推广" },
    title: "【软广】某品牌智能手表深度体验",
    pic: makeSvgCover("创作推广卡片", "#374151", "#6B7280", "推广"),
    duration: 360,
    owner: { mid: 90004, name: "推广测评君", face: makeAvatar("推", "#6B7280") },
    stat: { view: 41000, danmaku: 120 },
  },
  {
    bvid: "BV1Lj411k7Mv",
    aid: 100009,
    cid: 200009,
    goto: "av",
    rid: 160,
    title: "用 100 元二手零件打造极致静音的客厅桌面迷你工作站",
    pic: makeSvgCover("静音桌面工作站", "#065F46", "#059669", "生活 · 装机"),
    duration: 698,
    pubdate: now - 86400 * 6,
    owner: { mid: 8809, name: "工位改造计划", face: makeAvatar("工", "#059669") },
    stat: { view: 492000, danmaku: 3890, like: 41200 },
  },
  {
    bvid: "BV1Vc411x7Pn",
    aid: 100010,
    cid: 200010,
    goto: "av",
    rid: 181,
    title: "《星际穿越》十周年逐帧拉片：为什么库珀落泪的那 7 秒无人能超越？",
    pic: makeSvgCover("星际穿越逐帧拉片", "#1E1B4B", "#312E81", "影视 · 影评"),
    duration: 1520,
    pubdate: now - 86400 * 7,
    owner: { mid: 8810, name: "胶片时空", face: makeAvatar("胶", "#4F46E5") },
    stat: { view: 1120000, danmaku: 9200, like: 105000 },
  },
  {
    bvid: "BV1Gm421K7Dd",
    aid: 100011,
    cid: 200011,
    goto: "av",
    rid: 36,
    title: "线性代数并不抽象：15 分钟彻底看懂特征值与 SVD 奇异值分解",
    pic: makeSvgCover("SVD 与特征值直觉", "#0F766E", "#14B8A6", "知识 · 数学"),
    duration: 912,
    pubdate: now - 86400 * 8,
    owner: { mid: 8811, name: "可视化数学", face: makeAvatar("数", "#0D9488") },
    stat: { view: 874000, danmaku: 6410, like: 91000 },
  },
  {
    bvid: "BV1Nu4y1C7Fe",
    aid: 100012,
    cid: 200012,
    goto: "av",
    rid: 188,
    title: "HTTP Range 206 与 MPEG-DASH 分片原理：现代流媒体播放器如何做到秒级拖动？",
    pic: makeSvgCover("MPEG-DASH 拖动原理", "#312E81", "#6366F1", "科技 · 网络"),
    duration: 840,
    pubdate: now - 86400 * 9,
    owner: { mid: 8801, name: "示例创作者", face: makeAvatar("示", "#FB7299") },
    stat: { view: 365000, danmaku: 2180, like: 34200 },
  },
];

export const MOCK_RAW_HOT_SEARCH: any[] = [
  { keyword: "Rust Tauri 2 桌面端", show_name: "Rust Tauri 2 桌面端", is_commercial: 0 },
  { keyword: "星际穿越十周年", show_name: "星际穿越十周年", is_commercial: 0 },
  { keyword: "某电商双十二大促", show_name: "某电商双十二大促", is_commercial: 1 },
  { keyword: "2nm 光刻机原理", show_name: "2nm 光刻机原理", is_commercial: 0 },
  { keyword: "只狼无伤速通纪录", show_name: "只狼无伤速通纪录", is_commercial: 0 },
  { keyword: "浏览器 60fps 渲染", show_name: "浏览器 60fps 渲染", is_commercial: 0 },
  { keyword: "某手游公测福利广告", show_name: "某手游公测福利广告", is_commercial: 1 },
  { keyword: "Vim 鬼畜交响曲", show_name: "Vim 鬼畜交响曲", is_commercial: 0 },
  { keyword: "马里亚纳海沟深海生态", show_name: "马里亚纳海沟深海生态", is_commercial: 0 },
  { keyword: "SVD 奇异值分解", show_name: "SVD 奇异值分解", is_commercial: 0 },
];

export function getMockVideoDetail(id: string): any {
  const found =
    MOCK_RAW_HOME_FEED.find(
      (v) =>
        !v.is_ad &&
        !v.ad_info &&
        !v.cm_mark &&
        v.goto === "av" &&
        (v.bvid === id || String(v.aid) === id.replace(/^av/i, ""))
    ) || MOCK_RAW_HOME_FEED[0];

  const related = MOCK_RAW_HOME_FEED.filter((v) => v.bvid !== found.bvid);

  return {
    View: {
      bvid: found.bvid,
      aid: found.aid || 100001,
      cid: found.cid || 200001,
      title: found.title,
      desc: "【BiliPure 旗舰版演示视频】\n00:00 开场与技术栈介绍\n00:15 恰饭广告测试片段（空降助手自动跳过）\n00:45 本地 Range 206 代理与硬解编码探测\n01:20 评论区多图、GIF 动图、动态表情与弹幕同步\n\n完整项目采用 Rust + Tauri 2 + Axum Range 代理 + React 18 驱动。",
      pic: found.pic,
      pubdate: found.pubdate || now - 3600,
      duration: 180,
      owner: found.owner,
      stat: {
        view: found.stat.view,
        danmaku: found.stat.danmaku,
        reply: 486,
        favorite: 28900,
        coin: 19400,
        share: 6200,
        like: found.stat.like || 32000,
      },
      pages: [
        { cid: found.cid || 200001, page: 1, part: "架构设计与本地 Range 代理原理", duration: 180 },
        { cid: (found.cid || 200001) + 1, page: 2, part: "WBI 签名与 Protobuf 弹幕实战", duration: 210 },
        { cid: (found.cid || 200001) + 2, page: 3, part: "1:1 官方客户端像素级还原验收", duration: 165 },
      ],
      ugc_season: {
        id: 5001,
        title: "Rust + Tauri 2 桌面端从零到旗舰合集",
        sections: [
          {
            id: 50011,
            title: "正片目录",
            episodes: [
              { bvid: "BV1Xy411p7Qm", aid: 100002, cid: 200002, title: "01. 零内存泄漏桌面播放器架构", duration: 1245 },
              { bvid: "BV1Nu4y1C7Fe", aid: 100012, cid: 200012, title: "02. HTTP Range 206 与 MPEG-DASH 原理", duration: 840 },
              { bvid: "BV1sT411z7Aa", aid: 100013, cid: 200013, title: "03. WBI 签名与防盗链突破实践", duration: 760 },
              { bvid: "BV1mV4y1k7Bb", aid: 100014, cid: 200014, title: "04. Protobuf 弹幕流高效渲染引擎", duration: 910 },
              { bvid: "BV1uG411f7Cc", aid: 100015, cid: 200015, title: "05. SponsorBlock 空降助手与过滤规则", duration: 680 },
              { bvid: found.bvid, aid: found.aid || 100001, cid: found.cid || 200001, title: `06. ${found.title}`, duration: 180 },
              { bvid: "BV1kP411x7Dd", aid: 100017, cid: 200017, title: "07. 三语 AI 字幕缩放与独立时间轴同步", duration: 1020 },
              { bvid: "BV1pN411y7Ee", aid: 100018, cid: 200018, title: "08. 一键喂给 AI 助手工作流全解析", duration: 890 },
              { bvid: "BV1aB411z7Ff", aid: 100019, cid: 200019, title: "09. 暗黑模式细节打磨与交互动效", duration: 720 },
              { bvid: "BV1cD411w7Gg", aid: 100020, cid: 200020, title: "10. 本地缓存历史与统计口径校准", duration: 640 },
              { bvid: "BV1eF411u7Hh", aid: 100021, cid: 200021, title: "11. Rust GNU 工具链免 MSVC 编译指南", duration: 950 },
              { bvid: "BV1gH411t7Ii", aid: 100022, cid: 200022, title: "12. 端到端 Playwright 自动化验收实战", duration: 810 },
            ],
          },
        ],
      },
    },
    Card: {
      card: {
        mid: found.owner.mid,
        name: found.owner.name,
        face: found.owner.face,
        sign: "专注于纯净、低占用、极致交互体验的桌面端与系统级工程分享。",
        fans: 482900,
      },
      follower: 482900,
      following: false,
    },
    Tags: [
      { tag_name: "Rust" },
      { tag_name: "Tauri" },
      { tag_name: "BiliPure" },
      { tag_name: "桌面端开发" },
      { tag_name: "零广告" },
    ],
    Related: related,
    UserRelation: { liked: false, coins: 0, favored: false },
  };
}

export const MOCK_PLAY_URL: PlayUrlData = {
  quality: 80,
  accept_description: ["4K 超清", "1080P 60帧", "1080P 高清", "720P 高清", "360P 流畅"],
  accept_quality: [120, 116, 80, 64, 16],
};

export const MOCK_SUBTITLES: SubtitleMeta[] = [
  { id: 1, lan: "ai-zh", lan_doc: "中文（AI 生成）", subtitle_url: "mock://sub-zh" },
  { id: 2, lan: "ai-en", lan_doc: "English（AI）", subtitle_url: "mock://sub-en" },
  { id: 3, lan: "ai-ja", lan_doc: "日本語（AI）", subtitle_url: "mock://sub-ja" },
];

export const MOCK_SUBTITLE_CUES_MAP: Record<string, SubtitleCue[]> = {
  "mock://sub-zh": [
    { from: 0.0, to: 4.5, content: "欢迎来到 BiliPure PC 旗舰版实机演示" },
    { from: 5.0, to: 10.0, content: "当前采用本地 HTTP Range 206 代理与精确视频时钟同步" },
    { from: 15.0, to: 22.0, content: "检测到 UP 主口播恰饭区间，空降助手准备就绪" },
  ],
  "mock://sub-en": [
    { from: 0.3, to: 4.8, content: "Welcome to BiliPure PC Flagship Live Demo" },
    { from: 5.4, to: 10.2, content: "Powered by local HTTP Range 206 proxy and exact clock sync" },
    { from: 15.2, to: 22.4, content: "Sponsor segment detected, SponsorBlock is ready to skip" },
  ],
  "mock://sub-ja": [
    { from: 0.2, to: 4.7, content: "BiliPure PC フラッグシップ版デモへようこそ" },
    { from: 5.2, to: 10.1, content: "ローカル HTTP Range 206 プロキシと高精度同期で再生中" },
    { from: 15.1, to: 22.1, content: "案件パートを検出しました、スキップ準備完了です" },
  ],
};

export const MOCK_SUBTITLE_CUES: SubtitleCue[] = MOCK_SUBTITLE_CUES_MAP["mock://sub-zh"];

export const MOCK_AI_CONCLUSION: AiConclusionResult = {
  code: 0,
  model_result: {
    result_type: 2,
    summary:
      "本视频系统拆解了基于 Rust + Tauri 2 构建纯净桌面端 B 站客户端的核心架构：通过本地 Axum HTTP Range 代理解决防盗链与跨域问题，并利用 MediaSource 探测与精确时钟同步实现零广告播放体验。",
    outline: [
      {
        title: "一、本地流媒体代理与防盗链突破",
        timestamp: 0,
        part_outline: [
          { timestamp: 0, content: "开场演示与纯净零广告架构定位" },
          { timestamp: 15, content: "Axum Range 206 与 /img 防盗链代理解析" },
        ],
      },
      {
        title: "二、WebView2 编码探测与丝滑交互",
        timestamp: 45,
        part_outline: [
          { timestamp: 45, content: "AVC 优先探测、SegmentBase 兼容与 MP4 兜底" },
          { timestamp: 80, content: "三语双字幕独立时间轴、长按调速与 AI 投喂工作流" },
        ],
      },
    ],
  },
};

export const MOCK_CHAPTERS: ViewPointChapter[] = [
  { type: 2, from: 0, to: 15, content: "开场引入" },
  { type: 2, from: 15, to: 45, content: "代理与编解码探测" },
  { type: 2, from: 45, to: 120, content: "弹幕与评论区全功能" },
  { type: 2, from: 120, to: 180, content: "总结与打包" },
];

export const MOCK_VIDEOSHOT: VideoshotData = {
  img_x_len: 10,
  img_y_len: 10,
  img_x_size: 160,
  img_y_size: 90,
  image: [makeSvgCover("预览缩略图", "#1E293B", "#FB7299", "PREVIEW")],
  index: [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 120, 150],
};

export const MOCK_DANMAKU: DanmakuItem[] = [
  { id: "dm1", time: 0.8, mode: 1, fontSize: 25, color: 0xffffff, colorHex: "#FFFFFF", content: "第一！旗舰精装版质感直接拉满", ctime: now - 100, weight: 8 },
  { id: "dm2", time: 1.6, mode: 5, fontSize: 25, color: 0xfb7299, colorHex: "#FB7299", content: "暂停时弹幕终于彻底静止了！", ctime: now - 90, weight: 9 },
  { id: "dm3", time: 2.5, mode: 1, fontSize: 25, color: 0x00aeec, colorHex: "#00AEEC", content: "长按 → 可以 2 倍速，悬停控制栏丝滑弹出~", ctime: now - 80, weight: 7 },
  { id: "dm4", time: 4.0, mode: 1, fontSize: 25, color: 0xffffff, colorHex: "#FFFFFF", content: "支持多标签页 + 真全屏 + 小窗播放！", ctime: now - 70, weight: 8 },
  { id: "dm5", time: 6.8, mode: 1, fontSize: 25, color: 0xffd700, colorHex: "#FFD700", content: "剧透警告：这是一条会被默认屏蔽词过滤的弹幕", ctime: now - 60, weight: 5 },
  { id: "dm6", time: 9.0, mode: 4, fontSize: 25, color: 0x98fb98, colorHex: "#98FB98", content: "底部弹幕：F 真全屏 / W 网页全屏 / T 宽屏 / I 关灯 / P 画中画", ctime: now - 50, weight: 8 },
  { id: "dm7", time: 12.5, mode: 1, fontSize: 25, color: 0xffffff, colorHex: "#FFFFFF", content: "15秒处有空降助手标记的恰饭片段", ctime: now - 40, weight: 7 },
  { id: "dm8", time: 32.0, mode: 1, fontSize: 25, color: 0x00aeec, colorHex: "#00AEEC", content: "评论区的 GIF 动图和 IP 属地也全都回来啦", ctime: now - 30, weight: 8 },
  { id: "dm_m1", time: 1.0, mode: 1, fontSize: 25, color: 0xffffff, colorHex: "#FFFFFF", content: "念头通达", ctime: now - 25, weight: 9 },
  { id: "dm_m2", time: 1.4, mode: 1, fontSize: 25, color: 0xffffff, colorHex: "#FFFFFF", content: "念头通达！", ctime: now - 24, weight: 9 },
  { id: "dm_m3", time: 1.8, mode: 1, fontSize: 25, color: 0xfb7299, colorHex: "#FB7299", content: "念头通达", ctime: now - 23, weight: 9 },
  { id: "dm_m4", time: 2.2, mode: 1, fontSize: 25, color: 0xffffff, colorHex: "#FFFFFF", content: "念头通达念头通达", ctime: now - 22, weight: 9 },
  { id: "dm_m5", time: 2.7, mode: 1, fontSize: 25, color: 0xffffff, colorHex: "#FFFFFF", content: "念头通达~", ctime: now - 21, weight: 9 },
  { id: "dm_m6", time: 3.1, mode: 1, fontSize: 25, color: 0x00aeec, colorHex: "#00AEEC", content: "来了", ctime: now - 20, weight: 8 },
  { id: "dm_m7", time: 3.4, mode: 1, fontSize: 25, color: 0x00aeec, colorHex: "#00AEEC", content: "来了来了", ctime: now - 19, weight: 8 },
  { id: "dm_m8", time: 3.9, mode: 1, fontSize: 25, color: 0x00aeec, colorHex: "#00AEEC", content: "来了！", ctime: now - 18, weight: 8 },
];

export const MOCK_SPONSOR_SEGMENTS: SponsorSegment[] = [
  { uuid: "mock-sponsor-001", category: "sponsor", actionType: "skip", startTime: 15, endTime: 30 },
  { uuid: "mock-selfpromo-002", category: "selfpromo", actionType: "skip", startTime: 65, endTime: 78 },
  { uuid: "mock-interaction-003", category: "interaction", actionType: "skip", startTime: 110, endTime: 118 },
];

const MOCK_COMMENT_PIC = makeSvgCover("实机测试截图展示", "#0F172A", "#FB7299", "评论附图");
const MOCK_COMMENT_EMOTE = makeAvatar("赞", "#FB7299");

export const MOCK_RAW_TOP_COMMENTS: any[] = [
  {
    rpid: 999001,
    oid: 100001,
    mid: 99999,
    like: 1280,
    action: 0,
    ctime: now - 3000,
    rcount: 0,
    member: {
      mid: "99999",
      uname: "UP主商务小助手",
      avatar: makeAvatar("商", "#999999"),
      level_info: { current_level: 6 },
    },
    content: {
      message: "【置顶】点击下方蓝色链接领券下单同款外设，立减100元！",
      jump_url: {
        "https://mall.bilibili.com/detail.html?itemsId=123": { title: "点击领券下单" },
      },
    },
  },
  {
    rpid: 999002,
    oid: 100001,
    mid: 8801,
    like: 5420,
    action: 0,
    ctime: now - 2500,
    rcount: 1,
    reply_control: {
      location: "IP属地：北京",
      is_up_top: true,
    },
    up_action: { like: true },
    member: {
      mid: "8801",
      uname: "示例创作者",
      avatar: makeAvatar("示", "#FB7299"),
      level_info: { current_level: 6 },
      vip: { vipStatus: 1, vipType: 2, label: { text: "年度大会员" } },
    },
    content: {
      message: "【UP主勘误与补充】00:45 处关于 SegmentBase 大小写字段的说明已补充到简介，点击时间戳可以直接空降哦 [打call]",
      emote: {
        "[打call]": { id: 101, text: "[打call]", url: MOCK_COMMENT_EMOTE },
      },
    },
    replies: [],
  },
];

export const MOCK_RAW_COMMENTS: any[] = [
  {
    rpid: 10001,
    oid: 100001,
    mid: 5001,
    like: 3420,
    action: 0,
    ctime: now - 7200,
    rcount: 2,
    reply_control: {
      location: "IP属地：上海",
    },
    up_action: { like: true },
    member: {
      mid: "5001",
      uname: "Rustacean小张",
      avatar: makeAvatar("张", "#00AEEC"),
      level_info: { current_level: 6 },
      is_senior_member: 1,
      vip: { vipStatus: 1, vipType: 2, label: { text: "年度大会员" } },
      fans_detail: { medal_name: "演示牌", level: 12 },
    },
    content: {
      message: "本地 HTTP Range 代理配合大小写 SegmentBase 解析直接跑通！@示例创作者 看看这个 01:20 的附图 [doge]",
      pictures: [
        { img_src: MOCK_COMMENT_PIC, img_width: 640, img_height: 360 },
      ],
      emote: {
        "[doge]": { id: 102, text: "[doge]", url: makeAvatar("狗", "#F59E0B") },
      },
      members: [{ mid: "8801", uname: "示例创作者" }],
    },
    replies: [
      {
        rpid: 100011,
        oid: 100001,
        mid: 5002,
        like: 215,
        action: 0,
        ctime: now - 6000,
        rcount: 0,
        reply_control: { location: "IP属地：广东" },
        member: {
          mid: "5002",
          uname: "前端老司机",
          avatar: makeAvatar("前", "#FB7299"),
          level_info: { current_level: 5 },
        },
        content: {
          message: "而且现在图片和 GIF 全部走本地 /img 防盗链代理，再也不会 403 裂图了！",
        },
      },
      {
        rpid: 100012,
        oid: 100001,
        mid: 8801,
        like: 418,
        action: 0,
        ctime: now - 5400,
        rcount: 0,
        reply_control: { location: "IP属地：北京" },
        member: {
          mid: "8801",
          uname: "示例创作者",
          avatar: makeAvatar("示", "#FB7299"),
          level_info: { current_level: 6 },
        },
        content: {
          message: "感谢实测反馈！WebView2 默认优先 AVC，如果遇到 HEVC 会自动探测切换。",
        },
      },
    ],
  },
  {
    rpid: 10002,
    oid: 100001,
    mid: 5003,
    like: 1580,
    action: 0,
    ctime: now - 14400,
    rcount: 1,
    reply_control: { location: "IP属地：浙江" },
    member: {
      mid: "5003",
      uname: "B站十年老用户",
      avatar: makeAvatar("十", "#8B5CF6"),
      level_info: { current_level: 6 },
    },
    content: {
      message: "商单置顶被干掉了，但 UP 主的勘误置顶好好留着，这过滤精度真的绝了。",
    },
    replies: [
      {
        rpid: 100021,
        oid: 100001,
        mid: 5004,
        like: 96,
        action: 0,
        ctime: now - 12000,
        rcount: 0,
        reply_control: { location: "IP属地：四川" },
        member: {
          mid: "5004",
          uname: "暗夜模式爱好者",
          avatar: makeAvatar("暗", "#059669"),
          level_info: { current_level: 4 },
        },
        content: {
          message: "多标签页 + 控制栏全悬停弹出，真的有官网内味了！",
        },
      },
    ],
  },
];

export const MOCK_DYNAMIC_ITEMS: DynamicItem[] = [
  {
    id_str: "dyn-001",
    type: "DYNAMIC_TYPE_DRAW",
    basic: { comment_id_str: "100001", comment_type: 11 },
    modules: {
      module_author: {
        mid: 8801,
        name: "示例创作者",
        face: makeAvatar("示", "#FB7299"),
        pub_time: "2小时前",
        pub_ts: now - 7200,
      },
      module_dynamic: {
        desc: { text: "BiliPure PC 旗舰版正在火热打磨中，来看看全新真全屏、悬停控制栏与无广告评论区！" },
        major: {
          type: "MAJOR_TYPE_DRAW",
          draw: {
            items: [{ src: MOCK_COMMENT_PIC, width: 640, height: 360 }],
          },
        },
      },
      module_stat: { comment: { count: 42 }, forward: { count: 15 }, like: { count: 380 } },
    },
  },
  {
    id_str: "dyn-ad-goods",
    type: "DYNAMIC_TYPE_WORD",
    modules: {
      module_author: { mid: 9999, name: "带货测试号", face: makeAvatar("货", "#999"), pub_time: "3小时前", pub_ts: now - 10800 },
      module_dynamic: {
        desc: { text: "【带货动态】点击购买优惠好物" },
        additional: { type: "ADDITIONAL_TYPE_GOODS", goods: { items: [{ name: "测试商品" }] } },
      } as any,
    },
  },
  {
    id_str: "dyn-002",
    type: "DYNAMIC_TYPE_AV",
    basic: { comment_id_str: "100002", comment_type: 1 },
    modules: {
      module_author: {
        mid: 8802,
        name: "硬核科学社",
        face: makeAvatar("科", "#00AEEC"),
        pub_time: "5小时前",
        pub_ts: now - 18000,
      },
      module_dynamic: {
        desc: { text: "新片上线！带大家走进 2nm 极紫外光刻机的微观物理学。" },
        major: {
          type: "MAJOR_TYPE_ARCHIVE",
          archive: {
            aid: "100002",
            bvid: "BV1Xy411p7Qm",
            title: "【深度纪录】人类是怎么一步步制造出 2nm 光刻机的？物理极限解析",
            cover: MOCK_RAW_HOME_FEED[2].pic,
            duration_text: "30:40",
            stat: { play: "126.5万", danmaku: "8940" },
          },
        },
      },
      module_stat: { comment: { count: 320 }, forward: { count: 88 }, like: { count: 9500 } },
    },
  },
  {
    id_str: "dyn-pgc-001",
    type: "DYNAMIC_TYPE_PGC_UNION",
    basic: { comment_id_str: "100003", comment_type: 1 },
    modules: {
      module_author: {
        mid: 0,
        name: "绿色星球 4K 纪录片",
        face: makeAvatar("纪", "#16A34A"),
        pub_time: "43分钟前",
        pub_ts: now - 2580,
        type: "AUTHOR_TYPE_PGC",
        jump_url: "https://www.bilibili.com/bangumi/play/ep345678",
      },
      module_dynamic: {
        desc: { text: "单挑荒野 / 绿色星球新篇章已上线，欢迎点击观看 4K 超清纪录片！" },
        major: {
          type: "MAJOR_TYPE_PGC",
          pgc: {
            season_id: 41234,
            epid: 345678,
            title: "单挑荒野：火之章 · 第1集 极限生存开启",
            show_title: "第1集 极限生存开启",
            cover: makeSvgCover("单挑荒野：火之章", "#7C2D12", "#EA580C", "纪录片"),
            jump_url: "https://www.bilibili.com/bangumi/play/ep345678",
            sub_type: 3,
            badge: { text: "纪录片", bg_color: "#FB7299" },
            stat: { play: "48.2万", danmaku: "3620" },
          },
        },
      },
      module_stat: { comment: { count: 68 }, forward: { count: 12 }, like: { count: 550 } },
    },
  },
];

function makePosterCover(title: string, c1: string, c2: string, badge: string): string {
  const safeT = title.replace(/[<>&"]/g, "").slice(0, 12);
  const safeB = badge.replace(/[<>&"]/g, "");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="480" viewBox="0 0 360 480">
  <defs>
    <linearGradient id="pg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${c1}"/>
      <stop offset="100%" stop-color="${c2}"/>
    </linearGradient>
  </defs>
  <rect width="360" height="480" fill="url(#pg)"/>
  <circle cx="300" cy="80" r="70" fill="rgba(255,255,255,0.08)"/>
  <circle cx="60" cy="400" r="95" fill="rgba(0,0,0,0.16)"/>
  <rect x="20" y="20" rx="8" ry="8" width="90" height="28" fill="rgba(251,114,153,0.9)"/>
  <text x="65" y="39" font-family="sans-serif" font-size="13" font-weight="bold" fill="#ffffff" text-anchor="middle">${safeB}</text>
  <text x="180" y="250" font-family="sans-serif" font-size="24" font-weight="bold" fill="#ffffff" text-anchor="middle">${safeT}</text>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const MOCK_PGC_FOLLOW_ANIME: PgcCardItem[] = [
  {
    seasonId: 40001,
    epId: 700001,
    title: "孤独摇滚！",
    cover: makePosterCover("孤独摇滚！", "#9D174D", "#FB7299", "追番中"),
    badge: "独家",
    indexShow: "全12话",
    progress: "看到第 6 话 08:21",
    score: "9.9",
  },
  {
    seasonId: 28747,
    title: "凡人修仙传",
    cover: makePosterCover("凡人修仙传", "#1E3A8A", "#0EA5E9", "连载中"),
    badge: "出品",
    indexShow: "更新至第204话",
    progress: "看到第 167 话 12:04",
    score: "9.7",
  },
];

export const MOCK_PGC_FOLLOW_CINEMA: PgcCardItem[] = [
  {
    seasonId: 48001,
    title: "剧场版 咒术回战 0",
    cover: makePosterCover("剧场版 咒术回战 0", "#312E81", "#6D28D9", "电影"),
    badge: "大会员",
    indexShow: "全1话",
    progress: "看到 42:15",
    score: "8.8",
  },
  {
    seasonId: 24053,
    title: "非自然死亡",
    cover: makePosterCover("非自然死亡", "#0F172A", "#334155", "日剧"),
    badge: "大会员",
    indexShow: "全10集",
    progress: "看到第 4 集",
    score: "9.9",
  },
];

export const MOCK_PGC_INDEX_MAP: Record<number, PgcCardItem[]> = {
  1: [
    {
      seasonId: 40001,
      epId: 700001,
      title: "孤独摇滚！",
      cover: makePosterCover("孤独摇滚！", "#BE185D", "#FB7299", "番剧"),
      badge: "独家",
      indexShow: "全12话",
      order: "1200万追番",
      score: "9.9",
    },
    {
      seasonId: 47836,
      title: "鬼灭之刃 柱训练篇",
      cover: makePosterCover("鬼灭之刃 柱训练篇", "#7F1D1D", "#DC2626", "番剧"),
      badge: "大会员",
      indexShow: "全8话",
      order: "1770万追番",
      score: "9.7",
    },
    {
      seasonId: 41002,
      title: "葬送的芙莉莲",
      cover: makePosterCover("葬送的芙莉莲", "#065F46", "#10B981", "番剧"),
      badge: "高分",
      indexShow: "全28话",
      order: "1560万追番",
      score: "9.9",
    },
    {
      seasonId: 41003,
      title: "轻音少女",
      cover: makePosterCover("轻音少女", "#B45309", "#F59E0B", "经典"),
      badge: "限免",
      indexShow: "全14话",
      order: "980万追番",
      score: "9.8",
    },
  ],
  4: [
    {
      seasonId: 28747,
      title: "凡人修仙传",
      cover: makePosterCover("凡人修仙传", "#1D4ED8", "#0EA5E9", "国创"),
      badge: "出品",
      indexShow: "更新至第204话",
      order: "1820万追番",
      score: "9.7",
    },
    {
      seasonId: 42002,
      title: "时光代理人",
      cover: makePosterCover("时光代理人", "#0F172A", "#00AEEC", "国创"),
      badge: "出品",
      indexShow: "全12话",
      order: "1100万追番",
      score: "9.8",
    },
    {
      seasonId: 42003,
      title: "中国奇谭",
      cover: makePosterCover("中国奇谭", "#7C2D12", "#EA580C", "国创"),
      badge: "独播",
      indexShow: "全8话",
      order: "1340万追番",
      score: "9.8",
    },
  ],
  2: [
    {
      seasonId: 48001,
      title: "剧场版 咒术回战 0",
      cover: makePosterCover("剧场版 咒术回战 0", "#312E81", "#7C3AED", "电影"),
      badge: "大会员",
      indexShow: "全1话",
      order: "1341万追剧",
      score: "8.8",
    },
    {
      seasonId: 48002,
      title: "铃芽之旅",
      cover: makePosterCover("铃芽之旅", "#0369A1", "#38BDF8", "电影"),
      badge: "高分",
      indexShow: "全1话",
      order: "890万追剧",
      score: "9.2",
    },
  ],
  5: [
    {
      seasonId: 24053,
      title: "非自然死亡",
      cover: makePosterCover("非自然死亡", "#1E293B", "#475569", "电视剧"),
      badge: "大会员",
      indexShow: "全10集",
      order: "387万追剧",
      score: "9.9",
    },
    {
      seasonId: 24054,
      title: "孤独的美食家",
      cover: makePosterCover("孤独的美食家", "#9A3412", "#F97316", "电视剧"),
      badge: "下饭",
      indexShow: "全12集",
      order: "410万追剧",
      score: "9.8",
    },
  ],
  3: [
    {
      seasonId: 104938,
      title: "绿色星球 4K",
      cover: makePosterCover("绿色星球 4K", "#14532D", "#16A34A", "纪录片"),
      badge: "独家",
      indexShow: "全5集",
      order: "520万追剧",
      score: "9.9",
    },
    {
      seasonId: 104939,
      title: "守护解放西",
      cover: makePosterCover("守护解放西", "#1E3A8A", "#2563EB", "纪录片"),
      badge: "出品",
      indexShow: "全10集",
      order: "839万追剧",
      score: "9.7",
    },
  ],
  7: [
    {
      seasonId: 318350,
      title: "2026最美的夜 bilibili跨年晚会",
      cover: makePosterCover("2026最美的夜", "#581C87", "#DB2777", "晚会综艺"),
      badge: "限时免费",
      indexShow: "完整回放",
      order: "853万追剧",
      score: "9.6",
    },
    {
      seasonId: 318351,
      title: "守护解放西 · 特别企划",
      cover: makePosterCover("非正式会谈", "#0F766E", "#14B8A6", "综艺"),
      badge: "出品",
      indexShow: "全12期",
      order: "310万追剧",
      score: "9.5",
    },
  ],
};

export const MOCK_WATCH_LATER_ITEMS: VideoCardItem[] = [
  {
    bvid: "BV1Xy411p7Qm",
    aid: 100002,
    cid: 200002,
    title: "【深度纪录】人类是怎么一步步制造出 2nm 光刻机的？物理极限解析",
    pic: makeSvgCover("2nm 光刻机物理极限", "#0F172A", "#334155", "知识 · 科学"),
    duration: 1840,
    pubdate: now - 3600 * 8,
    owner: { mid: 8802, name: "硬核科学社", face: makeAvatar("科", "#00AEEC") },
    stat: { view: 1265000, danmaku: 8940, like: 95000 },
    progress: 0,
  },
  {
    bvid: "BV1Mn4y1d7Ab",
    aid: 100003,
    cid: 200003,
    title: "【高燃混剪】四月是你的谎言 × 孤独摇滚：重拾乐器那一刻的感动",
    pic: makeSvgCover("高燃动画混剪", "#BE185D", "#FB7299", "动画 · MAD"),
    duration: 274,
    pubdate: now - 3600 * 14,
    owner: { mid: 8803, name: "夜樱剪辑室", face: makeAvatar("樱", "#EC4899") },
    stat: { view: 682000, danmaku: 4510, like: 61000 },
    progress: -1,
  },
  {
    bvid: "BV1Kp421R7Lc",
    aid: 100004,
    cid: 200004,
    title: "只狼无伤速通世界纪录解析：每一帧都是精确到毫秒的肌肉记忆",
    pic: makeSvgCover("只狼无伤速通解析", "#7F1D1D", "#B91C1C", "游戏 · 攻略"),
    duration: 930,
    pubdate: now - 86400,
    owner: { mid: 8804, name: "苇名剑圣研究院", face: makeAvatar("剑", "#EF4444") },
    stat: { view: 534000, danmaku: 2790, like: 44100 },
    progress: 900,
  },
  {
    bvid: "BV1Tz421B7Wq",
    aid: 100005,
    cid: 200005,
    title: "【鬼畜全明星】当全村人都在用 Vim 写代码时的离谱交响曲",
    pic: makeSvgCover("Vim 鬼畜交响曲", "#4C1D95", "#8B5CF6", "鬼畜 · 调教"),
    duration: 196,
    pubdate: now - 86400 * 2,
    owner: { mid: 8805, name: "音MAD老法师", face: makeAvatar("音", "#8B5CF6") },
    stat: { view: 912000, danmaku: 12300, like: 88300 },
    progress: 12,
  },
];
