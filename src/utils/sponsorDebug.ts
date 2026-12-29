/**
 * 恰饭跳过与弹幕空降模块的可开关调试日志工具
 * 默认关闭；可在设置中勾选“输出跳过调试日志”或于控制台设置
 * globalThis.__BILIPURE_SPONSOR_DEBUG__ = true 开启。
 */

interface SponsorDebugGlobal {
  __BILIPURE_SPONSOR_DEBUG__?: boolean;
}

export function isSponsorDebugEnabled(settingFlag?: boolean): boolean {
  if (settingFlag) return true;
  const g = globalThis as unknown as SponsorDebugGlobal;
  return g.__BILIPURE_SPONSOR_DEBUG__ === true;
}

export function logSponsorDebug(
  enabled: boolean,
  scope: string,
  message: string,
  payload?: unknown
): void {
  if (!enabled) return;
  const prefix = `[SponsorSkip][${scope}] ${message}`;
  if (payload !== undefined) {
    // eslint-disable-next-line no-console
    console.log(prefix, payload);
  } else {
    // eslint-disable-next-line no-console
    console.log(prefix);
  }
}
