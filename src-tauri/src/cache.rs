use crate::app_error::RateLimitSnapshot;
use crate::danmaku::DanmakuItem;
use crate::sponsorblock::SponsorFetchResponse;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::future::Future;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::sync::{broadcast, Mutex, RwLock};

pub const VIDEO_DETAIL_TTL_SECS: u64 = 180;
pub const VIDEO_DETAIL_CAP: usize = 120;
pub const DANMAKU_SEG_TTL_SECS: u64 = 300;
pub const DANMAKU_SEG_CAP: usize = 240;
pub const BSB_TTL_SECS: u64 = 6 * 3600;
pub const BSB_CAP: usize = 500;

fn unix_now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

struct CacheEntry<V> {
    value: V,
    expires_at: Instant,
    last_access_seq: u64,
}

/// 零外部依赖的 TTL + LRU 内存缓存
pub struct TtlLruCache<V: Clone> {
    cap: usize,
    seq: u64,
    map: HashMap<String, CacheEntry<V>>,
    pub hits: u64,
    pub misses: u64,
    pub evictions: u64,
}

impl<V: Clone> TtlLruCache<V> {
    pub fn new(cap: usize) -> Self {
        Self {
            cap: cap.max(1),
            seq: 0,
            map: HashMap::new(),
            hits: 0,
            misses: 0,
            evictions: 0,
        }
    }

    pub fn get(&mut self, key: &str) -> Option<V> {
        let now = Instant::now();
        if let Some(entry) = self.map.get_mut(key) {
            if now < entry.expires_at {
                self.seq = self.seq.wrapping_add(1);
                entry.last_access_seq = self.seq;
                self.hits = self.hits.saturating_add(1);
                return Some(entry.value.clone());
            }
            // 惰性过期清理
            self.map.remove(key);
        }
        self.misses = self.misses.saturating_add(1);
        None
    }

    pub fn insert(&mut self, key: String, value: V, ttl: Duration) {
        if ttl.is_zero() {
            return;
        }
        let now = Instant::now();
        self.purge_expired_at(now);

        if !self.map.contains_key(&key) && self.map.len() >= self.cap {
            if let Some(lru_key) = self
                .map
                .iter()
                .min_by_key(|(_, v)| v.last_access_seq)
                .map(|(k, _)| k.clone())
            {
                self.map.remove(&lru_key);
                self.evictions = self.evictions.saturating_add(1);
            }
        }

        self.seq = self.seq.wrapping_add(1);
        self.map.insert(
            key,
            CacheEntry {
                value,
                expires_at: now + ttl,
                last_access_seq: self.seq,
            },
        );
    }

    fn purge_expired_at(&mut self, now: Instant) -> usize {
        let before = self.map.len();
        self.map.retain(|_, v| now < v.expires_at);
        before.saturating_sub(self.map.len())
    }

    pub fn purge_expired(&mut self) -> usize {
        self.purge_expired_at(Instant::now())
    }

    pub fn clear(&mut self) {
        self.map.clear();
    }

    pub fn len(&self) -> usize {
        self.map.len()
    }

    pub fn is_empty(&self) -> bool {
        self.map.is_empty()
    }
}

/// 并发重复请求合并器（In-Flight Request Coalescing / Singleflight）
pub struct InFlightCoalescer<V: Clone + Send + 'static> {
    inflight: Mutex<HashMap<String, broadcast::Sender<Result<V, String>>>>,
}

impl<V: Clone + Send + 'static> Default for InFlightCoalescer<V> {
    fn default() -> Self {
        Self::new()
    }
}

impl<V: Clone + Send + 'static> InFlightCoalescer<V> {
    pub fn new() -> Self {
        Self {
            inflight: Mutex::new(HashMap::new()),
        }
    }

    /// 相同 key 的并发请求仅执行一次 `loader`，其余并发调用共享同一个广播结果
    pub async fn run<F, Fut>(&self, key: &str, loader: F) -> Result<V, String>
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = Result<V, String>>,
    {
        let (is_leader, tx, mut rx) = {
            let mut map = self.inflight.lock().await;
            if let Some(existing_tx) = map.get(key) {
                (false, existing_tx.clone(), existing_tx.subscribe())
            } else {
                let (new_tx, new_rx) = broadcast::channel(1);
                map.insert(key.to_string(), new_tx.clone());
                (true, new_tx, new_rx)
            }
        };

        if !is_leader {
            return match rx.recv().await {
                Ok(res) => res,
                Err(_) => loader().await,
            };
        }

        let res = loader().await;
        {
            let mut map = self.inflight.lock().await;
            map.remove(key);
        }
        let _ = tx.send(res.clone());
        res
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiskBsbEntry {
    expires_at_unix: u64,
    response: SponsorFetchResponse,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CacheStatsDto {
    pub video_detail_entries: usize,
    pub danmaku_seg_entries: usize,
    pub bsb_entries: usize,
    pub bsb_disk_bytes: u64,
    pub total_hits: u64,
    pub total_misses: u64,
    pub total_evictions: u64,
    pub hit_rate: f64,
    pub rate_limited: bool,
    pub rate_limit_cooldown_ms: u64,
    pub consecutive_rate_limits: u32,
}

/// 分层 API 缓存中心：视频详情 / 弹幕分段 / BSB 社区片段（内存 + 轻量磁盘缓存）
pub struct ApiCacheHub {
    bsb_disk_path: Option<PathBuf>,
    pub video_detail: RwLock<TtlLruCache<Value>>,
    pub danmaku_seg: RwLock<TtlLruCache<Vec<DanmakuItem>>>,
    pub bsb: RwLock<TtlLruCache<SponsorFetchResponse>>,
    bsb_disk_map: RwLock<HashMap<String, DiskBsbEntry>>,
    /// 单调递增版本号，防止 clear_all 后被在飞的旧快照写盘任务回写
    bsb_disk_gen: Arc<std::sync::atomic::AtomicU64>,
    bsb_disk_lock: Arc<tokio::sync::Mutex<()>>,
    pub video_detail_flight: InFlightCoalescer<Value>,
    pub danmaku_seg_flight: InFlightCoalescer<Vec<DanmakuItem>>,
    pub bsb_flight: InFlightCoalescer<SponsorFetchResponse>,
}

impl ApiCacheHub {
    pub fn new(app_data_dir: Option<PathBuf>) -> Arc<Self> {
        let bsb_disk_path = app_data_dir.map(|dir| dir.join("bsb_cache.json"));
        let mut bsb_cache = TtlLruCache::new(BSB_CAP);
        let mut disk_map: HashMap<String, DiskBsbEntry> = HashMap::new();

        if let Some(ref path) = bsb_disk_path {
            if path.exists() {
                if let Ok(raw) = fs::read_to_string(path) {
                    if let Ok(parsed) = serde_json::from_str::<HashMap<String, DiskBsbEntry>>(&raw) {
                        let now_unix = unix_now_secs();
                        for (k, entry) in parsed {
                            if entry.expires_at_unix > now_unix {
                                let rem = entry.expires_at_unix - now_unix;
                                bsb_cache.insert(
                                    k.clone(),
                                    entry.response.clone(),
                                    Duration::from_secs(rem),
                                );
                                disk_map.insert(k, entry);
                            }
                        }
                    }
                }
            }
        }

        Arc::new(Self {
            bsb_disk_path,
            video_detail: RwLock::new(TtlLruCache::new(VIDEO_DETAIL_CAP)),
            danmaku_seg: RwLock::new(TtlLruCache::new(DANMAKU_SEG_CAP)),
            bsb: RwLock::new(bsb_cache),
            bsb_disk_map: RwLock::new(disk_map),
            bsb_disk_gen: Arc::new(std::sync::atomic::AtomicU64::new(0)),
            bsb_disk_lock: Arc::new(tokio::sync::Mutex::new(())),
            video_detail_flight: InFlightCoalescer::new(),
            danmaku_seg_flight: InFlightCoalescer::new(),
            bsb_flight: InFlightCoalescer::new(),
        })
    }

    pub async fn get_bsb(&self, key: &str) -> Option<SponsorFetchResponse> {
        let mut guard = self.bsb.write().await;
        guard.get(key)
    }

    /// 仅在 hit / not_found 状态写入 BSB 缓存（不长缓瞬时网络错误）
    pub async fn set_bsb(&self, key: String, resp: SponsorFetchResponse) {
        if resp.status != "hit" && resp.status != "not_found" {
            return;
        }
        let ttl_secs = if resp.status == "hit" {
            BSB_TTL_SECS
        } else {
            // 未收录视频短缓存 30 分钟，避免社区新标注长期看不到
            1800
        };
        {
            let mut guard = self.bsb.write().await;
            guard.insert(key.clone(), resp.clone(), Duration::from_secs(ttl_secs));
        }

        let expires_at_unix = unix_now_secs().saturating_add(ttl_secs);
        let snapshot = {
            let mut dmap = self.bsb_disk_map.write().await;
            let now_unix = unix_now_secs();
            dmap.retain(|_, v| v.expires_at_unix > now_unix);
            if dmap.len() >= BSB_CAP {
                if let Some(oldest_k) = dmap
                    .iter()
                    .min_by_key(|(_, v)| v.expires_at_unix)
                    .map(|(k, _)| k.clone())
                {
                    dmap.remove(&oldest_k);
                }
            }
            dmap.insert(
                key,
                DiskBsbEntry {
                    expires_at_unix,
                    response: resp,
                },
            );
            dmap.clone()
        };

        if let Some(ref path) = self.bsb_disk_path {
            let path = path.clone();
            let gen = self
                .bsb_disk_gen
                .fetch_add(1, std::sync::atomic::Ordering::SeqCst)
                + 1;
            let gen_ref = Arc::clone(&self.bsb_disk_gen);
            let lock_ref = Arc::clone(&self.bsb_disk_lock);
            tokio::spawn(async move {
                let _disk_guard = lock_ref.lock().await;
                if gen_ref.load(std::sync::atomic::Ordering::SeqCst) != gen {
                    return;
                }
                let _ = tokio::task::spawn_blocking(move || {
                    if gen_ref.load(std::sync::atomic::Ordering::SeqCst) != gen {
                        return;
                    }
                    if let Ok(json) = serde_json::to_string(&snapshot) {
                        if let Err(err) = crate::storage::atomic_write_bytes(&path, json.as_bytes()) {
                            eprintln!("[cache] 写入 bsb_cache.json 失败: {err}");
                        }
                    }
                })
                .await;
            });
        }
    }

    pub async fn stats(&self, rl: RateLimitSnapshot) -> CacheStatsDto {
        let mut vd = self.video_detail.write().await;
        let mut dm = self.danmaku_seg.write().await;
        let mut bsb = self.bsb.write().await;
        vd.purge_expired();
        dm.purge_expired();
        bsb.purge_expired();

        let total_hits = vd.hits.saturating_add(dm.hits).saturating_add(bsb.hits);
        let total_misses = vd.misses.saturating_add(dm.misses).saturating_add(bsb.misses);
        let total_evictions = vd
            .evictions
            .saturating_add(dm.evictions)
            .saturating_add(bsb.evictions);
        let total_req = total_hits.saturating_add(total_misses);
        let hit_rate = if total_req > 0 {
            ((total_hits as f64 / total_req as f64) * 1000.0).round() / 10.0
        } else {
            0.0
        };

        let bsb_disk_bytes = self
            .bsb_disk_path
            .as_ref()
            .and_then(|p| fs::metadata(p).ok())
            .map(|m| m.len())
            .unwrap_or(0);

        CacheStatsDto {
            video_detail_entries: vd.len(),
            danmaku_seg_entries: dm.len(),
            bsb_entries: bsb.len(),
            bsb_disk_bytes,
            total_hits,
            total_misses,
            total_evictions,
            hit_rate,
            rate_limited: rl.rate_limited,
            rate_limit_cooldown_ms: rl.cooldown_ms,
            consecutive_rate_limits: rl.consecutive_count,
        }
    }

    pub async fn clear_all(&self, rl: RateLimitSnapshot) -> CacheStatsDto {
        self.bsb_disk_gen
            .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        {
            self.video_detail.write().await.clear();
            self.danmaku_seg.write().await.clear();
            self.bsb.write().await.clear();
            self.bsb_disk_map.write().await.clear();
        }
        if let Some(ref path) = self.bsb_disk_path {
            let _disk_guard = self.bsb_disk_lock.lock().await;
            let _ = fs::remove_file(path);
        }
        self.stats(rl).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn test_ttl_lru_cache_expiration_and_eviction() {
        let mut cache = TtlLruCache::new(2);
        cache.insert("k1".to_string(), 10, Duration::from_millis(60));
        cache.insert("k2".to_string(), 20, Duration::from_secs(10));

        // 访问 k1 使其变为最近使用
        assert_eq!(cache.get("k1"), Some(10));
        // 插入 k3 应淘汰 k2
        cache.insert("k3".to_string(), 30, Duration::from_secs(10));
        assert_eq!(cache.get("k2"), None);
        assert_eq!(cache.get("k1"), Some(10));
        assert_eq!(cache.get("k3"), Some(30));
        assert_eq!(cache.evictions, 1);

        // 等待 k1 过期
        std::thread::sleep(Duration::from_millis(80));
        assert_eq!(cache.get("k1"), None);
        assert_eq!(cache.purge_expired(), 0);
        assert_eq!(cache.len(), 1);
    }

    #[tokio::test]
    async fn test_inflight_coalescer_runs_loader_once_for_concurrent_callers() {
        let coalescer = Arc::new(InFlightCoalescer::<String>::new());
        let calls = Arc::new(AtomicUsize::new(0));

        let mut handles = Vec::new();
        for _ in 0..10 {
            let c = Arc::clone(&coalescer);
            let cnt = Arc::clone(&calls);
            handles.push(tokio::spawn(async move {
                c.run("same-key", || async move {
                    cnt.fetch_add(1, Ordering::SeqCst);
                    tokio::time::sleep(Duration::from_millis(40)).await;
                    Ok("shared-value".to_string())
                })
                .await
            }));
        }

        for h in handles {
            let res = h.await.expect("join").expect("ok");
            assert_eq!(res, "shared-value");
        }
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn test_bsb_disk_cache_roundtrip_and_clear() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "bilipure_cache_test_{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&tmp_dir).expect("create tmp");

        let hub = ApiCacheHub::new(Some(tmp_dir.clone()));
        let sample = SponsorFetchResponse {
            segments: Vec::new(),
            status: "not_found".to_string(),
            http_status: Some(404),
            elapsed_ms: 42,
            endpoint: "https://bsbsb.top".to_string(),
            detail: "none".to_string(),
        };
        hub.set_bsb("key-1".to_string(), sample.clone()).await;

        // 网络错误不应被写入缓存
        let err_sample = SponsorFetchResponse {
            status: "network_error".to_string(),
            ..sample.clone()
        };
        hub.set_bsb("key-err".to_string(), err_sample).await;
        assert!(hub.get_bsb("key-1").await.is_some());
        assert!(hub.get_bsb("key-err").await.is_none());

        tokio::time::sleep(Duration::from_millis(80)).await;

        // 重新加载验证磁盘持久化
        let reloaded = ApiCacheHub::new(Some(tmp_dir.clone()));
        assert!(reloaded.get_bsb("key-1").await.is_some());

        let cleared = reloaded
            .clear_all(RateLimitSnapshot {
                rate_limited: false,
                cooldown_ms: 0,
                consecutive_count: 0,
            })
            .await;
        assert_eq!(cleared.bsb_entries, 0);
        assert_eq!(cleared.bsb_disk_bytes, 0);
        assert!(reloaded.get_bsb("key-1").await.is_none());

        let _ = fs::remove_dir_all(&tmp_dir);
    }
}
