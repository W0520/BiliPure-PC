use crate::bili_client::BiliClient;
use crate::danmaku::{self, DanmakuItem};
use crate::proxy::{ProxyServerInfo, DEFAULT_USER_AGENT};
use crate::storage::{AppStorage, DownloadTaskRecord};
use futures_util::StreamExt;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use tokio::fs::{self, OpenOptions};
use tokio::io::AsyncWriteExt;
use tokio::sync::{watch, Mutex, Notify, Semaphore};

const MAX_CONCURRENT_DOWNLOADS: usize = 3;
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// 生成下载任务 ID；纯音频模式附加 `_audio` 后缀避免与同视频 MP4 任务冲突
pub fn build_download_task_id(bvid: &str, cid: i64, qn: i64, audio_only: bool) -> String {
    if audio_only {
        format!("{bvid}_{cid}_{qn}_audio")
    } else {
        format!("{bvid}_{cid}_{qn}")
    }
}

/// 从任务 ID 解析画质 qn（兼容 `_audio` 后缀）
pub fn parse_qn_from_task_id(task_id: &str) -> i64 {
    let base = task_id.strip_suffix("_audio").unwrap_or(task_id);
    base.rsplit('_')
        .next()
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(80)
}

fn extract_stream_url(node: &serde_json::Value) -> Option<String> {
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

/// 从 DASH play_data 中选取最佳纯音频流 URL（优先级：flac > dolby > 最高码率 audio）
pub fn select_best_dash_audio_url(play_data: &serde_json::Value) -> Option<String> {
    // 1. FLAC 无损音轨（兼容对象或数组）
    if let Some(flac) = play_data.pointer("/dash/flac/audio") {
        let candidate = if let Some(arr) = flac.as_array() {
            arr.first()
        } else {
            Some(flac)
        };
        if let Some(url) = candidate.and_then(extract_stream_url) {
            return Some(url);
        }
    }

    // 2. Dolby 杜比音轨（兼容数组或对象）
    if let Some(dolby) = play_data.pointer("/dash/dolby/audio") {
        let candidate = if let Some(arr) = dolby.as_array() {
            arr.first()
        } else {
            Some(dolby)
        };
        if let Some(url) = candidate.and_then(extract_stream_url) {
            return Some(url);
        }
    }

    // 3. 普通 DASH 音轨，按 bandwidth 降序选取最高码率可用流
    play_data
        .pointer("/dash/audio")
        .and_then(|v| v.as_array())
        .and_then(|arr| {
            let mut candidates: Vec<(i64, String)> = arr
                .iter()
                .filter_map(|item| {
                    let url = extract_stream_url(item)?;
                    let bw = item.get("bandwidth").and_then(|x| x.as_i64()).unwrap_or(0);
                    Some((bw, url))
                })
                .collect();
            candidates.sort_by(|a, b| b.0.cmp(&a.0));
            candidates.into_iter().next().map(|(_, u)| u)
        })
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadsDiskUsageDto {
    pub total_bytes: u64,
    pub completed_count: usize,
}

/// 递归统计目录内普通文件总字节数（跳过符号链接防环路）
pub fn compute_dir_size_bytes(root: &Path) -> u64 {
    if !root.exists() {
        return 0;
    }
    let mut total: u64 = 0;
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(meta) = std::fs::symlink_metadata(&path) else {
                continue;
            };
            if meta.file_type().is_symlink() {
                continue;
            }
            if meta.is_dir() {
                stack.push(path);
            } else if meta.is_file() {
                total = total.saturating_add(meta.len());
            }
        }
    }
    total
}

/// 严格校验下载任务目录位于 `downloads_root` 内部，防止路径穿越与 UNC 网络路径
pub fn resolve_safe_download_dir(downloads_root: &Path, output_dir: &str) -> Result<PathBuf, String> {
    let trimmed = output_dir.trim();
    if trimmed.is_empty() {
        return Err("任务目录路径为空".to_string());
    }
    if trimmed.starts_with(r"\\") || trimmed.starts_with("//") {
        return Err("出于安全考虑，不允许打开 UNC 网络路径".to_string());
    }
    let canon_root = std::fs::canonicalize(downloads_root)
        .map_err(|e| format!("无法解析下载根目录: {e}"))?;
    let target = Path::new(trimmed);
    if !target.exists() || !target.is_dir() {
        return Err("任务下载目录不存在".to_string());
    }
    let canon_target = std::fs::canonicalize(target)
        .map_err(|e| format!("无法解析任务下载目录: {e}"))?;
    let target_lower = canon_target.to_string_lossy().to_ascii_lowercase();
    if target_lower.starts_with(r"\\?\unc\") {
        return Err("出于安全考虑，不允许打开 UNC 网络路径".to_string());
    }
    if canon_target == canon_root || !canon_target.starts_with(&canon_root) {
        return Err("安全拦截：任务目录不在离线下载根目录内".to_string());
    }
    Ok(canon_target)
}

struct RunningTaskEntry {
    generation: u64,
    cancel_tx: watch::Sender<bool>,
    deleted: Arc<AtomicBool>,
    finished: Arc<AtomicBool>,
    done_notify: Arc<Notify>,
}

pub struct DownloadManager {
    storage: Arc<AppStorage>,
    proxy: ProxyServerInfo,
    running_tasks: Arc<Mutex<HashMap<String, RunningTaskEntry>>>,
    /// 串行化单任务 start 临界区，防止同 task_id 极速连点并发覆盖取消句柄
    start_lock: Arc<Mutex<()>>,
    gen_seq: AtomicU64,
    concurrency_limit: Arc<Semaphore>,
    /// 专用长流式下载客户端（仅限 connect/read 超时，无总超时）
    stream_http: reqwest::Client,
    /// 专用直连回退客户端（.no_proxy()，同样仅限 connect/read 超时）
    direct_http: reqwest::Client,
}

impl DownloadManager {
    pub fn new(storage: Arc<AppStorage>, proxy: ProxyServerInfo) -> Self {
        let stream_http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .read_timeout(Duration::from_secs(30))
            .pool_max_idle_per_host(6)
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        let direct_http = build_direct_download_client().unwrap_or_else(|_| reqwest::Client::new());
        Self {
            storage,
            proxy,
            running_tasks: Arc::new(Mutex::new(HashMap::new())),
            start_lock: Arc::new(Mutex::new(())),
            gen_seq: AtomicU64::new(1),
            concurrency_limit: Arc::new(Semaphore::new(MAX_CONCURRENT_DOWNLOADS)),
            stream_http,
            direct_http,
        }
    }

    async fn cancel_and_wait_task(&self, task_id: &str, mark_deleted: bool) {
        let waiter = {
            let guard = self.running_tasks.lock().await;
            guard.get(task_id).map(|entry| {
                if mark_deleted {
                    entry.deleted.store(true, Ordering::SeqCst);
                }
                let _ = entry.cancel_tx.send(true);
                (Arc::clone(&entry.finished), Arc::clone(&entry.done_notify))
            })
        };
        if let Some((finished, notify)) = waiter {
            // 先注册 notified() 再复查 finished 原子标志，彻底消除 missed-wakeup 白等 5s 窗口
            let notified = notify.notified();
            if !finished.load(Ordering::SeqCst) {
                let _ = tokio::time::timeout(Duration::from_secs(5), notified).await;
            }
        }
    }

    /// 启动时将已完成的下载任务注册进本地媒体代理，支持离线播放
    pub async fn restore_completed_files(&self) {
        let tasks = self.storage.get_download_tasks().await;
        for t in tasks {
            if t.status == "completed" && !t.video_file_path.is_empty() {
                let p = PathBuf::from(&t.video_file_path);
                if p.exists() {
                    self.proxy.register_local_file(t.id.clone(), p).await;
                }
            }
        }
    }

    pub async fn start_task(
        &self,
        app: AppHandle,
        client: BiliClient,
        bvid: String,
        cid: i64,
        page: i32,
        title: String,
        part_title: String,
        cover_url: String,
        qn: i64,
        quality_label: String,
        audio_only: bool,
    ) -> Result<DownloadTaskRecord, String> {
        let task_id = build_download_task_id(&bvid, cid, qn, audio_only);
        let safe_bvid: String = bvid.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
        let dir_name = if audio_only {
            format!("{safe_bvid}_P{page}_{cid}_audio")
        } else {
            format!("{safe_bvid}_P{page}_{cid}")
        };
        let output_dir = self.storage.downloads_root().join(dir_name);
        fs::create_dir_all(&output_dir)
            .await
            .map_err(|e| format!("创建下载目录失败: {e}"))?;

        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);

        let media_filename = if audio_only { "audio.m4a" } else { "video.mp4" };

        let initial_record = DownloadTaskRecord {
            id: task_id.clone(),
            bvid: bvid.clone(),
            cid,
            page,
            title,
            part_title,
            cover_url: cover_url.clone(),
            quality_label,
            status: "downloading".to_string(),
            progress: 0.0,
            downloaded_bytes: 0,
            total_bytes: 0,
            speed_bytes_per_sec: 0,
            output_dir: output_dir.to_string_lossy().into_owned(),
            video_file_path: output_dir.join(media_filename).to_string_lossy().into_owned(),
            danmaku_xml_path: Some(output_dir.join("danmaku.xml").to_string_lossy().into_owned()),
            danmaku_ass_path: Some(output_dir.join("danmaku.ass").to_string_lossy().into_owned()),
            error_message: None,
            created_at: now,
            audio_only,
        };

        // 串行化「取消并等待旧同 ID 任务 -> upsert 记录 -> 插入 running_tasks」临界区
        let _start_guard = self.start_lock.lock().await;
        // 若同 task_id 仍有旧任务在运行，先发出取消信号并等待其释放文件句柄，避免并发写坏同一文件
        self.cancel_and_wait_task(&task_id, false).await;

        self.storage.upsert_download_task(initial_record.clone()).await?;
        let _ = app.emit("download-progress", initial_record.clone());

        let generation = self.gen_seq.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = watch::channel(false);
        let deleted = Arc::new(AtomicBool::new(false));
        let finished = Arc::new(AtomicBool::new(false));
        let done_notify = Arc::new(Notify::new());
        self.running_tasks.lock().await.insert(
            task_id.clone(),
            RunningTaskEntry {
                generation,
                cancel_tx: tx,
                deleted: Arc::clone(&deleted),
                finished: Arc::clone(&finished),
                done_notify: Arc::clone(&done_notify),
            },
        );

        let storage = Arc::clone(&self.storage);
        let proxy = self.proxy.clone();
        let tasks_map = Arc::clone(&self.running_tasks);
        let sem = Arc::clone(&self.concurrency_limit);
        let stream_http = self.stream_http.clone();
        let direct_http = self.direct_http.clone();
        let mut record = initial_record.clone();

        tokio::spawn(async move {
            let _permit = sem.acquire_owned().await.ok();
            // 排队等待信号量期间若已取消或删除，立即退出不再发起任何网络请求
            if deleted.load(Ordering::SeqCst) || *rx.borrow() {
                let mut guard = tasks_map.lock().await;
                if guard
                    .get(&record.id)
                    .is_some_and(|e| e.generation == generation)
                {
                    guard.remove(&record.id);
                }
                finished.store(true, Ordering::SeqCst);
                done_notify.notify_waiters();
                if !deleted.load(Ordering::SeqCst) {
                    record.status = "paused".to_string();
                    record.speed_bytes_per_sec = 0;
                    let _ = storage.upsert_download_task(record.clone()).await;
                    let _ = app.emit("download-progress", record);
                }
                return;
            }

            let result = execute_download(
                &app,
                &client,
                &stream_http,
                &direct_http,
                &storage,
                &proxy,
                &mut record,
                qn,
                &output_dir,
                rx,
            )
            .await;

            let is_deleted = deleted.load(Ordering::SeqCst);
            {
                let mut guard = tasks_map.lock().await;
                if guard
                    .get(&record.id)
                    .is_some_and(|e| e.generation == generation)
                {
                    guard.remove(&record.id);
                }
            }

            // 任务已被删除时严禁回写记录或广播事件，杜绝“诈尸”复活
            if is_deleted {
                finished.store(true, Ordering::SeqCst);
                done_notify.notify_waiters();
                return;
            }

            match result {
                Ok(paused) => {
                    if paused {
                        record.status = "paused".to_string();
                        record.speed_bytes_per_sec = 0;
                    } else {
                        record.status = "completed".to_string();
                        record.progress = 100.0;
                        record.speed_bytes_per_sec = 0;
                        proxy
                            .register_local_file(
                                record.id.clone(),
                                PathBuf::from(&record.video_file_path),
                            )
                            .await;
                    }
                }
                Err(err) => {
                    record.status = "failed".to_string();
                    record.speed_bytes_per_sec = 0;
                    record.error_message = Some(err);
                }
            }

            let _ = storage.upsert_download_task(record.clone()).await;
            let _ = app.emit("download-progress", record);
            finished.store(true, Ordering::SeqCst);
            done_notify.notify_waiters();
        });

        Ok(initial_record)
    }

    pub async fn pause_task(&self, app: AppHandle, task_id: &str) -> Result<(), String> {
        if let Some(entry) = self.running_tasks.lock().await.get(task_id) {
            let _ = entry.cancel_tx.send(true);
        }
        let mut tasks = self.storage.get_download_tasks().await;
        if let Some(t) = tasks.iter_mut().find(|x| x.id == task_id) {
            t.status = "paused".to_string();
            t.speed_bytes_per_sec = 0;
            let updated = t.clone();
            self.storage.upsert_download_task(updated.clone()).await?;
            let _ = app.emit("download-progress", updated);
        }
        Ok(())
    }

    pub async fn resume_task(&self, app: AppHandle, client: BiliClient, task_id: &str) -> Result<DownloadTaskRecord, String> {
        let tasks = self.storage.get_download_tasks().await;
        let existing = tasks
            .into_iter()
            .find(|t| t.id == task_id)
            .ok_or_else(|| "未找到下载任务".to_string())?;
        let qn = parse_qn_from_task_id(&existing.id);
        let audio_only = existing.audio_only || existing.id.ends_with("_audio");
        self.start_task(
            app,
            client,
            existing.bvid,
            existing.cid,
            existing.page,
            existing.title,
            existing.part_title,
            existing.cover_url,
            qn,
            existing.quality_label,
            audio_only,
        )
        .await
    }

    pub async fn open_task_dir(&self, task_id: &str) -> Result<(), String> {
        let tasks = self.storage.get_download_tasks().await;
        let task = tasks
            .into_iter()
            .find(|t| t.id == task_id)
            .ok_or_else(|| "未找到下载任务".to_string())?;
        let canon = resolve_safe_download_dir(&self.storage.downloads_root(), &task.output_dir)?;
        crate::ai_bridge::open_local_directory(&canon.to_string_lossy())
    }

    pub async fn delete_task(&self, task_id: &str, delete_files: bool) -> Result<(), String> {
        // 与 start_task 串行互斥，防止同毫秒并发重启与删除交错
        let _start_guard = self.start_lock.lock().await;
        self.cancel_and_wait_task(task_id, true).await;
        self.proxy.unregister_local_file(task_id).await;
        if let Some(removed) = self.storage.remove_download_task(task_id).await? {
            if delete_files && !removed.output_dir.is_empty() {
                let root = self.storage.downloads_root();
                if let Ok(canon_target) = resolve_safe_download_dir(&root, &removed.output_dir) {
                    let _ = fs::remove_dir_all(&canon_target).await;
                }
            }
        }
        Ok(())
    }

    pub async fn get_disk_usage(&self) -> Result<DownloadsDiskUsageDto, String> {
        let tasks = self.storage.get_download_tasks().await;
        let completed_count = tasks.iter().filter(|t| t.status == "completed").count();
        let root = self.storage.downloads_root();
        let total_bytes = tokio::task::spawn_blocking(move || compute_dir_size_bytes(&root))
            .await
            .map_err(|e| format!("统计离线缓存占用失败: {e}"))?;
        Ok(DownloadsDiskUsageDto {
            total_bytes,
            completed_count,
        })
    }

    pub async fn open_downloads_root_dir(&self) -> Result<(), String> {
        let root = self.storage.downloads_root();
        fs::create_dir_all(&root)
            .await
            .map_err(|e| format!("创建离线下载根目录失败: {e}"))?;
        crate::ai_bridge::open_local_directory(&root.to_string_lossy())
    }

    pub async fn pause_all_tasks(&self, app: AppHandle) -> Result<usize, String> {
        let tasks = self.storage.get_download_tasks().await;
        let mut paused_count = 0usize;
        for mut task in tasks {
            if task.status == "downloading" || task.status == "queued" {
                if let Some(entry) = self.running_tasks.lock().await.get(&task.id) {
                    let _ = entry.cancel_tx.send(true);
                }
                task.status = "paused".to_string();
                task.speed_bytes_per_sec = 0;
                self.storage.upsert_download_task(task.clone()).await?;
                let _ = app.emit("download-progress", task);
                paused_count += 1;
            }
        }
        Ok(paused_count)
    }

    pub async fn resume_all_tasks(
        &self,
        app: AppHandle,
        client: BiliClient,
    ) -> Result<Vec<DownloadTaskRecord>, String> {
        let tasks = self.storage.get_download_tasks().await;
        let mut resumed = Vec::new();
        for task in tasks {
            if task.status == "paused" || task.status == "failed" {
                if let Ok(record) = self.resume_task(app.clone(), client.clone(), &task.id).await {
                    resumed.push(record);
                }
            }
        }
        Ok(resumed)
    }

    pub async fn clear_completed_tasks(&self, delete_files: bool) -> Result<usize, String> {
        let tasks = self.storage.get_download_tasks().await;
        let root = self.storage.downloads_root();
        let mut ids_to_remove = Vec::new();
        for task in tasks {
            if task.status != "completed" {
                continue;
            }
            if delete_files && !task.output_dir.is_empty() {
                if let Ok(canon_target) = resolve_safe_download_dir(&root, &task.output_dir) {
                    let _ = fs::remove_dir_all(&canon_target).await;
                }
            }
            self.proxy.unregister_local_file(&task.id).await;
            ids_to_remove.push(task.id);
        }
        self.storage.remove_download_tasks_by_ids(&ids_to_remove).await
    }
}

fn new_ffmpeg_command() -> Command {
    let mut cmd = Command::new("ffmpeg");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegStatusDto {
    pub available: bool,
    pub version: Option<String>,
}

static FFMPEG_STATUS_CACHE: OnceLock<FfmpegStatusDto> = OnceLock::new();

fn parse_ffmpeg_version_line(stdout: &str) -> Option<String> {
    let first = stdout.lines().next()?.trim();
    if first.is_empty() {
        return None;
    }
    let cleaned = first
        .strip_prefix("ffmpeg version ")
        .unwrap_or(first)
        .split(" Copyright")
        .next()
        .unwrap_or(first)
        .trim();
    if cleaned.is_empty() {
        return None;
    }
    Some(cleaned.chars().take(64).collect())
}

/// 探测本机 ffmpeg 可用状态（附带 CREATE_NO_WINDOW 防闪黑框，最多等待 3 秒）
pub fn probe_ffmpeg_status_uncached() -> FfmpegStatusDto {
    let mut cmd = new_ffmpeg_command();
    cmd.arg("-version")
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    let Ok(mut child) = cmd.spawn() else {
        return FfmpegStatusDto {
            available: false,
            version: None,
        };
    };

    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return FfmpegStatusDto {
                        available: false,
                        version: None,
                    };
                }
                let mut stdout = String::new();
                if let Some(mut out) = child.stdout.take() {
                    use std::io::Read;
                    let _ = out.read_to_string(&mut stdout);
                }
                return FfmpegStatusDto {
                    available: true,
                    version: parse_ffmpeg_version_line(&stdout),
                };
            }
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return FfmpegStatusDto {
                        available: false,
                        version: None,
                    };
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return FfmpegStatusDto {
                    available: false,
                    version: None,
                };
            }
        }
    }
}

/// 带进程级缓存的 ffmpeg 状态检测
pub fn detect_ffmpeg_status() -> FfmpegStatusDto {
    FFMPEG_STATUS_CACHE
        .get_or_init(probe_ffmpeg_status_uncached)
        .clone()
}

fn has_ffmpeg() -> bool {
    detect_ffmpeg_status().available
}

fn build_direct_download_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .no_proxy()
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("初始化直连下载客户端失败: {e}"))
}

async fn send_download_request(
    http: &reqwest::Client,
    url: &str,
    existing_len: u64,
) -> Result<reqwest::Response, reqwest::Error> {
    let mut req = http
        .get(url)
        .header(reqwest::header::REFERER, "https://www.bilibili.com/")
        .header(reqwest::header::ORIGIN, "https://www.bilibili.com")
        .header(reqwest::header::USER_AGENT, DEFAULT_USER_AGENT);
    if existing_len > 0 {
        req = req.header(reqwest::header::RANGE, format!("bytes={existing_len}-"));
    }
    req.send().await
}

/// 从 HTTP Content-Range 响应头解析总字节数（支持 `bytes a-b/total` 和 `bytes */total`）
pub fn parse_content_range_total(header_val: &str) -> Option<u64> {
    let slash = header_val.rfind('/')?;
    let total_str = header_val[slash + 1..].trim();
    if total_str == "*" {
        return None;
    }
    total_str.parse::<u64>().ok()
}

async fn download_to_file(
    app: &AppHandle,
    stream_http: &reqwest::Client,
    direct_http: &reqwest::Client,
    storage: &AppStorage,
    record: &mut DownloadTaskRecord,
    url: &str,
    dest: &Path,
    mut cancel_rx: watch::Receiver<bool>,
    progress_offset: f64,
    progress_weight: f64,
) -> Result<bool, String> {
    let mut existing_len = fs::metadata(dest).await.map(|m| m.len()).unwrap_or(0);
    let mut resp = match send_download_request(stream_http, url, existing_len).await {
        Ok(r) => r,
        Err(e) if e.is_connect() || e.is_timeout() => send_download_request(direct_http, url, existing_len)
            .await
            .map_err(|e2| format!("下载请求失败: {e}；直连重试失败: {e2}"))?,
        Err(e) => return Err(format!("下载请求失败: {e}")),
    };

    let mut status = resp.status();
    if status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
        let remote_total = resp
            .headers()
            .get(reqwest::header::CONTENT_RANGE)
            .and_then(|v| v.to_str().ok())
            .and_then(parse_content_range_total);
        if let Some(total) = remote_total {
            if total > 0 && total == existing_len {
                record.total_bytes = total;
                record.downloaded_bytes = total;
                return Ok(false);
            }
        }
        // 本地断点长度与远端不一致或损坏，清零重下一次
        existing_len = 0;
        let _ = fs::remove_file(dest).await;
        resp = match send_download_request(stream_http, url, 0).await {
            Ok(r) => r,
            Err(e) if e.is_connect() || e.is_timeout() => send_download_request(direct_http, url, 0)
                .await
                .map_err(|e2| format!("重下请求失败: {e}；直连重试失败: {e2}"))?,
            Err(e) => return Err(format!("重下请求失败: {e}")),
        };
        status = resp.status();
    }
    if !status.is_success() && status != reqwest::StatusCode::PARTIAL_CONTENT {
        return Err(format!("下载流返回状态异常: {status}"));
    }

    let append_mode = status == reqwest::StatusCode::PARTIAL_CONTENT && existing_len > 0;
    let range_total = resp
        .headers()
        .get(reqwest::header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(parse_content_range_total);
    let content_len = resp.content_length().unwrap_or(0);
    let total_file_bytes = range_total.unwrap_or_else(|| {
        if append_mode {
            existing_len + content_len
        } else {
            content_len
        }
    });
    record.total_bytes = total_file_bytes;

    let mut file = if append_mode {
        OpenOptions::new()
            .create(true)
            .append(true)
            .open(dest)
            .await
            .map_err(|e| format!("追加打开文件失败: {e}"))?
    } else {
        OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(dest)
            .await
            .map_err(|e| format!("创建文件失败: {e}"))?
    };

    let mut downloaded = if append_mode { existing_len } else { 0 };
    let mut stream = resp.bytes_stream();
    let mut last_tick = Instant::now();
    let mut bytes_since_tick = 0u64;

    loop {
        if *cancel_rx.borrow() {
            file.flush().await.ok();
            return Ok(true);
        }

        tokio::select! {
            _ = cancel_rx.changed() => {
                if *cancel_rx.borrow() {
                    file.flush().await.ok();
                    return Ok(true);
                }
            }
            chunk_opt = stream.next() => {
                let Some(chunk_res) = chunk_opt else {
                    break;
                };
                let chunk = chunk_res.map_err(|e| format!("读取下载流出错: {e}"))?;
                file.write_all(&chunk).await.map_err(|e| format!("写入磁盘失败: {e}"))?;
                downloaded += chunk.len() as u64;
                bytes_since_tick += chunk.len() as u64;

                let elapsed = last_tick.elapsed().as_secs_f64();
                if elapsed >= 0.35 {
                    record.downloaded_bytes = downloaded;
                    record.speed_bytes_per_sec = (bytes_since_tick as f64 / elapsed) as u64;
                    if total_file_bytes > 0 {
                        record.progress = (progress_offset + (downloaded as f64 / total_file_bytes as f64) * progress_weight).min(99.0);
                    }
                    let _ = storage.upsert_download_task(record.clone()).await;
                    let _ = app.emit("download-progress", record.clone());
                    last_tick = Instant::now();
                    bytes_since_tick = 0;
                }
            }
        }
    }

    file.flush().await.ok();
    record.downloaded_bytes = downloaded;
    Ok(false)
}

fn format_ass_time(secs: f64) -> String {
    let total_cs = (secs.max(0.0) * 100.0).round() as u64;
    let cs = total_cs % 100;
    let s = (total_cs / 100) % 60;
    let m = (total_cs / 6000) % 60;
    let h = total_cs / 360000;
    format!("{h}:{m:02}:{s:02}.{cs:02}")
}

fn generate_ass_from_danmaku(items: &[DanmakuItem], title: &str) -> String {
    let mut out = format!(
        "[Script Info]\nTitle: {title}\nScriptType: v4.00+\nPlayResX: 1920\nPlayResY: 1080\n\n\
         [V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n\
         Style: Default,Microsoft YaHei,42,&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,2,0,2,20,20,20,1\n\n\
         [Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    );

    let mut lane_end = vec![0.0f64; 14];
    for dm in items {
        let start = dm.time;
        let end = start + if dm.mode == 4 || dm.mode == 5 { 4.0 } else { 7.5 };
        let bgr = format!(
            "{:02X}{:02X}{:02X}",
            dm.color & 0xFF,
            (dm.color >> 8) & 0xFF,
            (dm.color >> 16) & 0xFF
        );

        let mut lane = 0usize;
        for (i, &t_end) in lane_end.iter().enumerate() {
            if start >= t_end - 1.5 {
                lane = i;
                break;
            }
            lane = (i + 1) % lane_end.len();
        }
        lane_end[lane] = end;
        let y = 50 + lane * 48;

        let effect = if dm.mode == 5 {
            format!("{{\\an8\\pos(960,{y})\\c&H{bgr}&}}")
        } else if dm.mode == 4 {
            format!("{{\\an2\\pos(960,{})\\c&H{bgr}&}}", 1020 - lane * 48)
        } else {
            format!("{{\\move(2100,{y},-350,{y})\\c&H{bgr}&}}")
        };
        let safe_text = dm.content.replace('\n', " ").replace('{', "(").replace('}', ")");
        out.push_str(&format!(
            "Dialogue: 0,{},{},Default,,0,0,0,,{}{}\n",
            format_ass_time(start),
            format_ass_time(end),
            effect,
            safe_text
        ));
    }
    out
}

async fn execute_download(
    app: &AppHandle,
    client: &BiliClient,
    stream_http: &reqwest::Client,
    direct_http: &reqwest::Client,
    storage: &AppStorage,
    _proxy: &ProxyServerInfo,
    record: &mut DownloadTaskRecord,
    qn: i64,
    output_dir: &Path,
    mut cancel_rx: watch::Receiver<bool>,
) -> Result<bool, String> {
    // 1. 同步下载封面与弹幕（XML + ASS）
    if !record.cover_url.is_empty() {
        let cover_url = crate::bili_client::upgrade_url_str_to_https(&record.cover_url);
        let cover_dest = output_dir.join("cover.jpg");
        if let Ok(resp) = stream_http
            .get(&cover_url)
            .header(reqwest::header::REFERER, "https://www.bilibili.com/")
            .header(reqwest::header::USER_AGENT, DEFAULT_USER_AGENT)
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(bytes) = resp.bytes().await {
                    let _ = fs::write(&cover_dest, &bytes).await;
                }
            }
        }
    }

    if let Ok(xml_resp) = stream_http
        .get(format!("https://comment.bilibili.com/{}.xml", record.cid))
        .header(reqwest::header::REFERER, "https://www.bilibili.com/")
        .header(reqwest::header::USER_AGENT, DEFAULT_USER_AGENT)
        .send()
        .await
    {
        if xml_resp.status().is_success() {
            if let Ok(xml_bytes) = xml_resp.bytes().await {
                let xml_path = output_dir.join("danmaku.xml");
                let _ = fs::write(&xml_path, &xml_bytes).await;
                if let Ok(dms) = danmaku::decode_dm_xml(&xml_bytes) {
                    let ass_text = generate_ass_from_danmaku(&dms, &record.title);
                    let _ = fs::write(output_dir.join("danmaku.ass"), ass_text.as_bytes()).await;
                }
            }
        }
    }

    // 2. 获取播放地址
    let play_data = client.get_play_url(&record.bvid, record.cid, qn).await?;

    // 纯音频模式：免 FFmpeg 直接下载 DASH 音频流并落盘为 audio.m4a
    if record.audio_only {
        let audio_url_raw = select_best_dash_audio_url(&play_data)
            .ok_or_else(|| "未找到可用的 DASH 纯音频流".to_string())?;
        let upgraded_audio_url = crate::bili_client::upgrade_url_str_to_https(&audio_url_raw);
        let out_m4a = output_dir.join("audio.m4a");
        return download_to_file(
            app,
            stream_http,
            direct_http,
            storage,
            record,
            &upgraded_audio_url,
            &out_m4a,
            cancel_rx,
            0.0,
            99.0,
        )
        .await;
    }

    // 完整视频模式：若系统有 ffmpeg 优先下载最高清 DASH 音视频并混流；否则下载可直接播放的 MP4 直链
    let ffmpeg_ok = has_ffmpeg();

    let dash_video = play_data
        .pointer("/dash/video")
        .and_then(|v| v.as_array())
        .and_then(|arr| {
            arr.iter()
                .find(|v| v.get("id").and_then(|x| x.as_i64()) == Some(qn))
                .or_else(|| arr.first())
        });
    let dash_audio = play_data
        .pointer("/dash/audio")
        .and_then(|v| v.as_array())
        .and_then(|arr| arr.first());

    if ffmpeg_ok && dash_video.is_some() && dash_audio.is_some() {
        let v_url_raw = dash_video
            .and_then(|v| v.get("baseUrl").or_else(|| v.get("base_url")).and_then(|s| s.as_str()))
            .ok_or_else(|| "缺少 DASH 视频流地址".to_string())?;
        let a_url_raw = dash_audio
            .and_then(|a| a.get("baseUrl").or_else(|| a.get("base_url")).and_then(|s| s.as_str()))
            .ok_or_else(|| "缺少 DASH 音频流地址".to_string())?;
        let v_url = crate::bili_client::upgrade_url_str_to_https(v_url_raw);
        let a_url = crate::bili_client::upgrade_url_str_to_https(a_url_raw);

        let v_part = output_dir.join("video_part.m4s");
        let a_part = output_dir.join("audio_part.m4s");

        if download_to_file(app, stream_http, direct_http, storage, record, &v_url, &v_part, cancel_rx.clone(), 0.0, 80.0).await? {
            return Ok(true);
        }
        if download_to_file(app, stream_http, direct_http, storage, record, &a_url, &a_part, cancel_rx.clone(), 80.0, 15.0).await? {
            return Ok(true);
        }

        record.status = "muxing".to_string();
        record.progress = 96.0;
        let _ = storage.upsert_download_task(record.clone()).await;
        let _ = app.emit("download-progress", record.clone());

        let out_mp4 = output_dir.join("video.mp4");
        let mut cmd = tokio::process::Command::new("ffmpeg");
        #[cfg(target_os = "windows")]
        {
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        cmd.args([
            "-y",
            "-i",
            &v_part.to_string_lossy(),
            "-i",
            &a_part.to_string_lossy(),
            "-c",
            "copy",
            &out_mp4.to_string_lossy(),
        ])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("调用 ffmpeg 混流失败: {e}"))?;

        let status = tokio::select! {
            wait_res = child.wait() => {
                wait_res.map_err(|e| format!("等待 ffmpeg 混流失败: {e}"))?
            }
            _ = cancel_rx.changed() => {
                let _ = child.kill().await;
                let _ = fs::remove_file(&out_mp4).await;
                return Ok(true);
            }
            _ = tokio::time::sleep(Duration::from_secs(300)) => {
                let _ = child.kill().await;
                let _ = fs::remove_file(&out_mp4).await;
                return Err("ffmpeg 混流超时（超过 300 秒）".to_string());
            }
        };

        if !status.success() {
            let _ = fs::remove_file(&out_mp4).await;
            return Err("ffmpeg 混流失败".to_string());
        }
        let _ = fs::remove_file(&v_part).await;
        let _ = fs::remove_file(&a_part).await;
        return Ok(false);
    }

    // 回退单文件 MP4 下载（无需 ffmpeg 即可直接离线播放）
    let mp4_url = play_data
        .pointer("/fallback_durl/0/url")
        .or_else(|| play_data.pointer("/durl/0/url"))
        .and_then(|v| v.as_str())
        .map(str::to_string);

    let url = if let Some(u) = mp4_url {
        u
    } else {
        // 再次强制请求 fnval=1 单文件 MP4
        let mp4_data = client.get_play_url_mp4(&record.bvid, record.cid, qn).await?;
        mp4_data
            .pointer("/durl/0/url")
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .ok_or_else(|| "未找到可离线下载的 MP4 视频流".to_string())?
    };

    let out_mp4 = output_dir.join("video.mp4");
    let upgraded_url = crate::bili_client::upgrade_url_str_to_https(&url);
    download_to_file(app, stream_http, direct_http, storage, record, &upgraded_url, &out_mp4, cancel_rx, 0.0, 99.0).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn test_audio_only_task_id_and_qn_parsing() {
        let video_id = build_download_task_id("BV1Q5411W7Zk", 9988, 80, false);
        let audio_id = build_download_task_id("BV1Q5411W7Zk", 9988, 80, true);
        assert_eq!(video_id, "BV1Q5411W7Zk_9988_80");
        assert_eq!(audio_id, "BV1Q5411W7Zk_9988_80_audio");
        assert_ne!(video_id, audio_id);

        assert_eq!(parse_qn_from_task_id(&video_id), 80);
        assert_eq!(parse_qn_from_task_id(&audio_id), 80);
        assert_eq!(parse_qn_from_task_id("BV1abc_12_116_audio"), 116);
        assert_eq!(parse_qn_from_task_id("invalid"), 80);
    }

    #[test]
    fn test_select_best_dash_audio_url_priority() {
        let with_flac = json!({
            "dash": {
                "flac": { "audio": { "baseUrl": "https://cdn.example/flac.m4s" } },
                "dolby": { "audio": [{ "baseUrl": "https://cdn.example/dolby.m4s" }] },
                "audio": [
                    { "bandwidth": 64000, "baseUrl": "https://cdn.example/low.m4s" },
                    { "bandwidth": 192000, "baseUrl": "https://cdn.example/high.m4s" }
                ]
            }
        });
        assert_eq!(
            select_best_dash_audio_url(&with_flac).as_deref(),
            Some("https://cdn.example/flac.m4s")
        );

        let with_dolby = json!({
            "dash": {
                "dolby": { "audio": [{ "base_url": "https://cdn.example/dolby.m4s" }] },
                "audio": [
                    { "bandwidth": 192000, "baseUrl": "https://cdn.example/high.m4s" }
                ]
            }
        });
        assert_eq!(
            select_best_dash_audio_url(&with_dolby).as_deref(),
            Some("https://cdn.example/dolby.m4s")
        );

        let normal_only = json!({
            "dash": {
                "audio": [
                    { "bandwidth": 64000, "baseUrl": "https://cdn.example/low.m4s" },
                    { "bandwidth": 192000, "backupUrl": ["https://cdn.example/high_backup.m4s"] },
                    { "bandwidth": 128000, "baseUrl": "https://cdn.example/mid.m4s" }
                ]
            }
        });
        assert_eq!(
            select_best_dash_audio_url(&normal_only).as_deref(),
            Some("https://cdn.example/high_backup.m4s")
        );

        let empty = json!({ "dash": { "audio": [] } });
        assert_eq!(select_best_dash_audio_url(&empty), None);
    }

    #[test]
    fn test_resolve_safe_download_dir_security() {
        let base = std::env::temp_dir().join(format!(
            "bilipure_downloader_dir_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let root = base.join("downloads");
        let valid_child = root.join("BV1Test_P1_123_audio");
        let outside = base.join("outside");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&valid_child).unwrap();
        std::fs::create_dir_all(&outside).unwrap();

        // 合法子目录放行
        assert!(resolve_safe_download_dir(&root, &valid_child.to_string_lossy()).is_ok());

        // 根目录本身拒绝
        assert!(resolve_safe_download_dir(&root, &root.to_string_lossy()).is_err());

        // 外部目录拒绝
        assert!(resolve_safe_download_dir(&root, &outside.to_string_lossy()).is_err());

        // 路径穿越拒绝
        let traversal = root.join("..").join("outside");
        assert!(resolve_safe_download_dir(&root, &traversal.to_string_lossy()).is_err());

        // 不存在目录拒绝
        let missing = root.join("does_not_exist");
        assert!(resolve_safe_download_dir(&root, &missing.to_string_lossy()).is_err());

        // UNC 路径拒绝
        assert!(resolve_safe_download_dir(&root, r"\\server\share\evil").is_err());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn test_compute_dir_size_bytes() {
        let base = std::env::temp_dir().join(format!(
            "bilipure_dir_size_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = std::fs::remove_dir_all(&base);
        assert_eq!(compute_dir_size_bytes(&base), 0);

        let sub = base.join("task_a");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(base.join("root.bin"), vec![1u8; 100]).unwrap();
        std::fs::write(sub.join("video.mp4"), vec![2u8; 250]).unwrap();
        assert_eq!(compute_dir_size_bytes(&base), 350);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn test_clear_completed_tasks_safe_boundary() {
        let base = std::env::temp_dir().join(format!(
            "bilipure_clear_completed_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = std::fs::remove_dir_all(&base);
        let app_dir = base.join("app");
        let outside_dir = base.join("outside_keep");
        std::fs::create_dir_all(&outside_dir).unwrap();
        std::fs::write(outside_dir.join("keep.txt"), b"safe").unwrap();

        let storage = Arc::new(AppStorage::load_or_init(app_dir.clone()).unwrap());
        let root = storage.downloads_root();
        let safe_done_keep = root.join("BV1Keep_P1_1");
        let safe_done_del = root.join("BV1Del_P1_2");
        let safe_paused = root.join("BV1Pause_P1_3");
        std::fs::create_dir_all(&safe_done_keep).unwrap();
        std::fs::create_dir_all(&safe_done_del).unwrap();
        std::fs::create_dir_all(&safe_paused).unwrap();
        std::fs::write(safe_done_keep.join("video.mp4"), vec![0u8; 64]).unwrap();
        std::fs::write(safe_done_del.join("video.mp4"), vec![0u8; 128]).unwrap();

        let proxy = ProxyServerInfo {
            port: 0,
            token: "test".to_string(),
            started: false,
            stream_hosts: Arc::new(tokio::sync::RwLock::new(
                crate::proxy::BoundedHostSet::default(),
            )),
            asset_hosts: Arc::new(tokio::sync::RwLock::new(
                crate::proxy::BoundedHostSet::default(),
            )),
            local_files: Arc::new(tokio::sync::RwLock::new(HashMap::new())),
        };
        let mgr = DownloadManager::new(Arc::clone(&storage), proxy);
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let make_rec = |id: &str, status: &str, dir: &Path| DownloadTaskRecord {
                id: id.to_string(),
                bvid: "BV1Test".to_string(),
                cid: 1,
                page: 1,
                title: id.to_string(),
                part_title: "P1".to_string(),
                cover_url: String::new(),
                quality_label: "1080P".to_string(),
                status: status.to_string(),
                progress: if status == "completed" { 100.0 } else { 20.0 },
                downloaded_bytes: 0,
                total_bytes: 0,
                speed_bytes_per_sec: 0,
                output_dir: dir.to_string_lossy().into_owned(),
                video_file_path: dir.join("video.mp4").to_string_lossy().into_owned(),
                danmaku_xml_path: None,
                danmaku_ass_path: None,
                error_message: None,
                created_at: 1700000000,
                audio_only: false,
            };

            // 1. 仅清除记录（保留文件）
            storage
                .upsert_download_task(make_rec("t_keep", "completed", &safe_done_keep))
                .await
                .unwrap();
            storage
                .upsert_download_task(make_rec("t_paused", "paused", &safe_paused))
                .await
                .unwrap();
            let usage = mgr.get_disk_usage().await.unwrap();
            assert_eq!(usage.completed_count, 1);
            assert_eq!(usage.total_bytes, 192);

            let removed_keep = mgr.clear_completed_tasks(false).await.unwrap();
            assert_eq!(removed_keep, 1);
            assert!(safe_done_keep.exists());
            assert_eq!(storage.get_download_tasks().await.len(), 1);

            // 2. 清除记录并删除文件（越界目录必须被拦截保留）
            storage
                .upsert_download_task(make_rec("t_del", "completed", &safe_done_del))
                .await
                .unwrap();
            storage
                .upsert_download_task(make_rec("t_escape", "completed", &outside_dir))
                .await
                .unwrap();
            let removed_del = mgr.clear_completed_tasks(true).await.unwrap();
            assert_eq!(removed_del, 2);
            assert!(!safe_done_del.exists());
            assert!(outside_dir.exists());
            assert!(outside_dir.join("keep.txt").exists());
            assert!(safe_paused.exists());
            let remaining = storage.get_download_tasks().await;
            assert_eq!(remaining.len(), 1);
            assert_eq!(remaining[0].id, "t_paused");
        });

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn test_parse_content_range_total() {
        assert_eq!(parse_content_range_total("bytes 0-99/1024"), Some(1024));
        assert_eq!(parse_content_range_total("bytes */4096"), Some(4096));
        assert_eq!(parse_content_range_total("bytes 0-99/*"), None);
        assert_eq!(parse_content_range_total("invalid"), None);
    }
}
