# 拾笺笔记 · Shijian Notes

![Electron](https://img.shields.io/badge/Electron-45-9FE8CD?logo=electron&logoColor=white)
![Windows](https://img.shields.io/badge/Windows-10%20%2F%2011%20(x64)-0078D6?logo=windows&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-2F6B57)
![Version](https://img.shields.io/badge/version-v1.1.0-2F6B57)

一本可以放截图的轻量笔记，覆盖 **Windows 电脑 + Android / iOS 手机**：顶部标签切换多篇笔记，正文**连续滚动、不分页**，截图直接粘进去，支持浅色 / 深色主题、页面缩放、自由字号、图片自定义尺寸与裁剪。完全离线，数据只保存在本机。

> 英文版说明见 [README.en.md](README.en.md) · 更新日志见 [CHANGELOG.md](CHANGELOG.md) · 贡献指南见 [CONTRIBUTING.md](CONTRIBUTING.md)

## 界面预览

| 浅色主题 | 深色主题 |
| --- | --- |
| ![浅色主题](docs/screenshots/overview-light.png) | ![深色主题](docs/screenshots/overview-dark.png) |

| 多标签切换 | 页面缩放菜单 |
| --- | --- |
| ![多标签](docs/screenshots/tabs.png) | ![页面缩放](docs/screenshots/page-zoom.png) |

| 自由设置字号 | 图片自定义尺寸 | 图片裁剪 |
| --- | --- | --- |
| ![字号设置](docs/screenshots/font-size.png) | ![自定义尺寸](docs/screenshots/image-size.png) | ![图片裁剪](docs/screenshots/image-crop.png) |

## 手机端（Android / iOS / 平板）

手机与电脑使用同一套设计，但各自独立安装、离线运行：

| 平台 | 获取方式 |
| --- | --- |
| **Android** | 从 [Releases](https://github.com/jack3582-eng/shijian-notes/releases) 下载 **`shijian-notes-android.apk`**（约 4.4 MB），传到手机后直接安装；首次安装需在系统提示中允许「安装未知来源应用」 |
| **Android / iOS / 平板** | 浏览器打开在线地址 → Android 点 `⋮`「安装应用」，iPhone/iPad 用 Safari「分享 → 添加到主屏幕」，全屏离线使用 |

**立即可用的在线地址 / 手机安装入口：https://shijian-notes-mobile.app.workbuddy.host/?sharecode=CANGVR7X53**

另有 GitHub Pages 地址 `https://jack3582-eng.github.io/shijian-notes/`（源码在 [`mobile/`](mobile/README.md)，工作流已备好；需在仓库 Settings → Pages → Build and deployment 中选择 Source 为 **GitHub Actions** 开启一次后自动发布）

> APK 由 GitHub Actions 使用 Capacitor 自动构建（见 `.github/workflows/android-apk.yml`），为调试签名版本；iOS 因 App Store 签名限制，采用官方推荐的 PWA「添加到主屏幕」方式，功能与 APK 完全一致。

| Android 浅色 | Android 深色 | 手机端裁剪 |
| --- | --- | --- |
| ![Android 浅色](docs/screenshots/mobile-light.png) | ![Android 深色](docs/screenshots/mobile-dark.png) | ![手机端裁剪](docs/screenshots/mobile-crop.png) |

- **Android（Chrome / Edge）**：打开上面的网址 → 右上角 `⋮` → **「安装应用」/「添加到主屏幕」**，桌面即生成图标，全屏、离线可用。
- **iPhone / iPad（Safari）**：用 Safari 打开网址 → **分享** → **「添加到主屏幕」** → 添加。
- 手机端功能与桌面版一致：多标签、连续不分页、相册选图 / 拍照 / 长按粘贴截图、图片自定义尺寸与裁剪、页面缩放、自由字号、浅色 / 深色、查找替换、导入导出，笔记与图片保存在本设备的 IndexedDB 中。
- 手机端与电脑端数据相互独立，可用「导出为 HTML」（内嵌图片）在设备间搬运。

---

## 一、获取与运行（Windows 10 / 11，64 位）

1. 从 [Releases](https://github.com/jack3582-eng/shijian-notes/releases) 下载 `shijian-notes-win32-x64-v1.1.0.zip`（约 151 MB，或下载本仓库源码后按第六节自行打包）。
2. 解压后双击 `拾笺笔记-win32-x64\拾笺笔记.exe` 即可使用，无需安装。
3. 程序未做商业代码签名，第一次启动如果 Windows 弹出「已保护你的电脑」，点 **更多信息 → 仍要运行** 即可。
4. 绿色便携：整个文件夹可以放在任意位置，但请**整个文件夹一起移动**（exe 需要同目录下的 `resources` 等文件），**不要只单独复制 exe**。
5. 想放到桌面方便打开：右键 `拾笺笔记.exe` → 发送到 → 桌面快捷方式（不要用移动的方式把 exe 拖到桌面）。

## 二、能做什么

| 功能 | 怎么用 |
| --- | --- |
| 多篇笔记 | 顶部标签栏切换；点标签右侧 **＋** 新建；`Ctrl+N` 也可以 |
| 重命名 | 双击标签（或 `F2`）手动命名；不命名时自动取正文第一行 |
| 连续书写 | 只有一条竖向滚动条，文字和图片一路往下写，**没有分页** |
| 粘贴截图 | 用 `Win + Shift + S` 截图后回到笔记按 `Ctrl + V`，图片接在当前段落下方 |
| 插入图片 | `Ctrl + Shift + I` 选图片文件，或直接把图片文件**拖进窗口** |
| 快速改图片大小 | 点一下图片，浮动条上选「小 / 中 / 大 / 原始」，右键图片也有这些选项 |
| 自定义图片尺寸 | 点图片 →「自定义」（或右键 → 自定义尺寸…）：可按**比例 %**（滑块或精确输入 5–100%）或**固定像素 px** 设置宽高；可选「锁定宽高比」，也能取消锁定单独拉伸高度；「恢复原始大小」一键还原 |
| 裁剪图片 | 点图片 →「裁剪」（或右键 → 裁剪图片…）：拖动选框或四周/四角手柄选取区域，支持 自由 / 原图比例 / 16:9 / 4:3 / 1:1 比例锁定，方向键微调（Shift 加速），Enter 应用、Esc 取消 |
| 文字格式 | 加粗 `Ctrl+B`、斜体 `Ctrl+I`、下划线 `Ctrl+U`、删除线、项目符号 / 编号列表、撤销重做 |
| 查找替换 | `Ctrl+F` 打开查找条，需要替换时点替换图标或按 `Ctrl+H`；`F3` 跳下一个 |
| 导入 / 导出 | 右上角 `…` 菜单：导入 `.txt`（自动识别 UTF-8 / GBK 编码）、导出为 HTML（保留图片尺寸与裁剪效果）或纯文本 |
| 打印 | `Ctrl+P` 打印当前笔记，打印时自动隐藏界面只留正文 |
| 主题 | 点击右上角月亮 / 太阳图标，在浅色与深色之间切换；不手动选时跟随系统 |
| 页面缩放 | 缩放整个界面（标签、工具栏、正文、状态栏一起放大缩小），范围 **80% – 150%**（可选 80 / 90 / 100 / 110 / 125 / 150%）：`Ctrl + =` / `Ctrl + -` / `Ctrl + 滚轮` 调整，`Ctrl + 0` 恢复 100%，也可点状态栏 `100%` 菜单选择 |
| 自由字体大小 | 调整正文字号（不影响界面其他部分），范围 **12 – 32 px**（支持 0.5 步进）：点右下角 **`Aa 17px`** 打开字体面板，可**拖动滑块**、**直接输入精确数字**（如 18.5）、或点常用预设；`Ctrl + Alt + =` / `-` 调字号，`Ctrl + Alt + 0` 恢复默认 17px；右上角 `…` →「字体大小…」也能打开 |
| 自动保存 | 每次修改后约 0.3 秒自动保存（含页面缩放与字号设置）；状态栏显示「保存中… / 已保存 HH:MM」，失败会提示并可点击重试 |
| 关闭保护 | 关闭窗口前会先把最后一次输入存盘；可直接截图后马上关窗口，不会丢内容 |

## 三、快捷键一览

| 操作 | 快捷键 |
| --- | --- |
| 新建笔记 | `Ctrl + N` |
| 关闭当前笔记 | `Ctrl + W` |
| 插入图片 | `Ctrl + Shift + I` |
| 粘贴截图 / 文字 | `Ctrl + V` |
| 查找 / 替换 | `Ctrl + F` / `Ctrl + H` |
| 下一个匹配 | `F3`（`Shift + F3` 上一个） |
| 重命名当前标签 | `F2` |
| 切换标签 | `Ctrl + Tab` / `Ctrl + Shift + Tab` |
| 按序号切换标签 | `Ctrl + 1…9` |
| 导入文本文件 | `Ctrl + O` |
| 立即保存 | `Ctrl + S` |
| 打印当前笔记 | `Ctrl + P` |
| 放大页面 / 缩小页面 | `Ctrl + =` / `Ctrl + -`（也可 `Ctrl + 鼠标滚轮`） |
| 页面恢复 100% | `Ctrl + 0` |
| 放大字体 / 缩小字体 | `Ctrl + Alt + =` / `Ctrl + Alt + -` |
| 字体恢复默认 17px | `Ctrl + Alt + 0` |
| 裁剪选区微调（裁剪窗口打开时） | 方向键移动（`Shift` + 方向键步进放大），`Enter` 应用裁剪，`Esc` 取消 |
| 撤销 / 重做 | `Ctrl + Z` / `Ctrl + Y` |
| 加粗 / 斜体 / 下划线 | `Ctrl + B` / `Ctrl + I` / `Ctrl + U` |
| 关闭当前弹层（查找条、菜单等） | `Esc` |

应用内右上角 `…` → **键盘快捷键** 也能随时查看。

## 四、数据存在哪里、怎么备份

所有内容只保存在这台电脑上，不联网、不上传。

- 位置：`%APPDATA%\ShijianNotes\data\`（在资源管理器地址栏粘贴即可打开，或点应用内 `…` → **打开数据文件夹**）
- 其中：
  - `notes.json`：所有笔记（标题、正文、主题、字号、页面缩放比例等设置）
  - `notes.json.bak`：上一次正常保存的备份
  - `images\`：图片原文件与裁剪后的图片文件（正文里只保存 `noteimg://img/…` 引用，所以 `notes.json` 很小）
- **备份 / 换电脑**：关闭应用后，把整个 `data` 文件夹复制走；在新电脑上关闭应用，把文件夹放回同一位置即可。
- **自动恢复**：如果 `notes.json` 意外损坏（比如断电或磁盘问题），下次启动会自动从 `.bak` 恢复，并把损坏文件另存为 `notes.corrupt-<时间戳>.json` 方便排查。

## 五、常见问题

- **粘贴后没有图片？** 先确认剪贴板里是截图（`Win + Shift + S` 截完会自动进入剪贴板）。也可以直接拖图片文件或 `Ctrl + Shift + I`。
- **图片显示不出来？** 图片文件在 `data\images\` 里，请勿单独删除该文件夹；如果从别处只拷了 `notes.json` 而没有拷 `images\`，图片会显示为损坏占位，把图片文件夹一起拷过来即可。
- **标签太多找不到？** 把鼠标放在标签栏上滚轮横向滚动，`Ctrl+Tab` 或 `Ctrl+1…9` 也能切换。每个标签右键可以重命名、删除。
- **想删掉当前笔记？** 标签右键 → 删除，或 `Ctrl+W`，会弹出确认框；最后一篇空笔记不允许删除，保证始终有一个地方可以写。
- **窗口标题显示什么？** 显示「当前笔记 · 拾笺笔记」，未手动命名时会跟随正文首行自动变化。
- **关窗口时还有没保存的内容怎么办？** 关闭前会先把最后一次输入存盘再退出；如果保存失败会给出提示，不会悄悄丢数据。
- **「页面缩放」和「字体大小」有什么区别？** 页面缩放把整个界面（标签、按钮、正文、边距）一起放大缩小，适合屏幕远看/近看；字体大小只改笔记正文的字号，标签和按钮保持不变。两者互不影响，都会自动记住。
- **裁剪图片后原图还在吗？** 在。裁剪会生成一张新的裁剪图片保存到 `data\images\`，正文改用它显示；原文件仍保留在同一文件夹里，不会被覆盖删除。注意：裁剪结果是生成新图片，应用内不提供一键还原到裁剪前（如果图片设过自定义宽高，裁剪后宽度保持不变，避免拉伸变形）。GIF 动图裁剪后会输出静态画面。

## 六、开发与打包

环境：Windows x64、Node.js 22+（开发时使用 22.23.4）。运行需要图形桌面环境。

```bash
npm install
node node_modules/electron/install.js   # 若 npm install 后 Electron 二进制未自动下载
npm start                               # 开发模式启动
npm test                                # 17 步端到端测试（真实 Electron + 截图存到 tests/screenshots）
npm run edge                            # 边界场景测试（快捷键、缩放、最后一篇、打印样式等）
npm run settings                        # 页面缩放、自由字号、图片自定义尺寸与裁剪专项测试（含重启持久化）
npm run package                         # 打包为 dist\拾笺笔记-win32-x64\ 并生成 zip
npm run smoke                           # 对打包后的 exe 做启动、拖图、落盘、重启恢复冒烟测试
npm run mobile                          # 手机端 PWA 自动化测试（Android / iOS 视口、离线、裁剪等）
python tests/os-shot.py                 # 抓取真实窗口（含系统标题栏按钮）的浅色与深色截图
```

技术栈：Electron 45（Chromium 156）、原生 HTML / CSS / JavaScript，无前端框架、无运行时第三方依赖。

```
src/
  main.js        主进程：窗口、数据读写、图片存储、导入导出、noteimg:// 协议
  preload.js     contextBridge 暴露的最小 API（window.api）
  index.html     界面结构 + SVG 图标
  styles.css     浅色 / 深色主题变量与全部样式
  renderer.js    编辑器、标签页、图片、查找替换、菜单与保存逻辑
  assets/        应用图标（png / ico）
mobile/            手机端 PWA（Android / iOS 共用，零依赖）
  index.html     界面结构 + SVG 图标
  styles.css     响应式浅色 / 深色主题与底部面板样式
  app.js         IndexedDB 存储、编辑器、图片裁剪、缩放字号等逻辑
  manifest.webmanifest / sw.js  PWA 安装清单与离线缓存
  icons/         192 / 512 / maskable 图标
  README.md      手机安装与数据说明
.github/workflows/pages.yml  自动发布手机端到 GitHub Pages
scripts/
  make_icon.py   生成应用图标
  package.mjs    调用 @electron/packager 打包并校验 asar 内容
  make_zip.py    生成便携 zip
tests/
  e2e.js         端到端功能测试
  edge.js        边界测试
  settings.js    页面缩放 / 字号 / 自定义尺寸 / 裁剪专项测试
  smoke-packaged.js  打包产物冒烟测试
  os-shot.py     真实窗口截图（可传 `light:1.25`、`dark:1.5` 指定缩放档位）
  mobile.js      手机端 PWA 自动化测试（Android / iOS 视口）
```

数据安全设计：写入采用「临时文件 + 原子替换」，只有合法 JSON 才会覆盖 `.bak`；所有粘贴 / 拖入内容经白名单净化；渲染进程开启 `contextIsolation` + `sandbox`，关闭 `nodeIntegration`，禁止新窗口和任意跳转，禁用开发者工具快捷键。

## 七、已知边界

- 仅提供 Windows x64 版本，未签名、未做自动更新。
- 编辑器面向笔记场景：支持常见文字格式、列表、图片尺寸与裁剪，不是 Word 排版工具（无表格、分栏、字体家族选择）。
- 图片裁剪生成新的图片文件，不提供历史版本回退（`data\images\` 中保留了原文件，可手动找回）。
- 正文在应用内始终连续不分页；打印到纸张时由系统按纸张自动分页（打印输出使用固定纸张字号 11.5pt，不受界面缩放影响）。
- 导入仅支持纯文本 `.txt`；导出支持 `.html`（图片内嵌，可单独带走）与 `.txt`（图片以 `［图片］` 占位）。

## 八、参与贡献与开源协议

- 欢迎提交 Issue 与 Pull Request，规则见 [CONTRIBUTING.md](CONTRIBUTING.md)。
- 版本变更记录见 [CHANGELOG.md](CHANGELOG.md)。
- 本项目以 [MIT License](LICENSE) 开源，可自由使用、修改与分发。
- 如果这个项目帮到了你，欢迎点一个 Star ⭐。
