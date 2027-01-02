use crate::ai_bridge::{self, AiFeedExportRequest, AiFeedExportResult, SubtitleCueDto};
use crate::ai_companion::{
    self, AiCompanionAskRequest, AiCompanionAskResponse, AiCompanionSummarizeRequest,
    AiCompanionSummarizeResponse,
};
use crate::ai_sponsor::{self, AiSponsorDetectRequest, AiSponsorDetectResponse};
use crate::app_error::AppError;
use crate::bili_client::{BiliClient, FilteredResult};
use crate::cache::CacheStatsDto;
use crate::danmaku::DanmakuItem;
use crate::diagnostics::{self, DiagnosticLogBuffer, DiagnosticReportDto};
use crate::downloader::{self, DownloadManager, DownloadsDiskUsageDto, FfmpegStatusDto};
use crate::global_hotkeys::{GlobalHotkeyManager, GlobalHotkeySyncResult};
use crate::live::{self, LiveFollowingResponse, LivePlayUrlDto, LiveRoomInfoDto};
use crate::live_danmaku::{LiveDanmakuEvent, LiveDanmakuManager};
use crate::proxy::ProxyServerInfo;
use crate::sponsorblock::{self, SponsorSegment};
use crate::storage::{AppStorage, DownloadTaskRecord, LocalUserData};
use crate::subtitle_translator::{self, TranslatedSubtitleTrack};
use crate::updater::{self, UpdateCheckResult};
use crate::whisper_asr::{self, WhisperTranscriptResult};
use serde::Serialize;
use serde_json::Value;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};

pub struct AppState {
    pub client: BiliClient,
    pub storage: Arc<AppStorage>,
    pub proxy: ProxyServerInfo,
    pub downloader: Arc<DownloadManager>,
    pub diagnostics: Arc<DiagnosticLogBuffer>,
    pub global_hotkeys: Arc<GlobalHotkeyManager>,
    pub live_danmaku: Arc<LiveDanmakuManager>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyInfoDto {
    pub port: u16,
    pub token: String,
    pub base_url: String,
}

#[tauri::command]
pub fn get_proxy_info(state: State<'_, AppState>) -> ProxyInfoDto {
    ProxyInfoDto {
        port: state.proxy.port,
        token: state.proxy.token.clone(),
        base_url: format!("http://127.0.0.1:{}", state.proxy.port),
    }
}

#[tauri::command]
pub async fn get_local_data(state: State<'_, AppState>) -> Result<LocalUserData, String> {
    Ok(state.storage.get_local_data().await)
}

#[tauri::command]
pub async fn save_local_data(
    state: State<'_, AppState>,
    data: LocalUserData,
) -> Result<LocalUserData, String> {
    state.storage.save_local_data(data).await
}

#[tauri::command]
pub async fn export_local_backup(state: State<'_, AppState>) -> Result<String, String> {
    state.storage.export_backup_json().await
}

#[tauri::command]
pub async fn import_local_backup(
    state: State<'_, AppState>,
    raw_json: String,
) -> Result<LocalUserData, String> {
    state.storage.import_backup_json(&raw_json).await
}

// ==================== 登录与用户 ====================

#[tauri::command]
pub async fn generate_qr_code(state: State<'_, AppState>) -> Result<Value, String> {
    state.client.generate_qr_code().await
}

#[tauri::command]
pub async fn poll_qr_code(state: State<'_, AppState>, qrcode_key: String) -> Result<Value, String> {
    state.client.poll_qr_code(&qrcode_key).await
}

#[tauri::command]
pub async fn get_nav_user(state: State<'_, AppState>) -> Result<Value, String> {
    state.client.get_nav_user().await
}

#[tauri::command]
pub async fn logout(state: State<'_, AppState>) -> Result<(), String> {
    state.client.logout().await
}

// ==================== 首页 / 排行 / 每周必看 / 入站必刷 / 搜索 ====================

#[tauri::command]
pub async fn get_home_feed(
    state: State<'_, AppState>,
    fresh_idx: i32,
    rid: i32,
    ps: i32,
) -> Result<FilteredResult<Vec<Value>>, String> {
    let res = state.client.get_home_feed(fresh_idx, rid, ps).await;
    if let Err(ref e) = res {
        state.diagnostics.record_error("get_home_feed", e);
    }
    res
}

#[tauri::command]
pub async fn get_popular_videos(
    state: State<'_, AppState>,
    pn: i32,
    ps: i32,
) -> Result<FilteredResult<Vec<Value>>, String> {
    state.client.get_popular_videos(pn, ps).await
}

#[tauri::command]
pub async fn get_ranking(
    state: State<'_, AppState>,
    rid: i32,
) -> Result<FilteredResult<Vec<Value>>, String> {
    state.client.get_ranking(rid).await
}

#[tauri::command]
pub async fn get_weekly_series(state: State<'_, AppState>) -> Result<Value, String> {
    state.client.get_weekly_series().await
}

#[tauri::command]
pub async fn get_weekly_detail(
    state: State<'_, AppState>,
    number: i32,
) -> Result<FilteredResult<Value>, String> {
    state.client.get_weekly_detail(number).await
}

#[tauri::command]
pub async fn get_precious_videos(
    state: State<'_, AppState>,
) -> Result<FilteredResult<Vec<Value>>, String> {
    state.client.get_precious_videos().await
}

#[tauri::command]
pub async fn get_hot_search(state: State<'_, AppState>) -> Result<FilteredResult<Vec<Value>>, String> {
    state.client.get_hot_search().await
}

#[tauri::command]
pub async fn get_search_suggest(
    state: State<'_, AppState>,
    term: String,
) -> Result<Vec<Value>, String> {
    state.client.get_search_suggest(&term).await
}

#[tauri::command]
pub async fn search_videos(
    state: State<'_, AppState>,
    keyword: String,
    order: String,
    page: i32,
) -> Result<FilteredResult<Value>, String> {
    state
        .client
        .search_advanced(&keyword, "video", &order, 0, 0, page)
        .await
}

#[tauri::command]
pub async fn search_advanced(
    state: State<'_, AppState>,
    keyword: String,
    search_type: String,
    order: String,
    duration: i32,
    tids: i32,
    page: i32,
) -> Result<FilteredResult<Value>, String> {
    state
        .client
        .search_advanced(&keyword, &search_type, &order, duration, tids, page)
        .await
}

// ==================== 动态 / 个人中心 / 消息 ====================

#[tauri::command]
pub async fn get_dynamic_portal(state: State<'_, AppState>) -> Result<Value, String> {
    state.client.get_dynamic_portal().await
}

#[tauri::command]
pub async fn get_dynamic_feed(
    state: State<'_, AppState>,
    offset: Option<String>,
    type_filter: Option<String>,
    host_mid: Option<i64>,
) -> Result<FilteredResult<Value>, String> {
    let res = state
        .client
        .get_dynamic_feed(offset, type_filter, host_mid)
        .await;
    if let Err(ref e) = res {
        state.diagnostics.record_error("get_dynamic_feed", e);
    }
    res
}

#[tauri::command]
pub async fn get_watch_history(
    state: State<'_, AppState>,
    keyword: Option<String>,
    max: Option<i64>,
    view_at: Option<i64>,
    business: Option<String>,
) -> Result<Value, String> {
    state
        .client
        .get_watch_history(keyword, max, view_at, business)
        .await
}

#[tauri::command]
pub async fn delete_watch_history(
    state: State<'_, AppState>,
    kid: String,
) -> Result<Value, String> {
    state.client.delete_watch_history(&kid).await
}

#[tauri::command]
pub async fn report_play_progress(
    state: State<'_, AppState>,
    aid: i64,
    cid: i64,
    progress_secs: i64,
    epid: Option<i64>,
    sid: Option<i64>,
) -> Result<Value, String> {
    state
        .client
        .report_play_progress(aid, cid, progress_secs, epid, sid)
        .await
}

#[tauri::command]
pub async fn get_watch_later(state: State<'_, AppState>) -> Result<Value, String> {
    state.client.get_watch_later().await
}

#[tauri::command]
pub async fn toggle_watch_later(
    state: State<'_, AppState>,
    bvid: String,
    add: bool,
) -> Result<Value, String> {
    state.client.toggle_watch_later(&bvid, add).await
}

#[tauri::command]
pub async fn remove_watch_later(state: State<'_, AppState>, aid: u64) -> Result<Value, String> {
    state.client.remove_watch_later(aid).await
}

#[tauri::command]
pub async fn clear_watched_watch_later(state: State<'_, AppState>) -> Result<Value, String> {
    state.client.clear_watched_watch_later().await
}

#[tauri::command]
pub async fn clear_all_watch_later(state: State<'_, AppState>) -> Result<Value, String> {
    state.client.clear_all_watch_later().await
}

#[tauri::command]
pub async fn get_fav_folders(state: State<'_, AppState>, up_mid: i64) -> Result<Value, String> {
    state.client.get_fav_folders(up_mid).await
}

#[tauri::command]
pub async fn get_fav_resources(
    state: State<'_, AppState>,
    media_id: i64,
    pn: i32,
) -> Result<Value, String> {
    state.client.get_fav_resources(media_id, pn).await
}

#[tauri::command]
pub async fn get_message_unread(state: State<'_, AppState>) -> Result<Value, String> {
    state.client.get_message_unread().await
}

#[tauri::command]
pub async fn get_message_feed(state: State<'_, AppState>, kind: String) -> Result<Value, String> {
    state.client.get_message_feed(&kind).await
}

// ==================== 番剧 / 直播 / UP主空间 ====================

#[tauri::command]
pub async fn get_pgc_season(
    state: State<'_, AppState>,
    season_id: Option<i64>,
    ep_id: Option<i64>,
) -> Result<Value, String> {
    state.client.get_pgc_season(season_id, ep_id).await
}

#[tauri::command]
pub async fn get_pgc_play_url(
    state: State<'_, AppState>,
    ep_id: i64,
    cid: i64,
    qn: i64,
) -> Result<Value, String> {
    state.client.get_pgc_play_url(ep_id, cid, qn).await
}

#[tauri::command]
pub async fn follow_pgc_season(
    state: State<'_, AppState>,
    season_id: i64,
    follow: bool,
) -> Result<Value, String> {
    state.client.follow_pgc_season(season_id, follow).await
}

#[tauri::command]
pub async fn get_pgc_follow_list(
    state: State<'_, AppState>,
    vmid: i64,
    follow_type: i32,
    pn: i32,
    ps: i32,
) -> Result<Value, String> {
    state
        .client
        .get_pgc_follow_list(vmid, follow_type, pn, ps)
        .await
}

#[tauri::command]
pub async fn get_pgc_index(
    state: State<'_, AppState>,
    season_type: i32,
    page: i32,
    page_size: i32,
) -> Result<FilteredResult<Vec<Value>>, String> {
    state
        .client
        .get_pgc_index(season_type, page, page_size)
        .await
}

#[tauri::command]
pub async fn get_space_info(state: State<'_, AppState>, mid: i64) -> Result<Value, String> {
    state.client.get_space_info(mid).await
}

#[tauri::command]
pub async fn get_space_videos(
    state: State<'_, AppState>,
    mid: i64,
    order: String,
    pn: i32,
    keyword: Option<String>,
) -> Result<Value, String> {
    state.client.get_space_videos(mid, &order, pn, keyword).await
}

#[tauri::command]
pub async fn get_space_seasons(state: State<'_, AppState>, mid: i64) -> Result<Value, String> {
    state.client.get_space_seasons(mid).await
}

#[tauri::command]
pub async fn get_user_followings(
    state: State<'_, AppState>,
    vmid: i64,
    pn: Option<i32>,
    ps: Option<i32>,
) -> Result<Value, String> {
    state
        .client
        .get_user_followings(vmid, pn.unwrap_or(1), ps.unwrap_or(20))
        .await
}

#[tauri::command]
pub async fn get_user_followers(
    state: State<'_, AppState>,
    vmid: i64,
    pn: Option<i32>,
    ps: Option<i32>,
) -> Result<Value, String> {
    state
        .client
        .get_user_followers(vmid, pn.unwrap_or(1), ps.unwrap_or(20))
        .await
}

// ==================== 视频播放 / 弹幕 / 评论 / 互动 ====================

#[tauri::command]
pub async fn get_video_detail(
    state: State<'_, AppState>,
    id: String,
) -> Result<FilteredResult<Value>, String> {
    let res = state.client.get_video_detail(&id).await;
    if let Err(ref e) = res {
        state.diagnostics.record_error("get_video_detail", e);
    }
    res
}

#[tauri::command]
pub async fn resolve_b23_short_url(url: String) -> Result<String, String> {
    crate::bili_client::resolve_b23_short_url(&url).await
}

#[tauri::command]
pub async fn get_play_url(
    state: State<'_, AppState>,
    bvid: String,
    cid: i64,
    qn: i64,
) -> Result<Value, String> {
    let res = state.client.get_play_url(&bvid, cid, qn).await;
    if let Err(ref e) = res {
        state.diagnostics.record_error("get_play_url", e);
    }
    res
}

#[tauri::command]
pub async fn get_player_v2(
    state: State<'_, AppState>,
    bvid: String,
    cid: i64,
) -> Result<Value, String> {
    state.client.get_player_v2(&bvid, cid).await
}

#[tauri::command]
pub async fn get_videoshot(
    state: State<'_, AppState>,
    bvid: String,
    cid: i64,
) -> Result<Value, String> {
    state.client.get_videoshot(&bvid, cid).await
}

#[tauri::command]
pub async fn get_danmaku_segment(
    state: State<'_, AppState>,
    cid: i64,
    segment_index: i32,
) -> Result<Vec<DanmakuItem>, String> {
    state.client.get_danmaku_segment(cid, segment_index).await
}

#[tauri::command]
pub async fn send_danmaku(
    state: State<'_, AppState>,
    bvid: String,
    cid: i64,
    msg: String,
    progress_ms: i64,
    color: u32,
    mode: i32,
    fontsize: Option<i32>,
) -> Result<Value, String> {
    state
        .client
        .send_danmaku(&bvid, cid, &msg, progress_ms, color, mode, fontsize.unwrap_or(25))
        .await
}

#[tauri::command]
pub async fn get_comments(
    state: State<'_, AppState>,
    oid: i64,
    reply_type: Option<i32>,
    sort: i32,
    next_cursor: i64,
    pagination_offset: Option<String>,
) -> Result<FilteredResult<Value>, String> {
    state
        .client
        .get_comments(
            oid,
            reply_type.unwrap_or(1),
            sort,
            next_cursor,
            pagination_offset,
        )
        .await
}

#[tauri::command]
pub async fn get_comment_replies(
    state: State<'_, AppState>,
    oid: i64,
    reply_type: Option<i32>,
    root: i64,
    pn: i32,
) -> Result<Value, String> {
    state
        .client
        .get_comment_replies(oid, reply_type.unwrap_or(1), root, pn)
        .await
}

#[tauri::command]
pub async fn post_comment(
    state: State<'_, AppState>,
    oid: i64,
    reply_type: Option<i32>,
    message: String,
    root: Option<i64>,
    parent: Option<i64>,
) -> Result<Value, String> {
    state
        .client
        .post_comment(oid, reply_type.unwrap_or(1), &message, root, parent)
        .await
}

#[tauri::command]
pub async fn like_comment(
    state: State<'_, AppState>,
    oid: i64,
    reply_type: Option<i32>,
    rpid: i64,
    like: bool,
) -> Result<Value, String> {
    state
        .client
        .action_comment(
            oid,
            reply_type.unwrap_or(1),
            rpid,
            "https://api.bilibili.com/x/v2/reply/action",
            if like { 1 } else { 0 },
        )
        .await
}

#[tauri::command]
pub async fn hate_comment(
    state: State<'_, AppState>,
    oid: i64,
    reply_type: Option<i32>,
    rpid: i64,
    hate: bool,
) -> Result<Value, String> {
    state
        .client
        .action_comment(
            oid,
            reply_type.unwrap_or(1),
            rpid,
            "https://api.bilibili.com/x/v2/reply/hate",
            if hate { 1 } else { 0 },
        )
        .await
}

#[tauri::command]
pub async fn like_video(
    state: State<'_, AppState>,
    bvid: String,
    like: bool,
    aid: Option<i64>,
    gaia_vtoken: Option<String>,
) -> Result<Value, String> {
    state
        .client
        .like_video(&bvid, like, aid, gaia_vtoken.as_deref())
        .await
}

#[tauri::command]
pub async fn coin_video(
    state: State<'_, AppState>,
    bvid: String,
    multiply: i32,
    select_like: Option<bool>,
    aid: Option<i64>,
    gaia_vtoken: Option<String>,
) -> Result<Value, String> {
    state
        .client
        .coin_video(&bvid, multiply, select_like, aid, gaia_vtoken.as_deref())
        .await
}

#[tauri::command]
pub async fn triple_action(
    state: State<'_, AppState>,
    bvid: String,
    aid: Option<i64>,
    gaia_vtoken: Option<String>,
) -> Result<Value, String> {
    state
        .client
        .triple_action(&bvid, aid, gaia_vtoken.as_deref())
        .await
}

#[tauri::command]
pub async fn register_gaia_vgate(
    state: State<'_, AppState>,
    v_voucher: Option<String>,
) -> Result<crate::bili_client::GaiaRegisterResponse, String> {
    state
        .client
        .register_gaia_vgate(v_voucher.as_deref())
        .await
}

#[tauri::command]
pub async fn validate_gaia_vgate(
    state: State<'_, AppState>,
    token: String,
    challenge: String,
    validate: String,
    seccode: String,
) -> Result<crate::bili_client::GaiaValidateResponse, String> {
    state
        .client
        .validate_gaia_vgate(&token, &challenge, &validate, &seccode)
        .await
}

#[tauri::command]
pub async fn fav_video(
    state: State<'_, AppState>,
    rid: i64,
    add_media_ids: String,
    del_media_ids: String,
) -> Result<Value, String> {
    state
        .client
        .fav_video(rid, &add_media_ids, &del_media_ids)
        .await
}

#[tauri::command]
pub async fn modify_relation(
    state: State<'_, AppState>,
    fid: i64,
    follow: bool,
) -> Result<Value, String> {
    state.client.modify_relation(fid, follow).await
}

#[tauri::command]
pub async fn get_sponsor_segments(
    state: State<'_, AppState>,
    bvid: String,
    cid: Option<i64>,
    categories: Vec<String>,
    server_url: Option<String>,
) -> Result<Vec<SponsorSegment>, String> {
    let local = state.storage.get_local_data().await;
    let effective_server = server_url
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(local.settings.sponsor_server_url);
    Ok(sponsorblock::fetch_sponsor_segments(
        &state.client.http,
        &effective_server,
        &bvid,
        cid,
        &categories,
    )
    .await)
}

#[tauri::command]
pub async fn get_sponsor_segments_with_meta(
    state: State<'_, AppState>,
    bvid: String,
    cid: Option<i64>,
    categories: Vec<String>,
    server_url: Option<String>,
    allow_no_cid_fallback: Option<bool>,
) -> Result<sponsorblock::SponsorFetchResponse, String> {
    let local = state.storage.get_local_data().await;
    let effective_server = server_url
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(local.settings.sponsor_server_url);
    Ok(state
        .client
        .get_sponsor_segments_cached(
            &effective_server,
            &bvid,
            cid,
            &categories,
            allow_no_cid_fallback.unwrap_or(false),
        )
        .await)
}

#[tauri::command]
pub async fn get_cache_stats(state: State<'_, AppState>) -> Result<CacheStatsDto, AppError> {
    let rl = state.client.rate_limiter.status_snapshot().await;
    Ok(state.client.cache.stats(rl).await)
}

#[tauri::command]
pub async fn clear_backend_cache(state: State<'_, AppState>) -> Result<CacheStatsDto, AppError> {
    // 先取消全部后台翻译任务，防止删完缓存后被旧批次重新写回
    subtitle_translator::cancel_all_translations().await;
    let dir = state.storage.app_data_dir.clone();
    let _ = tokio::task::spawn_blocking(move || {
        ai_sponsor::clear_ai_sponsor_cache(&dir);
        ai_companion::clear_ai_companion_cache(&dir);
        subtitle_translator::clear_subtitle_cache(&dir);
        whisper_asr::clear_whisper_cache(&dir);
    })
    .await;
    let rl = state.client.rate_limiter.status_snapshot().await;
    Ok(state.client.cache.clear_all(rl).await)
}

#[tauri::command]
pub async fn detect_ai_sponsor_segments(
    state: State<'_, AppState>,
    req: AiSponsorDetectRequest,
) -> Result<AiSponsorDetectResponse, String> {
    let settings = state.storage.get_local_data().await.settings;
    let effective_model = if settings.ai_sponsor_model.trim().is_empty() {
        ai_sponsor::DEFAULT_AI_SPONSOR_MODEL.to_string()
    } else {
        settings.ai_sponsor_model
    };
    Ok(ai_sponsor::detect_ai_sponsor_segments(
        &state.storage.app_data_dir,
        &settings.subtitle_translate_base_url,
        &settings.subtitle_translate_api_key,
        &effective_model,
        req,
    )
    .await)
}

// ==================== 离线下载与缓存管理 ====================

#[tauri::command]
pub async fn start_download_task(
    app: AppHandle,
    state: State<'_, AppState>,
    bvid: String,
    cid: i64,
    page: i32,
    title: String,
    part_title: String,
    cover_url: String,
    qn: i64,
    quality_label: String,
    audio_only: Option<bool>,
) -> Result<DownloadTaskRecord, String> {
    let res = state
        .downloader
        .start_task(
            app,
            state.client.clone(),
            bvid,
            cid,
            page,
            title,
            part_title,
            cover_url,
            qn,
            quality_label,
            audio_only.unwrap_or(false),
        )
        .await;
    if let Err(ref e) = res {
        state.diagnostics.record_error("start_download_task", e);
    }
    res
}

#[tauri::command]
pub async fn pause_download_task(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<(), String> {
    state.downloader.pause_task(app, &task_id).await
}

#[tauri::command]
pub async fn resume_download_task(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<DownloadTaskRecord, String> {
    state
        .downloader
        .resume_task(app, state.client.clone(), &task_id)
        .await
}

#[tauri::command]
pub async fn delete_download_task(
    state: State<'_, AppState>,
    task_id: String,
    delete_files: bool,
) -> Result<(), String> {
    state.downloader.delete_task(&task_id, delete_files).await
}

#[tauri::command]
pub async fn get_download_tasks(state: State<'_, AppState>) -> Result<Vec<DownloadTaskRecord>, String> {
    Ok(state.storage.get_download_tasks().await)
}

#[tauri::command]
pub async fn open_download_task_dir(
    state: State<'_, AppState>,
    task_id: String,
) -> Result<(), String> {
    state.downloader.open_task_dir(&task_id).await
}

#[tauri::command]
pub async fn get_downloads_disk_usage(
    state: State<'_, AppState>,
) -> Result<DownloadsDiskUsageDto, String> {
    state.downloader.get_disk_usage().await
}

#[tauri::command]
pub async fn open_downloads_root_dir(state: State<'_, AppState>) -> Result<(), String> {
    state.downloader.open_downloads_root_dir().await
}

#[tauri::command]
pub async fn open_app_data_dir(state: State<'_, AppState>) -> Result<(), String> {
    let dir = state.storage.app_data_dir.clone();
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建应用数据目录失败: {e}"))?;
    ai_bridge::open_local_directory(&dir.to_string_lossy())
}

#[tauri::command]
pub async fn pause_all_download_tasks(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<usize, String> {
    state.downloader.pause_all_tasks(app).await
}

#[tauri::command]
pub async fn resume_all_download_tasks(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<DownloadTaskRecord>, String> {
    state
        .downloader
        .resume_all_tasks(app, state.client.clone())
        .await
}

#[tauri::command]
pub async fn clear_completed_download_tasks(
    state: State<'_, AppState>,
    delete_files: bool,
) -> Result<usize, String> {
    state.downloader.clear_completed_tasks(delete_files).await
}

// ==================== AI 摘要 / 投喂导出 / 字幕代理与翻译 ====================

#[tauri::command]
pub async fn get_video_ai_conclusion(
    state: State<'_, AppState>,
    bvid: String,
    cid: i64,
    up_mid: i64,
) -> Result<Value, String> {
    state.client.get_video_ai_conclusion(&bvid, cid, up_mid).await
}

#[tauri::command]
pub async fn fetch_subtitle_json(
    state: State<'_, AppState>,
    url: String,
) -> Result<Vec<SubtitleCueDto>, String> {
    state.client.fetch_subtitle_json(&url).await
}

#[tauri::command]
pub async fn export_ai_feed_pack(req: AiFeedExportRequest) -> Result<AiFeedExportResult, String> {
    tokio::task::spawn_blocking(move || ai_bridge::export_ai_feed_pack(req))
        .await
        .map_err(|e| format!("导出 AI 投喂包线程异常: {e}"))?
}

#[tauri::command]
pub async fn ai_companion_summarize(
    state: State<'_, AppState>,
    req: AiCompanionSummarizeRequest,
) -> Result<AiCompanionSummarizeResponse, String> {
    let settings = state.storage.get_local_data().await.settings;
    ai_companion::ensure_companion_enabled(settings.ai_companion_enabled)?;
    let res = ai_companion::summarize_video(
        &state.storage.app_data_dir,
        &settings.subtitle_translate_base_url,
        &settings.subtitle_translate_api_key,
        &settings.subtitle_translate_model,
        req,
    )
    .await;
    if let Err(ref e) = res {
        state.diagnostics.record_error("ai_companion_summarize", e);
    }
    res
}

#[tauri::command]
pub async fn ai_companion_ask(
    state: State<'_, AppState>,
    req: AiCompanionAskRequest,
) -> Result<AiCompanionAskResponse, String> {
    let settings = state.storage.get_local_data().await.settings;
    ai_companion::ensure_companion_enabled(settings.ai_companion_enabled)?;
    let res = ai_companion::ask_video(
        &settings.subtitle_translate_base_url,
        &settings.subtitle_translate_api_key,
        &settings.subtitle_translate_model,
        req,
    )
    .await;
    if let Err(ref e) = res {
        state.diagnostics.record_error("ai_companion_ask", e);
    }
    res
}

#[tauri::command]
pub async fn open_local_dir(path: String) -> Result<(), String> {
    ai_bridge::open_local_directory(&path)
}

#[tauri::command]
pub async fn get_cached_translated_subtitles(
    state: State<'_, AppState>,
    cid: i64,
) -> Result<Vec<TranslatedSubtitleTrack>, String> {
    Ok(subtitle_translator::list_cached_subtitles_for_cid(
        &state.storage.app_data_dir,
        cid,
    ))
}

#[tauri::command]
pub async fn translate_subtitle_track(
    app: AppHandle,
    state: State<'_, AppState>,
    cid: i64,
    src_lang: String,
    target_lang: String,
    cues: Vec<SubtitleCueDto>,
    current_time: Option<f64>,
    base_url: Option<String>,
    api_key: Option<String>,
    model: Option<String>,
) -> Result<TranslatedSubtitleTrack, String> {
    let settings = state.storage.get_local_data().await.settings;
    let effective_base = base_url
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(settings.subtitle_translate_base_url);
    let effective_key = api_key
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(settings.subtitle_translate_api_key);
    let effective_model = model
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(settings.subtitle_translate_model);
    let validated_base =
        subtitle_translator::validate_ai_base_url(&effective_base, &effective_key)?;

    let app_handle = app.clone();
    let on_progress = Arc::new(move |evt: subtitle_translator::SubtitleTranslationProgressEvent| {
        let _ = app_handle.emit("subtitle-translation-progress", evt);
    });

    let res = subtitle_translator::translate_subtitles_progressive(
        state.storage.app_data_dir.clone(),
        cid,
        &src_lang,
        &target_lang,
        cues,
        current_time.unwrap_or(0.0),
        &validated_base,
        &effective_key,
        &effective_model,
        on_progress,
    )
    .await;
    if let Err(ref e) = res {
        state.diagnostics.record_error("translate_subtitle_track", e);
    }
    res
}

#[tauri::command]
pub async fn test_translate_api_connection(
    base_url: String,
    api_key: String,
    model: String,
) -> Result<String, String> {
    let validated_base = subtitle_translator::validate_ai_base_url(&base_url, &api_key)?;
    subtitle_translator::test_openai_compatible_api(&validated_base, &api_key, &model).await
}

#[tauri::command]
pub async fn get_cached_whisper_transcript(
    state: State<'_, AppState>,
    bvid: String,
    cid: i64,
) -> Result<Option<WhisperTranscriptResult>, String> {
    Ok(whisper_asr::read_cached_transcript(
        &state.storage.app_data_dir,
        &bvid,
        cid,
    ))
}

#[tauri::command]
pub async fn transcribe_video_audio(
    app: AppHandle,
    state: State<'_, AppState>,
    bvid: String,
    cid: i64,
    force_refresh: Option<bool>,
) -> Result<WhisperTranscriptResult, String> {
    let settings = state.storage.get_local_data().await.settings;
    let app_handle = app.clone();
    let on_progress = Arc::new(move |evt: whisper_asr::WhisperTranscribeProgressEvent| {
        let _ = app_handle.emit("whisper-transcribe-progress", evt);
    });

    let res = whisper_asr::transcribe_video_audio(
        state.storage.app_data_dir.clone(),
        &state.client,
        &settings,
        &bvid,
        cid,
        force_refresh.unwrap_or(false),
        on_progress,
    )
    .await;
    if let Err(ref e) = res {
        state.diagnostics.record_error("transcribe_video_audio", e);
    }
    res
}

// ==================== 本机环境检测与脱敏诊断 ====================

#[tauri::command]
pub async fn get_ffmpeg_status() -> Result<FfmpegStatusDto, String> {
    tokio::task::spawn_blocking(downloader::detect_ffmpeg_status)
        .await
        .map_err(|e| format!("检测 ffmpeg 状态失败: {e}"))
}

#[tauri::command]
pub async fn get_diagnostic_report(
    state: State<'_, AppState>,
) -> Result<DiagnosticReportDto, String> {
    let local = state.storage.get_local_data().await;
    let cookies = state.storage.get_cookies_map().await;
    let dede_uid = cookies.get("DedeUserID").cloned();
    let rl = state.client.rate_limiter.status_snapshot().await;
    let cache_stats = state.client.cache.stats(rl).await;
    let ffmpeg = tokio::task::spawn_blocking(downloader::detect_ffmpeg_status)
        .await
        .unwrap_or(FfmpegStatusDto {
            available: false,
            version: None,
        });

    Ok(diagnostics::build_diagnostic_report(
        env!("CARGO_PKG_VERSION"),
        &local.settings,
        ffmpeg,
        cache_stats,
        &state.proxy.token,
        state.proxy.started && state.proxy.port > 0,
        dede_uid.as_deref(),
        &state.diagnostics,
    ))
}

#[tauri::command]
pub async fn open_feedback_url(url: String) -> Result<(), String> {
    diagnostics::open_feedback_url(&url)
}

#[tauri::command]
pub async fn open_bili_video_url(url: String) -> Result<(), String> {
    diagnostics::open_bili_video_url(&url)
}

#[tauri::command]
pub fn sync_desktop_player_hotkeys(
    app: AppHandle,
    state: State<'_, AppState>,
    enabled: bool,
    bindings: std::collections::HashMap<String, String>,
) -> Result<GlobalHotkeySyncResult, String> {
    state
        .global_hotkeys
        .sync_hotkeys(app, enabled, bindings)
}

// ==================== 手动版本检查与一键热更新 ====================

#[tauri::command]
pub async fn check_github_update() -> Result<UpdateCheckResult, String> {
    updater::check_github_update(env!("CARGO_PKG_VERSION")).await
}

#[tauri::command]
pub async fn download_and_apply_update(
    app: AppHandle,
    download_url: String,
    asset_name: String,
) -> Result<String, String> {
    updater::download_and_apply_update(app, download_url, asset_name).await
}

#[tauri::command]
pub async fn open_release_url(url: String) -> Result<(), String> {
    updater::open_release_url(&url)
}

#[tauri::command]
pub async fn exit_app_for_update(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    state.global_hotkeys.clear();
    let _ = tokio::time::timeout(
        std::time::Duration::from_millis(500),
        subtitle_translator::cancel_all_translations(),
    )
    .await;
    let lm = Arc::clone(&state.live_danmaku);
    let _ = tokio::time::timeout(std::time::Duration::from_millis(500), lm.stop_all()).await;
    app.exit(0);
    Ok(())
}

// ==================== 纯净直播间（关注列表 / 房间信息 / HLS 播放 / 纯净弹幕 WS） ====================

#[tauri::command]
pub async fn get_live_following(
    state: State<'_, AppState>,
    page: i32,
    page_size: i32,
) -> Result<LiveFollowingResponse, String> {
    live::get_live_following(&state.client, page, page_size).await
}

#[tauri::command]
pub async fn get_live_room_info(
    state: State<'_, AppState>,
    room_id: i64,
) -> Result<LiveRoomInfoDto, String> {
    live::get_live_room_info(&state.client, room_id).await
}

#[tauri::command]
pub async fn get_live_play_url(
    state: State<'_, AppState>,
    room_id: i64,
    qn: i64,
) -> Result<LivePlayUrlDto, String> {
    live::get_live_play_url(&state.client, room_id, qn).await
}

#[tauri::command]
pub async fn get_live_danmu_history(
    state: State<'_, AppState>,
    room_id: i64,
) -> Result<Vec<LiveDanmakuEvent>, String> {
    live::get_live_danmu_history(&state.client, room_id).await
}

#[tauri::command]
pub async fn send_live_danmaku(
    state: State<'_, AppState>,
    room_id: i64,
    msg: String,
) -> Result<Value, String> {
    live::send_live_danmaku(&state.client, room_id, msg).await
}

#[tauri::command]
pub async fn start_live_danmaku(
    app: AppHandle,
    state: State<'_, AppState>,
    room_id: i64,
) -> Result<(), String> {
    state
        .live_danmaku
        .start(app, state.client.clone(), room_id)
        .await
}

#[tauri::command]
pub async fn stop_live_danmaku(
    state: State<'_, AppState>,
    room_id: i64,
) -> Result<(), String> {
    state.live_danmaku.stop(room_id).await;
    Ok(())
}
