use crate::bili_client::BiliClient;
use crate::live_danmaku::LiveDanmakuEvent;
use crate::wbi;
use serde::{Deserialize, Serialize};
use serde_json::Value;

const LIVE_REFERER: &str = "https://live.bilibili.com/";
const LIVE_ORIGIN: &str = "https://live.bilibili.com";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveFollowingItemDto {
    pub room_id: i64,
    pub uid: i64,
    pub uname: String,
    pub face: String,
    pub title: String,
    pub cover: String,
    pub area_name: String,
    pub live_status: i64,
    pub online: i64,
    pub live_time: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveFollowingResponse {
    pub need_login: bool,
    pub total: i64,
    pub live_count: i64,
    pub list: Vec<LiveFollowingItemDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveRoomInfoDto {
    pub input_room_id: i64,
    pub room_id: i64,
    pub short_id: i64,
    pub uid: i64,
    pub uname: String,
    pub face: String,
    pub title: String,
    pub cover: String,
    pub keyframe: String,
    pub area_name: String,
    pub parent_area_name: String,
    pub live_status: i64,
    pub online: i64,
    pub live_time: String,
    pub attention: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LiveQnDescDto {
    pub qn: i64,
    pub desc: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LiveStreamCandidateDto {
    pub url: String,
    pub protocol: String,
    pub format: String,
    pub codec: String,
    pub current_qn: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LivePlayUrlDto {
    pub room_id: i64,
    pub live_status: i64,
    pub current_qn: i64,
    pub accept_qn: Vec<i64>,
    pub qn_desc: Vec<LiveQnDescDto>,
    pub candidates: Vec<LiveStreamCandidateDto>,
}

fn normalize_https_str(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if trimmed.starts_with("//") {
        format!("https:{trimmed}")
    } else if let Some(rest) = trimmed.strip_prefix("http://") {
        format!("https://{rest}")
    } else {
        trimmed.to_string()
    }
}

fn format_color_hex(color: u32) -> String {
    format!("#{:06X}", color & 0x00FF_FFFF)
}

fn format_rank_priority(format_name: &str) -> u8 {
    match format_name {
        "fmp4" => 0,
        "ts" => 1,
        "flv" => 2,
        _ => 9,
    }
}

fn codec_rank_priority(codec_name: &str) -> u8 {
    match codec_name {
        "avc" => 0,
        "hevc" => 1,
        "av1" => 2,
        _ => 9,
    }
}

/// 纯函数：从 `getRoomPlayInfo` 的 `data` 节点提取候选流（优先 `http_hls`，`fmp4` > `ts`，`avc` > `hevc`）
pub fn extract_hls_candidates_from_play_info(room_id: i64, data: &Value) -> LivePlayUrlDto {
    let real_room_id = data
        .get("room_id")
        .and_then(|v| v.as_i64())
        .filter(|&id| id > 0)
        .unwrap_or(room_id);
    let live_status = data
        .get("live_status")
        .and_then(|v| v.as_i64())
        .unwrap_or(0);

    let mut qn_desc = Vec::new();
    if let Some(arr) = data
        .pointer("/playurl_info/playurl/g_qn_desc")
        .and_then(|v| v.as_array())
    {
        for item in arr {
            let qn = item.get("qn").and_then(|v| v.as_i64()).unwrap_or(0);
            let desc = item
                .get("desc")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            if qn > 0 && !desc.is_empty() {
                qn_desc.push(LiveQnDescDto { qn, desc });
            }
        }
    }

    let mut current_qn = 0i64;
    let mut accept_qn: Vec<i64> = Vec::new();
    let mut raw_candidates: Vec<(u8, u8, u8, LiveStreamCandidateDto)> = Vec::new();

    if let Some(streams) = data
        .pointer("/playurl_info/playurl/stream")
        .and_then(|v| v.as_array())
    {
        for stream in streams {
            let protocol_name = stream
                .get("protocol_name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            let proto_rank = match protocol_name.as_str() {
                "http_hls" => 0u8,
                "http_stream" => 1u8,
                _ => continue,
            };

            let Some(formats) = stream.get("format").and_then(|v| v.as_array()) else {
                continue;
            };
            for fmt in formats {
                let format_name = fmt
                    .get("format_name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                // 仅提取 http_hls 的 fmp4 / ts；其余格式不作为主播放候选
                if protocol_name == "http_hls" && format_name != "fmp4" && format_name != "ts" {
                    continue;
                }
                if protocol_name != "http_hls" {
                    continue;
                }
                let fmt_rank = format_rank_priority(&format_name);

                let Some(codecs) = fmt.get("codec").and_then(|v| v.as_array()) else {
                    continue;
                };
                for codec in codecs {
                    let codec_name = codec
                        .get("codec_name")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_ascii_lowercase();
                    let codec_rank = codec_rank_priority(&codec_name);

                    let c_qn = codec.get("current_qn").and_then(|v| v.as_i64()).unwrap_or(0);
                    if current_qn == 0 && c_qn > 0 {
                        current_qn = c_qn;
                    }
                    if accept_qn.is_empty() {
                        if let Some(aqn) = codec.get("accept_qn").and_then(|v| v.as_array()) {
                            for q in aqn {
                                if let Some(qv) = q.as_i64() {
                                    if qv > 0 && !accept_qn.contains(&qv) {
                                        accept_qn.push(qv);
                                    }
                                }
                            }
                        }
                    }

                    let base_url = codec
                        .get("base_url")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim();
                    if base_url.is_empty() {
                        continue;
                    }
                    let Some(url_infos) = codec.get("url_info").and_then(|v| v.as_array()) else {
                        continue;
                    };
                    for info in url_infos {
                        let host = info
                            .get("host")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .trim();
                        let extra = info
                            .get("extra")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .trim();
                        if host.is_empty() {
                            continue;
                        }
                        let full = format!("{host}{base_url}{extra}");
                        if !full.starts_with("http://") && !full.starts_with("https://") {
                            continue;
                        }
                        raw_candidates.push((
                            proto_rank,
                            fmt_rank,
                            codec_rank,
                            LiveStreamCandidateDto {
                                url: full,
                                protocol: protocol_name.clone(),
                                format: format_name.clone(),
                                codec: codec_name.clone(),
                                current_qn: c_qn,
                            },
                        ));
                    }
                }
            }
        }
    }

    raw_candidates.sort_by_key(|(p, f, c, _)| (*p, *f, *c));
    let mut seen_urls = std::collections::HashSet::new();
    let mut candidates = Vec::new();
    for (_, _, _, item) in raw_candidates {
        if seen_urls.insert(item.url.clone()) {
            candidates.push(item);
        }
    }

    LivePlayUrlDto {
        room_id: real_room_id,
        live_status,
        current_qn,
        accept_qn,
        qn_desc,
        candidates,
    }
}

pub async fn get_live_following(
    client: &BiliClient,
    page: i32,
    page_size: i32,
) -> Result<LiveFollowingResponse, String> {
    if !client.storage.is_logged_in().await {
        return Ok(LiveFollowingResponse {
            need_login: true,
            total: 0,
            live_count: 0,
            list: Vec::new(),
        });
    }

    let safe_page = page.max(1);
    let safe_size = page_size.clamp(1, 50);
    let url = format!(
        "https://api.live.bilibili.com/xlive/web-ucenter/user/following?page={safe_page}&page_size={safe_size}"
    );
    let body = client
        .get_json_with_headers(&url, LIVE_REFERER, LIVE_ORIGIN)
        .await?;
    let code = body.get("code").and_then(|v| v.as_i64()).unwrap_or(-1);
    if code == -101 {
        return Ok(LiveFollowingResponse {
            need_login: true,
            total: 0,
            live_count: 0,
            list: Vec::new(),
        });
    }
    if code != 0 {
        let msg = body
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("获取关注直播列表失败");
        return Err(format!("{msg} ({code})"));
    }

    let data = body.get("data").unwrap_or(&Value::Null);
    let total = data.get("totalPage").and_then(|v| v.as_i64()).unwrap_or(0);
    let live_count = data
        .get("count")
        .and_then(|v| v.as_i64())
        .or_else(|| data.get("live_count").and_then(|v| v.as_i64()))
        .unwrap_or(0);

    let mut list = Vec::new();
    let mut img_urls = Vec::new();
    if let Some(items) = data.get("list").and_then(|v| v.as_array()) {
        for item in items {
            let room_id = item
                .get("roomid")
                .or_else(|| item.get("room_id"))
                .and_then(|v| v.as_i64())
                .unwrap_or(0);
            if room_id <= 0 {
                continue;
            }
            let face = normalize_https_str(item.get("face").and_then(|v| v.as_str()).unwrap_or(""));
            let cover = normalize_https_str(
                item.get("room_cover")
                    .or_else(|| item.get("cover"))
                    .and_then(|v| v.as_str())
                    .unwrap_or(""),
            );
            if !face.is_empty() {
                img_urls.push(face.clone());
            }
            if !cover.is_empty() {
                img_urls.push(cover.clone());
            }
            list.push(LiveFollowingItemDto {
                room_id,
                uid: item.get("uid").and_then(|v| v.as_i64()).unwrap_or(0),
                uname: item
                    .get("uname")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                face,
                title: item
                    .get("title")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                cover,
                area_name: item
                    .get("area_name_v2")
                    .or_else(|| item.get("area_name"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                live_status: item
                    .get("live_status")
                    .and_then(|v| v.as_i64())
                    .unwrap_or(0),
                online: item
                    .get("text_small")
                    .and_then(|v| v.as_str())
                    .and_then(|s| s.parse::<i64>().ok())
                    .or_else(|| item.get("online").and_then(|v| v.as_i64()))
                    .unwrap_or(0),
                live_time: item
                    .get("live_time")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
            });
        }
    }

    if !img_urls.is_empty() {
        client
            .proxy
            .allow_urls(img_urls.iter().map(|s| s.as_str()))
            .await;
    }

    Ok(LiveFollowingResponse {
        need_login: false,
        total,
        live_count,
        list,
    })
}

pub async fn get_live_room_info(
    client: &BiliClient,
    room_id: i64,
) -> Result<LiveRoomInfoDto, String> {
    if room_id <= 0 {
        return Err("无效的直播间房间号".to_string());
    }
    let url = format!("https://api.live.bilibili.com/room/v1/Room/get_info?room_id={room_id}");
    let body = client
        .get_json_with_headers(&url, LIVE_REFERER, LIVE_ORIGIN)
        .await?;
    let code = body.get("code").and_then(|v| v.as_i64()).unwrap_or(-1);
    if code != 0 {
        let msg = body
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("未找到该直播间");
        return Err(format!("{msg} ({code})"));
    }

    let data = body.get("data").unwrap_or(&Value::Null);
    let real_room_id = data
        .get("room_id")
        .and_then(|v| v.as_i64())
        .filter(|&id| id > 0)
        .unwrap_or(room_id);
    let short_id = data.get("short_id").and_then(|v| v.as_i64()).unwrap_or(0);
    let uid = data.get("uid").and_then(|v| v.as_i64()).unwrap_or(0);
    let cover = normalize_https_str(
        data.get("user_cover")
            .or_else(|| data.get("cover"))
            .and_then(|v| v.as_str())
            .unwrap_or(""),
    );
    let keyframe = normalize_https_str(data.get("keyframe").and_then(|v| v.as_str()).unwrap_or(""));

    let mut uname = String::new();
    let mut face = String::new();
    if uid > 0 {
        let master_url = format!("https://api.live.bilibili.com/live_user/v1/Master/info?uid={uid}");
        if let Ok(m_body) = client
            .get_json_with_headers(&master_url, LIVE_REFERER, LIVE_ORIGIN)
            .await
        {
            if m_body.get("code").and_then(|v| v.as_i64()) == Some(0) {
                if let Some(info) = m_body.pointer("/data/info") {
                    uname = info
                        .get("uname")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    face = normalize_https_str(
                        info.get("face").and_then(|v| v.as_str()).unwrap_or(""),
                    );
                }
            }
        }
    }

    let mut img_urls = Vec::new();
    for u in [&cover, &keyframe, &face] {
        if !u.is_empty() {
            img_urls.push(u.as_str());
        }
    }
    if !img_urls.is_empty() {
        client.proxy.allow_urls(img_urls).await;
    }

    Ok(LiveRoomInfoDto {
        input_room_id: room_id,
        room_id: real_room_id,
        short_id,
        uid,
        uname,
        face,
        title: data
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        cover,
        keyframe,
        area_name: data
            .get("area_name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        parent_area_name: data
            .get("parent_area_name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        live_status: data
            .get("live_status")
            .and_then(|v| v.as_i64())
            .unwrap_or(0),
        online: data.get("online").and_then(|v| v.as_i64()).unwrap_or(0),
        live_time: data
            .get("live_time")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        attention: data.get("attention").and_then(|v| v.as_i64()).unwrap_or(0),
    })
}

pub async fn get_live_play_url(
    client: &BiliClient,
    room_id: i64,
    qn: i64,
) -> Result<LivePlayUrlDto, String> {
    if room_id <= 0 {
        return Err("无效的直播间房间号".to_string());
    }
    let safe_qn = if qn > 0 { qn } else { 10000 };
    let url = format!(
        "https://api.live.bilibili.com/xlive/web-room/v2/index/getRoomPlayInfo?room_id={room_id}&protocol=0,1&format=0,1,2&codec=0,1&qn={safe_qn}&ptype=8&platform=web"
    );
    let body = client
        .get_json_with_headers(&url, LIVE_REFERER, LIVE_ORIGIN)
        .await?;
    let code = body.get("code").and_then(|v| v.as_i64()).unwrap_or(-1);
    if code != 0 {
        let msg = body
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("获取直播流地址失败");
        return Err(format!("{msg} ({code})"));
    }

    let data = body.get("data").unwrap_or(&Value::Null);
    let dto = extract_hls_candidates_from_play_info(room_id, data);

    if dto.candidates.is_empty() {
        let has_flv = data
            .pointer("/playurl_info/playurl/stream")
            .and_then(|v| v.as_array())
            .is_some_and(|streams| {
                streams.iter().any(|s| {
                    s.get("protocol_name")
                        .and_then(|v| v.as_str())
                        .is_some_and(|p| p.eq_ignore_ascii_case("http_stream"))
                })
            });
        if has_flv {
            return Err("该直播间当前仅下发 FLV 流，暂不支持纯净 HLS 播放".to_string());
        }
    }

    // 显式将所有候选流的 host 登记到代理流媒体白名单
    if !dto.candidates.is_empty() {
        client
            .proxy
            .allow_stream_urls(dto.candidates.iter().map(|c| c.url.as_str()))
            .await;
    }

    Ok(dto)
}

pub async fn get_live_danmu_history(
    client: &BiliClient,
    room_id: i64,
) -> Result<Vec<LiveDanmakuEvent>, String> {
    if room_id <= 0 {
        return Ok(Vec::new());
    }
    let url = format!(
        "https://api.live.bilibili.com/xlive/web-room/v1/dM/gethistory?roomid={room_id}"
    );
    let body = client
        .get_json_with_headers(&url, LIVE_REFERER, LIVE_ORIGIN)
        .await?;
    if body.get("code").and_then(|v| v.as_i64()) != Some(0) {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    if let Some(arr) = body.pointer("/data/room").and_then(|v| v.as_array()) {
        for (idx, item) in arr.iter().enumerate() {
            let text = item
                .get("text")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if text.is_empty() {
                continue;
            }
            let uname = item
                .get("nickname")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let uid = item.get("uid").and_then(|v| v.as_i64()).unwrap_or(0);
            let ts = item
                .get("check_info")
                .and_then(|c| c.get("ts"))
                .and_then(|v| v.as_i64())
                .unwrap_or_else(|| wbi::current_unix_secs() as i64);
            let medal_name = item
                .get("medal")
                .and_then(|m| m.get(1))
                .and_then(|v| v.as_str())
                .map(str::to_string);
            let medal_level = item
                .get("medal")
                .and_then(|m| m.get(0))
                .and_then(|v| v.as_i64())
                .map(|v| v as i32);
            let id = format!("hist-{room_id}-{ts}-{uid}-{idx}");
            out.push(LiveDanmakuEvent {
                id,
                room_id,
                kind: "danmaku".to_string(),
                content: text.to_string(),
                uname,
                uid,
                color: 0xFFFFFF,
                color_hex: format_color_hex(0xFFFFFF),
                mode: 1,
                timestamp: ts,
                medal_name,
                medal_level,
                online: None,
                live_status: None,
                ws_status: None,
            });
        }
    }
    Ok(out)
}

pub async fn send_live_danmaku(
    client: &BiliClient,
    room_id: i64,
    msg: String,
) -> Result<Value, String> {
    if !client.storage.is_logged_in().await {
        return Err("请先扫码登录 B 站账号后再发送弹幕".to_string());
    }
    if room_id <= 0 {
        return Err("无效的直播间房间号".to_string());
    }
    let trimmed = msg.trim();
    if trimmed.is_empty() {
        return Err("弹幕内容不能为空".to_string());
    }
    if trimmed.chars().count() > 30 {
        return Err("直播弹幕长度不能超过 30 个字符".to_string());
    }
    let rnd = wbi::current_unix_secs().to_string();
    let referer = format!("https://live.bilibili.com/{room_id}");
    client
        .post_form_with_headers(
            "https://api.live.bilibili.com/msg/send",
            vec![
                ("bubble".to_string(), "0".to_string()),
                ("msg".to_string(), trimmed.to_string()),
                ("color".to_string(), "16777215".to_string()),
                ("mode".to_string(), "1".to_string()),
                ("fontsize".to_string(), "25".to_string()),
                ("rnd".to_string(), rnd),
                ("roomid".to_string(), room_id.to_string()),
            ],
            &referer,
            LIVE_ORIGIN,
        )
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn test_extract_hls_candidates_priority() {
        let payload = json!({
            "room_id": 223344,
            "live_status": 1,
            "playurl_info": {
                "playurl": {
                    "g_qn_desc": [
                        { "qn": 10000, "desc": "原画" },
                        { "qn": 150, "desc": "高清" }
                    ],
                    "stream": [
                        {
                            "protocol_name": "http_stream",
                            "format": [{
                                "format_name": "flv",
                                "codec": [{
                                    "codec_name": "avc",
                                    "current_qn": 10000,
                                    "accept_qn": [10000, 150],
                                    "base_url": "/live-bvc/test.flv",
                                    "url_info": [{ "host": "https://d1.bilivideo.com", "extra": "?a=1" }]
                                }]
                            }]
                        },
                        {
                            "protocol_name": "http_hls",
                            "format": [
                                {
                                    "format_name": "ts",
                                    "codec": [{
                                        "codec_name": "avc",
                                        "current_qn": 10000,
                                        "accept_qn": [10000, 150],
                                        "base_url": "/live-bvc/ts_avc.m3u8",
                                        "url_info": [{ "host": "https://ts.bilivideo.com", "extra": "?t=1" }]
                                    }]
                                },
                                {
                                    "format_name": "fmp4",
                                    "codec": [
                                        {
                                            "codec_name": "hevc",
                                            "current_qn": 10000,
                                            "accept_qn": [10000, 150],
                                            "base_url": "/live-bvc/fmp4_hevc.m3u8",
                                            "url_info": [{ "host": "https://hevc.bilivideo.com", "extra": "?h=1" }]
                                        },
                                        {
                                            "codec_name": "avc",
                                            "current_qn": 10000,
                                            "accept_qn": [10000, 150],
                                            "base_url": "/live-bvc/fmp4_avc.m3u8",
                                            "url_info": [{ "host": "https://avc.bilivideo.com", "extra": "?v=1" }]
                                        }
                                    ]
                                }
                            ]
                        }
                    ]
                }
            }
        });

        let dto = extract_hls_candidates_from_play_info(1, &payload);
        assert_eq!(dto.room_id, 223344);
        assert_eq!(dto.live_status, 1);
        assert_eq!(dto.current_qn, 10000);
        assert_eq!(dto.accept_qn, vec![10000, 150]);
        assert_eq!(dto.qn_desc.len(), 2);
        assert_eq!(dto.candidates.len(), 3);
        assert_eq!(dto.candidates[0].url, "https://avc.bilivideo.com/live-bvc/fmp4_avc.m3u8?v=1");
        assert_eq!(dto.candidates[1].url, "https://hevc.bilivideo.com/live-bvc/fmp4_hevc.m3u8?h=1");
        assert_eq!(dto.candidates[2].url, "https://ts.bilivideo.com/live-bvc/ts_avc.m3u8?t=1");
    }
}
