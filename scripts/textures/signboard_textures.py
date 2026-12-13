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
"""The 袖看板's artwork: one sheet of invented shops (assets/signboards/textures/signboards.png).

Reads assets/signboards/shops.json (written from src/world/signboardShops.ts; run through
`just make-signboard-textures`) and draws face n of the sheet from shop n: the trade and the made-up
name in vertical writing over the trade's colours. No real shop, company or logo. The lettering is
Noto Sans JP (OFL 1.1, pinned and checked by car_textures.py).

Knowledge: knowledge/signboards.md
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from car_textures import get_noto_font
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
SPEC = ROOT / "assets" / "signboards" / "shops.json"
OUT = ROOT / "assets" / "signboards" / "textures" / "signboards.png"
# Drawn at twice the size and reduced, for clean edges on the small strokes.
SS = 2
# The long mark and brackets turn with the line in vertical writing.
TURNED = "ー〜～―-（）「」"
# Small kana and 、。 sit to the upper right of their square.
RAISED = "ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮ"


def glyph(char: str, size: int, colour: tuple[int, int, int]) -> Image.Image:
    """One character in its own em square, turned or moved as vertical writing wants."""
    font = get_noto_font(size, bold=True)
    cell = Image.new("RGBA", (size, size), (*colour, 0))
    draw = ImageDraw.Draw(cell)
    draw.text((size / 2, size / 2), char, font=font, fill=(*colour, 255), anchor="mm")
    if char in TURNED:
        # Turned a quarter clockwise, then mirrored as the vertical 長音 is written.
        cell = cell.rotate(-90).transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    if char in RAISED:
        moved = Image.new("RGBA", (size, size), (*colour, 0))
        moved.alpha_composite(cell, (round(size * 0.1), 0), (0, round(size * 0.08), round(size * 0.9), size))
        cell = moved
    return cell


def write_down(
    face: Image.Image,
    text: str,
    box: tuple[int, int, int, int],
    colour: tuple[int, int, int],
    largest: int,
) -> None:
    """`text` in one vertical line filling `box` (x0, y0, x1, y1), no character over `largest` px."""
    x0, y0, x1, y1 = box
    pitch = (y1 - y0) / len(text)
    size = int(min(x1 - x0, pitch * 0.98, largest))
    # Short names spread out, but not further than 1.35 of a character apart.
    pitch = min(pitch, size * 1.35)
    top = (y0 + y1) / 2 - pitch * len(text) / 2
    for i, char in enumerate(text):
        cell = glyph(char, size, colour)
        x = round((x0 + x1) / 2 - size / 2)
        y = round(top + pitch * (i + 0.5) - size / 2)
        face.alpha_composite(cell, (x, y))


def write_across(
    face: Image.Image,
    text: str,
    box: tuple[int, int, int, int],
    colour: tuple[int, int, int],
) -> None:
    """`text` in one horizontal line centred in `box`."""
    x0, y0, x1, y1 = box
    size = int(min((x1 - x0) / len(text), y1 - y0))
    font = get_noto_font(size, bold=True)
    ImageDraw.Draw(face).text(((x0 + x1) / 2, (y0 + y1) / 2), text, font=font, fill=(*colour, 255), anchor="mm")


def rgb(value: str) -> tuple[int, int, int]:
    return (int(value[1:3], 16), int(value[3:5], 16), int(value[5:7], 16))


def draw_face(shop: dict[str, str], width: int, height: int) -> Image.Image:
    w, h = width * SS, height * SS
    ground, ink, accent = rgb(shop["ground"]), rgb(shop["ink"]), rgb(shop["accent"])
    face = Image.new("RGBA", (w, h), (*ground, 255))
    draw = ImageDraw.Draw(face)
    pad = round(w * 0.09)
    layout = shop["layout"]
    if layout == "column":
        # A strip of the accent across the top with the trade, the name down the rest.
        strip = round(h * 0.13)
        draw.rectangle((0, 0, w, strip), fill=(*accent, 255))
        is_light = sum(accent) > 380
        trade_ink = (28, 24, 22) if is_light else (255, 252, 244)
        write_across(face, shop["trade"], (pad, round(strip * 0.16), w - pad, round(strip * 0.84)), trade_ink)
        write_down(face, shop["name"], (pad, strip + pad, w - pad, h - pad), ink, round(w * 0.74))
    elif layout == "band":
        # The trade down a narrow band on the right, the name beside it.
        band = round(w * 0.3)
        draw.rectangle((w - band, 0, w, h), fill=(*accent, 255))
        is_light = sum(accent) > 380
        trade_ink = (28, 24, 22) if is_light else (255, 252, 244)
        inner = (w - band + round(band * 0.14), pad, w - round(band * 0.14), h - pad)
        write_down(face, shop["trade"], inner, trade_ink, round(band * 0.72))
        write_down(
            face, shop["name"], (round(pad * 0.7), pad, w - band - round(pad * 0.5), h - pad), ink, round(w * 0.6)
        )
    else:
        # A round mark with the trade's first letter, the trade under it, then the name.
        r = round(w * 0.33)
        cx, cy = w // 2, pad + r
        draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(*accent, 255))
        is_light = sum(accent) > 380
        mark_ink = (28, 24, 22) if is_light else (255, 252, 244)
        size = round(r * 1.15)
        face.alpha_composite(glyph(shop["trade"][0], size, mark_ink), (cx - size // 2, cy - size // 2))
        below = cy + r + round(pad * 0.5)
        line = round(h * 0.07)
        write_across(face, shop["trade"], (pad, below, w - pad, below + line), ink)
        write_down(face, shop["name"], (pad, below + line + pad, w - pad, h - pad), ink, round(w * 0.7))
    # The frame's lip round the acrylic.
    lip = max(2, round(w * 0.018))
    draw.rectangle((0, 0, w - 1, h - 1), outline=tuple(round(c * 0.6) for c in ground) + (255,), width=lip)
    return face.convert("RGB").resize((width, height), Image.Resampling.LANCZOS)


def backlit(face: Image.Image) -> Image.Image:
    """Tubes behind the acrylic: a little brighter down the middle.

    Why no grain of dirt: it made the PNG 2.9 MB, and nobody sees it from the street.
    """
    a = np.asarray(face).astype(np.float32)
    h, w = a.shape[:2]
    across = np.linspace(-1, 1, w)[None, :, None]
    down = np.linspace(-1, 1, h)[:, None, None]
    light = 1.0 - 0.1 * across**2 - 0.06 * down**4
    return Image.fromarray(np.clip(a * light, 0, 255).astype(np.uint8))


def main() -> None:
    spec = json.loads(SPEC.read_text(encoding="utf-8"))
    sheet_spec, shops = spec["sheet"], spec["shops"]
    columns, rows = sheet_spec["columns"], sheet_spec["rows"]
    width, height = sheet_spec["face"]
    if len(shops) != columns * rows:
        raise SystemExit(f"{len(shops)} shops for a sheet of {columns} x {rows}")
    sheet = Image.new("RGB", (columns * width, rows * height))
    for i, shop in enumerate(shops):
        face = backlit(draw_face(shop, width, height))
        sheet.paste(face, ((i % columns) * width, (i // columns) * height))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(OUT, optimize=True)
    print(f"{OUT.relative_to(ROOT)}: {len(shops)} faces, {OUT.stat().st_size} bytes")


if __name__ == "__main__":
    main()
