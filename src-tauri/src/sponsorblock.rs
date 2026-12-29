use crate::proxy::DEFAULT_USER_AGENT;
use reqwest::header::{ORIGIN, USER_AGENT};
use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

pub const DEFAULT_SPONSOR_SERVER: &str = "https://bsbsb.top";
pub const DEFAULT_SPONSOR_ORIGIN: &str = "chrome-extension://eaoelafamejbnggahofapllmfhlhajdd";
pub const DEFAULT_SPONSOR_EXT_VERSION: &str = "0.9.5";
pub const RETIRED_BSB_DETAIL: &str = "原 BSB 官方服务端 bsbsb.top 已于 2026-12-04 停服；已跳过网络等待并交由本地弹幕/氛围/AI 引擎接管（可在设置中填入自建或镜像地址）";
const SPONSOR_REQUEST_TIMEOUT_MS: u64 = 2500;

/// 判断目标地址是否指向已停服的原官方默认域名 bsbsb.top
pub fn is_retired_default_bsb_server(server_url: &str) -> bool {
    let normalized = normalize_sponsor_server_url(server_url);
    let without_scheme = normalized
        .strip_prefix("https://")
        .or_else(|| normalized.strip_prefix("http://"))
        .unwrap_or(&normalized);
    let host = without_scheme
        .split(['/', '?', '#'])
        .next()
        .unwrap_or("")
        .split(':')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    host == "bsbsb.top" || host == "www.bsbsb.top"
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SponsorSegment {
    pub uuid: String,
    pub category: String,
    pub action_type: String,
    pub start_time: f64,
    pub end_time: f64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SponsorDiagKind {
    Hit,
    NoSegments,
    ServerUnavailable,
    NetworkError,
    InvalidInput,
}

#[derive(Debug, Clone)]
pub struct SponsorFetchResult {
    pub segments: Vec<SponsorSegment>,
    pub diag_kind: SponsorDiagKind,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SponsorFetchResponse {
    pub segments: Vec<SponsorSegment>,
    /// 状态标识：hit | not_found | server_unavailable | network_error | invalid_input
    pub status: String,
    pub http_status: Option<u16>,
    pub elapsed_ms: u64,
    pub endpoint: String,
    pub detail: String,
}

#[derive(Debug, Deserialize)]
struct RawSponsorResp {
    #[serde(rename = "UUID")]
    uuid: String,
    category: String,
    #[serde(rename = "actionType", default)]
    action_type: String,
    segment: Vec<f64>,
}

pub fn normalize_sponsor_server_url(raw: &str) -> String {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        trimmed.to_string()
    } else {
        DEFAULT_SPONSOR_SERVER.to_string()
    }
}

pub fn build_skip_segments_url(
    server_url: &str,
    bvid: &str,
    cid: Option<i64>,
    categories: &[String],
) -> String {
    let base = normalize_sponsor_server_url(server_url);
    let effective_cats = if categories.is_empty() {
        vec!["sponsor".to_string()]
    } else {
        categories.to_vec()
    };

    let cats_json =
        serde_json::to_string(&effective_cats).unwrap_or_else(|_| "[\"sponsor\"]".to_string());
    let encoded_cats =
        percent_encoding::utf8_percent_encode(&cats_json, percent_encoding::NON_ALPHANUMERIC);
    let encoded_bvid =
        percent_encoding::utf8_percent_encode(bvid, percent_encoding::NON_ALPHANUMERIC);

    match cid.filter(|&c| c > 0) {
        Some(c) => format!(
            "{base}/api/skipSegments?videoID={encoded_bvid}&cid={c}&categories={encoded_cats}"
        ),
        None => format!("{base}/api/skipSegments?videoID={encoded_bvid}&categories={encoded_cats}"),
    }
}

pub fn classify_http_404(body: &str) -> SponsorDiagKind {
    let lower = body.to_ascii_lowercase();
    if lower.contains("<html") || lower.contains("nginx") || lower.contains("cloudflare") {
        SponsorDiagKind::ServerUnavailable
    } else {
        SponsorDiagKind::NoSegments
    }
}

/// 合并同类别且同动作类型（或同为 skip）的重叠或相邻（间隔 <= 1.5s）片段
pub fn merge_overlapping_sponsor_segments(mut segments: Vec<SponsorSegment>) -> Vec<SponsorSegment> {
    if segments.len() <= 1 {
        return segments;
    }
    segments.sort_by(|a, b| {
        a.category
            .cmp(&b.category)
            .then_with(|| a.action_type.cmp(&b.action_type))
            .then_with(|| a.start_time.total_cmp(&b.start_time))
    });

    let mut merged: Vec<SponsorSegment> = Vec::with_capacity(segments.len());
    for seg in segments {
        if let Some(prev) = merged.last_mut() {
            let same_group = prev.category == seg.category && prev.action_type == seg.action_type;
            if same_group && seg.start_time <= prev.end_time + 1.5 {
                prev.end_time = prev.end_time.max(seg.end_time);
                continue;
            }
        }
        merged.push(seg);
    }

    merged.sort_by(|a, b| a.start_time.total_cmp(&b.start_time));
    merged
}

pub fn parse_sponsor_segments_json(raw: &str) -> Vec<SponsorSegment> {
    let Ok(raw_list) = serde_json::from_str::<Vec<RawSponsorResp>>(raw) else {
        return Vec::new();
    };
    let list: Vec<SponsorSegment> = raw_list
        .into_iter()
        .filter_map(|item| {
            if item.segment.len() >= 2
                && item.segment[0].is_finite()
                && item.segment[1].is_finite()
                && item.segment[0] >= 0.0
                && item.segment[1] > item.segment[0]
            {
                let action = item.action_type.trim().to_ascii_lowercase();
                Some(SponsorSegment {
                    uuid: item.uuid,
                    category: item.category,
                    action_type: if action.is_empty() {
                        "skip".to_string()
                    } else {
                        action
                    },
                    start_time: item.segment[0],
                    end_time: item.segment[1],
                })
            } else {
                None
            }
        })
        .collect();
    merge_overlapping_sponsor_segments(list)
}

async fn query_once(
    client: &reqwest::Client,
    url: &str,
) -> Result<(reqwest::StatusCode, String), String> {
    let resp = client
        .get(url)
        .header(USER_AGENT, DEFAULT_USER_AGENT)
        .header(ORIGIN, DEFAULT_SPONSOR_ORIGIN)
        .header("x-ext-version", DEFAULT_SPONSOR_EXT_VERSION)
        .timeout(Duration::from_millis(SPONSOR_REQUEST_TIMEOUT_MS))
        .send()
        .await
        .map_err(|e| e.to_string())?;

    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    Ok((status, text))
}

fn build_skip_attempt_urls(
    server_url: &str,
    bvid: &str,
    cid: Option<i64>,
    categories: &[String],
    allow_no_cid_fallback: bool,
) -> Vec<String> {
    let primary_url = build_skip_segments_url(server_url, bvid, cid, categories);
    let mut attempts = vec![primary_url];
    if allow_no_cid_fallback && cid.is_some_and(|c| c > 0) {
        // 仅单 P 或 P1 允许无 cid 回退，避免多 P 视频非 P1 分集串用 P1 片段
        attempts.push(build_skip_segments_url(server_url, bvid, None, categories));
    }
    attempts
}

fn diag_kind_to_status(kind: &SponsorDiagKind) -> &'static str {
    match kind {
        SponsorDiagKind::Hit => "hit",
        SponsorDiagKind::NoSegments => "not_found",
        SponsorDiagKind::ServerUnavailable => "server_unavailable",
        SponsorDiagKind::NetworkError => "network_error",
        SponsorDiagKind::InvalidInput => "invalid_input",
    }
}

/// 从 BilibiliSponsorBlock（支持默认 bsbsb.top 或用户自定义服务端）查询视频内跳过片段并附带诊断信息
pub async fn fetch_sponsor_segments_detailed(
    client: &reqwest::Client,
    server_url: &str,
    bvid: &str,
    cid: Option<i64>,
    categories: &[String],
    allow_no_cid_fallback: bool,
) -> SponsorFetchResponse {
    let started = Instant::now();
    if !bvid.starts_with("BV") {
        let detail = format!("非 BV 视频标识，跳过查询: {bvid}");
        return SponsorFetchResponse {
            segments: Vec::new(),
            status: "invalid_input".to_string(),
            http_status: None,
            elapsed_ms: started.elapsed().as_millis() as u64,
            endpoint: normalize_sponsor_server_url(server_url),
            detail,
        };
    }

    if is_retired_default_bsb_server(server_url) {
        return SponsorFetchResponse {
            segments: Vec::new(),
            status: "server_unavailable".to_string(),
            http_status: Some(410),
            elapsed_ms: 0,
            endpoint: normalize_sponsor_server_url(server_url),
            detail: RETIRED_BSB_DETAIL.to_string(),
        };
    }

    let attempts = build_skip_attempt_urls(server_url, bvid, cid, categories, allow_no_cid_fallback);
    let mut last_diag = SponsorDiagKind::NoSegments;
    let mut last_detail = String::new();
    let mut last_http_status: Option<u16> = None;
    let mut last_endpoint = attempts.first().cloned().unwrap_or_default();

    for (idx, url) in attempts.iter().enumerate() {
        last_endpoint = url.clone();
        match query_once(client, url).await {
            Ok((status, body)) if status.is_success() => {
                last_http_status = Some(status.as_u16());
                let segs = parse_sponsor_segments_json(&body);
                if !segs.is_empty() {
                    let detail = format!("命中 {} 个片段 ({bvid})", segs.len());
                    eprintln!("[SponsorBlock] {detail}");
                    return SponsorFetchResponse {
                        segments: segs,
                        status: "hit".to_string(),
                        http_status: last_http_status,
                        elapsed_ms: started.elapsed().as_millis() as u64,
                        endpoint: last_endpoint,
                        detail,
                    };
                }
                last_diag = SponsorDiagKind::NoSegments;
                last_detail = format!("接口返回空列表 ({bvid}, attempt={})", idx + 1);
            }
            Ok((status, body)) if status.as_u16() == 404 => {
                last_http_status = Some(404);
                let kind = classify_http_404(&body);
                last_diag = kind.clone();
                last_detail = match kind {
                    SponsorDiagKind::ServerUnavailable => {
                        format!("服务端路由不可用或已停服 HTTP 404 ({url})")
                    }
                    _ => format!("社区暂无该视频标注 HTTP 404 ({bvid}, attempt={})", idx + 1),
                };
            }
            Ok((status, body)) => {
                last_http_status = Some(status.as_u16());
                last_diag = SponsorDiagKind::ServerUnavailable;
                let snippet: String = body.chars().take(120).collect();
                last_detail = format!("接口异常 HTTP {} ({bvid}): {snippet}", status.as_u16());
            }
            Err(err) => {
                last_http_status = None;
                last_diag = SponsorDiagKind::NetworkError;
                last_detail = format!("网络请求失败 ({bvid}): {err}");
            }
        }
    }

    eprintln!("[SponsorBlock] {last_detail}");
    SponsorFetchResponse {
        segments: Vec::new(),
        status: diag_kind_to_status(&last_diag).to_string(),
        http_status: last_http_status,
        elapsed_ms: started.elapsed().as_millis() as u64,
        endpoint: last_endpoint,
        detail: last_detail,
    }
}

/// 从 BilibiliSponsorBlock（支持默认 bsbsb.top 或用户自定义服务端）查询视频内跳过片段（向后兼容封装）
pub async fn fetch_sponsor_segments_with_diag(
    client: &reqwest::Client,
    server_url: &str,
    bvid: &str,
    cid: Option<i64>,
    categories: &[String],
) -> SponsorFetchResult {
    let resp = fetch_sponsor_segments_detailed(client, server_url, bvid, cid, categories, true).await;
    let diag_kind = match resp.status.as_str() {
        "hit" => SponsorDiagKind::Hit,
        "server_unavailable" => SponsorDiagKind::ServerUnavailable,
        "network_error" => SponsorDiagKind::NetworkError,
        "invalid_input" => SponsorDiagKind::InvalidInput,
        _ => SponsorDiagKind::NoSegments,
    };
    SponsorFetchResult {
        segments: resp.segments,
        diag_kind,
        detail: resp.detail,
    }
}

pub async fn fetch_sponsor_segments(
    client: &reqwest::Client,
    server_url: &str,
    bvid: &str,
    cid: Option<i64>,
    categories: &[String],
) -> Vec<SponsorSegment> {
    fetch_sponsor_segments_with_diag(client, server_url, bvid, cid, categories)
        .await
        .segments
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_sponsor_segments_json() {
        let json = r#"[
            {"UUID":"abc-2","category":"selfpromo","segment":[120.0,135.5]},
            {"UUID":"abc-1","category":"sponsor","actionType":"skip","segment":[15.2,42.8]},
            {"UUID":"abc-3","category":"music_offtopic","actionType":"MUTE","segment":[60.0,85.0]},
            {"UUID":"bad","category":"intro","segment":[50.0,10.0]},
            {"UUID":"bad-neg","category":"intro","segment":[-5.0,10.0]}
        ]"#;
        let segs = parse_sponsor_segments_json(json);
        assert_eq!(segs.len(), 3);
        // 按 start_time 升序排序
        assert_eq!(segs[0].uuid, "abc-1");
        assert_eq!(segs[0].category, "sponsor");
        assert!((segs[0].start_time - 15.2).abs() < 1e-6);
        assert_eq!(segs[1].uuid, "abc-3");
        assert_eq!(segs[1].action_type, "mute");
        assert_eq!(segs[2].uuid, "abc-2");
        assert_eq!(segs[2].action_type, "skip");
    }

    #[test]
    fn test_build_skip_segments_url_with_and_without_cid() {
        let cats = vec!["sponsor".to_string(), "selfpromo".to_string()];
        let with_cid = build_skip_segments_url("https://bsbsb.top/", "BV1JMkRzyEjW", Some(44259344536), &cats);
        assert!(with_cid.starts_with("https://bsbsb.top/api/skipSegments?videoID=BV1JMkRzyEjW&cid=44259344536&categories="));
        let without_cid = build_skip_segments_url("invalid-url", "BV1JMkRzyEjW", None, &cats);
        assert!(without_cid.starts_with("https://bsbsb.top/api/skipSegments?videoID=BV1JMkRzyEjW&categories="));
        assert!(!without_cid.contains("&cid="));
    }

    #[test]
    fn test_classify_http_404_nginx_vs_not_found() {
        assert_eq!(
            classify_http_404("<html><head><title>404 Not Found</title></head><body><center>nginx</center></body></html>"),
            SponsorDiagKind::ServerUnavailable
        );
        assert_eq!(classify_http_404("Not Found"), SponsorDiagKind::NoSegments);
    }

    #[test]
    fn test_default_categories_only_sponsor() {
        let url = build_skip_segments_url("https://bsbsb.top", "BV1JMkRzyEjW", Some(12345), &[]);
        assert!(url.contains("categories=%5B%22sponsor%22%5D"));
        assert!(!url.contains("selfpromo"));
        assert!(!url.contains("intro"));
    }

    #[test]
    fn test_attempt_urls_respect_no_cid_fallback_flag() {
        let cats = vec!["sponsor".to_string()];
        let no_fallback = build_skip_attempt_urls("https://bsbsb.top", "BV1JMkRzyEjW", Some(999), &cats, false);
        assert_eq!(no_fallback.len(), 1);
        assert!(no_fallback[0].contains("&cid=999&"));

        let with_fallback = build_skip_attempt_urls("https://bsbsb.top", "BV1JMkRzyEjW", Some(999), &cats, true);
        assert_eq!(with_fallback.len(), 2);
        assert!(with_fallback[0].contains("&cid=999&"));
        assert!(!with_fallback[1].contains("&cid="));
    }

    #[test]
    fn test_parse_sponsor_segments_empty_or_invalid_json() {
        assert!(parse_sponsor_segments_json("").is_empty());
        assert!(parse_sponsor_segments_json("not-json").is_empty());
        assert!(parse_sponsor_segments_json("[]").is_empty());
    }

    #[test]
    fn test_merge_overlapping_sponsor_segments() {
        let json = r#"[
            {"UUID":"s1","category":"sponsor","actionType":"skip","segment":[60.0,120.0]},
            {"UUID":"s2","category":"sponsor","actionType":"skip","segment":[115.0,145.0]},
            {"UUID":"s3","category":"sponsor","actionType":"skip","segment":[146.2,155.0]},
            {"UUID":"s4","category":"sponsor","actionType":"mute","segment":[118.0,130.0]},
            {"UUID":"s5","category":"intro","actionType":"skip","segment":[0.0,20.0]}
        ]"#;
        let segs = parse_sponsor_segments_json(json);
        assert_eq!(segs.len(), 3);
        assert_eq!(segs[0].category, "intro");
        assert_eq!(segs[1].category, "sponsor");
        assert_eq!(segs[1].action_type, "skip");
        assert!((segs[1].start_time - 60.0).abs() < 1e-6);
        assert!((segs[1].end_time - 155.0).abs() < 1e-6);
        assert_eq!(segs[2].action_type, "mute");
    }

    #[tokio::test]
    async fn test_retired_bsb_short_circuit() {
        assert!(is_retired_default_bsb_server(""));
        assert!(is_retired_default_bsb_server("https://bsbsb.top"));
        assert!(is_retired_default_bsb_server("https://bsbsb.top/api"));
        assert!(is_retired_default_bsb_server("http://www.bsbsb.top:443"));
        assert!(!is_retired_default_bsb_server("https://my-sb-mirror.example.com"));

        let client = reqwest::Client::new();
        let resp = fetch_sponsor_segments_detailed(
            &client,
            "https://bsbsb.top",
            "BV1XxkfBZEnJ",
            Some(33886175675),
            &["sponsor".to_string()],
            true,
        )
        .await;
        assert_eq!(resp.status, "server_unavailable");
        assert_eq!(resp.http_status, Some(410));
        assert!(resp.segments.is_empty());
        assert_eq!(resp.elapsed_ms, 0);
        assert!(resp.detail.contains("2026-12-04"));
    }
}
