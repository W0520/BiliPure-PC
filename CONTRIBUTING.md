# 贡献指南 (CONTRIBUTING)

感谢关注 **BiliPure PC**。这是一个基于 `GPL-3.0-only` 协议开源的个人业余项目，欢迎在以下边界内提交 Issue 与 Pull Request。

## 不接受的贡献（红线）

以下类型的 Issue 或 PR 将被直接关闭：

- 破解、绕过或解锁大会员专享内容、付费课程、区域版权限制或商业 DRM；
- 引入静默遥测、广告、打赏/赞赏入口或任何商业化追踪代码；
- 在代码、测试或 Issue 中提交真实 Cookie、`SESSDATA`、API Key 或个人隐私路径。

## 本地开发与验证

提交 PR 前，请确认以下检查通过：

```powershell
# 前端
npm ci
npm run typecheck
npm run test
npm run test:sponsor
npm run build

# Rust 后端
cd src-tauri
cargo test
```

## 提交规范

- 保持改动最小且聚焦，避免无关格式化；
- 新功能或 Bug 修复尽量补充对应的 Vitest 或 `cargo test` 单元测试；
- 默认使用简体中文撰写提交说明与 PR 描述（代码标识符与命令保持英文）。
