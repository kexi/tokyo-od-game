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
"""The printed faces of the kerbside's things (streetside_signs.png): two のぼり, a 立て看板, the 日よけ's
cloths, a shop's shutter and the goods before a shop, a roadworks' board and bars, and a
station's タクシーのりば and 周辺案内図. The map is made up: no place on it is a real one.

One sheet, 2048 x 1024, its cells in streetside_cells.py (scripts/blender/kerbside_parts.py maps the
parts onto the same cells): the のぼり are 450 x 1,800 mm over the full height, and the free corner holds
plain colours for the parts of one mesh. No shop, maker or brand: only common words, in Noto Sans JP
(OFL 1.1, pinned and checked by car_textures.py).

Usage: uv run scripts/textures/streetside_textures.py   (through `just make-kerbside-models`)
Knowledge: knowledge/kerbside.md
"""

from __future__ import annotations

from pathlib import Path

from car_textures import get_noto_font
from PIL import Image, ImageDraw
from streetside_cells import CELLS, HEIGHT, SWATCHES, WIDTH, swatch_cell

OUT = Path(__file__).resolve().parents[2] / "assets" / "kerbside" / "textures" / "streetside_signs.png"
SIZE, SS = HEIGHT, 2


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


def awning(stripe, ground) -> Image.Image:
    """A 日よけ's cloth, 3 m across: stripes 25 cm wide (or one colour), the valance below a seam."""
    left, top, right, bottom = CELLS["awningRed"]
    w, h = (right - left) * SS, (bottom - top) * SS
    img = Image.new("RGB", (w, h), ground)
    d = ImageDraw.Draw(img)
    count = 12
    for i in range(0, count, 2):
        d.rectangle((w * i / count, 0, w * (i + 1) / count - 1, h), fill=stripe)
    seam = int(h * 0.82)
    # The fold over the front bar, and the hem: darker, whatever the cloth.
    shade = Image.new("L", (w, h), 0)
    s = ImageDraw.Draw(shade)
    s.rectangle((0, seam, w, h), fill=26)
    s.rectangle((0, seam - SS * 2, w, seam + SS), fill=96)
    s.rectangle((0, h - SS * 5, w, h - SS * 3), fill=70)
    for i in range(1, 3):
        x = w * i / 3
        s.rectangle((x - SS, 0, x + SS, h), fill=40)
    return Image.composite(Image.new("RGB", (w, h), (20, 20, 22)), img, shade).resize(
        (right - left, bottom - top), Image.Resampling.LANCZOS
    )


def shutter() -> Image.Image:
    """A shop's closed shutter, 3 m across and 2.45 m up: slats 8 cm high, the foot bar with its lock and a notice."""
    left, top, right, bottom = CELLS["shutter"]
    w, h = (right - left) * SS, (bottom - top) * SS
    img = Image.new("RGB", (w, h), (214, 214, 210))
    d = ImageDraw.Draw(img)
    slats = 30
    pitch = h / slats
    for i in range(slats):
        y = pitch * i
        # Each slat bulges: lit on its upper half, dark in the joint under it.
        for k, tone in enumerate((232, 226, 214, 198, 178, 150)):
            d.rectangle((0, y + pitch * k / 6, w, y + pitch * (k + 1) / 6), fill=(tone, tone, tone - 3))
        d.line((0, y + pitch - SS, w, y + pitch - SS), fill=(96, 97, 98), width=SS)
    foot = h - int(pitch * 1.6)
    d.rectangle((0, foot, w, h), fill=(168, 170, 170))
    d.line((0, foot, w, foot), fill=(84, 85, 86), width=SS * 2)
    d.rectangle((w * 0.47, foot + pitch * 0.5, w * 0.53, foot + pitch * 1.0), fill=(70, 72, 74))
    nx, ny, nw, nh = w * 0.62, h * 0.4, w * 0.13, h * 0.1
    d.rectangle((nx, ny, nx + nw, ny + nh), fill=(250, 250, 246))
    d.text(
        (nx + nw / 2, ny + nh / 2),
        "定休日",
        font=get_noto_font(int(nh * 0.55), bold=True),
        fill=(170, 34, 36),
        anchor="mm",
    )
    return img.resize((right - left, bottom - top), Image.Resampling.LANCZOS)


def card(name: str, words: str, paper, ink) -> Image.Image:
    """A price card among the goods."""
    left, top, right, bottom = CELLS[name]
    w, h = (right - left) * SS, (bottom - top) * SS
    img = Image.new("RGB", (w, h), paper)
    d = ImageDraw.Draw(img)
    d.rectangle((SS * 3, SS * 3, w - SS * 3, h - SS * 3), outline=ink, width=SS * 2)
    d.text((w / 2, h / 2), words, font=get_noto_font(int(h * 0.5), bold=True), fill=ink, anchor="mm")
    return img.resize((right - left, bottom - top), Image.Resampling.LANCZOS)


def crate() -> Image.Image:
    """The side of a wooden crate: three boards and the posts behind them."""
    left, top, right, bottom = CELLS["crate"]
    w, h = (right - left) * SS, (bottom - top) * SS
    img = Image.new("RGB", (w, h), (70, 50, 32))
    d = ImageDraw.Draw(img)
    for i, tone in enumerate(((186, 146, 98), (176, 134, 86), (182, 140, 92))):
        d.rectangle((0, h * (i / 3 + 0.02), w, h * ((i + 1) / 3 - 0.03)), fill=tone)
    for x in (0.03, 0.93):
        d.rectangle((w * x, 0, w * (x + 0.04), h), fill=(150, 112, 70))
    return img.resize((right - left, bottom - top), Image.Resampling.LANCZOS)


def stripes(d: ImageDraw.ImageDraw, box, pitch: float, colours) -> None:
    """Slanted stripes of two colours over a box, each `pitch` wide along it."""
    x0, y0, x1, y1 = box
    d.rectangle(box, fill=colours[0])
    h = y1 - y0
    x = x0 - h - pitch
    while x < x1 + h:
        d.polygon([(x, y1), (x + pitch, y1), (x + pitch + h, y0), (x + h, y0)], fill=colours[1])
        x += 2 * pitch


def works_sign() -> Image.Image:
    """標示板（工事中）, 道路工事保安施設設置基準（案） 番号12: black and white stripes, a worker, the words."""
    left, top, right, bottom = CELLS["worksSign"]
    w, h = (right - left) * SS, (bottom - top) * SS
    img = Image.new("RGB", (w, h), (246, 246, 242))
    d = ImageDraw.Draw(img)
    black = (24, 24, 26)
    band = int(h * 0.075)
    stripes(d, (0, 0, w, band), w * 0.09, ((246, 246, 242), black))
    d.rectangle((0, band, w, h), fill=(246, 246, 242))
    cx, cy, r = w / 2, h * 0.24, w * 0.36
    d.polygon([(cx, cy - r), (cx + r, cy), (cx, cy + r), (cx - r, cy)], fill=black)
    r -= w * 0.03
    d.polygon([(cx, cy - r), (cx + r, cy), (cx, cy + r), (cx - r, cy)], fill=(236, 190, 40))
    # A figure bent over a shovel at a heap: head, back, legs, shovel.
    u = w * 0.01
    d.ellipse((cx - 2 * u, cy - 17 * u, cx + 5 * u, cy - 10 * u), fill=black)
    d.line([(cx - 1 * u, cy - 9 * u), (cx - 8 * u, cy + 1 * u)], fill=black, width=int(6 * u))
    d.line(
        [(cx - 8 * u, cy + 1 * u), (cx - 3 * u, cy + 7 * u), (cx - 5 * u, cy + 14 * u)], fill=black, width=int(4 * u)
    )
    d.line([(cx - 8 * u, cy + 1 * u), (cx - 14 * u, cy + 13 * u)], fill=black, width=int(4 * u))
    d.line([(cx - 2 * u, cy - 7 * u), (cx + 5 * u, cy + 1 * u)], fill=black, width=int(3 * u))
    d.line([(cx - 3 * u, cy - 1 * u), (cx + 12 * u, cy + 9 * u)], fill=black, width=int(2 * u))
    d.polygon([(cx + 7 * u, cy + 14 * u), (cx + 13 * u, cy + 6 * u), (cx + 19 * u, cy + 14 * u)], fill=black)
    vertical(d, "工事中", w / 2, h * 0.41, h * 0.98, int(w * 0.46), black)
    d.rectangle((0, 0, w - 1, h - 1), outline=(120, 122, 124), width=SS * 2)
    return img.resize((right - left, bottom - top), Image.Resampling.LANCZOS)


def bar() -> Image.Image:
    """A コーンバー, 1.45 m long: yellow and black."""
    left, top, right, bottom = CELLS["bar"]
    w, h = (right - left) * SS, (bottom - top) * SS
    img = Image.new("RGB", (w, h))
    stripes(ImageDraw.Draw(img), (0, 0, w, h), w / 14, ((238, 190, 30), (28, 28, 30)))
    return img.resize((right - left, bottom - top), Image.Resampling.LANCZOS)


def taxi_sign() -> Image.Image:
    """タクシーのりば: a taxi from the side, white on blue, and the words on white under it. No company's name."""
    left, top, right, bottom = CELLS["taxi"]
    w, h = (right - left) * SS, (bottom - top) * SS
    blue, white = (28, 74, 148), (248, 248, 246)
    img = Image.new("RGB", (w, h), white)
    d = ImageDraw.Draw(img)
    d.rectangle((0, 0, w, h * 0.68), fill=blue)
    # The car: its body, its cabin with two windows, the lamp on its roof, the wheels.
    y = h * 0.5
    d.rounded_rectangle((w * 0.12, y - h * 0.15, w * 0.88, y), radius=int(w * 0.05), fill=white)
    d.polygon(
        [(w * 0.27, y - h * 0.14), (w * 0.36, y - h * 0.29), (w * 0.64, y - h * 0.29), (w * 0.74, y - h * 0.14)],
        fill=white,
    )
    d.polygon(
        [(w * 0.33, y - h * 0.145), (w * 0.39, y - h * 0.255), (w * 0.485, y - h * 0.255), (w * 0.485, y - h * 0.145)],
        fill=blue,
    )
    d.polygon(
        [
            (w * 0.515, y - h * 0.145),
            (w * 0.515, y - h * 0.255),
            (w * 0.615, y - h * 0.255),
            (w * 0.685, y - h * 0.145),
        ],
        fill=blue,
    )
    d.rounded_rectangle((w * 0.43, y - h * 0.36, w * 0.57, y - h * 0.3), radius=int(w * 0.02), fill=(246, 204, 70))
    for cx in (w * 0.29, w * 0.71):
        d.ellipse((cx - w * 0.085, y - h * 0.075, cx + w * 0.085, y + h * 0.095), fill=blue)
        d.ellipse((cx - w * 0.06, y - h * 0.05, cx + w * 0.06, y + h * 0.07), fill=white)
        d.ellipse((cx - w * 0.025, y - h * 0.015, cx + w * 0.025, y + h * 0.035), fill=blue)
    d.text((w / 2, h * 0.84), "タクシーのりば", font=get_noto_font(int(w * 0.125), bold=True), fill=blue, anchor="mm")
    d.rectangle((0, 0, w - 1, h - 1), outline=blue, width=SS * 3)
    return img.resize((right - left, bottom - top), Image.Resampling.LANCZOS)


def area_map() -> Image.Image:
    """周辺案内図: a made-up town. Blocks, streets, a railway with its 駅, a park, a red 現在地."""
    left, top, right, bottom = CELLS["map"]
    w, h = (right - left) * SS, (bottom - top) * SS
    ink = (40, 44, 52)
    img = Image.new("RGB", (w, h), (36, 66, 108))
    d = ImageDraw.Draw(img)
    head = int(h * 0.13)
    d.text(
        (w * 0.03, head / 2),
        "周辺案内図",
        font=get_noto_font(int(head * 0.62), bold=True),
        fill=(250, 250, 248),
        anchor="lm",
    )
    m = int(w * 0.02)
    x0, y0, x1, y1 = m, head, w - m, h - m
    d.rectangle((x0, y0, x1, y1), fill=(252, 252, 250))
    mw, mh = x1 - x0, y1 - y0

    def at(u: float, v: float) -> tuple[float, float]:
        return (x0 + mw * u, y0 + mh * v)

    # Blocks: what the streets leave. Their columns and rows, uneven as a town's.
    columns = [(0.0, 0.15), (0.175, 0.33), (0.355, 0.49), (0.55, 0.7), (0.725, 0.86), (0.885, 1.0)]
    rows = [(0.0, 0.14), (0.175, 0.34), (0.5, 0.66), (0.71, 0.84), (0.875, 1.0)]
    tones = ((233, 226, 210), (226, 219, 203), (238, 231, 216))
    for i, (u0, u1) in enumerate(columns):
        for j, (v0, v1) in enumerate(rows):
            d.rectangle((*at(u0, v0), *at(u1, v1)), fill=tones[(i * 2 + j) % 3])
            # A lane through some of them.
            if (i + j) % 3 == 0:
                mid = (v0 + v1) / 2
                d.rectangle((*at(u0, mid - 0.008), *at(u1, mid + 0.008)), fill=(252, 252, 250))
    # A park with its pond, two public buildings, the wide road's yellow.
    d.rectangle((*at(0.725, 0.5), *at(0.86, 0.84)), fill=(178, 212, 158))
    d.ellipse((*at(0.75, 0.6), *at(0.83, 0.72)), fill=(150, 196, 226))
    d.rectangle((*at(0.2, 0.53), *at(0.3, 0.63)), fill=(214, 170, 150))
    d.rectangle((*at(0.38, 0.03), *at(0.46, 0.11)), fill=(196, 182, 216))
    d.rectangle((*at(0.5, 0.0), *at(0.54, 1.0)), fill=(250, 226, 140))
    # The railway: black and white by turns, with the station's box on it.
    v0, v1 = 0.405, 0.435
    d.rectangle((*at(0, v0), *at(1, v1)), fill=ink)
    for k in range(0, 40, 2):
        d.rectangle((*at(k / 40, v0 + 0.006), *at((k + 1) / 40, v1 - 0.006)), fill=(250, 250, 248))
    d.rectangle((*at(0.39, 0.365), *at(0.64, 0.475)), fill=(224, 108, 60), outline=ink, width=SS)
    d.text(at(0.515, 0.42), "駅", font=get_noto_font(int(mh * 0.085), bold=True), fill=(255, 255, 255), anchor="mm")
    # 現在地, and north.
    cx, cy = at(0.52, 0.565)
    r = mh * 0.024
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(214, 30, 36), outline=(255, 255, 255), width=SS * 2)
    tag = (cx + r * 1.6, cy - mh * 0.045, cx + r * 1.6 + mw * 0.15, cy + mh * 0.045)
    d.rounded_rectangle(tag, radius=SS * 4, fill=(214, 30, 36))
    tag_font = get_noto_font(int(mh * 0.062), bold=True)
    d.text(((tag[0] + tag[2]) / 2, cy), "現在地", font=tag_font, fill=(255, 255, 255), anchor="mm")
    nx, ny = at(0.95, 0.09)
    d.polygon([(nx, ny - mh * 0.06), (nx + mw * 0.015, ny + mh * 0.04), (nx - mw * 0.015, ny + mh * 0.04)], fill=ink)
    return img.resize((right - left, bottom - top), Image.Resampling.LANCZOS)


# Each cell's edge is drawn this far (px) beyond it, so the smaller mip levels mix it with itself.
BLEED = 4


def put(sheet: Image.Image, cell: tuple[int, int, int, int], art: Image.Image) -> None:
    left, top, right, bottom = cell
    w, h = right - left, bottom - top
    sheet.paste(art.resize((w + 2 * BLEED, h + 2 * BLEED)), (left - BLEED, top - BLEED))
    sheet.paste(art, (left, top))


def main() -> None:
    sheet = Image.new("RGB", (WIDTH, HEIGHT), (200, 200, 200))
    sheet.paste(nobori((196, 36, 40), (255, 255, 255), (250, 250, 248), "営業中"), CELLS["noboriA"][:2])
    sheet.paste(nobori((242, 196, 48), (190, 30, 34), (196, 36, 40), "大売出し"), CELLS["noboriB"][:2])
    sheet.paste(board(), CELLS["board"][:2])
    for name, colour in SWATCHES.items():
        ImageDraw.Draw(sheet).rectangle(swatch_cell(name), fill=colour)
    white = (240, 238, 230)
    put(sheet, CELLS["awningRed"], awning((186, 40, 40), white))
    put(sheet, CELLS["awningGreen"], awning((34, 104, 70), white))
    # Tinted by the game (TINTS): one cloth for every plain colour.
    put(sheet, CELLS["awningPlain"], awning((236, 236, 234), (236, 236, 234)))
    put(sheet, CELLS["shutter"], shutter())
    put(sheet, CELLS["cardSale"], card("cardSale", "特売", (246, 220, 70), (190, 30, 34)))
    put(sheet, CELLS["cardPrice"], card("cardPrice", "100円", (250, 250, 246), (30, 30, 32)))
    put(sheet, CELLS["crate"], crate())
    put(sheet, CELLS["worksSign"], works_sign())
    put(sheet, CELLS["bar"], bar())
    put(sheet, CELLS["taxi"], taxi_sign())
    put(sheet, CELLS["map"], area_map())
    OUT.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(OUT, optimize=True)
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
