use crate::bili_client::BiliClient;
use crate::proxy::DEFAULT_USER_AGENT;
use crate::wbi;
use flate2::read::ZlibDecoder;
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Read;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::sync::{watch, Mutex};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::Message;

const LIVE_REFERER: &str = "https://live.bilibili.com/";
const LIVE_ORIGIN: &str = "https://live.bilibili.com";
const HEADER_LEN: usize = 16;
const OP_HEARTBEAT: u32 = 2;
const OP_POPULARITY: u32 = 3;
const OP_COMMAND: u32 = 5;
const OP_AUTH: u32 = 7;
const OP_AUTH_REPLY: u32 = 8;
const MAX_DECOMPRESS_BYTES: u64 = 4 * 1024 * 1024;
const MAX_DECODE_DEPTH: u8 = 3;
const MAX_RECONNECT_ATTEMPTS: usize = 3;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LiveDanmakuEvent {
    pub id: String,
    pub room_id: i64,
    /// "danmaku" | "online" | "status" | "ws_status"
    pub kind: String,
    pub content: String,
    pub uname: String,
    pub uid: i64,
    pub color: u32,
    pub color_hex: String,
    pub mode: i32,
    pub timestamp: i64,
    pub medal_name: Option<String>,
    pub medal_level: Option<i32>,
    pub online: Option<i64>,
    pub live_status: Option<i64>,
    pub ws_status: Option<String>,
}

/// 构造 B 站直播 WebSocket 16 字节大端二进制包
pub fn build_live_packet(operation: u32, protover: u16, body: &[u8]) -> Vec<u8> {
    let total_len = (HEADER_LEN + body.len()) as u32;
    let mut buf = Vec::with_capacity(HEADER_LEN + body.len());
    buf.extend_from_slice(&total_len.to_be_bytes());
    buf.extend_from_slice(&(HEADER_LEN as u16).to_be_bytes());
    buf.extend_from_slice(&protover.to_be_bytes());
    buf.extend_from_slice(&operation.to_be_bytes());
    buf.extend_from_slice(&1u32.to_be_bytes());
    buf.extend_from_slice(body);
    buf
}

/// 构造认证包（protover=2, platform="web", type=2, key=token）
pub fn build_auth_packet(room_id: i64, uid: i64, token: &str, buvid: Option<&str>) -> Vec<u8> {
    let payload = json!({
        "uid": uid,
        "roomid": room_id,
        "protover": 2,
        "buvid": buvid.unwrap_or(""),
        "platform": "web",
        "type": 2,
        "key": token,
    });
    let bytes = serde_json::to_vec(&payload).unwrap_or_default();
    build_live_packet(OP_AUTH, 1, &bytes)
}

/// 构造 30 秒心跳包
pub fn build_heartbeat_packet() -> Vec<u8> {
    build_live_packet(OP_HEARTBEAT, 1, b"[object Object]")
}

/// 解包 B 站直播二进制帧，支持 protover=2 zlib 解压（限制最大深度与解压大小防炸弹）
pub fn decode_live_frames(raw: &[u8], depth: u8) -> Vec<(u32, Vec<u8>)> {
    if depth > MAX_DECODE_DEPTH {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut offset = 0usize;
    while offset + HEADER_LEN <= raw.len() {
        let packet_len = u32::from_be_bytes([
            raw[offset],
            raw[offset + 1],
            raw[offset + 2],
            raw[offset + 3],
        ]) as usize;
        let header_len = u16::from_be_bytes([raw[offset + 4], raw[offset + 5]]) as usize;
        let protover = u16::from_be_bytes([raw[offset + 6], raw[offset + 7]]);
        let operation = u32::from_be_bytes([
            raw[offset + 8],
            raw[offset + 9],
            raw[offset + 10],
            raw[offset + 11],
        ]);
        if packet_len < HEADER_LEN || header_len < HEADER_LEN || header_len > packet_len {
            break;
        }
        if offset + packet_len > raw.len() {
            break;
        }
        let body = &raw[offset + header_len..offset + packet_len];
        if operation == OP_COMMAND && protover == 2 {
            let decoder = ZlibDecoder::new(body);
            let mut limited = decoder.take(MAX_DECOMPRESS_BYTES);
            let mut decompressed = Vec::new();
            if limited.read_to_end(&mut decompressed).is_ok() {
                out.extend(decode_live_frames(&decompressed, depth + 1));
            }
        } else if operation == OP_COMMAND && protover == 3 {
            // 当前未引入 brotli 依赖，显式丢弃避免将压缩字节误作 JSON 解析
        } else {
            out.push((operation, body.to_vec()));
        }
        offset += packet_len;
    }
    out
}

/// 校验服务端返回的 `OP_AUTH_REPLY`（op=8）帧是否认证成功
pub fn is_auth_reply_ok(raw: &[u8]) -> Option<bool> {
    for (op, body) in decode_live_frames(raw, 0) {
        if op == OP_AUTH_REPLY {
            if body.is_empty() {
                return Some(true);
            }
            if let Ok(json) = serde_json::from_slice::<Value>(&body) {
                let code = json.get("code").and_then(|v| v.as_i64()).unwrap_or(0);
                return Some(code == 0);
            }
            return Some(false);
        }
    }
    None
}

/// 纯净消息过滤器：仅提取纯文本 `DANMU_MSG*`、`ONLINE_RANK_COUNT`、`LIVE`、`PREPARING`；
/// 彻底丢弃礼物、舰长、SC、PK、进场欢迎、系统公告等一切噪音。
pub fn parse_pure_live_packet(room_id: i64, raw: &[u8]) -> Vec<LiveDanmakuEvent> {
    let mut events = Vec::new();
    let now_ts = wbi::current_unix_secs() as i64;

    for (op, body) in decode_live_frames(raw, 0) {
        if op == OP_POPULARITY && body.len() >= 4 {
            let pop = u32::from_be_bytes([body[0], body[1], body[2], body[3]]) as i64;
            events.push(LiveDanmakuEvent {
                id: format!("pop-{room_id}-{now_ts}-{pop}"),
                room_id,
                kind: "online".to_string(),
                content: String::new(),
                uname: String::new(),
                uid: 0,
                color: 0xFFFFFF,
                color_hex: "#FFFFFF".to_string(),
                mode: 1,
                timestamp: now_ts,
                medal_name: None,
                medal_level: None,
                online: Some(pop),
                live_status: None,
                ws_status: None,
            });
            continue;
        }

        if op != OP_COMMAND {
            continue;
        }

        let Ok(json) = serde_json::from_slice::<Value>(&body) else {
            continue;
        };
        let cmd = json.get("cmd").and_then(|v| v.as_str()).unwrap_or("");

        if cmd.starts_with("DANMU_MSG") {
            let Some(info) = json.get("info").and_then(|v| v.as_array()) else {
                continue;
            };
            let content = info
                .get(1)
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if content.is_empty() {
                continue;
            }
            let meta = info.get(0).and_then(|v| v.as_array());
            let mode = meta
                .and_then(|m| m.get(1))
                .and_then(|v| v.as_i64())
                .unwrap_or(1) as i32;
            let color = meta
                .and_then(|m| m.get(3))
                .and_then(|v| v.as_u64())
                .unwrap_or(0xFFFFFF) as u32;
            let ts_raw = meta
                .and_then(|m| m.get(4))
                .and_then(|v| v.as_i64())
                .unwrap_or(now_ts * 1000);
            let ts_sec = if ts_raw > 10_000_000_000 {
                ts_raw / 1000
            } else {
                ts_raw
            };
            let user_arr = info.get(2).and_then(|v| v.as_array());
            let uid = user_arr
                .and_then(|u| u.get(0))
                .and_then(|v| v.as_i64())
                .unwrap_or(0);
            let uname = user_arr
                .and_then(|u| u.get(1))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let medal_arr = info.get(3).and_then(|v| v.as_array());
            let medal_level = medal_arr
                .and_then(|m| m.get(0))
                .and_then(|v| v.as_i64())
                .map(|v| v as i32);
            let medal_name = medal_arr
                .and_then(|m| m.get(1))
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let id = meta
                .and_then(|m| m.get(15))
                .and_then(|v| v.get("extra"))
                .and_then(|v| v.as_str())
                .and_then(|s| serde_json::from_str::<Value>(s).ok())
                .and_then(|v| v.get("id_str").and_then(|x| x.as_str().map(str::to_string)))
                .unwrap_or_else(|| format!("dm-{room_id}-{ts_raw}-{uid}-{}", content.len()));

            events.push(LiveDanmakuEvent {
                id,
                room_id,
                kind: "danmaku".to_string(),
                content: content.to_string(),
                uname,
                uid,
                color,
                color_hex: format!("#{:06X}", color & 0x00FF_FFFF),
                mode,
                timestamp: ts_sec,
                medal_name,
                medal_level,
                online: None,
                live_status: None,
                ws_status: None,
            });
            continue;
        }

        if cmd == "ONLINE_RANK_COUNT" {
            if let Some(count) = json.pointer("/data/count").and_then(|v| v.as_i64()) {
                events.push(LiveDanmakuEvent {
                    id: format!("online-{room_id}-{now_ts}-{count}"),
                    room_id,
                    kind: "online".to_string(),
                    content: String::new(),
                    uname: String::new(),
                    uid: 0,
                    color: 0xFFFFFF,
                    color_hex: "#FFFFFF".to_string(),
                    mode: 1,
                    timestamp: now_ts,
                    medal_name: None,
                    medal_level: None,
                    online: Some(count),
                    live_status: None,
                    ws_status: None,
                });
            }
            continue;
        }

        if cmd == "LIVE" {
            events.push(LiveDanmakuEvent {
                id: format!("status-{room_id}-{now_ts}-live"),
                room_id,
                kind: "status".to_string(),
                content: "直播已开始".to_string(),
                uname: String::new(),
                uid: 0,
                color: 0xFFFFFF,
                color_hex: "#FFFFFF".to_string(),
                mode: 1,
                timestamp: now_ts,
                medal_name: None,
                medal_level: None,
                online: None,
                live_status: Some(1),
                ws_status: None,
            });
            continue;
        }

        if cmd == "PREPARING" {
            events.push(LiveDanmakuEvent {
                id: format!("status-{room_id}-{now_ts}-preparing"),
                room_id,
                kind: "status".to_string(),
                content: "主播暂未开播".to_string(),
                uname: String::new(),
                uid: 0,
                color: 0xFFFFFF,
                color_hex: "#FFFFFF".to_string(),
                mode: 1,
                timestamp: now_ts,
                medal_name: None,
                medal_level: None,
                online: None,
                live_status: Some(0),
                ws_status: None,
            });
            continue;
        }

        // 其余 SEND_GIFT / COMBO_SEND / GUARD_BUY / SUPER_CHAT_MESSAGE / INTERACT_WORD / ENTRY_EFFECT / NOTICE_MSG / PK_* 等一律彻底丢弃
    }

    events
}

fn emit_ws_status(app: &AppHandle, room_id: i64, status: &str, msg: &str) {
    let evt = LiveDanmakuEvent {
        id: format!("ws-{room_id}-{}-{status}", wbi::current_unix_secs()),
        room_id,
        kind: "ws_status".to_string(),
        content: msg.to_string(),
        uname: String::new(),
        uid: 0,
        color: 0xFFFFFF,
        color_hex: "#FFFFFF".to_string(),
        mode: 1,
        timestamp: wbi::current_unix_secs() as i64,
        medal_name: None,
        medal_level: None,
        online: None,
        live_status: None,
        ws_status: Some(status.to_string()),
    };
    let _ = app.emit("live-danmaku", &evt);
}

#[derive(Debug, Clone)]
struct DanmuHostEntry {
    host: String,
    wss_port: u16,
}

async fn fetch_danmu_info(
    client: &BiliClient,
    room_id: i64,
) -> Result<(String, Vec<DanmuHostEntry>), String> {
    let res = client
        .get_wbi_json_with_headers(
            "https://api.live.bilibili.com/xlive/web-room/v1/index/getDanmuInfo",
            vec![
                ("id".to_string(), room_id.to_string()),
                ("type".to_string(), "0".to_string()),
            ],
            LIVE_REFERER,
            LIVE_ORIGIN,
        )
        .await?;
    let code = res.get("code").and_then(|v| v.as_i64()).unwrap_or(-1);
    if code != 0 {
        let msg = res
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("获取弹幕服务器信息失败");
        return Err(format!("{msg} ({code})"));
    }
    let token = res
        .pointer("/data/token")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let mut hosts = Vec::new();
    if let Some(arr) = res.pointer("/data/host_list").and_then(|v| v.as_array()) {
        for item in arr {
            let host = item
                .get("host")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let wss_port = item
                .get("wss_port")
                .and_then(|v| v.as_u64())
                .unwrap_or(443) as u16;
            if !host.is_empty() {
                hosts.push(DanmuHostEntry { host, wss_port });
            }
        }
    }
    if hosts.is_empty() {
        hosts.push(DanmuHostEntry {
            host: "broadcastlv.chat.bilibili.com".to_string(),
            wss_port: 443,
        });
    }
    Ok((token, hosts))
}

struct LiveSessionHandle {
    generation: u64,
    cancel_tx: watch::Sender<bool>,
    task: tokio::task::JoinHandle<()>,
}

pub struct LiveDanmakuManager {
    sessions: Mutex<HashMap<i64, LiveSessionHandle>>,
    gen_seq: AtomicU64,
}

impl Default for LiveDanmakuManager {
    fn default() -> Self {
        Self::new()
    }
}

impl LiveDanmakuManager {
    pub fn new() -> Self {
        Self {
            sessions: Mutex::new(HashMap::new()),
            gen_seq: AtomicU64::new(1),
        }
    }

    pub async fn start(
        self: &Arc<Self>,
        app: AppHandle,
        client: BiliClient,
        room_id: i64,
    ) -> Result<(), String> {
        if room_id <= 0 {
            return Err("无效的直播间房间号".to_string());
        }
        // 先停止旧连接
        self.stop(room_id).await;

        let generation = self.gen_seq.fetch_add(1, Ordering::Relaxed);
        let (cancel_tx, mut cancel_rx) = watch::channel(false);
        let manager = Arc::clone(self);

        let task = tokio::spawn(async move {
            emit_ws_status(&app, room_id, "connecting", "正在连接纯净弹幕通道...");
            let cookies = client.storage.get_cookies_map().await;
            let uid = cookies
                .get("DedeUserID")
                .and_then(|s| s.parse::<i64>().ok())
                .unwrap_or(0);
            let buvid = cookies.get("buvid3").map(String::as_str);

            let mut attempt = 0usize;
            loop {
                if *cancel_rx.borrow() {
                    break;
                }
                // 每次连接/重连都刷新 token 与节点列表，避免复用过期凭证
                let (token, hosts) = match fetch_danmu_info(&client, room_id).await {
                    Ok(pair) => pair,
                    Err(err) => {
                        attempt += 1;
                        if attempt > MAX_RECONNECT_ATTEMPTS {
                            emit_ws_status(
                                &app,
                                room_id,
                                "disconnected",
                                &format!("弹幕连接初始化失败，已降级历史轮询: {err}"),
                            );
                            break;
                        }
                        let backoff_secs = 2u64.pow((attempt as u32).min(3));
                        tokio::select! {
                            _ = cancel_rx.changed() => break,
                            _ = tokio::time::sleep(Duration::from_secs(backoff_secs)) => {}
                        }
                        continue;
                    }
                };
                if hosts.is_empty() {
                    break;
                }
                let entry = &hosts[attempt % hosts.len()];
                let ws_url = format!("wss://{}:{}/sub", entry.host, entry.wss_port);
                let mut req = match ws_url.into_client_request() {
                    Ok(r) => r,
                    Err(_) => break,
                };
                if let Ok(hv) = HeaderValue::from_str(DEFAULT_USER_AGENT) {
                    req.headers_mut().insert("User-Agent", hv);
                }
                if let Ok(hv) = HeaderValue::from_str(LIVE_ORIGIN) {
                    req.headers_mut().insert("Origin", hv);
                }

                let connect_res = tokio::time::timeout(
                    Duration::from_secs(10),
                    tokio_tungstenite::connect_async(req),
                )
                .await;

                match connect_res {
                    Ok(Ok((ws_stream, _))) => {
                        let (mut write, mut read) = ws_stream.split();
                        let auth_bytes = build_auth_packet(room_id, uid, &token, buvid);
                        if write.send(Message::Binary(auth_bytes)).await.is_ok() {
                            // 必须收到 OP_AUTH_REPLY 且 code == 0 才允许清零 attempt；同时监听 cancel_rx 支持切房秒退
                            let auth_ok = tokio::time::timeout(Duration::from_secs(10), async {
                                loop {
                                    tokio::select! {
                                        _ = cancel_rx.changed() => {
                                            if *cancel_rx.borrow() {
                                                let _ = write.send(Message::Close(None)).await;
                                                return false;
                                            }
                                        }
                                        msg_opt = read.next() => {
                                            let Some(msg) = msg_opt else {
                                                return false;
                                            };
                                            match msg {
                                                Ok(Message::Binary(data)) => {
                                                    if let Some(ok) = is_auth_reply_ok(&data) {
                                                        return ok;
                                                    }
                                                }
                                                Ok(Message::Ping(payload)) => {
                                                    let _ = write.send(Message::Pong(payload)).await;
                                                }
                                                Ok(Message::Close(_)) | Err(_) => return false,
                                                _ => {}
                                            }
                                        }
                                    }
                                }
                            })
                            .await
                            .unwrap_or(false);

                            if auth_ok {
                                emit_ws_status(&app, room_id, "connected", "实时弹幕已连接");
                                attempt = 0;
                                let mut heartbeat = tokio::time::interval(Duration::from_secs(30));
                                // 跳过立即触发的第一拍，避免刚认证完立刻发心跳
                                heartbeat.tick().await;
                                let idle_timeout = Duration::from_secs(75);
                                let mut last_inbound = tokio::time::Instant::now();

                                loop {
                                    tokio::select! {
                                        _ = cancel_rx.changed() => {
                                            let _ = write.send(Message::Close(None)).await;
                                            manager.cleanup_if_gen(room_id, generation).await;
                                            return;
                                        }
                                        _ = heartbeat.tick() => {
                                            if last_inbound.elapsed() > idle_timeout {
                                                // 半开 TCP 假死检测：主动断开触发重连
                                                break;
                                            }
                                            if write.send(Message::Binary(build_heartbeat_packet())).await.is_err() {
                                                break;
                                            }
                                        }
                                        msg = read.next() => {
                                            match msg {
                                                Some(Ok(Message::Binary(data))) => {
                                                    last_inbound = tokio::time::Instant::now();
                                                    let events = parse_pure_live_packet(room_id, &data);
                                                    for evt in events {
                                                        let _ = app.emit("live-danmaku", &evt);
                                                    }
                                                }
                                                Some(Ok(Message::Ping(payload))) => {
                                                    last_inbound = tokio::time::Instant::now();
                                                    let _ = write.send(Message::Pong(payload)).await;
                                                }
                                                Some(Ok(Message::Pong(_))) => {
                                                    last_inbound = tokio::time::Instant::now();
                                                }
                                                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => {
                                                    break;
                                                }
                                                _ => {}
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    _ => {
                        // 连接失败或超时进入退避重试
                    }
                }

                if *cancel_rx.borrow() {
                    break;
                }
                attempt += 1;
                if attempt > MAX_RECONNECT_ATTEMPTS {
                    emit_ws_status(
                        &app,
                        room_id,
                        "disconnected",
                        "弹幕连接已断开，已降级为历史弹幕轮询",
                    );
                    break;
                }
                let backoff_secs = 2u64.pow((attempt as u32).min(3));
                emit_ws_status(
                    &app,
                    room_id,
                    "reconnecting",
                    &format!("弹幕连接波动，{backoff_secs} 秒后第 {attempt} 次重连..."),
                );
                tokio::select! {
                    _ = cancel_rx.changed() => {
                        break;
                    }
                    _ = tokio::time::sleep(Duration::from_secs(backoff_secs)) => {}
                }
            }

            manager.cleanup_if_gen(room_id, generation).await;
        });

        let old_handle = {
            let mut guard = self.sessions.lock().await;
            guard.insert(
                room_id,
                LiveSessionHandle {
                    generation,
                    cancel_tx,
                    task,
                },
            )
        };
        if let Some(mut h) = old_handle {
            let _ = h.cancel_tx.send(true);
            if tokio::time::timeout(Duration::from_millis(200), &mut h.task)
                .await
                .is_err()
            {
                h.task.abort();
            }
        }
        Ok(())
    }

    async fn cleanup_if_gen(&self, room_id: i64, generation: u64) {
        let mut guard = self.sessions.lock().await;
        if guard
            .get(&room_id)
            .is_some_and(|h| h.generation == generation)
        {
            guard.remove(&room_id);
        }
    }

    pub async fn stop(&self, room_id: i64) {
        let handle = {
            let mut guard = self.sessions.lock().await;
            guard.remove(&room_id)
        };
        if let Some(mut h) = handle {
            let _ = h.cancel_tx.send(true);
            // 允许 select! 分支先发出 Close 帧，超时再强制 abort
            if tokio::time::timeout(Duration::from_millis(300), &mut h.task)
                .await
                .is_err()
            {
                h.task.abort();
            }
        }
    }

    pub async fn stop_all(&self) {
        let handles: Vec<LiveSessionHandle> = {
            let mut guard = self.sessions.lock().await;
            guard.drain().map(|(_, h)| h).collect()
        };
        for h in handles {
            let _ = h.cancel_tx.send(true);
            h.task.abort();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::ZlibEncoder;
    use flate2::Compression;
    use std::io::Write;

    #[test]
    fn test_build_auth_packet_contains_uid_buvid_and_protover_2() {
        let pkt = build_auth_packet(123456, 98765, "tok-abc", Some("buvid-xyz"));
        assert!(pkt.len() > HEADER_LEN);
        let total_len = u32::from_be_bytes([pkt[0], pkt[1], pkt[2], pkt[3]]) as usize;
        assert_eq!(total_len, pkt.len());
        let header_len = u16::from_be_bytes([pkt[4], pkt[5]]) as usize;
        assert_eq!(header_len, HEADER_LEN);
        let op = u32::from_be_bytes([pkt[8], pkt[9], pkt[10], pkt[11]]);
        assert_eq!(op, OP_AUTH);
        let body: Value = serde_json::from_slice(&pkt[HEADER_LEN..]).unwrap();
        assert_eq!(body["uid"], 98765);
        assert_eq!(body["roomid"], 123456);
        assert_eq!(body["protover"], 2);
        assert_eq!(body["buvid"], "buvid-xyz");
        assert_eq!(body["platform"], "web");
        assert_eq!(body["type"], 2);
        assert_eq!(body["key"], "tok-abc");
    }

    #[test]
    fn test_parse_pure_live_packet_raw_and_zlib_filters_noise() {
        let dm_json = json!({
            "cmd": "DANMU_MSG",
            "info": [
                [0, 1, 25, 16744576, 1700000001000i64, 0, 0, ""],
                "主播声音好听！",
                [42, "测试观众", 0, 0, 0],
                [12, "纯洁粉"]
            ]
        });
        let gift_json = json!({
            "cmd": "SEND_GIFT",
            "data": { "giftName": "辣条", "uname": "土豪" }
        });
        let interact_json = json!({
            "cmd": "INTERACT_WORD",
            "data": { "uname": "路人甲" }
        });
        let sc_json = json!({
            "cmd": "SUPER_CHAT_MESSAGE",
            "data": { "message": "醒目留言" }
        });
        let pk_json = json!({
            "cmd": "PK_BATTLE_START",
            "data": {}
        });
        let online_json = json!({
            "cmd": "ONLINE_RANK_COUNT",
            "data": { "count": 5678 }
        });
        let preparing_json = json!({
            "cmd": "PREPARING"
        });

        // 1. protover = 0 原文单帧验证
        let raw_dm = build_live_packet(OP_COMMAND, 0, serde_json::to_vec(&dm_json).unwrap().as_slice());
        let events_raw = parse_pure_live_packet(999, &raw_dm);
        assert_eq!(events_raw.len(), 1);
        assert_eq!(events_raw[0].kind, "danmaku");
        assert_eq!(events_raw[0].content, "主播声音好听！");
        assert_eq!(events_raw[0].uname, "测试观众");
        assert_eq!(events_raw[0].uid, 42);
        assert_eq!(events_raw[0].medal_name.as_deref(), Some("纯洁粉"));
        assert_eq!(events_raw[0].medal_level, Some(12));
        assert_eq!(events_raw[0].timestamp, 1700000001);

        // 2. protover = 2 zlib 压缩多帧（混杂礼物/进场/SC/PK 噪音，必须全部剔除）
        let mut inner = Vec::new();
        for v in [
            &dm_json,
            &gift_json,
            &interact_json,
            &sc_json,
            &pk_json,
            &online_json,
            &preparing_json,
        ] {
            inner.extend_from_slice(&build_live_packet(
                OP_COMMAND,
                0,
                serde_json::to_vec(v).unwrap().as_slice(),
            ));
        }
        let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(&inner).unwrap();
        let compressed = encoder.finish().unwrap();
        let zlib_pkt = build_live_packet(OP_COMMAND, 2, &compressed);

        let events = parse_pure_live_packet(999, &zlib_pkt);
        assert_eq!(events.len(), 3);
        assert_eq!(events[0].kind, "danmaku");
        assert_eq!(events[0].content, "主播声音好听！");
        assert_eq!(events[1].kind, "online");
        assert_eq!(events[1].online, Some(5678));
        assert_eq!(events[2].kind, "status");
        assert_eq!(events[2].live_status, Some(0));
    }

    #[test]
    fn test_decode_live_frames_rejects_zlib_bomb_and_validates_auth_reply() {
        let mut encoder = ZlibEncoder::new(Vec::new(), Compression::fast());
        encoder.write_all(&vec![0u8; 6 * 1024 * 1024]).unwrap();
        let compressed = encoder.finish().unwrap();
        let bomb_pkt = build_live_packet(OP_COMMAND, 2, &compressed);
        assert!(parse_pure_live_packet(10001, &bomb_pkt).is_empty());

        // 截断包不 panic
        assert!(parse_pure_live_packet(10001, &bomb_pkt[..12]).is_empty());

        // protover=3 (brotli 未启用) 安全跳过
        let br_pkt = build_live_packet(OP_COMMAND, 3, b"not-json-compressed");
        assert!(parse_pure_live_packet(10001, &br_pkt).is_empty());

        // OP_AUTH_REPLY 校验
        let auth_ok = build_live_packet(OP_AUTH_REPLY, 1, br#"{"code":0}"#);
        let auth_fail = build_live_packet(OP_AUTH_REPLY, 1, br#"{"code":-101}"#);
        assert_eq!(is_auth_reply_ok(&auth_ok), Some(true));
        assert_eq!(is_auth_reply_ok(&auth_fail), Some(false));
        assert_eq!(is_auth_reply_ok(&br_pkt), None);
    }
}
