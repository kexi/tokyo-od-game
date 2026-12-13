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
"""The marks at a 都市高速 entrance: one sheet (assets/expressway/entrance/entrance.png).

What a real entrance of Tokyo's urban expressway shows at the ramp's mouth, drawn after the
operator's own page on keeping pedestrians, bicycles and mopeds out (knowledge/expressway-entrances.md):

- the 大型注意喚起看板 (横断幕): a green 「都市高速入口」 panel and a yellow 「歩行者 自転車 原付 立入禁止!!」 one
  (the operator's real name is never written: AGENTS.md, the fictional 「都市高速」 stands for it);
- the 立入禁止看板 (「はいっちゃだめ」 as a red headline): the moped, the bicycle and the walker crossed out in red;
- the purple 「ETC専用」 board of the ETC gate's gantry;
- the white 「ETC」 painted on the lane before the gate (drawn upright here, stretched along the lane
  by the game, as road lettering is);
- the yellow and black stripes of the 開閉バー.

ENTRANCE_SHEET in src/world/entranceMarks.ts holds the same regions. The test in tests/entranceMarks.test.ts
checks SHEET against that list. The lettering uses Noto Sans JP (OFL 1.1, pinned and checked by car_textures.py).
Run through `just make-entrance-textures`.
"""

from __future__ import annotations

import math
from pathlib import Path

from car_textures import get_noto_font
from PIL import Image, ImageDraw

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
OUT = PROJECT_ROOT / "assets" / "expressway" / "entrance" / "entrance.png"

W, H = 2048, 1024
# x, y, width, height in px (top-left origin). Mirrored by ENTRANCE_SHEET in entranceMarks.ts. At least
# 16 px of clear between regions: the mipmaps of one never bleed into another (a white line ran along
# the painted 「ETC」 from the board above it).
SHEET = {
    "banner": (0, 0, 2048, 456),
    "keepOut": (0, 472, 1136, 379),
    "etcBoard": (1152, 472, 896, 384),
    "roadText": (0, 872, 736, 152),
    "barStripes": (768, 880, 1280, 64),
}
GREEN = (22, 128, 72)
YELLOW = (250, 204, 21)
RED = (214, 32, 39)
BLACK = (24, 24, 24)
WHITE = (250, 250, 248)
ORANGE = (238, 120, 30)
PURPLE = (112, 44, 140)


def fit_font(text: str, size: int, max_width: float, bold: bool = True):
    font = get_noto_font(size, bold=bold)
    while font.getlength(text) > max_width and size > 8:
        size -= 2
        font = get_noto_font(size, bold=bold)
    return font


def text_centre(
    draw: ImageDraw.ImageDraw, xy: tuple[float, float], text: str, size: int, max_width: float, fill, bold=True
):
    font = fit_font(text, size, max_width, bold)
    draw.text(xy, text, font=font, fill=fill, anchor="mm")


def banner(img: Image.Image, x: int, y: int, w: int, h: int) -> None:
    """The 横断幕: green entrance panel on the left, yellow keep-out panel on the right."""
    d = ImageDraw.Draw(img)
    pad = 10
    d.rectangle([x, y, x + w - 1, y + h - 1], fill=WHITE)
    split = x + int(w * 0.47)
    d.rectangle([x + pad, y + pad, split - pad // 2, y + h - pad], fill=GREEN)
    d.rectangle([split + pad // 2, y + pad, x + w - pad, y + h - pad], fill=YELLOW)
    gx = (x + pad + split - pad // 2) / 2
    gw = split - x - 2 * pad - 40
    text_centre(d, (gx, y + h * 0.42), "都市高速入口", 230, gw, WHITE)
    text_centre(d, (gx, y + h * 0.82), "EXPRESSWAY ENTRANCE", 60, gw * 0.9, WHITE)
    # 歩行者 / 自転車 / 原付 stacked on the left of the yellow panel, then 立入禁止!! and CAR ONLY.
    lx = split + pad // 2 + 110
    for i, word in enumerate(["歩行者", "自転車", "原　付"]):
        text_centre(d, (lx, y + h * (0.24 + 0.26 * i)), word, 84, 180, RED)
    rx = (lx + 100 + x + w - pad) / 2
    rw = x + w - pad - (lx + 100) - 30
    text_centre(d, (rx, y + h * 0.44), "立入禁止!!", 200, rw, RED)
    text_centre(d, (rx, y + h * 0.84), "CAR ONLY", 62, rw * 0.6, RED)


def crossed(d: ImageDraw.ImageDraw, cx: float, cy: float, r: float) -> None:
    """The red ring and bar over a pictogram (the bar from upper left to lower right)."""
    width = max(6, int(r * 0.16))
    d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=RED, width=width)
    k = r * math.sqrt(0.5) * 0.92
    d.line([cx - k, cy - k, cx + k, cy + k], fill=RED, width=width)


def walker(d: ImageDraw.ImageDraw, cx: float, cy: float, s: float) -> None:
    w = max(4, int(s * 0.12))
    d.ellipse([cx - s * 0.12, cy - s * 0.78, cx + s * 0.12, cy - s * 0.54], fill=BLACK)
    d.line([cx, cy - s * 0.5, cx - s * 0.05, cy + s * 0.05], fill=BLACK, width=w)
    d.line([cx - s * 0.05, cy + s * 0.05, cx - s * 0.28, cy + s * 0.62], fill=BLACK, width=w)
    d.line([cx - s * 0.05, cy + s * 0.05, cx + s * 0.25, cy + s * 0.6], fill=BLACK, width=w)
    d.line([cx - s * 0.02, cy - s * 0.38, cx - s * 0.32, cy - s * 0.05], fill=BLACK, width=w)
    d.line([cx - s * 0.02, cy - s * 0.38, cx + s * 0.3, cy - s * 0.1], fill=BLACK, width=w)


def bicycle(d: ImageDraw.ImageDraw, cx: float, cy: float, s: float, motor: bool = False) -> None:
    w = max(4, int(s * 0.08))
    rw = s * (0.26 if motor else 0.3)
    back = (cx - s * 0.42, cy + s * 0.3)
    front = (cx + s * 0.42, cy + s * 0.3)
    for wx, wy in (back, front):
        d.ellipse([wx - rw, wy - rw, wx + rw, wy + rw], outline=BLACK, width=w)
    if motor:
        # The moped: a body over the back wheel, a front fork and a rider in a helmet.
        d.polygon(
            [
                (cx - s * 0.62, cy + s * 0.05),
                (cx + s * 0.1, cy + s * 0.05),
                (cx + s * 0.2, cy + s * 0.3),
                (cx - s * 0.5, cy + s * 0.3),
            ],
            fill=BLACK,
        )
        d.line([front, (cx + s * 0.3, cy - s * 0.3)], fill=BLACK, width=w)
        d.ellipse([cx - s * 0.2, cy - s * 0.82, cx + s * 0.04, cy - s * 0.58], fill=BLACK)
        d.line([cx - s * 0.1, cy - s * 0.56, cx - s * 0.2, cy + s * 0.02], fill=BLACK, width=w + 2)
        d.line([cx - s * 0.12, cy - s * 0.4, cx + s * 0.28, cy - s * 0.3], fill=BLACK, width=w)
        return
    seat = (cx - s * 0.12, cy - s * 0.12)
    crank = (cx - s * 0.02, cy + s * 0.3)
    head = (cx + s * 0.3, cy - s * 0.18)
    d.line([back, crank, head, front], fill=BLACK, width=w)
    d.line([back, seat, crank], fill=BLACK, width=w)
    d.line([seat, head], fill=BLACK, width=w)
    d.ellipse([cx - s * 0.12, cy - s * 0.86, cx + s * 0.1, cy - s * 0.64], fill=BLACK)
    d.line([cx - s * 0.04, cy - s * 0.62, seat], fill=BLACK, width=w + 2)
    d.line([cx - s * 0.06, cy - s * 0.5, head], fill=BLACK, width=w)


def keep_out(img: Image.Image, x: int, y: int, w: int, h: int) -> None:
    """The 「はいっちゃだめ」 board: the words as a big red headline, then three crossed-out pictograms.

    Round 2 on the Mac: with the words in a narrow blue column, they could be read only 2 m before
    the mouth. The headline now takes the top third of the board.
    """
    d = ImageDraw.Draw(img)
    d.rectangle([x, y, x + w - 1, y + h - 1], fill=WHITE, outline=(160, 160, 160), width=4)
    head_h = int(h * 0.34)
    d.rectangle([x + 8, y + 8, x + w - 9, y + head_h], fill=RED)
    text_centre(d, (x + w * 0.42, y + 8 + head_h / 2 - 4), "はいっちゃだめ！", int(head_h * 0.8), w * 0.62, WHITE)
    text_centre(d, (x + w * 0.86, y + 8 + head_h * 0.3), "DO NOT", int(head_h * 0.3), w * 0.2, WHITE)
    text_centre(d, (x + w * 0.86, y + 8 + head_h * 0.68), "ENTER", int(head_h * 0.3), w * 0.2, WHITE)
    cell = (w - 16) / 3
    labels = [("原付", "MOPED"), ("自転車", "BICYCLE"), ("歩行者", "PEDESTRIAN")]
    for i, (kanji, en) in enumerate(labels):
        size = min(cell * 0.5, h - head_h - 44)
        top = y + head_h + (h - head_h - size) / 2 + 2
        left = x + 8 + cell * i + 14
        px = left + size / 2
        d.rectangle([left, top, left + size, top + size], fill=(255, 236, 200), outline=ORANGE, width=8)
        cy = top + size / 2
        if i == 0:
            bicycle(d, px, cy + size * 0.04, size * 0.36, motor=True)
        elif i == 1:
            bicycle(d, px, cy + size * 0.04, size * 0.36)
        else:
            walker(d, px, cy + size * 0.04, size * 0.38)
        crossed(d, px, cy, size * 0.42)
        room = x + 8 + cell * (i + 1) - (left + size) - 12
        tx = left + size + 6 + room / 2
        text_centre(d, (tx, cy - size * 0.1), kanji, int(size * 0.3), room, BLACK)
        text_centre(d, (tx, cy + size * 0.24), en, int(size * 0.13), room, BLACK)


def etc_board(img: Image.Image, x: int, y: int, w: int, h: int) -> None:
    """The ETC gate's board: white lettering on purple, a white border."""
    d = ImageDraw.Draw(img)
    d.rectangle([x, y, x + w - 1, y + h - 1], fill=WHITE)
    d.rounded_rectangle([x + 14, y + 14, x + w - 15, y + h - 15], radius=22, fill=PURPLE)
    text_centre(d, (x + w / 2, y + h * 0.42), "ETC専用", 210, w * 0.84, WHITE)
    text_centre(d, (x + w / 2, y + h * 0.8), "ETC ONLY", 64, w * 0.5, WHITE)


def road_text(img: Image.Image, x: int, y: int, w: int, h: int) -> None:
    """「ETC」 in white on clear, for the lane before the gate."""
    layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    size = int(h * 1.2)
    font = fit_font("ETC", size, w * 0.92)
    while font.getbbox("ETC")[3] - font.getbbox("ETC")[1] > h * 0.88:
        size -= 4
        font = fit_font("ETC", size, w * 0.92)
    left, top, right, bottom = font.getbbox("ETC")
    d.text(((w - (right - left)) / 2 - left, (h - (bottom - top)) / 2 - top), "ETC", font=font, fill=(*WHITE, 255))
    img.alpha_composite(layer, (x, y))


def bar_stripes(img: Image.Image, x: int, y: int, w: int, h: int) -> None:
    """The 開閉バー: yellow and black bands along it, 8 of each, slanted."""
    d = ImageDraw.Draw(img)
    d.rectangle([x, y, x + w - 1, y + h - 1], fill=YELLOW)
    band = w / 16
    for i in range(0, 17, 2):
        x0 = x + i * band
        d.polygon([(x0, y + h), (x0 + band, y + h), (x0 + band + h * 0.6, y), (x0 + h * 0.6, y)], fill=BLACK)
    d.rectangle([x + w - 1, y, x + w - 1, y + h - 1], fill=YELLOW)


def main() -> None:
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    painters = {
        "banner": banner,
        "keepOut": keep_out,
        "etcBoard": etc_board,
        "roadText": road_text,
        "barStripes": bar_stripes,
    }
    for name, (x, y, w, h) in SHEET.items():
        painters[name](img, x, y, w, h)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    img.save(OUT, optimize=True)
    print(f"wrote {OUT.relative_to(PROJECT_ROOT)}")


if __name__ == "__main__":
    main()
