# Shijian Notes (拾笺笔记)

![Electron](https://img.shields.io/badge/Electron-45-9FE8CD?logo=electron&logoColor=white)
![Windows](https://img.shields.io/badge/Windows-10%20%2F%2011%20(x64)-0078D6?logo=windows&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-2F6B57)
![Version](https://img.shields.io/badge/version-v1.1.0-2F6B57)

A lightweight, offline-first notebook for **Windows PC + Android / iOS phones** with screenshot support. Switch between notes in a top tab bar, write continuously with **no pagination**, paste screenshots directly, and choose light or dark themes.

中文文档：[README.md](README.md)

## Highlights

- **Top tab bar** — multiple notes with auto/manual titles, quick switching (`Ctrl+Tab`, `Ctrl+1…9`), horizontal scroll on overflow.
- **Continuous canvas** — one vertical scrollbar; text and images flow naturally with no pages.
- **Screenshots made easy** — `Win+Shift+S` then `Ctrl+V`, or `Ctrl+Shift+I` to pick files, or drag-and-drop.
- **Image tools** — quick presets (small / medium / large / original), **custom size** by percent or pixels with optional aspect-ratio lock, and **cropping** with free / original / 16:9 / 4:3 / 1:1 ratios.
- **Display controls** — **page zoom** (80%–150%, whole UI) and **independent font size** (12–32 px, 0.5 px steps), both persisted.
- **Editing** — bold, italic, underline, strike-through, lists, undo/redo, find & replace with highlights, `.txt` import (UTF-8 / GB18030), HTML / TXT export, print mode.
- **Light / dark themes** — toggle manually or follow the system.
- **Safe local storage** — atomic JSON writes, `.bak` backup with automatic recovery, images stored as separate files under `data/images/` and referenced via a custom `noteimg://` protocol, flush-on-close.
- **Zero runtime dependencies** — plain HTML / CSS / JavaScript inside Electron, no frontend framework, fully offline.

## Mobile (Android / iOS / tablets)

The mobile edition is a zero-dependency PWA with the same design and feature set, installable on your home screen and fully offline:

**Live URL: https://shijian-notes-mobile.app.workbuddy.host/?sharecode=CANGVR7X53**

Also available on GitHub Pages at `https://jack3582-eng.github.io/shijian-notes/` once enabled in repository Settings → Pages → Build and deployment → Source: GitHub Actions.

- **Android APK**: download `shijian-notes-android.apk` (~4.4 MB) from [Releases](https://github.com/jack3582-eng/shijian-notes/releases) and install it directly (allow "Install unknown apps" when prompted). Built automatically with Capacitor in `.github/workflows/android-apk.yml`.
- **Android (Chrome / Edge)**: open the URL → `⋮` → **Install app / Add to Home screen**.
- **iPhone / iPad (Safari)**: open the URL → **Share** → **Add to Home Screen**. iOS distribution requires Apple signing, so the PWA install path is used instead of an IPA.
- Notes and images are stored locally in IndexedDB on each device; use HTML export (with embedded images) to move content between devices.

## Preview

| Light | Dark |
| --- | --- |
| ![Light theme](docs/screenshots/overview-light.png) | ![Dark theme](docs/screenshots/overview-dark.png) |

| Android light | Android dark | Mobile crop |
| --- | --- | --- |
| ![Android light](docs/screenshots/mobile-light.png) | ![Android dark](docs/screenshots/mobile-dark.png) | ![Mobile crop](docs/screenshots/mobile-crop.png) |

## Download & Run

Requires Windows 10/11 x64. Download `shijian-notes-win32-x64-v1.1.0.zip` (~151 MB) from [Releases](https://github.com/jack3582-eng/shijian-notes/releases), extract it, and run `拾笺笔记.exe` inside the `拾笺笔记-win32-x64` folder.

> Keep the entire folder together — the executable needs its sibling `resources/`, DLLs and `.pak` files. Create a Desktop shortcut instead of moving the `.exe` out of the folder. Unsigned builds may trigger Windows SmartScreen: choose **More info → Run anyway**.

## Data & Backup

Everything is stored locally at `%APPDATA%\ShijianNotes\data\`:

- `notes.json` — notes, theme, font size and page zoom settings
- `notes.json.bak` — last valid backup (used automatically if the main file is corrupted)
- `images\` — original and cropped image files

Close the app and copy the whole `data` folder to back up or migrate.

## Build from Source

```bash
npm install
node node_modules/electron/install.js
npm start
npm test            # end-to-end tests
npm run edge        # edge cases
npm run settings    # zoom / font / image size & crop tests
npm run package     # build portable app + zip into dist/
npm run smoke       # smoke test the packaged executable
npm run mobile      # mobile PWA tests (Android / iOS viewports, offline, crop)
```

## License

[MIT](LICENSE) · Contributions welcome, see [CONTRIBUTING.md](CONTRIBUTING.md) and [CHANGELOG.md](CHANGELOG.md).
