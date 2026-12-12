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
"""The lit windows of the vending machines: two designs side by side (vending_display.png).

Rows of plain bottles and cans in invented colours over their price strips and buttons. No maker, no
brand, no product name: the only lettering is the common words つめたい / あたたかい / ドリンク and a
price, in Noto Sans JP (OFL 1.1, pinned and checked by car_textures.py).

Usage: uv run scripts/textures/vending_textures.py   (through `just make-kerbside-models`)
Knowledge: knowledge/kerbside.md
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
from car_textures import get_noto_font
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[2] / "assets" / "kerbside" / "textures" / "vending_display.png"
# One window is 0.88 x 0.98 m. Drawn at twice the size and reduced.
W, H, SS = 512, 570, 2
SEED = 20261213
HEADERS = [((24, 92, 150), (240, 246, 250)), ((232, 236, 238), (40, 70, 84))]
LIQUIDS = [
    (196, 60, 44), (232, 150, 36), (60, 128, 70), (52, 96, 170), (120, 74, 44),
    (236, 206, 70), (150, 60, 120), (74, 160, 176), (40, 42, 48), (206, 214, 210),
]  # fmt: skip


def shade(c: tuple[int, int, int], k: float) -> tuple[int, int, int]:
    return tuple(int(max(0, min(255, v * k))) for v in c)  # type: ignore[return-value]


def drink(d: ImageDraw.ImageDraw, x: float, base: float, w: float, h: float, colour, label, is_can: bool) -> None:
    """A can or a bottle standing on `base`, `w` wide and `h` tall, lit from the front."""
    x0, x1 = x - w / 2, x + w / 2
    if is_can:
        d.rounded_rectangle((x0, base - h, x1, base), w * 0.14, fill=colour)
        d.rectangle((x0 + w * 0.06, base - h, x1 - w * 0.06, base - h * 0.94), fill=(190, 194, 198))
        d.rectangle((x0, base - h * 0.66, x1, base - h * 0.3), fill=label)
    else:
        d.rounded_rectangle((x0, base - h * 0.78, x1, base), w * 0.22, fill=colour)
        d.polygon(
            [
                (x0 + w * 0.06, base - h * 0.74),
                (x1 - w * 0.06, base - h * 0.74),
                (x + w * 0.17, base - h * 0.93),
                (x - w * 0.17, base - h * 0.93),
            ],
            fill=colour,
        )
        d.rectangle((x - w * 0.19, base - h, x + w * 0.19, base - h * 0.91), fill=(238, 238, 236))
        d.rectangle((x0, base - h * 0.58, x1, base - h * 0.2), fill=label)
    # The sheen down one side and the shade down the other.
    d.rectangle((x0 + w * 0.12, base - h * 0.72, x0 + w * 0.22, base - h * 0.06), fill=shade(colour, 1.5))
    d.rectangle((x1 - w * 0.12, base - h * 0.72, x1, base - h * 0.04), fill=shade(colour, 0.7))


def window(design: int) -> Image.Image:
    rng = np.random.default_rng(SEED + design)
    w, h = W * SS, H * SS
    img = Image.new("RGB", (w, h), (226, 232, 234))
    d = ImageDraw.Draw(img)
    ground, ink = HEADERS[design]
    head = int(h * 0.1)
    d.rectangle((0, 0, w, head), fill=ground)
    d.text((w / 2, head / 2), "ドリンク", font=get_noto_font(int(head * 0.62), bold=True), fill=ink, anchor="mm")
    small = get_noto_font(int(h * 0.02), bold=True)
    rows = 3
    row_h = (h - head) / rows
    for r in range(rows):
        top = head + row_h * r
        base = top + row_h * 0.74
        # The shelf's back, brighter by its tube at the top.
        for k in range(24):
            t = k / 24
            v = 1.0 - 0.2 * t
            y0 = top + row_h * 0.74 * t
            d.rectangle((0, y0, w, y0 + row_h * 0.74 / 24 + 1), fill=shade((238, 244, 246), v))
        count = 10 if r < 2 else 8
        pitch = w / count
        # The bottom row sells hot drinks over a run of its columns.
        hot_from = int(rng.integers(3, 6)) if r == 2 else count
        k = 0
        while k < count:
            # The same product often fills two or three columns.
            run = int(rng.integers(1, 4))
            colour = LIQUIDS[int(rng.integers(len(LIQUIDS)))]
            label = LIQUIDS[int(rng.integers(len(LIQUIDS)))]
            is_can = r == 2 or bool(rng.random() < 0.25)
            tall = row_h * (0.46 if is_can else 0.66)
            for j in range(k, min(count, k + run)):
                drink(d, pitch * (j + 0.5), base, pitch * 0.62, tall, colour, label, is_can)
            k += run
        d.rectangle((0, base, w, top + row_h), fill=(54, 60, 66))
        for k in range(count):
            x0, x1 = pitch * (k + 0.1), pitch * (k + 0.9)
            is_hot = k >= hot_from
            strip = (206, 44, 36) if is_hot else (36, 96, 186)
            d.rectangle((x0, base + row_h * 0.03, x1, base + row_h * 0.1), fill=strip)
            d.rectangle((x0, base + row_h * 0.12, x1, base + row_h * 0.235), fill=(244, 244, 240))
            price = int(rng.integers(10, 18)) * 10
            at = ((x0 + x1) / 2, base + row_h * 0.178)
            d.text(at, f"{price}", font=small, fill=(30, 32, 36), anchor="mm")
        # つめたい / あたたかい over the strips of their columns.
        for word, a, b in (("つめたい", 0, hot_from), ("あたたかい", hot_from, count)):
            if b - a < 2:
                continue
            at = (pitch * (a + b) / 2, base + row_h * 0.063)
            d.text(at, word, font=get_noto_font(int(row_h * 0.07), bold=True), fill=(255, 255, 255), anchor="mm")
    return img.resize((W, H), Image.Resampling.LANCZOS)


def main() -> None:
    sheet = Image.new("RGB", (W * 2, H))
    for k in range(2):
        sheet.paste(window(k), (W * k, 0))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(OUT, optimize=True)
    print(f"wrote {OUT} {OUT.stat().st_size} bytes")


if __name__ == "__main__":
    main()
