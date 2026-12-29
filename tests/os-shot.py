"""Capture the real Electron window (including the native caption buttons).

Usage: python tests/os-shot.py [light|dark ...]
The window is moved fully on-screen and the capture is cropped with DPI
awareness so the native minimise / maximise / close buttons are visible.
"""
import ctypes
import ctypes.wintypes as wt
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import uuid
from pathlib import Path

from PIL import ImageGrab
import pygetwindow as gw

try:
    ctypes.windll.shcore.SetProcessDpiAwareness(2)
except Exception:
    ctypes.windll.user32.SetProcessDPIAware()

root = Path(__file__).resolve().parent.parent
shots = root / 'tests' / 'screenshots'
fixture = root / 'tests' / 'fixtures' / 'demo-shot.png'


def seed(data_root, theme, zoom=1.0):
    data = data_root / 'data'
    images = data / 'images'
    images.mkdir(parents=True, exist_ok=True)
    img_name = uuid.uuid4().hex + '.png'
    shutil.copyfile(fixture, images / img_name)
    content = (
        '<p>周四 · 产品评审准备</p>'
        '<p>把<strong>截图</strong>直接粘进笔记里，不用再单独存文件。</p>'
        f'<img src="noteimg://img/{img_name}" data-size="m" draggable="false">'
        '<p></p>'
        '<p>1. 本周数据：新增笔记 <strong>12</strong> 篇，插入图片 5 张。</p>'
        '<p>2. 待办：整理评审纪要，周五前发出。</p>'
    )
    now = int(time.time() * 1000)
    state = {
        'version': 1,
        'notes': [{
            'id': 'note-1',
            'title': '周四 · 产品评审准备',
            'titleMode': 'auto',
            'content': content,
            'createdAt': now,
            'updatedAt': now,
        }],
        'activeNoteId': 'note-1',
        'settings': {'theme': theme, 'fontSize': 17, 'pageZoom': zoom},
    }
    (data / 'notes.json').write_text(json.dumps(state, ensure_ascii=False), encoding='utf-8')


def visible_rect(win):
    hwnd = win._hWnd
    dwm = ctypes.windll.dwmapi
    rect = wt.RECT()
    for attr in (9, 0):  # DWMWA_EXTENDED_FRAME_BOUNDS, then fall back to GetWindowRect
        res = dwm.DwmGetWindowAttribute(hwnd, attr, ctypes.byref(rect), ctypes.sizeof(rect))
        if attr == 9 and res == 0:
            break
        if attr == 0:
            ctypes.windll.user32.GetWindowRect(hwnd, ctypes.byref(rect))
    return rect.left, rect.top, rect.right, rect.bottom


def capture(spec):
    theme, _, zs = str(spec).partition(':')
    zoom = float(zs) if zs else 1.0
    tag = theme if zoom == 1.0 else f'{theme}-{int(round(zoom * 100))}'
    tmp = Path(tempfile.mkdtemp(prefix=f'shijian-os-{tag}-'))
    seed(tmp, theme, zoom)
    env = os.environ.copy()
    env['SHIJIAN_DATA_DIR'] = str(tmp)
    env.pop('ELECTRON_RUN_AS_NODE', None)
    exe = Path(os.environ.get('SHIJIAN_SHOT_EXE', root / 'node_modules' / 'electron' / 'dist' / 'electron.exe'))
    cmd = [str(exe)] if os.environ.get('SHIJIAN_SHOT_EXE') else [str(exe), str(root)]
    p = subprocess.Popen(cmd, cwd=str(root), env=env)
    try:
        win = None
        for _ in range(40):
            time.sleep(0.5)
            wins = []
            for w in gw.getAllWindows():
                if not w.visible or '拾笺笔记' not in (w.title or ''):
                    continue
                pid = wt.DWORD()
                ctypes.windll.user32.GetWindowThreadProcessId(w._hWnd, ctypes.byref(pid))
                if pid.value == p.pid:
                    wins.append(w)
            if wins:
                win = wins[0]
                break
        if not win:
            print(theme, 'window not found')
            return False
        time.sleep(1.2)
        # Bring our window to front and move it fully on-screen before grabbing.
        user32 = ctypes.windll.user32
        hwnd = win._hWnd
        user32.ShowWindow(hwnd, 9)  # SW_RESTORE
        x, y, w, h = 40, 30, 1180, 780
        for _ in range(5):
            user32.SetWindowPos(hwnd, 0, x, y, w, h, 0x0040)  # HWND_TOP + SHOWWINDOW
            fg = user32.GetForegroundWindow()
            cur_tid = ctypes.windll.kernel32.GetCurrentThreadId()
            fg_tid = user32.GetWindowThreadProcessId(fg, None)
            user32.AttachThreadInput(cur_tid, fg_tid, True)
            user32.SetForegroundWindow(hwnd)
            user32.BringWindowToTop(hwnd)
            user32.AttachThreadInput(cur_tid, fg_tid, False)
            time.sleep(0.6)
            if user32.GetForegroundWindow() == hwnd:
                break
        print(theme, 'foreground ok:', user32.GetForegroundWindow() == hwnd)
        time.sleep(0.5)
        sw, sh = user32.GetSystemMetrics(0), user32.GetSystemMetrics(1)
        l, t, r, b = visible_rect(win)
        print(theme, 'screen', sw, sh, 'rect', l, t, r, b, 'title', win.title)
        pad = 14
        box = (max(l - pad, 0), max(t - pad, 0), min(r + pad, sw), min(b + pad, sh))
        img = ImageGrab.grab(bbox=box, all_screens=True)
        out = shots / f'os-window-{tag}.png'
        img.save(out)
        print(tag, 'saved', out, img.size)
        return True
    finally:
        p.terminate()
        try:
            p.wait(timeout=5)
        except Exception:
            p.kill()
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    themes = sys.argv[1:] or ['light', 'dark']
    ok = all([capture(t) for t in themes])
    sys.exit(0 if ok else 1)
