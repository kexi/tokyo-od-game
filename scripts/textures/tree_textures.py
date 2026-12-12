# /// script
# requires-python = ">=3.11"
# dependencies = [
#     "pillow>=10.0.0",
#     "numpy>=1.26.0",
# ]
# [tool.uv]
# exclude-newer = "2026-10-03T00:00:00Z"
# ///
"""The street trees' one texture (assets/trees/textures/tree_atlas.png): 4 x 4 tiles of 256 px.

Row 0: sprays of broad leaves (2), of small leaves (2). Row 1: ginkgo fans (2), willow strands (2).
Row 2: bare twigs (2), bark, soil (its top eighth concrete). Row 3: a whole crown in leaf seen from
far (2), a whole crown bare (2).

The leaves and the crowns are in greys: the game multiplies the tree's own colour of the day into them
(src/world/streetTrees.ts). Cut out by alpha (a leaf is there or not), so no card is blended. All drawn
from a fixed seed; no photograph.

Usage: uv run scripts/textures/tree_textures.py   (through `just make-street-tree-model`)
Knowledge: knowledge/street-trees.md
"""

from __future__ import annotations

import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[2] / "assets" / "trees" / "textures" / "tree_atlas.png"
TILE, SS = 256, 4
N = TILE * SS
SEED = 20261213


def canvas() -> tuple[Image.Image, ImageDraw.ImageDraw]:
    img = Image.new("RGBA", (N, N), (0, 0, 0, 0))
    return img, ImageDraw.Draw(img)


def grey(v: float) -> tuple[int, int, int, int]:
    g = int(max(0, min(255, v)))
    return (g, g, g, 255)


def leaf(d: ImageDraw.ImageDraw, x: float, y: float, a: float, length: float, width: float, tone: float) -> None:
    """A pointed oval leaf from its stalk at (x, y) along the angle `a`, its two halves in two tones."""
    ca, sa = math.cos(a), math.sin(a)
    halves = {1: [], -1: []}
    for side in (1, -1):
        for k in range(9):
            t = k / 8
            w = side * width * math.sin(math.pi * t**0.8) / 2
            halves[side].append((x + ca * length * t - sa * w, y + sa * length * t + ca * w))
    for side in (1, -1):
        d.polygon([*halves[side], (x, y)], fill=grey(tone + 16 * side))


def fan(d: ImageDraw.ImageDraw, x: float, y: float, a: float, r: float, tone: float) -> None:
    """A ginkgo leaf: a stalk and a fan of about 130 degrees, notched in the middle."""
    d.line([(x, y), (x + math.cos(a) * r * 0.45, y + math.sin(a) * r * 0.45)], fill=grey(tone - 30), width=SS * 2)
    cx, cy = x + math.cos(a) * r * 0.35, y + math.sin(a) * r * 0.35
    for side in (1, -1):
        pts = [(cx, cy)]
        for k in range(8):
            t = k / 7
            b = a + side * (0.06 + 1.1 * t)
            q = r * (0.78 + 0.22 * math.sin(math.pi * min(1, t * 1.1)))
            pts.append((cx + math.cos(b) * q, cy + math.sin(b) * q))
        d.polygon(pts, fill=grey(tone + 12 * side))


def spray(rng: np.random.Generator, kind: str) -> Image.Image:
    """A branch end: twigs out from the middle, leaves all along them, the edge ragged."""
    img, d = canvas()
    c = N / 2
    arms = 15 if kind != "fine" else 19
    items = []
    for k in range(arms):
        a = 2 * math.pi * (k + rng.uniform(-0.3, 0.3)) / arms
        reach = N * rng.uniform(0.3, 0.44)
        bend = rng.uniform(-0.5, 0.5)
        pts = []
        for j in range(9):
            t = j / 8
            b = a + bend * t
            pts.append((c + math.cos(b) * reach * t, c + math.sin(b) * reach * t))
        d.line(pts, fill=grey(70), width=SS * 2)
        step = {"broad": 7, "fine": 10, "ginkgo": 8}[kind]
        for j in range(step):
            t = 0.12 + 0.88 * (j + rng.uniform(0, 1)) / step
            i = min(7, int(t * 8))
            x = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * (t * 8 - i)
            y = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * (t * 8 - i)
            for side in (1, -1):
                items.append((rng.uniform(0, 1), x, y, a + bend * t + side * rng.uniform(0.4, 1.2), t))
    # Leaves over the hub, where the twigs meet.
    for _ in range(arms * 2):
        a, r = rng.uniform(0, 2 * math.pi), N * 0.1 * rng.uniform(0, 1)
        items.append((rng.uniform(0.5, 1), c + math.cos(a) * r, c + math.sin(a) * r, rng.uniform(0, 2 * math.pi), 0))
    # The lower ones darker: the spray has depth.
    for depth, x, y, a, _ in sorted(items):
        tone = 118 + 112 * depth + rng.uniform(-12, 12)
        if kind == "broad":
            leaf(d, x, y, a, N * rng.uniform(0.08, 0.12), N * rng.uniform(0.042, 0.058), tone)
        elif kind == "fine":
            leaf(d, x, y, a, N * rng.uniform(0.06, 0.09), N * rng.uniform(0.028, 0.04), tone)
        else:
            fan(d, x, y, a, N * rng.uniform(0.07, 0.1), tone)
    return img


def strands(rng: np.random.Generator) -> Image.Image:
    """Willow: long shoots hanging from the top edge, narrow leaves down both their sides."""
    img, d = canvas()
    for k in range(9):
        x0 = N * (0.1 + 0.8 * (k + rng.uniform(0.2, 0.8)) / 9)
        length = N * rng.uniform(0.7, 0.97)
        sway = rng.uniform(-0.05, 0.05) * N
        pts = [(x0 + sway * math.sin(math.pi * t / 2), N * 0.01 + length * t) for t in np.linspace(0, 1, 30)]
        d.line(pts, fill=grey(95), width=SS)
        for i, (x, y) in enumerate(pts[1:]):
            for side in (1, -1):
                a = math.pi / 2 + side * rng.uniform(0.25, 0.6)
                leaf(d, x, y, a, N * rng.uniform(0.07, 0.11), N * 0.016, 130 + 90 * ((i * 7 + k) % 10) / 10)
    return img


def twigs(rng: np.random.Generator, crown: bool) -> Image.Image:
    """Bare wood, branching again and again: a twig spray from the bottom middle, or a whole bare crown."""
    img, d = canvas()

    def grow(x: float, y: float, a: float, length: float, width: float, depth: int) -> None:
        if depth == 0 or length < N * 0.012:
            return
        bend = rng.uniform(-0.18, 0.18)
        x1, y1 = x + math.cos(a) * length / 2, y + math.sin(a) * length / 2
        x2, y2 = x1 + math.cos(a + bend) * length / 2, y1 + math.sin(a + bend) * length / 2
        isOut = not (N * 0.015 < x2 < N * 0.985 and N * 0.015 < y2 < N * 0.995)
        if isOut:
            return
        d.line([(x, y), (x1, y1), (x2, y2)], fill=grey(150 + rng.uniform(-25, 35)), width=max(SS, int(width)))
        for _ in range(3 if depth > 2 else 2):
            up = -math.pi / 2
            b = a + bend + rng.uniform(-0.75, 0.75)
            b += 0.12 * math.sin(up - b)
            grow(x2, y2, b, length * rng.uniform(0.62, 0.86), width * 0.66, depth - 1)

    if crown:
        for k in range(5):
            grow(N / 2, N * 0.99, -math.pi / 2 + (k - 2) * 0.3, N * 0.27, SS * 5, 7)
    else:
        for k in range(3):
            grow(N / 2, N * 0.99, -math.pi / 2 + (k - 1) * 0.38, N * 0.3, SS * 3.4, 6)
    return img


def far_crown(rng: np.random.Generator) -> Image.Image:
    """A crown in leaf from far: clumps lit from above, gaps at the edge. Fills its tile."""
    img, d = canvas()
    clumps = []
    for _ in range(950):
        a, r = rng.uniform(0, 2 * math.pi), math.sqrt(rng.uniform(0, 1)) * 0.43
        clumps.append((rng.uniform(0, 1), N * (0.5 + r * math.cos(a)), N * (0.5 + r * math.sin(a))))
    for depth, x, y in sorted(clumps):
        lit = 1 - y / N
        tone = 96 + 78 * depth + 62 * lit + rng.uniform(-14, 14)
        for _ in range(4):
            leaf(
                d, x, y, rng.uniform(0, 2 * math.pi),
                N * rng.uniform(0.028, 0.05), N * rng.uniform(0.018, 0.028), tone + rng.uniform(-10, 10),
            )  # fmt: skip
    return img


def noise(rng: np.random.Generator, stretch: tuple[int, int]) -> np.ndarray:
    """Tiling value noise in 0 … 1, stretched along y."""
    total = np.zeros((TILE, TILE))
    weight = 0.0
    for octave in range(1, 6):
        fx, fy = min(TILE, stretch[0] * 2**octave), min(TILE, stretch[1] * 2**octave)
        cells = rng.uniform(0, 1, (fy, fx))
        big = Image.fromarray((np.tile(cells, (3, 3)) * 255).astype(np.uint8)).resize(
            (TILE * 3, TILE * 3), Image.BICUBIC
        )
        total += np.asarray(big)[TILE : 2 * TILE, TILE : 2 * TILE] / 255 / octave
        weight += 1 / octave
    total /= weight
    return (total - total.min()) / (total.max() - total.min())


def bark(rng: np.random.Generator) -> Image.Image:
    ridges = np.abs(noise(rng, (6, 1)) - 0.5) * 2
    v = 92 + 130 * ridges**0.6 + 24 * (noise(rng, (3, 2)) - 0.5)
    return Image.fromarray(np.dstack([v, v, v, np.full_like(v, 255)]).clip(0, 255).astype(np.uint8), "RGBA")


def soil(rng: np.random.Generator) -> Image.Image:
    v = 70 + 70 * noise(rng, (5, 5))
    rgb = np.dstack([v * 1.0, v * 0.84, v * 0.66, np.full_like(v, 255)])
    # The top eighth: the concrete of the pit's kerb.
    rgb[: TILE // 8, :, :3] = (150 + 22 * noise(rng, (6, 6)))[: TILE // 8, :, None]
    return Image.fromarray(rgb.clip(0, 255).astype(np.uint8), "RGBA")


def blurred(m: np.ndarray, radius: int) -> np.ndarray:
    """The mean over a square of 2 * radius + 1 (the edge's pixels carried on outside)."""
    for axis in (0, 1):
        pad = [(0, 0)] * m.ndim
        pad[axis] = (radius + 1, radius)
        total = np.cumsum(np.pad(m, pad, mode="edge"), axis=axis)
        size = 2 * radius + 1
        m = (
            np.take(total, range(size, total.shape[axis]), axis) - np.take(total, range(total.shape[axis] - size), axis)
        ) / size
    return m


def reduced(img: Image.Image) -> Image.Image:
    """To the tile's size, and the colour carried on past the cut-out's edge: where the mipmaps mix a leaf
    with the nothing beside it, black would show as a dark rim."""
    if img.size == (TILE, TILE):
        return img
    a = np.asarray(img).astype(np.float64)
    cover = a[..., 3:] / 255
    small = lambda m: m.reshape(TILE, SS, TILE, SS, -1).mean(axis=(1, 3))  # noqa: E731
    alpha = small(cover)
    colour = small(a[..., :3] * cover) / np.maximum(alpha, 1e-6)
    filled, weight = colour * (alpha > 0.02), (alpha > 0.02).astype(np.float64)
    for radius in (2, 6, 18, 60):
        near, near_weight = blurred(filled * weight, radius), blurred(weight, radius)
        isEmpty = (weight < 0.5) & (near_weight > 1e-4)
        filled = np.where(isEmpty, near / np.maximum(near_weight, 1e-4), filled)
        weight = np.where(isEmpty, 1.0, weight)
    # Nothing at the tile's very edge: a neighbour would bleed into the mipmaps.
    alpha[[0, 1, -1, -2], :] = 0
    alpha[:, [0, 1, -1, -2]] = 0
    return Image.fromarray(np.dstack([filled, alpha * 255]).clip(0, 255).astype(np.uint8), "RGBA")


def main() -> None:
    rng = np.random.default_rng(SEED)
    tiles = [
        spray(rng, "broad"), spray(rng, "broad"), spray(rng, "fine"), spray(rng, "fine"),
        spray(rng, "ginkgo"), spray(rng, "ginkgo"), strands(rng), strands(rng),
        twigs(rng, False), twigs(rng, False), bark(rng), soil(rng),
        far_crown(rng), far_crown(rng), twigs(rng, True), twigs(rng, True),
    ]  # fmt: skip
    atlas = Image.new("RGBA", (TILE * 4, TILE * 4))
    for k, tile in enumerate(tiles):
        atlas.paste(reduced(tile), (TILE * (k % 4), TILE * (k // 4)))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    atlas.save(OUT, optimize=True)
    print(f"{OUT} {OUT.stat().st_size} bytes")


if __name__ == "__main__":
    main()
