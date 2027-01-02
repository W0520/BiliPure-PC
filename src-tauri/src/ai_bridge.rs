use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleCueDto {
    pub from: f64,
    pub to: f64,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiFeedPageInfo {
    pub page: i32,
    pub part: String,
    pub duration: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiFeedCommentDto {
    pub uname: String,
    pub like: i64,
    pub location: Option<String>,
    pub message: String,
    pub is_up_top: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiFeedDanmakuDto {
    pub time: f64,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiFeedExportRequest {
    pub mode: String,          // "summary" | "meme" | "segment"
    pub target_client: String, // "local" | "codex" | "claude-code" | "gemini-cli" | "antigravity" | "dsh" | "cursor" | "windsurf" | "cline" | "custom"
    #[serde(default)]
    pub custom_client_name: Option<String>,
    pub inbox_dir: String,
    pub bvid: String,
    pub aid: i64,
    pub cid: i64,
    pub current_page: i32,
    pub current_time: f64,
    pub title: String,
    pub up_name: String,
    pub up_mid: i64,
    pub desc: String,
    pub pages: Vec<AiFeedPageInfo>,
    pub subtitle_lang_label: Option<String>,
    pub subtitles: Vec<SubtitleCueDto>,
    pub comments: Vec<AiFeedCommentDto>,
    pub danmakus: Vec<AiFeedDanmakuDto>,
    pub frame_png_bytes: Option<Vec<u8>>,
    pub timestamp_slug: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiFeedExportResult {
    pub folder_path: String,
    pub context_md_path: String,
    pub frame_png_path: Option<String>,
    pub clipboard_prompt: String,
}

/// 构造 B 站官方 AI 摘要接口 `/x/web-interface/view/conclusion/get` 所需 WBI 参数
pub fn build_ai_conclusion_params(bvid: &str, cid: i64, up_mid: i64) -> Vec<(String, String)> {
    vec![
        ("bvid".to_string(), bvid.to_string()),
        ("cid".to_string(), cid.to_string()),
        ("up_mid".to_string(), up_mid.to_string()),
    ]
}

fn format_mmss(secs: f64) -> String {
    let total = secs.max(0.0).floor() as u64;
    let h = total / 3600;
    let m = (total % 3600) / 60;
    let s = total % 60;
    if h > 0 {
        format!("{h:02}:{m:02}:{s:02}")
    } else {
        format!("{m:02}:{s:02}")
    }
}

fn sanitize_slug(raw: &str) -> String {
    let out: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if out.is_empty() {
        "video".to_string()
    } else {
        out
    }
}

/// 生成供本地 AI 助手消费的结构化 Markdown 上下文
pub fn build_ai_feed_markdown(req: &AiFeedExportRequest, has_frame: bool) -> String {
    let mode_label = match req.mode.as_str() {
        "meme" => "模式 B：快乐玩梗 / 互动吐槽",
        "segment" => "模式 C：精读当前片段",
        _ => "模式 A：硬核总结",
    };

    let mut md = String::with_capacity(4096);
    md.push_str(&format!("# BiliPure AI 投喂数据包 — {}\n\n", req.title));
    md.push_str(&format!("- **分析模式**: {mode_label}\n"));
    md.push_str(&format!(
        "- **视频标识**: `{}` (av{}, cid={})\n",
        req.bvid, req.aid, req.cid
    ));
    md.push_str(&format!(
        "- **UP 主**: {} (UID: {})\n",
        req.up_name, req.up_mid
    ));
    md.push_str(&format!(
        "- **当前定位**: P{} · {}\n",
        req.current_page,
        format_mmss(req.current_time)
    ));
    md.push_str(&format!(
        "- **原视频链接**: https://www.bilibili.com/video/{}\n\n",
        req.bvid
    ));

    if !req.desc.trim().is_empty() {
        md.push_str("## 视频简介\n\n");
        md.push_str(req.desc.trim());
        md.push_str("\n\n");
    }

    if req.pages.len() > 1 {
        md.push_str("## 分P列表\n\n");
        for p in &req.pages {
            let mark = if p.page == req.current_page {
                " [当前]"
            } else {
                ""
            };
            md.push_str(&format!(
                "- P{}{} {} ({})\n",
                p.page,
                mark,
                p.part,
                format_mmss(p.duration as f64)
            ));
        }
        md.push('\n');
    }

    if has_frame {
        md.push_str("## 当前画面帧截图\n\n");
        md.push_str(&format!(
            "已随包导出视频当前时间点 `{}` 的真实画面截图：`frame.png`（与本文件位于同一目录，如支持视觉读取请结合画面内容分析）。\n\n",
            format_mmss(req.current_time)
        ));
    }

    if req.mode == "meme" {
        md.push_str("## 高能弹幕切片\n\n");
        if req.danmakus.is_empty() {
            md.push_str("（当前时间窗未检测到可用弹幕）\n\n");
        } else {
            for dm in req.danmakus.iter().take(60) {
                md.push_str(&format!("- [{}] {}\n", format_mmss(dm.time), dm.content.trim()));
            }
            md.push('\n');
        }
    }

    if req.mode == "summary" || req.mode == "segment" {
        let lang_note = req
            .subtitle_lang_label
            .as_deref()
            .unwrap_or("默认可用字幕");
        let heading = if req.mode == "segment" {
            format!(
                "## 局部字幕片段（{} ±120s，语言：{}）\n\n",
                format_mmss(req.current_time),
                lang_note
            )
        } else {
            format!("## 完整视频字幕（语言：{lang_note}）\n\n")
        };
        md.push_str(&heading);

        let filtered: Vec<&SubtitleCueDto> = if req.mode == "segment" {
            let lo = (req.current_time - 120.0).max(0.0);
            let hi = req.current_time + 120.0;
            req.subtitles
                .iter()
                .filter(|c| c.to >= lo && c.from <= hi)
                .collect()
        } else {
            req.subtitles.iter().collect()
        };

        if filtered.is_empty() {
            md.push_str("（当前视频或片段无可用 CC/AI 字幕，请结合标题、简介与高赞评论进行信息提取）\n\n");
        } else {
            for cue in filtered {
                md.push_str(&format!(
                    "- [{}] {}\n",
                    format_mmss(cue.from),
                    cue.content.replace('\n', " ")
                ));
            }
            md.push('\n');
        }
    }

    if req.mode != "segment" {
        md.push_str("## 高赞评论精选（已过滤商业广告）\n\n");
        if req.comments.is_empty() {
            md.push_str("（暂无高赞评论）\n\n");
        } else {
            for (idx, c) in req.comments.iter().take(20).enumerate() {
                let top_badge = if c.is_up_top.unwrap_or(false) {
                    " [UP主置顶]"
                } else {
                    ""
                };
                let loc = c
                    .location
                    .as_deref()
                    .filter(|s| !s.is_empty())
                    .map(|s| format!(" · {s}"))
                    .unwrap_or_default();
                md.push_str(&format!(
                    "{}. **{}** (👍 {}{}{}): {}\n",
                    idx + 1,
                    c.uname,
                    c.like,
                    loc,
                    top_badge,
                    c.message.replace('\n', " ")
                ));
            }
            md.push('\n');
        }
    }

    md.push_str("## 给 AI 助手的执行指令 (Prompt)\n\n");
    match req.mode.as_str() {
        "meme" => {
            md.push_str(
                "请化身熟悉 B 站社区文化、脑洞极强且幽默风趣的搭子：\n\
                1. 如果目录内附带 `frame.png`，请先观察截图中的名场面、表情包潜力或画面槽点；\n\
                2. 结合「高能弹幕切片」里的集体刷屏反应和「高赞评论」里的神吐槽，拆解观众到底在玩什么梗、名场面是怎么诞生的；\n\
                3. 给我 3～5 条可直接发到评论区或弹幕里的接茬吐槽/神回复（幽默但不低俗引战）。\n",
            );
        }
        "segment" => {
            md.push_str(&format!(
                "请重点精读我在时间点 `{}` 附近截取的局部片段（以及同目录下的 `frame.png` 截图，如有）：\n\
                1. 用直白的语言讲清楚 UP 主在这个时间窗里到底在解释什么概念或展示什么操作；\n\
                2. 如果字幕或画面里出现关键公式、术语、代码或步骤，请结构化列出来并指出容易踩坑的细节；\n\
                3. 给出 1～2 个延伸思考或实操验证问题。\n",
                format_mmss(req.current_time)
            ));
        }
        _ => {
            md.push_str(
                "请帮我做一份高密度的硬核总结与逻辑核查：\n\
                1. **核心结论**：用 3～5 句话提炼视频最核心观点与结论；\n\
                2. **结构化时间轴大纲**：结合字幕时间戳 `[mm:ss]` 梳理主要论点与实操步骤；\n\
                3. **逻辑与评论区核查**：对照高赞评论里的补充勘误或质疑，指出视频中哪些结论严谨可靠、哪些存在局限/争议或需要注意前提条件；\n\
                4. **干货清单**：提炼可直接复用的方法、数据或关键工具名。\n",
            );
        }
    }

    md
}

const MAX_CUSTOM_CLIENT_NAME_CHARS: usize = 32;

/// 规范化目标 AI 客户端预设；非法值安全回退为 `"local"`（向后兼容 `dsh` / `antigravity`）
pub fn normalize_target_client(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "local" => "local",
        "codex" => "codex",
        "claude-code" | "claude_code" | "claudecode" => "claude-code",
        "gemini-cli" | "gemini_cli" | "geminicli" => "gemini-cli",
        "antigravity" => "antigravity",
        "dsh" => "dsh",
        "cursor" => "cursor",
        "windsurf" => "windsurf",
        "cline" | "roo-code" | "roo" => "cline",
        "custom" => "custom",
        _ => "local",
    }
}

/// 净化自定义客户端名称：移除控制字符与路径分隔符/非法文件名字符，并限制长度
pub fn sanitize_custom_client_name(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .filter(|&c| {
            !c.is_control()
                && !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
        })
        .take(MAX_CUSTOM_CLIENT_NAME_CHARS)
        .collect();
    cleaned.trim().to_string()
}

pub fn target_client_display_name(client: &str, custom_name: Option<&str>) -> String {
    match normalize_target_client(client) {
        "codex" => "OpenAI Codex".to_string(),
        "claude-code" => "Claude Code".to_string(),
        "gemini-cli" => "Gemini CLI".to_string(),
        "antigravity" => "Antigravity（反重力）".to_string(),
        "dsh" => "DeepSeek Harness (dsh)".to_string(),
        "cursor" => "Cursor".to_string(),
        "windsurf" => "Windsurf".to_string(),
        "cline" => "Cline / Roo Code".to_string(),
        "custom" => {
            let clean = custom_name
                .map(sanitize_custom_client_name)
                .unwrap_or_default();
            if clean.is_empty() {
                "通用本地目录".to_string()
            } else {
                clean
            }
        }
        _ => "通用本地目录".to_string(),
    }
}

fn build_client_instruction_template(
    normalized_client: &str,
    display_name: &str,
    req: &AiFeedExportRequest,
    has_frame: bool,
) -> (&'static str, String) {
    let action = match req.mode.as_str() {
        "meme" => "结合画面截图、高能弹幕与高赞评论拆解梗点，并给出 3~5 条可直接发送的神回复",
        "segment" => "重点精读当前时间点附近的局部字幕与截图，拆解核心概念、步骤或易踩坑点",
        _ => "输出高密度硬核总结、结构化时间轴大纲，并对照评论区核查逻辑漏洞",
    };
    let frame_note = if has_frame {
        "- `frame.png`: 当前播放时间点的画面截图（如支持多模态视觉请优先结合查看）\n"
    } else {
        ""
    };

    match normalized_client {
        "codex" => (
            "AGENTS.md",
            format!(
                "# BiliPure Task Guide for OpenAI Codex\n\n\
                ## 目标任务\n请读取同目录的 `context.md` 与 `context.json`，{action}。\n\n\
                ## 目录文件\n\
                - `context.md`: 完整视频元数据、字幕/弹幕与高赞评论\n\
                - `context.json`: 机器可读结构化元信息\n\
                {frame_note}\n\
                ## 输出要求\n\
                1. 严格基于目录内真实内容分析，不编造字幕中未出现的事实；\n\
                2. 关键结论请附带 `[mm:ss]` 时间戳定位；\n\
                3. 全程使用简体中文输出。\n"
            ),
        ),
        "claude-code" => (
            "CLAUDE.md",
            format!(
                "# BiliPure Task Context for Claude Code\n\n\
                请优先阅读本目录下的 `context.md`（完整文本上下文）与 `context.json`（结构化元数据），完成以下任务：\n\
                - **任务目标**：{action}。\n\
                {frame_note}\n\
                ## 协作约束\n\
                - 结论与字幕/评论证据严格区分，不凭空补充未提及的数据；\n\
                - 输出结构清晰、重点前置，附带 `[mm:ss]` 时间锚点。\n"
            ),
        ),
        "gemini-cli" => (
            "GEMINI.md",
            format!(
                "# BiliPure Context Instructions for Gemini CLI\n\n\
                ## 任务说明\n读取当前目录中的 `context.md` 与 `context.json`，{action}。\n\n\
                ## 可用上下文文件\n\
                - `context.md`: 视频标题、简介、字幕/弹幕与高赞评论\n\
                - `context.json`: 结构化视频信息\n\
                {frame_note}\n\
                ## 回复规范\n\
                - 忠实于原始字幕与评论事实，标注时间点 `[mm:ss]`；\n\
                - 使用简洁、结构化的简体中文输出。\n"
            ),
        ),
        "cursor" => (
            ".cursor/rules/bilipure-task.mdc",
            format!(
                "---\ndescription: BiliPure PC 视频分析任务上下文规则\nalwaysApply: false\n---\n\n\
                # BiliPure 视频上下文分析（Cursor）\n\n\
                - 请读取同数据包目录的 `context.md` 与 `context.json`；\n\
                {frame_note}\
                - 任务目标：{action}；\n\
                - 请标注关键时间点 `[mm:ss]`，并严格区分视频原话与评论区补充观点。\n"
            ),
        ),
        _ => (
            "prompt.md",
            format!(
                "# 给 {display_name} 的任务提示词\n\n\
                请读取同目录下的 `context.md` 与 `context.json`，{action}。\n\n\
                ## 随包文件\n\
                - `context.md`: 视频标题、简介、字幕/弹幕、评论与详细提示词\n\
                - `context.json`: 结构化元数据（视频 ID、分P、时间点、目标预设）\n\
                {frame_note}"
            ),
        ),
    }
}

/// 生成写入剪贴板的极简即用指令
pub fn build_clipboard_prompt(
    target_client: &str,
    mode: &str,
    inbox_dir: &str,
    folder_name: &str,
    has_frame: bool,
) -> String {
    build_clipboard_prompt_with_custom(target_client, None, mode, inbox_dir, folder_name, has_frame)
}

pub fn build_clipboard_prompt_with_custom(
    target_client: &str,
    custom_client_name: Option<&str>,
    mode: &str,
    inbox_dir: &str,
    folder_name: &str,
    has_frame: bool,
) -> String {
    let normalized = normalize_target_client(target_client);
    let abs_folder = Path::new(inbox_dir).join(folder_name);
    let abs_md = abs_folder.join("context.md");
    let abs_frame = abs_folder.join("frame.png");
    let action = match mode {
        "meme" => "结合截图、弹幕和神评带我一起拆梗吐槽、写几条神回复",
        "segment" => "帮我精读当前截取的片段和截图，讲透关键细节",
        _ => "帮我做硬核总结、提取关键时间点并对照评论区核查逻辑漏洞",
    };

    let guide_file = match normalized {
        "codex" => Some("AGENTS.md"),
        "claude-code" => Some("CLAUDE.md"),
        "gemini-cli" => Some("GEMINI.md"),
        "cursor" => Some(".cursor/rules/bilipure-task.mdc"),
        _ => None,
    };

    if let Some(guide) = guide_file {
        let abs_guide = abs_folder.join(guide);
        if has_frame {
            return format!(
                "请遵循任务说明 {} 并读取 {} 与截图 {}，{action}。",
                abs_guide.display(),
                abs_md.display(),
                abs_frame.display()
            );
        }
        return format!(
            "请遵循任务说明 {} 并读取 {}，{action}。",
            abs_guide.display(),
            abs_md.display()
        );
    }

    if normalized == "dsh" {
        let normalized_inbox = inbox_dir.replace('\\', "/").trim_end_matches('/').to_string();
        if has_frame {
            return format!(
                "请读取本地视频上下文文件 {normalized_inbox}/{folder_name}/context.md 以及当前画面截图 {normalized_inbox}/{folder_name}/frame.png，{action}。"
            );
        }
        return format!(
            "请读取本地视频上下文文件 {normalized_inbox}/{folder_name}/context.md，{action}。"
        );
    }

    let display = target_client_display_name(normalized, custom_client_name);
    let prefix = if normalized == "custom" && display != "通用本地目录" {
        format!("[{display}] ")
    } else {
        String::new()
    };

    if has_frame {
        format!(
            "{prefix}请读取本地视频上下文文件 {} 以及当前画面截图 {}，{action}。",
            abs_md.display(),
            abs_frame.display()
        )
    } else {
        format!(
            "{prefix}请读取本地视频上下文文件 {}，{action}。",
            abs_md.display()
        )
    }
}

fn format_local_ts_slug() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    // 生成紧凑递增可读时间编码（UTC+8 近似日期时间，无需额外 chrono 依赖）
    let adj = secs + 8 * 3600;
    let days = adj / 86400;
    let rem = adj % 86400;
    let h = rem / 3600;
    let m = (rem % 3600) / 60;
    let s = rem % 60;

    // Howard Hinnant civil_from_days 算法计算公历年月日
    let z = days as i64 + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let mo = if mp < 10 { mp + 3 } else { mp - 9 };
    let yr = y + if mo <= 2 { 1 } else { 0 };
    format!("{yr:04}{mo:02}{d:02}_{h:02}{m:02}{s:02}")
}

const MAX_FRAME_PNG_BYTES: usize = 10 * 1024 * 1024;
const PNG_MAGIC: &[u8] = b"\x89PNG\r\n\x1a\n";

fn is_unc_path_str(raw: &str) -> bool {
    let trimmed = raw.trim();
    trimmed.starts_with(r"\\") || trimmed.starts_with("//")
}

fn is_sensitive_system_dir(path: &Path) -> bool {
    let norm = path
        .to_string_lossy()
        .replace('/', "\\")
        .to_ascii_lowercase();
    let stripped = norm.strip_prefix(r"\\?\").unwrap_or(&norm);
    // 禁止盘符根目录本身（如 c:\ / d:\）
    if stripped.len() <= 3 && stripped.ends_with('\\') {
        return true;
    }
    const BLOCKED_PREFIXES: &[&str] = &[
        r"c:\windows",
        r"c:\program files",
        r"c:\program files (x86)",
        r"c:\programdata",
        r"c:\system volume information",
    ];
    for prefix in BLOCKED_PREFIXES {
        if stripped == *prefix || stripped.starts_with(&format!(r"{prefix}\")) {
            return true;
        }
    }
    stripped.contains(r"\system32") || stripped.contains(r"\syswow64")
}

/// 校验 AI 投喂目录路径字符串（禁止空值、UNC 与系统敏感目录）
pub fn validate_safe_inbox_dir_str(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("AI 投喂目录不能为空，请先在设置页配置导出目录".to_string());
    }
    if is_unc_path_str(trimmed) {
        return Err("出于安全考虑，不支持使用 UNC 网络路径".to_string());
    }
    let path = PathBuf::from(trimmed);
    if is_sensitive_system_dir(&path) {
        return Err("不允许将系统敏感目录或盘符根目录设为导出目录".to_string());
    }
    Ok(path)
}

/// 导出 AI 投喂数据包到本地目录
pub fn export_ai_feed_pack(req: AiFeedExportRequest) -> Result<AiFeedExportResult, String> {
    let inbox_trimmed = req.inbox_dir.trim();
    let inbox_path = validate_safe_inbox_dir_str(inbox_trimmed)?;
    fs::create_dir_all(&inbox_path)
        .map_err(|e| format!("创建投喂根目录失败 ({}): {e}", inbox_path.display()))?;

    let canon_inbox = fs::canonicalize(&inbox_path)
        .map_err(|e| format!("规范化投喂目录失败: {e}"))?;
    if is_unc_path_str(&canon_inbox.to_string_lossy().replace(r"\\?\", ""))
        || canon_inbox.to_string_lossy().to_ascii_lowercase().starts_with(r"\\?\unc\")
        || is_sensitive_system_dir(&canon_inbox)
    {
        return Err("规范化后的导出目录不安全（禁止 UNC 或系统敏感目录）".to_string());
    }

    let ts = req
        .timestamp_slug
        .clone()
        .unwrap_or_else(format_local_ts_slug);
    let folder_name = format!(
        "{}_{}_{}",
        sanitize_slug(&req.bvid),
        sanitize_slug(&req.mode),
        sanitize_slug(&ts)
    );
    let folder_path = canon_inbox.join(&folder_name);
    fs::create_dir_all(&folder_path)
        .map_err(|e| format!("创建任务目录失败 ({}): {e}", folder_path.display()))?;

    let has_frame = req
        .frame_png_bytes
        .as_ref()
        .map(|b| !b.is_empty())
        .unwrap_or(false);

    if let Some(bytes) = req.frame_png_bytes.as_ref().filter(|b| !b.is_empty()) {
        if bytes.len() > MAX_FRAME_PNG_BYTES {
            return Err("截图文件超出 10MB 大小限制".to_string());
        }
        if bytes.len() < PNG_MAGIC.len() || !bytes.starts_with(PNG_MAGIC) {
            return Err("截图文件不是合法的 PNG 格式".to_string());
        }
    }

    let normalized_client = normalize_target_client(&req.target_client);
    let sanitized_custom = req
        .custom_client_name
        .as_deref()
        .map(sanitize_custom_client_name)
        .filter(|s| !s.is_empty());
    let effective_client = if normalized_client == "custom" && sanitized_custom.is_none() {
        "local"
    } else {
        normalized_client
    };
    let display_name = target_client_display_name(effective_client, sanitized_custom.as_deref());

    let md = build_ai_feed_markdown(&req, has_frame);
    let context_md_path = folder_path.join("context.md");
    fs::write(&context_md_path, md.as_bytes())
        .map_err(|e| format!("写入 context.md 失败: {e}"))?;

    // 同步生成标准结构化 context.json 与对应客户端的任务指令模板
    let context_json = serde_json::json!({
        "schemaVersion": 2,
        "targetClient": effective_client,
        "targetClientName": display_name,
        "mode": req.mode,
        "bvid": req.bvid,
        "aid": req.aid,
        "cid": req.cid,
        "currentPage": req.current_page,
        "currentTime": req.current_time,
        "title": req.title,
        "upName": req.up_name,
        "upMid": req.up_mid,
        "hasFrame": has_frame,
        "subtitleCount": req.subtitles.len(),
        "commentCount": req.comments.len(),
        "danmakuCount": req.danmakus.len(),
        "url": format!("https://www.bilibili.com/video/{}", req.bvid),
    });
    if let Ok(json_str) = serde_json::to_string_pretty(&context_json) {
        fs::write(folder_path.join("context.json"), json_str.as_bytes())
            .map_err(|e| format!("写入 context.json 失败: {e}"))?;
    }

    let (template_rel_path, template_content) =
        build_client_instruction_template(effective_client, &display_name, &req, has_frame);
    let template_path = folder_path.join(template_rel_path);
    if let Some(parent) = template_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建模板目录失败: {e}"))?;
    }
    fs::write(&template_path, template_content.as_bytes())
        .map_err(|e| format!("写入客户端指令模板失败: {e}"))?;

    let frame_png_path = if has_frame {
        let p = folder_path.join("frame.png");
        if let Some(bytes) = &req.frame_png_bytes {
            fs::write(&p, bytes).map_err(|e| format!("写入 frame.png 失败: {e}"))?;
        }
        Some(p.to_string_lossy().to_string())
    } else {
        None
    };

    let clipboard_prompt = build_clipboard_prompt_with_custom(
        effective_client,
        sanitized_custom.as_deref(),
        &req.mode,
        inbox_trimmed,
        &folder_name,
        has_frame,
    );

    Ok(AiFeedExportResult {
        folder_path: folder_path.to_string_lossy().to_string(),
        context_md_path: context_md_path.to_string_lossy().to_string(),
        frame_png_path,
        clipboard_prompt,
    })
}

/// 打开已存在的本地目录（Windows 使用 explorer，严格校验目录与非 UNC）
pub fn open_local_directory(path: &str) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("目标目录路径不能为空".to_string());
    }
    if is_unc_path_str(trimmed) {
        return Err("出于安全考虑，不允许打开 UNC 网络路径".to_string());
    }
    let p = Path::new(trimmed);
    if !p.exists() {
        return Err("目标目录不存在".to_string());
    }
    if !p.is_dir() {
        return Err("目标路径不是目录".to_string());
    }
    let canon = fs::canonicalize(p).map_err(|e| format!("规范化目录失败: {e}"))?;
    if canon.to_string_lossy().to_ascii_lowercase().starts_with(r"\\?\unc\") {
        return Err("出于安全考虑，不允许打开 UNC 网络路径".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        let display_str = canon.to_string_lossy();
        let cleaned = display_str.strip_prefix(r"\\?\").unwrap_or(&display_str);
        Command::new("explorer")
            .arg(cleaned)
            .spawn()
            .map_err(|e| format!("打开目录失败: {e}"))?;
        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("仅支持在桌面端打开目录".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_request(mode: &str, has_subtitles: bool) -> AiFeedExportRequest {
        AiFeedExportRequest {
            mode: mode.to_string(),
            target_client: "local".to_string(),
            custom_client_name: None,
            inbox_dir: std::env::temp_dir()
                .join("bilipure_test_inbox")
                .to_string_lossy()
                .to_string(),
            bvid: "BV1Q5411W7Zk".to_string(),
            aid: 100001,
            cid: 200001,
            current_page: 1,
            current_time: 185.0,
            title: "Rust 与 Tauri 2 桌面架构实战".to_string(),
            up_name: "示例UP主".to_string(),
            up_mid: 8801,
            desc: "简介测试内容".to_string(),
            pages: vec![
                AiFeedPageInfo {
                    page: 1,
                    part: "架构篇".to_string(),
                    duration: 300,
                },
                AiFeedPageInfo {
                    page: 2,
                    part: "实战篇".to_string(),
                    duration: 420,
                },
            ],
            subtitle_lang_label: Some("中文 (AI)".to_string()),
            subtitles: if has_subtitles {
                vec![
                    SubtitleCueDto {
                        from: 10.0,
                        to: 14.0,
                        content: "片头引入".to_string(),
                    },
                    SubtitleCueDto {
                        from: 170.0,
                        to: 180.0,
                        content: "核心 Proxy Range 实现".to_string(),
                    },
                    SubtitleCueDto {
                        from: 450.0,
                        to: 460.0,
                        content: "很后面的结尾".to_string(),
                    },
                ]
            } else {
                vec![]
            },
            comments: vec![AiFeedCommentDto {
                uname: "评论员A".to_string(),
                like: 999,
                location: Some("IP属地：上海".to_string()),
                message: "讲得很透彻".to_string(),
                is_up_top: Some(true),
            }],
            danmakus: vec![
                AiFeedDanmakuDto {
                    time: 180.0,
                    content: "前方高能！".to_string(),
                },
                AiFeedDanmakuDto {
                    time: 182.0,
                    content: "太强了哈哈哈".to_string(),
                },
            ],
            frame_png_bytes: None,
            timestamp_slug: Some("20261206_230000".to_string()),
        }
    }

    #[test]
    fn test_build_ai_conclusion_params() {
        let params = build_ai_conclusion_params("BV1xx", 12345, 67890);
        assert_eq!(
            params,
            vec![
                ("bvid".to_string(), "BV1xx".to_string()),
                ("cid".to_string(), "12345".to_string()),
                ("up_mid".to_string(), "67890".to_string()),
            ]
        );
    }

    #[test]
    fn test_build_ai_feed_markdown_all_modes() {
        // 模式 A：无字幕友好降级
        let req_no_sub = sample_request("summary", false);
        let md_no_sub = build_ai_feed_markdown(&req_no_sub, false);
        assert!(md_no_sub.contains("模式 A：硬核总结"));
        assert!(md_no_sub.contains("无可用 CC/AI 字幕"));
        assert!(md_no_sub.contains("评论员A"));

        // 模式 B：玩梗 + 截图 + 弹幕
        let req_meme = sample_request("meme", true);
        let md_meme = build_ai_feed_markdown(&req_meme, true);
        assert!(md_meme.contains("模式 B：快乐玩梗"));
        assert!(md_meme.contains("frame.png"));
        assert!(md_meme.contains("前方高能"));

        // 模式 C：局部 ±120s 字幕过滤
        let req_seg = sample_request("segment", true);
        let md_seg = build_ai_feed_markdown(&req_seg, true);
        assert!(md_seg.contains("核心 Proxy Range 实现"));
        assert!(!md_seg.contains("片头引入"));
        assert!(!md_seg.contains("很后面的结尾"));
    }

    #[test]
    fn test_clipboard_prompt_and_export_disk() {
        let sample_dir = std::env::temp_dir()
            .join("bilipure_sample_inbox")
            .to_string_lossy()
            .to_string();
        let p_local = build_clipboard_prompt(
            "local",
            "meme",
            &sample_dir,
            "BV1Q5411W7Zk_meme_20261206_230000",
            true,
        );
        assert!(p_local.contains("context.md"));
        assert!(p_local.contains("frame.png"));

        let p_agy = build_clipboard_prompt(
            "antigravity",
            "summary",
            &sample_dir,
            "BV1Q5411W7Zk_summary_20261206_230000",
            false,
        );
        assert!(!p_agy.contains("@example-inbox"));
        assert!(p_agy.contains("context.md"));

        let tmp_dir = std::env::temp_dir().join("bilipure_ai_export_test");
        let _ = fs::remove_dir_all(&tmp_dir);
        let mut req = sample_request("meme", true);
        req.inbox_dir = tmp_dir.to_string_lossy().to_string();
        req.frame_png_bytes = Some(vec![0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n', 0, 0]);

        let res = export_ai_feed_pack(req).expect("export should succeed");
        assert!(Path::new(&res.context_md_path).exists());
        assert!(res
            .frame_png_path
            .as_ref()
            .map(|p| Path::new(p).exists())
            .unwrap_or(false));

        // 拦截非 PNG 文件头、UNC 与系统目录
        let mut bad_png = sample_request("meme", false);
        bad_png.inbox_dir = tmp_dir.to_string_lossy().to_string();
        bad_png.frame_png_bytes = Some(b"NOT_A_PNG_DATA".to_vec());
        assert!(export_ai_feed_pack(bad_png).is_err());

        let mut unc_req = sample_request("summary", false);
        unc_req.inbox_dir = r"\\server\share\inbox".to_string();
        assert!(export_ai_feed_pack(unc_req).is_err());

        let mut sys_req = sample_request("summary", false);
        sys_req.inbox_dir = r"C:\Windows\System32\test".to_string();
        assert!(export_ai_feed_pack(sys_req).is_err());

        assert!(open_local_directory(r"\\server\share").is_err());
        assert!(open_local_directory(&res.context_md_path).is_err());

        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn test_multi_ai_presets_templates_and_custom_sanitization() {
        assert_eq!(normalize_target_client("codex"), "codex");
        assert_eq!(normalize_target_client("claude-code"), "claude-code");
        assert_eq!(normalize_target_client("gemini-cli"), "gemini-cli");
        assert_eq!(normalize_target_client("dsh"), "dsh");
        assert_eq!(normalize_target_client("antigravity"), "antigravity");
        assert_eq!(normalize_target_client("cursor"), "cursor");
        assert_eq!(normalize_target_client("windsurf"), "windsurf");
        assert_eq!(normalize_target_client("cline"), "cline");
        assert_eq!(normalize_target_client("unknown-evil"), "local");

        assert_eq!(
            sanitize_custom_client_name("  My/Agent\\Name:*?\"<>|\n\t "),
            "MyAgentName"
        );
        assert_eq!(sanitize_custom_client_name(&"a".repeat(60)).chars().count(), 32);

        let tmp_dir = std::env::temp_dir().join("bilipure_ai_presets_test");
        let _ = fs::remove_dir_all(&tmp_dir);

        // Codex -> AGENTS.md + context.json
        let mut codex_req = sample_request("summary", true);
        codex_req.inbox_dir = tmp_dir.to_string_lossy().to_string();
        codex_req.target_client = "codex".to_string();
        codex_req.timestamp_slug = Some("20261222_000001".to_string());
        let codex_res = export_ai_feed_pack(codex_req).expect("codex export");
        assert!(Path::new(&codex_res.folder_path).join("AGENTS.md").exists());
        assert!(Path::new(&codex_res.folder_path).join("context.json").exists());
        assert!(codex_res.clipboard_prompt.contains("AGENTS.md"));

        // Claude Code -> CLAUDE.md
        let mut claude_req = sample_request("summary", true);
        claude_req.inbox_dir = tmp_dir.to_string_lossy().to_string();
        claude_req.target_client = "claude-code".to_string();
        claude_req.timestamp_slug = Some("20261222_000002".to_string());
        let claude_res = export_ai_feed_pack(claude_req).expect("claude export");
        assert!(Path::new(&claude_res.folder_path).join("CLAUDE.md").exists());

        // Gemini CLI -> GEMINI.md
        let mut gemini_req = sample_request("summary", true);
        gemini_req.inbox_dir = tmp_dir.to_string_lossy().to_string();
        gemini_req.target_client = "gemini-cli".to_string();
        gemini_req.timestamp_slug = Some("20261222_000003".to_string());
        let gemini_res = export_ai_feed_pack(gemini_req).expect("gemini export");
        assert!(Path::new(&gemini_res.folder_path).join("GEMINI.md").exists());

        // Cursor -> .cursor/rules/bilipure-task.mdc
        let mut cursor_req = sample_request("summary", true);
        cursor_req.inbox_dir = tmp_dir.to_string_lossy().to_string();
        cursor_req.target_client = "cursor".to_string();
        cursor_req.timestamp_slug = Some("20261222_000004".to_string());
        let cursor_res = export_ai_feed_pack(cursor_req).expect("cursor export");
        assert!(Path::new(&cursor_res.folder_path)
            .join(".cursor")
            .join("rules")
            .join("bilipure-task.mdc")
            .exists());

        // Custom 非法名称回退为 local
        let mut bad_custom = sample_request("summary", false);
        bad_custom.inbox_dir = tmp_dir.to_string_lossy().to_string();
        bad_custom.target_client = "custom".to_string();
        bad_custom.custom_client_name = Some("///\\:*?".to_string());
        bad_custom.timestamp_slug = Some("20261222_000005".to_string());
        let bad_res = export_ai_feed_pack(bad_custom).expect("fallback custom export");
        let meta: serde_json::Value = serde_json::from_str(
            &fs::read_to_string(Path::new(&bad_res.folder_path).join("context.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(meta["targetClient"], "local");

        let _ = fs::remove_dir_all(&tmp_dir);
    }
}
