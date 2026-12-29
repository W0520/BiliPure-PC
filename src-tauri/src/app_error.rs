use rand::Rng;
use serde::{Serialize, Serializer};
use serde::ser::SerializeStruct;
use std::time::{Duration, Instant};
use thiserror::Error;
use tokio::sync::RwLock;

/// 统一的后端错误枚举，序列化为结构化 JSON `{ code, message, retryAfterMs? }`
#[derive(Debug, Error, Clone)]
pub enum AppError {
    #[error("{0}")]
    Network(String),
    #[error("{message}")]
    RateLimited {
        status: u16,
        retry_after_ms: u64,
        message: String,
    },
    #[error("{message}")]
    BiliApi { code: i64, message: String },
    #[error("{0}")]
    AuthRequired(String),
    #[error("{0}")]
    Storage(String),
    #[error("{0}")]
    Cache(String),
    #[error("{0}")]
    InvalidInput(String),
    #[error("{0}")]
    Internal(String),
}

impl AppError {
    pub fn error_code(&self) -> &'static str {
        match self {
            AppError::Network(_) => "NETWORK_ERROR",
            AppError::RateLimited { .. } => "RATE_LIMITED",
            AppError::BiliApi { .. } => "BILI_API_ERROR",
            AppError::AuthRequired(_) => "AUTH_REQUIRED",
            AppError::Storage(_) => "STORAGE_ERROR",
            AppError::Cache(_) => "CACHE_ERROR",
            AppError::InvalidInput(_) => "INVALID_INPUT",
            AppError::Internal(_) => "INTERNAL_ERROR",
        }
    }

    pub fn retry_after_ms(&self) -> Option<u64> {
        match self {
            AppError::RateLimited { retry_after_ms, .. } => Some(*retry_after_ms),
            _ => None,
        }
    }
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        let mut state = serializer.serialize_struct("AppError", 3)?;
        state.serialize_field("code", self.error_code())?;
        state.serialize_field("message", &self.to_string())?;
        if let Some(ms) = self.retry_after_ms() {
            state.serialize_field("retryAfterMs", &ms)?;
        }
        state.end()
    }
}

impl From<String> for AppError {
    fn from(s: String) -> Self {
        AppError::Internal(s)
    }
}

impl From<&str> for AppError {
    fn from(s: &str) -> Self {
        AppError::Internal(s.to_string())
    }
}

/// 风控熔断快照，供前端设置页展示
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RateLimitSnapshot {
    pub rate_limited: bool,
    pub cooldown_ms: u64,
    pub consecutive_count: u32,
}

#[derive(Debug, Default)]
struct CircuitState {
    consecutive_412: u32,
    consecutive_429: u32,
    cooldown_until: Option<Instant>,
    last_status: u16,
}

/// 礼貌限流与 412/429 熔断退避守卫
#[derive(Debug, Default)]
pub struct RateLimitGuard {
    state: RwLock<CircuitState>,
}

impl RateLimitGuard {
    pub fn new() -> Self {
        Self {
            state: RwLock::new(CircuitState::default()),
        }
    }

    /// 解析 HTTP Retry-After 头部（支持整数秒），上限 5000ms
    pub fn parse_retry_after_ms(header_val: Option<&str>) -> Option<u64> {
        let raw = header_val?.trim();
        let secs = raw.parse::<u64>().ok()?;
        Some(secs.saturating_mul(1000).min(5000))
    }

    /// 计算带抖动的指数退避耗时（上限 5000ms）
    pub fn compute_backoff_ms(attempt: u32, retry_after_header: Option<&str>) -> u64 {
        if let Some(explicit) = Self::parse_retry_after_ms(retry_after_header) {
            return explicit.max(200);
        }
        let base = 400u64.saturating_mul(1u64 << attempt.min(4));
        let jitter: u64 = rand::thread_rng().gen_range(80..=260);
        base.saturating_add(jitter).min(5000)
    }

    /// 请求发起前检查是否处于熔断冷却期
    pub async fn check_allowed(&self) -> Result<(), AppError> {
        let mut guard = self.state.write().await;
        if let Some(until) = guard.cooldown_until {
            let now = Instant::now();
            if now < until {
                let remaining = until.duration_since(now).as_millis() as u64;
                let status = if guard.last_status == 0 {
                    412
                } else {
                    guard.last_status
                };
                return Err(AppError::RateLimited {
                    status,
                    retry_after_ms: remaining,
                    message: format!(
                        "触发 B 站风控限流 (HTTP {status})，已熔断冷却，请约 {} 秒后重试",
                        (remaining + 999) / 1000
                    ),
                });
            }
            guard.cooldown_until = None;
        }
        Ok(())
    }

    /// 记录一次 412/429 或 -412/-509 风控事件；连续触发时开启 30s 熔断窗口
    pub async fn record_rate_limit(&self, status: u16, retry_after_ms: Option<u64>) -> u64 {
        let mut guard = self.state.write().await;
        guard.last_status = status;
        let should_trip = if status == 412 {
            guard.consecutive_412 = guard.consecutive_412.saturating_add(1);
            guard.consecutive_412 >= 2
        } else {
            guard.consecutive_429 = guard.consecutive_429.saturating_add(1);
            guard.consecutive_429 >= 3
        };
        if should_trip {
            let cooldown_ms = retry_after_ms.unwrap_or(30_000).clamp(5_000, 60_000);
            guard.cooldown_until = Some(Instant::now() + Duration::from_millis(cooldown_ms));
            cooldown_ms
        } else {
            retry_after_ms.unwrap_or(0)
        }
    }

    /// 成功响应后重置连续限流计数
    pub async fn record_success(&self) {
        let mut guard = self.state.write().await;
        if guard.consecutive_412 > 0 || guard.consecutive_429 > 0 || guard.cooldown_until.is_some() {
            guard.consecutive_412 = 0;
            guard.consecutive_429 = 0;
            guard.cooldown_until = None;
        }
    }

    /// 获取当前风控状态快照
    pub async fn status_snapshot(&self) -> RateLimitSnapshot {
        let guard = self.state.read().await;
        let (rate_limited, cooldown_ms) = match guard.cooldown_until {
            Some(until) => {
                let now = Instant::now();
                if now < until {
                    (true, until.duration_since(now).as_millis() as u64)
                } else {
                    (false, 0)
                }
            }
            None => (false, 0),
        };
        RateLimitSnapshot {
            rate_limited,
            cooldown_ms,
            consecutive_count: guard.consecutive_412.saturating_add(guard.consecutive_429),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_app_error_serialize_format() {
        let err = AppError::RateLimited {
            status: 412,
            retry_after_ms: 12000,
            message: "触发限流".to_string(),
        };
        let val = serde_json::to_value(&err).expect("serialize AppError");
        assert_eq!(val["code"], "RATE_LIMITED");
        assert_eq!(val["message"], "触发限流");
        assert_eq!(val["retryAfterMs"], 12000);

        let plain = AppError::Storage("磁盘满".to_string());
        let pv = serde_json::to_value(&plain).expect("serialize plain");
        assert_eq!(pv["code"], "STORAGE_ERROR");
        assert!(pv.get("retryAfterMs").is_none());
    }

    #[tokio::test]
    async fn test_rate_limit_guard_circuit_breaker_and_reset() {
        let guard = RateLimitGuard::new();
        assert!(guard.check_allowed().await.is_ok());

        // 第 1 次 412 不熔断
        guard.record_rate_limit(412, None).await;
        assert!(guard.check_allowed().await.is_ok());

        // 第 2 次 412 开启熔断冷却
        let cd = guard.record_rate_limit(412, Some(8000)).await;
        assert_eq!(cd, 8000);
        let err = guard.check_allowed().await.expect_err("should be rate limited");
        assert_eq!(err.error_code(), "RATE_LIMITED");

        let snap = guard.status_snapshot().await;
        assert!(snap.rate_limited);
        assert!(snap.cooldown_ms > 0);
        assert_eq!(snap.consecutive_count, 2);

        // 成功后重置
        guard.record_success().await;
        assert!(guard.check_allowed().await.is_ok());
        assert!(!guard.status_snapshot().await.rate_limited);
    }

    #[test]
    fn test_compute_backoff_respects_retry_after_and_cap() {
        assert_eq!(RateLimitGuard::compute_backoff_ms(0, Some("2")), 2000);
        assert_eq!(RateLimitGuard::compute_backoff_ms(0, Some("99")), 5000);
        let b0 = RateLimitGuard::compute_backoff_ms(0, None);
        assert!((480..=660).contains(&b0));
        let b_high = RateLimitGuard::compute_backoff_ms(10, None);
        assert!(b_high <= 5000);
    }
}
