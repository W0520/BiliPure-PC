import { useEffect, useRef } from "react";
import { apiResolveB23ShortUrl } from "../services/api";
import { useAppStore } from "../store/appStore";
import { useNavStore } from "../store/navStore";
import {
  extractBiliLinkFromClipboard,
  parseBiliVideoInput,
  type DetectedBiliLink,
} from "../utils/format";

export interface ClipboardPromptDecision {
  shouldPrompt: boolean;
  nextPromptedKey: string;
  link: DetectedBiliLink | null;
}

/**
 * 纯函数：判断剪贴板内容是否应该弹出直达播放提示，并做好同链接去重与当前播放免打扰。
 */
export function shouldPromptClipboardLink(
  raw: string,
  lastPromptedKey: string,
  currentBvid?: string,
  currentLiveRoomId?: number
): ClipboardPromptDecision {
  const link = extractBiliLinkFromClipboard(raw);
  if (!link) {
    return { shouldPrompt: false, nextPromptedKey: lastPromptedKey, link: null };
  }
  if (link.normalizedKey === lastPromptedKey) {
    return { shouldPrompt: false, nextPromptedKey: lastPromptedKey, link: null };
  }
  if (
    link.kind === "direct" &&
    link.parsed?.liveRoomId &&
    currentLiveRoomId &&
    link.parsed.liveRoomId === currentLiveRoomId
  ) {
    return { shouldPrompt: false, nextPromptedKey: link.normalizedKey, link: null };
  }
  if (
    link.kind === "direct" &&
    link.parsed?.bvid &&
    currentBvid &&
    link.parsed.bvid.toLowerCase() === currentBvid.toLowerCase()
  ) {
    return { shouldPrompt: false, nextPromptedKey: link.normalizedKey, link: null };
  }
  return {
    shouldPrompt: true,
    nextPromptedKey: link.normalizedKey,
    link,
  };
}

interface UseClipboardLinkDetectorOptions {
  enabled: boolean;
  mockMode: boolean;
}

/**
 * 温和监听窗口 focus（读取剪贴板，被权限拦截则静默忽略）以及拖入窗口的 B 站链接。
 */
export function useClipboardLinkDetector({
  enabled,
  mockMode,
}: UseClipboardLinkDetectorOptions) {
  const { push, current } = useNavStore();
  const { showToast } = useAppStore();
  const lastPromptedKeyRef = useRef<string>("");
  const enabledRef = useRef(enabled);
  const mockModeRef = useRef(mockMode);
  const pushRef = useRef(push);
  const currentRef = useRef(current);
  const showToastRef = useRef(showToast);

  enabledRef.current = enabled;
  mockModeRef.current = mockMode;
  pushRef.current = push;
  currentRef.current = current;
  showToastRef.current = showToast;

  useEffect(() => {
    const openDetectedLink = async (link: DetectedBiliLink) => {
      try {
        if (link.kind === "b23" && link.shortUrl) {
          showToastRef.current("正在安全解析 b23.tv 短链...", "info");
          const resolved = await apiResolveB23ShortUrl(link.shortUrl, mockModeRef.current);
          const parsed = parseBiliVideoInput(resolved);
          if (!parsed) {
            showToastRef.current("短链已解析，但未识别到有效视频/番剧编号", "error");
            return;
          }
          if (parsed.liveRoomId) {
            pushRef.current({
              page: "live-room",
              liveRoomId: parsed.liveRoomId,
              title: `直播间 ${parsed.liveRoomId}`,
            });
          } else if (parsed.epId || parsed.seasonId) {
            pushRef.current({ page: "bangumi", seasonId: parsed.seasonId, epId: parsed.epId });
          } else {
            pushRef.current({ page: "video", bvid: parsed.bvid || `av${parsed.aid}` });
          }
          return;
        }
        const parsed = link.parsed;
        if (!parsed) return;
        if (parsed.liveRoomId) {
          pushRef.current({
            page: "live-room",
            liveRoomId: parsed.liveRoomId,
            title: `直播间 ${parsed.liveRoomId}`,
          });
        } else if (parsed.epId || parsed.seasonId) {
          pushRef.current({ page: "bangumi", seasonId: parsed.seasonId, epId: parsed.epId });
        } else {
          pushRef.current({ page: "video", bvid: parsed.bvid || `av${parsed.aid}` });
        }
      } catch (e: any) {
        showToastRef.current(`解析链接失败：${String(e?.message || e)}`, "error");
      }
    };

    let focusTimer: ReturnType<typeof setTimeout> | null = null;
    const onFocus = () => {
      if (!enabledRef.current) return;
      if (focusTimer) clearTimeout(focusTimer);
      focusTimer = setTimeout(() => {
        if (!enabledRef.current) return;
        const readText = navigator.clipboard?.readText;
        if (typeof readText !== "function") return;
        void readText
          .call(navigator.clipboard)
          .then((text) => {
            if (!text || !enabledRef.current) return;
            const route = currentRef.current();
            const currentBvid = route?.page === "video" ? route.bvid : undefined;
            const currentLiveRoomId = route?.page === "live-room" ? route.liveRoomId : undefined;
            const decision = shouldPromptClipboardLink(
              text,
              lastPromptedKeyRef.current,
              currentBvid,
              currentLiveRoomId
            );
            lastPromptedKeyRef.current = decision.nextPromptedKey;
            if (!decision.shouldPrompt || !decision.link) return;
            const targetLink = decision.link;
            showToastRef.current(`检测到剪贴板 B 站链接（${targetLink.displayText}）`, "info", {
              label: "立即播放",
              onClick: () => {
                void openDetectedLink(targetLink);
              },
            });
          })
          .catch(() => {
            // 剪贴板权限受限或窗口未获授权时静默忽略，绝不弹报错
          });
      }, 150);
    };

    const hasExternalUriDrag = (e: DragEvent): boolean => {
      const types = e.dataTransfer?.types;
      if (!types) return false;
      for (let i = 0; i < types.length; i++) {
        if (types[i] === "text/uri-list") return true;
      }
      return false;
    };

    const onDragOver = (e: DragEvent) => {
      // 仅对携带 text/uri-list 的外部链接拖入启用 preventDefault，避免影响应用内拖拽排序
      if (!hasExternalUriDrag(e)) return;
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = "link";
      }
    };

    const onDrop = (e: DragEvent) => {
      const rawUri = e.dataTransfer?.getData("text/uri-list") || "";
      const rawText = e.dataTransfer?.getData("text/plain") || "";
      const candidate = rawUri
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line && !line.startsWith("#")) || rawText;
      if (!candidate) return;
      const link = extractBiliLinkFromClipboard(candidate);
      if (!link) return;
      e.preventDefault();
      lastPromptedKeyRef.current = link.normalizedKey;
      showToastRef.current(`检测到拖入的 B 站链接（${link.displayText}）`, "info", {
        label: "立即播放",
        onClick: () => {
          void openDetectedLink(link);
        },
      });
    };

    window.addEventListener("focus", onFocus);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      if (focusTimer) clearTimeout(focusTimer);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    };
  }, []);
}
