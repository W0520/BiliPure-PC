# BiliPure PC

<p align="center">
  <strong>简体中文</strong> · <a href="./README_EN.md">English</a>
</p>

轻量纯净、无广告的 **Bilibili（哔哩哔哩）第三方 Windows 桌面客户端**（本仓库仅作 **Release 二进制发布与 Issue 问题反馈页**，不含源码）。

> **重要下载与校验信息（v0.3.1 公测版）**
> - **GitHub Releases 下载**：https://github.com/W0520/BiliPure-PC/releases/latest
> - **国内网盘分流（123云盘，永久有效 · 提取码 `gb04`，当前为 v0.3.0 备份，最新版优先用上方 GitHub Releases）**：https://1842721702.share.123pan.cn/123pan/bHzuTd-xuHJ3?pwd=gb04
> - **安全扫描报告（VirusTotal）**：[待上传补扫后更新]（当前文件 SHA-256 预查：`https://www.virustotal.com/gui/file/a96d0f40ce34234333f3f90fb74ebaa3cd1c6d03ff9e4058b89b3904cbec81c8`）
> - **压缩包 SHA-256**：`A96D0F40CE34234333F3F90FB74EBAA3CD1C6D03FF9E4058B89B3904CBEC81C8`
> - **问题反馈（Issues）**：https://github.com/W0520/BiliPure-PC/issues （反馈 Bug 请附设置页「关于与排障」导出的**脱敏诊断信息**）
> - **授权与 SmartScreen 提示**：**暂未开源，仅免费二进制分发，禁止二次打包篡改或商业倒卖。** 本公测包未购买商业 EV 代码签名证书，首次运行如触发 Windows SmartScreen 蓝色提示，请核对上方 SHA-256 后点击 **「更多信息」→「仍要运行」**。

---

## 免责与非官方声明

- **免费非官方第三方客户端**：BiliPure PC 为免费个人学习交流向的第三方桌面客户端，**当前暂未开源**，与 **哔哩哔哩（Bilibili）及其关联公司没有任何官方关联、授权或合作关系**。
- **严格遵守平台权限边界**：仅作为常规浏览与播放界面前端，**不会破解、绕过或解锁任何大会员专享内容、付费课程、区域版权限制或商业 DRM 加密视频**；高画质与账号专属权益严格取决于用户自身账号在官方接口下的真实权限。
- **纯净无商业化**：软件本身完全免费、无内嵌广告、无任何打赏/赞赏入口、无强制登录墙、无后台静默联网检查更新。

## 核心特性（v0.3.1）

1. **熟悉高效的桌面端体验与现代视觉**：54px 无边框原生顶栏、极简樱粉圆屏标识、10 套全光谱 RGB 主题色（默认樱粉 `#FB7299`，自动适配高对比前景文字色）、矢量空态插画与封面扫光骨架屏。
2. **跨标签自动应用内小窗**：从视频/番剧页切换至非视频标签页时无需先向下滚动，可按偏好（仅播放中 / 始终 / 关闭）无缝弹出右下角小窗，不重载、不断流。
3. **播放器画面调整与容错**：支持自适应 / 铺满裁切 / 16:9 / 4:3、**90° 步进画面旋转（自动动态缩放防裁切）** 与水平/垂直镜像；HEVC/AV1 解码异常时自动一次性回退至 AVC / H.264。
4. **双层去广告与隐私保护**：默认拦截遥测/埋点请求与信息流/热搜/评论商单；播放进度云端同步默认关闭；登录态 Cookie 与 AI API Key 采用 **Windows DPAPI 当前用户级加密** 落盘（兼容旧版明文自动无感升级）。
5. **多生态本地 AI 投喂预设**：纯本地导出字幕/元数据/截图与多客户端模板（通用本地目录、Codex、Claude Code、Gemini CLI、Antigravity、DeepSeek Harness、Cursor、Windsurf、Cline / Roo Code 及自定义客户端），不主动外发网络请求。
6. **排障工具与环境检测**：内置本机 FFmpeg 状态检测（离线下载页与设置页）及「关于与排障」一键导出/复制**脱敏诊断报告**，并在左侧栏底部与「设置 → 关于与排障」内置「反馈 Bug（自动带脱敏诊断）」与「功能建议」快捷入口（用户主动点击才打开浏览器跳转 GitHub Issues 预填表单，零后台静默上报）。

## 运行环境与前置条件

- **操作系统**：Windows 10 / Windows 11（64 位）
- **WebView 运行时（必需）**：Microsoft Edge WebView2 Runtime（Win11 通常自带；Win10 如提示缺少组件请安装 Microsoft 官方 Evergreen Bootstrapper）
- **便携版完整性**：解压后运行目录内必须同时保留 `bilipure-pc.exe` 与 `WebView2Loader.dll`
- **FFmpeg（可选）**：仅离线下载 DASH 高画质分离流混流封装 MP4 时需要（未安装不影响在线观影，离线会自动回退 MP4 单流）

## 隐私与数据流说明

- **本地凭据加密**：`cookies.json` 认证凭据（除设备标识 `buvid3`/`buvid4`）与 `local_data.json` 中的 `subtitleTranslateApiKey` 使用 Windows DPAPI 加密落盘；导出配置备份时自动剥离 API Key。
- **AI 接口与空降助手**：未配置 API Key 时 AI 翻译与 AI 识广默认不出站（配置后仅允许 HTTPS 或无 Key 的本地回环地址）；原 `bsbsb.top` 默认停服短路，默认仅依赖本地弹幕坐标聚类与恰饭氛围/章节边界识别。
- **脱敏诊断**：一键导出报告前自动剥离 Cookie / `SESSDATA` / API Key / 代理 token / 私有域名 / 用户 UID 及 Windows 路径用户名（`C:\Users\<REDACTED>\`）。

## 播放器快捷键一览

| 快捷键 | 功能 |
| :--- | :--- |
| `Space` | 播放 / 暂停 |
| `→`（短按 / 长按） | 快进 5 秒 / 临时 2.0x–3.0x 倍速播放 |
| `←` | 快退 5 秒 |
| `↑` / `↓` | 音量 ±5% |
| `F` / `W` / `T` | 系统全屏 / 网页全屏 / 宽屏模式 |
| `D` / `M` | 开关弹幕 / 静音切换 |
| `[` / `]` | 上一 P / 下一 P |
| `Esc` | 退出系统全屏或网页全屏 |

## 第三方组件声明

详见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。
