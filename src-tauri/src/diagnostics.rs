//! 内存环形错误日志缓存与零敏感信息诊断报告模块（纯本地，无网络请求）

use crate::cache::CacheStatsDto;
use crate::downloader::FfmpegStatusDto;
use crate::storage::AppSettings;
use serde::Serialize;
use std::collections::VecDeque;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_DIAGNOSTIC_ENTRIES: usize = 50;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticEntry {
    pub timestamp_secs: u64,
    pub scope: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticReportDto {
    pub app_version: String,
    pub generated_at_secs: u64,
    pub os: String,
    pub arch: String,
    pub ffmpeg: FfmpegStatusDto,
    pub cache_stats: CacheStatsDto,
    pub settings_summary: String,
    pub recent_errors: Vec<DiagnosticEntry>,
    pub report_text: String,
}

pub struct DiagnosticLogBuffer {
    entries: Mutex<VecDeque<DiagnosticEntry>>,
}

impl Default for DiagnosticLogBuffer {
    fn default() -> Self {
        Self::new()
    }
}

impl DiagnosticLogBuffer {
    pub fn new() -> Self {
        Self {
            entries: Mutex::new(VecDeque::with_capacity(MAX_DIAGNOSTIC_ENTRIES)),
        }
    }

    pub fn record_error(&self, scope: &str, message: &str) {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let safe_msg = redact_sensitive_text(message, &[])
            .chars()
            .take(360)
            .collect::<String>();
        let mut guard = match self.entries.lock() {
            Ok(g) => g,
            Err(poisoned) => poisoned.into_inner(),
        };
        if guard.len() >= MAX_DIAGNOSTIC_ENTRIES {
            guard.pop_front();
        }
        guard.push_back(DiagnosticEntry {
            timestamp_secs: now,
            scope: scope.to_string(),
            message: safe_msg,
        });
    }

    pub fn snapshot(&self, extra_secrets: &[&str]) -> Vec<DiagnosticEntry> {
        let guard = match self.entries.lock() {
            Ok(g) => g,
            Err(poisoned) => poisoned.into_inner(),
        };
        guard
            .iter()
            .map(|e| DiagnosticEntry {
                timestamp_secs: e.timestamp_secs,
                scope: e.scope.clone(),
                message: redact_sensitive_text(&e.message, extra_secrets),
            })
            .collect()
    }
}

fn is_value_char(c: char) -> bool {
    !c.is_whitespace() && !matches!(c, '&' | ';' | '"' | '\'' | ',' | ')' | ']' | '}')
}

fn redact_kv_insensitive(input: &str, key: &str) -> String {
    let lower_input = input.to_ascii_lowercase();
    let lower_key = key.to_ascii_lowercase();
    let mut out = String::with_capacity(input.len());
    let mut cursor = 0;

    while let Some(rel) = lower_input[cursor..].find(&lower_key) {
        let key_start = cursor + rel;
        // 避免误匹配更长标识符的后缀（如 my_token_flag）
        if key_start > 0 {
            let prev = input[..key_start].chars().next_back().unwrap_or(' ');
            if prev.is_ascii_alphanumeric() || prev == '_' {
                out.push_str(&input[cursor..key_start + key.len()]);
                cursor = key_start + key.len();
                continue;
            }
        }
        let after_key = key_start + key.len();
        out.push_str(&input[cursor..after_key]);

        let rest = &input[after_key..];
        let mut chars = rest.char_indices();
        let sep_opt = chars.next();
        if let Some((_, sep)) = sep_opt {
            if sep == '=' || sep == ':' {
                out.push(sep);
                let mut val_start = after_key + sep.len_utf8();
                // 跳过可选空白与前引号
                while val_start < input.len() {
                    let Some(ch) = input[val_start..].chars().next() else {
                        break;
                    };
                    if ch.is_ascii_whitespace() {
                        out.push(ch);
                        val_start += ch.len_utf8();
                    } else if ch == '"' || ch == '\'' {
                        out.push(ch);
                        val_start += ch.len_utf8();
                        break;
                    } else {
                        break;
                    }
                }
                let mut val_end = val_start;
                while val_end < input.len() {
                    let Some(ch) = input[val_end..].chars().next() else {
                        break;
                    };
                    if is_value_char(ch) {
                        val_end += ch.len_utf8();
                    } else {
                        break;
                    }
                }
                if val_end > val_start {
                    out.push_str("<REDACTED>");
                }
                cursor = val_end;
                continue;
            }
        }
        cursor = after_key;
    }
    out.push_str(&input[cursor..]);
    out
}

fn redact_bearer_tokens(input: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let needle = "bearer ";
    let mut out = String::with_capacity(input.len());
    let mut cursor = 0;
    while let Some(rel) = lower[cursor..].find(needle) {
        let start = cursor + rel;
        let val_start = start + needle.len();
        out.push_str(&input[cursor..val_start]);
        let mut val_end = val_start;
        while val_end < input.len() {
            let Some(ch) = input[val_end..].chars().next() else {
                break;
            };
            if is_value_char(ch) {
                val_end += ch.len_utf8();
            } else {
                break;
            }
        }
        if val_end > val_start {
            out.push_str("<REDACTED>");
        }
        cursor = val_end;
    }
    out.push_str(&input[cursor..]);
    out
}

fn redact_cookie_headers(input: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let needle = "cookie:";
    let mut out = String::with_capacity(input.len());
    let mut cursor = 0;
    while let Some(rel) = lower[cursor..].find(needle) {
        let start = cursor + rel;
        let val_start = start + needle.len();
        out.push_str(&input[cursor..val_start]);
        let line_end = input[val_start..]
            .find(['\r', '\n'])
            .map(|i| val_start + i)
            .unwrap_or(input.len());
        out.push_str(" <REDACTED>");
        cursor = line_end;
    }
    out.push_str(&input[cursor..]);
    out
}

fn redact_sk_keys(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let bytes = input.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if i + 10 < bytes.len()
            && (bytes[i] == b's' || bytes[i] == b'S')
            && (bytes[i + 1] == b'k' || bytes[i + 1] == b'K')
            && bytes[i + 2] == b'-'
            && (i == 0 || (!bytes[i - 1].is_ascii_alphanumeric() && bytes[i - 1] != b'_'))
        {
            let mut j = i + 3;
            while j < bytes.len()
                && (bytes[j].is_ascii_alphanumeric() || bytes[j] == b'_' || bytes[j] == b'-')
            {
                j += 1;
            }
            if j - (i + 3) >= 8 {
                out.push_str("sk-<REDACTED>");
                i = j;
                continue;
            }
        }
        let Some(ch) = input[i..].chars().next() else {
            break;
        };
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn redact_user_paths(input: &str) -> String {
    let mut result = input.to_string();
    for (marker, sep_str) in [
        ("\\users\\", "\\"),
        ("/users/", "/"),
        ("/home/", "/"),
        ("%5cusers%5c", "%5c"),
        ("%2fusers%2f", "%2f"),
    ] {
        let lower = result.to_ascii_lowercase();
        let mut next = String::with_capacity(result.len());
        let mut cursor = 0;
        let is_url_enc = sep_str.starts_with('%');
        while let Some(rel) = lower[cursor..].find(marker) {
            let start = cursor + rel;
            let user_start = start + marker.len();
            next.push_str(&result[cursor..user_start]);
            let mut user_end = user_start;
            while user_end < result.len() {
                if is_url_enc {
                    let rem_lower = &lower[user_end..];
                    if rem_lower.starts_with("%5c")
                        || rem_lower.starts_with("%2f")
                        || rem_lower.starts_with('&')
                        || rem_lower.starts_with('#')
                    {
                        break;
                    }
                }
                let Some(ch) = result[user_end..].chars().next() else {
                    break;
                };
                if ch == '\\'
                    || ch == '/'
                    || ch.is_whitespace()
                    || matches!(ch, '"' | '\'' | ':' | ';')
                {
                    break;
                }
                user_end += ch.len_utf8();
            }
            let username = &result[user_start..user_end];
            if username.eq_ignore_ascii_case("Public")
                || username.eq_ignore_ascii_case("Default")
                || username.is_empty()
            {
                next.push_str(username);
            } else {
                next.push_str("<REDACTED>");
            }
            cursor = user_end;
        }
        next.push_str(&result[cursor..]);
        result = next;
    }
    result
}

/// 统一脱敏函数：彻底剔除 Cookie、Token、API Key、私有域名、UID 及 Windows/Unix 用户名路径
pub fn redact_sensitive_text(input: &str, extra_secrets: &[&str]) -> String {
    let mut out = input.to_string();

    // 1. 优先替换调用方显式传入的运行期敏感串（API Key / 自定义域名 / UID / 代理 token）
    for secret in extra_secrets {
        let trimmed = secret.trim();
        if trimmed.len() >= 4 {
            out = out.replace(trimmed, "<REDACTED>");
        }
    }

    // 2. 整行 Cookie header 与 Bearer token
    out = redact_cookie_headers(&out);
    out = redact_bearer_tokens(&out);

    // 3. 常见敏感键值与查询参数（含大小写变体）
    for key in [
        "SESSDATA",
        "bili_jct",
        "DedeUserID__ckMd5",
        "DedeUserID",
        "bili_ticket",
        "refresh_token",
        "ac_time_value",
        "x-bili-gaia-vtoken",
        "x-bili-gaia-vvoucher",
        "gaia_vtoken",
        "v_voucher",
        "grisk_id",
        "seccode",
        "validate",
        "access_key",
        "whisper_api_key",
        "whisperApiKey",
        "api_key",
        "apiKey",
        "x-api-key",
        "authorization",
        "set-cookie",
        "cookie",
        "password",
        "passwd",
        "secret",
        "csrf",
        "session",
        "buvid3",
        "buvid4",
        "sid",
        "token",
        "mid",
        "uid",
    ] {
        out = redact_kv_insensitive(&out, key);
    }

    // 4. sk- 密钥模式
    out = redact_sk_keys(&out);

    // 5. 本地用户名路径
    out = redact_user_paths(&out);

    out
}

fn extract_host_if_custom(url_str: &str) -> Option<String> {
    let parsed = reqwest::Url::parse(url_str.trim()).ok()?;
    let host = parsed.host_str()?.to_string();
    let lower = host.to_ascii_lowercase();
    if lower == "api.deepseek.com"
        || lower == "api.openai.com"
        || lower == "bsbsb.top"
        || lower == "localhost"
        || lower == "127.0.0.1"
    {
        None
    } else {
        Some(host)
    }
}

fn is_env_proxy_configured() -> bool {
    const KEYS: &[&str] = &[
        "HTTP_PROXY",
        "http_proxy",
        "HTTPS_PROXY",
        "https_proxy",
        "ALL_PROXY",
        "all_proxy",
    ];
    KEYS.iter()
        .any(|k| std::env::var(k).map(|v| !v.trim().is_empty()).unwrap_or(false))
}

fn is_loopback_no_proxy_configured() -> bool {
    ["NO_PROXY", "no_proxy"].iter().any(|k| {
        std::env::var(k)
            .map(|v| v.contains("127.0.0.1"))
            .unwrap_or(false)
    })
}

/// 生成严格脱敏的代理与网络环境快照（仅输出 bool 与模式名，严禁回显任何地址或凭据）
pub fn format_network_proxy_snapshot(
    proxy_port_ready: bool,
    env_proxy_set: bool,
    loopback_no_proxy: bool,
) -> String {
    format!(
        "proxyPortReady={proxy_port_ready} envProxySet={env_proxy_set} loopbackNoProxy={loopback_no_proxy} proxyFallbackMode=auto(sys->direct)"
    )
}

pub fn build_diagnostic_report(
    app_version: &str,
    settings: &AppSettings,
    ffmpeg: FfmpegStatusDto,
    cache_stats: CacheStatsDto,
    proxy_token: &str,
    proxy_port_ready: bool,
    dede_user_id: Option<&str>,
    buffer: &DiagnosticLogBuffer,
) -> DiagnosticReportDto {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let mut owned_secrets: Vec<String> = Vec::new();
    if !settings.subtitle_translate_api_key.trim().is_empty() {
        owned_secrets.push(settings.subtitle_translate_api_key.trim().to_string());
    }
    if !settings.whisper_api_key.trim().is_empty() {
        owned_secrets.push(settings.whisper_api_key.trim().to_string());
    }
    if !proxy_token.trim().is_empty() {
        owned_secrets.push(proxy_token.trim().to_string());
    }
    if let Some(uid) = dede_user_id {
        if !uid.trim().is_empty() {
            owned_secrets.push(uid.trim().to_string());
        }
    }
    if let Some(host) = extract_host_if_custom(&settings.subtitle_translate_base_url) {
        owned_secrets.push(host);
    }
    if let Some(host) = extract_host_if_custom(&settings.whisper_base_url) {
        owned_secrets.push(host);
    }
    if let Some(host) = extract_host_if_custom(&settings.sponsor_server_url) {
        owned_secrets.push(host);
    }
    if !settings.ai_inbox_dir.trim().is_empty() {
        owned_secrets.push(settings.ai_inbox_dir.trim().to_string());
    }
    let secret_refs: Vec<&str> = owned_secrets.iter().map(String::as_str).collect();

    let has_ai_key = !settings.subtitle_translate_api_key.trim().is_empty();
    let whisper_configured = crate::whisper_asr::is_whisper_configured(settings);
    let is_custom_sponsor = !settings.sponsor_server_url.trim().is_empty()
        && !settings.sponsor_server_url.contains("bsbsb.top");
    let settings_summary = format!(
        "theme={} accent={} quality={} codec={} audio={} autoMini={} syncCloudHistory={} \
sponsorEnabled={} customSponsorServer={} danmakuAirdrop={} atmosphereMode={} \
aiSponsorEnabled={} aiKeyConfigured={} whisperConfigured={} aiInboxConfigured={} dpapiProtected={} gpuCompat={}",
        settings.theme,
        settings.accent_theme,
        settings.default_quality,
        settings.codec_preference,
        settings.audio_quality_preference,
        settings.auto_mini_on_tab_leave,
        settings.sync_cloud_history,
        settings.sponsor_block_enabled,
        is_custom_sponsor,
        settings.danmaku_airdrop_mode,
        settings.atmosphere_sponsor_mode,
        settings.ai_sponsor_enabled,
        has_ai_key,
        whisper_configured,
        !settings.ai_inbox_dir.trim().is_empty(),
        cfg!(target_os = "windows"),
        settings.disable_hardware_acceleration,
    );

    let recent_errors = buffer.snapshot(&secret_refs);
    let ffmpeg_line = if ffmpeg.available {
        format!("就绪 ({})", ffmpeg.version.as_deref().unwrap_or("unknown"))
    } else {
        "未检测到 (不影响在线观影)".to_string()
    };

    let network_snapshot = format_network_proxy_snapshot(
        proxy_port_ready,
        is_env_proxy_configured(),
        is_loopback_no_proxy_configured(),
    );

    let mut text = format!(
        "=== BiliPure PC 脱敏诊断报告 ===\n\
版本: v{app_version}\n\
生成时间戳 (Unix): {now}\n\
系统架构: {} / {}\n\
FFmpeg: {ffmpeg_line}\n\
关键开关: {settings_summary}\n\
缓存状态: detail={} danmaku={} bsb={} hitRate={}% rateLimited={} cooldownMs={}\n\
网络代理: {network_snapshot}\n\
最近错误记录 ({} 条):\n",
        std::env::consts::OS,
        std::env::consts::ARCH,
        cache_stats.video_detail_entries,
        cache_stats.danmaku_seg_entries,
        cache_stats.bsb_entries,
        cache_stats.hit_rate,
        cache_stats.rate_limited,
        cache_stats.rate_limit_cooldown_ms,
        recent_errors.len()
    );

    if recent_errors.is_empty() {
        text.push_str("  (无错误记录)\n");
    } else {
        for entry in &recent_errors {
            text.push_str(&format!(
                "  [{}] {}: {}\n",
                entry.timestamp_secs, entry.scope, entry.message
            ));
        }
    }

    let safe_report_text = redact_sensitive_text(&text, &secret_refs);

    DiagnosticReportDto {
        app_version: app_version.to_string(),
        generated_at_secs: now,
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        ffmpeg,
        cache_stats,
        settings_summary: redact_sensitive_text(&settings_summary, &secret_refs),
        recent_errors,
        report_text: safe_report_text,
    }
}

/// 严格白名单校验：仅允许用系统默认浏览器打开本项目的 GitHub Issues 反馈页
pub fn validate_feedback_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("反馈链接不能为空".to_string());
    }
    if trimmed.len() > 4000 {
        return Err("反馈链接过长".to_string());
    }
    if trimmed.chars().any(|c| matches!(c, '\r' | '\n' | '\0')) {
        return Err("反馈链接包含非法控制字符".to_string());
    }
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| "反馈链接格式不合法".to_string())?;
    if parsed.scheme() != "https" {
        return Err("仅允许 HTTPS 协议的反馈链接".to_string());
    }
    if parsed.host_str() != Some("github.com") {
        return Err("仅允许打开 github.com 的反馈链接".to_string());
    }
    let path = parsed.path();
    let prefix = crate::bili_protocol::GITHUB_ISSUES_PATH_PREFIX;
    if path != prefix && !path.starts_with(&format!("{prefix}/")) {
        return Err("仅允许打开本项目 Issues 反馈页面".to_string());
    }
    Ok(parsed.to_string())
}

/// 严格白名单校验：仅允许用系统默认浏览器打开 B 站官方视频页（用于风控验证兜底手动操作）
pub fn validate_bili_video_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("视频链接不能为空".to_string());
    }
    if trimmed.len() > 512 {
        return Err("视频链接过长".to_string());
    }
    if trimmed.chars().any(|c| matches!(c, '\r' | '\n' | '\0')) {
        return Err("视频链接包含非法控制字符".to_string());
    }
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| "视频链接格式不合法".to_string())?;
    if parsed.scheme() != "https" {
        return Err("仅允许 HTTPS 协议的 B 站视频链接".to_string());
    }
    if parsed.host_str() != Some("www.bilibili.com") {
        return Err("仅允许打开 www.bilibili.com 的视频链接".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("视频链接不允许包含凭据信息".to_string());
    }
    if parsed.port().is_some()
        || trimmed
            .strip_prefix("https://")
            .and_then(|rest| rest.split(['/', '?', '#']).next())
            .is_some_and(|authority| authority.contains(':'))
    {
        return Err("视频链接不允许包含自定义端口".to_string());
    }
    if parsed.fragment().is_some() {
        return Err("视频链接不允许包含锚点片段".to_string());
    }
    let path = parsed.path();
    let rest = path
        .strip_prefix("/video/BV")
        .ok_or_else(|| "仅允许打开 B 站 BV 视频页面".to_string())?;
    let bvid_suffix = rest.strip_suffix('/').unwrap_or(rest);
    if bvid_suffix.len() != 10 || !bvid_suffix.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return Err("视频 BV 号格式不合法".to_string());
    }
    let mut seen_p = false;
    for (k, v) in parsed.query_pairs() {
        if k != "p" || seen_p {
            return Err("视频链接仅允许包含单一 p 分 P 参数".to_string());
        }
        if v.is_empty() || !v.bytes().all(|b| b.is_ascii_digit()) || v.parse::<u32>().unwrap_or(0) == 0
        {
            return Err("视频分 P 参数格式不合法".to_string());
        }
        seen_p = true;
    }
    Ok(parsed.to_string())
}

fn open_url_with_shell_execute(safe_url: &str, unsupported_msg: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let _ = unsupported_msg;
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
        let target: Vec<u16> = std::ffi::OsStr::new(safe_url)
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
        Err(unsupported_msg.to_string())
    }
}

/// 使用系统默认浏览器打开经过白名单校验的反馈链接（Windows 采用原生 ShellExecuteW，零新依赖）
pub fn open_feedback_url(raw: &str) -> Result<(), String> {
    let safe_url = validate_feedback_url(raw)?;
    open_url_with_shell_execute(&safe_url, "当前平台暂不支持自动打开外部反馈链接")
}

/// 使用系统默认浏览器打开经过白名单校验的 B 站视频页链接（风控兜底手动操作）
pub fn open_bili_video_url(raw: &str) -> Result<(), String> {
    let safe_url = validate_bili_video_url(raw)?;
    open_url_with_shell_execute(&safe_url, "当前平台暂不支持自动打开外部视频链接")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_validate_feedback_url_whitelist() {
        assert!(validate_feedback_url("https://github.com/W0520/BiliPure-PC/issues").is_ok());
        assert!(validate_feedback_url(
            "https://github.com/W0520/BiliPure-PC/issues/new?template=bug_report.yml&labels=bug&version=v0.3.1"
        )
        .is_ok());

        for bad in [
            "",
            "http://github.com/W0520/BiliPure-PC/issues",
            "https://evil.com/W0520/BiliPure-PC/issues",
            "https://github.com/other/repo/issues/new",
            "https://github.com/W0520/BiliPure-PC/issues\r\nInject",
            "javascript:alert(1)",
        ] {
            assert!(
                validate_feedback_url(bad).is_err(),
                "应当拒绝非法反馈链接: {bad}"
            );
        }
        let too_long = format!(
            "https://github.com/W0520/BiliPure-PC/issues/new?diagnostics={}",
            "a".repeat(4100)
        );
        assert!(validate_feedback_url(&too_long).is_err());
    }

    #[test]
    fn test_redact_sensitive_text_removes_all_secrets() {
        let raw = concat!(
            "Cookie: SESSDATA=abc123_secret; bili_jct=xyz987_csrf\n",
            "Authorization: Bearer sk-1234567890abcdef\n",
            "proxy=http://127.0.0.1:43210/stream?token=secret_tok_999&url=x\n",
            "path=C:\\Users\\测试用户\\AppData\\Roaming\\bilipure\\cookies.json\n",
            "pub=C:\\Users\\Public\\BiliPure-PC\\bilipure-pc.exe\n",
            "api=https://my-private-llm.internal/v1\n",
            "DedeUserID=987654321 mid=555666777\n",
            "inline=sk-anotherverysecretkey1234\n",
        );

        let cleaned = redact_sensitive_text(
            raw,
            &["my-private-llm.internal", "secret_tok_999", "987654321"],
        );

        for forbidden in [
            "abc123_secret",
            "xyz987_csrf",
            "sk-1234567890abcdef",
            "secret_tok_999",
            "C:\\Users\\测试用户\\",
            "my-private-llm.internal",
            "987654321",
            "555666777",
            "sk-anotherverysecretkey1234",
        ] {
            assert!(
                !cleaned.contains(forbidden),
                "脱敏后仍残留敏感串: {forbidden}\n结果: {cleaned}"
            );
        }
        assert!(cleaned.contains("<REDACTED>"));
        // Public 目录允许保留
        assert!(cleaned.contains("C:\\Users\\Public\\BiliPure-PC"));
    }

    #[test]
    fn test_diagnostic_buffer_caps_and_redacts() {
        let buf = DiagnosticLogBuffer::new();
        for i in 0..60 {
            buf.record_error("test", &format!("err {i} SESSDATA=secret_{i}"));
        }
        let snap = buf.snapshot(&[]);
        assert_eq!(snap.len(), MAX_DIAGNOSTIC_ENTRIES);
        assert!(snap[0].message.contains("err 10"));
        assert!(!snap[0].message.contains("secret_10"));
        assert!(snap[0].message.contains("<REDACTED>"));
    }

    #[test]
    fn test_diagnostic_report_includes_sanitized_proxy_snapshot() {
        // 严禁在并行单元测试中修改进程级 HTTP_PROXY 环境变量，直接测纯函数 + 报告集成脱敏
        let snapshot_true = format_network_proxy_snapshot(true, true, false);
        assert_eq!(
            snapshot_true,
            "proxyPortReady=true envProxySet=true loopbackNoProxy=false proxyFallbackMode=auto(sys->direct)"
        );

        let buf = DiagnosticLogBuffer::new();
        buf.record_error(
            "proxy_stream",
            "kind=stream host=upos-sz-mirrorcos.bilivideo.com status=502 err=tls mode=sys",
        );

        let report = build_diagnostic_report(
            "0.4.1",
            &AppSettings::default(),
            FfmpegStatusDto {
                available: false,
                version: None,
            },
            CacheStatsDto {
                video_detail_entries: 1,
                danmaku_seg_entries: 2,
                bsb_entries: 0,
                bsb_disk_bytes: 0,
                total_hits: 1,
                total_misses: 1,
                total_evictions: 0,
                hit_rate: 50.0,
                rate_limited: false,
                rate_limit_cooldown_ms: 0,
                consecutive_rate_limits: 0,
            },
            "secret_proxy_token_xyz",
            true,
            Some("123456789"),
            &buf,
        );

        assert!(report.report_text.contains("proxyPortReady=true"));
        assert!(report.report_text.contains("envProxySet="));
        assert!(report.report_text.contains("loopbackNoProxy="));
        assert!(report.report_text.contains("proxyFallbackMode=auto(sys->direct)"));
        assert!(report.report_text.contains("proxy_stream"));
        assert!(!report.report_text.contains("secret_proxy_token_xyz"));
        assert!(!report.report_text.contains("123456789"));
        // 无论宿主环境是否配置了代理变量，报告文本都绝不能出现代理协议地址串
        assert!(!report.report_text.contains("HTTP_PROXY="));
        assert!(!report.report_text.contains("HTTPS_PROXY="));
        assert!(!report.report_text.contains("ALL_PROXY="));
    }

    #[test]
    fn test_validate_bili_video_url_whitelist() {
        assert!(validate_bili_video_url("https://www.bilibili.com/video/BV1xx411c7mD").is_ok());
        assert!(validate_bili_video_url("https://www.bilibili.com/video/BV1xx411c7mD/").is_ok());
        assert!(validate_bili_video_url("https://www.bilibili.com/video/BV1xx411c7mD?p=2").is_ok());

        for bad in [
            "",
            "http://www.bilibili.com/video/BV1xx411c7mD",
            "https://bilibili.com/video/BV1xx411c7mD",
            "https://evil.com/video/BV1xx411c7mD",
            "https://www.bilibili.com/video/BV1xx411c7mD/../other",
            "https://www.bilibili.com/video/BV1xx411c7mD?p=1&redirect=https://evil.com",
            "https://www.bilibili.com/video/BV1xx411c7mD?foo=bar",
            "https://www.bilibili.com/video/BV1xx411c7mD?p=0",
            "https://www.bilibili.com/video/BV123",
            "https://www.bilibili.com/video/BV1xx411c7mD#frag",
            "https://user:pass@www.bilibili.com/video/BV1xx411c7mD",
            "https://www.bilibili.com:443/video/BV1xx411c7mD",
            "javascript:alert(1)",
            "https://www.bilibili.com/video/BV1xx411c7mD\r\nEvil: 1",
        ] {
            assert!(validate_bili_video_url(bad).is_err(), "expected reject: {bad}");
        }
    }

    #[test]
    fn test_redact_sensitive_text_hides_gaia_tokens() {
        let raw = "gaia_vtoken=gv_secret_123 x-bili-gaia-vtoken=xb_secret_456 v_voucher=voucher_abc seccode=sec_999|jordan validate=val_888 grisk_id=grisk_777";
        let safe = redact_sensitive_text(raw, &[]);
        for secret in [
            "gv_secret_123",
            "xb_secret_456",
            "voucher_abc",
            "sec_999",
            "val_888",
            "grisk_777",
        ] {
            assert!(!safe.contains(secret), "secret leaked: {secret} in {safe}");
        }
    }

    #[test]
    fn test_diagnostic_report_redacts_whisper_secrets_and_reports_flag() {
        let buf = DiagnosticLogBuffer::new();
        buf.record_error(
            "transcribe_video_audio",
            "err whisper_api_key=wk_secret_987 host=my-whisper.internal.example",
        );

        let dummy_cache = CacheStatsDto {
            video_detail_entries: 0,
            danmaku_seg_entries: 0,
            bsb_entries: 0,
            bsb_disk_bytes: 0,
            total_hits: 0,
            total_misses: 0,
            total_evictions: 0,
            hit_rate: 0.0,
            rate_limited: false,
            rate_limit_cooldown_ms: 0,
            consecutive_rate_limits: 0,
        };
        let dummy_ffmpeg = FfmpegStatusDto {
            available: false,
            version: None,
        };

        // 未配置
        let s_none = AppSettings::default();
        let r_none = build_diagnostic_report(
            "0.4.5",
            &s_none,
            dummy_ffmpeg.clone(),
            dummy_cache.clone(),
            "tok",
            true,
            None,
            &buf,
        );
        assert!(r_none.settings_summary.contains("whisperConfigured=false"));

        // 独立配置 + 脱敏
        let mut s_ded = AppSettings::default();
        s_ded.whisper_base_url = "https://my-whisper.internal.example/v1".to_string();
        s_ded.whisper_api_key = "wk_secret_987".to_string();
        let r_ded = build_diagnostic_report(
            "0.4.5",
            &s_ded,
            dummy_ffmpeg.clone(),
            dummy_cache.clone(),
            "tok",
            true,
            None,
            &buf,
        );
        assert!(r_ded.settings_summary.contains("whisperConfigured=true"));
        assert!(!r_ded.report_text.contains("wk_secret_987"));
        assert!(!r_ded.report_text.contains("my-whisper.internal.example"));

        // 回退复用共享 Key
        let mut s_shared = AppSettings::default();
        s_shared.subtitle_translate_api_key = "sk-shared-key-12345".to_string();
        let r_shared = build_diagnostic_report(
            "0.4.5",
            &s_shared,
            dummy_ffmpeg,
            dummy_cache,
            "tok",
            true,
            None,
            &buf,
        );
        assert!(r_shared.settings_summary.contains("whisperConfigured=true"));
    }

    #[test]
    fn test_redact_extended_keys_and_encoded_paths() {
        let raw = "x-api-key=secret_x1 authorization=basic_abc buvid3=BV3_12345 buvid4=BV4_98765 password=pw123 path=C:%5CUsers%5CSampleUser%5CAppData%5Cfile.json upper=C:\\USERS\\Bob\\a.txt";
        let redacted = redact_sensitive_text(raw, &[]);
        for secret in [
            "secret_x1",
            "basic_abc",
            "BV3_12345",
            "BV4_98765",
            "pw123",
            "SampleUser",
            "Bob",
        ] {
            assert!(!redacted.contains(secret), "漏脱敏字段: {secret} in {redacted}");
        }
    }
}
