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
"""The 電柱's 貼り紙 and はり札: one sheet (assets/poles/textures/posters.png).

Reads assets/poles/posters.json (written from src/world/polePosterArt.ts; run through
`just make-pole-poster-textures`). The flyers are drawn in rows of 2:3 faces, lettered across, then
the plates in one row of 1:3 faces, lettered down. Every flyer is weathered (fading, creases, grime,
tape at the corners); a torn-off one is transparent where the paper is gone, and the game cuts it
out by the alpha. No real business, group, logo or URL; the telephone numbers cannot be dialled
(03-0…, knowledge/pole-posters.md). The lettering is Noto Sans JP (OFL 1.1, pinned and checked by
car_textures.py).

Knowledge: knowledge/pole-posters.md
"""

from __future__ import annotations

import json
import random
from pathlib import Path

import numpy as np
from car_textures import get_noto_font
from PIL import Image, ImageDraw
from signboard_textures import rgb, write_down

ROOT = Path(__file__).resolve().parents[2]
SPEC = ROOT / "assets" / "poles" / "posters.json"
OUT = ROOT / "assets" / "poles" / "textures" / "posters.png"
# Drawn at twice the size and reduced, for clean edges on the small strokes.
SS = 2
TAPE = (236, 230, 205)


def write_across(face: Image.Image, text: str, box: tuple[int, int, int, int], colour: tuple[int, int, int]) -> None:
    """`text` in one horizontal line, as large as fits `box` (x0, y0, x1, y1), centred."""
    x0, y0, x1, y1 = box
    size = max(4, y1 - y0)
    font = get_noto_font(size, bold=True)
    width = font.getlength(text)
    if width > x1 - x0:
        size = max(4, int(size * (x1 - x0) / width))
        font = get_noto_font(size, bold=True)
    ImageDraw.Draw(face).text(((x0 + x1) / 2, (y0 + y1) / 2), text, font=font, fill=(*colour, 255), anchor="mm")


def cat(face: Image.Image, box: tuple[int, int, int, int]) -> None:
    """A sitting cat's silhouette in a grey photo frame (the photo a lost-cat notice carries)."""
    x0, y0, x1, y1 = box
    draw = ImageDraw.Draw(face)
    draw.rectangle(box, fill=(214, 206, 190, 255), outline=(60, 60, 60, 255), width=3 * SS)
    w, h = x1 - x0, y1 - y0
    cx, base = x0 + w * 0.5, y1 - h * 0.08
    fur = (176, 104, 44, 255)
    # Body, head, ears, tail.
    draw.ellipse((cx - w * 0.2, base - h * 0.55, cx + w * 0.2, base), fill=fur)
    hr = w * 0.13
    hy = base - h * 0.62
    draw.ellipse((cx - hr, hy - hr, cx + hr, hy + hr), fill=fur)
    for s in (-1, 1):
        draw.polygon(
            [
                (cx + s * hr * 0.25, hy - hr * 0.7),
                (cx + s * hr * 0.95, hy - hr * 1.5),
                (cx + s * hr * 1.0, hy - hr * 0.2),
            ],
            fill=fur,
        )
        draw.ellipse(
            (cx + s * hr * 0.45 - 4 * SS, hy - 4 * SS, cx + s * hr * 0.45 + 4 * SS, hy + 4 * SS), fill=(40, 90, 40, 255)
        )
    draw.line(
        [(cx + w * 0.18, base - h * 0.05), (cx + w * 0.34, base - h * 0.1), (cx + w * 0.38, base - h * 0.35)],
        fill=fur,
        width=round(w * 0.06),
    )
    # Stripes of the 茶トラ.
    for k in range(4):
        y = base - h * (0.12 + k * 0.1)
        draw.line([(cx - w * 0.16, y), (cx - w * 0.05, y - h * 0.03)], fill=(120, 62, 22, 255), width=2 * SS)
        draw.line([(cx + w * 0.16, y), (cx + w * 0.05, y - h * 0.03)], fill=(120, 62, 22, 255), width=2 * SS)


def stripes(face: Image.Image, height: int) -> None:
    """Yellow-and-black hazard edges across the top and bottom."""
    w, h = face.size
    draw = ImageDraw.Draw(face)
    for y0 in (0, h - height):
        draw.rectangle((0, y0, w, y0 + height), fill=(244, 210, 26, 255))
        for x in range(-height, w + height, height):
            draw.polygon(
                [(x, y0 + height), (x + height // 2, y0 + height), (x + height, y0), (x + height // 2, y0)],
                fill=(27, 26, 26, 255),
            )


def tape(face: Image.Image, at: tuple[float, float], angle: float, rng: random.Random) -> None:
    """A strip of packing tape, a little see-through, over (x, y) at `angle` degrees."""
    w, h = face.size
    piece = Image.new("RGBA", (round(w * 0.22), round(w * 0.075)), (*TAPE, 170))
    grain = ImageDraw.Draw(piece)
    for _ in range(12):
        x = rng.uniform(0, piece.width)
        grain.line([(x, 0), (x + rng.uniform(-4, 4), piece.height)], fill=(*TAPE, 120), width=1)
    piece = piece.rotate(angle, expand=True, resample=Image.Resampling.BICUBIC)
    face.alpha_composite(piece, (round(at[0] - piece.width / 2), round(at[1] - piece.height / 2)))


def ragged(y: float, w: int, rng: random.Random, rough: float) -> list[tuple[float, float]]:
    """A torn edge across the face around height y."""
    points, x = [], 0.0
    while x < w:
        points.append((x, y + rng.uniform(-rough, rough)))
        x += rng.uniform(w * 0.02, w * 0.06)
    points.append((w, y + rng.uniform(-rough, rough)))
    return points


def weather(face: Image.Image, rng: random.Random, strength: float) -> Image.Image:
    """Sun-faded, creased and dirtied: the colours pulled towards a dull paper, folds as light and dark lines."""
    a = np.asarray(face).astype(np.float32)
    h, w = a.shape[:2]
    rgb_ = a[..., :3]
    dull = np.array([196, 188, 168], dtype=np.float32)
    rgb_ = rgb_ * (1 - 0.22 * strength) + dull * 0.22 * strength
    # Grime: darker towards the bottom (rain off the pole), blotches.
    yy = np.linspace(0, 1, h)[:, None, None]
    rgb_ *= 1 - 0.12 * strength * yy**2
    # Seeded (not Image.effect_noise): the sheet must come out the same on every run.
    blotches = np.random.default_rng(rng.randrange(1 << 30)).normal(128, 40, (h // 8 + 1, w // 8 + 1))
    blotches = Image.fromarray(np.clip(blotches, 0, 255).astype(np.uint8))
    noise = np.asarray(blotches.resize((w, h), Image.Resampling.BICUBIC), dtype=np.float32)
    rgb_ *= 1 - 0.08 * strength * ((noise[..., None] - 128) / 128)
    a[..., :3] = rgb_
    out = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    # On a layer of its own and composited: ImageDraw replaces RGBA pixels, alpha and all, so a
    # see-through line drawn straight onto the face would cut a see-through line in it.
    folds = Image.new("RGBA", out.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(folds)
    # Creases: a fold or two, light on one side and dark on the other.
    for _ in range(rng.randint(1, 3)):
        x0, y0 = rng.uniform(0, w), 0
        x1, y1 = rng.uniform(0, w), h
        if rng.random() < 0.5:
            x0, y0, x1, y1 = 0, rng.uniform(0, h), w, rng.uniform(0, h)
        draw.line([(x0, y0), (x1, y1)], fill=(255, 255, 255, 60), width=2 * SS)
        draw.line([(x0 + 2 * SS, y0 + 2 * SS), (x1 + 2 * SS, y1 + 2 * SS)], fill=(0, 0, 0, 45), width=2 * SS)
    folds.putalpha(Image.composite(folds.getchannel("A"), Image.new("L", out.size, 0), out.getchannel("A")))
    out.alpha_composite(folds)
    return out


def draw_paper(design: dict, width: int, height: int, seed: int) -> Image.Image:
    rng = random.Random(seed)
    w, h = width * SS, height * SS
    ground = rgb(design["ground"])
    decor = design["decor"]
    face = Image.new("RGBA", (w, h), (*ground, 255))
    draw = ImageDraw.Draw(face)
    pad = round(w * 0.06)
    if "frame" in decor:
        draw.rectangle(
            (pad // 2, pad // 2, w - pad // 2, h - pad // 2),
            outline=(*rgb(design["lines"][0]["ink"]), 255),
            width=3 * SS,
        )
    top, bottom = pad, h - pad
    if "stripes" in decor:
        band = round(h * 0.06)
        stripes(face, band)
        top, bottom = band + pad // 2, h - band - pad // 2
    lines = design["lines"]
    photo = 0.0
    if "cat" in decor:
        photo = 0.36
    total = sum(line["size"] for line in lines) + photo
    gap = (bottom - top) * (1 - total) / max(1, len(lines) + (1 if photo else 0))
    y = top + gap / 2
    for i, line in enumerate(lines):
        if photo and i == 1:
            ph = (bottom - top) * photo
            cat(face, (round(w * 0.2), round(y), round(w * 0.8), round(y + ph)))
            y += ph + gap
        lh = (bottom - top) * line["size"]
        if "band" in line:
            draw.rectangle((pad // 2, y - gap * 0.2, w - pad // 2, y + lh + gap * 0.2), fill=(*rgb(line["band"]), 255))
        write_across(face, line["text"], (pad, round(y), w - pad, round(y + lh)), rgb(line["ink"]))
        y += lh + gap
    face = weather(face, rng, rng.uniform(0.5, 1.0))
    if "torn" in decor:
        # Torn away below a ragged line: transparent there, a strip of white paper fibre along the edge.
        mask = Image.new("L", (w, h), 255)
        cut = ragged(h * rng.uniform(0.3, 0.42), w, rng, h * 0.05)
        ImageDraw.Draw(mask).polygon([*cut, (w, h), (0, h)], fill=0)
        fibre = Image.new("L", (w, h), 0)
        ImageDraw.Draw(fibre).line(cut, fill=255, width=3 * SS)
        face.paste((238, 234, 222, 255), (0, 0), fibre)
        face.putalpha(Image.composite(face.getchannel("A"), Image.new("L", (w, h), 0), mask))
        # A scrap of the lower corner still under its tape.
        scrap = Image.new("L", (w, h), 0)
        ImageDraw.Draw(scrap).polygon([(0, h * 0.88), (w * 0.2, h * 0.86), (w * 0.24, h), (0, h)], fill=255)
        face.paste((*ground, 255), (0, 0), scrap)
        tape(face, (w * 0.1, h * 0.93), rng.uniform(-35, -20), rng)
    elif "tape" in decor:
        # Nothing left but tape and shreds of paper under it.
        face = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        for (x, y_), angle in (((0.1, 0.05), 30), ((0.9, 0.06), -25), ((0.12, 0.93), -30), ((0.86, 0.9), 35)):
            shred = Image.new("RGBA", (round(w * 0.16), round(w * 0.1)), (232, 228, 214, 255))
            shred = shred.rotate(rng.uniform(-40, 40), expand=True)
            face.alpha_composite(shred, (round(w * x - shred.width / 2), round(h * y_ - shred.height / 2)))
            tape(face, (w * x, h * y_), angle + rng.uniform(-8, 8), rng)
        return face.resize((width, height), Image.Resampling.LANCZOS)
    for x, y_, angle in ((0.06, 0.03, 35), (0.94, 0.03, -35), (0.06, 0.97, -35), (0.94, 0.97, 35)):
        if rng.random() < 0.8:
            tape(face, (w * x, h * y_), angle + rng.uniform(-10, 10), rng)
    return face.resize((width, height), Image.Resampling.LANCZOS)


def draw_plate(design: dict, width: int, height: int, seed: int) -> Image.Image:
    rng = random.Random(seed)
    w, h = width * SS, height * SS
    ground = rgb(design["ground"])
    face = Image.new("RGBA", (w, h), (*ground, 255))
    draw = ImageDraw.Draw(face)
    pad = round(w * 0.1)
    if "frame" in design["decor"]:
        draw.rectangle(
            (pad // 2, pad // 2, w - pad // 2, h - pad // 2),
            outline=(*rgb(design["lines"][0]["ink"]), 255),
            width=3 * SS,
        )
    lines = design["lines"]
    total = sum(line["size"] for line in lines)
    gap = (h - 2 * pad) * (1 - total) / max(1, len(lines))
    y = pad + gap / 2
    for line in lines:
        lh = (h - 2 * pad) * line["size"]
        write_down(face, line["text"], (pad, round(y), w - pad, round(y + lh)), rgb(line["ink"]), round(w * 0.78))
        y += lh + gap
    # The holes the wire goes through, at the top and bottom.
    for hy in (pad * 0.45, h - pad * 0.45):
        r = 3 * SS
        draw.ellipse((w / 2 - r, hy - r, w / 2 + r, hy + r), fill=(90, 90, 90, 255))
    if "rust" in design["decor"]:
        stains = Image.new("RGBA", face.size, (0, 0, 0, 0))
        draw = ImageDraw.Draw(stains)
        for _ in range(14):
            x = rng.uniform(0, w)
            y0 = rng.uniform(0, h * 0.6)
            draw.line(
                [(x, y0), (x + rng.uniform(-3, 3), y0 + rng.uniform(h * 0.1, h * 0.4))],
                fill=(122, 66, 30, 150),
                width=rng.randint(2, 5) * SS,
            )
        for _ in range(30):
            x, y0, r = rng.uniform(0, w), rng.uniform(0, h), rng.uniform(2, 7) * SS
            draw.ellipse((x - r, y0 - r, x + r, y0 + r), fill=(140, 76, 34, 200))
        face.alpha_composite(stains)
    face = weather(face, rng, rng.uniform(0.3, 0.6))
    return face.resize((width, height), Image.Resampling.LANCZOS)


def main() -> None:
    spec = json.loads(SPEC.read_text(encoding="utf-8"))
    sheet = spec["sheet"]
    paper, plate = sheet["paper"], sheet["plate"]
    pw, ph = paper["face"]
    lw, lh = plate["face"]
    for name, designs, layout in (("paper", spec["paper"], paper), ("plate", spec["plate"], plate)):
        if len(designs) != layout["columns"] * layout["rows"]:
            raise SystemExit(f"{len(designs)} {name} designs for a sheet of {layout['columns']} x {layout['rows']}")
    width = max(paper["columns"] * pw, plate["columns"] * lw)
    paper_height = paper["rows"] * ph
    out = Image.new("RGBA", (width, paper_height + plate["rows"] * lh), (0, 0, 0, 0))
    for i, design in enumerate(spec["paper"]):
        face = draw_paper(design, pw, ph, seed=1000 + i)
        out.paste(face, ((i % paper["columns"]) * pw, (i // paper["columns"]) * ph))
    for i, design in enumerate(spec["plate"]):
        face = draw_plate(design, lw, lh, seed=2000 + i)
        out.paste(face, ((i % plate["columns"]) * lw, paper_height + (i // plate["columns"]) * lh))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    out.save(OUT, optimize=True)
    print(
        f"{OUT.relative_to(ROOT)}: {len(spec['paper'])} flyers, {len(spec['plate'])} plates, {OUT.stat().st_size} bytes"
    )


if __name__ == "__main__":
    main()
