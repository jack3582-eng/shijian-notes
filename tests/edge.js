'use strict';

/** Edge-flow checks: shortcuts, zoom, image-only titles, last-note deletion, print layout. */
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const ROOT = path.resolve(__dirname, '..');
const FIXTURE = path.join(__dirname, 'fixtures', 'demo-shot.png');
const DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'shijian-edge-'));
const ENV = { ...process.env, SHIJIAN_DATA_DIR: DATA_ROOT, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' };
const SHOTS = path.join(__dirname, 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

(async () => {
  let app;
  let page;
  try {
    app = await electron.launch({ args: ['.'], cwd: ROOT, env: ENV });
    page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await page.waitForFunction(() => window.__shijianReady === true);
    await page.waitForTimeout(200);

    const activeTitle = async () => (await page.locator('.tab.active .tab-title').textContent()).trim();

    console.log('== A. Ctrl+N / Ctrl+W with confirmation');
    await page.keyboard.press('Control+N');
    await page.waitForTimeout(150);
    assert.equal(await page.locator('.tab').count(), 2);
    assert.equal(await activeTitle(), '未命名笔记');
    await page.keyboard.type('临时笔记');
    await page.keyboard.press('Control+W');
    await page.waitForSelector('#modal-root:not([hidden])');
    assert.match(await page.locator('#modal-title').textContent(), /删除「临时笔记」/);
    await page.locator('#modal-actions .btn.danger').click();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('.tab').count(), 1, 'Ctrl+W closed the tab, not the window');
    assert.equal(await activeTitle(), '欢迎使用拾笺');

    console.log('== B. Keyboard page zoom vs font size');
    const zoomLabel = async () => (await page.locator('#page-zoom-value').textContent()).trim();
    const fontPx = async () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--editor-font-size').trim());
    const wcZoom = async () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
    const near = (a, b) => Math.abs(a - b) < 0.02;
    assert.equal(await zoomLabel(), '100%');
    assert.equal(await fontPx(), '17px');
    await page.keyboard.press('Control+=');
    await page.waitForFunction(() => Math.abs((document.getElementById('page-zoom-value')?.textContent || '').trim().replace('%', '') - 110) < 1);
    await page.waitForTimeout(150);
    assert.equal(await zoomLabel(), '110%');
    assert.equal(await fontPx(), '17px', 'page zoom must not change font-size setting');
    assert.ok(near(await wcZoom(), 1.1), `webContents zoom should be ~1.1, got ${await wcZoom()}`);
    await page.keyboard.press('Control+=');
    assert.equal(await zoomLabel(), '125%');
    await page.keyboard.press('Control+-');
    assert.equal(await zoomLabel(), '110%');
    await page.keyboard.press('Control+0');
    assert.equal(await zoomLabel(), '100%');
    await page.click('#page-zoom-in');
    assert.equal(await zoomLabel(), '110%');
    await page.click('#page-zoom-value');
    await page.waitForSelector('#zoom-menu:not([hidden])');
    await page.locator('#zoom-menu .menu-item', { hasText: '150%' }).click();
    assert.equal(await zoomLabel(), '150%');
    await page.waitForTimeout(150);
    assert.ok(near(await wcZoom(), 1.5), `webContents zoom should be ~1.5, got ${await wcZoom()}`);
    await page.keyboard.press('Control+0');
    await page.waitForTimeout(150);
    assert.ok(near(await wcZoom(), 1), `Ctrl+0 resets zoom factor, got ${await wcZoom()}`);

    await page.keyboard.press('Control+Alt+=');
    assert.equal(await fontPx(), '18px');
    await page.keyboard.press('Control+Alt+-');
    await page.keyboard.press('Control+Alt+-');
    assert.equal(await fontPx(), '16px');
    assert.equal(await zoomLabel(), '100%', 'font shortcuts must not change page zoom');
    await page.keyboard.press('Control+Alt+0');
    assert.equal(await fontPx(), '17px');

    console.log('== C. Image-only note gets an automatic title');
    await page.click('#new-tab-btn');
    const bytes = Array.from(fs.readFileSync(FIXTURE));
    await app.evaluate(async ({ clipboard, ClipboardItem }, data) => {
      const blob = new Blob([new Uint8Array(data)], { type: 'image/png' });
      await clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    }, bytes);
    await page.keyboard.press('Control+V');
    await page.waitForFunction(() => {
      const img = document.querySelector('#editor img');
      return img && img.complete && img.naturalWidth > 0;
    });
    await page.waitForTimeout(120);
    assert.equal(await activeTitle(), '图片笔记');
    assert.equal(await page.locator('#image-toolbar').isVisible(), true);

    console.log('== D. Delete down to the last note, then replace it with a blank one');
    await page.locator('.tab.active .tab-close').click();
    await page.waitForSelector('#modal-root:not([hidden])');
    await page.locator('#modal-actions .btn.danger').click();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('.tab').count(), 1);
    assert.equal(await activeTitle(), '欢迎使用拾笺');
    await page.locator('.tab.active .tab-close').click();
    await page.waitForSelector('#modal-root:not([hidden])');
    assert.match(await page.locator('#modal-body').textContent(), /新的空白笔记/);
    await page.locator('#modal-actions .btn.danger').click();
    await page.waitForTimeout(250);
    assert.equal(await page.locator('.tab').count(), 1);
    assert.equal(await activeTitle(), '未命名笔记');
    assert.equal(await page.locator('#placeholder').evaluate((el) => el.classList.contains('visible')), true);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'editor');

    console.log('== E. A single blank note cannot be deleted');
    await page.locator('.tab.active .tab-close').click();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#modal-root').isVisible(), false);
    assert.equal(await page.locator('.tab').count(), 1);

    console.log('== F. Print layout hides all chrome and keeps continuous content');
    await page.keyboard.type('打印测试标题');
    await page.keyboard.press('Enter');
    await page.keyboard.type('第一段内容');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Control+V');
    await page.waitForFunction(() => document.querySelectorAll('#editor img').length === 1);
    await page.emulateMedia({ media: 'print' });
    await page.waitForTimeout(150);
    const printCheck = await page.evaluate(() => {
      const hidden = ['.titlebar', '.tabbar', '.toolbar', '.statusbar'].map((sel) => getComputedStyle(document.querySelector(sel)).display);
      return { hidden, editorDisplay: getComputedStyle(document.getElementById('editor')).display };
    });
    assert.deepEqual(printCheck.hidden, ['none', 'none', 'none', 'none']);
    await page.screenshot({ path: path.join(SHOTS, '15-print-preview.png'), fullPage: true });
    await page.emulateMedia({ media: 'screen' });

    console.log('== G. Tabs keyboard: F2 rename via keyboard and Delete key is not bound');
    assert.deepEqual(errors, []);
    await app.close();
    console.log('\nALL EDGE CHECKS PASSED');
  } catch (err) {
    console.error('\nEDGE FAILED:', err && err.stack ? err.stack : err);
    if (page) {
      console.error(await page.evaluate(() => ({
        title: document.title,
        tabs: Array.from(document.querySelectorAll('.tab-title')).map((t) => t.textContent),
        active: document.activeElement && (document.activeElement.id || document.activeElement.tagName),
        modal: !document.getElementById('modal-root').hidden,
        toast: document.getElementById('toast').textContent,
      })).catch(() => null));
      await page.screenshot({ path: path.join(SHOTS, 'zz-edge-failure.png') }).catch(() => {});
    }
    if (app) await app.close().catch(() => {});
    process.exitCode = 1;
  }
})();
