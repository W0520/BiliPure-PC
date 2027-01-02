pub mod ad_filter;
pub mod ai_bridge;
pub mod ai_companion;
pub mod ai_sponsor;
pub mod app_error;
pub mod bili_client;
pub mod bili_protocol;
pub mod cache;
pub mod commands;
pub mod crypto;
pub mod danmaku;
pub mod diagnostics;
pub mod downloader;
pub mod global_hotkeys;
pub mod live;
pub mod live_danmaku;
pub mod proxy;
pub mod single_instance;
pub mod sponsorblock;
pub mod storage;
pub mod subtitle_translator;
pub mod updater;
pub mod wbi;
pub mod whisper_asr;

use bili_client::BiliClient;
use commands::AppState;
use downloader::DownloadManager;
use std::sync::Arc;
use storage::AppStorage;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager, PhysicalPosition, PhysicalSize, Position, Size, WindowEvent,
};
use tauri_plugin_window_state::{AppHandleExt, Builder as WindowStateBuilder, StateFlags};

fn window_state_flags() -> StateFlags {
    // 排除 VISIBLE，避免托盘隐藏或异常不可见状态被持久化导致下次启动窗口无法显示
    StateFlags::all().difference(StateFlags::VISIBLE)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct RectBounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

fn compute_clamped_window_rect(
    outer_pos: PhysicalPosition<i32>,
    outer_size: PhysicalSize<u32>,
    work_area_pos: PhysicalPosition<i32>,
    work_area_size: PhysicalSize<u32>,
    scale_factor: f64,
) -> RectBounds {
    let wa_left = work_area_pos.x;
    let wa_top = work_area_pos.y;
    let wa_w = work_area_size.width.max(1);
    let wa_h = work_area_size.height.max(1);
    let wa_right = wa_left + wa_w as i32;
    let wa_bottom = wa_top + wa_h as i32;

    let scale = scale_factor.max(1.0);
    let min_w = ((960.0 * scale).round() as u32).min(wa_w);
    let min_h = ((600.0 * scale).round() as u32).min(wa_h);

    let target_w = outer_size.width.clamp(min_w, wa_w);
    let target_h = outer_size.height.clamp(min_h, wa_h);

    let win_right = outer_pos.x.saturating_add(target_w as i32);
    let win_bottom = outer_pos.y.saturating_add(target_h as i32);
    let intersects_work_area =
        win_right > wa_left && outer_pos.x < wa_right && win_bottom > wa_top && outer_pos.y < wa_bottom;

    let (new_x, new_y) = if !intersects_work_area {
        (
            wa_left + ((wa_w as i32 - target_w as i32).max(0)) / 2,
            wa_top + ((wa_h as i32 - target_h as i32).max(0)) / 2,
        )
    } else {
        let max_x = (wa_right - target_w as i32).max(wa_left);
        let max_y = (wa_bottom - target_h as i32).max(wa_top);
        (
            outer_pos.x.clamp(wa_left, max_x),
            outer_pos.y.clamp(wa_top, max_y),
        )
    };

    RectBounds {
        x: new_x,
        y: new_y,
        width: target_w,
        height: target_h,
    }
}

fn select_best_monitor_work_area(
    outer_pos: PhysicalPosition<i32>,
    outer_size: PhysicalSize<u32>,
    monitors: &[(PhysicalPosition<i32>, PhysicalSize<u32>, f64)],
    primary_idx: Option<usize>,
) -> Option<usize> {
    if monitors.is_empty() {
        return None;
    }
    let win_left = outer_pos.x as i64;
    let win_top = outer_pos.y as i64;
    let win_right = win_left + outer_size.width as i64;
    let win_bottom = win_top + outer_size.height as i64;
    let title_bottom = win_top + (outer_size.height.min(80) as i64);

    let mut best: Option<(usize, i64)> = None;
    for (idx, (wa_pos, wa_size, _scale)) in monitors.iter().enumerate() {
        let wa_left = wa_pos.x as i64;
        let wa_top = wa_pos.y as i64;
        let wa_right = wa_left + wa_size.width as i64;
        let wa_bottom = wa_top + wa_size.height as i64;

        let inter_w = win_right.min(wa_right) - win_left.max(wa_left);
        let inter_h = win_bottom.min(wa_bottom) - win_top.max(wa_top);
        let title_h = title_bottom.min(wa_bottom) - win_top.max(wa_top);

        // 仅当窗口有足够面积且顶部标题栏可拖动区域落在有效工作区内，才视为仍停留在有效屏幕
        if inter_w >= 120 && inter_h >= 60 && title_h >= 24 {
            let area = inter_w * inter_h;
            if best.is_none_or(|(_, best_area)| area > best_area) {
                best = Some((idx, area));
            }
        }
    }

    best.map(|(i, _)| i)
        .or_else(|| primary_idx.filter(|&i| i < monitors.len()))
        .or(Some(0))
}

fn clamp_window_to_work_area(win: &tauri::WebviewWindow) {
    if win.is_maximized().unwrap_or(false)
        || win.is_fullscreen().unwrap_or(false)
        || win.is_minimized().unwrap_or(false)
    {
        return;
    }

    let Ok(outer_size) = win.outer_size() else {
        return;
    };
    let Ok(outer_pos) = win.outer_position() else {
        return;
    };

    let monitors = win.available_monitors().unwrap_or_default();
    let primary = win.primary_monitor().ok().flatten();
    let rects: Vec<(PhysicalPosition<i32>, PhysicalSize<u32>, f64)> = monitors
        .iter()
        .map(|m| {
            let wa = m.work_area();
            (wa.position, wa.size, m.scale_factor())
        })
        .collect();
    let primary_idx = primary.as_ref().and_then(|p| {
        let p_wa = p.work_area();
        rects.iter().position(|(pos, sz, _)| *pos == p_wa.position && *sz == p_wa.size)
    });

    let Some(selected) = select_best_monitor_work_area(outer_pos, outer_size, &rects, primary_idx)
        .map(|i| rects[i])
        .or_else(|| {
            primary.as_ref().map(|p| {
                let wa = p.work_area();
                (wa.position, wa.size, p.scale_factor())
            })
        })
    else {
        return;
    };

    let target = compute_clamped_window_rect(outer_pos, outer_size, selected.0, selected.1, selected.2);

    if target.width != outer_size.width || target.height != outer_size.height {
        let inner_size = win.inner_size().unwrap_or(outer_size);
        let frame_w = outer_size.width.saturating_sub(inner_size.width);
        let frame_h = outer_size.height.saturating_sub(inner_size.height);
        let _ = win.set_size(Size::Physical(PhysicalSize {
            width: target.width.saturating_sub(frame_w).max(1),
            height: target.height.saturating_sub(frame_h).max(1),
        }));
    }

    if target.x != outer_pos.x || target.y != outer_pos.y {
        let _ = win.set_position(Position::Physical(PhysicalPosition {
            x: target.x,
            y: target.y,
        }));
    }
}

fn show_and_focus_main_window(win: &tauri::WebviewWindow) {
    if win.is_minimized().unwrap_or(false) {
        let _ = win.unminimize();
    }
    let _ = win.show();
    let _ = win.set_focus();
    #[cfg(target_os = "windows")]
    {
        use std::ffi::c_void;
        const SW_SHOW: i32 = 5;
        const SW_RESTORE: i32 = 9;
        #[link(name = "user32")]
        extern "system" {
            fn IsIconic(h_wnd: *mut c_void) -> i32;
            fn ShowWindow(h_wnd: *mut c_void, n_cmd_show: i32) -> i32;
            fn SetForegroundWindow(h_wnd: *mut c_void) -> i32;
        }
        if let Ok(hwnd) = win.hwnd() {
            let raw = hwnd.0 as *mut c_void;
            if !raw.is_null() {
                unsafe {
                    if IsIconic(raw) != 0 {
                        let _ = ShowWindow(raw, SW_RESTORE);
                    } else {
                        let _ = ShowWindow(raw, SW_SHOW);
                    }
                    let _ = SetForegroundWindow(raw);
                }
            }
        }
    }
}

/// 纯函数：根据显示器整屏区域 `rc_monitor` 与工作区 `rc_work`（已排除任务栏），
/// 计算 `MINMAXINFO` 所需的 `(ptMaxPosition.x, ptMaxPosition.y, ptMaxSize.x, ptMaxSize.y)`。
#[cfg_attr(not(any(target_os = "windows", test)), allow(dead_code))]
fn compute_workarea_minmax(
    rc_monitor: (i32, i32, i32, i32),
    rc_work: (i32, i32, i32, i32),
) -> Option<(i32, i32, i32, i32)> {
    let work_w = rc_work.2 - rc_work.0;
    let work_h = rc_work.3 - rc_work.1;
    if work_w <= 0 || work_h <= 0 {
        return None;
    }
    let pos_x = rc_work.0 - rc_monitor.0;
    let pos_y = rc_work.1 - rc_monitor.1;
    Some((pos_x, pos_y, work_w, work_h))
}

#[cfg(target_os = "windows")]
mod workarea_hook {
    use super::compute_workarea_minmax;
    use std::ffi::c_void;
    use std::mem;

    const WM_GETMINMAXINFO: u32 = 0x0024;
    const WM_WINDOWPOSCHANGING: u32 = 0x0046;
    const WM_NCDESTROY: u32 = 0x0082;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOMOVE: u32 = 0x0002;
    const MONITOR_DEFAULTTONEAREST: u32 = 2;
    const SUBCLASS_ID: usize = 0xB111_0001;

    #[repr(C)]
    struct WindowPos {
        hwnd: *mut c_void,
        hwnd_insert_after: *mut c_void,
        x: i32,
        y: i32,
        cx: i32,
        cy: i32,
        flags: u32,
    }

    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    struct Point {
        x: i32,
        y: i32,
    }

    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    struct Rect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }

    #[repr(C)]
    struct MinMaxInfo {
        pt_reserved: Point,
        pt_max_size: Point,
        pt_max_position: Point,
        pt_min_track_size: Point,
        pt_max_track_size: Point,
    }

    #[repr(C)]
    struct MonitorInfo {
        cb_size: u32,
        rc_monitor: Rect,
        rc_work: Rect,
        dw_flags: u32,
    }

    type SubclassProc = Option<
        unsafe extern "system" fn(
            hwnd: *mut c_void,
            u_msg: u32,
            w_param: usize,
            l_param: isize,
            u_id_subclass: usize,
            dw_ref_data: usize,
        ) -> isize,
    >;

    #[link(name = "comctl32")]
    extern "system" {
        fn SetWindowSubclass(
            h_wnd: *mut c_void,
            pfn_subclass: SubclassProc,
            u_id_subclass: usize,
            dw_ref_data: usize,
        ) -> i32;
        fn RemoveWindowSubclass(
            h_wnd: *mut c_void,
            pfn_subclass: SubclassProc,
            u_id_subclass: usize,
        ) -> i32;
        fn DefSubclassProc(
            h_wnd: *mut c_void,
            u_msg: u32,
            w_param: usize,
            l_param: isize,
        ) -> isize;
    }

    #[link(name = "user32")]
    extern "system" {
        fn MonitorFromWindow(hwnd: *mut c_void, dw_flags: u32) -> *mut c_void;
        fn GetMonitorInfoW(h_monitor: *mut c_void, lpmi: *mut MonitorInfo) -> i32;
        fn IsZoomed(h_wnd: *mut c_void) -> i32;
    }

    unsafe fn get_monitor_rects(hwnd: *mut c_void) -> Option<((i32, i32, i32, i32), (i32, i32, i32, i32))> {
        let hmon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        if hmon.is_null() {
            return None;
        }
        let mut mi = MonitorInfo {
            cb_size: mem::size_of::<MonitorInfo>() as u32,
            rc_monitor: Rect::default(),
            rc_work: Rect::default(),
            dw_flags: 0,
        };
        if GetMonitorInfoW(hmon, &mut mi) == 0 {
            return None;
        }
        Some((
            (mi.rc_monitor.left, mi.rc_monitor.top, mi.rc_monitor.right, mi.rc_monitor.bottom),
            (mi.rc_work.left, mi.rc_work.top, mi.rc_work.right, mi.rc_work.bottom),
        ))
    }

    unsafe extern "system" fn workarea_subclass_proc(
        hwnd: *mut c_void,
        u_msg: u32,
        w_param: usize,
        l_param: isize,
        u_id_subclass: usize,
        _dw_ref_data: usize,
    ) -> isize {
        if u_msg == WM_NCDESTROY {
            let _ = RemoveWindowSubclass(hwnd, Some(workarea_subclass_proc), u_id_subclass);
            return DefSubclassProc(hwnd, u_msg, w_param, l_param);
        }

        if u_msg == WM_WINDOWPOSCHANGING && l_param != 0 && IsZoomed(hwnd) != 0 {
            let wp = &mut *(l_param as *mut WindowPos);
            if (wp.flags & (SWP_NOMOVE | SWP_NOSIZE)) != (SWP_NOMOVE | SWP_NOSIZE) {
                if let Some((_rc_m, rc_w)) = get_monitor_rects(hwnd) {
                    let work_w = rc_w.2 - rc_w.0;
                    let work_h = rc_w.3 - rc_w.1;
                    if work_w > 0 && work_h > 0 {
                        wp.x = rc_w.0;
                        wp.y = rc_w.1;
                        wp.cx = work_w;
                        wp.cy = work_h;
                        wp.flags &= !(SWP_NOMOVE | SWP_NOSIZE);
                    }
                }
            }
        }

        let ret = DefSubclassProc(hwnd, u_msg, w_param, l_param);
        if u_msg == WM_GETMINMAXINFO && l_param != 0 {
            if let Some((rc_m, rc_w)) = get_monitor_rects(hwnd) {
                if let Some((px, py, sw, sh)) = compute_workarea_minmax(rc_m, rc_w) {
                    let mmi = &mut *(l_param as *mut MinMaxInfo);
                    mmi.pt_max_position.x = px;
                    mmi.pt_max_position.y = py;
                    mmi.pt_max_size.x = sw;
                    mmi.pt_max_size.y = sh;
                }
            }
        }
        ret
    }

    pub fn install(win: &tauri::WebviewWindow) {
        if let Ok(hwnd) = win.hwnd() {
            let raw = hwnd.0 as *mut c_void;
            if !raw.is_null() {
                unsafe {
                    if SetWindowSubclass(raw, Some(workarea_subclass_proc), SUBCLASS_ID, 0) == 0 {
                        eprintln!("[workarea_hook] SetWindowSubclass 安装失败");
                    }
                }
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod workarea_hook {
    pub fn install(_win: &tauri::WebviewWindow) {}
}

const LOOPBACK_NO_PROXY_ENTRIES: &[&str] = &[
    "127.0.0.1",
    "localhost",
    "::1",
    "tauri.localhost",
    "ipc.localhost",
];

/// 纯函数：将本地回环与 Tauri 内部域名去重合并进已有 NO_PROXY 值，保留用户原有配置
fn merge_loopback_no_proxy(existing: Option<&str>) -> String {
    let mut entries: Vec<String> = Vec::new();
    let mut push_unique = |raw: &str| {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return;
        }
        if !entries.iter().any(|e| e.eq_ignore_ascii_case(trimmed)) {
            entries.push(trimmed.to_string());
        }
    };

    if let Some(val) = existing {
        for part in val.split([',', ';']) {
            push_unique(part);
        }
    }
    for required in LOOPBACK_NO_PROXY_ENTRIES {
        push_unique(required);
    }
    entries.join(",")
}

/// 在初始化 WebView2 及 HTTP 客户端前确保本地回环地址绕过系统代理
fn ensure_loopback_no_proxy_env() {
    let current = std::env::var("NO_PROXY")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            std::env::var("no_proxy")
                .ok()
                .filter(|s| !s.trim().is_empty())
        });
    let merged = merge_loopback_no_proxy(current.as_deref());
    std::env::set_var("NO_PROXY", &merged);
    std::env::set_var("no_proxy", &merged);
}

const BASE_WEBVIEW2_BROWSER_ARGS: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests --no-proxy-server";

fn read_disable_gpu_flag_from_local_data(path: &std::path::Path) -> bool {
    let Ok(raw) = std::fs::read_to_string(path) else {
        return false;
    };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return false;
    };
    val.pointer("/settings/disableHardwareAcceleration")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
}

fn merge_webview2_browser_args(
    existing: Option<&str>,
    base: &str,
    disable_gpu: bool,
) -> Option<String> {
    if !disable_gpu {
        return None;
    }
    let mut args: Vec<String> = Vec::new();
    let mut push_unique = |tok: &str| {
        let t = tok.trim();
        if t.is_empty() {
            return;
        }
        if !args.iter().any(|a| a == t) {
            args.push(t.to_string());
        }
    };
    for tok in base.split_whitespace() {
        push_unique(tok);
    }
    if let Some(ext) = existing {
        for tok in ext.split_whitespace() {
            push_unique(tok);
        }
    }
    push_unique("--disable-gpu");
    Some(args.join(" "))
}

/// 若用户开启了兼容渲染模式，在 WebView2 创建前合并追加 --disable-gpu（保留 PNA/no-proxy 基线参数）
fn ensure_webview2_compat_env() {
    #[cfg(target_os = "windows")]
    {
        let Some(appdata) = std::env::var_os("APPDATA") else {
            return;
        };
        let path = std::path::PathBuf::from(appdata)
            .join(crate::bili_protocol::APP_IDENTIFIER)
            .join("local_data.json");
        let disable_gpu = read_disable_gpu_flag_from_local_data(&path);
        let existing = std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").ok();
        if let Some(merged) =
            merge_webview2_browser_args(existing.as_deref(), BASE_WEBVIEW2_BROWSER_ARGS, disable_gpu)
        {
            std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", merged);
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let Some(instance_guard) = single_instance::try_acquire_or_wake_existing() else {
        return;
    };
    ensure_loopback_no_proxy_env();
    ensure_webview2_compat_env();

    tauri::Builder::default()
        .plugin(
            WindowStateBuilder::default()
                .with_state_flags(window_state_flags())
                .build(),
        )
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("获取应用数据目录失败: {e}"))?;

            let storage = Arc::new(AppStorage::load_or_init(app_data_dir)?);
            let diagnostics = Arc::new(diagnostics::DiagnosticLogBuffer::new());
            let stale_tmp_dir = storage.app_data_dir.clone();
            std::thread::spawn(move || {
                whisper_asr::cleanup_stale_whisper_tmp(&stale_tmp_dir);
            });

            let proxy_info = tauri::async_runtime::block_on(async {
                proxy::start_proxy_server(Arc::clone(&storage), Arc::clone(&diagnostics)).await
            })?;

            let client = BiliClient::new(
                Arc::clone(&storage),
                proxy_info.clone(),
                Arc::clone(&diagnostics),
            )?;
            let downloader = Arc::new(DownloadManager::new(
                Arc::clone(&storage),
                proxy_info.clone(),
            ));
            let global_hotkeys = Arc::new(global_hotkeys::GlobalHotkeyManager::new());
            let live_danmaku = Arc::new(live_danmaku::LiveDanmakuManager::new());

            tauri::async_runtime::block_on(async {
                downloader.restore_completed_files().await;
            });

            // 在窗口仍处于隐藏态时挂载工作区最大化钩子并约束工作区边界，随后显式显示，避免盖住任务栏或启动闪烁
            if let Some(win) = app.get_webview_window("main") {
                workarea_hook::install(&win);
                clamp_window_to_work_area(&win);
                show_and_focus_main_window(&win);
            }

            let wake_handle = app.handle().clone();
            instance_guard.start_wake_listener(Box::new(move || {
                let app_handle = wake_handle.clone();
                let _ = wake_handle.run_on_main_thread(move || {
                    if let Some(win) = app_handle.get_webview_window("main") {
                        clamp_window_to_work_area(&win);
                        show_and_focus_main_window(&win);
                    }
                });
            }));
            app.manage(instance_guard);

            app.manage(AppState {
                client,
                storage: Arc::clone(&storage),
                proxy: proxy_info,
                downloader,
                diagnostics: Arc::clone(&diagnostics),
                global_hotkeys: Arc::clone(&global_hotkeys),
                live_danmaku: Arc::clone(&live_danmaku),
            });

            let show_item = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "退出 BiliPure PC", true, None::<&str>)?;
            let tray_menu = Menu::with_items(app, &[&show_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&tray_menu)
                .tooltip("BiliPure PC - 纯净 B 站桌面端")
                .on_menu_event(|app_handle, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(win) = app_handle.get_webview_window("main") {
                            show_and_focus_main_window(&win);
                        }
                    }
                    "quit" => {
                        let state = app_handle.state::<AppState>();
                        state.global_hotkeys.clear();
                        let lm = Arc::clone(&state.live_danmaku);
                        let _ = tauri::async_runtime::block_on(async {
                            let _ = tokio::time::timeout(
                                std::time::Duration::from_millis(500),
                                subtitle_translator::cancel_all_translations(),
                            )
                            .await;
                            tokio::time::timeout(
                                std::time::Duration::from_millis(500),
                                lm.stop_all(),
                            )
                            .await
                        });
                        app_handle.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app_handle = tray.app_handle();
                        if let Some(win) = app_handle.get_webview_window("main") {
                            show_and_focus_main_window(&win);
                        }
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            tray_builder.build(app)?;

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let state = window.state::<AppState>();
                // 无锁读取原子缓存，彻底消除窗口事件回调中的 block_on 死锁风险
                if state.storage.get_close_behavior_cached() == "tray" {
                    let _ = window.app_handle().save_window_state(window_state_flags());
                    api.prevent_close();
                    let _ = window.hide();
                } else {
                    state.global_hotkeys.clear();
                    let lm = Arc::clone(&state.live_danmaku);
                    let _ = tauri::async_runtime::block_on(async {
                        let _ = tokio::time::timeout(
                            std::time::Duration::from_millis(500),
                            subtitle_translator::cancel_all_translations(),
                        )
                        .await;
                        tokio::time::timeout(
                            std::time::Duration::from_millis(500),
                            lm.stop_all(),
                        )
                        .await
                    });
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_proxy_info,
            commands::get_local_data,
            commands::save_local_data,
            commands::export_local_backup,
            commands::import_local_backup,
            commands::generate_qr_code,
            commands::poll_qr_code,
            commands::get_nav_user,
            commands::logout,
            commands::get_home_feed,
            commands::get_popular_videos,
            commands::get_ranking,
            commands::get_weekly_series,
            commands::get_weekly_detail,
            commands::get_precious_videos,
            commands::get_hot_search,
            commands::get_search_suggest,
            commands::search_videos,
            commands::search_advanced,
            commands::get_dynamic_portal,
            commands::get_dynamic_feed,
            commands::get_watch_history,
            commands::delete_watch_history,
            commands::report_play_progress,
            commands::get_watch_later,
            commands::toggle_watch_later,
            commands::remove_watch_later,
            commands::clear_watched_watch_later,
            commands::clear_all_watch_later,
            commands::get_fav_folders,
            commands::get_fav_resources,
            commands::get_message_unread,
            commands::get_message_feed,
            commands::get_pgc_season,
            commands::get_pgc_play_url,
            commands::follow_pgc_season,
            commands::get_pgc_follow_list,
            commands::get_pgc_index,
            commands::get_space_info,
            commands::get_space_videos,
            commands::get_space_seasons,
            commands::get_user_followings,
            commands::get_user_followers,
            commands::get_video_detail,
            commands::resolve_b23_short_url,
            commands::get_play_url,
            commands::get_player_v2,
            commands::get_videoshot,
            commands::get_danmaku_segment,
            commands::send_danmaku,
            commands::get_comments,
            commands::get_comment_replies,
            commands::post_comment,
            commands::like_comment,
            commands::hate_comment,
            commands::like_video,
            commands::coin_video,
            commands::triple_action,
            commands::register_gaia_vgate,
            commands::validate_gaia_vgate,
            commands::fav_video,
            commands::modify_relation,
            commands::get_sponsor_segments,
            commands::get_sponsor_segments_with_meta,
            commands::detect_ai_sponsor_segments,
            commands::get_cache_stats,
            commands::clear_backend_cache,
            commands::start_download_task,
            commands::pause_download_task,
            commands::resume_download_task,
            commands::delete_download_task,
            commands::get_download_tasks,
            commands::open_download_task_dir,
            commands::get_downloads_disk_usage,
            commands::open_downloads_root_dir,
            commands::open_app_data_dir,
            commands::pause_all_download_tasks,
            commands::resume_all_download_tasks,
            commands::clear_completed_download_tasks,
            commands::get_video_ai_conclusion,
            commands::fetch_subtitle_json,
            commands::export_ai_feed_pack,
            commands::ai_companion_summarize,
            commands::ai_companion_ask,
            commands::open_local_dir,
            commands::get_cached_translated_subtitles,
            commands::translate_subtitle_track,
            commands::test_translate_api_connection,
            commands::get_cached_whisper_transcript,
            commands::transcribe_video_audio,
            commands::get_ffmpeg_status,
            commands::get_diagnostic_report,
            commands::open_feedback_url,
            commands::open_bili_video_url,
            commands::sync_desktop_player_hotkeys,
            commands::check_github_update,
            commands::download_and_apply_update,
            commands::open_release_url,
            commands::exit_app_for_update,
            commands::get_live_following,
            commands::get_live_room_info,
            commands::get_live_play_url,
            commands::get_live_danmu_history,
            commands::send_live_danmaku,
            commands::start_live_danmaku,
            commands::stop_live_danmaku,
        ])
        .run(tauri::generate_context!())
        .expect("启动 BiliPure PC 失败");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_window_state_flags_excludes_visible() {
        let flags = window_state_flags();
        assert!(!flags.contains(StateFlags::VISIBLE));
        assert!(flags.contains(StateFlags::SIZE));
        assert!(flags.contains(StateFlags::POSITION));
        assert!(flags.contains(StateFlags::MAXIMIZED));
    }

    #[test]
    fn test_clamp_window_keeps_valid_bounds_unchanged() {
        // 2560x1440 @ 150% DPI，工作区 2560x1368；窗口 1920x1140（逻辑 1280x760）居中
        let res = compute_clamped_window_rect(
            PhysicalPosition::new(320, 114),
            PhysicalSize::new(1920, 1140),
            PhysicalPosition::new(0, 0),
            PhysicalSize::new(2560, 1368),
            1.5,
        );
        assert_eq!(
            res,
            RectBounds {
                x: 320,
                y: 114,
                width: 1920,
                height: 1140,
            }
        );
    }

    #[test]
    fn test_clamp_window_shrinks_and_pulls_back_from_taskbar_and_right_edge() {
        // 1920x1080 @ 150% DPI，工作区 1920x1008
        let res = compute_clamped_window_rect(
            PhysicalPosition::new(400, 100),
            PhysicalSize::new(1920, 1140),
            PhysicalPosition::new(0, 0),
            PhysicalSize::new(1920, 1008),
            1.5,
        );
        assert_eq!(
            res,
            RectBounds {
                x: 0,
                y: 0,
                width: 1920,
                height: 1008,
            }
        );

        // 小窗右侧与底边越界（含压住任务栏）时被拉回工作区
        let res2 = compute_clamped_window_rect(
            PhysicalPosition::new(1800, 900),
            PhysicalSize::new(1500, 950),
            PhysicalPosition::new(0, 0),
            PhysicalSize::new(2560, 1368),
            1.5,
        );
        assert_eq!(
            res2,
            RectBounds {
                x: 1060,
                y: 418,
                width: 1500,
                height: 950,
            }
        );
    }

    #[test]
    fn test_clamp_window_recenters_offscreen_window() {
        // 断开副屏后的离屏坐标（例如 x = 3200）自动居中回主屏工作区
        let res = compute_clamped_window_rect(
            PhysicalPosition::new(3200, 200),
            PhysicalSize::new(1600, 1000),
            PhysicalPosition::new(0, 0),
            PhysicalSize::new(2560, 1368),
            1.5,
        );
        assert_eq!(
            res,
            RectBounds {
                x: 480,
                y: 184,
                width: 1600,
                height: 1000,
            }
        );
    }

    #[test]
    fn test_select_best_monitor_for_unplugged_and_partial_windows() {
        let primary = (PhysicalPosition::new(0, 0), PhysicalSize::new(1920, 1032), 1.0);
        let secondary = (PhysicalPosition::new(1920, 0), PhysicalSize::new(1920, 1032), 1.0);

        // 1. 副屏已拔除，窗口落在左侧 -1920 或右侧 2560 → 强制回退主屏并居中
        let monitors_single = [primary];
        assert_eq!(
            select_best_monitor_work_area(
                PhysicalPosition::new(-1920, 100),
                PhysicalSize::new(1280, 760),
                &monitors_single,
                Some(0),
            ),
            Some(0)
        );
        let centered = compute_clamped_window_rect(
            PhysicalPosition::new(2560, 100),
            PhysicalSize::new(1280, 760),
            primary.0,
            primary.1,
            primary.2,
        );
        assert_eq!(centered.x, 320);
        assert_eq!(centered.y, 136);

        // 2. 窗口仅在主屏右边缘露出 30px → 回退主屏（随后由 clamp 拉回完整工作区）
        assert_eq!(
            select_best_monitor_work_area(
                PhysicalPosition::new(1890, 100),
                PhysicalSize::new(1280, 760),
                &monitors_single,
                Some(0),
            ),
            Some(0)
        );

        // 3. 正常双屏副屏居中窗口 → 保留在副屏（索引 1）
        let monitors_dual = [primary, secondary];
        assert_eq!(
            select_best_monitor_work_area(
                PhysicalPosition::new(2200, 120),
                PhysicalSize::new(1280, 760),
                &monitors_dual,
                Some(0),
            ),
            Some(1)
        );
    }

    #[test]
    fn test_compute_workarea_minmax_excludes_taskbar() {
        // 主屏 1920x1080，底部任务栏 48px
        assert_eq!(
            compute_workarea_minmax((0, 0, 1920, 1080), (0, 0, 1920, 1032)),
            Some((0, 0, 1920, 1032))
        );
        // 副屏偏移到右侧 2560x1440，顶部任务栏 40px
        assert_eq!(
            compute_workarea_minmax((1920, 0, 4480, 1440), (1920, 40, 4480, 1440)),
            Some((0, 40, 2560, 1400))
        );
        // 异常空工作区返回 None
        assert_eq!(compute_workarea_minmax((0, 0, 1920, 1080), (0, 0, 0, 0)), None);
    }

    #[test]
    fn test_merge_loopback_no_proxy() {
        assert_eq!(
            merge_loopback_no_proxy(None),
            "127.0.0.1,localhost,::1,tauri.localhost,ipc.localhost"
        );
        assert_eq!(
            merge_loopback_no_proxy(Some("internal.corp, LOCALHOST; *.local, 127.0.0.1")),
            "internal.corp,LOCALHOST,*.local,127.0.0.1,::1,tauri.localhost,ipc.localhost"
        );
    }

    #[test]
    fn test_webview2_compat_args_and_flag_reader() {
        assert_eq!(
            merge_webview2_browser_args(None, BASE_WEBVIEW2_BROWSER_ARGS, false),
            None
        );
        let merged = merge_webview2_browser_args(
            Some("--no-proxy-server --disable-gpu --lang=zh-CN"),
            BASE_WEBVIEW2_BROWSER_ARGS,
            true,
        )
        .unwrap();
        assert!(merged.contains("LocalNetworkAccessChecks"));
        assert!(merged.contains("--no-proxy-server"));
        assert!(merged.contains("--lang=zh-CN"));
        assert_eq!(merged.matches("--disable-gpu").count(), 1);
        assert_eq!(merged.matches("--no-proxy-server").count(), 1);

        let tmp = std::env::temp_dir().join(format!(
            "bilipure-gpu-flag-{}.json",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        assert!(!read_disable_gpu_flag_from_local_data(&tmp));
        std::fs::write(&tmp, r#"{"settings":{"disableHardwareAcceleration":true}}"#).unwrap();
        assert!(read_disable_gpu_flag_from_local_data(&tmp));
        std::fs::write(&tmp, r#"{"settings":{"disableHardwareAcceleration":false}}"#).unwrap();
        assert!(!read_disable_gpu_flag_from_local_data(&tmp));
        let _ = std::fs::remove_file(&tmp);
    }
}
