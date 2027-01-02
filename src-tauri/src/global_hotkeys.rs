//! 零依赖 Windows 原生桌面全局快捷键管理（user32 RegisterHotKey + 独立消息循环线程）
//! 仅在用户显式切换至「桌面全局可识别」模式时注册热键，切回「仅当前播放页」或退出时立即注销。

use serde::Serialize;
use std::collections::HashMap;
use std::sync::mpsc::{self, Sender};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalHotkeySyncResult {
    pub enabled: bool,
    pub registered_count: usize,
    pub failed_keys: Vec<String>,
}

/// 将前端规范化按键字符串解析为 Win32 `(modifiers, vk)`。
/// 注意：不包含 `MOD_NOREPEAT`，是否允许长按重复由调用方按动作类型决定。
pub fn parse_hotkey_to_win32(spec: &str) -> Option<(u32, u32)> {
    const MOD_ALT: u32 = 0x0001;
    const MOD_CONTROL: u32 = 0x0002;
    const MOD_SHIFT: u32 = 0x0004;

    let trimmed = spec.trim();
    if trimmed.is_empty() {
        return None;
    }

    let mut modifiers: u32 = 0;
    let mut vk: Option<u32> = None;

    for raw_part in trimmed.split('+') {
        let part = raw_part.trim();
        if part.is_empty() {
            return None;
        }
        let lower = part.to_ascii_lowercase();
        match lower.as_str() {
            "ctrl" | "control" => modifiers |= MOD_CONTROL,
            "meta" | "cmd" | "super" | "win" => modifiers |= 0x0008, // MOD_WIN
            "alt" | "option" => modifiers |= MOD_ALT,
            "shift" => modifiers |= MOD_SHIFT,
            _ => {
                if vk.is_some() {
                    return None;
                }
                vk = parse_base_key_to_vk(part);
                if vk.is_none() {
                    return None;
                }
            }
        }
    }

    Some((modifiers, vk?))
}

fn parse_base_key_to_vk(part: &str) -> Option<u32> {
    let lower = part.to_ascii_lowercase();
    match lower.as_str() {
        "space" | "spacebar" => return Some(0x20),
        "backspace" => return Some(0x08),
        "delete" | "del" => return Some(0x2E),
        "enter" => return Some(0x0D),
        "arrowleft" | "left" => return Some(0x25),
        "arrowup" | "up" => return Some(0x26),
        "arrowright" | "right" => return Some(0x27),
        "arrowdown" | "down" => return Some(0x28),
        "home" => return Some(0x24),
        "end" => return Some(0x23),
        "pageup" => return Some(0x21),
        "pagedown" => return Some(0x22),
        "[" | "【" => return Some(0xDB), // VK_OEM_4
        "]" | "】" => return Some(0xDD), // VK_OEM_6
        ";" => return Some(0xBA),        // VK_OEM_1
        "=" => return Some(0xBB),        // VK_OEM_PLUS
        "," => return Some(0xBC),        // VK_OEM_COMMA
        "-" => return Some(0xBD),        // VK_OEM_MINUS
        "." => return Some(0xBE),        // VK_OEM_PERIOD
        "/" => return Some(0xBF),        // VK_OEM_2
        "`" => return Some(0xC0),        // VK_OEM_3
        "\\" => return Some(0xDC),       // VK_OEM_5
        "'" => return Some(0xDE),        // VK_OEM_7
        _ => {}
    }

    if let Some(num_str) = lower.strip_prefix('f') {
        if let Ok(n) = num_str.parse::<u32>() {
            if (1..=12).contains(&n) {
                return Some(0x6F + n); // VK_F1 = 0x70
            }
        }
    }

    let chars: Vec<char> = part.chars().collect();
    if chars.len() == 1 {
        let ch = chars[0].to_ascii_uppercase();
        if ch.is_ascii_uppercase() || ch.is_ascii_digit() {
            return Some(ch as u32);
        }
    }

    None
}

#[allow(dead_code)]
fn action_allows_repeat(action_id: &str) -> bool {
    matches!(
        action_id,
        "volumeUp" | "volumeDown" | "seekBackward" | "seekForward"
    )
}

enum HotkeyCommand {
    Sync {
        app: AppHandle,
        enabled: bool,
        bindings: HashMap<String, String>,
        reply: Sender<GlobalHotkeySyncResult>,
    },
    Clear,
    Shutdown,
}

#[cfg(target_os = "windows")]
mod platform {
    use super::*;
    use std::ffi::c_void;
    use std::ptr;

    const WM_QUIT: u32 = 0x0012;
    const WM_HOTKEY: u32 = 0x0312;
    const WM_APP_WAKE: u32 = 0x8000 + 42;
    const PM_REMOVE: u32 = 0x0001;
    const MOD_NOREPEAT: u32 = 0x4000;

    #[repr(C)]
    #[derive(Default, Copy, Clone)]
    struct Point {
        x: i32,
        y: i32,
    }

    #[repr(C)]
    #[derive(Default, Copy, Clone)]
    struct Msg {
        hwnd: *mut c_void,
        message: u32,
        w_param: usize,
        l_param: isize,
        time: u32,
        pt: Point,
        l_private: u32,
    }

    #[link(name = "user32")]
    extern "system" {
        fn RegisterHotKey(h_wnd: *mut c_void, id: i32, fs_modifiers: u32, vk: u32) -> i32;
        fn UnregisterHotKey(h_wnd: *mut c_void, id: i32) -> i32;
        fn PeekMessageW(
            lp_msg: *mut Msg,
            h_wnd: *mut c_void,
            w_msg_filter_min: u32,
            w_msg_filter_max: u32,
            w_remove_msg: u32,
        ) -> i32;
        fn MsgWaitForMultipleObjectsEx(
            n_count: u32,
            p_handles: *const *mut c_void,
            dw_milliseconds: u32,
            dw_wake_mask: u32,
            dw_flags: u32,
        ) -> u32;
        fn PostThreadMessageW(
            id_thread: u32,
            msg: u32,
            w_param: usize,
            l_param: isize,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentThreadId() -> u32;
    }

    const QS_HOTKEY: u32 = 0x0080;
    const QS_POSTMESSAGE: u32 = 0x0008;

    pub struct Inner {
        tx: Option<Sender<HotkeyCommand>>,
        thread_id: u32,
        handle: Option<std::thread::JoinHandle<()>>,
    }

    impl Inner {
        pub fn new() -> Self {
            let (tx, rx) = mpsc::channel::<HotkeyCommand>();
            let (tid_tx, tid_rx) = mpsc::channel::<u32>();

            let spawned = std::thread::Builder::new()
                .name("bilipure-global-hotkeys".to_string())
                .spawn(move || unsafe {
                    // 强制初始化线程消息队列
                    let mut dummy = Msg::default();
                    let _ = PeekMessageW(&mut dummy, ptr::null_mut(), 0, 0, 0);
                    let tid = GetCurrentThreadId();
                    let _ = tid_tx.send(tid);

                    let mut registered: Vec<(i32, String)> = Vec::new();
                    let mut current_app: Option<AppHandle> = None;

                    let unregister_all = |items: &mut Vec<(i32, String)>| {
                        for (id, _) in items.drain(..) {
                            let _ = UnregisterHotKey(ptr::null_mut(), id);
                        }
                    };

                    loop {
                        // 处理所有待办控制指令
                        while let Ok(cmd) = rx.try_recv() {
                            match cmd {
                                HotkeyCommand::Sync {
                                    app,
                                    enabled,
                                    bindings,
                                    reply,
                                } => {
                                    unregister_all(&mut registered);
                                    current_app = Some(app);
                                    let mut failed_keys = Vec::new();

                                    if enabled {
                                        let mut next_id: i32 = 1;
                                        let mut entries: Vec<(String, String)> =
                                            bindings.into_iter().collect();
                                        entries.sort_by(|a, b| a.0.cmp(&b.0));

                                        for (action_id, spec) in entries {
                                            if spec.trim().is_empty() {
                                                continue;
                                            }
                                            let Some((mut mods, vk)) = parse_hotkey_to_win32(&spec)
                                            else {
                                                failed_keys.push(format!("{action_id}: {spec}"));
                                                continue;
                                            };
                                            if !action_allows_repeat(&action_id) {
                                                mods |= MOD_NOREPEAT;
                                            }
                                            let id = next_id;
                                            next_id += 1;
                                            let ok =
                                                RegisterHotKey(ptr::null_mut(), id, mods, vk) != 0;
                                            if ok {
                                                registered.push((id, action_id));
                                            } else {
                                                failed_keys.push(format!("{action_id}: {spec}"));
                                            }
                                        }
                                    }

                                    let _ = reply.send(GlobalHotkeySyncResult {
                                        enabled,
                                        registered_count: registered.len(),
                                        failed_keys,
                                    });
                                }
                                HotkeyCommand::Clear => {
                                    unregister_all(&mut registered);
                                }
                                HotkeyCommand::Shutdown => {
                                    unregister_all(&mut registered);
                                    return;
                                }
                            }
                        }

                        // 消费全部 WM_HOTKEY / 唤醒消息
                        let mut msg = Msg::default();
                        while PeekMessageW(&mut msg, ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                            if msg.message == WM_QUIT {
                                unregister_all(&mut registered);
                                return;
                            }
                            if msg.message == WM_HOTKEY {
                                let id = msg.w_param as i32;
                                if let (Some(app), Some((_, action_id))) = (
                                    current_app.as_ref(),
                                    registered.iter().find(|(rid, _)| *rid == id),
                                ) {
                                    let _ = app.emit("global-player-hotkey", action_id.clone());
                                }
                            }
                        }

                        // 等待热键消息或控制指令唤醒（50ms 超时兼顾低占用与指令及时响应）
                        let _ = MsgWaitForMultipleObjectsEx(
                            0,
                            ptr::null(),
                            50,
                            QS_HOTKEY | QS_POSTMESSAGE,
                            0,
                        );
                    }
                });

            match spawned {
                Ok(handle) => {
                    let thread_id = tid_rx
                        .recv_timeout(std::time::Duration::from_secs(2))
                        .unwrap_or(0);
                    Self {
                        tx: Some(tx),
                        thread_id,
                        handle: Some(handle),
                    }
                }
                Err(err) => {
                    eprintln!("[global_hotkeys] 启动桌面全局热键线程失败，已降级禁用: {err}");
                    Self {
                        tx: None,
                        thread_id: 0,
                        handle: None,
                    }
                }
            }
        }

        pub fn wake(&self) {
            if self.thread_id != 0 {
                unsafe {
                    let _ = PostThreadMessageW(self.thread_id, WM_APP_WAKE, 0, 0);
                }
            }
        }

        pub fn sync(
            &self,
            app: AppHandle,
            enabled: bool,
            bindings: HashMap<String, String>,
        ) -> Result<GlobalHotkeySyncResult, String> {
            let Some(ref tx) = self.tx else {
                return Err("桌面全局热键线程未启动，已降级禁用".to_string());
            };
            if self.thread_id == 0 {
                return Err("桌面全局热键线程初始化异常，请重启应用重试".to_string());
            }
            let (reply_tx, reply_rx) = mpsc::channel();
            tx.send(HotkeyCommand::Sync {
                app,
                enabled,
                bindings,
                reply: reply_tx,
            })
            .map_err(|e| format!("发送全局热键指令失败: {e}"))?;
            self.wake();
            reply_rx
                .recv_timeout(std::time::Duration::from_secs(2))
                .map_err(|e| format!("同步桌面全局热键超时: {e}"))
        }

        pub fn clear(&self) {
            if let Some(ref tx) = self.tx {
                let _ = tx.send(HotkeyCommand::Clear);
                self.wake();
            }
        }

        pub fn shutdown(&mut self) {
            if let Some(tx) = self.tx.take() {
                let _ = tx.send(HotkeyCommand::Shutdown);
                self.wake();
            }
            if let Some(handle) = self.handle.take() {
                let _ = handle.join();
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod platform {
    use super::*;

    pub struct Inner;

    impl Inner {
        pub fn new() -> Self {
            Self
        }
        pub fn sync(
            &self,
            _app: AppHandle,
            enabled: bool,
            _bindings: HashMap<String, String>,
        ) -> Result<GlobalHotkeySyncResult, String> {
            Ok(GlobalHotkeySyncResult {
                enabled,
                registered_count: 0,
                failed_keys: Vec::new(),
            })
        }
        pub fn clear(&self) {}
        pub fn shutdown(&mut self) {}
    }
}

pub struct GlobalHotkeyManager {
    inner: Mutex<platform::Inner>,
}

impl GlobalHotkeyManager {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(platform::Inner::new()),
        }
    }

    pub fn sync_hotkeys(
        &self,
        app: AppHandle,
        enabled: bool,
        bindings: HashMap<String, String>,
    ) -> Result<GlobalHotkeySyncResult, String> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| "全局热键管理器锁异常".to_string())?;
        guard.sync(app, enabled, bindings)
    }

    pub fn clear(&self) {
        if let Ok(guard) = self.inner.lock() {
            guard.clear();
        }
    }
}

impl Default for GlobalHotkeyManager {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for GlobalHotkeyManager {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.inner.lock() {
            guard.shutdown();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_hotkey_to_win32_bilibili_defaults() {
        assert_eq!(parse_hotkey_to_win32("Space"), Some((0, 0x20)));
        assert_eq!(parse_hotkey_to_win32("["), Some((0, 0xDB)));
        assert_eq!(parse_hotkey_to_win32("]"), Some((0, 0xDD)));
        assert_eq!(parse_hotkey_to_win32("【"), Some((0, 0xDB)));
        assert_eq!(parse_hotkey_to_win32("】"), Some((0, 0xDD)));
        assert_eq!(parse_hotkey_to_win32("ArrowLeft"), Some((0, 0x25)));
        assert_eq!(parse_hotkey_to_win32("ArrowRight"), Some((0, 0x27)));
        assert_eq!(parse_hotkey_to_win32("ArrowUp"), Some((0, 0x26)));
        assert_eq!(parse_hotkey_to_win32("ArrowDown"), Some((0, 0x28)));
        assert_eq!(parse_hotkey_to_win32("Backspace"), Some((0, 0x08)));
        assert_eq!(parse_hotkey_to_win32("F"), Some((0, b'F' as u32)));
        assert_eq!(parse_hotkey_to_win32("F10"), Some((0, 0x79)));
        assert_eq!(
            parse_hotkey_to_win32("Ctrl+Shift+P"),
            Some((0x0002 | 0x0004, b'P' as u32))
        );
        assert_eq!(parse_hotkey_to_win32(""), None);
        assert_eq!(parse_hotkey_to_win32("Ctrl+"), None);
        assert_eq!(parse_hotkey_to_win32("A+B"), None);
    }
}
