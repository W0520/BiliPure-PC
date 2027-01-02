use md5::{Digest, Md5};
use percent_encoding::{AsciiSet, CONTROLS, utf8_percent_encode};
use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::RwLock;

/// B 站 WBI 签名固定重排映射表（64 位）
pub const MIXIN_KEY_ENC_TAB: [usize; 64] = [
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
    27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
    37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
    22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];

/// 严格 RFC 3986 非保留字符集之外全部百分号编码（空格编码为 %20）
const WBI_ENCODE_SET: &AsciiSet = &CONTROLS
    .add(b' ')
    .add(b'!')
    .add(b'"')
    .add(b'#')
    .add(b'$')
    .add(b'%')
    .add(b'&')
    .add(b'\'')
    .add(b'(')
    .add(b')')
    .add(b'*')
    .add(b'+')
    .add(b',')
    .add(b'/')
    .add(b':')
    .add(b';')
    .add(b'<')
    .add(b'=')
    .add(b'>')
    .add(b'?')
    .add(b'@')
    .add(b'[')
    .add(b'\\')
    .add(b']')
    .add(b'^')
    .add(b'`')
    .add(b'{')
    .add(b'|')
    .add(b'}');

#[derive(Debug, Clone, Default)]
pub struct WbiKeys {
    pub img_key: String,
    pub sub_key: String,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Default)]
pub struct WbiCache {
    inner: Arc<RwLock<Option<(u64, WbiKeys)>>>,
    version_seq: Arc<std::sync::atomic::AtomicU64>,
}

impl WbiCache {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn get_valid(&self) -> Option<WbiKeys> {
        let guard = self.inner.read().await;
        if let Some((_, keys)) = guard.as_ref() {
            let now = current_unix_secs();
            // 缓存 6 小时有效
            if now.saturating_sub(keys.updated_at) < 6 * 3600
                && !keys.img_key.is_empty()
                && !keys.sub_key.is_empty()
            {
                return Some(keys.clone());
            }
        }
        None
    }

    pub async fn get_valid_with_version(&self) -> Option<(u64, WbiKeys)> {
        let guard = self.inner.read().await;
        if let Some((ver, keys)) = guard.as_ref() {
            let now = current_unix_secs();
            if now.saturating_sub(keys.updated_at) < 6 * 3600
                && !keys.img_key.is_empty()
                && !keys.sub_key.is_empty()
            {
                return Some((*ver, keys.clone()));
            }
        }
        None
    }

    pub async fn set(&self, img_key: String, sub_key: String) {
        let ver = self
            .version_seq
            .fetch_add(1, std::sync::atomic::Ordering::SeqCst)
            + 1;
        let mut guard = self.inner.write().await;
        *guard = Some((
            ver,
            WbiKeys {
                img_key,
                sub_key,
                updated_at: current_unix_secs(),
            },
        ));
    }

    pub async fn invalidate(&self) {
        let mut guard = self.inner.write().await;
        *guard = None;
    }

    /// 仅当当前缓存版本号仍等于调用方持有的版本时才失效，防止并发请求踩踏刚刷新的 WBI Key
    pub async fn invalidate_if_version(&self, expected_ver: u64) {
        let mut guard = self.inner.write().await;
        if guard.as_ref().is_some_and(|(ver, _)| *ver == expected_ver) {
            *guard = None;
        }
    }
}

pub fn current_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// 从 wbi_img URL 中提取不带扩展名的密钥文件名
pub fn extract_key_from_url(url: &str) -> Option<String> {
    let without_query = url.split('?').next().unwrap_or(url);
    let last_seg = without_query.rsplit('/').next()?;
    let stem = last_seg.split('.').next().unwrap_or(last_seg);
    if stem.is_empty() {
        None
    } else {
        Some(stem.to_string())
    }
}

/// 根据 img_key 与 sub_key 经 MIXIN_KEY_ENC_TAB 重排并截取前 32 位生成 mixin_key
pub fn get_mixin_key(img_key: &str, sub_key: &str) -> String {
    let orig: Vec<char> = format!("{img_key}{sub_key}").chars().collect();
    let mut mixed = String::with_capacity(32);
    for &idx in MIXIN_KEY_ENC_TAB.iter() {
        if let Some(&ch) = orig.get(idx) {
            mixed.push(ch);
            if mixed.len() == 32 {
                break;
            }
        }
    }
    mixed
}

/// WBI 专用 URL 编码：空格转为 %20，保留 RFC3986 非保留字符
pub fn encode_wbi_component(input: &str) -> String {
    utf8_percent_encode(input, WBI_ENCODE_SET).to_string()
}

/// 过滤参数值中 B 站 WBI 规定剔除的特殊字符 `!'()*`
pub fn sanitize_wbi_value(val: &str) -> String {
    val.chars()
        .filter(|c| !matches!(c, '!' | '\'' | '(' | ')' | '*'))
        .collect()
}

/// 使用指定时间戳签名参数，返回完整 query string（包含 `wts` 与 `w_rid`）
pub fn sign_params_with_ts(
    params: &[(String, String)],
    img_key: &str,
    sub_key: &str,
    wts: u64,
) -> String {
    let mixin_key = get_mixin_key(img_key, sub_key);

    let mut sorted: BTreeMap<String, String> = BTreeMap::new();
    for (k, v) in params {
        sorted.insert(k.clone(), sanitize_wbi_value(v));
    }
    sorted.insert("wts".to_string(), wts.to_string());

    let query = sorted
        .iter()
        .map(|(k, v)| format!("{}={}", encode_wbi_component(k), encode_wbi_component(v)))
        .collect::<Vec<_>>()
        .join("&");

    let mut hasher = Md5::new();
    hasher.update(query.as_bytes());
    hasher.update(mixin_key.as_bytes());
    let w_rid = hex::encode(hasher.finalize());

    format!("{query}&w_rid={w_rid}")
}

/// 使用当前系统秒级时间戳对参数签名
pub fn sign_params(params: &[(String, String)], img_key: &str, sub_key: &str) -> String {
    sign_params_with_ts(params, img_key, sub_key, current_unix_secs())
}

/// 纯 Rust 标准 FIPS 180-4 SHA-256 哈希实现（零新增外部 crate 依赖）
pub fn sha256(data: &[u8]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];

    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut padded = Vec::with_capacity(data.len() + 72);
    padded.extend_from_slice(data);
    padded.push(0x80);
    while (padded.len() % 64) != 56 {
        padded.push(0);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    let mut w = [0u32; 64];
    for chunk in padded.chunks_exact(64) {
        for (i, word) in w[..16].iter_mut().enumerate() {
            let b = &chunk[i * 4..i * 4 + 4];
            *word = u32::from_be_bytes([b[0], b[1], b[2], b[3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = [0u8; 32];
    for (i, word) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

/// 纯 Rust 标准 RFC 2104 HMAC-SHA256，返回小写十六进制摘要（用于 B 站 GenWebTicket 签名）
pub fn hmac_sha256_hex(key: &[u8], msg: &[u8]) -> String {
    const BLOCK_SIZE: usize = 64;
    let mut key_block = [0u8; BLOCK_SIZE];
    if key.len() > BLOCK_SIZE {
        let hashed = sha256(key);
        key_block[..32].copy_from_slice(&hashed);
    } else {
        key_block[..key.len()].copy_from_slice(key);
    }

    let mut inner_buf = Vec::with_capacity(BLOCK_SIZE + msg.len());
    let mut outer_buf = [0u8; BLOCK_SIZE + 32];
    for (i, &kb) in key_block.iter().enumerate() {
        inner_buf.push(kb ^ 0x36);
        outer_buf[i] = kb ^ 0x5c;
    }
    inner_buf.extend_from_slice(msg);
    let inner_hash = sha256(&inner_buf);
    outer_buf[BLOCK_SIZE..].copy_from_slice(&inner_hash);
    hex::encode(sha256(&outer_buf))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_extract_key_from_url() {
        assert_eq!(
            extract_key_from_url("https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png"),
            Some("7cd084941338484aae1ad9425b84077c".to_string())
        );
        assert_eq!(
            extract_key_from_url("https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png?x=1"),
            Some("4932caff0ff746eab6f01bf08b70ac45".to_string())
        );
    }

    #[test]
    fn test_standard_wbi_mixin_and_signature() {
        // B站公开文档标准测试向量
        let img_key = "7cd084941338484aae1ad9425b84077c";
        let sub_key = "4932caff0ff746eab6f01bf08b70ac45";
        let mixin_key = get_mixin_key(img_key, sub_key);
        assert_eq!(mixin_key, "ea1db124af3c7062474693fa704f4ff8");

        let params = vec![
            ("foo".to_string(), "114".to_string()),
            ("bar".to_string(), "514".to_string()),
            ("zab".to_string(), "1919810".to_string()),
        ];
        let signed = sign_params_with_ts(&params, img_key, sub_key, 1702204169);
        assert_eq!(
            signed,
            "bar=514&foo=114&wts=1702204169&zab=1919810&w_rid=8f6f2b5b3d485fe1886cec6a0be8c5d4"
        );
    }

    #[test]
    fn test_special_char_filtering_and_space_percent_encoding() {
        let img_key = "7cd084941338484aae1ad9425b84077c";
        let sub_key = "4932caff0ff746eab6f01bf08b70ac45";
        let params = vec![("keyword".to_string(), "Rust!'()* Tauri".to_string())];
        let signed = sign_params_with_ts(&params, img_key, sub_key, 1702204169);
        assert!(signed.starts_with("keyword=Rust%20Tauri&wts=1702204169&w_rid="));
        assert!(!signed.contains('+'));
        assert!(!signed.contains('!'));
        assert!(!signed.contains('*'));
    }

    #[test]
    fn test_sha256_and_hmac_sha256_rfc4231_vectors() {
        // FIPS 180-4 SHA-256("abc")
        assert_eq!(
            hex::encode(sha256(b"abc")),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        // RFC 4231 Test Case 2: key="Jefe", data="what do ya want for nothing?"
        assert_eq!(
            hmac_sha256_hex(b"Jefe", b"what do ya want for nothing?"),
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );
        // B 站 GenWebTicket 密钥签名长度与确定性校验
        let sig = hmac_sha256_hex(b"XgwSnGZ1p", b"ts1700000000");
        assert_eq!(sig.len(), 64);
        assert_eq!(sig, hmac_sha256_hex(b"XgwSnGZ1p", b"ts1700000000"));
        assert_ne!(sig, hmac_sha256_hex(b"XgwSnGZ1p", b"ts1700000001"));
    }
}
