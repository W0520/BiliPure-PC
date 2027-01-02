use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, AtomicU8, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::{Mutex, RwLock};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CookieStoreData {
    pub cookies: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WindowBounds {
    pub width: u32,
    pub height: u32,
    pub x: Option<i32>,
    pub y: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub theme: String,                  // "light" | "dark"
    pub close_behavior: String,         // "tray" | "exit"
    pub default_quality: i64,           // 120=4K, 116=1080P60, 112=1080P+, 80=1080P, 64=720P
    pub codec_preference: String,       // "avc" | "hevc" | "av1"
    pub audio_quality_preference: String, // "auto" | "high" | "normal"
    pub playback_rate: f64,             // 记忆上次倍速 0.5 ~ 3.0
    pub hold_speed: f64,                // 2.0 | 3.0
    pub auto_resume: bool,              // 自动续播
    pub auto_play_next: bool,           // 分 P 自动连播
    pub loop_play: bool,                // 洗脑循环
    pub hover_preview: bool,            // 首页封面悬停预览
    pub sync_cloud_history: bool,       // 播放进度同步上报 B 站历史（默认关闭）
    pub skip_intro_outro: bool,         // 自动跳过片头片尾
    pub global_shortcuts_enabled: bool, // 全局/播放器快捷键开关
    pub sponsor_block_enabled: bool,    // 空降助手开关
    pub sponsor_block_auto_skip: bool,  // 自动跳过开关
    pub sponsor_categories: Vec<String>,
    pub sponsor_auto_skip_categories: Vec<String>,
    pub sponsor_skip_count: u64,        // 累计跳过恰饭次数
    pub sponsor_server_url: String,     // SponsorBlock 服务端地址
    #[serde(default)]
    pub sponsor_defaults_migrated: bool,
    #[serde(default)]
    pub sponsor_v2_migrated: bool,
    #[serde(default)]
    pub sponsor_debug_log: bool,
    pub danmaku_airdrop_mode: String,   // "prompt" | "auto" | "off"
    pub danmaku_complement_enabled: bool, // 双引擎互补
    pub atmosphere_sponsor_mode: String, // "prompt" | "auto" | "off"（恰饭氛围 + 章节边界）
    pub ai_sponsor_enabled: bool,        // AI 智能识广开关
    pub ai_sponsor_mode: String,         // "auto" | "prompt"
    pub ai_sponsor_model: String,        // AI 识广独立模型名
    pub focus_mode: bool,               // 专注学习模式
    pub window_bounds: Option<WindowBounds>,
    pub mock_mode: bool,
    pub ai_inbox_dir: String,
    pub ai_target_client: String, // "local" | "codex" | "claude-code" | "gemini-cli" | "antigravity" | "dsh" | "cursor" | "windsurf" | "cline" | "custom"
    #[serde(default)]
    pub ai_custom_client_name: String,
    pub ai_default_mode: String,  // "summary" | "meme" | "segment"
    #[serde(default = "default_auto_mini_on_tab_leave")]
    pub auto_mini_on_tab_leave: String, // "playing" | "always" | "off"
    #[serde(default = "default_accent_theme")]
    pub accent_theme: String, // "sakura-pink" | "crimson-red" | ... (10 RGB presets)
    #[serde(default = "default_auto_check_update")]
    pub auto_check_update: bool, // 每次启动时轻量自动检查更新（仅提示，默认开启）
    #[serde(default = "default_clipboard_link_detect")]
    pub clipboard_link_detect: bool, // 切回窗口自动识别剪贴板 B 站链接（默认开启）
    #[serde(default = "default_ai_companion_enabled")]
    pub ai_companion_enabled: bool, // 应用内 AI 伴读独立开关（防误触烧 Token，默认开启）
    #[serde(default = "default_volume")]
    pub volume: f64, // 播放器基础音量 0.0 ~ 1.0
    #[serde(default)]
    pub muted: bool, // 播放器静音状态
    #[serde(default)]
    pub bangumi_skip_intro_sec: u32, // 番剧自动跳过片头秒数（0..=300）
    #[serde(default)]
    pub bangumi_skip_outro_sec: u32, // 番剧自动跳过片尾秒数（0..=300）
    pub subtitle_translate_base_url: String,
    pub subtitle_translate_api_key: String,
    pub subtitle_translate_model: String,
    #[serde(default)]
    pub whisper_base_url: String,
    #[serde(default)]
    pub whisper_api_key: String,
    #[serde(default = "default_whisper_model")]
    pub whisper_model: String,
    #[serde(default = "default_whisper_language")]
    pub whisper_language: String,
    #[serde(default)]
    pub disable_hardware_acceleration: bool, // 兼容渲染模式：禁用 WebView2 GPU 硬件加速（重启生效）
}

fn default_whisper_model() -> String {
    "whisper-1".to_string()
}

fn default_whisper_language() -> String {
    "auto".to_string()
}

pub(crate) fn normalize_whisper_language(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "zh" | "zh-cn" | "zh-hans" | "zh-tw" | "zh-hant" => "zh",
        "en" | "en-us" | "en-gb" => "en",
        "ja" | "jp" | "ja-jp" => "ja",
        _ => "auto",
    }
}

pub(crate) fn normalize_whisper_model(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        default_whisper_model()
    } else {
        trimmed.to_string()
    }
}

fn default_auto_mini_on_tab_leave() -> String {
    "playing".to_string()
}

fn default_accent_theme() -> String {
    "sakura-pink".to_string()
}

fn default_auto_check_update() -> bool {
    true
}

fn default_clipboard_link_detect() -> bool {
    true
}

fn default_ai_companion_enabled() -> bool {
    true
}

fn default_volume() -> f64 {
    0.8
}

pub const MAX_BANGUMI_SKIP_SEC: u32 = 300;

pub(crate) fn clamp_bangumi_skip_sec(v: u32) -> u32 {
    v.min(MAX_BANGUMI_SKIP_SEC)
}

pub(crate) fn clamp_volume(v: f64) -> f64 {
    if v.is_finite() {
        v.clamp(0.0, 1.0)
    } else {
        default_volume()
    }
}

fn normalize_accent_theme_str(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "sakura-pink" | "sakura" | "pink" => "sakura-pink",
        "crimson-red" | "red" => "crimson-red",
        "flame-orange" | "orange" => "flame-orange",
        "amber-yellow" | "amber" | "amber-gold" | "gold" => "amber-yellow",
        "emerald-green" | "green" => "emerald-green",
        "prism-cyan" | "prism" | "cyan" => "prism-cyan",
        "sky-blue" | "blue" => "sky-blue",
        "indigo-blue" | "indigo" => "indigo-blue",
        "aurora-purple" | "aurora" | "purple" => "aurora-purple",
        "neon-magenta" | "magenta" => "neon-magenta",
        _ => "sakura-pink",
    }
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: "light".to_string(),
            close_behavior: "tray".to_string(),
            default_quality: 80,
            codec_preference: "avc".to_string(),
            audio_quality_preference: "auto".to_string(),
            playback_rate: 1.0,
            hold_speed: 2.0,
            auto_resume: true,
            auto_play_next: true,
            loop_play: false,
            hover_preview: true,
            sync_cloud_history: false,
            skip_intro_outro: false,
            global_shortcuts_enabled: true,
            sponsor_block_enabled: true,
            sponsor_block_auto_skip: true,
            sponsor_categories: vec![
                "sponsor".to_string(),
                "selfpromo".to_string(),
                "interaction".to_string(),
                "intro".to_string(),
                "outro".to_string(),
            ],
            sponsor_auto_skip_categories: vec!["sponsor".to_string()],
            sponsor_skip_count: 0,
            sponsor_server_url: "https://bsbsb.top".to_string(),
            sponsor_defaults_migrated: true,
            sponsor_v2_migrated: true,
            sponsor_debug_log: false,
            danmaku_airdrop_mode: "auto".to_string(),
            danmaku_complement_enabled: true,
            atmosphere_sponsor_mode: "prompt".to_string(),
            ai_sponsor_enabled: true,
            ai_sponsor_mode: "auto".to_string(),
            ai_sponsor_model: "deepseek-v4.1-flash-1214".to_string(),
            focus_mode: false,
            window_bounds: None,
            mock_mode: false,
            ai_inbox_dir: String::new(),
            ai_target_client: "local".to_string(),
            ai_custom_client_name: String::new(),
            ai_default_mode: "summary".to_string(),
            auto_mini_on_tab_leave: default_auto_mini_on_tab_leave(),
            accent_theme: default_accent_theme(),
            auto_check_update: default_auto_check_update(),
            clipboard_link_detect: default_clipboard_link_detect(),
            ai_companion_enabled: default_ai_companion_enabled(),
            volume: default_volume(),
            muted: false,
            bangumi_skip_intro_sec: 0,
            bangumi_skip_outro_sec: 0,
            subtitle_translate_base_url: "https://api.deepseek.com/v1".to_string(),
            subtitle_translate_api_key: String::new(),
            subtitle_translate_model: "deepseek-chat".to_string(),
            whisper_base_url: String::new(),
            whisper_api_key: String::new(),
            whisper_model: default_whisper_model(),
            whisper_language: default_whisper_language(),
            disable_hardware_acceleration: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SubtitleConfig {
    pub enabled: bool,
    pub dual_mode: bool,
    pub primary_lang: String,
    pub secondary_lang: String,
    pub font_scale: f64,
    pub bg_opacity: f64,
    pub text_stroke: bool,
    pub pos_x: f64,
    pub pos_y: f64,
}

impl Default for SubtitleConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            dual_mode: false,
            primary_lang: "zh".to_string(),
            secondary_lang: "en".to_string(),
            font_scale: 1.0,
            bg_opacity: 0.65,
            text_stroke: true,
            pos_x: 50.0,
            pos_y: 82.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalVideoItem {
    pub bvid: String,
    pub aid: Option<i64>,
    pub title: String,
    pub pic: String,
    pub owner_name: String,
    pub owner_mid: Option<i64>,
    pub duration: Option<i64>,
    pub cid: Option<i64>,
    pub page: Option<i32>,
    #[serde(default)]
    pub view: Option<i64>,
    #[serde(default)]
    pub danmaku: Option<i64>,
    pub added_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalFavFolder {
    pub id: String,
    pub title: String,
    pub created_at: u64,
    pub items: Vec<LocalVideoItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchProgressEntry {
    pub bvid: String,
    pub cid: i64,
    pub page: i32,
    pub time: f64,
    pub duration: f64,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DanmakuConfig {
    pub enabled: bool,
    pub opacity: f64,
    pub font_scale: f64,
    pub area_ratio: f64, // 0.1 | 0.25 | 0.5 | 0.75 | 1.0
    pub speed: f64,      // 0.75 | 1.0 | 1.25
    pub block_top: bool,
    pub block_bottom: bool,
    pub block_scroll: bool,
    pub block_color: bool,
    pub block_large_font: bool,
    pub prevent_mask: bool,
    pub protect_subtitle: bool,
    pub subtitle_safe_bottom_ratio: f64,
    pub max_on_screen: usize,
    pub merge_similar: bool,
}

impl Default for DanmakuConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            opacity: 0.85,
            font_scale: 1.0,
            area_ratio: 0.5,
            speed: 1.0,
            block_top: false,
            block_bottom: false,
            block_scroll: false,
            block_color: false,
            block_large_font: false,
            prevent_mask: false,
            protect_subtitle: true,
            subtitle_safe_bottom_ratio: 0.20,
            max_on_screen: 60,
            merge_similar: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ContentFilterConfig {
    pub enabled: bool,
    pub title_rules: Vec<String>,
    pub min_duration_sec: u64,
    pub max_duration_sec: u64,
    pub show_filtered_notice: bool,
}

impl Default for ContentFilterConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            title_rules: Vec::new(),
            min_duration_sec: 0,
            max_duration_sec: 0,
            show_filtered_notice: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockedUpRecord {
    pub mid: i64,
    pub name: String,
    pub added_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportedVideoRecord {
    pub bvid: String,
    pub title: String,
    pub reason: String,
    pub detail: String,
    pub reported_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadTaskRecord {
    pub id: String,
    pub bvid: String,
    pub cid: i64,
    pub page: i32,
    pub title: String,
    pub part_title: String,
    pub cover_url: String,
    pub quality_label: String,
    pub status: String, // "queued" | "downloading" | "paused" | "muxing" | "completed" | "failed"
    pub progress: f64,  // 0.0 .. 100.0
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub speed_bytes_per_sec: u64,
    pub output_dir: String,
    pub video_file_path: String,
    pub danmaku_xml_path: Option<String>,
    pub danmaku_ass_path: Option<String>,
    pub error_message: Option<String>,
    pub created_at: u64,
    #[serde(default)]
    pub audio_only: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CustomShortcutItem {
    pub id: String,
    pub label: String,
    pub icon: String,
    pub target_type: String,
    pub target_value: String,
    pub hotkey: String,
    pub open_in_new_tab: bool,
    pub enabled: bool,
}

impl Default for CustomShortcutItem {
    fn default() -> Self {
        Self {
            id: String::new(),
            label: String::new(),
            icon: "star".to_string(),
            target_type: "route".to_string(),
            target_value: "home".to_string(),
            hotkey: String::new(),
            open_in_new_tab: false,
            enabled: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MiniPlayerPos {
    pub right: f64,
    pub bottom: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct UiPreferences {
    pub mine_tabs_order: Vec<String>,
    pub mine_hidden_tabs: Vec<String>,
    pub top_nav_order: Vec<String>,
    pub top_nav_hidden: Vec<String>,
    pub default_home_channel: String,
    pub left_rail_order: Vec<String>,
    pub left_rail_compact: bool,
    pub grid_density: String,
    pub player_toolbar_order: Vec<String>,
    pub player_toolbar_hidden: Vec<String>,
    #[serde(default)]
    pub custom_shortcuts: Vec<CustomShortcutItem>,
    #[serde(default = "default_player_shortcut_scope")]
    pub player_shortcut_scope: String,
    #[serde(default)]
    pub player_key_bindings: HashMap<String, String>,
    #[serde(default)]
    pub mini_player_pos: Option<MiniPlayerPos>,
}

fn default_player_shortcut_scope() -> String {
    "player-only".to_string()
}

impl Default for UiPreferences {
    fn default() -> Self {
        Self {
            mine_tabs_order: vec![
                "history".to_string(),
                "fav".to_string(),
                "watchlater".to_string(),
                "message".to_string(),
            ],
            mine_hidden_tabs: Vec::new(),
            top_nav_order: vec![
                "home".to_string(),
                "popular".to_string(),
                "anime".to_string(),
                "cinema".to_string(),
                "live".to_string(),
            ],
            top_nav_hidden: Vec::new(),
            default_home_channel: "home".to_string(),
            left_rail_order: vec![
                "home".to_string(),
                "dynamic".to_string(),
                "mine".to_string(),
                "downloads".to_string(),
            ],
            left_rail_compact: false,
            grid_density: "auto".to_string(),
            player_toolbar_order: vec![
                "part".to_string(),
                "quality".to_string(),
                "rate".to_string(),
                "subtitle".to_string(),
                "danmaku".to_string(),
                "enhance".to_string(),
                "skipOp".to_string(),
                "screenshot".to_string(),
                "abLoop".to_string(),
                "aspect".to_string(),
                "listenEye".to_string(),
                "miniFloat".to_string(),
                "alwaysOnTop".to_string(),
                "pip".to_string(),
                "widescreen".to_string(),
                "webFullscreen".to_string(),
            ],
            player_toolbar_hidden: Vec::new(),
            custom_shortcuts: Vec::new(),
            player_shortcut_scope: default_player_shortcut_scope(),
            player_key_bindings: HashMap::new(),
            mini_player_pos: None,
        }
    }
}

pub const MAX_VIDEO_NOTES: usize = 1000;
pub const MAX_VIDEO_NOTE_CONTENT_LEN: usize = 1000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoNoteRecord {
    pub id: String,
    pub bvid: String,
    pub cid: i64,
    pub page: i32,
    pub video_title: String,
    pub pic: String,
    pub owner_name: String,
    pub time_sec: f64,
    pub content: String,
    pub created_at: u64,
    pub updated_at: u64,
}

pub(crate) fn sanitize_video_notes(notes: &mut Vec<VideoNoteRecord>) {
    notes.retain(|n| !n.id.trim().is_empty() && !n.bvid.trim().is_empty());
    for note in notes.iter_mut() {
        note.id = note.id.trim().to_string();
        note.bvid = note.bvid.trim().to_string();
        note.video_title = note.video_title.trim().to_string();
        note.pic = note.pic.trim().to_string();
        note.owner_name = note.owner_name.trim().to_string();
        if !note.time_sec.is_finite() || note.time_sec < 0.0 {
            note.time_sec = 0.0;
        } else {
            note.time_sec = (note.time_sec * 10.0).round() / 10.0;
        }
        if note.page < 1 {
            note.page = 1;
        }
        let trimmed = note.content.trim();
        note.content = trimmed
            .chars()
            .take(MAX_VIDEO_NOTE_CONTENT_LEN)
            .collect::<String>();
    }
    if notes.len() > MAX_VIDEO_NOTES {
        notes.sort_by(|a, b| {
            b.updated_at
                .cmp(&a.updated_at)
                .then_with(|| b.created_at.cmp(&a.created_at))
        });
        notes.truncate(MAX_VIDEO_NOTES);
    }
}

pub const MAX_FAVORITE_LIVE_ROOMS: usize = 100;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FavoriteLiveRoomRecord {
    pub room_id: i64,
    pub uname: String,
    pub face: String,
    pub title: String,
    pub added_at: u64,
}

pub(crate) fn sanitize_favorite_live_rooms(rooms: &mut Vec<FavoriteLiveRoomRecord>) {
    rooms.retain(|r| r.room_id > 0);
    for room in rooms.iter_mut() {
        room.uname = room.uname.trim().to_string();
        room.face = room.face.trim().to_string();
        room.title = room.title.trim().to_string();
    }
    rooms.sort_by(|a, b| b.added_at.cmp(&a.added_at));
    let mut seen = std::collections::HashSet::new();
    rooms.retain(|r| seen.insert(r.room_id));
    if rooms.len() > MAX_FAVORITE_LIVE_ROOMS {
        rooms.truncate(MAX_FAVORITE_LIVE_ROOMS);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LocalUserData {
    pub settings: AppSettings,
    pub danmaku_config: DanmakuConfig,
    pub subtitle_config: SubtitleConfig,
    pub blocked_keywords: Vec<String>,
    pub content_filter: ContentFilterConfig,
    pub disliked_bvids: Vec<String>,
    pub blocked_ups: Vec<BlockedUpRecord>,
    pub reported_videos: Vec<ReportedVideoRecord>,
    pub search_history: Vec<String>,
    pub local_folders: Vec<LocalFavFolder>,
    pub watch_progress: HashMap<String, WatchProgressEntry>,
    pub local_history: Vec<LocalVideoItem>,
    pub download_tasks: Vec<DownloadTaskRecord>,
    pub ui_preferences: UiPreferences,
    #[serde(default)]
    pub video_notes: Vec<VideoNoteRecord>,
    #[serde(default)]
    pub favorite_live_rooms: Vec<FavoriteLiveRoomRecord>,
}

impl Default for LocalUserData {
    fn default() -> Self {
        Self {
            settings: AppSettings::default(),
            danmaku_config: DanmakuConfig::default(),
            subtitle_config: SubtitleConfig::default(),
            blocked_keywords: vec!["剧透".to_string(), "/(加微|vx|领券)/i".to_string()],
            content_filter: ContentFilterConfig::default(),
            disliked_bvids: Vec::new(),
            blocked_ups: Vec::new(),
            reported_videos: Vec::new(),
            search_history: Vec::new(),
            local_folders: vec![LocalFavFolder {
                id: "local-default".to_string(),
                title: "本地默认收藏夹".to_string(),
                created_at: 1700000000,
                items: Vec::new(),
            }],
            watch_progress: HashMap::new(),
            local_history: Vec::new(),
            download_tasks: Vec::new(),
            ui_preferences: UiPreferences::default(),
            video_notes: Vec::new(),
            favorite_live_rooms: Vec::new(),
        }
    }
}

static ATOMIC_TMP_COUNTER: AtomicU64 = AtomicU64::new(1);

/// 公共原子写盘工具函数：
/// 1) 使用进程 PID + 单调序号生成唯一临时文件，杜绝多协程共用 `.json.tmp` 竞态；
/// 2) 写入后执行 `sync_all()` 降低掉电半截文件风险；
/// 3) Windows 上遇杀毒/索引器短占时重试 `rename` 最多 3 次；
/// 4) 任何失败路径确保删除临时文件，不遗留 `.tmp` 垃圾。
pub fn atomic_write_bytes(path: &std::path::Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目标目录失败: {e}"))?;
    }
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("data.json");
    let seq = ATOMIC_TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let tmp_name = format!("{file_name}.{}.{seq}.tmp", std::process::id());
    let tmp_path = path.with_file_name(tmp_name);

    let write_res = (|| -> Result<(), String> {
        let mut f = fs::File::create(&tmp_path).map_err(|e| format!("创建临时文件失败: {e}"))?;
        std::io::Write::write_all(&mut f, bytes)
            .map_err(|e| format!("写入临时文件失败: {e}"))?;
        f.sync_all()
            .map_err(|e| format!("刷新临时文件落盘失败: {e}"))?;
        Ok(())
    })();
    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    const RETRY_DELAYS_MS: [u64; 3] = [25, 50, 100];
    let mut last_err = None;
    for attempt in 0..=RETRY_DELAYS_MS.len() {
        match fs::rename(&tmp_path, path) {
            Ok(()) => return Ok(()),
            Err(e) => {
                last_err = Some(e);
                if attempt < RETRY_DELAYS_MS.len() {
                    std::thread::sleep(Duration::from_millis(RETRY_DELAYS_MS[attempt]));
                }
            }
        }
    }

    let _ = fs::remove_file(&tmp_path);
    Err(format!(
        "持久化数据落盘失败: {}",
        last_err
            .map(|e| e.to_string())
            .unwrap_or_else(|| "未知错误".to_string())
    ))
}

/// 当持久化 JSON 反序列化失败时，保留损坏现场备份（`<name>.corrupt-<ts>-<pid>-<seq>.bak`），避免静默覆写丢数据。
fn backup_corrupt_json_file(path: &std::path::Path) {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let seq = ATOMIC_TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("data.json");
    let backup_path =
        path.with_file_name(format!("{file_name}.corrupt-{ts}-{}-{seq}.bak", std::process::id()));
    if let Err(err) = fs::copy(path, &backup_path) {
        eprintln!(
            "[storage] 备份损坏配置文件失败 ({} -> {}): {err}",
            path.display(),
            backup_path.display()
        );
    } else {
        eprintln!(
            "[storage] 检测到配置文件损坏，已备份至 {}",
            backup_path.display()
        );
    }
}

fn encode_close_behavior(behavior: &str) -> u8 {
    if behavior == "tray" || behavior == "minimize_to_tray" {
        1
    } else {
        0
    }
}

pub struct AppStorage {
    pub app_data_dir: PathBuf,
    cookies_path: PathBuf,
    local_data_path: PathBuf,
    cookies: RwLock<CookieStoreData>,
    local_data: RwLock<LocalUserData>,
    /// 供窗口 CloseRequested 同步回调无锁读取（0=exit, 1=tray/minimize_to_tray），消除事件循环 block_on
    close_behavior_atomic: AtomicU8,
    /// 串行化异步落盘顺序，防止旧快照晚于新快照写入磁盘
    cookies_disk_lock: Arc<Mutex<()>>,
    local_data_disk_lock: Arc<Mutex<()>>,
}

impl AppStorage {
    pub fn load_or_init(app_data_dir: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(&app_data_dir)
            .map_err(|e| format!("创建应用数据目录失败: {e}"))?;

        let cookies_path = app_data_dir.join("cookies.json");
        let local_data_path = app_data_dir.join("local_data.json");

        let mut cookies = if cookies_path.exists() {
            match fs::read_to_string(&cookies_path) {
                Ok(raw) => match serde_json::from_str::<CookieStoreData>(&raw) {
                    Ok(parsed) => parsed,
                    Err(err) => {
                        eprintln!("[storage] cookies.json 解析失败: {err}");
                        backup_corrupt_json_file(&cookies_path);
                        CookieStoreData::default()
                    }
                },
                Err(err) => {
                    eprintln!("[storage] cookies.json 读取失败: {err}");
                    CookieStoreData::default()
                }
            }
        } else {
            CookieStoreData::default()
        };

        let mut cookies_need_rewrite = false;
        let mut decrypted_cookies = HashMap::with_capacity(cookies.cookies.len());
        for (k, v) in cookies.cookies.drain() {
            if Self::is_sensitive_cookie_key(&k) && !v.is_empty() {
                match crate::crypto::unprotect_secret(&v) {
                    Ok((plain, needs_upgrade)) => {
                        if needs_upgrade {
                            cookies_need_rewrite = true;
                        }
                        if !plain.is_empty() {
                            decrypted_cookies.insert(k, plain);
                        }
                    }
                    Err(_) => {
                        // 损坏密文或跨用户迁移时安全降级丢弃该凭据，避免崩溃
                        cookies_need_rewrite = true;
                    }
                }
            } else {
                decrypted_cookies.insert(k, v);
            }
        }
        cookies.cookies = decrypted_cookies;

        let mut local_data = if local_data_path.exists() {
            match fs::read_to_string(&local_data_path) {
                Ok(raw) => match serde_json::from_str::<LocalUserData>(&raw) {
                    Ok(parsed) => parsed,
                    Err(err) => {
                        eprintln!("[storage] local_data.json 解析失败: {err}");
                        backup_corrupt_json_file(&local_data_path);
                        LocalUserData::default()
                    }
                },
                Err(err) => {
                    eprintln!("[storage] local_data.json 读取失败: {err}");
                    LocalUserData::default()
                }
            }
        } else {
            LocalUserData::default()
        };

        let mut local_needs_rewrite = false;
        if !local_data.settings.subtitle_translate_api_key.is_empty() {
            match crate::crypto::unprotect_secret(&local_data.settings.subtitle_translate_api_key) {
                Ok((plain, needs_upgrade)) => {
                    local_data.settings.subtitle_translate_api_key = plain;
                    if needs_upgrade {
                        local_needs_rewrite = true;
                    }
                }
                Err(_) => {
                    // 损坏密文仅清空 API Key，保留其余用户配置
                    local_data.settings.subtitle_translate_api_key.clear();
                    local_needs_rewrite = true;
                }
            }
        }
        if !local_data.settings.whisper_api_key.is_empty() {
            match crate::crypto::unprotect_secret(&local_data.settings.whisper_api_key) {
                Ok((plain, needs_upgrade)) => {
                    local_data.settings.whisper_api_key = plain;
                    if needs_upgrade {
                        local_needs_rewrite = true;
                    }
                }
                Err(_) => {
                    // 损坏密文仅清空 Whisper API Key，保留其余用户配置
                    local_data.settings.whisper_api_key.clear();
                    local_needs_rewrite = true;
                }
            }
        }
        local_data.settings.whisper_model =
            normalize_whisper_model(&local_data.settings.whisper_model);
        local_data.settings.whisper_language =
            normalize_whisper_language(&local_data.settings.whisper_language).to_string();

        // 程序重启后将遗留下载中任务标记为暂停态（保留用户关于云端历史同步的偏好，默认关闭）
        for task in local_data.download_tasks.iter_mut() {
            if task.status == "downloading" || task.status == "queued" || task.status == "muxing" {
                task.status = "paused".to_string();
                task.speed_bytes_per_sec = 0;
            }
        }
        if local_data.settings.sponsor_server_url.trim().is_empty() {
            local_data.settings.sponsor_server_url = "https://bsbsb.top".to_string();
        }
        local_data.settings.volume = clamp_volume(local_data.settings.volume);
        local_data.settings.bangumi_skip_intro_sec =
            clamp_bangumi_skip_sec(local_data.settings.bangumi_skip_intro_sec);
        local_data.settings.bangumi_skip_outro_sec =
            clamp_bangumi_skip_sec(local_data.settings.bangumi_skip_outro_sec);
        sanitize_video_notes(&mut local_data.video_notes);
        sanitize_favorite_live_rooms(&mut local_data.favorite_live_rooms);
        if !matches!(
            local_data.settings.danmaku_airdrop_mode.as_str(),
            "prompt" | "auto" | "off"
        ) {
            local_data.settings.danmaku_airdrop_mode = "auto".to_string();
        }
        // 旧版配置一次性迁移：仅保底 sponsor 默认开启自动跳过，其余类别交由用户按需启用
        if !local_data.settings.sponsor_defaults_migrated {
            local_data.settings.sponsor_block_enabled = true;
            local_data.settings.sponsor_block_auto_skip = true;
            if local_data.settings.sponsor_categories.is_empty() {
                local_data.settings.sponsor_categories = vec![
                    "sponsor".to_string(),
                    "selfpromo".to_string(),
                    "interaction".to_string(),
                    "intro".to_string(),
                    "outro".to_string(),
                ];
            }
            if !local_data
                .settings
                .sponsor_categories
                .iter()
                .any(|c| c == "sponsor")
            {
                local_data
                    .settings
                    .sponsor_categories
                    .push("sponsor".to_string());
            }
            if !local_data
                .settings
                .sponsor_auto_skip_categories
                .iter()
                .any(|c| c == "sponsor")
            {
                local_data
                    .settings
                    .sponsor_auto_skip_categories
                    .push("sponsor".to_string());
            }
            local_data.settings.sponsor_defaults_migrated = true;
        }
        // v2 双层架构迁移：旧默认 prompt 自动升级为 auto；旧默认 [sponsor, selfpromo] 收敛为 [sponsor]
        if !local_data.settings.sponsor_v2_migrated {
            if local_data.settings.danmaku_airdrop_mode == "prompt" {
                local_data.settings.danmaku_airdrop_mode = "auto".to_string();
            }
            let cats = &local_data.settings.sponsor_auto_skip_categories;
            if cats.len() == 2
                && cats.iter().any(|c| c == "sponsor")
                && cats.iter().any(|c| c == "selfpromo")
            {
                local_data.settings.sponsor_auto_skip_categories = vec!["sponsor".to_string()];
            }
            local_data.settings.sponsor_v2_migrated = true;
        }

        let close_behavior_atomic =
            AtomicU8::new(encode_close_behavior(&local_data.settings.close_behavior));
        let storage = Self {
            app_data_dir,
            cookies_path,
            local_data_path,
            cookies: RwLock::new(cookies),
            local_data: RwLock::new(local_data),
            close_behavior_atomic,
            cookies_disk_lock: Arc::new(Mutex::new(())),
            local_data_disk_lock: Arc::new(Mutex::new(())),
        };

        // 旧版明文凭据无感升级为 DPAPI 密文落盘
        if cookies_need_rewrite {
            if let Ok(guard) = storage.cookies.try_read() {
                if guard.cookies.is_empty() {
                    let _ = fs::remove_file(&storage.cookies_path);
                } else {
                    let _ = Self::write_cookies_encrypted(&storage.cookies_path, &guard);
                }
            }
        }
        if local_needs_rewrite {
            if let Ok(guard) = storage.local_data.try_read() {
                let _ = Self::write_local_data_encrypted(&storage.local_data_path, &guard);
            }
        }

        Ok(storage)
    }

    fn is_sensitive_cookie_key(key: &str) -> bool {
        !matches!(key, "buvid3" | "buvid4")
    }

    fn write_cookies_encrypted(path: &PathBuf, data: &CookieStoreData) -> Result<(), String> {
        let mut disk_copy = data.clone();
        for (k, v) in disk_copy.cookies.iter_mut() {
            if Self::is_sensitive_cookie_key(k) && !v.is_empty() {
                *v = crate::crypto::protect_secret(v)?;
            }
        }
        Self::atomic_write_json(path, &disk_copy)
    }

    fn write_local_data_encrypted(path: &PathBuf, data: &LocalUserData) -> Result<(), String> {
        let mut disk_copy = data.clone();
        if !disk_copy.settings.subtitle_translate_api_key.is_empty() {
            disk_copy.settings.subtitle_translate_api_key =
                crate::crypto::protect_secret(&disk_copy.settings.subtitle_translate_api_key)?;
        }
        if !disk_copy.settings.whisper_api_key.is_empty() {
            disk_copy.settings.whisper_api_key =
                crate::crypto::protect_secret(&disk_copy.settings.whisper_api_key)?;
        }
        Self::atomic_write_json(path, &disk_copy)
    }

    pub fn downloads_root(&self) -> PathBuf {
        self.app_data_dir.join("downloads")
    }

    fn atomic_write_json<T: Serialize>(path: &PathBuf, data: &T) -> Result<(), String> {
        let json = serde_json::to_string_pretty(data)
            .map_err(|e| format!("序列化本地数据失败: {e}"))?;
        atomic_write_bytes(path, json.as_bytes())
    }

    /// 在磁盘写锁内读取最新内存状态再落盘，彻底杜绝并发乱序覆盖与登出凭据复活
    async fn flush_cookies_latest(&self) -> Result<(), String> {
        let _disk_guard = self.cookies_disk_lock.lock().await;
        let snapshot = self.cookies.read().await.clone();
        let path = self.cookies_path.clone();
        if snapshot.cookies.is_empty() {
            tokio::task::spawn_blocking(move || {
                if path.exists() {
                    let _ = fs::remove_file(&path);
                }
                Ok::<(), String>(())
            })
            .await
            .map_err(|e| format!("清理 Cookie 文件线程异常: {e}"))?
        } else {
            tokio::task::spawn_blocking(move || Self::write_cookies_encrypted(&path, &snapshot))
                .await
                .map_err(|e| format!("持久化 Cookie 线程异常: {e}"))?
        }
    }

    /// 在磁盘写锁内读取最新内存状态再落盘，保证磁盘与最新内存单调一致
    async fn flush_local_data_latest(&self) -> Result<(), String> {
        let _disk_guard = self.local_data_disk_lock.lock().await;
        let snapshot = self.local_data.read().await.clone();
        let path = self.local_data_path.clone();
        tokio::task::spawn_blocking(move || Self::write_local_data_encrypted(&path, &snapshot))
            .await
            .map_err(|e| format!("持久化本地数据线程异常: {e}"))?
    }

    /// 无锁读取关闭行为缓存，专供窗口事件回调使用（0=exit, 1=tray）
    pub fn get_close_behavior_cached(&self) -> &'static str {
        if self.close_behavior_atomic.load(Ordering::Relaxed) == 1 {
            "tray"
        } else {
            "exit"
        }
    }

    pub async fn get_cookies_map(&self) -> HashMap<String, String> {
        self.cookies.read().await.cookies.clone()
    }

    pub async fn get_cookie_header(&self) -> String {
        let guard = self.cookies.read().await;
        guard
            .cookies
            .iter()
            .map(|(k, v)| format!("{k}={v}"))
            .collect::<Vec<_>>()
            .join("; ")
    }

    pub async fn get_bili_jct(&self) -> Option<String> {
        self.cookies.read().await.cookies.get("bili_jct").cloned()
    }

    pub async fn is_logged_in(&self) -> bool {
        self.cookies
            .read()
            .await
            .cookies
            .get("SESSDATA")
            .is_some_and(|v| !v.is_empty())
    }

    pub async fn upsert_cookies(&self, new_cookies: HashMap<String, String>) -> Result<(), String> {
        {
            let mut guard = self.cookies.write().await;
            for (k, v) in new_cookies {
                if !v.is_empty() {
                    guard.cookies.insert(k, v);
                }
            }
        }
        self.flush_cookies_latest().await
    }

    pub async fn clear_auth_cookies(&self) -> Result<(), String> {
        {
            let mut guard = self.cookies.write().await;
            const AUTH_KEYS: &[&str] = &[
                "SESSDATA",
                "bili_jct",
                "DedeUserID",
                "DedeUserID__ckMd5",
                "sid",
                "bili_ticket",
                "bili_ticket_expires",
                "refresh_token",
                "ac_time_value",
                "x-bili-gaia-vtoken",
                "CURRENT_FNVAL",
                "CURRENT_QUALITY",
            ];
            for key in AUTH_KEYS {
                guard.cookies.remove(*key);
            }
            // 清理其余非设备指纹（buvid3/buvid4）键；若无其余数据则在 flush_cookies_latest 中直接移除 cookies.json
            guard
                .cookies
                .retain(|k, _| matches!(k.as_str(), "buvid3" | "buvid4"));
        }
        self.flush_cookies_latest().await
    }

    pub async fn get_local_data(&self) -> LocalUserData {
        self.local_data.read().await.clone()
    }

    pub async fn save_local_data(&self, mut data: LocalUserData) -> Result<LocalUserData, String> {
        data.settings.volume = clamp_volume(data.settings.volume);
        data.settings.bangumi_skip_intro_sec =
            clamp_bangumi_skip_sec(data.settings.bangumi_skip_intro_sec);
        data.settings.bangumi_skip_outro_sec =
            clamp_bangumi_skip_sec(data.settings.bangumi_skip_outro_sec);
        data.settings.whisper_model = normalize_whisper_model(&data.settings.whisper_model);
        data.settings.whisper_language =
            normalize_whisper_language(&data.settings.whisper_language).to_string();
        sanitize_video_notes(&mut data.video_notes);
        sanitize_favorite_live_rooms(&mut data.favorite_live_rooms);
        if let Some(pos) = &data.ui_preferences.mini_player_pos {
            if !pos.right.is_finite() || !pos.bottom.is_finite() {
                data.ui_preferences.mini_player_pos = None;
            }
        }
        {
            let mut guard = self.local_data.write().await;
            self.close_behavior_atomic.store(
                encode_close_behavior(&data.settings.close_behavior),
                Ordering::Relaxed,
            );
            *guard = data.clone();
        }
        self.flush_local_data_latest().await?;
        Ok(data)
    }

    pub async fn get_close_behavior(&self) -> String {
        self.local_data.read().await.settings.close_behavior.clone()
    }

    pub async fn is_cloud_history_sync_enabled(&self) -> bool {
        self.local_data.read().await.settings.sync_cloud_history
    }

    #[allow(dead_code)]
    pub async fn save_window_bounds(&self, bounds: WindowBounds) -> Result<(), String> {
        {
            let mut guard = self.local_data.write().await;
            guard.settings.window_bounds = Some(bounds);
        }
        self.flush_local_data_latest().await
    }

    #[allow(dead_code)]
    pub async fn get_window_bounds(&self) -> Option<WindowBounds> {
        self.local_data.read().await.settings.window_bounds.clone()
    }

    pub async fn upsert_download_task(&self, record: DownloadTaskRecord) -> Result<(), String> {
        {
            let mut guard = self.local_data.write().await;
            if let Some(existing) = guard.download_tasks.iter_mut().find(|t| t.id == record.id) {
                *existing = record;
            } else {
                guard.download_tasks.insert(0, record);
            }
        }
        self.flush_local_data_latest().await
    }

    pub async fn remove_download_task(&self, id: &str) -> Result<Option<DownloadTaskRecord>, String> {
        let removed = {
            let mut guard = self.local_data.write().await;
            let idx = guard.download_tasks.iter().position(|t| t.id == id);
            idx.map(|i| guard.download_tasks.remove(i))
        };
        self.flush_local_data_latest().await?;
        Ok(removed)
    }

    pub async fn remove_download_tasks_by_ids(&self, ids: &[String]) -> Result<usize, String> {
        if ids.is_empty() {
            return Ok(0);
        }
        let removed = {
            let mut guard = self.local_data.write().await;
            let before = guard.download_tasks.len();
            guard.download_tasks.retain(|t| !ids.contains(&t.id));
            before.saturating_sub(guard.download_tasks.len())
        };
        if removed > 0 {
            self.flush_local_data_latest().await?;
        }
        Ok(removed)
    }

    pub async fn get_download_tasks(&self) -> Vec<DownloadTaskRecord> {
        self.local_data.read().await.download_tasks.clone()
    }

    pub async fn export_backup_json(&self) -> Result<String, String> {
        let mut snapshot = self.local_data.read().await.clone();
        // 出于安全考虑，导出的备份 JSON 绝不包含 API Key
        snapshot.settings.subtitle_translate_api_key.clear();
        snapshot.settings.whisper_api_key.clear();
        serde_json::to_string_pretty(&snapshot)
            .map_err(|e| format!("导出备份 JSON 失败: {e}"))
    }

    pub async fn import_backup_json(&self, raw_json: &str) -> Result<LocalUserData, String> {
        let mut parsed: LocalUserData = serde_json::from_str(raw_json)
            .map_err(|e| format!("备份 JSON 格式不合法: {e}"))?;
        // 校验并清洗导入的 AI Base URL 与本地投喂目录
        let base_url = parsed.settings.subtitle_translate_base_url.trim().to_string();
        if !base_url.is_empty()
            && crate::subtitle_translator::validate_ai_base_url(
                &base_url,
                &parsed.settings.subtitle_translate_api_key,
            )
            .is_err()
        {
            parsed.settings.subtitle_translate_base_url = "https://api.deepseek.com/v1".to_string();
        }
        let whisper_url = parsed.settings.whisper_base_url.trim().to_string();
        if !whisper_url.is_empty()
            && crate::subtitle_translator::validate_ai_base_url(
                &whisper_url,
                &parsed.settings.whisper_api_key,
            )
            .is_err()
        {
            parsed.settings.whisper_base_url.clear();
        }
        parsed.settings.whisper_model = normalize_whisper_model(&parsed.settings.whisper_model);
        parsed.settings.whisper_language =
            normalize_whisper_language(&parsed.settings.whisper_language).to_string();
        let inbox = parsed.settings.ai_inbox_dir.trim().to_string();
        if !inbox.is_empty() && crate::ai_bridge::validate_safe_inbox_dir_str(&inbox).is_err() {
            parsed.settings.ai_inbox_dir.clear();
        }
        parsed.settings.ai_target_client =
            crate::ai_bridge::normalize_target_client(&parsed.settings.ai_target_client).to_string();
        parsed.settings.ai_custom_client_name =
            crate::ai_bridge::sanitize_custom_client_name(&parsed.settings.ai_custom_client_name);
        if !matches!(
            parsed.settings.auto_mini_on_tab_leave.as_str(),
            "playing" | "always" | "off"
        ) {
            parsed.settings.auto_mini_on_tab_leave = default_auto_mini_on_tab_leave();
        }
        parsed.settings.accent_theme =
            normalize_accent_theme_str(&parsed.settings.accent_theme).to_string();
        parsed.settings.volume = clamp_volume(parsed.settings.volume);
        parsed.settings.bangumi_skip_intro_sec =
            clamp_bangumi_skip_sec(parsed.settings.bangumi_skip_intro_sec);
        parsed.settings.bangumi_skip_outro_sec =
            clamp_bangumi_skip_sec(parsed.settings.bangumi_skip_outro_sec);
        sanitize_video_notes(&mut parsed.video_notes);
        sanitize_favorite_live_rooms(&mut parsed.favorite_live_rooms);
        self.save_local_data(parsed).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_subtitle_default_off_and_local_video_compat() {
        let sub = SubtitleConfig::default();
        assert!(!sub.enabled);

        // 旧版无 view / danmaku 字段的 JSON 必须向后兼容反序列化
        let legacy_json = r#"{
            "bvid": "BV1Q5411W7Zk",
            "title": "旧版历史记录",
            "pic": "https://i0.hdslb.com/a.jpg",
            "ownerName": "示例UP主",
            "addedAt": 1700000000
        }"#;
        let item: LocalVideoItem = serde_json::from_str(legacy_json).expect("legacy item compat");
        assert_eq!(item.view, None);
        assert_eq!(item.danmaku, None);
    }

    #[test]
    fn test_local_user_data_dislike_block_report_and_merge_compat() {
        assert!(DanmakuConfig::default().merge_similar);

        // 旧版无 dislikedBvids / blockedUps / reportedVideos 的 JSON 必须兼容反序列化
        let legacy_user_json = r#"{
            "blockedKeywords": ["剧透"],
            "searchHistory": ["Rust"]
        }"#;
        let parsed: LocalUserData =
            serde_json::from_str(legacy_user_json).expect("legacy LocalUserData compat");
        assert!(parsed.disliked_bvids.is_empty());
        assert!(parsed.blocked_ups.is_empty());
        assert!(parsed.reported_videos.is_empty());
        assert!(parsed.danmaku_config.merge_similar);

        // 新字段落盘持久化往返
        let tmp_dir = std::env::temp_dir().join(format!(
            "bilipure_storage_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let storage = AppStorage::load_or_init(tmp_dir.clone()).expect("init storage");
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let mut data = storage.get_local_data().await;
            data.disliked_bvids.push("BV1Q5411W7Zk".to_string());
            data.blocked_ups.push(BlockedUpRecord {
                mid: 8801,
                name: "测试UP".to_string(),
                added_at: 1700000001,
            });
            data.reported_videos.push(ReportedVideoRecord {
                bvid: "BV1Q5411W7Zk".to_string(),
                title: "标题".to_string(),
                reason: "垃圾广告推广".to_string(),
                detail: "测试详情".to_string(),
                reported_at: 1700000002,
            });
            storage.save_local_data(data).await.expect("save");
        });

        let reloaded = AppStorage::load_or_init(tmp_dir.clone()).expect("reload storage");
        rt.block_on(async {
            let loaded = reloaded.get_local_data().await;
            assert_eq!(loaded.disliked_bvids, vec!["BV1Q5411W7Zk".to_string()]);
            assert_eq!(loaded.blocked_ups.len(), 1);
            assert_eq!(loaded.blocked_ups[0].mid, 8801);
            assert_eq!(loaded.reported_videos.len(), 1);
            assert_eq!(loaded.reported_videos[0].reason, "垃圾广告推广");
            assert!(!loaded.settings.sync_cloud_history);
            assert!(loaded.settings.ai_inbox_dir.is_empty());
        });

        // 验证旧版 syncCloudHistory: false 保持关闭，缺失/关闭的 sponsorBlock 配置在加载时自动迁移
        let local_json_path = tmp_dir.join("local_data.json");
        let old_json = r#"{ "settings": { "syncCloudHistory": false, "sponsorBlockEnabled": false, "sponsorBlockAutoSkip": false, "sponsorAutoSkipCategories": [] } }"#;
        fs::write(&local_json_path, old_json).expect("write old json");
        let migrated = AppStorage::load_or_init(tmp_dir.clone()).expect("migrate storage");
        rt.block_on(async {
            let s = migrated.get_local_data().await.settings;
            assert!(!s.sync_cloud_history);
            assert!(s.sponsor_block_enabled);
            assert!(s.sponsor_block_auto_skip);
            assert!(s.sponsor_auto_skip_categories.contains(&"sponsor".to_string()));
            assert!(!s.sponsor_auto_skip_categories.contains(&"selfpromo".to_string()));
            assert!(s.sponsor_defaults_migrated);
            assert!(s.sponsor_v2_migrated);
            assert_eq!(s.sponsor_server_url, "https://bsbsb.top");
            assert_eq!(s.danmaku_airdrop_mode, "auto");
        });

        // 验证 v2 迁移：旧默认 ["sponsor", "selfpromo"] 与 "prompt" 收敛/升级，且保留用户主动关闭的 "off"
        let v1_json = r#"{ "settings": { "sponsorDefaultsMigrated": true, "sponsorAutoSkipCategories": ["sponsor", "selfpromo"], "danmakuAirdropMode": "prompt" } }"#;
        fs::write(&local_json_path, v1_json).expect("write v1 json");
        let migrated_v2 = AppStorage::load_or_init(tmp_dir.clone()).expect("migrate v2 storage");
        rt.block_on(async {
            let s = migrated_v2.get_local_data().await.settings;
            assert_eq!(s.sponsor_auto_skip_categories, vec!["sponsor".to_string()]);
            assert_eq!(s.danmaku_airdrop_mode, "auto");
            assert!(s.sponsor_v2_migrated);
        });
        let off_json = r#"{ "settings": { "sponsorDefaultsMigrated": true, "danmakuAirdropMode": "off" } }"#;
        fs::write(&local_json_path, off_json).expect("write off json");
        let kept_off = AppStorage::load_or_init(tmp_dir.clone()).expect("keep off storage");
        rt.block_on(async {
            assert_eq!(kept_off.get_local_data().await.settings.danmaku_airdrop_mode, "off");
        });
        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn test_backup_redaction_import_sanitization_and_cookie_clear() {
        let tmp_dir = std::env::temp_dir().join("bilipure_storage_security_test");
        let _ = fs::remove_dir_all(&tmp_dir);
        let storage = AppStorage::load_or_init(tmp_dir.clone()).expect("init storage");
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            // 1. 导出备份必须剥离 API Key
            let mut data = storage.get_local_data().await;
            data.settings.subtitle_translate_api_key = "sk-should-not-export".to_string();
            storage.save_local_data(data).await.expect("save");
            let exported = storage.export_backup_json().await.expect("export");
            assert!(!exported.contains("sk-should-not-export"));
            let parsed: LocalUserData = serde_json::from_str(&exported).unwrap();
            assert!(parsed.settings.subtitle_translate_api_key.is_empty());

            // 2. 导入备份自动清洗不安全的 base_url 与 ai_inbox_dir
            let bad_backup = r#"{
                "settings": {
                    "subtitleTranslateBaseUrl": "http://169.254.169.254/latest",
                    "subtitleTranslateApiKey": "sk-test",
                    "aiInboxDir": "\\\\server\\share\\evil"
                }
            }"#;
            let imported = storage.import_backup_json(bad_backup).await.expect("import");
            assert_eq!(imported.settings.subtitle_translate_base_url, "https://api.deepseek.com/v1");
            assert!(imported.settings.ai_inbox_dir.is_empty());

            // 3. clear_auth_cookies 清空所有认证键，仅保留 buvid；若全空则删除 cookies.json
            let mut ck = HashMap::new();
            ck.insert("SESSDATA".to_string(), "s".to_string());
            ck.insert("bili_ticket".to_string(), "t".to_string());
            ck.insert("refresh_token".to_string(), "r".to_string());
            ck.insert("ac_time_value".to_string(), "a".to_string());
            ck.insert("other_secret".to_string(), "o".to_string());
            ck.insert("buvid3".to_string(), "b3".to_string());
            storage.upsert_cookies(ck).await.expect("upsert");
            storage.clear_auth_cookies().await.expect("clear");
            let left = storage.get_cookies_map().await;
            assert_eq!(left.len(), 1);
            assert_eq!(left.get("buvid3").map(String::as_str), Some("b3"));

            // 无 buvid 时应直接删除 cookies.json
            let tmp2 = std::env::temp_dir().join("bilipure_storage_cookie_rm_test");
            let _ = fs::remove_dir_all(&tmp2);
            let s2 = AppStorage::load_or_init(tmp2.clone()).expect("init s2");
            let mut ck2 = HashMap::new();
            ck2.insert("SESSDATA".to_string(), "s".to_string());
            s2.upsert_cookies(ck2).await.expect("upsert2");
            assert!(tmp2.join("cookies.json").exists());
            s2.clear_auth_cookies().await.expect("clear2");
            assert!(!tmp2.join("cookies.json").exists());
            let _ = fs::remove_dir_all(&tmp2);
        });
        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn test_dpapi_storage_encryption_migration_and_corrupt_fallback() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "bilipure_storage_dpapi_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = fs::remove_dir_all(&tmp_dir);
        fs::create_dir_all(&tmp_dir).expect("mkdir");

        // 1. 模拟旧版明文 cookies.json 与 local_data.json，加载时自动无感升级为 DPAPI 密文
        let plain_cookies = r#"{ "cookies": { "SESSDATA": "plain_sess_999", "bili_jct": "plain_jct_888", "buvid3": "buvid_keep_1" } }"#;
        let plain_local = r#"{ "settings": { "theme": "dark", "subtitleTranslateApiKey": "sk-legacy-plain-key-1234" } }"#;
        fs::write(tmp_dir.join("cookies.json"), plain_cookies).expect("write plain cookies");
        fs::write(tmp_dir.join("local_data.json"), plain_local).expect("write plain local");

        let storage = AppStorage::load_or_init(tmp_dir.clone()).expect("migrate load");
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let ck = storage.get_cookies_map().await;
            assert_eq!(ck.get("SESSDATA").map(String::as_str), Some("plain_sess_999"));
            assert_eq!(ck.get("bili_jct").map(String::as_str), Some("plain_jct_888"));
            assert_eq!(ck.get("buvid3").map(String::as_str), Some("buvid_keep_1"));
            let ld = storage.get_local_data().await;
            assert_eq!(ld.settings.theme, "dark");
            assert_eq!(ld.settings.subtitle_translate_api_key, "sk-legacy-plain-key-1234");
        });

        #[cfg(target_os = "windows")]
        {
            let disk_cookies = fs::read_to_string(tmp_dir.join("cookies.json")).unwrap();
            assert!(!disk_cookies.contains("plain_sess_999"));
            assert!(!disk_cookies.contains("plain_jct_888"));
            assert!(disk_cookies.contains("dpapi:v1:"));
            assert!(disk_cookies.contains("buvid_keep_1"));

            let disk_local = fs::read_to_string(tmp_dir.join("local_data.json")).unwrap();
            assert!(!disk_local.contains("sk-legacy-plain-key-1234"));
            assert!(disk_local.contains("dpapi:v1:"));
        }

        // 2. 再次加载应能解密还原原明文
        let reloaded = AppStorage::load_or_init(tmp_dir.clone()).expect("reload encrypted");
        rt.block_on(async {
            assert_eq!(reloaded.get_cookies_map().await.get("SESSDATA").map(String::as_str), Some("plain_sess_999"));
            assert_eq!(reloaded.get_local_data().await.settings.subtitle_translate_api_key, "sk-legacy-plain-key-1234");
        });

        // 3. 损坏密文安全降级不 panic，保留其余配置
        let corrupt_cookies = r#"{ "cookies": { "SESSDATA": "dpapi:v1:!!!bad!!!", "buvid3": "b3_ok" } }"#;
        let corrupt_local = r#"{ "settings": { "theme": "dark", "subtitleTranslateApiKey": "dpapi:v1:!!!bad!!!" } }"#;
        fs::write(tmp_dir.join("cookies.json"), corrupt_cookies).unwrap();
        fs::write(tmp_dir.join("local_data.json"), corrupt_local).unwrap();
        let fallback = AppStorage::load_or_init(tmp_dir.clone()).expect("fallback load");
        rt.block_on(async {
            let ck = fallback.get_cookies_map().await;
            assert!(!ck.contains_key("SESSDATA"));
            assert_eq!(ck.get("buvid3").map(String::as_str), Some("b3_ok"));
            let ld = fallback.get_local_data().await;
            assert_eq!(ld.settings.theme, "dark");
            assert!(ld.settings.subtitle_translate_api_key.is_empty());
        });

        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn test_auto_check_update_default_and_legacy_compat() {
        let default_settings = AppSettings::default();
        assert!(default_settings.auto_check_update);

        // 旧版配置缺失 autoCheckUpdate 字段时默认开启
        let legacy: AppSettings = serde_json::from_str(r#"{ "theme": "dark" }"#).unwrap();
        assert!(legacy.auto_check_update);
        assert_eq!(legacy.theme, "dark");

        // 显式关闭后应保持关闭
        let disabled: AppSettings = serde_json::from_str(r#"{ "autoCheckUpdate": false }"#).unwrap();
        assert!(!disabled.auto_check_update);
    }

    #[test]
    fn test_clipboard_link_detect_default_and_legacy_compat() {
        let default_settings = AppSettings::default();
        assert!(default_settings.clipboard_link_detect);

        let legacy: AppSettings = serde_json::from_str(r#"{ "theme": "dark" }"#).unwrap();
        assert!(legacy.clipboard_link_detect);

        let disabled: AppSettings =
            serde_json::from_str(r#"{ "clipboardLinkDetect": false }"#).unwrap();
        assert!(!disabled.clipboard_link_detect);
    }

    #[test]
    fn test_ai_companion_enabled_default_and_legacy_compat() {
        let default_settings = AppSettings::default();
        assert!(default_settings.ai_companion_enabled);

        let legacy: AppSettings = serde_json::from_str(r#"{ "theme": "dark" }"#).unwrap();
        assert!(legacy.ai_companion_enabled);

        let disabled: AppSettings =
            serde_json::from_str(r#"{ "aiCompanionEnabled": false }"#).unwrap();
        assert!(!disabled.ai_companion_enabled);
    }

    #[test]
    fn test_volume_muted_and_download_audio_only_compat() {
        let default_settings = AppSettings::default();
        assert!((default_settings.volume - 0.8).abs() < f64::EPSILON);
        assert!(!default_settings.muted);

        // 旧版配置缺失 volume / muted 字段时默认 0.8 与 false
        let legacy: AppSettings = serde_json::from_str(r#"{ "theme": "dark" }"#).unwrap();
        assert!((legacy.volume - 0.8).abs() < f64::EPSILON);
        assert!(!legacy.muted);

        // clamp_volume 处理正常值、越界值与非有限数
        assert!((clamp_volume(1.8) - 1.0).abs() < f64::EPSILON);
        assert!((clamp_volume(-0.5) - 0.0).abs() < f64::EPSILON);
        assert!((clamp_volume(f64::NAN) - 0.8).abs() < f64::EPSILON);
        assert!((clamp_volume(f64::INFINITY) - 0.8).abs() < f64::EPSILON);

        // 经 load_or_init / save_local_data 自动钳制越界音量
        let tmp_dir = std::env::temp_dir().join(format!(
            "bilipure_storage_volume_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = fs::remove_dir_all(&tmp_dir);
        fs::create_dir_all(&tmp_dir).unwrap();
        fs::write(
            tmp_dir.join("local_data.json"),
            r#"{ "settings": { "volume": 1.8, "muted": true } }"#,
        )
        .unwrap();
        let storage = AppStorage::load_or_init(tmp_dir.clone()).unwrap();
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let s = storage.get_local_data().await.settings;
            assert!((s.volume - 1.0).abs() < f64::EPSILON);
            assert!(s.muted);

            let mut next = storage.get_local_data().await;
            next.settings.volume = -0.5;
            next.settings.muted = false;
            let saved = storage.save_local_data(next).await.unwrap();
            assert!((saved.settings.volume - 0.0).abs() < f64::EPSILON);
            assert!(!saved.settings.muted);
        });
        let _ = fs::remove_dir_all(&tmp_dir);

        // 旧版 DownloadTaskRecord 缺失 audioOnly 字段时默认为 false
        let legacy_task_json = r#"{
            "id": "BV1xx411c7mD_123_80",
            "bvid": "BV1xx411c7mD",
            "cid": 123,
            "page": 1,
            "title": "旧任务",
            "partTitle": "P1",
            "coverUrl": "",
            "qualityLabel": "1080P 高清",
            "status": "completed",
            "progress": 100.0,
            "downloadedBytes": 1024,
            "totalBytes": 1024,
            "speedBytesPerSec": 0,
            "outputDir": "D:/tmp/a",
            "videoFilePath": "D:/tmp/a/video.mp4",
            "createdAt": 1700000000
        }"#;
        let legacy_task: DownloadTaskRecord = serde_json::from_str(legacy_task_json).unwrap();
        assert!(!legacy_task.audio_only);

        let audio_task_json = legacy_task_json.replace(
            r#""createdAt": 1700000000"#,
            r#""createdAt": 1700000000, "audioOnly": true"#,
        );
        let audio_task: DownloadTaskRecord = serde_json::from_str(&audio_task_json).unwrap();
        assert!(audio_task.audio_only);
    }

    #[test]
    fn test_video_notes_compat_and_cap() {
        // 旧版无 videoNotes 字段的 JSON 自动缺省为空数组
        let legacy_json = r#"{ "settings": { "theme": "light" } }"#;
        let legacy_data: LocalUserData = serde_json::from_str(legacy_json).unwrap();
        assert!(legacy_data.video_notes.is_empty());

        // 构造超 1000 条、超 1000 字符、非法字段的记录
        let mut notes: Vec<VideoNoteRecord> = (0..(MAX_VIDEO_NOTES + 25))
            .map(|i| VideoNoteRecord {
                id: format!("note-{i}"),
                bvid: "BV1xx411c7mD".to_string(),
                cid: 123,
                page: if i == 0 { 0 } else { 1 },
                video_title: "测试视频".to_string(),
                pic: "".to_string(),
                owner_name: "测试UP".to_string(),
                time_sec: if i == 0 { -5.0 } else { i as f64 + 0.36 },
                content: if i == 0 {
                    "字".repeat(MAX_VIDEO_NOTE_CONTENT_LEN + 80)
                } else {
                    format!(" 笔记内容 {i} ")
                },
                created_at: 1700000000 + i as u64,
                updated_at: 1700000000 + i as u64,
            })
            .collect();
        notes.push(VideoNoteRecord {
            id: "   ".to_string(),
            bvid: "BV1xx411c7mD".to_string(),
            cid: 123,
            page: 1,
            video_title: "".to_string(),
            pic: "".to_string(),
            owner_name: "".to_string(),
            time_sec: 1.0,
            content: "应丢弃".to_string(),
            created_at: 9999999999,
            updated_at: 9999999999,
        });

        let mut single = vec![notes[0].clone()];
        sanitize_video_notes(&mut single);
        assert_eq!(single.len(), 1);
        assert_eq!(single[0].page, 1);
        assert!((single[0].time_sec - 0.0).abs() < f64::EPSILON);
        assert_eq!(single[0].content.chars().count(), MAX_VIDEO_NOTE_CONTENT_LEN);

        // 超过 1000 条按 updated_at 降序保留最新 1000 条，且过滤空 id
        let tmp_dir = std::env::temp_dir().join(format!(
            "bilipure_storage_notes_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = fs::remove_dir_all(&tmp_dir);
        let storage = AppStorage::load_or_init(tmp_dir.clone()).unwrap();
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let mut data = storage.get_local_data().await;
            data.video_notes = notes;
            let saved = storage.save_local_data(data).await.unwrap();
            assert_eq!(saved.video_notes.len(), MAX_VIDEO_NOTES);
            assert_eq!(
                saved.video_notes[0].id,
                format!("note-{}", MAX_VIDEO_NOTES + 24)
            );
            assert_eq!(saved.video_notes[0].content, format!("笔记内容 {}", MAX_VIDEO_NOTES + 24));
            assert!((saved.video_notes[0].time_sec - ((MAX_VIDEO_NOTES + 24) as f64 + 0.4)).abs() < 1e-6);

            // 导出与导入备份应包含 videoNotes
            let exported = storage.export_backup_json().await.unwrap();
            assert!(exported.contains("\"videoNotes\""));
            let imported = storage.import_backup_json(&exported).await.unwrap();
            assert_eq!(imported.video_notes.len(), MAX_VIDEO_NOTES);
        });
        let reloaded = AppStorage::load_or_init(tmp_dir.clone()).unwrap();
        rt.block_on(async {
            assert_eq!(reloaded.get_local_data().await.video_notes.len(), MAX_VIDEO_NOTES);
        });
        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn test_ui_preferences_mini_player_pos_compat() {
        let default_prefs = UiPreferences::default();
        assert_eq!(default_prefs.mini_player_pos, None);

        let legacy_json = r#"{ "leftRailCompact": true }"#;
        let legacy: UiPreferences = serde_json::from_str(legacy_json).unwrap();
        assert!(legacy.left_rail_compact);
        assert_eq!(legacy.mini_player_pos, None);

        let null_pos_json = r#"{ "miniPlayerPos": null }"#;
        let null_pos: UiPreferences = serde_json::from_str(null_pos_json).unwrap();
        assert_eq!(null_pos.mini_player_pos, None);

        let custom_pos_json = r#"{ "miniPlayerPos": { "right": 120.5, "bottom": 88.0 } }"#;
        let custom: UiPreferences = serde_json::from_str(custom_pos_json).unwrap();
        assert_eq!(
            custom.mini_player_pos,
            Some(MiniPlayerPos {
                right: 120.5,
                bottom: 88.0,
            })
        );
        let serialized = serde_json::to_string(&custom).unwrap();
        assert!(serialized.contains("\"miniPlayerPos\""));
        assert!(serialized.contains("\"right\":120.5"));
    }

    #[test]
    fn test_bangumi_skip_sec_compat_and_clamp() {
        let default_settings = AppSettings::default();
        assert_eq!(default_settings.bangumi_skip_intro_sec, 0);
        assert_eq!(default_settings.bangumi_skip_outro_sec, 0);

        let legacy: AppSettings = serde_json::from_str(r#"{ "theme": "dark" }"#).unwrap();
        assert_eq!(legacy.bangumi_skip_intro_sec, 0);
        assert_eq!(legacy.bangumi_skip_outro_sec, 0);

        assert_eq!(clamp_bangumi_skip_sec(0), 0);
        assert_eq!(clamp_bangumi_skip_sec(85), 85);
        assert_eq!(clamp_bangumi_skip_sec(300), 300);
        assert_eq!(clamp_bangumi_skip_sec(999), 300);

        let tmp_dir = std::env::temp_dir().join(format!(
            "bilipure_storage_bangumi_skip_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = fs::remove_dir_all(&tmp_dir);
        fs::create_dir_all(&tmp_dir).unwrap();
        fs::write(
            tmp_dir.join("local_data.json"),
            r#"{ "settings": { "bangumiSkipIntroSec": 450, "bangumiSkipOutroSec": 90 } }"#,
        )
        .unwrap();
        let storage = AppStorage::load_or_init(tmp_dir.clone()).unwrap();
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let s = storage.get_local_data().await.settings;
            assert_eq!(s.bangumi_skip_intro_sec, 300);
            assert_eq!(s.bangumi_skip_outro_sec, 90);

            let mut next = storage.get_local_data().await;
            next.settings.bangumi_skip_outro_sec = 500;
            let saved = storage.save_local_data(next).await.unwrap();
            assert_eq!(saved.settings.bangumi_skip_outro_sec, 300);
        });
        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn test_whisper_settings_dpapi_backup_and_compat() {
        let defaults = AppSettings::default();
        assert!(defaults.whisper_base_url.is_empty());
        assert!(defaults.whisper_api_key.is_empty());
        assert_eq!(defaults.whisper_model, "whisper-1");
        assert_eq!(defaults.whisper_language, "auto");

        // 旧版 JSON 缺失 Whisper 字段时向后兼容
        let legacy: AppSettings = serde_json::from_str(r#"{ "theme": "dark" }"#).unwrap();
        assert!(legacy.whisper_base_url.is_empty());
        assert!(legacy.whisper_api_key.is_empty());
        assert_eq!(legacy.whisper_model, "whisper-1");
        assert_eq!(legacy.whisper_language, "auto");

        let tmp_dir = std::env::temp_dir().join(format!(
            "bilipure_storage_whisper_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = fs::remove_dir_all(&tmp_dir);
        fs::create_dir_all(&tmp_dir).unwrap();

        // 明文 whisperApiKey 自动升级为 DPAPI 密文
        fs::write(
            tmp_dir.join("local_data.json"),
            r#"{ "settings": { "theme": "dark", "whisperApiKey": "sk-whisper-legacy-999", "whisperModel": "  ", "whisperLanguage": "zh-CN" } }"#,
        )
        .unwrap();
        let storage = AppStorage::load_or_init(tmp_dir.clone()).unwrap();
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let s = storage.get_local_data().await.settings;
            assert_eq!(s.whisper_api_key, "sk-whisper-legacy-999");
            assert_eq!(s.whisper_model, "whisper-1");
            assert_eq!(s.whisper_language, "zh");

            // 导出备份必须清空 whisperApiKey
            let exported = storage.export_backup_json().await.unwrap();
            assert!(!exported.contains("sk-whisper-legacy-999"));
            let parsed: LocalUserData = serde_json::from_str(&exported).unwrap();
            assert!(parsed.settings.whisper_api_key.is_empty());

            // 导入备份清洗非法 whisperBaseUrl，保留合法本地回环 URL
            let bad_import = r#"{ "settings": { "whisperBaseUrl": "http://169.254.169.254/v1", "whisperLanguage": "jp" } }"#;
            let imported_bad = storage.import_backup_json(bad_import).await.unwrap();
            assert!(imported_bad.settings.whisper_base_url.is_empty());
            assert_eq!(imported_bad.settings.whisper_language, "ja");

            let local_import = r#"{ "settings": { "whisperBaseUrl": "http://127.0.0.1:8000/v1", "whisperApiKey": "" } }"#;
            let imported_local = storage.import_backup_json(local_import).await.unwrap();
            assert_eq!(imported_local.settings.whisper_base_url, "http://127.0.0.1:8000/v1");
        });

        #[cfg(target_os = "windows")]
        {
            // 先写入带 whisperApiKey 的配置再校验落盘密文
            rt.block_on(async {
                let mut d = storage.get_local_data().await;
                d.settings.whisper_api_key = "sk-whisper-disk-check-123".to_string();
                storage.save_local_data(d).await.unwrap();
            });
            let disk = fs::read_to_string(tmp_dir.join("local_data.json")).unwrap();
            assert!(!disk.contains("sk-whisper-disk-check-123"));
            assert!(disk.contains("dpapi:v1:"));
        }

        // 损坏密文安全降级清空，保留其余配置
        fs::write(
            tmp_dir.join("local_data.json"),
            r#"{ "settings": { "theme": "dark", "whisperApiKey": "dpapi:v1:!!!bad!!!" } }"#,
        )
        .unwrap();
        let fallback = AppStorage::load_or_init(tmp_dir.clone()).unwrap();
        rt.block_on(async {
            let s = fallback.get_local_data().await.settings;
            assert_eq!(s.theme, "dark");
            assert!(s.whisper_api_key.is_empty());
        });

        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn test_favorite_live_rooms_compat_and_cap() {
        // 旧版无 favoriteLiveRooms 字段的 JSON 自动缺省为空数组
        let legacy_json = r#"{ "settings": { "theme": "light" } }"#;
        let legacy: LocalUserData = serde_json::from_str(legacy_json).unwrap();
        assert!(legacy.favorite_live_rooms.is_empty());

        // 构造非法 room_id、重复 room_id 及超过上限的记录
        let mut rooms: Vec<FavoriteLiveRoomRecord> = (0..(MAX_FAVORITE_LIVE_ROOMS + 15))
            .map(|i| FavoriteLiveRoomRecord {
                room_id: (1000 + i) as i64,
                uname: format!("  主播{i}  "),
                face: "  https://i0.hdslb.com/a.jpg  ".to_string(),
                title: format!("  标题{i}  "),
                added_at: 1700000000 + i as u64,
            })
            .collect();
        // 非法 room_id <= 0 必须丢弃
        rooms.push(FavoriteLiveRoomRecord {
            room_id: 0,
            uname: "无效".to_string(),
            face: "".to_string(),
            title: "".to_string(),
            added_at: 9999999999,
        });
        rooms.push(FavoriteLiveRoomRecord {
            room_id: -5,
            uname: "负数".to_string(),
            face: "".to_string(),
            title: "".to_string(),
            added_at: 9999999999,
        });
        // 重复 room_id 保留 updated_at / added_at 最新的一条
        let dup_id = (1000 + MAX_FAVORITE_LIVE_ROOMS + 14) as i64;
        rooms.push(FavoriteLiveRoomRecord {
            room_id: dup_id,
            uname: "旧昵称".to_string(),
            face: "".to_string(),
            title: "旧标题".to_string(),
            added_at: 100,
        });

        let tmp_dir = std::env::temp_dir().join(format!(
            "bilipure_storage_live_fav_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = fs::remove_dir_all(&tmp_dir);
        let storage = AppStorage::load_or_init(tmp_dir.clone()).unwrap();
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let mut data = storage.get_local_data().await;
            data.favorite_live_rooms = rooms;
            let saved = storage.save_local_data(data).await.unwrap();
            assert_eq!(saved.favorite_live_rooms.len(), MAX_FAVORITE_LIVE_ROOMS);
            assert_eq!(saved.favorite_live_rooms[0].room_id, dup_id);
            assert_eq!(
                saved.favorite_live_rooms[0].uname,
                format!("主播{}", MAX_FAVORITE_LIVE_ROOMS + 14)
            );
            assert_eq!(saved.favorite_live_rooms[0].face, "https://i0.hdslb.com/a.jpg");
            assert!(saved.favorite_live_rooms.iter().all(|r| r.room_id > 0));

            let exported = storage.export_backup_json().await.unwrap();
            assert!(exported.contains("\"favoriteLiveRooms\""));
            let imported = storage.import_backup_json(&exported).await.unwrap();
            assert_eq!(imported.favorite_live_rooms.len(), MAX_FAVORITE_LIVE_ROOMS);
        });
        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn test_disable_hardware_acceleration_default_and_compat() {
        let legacy: AppSettings = serde_json::from_str(r#"{"theme":"dark"}"#).unwrap();
        assert!(!legacy.disable_hardware_acceleration);

        let enabled: AppSettings =
            serde_json::from_str(r#"{"disableHardwareAcceleration":true}"#).unwrap();
        assert!(enabled.disable_hardware_acceleration);
    }

    #[test]
    fn test_atomic_write_bytes_concurrent_and_corrupt_backup() {
        let dir = std::env::temp_dir().join(format!("bilipure_atomic_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let target = dir.join("concurrent.json");
        let mut handles = Vec::new();
        for i in 0..8 {
            let p = target.clone();
            handles.push(std::thread::spawn(move || {
                for j in 0..10 {
                    let payload = format!(r#"{{"worker":{i},"iter":{j}}}"#);
                    atomic_write_bytes(&p, payload.as_bytes()).unwrap();
                }
            }));
        }
        for h in handles {
            h.join().unwrap();
        }
        let final_text = fs::read_to_string(&target).unwrap();
        let _: serde_json::Value = serde_json::from_str(&final_text).unwrap();
        // 确认无残留 .tmp 文件
        let tmp_count = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .count();
        assert_eq!(tmp_count, 0);

        // 损坏 JSON 应自动生成 .corrupt-*.bak 备份
        let bad_local = dir.join("local_data.json");
        fs::write(&bad_local, b"{corrupt-json").unwrap();
        let _ = AppStorage::load_or_init(dir.clone()).unwrap();
        let bak_count = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| {
                let n = e.file_name().to_string_lossy().into_owned();
                n.starts_with("local_data.json.corrupt-") && n.ends_with(".bak")
            })
            .count();
        assert!(bak_count >= 1);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_concurrent_upsert_and_clear_cookies_never_resurrect_session() {
        let dir = std::env::temp_dir().join(format!(
            "bilipure_cookie_race_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        let storage = Arc::new(AppStorage::load_or_init(dir.clone()).unwrap());
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let mut tasks = Vec::new();
            for i in 0..10 {
                let s = Arc::clone(&storage);
                tasks.push(tokio::spawn(async move {
                    let mut map = HashMap::new();
                    map.insert("SESSDATA".to_string(), format!("sess_{i}"));
                    s.upsert_cookies(map).await.unwrap();
                }));
            }
            for h in tasks {
                h.await.unwrap();
            }
            // 最终执行登出清理，磁盘与内存必须严格一致且不含 SESSDATA
            storage.clear_auth_cookies().await.unwrap();
            assert!(!storage.is_logged_in().await);
            let reloaded = AppStorage::load_or_init(dir.clone()).unwrap();
            assert!(!reloaded.is_logged_in().await);
        });
        let _ = fs::remove_dir_all(&dir);
    }
}
