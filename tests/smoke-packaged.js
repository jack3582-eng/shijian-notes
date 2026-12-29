// Smoke test for the packaged app in dist/拾笺笔记-win32-x64.
// Launches the real .exe, drives its renderer over the Chrome DevTools
// Protocol, and checks that data survives a close + relaunch cycle.
// Usage: node tests/smoke-packaged.js
'use strict';

const { chromium } = require('playwright-core');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const exe = path.join(root, 'dist', '拾笺笔记-win32-x64', '拾笺笔记.exe');
const fixture = fs.readFileSync(path.join(__dirname, 'fixtures', 'demo-shot.png'));
const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'shijian-smoke-'));
const DATA = path.join(TEMP, 'data');
const STATE = path.join(DATA, 'notes.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
function check(label, cond, detail = '') {
  if (cond) console.log(`  PASS  ${label}`);
  else {
    failures += 1;
    console.log(`  FAIL  ${label} ${detail}`);
  }
}

async function waitFor(fn, timeout, label) {
  const end = Date.now() + timeout;
  let lastErr = null;
  while (Date.now() < end) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (err) {
      lastErr = err;
    }
    await sleep(150);
  }
  if (lastErr) console.log(`  (waitFor ${label} last error: ${lastErr.message})`);
  return null;
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE, 'utf8'));
  } catch {
    return null;
  }
}

function closeMainWindow(pid) {
  spawnSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${pid}).CloseMainWindow() | Out-Null`], {
    stdio: 'ignore',
    windowsHide: true,
  });
}

async function launch(tag) {
  const port = 9500 + Math.floor(Math.random() * 300);
  const env = { ...process.env, SHIJIAN_DATA_DIR: TEMP };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.SHIJIAN_DEV_URL;
  const child = spawn(exe, [`--remote-debugging-port=${port}`], { env, stdio: 'ignore' });
  child.on('error', (err) => console.log(`  [${tag}] spawn error`, err.message));

  const version = await waitFor(async () => {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`);
    return res.ok ? res.json() : null;
  }, 20000, `${tag} devtools`);
  if (!version) throw new Error(`${tag}: 调试端口未就绪`);
  console.log(`  [${tag}] ${version.Browser}`);

  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  let page = null;
  await waitFor(async () => {
    for (const ctx of browser.contexts()) {
      for (const p of ctx.pages()) {
        try {
          const ready = await p.evaluate(() => window.__shijianReady === true);
          if (ready) {
            page = p;
            return true;
          }
        } catch {
          /* page still loading */
        }
      }
    }
    return false;
  }, 20000, `${tag} page ready`);
  if (!page) throw new Error(`${tag}: 找不到已就绪的渲染页`);

  const consoleErrors = [];
  page.on('pageerror', (err) => consoleErrors.push(String(err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  return { child, browser, page, consoleErrors };
}

async function shutdown(session, label) {
  const { child, browser } = session;
  const exited = once(child, 'exit');
  closeMainWindow(child.pid);
  const result = await Promise.race([exited, sleep(9000).then(() => null)]);
  if (!result) {
    check(`${label}：窗口正常退出`, false, '9 秒内未退出');
    try {
      child.kill();
    } catch {
      /* ignore */
    }
  } else {
    check(`${label}：窗口正常退出（退出码 ${result[1]}）`, true);
  }
  try {
    await browser.close();
  } catch {
    /* CDP connection already gone */
  }
}

async function run() {
  if (!fs.existsSync(exe)) throw new Error(`未找到打包后的程序：${exe}`);

  // ---------------- First launch: fresh data ----------------
  console.log('\n[1] 首次启动打包版 exe');
  let s = await launch('run1');
  let { page, child } = s;

  const url = page.url();
  check('从 app.asar 加载界面', /app\.asar[\\/]src[\\/]index\.html/.test(url), url);

  const info = await page.evaluate(() => window.api.getInfo());
  check('主进程报告 packaged = true', info.packaged === true);
  check('版本号为 1.1.0', info.version === '1.1.0', String(info.version));
  check('主题与数据目录可用', typeof info.dataDir === 'string' && info.dataDir.toLowerCase() === path.join(DATA).toLowerCase(), info.dataDir);

  const welcome = await page.locator('#editor').innerText();
  check('欢迎页正常渲染', welcome.includes('欢迎使用拾笺'));
  check('顶栏可见一个标签', (await page.locator('#tabs .tab').count()) === 1);

  // Create a note with the keyboard and type into it.
  await page.locator('#editor').click();
  await page.keyboard.press('Control+N');
  await waitFor(async () => (await page.locator('#tabs .tab').count()) === 2, 3000, 'second tab');
  check('Ctrl+N 新建第二个标签', (await page.locator('#tabs .tab').count()) === 2);

  await page.keyboard.type('打包版冒烟测试');
  await page.keyboard.press('Enter');
  await page.keyboard.type('第二行正文：图片与文字连续不分页。');
  await waitFor(async () => (await page.locator('#tabs .tab.active').innerText()).includes('打包版冒烟测试'), 3000, 'auto title');
  check('标签自动取正文首行作标题', (await page.locator('#tabs .tab.active').innerText()).includes('打包版冒烟测试'));

  // Drop a real PNG file onto the editor.
  await page.evaluate(async (b64) => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const file = new File([bytes], 'smoke-shot.png', { type: 'image/png' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const target = document.getElementById('editor-scroll');
    const rect = target.getBoundingClientRect();
    const init = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: rect.left + rect.width / 2, clientY: rect.top + 120 };
    target.dispatchEvent(new DragEvent('dragenter', init));
    target.dispatchEvent(new DragEvent('dragover', init));
    target.dispatchEvent(new DragEvent('drop', init));
  }, fixture.toString('base64'));

  const imgOk = await waitFor(async () => {
    const count = await page.locator('#editor img[src^="noteimg://"]').count();
    if (!count) return false;
    const natural = await page.locator('#editor img[src^="noteimg://"]').first().evaluate((el) => el.naturalWidth);
    return count > 0 && natural === 1280;
  }, 8000, 'dropped image');
  check('拖入 PNG 后以 noteimg:// 显示（1280px 原始宽度）', Boolean(imgOk));
  const imgCount = await page.locator('#editor img[src^="noteimg://"]').count();
  check('图片作为块级内容插入正文', imgCount === 1, `count=${imgCount}`);

  // Wait for autosave and verify the bytes on disk.
  const saved = await waitFor(() => {
    const st = readState();
    const note = st && st.notes.find((n) => n.content.includes('打包版冒烟测试'));
    return note && /noteimg:\/\/img\/[a-f0-9-]+\.png/i.test(note.content) ? st : null;
  }, 8000, 'autosave');
  check('自动保存落盘（含图片引用）', Boolean(saved));
  const imagesOnDisk = fs.existsSync(path.join(DATA, 'images')) ? fs.readdirSync(path.join(DATA, 'images')).filter((f) => /\.png$/i.test(f)) : [];
  check('图片文件写入数据目录 images/', imagesOnDisk.length === 1, `files=${imagesOnDisk.join(',')}`);

  // Theme toggle persists.
  await page.locator('#theme-toggle').click();
  const darkOk = await waitFor(async () => (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark', 3000, 'dark theme');
  check('一键切换到深色主题', Boolean(darkOk));
  const darkSaved = await waitFor(() => (readState() || {}).settings?.theme === 'dark', 5000, 'theme persisted');
  check('主题选择写入数据文件', Boolean(darkSaved));
  check('窗口标题同步笔记名', (await page.title()).includes('打包版冒烟测试'), await page.title());

  await page.keyboard.press('Control+=');
  const zoomOk = await waitFor(async () => Math.abs((await page.evaluate(() => window.api.getInfo())).zoom - 1.1) < 0.02, 3000, 'page zoom');
  check('页面缩放快捷键在打包版生效', Boolean(zoomOk));
  await page.keyboard.press('Control+0');
  await waitFor(async () => Math.abs((await page.evaluate(() => window.api.getInfo())).zoom - 1) < 0.01, 3000, 'page zoom reset');
  check('页面缩放复位 100%', (await page.locator('#page-zoom-value').textContent()).trim() === '100%');
  check('运行期间无控制台错误', s.consoleErrors.length === 0, s.consoleErrors.join(' | '));

  await shutdown(s, '首次启动');

  const afterClose = readState();
  check('退出后 notes.json 仍是合法 JSON 且有 2 篇笔记', Boolean(afterClose && afterClose.notes.length === 2));
  const leftovers = fs.readdirSync(DATA).filter((f) => f.endsWith('.tmp'));
  check('没有遗留 .tmp 临时文件', leftovers.length === 0, leftovers.join(','));

  // ---------------- Second launch: data must come back ----------------
  console.log('\n[2] 重新启动，检查数据恢复');
  s = await launch('run2');
  page = s.page;

  const restored = await waitFor(async () => {
    const tabs = await page.locator('#tabs .tab').count();
    const text = await page.locator('#editor').innerText();
    return tabs === 2 && text.includes('打包版冒烟测试') ? true : false;
  }, 8000, 'restored note');
  check('重启后自动恢复 2 个标签与正文', Boolean(restored));
  const restoredImg = await page.locator('#editor img[src^="noteimg://"]').first().evaluate((el) => el.complete && el.naturalWidth === 1280).catch(() => false);
  check('重启后图片仍可显示', restoredImg === true);
  const theme = await page.evaluate(() => document.documentElement.dataset.theme);
  check('重启后保持深色主题', theme === 'dark', theme);
  check('重启后无控制台错误', s.consoleErrors.length === 0, s.consoleErrors.join(' | '));

  await shutdown(s, '二次启动');
}

run()
  .catch((err) => {
    failures += 1;
    console.error('\nSMOKE ERROR:', err);
  })
  .finally(() => {
    try {
      fs.rmSync(TEMP, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
    console.log(failures ? `\nPACKAGED SMOKE FAILED (${failures})` : '\nALL PACKAGED SMOKE CHECKS PASSED');
    process.exit(failures ? 1 : 0);
  });
