export type SettingsGroupId = "general" | "playback" | "ai" | "clean" | "system";

export type SettingsSectionId =
  | "appearance"
  | "layout"
  | "shortcuts"
  | "player"
  | "sponsor"
  | "ai-feed"
  | "ai-translate"
  | "danmaku-block"
  | "home-block"
  | "content-filter"
  | "cache-backup"
  | "update"
  | "about";

export interface SettingsMenuItem {
  id: SettingsSectionId;
  label: string;
  desc: string;
  keywords: string[];
}

export interface SettingsMenuGroup {
  id: SettingsGroupId;
  label: string;
  items: SettingsMenuItem[];
}

export const SETTINGS_MENU_GROUPS: SettingsMenuGroup[] = [
  {
    id: "general",
    label: "通用与外观",
    items: [
      {
        id: "appearance",
        label: "外观与窗口行为",
        desc: "深浅色主题、10 套强调色与关闭行为",
        keywords: ["主题", "深色", "浅色", "颜色", "樱粉", "强调色", "托盘", "关闭", "悬停预览", "云端历史", "剪贴板", "链接", "b23.tv", "命令面板"],
      },
      {
        id: "layout",
        label: "界面与个性化布局",
        desc: "自定义顶栏、左侧栏、个人中心与播放器底栏排序及显隐",
        keywords: ["布局", "排序", "顶栏", "侧边栏", "紧凑", "个人中心", "密度", "网格", "底栏", "工具栏"],
      },
      {
        id: "shortcuts",
        label: "个性化快捷方式",
        desc: "创建左侧栏与全局热键快捷入口，直达页面、UP 主、搜索或视频",
        keywords: ["快捷方式", "快捷键", "热键", "自定义", "直达", "书签", "侧边栏"],
      },
    ],
  },
  {
    id: "playback",
    label: "播放与体验",
    items: [
      {
        id: "player",
        label: "播放与解码偏好",
        desc: "默认画质、视频编码、音质、倍速与跨标签自动小窗",
        keywords: ["画质", "4K", "1080P", "编码", "AVC", "HEVC", "AV1", "音质", "倍速", "续播", "连播", "循环", "小窗", "片头片尾"],
      },
      {
        id: "sponsor",
        label: "恰饭片段跳过",
        desc: "SponsorBlock 社区源、弹幕空降识别与 AI 智能识广",
        keywords: ["恰饭", "广告", "跳过", "SponsorBlock", "空降", "氛围", "章节", "AI识广", "bsbsb"],
      },
    ],
  },
  {
    id: "ai",
    label: "AI 增强能力",
    items: [
      {
        id: "ai-feed",
        label: "本地 AI 投喂设置",
        desc: "配置本地导出目录、目标 AI 客户端预设与默认投喂模式",
        keywords: ["AI", "投喂", "摘要", "总结", "玩梗", "目录", "预设", "Claude", "Codex", "Gemini", "Cursor"],
      },
      {
        id: "ai-translate",
        label: "AI 接口配置",
        desc: "统一配置 OpenAI 兼容接口（伴读 / 翻译 / 识广共用，DPAPI 本地加密）与功能开关",
        keywords: [
          "翻译",
          "字幕",
          "伴读",
          "总结",
          "追问",
          "识广",
          "Token",
          "开关",
          "API",
          "Key",
          "BaseURL",
          "模型",
          "DeepSeek",
          "OpenAI",
          "Qwen",
          "Ollama",
          "DPAPI",
        ],
      },
    ],
  },
  {
    id: "clean",
    label: "纯净与屏蔽",
    items: [
      {
        id: "danmaku-block",
        label: "弹幕与评论屏蔽",
        desc: "管理关键词与正则表达式过滤规则",
        keywords: ["弹幕", "评论", "屏蔽", "正则", "关键词", "过滤"],
      },
      {
        id: "home-block",
        label: "首页屏蔽与举报",
        desc: "查看和管理已标记不感兴趣视频、已屏蔽 UP 主与举报记录",
        keywords: ["首页", "推荐", "不感兴趣", "拉黑", "UP主", "举报"],
      },
      {
        id: "content-filter",
        label: "纯净信息流与专注模式",
        desc: "标题规则过滤、时长筛选、规则导入导出与 Alt+F 专注学习模式",
        keywords: ["纯净", "信息流", "专注", "学习", "Alt+F", "时长", "导入", "导出", "规则"],
      },
    ],
  },
  {
    id: "system",
    label: "数据与关于",
    items: [
      {
        id: "cache-backup",
        label: "缓存与本地备份",
        desc: "查看后端缓存命中率、清理缓存与导出/导入本地配置文件",
        keywords: ["缓存", "清理", "命中率", "备份", "导出", "导入", "恢复", "限流"],
      },
      {
        id: "update",
        label: "版本更新",
        desc: "手动检查 GitHub Releases 最新版本、查看更新日志与一键热更新",
        keywords: ["更新", "版本", "热更新", "升级", "GitHub", "Release", "下载", "新版本"],
      },
      {
        id: "about",
        label: "关于与排障",
        desc: "查看版本号、FFmpeg 环境状态、反馈 Bug 与导出脱敏诊断报告",
        keywords: ["关于", "版本", "FFmpeg", "诊断", "反馈", "Bug", "GitHub", "建议", "排障", "代理", "网络"],
      },
    ],
  },
];

export const ALL_SETTINGS_SECTION_IDS: SettingsSectionId[] = SETTINGS_MENU_GROUPS.flatMap((g) =>
  g.items.map((item) => item.id)
);

export function normalizeSettingsSectionId(raw?: string): SettingsSectionId {
  if (raw && ALL_SETTINGS_SECTION_IDS.includes(raw as SettingsSectionId)) {
    return raw as SettingsSectionId;
  }
  return "appearance";
}

export function findSettingsGroupBySection(sectionId: SettingsSectionId): SettingsMenuGroup {
  return (
    SETTINGS_MENU_GROUPS.find((g) => g.items.some((item) => item.id === sectionId)) ||
    SETTINGS_MENU_GROUPS[0]
  );
}

export function findSettingsItemBySection(sectionId: SettingsSectionId): SettingsMenuItem {
  for (const g of SETTINGS_MENU_GROUPS) {
    const found = g.items.find((item) => item.id === sectionId);
    if (found) return found;
  }
  return SETTINGS_MENU_GROUPS[0].items[0];
}

export function filterSettingsMenuGroups(query: string): SettingsMenuGroup[] {
  const q = query.trim().toLowerCase();
  if (!q) return SETTINGS_MENU_GROUPS;
  return SETTINGS_MENU_GROUPS.map((group) => {
    const groupHit = group.label.toLowerCase().includes(q);
    if (groupHit) return group;
    const matchedItems = group.items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.desc.toLowerCase().includes(q) ||
        item.keywords.some((kw) => kw.toLowerCase().includes(q))
    );
    return { ...group, items: matchedItems };
  }).filter((g) => g.items.length > 0);
}
