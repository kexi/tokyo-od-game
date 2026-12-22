"""Shared tools of the texture scripts: fields over a picture, and what use does to a surface.

A field is an array over the picture; u runs 0…1 left to right and wraps, v 0…1 bottom to top. The
scripts draw a surface as a height field in metres and take both its shading and its normal map from
it, so the two agree. The second half is wear: nothing in the game is to look new and even, so every
picture is dulled, scratched, stained or rusted where that thing would be, from its own seed.

    from fields import coords, noise, relief, …      (run from scripts/textures/*.py)
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image

Field = np.ndarray
Colour = tuple[float, float, float]


# ---------------------------------------------------------------- fields


def coords(w: int, h: int) -> tuple[Field, Field]:
    """u (0 left … 1 right) and v (0 bottom … 1 top) at each texel's middle."""
    v, u = np.mgrid[0:h, 0:w].astype(np.float64)
    return (u + 0.5) / w, 1 - (v + 0.5) / h


def smooth(a: float, b: float, x: Field) -> Field:
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def bump(x: Field, centre: float | Field, width: float) -> Field:
    return np.exp(-(((x - centre) / width) ** 2))


def blur(a: Field, x: float, y: float | None = None) -> Field:
    """Gaussian blur in texels, wrapping round u and held at the ends of v."""
    y = x if y is None else y
    for axis, s in ((1, x), (0, y)):
        if s <= 0:
            continue
        r = int(3 * s) + 1
        k = np.exp(-0.5 * (np.arange(-r, r + 1) / s) ** 2)
        k /= k.sum()
        pad = [(0, 0), (0, 0)]
        pad[axis] = (r, r)
        p = np.pad(a, pad, mode="wrap" if axis == 1 else "edge")
        a = np.apply_along_axis(lambda row, k=k: np.convolve(row, k, mode="valid"), axis, p)
    return a


def noise(rng: np.random.Generator, w: int, h: int, nx: int, ny: int) -> Field:
    """Smooth noise in −1…1, nx cells round u (it wraps) and ny up v."""
    g = rng.uniform(-1, 1, (ny + 2, nx))
    x = np.arange(w) / w * nx
    y = np.arange(h) / h * ny
    xi, yi = x.astype(int), y.astype(int)
    fx, fy = x - xi, y - yi
    fx, fy = fx * fx * (3 - 2 * fx), (fy * fy * (3 - 2 * fy))[:, None]
    a = g[yi][:, xi % nx] * (1 - fx) + g[yi][:, (xi + 1) % nx] * fx
    b = g[yi + 1][:, xi % nx] * (1 - fx) + g[yi + 1][:, (xi + 1) % nx] * fx
    return a * (1 - fy) + b * fy


def sample(a: Field, u: Field, v: Field) -> Field:
    h, w = a.shape
    x, y = (u % 1) * w - 0.5, np.clip((1 - v) * h - 0.5, 0, h - 1.001)
    xi, yi = np.floor(x).astype(int), np.floor(y).astype(int)
    fx, fy = x - xi, y - yi
    top = a[yi, xi % w] * (1 - fx) + a[yi, (xi + 1) % w] * fx
    low = a[yi + 1, xi % w] * (1 - fx) + a[yi + 1, (xi + 1) % w] * fx
    return top * (1 - fy) + low * fy


def folds(rng: np.random.Generator, w: int, h: int, nx: int, ny: int, slant: float, warp: float) -> Field:
    """Creases in cloth, 0…1: ridges of a noise that runs along a slant and wanders."""
    u, v = coords(w, h)
    n = noise(rng, w, h, nx, ny) + 0.5 * noise(rng, w, h, nx * 2, ny * 2)
    wander = noise(rng, w, h, 3, 3) * warp
    s = sample(n, u + slant * (v - 0.5) + wander * 0.4, np.clip(v + wander, 0, 1))
    ridge = 1 - np.abs(s) / 0.9
    return np.clip(ridge, 0, 1) ** 3


# ---------------------------------------------------------------- lines and shapes


def segment(u: Field, v: Field, a: tuple[float, float], b: tuple[float, float], aspect: float) -> Field:
    """Distance (in units of v) to a segment; `aspect` = how much longer one unit of u is than one of v."""
    px, py = (u - a[0]) * aspect, v - a[1]
    dx, dy = (b[0] - a[0]) * aspect, b[1] - a[1]
    t = np.clip((px * dx + py * dy) / (dx * dx + dy * dy + 1e-12), 0, 1)
    return np.hypot(px - t * dx, py - t * dy)


def line(u: Field, v: Field, pts: list[tuple[float, float]], aspect: float) -> Field:
    d = np.full_like(u, 9.0)
    for a, b in zip(pts, pts[1:], strict=False):
        d = np.minimum(d, segment(u, v, a, b, aspect))
    return d


def inside(u: Field, v: Field, pts: list[tuple[float, float]]) -> Field:
    hit = np.zeros(u.shape, bool)
    for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1], strict=True):
        crosses = (y0 > v) != (y1 > v)
        with np.errstate(divide="ignore", invalid="ignore"):
            at = (x1 - x0) * (v - y0) / (y1 - y0) + x0
        hit ^= crosses & (u < at)
    return hit.astype(np.float64)


def groove(d: Field, width: float, depth: float) -> Field:
    return -depth * np.exp(-((d / width) ** 2))


# ---------------------------------------------------------------- pictures


def write(path: Path, image: Image.Image) -> None:
    """A picture on disk: .jpg for the opaque ones, .png where alpha or sharp edges matter."""
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.suffix == ".jpg":
        image.save(path, quality=90, subsampling=0, optimize=True)
    else:
        image.save(path, optimize=True)


def to_image(rgb: Field) -> Image.Image:
    a = np.clip(rgb, 0, 1)
    if a.ndim == 2:
        a = np.repeat(a[:, :, None], 3, axis=2)
    return Image.fromarray((a * 255 + 0.5).astype(np.uint8), "RGB" if a.shape[2] == 3 else "RGBA")


def normal_map(height: Field, width_m: float, height_m: float) -> Image.Image:
    """glTF's normal map (x right, y up) of a height field (m) over width_m × height_m, at half size."""
    h, w = height.shape
    dx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) / (2 * width_m / w)
    dy = -np.gradient(height, axis=0) / (height_m / h)
    n = np.stack((-dx, -dy, np.ones_like(dx)), axis=2)
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    full = Image.fromarray(((n * 0.5 + 0.5) * 255 + 0.5).astype(np.uint8), "RGB")
    return full.resize((w // 2, h // 2), Image.Resampling.BOX)


def shading(height: Field, shade: float) -> Field:
    """Hollows are darker than what stands round them; a narrow one more than a wide one."""
    hollow = (blur(height, 3) - height) * 0.9 + (blur(height, 14) - height) * 0.7
    return np.clip(0.95 - shade * np.clip(hollow, -0.0012, 0.004) / 0.004, 0, 1)


# ---------------------------------------------------------------- a top's cloth
# (scripts/blender/figure.py: add_trunk and the sleeves share one picture)

# A top's picture: the front's middle at u 0.25, the back's at 0.75, sides at 0 and 0.5; the hem at
# v 1/8, the collar at 1; the eighth below is the sleeve from the cuff (0) to the shoulder (0.09).
TOP_W, TOP_H = 1.02, 0.80  # m round the chest, m from v = 0 to 1 (0.70 of it the trunk)
ASPECT = TOP_W / TOP_H
SLEEVE_V = 0.105


def top_folds(rng: np.random.Generator, w: int, h: int, depth: float) -> Field:
    """Folds of a worn top: pulled from the armpits, gathered at the waist, hanging at the hem."""
    u, v = coords(w, h)
    pit = np.maximum(bump(u, 0.0, 0.11), np.maximum(bump(u, 0.5, 0.11), bump(u, 1.0, 0.11)))
    waist = bump(v, 0.40, 0.13)
    hem = 1 - smooth(0.13, 0.36, v)
    pulled = folds(rng, w, h, 5, 7, 0.55, 0.10) * pit * smooth(0.45, 0.72, v) * (1 - smooth(0.86, 0.96, v))
    slack = folds(rng, w, h, 4, 13, 0.18, 0.12) * waist * (0.35 + 0.65 * pit)
    hung = folds(rng, w, h, 13, 3, 0.05, 0.06) * hem * 0.8
    broad = noise(rng, w, h, 5, 5) * 0.35
    body = (pulled * 1.1 + slack + hung + broad) * smooth(SLEEVE_V, 0.135, v)
    # The sleeve's strip is squeezed eight times over, so its folds are rings round the arm.
    s = np.clip(v / 0.09, 0, 1)
    elbow, cuff = bump(s, 0.47, 0.16), 1 - smooth(0.0, 0.25, s)
    rings = folds(rng, w, h, 5, 90, 0.02, 0.012) * (0.25 + elbow + 0.7 * cuff)
    return depth * (body + rings * (1 - smooth(0.095, SLEEVE_V, v)))


def worn(rng: np.random.Generator, w: int, h: int, amount: float) -> Field:
    """Cloth washed and worn unevenly: broad faded and dull patches, a few faint marks."""
    broad = noise(rng, w, h, 4, 5) + 0.6 * noise(rng, w, h, 9, 11)
    marks = np.clip(noise(rng, w, h, 15, 17) - 0.72, 0, 1) * 1.6
    return 1 + amount * (0.55 * broad - marks)


# ---------------------------------------------------------------- wear
# Each returns a field (0…1, how much of it is there) or paints one onto a colour picture. The amount
# varies over the surface: a rate the same everywhere reads as a pattern, not as use.


def fbm(rng: np.random.Generator, w: int, h: int, nx: int, ny: int, octaves: int = 4) -> Field:
    """Noise in about −1…1 with detail down to nx·2^(octaves−1) cells."""
    out, weight, total = np.zeros((h, w)), 1.0, 0.0
    for o in range(octaves):
        out += weight * noise(rng, w, h, nx * 2**o, ny * 2**o)
        total += weight
        weight *= 0.55
    return out / total * 1.6


def patches(field: Field, share: float, soft: float = 0.08) -> Field:
    """The highest `share` of a field, with a soft edge: stains and rust where the noise says."""
    cut = float(np.quantile(field, 1 - share))
    return smooth(cut - soft, cut + soft, field)


def scratches(
    rng: np.random.Generator,
    w: int,
    h: int,
    count: int,
    length: tuple[float, float],
    slant: float = 0.0,
    spread: float = 0.5,
    width: float = 1.0,
) -> Field:
    """Fine scratches: `length` as shares of the width, about `slant` radians from level ± `spread`,
    each of its own strength and fading at both ends; `width` in texels."""
    scale = 2
    layer = np.zeros((h * scale, w * scale))
    for _ in range(count):
        size = rng.uniform(*length) * w
        a = slant + rng.normal(0, spread)
        x, y, bend = rng.uniform(0, w), rng.uniform(0, h), rng.normal(0, 0.15)
        steps = max(4, int(size * scale))
        t = np.linspace(0, 1, steps)
        px = x + size * (t - 0.5) * np.cos(a) - size * bend * (t - 0.5) ** 2 * np.sin(a)
        py = y + size * (t - 0.5) * np.sin(a) + size * bend * (t - 0.5) ** 2 * np.cos(a)
        strength = rng.uniform(0.25, 1.0) ** 1.5 * np.sin(np.pi * t) ** 0.6
        ix, iy = (px * scale).astype(int) % (w * scale), (py * scale).astype(int)
        ok = (iy >= 0) & (iy < h * scale)
        np.maximum.at(layer, (iy[ok], ix[ok]), strength[ok])
    if width > 1:
        layer = np.clip(blur(layer, 0.4 * width) * width * 1.2, 0, 1)
    return np.clip(layer.reshape(h, scale, w, scale).mean(axis=(1, 3)) * 1.7, 0, 1)


def runs(mask: Field, length: int) -> Field:
    """What rain carries down from a mask: streaks below it, dying out over `length` texels."""
    keep = np.exp(-1 / max(1, length))
    out = np.zeros_like(mask)
    row = np.zeros(mask.shape[1])
    for y in range(mask.shape[0]):
        row = np.maximum(row * keep, mask[y])
        out[y] = row
    return out


def mixed(rgb: Field, colour: Colour | Field, mask: Field) -> Field:
    """`rgb` with `colour` laid over it where the mask is."""
    m = mask[:, :, None]
    return rgb * (1 - m) + np.asarray(colour) * m


RUST = ((0.20, 0.085, 0.040), (0.42, 0.185, 0.070), (0.60, 0.330, 0.150))


def rusted(rng: np.random.Generator, rgb: Field, mask: Field, streak: int = 0) -> Field:
    """Rust over a painted or zinc surface: dark where it is deep, orange at the edge, run down by rain."""
    h, w = mask.shape
    tone = 0.5 + 0.5 * fbm(rng, w, h, max(4, w // 16), max(4, h // 16), 3)
    deep, middle, pale = (np.asarray(c) for c in RUST)
    t = np.clip(tone, 0, 1)[:, :, None]
    colour = np.where(t < 0.5, deep + (middle - deep) * t * 2, middle + (pale - middle) * (t * 2 - 1))
    out = rgb
    if streak:
        thin = np.clip(0.55 + 0.45 * noise(rng, w, h, max(8, w // 5), 2), 0, 1)
        out = mixed(out, middle * 1.15, 0.45 * np.clip(runs(mask, streak) - mask, 0, 1) * thin)
    return mixed(out, colour, np.clip(mask, 0, 1))


def grime(rng: np.random.Generator, w: int, h: int, low: float = 0.3) -> Field:
    """Road dirt: thickest at the foot, gone by `low` of the height, uneven and splashed."""
    _, v = coords(w, h)
    edge = low * (1 + 0.45 * fbm(rng, w, h, 5, 2, 3))
    film = np.clip(1 - v / np.maximum(edge, 1e-3), 0, 1) ** 1.3
    splash = patches(fbm(rng, w, h, 24, 24, 3), 0.10, 0.06) * np.clip(1 - v / (low * 1.6), 0, 1)
    return np.clip(film * (0.75 + 0.35 * fbm(rng, w, h, 12, 8, 3)) + 0.5 * splash, 0, 1)


def specks(rng: np.random.Generator, w: int, h: int, share: float, sizes: tuple[float, ...] = (0.6, 1.1, 2.0)) -> Field:
    """Thrown dirt: round spots, many small and few large, about `share` of the picture; `sizes` in texels.
    Why not patches() of a fine noise: its outlines are all of one size and read as camouflage."""
    out = np.zeros((h, w))
    for s in sizes:
        count = max(1, int(share / len(sizes) * w * h / (2 * np.pi * s * s)))
        dots = np.zeros((h, w))
        dots[rng.integers(0, h, count), rng.integers(0, w, count)] = rng.uniform(0.35, 1.0, count)
        out = np.maximum(out, np.clip(blur(dots, s) * 2 * np.pi * s * s * 1.5, 0, 1))
    return out
