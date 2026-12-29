'use strict';

const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  protocol,
  net,
  nativeTheme,
  clipboard,
} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

// ---------------------------------------------------------------------------
// App identity & data location
// ---------------------------------------------------------------------------
app.setName('拾笺笔记');
if (process.platform === 'win32') app.setAppUserModelId('com.shijian.notes');

// Chromium's cache/session files stay out of the user's notebook folder, so
// "打开数据文件夹" shows only notes.json, its backup and images/.
const DATA_ROOT = process.env.SHIJIAN_DATA_DIR
  ? path.resolve(process.env.SHIJIAN_DATA_DIR)
  : path.join(app.getPath('appData'), 'ShijianNotes');
const SESSION_DIR = path.join(DATA_ROOT, 'session');
const DATA_DIR = path.join(DATA_ROOT, 'data');

app.setPath('userData', SESSION_DIR);

const STATE_FILE = path.join(DATA_DIR, 'notes.json');
const STATE_BAK = path.join(DATA_DIR, 'notes.json.bak');
const IMAGES_DIR = path.join(DATA_DIR, 'images');

fs.mkdirSync(IMAGES_DIR, { recursive: true });

// noteimg://img/<file> lets the renderer show locally stored images without
// exposing raw file paths or enabling node integration.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'noteimg',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

const IMAGE_MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
};
const MIME_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
};
const MAX_IMAGE_BYTES = 40 * 1024 * 1024;
const MAX_NOTES = 2000;
const MAX_CONTENT_CHARS = 20 * 1024 * 1024;
const MIN_FONT_SIZE = 12;
const MAX_FONT_SIZE = 32;
const MIN_PAGE_ZOOM = 0.8;
const MAX_PAGE_ZOOM = 1.5;
const DEFAULT_PAGE_ZOOM = 1;

// ---------------------------------------------------------------------------
// Theme palettes (kept in sync with styles.css)
// ---------------------------------------------------------------------------
const PALETTES = {
  light: { titleBar: '#ece8de', symbol: '#45423a', background: '#fbfaf6' },
  dark: { titleBar: '#1a1d1a', symbol: '#d7d2c4', background: '#202320' },
};

function resolveTheme(savedTheme) {
  if (savedTheme === 'light' || savedTheme === 'dark') return savedTheme;
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
}

function clampPageZoom(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_PAGE_ZOOM;
  return Math.min(MAX_PAGE_ZOOM, Math.max(MIN_PAGE_ZOOM, Math.round(n * 100) / 100));
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
function str(value, max = 0) {
  if (typeof value !== 'string') return '';
  return max > 0 ? value.slice(0, max) : value;
}

function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    /* ignore */
  }
}

function sniffImageExt(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return '';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 4).toString('ascii') === 'GIF8') return 'gif';
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  if (buf[0] === 0x42 && buf[1] === 0x4d) return 'bmp';
  return '';
}

function sanitizeState(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.notes)) {
    throw new Error('笔记数据格式不正确');
  }
  if (raw.notes.length > MAX_NOTES) throw new Error('笔记数量超出限制');

  const seenIds = new Set();
  const notes = raw.notes
    .filter((n) => n && typeof n === 'object')
    .map((n) => {
      let id = str(n.id, 64).replace(/[^a-zA-Z0-9_-]/g, '');
      if (!id || seenIds.has(id)) id = crypto.randomUUID();
      seenIds.add(id);
      const content = str(n.content, MAX_CONTENT_CHARS);
      const created = Number.isFinite(n.createdAt) ? n.createdAt : Date.now();
      const updated = Number.isFinite(n.updatedAt) ? n.updatedAt : created;
      return {
        id,
        title: str(n.title, 120) || '未命名笔记',
        titleMode: n.titleMode === 'manual' ? 'manual' : 'auto',
        content,
        createdAt: Math.round(created),
        updatedAt: Math.round(updated),
      };
    });

  const s = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
  const fontSize = Number.isFinite(s.fontSize) ? Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(s.fontSize * 2) / 2)) : 17;
  const settings = {
    theme: s.theme === 'light' || s.theme === 'dark' ? s.theme : null,
    fontSize,
    pageZoom: clampPageZoom(s.pageZoom),
  };

  const activeNoteId = notes.some((n) => n.id === raw.activeNoteId)
    ? raw.activeNoteId
    : notes[0]?.id || '';

  return { version: 1, notes, activeNoteId, settings };
}

function isValidStateShape(obj) {
  return (
    obj &&
    typeof obj === 'object' &&
    Array.isArray(obj.notes) &&
    obj.notes.some((n) => n && typeof n === 'object' && typeof n.id === 'string' && typeof n.content === 'string')
  );
}

function readStateFromDisk() {
  if (!fs.existsSync(STATE_FILE)) return { state: null, recovered: false, fresh: true };

  try {
    const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (!isValidStateShape(parsed)) throw new Error('invalid shape');
    return { state: sanitizeState(parsed), recovered: false, fresh: false };
  } catch {
    // Live file is unreadable: keep a copy for forensics, then try the backup.
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      fs.copyFileSync(STATE_FILE, path.join(DATA_DIR, `notes.corrupt-${stamp}.json`));
    } catch {
      /* ignore */
    }
    try {
      if (fs.existsSync(STATE_BAK)) {
        const bak = JSON.parse(fs.readFileSync(STATE_BAK, 'utf8'));
        if (isValidStateShape(bak)) {
          return { state: sanitizeState(bak), recovered: true, fresh: false };
        }
      }
    } catch {
      /* ignore */
    }
    return { state: null, recovered: false, fresh: false, damaged: true };
  }
}

function writeStateToDisk(state) {
  const clean = sanitizeState(state);
  const json = JSON.stringify(clean);
  const tmp = `${STATE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, json, 'utf8');
  let lastError = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      // Only back up a state file that is actually readable, so a damaged live
      // file can never overwrite a good backup.
      if (fs.existsSync(STATE_FILE)) {
        let liveIsGood = false;
        try {
          liveIsGood = isValidStateShape(JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')));
        } catch {
          liveIsGood = false;
        }
        if (liveIsGood) fs.copyFileSync(STATE_FILE, STATE_BAK);
      }
      fs.renameSync(tmp, STATE_FILE);
      lastError = null;
      break;
    } catch (err) {
      lastError = err;
      sleepSync(25 + attempt * 30);
    }
  }
  if (lastError) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* ignore */
    }
    throw lastError;
  }
  return clean;
}

function saveImageBuffer(buf, mimeHint) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) throw new Error('图片内容为空');
  if (buf.length > MAX_IMAGE_BYTES) throw new Error('图片超过 40 MB，请压缩后再插入');
  const mime = typeof mimeHint === 'string' ? mimeHint.toLowerCase() : '';
  const ext = MIME_EXT[mime] || sniffImageExt(buf);
  if (!ext) throw new Error('不支持的图片格式（支持 PNG、JPG、WebP、GIF、BMP）');
  // Trust the bytes, not just the MIME hint.
  const detected = sniffImageExt(buf);
  if (!detected) throw new Error('文件内容不是有效的图片');
  const finalExt = detected === 'jpg' && ext === 'jpeg' ? 'jpg' : detected;
  if (!IMAGE_MIME[finalExt]) throw new Error('不支持的图片格式');
  const fileName = `${crypto.randomUUID()}.${finalExt}`;
  fs.writeFileSync(path.join(IMAGES_DIR, fileName), buf);
  return { url: `noteimg://img/${fileName}`, id: fileName };
}

function imageFilePath(fileName) {
  if (typeof fileName !== 'string' || !/^[a-f0-9-]{8,64}\.(png|jpe?g|gif|webp|bmp)$/i.test(fileName)) {
    return null;
  }
  const full = path.join(IMAGES_DIR, fileName);
  if (!full.startsWith(IMAGES_DIR + path.sep)) return null;
  return fs.existsSync(full) ? full : null;
}

function decodeTextFile(buf) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString('utf16le');
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString('utf8');
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    try {
      return new TextDecoder('gb18030').decode(buf);
    } catch {
      return buf.toString('utf8');
    }
  }
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let mainWindow = null;
let allowClose = false;
let closeTimer = null;
let boot = readStateFromDisk();

function createWindow() {
  const initialTheme = resolveTheme(boot.state?.settings?.theme);
  const palette = PALETTES[initialTheme];
  const isDev = !app.isPackaged;

  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 820,
    minHeight: 560,
    show: false,
    title: '拾笺笔记',
    backgroundColor: palette.background,
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: palette.titleBar,
      symbolColor: palette.symbol,
      height: 46,
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: isDev,
    },
  });

  const devUrl = process.env.SHIJIAN_DEV_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, 'index.html'));
  }

  const applyInitialZoom = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try {
      mainWindow.webContents.setZoomFactor(clampPageZoom(boot?.state?.settings?.pageZoom));
    } catch {
      /* ignore */
    }
  };
  mainWindow.webContents.on('did-finish-load', applyInitialZoom);
  try {
    mainWindow.webContents.setVisualZoomLevelLimits(1, 1);
  } catch {
    /* older Chromium */
  }

  mainWindow.once('ready-to-show', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    applyInitialZoom();
    mainWindow.show();
  });

  mainWindow.on('close', (event) => {
    if (allowClose) return;
    event.preventDefault();
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send('app:request-close');
    if (closeTimer) clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      allowClose = true;
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
    }, 5000);
  });

  mainWindow.on('closed', () => {
    if (closeTimer) clearTimeout(closeTimer);
    closeTimer = null;
    mainWindow = null;
  });

  // Never navigate away from the local app, never open external pages.
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const current = mainWindow?.webContents.getURL() || '';
    if (url !== current) event.preventDefault();
  });

  // Keep editing shortcuts ours, not Chromium's.
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const key = (input.key || '').toUpperCase();
    if (key === 'F12') event.preventDefault();
    if (input.control && input.shift && ['J', 'C'].includes(key)) {
      // Keep Ctrl+Shift+I free for "insert image"; block devtools shortcuts.
      event.preventDefault();
    }
    if (!app.isPackaged && key === 'F5') event.preventDefault();
  });
}

app.whenReady().then(() => {
  // Serve stored images.
  protocol.handle('noteimg', (request) => {
    try {
      const url = new URL(request.url);
      const fileName = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
      const file = imageFilePath(fileName);
      if (!file) return new Response('Not found', { status: 404 });
      return net.fetch(pathToFileURL(file).toString());
    } catch {
      return new Response('Bad request', { status: 400 });
    }
  });

  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
function registerIpc() {
  ipcMain.handle('state:load', () => {
    if (!boot) boot = readStateFromDisk();
    return {
      state: boot.state,
      recovered: !!boot.recovered,
      damaged: !!boot.damaged,
      dataDir: DATA_DIR,
    };
  });

  ipcMain.handle('state:save', (_event, state) => {
    try {
      writeStateToDisk(state);
      return { ok: true, savedAt: Date.now() };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : '保存失败' };
    }
  });

  ipcMain.handle('image:save', (_event, payload) => {
    try {
      const { data, mime } = payload || {};
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
      return { ok: true, ...saveImageBuffer(buf, mime) };
    } catch (err) {
      return { ok: false, error: err.message || '图片保存失败' };
    }
  });

  ipcMain.handle('image:pick', async () => {
    if (!mainWindow) return { ok: false, canceled: true };
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '插入图片',
      buttonLabel: '插入',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '图片文件', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }],
    });
    if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
    const images = [];
    const errors = [];
    for (const file of result.filePaths) {
      try {
        const buf = fs.readFileSync(file);
        images.push(saveImageBuffer(buf, ''));
      } catch (err) {
        errors.push(`${path.basename(file)}：${err.message || '无法读取'}`);
      }
    }
    return { ok: images.length > 0, images, errors };
  });

  ipcMain.handle('clipboard:read-image', async () => {
    try {
      // Older Electron versions expose synchronous clipboard image helpers.
      if (typeof clipboard.readImage === 'function') {
        const image = clipboard.readImage();
        if (!image || image.isEmpty()) return { ok: false };
        const png = image.toPNG();
        if (!png || !png.length) return { ok: false };
        return { ok: true, ...saveImageBuffer(png, 'image/png') };
      }
      // Electron 45+ exposes the async, web-style clipboard API.
      const items = (await clipboard.read()) || [];
      for (const item of items) {
        const types = Array.isArray(item.types) ? item.types : [];
        const imageType = types.find((t) => /^image\/(png|jpe?g|webp|gif|bmp)$/i.test(t));
        if (!imageType) continue;
        const blob = await item.getType(imageType);
        if (!blob || typeof blob.arrayBuffer !== 'function') continue;
        const buf = Buffer.from(await blob.arrayBuffer());
        return { ok: true, ...saveImageBuffer(buf, imageType) };
      }
      return { ok: false };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : '读取剪贴板失败' };
    }
  });

  ipcMain.handle('image:data-url', (_event, fileName) => {
    try {
      const file = imageFilePath(str(fileName, 128));
      if (!file) return { ok: false };
      const ext = path.extname(file).slice(1).toLowerCase();
      const mime = IMAGE_MIME[ext] || 'image/png';
      const data = fs.readFileSync(file).toString('base64');
      return { ok: true, url: `data:${mime};base64,${data}` };
    } catch {
      return { ok: false };
    }
  });

  ipcMain.handle('text:import', async () => {
    if (!mainWindow) return { ok: false, canceled: true };
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '导入文本文件',
      buttonLabel: '导入',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '文本文件', extensions: ['txt', 'md', 'markdown', 'log', 'csv'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    });
    if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
    const files = [];
    for (const file of result.filePaths) {
      try {
        const buf = fs.readFileSync(file);
        if (buf.length > 5 * 1024 * 1024) throw new Error('文件超过 5 MB');
        files.push({ name: path.basename(file, path.extname(file)), content: decodeTextFile(buf) });
      } catch (err) {
        files.push({ name: path.basename(file), content: '', error: err.message || '读取失败' });
      }
    }
    return { ok: true, files };
  });

  ipcMain.handle('export:html', async (_event, payload) => {
    if (!mainWindow) return { ok: false, canceled: true };
    const defaultName = String(payload?.defaultName || '笔记').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出为 HTML',
      defaultPath: path.join(app.getPath('documents'), `${defaultName}.html`),
      filters: [{ name: '网页文件', extensions: ['html', 'htm'] }],
    });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    try {
      fs.writeFileSync(result.filePath, String(payload.html || ''), 'utf8');
      return { ok: true, filePath: result.filePath };
    } catch (err) {
      return { ok: false, error: err.message || '导出失败' };
    }
  });

  ipcMain.handle('export:text', async (_event, payload) => {
    if (!mainWindow) return { ok: false, canceled: true };
    const defaultName = String(payload?.defaultName || '笔记').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出为纯文本',
      defaultPath: path.join(app.getPath('documents'), `${defaultName}.txt`),
      filters: [{ name: '文本文件', extensions: ['txt'] }],
    });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    try {
      fs.writeFileSync(result.filePath, String(payload.text || ''), 'utf8');
      return { ok: true, filePath: result.filePath };
    } catch (err) {
      return { ok: false, error: err.message || '导出失败' };
    }
  });

  ipcMain.handle('app:open-data-folder', async () => {
    const err = await shell.openPath(DATA_DIR);
    return { ok: !err, error: err || '' };
  });

  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    dataDir: DATA_DIR,
    packaged: app.isPackaged,
    zoom: mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents.getZoomFactor() : 1,
  }));

  ipcMain.handle('window:set-zoom', (_event, zoom) => {
    if (!mainWindow || mainWindow.isDestroyed()) return { ok: false };
    const value = clampPageZoom(zoom);
    try {
      mainWindow.webContents.setZoomFactor(value);
      return { ok: true, zoom: mainWindow.webContents.getZoomFactor() };
    } catch {
      return { ok: false };
    }
  });

  ipcMain.handle('window:set-theme', (_event, theme) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const palette = PALETTES[theme === 'dark' ? 'dark' : 'light'];
    try {
      mainWindow.setTitleBarOverlay({
        color: palette.titleBar,
        symbolColor: palette.symbol,
        height: 46,
      });
    } catch {
      /* older platforms without overlay support */
    }
    mainWindow.setBackgroundColor(palette.background);
  });

  ipcMain.on('window:set-title', (_event, title) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setTitle(String(title || '拾笺笔记'));
  });

  ipcMain.handle('edit:action', (event, action) => {
    const wc = event.sender;
    switch (action) {
      case 'cut':
        wc.cut();
        break;
      case 'copy':
        wc.copy();
        break;
      case 'paste':
        wc.paste();
        break;
      case 'selectAll':
        wc.selectAll();
        break;
      default:
        break;
    }
    return { ok: true };
  });

  ipcMain.handle('app:print', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return { ok: false };
    return new Promise((resolve) => {
      mainWindow.webContents.print({ silent: false, printBackground: true }, (success, failureReason) => {
        resolve({ ok: success, reason: failureReason || '' });
      });
    });
  });

  ipcMain.on('app:close-ready', () => {
    allowClose = true;
    if (closeTimer) clearTimeout(closeTimer);
    closeTimer = null;
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
  });

  ipcMain.on('app:cancel-close', () => {
    if (closeTimer) clearTimeout(closeTimer);
    closeTimer = null;
    allowClose = false;
  });
}
