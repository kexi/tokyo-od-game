# /// script
# requires-python = ">=3.11"
# dependencies = [
#     "pillow>=10.0.0",
#     "numpy>=1.26.0",
# ]
# [tool.uv]
# exclude-newer = "2026-10-03T00:00:00Z"
# ///
"""Procedural textures for 千葉ポートタワー (scripts/blender/port_tower.py).

The shaft is clad in heat-reflecting half-mirror glass, 5,571 panes of 1,375 x 875 mm (the
operator's guide): 11 panes across each 15.12 m face, and a dark horizontal line every 4 rows
(3.5 m: 4 rows of ~10 px between lines ~41 px apart on Wikimedia Commons' Chiba_Port_Tower_2024.jpg).
The observation floors are clear glass, three floors on the same 3.5 m grid in that photograph, so
their tile shows the floor slabs and the interior behind the mullions.

Everything is drawn from rectangles, fixed seeds and smooth noise: no photos, fonts, logos or
lettering. Each texture is a world-unit tile; TILES says how many metres one tile covers
(port_tower.py maps UVs in the same units). Image rows run top to bottom while UV v runs bottom
to top, so layouts are written in metres from the bottom of the tile (Tile.rows flips them).

  *_mr.png   glTF metallicRoughness packing (G = roughness, B = metallic, linear).
  *_night.png emissive map of the night material (lit interior on black).

Usage:
    uv run scripts/textures/port_tower_textures.py              # write assets/landmarks/textures/pt_*
    uv run scripts/textures/port_tower_textures.py sheet.png    # also save a contact sheet
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
from PIL import Image

SEED = 20261219
PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
OUTPUT_DIR = PROJECT_ROOT / "assets" / "landmarks" / "textures"

PANE_W = 1.375
PANE_H = 0.875
FACE = 11 * PANE_W  # 15.125 m, one face
BAND = 4 * PANE_H  # 3.5 m between the dark lines
OBS_FLOOR = BAND  # one observation floor, slab to slab: one band of the grid (the photograph)

# Metres covered by one tile (u, v); scripts/blender/port_tower.py uses the same numbers.
# Why a whole face by 8 bands: a smaller tile repeats its pane-to-pane tint every few metres,
# which reads as a printed pattern on a 125 m tower.
TILES = {
    "pt_glass.jpg": (FACE, 8 * BAND),
    "pt_glass_mr.png": (FACE, 8 * BAND),
    "pt_obs.jpg": (FACE, 3 * OBS_FLOOR),
    "pt_obs_night.png": (FACE, 3 * OBS_FLOOR),
}


def noise(w: int, h: int, scale: float, seed: int) -> np.ndarray:
    """Tileable smooth noise in [0, 1] (low-pass filtered white noise via FFT)."""
    rng = np.random.default_rng(seed)
    f = np.fft.fft2(rng.standard_normal((h, w)))
    ky = np.fft.fftfreq(h)[:, None] * h
    kx = np.fft.fftfreq(w)[None, :] * w
    k = np.sqrt(kx**2 + ky**2)
    k[0, 0] = 1
    f *= np.exp(-((k / scale) ** 2))
    f[0, 0] = 0
    n = np.real(np.fft.ifft2(f))
    return (n - n.min()) / (n.max() - n.min() + 1e-9)


class Tile:
    """An RGB float canvas addressed in metres from the tile's bottom-left corner."""

    def __init__(self, px_w: int, px_h: int, metres: tuple[float, float], fill):
        self.w, self.h = px_w, px_h
        self.mu, self.mv = metres
        self.a = np.empty((px_h, px_w, 3), np.float32)
        self.a[:] = fill

    def cols(self, u0: float, u1: float) -> slice:
        c0 = int(round(u0 / self.mu * self.w))
        return slice(max(0, c0), max(c0 + 1, int(round(u1 / self.mu * self.w))))

    def rows(self, v0: float, v1: float) -> slice:
        top = self.h - int(round(v1 / self.mv * self.h))
        bot = self.h - int(round(v0 / self.mv * self.h))
        return slice(max(0, top), max(top + 1, bot))

    def rect(self, u0, v0, u1, v1, color) -> None:
        self.a[self.rows(v0, v1), self.cols(u0, u1)] = color

    def image(self) -> Image.Image:
        return Image.fromarray(np.clip(self.a, 0, 255).astype(np.uint8))


def panes(rows: int):
    """(column, row, u0, v0, u1, v1) of every pane of a tile `rows` panes high."""
    for r in range(rows):
        for c in range(11):
            yield c, r, c * PANE_W, r * PANE_H, (c + 1) * PANE_W, (r + 1) * PANE_H


# ----------------------------------------------------------------------------- the shaft
# Base colour of the reflective glass: the material is mostly metallic, so this is the tint the
# sky's reflection takes (blue-grey, as the photographs). Each pane is tilted a hair differently
# in reality, so its reflection and roughness vary a little from pane to pane ("quilting").
GLASS = np.array((112, 150, 192), np.float32)
MULLION = (70, 78, 86)  # the thin aluminium frame between panes
BAND_LINE = (26, 32, 40)  # the dark horizontal line every 4 rows


def glass() -> Image.Image:
    rows = 32
    t = Tile(512, 1024, TILES["pt_glass.jpg"], GLASS)
    rng = np.random.default_rng(SEED)
    for _c, _r, u0, v0, u1, v1 in panes(rows):
        k = rng.normal(1.0, 0.018)
        t.rect(u0, v0, u1, v1, np.clip(GLASS * k, 0, 255))
        t.rect(u0, v1 - 0.18, u1, v1, np.clip(GLASS * k * 1.04, 0, 255))  # the upper edge catches more sky
    n = noise(t.w, t.h, 6.0, SEED + 1)
    t.a *= (0.97 + 0.06 * n)[..., None]
    for c in range(12):
        t.rect(c * PANE_W - 0.03, 0, c * PANE_W + 0.03, TILES["pt_glass.jpg"][1], MULLION)
    for r in range(rows + 1):
        v = r * PANE_H
        is_band = r % 4 == 0
        if is_band:
            t.rect(0, v - 0.16, FACE, v + 0.16, BAND_LINE)
        else:
            t.rect(0, v - 0.025, FACE, v + 0.025, MULLION)
    return t.image()


# How metallic a pane is: fully, so that a pane only reflects (its base colour is the half mirror's
# reflectance) and takes no diffuse light. Half-mirror glass has no diffuse: what it does not
# reflect goes through into the dim rooms. Why not less: the diffuse share (0.15 at the 0.85 used
# until 2026-12-20) lit both faces with the sky's and the sun's light alike and filled in the face
# that reflects the darker sky. From the reference photograph's spot (views/chiba.json
# ref-port-tower-full) the left / right brightness went 1.73 → 1.98 (Commons' photograph: 1.89).
# Lowering it (0.55, 0.4 on 2026-12-19) added more of that fill and drew the faces closer.
PANE_METALLIC = 1.0


def glass_mr() -> Image.Image:
    rows = 32
    t = Tile(512, 1024, TILES["pt_glass_mr.png"], (0, 0, 0))
    rng = np.random.default_rng(SEED + 2)
    for _c, _r, u0, v0, u1, v1 in panes(rows):
        rough = float(np.clip(rng.normal(0.06, 0.015), 0.02, 0.12))
        t.rect(u0, v0, u1, v1, (0, rough * 255, PANE_METALLIC * 255))
    frame = (0, 0.45 * 255, 0.6 * 255)
    for c in range(12):
        t.rect(c * PANE_W - 0.03, 0, c * PANE_W + 0.03, TILES["pt_glass_mr.png"][1], frame)
    for r in range(rows + 1):
        v = r * PANE_H
        half = 0.16 if r % 4 == 0 else 0.025
        t.rect(0, v - half, FACE, v + half, (0, 0.6 * 255, 0.3 * 255) if r % 4 == 0 else frame)
    return t.image()


# ----------------------------------------------------------------------------- observation floors
# Three floors of 3.5 m behind clear glass, as Commons' Chiba_Port_Tower_20111028c.jpg shows them up
# close: the room is dark, each floor's slab edge a light grey line, and here and there a pane shows
# the sky through the far side or something white inside. Until 2026-12-19 the slab was drawn dark
# and the room a mid blue-grey, the other way round, and the floors read as three dark stripes like
# an office tower's.
OBS_ROOM = (44, 52, 62)
OBS_SKY = (100, 126, 156)  # a pane that shows the sky through the far side
OBS_THING = (150, 156, 160)  # something light inside (seats, a counter, people)
OBS_SLAB = (170, 176, 182)  # the slab's edge, lit
OBS_CEILING = (64, 72, 82)
OBS_FRAME = (86, 92, 100)


def obs() -> Image.Image:
    t = Tile(512, 384, TILES["pt_obs.jpg"], OBS_ROOM)
    rng = np.random.default_rng(SEED + 5)
    for f in range(3):
        v = f * OBS_FLOOR
        for c in range(11):
            u = c * PANE_W
            if rng.random() < 0.35:  # the sky through the far side, above whatever stands in the room
                top = v + rng.uniform(2.4, 3.0)
                t.rect(u + 0.05, v + rng.uniform(1.4, 2.0), u + PANE_W - 0.05, top, OBS_SKY)
            if rng.random() < 0.3:
                x = u + rng.uniform(0.1, 0.8)
                t.rect(x, v + 0.4, x + rng.uniform(0.25, 0.5), v + rng.uniform(1.0, 1.6), OBS_THING)
        t.rect(0, v + 3.0, FACE, v + OBS_FLOOR, OBS_CEILING)
        t.rect(0, v, FACE, v + 0.35, OBS_SLAB)
        t.rect(0, v + 1.1, FACE, v + 1.15, OBS_FRAME)  # the handrail behind the glass
    for c in range(12):
        t.rect(c * PANE_W - 0.04, 0, c * PANE_W + 0.04, 3 * OBS_FLOOR, OBS_FRAME)
    n = noise(t.w, t.h, 10.0, SEED + 6)
    t.a *= (0.94 + 0.12 * n)[..., None]
    return t.image()


def obs_night() -> Image.Image:
    t = Tile(256, 192, TILES["pt_obs_night.png"], (0, 0, 0))
    for f in range(3):
        v = f * OBS_FLOOR
        t.rect(0, v + 0.45, FACE, v + 3.0, (150, 132, 104))  # the room, lit warm white
        t.rect(0, v + 2.65, FACE, v + 3.0, (255, 236, 200))  # the ceiling lights
    for c in range(12):
        t.rect(c * PANE_W - 0.05, 0, c * PANE_W + 0.05, 3 * OBS_FLOOR, (0, 0, 0))
    return t.image()


TEXTURES = {
    "pt_glass.jpg": glass,
    "pt_glass_mr.png": glass_mr,
    "pt_obs.jpg": obs,
    "pt_obs_night.png": obs_night,
}


def contact_sheet(images: dict[str, Image.Image], path: Path) -> None:
    thumbs = [im.convert("RGB").resize((256, int(256 * im.size[1] / im.size[0]))) for im in images.values()]
    sheet = Image.new("RGB", (256 * len(thumbs), max(t.size[1] for t in thumbs)), (255, 255, 255))
    for i, t in enumerate(thumbs):
        sheet.paste(t, (256 * i, 0))
    sheet.save(path)


def main() -> None:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    made = {}
    for name, fn in TEXTURES.items():
        im = fn()
        path = OUTPUT_DIR / name
        if name.endswith(".jpg"):
            im.convert("RGB").save(path, quality=85, optimize=True)
        else:
            im.save(path, optimize=True)
        made[name] = im
        print(f"{name}: {im.size[0]}x{im.size[1]} {path.stat().st_size} bytes")
    if len(sys.argv) > 1:
        contact_sheet(made, Path(sys.argv[1]))


if __name__ == "__main__":
    main()
