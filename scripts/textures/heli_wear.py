# /// script
# requires-python = ">=3.11"
# dependencies = [
#     "pillow>=10.0.0",
#     "numpy>=1.26.0",
# ]
# [tool.uv]
# exclude-newer = "2026-10-03T00:00:00Z"
# ///
"""The skin of the police helicopter (scripts/blender/police_heli.py), after some thousand hours.

One sheet of three views, drawn to scale: the left side, the right side, and the top with the belly
below it. White, because the model multiplies it by the paint's and the band's own colours: panel
joints with rivets, the cabin doors, exhaust soot blown back along the boom, oil from the gearbox,
chips on the nose, scratches where people climb in. Each side has its own dirt. No lettering.

Usage: uv run scripts/textures/heli_wear.py
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
from fields import blur, coords, fbm, mixed, patches, runs, scratches, smooth, specks, to_image

OUT = Path(__file__).resolve().parents[2] / "assets" / "police_vehicles" / "textures" / "police_heli.jpg"

# The views' frames in the model's metres; police_heli.py reads the same numbers from here by hand.
Z0, Z1 = -9.3, 4.5  # along the aircraft (u 0 → 1)
SIDE_Y = (0.4, 4.2)  # height covered by a side view
FLAT_X = (-1.35, 1.35)  # width covered by the top view and by the belly
W = 1536
PX = W / (Z1 - Z0)
SIDE_H, FLAT_H = 424, 304
H = 2 * SIDE_H + 2 * FLAT_H

FRAMES = (4.1, 3.4, 2.65, 1.3, -0.08, -1.6, -2.45, -3.9, -5.4, -6.9, -8.2)  # where the skin's sheets meet
SOOT = (0.10, 0.095, 0.09)
OIL = (0.16, 0.12, 0.07)
PRIMER = (0.42, 0.45, 0.36)
DIRT = (0.42, 0.38, 0.31)


def joint(d: np.ndarray, width: float = 0.007) -> np.ndarray:
    return np.exp(-((d / width) ** 2))


def rivets(along: np.ndarray, across: np.ndarray, pitch: float = 0.09, off: float = 0.028) -> np.ndarray:
    """Two rows of heads, either side of a joint at across = 0."""
    a = (along / pitch - np.round(along / pitch)) * pitch
    row = np.minimum(np.abs(across - off), np.abs(across + off))
    return np.exp(-((a**2 + row**2) / 0.0055**2))


def view(seed: int, h: int, across: tuple[float, float], side: int) -> np.ndarray:
    """One view: `side` 1 = left, −1 = right, 0 = top, 2 = belly."""
    rng = np.random.default_rng(seed)
    u, v = coords(W, h)
    z = Z0 + (Z1 - Z0) * u
    y = across[0] + (across[1] - across[0]) * v
    lum = 0.93 + 0.05 * fbm(rng, W, h, 9, 4, 4) + 0.02 * fbm(rng, W, h, 90, 30, 2)
    lines, heads = np.zeros((h, W)), np.zeros((h, W))
    for f in FRAMES:
        lines = np.maximum(lines, joint(z - f))
        heads = np.maximum(heads, rivets(y, z - f))
    if side in (1, -1):
        for level, a, b in ((0.98, -2.45, 4.1), (1.72, -8.2, -2.45), (2.16, -1.6, 2.6), (2.52, -2.3, 0.7)):
            inside = (z > a) & (z < b)
            lines = np.maximum(lines, joint(y - level) * inside)
            heads = np.maximum(heads, rivets(z, y - level) * inside)
        # The crew's door and the sliding cabin door with its rail.
        for a, b in ((1.42, 2.56), (-0.02, 1.24)):
            box = np.maximum(np.abs(z - (a + b) / 2) - (b - a) / 2, np.abs(y - 1.5) - 0.72)
            lines = np.maximum(lines, joint(np.abs(box), 0.011))
        lines = np.maximum(lines, joint(y - 1.28, 0.014) * ((z > -1.5) & (z < 0.0)))
    else:
        for level in (-0.55, 0.0, 0.55):
            lines = np.maximum(lines, joint(y - level) * (z > -2.45))
            heads = np.maximum(heads, rivets(z, y - level) * (z > -2.45))
    lum = lum * (1 - 0.5 * lines) - 0.16 * heads
    rgb = np.repeat(lum[:, :, None], 3, axis=2)
    # Dirt gathers in the joints and is drawn back by the air (the picture's left is the tail).
    trail = np.zeros((h, W))
    for shift in range(60):
        trail = np.maximum(trail, np.roll(lines, -shift, axis=1) * (1 - shift / 60) ** 1.5)
    thin = np.clip(0.5 + 0.7 * fbm(rng, W, h, 30, 60, 3), 0, 1)
    rgb = mixed(rgb, DIRT, 0.32 * trail * thin)
    # Soot: from the exhausts back over the cowling's end, the boom's top and the fin.
    level = 2.5 if side in (1, -1) else 0.0
    wide = 0.22 + 0.07 * np.clip(-2.0 - z, 0, 8)
    if side != 2:
        plume = np.exp(-(((y - level + 0.09 * np.clip(-2.0 - z, 0, 8)) / wide) ** 2)) * smooth(-1.9, -2.6, z)
        plume *= np.exp(-np.clip(-2.4 - z, 0, 9) / 4.2)
        rgb = mixed(rgb, SOOT, np.clip(plume * (0.55 + 0.5 * fbm(rng, W, h, 14, 40, 3)), 0, 0.85))
        weep = patches(fbm(rng, W, h, 260, 8, 2), 0.02) * ((z > -2.0) & (z < 0.6))
        weep = weep * (np.abs(y - 2.55) < 0.3 if side else np.abs(y) < 0.8)
        rgb = mixed(rgb, OIL, np.clip(0.75 * (runs(weep, 60) if side else blur(weep, 9, 2)), 0, 0.75))
    else:
        rgb = mixed(rgb, OIL, 0.55 * blur(patches(fbm(rng, W, h, 10, 26, 4), 0.07, 0.2), 14, 1) * (z > -2.6))
    # The lower skin takes what the rotor throws up at landings.
    low = (1 - smooth(0.4, 1.15, y)) if side in (1, -1) else (0.7 if side == 2 else 0.0)
    rgb = mixed(rgb, DIRT, np.clip(low * (0.45 + 0.45 * fbm(rng, W, h, 16, 7, 4)), 0, 0.7))
    # Stones and hail: chips down to the primer on the nose, hand and boot marks by the doors.
    rgb = mixed(rgb, PRIMER, 0.9 * specks(rng, W, h, 0.02, (0.5, 0.9, 1.4)) * smooth(3.0, 4.4, z))
    if side in (1, -1):
        by_door = np.exp(-(((z - 0.9) / 1.5) ** 2) - (((y - 0.95) / 0.35) ** 2))
        rgb = mixed(rgb, DIRT, 0.4 * by_door * patches(fbm(rng, W, h, 60, 16, 3), 0.3, 0.2))
        rgb = mixed(rgb, PRIMER, 0.8 * by_door * scratches(rng, W, h, 260, (0.006, 0.05), 0, 0.8))
    rgb = mixed(rgb, (0.6, 0.6, 0.58), 0.45 * scratches(rng, W, h, 150, (0.01, 0.09), 0, 0.12))
    return rgb


def main() -> None:
    sheet = np.concatenate(
        [
            view(3101, SIDE_H, SIDE_Y, 1),
            view(3102, SIDE_H, SIDE_Y, -1),
            view(3103, FLAT_H, FLAT_X, 0),
            view(3104, FLAT_H, FLAT_X, 2),
        ]
    )
    OUT.parent.mkdir(parents=True, exist_ok=True)
    to_image(np.clip(sheet, 0, 1)).save(OUT, quality=86)
    print(f"{OUT.name}: {W}x{H} {OUT.stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    main()
