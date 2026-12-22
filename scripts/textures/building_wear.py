"""What years of rain, sun and soot do to the eight façades of building_textures.py.

`aged(style, rgb, mask)` takes a façade as it was built (512 × 560, 2.5 cm a texel) and gives it back at twice
the size with what a wall carries: runs under the sills and slab edges, rust where iron meets the wall, bloom
and replaced tiles, mould in the shade, cracks, chalked paint. Windows keep their brightness: the game tells a
drawn blind from clear glass by it (src/world/facade.ts).

The tile repeats every 12.8 m × 14 m, so nothing here is strong enough to be found again on the next storeys.
What is meant to be found (one building filthy, the next one clean) the game lays on by place
(src/world/streetWear.ts). Everything wraps on all four sides.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

Field = np.ndarray
SCALE = 2
PER_M = 80  # texels a metre, after SCALE

SOOT = (0.13, 0.125, 0.115)
MOULD = (0.24, 0.26, 0.17)
RUST = (0.40, 0.19, 0.09)
BLOOM = (0.84, 0.83, 0.79)


@dataclass(frozen=True)
class Years:
    """How a style ages. Each 0 (not at all) … 1."""

    soot: float  # runs under sills and slabs
    mould: float  # green-black film where the wall stays damp
    rust: float  # from fittings
    stain: float  # broad uneven tone
    grain: float  # the surface itself
    cracks: float = 0.0
    bloom: float = 0.0  # white salts washed out of the joints
    swapped: float = 0.0  # tiles or bricks that were replaced and do not match
    tile: tuple[int, int] = (0, 0)  # that tile, in texels of the finished picture


STYLES = {
    "office_glass": Years(soot=0.20, mould=0.0, rust=0.0, stain=0.10, grain=0.02),
    "office_concrete": Years(soot=0.70, mould=0.45, rust=0.35, stain=0.55, grain=0.10, cracks=0.8),
    "office_tile": Years(0.45, 0.25, 0.12, 0.30, 0.06, bloom=0.55, swapped=0.030, tile=(32, 16)),
    "apartment_balcony": Years(soot=0.60, mould=0.45, rust=0.55, stain=0.35, grain=0.05, cracks=0.4),
    "apartment_small": Years(soot=0.40, mould=0.55, rust=0.45, stain=0.30, grain=0.04),
    "mixed_use": Years(0.80, 0.35, 0.60, 0.45, 0.06, cracks=0.3, bloom=0.35, swapped=0.022, tile=(16, 16)),
    "metal_panel": Years(soot=0.35, mould=0.15, rust=1.00, stain=0.55, grain=0.05),
    "brick": Years(0.65, 0.35, 0.10, 0.35, 0.10, bloom=0.60, swapped=0.035, tile=(32, 16)),
}


def smooth(a: float, b: float, x: Field) -> Field:
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def cloud(rng: np.random.Generator, shape: tuple[int, int], across: float, down: float, slope: float = 0.0) -> Field:
    """Random field spread evenly over 0 … 1 that wraps on all sides, its details `across` × `down` texels."""
    h, w = shape
    fy = np.fft.fftfreq(h)[:, None] * down
    fx = np.fft.fftfreq(w)[None, :] * across
    f = np.hypot(fx, fy)
    wave = np.fft.fft2(rng.normal(size=shape)) * np.exp(-((f * 2) ** 2)) * np.maximum(f, 1e-3) ** -slope
    wave[0, 0] = 0
    rank = np.real(np.fft.ifft2(wave)).ravel().argsort().argsort()
    return rank.reshape(shape) / (h * w - 1)


def run_down(a: Field, metres: Field | float) -> Field:
    """Each texel or what the one above left of itself, twice round so that runs cross the tile's edge."""
    h = a.shape[0]
    keep = np.exp(-1 / (np.asarray(metres) * PER_M + 1))
    keep = np.broadcast_to(keep, a.shape)
    out = a.copy()
    for y in range(1, 2 * h):
        out[y % h] = np.maximum(out[y % h], out[(y - 1) % h] * keep[y % h])
    return out


def mixed(rgb: Field, colour: tuple[float, float, float] | Field, share: Field) -> Field:
    m = np.clip(share, 0, 1)[:, :, None]
    return rgb * (1 - m) + np.asarray(colour) * m


def grown(a: Field, down: int) -> Field:
    out = a.copy()
    for k in range(1, down + 1):
        out = np.maximum(out, np.roll(a, k, axis=0))
    return out


def cracks(rng: np.random.Generator, shape: tuple[int, int], count: int) -> Field:
    """Hairlines that wander down the wall."""
    h, w = shape
    out = np.zeros(shape)
    for _ in range(count):
        x, y = rng.uniform(0, w), rng.uniform(0, h)
        way = rng.uniform(-0.7, 0.7)
        for k in range(int(rng.uniform(0.5, 2.2) * PER_M)):
            way = np.clip(way + rng.normal(0, 0.22), -1.3, 1.3)
            x += way
            out[int(y + k) % h, int(x) % w] = rng.uniform(0.5, 1)
    return out


def swapped_tiles(rng: np.random.Generator, shape: tuple[int, int], tile: tuple[int, int], share: float) -> Field:
    """−1 … 1 on the tiles that were replaced (0 elsewhere): some in ones, some in patches."""
    h, w = shape
    tw, th = tile
    rows, cols = h // th, w // tw
    single = rng.uniform(size=(rows, cols)) < share
    for _ in range(3):
        r, c = rng.integers(0, rows), rng.integers(0, cols)
        nr, nc = rng.integers(2, 6), rng.integers(1, 5)
        single[np.ix_((r + np.arange(nr)) % rows, (c + np.arange(nc)) % cols)] = True
    tone = np.where(single, rng.uniform(-1, 1, (rows, cols)), 0)
    out = np.zeros(shape)
    y, x = np.mgrid[0:h, 0:w]
    row = y // th
    # Laid in running bond, as building_textures.py draws them (the 20 cm square ones are not).
    shift = (row % 2) * (tw // 2) if tw != th else 0
    out = tone[row % rows, ((x - shift) % w) // tw]
    is_joint = (y % th < SCALE) | (((x - shift) % tw) < SCALE)
    return np.where(is_joint, 0, out)


def aged(style: str, rgb: Field, mask: Field, seed: int) -> Field:
    """The façade after its years, 0 … 1, SCALE times the size. `rgb` 0 … 1, `mask` the window mask 0 … 1."""
    y = STYLES[style]
    rng = np.random.default_rng(seed)
    big = np.kron(np.asarray(rgb, dtype=np.float64), np.ones((SCALE, SCALE, 1)))
    glass = np.kron(np.asarray(mask, dtype=np.float64), np.ones((SCALE, SCALE)))
    is_glass = glass > 0.5
    shape = is_glass.shape
    wall = np.where(is_glass, 0.0, 1.0)
    # Salts and mould take the wall itself, not the windows' metal frames.
    near = is_glass.copy()
    for axis in (0, 1):
        near = np.logical_or.reduce([np.roll(near, k, axis) for k in range(-8, 9)])
    masonry = np.where(near, 0.0, 1.0)
    out = big

    # The surface: grain, and broad patches that aged at their own pace.
    fine, broad = cloud(rng, shape, 3, 3, 0.4), cloud(rng, shape, 90, 110, 1.2)
    tone = 1 + y.grain * (fine - 0.5) * 1.6 + y.stain * 0.30 * (broad - 0.55)
    out = out * (1 + (tone - 1) * wall)[:, :, None]

    if y.swapped > 0:
        t = swapped_tiles(rng, shape, y.tile, y.swapped)
        out = out * (1 + 0.24 * t * wall)[:, :, None]

    # Where rain leaves the wall: below each window and each ledge (the picture's own sudden darkening).
    below = np.where(np.roll(is_glass, 1, axis=0) & ~is_glass, 1.0, 0.0)
    light = out.mean(axis=2)
    ledge = smooth(0.12, 0.30, np.roll(light, 4, axis=0) - light) * wall
    drip = cloud(rng, shape, 7, 40, 0.5)
    lanes = 0.45 + 0.55 * cloud(rng, shape, 4, 400)
    length = 0.12 + 0.75 * cloud(rng, shape, 14, 900) ** 2
    begins = np.maximum(grown(below, 6) * smooth(0.30, 0.9, drip), 0.55 * ledge * smooth(0.55, 1, drip))
    soot = run_down(begins, length) * lanes
    out = mixed(out, SOOT, y.soot * 0.62 * soot * wall)

    # Mould: damp, low on each storey and in the shade under things.
    damp = smooth(0.55, 1.0, cloud(rng, shape, 60, 45, 1.0)) * (0.35 + 0.65 * cloud(rng, shape, 5, 6, 0.6))
    out = mixed(out, MOULD, y.mould * 0.42 * damp * (0.5 + 0.9 * soot) * masonry)

    if y.bloom > 0:
        salts = smooth(0.86, 1.0, cloud(rng, shape, 26, 34, 0.9)) * (0.3 + 0.7 * cloud(rng, shape, 3, 4, 0.4))
        salts = np.maximum(salts, 0.8 * run_down(salts * (drip > 0.7), 0.25) * lanes)
        out = mixed(out, BLOOM, y.bloom * 0.55 * salts * masonry)

    if y.cracks > 0:
        c = cracks(rng, shape, int(9 * y.cracks)) * wall
        out = out * (1 - 0.45 * c)[:, :, None]
        # Water comes out of them again and leaves a pale line, or a brown one.
        out = mixed(out, BLOOM, 0.22 * y.cracks * run_down(c * (drip > 0.6), 0.2) * wall)

    out = STYLE_WEAR[style](rng, out, big, wall, y) if style in STYLE_WEAR else out

    # Dust on the glass, in its lower corners: far too little to look like a blind.
    dusty = grown(np.where(np.roll(is_glass, -1, axis=0) | ~is_glass, 0.0, 1.0), 0)
    foot = np.zeros(shape)
    for k in range(10):
        foot = np.maximum(foot, np.roll(dusty, -k, axis=0) * (1 - k / 10))
    out = mixed(out, (0.42, 0.40, 0.36), 0.16 * foot * is_glass * (0.4 + 0.6 * broad))
    return np.clip(out, 0, 1)


def rust_from(rng: np.random.Generator, out: Field, spots: Field, metres: float, amount: float, wall: Field) -> Field:
    """Rust at `spots`, ragged, and what rain carries down from it."""
    shape = spots.shape
    ragged = 0.35 + 0.65 * cloud(rng, shape, 4, 4, 0.5)
    lanes = 0.35 + 0.65 * cloud(rng, shape, 3, 300)
    deep = np.clip(spots * ragged * 1.5, 0, 1)
    out = mixed(
        out, RUST, amount * 0.42 * run_down(deep, metres * (0.3 + 1.1 * cloud(rng, shape, 20, 800))) * lanes * wall
    )
    tone = 0.65 + 0.7 * cloud(rng, shape, 5, 5, 0.6)
    return mixed(out, np.asarray(RUST) * tone[:, :, None], amount * 0.85 * deep * wall)


def dots(shape: tuple[int, int], xs: list[int], ys: list[int], r: int) -> Field:
    h, w = shape
    y, x = np.mgrid[0:h, 0:w]
    out = np.zeros(shape)
    for cx in xs:
        for cy in ys:
            dx = np.minimum(np.abs(x - cx), w - np.abs(x - cx))
            dy = np.minimum(np.abs(y - cy), h - np.abs(y - cy))
            out = np.maximum(out, np.clip(1.4 - np.hypot(dx, dy) / r, 0, 1))
    return out


def some(rng: np.random.Generator, spots: Field, share: float, size: float = 60) -> Field:
    """The same fittings, but only here and there."""
    return spots * smooth(1 - share, 1 - share + 0.12, cloud(rng, spots.shape, size, size, 0.6))


def concrete(rng: np.random.Generator, out: Field, _: Field, wall: Field, y: Years) -> Field:
    # The panels' lifting sockets (building_textures.py: ±40 of each bay's middle, 16 and 36 down each storey).
    xs = [2 * (s * 128 + 64 + d) for s in range(4) for d in (-40, 40)]
    ys = [2 * (f * 140 + d) for f in range(4) for d in (16, 36)]
    out = rust_from(rng, out, some(rng, dots(out.shape[:2], xs, ys, 6), 0.35), 0.35, y.rust, wall)
    pores = smooth(0.985, 1.0, cloud(rng, out.shape[:2], 4, 4))
    return out * (1 - 0.35 * pores * wall)[:, :, None]


def balcony(rng: np.random.Generator, out: Field, _: Field, wall: Field, y: Years) -> Field:
    h, w = out.shape[:2]
    # Each household's curtains are its own; some hung their washing out, some a reed screen.
    for f in range(4):
        for s in range(4):
            x0, y0 = 2 * s * 128, 2 * f * 140
            box = (slice(y0 + 58, y0 + 168), slice(x0 + 44, x0 + 212))
            out[box] = out[box] * rng.uniform(0.75, 1.12) * rng.uniform(0.94, 1.06, 3)
            kind = rng.choice(["washing", "washing", "reed"]) if rng.uniform() < 0.42 else "none"
            if kind == "washing":
                x = x0 + rng.integers(44, 70)
                out[y0 + 66 : y0 + 69, x0 + 30 : x0 + 226] = (0.62, 0.63, 0.64)
                while x < x0 + 200:
                    wide, tall = rng.integers(14, 34), rng.integers(40, 88)
                    cloth = np.array([(0.80, 0.80, 0.78), (0.45, 0.52, 0.62), (0.66, 0.42, 0.40), (0.34, 0.36, 0.40)])
                    folds = 0.9 + 0.12 * np.sin(np.linspace(0, rng.uniform(5, 14), wide))
                    out[y0 + 69 : y0 + 69 + tall, x : x + wide] = cloth[rng.integers(0, 4)] * folds[None, :, None]
                    x += wide + rng.integers(4, 26)
            elif kind == "reed":
                wide = int(rng.integers(70, 120))
                x = x0 + int(rng.integers(40, 200 - wide))
                lines = 0.85 + 0.25 * rng.uniform(size=(104, 1, 1))
                out[y0 + 64 : y0 + 168, x : x + wide] = np.array((0.47, 0.42, 0.33)) * lines
    # The railing's feet and the ends of its top bar.
    feet = dots(
        (h, w), [2 * (s * 128 + d) for s in range(4) for d in (6, 120)], [2 * (f * 140 + 134) for f in range(4)], 9
    )
    bars = np.zeros((h, w))
    for f in range(4):
        bars[2 * (f * 140 + 84) : 2 * (f * 140 + 88)] = 1
    out = rust_from(rng, out, some(rng, bars, 0.18, 24), 0.25, y.rust * 0.8, wall)
    return rust_from(rng, out, some(rng, feet, 0.6), 0.45, y.rust, wall)


def siding(rng: np.random.Generator, out: Field, _: Field, wall: Field, y: Years) -> Field:
    shape = out.shape[:2]
    # The air conditioners' brackets, the vents, and the dirty water of both.
    units = dots(
        shape, [2 * (s * 128 + d) for s in range(4) for d in (86, 114)], [2 * (f * 140 + 102) for f in range(4)], 6
    )
    vents = dots(shape, [2 * (s * 128 + 100) for s in range(4)], [2 * (f * 140 + 32) for f in range(4)], 9)
    lanes = 0.3 + 0.7 * cloud(rng, shape, 4, 300)
    out = mixed(out, SOOT, 0.42 * run_down(some(rng, vents, 0.75), 0.45) * lanes * wall)
    # Each board holds its dirt along its lower edge.
    row = np.arange(shape[0])[:, None] % 28
    film = smooth(12, 27, row.astype(float)) * smooth(0.35, 0.95, cloud(rng, shape, 120, 60, 0.9))
    out = mixed(out, MOULD, 0.20 * film * wall)
    return rust_from(rng, out, some(rng, units, 0.6), 0.5, y.rust, wall)


def tenants(rng: np.random.Generator, out: Field, _: Field, wall: Field, y: Years) -> Field:
    shape = out.shape[:2]
    # The kitchens' louvres on the top storey blow grease down the wall; the pipes' clamps rust.
    grease = np.zeros(shape)
    for x0, x1 in ((84, 120), (340, 376)):
        grease[198:204, 2 * x0 : 2 * x1] = 1
    lanes = 0.35 + 0.65 * cloud(rng, shape, 6, 300)
    out = mixed(out, (0.12, 0.10, 0.07), 0.60 * run_down(grease, 0.7) * lanes * wall)
    clamps = dots(shape, [2 * 128, 2 * 384], [2 * k for k in range(0, 560, 35)], 9)
    out = rust_from(rng, out, some(rng, clamps, 0.5), 0.40, y.rust, wall)
    pipes = np.zeros(shape)
    for x in (126, 382):
        pipes[:, 2 * x : 2 * (x + 4)] = 1
    return rust_from(rng, out, some(rng, pipes, 0.22, 34), 0.1, y.rust * 0.8, wall)


def sheets(rng: np.random.Generator, out: Field, _: Field, wall: Field, y: Years) -> Field:
    h, w = out.shape[:2]
    # Sheets of 3.2 m × 1.75 m, each chalked by the sun at its own pace; two were replaced.
    tone = rng.uniform(0.90, 1.10, (8, 4))
    tone[2, 1], tone[5, 3] = 1.26, 0.80
    out = out * (1 + (np.kron(tone, np.ones((140, 256)))[:h, :w] - 1) * wall)[:, :, None]
    chalk = smooth(0.45, 1.0, cloud(rng, (h, w), 30, 220, 0.8)) * (0.5 + 0.5 * cloud(rng, (h, w), 3, 60))
    out = mixed(out, (0.60, 0.62, 0.62), 0.22 * chalk * wall)
    seams = dots((h, w), list(range(0, w, 64)), list(range(0, h, 140)), 8)
    out = rust_from(rng, out, some(rng, seams, 0.45, 90), 0.55, 0.9 * y.rust, wall)
    # The sheets' lower edges, where water stands in the lap.
    lap = np.zeros((h, w))
    lap[np.arange(h) % 140 < 5] = 1
    out = rust_from(rng, out, some(rng, lap, 0.20, 44), 0.18, y.rust, wall)
    # The roller doors: dented and scraped at the height of a fork-lift's load.
    scraped = np.zeros((h, w))
    for _ in range(46):
        x, y0 = rng.integers(280, 744), rng.integers(960, 1100)
        scraped[y0 : y0 + rng.integers(1, 3), x : x + rng.integers(8, 60)] = rng.uniform(0.3, 1)
    return mixed(out, (0.62, 0.63, 0.64), 0.5 * scraped * wall)


STYLE_WEAR = {
    "office_concrete": concrete,
    "apartment_balcony": balcony,
    "apartment_small": siding,
    "mixed_use": tenants,
    "metal_panel": sheets,
}
