# BiliPure PC

**简体中文** | [English](./README_EN.md)

轻量、克制的 **Bilibili（哔哩哔哩）第三方 Windows 桌面客户端**，基于 **Tauri 2 (Rust) + React 18 + TypeScript + Vite + Tailwind CSS** 构建。

> **开源协议、免责与合规声明（使用前请阅读）**
> - **开源协议与维护说明**：本项目基于 **GNU General Public License v3.0 (`GPL-3.0-only`)** 协议开源（完整条款见 [LICENSE](./LICENSE)）。属于**个人业余兴趣项目**，不承诺响应速度、问题修复周期与长期维护。
> - **非官方第三方客户端**：BiliPure PC 与 **哔哩哔哩（Bilibili）及其关联公司没有任何官方关联、授权或合作关系**。
> - **严格遵守平台权限边界**：本客户端仅提供常规浏览与播放界面，**不破解、不绕过、不解锁任何大会员专享内容、付费课程、区域版权限制或商业 DRM 加密视频**；高画质与账号专属权益完全取决于用户自身账号在官方接口下的真实权限。
> - **无商业化 / 无打赏 / 无静默遥测**：软件完全免费、无内嵌广告、无任何打赏/赞赏入口、无强制登录墙；不进行后台静默遥测上报。

---

## 界面预览

> 以下截图均采集自纯离线 `?mock=1` 沙盒演示模式（1280×760），不含任何真实账号、Cookie、观看历史或第三方版权封面。

| 推荐首页（经典粉白浅色） | 播放页（官方暗夜深色 · 字幕文稿面板） |
| :---: | :---: |
| ![推荐首页（浅色 Mock 模式）](./docs/screenshots/home-light.png) | ![播放页字幕文稿（深色 Mock 模式）](./docs/screenshots/player-subtitles-dark.png) |

| 设置与净化中心（5 大分组 / 13 子菜单 · DPAPI 与脱敏诊断） |
| :---: |
| ![设置与净化中心（深色 Mock 模式）](./docs/screenshots/settings-dark.png) |

---

## 核心特性

1. **轻量 Tauri 2 桌面播放体验**
   - 无边框原生顶栏（54px）与 10 套强调色主题，保留浏览器式 **后退 / 前进 / 刷新** 路由历史栈、本地搜索历史与 **BV / AV / 链接直达播放页**。
   - **DASH/MPD + 60fps Canvas 弹幕**：本地 HTTP Range 206 流媒体代理透传音视频与画质切换，基于 `prost` 解码 Protobuf 分段弹幕并保留 XML 回退；支持 **自由拖拽应用内小窗**（位置持久化）与 **Windows SMTC 系统媒体控制**（`MediaSession`）。
   - **音频增强与播控工具**：提供最高 **300% 增益 / 单声道 / 均衡器预设** Web Audio 音频增强、睡眠定时器、逐帧步进（`,` / `.`）与音量静音持久化。
2. **交互式字幕文稿、Whisper 兼容语音转写与时间轴笔记**
   - 播放页右侧栏整合 **「字幕文稿」「AI 伴读」「笔记书签」**：支持字幕实时跟随高亮、关键词搜索、导出 `.srt`/`.txt`。
   - **Whisper 兼容语音转写（无软字幕视频专属）**：手动触发调用用户自配的 OpenAI Whisper 兼容服务或本机免 Key 回环服务（未配置时零出站、零下载）；自动通过本机 FFmpeg 压缩为 16kHz 单声道 32kbps MP3 并在超 23 MB 时分段拼接，结果本地缓存并接入 AI 伴读。
   - **时间轴书签 / 笔记**：按 `B` 或点击底栏快速打点，支持行内编辑、进度条菱形预览、按视频或全局导出 Markdown（适配 Obsidian / Notion / 思源笔记），并在个人中心汇总管理。
3. **纯净直播间与纯音频 M4A 离线缓存**
   - **纯净直播间**：支持直播大厅（关注开播列表、房间号直达）、HLS（`hls.js`）多清晰度播放与 WebSocket 二进制弹幕解码，界面仅保留常规观众弹幕、人气与开/下播状态，过滤礼物、SC 与商业横幅。
   - **离线缓存**：支持 DASH 音视频分离混流（需本机可选 FFmpeg）、单文件 MP4 回退以及 **纯音频 M4A 离线缓存**，并提供磁盘占用统计与安全清理。
4. **效率工具与克制的内容过滤**
   - **`Ctrl+K` 全局命令面板 & `?` 快捷键速查浮层**：模糊检索直达链接、页面、全部设置项、本地历史/收藏与笔记书签；支持 21 项播放器动作自定义按键及可选的 Windows 桌面全局热键开关。
   - **客观的内容过滤与片段跳过**：默认在网络出口拦截常见埋点域名并清洗接口中的广告/推广标记字段；片段跳过支持本地弹幕聚类与章节边界识别，以及用户自填的兼容 SponsorBlock 服务端与可选 AI 识广。
   - **隐私与诊断**：支持双源观看历史（播放进度云端同步默认关闭）、应用内脱敏诊断报告导出、主动点击跳转到 GitHub Issues 的预填反馈链接。

---

## 隐私与数据流透明说明

BiliPure PC 遵循本地优先与最小化出站原则：

1. **本地存储位置与 Windows DPAPI 系统级加密**：
   - 登录态 Cookie 认证凭据（`cookies.json` 中除设备标识 `buvid3`/`buvid4` 外全部键）与 AI 接口密钥（`local_data.json` 中的 `subtitleTranslateApiKey` 和 **`whisperApiKey`**）均使用 **Windows DPAPI（当前用户作用域，`CRYPTPROTECT_UI_FORBIDDEN`）** 加密后落盘（`dpapi:v1:<base64>`）。
   - 启动时兼容旧版明文文件并自动无感升级为密文；其他非敏感偏好以 JSON 保存在本机系统 `app_data_dir` 目录中。
   - 在「设置」页使用**导出配置备份**时，导出的 JSON 会**自动清空 `subtitleTranslateApiKey` 与 `whisperApiKey`**，避免密钥随备份文件泄露。
   - 在「设置」页「关于与排障」提供**一键导出/复制脱敏诊断报告**（自动剥离 Cookie、`SESSDATA`、API Key、代理 `?token=`、私有 `base_url` 域名、UID 及 Windows 路径用户名 `C:\Users\<REDACTED>\`）与用户主动触发的 GitHub Issues 反馈入口，零后台静默上报。
2. **AI 能力出站规则（字幕翻译 / AI 伴读 / AI 识广 / Whisper 语音转写）**：
   - **默认不出站**：未配置 API Key（且非本机无 Key 回环地址）时，AI 字幕翻译、**AI 伴读**、AI 识广与 **Whisper 语音转写** 均不会向任何外部 AI 接口发起网络请求（Whisper 在未配置时同时禁止音频下载）。
   - **手动触发与独立隔离**：**AI 伴读** 提供前后端双重开关管控（`aiCompanionEnabled`）；**Whisper 语音转写** **仅在用户手动点击触发**时执行，支持独立配置 Base URL 与 API Key（或指向本机无 Key 回环地址），当填有独立 `whisperBaseUrl` 但未填 `whisperApiKey` 时绝不串用主 AI Key。
   - **传输安全限制**：公网接口仅允许通过 **HTTPS** 协议通信；仅无 API Key 的本地回环地址（如 `http://127.0.0.1:...` / `http://localhost:...`）允许明文 HTTP 并自动绕过系统代理。
3. **SponsorBlock（空降助手）节点规则**：
   - 原社区默认服务端 `bsbsb.top` 已停服并本地短路，默认不会发起相关请求；仅当用户主动填写自定义兼容服务端地址时才会按需查询。
4. **播放进度云端上报默认关闭**：
   - `sync_cloud_history` 默认关闭，仅在本地记录续播时间点，不向 B 站发送播放进度心跳。

---

## 环境与运行前置条件

### 运行时前置条件（使用构建产物 / 便携版）
- **操作系统**：Windows 10 / Windows 11（64 位）
- **WebView 运行时（必需）**：**Microsoft Edge WebView2 Runtime**（Windows 11 通常内置；Windows 10 如缺失请从 Microsoft 官方安装 Evergreen Bootstrapper）。
- **便携版文件完整性（必需）**：目录内必须同时保留 `bilipure-pc.exe` 与 `WebView2Loader.dll`。
- **FFmpeg（可选）**：仅用于离线下载混流与 Whisper 语音转写前的音频压缩/分段，由用户自行安装至系统 `PATH`；未安装时不影响在线播放、弹幕与单文件 MP4 回退下载。
- **SmartScreen 提示**：未购买商业 EV 代码签名证书，首次运行便携版时可能触发提示，核对校验值后可选择「更多信息 → 仍要运行」。

### 从源码构建环境要求
- **Node.js**：`v18+` 与 `npm`
- **Rust**：`1.77+`（已验证 `x86_64-pc-windows-msvc` 与 `x86_64-pc-windows-gnu`）
- **Windows 编译工具链（二选一）**：
  - **Visual Studio 2022 Build Tools**（勾选 **使用 C++ 的桌面开发 / VCTools** 与 Windows 10/11 SDK）
  - **GNU 工具链**：`stable-x86_64-pc-windows-gnu` 配合 MinGW-w64（可使用根目录 `build-gnu.ps1`，通过 `$env:BILIPURE_GNU_BASE` 指定 `<GNU_TOOLCHAIN_DIR>`，默认回退为 `C:\dev\bilipure-gnu`）

> **中文 Windows 用户名路径提示**：若系统用户名包含非 ASCII 字符，建议将 `CARGO_TARGET_DIR` 显式指向纯 ASCII 路径（例如 `C:\dev\bilipure-target`）。

---

## 目录结构

```text
bilipure-pc/
├── .github/
│   ├── ISSUE_TEMPLATE/         # 双语 Issue 模板
│   └── workflows/
│       ├── ci.yml              # 前端检查与 Rust Windows 单测工作流
│       └── release.yml         # 自动构建 NSIS 安装包、5 文件便携包与 SHA256SUMS
├── CODE_SIGNING_POLICY.md      # 代码签名政策（SignPath 预备文档，当前未签名）
├── CONTRIBUTING.md             # 贡献规范与边界说明
├── LICENSE                     # GNU General Public License v3.0 (GPL-3.0-only)
├── README.md                   # 中文说明文档
├── README_EN.md                # 英文说明文档
├── THIRD_PARTY_NOTICES.md      # 全部前端与 Rust 第三方依赖声明
├── docs/
│   └── screenshots/            # 纯离线 ?mock=1 沙盒演示截图
├── packaging/
│   └── winget/                 # WinGet v1.10.0 清单模板与提交前置说明（未提 PR）
├── index.html
├── package.json
├── package-lock.json
├── postcss.config.js
├── tailwind.config.js
├── tsconfig.json
├── tsconfig.node.json
├── vite.config.ts
├── build-gnu.ps1               # Windows GNU 工具链构建脚本
├── run-bilipure.bat            # 本地编译产物启动脚本
├── scripts/                    # 回归测试与打包辅助脚本
│   ├── render-winget-manifest.ps1
│   ├── test_danmaku_airdrop.cjs
│   └── test_sponsor_skip.cjs
├── src/
│   ├── components/             # 顶栏、侧栏、播放器、Canvas 弹幕、字幕/AI/笔记面板、UI 组件
│   ├── core/                   # 播放器核心逻辑与前端单元测试 (__tests__)
│   ├── hooks/                  # 快捷键、MediaSession 等自定义 Hook
│   ├── services/               # 前后端 API 适配、广告过滤、MPD 生成与离线 Mock 沙盒
│   ├── store/                  # 路由历史栈、标签池、全局状态与本地持久化
│   ├── types/                  # TypeScript 类型定义
│   ├── utils/                  # 工具函数、错误处理、诊断脱敏、Whisper 与主题工具
│   └── views/                  # 推荐、热门、动态、我的、搜索、播放页、番剧页、直播间、设置页
└── src-tauri/
    ├── Cargo.toml
    ├── Cargo.lock
    ├── build.rs
    ├── tauri.conf.json
    ├── capabilities/           # Tauri v2 最小权限配置
    ├── icons/                  # 应用图标
    └── src/
        ├── ad_filter.rs        # 遥测域名拦截与推广字段清洗
        ├── ai_bridge.rs        # 本地 AI 投喂数据包导出
        ├── ai_companion.rs     # BYOK AI 伴读请求、缓存与本地回环免代理
        ├── ai_sponsor.rs       # 可选 AI 片段识别与缓存
        ├── app_error.rs        # 统一后端错误类型与限流退避
        ├── bili_client.rs      # B 站 API 封装、Cookie 池与风控指纹
        ├── cache.rs            # 响应与媒体元数据缓存
        ├── commands.rs         # Tauri IPC 命令暴露
        ├── crypto.rs           # RFC 4648 Base64 与 Windows DPAPI 加解密
        ├── danmaku.rs          # Protobuf 分段弹幕解码与 XML 回退
        ├── diagnostics.rs      # 诊断缓存与统一脱敏报告
        ├── downloader.rs       # 离线下载管理器（含纯音频 M4A）
        ├── global_hotkeys.rs   # Windows 全局热键（RegisterHotKey）
        ├── lib.rs              # Tauri 初始化、窗口管理与托盘
        ├── live.rs             # 直播大厅与播放地址解析
        ├── live_danmaku.rs     # 直播 WebSocket 弹幕解码与过滤
        ├── main.rs             # Windows 可执行入口
        ├── proxy.rs            # 本地 HTTP Range 206 / HLS / 图片代理
        ├── single_instance.rs  # Windows 单实例互斥锁与唤醒
        ├── sponsorblock.rs     # SponsorBlock 客户端（默认停服短路）
        ├── storage.rs          # Cookie 池与本地 JSON 原子持久化
        ├── subtitle_translator.rs # OpenAI 兼容字幕翻译与缓存
        ├── updater.rs          # GitHub Releases 版本检查与更新
        ├── wbi.rs              # WBI 签名算法
        └── whisper_asr.rs      # Whisper 兼容语音转写引擎与 FFmpeg 压缩分片
```

---

## 从源码构建与测试

### 1. 安装前端依赖
```powershell
npm ci
```

### 2. 开发环境（Tauri Dev / 浏览器 Mock 预览）
```powershell
# 启动桌面端开发环境
npm run tauri dev

# 或纯前端 Mock 沙盒（浏览器访问 http://localhost:5173/?mock=1）
npm run dev
```

### 3. 前端构建与全量检查
```powershell
# 若遇 esbuild Temp 权限问题，先将 $env:TEMP / $env:TMP 指向项目内 .vite-tmp
npm run typecheck
npm run test
npm run test:sponsor
npm run build
```

### 4. Tauri Release 构建
```powershell
# 标准 Tauri 构建（MSVC 环境）
npm run tauri build

# 或 GNU 工具链便携版构建（示例路径 C:\dev\bilipure-gnu，可用 BILIPURE_GNU_BASE 覆盖）
$env:BILIPURE_GNU_BASE = "<GNU_TOOLCHAIN_DIR>"
powershell -ExecutionPolicy Bypass -File .\build-gnu.ps1
```

### 5. Rust 后端单元测试
```powershell
cd src-tauri
cargo test
```

---

## 播放器常用快捷键

> 在应用内按 `?` 可随时呼出包含你当前自定义键位的完整快捷键速查浮层。

| 快捷键 | 功能 |
| :--- | :--- |
| `Space` | 播放 / 暂停 |
| `←` / `→` | 快退 / 快进 5 秒（长按 `→` 临时倍速） |
| `↑` / `↓` | 音量增减 5% |
| `,` / `.` | 逐帧后退 / 前进 |
| `F` / `W` / `T` | 系统全屏 / 网页全屏 / 宽屏模式 |
| `D` / `M` | 开关弹幕 / 静音切换 |
| `B` | 在当前时间点添加书签笔记 |
| `[` / `]` | 切换上一 P / 下一 P |
| `Ctrl+K` | 唤起全局命令面板 |
| `?` | 打开快捷键速查浮层 |
| `Esc` | 退出全屏或关闭浮层 |

---

## 代码签名政策

> **当前状态**：当前公测版二进制**尚未获得 SignPath Foundation 或商业 EV 代码签名证书**，所有发布包目前均为未签名状态。首次运行可能触发 Windows SmartScreen 提示，运行前请核对 GitHub Release 附件中的 SHA-256 校验值。

完整的签名范围、GitHub Actions 可验证构建、人工审批、MFA 要求、隐私与系统卸载说明见 [CODE_SIGNING_POLICY.md](./CODE_SIGNING_POLICY.md)。

---

## 已知限制、版本说明与第三方组件

1. **版本说明与校验**：当前已发布的最新二进制 Release 为 **`v0.5.0`**（[Releases](https://github.com/W0520/BiliPure-PC/releases/tag/v0.5.0)）；`main` 分支源码在此基础上已合入 **Whisper 404 接口提示人性化与音频直连回退优化**（将于下个版本一并打包发布）。当前 `v0.5.0` 安装包校验请以 GitHub Release 页面公布的精确 SHA-256 为准（本 README 未挂载任何旧版 VirusTotal / 123云盘 链接；后续如补录 `v0.5.0` 第三方扫描与分流链接，将在对应 Release 与文档中更新）。
2. **高画质与版权限制**：`1080P60`、`4K` 等画质及区域版权/付费/DRM 内容受平台接口与账号真实权限约束，本软件不提供任何破解或绕过能力。
3. **第三方开源组件**：详见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。
4. **参与贡献**：欢迎在遵守本项目边界前提下提交 Issue 或 PR，详情见 [CONTRIBUTING.md](./CONTRIBUTING.md)。
