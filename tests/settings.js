'use strict';

/** Tests for page zoom, free font size setting, image custom size and image crop. */
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const FIXTURE = path.join(__dirname, 'fixtures', 'demo-shot.png');
const SHOTS = path.join(__dirname, 'screenshots');
const DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'shijian-settings-'));
const ENV = { ...process.env, SHIJIAN_DATA_DIR: DATA_ROOT, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' };
fs.mkdirSync(SHOTS, { recursive: true });

const stateFile = path.join(DATA_ROOT, 'data', 'notes.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let app = null;
let page = null;

async function launch() {
  app = await electron.launch({ args: ['.'], cwd: ROOT, env: ENV });
  page = await app.firstWindow();
  await page.waitForFunction(() => window.__shijianReady === true);
  await page.waitForTimeout(200);
}

async function stop() {
  if (!app) return;
  try {
    await app.close();
  } catch {
    /* already closed */
  }
  app = null;
  page = null;
}

async function shot(name) {
  await page.screenshot({ path: path.join(SHOTS, name) });
}

async function zoomLabel() {
  return (await page.locator('#page-zoom-value').textContent()).trim();
}

async function fontPx() {
  return page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--editor-font-size').trim());
}

async function wcZoom() {
  return app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
}

async function writeClipboardImage() {
  const bytes = Array.from(fs.readFileSync(FIXTURE));
  await app.evaluate(async ({ clipboard, ClipboardItem }, data) => {
    const blob = new Blob([new Uint8Array(data)], { type: 'image/png' });
    await clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  }, bytes);
}

async function pasteImage() {
  await writeClipboardImage();
  await page.locator('#editor').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Control+V');
  await page.waitForFunction(() => {
    const img = document.querySelector('#editor img');
    return img && img.complete && img.naturalWidth > 0;
  });
  await page.waitForTimeout(120);
}

async function dragHandle(name, dx, dy) {
  const box = await page.locator(`.crop-handle[data-handle="${name}"]`).boundingBox();
  assert.ok(box, `handle ${name} visible`);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + dx, cy + dy, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(60);
}

(async () => {
  const errors = [];
  try {
    await launch();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });

    // ------------------------------------------------------------------
    console.log('== 1. Page zoom is independent and scales the whole page');
    assert.equal(await zoomLabel(), '100%');
    assert.equal(await fontPx(), '17px');
    await page.click('#page-zoom-in');
    assert.equal(await zoomLabel(), '110%');
    await page.click('#page-zoom-in');
    assert.equal(await zoomLabel(), '125%');
    await page.waitForTimeout(200);
    assert.ok(Math.abs((await wcZoom()) - 1.25) < 0.02, `webContents zoom ~1.25, got ${await wcZoom()}`);
    // Title bar height is compensated so native window buttons still align.
    const tbH = await page.locator('#titlebar').evaluate((el) => el.getBoundingClientRect().height);
    assert.ok(Math.abs(tbH - 36.8) < 1.2, `titlebar CSS height at 125% should be ~36.8, got ${tbH}`);
    // Editor text font-size setting stays untouched by page zoom.
    assert.equal(await fontPx(), '17px');
    await shot('22-page-zoom-125.png');

    await page.click('#page-zoom-value');
    await page.waitForSelector('#zoom-menu:not([hidden])');
    assert.ok((await page.locator('#zoom-menu .menu-item').count()) >= 7, 'zoom menu lists presets');
    await page.locator('#zoom-menu .menu-item', { hasText: '100%' }).first().click();
    await page.waitForTimeout(200);
    assert.equal(await zoomLabel(), '100%');
    assert.ok(Math.abs((await wcZoom()) - 1) < 0.01);

    // Zoom menu stays closed after selection; Escape closes it too.
    await page.click('#page-zoom-value');
    await page.waitForSelector('#zoom-menu:not([hidden])');
    await shot('16-zoom-menu-light.png');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#zoom-menu').isVisible(), false);

    // Ctrl + wheel zooms page in and out (exactly one step per wheel tick).
    const box = await page.locator('#editor').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + 80);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -120);
    await page.keyboard.up('Control');
    await sleep(180);
    assert.equal(await zoomLabel(), '110%');
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, 120);
    await page.keyboard.up('Control');
    await sleep(180);
    assert.equal(await zoomLabel(), '100%');

    // Min / max clamps disable the corresponding step button.
    await page.click('#page-zoom-value');
    await page.locator('#zoom-menu .menu-item', { hasText: '80%' }).first().click();
    await page.waitForTimeout(150);
    assert.equal(await page.locator('#page-zoom-out').isDisabled(), true);
    await page.click('#page-zoom-value');
    await page.locator('#zoom-menu .menu-item', { hasText: '100%' }).first().click();
    await page.waitForTimeout(150);

    // ------------------------------------------------------------------
    console.log('== 2. Free font size settings via popover');
    await page.click('#font-btn');
    await page.waitForSelector('#font-popover:not([hidden])');
    assert.equal(await page.locator('#font-btn-value').textContent(), '17');
    assert.equal(await page.locator('#font-input').inputValue(), '17');

    // Type an exact half-point size.
    await page.locator('#font-input').fill('21.5');
    assert.equal(await fontPx(), '21.5px');
    assert.equal(await page.locator('#font-btn-value').textContent(), '21.5');
    await shot('17-font-popover-light.png');

    // Slider drives live changes.
    await page.locator('#font-slider').evaluate((el) => {
      el.value = '14';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    assert.equal(await fontPx(), '14px');
    assert.equal(await page.locator('#font-input').inputValue(), '14');

    // Preset applies and closes the panel.
    await page.locator('.font-preset[data-font="20"]').click();
    assert.equal(await page.locator('#font-popover').isVisible(), false);
    assert.equal(await fontPx(), '20px');
    assert.equal(await page.locator('#font-btn-value').textContent(), '20');

    // Reopen and use A- step button and reset.
    await page.click('#font-btn');
    await page.click('#font-step-down');
    assert.equal(await fontPx(), '19px');
    await page.click('#font-reset');
    assert.equal(await fontPx(), '17px');

    // Clamp extreme input values on 12 / 32 bounds.
    await page.locator('#font-input').fill('50');
    assert.equal(await fontPx(), '32px');
    await page.locator('#font-input').fill('4');
    assert.equal(await fontPx(), '12px');
    assert.equal(await page.locator('#font-step-down').isDisabled(), true);
    await page.locator('#font-input').fill('17');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#font-popover').isVisible(), false);

    // Dark theme font popover & shortcuts modal screenshot.
    await page.click('#theme-toggle');
    await page.click('#font-btn');
    await page.waitForSelector('#font-popover:not([hidden])');
    await shot('18-font-popover-dark.png');
    await page.keyboard.press('Escape');
    await page.click('#theme-toggle');

    // Open via the "..." menu entry too.
    await page.click('#menu-toggle');
    await page.locator('#popover-menu .menu-item', { hasText: '字体大小' }).click();
    assert.equal(await page.locator('#font-popover').isVisible(), true);
    await page.keyboard.press('Escape');

    // ------------------------------------------------------------------
    console.log('== 3. Custom image size (percent and px, lock aspect, presets)');
    await page.locator('#editor').click();
    await pasteImage();
    const imgLoc = page.locator('#editor img').first();

    await page.locator('#img-custom-btn').click();
    await page.waitForSelector('#size-root:not([hidden])');
    await page.locator('#size-pct-input').fill('45');
    await page.locator('#size-pct-input').dispatchEvent('change');
    await shot('19-size-dialog-light.png');
    await page.click('#size-apply');
    assert.equal(await page.locator('#size-root').isVisible(), false);
    assert.equal(await imgLoc.evaluate((el) => el.style.width), '45%');
    assert.equal(await imgLoc.evaluate((el) => el.getAttribute('data-size')), null);

    const contentW = await page.evaluate(() => {
      const ed = document.getElementById('editor');
      const cs = getComputedStyle(ed);
      return ed.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    });
    const w45 = await imgLoc.evaluate((el) => el.getBoundingClientRect().width);
    assert.ok(Math.abs(w45 / contentW - 0.45) < 0.02, `45% width ratio, got ${w45 / contentW}`);

    // Reopen via right-click menu; set px width with aspect locked.
    await imgLoc.click({ button: 'right' });
    await page.waitForSelector('#context-menu:not([hidden])');
    await page.locator('#context-menu .menu-item', { hasText: '自定义尺寸' }).click();
    await page.click('#size-mode-px');
    await page.locator('#size-w-input').fill('320');
    await page.click('#size-apply');
    assert.equal(await imgLoc.evaluate((el) => el.style.width), '320px');
    assert.equal(await imgLoc.evaluate((el) => el.style.height), '');
    const hLocked = await imgLoc.evaluate((el) => el.getBoundingClientRect().height);
    assert.ok(Math.abs(hLocked - 180) < 2, `aspect-locked height should be 180, got ${hLocked}`);

    // Unlock aspect and set an independent height.
    await page.click('#img-custom-btn');
    await page.click('#size-mode-px');
    await page.locator('#size-lock').uncheck();
    await page.locator('#size-w-input').fill('300');
    await page.locator('#size-h-input').fill('220');
    await page.click('#size-apply');
    assert.equal(await imgLoc.evaluate((el) => el.style.width), '300px');
    assert.equal(await imgLoc.evaluate((el) => el.style.height), '220px');

    // Custom size item is checked in the context menu, presets not checked.
    await imgLoc.click({ button: 'right' });
    await page.waitForSelector('#context-menu:not([hidden])');
    const customChecked = await page.locator('#context-menu .menu-item', { hasText: '自定义尺寸' }).evaluate((el) => !!el.querySelector('.menu-check'));
    assert.equal(customChecked, true);
    await page.keyboard.press('Escape');

    // Preset resets custom width/height and persists via sanitizer.
    await page.locator('#image-toolbar .img-size-btn[data-size="l"]').click();
    assert.equal(await imgLoc.evaluate((el) => el.style.width), '');
    assert.equal(await imgLoc.evaluate((el) => el.getAttribute('data-size')), 'l');

    // Sanitizer survives round-trip with an independent height on width+height.
    await page.click('#img-custom-btn');
    await page.click('#size-mode-px');
    await page.locator('#size-lock').uncheck();
    await page.locator('#size-w-input').fill('480');
    await page.locator('#size-h-input').fill('260');
    await page.click('#size-apply');
    assert.equal(await imgLoc.evaluate((el) => el.getAttribute('style') && el.style.width), '480px');
    await page.keyboard.press('Escape'); // clear image selection

    // Export HTML embeds base64 crop/size styles.
    const outHtml = path.join(DATA_ROOT, 'custom-size-export.html');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, outHtml);
    await page.click('#menu-toggle');
    await page.locator('#popover-menu .menu-item', { hasText: '导出为 HTML' }).click();
    await page.waitForFunction(() => document.getElementById('toast').textContent.includes('已导出为 HTML'));
    const exported = fs.readFileSync(outHtml, 'utf8');
    assert.ok(exported.includes('width: 480px') && exported.includes('height: 260px'), 'export keeps custom size style');

    // ------------------------------------------------------------------
    console.log('== 4. Crop workspace: ratios, drag handles, cancel & apply');
    // Re-select the image; open crop and cancel without changes first.
    await imgLoc.click();
    const originalSrc = await imgLoc.getAttribute('src');
    await page.click('#img-crop-btn');
    await page.waitForSelector('#crop-root:not([hidden])');
    assert.ok(await page.locator('#crop-info').textContent().then((t) => t.includes('1280 × 720')));

    // Cancel keeps original untouched.
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#crop-root').isVisible(), false);
    assert.equal(await imgLoc.getAttribute('src'), originalSrc);

    // Reopen, pick 1:1 ratio, screenshot, then apply crop.
    await imgLoc.click();
    await page.click('#img-crop-btn');
    await page.waitForSelector('#crop-root:not([hidden])');
    await page.click('.crop-ratio[data-ratio="1:1"]');
    await page.waitForTimeout(80);
    const cb1 = await page.locator('#crop-box').boundingBox();
    assert.ok(Math.abs(cb1.width - cb1.height) < 2.5, `1:1 crop box should be square, got ${cb1.width}x${cb1.height}`);

    // Drag the west handle further inward to shrink; ratio stays locked.
    await dragHandle('w', cb1.width * 0.18, 0);
    const cb2 = await page.locator('#crop-box').boundingBox();
    assert.ok(Math.abs(cb2.width - cb2.height) < 3, `after drag with 1:1 lock still square, got ${cb2.width}x${cb2.height}`);
    assert.ok(cb2.width < cb1.width - 20, 'dragging handle shrinks the crop box');
    await shot('20-crop-workspace-light.png');

    await page.click('#crop-apply');
    await page.waitForFunction(() => document.getElementById('crop-root').hidden === true, null, { timeout: 10000 });
    await page.waitForFunction(() => {
      const img = document.querySelector('#editor img');
      return img && img.complete && img.naturalWidth > 0;
    });
    await page.waitForTimeout(150);
    const newInfo = await imgLoc.evaluate((el) => ({ src: el.getAttribute('src'), w: el.naturalWidth, h: el.naturalHeight, heightCss: el.style.height }));
    assert.notEqual(newInfo.src, originalSrc, 'crop replaces image with a new file reference');
    assert.ok(Math.abs(newInfo.w - newInfo.h) <= 2, `cropped pixels are square, got ${newInfo.w}x${newInfo.h}`);
    assert.ok(newInfo.w < 1280 && newInfo.h < 720, `cropped image smaller than original, got ${newInfo.w}x${newInfo.h}`);
    assert.equal(newInfo.heightCss, '', 'custom height cleared after crop to avoid distortion');
    // Original file is preserved alongside the new cropped file.
    const imgsDir = path.join(DATA_ROOT, 'data', 'images');
    const imgFiles = fs.readdirSync(imgsDir).filter((f) => /\.(png|jpg)$/i.test(f));
    assert.ok(imgFiles.length >= 2, `original and cropped files both on disk, got ${imgFiles.length}`);
    await page.keyboard.press('Escape'); // clear selection toolbar for clean screenshot
    await shot('21-after-crop-light.png');

    // Cropping after custom width keeps the custom width and updates natural size.
    await imgLoc.click();
    await page.click('#img-custom-btn');
    await page.click('#size-mode-percent');
    await page.locator('#size-pct-input').fill('60');
    await page.locator('#size-pct-input').dispatchEvent('change');
    await page.click('#size-apply');
    assert.equal(await imgLoc.evaluate((el) => el.style.width), '60%');

    // Set page zoom & font size and persist everything to disk.
    await page.evaluate(() => window.__shijian.flush());
    await page.click('#font-btn');
    await page.locator('#font-input').fill('19');
    await page.keyboard.press('Escape'); // close popover
    await page.click('#page-zoom-in'); // 100% -> 110%
    await page.evaluate(() => window.__shijian.flush());
    await sleep(300);

    // ------------------------------------------------------------------
    console.log('== 5. Restart restores page zoom, font size, crop and custom width');
    await stop();
    await launch();
    page.on('pageerror', (e) => errors.push(e.message));
    assert.equal(await zoomLabel(), '110%', 'page zoom restored from settings');
    await sleep(150);
    assert.ok(Math.abs((await wcZoom()) - 1.1) < 0.02, 'native zoom factor restored');
    assert.equal(await fontPx(), '19px');
    assert.equal(await page.locator('#font-btn-value').textContent(), '19');

    const persisted = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.equal(persisted.settings.pageZoom, 1.1);
    assert.equal(persisted.settings.fontSize, 19);

    const restoredImg = await page.locator('#editor img').first().evaluate(async (el) => {
      if (!el.complete) await new Promise((r) => { el.onload = r; });
      return { w: el.naturalWidth, h: el.naturalHeight, cssW: el.style.width };
    });
    assert.equal(restoredImg.cssW, '60%');
    assert.equal(restoredImg.w, newInfo.w, 'cropped image pixels survive restart');
    assert.equal(restoredImg.h, newInfo.h);
    await shot('23-restart-zoom-font.png');

    // Reset zoom cleanly and close with a flush (verifies close handshake with non-100% zoom).
    await page.keyboard.press('Control+0');
    await sleep(150);
    assert.equal(await zoomLabel(), '100%');
    assert.deepEqual(errors, [], 'no console or page errors during feature tests');

    await stop();
    fs.rmSync(DATA_ROOT, { recursive: true, force: true });
    console.log('\nALL PAGE ZOOM / FONT SIZE / IMAGE TOOLS CHECKS PASSED');
  } catch (err) {
    console.error('SETTINGS TEST FAILED:', err);
    try {
      if (page) await shot('zz-settings-failure.png');
    } catch {
      /* ignore */
    }
    await stop();
    process.exitCode = 1;
  }
})();
