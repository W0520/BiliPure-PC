# BiliPure PC

<p align="center">
  <a href="./README.md">简体中文</a> · <strong>English</strong>
</p>

A lightweight, clean, ad-free **unofficial third-party Bilibili desktop client for Windows**. (This repository is **release-only** for binary downloads and issue feedback; source code is not included.)

> **Download & Verification (v0.3.1 Public Beta)**
> - **GitHub Releases**: https://github.com/W0520/BiliPure-PC/releases/latest
> - **China Mirror (123Pan, permanent, passcode: `gb04`, currently v0.3.0 backup — use GitHub Releases above for latest)**: https://1842721702.share.123pan.cn/123pan/bHzuTd-xuHJ3?pwd=gb04
> - **VirusTotal Scan Report**: [Pending upload / scan update] (SHA-256 lookup: `https://www.virustotal.com/gui/file/a96d0f40ce34234333f3f90fb74ebaa3cd1c6d03ff9e4058b89b3904cbec81c8`)
> - **ZIP SHA-256**: `A96D0F40CE34234333F3F90FB74EBAA3CD1C6D03FF9E4058B89B3904CBEC81C8`
> - **Bug Reports / Issues**: https://github.com/W0520/BiliPure-PC/issues (Please attach the **redacted diagnostic report** exported from `Settings → About & Troubleshooting`.)
> - **License & SmartScreen Notice**: **Not open source yet. Free binary distribution only; repackaging, tampering, or commercial resale is prohibited.** Because this free beta build is unsigned (no commercial EV code-signing certificate), Windows SmartScreen may show a warning on first launch — verify the SHA-256 above and click **More info → Run anyway**.

---

## Disclaimer

- **Unofficial Client**: BiliPure PC is a free third-party desktop client created for personal use and learning. It is **not affiliated with, endorsed by, or authorized by Bilibili Inc.**
- **Respects Platform Access Rules**: It strictly acts as a clean browsing and playback frontend and **does NOT bypass, crack, or unlock VIP/paid content, regional restrictions, or DRM-protected streams**. Available qualities and features strictly depend on your own account's official permissions.
- **No Monetization & No Silent Telemetry**: Completely free, no ads, no donation prompts, no forced login wall, and no background auto-update checks.

## Key Features (v0.3.1)

1. **Clean Desktop UX & Modern Visuals**: 54px frameless native title bar, minimalist rounded-screen logo, 10 RGB accent themes (default Sakura Pink `#FB7299` with adaptive foreground contrast), vector empty-state illustrations, and shimmer skeletons.
2. **Auto Mini-Player on Tab Switch**: Switching from a video/bangumi tab to any non-video tab smoothly pops up an in-app mini-player without scrolling first — single-instance, zero reload, no playback interruption (`playing` / `always` / `off`).
3. **Video Transform & Decoder Fallback**: Aspect ratios (`fit` / `cover` / `16:9` / `4:3`), **90° step rotation with auto-fit scaling (no clipping)**, horizontal/vertical flip, and one-shot automatic fallback from HEVC/AV1 decode errors to **AVC / H.264**.
4. **Ad Filtering & Privacy Protection**: Blocks telemetry endpoints and sponsored/commercial feed, hot-search, and comment cards; cloud watch-history sync is **off by default**; cookies and AI API keys are encrypted locally via **Windows DPAPI** (current-user scope, with seamless migration from legacy plaintext).
5. **Local AI Feed Presets**: Purely local export of subtitles, metadata, and frames with instruction templates for Generic Folder, Codex, Claude Code, Gemini CLI, Antigravity, DeepSeek Harness, Cursor, Windsurf, Cline / Roo Code, or custom clients — no unsolicited outbound requests.
6. **Diagnostics & Environment Check**: Built-in local `FFmpeg` detection (Downloads & Settings) and one-click **redacted diagnostic report** export/copy, plus built-in "Report Bug (with redacted diagnostics)" and "Feature Request" shortcuts in the left rail and Settings (user-triggered browser open to pre-filled GitHub Issue forms, zero background reporting).

## System Requirements

- **OS**: Windows 10 / Windows 11 (64-bit)
- **Required Runtime**: Microsoft Edge WebView2 Runtime (preinstalled on Win11; install Microsoft's Evergreen Bootstrapper on Win10 if prompted)
- **Portable Folder Integrity**: Keep both `bilipure-pc.exe` and `WebView2Loader.dll` in the same folder
- **FFmpeg (Optional)**: Only required to mux high-quality DASH video+audio streams into MP4 for offline downloads (online playback works without it; offline downloads fall back to single-file MP4)

## Privacy & Data Flow

- **DPAPI Credential Encryption**: Auth cookies in `cookies.json` (excluding `buvid3`/`buvid4`) and `subtitleTranslateApiKey` in `local_data.json` are encrypted at rest with Windows DPAPI (`dpapi:v1:<base64>`). Config backup exports automatically strip the API key.
- **AI & SponsorBlock**: No outbound requests to AI providers without a user-configured key (HTTPS required, except keyless `localhost`/`127.0.0.1`). The retired `bsbsb.top` server is short-circuited locally by default, relying on local danmaku/chapter/atmosphere detection.
- **Redacted Diagnostics**: Automatically strips cookies, `SESSDATA`, API keys, proxy tokens, private hostnames, UIDs, and Windows usernames (`C:\Users\<REDACTED>\`).

## Player Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Space` | Play / Pause |
| `→` (tap / hold) | Seek +5s / Temporary 2.0x–3.0x speed |
| `←` | Seek -5s |
| `↑` / `↓` | Volume ±5% |
| `F` / `W` / `T` | Fullscreen / Web Fullscreen / Widescreen |
| `D` / `M` | Toggle Danmaku / Mute |
| `[` / `]` | Previous / Next Part |
| `Esc` | Exit Fullscreen / Web Fullscreen |

## Third-Party Notices

See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
