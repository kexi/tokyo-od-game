# /// script
# requires-python = ">=3.11"
# dependencies = [
#     "pillow>=10.0.0",
#     "numpy>=1.26.0",
# ]
# [tool.uv]
# exclude-newer = "2026-10-03T00:00:00Z"
# ///
"""Dirt and rust that lie on the city, not on a model: assets/wear/textures/wear_tile.png.

A model's own picture is the same on each copy of it. This tile is laid over them by where they stand
(src/world/streetWear.ts), so that no two copies are dirty in the same places. Wraps on all four sides.
One texel is 9.4 mm (512 over 4.8 m); up in the picture is up in the world.
  R  dust and soot in patches
  G  runs that rain left, straight down
  B  how soon a place rusts: the engine cuts it at the thing's age, so that patches grow and run down

Usage: uv run scripts/textures/wear_tile.py   (`just make-wear-tile`)
Knowledge: knowledge/street-things-models.md
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image

Field = np.ndarray
OUT = Path(__file__).resolve().parents[2] / "assets" / "wear" / "textures" / "wear_tile.png"
SIZE = 512
SEED = 20261223


def cloud(rng: np.random.Generator, across: float, down: float, slope: float = 0.0) -> Field:
    """Smooth random field, 0 … 1 evenly spread, with details of `across` × `down` texels and larger.

    Made from waves that fit the tile a whole number of times: it wraps without any seam (fields.py's
    noise wraps on one side only).
    """
    fy = np.fft.fftfreq(SIZE)[:, None] * down
    fx = np.fft.fftfreq(SIZE)[None, :] * across
    f = np.hypot(fx, fy)
    wave = np.fft.fft2(rng.normal(size=(SIZE, SIZE))) * np.exp(-((f * 2) ** 2)) * np.maximum(f, 1e-3) ** -slope
    wave[0, 0] = 0
    rank = np.real(np.fft.ifft2(wave)).ravel().argsort().argsort()
    return rank.reshape(SIZE, SIZE) / (SIZE * SIZE - 1)


def smooth(a: float, b: float, x: Field) -> Field:
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def run_down(a: Field, keep: float) -> Field:
    """Each texel or what the one above left of itself, twice round the tile so that runs cross its edge."""
    out = a.copy()
    for y in range(1, 2 * SIZE):
        out[y % SIZE] = np.maximum(out[y % SIZE], out[(y - 1) % SIZE] * keep)
    return out


def main() -> None:
    rng = np.random.default_rng(SEED)
    broad = cloud(rng, 36, 44, 0.9)
    dust = smooth(0.25, 1.0, broad) * (0.4 + 0.6 * cloud(rng, 8, 10, 0.8))
    dust = np.clip(dust + 0.35 * smooth(0.985, 1, cloud(rng, 5, 5)), 0, 1)

    # A run begins at a spot, thins out as it goes down, and is as wide as a finger or two.
    begins = smooth(0.90, 1.0, cloud(rng, 6, 14, 0.5)) * smooth(0.2, 0.8, cloud(rng, 40, 60))
    narrow = 0.55 + 0.45 * cloud(rng, 5, 260)
    streaks = np.clip(run_down(begins, 0.988) * narrow, 0, 1)
    streaks = np.clip(streaks + 0.3 * smooth(0.6, 1, cloud(rng, 7, 300, 0.4)), 0, 1)

    # Chips with ragged edges, crowded in some places and none in others.
    ragged = 0.75 * cloud(rng, 9, 9, 0.5) + 0.25 * cloud(rng, 3, 3, 0.8)
    crowd = 0.72 + 0.28 * cloud(rng, 50, 50)
    chips = np.clip(ragged * crowd, 0, 1)
    chips = chips.ravel().argsort().argsort().reshape(SIZE, SIZE) / (SIZE * SIZE - 1)
    spots = smooth(0.86, 1.0, chips)
    rust = np.maximum(spots, run_down(np.where(spots > 0.35, spots, 0), 0.972) * (0.5 + 0.35 * cloud(rng, 4, 200)))

    picture = np.stack([dust, streaks, rust], axis=2)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(np.uint8(np.round(picture * 255))).save(OUT, optimize=True)
    print(f"{OUT.relative_to(OUT.parents[3])}: {OUT.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
