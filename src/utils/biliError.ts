//! B 站常见风控、权限、解码与网络错误的人话化映射工具

export interface BiliFriendlyError {
  code?: number;
  title: string;
  advice: string;
  message: string;
}

function extractErrorCode(raw: string): number | undefined {
  const matched = raw.match(/(?:code\s*[=:]\s*|\()\s*(-?\d{3,4})\s*(?:\)|$|\D)/i);
  if (matched) {
    const n = Number(matched[1]);
    if (Number.isFinite(n)) return n;
  }
  const direct = raw.match(/(?:^|\D)(-352|-412|-101|-403|-404|-400|-111)(?:\D|$)/);
  if (direct) return Number(direct[1]);
  const http = raw.match(/\b(412|429)\b/);
  if (http) return Number(http[1]);
  return undefined;
}

export function humanizeBiliError(raw: unknown): BiliFriendlyError {
  const text =
    raw instanceof Error
      ? raw.message
      : typeof raw === "string"
      ? raw
      : String(raw ?? "未知错误");
  const trimmed = text.trim() || "未知错误";
  const lower = trimmed.toLowerCase();
  const code = extractErrorCode(trimmed);

  if (code === -352 || trimmed.includes("风控校验")) {
    return {
      code: -352,
      title: "触发 B 站风控校验",
      advice: "请稍等片刻后刷新重试，或重新扫码登录以刷新会话凭证",
      message: "触发 B 站风控校验，请稍等片刻后刷新重试，或重新扫码登录以刷新会话凭证",
    };
  }

  if (code === -412 || code === 412 || trimmed.includes("请求被拦截")) {
    return {
      code: code ?? -412,
      title: "请求过于频繁，暂时触发防刷拦截",
      advice: "请等待 15–30 秒冷却后重试，避免短时间内连续翻页或刷新",
      message: "请求过于频繁，暂时触发防刷拦截，请等待 15–30 秒冷却后重试",
    };
  }

  if (code === 429 || trimmed.includes("限流") || trimmed.includes("冷却中")) {
    return {
      code: 429,
      title: "请求限流冷却中",
      advice: "后端防风控已自动退避，请数秒后再试",
      message: "请求限流冷却中，后端防风控已自动退避，请数秒后再试",
    };
  }

  if (code === -101 || trimmed.includes("未登录") || trimmed.includes("请先登录")) {
    return {
      code: -101,
      title: "账号未登录或登录态已过期",
      advice: "请点击右上角扫码登录 B 站账号后再试",
      message: "账号未登录或登录态已过期，请点击右上角扫码登录 B 站账号后再试",
    };
  }

  if (code === -111 || lower.includes("csrf")) {
    return {
      code: -111,
      title: "登录凭证校验失败",
      advice: "请尝试退出并重新扫码登录 B 站账号",
      message: "登录凭证校验失败，请尝试退出并重新扫码登录 B 站账号",
    };
  }

  if (
    code === -401 ||
    trimmed.includes("非法访问") ||
    trimmed.includes("[ga_data]")
  ) {
    return {
      code: -401,
      title: "触发 B 站交互安全校验（-401 非法访问）",
      advice:
        "该操作触发了 B 站风控或人机验证，请先在浏览器打开 B 站网页完成一次手动操作，或重新扫码登录后重试",
      message:
        "触发 B 站安全校验（-401），请先在 B 站网页端手动操作一次或重新扫码登录后重试",
    };
  }

  if (trimmed.includes("账号异常")) {
    return {
      code: code ?? -403,
      title: "账号触发 B 站临时风控（操作失败）",
      advice:
        "请稍等片刻后重试；如频繁出现，可先在浏览器打开 B 站网页完成一次手动操作，或重新扫码登录刷新会话凭证",
      message:
        "账号触发 B 站临时风控，请稍后再试，或先在 B 站网页端手动操作/重新扫码登录",
    };
  }

  if (
    code === -403 ||
    trimmed.includes("权限不足") ||
    trimmed.includes("大会员") ||
    trimmed.includes("清晰度受限") ||
    trimmed.includes("付费")
  ) {
    return {
      code: -403,
      title: "当前内容受权限或清晰度限制",
      advice: "请登录对应账号，或在播放器清晰度菜单切换至当前可用画质",
      message: "当前内容受权限或清晰度限制，请登录对应账号或切换可用画质",
    };
  }

  if (
    trimmed.includes("WHISPER_UNSUPPORTED_ENDPOINT") ||
    (lower.includes("/audio/transcriptions") &&
      (lower.includes("404") || trimmed.includes("不支持")))
  ) {
    return {
      code: 404,
      title: "当前 AI 接口不支持语音转写（HTTP 404）",
      advice:
        "DeepSeek / 百炼等聊天接口默认不提供 /audio/transcriptions，请在「设置 → AI 接口配置 → 语音转写」中单独填写兼容服务（如硅基流动、Groq、OpenAI 或本机 Faster-Whisper）",
      message:
        "当前 AI 接口不支持 OpenAI 兼容语音转写端点 (/audio/transcriptions, HTTP 404)。DeepSeek / 百炼等聊天接口默认不提供该路径，请在「设置 → AI 接口配置 → 语音转写」中单独填写兼容服务（如硅基流动、Groq、OpenAI 或本机 Faster-Whisper）。",
    };
  }

  if (code === -404 || trimmed.includes("啥都木有") || trimmed.includes("不存在")) {
    return {
      code: -404,
      title: "内容不存在或已下架",
      advice: "该视频可能已被作者删除、设为私密或暂时不可访问",
      message: "内容不存在或已下架，可能已被作者删除或设为私密",
    };
  }

  if (code === -400 || trimmed.includes("请求参数")) {
    return {
      code: -400,
      title: "请求参数异常",
      advice: "请刷新当前标签页重试",
      message: "请求参数异常，请刷新当前标签页重试",
    };
  }

  if (
    lower.includes("media_err=3") ||
    lower.includes("media_err=4") ||
    lower.includes("media_err_decode") ||
    lower.includes("media_err_src_not_supported") ||
    trimmed.includes("解码异常") ||
    trimmed.includes("解码失败") ||
    trimmed.includes("解码器不支持") ||
    trimmed.includes("未收到有效视频解码帧")
  ) {
    return {
      title: "当前视频编码不被本机解码器支持",
      advice: "可点击切换至兼容性最强的 AVC / H.264 编码重试播放",
      message: "当前视频编码不被本机解码器支持，建议切换至 AVC / H.264 编码重试",
    };
  }

  if (
    lower.includes("tls") ||
    lower.includes("certificate") ||
    lower.includes("schannel") ||
    trimmed.includes("证书校验失败")
  ) {
    return {
      title: "媒体节点 TLS 证书校验失败",
      advice: "请核对系统时间是否准确，或检查本机代理/杀软的 HTTPS 拦截设置",
      message: "媒体节点 TLS 证书校验失败，请检查系统时间或本地 HTTPS 拦截代理",
    };
  }

  if (lower.includes("http 403") || lower.includes("http 410") || trimmed.includes("链接已失效")) {
    return {
      title: "媒体流鉴权或链接已失效",
      advice: "请点击「重试加载」重新获取播放地址，若仍失败请检查登录状态",
      message: "媒体流鉴权或链接已失效，请重新加载以刷新播放地址",
    };
  }

  if (
    lower.includes("http 504") ||
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    trimmed.includes("超时") ||
    lower.includes("network") ||
    lower.includes("failed to fetch") ||
    trimmed.includes("连接失败")
  ) {
    return {
      title: "网络连接异常或请求超时",
      advice: "请检查本机网络连接后点击刷新重试",
      message: "网络连接异常或请求超时，请检查网络后刷新重试",
    };
  }

  return {
    code,
    title: trimmed.length > 80 ? `${trimmed.slice(0, 80)}...` : trimmed,
    advice: "如问题持续出现，可在设置页「关于与排障」导出脱敏诊断信息",
    message: trimmed,
  };
}

export function formatErrorMessage(prefix: string, raw: unknown): string {
  const friendly = humanizeBiliError(raw);
  return prefix ? `${prefix}：${friendly.message}` : friendly.message;
}
