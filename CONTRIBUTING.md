# 参与贡献

欢迎为「拾笺笔记」提交问题反馈与代码改进！

## 提交 Issue

- 请先搜索已有 Issue，避免重复。
- 描述问题时请附上：Windows 版本、应用版本（`…` → 关于）、复现步骤、预期结果与实际结果；如涉及界面显示，欢迎附截图。
- 涉及数据丢失或异常恢复的问题，请勿直接公开粘贴包含私人笔记内容的 `notes.json`，可先脱敏。

## 本地开发

需要 Windows x64 + Node.js 22+，并在图形桌面环境下运行：

```bash
npm install
node node_modules/electron/install.js   # 如 Electron 二进制未自动下载
npm start
```

项目使用原生 HTML / CSS / JavaScript，无前端框架；主进程与渲染进程通过 `preload.js` 的 `contextBridge` 通信。

## 提交前检查

```bash
npm test          # 17 步端到端测试
npm run edge      # 边界场景测试
npm run settings  # 页面缩放 / 字号 / 图片尺寸与裁剪测试
npm run package   # 打包并校验 asar 内容
npm run smoke     # 对打包产物做启动与持久化验证
```

测试使用 `playwright-core` 驱动真实 Electron 进程，会在 `tests/screenshots/` 生成截图（该目录已被 `.gitignore` 忽略）。

## 代码约定

- 保持零运行时第三方依赖，不引入前端框架与打包器。
- 渲染进程默认关闭 `nodeIntegration`，仅使用 `window.api` 暴露的最小接口；任何新增 IPC 都应在 `preload.js` 白名单中登记。
- 所有来自剪贴板、拖放或导入的 HTML / 文本必须经过净化；图片仅通过 `noteimg://` 自定义协议引用磁盘文件，不把 base64 写进笔记正文。
- 修改持久化结构时保持对旧 `notes.json` 的兼容，并保证 `.bak` 备份机制不被损坏文件覆盖。

## Pull Request

1. 从 `main` 分支创建功能分支。
2. 保持改动聚焦，附上必要的测试或手动验证说明。
3. 提交前确保上述测试全部通过，并同步更新 `README.md` / `CHANGELOG.md`。

## 许可证

提交即表示同意你的贡献以 [MIT License](LICENSE) 发布。
