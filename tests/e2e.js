'use strict';

/**
 * End-to-end test for 拾笺笔记.
 * Drives the real Electron app with Playwright: notes, clipboard image paste,
 * resize, formatting, find/replace, themes, rename, drag-drop, export/import,
 * delete confirmation, close-handshake persistence and backup recovery.
 */
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const ROOT = path.resolve(__dirname, '..');
const FIXTURE = path.join(__dirname, 'fixtures', 'demo-shot.png');
const SHOTS = path.join(__dirname, 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

const DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'shijian-e2e-'));
const DATA_DIR = path.join(DATA_ROOT, 'data');
const ENV = { ...process.env, SHIJIAN_DATA_DIR: DATA_ROOT, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' };

let app = null;
let page = null;
let consoleErrors = [];

const log = (...args) => console.log(...args);

function readNotes() {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'notes.json'), 'utf8'));
}

async function waitSaved() {
  await page.waitForFunction(() => window.__shijian && !document.getElementById('save-state').classList.contains('saving'), null, { timeout: 6000 });
  await page.waitForTimeout(80);
}

async function launch() {
  consoleErrors = [];
  app = await electron.launch({ args: ['.'], cwd: ROOT, env: ENV });
  page = await app.firstWindow();
  page.on('pageerror', (e) => {
    consoleErrors.push(`pageerror: ${e.message}`);
    console.log('[pageerror]', e.message);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') {
      consoleErrors.push(`console: ${m.text()}`);
      console.log('[console.error]', m.text());
    }
  });
  await page.waitForFunction(() => window.__shijianReady === true, null, { timeout: 15000 });
  await page.waitForTimeout(150);
}

async function shot(name) {
  await page.screenshot({ path: path.join(SHOTS, name) });
}

async function writeClipboardImage() {
  const bytes = Array.from(fs.readFileSync(FIXTURE));
  await app.evaluate(async ({ clipboard, ClipboardItem }, data) => {
    const blob = new Blob([new Uint8Array(data)], { type: 'image/png' });
    await clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  }, bytes);
}

async function writeClipboardText(text) {
  await app.evaluate(async ({ clipboard }, value) => {
    await clipboard.writeText(value);
  }, text);
}

async function activeTitle() {
  return (await page.locator('.tab.active .tab-title').textContent()).trim();
}

async function editorText() {
  return page.evaluate(() => document.getElementById('editor').innerText);
}

async function clickMenuItem(label) {
  await page.click('#menu-toggle');
  await page.locator('#popover-menu .menu-item', { hasText: label }).first().click();
}

(async () => {
  try {
    // ---------------------------------------------------------------------
    log('== 1. First launch & welcome state');
    await launch();
    assert.equal(await page.title(), '欢迎使用拾笺 · 拾笺笔记');
    assert.equal(await page.locator('.tab').count(), 1);
    assert.equal(await activeTitle(), '欢迎使用拾笺');
    assert.equal(await page.locator('#editor h2').first().textContent(), '欢迎使用拾笺');
    assert.equal(await page.locator('#placeholder').evaluate((el) => el.classList.contains('visible')), false);
    assert.ok(fs.existsSync(path.join(DATA_DIR, 'notes.json')), 'notes.json should be created');
    let disk = readNotes();
    assert.equal(disk.notes.length, 1);
    assert.equal(disk.settings.theme, null);
    await shot('01-welcome-light.png');

    // ---------------------------------------------------------------------
    log('== 2. New note, typing and auto title');
    await page.click('#new-tab-btn');
    assert.equal(await page.locator('.tab').count(), 2);
    assert.equal(await activeTitle(), '未命名笔记');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'editor');
    assert.equal(await page.locator('#placeholder').evaluate((el) => el.classList.contains('visible')), true);
    await page.keyboard.type('项目周报');
    await page.keyboard.press('Enter');
    await page.keyboard.type('本周完成了界面设计与核心功能，下面是一张测试截图：');
    await page.keyboard.press('Enter');
    await page.keyboard.type('第一行：记录想法');
    assert.equal(await activeTitle(), '项目周报');
    assert.equal(await page.locator('#placeholder').evaluate((el) => el.classList.contains('visible')), false);
    assert.match(await page.locator('#stat-words').textContent(), /字数 [1-9]\d*/);
    assert.equal((await page.locator('#stat-images').textContent()).trim(), '图片 0');

    // ---------------------------------------------------------------------
    log('== 3. Paste a screenshot from the clipboard');
    await writeClipboardImage();
    await page.keyboard.press('Control+V');
    await page.waitForFunction(() => {
      const img = document.querySelector('#editor img');
      return img && img.complete && img.naturalWidth > 0;
    }, null, { timeout: 8000 });
    const imgInfo = await page.evaluate(() => {
      const img = document.querySelector('#editor img');
      return {
        src: img.getAttribute('src'),
        parentId: img.parentElement.id,
        nextTag: img.nextElementSibling && img.nextElementSibling.tagName,
        html: document.getElementById('editor').innerHTML,
        imgCount: document.querySelectorAll('#editor img').length,
        widths: [img.naturalWidth, img.getBoundingClientRect().width],
      };
    });
    assert.match(imgInfo.src, /^noteimg:\/\/img\/[a-f0-9-]+\.png$/);
    assert.equal(imgInfo.parentId, 'editor', 'image must be a block-level child, not inside a paragraph');
    assert.equal(imgInfo.nextTag, 'P', 'a paragraph for continued typing follows the image');
    assert.ok(!imgInfo.html.includes('data:image'), 'no base64 image data in the note DOM');
    assert.equal(imgInfo.imgCount, 1);
    assert.equal(imgInfo.widths[0], 1280);
    assert.ok(imgInfo.widths[1] > 400);
    const savedImg = imgInfo.src.split('/').pop();
    assert.ok(fs.existsSync(path.join(DATA_DIR, 'images', savedImg)), 'image file stored on disk');
    assert.equal(await page.locator('#image-toolbar').isVisible(), true, 'image toolbar appears after paste');
    assert.equal(await page.locator('#image-toolbar .img-size-btn[data-size="auto"]').evaluate((el) => el.classList.contains('active')), true);

    await page.keyboard.type('截图说明：这是粘贴进来的测试图片。');
    await page.keyboard.press('Enter');
    await page.keyboard.type('第二段：继续记录，不需要分页。');
    assert.equal(await activeTitle(), '项目周报');
    assert.equal(await page.locator('#image-toolbar').isVisible(), false, 'typing dismisses the image toolbar');
    await page.waitForFunction(() => window.__shijian.getState().notes[1].content.includes('继续记录'));
    await waitSaved();
    disk = readNotes();
    assert.ok(disk.notes[1].content.includes('noteimg://img/'), 'disk content references stored image');
    assert.ok(!disk.notes[1].content.includes('data:image'));
    assert.ok(fs.existsSync(path.join(DATA_DIR, 'images', savedImg)));
    await shot('02-note-light.png');

    // ---------------------------------------------------------------------
    log('== 4. Image selection & size presets');
    await page.locator('#editor img').click();
    assert.equal(await page.locator('#image-toolbar').isVisible(), true);
    const ratioFor = async (size) => {
      await page.locator(`#image-toolbar .img-size-btn[data-size="${size}"]`).click();
      await page.waitForTimeout(120);
      return page.evaluate(() => {
        const img = document.querySelector('#editor img');
        const ed = document.getElementById('editor');
        const style = getComputedStyle(ed);
        const contentWidth = ed.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        return { size: img.dataset.size || null, ratio: img.getBoundingClientRect().width / contentWidth, active: document.querySelector('#image-toolbar .img-size-btn.active')?.dataset.size };
      });
    };
    let r = await ratioFor('m');
    assert.equal(r.size, 'm');
    assert.equal(r.active, 'm');
    assert.ok(r.ratio > 0.58 && r.ratio < 0.66, `medium width ratio was ${r.ratio}`);
    r = await ratioFor('s');
    assert.equal(r.active, 's');
    assert.ok(r.ratio > 0.34 && r.ratio < 0.42, `small width ratio was ${r.ratio}`);
    await shot('03-image-toolbar.png');
    r = await ratioFor('l');
    assert.ok(r.ratio > 0.95, `large width ratio was ${r.ratio}`);
    r = await ratioFor('auto');
    assert.equal(r.size, null);
    assert.equal(r.active, 'auto');
    assert.ok(r.ratio > 0.9, 'original width fits the column for a 1280px screenshot');

    // ---------------------------------------------------------------------
    log('== 5. Formatting toolbar, undo/redo and plain text paste');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    const dbg = async (label) => console.log('   [fmt]', label, await page.evaluate(() => ({ b: document.queryCommandState('bold'), i: document.queryCommandState('italic'), active: document.activeElement.id, boldCls: document.querySelector('[data-cmd="bold"]').className, tail: document.getElementById('editor').innerHTML.slice(-160) })));
    await page.click('[data-cmd="bold"]');
    await dbg('bold clicked on');
    await page.keyboard.type('加粗片段');
    await dbg('bold text typed');
    await page.click('[data-cmd="bold"]');
    await dbg('bold clicked off');
    let html = await page.evaluate(() => document.getElementById('editor').innerHTML);
    assert.match(html, /<(b|strong)>加粗片段<\/(b|strong)>/, 'bold formatting applied');
    await page.click('[data-cmd="italic"]');
    await dbg('italic clicked on');
    await page.keyboard.type('斜体片段');
    await dbg('italic text typed');
    await page.click('[data-cmd="italic"]');
    await dbg('italic clicked off');
    html = await page.evaluate(() => document.getElementById('editor').innerHTML);
    assert.match(html, /<(i|em)>斜体片段<\/(i|em)>/, 'italic formatting applied');

    await page.keyboard.press('Enter');
    await page.keyboard.type('待撤销文字');
    assert.ok((await editorText()).includes('待撤销文字'));
    await page.click('[data-cmd="undo"]');
    await page.waitForTimeout(150);
    assert.ok(!(await editorText()).includes('待撤销文字'), 'undo removes the just-typed text');
    await page.click('[data-cmd="redo"]');
    await page.waitForTimeout(150);
    assert.ok((await editorText()).includes('待撤销文字'), 'redo restores the text');

    await writeClipboardText('粘贴的纯文本');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Control+V');
    await page.waitForTimeout(150);
    assert.ok((await editorText()).includes('粘贴的纯文本'), 'plain text pasted via Ctrl+V');

    // ---------------------------------------------------------------------
    log('== 6. Find & replace');
    await page.keyboard.press('Control+F');
    await page.waitForSelector('#find-bar:not([hidden])');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'find-input');
    await page.locator('#find-input').fill('测试图片');
    await page.waitForTimeout(220);
    assert.equal((await page.locator('#find-count').textContent()).trim(), '1/1');
    let hl = await page.evaluate(() => ({ all: CSS.highlights.get('find-match')?.size || 0, cur: CSS.highlights.get('find-current')?.size || 0 }));
    assert.equal(hl.all, 1);
    assert.equal(hl.cur, 1);
    await shot('04-find-light.png');
    await page.click('#find-toggle-replace');
    assert.equal(await page.locator('#replace-row').isVisible(), true);
    await page.locator('#replace-input').fill('示例截图');
    await page.click('#replace-one');
    await page.waitForTimeout(250);
    let text = await editorText();
    assert.ok(text.includes('示例截图'), 'replacement inserted');
    assert.ok(!text.includes('测试图片'), 'old text replaced');
    assert.equal((await page.locator('#find-count').textContent()).trim(), '无结果');

    await page.locator('#find-input').fill('记录');
    await page.waitForTimeout(220);
    assert.equal((await page.locator('#find-count').textContent()).trim(), '1/2');
    await page.click('#find-next');
    assert.equal((await page.locator('#find-count').textContent()).trim(), '2/2');
    await page.click('#find-prev');
    assert.equal((await page.locator('#find-count').textContent()).trim(), '1/2');
    await page.locator('#replace-input').fill('笔记');
    await page.click('#replace-all');
    await page.waitForTimeout(300);
    text = await editorText();
    assert.ok(!text.includes('记录'), 'all matches replaced');
    assert.ok(text.includes('第一行：笔记想法'));
    assert.ok(text.includes('第二段：继续笔记'));
    assert.match(await page.locator('#toast').textContent(), /已替换 2 处/);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    assert.equal(await page.locator('#find-bar').isVisible(), false);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'editor');
    hl = await page.evaluate(() => ({ all: CSS.highlights.get('find-match')?.size || 0, cur: CSS.highlights.get('find-current')?.size || 0 }));
    assert.equal(hl.all, 0);
    assert.equal(hl.cur, 0);

    // ---------------------------------------------------------------------
    log('== 7. Light / dark theme');
    await page.click('#theme-toggle');
    await page.waitForTimeout(280);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    const darkBg = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg-paper').trim());
    assert.equal(darkBg, '#202320');
    await waitSaved();
    disk = readNotes();
    assert.equal(disk.settings.theme, 'dark');
    await page.evaluate(() => document.getElementById('editor-scroll').scrollTo(0, 0));
    await shot('05-note-dark.png');

    await page.click('#menu-toggle');
    await page.waitForSelector('#popover-menu:not([hidden])');
    await shot('06-menu-dark.png');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#popover-menu').isVisible(), false);

    await page.click('#theme-toggle');
    await page.waitForTimeout(250);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg-paper').trim()), '#fbfaf6');

    // ---------------------------------------------------------------------
    log('== 8. Rename a tab');
    await page.locator('.tab.active .tab-title').dblclick();
    await page.waitForSelector('.tab.active .tab-rename');
    await page.locator('.tab.active .tab-rename').fill('周报 · 第 48 周');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(120);
    assert.equal(await activeTitle(), '周报 · 第 48 周');
    assert.equal(await page.title(), '周报 · 第 48 周 · 拾笺笔记');
    await waitSaved();
    assert.equal(readNotes().notes[1].titleMode, 'manual');
    await page.keyboard.press('F2');
    await page.waitForSelector('.tab.active .tab-rename');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    assert.equal(await activeTitle(), '周报 · 第 48 周');

    // ---------------------------------------------------------------------
    log('== 9. More notes & tab switching');
    await page.click('#new-tab-btn');
    await page.keyboard.type('购物清单');
    await page.keyboard.press('Enter');
    await page.keyboard.type('牛奶');
    await page.keyboard.press('Enter');
    await page.keyboard.type('面包');
    await page.keyboard.press('Enter');
    await page.keyboard.type('鸡蛋');
    assert.equal(await activeTitle(), '购物清单');
    await page.click('#new-tab-btn');
    await page.keyboard.type('灵感速记');
    await page.keyboard.press('Enter');
    await page.keyboard.type('把突然想到的事情记下来。');
    assert.equal(await activeTitle(), '灵感速记');
    await waitSaved();
    assert.equal(await page.locator('.tab').count(), 4);

    await page.keyboard.press('Control+1');
    assert.equal(await activeTitle(), '欢迎使用拾笺');
    await page.keyboard.press('Control+Tab');
    assert.equal(await activeTitle(), '周报 · 第 48 周');
    assert.ok((await editorText()).includes('示例截图'));
    await page.keyboard.press('Control+Shift+Tab');
    assert.equal(await activeTitle(), '欢迎使用拾笺');
    // Click the report tab
    await page.locator('.tab', { hasText: '周报 · 第 48 周' }).click();
    assert.equal(await activeTitle(), '周报 · 第 48 周');
    await page.evaluate(() => document.getElementById('editor-scroll').scrollTo(0, 0));
    await page.waitForTimeout(100);
    await shot('07-three-tabs-light.png');

    // ---------------------------------------------------------------------
    log('== 10. Delete note with confirmation');
    await page.locator('.tab', { hasText: '购物清单' }).click();
    assert.equal(await activeTitle(), '购物清单');
    await page.locator('.tab.active .tab-close').click();
    await page.waitForSelector('#modal-root:not([hidden])');
    assert.match(await page.locator('#modal-title').textContent(), /删除「购物清单」/);
    await shot('08-delete-modal-light.png');
    await page.locator('#modal-actions .btn', { hasText: '取消' }).click();
    await page.waitForTimeout(120);
    assert.equal(await page.locator('.tab').count(), 4, 'cancel keeps the note');
    await page.locator('.tab.active .tab-close').click();
    await page.waitForSelector('#modal-root:not([hidden])');
    await page.locator('#modal-actions .btn.danger').click();
    await page.waitForTimeout(250);
    assert.equal(await page.locator('.tab').count(), 3);
    assert.equal(await activeTitle(), '灵感速记', 'next tab becomes active after deleting');
    assert.ok(!(await page.locator('.tab-title').allTextContents()).includes('购物清单'));

    // ---------------------------------------------------------------------
    log('== 11. Drag & drop image, image context menu delete');
    await page.locator('.tab', { hasText: '周报 · 第 48 周' }).click();
    const bytes = Array.from(fs.readFileSync(FIXTURE));
    await page.evaluate((data) => {
      const file = new File([new Uint8Array(data)], 'drop.png', { type: 'image/png' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const ed = document.getElementById('editor');
      const rect = ed.getBoundingClientRect();
      const ev = new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
        clientX: rect.left + 120,
        clientY: rect.top + 60,
      });
      ed.dispatchEvent(ev);
      window.__dropEventSeen = ev.defaultPrevented;
    }, bytes);
    await page.waitForFunction(() => document.querySelectorAll('#editor img').length === 2, null, { timeout: 8000 });
    await page.waitForFunction(() => Array.from(document.querySelectorAll('#editor img')).every((i) => i.complete && i.naturalWidth > 0));
    // Right-click the second image and delete it via the context menu
    await page.locator('#editor img').nth(1).scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await page.locator('#editor img').nth(1).click({ button: 'right' });
    await page.waitForSelector('#context-menu:not([hidden])');
    const menuLabels = await page.locator('#context-menu .menu-item .menu-label').allTextContents();
    assert.deepEqual(menuLabels, ['小图（38%）', '中图（62%）', '大图（100%）', '原始大小', '自定义尺寸…', '裁剪图片…', '删除图片']);
    await shot('09-image-context-menu-light.png');
    await page.locator('#context-menu .menu-item', { hasText: '删除图片' }).click();
    await page.waitForFunction(() => document.querySelectorAll('#editor img').length === 1);
    assert.equal(await page.locator('#editor img').count(), 1);
    assert.equal((await page.locator('#stat-images').textContent()).trim(), '图片 1');

    // ---------------------------------------------------------------------
    log('== 12. Export HTML / TXT with stubbed save dialog');
    const outHtml = path.join(DATA_ROOT, 'export-test.html');
    const outTxt = path.join(DATA_ROOT, 'export-test.txt');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, outHtml);
    await clickMenuItem('导出为 HTML');
    await page.waitForFunction(() => document.getElementById('toast').textContent.includes('已导出为 HTML'));
    const htmlOut = fs.readFileSync(outHtml, 'utf8');
    assert.ok(htmlOut.includes('示例截图'), 'export contains note text');
    assert.ok(htmlOut.includes('data:image/png;base64,'), 'export embeds image as data URL');
    assert.ok(!htmlOut.includes('noteimg://'), 'export has no app-internal image URLs');
    assert.ok(htmlOut.includes('周报 · 第 48 周'));

    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, outTxt);
    await clickMenuItem('导出为纯文本');
    await page.waitForFunction(() => document.getElementById('toast').textContent.includes('已导出为纯文本'));
    const txtOut = fs.readFileSync(outTxt, 'utf8');
    assert.ok(txtOut.includes('第二段：继续笔记'), 'txt export contains text');
    assert.ok(txtOut.includes('［图片］'), 'txt export marks image position');
    assert.ok(!txtOut.includes('<p>'), 'txt export has no HTML tags');

    // ---------------------------------------------------------------------
    log('== 13. Import a text file with stubbed open dialog');
    const importPath = path.join(DATA_ROOT, '导入测试.txt');
    fs.writeFileSync(importPath, '导入第一行\n导入第二行\n\n导入第四行', 'utf8');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
    }, importPath);
    await clickMenuItem('导入文本');
    await page.waitForFunction(() => Array.from(document.querySelectorAll('.tab-title')).some((t) => t.textContent === '导入测试'));
    assert.equal(await activeTitle(), '导入测试');
    text = await editorText();
    assert.ok(text.includes('导入第一行') && text.includes('导入第二行') && text.includes('导入第四行'));
    assert.equal(await page.locator('.tab').count(), 4);
    assert.equal((await page.locator('#stat-images').textContent()).trim(), '图片 0');
    assert.equal(await page.locator('#editor img').count(), 0);

    // ---------------------------------------------------------------------
    log('== 14. Shortcuts modal');
    await clickMenuItem('键盘快捷键');
    await page.waitForSelector('#modal-root:not([hidden]) .modal.wide');
    assert.ok((await page.locator('#modal kbd').count()) >= 12);
    await shot('10-shortcuts-light.png');
    await page.locator('#modal-actions .btn.primary').click();
    await page.waitForTimeout(120);
    assert.equal(await page.locator('#modal-root').isVisible(), false);

    // ---------------------------------------------------------------------
    log('== 15. Tab overflow with many notes');
    for (let i = 1; i <= 8; i += 1) {
      await page.click('#new-tab-btn');
      await page.keyboard.type(`临时笔记 ${i}`);
      if (i < 8) await page.keyboard.press('Enter');
      await page.waitForTimeout(40);
    }
    assert.equal(await page.locator('.tab').count(), 12);
    const overflow = await page.evaluate(() => {
      const vp = document.getElementById('tabs-viewport');
      const active = document.querySelector('.tab.active');
      const v = vp.getBoundingClientRect();
      const a = active.getBoundingClientRect();
      return { scrollWidth: vp.scrollWidth, clientWidth: vp.clientWidth, visible: a.left >= v.left - 1 && a.right <= v.right + 1, newTabLeft: document.getElementById('new-tab-btn').getBoundingClientRect().left, vpRight: v.right };
    });
    assert.ok(overflow.scrollWidth > overflow.clientWidth, 'tab strip scrolls horizontally when full');
    assert.ok(overflow.visible, 'active tab scrolled into view');
    await shot('11-many-tabs.png');

    // ---------------------------------------------------------------------
    log('== 16. Close handshake flushes the last keystrokes; persistence across restart');
    await page.locator('.tab', { hasText: '周报 · 第 48 周' }).click();
    assert.equal(await activeTitle(), '周报 · 第 48 周');
    console.log('   [theme-before]', await page.evaluate(() => ({ dom: document.documentElement.dataset.theme, setting: window.__shijian.getState().settings.theme })));
    if ((await page.evaluate(() => document.documentElement.dataset.theme)) === 'light') {
      await page.click('#theme-toggle');
      await page.waitForTimeout(200);
    }
    console.log('   [theme-after-click]', await page.evaluate(() => ({ dom: document.documentElement.dataset.theme, setting: window.__shijian.getState().settings.theme })));
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('关闭前最后一段，验证自动保存。');
    console.log('   [theme-preclose]', await page.evaluate(() => ({ dom: document.documentElement.dataset.theme, setting: window.__shijian.getState().settings.theme, title: document.title })));
    // Close immediately: the window's close handler must flush before quitting.
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].close();
    });
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('app did not close within 8s')), 8000);
      app.once('close', () => {
        clearTimeout(t);
        resolve();
      });
    });
    app = null;
    page = null;
    const closedState = readNotes();
    const report = closedState.notes.find((n) => n.title === '周报 · 第 48 周');
    assert.ok(report, 'report note present on disk after close');
    assert.ok(report.content.includes('关闭前最后一段，验证自动保存。'), 'last-moment typing was flushed on close');
    assert.equal(closedState.settings.theme, 'dark');
    assert.ok(closedState.notes.length === 12);

    await launch();
    assert.equal(await page.locator('.tab').count(), 12);
    assert.equal(await activeTitle(), '周报 · 第 48 周');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    const reopened = await page.evaluate(() => {
      const img = document.querySelector('#editor img');
      return {
        text: document.getElementById('editor').innerText,
        imgSrc: img && img.getAttribute('src'),
        imgOk: !!img && img.complete && img.naturalWidth === 1280,
        imgCount: document.querySelectorAll('#editor img').length,
      };
    });
    assert.ok(reopened.text.includes('关闭前最后一段，验证自动保存。'));
    assert.ok(reopened.text.includes('示例截图'));
    assert.equal(reopened.imgCount, 1);
    assert.match(reopened.imgSrc, /^noteimg:\/\/img\/[a-f0-9-]+\.png$/);
    assert.equal(reopened.imgOk, true, 'stored image loads after restart');
    // Active tab still visible after restart with many tabs
    await page.evaluate(() => document.getElementById('editor-scroll').scrollTo(0, 0));
    await page.waitForTimeout(150);
    await shot('12-restart-dark.png');
    await page.click('#theme-toggle');
    await page.waitForTimeout(250);
    await shot('13-restart-light.png');
    await page.click('#theme-toggle');
    await page.waitForTimeout(200);

    log('== 17. Backup recovery when notes.json is damaged');
    // Make sure there is a valid backup first, then corrupt the live file.
    await page.waitForTimeout(500);
    assert.ok(fs.existsSync(path.join(DATA_DIR, 'notes.json.bak')));
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].close();
    });
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('app did not close within 8s')), 8000);
      app.once('close', () => {
        clearTimeout(t);
        resolve();
      });
    });
    app = null;
    page = null;
    fs.writeFileSync(path.join(DATA_DIR, 'notes.json'), '{ this is not valid json', 'utf8');
    await launch();
    assert.equal(await page.locator('#toast').isVisible(), true);
    assert.match(await page.locator('#toast').textContent(), /自动备份恢复/);
    const recoveredTabs = await page.locator('.tab').count();
    assert.ok(recoveredTabs >= 10, `expected recovered notes, got ${recoveredTabs}`);
    const recoveredDisk = readNotes();
    assert.ok(Array.isArray(recoveredDisk.notes) && recoveredDisk.notes.length >= 10, 'live file rewritten from backup');
    const corruptCopies = fs.readdirSync(DATA_DIR).filter((f) => f.startsWith('notes.corrupt-'));
    assert.ok(corruptCopies.length === 1, 'damaged file kept as a corrupt copy');
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SHOTS, '14-recovered.png') });

    assert.deepEqual(consoleErrors, [], `unexpected renderer errors: ${consoleErrors.join('\n')}`);
    if (app) await app.close();
    log('\nALL E2E CHECKS PASSED');
    log('data root:', DATA_ROOT);
    log('screenshots:', SHOTS);
  } catch (err) {
    console.error('\nE2E FAILED:', err && err.stack ? err.stack : err);
    if (page) {
      try {
        await page.screenshot({ path: path.join(SHOTS, 'zz-failure.png') });
        console.error('failure state:', await page.evaluate(() => ({
          title: document.title,
          tabs: Array.from(document.querySelectorAll('.tab-title')).map((t) => t.textContent),
          active: document.activeElement && (document.activeElement.id || document.activeElement.tagName),
          modal: !document.getElementById('modal-root').hidden,
          toast: document.getElementById('toast').textContent,
          editor: (document.getElementById('editor')?.innerHTML || '').slice(0, 500),
        })).catch(() => null));
      } catch {
        /* ignore */
      }
    }
    if (app) {
      try {
        await app.close();
      } catch {
        /* ignore */
      }
    }
    process.exitCode = 1;
  }
})();
