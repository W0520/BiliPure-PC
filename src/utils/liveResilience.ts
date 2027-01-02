/**
 * 直播间 HLS 容错恢复与异步竞态守卫纯函数（供 LiveRoomView 与 Vitest 共用）
 */
export type LiveMediaRecoveryAction =
  | "recover"
  | "swap_and_recover"
  | "failover_or_abort";

export function decideLiveMediaRecovery(
  attempts: number,
  maxAttempts = 2
): { action: LiveMediaRecoveryAction; nextAttempts: number } {
  if (attempts >= maxAttempts) {
    return { action: "failover_or_abort", nextAttempts: attempts };
  }
  if (attempts === 1) {
    return { action: "swap_and_recover", nextAttempts: attempts + 1 };
  }
  return { action: "recover", nextAttempts: attempts + 1 };
}

export function isStaleRoomResponse(
  issuedSeq: number,
  currentSeq: number,
  unmounted: boolean
): boolean {
  return unmounted || issuedSeq !== currentSeq;
}
