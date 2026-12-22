# 第三方开源组件声明 (Third-Party Notices)

本声明仅针对所列第三方开源组件；本项目自身暂未开源。

BiliPure PC（v0.3.0）在构建与运行过程中直接依赖或使用了以下第三方开源组件与外部运行环境，在此向各开源项目作者及维护者致谢。各组件的版权归其各自原作者或版权持有人所有，并受其各自适用的许可证条款约束。

---

## 一、前端依赖（18 项）

### 1. `dependencies`（7 项）

| 组件名称 | 版本 | 许可证 | 项目主页 |
| :--- | :--- | :--- | :--- |
| `@tauri-apps/api` | `2.13.0` | Apache-2.0 OR MIT | https://github.com/tauri-apps/tauri |
| `dashjs` | `4.7.4` | BSD-3-Clause | https://github.com/Dash-Industry-Forum/dash.js |
| `lucide-react` | `0.468.0` | ISC | https://github.com/lucide-icons/lucide |
| `qrcode` | `1.5.4` | MIT | https://github.com/soldair/node-qrcode |
| `react` | `18.3.1` | MIT | https://github.com/facebook/react |
| `react-dom` | `18.3.1` | MIT | https://github.com/facebook/react |
| `zustand` | `5.1.0` | MIT | https://github.com/pmndrs/zustand |

### 2. `devDependencies`（11 项）

| 组件名称 | 版本 | 许可证 | 项目主页 |
| :--- | :--- | :--- | :--- |
| `@tauri-apps/cli` | `2.13.0` | Apache-2.0 OR MIT | https://github.com/tauri-apps/tauri |
| `@types/qrcode` | `1.5.6` | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/react` | `18.3.32` | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@types/react-dom` | `18.3.7` | MIT | https://github.com/DefinitelyTyped/DefinitelyTyped |
| `@vitejs/plugin-react` | `4.7.0` | MIT | https://github.com/vitejs/vite-plugin-react |
| `autoprefixer` | `10.7.1` | MIT | https://github.com/postcss/autoprefixer |
| `postcss` | `8.5.34` | MIT | https://github.com/postcss/postcss |
| `tailwindcss` | `3.4.19` | MIT | https://github.com/tailwindlabs/tailwindcss |
| `typescript` | `5.9.3` | Apache-2.0 | https://github.com/microsoft/TypeScript |
| `vite` | `6.4.6` | MIT | https://github.com/vitejs/vite |
| `vitest` | `5.1.2` | MIT | https://github.com/vitest-dev/vitest |

---

## 二、Rust 后端依赖（17 项）

### 1. `[dependencies]`（16 项）

| Crate 名称 | 版本 | 许可证 | 项目主页 |
| :--- | :--- | :--- | :--- |
| `tauri` | `2.13.0` | Apache-2.0 OR MIT | https://github.com/tauri-apps/tauri |
| `serde` | `1.0.229` | MIT OR Apache-2.0 | https://github.com/serde-rs/serde |
| `serde_json` | `1.0.154` | MIT OR Apache-2.0 | https://github.com/serde-rs/json |
| `tokio` | `1.54.1` | MIT | https://github.com/tokio-rs/tokio |
| `reqwest` | `0.12.28` | MIT OR Apache-2.0 | https://github.com/seanmonstar/reqwest |
| `axum` | `0.7.9` | MIT | https://github.com/tokio-rs/axum |
| `futures-util` | `0.3.34` | MIT OR Apache-2.0 | https://github.com/rust-lang/futures-rs |
| `md-5` | `0.10.6` | MIT OR Apache-2.0 | https://github.com/RustCrypto/hashes |
| `hex` | `0.4.3` | MIT OR Apache-2.0 | https://github.com/KokaKiwi/rust-hex |
| `percent-encoding` | `2.3.2` | MIT OR Apache-2.0 | https://github.com/servo/rust-url |
| `prost` | `0.13.5` | Apache-2.0 | https://github.com/tokio-rs/prost |
| `flate2` | `1.1.11` | MIT OR Apache-2.0 | https://github.com/rust-lang/flate2-rs |
| `url` | `2.5.9` | MIT OR Apache-2.0 | https://github.com/servo/rust-url |
| `rand` | `0.8.8` | MIT OR Apache-2.0 | https://github.com/rust-random/rand |
| `thiserror` | `2.0.21` | MIT OR Apache-2.0 | https://github.com/dtolnay/thiserror |
| `tauri-plugin-window-state` | `2.5.1` | Apache-2.0 OR MIT | https://github.com/tauri-apps/plugins-workspace |

### 2. `[build-dependencies]`（1 项）

| Crate 名称 | 版本 | 许可证 | 项目主页 |
| :--- | :--- | :--- | :--- |
| `tauri-build` | `2.8.0` | Apache-2.0 OR MIT | https://github.com/tauri-apps/tauri |

---

## 三、可选外部运行环境

| 组件名称 | 说明 | 许可证 / 条款 | 主页 |
| :--- | :--- | :--- | :--- |
| **Microsoft Edge WebView2 Runtime** | 必需运行环境（系统自带或由用户自行安装 Microsoft 官方分发包） | Microsoft Software License Terms | https://developer.microsoft.com/en-us/microsoft-edge/webview2/ |
| **FFmpeg** | 可选外部命令行工具（仅离线下载 DASH 分离流混流封装 MP4 时调用本机已安装的 `ffmpeg`） | LGPL-2.1-or-later / GPL（取决于用户本机构建版本） | https://ffmpeg.org/ |
