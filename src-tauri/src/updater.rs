//! GitHub Releases 版本检查与一键热更新模块
//! 安全原则：
//! - 支持手动检查与可选的启动时轻量版本自检（默认开启，仅提示发现新版本，可在设置中随时关闭）；
//! - 绝不后台静默下载、强制安装或上传任何遥测信息；
//! - 下载链接与重定向链严格限制在官方 GitHub Release 域名白名单内；
//! - 下载完成后校验 ZIP/EXE 魔数与大小上限，再交由临时脚本替换并重启。

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::fs::{self, File};
use std::io::Write;
use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

const GITHUB_LATEST_API: &str = crate::bili_protocol::GITHUB_LATEST_API_URL;
const GITHUB_WEB_LATEST_URL: &str = crate::bili_protocol::GITHUB_WEB_LATEST_URL;
const DEFAULT_RELEASES_PAGE: &str = crate::bili_protocol::GITHUB_RELEASES_PAGE_URL;
const MAX_DOWNLOAD_BYTES: u64 = 120 * 1024 * 1024; // 120 MB
const MAX_REDIRECT_HOPS: usize = 5;

const ALLOWED_REDIRECT_HOSTS: &[&str] = &[
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "github-releases.githubusercontent.com",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_name: String,
    pub release_notes: String,
    pub published_at: String,
    pub release_url: String,
    pub asset_name: Option<String>,
    pub asset_size: Option<u64>,
    pub download_url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub stage: String, // "downloading" | "verifying" | "applying" | "done" | "error"
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: f64,
    pub message: String,
}

#[derive(Debug, Deserialize)]
struct GithubReleaseDto {
    tag_name: Option<String>,
    name: Option<String>,
    body: Option<String>,
    published_at: Option<String>,
    html_url: Option<String>,
    #[serde(default)]
    assets: Vec<GithubAssetDto>,
}

#[derive(Debug, Deserialize)]
struct GithubAssetDto {
    name: String,
    size: u64,
    browser_download_url: String,
}

fn parse_semver_tuple(raw: &str) -> (u64, u64, u64) {
    let cleaned = raw
        .trim()
        .trim_start_matches('v')
        .trim_start_matches('V');
    let core = cleaned.split(['-', '+']).next().unwrap_or(cleaned);
    let mut parts = core.split('.');
    let major = parts
        .next()
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);
    let minor = parts
        .next()
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);
    let patch = parts
        .next()
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);
    (major, minor, patch)
}

/// 比较当前版本与最新版本（忽略 v 前缀与预发布后缀）
pub fn compare_semver(current: &str, latest: &str) -> Ordering {
    parse_semver_tuple(current).cmp(&parse_semver_tuple(latest))
}

/// 校验 GitHub Release 资产下载地址白名单
pub fn validate_release_asset_url(raw: &str) -> Result<reqwest::Url, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2000 {
        return Err("下载地址不合法".to_string());
    }
    if trimmed.chars().any(|c| matches!(c, '\r' | '\n' | '\0')) {
        return Err("下载地址包含非法控制字符".to_string());
    }
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| "下载地址格式不合法".to_string())?;
    if parsed.scheme() != "https" {
        return Err("仅允许 HTTPS 下载地址".to_string());
    }
    if parsed.host_str() != Some("github.com") {
        return Err("仅允许从 github.com 下载官方发布包".to_string());
    }
    let path = parsed.path();
    if !path.starts_with("/W0520/BiliPure-PC/releases/download/") || path.contains("..") {
        return Err("仅允许下载 W0520/BiliPure-PC 官方 Release 资产".to_string());
    }
    Ok(parsed)
}

/// 校验 GitHub Releases 浏览器页面地址白名单
pub fn validate_release_page_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2000 {
        return Err("发布页链接不合法".to_string());
    }
    if trimmed.chars().any(|c| matches!(c, '\r' | '\n' | '\0')) {
        return Err("发布页链接包含非法控制字符".to_string());
    }
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| "发布页链接格式不合法".to_string())?;
    if parsed.scheme() != "https" {
        return Err("仅允许 HTTPS 协议的发布页链接".to_string());
    }
    if parsed.host_str() != Some("github.com") {
        return Err("仅允许打开 github.com 的发布页链接".to_string());
    }
    let path = parsed.path();
    if path != "/W0520/BiliPure-PC/releases"
        && !path.starts_with("/W0520/BiliPure-PC/releases/")
    {
        return Err("仅允许打开本项目 Releases 页面".to_string());
    }
    Ok(parsed.to_string())
}

/// 使用系统默认浏览器打开经过白名单校验的 Release 页面
pub fn open_release_url(raw: &str) -> Result<(), String> {
    let safe_url = validate_release_page_url(raw)?;
    #[cfg(target_os = "windows")]
    {
        use std::ffi::c_void;
        use std::os::windows::ffi::OsStrExt;
        use std::ptr;

        #[link(name = "shell32")]
        extern "system" {
            fn ShellExecuteW(
                hwnd: *mut c_void,
                lp_operation: *const u16,
                lp_file: *const u16,
                lp_parameters: *const u16,
                lp_directory: *const u16,
                n_show_cmd: i32,
            ) -> isize;
        }

        const SW_SHOWNORMAL: i32 = 1;
        let op: Vec<u16> = std::ffi::OsStr::new("open")
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let target: Vec<u16> = std::ffi::OsStr::new(&safe_url)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        let code = unsafe {
            ShellExecuteW(
                ptr::null_mut(),
                op.as_ptr(),
                target.as_ptr(),
                ptr::null(),
                ptr::null(),
                SW_SHOWNORMAL,
            )
        };
        if code <= 32 {
            return Err(format!("打开系统默认浏览器失败 (ShellExecuteW={code})"));
        }
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = safe_url;
        Err("当前系统暂不支持直接打开外部浏览器".to_string())
    }
}

/// 判断 Release 资产文件名是否为安装器/安装包（避免热更新误将安装器覆盖为主程序）
fn is_installer_asset_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.contains("-setup.exe")
        || lower.contains("_setup.exe")
        || lower.contains("installer")
        || lower.contains(".msi")
        || lower.contains("bundle")
}

fn pick_best_asset(assets: &[GithubAssetDto]) -> Option<&GithubAssetDto> {
    assets
        .iter()
        .find(|a| {
            let lower = a.name.to_ascii_lowercase();
            lower.starts_with("bilipure-pc-") && lower.ends_with("-win64-portable.zip")
        })
        .or_else(|| {
            assets.iter().find(|a| {
                let lower = a.name.to_ascii_lowercase();
                lower.ends_with(".zip")
                    && !lower.contains("arm64")
                    && !lower.contains("mac")
                    && !lower.contains("linux")
                    && !is_installer_asset_name(&a.name)
            })
        })
        .or_else(|| {
            assets.iter().find(|a| {
                let lower = a.name.to_ascii_lowercase();
                lower.ends_with(".exe") && !is_installer_asset_name(&a.name)
            })
        })
}

#[cfg(target_os = "windows")]
fn detect_windows_system_proxy() -> Option<String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let output = std::process::Command::new("reg")
        .args([
            "query",
            r"HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings",
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let mut proxy_enabled = false;
    let mut proxy_server: Option<String> = None;

    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("ProxyEnable") {
            if let Some(val) = trimmed.split_whitespace().last() {
                proxy_enabled = val == "0x1" || val == "1";
            }
        } else if trimmed.starts_with("ProxyServer") {
            let parts: Vec<&str> = trimmed.split_whitespace().collect();
            if parts.len() >= 3 {
                proxy_server = Some(parts[2..].join(" "));
            }
        }
    }

    if !proxy_enabled {
        return None;
    }
    let raw = proxy_server?.trim().to_string();
    if raw.is_empty() {
        return None;
    }
    // 处理形如 "http=127.0.0.1:7890;https=127.0.0.1:7890" 的多协议代理格式
    let candidate = if raw.contains('=') {
        raw.split(';')
            .find_map(|entry| {
                let (k, v) = entry.split_once('=')?;
                if k.trim().eq_ignore_ascii_case("https") {
                    Some(v.trim().to_string())
                } else {
                    None
                }
            })
            .or_else(|| {
                raw.split(';').find_map(|entry| {
                    let (k, v) = entry.split_once('=')?;
                    if k.trim().eq_ignore_ascii_case("http") {
                        Some(v.trim().to_string())
                    } else {
                        None
                    }
                })
            })
            .unwrap_or_default()
    } else {
        raw
    };
    if candidate.is_empty() {
        return None;
    }
    if candidate.contains("://") {
        Some(candidate)
    } else {
        Some(format!("http://{candidate}"))
    }
}

#[cfg(not(target_os = "windows"))]
fn detect_windows_system_proxy() -> Option<String> {
    None
}

fn build_http_client(
    current_version: &str,
    timeout_secs: u64,
    redirect_policy: Option<reqwest::redirect::Policy>,
) -> Result<reqwest::Client, String> {
    let ua = format!("BiliPure-PC/{current_version}");
    let mut builder = reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .user_agent(ua);
    if let Some(policy) = redirect_policy {
        builder = builder.redirect(policy);
    }
    if let Some(proxy_url) = detect_windows_system_proxy() {
        if let Ok(proxy) = reqwest::Proxy::all(&proxy_url) {
            builder = builder.proxy(proxy);
        }
    }
    builder
        .build()
        .map_err(|e| format!("初始化网络客户端失败: {e}"))
}

/// 显式禁用系统代理的直连客户端（系统代理连接/超时失败时兜底重试）
fn build_direct_http_client(
    current_version: &str,
    timeout_secs: u64,
    redirect_policy: Option<reqwest::redirect::Policy>,
) -> Result<reqwest::Client, String> {
    let ua = format!("BiliPure-PC/{current_version}");
    let mut builder = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(timeout_secs))
        .user_agent(ua);
    if let Some(policy) = redirect_policy {
        builder = builder.redirect(policy);
    }
    builder
        .build()
        .map_err(|e| format!("初始化直连网络客户端失败: {e}"))
}

fn is_connect_or_timeout_error(err: &reqwest::Error) -> bool {
    err.is_connect() || err.is_timeout()
}

fn build_update_redirect_policy() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= MAX_REDIRECT_HOPS {
            return attempt.error("下载重定向次数超过上限");
        }
        let next = attempt.url();
        if next.scheme() != "https" {
            return attempt.error("拒绝非 HTTPS 下载重定向");
        }
        let host = next.host_str().unwrap_or("");
        if !ALLOWED_REDIRECT_HOSTS
            .iter()
            .any(|allowed| allowed.eq_ignore_ascii_case(host))
        {
            let err_msg = format!("拒绝重定向至未授权域名: {host}");
            return attempt.error(err_msg);
        }
        attempt.follow()
    })
}

fn parse_web_latest_tag_from_json(body: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(body).ok()?;
    let tag = v.get("tag_name")?.as_str()?.trim();
    if tag.is_empty() {
        None
    } else {
        Some(tag.to_string())
    }
}

fn parse_web_latest_tag_from_url(url_str: &str) -> Option<String> {
    let idx = url_str.find("/releases/tag/")?;
    let tail = &url_str[idx + "/releases/tag/".len()..];
    let tag = tail.split(['?', '#', '/']).next()?.trim();
    if tag.is_empty() {
        None
    } else {
        Some(tag.to_string())
    }
}

async fn check_github_web_latest_fallback(
    client: &reqwest::Client,
    current_version: &str,
) -> Result<UpdateCheckResult, String> {
    let resp = match client
        .get(GITHUB_WEB_LATEST_URL)
        .header("Accept", "application/json")
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) if is_connect_or_timeout_error(&e) => {
            let direct_client = build_direct_http_client(current_version, 10, None)?;
            direct_client
                .get(GITHUB_WEB_LATEST_URL)
                .header("Accept", "application/json")
                .send()
                .await
                .map_err(|e2| format!("连接 GitHub Releases 备用通道失败：{e}；直连重试失败：{e2}"))?
        }
        Err(e) => return Err(format!("连接 GitHub Releases 备用通道失败：{e}")),
    };

    let final_url = resp.url().to_string();
    if !resp.status().is_success() {
        return Err(format!("GitHub Releases 备用通道返回异常：HTTP {}", resp.status()));
    }

    let body = resp
        .text()
        .await
        .map_err(|e| format!("读取备用版本信息失败：{e}"))?;

    let tag_raw = parse_web_latest_tag_from_json(&body)
        .or_else(|| parse_web_latest_tag_from_url(&final_url))
        .ok_or_else(|| "未能从 GitHub Releases 备用通道解析最新版本号".to_string())?;

    let latest_clean = tag_raw
        .trim()
        .trim_start_matches('v')
        .trim_start_matches('V')
        .to_string();
    let tag_prefixed = if tag_raw.starts_with('v') || tag_raw.starts_with('V') {
        tag_raw.trim().to_string()
    } else {
        format!("v{latest_clean}")
    };

    let has_update = compare_semver(current_version, &latest_clean) == Ordering::Less;
    let release_url = format!("https://github.com/W0520/BiliPure-PC/releases/tag/{tag_prefixed}");
    let asset_name = format!("BiliPure-PC-{tag_prefixed}-win64-portable.zip");
    let download_url = format!(
        "https://github.com/W0520/BiliPure-PC/releases/download/{tag_prefixed}/{asset_name}"
    );
    let safe_download_url = validate_release_asset_url(&download_url)
        .ok()
        .map(|u| u.to_string());
    let safe_release_url = validate_release_page_url(&release_url)
        .unwrap_or_else(|_| DEFAULT_RELEASES_PAGE.to_string());

    Ok(UpdateCheckResult {
        current_version: current_version.trim().trim_start_matches('v').to_string(),
        latest_version: latest_clean,
        has_update,
        release_name: format!("BiliPure PC {tag_prefixed}"),
        release_notes: "已通过 GitHub Releases 官方直连通道核验最新版本，可点击下方按钮查看完整说明或一键热更新。".to_string(),
        published_at: String::new(),
        release_url: safe_release_url,
        asset_name: Some(asset_name),
        asset_size: None,
        download_url: safe_download_url,
    })
}

/// 手动查询 GitHub Releases 最新版本（主 API + 官方 Web Releases 直连兜底）
pub async fn check_github_update(current_version: &str) -> Result<UpdateCheckResult, String> {
    let api_client = build_http_client(current_version, 8, None)?;

    let primary_resp = match api_client
        .get(GITHUB_LATEST_API)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
    {
        Ok(r) => Ok(r),
        Err(e) if is_connect_or_timeout_error(&e) => match build_direct_http_client(current_version, 8, None) {
            Ok(direct_client) => direct_client
                .get(GITHUB_LATEST_API)
                .header("Accept", "application/vnd.github+json")
                .send()
                .await
                .map_err(|e2| format!("连接 GitHub API 失败：{e}；直连重试失败：{e2}")),
            Err(_) => Err(format!("连接 GitHub API 失败：{e}")),
        },
        Err(e) => Err(format!("连接 GitHub API 失败：{e}")),
    };

    let primary_err = match primary_resp {
        Ok(resp) if resp.status().is_success() => match resp.json::<GithubReleaseDto>().await {
            Ok(dto) => {
                let latest_raw = dto.tag_name.unwrap_or_default();
                let latest_clean = latest_raw
                    .trim()
                    .trim_start_matches('v')
                    .trim_start_matches('V')
                    .to_string();
                if !latest_clean.is_empty() {
                    let has_update =
                        compare_semver(current_version, &latest_clean) == Ordering::Less;
                    let release_url = dto
                        .html_url
                        .as_deref()
                        .and_then(|u| validate_release_page_url(u).ok())
                        .unwrap_or_else(|| DEFAULT_RELEASES_PAGE.to_string());

                    let asset = pick_best_asset(&dto.assets);
                    let download_url = asset.and_then(|a| {
                        validate_release_asset_url(&a.browser_download_url)
                            .ok()
                            .map(|u| u.to_string())
                    });

                    return Ok(UpdateCheckResult {
                        current_version: current_version.trim().trim_start_matches('v').to_string(),
                        latest_version: latest_clean,
                        has_update,
                        release_name: dto
                            .name
                            .filter(|s| !s.trim().is_empty())
                            .unwrap_or_else(|| latest_raw.clone()),
                        release_notes: dto.body.unwrap_or_default(),
                        published_at: dto.published_at.unwrap_or_default(),
                        release_url,
                        asset_name: asset.map(|a| a.name.clone()),
                        asset_size: asset.map(|a| a.size),
                        download_url,
                    });
                }
                "GitHub API 返回的版本标签为空".to_string()
            }
            Err(e) => format!("解析 GitHub API 响应失败：{e}"),
        },
        Ok(resp) => format!("GitHub API 返回异常状态：HTTP {}", resp.status()),
        Err(e) => e,
    };

    // 主源 504/超时/限流时自动回退至官方 GitHub Releases latest 直连通道
    let web_client = build_http_client(current_version, 10, None)?;
    check_github_web_latest_fallback(&web_client, current_version)
        .await
        .map_err(|fallback_err| format!("{primary_err}；{fallback_err}"))
}

fn sanitize_asset_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        .collect();
    if cleaned.is_empty() {
        "bilipure-update.zip".to_string()
    } else {
        cleaned
    }
}

fn emit_progress(
    app: &AppHandle,
    stage: &str,
    downloaded_bytes: u64,
    total_bytes: u64,
    message: &str,
) {
    let percent = if total_bytes > 0 {
        ((downloaded_bytes as f64 / total_bytes as f64) * 100.0).clamp(0.0, 100.0)
    } else {
        0.0
    };
    let _ = app.emit(
        "app-update-progress",
        UpdateProgressEvent {
            stage: stage.to_string(),
            downloaded_bytes,
            total_bytes,
            percent,
            message: message.to_string(),
        },
    );
}

fn verify_magic_bytes(path: &PathBuf, is_zip: bool) -> Result<(), String> {
    use std::io::Read;
    let mut f = File::open(path).map_err(|e| format!("读取更新包失败：{e}"))?;
    let mut magic = [0u8; 4];
    let n = f.read(&mut magic).map_err(|e| format!("校验更新包失败：{e}"))?;
    if is_zip {
        if n < 4 || magic[0] != b'P' || magic[1] != b'K' {
            return Err("下载的文件不是有效的 ZIP 压缩包（魔数校验失败）".to_string());
        }
    } else if n < 2 || magic[0] != b'M' || magic[1] != b'Z' {
        return Err("下载的文件不是有效的 Windows 可执行文件（魔数校验失败）".to_string());
    }
    Ok(())
}

/// 生成 Windows 热更新替换重启 PowerShell 脚本（含最多 6 次、间隔 500ms 的文件锁重试）
#[cfg(any(target_os = "windows", test))]
/// 零依赖纯 Rust FIPS 180-4 流式增量 SHA-256 哈希器，避免大文件校验时整包读入内存
struct Sha256Hasher {
    state: [u32; 8],
    bit_len: u64,
    buffer: [u8; 64],
    buf_len: usize,
}

impl Sha256Hasher {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];

    fn new() -> Self {
        Self {
            state: [
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
            ],
            bit_len: 0,
            buffer: [0u8; 64],
            buf_len: 0,
        }
    }

    fn compress(state: &mut [u32; 8], block: &[u8; 64]) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                block[i * 4],
                block[i * 4 + 1],
                block[i * 4 + 2],
                block[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = *state;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(Self::K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        state[0] = state[0].wrapping_add(a);
        state[1] = state[1].wrapping_add(b);
        state[2] = state[2].wrapping_add(c);
        state[3] = state[3].wrapping_add(d);
        state[4] = state[4].wrapping_add(e);
        state[5] = state[5].wrapping_add(f);
        state[6] = state[6].wrapping_add(g);
        state[7] = state[7].wrapping_add(hh);
    }

    fn update(&mut self, mut data: &[u8]) {
        self.bit_len = self.bit_len.wrapping_add((data.len() as u64).wrapping_mul(8));
        while !data.is_empty() {
            let space = 64 - self.buf_len;
            let take = space.min(data.len());
            self.buffer[self.buf_len..self.buf_len + take].copy_from_slice(&data[..take]);
            self.buf_len += take;
            data = &data[take..];
            if self.buf_len == 64 {
                Self::compress(&mut self.state, &self.buffer);
                self.buf_len = 0;
            }
        }
    }

    fn finalize(mut self) -> String {
        let bit_len = self.bit_len;
        self.buffer[self.buf_len] = 0x80;
        self.buf_len += 1;
        if self.buf_len > 56 {
            for b in &mut self.buffer[self.buf_len..64] {
                *b = 0;
            }
            Self::compress(&mut self.state, &self.buffer);
            self.buf_len = 0;
        }
        for b in &mut self.buffer[self.buf_len..56] {
            *b = 0;
        }
        self.buffer[56..64].copy_from_slice(&bit_len.to_be_bytes());
        Self::compress(&mut self.state, &self.buffer);

        let mut out = String::with_capacity(64);
        for word in self.state {
            out.push_str(&format!("{word:08X}"));
        }
        out
    }
}

pub fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256Hasher::new();
    hasher.update(data);
    hasher.finalize()
}

/// 64KB 分块流式计算文件 SHA-256（避免 120MB 更新包占用 ~240MB 峰值内存）
pub fn sha256_file(path: &std::path::Path) -> Result<String, String> {
    use std::io::Read;
    let mut file = File::open(path).map_err(|e| format!("打开更新包校验哈希失败：{e}"))?;
    let mut hasher = Sha256Hasher::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| format!("读取更新包校验哈希失败：{e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher.finalize())
}

/// 从 `SHA256SUMS.txt` 文本中解析目标资产对应的 64 位 SHA-256 哈希
pub fn parse_expected_sha256_for_asset(sums_text: &str, asset_name: &str) -> Option<String> {
    let target = asset_name.trim();
    for raw_line in sums_text.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut parts = line.split_whitespace();
        let Some(hash) = parts.next() else { continue };
        let Some(file) = parts.next() else { continue };
        let clean_file = file.trim_start_matches('*');
        if hash.len() == 64
            && hash.bytes().all(|b| b.is_ascii_hexdigit())
            && clean_file.eq_ignore_ascii_case(target)
        {
            return Some(hash.to_ascii_uppercase());
        }
    }
    None
}

/// 从 Release 资产下载 URL 推导同目录下的 `SHA256SUMS.txt` URL
fn derive_sha256sums_url(asset_url: &reqwest::Url) -> Option<String> {
    let path = asset_url.path();
    let idx = path.rfind('/')?;
    let parent = &path[..=idx];
    let mut url = asset_url.clone();
    url.set_path(&format!("{parent}SHA256SUMS.txt"));
    url.set_query(None);
    url.set_fragment(None);
    validate_release_asset_url(url.as_str())
        .ok()
        .map(|u| u.to_string())
}

struct TempUpdateDirGuard {
    path: PathBuf,
    persisted: bool,
}

impl TempUpdateDirGuard {
    fn persist(&mut self) {
        self.persisted = true;
    }
}

impl Drop for TempUpdateDirGuard {
    fn drop(&mut self) {
        if !self.persisted {
            let _ = fs::remove_dir_all(&self.path);
        }
    }
}

fn build_apply_update_script(
    pid: u32,
    is_zip: bool,
    archive_path: &std::path::Path,
    temp_dir: &std::path::Path,
    target_dir: &std::path::Path,
    current_exe: &std::path::Path,
) -> String {
    let escape_ps = |p: &std::path::Path| p.to_string_lossy().replace('\'', "''");
    let archive_ps = escape_ps(archive_path);
    let temp_dir_ps = escape_ps(temp_dir);
    let target_dir_ps = escape_ps(target_dir);
    let current_exe_ps = escape_ps(current_exe);

    let extract_block = if is_zip {
        format!(
            r#"$extractDir = Join-Path '{temp_dir_ps}' 'extracted'
Expand-Archive -LiteralPath '{archive_ps}' -DestinationPath $extractDir -Force
$newExe = Get-ChildItem -LiteralPath $extractDir -Recurse -Filter 'bilipure-pc.exe' | Select-Object -First 1
if (-not $newExe) {{ throw '更新包内未找到 bilipure-pc.exe' }}
$exeBak = '{current_exe_ps}.bak'
$loaderDst = Join-Path '{target_dir_ps}' 'WebView2Loader.dll'
$loaderBak = "$loaderDst.bak"
if (Test-Path -LiteralPath '{current_exe_ps}') {{
  Copy-Item -LiteralPath '{current_exe_ps}' -Destination $exeBak -Force
  $script:backedUpExe = $true
}}
if (Test-Path -LiteralPath $loaderDst) {{
  Copy-Item -LiteralPath $loaderDst -Destination $loaderBak -Force
  $script:backedUpLoader = $true
}}
Copy-FileWithRetry -src $newExe.FullName -dst '{current_exe_ps}' -label 'bilipure-pc.exe'
$newLoader = Get-ChildItem -LiteralPath $extractDir -Recurse -Filter 'WebView2Loader.dll' | Select-Object -First 1
if ($newLoader) {{
  Copy-FileWithRetry -src $newLoader.FullName -dst $loaderDst -label 'WebView2Loader.dll'
}}"#
        )
    } else {
        format!(
            r#"$exeBak = '{current_exe_ps}.bak'
if (Test-Path -LiteralPath '{current_exe_ps}') {{
  Copy-Item -LiteralPath '{current_exe_ps}' -Destination $exeBak -Force
  $script:backedUpExe = $true
}}
Copy-FileWithRetry -src '{archive_ps}' -dst '{current_exe_ps}' -label 'bilipure-pc.exe'"#
        )
    };

    format!(
        r#"$ErrorActionPreference = 'Stop'
$logPath = Join-Path $env:TEMP 'bilipure-update.log'
$script:backedUpExe = $false
$script:backedUpLoader = $false
function Write-UpdateLog([string]$msg) {{
  $ts = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss.fff')
  Add-Content -LiteralPath $logPath -Value "[$ts] $msg" -Encoding UTF8 -ErrorAction SilentlyContinue
}}
function Copy-FileWithRetry([string]$src, [string]$dst, [string]$label) {{
  $maxAttempts = 6
  for ($attempt = 1; $attempt -le $maxAttempts; $attempt++) {{
    try {{
      Copy-Item -LiteralPath $src -Destination $dst -Force
      if ($attempt -gt 1) {{
        Write-UpdateLog "复制 $label 在第 $attempt 次重试后成功"
      }}
      return
    }} catch {{
      Write-UpdateLog ("复制 $label 失败 (第 $attempt/$maxAttempts 次): " + $_.Exception.Message)
      if ($attempt -eq $maxAttempts) {{
        throw
      }}
      Start-Sleep -Milliseconds 500
    }}
  }}
}}
Write-UpdateLog '开始执行 BiliPure 更新替换脚本 (oldPid={pid})'
$oldExited = $false
for ($i = 0; $i -lt 30; $i++) {{
  if (-not (Get-Process -Id {pid} -ErrorAction SilentlyContinue)) {{
    $oldExited = $true
    Write-UpdateLog "旧进程已退出 (轮询第 $i 次)"
    break
  }}
  Start-Sleep -Milliseconds 500
}}
if (-not $oldExited) {{
  Write-UpdateLog '等待旧进程退出超时 (30 次轮询)，仍继续尝试替换'
}}
Start-Sleep -Milliseconds 300
try {{
  Write-UpdateLog '开始解压/备份/复制新版本文件'
{extract_block}
  Write-UpdateLog '文件复制成功，准备重启主程序'
  Start-Process -FilePath '{current_exe_ps}' -WorkingDirectory '{target_dir_ps}'
  Write-UpdateLog '已拉起新版本主程序'
  Remove-Item -LiteralPath '{current_exe_ps}.bak' -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath (Join-Path '{target_dir_ps}' 'WebView2Loader.dll.bak') -Force -ErrorAction SilentlyContinue
}} catch {{
  Write-UpdateLog ("更新替换异常，开始回滚 .bak 备份: " + $_.Exception.Message)
  if ($script:backedUpExe -and (Test-Path -LiteralPath '{current_exe_ps}.bak')) {{
    try {{
      Copy-Item -LiteralPath '{current_exe_ps}.bak' -Destination '{current_exe_ps}' -Force
      Remove-Item -LiteralPath '{current_exe_ps}.bak' -Force -ErrorAction SilentlyContinue
      Write-UpdateLog '已回滚 bilipure-pc.exe'
    }} catch {{
      Write-UpdateLog ("回滚 bilipure-pc.exe 失败: " + $_.Exception.Message)
    }}
  }}
  $loaderDstRollback = Join-Path '{target_dir_ps}' 'WebView2Loader.dll'
  if ($script:backedUpLoader -and (Test-Path -LiteralPath "$loaderDstRollback.bak")) {{
    try {{
      Copy-Item -LiteralPath "$loaderDstRollback.bak" -Destination $loaderDstRollback -Force
      Remove-Item -LiteralPath "$loaderDstRollback.bak" -Force -ErrorAction SilentlyContinue
      Write-UpdateLog '已回滚 WebView2Loader.dll'
    }} catch {{
      Write-UpdateLog ("回滚 WebView2Loader.dll 失败: " + $_.Exception.Message)
    }}
  }}
  if (($oldExited -or $script:backedUpExe) -and -not (Get-Process -Id {pid} -ErrorAction SilentlyContinue) -and (Test-Path -LiteralPath '{current_exe_ps}')) {{
    Start-Process -FilePath '{current_exe_ps}' -WorkingDirectory '{target_dir_ps}' -ErrorAction SilentlyContinue
  }}
  throw
}} finally {{
  Start-Sleep -Seconds 2
  Remove-Item -LiteralPath '{temp_dir_ps}' -Recurse -Force -ErrorAction SilentlyContinue
  Write-UpdateLog '临时目录清理结束'
}}"#
    )
}

/// 下载官方 Release 更新包并启动无窗口替换重启脚本
pub async fn download_and_apply_update(
    app: AppHandle,
    download_url: String,
    asset_name: String,
) -> Result<String, String> {
    let validated_url = validate_release_asset_url(&download_url)?;
    let safe_name = sanitize_asset_filename(&asset_name);
    let is_zip = safe_name.to_ascii_lowercase().ends_with(".zip");

    let client = build_http_client(
        env!("CARGO_PKG_VERSION"),
        180,
        Some(build_update_redirect_policy()),
    )?;

    emit_progress(&app, "downloading", 0, 0, "正在连接 GitHub 下载更新包...");

    let (resp, mut active_client, mut used_direct) = match client.get(validated_url.clone()).send().await {
        Ok(r) => (r, client.clone(), false),
        Err(e) if is_connect_or_timeout_error(&e) => {
            let direct_client = build_direct_http_client(
                env!("CARGO_PKG_VERSION"),
                180,
                Some(build_update_redirect_policy()),
            )?;
            let r = direct_client
                .get(validated_url.clone())
                .send()
                .await
                .map_err(|e2| format!("下载更新包失败：{e}；直连重试失败：{e2}"))?;
            (r, direct_client, true)
        }
        Err(e) => return Err(format!("下载更新包失败：{e}")),
    };

    if !resp.status().is_success() {
        return Err(format!("下载失败：HTTP {}", resp.status()));
    }

    let total_bytes = resp.content_length().unwrap_or(0);
    if total_bytes > MAX_DOWNLOAD_BYTES {
        return Err("更新包体积超过安全上限（120 MB），已中止下载".to_string());
    }

    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let nonce: u32 = rand::random();
    let temp_dir = std::env::temp_dir().join(format!(
        "bilipure-update-{ts}-{}-{nonce:08x}",
        std::process::id()
    ));
    fs::create_dir_all(&temp_dir).map_err(|e| format!("创建临时更新目录失败：{e}"))?;
    let mut temp_guard = TempUpdateDirGuard {
        path: temp_dir.clone(),
        persisted: false,
    };
    let archive_path = temp_dir.join(&safe_name);

    let mut file = File::create(&archive_path).map_err(|e| format!("创建更新文件失败：{e}"))?;
    let mut downloaded: u64 = 0;
    let mut last_emit: u64 = 0;
    let mut stream = resp.bytes_stream();

    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| format!("下载中断：{e}"))?;
        downloaded = downloaded.saturating_add(chunk.len() as u64);
        if downloaded > MAX_DOWNLOAD_BYTES {
            return Err("下载数据超过安全上限（120 MB），已中止".to_string());
        }
        file.write_all(&chunk)
            .map_err(|e| format!("写入更新文件失败：{e}"))?;
        if downloaded.saturating_sub(last_emit) >= 65_536 || (total_bytes > 0 && downloaded >= total_bytes) {
            last_emit = downloaded;
            emit_progress(
                &app,
                "downloading",
                downloaded,
                total_bytes,
                "正在下载更新包...",
            );
        }
    }
    file.flush().map_err(|e| format!("刷新更新文件失败：{e}"))?;
    drop(file);

    emit_progress(&app, "verifying", downloaded, total_bytes.max(downloaded), "正在校验更新包完整性...");
    verify_magic_bytes(&archive_path, is_zip)?;

    // 若同版本 Release 提供 SHA256SUMS.txt，严格 fail-closed 校验；仅对历史无该文件的 404 兼容放行
    if let Some(sums_url) = derive_sha256sums_url(&validated_url) {
        let sums_resp = match active_client.get(&sums_url).send().await {
            Ok(r) => r,
            Err(e) if is_connect_or_timeout_error(&e) && !used_direct => {
                let direct_client = build_direct_http_client(
                    env!("CARGO_PKG_VERSION"),
                    180,
                    Some(build_update_redirect_policy()),
                )?;
                used_direct = true;
                let r = direct_client
                    .get(&sums_url)
                    .send()
                    .await
                    .map_err(|e2| {
                        format!("下载 SHA256SUMS.txt 失败：{e}；直连重试失败：{e2}，已中止更新")
                    })?;
                active_client = direct_client;
                r
            }
            Err(e) => return Err(format!("下载 SHA256SUMS.txt 失败，已中止更新：{e}")),
        };
        let _ = (&active_client, used_direct);
        if sums_resp.status() != reqwest::StatusCode::NOT_FOUND {
            if !sums_resp.status().is_success() {
                return Err(format!(
                    "拉取 SHA256SUMS.txt 返回异常 HTTP {}，已中止更新",
                    sums_resp.status()
                ));
            }
            let sums_text = sums_resp
                .text()
                .await
                .map_err(|e| format!("读取 SHA256SUMS.txt 内容失败，已中止更新：{e}"))?;
            let expected_hash = parse_expected_sha256_for_asset(&sums_text, &safe_name)
                .ok_or_else(|| {
                    format!("SHA256SUMS.txt 中缺少 {safe_name} 的校验条目，已中止更新")
                })?;
            let hash_path = archive_path.clone();
            let actual_hash = tokio::task::spawn_blocking(move || sha256_file(&hash_path))
                .await
                .map_err(|e| format!("校验更新包哈希线程异常：{e}"))??;
            if !actual_hash.eq_ignore_ascii_case(&expected_hash) {
                return Err(format!(
                    "更新包 SHA-256 校验失败（期望 {expected_hash}，实际 {actual_hash}），已中止更新"
                ));
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let current_exe =
            std::env::current_exe().map_err(|e| format!("无法获取当前程序路径：{e}"))?;
        let target_dir = current_exe
            .parent()
            .ok_or_else(|| "无法获取当前程序目录".to_string())?
            .to_path_buf();
        let pid = std::process::id();

        let script = build_apply_update_script(
            pid,
            is_zip,
            &archive_path,
            &temp_dir,
            &target_dir,
            &current_exe,
        );

        let script_path = temp_dir.join("apply-update.ps1");
        // 写入 UTF-8 BOM 确保 Windows PowerShell 5.1 正确识别中文路径
        let mut script_bytes = vec![0xEF, 0xBB, 0xBF];
        script_bytes.extend_from_slice(script.as_bytes());
        fs::write(&script_path, script_bytes)
            .map_err(|e| format!("生成更新脚本失败：{e}"))?;

        emit_progress(&app, "applying", downloaded, total_bytes.max(downloaded), "正在应用更新并重启...");

        std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                &script_path.to_string_lossy(),
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("启动更新替换脚本失败：{e}"))?;

        // 仅在 PowerShell 脚本成功启动后交由脚本负责清理临时目录
        temp_guard.persist();
        Ok("applying".to_string())
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = &mut temp_guard;
        Err("一键热更新目前仅支持 Windows 桌面端，请点击浏览器下载手动更新".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_compare_semver_basic_and_prefixes() {
        assert_eq!(compare_semver("0.3.2", "0.3.3"), Ordering::Less);
        assert_eq!(compare_semver("v0.3.2", "0.3.2"), Ordering::Equal);
        assert_eq!(compare_semver("0.3.2", "v0.3.1"), Ordering::Greater);
        assert_eq!(compare_semver("0.3.9", "0.3.10"), Ordering::Less);
        assert_eq!(compare_semver("0.3.2-beta.1", "0.3.2"), Ordering::Equal);
    }

    #[test]
    fn test_validate_release_asset_url_whitelist() {
        assert!(validate_release_asset_url(
            "https://github.com/W0520/BiliPure-PC/releases/download/v0.3.2/BiliPure-PC-v0.3.2-win64-portable.zip"
        )
        .is_ok());

        assert!(validate_release_asset_url(
            "http://github.com/W0520/BiliPure-PC/releases/download/v0.3.2/app.zip"
        )
        .is_err());
        assert!(validate_release_asset_url(
            "https://evil.example.com/W0520/BiliPure-PC/releases/download/v0.3.2/app.zip"
        )
        .is_err());
        assert!(validate_release_asset_url(
            "https://github.com/other/repo/releases/download/v1.0.0/app.zip"
        )
        .is_err());
        assert!(validate_release_asset_url(
            "https://github.com/W0520/BiliPure-PC/releases/download/../evil.zip"
        )
        .is_err());
    }

    #[test]
    fn test_validate_release_page_url_whitelist() {
        assert!(validate_release_page_url("https://github.com/W0520/BiliPure-PC/releases").is_ok());
        assert!(
            validate_release_page_url("https://github.com/W0520/BiliPure-PC/releases/tag/v0.3.2")
                .is_ok()
        );
        assert!(validate_release_page_url("https://github.com/other/repo/releases").is_err());
        assert!(validate_release_page_url("javascript:alert(1)").is_err());
    }

    #[test]
    fn test_parse_web_latest_tag_from_json_and_url() {
        let json = r#"{"id":497050680,"tag_name":"v0.3.2","update_url":"/W0520/BiliPure-PC/releases/tag/v0.3.2"}"#;
        assert_eq!(parse_web_latest_tag_from_json(json).as_deref(), Some("v0.3.2"));
        assert_eq!(parse_web_latest_tag_from_json("{}"), None);

        assert_eq!(
            parse_web_latest_tag_from_url("https://github.com/W0520/BiliPure-PC/releases/tag/v0.3.3"),
            Some("v0.3.3".to_string())
        );
        assert_eq!(
            parse_web_latest_tag_from_url("https://github.com/W0520/BiliPure-PC/releases/tag/v0.3.3?foo=bar"),
            Some("v0.3.3".to_string())
        );
        assert_eq!(
            parse_web_latest_tag_from_url("https://github.com/W0520/BiliPure-PC/releases"),
            None
        );
    }

    #[test]
    fn test_build_apply_update_script_has_retry_and_log() {
        let zip_script = build_apply_update_script(
            4321,
            true,
            std::path::Path::new(r"C:\Temp\pkg.zip"),
            std::path::Path::new(r"C:\Temp\bilipure-update-1"),
            std::path::Path::new(r"C:\App"),
            std::path::Path::new(r"C:\App\bilipure-pc.exe"),
        );
        assert!(zip_script.contains("Copy-FileWithRetry"));
        assert!(zip_script.contains("$maxAttempts = 6"));
        assert!(zip_script.contains("Start-Sleep -Milliseconds 500"));
        assert!(zip_script.contains("bilipure-update.log"));
        assert!(zip_script.contains("-label 'bilipure-pc.exe'"));
        assert!(zip_script.contains("-label 'WebView2Loader.dll'"));
        assert!(zip_script.contains("oldPid=4321"));

        let exe_script = build_apply_update_script(
            9876,
            false,
            std::path::Path::new(r"C:\Temp\bilipure-pc.exe"),
            std::path::Path::new(r"C:\Temp\bilipure-update-2"),
            std::path::Path::new(r"C:\App"),
            std::path::Path::new(r"C:\App\bilipure-pc.exe"),
        );
        assert!(exe_script.contains("Copy-FileWithRetry"));
        assert!(exe_script.contains("$maxAttempts = 6"));
        assert!(exe_script.contains("Start-Sleep -Milliseconds 500"));
        assert!(exe_script.contains("bilipure-update.log"));
        assert!(exe_script.contains("-label 'bilipure-pc.exe'"));
    }

    #[test]
    fn test_pick_best_asset_skips_nsis_and_msi_installers() {
        let make_asset = |name: &str| GithubAssetDto {
            name: name.to_string(),
            size: 1024,
            browser_download_url: format!(
                "https://github.com/W0520/BiliPure-PC/releases/download/v0.6.0/{name}"
            ),
        };

        assert!(is_installer_asset_name("BiliPure-PC-v0.6.0-x64-setup.exe"));
        assert!(is_installer_asset_name("BiliPure-PC-v0.6.0_SETUP.EXE"));
        assert!(is_installer_asset_name("BiliPure-PC-Installer.exe"));
        assert!(is_installer_asset_name("BiliPure-PC-v0.6.0-x64.msi"));
        assert!(is_installer_asset_name("BiliPure-PC-bundle.exe"));
        assert!(!is_installer_asset_name("bilipure-pc.exe"));
        assert!(!is_installer_asset_name("BiliPure-PC-v0.5.0-win64-portable.zip"));

        // 场景 1：同时存在 portable ZIP + setup.exe + msi -> 首选 portable ZIP
        let assets_all = vec![
            make_asset("BiliPure-PC-v0.6.0-x64-setup.exe"),
            make_asset("BiliPure-PC-v0.6.0-x64.msi"),
            make_asset("BiliPure-PC-v0.6.0-win64-portable.zip"),
        ];
        assert_eq!(
            pick_best_asset(&assets_all).map(|a| a.name.as_str()),
            Some("BiliPure-PC-v0.6.0-win64-portable.zip")
        );

        // 场景 2：仅存在安装器/安装包（及非 Win64 ZIP）-> 返回 None，避免误覆盖主程序
        let assets_installers_only = vec![
            make_asset("BiliPure-PC-v0.6.0-x64-setup.exe"),
            make_asset("BiliPure-PC-v0.6.0_setup.exe"),
            make_asset("BiliPure-PC-v0.6.0-x64.msi"),
            make_asset("BiliPure-PC-installer.exe"),
            make_asset("BiliPure-PC-bundle.exe"),
            make_asset("bilipure-pc-macos.zip"),
            make_asset("bilipure-pc-arm64.zip"),
            make_asset("bilipure-pc-linux.zip"),
        ];
        assert_eq!(pick_best_asset(&assets_installers_only).map(|a| a.name.as_str()), None);

        // 场景 3：同时存在 setup.exe 与普通 bilipure-pc.exe，或仅存在普通 bilipure-pc.exe -> 命中 bilipure-pc.exe
        let assets_mixed_exe = vec![
            make_asset("BiliPure-PC-v0.6.0-x64-setup.exe"),
            make_asset("bilipure-pc.exe"),
        ];
        assert_eq!(
            pick_best_asset(&assets_mixed_exe).map(|a| a.name.as_str()),
            Some("bilipure-pc.exe")
        );

        let assets_plain_exe = vec![make_asset("bilipure-pc.exe")];
        assert_eq!(
            pick_best_asset(&assets_plain_exe).map(|a| a.name.as_str()),
            Some("bilipure-pc.exe")
        );
    }

    #[test]
    fn test_sha256_standard_vectors_and_sums_parser() {
        assert_eq!(
            sha256_hex(b""),
            "E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855"
        );
        assert_eq!(
            sha256_hex(b"abc"),
            "BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD"
        );
        let sums = "# comment\nBA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD  BiliPure-PC-v0.5.0-win64-portable.zip\n";
        assert_eq!(
            parse_expected_sha256_for_asset(sums, "BiliPure-PC-v0.5.0-win64-portable.zip"),
            Some("BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD".to_string())
        );
        assert_eq!(
            parse_expected_sha256_for_asset(sums, "other.zip"),
            None
        );
    }

    #[test]
    fn test_update_script_contains_backup_and_rollback() {
        let script = build_apply_update_script(
            1234,
            true,
            std::path::Path::new(r"C:\Temp\pkg.zip"),
            std::path::Path::new(r"C:\Temp\upd"),
            std::path::Path::new(r"C:\App"),
            std::path::Path::new(r"C:\App\bilipure-pc.exe"),
        );
        assert!(script.contains(".bak"));
        assert!(script.contains("backedUpExe"));
        assert!(script.contains("backedUpLoader"));
        assert!(script.contains("回滚 bilipure-pc.exe"));
        assert!(script.contains("回滚 WebView2Loader.dll"));
        assert!(script.contains("Get-Process -Id 1234"));
    }

    #[test]
    fn test_sha256_file_matches_hex_for_multi_chunk_payload() {
        let dir = std::env::temp_dir().join(format!("bilipure_sha256_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let file_path = dir.join("payload.bin");
        // > 64KB 验证流式分块边界与整包内存哈希完全一致
        let payload = vec![0x3Cu8; 131_072 + 73];
        fs::write(&file_path, &payload).unwrap();
        assert_eq!(sha256_file(&file_path).unwrap(), sha256_hex(&payload));
        let _ = fs::remove_dir_all(&dir);
    }
}
