# /// script
# requires-python = ">=3.11"
# dependencies = [
#     "pillow>=10.0.0",
#     "numpy>=1.26.0",
# ]
# [tool.uv]
# exclude-newer = "2026-10-03T00:00:00Z"
# ///
"""What the years leave on roads, pavements and lots: assets/wear/textures/ground_wear.png.

The asphalt and paving tiles repeat every 4 m, so a crack drawn in them would come back every 4 m. This one
is laid over them by where the ground is in the city (src/world/groundWear.ts), at two sizes and turned, and
cut at how old the place is. Wraps on all four sides. One texel is 14 mm (1024 over 14.4 m).
  R  how soon the ground breaks there: long cracks first, their branches next, the net round a weak spot last
  G  what is black and smooth: the bitumen poured into old cracks, oil that dripped, rubber
  B  the tone: 0.5 as laid, less where it is damp or was mended with new asphalt, more where it is dusty

Usage: uv run scripts/textures/ground_wear.py   (`just make-ground-wear`)
Knowledge: knowledge/road-textures.md
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from texture_noise import check_seamless, fft_noise

Field = np.ndarray
OUT = Path(__file__).resolve().parents[2] / "assets" / "wear" / "textures" / "ground_wear.png"
SIZE = 1024
PX_PER_M = SIZE / 14.4
SEED = 20261224
# Lines are drawn this much larger and shrunk: a crack is thinner than a texel.
FINE = 3


def smooth(a: float, b: float, x: Field) -> Field:
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def ranked(noise: Field) -> Field:
    """The same field with its values spread evenly over 0 … 1."""
    return noise.ravel().argsort().argsort().reshape(noise.shape) / (noise.size - 1)


def walk(rng: np.random.Generator, x: float, y: float, heading: float, metres: float) -> list[tuple[float, float]]:
    """A crack's way: it keeps its heading, jerks at every stone, and now and then makes up its mind anew."""
    points = [(x, y)]
    way = heading
    step = 0.09 * PX_PER_M
    for _ in range(int(metres * PX_PER_M / step)):
        way += 0.25 * (heading - way) + rng.normal(0, 0.42)
        heading += rng.normal(0, 0.05)
        x, y = x + step * np.cos(way), y + step * np.sin(way)
        points.append((x, y))
    return points


class Lines:
    """Lines on a tile that wraps: what leaves by one side comes in by the other."""

    def __init__(self) -> None:
        self.image = Image.new("L", (SIZE * FINE, SIZE * FINE))
        self.draw = ImageDraw.Draw(self.image)

    def add(self, points: list[tuple[float, float]], value: float, width: float) -> None:
        # Piece by piece, each moved into the tile: a long crack goes round it more than once.
        for (x0, y0), (x1, y1) in zip(points, points[1:], strict=False):
            ox, oy = np.floor(x0 / SIZE) * SIZE, np.floor(y0 / SIZE) * SIZE
            for dx in (-SIZE, 0, SIZE):
                for dy in (-SIZE, 0, SIZE):
                    ends = [(x0 - ox + dx) * FINE, (y0 - oy + dy) * FINE, (x1 - ox + dx) * FINE, (y1 - oy + dy) * FINE]
                    self.draw.line(ends, fill=int(value * 255), width=max(1, round(width * FINE)))

    def field(self) -> Field:
        return np.asarray(self.image.resize((SIZE, SIZE), Image.Resampling.BOX), dtype=np.float64) / 255


def net(rng: np.random.Generator, cells: int) -> Field:
    """1 on the borders between the pieces of broken ground (Voronoi cells), 0 inside them."""
    side = round(cells**0.5)
    pitch = SIZE / side
    # One seed in each square of a grid, anywhere in it: even enough that a window round each seed is all it needs.
    grid = np.stack(np.meshgrid(np.arange(side), np.arange(side)), axis=-1).reshape(-1, 2)
    seeds = (grid + rng.uniform(0, 1, grid.shape)) * pitch
    warp = [14 * (fft_noise(SIZE, 1.2, int(rng.integers(1 << 30))) - 0.5) for _ in range(2)]
    first = np.full((SIZE, SIZE), np.inf)
    second = first.copy()
    # Whose cell it is, and whose is next: the distance to the border between them follows.
    owner = np.zeros((SIZE, SIZE, 2))
    rival = np.zeros((SIZE, SIZE, 2))
    reach = int(np.ceil(2.6 * pitch))
    for sx, sy in seeds:
        ys, xs = np.arange(int(sy) - reach, int(sy) + reach + 1), np.arange(int(sx) - reach, int(sx) + reach + 1)
        cell = np.ix_(ys % SIZE, xs % SIZE)
        # The borders wander, or they read as drawn with a ruler.
        d = np.hypot(xs[None, :] + warp[0][cell] - sx, ys[:, None] + warp[1][cell] - sy)
        near, next_ = first[cell], second[cell]
        # Seen from the texel, so that a seed over the tile's edge needs no other care.
        way = np.stack(np.meshgrid(sx - xs, sy - ys), axis=-1)
        is_first = d < near
        is_second = ~is_first & (d < next_)
        rival[cell] = np.where(is_first[..., None], owner[cell], np.where(is_second[..., None], way, rival[cell]))
        owner[cell] = np.where(is_first[..., None], way, owner[cell])
        second[cell] = np.where(is_first, near, np.where(is_second, d, next_))
        first[cell] = np.where(is_first, d, near)
    apart = np.maximum(np.hypot(*(owner - rival).transpose(2, 0, 1)), 1)
    border = (second**2 - first**2) / (2 * apart)
    return np.clip(1.3 - border, 0, 1)


def blurred(a: Field, texels: float) -> Field:
    pad = 32
    image = Image.fromarray(np.uint8(np.clip(np.pad(a, pad, mode="wrap"), 0, 1) * 255))
    out = np.asarray(image.filter(ImageFilter.GaussianBlur(texels)), dtype=np.float64) / 255
    return out[pad:-pad, pad:-pad]


def dots(rng: np.random.Generator, count: int, low: float, high: float, crowd: Field) -> Field:
    """Round spots `low` … `high` m wide, most where `crowd` is high."""
    out = np.zeros((SIZE, SIZE))
    placed = 0
    while placed < count:
        x, y = rng.uniform(0, SIZE, 2)
        if rng.uniform() > crowd[int(y), int(x)]:
            continue
        placed += 1
        r = 0.5 * PX_PER_M * low * (high / low) ** rng.uniform()
        reach = int(np.ceil(r + 1))
        ys, xs = np.arange(int(y) - reach, int(y) + reach + 1), np.arange(int(x) - reach, int(x) + reach + 1)
        d = np.hypot(xs[None, :] - x, (ys[:, None] - y) * rng.uniform(0.8, 1.25))
        spot = np.clip(r + 0.5 - d, 0, 1) * rng.uniform(0.35, 1)
        cells = np.ix_(ys % SIZE, xs % SIZE)
        out[cells] = np.maximum(out[cells], spot)
    return out


def main() -> None:
    rng = np.random.default_rng(SEED)
    cracks, sealed = Lines(), Lines()
    for k in range(15):
        # Most run along or across the way the ground was laid; the shader turns the tile over for the second reading.
        heading = rng.choice([0, np.pi / 2]) + rng.normal(0, 0.35)
        x, y = rng.uniform(0, SIZE, 2)
        points = walk(rng, x, y, heading, rng.uniform(2.5, 8))
        opens = 0.95 - 0.32 * k / 14
        is_sealed = k % 4 == 1
        if is_sealed:
            sealed.add(points, 1, 3.4)
        else:
            cracks.add(points, opens, 1.5)
        for _ in range(int(rng.integers(1, 5))):
            bx, by = points[int(rng.integers(len(points)))]
            side = heading + rng.choice([-1, 1]) * rng.uniform(0.6, 1.5)
            cracks.add(walk(rng, bx, by, side, rng.uniform(0.4, 2.0)), opens * 0.8, 1)

    # Where the bed gave way the top breaks into pieces a hand wide.
    weak = ranked(fft_noise(SIZE, 1.9, SEED + 1))
    broken = net(rng, 4600) * smooth(0.86, 0.98, weak) * 0.62
    red = np.maximum(cracks.field(), broken)

    crowd = smooth(0.55, 0.95, ranked(fft_noise(SIZE, 1.6, SEED + 2)))
    drips = dots(rng, 420, 0.012, 0.10, crowd)
    drips = np.maximum(drips, 0.55 * blurred(drips, 2.5))
    gum = dots(rng, 200, 0.02, 0.05, np.ones((SIZE, SIZE))) * 0.45
    tar = sealed.field() * (0.8 + 0.2 * fft_noise(SIZE, 0.6, SEED + 3))
    green = np.maximum(np.maximum(tar, drips * 0.85), gum)

    # Old spills and damp have an outline; dust has none.
    spill = ranked(fft_noise(SIZE, 1.7, SEED + 4))
    damp = smooth(0.80, 0.84, spill) * (0.55 + 0.45 * smooth(0.95, 0.82, spill))
    dust = ranked(fft_noise(SIZE, 1.3, SEED + 5))
    # Holes that were filled: a shovel or a barrow of new asphalt, trodden flat.
    ragged = fft_noise(SIZE, 1.1, SEED + 6)
    filled = np.zeros((SIZE, SIZE))
    for _ in range(9):
        cx, cy, turn = rng.uniform(0, SIZE), rng.uniform(0, SIZE), rng.uniform(0, np.pi)
        half = PX_PER_M * rng.uniform(0.12, 0.5, 2)
        y, x = np.mgrid[0:SIZE, 0:SIZE].astype(np.float64)
        dx, dy = (x - cx + SIZE / 2) % SIZE - SIZE / 2, (y - cy + SIZE / 2) % SIZE - SIZE / 2
        u, v = np.abs(dx * np.cos(turn) + dy * np.sin(turn)), np.abs(dy * np.cos(turn) - dx * np.sin(turn))
        out = ((u / half[0]) ** 4 + (v / half[1]) ** 4) ** 0.25
        filled = np.maximum(filled, smooth(1.06, 0.98, out + 0.9 * (ragged - 0.5)))
    blue = 0.5 + 0.34 * (dust - 0.5) + 0.12 * (fft_noise(SIZE, 0.7, SEED + 7) - 0.5) - 0.2 * damp
    blue = blue * (1 - filled) + (0.16 + 0.1 * ragged) * filled

    picture = np.uint8(np.round(np.clip(np.stack([red, green, blue], axis=2), 0, 1) * 255))
    image = Image.fromarray(picture)
    check_seamless(OUT.name, image)
    image.save(OUT, optimize=True)
    print(f"{OUT.relative_to(OUT.parents[3])}: {OUT.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
