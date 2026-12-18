"""Generate the SillyWorkbuddy icon set from code (no binary source needed).

Usage (optional — the generated icons are committed under src-tauri/icons/):
    python scripts/make_icons.py

Requires Pillow:  pip install pillow
"""
import io
import os
import struct

from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
S = 1024


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def make_icon():
    # Vertical-diagonal gradient background
    grad = Image.new("RGB", (S, S))
    top = (44, 111, 191)     # #2C6FBF
    bottom = (18, 58, 114)   # #123A72
    px = grad.load()
    for y in range(S):
        for x in range(S):
            t = min(1.0, max(0.0, (x * 0.35 + y * 0.65) / S))
            px[x, y] = lerp(top, bottom, t)

    mask = Image.new("L", (S, S), 0)
    md = ImageDraw.Draw(mask)
    margin = 64
    md.rounded_rectangle([margin, margin, S - margin, S - margin], radius=224, fill=255)

    # Soft drop shadow
    shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.rounded_rectangle([margin, margin + 26, S - margin, S - margin + 26], radius=224, fill=(7, 22, 48, 110))
    shadow = shadow.filter(ImageFilter.GaussianBlur(34))

    canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    canvas.alpha_composite(shadow)
    bg = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    bg.paste(grad, (0, 0), mask)
    canvas.alpha_composite(bg)

    # Glossy top highlight
    hi = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    hd = ImageDraw.Draw(hi)
    hd.ellipse([-160, -640, S + 160, 520], fill=(255, 255, 255, 34))
    hi.putalpha(Image.composite(hi.getchannel("A"), Image.new("L", (S, S), 0), mask))
    canvas.alpha_composite(hi)

    # Bidirectional exchange arrows (white)
    fg = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(fg)
    white = (255, 255, 255, 255)

    stroke = 78
    # Upper arrow: left -> right
    y1 = 400
    d.rounded_rectangle([250, y1 - stroke // 2, 720, y1 + stroke // 2], radius=stroke // 2, fill=white)
    d.polygon([(700, y1 - 118), (858, y1), (700, y1 + 118)], fill=white)
    for pt in [(700, y1 - 118), (858, y1), (700, y1 + 118)]:
        d.ellipse([pt[0] - 18, pt[1] - 18, pt[0] + 18, pt[1] + 18], fill=white)
    d.ellipse([700 - 12, y1 - 12, 700 + 12, y1 + 12], fill=white)

    # Lower arrow: right -> left
    y2 = 624
    d.rounded_rectangle([304, y2 - stroke // 2, 774, y2 + stroke // 2], radius=stroke // 2, fill=white)
    d.polygon([(324, y2 - 118), (166, y2), (324, y2 + 118)], fill=white)
    for pt in [(324, y2 - 118), (166, y2), (324, y2 + 118)]:
        d.ellipse([pt[0] - 18, pt[1] - 18, pt[0] + 18, pt[1] + 18], fill=white)

    # Small accent dots to hint accounts
    d.ellipse([790, 618, 842, 670], fill=(255, 255, 255, 190))
    d.ellipse([182, 354, 234, 406], fill=(255, 255, 255, 190))

    canvas.alpha_composite(fg)

    return canvas


icon = make_icon()


def save_png(img, size, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.resize((size, size), Image.LANCZOS).save(path, format="PNG")


icon.resize((1024, 1024), Image.LANCZOS).save(os.path.join(ROOT, "assets", "icon.png"), format="PNG")

icons = os.path.join(ROOT, "src-tauri", "icons")
os.makedirs(icons, exist_ok=True)
save_png(icon, 32, os.path.join(icons, "32x32.png"))
save_png(icon, 128, os.path.join(icons, "128x128.png"))
save_png(icon, 256, os.path.join(icons, "128x128@2x.png"))
save_png(icon, 512, os.path.join(icons, "icon.png"))
# Extra Windows Store logos (not required by config, but harmless if absent)
save_png(icon, 30, os.path.join(icons, "Square30x30Logo.png"))
save_png(icon, 44, os.path.join(icons, "Square44x44Logo.png"))
save_png(icon, 71, os.path.join(icons, "Square71x71Logo.png"))
save_png(icon, 89, os.path.join(icons, "Square89x89Logo.png"))
save_png(icon, 107, os.path.join(icons, "Square107x107Logo.png"))
save_png(icon, 142, os.path.join(icons, "Square142x142Logo.png"))
save_png(icon, 150, os.path.join(icons, "Square150x150Logo.png"))
save_png(icon, 284, os.path.join(icons, "Square284x284Logo.png"))
save_png(icon, 310, os.path.join(icons, "Square310x310Logo.png"))
save_png(icon, 50, os.path.join(icons, "StoreLogo.png"))

# ICO (multi-resolution)
ico_path = os.path.join(icons, "icon.ico")
icon.resize((256, 256), Image.LANCZOS).save(
    ico_path,
    format="ICO",
    sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
)


# ICNS built manually from PNG chunks (supported on all platforms)
def png_bytes(size):
    buf = io.BytesIO()
    icon.resize((size, size), Image.LANCZOS).save(buf, format="PNG")
    return buf.getvalue()


chunks = [
    (b"ic11", png_bytes(32)),    # 16@2x
    (b"ic12", png_bytes(64)),    # 32@2x
    (b"ic07", png_bytes(128)),   # 128
    (b"ic13", png_bytes(256)),   # 128@2x
    (b"ic08", png_bytes(256)),   # 256
    (b"ic14", png_bytes(512)),   # 256@2x
    (b"ic09", png_bytes(512)),   # 512
    (b"ic10", png_bytes(1024)),  # 512@2x
]
body = b"".join(t + struct.pack(">I", len(data) + 8) + data for t, data in chunks)
icns = b"icns" + struct.pack(">I", len(body) + 8) + body
with open(os.path.join(icons, "icon.icns"), "wb") as f:
    f.write(icns)

# Pre-rendered UI logo (256px) for sidebar use
save_png(icon, 256, os.path.join(ROOT, "ui", "assets", "logo.png"))

print("icons done")
