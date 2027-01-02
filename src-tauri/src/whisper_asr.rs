//! Whisper 兼容语音转写引擎（无软字幕视频专属）
//! 特点：
//! - 零新 Rust 依赖：纯手写 RFC 7578 multipart/form-data 请求体；
//! - 安全复用 validate_ai_base_url 与 build_ai_http_client（本地回环免代理 + 禁止重定向）；
//! - 未配置 Key（且非无 Key 本地回环）时零出站、零下载硬拦截；
//! - FFmpeg 智能压缩为 16kHz 单声道 32kbps MP3，超 23 MB 自动 20 分钟分段并累加时间戳偏移；
//! - 所有临时文件通过 Drop 必然清理，缓存原子落盘至 whisper_cache/{safe_bvid}_{cid}.json。

use crate::ai_bridge::SubtitleCueDto;
use crate::ai_companion::is_keyless_local_loopback_url;
use crate::bili_client::BiliClient;
use crate::diagnostics::redact_sensitive_text;
use crate::downloader::detect_ffmpeg_status;
use crate::proxy::DEFAULT_USER_AGENT;
use crate::storage::{normalize_whisper_language, normalize_whisper_model, AppSettings};
use crate::subtitle_translator::{build_ai_http_client, validate_ai_base_url};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex as StdMutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::io::AsyncWriteExt;

pub const CACHE_DIR_NAME: &str = "whisper_cache";
pub const TMP_DIR_NAME: &str = "whisper_tmp";
pub const MAX_UPLOAD_BYTES: u64 = 24 * 1024 * 1024;
pub const FFMPEG_SEGMENT_THRESHOLD_BYTES: u64 = 23 * 1024 * 1024;
pub const FFMPEG_SEGMENT_SECONDS: u64 = 1200;
pub const MAX_VIDEO_DURATION_SECS: f64 = 180.0 * 60.0;
pub const MAX_DOWNLOAD_BYTES: u64 = 320 * 1024 * 1024;
const REQUEST_TIMEOUT_SECS: u64 = 180;
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

static IN_FLIGHT_JOBS: OnceLock<StdMutex<HashSet<String>>> = OnceLock::new();

fn in_flight_set() -> &'static StdMutex<HashSet<String>> {
    IN_FLIGHT_JOBS.get_or_init(|| StdMutex::new(HashSet::new()))
}

struct InFlightGuard {
    key: String,
}

impl InFlightGuard {
    fn try_acquire(key: String) -> Option<Self> {
        let mut guard = in_flight_set().lock().unwrap_or_else(|e| e.into_inner());
        if guard.contains(&key) {
            return None;
        }
        guard.insert(key.clone());
        Some(Self { key })
    }
}

impl Drop for InFlightGuard {
    fn drop(&mut self) {
        let mut guard = in_flight_set().lock().unwrap_or_else(|e| e.into_inner());
        guard.remove(&self.key);
    }
}

struct TempWorkDir {
    path: PathBuf,
}

impl TempWorkDir {
    fn create(app_data_dir: &Path, safe_bvid: &str, cid: i64) -> Result<Self, String> {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = app_data_dir
            .join(TMP_DIR_NAME)
            .join(format!("{safe_bvid}_{cid}_{stamp}"));
        fs::create_dir_all(&dir).map_err(|e| format!("创建语音转写临时目录失败: {e}"))?;
        Ok(Self { path: dir })
    }
}

impl Drop for TempWorkDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhisperTranscriptResult {
    pub bvid: String,
    pub cid: i64,
    pub model: String,
    pub language: String,
    pub cues: Vec<SubtitleCueDto>,
    pub updated_at: u64,
    #[serde(default)]
    pub from_cache: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhisperTranscribeProgressEvent {
    pub bvid: String,
    pub cid: i64,
    pub stage: String, // "downloading" | "compressing" | "transcribing" | "done" | "error"
    pub progress: f64, // 0.0 ..= 100.0
    pub message: String,
    pub chunk_index: Option<usize>,
    pub total_chunks: Option<usize>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EffectiveWhisperConfig {
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub language: String,
}

#[derive(Debug, Clone)]
struct AudioChunk {
    path: PathBuf,
    offset_secs: f64,
    duration_secs: Option<f64>,
    filename: &'static str,
    content_type: &'static str,
}

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn sanitize_bvid(bvid: &str) -> String {
    let cleaned: String = bvid
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(64)
        .collect();
    if cleaned.is_empty() {
        "unknown".to_string()
    } else {
        cleaned
    }
}

pub fn whisper_cache_dir(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join(CACHE_DIR_NAME)
}

pub fn whisper_cache_path(app_data_dir: &Path, bvid: &str, cid: i64) -> PathBuf {
    let safe = sanitize_bvid(bvid);
    whisper_cache_dir(app_data_dir).join(format!("{safe}_{cid}.json"))
}

pub fn read_cached_transcript(
    app_data_dir: &Path,
    bvid: &str,
    cid: i64,
) -> Option<WhisperTranscriptResult> {
    let path = whisper_cache_path(app_data_dir, bvid, cid);
    let raw = fs::read_to_string(path).ok()?;
    let mut parsed = serde_json::from_str::<WhisperTranscriptResult>(&raw).ok()?;
    if parsed.cues.is_empty() {
        return None;
    }
    parsed.from_cache = true;
    Some(parsed)
}

pub fn write_cached_transcript(
    app_data_dir: &Path,
    result: &WhisperTranscriptResult,
) -> Result<(), String> {
    let dir = whisper_cache_dir(app_data_dir);
    fs::create_dir_all(&dir).map_err(|e| format!("创建语音转写缓存目录失败: {e}"))?;
    let path = whisper_cache_path(app_data_dir, &result.bvid, result.cid);
    let mut disk_copy = result.clone();
    disk_copy.from_cache = false;
    let json = serde_json::to_string_pretty(&disk_copy)
        .map_err(|e| format!("序列化语音转写缓存失败: {e}"))?;
    crate::storage::atomic_write_bytes(&path, json.as_bytes())
        .map_err(|e| format!("保存语音转写缓存失败: {e}"))
}

/// 应用启动时清理上次异常退出/崩溃遗留的 `whisper_tmp/*` 临时目录
pub fn cleanup_stale_whisper_tmp(app_data_dir: &Path) {
    let tmp_dir = app_data_dir.join(TMP_DIR_NAME);
    if tmp_dir.exists() {
        let _ = fs::remove_dir_all(tmp_dir);
    }
}

pub fn clear_whisper_cache(app_data_dir: &Path) {
    let cache_dir = whisper_cache_dir(app_data_dir);
    if cache_dir.exists() {
        let _ = fs::remove_dir_all(cache_dir);
    }
    let tmp_dir = app_data_dir.join(TMP_DIR_NAME);
    if tmp_dir.exists() {
        let _ = fs::remove_dir_all(tmp_dir);
    }
}

fn extract_custom_host(url_str: &str) -> Option<String> {
    let parsed = url::Url::parse(url_str.trim()).ok()?;
    let host = parsed.host_str()?.to_string();
    let lower = host.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "api.deepseek.com" | "api.openai.com" | "localhost" | "127.0.0.1"
    ) {
        None
    } else {
        Some(host)
    }
}

fn sanitize_error(raw: &str, api_key: &str, base_url: &str) -> String {
    let mut owned: Vec<String> = Vec::new();
    let key = api_key.trim();
    if !key.is_empty() {
        owned.push(key.to_string());
    }
    if let Some(host) = extract_custom_host(base_url) {
        owned.push(host);
    }
    let refs: Vec<&str> = owned.iter().map(String::as_str).collect();
    redact_sensitive_text(raw, &refs)
}

/// 解析生效的 Whisper 配置：
/// - whisper_base_url 留空时回退复用 subtitle_translate_base_url（且 whisper_api_key 为空时回退共享 Key）；
/// - whisper_base_url 非空时仅使用独立 whisper_api_key，绝不将主 AI Key 发送至自定义域名；
/// - 严格校验 URL 与无 Key 门禁（仅无 Key 本地回环允许空 Key）。
pub fn resolve_whisper_config(settings: &AppSettings) -> Result<EffectiveWhisperConfig, String> {
    let raw_whisper_base = settings.whisper_base_url.trim();
    let raw_whisper_key = settings.whisper_api_key.trim();

    let (eff_base, eff_key) = if raw_whisper_base.is_empty() {
        let fallback_base = settings.subtitle_translate_base_url.trim();
        let fallback_key = if raw_whisper_key.is_empty() {
            settings.subtitle_translate_api_key.trim()
        } else {
            raw_whisper_key
        };
        (fallback_base, fallback_key)
    } else {
        (raw_whisper_base, raw_whisper_key)
    };

    let validated_base = validate_ai_base_url(eff_base, eff_key)?;
    if eff_key.is_empty() && !is_keyless_local_loopback_url(&validated_base) {
        return Err(
            "WHISPER_NO_API_KEY: 尚未配置语音转写 API Key，请先在「设置 → AI 接口配置」中填写"
                .to_string(),
        );
    }

    Ok(EffectiveWhisperConfig {
        base_url: validated_base,
        api_key: eff_key.to_string(),
        model: normalize_whisper_model(&settings.whisper_model),
        language: normalize_whisper_language(&settings.whisper_language).to_string(),
    })
}

pub fn is_whisper_configured(settings: &AppSettings) -> bool {
    resolve_whisper_config(settings).is_ok()
}

pub fn build_transcriptions_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.ends_with("/audio/transcriptions") {
        trimmed.to_string()
    } else {
        format!("{trimmed}/audio/transcriptions")
    }
}

fn extract_stream_url(node: &Value) -> Option<String> {
    if let Some(u) = node
        .get("baseUrl")
        .or_else(|| node.get("base_url"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return Some(u.to_string());
    }
    node.get("backupUrl")
        .or_else(|| node.get("backup_url"))
        .and_then(|v| v.as_array())
        .and_then(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str())
                .map(str::trim)
                .find(|s| !s.is_empty())
                .map(str::to_string)
        })
}

/// 从 DASH play_data 中按最小码率优先选取纯音频流 URL（大幅降低上传体积与耗时）
pub fn select_smallest_dash_audio_url(play_data: &Value) -> Option<String> {
    if let Some(arr) = play_data.pointer("/dash/audio").and_then(|v| v.as_array()) {
        let mut candidates: Vec<(i64, String)> = arr
            .iter()
            .filter_map(|item| {
                let url = extract_stream_url(item)?;
                let bw = item.get("bandwidth").and_then(|x| x.as_i64()).unwrap_or(0);
                let sort_key = if bw > 0 { bw } else { i64::MAX };
                Some((sort_key, url))
            })
            .collect();
        candidates.sort_by_key(|(bw, _)| *bw);
        if let Some((_, url)) = candidates.into_iter().next() {
            return Some(url);
        }
    }

    if let Some(dolby) = play_data.pointer("/dash/dolby/audio") {
        let node = if let Some(arr) = dolby.as_array() {
            arr.first()
        } else {
            Some(dolby)
        };
        if let Some(url) = node.and_then(extract_stream_url) {
            return Some(url);
        }
    }

    if let Some(flac) = play_data.pointer("/dash/flac/audio") {
        let node = if let Some(arr) = flac.as_array() {
            arr.first()
        } else {
            Some(flac)
        };
        if let Some(url) = node.and_then(extract_stream_url) {
            return Some(url);
        }
    }

    None
}

fn extract_play_duration_secs(play_data: &Value) -> Option<f64> {
    if let Some(d) = play_data
        .pointer("/dash/duration")
        .and_then(|v| v.as_f64())
        .filter(|v| v.is_finite() && *v > 0.0)
    {
        return Some(d);
    }
    play_data
        .get("timelength")
        .and_then(|v| v.as_f64())
        .filter(|v| v.is_finite() && *v > 0.0)
        .map(|ms| ms / 1000.0)
}

/// 从 `ffmpeg -i <file>` 的 stderr 输出中解析 `Duration: HH:MM:SS.xx`
pub fn parse_ffmpeg_duration_secs(stderr: &str) -> Option<f64> {
    let marker = "Duration:";
    let idx = stderr.find(marker)?;
    let rest = stderr[idx + marker.len()..].trim_start();
    let token = rest.split([',', ' ', '\r', '\n']).next()?.trim();
    parse_timestamp_str(token)
}

/// 带超时与 kill_on_drop 的异步 FFmpeg 执行封装，防止损坏流挂死占满线程或残留孤儿进程
async fn run_ffmpeg_with_timeout(
    args: &[String],
    timeout: Duration,
    label: &str,
) -> Result<std::process::Output, String> {
    let mut cmd = tokio::process::Command::new("ffmpeg");
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.args(args)
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let child = cmd
        .spawn()
        .map_err(|e| format!("调用 FFmpeg {label}失败: {e}"))?;

    match tokio::time::timeout(timeout, child.wait_with_output()).await {
        Ok(res) => res.map_err(|e| format!("等待 FFmpeg {label}失败: {e}")),
        Err(_) => Err(format!(
            "FFmpeg {label}超时（超过 {} 秒），已自动终止子进程",
            timeout.as_secs()
        )),
    }
}

async fn probe_media_duration_secs(path: &Path) -> Option<f64> {
    let args = vec![
        "-hide_banner".to_string(),
        "-i".to_string(),
        path.to_string_lossy().into_owned(),
    ];
    let output = run_ffmpeg_with_timeout(&args, Duration::from_secs(15), "探测时长")
        .await
        .ok()?;
    let stderr = String::from_utf8_lossy(&output.stderr);
    parse_ffmpeg_duration_secs(&stderr)
}

async fn prepare_audio_chunks(
    source_path: &Path,
    work_dir: &Path,
    ffmpeg_available: bool,
    play_duration_secs: Option<f64>,
) -> Result<Vec<AudioChunk>, String> {
    let source_size = tokio::fs::metadata(source_path)
        .await
        .map_err(|e| format!("读取已下载音频文件信息失败: {e}"))?
        .len();
    if source_size == 0 {
        return Err("下载的音频文件为空，无法执行语音转写".to_string());
    }

    if !ffmpeg_available {
        if source_size <= MAX_UPLOAD_BYTES {
            return Ok(vec![AudioChunk {
                path: source_path.to_path_buf(),
                offset_secs: 0.0,
                duration_secs: play_duration_secs,
                filename: "audio.m4a",
                content_type: "audio/mp4",
            }]);
        }
        return Err(
            "该视频音频超过 24 MB（约 45 分钟），请安装本机 FFmpeg 以启用自动压缩与分段转写"
                .to_string(),
        );
    }

    // 统一转码为单声道 16kHz 32kbps MP3（约 240 KB/分钟）
    let compressed_path = work_dir.join("compressed.mp3");
    let transcode_args = vec![
        "-y".to_string(),
        "-hide_banner".to_string(),
        "-loglevel".to_string(),
        "error".to_string(),
        "-i".to_string(),
        source_path.to_string_lossy().into_owned(),
        "-vn".to_string(),
        "-ac".to_string(),
        "1".to_string(),
        "-ar".to_string(),
        "16000".to_string(),
        "-b:a".to_string(),
        "32k".to_string(),
        "-f".to_string(),
        "mp3".to_string(),
        compressed_path.to_string_lossy().into_owned(),
    ];
    let status = run_ffmpeg_with_timeout(&transcode_args, Duration::from_secs(180), "压缩音频")
        .await?;

    if !status.status.success() {
        let stderr = String::from_utf8_lossy(&status.stderr);
        return Err(format!(
            "FFmpeg 音频转码失败: {}",
            stderr.trim().chars().take(240).collect::<String>()
        ));
    }

    let compressed_size = tokio::fs::metadata(&compressed_path)
        .await
        .map_err(|e| format!("读取压缩音频信息失败: {e}"))?
        .len();
    if compressed_size == 0 {
        return Err("FFmpeg 压缩后音频为空".to_string());
    }

    if compressed_size <= FFMPEG_SEGMENT_THRESHOLD_BYTES {
        let dur = probe_media_duration_secs(&compressed_path)
            .await
            .or(play_duration_secs);
        return Ok(vec![AudioChunk {
            path: compressed_path,
            offset_secs: 0.0,
            duration_secs: dur,
            filename: "audio.mp3",
            content_type: "audio/mpeg",
        }]);
    }

    // 超过 23 MB 时按 20 分钟切分为多段（-c copy 无损极速切分）
    let chunk_pattern = work_dir.join("chunk_%03d.mp3");
    let seg_args = vec![
        "-y".to_string(),
        "-hide_banner".to_string(),
        "-loglevel".to_string(),
        "error".to_string(),
        "-i".to_string(),
        compressed_path.to_string_lossy().into_owned(),
        "-f".to_string(),
        "segment".to_string(),
        "-segment_time".to_string(),
        FFMPEG_SEGMENT_SECONDS.to_string(),
        "-reset_timestamps".to_string(),
        "1".to_string(),
        "-c".to_string(),
        "copy".to_string(),
        chunk_pattern.to_string_lossy().into_owned(),
    ];
    let seg_out = run_ffmpeg_with_timeout(&seg_args, Duration::from_secs(180), "分段").await?;

    if !seg_out.status.success() {
        let stderr = String::from_utf8_lossy(&seg_out.stderr);
        return Err(format!(
            "FFmpeg 音频分段失败: {}",
            stderr.trim().chars().take(240).collect::<String>()
        ));
    }

    let mut chunk_paths: Vec<PathBuf> = fs::read_dir(work_dir)
        .map_err(|e| format!("读取分段目录失败: {e}"))?
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with("chunk_") && n.ends_with(".mp3"))
        })
        .collect();
    chunk_paths.sort();

    if chunk_paths.is_empty() {
        return Err("FFmpeg 分段未生成任何音频切片".to_string());
    }

    let mut chunks = Vec::with_capacity(chunk_paths.len());
    let mut offset_secs = 0.0_f64;
    for path in chunk_paths {
        let size = fs::metadata(&path)
            .map_err(|e| format!("读取分段音频大小失败: {e}"))?
            .len();
        if size > MAX_UPLOAD_BYTES {
            return Err("音频分段后仍超过 24 MB 上限，无法上传转写".to_string());
        }
        let dur = probe_media_duration_secs(&path).await;
        chunks.push(AudioChunk {
            path,
            offset_secs,
            duration_secs: dur,
            filename: "audio.mp3",
            content_type: "audio/mpeg",
        });
        offset_secs += dur.unwrap_or(FFMPEG_SEGMENT_SECONDS as f64);
    }

    Ok(chunks)
}

/// 纯 Rust 构建标准 RFC 7578 `multipart/form-data` 请求体
pub fn build_multipart_form_body(
    boundary: &str,
    filename: &str,
    content_type: &str,
    file_bytes: &[u8],
    fields: &[(&str, &str)],
) -> Vec<u8> {
    let mut body = Vec::with_capacity(file_bytes.len() + fields.len() * 128 + 512);

    for (name, value) in fields {
        body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
        body.extend_from_slice(
            format!("Content-Disposition: form-data; name=\"{name}\"\r\n\r\n").as_bytes(),
        );
        body.extend_from_slice(value.as_bytes());
        body.extend_from_slice(b"\r\n");
    }

    body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    body.extend_from_slice(
        format!(
            "Content-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\nContent-Type: {content_type}\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(file_bytes);
    body.extend_from_slice(b"\r\n");
    body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    body
}

fn make_boundary() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let r: u64 = rand::random();
    format!("----BiliPureWhisper{nanos:x}{r:x}")
}

fn parse_timestamp_str(raw: &str) -> Option<f64> {
    let cleaned = raw.trim().replace(',', ".");
    let parts: Vec<&str> = cleaned.split(':').collect();
    match parts.len() {
        3 => {
            let h: f64 = parts[0].trim().parse().ok()?;
            let m: f64 = parts[1].trim().parse().ok()?;
            let s: f64 = parts[2].trim().parse().ok()?;
            if h.is_finite() && m.is_finite() && s.is_finite() && h >= 0.0 && m >= 0.0 && s >= 0.0 {
                Some(h * 3600.0 + m * 60.0 + s)
            } else {
                None
            }
        }
        2 => {
            let m: f64 = parts[0].trim().parse().ok()?;
            let s: f64 = parts[1].trim().parse().ok()?;
            if m.is_finite() && s.is_finite() && m >= 0.0 && s >= 0.0 {
                Some(m * 60.0 + s)
            } else {
                None
            }
        }
        _ => None,
    }
}

fn normalize_cue(from: f64, to: f64, content: &str) -> Option<SubtitleCueDto> {
    let clean_text = content
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if clean_text.is_empty() {
        return None;
    }
    let safe_from = if from.is_finite() && from > 0.0 {
        from
    } else {
        0.0
    };
    let safe_to = if to.is_finite() {
        to.max(safe_from + 0.2)
    } else {
        safe_from + 0.2
    };
    Some(SubtitleCueDto {
        from: (safe_from * 100.0).round() / 100.0,
        to: (safe_to * 100.0).round() / 100.0,
        content: clean_text,
    })
}

fn parse_srt_cues(raw: &str) -> Vec<SubtitleCueDto> {
    let normalized = raw.replace("\r\n", "\n").replace('\r', "\n");
    let mut cues = Vec::new();
    let lines: Vec<&str> = normalized.lines().collect();
    let mut i = 0;

    while i < lines.len() {
        let line = lines[i].trim();
        if let Some((left, right)) = line.split_once("-->") {
            let start_opt = parse_timestamp_str(left);
            let right_ts = right.split_whitespace().next().unwrap_or("");
            let end_opt = parse_timestamp_str(right_ts);
            if let (Some(start), Some(end)) = (start_opt, end_opt) {
                i += 1;
                let mut text_parts = Vec::new();
                while i < lines.len() {
                    let t = lines[i].trim();
                    if t.is_empty() {
                        break;
                    }
                    text_parts.push(t);
                    i += 1;
                }
                let joined = text_parts.join(" ");
                if let Some(cue) = normalize_cue(start, end, &joined) {
                    cues.push(cue);
                }
                continue;
            }
        }
        i += 1;
    }
    cues
}

fn split_plain_text_into_sentences(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut buf = String::new();
    for ch in text.chars() {
        if ch == '\n' || ch == '\r' {
            let s = buf.split_whitespace().collect::<Vec<_>>().join(" ");
            if !s.is_empty() {
                out.push(s);
            }
            buf.clear();
            continue;
        }
        buf.push(ch);
        if matches!(ch, '。' | '！' | '？' | '!' | '?' | '；' | ';')
            || (ch == '.' && buf.chars().count() >= 18)
        {
            let s = buf.split_whitespace().collect::<Vec<_>>().join(" ");
            if !s.is_empty() {
                out.push(s);
            }
            buf.clear();
        }
    }
    let tail = buf.split_whitespace().collect::<Vec<_>>().join(" ");
    if !tail.is_empty() {
        out.push(tail);
    }
    out
}

fn plain_text_to_estimated_cues(text: &str, fallback_duration_secs: Option<f64>) -> Vec<SubtitleCueDto> {
    let sentences = split_plain_text_into_sentences(text);
    if sentences.is_empty() {
        return Vec::new();
    }
    let total_chars: usize = sentences.iter().map(|s| s.chars().count().max(1)).sum();
    let total_dur = fallback_duration_secs
        .filter(|d| d.is_finite() && *d > 0.5)
        .unwrap_or(((total_chars as f64) / 5.0).max(5.0));

    let mut cues = Vec::with_capacity(sentences.len());
    let mut cursor = 0.0_f64;
    for s in sentences {
        let weight = s.chars().count().max(1) as f64 / total_chars as f64;
        let seg_dur = (total_dur * weight).max(0.8);
        let from = cursor;
        let to = from + seg_dur;
        if let Some(cue) = normalize_cue(from, to, &s) {
            cursor = cue.to;
            cues.push(cue);
        }
    }
    cues
}

/// 解析 Whisper 响应为标准 SubtitleCueDto 列表：
/// 1. 优先 `verbose_json` 的 `segments`（`start` / `end` / `text`）
/// 2. 次选标准 SRT / VTT 文本
/// 3. 最后兜底纯 `text` 按句切分估算时长
pub fn parse_whisper_response_to_cues(
    raw_body: &str,
    fallback_duration_secs: Option<f64>,
) -> Result<Vec<SubtitleCueDto>, String> {
    let trimmed = raw_body.trim();
    if trimmed.is_empty() {
        return Err("语音识别返回空响应".to_string());
    }

    if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
        if let Some(segments) = val.get("segments").and_then(|v| v.as_array()) {
            let mut cues = Vec::with_capacity(segments.len());
            for seg in segments {
                let start = seg.get("start").and_then(|v| v.as_f64()).unwrap_or(0.0);
                let end = seg.get("end").and_then(|v| v.as_f64()).unwrap_or(start + 1.0);
                let text = seg.get("text").and_then(|v| v.as_str()).unwrap_or("");
                if let Some(cue) = normalize_cue(start, end, text) {
                    cues.push(cue);
                }
            }
            if !cues.is_empty() {
                return Ok(cues);
            }
        }

        if let Some(text) = val.get("text").and_then(|v| v.as_str()) {
            let srt_cues = parse_srt_cues(text);
            if !srt_cues.is_empty() {
                return Ok(srt_cues);
            }
            let est_cues = plain_text_to_estimated_cues(text, fallback_duration_secs);
            if !est_cues.is_empty() {
                return Ok(est_cues);
            }
        }
        return Err("语音识别结果为空，未能提取有效字幕".to_string());
    }

    let srt_cues = parse_srt_cues(trimmed);
    if !srt_cues.is_empty() {
        return Ok(srt_cues);
    }

    let est_cues = plain_text_to_estimated_cues(trimmed, fallback_duration_secs);
    if !est_cues.is_empty() {
        return Ok(est_cues);
    }

    Err("语音识别结果为空，未能提取有效字幕".to_string())
}

/// 合并多段分片字幕，按每段实际偏移累加时间戳并排序
pub fn merge_chunk_cues(chunks: Vec<(f64, Vec<SubtitleCueDto>)>) -> Vec<SubtitleCueDto> {
    let mut merged = Vec::new();
    for (offset_secs, cues) in chunks {
        let safe_offset = if offset_secs.is_finite() && offset_secs > 0.0 {
            offset_secs
        } else {
            0.0
        };
        for cue in cues {
            if let Some(shifted) = normalize_cue(cue.from + safe_offset, cue.to + safe_offset, &cue.content) {
                merged.push(shifted);
            }
        }
    }
    merged.sort_by(|a, b| a.from.partial_cmp(&b.from).unwrap_or(std::cmp::Ordering::Equal));
    merged
}

async fn post_multipart_whisper(
    client: &reqwest::Client,
    endpoint: &str,
    api_key: &str,
    filename: &str,
    content_type: &str,
    file_bytes: &[u8],
    fields: &[(&str, &str)],
) -> Result<(reqwest::StatusCode, String), String> {
    let boundary = make_boundary();
    let body = build_multipart_form_body(&boundary, filename, content_type, file_bytes, fields);
    let mut req = client
        .post(endpoint)
        .header(
            reqwest::header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(body);
    if !api_key.trim().is_empty() {
        req = req.bearer_auth(api_key.trim());
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("语音转写请求失败: {e}"))?;
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    Ok((status, text))
}

/// 格式化 Whisper HTTP 非 2xx 错误：
/// - 404 返回清晰引导与错误标识码 WHISPER_UNSUPPORTED_ENDPOINT；
/// - 其他状态码在正文为空时绝不拼接多余尾部冒号与空格。
pub(crate) fn format_whisper_http_error(status: reqwest::StatusCode, body_text: &str) -> String {
    if status.as_u16() == 404 {
        return "WHISPER_UNSUPPORTED_ENDPOINT: 当前 AI 接口不支持 OpenAI 兼容语音转写端点 (/audio/transcriptions, HTTP 404)。DeepSeek / 百炼等聊天接口默认不提供该路径，请在「设置 → AI 接口配置 → 语音转写」中单独填写兼容服务（如硅基流动、Groq、OpenAI 或本机 Faster-Whisper）。".to_string();
    }
    let snippet: String = body_text.trim().chars().take(240).collect();
    if snippet.is_empty() {
        format!("语音转写接口返回错误 ({status})")
    } else {
        format!("语音转写接口返回错误 ({status}): {snippet}")
    }
}

async fn transcribe_bytes_via_endpoint(
    client: &reqwest::Client,
    endpoint: &str,
    api_key: &str,
    model: &str,
    language: &str,
    filename: &str,
    content_type: &str,
    file_bytes: &[u8],
    fallback_duration_secs: Option<f64>,
) -> Result<Vec<SubtitleCueDto>, String> {
    let norm_lang = normalize_whisper_language(language);

    // 1. 首选 verbose_json + segment 粒度时间戳
    let mut fields_verbose: Vec<(&str, &str)> = vec![
        ("model", model),
        ("response_format", "verbose_json"),
        ("timestamp_granularities[]", "segment"),
    ];
    if norm_lang != "auto" {
        fields_verbose.push(("language", norm_lang));
    }

    let (mut status, mut body_text) = post_multipart_whisper(
        client,
        endpoint,
        api_key,
        filename,
        content_type,
        file_bytes,
        &fields_verbose,
    )
    .await?;

    // 2. 若上游不支持 verbose_json / timestamp_granularities，自动降级为 srt 重试
    if status.as_u16() == 400 || status.as_u16() == 422 {
        let mut fields_srt: Vec<(&str, &str)> = vec![("model", model), ("response_format", "srt")];
        if norm_lang != "auto" {
            fields_srt.push(("language", norm_lang));
        }
        let retry = post_multipart_whisper(
            client,
            endpoint,
            api_key,
            filename,
            content_type,
            file_bytes,
            &fields_srt,
        )
        .await?;
        status = retry.0;
        body_text = retry.1;
    }

    // 3. 若仍为 400 / 422，再降级为通用 json 格式重试一次
    if status.as_u16() == 400 || status.as_u16() == 422 {
        let mut fields_json: Vec<(&str, &str)> = vec![("model", model), ("response_format", "json")];
        if norm_lang != "auto" {
            fields_json.push(("language", norm_lang));
        }
        let retry = post_multipart_whisper(
            client,
            endpoint,
            api_key,
            filename,
            content_type,
            file_bytes,
            &fields_json,
        )
        .await?;
        status = retry.0;
        body_text = retry.1;
    }

    if !status.is_success() {
        let err_msg = format_whisper_http_error(status, &body_text);
        return Err(sanitize_error(&err_msg, api_key, endpoint));
    }

    parse_whisper_response_to_cues(&body_text, fallback_duration_secs)
}

fn build_direct_audio_download_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .no_proxy()
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("初始化直连音频下载客户端失败: {e}"))
}

async fn send_audio_download_request(
    http: &reqwest::Client,
    audio_url: &str,
) -> Result<reqwest::Response, reqwest::Error> {
    http.get(audio_url)
        .header(reqwest::header::REFERER, "https://www.bilibili.com/")
        .header(reqwest::header::ORIGIN, "https://www.bilibili.com")
        .header(reqwest::header::USER_AGENT, DEFAULT_USER_AGENT)
        .send()
        .await
}

async fn download_audio_stream(
    client: &BiliClient,
    audio_url: &str,
    dest: &Path,
    bvid: &str,
    cid: i64,
    on_progress: &Arc<dyn Fn(WhisperTranscribeProgressEvent) + Send + Sync>,
) -> Result<(), String> {
    let resp = match send_audio_download_request(&client.http, audio_url).await {
        Ok(r) => r,
        Err(e) if e.is_connect() || e.is_timeout() => {
            let direct_http = build_direct_audio_download_client()?;
            send_audio_download_request(&direct_http, audio_url)
                .await
                .map_err(|e2| format!("下载音频流失败: {e}；直连重试失败: {e2}"))?
        }
        Err(e) => return Err(format!("下载音频流失败: {e}")),
    };

    if !resp.status().is_success() {
        return Err(format!("下载音频流返回异常状态: {}", resp.status()));
    }

    let content_len = resp.content_length().unwrap_or(0);
    if content_len > MAX_DOWNLOAD_BYTES {
        return Err("音频流体积过大，超出单次语音转写处理上限".to_string());
    }

    let mut file = tokio::fs::File::create(dest)
        .await
        .map_err(|e| format!("创建临时音频文件失败: {e}"))?;
    let mut stream = resp.bytes_stream();
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now();

    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| format!("读取音频数据流失败: {e}"))?;
        downloaded = downloaded.saturating_add(chunk.len() as u64);
        if downloaded > MAX_DOWNLOAD_BYTES {
            return Err("音频流体积过大，超出单次语音转写处理上限".to_string());
        }
        file.write_all(&chunk)
            .await
            .map_err(|e| format!("写入临时音频文件失败: {e}"))?;

        if last_emit.elapsed().as_millis() >= 250 {
            last_emit = Instant::now();
            let pct = if content_len > 0 {
                5.0 + ((downloaded as f64 / content_len as f64).clamp(0.0, 1.0) * 30.0)
            } else {
                20.0
            };
            on_progress(WhisperTranscribeProgressEvent {
                bvid: bvid.to_string(),
                cid,
                stage: "downloading".to_string(),
                progress: pct,
                message: format!(
                    "正在下载音频流 ({:.1} MB)...",
                    downloaded as f64 / (1024.0 * 1024.0)
                ),
                chunk_index: None,
                total_chunks: None,
            });
        }
    }

    file.flush()
        .await
        .map_err(|e| format!("刷新临时音频文件失败: {e}"))?;
    Ok(())
}

/// 执行完整语音转写流程：缓存命中 -> 配置门禁 -> 并发锁 -> 下载 -> FFmpeg 压缩分片 -> 转写 -> 落缓存
pub async fn transcribe_video_audio(
    app_data_dir: PathBuf,
    client: &BiliClient,
    settings: &AppSettings,
    bvid: &str,
    cid: i64,
    force_refresh: bool,
    on_progress: Arc<dyn Fn(WhisperTranscribeProgressEvent) + Send + Sync>,
) -> Result<WhisperTranscriptResult, String> {
    let safe_bvid = sanitize_bvid(bvid);

    if !force_refresh {
        if let Some(cached) = read_cached_transcript(&app_data_dir, &safe_bvid, cid) {
            on_progress(WhisperTranscribeProgressEvent {
                bvid: safe_bvid.clone(),
                cid,
                stage: "done".to_string(),
                progress: 100.0,
                message: format!("已加载本地转写缓存（{} 条）", cached.cues.len()),
                chunk_index: None,
                total_chunks: None,
            });
            return Ok(cached);
        }
    }

    // 必须在任何网络请求前完成配置与 Key 门禁检查
    let cfg = resolve_whisper_config(settings)?;

    let job_key = format!("{safe_bvid}_{cid}");
    let Some(_guard) = InFlightGuard::try_acquire(job_key) else {
        return Err("该视频正在进行语音转写，请稍候".to_string());
    };

    let endpoint = build_transcriptions_url(&cfg.base_url);
    let exec_result: Result<WhisperTranscriptResult, String> = async {
        on_progress(WhisperTranscribeProgressEvent {
            bvid: safe_bvid.clone(),
            cid,
            stage: "downloading".to_string(),
            progress: 5.0,
            message: "正在获取最小码率音频流...".to_string(),
            chunk_index: None,
            total_chunks: None,
        });

        let play_data = client.get_play_url(&safe_bvid, cid, 64).await?;
        let play_duration_secs = extract_play_duration_secs(&play_data);
        if let Some(dur) = play_duration_secs {
            if dur > MAX_VIDEO_DURATION_SECS {
                return Err(format!(
                    "当前视频时长约 {:.0} 分钟，超过语音转写单次上限（180 分钟）",
                    dur / 60.0
                ));
            }
        }

        let audio_url = select_smallest_dash_audio_url(&play_data)
            .ok_or_else(|| "当前视频未找到可用的 DASH 音频流".to_string())?;

        // TempWorkDir Drop 确保任何返回/报错路径都清理临时音频
        let work_dir = TempWorkDir::create(&app_data_dir, &safe_bvid, cid)?;
        let source_path = work_dir.path.join("source.m4a");

        download_audio_stream(client, &audio_url, &source_path, &safe_bvid, cid, &on_progress)
            .await?;

        let ffmpeg_ok = tokio::task::spawn_blocking(detect_ffmpeg_status)
            .await
            .map(|s| s.available)
            .unwrap_or(false);

        on_progress(WhisperTranscribeProgressEvent {
            bvid: safe_bvid.clone(),
            cid,
            stage: "compressing".to_string(),
            progress: 40.0,
            message: if ffmpeg_ok {
                "正在使用 FFmpeg 压缩并检查分段...".to_string()
            } else {
                "正在校验音频体积（未检测到本机 FFmpeg）...".to_string()
            },
            chunk_index: None,
            total_chunks: None,
        });

        let chunks =
            prepare_audio_chunks(&source_path, &work_dir.path, ffmpeg_ok, play_duration_secs)
                .await?;

        let http_client = build_ai_http_client(&endpoint, REQUEST_TIMEOUT_SECS)
            .map_err(|e| format!("初始化语音转写 HTTP 客户端失败: {e}"))?;

        let total_chunks = chunks.len();
        let mut chunk_results: Vec<(f64, Vec<SubtitleCueDto>)> = Vec::with_capacity(total_chunks);

        for (idx, chunk) in chunks.iter().enumerate() {
            let chunk_num = idx + 1;
            let pct = 50.0 + ((idx as f64 / total_chunks as f64) * 42.0);
            on_progress(WhisperTranscribeProgressEvent {
                bvid: safe_bvid.clone(),
                cid,
                stage: "transcribing".to_string(),
                progress: pct,
                message: if total_chunks > 1 {
                    format!("正在语音识别（第 {chunk_num}/{total_chunks} 段）...")
                } else {
                    "正在调用 Whisper API 识别语音...".to_string()
                },
                chunk_index: Some(chunk_num),
                total_chunks: Some(total_chunks),
            });

            let bytes = tokio::fs::read(&chunk.path)
                .await
                .map_err(|e| format!("读取音频分片失败: {e}"))?;
            let cues = transcribe_bytes_via_endpoint(
                &http_client,
                &endpoint,
                &cfg.api_key,
                &cfg.model,
                &cfg.language,
                chunk.filename,
                chunk.content_type,
                &bytes,
                chunk.duration_secs,
            )
            .await?;
            chunk_results.push((chunk.offset_secs, cues));
        }

        let merged_cues = merge_chunk_cues(chunk_results);
        if merged_cues.is_empty() {
            return Err("语音转写未提取到有效字幕内容".to_string());
        }

        let result = WhisperTranscriptResult {
            bvid: safe_bvid.clone(),
            cid,
            model: cfg.model,
            language: cfg.language,
            cues: merged_cues,
            updated_at: now_unix_secs(),
            from_cache: false,
        };
        let dir_for_write = app_data_dir.clone();
        let result_for_write = result.clone();
        tokio::task::spawn_blocking(move || {
            write_cached_transcript(&dir_for_write, &result_for_write)
        })
        .await
        .map_err(|e| format!("保存语音转写缓存线程异常: {e}"))??;

        on_progress(WhisperTranscribeProgressEvent {
            bvid: safe_bvid.clone(),
            cid,
            stage: "done".to_string(),
            progress: 100.0,
            message: format!("转写完成，共生成 {} 条字幕", result.cues.len()),
            chunk_index: Some(total_chunks),
            total_chunks: Some(total_chunks),
        });
        Ok(result)
    }
    .await;

    match exec_result {
        Ok(res) => Ok(res),
        Err(raw_err) => {
            let safe_err = sanitize_error(&raw_err, &cfg.api_key, &cfg.base_url);
            on_progress(WhisperTranscribeProgressEvent {
                bvid: safe_bvid,
                cid,
                stage: "error".to_string(),
                progress: 0.0,
                message: safe_err.clone(),
                chunk_index: None,
                total_chunks: None,
            });
            Err(safe_err)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::Bytes,
        http::StatusCode,
        response::IntoResponse,
        routing::post,
        Router,
    };
    use serde_json::json;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tokio::net::TcpListener;

    #[test]
    fn test_resolve_whisper_config_and_key_isolation() {
        // 1. 默认无 Key 公网地址必须拦截
        let s_default = AppSettings::default();
        assert!(!is_whisper_configured(&s_default));
        assert!(resolve_whisper_config(&s_default).is_err());

        // 2. 留空 Whisper 字段时回退共享 AI 地址与 Key
        let mut s_shared = AppSettings::default();
        s_shared.subtitle_translate_base_url = "https://api.deepseek.com/v1".to_string();
        s_shared.subtitle_translate_api_key = "sk-shared-123".to_string();
        let cfg_shared = resolve_whisper_config(&s_shared).expect("shared fallback ok");
        assert_eq!(cfg_shared.base_url, "https://api.deepseek.com/v1");
        assert_eq!(cfg_shared.api_key, "sk-shared-123");
        assert_eq!(cfg_shared.model, "whisper-1");
        assert_eq!(cfg_shared.language, "auto");

        // 3. 配置了独立 whisper_base_url 但未填 whisper_api_key 时，绝不串用主 AI Key
        let mut s_isolated = AppSettings::default();
        s_isolated.subtitle_translate_api_key = "sk-shared-should-not-leak".to_string();
        s_isolated.whisper_base_url = "https://api.openai.com/v1/".to_string();
        s_isolated.whisper_api_key = String::new();
        assert!(resolve_whisper_config(&s_isolated).is_err());

        // 4. 独立公网地址 + 独立 Key 放行
        s_isolated.whisper_api_key = "sk-whisper-own".to_string();
        s_isolated.whisper_model = "whisper-large-v3-turbo".to_string();
        s_isolated.whisper_language = "zh-CN".to_string();
        let cfg_own = resolve_whisper_config(&s_isolated).expect("dedicated ok");
        assert_eq!(cfg_own.base_url, "https://api.openai.com/v1");
        assert_eq!(cfg_own.api_key, "sk-whisper-own");
        assert_eq!(cfg_own.model, "whisper-large-v3-turbo");
        assert_eq!(cfg_own.language, "zh");

        // 5. 无 Key 本地回环地址允许放行
        let mut s_local = AppSettings::default();
        s_local.whisper_base_url = "http://127.0.0.1:8000/v1".to_string();
        s_local.whisper_api_key = String::new();
        let cfg_local = resolve_whisper_config(&s_local).expect("loopback keyless ok");
        assert_eq!(cfg_local.base_url, "http://127.0.0.1:8000/v1");
        assert!(cfg_local.api_key.is_empty());
        assert_eq!(
            build_transcriptions_url(&cfg_local.base_url),
            "http://127.0.0.1:8000/v1/audio/transcriptions"
        );
        assert_eq!(
            build_transcriptions_url("https://api.openai.com/v1/audio/transcriptions/"),
            "https://api.openai.com/v1/audio/transcriptions"
        );
    }

    #[test]
    fn test_select_smallest_dash_audio_url() {
        let play_data = json!({
            "dash": {
                "audio": [
                    { "bandwidth": 192000, "baseUrl": "https://cdn.example.com/high.m4a" },
                    { "bandwidth": 64000, "baseUrl": "https://cdn.example.com/low.m4a" },
                    { "bandwidth": 128000, "baseUrl": "https://cdn.example.com/mid.m4a" }
                ]
            }
        });
        assert_eq!(
            select_smallest_dash_audio_url(&play_data).as_deref(),
            Some("https://cdn.example.com/low.m4a")
        );

        let backup_only = json!({
            "dash": {
                "audio": [
                    { "bandwidth": 0, "backup_url": ["https://cdn.example.com/backup.m4a"] }
                ]
            }
        });
        assert_eq!(
            select_smallest_dash_audio_url(&backup_only).as_deref(),
            Some("https://cdn.example.com/backup.m4a")
        );

        let empty = json!({ "dash": { "audio": [] } });
        assert_eq!(select_smallest_dash_audio_url(&empty), None);
    }

    #[test]
    fn test_build_multipart_form_body_rfc7578() {
        let raw_bytes = vec![0x00, 0xFF, 0x10, 0x41, 0x42];
        let body = build_multipart_form_body(
            "TESTBOUNDARY",
            "audio.mp3",
            "audio/mpeg",
            &raw_bytes,
            &[("model", "whisper-1"), ("response_format", "verbose_json")],
        );
        let needle = b"Content-Type: audio/mpeg\r\n\r\n";
        let pos = body
            .windows(needle.len())
            .position(|w| w == needle)
            .expect("content-type header");
        let after = &body[pos + needle.len()..];
        assert!(after.starts_with(&raw_bytes));

        let text = String::from_utf8_lossy(&body);
        assert!(text.contains("--TESTBOUNDARY\r\n"));
        assert!(text.contains("name=\"model\"\r\n\r\nwhisper-1\r\n"));
        assert!(text.contains("name=\"response_format\"\r\n\r\nverbose_json\r\n"));
        assert!(text.contains("name=\"file\"; filename=\"audio.mp3\""));
        assert!(text.ends_with("--TESTBOUNDARY--\r\n"));
    }

    #[test]
    fn test_parse_whisper_response_and_merge_chunks() {
        // 1. verbose_json + 最小 0.2s 时长钳制
        let verbose = r#"{
            "text": "你好世界。",
            "segments": [
                { "start": 0.0, "end": 0.05, "text": "  你好  世界  " },
                { "start": 2.5, "end": 5.0, "text": "测试第二句" },
                { "start": 6.0, "end": 7.0, "text": "   " }
            ]
        }"#;
        let cues = parse_whisper_response_to_cues(verbose, None).expect("verbose parse");
        assert_eq!(cues.len(), 2);
        assert_eq!(cues[0].content, "你好 世界");
        assert!((cues[0].to - cues[0].from - 0.2).abs() < 1e-6);
        assert_eq!(cues[1].from, 2.5);

        // 2. 标准 SRT
        let srt = "1\n00:00:01,500 --> 00:00:04,200\n第一行字幕\n\n2\n00:01:02,000 --> 00:01:05,500\n第二行字幕\n";
        let srt_cues = parse_whisper_response_to_cues(srt, None).expect("srt parse");
        assert_eq!(srt_cues.len(), 2);
        assert!((srt_cues[0].from - 1.5).abs() < 1e-6);
        assert!((srt_cues[1].from - 62.0).abs() < 1e-6);

        // 3. 纯 JSON text 兜底估算时长
        let json_text = r#"{ "text": "第一句话在这里。第二句话紧接着！第三句结尾？" }"#;
        let est = parse_whisper_response_to_cues(json_text, Some(15.0)).expect("text fallback");
        assert_eq!(est.len(), 3);
        assert!(est[0].from < est[1].from && est[1].from < est[2].from);
        assert!((est[2].to - 15.0).abs() < 0.05);

        // 4. 分段偏移累加合并
        let merged = merge_chunk_cues(vec![
            (0.0, vec![SubtitleCueDto { from: 0.5, to: 2.0, content: "A".into() }]),
            (1200.5, vec![SubtitleCueDto { from: 1.0, to: 3.0, content: "B".into() }]),
        ]);
        assert_eq!(merged.len(), 2);
        assert!((merged[1].from - 1201.5).abs() < 1e-6);
        assert!((merged[1].to - 1203.5).abs() < 1e-6);

        // 5. ffmpeg duration 解析
        let stderr = "  Duration: 00:20:03.45, start: 0.000000, bitrate: 32 kb/s";
        let dur = parse_ffmpeg_duration_secs(stderr).expect("duration");
        assert!((dur - 1203.45).abs() < 0.01);
    }

    #[test]
    fn test_whisper_cache_roundtrip_and_clear() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "bilipure_whisper_cache_test_{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = fs::remove_dir_all(&tmp_dir);

        let sample = WhisperTranscriptResult {
            bvid: "BV1TestCache".to_string(),
            cid: 12345,
            model: "whisper-1".to_string(),
            language: "zh".to_string(),
            cues: vec![SubtitleCueDto {
                from: 0.0,
                to: 2.5,
                content: "缓存测试句".to_string(),
            }],
            updated_at: 1700000000,
            from_cache: false,
        };
        write_cached_transcript(&tmp_dir, &sample).expect("write cache");
        let loaded = read_cached_transcript(&tmp_dir, "BV1TestCache", 12345).expect("read cache");
        assert!(loaded.from_cache);
        assert_eq!(loaded.cues.len(), 1);
        assert_eq!(loaded.cues[0].content, "缓存测试句");

        clear_whisper_cache(&tmp_dir);
        assert!(read_cached_transcript(&tmp_dir, "BV1TestCache", 12345).is_none());
        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[tokio::test]
    async fn test_mock_whisper_http_verbose_and_srt_fallback() {
        let calls = Arc::new(AtomicUsize::new(0));
        let calls_ref = Arc::clone(&calls);

        let app = Router::new().route(
            "/v1/audio/transcriptions",
            post(move |body: Bytes| {
                let c = calls_ref.fetch_add(1, Ordering::SeqCst);
                async move {
                    let body_str = String::from_utf8_lossy(&body);
                    assert!(body_str.contains("name=\"file\""));
                    if c == 0 {
                        // 第一次请求返回 verbose_json 成功
                        (
                            StatusCode::OK,
                            r#"{"segments":[{"start":0.0,"end":2.0,"text":"Mock 第一句"}]}"#,
                        )
                            .into_response()
                    } else if c == 1 {
                        // 模拟上游不支持 verbose_json 返回 400
                        (StatusCode::BAD_REQUEST, "unsupported response_format").into_response()
                    } else {
                        // 降级 srt 重试成功
                        (
                            StatusCode::OK,
                            "1\n00:00:00,500 --> 00:00:02,500\nSRT 降级成功\n",
                        )
                            .into_response()
                    }
                }
            }),
        );

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let endpoint = format!("http://127.0.0.1:{port}/v1/audio/transcriptions");
        let client = build_ai_http_client(&endpoint, 10).expect("client");

        let cues1 = transcribe_bytes_via_endpoint(
            &client,
            &endpoint,
            "",
            "whisper-1",
            "auto",
            "audio.m4a",
            "audio/mp4",
            b"fake-audio",
            Some(5.0),
        )
        .await
        .expect("verbose success");
        assert_eq!(cues1[0].content, "Mock 第一句");

        let cues2 = transcribe_bytes_via_endpoint(
            &client,
            &endpoint,
            "",
            "whisper-1",
            "zh",
            "audio.m4a",
            "audio/mp4",
            b"fake-audio",
            Some(5.0),
        )
        .await
        .expect("srt fallback success");
        assert_eq!(cues2[0].content, "SRT 降级成功");
        assert_eq!(calls.load(Ordering::SeqCst), 3);
    }

    #[test]
    fn test_format_whisper_http_error() {
        let msg_404 = format_whisper_http_error(StatusCode::NOT_FOUND, "");
        assert!(msg_404.contains("WHISPER_UNSUPPORTED_ENDPOINT"));
        assert!(msg_404.contains("/audio/transcriptions"));
        assert!(msg_404.contains("设置 → AI 接口配置 → 语音转写"));

        let msg_500_empty = format_whisper_http_error(StatusCode::INTERNAL_SERVER_ERROR, "");
        assert_eq!(msg_500_empty, "语音转写接口返回错误 (500 Internal Server Error)");
        assert!(!msg_500_empty.ends_with(':') && !msg_500_empty.ends_with(": "));

        let msg_500_ws = format_whisper_http_error(StatusCode::INTERNAL_SERVER_ERROR, "   \n\t ");
        assert_eq!(msg_500_ws, "语音转写接口返回错误 (500 Internal Server Error)");

        let long_body = "错".repeat(300);
        let msg_500_long = format_whisper_http_error(StatusCode::INTERNAL_SERVER_ERROR, &long_body);
        let prefix = "语音转写接口返回错误 (500 Internal Server Error): ";
        assert!(msg_500_long.starts_with(prefix));
        assert_eq!(msg_500_long[prefix.len()..].chars().count(), 240);
    }

    #[test]
    fn test_in_flight_guard_and_temp_work_dir_cleanup_on_early_error() {
        let key = format!(
            "BV1GuardTest_{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let tmp_root = std::env::temp_dir().join(format!("bilipure_whisper_guard_{key}"));
        let _ = fs::remove_dir_all(&tmp_root);

        let mut created_dir: Option<PathBuf> = None;
        let run_result: Result<(), String> = (|| {
            let _guard = InFlightGuard::try_acquire(key.clone()).expect("first acquire ok");
            // 并发重入必须被拦截
            assert!(InFlightGuard::try_acquire(key.clone()).is_none());

            let work_dir = TempWorkDir::create(&tmp_root, "BV1GuardTest", 999)?;
            let chunk_file = work_dir.path.join("chunk_000.mp3");
            fs::write(&chunk_file, b"partial-audio").map_err(|e| e.to_string())?;
            assert!(chunk_file.exists());
            created_dir = Some(work_dir.path.clone());

            // 模拟分段转写中途报错早退
            Err("mock chunk failure".to_string())
        })();

        assert!(run_result.is_err());
        // 早退后 TempWorkDir 必须已清理
        let dir = created_dir.expect("created dir recorded");
        assert!(!dir.exists());
        // 早退后 InFlightGuard 必须已释放，可立即重新获取
        let reacquired = InFlightGuard::try_acquire(key.clone());
        assert!(reacquired.is_some());
        drop(reacquired);

        let _ = fs::remove_dir_all(&tmp_root);
    }
}
