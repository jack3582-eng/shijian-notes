# 拾笺笔记 · 手机版（Android / iOS / 平板）

手机端采用 **PWA（渐进式 Web 应用）** 形式，与桌面版同源设计：安装后拥有独立图标、全屏界面、离线可用，功能覆盖多标签、连续书写、图片与裁剪、页面缩放、自由字号、浅色/深色主题。

## 获取方式

| 平台 | 方式 |
| --- | --- |
| Android | 从仓库 [Releases](https://github.com/jack3582-eng/shijian-notes/releases) 下载 `shijian-notes-android.apk`（约 4.4 MB）直接安装；或用浏览器打开在线地址安装 PWA |
| iPhone / iPad | Safari 打开在线地址 → 分享 → 添加到主屏幕（iOS 无法直接安装未签名 IPA，PWA 是官方推荐的分发方式，功能一致） |

**立即可用的在线地址**：https://shijian-notes-mobile.app.workbuddy.host/?sharecode=CANGVR7X53

**GitHub Pages 地址**：https://jack3582-eng.github.io/shijian-notes/

> 首次使用需在 GitHub 仓库 **Settings → Pages → Build and deployment** 中把 Source 设为 **GitHub Actions** 开启一次；之后每次推送都会由 `.github/workflows/pages.yml` 自动更新。

也可以在本地运行：`python -m http.server 8080`（PWA 需要 http://localhost 或 https 地址，不能直接双击 `index.html` 安装）。

## Android 安装（Chrome / Edge）

1. 用手机浏览器打开上面的 https 地址。
2. 点击右上角 **⋮** → **「安装应用」** 或 **「添加到主屏幕」**。
3. 确认后桌面会出现「拾笺笔记」图标，点开即全屏使用，断网也能打开。

## iPhone / iPad 安装（Safari）

1. 用 **Safari** 打开上面的 https 地址（其他浏览器在 iOS 上无法添加到主屏幕）。
2. 点击 **分享** 按钮（方框带向上箭头）。
3. 选择 **「添加到主屏幕」** → 点 **「添加」**。
4. 从主屏幕打开即可全屏运行、离线使用。

## 手机端功能

- 顶部标签栏：点 `＋` 新建，左右滑动切换，长按标签重命名，点 `×` 删除（带确认）。
- 连续不分页编辑：加粗、斜体、下划线、删除线、列表、撤销重做。
- 图片：点「图片」从相册选择或拍照；复制截图后长按粘贴；点选图片可切小/中/大/原始、自定义尺寸（百分比或像素、锁定宽高比）、裁剪（自由/原图/16:9/4:3/1:1）、删除。
- 显示：底部 `Aa` 自由设置字号（12–32 px，0.5 步进）；`100%` 缩放整个界面（80%–150%）；右上角切换浅色/深色或跟随系统。
- 查找替换、导入 `.txt`、导出内嵌图片的 HTML 或纯文本、打印。
- 右上角 `⋯` →「安装到主屏幕」可随时查看当前设备的安装步骤。

## 数据说明

笔记和图片保存在**本设备浏览器的 IndexedDB** 中，完全离线、不上传。安装到主屏幕后数据独立保存，不易被浏览器清理。请不要清除本应用的网站数据；换机或备份请使用「导出为 HTML」（图片已内嵌）。

> 手机端与桌面端的数据互相独立，不会自动云同步；可通过导出 HTML / TXT 在设备之间搬运内容。

## 本地测试

在项目根目录执行：

```bash
node tests/mobile.js
```

测试会启动本地静态服务，用 Chrome 模拟 Android（Pixel 7）与 iOS（iPhone 14 Pro）视口，覆盖编辑、标签、图片插入与裁剪、缩放字号、主题持久化、查找替换、导出、Service Worker 离线与零控制台错误。
