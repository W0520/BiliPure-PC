import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ExternalLink, Loader2, RefreshCw, ShieldCheck, X } from "lucide-react";
import {
  apiOpenBiliVideoUrl,
  apiRegisterGaiaVgate,
  apiValidateGaiaVgate,
} from "../services/api";
import type { GaiaRiskVerifyInfo } from "../types/bilibili";

declare global {
  interface Window {
    initGeetest?: (
      config: {
        gt: string;
        challenge: string;
        offline: boolean;
        new_captcha: boolean;
        product: "popup" | "float" | "bind";
        width?: string;
        lang?: string;
      },
      callback: (captchaObj: {
        appendTo: (el: HTMLElement | string) => void;
        onSuccess: (cb: () => void) => void;
        onError?: (cb: () => void) => void;
        onReady?: (cb: () => void) => void;
        getValidate: () => {
          geetest_challenge?: string;
          geetest_validate?: string;
          geetest_seccode?: string;
        } | false;
        reset?: () => void;
        destroy?: () => void;
      }) => void
    ) => void;
  }
}

const GEETEST_SCRIPT_URLS = [
  "https://static.geetest.com/static/js/gt.0.5.0.js",
  "https://static.geetest.com/static/tools/gt.js",
];

let geetestSdkPromise: Promise<void> | null = null;

function loadScriptWithTimeout(url: string, timeoutMs = 10_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[data-bilipure-geetest="${url}"]`
    );
    if (existing && typeof window.initGeetest === "function") {
      resolve();
      return;
    }
    const script = document.createElement("script");
    script.src = url;
    script.async = true;
    script.dataset.bilipureGeetest = url;

    const timer = window.setTimeout(() => {
      script.remove();
      reject(new Error("加载极验验证组件超时"));
    }, timeoutMs);

    script.onload = () => {
      window.clearTimeout(timer);
      if (typeof window.initGeetest === "function") {
        resolve();
      } else {
        reject(new Error("极验脚本已加载但未暴露 initGeetest"));
      }
    };
    script.onerror = () => {
      window.clearTimeout(timer);
      script.remove();
      reject(new Error("无法加载极验验证组件"));
    };
    document.head.appendChild(script);
  });
}

function ensureGeetestSdk(): Promise<void> {
  if (typeof window.initGeetest === "function") {
    return Promise.resolve();
  }
  if (!geetestSdkPromise) {
    geetestSdkPromise = (async () => {
      let lastErr: unknown = null;
      for (const url of GEETEST_SCRIPT_URLS) {
        try {
          await loadScriptWithTimeout(url);
          return;
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error("极验验证组件加载失败");
    })().catch((err) => {
      geetestSdkPromise = null;
      throw err;
    });
  }
  return geetestSdkPromise;
}

type VerifyPhase =
  | "idle"
  | "registering"
  | "loading_sdk"
  | "ready"
  | "validating"
  | "mock_ready"
  | "error";

interface Props {
  open: boolean;
  bvid: string;
  actionLabel: string;
  riskInfo: GaiaRiskVerifyInfo | null;
  mockMode: boolean;
  onClose: () => void;
  onVerified: (gaiaVtoken: string) => Promise<void>;
  onRetryDirectly?: () => Promise<void>;
}

export const GaiaRiskVerifyModal: React.FC<Props> = ({
  open,
  bvid,
  actionLabel,
  riskInfo,
  mockMode,
  onClose,
  onVerified,
  onRetryDirectly,
}) => {
  const [phase, setPhase] = useState<VerifyPhase>("idle");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [openingBrowser, setOpeningBrowser] = useState(false);
  const [retryingDirect, setRetryingDirect] = useState(false);
  const geetestHostRef = useRef<HTMLDivElement>(null);
  const captchaInstanceRef = useRef<{ destroy?: () => void } | null>(null);
  const activeRunIdRef = useRef(0);
  const videoUrl = `https://www.bilibili.com/video/${bvid}`;

  const cleanupCaptcha = useCallback(() => {
    if (captchaInstanceRef.current?.destroy) {
      try {
        captchaInstanceRef.current.destroy();
      } catch {
        // 忽略组件卸载时的销毁异常
      }
    }
    captchaInstanceRef.current = null;
    if (geetestHostRef.current) {
      geetestHostRef.current.innerHTML = "";
    }
  }, []);

  const startVerifyFlow = useCallback(async () => {
    if (!open || !riskInfo) return;
    const runId = ++activeRunIdRef.current;
    cleanupCaptcha();
    setErrorMsg(null);

    try {
      let token = riskInfo.token?.trim() || "";
      let gt = riskInfo.gt?.trim() || "";
      let challenge = riskInfo.challenge?.trim() || "";

      if (!token || !gt || !challenge) {
        setPhase("registering");
        const reg = await apiRegisterGaiaVgate(riskInfo.vVoucher, mockMode);
        if (runId !== activeRunIdRef.current) return;
        if (reg.verifyType !== "geetest") {
          setPhase("error");
          setErrorMsg("当前风控验证类型暂不支持应用内弹窗，请在默认浏览器打开视频页手动操作");
          return;
        }
        token = reg.token?.trim() || "";
        gt = reg.gt?.trim() || "";
        challenge = reg.challenge?.trim() || "";
      }

      if (!token || !gt || !challenge) {
        setPhase("error");
        setErrorMsg("未获取到完整的极验验证参数，请在默认浏览器打开视频页手动操作");
        return;
      }

      if (mockMode) {
        setPhase("mock_ready");
        return;
      }

      setPhase("loading_sdk");
      await ensureGeetestSdk();
      if (runId !== activeRunIdRef.current) return;

      if (!window.initGeetest || !geetestHostRef.current) {
        setPhase("error");
        setErrorMsg("验证容器初始化失败，请点击重试或使用默认浏览器手动操作");
        return;
      }

      window.initGeetest(
        {
          gt,
          challenge,
          offline: false,
          new_captcha: true,
          product: "popup",
          width: "100%",
          lang: "zh-cn",
        },
        (captchaObj) => {
          if (runId !== activeRunIdRef.current) {
            captchaObj.destroy?.();
            return;
          }
          captchaInstanceRef.current = captchaObj;
          if (geetestHostRef.current) {
            geetestHostRef.current.innerHTML = "";
            captchaObj.appendTo(geetestHostRef.current);
          }
          setPhase("ready");

          captchaObj.onError?.(() => {
            if (runId !== activeRunIdRef.current) return;
            setPhase("error");
            setErrorMsg("极验验证组件运行异常，请重试或在默认浏览器手动操作");
          });

          captchaObj.onSuccess(() => {
            void (async () => {
              if (runId !== activeRunIdRef.current) return;
              const result = captchaObj.getValidate();
              if (
                !result ||
                !result.geetest_challenge ||
                !result.geetest_validate ||
                !result.geetest_seccode
              ) {
                setPhase("error");
                setErrorMsg("未读取到有效验证结果，请重新完成人机验证");
                return;
              }
              setPhase("validating");
              try {
                const validated = await apiValidateGaiaVgate(
                  {
                    token,
                    challenge: result.geetest_challenge,
                    validate: result.geetest_validate,
                    seccode: result.geetest_seccode,
                  },
                  mockMode
                );
                if (runId !== activeRunIdRef.current) return;
                if (!validated.valid || !validated.gaiaVtoken) {
                  setPhase("error");
                  setErrorMsg(validated.message || "验证未通过，请重试或在默认浏览器手动操作");
                  return;
                }
                await onVerified(validated.gaiaVtoken);
              } catch (err) {
                if (runId !== activeRunIdRef.current) return;
                setPhase("error");
                setErrorMsg(
                  err instanceof Error
                    ? err.message
                    : "提交验证结果失败，请重试或在默认浏览器手动操作"
                );
              }
            })();
          });
        }
      );
    } catch (err) {
      if (runId !== activeRunIdRef.current) return;
      setPhase("error");
      setErrorMsg(
        err instanceof Error ? err.message : "加载安全验证失败，请在默认浏览器手动操作"
      );
    }
  }, [open, riskInfo, mockMode, cleanupCaptcha, onVerified]);

  useEffect(() => {
    if (!open || !riskInfo) {
      activeRunIdRef.current += 1;
      cleanupCaptcha();
      setPhase("idle");
      setErrorMsg(null);
      return;
    }
    void startVerifyFlow();
    return () => {
      activeRunIdRef.current += 1;
      cleanupCaptcha();
    };
  }, [open, riskInfo, startVerifyFlow, cleanupCaptcha]);

  const handleOpenInBrowser = async () => {
    setOpeningBrowser(true);
    try {
      await apiOpenBiliVideoUrl(videoUrl, mockMode);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "无法打开系统默认浏览器");
    } finally {
      setOpeningBrowser(false);
    }
  };

  const handleMockConfirm = async () => {
    setPhase("validating");
    try {
      const validated = await apiValidateGaiaVgate(
        {
          token: riskInfo?.token || "mock-gaia-token",
          challenge: riskInfo?.challenge || "mock-challenge",
          validate: "mock-validate",
          seccode: "mock-seccode|jordan",
        },
        true
      );
      if (validated.gaiaVtoken) {
        await onVerified(validated.gaiaVtoken);
      }
    } catch (err) {
      setPhase("error");
      setErrorMsg(err instanceof Error ? err.message : "演示验证失败");
    }
  };

  const handleRetryDirect = async () => {
    if (!onRetryDirectly || retryingDirect) return;
    setRetryingDirect(true);
    setErrorMsg(null);
    try {
      await onRetryDirectly();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "重试操作失败");
    } finally {
      setRetryingDirect(false);
    }
  };

  if (!open || !riskInfo) return null;

  return (
    <div
      data-testid="gaia-risk-verify-modal"
      className="fixed inset-0 z-[60] bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md rounded-2xl border border-[var(--border-color)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-300 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </span>
            <div>
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                需要完成 B 站人机安全验证
              </h3>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                本次「{actionLabel}」触发风控（code={riskInfo.code}），请亲自完成验证后自动继续
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭验证弹窗"
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 极验可见挂载容器 */}
        <div className="min-h-[84px] rounded-xl border border-[var(--border-color)] bg-[var(--bg-elevated)] p-3 flex flex-col items-center justify-center gap-2.5">
          {(phase === "registering" || phase === "loading_sdk" || phase === "validating") && (
            <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
              <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
              <span>
                {phase === "registering"
                  ? "正在向 B 站申请安全验证挑战..."
                  : phase === "loading_sdk"
                  ? "正在加载官方极验验证组件..."
                  : "正在提交验证结果并重放操作..."}
              </span>
            </div>
          )}

          <div
            ref={geetestHostRef}
            className={phase === "ready" ? "w-full min-h-[44px]" : "hidden"}
          />

          {phase === "mock_ready" && (
            <button
              type="button"
              onClick={() => void handleMockConfirm()}
              className="px-4 py-2 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-foreground)] text-xs font-semibold"
            >
              确认完成人机验证（演示模式）
            </button>
          )}

          {phase === "error" && (
            <div className="w-full space-y-2.5 text-center">
              <div className="flex items-center justify-center gap-1.5 text-xs text-amber-600 dark:text-amber-300">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span className="leading-relaxed">{errorMsg || "暂无法加载应用内验证"}</span>
              </div>
              <button
                type="button"
                onClick={() => void startVerifyFlow()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-primary)]"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                重新获取验证
              </button>
            </div>
          )}

          {phase === "ready" && (
            <p className="text-[11px] text-[var(--text-muted)]">
              请点击上方验证按钮并手动完成滑动/点选，完成后将自动重放「{actionLabel}」
            </p>
          )}
        </div>

        {/* 兜底操作区：始终提供系统默认浏览器手动打开视频页 */}
        <div className="pt-1 border-t border-[var(--border-color)] flex flex-col gap-2">
          <button
            type="button"
            data-testid="btn-open-bili-video-fallback"
            disabled={openingBrowser}
            onClick={() => void handleOpenInBrowser()}
            className="w-full py-2 px-3 rounded-lg border border-[var(--border-color)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] text-xs font-medium text-[var(--text-primary)] flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60"
          >
            <ExternalLink className="w-3.5 h-3.5 text-[var(--accent)]" />
            {openingBrowser ? "正在打开浏览器..." : "在默认浏览器打开该视频页手动操作"}
          </button>

          {onRetryDirectly && (
            <button
              type="button"
              disabled={retryingDirect || phase === "validating"}
              onClick={() => void handleRetryDirect()}
              className="w-full py-1.5 px-3 rounded-lg text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition-colors disabled:opacity-50"
            >
              {retryingDirect ? "正在重试..." : "已在浏览器验证过？点击直接重试"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
