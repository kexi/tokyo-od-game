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
"""The made-up chains' artwork: one sheet (assets/chainspots/textures/chainspots.png).

Reads assets/chainspots/chains.json (written from src/world/chainSpotsData.ts by `just
make-chain-spot-textures`) and draws a row a chain: the shop's band, a second strip (a convenience
store's lit window, a car park's tariff board, a filling station's SELF band), the square face of the
pole sign and its panel (24 HOURS, 空, the prices). Only the colour schemes recall the kinds of shop:
every name is invented and no real mark or logo is drawn. Lettering: Noto Sans JP (OFL 1.1, pinned and
checked by car_textures.py).

Knowledge: knowledge/chain-spots.md
"""

from __future__ import annotations

import json
from pathlib import Path

from car_textures import get_noto_font
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
SPEC = ROOT / "assets" / "chainspots" / "chains.json"
OUT = ROOT / "assets" / "chainspots" / "textures" / "chainspots.png"
# Drawn at twice the size and reduced, for clean edges.
SS = 2


def rgb(hex_colour: str) -> tuple[int, int, int]:
    h = hex_colour.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def fit_text(draw: ImageDraw.ImageDraw, text: str, size: int, most_w: int, bold: bool = True):
    """The font at `size` px, smaller until `text` fits `most_w`."""
    while size > 8:
        font = get_noto_font(size, bold=bold)
        left, _, right, _ = draw.textbbox((0, 0), text, font=font)
        if right - left <= most_w:
            return font
        size -= 2
    return get_noto_font(size, bold=bold)


def stripes_at(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], colours: list[str], bar: int, where: str):
    """Bars across the box: one at the bottom, two top and bottom, three or more stacked at the bottom."""
    x0, y0, x1, y1 = box
    if len(colours) == 2 and where == "split":
        draw.rectangle((x0, y0, x1, y0 + bar), fill=rgb(colours[0]))
        draw.rectangle((x0, y1 - bar, x1, y1), fill=rgb(colours[1]))
        return
    y = y1 - bar * len(colours)
    for c in colours:
        draw.rectangle((x0, y, x1, y + bar), fill=rgb(c))
        y += bar


def band(chain: dict, w: int, h: int) -> Image.Image:
    """The shop's band: the made-up name over the chain's colours."""
    img = Image.new("RGB", (w * SS, h * SS), rgb(chain["ground"]))
    draw = ImageDraw.Draw(img)
    bar = 9 * SS
    stripes_at(draw, (0, 0, w * SS, h * SS), list(chain["stripes"]), bar, "split")
    font = fit_text(draw, chain["name"], 62 * SS, int(w * SS * 0.62))
    draw.text((w * SS * 0.45, h * SS * 0.44), chain["name"], font=font, fill=rgb(chain["ink"]), anchor="mm")
    small = fit_text(draw, chain["latin"], 26 * SS, int(w * SS * 0.24))
    draw.text((w * SS * 0.88, h * SS * 0.44), chain["latin"], font=small, fill=rgb(chain["ink"]), anchor="mm")
    return img.resize((w, h), Image.Resampling.LANCZOS)


def window(w: int, h: int) -> Image.Image:
    """A convenience store's glass front from outside: lit shelves, posters, the mullions."""
    img = Image.new("RGB", (w * SS, h * SS), (236, 240, 236))
    draw = ImageDraw.Draw(img)
    shelf = (198, 204, 200)
    goods = [(214, 92, 70), (78, 140, 200), (238, 190, 70), (110, 170, 110), (200, 200, 205)]
    pane = w * SS // 6
    for p in range(6):
        x0 = p * pane
        for r, y in enumerate((0.36, 0.58, 0.8)):
            yy = int(h * SS * y)
            draw.rectangle((x0, yy, x0 + pane, yy + 3 * SS), fill=shelf)
            for k in range(9):
                gx = x0 + 8 * SS + k * (pane - 16 * SS) // 9
                draw.rectangle(
                    (gx, yy - 13 * SS, gx + (pane - 16 * SS) // 11, yy),
                    fill=goods[(p * 7 + r * 3 + k) % len(goods)],
                )
        if p in (1, 4):
            draw.rectangle(
                (x0 + 30 * SS, int(h * SS * 0.06), x0 + pane - 30 * SS, int(h * SS * 0.24)), fill=(250, 250, 250)
            )
            draw.rectangle(
                (x0 + 36 * SS, int(h * SS * 0.09), x0 + pane - 36 * SS, int(h * SS * 0.14)), fill=(220, 60, 60)
            )
        draw.rectangle((x0, 0, x0 + 3 * SS, h * SS), fill=(70, 74, 78))
    return img.resize((w, h), Image.Resampling.LANCZOS)


def tariff(chain: dict, w: int, h: int) -> Image.Image:
    """A coin car park's board along the lot: invented hours and prices."""
    img = Image.new("RGB", (w * SS, h * SS), rgb(chain["ground"]))
    draw = ImageDraw.Draw(img)
    ink = rgb(chain["ink"])
    text = "24時間営業　20分 ¥300　入庫後24時間 最大 ¥1,800"
    font = fit_text(draw, text, 46 * SS, int(w * SS * 0.9))
    draw.text((w * SS / 2, h * SS * 0.42), text, font=font, fill=ink, anchor="mm")
    draw.rectangle((0, h * SS - 12 * SS, w * SS, h * SS), fill=ink)
    return img.resize((w, h), Image.Resampling.LANCZOS)


def self_band(chain: dict, w: int, h: int) -> Image.Image:
    """A filling station's second band: SELF and the hours."""
    img = Image.new("RGB", (w * SS, h * SS), (250, 250, 250))
    draw = ImageDraw.Draw(img)
    # A white chain's accent is its lettering.
    accent = chain["ink"] if chain["ground"] == "#ffffff" else chain["ground"]
    stripes_at(draw, (0, 0, w * SS, h * SS), [accent], 12 * SS, "bottom")
    font = fit_text(draw, "セルフ SELF　24H", 60 * SS, int(w * SS * 0.7))
    draw.text((w * SS / 2, h * SS * 0.44), "セルフ SELF　24H", font=font, fill=rgb(accent), anchor="mm")
    return img.resize((w, h), Image.Resampling.LANCZOS)


def pole_face(chain: dict, s: int) -> Image.Image:
    """The square face on top of the pole."""
    img = Image.new("RGB", (s * SS, s * SS), rgb(chain["ground"]))
    draw = ImageDraw.Draw(img)
    ink = rgb(chain["ink"])
    if chain["kind"] == "park":
        r = s * SS * 0.3
        c = (s * SS / 2, s * SS * 0.4)
        draw.ellipse((c[0] - r, c[1] - r, c[0] + r, c[1] + r), fill=ink)
        draw.text(c, "P", font=get_noto_font(int(r * 1.5), bold=True), fill=rgb(chain["ground"]), anchor="mm")
        font = fit_text(draw, chain["name"], 30 * SS, int(s * SS * 0.9))
        draw.text((s * SS / 2, s * SS * 0.84), chain["name"], font=font, fill=ink, anchor="mm")
        return img.resize((s, s), Image.Resampling.LANCZOS)
    stripes_at(draw, (0, 0, s * SS, s * SS), list(chain["stripes"]), 9 * SS, "split")
    name = chain["name"]
    lines = [name] if len(name) <= 4 else [name[: (len(name) + 1) // 2], name[(len(name) + 1) // 2 :]]
    for i, line in enumerate(lines):
        y = s * SS * (0.42 if len(lines) == 1 else 0.3 + 0.24 * i)
        font = fit_text(draw, line, 66 * SS, int(s * SS * 0.84))
        draw.text((s * SS / 2, y), line, font=font, fill=ink, anchor="mm")
    small = fit_text(draw, chain["latin"], 26 * SS, int(s * SS * 0.84))
    draw.text((s * SS / 2, s * SS * 0.8), chain["latin"], font=small, fill=ink, anchor="mm")
    return img.resize((s, s), Image.Resampling.LANCZOS)


def panel(chain: dict, s: int) -> Image.Image:
    """Under the face: 24 HOURS (a store), 空 (a car park), the prices (a station; invented)."""
    kind = chain["kind"]
    if kind == "fuel":
        img = Image.new("RGB", (s * SS, s * SS), (24, 24, 26))
        draw = ImageDraw.Draw(img)
        rows = [("レギュラー", "168"), ("ハイオク", "179"), ("軽油", "148")]
        for i, (label, price) in enumerate(rows):
            y = s * SS * (0.2 + 0.3 * i)
            draw.text(
                (s * SS * 0.06, y), label, font=get_noto_font(22 * SS, bold=True), fill=(240, 240, 240), anchor="lm"
            )
            draw.text(
                (s * SS * 0.95, y), price, font=get_noto_font(54 * SS, bold=True), fill=(255, 60, 40), anchor="rm"
            )
        return img.resize((s, s), Image.Resampling.LANCZOS)
    if kind == "park":
        img = Image.new("RGB", (s * SS, s * SS), (24, 24, 26))
        draw = ImageDraw.Draw(img)
        draw.text(
            (s * SS / 2, s * SS * 0.5), "空", font=get_noto_font(150 * SS, bold=True), fill=(60, 230, 90), anchor="mm"
        )
        return img.resize((s, s), Image.Resampling.LANCZOS)
    img = Image.new("RGB", (s * SS, s * SS), (250, 250, 250))
    draw = ImageDraw.Draw(img)
    stripes_at(draw, (0, 0, s * SS, s * SS), list(chain["stripes"]), 9 * SS, "split")
    ink = rgb(chain["ink"] if chain["ground"] == "#ffffff" else chain["ground"])
    draw.text((s * SS / 2, s * SS * 0.38), "24", font=get_noto_font(110 * SS, bold=True), fill=ink, anchor="mm")
    draw.text((s * SS / 2, s * SS * 0.72), "HOURS", font=get_noto_font(44 * SS, bold=True), fill=ink, anchor="mm")
    return img.resize((s, s), Image.Resampling.LANCZOS)


def main() -> None:
    spec = json.loads(SPEC.read_text(encoding="utf-8"))
    sheet_spec = spec["sheet"]
    chains = spec["chains"]
    row = sheet_spec["row"]
    sheet = Image.new("RGB", (sheet_spec["width"], row * len(chains)), (128, 128, 128))
    for i, chain in enumerate(chains):
        y = i * row
        b = sheet_spec["band"]
        sheet.paste(band(chain, b["w"], b["h"]), (b["x"], y + b["y"]))
        s = sheet_spec["strip"]
        if chain["kind"] == "conv":
            second = window(s["w"], s["h"])
        elif chain["kind"] == "park":
            second = tariff(chain, s["w"], s["h"])
        else:
            second = self_band(chain, s["w"], s["h"])
        sheet.paste(second, (s["x"], y + s["y"]))
        p = sheet_spec["pole"]
        sheet.paste(pole_face(chain, p["w"]), (p["x"], y + p["y"]))
        q = sheet_spec["panel"]
        sheet.paste(panel(chain, q["w"]), (q["x"], y + q["y"]))
    w = sheet_spec["white"]
    sheet.paste(Image.new("RGB", (w["w"], w["h"]), (255, 255, 255)), (w["x"], w["y"]))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(OUT, optimize=True)
    print(f"wrote {OUT} ({sheet.width}x{sheet.height})")


if __name__ == "__main__":
    main()
