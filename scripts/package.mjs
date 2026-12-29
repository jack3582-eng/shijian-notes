// Package 拾笺笔记 as a portable Windows app.
// Usage: npm run package   (node scripts/package.mjs [--no-zip])
import { packager } from '@electron/packager';
import { listPackage } from '@electron/asar';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const distDir = path.join(root, 'dist');
const wantZip = !process.argv.includes('--no-zip');

const APP_NAME = pkg.productName; // 拾笺笔记
const electronVersion = String(pkg.devDependencies.electron).replace(/^[^\d]*/, '');
const outDir = path.join(distDir, `${APP_NAME}-win32-x64`);
const exePath = path.join(outDir, `${APP_NAME}.exe`);
const asarPath = path.join(outDir, 'resources', 'app.asar');

function mb(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function dirSize(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    total += entry.isDirectory() ? dirSize(full) : fs.statSync(full).size;
  }
  return total;
}

// Only package the runtime files: package.json and src/**. Tests, scripts,
// node_modules (dev only) and docs never belong inside the shipped app.
const RUNTIME = new Set(['package.json', 'src']);
// The callback must return true for paths that should be skipped.
function ignoreNonRuntime(file) {
  // Packager passes paths relative to the app dir, with a leading slash (e.g. "/src/index.html").
  const rel = String(file).replace(/\\/g, '/').replace(/^\/+/, '');
  if (!rel) return false;
  return !RUNTIME.has(rel.split('/')[0]);
}

// Prefer the Electron zip that `npm install` already downloaded, so packaging
// works offline; fall back to packager's own download when no cache is found.
function findElectronZip(version) {
  const zipName = `electron-v${version}-win32-x64.zip`;
  const cacheRoots = [
    process.env.ELECTRON_CACHE,
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'electron', 'Cache'),
    process.env.APPDATA && path.join(process.env.APPDATA, 'electron', 'Cache'),
    path.join(os.homedir(), '.cache', 'electron'),
  ].filter(Boolean);
  for (const cacheRoot of cacheRoots) {
    if (!fs.existsSync(cacheRoot)) continue;
    const direct = path.join(cacheRoot, zipName);
    if (fs.existsSync(direct)) return direct;
    for (const sub of fs.readdirSync(cacheRoot)) {
      const candidate = path.join(cacheRoot, sub, zipName);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return '';
}

console.log(`[1/4] 打包 ${APP_NAME} v${pkg.version}（Electron ${electronVersion} / win32-x64）…`);
fs.mkdirSync(distDir, { recursive: true });
const cachedZip = findElectronZip(electronVersion);
if (cachedZip) console.log(`  使用本地 Electron 缓存：${cachedZip}`);
else console.log('  未找到本地 Electron 缓存，将从网络下载运行时…');

const appPaths = await packager({
  dir: root,
  out: distDir,
  name: APP_NAME,
  executableName: APP_NAME,
  platform: 'win32',
  arch: 'x64',
  electronVersion,
  ...(cachedZip ? { electronZipDir: path.dirname(cachedZip) } : {}),
  appVersion: pkg.version,
  buildVersion: pkg.version,
  icon: path.join(root, 'src', 'assets', 'icon.ico'),
  asar: true,
  prune: true,
  overwrite: true,
  quiet: true,
  ignore: ignoreNonRuntime,
  win32metadata: {
    CompanyName: APP_NAME,
    FileDescription: pkg.description,
    ProductName: APP_NAME,
    InternalName: APP_NAME,
    OriginalFilename: `${APP_NAME}.exe`,
    'requested-execution-level': 'asInvoker',
  },
});

const packaged = appPaths[0];
if (!packaged || !fs.existsSync(exePath)) {
  throw new Error(`打包失败：未找到 ${exePath}`);
}

console.log('[2/4] 校验产物…');
const entries = listPackage(asarPath).map((p) => p.replace(/\\/g, '/').replace(/^\//, ''));
const topLevel = [...new Set(entries.map((p) => p.split('/')[0]))].sort();
const forbidden = ['tests', 'scripts', 'node_modules', 'dist'];
const leaked = forbidden.filter((name) => topLevel.includes(name));
if (leaked.length) throw new Error(`asar 中混入了不该发布的目录：${leaked.join(', ')}`);
for (const required of ['package.json', 'src/main.js', 'src/preload.js', 'src/index.html', 'src/styles.css', 'src/renderer.js', 'src/assets/icon.ico']) {
  if (!entries.includes(required)) throw new Error(`asar 中缺少必需文件：${required}`);
}
console.log(`  app.asar 顶层：${topLevel.join(', ')}（共 ${entries.length} 个文件）`);
console.log(`  程序体积：${mb(dirSize(outDir))}`);

let finalZip = '';
if (wantZip) {
  console.log('[3/4] 生成便携压缩包…');
  // Ship the usage guide next to the exe (UTF-8 with BOM so older Notepad shows Chinese correctly).
  const readmePath = path.join(root, 'README.md');
  if (fs.existsSync(readmePath)) {
    const text = fs.readFileSync(readmePath, 'utf8').replace(/^\uFEFF/, '');
    fs.writeFileSync(path.join(outDir, '使用说明.txt'), '\uFEFF' + text, 'utf8');
  }
  const zipPath = path.join(distDir, `${APP_NAME}-win32-x64.zip`);
  if (fs.existsSync(zipPath)) fs.rmSync(zipPath, { force: true });
  const py = spawnSync('python', [path.join(root, 'scripts', 'make_zip.py'), outDir, zipPath], {
    stdio: 'inherit',
    windowsHide: true,
  });
  if (py.status === 0 && fs.existsSync(zipPath)) {
    finalZip = zipPath;
    console.log(`  压缩包：${mb(fs.statSync(zipPath).size)}`);
  } else {
    console.warn('  （未找到可用的 Python，已跳过 zip 压缩包；可直接使用 dist 下的程序文件夹）');
  }
} else {
  console.log('[3/4] 已跳过 zip 压缩');
}

console.log('[4/4] 完成');
console.log(`  程序：${exePath}`);
if (finalZip) console.log(`  压缩包：${finalZip}`);
