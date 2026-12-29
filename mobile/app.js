/* 拾笺笔记 · 移动版 — 零依赖 PWA，IndexedDB 本地存储 */
(() => {
  'use strict';

  const DB_NAME = 'shijian-notes-mobile';
  const DB_VERSION = 1;
  const BACKUP_KEY = 'shijian-notes-mobile-backup';
  const DEFAULT_FONT = 17;
  const MIN_FONT = 12;
  const MAX_FONT = 32;
  const MIN_ZOOM = 0.8;
  const MAX_ZOOM = 1.5;
  const ZOOM_STEPS = [0.8, 0.9, 1, 1.1, 1.25, 1.5];
  const MAX_IMAGE_BYTES = 40 * 1024 * 1024;
  const IMG_ID_RE = /^[a-f0-9-]{8,64}\.(?:png|jpe?g|gif|webp|bmp)$/i;
  const ALLOWED_TAGS = new Set(['P', 'DIV', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'IMG']);
  const LENGTH_RE = /^\d+(?:\.\d+)?(?:px|%)$/i;

  const WELCOME_HTML =
    '<h2>欢迎使用拾笺笔记</h2>' +
    '<p>一本可以放截图的轻量笔记，文字和图片顺着往下写，<b>连续不分页</b>。</p>' +
    '<p><b>插入图片</b>：点上方「图片」从相册选择或拍照；也可以复制截图后长按粘贴，或把图片拖进来。点选图片后可改大小、自定义尺寸、裁剪或删除。</p>' +
    '<p><b>多篇笔记</b>：点标签栏右侧 <b>＋</b> 新建，左右滑动标签栏切换；长按标签可重命名，点标签上的 × 删除。</p>' +
    '<p><b>显示调节</b>：点底部 <b>Aa</b> 自由设置字号，点 <b>100%</b> 缩放整个页面；右上角可切换浅色 / 深色。</p>' +
    '<p>点右上角 <b>⋯</b> 可以「安装到主屏幕」、导入文本、导出 HTML / TXT。所有内容只保存在这台设备上，离线也能用。</p>';

  const el = {};
  let db = null;
  let state = null;
  let editor = null;
  let saveTimer = null;
  let saveChain = Promise.resolve();
  let toastTimer = null;
  let selectedImage = null;
  let contextMenuOpenedAt = 0;
  let modalResolve = null;
  let renameNoteId = null;
  let cropState = null;
  let findState = { open: false, matches: [], current: -1, refreshTimer: null };
  let urlCache = new Map();
  let installPrompt = null;
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)');

  // =========================================================================
  // Utilities & IndexedDB
  // =========================================================================
  function $(id) { return document.getElementById(id); }
  function uid(ext) {
    const raw = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
    return ext ? `${raw}.${ext}` : raw;
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function formatFont(v) { return Number.isInteger(v) ? String(v) : v.toFixed(1); }

  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta');
        if (!d.objectStoreNames.contains('images')) d.createObjectStore('images');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  function dbOp(store, mode, fn) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      tx.onerror = () => reject(tx.error);
    });
  }
  async function saveImageBlob(blob) {
    const id = uid(sniffExt(blob.type));
    await dbOp('images', 'readwrite', (s) => s.put({ blob, mime: blob.type || 'image/png', createdAt: Date.now() }, id));
    urlCache.set(id, URL.createObjectURL(blob));
    return id;
  }
  async function getImageBlob(id) {
    const rec = await dbOp('images', 'readonly', (s) => s.get(id));
    return rec ? rec.blob : null;
  }
  async function getImageUrl(id) {
    if (urlCache.has(id)) return urlCache.get(id);
    const blob = await getImageBlob(id);
    if (!blob) return '';
    const url = URL.createObjectURL(blob);
    urlCache.set(id, url);
    return url;
  }
  function sniffExt(mime) {
    const m = String(mime || '').toLowerCase();
    if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
    if (m.includes('gif')) return 'gif';
    if (m.includes('webp')) return 'webp';
    if (m.includes('bmp')) return 'bmp';
    return 'png';
  }
  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  function validState(raw) {
    return raw && typeof raw === 'object' && Array.isArray(raw.notes) && raw.notes.length > 0 &&
      raw.notes.every((n) => n && typeof n.id === 'string' && typeof n.content === 'string');
  }
  function normalizeState(raw) {
    const notes = raw.notes.slice(0, 1000).map((n) => ({
      id: String(n.id || uid()),
      title: String(n.title || '未命名笔记').slice(0, 120),
      titleMode: n.titleMode === 'manual' ? 'manual' : 'auto',
      content: sanitizeHtml(n.content),
      createdAt: Number(n.createdAt) || Date.now(),
      updatedAt: Number(n.updatedAt) || Date.now(),
    }));
    const s = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
    return {
      version: 1,
      notes,
      activeId: notes.some((n) => n.id === raw.activeId) ? raw.activeId : notes[0].id,
      settings: {
        theme: s.theme === 'light' || s.theme === 'dark' ? s.theme : null,
        fontSize: clamp(Number.isFinite(Number(s.fontSize)) ? Number(s.fontSize) : DEFAULT_FONT, MIN_FONT, MAX_FONT),
        pageZoom: clamp(Number.isFinite(Number(s.pageZoom)) ? Number(s.pageZoom) : 1, MIN_ZOOM, MAX_ZOOM),
      },
    };
  }
  async function loadState() {
    let raw = null;
    try { raw = await dbOp('meta', 'readonly', (s) => s.get('state')); } catch { /* fallback below */ }
    let recovered = false;
    if (!validState(raw)) {
      try {
        const backup = JSON.parse(localStorage.getItem(BACKUP_KEY) || 'null');
        if (validState(backup)) { raw = backup; recovered = true; }
      } catch { /* ignore */ }
    }
    if (validState(raw)) {
      state = normalizeState(raw);
      if (recovered) { showToast('已从本地备份恢复笔记', 'info'); scheduleSave(50); }
      return;
    }
    state = {
      version: 1,
      notes: [{ id: uid(), title: '欢迎使用拾笺', titleMode: 'auto', content: WELCOME_HTML, createdAt: Date.now(), updatedAt: Date.now() }],
      activeId: null,
      settings: { theme: null, fontSize: DEFAULT_FONT, pageZoom: 1 },
    };
    state.activeId = state.notes[0].id;
    await saveNow();
  }
  function snapshot() {
    if (editor && state) syncActiveNote();
    return state;
  }
  function scheduleSave(delay = 320) {
    setSaveStatus('saving');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { void saveNow(); }, delay);
  }
  async function saveNow() {
    clearTimeout(saveTimer);
    if (!state) return true;
    const data = JSON.stringify(state);
    saveChain = saveChain.then(async () => {
      try {
        await dbOp('meta', 'readwrite', (s) => s.put(JSON.parse(data), 'state'));
        try { localStorage.setItem(BACKUP_KEY, data); } catch { /* quota */ }
        setSaveStatus('saved');
        return true;
      } catch (err) {
        try {
          localStorage.setItem(BACKUP_KEY, data);
          setSaveStatus('saved');
          showToast('内部存储受限，已暂存到浏览器备份', 'error');
          return true;
        } catch {
          setSaveStatus('error');
          showToast('保存失败，请检查设备存储空间', 'error');
          return false;
        }
      }
    });
    return saveChain;
  }
  function setSaveStatus(kind) {
    const node = el.saveState;
    node.classList.toggle('error', kind === 'error');
    node.textContent = kind === 'saving' ? '保存中…' : kind === 'error' ? '保存失败 · 点此重试' : `已保存 ${new Date().toTimeString().slice(0, 5)}`;
  }

  // =========================================================================
  // HTML sanitization & image hydration
  // =========================================================================
  function cleanCssLength(str) {
    const m = LENGTH_RE.exec(String(str || '').trim());
    if (!m) return '';
    const value = parseFloat(m[0]);
    if (!Number.isFinite(value) || value <= 0 || value > 10000) return '';
    return m[0].toLowerCase();
  }
  function cleanNode(node) {
    if (node.nodeType === Node.TEXT_NODE) return escapeHtml(node.textContent);
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const tag = node.tagName.toUpperCase();
    if (!ALLOWED_TAGS.has(tag)) return Array.from(node.childNodes).map(cleanNode).join('');
    if (tag === 'BR') return '<br>';
    if (tag === 'IMG') {
      const id = node.getAttribute('data-img') || '';
      if (!IMG_ID_RE.test(id)) return '';
      const size = node.getAttribute('data-size');
      const sizeAttr = size === 's' || size === 'm' || size === 'l' ? ` data-size="${size}"` : '';
      const style = node.getAttribute('style') || '';
      const w = cleanCssLength(/width\s*:\s*([^;]+)/i.exec(style)?.[1]);
      const h = cleanCssLength(/height\s*:\s*([^;]+)/i.exec(style)?.[1]);
      const parts = [];
      if (w) parts.push(`width:${w}`);
      if (h) parts.push(`height:${h}`);
      const styleAttr = parts.length ? ` style="${parts.join(';')}"` : '';
      return `<img data-img="${id}"${sizeAttr}${styleAttr} draggable="false">`;
    }
    const inner = Array.from(node.childNodes).map(cleanNode).join('');
    const lower = tag.toLowerCase();
    return `<${lower}>${inner}</${lower}>`;
  }
  function sanitizeFragment(fragment) {
    const out = document.createDocumentFragment();
    const holder = document.createElement('div');
    holder.appendChild(fragment);
    const wrapper = document.createElement('div');
    wrapper.innerHTML = Array.from(holder.childNodes).map(cleanNode).join('');
    while (wrapper.firstChild) out.appendChild(wrapper.firstChild);
    return out;
  }
  function sanitizeHtml(html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = String(html || '');
    return Array.from(tpl.content.childNodes).map(cleanNode).join('');
  }
  function textToHtml(text) {
    return String(text || '').split(/\r?\n/).map((line) => line ? `<p>${escapeHtml(line)}</p>` : '<p><br></p>').join('');
  }
  async function hydrateImages(root = editor) {
    const imgs = Array.from(root.querySelectorAll('img[data-img]'));
    await Promise.all(imgs.map(async (img) => {
      const id = img.getAttribute('data-img');
      const url = await getImageUrl(id);
      if (!url) { img.classList.add('broken'); img.alt = '图片文件缺失'; return; }
      img.classList.remove('broken');
      if (img.getAttribute('src') !== url) img.setAttribute('src', url);
    }));
  }
  function deriveTitleFromEditor() {
    const text = (editor.innerText || '').trim().replace(/\s+/g, ' ');
    if (text) return text.slice(0, 18);
    return editor.querySelector('img[data-img]') ? '图片笔记' : '未命名笔记';
  }
  function deriveTitleFromHtml(html) {
    const d = document.createElement('div');
    d.innerHTML = String(html || '');
    const text = (d.textContent || '').trim().replace(/\s+/g, ' ');
    if (text) return text.slice(0, 18);
    return d.querySelector('img[data-img]') ? '图片笔记' : '未命名笔记';
  }
  function activeNote() { return state && state.notes.find((n) => n.id === state.activeId); }
  function syncActiveNote() {
    const note = activeNote();
    if (!note || !editor) return;
    note.content = sanitizeHtml(editor.innerHTML);
    if (note.titleMode !== 'manual') note.title = deriveTitleFromEditor();
    note.updatedAt = Date.now();
    updateTopbarTitle();
  }
  function updateTopbarTitle() {
    const note = activeNote();
    if (!note) return;
    el.topbarTitle.textContent = note.title || '未命名笔记';
    const tab = Array.from(el.tabs.querySelectorAll('.tab')).find((t) => t.dataset.id === note.id);
    const label = tab?.querySelector('.tab-label');
    if (label && label.textContent !== note.title) label.textContent = note.title || '未命名笔记';
  }
  function updateStats() {
    if (!editor || !state) return;
    const text = (editor.innerText || '').replace(/\s/g, '');
    el.statWords.textContent = `${text.length} 字`;
    el.statImages.textContent = `${editor.querySelectorAll('img[data-img]').length} 图`;
  }
  function afterEditorMutation() {
    updateStats();
    updatePlaceholder();
    scheduleSave();
    if (findState.open) scheduleFindRefresh();
  }
  function updatePlaceholder() {
    const empty = !editor.textContent.trim() && !editor.querySelector('img[data-img]') && !editor.querySelector('br');
    el.placeholder.hidden = !empty;
  }

  // =========================================================================
  // Theme, font & page zoom
  // =========================================================================
  function systemTheme() { return systemDark.matches ? 'dark' : 'light'; }
  function applyTheme(theme, opts = {}) {
    const next = theme === 'dark' || theme === 'light' ? theme : systemTheme();
    document.documentElement.dataset.theme = next;
    el.themeIcon.setAttribute('href', next === 'dark' ? '#i-sun' : '#i-moon');
    el.themeToggle.title = next === 'dark' ? '切换到浅色模式' : '切换到深色模式';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = next === 'dark' ? '#1a1d1a' : '#fbfaf6';
    if (opts.persist && state) { state.settings.theme = next; scheduleSave(120); }
  }
  function applyFontSize(px, opts = {}) {
    const value = clamp(Math.round(Number(px) * 2) / 2, MIN_FONT, MAX_FONT);
    document.documentElement.style.setProperty('--font-px', String(value));
    el.fontBtnValue.textContent = `${formatFont(value)}px`;
    el.fontPreview.textContent = `拾笺笔记 Aa ${formatFont(value)}px`;
    if (document.activeElement !== el.fontInput) el.fontInput.value = formatFont(value);
    el.fontRange.value = String(value);
    el.fontPresets.querySelectorAll('.chip').forEach((chip) => chip.classList.toggle('active', Math.abs(Number(chip.dataset.font) - value) < 0.01));
    if (state) { state.settings.fontSize = value; if (opts.persist !== false) scheduleSave(120); }
  }
  function applyPageZoom(z, opts = {}) {
    const value = clamp(Math.round(Number(z) * 100) / 100, MIN_ZOOM, MAX_ZOOM);
    document.documentElement.style.setProperty('--page-zoom', String(value));
    const label = `${Math.round(value * 100)}%`;
    el.zoomValue.textContent = label;
    el.zoomBig.textContent = label;
    el.zoomPresets.querySelectorAll('.chip').forEach((chip) => chip.classList.toggle('active', Math.abs(Number(chip.dataset.zoom) - value) < 0.001));
    if (state) { state.settings.pageZoom = value; if (opts.persist !== false) scheduleSave(120); }
  }
  function zoomStep(dir) {
    const cur = state.settings.pageZoom;
    const next = dir > 0 ? ZOOM_STEPS.find((v) => v > cur + 0.001) : [...ZOOM_STEPS].reverse().find((v) => v < cur - 0.001);
    if (next !== undefined) applyPageZoom(next);
  }
  function fontStep(dir) { applyFontSize(state.settings.fontSize + dir * 0.5); }

  // =========================================================================
  // Notes & tabs
  // =========================================================================
  function renderTabs() {
    el.tabs.innerHTML = '';
    for (const note of state.notes) {
      const btn = document.createElement('div');
      btn.className = `tab${note.id === state.activeId ? ' active' : ''}`;
      btn.dataset.id = note.id;
      btn.setAttribute('role', 'tab');
      btn.innerHTML = `<span class="tab-label"></span><button class="tab-close" type="button" aria-label="删除笔记"><svg class="icon"><use href="#i-close"/></svg></button>`;
      btn.querySelector('.tab-label').textContent = note.title || '未命名笔记';
      btn.addEventListener('click', (e) => {
        if (e.target.closest('.tab-close')) return;
        switchNote(note.id);
      });
      btn.querySelector('.tab-close').addEventListener('click', (e) => { e.stopPropagation(); confirmDeleteNote(note.id); });
      let pressTimer = null;
      const startPress = () => { pressTimer = setTimeout(() => { pressTimer = null; startRename(note.id); }, 480); };
      const cancelPress = () => { clearTimeout(pressTimer); pressTimer = null; };
      btn.addEventListener('pointerdown', (e) => { if (!e.target.closest('.tab-close')) startPress(); });
      btn.addEventListener('pointerup', cancelPress);
      btn.addEventListener('pointermove', cancelPress);
      btn.addEventListener('pointercancel', cancelPress);
      el.tabs.appendChild(btn);
    }
    const active = el.tabs.querySelector('.tab.active');
    if (active) active.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    updateTopbarTitle();
    updateStats();
  }
  function remountEditor() {
    const note = activeNote();
    editor.innerHTML = sanitizeHtml(note ? note.content : '');
    void hydrateImages(editor);
    updatePlaceholder();
    updateStats();
    updateTopbarTitle();
    clearSelectedImage();
    el.editorScroll.scrollTop = 0;
    if (findState.open) refreshFind();
  }
  function switchNote(id) {
    if (id === state.activeId) return;
    syncActiveNote();
    state.activeId = id;
    renderTabs();
    remountEditor();
    scheduleSave(120);
  }
  function createNote() {
    syncActiveNote();
    const note = { id: uid(), title: '未命名笔记', titleMode: 'auto', content: '', createdAt: Date.now(), updatedAt: Date.now() };
    state.notes.push(note);
    state.activeId = note.id;
    renderTabs();
    remountEditor();
    focusEditor();
    scheduleSave(120);
  }
  function closeNote() { confirmDeleteNote(state.activeId); }
  async function confirmDeleteNote(id) {
    const note = state.notes.find((n) => n.id === id);
    if (!note) return;
    if (state.notes.length === 1 && !(note.content || '').trim()) {
      showToast('至少保留一篇笔记', 'info');
      return;
    }
    const ok = await showModal({
      title: '删除这篇笔记？',
      body: `「${escapeHtml(note.title || '未命名笔记')}」删除后无法恢复，其中的图片引用也会从笔记中移除。`,
      actions: [{ label: '取消', value: false }, { label: '删除', value: true, danger: true }],
    });
    if (!ok) return;
    const idx = state.notes.findIndex((n) => n.id === id);
    if (idx < 0) return;
    state.notes.splice(idx, 1);
    if (state.notes.length === 0) {
      state.notes.push({ id: uid(), title: '未命名笔记', titleMode: 'auto', content: '', createdAt: Date.now(), updatedAt: Date.now() });
    }
    if (state.activeId === id) state.activeId = state.notes[Math.min(idx, state.notes.length - 1)].id;
    renderTabs();
    remountEditor();
    scheduleSave(80);
    showToast('笔记已删除', 'info');
  }
  async function startRename(id) {
    const note = state.notes.find((n) => n.id === id);
    if (!note) return;
    const title = await showModal({
      title: '重命名笔记',
      body: `<input class="modal-input" id="modal-rename-input" type="text" maxlength="60" value="${escapeHtml(note.title || '')}" placeholder="输入笔记标题">`,
      actions: [{ label: '取消', value: null }, { label: '保存', value: 'ok', primary: true }],
      onOpen: () => { const inp = $('modal-rename-input'); inp?.focus(); inp?.select(); },
    });
    if (title !== 'ok') return;
    const val = ($('modal-rename-input')?.value || '').trim() || deriveTitleFromHtml(note.content);
    note.title = val;
    note.titleMode = 'manual';
    renderTabs();
    scheduleSave(80);
  }

  // =========================================================================
  // Formatting & selection
  // =========================================================================
  function focusEditor() {
    editor.focus({ preventScroll: true });
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }
  function execFormat(cmd, value) {
    editor.focus({ preventScroll: true });
    document.execCommand(cmd, false, value);
    updateToolbarState();
    afterEditorMutation();
  }
  function updateToolbarState() {
    el.toolbar.querySelectorAll('[data-cmd]').forEach((btn) => {
      const cmd = btn.dataset.cmd;
      let on = false;
      try { on = document.queryCommandState(cmd); } catch { /* ignore */ }
      btn.classList.toggle('active', on);
    });
  }
  function getCaretBlock() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !editor.contains(sel.getRangeAt(0).commonAncestorContainer)) return null;
    let node = sel.getRangeAt(0).startContainer;
    while (node && node !== editor && !(node.nodeType === 1 && ['P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'BLOCKQUOTE'].includes(node.tagName))) node = node.parentNode;
    return node && node !== editor ? node : null;
  }
  function setCaretAfter(node) {
    const range = document.createRange();
    range.setStartAfter(node);
    range.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    editor.focus({ preventScroll: true });
  }

  // =========================================================================
  // Images
  // =========================================================================
  async function insertImageBlob(blob) {
    if (!blob || !blob.size) return;
    if (blob.size > MAX_IMAGE_BYTES) { showToast('图片超过 40 MB，无法插入', 'error'); return; }
    let id;
    try { id = await saveImageBlob(blob); }
    catch { showToast('图片保存失败，请检查存储空间', 'error'); return; }
    const img = document.createElement('img');
    img.setAttribute('data-img', id);
    img.dataset.size = 'm';
    img.draggable = false;
    img.setAttribute('src', urlCache.get(id) || '');
    const block = document.createElement('p');
    block.appendChild(img);
    const after = document.createElement('p');
    after.appendChild(document.createElement('br'));
    const caretBlock = getCaretBlock();
    if (caretBlock && caretBlock.parentNode === editor) caretBlock.after(block, after);
    else { editor.appendChild(block); editor.appendChild(after); }
    setCaretAfter(img);
    syncActiveNote();
    afterEditorMutation();
    selectImage(img);
    showToast('图片已插入', 'info', 1600);
  }
  function selectImage(img) {
    clearSelectedImage();
    if (!img || !editor.contains(img)) return;
    selectedImage = img;
    img.classList.add('selected');
    el.imageToolbar.hidden = false;
    el.imageToolbar.querySelectorAll('[data-size]').forEach((btn) => {
      btn.classList.toggle('active', (img.getAttribute('data-size') || (img.style.width ? '' : 'auto')) === btn.dataset.size);
    });
    updateImageToolbarPosition();
  }
  function clearSelectedImage() {
    if (selectedImage) selectedImage.classList.remove('selected');
    selectedImage = null;
    el.imageToolbar.hidden = true;
  }
  function updateImageToolbarPosition() {
    const findH = el.findBar.hidden ? 0 : el.findBar.getBoundingClientRect().height;
    el.imageToolbar.style.bottom = `calc(${2.5 + findH / 16}rem + env(safe-area-inset-bottom))`;
  }
  function setSelectedImageSize(size) {
    if (!selectedImage || !editor.contains(selectedImage)) return;
    const img = selectedImage;
    img.style.width = '';
    img.style.height = '';
    if (size === 'auto') img.removeAttribute('data-size');
    else if (size === 's' || size === 'm' || size === 'l') img.dataset.size = size;
    else return;
    syncActiveNote();
    afterEditorMutation();
    selectImage(img);
  }
  function removeSelectedImage() {
    if (!selectedImage || !editor.contains(selectedImage)) return;
    selectedImage.remove();
    clearSelectedImage();
    syncActiveNote();
    afterEditorMutation();
    showToast('已删除图片', 'info', 1500);
  }
  async function handleFiles(files) {
    const list = Array.from(files || []).filter((f) => f && f.type.startsWith('image/'));
    for (const file of list) await insertImageBlob(file);
  }
  async function handlePaste(e) {
    if (!editor.contains(e.target)) return;
    const cd = e.clipboardData;
    if (!cd) return;
    const images = [];
    for (const item of Array.from(cd.items || [])) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) images.push(f);
      }
    }
    if (images.length) {
      e.preventDefault();
      await handleFiles(images);
      return;
    }
    const html = cd.getData('text/html');
    if (html) {
      e.preventDefault();
      const clean = sanitizeFragment(parseHtmlFragment(html));
      insertFragment(clean);
      return;
    }
    const text = cd.getData('text/plain');
    if (text) {
      e.preventDefault();
      document.execCommand('insertText', false, text);
      afterEditorMutation();
    }
  }
  function parseHtmlFragment(html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    return tpl.content;
  }
  function insertFragment(fragment) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !editor.contains(sel.getRangeAt(0).commonAncestorContainer)) {
      editor.appendChild(fragment);
    } else {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      range.insertNode(fragment);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    void hydrateImages(editor);
    syncActiveNote();
    afterEditorMutation();
  }

  // =========================================================================
  // Sheets (menus, font, zoom, custom size)
  // =========================================================================
  const SHEETS = ['more-menu', 'font-sheet', 'zoom-sheet', 'size-sheet'];
  function closeSheets() {
    SHEETS.forEach((id) => { el[id].hidden = true; });
    el.sheetBackdrop.hidden = true;
    if (selectedImage && editor && editor.contains(selectedImage)) el.imageToolbar.hidden = false;
  }
  function openSheet(id) {
    closeSheets();
    closeAllFind();
    hideToast();
    el.imageToolbar.hidden = true; // keep selectedImage reference for size/crop sheets
    el[id].hidden = false;
    el.sheetBackdrop.hidden = false;
  }
  function buildMoreMenu() {
    const items = [
      { icon: 'i-image', label: '插入图片（相册 / 拍照）', action: 'pick-image' },
      { icon: 'i-import', label: '导入 .txt 文本文件', action: 'import-text' },
      { icon: 'i-export', label: '导出为 HTML（含图片）', action: 'export-html' },
      { icon: 'i-export', label: '导出为 TXT 文本', action: 'export-text' },
      { icon: 'i-print', label: '打印当前笔记', action: 'print' },
      { sep: true, icon: 'i-keyboard', label: '安装到主屏幕', action: 'install' },
      { icon: 'i-folder', label: '存储与备份说明', action: 'storage' },
      { icon: 'i-more', label: '关于拾笺笔记', action: 'about' },
    ];
    el.moreList.innerHTML = '';
    for (const item of items) {
      if (item.sep) {
        const sep = document.createElement('div');
        sep.style.height = '1px';
        sep.style.background = 'var(--border)';
        sep.style.margin = '0.375rem 0';
        el.moreList.appendChild(sep);
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'menu-row';
      btn.innerHTML = `${svgIcon(item.icon)}<span></span>`;
      btn.querySelector('span').textContent = item.label;
      btn.addEventListener('click', () => { closeSheets(); void runAction(item.action); });
      el.moreList.appendChild(btn);
    }
  }
  function svgIcon(id) { return `<svg class="icon"><use href="#${id}"/></svg>`; }

  async function runAction(action, arg) {
    switch (action) {
      case 'pick-image': el.imageFileInput.value = ''; el.imageFileInput.click(); break;
      case 'import-text': el.textFileInput.value = ''; el.textFileInput.click(); break;
      case 'export-html': await exportHtml(); break;
      case 'export-text': await exportText(); break;
      case 'print': closeSheets(); window.print(); break;
      case 'install': await installApp(); break;
      case 'storage':
        await showModal({
          title: '数据保存在哪里',
          body: '所有笔记和图片都保存在这台设备的浏览器本地存储（IndexedDB）中，<b>不上传、不联网</b>。<br><br>「安装到主屏幕」后数据会独立保存，不容易被浏览器清理。<br><br><b>备份 / 换手机</b>：用「导出为 HTML」把带图的笔记存成文件带走；纯文字可导出 TXT。请勿清除本应用的网站数据，否则笔记会丢失。',
          actions: [{ label: '知道了', value: true, primary: true }],
        });
        break;
      case 'about':
        await showModal({
          title: '关于拾笺笔记',
          body: '版本 v1.1.0 · MIT 开源<br>顶部标签切换、连续不分页、可贴截图并裁剪的轻量离线笔记。<br><br>项目地址：github.com/jack3582-eng/shijian-notes',
          actions: [{ label: '关闭', value: true, primary: true }],
        });
        break;
      default: break;
    }
  }
  async function installApp() {
    if (installPrompt) {
      installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      installPrompt = null;
      if (choice.outcome === 'accepted') showToast('已添加到主屏幕', 'info');
      return;
    }
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent);
    if (ios) {
      await showModal({
        title: '添加到主屏幕（iPhone / iPad）',
        body: '1. 点击 Safari 底部/顶部的 <b>分享</b> 按钮（方框带向上箭头）<br>2. 向下滑动，选择 <b>「添加到主屏幕」</b><br>3. 点右上角「添加」<br><br>之后从主屏幕图标打开即可全屏使用，支持离线。',
        actions: [{ label: '知道了', value: true, primary: true }],
      });
    } else {
      await showModal({
        title: '安装到主屏幕（Android）',
        body: '在 Chrome 中点击右上角 <b>⋮</b> 菜单，选择 <b>「安装应用」</b> 或 <b>「添加到主屏幕」</b>。<br><br>如果菜单里没有该选项，请确认是通过 https 地址打开的页面。安装后可像普通 App 一样全屏、离线使用。',
        actions: [{ label: '知道了', value: true, primary: true }],
      });
    }
  }

  // ----- Custom size -----
  let sizeMode = 'percent';
  function editorContentWidth() {
    return Math.max(200, editor.getBoundingClientRect().width || 320);
  }
  function openSizeSheet() {
    if (!selectedImage || !editor.contains(selectedImage)) return;
    const img = selectedImage;
    const iw = img.naturalWidth || 1;
    const ih = img.naturalHeight || 1;
    sizeMode = 'percent';
    const curPct = img.style.width && /%$/.test(img.style.width) ? parseFloat(img.style.width) :
      img.dataset.size === 's' ? 38 : img.dataset.size === 'm' ? 62 : img.dataset.size === 'l' ? 100 : 100;
    el.sizePctRange.value = String(clamp(Math.round(curPct), 5, 100));
    el.sizePctInput.value = String(clamp(Math.round(curPct), 5, 100));
    el.sizePctLabel.textContent = `${clamp(Math.round(curPct), 5, 100)}%`;
    el.sizeWInput.value = String(Math.round(iw * clamp(curPct, 5, 100) / 100));
    el.sizeHInput.value = String(Math.round(ih * clamp(curPct, 5, 100) / 100));
    setSizeMode('percent');
    updateSizeInfo();
    openSheet('size-sheet');
  }
  function setSizeMode(mode) {
    sizeMode = mode;
    el.sizeMode.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    el.sizePercentBlock.hidden = mode !== 'percent';
    el.sizePxBlock.hidden = mode !== 'px';
    updateSizeInfo();
  }
  function getSizePercent() { return clamp(Math.round(Number(el.sizePctInput.value) || 60), 5, 100); }
  function updateSizeInfo() {
    if (!selectedImage) return;
    const iw = selectedImage.naturalWidth || 1;
    const ih = selectedImage.naturalHeight || 1;
    const maxW = editorContentWidth();
    let w, h;
    if (sizeMode === 'percent') {
      const pct = getSizePercent();
      w = Math.min(maxW, maxW * pct / 100);
      h = w * ih / iw;
      el.sizePctLabel.textContent = `${pct}%`;
      el.sizePctRange.value = String(pct);
    } else {
      w = clamp(Number(el.sizeWInput.value) || iw, 20, 6000);
      h = clamp(Number(el.sizeHInput.value) || ih, 20, 6000);
    }
    el.sizeInfo.textContent = `在笔记中约显示为 ${Math.round(w)} × ${Math.round(h)} px（原图 ${iw} × ${ih} px）`;
  }
  function applyCustomSize() {
    if (!selectedImage || !editor.contains(selectedImage)) return;
    const img = selectedImage;
    const iw = img.naturalWidth || 1;
    const ih = img.naturalHeight || 1;
    img.removeAttribute('data-size');
    img.style.width = '';
    img.style.height = '';
    if (sizeMode === 'percent') {
      const pct = getSizePercent();
      img.style.width = `${pct}%`;
    } else {
      const w = clamp(Math.round(Number(el.sizeWInput.value) || iw), 20, 6000);
      const h = clamp(Math.round(Number(el.sizeHInput.value) || ih), 20, 6000);
      img.style.width = `${w}px`;
      img.style.height = el.sizeLock.checked ? 'auto' : `${h}px`;
    }
    closeSheets();
    syncActiveNote();
    afterEditorMutation();
    selectImage(img);
    showToast('图片尺寸已更新', 'info', 1600);
  }
  async function resetImageSize() {
    if (!selectedImage || !editor.contains(selectedImage)) return;
    const img = selectedImage;
    img.style.width = '';
    img.style.height = '';
    img.removeAttribute('data-size');
    closeSheets();
    syncActiveNote();
    afterEditorMutation();
    selectImage(img);
    showToast('已恢复原始显示宽度', 'info', 1600);
  }

  // =========================================================================
  // Crop workspace (Pointer Events for touch + mouse)
  // =========================================================================
  function cropRatioValue() {
    const r = el.cropRatios.querySelector('.crop-ratio.active')?.dataset.ratio || 'free';
    if (r === 'free') return null;
    if (r === 'orig') return cropState.iw / cropState.ih;
    const [a, b] = r.split(':').map(Number);
    return a / b;
  }
  function clampCropRect(rect, ratio) {
    const { iw, ih } = cropState;
    let w = clamp(rect.w, 12, iw);
    let h = clamp(rect.h, 12, ih);
    if (ratio) {
      if (Math.abs(w / h - ratio) > 0.001) {
        if (w / ratio <= ih) h = w / ratio;
        else { w = h * ratio; h = w / ratio; }
      }
    }
    w = Math.min(w, iw);
    h = Math.min(h, ih);
    if (ratio) { if (w / ratio > ih) { w = ih * ratio; h = ih; } else h = w / ratio; }
    let x = clamp(rect.x, 0, iw - w);
    let y = clamp(rect.y, 0, ih - h);
    return { x, y, w, h };
  }
  function openCrop() {
    if (!selectedImage || !editor.contains(selectedImage)) return;
    const img = selectedImage;
    const id = img.getAttribute('data-img');
    if (!IMG_ID_RE.test(id)) return;
    closeSheets();
    closeAllFind();
    hideToast();
    clearSelectedImage();
    el.cropImage.src = urlCache.get(id) || '';
    el.cropRoot.hidden = false;
    el.cropApply.disabled = false;
    el.cropApply.textContent = '应用裁剪';
    const fit = () => {
      const iw = el.cropImage.naturalWidth;
      const ih = el.cropImage.naturalHeight;
      if (!iw || !ih) return;
      const stage = el.cropStage.getBoundingClientRect();
      const scale = Math.min((stage.width - 16) / iw, (stage.height - 16) / ih);
      const dw = iw * scale, dh = ih * scale;
      el.cropImage.style.width = `${dw}px`;
      el.cropImage.style.height = `${dh}px`;
      cropState = { imgEl: img, imgId: id, iw, ih, scale, left: (stage.width - dw) / 2, top: (stage.height - dh) / 2, rect: { x: 0, y: 0, w: iw, h: ih }, gesture: null };
      el.cropRatios.querySelectorAll('.crop-ratio').forEach((b) => b.classList.toggle('active', b.dataset.ratio === 'free'));
      renderCropBox();
    };
    if (el.cropImage.complete && el.cropImage.naturalWidth) fit();
    else el.cropImage.onload = fit;
  }
  function closeCropDialog() {
    el.cropRoot.hidden = true;
    cropState = null;
  }
  function renderCropBox() {
    if (!cropState) return;
    const { rect, scale, left, top, iw, ih } = cropState;
    el.cropBox.style.left = `${left + rect.x * scale}px`;
    el.cropBox.style.top = `${top + rect.y * scale}px`;
    el.cropBox.style.width = `${rect.w * scale}px`;
    el.cropBox.style.height = `${rect.h * scale}px`;
    el.cropDims.textContent = `${Math.round(rect.w)} × ${Math.round(rect.h)} px`;
  }
  function onCropPointerDown(e) {
    if (!cropState) return;
    const handle = e.target.closest('.handle');
    const mode = handle ? handle.dataset.h : 'move';
    e.preventDefault();
    e.stopPropagation();
    (handle || el.cropBox).setPointerCapture(e.pointerId);
    cropState.gesture = {
      mode, startX: e.clientX, startY: e.clientY,
      origin: { ...cropState.rect },
    };
  }
  function onCropPointerMove(e) {
    if (!cropState || !cropState.gesture) return;
    e.preventDefault();
    const g = cropState.gesture;
    const dx = (e.clientX - g.startX) / cropState.scale;
    const dy = (e.clientY - g.startY) / cropState.scale;
    const o = g.origin;
    const { iw, ih } = cropState;
    const ratio = cropRatioValue();
    let rect;
    if (g.mode === 'move') {
      rect = { x: clamp(o.x + dx, 0, iw - o.w), y: clamp(o.y + dy, 0, ih - o.h), w: o.w, h: o.h };
    } else {
      const hasN = g.mode.includes('n'), hasS = g.mode.includes('s'), hasW = g.mode.includes('w'), hasE = g.mode.includes('e');
      let x = o.x, y = o.y, w = o.w, h = o.h;
      if (hasE) w = clamp(o.w + dx, 12, iw - o.x);
      if (hasW) { const nx = clamp(o.x + dx, 0, o.x + o.w - 12); w = o.w + (o.x - nx); x = nx; }
      if (hasS) h = clamp(o.h + dy, 12, ih - o.y);
      if (hasN) { const ny = clamp(o.y + dy, 0, o.y + o.h - 12); h = o.h + (o.y - ny); y = ny; }
      if (ratio) {
        if (hasW || hasE) { h = w / ratio; if (hasN) y = o.y + o.h - h; if (y < 0) { h += y; y = 0; w = h * ratio; } }
        else { w = h * ratio; if (hasW) x = o.x + o.w - w; if (x < 0) { w += x; x = 0; h = w / ratio; } }
      }
      rect = clampCropRect({ x, y, w, h }, ratio);
    }
    cropState.rect = rect;
    renderCropBox();
  }
  function onCropPointerUp(e) {
    if (!cropState) return;
    cropState.gesture = null;
    try { (e.target.closest('.handle') || el.cropBox).releasePointerCapture(e.pointerId); } catch { /* ignore */ }
  }
  function selectCropRatio(ratio) {
    if (!cropState) return;
    el.cropRatios.querySelectorAll('.crop-ratio').forEach((b) => b.classList.toggle('active', b.dataset.ratio === ratio));
    const val = cropRatioValue();
    if (!val) return;
    const r = cropState.rect;
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    let w = Math.min(cropState.iw, r.w, cropState.ih * val);
    let h = w / val;
    if (h > cropState.ih) { h = cropState.ih; w = h * val; }
    cropState.rect = clampCropRect({ x: cx - w / 2, y: cy - h / 2, w, h }, val);
    renderCropBox();
  }
  async function applyCrop() {
    if (!cropState || cropState.saving) return;
    const { imgEl, imgId, iw, ih } = cropState;
    const r = cropState.rect;
    const sx = clamp(Math.round(r.x), 0, iw - 1);
    const sy = clamp(Math.round(r.y), 0, ih - 1);
    const sw = clamp(Math.round(r.w), 1, iw - sx);
    const sh = clamp(Math.round(r.h), 1, ih - sy);
    cropState.saving = true;
    el.cropApply.disabled = true;
    el.cropApply.textContent = '处理中…';
    try {
      const blob = await getImageBlob(imgId);
      if (!blob) throw new Error('找不到原图');
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
      if (bitmap.close) bitmap.close();
      const outBlob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
      if (!outBlob) throw new Error('无法生成裁剪结果');
      const newId = await saveImageBlob(outBlob);
      const savedWidth = imgEl.style.width;
      const savedSize = imgEl.getAttribute('data-size') || 'm';
      imgEl.setAttribute('data-img', newId);
      imgEl.style.width = savedWidth;
      imgEl.style.height = '';
      if (!savedWidth) imgEl.dataset.size = savedSize;
      closeCropDialog();
      await hydrateImages(editor);
      syncActiveNote();
      afterEditorMutation();
      selectImage(imgEl);
      showToast(`已裁剪为 ${sw} × ${sh} px`, 'info', 2000);
    } catch (err) {
      cropState.saving = false;
      el.cropApply.disabled = false;
      el.cropApply.textContent = '应用裁剪';
      showToast(`裁剪失败：${err.message || '无法处理图片'}`, 'error', 3000);
    }
  }

  // =========================================================================
  // Find & replace
  // =========================================================================
  function collectTextMap() {
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const p = node.parentElement;
        if (p && (p.tagName === 'SCRIPT' || p.tagName === 'STYLE')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const nodes = [];
    let text = '';
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      nodes.push({ node: n, start: text.length, end: text.length + n.nodeValue.length });
      text += n.nodeValue;
    }
    return { nodes, text };
  }
  function rangeForOffset(map, start, end) {
    const range = document.createRange();
    let s = null, e = null;
    for (const item of map.nodes) {
      if (!s && start <= item.end && start >= item.start) s = { node: item.node, off: start - item.start };
      if (!e && end <= item.end && end >= item.start) e = { node: item.node, off: end - item.start };
      if (s && e) break;
    }
    if (!s || !e) return null;
    range.setStart(s.node, s.off);
    range.setEnd(e.node, e.off);
    return range;
  }
  function scheduleFindRefresh() {
    clearTimeout(findState.refreshTimer);
    findState.refreshTimer = setTimeout(refreshFind, 120);
  }
  function refreshFind() {
    const q = el.findInput.value;
    findState.matches = [];
    findState.current = -1;
    if (!q) { el.findCount.textContent = ''; clearFindHighlights(); return; }
    const map = collectTextMap();
    const lower = map.text.toLowerCase();
    const needle = q.toLowerCase();
    let pos = 0;
    while ((pos = lower.indexOf(needle, pos)) !== -1) {
      findState.matches.push([pos, pos + q.length]);
      pos += Math.max(1, q.length);
      if (findState.matches.length > 500) break;
    }
    if (findState.matches.length) {
      findState.current = 0;
      gotoMatch(0, false);
      el.findCount.textContent = `1/${findState.matches.length}`;
    } else {
      el.findCount.textContent = '无结果';
      clearFindHighlights();
    }
  }
  function clearFindHighlights() {
    if (CSS.highlights) {
      CSS.highlights.delete('find-match');
      CSS.highlights.delete('find-current');
    }
  }
  function gotoMatch(idx, scroll = true) {
    if (!findState.matches.length) return;
    const i = ((idx % findState.matches.length) + findState.matches.length) % findState.matches.length;
    findState.current = i;
    el.findCount.textContent = `${i + 1}/${findState.matches.length}`;
    const map = collectTextMap();
    const [s, e] = findState.matches[i];
    const range = rangeForOffset(map, s, e);
    if (!range) return;
    if (CSS.highlights && window.Highlight) {
      const others = findState.matches.map(([a, b]) => rangeForOffset(map, a, b)).filter(Boolean);
      CSS.highlights.set('find-match', new Highlight(...others));
      CSS.highlights.set('find-current', new Highlight(range));
    } else {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }
    if (scroll) {
      const rect = range.getBoundingClientRect();
      if (rect.top < 60 || rect.bottom > window.innerHeight - 100) {
        el.editorScroll.scrollTop += rect.top - el.editorScroll.getBoundingClientRect().top - 120;
      }
    }
  }
  function replaceCurrentMatch() {
    if (!findState.matches.length || findState.current < 0) return;
    const replacement = el.replaceInput.value;
    const idx = findState.current;
    const [s, e] = findState.matches[idx];
    const map = collectTextMap();
    const range = rangeForOffset(map, s, e);
    if (!range) return;
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    editor.focus({ preventScroll: true });
    document.execCommand('insertText', false, replacement);
    findState.matches.splice(idx, 1);
    syncActiveNote();
    afterEditorMutation();
    if (findState.matches.length) gotoMatch(Math.min(idx, findState.matches.length - 1));
    else { el.findCount.textContent = '无结果'; clearFindHighlights(); }
  }
  function replaceAllMatches() {
    const q = el.findInput.value;
    if (!q) return;
    const replacement = el.replaceInput.value;
    const map = collectTextMap();
    const count = findState.matches.length;
    if (!count) return;
    // Replace from end to start so offsets stay valid.
    for (let i = findState.matches.length - 1; i >= 0; i--) {
      const [s, e] = findState.matches[i];
      const range = rangeForOffset(map, s, e);
      if (!range) continue;
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      document.execCommand('insertText', false, replacement);
    }
    syncActiveNote();
    closeAllFind();
    afterEditorMutation();
    showToast(`已替换 ${count} 处`, 'info', 1800);
  }
  function openFind() {
    hideToast();
    clearSelectedImage();
    closeSheets();
    findState.open = true;
    el.findBar.hidden = false;
    updateImageToolbarPosition();
    el.findInput.focus();
    el.findInput.select();
    refreshFind();
  }
  function closeAllFind() {
    findState.open = false;
    el.findBar.hidden = true;
    el.replaceRow.hidden = true;
    clearFindHighlights();
    updateImageToolbarPosition();
  }

  // =========================================================================
  // Import / export
  // =========================================================================
  function downloadFile(filename, content, mime) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }
  function safeFilename(title) {
    return (title || '拾笺笔记').replace(/[\\/:*?"<>|]/g, '_').slice(0, 40);
  }
  async function decodeTextFile(file) {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let enc = 'utf-8';
    if (bytes[0] === 0xff && bytes[1] === 0xfe) enc = 'utf-16le';
    else if (bytes[0] === 0xfe && bytes[1] === 0xff) enc = 'utf-16be';
    else if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) enc = 'utf-8';
    else {
      try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      catch { try { new TextDecoder('gb18030').decode(bytes); enc = 'gb18030'; } catch { /* utf-8 fallback */ } }
    }
    return new TextDecoder(enc).decode(bytes).replace(/^\uFEFF/, '');
  }
  async function importTextFiles(files) {
    for (const file of Array.from(files || [])) {
      try {
        const text = await decodeTextFile(file);
        syncActiveNote();
        const note = {
          id: uid(), title: (file.name.replace(/\.txt$/i, '') || '导入的笔记').slice(0, 18),
          titleMode: 'manual', content: textToHtml(text), createdAt: Date.now(), updatedAt: Date.now(),
        };
        state.notes.push(note);
        state.activeId = note.id;
      } catch {
        showToast(`导入失败：${file.name}`, 'error');
      }
    }
    renderTabs();
    remountEditor();
    scheduleSave(80);
    showToast('文本已导入为新笔记', 'info');
  }
  async function htmlWithEmbeddedImages(html) {
    const holder = document.createElement('div');
    holder.innerHTML = html;
    const imgs = Array.from(holder.querySelectorAll('img[data-img]'));
    await Promise.all(imgs.map(async (img) => {
      const blob = await getImageBlob(img.getAttribute('data-img'));
      if (blob) img.setAttribute('src', await blobToDataUrl(blob));
      else img.remove();
      img.removeAttribute('data-img');
    }));
    return holder.innerHTML;
  }
  function plainTextFromEditor() {
    const clone = editor.cloneNode(true);
    clone.style.opacity = '0';
    clone.style.height = 'auto';
    clone.style.minHeight = '0';
    clone.style.overflow = 'visible';
    clone.style.position = 'absolute';
    document.body.appendChild(clone);
    clone.querySelectorAll('img').forEach((img) => img.replaceWith(document.createTextNode('［图片］')));
    const text = clone.innerText || clone.textContent || '';
    clone.remove();
    return text;
  }
  async function exportHtml() {
    syncActiveNote();
    const note = activeNote();
    const body = await htmlWithEmbeddedImages(note.content);
    const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(note.title)}</title>` +
      `<style>body{max-width:860px;margin:40px auto;padding:0 20px;font:17px/1.85 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#2e302b;background:#fbfaf6}img{display:block;max-width:100%;height:auto;margin:1em auto;border-radius:6px}@media(prefers-color-scheme:dark){body{background:#202320;color:#e8e5db}}</style></head><body>${body}</body></html>`;
    downloadFile(`${safeFilename(note.title)}.html`, html, 'text/html;charset=utf-8');
    showToast('HTML 已导出（图片已内嵌）', 'info');
  }
  async function exportText() {
    syncActiveNote();
    const note = activeNote();
    downloadFile(`${safeFilename(note.title)}.txt`, plainTextFromEditor(), 'text/plain;charset=utf-8');
    showToast('TXT 已导出', 'info');
  }

  // =========================================================================
  // Modal & toast
  // =========================================================================
  function hideToast() {
    clearTimeout(toastTimer);
    el.toast.hidden = true;
  }
  function showToast(msg, kind = 'info', ms = 2600) {
    clearTimeout(toastTimer);
    el.toast.textContent = msg;
    el.toast.className = `toast${kind === 'error' ? ' error' : ''}`;
    el.toast.hidden = false;
    toastTimer = setTimeout(() => { el.toast.hidden = true; }, ms);
  }
  function showModal(opts) {
    return new Promise((resolve) => {
      modalResolve = resolve;
      el.modalTitle.textContent = opts.title || '';
      el.modalBody.innerHTML = opts.body || '';
      el.modalActions.innerHTML = '';
      for (const act of opts.actions || [{ label: '确定', value: true, primary: true }]) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = act.label;
        btn.className = act.danger ? 'ghost-btn' : act.primary ? 'primary-btn' : 'ghost-btn';
        if (act.danger) btn.style.color = 'var(--danger)';
        btn.addEventListener('click', () => closeModal(act.value));
        el.modalActions.appendChild(btn);
      }
      el.modalRoot.hidden = false;
      opts.onOpen?.();
    });
  }
  function closeModal(value) {
    el.modalRoot.hidden = true;
    const fn = modalResolve;
    modalResolve = null;
    fn?.(value);
  }

  // =========================================================================
  // Events
  // =========================================================================
  function bindEvents() {
    el.newTabBtn.addEventListener('click', createNote);
    el.themeToggle.addEventListener('click', () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark', { persist: true }));
    el.moreBtn.addEventListener('click', () => {
      if (!el.moreMenu.hidden) closeSheets();
      else { buildMoreMenu(); openSheet('more-menu'); }
    });
    el.sheetBackdrop.addEventListener('click', closeSheets);

    el.toolbar.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-cmd]');
      if (btn) execFormat(btn.dataset.cmd);
    });
    el.insertImageBtn.addEventListener('click', () => runAction('pick-image'));
    el.findBtn.addEventListener('click', openFind);
    el.imageFileInput.addEventListener('change', (e) => { void handleFiles(e.target.files); });
    el.textFileInput.addEventListener('change', (e) => { void importTextFiles(e.target.files); });

    editor.addEventListener('input', () => { syncActiveNote(); afterEditorMutation(); });
    editor.addEventListener('keyup', updateToolbarState);
    editor.addEventListener('mouseup', updateToolbarState);
    editor.addEventListener('paste', (e) => { void handlePaste(e); });
    editor.addEventListener('click', (e) => {
      const img = e.target.closest('img[data-img]');
      if (img) { e.stopPropagation(); selectImage(img); }
      else if (selectedImage) clearSelectedImage();
    });
    editor.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
    editor.addEventListener('drop', (e) => {
      const files = e.dataTransfer?.files;
      if (files && files.length) { e.preventDefault(); void handleFiles(files); }
    });
    editor.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        document.execCommand('insertHTML', false, '&nbsp;&nbsp;&nbsp;&nbsp;');
        afterEditorMutation();
      }
    });
    el.editorScroll.addEventListener('scroll', closeContextMenuIfOld, { passive: true });
    document.addEventListener('selectionchange', () => {
      if (selectedImage) {
        const sel = window.getSelection();
        if (sel && sel.rangeCount && editor.contains(sel.getRangeAt(0).commonAncestorContainer) && !sel.isCollapsed) clearSelectedImage();
      }
      updateToolbarState();
    });

    // Image floating toolbar
    el.imageToolbar.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.dataset.size) setSelectedImageSize(btn.dataset.size);
      else if (btn.id === 'img-custom-btn') openSizeSheet();
      else if (btn.id === 'img-crop-btn') openCrop();
      else if (btn.id === 'img-delete-btn') removeSelectedImage();
    });

    // Font sheet
    el.fontBtn.addEventListener('click', () => { openSheet('font-sheet'); });
    el.fontRange.addEventListener('input', () => applyFontSize(el.fontRange.value));
    el.fontDec.addEventListener('click', () => fontStep(-0.5));
    el.fontInc.addEventListener('click', () => fontStep(0.5));
    el.fontInput.addEventListener('input', () => {
      const n = Number(el.fontInput.value);
      if (Number.isFinite(n) && el.fontInput.value !== '') applyFontSize(n);
    });
    el.fontReset.addEventListener('click', () => applyFontSize(DEFAULT_FONT));
    el.fontPresets.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-font]');
      if (chip) applyFontSize(Number(chip.dataset.font));
    });

    // Zoom sheet
    el.zoomBtn.addEventListener('click', () => { openSheet('zoom-sheet'); });
    el.zoomDec.addEventListener('click', () => zoomStep(-1));
    el.zoomInc.addEventListener('click', () => zoomStep(1));
    el.zoomPresets.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-zoom]');
      if (chip) applyPageZoom(Number(chip.dataset.zoom));
    });

    // Size sheet
    el.sizeMode.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-mode]');
      if (btn) setSizeMode(btn.dataset.mode);
    });
    const syncPct = () => { const v = getSizePercent(); el.sizePctInput.value = String(v); updateSizeInfo(); };
    el.sizePctRange.addEventListener('input', syncPct);
    el.sizePctInput.addEventListener('input', syncPct);
    el.sizePctPresets.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-pct]');
      if (chip) { el.sizePctInput.value = chip.dataset.pct; syncPct(); }
    });
    const syncPx = () => {
      if (el.sizeLock.checked && selectedImage && document.activeElement === el.sizeWInput) {
        const iw = selectedImage.naturalWidth || 1;
        const ih = selectedImage.naturalHeight || 1;
        const w = Number(el.sizeWInput.value) || iw;
        el.sizeHInput.value = String(Math.round(w * ih / iw));
      } else if (el.sizeLock.checked && selectedImage && document.activeElement === el.sizeHInput) {
        const iw = selectedImage.naturalWidth || 1;
        const ih = selectedImage.naturalHeight || 1;
        const h = Number(el.sizeHInput.value) || ih;
        el.sizeWInput.value = String(Math.round(h * iw / ih));
      }
      updateSizeInfo();
    };
    el.sizeWInput.addEventListener('input', syncPx);
    el.sizeHInput.addEventListener('input', syncPx);
    el.sizeApply.addEventListener('click', applyCustomSize);
    el.sizeReset.addEventListener('click', () => { void resetImageSize(); });

    // Crop
    el.cropCancel.addEventListener('click', closeCropDialog);
    el.cropApply.addEventListener('click', () => { void applyCrop(); });
    el.cropRatios.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-ratio]');
      if (btn) selectCropRatio(btn.dataset.ratio);
    });
    el.cropBox.addEventListener('pointerdown', onCropPointerDown);
    el.cropBox.addEventListener('pointermove', onCropPointerMove);
    el.cropBox.addEventListener('pointerup', onCropPointerUp);
    el.cropBox.addEventListener('pointercancel', onCropPointerUp);
    window.addEventListener('resize', () => {
      closeSheets();
      if (!el.cropRoot.hidden && cropState && !cropState.saving) {
        const iw = cropState.iw, ih = cropState.ih;
        const stage = el.cropStage.getBoundingClientRect();
        const scale = Math.min((stage.width - 16) / iw, (stage.height - 16) / ih);
        cropState.scale = scale;
        cropState.left = (stage.width - iw * scale) / 2;
        cropState.top = (stage.height - ih * scale) / 2;
        el.cropImage.style.width = `${iw * scale}px`;
        el.cropImage.style.height = `${ih * scale}px`;
        renderCropBox();
      }
    });

    // Find bar
    el.findInput.addEventListener('input', scheduleFindRefresh);
    el.findNext.addEventListener('click', () => gotoMatch(findState.current + 1));
    el.findPrev.addEventListener('click', () => gotoMatch(findState.current - 1));
    el.findClose.addEventListener('click', closeAllFind);
    el.findReplaceToggle.addEventListener('click', () => { el.replaceRow.hidden = !el.replaceRow.hidden; });
    el.replaceOne.addEventListener('click', replaceCurrentMatch);
    el.replaceAll.addEventListener('click', replaceAllMatches);
    el.saveState.addEventListener('click', () => { if (el.saveState.classList.contains('error')) void saveNow(); });
    el.modalBackdrop.addEventListener('click', () => closeModal(null));

    document.addEventListener('mousedown', (e) => {
      if (!el.cropRoot.hidden) return;
      if (!el.imageToolbar.hidden && !el.imageToolbar.contains(e.target) && !editor.contains(e.target)) clearSelectedImage();
    }, true);
    document.addEventListener('keydown', onGlobalKeyDown);
    systemDark.addEventListener('change', () => { if (!state.settings.theme) applyTheme(null); });
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') { syncActiveNote(); void saveNow(); }
    });
    window.addEventListener('pagehide', () => { syncActiveNote(); void saveNow(); });
  }
  function closeContextMenuIfOld() { /* Mobile has no context menu; keep scroll smooth. */ }
  function onGlobalKeyDown(e) {
    if (modalResolve) {
      if (e.key === 'Escape') { e.preventDefault(); closeModal(null); }
      return;
    }
    if (!el.cropRoot.hidden) {
      if (e.key === 'Escape') { e.preventDefault(); closeCropDialog(); }
      else if (e.key === 'Enter') { e.preventDefault(); void applyCrop(); }
      else if (cropState && e.key.startsWith('Arrow')) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const r = cropState.rect;
        if (e.key === 'ArrowLeft') r.x = clamp(r.x - step, 0, cropState.iw - r.w);
        if (e.key === 'ArrowRight') r.x = clamp(r.x + step, 0, cropState.iw - r.w);
        if (e.key === 'ArrowUp') r.y = clamp(r.y - step, 0, cropState.ih - r.h);
        if (e.key === 'ArrowDown') r.y = clamp(r.y + step, 0, cropState.ih - r.h);
        renderCropBox();
      }
      return;
    }
    if (e.key === 'Escape') {
      if (!SHEETS.every((id) => el[id].hidden)) { e.preventDefault(); closeSheets(); return; }
      if (findState.open) { e.preventDefault(); closeAllFind(); return; }
      if (selectedImage) { e.preventDefault(); clearSelectedImage(); return; }
    }
    if (!(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if (k === 'n') { e.preventDefault(); createNote(); }
    else if (k === 's') { e.preventDefault(); syncActiveNote(); void saveNow(); showToast('已保存', 'info', 1200); }
    else if (k === 'f') { e.preventDefault(); openFind(); }
    else if (k === 'h') { e.preventDefault(); openFind(); el.replaceRow.hidden = false; el.replaceInput.focus(); }
    else if (k === 'w') { e.preventDefault(); closeNote(); }
    else if (k === 'o') { e.preventDefault(); runAction('import-text'); }
    else if (k === 'p') { e.preventDefault(); window.print(); }
    else if (k === '=' || k === '+') { e.preventDefault(); zoomStep(1); }
    else if (k === '-') { e.preventDefault(); zoomStep(-1); }
    else if (k === '0') { e.preventDefault(); applyPageZoom(1); }
    else if (e.altKey && (k === '=' || k === '+')) { e.preventDefault(); fontStep(0.5); }
    else if (e.altKey && k === '-') { e.preventDefault(); fontStep(-0.5); }
  }

  // =========================================================================
  // Init
  // =========================================================================
  function cacheDom() {
    const ids = [
      'topbar-title', 'theme-toggle', 'theme-icon', 'more-btn', 'new-tab-btn', 'tab-scroll', 'tabs',
      'toolbar', 'insert-image-btn', 'find-btn', 'workspace', 'editor-scroll', 'editor', 'placeholder',
      'find-bar', 'find-input', 'find-count', 'find-prev', 'find-next', 'find-replace-toggle', 'find-close',
      'replace-row', 'replace-input', 'replace-one', 'replace-all', 'statusbar', 'stat-words', 'stat-images',
      'save-state', 'font-btn', 'font-btn-value', 'zoom-btn', 'zoom-value', 'image-toolbar', 'img-custom-btn',
      'img-crop-btn', 'img-delete-btn', 'sheet-backdrop', 'more-menu', 'more-list', 'font-sheet', 'font-preview',
      'font-range', 'font-dec', 'font-inc', 'font-input', 'font-reset', 'font-presets', 'zoom-sheet', 'zoom-big',
      'zoom-dec', 'zoom-inc', 'zoom-presets', 'size-sheet', 'size-mode', 'size-percent-block', 'size-pct-range',
      'size-pct-label', 'size-pct-input', 'size-pct-presets', 'size-px-block', 'size-w-input', 'size-h-input',
      'size-lock', 'size-info', 'size-apply', 'size-reset', 'crop-root', 'crop-cancel', 'crop-apply', 'crop-ratios',
      'crop-stage', 'crop-image', 'crop-box', 'crop-dims', 'modal-root', 'modal-backdrop', 'modal-title',
      'modal-body', 'modal-actions', 'toast', 'image-file-input', 'text-file-input',
    ];
    for (const id of ids) {
      const key = id.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      el[key] = $(id);
      el[id] = el[key];
    }
    editor = el.editor;
  }

  async function init() {
    cacheDom();
    buildMoreMenu();
    bindEvents();
    try { db = await openDb(); }
    catch { showToast('无法打开本地存储，请检查浏览器设置', 'error', 4000); }
    await loadState();
    applyTheme(state.settings.theme, { persist: false });
    applyFontSize(state.settings.fontSize, { persist: false });
    applyPageZoom(state.settings.pageZoom, { persist: false });
    renderTabs();
    remountEditor();
    setSaveStatus('saved');
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
    window.__shijianMobile = {
      getState: () => JSON.parse(JSON.stringify(state)),
      flush: () => saveNow(),
      getEditor: () => editor,
      getDb: () => db,
      getImageBlob,
    };
    window.__shijianMobileReady = true;
  }

  void init();
})();
