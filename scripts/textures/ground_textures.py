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
5. ground_sidewalk.jpg: 20 × 10 cm interlocking blocks: chipped, some replaced, moss and dirt in the joints.
6. ground_kerb.jpg: eight 60 cm kerb blocks side by side, each with its own chips, tyre rubber and stains.
7. ground_tactile.jpg: the two 30 cm guiding blocks (dots, bars), their tops worn and their paint lost.

The first five are 1024 px = 4.0 m (3.9 mm/px) and wrap in both axes (checked before writing), so the
game lays them in world XZ without seams; the kerb wraps along its length. What is too large to come back
every 4 m (long cracks, oil, mended places) is not in them but in ground_wear.png. Colours are eyeballed
values for Tokyo in daylight, not read from any photo's pixels.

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


def smooth(a: float, b: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def mixed(rgb: np.ndarray, colour: tuple[float, float, float], share: np.ndarray) -> np.ndarray:
    m = np.clip(share, 0.0, 1.0)[..., None]
    return rgb * (1 - m) + np.array(colour) * m


def scattered(rng: np.random.Generator, count: int, low: float, high: float) -> np.ndarray:
    """Round spots of `low` … `high` px, each as dark as it happens to be."""
    out = np.zeros((SIZE, SIZE))
    for _ in range(count):
        cx, cy, r = rng.uniform(0, SIZE), rng.uniform(0, SIZE), rng.uniform(low, high)
        reach = int(r + 2)
        ys, xs = np.arange(int(cy) - reach, int(cy) + reach + 1), np.arange(int(cx) - reach, int(cx) + reach + 1)
        spot = np.clip(r + 0.5 - np.hypot(xs[None, :] - cx, ys[:, None] - cy), 0, 1) * rng.uniform(0.3, 1)
        cells = np.ix_(ys % SIZE, xs % SIZE)
        out[cells] = np.maximum(out[cells], spot)
    return out


def leaves(rgb: np.ndarray, rng: np.random.Generator, count: int) -> np.ndarray:
    """Dead leaves of 2–5 cm, turned every way."""
    out = rgb.copy()
    for _ in range(count):
        cx, cy, turn = rng.uniform(0, SIZE), rng.uniform(0, SIZE), rng.uniform(0, np.pi)
        long, wide = rng.uniform(3, 7), rng.uniform(1.6, 3)
        ys, xs = np.arange(int(cy) - 8, int(cy) + 9), np.arange(int(cx) - 8, int(cx) + 9)
        dx, dy = xs[None, :] - cx, ys[:, None] - cy
        u, v = dx * np.cos(turn) + dy * np.sin(turn), dy * np.cos(turn) - dx * np.sin(turn)
        colour = np.array([(134, 98, 56), (112, 78, 44), (152, 124, 66), (96, 72, 50)][rng.integers(4)])
        inside = np.clip(1.3 - np.hypot(u / long, v / wide), 0, 0.3)[..., None] / 0.3
        cells = np.ix_(ys % SIZE, xs % SIZE)
        out[cells] = out[cells] * (1 - inside) + colour * inside * rng.uniform(0.8, 1.1)
    return out


def paving() -> Image.Image:
    """Concrete lot: broom streaks across one axis, 2 m saw-cut joints, stains and aggregate."""
    broom = fft_noise(SIZE, 1.1, seed=101, aspect=(1.0, 14.0))
    stain = fft_noise(SIZE, 2.4, seed=102)
    grain = fft_noise(SIZE, 0.4, seed=103)
    joints = wrapped_line_mask(SIZE, int(2 * PX_PER_M), 2.2)
    height, tone = stones(SIZE, 9000, 1.6, seed=104)
    shade = 0.9 + 0.06 * (broom - 0.5) + 0.12 * (stain - 0.5) + 0.05 * (grain - 0.5)
    shade *= np.where(height > 0, 0.94 + 0.08 * (tone - 1.0), 1.0)
    rgb = np.stack(tint((156.0, 153.0, 146.0), shade), axis=-1)
    # The cut edges break away, dirt fills them, and weeds come up in them here and there.
    rng = np.random.default_rng(105)
    wide = wrapped_line_mask(SIZE, int(2 * PX_PER_M), 7.0)
    ragged = fft_noise(SIZE, 1.0, seed=106)
    rgb = mixed(rgb, (104, 98, 89), 0.75 * np.maximum(joints, smooth(0.95, 1.25, wide + ragged)))
    tufts = smooth(0.54, 0.7, fft_noise(SIZE, 1.4, seed=107)) * smooth(0.2, 0.7, wide + 0.9 * (grain - 0.5))
    rgb = mixed(rgb, (82, 96, 52), 0.8 * tufts)
    # The skin of the concrete scales off in patches and shows its sand; small stains on the rest.
    scaled = smooth(0.70, 0.73, fft_noise(SIZE, 1.35, seed=108)) * (0.6 + 0.8 * grain)
    rgb = mixed(rgb, (134, 127, 115), 0.6 * scaled)
    rgb = mixed(rgb, (88, 84, 78), 0.55 * scattered(rng, 90, 1.5, 6.0))
    return rgb_image(rgb[..., 0], rgb[..., 1], rgb[..., 2])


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
    rgb = leaves(colour * shade[..., None], np.random.default_rng(206), 70)
    return rgb_image(rgb[..., 0], rgb[..., 1], rgb[..., 2])


def soil() -> Image.Image:
    """School-ground dust: fine sand grain, scattered pebbles, faint rake marks and damp patches."""
    grain = fft_noise(SIZE, 0.2, seed=301)
    rake = fft_noise(SIZE, 1.0, seed=302, aspect=(1.0, 20.0))
    damp = fft_noise(SIZE, 2.4, seed=303)
    height, tone = stones(SIZE, 2500, 3.0, seed=304)
    shade = 0.92 + 0.14 * (grain - 0.5) + 0.05 * (rake - 0.5) - 0.1 * np.clip(damp - 0.6, 0.0, 1.0)
    shade *= np.where(height > 0, 0.9 + 0.12 * (tone - 1.0) + 0.08 * height, 1.0)
    rgb = np.stack(tint((176.0, 156.0, 126.0), shade), axis=-1)
    # Feet have packed it hard and pale in places and scuffed it loose in others; weeds hold where nobody walks.
    packed = fft_noise(SIZE, 1.5, seed=305)
    rgb = mixed(rgb, (196, 180, 152), 0.35 * smooth(0.55, 0.75, packed))
    rgb = mixed(rgb, (134, 112, 84), 0.4 * smooth(0.6, 0.72, fft_noise(SIZE, 1.1, seed=306, aspect=(1.0, 2.5))))
    weeds = smooth(0.44, 0.3, packed) * smooth(0.62, 0.72, fft_noise(SIZE, 0.7, seed=307))
    rgb = mixed(rgb, (92, 104, 56), 0.75 * weeds)
    rgb = leaves(rgb, np.random.default_rng(308), 40)
    return rgb_image(rgb[..., 0], rgb[..., 1], rgb[..., 2])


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
    rgb = np.stack([r, g, b], axis=-1)
    # Earth works up between the stones, weeds take hold in it, and some stones carry rust.
    earth = smooth(0.52, 0.72, fft_noise(SIZE, 1.4, seed=404))
    rgb = mixed(rgb, (112, 96, 74), 0.7 * earth * (1 - 0.8 * height))
    rgb = mixed(rgb, (84, 98, 52), 0.8 * earth * smooth(0.6, 0.72, fft_noise(SIZE, 0.7, seed=405)))
    rgb = mixed(rgb, (134, 92, 60), 0.5 * smooth(1.24, 1.32, tone))
    rgb = leaves(rgb, np.random.default_rng(406), 40)
    return rgb_image(rgb[..., 0], rgb[..., 1], rgb[..., 2])


def sidewalk() -> Image.Image:
    """Interlocking blocks in running bond, no two alike, some of them put back wrong or replaced."""
    rng = np.random.default_rng(501)
    cols, rows = 20, 40
    y, x = np.mgrid[0:SIZE, 0:SIZE].astype(np.float64)
    # The blocks' edges are not straight after years of feet and frost.
    x += 1.6 * (fft_noise(SIZE, 1.3, seed=502) - 0.5)
    # Half a block over, so that no joint sits on the wrap.
    y += 1.6 * (fft_noise(SIZE, 1.3, seed=503) - 0.5) + SIZE / rows / 2
    row = np.floor(y / SIZE * rows).astype(int)
    u = (x / SIZE * cols + 0.5 * (row % 2) + 0.25) % cols
    v = y / SIZE * rows - row
    col = np.floor(u).astype(int) % cols
    row %= rows
    # m to the nearest edge of the block.
    edge = np.minimum(np.minimum(u % 1, 1 - u % 1) * 0.2, np.minimum(v, 1 - v) * 0.1)

    tone = 1 + rng.normal(0, 0.055, (rows, cols))
    warm = rng.normal(0, 0.02, (rows, cols))
    # A trench was dug and the blocks put back with new ones among them; a few were replaced one by one.
    for _ in range(3):
        r, c = rng.integers(0, rows), rng.integers(0, cols)
        nr, nc = rng.integers(3, 8), rng.integers(2, 5)
        cells = np.ix_((r + np.arange(nr)) % rows, (c + np.arange(nc)) % cols)
        tone[cells] = rng.uniform(1.06, 1.16) + rng.normal(0, 0.03, (nr, nc))
    single = rng.uniform(size=(rows, cols)) < 0.05
    tone[single] = rng.choice([0.8, 0.86, 1.2], single.sum())
    grain = fft_noise(SIZE, 0.35, seed=504)
    height, stone_tone = stones(SIZE, 16000, 1.5, seed=505)
    shade = tone[row, col] * (1 + 0.16 * (grain - 0.5)) * np.where(height > 0, 1 + 0.16 * (stone_tone - 1), 1)
    base = np.stack([167 * shade * (1 + warm[row, col]), 163 * shade, 155 * shade * (1 - warm[row, col])], axis=-1)

    # Edges are rubbed pale on their arris, and chipped to the joint in places.
    base = mixed(base, (196, 191, 181), 0.4 * smooth(0.009, 0.004, edge))
    chips = smooth(0.66, 0.74, fft_noise(SIZE, 0.9, seed=506)) * smooth(0.02, 0.008, edge)
    base = mixed(base, (112, 107, 99), 0.75 * chips)
    joint = smooth(0.0042, 0.0022, edge)
    # Small patches: one as big as the tile would come back every 4 m in plain sight.
    damp = fft_noise(SIZE, 1.15, seed=507)
    base = mixed(base, (74, 70, 63), 0.9 * joint)
    # Moss fills the joints where it is damp and creeps on to the blocks.
    moss = smooth(0.54, 0.72, damp)
    base = mixed(base, (70, 82, 46), 0.8 * moss * smooth(0.007, 0.002, edge))
    base = mixed(base, (96, 101, 72), 0.16 * moss)
    # Dirt trodden in, in patches; soles leave it paler where they rub.
    dirt = smooth(0.42, 0.8, fft_noise(SIZE, 1.2, seed=508))
    base = mixed(base, (92, 86, 77), 0.3 * dirt)
    # Chewing gum, trodden flat and black.
    for _ in range(46):
        gx, gy, r = rng.uniform(0, SIZE), rng.uniform(0, SIZE), rng.uniform(2.2, 5.0)
        dx, dy = (x - gx + SIZE / 2) % SIZE - SIZE / 2, (y - gy + SIZE / 2) % SIZE - SIZE / 2
        base = mixed(base, (64, 61, 57), rng.uniform(0.35, 0.75) * smooth(r + 0.8, r - 0.8, np.hypot(dx, dy * 1.15)))
    return rgb_image(base[..., 0], base[..., 1], base[..., 2])


KERB_BLOCKS = 8
KERB_ROWS = 256
# Of the picture's height, the strip for the blocks' tops (pavements.ts KERB_TOP_V).
KERB_TOP = 0.08


def kerb() -> Image.Image:
    """Kerb blocks: the tops' strip first, then the faces down to the gutter."""
    rng = np.random.default_rng(601)

    def noise(alpha: float, seed: int, aspect: tuple[float, float]) -> np.ndarray:
        # A block's face is 15 cm over 235 rows and 60 cm over 128 columns: features are squeezed to match.
        return fft_noise(SIZE, alpha, seed=seed, aspect=aspect)[:KERB_ROWS]

    grain = noise(0.35, 602, (1.0, 1.0))
    broad = noise(1.6, 603, (1.0, 0.4))
    run = noise(0.9, 604, (3.0, 0.4))
    y, x = np.mgrid[0:KERB_ROWS, 0:SIZE].astype(np.float64)
    period = SIZE / KERB_BLOCKS
    # Half a block over, as the tiles above, so that no joint sits on the wrap; the shader takes it back.
    block = (np.floor(x / period + 0.5).astype(int)) % KERB_BLOCKS
    # mm to the nearest end of the block, and from the block's top down.
    end = np.abs((x / period + 1.0) % 1 - 0.5) * 600
    top = round(KERB_ROWS * KERB_TOP)
    down = np.maximum(y - top, 0) / (KERB_ROWS - top)
    tone = (1 + rng.normal(0, 0.05, KERB_BLOCKS))[block]
    # One block is new.
    tone = np.where(block == 5, 1.12, tone)
    is_top = y < top
    shade = np.where(is_top, 1.0, 0.94 - 0.2 * down) * tone * (1 + 0.14 * (grain - 0.5) + 0.12 * (broad - 0.5))
    rgb = np.stack([190 * shade, 187 * shade, 178 * shade], axis=-1)
    arris = np.exp(-(((y - top - 3) / 3.5) ** 2))
    rgb = mixed(rgb, (214, 210, 200), 0.45 * arris)
    # Dirt running down from the top, thicker towards the gutter, where water stood.
    rgb = mixed(rgb, (92, 86, 76), 0.5 * smooth(0.45, 0.85, run) * np.where(is_top, 0.4, 1))
    rgb = mixed(rgb, (72, 68, 60), 0.75 * smooth(0.62, 1.0, down + 0.35 * (broad - 0.5)))
    rgb = mixed(rgb, (78, 88, 54), 0.4 * smooth(0.6, 0.75, broad) * smooth(0.3, 0.9, down))
    # Tyres rub it at half its height.
    for _ in range(7):
        cx, half, cy = rng.uniform(0, SIZE), rng.uniform(30, 130), rng.uniform(0.18, 0.5)
        dx = (x - cx + SIZE / 2) % SIZE - SIZE / 2
        band = smooth(0.09, 0.02, np.abs(down - cy - 0.0006 * dx)) * smooth(half, half * 0.5, np.abs(dx))
        rgb = mixed(rgb, (44, 42, 41), rng.uniform(0.35, 0.7) * band * smooth(0.3, 0.6, grain) * ~is_top)
    ragged = noise(0.9, 606, (1.6, 1.0))
    # Chips on the arris and at the blocks' ends show the stones inside.
    height, stone_tone = stones(SIZE, 26000, 2.6, seed=605)
    inside = (0.72 + 0.28 * height[:KERB_ROWS]) * (0.9 + 0.2 * (stone_tone[:KERB_ROWS] - 1))
    for _ in range(26):
        k = rng.integers(0, KERB_BLOCKS)
        at_end = rng.uniform() < 0.5
        cx = (k + 0.5) * period if at_end else rng.uniform(0, SIZE)
        cy = top + (rng.uniform(0, 60) if at_end else rng.uniform(-4, 6))
        # Broken off the edge: mostly shallow, one in a while deep.
        rx, ry = rng.uniform(2, 9), 5 + 26 * rng.uniform() ** 2.5
        dx = (x - cx + SIZE / 2) % SIZE - SIZE / 2
        d = np.hypot(dx / rx, (y - cy) / ry) + 1.6 * (ragged - 0.5)
        hole = smooth(1.05, 0.7, d)[..., None] * 0.85
        stone = np.stack([158 * inside, 153 * inside, 143 * inside], axis=-1)
        rgb = rgb * (1 - hole) + stone * hole
    # A crack through one block, sealed with nothing.
    crack_x = 2.0 * period + np.cumsum(rng.normal(0, 0.9, KERB_ROWS)) + 0.05 * y[:, 0]
    rgb = mixed(rgb, (50, 47, 43), 0.7 * smooth(1.2, 0.4, np.abs(x - crack_x[:, None])))
    rgb = mixed(rgb, (66, 62, 55), 0.95 * smooth(5.0, 2.6, end))
    return rgb_image(rgb[..., 0], rgb[..., 1], rgb[..., 2])


def tactile() -> Image.Image:
    """視覚障害者誘導用ブロック: 点状 on the left (5 × 5 dots, JIS T 9251's least), 線状 on the right (4 bars)."""
    size = 512
    rng = np.random.default_rng(701)
    y, x = np.mgrid[0:size, 0 : 2 * size].astype(np.float64)
    is_bars = x >= size
    u, v = (x % size) / size, y / size
    grain = np.hstack([fft_noise(size, 0.5, seed=702), fft_noise(size, 0.5, seed=703)])
    broad = np.hstack([fft_noise(size, 1.5, seed=704), fft_noise(size, 1.5, seed=705)])
    # mm from each raised thing's middle: dots of 23 mm, bars of 17 mm.
    dot = np.hypot(((u * 5) % 1 - 0.5) * 60, ((v * 5) % 1 - 0.5) * 60)
    along = np.maximum(np.abs(v - 0.5) * 300 - 125, 0)
    bar = np.hypot(((u * 4) % 1 - 0.5) * 75, along)
    raised = np.where(is_bars, smooth(11, 8, bar), smooth(14, 10.5, dot))
    slope = np.roll(raised, 2, axis=1) + np.roll(raised, 2, axis=0) - np.roll(raised, -2, axis=1)
    slope -= np.roll(raised, -2, axis=0)
    shade = 1 + 0.1 * (grain - 0.5) - 0.17 * np.clip(slope, -1, 1)
    rgb = np.stack([206 * shade, 160 * shade, 38 * shade], axis=-1)
    # Tops: feet and wheels take the colour off them, most of all in the middle of the way.
    worn = raised * smooth(0.38, 0.62, broad + 0.5 * (grain - 0.5))
    rgb = mixed(rgb, (205, 185, 132), 0.65 * worn)
    rgb = mixed(rgb, (150, 143, 126), 0.8 * raised * smooth(0.62, 0.78, broad + 0.35 * (grain - 0.5)))
    # Dirt lies round their feet and never leaves.
    foot = np.where(is_bars, smooth(17, 9, bar), smooth(20, 12, dot)) * (1 - raised)
    rgb = mixed(rgb, (88, 73, 40), 0.6 * foot * smooth(0.25, 0.6, grain * 0.5 + broad * 0.5))
    rgb = mixed(rgb, (112, 96, 58), 0.35 * (1 - raised) * smooth(0.45, 0.75, broad))
    for _ in range(9):
        cx, cy, r = rng.uniform(0, 2 * size), rng.uniform(0, size), rng.uniform(9, 26)
        d = np.hypot(x - cx, (y - cy) * rng.uniform(0.7, 1.4)) / r + 1.1 * (grain - 0.5)
        rgb = mixed(rgb, (142, 137, 126), 0.85 * smooth(1.0, 0.8, d))
    edge = np.minimum(np.minimum(u, 1 - u), np.minimum(v, 1 - v)) * 300 + 3 * (grain - 0.5)
    rgb = mixed(rgb, (84, 77, 60), 0.9 * smooth(4.5, 2.5, edge))
    image = rgb_image(rgb[..., 0], rgb[..., 1], rgb[..., 2])
    return image.resize((512, 256), Image.Resampling.LANCZOS)


TILES = {
    "ground_paving.jpg": paving,
    "ground_grass.jpg": grass,
    "ground_soil.jpg": soil,
    "ground_gravel.jpg": gravel,
    "ground_sidewalk.jpg": sidewalk,
}
STRIPS = {
    "ground_kerb.jpg": kerb,
    "ground_tactile.jpg": tactile,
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
    for name, make in STRIPS.items():
        make().save(OUTPUT_DIR / name, format="JPEG", quality=88, optimize=True)
        print(f"wrote {OUTPUT_DIR / name}")
    if len(sys.argv) > 1:
        contact_sheet(images, Path(sys.argv[1]))


if __name__ == "__main__":
    main()
