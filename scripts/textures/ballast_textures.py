# /// script
# requires-python = ">=3.11"
# dependencies = [
#     "pillow>=10.0.0",
#     "numpy>=1.26.0",
# ]
# [tool.uv]
# exclude-newer = "2026-10-03T00:00:00Z"
# ///
"""The crushed stone under a railway's rails (assets/ground/textures/ground_ballast.jpg): 1.5 m that repeats.

Each stone is a cell of a jittered lattice with a tilt, a grey and a size of its own; between them it is dark,
and the brown dust of wheels and brake blocks lies in the hollows and on some of the stones.

Usage: uv run scripts/textures/ballast_textures.py   (`just make-ballast-textures`)
Knowledge: knowledge/street-things-models.md
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fields import fbm, smooth, to_image, write  # noqa: E402

OUT = Path(__file__).resolve().parents[2] / "assets/ground/textures/ground_ballast.jpg"
SIZE = 1024
ACROSS = 34  # stones to 1.5 m: 45 mm each
RUST_DUST = np.array([0.34, 0.24, 0.17])


def stones(rng: np.random.Generator) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """For each texel: its stone's number, how far the stone's edge is (in stones), and the stone's slope there."""
    y, x = (np.mgrid[0:SIZE, 0:SIZE] + 0.5) / SIZE * ACROSS
    cx, cy = np.floor(x).astype(int), np.floor(y).astype(int)
    spot = rng.uniform(0.08, 0.92, (ACROSS, ACROSS, 2))
    # A stone is longer one way than the other.
    turn, long = rng.uniform(0, np.pi, (ACROSS, ACROSS)), rng.uniform(1.0, 1.7, (ACROSS, ACROSS))
    tilt = rng.normal(0, 1, (ACROSS, ACROSS, 2))
    near = np.full((2, SIZE, SIZE), np.inf)
    owner = np.zeros((SIZE, SIZE), int)
    slope = np.zeros((SIZE, SIZE))
    for dy in range(-2, 3):
        for dx in range(-2, 3):
            ix, iy = (cx + dx) % ACROSS, (cy + dy) % ACROSS
            px = x - (cx + dx + spot[iy, ix, 0])
            py = y - (cy + dy + spot[iy, ix, 1])
            c, s, k = np.cos(turn[iy, ix]), np.sin(turn[iy, ix]), long[iy, ix]
            a, b = (px * c + py * s) / k, (-px * s + py * c) * k**0.5
            # Between round and square: broken faces, not pebbles.
            d = 0.55 * np.hypot(a, b) + 0.45 * np.maximum(np.abs(a), np.abs(b))
            is_first = d < near[0]
            near[1] = np.where(is_first, near[0], np.minimum(near[1], d))
            near[0] = np.where(is_first, d, near[0])
            owner = np.where(is_first, iy * ACROSS + ix, owner)
            slope = np.where(is_first, px * tilt[iy, ix, 0] + py * tilt[iy, ix, 1], slope)
    return owner, near[1] - near[0], slope


def main() -> None:
    rng = np.random.default_rng(1067)
    owner, edge, slope = stones(rng)
    n = ACROSS * ACROSS
    grey = rng.normal(0.5, 0.085, n)[owner]
    warm = rng.normal(0, 0.018, n)[owner]
    # The light on it: each stone's face looks another way, and one side of it is chipped.
    face = rng.uniform(-0.09, 0.11, n)[owner] + 0.16 * np.clip(slope, -1, 1)
    grain = fbm(rng, SIZE, SIZE, 96, 96, 3)
    light = grey + face + 0.07 * grain
    rgb = np.stack((light + warm, light, light - warm - 0.015), axis=2)
    dusty = np.clip(rng.uniform(-0.5, 0.75, n)[owner] + 0.35 * fbm(rng, SIZE, SIZE, 4, 4, 3), 0, 0.7)
    dusty = np.maximum(dusty, 0.75 * smooth(0.3, 0.05, edge))[:, :, None]
    rgb = rgb * (1 - dusty) + RUST_DUST * (0.75 + 0.5 * light[:, :, None]) * dusty
    rgb *= (0.2 + 0.8 * smooth(0.0, 0.2, edge))[:, :, None]
    write(OUT, to_image(rgb))


if __name__ == "__main__":
    main()
