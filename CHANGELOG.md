# 更新日志

本项目的所有重要变更都会记录在此文件。版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布] — 移动端 PWA

### 新增
- 新增 `mobile/` 手机端 PWA（Android / iOS / 平板共用一套零依赖代码），GitHub Pages 在线地址 `https://jack3582-eng.github.io/shijian-notes/`，支持安装到主屏幕与 Service Worker 离线运行。
- 手机端对齐桌面版能力：多标签切换、长按重命名、连续不分页编辑、相册/拍照/粘贴插入图片、图片自定义尺寸与裁剪、页面缩放、自由字号、浅色/深色主题、查找替换、导入导出、打印。
- 手机端使用 IndexedDB 存储笔记与图片，附本地备份与损坏恢复。
- 新增 `.github/workflows/pages.yml` 自动发布与 `npm run mobile` 手机端自动化测试（Android / iOS 视口）。
- 新增 `.github/workflows/android-apk.yml`：用 Capacitor 自动构建 `shijian-notes-android.apk`（约 4.4 MB）并附带到 v1.1.0 Release。

## [1.1.0] - 2026-12-29

### 新增
- **页面缩放**：整个界面按比例缩放（80%–150%），支持 `Ctrl + =` / `Ctrl + -` / `Ctrl + 滚轮` / `Ctrl + 0`，状态栏百分比菜单，标题栏系统按钮自动对齐。
- **自由字体大小**：正文字号独立设置（12–32 px，支持 0.5 步进），提供滑块、精确输入、步进按钮与预设，`Ctrl + Alt + =` / `-` / `0`。
- **图片自定义尺寸**：支持按比例（5%–100%）或固定像素设置宽高，可锁定宽高比，也能单独拉伸高度。
- **图片裁剪**：全屏裁剪工作区，拖动选框与手柄，支持自由 / 原图比例 / 16:9 / 4:3 / 1:1 比例锁定，方向键微调，裁剪结果生成新图片文件，不覆盖原图。
- 导出 HTML 时保留图片自定义尺寸与裁剪结果。

### 改进
- 页面缩放、字号、主题等设置纳入自动保存与损坏恢复范围。
- 打开弹层或对话框时自动清除旧提示气泡。
- 新增 `npm run settings` 专项自动化测试。

## [1.0.0] - 2026-12-29

### 首次发布
- 顶部多标签切换栏，支持新建、双击 / `F2` 重命名、右键删除、滚轮横向滚动、`Ctrl + 1…9` 快速跳转。
- 连续不分页的正文编辑区，支持加粗、斜体、下划线、删除线、有序 / 无序列表、撤销重做。
- 图片插入：剪贴板粘贴截图（`Win + Shift + S` → `Ctrl + V`）、文件选择、拖拽；点击图片可切换小 / 中 / 大 / 原始尺寸或删除。
- 查找替换（CSS Custom Highlight 高亮）、导入 `.txt`（自动识别 UTF-8 / GB18030）、导出 HTML / TXT、打印模式。
- 浅色 / 深色主题，未手动选择时跟随系统。
- 本地自动保存（`notes.json` + `.bak` + 独立 `images/` 目录），原子写入、损坏自动恢复、关闭前强制刷盘。
- `@electron/packager` 打包为 Windows x64 便携程序及 zip。

[1.1.0]: https://github.com/jack3582-eng/shijian-notes/releases/tag/v1.1.0
[1.0.0]: https://github.com/jack3582-eng/shijian-notes/releases/tag/v1.0.0
