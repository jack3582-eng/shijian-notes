"""Generate the 拾笺 app icon (PNG + multi-size ICO) with Pillow only."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "src" / "assets"
ASSETS.mkdir(parents=True, exist_ok=True)

S = 1024  # working canvas (4x of 256)
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))

# --- rounded-square gradient background -------------------------------------
grad = Image.new("RGBA", (S, S))
gp = grad.load()
c1 = (62, 128, 108)   # top-left jade
c2 = (31, 79, 64)     # bottom-right deep jade
for y in range(S):
    for x in range(S):
        t = (x + y) / (2 * (S - 1))
        gp[x, y] = (
            int(c1[0] + (c2[0] - c1[0]) * t),
            int(c1[1] + (c2[1] - c1[1]) * t),
            int(c1[2] + (c2[2] - c1[2]) * t),
            255,
        )

mask = Image.new("L", (S, S), 0)
md = ImageDraw.Draw(mask)
md.rounded_rectangle((24, 24, S - 24, S - 24), radius=228, fill=255)
img.paste(grad, (0, 0), mask)


def sc(*vals):
    return tuple(int(v * S / 256) for v in vals)


d = ImageDraw.Draw(img)

# --- soft highlight arc top-left -------------------------------------------
hl = Image.new("RGBA", (S, S), (0, 0, 0, 0))
hd = ImageDraw.Draw(hl)
hd.ellipse(sc(20, -150, 330, 170), fill=(255, 255, 255, 22))
hl = hl.filter(ImageFilter.GaussianBlur(40))
img.alpha_composite(Image.composite(hl, Image.new("RGBA", (S, S), (0, 0, 0, 0)), mask))

# --- cream sheet with folded corner ----------------------------------------
paper_pts = [
    sc(74, 52), sc(154, 52), sc(186, 86), sc(186, 190),
    sc(186, 190), sc(186, 190),
]
# sheet body (rounded lower corners, straight top)
sheet = Image.new("RGBA", (S, S), (0, 0, 0, 0))
sd = ImageDraw.Draw(sheet)
sd.rounded_rectangle(sc(70, 46, 190, 212), radius=sc(16)[0], fill=(250, 246, 235, 255))
# cut the folded corner area
sd.polygon([sc(148, 40), sc(198, 40), sc(198, 94)], fill=(0, 0, 0, 0))
# fold triangle
sd.polygon([sc(154, 46), sc(154, 86), sc(190, 86)], fill=(224, 213, 190, 255))
# fold inner shadow line
sd.line([sc(154, 86), sc(190, 86)], fill=(206, 193, 168, 255), width=sc(3)[0])
img.alpha_composite(sheet)

# subtle shadow under sheet's bottom edge
# --- text lines ------------------------------------------------------------
for i, (x2, alpha) in enumerate([(152, 255), (152, 255), (128, 255)]):
    y = 120 + i * 28
    d.rounded_rectangle(sc(94, y - 4, x2, y + 4), radius=sc(4)[0], fill=(52, 104, 88, alpha))

# small terracotta accent dot + short line on the last row
d.ellipse(sc(94, 194, 108, 208), fill=(210, 122, 82, 255))
d.rounded_rectangle(sc(118, 197, 146, 205), radius=sc(4)[0], fill=(196, 148, 112, 255))

# --- bookmark ribbon at the top --------------------------------------------
ribbon = Image.new("RGBA", (S, S), (0, 0, 0, 0))
rd = ImageDraw.Draw(ribbon)
rd.polygon([sc(108, 46), sc(132, 46), sc(132, 92), sc(120, 82), sc(108, 92)], fill=(214, 128, 88, 255))
img.alpha_composite(Image.composite(ribbon, Image.new("RGBA", (S, S), (0, 0, 0, 0)), mask))

# --- downsample + export ----------------------------------------------------
icon_256 = img.resize((256, 256), Image.Resampling.LANCZOS)
icon_256.save(ASSETS / "icon.png")
icon_512 = img.resize((512, 512), Image.Resampling.LANCZOS)
icon_512.save(ASSETS / "icon-512.png")
icon_256.save(
    ASSETS / "icon.ico",
    format="ICO",
    sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
)
print("icon written:", ASSETS / "icon.ico")
