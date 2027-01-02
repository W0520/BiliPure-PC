use crate::ad_filter;
use crate::app_error::{AppError, RateLimitGuard};
use crate::cache::{ApiCacheHub, DANMAKU_SEG_TTL_SECS, VIDEO_DETAIL_TTL_SECS};
use crate::danmaku::{self, DanmakuItem};
use crate::diagnostics::DiagnosticLogBuffer;
use crate::proxy::{ProxyServerInfo, DEFAULT_USER_AGENT};
use crate::sponsorblock::{self, SponsorFetchResponse};
use crate::storage::AppStorage;
use crate::wbi::{self, WbiCache, WbiKeys};
use reqwest::header::{
    ACCEPT, ACCEPT_LANGUAGE, COOKIE, ORIGIN, REFERER, RETRY_AFTER, SET_COOKIE, USER_AGENT,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilteredResult<T> {
    pub data: T,
    pub removed_ad_count: usize,
}

#[derive(Clone)]
pub struct BiliClient {
    pub http: reqwest::Client,
    pub storage: Arc<AppStorage>,
    pub wbi_cache: WbiCache,
    pub proxy: ProxyServerInfo,
    pub cache: Arc<ApiCacheHub>,
    pub rate_limiter: Arc<RateLimitGuard>,
    pub diagnostics: Arc<DiagnosticLogBuffer>,
    buvid_init_lock: Arc<tokio::sync::Mutex<()>>,
    wbi_init_lock: Arc<tokio::sync::Mutex<()>>,
    ticket_init_lock: Arc<tokio::sync::Mutex<()>>,
    web_cookie_init_lock: Arc<tokio::sync::Mutex<()>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GaiaRiskVerifyPayload {
    pub need_risk_verify: bool,
    pub code: i64,
    pub message: String,
    pub risk_level: Option<i64>,
    pub decisions: Vec<String>,
    pub v_voucher: Option<String>,
    pub token: Option<String>,
    pub gt: Option<String>,
    pub challenge: Option<String>,
    pub verify_type: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GaiaRegisterResponse {
    pub verify_type: String,
    pub token: String,
    pub gt: Option<String>,
    pub challenge: Option<String>,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GaiaValidateResponse {
    pub valid: bool,
    pub gaia_vtoken: Option<String>,
    pub message: String,
}

fn non_empty_trimmed(s: Option<&str>) -> Option<String> {
    s.map(str::trim)
        .filter(|v| !v.is_empty())
        .map(ToString::to_string)
}

/// 安全追加 gaia_vtoken query 参数（使用 url::Url 解析编码，绝不裸字符串拼接）
pub fn append_gaia_vtoken_query_param(url: &str, gaia_vtoken: Option<&str>) -> Result<String, String> {
    let mut parsed = reqwest::Url::parse(url).map_err(|_| "目标接口 URL 格式无效".to_string())?;
    if let Some(token) = non_empty_trimmed(gaia_vtoken) {
        if token.chars().any(|c| c.is_control()) {
            return Err("gaia_vtoken 包含非法控制字符".to_string());
        }
        let has_key = parsed.query_pairs().any(|(k, _)| k == "gaia_vtoken");
        if !has_key {
            parsed.query_pairs_mut().append_pair("gaia_vtoken", &token);
        }
    }
    Ok(parsed.to_string())
}

/// 从 B 站写接口响应与响应头提取最小必要 Gaia 风控上下文（绝不透传 ip/ua/mid 等冗余字段）
pub fn extract_gaia_risk_payload(
    res: &Value,
    header_voucher: Option<&str>,
) -> Option<GaiaRiskVerifyPayload> {
    let code = res.get("code").and_then(|v| v.as_i64()).unwrap_or(0);
    if code == 0 {
        return None;
    }
    let ga_data = res.pointer("/data/ga_data").filter(|v| !v.is_null());
    let hdr_voucher = non_empty_trimmed(header_voucher);
    let top_voucher = non_empty_trimmed(res.pointer("/data/v_voucher").and_then(|v| v.as_str()));
    let is_risk_code = code == -401 || code == -352;
    if !is_risk_code && ga_data.is_none() && hdr_voucher.is_none() && top_voucher.is_none() {
        return None;
    }

    let message = res
        .get("message")
        .or_else(|| res.get("msg"))
        .and_then(|v| v.as_str())
        .unwrap_or("触发 B 站安全验证")
        .to_string();

    let risk_level = ga_data
        .and_then(|g| g.get("risk_level"))
        .and_then(|v| v.as_i64());

    let mut decisions = Vec::new();
    if let Some(arr) = ga_data
        .and_then(|g| g.get("decisions"))
        .and_then(|v| v.as_array())
    {
        for item in arr {
            if let Some(s) = item.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                decisions.push(s.to_string());
            }
        }
    } else if let Some(single) = ga_data
        .and_then(|g| g.get("decision"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        decisions.push(single.to_string());
    }

    let v_voucher = non_empty_trimmed(
        ga_data
            .and_then(|g| g.pointer("/decision_ctx/v_voucher"))
            .and_then(|v| v.as_str()),
    )
    .or_else(|| {
        non_empty_trimmed(
            ga_data
                .and_then(|g| g.get("v_voucher"))
                .and_then(|v| v.as_str()),
        )
    })
    .or(top_voucher)
    .or(hdr_voucher);

    let token = non_empty_trimmed(
        ga_data
            .and_then(|g| g.get("token"))
            .and_then(|v| v.as_str()),
    );
    let gt = non_empty_trimmed(
        ga_data
            .and_then(|g| g.pointer("/geetest/gt"))
            .and_then(|v| v.as_str()),
    );
    let challenge = non_empty_trimmed(
        ga_data
            .and_then(|g| g.pointer("/geetest/challenge"))
            .and_then(|v| v.as_str()),
    );
    let verify_type = non_empty_trimmed(
        ga_data
            .and_then(|g| g.get("type"))
            .and_then(|v| v.as_str()),
    );

    if ga_data.is_none() && v_voucher.is_none() && gt.is_none() && challenge.is_none() {
        return None;
    }

    Some(GaiaRiskVerifyPayload {
        need_risk_verify: true,
        code,
        message,
        risk_level,
        decisions,
        v_voucher,
        token,
        gt,
        challenge,
        verify_type,
    })
}

/// 异步双检锁 single-flight：防止冷启动或多标签并发时重复请求初始化接口
async fn single_flight_once<T, E, Check, CheckFut, Fetch, FetchFut>(
    lock: &tokio::sync::Mutex<()>,
    check: Check,
    fetch: Fetch,
) -> Result<T, E>
where
    Check: Fn() -> CheckFut,
    CheckFut: std::future::Future<Output = Option<T>>,
    Fetch: FnOnce() -> FetchFut,
    FetchFut: std::future::Future<Output = Result<T, E>>,
{
    if let Some(hit) = check().await {
        return Ok(hit);
    }
    let _guard = lock.lock().await;
    if let Some(hit) = check().await {
        return Ok(hit);
    }
    fetch().await
}

impl BiliClient {
    pub fn new(
        storage: Arc<AppStorage>,
        proxy: ProxyServerInfo,
        diagnostics: Arc<DiagnosticLogBuffer>,
    ) -> Result<Self, String> {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .pool_max_idle_per_host(12)
            .build()
            .map_err(|e| format!("初始化 HTTP 客户端失败: {e}"))?;

        let cache = ApiCacheHub::new(Some(storage.app_data_dir.clone()));

        Ok(Self {
            http,
            storage,
            wbi_cache: WbiCache::new(),
            proxy,
            cache,
            rate_limiter: Arc::new(RateLimitGuard::new()),
            diagnostics,
            buvid_init_lock: Arc::new(tokio::sync::Mutex::new(())),
            wbi_init_lock: Arc::new(tokio::sync::Mutex::new(())),
            ticket_init_lock: Arc::new(tokio::sync::Mutex::new(())),
            web_cookie_init_lock: Arc::new(tokio::sync::Mutex::new(())),
        })
    }

    async fn guard_url(&self, url: &str) -> Result<(), String> {
        let allow_history = self.storage.is_cloud_history_sync_enabled().await;
        if ad_filter::is_blocked_telemetry_url_with_policy(url, allow_history) {
            return Err(format!("已阻止遥测/埋点请求: {url}"));
        }
        Ok(())
    }

    pub async fn ensure_buvid(&self) -> Result<(), String> {
        let storage = Arc::clone(&self.storage);
        single_flight_once(
            &self.buvid_init_lock,
            || {
                let s = Arc::clone(&storage);
                async move {
                    let map = s.get_cookies_map().await;
                    let has_b3 = map.get("buvid3").is_some_and(|v| !v.is_empty());
                    let has_b4 = map.get("buvid4").is_some_and(|v| !v.is_empty());
                    if has_b3 && has_b4 {
                        Some(())
                    } else {
                        None
                    }
                }
            },
            || async {
                let url = "https://api.bilibili.com/x/frontend/finger/spi";
                self.guard_url(url).await?;
                let resp = self
                    .http
                    .get(url)
                    .header(USER_AGENT, DEFAULT_USER_AGENT)
                    .header(REFERER, "https://www.bilibili.com/")
                    .send()
                    .await
                    .map_err(|e| format!("获取设备指纹失败: {e}"))?;

                if let Ok(json) = resp.json::<Value>().await {
                    if let Some(data) = json.get("data") {
                        let existing = self.storage.get_cookies_map().await;
                        let mut new_cookies = HashMap::new();
                        if let Some(b3) = data.get("b_3").and_then(|v| v.as_str()) {
                            new_cookies.insert("buvid3".to_string(), b3.to_string());
                        }
                        if let Some(b4) = data.get("b_4").and_then(|v| v.as_str()) {
                            new_cookies.insert("buvid4".to_string(), b4.to_string());
                        }
                        if !existing.get("b_nut").is_some_and(|v| !v.is_empty()) {
                            new_cookies.insert(
                                "b_nut".to_string(),
                                wbi::current_unix_secs().to_string(),
                            );
                        }
                        if !new_cookies.is_empty() {
                            let _ = self.storage.upsert_cookies(new_cookies).await;
                        }
                    }
                }
                Ok(())
            },
        )
        .await
    }

    /// 补充并缓存 B 站 WebTicket（bili_ticket），降低投币/一键三连等写操作触发「账号异常」风控概率
    pub async fn ensure_bili_ticket(&self) -> Result<(), String> {
        let storage = Arc::clone(&self.storage);
        single_flight_once(
            &self.ticket_init_lock,
            || {
                let s = Arc::clone(&storage);
                async move {
                    let map = s.get_cookies_map().await;
                    let has_ticket = map.get("bili_ticket").is_some_and(|v| !v.is_empty());
                    let expires = map
                        .get("bili_ticket_expires")
                        .and_then(|v| v.parse::<u64>().ok())
                        .unwrap_or(0);
                    let now = wbi::current_unix_secs();
                    if has_ticket && expires > now.saturating_add(3600) {
                        Some(())
                    } else {
                        None
                    }
                }
            },
            || async {
                let ts = wbi::current_unix_secs();
                let hexsign = wbi::hmac_sha256_hex(b"XgwSnGZ1p", format!("ts{ts}").as_bytes());
                let csrf = self.storage.get_bili_jct().await.unwrap_or_default();
                let url = format!(
                    "https://api.bilibili.com/bapis/bilibili.api.ticket.v1.Ticket/GenWebTicket?key_id=ec02&hexsign={hexsign}&context[ts]={ts}&csrf={}",
                    wbi::encode_wbi_component(&csrf)
                );
                self.guard_url(&url).await?;
                let cookie_header = self.storage.get_cookie_header().await;
                let mut req = self
                    .http
                    .post(&url)
                    .header(USER_AGENT, DEFAULT_USER_AGENT)
                    .header(REFERER, "https://www.bilibili.com/")
                    .header(ORIGIN, "https://www.bilibili.com")
                    .header(ACCEPT, "application/json, text/plain, */*")
                    .header(ACCEPT_LANGUAGE, "zh-CN,zh;q=0.9");
                if !cookie_header.is_empty() {
                    req = req.header(COOKIE, &cookie_header);
                }

                let resp = match req.send().await {
                    Ok(r) => r,
                    Err(e) => {
                        self.diagnostics
                            .record_error("bili_ticket", &format!("request_failed: {e}"));
                        return Err(format!("获取 WebTicket 失败: {e}"));
                    }
                };
                let json = match resp.json::<Value>().await {
                    Ok(v) => v,
                    Err(e) => {
                        self.diagnostics
                            .record_error("bili_ticket", &format!("parse_failed: {e}"));
                        return Err(format!("解析 WebTicket 响应失败: {e}"));
                    }
                };
                let code = json.get("code").and_then(|v| v.as_i64()).unwrap_or(-1);
                if code != 0 {
                    let msg = json
                        .get("message")
                        .and_then(|v| v.as_str())
                        .unwrap_or("unknown");
                    self.diagnostics
                        .record_error("bili_ticket", &format!("code={code} msg={msg}"));
                    return Err(format!("GenWebTicket 返回错误 ({code})"));
                }
                if let Some(data) = json.get("data") {
                    let ticket = data.get("ticket").and_then(|v| v.as_str()).unwrap_or("");
                    let created_at = data
                        .get("created_at")
                        .and_then(|v| v.as_u64())
                        .unwrap_or(ts);
                    let ttl = data.get("ttl").and_then(|v| v.as_u64()).unwrap_or(259200);
                    if !ticket.is_empty() {
                        let existing = self.storage.get_cookies_map().await;
                        let mut updates = HashMap::new();
                        updates.insert("bili_ticket".to_string(), ticket.to_string());
                        updates.insert(
                            "bili_ticket_expires".to_string(),
                            created_at.saturating_add(ttl).to_string(),
                        );
                        if !existing.get("b_nut").is_some_and(|v| !v.is_empty()) {
                            updates.insert("b_nut".to_string(), created_at.to_string());
                        }
                        let _ = self.storage.upsert_cookies(updates).await;
                    }
                }
                Ok(())
            },
        )
        .await
    }

    async fn get_json(&self, url: &str) -> Result<Value, String> {
        self.get_json_with_headers(url, "https://www.bilibili.com/", "https://www.bilibili.com")
            .await
    }

    pub(crate) async fn get_json_with_headers(
        &self,
        url: &str,
        referer: &str,
        origin: &str,
    ) -> Result<Value, String> {
        self.guard_url(url).await?;
        let _ = self.ensure_buvid().await;
        let cookie_header = self.storage.get_cookie_header().await;

        let max_attempts = 3u32; // 初次 + 最多 2 次带抖动指数退避重试
        for attempt in 0..max_attempts {
            self.rate_limiter
                .check_allowed()
                .await
                .map_err(|e: AppError| e.to_string())?;

            let mut req = self
                .http
                .get(url)
                .header(USER_AGENT, DEFAULT_USER_AGENT)
                .header(REFERER, referer)
                .header(ORIGIN, origin);

            if !cookie_header.is_empty() {
                req = req.header(COOKIE, &cookie_header);
            }

            let resp = req
                .send()
                .await
                .map_err(|e| format!("请求 B 站接口失败: {e}"))?;

            let status = resp.status();
            let status_code = status.as_u16();
            if status_code == 412 || status_code == 429 {
                let retry_after = resp.headers().get(RETRY_AFTER).and_then(|v| v.to_str().ok());
                let wait_ms = RateLimitGuard::compute_backoff_ms(attempt, retry_after);
                let cooldown = self
                    .rate_limiter
                    .record_rate_limit(status_code, None)
                    .await;
                if cooldown > 0 || attempt + 1 >= max_attempts {
                    return Err(format!(
                        "触发 B 站风控限流 (HTTP {status_code})，请稍后再试"
                    ));
                }
                tokio::time::sleep(Duration::from_millis(wait_ms)).await;
                continue;
            }

            let body: Value = resp
                .json()
                .await
                .map_err(|e| format!("解析接口 JSON 失败 ({status}): {e}"))?;

            let api_code = body.get("code").and_then(|v| v.as_i64()).unwrap_or(0);
            if api_code == -412 || api_code == -509 {
                let mapped_status = if api_code == -412 { 412 } else { 429 };
                self.rate_limiter
                    .record_rate_limit(mapped_status, None)
                    .await;
                return Err(format!(
                    "触发 B 站接口风控 ({api_code})，已自动退避暂停重试"
                ));
            }

            self.rate_limiter.record_success().await;
            return Ok(body);
        }

        Err("请求 B 站接口重试次数耗尽".to_string())
    }

    async fn ensure_b_lsid(&self) {
        let map = self.storage.get_cookies_map().await;
        if map.get("b_lsid").is_some_and(|v| !v.is_empty()) {
            return;
        }
        let mut updates = HashMap::new();
        updates.insert("b_lsid".to_string(), generate_b_lsid());
        let _ = self.storage.upsert_cookies(updates).await;
    }

    /// 首次执行写接口前，尝试从 B 站首页 Set-Cookie 补充服务端风控指纹 Cookie（白名单，绝不覆盖登录态）
    async fn ensure_web_home_cookies(&self) {
        let storage_check = self.storage.clone();
        let storage_write = self.storage.clone();
        let http = self.http.clone();
        let _ = single_flight_once(
            &self.web_cookie_init_lock,
            || {
                let st = storage_check.clone();
                async move {
                    let map = st.get_cookies_map().await;
                    if map
                        .get("header_theme_version")
                        .is_some_and(|v| !v.is_empty())
                        && map.get("b_nut").is_some_and(|v| !v.is_empty())
                    {
                        Some(())
                    } else {
                        None
                    }
                }
            },
            || async move {
                let resp = http
                    .get("https://www.bilibili.com/")
                    .header(USER_AGENT, DEFAULT_USER_AGENT)
                    .header(
                        ACCEPT,
                        "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                    )
                    .header(ACCEPT_LANGUAGE, "zh-CN,zh;q=0.9")
                    .send()
                    .await
                    .map_err(|_| ())?;

                let existing = storage_write.get_cookies_map().await;
                let mut updates = HashMap::new();
                for hdr in resp.headers().get_all(reqwest::header::SET_COOKIE).iter() {
                    let Ok(raw) = hdr.to_str() else { continue };
                    let Some(pair) = raw.split(';').next() else { continue };
                    let Some((k, v)) = pair.split_once('=') else { continue };
                    let key = k.trim();
                    let val = v.trim();
                    if val.is_empty() {
                        continue;
                    }
                    let allowed = matches!(
                        key,
                        "b_nut"
                            | "buvid3"
                            | "buvid4"
                            | "header_theme_version"
                            | "enable_web_push"
                            | "home_feed_column"
                    );
                    if !allowed {
                        continue;
                    }
                    if key == "b_nut" || !existing.get(key).is_some_and(|e| !e.is_empty()) {
                        updates.insert(key.to_string(), val.to_string());
                    }
                }
                if !updates.is_empty() {
                    let _ = storage_write.upsert_cookies(updates).await;
                }
                Ok::<(), ()>(())
            },
        )
        .await;
    }

    async fn post_form_with_referer_meta(
        &self,
        url: &str,
        mut form: Vec<(String, String)>,
        referer: &str,
        gaia_vtoken: Option<&str>,
    ) -> Result<(Value, Option<String>, Option<String>), String> {
        let target_url = append_gaia_vtoken_query_param(url, gaia_vtoken)?;
        self.guard_url(&target_url).await?;
        let _ = self.ensure_buvid().await;
        self.ensure_b_lsid().await;
        let _ = self.ensure_bili_ticket().await;
        self.ensure_web_home_cookies().await;
        self.rate_limiter
            .check_allowed()
            .await
            .map_err(|e: AppError| e.to_string())?;

        if let Some(csrf) = self.storage.get_bili_jct().await {
            if !form.iter().any(|(k, _)| k == "csrf") {
                form.push(("csrf".to_string(), csrf));
            }
        } else {
            return Err("请先扫码登录 B 站账号后再执行该操作".to_string());
        }

        let mut cookie_header = self.storage.get_cookie_header().await;
        if let Some(vtoken) = non_empty_trimmed(gaia_vtoken) {
            if !cookie_header.contains("x-bili-gaia-vtoken=") {
                if !cookie_header.is_empty() {
                    cookie_header.push_str("; ");
                }
                cookie_header.push_str("x-bili-gaia-vtoken=");
                cookie_header.push_str(&vtoken);
            }
        }

        let resp = self
            .http
            .post(&target_url)
            .header(USER_AGENT, DEFAULT_USER_AGENT)
            .header(REFERER, referer)
            .header(ORIGIN, "https://www.bilibili.com")
            .header(ACCEPT, "application/json, text/plain, */*")
            .header(ACCEPT_LANGUAGE, "zh-CN,zh;q=0.9")
            .header("sec-fetch-site", "same-site")
            .header("sec-fetch-mode", "cors")
            .header("sec-fetch-dest", "empty")
            .header(COOKIE, cookie_header)
            .form(&form)
            .send()
            .await
            .map_err(|e| format!("提交操作失败: {e}"))?;

        let header_voucher = resp
            .headers()
            .get("x-bili-gaia-vvoucher")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| non_empty_trimmed(Some(s)));
        let header_vtoken = resp
            .headers()
            .get("x-bili-gaia-vtoken")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| non_empty_trimmed(Some(s)));

        let status_code = resp.status().as_u16();
        if status_code == 412 || status_code == 429 {
            let _ = self.rate_limiter.record_rate_limit(status_code, None).await;
            return Err(format!("触发 B 站风控限流 (HTTP {status_code})，请稍后再试"));
        }
        if !resp.status().is_success() {
            return Err(format!("提交操作返回异常 HTTP {status_code}"));
        }

        let body = resp
            .json::<Value>()
            .await
            .map_err(|e| format!("解析操作响应失败: {e}"))?;
        let api_code = body.get("code").and_then(|v| v.as_i64()).unwrap_or(0);
        if api_code == -412 || api_code == -509 {
            let _ = self.rate_limiter.record_rate_limit(200, None).await;
        }
        Ok((body, header_voucher, header_vtoken))
    }

    async fn post_form_with_referer(
        &self,
        url: &str,
        form: Vec<(String, String)>,
        referer: &str,
    ) -> Result<Value, String> {
        let (body, _, _) = self
            .post_form_with_referer_meta(url, form, referer, None)
            .await?;
        Ok(body)
    }

    async fn post_form(&self, url: &str, form: Vec<(String, String)>) -> Result<Value, String> {
        self.post_form_with_referer(url, form, "https://www.bilibili.com/")
            .await
    }

    pub(crate) async fn post_form_with_headers(
        &self,
        url: &str,
        mut form: Vec<(String, String)>,
        referer: &str,
        origin: &str,
    ) -> Result<Value, String> {
        self.guard_url(url).await?;
        let _ = self.ensure_buvid().await;
        self.ensure_b_lsid().await;
        let _ = self.ensure_bili_ticket().await;
        self.rate_limiter
            .check_allowed()
            .await
            .map_err(|e: AppError| e.to_string())?;

        if let Some(csrf) = self.storage.get_bili_jct().await {
            if !form.iter().any(|(k, _)| k == "csrf") {
                form.push(("csrf".to_string(), csrf.clone()));
            }
            if !form.iter().any(|(k, _)| k == "csrf_token") {
                form.push(("csrf_token".to_string(), csrf));
            }
        } else {
            return Err("请先扫码登录 B 站账号后再执行该操作".to_string());
        }

        let cookie_header = self.storage.get_cookie_header().await;
        let resp = self
            .http
            .post(url)
            .header(USER_AGENT, DEFAULT_USER_AGENT)
            .header(REFERER, referer)
            .header(ORIGIN, origin)
            .header(ACCEPT, "application/json, text/plain, */*")
            .header(ACCEPT_LANGUAGE, "zh-CN,zh;q=0.9")
            .header(COOKIE, cookie_header)
            .form(&form)
            .send()
            .await
            .map_err(|e| format!("提交操作失败: {e}"))?;

        let status_code = resp.status().as_u16();
        if status_code == 412 || status_code == 429 {
            let _ = self.rate_limiter.record_rate_limit(status_code, None).await;
            return Err(format!("触发 B 站风控限流 (HTTP {status_code})，请稍后再试"));
        }
        if !resp.status().is_success() {
            return Err(format!("提交操作返回异常 HTTP {status_code}"));
        }

        let body = resp
            .json::<Value>()
            .await
            .map_err(|e| format!("解析操作响应失败: {e}"))?;
        let api_code = body.get("code").and_then(|v| v.as_i64()).unwrap_or(0);
        if api_code == -412 || api_code == -509 {
            let _ = self.rate_limiter.record_rate_limit(200, None).await;
        }
        Ok(body)
    }

    pub async fn ensure_wbi_keys(&self) -> Result<WbiKeys, String> {
        let wbi_cache = self.wbi_cache.clone();
        single_flight_once(
            &self.wbi_init_lock,
            || {
                let c = wbi_cache.clone();
                async move { c.get_valid().await }
            },
            || async {
                let nav = self.get_json("https://api.bilibili.com/x/web-interface/nav").await?;
                let wbi_img = nav
                    .pointer("/data/wbi_img")
                    .ok_or_else(|| "未能从 /nav 提取 wbi_img".to_string())?;
                let img_url = wbi_img
                    .get("img_url")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| "缺少 img_url".to_string())?;
                let sub_url = wbi_img
                    .get("sub_url")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| "缺少 sub_url".to_string())?;

                let img_key = wbi::extract_key_from_url(img_url)
                    .ok_or_else(|| "解析 img_key 失败".to_string())?;
                let sub_key = wbi::extract_key_from_url(sub_url)
                    .ok_or_else(|| "解析 sub_key 失败".to_string())?;

                self.wbi_cache.set(img_key.clone(), sub_key.clone()).await;
                Ok(WbiKeys {
                    img_key,
                    sub_key,
                    updated_at: wbi::current_unix_secs(),
                })
            },
        )
        .await
    }

    async fn get_wbi_json(
        &self,
        base_url: &str,
        params: Vec<(String, String)>,
    ) -> Result<Value, String> {
        self.get_wbi_json_with_headers(
            base_url,
            params,
            "https://www.bilibili.com/",
            "https://www.bilibili.com",
        )
        .await
    }

    pub(crate) async fn get_wbi_json_with_headers(
        &self,
        base_url: &str,
        params: Vec<(String, String)>,
        referer: &str,
        origin: &str,
    ) -> Result<Value, String> {
        let _ = self.ensure_wbi_keys().await?;
        let (ver, keys) = match self.wbi_cache.get_valid_with_version().await {
            Some(pair) => pair,
            None => (0, self.ensure_wbi_keys().await?),
        };
        let query = wbi::sign_params(&params, &keys.img_key, &keys.sub_key);
        let full_url = format!("{base_url}?{query}");
        let res = self.get_json_with_headers(&full_url, referer, origin).await?;

        let code = res.get("code").and_then(|c| c.as_i64()).unwrap_or(0);
        if code == -403 || code == -352 {
            // 仅当缓存版本未变化时才清空，避免并发请求互相踩踏刚刷新的 WBI Key
            if ver > 0 {
                self.wbi_cache.invalidate_if_version(ver).await;
            } else {
                self.wbi_cache.invalidate().await;
            }
            let refreshed = self.ensure_wbi_keys().await?;
            let retry_query = wbi::sign_params(&params, &refreshed.img_key, &refreshed.sub_key);
            return self
                .get_json_with_headers(&format!("{base_url}?{retry_query}"), referer, origin)
                .await;
        }
        Ok(res)
    }

    async fn register_media_hosts_from_play_data(&self, data: &Value) {
        let mut urls: Vec<String> = Vec::new();
        for arr_path in [
            "/dash/video",
            "/dash/audio",
            "/dash/dolby/audio",
            "/dash/flac/audio",
            "/durl",
            "/fallback_durl",
        ] {
            if let Some(arr) = data.pointer(arr_path).and_then(|v| v.as_array()) {
                for item in arr {
                    for key in ["baseUrl", "base_url", "url"] {
                        if let Some(u) = item.get(key).and_then(|s| s.as_str()) {
                            urls.push(u.to_string());
                        }
                    }
                    for bkey in ["backupUrl", "backup_url"] {
                        if let Some(barr) = item.get(bkey).and_then(|v| v.as_array()) {
                            for bu in barr {
                                if let Some(u) = bu.as_str() {
                                    urls.push(u.to_string());
                                }
                            }
                        }
                    }
                }
            }
        }
        self.proxy
            .allow_stream_urls(urls.iter().map(|s| s.as_str()))
            .await;
    }

    // ==================== 登录与用户信息 ====================

    pub async fn generate_qr_code(&self) -> Result<Value, String> {
        self.get_json("https://passport.bilibili.com/x/passport-login/web/qrcode/generate")
            .await
    }

    pub async fn poll_qr_code(&self, qrcode_key: &str) -> Result<Value, String> {
        let encoded_key = wbi::encode_wbi_component(qrcode_key);
        let url = format!(
            "https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key={encoded_key}"
        );
        self.guard_url(&url).await?;
        let _ = self.ensure_buvid().await;

        let resp = self
            .http
            .get(&url)
            .header(USER_AGENT, DEFAULT_USER_AGENT)
            .header(REFERER, "https://passport.bilibili.com/login")
            .send()
            .await
            .map_err(|e| format!("轮询扫码状态失败: {e}"))?;

        let mut parsed_cookies = HashMap::new();
        for hv in resp.headers().get_all(SET_COOKIE) {
            if let Ok(raw) = hv.to_str() {
                if let Some(kv) = raw.split(';').next() {
                    if let Some((k, v)) = kv.split_once('=') {
                        parsed_cookies.insert(k.trim().to_string(), v.trim().to_string());
                    }
                }
            }
        }

        let json: Value = resp
            .json()
            .await
            .map_err(|e| format!("解析扫码结果失败: {e}"))?;

        let status_code = json
            .pointer("/data/code")
            .and_then(|v| v.as_i64())
            .unwrap_or(-1);

        if status_code == 0 {
            if let Some(cb_url) = json.pointer("/data/url").and_then(|v| v.as_str()) {
                if let Ok(parsed_url) = url::Url::parse(cb_url) {
                    for (k, v) in parsed_url.query_pairs() {
                        if matches!(
                            k.as_ref(),
                            "SESSDATA" | "bili_jct" | "DedeUserID" | "DedeUserID__ckMd5" | "sid"
                        ) {
                            parsed_cookies
                                .entry(k.into_owned())
                                .or_insert_with(|| v.into_owned());
                        }
                    }
                }
            }
            if !parsed_cookies.is_empty() {
                self.storage.upsert_cookies(parsed_cookies).await?;
            }
        }

        Ok(json)
    }

    pub async fn get_nav_user(&self) -> Result<Value, String> {
        let nav = self.get_json("https://api.bilibili.com/x/web-interface/nav").await?;
        let is_login = nav
            .pointer("/data/isLogin")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);

        if is_login {
            if let Ok(stat) = self
                .get_json("https://api.bilibili.com/x/web-interface/nav/stat")
                .await
            {
                return Ok(json!({
                    "nav": nav.get("data").cloned().unwrap_or(Value::Null),
                    "stat": stat.get("data").cloned().unwrap_or(Value::Null),
                    "isLogin": true
                }));
            }
        }

        Ok(json!({
            "nav": nav.get("data").cloned().unwrap_or(Value::Null),
            "stat": null,
            "isLogin": is_login
        }))
    }

    pub async fn logout(&self) -> Result<(), String> {
        self.storage.clear_auth_cookies().await
    }

    // ==================== 首页推荐 / 分区 / 热门 / 排行榜 / 每周必看 / 入站必刷 ====================

    pub async fn get_home_feed(
        &self,
        fresh_idx: i32,
        rid: i32,
        ps: i32,
    ) -> Result<FilteredResult<Vec<Value>>, String> {
        if rid > 0 {
            let page_size = ps.max(1) as usize;
            let page_num = fresh_idx.max(1) as usize;
            let mut total_removed = 0usize;

            // 第 1 级：使用分区热门排行（支持“换一换”循环分页，内容质量高）
            if let Ok(res) = self
                .get_wbi_json(
                    "https://api.bilibili.com/x/web-interface/ranking/v2",
                    vec![
                        ("rid".to_string(), rid.to_string()),
                        ("type".to_string(), "all".to_string()),
                    ],
                )
                .await
            {
                let code = res.get("code").and_then(|v| v.as_i64()).unwrap_or(-1);
                if code == 0 {
                    let list = res
                        .pointer("/data/list")
                        .and_then(|v| v.as_array())
                        .cloned()
                        .unwrap_or_default();
                    let (kept, removed) = ad_filter::filter_feed_items(list);
                    total_removed += removed;
                    if !kept.is_empty() {
                        let start = ((page_num - 1) * page_size) % kept.len();
                        let mut sliced = Vec::with_capacity(page_size.min(kept.len()));
                        for offset in 0..page_size.min(kept.len()) {
                            sliced.push(kept[(start + offset) % kept.len()].clone());
                        }
                        return Ok(FilteredResult {
                            data: sliced,
                            removed_ad_count: total_removed,
                        });
                    }
                }
            }

            // 第 2 级：全分区通用投稿流（覆盖番剧/国创/纪录片/音乐/游戏等所有分区）
            let newlist_url = format!(
                "https://api.bilibili.com/x/web-interface/newlist?rid={rid}&pn={page_num}&ps={page_size}"
            );
            if let Ok(res) = self.get_json(&newlist_url).await {
                let code = res.get("code").and_then(|v| v.as_i64()).unwrap_or(-1);
                if code == 0 {
                    let archives = res
                        .pointer("/data/archives")
                        .and_then(|v| v.as_array())
                        .cloned()
                        .unwrap_or_default();
                    let (kept, removed) = ad_filter::filter_feed_items(archives);
                    total_removed += removed;
                    if !kept.is_empty() {
                        return Ok(FilteredResult {
                            data: kept,
                            removed_ad_count: total_removed,
                        });
                    }
                }
            }

            // 第 3 级：老牌分区排行榜最终兜底（适配部分特殊分区如 rid=223 汽车等）
            let region_rank_url = format!(
                "https://api.bilibili.com/x/web-interface/ranking/region?rid={rid}&day=3"
            );
            let res = self.get_json(&region_rank_url).await?;
            let list = res
                .pointer("/data")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            let (kept, removed) = ad_filter::filter_feed_items(list);
            total_removed += removed;
            return Ok(FilteredResult {
                data: kept,
                removed_ad_count: total_removed,
            });
        }

        let params = vec![
            ("y_num".to_string(), "5".to_string()),
            ("fresh_type".to_string(), "4".to_string()),
            ("feed_version".to_string(), "V8".to_string()),
            ("fresh_idx_1h".to_string(), fresh_idx.to_string()),
            ("fetch_row".to_string(), "1".to_string()),
            ("fresh_idx".to_string(), fresh_idx.to_string()),
            ("brush".to_string(), "1".to_string()),
            ("homepage_ver".to_string(), "1".to_string()),
            ("ps".to_string(), ps.to_string()),
        ];

        let res = self
            .get_wbi_json(
                "https://api.bilibili.com/x/web-interface/wbi/index/top/feed/rcmd",
                params,
            )
            .await?;

        let items = res
            .pointer("/data/item")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();

        let (kept, removed) = ad_filter::filter_feed_items(items);
        Ok(FilteredResult {
            data: kept,
            removed_ad_count: removed,
        })
    }

    pub async fn get_popular_videos(
        &self,
        pn: i32,
        ps: i32,
    ) -> Result<FilteredResult<Vec<Value>>, String> {
        let url = format!("https://api.bilibili.com/x/web-interface/popular?pn={pn}&ps={ps}");
        let res = self.get_json(&url).await?;
        let list = res
            .pointer("/data/list")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let (kept, removed) = ad_filter::filter_feed_items(list);
        Ok(FilteredResult {
            data: kept,
            removed_ad_count: removed,
        })
    }

    pub async fn get_ranking(&self, rid: i32) -> Result<FilteredResult<Vec<Value>>, String> {
        let mut total_removed = 0usize;
        if let Ok(res) = self
            .get_wbi_json(
                "https://api.bilibili.com/x/web-interface/ranking/v2",
                vec![("rid".to_string(), rid.to_string()), ("type".to_string(), "all".to_string())],
            )
            .await
        {
            let code = res.get("code").and_then(|v| v.as_i64()).unwrap_or(-1);
            if code == 0 {
                let list = res
                    .pointer("/data/list")
                    .and_then(|v| v.as_array())
                    .cloned()
                    .unwrap_or_default();
                let (kept, removed) = ad_filter::filter_feed_items(list);
                total_removed += removed;
                if !kept.is_empty() || rid == 0 {
                    return Ok(FilteredResult {
                        data: kept,
                        removed_ad_count: total_removed,
                    });
                }
            }
        }

        if rid > 0 {
            let region_rank_url = format!(
                "https://api.bilibili.com/x/web-interface/ranking/region?rid={rid}&day=3"
            );
            if let Ok(res) = self.get_json(&region_rank_url).await {
                let list = res
                    .pointer("/data")
                    .and_then(|v| v.as_array())
                    .cloned()
                    .unwrap_or_default();
                let (kept, removed) = ad_filter::filter_feed_items(list);
                total_removed += removed;
                if !kept.is_empty() {
                    return Ok(FilteredResult {
                        data: kept,
                        removed_ad_count: total_removed,
                    });
                }
            }

            let newlist_url = format!(
                "https://api.bilibili.com/x/web-interface/newlist?rid={rid}&pn=1&ps=20"
            );
            if let Ok(res) = self.get_json(&newlist_url).await {
                let archives = res
                    .pointer("/data/archives")
                    .and_then(|v| v.as_array())
                    .cloned()
                    .unwrap_or_default();
                let (kept, removed) = ad_filter::filter_feed_items(archives);
                total_removed += removed;
                return Ok(FilteredResult {
                    data: kept,
                    removed_ad_count: total_removed,
                });
            }
        }

        Ok(FilteredResult {
            data: Vec::new(),
            removed_ad_count: total_removed,
        })
    }

    pub async fn get_weekly_series(&self) -> Result<Value, String> {
        let res = self
            .get_json("https://api.bilibili.com/x/web-interface/popular/series/list")
            .await?;
        Ok(res.pointer("/data/list").cloned().unwrap_or_else(|| json!([])))
    }

    pub async fn get_weekly_detail(&self, number: i32) -> Result<FilteredResult<Value>, String> {
        let url = format!(
            "https://api.bilibili.com/x/web-interface/popular/series/one?number={number}"
        );
        let res = self.get_json(&url).await?;
        let list = res
            .pointer("/data/list")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let (kept, removed) = ad_filter::filter_feed_items(list);
        Ok(FilteredResult {
            data: json!({
                "config": res.pointer("/data/config").cloned().unwrap_or(Value::Null),
                "list": kept
            }),
            removed_ad_count: removed,
        })
    }

    pub async fn get_precious_videos(&self) -> Result<FilteredResult<Vec<Value>>, String> {
        let res = self
            .get_json("https://api.bilibili.com/x/web-interface/popular/precious?page_size=50&page=1")
            .await?;
        let list = res
            .pointer("/data/list")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let (kept, removed) = ad_filter::filter_feed_items(list);
        Ok(FilteredResult {
            data: kept,
            removed_ad_count: removed,
        })
    }

    // ==================== 搜索 ====================

    pub async fn get_hot_search(&self) -> Result<FilteredResult<Vec<Value>>, String> {
        let res = self
            .get_wbi_json(
                "https://api.bilibili.com/x/web-interface/wbi/search/square",
                vec![("limit".to_string(), "14".to_string())],
            )
            .await?;

        let list = res
            .pointer("/data/trending/list")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let (kept, removed) = ad_filter::filter_hot_search(list);
        Ok(FilteredResult {
            data: kept,
            removed_ad_count: removed,
        })
    }

    pub async fn get_search_suggest(&self, term: &str) -> Result<Vec<Value>, String> {
        let enc = wbi::encode_wbi_component(term);
        let url = format!("https://s.search.bilibili.com/main/suggest?term={enc}&main_ver=v1");
        let res = self.get_json(&url).await?;
        Ok(res
            .pointer("/result/tag")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default())
    }

    pub async fn search_advanced(
        &self,
        keyword: &str,
        search_type: &str, // video | media_bangumi | media_ft | live | bili_user | article
        order: &str,
        duration: i32,
        tids: i32,
        page: i32,
    ) -> Result<FilteredResult<Value>, String> {
        let mut params = vec![
            ("search_type".to_string(), search_type.to_string()),
            ("keyword".to_string(), keyword.to_string()),
            ("order".to_string(), order.to_string()),
            ("page".to_string(), page.to_string()),
            ("page_size".to_string(), "24".to_string()),
        ];
        if search_type == "video" {
            params.push(("duration".to_string(), duration.to_string()));
            params.push(("tids".to_string(), tids.to_string()));
        }

        let res = self
            .get_wbi_json("https://api.bilibili.com/x/web-interface/wbi/search/type", params)
            .await?;

        let result_list = res
            .pointer("/data/result")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();

        let (kept, removed) = if search_type == "video" {
            ad_filter::filter_related_videos(result_list)
        } else {
            (result_list, 0)
        };

        let num_results = res
            .pointer("/data/numResults")
            .and_then(|v| v.as_i64())
            .unwrap_or(kept.len() as i64);

        Ok(FilteredResult {
            data: json!({
                "list": kept,
                "numResults": num_results,
                "page": page
            }),
            removed_ad_count: removed,
        })
    }

    // ==================== 动态与我的 / 消息中心 ====================

    pub async fn get_dynamic_portal(&self) -> Result<Value, String> {
        if !self.storage.is_logged_in().await {
            return Ok(json!({ "needLogin": true, "upList": [] }));
        }
        let res = self
            .get_json("https://api.bilibili.com/x/polymer/web-dynamic/v1/portal")
            .await?;
        Ok(json!({
            "needLogin": false,
            "upList": res.pointer("/data/up_list").cloned().unwrap_or_else(|| json!([])),
            "liveUsers": res.pointer("/data/live_users").cloned().unwrap_or(Value::Null)
        }))
    }

    pub async fn get_dynamic_feed(
        &self,
        offset: Option<String>,
        type_filter: Option<String>, // all | video
        host_mid: Option<i64>,
    ) -> Result<FilteredResult<Value>, String> {
        if !self.storage.is_logged_in().await {
            return Ok(FilteredResult {
                data: json!({ "needLogin": true, "items": [], "offset": "", "hasMore": false }),
                removed_ad_count: 0,
            });
        }
        let dtype = type_filter.as_deref().unwrap_or("all");
        let mut url = format!(
            "https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/all?type={dtype}&platform=web"
        );
        if let Some(mid) = host_mid.filter(|&m| m > 0) {
            url.push_str(&format!("&host_mid={mid}"));
        }
        if let Some(off) = offset.filter(|s| !s.is_empty()) {
            url.push_str("&offset=");
            url.push_str(&wbi::encode_wbi_component(&off));
        }
        let res = self.get_json(&url).await?;
        let raw_items = res
            .pointer("/data/items")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let (clean_items, removed) = ad_filter::filter_dynamic_items(raw_items);

        Ok(FilteredResult {
            data: json!({
                "needLogin": false,
                "items": clean_items,
                "offset": res.pointer("/data/offset").and_then(|v| v.as_str()).unwrap_or(""),
                "hasMore": res.pointer("/data/has_more").and_then(|v| v.as_bool()).unwrap_or(false)
            }),
            removed_ad_count: removed,
        })
    }

    pub async fn get_watch_history(
        &self,
        keyword: Option<String>,
        max: Option<i64>,
        view_at: Option<i64>,
        business: Option<String>,
    ) -> Result<Value, String> {
        if !self.storage.is_logged_in().await {
            return Ok(json!({ "needLogin": true, "list": [], "cursor": null, "hasMore": false }));
        }
        if let Some(kw) = keyword.filter(|s| !s.trim().is_empty()) {
            let url = format!(
                "https://api.bilibili.com/x/web-interface/history/search?pn=1&ps=30&keyword={}",
                wbi::encode_wbi_component(kw.trim())
            );
            let res = self.get_json(&url).await?;
            let list = res.pointer("/data/list").cloned().unwrap_or_else(|| json!([]));
            return Ok(json!({
                "needLogin": false,
                "list": list,
                "cursor": null,
                "hasMore": false
            }));
        }

        let mut url =
            "https://api.bilibili.com/x/web-interface/history/cursor?ps=30&type=all".to_string();
        if let (Some(m), Some(vt)) = (max.filter(|&x| x > 0), view_at.filter(|&x| x > 0)) {
            url.push_str(&format!("&max={m}&view_at={vt}"));
            if let Some(biz) = business.filter(|b| !b.is_empty()) {
                url.push_str(&format!("&business={}", wbi::encode_wbi_component(&biz)));
            }
        }
        let res = self.get_json(&url).await?;
        let list = res
            .pointer("/data/list")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let cursor = res.pointer("/data/cursor").cloned().unwrap_or(Value::Null);
        let next_max = cursor.get("max").and_then(|v| v.as_i64()).unwrap_or(0);
        let has_more = list.len() >= 20 && next_max > 0;
        Ok(json!({
            "needLogin": false,
            "list": list,
            "cursor": cursor,
            "hasMore": has_more
        }))
    }

    pub async fn delete_watch_history(&self, kid: &str) -> Result<Value, String> {
        self.post_form(
            "https://api.bilibili.com/x/v2/history/delete",
            vec![("kid".to_string(), kid.to_string())],
        )
        .await
    }

    pub async fn report_play_progress(
        &self,
        aid: i64,
        cid: i64,
        progress_secs: i64,
        epid: Option<i64>,
        sid: Option<i64>,
    ) -> Result<Value, String> {
        if !self.storage.is_cloud_history_sync_enabled().await {
            return Ok(json!({ "code": 0, "skipped": true }));
        }
        if !self.storage.is_logged_in().await {
            return Ok(json!({ "code": 0, "skipped": true }));
        }
        let prog = progress_secs.max(0);
        if let (Some(ep), Some(season)) = (epid.filter(|&x| x > 0), sid.filter(|&x| x > 0)) {
            return self
                .post_form(
                    "https://api.bilibili.com/x/click-interface/web/heartbeat",
                    vec![
                        ("aid".to_string(), aid.max(0).to_string()),
                        ("cid".to_string(), cid.max(0).to_string()),
                        ("epid".to_string(), ep.to_string()),
                        ("sid".to_string(), season.to_string()),
                        ("type".to_string(), "4".to_string()),
                        ("sub_type".to_string(), "1".to_string()),
                        ("played_time".to_string(), prog.to_string()),
                        ("realtime".to_string(), prog.to_string()),
                        ("play_type".to_string(), "0".to_string()),
                    ],
                )
                .await;
        }
        if aid <= 0 || cid <= 0 {
            return Ok(json!({ "code": 0, "skipped": true }));
        }
        self.post_form(
            "https://api.bilibili.com/x/v2/history/report",
            vec![
                ("aid".to_string(), aid.to_string()),
                ("cid".to_string(), cid.to_string()),
                ("progress".to_string(), prog.to_string()),
            ],
        )
        .await
    }

    pub async fn get_watch_later(&self) -> Result<Value, String> {
        if !self.storage.is_logged_in().await {
            return Ok(json!({ "needLogin": true, "list": [] }));
        }
        let res = self
            .get_json("https://api.bilibili.com/x/v2/history/toview/web")
            .await?;
        Ok(json!({
            "needLogin": false,
            "list": res.pointer("/data/list").cloned().unwrap_or_else(|| json!([]))
        }))
    }

    pub async fn toggle_watch_later(&self, bvid: &str, add: bool) -> Result<Value, String> {
        let url = if add {
            "https://api.bilibili.com/x/v2/history/toview/add"
        } else {
            "https://api.bilibili.com/x/v2/history/toview/del"
        };
        let res = self
            .post_form(url, vec![("bvid".to_string(), bvid.to_string())])
            .await?;
        ensure_bili_ok(res, if add { "加入稍后再看" } else { "移出稍后再看" })
    }

    pub async fn remove_watch_later(&self, aid: u64) -> Result<Value, String> {
        let res = self
            .post_form(
                "https://api.bilibili.com/x/v2/history/toview/del",
                vec![("aid".to_string(), aid.to_string())],
            )
            .await?;
        ensure_bili_ok(res, "移出稍后再看")
    }

    pub async fn clear_watched_watch_later(&self) -> Result<Value, String> {
        let res = self
            .post_form(
                "https://api.bilibili.com/x/v2/history/toview/del",
                vec![("viewed".to_string(), "true".to_string())],
            )
            .await?;
        ensure_bili_ok(res, "清除已观看稍后再看")
    }

    pub async fn clear_all_watch_later(&self) -> Result<Value, String> {
        let res = self
            .post_form("https://api.bilibili.com/x/v2/history/toview/clear", vec![])
            .await?;
        ensure_bili_ok(res, "清空稍后再看")
    }

    pub async fn get_fav_folders(&self, up_mid: i64) -> Result<Value, String> {
        if !self.storage.is_logged_in().await {
            return Ok(json!({ "needLogin": true, "list": [], "collected": [] }));
        }
        let created_url = format!(
            "https://api.bilibili.com/x/v3/fav/folder/created/list-all?up_mid={up_mid}"
        );
        let collected_url = format!(
            "https://api.bilibili.com/x/v3/fav/folder/collected/list?pn=1&ps=20&up_mid={up_mid}&platform=web"
        );
        let created_res = self.get_json(&created_url).await?;
        let collected_res = self.get_json(&collected_url).await.unwrap_or(Value::Null);
        Ok(json!({
            "needLogin": false,
            "list": created_res.pointer("/data/list").cloned().unwrap_or_else(|| json!([])),
            "collected": collected_res.pointer("/data/list").cloned().unwrap_or_else(|| json!([]))
        }))
    }

    pub async fn get_fav_resources(&self, media_id: i64, pn: i32) -> Result<Value, String> {
        let url = format!(
            "https://api.bilibili.com/x/v3/fav/resource/list?media_id={media_id}&pn={pn}&ps=20&platform=web"
        );
        let res = self.get_json(&url).await?;
        Ok(res.get("data").cloned().unwrap_or(Value::Null))
    }

    pub async fn get_message_unread(&self) -> Result<Value, String> {
        if !self.storage.is_logged_in().await {
            return Ok(json!({ "needLogin": true }));
        }
        let res = self
            .get_json("https://api.bilibili.com/x/msgfeed/unread")
            .await?;
        Ok(res.get("data").cloned().unwrap_or(Value::Null))
    }

    pub async fn get_message_feed(&self, kind: &str) -> Result<Value, String> {
        if !self.storage.is_logged_in().await {
            return Ok(json!({ "needLogin": true, "items": [] }));
        }
        let url = match kind {
            "at" => "https://api.bilibili.com/x/msgfeed/at?build=0&mobi_app=web",
            "like" => "https://api.bilibili.com/x/msgfeed/like?build=0&mobi_app=web",
            "system" => "https://message.bilibili.com/x/sys-msg/query_user_notify?page_size=20&build=0&mobi_app=web",
            _ => "https://api.bilibili.com/x/msgfeed/reply?build=0&mobi_app=web",
        };
        let res = self.get_json(url).await?;
        Ok(json!({
            "needLogin": false,
            "data": res.get("data").cloned().unwrap_or(Value::Null)
        }))
    }

    // ==================== 番剧 / 影视 PGC ====================

    pub async fn get_pgc_season(
        &self,
        season_id: Option<i64>,
        ep_id: Option<i64>,
    ) -> Result<Value, String> {
        let query = if let Some(ep) = ep_id.filter(|&x| x > 0) {
            format!("ep_id={ep}")
        } else if let Some(ss) = season_id.filter(|&x| x > 0) {
            format!("season_id={ss}")
        } else {
            return Err("缺少 season_id 或 ep_id".to_string());
        };
        let url = format!("https://api.bilibili.com/pgc/view/web/season?{query}");
        let res = self.get_json(&url).await?;
        let code = res.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
        if code != 0 {
            let msg = res.get("message").and_then(|m| m.as_str()).unwrap_or("获取番剧详情失败");
            return Err(format!("番剧接口错误 ({code}): {msg}"));
        }
        Ok(res.get("result").cloned().unwrap_or(Value::Null))
    }

    pub async fn get_pgc_play_url(&self, ep_id: i64, cid: i64, qn: i64) -> Result<Value, String> {
        let url = format!(
            "https://api.bilibili.com/pgc/player/web/playurl?ep_id={ep_id}&cid={cid}&qn={qn}&fnval=4048&fnver=0&fourk=1"
        );
        let res = self.get_json(&url).await?;
        let code = res.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
        if code != 0 {
            let msg = res.get("message").and_then(|m| m.as_str()).unwrap_or("获取番剧播放流失败");
            return Err(format!("番剧播放流错误 ({code}): {msg}"));
        }
        let mut data = res.get("result").cloned().unwrap_or(Value::Null);

        // 尽力拉取一份番剧单文件 MP4 兜底轨（失败不阻断主 DASH 返回）
        let fallback_url = format!(
            "https://api.bilibili.com/pgc/player/web/playurl?ep_id={ep_id}&cid={cid}&qn={}&fnval=1&fnver=0&fourk=0",
            qn.min(80)
        );
        match self.get_json(&fallback_url).await {
            Ok(fb_res) => {
                if fb_res.get("code").and_then(|c| c.as_i64()) == Some(0) {
                    if let Some(durl) = fb_res.pointer("/result/durl").cloned() {
                        if let Some(obj) = data.as_object_mut() {
                            obj.insert("fallback_durl".to_string(), durl);
                        }
                    }
                } else {
                    let fb_code = fb_res.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
                    self.diagnostics.record_error(
                        "pgc_playurl_mp4_fallback",
                        &format!("code={fb_code}"),
                    );
                }
            }
            Err(e) => {
                self.diagnostics
                    .record_error("pgc_playurl_mp4_fallback", &e);
            }
        }

        upgrade_play_data_https(&mut data);
        self.register_media_hosts_from_play_data(&data).await;
        Ok(data)
    }

    pub async fn follow_pgc_season(&self, season_id: i64, follow: bool) -> Result<Value, String> {
        let url = if follow {
            "https://api.bilibili.com/pgc/web/follow/add"
        } else {
            "https://api.bilibili.com/pgc/web/follow/del"
        };
        self.post_form(url, vec![("season_id".to_string(), season_id.to_string())])
            .await
    }

    /// 获取登录用户的追番 (type=1) / 追剧 (type=2) 列表
    pub async fn get_pgc_follow_list(
        &self,
        vmid: i64,
        follow_type: i32,
        pn: i32,
        ps: i32,
    ) -> Result<Value, String> {
        if !self.storage.is_logged_in().await || vmid <= 0 {
            return Ok(json!({ "needLogin": true, "list": [], "total": 0 }));
        }
        let url = format!(
            "https://api.bilibili.com/x/space/bangumi/follow/list?type={follow_type}&pn={pn}&ps={ps}&vmid={vmid}"
        );
        let res = self.get_json(&url).await?;
        let list = res.pointer("/data/list").cloned().unwrap_or_else(|| json!([]));
        let total = res.pointer("/data/total").and_then(|v| v.as_i64()).unwrap_or(0);
        Ok(json!({
            "needLogin": false,
            "list": list,
            "total": total
        }))
    }

    /// 获取番剧(1)/国创(4)/电影(2)/电视剧(5)/纪录片(3)/综艺(7) 推荐索引，自动回退排行榜
    pub async fn get_pgc_index(
        &self,
        season_type: i32,
        page: i32,
        page_size: i32,
    ) -> Result<FilteredResult<Vec<Value>>, String> {
        let mut total_removed = 0usize;
        let idx_url = format!(
            "https://api.bilibili.com/pgc/season/index/result?st={season_type}&season_type={season_type}&pagesize={page_size}&type=1&page={page}&order=3&sort=0"
        );
        if let Ok(res) = self.get_json(&idx_url).await {
            let code = res.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
            if code == 0 {
                let raw = res
                    .pointer("/data/list")
                    .and_then(|v| v.as_array())
                    .cloned()
                    .unwrap_or_default();
                let (kept, removed) = ad_filter::filter_pgc_items(raw);
                total_removed += removed;
                if !kept.is_empty() {
                    return Ok(FilteredResult {
                        data: kept,
                        removed_ad_count: total_removed,
                    });
                }
            }
        }

        let rank_url = format!(
            "https://api.bilibili.com/pgc/web/rank/list?day=3&season_type={season_type}"
        );
        let res = self.get_json(&rank_url).await?;
        let raw = res
            .pointer("/result/list")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let (kept, removed) = ad_filter::filter_pgc_items(raw);
        total_removed += removed;
        Ok(FilteredResult {
            data: kept,
            removed_ad_count: total_removed,
        })
    }

    // ==================== UP 主个人空间 ====================

    pub async fn get_space_info(&self, mid: i64) -> Result<Value, String> {
        let info_res = self
            .get_wbi_json(
                "https://api.bilibili.com/x/space/wbi/acc/info",
                vec![("mid".to_string(), mid.to_string())],
            )
            .await?;
        let stat_res = self
            .get_json(&format!(
                "https://api.bilibili.com/x/relation/stat?vmid={mid}"
            ))
            .await
            .unwrap_or(Value::Null);
        let upstat_res = self
            .get_json(&format!(
                "https://api.bilibili.com/x/space/upstat?mid={mid}"
            ))
            .await
            .unwrap_or(Value::Null);

        Ok(json!({
            "info": info_res.get("data").cloned().unwrap_or(Value::Null),
            "relation": stat_res.get("data").cloned().unwrap_or(Value::Null),
            "upstat": upstat_res.get("data").cloned().unwrap_or(Value::Null),
        }))
    }

    pub async fn get_space_videos(
        &self,
        mid: i64,
        order: &str, // pubdate | click | stow
        pn: i32,
        keyword: Option<String>,
    ) -> Result<Value, String> {
        let mut params = vec![
            ("mid".to_string(), mid.to_string()),
            ("ps".to_string(), "24".to_string()),
            ("pn".to_string(), pn.to_string()),
            ("order".to_string(), order.to_string()),
        ];
        if let Some(kw) = keyword.filter(|s| !s.trim().is_empty()) {
            params.push(("keyword".to_string(), kw.trim().to_string()));
        }
        let res = self
            .get_wbi_json("https://api.bilibili.com/x/space/wbi/arc/search", params)
            .await?;
        Ok(res.get("data").cloned().unwrap_or(Value::Null))
    }

    pub async fn get_space_seasons(&self, mid: i64) -> Result<Value, String> {
        let url = format!(
            "https://api.bilibili.com/x/polymer/web-space/seasons_series_list?mid={mid}&page_num=1&page_size=20"
        );
        let res = self.get_json(&url).await?;
        Ok(res.pointer("/data/items_lists").cloned().unwrap_or(Value::Null))
    }

    pub async fn get_user_followings(
        &self,
        vmid: i64,
        pn: i32,
        ps: i32,
    ) -> Result<Value, String> {
        let page = pn.max(1);
        let size = ps.clamp(1, 50);
        let url = format!(
            "https://api.bilibili.com/x/relation/followings?vmid={vmid}&pn={page}&ps={size}&order=desc"
        );
        let res = self.get_json(&url).await?;
        let list = res
            .pointer("/data/list")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let total = res
            .pointer("/data/total")
            .and_then(|v| v.as_i64())
            .unwrap_or(list.len() as i64);
        let has_more = (page as i64) * (size as i64) < total;
        Ok(json!({
            "list": list,
            "total": total,
            "hasMore": has_more
        }))
    }

    pub async fn get_user_followers(
        &self,
        vmid: i64,
        pn: i32,
        ps: i32,
    ) -> Result<Value, String> {
        let page = pn.max(1);
        let size = ps.clamp(1, 50);
        let url = format!(
            "https://api.bilibili.com/x/relation/followers?vmid={vmid}&pn={page}&ps={size}"
        );
        let res = self.get_json(&url).await?;
        let list = res
            .pointer("/data/list")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let total = res
            .pointer("/data/total")
            .and_then(|v| v.as_i64())
            .unwrap_or(list.len() as i64);
        let has_more = (page as i64) * (size as i64) < total;
        Ok(json!({
            "list": list,
            "total": total,
            "hasMore": has_more
        }))
    }

    // ==================== 视频详情 / 播放流 / 字幕 / 雪碧图 / 弹幕 / 评论 / 互动 ====================

    pub async fn get_video_detail(&self, id: &str) -> Result<FilteredResult<Value>, String> {
        let is_logged_in = self.storage.is_logged_in().await;
        let cache_key = format!("vd:{}:{}", id.trim(), if is_logged_in { "auth" } else { "anon" });

        if let Some(cached_data) = self.cache.video_detail.write().await.get(&cache_key) {
            return Ok(FilteredResult {
                data: cached_data,
                removed_ad_count: 0,
            });
        }

        let client = self.clone();
        let id_owned = id.to_string();
        let key_owned = cache_key.clone();
        let res_data = self
            .cache
            .video_detail_flight
            .run(&cache_key, || async move {
                let query = if id_owned.starts_with("BV") || id_owned.starts_with("bv") {
                    format!("bvid={}", wbi::encode_wbi_component(&id_owned))
                } else {
                    let aid = id_owned.trim_start_matches("av").trim_start_matches("AV");
                    format!("aid={}", wbi::encode_wbi_component(aid))
                };
                let url = format!("https://api.bilibili.com/x/web-interface/view/detail?{query}");
                let res = client.get_json(&url).await?;

                let code = res.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
                if code != 0 {
                    let msg = res
                        .get("message")
                        .and_then(|m| m.as_str())
                        .unwrap_or("获取视频详情失败");
                    return Err(format!("B 站接口返回错误 ({code}): {msg}"));
                }

                let mut data = res.get("data").cloned().unwrap_or_else(|| json!({}));
                let related_raw = data
                    .get("Related")
                    .and_then(|v| v.as_array())
                    .cloned()
                    .unwrap_or_default();
                let (related_clean, removed) = ad_filter::filter_related_videos(related_raw);

                if let Some(obj) = data.as_object_mut() {
                    obj.insert("Related".to_string(), Value::Array(related_clean));
                    obj.insert("_removedAdCount".to_string(), json!(removed));
                }

                // 若已登录，顺便查询用户点赞/投币/收藏状态
                let bvid_str = data
                    .pointer("/View/bvid")
                    .and_then(|v| v.as_str())
                    .unwrap_or(&id_owned)
                    .to_string();
                if client.storage.is_logged_in().await && bvid_str.starts_with("BV") {
                    let enc_bv = wbi::encode_wbi_component(&bvid_str);
                    let liked = client
                        .get_json(&format!("https://api.bilibili.com/x/web-interface/archive/has/like?bvid={enc_bv}"))
                        .await
                        .ok()
                        .and_then(|v| v.get("data").and_then(|d| d.as_i64()))
                        .unwrap_or(0)
                        == 1;
                    let coins = client
                        .get_json(&format!("https://api.bilibili.com/x/web-interface/archive/coins?bvid={enc_bv}"))
                        .await
                        .ok()
                        .and_then(|v| v.pointer("/data/multiply").and_then(|d| d.as_i64()))
                        .unwrap_or(0);
                    let aid_num = data.pointer("/View/aid").and_then(|v| v.as_i64()).unwrap_or(0);
                    let favored = if aid_num > 0 {
                        client
                            .get_json(&format!("https://api.bilibili.com/x/v2/fav/video/favoured?aid={aid_num}"))
                            .await
                            .ok()
                            .and_then(|v| v.pointer("/data/favoured").and_then(|d| d.as_bool()))
                            .unwrap_or(false)
                    } else {
                        false
                    };
                    if let Some(obj) = data.as_object_mut() {
                        obj.insert(
                            "UserRelation".to_string(),
                            json!({ "liked": liked, "coins": coins, "favored": favored }),
                        );
                    }
                }

                client.cache.video_detail.write().await.insert(
                    key_owned,
                    data.clone(),
                    Duration::from_secs(VIDEO_DETAIL_TTL_SECS),
                );
                Ok(data)
            })
            .await?;

        let removed_ad_count = res_data
            .get("_removedAdCount")
            .and_then(|v| v.as_u64())
            .unwrap_or(0) as usize;
        Ok(FilteredResult {
            data: res_data,
            removed_ad_count,
        })
    }

    pub async fn get_play_url_mp4(&self, bvid: &str, cid: i64, qn: i64) -> Result<Value, String> {
        let params = vec![
            ("bvid".to_string(), bvid.to_string()),
            ("cid".to_string(), cid.to_string()),
            ("qn".to_string(), qn.min(80).to_string()),
            ("fnval".to_string(), "1".to_string()),
            ("fnver".to_string(), "0".to_string()),
            ("fourk".to_string(), "0".to_string()),
            ("platform".to_string(), "html5".to_string()),
            ("high_quality".to_string(), "1".to_string()),
        ];
        let res = self
            .get_wbi_json("https://api.bilibili.com/x/player/wbi/playurl", params)
            .await?;
        let code = res.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
        if code != 0 {
            let msg = res
                .get("message")
                .and_then(|m| m.as_str())
                .unwrap_or("获取 MP4 兜底播放流失败");
            return Err(format!("获取 MP4 兜底播放流失败 ({code}): {msg}"));
        }
        let mut data = res.get("data").cloned().unwrap_or(Value::Null);
        upgrade_play_data_https(&mut data);
        self.register_media_hosts_from_play_data(&data).await;
        Ok(data)
    }

    pub async fn get_play_url(&self, bvid: &str, cid: i64, qn: i64) -> Result<Value, String> {
        let dash_params = vec![
            ("bvid".to_string(), bvid.to_string()),
            ("cid".to_string(), cid.to_string()),
            ("qn".to_string(), qn.to_string()),
            ("fnval".to_string(), "4048".to_string()),
            ("fnver".to_string(), "0".to_string()),
            ("fourk".to_string(), "1".to_string()),
        ];

        let res = self
            .get_wbi_json("https://api.bilibili.com/x/player/wbi/playurl", dash_params)
            .await?;

        let code = res.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
        if code != 0 {
            let msg = res
                .get("message")
                .and_then(|m| m.as_str())
                .unwrap_or("获取播放流失败");
            return Err(format!("获取播放流失败 ({code}): {msg}"));
        }

        let mut data = res.get("data").cloned().unwrap_or_else(|| json!({}));

        // 同步获取一份 fnval=1 单文件 MP4 直链作为零风险兜底轨（失败记录诊断但不阻断主 DASH）
        match self.get_play_url_mp4(bvid, cid, qn).await {
            Ok(mp4_data) => {
                if let Some(durl) = mp4_data.get("durl").cloned() {
                    if let Some(obj) = data.as_object_mut() {
                        obj.insert("fallback_durl".to_string(), durl);
                    }
                }
            }
            Err(e) => {
                self.diagnostics.record_error("playurl_mp4_fallback", &e);
            }
        }

        upgrade_play_data_https(&mut data);
        self.register_media_hosts_from_play_data(&data).await;
        Ok(data)
    }

    pub async fn get_player_v2(&self, bvid: &str, cid: i64) -> Result<Value, String> {
        let res = self
            .get_wbi_json(
                "https://api.bilibili.com/x/player/wbi/v2",
                vec![
                    ("bvid".to_string(), bvid.to_string()),
                    ("cid".to_string(), cid.to_string()),
                ],
            )
            .await?;
        let data = res.get("data").cloned().unwrap_or(Value::Null);
        if let Some(subs) = data.pointer("/subtitle/subtitles").and_then(|v| v.as_array()) {
            for s in subs {
                if let Some(u) = s.get("subtitle_url").and_then(|v| v.as_str()) {
                    let full = if u.starts_with("//") {
                        format!("https:{u}")
                    } else {
                        u.to_string()
                    };
                    self.proxy.allow_url(&full).await;
                }
            }
        }
        Ok(data)
    }

    pub async fn get_videoshot(&self, bvid: &str, cid: i64) -> Result<Value, String> {
        let url = format!(
            "https://api.bilibili.com/x/player/videoshot?bvid={}&cid={cid}&index=1",
            wbi::encode_wbi_component(bvid)
        );
        let res = self.get_json(&url).await?;
        Ok(res.get("data").cloned().unwrap_or(Value::Null))
    }

    pub async fn get_danmaku_segment(
        &self,
        cid: i64,
        segment_index: i32,
    ) -> Result<Vec<DanmakuItem>, String> {
        let cache_key = format!("dm:{cid}:{segment_index}");
        if let Some(cached) = self.cache.danmaku_seg.write().await.get(&cache_key) {
            return Ok(cached);
        }

        let client = self.clone();
        let key_owned = cache_key.clone();
        self.cache
            .danmaku_seg_flight
            .run(&cache_key, || async move {
                let items = client.fetch_danmaku_segment_uncached(cid, segment_index).await?;
                if !items.is_empty() {
                    client.cache.danmaku_seg.write().await.insert(
                        key_owned,
                        items.clone(),
                        Duration::from_secs(DANMAKU_SEG_TTL_SECS),
                    );
                }
                Ok(items)
            })
            .await
    }

    async fn fetch_danmaku_segment_uncached(
        &self,
        cid: i64,
        segment_index: i32,
    ) -> Result<Vec<DanmakuItem>, String> {
        let seg_url = format!(
            "https://api.bilibili.com/x/v2/dm/web/seg.so?type=1&oid={cid}&segment_index={segment_index}"
        );
        self.guard_url(&seg_url).await?;
        let _ = self.ensure_buvid().await;
        let cookie_header = self.storage.get_cookie_header().await;

        let mut last_err: Option<String> = None;
        for attempt in 0..2u32 {
            if let Err(e) = self.rate_limiter.check_allowed().await {
                last_err = Some(e.to_string());
                break;
            }

            let mut req = self
                .http
                .get(&seg_url)
                .header(USER_AGENT, DEFAULT_USER_AGENT)
                .header(REFERER, "https://www.bilibili.com/")
                .header(ORIGIN, "https://www.bilibili.com");
            if !cookie_header.is_empty() {
                req = req.header(COOKIE, &cookie_header);
            }

            match req.send().await {
                Ok(resp) if resp.status().is_success() => {
                    self.rate_limiter.record_success().await;
                    match resp.bytes().await {
                        Ok(bytes) if !bytes.is_empty() => match danmaku::decode_dm_seg(&bytes) {
                            Ok(items) => return Ok(items),
                            Err(err) => {
                                let msg = format!(
                                    "[Danmaku] seg.so 解码失败 cid={cid} seg={segment_index}: {err}"
                                );
                                eprintln!("{msg}");
                                last_err = Some(msg);
                                break;
                            }
                        },
                        Ok(_) => {
                            // 合法空分片直接返回空集合
                            return Ok(Vec::new());
                        }
                        Err(err) => {
                            let msg = format!(
                                "[Danmaku] seg.so 读取字节失败 cid={cid} seg={segment_index}: {err}"
                            );
                            eprintln!("{msg}");
                            last_err = Some(msg);
                        }
                    }
                }
                Ok(resp) => {
                    let status_code = resp.status().as_u16();
                    let retry_after = resp
                        .headers()
                        .get(RETRY_AFTER)
                        .and_then(|v| v.to_str().ok());
                    let msg = format!(
                        "[Danmaku] seg.so HTTP 异常 cid={cid} seg={segment_index}: {status_code}"
                    );
                    eprintln!("{msg}");
                    last_err = Some(msg);
                    if status_code == 412 || status_code == 429 {
                        let wait_ms = RateLimitGuard::compute_backoff_ms(attempt, retry_after);
                        let cooldown = self.rate_limiter.record_rate_limit(status_code, None).await;
                        if cooldown > 0 {
                            break;
                        }
                        if attempt == 0 {
                            tokio::time::sleep(Duration::from_millis(wait_ms)).await;
                            continue;
                        }
                    }
                }
                Err(err) => {
                    let msg = format!(
                        "[Danmaku] seg.so 网络失败 cid={cid} seg={segment_index}: {err}"
                    );
                    eprintln!("{msg}");
                    last_err = Some(msg);
                }
            }

            if attempt == 0 {
                tokio::time::sleep(Duration::from_millis(350)).await;
            }
        }

        if segment_index <= 1 {
            let xml_url = format!("https://comment.bilibili.com/{cid}.xml");
            self.guard_url(&xml_url).await?;
            let xml_req = self
                .http
                .get(&xml_url)
                .header(USER_AGENT, DEFAULT_USER_AGENT)
                .header(REFERER, "https://www.bilibili.com/")
                .header(ORIGIN, "https://www.bilibili.com");
            match xml_req.send().await {
                Ok(resp) if resp.status().is_success() => {
                    if let Ok(bytes) = resp.bytes().await {
                        match danmaku::decode_dm_xml(&bytes) {
                            Ok(items) => return Ok(items),
                            Err(err) => {
                                eprintln!("[Danmaku] XML 回退解码失败 cid={cid}: {err}");
                            }
                        }
                    }
                }
                Ok(resp) => {
                    eprintln!("[Danmaku] XML 回退 HTTP 异常 cid={cid}: {}", resp.status().as_u16());
                }
                Err(err) => {
                    eprintln!("[Danmaku] XML 回退网络失败 cid={cid}: {err}");
                }
            }
        }

        // 后段分片拉取失败时显式向上报错，避免前端误判为空分片永不补拉
        if let Some(err) = last_err {
            Err(err)
        } else {
            Ok(Vec::new())
        }
    }

    /// 带内存+磁盘缓存及并发合并的 BilibiliSponsorBlock 查询
    pub async fn get_sponsor_segments_cached(
        &self,
        server_url: &str,
        bvid: &str,
        cid: Option<i64>,
        categories: &[String],
        allow_no_cid_fallback: bool,
    ) -> SponsorFetchResponse {
        let mut sorted_cats: Vec<String> = if categories.is_empty() {
            vec!["sponsor".to_string()]
        } else {
            categories.to_vec()
        };
        sorted_cats.sort();
        sorted_cats.dedup();
        let norm_server = sponsorblock::normalize_sponsor_server_url(server_url);
        if sponsorblock::is_retired_default_bsb_server(&norm_server) {
            return SponsorFetchResponse {
                segments: Vec::new(),
                status: "server_unavailable".to_string(),
                http_status: Some(410),
                elapsed_ms: 0,
                endpoint: norm_server,
                detail: sponsorblock::RETIRED_BSB_DETAIL.to_string(),
            };
        }
        let cache_key = format!(
            "bsb|{}|{}|{}|{}|{}",
            norm_server,
            bvid,
            cid.unwrap_or(0),
            allow_no_cid_fallback,
            sorted_cats.join(",")
        );

        if let Some(cached) = self.cache.get_bsb(&cache_key).await {
            return SponsorFetchResponse {
                detail: format!("{} [缓存命中]", cached.detail),
                ..cached
            };
        }

        let http = self.http.clone();
        let cache = Arc::clone(&self.cache);
        let server_owned = norm_server.clone();
        let bvid_owned = bvid.to_string();
        let cats_owned = sorted_cats.clone();
        let key_owned = cache_key.clone();

        match self
            .cache
            .bsb_flight
            .run(&cache_key, || async move {
                let resp = sponsorblock::fetch_sponsor_segments_detailed(
                    &http,
                    &server_owned,
                    &bvid_owned,
                    cid,
                    &cats_owned,
                    allow_no_cid_fallback,
                )
                .await;
                cache.set_bsb(key_owned, resp.clone()).await;
                Ok(resp)
            })
            .await
        {
            Ok(resp) => resp,
            Err(err) => SponsorFetchResponse {
                segments: Vec::new(),
                status: "network_error".to_string(),
                http_status: None,
                elapsed_ms: 0,
                endpoint: norm_server,
                detail: err,
            },
        }
    }

    pub async fn send_danmaku(
        &self,
        bvid: &str,
        cid: i64,
        msg: &str,
        progress_ms: i64,
        color: u32,
        mode: i32,
        fontsize: i32,
    ) -> Result<Value, String> {
        let rnd = wbi::current_unix_secs() * 1_000_000;
        self.post_form(
            "https://api.bilibili.com/x/v2/dm/post",
            vec![
                ("type".to_string(), "1".to_string()),
                ("oid".to_string(), cid.to_string()),
                ("bvid".to_string(), bvid.to_string()),
                ("msg".to_string(), msg.to_string()),
                ("progress".to_string(), progress_ms.to_string()),
                ("color".to_string(), color.to_string()),
                ("fontsize".to_string(), fontsize.to_string()),
                ("pool".to_string(), "0".to_string()),
                ("mode".to_string(), mode.to_string()),
                ("rnd".to_string(), rnd.to_string()),
            ],
        )
        .await
    }

    pub async fn get_comments(
        &self,
        oid: i64,
        reply_type: i32, // 1=视频, 11=图文动态, 17=纯文字/转发动态
        sort: i32,
        next_cursor: i64,
        pagination_offset: Option<String>,
    ) -> Result<FilteredResult<Value>, String> {
        let mode = map_comment_sort_to_mode(sort);
        let pagination_str = build_comment_pagination_str(pagination_offset.as_deref());
        let params = vec![
            ("oid".to_string(), oid.to_string()),
            ("type".to_string(), reply_type.to_string()),
            ("mode".to_string(), mode.to_string()),
            ("pagination_str".to_string(), pagination_str),
            ("plat".to_string(), "1".to_string()),
            ("seek_rpid".to_string(), String::new()),
            ("web_location".to_string(), "1315875".to_string()),
            ("ps".to_string(), "20".to_string()),
            ("next".to_string(), next_cursor.to_string()),
        ];

        let res = self
            .get_wbi_json("https://api.bilibili.com/x/v2/reply/wbi/main", params)
            .await?;

        let replies_raw = res
            .pointer("/data/replies")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let (replies, r1) = ad_filter::filter_comment_replies(replies_raw, false);
        // mode=2（按时间最新）时不混入普通热评置顶，严格保持时间倒序
        let (top_replies, r2) = if mode == 2 {
            (Vec::new(), 0)
        } else {
            let top_raw = res
                .pointer("/data/top_replies")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            ad_filter::filter_comment_replies(top_raw, true)
        };

        let cursor = res.pointer("/data/cursor").cloned().unwrap_or(Value::Null);
        Ok(FilteredResult {
            data: json!({
                "replies": replies,
                "topReplies": top_replies,
                "cursor": cursor
            }),
            removed_ad_count: r1 + r2,
        })
    }

    pub async fn get_comment_replies(
        &self,
        oid: i64,
        reply_type: i32,
        root: i64,
        pn: i32,
    ) -> Result<Value, String> {
        let url = format!(
            "https://api.bilibili.com/x/v2/reply/reply?type={reply_type}&oid={oid}&root={root}&pn={pn}&ps=10"
        );
        let res = self.get_json(&url).await?;
        Ok(res.get("data").cloned().unwrap_or(Value::Null))
    }

    pub async fn post_comment(
        &self,
        oid: i64,
        reply_type: i32,
        message: &str,
        root: Option<i64>,
        parent: Option<i64>,
    ) -> Result<Value, String> {
        let mut form = vec![
            ("type".to_string(), reply_type.to_string()),
            ("oid".to_string(), oid.to_string()),
            ("message".to_string(), message.to_string()),
            ("plat".to_string(), "1".to_string()),
        ];
        if let Some(r) = root.filter(|&x| x > 0) {
            form.push(("root".to_string(), r.to_string()));
        }
        if let Some(p) = parent.filter(|&x| x > 0) {
            form.push(("parent".to_string(), p.to_string()));
        }
        self.post_form("https://api.bilibili.com/x/v2/reply/add", form)
            .await
    }

    pub async fn action_comment(
        &self,
        oid: i64,
        reply_type: i32,
        rpid: i64,
        action_url: &str,
        action: i32,
    ) -> Result<Value, String> {
        let parsed = url::Url::parse(action_url)
            .map_err(|_| "评论操作 URL 格式不合法".to_string())?;
        if parsed.scheme() != "https" || parsed.host_str() != Some("api.bilibili.com") {
            return Err("拒绝向非 api.bilibili.com 域名发送评论操作".to_string());
        }
        self.post_form(
            action_url,
            vec![
                ("type".to_string(), reply_type.to_string()),
                ("oid".to_string(), oid.to_string()),
                ("rpid".to_string(), rpid.to_string()),
                ("action".to_string(), action.to_string()),
            ],
        )
        .await
    }

    fn attach_risk_verify_and_record(
        &self,
        scope: &str,
        res: &mut Value,
        header_voucher: Option<&str>,
        vtoken_present: bool,
    ) {
        let code = res.get("code").and_then(|v| v.as_i64()).unwrap_or(-1);
        if code == 0 {
            return;
        }
        let msg = res
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("unknown")
            .to_string();
        let has_ga_data = res
            .pointer("/data/ga_data")
            .is_some_and(|v| !v.is_null());
        let risk_opt = extract_gaia_risk_payload(res, header_voucher);
        let has_v_voucher = risk_opt
            .as_ref()
            .and_then(|r| r.v_voucher.as_ref())
            .is_some();
        if let Some(risk) = risk_opt {
            if let Ok(risk_json) = serde_json::to_value(&risk) {
                if let Some(obj) = res.as_object_mut() {
                    obj.insert("riskVerify".to_string(), risk_json);
                }
            }
        }
        self.diagnostics.record_error(
            scope,
            &format!(
                "code={code} msg={msg} has_ga_data={has_ga_data} has_v_voucher={has_v_voucher} vtoken_present={vtoken_present}"
            ),
        );
    }

    /// 步骤 B1：调用 B 站 Gaia vgate 注册接口获取极验参数（仅在用户触发风控后由可见弹窗调用）
    pub async fn register_gaia_vgate(
        &self,
        v_voucher: Option<&str>,
    ) -> Result<GaiaRegisterResponse, String> {
        let mut form = Vec::new();
        if let Some(v) = non_empty_trimmed(v_voucher) {
            form.push(("v_voucher".to_string(), v));
        }
        let (res, _, _) = self
            .post_form_with_referer_meta(
                "https://api.bilibili.com/x/gaia-vgate/v1/register",
                form,
                "https://www.bilibili.com/",
                None,
            )
            .await?;
        let code = res.get("code").and_then(|v| v.as_i64()).unwrap_or(-1);
        if code != 0 {
            let msg = res
                .get("message")
                .and_then(|v| v.as_str())
                .unwrap_or("unknown");
            self.diagnostics
                .record_error("bili_gaia_register", &format!("code={code} msg={msg}"));
            return Err(format!("获取人机验证挑战失败 ({code}): {msg}"));
        }
        let verify_type = res
            .pointer("/data/type")
            .and_then(|v| v.as_str())
            .unwrap_or("unsupported")
            .to_string();
        let token = res
            .pointer("/data/token")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let gt = non_empty_trimmed(
            res.pointer("/data/geetest/gt")
                .and_then(|v| v.as_str()),
        );
        let challenge = non_empty_trimmed(
            res.pointer("/data/geetest/challenge")
                .and_then(|v| v.as_str()),
        );
        if token.is_empty() || gt.is_none() || challenge.is_none() {
            self.diagnostics.record_error(
                "bili_gaia_register",
                &format!("code=0 type={verify_type} incomplete=true"),
            );
            return Err("当前风控验证类型暂不支持应用内弹窗，请在默认浏览器打开视频页手动操作".to_string());
        }
        Ok(GaiaRegisterResponse {
            verify_type,
            token,
            gt,
            challenge,
            message: None,
        })
    }

    /// 步骤 B2：提交用户亲自完成的极验结果换取 grisk_id / gaia_vtoken，并以 DPAPI 加密写入会话 Cookie
    pub async fn validate_gaia_vgate(
        &self,
        token: &str,
        challenge: &str,
        validate: &str,
        seccode: &str,
    ) -> Result<GaiaValidateResponse, String> {
        let token_t = token.trim();
        let challenge_t = challenge.trim();
        let validate_t = validate.trim();
        let seccode_t = seccode.trim();
        if token_t.is_empty()
            || challenge_t.is_empty()
            || validate_t.is_empty()
            || seccode_t.is_empty()
        {
            return Err("验证参数不完整，请重新完成人机验证".to_string());
        }
        let form = vec![
            ("token".to_string(), token_t.to_string()),
            ("challenge".to_string(), challenge_t.to_string()),
            ("validate".to_string(), validate_t.to_string()),
            ("seccode".to_string(), seccode_t.to_string()),
        ];
        let (res, _, header_vtoken) = self
            .post_form_with_referer_meta(
                "https://api.bilibili.com/x/gaia-vgate/v1/validate",
                form,
                "https://www.bilibili.com/",
                None,
            )
            .await?;
        let code = res.get("code").and_then(|v| v.as_i64()).unwrap_or(-1);
        let is_valid = res
            .pointer("/data/is_valid")
            .and_then(|v| v.as_i64())
            .unwrap_or(0);
        let vtoken = non_empty_trimmed(
            res.pointer("/data/grisk_id")
                .and_then(|v| v.as_str()),
        )
        .or(header_vtoken);
        let vtoken_present = vtoken.is_some();

        if code != 0 || is_valid != 1 || !vtoken_present {
            self.diagnostics.record_error(
                "bili_gaia_validate",
                &format!("code={code} is_valid={is_valid} vtoken_present={vtoken_present}"),
            );
            return Err("人机验证未通过，请重试或在默认浏览器手动操作".to_string());
        }

        if let Some(ref vt) = vtoken {
            let mut updates = HashMap::new();
            updates.insert("x-bili-gaia-vtoken".to_string(), vt.clone());
            let _ = self.storage.upsert_cookies(updates).await;
        }
        Ok(GaiaValidateResponse {
            valid: true,
            gaia_vtoken: vtoken,
            message: "验证通过".to_string(),
        })
    }

    pub async fn like_video(
        &self,
        bvid: &str,
        like: bool,
        aid: Option<i64>,
        gaia_vtoken: Option<&str>,
    ) -> Result<Value, String> {
        let referer = format!("https://www.bilibili.com/video/{bvid}/");
        let mut form = Vec::new();
        if let Some(id) = aid.filter(|&v| v > 0) {
            form.push(("aid".to_string(), id.to_string()));
        } else {
            form.push(("bvid".to_string(), bvid.to_string()));
        }
        form.push(("like".to_string(), if like { "1" } else { "2" }.to_string()));
        form.push(("eab_x".to_string(), "2".to_string()));
        form.push(("ramval".to_string(), "0".to_string()));
        form.push(("source".to_string(), "web_normal".to_string()));
        form.push(("ga".to_string(), "1".to_string()));
        let vtoken_present = non_empty_trimmed(gaia_vtoken).is_some();
        let (mut res, header_voucher, _) = self
            .post_form_with_referer_meta(
                "https://api.bilibili.com/x/web-interface/archive/like",
                form,
                &referer,
                gaia_vtoken,
            )
            .await?;
        self.attach_risk_verify_and_record(
            "bili_like",
            &mut res,
            header_voucher.as_deref(),
            vtoken_present,
        );
        Ok(res)
    }

    pub async fn coin_video(
        &self,
        bvid: &str,
        multiply: i32,
        select_like: Option<bool>,
        aid: Option<i64>,
        gaia_vtoken: Option<&str>,
    ) -> Result<Value, String> {
        let referer = format!("https://www.bilibili.com/video/{bvid}/");
        let with_like = if select_like.unwrap_or(true) {
            "1"
        } else {
            "0"
        };
        let mut form = Vec::new();
        if let Some(id) = aid.filter(|&v| v > 0) {
            form.push(("aid".to_string(), id.to_string()));
        } else {
            form.push(("bvid".to_string(), bvid.to_string()));
        }
        form.push(("multiply".to_string(), multiply.clamp(1, 2).to_string()));
        form.push(("select_like".to_string(), with_like.to_string()));
        form.push(("cross_domain".to_string(), "true".to_string()));
        form.push(("eab_x".to_string(), "2".to_string()));
        form.push(("ramval".to_string(), "0".to_string()));
        form.push(("source".to_string(), "web_normal".to_string()));
        form.push(("ga".to_string(), "1".to_string()));
        let vtoken_present = non_empty_trimmed(gaia_vtoken).is_some();
        let (mut res, header_voucher, _) = self
            .post_form_with_referer_meta(
                "https://api.bilibili.com/x/web-interface/coin/add",
                form,
                &referer,
                gaia_vtoken,
            )
            .await?;
        self.attach_risk_verify_and_record(
            "bili_coin",
            &mut res,
            header_voucher.as_deref(),
            vtoken_present,
        );
        Ok(res)
    }

    pub async fn triple_action(
        &self,
        bvid: &str,
        aid: Option<i64>,
        gaia_vtoken: Option<&str>,
    ) -> Result<Value, String> {
        let referer = format!("https://www.bilibili.com/video/{bvid}/");
        let mut form = Vec::new();
        if let Some(id) = aid.filter(|&v| v > 0) {
            form.push(("aid".to_string(), id.to_string()));
        } else {
            form.push(("bvid".to_string(), bvid.to_string()));
        }
        form.push(("eab_x".to_string(), "2".to_string()));
        form.push(("ramval".to_string(), "0".to_string()));
        form.push(("source".to_string(), "web_normal".to_string()));
        form.push(("ga".to_string(), "1".to_string()));
        form.push(("spmid".to_string(), "333.788.0.0".to_string()));
        form.push((
            "statistics".to_string(),
            r#"{"appId":100,"platform":5}"#.to_string(),
        ));
        let vtoken_present = non_empty_trimmed(gaia_vtoken).is_some();
        let (mut res, header_voucher, _) = self
            .post_form_with_referer_meta(
                "https://api.bilibili.com/x/web-interface/archive/like/triple",
                form,
                &referer,
                gaia_vtoken,
            )
            .await?;
        self.attach_risk_verify_and_record(
            "bili_triple",
            &mut res,
            header_voucher.as_deref(),
            vtoken_present,
        );
        Ok(res)
    }

    pub async fn fav_video(
        &self,
        rid: i64,
        add_media_ids: &str,
        del_media_ids: &str,
    ) -> Result<Value, String> {
        self.post_form(
            "https://api.bilibili.com/x/v3/fav/resource/deal",
            vec![
                ("rid".to_string(), rid.to_string()),
                ("type".to_string(), "2".to_string()),
                ("add_media_ids".to_string(), add_media_ids.to_string()),
                ("del_media_ids".to_string(), del_media_ids.to_string()),
            ],
        )
        .await
    }

    pub async fn modify_relation(&self, fid: i64, follow: bool) -> Result<Value, String> {
        self.post_form(
            "https://api.bilibili.com/x/relation/modify",
            vec![
                ("fid".to_string(), fid.to_string()),
                ("act".to_string(), if follow { "1" } else { "2" }.to_string()),
                ("re_src".to_string(), "11".to_string()),
            ],
        )
        .await
    }

    pub async fn get_video_ai_conclusion(
        &self,
        bvid: &str,
        cid: i64,
        up_mid: i64,
    ) -> Result<Value, String> {
        let params = crate::ai_bridge::build_ai_conclusion_params(bvid, cid, up_mid);
        let res = self
            .get_wbi_json(
                "https://api.bilibili.com/x/web-interface/view/conclusion/get",
                params,
            )
            .await?;
        Ok(res.get("data").cloned().unwrap_or(Value::Null))
    }

    pub async fn fetch_subtitle_json(
        &self,
        raw_url: &str,
    ) -> Result<Vec<crate::ai_bridge::SubtitleCueDto>, String> {
        let trimmed = raw_url.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }
        let full_url = if trimmed.starts_with("//") {
            format!("https:{trimmed}")
        } else if trimmed.starts_with("http://") {
            trimmed.replacen("http://", "https://", 1)
        } else {
            trimmed.to_string()
        };
        let validated_url = crate::proxy::is_allowed_subtitle_url(&full_url)?;
        self.guard_url(validated_url.as_str()).await?;
        let resp = self
            .http
            .get(validated_url)
            .header(USER_AGENT, DEFAULT_USER_AGENT)
            .header(REFERER, "https://www.bilibili.com/")
            .send()
            .await
            .map_err(|e| format!("拉取字幕 JSON 失败: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("字幕请求返回 {}", resp.status()));
        }
        const MAX_SUBTITLE_BYTES: u64 = 5 * 1024 * 1024;
        if let Some(cl) = resp.content_length() {
            if cl > MAX_SUBTITLE_BYTES {
                return Err(format!("字幕响应体过大 ({cl} bytes)，已拒绝解析"));
            }
        }
        let mut raw_bytes = Vec::new();
        let mut stream = resp.bytes_stream();
        use futures_util::StreamExt;
        while let Some(chunk_res) = stream.next().await {
            let chunk = chunk_res.map_err(|e| format!("读取字幕响应流失败: {e}"))?;
            if (raw_bytes.len() as u64).saturating_add(chunk.len() as u64) > MAX_SUBTITLE_BYTES {
                return Err("字幕响应体超过 5MB 安全上限，已中止".to_string());
            }
            raw_bytes.extend_from_slice(&chunk);
        }
        let json: Value = serde_json::from_slice(&raw_bytes)
            .map_err(|e| format!("解析字幕 JSON 失败: {e}"))?;
        let body = json
            .get("body")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let cues = body
            .into_iter()
            .filter_map(|item| {
                let from = item.get("from").and_then(|v| v.as_f64())?;
                let to = item.get("to").and_then(|v| v.as_f64())?;
                let content = item
                    .get("content")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                if content.is_empty() {
                    return None;
                }
                Some(crate::ai_bridge::SubtitleCueDto { from, to, content })
            })
            .collect();
        Ok(cues)
    }
}

/// 生成标准 B 站 Web 端会话指纹 Cookie `b_lsid`（格式：8位随机大写HEX_Unix毫秒大写HEX）
pub(crate) fn generate_b_lsid() -> String {
    let rand_part: u32 = rand::random();
    let ts_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    format!("{rand_part:08X}_{ts_ms:X}")
}

/// 纯函数：仅将协议相对路径 `//...` 补全为 `https://...`，保留已有的 `http://` 与 `https://` 协议原样
pub(crate) fn upgrade_url_str_to_https(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if trimmed.starts_with("//") {
        format!("https:{trimmed}")
    } else {
        trimmed.to_string()
    }
}

/// 统一升级 playurl 返回 JSON 中所有音视频主备直链为 HTTPS
pub(crate) fn upgrade_play_data_https(data: &mut Value) {
    for arr_path in [
        "/dash/video",
        "/dash/audio",
        "/dash/dolby/audio",
        "/dash/flac/audio",
        "/durl",
        "/fallback_durl",
    ] {
        if let Some(arr) = data.pointer_mut(arr_path).and_then(|v| v.as_array_mut()) {
            for item in arr.iter_mut() {
                let Some(obj) = item.as_object_mut() else {
                    continue;
                };
                for key in ["baseUrl", "base_url", "url"] {
                    if let Some(val) = obj.get_mut(key) {
                        if let Some(s) = val.as_str() {
                            let upgraded = upgrade_url_str_to_https(s);
                            *val = Value::String(upgraded);
                        }
                    }
                }
                for bkey in ["backupUrl", "backup_url"] {
                    if let Some(barr) = obj.get_mut(bkey).and_then(|v| v.as_array_mut()) {
                        for bu in barr.iter_mut() {
                            if let Some(s) = bu.as_str() {
                                let upgraded = upgrade_url_str_to_https(s);
                                *bu = Value::String(upgraded);
                            }
                        }
                    }
                }
            }
        }
    }
}

pub(crate) fn ensure_bili_ok(res: Value, action: &str) -> Result<Value, String> {
    let code = res.get("code").and_then(|v| v.as_i64());
    if code == Some(0) {
        return Ok(res);
    }
    let msg = res
        .get("message")
        .and_then(|v| v.as_str())
        .unwrap_or("未知错误");
    match code {
        Some(c) => Err(format!("{action}失败 ({c}): {msg}")),
        None => Err(format!("{action}失败: 响应缺少 code 字段")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_generate_b_lsid_format() {
        let lsid = generate_b_lsid();
        let parts: Vec<&str> = lsid.split('_').collect();
        assert_eq!(parts.len(), 2, "b_lsid 应为 2 段下划线分隔: {lsid}");
        assert_eq!(parts[0].len(), 8, "随机前缀应为 8 位大写 HEX: {lsid}");
        assert!(parts[0]
            .chars()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_lowercase()));
        assert!(!parts[1].is_empty());
        assert!(parts[1]
            .chars()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_lowercase()));
    }

    #[test]
    fn test_ensure_bili_ok_validates_code_zero() {
        let ok = ensure_bili_ok(json!({ "code": 0, "message": "0" }), "测试").unwrap();
        assert_eq!(ok.get("code").and_then(|v| v.as_i64()), Some(0));

        let err_nonzero = ensure_bili_ok(
            json!({ "code": -111, "message": "csrf 校验失败" }),
            "移出稍后再看",
        )
        .unwrap_err();
        assert!(err_nonzero.contains("-111"));
        assert!(err_nonzero.contains("csrf"));

        let err_missing = ensure_bili_ok(json!({ "message": "bad" }), "清空稍后再看").unwrap_err();
        assert!(err_missing.contains("code"));
    }

    #[test]
    fn test_single_flight_once_coalesces_concurrent_calls() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let lock = Arc::new(tokio::sync::Mutex::new(()));
            let value = Arc::new(tokio::sync::RwLock::new(None::<String>));
            let fetch_count = Arc::new(AtomicUsize::new(0));

            let mut handles = Vec::new();
            for _ in 0..8 {
                let l = Arc::clone(&lock);
                let v = Arc::clone(&value);
                let c = Arc::clone(&fetch_count);
                handles.push(tokio::spawn(async move {
                    single_flight_once(
                        &l,
                        || {
                            let vv = Arc::clone(&v);
                            async move { vv.read().await.clone() }
                        },
                        || {
                            let vv = Arc::clone(&v);
                            let cc = Arc::clone(&c);
                            async move {
                                tokio::time::sleep(Duration::from_millis(20)).await;
                                cc.fetch_add(1, Ordering::SeqCst);
                                let res = "initialized_keys".to_string();
                                *vv.write().await = Some(res.clone());
                                Ok::<_, String>(res)
                            }
                        },
                    )
                    .await
                    .unwrap()
                }));
            }

            for h in handles {
                assert_eq!(h.await.unwrap(), "initialized_keys");
            }
            assert_eq!(fetch_count.load(Ordering::SeqCst), 1);
        });
    }

    #[test]
    fn test_upgrade_play_data_https() {
        let mut data = json!({
            "dash": {
                "video": [{
                    "baseUrl": "http://upos-sz-mirrorcos.bilivideo.com/v.m4s?e=1",
                    "backupUrl": ["//upos-hz-mirrorakam.akamaized.net/v.m4s", "http://127.0.0.1:8080/local.m4s"]
                }],
                "audio": [{
                    "base_url": "http://upos-sz-mirrorali.bilivideo.com/a.m4s",
                    "backup_url": ["http://xy.mcdn.bilivideo.cn/a.m4s"]
                }],
                "dolby": { "audio": [{ "baseUrl": "http://upos-sz-mirrorhw.bilivideo.com/d.m4s" }] }
            },
            "fallback_durl": [{
                "url": "http://upos-sz-mirror08c.bilivideo.com/f.mp4",
                "backup_url": ["//upos-sz-mirrorcos.bilivideo.com/f2.mp4"]
            }]
        });

        upgrade_play_data_https(&mut data);

        assert_eq!(
            data.pointer("/dash/video/0/baseUrl").and_then(|v| v.as_str()),
            Some("http://upos-sz-mirrorcos.bilivideo.com/v.m4s?e=1")
        );
        assert_eq!(
            data.pointer("/dash/video/0/backupUrl/0").and_then(|v| v.as_str()),
            Some("https://upos-hz-mirrorakam.akamaized.net/v.m4s")
        );
        assert_eq!(
            data.pointer("/dash/video/0/backupUrl/1").and_then(|v| v.as_str()),
            Some("http://127.0.0.1:8080/local.m4s")
        );
        assert_eq!(
            data.pointer("/dash/audio/0/base_url").and_then(|v| v.as_str()),
            Some("http://upos-sz-mirrorali.bilivideo.com/a.m4s")
        );
        assert_eq!(
            data.pointer("/dash/audio/0/backup_url/0").and_then(|v| v.as_str()),
            Some("http://xy.mcdn.bilivideo.cn/a.m4s")
        );
        assert_eq!(
            data.pointer("/dash/dolby/audio/0/baseUrl").and_then(|v| v.as_str()),
            Some("http://upos-sz-mirrorhw.bilivideo.com/d.m4s")
        );
        assert_eq!(
            data.pointer("/fallback_durl/0/url").and_then(|v| v.as_str()),
            Some("http://upos-sz-mirror08c.bilivideo.com/f.mp4")
        );
        assert_eq!(
            data.pointer("/fallback_durl/0/backup_url/0").and_then(|v| v.as_str()),
            Some("https://upos-sz-mirrorcos.bilivideo.com/f2.mp4")
        );
    }

    #[test]
    fn test_b23_input_validation_whitelist_and_https_upgrade() {
        let u = validate_b23_input_url("http://b23.tv/abc123").expect("应允许 http b23.tv 并升级");
        assert_eq!(u.as_str(), "https://b23.tv/abc123");

        let u2 = validate_b23_input_url("  https://B23.TV/XyZ_9-0?p=2  ").expect("大小写域名应放行");
        assert_eq!(u2.scheme(), "https");
        assert_eq!(u2.host_str(), Some("b23.tv"));

        let u3 = validate_b23_input_url("http://b23.tv:80/test1").expect("80 端口应升级并清理");
        assert_eq!(u3.as_str(), "https://b23.tv/test1");

        assert!(validate_b23_input_url("https://www.bilibili.com/video/BV1xx411c7mD").is_err());
        assert!(validate_b23_input_url("https://evil-b23.tv/abc").is_err());
        assert!(validate_b23_input_url("https://b23.tv.evil.com/abc").is_err());
        assert!(validate_b23_input_url("https://sub.b23.tv/abc").is_err());
        assert!(validate_b23_input_url("https://user:pass@b23.tv/abc").is_err());
        assert!(validate_b23_input_url("https://b23.tv:8443/abc").is_err());
        assert!(validate_b23_input_url("ftp://b23.tv/abc").is_err());
        assert!(validate_b23_input_url("").is_err());
    }

    #[test]
    fn test_b23_rejects_private_ip_loopback_and_control_chars() {
        for bad in [
            "http://127.0.0.1/x",
            "http://localhost/x",
            "http://192.168.1.1/x",
            "http://10.0.0.1/x",
            "http://172.16.0.1/x",
            "http://169.254.169.254/latest/meta-data",
            "http://[::1]/x",
            "https://b23.tv/abc\r\nInjected: 1",
            "https://b23.tv/abc\0def",
            "https://b23.tv/abc def",
        ] {
            assert!(validate_b23_input_url(bad).is_err(), "应拒绝输入: {bad}");
        }

        assert!(!is_allowed_bili_landing_host("127.0.0.1"));
        assert!(!is_allowed_bili_landing_host("10.0.0.2"));
        assert!(!is_allowed_bili_landing_host("192.168.0.1"));
        assert!(!is_allowed_bili_landing_host("[::1]"));
        assert!(!is_allowed_bili_landing_host("localhost"));
        assert!(!is_allowed_bili_landing_host("bilibili.com.evil.com"));
        assert!(!is_allowed_bili_landing_host("evilbilibili.com"));
        assert!(is_allowed_bili_landing_host("bilibili.com"));
        assert!(is_allowed_bili_landing_host("www.bilibili.com"));
        assert!(is_allowed_bili_landing_host("m.bilibili.com"));
        assert!(is_allowed_bili_landing_host("b23.tv"));
    }

    #[test]
    fn test_b23_hop_validation_and_tracking_param_cleanup() {
        let hop_ok = url::Url::parse("http://www.bilibili.com/video/BV1GJ411x7h7?p=2&vd_source=abc&spm_id_from=333.1007&t=30&share_source=copy_web&ts=12345").unwrap();
        let validated = validate_b23_hop_url(&hop_ok).expect("合法 B 站落地页应通过");
        assert_eq!(validated.scheme(), "https");
        assert_eq!(
            clean_resolved_bili_url(&validated),
            "https://www.bilibili.com/video/BV1GJ411x7h7?p=2&t=30"
        );

        let only_tracking = url::Url::parse("https://www.bilibili.com/video/BV1GJ411x7h7?vd_source=xyz&bbid=123&unique_k=aaa").unwrap();
        assert_eq!(
            clean_resolved_bili_url(&only_tracking),
            "https://www.bilibili.com/video/BV1GJ411x7h7"
        );
    }

    #[test]
    fn test_extract_gaia_risk_payload_decision_ctx_and_header_voucher() {
        // 正常 code=0 绝不误报风控
        assert!(extract_gaia_risk_payload(&serde_json::json!({ "code": 0, "data": {} }), None).is_none());

        // -401 真实 decision_ctx.v_voucher 结构（绝不泄漏 ip/ua/mid）
        let res_401 = serde_json::json!({
            "code": -401,
            "message": "非法访问",
            "data": {
                "ga_data": {
                    "risk_level": 1,
                    "decisions": ["verify_captcha_level2"],
                    "decision_ctx": {
                        "ip": "1.2.3.4",
                        "ua": "secret-ua",
                        "mid": "999",
                        "v_voucher": "voucher_ctx_123"
                    }
                }
            }
        });
        let p1 = extract_gaia_risk_payload(&res_401, None).expect("应识别 -401 ga_data");
        assert!(p1.need_risk_verify);
        assert_eq!(p1.code, -401);
        assert_eq!(p1.risk_level, Some(1));
        assert_eq!(p1.decisions, vec!["verify_captcha_level2"]);
        assert_eq!(p1.v_voucher.as_deref(), Some("voucher_ctx_123"));
        let dumped = serde_json::to_string(&p1).unwrap();
        assert!(!dumped.contains("1.2.3.4"));
        assert!(!dumped.contains("secret-ua"));

        // -352 + 响应头 x-bili-gaia-vvoucher
        let res_352 = serde_json::json!({
            "code": -352,
            "message": "风控校验失败",
            "data": {}
        });
        let p2 = extract_gaia_risk_payload(&res_352, Some("voucher_hdr_456"))
            .expect("应识别 -352 header voucher");
        assert_eq!(p2.v_voucher.as_deref(), Some("voucher_hdr_456"));

        // 内联 geetest 参数
        let res_inline = serde_json::json!({
            "code": -401,
            "message": "非法访问",
            "data": {
                "ga_data": {
                    "type": "geetest",
                    "token": "tok_inline",
                    "geetest": { "gt": "gt_abc", "challenge": "chg_xyz" }
                }
            }
        });
        let p3 = extract_gaia_risk_payload(&res_inline, None).expect("应识别内联 geetest");
        assert_eq!(p3.verify_type.as_deref(), Some("geetest"));
        assert_eq!(p3.token.as_deref(), Some("tok_inline"));
        assert_eq!(p3.gt.as_deref(), Some("gt_abc"));
        assert_eq!(p3.challenge.as_deref(), Some("chg_xyz"));
    }

    #[test]
    fn test_append_gaia_vtoken_query_param_safe() {
        let base = "https://api.bilibili.com/x/web-interface/coin/add";
        assert_eq!(append_gaia_vtoken_query_param(base, None).unwrap(), base);
        assert_eq!(append_gaia_vtoken_query_param(base, Some("   ")).unwrap(), base);
        let encoded = append_gaia_vtoken_query_param(base, Some("abc+1&evil=2")).unwrap();
        assert!(encoded.contains("gaia_vtoken=abc%2B1%26evil%3D2"));
        assert!(!encoded.contains("&evil=2"));
        assert!(append_gaia_vtoken_query_param(base, Some("bad\ntoken")).is_err());
    }

    #[test]
    fn test_b23_hop_validation_rejects_bad_targets() {
        for bad_hop in [
            "http://127.0.0.1:8080/internal",
            "http://192.168.1.10/admin",
            "http://[::ffff:127.0.0.1]/x",
            "https://evil.example.com/video/BV1GJ411x7h7",
            "https://user:pw@www.bilibili.com/video/BV1GJ411x7h7",
            "javascript:alert(1)",
        ] {
            let parsed = url::Url::parse(bad_hop).unwrap();
            assert!(validate_b23_hop_url(&parsed).is_err(), "应拦截跳转目标: {bad_hop}");
        }
    }

    #[test]
    fn test_map_comment_sort_to_mode() {
        assert_eq!(map_comment_sort_to_mode(0), 2);
        assert_eq!(map_comment_sort_to_mode(2), 2);
        assert_eq!(map_comment_sort_to_mode(3), 3);
        assert_eq!(map_comment_sort_to_mode(1), 3);
        assert_eq!(map_comment_sort_to_mode(-1), 3);
    }

    #[test]
    fn test_build_comment_pagination_str() {
        assert_eq!(build_comment_pagination_str(None), r#"{"offset":""}"#);
        assert_eq!(build_comment_pagination_str(Some("")), r#"{"offset":""}"#);
        assert_eq!(build_comment_pagination_str(Some("   ")), r#"{"offset":""}"#);

        let raw_offset = r#"{"type":1,"direction":1,"data":{"pn":2}}"#;
        let built = build_comment_pagination_str(Some(raw_offset));
        let parsed: Value = serde_json::from_str(&built).expect("pagination_str 必须是合法 JSON");
        assert_eq!(parsed.get("offset").and_then(|v| v.as_str()), Some(raw_offset));
    }
}

pub(crate) fn map_comment_sort_to_mode(sort: i32) -> i32 {
    if sort == 0 || sort == 2 {
        2
    } else {
        3
    }
}

pub(crate) fn build_comment_pagination_str(pagination_offset: Option<&str>) -> String {
    match pagination_offset.map(str::trim).filter(|s| !s.is_empty()) {
        Some(offset) => json!({ "offset": offset }).to_string(),
        None => r#"{"offset":""}"#.to_string(),
    }
}

const B23_MAX_REDIRECT_HOPS: usize = 3;
const B23_TRACKING_PARAMS: &[&str] = &[
    "vd_source",
    "spm_id_from",
    "from_spmid",
    "share_source",
    "share_medium",
    "share_plat",
    "share_session_id",
    "share_tag",
    "bbid",
    "ts",
    "buvid",
    "up_id",
    "unique_k",
    "plat_id",
    "is_story_h5",
    "share_from",
    "share_times",
];

fn validate_b23_input_url(raw: &str) -> Result<url::Url, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("短链地址不能为空".to_string());
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("短链地址包含非法字符或空白".to_string());
    }
    let mut parsed = url::Url::parse(trimmed).map_err(|_| "短链 URL 格式无效".to_string())?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("仅支持 http/https 协议的 b23.tv 短链".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("短链 URL 不允许携带凭据信息".to_string());
    }
    if !matches!(parsed.port(), None | Some(80) | Some(443)) {
        return Err("短链 URL 不允许非标准端口".to_string());
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| "短链 URL 缺少域名".to_string())?
        .to_ascii_lowercase();
    if host != "b23.tv" {
        return Err("仅允许解析 b23.tv 官方短链".to_string());
    }
    if parsed.scheme() == "http" {
        if parsed.port() == Some(80) {
            let _ = parsed.set_port(None);
        }
        let _ = parsed.set_scheme("https");
    }
    Ok(parsed)
}

fn is_allowed_bili_landing_host(host: &str) -> bool {
    let lower = host.trim().to_ascii_lowercase();
    let stripped = lower.trim_matches(|c| c == '[' || c == ']');
    if lower.is_empty() || stripped == "localhost" || stripped.ends_with(".localhost") {
        return false;
    }
    if stripped.parse::<std::net::IpAddr>().is_ok() || crate::proxy::is_forbidden_ip_str(host) {
        return false;
    }
    lower == "b23.tv" || lower == "bilibili.com" || lower.ends_with(".bilibili.com")
}

fn validate_b23_hop_url(url: &url::Url) -> Result<url::Url, String> {
    let raw = url.as_str();
    if raw.chars().any(|c| c.is_control()) {
        return Err("重定向目标包含非法控制字符".to_string());
    }
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err("重定向目标协议非法".to_string());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("重定向目标不允许携带凭据信息".to_string());
    }
    if !matches!(url.port(), None | Some(80) | Some(443)) {
        return Err("重定向目标不允许非标准端口".to_string());
    }
    let host = url
        .host_str()
        .ok_or_else(|| "重定向目标缺少域名".to_string())?;
    if !is_allowed_bili_landing_host(host) {
        return Err("重定向目标不在 B 站合法域名白名单内".to_string());
    }
    let mut upgraded = url.clone();
    if upgraded.scheme() == "http" {
        if upgraded.port() == Some(80) {
            let _ = upgraded.set_port(None);
        }
        let _ = upgraded.set_scheme("https");
    }
    Ok(upgraded)
}

fn clean_resolved_bili_url(url: &url::Url) -> String {
    let mut cleaned = url.clone();
    let kept: Vec<(String, String)> = url
        .query_pairs()
        .filter(|(k, _)| {
            let lower = k.to_ascii_lowercase();
            !B23_TRACKING_PARAMS.iter().any(|p| *p == lower)
        })
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    if kept.is_empty() {
        cleaned.set_query(None);
    } else {
        let mut ser = cleaned.query_pairs_mut();
        ser.clear();
        for (k, v) in kept {
            ser.append_pair(&k, &v);
        }
    }
    cleaned.into()
}

/// 安全解析 b23.tv 短链：复用独立无 Cookie 客户端、手动跟随最多 3 跳并逐跳校验域名与私网拦截。
pub async fn resolve_b23_short_url(raw_url: &str) -> Result<String, String> {
    let mut current = validate_b23_input_url(raw_url)?;
    static B23_HTTP_CLIENT: std::sync::OnceLock<Result<reqwest::Client, String>> =
        std::sync::OnceLock::new();
    let client = B23_HTTP_CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(5))
                .build()
                .map_err(|e| format!("创建短链解析客户端失败: {e}"))
        })
        .as_ref()
        .map_err(Clone::clone)?;

    for hop in 0..=B23_MAX_REDIRECT_HOPS {
        let resp = client
            .get(current.clone())
            .header(USER_AGENT, DEFAULT_USER_AGENT)
            .send()
            .await
            .map_err(|e| format!("请求 b23.tv 短链失败: {e}"))?;

        if resp.status().is_redirection() {
            if hop >= B23_MAX_REDIRECT_HOPS {
                let host = current.host_str().unwrap_or_default().to_ascii_lowercase();
                if host == "b23.tv" {
                    return Err("b23.tv 短链重定向次数过多".to_string());
                }
                break;
            }
            let Some(loc_hdr) = resp.headers().get(reqwest::header::LOCATION) else {
                break;
            };
            let loc = loc_hdr
                .to_str()
                .map_err(|_| "重定向 Location 头编码无效".to_string())?
                .trim();
            if loc.is_empty() || loc.chars().any(|c| c.is_control()) {
                return Err("重定向 Location 包含非法控制字符".to_string());
            }
            let joined = current
                .join(loc)
                .map_err(|_| "重定向目标 URL 无法解析".to_string())?;
            let validated = validate_b23_hop_url(&joined)?;
            current = validated;
            // 若已落地到 bilibili.com 及其合法子域且非短链，立即停止多余请求
            if let Some(host) = current.host_str() {
                let lower = host.to_ascii_lowercase();
                if lower == "bilibili.com" || lower.ends_with(".bilibili.com") {
                    break;
                }
            }
            continue;
        }
        break;
    }

    let final_url = validate_b23_hop_url(&current)?;
    Ok(clean_resolved_bili_url(&final_url))
}
