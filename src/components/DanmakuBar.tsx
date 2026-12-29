import React, { useState } from "react";
import { Send } from "lucide-react";
import { formatErrorMessage } from "../utils/biliError";
import { apiSendDanmaku } from "../services/api";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";
import type { DanmakuItem } from "../types/bilibili";

interface Props {
  bvid: string;
  cid: number;
  danmakuCount: number;
  currentTime: number;
  onLocalDanmakuAppend: (dm: DanmakuItem) => void;
}

const COLORS = [
  { hex: "#FFFFFF", val: 0xffffff, label: "白" },
  { hex: "#FB7299", val: 0xfb7299, label: "粉" },
  { hex: "#00AEEC", val: 0x00aeec, label: "蓝" },
  { hex: "#FFD700", val: 0xffd700, label: "金" },
  { hex: "#98FB98", val: 0x98fb98, label: "绿" },
];

export const DanmakuBar: React.FC<Props> = ({
  bvid,
  cid,
  danmakuCount,
  currentTime,
  onLocalDanmakuAppend,
}) => {
  const { showToast } = useAppStore();
  const { data: localData, updateDanmakuConfig } = useLocalStore();
  const [text, setText] = useState("");
  const [color, setColor] = useState(COLORS[0]);
  const [sending, setSending] = useState(false);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const msg = text.trim();
    if (!msg) return;
    setSending(true);
    try {
      await apiSendDanmaku(
        bvid,
        cid,
        msg,
        Math.floor(currentTime * 1000),
        color.val,
        1,
        localData.settings.mockMode
      );
      onLocalDanmakuAppend({
        id: `local-${Date.now()}`,
        time: currentTime + 0.1,
        mode: 1,
        fontSize: 25,
        color: color.val,
        colorHex: color.hex,
        content: msg,
        ctime: Math.floor(Date.now() / 1000),
        weight: 10,
      });
      setText("");
      showToast("弹幕已发送", "success");
    } catch (err: any) {
      showToast(formatErrorMessage("发送弹幕失败", err), "error");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="h-[46px] px-4 rounded-b-lg border border-t-0 border-[var(--border-color)] bg-[var(--bg-surface)] flex items-center justify-between gap-4 shadow-xs">
      <div className="flex items-center gap-3 text-xs text-[var(--text-secondary)] shrink-0">
        <span>已装填 {danmakuCount} 条弹幕</span>
        <button
          type="button"
          onClick={() => updateDanmakuConfig({ enabled: !localData.danmakuConfig.enabled })}
          className={`px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors ${
            localData.danmakuConfig.enabled
              ? "bg-[#00AEEC]/15 text-[#00AEEC]"
              : "bg-[var(--bg-elevated)] text-[var(--text-muted)]"
          }`}
        >
          {localData.danmakuConfig.enabled ? "弹幕开" : "弹幕关"}
        </button>
      </div>

      <form onSubmit={handleSend} className="flex-1 max-w-[520px] flex items-center gap-2">
        <div className="flex items-center gap-1 shrink-0">
          {COLORS.map((c) => (
            <button
              key={c.hex}
              type="button"
              onClick={() => setColor(c)}
              title={c.label}
              style={{ backgroundColor: c.hex }}
              className={`w-4 h-4 rounded-full border transition-transform ${
                color.hex === c.hex
                  ? "border-[var(--accent)] scale-110 ring-1 ring-[var(--accent)]"
                  : "border-gray-400/50"
              }`}
            />
          ))}
        </div>

        <div className="flex-1 flex items-center h-[30px] rounded-full bg-[var(--bg-input)] border border-[var(--border-color)] overflow-hidden">
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="发个友善的弹幕见证当下"
            className="flex-1 px-3 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
          <button
            type="submit"
            disabled={sending || !text.trim()}
            className="h-full px-3.5 bg-[#00AEEC] hover:bg-[#40C5F1] disabled:opacity-50 text-white text-xs font-medium flex items-center gap-1 transition-colors"
          >
            <Send className="w-3 h-3" />
            发送
          </button>
        </div>
      </form>
    </div>
  );
};
