use crate::ai_bridge::SubtitleCueDto;
use futures_util::stream::{self, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex as StdMutex, OnceLock};
use std::time::Duration;
use tokio::sync::Mutex as AsyncMutex;

pub const SUBTITLE_BATCH_SIZE: usize = 25;
const BG_CONCURRENCY: usize = 4;

static IN_FLIGHT_JOBS: OnceLock<StdMutex<HashSet<String>>> = OnceLock::new();

fn in_flight_set() -> &'static StdMutex<HashSet<String>> {
    IN_FLIGHT_JOBS.get_or_init(|| StdMutex::new(HashSet::new()))
}

struct InFlightGuard {
    key: String,
}

impl InFlightGuard {
    fn try_acquire(key: String) -> Option<Self> {
        let mut guard = in_flight_set().lock().ok()?;
        if guard.contains(&key) {
            return None;
        }
        guard.insert(key.clone());
        Some(Self { key })
    }
}

impl Drop for InFlightGuard {
    fn drop(&mut self) {
        if let Ok(mut guard) = in_flight_set().lock() {
            guard.remove(&self.key);
        }
    }
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslatedSubtitleTrack {
    pub cid: i64,
    pub src_lang: String,
    pub target_lang: String,
    pub lan_doc: String,
    pub cues: Vec<SubtitleCueDto>,
    #[serde(default)]
    pub batch_size: usize,
    #[serde(default)]
    pub total_cues: usize,
    #[serde(default)]
    pub translated_batches: Vec<usize>,
    #[serde(default)]
    pub completed_batches: usize,
    #[serde(default)]
    pub total_batches: usize,
    #[serde(default = "default_true")]
    pub is_complete: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleTranslationProgressEvent {
    pub cid: i64,
    pub src_lang: String,
    pub target_lang: String,
    pub lan_doc: String,
    pub cues: Vec<SubtitleCueDto>,
    pub completed_batches: usize,
    pub total_batches: usize,
    pub is_complete: bool,
    pub failed_batches: usize,
    pub error: Option<String>,
}

/// 将 B 站字幕语种代码归一化为核心三语 ("zh" | "en" | "ja") 或 "other"
pub fn normalize_core_lang(lan: &str) -> &'static str {
    let trimmed = lan.trim().to_ascii_lowercase();
    let core = trimmed
        .strip_prefix("ai-trans-")
        .or_else(|| trimmed.strip_prefix("ai-"))
        .unwrap_or(&trimmed);

    if core.starts_with("zh") || core.contains("hans") || core.contains("hant") {
        "zh"
    } else if core.starts_with("en") {
        "en"
    } else if core.starts_with("ja") || core.starts_with("jp") {
        "ja"
    } else {
        "other"
    }
}

pub fn core_lang_display_name(lang: &str) -> &'static str {
    match lang {
        "zh" => "中文 (AI 翻译)",
        "en" => "English (AI 翻译)",
        "ja" => "日本語 (AI 翻译)",
        _ => "AI 翻译字幕",
    }
}

pub fn subtitle_cache_dir(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("subtitle_cache")
}

pub fn subtitle_cache_path(
    app_data_dir: &Path,
    cid: i64,
    src_lang: &str,
    target_lang: &str,
) -> PathBuf {
    let src = normalize_core_lang(src_lang);
    let dst = normalize_core_lang(target_lang);
    subtitle_cache_dir(app_data_dir).join(format!("{cid}_{src}_to_{dst}.json"))
}

pub fn read_cached_subtitle(
    app_data_dir: &Path,
    cid: i64,
    src_lang: &str,
    target_lang: &str,
) -> Option<TranslatedSubtitleTrack> {
    let path = subtitle_cache_path(app_data_dir, cid, src_lang, target_lang);
    let text = fs::read_to_string(path).ok()?;
    serde_json::from_str::<TranslatedSubtitleTrack>(&text).ok()
}

pub fn write_cached_subtitle(
    app_data_dir: &Path,
    track: &TranslatedSubtitleTrack,
) -> Result<(), String> {
    let dir = subtitle_cache_dir(app_data_dir);
    fs::create_dir_all(&dir).map_err(|e| format!("创建字幕缓存目录失败: {e}"))?;
    let path = subtitle_cache_path(app_data_dir, track.cid, &track.src_lang, &track.target_lang);
    let json = serde_json::to_string_pretty(track)
        .map_err(|e| format!("序列化翻译字幕失败: {e}"))?;
    crate::storage::atomic_write_bytes(&path, json.as_bytes())
        .map_err(|e| format!("写入翻译字幕缓存失败: {e}"))
}

type CancelRegistryMap = std::collections::HashMap<String, (u64, tokio::sync::watch::Sender<bool>)>;

fn next_cancel_gen() -> u64 {
    static GEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    GEN.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
}

fn translation_cancel_registry() -> &'static AsyncMutex<CancelRegistryMap> {
    static REG: std::sync::OnceLock<AsyncMutex<CancelRegistryMap>> = std::sync::OnceLock::new();
    REG.get_or_init(|| AsyncMutex::new(std::collections::HashMap::new()))
}

struct TranslationCancelGuard {
    key: String,
    generation: u64,
}

impl Drop for TranslationCancelGuard {
    fn drop(&mut self) {
        if let Ok(mut guard) = translation_cancel_registry().try_lock() {
            if guard.get(&self.key).is_some_and(|(gen, _)| *gen == self.generation) {
                guard.remove(&self.key);
            }
        }
    }
}

async fn remove_cancel_entry(key: &str, generation: u64) {
    let mut guard = translation_cancel_registry().lock().await;
    if guard.get(key).is_some_and(|(gen, _)| *gen == generation) {
        guard.remove(key);
    }
}

/// 取消全部正在后台执行的字幕翻译任务（用于清理缓存或退出应用）
pub async fn cancel_all_translations() {
    let mut guard = translation_cancel_registry().lock().await;
    for (_, (_, tx)) in guard.drain() {
        let _ = tx.send(true);
    }
}

/// 取消指定视频 cid 的后台字幕翻译任务
pub async fn cancel_translation_for_cid(cid: i64) {
    let prefix = format!("{cid}:");
    let mut guard = translation_cancel_registry().lock().await;
    let keys: Vec<String> = guard
        .keys()
        .filter(|k| k.starts_with(&prefix))
        .cloned()
        .collect();
    for k in keys {
        if let Some((_, tx)) = guard.remove(&k) {
            let _ = tx.send(true);
        }
    }
}

pub fn list_cached_subtitles_for_cid(
    app_data_dir: &Path,
    cid: i64,
) -> Vec<TranslatedSubtitleTrack> {
    let dir = subtitle_cache_dir(app_data_dir);
    let prefix = format!("{cid}_");
    let mut tracks = Vec::new();
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with(&prefix) && name.ends_with(".json") {
                if let Ok(raw) = fs::read_to_string(entry.path()) {
                    if let Ok(track) = serde_json::from_str::<TranslatedSubtitleTrack>(&raw) {
                        tracks.push(track);
                    }
                }
            }
        }
    }
    tracks
}

pub fn clear_subtitle_cache(app_data_dir: &Path) {
    let dir = subtitle_cache_dir(app_data_dir);
    let _ = fs::remove_dir_all(dir);
}

/// 判断经过校验的 AI 接口 URL 主机名是否为本地回环地址（localhost / 127.0.0.1）
pub fn is_local_loopback_ai_url(url_str: &str) -> bool {
    let trimmed = url_str.trim();
    if trimmed.is_empty() {
        return false;
    }
    let Ok(parsed) = url::Url::parse(trimmed) else {
        return false;
    };
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let clean = host
        .to_ascii_lowercase()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_string();
    clean == "localhost" || clean == "127.0.0.1"
}

/// 统一构建 AI HTTP 客户端：本地回环地址自动禁用系统代理，防止 Ollama 502 与测试受代理干扰；
/// 非回环公网地址维持现有系统代理行为不变。
pub fn build_ai_http_client(
    target_url: &str,
    timeout_secs: u64,
) -> Result<reqwest::Client, reqwest::Error> {
    let mut builder = reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .redirect(reqwest::redirect::Policy::none());
    if is_local_loopback_ai_url(target_url) {
        builder = builder.no_proxy();
    }
    builder.build()
}

/// 校验 OpenAI 兼容 API Base URL：
/// - 仅允许 `https://`（唯一例外：api_key 为空且 host 精确为 `localhost` 或 `127.0.0.1` 时允许 `http://`）；
/// - 禁止 userinfo 与非 http(s) 协议；
/// - 拦截 RFC1918 私网、链路本地/元数据 IP（169.254.0.0/16 等）、IPv6 环回/私网/链路本地。
pub fn validate_ai_base_url(base_url: &str, api_key: &str) -> Result<String, String> {
    let trimmed = base_url.trim();
    if trimmed.is_empty() {
        return Err("未配置 API Base URL".to_string());
    }
    let parsed = url::Url::parse(trimmed)
        .map_err(|_| "API Base URL 格式不合法".to_string())?;
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("API Base URL 不允许包含认证信息".to_string());
    }
    let scheme = parsed.scheme();
    let Some(host) = parsed.host_str() else {
        return Err("API Base URL 缺少有效主机名".to_string());
    };
    let lower_host = host.to_ascii_lowercase();
    let clean_host = lower_host.trim_start_matches('[').trim_end_matches(']');
    let is_local_loopback = clean_host == "localhost" || clean_host == "127.0.0.1";

    match scheme {
        "https" => {
            if crate::proxy::is_forbidden_ip_str(clean_host) || clean_host == "localhost" {
                return Err("API Base URL 不允许指向本机或内网地址".to_string());
            }
        }
        "http" => {
            if !(api_key.trim().is_empty() && is_local_loopback) {
                return Err(
                    "出于安全考虑，AI API Base URL 必须使用 https://（仅无密钥的 localhost / 127.0.0.1 允许 http://）"
                        .to_string(),
                );
            }
        }
        _ => {
            return Err("AI API Base URL 仅支持 https:// 协议".to_string());
        }
    }

    Ok(trimmed.trim_end_matches('/').to_string())
}

fn build_chat_completions_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.ends_with("/chat/completions") {
        trimmed.to_string()
    } else {
        format!("{trimmed}/chat/completions")
    }
}

pub fn strip_think_tags(raw: &str) -> String {
    let mut s = raw.trim().to_string();
    loop {
        let lower = s.to_ascii_lowercase();
        let Some(start) = lower.find("<think>") else {
            break;
        };
        if let Some(rel_end) = lower[start..].find("</think>") {
            let end = start + rel_end + "</think>".len();
            let before = s[..start].trim_end();
            let after = s[end..].trim_start();
            s = match (before.is_empty(), after.is_empty()) {
                (true, _) => after.to_string(),
                (_, true) => before.to_string(),
                _ => format!("{before}\n{after}"),
            };
        } else {
            // 未闭合的 <think> 块直接裁除尾部
            s = s[..start].trim().to_string();
            break;
        }
    }

    let trimmed = s.trim();
    let stripped = if trimmed.starts_with("```") {
        let mut lines = trimmed.lines();
        let _first = lines.next();
        let body: Vec<&str> = lines.collect();
        let joined = body.join("\n");
        joined
            .trim()
            .strip_suffix("```")
            .unwrap_or(joined.trim())
            .trim()
            .to_string()
    } else {
        trimmed.to_string()
    };
    stripped
}

fn build_test_payload(model: &str, include_enable_thinking: bool) -> Value {
    let mut payload = json!({
        "model": if model.trim().is_empty() { "deepseek-chat" } else { model.trim() },
        "messages": [
            { "role": "system", "content": "Reply with OK only.\n/no_think" },
            { "role": "user", "content": "OK?" }
        ],
        "max_tokens": 8,
        "temperature": 0.0
    });
    if include_enable_thinking {
        if let Some(obj) = payload.as_object_mut() {
            obj.insert("enable_thinking".to_string(), json!(false));
        }
    }
    payload
}

pub fn build_translate_payload(
    model: &str,
    target_lang: &str,
    cues: &[SubtitleCueDto],
    include_enable_thinking: bool,
) -> Value {
    let target_name = match normalize_core_lang(target_lang) {
        "zh" => "Simplified Chinese",
        "en" => "English",
        "ja" => "Japanese",
        _ => target_lang,
    };

    let numbered_lines: Vec<String> = cues
        .iter()
        .enumerate()
        .map(|(i, c)| format!("{i}|||{}", c.content.replace('\n', " ")))
        .collect();

    let system_prompt = format!(
        "You are a precise subtitle translator. Translate each line into {target_name}. \
        Return ONLY a JSON array of strings in the exact same length and order as the input lines, \
        with no markdown code fences or extra explanation.\n/no_think"
    );
    let user_prompt = format!(
        "Translate these {} subtitle lines (format: index|||text). Output a JSON array of {} translated strings:\n{}",
        cues.len(),
        cues.len(),
        numbered_lines.join("\n")
    );

    let mut payload = json!({
        "model": model,
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_prompt }
        ],
        "temperature": 0.2
    });
    if include_enable_thinking {
        if let Some(obj) = payload.as_object_mut() {
            obj.insert("enable_thinking".to_string(), json!(false));
        }
    }
    payload
}

fn should_retry_without_enable_thinking(status: reqwest::StatusCode, body_text: &str) -> bool {
    if status.as_u16() != 400 && status.as_u16() != 422 {
        return false;
    }
    let lower = body_text.to_ascii_lowercase();
    lower.contains("enable_thinking")
        || lower.contains("unknown")
        || lower.contains("unrecognized")
        || lower.contains("extra_forbidden")
}

async fn post_chat_completion_with_no_think_fallback(
    client: &reqwest::Client,
    endpoint: &str,
    api_key: &str,
    payload_with_flag: &Value,
    payload_without_flag: &Value,
) -> Result<(reqwest::StatusCode, String), String> {
    let resp = client
        .post(endpoint)
        .bearer_auth(api_key)
        .json(payload_with_flag)
        .send()
        .await
        .map_err(|e| format!("字幕翻译请求失败: {e}"))?;

    let status = resp.status();
    let body_text = resp.text().await.unwrap_or_default();

    if should_retry_without_enable_thinking(status, &body_text) {
        let retry_resp = client
            .post(endpoint)
            .bearer_auth(api_key)
            .json(payload_without_flag)
            .send()
            .await
            .map_err(|e| format!("字幕翻译重试请求失败: {e}"))?;
        let retry_status = retry_resp.status();
        let retry_text = retry_resp.text().await.unwrap_or_default();
        return Ok((retry_status, retry_text));
    }

    Ok((status, body_text))
}

pub async fn test_openai_compatible_api(
    base_url: &str,
    api_key: &str,
    model: &str,
) -> Result<String, String> {
    if base_url.trim().is_empty() {
        return Err("请先填写 Base URL".to_string());
    }
    let validated_base = validate_ai_base_url(base_url, api_key)?;
    if api_key.trim().is_empty() {
        return Err("请先填写 API Key".to_string());
    }
    let endpoint = build_chat_completions_url(&validated_base);
    let client = build_ai_http_client(&endpoint, 20)
        .map_err(|e| format!("初始化 HTTP 客户端失败: {e}"))?;

    let payload_with = build_test_payload(model, true);
    let payload_without = build_test_payload(model, false);

    let (status, body_text) = post_chat_completion_with_no_think_fallback(
        &client,
        &endpoint,
        api_key.trim(),
        &payload_with,
        &payload_without,
    )
    .await
    .map_err(|e| e.replace("字幕翻译请求失败", "连接翻译接口失败"))?;

    if !status.is_success() {
        return Err(format!(
            "接口返回 {status}: {}",
            body_text.chars().take(200).collect::<String>()
        ));
    }
    Ok("连接成功，字幕翻译接口可用".to_string())
}

async fn translate_batch(
    client: &reqwest::Client,
    endpoint: &str,
    api_key: &str,
    model: &str,
    target_lang: &str,
    cues: &[SubtitleCueDto],
) -> Result<Vec<SubtitleCueDto>, String> {
    let payload_with = build_translate_payload(model, target_lang, cues, true);
    let payload_without = build_translate_payload(model, target_lang, cues, false);

    let (status, body_text) = post_chat_completion_with_no_think_fallback(
        client,
        endpoint,
        api_key,
        &payload_with,
        &payload_without,
    )
    .await?;

    if !status.is_success() {
        return Err(format!(
            "翻译接口错误 ({status}): {}",
            body_text.chars().take(300).collect::<String>()
        ));
    }

    let val: Value =
        serde_json::from_str(&body_text).map_err(|e| format!("解析翻译响应 JSON 失败: {e}"))?;

    let raw_content = val
        .pointer("/choices/0/message/content")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "翻译响应缺少 choices[0].message.content".to_string())?;

    let cleaned = strip_think_tags(raw_content);

    let translated_lines: Vec<String> = serde_json::from_str(&cleaned)
        .or_else(|_| {
            // 若模型未严格返回 JSON 数组，尝试按行拆分兜底
            let lines: Vec<String> = cleaned
                .lines()
                .map(|l| {
                    l.split_once("|||")
                        .map(|(_, text)| text)
                        .unwrap_or(l)
                        .trim()
                        .to_string()
                })
                .filter(|l| !l.is_empty())
                .collect();
            if lines.len() == cues.len() {
                Ok(lines)
            } else {
                Err("无法对齐译文行数".to_string())
            }
        })
        .map_err(|e| format!("解析译文数组失败: {e}"))?;

    let out = cues
        .iter()
        .enumerate()
        .map(|(i, orig)| SubtitleCueDto {
            from: orig.from,
            to: orig.to,
            content: translated_lines
                .get(i)
                .cloned()
                .unwrap_or_else(|| orig.content.clone()),
        })
        .collect();
    Ok(out)
}

/// 根据当前视频播放时间点，规划“当前所在批次优先 + 前后邻近扩散”的翻译顺序
pub fn plan_priority_batch_order(
    cues: &[SubtitleCueDto],
    batch_size: usize,
    current_time: f64,
) -> Vec<usize> {
    if cues.is_empty() || batch_size == 0 {
        return Vec::new();
    }
    let total_batches = (cues.len() + batch_size - 1) / batch_size;
    let anchor_cue_idx = cues
        .iter()
        .position(|c| c.to >= current_time)
        .unwrap_or_else(|| cues.len() - 1);
    let anchor = (anchor_cue_idx / batch_size).min(total_batches - 1);

    let mut order = Vec::with_capacity(total_batches);
    order.push(anchor);
    let mut forward = anchor + 1;
    let mut backward = anchor.checked_sub(1);

    while order.len() < total_batches {
        if forward < total_batches {
            order.push(forward);
            forward += 1;
        }
        if let Some(b) = backward {
            order.push(b);
            backward = b.checked_sub(1);
        }
        if forward < total_batches && order.len() < total_batches {
            order.push(forward);
            forward += 1;
        }
    }

    order
}

fn build_track_from_map(
    cid: i64,
    norm_src: &str,
    norm_dst: &str,
    total_cues: usize,
    total_batches: usize,
    batch_map: &BTreeMap<usize, Vec<SubtitleCueDto>>,
    force_complete: Option<bool>,
) -> TranslatedSubtitleTrack {
    let translated_batches: Vec<usize> = batch_map.keys().copied().collect();
    let completed_batches = translated_batches.len();
    let cues: Vec<SubtitleCueDto> = batch_map.values().flat_map(|v| v.iter().cloned()).collect();
    let is_complete = force_complete.unwrap_or(completed_batches == total_batches && total_batches > 0);
    TranslatedSubtitleTrack {
        cid,
        src_lang: norm_src.to_string(),
        target_lang: norm_dst.to_string(),
        lan_doc: core_lang_display_name(norm_dst).to_string(),
        cues,
        batch_size: SUBTITLE_BATCH_SIZE,
        total_cues,
        translated_batches,
        completed_batches,
        total_batches,
        is_complete,
    }
}

/// 播放进度优先 + 小批次并发渐进式翻译字幕，首批同步返回上屏并写缓存，剩余批次后台并发补全
pub async fn translate_subtitles_progressive(
    app_data_dir: PathBuf,
    cid: i64,
    src_lang: &str,
    target_lang: &str,
    cues: Vec<SubtitleCueDto>,
    current_time: f64,
    base_url: &str,
    api_key: &str,
    model: &str,
    on_progress: Arc<dyn Fn(SubtitleTranslationProgressEvent) + Send + Sync>,
) -> Result<TranslatedSubtitleTrack, String> {
    translate_subtitles_progressive_inner(
        app_data_dir,
        cid,
        src_lang,
        target_lang,
        cues,
        current_time,
        base_url,
        api_key,
        model,
        on_progress,
        false,
    )
    .await
}

async fn translate_subtitles_progressive_inner(
    app_data_dir: PathBuf,
    cid: i64,
    src_lang: &str,
    target_lang: &str,
    cues: Vec<SubtitleCueDto>,
    current_time: f64,
    base_url: &str,
    api_key: &str,
    model: &str,
    on_progress: Arc<dyn Fn(SubtitleTranslationProgressEvent) + Send + Sync>,
    allow_test_loopback: bool,
) -> Result<TranslatedSubtitleTrack, String> {
    let norm_src = normalize_core_lang(src_lang).to_string();
    let norm_dst = normalize_core_lang(target_lang).to_string();
    let job_key = format!("{cid}_{norm_src}_{norm_dst}");

    let existing_cache = read_cached_subtitle(&app_data_dir, cid, &norm_src, &norm_dst);
    if let Some(ref cached) = existing_cache {
        if cached.is_complete && !cached.cues.is_empty() {
            return Ok(cached.clone());
        }
    }

    let in_flight_guard = match InFlightGuard::try_acquire(job_key) {
        Some(g) => g,
        None => {
            if let Some(cached) = existing_cache {
                if !cached.cues.is_empty() {
                    return Ok(cached);
                }
            }
            return Err("该语种正在后台翻译中，请稍候".to_string());
        }
    };

    if api_key.trim().is_empty() {
        return Err("尚未配置字幕翻译 API Key，请先在「设置 → AI 接口配置」中填写".to_string());
    }
    if cues.is_empty() {
        return Err("源字幕为空，无法执行翻译".to_string());
    }

    let validated_base = if allow_test_loopback {
        base_url.trim().trim_end_matches('/').to_string()
    } else {
        validate_ai_base_url(base_url, api_key)?
    };
    let endpoint = build_chat_completions_url(&validated_base);
    let model_name = if model.trim().is_empty() {
        "deepseek-chat".to_string()
    } else {
        model.trim().to_string()
    };
    let api_key_owned = api_key.trim().to_string();
    let client = build_ai_http_client(&endpoint, 45)
        .map_err(|e| format!("创建翻译客户端失败: {e}"))?;

    let batches: Vec<Vec<SubtitleCueDto>> = cues
        .chunks(SUBTITLE_BATCH_SIZE)
        .map(|chunk| chunk.to_vec())
        .collect();
    let total_batches = batches.len();
    let total_cues = cues.len();

    let mut initial_map: BTreeMap<usize, Vec<SubtitleCueDto>> = BTreeMap::new();
    if let Some(cached) = existing_cache {
        if !cached.is_complete
            && cached.batch_size == SUBTITLE_BATCH_SIZE
            && cached.total_cues == total_cues
            && cached.total_batches == total_batches
            && !cached.translated_batches.is_empty()
        {
            let expected_len: usize = cached
                .translated_batches
                .iter()
                .filter_map(|idx| batches.get(*idx).map(|b| b.len()))
                .sum();
            if expected_len == cached.cues.len() {
                let mut sorted_batches = cached.translated_batches.clone();
                sorted_batches.sort_unstable();
                sorted_batches.dedup();
                let mut offset = 0usize;
                for idx in sorted_batches {
                    if let Some(src_batch) = batches.get(idx) {
                        let end = offset + src_batch.len();
                        if end <= cached.cues.len() {
                            initial_map.insert(idx, cached.cues[offset..end].to_vec());
                            offset = end;
                        }
                    }
                }
            }
        }
    }

    let priority_order = plan_priority_batch_order(&cues, SUBTITLE_BATCH_SIZE, current_time);
    let mut pending_batches: Vec<usize> = priority_order
        .into_iter()
        .filter(|idx| !initial_map.contains_key(idx))
        .collect();

    if pending_batches.is_empty() {
        let complete_track = build_track_from_map(
            cid,
            &norm_src,
            &norm_dst,
            total_cues,
            total_batches,
            &initial_map,
            Some(true),
        );
        write_cached_subtitle(&app_data_dir, &complete_track)?;
        return Ok(complete_track);
    }

    // 同步翻译当前播放点所在首批，保证秒级首屏上屏
    let first_idx = pending_batches.remove(0);
    let first_translated = translate_batch(
        &client,
        &endpoint,
        &api_key_owned,
        &model_name,
        &norm_dst,
        &batches[first_idx],
    )
    .await?;
    initial_map.insert(first_idx, first_translated);

    let initial_track = build_track_from_map(
        cid,
        &norm_src,
        &norm_dst,
        total_cues,
        total_batches,
        &initial_map,
        None,
    );
    write_cached_subtitle(&app_data_dir, &initial_track)?;

    if !pending_batches.is_empty() {
        let shared_map = Arc::new(AsyncMutex::new(initial_map));
        let batches_arc = Arc::new(batches);
        let cancel_key = format!("{cid}:{norm_src}:{norm_dst}");
        let cancel_gen = next_cancel_gen();
        let (cancel_tx, cancel_rx) = tokio::sync::watch::channel(false);
        if let Some((_, prev_tx)) = translation_cancel_registry()
            .lock()
            .await
            .insert(cancel_key.clone(), (cancel_gen, cancel_tx))
        {
            let _ = prev_tx.send(true);
        }
        let mut cancel_rx_loop = cancel_rx.clone();
        let cancel_key_cleanup = cancel_key.clone();
        tokio::spawn(async move {
            let _guard = in_flight_guard;
            let _cancel_guard = TranslationCancelGuard {
                key: cancel_key,
                generation: cancel_gen,
            };
            let client_ref = &client;
            let endpoint_ref = endpoint.as_str();
            let api_key_ref = api_key_owned.as_str();
            let model_ref = model_name.as_str();
            let dst_ref = norm_dst.as_str();
            let batches_ref = Arc::clone(&batches_arc);
            let cancel_rx_ref = &cancel_rx;

            let mut bg_stream = stream::iter(pending_batches)
                .map(|idx| {
                    let batch_cues = batches_ref[idx].clone();
                    async move {
                        if *cancel_rx_ref.borrow() {
                            return (idx, Err("TRANSLATION_CANCELLED".to_string()));
                        }
                        let res = match translate_batch(
                            client_ref,
                            endpoint_ref,
                            api_key_ref,
                            model_ref,
                            dst_ref,
                            &batch_cues,
                        )
                        .await
                        {
                            Ok(v) => Ok(v),
                            Err(_) => {
                                if *cancel_rx_ref.borrow() {
                                    return (idx, Err("TRANSLATION_CANCELLED".to_string()));
                                }
                                tokio::time::sleep(Duration::from_millis(800)).await;
                                if *cancel_rx_ref.borrow() {
                                    return (idx, Err("TRANSLATION_CANCELLED".to_string()));
                                }
                                translate_batch(
                                    client_ref,
                                    endpoint_ref,
                                    api_key_ref,
                                    model_ref,
                                    dst_ref,
                                    &batch_cues,
                                )
                                .await
                            }
                        };
                        (idx, res)
                    }
                })
                .buffer_unordered(BG_CONCURRENCY);

            let mut failed_batches = 0usize;
            let mut last_error: Option<String> = None;

            loop {
                let next_item = tokio::select! {
                    _ = cancel_rx_loop.changed() => {
                        if *cancel_rx_loop.borrow() {
                            break;
                        }
                        continue;
                    }
                    item = bg_stream.next() => item,
                };
                let Some((idx, res)) = next_item else {
                    break;
                };
                if *cancel_rx.borrow() {
                    break;
                }
                match res {
                    Ok(translated) => {
                        let track = {
                            let mut map = shared_map.lock().await;
                            map.insert(idx, translated);
                            let still_running = map.len() + failed_batches < total_batches;
                            let force_complete = if still_running { Some(false) } else { None };
                            build_track_from_map(
                                cid,
                                &norm_src,
                                &norm_dst,
                                total_cues,
                                total_batches,
                                &map,
                                force_complete,
                            )
                        };
                        if *cancel_rx.borrow() {
                            break;
                        }
                        let dir_for_write = app_data_dir.clone();
                        let track_for_write = track.clone();
                        let _ = tokio::task::spawn_blocking(move || {
                            write_cached_subtitle(&dir_for_write, &track_for_write)
                        })
                        .await;
                        let done = track.completed_batches + failed_batches >= total_batches;
                        if !done {
                            on_progress(SubtitleTranslationProgressEvent {
                                cid,
                                src_lang: norm_src.clone(),
                                target_lang: norm_dst.clone(),
                                lan_doc: track.lan_doc.clone(),
                                cues: track.cues,
                                completed_batches: track.completed_batches,
                                total_batches,
                                is_complete: false,
                                failed_batches,
                                error: last_error.clone(),
                            });
                        }
                    }
                    Err(e) => {
                        if e == "TRANSLATION_CANCELLED" {
                            break;
                        }
                        failed_batches += 1;
                        last_error = Some(e);
                    }
                }
            }
            drop(bg_stream);

            // 若已被取消（如清理缓存或退出），严禁重建缓存目录或回写旧结果
            if *cancel_rx.borrow() {
                remove_cancel_entry(&cancel_key_cleanup, cancel_gen).await;
                return;
            }

            let final_track = {
                let map = shared_map.lock().await;
                let complete = map.len() == total_batches && failed_batches == 0;
                build_track_from_map(
                    cid,
                    &norm_src,
                    &norm_dst,
                    total_cues,
                    total_batches,
                    &map,
                    Some(complete),
                )
            };
            let dir_for_write = app_data_dir.clone();
            let final_clone = final_track.clone();
            if !*cancel_rx.borrow() {
                let _ = tokio::task::spawn_blocking(move || {
                    write_cached_subtitle(&dir_for_write, &final_clone)
                })
                .await;
            }
            remove_cancel_entry(&cancel_key_cleanup, cancel_gen).await;
            on_progress(SubtitleTranslationProgressEvent {
                cid,
                src_lang: norm_src,
                target_lang: norm_dst,
                lan_doc: final_track.lan_doc,
                cues: final_track.cues,
                completed_batches: final_track.completed_batches,
                total_batches,
                is_complete: final_track.is_complete,
                failed_batches,
                error: last_error,
            });
        });
    }

    Ok(initial_track)
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{extract::State, http::StatusCode, routing::post, Json, Router};
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn test_normalize_core_lang() {
        assert_eq!(normalize_core_lang("zh-CN"), "zh");
        assert_eq!(normalize_core_lang("ai-zh"), "zh");
        assert_eq!(normalize_core_lang("ai-trans-zh"), "zh");
        assert_eq!(normalize_core_lang("en-US"), "en");
        assert_eq!(normalize_core_lang("ai-en"), "en");
        assert_eq!(normalize_core_lang("ai-trans-en"), "en");
        assert_eq!(normalize_core_lang("ja"), "ja");
        assert_eq!(normalize_core_lang("ai-ja"), "ja");
        assert_eq!(normalize_core_lang("ai-trans-ja"), "ja");
        assert_eq!(normalize_core_lang("ko"), "other");
    }

    #[test]
    fn test_build_translate_payload_disables_thinking() {
        let cues = vec![SubtitleCueDto {
            from: 0.0,
            to: 2.0,
            content: "Hello".to_string(),
        }];
        let payload = build_translate_payload("qwen3-32b", "zh", &cues, true);
        assert_eq!(payload["enable_thinking"], json!(false));
        let sys = payload["messages"][0]["content"].as_str().unwrap();
        assert!(sys.ends_with("/no_think"));
    }

    #[test]
    fn test_strip_think_tags() {
        assert_eq!(
            strip_think_tags("<think>reasoning...\nmore</think>\n[\"你好\"]"),
            "[\"你好\"]"
        );
        assert_eq!(
            strip_think_tags("<THINK>ABC</THINK>```json\n[\"世界\"]\n```"),
            "[\"世界\"]"
        );
        assert_eq!(strip_think_tags("[\"直接\"]\n<think>unclosed"), "[\"直接\"]");
    }

    #[test]
    fn test_plan_priority_batch_order() {
        let cues: Vec<SubtitleCueDto> = (0..120)
            .map(|i| SubtitleCueDto {
                from: i as f64 * 2.0,
                to: i as f64 * 2.0 + 1.8,
                content: format!("line-{i}"),
            })
            .collect();

        // 开头
        let start_order = plan_priority_batch_order(&cues, SUBTITLE_BATCH_SIZE, 0.0);
        assert_eq!(start_order[0], 0);
        assert_eq!(start_order.len(), 5);

        // 中间第 55 条 (2.0 * 55 = 110s -> batch 2)
        let mid_order = plan_priority_batch_order(&cues, SUBTITLE_BATCH_SIZE, 110.5);
        assert_eq!(mid_order[0], 2);
        assert_eq!(mid_order.len(), 5);
        let mut sorted = mid_order.clone();
        sorted.sort_unstable();
        sorted.dedup();
        assert_eq!(sorted, vec![0, 1, 2, 3, 4]);

        // 末尾
        let end_order = plan_priority_batch_order(&cues, SUBTITLE_BATCH_SIZE, 999.0);
        assert_eq!(end_order[0], 4);
        assert_eq!(end_order.len(), 5);
    }

    #[test]
    fn test_subtitle_cache_roundtrip_and_legacy_compat() {
        let tmp_dir = std::env::temp_dir().join("bilipure_sub_cache_test_v2");
        let _ = fs::remove_dir_all(&tmp_dir);

        let track = TranslatedSubtitleTrack {
            cid: 987654,
            src_lang: "en".to_string(),
            target_lang: "zh".to_string(),
            lan_doc: "中文 (AI 翻译)".to_string(),
            cues: vec![
                SubtitleCueDto {
                    from: 1.2,
                    to: 3.5,
                    content: "你好世界".to_string(),
                },
                SubtitleCueDto {
                    from: 4.0,
                    to: 6.2,
                    content: "第二句测试".to_string(),
                },
            ],
            batch_size: SUBTITLE_BATCH_SIZE,
            total_cues: 2,
            translated_batches: vec![0],
            completed_batches: 1,
            total_batches: 1,
            is_complete: true,
        };

        write_cached_subtitle(&tmp_dir, &track).expect("write cache ok");
        let loaded = read_cached_subtitle(&tmp_dir, 987654, "ai-en", "zh").expect("cache hit");
        assert_eq!(loaded.cues.len(), 2);
        assert!(loaded.is_complete);

        let legacy_json = r#"{
            "cid": 111,
            "srcLang": "en",
            "targetLang": "zh",
            "lanDoc": "中文 (AI 翻译)",
            "cues": [{"from": 0.0, "to": 1.0, "content": "旧缓存"}]
        }"#;
        let parsed_legacy: TranslatedSubtitleTrack =
            serde_json::from_str(legacy_json).expect("legacy parse ok");
        assert!(parsed_legacy.is_complete);
        assert_eq!(parsed_legacy.cues[0].content, "旧缓存");

        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[tokio::test]
    async fn test_progressive_http_priority_and_no_think_fallback() {
        #[derive(Clone)]
        struct MockState {
            req_count: Arc<AtomicUsize>,
            recorded: Arc<StdMutex<Vec<(bool, String)>>>,
        }

        async fn mock_completions(
            State(st): State<MockState>,
            Json(body): Json<Value>,
        ) -> (StatusCode, Json<Value>) {
            let idx = st.req_count.fetch_add(1, Ordering::SeqCst);
            let has_flag = body.get("enable_thinking") == Some(&json!(false));
            let user_msg = body["messages"][1]["content"]
                .as_str()
                .unwrap_or_default()
                .to_string();

            if idx == 0 && has_flag {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": { "message": "unknown field: enable_thinking" } })),
                );
            }

            st.recorded.lock().unwrap().push((has_flag, user_msg.clone()));

            // 解析输入每行 `i|||text` 并按原顺序构造译文 JSON 数组
            let mut outputs = Vec::new();
            for line in user_msg.lines().skip(1) {
                if let Some((_, text)) = line.split_once("|||") {
                    outputs.push(format!("ZH:{text}"));
                }
            }
            let content_json = serde_json::to_string(&outputs).unwrap();
            (
                StatusCode::OK,
                Json(json!({
                    "choices": [{
                        "message": {
                            "content": format!("<think>fast</think>{content_json}")
                        }
                    }]
                })),
            )
        }

        let state = MockState {
            req_count: Arc::new(AtomicUsize::new(0)),
            recorded: Arc::new(StdMutex::new(Vec::new())),
        };
        let app = Router::new()
            .route("/v1/chat/completions", post(mock_completions))
            .with_state(state.clone());

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind mock server");
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let tmp_dir = std::env::temp_dir().join("bilipure_prog_http_test");
        let _ = fs::remove_dir_all(&tmp_dir);

        // 75 条字幕 -> 3 批（0: 0..24, 1: 25..49, 2: 50..74），current_time=52s 落在第 1 批 (cue 26)
        let cues: Vec<SubtitleCueDto> = (0..75)
            .map(|i| SubtitleCueDto {
                from: i as f64 * 2.0,
                to: i as f64 * 2.0 + 1.5,
                content: format!("orig-{i:02}"),
            })
            .collect();

        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<SubtitleTranslationProgressEvent>();
        let cb: Arc<dyn Fn(SubtitleTranslationProgressEvent) + Send + Sync> = Arc::new(move |evt| {
            let _ = tx.send(evt);
        });

        let base_url = format!("http://{addr}/v1");
        let first_track = translate_subtitles_progressive_inner(
            tmp_dir.clone(),
            778899,
            "en",
            "zh",
            cues,
            52.0,
            &base_url,
            "test-key",
            "qwen3-test",
            cb,
            true,
        )
        .await
        .expect("initial batch succeeds after fallback");

        // 首批应优先包含第 1 批（orig-25..orig-49），且未全部完成
        assert_eq!(first_track.completed_batches, 1);
        assert_eq!(first_track.total_batches, 3);
        assert!(!first_track.is_complete);
        assert_eq!(first_track.cues.len(), 25);
        assert_eq!(first_track.cues[0].content, "ZH:orig-25");

        // 等待后台补全完成
        let mut completed_evt = None;
        while let Ok(Some(evt)) = tokio::time::timeout(Duration::from_secs(5), rx.recv()).await {
            if evt.is_complete {
                completed_evt = Some(evt);
                break;
            }
        }
        let final_evt = completed_evt.expect("should emit final complete event");
        assert_eq!(final_evt.cues.len(), 75);
        assert_eq!(final_evt.cues[0].content, "ZH:orig-00");
        assert_eq!(final_evt.cues[74].content, "ZH:orig-74");

        // 磁盘缓存也应已写入完整 75 条
        let disk = read_cached_subtitle(&tmp_dir, 778899, "en", "zh").expect("disk cache exists");
        assert!(disk.is_complete);
        assert_eq!(disk.cues.len(), 75);
        assert_eq!(disk.cues[25].content, "ZH:orig-25");

        // 第一个有效请求是降级后的第 1 批，后续请求携带 enable_thinking: false
        let rec = state.recorded.lock().unwrap();
        assert_eq!(rec.len(), 3);
        assert!(!rec[0].0);
        assert!(rec[0].1.contains("orig-25"));
        assert!(rec[1].0);
        assert!(rec[2].0);

        server.abort();
        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn test_validate_ai_base_url_security() {
        assert!(validate_ai_base_url("https://api.deepseek.com/v1", "sk-demo").is_ok());
        assert!(validate_ai_base_url("http://127.0.0.1:11434/v1", "").is_ok());
        assert!(validate_ai_base_url("http://localhost:11434/v1", "").is_ok());

        // 有 Key 禁止明文 HTTP（哪怕是 localhost）
        assert!(validate_ai_base_url("http://127.0.0.1:11434/v1", "sk-demo").is_err());
        assert!(validate_ai_base_url("http://api.deepseek.com/v1", "sk-demo").is_err());
        assert!(validate_ai_base_url("http://api.deepseek.com/v1", "").is_err());
        // 拦截私网/元数据/IPv6/非 HTTP 协议/认证信息
        assert!(validate_ai_base_url("https://169.254.169.254/latest", "sk-demo").is_err());
        assert!(validate_ai_base_url("https://192.168.1.1/v1", "sk-demo").is_err());
        assert!(validate_ai_base_url("https://10.0.0.1/v1", "sk-demo").is_err());
        assert!(validate_ai_base_url("https://[::1]/v1", "sk-demo").is_err());
        assert!(validate_ai_base_url("file:///etc/passwd", "").is_err());
        assert!(validate_ai_base_url("https://user:pass@api.deepseek.com/v1", "sk-demo").is_err());
    }
}
