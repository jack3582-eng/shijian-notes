// 拾笺笔记移动版（PWA）自动化测试：Android / iOS 视口、图片裁剪、持久化、离线
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, devices } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const MOBILE_DIR = path.join(ROOT, 'mobile');
const SHOTS = path.join(__dirname, 'screenshots');
const FIXTURE = path.join(__dirname, 'fixtures', 'demo-shot.png');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.ico': 'image/x-icon' };

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const file = path.resolve(MOBILE_DIR, rel);
      if (!file.startsWith(MOBILE_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404); res.end('not found'); return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function newContext(browser, device) {
  return browser.newContext({ ...device, serviceWorkers: 'allow', acceptDownloads: true, locale: 'zh-CN' });
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const server = await startServer();
  const baseUrl = `http://127.0.0.1:${server.address().port}/`;
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  const executablePath = candidates.find((p) => fs.existsSync(p));
  const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  const errors = [];
  let page = null;

  try {
    // =====================================================================
    console.log('== A. Android 视口：基础编辑、标签、主题、缩放与字号');
    const android = await newContext(browser, devices['Pixel 7']);
    page = await android.newPage();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`android console: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`android pageerror: ${e.message}`));
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__shijianMobileReady === true);
    assert.equal(await page.locator('.tab').count(), 1);
    assert.match(await page.locator('#editor').innerText(), /欢迎使用拾笺笔记/);
    await page.screenshot({ path: path.join(SHOTS, 'm01-android-light.png') });

    // New note & typing, auto title
    await page.click('#new-tab-btn');
    assert.equal(await page.locator('.tab').count(), 2);
    await page.click('#editor');
    await page.keyboard.type('手机端测试笔记\n这是一段连续书写的正文。');
    await sleep(450);
    assert.equal((await page.locator('.tab.active .tab-label').innerText()).slice(0, 6), '手机端测试笔记'.slice(0, 6));
    assert.match(await page.locator('#stat-words').innerText(), /\d+ 字/);

    // Rename via long press on tab
    const activeTab = page.locator('.tab.active');
    const box = await activeTab.boundingBox();
    await page.mouse.move(box.x + 30, box.y + box.height / 2);
    await page.mouse.down();
    await sleep(560);
    await page.mouse.up();
    await page.waitForSelector('#modal-root:not([hidden])');
    await page.fill('#modal-rename-input', '自定义标题');
    await page.locator('#modal-actions .primary-btn').click();
    assert.equal(await page.locator('.tab.active .tab-label').innerText(), '自定义标题');

    // Font size & page zoom
    await page.click('#font-btn');
    await page.fill('#font-input', '20');
    await page.click('#sheet-backdrop');
    await page.click('#zoom-btn');
    await page.click('#zoom-presets [data-zoom="1.25"]');
    await page.click('#sheet-backdrop');
    assert.equal(await page.locator('#font-btn-value').innerText(), '20px');
    assert.equal(await page.locator('#zoom-value').innerText(), '125%');
    const rootFont = await page.evaluate(() => getComputedStyle(document.documentElement).fontSize);
    assert.equal(rootFont, '20px'); // 16px * 1.25
    await page.screenshot({ path: path.join(SHOTS, 'm02-android-zoom-font.png') });

    // Theme dark
    await page.click('#theme-toggle');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    await page.screenshot({ path: path.join(SHOTS, 'm03-android-dark.png') });
    await page.evaluate(() => window.__shijianMobile.flush());
    await sleep(300);

    // Reload and verify persistence
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__shijianMobileReady === true);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    assert.equal(await page.locator('#font-btn-value').innerText(), '20px');
    assert.equal(await page.locator('#zoom-value').innerText(), '125%');
    assert.equal(await page.locator('.tab.active .tab-label').innerText(), '自定义标题');
    assert.match(await page.locator('#editor').innerText(), /手机端测试笔记/);
    console.log('  A OK');

    // =====================================================================
    console.log('== B. Android 视口：图片插入、自定义尺寸、裁剪、查找替换、导出');
    await page.click('#theme-toggle'); // back to light
    await page.setInputFiles('#image-file-input', FIXTURE);
    await page.waitForFunction(() => {
      const img = document.querySelector('#editor img[data-img]');
      return img && img.complete && img.naturalWidth === 1280;
    }, null, { timeout: 10000 });
    assert.equal(await page.locator('#image-toolbar').isVisible(), true);
    assert.equal(await page.locator('#stat-images').innerText(), '1 图');
    const imgId = await page.locator('#editor img').getAttribute('data-img');
    assert.match(imgId, /^[a-f0-9-]{8,64}\.png$/);

    // Preset size
    await page.click('#image-toolbar [data-size="s"]');
    assert.equal(await page.locator('#editor img').getAttribute('data-size'), 's');

    // Custom percent size
    await page.click('#img-custom-btn');
    await page.waitForSelector('#size-sheet:not([hidden])');
    await page.fill('#size-pct-input', '50');
    await page.click('#size-apply');
    assert.equal(await page.locator('#editor img').evaluate((e) => e.style.width), '50%');
    await page.screenshot({ path: path.join(SHOTS, 'm04-android-size-sheet.png') });

    // Custom px size with lock
    await page.click('#img-custom-btn');
    await page.click('#size-mode [data-mode="px"]');
    await page.fill('#size-w-input', '400');
    await page.click('#size-apply');
    assert.equal(await page.locator('#editor img').evaluate((e) => e.style.width), '400px');
    assert.equal(await page.locator('#editor img').evaluate((e) => e.style.height), 'auto');

    // Crop to 1:1
    await page.click('#img-crop-btn');
    await page.waitForSelector('#crop-root:not([hidden])');
    await page.waitForFunction(() => window.__shijianMobile.getEditor().querySelector('img')?.naturalWidth === 1280);
    await page.click('#crop-ratios [data-ratio="1:1"]');
    await page.screenshot({ path: path.join(SHOTS, 'm05-android-crop.png') });
    await page.click('#crop-apply');
    await page.waitForFunction(() => {
      const i = document.querySelector('#editor img[data-img]');
      return i && i.complete && i.naturalWidth === i.naturalHeight && i.naturalWidth < 1280 && document.getElementById('crop-root').hidden;
    }, null, { timeout: 15000 });
    const cropDims = await page.locator('#editor img').evaluate((e) => ({ w: e.naturalWidth, h: e.naturalHeight, cw: e.style.width }));
    assert.equal(cropDims.w, cropDims.h);
    assert.equal(cropDims.cw, '400px');
    assert.notEqual(await page.locator('#editor img').getAttribute('data-img'), imgId);

    // Find & replace
    await page.click('#find-btn');
    await page.fill('#find-input', '连续书写');
    await page.waitForFunction(() => /1\/1/.test(document.getElementById('find-count').textContent), null, { timeout: 5000 });
    assert.match(await page.locator('#find-count').innerText(), /1\/1/);
    await page.click('#find-replace-toggle');
    await page.fill('#replace-input', '连续记录');
    await page.click('#replace-all');
    assert.match(await page.locator('#editor').innerText(), /连续记录/);
    assert.equal(await page.locator('#find-bar').isVisible(), false);

    // HTML / TXT export
    const dlHtml = page.waitForEvent('download');
    await page.click('#more-btn');
    await page.locator('#more-list .menu-row', { hasText: '导出为 HTML' }).click();
    const htmlDl = await dlHtml;
    assert.match(htmlDl.suggestedFilename(), /\.html$/);
    const dlTxt = page.waitForEvent('download');
    await page.click('#more-btn');
    await page.locator('#more-list .menu-row', { hasText: '导出为 TXT' }).click();
    const txtDl = await dlTxt;
    assert.match(txtDl.suggestedFilename(), /\.txt$/);

    // Reload: cropped image restored from IndexedDB
    await page.evaluate(() => window.__shijianMobile.flush());
    await sleep(250);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => {
      const i = document.querySelector('#editor img[data-img]');
      return i && i.complete && i.naturalWidth > 0;
    }, null, { timeout: 10000 });
    assert.equal(await page.locator('#editor img').evaluate((e) => e.naturalWidth), cropDims.w);
    console.log('  B OK');

    // =====================================================================
    console.log('== C. 离线可用性（Service Worker）');
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 10000 });
    await android.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__shijianMobileReady === true, null, { timeout: 10000 });
    assert.match(await page.locator('#editor').innerText(), /连续记录/);
    await android.setOffline(false);
    console.log('  C OK');
    await android.close();

    // =====================================================================
    console.log('== D. iOS 视口（iPhone 14 Pro / Safari UA）');
    const iosDevice = {
      ...devices['iPhone 14 Pro'],
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    };
    const ios = await newContext(browser, iosDevice);
    page = await ios.newPage();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`ios console: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`ios pageerror: ${e.message}`));
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__shijianMobileReady === true);
    await page.screenshot({ path: path.join(SHOTS, 'm06-ios-light.png') });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `horizontal overflow: ${overflow}`);
    const tabbarVisible = await page.locator('.tabbar').isVisible();
    const statusVisible = await page.locator('.statusbar').isVisible();
    assert.ok(tabbarVisible && statusVisible);
    await page.click('#more-btn');
    await page.locator('#more-list .menu-row', { hasText: '安装到主屏幕' }).click();
    await page.waitForSelector('#modal-root:not([hidden])');
    assert.match(await page.locator('#modal-body').innerText(), /添加到主屏幕/);
    await page.locator('#modal-actions .primary-btn').click();
    await page.click('#editor');
    await page.keyboard.type('iPhone 上也可以顺畅记录。');
    await page.evaluate(() => window.__shijianMobile.flush());
    assert.match(await page.locator('#editor').innerText(), /iPhone 上也可以/);
    console.log('  D OK');
    await ios.close();

    assert.equal(errors.length, 0, `console/page errors:\n${errors.join('\n')}`);
    console.log('ALL MOBILE CHECKS PASSED');
  } catch (err) {
    console.error('MOBILE TEST FAILED:', err);
    try { await page.screenshot({ path: path.join(SHOTS, 'zz-mobile-failure.png') }); } catch {}
    process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
})();
