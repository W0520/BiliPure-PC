export type AutoMiniOnTabLeave = "playing" | "always" | "off";

export interface MiniPlayerPos {
  right: number;
  bottom: number;
}

export const DEFAULT_MINI_PLAYER_POS: MiniPlayerPos = { right: 24, bottom: 24 };
export const MINI_PLAYER_MIN_EDGE = 12;
export const MINI_PLAYER_TOP_SAFE_MARGIN = 84;

export interface MiniPlayerVisibilityInput {
  hasActiveVideoTab: boolean;
  isTabActive: boolean;
  activeTabIsPlayer: boolean;
  isPlaying: boolean;
  autoMiniMode: AutoMiniOnTabLeave;
  manualMini: boolean;
  isScrolledOut: boolean;
  dismissedForCurrentLeave: boolean;
  immersiveMode: string;
  anotherTabHasMini: boolean;
}

export function normalizeAutoMiniMode(raw?: unknown): AutoMiniOnTabLeave {
  if (typeof raw !== "string") return "playing";
  const key = raw.trim().toLowerCase();
  if (key === "playing" || key === "always" || key === "off") {
    return key;
  }
  return "playing";
}

export function clampMiniPlayerPosition(
  pos: MiniPlayerPos | null | undefined,
  viewportW: number,
  viewportH: number,
  miniW = 340,
  miniH = 191
): MiniPlayerPos {
  const safeVW = Number.isFinite(viewportW) && viewportW > 0 ? viewportW : 1280;
  const safeVH = Number.isFinite(viewportH) && viewportH > 0 ? viewportH : 720;
  const safeMiniW = Number.isFinite(miniW) && miniW > 0 ? miniW : 340;
  const safeMiniH = Number.isFinite(miniH) && miniH > 0 ? miniH : 191;

  const rawRight = pos && Number.isFinite(pos.right) ? pos.right : DEFAULT_MINI_PLAYER_POS.right;
  const rawBottom = pos && Number.isFinite(pos.bottom) ? pos.bottom : DEFAULT_MINI_PLAYER_POS.bottom;

  const maxRight = Math.max(MINI_PLAYER_MIN_EDGE, safeVW - safeMiniW - MINI_PLAYER_MIN_EDGE);
  const maxBottom = Math.max(MINI_PLAYER_MIN_EDGE, safeVH - safeMiniH - MINI_PLAYER_TOP_SAFE_MARGIN);

  return {
    right: Math.round(Math.min(maxRight, Math.max(MINI_PLAYER_MIN_EDGE, rawRight))),
    bottom: Math.round(Math.min(maxBottom, Math.max(MINI_PLAYER_MIN_EDGE, rawBottom))),
  };
}

export function isMiniPlayerNearDefaultCorner(pos: MiniPlayerPos | null | undefined): boolean {
  if (!pos || !Number.isFinite(pos.right) || !Number.isFinite(pos.bottom)) return true;
  return pos.right <= 140 && pos.bottom <= 90;
}

export function computeMiniPlayerVisible(input: MiniPlayerVisibilityInput): boolean {
  if (
    !input.hasActiveVideoTab ||
    input.immersiveMode !== "none" ||
    input.anotherTabHasMini ||
    input.dismissedForCurrentLeave
  ) {
    return false;
  }

  if (input.isTabActive) {
    return input.manualMini || input.isScrolledOut;
  }

  if (input.activeTabIsPlayer) {
    return false;
  }

  const autoTriggered =
    input.autoMiniMode === "always" ||
    (input.autoMiniMode === "playing" && input.isPlaying);

  return input.manualMini || autoTriggered;
}
