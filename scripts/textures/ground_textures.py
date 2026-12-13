# /// script
# requires-python = ">=3.9"
# dependencies = [
#     "pillow>=10.0.0",
#     "numpy>=1.26.0",
# ]
# [tool.uv]
# exclude-newer = "2026-10-03T00:00:00Z"
# ///
"""Procedural ground textures for the land off the road (src/world/groundMaterials.ts).

The terrain used to be the aerial photo alone, which from the street shows roofs, shadows and cars
smeared over the ground. Near the camera the terrain now draws one of these tiles instead (the photo
stays as the colour far away):

1. ground_paving.jpg: concrete lot with 2 m joints and a broom finish (the default between buildings).
2. ground_grass.jpg: lawn, olive-green with blade streaks and worn yellow patches (parks, 芝生).
3. ground_soil.jpg: school-ground dust (校庭のダスト舗装, decomposed granite) with pebbles.
4. ground_gravel.jpg: grey crushed stone (cemeteries, rail yards, unpaved lots).

Every tile is 1024 px = 4.0 m (3.9 mm/px) and wraps in both axes (checked before writing), so the
game lays them in world XZ without seams. Colours are eyeballed values for Tokyo in daylight, not
read from any photo's pixels.

Authorship: written by Claude Code (claude-opus-5-5) on 2026-12-13, procedural, fixed seeds.

Usage:
    uv run scripts/textures/ground_textures.py
    uv run scripts/textures/ground_textures.py <contact_sheet_preview.png>
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
from PIL import Image
from texture_noise import check_seamless, fft_noise, rgb_image, stones

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
OUTPUT_DIR = PROJECT_ROOT / "assets" / "ground" / "textures"
SIZE = 1024
PX_PER_M = SIZE / 4.0


def tint(base: tuple[float, float, float], shade: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """The base sRGB colour times a per-pixel shade (1 = the base)."""
    return base[0] * shade, base[1] * shade, base[2] * shade


def wrapped_line_mask(size: int, period_px: int, width_px: float) -> np.ndarray:
    """1 on the joints of a square grid of `period_px`, soft over `width_px`, wrapping at the borders."""
    # Shifted half a period so no joint sits on the wrap (the seam check compares the border columns).
    idx = np.arange(size) + period_px // 2
    d = np.minimum(idx % period_px, period_px - idx % period_px).astype(np.float32)
    line = np.clip(1.0 - d / width_px, 0.0, 1.0)
    return np.maximum(line[None, :], line[:, None])


def paving() -> Image.Image:
    """Concrete lot: broom streaks across one axis, 2 m saw-cut joints, stains and aggregate."""
    broom = fft_noise(SIZE, 1.1, seed=101, aspect=(1.0, 14.0))
    stain = fft_noise(SIZE, 2.4, seed=102)
    grain = fft_noise(SIZE, 0.4, seed=103)
    joints = wrapped_line_mask(SIZE, int(2 * PX_PER_M), 2.2)
    height, tone = stones(SIZE, 9000, 1.6, seed=104)
    shade = 0.9 + 0.06 * (broom - 0.5) + 0.12 * (stain - 0.5) + 0.05 * (grain - 0.5)
    shade *= np.where(height > 0, 0.94 + 0.08 * (tone - 1.0), 1.0)
    shade *= 1.0 - 0.32 * joints
    r, g, b = tint((156.0, 153.0, 146.0), shade)
    return rgb_image(r, g, b)


def grass() -> Image.Image:
    """Lawn: blade streaks in two directions, clumps, worn yellow and bare patches."""
    blades_a = fft_noise(SIZE, 0.3, seed=201, aspect=(1.0, 6.0))
    blades_b = fft_noise(SIZE, 0.3, seed=202, aspect=(6.0, 1.0))
    clumps = fft_noise(SIZE, 1.6, seed=203)
    # Small worn and bare spots only: a patch as big as the tile repeats every 4 m in plain sight; the
    # shader adds the large variation (groundMaterials.ts macro noise).
    worn = fft_noise(SIZE, 1.3, seed=204)
    bare = np.clip((fft_noise(SIZE, 1.1, seed=205) - 0.80) / 0.06, 0.0, 1.0) * 0.8
    blade = 0.5 * (blades_a + blades_b)
    shade = 0.8 + 0.5 * (blade - 0.5) + 0.16 * (clumps - 0.5)
    green = np.array([84.0, 108.0, 56.0])
    straw = np.array([124.0, 120.0, 74.0])
    soil = np.array([112.0, 96.0, 74.0])
    dry = (0.35 * np.clip((worn - 0.5) / 0.25, 0.0, 1.0))[..., None]
    colour = green * (1.0 - dry) + straw * dry
    colour = colour * (1.0 - bare[..., None]) + soil * bare[..., None]
    rgb = colour * shade[..., None]
    return rgb_image(rgb[..., 0], rgb[..., 1], rgb[..., 2])


def soil() -> Image.Image:
    """School-ground dust: fine sand grain, scattered pebbles, faint rake marks and damp patches."""
    grain = fft_noise(SIZE, 0.2, seed=301)
    rake = fft_noise(SIZE, 1.0, seed=302, aspect=(1.0, 20.0))
    damp = fft_noise(SIZE, 2.4, seed=303)
    height, tone = stones(SIZE, 2500, 3.0, seed=304)
    shade = 0.92 + 0.14 * (grain - 0.5) + 0.05 * (rake - 0.5) - 0.1 * np.clip(damp - 0.6, 0.0, 1.0)
    shade *= np.where(height > 0, 0.9 + 0.12 * (tone - 1.0) + 0.08 * height, 1.0)
    r, g, b = tint((176.0, 156.0, 126.0), shade)
    return rgb_image(r, g, b)


def gravel() -> Image.Image:
    """Crushed stone: packed stones of a few sizes over darker gaps."""
    # 10–25 mm stones (砕石 below a cemetery's paths); bigger ones read as noise from a car's height.
    big_h, big_t = stones(SIZE, 16000, 3.6, seed=401)
    small_h, small_t = stones(SIZE, 40000, 1.7, seed=402)
    patch = fft_noise(SIZE, 2.2, seed=403)
    height = np.maximum(big_h, small_h)
    tone = np.where(big_h >= small_h, big_t, small_t)
    shade = 0.68 + 0.32 * height
    shade *= 0.94 + 0.1 * (tone - 1.0)
    shade *= 0.94 + 0.12 * (patch - 0.5)
    warm = 0.5 + 0.5 * (tone - 1.0) / 0.35
    r = 150.0 * shade * (1.0 + 0.03 * warm)
    g = 147.0 * shade
    b = 140.0 * shade * (1.0 - 0.03 * warm)
    return rgb_image(r, g, b)


TILES = {
    "ground_paving.jpg": paving,
    "ground_grass.jpg": grass,
    "ground_soil.jpg": soil,
    "ground_gravel.jpg": gravel,
}


def contact_sheet(images: dict[str, Image.Image], path: Path) -> None:
    """Each texture laid 2×2 (8 m square) at a quarter size, side by side, to see the wrap and scale."""
    cell = SIZE // 4
    sheet = Image.new("RGB", (cell * 2 * len(images), cell * 2), (0, 0, 0))
    for i, img in enumerate(images.values()):
        small = img.resize((cell, cell), Image.LANCZOS)
        for dy in range(2):
            for dx in range(2):
                sheet.paste(small, (i * cell * 2 + dx * cell, dy * cell))
    sheet.save(path)


def main() -> None:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    images: dict[str, Image.Image] = {}
    for name, make in TILES.items():
        img = make()
        check_seamless(name, img)
        img.save(OUTPUT_DIR / name, format="JPEG", quality=88, optimize=True)
        images[name] = img
        print(f"wrote {OUTPUT_DIR / name}")
    if len(sys.argv) > 1:
        contact_sheet(images, Path(sys.argv[1]))


if __name__ == "__main__":
    main()
