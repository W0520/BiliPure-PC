# BiliPure PC

<p align="center">
  <a href="./README.md">简体中文</a> · <strong>English</strong>
</p>

A lightweight, clean, ad-free **unofficial third-party Bilibili desktop client for Windows**. (This repository is **release-only** for binary downloads and issue feedback; source code is not included.)

> **Download & Verification (v0.3.2 Latest)**
> - **GitHub Releases**: https://github.com/W0520/BiliPure-PC/releases/tag/v0.3.2 (or always latest: https://github.com/W0520/BiliPure-PC/releases/latest)
> - **Direct Portable ZIP**: https://github.com/W0520/BiliPure-PC/releases/download/v0.3.2/BiliPure-PC-v0.3.2-win64-portable.zip
> - **Legacy Mirror (123Pan · `v0.3.1` archive only · passcode: `gb04`)**: https://1842721702.share.123pan.cn/123pan/bHzuTd-0UUJ3?pwd=gb04
> - **Historical Security Scan Reference (`v0.3.1` VirusTotal report · 0 / 68 clean)**: https://www.virustotal.com/gui/file/a96d0f40ce34234333f3f90fb74ebaa3cd1c6d03ff9e4058b89b3904cbec81c8 (For `v0.3.2`, verify against the latest SHA-256 table below)
> - **Bug Reports / Issues**: https://github.com/W0520/BiliPure-PC/issues (Please attach the **redacted diagnostic report** exported from `Settings → Data & About`)
> - **License & SmartScreen Notice**: **Not open source yet. Free binary distribution only; repackaging, tampering, or commercial resale is prohibited.** Because this build is unsigned (no commercial EV code-signing certificate), Windows SmartScreen may show a warning on first launch — verify the SHA-256 below and click **More info → Run anyway**.

### v0.3.2 Checksums (SHA-256)

| File | Size | SHA-256 |
| :--- | :--- | :--- |
| `bilipure-pc.exe` | `37,963,840` bytes (`36.21 MB`) | `4B291602B15A1ECD8BEB8A88FCB15382FC17D37BB9ACD040CF0206791CA95D3F` |
| `BiliPure-PC-v0.3.2-win64-portable.zip` | `11,199,137` bytes (`10.68 MB`) | `6DE450B8C2BFCA7C94ABE0C39CEC1F74EBC34BCAF280CABD19460F9B76BF9383` |

---

## Disclaimer

- **Unofficial Client**: BiliPure PC is a free third-party desktop client created for personal use and learning. It is **not open source yet** and is **not affiliated with, endorsed by, or authorized by Bilibili Inc.**
- **Respects Platform Access Rules**: It strictly acts as a clean browsing and playback frontend and **does NOT bypass, crack, or unlock VIP/paid content, regional restrictions, or DRM-protected streams**. Available qualities and features strictly depend on your own account's official permissions.
- **No Monetization & No Silent Telemetry**: Completely free, no ads, no donation prompts, no forced login wall, and no background auto-update checks.

## What's New in v0.3.2

Focused on **workflow efficiency, personalization, and manual hot updates** — still zero ads, zero telemetry, and zero silent background requests.

- **Multi-level Settings Navigation**: Reorganized into **5 collapsible groups / 13 subsections** with a dual-pane layout, real-time keyword search, and breadcrumb navigation.
- **Hover Profile Submenus & Space Tabs**: Hover the left-rail avatar to reveal a profile card (with anti-flicker hover bridge); Following / Followers / Dynamics support hover submenu previews and one-click jumps to the matching Space tabs (**Submissions / Dynamics / Following / Followers**).
- **Customizable Bilibili-default Hotkeys + Desktop Global Toggle**: Supports **21 remappable player actions**, strictly aligned with Bilibili defaults (`Space` Play/Pause, `[` / `]` Previous/Next Part with Chinese IME `【` / `】` compatibility), plus a one-click `页内热键 / 桌面全局` switch in the title bar so you can control playback from anywhere on the desktop and switch back instantly when typing.
- **Custom Sidebar Shortcuts**: Pin favorite pages, creators (UID), search keywords, or video URLs to the left sidebar under `Settings → General & Appearance`, with drag-and-drop reordering and optional modifier hotkeys.
- **Opt-in Manual Check & One-Click Hot Update**: Added `Settings → Data & About → 版本更新`, strictly on-demand when you click check. Includes **GitHub API + Web Releases dual-source fallback** and system proxy support (mitigating `HTTP 504` timeouts), strict host allowlist & magic-byte verification, and in-place overwrite & restart (preserving all local settings and login state).
- **Single-Instance Wake Lock & Dark-Theme Fixes**: Added a **Windows single-instance wake lock** so re-launching brings the existing tray/background window to the foreground instead of spawning duplicates; fixed transparent popover backgrounds on avatar hover cards, secondary submenus, and feedback popovers in dark theme, and moved build-version info exclusively into the Updates subsection.
- **Frameless Maximize Taskbar Fix**: Fixed frameless window maximize covering the Windows taskbar and removed remaining dark-theme translucent popover styles.

## Key Features (Architecture & Privacy)

1. **Clean Desktop UX & Modern Visuals**: 54px frameless native title bar, minimalist rounded-screen logo, 10 RGB accent themes (default Sakura Pink `#FB7299` with adaptive foreground contrast), vector empty-state illustrations, and shimmer skeletons.
2. **Auto Mini-Player on Tab Switch**: Switching from a video/bangumi tab to any non-video tab smoothly pops up an in-app mini-player without scrolling first — single-instance, zero reload, no playback interruption (`playing` / `always` / `off`).
3. **Video Transform & Decoder Fallback**: Aspect ratios (`fit` / `cover` / `16:9` / `4:3`), **90° step rotation with auto-fit scaling (no clipping)**, horizontal/vertical flip, and one-shot automatic fallback from HEVC/AV1 decode errors to **AVC / H.264**.
4. **Ad Filtering & Privacy Protection**: Blocks telemetry endpoints and sponsored/commercial feed, hot-search, and comment cards; cloud watch-history sync is **off by default**; cookies and AI API keys are encrypted locally via **Windows DPAPI** (current-user scope, with seamless migration from legacy plaintext).
5. **Local AI Feed Presets**: Purely local export of subtitles, metadata, and frames with instruction templates for Generic Folder, Codex, Claude Code, Gemini CLI, Antigravity, DeepSeek Harness, Cursor, Windsurf, Cline / Roo Code, or custom clients — no unsolicited outbound requests.
6. **Diagnostics & Environment Check**: Built-in local `FFmpeg` detection (Downloads & Settings) and one-click **redacted diagnostic report** export/copy, plus built-in "Report Bug (with redacted diagnostics)" and "Feature Request" shortcuts in the left rail and Settings (user-triggered browser open to pre-filled GitHub Issue forms, zero background reporting).

## System Requirements

- **OS**: Windows 10 / Windows 11 (64-bit)
- **Required Runtime**: Microsoft Edge WebView2 Runtime (preinstalled on Win11; install Microsoft's Evergreen Bootstrapper on Win10 if prompted)
- **Portable Folder Integrity**: Keep both `bilipure-pc.exe` and `WebView2Loader.dll` in the same folder (existing users upgrading only need to overwrite `bilipure-pc.exe`)
- **FFmpeg (Optional)**: Only required to mux high-quality DASH video+audio streams into MP4 for offline downloads (online playback works without it; offline downloads fall back to single-file MP4)

## Privacy & Data Flow

- **DPAPI Credential Encryption**: Auth cookies in `cookies.json` (excluding `buvid3` / `buvid4`) and `subtitleTranslateApiKey` in `local_data.json` are encrypted at rest with Windows DPAPI (`dpapi:v1:<base64>`). Config backup exports automatically strip the API key.
- **AI & SponsorBlock**: No outbound requests to AI providers without a user-configured key (HTTPS required, except keyless `localhost` / `127.0.0.1`). The retired `bsbsb.top` server is short-circuited locally by default, relying on local danmaku/chapter/atmosphere detection.
- **Redacted Diagnostics**: Automatically strips cookies, `SESSDATA`, API keys, proxy tokens, private hostnames, UIDs, and Windows usernames (`C:\\Users\\<REDACTED>\\`).

## Player Keyboard Shortcuts (21 Actions Customizable in Settings)

| Shortcut (Default) | Action |
| :--- | :--- |
| `Space` | Play / Pause |
| `→` (tap / hold) | Seek +5s / Temporary 2.0x–3.0x speed |
| `←` | Seek -5s |
| `↑` / `↓` | Volume ±5% |
| `F` / `W` / `T` | Fullscreen / Web Fullscreen / Widescreen |
| `D` / `M` | Toggle Danmaku / Mute |
| `[` / `]` (also `【` / `】`) | Previous / Next Part |
| `Esc` | Exit Fullscreen / Web Fullscreen |

## Third-Party Notices

See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
