import React, { useEffect, useState } from "react";
import QRCode from "qrcode";
import { RefreshCw, Smartphone, X } from "lucide-react";
import { apiGenerateQrCode, apiPollQrCode, shouldUseMockMode } from "../services/api";
import { useAppStore } from "../store/appStore";
import { useLocalStore } from "../store/localStore";

export const QrLoginModal: React.FC = () => {
  const { loginModalOpen, setLoginModalOpen, refreshUser, showToast } = useAppStore();
  const { data: localData } = useLocalStore();

  const [qrDataUrl, setQrDataUrl] = useState("");
  const [qrKey, setQrKey] = useState("");
  const [statusText, setStatusText] = useState("正在获取登录二维码...");
  const [expired, setExpired] = useState(false);

  const mockMode = localData.settings.mockMode;

  const loadQr = async () => {
    setExpired(false);
    setStatusText("正在生成官方登录二维码...");
    try {
      const { url, qrcode_key } = await apiGenerateQrCode(mockMode);
      const dataUrl = await QRCode.toDataURL(url, {
        width: 210,
        margin: 1,
        color: { dark: "#18191C", light: "#FFFFFF" },
      });
      setQrDataUrl(dataUrl);
      setQrKey(qrcode_key);
      setStatusText("请使用哔哩哔哩手机客户端扫码登录");
    } catch (err: any) {
      setStatusText(err?.message || "获取二维码失败，请重试");
    }
  };

  useEffect(() => {
    if (!loginModalOpen) return;
    void loadQr();
  }, [loginModalOpen]);

  useEffect(() => {
    if (!loginModalOpen || !qrKey || expired) return;
    if (shouldUseMockMode(mockMode)) return;

    const timer = setInterval(async () => {
      try {
        const res = await apiPollQrCode(qrKey, mockMode);
        if (res.code === 0) {
          clearInterval(timer);
          await refreshUser(mockMode);
          setLoginModalOpen(false);
          showToast("扫码登录成功，欢迎回来！", "success");
        } else if (res.code === 86090) {
          setStatusText("已扫码，请在手机端确认登录");
        } else if (res.code === 86038) {
          setExpired(true);
          setStatusText("二维码已失效，请点击刷新");
          clearInterval(timer);
        }
      } catch {
        // ignore transient poll error
      }
    }, 2000);

    return () => clearInterval(timer);
  }, [loginModalOpen, qrKey, expired, mockMode]);

  if (!loginModalOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-[380px] rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-2xl p-6 relative">
        <button
          type="button"
          onClick={() => setLoginModalOpen(false)}
          aria-label="关闭登录弹窗"
          className="absolute right-4 top-4 w-8 h-8 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex flex-col items-center text-center">
          <div className="flex items-center gap-2 text-base font-bold text-[var(--text-primary)]">
            <Smartphone className="w-5 h-5 text-[var(--accent)]" />
            <span>扫码登录哔哩哔哩</span>
          </div>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Cookie 仅加密保存在本地应用数据目录，绝不上传第三方服务器
          </p>

          <div className="relative mt-5 p-3 rounded-xl bg-white border border-[var(--border-color)] shadow-sm">
            {qrDataUrl ? (
              <img src={qrDataUrl} alt="B站登录二维码" className="w-[196px] h-[196px]" />
            ) : (
              <div className="w-[196px] h-[196px] flex items-center justify-center text-xs text-gray-400">
                加载中...
              </div>
            )}

            {expired && (
              <button
                type="button"
                onClick={loadQr}
                className="absolute inset-0 bg-black/70 rounded-xl flex flex-col items-center justify-center gap-2 text-white text-xs font-medium"
              >
                <RefreshCw className="w-6 h-6" />
                点击刷新二维码
              </button>
            )}
          </div>

          <p className="mt-4 text-xs font-medium text-[var(--text-secondary)]">{statusText}</p>

          {shouldUseMockMode(mockMode) && (
            <button
              type="button"
              onClick={async () => {
                await apiPollQrCode("mock", true);
                await refreshUser(true);
                setLoginModalOpen(false);
                showToast("Mock 沙盒模拟登录成功", "success");
              }}
              className="mt-4 px-4 py-1.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-medium transition-colors"
            >
              模拟扫码确认登录（沙盒演示）
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
