//! 项目身份与 Bilibili 上游协议集中常量模块
//! 将易与上游同步冲突的仓库标识、应用标识符与常用协议参数统一收口管理。

/// 开源仓库 slug（用于 Releases 更新检查与 Issues 反馈链接白名单）
pub const APP_REPO_SLUG: &str = "W0520/BiliPure-PC";

/// Tauri 应用标识符（须与 tauri.conf.json 中 identifier 保持一致）
pub const APP_IDENTIFIER: &str = "com.bilipure.pc";

/// GitHub Releases 相关官方入口
pub const GITHUB_LATEST_API_URL: &str =
    "https://api.github.com/repos/W0520/BiliPure-PC/releases/latest";
pub const GITHUB_WEB_LATEST_URL: &str = "https://github.com/W0520/BiliPure-PC/releases/latest";
pub const GITHUB_RELEASES_PAGE_URL: &str = "https://github.com/W0520/BiliPure-PC/releases";
pub const GITHUB_ISSUES_PATH_PREFIX: &str = "/W0520/BiliPure-PC/issues";

/// 常用 Bilibili 请求头与站点基地址
pub const BILI_WEB_ORIGIN: &str = "https://www.bilibili.com";
pub const BILI_WEB_REFERER: &str = "https://www.bilibili.com/";
pub const BILI_LIVE_ORIGIN: &str = "https://live.bilibili.com";
pub const BILI_LIVE_REFERER: &str = "https://live.bilibili.com/";
