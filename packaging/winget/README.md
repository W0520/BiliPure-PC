# WinGet 清单模板与提交指南（`W0520.BiliPurePC`）

> **当前状态说明**：本目录仅包含 **WinGet Manifest v1.10.0 模板**与本地渲染脚本，**尚未向 `microsoft/winget-pkgs` 提交任何 PR**。模板中的 `<VERSION>`、`<SETUP_URL>`、`<SETUP_SHA256>`、`<RELEASE_DATE>` 均为占位符，绝不包含虚假哈希。

---

## 目录说明

- `templates/W0520.BiliPurePC.yaml`：主版本清单（`ManifestType: version`）
- `templates/W0520.BiliPurePC.installer.yaml`：安装器清单（`InstallerType: nullsoft`，`Scope: user`，静默参数 `/S`，匹配 Tauri NSIS `currentUser` 模式）
- `templates/W0520.BiliPurePC.locale.en-US.yaml`：默认英文元数据（`ManifestType: defaultLocale`）
- `templates/W0520.BiliPurePC.locale.zh-CN.yaml`：简体中文元数据（`ManifestType: locale`）
- 渲染脚本：`scripts/render-winget-manifest.ps1`

---

## 本地渲染待提交清单

在对应版本的 NSIS 安装包已正式发布并从 `SHA256SUMS.txt` 拿到真实大写 SHA-256 后，运行：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\render-winget-manifest.ps1 `
  -Version "0.6.0" `
  -InstallerSha256 "<64位大写SHA256>" `
  -ReleaseDate "2026-12-31"
```

默认输出至 `$env:TEMP\winget-manifest-W0520.BiliPurePC-<Version>`，不污染仓库目录；也可通过 `-OutputDir` 与 `-SetupUrl` 显式覆写。

---

## 向 `microsoft/winget-pkgs` 提交 PR 的强制前置条件

在满足以下全部 4 项前，**不得**向 `microsoft/winget-pkgs` 发起 Pull Request：

1. **首个正式 NSIS 安装包已上线 GitHub Releases**：
   - `https://github.com/W0520/BiliPure-PC/releases/download/v<ver>/BiliPure-PC-v<ver>-x64-setup.exe` 可公开直链访问且与 `SHA256SUMS.txt` 完全一致。
2. **VirusTotal 零误报核验**：
   - 将发布页中的 NSIS 安装包提交至 VirusTotal 完成扫描，确认无误报或已处理完毕。
3. **本地 `winget validate` 通过**：
   - 执行 `winget validate --manifest "<渲染输出目录>"` 返回零错误、零警告。
4. **Windows Sandbox 安装与卸载实测**：
   - 在干净的 Windows Sandbox 中开启本地清单安装，运行 `winget install --manifest "<渲染输出目录>"`，验证免管理员权限静默安装（`/S`）、正常启动与通过 `winget uninstall W0520.BiliPurePC` 完整卸载。

完成以上核验后，将渲染出的 4 个 YAML 文件提交至 `microsoft/winget-pkgs` 的 `manifests/w/W0520/BiliPurePC/<Version>/` 路径。
