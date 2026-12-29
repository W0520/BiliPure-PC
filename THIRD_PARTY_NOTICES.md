# 第三方开源组件声明 (Third-Party Notices)

本文件列出 **BiliPure PC** 直接引入的前端与 Rust 后端第三方依赖组件及其开源许可证信息，版本号与许可证字段均核实自项目根目录 `package.json`、`src-tauri/Cargo.toml` 及对应锁文件与本地依赖元数据。间接传递依赖的完整清单可分别参阅 `package-lock.json` 与 `src-tauri/Cargo.lock`。

> 注：本项目自身以 **GNU General Public License v3.0 (`GPL-3.0-only`)** 协议开源，完整许可证条款见根目录 [LICENSE](./LICENSE)；以下仅列出所引入的第三方开源组件声明。

---

## 一、前端直接依赖（共 19 项）

数据核实来源：`package.json` 与 `node_modules/*/package.json`。

### 1. 运行时依赖（`dependencies`，8 项）

| 名称 | 版本声明（实装版本） | 用途 / 分类 | 许可证 | 项目主页 / 说明 |
| :--- | :--- | :--- | :--- | :--- |
| `@tauri-apps/api` | `^2.2.0` (`2.13.0`) | 桌面端 IPC 通信与系统窗口 API | `Apache-2.0 OR MIT` | https://github.com/tauri-apps/tauri#readme |
| `dashjs` | `^4.7.4` (`4.7.4`) | MPEG-DASH / MPD 流媒体播放器引擎 | `BSD-3-Clause` | https://github.com/Dash-Industry-Forum/dash.js.git |
| `hls.js` | `^1.7.5` (`1.7.5`) | 直播间 HLS（m3u8）流媒体播放引擎 | `Apache-2.0` | https://github.com/video-dev/hls.js |
| `lucide-react` | `^0.468.0` (`0.468.0`) | 界面矢量图标组件库 | `ISC` | https://lucide.dev |
| `qrcode` | `^1.5.4` (`1.5.4`) | 登录二维码生成 | `MIT` | http://github.com/soldair/node-qrcode |
| `react` | `^18.3.1` (`18.3.1`) | 前端声明式 UI 框架核心 | `MIT` | https://reactjs.org/ |
| `react-dom` | `^18.3.1` (`18.3.1`) | React 浏览器 DOM 渲染器 | `MIT` | https://reactjs.org/ |
| `zustand` | `^5.0.2` (`5.1.0`) | 轻量级前端全局状态管理 | `MIT` | https://github.com/pmndrs/zustand |

### 2. 开发与构建依赖（`devDependencies`，11 项）

| 名称 | 版本声明（实装版本） | 用途 / 分类 | 许可证 | 项目主页 / 说明 |
| :--- | :--- | :--- | :--- | :--- |
| `@tauri-apps/cli` | `^2.2.0` (`2.13.0`) | Tauri 开发调试与打包命令行工具 | `Apache-2.0 OR MIT` | https://github.com/tauri-apps/tauri#readme |
| `@types/qrcode` | `^1.5.5` (`1.5.6`) | `qrcode` 的 TypeScript 类型声明 | `MIT` | https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/qrcode |
| `@types/react` | `^18.3.12` (`18.3.32`) | `react` 的 TypeScript 类型声明 | `MIT` | https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/react |
| `@types/react-dom` | `^18.3.1` (`18.3.7`) | `react-dom` 的 TypeScript 类型声明 | `MIT` | https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/react-dom |
| `@vitejs/plugin-react` | `^4.3.4` (`4.7.0`) | Vite 的 React 官方编译与热更新插件 | `MIT` | https://github.com/vitejs/vite-plugin-react/tree/main/packages/plugin-react#readme |
| `autoprefixer` | `^10.4.20` (`10.7.1`) | CSS 浏览器兼容性前缀自动补全 | `MIT` | 见 npm 官方页（仓库标识：`postcss/autoprefixer`） |
| `postcss` | `^8.4.49` (`8.5.34`) | CSS 语法解析与插件转换管线 | `MIT` | https://postcss.org/ |
| `tailwindcss` | `^3.4.15` (`3.4.19`) | 原子化实用优先 CSS 框架 | `MIT` | https://tailwindcss.com |
| `typescript` | `^5.6.3` (`5.9.3`) | TypeScript 静态类型检查与编译 | `Apache-2.0` | https://www.typescriptlang.org/ |
| `vite` | `^6.0.0` (`6.4.6`) | 前端开发服务器与生产构建工具 | `MIT` | https://vite.dev |
| `vitest` | `^5.1.2` (`5.1.2`) | 前端单元测试运行器 | `MIT` | https://vitest.dev |

---

## 二、Rust 后端直接依赖（共 18 项）

数据核实来源：`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock` 及本地 Cargo registry 源码清单。

### 1. 运行时依赖（`[dependencies]`，17 项）

| 名称 | 版本声明（锁定版本） | 用途 / 分类 | 许可证 | 项目主页 / 说明 |
| :--- | :--- | :--- | :--- | :--- |
| `tauri` | `2` (`2.13.0`) | 桌面窗口容器、IPC 与系统托盘运行时 | `Apache-2.0 OR MIT` | https://tauri.app/ |
| `serde` | `1` (`1.0.229`) | 数据结构序列化与反序列化框架 | `MIT OR Apache-2.0` | https://serde.rs |
| `serde_json` | `1` (`1.0.154`) | JSON 解析与序列化 | `MIT OR Apache-2.0` | https://github.com/serde-rs/json |
| `tokio` | `1` (`1.54.1`) | 异步 I/O 运行时与多任务调度 | `MIT` | https://tokio.rs |
| `reqwest` | `0.12` (`0.12.28`) | 异步 HTTP/HTTPS 客户端 | `MIT OR Apache-2.0` | https://github.com/seanmonstar/reqwest |
| `axum` | `0.7` (`0.7.9`) | 本地 HTTP Range 206 流媒体与图片代理服务 | `MIT` | https://github.com/tokio-rs/axum |
| `futures-util` | `0.3` (`0.3.34`) | 异步 Stream 与 Future 工具组合子 | `MIT OR Apache-2.0` | https://rust-lang.github.io/futures-rs |
| `md-5` | `0.10` (`0.10.6`) | WBI 接口签名所需的 MD5 哈希算法 | `MIT OR Apache-2.0` | https://github.com/RustCrypto/hashes |
| `hex` | `0.4` (`0.4.3`) | 字节流与十六进制字符串转换 | `MIT OR Apache-2.0` | https://github.com/KokaKiwi/rust-hex |
| `percent-encoding` | `2.3` (`2.3.2`) | RFC 标准 URL 百分号编码工具 | `MIT OR Apache-2.0` | https://github.com/servo/rust-url/ |
| `prost` | `0.13` (`0.13.5`) | 分段弹幕 Protobuf 二进制协议解码 | `Apache-2.0` | https://github.com/tokio-rs/prost |
| `flate2` | `1` (`1.1.11`) | XML 弹幕 deflate 压缩流解压回退 | `MIT OR Apache-2.0` | https://github.com/rust-lang/flate2-rs |
| `url` | `2` (`2.5.9`) | URL 解析、域名白名单校验与路径构造 | `MIT OR Apache-2.0` | https://github.com/servo/rust-url |
| `rand` | `0.8` (`0.8.8`) | 本地代理随机令牌与请求校验随机数生成 | `MIT OR Apache-2.0` | https://rust-random.github.io/book |
| `thiserror` | `2` (`2.0.21`) | 结构化错误枚举派生宏 | `MIT OR Apache-2.0` | https://github.com/dtolnay/thiserror |
| `tauri-plugin-window-state` | `2.5.1` (`2.5.1`) | 应用主窗口尺寸与位置状态持久化插件 | `Apache-2.0 OR MIT` | https://github.com/tauri-apps/plugins-workspace |
| `tokio-tungstenite` | `0.24` (`0.24.0`) | 直播间实时弹幕异步 WebSocket 客户端 | `MIT` | https://github.com/snapview/tokio-tungstenite |

### 2. 构建期依赖（`[build-dependencies]`，1 项）

| 名称 | 版本声明（锁定版本） | 用途 / 分类 | 许可证 | 项目主页 / 说明 |
| :--- | :--- | :--- | :--- | :--- |
| `tauri-build` | `2` (`2.8.0`) | Tauri 构建脚本、清单嵌入与图标资源处理 | `Apache-2.0 OR MIT` | https://tauri.app/ |

---

## 三、可选外部运行环境与工具说明

- **Microsoft Edge WebView2 Runtime**：Windows 平台运行所需的系统 WebView 组件（由系统自带或由用户按 Microsoft 官方分发安装，未随源码仓库内嵌分发）。
- **FFmpeg**（可选）：离线缓存/下载功能中用于 DASH 音视频分离流混流，以及 Whisper 兼容语音转写前的音频压缩（16kHz 单声道 32kbps MP3）与超长视频分段的可选外部命令行工具，由用户自行安装并配置至系统 `PATH`；未安装时不影响在线播放与单文件 MP4 回退下载。
