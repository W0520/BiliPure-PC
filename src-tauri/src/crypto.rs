//! 轻量零依赖敏感凭据保护模块（Windows DPAPI 当前用户级加密 + RFC 4648 Base64）

pub const DPAPI_PREFIX: &str = "dpapi:v1:";

/// RFC 4648 标准 Base64 编码
pub fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    let mut i = 0;
    while i < input.len() {
        let b0 = input[i] as u32;
        let b1 = if i + 1 < input.len() {
            input[i + 1] as u32
        } else {
            0
        };
        let b2 = if i + 2 < input.len() {
            input[i + 2] as u32
        } else {
            0
        };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        if i + 1 < input.len() {
            out.push(TABLE[((triple >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if i + 2 < input.len() {
            out.push(TABLE[(triple & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        i += 3;
    }
    out
}

fn decode_b64_char(b: u8) -> Option<u8> {
    match b {
        b'A'..=b'Z' => Some(b - b'A'),
        b'a'..=b'z' => Some(b - b'a' + 26),
        b'0'..=b'9' => Some(b - b'0' + 52),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    }
}

/// RFC 4648 标准 Base64 解码
pub fn base64_decode(input: &str) -> Result<Vec<u8>, String> {
    let bytes: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if bytes.is_empty() {
        return Ok(Vec::new());
    }
    if bytes.len() % 4 != 0 {
        return Err("Base64 长度不合法".to_string());
    }
    let mut out = Vec::with_capacity((bytes.len() / 4) * 3);
    for chunk in bytes.chunks_exact(4) {
        let c0 = decode_b64_char(chunk[0]).ok_or_else(|| "Base64 字符非法".to_string())? as u32;
        let c1 = decode_b64_char(chunk[1]).ok_or_else(|| "Base64 字符非法".to_string())? as u32;
        let pad2 = chunk[2] == b'=';
        let pad3 = chunk[3] == b'=';
        if pad2 && !pad3 {
            return Err("Base64 填充不合法".to_string());
        }
        let c2 = if pad2 {
            0
        } else {
            decode_b64_char(chunk[2]).ok_or_else(|| "Base64 字符非法".to_string())? as u32
        };
        let c3 = if pad3 {
            0
        } else {
            decode_b64_char(chunk[3]).ok_or_else(|| "Base64 字符非法".to_string())? as u32
        };
        let triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
        out.push(((triple >> 16) & 0xFF) as u8);
        if !pad2 {
            out.push(((triple >> 8) & 0xFF) as u8);
        }
        if !pad3 {
            out.push((triple & 0xFF) as u8);
        }
    }
    Ok(out)
}

pub fn is_protected(val: &str) -> bool {
    val.starts_with(DPAPI_PREFIX)
}

#[cfg(target_os = "windows")]
mod win_dpapi {
    use std::ffi::c_void;
    use std::ptr;

    #[repr(C)]
    struct DataBlob {
        cb_data: u32,
        pb_data: *mut u8,
    }

    const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;

    #[link(name = "crypt32")]
    extern "system" {
        fn CryptProtectData(
            p_data_in: *const DataBlob,
            sz_data_descr: *const u16,
            p_optional_entropy: *const DataBlob,
            pv_reserved: *mut c_void,
            p_prompt_struct: *mut c_void,
            dw_flags: u32,
            p_data_out: *mut DataBlob,
        ) -> i32;

        fn CryptUnprotectData(
            p_data_in: *const DataBlob,
            ppsz_data_descr: *mut *mut u16,
            p_optional_entropy: *const DataBlob,
            pv_reserved: *mut c_void,
            p_prompt_struct: *mut c_void,
            dw_flags: u32,
            p_data_out: *mut DataBlob,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(hmem: *mut c_void) -> *mut c_void;
        fn GetLastError() -> u32;
    }

    pub fn encrypt(plain: &[u8]) -> Result<Vec<u8>, String> {
        let len_u32 = u32::try_from(plain.len()).map_err(|_| "待加密数据过长".to_string())?;
        let in_blob = DataBlob {
            cb_data: len_u32,
            pb_data: if plain.is_empty() {
                ptr::null_mut()
            } else {
                plain.as_ptr() as *mut u8
            },
        };
        let mut out_blob = DataBlob {
            cb_data: 0,
            pb_data: ptr::null_mut(),
        };
        let ok = unsafe {
            CryptProtectData(
                &in_blob,
                ptr::null(),
                ptr::null(),
                ptr::null_mut(),
                ptr::null_mut(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_blob,
            )
        };
        if ok == 0 || out_blob.pb_data.is_null() {
            let code = unsafe { GetLastError() };
            return Err(format!("Windows DPAPI 加密失败 (code={code})"));
        }
        let slice = unsafe { std::slice::from_raw_parts(out_blob.pb_data, out_blob.cb_data as usize) };
        let result = slice.to_vec();
        unsafe {
            LocalFree(out_blob.pb_data as *mut c_void);
        }
        Ok(result)
    }

    pub fn decrypt(cipher: &[u8]) -> Result<Vec<u8>, String> {
        let len_u32 = u32::try_from(cipher.len()).map_err(|_| "密文数据过长".to_string())?;
        let in_blob = DataBlob {
            cb_data: len_u32,
            pb_data: if cipher.is_empty() {
                ptr::null_mut()
            } else {
                cipher.as_ptr() as *mut u8
            },
        };
        let mut out_blob = DataBlob {
            cb_data: 0,
            pb_data: ptr::null_mut(),
        };
        let ok = unsafe {
            CryptUnprotectData(
                &in_blob,
                ptr::null_mut(),
                ptr::null(),
                ptr::null_mut(),
                ptr::null_mut(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_blob,
            )
        };
        if ok == 0 || out_blob.pb_data.is_null() {
            let code = unsafe { GetLastError() };
            return Err(format!("Windows DPAPI 解密失败 (code={code})"));
        }
        let slice = unsafe { std::slice::from_raw_parts(out_blob.pb_data, out_blob.cb_data as usize) };
        let result = slice.to_vec();
        unsafe {
            LocalFree(out_blob.pb_data as *mut c_void);
        }
        Ok(result)
    }
}

/// 保护敏感字符串；空串保持为空，已带 `dpapi:v1:` 前缀则直接返回避免重复加密
pub fn protect_secret(plain: &str) -> Result<String, String> {
    if plain.is_empty() || is_protected(plain) {
        return Ok(plain.to_string());
    }
    #[cfg(target_os = "windows")]
    {
        let cipher = win_dpapi::encrypt(plain.as_bytes())?;
        Ok(format!("{DPAPI_PREFIX}{}", base64_encode(&cipher)))
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(plain.to_string())
    }
}

/// 解密存储的敏感字符串。
/// 返回 `(明文, needs_upgrade)`：若读取到未加密的旧版明文，则 `needs_upgrade = true` 供调用方无感升级落盘。
pub fn unprotect_secret(stored: &str) -> Result<(String, bool), String> {
    if stored.is_empty() {
        return Ok((String::new(), false));
    }
    if !is_protected(stored) {
        #[cfg(target_os = "windows")]
        {
            return Ok((stored.to_string(), true));
        }
        #[cfg(not(target_os = "windows"))]
        {
            return Ok((stored.to_string(), false));
        }
    }
    let b64 = &stored[DPAPI_PREFIX.len()..];
    #[cfg(target_os = "windows")]
    {
        let cipher = base64_decode(b64)?;
        if cipher.is_empty() {
            return Err("DPAPI 密文为空".to_string());
        }
        let mut plain_bytes = win_dpapi::decrypt(&cipher)?;
        let plain = String::from_utf8(plain_bytes.clone()).map_err(|_| {
            plain_bytes.fill(0);
            "DPAPI 解密结果非合法 UTF-8".to_string()
        })?;
        // 尽量清除临时缓冲中的明文凭据残影
        plain_bytes.fill(0);
        Ok((plain, false))
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = b64;
        Err("当前平台不支持解密 Windows DPAPI 密文".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_base64_roundtrip_boundaries() {
        for raw in ["", "a", "ab", "abc", "abcd", "BiliPure-PC 测试密文 🔐"] {
            let enc = base64_encode(raw.as_bytes());
            let dec = base64_decode(&enc).expect("decode ok");
            assert_eq!(dec, raw.as_bytes());
        }
        assert!(base64_decode("abc").is_err());
        assert!(base64_decode("a!!!").is_err());
        assert!(base64_decode("aa=a").is_err());
    }

    #[test]
    fn test_dpapi_protect_unprotect_and_compat() {
        assert_eq!(protect_secret("").unwrap(), "");
        assert_eq!(unprotect_secret("").unwrap(), (String::new(), false));

        let legacy = "legacy_plain_sessdata_12345";
        let (plain, needs_upgrade) = unprotect_secret(legacy).unwrap();
        assert_eq!(plain, legacy);
        #[cfg(target_os = "windows")]
        assert!(needs_upgrade);

        #[cfg(target_os = "windows")]
        {
            let secret = "sk-test-dpapi-中文秘密-987654";
            let protected = protect_secret(secret).expect("protect ok");
            assert!(is_protected(&protected));
            assert!(!protected.contains(secret));
            // 幂等保护
            assert_eq!(protect_secret(&protected).unwrap(), protected);

            let (recovered, upgraded) = unprotect_secret(&protected).expect("unprotect ok");
            assert_eq!(recovered, secret);
            assert!(!upgraded);

            // 损坏密文安全返回 Err
            assert!(unprotect_secret("dpapi:v1:!!!bad").is_err());
            assert!(unprotect_secret("dpapi:v1:AAAA").is_err());
        }
    }
}
