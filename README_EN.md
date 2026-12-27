# BiliPure PC

<p align="center">
  <a href="./README.md">简体中文</a> · <strong>English</strong>
</p>

A lightweight, clean, ad-free **unofficial third-party Bilibili desktop client for Windows**. (This repository is **release-only** for binary downloads and issue feedback; source code is not included.)

> **Download & Updates**
> - **Latest Download**: Visit [Releases (Latest)](https://github.com/W0520/BiliPure-PC/releases/latest) to grab the latest portable ZIP archive. Release notes, file sizes, and **SHA-256 checksums** are published on each individual release page.
> - **How Updates Work**: Use `Settings → Data & About → 版本更新` for on-demand checks and **one-click hot updates** (preserving local settings and login state). An optional lightweight startup update reminder (toast notification only, can be disabled in Settings) never downloads or installs anything silently.
> - **Bug Reports / Issues**: [GitHub Issues](https://github.com/W0520/BiliPure-PC/issues) (Please attach the **redacted diagnostic report** exported from Settings.)
> - **License & SmartScreen Notice**: **Not open source yet. Free binary distribution only; repackaging, tampering, or commercial resale is prohibited.** Because builds are unsigned (no commercial EV code-signing certificate), Windows SmartScreen may warn on first launch — verify the SHA-256 on the matching release page and click **More info → Run anyway**.

<details>
<summary>Legacy Archive & Reference Links (Not Latest)</summary>

- **123Pan Mirror (`v0.3.1` archive only · passcode: `gb04`)**: https://1842721702.share.123pan.cn/123pan/bHzuTd-0UUJ3?pwd=gb04
- **VirusTotal Scan Reference (`v0.3.1` · 0 / 68 clean)**: https://www.virustotal.com/gui/file/a96d0f40ce34234333f3f90fb74ebaa3cd1c6d03ff9e4058b89b3904cbec81c8

</details>

---

## Disclaimer

- **Unofficial Client**: BiliPure PC is a free third-party desktop client created for personal use and learning. It is **not open source yet** and is **not affiliated with, endorsed by, or authorized by Bilibili Inc.**
- **Respects Platform Access Rules**: It strictly acts as a browsing and playback frontend and **does NOT bypass, crack, or unlock VIP/paid content, regional restrictions, or DRM-protected streams**. Available qualities depend strictly on your own account's official permissions.
- **No Monetization & No Silent Installs**: Completely free, no ads, no donation prompts, no forced login wall, no telemetry reporting, and no silent background downloads or forced updates.

## Key Features

- **Clean Modern Desktop UX**: Frameless native title bar, 10 accent color themes (default Sakura Pink `#FB7299`), searchable dual-pane multi-level Settings, hover profile submenus, 4-tab Space pages (Submissions / Dynamics / Following / Followers), and custom sidebar shortcuts.
- **Reliable Playback & Compatibility**: Local HTTP streaming proxy with system-proxy bypass (loopback exemption), multi-stage image fallbacks, official-CDN-first dual-track routing with PCDN deprioritization, startup timeout failover, aspect ratio / 90° rotation / flip controls, automatic **H.264** decode fallback, and redacted error diagnostics.
- **In-App Mini-Player & Single-Instance Lock**: Switching away from a video tab pops up a seamless in-app mini-player without reloading or interrupting playback; a Windows single-instance wake lock brings the existing window to the foreground instead of spawning duplicates.
- **Customizable Hotkeys & Global Toggle**: 21 remappable player actions (aligned with Bilibili defaults, compatible with Chinese IME `【` / `】`) plus a one-click `页内热键 / 桌面全局` title-bar toggle.
- **Ad Filtering & Local Privacy**: Blocks telemetry endpoints and commercial cards by default; cloud history sync is off by default; cookies and AI API keys are encrypted locally via **Windows DPAPI** (current-user scope); the retired `bsbsb.top` server is short-circuited locally in favor of danmaku/chapter sponsor detection.
- **Local AI Feed Presets & Diagnostics**: Purely local export of subtitles, metadata, and frames with multi-client templates; built-in local FFmpeg detection, one-click redacted diagnostic report export/copy, and user-triggered GitHub Issues shortcuts.

## System Requirements

- **OS**: Windows 10 / Windows 11 (64-bit)
- **Required Runtime**: Microsoft Edge WebView2 Runtime (preinstalled on Win11; install Microsoft's Evergreen Bootstrapper on Win10 if prompted)
- **Portable Folder Integrity**: Keep both `bilipure-pc.exe` and `WebView2Loader.dll` in the same folder (manual upgrades only need to replace `bilipure-pc.exe`)
- **FFmpeg (Optional)**: Only required to mux high-quality DASH streams into MP4 for offline downloads (online playback works without it; offline falls back to single-file MP4)

## Common Default Shortcuts (21 Actions Customizable in Settings)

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
