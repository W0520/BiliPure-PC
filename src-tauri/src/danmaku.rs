use flate2::read::DeflateDecoder;
use prost::Message;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::io::Read;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum DanmakuError {
    #[error("Protobuf 解码失败: {0}")]
    Protobuf(#[from] prost::DecodeError),
    #[error("XML 解压或解析失败: {0}")]
    Xml(String),
}

#[derive(Clone, PartialEq, Message)]
pub struct DmSegMobileReply {
    #[prost(message, repeated, tag = "1")]
    pub elems: Vec<DanmakuElem>,
}

#[derive(Clone, PartialEq, Message)]
pub struct DanmakuElem {
    #[prost(int64, tag = "1")]
    pub id: i64,
    #[prost(int32, tag = "2")]
    pub progress: i32, // 毫秒
    #[prost(int32, tag = "3")]
    pub mode: i32, // 1..3 滚动, 4 底部, 5 顶部, 6 逆向, 7 高级
    #[prost(int32, tag = "4")]
    pub fontsize: i32,
    #[prost(uint32, tag = "5")]
    pub color: u32,
    #[prost(string, tag = "6")]
    pub mid_hash: String,
    #[prost(string, tag = "7")]
    pub content: String,
    #[prost(int64, tag = "8")]
    pub ctime: i64,
    #[prost(int32, tag = "9")]
    pub weight: i32,
    #[prost(string, tag = "10")]
    pub action: String,
    #[prost(int32, tag = "11")]
    pub pool: i32,
    #[prost(string, tag = "12")]
    pub id_str: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DanmakuItem {
    pub id: String,
    pub time: f64,
    pub mode: i32,
    pub font_size: i32,
    pub color: u32,
    pub color_hex: String,
    pub content: String,
    pub ctime: i64,
    pub weight: i32,
}

/// 解码 B 站 Protobuf 分段弹幕二进制流 (`DmSegMobileReply`)
pub fn decode_dm_seg(bytes: &[u8]) -> Result<Vec<DanmakuItem>, DanmakuError> {
    let reply = DmSegMobileReply::decode(bytes)?;
    let mut items: Vec<DanmakuItem> = reply
        .elems
        .into_iter()
        .filter(|e| !e.content.trim().is_empty())
        .map(|e| {
            let id = if !e.id_str.is_empty() {
                e.id_str
            } else {
                e.id.to_string()
            };
            DanmakuItem {
                id,
                time: (e.progress.max(0) as f64) / 1000.0,
                mode: e.mode,
                font_size: if e.fontsize > 0 { e.fontsize } else { 25 },
                color: e.color,
                color_hex: format!("#{:06X}", e.color & 0x00FF_FFFF),
                content: e.content,
                ctime: e.ctime,
                weight: e.weight,
            }
        })
        .collect();

    items.sort_by(|a, b| a.time.total_cmp(&b.time));
    Ok(items)
}

fn unescape_xml_text(s: &str) -> String {
    let basic = s
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&#39;", "'")
        .replace("&#34;", "\"")
        .replace("&#10;", " ")
        .replace("&#13;", " ")
        .replace("&#x27;", "'")
        .replace("&#x22;", "\"")
        .replace("&amp;", "&");
    // 转换剩余十进制数字实体（如 &#65;）
    if !basic.contains("&#") {
        return basic;
    }
    let mut out = String::with_capacity(basic.len());
    let mut rest = basic.as_str();
    while let Some(pos) = rest.find("&#") {
        out.push_str(&rest[..pos]);
        let after = &rest[pos + 2..];
        if let Some(semi) = after.find(';').filter(|&i| i > 0 && i <= 8) {
            let code_str = &after[..semi];
            let parsed = if let Some(hex) = code_str.strip_prefix('x').or_else(|| code_str.strip_prefix('X')) {
                u32::from_str_radix(hex, 16).ok()
            } else {
                code_str.parse::<u32>().ok()
            };
            if let Some(ch) = parsed.and_then(char::from_u32) {
                out.push(ch);
                rest = &after[semi + 1..];
                continue;
            }
        }
        out.push_str("&#");
        rest = after;
    }
    out.push_str(rest);
    out
}

/// XML 弹幕回退解码（兼容 raw deflate 压缩流与纯文本 XML）
pub fn decode_dm_xml(raw_bytes: &[u8]) -> Result<Vec<DanmakuItem>, DanmakuError> {
    let xml_str = if raw_bytes.starts_with(b"<?xml") || raw_bytes.starts_with(b"<i") {
        String::from_utf8_lossy(raw_bytes).into_owned()
    } else {
        let mut decoder = DeflateDecoder::new(raw_bytes);
        let mut decoded = String::new();
        match decoder.read_to_string(&mut decoded) {
            Ok(_) => decoded,
            Err(_) => String::from_utf8_lossy(raw_bytes).into_owned(),
        }
    };

    if !xml_str.contains("<d ") {
        return if xml_str.contains("<i") {
            Ok(Vec::new())
        } else {
            Err(DanmakuError::Xml("未检测到有效的弹幕 XML 节点".to_string()))
        };
    }

    let mut items = Vec::new();
    let mut cursor = xml_str.as_str();
    let mut auto_id: usize = 0;

    while let Some(start) = cursor.find("<d ") {
        let after_tag = &cursor[start..];
        let Some(gt_pos) = after_tag.find('>') else {
            break;
        };
        let open_tag = &after_tag[..gt_pos];
        let body_start = &after_tag[gt_pos + 1..];
        let Some(end_tag_pos) = body_start.find("</d>") else {
            // 畸形未闭合节点：跳过当前 <d 起点继续扫描后续节点，避免整份 XML 被截断
            cursor = &after_tag[3..];
            continue;
        };
        cursor = &body_start[end_tag_pos + 4..];

        // 兼容 p="..." 与 p='...' 属性
        let p_attr = if let Some(p_start) = open_tag.find("p=\"") {
            let after_p = &open_tag[p_start + 3..];
            after_p.find('"').map(|e| &after_p[..e])
        } else if let Some(p_start) = open_tag.find("p='") {
            let after_p = &open_tag[p_start + 3..];
            after_p.find('\'').map(|e| &after_p[..e])
        } else {
            None
        };
        let Some(p_attr) = p_attr else {
            continue;
        };
        let content = unescape_xml_text(&body_start[..end_tag_pos]);

        let parts: Vec<&str> = p_attr.split(',').collect();
        if parts.len() < 4 || content.trim().is_empty() {
            continue;
        }
        let time = parts[0].parse::<f64>().unwrap_or(0.0);
        let mode = parts[1].parse::<i32>().unwrap_or(1);
        let font_size = parts[2].parse::<i32>().unwrap_or(25);
        let color = parts[3].parse::<u32>().unwrap_or(16777215);
        let ctime = parts.get(4).and_then(|s| s.parse::<i64>().ok()).unwrap_or(0);
        let id = parts
            .get(7)
            .map(|s| s.to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("xml-{auto_id}"));
        auto_id += 1;

        items.push(DanmakuItem {
            id,
            time,
            mode,
            font_size,
            color,
            color_hex: format!("#{:06X}", color & 0x00FF_FFFF),
            content,
            ctime,
            weight: 5,
        });
    }

    items.sort_by(|a, b| a.time.total_cmp(&b.time));
    Ok(items)
}

/// 合并多个 6 分钟分片弹幕，按 id 去重并严格按时间升序排列
pub fn merge_danmaku_segments(segments: Vec<Vec<DanmakuItem>>) -> Vec<DanmakuItem> {
    let mut seen_ids = HashSet::new();
    let mut merged = Vec::new();
    for seg in segments {
        for item in seg {
            if seen_ids.insert(item.id.clone()) {
                merged.push(item);
            }
        }
    }
    merged.sort_by(|a, b| {
        a.time
            .total_cmp(&b.time)
            .then_with(|| a.ctime.cmp(&b.ctime))
            .then_with(|| a.id.cmp(&b.id))
    });
    merged
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{Compression, write::DeflateEncoder};
    use std::io::Write;

    #[test]
    fn test_protobuf_danmaku_decode() {
        let reply = DmSegMobileReply {
            elems: vec![
                DanmakuElem {
                    id: 1002,
                    progress: 12500,
                    mode: 5,
                    fontsize: 25,
                    color: 0xFB7299,
                    mid_hash: "abc".to_string(),
                    content: "前方高能！".to_string(),
                    ctime: 1700000100,
                    weight: 9,
                    action: String::new(),
                    pool: 0,
                    id_str: "1002".to_string(),
                },
                DanmakuElem {
                    id: 1001,
                    progress: 2300,
                    mode: 1,
                    fontsize: 25,
                    color: 0xFFFFFF,
                    mid_hash: "def".to_string(),
                    content: "第一！".to_string(),
                    ctime: 1700000050,
                    weight: 6,
                    action: String::new(),
                    pool: 0,
                    id_str: String::new(),
                },
            ],
        };

        let bytes = reply.encode_to_vec();
        let decoded = decode_dm_seg(&bytes).expect("decode protobuf danmaku");
        assert_eq!(decoded.len(), 2);
        // 应按时间升序排序
        assert_eq!(decoded[0].id, "1001");
        assert!((decoded[0].time - 2.3).abs() < 1e-6);
        assert_eq!(decoded[0].color_hex, "#FFFFFF");
        assert_eq!(decoded[1].id, "1002");
        assert_eq!(decoded[1].mode, 5);
        assert_eq!(decoded[1].color_hex, "#FB7299");
        assert_eq!(decoded[1].content, "前方高能！");
    }

    #[test]
    fn test_xml_deflate_fallback_decode() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?><i><d p="15.5,1,25,16777215,1700000000,0,abc,888">AWSL &amp; 666</d></i>"#;
        let mut encoder = DeflateEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(xml.as_bytes()).unwrap();
        let compressed = encoder.finish().unwrap();

        let decoded = decode_dm_xml(&compressed).expect("decode deflated xml");
        assert_eq!(decoded.len(), 1);
        assert_eq!(decoded[0].id, "888");
        assert!((decoded[0].time - 15.5).abs() < 1e-6);
        assert_eq!(decoded[0].content, "AWSL & 666");
    }

    #[test]
    fn test_protobuf_progress_ms_to_sec_and_multi_segment_merge() {
        let seg1 = DmSegMobileReply {
            elems: vec![
                DanmakuElem {
                    id: 1,
                    progress: 500,
                    mode: 1,
                    fontsize: 25,
                    color: 0xFFFFFF,
                    mid_hash: "u1".to_string(),
                    content: "开播".to_string(),
                    ctime: 1700000001,
                    weight: 5,
                    action: String::new(),
                    pool: 0,
                    id_str: "dm-1".to_string(),
                },
                DanmakuElem {
                    id: 2,
                    progress: 359_900,
                    mode: 1,
                    fontsize: 25,
                    color: 0xFFFFFF,
                    mid_hash: "u2".to_string(),
                    content: "分片1末尾".to_string(),
                    ctime: 1700000002,
                    weight: 5,
                    action: String::new(),
                    pool: 0,
                    id_str: "dm-2".to_string(),
                },
            ],
        };
        let seg2 = DmSegMobileReply {
            elems: vec![
                DanmakuElem {
                    id: 2,
                    progress: 359_900,
                    mode: 1,
                    fontsize: 25,
                    color: 0xFFFFFF,
                    mid_hash: "u2".to_string(),
                    content: "分片1末尾".to_string(),
                    ctime: 1700000002,
                    weight: 5,
                    action: String::new(),
                    pool: 0,
                    id_str: "dm-2".to_string(),
                },
                DanmakuElem {
                    id: 3,
                    progress: 420_500,
                    mode: 5,
                    fontsize: 25,
                    color: 0xFB7299,
                    mid_hash: "u3".to_string(),
                    content: "07:00 弹幕".to_string(),
                    ctime: 1700000003,
                    weight: 8,
                    action: String::new(),
                    pool: 0,
                    id_str: "dm-3".to_string(),
                },
            ],
        };

        let d1 = decode_dm_seg(&seg1.encode_to_vec()).expect("decode seg1");
        let d2 = decode_dm_seg(&seg2.encode_to_vec()).expect("decode seg2");
        assert!((d1[0].time - 0.5).abs() < 1e-6);
        assert!((d2[1].time - 420.5).abs() < 1e-6);

        let merged = merge_danmaku_segments(vec![d2, d1]);
        assert_eq!(merged.len(), 3);
        assert_eq!(merged[0].id, "dm-1");
        assert_eq!(merged[1].id, "dm-2");
        assert_eq!(merged[2].id, "dm-3");
        assert!((merged[2].time - 420.5).abs() < 1e-6);
    }
}
