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
"""The printed faces of the shop-front things (streetside_signs.png): two のぼり and a 立て看板.

One sheet, 1024 x 1024: the のぼり A (red, 営業中) on u 0-0.25, the のぼり B (yellow, 大売出し) on u
0.25-0.5, each 450 x 1,800 mm over the full height; the 立て看板's chalkboard on u 0.5-1, v 0.3-1
(scripts/blender/kerbside_parts.py maps the parts onto these). No shop, maker or brand: only common
words, in Noto Sans JP (OFL 1.1, pinned and checked by car_textures.py).

Usage: uv run scripts/textures/streetside_textures.py   (through `just make-kerbside-models`)
Knowledge: knowledge/kerbside.md
"""

from __future__ import annotations

from pathlib import Path

from car_textures import get_noto_font
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[2] / "assets" / "kerbside" / "textures" / "streetside_signs.png"
SIZE, SS = 1024, 2


def vertical(d: ImageDraw.ImageDraw, words: str, x: float, top: float, bottom: float, size: int, fill) -> None:
    """Words set top to bottom, one character under the next, spread over top..bottom."""
    font = get_noto_font(size, bold=True)
    step = (bottom - top) / len(words)
    for i, ch in enumerate(words):
        d.text((x, top + step * (i + 0.5)), ch, font=font, fill=fill, anchor="mm")


def nobori(cloth, ink, band, words: str) -> Image.Image:
    """One のぼり, 256 x 1024 at the sheet's scale: a band of the cloth's loops down its pole side and along the top."""
    w, h = 256 * SS, SIZE * SS
    img = Image.new("RGB", (w, h), cloth)
    d = ImageDraw.Draw(img)
    loops = int(w * 0.09)
    # The チチ (loops) the pole runs through: down the left (the pole's side) and along the top.
    d.rectangle((0, 0, loops, h), fill=band)
    d.rectangle((0, 0, w, loops), fill=band)
    for y in range(loops * 2, h, loops * 3):
        d.rectangle((loops * 0.25, y, loops * 0.75, y + loops * 1.2), fill=cloth)
    # A thin rule round the words, as printed ones have.
    m = int(w * 0.16)
    d.rectangle((m, loops + m * 0.6, w - m * 0.6, h - m * 0.6), outline=ink, width=int(SS * 5))
    vertical(d, words, (loops + w) / 2, loops + m * 1.2, h - m * 1.2, int(w * 0.6), ink)
    return img.resize((256, SIZE), Image.Resampling.LANCZOS)


def board() -> Image.Image:
    """The 立て看板's face, 512 x 717: a chalkboard in a wooden frame, a heading and a few lines of menu."""
    w, h = 512 * SS, 717 * SS
    img = Image.new("RGB", (w, h), (120, 82, 50))
    d = ImageDraw.Draw(img)
    f = int(w * 0.05)
    d.rectangle((f, f, w - f, h - f), fill=(34, 52, 44))
    chalk = (236, 236, 226)
    d.text((w / 2, h * 0.13), "本日のおすすめ", font=get_noto_font(int(w * 0.1), bold=True), fill=chalk, anchor="mm")
    d.line((w * 0.15, h * 0.21, w * 0.85, h * 0.21), fill=(226, 196, 92), width=SS * 4)
    rows = [("ランチ", "800円"), ("日替わり定食", "900円"), ("コーヒー", "400円")]
    small = get_noto_font(int(w * 0.075), bold=True)
    for i, (item, price) in enumerate(rows):
        y = h * (0.33 + i * 0.13)
        d.text((w * 0.14, y), item, font=small, fill=chalk, anchor="lm")
        d.text((w * 0.86, y), price, font=small, fill=(244, 204, 120), anchor="rm")
    d.text((w / 2, h * 0.8), "営業中", font=get_noto_font(int(w * 0.12), bold=True), fill=(240, 150, 150), anchor="mm")
    return img.resize((512, 717), Image.Resampling.LANCZOS)


def main() -> None:
    sheet = Image.new("RGB", (SIZE, SIZE), (200, 200, 200))
    sheet.paste(nobori((196, 36, 40), (255, 255, 255), (250, 250, 248), "営業中"), (0, 0))
    sheet.paste(nobori((242, 196, 48), (190, 30, 34), (196, 36, 40), "大売出し"), (256, 0))
    # v 0.3-1 of the sheet is its top 717 rows (glTF's v runs up from the image's foot).
    sheet.paste(board(), (512, 0))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(OUT, optimize=True)
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
