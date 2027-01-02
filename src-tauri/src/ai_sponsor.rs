use crate::cache::InFlightCoalescer;
use crate::subtitle_translator::strip_think_tags;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

const CACHE_FILE_NAME: &str = "ai_sponsor_cache.json";
const MAX_CACHE_ENTRIES: usize = 1000;
const REQUEST_TIMEOUT_SECS: u64 = 20;
const MIN_SEGMENT_DURATION_SEC: f64 = 8.0;
const MAX_SEGMENT_DURATION_SEC: f64 = 360.0;
const MIN_CONFIDENCE: f64 = 0.55;
const MERGE_GAP_SEC: f64 = 2.0;

pub const DEFAULT_AI_SPONSOR_MODEL: &str = "deepseek-v4.1-flash-1214";

static AI_INFLIGHT: OnceLock<InFlightCoalescer<AiSponsorDetectResponse>> = OnceLock::new();

fn inflight_coalescer() -> &'static InFlightCoalescer<AiSponsorDetectResponse> {
    AI_INFLIGHT.get_or_init(InFlightCoalescer::new)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSponsorChapterInput {
    pub from: f64,
    pub to: f64,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSponsorDetectRequest {
    pub bvid: String,
    pub cid: i64,
    pub title: String,
    pub up_name: String,
    pub duration_sec: f64,
    #[serde(default)]
    pub chapters: Vec<AiSponsorChapterInput>,
    #[serde(default)]
    pub subtitle_lines: Vec<String>,
    #[serde(default)]
    pub danmaku_lines: Vec<String>,
    #[serde(default)]
    pub ai_summary: Option<String>,
    #[serde(default)]
    pub force_refresh: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AiSponsorSegmentDto {
    pub uuid: String,
    pub category: String,
    pub action_type: String,
    pub start_time: f64,
    pub end_time: f64,
    pub source: String,
    pub confidence: f64,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AiSponsorDetectResponse {
    pub segments: Vec<AiSponsorSegmentDto>,
    /// hit | no_sponsor | cached_hit | cached_empty | no_api_key | error
    pub status: String,
    pub model: String,
    pub from_cache: bool,
    pub elapsed_ms: u64,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CachedAiSponsorEntry {
    segments: Vec<AiSponsorSegmentDto>,
    model: String,
    updated_at: u64,
    detail: String,
}

#[derive(Debug, Deserialize)]
struct RawAiResponseEnvelope {
    #[serde(default)]
    segments: Vec<RawAiSegmentItem>,
}

#[derive(Debug, Deserialize)]
struct RawAiSegmentItem {
    start: f64,
    end: f64,
    #[serde(default)]
    category: Option<String>,
    #[serde(default)]
    confidence: Option<f64>,
    #[serde(default)]
    reason: Option<String>,
}

fn cache_file_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join(CACHE_FILE_NAME)
}

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn build_cache_key(bvid: &str, cid: i64) -> String {
    format!("{bvid}:{cid}")
}

fn load_disk_cache(app_data_dir: &Path) -> HashMap<String, CachedAiSponsorEntry> {
    let path = cache_file_path(app_data_dir);
    let Ok(raw) = fs::read_to_string(path) else {
        return HashMap::new();
    };
    serde_json::from_str::<HashMap<String, CachedAiSponsorEntry>>(&raw).unwrap_or_default()
}

fn disk_cache_lock() -> &'static tokio::sync::Mutex<()> {
    static LOCK: std::sync::OnceLock<tokio::sync::Mutex<()>> = std::sync::OnceLock::new();
    LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

fn save_disk_cache(
    app_data_dir: &Path,
    mut cache: HashMap<String, CachedAiSponsorEntry>,
) -> Result<(), String> {
    if cache.len() > MAX_CACHE_ENTRIES {
        let mut pairs: Vec<(String, u64)> = cache
            .iter()
            .map(|(k, v)| (k.clone(), v.updated_at))
            .collect();
        pairs.sort_by_key(|(_, ts)| *ts);
        let remove_count = cache.len().saturating_sub(MAX_CACHE_ENTRIES);
        for (k, _) in pairs.into_iter().take(remove_count) {
            cache.remove(&k);
        }
    }

    fs::create_dir_all(app_data_dir).map_err(|e| format!("创建 AI 识广缓存目录失败: {e}"))?;
    let json = serde_json::to_string_pretty(&cache)
        .map_err(|e| format!("序列化 AI 识广缓存失败: {e}"))?;
    crate::storage::atomic_write_bytes(&cache_file_path(app_data_dir), json.as_bytes())
        .map_err(|e| format!("写入 AI 识广缓存失败: {e}"))
}

/// 清空 AI 识广磁盘缓存（供设置页「清理缓存」一并调用）
pub fn clear_ai_sponsor_cache(app_data_dir: &Path) {
    let path = cache_file_path(app_data_dir);
    if path.exists() {
        let _ = fs::remove_file(path);
    }
}

fn build_chat_completions_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.ends_with("/chat/completions") {
        trimmed.to_string()
    } else {
        format!("{trimmed}/chat/completions")
    }
}

fn fmt_mm_ss(sec: f64) -> String {
    let s = sec.max(0.0).floor() as u64;
    format!("{:02}:{:02}", s / 60, s % 60)
}

/// 构建发给大模型的精简中文提示词
pub fn build_ai_sponsor_prompt(req: &AiSponsorDetectRequest) -> String {
    let mut parts: Vec<String> = Vec::new();
    parts.push(format!("视频标题：{}", req.title.trim()));
    if !req.up_name.trim().is_empty() {
        parts.push(format!("UP主：{}", req.up_name.trim()));
    }
    parts.push(format!(
        "总时长：{:.0}秒（{}）",
        req.duration_sec,
        fmt_mm_ss(req.duration_sec)
    ));

    if !req.chapters.is_empty() {
        let ch_lines: Vec<String> = req
            .chapters
            .iter()
            .take(30)
            .map(|c| format!("- {:.0}s~{:.0}s ({}) {}", c.from, c.to, fmt_mm_ss(c.from), c.content))
            .collect();
        parts.push(format!("官方章节分段：\n{}", ch_lines.join("\n")));
    }

    if let Some(summary) = req.ai_summary.as_deref().filter(|s| !s.trim().is_empty()) {
        let clipped: String = summary.chars().take(600).collect();
        parts.push(format!("视频官方摘要：\n{clipped}"));
    }

    if !req.subtitle_lines.is_empty() {
        let sub_lines: Vec<String> = req.subtitle_lines.iter().take(200).cloned().collect();
        parts.push(format!("字幕切片（秒|内容）：\n{}", sub_lines.join("\n")));
    }

    if !req.danmaku_lines.is_empty() {
        let dm_lines: Vec<String> = req.danmaku_lines.iter().take(150).cloned().collect();
        parts.push(format!("弹幕切片（秒|内容）：\n{}", dm_lines.join("\n")));
    }

    parts.push(
        "请判断视频中是否存在中插商业推广/恰饭广告(sponsor)或明确的自带/无偿推广(selfpromo)。\
         如果全片没有恰饭或推广，必须返回 {\"segments\":[]}，严禁编造。\
         严格输出如下 JSON 格式（不要输出任何额外解释或 markdown）：\
         {\"segments\":[{\"start\":秒数,\"end\":秒数,\"category\":\"sponsor\",\"confidence\":0.0到1.0,\"reason\":\"15字内依据\"}]}"
            .to_string(),
    );

    parts.join("\n\n")
}

/// 构造 OpenAI 兼容请求体（阿里云百炼通过顶层 enable_thinking: false 关闭思考模式）
pub fn build_ai_sponsor_payload(
    model: &str,
    req: &AiSponsorDetectRequest,
    include_enable_thinking: bool,
) -> Value {
    let effective_model = if model.trim().is_empty() {
        DEFAULT_AI_SPONSOR_MODEL
    } else {
        model.trim()
    };

    let system_prompt = "你是专业的 B 站视频商业广告（恰饭）区间识别助手。\
根据提供的章节、字幕、摘要和弹幕，准确判断商业推广或软广的起止秒数。\
只识别明确的恰饭广告(sponsor)或自带推广(selfpromo)，绝不要把正片讨论历史/科技产品/游戏评测误判为广告。\
无法确认或无广告时必须返回 {\"segments\":[]}。只输出合法 JSON。\n/no_think";

    let user_prompt = build_ai_sponsor_prompt(req);

    let mut payload = json!({
        "model": effective_model,
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_prompt }
        ],
        "temperature": 0.1,
        "max_tokens": 512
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

/// 提取模型输出中第一个完整 JSON 对象子串（容忍前后多余文字或 <think> 标签）
pub fn extract_first_json_object(raw: &str) -> Option<String> {
    let cleaned = strip_think_tags(raw);
    let start = cleaned.find('{')?;
    let end = cleaned.rfind('}')?;
    if end < start {
        return None;
    }
    Some(cleaned[start..=end].to_string())
}

/// 解析模型 JSON 并做严格边界过滤与重叠合并
pub fn parse_and_validate_ai_segments(
    raw_content: &str,
    duration_sec: f64,
) -> Result<Vec<AiSponsorSegmentDto>, String> {
    let json_slice = extract_first_json_object(raw_content)
        .ok_or_else(|| "AI 返回内容未包含合法 JSON 对象".to_string())?;

    let envelope: RawAiResponseEnvelope = serde_json::from_str(&json_slice)
        .map_err(|e| format!("解析 AI 识广 JSON 失败: {e}"))?;

    let max_dur = if duration_sec.is_finite() && duration_sec > 0.0 {
        duration_sec
    } else {
        f64::INFINITY
    };

    let mut validated: Vec<AiSponsorSegmentDto> = envelope
        .segments
        .into_iter()
        .filter_map(|item| {
            if !item.start.is_finite() || !item.end.is_finite() {
                return None;
            }
            if item.start < 0.0 || item.start >= max_dur {
                return None;
            }
            let clamped_end = item.end.min(max_dur);
            let span = clamped_end - item.start;
            if clamped_end <= item.start
                || span < MIN_SEGMENT_DURATION_SEC
                || span > MAX_SEGMENT_DURATION_SEC
            {
                return None;
            }
            let conf = item.confidence.unwrap_or(0.0).clamp(0.0, 1.0);
            if conf < MIN_CONFIDENCE {
                return None;
            }
            let cat_raw = item
                .category
                .as_deref()
                .unwrap_or("sponsor")
                .trim()
                .to_ascii_lowercase();
            let category = if cat_raw == "selfpromo" {
                "selfpromo".to_string()
            } else {
                "sponsor".to_string()
            };
            let reason = item
                .reason
                .unwrap_or_else(|| "AI 综合语义识别".to_string())
                .trim()
                .chars()
                .take(40)
                .collect::<String>();

            Some(AiSponsorSegmentDto {
                uuid: format!("ai-{}-{}", item.start.round() as i64, clamped_end.round() as i64),
                category,
                action_type: "skip".to_string(),
                start_time: item.start,
                end_time: clamped_end,
                source: "ai".to_string(),
                confidence: (conf * 100.0).round() / 100.0,
                reason,
            })
        })
        .collect();

    if validated.len() <= 1 {
        return Ok(validated);
    }

    validated.sort_by(|a, b| a.start_time.total_cmp(&b.start_time));
    let mut merged: Vec<AiSponsorSegmentDto> = Vec::with_capacity(validated.len());
    for seg in validated {
        if let Some(prev) = merged.last_mut() {
            if prev.category == seg.category && seg.start_time <= prev.end_time + MERGE_GAP_SEC {
                prev.end_time = prev.end_time.max(seg.end_time);
                prev.confidence = prev.confidence.max(seg.confidence);
                prev.uuid = format!(
                    "ai-{}-{}",
                    prev.start_time.round() as i64,
                    prev.end_time.round() as i64
                );
                continue;
            }
        }
        merged.push(seg);
    }

    Ok(merged)
}

async fn post_with_no_think_fallback(
    client: &Client,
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
        .map_err(|e| format!("AI 识广请求失败: {e}"))?;

    let status = resp.status();
    let body_text = resp.text().await.unwrap_or_default();

    if should_retry_without_enable_thinking(status, &body_text) {
        let retry_resp = client
            .post(endpoint)
            .bearer_auth(api_key)
            .json(payload_without_flag)
            .send()
            .await
            .map_err(|e| format!("AI 识广兼容重试失败: {e}"))?;
        let retry_status = retry_resp.status();
        let retry_body = retry_resp.text().await.unwrap_or_default();
        return Ok((retry_status, retry_body));
    }

    Ok((status, body_text))
}

/// 带本地持久化缓存与并发去重的 AI 智能识广入口
pub async fn detect_ai_sponsor_segments(
    app_data_dir: &Path,
    base_url: &str,
    api_key: &str,
    model: &str,
    req: AiSponsorDetectRequest,
) -> AiSponsorDetectResponse {
    let started = Instant::now();
    let effective_model = if model.trim().is_empty() {
        DEFAULT_AI_SPONSOR_MODEL.to_string()
    } else {
        model.trim().to_string()
    };

    if api_key.trim().is_empty() {
        return AiSponsorDetectResponse {
            segments: Vec::new(),
            status: "no_api_key".to_string(),
            model: effective_model,
            from_cache: false,
            elapsed_ms: started.elapsed().as_millis() as u64,
            detail: "未配置 API Key（复用设置页「AI 接口配置」的接口地址与 Key）".to_string(),
        };
    }

    let validated_base = match crate::subtitle_translator::validate_ai_base_url(base_url, api_key) {
        Ok(u) => u,
        Err(err) => {
            return AiSponsorDetectResponse {
                segments: Vec::new(),
                status: "error".to_string(),
                model: effective_model,
                from_cache: false,
                elapsed_ms: started.elapsed().as_millis() as u64,
                detail: err,
            };
        }
    };

    let cache_key = build_cache_key(&req.bvid, req.cid);
    if !req.force_refresh {
        let disk_cache = load_disk_cache(app_data_dir);
        if let Some(entry) = disk_cache.get(&cache_key) {
            let status = if entry.segments.is_empty() {
                "cached_empty"
            } else {
                "cached_hit"
            };
            return AiSponsorDetectResponse {
                segments: entry.segments.clone(),
                status: status.to_string(),
                model: entry.model.clone(),
                from_cache: true,
                elapsed_ms: 0,
                detail: format!("{}（本地缓存命中）", entry.detail),
            };
        }
    }

    let app_dir_owned = app_data_dir.to_path_buf();
    let base_url_owned = validated_base;
    let api_key_owned = api_key.to_string();
    let model_owned = effective_model.clone();

    let fallback_model = effective_model.clone();
    let cache_key_for_run = cache_key.clone();
    let res = inflight_coalescer()
        .run(&cache_key_for_run, || async move {
            let endpoint = build_chat_completions_url(&base_url_owned);
            let client = match crate::subtitle_translator::build_ai_http_client(
                &endpoint,
                REQUEST_TIMEOUT_SECS,
            ) {
                Ok(c) => c,
                Err(e) => {
                    return Ok(AiSponsorDetectResponse {
                        segments: Vec::new(),
                        status: "error".to_string(),
                        model: model_owned,
                        from_cache: false,
                        elapsed_ms: started.elapsed().as_millis() as u64,
                        detail: format!("创建 HTTP 客户端失败: {e}"),
                    });
                }
            };

            let payload_with_flag = build_ai_sponsor_payload(&model_owned, &req, true);
            let payload_without_flag = build_ai_sponsor_payload(&model_owned, &req, false);

            let (status, body_text) = match post_with_no_think_fallback(
                &client,
                &endpoint,
                &api_key_owned,
                &payload_with_flag,
                &payload_without_flag,
            )
            .await
            {
                Ok(res) => res,
                Err(err) => {
                    return Ok(AiSponsorDetectResponse {
                        segments: Vec::new(),
                        status: "error".to_string(),
                        model: model_owned,
                        from_cache: false,
                        elapsed_ms: started.elapsed().as_millis() as u64,
                        detail: err,
                    });
                }
            };

            if !status.is_success() {
                let snippet: String = body_text.chars().take(160).collect();
                return Ok(AiSponsorDetectResponse {
                    segments: Vec::new(),
                    status: "error".to_string(),
                    model: model_owned,
                    from_cache: false,
                    elapsed_ms: started.elapsed().as_millis() as u64,
                    detail: format!("AI 接口返回 HTTP {}: {snippet}", status.as_u16()),
                });
            }

            let parsed_root: Value = match serde_json::from_str(&body_text) {
                Ok(v) => v,
                Err(e) => {
                    return Ok(AiSponsorDetectResponse {
                        segments: Vec::new(),
                        status: "error".to_string(),
                        model: model_owned,
                        from_cache: false,
                        elapsed_ms: started.elapsed().as_millis() as u64,
                        detail: format!("解析网关响应体失败: {e}"),
                    });
                }
            };

            let content = parsed_root
                .pointer("/choices/0/message/content")
                .and_then(|v| v.as_str())
                .unwrap_or("");

            let segments = match parse_and_validate_ai_segments(content, req.duration_sec) {
                Ok(s) => s,
                Err(err) => {
                    return Ok(AiSponsorDetectResponse {
                        segments: Vec::new(),
                        status: "error".to_string(),
                        model: model_owned,
                        from_cache: false,
                        elapsed_ms: started.elapsed().as_millis() as u64,
                        detail: err,
                    });
                }
            };

            let elapsed_ms = started.elapsed().as_millis() as u64;
            let detail = if segments.is_empty() {
                format!("AI 未发现明确恰饭推广 ({elapsed_ms}ms)")
            } else {
                format!("AI 识别出 {} 段恰饭/推广 ({elapsed_ms}ms)", segments.len())
            };

            let entry = CachedAiSponsorEntry {
                segments: segments.clone(),
                model: model_owned.clone(),
                updated_at: now_unix_secs(),
                detail: detail.clone(),
            };
            {
                // 串行化 load -> merge -> atomic_write 并置于 spawn_blocking，防止并发 Lost Update 与阻塞 tokio worker
                let _lock = disk_cache_lock().lock().await;
                let dir_clone = app_dir_owned.clone();
                let key_clone = cache_key.clone();
                if let Ok(Err(err)) = tokio::task::spawn_blocking(move || {
                    let mut disk_cache = load_disk_cache(&dir_clone);
                    disk_cache.insert(key_clone, entry);
                    save_disk_cache(&dir_clone, disk_cache)
                })
                .await
                {
                    eprintln!("[ai_sponsor] 保存磁盘缓存失败: {err}");
                }
            }

            Ok(AiSponsorDetectResponse {
                status: if segments.is_empty() {
                    "no_sponsor".to_string()
                } else {
                    "hit".to_string()
                },
                segments,
                model: model_owned,
                from_cache: false,
                elapsed_ms,
                detail,
            })
        })
        .await;

    res.unwrap_or_else(|err| AiSponsorDetectResponse {
        segments: Vec::new(),
        status: "error".to_string(),
        model: fallback_model,
        from_cache: false,
        elapsed_ms: started.elapsed().as_millis() as u64,
        detail: err,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_req() -> AiSponsorDetectRequest {
        AiSponsorDetectRequest {
            bvid: "BV1XxkfBZEnJ".to_string(),
            cid: 33886175675,
            title: "【伯爵】纳粹的终极目标是什么？".to_string(),
            up_name: "河畔的伯爵".to_string(),
            duration_sec: 1569.0,
            chapters: vec![AiSponsorChapterInput {
                from: 769.0,
                to: 1277.0,
                content: "德意志东方神话".to_string(),
            }],
            subtitle_lines: Vec::new(),
            danmaku_lines: vec!["671|警觉".to_string(), "692|恭喜UP主接到大厂广子".to_string()],
            ai_summary: None,
            force_refresh: false,
        }
    }

    #[test]
    fn test_build_payload_disables_thinking() {
        let with_flag = build_ai_sponsor_payload("deepseek-v4.1-flash-1214", &sample_req(), true);
        assert_eq!(with_flag["model"], "deepseek-v4.1-flash-1214");
        assert_eq!(with_flag["enable_thinking"], json!(false));
        assert_eq!(with_flag["temperature"], json!(0.1));
        assert_eq!(with_flag["max_tokens"], json!(512));
        assert!(with_flag["messages"][0]["content"]
            .as_str()
            .unwrap_or("")
            .contains("/no_think"));

        let without_flag = build_ai_sponsor_payload("", &sample_req(), false);
        assert_eq!(without_flag["model"], DEFAULT_AI_SPONSOR_MODEL);
        assert!(without_flag.get("enable_thinking").is_none());
    }

    #[test]
    fn test_parse_with_think_tags_and_code_fence() {
        let raw = "<think>我先看下章节和弹幕...</think>\n```json\n{\"segments\":[{\"start\":671,\"end\":769,\"category\":\"sponsor\",\"confidence\":0.92,\"reason\":\"夸克广子至章节切分\"}]}\n```";
        let segs = parse_and_validate_ai_segments(raw, 1569.0).expect("应能解析含 think 标签输出");
        assert_eq!(segs.len(), 1);
        assert_eq!(segs[0].uuid, "ai-671-769");
        assert_eq!(segs[0].source, "ai");
        assert_eq!(segs[0].category, "sponsor");
        assert!((segs[0].start_time - 671.0).abs() < 1e-6);
        assert!((segs[0].end_time - 769.0).abs() < 1e-6);
        assert!((segs[0].confidence - 0.92).abs() < 1e-6);
    }

    #[test]
    fn test_parse_filters_invalid_and_merges_adjacent() {
        let raw = r#"{"segments":[
            {"start":-5,"end":30,"confidence":0.9},
            {"start":100,"end":104,"confidence":0.9,"reason":"太短"},
            {"start":100,"end":600,"confidence":0.9,"reason":"太长"},
            {"start":200,"end":260,"confidence":0.4,"reason":"低置信"},
            {"start":670,"end":720,"category":"sponsor","confidence":0.85,"reason":"第一段"},
            {"start":721.5,"end":769,"category":"sponsor","confidence":0.9,"reason":"连续段"},
            {"start":1500,"end":1600,"category":"selfpromo","confidence":0.8,"reason":"钳制结尾"}
        ]}"#;
        let segs = parse_and_validate_ai_segments(raw, 1569.0).expect("应解析并过滤");
        assert_eq!(segs.len(), 2);
        assert_eq!(segs[0].uuid, "ai-670-769");
        assert!((segs[0].confidence - 0.9).abs() < 1e-6);
        assert_eq!(segs[1].category, "selfpromo");
        assert!((segs[1].end_time - 1569.0).abs() < 1e-6);
    }

    #[test]
    fn test_disk_cache_round_trip_and_clear() {
        let tmp = std::env::temp_dir().join(format!(
            "bilipure_ai_sponsor_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&tmp);
        let mut map = HashMap::new();
        map.insert(
            "BV1XxkfBZEnJ:33886175675".to_string(),
            CachedAiSponsorEntry {
                segments: vec![AiSponsorSegmentDto {
                    uuid: "ai-671-769".to_string(),
                    category: "sponsor".to_string(),
                    action_type: "skip".to_string(),
                    start_time: 671.0,
                    end_time: 769.0,
                    source: "ai".to_string(),
                    confidence: 0.9,
                    reason: "测试缓存".to_string(),
                }],
                model: DEFAULT_AI_SPONSOR_MODEL.to_string(),
                updated_at: now_unix_secs(),
                detail: "AI 识别出 1 段".to_string(),
            },
        );
        save_disk_cache(&tmp, map).expect("写入缓存应成功");
        let loaded = load_disk_cache(&tmp);
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded["BV1XxkfBZEnJ:33886175675"].segments[0].uuid, "ai-671-769");

        clear_ai_sponsor_cache(&tmp);
        assert!(load_disk_cache(&tmp).is_empty());
        let _ = fs::remove_dir_all(&tmp);
    }
}
