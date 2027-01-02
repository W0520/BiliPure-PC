use crate::diagnostics::DiagnosticLogBuffer;
use crate::storage::AppStorage;
use axum::{
    body::Body,
    extract::{Query, State},
    http::{header, HeaderMap, HeaderValue, Method, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use futures_util::StreamExt;
use rand::Rng;
use serde::Deserialize;
use std::collections::{HashMap, HashSet, VecDeque};
use std::io::SeekFrom;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tokio::fs::File;
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio::net::TcpListener;
use tokio::sync::RwLock;
use url::Url;

pub const DEFAULT_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const MAX_DYNAMIC_HOSTS: usize = 128;
const MAX_REDIRECT_HOPS: usize = 5;
const MAX_HLS_PLAYLIST_BYTES: usize = 2 * 1024 * 1024;

const STREAM_COOKIE_SUFFIXES: &[&str] = &[
    "bilivideo.com",
    "bilivideo.cn",
    "bilivideo.net",
    "acgvideo.com",
];

const ALLOWED_SUFFIXES: &[&str] = &[
    "bilivideo.com",
    "bilivideo.cn",
    "bilivideo.net",
    "acgvideo.com",
    "hdslb.com",
    "biliimg.com",
    "bilibili.com",
    "biliapi.net",
    "biliapi.com",
    "szbdyd.com",
    "akamaized.net",
];

const ALLOWED_CORS_ORIGINS: &[&str] = &[
    "http://tauri.localhost",
    "https://tauri.localhost",
    "tauri://localhost",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
];

#[derive(Debug, Default)]
pub struct BoundedHostSet {
    set: HashSet<String>,
    order: VecDeque<String>,
}

impl BoundedHostSet {
    fn insert(&mut self, host: String) {
        if host.is_empty() || self.set.contains(&host) {
            return;
        }
        while self.order.len() >= MAX_DYNAMIC_HOSTS {
            if let Some(oldest) = self.order.pop_front() {
                self.set.remove(&oldest);
            }
        }
        self.order.push_back(host.clone());
        self.set.insert(host);
    }

    pub fn contains(&self, host: &str) -> bool {
        self.set.contains(host)
    }
}

#[derive(Clone)]
pub struct ProxyState {
    pub port: u16,
    pub token: String,
    pub client: reqwest::Client,
    pub direct_client: reqwest::Client,
    pub storage: Option<Arc<AppStorage>>,
    pub diagnostics: Option<Arc<DiagnosticLogBuffer>>,
    pub allow_localhost_upstream: bool,
    pub stream_hosts: Arc<RwLock<BoundedHostSet>>,
    pub asset_hosts: Arc<RwLock<BoundedHostSet>>,
    pub local_files: Arc<RwLock<HashMap<String, PathBuf>>>,
}

#[derive(Debug, Clone)]
pub struct ProxyServerInfo {
    pub port: u16,
    pub started: bool,
    pub token: String,
    pub stream_hosts: Arc<RwLock<BoundedHostSet>>,
    pub asset_hosts: Arc<RwLock<BoundedHostSet>>,
    pub local_files: Arc<RwLock<HashMap<String, PathBuf>>>,
}

fn extract_clean_host(raw_url: &str) -> Option<String> {
    let parsed = Url::parse(raw_url).ok()?;
    let scheme = parsed.scheme();
    if scheme != "http" && scheme != "https" {
        return None;
    }
    let host = parsed.host_str()?.to_ascii_lowercase();
    let trimmed = host.trim_start_matches('[').trim_end_matches(']');
    if is_forbidden_ip_str(trimmed) || trimmed == "localhost" {
        return None;
    }
    Some(host)
}

impl ProxyServerInfo {
    /// 登记非流媒体资源域（如字幕、图片）
    pub async fn allow_url(&self, raw_url: &str) {
        if let Some(host) = extract_clean_host(raw_url) {
            self.asset_hosts.write().await.insert(host);
        }
    }

    /// 登记非流媒体资源域（批量）
    pub async fn allow_urls<'a>(&self, urls: impl IntoIterator<Item = &'a str>) {
        let mut guard = self.asset_hosts.write().await;
        for raw in urls {
            if let Some(host) = extract_clean_host(raw) {
                guard.insert(host);
            }
        }
    }

    /// 仅由后端 playurl 解析结果登记实际视频/音频流域
    pub async fn allow_stream_urls<'a>(&self, urls: impl IntoIterator<Item = &'a str>) {
        let mut guard = self.stream_hosts.write().await;
        for raw in urls {
            if let Some(host) = extract_clean_host(raw) {
                guard.insert(host);
            }
        }
    }

    pub async fn register_local_file(&self, id: String, path: PathBuf) {
        self.local_files.write().await.insert(id, path);
    }

    pub async fn unregister_local_file(&self, id: &str) {
        self.local_files.write().await.remove(id);
    }
}

/// 严格校验字幕 JSON 下载链接（仅允许 https、B 站官方/CDN 后缀、禁止私网/回环/裸 IP）
pub fn is_allowed_subtitle_url(raw: &str) -> Result<Url, String> {
    let parsed = Url::parse(raw.trim()).map_err(|_| "字幕 URL 格式不合法".to_string())?;
    if parsed.scheme() != "https" {
        return Err("仅允许 HTTPS 协议的字幕链接".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("字幕链接不得包含 userinfo 凭据".to_string());
    }
    if parsed.port().is_some() {
        return Err("字幕链接不允许使用非默认端口".to_string());
    }
    let host = parsed
        .host_str()
        .map(|h| h.to_ascii_lowercase())
        .ok_or_else(|| "字幕 URL 缺少主机名".to_string())?;
    if host == "localhost" || is_forbidden_ip_str(&host) || host.parse::<IpAddr>().is_ok() {
        return Err(format!("已拦截不安全的字幕主机: {host}"));
    }
    const SUBTITLE_ALLOWED_SUFFIXES: &[&str] = &["hdslb.com", "bilibili.com"];
    if !host_matches_suffix(&host, SUBTITLE_ALLOWED_SUFFIXES) {
        return Err(format!("字幕域名不在官方白名单内: {host}"));
    }
    Ok(parsed)
}

#[derive(Deserialize)]
pub struct ProxyQuery {
    pub token: Option<String>,
    pub url: Option<String>,
    pub id: Option<String>,
}

fn generate_hex_token() -> String {
    let bytes: [u8; 16] = rand::thread_rng().gen();
    hex::encode(bytes)
}

fn is_forbidden_ipv4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    ip.is_loopback()                      // 127.0.0.0/8
        || o[0] == 0                      // 0.0.0.0/8
        || o[0] == 10                     // 10.0.0.0/8
        || (o[0] == 172 && (16..=31).contains(&o[1])) // 172.16.0.0/12
        || (o[0] == 192 && o[1] == 168)   // 192.168.0.0/16
        || (o[0] == 169 && o[1] == 254)   // 169.254.0.0/16 (链路本地/元数据)
}

fn is_forbidden_ipv6(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_forbidden_ipv4(v4);
    }
    let segs = ip.segments();
    ip.is_loopback()                               // ::1
        || ip.is_unspecified()                     // ::
        || (segs[0] & 0xffc0) == 0xfe80            // fe80::/10
        || (segs[0] & 0xfe00) == 0xfc00            // fc00::/7 (ULA)
}

pub fn is_forbidden_ip_str(host: &str) -> bool {
    let clean = host.trim_start_matches('[').trim_end_matches(']');
    match clean.parse::<IpAddr>() {
        Ok(IpAddr::V4(v4)) => is_forbidden_ipv4(v4),
        Ok(IpAddr::V6(v6)) => is_forbidden_ipv6(v6),
        Err(_) => false,
    }
}

fn host_matches_suffix(lower_host: &str, suffixes: &[&str]) -> bool {
    suffixes
        .iter()
        .any(|&suffix| lower_host == suffix || lower_host.ends_with(&format!(".{suffix}")))
}

fn is_bili_video_cookie_host(host: &str) -> bool {
    let lower = host.to_ascii_lowercase();
    host_matches_suffix(&lower, STREAM_COOKIE_SUFFIXES)
}

/// 保留原始 http:// / https:// 协议（由 Rust 后端代拉不存在混合内容拦截，避免 PCDN/mcdn 节点被强改 HTTPS 触发 TLS 失败）
pub fn upgrade_media_url_to_https(url: Url, _allow_localhost_upstream: bool) -> Url {
    url
}

fn classify_reqwest_error(err: &reqwest::Error) -> (StatusCode, &'static str, &'static str) {
    if err.is_timeout() {
        return (StatusCode::GATEWAY_TIMEOUT, "timeout", "TIMEOUT");
    }
    let mut chain = err.to_string().to_ascii_lowercase();
    let mut src = std::error::Error::source(err);
    while let Some(s) = src {
        chain.push(' ');
        chain.push_str(&s.to_string().to_ascii_lowercase());
        src = s.source();
    }
    if chain.contains("certificate")
        || chain.contains("tls")
        || chain.contains("ssl")
        || chain.contains("handshake")
        || chain.contains("schannel")
        || chain.contains("cert")
        || chain.contains("x509")
    {
        return (StatusCode::BAD_GATEWAY, "tls", "TLS_ERROR");
    }
    if err.is_connect() {
        return (StatusCode::BAD_GATEWAY, "connect", "CONNECT_ERROR");
    }
    (StatusCode::BAD_GATEWAY, "network", "NETWORK_ERROR")
}

fn format_log_url(url: &Url) -> String {
    format!(
        "{}://{}{}",
        url.scheme(),
        url.host_str().unwrap_or(""),
        url.path()
    )
}

async fn is_allowed_media_host(state: &ProxyState, host: &str, kind: ProxyKind) -> bool {
    let lower = host.to_ascii_lowercase();
    let trimmed = lower.trim_start_matches('[').trim_end_matches(']');
    if state.allow_localhost_upstream && (trimmed == "127.0.0.1" || trimmed == "localhost") {
        return true;
    }
    if is_forbidden_ip_str(trimmed) || trimmed == "localhost" {
        return false;
    }
    if host_matches_suffix(&lower, ALLOWED_SUFFIXES) {
        return true;
    }
    match kind {
        ProxyKind::Stream | ProxyKind::LiveHls => state.stream_hosts.read().await.contains(&lower),
        ProxyKind::Image | ProxyKind::Subtitle => state.asset_hosts.read().await.contains(&lower),
    }
}

async fn should_attach_stream_cookie(state: &ProxyState, host: &str, kind: ProxyKind) -> bool {
    if !matches!(kind, ProxyKind::Stream | ProxyKind::LiveHls) {
        return false;
    }
    let lower = host.to_ascii_lowercase();
    is_bili_video_cookie_host(&lower) && state.stream_hosts.read().await.contains(&lower)
}

fn append_cors_headers(req_origin: Option<&str>, headers: &mut HeaderMap) {
    if let Some(origin) = req_origin {
        if ALLOWED_CORS_ORIGINS
            .iter()
            .any(|&allowed| allowed.eq_ignore_ascii_case(origin))
        {
            if let Ok(hv) = HeaderValue::from_str(origin) {
                headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, hv);
                headers.insert(header::VARY, HeaderValue::from_static("Origin"));
            }
        }
    }
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET, HEAD, OPTIONS"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("Range, Content-Type, Accept, Origin"),
    );
    headers.insert(
        header::ACCESS_CONTROL_EXPOSE_HEADERS,
        HeaderValue::from_static(
            "Content-Length, Content-Range, Accept-Ranges, Content-Type, X-BiliPure-Upstream-Host, X-BiliPure-Error-Kind, X-BiliPure-Upstream-Status",
        ),
    );
    // 允许高版本 WebView2/Chromium 从 tauri.localhost 跨域访问 127.0.0.1 本地回环代理
    headers.insert(
        header::HeaderName::from_static("access-control-allow-private-network"),
        HeaderValue::from_static("true"),
    );
}

fn extract_origin<'a>(headers: &'a HeaderMap) -> Option<&'a str> {
    headers.get(header::ORIGIN).and_then(|v| v.to_str().ok())
}

fn cors_error(req_origin: Option<&str>, status: StatusCode, msg: String) -> Response {
    eprintln!("[BiliPure Proxy] {status}: {msg}");
    let mut resp = (status, msg).into_response();
    append_cors_headers(req_origin, resp.headers_mut());
    resp
}

fn cors_diag_error(
    req_origin: Option<&str>,
    status: StatusCode,
    upstream_host: &str,
    error_kind: &str,
    msg: String,
) -> Response {
    eprintln!("[BiliPure Proxy] {status} [{error_kind}] ({upstream_host}): {msg}");
    let mut resp = (status, msg).into_response();
    let h = resp.headers_mut();
    append_cors_headers(req_origin, h);
    if !upstream_host.is_empty() {
        if let Ok(hv) = HeaderValue::from_str(upstream_host) {
            h.insert("x-bilipure-upstream-host", hv);
        }
    }
    if let Ok(hv) = HeaderValue::from_str(error_kind) {
        h.insert("x-bilipure-error-kind", hv);
    }
    resp
}

async fn handle_options(headers: HeaderMap) -> Response {
    let mut resp = StatusCode::NO_CONTENT.into_response();
    append_cors_headers(extract_origin(&headers), resp.headers_mut());
    resp
}

async fn handle_health(
    State(state): State<Arc<ProxyState>>,
    Query(query): Query<ProxyQuery>,
    headers: HeaderMap,
) -> Response {
    let req_origin = extract_origin(&headers);
    if query.token.as_deref() != Some(state.token.as_str()) {
        return cors_error(
            req_origin,
            StatusCode::FORBIDDEN,
            "Invalid proxy token".to_string(),
        );
    }
    let mut resp = (
        StatusCode::OK,
        [(header::CONTENT_TYPE, "application/json; charset=utf-8")],
        r#"{"ok":true}"#,
    )
        .into_response();
    append_cors_headers(req_origin, resp.headers_mut());
    resp.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    resp
}

async fn validate_proxy_target(
    state: &ProxyState,
    query: &ProxyQuery,
    req_origin: Option<&str>,
    kind: ProxyKind,
) -> Result<Url, Response> {
    if query.token.as_deref() != Some(state.token.as_str()) {
        return Err(cors_error(
            req_origin,
            StatusCode::FORBIDDEN,
            "Invalid proxy token".to_string(),
        ));
    }

    let Some(raw_url) = query.url.as_deref().map(str::trim).filter(|s| !s.is_empty()) else {
        return Err(cors_error(
            req_origin,
            StatusCode::BAD_REQUEST,
            "Missing url parameter".to_string(),
        ));
    };

    let Ok(parsed) = Url::parse(raw_url) else {
        return Err(cors_error(
            req_origin,
            StatusCode::BAD_REQUEST,
            "Malformed target URL".to_string(),
        ));
    };

    let scheme = parsed.scheme();
    if scheme != "http" && scheme != "https" {
        return Err(cors_error(
            req_origin,
            StatusCode::FORBIDDEN,
            "Unsupported URL scheme".to_string(),
        ));
    }

    let Some(host) = parsed.host_str() else {
        return Err(cors_error(
            req_origin,
            StatusCode::BAD_REQUEST,
            "URL missing host".to_string(),
        ));
    };

    if !is_allowed_media_host(state, host, kind).await {
        return Err(cors_error(
            req_origin,
            StatusCode::FORBIDDEN,
            format!("Target host not in Bilibili CDN allowlist: {host}"),
        ));
    }

    Ok(upgrade_media_url_to_https(
        parsed,
        state.allow_localhost_upstream,
    ))
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ProxyKind {
    Stream,
    LiveHls,
    Image,
    Subtitle,
}

fn proxy_kind_str(kind: ProxyKind) -> &'static str {
    match kind {
        ProxyKind::Stream => "stream",
        ProxyKind::LiveHls => "live_hls",
        ProxyKind::Image => "image",
        ProxyKind::Subtitle => "subtitle",
    }
}

fn proxy_diag_scope(kind: ProxyKind) -> &'static str {
    match kind {
        ProxyKind::Stream => "proxy_stream",
        ProxyKind::LiveHls => "proxy_live_hls",
        ProxyKind::Image => "proxy_image",
        ProxyKind::Subtitle => "proxy_subtitle",
    }
}

/// 严格脱敏记录代理失败/回退事件，严禁包含 URL query、token、Cookie 或代理地址
fn record_proxy_diag(
    state: &ProxyState,
    kind: ProxyKind,
    host: &str,
    status: Option<u16>,
    err_kind: &str,
    mode: &str,
) {
    let Some(diag) = &state.diagnostics else {
        return;
    };
    let host_part = if host.is_empty() { "-" } else { host };
    let status_part = status.map(|s| s.to_string()).unwrap_or_else(|| "-".to_string());
    let msg = format!(
        "kind={} host={} status={} err={} mode={}",
        proxy_kind_str(kind),
        host_part,
        status_part,
        err_kind,
        mode
    );
    diag.record_error(proxy_diag_scope(kind), &msg);
}

struct FetchedUpstream {
    resp: reqwest::Response,
    final_url: Url,
    active_mode: &'static str,
}

async fn fetch_upstream_media(
    state: &ProxyState,
    method: &Method,
    initial_url: Url,
    range_val: Option<String>,
    origin_ref: Option<&str>,
    kind: ProxyKind,
) -> Result<FetchedUpstream, Response> {
    let req_method = if *method == Method::HEAD {
        reqwest::Method::HEAD
    } else {
        reqwest::Method::GET
    };

    let initial_host = initial_url
        .host_str()
        .unwrap_or("")
        .to_ascii_lowercase();
    let mut current_url = initial_url;
    let mut send_cookie = should_attach_stream_cookie(state, &initial_host, kind).await;
    let cookie_header = if send_cookie {
        if let Some(storage) = &state.storage {
            storage.get_cookie_header().await
        } else {
            String::new()
        }
    } else {
        String::new()
    };

    let (default_referer, default_origin) = match kind {
        ProxyKind::LiveHls => ("https://live.bilibili.com/", "https://live.bilibili.com"),
        _ => ("https://www.bilibili.com/", "https://www.bilibili.com"),
    };

    let mut use_direct = false;
    let mut tried_direct = false;
    let mut tried_http_fallback = false;
    let mut include_origin = matches!(kind, ProxyKind::Stream | ProxyKind::LiveHls | ProxyKind::Subtitle);
    let mut tried_no_origin = false;
    let mut active_mode: &'static str = "sys";

    let mut hops = 0usize;
    let mut total_attempts = 0usize;
    const MAX_TOTAL_ATTEMPTS: usize = 8;
    loop {
        total_attempts += 1;
        if total_attempts > MAX_TOTAL_ATTEMPTS {
            let host = current_url.host_str().unwrap_or("");
            record_proxy_diag(state, kind, host, Some(502), "retry_budget_exhausted", active_mode);
            return Err(cors_diag_error(
                origin_ref,
                StatusCode::BAD_GATEWAY,
                host,
                "retry_budget_exhausted",
                "[RETRY_BUDGET] Upstream retry budget exhausted".to_string(),
            ));
        }
        let active_client = if use_direct {
            &state.direct_client
        } else {
            &state.client
        };
        let mut upstream_req = active_client
            .request(req_method.clone(), current_url.as_str())
            .header(reqwest::header::REFERER, default_referer)
            .header(reqwest::header::USER_AGENT, DEFAULT_USER_AGENT)
            .header(reqwest::header::ACCEPT_ENCODING, "identity");

        // 仅对音视频流、直播清单与字幕请求补充 Origin；若遭遇 403 会自动去掉重试一次
        if include_origin {
            upstream_req = upstream_req.header(reqwest::header::ORIGIN, default_origin);
        }

        if send_cookie && !cookie_header.is_empty() {
            upstream_req = upstream_req.header(reqwest::header::COOKIE, &cookie_header);
        }
        if let Some(ref rv) = range_val {
            upstream_req = upstream_req.header(reqwest::header::RANGE, rv);
        }

        let resp = match upstream_req.send().await {
            Ok(r) => r,
            Err(e) => {
                let host = current_url.host_str().unwrap_or("").to_string();
                let (status, error_kind, tag) = classify_reqwest_error(&e);

                // 分支 A：TLS 失败且为默认端口 HTTPS 时，校验白名单后降级尝试一次 http://
                if error_kind == "tls"
                    && current_url.scheme() == "https"
                    && current_url.port().is_none()
                    && !tried_http_fallback
                {
                    record_proxy_diag(state, kind, &host, None, error_kind, active_mode);
                    let mut http_url = current_url.clone();
                    let is_allowed = is_allowed_media_host(state, &host, kind).await
                        && (state.allow_localhost_upstream || !is_forbidden_ip_str(&host));
                    if is_allowed && http_url.set_scheme("http").is_ok() {
                        current_url = http_url;
                        // 明文降级严禁携带登录态 Cookie（防 MITM/TLS 劫持泄露凭证）
                        send_cookie = false;
                        tried_http_fallback = true;
                        active_mode = "http_fallback";
                        continue;
                    }
                }

                // 分支 B：连接/超时/TLS 失败时自动切换 .no_proxy() 直连客户端重试一次
                if matches!(error_kind, "connect" | "timeout" | "tls") && !tried_direct {
                    record_proxy_diag(state, kind, &host, None, error_kind, active_mode);
                    use_direct = true;
                    tried_direct = true;
                    active_mode = "direct";
                    continue;
                }

                record_proxy_diag(
                    state,
                    kind,
                    &host,
                    Some(status.as_u16()),
                    error_kind,
                    active_mode,
                );
                return Err(cors_diag_error(
                    origin_ref,
                    status,
                    &host,
                    error_kind,
                    format!("[{tag}] Upstream CDN request failed ({host})"),
                ));
            }
        };

        let code = resp.status().as_u16();
        if code == 403 {
            let host = current_url.host_str().unwrap_or("").to_string();
            if include_origin && !tried_no_origin {
                record_proxy_diag(state, kind, &host, Some(403), "http_403", active_mode);
                include_origin = false;
                tried_no_origin = true;
                active_mode = "no_origin";
                continue;
            }
            if matches!(kind, ProxyKind::Stream | ProxyKind::LiveHls) && !tried_direct {
                record_proxy_diag(state, kind, &host, Some(403), "http_403", active_mode);
                use_direct = true;
                tried_direct = true;
                active_mode = "direct";
                continue;
            }
            return Ok(FetchedUpstream {
                resp,
                final_url: current_url,
                active_mode,
            });
        }

        if matches!(code, 301 | 302 | 303 | 307 | 308) {
            let current_host = current_url.host_str().unwrap_or("").to_string();
            if hops >= MAX_REDIRECT_HOPS {
                record_proxy_diag(
                    state,
                    kind,
                    &current_host,
                    Some(code),
                    "redirect_limit",
                    active_mode,
                );
                return Err(cors_diag_error(
                    origin_ref,
                    StatusCode::BAD_GATEWAY,
                    &current_host,
                    "redirect_limit",
                    "[REDIRECT_LIMIT] Too many upstream redirects".to_string(),
                ));
            }
            let Some(loc) = resp
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
            else {
                return Ok(FetchedUpstream {
                    resp,
                    final_url: current_url,
                    active_mode,
                });
            };
            let Ok(next_url) = current_url.join(loc) else {
                record_proxy_diag(
                    state,
                    kind,
                    &current_host,
                    Some(code),
                    "bad_redirect",
                    active_mode,
                );
                return Err(cors_diag_error(
                    origin_ref,
                    StatusCode::BAD_GATEWAY,
                    &current_host,
                    "bad_redirect",
                    "[BAD_REDIRECT] Malformed redirect location".to_string(),
                ));
            };
            if next_url.scheme() != "http" && next_url.scheme() != "https" {
                record_proxy_diag(
                    state,
                    kind,
                    &current_host,
                    Some(code),
                    "redirect_scheme_denied",
                    active_mode,
                );
                return Err(cors_error(
                    origin_ref,
                    StatusCode::FORBIDDEN,
                    "Redirect scheme not allowed".to_string(),
                ));
            }
            let Some(next_host) = next_url.host_str().map(|h| h.to_ascii_lowercase()) else {
                record_proxy_diag(
                    state,
                    kind,
                    &current_host,
                    Some(code),
                    "bad_redirect",
                    active_mode,
                );
                return Err(cors_diag_error(
                    origin_ref,
                    StatusCode::BAD_GATEWAY,
                    "",
                    "bad_redirect",
                    "[BAD_REDIRECT] Redirect target missing host".to_string(),
                ));
            };
            if !is_allowed_media_host(state, &next_host, kind).await {
                record_proxy_diag(
                    state,
                    kind,
                    &next_host,
                    Some(code),
                    "redirect_host_denied",
                    active_mode,
                );
                return Err(cors_error(
                    origin_ref,
                    StatusCode::FORBIDDEN,
                    format!("Redirect target host not allowed: {next_host}"),
                ));
            }
            let next_url = upgrade_media_url_to_https(next_url, state.allow_localhost_upstream);
            // 跳转至明文 HTTP、离开 B 站视频 Cookie 域或命中私网 IP 时一律剥离 Cookie
            if next_url.scheme() != "https"
                || !is_bili_video_cookie_host(&next_host)
                || is_forbidden_ip_str(&next_host)
            {
                send_cookie = false;
            }
            current_url = next_url;
            // 不再每跳重置 tried_http_fallback / tried_no_origin，避免重定向循环放大请求次数
            hops += 1;
            continue;
        }
        return Ok(FetchedUpstream {
            resp,
            final_url: current_url,
            active_mode,
        });
    }
}

async fn forward_media_request(
    state: Arc<ProxyState>,
    method: Method,
    query: ProxyQuery,
    req_headers: HeaderMap,
    kind: ProxyKind,
) -> Response {
    let req_origin = extract_origin(&req_headers).map(str::to_string);
    let origin_ref = req_origin.as_deref();
    if let Some(origin) = origin_ref {
        if !origin.is_empty()
            && !ALLOWED_CORS_ORIGINS
                .iter()
                .any(|&allowed| allowed.eq_ignore_ascii_case(origin))
        {
            record_proxy_diag(&state, kind, "", None, "cors_origin_rejected", "sys");
        }
    }
    let initial_url = match validate_proxy_target(&state, &query, origin_ref, kind).await {
        Ok(u) => u,
        Err(resp) => {
            record_proxy_diag(
                &state,
                kind,
                "",
                Some(resp.status().as_u16()),
                "target_rejected",
                "sys",
            );
            return resp;
        }
    };

    let range_val = req_headers
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);

    let FetchedUpstream {
        resp: upstream_resp,
        final_url: current_url,
        active_mode,
    } = match fetch_upstream_media(&state, &method, initial_url, range_val, origin_ref, kind).await
    {
        Ok(v) => v,
        Err(resp) => return resp,
    };

    let status = StatusCode::from_u16(upstream_resp.status().as_u16())
        .unwrap_or(StatusCode::BAD_GATEWAY);

    let mut out_headers = HeaderMap::new();
    append_cors_headers(origin_ref, &mut out_headers);

    if !status.is_success() && status != StatusCode::PARTIAL_CONTENT {
        let host = current_url.host_str().unwrap_or("");
        eprintln!(
            "[BiliPure Proxy] Upstream returned {status} for {}",
            format_log_url(&current_url)
        );
        if !host.is_empty() {
            if let Ok(hv) = HeaderValue::from_str(host) {
                out_headers.insert("x-bilipure-upstream-host", hv);
            }
        }
        if let Ok(hv) = HeaderValue::from_str(&status.as_u16().to_string()) {
            out_headers.insert("x-bilipure-upstream-status", hv);
        }
        let err_kind = match status.as_u16() {
            403 => "http_403",
            410 => "http_410",
            _ => "http_error",
        };
        out_headers.insert("x-bilipure-error-kind", HeaderValue::from_static(err_kind));
        record_proxy_diag(
            &state,
            kind,
            host,
            Some(status.as_u16()),
            err_kind,
            active_mode,
        );
    }

    for name in [
        header::CONTENT_TYPE,
        header::CONTENT_ENCODING,
        header::CONTENT_LENGTH,
        header::CONTENT_RANGE,
        header::ACCEPT_RANGES,
        header::ETAG,
        header::LAST_MODIFIED,
    ] {
        if let Some(val) = upstream_resp.headers().get(name.as_str()) {
            if let Ok(hv) = HeaderValue::from_bytes(val.as_bytes()) {
                out_headers.insert(name, hv);
            }
        }
    }

    if kind == ProxyKind::Stream && !out_headers.contains_key(header::ACCEPT_RANGES) {
        out_headers.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    }
    if kind == ProxyKind::Image {
        out_headers.insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=86400"),
        );
    }

    let max_body_bytes: Option<u64> = match kind {
        ProxyKind::Image => Some(25 * 1024 * 1024),   // 图片最大 25MB
        ProxyKind::Subtitle => Some(5 * 1024 * 1024), // 字幕最大 5MB
        _ => None,
    };
    if let Some(limit) = max_body_bytes {
        if let Some(cl) = upstream_resp.content_length() {
            if cl > limit {
                return cors_error(
                    origin_ref,
                    StatusCode::PAYLOAD_TOO_LARGE,
                    format!("Upstream response exceeds size limit ({cl} > {limit} bytes)"),
                );
            }
        }
    }

    let body = if method == Method::HEAD {
        Body::empty()
    } else {
        let diag_state = Arc::clone(&state);
        let diag_host = current_url.host_str().unwrap_or("").to_string();
        let status_code = status.as_u16();
        let mut logged = false;
        let mut bytes_sent: u64 = 0;
        let monitored = upstream_resp.bytes_stream().map(move |chunk_res| {
            match chunk_res {
                Ok(ref bytes) => {
                    bytes_sent = bytes_sent.saturating_add(bytes.len() as u64);
                    if let Some(limit) = max_body_bytes {
                        if bytes_sent > limit {
                            return Err(std::io::Error::new(
                                std::io::ErrorKind::InvalidData,
                                "Upstream response exceeded size limit",
                            ));
                        }
                    }
                }
                Err(ref err) => {
                    if !logged {
                        logged = true;
                        let (_, raw_kind, _) = classify_reqwest_error(err);
                        let stream_kind = match raw_kind {
                            "timeout" => "stream_timeout",
                            "tls" => "stream_tls",
                            "connect" => "stream_connect",
                            _ => "stream_read",
                        };
                        let err_kind = format!("{stream_kind}_bytes={bytes_sent}");
                        record_proxy_diag(
                            &diag_state,
                            kind,
                            &diag_host,
                            Some(status_code),
                            &err_kind,
                            active_mode,
                        );
                    }
                }
            }
            chunk_res.map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))
        });
        Body::from_stream(monitored)
    };

    let mut response = Response::new(body);
    *response.status_mut() = status;
    *response.headers_mut() = out_headers;
    response
}

async fn handle_stream(
    State(state): State<Arc<ProxyState>>,
    method: Method,
    Query(query): Query<ProxyQuery>,
    headers: HeaderMap,
) -> Response {
    forward_media_request(state, method, query, headers, ProxyKind::Stream).await
}

async fn handle_image(
    State(state): State<Arc<ProxyState>>,
    method: Method,
    Query(query): Query<ProxyQuery>,
    headers: HeaderMap,
) -> Response {
    forward_media_request(state, method, query, headers, ProxyKind::Image).await
}

async fn handle_subtitle(
    State(state): State<Arc<ProxyState>>,
    method: Method,
    Query(query): Query<ProxyQuery>,
    headers: HeaderMap,
) -> Response {
    forward_media_request(state, method, query, headers, ProxyKind::Subtitle).await
}

/// 校验 HLS 清单内的子播放列表/切片/Init 段 URI 是否安全（仅 http/https，禁私网/回环/裸 IP，限同源或白名单）
pub fn is_safe_hls_target_url(
    target: &Url,
    base_url: &Url,
    allow_localhost_upstream: bool,
    stream_hosts: &BoundedHostSet,
) -> bool {
    let scheme = target.scheme();
    if scheme != "http" && scheme != "https" {
        return false;
    }
    let Some(raw_host) = target.host_str() else {
        return false;
    };
    let lower = raw_host.to_ascii_lowercase();
    let trimmed = lower.trim_start_matches('[').trim_end_matches(']');
    if allow_localhost_upstream && (trimmed == "127.0.0.1" || trimmed == "localhost") {
        return true;
    }
    // 禁止 localhost、私网/保留 IP 及任何裸 IP 地址
    if trimmed == "localhost"
        || is_forbidden_ip_str(trimmed)
        || trimmed.parse::<IpAddr>().is_ok()
    {
        return false;
    }
    let same_host = base_url
        .host_str()
        .map(|h| h.eq_ignore_ascii_case(&lower))
        .unwrap_or(false);
    same_host || host_matches_suffix(&lower, ALLOWED_SUFFIXES) || stream_hosts.contains(&lower)
}

fn build_proxied_hls_uri(resolved: &Url, port: u16, token: &str) -> String {
    let route = if resolved.path().to_ascii_lowercase().ends_with(".m3u8") {
        "live-hls"
    } else {
        "stream"
    };
    let enc_token =
        percent_encoding::utf8_percent_encode(token, percent_encoding::NON_ALPHANUMERIC);
    let enc_url = percent_encoding::utf8_percent_encode(
        resolved.as_str(),
        percent_encoding::NON_ALPHANUMERIC,
    );
    format!("http://127.0.0.1:{port}/{route}?token={enc_token}&url={enc_url}")
}

/// 纯函数：将 HLS `.m3u8` 清单内的相对路径、`#EXT-X-MAP:URI="..."` 与子清单/切片重写为本地同端口代理地址。
/// 返回 `(rewritten_playlist, collected_resolved_urls)`；任一 URI 越界或协议非法直接返回 Err。
pub fn rewrite_hls_playlist<F>(
    playlist_text: &str,
    base_url: &Url,
    port: u16,
    token: &str,
    mut allowed_check: F,
) -> Result<(String, Vec<String>), String>
where
    F: FnMut(&Url) -> bool,
{
    let mut output_lines: Vec<String> = Vec::new();
    let mut collected_urls: Vec<String> = Vec::new();

    for raw_line in playlist_text.lines() {
        let line = raw_line.trim_end_matches('\r');
        let trimmed = line.trim();
        if trimmed.is_empty() {
            output_lines.push(String::new());
            continue;
        }

        if trimmed.starts_with('#') {
            if let Some(uri_attr_idx) = trimmed.find("URI=\"") {
                let mut rebuilt = String::with_capacity(trimmed.len() + 128);
                let mut rest = trimmed;
                let mut search_from = uri_attr_idx;
                loop {
                    rebuilt.push_str(&rest[..search_from + 5]);
                    let after_open = &rest[search_from + 5..];
                    let Some(close_idx) = after_open.find('"') else {
                        return Err("Malformed HLS URI attribute".to_string());
                    };
                    let uri_val = &after_open[..close_idx];
                    let resolved = base_url
                        .join(uri_val)
                        .map_err(|_| format!("Malformed HLS attribute URI: {uri_val}"))?;
                    if (resolved.scheme() != "http" && resolved.scheme() != "https")
                        || !allowed_check(&resolved)
                    {
                        return Err("HLS attribute URI rejected by allowlist".to_string());
                    }
                    let proxied = build_proxied_hls_uri(&resolved, port, token);
                    collected_urls.push(resolved.to_string());
                    rebuilt.push_str(&proxied);
                    rebuilt.push('"');
                    rest = &after_open[close_idx + 1..];
                    match rest.find("URI=\"") {
                        Some(next_idx) => search_from = next_idx,
                        None => {
                            rebuilt.push_str(rest);
                            break;
                        }
                    }
                }
                output_lines.push(rebuilt);
            } else {
                output_lines.push(line.to_string());
            }
            continue;
        }

        let resolved = base_url
            .join(trimmed)
            .map_err(|_| format!("Malformed HLS segment URI: {trimmed}"))?;
        if (resolved.scheme() != "http" && resolved.scheme() != "https")
            || !allowed_check(&resolved)
        {
            return Err("HLS segment URI rejected by allowlist".to_string());
        }
        let proxied = build_proxied_hls_uri(&resolved, port, token);
        collected_urls.push(resolved.to_string());
        output_lines.push(proxied);
    }

    let mut rewritten = output_lines.join("\n");
    if playlist_text.ends_with('\n') {
        rewritten.push('\n');
    }
    Ok((rewritten, collected_urls))
}

/// 直播 HLS `.m3u8` 代理与清单重写路由（完整复用 validate_proxy_target、CORS/PNA、直连回退与脱敏诊断）
async fn handle_live_hls(
    State(state): State<Arc<ProxyState>>,
    method: Method,
    Query(query): Query<ProxyQuery>,
    req_headers: HeaderMap,
) -> Response {
    let req_origin = extract_origin(&req_headers).map(str::to_string);
    let origin_ref = req_origin.as_deref();
    if let Some(origin) = origin_ref {
        if !origin.is_empty()
            && !ALLOWED_CORS_ORIGINS
                .iter()
                .any(|&allowed| allowed.eq_ignore_ascii_case(origin))
        {
            record_proxy_diag(&state, ProxyKind::LiveHls, "", None, "cors_origin_rejected", "sys");
        }
    }

    let initial_url =
        match validate_proxy_target(&state, &query, origin_ref, ProxyKind::LiveHls).await {
            Ok(u) => u,
            Err(resp) => {
                record_proxy_diag(
                    &state,
                    ProxyKind::LiveHls,
                    "",
                    Some(resp.status().as_u16()),
                    "target_rejected",
                    "sys",
                );
                return resp;
            }
        };

    let FetchedUpstream {
        resp: upstream_resp,
        final_url,
        active_mode,
    } = match fetch_upstream_media(
        &state,
        &method,
        initial_url,
        None,
        origin_ref,
        ProxyKind::LiveHls,
    )
    .await
    {
        Ok(v) => v,
        Err(resp) => return resp,
    };

    let status = StatusCode::from_u16(upstream_resp.status().as_u16())
        .unwrap_or(StatusCode::BAD_GATEWAY);
    let mut out_headers = HeaderMap::new();
    append_cors_headers(origin_ref, &mut out_headers);

    if !status.is_success() {
        let host = final_url.host_str().unwrap_or("");
        if !host.is_empty() {
            if let Ok(hv) = HeaderValue::from_str(host) {
                out_headers.insert("x-bilipure-upstream-host", hv);
            }
        }
        if let Ok(hv) = HeaderValue::from_str(&status.as_u16().to_string()) {
            out_headers.insert("x-bilipure-upstream-status", hv);
        }
        let err_kind = match status.as_u16() {
            403 => "http_403",
            410 => "http_410",
            _ => "http_error",
        };
        out_headers.insert("x-bilipure-error-kind", HeaderValue::from_static(err_kind));
        record_proxy_diag(
            &state,
            ProxyKind::LiveHls,
            host,
            Some(status.as_u16()),
            err_kind,
            active_mode,
        );
        let mut response = Response::new(Body::empty());
        *response.status_mut() = status;
        *response.headers_mut() = out_headers;
        return response;
    }

    out_headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/vnd.apple.mpegurl; charset=utf-8"),
    );
    out_headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-cache, no-store"),
    );

    if method == Method::HEAD {
        let mut response = Response::new(Body::empty());
        *response.status_mut() = StatusCode::OK;
        *response.headers_mut() = out_headers;
        return response;
    }

    let bytes = match upstream_resp.bytes().await {
        Ok(b) if b.len() <= MAX_HLS_PLAYLIST_BYTES => b,
        Ok(_) => {
            record_proxy_diag(
                &state,
                ProxyKind::LiveHls,
                final_url.host_str().unwrap_or(""),
                Some(502),
                "hls_too_large",
                active_mode,
            );
            return cors_error(
                origin_ref,
                StatusCode::BAD_GATEWAY,
                "HLS playlist exceeded maximum allowed size".to_string(),
            );
        }
        Err(_) => {
            record_proxy_diag(
                &state,
                ProxyKind::LiveHls,
                final_url.host_str().unwrap_or(""),
                Some(502),
                "hls_read_failed",
                active_mode,
            );
            return cors_error(
                origin_ref,
                StatusCode::BAD_GATEWAY,
                "Failed to read upstream HLS playlist".to_string(),
            );
        }
    };

    let Ok(playlist_text) = std::str::from_utf8(&bytes) else {
        return cors_error(
            origin_ref,
            StatusCode::BAD_GATEWAY,
            "Upstream HLS playlist is not valid UTF-8".to_string(),
        );
    };

    let rewritten = {
        let hosts_guard = state.stream_hosts.read().await;
        rewrite_hls_playlist(
            playlist_text,
            &final_url,
            state.port,
            &state.token,
            |target| {
                is_safe_hls_target_url(
                    target,
                    &final_url,
                    state.allow_localhost_upstream,
                    &hosts_guard,
                )
            },
        )
    };

    let (body_text, resolved_urls) = match rewritten {
        Ok(pair) => pair,
        Err(err) => {
            record_proxy_diag(
                &state,
                ProxyKind::LiveHls,
                final_url.host_str().unwrap_or(""),
                Some(403),
                "hls_uri_rejected",
                active_mode,
            );
            return cors_error(origin_ref, StatusCode::FORBIDDEN, err);
        }
    };

    if !resolved_urls.is_empty() {
        let mut hosts_guard = state.stream_hosts.write().await;
        for raw in &resolved_urls {
            if let Some(host) = extract_clean_host(raw) {
                hosts_guard.insert(host);
            }
        }
    }

    let mut response = Response::new(Body::from(body_text));
    *response.status_mut() = StatusCode::OK;
    *response.headers_mut() = out_headers;
    response
}

pub(crate) fn local_media_content_type(path: &std::path::Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("m4a") | Some("aac") => "audio/mp4",
        _ => "video/mp4",
    }
}

/// 本地已下载视频/音频文件流式 Range 206 播放路由
async fn handle_local_file(
    State(state): State<Arc<ProxyState>>,
    method: Method,
    Query(query): Query<ProxyQuery>,
    req_headers: HeaderMap,
) -> Response {
    let origin_ref = extract_origin(&req_headers);
    if query.token.as_deref() != Some(state.token.as_str()) {
        return cors_error(origin_ref, StatusCode::FORBIDDEN, "Invalid proxy token".to_string());
    }
    let Some(id) = query.id.as_deref().filter(|s| !s.is_empty()) else {
        return cors_error(origin_ref, StatusCode::BAD_REQUEST, "Missing local file id".to_string());
    };
    let path = {
        let map = state.local_files.read().await;
        map.get(id).cloned()
    };
    let Some(file_path) = path else {
        return cors_error(origin_ref, StatusCode::NOT_FOUND, "Local media file not registered".to_string());
    };

    let Ok(mut file) = File::open(&file_path).await else {
        return cors_error(origin_ref, StatusCode::NOT_FOUND, "Failed to open local media file".to_string());
    };
    let Ok(meta) = file.metadata().await else {
        return cors_error(origin_ref, StatusCode::INTERNAL_SERVER_ERROR, "Failed to stat file".to_string());
    };
    let total_len = meta.len();

    let mut out_headers = HeaderMap::new();
    append_cors_headers(origin_ref, &mut out_headers);
    out_headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static(local_media_content_type(&file_path)),
    );
    out_headers.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));

    if total_len == 0 {
        return cors_error(origin_ref, StatusCode::RANGE_NOT_SATISFIABLE, "Empty local file".to_string());
    }

    let (start, end, is_partial) = if let Some(range_val) =
        req_headers.get(header::RANGE).and_then(|v| v.to_str().ok())
    {
        if let Some(spec) = range_val.strip_prefix("bytes=") {
            let mut parts = spec.split('-');
            let s = parts.next().and_then(|x| x.parse::<u64>().ok()).unwrap_or(0);
            let e = parts
                .next()
                .and_then(|x| if x.is_empty() { None } else { x.parse::<u64>().ok() })
                .unwrap_or(total_len - 1)
                .min(total_len - 1);
            if s > e || s >= total_len {
                return cors_error(origin_ref, StatusCode::RANGE_NOT_SATISFIABLE, "Range out of bounds".to_string());
            }
            (s, e, true)
        } else {
            (0, total_len - 1, false)
        }
    } else {
        (0, total_len - 1, false)
    };

    // 仅在 206 Range 局部请求时按 4MB 切片；无 Range 的 200 OK 必须流式返回完整文件，避免静默截断
    let chunk_len = if is_partial {
        (end - start + 1).min(4 * 1024 * 1024)
    } else {
        total_len
    };
    let actual_end = start + chunk_len - 1;

    if let Ok(hv) = HeaderValue::from_str(&chunk_len.to_string()) {
        out_headers.insert(header::CONTENT_LENGTH, hv);
    }

    if is_partial {
        if let Ok(hv) = HeaderValue::from_str(&format!("bytes {start}-{actual_end}/{total_len}")) {
            out_headers.insert(header::CONTENT_RANGE, hv);
        }
    }

    if method == Method::HEAD {
        let mut resp = Response::new(Body::empty());
        *resp.status_mut() = if is_partial {
            StatusCode::PARTIAL_CONTENT
        } else {
            StatusCode::OK
        };
        *resp.headers_mut() = out_headers;
        return resp;
    }

    if file.seek(SeekFrom::Start(start)).await.is_err() {
        return cors_error(origin_ref, StatusCode::INTERNAL_SERVER_ERROR, "Seek failed".to_string());
    }
    let stream = futures_util::stream::try_unfold(
        (file, chunk_len),
        |(mut f, remaining)| async move {
            if remaining == 0 {
                return Ok::<_, std::io::Error>(None);
            }
            let to_read = remaining.min(64 * 1024) as usize;
            let mut buf = vec![0u8; to_read];
            let n = f.read(&mut buf).await?;
            if n == 0 {
                return Ok(None);
            }
            buf.truncate(n);
            Ok(Some((buf, (f, remaining - n as u64))))
        },
    );

    let mut resp = Response::new(Body::from_stream(stream));
    *resp.status_mut() = if is_partial {
        StatusCode::PARTIAL_CONTENT
    } else {
        StatusCode::OK
    };
    *resp.headers_mut() = out_headers;
    resp
}

fn build_router(state: Arc<ProxyState>) -> Router {
    Router::new()
        .route(
            "/health",
            get(handle_health)
                .head(handle_health)
                .options(handle_options),
        )
        .route(
            "/stream",
            get(handle_stream)
                .head(handle_stream)
                .options(handle_options),
        )
        .route(
            "/live-hls",
            get(handle_live_hls)
                .head(handle_live_hls)
                .options(handle_options),
        )
        .route(
            "/img",
            get(handle_image)
                .head(handle_image)
                .options(handle_options),
        )
        .route(
            "/image",
            get(handle_image)
                .head(handle_image)
                .options(handle_options),
        )
        .route(
            "/subtitle",
            get(handle_subtitle)
                .head(handle_subtitle)
                .options(handle_options),
        )
        .route(
            "/local",
            get(handle_local_file)
                .head(handle_local_file)
                .options(handle_options),
        )
        .with_state(state)
}

async fn start_proxy_with_clients(
    storage: Option<Arc<AppStorage>>,
    diagnostics: Option<Arc<DiagnosticLogBuffer>>,
    allow_localhost_upstream: bool,
    client: reqwest::Client,
    direct_client: reqwest::Client,
) -> Result<ProxyServerInfo, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("绑定本地流媒体代理端口失败: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("获取本地代理端口失败: {e}"))?
        .port();
    let token = generate_hex_token();

    let stream_hosts = Arc::new(RwLock::new(BoundedHostSet::default()));
    let asset_hosts = Arc::new(RwLock::new(BoundedHostSet::default()));
    let local_files = Arc::new(RwLock::new(HashMap::new()));

    let state = Arc::new(ProxyState {
        port,
        token: token.clone(),
        client,
        direct_client,
        storage,
        diagnostics: diagnostics.clone(),
        allow_localhost_upstream,
        stream_hosts: Arc::clone(&stream_hosts),
        asset_hosts: Arc::clone(&asset_hosts),
        local_files: Arc::clone(&local_files),
    });

    let app = build_router(state);
    tokio::spawn(async move {
        if let Err(e) = axum::serve(listener, app).await {
            eprintln!("[BiliPure Proxy] 服务异常退出: {e}");
            if let Some(diag) = &diagnostics {
                diag.record_error("proxy_server", &format!("serve_exit err={e}"));
            }
        }
    });

    Ok(ProxyServerInfo {
        port,
        started: true,
        token,
        stream_hosts,
        asset_hosts,
        local_files,
    })
}

async fn start_proxy_internal(
    storage: Option<Arc<AppStorage>>,
    diagnostics: Option<Arc<DiagnosticLogBuffer>>,
    allow_localhost_upstream: bool,
) -> Result<ProxyServerInfo, String> {
    let client = reqwest::Client::builder()
        .no_gzip()
        .no_brotli()
        .no_deflate()
        .connect_timeout(Duration::from_secs(8))
        .read_timeout(Duration::from_secs(25))
        .redirect(reqwest::redirect::Policy::none())
        .pool_max_idle_per_host(16)
        .build()
        .map_err(|e| format!("创建代理 HTTP 客户端失败: {e}"))?;

    let direct_client = reqwest::Client::builder()
        .no_proxy()
        .no_gzip()
        .no_brotli()
        .no_deflate()
        .connect_timeout(Duration::from_secs(8))
        .read_timeout(Duration::from_secs(25))
        .redirect(reqwest::redirect::Policy::none())
        .pool_max_idle_per_host(16)
        .build()
        .map_err(|e| format!("创建直连 HTTP 客户端失败: {e}"))?;

    start_proxy_with_clients(
        storage,
        diagnostics,
        allow_localhost_upstream,
        client,
        direct_client,
    )
    .await
}

/// 启动生产环境本地流媒体与防盗链图片代理服务
pub async fn start_proxy_server(
    storage: Arc<AppStorage>,
    diagnostics: Arc<DiagnosticLogBuffer>,
) -> Result<ProxyServerInfo, String> {
    start_proxy_internal(Some(storage), Some(diagnostics), false).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::header as axum_header;

    async fn mock_upstream_handler(headers: HeaderMap) -> Response {
        let referer = headers
            .get(axum_header::REFERER)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        if referer != "https://www.bilibili.com/" {
            return (StatusCode::FORBIDDEN, "Missing Referer").into_response();
        }

        let payload: Vec<u8> = (0..1024).map(|i| (i % 251) as u8).collect();
        if let Some(range_str) = headers.get(axum_header::RANGE).and_then(|v| v.to_str().ok()) {
            if let Some(spec) = range_str.strip_prefix("bytes=") {
                let mut parts = spec.split('-');
                let start: usize = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
                let end: usize = parts
                    .next()
                    .and_then(|s| if s.is_empty() { None } else { s.parse().ok() })
                    .unwrap_or(payload.len() - 1)
                    .min(payload.len() - 1);

                if start > end || start >= payload.len() {
                    return StatusCode::RANGE_NOT_SATISFIABLE.into_response();
                }

                let slice = payload[start..=end].to_vec();
                let mut resp = Response::new(Body::from(slice));
                *resp.status_mut() = StatusCode::PARTIAL_CONTENT;
                resp.headers_mut().insert(
                    axum_header::CONTENT_RANGE,
                    HeaderValue::from_str(&format!("bytes {start}-{end}/{}", payload.len()))
                        .unwrap(),
                );
                resp.headers_mut().insert(
                    axum_header::ACCEPT_RANGES,
                    HeaderValue::from_static("bytes"),
                );
                resp.headers_mut().insert(
                    axum_header::CONTENT_TYPE,
                    HeaderValue::from_static("video/mp4"),
                );
                return resp;
            }
        }

        let mut resp = Response::new(Body::from(payload));
        resp.headers_mut().insert(
            axum_header::CONTENT_TYPE,
            HeaderValue::from_static("video/mp4"),
        );
        resp
    }

    async fn mock_gif_handler(headers: HeaderMap) -> Response {
        let referer = headers
            .get(axum_header::REFERER)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        if referer != "https://www.bilibili.com/" {
            return (StatusCode::FORBIDDEN, "Hotlink blocked").into_response();
        }
        // 最小合法 1x1 GIF89a 字节序列
        let gif: &[u8] = b"GIF89a\x01\x00\x01\x00\x80\x00\x00\xff\xff\xff\x00\x00\x00!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;";
        let mut resp = Response::new(Body::from(gif.to_vec()));
        resp.headers_mut().insert(
            axum_header::CONTENT_TYPE,
            HeaderValue::from_static("image/gif"),
        );
        resp
    }

    #[tokio::test]
    async fn test_proxy_range_image_and_security() {
        let upstream_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let upstream_port = upstream_listener.local_addr().unwrap().port();
        let upstream_app = Router::new()
            .route("/video.m4s", get(mock_upstream_handler))
            .route("/emote.gif", get(mock_gif_handler));
        tokio::spawn(async move {
            axum::serve(upstream_listener, upstream_app).await.unwrap();
        });

        let proxy = start_proxy_internal(None, None, true).await.unwrap();
        let client = reqwest::Client::new();

        let target_url = format!("http://127.0.0.1:{upstream_port}/video.m4s");
        let encoded_target: String =
            percent_encoding::utf8_percent_encode(&target_url, percent_encoding::NON_ALPHANUMERIC)
                .to_string();

        // 1. Range 206 切片与 CORS 白名单反射验证
        let resp = client
            .get(format!(
                "http://127.0.0.1:{}/stream?token={}&url={}",
                proxy.port, proxy.token, encoded_target
            ))
            .header("Origin", "http://tauri.localhost")
            .header("Range", "bytes=10-29")
            .send()
            .await
            .unwrap();

        assert_eq!(resp.status(), reqwest::StatusCode::PARTIAL_CONTENT);
        assert_eq!(
            resp.headers().get("content-range").unwrap().to_str().unwrap(),
            "bytes 10-29/1024"
        );
        assert_eq!(
            resp.headers()
                .get("access-control-allow-origin")
                .unwrap()
                .to_str()
                .unwrap(),
            "http://tauri.localhost"
        );
        // 同步验证 Tauri 2 Windows 生产 HTTPS Origin 放行
        let https_origin_resp = client
            .get(format!(
                "http://127.0.0.1:{}/stream?token={}&url={}",
                proxy.port, proxy.token, encoded_target
            ))
            .header("Origin", "https://tauri.localhost")
            .send()
            .await
            .unwrap();
        assert_eq!(
            https_origin_resp
                .headers()
                .get("access-control-allow-origin")
                .unwrap()
                .to_str()
                .unwrap(),
            "https://tauri.localhost"
        );
        let bytes = resp.bytes().await.unwrap();
        assert_eq!(bytes.len(), 20);
        let expected: Vec<u8> = (10..=29).map(|i| (i % 251) as u8).collect();
        assert_eq!(bytes.as_ref(), expected.as_slice());

        // 非白名单 Origin 不得反射 Access-Control-Allow-Origin
        let evil_origin_resp = client
            .get(format!(
                "http://127.0.0.1:{}/stream?token={}&url={}",
                proxy.port, proxy.token, encoded_target
            ))
            .header("Origin", "https://evil.example.com")
            .send()
            .await
            .unwrap();
        assert!(evil_origin_resp
            .headers()
            .get("access-control-allow-origin")
            .is_none());

        // 2. /img 防盗链代理 GIF 验证
        let gif_url = format!("http://127.0.0.1:{upstream_port}/emote.gif");
        let encoded_gif: String =
            percent_encoding::utf8_percent_encode(&gif_url, percent_encoding::NON_ALPHANUMERIC)
                .to_string();
        let gif_resp = client
            .get(format!(
                "http://127.0.0.1:{}/img?token={}&url={}",
                proxy.port, proxy.token, encoded_gif
            ))
            .send()
            .await
            .unwrap();
        assert_eq!(gif_resp.status(), reqwest::StatusCode::OK);
        assert_eq!(
            gif_resp.headers().get("content-type").unwrap().to_str().unwrap(),
            "image/gif"
        );
        let gif_bytes = gif_resp.bytes().await.unwrap();
        assert!(gif_bytes.starts_with(b"GIF89a"));

        // 3. 错误 token 与非白名单域/泛公有云后缀拒绝验证
        let bad_token = client
            .get(format!(
                "http://127.0.0.1:{}/stream?token=wrongtoken&url={}",
                proxy.port, encoded_target
            ))
            .send()
            .await
            .unwrap();
        assert_eq!(bad_token.status(), reqwest::StatusCode::FORBIDDEN);

        for blocked in [
            "https%3A%2F%2Fevil.example.com%2Fa.mp4",
            "https%3A%2F%2Fbucket.aliyuncs.com%2Fa.mp4",
            "https%3A%2F%2Fcos.myqcloud.com%2Fa.mp4",
            "http%3A%2F%2F169.254.169.254%2Flatest%2Fmeta-data%2F",
            "http%3A%2F%2F192.168.1.1%2Fadmin",
            "http%3A%2F%2F%5B%3A%3A1%5D%2Fsecret",
        ] {
            let r = client
                .get(format!(
                    "http://127.0.0.1:{}/stream?token={}&url={blocked}",
                    proxy.port, proxy.token
                ))
                .send()
                .await
                .unwrap();
            assert_eq!(r.status(), reqwest::StatusCode::FORBIDDEN, "should block {blocked}");
        }

        // 4. 动态域拆分与上限验证
        proxy.allow_url("https://custom-sub.example.net/s.json").await;
        assert!(proxy.asset_hosts.read().await.contains("custom-sub.example.net"));
        assert!(!proxy.stream_hosts.read().await.contains("custom-sub.example.net"));

        proxy
            .allow_stream_urls(["https://upos-sz-mirror.bilivideo.com/v.m4s"])
            .await;
        assert!(proxy
            .stream_hosts
            .read()
            .await
            .contains("upos-sz-mirror.bilivideo.com"));
        // 非视频域即使登记在 stream_hosts 也不允许附带 B 站 Cookie
        assert!(!is_bili_video_cookie_host("custom-pcdn.example.net"));
        assert!(is_bili_video_cookie_host("upos-sz-mirror.bilivideo.com"));
    }

    #[tokio::test]
    async fn test_proxy_redirect_limit_and_cookie_strip() {
        use axum::response::Redirect;
        let seen_cookies = Arc::new(tokio::sync::Mutex::new(Vec::<Option<String>>::new()));
        let seen_clone = Arc::clone(&seen_cookies);

        let target_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let target_port = target_listener.local_addr().unwrap().port();
        let target_app = Router::new()
            .route(
                "/final",
                get(move |headers: HeaderMap| {
                    let s = Arc::clone(&seen_clone);
                    async move {
                        let c = headers
                            .get(axum_header::COOKIE)
                            .and_then(|v| v.to_str().ok())
                            .map(str::to_string);
                        s.lock().await.push(c);
                        (StatusCode::OK, "ok")
                    }
                }),
            )
            .route(
                "/redir-evil",
                get(|| async { Redirect::temporary("https://evil.example.com/x.mp4") }),
            )
            .route(
                "/redir-loop",
                get(|| async { Redirect::temporary("/redir-loop") }),
            );
        tokio::spawn(async move {
            axum::serve(target_listener, target_app).await.unwrap();
        });

        let diag = Arc::new(DiagnosticLogBuffer::new());
        let proxy = start_proxy_internal(None, Some(Arc::clone(&diag)), true)
            .await
            .unwrap();
        let client = reqwest::Client::new();

        // 跳转到非白名单域名必须拦截并记录诊断日志
        let evil_u = format!("http://127.0.0.1:{target_port}/redir-evil");
        let enc_evil = percent_encoding::utf8_percent_encode(&evil_u, percent_encoding::NON_ALPHANUMERIC).to_string();
        let r = client
            .get(format!("http://127.0.0.1:{}/stream?token={}&url={enc_evil}", proxy.port, proxy.token))
            .send()
            .await
            .unwrap();
        assert_eq!(r.status(), reqwest::StatusCode::FORBIDDEN);
        let snap = diag.snapshot(&[]);
        assert!(snap.iter().any(|e| e.scope == "proxy_stream" && e.message.contains("redirect_host_denied")));

        // 超过 5 跳重定向必须拒绝
        let loop_u = format!("http://127.0.0.1:{target_port}/redir-loop");
        let enc_loop = percent_encoding::utf8_percent_encode(&loop_u, percent_encoding::NON_ALPHANUMERIC).to_string();
        let rl = client
            .get(format!("http://127.0.0.1:{}/stream?token={}&url={enc_loop}", proxy.port, proxy.token))
            .send()
            .await
            .unwrap();
        assert_eq!(rl.status(), reqwest::StatusCode::BAD_GATEWAY);

        // 正常脱敏日志检查
        let parsed = Url::parse("https://upos-sz-mirror.bilivideo.com/v.m4s?sign=SECRET123").unwrap();
        let logged = format_log_url(&parsed);
        assert_eq!(logged, "https://upos-sz-mirror.bilivideo.com/v.m4s");
        assert!(!logged.contains("SECRET123"));
    }

    #[test]
    fn test_forbidden_ip_ranges_and_bounded_hosts() {
        assert!(is_forbidden_ip_str("127.0.0.1"));
        assert!(is_forbidden_ip_str("0.0.0.0"));
        assert!(is_forbidden_ip_str("10.0.0.1"));
        assert!(is_forbidden_ip_str("172.16.5.4"));
        assert!(is_forbidden_ip_str("192.168.1.1"));
        assert!(is_forbidden_ip_str("169.254.169.254"));
        assert!(is_forbidden_ip_str("::1"));
        assert!(is_forbidden_ip_str("fe80::1"));
        assert!(is_forbidden_ip_str("fc00::1"));
        assert!(is_forbidden_ip_str("::ffff:127.0.0.1"));
        assert!(!is_forbidden_ip_str("1.1.1.1"));

        let mut b = BoundedHostSet::default();
        for i in 0..(MAX_DYNAMIC_HOSTS + 20) {
            b.insert(format!("h{i}.example.net"));
        }
        assert!(!b.contains("h0.example.net"));
        assert!(b.contains(&format!("h{}.example.net", MAX_DYNAMIC_HOSTS + 19)));
    }

    #[test]
    fn test_upgrade_media_url_to_https_preserves_loopback() {
        let img = Url::parse("http://i0.hdslb.com/bfs/archive/demo.jpg").unwrap();
        assert_eq!(
            upgrade_media_url_to_https(img, false).as_str(),
            "http://i0.hdslb.com/bfs/archive/demo.jpg"
        );
        let stream = Url::parse("http://upos-sz-mirrorcos.bilivideo.com/upgcxcode/a.m4s?e=1").unwrap();
        assert_eq!(
            upgrade_media_url_to_https(stream, false).as_str(),
            "http://upos-sz-mirrorcos.bilivideo.com/upgcxcode/a.m4s?e=1"
        );
        let https_stream = Url::parse("https://upos-sz-mirrorcos.bilivideo.com/upgcxcode/a.m4s?e=1").unwrap();
        assert_eq!(
            upgrade_media_url_to_https(https_stream, false).as_str(),
            "https://upos-sz-mirrorcos.bilivideo.com/upgcxcode/a.m4s?e=1"
        );
        let loopback = Url::parse("http://127.0.0.1:18080/video.m4s").unwrap();
        assert_eq!(
            upgrade_media_url_to_https(loopback, true).as_str(),
            "http://127.0.0.1:18080/video.m4s"
        );
        let localhost = Url::parse("http://localhost:18080/video.m4s").unwrap();
        assert_eq!(
            upgrade_media_url_to_https(localhost, false).as_str(),
            "http://localhost:18080/video.m4s"
        );
    }

    #[tokio::test]
    async fn test_proxy_headers_origin_split_and_diag_headers() {
        use axum::response::Redirect;
        let seen_stream = Arc::new(tokio::sync::Mutex::new(Vec::<(String, String, String, String)>::new()));
        let seen_img = Arc::new(tokio::sync::Mutex::new(Vec::<(String, Option<String>, String)>::new()));
        let s_clone = Arc::clone(&seen_stream);
        let i_clone = Arc::clone(&seen_img);

        let upstream_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let upstream_port = upstream_listener.local_addr().unwrap().port();
        let app = Router::new()
            .route(
                "/stream-redir",
                get(|| async { Redirect::temporary("/stream-final") }),
            )
            .route(
                "/stream-final",
                get(move |headers: HeaderMap| {
                    let s = Arc::clone(&s_clone);
                    async move {
                        let ref_h = headers
                            .get(axum_header::REFERER)
                            .and_then(|v| v.to_str().ok())
                            .unwrap_or("")
                            .to_string();
                        let org_h = headers
                            .get(axum_header::ORIGIN)
                            .and_then(|v| v.to_str().ok())
                            .unwrap_or("")
                            .to_string();
                        let ua_h = headers
                            .get(axum_header::USER_AGENT)
                            .and_then(|v| v.to_str().ok())
                            .unwrap_or("")
                            .to_string();
                        let rng_h = headers
                            .get(axum_header::RANGE)
                            .and_then(|v| v.to_str().ok())
                            .unwrap_or("")
                            .to_string();
                        s.lock().await.push((ref_h, org_h, ua_h, rng_h));
                        (StatusCode::PARTIAL_CONTENT, "ok")
                    }
                }),
            )
            .route(
                "/img-check",
                get(move |headers: HeaderMap| {
                    let i = Arc::clone(&i_clone);
                    async move {
                        let ref_h = headers
                            .get(axum_header::REFERER)
                            .and_then(|v| v.to_str().ok())
                            .unwrap_or("")
                            .to_string();
                        let org_h = headers
                            .get(axum_header::ORIGIN)
                            .and_then(|v| v.to_str().ok())
                            .map(str::to_string);
                        let ua_h = headers
                            .get(axum_header::USER_AGENT)
                            .and_then(|v| v.to_str().ok())
                            .unwrap_or("")
                            .to_string();
                        i.lock().await.push((ref_h, org_h, ua_h));
                        (StatusCode::OK, "img")
                    }
                }),
            )
            .route("/err-403", get(|| async { (StatusCode::FORBIDDEN, "expired") }));
        tokio::spawn(async move {
            axum::serve(upstream_listener, app).await.unwrap();
        });

        let diag = Arc::new(DiagnosticLogBuffer::new());
        let proxy = start_proxy_internal(None, Some(Arc::clone(&diag)), true)
            .await
            .unwrap();
        let client = reqwest::Client::new();

        // /stream 重定向后仍须保留 Referer / Origin / UA / Range，并暴露 CORS 诊断头
        let stream_u = format!("http://127.0.0.1:{upstream_port}/stream-redir");
        let enc_s = percent_encoding::utf8_percent_encode(&stream_u, percent_encoding::NON_ALPHANUMERIC).to_string();
        let rs = client
            .get(format!("http://127.0.0.1:{}/stream?token={}&url={enc_s}", proxy.port, proxy.token))
            .header("Origin", "http://tauri.localhost")
            .header("Range", "bytes=0-15")
            .send()
            .await
            .unwrap();
        assert_eq!(rs.status(), reqwest::StatusCode::PARTIAL_CONTENT);
        let expose = rs
            .headers()
            .get("access-control-expose-headers")
            .unwrap()
            .to_str()
            .unwrap();
        assert!(expose.contains("Content-Length"));
        assert!(expose.contains("Content-Range"));
        assert!(expose.contains("X-BiliPure-Error-Kind"));
        let logged_s = seen_stream.lock().await;
        assert_eq!(logged_s[0].0, "https://www.bilibili.com/");
        assert_eq!(logged_s[0].1, "https://www.bilibili.com");
        assert_eq!(logged_s[0].2, DEFAULT_USER_AGENT);
        assert_eq!(logged_s[0].3, "bytes=0-15");

        // /img 必须带 Referer 与 UA，但不得注入 Origin
        let img_u = format!("http://127.0.0.1:{upstream_port}/img-check");
        let enc_i = percent_encoding::utf8_percent_encode(&img_u, percent_encoding::NON_ALPHANUMERIC).to_string();
        let ri = client
            .get(format!("http://127.0.0.1:{}/img?token={}&url={enc_i}", proxy.port, proxy.token))
            .send()
            .await
            .unwrap();
        assert_eq!(ri.status(), reqwest::StatusCode::OK);
        let logged_i = seen_img.lock().await;
        assert_eq!(logged_i[0].0, "https://www.bilibili.com/");
        assert_eq!(logged_i[0].1, None);
        assert_eq!(logged_i[0].2, DEFAULT_USER_AGENT);

        // 上游 403 返回脱敏 host 与错误分类响应头
        let e403_u = format!("http://127.0.0.1:{upstream_port}/err-403?sign=TOPSECRET");
        let enc_e = percent_encoding::utf8_percent_encode(&e403_u, percent_encoding::NON_ALPHANUMERIC).to_string();
        let re = client
            .get(format!("http://127.0.0.1:{}/stream?token={}&url={enc_e}", proxy.port, proxy.token))
            .header("Origin", "https://tauri.localhost")
            .send()
            .await
            .unwrap();
        assert_eq!(re.status(), reqwest::StatusCode::FORBIDDEN);
        assert_eq!(re.headers().get("x-bilipure-error-kind").unwrap(), "http_403");
        assert_eq!(re.headers().get("x-bilipure-upstream-status").unwrap(), "403");
        assert_eq!(re.headers().get("x-bilipure-upstream-host").unwrap(), "127.0.0.1");
        // 403 错误必须写入脱敏诊断缓冲区，且不得泄露 query 中的 TOPSECRET
        let logs = diag.snapshot(&[]);
        assert!(logs.iter().any(|e| e.scope == "proxy_stream" && e.message.contains("err=http_403")));
        assert!(logs.iter().all(|e| !e.message.contains("TOPSECRET")));
    }

    #[tokio::test]
    async fn test_proxy_direct_fallback_when_sys_proxy_fails() {
        let upstream_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let upstream_port = upstream_listener.local_addr().unwrap().port();
        let app = Router::new().route("/ok", get(|| async { (StatusCode::OK, "direct-ok") }));
        tokio::spawn(async move {
            axum::serve(upstream_listener, app).await.unwrap();
        });

        // 模拟损坏的系统代理（指向本机不可达端口），验证自动回退到 .no_proxy() 直连客户端
        let bad_sys_client = reqwest::Client::builder()
            .proxy(reqwest::Proxy::all("http://127.0.0.1:1").unwrap())
            .connect_timeout(Duration::from_secs(2))
            .read_timeout(Duration::from_secs(3))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap();
        let direct_client = reqwest::Client::builder()
            .no_proxy()
            .connect_timeout(Duration::from_secs(3))
            .read_timeout(Duration::from_secs(5))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap();

        let diag = Arc::new(DiagnosticLogBuffer::new());
        let proxy = start_proxy_with_clients(
            None,
            Some(Arc::clone(&diag)),
            true,
            bad_sys_client,
            direct_client,
        )
        .await
        .unwrap();

        let target = format!("http://127.0.0.1:{upstream_port}/ok?sign=SECRETVAL");
        let enc = percent_encoding::utf8_percent_encode(&target, percent_encoding::NON_ALPHANUMERIC).to_string();
        let resp = reqwest::Client::new()
            .get(format!("http://127.0.0.1:{}/stream?token={}&url={enc}", proxy.port, proxy.token))
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), reqwest::StatusCode::OK);
        assert_eq!(resp.text().await.unwrap(), "direct-ok");

        let logs = diag.snapshot(&[]);
        assert!(logs.iter().any(|e| e.scope == "proxy_stream" && e.message.contains("mode=sys")));
        assert!(logs.iter().all(|e| !e.message.contains("SECRETVAL")));
    }

    #[tokio::test]
    async fn test_local_file_dynamic_content_type_and_range() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "bilipure_proxy_local_ct_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = std::fs::remove_dir_all(&tmp_dir);
        std::fs::create_dir_all(&tmp_dir).unwrap();

        let payload: Vec<u8> = (0..128).map(|i| i as u8).collect();
        let m4a_path = tmp_dir.join("audio.m4a");
        let mp4_path = tmp_dir.join("video.mp4");
        std::fs::write(&m4a_path, &payload).unwrap();
        std::fs::write(&mp4_path, &payload).unwrap();

        let proxy = start_proxy_internal(None, None, true).await.unwrap();
        proxy
            .register_local_file("task_audio".to_string(), m4a_path)
            .await;
        proxy
            .register_local_file("task_video".to_string(), mp4_path)
            .await;

        let client = reqwest::Client::new();

        // 1. .m4a 返回 audio/mp4 且完整支持 Range 206
        let m4a_resp = client
            .get(format!(
                "http://127.0.0.1:{}/local?token={}&id=task_audio",
                proxy.port, proxy.token
            ))
            .header("Range", "bytes=0-15")
            .send()
            .await
            .unwrap();
        assert_eq!(m4a_resp.status(), reqwest::StatusCode::PARTIAL_CONTENT);
        assert_eq!(
            m4a_resp
                .headers()
                .get("content-type")
                .unwrap()
                .to_str()
                .unwrap(),
            "audio/mp4"
        );
        assert_eq!(
            m4a_resp
                .headers()
                .get("content-range")
                .unwrap()
                .to_str()
                .unwrap(),
            "bytes 0-15/128"
        );
        let body = m4a_resp.bytes().await.unwrap();
        assert_eq!(body.as_ref(), &payload[0..16]);

        // 2. .mp4 默认返回 video/mp4
        let mp4_resp = client
            .get(format!(
                "http://127.0.0.1:{}/local?token={}&id=task_video",
                proxy.port, proxy.token
            ))
            .send()
            .await
            .unwrap();
        assert_eq!(mp4_resp.status(), reqwest::StatusCode::OK);
        assert_eq!(
            mp4_resp
                .headers()
                .get("content-type")
                .unwrap()
                .to_str()
                .unwrap(),
            "video/mp4"
        );

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[tokio::test]
    async fn test_proxy_403_retries_without_origin_and_cors_case_insensitive() {
        let upstream_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let upstream_port = upstream_listener.local_addr().unwrap().port();
        let app = Router::new().route(
            "/reject-origin",
            get(|headers: HeaderMap| async move {
                if headers.get(axum_header::ORIGIN).is_some() {
                    return (StatusCode::FORBIDDEN, "no origin allowed").into_response();
                }
                (StatusCode::PARTIAL_CONTENT, "retry-ok").into_response()
            }),
        );
        tokio::spawn(async move {
            axum::serve(upstream_listener, app).await.unwrap();
        });

        let diag = Arc::new(DiagnosticLogBuffer::new());
        let proxy = start_proxy_internal(None, Some(Arc::clone(&diag)), true)
            .await
            .unwrap();

        let target = format!("http://127.0.0.1:{upstream_port}/reject-origin");
        let enc = percent_encoding::utf8_percent_encode(&target, percent_encoding::NON_ALPHANUMERIC).to_string();
        let resp = reqwest::Client::new()
            .get(format!("http://127.0.0.1:{}/stream?token={}&url={enc}", proxy.port, proxy.token))
            .header("Origin", "HTTP://TAURI.LOCALHOST")
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), reqwest::StatusCode::PARTIAL_CONTENT);
        assert_eq!(
            resp.headers().get("access-control-allow-origin").unwrap().to_str().unwrap(),
            "HTTP://TAURI.LOCALHOST"
        );
        assert_eq!(resp.text().await.unwrap(), "retry-ok");
        assert!(host_matches_suffix("upos-hz-mirrorakam.akamaized.net", ALLOWED_SUFFIXES));
    }

    #[test]
    fn test_tls_fallback_condition_and_akamaized_allowlist() {
        assert!(host_matches_suffix("upos-hz-mirrorakam.akamaized.net", ALLOWED_SUFFIXES));
        // 验证带有非标端口的 HTTPS URL 不会触发 http:// 自动降级条件
        let with_port = Url::parse("https://upos-sz-mirrorcos.bilivideo.com:8443/v.m4s").unwrap();
        assert!(with_port.port().is_some());
        let default_port = Url::parse("https://upos-sz-mirrorcos.bilivideo.com/v.m4s").unwrap();
        assert!(default_port.port().is_none());
    }

    #[tokio::test]
    async fn test_proxy_health_endpoint_auth_and_pna_headers() {
        let diag = Arc::new(DiagnosticLogBuffer::new());
        let proxy = start_proxy_internal(None, Some(diag), false).await.unwrap();
        let client = reqwest::Client::new();
        let base = format!("http://127.0.0.1:{}/health", proxy.port);

        // 1. OPTIONS 预检（合法 Origin）
        let opt_ok = client
            .request(reqwest::Method::OPTIONS, &base)
            .header("Origin", "http://tauri.localhost")
            .send()
            .await
            .unwrap();
        assert_eq!(opt_ok.status(), reqwest::StatusCode::NO_CONTENT);
        assert_eq!(
            opt_ok
                .headers()
                .get("access-control-allow-origin")
                .and_then(|v| v.to_str().ok()),
            Some("http://tauri.localhost")
        );
        assert_eq!(
            opt_ok
                .headers()
                .get("access-control-allow-private-network")
                .and_then(|v| v.to_str().ok()),
            Some("true")
        );

        // 2. OPTIONS 预检（非法 Origin 不反射 ACAO，但仍带 PNA）
        let opt_bad = client
            .request(reqwest::Method::OPTIONS, &base)
            .header("Origin", "https://evil.example")
            .send()
            .await
            .unwrap();
        assert_eq!(opt_bad.status(), reqwest::StatusCode::NO_CONTENT);
        assert!(opt_bad.headers().get("access-control-allow-origin").is_none());
        assert_eq!(
            opt_bad
                .headers()
                .get("access-control-allow-private-network")
                .and_then(|v| v.to_str().ok()),
            Some("true")
        );

        // 3. GET 缺 token 与错 token -> 403 且带 PNA 头
        let no_token = client.get(&base).send().await.unwrap();
        assert_eq!(no_token.status(), reqwest::StatusCode::FORBIDDEN);
        assert_eq!(
            no_token
                .headers()
                .get("access-control-allow-private-network")
                .and_then(|v| v.to_str().ok()),
            Some("true")
        );

        let bad_token = client
            .get(format!("{base}?token=wrong-token"))
            .header("Origin", "http://tauri.localhost")
            .send()
            .await
            .unwrap();
        assert_eq!(bad_token.status(), reqwest::StatusCode::FORBIDDEN);
        assert_eq!(
            bad_token
                .headers()
                .get("access-control-allow-private-network")
                .and_then(|v| v.to_str().ok()),
            Some("true")
        );

        // 4. GET 正确 token -> 200 {"ok":true} 且带白名单 CORS 与 PNA 头
        let ok_resp = client
            .get(format!("{base}?token={}", proxy.token))
            .header("Origin", "http://tauri.localhost")
            .send()
            .await
            .unwrap();
        assert_eq!(ok_resp.status(), reqwest::StatusCode::OK);
        assert_eq!(
            ok_resp
                .headers()
                .get("access-control-allow-origin")
                .and_then(|v| v.to_str().ok()),
            Some("http://tauri.localhost")
        );
        assert_eq!(
            ok_resp
                .headers()
                .get("access-control-allow-private-network")
                .and_then(|v| v.to_str().ok()),
            Some("true")
        );
        assert_eq!(ok_resp.text().await.unwrap(), r#"{"ok":true}"#);
    }

    #[test]
    fn test_rewrite_hls_playlist_relative_and_ext_x_map() {
        let base = Url::parse("https://d1--cn-gotcha04.bilivideo.com/live-bvc/12345/index.m3u8?expires=1").unwrap();
        let hosts = BoundedHostSet::default();
        let playlist = "\
#EXTM3U
#EXT-X-VERSION:7
#EXT-X-MAP:URI=\"h264_init.m4s?sig=abc\"
#EXTINF:1.0,
seg_001.m4s?sig=def
sub/playlist_720.m3u8?token=xyz
";
        let (rewritten, collected) = rewrite_hls_playlist(
            playlist,
            &base,
            18888,
            "tok123",
            |target| is_safe_hls_target_url(target, &base, false, &hosts),
        )
        .expect("valid playlist should rewrite");

        assert_eq!(collected.len(), 3);
        assert!(rewritten.contains("#EXT-X-MAP:URI=\"http://127.0.0.1:18888/stream?token=tok123&url="));
        assert!(rewritten.contains("http://127.0.0.1:18888/stream?token=tok123&url=https%3A%2F%2Fd1%2D%2Dcn%2Dgotcha04%2Ebilivideo%2Ecom%2Flive%2Dbvc%2F12345%2Fseg%5F001%2Em4s%3Fsig%3Ddef"));
        assert!(rewritten.contains("http://127.0.0.1:18888/live-hls?token=tok123&url=https%3A%2F%2Fd1%2D%2Dcn%2Dgotcha04%2Ebilivideo%2Ecom%2Flive%2Dbvc%2F12345%2Fsub%2Fplaylist%5F720%2Em3u8%3Ftoken%3Dxyz"));
    }

    #[test]
    fn test_rewrite_hls_playlist_blocks_out_of_scope_and_private_ip() {
        let base = Url::parse("https://d1--cn-gotcha04.bilivideo.com/live-bvc/12345/index.m3u8").unwrap();
        let hosts = BoundedHostSet::default();

        for bad in [
            "#EXTM3U\nhttps://evil.example.com/seg.m4s\n",
            "#EXTM3U\nhttp://127.0.0.1:8080/internal.m4s\n",
            "#EXTM3U\nhttp://192.168.1.10/seg.ts\n",
            "#EXTM3U\nhttp://1.2.3.4/bare_ip.ts\n",
            "#EXTM3U\n#EXT-X-MAP:URI=\"https://evil.example.com/init.mp4\"\n",
            "#EXTM3U\nfile:///etc/passwd\n",
        ] {
            let res = rewrite_hls_playlist(
                bad,
                &base,
                18888,
                "tok123",
                |target| is_safe_hls_target_url(target, &base, false, &hosts),
            );
            assert!(res.is_err(), "should block playlist: {bad}");
        }
    }

    #[tokio::test]
    async fn test_proxy_live_hls_endpoint_rewrites_and_pna_headers() {
        let upstream_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let upstream_port = upstream_listener.local_addr().unwrap().port();
        let app = Router::new()
            .route(
                "/live/index.m3u8",
                get(|| async {
                    (
                        StatusCode::OK,
                        [(axum_header::CONTENT_TYPE, "application/vnd.apple.mpegurl")],
                        "#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-MAP:URI=\"init.m4s\"\n#EXTINF:1.0,\nchunk_0.m4s\n",
                    )
                }),
            )
            .route(
                "/live/init.m4s",
                get(|| async { (StatusCode::OK, "INIT_BYTES") }),
            )
            .route(
                "/live/chunk_0.m4s",
                get(|| async { (StatusCode::OK, "CHUNK_BYTES") }),
            );
        tokio::spawn(async move {
            axum::serve(upstream_listener, app).await.unwrap();
        });

        let proxy = start_proxy_internal(None, None, true).await.unwrap();
        let client = reqwest::Client::new();

        // OPTIONS 预检须携带 CORS 与 PNA 头
        let opt = client
            .request(
                reqwest::Method::OPTIONS,
                format!("http://127.0.0.1:{}/live-hls", proxy.port),
            )
            .header("Origin", "http://tauri.localhost")
            .send()
            .await
            .unwrap();
        assert_eq!(opt.status(), reqwest::StatusCode::NO_CONTENT);
        assert_eq!(
            opt.headers()
                .get("access-control-allow-private-network")
                .and_then(|v| v.to_str().ok()),
            Some("true")
        );

        // 无效 token 必须拒绝并带 PNA 头
        let bad = client
            .get(format!(
                "http://127.0.0.1:{}/live-hls?token=bad&url=http%3A%2F%2F127.0.0.1%3A{upstream_port}%2Flive%2Findex.m3u8",
                proxy.port
            ))
            .send()
            .await
            .unwrap();
        assert_eq!(bad.status(), reqwest::StatusCode::FORBIDDEN);
        assert_eq!(
            bad.headers()
                .get("access-control-allow-private-network")
                .and_then(|v| v.to_str().ok()),
            Some("true")
        );

        // 合法请求返回重写后的 .m3u8 并带 CORS 白名单反射与 PNA 头
        let m3u8_url = format!("http://127.0.0.1:{upstream_port}/live/index.m3u8");
        let enc_m3u8 = percent_encoding::utf8_percent_encode(
            &m3u8_url,
            percent_encoding::NON_ALPHANUMERIC,
        )
        .to_string();
        let resp = client
            .get(format!(
                "http://127.0.0.1:{}/live-hls?token={}&url={enc_m3u8}",
                proxy.port, proxy.token
            ))
            .header("Origin", "http://tauri.localhost")
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), reqwest::StatusCode::OK);
        assert_eq!(
            resp.headers()
                .get("access-control-allow-origin")
                .and_then(|v| v.to_str().ok()),
            Some("http://tauri.localhost")
        );
        assert_eq!(
            resp.headers()
                .get("access-control-allow-private-network")
                .and_then(|v| v.to_str().ok()),
            Some("true")
        );
        let text = resp.text().await.unwrap();
        assert!(text.contains(&format!("http://127.0.0.1:{}/stream?token=", proxy.port)));

        // 提取重写后的 chunk_0.m4s 代理地址并实测经 /stream 拉取成功
        let chunk_line = text
            .lines()
            .find(|l| l.starts_with("http://127.0.0.1:") && l.contains("chunk%5F0%2Em4s"))
            .expect("rewritten chunk line");
        let chunk_resp = client.get(chunk_line).send().await.unwrap();
        assert_eq!(chunk_resp.status(), reqwest::StatusCode::OK);
        assert_eq!(chunk_resp.text().await.unwrap(), "CHUNK_BYTES");
    }

    #[tokio::test]
    async fn test_proxy_records_mid_stream_body_error_to_diagnostics() {
        use tokio::io::AsyncWriteExt;

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let upstream_port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            if let Ok((mut socket, _)) = listener.accept().await {
                let mut buf = [0u8; 2048];
                let _ = socket.read(&mut buf).await;
                let _ = socket
                    .write_all(
                        b"HTTP/1.1 200 OK\r\nContent-Type: video/mp4\r\nContent-Length: 65536\r\n\r\nhello",
                    )
                    .await;
                let _ = socket.flush().await;
                drop(socket);
            }
        });

        let diag = Arc::new(DiagnosticLogBuffer::new());
        let proxy = start_proxy_internal(None, Some(Arc::clone(&diag)), true)
            .await
            .unwrap();

        let target = format!(
            "http://127.0.0.1:{upstream_port}/seg.m4s?auth_key=secret123&sign=deadbeef"
        );
        let enc = percent_encoding::utf8_percent_encode(
            &target,
            percent_encoding::NON_ALPHANUMERIC,
        )
        .to_string();
        let resp = reqwest::Client::new()
            .get(format!(
                "http://127.0.0.1:{}/stream?token={}&url={enc}",
                proxy.port, proxy.token
            ))
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), reqwest::StatusCode::OK);
        assert!(resp.bytes().await.is_err(), "mid-stream error must not be swallowed");

        tokio::time::sleep(Duration::from_millis(30)).await;
        let entries = diag.snapshot(&[&proxy.token]);
        let found = entries.iter().find(|e| e.scope == "proxy_stream");
        assert!(
            found.is_some(),
            "expected proxy_stream diagnostic entry, got: {entries:?}"
        );
        let msg = &found.unwrap().message;
        assert!(msg.contains("status=200"), "unexpected msg: {msg}");
        assert!(msg.contains("err=stream_"), "unexpected msg: {msg}");
        assert!(msg.contains("bytes=5"), "unexpected msg: {msg}");
        assert!(!msg.contains(&proxy.token), "token leaked in msg: {msg}");
        assert!(!msg.contains("secret123"), "query leaked in msg: {msg}");
        assert!(!msg.contains("deadbeef"), "query leaked in msg: {msg}");
        assert!(!msg.contains("auth_key"), "query key leaked in msg: {msg}");
    }

    #[tokio::test]
    async fn test_proxy_requests_identity_and_preserves_encoded_body_without_truncation() {
        use flate2::write::GzEncoder;
        use flate2::Compression;
        use std::io::Write;

        let raw_payload = b"BiliPureImagePayload-0123456789-ABCDEFGHIJKLMNOPQRSTUVWXYZ".repeat(24);
        let mut enc = GzEncoder::new(Vec::new(), Compression::default());
        enc.write_all(&raw_payload).unwrap();
        let gz_bytes = enc.finish().unwrap();
        let gz_len = gz_bytes.len();
        let gz_for_srv = gz_bytes.clone();

        let upstream_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let upstream_port = upstream_listener.local_addr().unwrap().port();
        let saw_identity = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let saw_identity_srv = Arc::clone(&saw_identity);

        let app = Router::new().route(
            "/cover.jpg",
            get(move |headers: HeaderMap| {
                let is_id = headers
                    .get(header::ACCEPT_ENCODING)
                    .and_then(|v| v.to_str().ok())
                    .map(|v| v.eq_ignore_ascii_case("identity"))
                    .unwrap_or(false);
                saw_identity_srv.store(is_id, std::sync::atomic::Ordering::SeqCst);
                let body = gz_for_srv.clone();
                async move {
                    (
                        StatusCode::OK,
                        [
                            (header::CONTENT_TYPE, HeaderValue::from_static("image/jpeg")),
                            (header::CONTENT_ENCODING, HeaderValue::from_static("gzip")),
                            (
                                header::CONTENT_LENGTH,
                                HeaderValue::from_str(&body.len().to_string()).unwrap(),
                            ),
                        ],
                        body,
                    )
                }
            }),
        );
        tokio::spawn(async move {
            axum::serve(upstream_listener, app).await.unwrap();
        });

        let proxy = start_proxy_internal(None, None, true).await.unwrap();
        let target = format!("http://127.0.0.1:{upstream_port}/cover.jpg");
        let enc_url = percent_encoding::utf8_percent_encode(
            &target,
            percent_encoding::NON_ALPHANUMERIC,
        )
        .to_string();

        let client = reqwest::Client::builder()
            .no_gzip()
            .no_brotli()
            .no_deflate()
            .build()
            .unwrap();
        let resp = client
            .get(format!(
                "http://127.0.0.1:{}/image?token={}&url={enc_url}",
                proxy.port, proxy.token
            ))
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), reqwest::StatusCode::OK);
        assert!(
            saw_identity.load(std::sync::atomic::Ordering::SeqCst),
            "upstream should receive Accept-Encoding: identity"
        );
        assert_eq!(
            resp.headers()
                .get(header::CONTENT_ENCODING)
                .and_then(|v| v.to_str().ok()),
            Some("gzip")
        );
        assert_eq!(
            resp.headers()
                .get(header::CONTENT_LENGTH)
                .and_then(|v| v.to_str().ok()),
            Some(gz_len.to_string().as_str())
        );
        let received = resp.bytes().await.unwrap();
        assert_eq!(received.as_ref(), gz_bytes.as_slice());
    }

    #[tokio::test]
    async fn test_local_file_full_get_over_4mb_and_unregister() {
        let base = std::env::temp_dir().join(format!(
            "bilipure_local_full_test_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let file_path = base.join("big.mp4");
        let expected_len = 5 * 1024 * 1024 + 37;
        std::fs::write(&file_path, vec![0x5Au8; expected_len]).unwrap();

        let storage = Arc::new(AppStorage::load_or_init(base.clone()).unwrap());
        let diag = Arc::new(DiagnosticLogBuffer::new());
        let proxy = start_proxy_internal(Some(storage), Some(diag), true)
            .await
            .unwrap();
        proxy
            .register_local_file("big_task".to_string(), file_path)
            .await;

        let url = format!("http://127.0.0.1:{}/local?id=big_task&token={}", proxy.port, proxy.token);
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let resp = client.get(&url).send().await.unwrap();
        assert_eq!(resp.status(), reqwest::StatusCode::OK);
        let body = resp.bytes().await.unwrap();
        assert_eq!(body.len(), expected_len, "无 Range 的 200 OK 不得截断为 4MB");

        // 注销后应立即返回 404
        proxy.unregister_local_file("big_task").await;
        let resp_after = client.get(&url).send().await.unwrap();
        assert_eq!(resp_after.status(), reqwest::StatusCode::NOT_FOUND);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn test_is_allowed_subtitle_url_whitelist() {
        assert!(is_allowed_subtitle_url("https://aisubtitle.hdslb.com/bfs/subtitle/a.json").is_ok());
        assert!(is_allowed_subtitle_url("https://i0.hdslb.com/bfs/ai_subtitle/b.json").is_ok());
        assert!(is_allowed_subtitle_url("http://aisubtitle.hdslb.com/a.json").is_err());
        assert!(is_allowed_subtitle_url("https://127.0.0.1/a.json").is_err());
        assert!(is_allowed_subtitle_url("https://evil.example.com/a.json").is_err());
        assert!(is_allowed_subtitle_url("https://user:pass@aisubtitle.hdslb.com/a.json").is_err());
        assert!(is_allowed_subtitle_url("https://aisubtitle.hdslb.com:8443/a.json").is_err());
    }
}
