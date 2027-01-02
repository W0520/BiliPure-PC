//! 零依赖 Windows 原生单实例锁与窗口唤醒模块
//! 当用户再次双击桌面快捷方式或 exe 时，若已有实例在后台/托盘运行，
//! 直接触发其唤醒事件将主窗口置顶显示，避免多开冲突或无响应。

#[cfg(target_os = "windows")]
mod platform {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;
    use std::sync::Mutex;
    use std::thread::JoinHandle;

    const ERROR_ALREADY_EXISTS: u32 = 183;
    const EVENT_MODIFY_STATE: u32 = 0x0002;
    const WAIT_OBJECT_0: u32 = 0;

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateMutexW(
            lp_mutex_attributes: *mut c_void,
            b_initial_owner: i32,
            lp_name: *const u16,
        ) -> *mut c_void;
        fn GetLastError() -> u32;
        fn CreateEventW(
            lp_event_attributes: *mut c_void,
            b_manual_reset: i32,
            b_initial_state: i32,
            lp_name: *const u16,
        ) -> *mut c_void;
        fn OpenEventW(
            dw_desired_access: u32,
            b_inherit_handle: i32,
            lp_name: *const u16,
        ) -> *mut c_void;
        fn SetEvent(h_event: *mut c_void) -> i32;
        fn WaitForMultipleObjects(
            n_count: u32,
            lp_handles: *const *mut c_void,
            b_wait_all: i32,
            dw_milliseconds: u32,
        ) -> u32;
        fn CloseHandle(h_object: *mut c_void) -> i32;
    }

    const INFINITE: u32 = 0xFFFF_FFFF;

    fn to_wide(s: &str) -> Vec<u16> {
        std::ffi::OsStr::new(s)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    pub struct SingleInstanceGuard {
        mutex_handle: usize,
        wake_event: usize,
        stop_event: usize,
        listener: Mutex<Option<JoinHandle<()>>>,
    }

    unsafe impl Send for SingleInstanceGuard {}
    unsafe impl Sync for SingleInstanceGuard {}

    pub fn try_acquire_or_wake_named(
        mutex_name: &str,
        wake_event_name: &str,
    ) -> Option<SingleInstanceGuard> {
        let mutex_w = to_wide(mutex_name);
        let wake_w = to_wide(wake_event_name);

        unsafe {
            let mutex = CreateMutexW(ptr::null_mut(), 0, mutex_w.as_ptr());
            if mutex.is_null() {
                // 无法创建互斥体时降级放行，避免阻塞正常启动
                return Some(SingleInstanceGuard {
                    mutex_handle: 0,
                    wake_event: 0,
                    stop_event: 0,
                    listener: Mutex::new(None),
                });
            }

            if GetLastError() == ERROR_ALREADY_EXISTS {
                let evt = OpenEventW(EVENT_MODIFY_STATE, 0, wake_w.as_ptr());
                if !evt.is_null() {
                    let _ = SetEvent(evt);
                    let _ = CloseHandle(evt);
                }
                let _ = CloseHandle(mutex);
                return None;
            }

            let mut wake_evt = CreateEventW(ptr::null_mut(), 0, 0, wake_w.as_ptr());
            let mut stop_evt = CreateEventW(ptr::null_mut(), 1, 0, ptr::null());
            if wake_evt.is_null() || stop_evt.is_null() {
                if !wake_evt.is_null() {
                    let _ = CloseHandle(wake_evt);
                }
                if !stop_evt.is_null() {
                    let _ = CloseHandle(stop_evt);
                }
                // 关闭后必须清零，严禁把无效非零句柄存入 SingleInstanceGuard 导致 Drop double-close
                wake_evt = ptr::null_mut();
                stop_evt = ptr::null_mut();
                eprintln!("[single_instance] CreateEventW 失败，单实例唤醒监听已降级禁用");
            }
            Some(SingleInstanceGuard {
                mutex_handle: mutex as usize,
                wake_event: wake_evt as usize,
                stop_event: stop_evt as usize,
                listener: Mutex::new(None),
            })
        }
    }

    impl SingleInstanceGuard {
        pub fn start_wake_listener(&self, on_wake: Box<dyn Fn() + Send + 'static>) {
            if self.wake_event == 0 || self.stop_event == 0 {
                return;
            }
            let wake = self.wake_event;
            let stop = self.stop_event;

            let handle = std::thread::Builder::new()
                .name("bilipure-single-instance".to_string())
                .spawn(move || {
                    let handles = [wake as *mut c_void, stop as *mut c_void];
                    loop {
                        let wait_res = unsafe {
                            WaitForMultipleObjects(2, handles.as_ptr(), 0, INFINITE)
                        };
                        if wait_res == WAIT_OBJECT_0 {
                            on_wake();
                        } else {
                            // stop_event 触发或异常返回，安全退出线程
                            break;
                        }
                    }
                })
                .ok();

            if let Ok(mut guard) = self.listener.lock() {
                *guard = handle;
            }
        }
    }

    impl Drop for SingleInstanceGuard {
        fn drop(&mut self) {
            unsafe {
                if self.stop_event != 0 {
                    let _ = SetEvent(self.stop_event as *mut c_void);
                }
            }
            if let Ok(mut guard) = self.listener.lock() {
                if let Some(handle) = guard.take() {
                    let _ = handle.join();
                }
            }
            unsafe {
                if self.stop_event != 0 {
                    let _ = CloseHandle(self.stop_event as *mut c_void);
                }
                if self.wake_event != 0 {
                    let _ = CloseHandle(self.wake_event as *mut c_void);
                }
                if self.mutex_handle != 0 {
                    let _ = CloseHandle(self.mutex_handle as *mut c_void);
                }
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod platform {
    pub struct SingleInstanceGuard;

    pub fn try_acquire_or_wake_named(
        _mutex_name: &str,
        _wake_event_name: &str,
    ) -> Option<SingleInstanceGuard> {
        Some(SingleInstanceGuard)
    }

    impl SingleInstanceGuard {
        pub fn start_wake_listener(&self, _on_wake: Box<dyn Fn() + Send + 'static>) {}
    }
}

pub use platform::SingleInstanceGuard;

const MUTEX_NAME: &str = "Local\\BiliPure-PC-SingleInstance-v1";
const WAKE_EVENT_NAME: &str = "Local\\BiliPure-PC-WakeWindow-v1";

/// 获取单实例锁；若已有实例运行，则向其发送唤醒信号并返回 `None`。
pub fn try_acquire_or_wake_existing() -> Option<SingleInstanceGuard> {
    platform::try_acquire_or_wake_named(MUTEX_NAME, WAKE_EVENT_NAME)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    #[cfg(target_os = "windows")]
    #[test]
    fn test_single_instance_acquire_wake_and_release() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let mutex_name = format!("Local\\BiliPure-Test-Mutex-{nonce}");
        let wake_name = format!("Local\\BiliPure-Test-Wake-{nonce}");

        let first = platform::try_acquire_or_wake_named(&mutex_name, &wake_name)
            .expect("首个实例应成功获得单实例锁");
        let woken = Arc::new(AtomicBool::new(false));
        let woken_flag = Arc::clone(&woken);
        first.start_wake_listener(Box::new(move || {
            woken_flag.store(true, Ordering::SeqCst);
        }));

        // 第二个实例应返回 None 并触发第一个实例的唤醒回调
        let second = platform::try_acquire_or_wake_named(&mutex_name, &wake_name);
        assert!(second.is_none(), "重复实例应被拦截并返回 None");

        let mut ok = false;
        for _ in 0..40 {
            if woken.load(Ordering::SeqCst) {
                ok = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        assert!(ok, "第一个实例应收到来自第二个实例的唤醒信号");

        // 释放首个实例后应可重新获取
        drop(first);
        let third = platform::try_acquire_or_wake_named(&mutex_name, &wake_name);
        assert!(third.is_some(), "释放锁后新实例应可成功获取");
    }
}
