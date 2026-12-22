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
pole sign and its panel (24 HOURS, 空, the prices). Beside the rows lies what every chain has alike: the
looks through a store's window, its doors, a pump's and a pay machine's face, notices and bins. Only the
colour schemes recall the kinds of shop: every name is invented and no real mark or logo is drawn.
Lettering: Noto Sans JP (OFL 1.1, pinned and checked by car_textures.py).

Knowledge: knowledge/chain-spots.md
"""

from __future__ import annotations

import json
import math
import random
from pathlib import Path

import numpy as np
from car_textures import get_noto_font
from PIL import Image, ImageDraw, ImageFilter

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


# ---------------------------------------------------------------------------- through a store's window

GOODS = [
    (214, 72, 58),
    (62, 122, 192),
    (238, 186, 60),
    (92, 158, 96),
    (232, 232, 228),
    (236, 138, 54),
    (150, 92, 160),
    (120, 78, 52),
    (238, 170, 184),
    (60, 66, 84),
]


def packages(draw: ImageDraw.ImageDraw, r: random.Random, x0: float, x1: float, foot: float, tall: float):
    """A row of goods on a shelf: runs of one product, a gap where some are sold."""
    x = x0
    while x < x1 - 2:
        colour = r.choice(GOODS)
        wide = tall * r.uniform(0.35, 0.8)
        high = tall * r.uniform(0.62, 0.96)
        for _ in range(r.randint(2, 5)):
            if x + wide > x1:
                break
            if r.random() > 0.09:
                shade = r.uniform(0.86, 1.06)
                fill = tuple(min(255, int(c * shade)) for c in colour)
                draw.rectangle((x, foot - high, x + wide * 0.93, foot), fill=fill)
                label = tuple(min(255, int(c * 0.4 + 150)) for c in colour)
                draw.rectangle((x + wide * 0.12, foot - high * 0.68, x + wide * 0.8, foot - high * 0.36), fill=label)
            x += wide
        x += tall * 0.05


def rack(draw: ImageDraw.ImageDraw, r: random.Random, box: tuple[float, float, float, float], rows: int, back):
    """Shelves with goods, their price rails before them."""
    x0, y0, x1, y1 = box
    draw.rectangle(box, fill=back)
    step = (y1 - y0) / rows
    for k in range(rows):
        foot = y0 + step * (k + 1) - step * 0.13
        packages(draw, r, x0 + 3, x1 - 3, foot, step * 0.8)
        draw.rectangle((x0, foot, x1, foot + step * 0.1), fill=(226, 228, 224))
        for q in range(int((x1 - x0) / (step * 0.7))):
            px = x0 + q * step * 0.7 + step * 0.1
            draw.rectangle(
                (px, foot + 1, px + step * 0.24, foot + step * 0.09), fill=r.choice([(250, 250, 240), (250, 226, 90)])
            )


def interior(draw: ImageDraw.ImageDraw, w: int, h: int):
    """The shop behind: ceiling with its lamps running away, the wall of refrigerators at the back."""
    draw.rectangle((0, 0, w, h), fill=(222, 224, 216))
    far_top, far_foot = h * 0.24, h * 0.62
    draw.polygon([(0, 0), (w, 0), (w, far_top), (0, far_top)], fill=(236, 237, 230))
    for lane in (0.2, 0.55, 0.9):
        x = w * (0.5 + (lane - 0.5) * 1.5)
        q = w * (0.5 + (lane - 0.5) * 0.7)
        draw.polygon(
            [(x - w * 0.05, 0), (x + w * 0.05, 0), (q + w * 0.02, far_top), (q - w * 0.02, far_top)],
            fill=(255, 255, 250),
        )
    draw.polygon([(0, far_foot), (w, far_foot), (w, h), (0, h)], fill=(196, 192, 182))
    for k in range(1, 5):
        y = far_foot + (h - far_foot) * (k / 5) ** 1.6
        draw.line((0, y, w, y), fill=(180, 176, 166), width=2)


def bay(kind: int, w: int, h: int) -> Image.Image:
    """What stands behind one pane: 0 magazines, 1 an aisle, 2 the drinks, 3 a cash machine, 4 the counter,
    5 daily goods behind a printed film."""
    s = 3
    W, H = w * s, h * s
    r = random.Random(4100 + kind)
    img = Image.new("RGB", (W, H))
    draw = ImageDraw.Draw(img)
    interior(draw, W, H)
    if kind in (0, 1, 4, 5):
        for d in range(4):  # the refrigerators' doors at the back
            x = W * (0.04 + 0.24 * d)
            rack(draw, r, (x, H * 0.27, x + W * 0.2, H * 0.58), 5, (238, 246, 248))
    if kind == 0:
        for row in range(3):  # covers facing the street, the rows one over the other
            y = H * (0.5 + 0.15 * row)
            draw.rectangle((0, y - 4, W, y + H * 0.15), fill=(120, 124, 126))
            x = 4
            while x < W:
                wide = W * r.uniform(0.13, 0.19)
                colour = r.choice(GOODS)
                draw.rectangle((x, y, x + wide - 5, y + H * 0.135), fill=colour)
                pale = tuple(min(255, c + 90) for c in colour)
                draw.rectangle((x + 4, y + 5, x + wide - 9, y + H * 0.028), fill=pale)
                draw.ellipse((x + wide * 0.2, y + H * 0.04, x + wide * 0.72, y + H * 0.12), fill=(236, 206, 184))
                for q in range(2):
                    yy = y + H * (0.095 + 0.016 * q)
                    draw.line((x + 6, yy, x + wide * r.uniform(0.5, 0.85), yy), fill=pale, width=4)
                x += wide
    elif kind == 1:
        rack(draw, r, (0, H * 0.4, W * 0.4, H * 0.96), 5, (206, 208, 202))
        rack(draw, r, (W * 0.62, H * 0.4, W, H * 0.96), 5, (206, 208, 202))
        draw.rectangle((W * 0.06, H * 0.33, W * 0.34, H * 0.4), fill=(250, 214, 60))
    elif kind == 2:
        for d in range(2):
            x = W * (0.02 + 0.49 * d)
            rack(draw, r, (x, H * 0.2, x + W * 0.46, H * 0.93), 6, (240, 248, 250))
            draw.rectangle((x, H * 0.2, x + W * 0.46, H * 0.93), outline=(104, 110, 114), width=9)
            draw.rectangle((x + W * 0.42, H * 0.46, x + W * 0.44, H * 0.66), fill=(80, 84, 88))
    elif kind == 3:
        draw.rectangle((W * 0.12, H * 0.34, W * 0.56, H * 0.97), fill=(208, 212, 214))
        draw.rectangle((W * 0.17, H * 0.4, W * 0.51, H * 0.56), fill=(40, 92, 160))
        draw.rectangle((W * 0.2, H * 0.43, W * 0.48, H * 0.53), fill=(178, 220, 240))
        draw.polygon(
            [(W * 0.14, H * 0.6), (W * 0.54, H * 0.6), (W * 0.58, H * 0.67), (W * 0.1, H * 0.67)], fill=(120, 126, 130)
        )
        draw.rectangle((W * 0.12, H * 0.28, W * 0.56, H * 0.34), fill=(32, 120, 84))
        draw.text(
            (W * 0.34, H * 0.31),
            "現金機",
            font=get_noto_font(int(H * 0.045), bold=True),
            fill=(250, 250, 250),
            anchor="mm",
        )
        rack(draw, r, (W * 0.66, H * 0.42, W, H * 0.97), 5, (206, 208, 202))
    elif kind == 4:
        for k in range(3):
            x = W * (0.05 + 0.31 * k)
            draw.rectangle((x, H * 0.16, x + W * 0.28, H * 0.27), fill=(66, 40, 30))
            draw.rectangle((x + 8, H * 0.175, x + W * 0.12, H * 0.255), fill=r.choice(GOODS[:6]))
            for q in range(3):
                draw.line(
                    (x + W * 0.14, H * (0.185 + 0.027 * q), x + W * 0.25, H * (0.185 + 0.027 * q)),
                    fill=(240, 230, 210),
                    width=5,
                )
        draw.rectangle((0, H * 0.62, W, H), fill=(214, 208, 196))
        draw.rectangle((0, H * 0.6, W, H * 0.63), fill=(150, 112, 78))
        draw.rectangle((W * 0.08, H * 0.45, W * 0.44, H * 0.6), fill=(250, 226, 170))
        rack(draw, r, (W * 0.1, H * 0.465, W * 0.42, H * 0.59), 2, (252, 214, 140))
        draw.rectangle((W * 0.6, H * 0.47, W * 0.82, H * 0.6), fill=(54, 58, 62))
        # Somebody at the till.
        draw.ellipse((W * 0.66, H * 0.33, W * 0.77, H * 0.41), fill=(70, 52, 44))
        draw.rectangle((W * 0.61, H * 0.41, W * 0.82, H * 0.48), fill=(70, 130, 170))
    else:
        rack(draw, r, (0, H * 0.3, W, H * 0.62), 3, (212, 214, 208))
        film = Image.new("L", (W, H), 0)
        ImageDraw.Draw(film).rectangle((0, int(H * 0.6), W, H), fill=218)
        img.paste(Image.new("RGB", (W, H), (240, 242, 238)), (0, 0), film)
        draw = ImageDraw.Draw(img)
        for _ in range(26):
            x, y = r.uniform(0, W), r.uniform(H * 0.63, H * 0.98)
            q = r.uniform(8, 34)
            draw.ellipse(
                (x - q, y - q, x + q, y + q), fill=r.choice([(222, 230, 222), (210, 224, 230), (236, 224, 206)])
            )
    return behind_glass(img, r, w, h, soft=1.6 * s)


def behind_glass(img: Image.Image, r: random.Random, w: int, h: int, soft: float) -> Image.Image:
    """A shop seen from the street: a little soft, darker to its foot, the sky lying on the pane, its lower edge
    splashed, the marks of hands and of old tape."""
    W, H = img.size
    img = img.filter(ImageFilter.GaussianBlur(soft * 0.35))
    a = np.asarray(img, dtype=np.float32)
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    a *= (1.02 - 0.2 * (y / H) ** 2)[..., None]
    slant = (x * 0.55 + y) / H
    sky = np.zeros((H, W), np.float32)
    for _ in range(3):
        at, wide = r.uniform(0.1, 1.5), r.uniform(0.03, 0.13)
        sky += np.clip(1 - np.abs(slant - at) / wide, 0, 1) ** 0.6 * r.uniform(0.05, 0.13)
    sky += 0.1 * np.clip(1 - y / (H * 0.4), 0, 1)
    a += (np.array([214, 226, 236], np.float32) - a) * sky[..., None]
    low = np.clip((y / H - 0.9) / 0.1, 0, 1)
    noise = np.random.default_rng(r.randrange(1 << 30)).random((H // 12 + 2, W // 12 + 2)).astype(np.float32)
    noise = (
        np.asarray(Image.fromarray((noise * 255).astype(np.uint8)).resize((W, H), Image.Resampling.BICUBIC), np.float32)
        / 255
    )
    dirt = np.clip(low * (0.25 + 0.7 * noise) + np.clip(noise - 0.82, 0, 1) * 0.35, 0, 0.6)
    a += (np.array([128, 118, 102], np.float32) - a) * dirt[..., None]
    out = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    draw = ImageDraw.Draw(out, "RGBA")
    for _ in range(5):  # hands
        cx, cy, q = r.uniform(0, W), r.uniform(H * 0.4, H * 0.75), r.uniform(W * 0.01, W * 0.03)
        draw.ellipse((cx - q, cy - q * 1.5, cx + q, cy + q * 1.5), fill=(240, 240, 236, 26))
    for _ in range(2):  # where a notice was
        cx, cy = r.uniform(W * 0.1, W * 0.8), r.uniform(H * 0.3, H * 0.6)
        draw.rectangle((cx, cy, cx + W * 0.05, cy + H * 0.01), fill=(226, 214, 176, 130))
    return out.resize((w, h), Image.Resampling.LANCZOS)


def window(w: int, h: int, bays: list[Image.Image]) -> Image.Image:
    """The whole front as one picture, for who draws it without the parts (the macOS app)."""
    img = Image.new("RGB", (w, h), (70, 74, 78))
    pane = w / len(bays)
    for p, picture in enumerate(bays):
        x0, x1 = round(p * pane) + 2, round((p + 1) * pane)
        img.paste(picture.resize((x1 - x0, h - 3), Image.Resampling.LANCZOS), (x0, 0))
    return img


def door(w: int, h: int, behind: Image.Image) -> Image.Image:
    """Two sliding leaves shut before the shop, their stickers at the height of the eyes."""
    img = behind.resize((w * 3, h * 3), Image.Resampling.LANCZOS)
    W, H = img.size
    draw = ImageDraw.Draw(img, "RGBA")
    for k in (0, 1):
        x = W * (0.25 + 0.5 * k)
        q = W * 0.075
        draw.ellipse(
            (x - q, H * 0.44 - q, x + q, H * 0.44 + q), fill=(252, 252, 250, 245), outline=(40, 110, 180, 255), width=7
        )
        draw.text(
            (x, H * 0.44), "自動", font=get_noto_font(int(q * 0.8), bold=True), fill=(40, 110, 180, 255), anchor="mm"
        )
        draw.rectangle((W * 0.5 * k, H * 0.53, W * 0.5 * (k + 1), H * 0.545), fill=(236, 120, 40, 190))
    return img.resize((w, h), Image.Resampling.LANCZOS)


# ---------------------------------------------------------------------------- machines and notices


def used(img: Image.Image, seed: int, dust=(120, 112, 98), much=1.0) -> Image.Image:
    """A machine's face after some years: streaks from the rain, scratches where hands work, a dirty foot."""
    r = np.random.default_rng(seed)
    a = np.asarray(img, dtype=np.float32)
    h, w = a.shape[:2]
    y = np.linspace(0, 1, h, dtype=np.float32)[:, None]
    coarse = r.random((7, w // 6 + 2)).astype(np.float32)
    runs = (
        np.asarray(
            Image.fromarray((coarse * 255).astype(np.uint8)).resize((w, h), Image.Resampling.BICUBIC), np.float32
        )
        / 255
    )
    share = np.clip((runs - 0.58) * 0.8, 0, 0.3) + np.clip((y - 0.82) / 0.18, 0, 1) * (0.12 + 0.3 * runs)
    a += (np.array(dust, np.float32) - a) * (share * much)[..., None]
    out = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    draw = ImageDraw.Draw(out, "RGBA")
    for _ in range(int(34 * much)):
        x0, y0 = r.uniform(0, w), h * r.uniform(0.25, 0.95)
        a0, long = r.uniform(-0.5, 0.5), w * r.uniform(0.03, 0.16)
        tone = (236, 236, 230, 70) if r.random() < 0.6 else (40, 38, 36, 80)
        draw.line((x0, y0, x0 + long * math.cos(a0), y0 + long * math.sin(a0)), fill=tone, width=1)
    return out


def pump_face(w: int, h: int) -> Image.Image:
    """A pump's working side: the display over the three grades' keys, a notice, the nozzles' pockets below."""
    s = 3
    W, H = w * s, h * s
    img = Image.new("RGB", (W, H), (232, 234, 232))
    draw = ImageDraw.Draw(img)
    f = lambda size, bold=True: get_noto_font(int(H * size), bold=bold)  # noqa: E731
    draw.rectangle((W * 0.07, H * 0.05, W * 0.93, H * 0.33), fill=(38, 42, 46))
    for k, (label, value) in enumerate((("金額", "5,040"), ("数量", "30.00"), ("単価", "168"))):
        y = H * (0.1 + 0.085 * k)
        draw.text((W * 0.12, y), label, font=f(0.036), fill=(214, 218, 220), anchor="lm")
        draw.rectangle((W * 0.36, y - H * 0.033, W * 0.89, y + H * 0.033), fill=(150, 168, 146))
        draw.text((W * 0.87, y), value, font=f(0.055), fill=(22, 30, 24), anchor="rm")
    for k, (label, colour) in enumerate(
        (("レギュラー", (206, 40, 36)), ("ハイオク", (238, 190, 30)), ("軽油", (38, 140, 78)))
    ):
        x = W * (0.07 + 0.293 * k)
        draw.rounded_rectangle((x, H * 0.37, x + W * 0.274, H * 0.47), W * 0.02, fill=colour)
        draw.text(
            (x + W * 0.137, H * 0.42),
            label,
            font=f(0.034),
            fill=(255, 255, 255) if k != 1 else (30, 30, 30),
            anchor="mm",
        )
    draw.rectangle((W * 0.07, H * 0.5, W * 0.6, H * 0.61), fill=(250, 250, 246), outline=(200, 40, 36), width=5)
    draw.text((W * 0.335, H * 0.535), "火気厳禁", font=f(0.05), fill=(200, 40, 36), anchor="mm")
    draw.text((W * 0.335, H * 0.585), "エンジン停止", font=f(0.032), fill=(40, 40, 40), anchor="mm")
    draw.ellipse(
        (W * 0.69, H * 0.505, W * 0.86, H * 0.505 + W * 0.17), fill=(36, 38, 40), outline=(238, 190, 30), width=8
    )
    draw.text((W * 0.775, H * 0.505 + W * 0.085), "静電気", font=f(0.024), fill=(240, 240, 236), anchor="mm")
    for k in range(3):  # the pockets
        x = W * (0.09 + 0.293 * k)
        draw.rounded_rectangle((x, H * 0.66, x + W * 0.235, H * 0.93), W * 0.03, fill=(46, 48, 50))
        draw.rounded_rectangle((x + W * 0.05, H * 0.69, x + W * 0.185, H * 0.9), W * 0.02, fill=(24, 25, 27))
    return used(img.resize((w, h), Image.Resampling.LANCZOS), 71, much=0.8)


def pay_face(w: int, h: int, chain: dict) -> Image.Image:
    """A coin car park's pay machine: the tariff, a screen, the keys, the slots."""
    s = 3
    W, H = w * s, h * s
    img = Image.new("RGB", (W, H), rgb(chain["ground"]))
    draw = ImageDraw.Draw(img)
    f = lambda size: get_noto_font(int(H * size), bold=True)  # noqa: E731
    draw.rectangle((0, 0, W, H * 0.09), fill=(26, 26, 26))
    draw.text((W / 2, H * 0.045), "精算機", font=f(0.05), fill=rgb(chain["ground"]), anchor="mm")
    draw.rectangle((W * 0.08, H * 0.12, W * 0.92, H * 0.27), fill=(250, 250, 246))
    for k, line in enumerate(("20分 ¥300", "最大 ¥1,800")):
        draw.text((W / 2, H * (0.16 + 0.065 * k)), line, font=f(0.042), fill=(200, 36, 30), anchor="mm")
    draw.rectangle((W * 0.08, H * 0.29, W * 0.92, H * 0.86), fill=(204, 208, 210))
    draw.rectangle((W * 0.14, H * 0.31, W * 0.86, H * 0.42), fill=(30, 40, 46))
    draw.text((W / 2, H * 0.365), "車室番号を押す", font=f(0.026), fill=(130, 236, 150), anchor="mm")
    for k in range(12):
        x, y = W * (0.17 + 0.155 * (k % 3)), H * (0.455 + 0.045 * (k // 3))
        draw.rounded_rectangle(
            (x, y, x + W * 0.125, y + H * 0.036), 8, fill=(244, 244, 240), outline=(120, 124, 126), width=3
        )
        draw.text((x + W * 0.062, y + H * 0.018), "123456789*0#"[k], font=f(0.025), fill=(40, 40, 40), anchor="mm")
    draw.rounded_rectangle((W * 0.68, H * 0.47, W * 0.84, H * 0.53), 10, fill=(214, 60, 44))
    draw.rounded_rectangle((W * 0.68, H * 0.555, W * 0.84, H * 0.615), 10, fill=(50, 130, 80))
    draw.rectangle((W * 0.16, H * 0.665, W * 0.62, H * 0.69), fill=(30, 30, 32))
    draw.text((W * 0.16, H * 0.71), "紙幣", font=f(0.022), fill=(50, 50, 50), anchor="lm")
    draw.ellipse(
        (W * 0.7, H * 0.655, W * 0.82, H * 0.655 + W * 0.12), fill=(140, 144, 146), outline=(70, 72, 74), width=5
    )
    draw.rectangle((W * 0.755, H * 0.662, W * 0.765, H * 0.695), fill=(20, 20, 20))
    draw.rounded_rectangle((W * 0.3, H * 0.75, W * 0.7, H * 0.83), 12, fill=(36, 38, 40))
    return used(img.resize((w, h), Image.Resampling.LANCZOS), 72)


def poster(kind: int, w: int, h: int) -> Image.Image:
    """An invented notice for a store's window, its colours gone pale."""
    s = 3
    W, H = w * s, h * s
    ground, ink, head, tail = (
        ((252, 232, 150), (190, 50, 34), "おにぎり", "よりどり 2 個 ¥260"),
        ((206, 232, 240), (30, 84, 140), "つめたい麦茶", "ただいま ¥98"),
    )[kind]
    img = Image.new("RGB", (W, H), ground)
    draw = ImageDraw.Draw(img)
    draw.rectangle((0, 0, W, H * 0.2), fill=ink)
    draw.text(
        (W / 2, H * 0.1),
        head,
        font=fit_text(draw, head, int(H * 0.13), int(W * 0.88)),
        fill=(255, 255, 255),
        anchor="mm",
    )
    if kind == 0:
        for x, y in ((0.32, 0.5), (0.66, 0.56)):
            q = W * 0.2
            cx, cy = W * x, H * y
            draw.polygon([(cx, cy - q), (cx + q, cy + q * 0.75), (cx - q, cy + q * 0.75)], fill=(250, 250, 246))
            draw.rectangle((cx - q * 0.38, cy + q * 0.05, cx + q * 0.38, cy + q * 0.75), fill=(34, 44, 36))
    else:
        draw.rounded_rectangle((W * 0.38, H * 0.3, W * 0.62, H * 0.74), 20, fill=(176, 116, 52))
        draw.rectangle((W * 0.44, H * 0.25, W * 0.56, H * 0.31), fill=(240, 240, 236))
        draw.rectangle((W * 0.38, H * 0.44, W * 0.62, H * 0.6), fill=(246, 246, 240))
    draw.text((W / 2, H * 0.87), tail, font=fit_text(draw, tail, int(H * 0.09), int(W * 0.9)), fill=ink, anchor="mm")
    pale = Image.blend(img, Image.new("RGB", (W, H), (236, 234, 226)), 0.18 + 0.1 * kind)
    return used(pale.resize((w, h), Image.Resampling.LANCZOS), 80 + kind, much=0.5)


def rules(w: int, h: int) -> Image.Image:
    """The small print under a car park's sign."""
    s = 3
    W, H = w * s, h * s
    img = Image.new("RGB", (W, H), (246, 246, 240))
    draw = ImageDraw.Draw(img)
    draw.rectangle((0, 0, W, H * 0.2), fill=(32, 32, 32))
    draw.text(
        (W / 2, H * 0.1), "ご利用の前に", font=get_noto_font(int(H * 0.12), bold=True), fill=(250, 214, 20), anchor="mm"
    )
    lines = (
        "車高 2.1 m まで・車長 5 m まで",
        "無断駐車は ¥30,000 をいただきます",
        "場内の事故・盗難は責任を負いません",
        "困ったときは 00-0000-0000",
    )
    for k, line in enumerate(lines):
        draw.text(
            (W * 0.04, H * (0.31 + 0.18 * k)),
            line,
            font=get_noto_font(int(H * 0.095), bold=True),
            fill=(40, 40, 40),
            anchor="lm",
        )
    return used(img.resize((w, h), Image.Resampling.LANCZOS), 90)


def bin_faces(w: int, h: int) -> Image.Image:
    """Three bins side by side, what each is for over its mouth."""
    s = 3
    W, H = w * s, h * s
    img = Image.new("RGB", (W, H), (176, 180, 182))
    draw = ImageDraw.Draw(img)
    third = W / 3
    for k, (label, colour) in enumerate(
        (("もえるごみ", (196, 60, 44)), ("ペットボトル", (44, 110, 170)), ("カン・ビン", (52, 138, 84)))
    ):
        x = third * k
        draw.rectangle((x + 6, 6, x + third - 6, H - 6), fill=(198, 202, 204), outline=(120, 124, 126), width=5)
        draw.rectangle((x + 18, H * 0.05, x + third - 18, H * 0.2), fill=colour)
        draw.text(
            (x + third / 2, H * 0.125),
            label,
            font=fit_text(draw, label, int(H * 0.1), int(third * 0.78)),
            fill=(255, 255, 255),
            anchor="mm",
        )
        if k == 0:
            draw.rounded_rectangle((x + third * 0.18, H * 0.27, x + third * 0.82, H * 0.44), 14, fill=(30, 32, 34))
        else:
            draw.ellipse((x + third * 0.3, H * 0.26, x + third * 0.7, H * 0.26 + third * 0.4), fill=(30, 32, 34))
        draw.rectangle((x + third * 0.44, H * 0.68, x + third * 0.56, H * 0.71), fill=(110, 114, 116))
    return used(img.resize((w, h), Image.Resampling.LANCZOS), 91, much=1.3)


def shared_art(cells: dict, chains: list[dict]) -> dict[str, Image.Image]:
    """The cells beside the rows, by their names in the sheet's layout."""
    size = {name: (c["w"], c["h"]) for name, c in cells.items()}
    art = {f"bay{k}": bay(k, *size[f"bay{k}"]) for k in range(6)}
    art["door"] = door(*size["door"], art["bay1"])
    art["pump"] = pump_face(*size["pump"])
    art["pay"] = pay_face(*size["pay"], next(c for c in chains if c["kind"] == "park"))
    art["posterA"], art["posterB"] = poster(0, *size["posterA"]), poster(1, *size["posterB"])
    art["rules"] = rules(*size["rules"])
    art["bins"] = bin_faces(*size["bins"])
    assert set(art) == set(cells), "the sheet's layout and the drawing name different cells"
    return art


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
    art = shared_art(sheet_spec["art"], chains)
    for name, picture in art.items():
        sheet.paste(picture, (sheet_spec["art"][name]["x"], sheet_spec["art"][name]["y"]))
    bays = [art[f"bay{k}"] for k in (0, 5, 1, 2, 3, 4)]
    for i, chain in enumerate(chains):
        y = i * row
        b = sheet_spec["band"]
        sheet.paste(band(chain, b["w"], b["h"]), (b["x"], y + b["y"]))
        s = sheet_spec["strip"]
        if chain["kind"] == "conv":
            second = window(s["w"], s["h"], bays)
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
