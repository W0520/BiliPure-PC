# 代码签名政策 / Code Signing Policy

> **重要状态声明（请先阅读） / Important Status Notice**
>
> - **当前公测版二进制尚未获得 SignPath Foundation 证书，所有发布包目前均为未签名状态。**
> - 本文件依据 [SignPath Foundation](https://signpath.org/) 开源项目代码签名规范预先拟定，待项目社区采用度与维护记录达到申请门槛后再正式提交申请。在正式获得证书并启用签名流水线前，BiliPure PC 不会宣称任何二进制产物已通过代码签名。
> - **Current beta binaries have NOT yet been granted a SignPath Foundation certificate, and all currently published release packages are unsigned.**
> - This policy is prepared in alignment with SignPath Foundation requirements for a future application once community adoption and maintenance history meet eligibility criteria.

---

## 1. 签名对象与范围 / Signing Scope

正式接入代码签名后，签名范围将严格限定为**由本项目自有源码构建**的 Windows 可执行产物：

- `bilipure-pc.exe`（BiliPure PC 主程序）
- `BiliPure-PC-v<version>-x64-setup.exe`（Tauri v2 NSIS 安装程序）

以下文件**不在**本项目签名范围内，绝不代签：
- 上游第三方组件（如 Microsoft 提供的 `WebView2Loader.dll`）；
- 用户自行安装的外部可选工具（如 `FFmpeg`）；
- 任何非官方分支、未合并 PR 或本地手工编译产物。

**English Summary**: Once code signing is enabled, only binaries built directly from BiliPure PC's own source code (`bilipure-pc.exe` and `BiliPure-PC-v<version>-x64-setup.exe`) will be signed. Upstream third-party binaries such as `WebView2Loader.dll` or user-installed `FFmpeg` will never be re-signed.

---

## 2. 源码仓库与可验证 CI 构建 / Source Repository & Verifiable CI Builds

- **唯一官方源码仓库**：[https://github.com/W0520/BiliPure-PC](https://github.com/W0520/BiliPure-PC)（开源协议：`GPL-3.0-only`）
- **可验证构建流水线**：所有官方 Release 均通过仓库公开可见的 [`.github/workflows/release.yml`](./.github/workflows/release.yml) 在 GitHub-hosted `windows-latest` runner 上执行，包含版本一致性硬校验、全量前后端测试、产物组装与 `SHA256SUMS.txt` 生成。
- 在当前未签名阶段，用户可通过对照 GitHub Releases 附件中的 `SHA256SUMS.txt` 验证压缩包与安装包完整性。

**English Summary**: The sole official source repository is `https://github.com/W0520/BiliPure-PC` (`GPL-3.0-only`). Official releases are built transparently on GitHub-hosted `windows-latest` runners via `.github/workflows/release.yml` with version checks, automated tests, and `SHA256SUMS.txt` generation.

---

## 3. 人工审批与安全控制 / Manual Approval & Security Controls

- **人工审批机制**：正式接入 SignPath 后，**每一次发版签名都必须经过人工审批（Manual Approval）**；不启用无审批的自动签名，也不对 Pull Request 或开发分支构建执行签名。
- **最小权限原则**：GitHub Actions 构建 job 仅拥有 `contents: read` 权限；仅独立的发布 job 按需授予 `contents: write` 并配置并发保护。
- **维护者账号安全（MFA）**：项目维护者与审批人的 GitHub 及签名平台账号均强制启用多因素认证（MFA）。

**English Summary**: Every release signing request will require explicit manual approval. Automated signing on PRs or arbitrary branches is prohibited. GitHub Actions follows least-privilege permissions (`contents: read` for builds), and maintainer/approver accounts enforce Multi-Factor Authentication (MFA).

---

## 4. 团队角色 / Team Roles

本项目目前为个人开源维护项目，角色如实披露如下：

| 角色 / Role | 成员 / Member | 职责 / Responsibility |
| :--- | :--- | :--- |
| Maintainer / Committer / Reviewer / Approver | [`W0520`](https://github.com/W0520) | 源码维护、版本发布审核与签名审批 |

如后续有新的核心维护者或独立审批人加入，将同步更新本表并在变更记录中公示。

---

## 5. 隐私与网络行为声明 / Privacy & Network Policy

BiliPure PC 严格遵守本地优先与最小化出站原则（详见 [README.md](./README.md)）：

- **不传输未经授权的隐私信息**：本软件默认**零后台静默遥测、零广告 SDK、零强制登录墙**。
- **Windows DPAPI 本地加密**：登录态 Cookie（除设备标识 `buvid3`/`buvid4`）以及用户可选填写的 `subtitleTranslateApiKey`、`whisperApiKey` 均通过 Windows DPAPI（当前用户作用域）加密后仅存储于本机，配置备份导出时自动清空 API Key。
- **可选出站行为**：
  - 正常浏览与播放仅连接 Bilibili 官方接口与媒体 CDN；
  - `sync_cloud_history`（播放进度云端同步）**默认关闭**；
  - AI 字幕翻译、AI 伴读、AI 识广与 Whisper 语音转写均采用 **BYOK（用户自备密钥）** 模式，未配置时零出站，且公网接口强制 HTTPS；
  - 版本检查与用户主动确认的热更新仅访问 `github.com/W0520/BiliPure-PC` 及 GitHub 官方发布域名白名单，绝不静默下载或强制安装。

**English Summary**: This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it. Credentials and optional API keys are encrypted locally using Windows DPAPI. There is zero silent telemetry, cloud watch-progress sync is disabled by default, optional AI/Whisper features make zero outbound requests unless explicitly configured and triggered by the user, and update checks strictly use the official GitHub repository allowlist.

---

## 6. 系统变更与完整卸载 / System Changes & Uninstallation

- **安装方式（NSIS `currentUser`）**：NSIS 安装包默认以当前用户模式（`currentUser`）安装至当前用户本地目录，并在 `HKCU` 注册卸载信息与快捷方式；**不需要管理员权限，不安装任何 Windows 系统服务、内核驱动或计划任务**。
- **便携版**：解压至任意目录即可运行，不写入系统目录或全局注册表。
- **完整卸载**：
  - **安装版**：可通过 Windows「设置 → 应用 → 已安装的应用」或安装目录内的卸载程序完整移除程序文件、快捷方式及 `HKCU` 卸载项；
  - **便携版**：直接删除解压目录即可；
  - **本地用户数据清理**：应用本地缓存与加密配置文件位于当前用户的 `%APPDATA%` / `%LOCALAPPDATA%` 对应 `com.bilipure.pc` 目录，如需彻底清除个人设置与登录态，手动删除该目录即可。

**English Summary**: The NSIS installer uses `currentUser` mode (no administrator privileges required), installs no Windows services or drivers, and registers uninstall metadata under `HKCU`. Uninstalling via Windows Settings removes the application cleanly; portable builds can simply be deleted. Optional user settings and DPAPI-encrypted local data reside under the user's `AppData` folder (`com.bilipure.pc`) and may be removed manually if desired.
