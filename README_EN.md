# BiliPure PC

[简体中文](./README.md) | **English**

A lightweight, unofficial **Bilibili desktop client for Windows**, built with **Tauri 2 (Rust) + React 18 + TypeScript + Vite + Tailwind CSS**.

> **License, Disclaimer & Compliance**
> - **Open Source & Maintenance**: Released under the **GNU General Public License v3.0 (`GPL-3.0-only`)** (see [LICENSE](./LICENSE)). This is a personal hobby project with no guaranteed response time or long-term maintenance commitment.
> - **Unofficial Client**: Not affiliated with, endorsed by, or authorized by Bilibili or its affiliates.
> - **Platform Boundaries**: Does **not** bypass, crack, or unlock VIP/paid courses, regional restrictions, or commercial DRM. Stream quality and access strictly follow your own account permissions.
> - **Non-Commercial**: Free, no ads, no donation links, no forced login wall, and no silent telemetry.

## Screenshots

> All screenshots below are captured from the offline `?mock=1` sandbox mode (1280×760) with zero real accounts, cookies, watch history, or third-party copyrighted artwork.

| Home Feed (Classic Light Theme) | Player & Subtitle Transcript (Dark Theme) |
| :---: | :---: |
| ![Home Feed Light Mock Mode](./docs/screenshots/home-light.png) | ![Player Subtitles Dark Mock Mode](./docs/screenshots/player-subtitles-dark.png) |

| Settings & Diagnostics (5 Groups / 13 Sections · DPAPI & Redacted Export) |
| :---: |
| ![Settings Dark Mock Mode](./docs/screenshots/settings-dark.png) |

## Key Features

- **Desktop Playback**: Frameless top bar, route history stack, local HTTP Range 206 proxy with `dashjs` playback, Protobuf danmaku renderer, draggable in-app mini-player, and Windows SMTC (`MediaSession`) integration.
- **Audio Enhancement**: Web Audio gain (up to 300%), mono downmix, EQ presets, sleep timer, and frame-by-frame stepping (`,` / `.`).
- **Subtitles, Whisper ASR & Notes**: Interactive subtitle transcript with search and `.srt`/`.txt` export; manual-trigger OpenAI Whisper-compatible transcription (with optional local keyless loopback support and FFmpeg compression/chunking); timeline bookmarks/notes with Markdown export.
- **Pure Live Streaming & Offline Cache**: HLS (`hls.js`) live room playback and WebSocket danmaku filtering (keeps normal chat, hides gift/SC/commercial banners); offline download manager supporting audio-only M4A caching.
- **Productivity**: `Ctrl+K` command palette, `?` shortcut cheat sheet, 21 customizable player keybindings, and optional Windows global hotkeys.

## Privacy & Security

- **Windows DPAPI Encryption**: Account cookies (excluding device identifiers `buvid3`/`buvid4`), `subtitleTranslateApiKey`, and `whisperApiKey` are encrypted at rest using Windows DPAPI (`dpapi:v1:<base64>`) and automatically stripped from exported configuration backups.
- **Zero Default AI Egress**: AI translation, AI companion (`aiCompanionEnabled`), AI sponsor detection, and Whisper transcription make zero outbound requests unless explicitly configured and triggered by the user. Whisper also enforces strict key isolation when using a custom `whisperBaseUrl`.
- **Cloud History Disabled by Default**: `sync_cloud_history` is off by default; playback progress stays local.
- **Redacted Diagnostics**: Bug report exports strip cookies, `SESSDATA`, API keys, proxy tokens, private domains, UIDs, and Windows usernames (`C:\Users\<REDACTED>\`).

## Build from Source

Prerequisites: Windows 10/11 (x64), Edge WebView2 Runtime, Node.js `v18+`, Rust `1.77+`, and either Visual Studio 2022 Build Tools (MSVC) or MinGW-w64 GNU toolchain.

```powershell
# Install frontend dependencies
npm ci

# Run frontend checks, tests and build
npm run typecheck
npm run test
npm run test:sponsor
npm run build

# Run Rust backend unit tests
cd src-tauri
cargo test

# Build release binary (MSVC)
npm run tauri build

# Or build portable binary with GNU toolchain
$env:BILIPURE_GNU_BASE = "<GNU_TOOLCHAIN_DIR>"
powershell -ExecutionPolicy Bypass -File .\build-gnu.ps1
```

## Code signing policy

> **Current status**: Current beta release binaries are **unsigned** and have **not** yet received a SignPath Foundation certificate. Windows SmartScreen may warn on first launch; please verify SHA-256 checksums published on GitHub Releases before running.

Full details on future signing scope, reproducible GitHub Actions builds, manual approval, MFA requirements, privacy policy, and uninstallation are documented in [CODE_SIGNING_POLICY.md](./CODE_SIGNING_POLICY.md).

## Repository Layout Highlights

- `.github/workflows/ci.yml` & `.github/workflows/release.yml` — Continuous integration checks and automated Windows NSIS + portable ZIP release pipeline
- `CODE_SIGNING_POLICY.md` — Bilingual code signing policy prepared for SignPath Foundation
- `packaging/winget/` & `scripts/render-winget-manifest.ps1` — WinGet 1.10.0 manifest templates and local rendering script (not submitted to `winget-pkgs` yet)

## Documentation & Notices

- Version: `0.5.1` — the latest binary release is [`v0.5.1`](https://github.com/W0520/BiliPure-PC/releases/tag/v0.5.1). This release includes deep security and stability hardening across the repository (local media proxy streaming and concurrency controls, asynchronous downloader lifecycle refactoring, live danmaku storm protection, atomic concurrent storage writes, cancellation and timeout guards for Whisper/subtitle translation, streaming SHA-256 updater verification with rollback, and strengthened playback state machines and CI release gates). Please verify installers and portable archives against the exact `SHA256SUMS.txt` published on the GitHub Release page.
- Code Signing Policy: [CODE_SIGNING_POLICY.md](./CODE_SIGNING_POLICY.md)
- Contributing: [CONTRIBUTING.md](./CONTRIBUTING.md)
- Third-Party Notices: [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)
