"""Create a realistic screenshot fixture used by tests and previews."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "fixtures" / "demo-shot.png"
OUT.parent.mkdir(parents=True, exist_ok=True)

W, H = 1280, 720
S = 2
img = Image.new("RGB", (W * S, H * S), "#eef2ee")
d = ImageDraw.Draw(img)


def f(size, bold=False):
    path = "C:/Windows/Fonts/msyhbd.ttc" if bold else "C:/Windows/Fonts/msyh.ttc"
    return ImageFont.truetype(path, size * S)


def r(x, y, w, h, rad, fill, outline=None, width=1):
    d.rounded_rectangle((x * S, y * S, (x + w) * S, (y + h) * S), radius=rad * S, fill=fill, outline=outline, width=width * S)


# window chrome
r(24, 24, W - 48, H - 48, 22, "#ffffff", "#dfe6df")
d.ellipse((48 * S, 46 * S, 62 * S, 60 * S), fill="#e07a5f")
d.ellipse((72 * S, 46 * S, 86 * S, 60 * S), fill="#e9b44c")
d.ellipse((96 * S, 46 * S, 110 * S, 60 * S), fill="#6aa88c")
d.text((132 * S, 42 * S), "拾笺 · 本周工作台", font=f(18, True), fill="#2c3731")

# sidebar
r(48, 88, 220, H - 136, 16, "#f4f7f3")
d.text((72 * S, 112 * S), "工作台", font=f(13, True), fill="#889489")
menu = [("本周概览", True), ("项目进度", False), ("会议记录", False), ("素材收集", False), ("随手记", False)]
y = 150
for label, active in menu:
    if active:
        r(62, y, 192, 42, 10, "#2f6b57")
    d.text((84 * S, (y + 11) * S), label, font=f(16, active), fill="#ffffff" if active else "#5d6a61")
    y += 52

# main header
d.text((304 * S, 110 * S), "本周概览", font=f(30, True), fill="#26322b")
d.text((304 * S, 158 * S), "11 月 25 日 — 12 月 1 日 · 所有项目都在稳步推进", font=f(15), fill="#7c8980")
r(1030, 108, 202, 46, 12, "#e7f1eb")
d.text((1062 * S, 120 * S), "＋ 新建记录", font=f(16, True), fill="#2f6b57")

# stat cards
stats = [("本周记录", "24", "＋6 条", "#2f6b57"), ("收集截图", "18", "＋9 张", "#c97a52"), ("完成事项", "12", "完成率 80%", "#4f7ea8")]
x = 304
for label, value, sub, color in stats:
    r(x, 200, 292, 132, 18, "#fafbf8", "#e6ebe5")
    d.text(((x + 24) * S, 220 * S), label, font=f(15), fill="#7c8980")
    d.text(((x + 24) * S, 248 * S), value, font=f(44, True), fill="#26322b")
    d.text(((x + 128) * S, 274 * S), sub, font=f(14, True), fill=color)
    x += 310

# chart card
r(304, 356, 592, 308, 18, "#fafbf8", "#e6ebe5")
d.text((328 * S, 378 * S), "每日记录趋势", font=f(18, True), fill="#26322b")
d.text((784 * S, 382 * S), "最近 7 天", font=f(13), fill="#8d998f")
chart_x, chart_y, chart_w, chart_h = 336, 440, 528, 172
for i, val in enumerate([0.42, 0.58, 0.5, 0.74, 0.66, 0.88, 0.8]):
    bh = int(chart_h * val)
    bx = chart_x + i * 76
    color = "#2f6b57" if i != 5 else "#d98a62"
    d.rounded_rectangle((bx * S, (chart_y + chart_h - bh) * S, (bx + 42) * S, (chart_y + chart_h) * S), radius=10 * S, fill=color)
    d.text(((bx + 10) * S, (chart_y + chart_h - bh - 26) * S), str(int(val * 10)), font=f(13, True), fill="#5f6d63")
d.line(((chart_x) * S, (chart_y + chart_h + 2) * S, (chart_x + chart_w) * S, (chart_y + chart_h + 2) * S), fill="#dfe6df", width=2 * S)
for i, day in enumerate(["周一", "周二", "周三", "周四", "周五", "周六", "周日"]):
    d.text(((chart_x + i * 76 + 6) * S, (chart_y + chart_h + 14) * S), day, font=f(13), fill="#8d998f")

# note card
r(920, 356, 312, 308, 18, "#263f35")
d.text((944 * S, 380 * S), "本周小结", font=f(18, True), fill="#f6f2e7")
d.text((944 * S, 420 * S), "把散落的想法和截图", font=f(15), fill="#cfdfd6")
d.text((944 * S, 448 * S), "收进同一本笔记里，", font=f(15), fill="#cfdfd6")
d.text((944 * S, 476 * S), "写下去就好，不必分页。", font=f(15), fill="#cfdfd6")
r(944, 536, 120, 38, 19, "#d98a62")
d.text((968 * S, 544 * S), "打开笔记", font=f(14, True), fill="#ffffff")
for i, color in enumerate(["#3d7562", "#5b9b84", "#d98a62", "#f0d7a3"]):
    d.ellipse(((944 + i * 24) * S, 606 * S, (964 + i * 24) * S, 626 * S), fill=color, outline="#263f35", width=2 * S)

img = img.resize((W, H), Image.Resampling.LANCZOS)
img.save(OUT, "PNG", optimize=True)
print("fixture:", OUT, OUT.stat().st_size)
