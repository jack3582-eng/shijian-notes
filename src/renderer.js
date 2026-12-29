'use strict';

(() => {
  // =========================================================================
  // Constants & state
  // =========================================================================
  const api = window.api;
  const DEFAULT_FONT = 17;
  const MIN_FONT = 12;
  const MAX_FONT = 32;
  const FONT_STEPS = [12, 13, 14, 15, 16, 17, 18, 19, 20, 22, 24, 26, 28, 30, 32];
  const DEFAULT_PAGE_ZOOM = 1;
  const MIN_PAGE_ZOOM = 0.8;
  const MAX_PAGE_ZOOM = 1.5;
  const PAGE_ZOOM_STEPS = [0.8, 0.9, 1, 1.1, 1.25, 1.5];
  const MAX_IMAGE_BYTES = 40 * 1024 * 1024;
  const IMG_SRC_RE = /^noteimg:\/\/img\/([a-f0-9-]{8,64}\.(?:png|jpe?g|gif|webp|bmp))$/i;

  const WELCOME_HTML =
    '<h2>欢迎使用拾笺</h2>' +
    '<p>一本可以放截图的笔记本。文字和图片顺着写下去，<b>连续不分页</b>。</p>' +
    '<p><b>粘贴截图</b>：按 <b>Win + Shift + S</b> 截图后，回到这里直接按 <b>Ctrl + V</b>，图片会接在当前段落下方；点击图片可以改大小、自定义尺寸、裁剪或删除。</p>' +
    '<p><b>多篇笔记</b>：点击顶部的 <b>＋</b> 新建，双击标签可以重命名；标签多了以后，把鼠标放在标签栏上滚动滚轮即可。</p>' +
    '<p><b>随手可用</b>：Ctrl + F 查找替换，Ctrl + Shift + I 插入图片，也可以把图片文件直接拖进来。</p>' +
    '<p>右下角缩放整个页面、调整正文字号，右上角切换浅色 / 深色。所有内容只保存在这台电脑上。</p>';

  const SHORTCUTS = [
    ['新建笔记', ['Ctrl', 'N']],
    ['插入图片', ['Ctrl', 'Shift', 'I']],
    ['粘贴截图 / 文字', ['Ctrl', 'V']],
    ['查找 / 替换', ['Ctrl', 'F']],
    ['重命名当前标签', ['F2']],
    ['切换标签', ['Ctrl', 'Tab']],
    ['按序号切换标签', ['Ctrl', '1…9']],
    ['导入文本文件', ['Ctrl', 'O']],
    ['立即保存', ['Ctrl', 'S']],
    ['打印当前笔记', ['Ctrl', 'P']],
    ['放大 / 缩小页面', ['Ctrl', '+ / −']],
    ['页面恢复 100%', ['Ctrl', '0']],
    ['放大 / 缩小字体', ['Ctrl', 'Alt', '+ / −']],
    ['字体恢复默认', ['Ctrl', 'Alt', '0']],
    ['撤销 / 重做', ['Ctrl', 'Z / Y']],
  ];

  let state = null;
  let editor = null;
  let savedRange = null;
  let selectedImage = null;
  let contextMenuOpenedAt = 0;
  let modalState = null;
  let sizeState = null;
  let cropState = null;
  let zoomWheelAccum = 0;
  let zoomWheelTimer = null;
  let findState = { open: false, replaceOpen: false, matches: [], current: -1, refreshTimer: null };
  let toastTimer = null;
  let toastHideTimer = null;

  let dirty = false;
  let saveTimer = null;
  let saveInFlight = null;
  let lastSaveErrorAt = 0;
  let lastSavedAt = 0;

  let dragDepth = 0;
  let closeRequested = false;

  // DOM refs (cached after DOMContentLoaded)
  const el = {};

  // =========================================================================
  // Small utilities
  // =========================================================================
  const uid = () =>
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

  function clampFont(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return DEFAULT_FONT;
    return Math.min(MAX_FONT, Math.max(MIN_FONT, Math.round(n * 2) / 2));
  }

  function formatFont(px) {
    return Number.isInteger(px) ? String(px) : px.toFixed(1);
  }

  function clampPageZoom(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return DEFAULT_PAGE_ZOOM;
    return Math.min(MAX_PAGE_ZOOM, Math.max(MIN_PAGE_ZOOM, Math.round(n * 100) / 100));
  }

  function cleanCssLength(value, { allowPercent, minPx, maxPx }) {
    const raw = String(value || '').trim().toLowerCase();
    if (!raw || raw === 'auto') return '';
    if (allowPercent && raw.endsWith('%')) {
      const n = parseFloat(raw.slice(0, -1));
      if (Number.isFinite(n) && n >= 1 && n <= 100 && /^\d{1,3}(\.\d+)?%$/.test(raw)) {
        return `${Math.round(n * 100) / 100}%`;
      }
      return '';
    }
    if (raw.endsWith('px')) {
      const n = parseFloat(raw.slice(0, -2));
      if (Number.isFinite(n) && n >= minPx && n <= maxPx && /^\d{1,4}(\.\d+)?px$/.test(raw)) {
        return `${Math.round(n * 10) / 10}px`;
      }
    }
    return '';
  }

  function pad2(n) {
    return n < 10 ? `0${n}` : String(n);
  }

  function formatClock(ts) {
    const d = new Date(ts);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function truncateChars(text, max) {
    const chars = Array.from(text);
    return chars.length > max ? `${chars.slice(0, max).join('')}…` : text;
  }

  function escapeHtml(text) {
    return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function systemTheme() {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function svgIcon(id, className = 'icon') {
    return `<svg class="${className}" aria-hidden="true"><use href="#${id}"/></svg>`;
  }

  // =========================================================================
  // HTML sanitising (never trust clipboard / stored HTML)
  // =========================================================================
  const ALLOWED_TAGS = new Set([
    'P', 'DIV', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE',
    'UL', 'OL', 'LI', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'IMG',
  ]);
  const DROP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'IFRAME', 'FRAME', 'OBJECT', 'EMBED', 'LINK', 'META', 'TEMPLATE',
    'NOSCRIPT', 'SVG', 'MATH', 'FORM', 'INPUT', 'BUTTON', 'TEXTAREA', 'SELECT', 'VIDEO',
    'AUDIO', 'CANVAS', 'SOURCE', 'HEAD', 'TITLE',
  ]);

  function cleanNode(node) {
    if (node.nodeType === Node.TEXT_NODE) return escapeHtml(node.nodeValue || '');
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const tag = node.tagName;
    if (DROP_TAGS.has(tag)) return '';
    if (tag === 'IMG') {
      const match = IMG_SRC_RE.exec(node.getAttribute('src') || '');
      if (!match) return '';
      const w = cleanCssLength(node.style && node.style.width, { allowPercent: true, minPx: 20, maxPx: 8000 });
      const h = cleanCssLength(node.style && node.style.height, { allowPercent: false, minPx: 10, maxPx: 8000 });
      if (w) {
        return `<img src="noteimg://img/${match[1]}" style="width: ${w}; height: ${h || 'auto'};" draggable="false">`;
      }
      const size = node.getAttribute('data-size');
      const sizeAttr = size === 's' || size === 'm' || size === 'l' ? ` data-size="${size}"` : '';
      const styleAttr = h ? ` style="height: ${h};"` : '';
      return `<img src="noteimg://img/${match[1]}"${sizeAttr}${styleAttr} draggable="false">`;
    }
    const inner = Array.from(node.childNodes).map(cleanNode).join('');
    if (!ALLOWED_TAGS.has(tag)) return inner;
    const lower = tag.toLowerCase();
    if (lower === 'br') return '<br>';
    return `<${lower}>${inner}</${lower}>`;
  }

  /** Sanitised fragment for pasting into the editor. May be empty. */
  function sanitizeFragment(html) {
    if (!html) return '';
    try {
      const tpl = document.createElement('template');
      tpl.innerHTML = String(html);
      return Array.from(tpl.content.childNodes).map(cleanNode).join('');
    } catch {
      return '';
    }
  }

  function fragmentHasContent(cleaned) {
    if (!cleaned) return false;
    if (/<img\b/i.test(cleaned)) return true;
    return cleaned.replace(/<[^>]*>/g, '').replace(/&nbsp;|\u00a0/g, ' ').trim().length > 0;
  }

  function hasBlockElement(cleaned) {
    return /<(p|div|ul|ol|li|h[1-3]|blockquote|img)\b/i.test(cleaned);
  }

  /** Full note HTML, guaranteed to be safe and structurally usable. */
  function sanitizeHtml(html) {
    const cleaned = sanitizeFragment(html);
    if (!fragmentHasContent(cleaned)) return '<p><br></p>';
    if (!hasBlockElement(cleaned)) return `<p>${cleaned}</p>`;
    return cleaned;
  }

  function textToHtml(text) {
    const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
    return lines
      .map((line) => {
        if (line === '') return '<p><br></p>';
        const safe = escapeHtml(line)
          .replace(/\t/g, '    ')
          .replace(/ {2,}/g, (m) => '&nbsp;'.repeat(m.length))
          .replace(/^ /, '&nbsp;');
        return `<p>${safe}</p>`;
      })
      .join('');
  }

  function isEditorEmpty() {
    return !(editor.innerText || '').trim() && !editor.querySelector('img');
  }

  function isNoteEmpty(note) {
    if (!note || !note.content) return true;
    const div = document.createElement('div');
    div.innerHTML = sanitizeHtml(note.content);
    return !(div.textContent || '').trim() && !div.querySelector('img');
  }

  // =========================================================================
  // State normalisation & notes
  // =========================================================================
  function makeBlankNote() {
    const now = Date.now();
    return {
      id: uid(),
      title: '未命名笔记',
      titleMode: 'auto',
      content: '<p><br></p>',
      createdAt: now,
      updatedAt: now,
    };
  }

  function makeWelcomeNote() {
    const now = Date.now();
    return {
      id: uid(),
      title: '欢迎使用拾笺',
      titleMode: 'manual',
      content: sanitizeHtml(WELCOME_HTML),
      createdAt: now,
      updatedAt: now,
    };
  }

  function normalizeState(raw) {
    const notes = [];
    const seen = new Set();
    if (raw && Array.isArray(raw.notes)) {
      for (const n of raw.notes) {
        if (!n || typeof n !== 'object') continue;
        let id = typeof n.id === 'string' ? n.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) : '';
        if (!id || seen.has(id)) id = uid();
        seen.add(id);
        const title = (typeof n.title === 'string' && n.title.trim() ? n.title.trim() : '未命名笔记').slice(0, 60);
        notes.push({
          id,
          title,
          titleMode: n.titleMode === 'manual' ? 'manual' : 'auto',
          content: sanitizeHtml(typeof n.content === 'string' ? n.content : ''),
          createdAt: Number.isFinite(n.createdAt) ? n.createdAt : Date.now(),
          updatedAt: Number.isFinite(n.updatedAt) ? n.updatedAt : Date.now(),
        });
      }
    }
    if (!notes.length) notes.push(makeWelcomeNote());

    const rawSettings = raw && raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
    const settings = {
      theme: rawSettings.theme === 'light' || rawSettings.theme === 'dark' ? rawSettings.theme : null,
      fontSize: clampFont(rawSettings.fontSize),
      pageZoom: clampPageZoom(rawSettings.pageZoom),
    };
    const activeNoteId = notes.some((n) => n.id === raw?.activeNoteId) ? raw.activeNoteId : notes[0].id;
    return { version: 1, notes, activeNoteId, settings };
  }

  function getActiveNote() {
    return state ? state.notes.find((n) => n.id === state.activeNoteId) || null : null;
  }

  function findNote(id) {
    return state ? state.notes.find((n) => n.id === id) || null : null;
  }

  function titleFromRenderedText(text, hasImage) {
    const lines = String(text || '').replace(/\r/g, '').split('\n');
    const first = lines.map((line) => line.replace(/\u00a0/g, ' ').trim()).find(Boolean) || '';
    if (first) return truncateChars(first.replace(/\s+/g, ' '), 18);
    return hasImage ? '图片笔记' : '未命名笔记';
  }

  function deriveTitleFromEditor() {
    return titleFromRenderedText(editor.innerText || '', !!editor.querySelector('img'));
  }

  function deriveTitleFromHtml(html) {
    const tmp = document.createElement('div');
    tmp.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;visibility:hidden;pointer-events:none;';
    tmp.innerHTML = sanitizeHtml(html);
    document.body.appendChild(tmp);
    const title = titleFromRenderedText(tmp.innerText || '', !!tmp.querySelector('img'));
    tmp.remove();
    return title;
  }

  // =========================================================================
  // Saving
  // =========================================================================
  function setSaveStatus(kind, text) {
    el.saveState.classList.toggle('saving', kind === 'saving');
    el.saveState.classList.toggle('error', kind === 'error');
    el.saveText.textContent = text;
    el.saveState.title = kind === 'error' ? '点击重试保存' : '';
  }

  function snapshotState() {
    return {
      version: 1,
      notes: state.notes.map((n) => ({ ...n })),
      activeNoteId: state.activeNoteId,
      settings: { ...state.settings },
    };
  }

  function scheduleSave(delay = 320) {
    if (!state) return;
    dirty = true;
    if (saveTimer) clearTimeout(saveTimer);
    setSaveStatus('saving', '保存中…');
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void flushSave();
    }, delay);
  }

  async function flushSave(opts = {}) {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (opts.force) {
      syncActiveNoteFromEditor({ save: false });
      dirty = true;
    }
    if (saveInFlight) {
      await saveInFlight;
      if (dirty) return flushSave();
      return { ok: !el.saveState.classList.contains('error') };
    }
    if (!dirty) return { ok: true };

    dirty = false;
    const snapshot = snapshotState();
    setSaveStatus('saving', '保存中…');

    saveInFlight = (async () => {
      let res;
      try {
        res = await api.saveState(snapshot);
      } catch (err) {
        res = { ok: false, error: err && err.message ? err.message : String(err) };
      }
      if (res && res.ok) {
        lastSavedAt = res.savedAt || Date.now();
        if (!dirty) setSaveStatus('saved', `已保存 ${formatClock(lastSavedAt)}`);
        return { ok: true };
      }
      dirty = true;
      setSaveStatus('error', '保存失败 · 点击重试');
      const now = Date.now();
      if (now - lastSaveErrorAt > 3000) {
        lastSaveErrorAt = now;
        showToast(`保存失败：${(res && res.error) || '无法写入笔记数据'}`, 'error', 4500);
      }
      return { ok: false, error: (res && res.error) || '保存失败' };
    })();

    const result = await saveInFlight;
    saveInFlight = null;
    if (result.ok && dirty) return flushSave();
    return result;
  }

  async function manualSave() {
    const result = await flushSave({ force: true });
    if (result.ok) {
      setSaveStatus('saved', lastSavedAt ? `已保存 ${formatClock(lastSavedAt)}` : '已保存');
      showToast('已保存到本机');
    }
  }

  // =========================================================================
  // Theme, typography & page zoom
  // =========================================================================
  function applyTheme(theme, opts = {}) {
    const next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    el.themeIconUse.setAttribute('href', next === 'dark' ? '#i-sun' : '#i-moon');
    const tip = next === 'dark' ? '切换到浅色模式' : '切换到深色模式';
    el.themeToggle.title = tip;
    el.themeToggle.setAttribute('aria-label', tip);
    if (opts.persist && state) {
      state.settings.theme = next;
      scheduleSave(120);
    }
    api.setTheme(next).catch(() => {});
  }

  function applyFontSize(px, opts = {}) {
    const value = clampFont(px);
    document.documentElement.style.setProperty('--editor-font-size', `${value}px`);
    if (el.fontBtnValue) el.fontBtnValue.textContent = formatFont(value);
    if (state) {
      state.settings.fontSize = value;
      if (opts.persist !== false) scheduleSave(120);
    }
    updateFontPanel(opts);
  }

  function fontStep(direction) {
    if (!state) return;
    const current = state.settings.fontSize;
    let next;
    if (direction > 0) next = FONT_STEPS.find((v) => v > current + 0.001);
    else next = [...FONT_STEPS].reverse().find((v) => v < current - 0.001);
    if (next === undefined) next = direction > 0 ? MAX_FONT : MIN_FONT;
    applyFontSize(next);
  }

  function setFontSizeFromText(raw) {
    const n = Number(String(raw).trim());
    if (!Number.isFinite(n) || String(raw).trim() === '') return;
    applyFontSize(n, { fromInput: true });
  }

  function updateFontPanel(opts = {}) {
    if (!el.fontPopover || !state) return;
    const value = state.settings.fontSize || DEFAULT_FONT;
    const label = formatFont(value);
    if (!(opts.fromInput && document.activeElement === el.fontInput)) el.fontInput.value = label;
    el.fontSlider.value = String(value);
    el.fontPreview.style.fontSize = `${Math.min(value, 24)}px`;
    el.fontStepDown.disabled = value <= MIN_FONT;
    el.fontStepUp.disabled = value >= MAX_FONT;
    el.fontPresets.forEach((btn) => {
      btn.classList.toggle('active', Math.abs(Number(btn.dataset.font) - value) < 0.001);
    });
  }

  function positionFontPopover() {
    if (el.fontPopover.hidden) return;
    const btnRect = el.fontBtn.getBoundingClientRect();
    const w = el.fontPopover.offsetWidth || 268;
    const h = el.fontPopover.offsetHeight || 300;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, btnRect.right - w + 26));
    const top = Math.max(8, btnRect.top - h - 10);
    el.fontPopover.style.left = `${Math.round(left)}px`;
    el.fontPopover.style.top = `${Math.round(top)}px`;
  }

  function openFontPopover() {
    closeAllMenus();
    clearToast();
    clearSelectedImage();
    el.fontPopover.hidden = false;
    el.fontBtn.setAttribute('aria-expanded', 'true');
    updateFontPanel();
    positionFontPopover();
    el.fontInput.focus({ preventScroll: true });
    el.fontInput.select();
  }

  function closeFontPopover(opts = {}) {
    if (el.fontPopover.hidden) return;
    el.fontPopover.hidden = true;
    el.fontBtn.setAttribute('aria-expanded', 'false');
    if (opts.restoreFocus) {
      updateFontPanel();
      focusEditorKeepCaret();
    } else {
      updateFontPanel();
    }
  }

  function toggleFontPopover() {
    if (!el.fontPopover.hidden) closeFontPopover({ restoreFocus: true });
    else openFontPopover();
  }

  function applyPageZoom(z, opts = {}) {
    const value = clampPageZoom(z);
    document.documentElement.style.setProperty('--page-zoom', String(value));
    const pct = Math.round(value * 100);
    if (el.pageZoomValue) {
      el.pageZoomValue.textContent = `${pct}%`;
      el.pageZoomValue.title = `页面缩放 ${pct}%（点击选择比例，Ctrl+0 恢复 100%）`;
      el.pageZoomOut.disabled = value <= MIN_PAGE_ZOOM + 0.0001;
      el.pageZoomIn.disabled = value >= MAX_PAGE_ZOOM - 0.0001;
    }
    if (state) {
      state.settings.pageZoom = value;
      if (opts.persist !== false) scheduleSave(120);
    }
    api.setPageZoom(value).catch(() => {});
    requestAnimationFrame(() => {
      updateImageToolbarPosition();
      positionFontPopover();
    });
  }

  function pageZoomStep(direction, opts = {}) {
    if (!state) return;
    const current = clampPageZoom(state.settings.pageZoom);
    let next;
    if (direction > 0) next = PAGE_ZOOM_STEPS.find((v) => v > current + 0.001);
    else next = [...PAGE_ZOOM_STEPS].reverse().find((v) => v < current - 0.001);
    if (next === undefined) {
      if (opts.announce !== false) showToast(direction > 0 ? '已放到最大（150%）' : '已缩到最小（80%）', 'info', 1400);
      return;
    }
    closeZoomMenu();
    closeFontPopover();
    applyPageZoom(next);
    updateImageToolbarPosition();
    if (opts.announce !== false) showToast(`页面缩放 ${Math.round(next * 100)}%`, 'info', 1300);
  }

  function zoomMenuItems() {
    return [
      ...PAGE_ZOOM_STEPS.map((v) => ({
        action: 'page-zoom',
        arg: String(v),
        label: v === 1 ? '100%（标准）' : `${Math.round(v * 100)}%`,
        noIcon: true,
        checked: Math.abs(clampPageZoom(state.settings.pageZoom) - v) < 0.001,
      })),
      { sep: true },
      { action: 'page-zoom', arg: '1', label: '恢复 100%', shortcut: 'Ctrl+0', noIcon: true },
      { footer: '快捷键：Ctrl + 滚轮，Ctrl + 0 复位' },
    ];
  }

  function closeZoomMenu() {
    if (!el.zoomMenu || el.zoomMenu.hidden) return;
    el.zoomMenu.hidden = true;
    el.pageZoomValue.setAttribute('aria-expanded', 'false');
  }

  function toggleZoomMenu() {
    if (!el.zoomMenu.hidden) {
      closeZoomMenu();
      return;
    }
    closePopoverMenu();
    closeContextMenu();
    closeFontPopover();
    clearSelectedImage();
    buildMenu(el.zoomMenu, zoomMenuItems());
    el.zoomMenu.hidden = false;
    el.pageZoomValue.setAttribute('aria-expanded', 'true');
    const rect = el.pageZoomValue.getBoundingClientRect();
    const w = el.zoomMenu.offsetWidth;
    const h = el.zoomMenu.offsetHeight;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, rect.left + rect.width / 2 - w / 2));
    const top = Math.max(8, rect.top - h - 10);
    el.zoomMenu.style.left = `${Math.round(left)}px`;
    el.zoomMenu.style.top = `${Math.round(top)}px`;
    const checked = el.zoomMenu.querySelector('.menu-check')?.closest('.menu-item') || el.zoomMenu.querySelector('.menu-item');
    if (checked) checked.focus({ preventScroll: true });
  }

  // =========================================================================
  // Editor mount & sync
  // =========================================================================
  function remountEditor(html) {
    const next = document.createElement('div');
    next.id = 'editor';
    next.className = 'editor';
    next.setAttribute('contenteditable', 'true');
    next.setAttribute('spellcheck', 'false');
    next.setAttribute('role', 'textbox');
    next.setAttribute('aria-multiline', 'true');
    next.setAttribute('aria-label', '笔记内容');
    next.innerHTML = html || '<p><br></p>';
    next.querySelectorAll('img').forEach((img) => {
      img.setAttribute('draggable', 'false');
    });
    editor.replaceWith(next);
    editor = next;
    savedRange = null;
    clearSelectedImage();
    updatePlaceholder();
  }

  function isRangeInEditor(range) {
    return !!range && editor.contains(range.commonAncestorContainer);
  }

  function placeCaretAtStart(focus = true) {
    if (focus) editor.focus({ preventScroll: true });
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    let first = editor.firstElementChild;
    if (first && first.tagName !== 'IMG' && first.isContentEditable) {
      range.selectNodeContents(first);
      range.collapse(true);
    } else {
      range.selectNodeContents(editor);
      range.collapse(true);
    }
    sel.removeAllRanges();
    sel.addRange(range);
    savedRange = range.cloneRange();
  }

  function placeCaretAtEnd(focus = true) {
    if (focus) editor.focus({ preventScroll: true });
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    let last = editor.lastElementChild;
    if (last && last.tagName !== 'IMG' && last.isContentEditable) {
      range.selectNodeContents(last);
      range.collapse(false);
    } else {
      range.selectNodeContents(editor);
      range.collapse(false);
    }
    sel.removeAllRanges();
    sel.addRange(range);
    savedRange = range.cloneRange();
  }

  function focusEditorAtStart() {
    editor.focus({ preventScroll: true });
    try {
      document.execCommand('defaultParagraphSeparator', false, 'p');
      document.execCommand('styleWithCSS', false, false);
    } catch {
      /* ignore */
    }
    placeCaretAtStart(false);
    updateToolbarState();
    updatePlaceholder();
  }

  function focusEditorAtEnd() {
    editor.focus({ preventScroll: true });
    try {
      document.execCommand('defaultParagraphSeparator', false, 'p');
      document.execCommand('styleWithCSS', false, false);
    } catch {
      /* ignore */
    }
    placeCaretAtEnd(false);
    updateToolbarState();
    updatePlaceholder();
  }

  /** Refocus the editor while keeping the last caret/selection. */
  function focusEditorKeepCaret() {
    editor.focus({ preventScroll: true });
    const sel = window.getSelection();
    if (sel) {
      if (isRangeInEditor(savedRange)) {
        sel.removeAllRanges();
        sel.addRange(savedRange);
      } else {
        placeCaretAtEnd(false);
      }
    }
  }

  function restoreEditorSelection() {
    const sel = window.getSelection();
    // Already focused inside the editor: keep the live selection untouched.
    // Re-applying a cloned range would drop pending typing formats (e.g. the
    // user just toggled bold off and is about to start an italic run).
    if (
      document.activeElement === editor &&
      sel &&
      sel.rangeCount &&
      editor.contains(sel.getRangeAt(0).commonAncestorContainer)
    ) {
      return;
    }
    if (document.activeElement !== editor) editor.focus({ preventScroll: true });
    if (!sel) return;
    if (isRangeInEditor(savedRange)) {
      sel.removeAllRanges();
      sel.addRange(savedRange);
    } else {
      placeCaretAtEnd(false);
    }
  }

  function syncActiveNoteFromEditor(opts = {}) {
    const note = getActiveNote();
    if (!note) return;
    note.content = sanitizeHtml(editor.innerHTML);
    note.updatedAt = Date.now();
    if (note.titleMode === 'auto' && opts.title !== false) {
      const nextTitle = deriveTitleFromEditor();
      if (nextTitle !== note.title) {
        note.title = nextTitle;
        updateTabUI(note);
      }
    }
    updateStatus();
    if (opts.save !== false) scheduleSave();
  }

  function updatePlaceholder() {
    if (!el.placeholder) return;
    el.placeholder.classList.toggle('visible', isEditorEmpty());
  }

  function updateStatus() {
    const count = (editor.textContent || '').replace(/\s+/g, '').length;
    const images = editor.querySelectorAll('img').length;
    el.statWords.textContent = `字数 ${count}`;
    el.statImages.textContent = `图片 ${images}`;
    updatePlaceholder();
  }

  function updateWindowTitle() {
    const note = getActiveNote();
    const title = note ? `${note.title} · 拾笺笔记` : '拾笺笔记';
    document.title = title;
    api.setTitle(title);
  }

  function afterEditorMutation() {
    if (selectedImage && !editor.contains(selectedImage)) clearSelectedImage();
    syncActiveNoteFromEditor();
    updatePlaceholder();
    updateToolbarState();
    updateImageToolbarPosition();
    if (findState.open) scheduleFindRefresh();
  }

  // =========================================================================
  // Tabs
  // =========================================================================
  function renderTabs() {
    el.tabs.innerHTML = '';
    const frag = document.createDocumentFragment();
    for (const note of state.notes) {
      const tab = document.createElement('div');
      tab.className = `tab${note.id === state.activeNoteId ? ' active' : ''}`;
      tab.dataset.id = note.id;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', note.id === state.activeNoteId ? 'true' : 'false');
      tab.tabIndex = note.id === state.activeNoteId ? 0 : -1;
      tab.title = note.title;

      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('class', 'icon tab-icon');
      icon.setAttribute('aria-hidden', 'true');
      const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
      use.setAttribute('href', '#i-file');
      icon.appendChild(use);

      const title = document.createElement('span');
      title.className = 'tab-title';
      title.textContent = note.title;

      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'tab-close';
      close.tabIndex = -1;
      close.title = '关闭笔记';
      close.setAttribute('aria-label', `关闭笔记：${note.title}`);
      close.innerHTML = svgIcon('i-close');
      close.addEventListener('click', (e) => {
        e.stopPropagation();
        closeNote(note.id);
      });

      tab.append(icon, title, close);
      frag.appendChild(tab);
    }
    el.tabs.appendChild(frag);
    scrollActiveTabIntoView();
  }

  function getTabEl(id) {
    return Array.from(el.tabs.children).find((t) => t.dataset.id === id) || null;
  }

  function scrollActiveTabIntoView() {
    const active = el.tabs.querySelector('.tab.active');
    if (!active) return;
    const a = active.getBoundingClientRect();
    const v = el.tabsViewport.getBoundingClientRect();
    if (a.left < v.left) el.tabsViewport.scrollLeft -= v.left - a.left + 12;
    else if (a.right > v.right) el.tabsViewport.scrollLeft += a.right - v.right + 12;
  }

  function updateTabUI(note) {
    const tab = getTabEl(note.id);
    if (tab) {
      const titleEl = tab.querySelector('.tab-title');
      if (titleEl) titleEl.textContent = note.title;
      tab.title = note.title;
      const close = tab.querySelector('.tab-close');
      if (close) close.setAttribute('aria-label', `关闭笔记：${note.title}`);
    }
    if (note.id === state.activeNoteId) updateWindowTitle();
  }

  function startRename(id) {
    const note = findNote(id);
    const tab = getTabEl(id);
    if (!note || !tab) return;
    closeAllMenus();
    const titleEl = tab.querySelector('.tab-title');
    if (!titleEl) return;

    const input = document.createElement('input');
    input.className = 'tab-rename';
    input.type = 'text';
    input.maxLength = 60;
    input.spellcheck = false;
    input.setAttribute('aria-label', '笔记标题');
    input.value = note.title === '未命名笔记' || note.title === '图片笔记' ? '' : note.title;
    input.placeholder = '笔记标题';
    titleEl.replaceWith(input);
    scrollActiveTabIntoView();
    input.focus();
    input.select();

    let finished = false;
    const finish = (commit) => {
      if (finished) return;
      finished = true;
      if (commit) {
        const value = input.value.trim().slice(0, 60);
        note.updatedAt = Date.now();
        if (value) {
          note.title = value;
          note.titleMode = 'manual';
        } else {
          note.titleMode = 'auto';
          note.title = id === state.activeNoteId ? deriveTitleFromEditor() : deriveTitleFromHtml(note.content);
        }
        scheduleSave(50);
      }
      renderTabs();
      if (id === state.activeNoteId) {
        updateWindowTitle();
        editor.focus({ preventScroll: true });
      } else {
        const tabAfter = getTabEl(id);
        if (tabAfter) tabAfter.focus({ preventScroll: true });
      }
    };

    input.addEventListener('click', (e) => e.stopPropagation());
    input.addEventListener('dblclick', (e) => e.stopPropagation());
    input.addEventListener('keydown', (e) => {
      // Capture-phase global shortcuts ignore rename inputs, so this is safe.
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(true));
  }

  function switchNote(id, opts = {}) {
    const target = findNote(id) || state.notes[0];
    if (!target) return;

    if (!opts.skipSync && state.activeNoteId && getActiveNote()) {
      syncActiveNoteFromEditor({ save: false });
    }
    state.activeNoteId = target.id;
    closeFind(false);
    closeAllMenus();
    clearSelectedImage();
    remountEditor(target.content || '<p><br></p>');
    el.editorScroll.scrollTop = 0;

    // Keep auto titles in sync with the rendered content.
    if (target.titleMode === 'auto') {
      const nextTitle = deriveTitleFromEditor();
      if (nextTitle !== target.title) target.title = nextTitle;
    }
    target.content = sanitizeHtml(editor.innerHTML);

    renderTabs();
    updateStatus();
    updateWindowTitle();
    updateToolbarState();
    updateImageToolbarPosition();

    if (opts.focus !== false) focusEditorAtEnd();
    scheduleSave(80);
  }

  function createNote(opts = {}) {
    if (modalState) return null;
    const now = Date.now();
    const titleMode = opts.titleMode === 'manual' ? 'manual' : 'auto';
    const note = {
      id: uid(),
      title: opts.title ? String(opts.title).slice(0, 60) : '未命名笔记',
      titleMode,
      content: sanitizeHtml(opts.content || ''),
      createdAt: now,
      updatedAt: now,
    };
    if (!state.notes.length) state.notes.push(note);
    else {
      const idx = state.notes.findIndex((n) => n.id === state.activeNoteId);
      if (idx === -1) state.notes.push(note);
      else state.notes.splice(idx + 1, 0, note);
    }
    switchNote(note.id, { focus: true });
    return note;
  }

  async function closeNote(id) {
    const note = findNote(id);
    if (!note) return;
    const isOnly = state.notes.length === 1;
    const empty = isNoteEmpty(note);

    if (empty && isOnly) {
      // Nothing to lose: just return focus to the single blank note.
      focusEditorKeepCaret();
      return;
    }
    if (!empty) {
      const result = await showModal({
        title: `删除「${note.title}」？`,
        bodyText: isOnly
          ? '这篇笔记和其中的图片会从这台电脑上永久删除。删除后会为你打开一篇新的空白笔记，无法恢复。'
          : '这篇笔记和其中的图片会从这台电脑上永久删除，无法恢复。',
        icon: 'i-trash',
        danger: true,
        cancelValue: false,
        actions: [
          { label: '取消', value: false },
          { label: '删除笔记', kind: 'danger', value: true },
        ],
      });
      if (!result) return;
    }
    performDeleteNote(id);
  }

  function performDeleteNote(id) {
    const idx = state.notes.findIndex((n) => n.id === id);
    if (idx === -1) return;

    if (state.notes.length === 1) {
      const blank = makeBlankNote();
      state.notes = [blank];
      switchNote(blank.id, { skipSync: true, focus: true });
      showToast('笔记已删除');
      return;
    }

    const wasActive = state.activeNoteId === id;
    if (wasActive) {
      syncActiveNoteFromEditor({ save: false });
      const next = state.notes[idx + 1] || state.notes[idx - 1];
      state.notes.splice(idx, 1);
      switchNote(next.id, { skipSync: true, focus: true });
    } else {
      state.notes.splice(idx, 1);
      renderTabs();
      scheduleSave(60);
    }
    showToast('笔记已删除');
  }

  function cycleNote(direction) {
    if (!state || state.notes.length < 2) return;
    const idx = state.notes.findIndex((n) => n.id === state.activeNoteId);
    const next = (idx + direction + state.notes.length) % state.notes.length;
    switchNote(state.notes[next].id, { focus: true });
  }

  // =========================================================================
  // Formatting toolbar
  // =========================================================================
  function updateToolbarState() {
    if (!editor || document.activeElement !== editor) return;
    el.formatButtons.forEach((btn) => {
      const cmd = btn.dataset.cmd;
      if (cmd === 'undo' || cmd === 'redo') return;
      let active = false;
      try {
        active = document.queryCommandState(cmd);
      } catch {
        active = false;
      }
      btn.classList.toggle('active', !!active);
    });
  }

  function execFormat(cmd) {
    closeAllMenus();
    restoreEditorSelection();
    try {
      document.execCommand(cmd, false, null);
    } catch {
      /* ignore */
    }
    afterEditorMutation();
    updateToolbarState();
  }

  // =========================================================================
  // Images
  // =========================================================================
  function hideImageToolbar() {
    el.imageToolbar.hidden = true;
    el.imageToolbar.style.visibility = 'hidden';
  }

  function clearSelectedImage() {
    if (selectedImage) selectedImage.classList.remove('selected');
    selectedImage = null;
    hideImageToolbar();
  }

  function selectImage(img, show = true) {
    if (selectedImage && selectedImage !== img) selectedImage.classList.remove('selected');
    selectedImage = img;
    img.classList.add('selected');
    if (show) updateImageToolbarPosition();
  }

  function updateImageToolbarPosition() {
    if (!selectedImage || !editor.contains(selectedImage)) {
      hideImageToolbar();
      return;
    }
    const box = el.editorScroll.getBoundingClientRect();
    const rect = selectedImage.getBoundingClientRect();
    if (rect.width === 0 || rect.bottom < box.top + 2 || rect.top > box.bottom - 2) {
      el.imageToolbar.style.visibility = 'hidden';
      return;
    }
    el.imageToolbar.hidden = false;
    el.imageToolbar.style.visibility = 'visible';
    const tb = el.imageToolbar.getBoundingClientRect();
    const tbW = tb.width || 280;
    const tbH = tb.height || 36;

    let top = rect.top - tbH - 10;
    if (top < box.top + 6) top = rect.bottom + 10;
    if (top + tbH > box.bottom - 6) top = Math.max(box.top + 6, rect.top + 8);
    let left = rect.left + rect.width / 2 - tbW / 2;
    left = Math.max(12, Math.min(window.innerWidth - tbW - 12, left));

    el.imageToolbar.style.left = `${Math.round(left)}px`;
    el.imageToolbar.style.top = `${Math.round(top)}px`;

    const current = selectedImage.style.width ? '' : selectedImage.dataset.size || 'auto';
    el.imageToolbar.querySelectorAll('.img-size-btn').forEach((btn) => {
      btn.classList.toggle('active', !!btn.dataset.size && btn.dataset.size === current);
    });
    if (el.imgCustomBtn) el.imgCustomBtn.classList.toggle('active', !!selectedImage.style.width);
  }

  function ensureBlockVisible(node) {
    if (!node || !node.isConnected) return;
    const r = node.getBoundingClientRect();
    const b = el.editorScroll.getBoundingClientRect();
    if (r.bottom > b.bottom - 28) el.editorScroll.scrollTop += r.bottom - b.bottom + 72;
  }

  function isEmptyBlock(node) {
    return (
      node &&
      node.nodeType === Node.ELEMENT_NODE &&
      /^(P|DIV|LI|H1|H2|H3|BLOCKQUOTE)$/.test(node.tagName) &&
      !(node.textContent || '').trim() &&
      !node.querySelector('img')
    );
  }

  /** Insert an image after the block containing the caret, plus a new paragraph. */
  function insertImageUrl(url) {
    if (!url) return;
    restoreEditorSelection();
    const sel = window.getSelection();
    if (!sel) return;

    let range = sel.rangeCount ? sel.getRangeAt(0) : null;
    if (!range || !editor.contains(range.commonAncestorContainer)) {
      range = document.createRange();
      range.selectNodeContents(editor);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }

    const img = document.createElement('img');
    let trailing = null;
    img.alt = '';
    img.setAttribute('draggable', 'false');
    img.addEventListener('load', () => {
      if (trailing && trailing.isConnected) ensureBlockVisible(trailing);
      updateImageToolbarPosition();
    }, { once: true });
    img.addEventListener('error', () => {
      img.classList.add('broken');
      img.alt = '图片文件丢失';
    }, { once: true });
    img.src = url;

    // Find the top-level block that contains the caret.
    let block = null;
    const startNode = range.startContainer;
    if (startNode === editor) {
      const ref = editor.childNodes[range.startOffset] || null;
      if (ref && ref.nodeType === Node.ELEMENT_NODE) block = ref;
    } else {
      let node = startNode;
      while (node && node.parentNode !== editor) node = node.parentNode;
      if (node && node.nodeType === Node.ELEMENT_NODE) block = node;
    }

    if (block && block.tagName === 'IMG') {
      block.after(img);
    } else if (block && isEmptyBlock(block)) {
      block.replaceWith(img);
    } else if (block && (block.tagName === 'UL' || block.tagName === 'OL')) {
      if (block.nextSibling) block.parentNode.insertBefore(img, block.nextSibling);
      else editor.appendChild(img);
    } else if (block) {
      block.after(img);
    } else {
      editor.appendChild(img);
    }

    trailing = document.createElement('p');
    trailing.appendChild(document.createElement('br'));
    img.after(trailing);
    // Avoid leaving an extra blank line when the next block was already empty.
    if (trailing.nextElementSibling && isEmptyBlock(trailing.nextElementSibling)) {
      trailing.nextElementSibling.remove();
    }

    const newRange = document.createRange();
    newRange.setStart(trailing, 0);
    newRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(newRange);
    savedRange = newRange.cloneRange();

    ensureBlockVisible(trailing);
    afterEditorMutation();
    selectImage(img, true);
  }

  async function insertImageBlob(blob) {
    if (!blob || !blob.size) return;
    if (blob.size > MAX_IMAGE_BYTES) {
      showToast('图片超过 40 MB，未插入', 'error', 3500);
      return;
    }
    const targetNoteId = state.activeNoteId;
    let buffer;
    try {
      buffer = await blob.arrayBuffer();
    } catch {
      showToast('读取图片失败', 'error');
      return;
    }
    let res;
    try {
      res = await api.saveImage(buffer, blob.type || '');
    } catch (err) {
      res = { ok: false, error: err && err.message ? err.message : '未知错误' };
    }
    if (!res || !res.ok) {
      showToast(`图片插入失败：${(res && res.error) || '无法保存图片'}`, 'error', 4200);
      return;
    }
    if (state.activeNoteId !== targetNoteId) return;
    insertImageUrl(res.url);
  }

  async function pickImages() {
    if (!state) return;
    closeAllMenus();
    clearSelectedImage();
    let res;
    try {
      res = await api.pickImages();
    } catch (err) {
      showToast('打开图片选择窗口失败', 'error');
      return;
    }
    if (!res || res.canceled) {
      focusEditorKeepCaret();
      return;
    }
    if (res.errors && res.errors.length) showToast(res.errors[0], 'error', 4500);
    if (res.ok && res.images && res.images.length) {
      for (const image of res.images) insertImageUrl(image.url);
      if (res.images.length > 1) showToast(`已插入 ${res.images.length} 张图片`);
      focusEditorKeepCaret();
      await flushSave();
    }
  }

  function setSelectedImageSize(size) {
    if (!selectedImage || !editor.contains(selectedImage)) return;
    if (size !== 'auto' && size !== 's' && size !== 'm' && size !== 'l') return;
    const img = selectedImage;
    img.style.width = '';
    img.style.height = '';
    if (size === 'auto') img.removeAttribute('data-size');
    else img.dataset.size = size;
    afterEditorMutation();
    updateImageToolbarPosition();
    const r = img.getBoundingClientRect();
    const b = el.editorScroll.getBoundingClientRect();
    if (r.bottom > b.bottom - 12) el.editorScroll.scrollTop += r.bottom - b.bottom + 28;
    else if (r.top < b.top + 12) el.editorScroll.scrollTop -= b.top - r.top + 28;
    updateImageToolbarPosition();
  }

  function removeSelectedImage() {
    const img = selectedImage;
    if (!img || !editor.contains(img)) return;
    const prev = img.previousElementSibling;
    const next = img.nextElementSibling;
    img.remove();
    clearSelectedImage();

    if (!editor.firstElementChild && !(editor.textContent || '').trim()) {
      editor.innerHTML = '<p><br></p>';
      focusEditorAtStart();
    } else {
      editor.focus({ preventScroll: true });
      const sel = window.getSelection();
      const range = document.createRange();
      if (prev && prev.tagName !== 'IMG' && prev.isContentEditable) {
        range.selectNodeContents(prev);
        range.collapse(false);
      } else if (next && next.tagName !== 'IMG' && next.isContentEditable) {
        range.selectNodeContents(next);
        range.collapse(true);
      } else {
        placeCaretAtEnd(false);
      }
      if (sel && range) {
        sel.removeAllRanges();
        sel.addRange(range);
        savedRange = range.cloneRange();
      }
    }
    afterEditorMutation();
  }

  // =========================================================================
  // Custom image size dialog
  // =========================================================================
  function editorContentWidth() {
    const cs = getComputedStyle(editor);
    return Math.max(120, editor.clientWidth - parseFloat(cs.paddingLeft || '0') - parseFloat(cs.paddingRight || '0'));
  }

  function clampNum(n, min, max, fallback) {
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function openSizeDialog(img) {
    if (!img || !editor.contains(img)) return;
    if (!img.naturalWidth) {
      showToast('图片尚未加载完成，请稍后再试', 'error', 2600);
      return;
    }
    closeAllMenus();
    clearToast();
    clearSelectedImage();
    selectImage(img, true);
    const contentW = editorContentWidth();
    const rect = img.getBoundingClientRect();
    const curPct = Math.round(clampNum((rect.width / contentW) * 100, 5, 100, 62));
    const curW = Math.max(20, Math.round(rect.width));
    const curH = Math.max(10, Math.round(rect.height));
    sizeState = {
      img,
      naturalW: img.naturalWidth,
      naturalH: img.naturalHeight,
      mode: img.style.width.endsWith('px') ? 'px' : 'percent',
      pct: curPct,
      wpx: curW,
      hpx: curH,
      lock: true,
    };
    el.sizeNatural.textContent = `原图尺寸 ${sizeState.naturalW} × ${sizeState.naturalH} px`;
    el.sizePctInput.value = String(curPct);
    el.sizePctSlider.value = String(curPct);
    el.sizeWInput.value = String(curW);
    el.sizeHInput.value = String(curH);
    el.sizeLock.checked = true;
    el.sizeRoot.hidden = false;
    renderSizeDialog();
    const first = sizeState.mode === 'percent' ? el.sizePctInput : el.sizeWInput;
    first.focus({ preventScroll: true });
    first.select();
  }

  function renderSizeDialog() {
    if (!sizeState) return;
    const s = sizeState;
    const isPct = s.mode === 'percent';
    el.sizeModePercent.classList.toggle('active', isPct);
    el.sizeModePx.classList.toggle('active', !isPct);
    el.sizePctRow.hidden = !isPct;
    el.sizeSliderRow.hidden = !isPct;
    el.sizeWPxRow.hidden = isPct;
    el.sizeHPxRow.hidden = isPct;
    el.sizeLockRow.hidden = isPct;
    el.sizeHInput.disabled = s.lock;

    if (!isPct && s.lock) {
      const h = Math.round(s.wpx * s.naturalH / s.naturalW);
      el.sizeHInput.value = String(h);
      s.hpx = h;
    }

    // Keep slider thumb position even if value is outside its min/max range visually.
    const clampedSlider = clampNum(Number(s.pct) || 62, 5, 100, 62);
    el.sizePctSlider.value = String(clampedSlider);

    const presetActive = isPct ? Math.round(Number(s.pct)) : null;
    el.sizePresets.forEach((btn) => {
      btn.classList.toggle('active', presetActive !== null && Number(btn.dataset.pct) === presetActive);
    });

    const contentW = editorContentWidth();
    let dispW, dispH;
    if (isPct) {
      const pct = clampNum(Number(s.pct), 5, 100, 62);
      dispW = (contentW * pct) / 100;
      dispH = dispW * s.naturalH / s.naturalW;
    } else {
      const w = clampNum(Number(s.wpx), 20, 8000, 300);
      dispW = w;
      dispH = s.lock ? w * s.naturalH / s.naturalW : clampNum(Number(s.hpx), 10, 8000, 200);
    }
    const cappedW = Math.min(dispW, contentW);
    el.sizePreview.textContent =
      dispW > contentW
        ? `在笔记中显示为 ${Math.round(dispW)} × ${Math.round(dispH)} px（超出正文宽度时自动限制为 ${Math.round(contentW)} px）`
        : `在笔记中约显示为 ${Math.round(cappedW)} × ${Math.round(dispH)} px`;
  }

  function closeSizeDialog() {
    el.sizeRoot.hidden = true;
    sizeState = null;
  }

  function applySizeDialog(reset = false) {
    if (!sizeState) return;
    const { img } = sizeState;
    if (!img.isConnected || !editor.contains(img)) {
      closeSizeDialog();
      return;
    }
    img.removeAttribute('data-size');
    if (reset) {
      img.style.width = '';
      img.style.height = '';
    } else if (sizeState.mode === 'percent') {
      const pct = Math.round(clampNum(Number(sizeState.pct), 5, 100, 62) * 10) / 10;
      img.style.width = `${pct}%`;
      img.style.height = '';
    } else {
      const w = Math.round(clampNum(Number(sizeState.wpx), 20, 8000, 300));
      let hCss = '';
      if (!sizeState.lock) {
        const h = Math.round(clampNum(Number(sizeState.hpx), 10, 8000, Math.round(w * sizeState.naturalH / sizeState.naturalW)));
        hCss = `${h}px`;
      }
      img.style.width = `${w}px`;
      img.style.height = hCss;
    }
    closeSizeDialog();
    afterEditorMutation();
    selectImage(img, true);
    showToast(reset ? '已恢复图片原始大小' : '已应用图片尺寸', 'info', 1600);
  }

  // =========================================================================
  // Image crop workspace
  // =========================================================================
  function cropRatioValue(mode) {
    if (!cropState) return null;
    if (mode === 'orig') return cropState.iw / cropState.ih;
    if (mode === '16:9') return 16 / 9;
    if (mode === '4:3') return 4 / 3;
    if (mode === '1:1') return 1;
    return null;
  }

  function openCropDialog(img) {
    if (!img || !editor.contains(img)) return;
    if (!img.naturalWidth) {
      showToast('图片尚未加载完成，请稍后再试', 'error', 2600);
      return;
    }
    closeAllMenus();
    clearToast();
    selectImage(img, true);
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    el.cropImg.src = img.src;
    cropState = {
      img,
      iw,
      ih,
      rect: { x: 0, y: 0, w: iw, h: ih },
      ratioMode: 'free',
      drag: null,
      dispW: 0,
      dispH: 0,
      scale: 1,
      saving: false,
    };
    el.cropRoot.querySelectorAll('.crop-ratio').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.ratio === 'free');
    });
    el.cropApply.disabled = false;
    el.cropApply.textContent = '应用裁剪';
    el.cropRoot.hidden = false;
    layoutCropStage();
    el.cropBox.focus({ preventScroll: true });
  }

  function closeCropDialog() {
    if (!cropState) return;
    const img = cropState.img;
    cropState = null;
    el.cropRoot.hidden = true;
    el.cropImg.removeAttribute('src');
    if (img && img.isConnected && editor.contains(img)) selectImage(img, true);
  }

  function layoutCropStage() {
    if (!cropState) return;
    const stageW = Math.max(80, el.cropStage.clientWidth - 32);
    const stageH = Math.max(80, el.cropStage.clientHeight - 32);
    const k = Math.min(stageW / cropState.iw, stageH / cropState.ih, 3);
    cropState.dispW = Math.max(50, Math.round(cropState.iw * k));
    cropState.dispH = Math.max(40, Math.round(cropState.ih * k));
    cropState.scale = cropState.dispW / cropState.iw;
    el.cropCanvas.style.width = `${cropState.dispW}px`;
    el.cropCanvas.style.height = `${cropState.dispH}px`;
    renderCropBox();
  }

  function isFullCropRect() {
    if (!cropState) return true;
    const { rect, iw, ih } = cropState;
    return rect.x <= 0.5 && rect.y <= 0.5 && rect.x + rect.w >= iw - 0.5 && rect.y + rect.h >= ih - 0.5;
  }

  function renderCropBox() {
    if (!cropState) return;
    const { rect, scale } = cropState;
    const r = (v) => `${Math.round(v * scale * 10) / 10}px`;
    el.cropBox.style.left = r(rect.x);
    el.cropBox.style.top = r(rect.y);
    el.cropBox.style.width = r(rect.w);
    el.cropBox.style.height = r(rect.h);
    const wPx = Math.max(1, Math.round(rect.w));
    const hPx = Math.max(1, Math.round(rect.h));
    el.cropInfo.textContent = isFullCropRect()
      ? `保留区域 ${wPx} × ${hPx} px · 拖动边框或拖动选区调整`
      : `保留区域 ${wPx} × ${hPx} px`;
  }

  function cropImagePoint(e) {
    const box = el.cropCanvas.getBoundingClientRect();
    const k = cropState.dispW / cropState.iw || 1;
    return { x: (e.clientX - box.left) / k, y: (e.clientY - box.top) / k };
  }

  function computeCropResize(handle, dx, dy, start) {
    const { iw, ih, scale } = cropState;
    const minPx = Math.min(Math.min(iw, ih), Math.max(16, 20 / Math.max(scale, 0.05)));
    const hasW = handle.includes('w');
    const hasE = handle.includes('e');
    const hasN = handle.includes('n');
    const hasS = handle.includes('s');
    const ratio = cropRatioValue(cropState.ratioMode);

    if (!ratio) {
      let x = start.x, y = start.y, w = start.w, h = start.h;
      if (hasW) {
        const nx = Math.min(start.x + start.w - minPx, Math.max(0, start.x + dx));
        w = start.x + start.w - nx;
        x = nx;
      }
      if (hasE) w = Math.max(minPx, Math.min(iw - start.x, start.w + dx));
      if (hasN) {
        const ny = Math.min(start.y + start.h - minPx, Math.max(0, start.y + dy));
        h = start.y + start.h - ny;
        y = ny;
      }
      if (hasS) h = Math.max(minPx, Math.min(ih - start.y, start.h + dy));
      return { x, y, w, h };
    }

    // Ratio-locked resize driven by scale relative to the starting rectangle.
    const rawW = start.w + (hasE ? dx : hasW ? -dx : 0);
    const rawH = start.h + (hasS ? dy : hasN ? -dy : 0);
    let scaleFactor;
    if (hasW || hasE) {
      const verticalDominant = (hasN || hasS) && Math.abs(rawH - start.h) / start.h > Math.abs(rawW - start.w) / start.w;
      scaleFactor = verticalDominant ? rawH / start.h : rawW / start.w;
    } else {
      scaleFactor = rawH / start.h;
    }
    let maxScale = Infinity;
    if (hasE) maxScale = Math.min(maxScale, (iw - start.x) / start.w);
    else if (hasW) maxScale = Math.min(maxScale, (start.x + start.w) / start.w);
    if (hasS) maxScale = Math.min(maxScale, (ih - start.y) / start.h);
    else if (hasN) maxScale = Math.min(maxScale, (start.y + start.h) / start.h);
    const minScale = Math.min(maxScale, Math.max(minPx / start.w, minPx / start.h));
    scaleFactor = Math.min(maxScale, Math.max(minScale, scaleFactor));

    const nw = start.w * scaleFactor;
    const nh = start.h * scaleFactor;
    const x = hasE ? start.x : hasW ? start.x + start.w - nw : start.x + (start.w - nw) / 2;
    const y = hasS ? start.y : hasN ? start.y + start.h - nh : start.y + (start.h - nh) / 2;
    return {
      x: Math.max(0, Math.min(iw - nw, x)),
      y: Math.max(0, Math.min(ih - nh, y)),
      w: nw,
      h: nh,
    };
  }

  function setCropRatio(mode) {
    if (!cropState) return;
    cropState.ratioMode = mode;
    el.cropRoot.querySelectorAll('.crop-ratio').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.ratio === mode);
    });
    const ratio = cropRatioValue(mode);
    if (ratio) {
      const r = cropState.rect;
      let w = r.w;
      let h = w / ratio;
      if (h > r.h) {
        h = r.h;
        w = h * ratio;
      }
      const { iw, ih } = cropState;
      let x = r.x + (r.w - w) / 2;
      let y = r.y + (r.h - h) / 2;
      x = Math.max(0, Math.min(iw - w, x));
      y = Math.max(0, Math.min(ih - h, y));
      cropState.rect = { x, y, w, h };
      renderCropBox();
    }
  }

  function trapFocusIn(root, e) {
    const nodes = Array.from(
      root.querySelectorAll('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')
    ).filter((n) => n.offsetParent !== null);
    if (!nodes.length) return;
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (e.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) {
      e.preventDefault();
      first.focus();
    }
  }

  async function applyCrop() {
    if (!cropState || cropState.saving) return;
    if (isFullCropRect()) {
      showToast('请先拖动选框选取要保留的区域', 'info', 2400);
      return;
    }
    const stateRef = cropState;
    const { img, iw, ih } = stateRef;
    const r = stateRef.rect;
    const sx = Math.max(0, Math.min(iw - 1, Math.round(r.x)));
    const sy = Math.max(0, Math.min(ih - 1, Math.round(r.y)));
    const sw = Math.max(1, Math.min(iw - sx, Math.round(r.w)));
    const sh = Math.max(1, Math.min(ih - sy, Math.round(r.h)));

    const resetBusy = () => {
      if (cropState === stateRef) {
        stateRef.saving = false;
        el.cropApply.disabled = false;
        el.cropApply.textContent = '应用裁剪';
      }
    };

    const isJpeg = /\.jpe?g$/i.test(img.src);
    const mime = isJpeg ? 'image/jpeg' : 'image/png';
    stateRef.saving = true;
    el.cropApply.disabled = true;
    el.cropApply.textContent = '处理中…';

    let blob = null;
    try {
      // Load via data URL so the canvas is never tainted (noteimg:// is cross-origin to file://).
      const fileMatch = IMG_SRC_RE.exec(img.src || '');
      let sourceUrl = img.src;
      if (fileMatch) {
        const dataRes = await api.imageDataUrl(fileMatch[1]);
        if (dataRes && dataRes.ok && dataRes.url) sourceUrl = dataRes.url;
      }
      const source = new Image();
      await new Promise((resolve, reject) => {
        source.onload = resolve;
        source.onerror = () => reject(new Error('无法读取原图像素'));
        source.src = sourceUrl;
      });
      if (source.naturalWidth && source.naturalHeight) {
        const canvas = document.createElement('canvas');
        canvas.width = sw;
        canvas.height = sh;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('canvas unavailable');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
        blob = await new Promise((resolve) => {
          try {
            canvas.toBlob(resolve, mime, 0.95);
          } catch {
            resolve(null);
          }
        });
      }
    } catch {
      blob = null;
    }

    if (!blob) {
      resetBusy();
      showToast('裁剪失败：无法生成图片', 'error', 3000);
      return;
    }

    let res = null;
    try {
      const buffer = await blob.arrayBuffer();
      res = await api.saveImage(buffer, mime);
    } catch (err) {
      res = { ok: false, error: err && err.message ? err.message : '保存失败' };
    }
    if (!res || !res.ok) {
      resetBusy();
      showToast(`裁剪失败：${(res && res.error) || '无法保存图片'}`, 'error', 3600);
      return;
    }

    closeCropDialog();
    if (!img.isConnected || !editor.contains(img)) return;
    img.src = res.url;
    img.classList.remove('broken');
    img.style.height = '';
    img.addEventListener('load', () => {
      afterEditorMutation();
      updateImageToolbarPosition();
    }, { once: true });
    afterEditorMutation();
    selectImage(img, true);
    showToast(`已裁剪为 ${sw} × ${sh} px`, 'info', 2000);
  }
  // =========================================================================
  // Paste & drop
  // =========================================================================
  function handlePaste(e) {
    const cd = e.clipboardData;
    clearSelectedImage();
    if (!cd) return;

    const imageFiles = [];
    const items = Array.from(cd.items || []);
    for (const item of items) {
      if (item.kind === 'file' && /^image\//i.test(item.type)) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length) {
      e.preventDefault();
      (async () => {
        for (const file of imageFiles) await insertImageBlob(file);
      })();
      return;
    }

    const html = cd.getData('text/html');
    if (html) {
      const cleaned = sanitizeFragment(html);
      if (fragmentHasContent(cleaned)) {
        e.preventDefault();
        document.execCommand('insertHTML', false, cleaned);
        afterEditorMutation();
        return;
      }
    }

    const text = cd.getData('text/plain');
    if (text) {
      e.preventDefault();
      document.execCommand('insertText', false, text);
      afterEditorMutation();
      return;
    }

    // Rare: clipboard has no exposed data. Ask the main process for an image.
    e.preventDefault();
    api.readClipboardImage()
      .then((res) => {
        if (res && res.ok) insertImageUrl(res.url);
      })
      .catch(() => {});
  }

  async function pasteFromClipboard() {
    if (!state) return;
    restoreEditorSelection();
    let res;
    try {
      res = await api.readClipboardImage();
    } catch {
      res = { ok: false };
    }
    if (res && res.ok) {
      insertImageUrl(res.url);
      return;
    }
    editor.focus({ preventScroll: true });
    try {
      await api.editAction('paste');
    } catch {
      /* ignore */
    }
  }

  function hasDraggedFiles(e) {
    return !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  }

  function setCaretAtPoint(x, y) {
    editor.focus({ preventScroll: true });
    let range = null;
    if (document.caretRangeFromPoint) {
      range = document.caretRangeFromPoint(x, y);
    } else if (document.caretPositionFromPoint) {
      const pos = document.caretPositionFromPoint(x, y);
      if (pos) {
        range = document.createRange();
        range.setStart(pos.offsetNode, pos.offset);
        range.collapse(true);
      }
    }
    const sel = window.getSelection();
    if (range && editor.contains(range.startContainer)) {
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      savedRange = range.cloneRange();
    } else {
      placeCaretAtEnd(false);
    }
  }

  // =========================================================================
  // Find & replace
  // =========================================================================
  function scheduleFindRefresh() {
    if (findState.refreshTimer) clearTimeout(findState.refreshTimer);
    findState.refreshTimer = setTimeout(() => {
      findState.refreshTimer = null;
      if (findState.open) refreshFind({ resetIndex: false, scroll: false });
    }, 140);
  }

  function collectMatches(query) {
    const q = String(query || '').replace(/\u00a0/g, ' ').toLowerCase();
    if (!q) return [];
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        return node.nodeValue && node.nodeValue.length ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });
    const nodes = [];
    let n;
    while ((n = walker.nextNode())) nodes.push(n);

    let flat = '';
    const map = [];
    let prevBlock = null;
    for (const node of nodes) {
      let block = node.parentElement;
      while (block && block !== editor && !/^(P|DIV|LI|H1|H2|H3|BLOCKQUOTE)$/.test(block.tagName)) {
        block = block.parentElement;
      }
      if (!block || block === editor) block = editor;
      if (prevBlock !== null && block !== prevBlock) {
        flat += '\n';
        map.push(null);
      }
      prevBlock = block;
      const text = node.nodeValue;
      for (let i = 0; i < text.length; i += 1) {
        flat += (text[i] === '\u00a0' ? ' ' : text[i]).toLowerCase();
        map.push({ node, offset: i });
      }
    }

    const matches = [];
    let from = 0;
    while (from <= flat.length - q.length) {
      const at = flat.indexOf(q, from);
      if (at === -1) break;
      const startMap = map[at];
      const endMap = map[at + q.length - 1];
      if (startMap && endMap) {
        try {
          const range = document.createRange();
          range.setStart(startMap.node, startMap.offset);
          range.setEnd(endMap.node, endMap.offset + 1);
          matches.push(range);
        } catch {
          /* skip invalid range */
        }
      }
      from = at + Math.max(1, q.length);
    }
    return matches;
  }

  function applyFindHighlights() {
    if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') return;
    try {
      const shown = findState.matches.slice(0, 1200);
      CSS.highlights.set('find-match', new Highlight(...shown));
      const cur = findState.matches[findState.current];
      if (cur) CSS.highlights.set('find-current', new Highlight(cur));
      else CSS.highlights.delete('find-current');
    } catch {
      /* ignore */
    }
  }

  function clearFindHighlights() {
    if (typeof CSS === 'undefined' || !CSS.highlights) return;
    try {
      CSS.highlights.delete('find-match');
      CSS.highlights.delete('find-current');
    } catch {
      /* ignore */
    }
  }

  function updateFindCount() {
    const query = el.findInput.value;
    if (!query) {
      el.findCount.textContent = '0/0';
      el.findCount.classList.add('empty');
    } else if (!findState.matches.length) {
      el.findCount.textContent = '无结果';
      el.findCount.classList.add('empty');
    } else {
      el.findCount.textContent = `${findState.current + 1}/${findState.matches.length}`;
      el.findCount.classList.remove('empty');
    }
  }

  function scrollRangeIntoView(range) {
    const rect = range.getBoundingClientRect();
    const box = el.editorScroll.getBoundingClientRect();
    if (rect.top < box.top + 28 || rect.bottom > box.bottom - 28) {
      el.editorScroll.scrollTop += rect.top - box.top - box.height * 0.38;
    }
  }

  function refreshFind(opts = {}) {
    if (!findState.open) return;
    const query = el.findInput.value;
    const previous = findState.current;
    findState.matches = collectMatches(query);
    const count = findState.matches.length;
    if (!count) {
      findState.current = -1;
    } else if (opts.resetIndex) {
      findState.current = 0;
    } else if (Number.isInteger(opts.preferredIndex)) {
      findState.current = Math.max(0, Math.min(count - 1, opts.preferredIndex));
    } else {
      findState.current = Math.max(0, Math.min(count - 1, previous < 0 ? 0 : previous));
    }
    applyFindHighlights();
    updateFindCount();
    if (opts.scroll && findState.current >= 0) {
      scrollRangeIntoView(findState.matches[findState.current]);
    }
  }

  function gotoMatch(delta) {
    if (!findState.matches.length) return;
    const count = findState.matches.length;
    findState.current = (findState.current + delta + count) % count;
    applyFindHighlights();
    updateFindCount();
    scrollRangeIntoView(findState.matches[findState.current]);
  }

  function openFind(withReplace = false) {
    if (!state) return;
    closeAllMenus();
    clearSelectedImage();
    const wasOpen = findState.open;
    const sel = window.getSelection();
    let seed = '';
    if (sel && sel.rangeCount && editor.contains(sel.anchorNode) && !sel.isCollapsed) {
      const text = sel.toString();
      if (text && text.length <= 80 && !/[\r\n]/.test(text)) seed = text;
    }
    el.findBar.hidden = false;
    findState.open = true;
    if (withReplace) setReplaceOpen(true);
    if (!wasOpen) {
      if (seed) el.findInput.value = seed;
      refreshFind({ resetIndex: true, scroll: true });
    } else if (seed && seed !== el.findInput.value) {
      el.findInput.value = seed;
      refreshFind({ resetIndex: true, scroll: true });
    } else {
      refreshFind({ resetIndex: false, scroll: false });
    }
    requestAnimationFrame(() => {
      el.findInput.focus();
      el.findInput.select();
    });
  }

  function setReplaceOpen(open) {
    findState.replaceOpen = !!open;
    el.replaceRow.hidden = !findState.replaceOpen;
    el.findToggleReplace.classList.toggle('active', findState.replaceOpen);
    el.findToggleReplace.title = findState.replaceOpen ? '隐藏替换' : '显示替换';
    el.findToggleReplace.setAttribute('aria-expanded', findState.replaceOpen ? 'true' : 'false');
  }

  function closeFind(refocus = true) {
    if (!findState.open && el.findBar.hidden) return;
    if (findState.refreshTimer) {
      clearTimeout(findState.refreshTimer);
      findState.refreshTimer = null;
    }
    findState.open = false;
    findState.matches = [];
    findState.current = -1;
    el.findBar.hidden = true;
    clearFindHighlights();
    if (refocus) {
      editor.focus({ preventScroll: true });
      if (isRangeInEditor(savedRange)) {
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(savedRange);
      }
    }
  }

  function countOccurrences(haystack, needle) {
    if (!needle) return 0;
    const h = haystack.replace(/\u00a0/g, ' ').toLowerCase();
    const n = needle.replace(/\u00a0/g, ' ').toLowerCase();
    let count = 0;
    let from = 0;
    while (true) {
      const at = h.indexOf(n, from);
      if (at === -1) break;
      count += 1;
      from = at + Math.max(1, n.length);
    }
    return count;
  }

  function replaceCurrentMatch() {
    if (!findState.matches.length) {
      if (!el.findInput.value) showToast('请输入要查找的内容');
      return;
    }
    const index = findState.current;
    const range = findState.matches[index];
    const replacement = el.replaceInput.value;
    const query = el.findInput.value;
    editor.focus({ preventScroll: true });
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand('insertText', false, replacement);

    const jump = countOccurrences(replacement, query);
    afterEditorMutation();
    refreshFind({ resetIndex: false, preferredIndex: index + jump, scroll: true });
  }

  function replaceAllMatches() {
    if (!el.findInput.value) {
      showToast('请输入要查找的内容');
      return;
    }
    if (!findState.matches.length) {
      showToast('没有找到可替换的内容');
      return;
    }
    const total = findState.matches.length;
    const replacement = el.replaceInput.value;
    const ranges = findState.matches.slice();
    editor.focus({ preventScroll: true });
    const sel = window.getSelection();
    for (let i = ranges.length - 1; i >= 0; i -= 1) {
      try {
        sel.removeAllRanges();
        sel.addRange(ranges[i]);
        document.execCommand('insertText', false, replacement);
      } catch {
        /* skip one bad range */
      }
    }
    afterEditorMutation();
    refreshFind({ resetIndex: true, scroll: false });
    showToast(`已替换 ${total} 处`);
  }

  // =========================================================================
  // Import / export / print
  // =========================================================================
  async function importTextFiles() {
    if (modalState) return;
    let res;
    try {
      res = await api.importText();
    } catch {
      showToast('打开文本文件失败', 'error');
      return;
    }
    if (!res || res.canceled) return;
    if (!res.ok || !Array.isArray(res.files)) {
      showToast('导入失败', 'error');
      return;
    }
    let added = 0;
    for (const file of res.files) {
      if (file.error) {
        showToast(`${file.name}：${file.error}`, 'error', 4200);
        continue;
      }
      const content = textToHtml(file.content);
      createNote({
        content,
        title: (file.name || '导入的笔记').slice(0, 60),
        titleMode: 'manual',
      });
      added += 1;
    }
    if (added > 0) {
      await flushSave();
      showToast(`已导入 ${added} 篇笔记`);
    }
  }

  async function exportHtml() {
    syncActiveNoteFromEditor({ save: false });
    const note = getActiveNote();
    if (!note) return;
    const holder = document.createElement('div');
    holder.innerHTML = sanitizeHtml(editor.innerHTML);
    const images = Array.from(holder.querySelectorAll('img'));
    let missing = 0;
    for (const img of images) {
      const match = IMG_SRC_RE.exec(img.getAttribute('src') || '');
      if (!match) {
        img.remove();
        continue;
      }
      let res;
      try {
        res = await api.imageDataUrl(match[1]);
      } catch {
        res = { ok: false };
      }
      if (res && res.ok) img.setAttribute('src', res.url);
      else {
        img.remove();
        missing += 1;
      }
    }
    const title = escapeHtml(note.title);
    const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #f4f1e9; color: #292820; font-family: "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Segoe UI", sans-serif; }
  article { max-width: 860px; margin: 40px auto; padding: 48px 56px 64px; background: #fbfaf6; border: 1px solid #e5e0d4; border-radius: 16px; font-size: 17px; line-height: 1.9; letter-spacing: .012em; overflow-wrap: anywhere; }
  h1, h2, h3 { margin: .35em 0 .55em; line-height: 1.42; font-weight: 700; }
  h1 { font-size: 1.62em; } h2 { font-size: 1.34em; } h3 { font-size: 1.12em; }
  h1:first-child, h2:first-child, h3:first-child { margin-top: 0; }
  p, div { margin: 0 0 .5em; min-height: 1.9em; }
  ul, ol { margin: 0 0 .6em; padding-left: 1.55em; }
  li { margin: 0 0 .18em; }
  li p, li div { margin: 0; min-height: 0; }
  blockquote { margin: .4em 0 .8em; padding: .15em 0 .15em 1em; border-left: 3px solid #2f6b57; color: #5d5a4f; }
  img { display: block; max-width: 100%; height: auto; margin: 6px auto 20px; border-radius: 12px; box-shadow: 0 1px 2px rgba(0,0,0,.05), 0 14px 34px -24px rgba(31,28,18,.42), 0 0 0 1px rgba(40,36,24,.06); }
  img[data-size="s"] { width: 38%; } img[data-size="m"] { width: 62%; } img[data-size="l"] { width: 100%; }
  footer { max-width: 860px; margin: 0 auto 40px; padding: 0 12px; color: #8e897b; font-size: 12px; text-align: right; }
  @media (max-width: 700px) { article { margin: 16px; padding: 28px 22px 36px; } }
  @media print { body { background: #fff; } article { margin: 0; padding: 0; border: none; max-width: none; } footer { display: none; } }
</style>
</head>
<body>
<article>${holder.innerHTML}</article>
<footer>由「拾笺笔记」导出</footer>
</body>
</html>`;

    let res;
    try {
      res = await api.exportHtml({ defaultName: note.title, html });
    } catch (err) {
      res = { ok: false, error: err && err.message ? err.message : '导出失败' };
    }
    if (res && res.ok) {
      showToast('已导出为 HTML 文件');
      if (missing > 0) showToast(`已导出，另有 ${missing} 张图片文件缺失未包含`, 'error', 4200);
    } else if (res && !res.canceled) {
      showToast(`导出失败：${res.error || '未知错误'}`, 'error', 4200);
    }
  }

  function plainTextFromEditor() {
    const clone = editor.cloneNode(true);
    clone.removeAttribute('id');
    clone.style.position = 'fixed';
    clone.style.left = '-10000px';
    clone.style.top = '0';
    clone.style.width = '800px';
    clone.style.height = 'auto';
    clone.style.minHeight = '0';
    clone.style.maxHeight = 'none';
    clone.style.overflow = 'visible';
    clone.style.opacity = '0';
    clone.style.pointerEvents = 'none';
    clone.querySelectorAll('img').forEach((img) => {
      img.replaceWith(document.createTextNode('［图片］'));
    });
    document.body.appendChild(clone);
    let text = clone.innerText || '';
    clone.remove();
    text = text
      .replace(/\u200b/g, '')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return text;
  }

  async function exportText() {
    syncActiveNoteFromEditor({ save: false });
    const note = getActiveNote();
    if (!note) return;
    const text = plainTextFromEditor();
    let res;
    try {
      res = await api.exportText({ defaultName: note.title, text: text ? `${text}\n` : '' });
    } catch (err) {
      res = { ok: false, error: err && err.message ? err.message : '导出失败' };
    }
    if (res && res.ok) showToast('已导出为纯文本文件');
    else if (res && !res.canceled) showToast(`导出失败：${res.error || '未知错误'}`, 'error', 4200);
  }

  async function printNote() {
    closeAllMenus();
    clearSelectedImage();
    syncActiveNoteFromEditor({ save: false });
    try {
      const res = await api.print();
      if (res && !res.ok && res.reason && !/cancel/i.test(res.reason)) {
        showToast(`打印失败：${res.reason}`, 'error', 3800);
      }
    } catch {
      showToast('无法打开打印窗口', 'error');
    }
  }

  // =========================================================================
  // Menus & modal
  // =========================================================================
  function menuItemsForPopover() {
    return [
      { action: 'new', icon: 'i-plus', label: '新建笔记', shortcut: 'Ctrl+N' },
      { action: 'import', icon: 'i-import', label: '导入文本…', shortcut: 'Ctrl+O' },
      { sep: true },
      { action: 'export-html', icon: 'i-export', label: '导出为 HTML…' },
      { action: 'export-txt', icon: 'i-file', label: '导出为纯文本…' },
      { action: 'print', icon: 'i-print', label: '打印当前笔记', shortcut: 'Ctrl+P' },
      { sep: true },
      { action: 'font-settings', icon: 'i-edit', label: '字体大小…' },
      { action: 'open-folder', icon: 'i-folder', label: '打开数据文件夹' },
      { action: 'shortcuts', icon: 'i-keyboard', label: '键盘快捷键' },
      { footer: '所有笔记只保存在这台电脑上 · v1.1.0' },
    ];
  }

  function buildMenu(menu, items) {
    menu.innerHTML = '';
    for (const item of items) {
      if (item.sep) {
        const sep = document.createElement('div');
        sep.className = 'menu-sep';
        sep.setAttribute('role', 'separator');
        menu.appendChild(sep);
        continue;
      }
      if (item.footer) {
        const footer = document.createElement('div');
        footer.className = 'menu-footer';
        footer.textContent = item.footer;
        menu.appendChild(footer);
        continue;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `menu-item${item.danger ? ' danger' : ''}${item.noIcon ? ' menu-item-noicon' : ''}`;
      btn.setAttribute('role', 'menuitem');
      if (item.disabled) btn.disabled = true;
      const leading = item.noIcon ? '' : svgIcon(item.icon || 'i-file');
      btn.innerHTML = `${leading}<span class="menu-label"></span>${item.shortcut ? `<span class="menu-shortcut">${escapeHtml(item.shortcut)}</span>` : ''}${item.checked ? svgIcon('i-check', 'icon menu-check') : ''}`;
      btn.querySelector('.menu-label').textContent = item.label;
      if (item.action) btn.dataset.action = item.action;
      if (item.arg !== undefined) btn.dataset.arg = item.arg;
      btn.addEventListener('click', () => {
        const action = item.action;
        const arg = item.arg;
        closeAllMenus();
        void runAction(action, arg);
      });
      menu.appendChild(btn);
    }
  }

  function positionMenuAt(menu, x, y) {
    const w = menu.offsetWidth;
    const h = menu.offsetHeight;
    let left = x;
    let top = y;
    if (left + w > window.innerWidth - 8) left = window.innerWidth - w - 8;
    if (top + h > window.innerHeight - 8) top = y - h - 4;
    menu.style.left = `${Math.max(8, Math.round(left))}px`;
    menu.style.top = `${Math.max(8, Math.round(top))}px`;
  }

  function closePopoverMenu() {
    el.popoverMenu.hidden = true;
    el.menuToggle.setAttribute('aria-expanded', 'false');
  }

  function closeContextMenu() {
    el.contextMenu.hidden = true;
  }

  function closeAllMenus() {
    closePopoverMenu();
    closeContextMenu();
    closeZoomMenu();
    closeFontPopover();
  }

  function togglePopoverMenu() {
    if (!el.popoverMenu.hidden) {
      closePopoverMenu();
      return;
    }
    closeAllMenus();
    clearSelectedImage();
    buildMenu(el.popoverMenu, menuItemsForPopover());
    el.popoverMenu.hidden = false;
    el.menuToggle.setAttribute('aria-expanded', 'true');
    const rect = el.menuToggle.getBoundingClientRect();
    const w = el.popoverMenu.offsetWidth;
    el.popoverMenu.style.left = `${Math.max(8, Math.round(rect.right - w))}px`;
    el.popoverMenu.style.top = `${Math.round(rect.bottom + 6)}px`;
    const first = el.popoverMenu.querySelector('.menu-item');
    if (first) first.focus({ preventScroll: true });
  }

  function showContextMenu(x, y, items) {
    buildMenu(el.contextMenu, items);
    el.contextMenu.hidden = false;
    contextMenuOpenedAt = Date.now();
    positionMenuAt(el.contextMenu, x + 2, y + 2);
  }

  function showShortcuts() {
    const rows = SHORTCUTS.map(([label, keys]) => {
      const keysHtml = keys
        .map((key, i) => `${i ? '<span class="shortcut-plus">+</span>' : ''}<kbd>${escapeHtml(key)}</kbd>`)
        .join('');
      return `<div class="shortcut-row"><span>${escapeHtml(label)}</span><span class="shortcut-keys">${keysHtml}</span></div>`;
    }).join('');
    return showModal({
      title: '键盘快捷键',
      icon: 'i-keyboard',
      wide: true,
      bodyHtml: `<div class="shortcut-grid">${rows}</div>`,
      cancelValue: true,
      actions: [{ label: '知道了', kind: 'primary', value: true }],
    });
  }

  function showModal(opts) {
    clearToast();
    return new Promise((resolve) => {
      const lastFocus = document.activeElement;
      el.modal.classList.toggle('wide', !!opts.wide);
      el.modalIcon.className = `modal-icon${opts.danger ? ' danger' : ''}`;
      el.modalIcon.hidden = !opts.icon;
      el.modalIcon.innerHTML = opts.icon ? svgIcon(opts.icon) : '';
      el.modalTitle.textContent = opts.title || '';
      el.modalBody.innerHTML = '';
      if (opts.bodyHtml) el.modalBody.innerHTML = opts.bodyHtml;
      if (opts.bodyText) {
        const p = document.createElement('p');
        p.textContent = opts.bodyText;
        el.modalBody.appendChild(p);
      }
      el.modalActions.innerHTML = '';
      const actions = opts.actions || [
        { label: '取消', value: false },
        { label: '确定', kind: 'primary', value: true },
      ];
      for (const action of actions) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `btn ${action.kind || ''}`.trim();
        btn.textContent = action.label;
        btn.addEventListener('click', () => closeModal(action.value));
        el.modalActions.appendChild(btn);
      }
      modalState = {
        resolve,
        cancelValue: opts.cancelValue !== undefined ? opts.cancelValue : false,
        lastFocus,
      };
      el.modalRoot.hidden = false;
      requestAnimationFrame(() => {
        const target = el.modalActions.querySelector('.btn.primary, .btn.danger') || el.modalActions.querySelector('.btn');
        if (target) target.focus();
      });
    });
  }

  function closeModal(value) {
    if (!modalState) return;
    const { resolve, lastFocus } = modalState;
    modalState = null;
    el.modalRoot.hidden = true;
    if (lastFocus && typeof lastFocus.focus === 'function' && lastFocus.isConnected) {
      try {
        lastFocus.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    }
    resolve(value);
  }

  function trapModalFocus(e) {
    const focusables = Array.from(
      el.modal.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])')
    ).filter((node) => node.offsetParent !== null);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (e.shiftKey) {
      if (active === first || !el.modal.contains(active)) {
        e.preventDefault();
        last.focus();
      }
    } else if (active === last || !el.modal.contains(active)) {
      e.preventDefault();
      first.focus();
    }
  }

  function showToast(message, type = 'info', duration = 2400) {
    if (toastTimer) clearTimeout(toastTimer);
    if (toastHideTimer) clearTimeout(toastHideTimer);
    el.toast.className = `toast${type === 'error' ? ' error' : ''}`;
    el.toast.innerHTML = `${svgIcon(type === 'error' ? 'i-info' : 'i-check')}<span></span>`;
    el.toast.querySelector('span').textContent = message;
    el.toast.hidden = false;
    // Force a frame so the entrance transition runs even for back-to-back toasts.
    void el.toast.offsetWidth;
    el.toast.classList.add('show');
    toastTimer = setTimeout(() => {
      el.toast.classList.remove('show');
      toastHideTimer = setTimeout(() => {
        el.toast.hidden = true;
        toastHideTimer = null;
      }, 230);
      toastTimer = null;
    }, duration);
  }

  function clearToast() {
    if (toastTimer) clearTimeout(toastTimer);
    if (toastHideTimer) clearTimeout(toastHideTimer);
    toastTimer = null;
    toastHideTimer = null;
    if (el.toast) {
      el.toast.classList.remove('show');
      el.toast.hidden = true;
    }
  }

  async function runAction(action, arg) {
    switch (action) {
      case 'new':
        createNote();
        break;
      case 'import':
        void importTextFiles();
        break;
      case 'export-html':
        void exportHtml();
        break;
      case 'export-txt':
        void exportText();
        break;
      case 'print':
        void printNote();
        break;
      case 'open-folder':
        try {
          const res = await api.openDataFolder();
          if (!res || !res.ok) showToast('无法打开数据文件夹', 'error');
        } catch {
          showToast('无法打开数据文件夹', 'error');
        }
        break;
      case 'shortcuts':
        void showShortcuts();
        break;
      case 'font-settings':
        openFontPopover();
        break;
      case 'page-zoom':
        closeAllMenus();
        applyPageZoom(Number(arg));
        showToast(`页面缩放 ${Math.round(clampPageZoom(Number(arg)) * 100)}%`, 'info', 1300);
        break;
      case 'img-custom-size':
        if (selectedImage) openSizeDialog(selectedImage);
        break;
      case 'img-crop':
        if (selectedImage) openCropDialog(selectedImage);
        break;
      case 'rename-note':
        startRename(arg || state.activeNoteId);
        break;
      case 'delete-note':
        void closeNote(arg || state.activeNoteId);
        break;
      case 'insert-image':
        void pickImages();
        break;
      case 'img-size':
        if (selectedImage) setSelectedImageSize(arg);
        break;
      case 'img-delete':
        removeSelectedImage();
        break;
      case 'cut':
        try {
          await api.editAction('cut');
        } catch {
          /* ignore */
        }
        afterEditorMutation();
        focusEditorKeepCaret();
        break;
      case 'copy':
        try {
          await api.editAction('copy');
        } catch {
          /* ignore */
        }
        focusEditorKeepCaret();
        break;
      case 'paste':
        void pasteFromClipboard();
        break;
      case 'select-all': {
        editor.focus({ preventScroll: true });
        const range = document.createRange();
        range.selectNodeContents(editor);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        savedRange = range.cloneRange();
        updateToolbarState();
        break;
      }
      default:
        break;
    }
  }

  // =========================================================================
  // Event wiring
  // =========================================================================
  function cacheDom() {
    const ids = [
      'theme-toggle', 'theme-icon-use', 'menu-toggle', 'tabs-viewport', 'tabs', 'new-tab-btn',
      'btn-insert-image', 'btn-find', 'workspace', 'editor-scroll', 'editor', 'placeholder',
      'drop-overlay', 'find-bar', 'find-input', 'find-count', 'find-prev', 'find-next',
      'find-toggle-replace', 'find-close', 'replace-row', 'replace-input', 'replace-one',
      'replace-all', 'stat-words', 'stat-images', 'save-state', 'save-text', 'page-zoom-out',
      'page-zoom-value', 'page-zoom-in', 'font-btn', 'font-btn-value', 'zoom-menu',
      'font-popover', 'font-popover-close', 'font-preview', 'font-step-down', 'font-slider',
      'font-step-up', 'font-input', 'font-reset', 'image-toolbar', 'img-custom-btn', 'img-crop-btn',
      'img-delete-btn', 'popover-menu', 'context-menu', 'modal-root', 'modal-backdrop', 'modal',
      'modal-icon', 'modal-title', 'modal-body', 'modal-actions', 'toast',
      'size-root', 'size-backdrop', 'size-close', 'size-natural', 'size-mode-percent', 'size-mode-px',
      'size-pct-row', 'size-pct-input', 'size-slider-row', 'size-pct-slider', 'size-w-px-row',
      'size-w-input', 'size-h-px-row', 'size-h-input', 'size-lock-row', 'size-lock', 'size-preview',
      'size-reset', 'size-cancel', 'size-apply',
      'crop-root', 'crop-stage', 'crop-canvas', 'crop-img', 'crop-box', 'crop-close', 'crop-info',
      'crop-reset', 'crop-cancel', 'crop-apply',
    ];
    for (const id of ids) el[id.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = document.getElementById(id);
    editor = el.editor;
    el.formatButtons = Array.from(document.querySelectorAll('[data-cmd]'));
    el.imageSizeButtons = Array.from(document.querySelectorAll('.img-size-btn'));
    el.fontPresets = Array.from(document.querySelectorAll('.font-preset'));
    el.sizePresets = Array.from(document.querySelectorAll('.size-preset'));
    el.modalCancelValue = false;
  }

  function bindEvents() {
    // Toolbar buttons should never steal keyboard focus from the editor:
    // keep the caret (and pending formatting) where the user left it.
    const keepFocus = (e) => {
      if (e.target.closest('button')) e.preventDefault();
    };

    // ----- Title bar -----
    document.querySelector('.titlebar-actions').addEventListener('mousedown', keepFocus);
    el.themeToggle.addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      applyTheme(next, { persist: true });
    });
    el.menuToggle.addEventListener('click', () => togglePopoverMenu());
    const handleMenuKeyNav = (menu, onTabClose) => (e) => {
      const items = Array.from(menu.querySelectorAll('.menu-item:not([disabled])'));
      const idx = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        items[(idx + 1) % items.length]?.focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        items[(idx - 1 + items.length) % items.length]?.focus();
      } else if (e.key === 'Home') {
        e.preventDefault();
        items[0]?.focus();
      } else if (e.key === 'End') {
        e.preventDefault();
        items[items.length - 1]?.focus();
      } else if (e.key === 'Tab') {
        onTabClose();
      }
    };
    el.popoverMenu.addEventListener('keydown', handleMenuKeyNav(el.popoverMenu, () => closePopoverMenu()));
    el.zoomMenu.addEventListener('keydown', handleMenuKeyNav(el.zoomMenu, () => closeZoomMenu()));

    // ----- Tabs -----
    el.newTabBtn.addEventListener('click', () => createNote());
    el.tabsViewport.addEventListener(
      'wheel',
      (e) => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
          el.tabsViewport.scrollLeft += e.deltaY;
          e.preventDefault();
        }
      },
      { passive: false }
    );
    el.tabs.addEventListener('click', (e) => {
      const tab = e.target.closest('.tab');
      if (!tab || e.target.closest('.tab-rename')) return;
      if (e.target.closest('.tab-close')) return; // handled by button listener
      const id = tab.dataset.id;
      if (id === state.activeNoteId) {
        closeAllMenus();
        focusEditorAtEnd();
      } else {
        switchNote(id, { focus: true });
      }
    });
    el.tabs.addEventListener('dblclick', (e) => {
      if (e.target.closest('.tab-close') || e.target.closest('.tab-rename')) return;
      const tab = e.target.closest('.tab');
      if (tab) startRename(tab.dataset.id);
    });
    el.tabs.addEventListener('auxclick', (e) => {
      if (e.button !== 1) return;
      const tab = e.target.closest('.tab');
      if (tab) {
        e.preventDefault();
        closeNote(tab.dataset.id);
      }
    });
    el.tabs.addEventListener('keydown', (e) => {
      if (e.target.closest('.tab-rename')) return;
      const tab = e.target.closest('.tab');
      if (!tab) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (tab.dataset.id === state.activeNoteId) focusEditorAtEnd();
        else switchNote(tab.dataset.id, { focus: true });
      } else if (e.key === 'F2') {
        e.preventDefault();
        startRename(tab.dataset.id);
      }
    });
    el.tabs.addEventListener('contextmenu', (e) => {
      const tab = e.target.closest('.tab');
      if (!tab) return;
      e.preventDefault();
      e.stopPropagation();
      closePopoverMenu();
      closeContextMenu();
      const id = tab.dataset.id;
      showContextMenu(e.clientX, e.clientY, [
        { label: '重命名', action: 'rename-note', arg: id, icon: 'i-edit', shortcut: 'F2' },
        { label: '新建笔记', action: 'new', icon: 'i-plus', shortcut: 'Ctrl+N' },
        { sep: true },
        { label: '删除笔记', action: 'delete-note', arg: id, icon: 'i-trash', danger: true },
      ]);
    });

    // ----- Toolbar -----
    document.querySelector('.toolbar').addEventListener('mousedown', keepFocus);
    el.imageToolbar.addEventListener('mousedown', keepFocus);
    el.btnInsertImage.addEventListener('click', () => void pickImages());
    el.formatButtons.forEach((btn) => {
      btn.addEventListener('click', () => execFormat(btn.dataset.cmd));
    });
    el.btnFind.addEventListener('click', () => {
      if (findState.open) {
        el.findInput.focus();
        el.findInput.select();
      } else {
        openFind(false);
      }
    });

    // ----- Editor (delegated on the stable scroll container) -----
    el.editorScroll.addEventListener('input', (e) => {
      if (!editor.contains(e.target)) return;
      // Any typing / deletion dismisses the floating image toolbar.
      if (selectedImage) clearSelectedImage();
      syncActiveNoteFromEditor();
      updateToolbarState();
    });
    el.editorScroll.addEventListener('paste', (e) => {
      if (!editor.contains(e.target)) return;
      handlePaste(e);
    });
    el.editorScroll.addEventListener('keydown', (e) => {
      if (!editor.contains(e.target)) return;
      if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        document.execCommand('insertHTML', false, '&nbsp;&nbsp;&nbsp;&nbsp;');
        afterEditorMutation();
      } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && selectedImage) {
        // Scrolling with a selected image would leave the toolbar floating.
        requestAnimationFrame(updateImageToolbarPosition);
      }
    });
    el.editorScroll.addEventListener('click', (e) => {
      const img = e.target.closest('img');
      if (img && editor.contains(img)) {
        e.preventDefault();
        closeAllMenus();
        focusEditorKeepCaret();
        selectImage(img, true);
        return;
      }
      if (e.target === el.editorScroll) {
        clearSelectedImage();
        focusEditorAtEnd();
      } else if (selectedImage) {
        clearSelectedImage();
      }
    });
    el.editorScroll.addEventListener('scroll', () => {
      // A scroll caused by bringing a right-clicked target into view must not
      // instantly dismiss the menu that was just opened on it.
      if (!el.contextMenu.hidden && Date.now() - contextMenuOpenedAt > 220) closeContextMenu();
      updateImageToolbarPosition();
    }, { passive: true });
    el.editorScroll.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      closePopoverMenu();
      closeContextMenu();
      const img = e.target.closest('img');
      if (img && editor.contains(img)) {
        selectImage(img, false);
        const hasCustomWidth = !!img.style.width;
        const current = hasCustomWidth ? '' : img.dataset.size || 'auto';
        showContextMenu(e.clientX, e.clientY, [
          { label: '小图（38%）', action: 'img-size', arg: 's', icon: 'i-image', checked: current === 's' },
          { label: '中图（62%）', action: 'img-size', arg: 'm', icon: 'i-image', checked: current === 'm' },
          { label: '大图（100%）', action: 'img-size', arg: 'l', icon: 'i-image', checked: current === 'l' },
          { label: '原始大小', action: 'img-size', arg: 'auto', icon: 'i-image', checked: current === 'auto' },
          { sep: true },
          { label: '自定义尺寸…', action: 'img-custom-size', icon: 'i-edit', checked: hasCustomWidth },
          { label: '裁剪图片…', action: 'img-crop', icon: 'i-crop' },
          { sep: true },
          { label: '删除图片', action: 'img-delete', icon: 'i-trash', danger: true },
        ]);
        return;
      }
      clearSelectedImage();

      // Keep an existing selection if the click was inside it; otherwise place the caret.
      const sel = window.getSelection();
      let keepSelection = false;
      if (sel && sel.rangeCount && !sel.isCollapsed && editor.contains(sel.getRangeAt(0).commonAncestorContainer)) {
        const existing = sel.getRangeAt(0);
        if (document.caretRangeFromPoint) {
          const point = document.caretRangeFromPoint(e.clientX, e.clientY);
          if (point) {
            try {
              keepSelection = existing.comparePoint(point.startContainer, point.startOffset) === 0;
            } catch {
              keepSelection = false;
            }
          }
        }
      }
      if (!keepSelection) setCaretAtPoint(e.clientX, e.clientY);

      const hasSelection = keepSelection;
      showContextMenu(e.clientX, e.clientY, [
        { label: '剪切', action: 'cut', icon: 'i-scissors', shortcut: 'Ctrl+X', disabled: !hasSelection },
        { label: '复制', action: 'copy', icon: 'i-copy', shortcut: 'Ctrl+C', disabled: !hasSelection },
        { label: '粘贴', action: 'paste', icon: 'i-clipboard', shortcut: 'Ctrl+V' },
        { sep: true },
        { label: '全选', action: 'select-all', icon: 'i-select' },
        { label: '插入图片…', action: 'insert-image', icon: 'i-image', shortcut: 'Ctrl+Shift+I' },
      ]);
    });
    // Focus / selection tracking
    el.editorScroll.addEventListener('focusin', (e) => {
      if (e.target === editor) updateToolbarState();
    });
    document.addEventListener('selectionchange', () => {
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      const range = sel.getRangeAt(0);
      if (document.activeElement === editor && editor.contains(range.commonAncestorContainer)) {
        savedRange = range.cloneRange();
        updateToolbarState();
      }
    });
    // Broken image fallback (error events don't bubble, so use capture)
    el.editorScroll.addEventListener(
      'error',
      (e) => {
        const target = e.target;
        if (target && target.tagName === 'IMG' && editor.contains(target)) {
          target.classList.add('broken');
          target.alt = '图片文件丢失';
        }
      },
      true
    );
    el.editorScroll.addEventListener(
      'load',
      (e) => {
        if (e.target && e.target.tagName === 'IMG' && e.target === selectedImage) updateImageToolbarPosition();
      },
      true
    );

    // ----- Drag & drop -----
    window.addEventListener('dragover', (e) => {
      if (hasDraggedFiles(e)) e.preventDefault();
    });
    window.addEventListener('drop', (e) => {
      if (hasDraggedFiles(e)) e.preventDefault();
    });
    el.editorScroll.addEventListener('dragenter', (e) => {
      if (!hasDraggedFiles(e)) return;
      e.preventDefault();
      dragDepth += 1;
      el.dropOverlay.classList.add('visible');
    });
    el.editorScroll.addEventListener('dragover', (e) => {
      if (!hasDraggedFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    });
    el.editorScroll.addEventListener('dragleave', (e) => {
      if (!hasDraggedFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) el.dropOverlay.classList.remove('visible');
    });
    el.editorScroll.addEventListener('drop', (e) => {
      if (!hasDraggedFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      dragDepth = 0;
      el.dropOverlay.classList.remove('visible');
      const files = Array.from(e.dataTransfer.files || []).filter(
        (f) => /^image\//i.test(f.type) || /\.(png|jpe?g|gif|webp|bmp)$/i.test(f.name || '')
      );
      if (!files.length) {
        showToast('只能拖入图片文件（PNG、JPG、WebP、GIF、BMP）', 'error', 3200);
        return;
      }
      setCaretAtPoint(e.clientX, e.clientY);
      (async () => {
        for (const file of files) await insertImageBlob(file);
      })();
    });

    // ----- Image toolbar -----
    el.imageSizeButtons.forEach((btn) => {
      btn.addEventListener('click', () => setSelectedImageSize(btn.dataset.size));
    });
    el.imgDeleteBtn.addEventListener('click', () => removeSelectedImage());

    // ----- Find bar -----
    el.findInput.addEventListener('input', () => refreshFind({ resetIndex: true, scroll: true }));
    el.findInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (!findState.matches.length) refreshFind({ resetIndex: true, scroll: true });
        if (findState.matches.length) gotoMatch(e.shiftKey ? -1 : 1);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeFind(true);
      }
    });
    el.findPrev.addEventListener('click', () => gotoMatch(-1));
    el.findNext.addEventListener('click', () => gotoMatch(1));
    el.findClose.addEventListener('click', () => closeFind(true));
    el.findToggleReplace.addEventListener('click', () => setReplaceOpen(!findState.replaceOpen));
    el.replaceInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        replaceCurrentMatch();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeFind(true);
      }
    });
    el.replaceOne.addEventListener('click', () => replaceCurrentMatch());
    el.replaceAll.addEventListener('click', () => replaceAllMatches());

    // ----- Status bar & page zoom / font settings -----
    el.saveState.addEventListener('click', () => {
      if (el.saveState.classList.contains('error')) void flushSave({ force: true });
    });
    el.pageZoomOut.addEventListener('click', () => pageZoomStep(-1));
    el.pageZoomIn.addEventListener('click', () => pageZoomStep(1));
    el.pageZoomValue.addEventListener('click', () => toggleZoomMenu());
    el.fontBtn.addEventListener('click', () => toggleFontPopover());
    el.fontPopoverClose.addEventListener('click', () => closeFontPopover({ restoreFocus: true }));
    el.fontStepDown.addEventListener('click', () => fontStep(-1));
    el.fontStepUp.addEventListener('click', () => fontStep(1));
    el.fontSlider.addEventListener('input', () => applyFontSize(Number(el.fontSlider.value)));
    el.fontInput.addEventListener('input', () => setFontSizeFromText(el.fontInput.value));
    el.fontInput.addEventListener('change', () => updateFontPanel());
    el.fontPresets.forEach((btn) => {
      btn.addEventListener('click', () => {
        applyFontSize(Number(btn.dataset.font));
        closeFontPopover({ restoreFocus: true });
      });
    });
    el.fontReset.addEventListener('click', () => {
      applyFontSize(DEFAULT_FONT);
      el.fontInput.focus({ preventScroll: true });
      el.fontInput.select();
    });

    // ----- Custom image size dialog -----
    el.sizeModePercent.addEventListener('click', () => {
      if (!sizeState) return;
      sizeState.mode = 'percent';
      renderSizeDialog();
    });
    el.sizeModePx.addEventListener('click', () => {
      if (!sizeState) return;
      sizeState.mode = 'px';
      renderSizeDialog();
    });
    el.sizePctInput.addEventListener('input', () => {
      if (!sizeState) return;
      const n = Number(el.sizePctInput.value);
      if (Number.isFinite(n) && String(el.sizePctInput.value).trim() !== '') {
        sizeState.pct = clampNum(n, 5, 100, sizeState.pct);
        renderSizeDialog();
      }
    });
    el.sizePctInput.addEventListener('change', () => {
      if (!sizeState) return;
      el.sizePctInput.value = String(Math.round(sizeState.pct));
      renderSizeDialog();
    });
    el.sizePctSlider.addEventListener('input', () => {
      if (!sizeState) return;
      sizeState.pct = Number(el.sizePctSlider.value);
      el.sizePctInput.value = String(sizeState.pct);
      renderSizeDialog();
    });
    el.sizeWInput.addEventListener('input', () => {
      if (!sizeState) return;
      const n = Number(el.sizeWInput.value);
      if (Number.isFinite(n) && String(el.sizeWInput.value).trim() !== '') {
        sizeState.wpx = clampNum(n, 20, 8000, sizeState.wpx);
        renderSizeDialog();
      }
    });
    el.sizeHInput.addEventListener('input', () => {
      if (!sizeState || sizeState.lock) return;
      const n = Number(el.sizeHInput.value);
      if (Number.isFinite(n) && String(el.sizeHInput.value).trim() !== '') {
        sizeState.hpx = clampNum(n, 10, 8000, sizeState.hpx);
        renderSizeDialog();
      }
    });
    el.sizeLock.addEventListener('change', () => {
      if (!sizeState) return;
      sizeState.lock = el.sizeLock.checked;
      renderSizeDialog();
    });
    el.sizePresets.forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!sizeState) return;
        sizeState.mode = 'percent';
        sizeState.pct = Number(btn.dataset.pct);
        el.sizePctInput.value = String(sizeState.pct);
        renderSizeDialog();
      });
    });
    el.sizeCancel.addEventListener('click', () => {
      const img = sizeState && sizeState.img;
      closeSizeDialog();
      if (img && img.isConnected) selectImage(img, true);
    });
    el.sizeClose.addEventListener('click', () => el.sizeCancel.click());
    el.sizeBackdrop.addEventListener('click', () => el.sizeCancel.click());
    el.sizeApply.addEventListener('click', () => applySizeDialog(false));
    el.sizeReset.addEventListener('click', () => applySizeDialog(true));

    // ----- Image crop workspace -----
    el.imgCustomBtn.addEventListener('click', () => {
      if (selectedImage) openSizeDialog(selectedImage);
    });
    el.imgCropBtn.addEventListener('click', () => {
      if (selectedImage) openCropDialog(selectedImage);
    });
    el.cropCancel.addEventListener('click', () => closeCropDialog());
    el.cropClose.addEventListener('click', () => closeCropDialog());
    el.cropReset.addEventListener('click', () => {
      if (!cropState) return;
      cropState.rect = { x: 0, y: 0, w: cropState.iw, h: cropState.ih };
      renderCropBox();
      el.cropBox.focus({ preventScroll: true });
    });
    el.cropApply.addEventListener('click', () => void applyCrop());
    el.cropRoot.querySelectorAll('.crop-ratio').forEach((btn) => {
      btn.addEventListener('click', () => setCropRatio(btn.dataset.ratio));
    });

    el.cropStage.addEventListener('pointerdown', (e) => {
      if (!cropState || e.button !== 0) return;
      const handle = e.target.closest('.crop-handle')?.dataset.handle || null;
      if (!handle && !e.target.closest('#crop-box')) return;
      e.preventDefault();
      const pt = cropImagePoint(e);
      cropState.drag = { handle, sx: pt.x, sy: pt.y, start: { ...cropState.rect } };
      try {
        el.cropStage.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    });
    el.cropStage.addEventListener('pointermove', (e) => {
      if (!cropState || !cropState.drag) return;
      const pt = cropImagePoint(e);
      const d = cropState.drag;
      const dx = pt.x - d.sx;
      const dy = pt.y - d.sy;
      if (!d.handle) {
        const x = Math.max(0, Math.min(cropState.iw - d.start.w, d.start.x + dx));
        const y = Math.max(0, Math.min(cropState.ih - d.start.h, d.start.y + dy));
        cropState.rect = { x, y, w: d.start.w, h: d.start.h };
      } else {
        cropState.rect = computeCropResize(d.handle, dx, dy, d.start);
      }
      renderCropBox();
    });
    const endCropDrag = (e) => {
      if (!cropState || !cropState.drag) return;
      cropState.drag = null;
      try {
        el.cropStage.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    };
    el.cropStage.addEventListener('pointerup', endCropDrag);
    el.cropStage.addEventListener('pointercancel', endCropDrag);

    // Ctrl + mouse wheel zooms the whole page (never the text alone).
    window.addEventListener(
      'wheel',
      (e) => {
        if (!e.ctrlKey) return;
        e.preventDefault();
        e.stopPropagation();
        if (!state || sizeState || cropState || modalState) return;
        zoomWheelAccum += e.deltaY;
        clearTimeout(zoomWheelTimer);
        zoomWheelTimer = setTimeout(() => {
          zoomWheelAccum = 0;
        }, 180);
        if (Math.abs(zoomWheelAccum) >= 40) {
          const dir = zoomWheelAccum > 0 ? -1 : 1;
          zoomWheelAccum = 0;
          pageZoomStep(dir);
        }
      },
      { passive: false, capture: true }
    );

    // ----- Modal -----
    el.modalBackdrop.addEventListener('click', () => {
      if (modalState) closeModal(modalState.cancelValue);
    });

    // ----- Global outside click / resize -----
    document.addEventListener(
      'mousedown',
      (e) => {
        if (!el.popoverMenu.hidden && !el.popoverMenu.contains(e.target) && !el.menuToggle.contains(e.target)) {
          closePopoverMenu();
        }
        if (!el.contextMenu.hidden && !el.contextMenu.contains(e.target)) closeContextMenu();
        if (!el.zoomMenu.hidden && !el.zoomMenu.contains(e.target) && !el.pageZoomValue.contains(e.target)) closeZoomMenu();
        if (!el.fontPopover.hidden && !el.fontPopover.contains(e.target) && !el.fontBtn.contains(e.target)) closeFontPopover();
      },
      true
    );
    window.addEventListener('resize', () => {
      closeAllMenus();
      updateImageToolbarPosition();
      if (sizeState) renderSizeDialog();
      if (cropState) layoutCropStage();
    });
    window.addEventListener('blur', () => {
      dragDepth = 0;
      el.dropOverlay.classList.remove('visible');
    });

    // System theme follows when the user hasn't picked one.
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onSystemTheme = () => {
      if (state && state.settings.theme == null) applyTheme(systemTheme(), { persist: false });
    };
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onSystemTheme);
    else if (typeof mq.addListener === 'function') mq.addListener(onSystemTheme);

    // ----- Global shortcuts (capture phase) -----
    window.addEventListener('keydown', onGlobalKeyDown, true);

    // Close handshake with the main process: save before the window closes.
    api.onRequestClose(async () => {
      if (closeRequested) return;
      closeRequested = true;
      let result = { ok: false };
      try {
        result = await flushSave({ force: true });
      } catch {
        result = { ok: false };
      }
      if (result && result.ok) {
        api.closeReady();
      } else {
        closeRequested = false;
        if (typeof api.cancelClose === 'function') api.cancelClose();
        showToast('保存失败，窗口未关闭。请检查磁盘空间后重试。', 'error', 5000);
      }
    });
  }

  function onGlobalKeyDown(e) {
    // Crop workspace owns Escape / Enter / arrow keys while open.
    if (cropState) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeCropDialog();
      } else if (e.key === 'Tab') {
        trapFocusIn(document.querySelector('#crop-root .crop-card'), e);
      } else if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') {
        e.preventDefault();
        void applyCrop();
      } else if (e.key.startsWith('Arrow') && e.target.tagName !== 'INPUT') {
        e.preventDefault();
        e.stopPropagation();
        const step = (e.shiftKey ? 10 : 2) / Math.max(cropState.scale, 0.05);
        const r = cropState.rect;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        cropState.rect = {
          x: Math.max(0, Math.min(cropState.iw - r.w, r.x + dx)),
          y: Math.max(0, Math.min(cropState.ih - r.h, r.y + dy)),
          w: r.w,
          h: r.h,
        };
        renderCropBox();
      } else if (!['BUTTON'].includes(e.target.tagName) && !(e.target.tagName === 'INPUT')) {
        e.preventDefault();
      }
      return;
    }

    // Custom size dialog owns its keys while open.
    if (sizeState) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        el.sizeCancel.click();
      } else if (e.key === 'Tab') {
        trapFocusIn(document.querySelector('#size-root .size-card'), e);
      } else if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') {
        e.preventDefault();
        applySizeDialog(false);
      } else if (e.target.tagName !== 'INPUT' && e.target.tagName !== 'BUTTON') {
        e.preventDefault();
      }
      return;
    }

    // Modal first: trap focus, handle Escape, and block shortcuts behind it.
    if (modalState) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeModal(modalState.cancelValue);
      } else if (e.key === 'Tab') {
        trapModalFocus(e);
      }
      return;
    }

    const target = e.target;
    const inRename = target && target.classList && target.classList.contains('tab-rename');
    if (inRename) return; // rename input owns Enter / Escape / typing

    // Escape cascade
    if (e.key === 'Escape') {
      if (!el.zoomMenu.hidden) {
        e.preventDefault();
        e.stopPropagation();
        closeZoomMenu();
        el.pageZoomValue.focus({ preventScroll: true });
        return;
      }
      if (!el.fontPopover.hidden) {
        e.preventDefault();
        e.stopPropagation();
        closeFontPopover({ restoreFocus: true });
        return;
      }
      if (!el.popoverMenu.hidden) {
        e.preventDefault();
        e.stopPropagation();
        closePopoverMenu();
        el.menuToggle.focus({ preventScroll: true });
        return;
      }
      if (!el.contextMenu.hidden) {
        e.preventDefault();
        e.stopPropagation();
        closeContextMenu();
        focusEditorKeepCaret();
        return;
      }
      if (findState.open) {
        e.preventDefault();
        e.stopPropagation();
        closeFind(true);
        return;
      }
      if (selectedImage) {
        e.preventDefault();
        clearSelectedImage();
      }
      return;
    }

    if (e.isComposing) return;

    const mod = e.ctrlKey || e.metaKey;
    const key = (e.key || '').toLowerCase();
    const inFind = target === el.findInput || target === el.replaceInput;

    if (e.key === 'F3') {
      e.preventDefault();
      if (!findState.open || !el.findInput.value) openFind(false);
      else gotoMatch(e.shiftKey ? -1 : 1);
      return;
    }

    if (e.key === 'F2' && !(target instanceof HTMLInputElement) && !findState.open) {
      e.preventDefault();
      startRename(state.activeNoteId);
      return;
    }

    // Ctrl+Tab / Ctrl+Shift+Tab
    if (mod && e.key === 'Tab') {
      e.preventDefault();
      cycleNote(e.shiftKey ? -1 : 1);
      return;
    }

    if (!mod) return;

    // Let native editing shortcuts (Ctrl+C/V/X/Z/Y/A/B/I/U) work inside the editor and inputs.
    if (key === 'f') {
      e.preventDefault();
      if (findState.open && !inFind) {
        el.findInput.focus();
        el.findInput.select();
      } else if (inFind) {
        el.findInput.focus();
        el.findInput.select();
      } else {
        openFind(false);
      }
      return;
    }
    if (key === 'h') {
      e.preventDefault();
      openFind(true);
      return;
    }
    if (key === 'n' && !e.shiftKey) {
      e.preventDefault();
      createNote();
      return;
    }
    if (key === 'w' && !e.shiftKey) {
      e.preventDefault();
      void closeNote(state.activeNoteId);
      return;
    }
    if (key === 's' && !e.shiftKey) {
      e.preventDefault();
      void manualSave();
      return;
    }
    if (key === 'o' && !e.shiftKey) {
      e.preventDefault();
      void importTextFiles();
      return;
    }
    if (key === 'p' && !e.shiftKey) {
      e.preventDefault();
      void printNote();
      return;
    }
    if (e.shiftKey && key === 'i') {
      e.preventDefault();
      void pickImages();
      return;
    }
    if (e.altKey) {
      if (key === '=' || key === '+' || key === 'add') {
        e.preventDefault();
        fontStep(1);
        return;
      }
      if (key === '-' || key === '_' || key === 'subtract') {
        e.preventDefault();
        fontStep(-1);
        return;
      }
      if (key === '0') {
        e.preventDefault();
        applyFontSize(DEFAULT_FONT);
        showToast(`字体已恢复默认 ${DEFAULT_FONT}px`, 'info', 1300);
        return;
      }
    }
    if (key === '=' || key === '+' || key === 'add') {
      e.preventDefault();
      pageZoomStep(1);
      return;
    }
    if (key === '-' || key === '_' || key === 'subtract') {
      e.preventDefault();
      pageZoomStep(-1);
      return;
    }
    if (key === '0') {
      e.preventDefault();
      applyPageZoom(DEFAULT_PAGE_ZOOM);
      showToast('页面缩放已恢复 100%', 'info', 1300);
      return;
    }
    if (e.key >= '1' && e.key <= '9' && !e.shiftKey && !e.altKey && !inFind) {
      const idx = Number(e.key) - 1;
      const note = state.notes[idx];
      if (note) {
        e.preventDefault();
        if (note.id === state.activeNoteId) focusEditorAtEnd();
        else switchNote(note.id, { focus: true });
      }
    }
  }

  // =========================================================================
  // Boot
  // =========================================================================
  async function init() {
    cacheDom();
    bindEvents();

    let res = null;
    try {
      res = await api.loadState();
    } catch {
      res = null;
    }
    state = normalizeState(res && res.state);

    applyTheme(state.settings.theme || systemTheme(), { persist: false });
    applyPageZoom(state.settings.pageZoom, { persist: false });
    applyFontSize(state.settings.fontSize, { persist: false });

    switchNote(state.activeNoteId, { initial: true, skipSync: true, focus: true });
    scheduleSave(90);
    await flushSave();

    if (res && res.recovered) {
      showToast('上次保存似乎被意外中断，已从自动备份恢复', 'info', 4500);
    } else if (res && res.damaged) {
      showToast('检测到笔记数据损坏，已保留损坏副本并新建了空白笔记', 'error', 5000);
    }

    // Test / automation hook (harmless in production).
    window.__shijian = {
      getState: () => state,
      flush: () => flushSave({ force: true }),
      getEditor: () => editor,
    };
    window.__shijianReady = true;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => void init());
  else void init();
})();
