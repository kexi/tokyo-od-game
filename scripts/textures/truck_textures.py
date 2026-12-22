# /// script
# requires-python = ">=3.11"
# dependencies = [
#     "pillow>=10.0.0",
#     "numpy>=1.26.0",
#     "requests>=2.31.0",
# ]
# [tool.uv]
# exclude-newer = "2026-10-03T00:00:00Z"
# ///
"""Procedural textures for the trucks built by scripts/blender/truck.py (10t-class 3-axle
aluminium wing van and 8t 増トン flatbed).

Writes to assets/truck/textures/:
  truck_decals.png  1024x256  最大積載量 lettering, 大型後部反射器 (atlas, alpha = mask)
  truck_plates.png  512x512   緑ナンバー 大板 for each truck (top: 10t, bottom: 8t)

The skins, grilles, wheels and chassis are heavy_wear.py's.
Atlas rectangles are pixel boxes (x0, y0, x1, y1) from the top-left; truck.py keeps the same
table. No maker badge, operator name or logo; plate numbers are made up.

Usage:
    uv run scripts/textures/truck_textures.py [contact-sheet.png]
"""

from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image, ImageDraw

SCRIPTS_DIR = Path(__file__).resolve().parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from bus_textures import contact_sheet  # noqa: E402
from car_textures import draw_license_plate, get_noto_font  # noqa: E402

PROJECT_ROOT = SCRIPTS_DIR.parent.parent
OUTPUT_DIR = PROJECT_ROOT / "assets" / "truck" / "textures"

DECALS = {
    "load10": (0, 0, 512, 96),  # 最大積載量 13,500kg (10t-class wing van)
    "load8": (0, 96, 512, 192),  # 最大積載量 8,200kg (8t flatbed)
    "reflector": (512, 0, 1024, 128),  # 大型後部反射器 (one plate)
}
PLATES = {"10t": (0, 0, 512, 256), "8t": (0, 256, 512, 512)}
LOAD_TEXT = {"load10": "最大積載量 13,500kg", "load8": "最大積載量 8,200kg"}


def generate_decals() -> Image.Image:
    img = Image.new("RGBA", (1024, 256), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    for key, text in LOAD_TEXT.items():
        x0, y0, x1, y1 = DECALS[key]
        size = 60
        while get_noto_font(size, bold=True).getlength(text) > (x1 - x0) - 24:
            size -= 2
        font = get_noto_font(size, bold=True)
        d.text(((x0 + x1) / 2, (y0 + y1) / 2), text, font=font, fill=(24, 26, 30, 255), anchor="mm")
    # 大型後部反射器: red fluorescent and yellow retro-reflective diagonal stripes, black border.
    x0, y0, x1, y1 = DECALS["reflector"]
    w, h = x1 - x0, y1 - y0
    plate = Image.new("RGBA", (w, h), (250, 200, 20, 255))
    pd = ImageDraw.Draw(plate)
    stripe = 64
    for k in range(-2, w // stripe + 2):
        sx = k * stripe * 2
        pd.polygon([(sx, h), (sx + stripe, h), (sx + stripe + h, 0), (sx + h, 0)], fill=(214, 30, 36, 255))
    pd.rectangle([0, 0, w - 1, h - 1], outline=(20, 20, 22, 255), width=6)
    img.paste(plate, (x0, y0))
    return img


def generate_plates() -> Image.Image:
    img = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
    img.paste(draw_license_plate("commercial", "品川", "100", "か", "58-26"), PLATES["10t"][:2])
    img.paste(draw_license_plate("commercial", "練馬", "100", "う", "70-38"), PLATES["8t"][:2])
    return img


def main() -> None:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    textures = {
        "truck_decals.png": generate_decals(),
        "truck_plates.png": generate_plates(),
    }
    for name, img in textures.items():
        out = OUTPUT_DIR / name
        img.save(out, "PNG", optimize=True)
        print(f"{out.relative_to(PROJECT_ROOT)} {img.width}x{img.height} {out.stat().st_size // 1024} KB")
    if len(sys.argv) > 1:
        contact_sheet(textures, Path(sys.argv[1]), "trucks")


if __name__ == "__main__":
    main()
