# /// script
# requires-python = ">=3.11"
# dependencies = [
#     "pillow>=10.0.0",
#     "numpy>=1.26.0",
# ]
# [tool.uv]
# exclude-newer = "2026-10-03T00:00:00Z"
# ///
"""Procedural textures for 千葉城（千葉市立郷土博物館）(scripts/blender/chiba_castle.py).

The keep is a castle-style building of white plaster walls with grilled windows (連子窓), grey
tiled roofs (本瓦葺: rows of round cover tiles) and a cut-stone base (石垣). Everything is drawn
from rectangles, fixed seeds and smooth noise: no photographs, fonts, crests (家紋) or lettering.
Each texture is a world-unit tile; TILES gives the metres one tile covers (chiba_castle.py maps
UVs in the same units). Image rows run top to bottom while UV v runs bottom to top.

Usage:
    uv run scripts/textures/chiba_castle_textures.py              # write assets/landmarks/textures/cc_*
    uv run scripts/textures/chiba_castle_textures.py sheet.png    # also save a contact sheet
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
from PIL import Image

SEED = 20261219
PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
OUTPUT_DIR = PROJECT_ROOT / "assets" / "landmarks" / "textures"

# Metres covered by one tile (u, v); scripts/blender/chiba_castle.py uses the same numbers.
TILES = {
    "cc_wall.jpg": (4.0, 4.0),
    "cc_roof.jpg": (3.0, 3.0),
    "cc_stone.jpg": (6.0, 3.0),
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

    def shade(self, k: np.ndarray) -> None:
        self.a *= k[:, :, None]

    def image(self) -> Image.Image:
        return Image.fromarray(np.clip(self.a, 0, 255).astype(np.uint8))


PLASTER = (236, 236, 230)
GRILLE_BACK = (58, 62, 66)  # the dark room behind the bars
GRILLE_BAR = (214, 214, 208)  # the white-plastered square bars of a 連子窓
FRAME = (196, 196, 190)


def wall() -> Image.Image:
    """White plaster, one grilled window (連子窓 1.8 x 1.0 m) in the middle of each 4 m."""
    t = Tile(512, 512, TILES["cc_wall.jpg"], PLASTER)
    t.shade(0.97 + 0.03 * noise(512, 512, 18, SEED))
    u0, u1, v0, v1 = 1.1, 2.9, 1.45, 2.45
    t.rect(u0 - 0.08, v0 - 0.1, u1 + 0.08, v1 + 0.08, FRAME)
    t.rect(u0, v0, u1, v1, GRILLE_BACK)
    bars = 9
    for k in range(bars):
        x = u0 + (k + 0.5) * (u1 - u0) / bars
        t.rect(x - 0.045, v0, x + 0.045, v1, GRILLE_BAR)
    # the sill's shadow
    t.rect(u0 - 0.08, v0 - 0.16, u1 + 0.08, v0 - 0.1, (200, 200, 194))
    return t.image()


ROOF = np.array((122, 128, 136), np.float32)


def roof() -> Image.Image:
    """本瓦葺: round cover tiles every 0.3 m across, courses every 0.3 m down the slope (u across, v up)."""
    t = Tile(384, 384, TILES["cc_roof.jpg"], ROOF)
    t.shade(0.9 + 0.12 * noise(384, 384, 10, SEED + 1))
    pitch = 0.3
    for k in range(10):
        x = k * pitch
        t.rect(x + 0.02, 0, x + 0.11, 3.0, ROOF * 1.18)  # the lit side of the round tile
        t.rect(x + 0.11, 0, x + 0.15, 3.0, ROOF * 0.78)  # its shadowed side
        t.rect(x + 0.15, 0, x + 0.3, 3.0, ROOF * 0.92)  # the flat tile between
    for k in range(10):
        y = k * pitch
        t.rect(0, y, 3.0, y + 0.025, ROOF * 0.7)
    return t.image()


STONE = np.array((128, 126, 120), np.float32)


def stone() -> Image.Image:
    """打込接ぎの石垣: courses of roughly squared blocks with dark joints."""
    t = Tile(768, 384, TILES["cc_stone.jpg"], STONE)
    rng = np.random.default_rng(SEED + 2)
    grain = noise(768, 384, 40, SEED + 3)
    y = 0.0
    while y < 3.0 - 1e-6:
        h = min(3.0 - y, float(rng.uniform(0.45, 0.7)))
        x = float(rng.uniform(0, 0.6))
        t.rect(0, y, x, y + h, STONE * float(rng.normal(1.0, 0.07)))
        while x < 6.0 - 1e-6:
            w = min(6.0 - x, float(rng.uniform(0.7, 1.3)))
            t.rect(x, y, x + w, y + h, STONE * float(rng.normal(1.0, 0.08)))
            t.rect(x, y, x + 0.04, y + h, STONE * 0.45)
            x += w
        t.rect(0, y, 6.0, y + 0.04, STONE * 0.45)
        y += h
    t.shade(0.9 + 0.2 * grain)
    return t.image()


def main() -> None:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    images = {"cc_wall.jpg": wall(), "cc_roof.jpg": roof(), "cc_stone.jpg": stone()}
    for name, img in images.items():
        img.save(OUTPUT_DIR / name, quality=90)
        print(f"wrote {OUTPUT_DIR / name} {img.size}")
    if len(sys.argv) > 1:
        sheet = Image.new("RGB", (sum(i.width for i in images.values()), max(i.height for i in images.values())))
        x = 0
        for img in images.values():
            sheet.paste(img, (x, 0))
            x += img.width
        sheet.save(sys.argv[1])


if __name__ == "__main__":
    main()
