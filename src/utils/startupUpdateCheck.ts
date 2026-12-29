import type { UpdateCheckResult } from "../services/api";

export interface StartupUpdateCheckOptions {
  isTauri: boolean;
  isMock: boolean;
  autoCheckUpdate?: boolean;
  delayMs?: number;
  checkUpdate: () => Promise<UpdateCheckResult>;
  onUpdateAvailable: (res: UpdateCheckResult) => void;
}

// 模块级锁：确保每个进程仅执行一次启动更新自检（防止 React StrictMode 重复触发）
let startupUpdateCheckStarted = false;

export function resetStartupUpdateCheckForTest(): void {
  startupUpdateCheckStarted = false;
}

/**
 * 调度一次轻量、非阻塞的启动版本自检：
 * - 仅在真实桌面端、非 Mock 且未在设置中关闭时触发；
 * - 发现新版本时通过 onUpdateAvailable 通知，绝不自动下载或强制重启；
 * - 已是最新或网络超时/失败时完全静默忽略，不打扰用户。
 */
export function scheduleStartupUpdateCheck(options: StartupUpdateCheckOptions): boolean {
  const {
    isTauri,
    isMock,
    autoCheckUpdate = true,
    delayMs = 2000,
    checkUpdate,
    onUpdateAvailable,
  } = options;

  if (!isTauri || isMock || autoCheckUpdate === false || startupUpdateCheckStarted) {
    return false;
  }

  startupUpdateCheckStarted = true;
  setTimeout(() => {
    void checkUpdate()
      .then((res) => {
        if (res && res.hasUpdate) {
          onUpdateAvailable(res);
        }
      })
      .catch(() => {
        // 启动自检网络异常完全静默忽略
      });
  }, delayMs);

  return true;
}
