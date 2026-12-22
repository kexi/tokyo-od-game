# /// script
# requires-python = ">=3.11"
# dependencies = [
#     "pillow>=10.0.0",
#     "numpy>=1.26.0",
# ]
# [tool.uv]
# exclude-newer = "2026-10-03T00:00:00Z"
# ///
"""Pictures for the people of Tokyo Open Drive (scripts/blender/figure.py's UVs).

Each cloth is one height field (seams, pockets, folds, ribs): its slopes give the normal map and its
hollows the shading of the colour picture, so the two always agree. The colour pictures are white
based, because the game tints them per person; the shirt and tie behind a jacket are in their own
colours. No photographs, no fonts, a fixed seed.

    uv run scripts/textures/human_textures.py [contact-sheet.png]
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
from fields import (
    ASPECT,
    TOP_H,
    TOP_W,
    Field,
    blur,
    bump,
    coords,
    folds,
    groove,
    inside,
    line,
    noise,
    normal_map,
    shading,
    smooth,
    to_image,
    top_folds,
    worn,
    write,
)
from PIL import Image

SEED = 1763
ROOT = Path(__file__).resolve().parent.parent.parent
OUT = ROOT / "assets" / "human" / "textures"


def picture(name: str, rgb: Field) -> None:
    write(OUT / name, to_image(rgb))


def cloth(name: str, height: Field, width_m: float, height_m: float, shade: float, tone: Field | float = 1.0) -> None:
    """A garment from its height field (m): `<name>.jpg`, the shading, and `<name>_normal.jpg`."""
    picture(f"{name}.jpg", shading(height, shade) * tone)
    write(OUT / f"{name}_normal.jpg", normal_map(height, width_m, height_m))


def shirt(rng: np.random.Generator) -> None:
    w = h = 512
    u, v = coords(w, h)
    z = top_folds(rng, w, h, 0.0052)
    # The placket stands a little proud with its two seams; buttons on it.
    front = np.abs(u - 0.25) * TOP_W
    body = smooth(0.125, 0.13, v)
    z += 0.0007 * (1 - smooth(0.014, 0.016, front)) * body + groove(front - 0.0165, 0.0018, 0.0009) * body
    tone = np.ones_like(u)
    for at in np.linspace(0.20, 0.93, 7):
        d = np.hypot((u - 0.25) * TOP_W, (v - at) * TOP_H)
        z += 0.0016 * (1 - smooth(0.0045, 0.0062, d))
        tone *= 1 - 0.32 * bump(d, 0.0064, 0.0014) - 0.25 * bump(d, 0.0, 0.0016)
    # A pocket on the left breast, the yoke across the back, the side seams, the hem's stitching.
    pocket = [(0.315, 0.79), (0.415, 0.79), (0.415, 0.675), (0.365, 0.650), (0.315, 0.675), (0.315, 0.79)]
    z += 0.0006 * blur(inside(u, v, pocket[:-1]), 1) + groove(line(u, v, pocket, ASPECT), 0.0022, 0.0011)
    back = smooth(0.49, 0.51, u) * (1 - smooth(0.99, 1.0, u))
    z += groove(v - 0.855, 0.0026, 0.0012) * back
    for seam in (0.0, 0.5, 1.0):
        z += groove((u - seam) * ASPECT, 0.0020, 0.0009) * body
    z += groove(v - 0.150, 0.0024, 0.0010) + groove(v - 0.0075, 0.0011, 0.0010)
    # Dulled where it rubs: the collar's edge, the cuffs, the hem.
    tone *= 1 - 0.10 * smooth(0.955, 1.0, v) - 0.12 * (1 - smooth(0.0, 0.012, v)) - 0.07 * bump(v, 0.127, 0.012)
    tone *= worn(rng, w, h, 0.055) * (1 + 0.012 * noise(rng, w, h, 170, 170))
    cloth("shirt", z, TOP_W, TOP_H, 0.42, tone)


def knit(rng: np.random.Generator) -> None:
    w = h = 512
    u, v = coords(w, h)
    z = top_folds(rng, w, h, 0.0064)
    # Ribs at the hem, the collar and the cuffs.
    rib = 0.5 + 0.5 * np.cos(2 * np.pi * u * 96)
    band = (1 - smooth(0.185, 0.195, v)) * smooth(0.118, 0.125, v) + smooth(0.955, 0.962, v)
    cuff = 1 - smooth(0.012, 0.014, v)
    ends = np.clip(band + cuff, 0, 1)
    z += 0.0011 * rib * ends + groove(v - 0.192, 0.003, 0.0014) + groove(v - 0.952, 0.003, 0.0013)
    for seam in (0.0, 0.5, 1.0):
        z += groove((u - seam) * ASPECT, 0.0022, 0.0006) * smooth(0.12, 0.13, v)
    # A kangaroo pocket low on the front.
    pocket = [(0.145, 0.225), (0.355, 0.225), (0.355, 0.285), (0.315, 0.395), (0.185, 0.395), (0.145, 0.285)]
    z += 0.0012 * blur(inside(u, v, pocket), 1.2)
    z += groove(line(u, v, [*pocket, pocket[0]], ASPECT), 0.0026, 0.0012)
    fleck = noise(rng, w, h, 200, 200)
    stitches = np.cos(2 * np.pi * u * 128) * np.cos(2 * np.pi * v * 128)
    # Pilling where the arms rub the sides, and a stretched, dull hem and cuffs.
    rub = np.maximum(bump(u, 0.0, 0.07), np.maximum(bump(u, 0.5, 0.07), bump(u, 1.0, 0.07))) * smooth(0.12, 0.2, v)
    pills = np.clip(noise(rng, w, h, 130, 100) - 0.55, 0, 1) * 2
    z += 0.0010 * pills * rub
    tone = worn(rng, w, h, 0.075) * (1 - 0.07 * ends) * (1 + 0.10 * pills * rub)
    cloth("knit", z, TOP_W, TOP_H, 0.40, tone * (1 + 0.028 * fleck * (1 - ends) + 0.012 * stitches))


# The jacket's opening: figure.py's JACKET shows the shirt behind it above the button.
LAPEL_LOW = 0.500


def jacket(rng: np.random.Generator) -> None:
    w = h = 512
    u, v = coords(w, h)
    z = top_folds(rng, w, h, 0.0030)
    tone = np.ones_like(u)
    for side in (-1, 1):

        def at(du: float, y: float, side: int = side) -> tuple[float, float]:
            return 0.25 + side * du, y

        # Lapel: from the button up to the notch, the collar above it.
        lapel = [
            at(0.004, LAPEL_LOW),
            at(0.108, 0.800),
            at(0.138, 0.842),
            at(0.100, 0.866),
            at(0.080, 1.0),
            at(0.055, 1.0),
        ]
        z += 0.0016 * blur(inside(u, v, lapel), 1.0)
        z += groove(line(u, v, lapel[:5], ASPECT), 0.0030, 0.0022)
        tone *= 1 - 0.20 * bump(line(u, v, lapel[:4], ASPECT), 0.0, 0.0035)
        # Flap pockets.
        flap = [at(0.098, 0.335), at(0.200, 0.330), at(0.200, 0.290), at(0.098, 0.295)]
        z += 0.0011 * blur(inside(u, v, flap), 1.0)
        z += groove(line(u, v, [*flap, flap[0]], ASPECT), 0.0024, 0.0018)
        # Darts under the breast.
        z += groove(line(u, v, [at(0.105, 0.34), at(0.098, 0.62)], ASPECT), 0.0022, 0.0009)
    # The closed edge below the button, the button, the breast pocket's welt.
    below = 1 - smooth(LAPEL_LOW, LAPEL_LOW + 0.005, v)
    edge = 0.25 + 0.012 + 0.05 * (1 - smooth(0.125, 0.30, v)) ** 2
    z += groove((u - edge) * ASPECT, 0.0028, 0.0024) * below * smooth(0.12, 0.13, v)
    d = np.hypot((u - 0.25) * TOP_W, (v - 0.485) * TOP_H)
    z += 0.0024 * (1 - smooth(0.0085, 0.0105, d))
    tone *= 1 - 0.35 * bump(d, 0.0105, 0.0020)
    welt = [(0.355, 0.755), (0.425, 0.765), (0.425, 0.745), (0.355, 0.735)]
    z += 0.0010 * blur(inside(u, v, welt), 0.8) + groove(line(u, v, [*welt, welt[0]], ASPECT), 0.0020, 0.0014)
    # The back's middle seam, and the vent under it.
    vent = 1 - smooth(0.27, 0.28, v)
    z += groove((u - 0.75) * ASPECT, 0.0024, 0.0010 + 0.0016 * vent) * smooth(0.12, 0.13, v)
    for seam in (0.0, 0.5, 1.0):
        z += groove((u - seam) * ASPECT, 0.0024, 0.0010) * smooth(0.12, 0.13, v)
    # Four buttons at each cuff would be smaller than a texel: a seam says as much.
    z += groove(v - 0.010, 0.0011, 0.0010)
    twill = np.cos(2 * np.pi * (u * 128 + v * 128))
    cloth("jacket", z, TOP_W, TOP_H, 0.42, tone * worn(rng, w, h, 0.045) * (1 + 0.016 * twill))


def shirtfront(rng: np.random.Generator) -> None:
    """What shows in a jacket's opening: u across it, v up it; a white shirt, its collar and a tie."""
    w, h = 128, 256
    u, v = coords(w, h)
    x = np.abs(u - 0.5)
    rgb = np.ones((h, w, 3)) * np.array([0.93, 0.94, 0.95])
    crease = folds(rng, w, h, 3, 5, 0.3, 0.08) * 0.05
    rgb *= (1 - crease - 0.20 * smooth(0.28, 0.5, x))[:, :, None]
    # The tie: a knot, then widening down.
    half = np.where(v > 0.80, 0.062 + 0.10 * (v - 0.80), 0.050 + 0.085 * (0.80 - v))
    tie = (1 - smooth(-0.008, 0.008, x - half)) * (1 - smooth(0.90, 0.915, v))
    stripe = 0.5 + 0.5 * np.sign(np.sin(2 * np.pi * (u * 3.2 + v * 9)))
    colour = np.array([0.075, 0.11, 0.22]) * (0.85 + 0.55 * stripe[:, :, None])
    colour = colour * (1 - 0.45 * smooth(0.5, 1.0, x / half))[:, :, None]
    colour = colour * (1 - 0.6 * bump(v, 0.80, 0.012))[:, :, None]
    rgb = rgb * (1 - tie[:, :, None]) + colour * tie[:, :, None]
    # The collar's points either side of the knot.
    for side in (-1, 1):
        points = [
            (0.5 + side * 0.02, 0.93),
            (0.5 + side * 0.20, 0.72),
            (0.5 + side * 0.44, 0.93),
            (0.5 + side * 0.36, 1.01),
        ]
        a = blur(inside(u, v, points), 0.7)[:, :, None]
        rgb = rgb * (1 - 0.35 * blur(inside(u, v - 0.012, points), 2.5)[:, :, None] * (1 - a))
        rgb = rgb * (1 - a) + np.array([0.98, 0.985, 0.99]) * a
    picture("shirtfront.jpg", rgb)


LEG_W, LEG_H = 0.46, 0.90


def pants(rng: np.random.Generator) -> None:
    w, h = 512, 512
    u, v = coords(w, h)
    aspect = LEG_W / LEG_H
    # v: 0 the hem, 0.418 the knee, 0.88 the hip; the seat above.
    knee, hem, hip = bump(v, 0.418, 0.075), 1 - smooth(0.0, 0.16, v), bump(v, 0.84, 0.08)
    z = 0.0048 * folds(rng, w, h, 3, 17, 0.25, 0.10) * (0.10 + 0.9 * knee + 0.55 * hip)
    z += 0.0056 * folds(rng, w, h, 3, 24, 0.15, 0.08) * hem
    z += 0.0020 * noise(rng, w, h, 4, 6)
    # A pressed crease down the front and back; the outer and inner seams.
    for at in (0.25, 0.75):
        z += 0.0016 * bump((u - at) * LEG_W, 0.0, 0.006)
    for at in (0.0, 0.5, 1.0):
        z += groove((u - at) * aspect, 0.0022, 0.0011)
    z += groove(v - 0.030, 0.0022, 0.0009) + groove(v - 0.965, 0.0026, 0.0014)
    twill = np.cos(2 * np.pi * (u * 128 + v * 160))
    # Faded over the knee and the seat, whiskers at the hip, the hem scuffed and dirty.
    front, back = bump(u, 0.25, 0.10), bump(u, 0.75, 0.12)
    fade = 0.11 * front * bump(v, 0.44, 0.11) + 0.07 * front * bump(v, 0.70, 0.12) + 0.08 * back * bump(v, 0.92, 0.09)
    fade += 0.04 * folds(rng, w, h, 3, 30, 0.9, 0.06) * front * bump(v, 0.82, 0.05)
    dirt = (1 - smooth(0.0, 0.10, v)) * (0.6 + 0.5 * noise(rng, w, h, 14, 40))
    tone = (0.93 + fade) * worn(rng, w, h, 0.06) * (1 - 0.22 * np.clip(dirt, 0, 1))
    tone *= 1 + 0.018 * twill + 0.012 * noise(rng, w, h, 60, 60)
    cloth("pants", z, LEG_W, LEG_H, 0.42, tone)


# ---------------------------------------------------------------- skin and hair

# As figure.py: the picture spans ±FACE_HALF across and FACE_Y up, seen straight on.
FACE_HALF = 0.086
FACE_Y = (1.515, 1.770)
MOUTH, NOSE, EYES, BROWS = 1.570, 1.594, 1.641, 1.664


def face(rng: np.random.Generator) -> None:
    n = 1024
    u, v = coords(n, n)
    x = (u - 0.5) * 2 * FACE_HALF
    y = FACE_Y[0] + v * (FACE_Y[1] - FACE_Y[0])
    ax = np.abs(x)
    rgb = np.ones((n, n, 3)) * 0.95

    def shade(mask: Field, colour: tuple[float, float, float]) -> None:
        """Multiplies toward a colour (of the skin's) where the mask is 1."""
        nonlocal rgb
        rgb = rgb * (1 - mask[:, :, None] * (1 - np.array(colour)))

    def cover(mask: Field, colour: tuple[float, float, float]) -> None:
        nonlocal rgb
        rgb = rgb * (1 - mask[:, :, None]) + np.array(colour) * mask[:, :, None]

    # The forehead's plain part stays plain: hands and neck take their skin from it.
    low = 1 - smooth(1.700, 1.712, y)
    shade(0.36 * bump(ax, 0.040, 0.020) * bump(y, 1.614, 0.019) * low, (1.0, 0.82, 0.78))
    shade(0.50 * bump(ax, 0.0, 0.012) * bump(y, NOSE + 0.004, 0.009), (1.0, 0.82, 0.78))
    shade(0.55 * bump(ax, 0.030, 0.017) * bump(y, EYES + 0.003, 0.011), (0.86, 0.74, 0.70))
    shade(0.50 * bump(ax, 0.013, 0.0045) * bump(y, 1.612, 0.022), (0.90, 0.80, 0.76))
    shade(0.75 * bump(ax, 0.0, 0.016) * bump(y, NOSE - 0.0055, 0.0045), (0.80, 0.64, 0.60))
    shade(0.55 * bump(ax, 0.0, 0.018) * bump(y, 1.5555, 0.0042), (0.86, 0.74, 0.70))
    shade(0.55 * (1 - smooth(1.527, 1.540, y)), (0.84, 0.72, 0.68))
    shade(0.10 * smooth(0.054, 0.078, ax) * low, (0.90, 0.80, 0.76))
    # Nostrils.
    d = np.hypot((ax - 0.0062) / 1.5, y - (NOSE - 0.0035))
    shade(0.8 * (1 - smooth(0.0010, 0.0026, d)), (0.42, 0.28, 0.25))
    # Lips: the upper darker and bowed, the lower fuller, the line between them.
    reach = np.clip(1 - (ax / 0.0212) ** 2, 0, 1)
    line_y = MOUTH + 0.0006 * np.cos(ax / 0.0212 * np.pi) + 0.0010 * smooth(0.012, 0.0212, ax)
    upper = line_y + 0.0056 * reach**0.8 - 0.0011 * bump(ax, 0.0, 0.0035)
    lower = line_y - 0.0074 * reach**0.7
    soft = 0.0009
    shade(0.80 * smooth(-soft, soft, upper - y) * smooth(-soft, soft, y - line_y) * (reach > 0), (0.86, 0.56, 0.54))
    shade(0.66 * smooth(-soft, soft, line_y - y) * smooth(-soft, soft, y - lower) * (reach > 0), (0.95, 0.64, 0.62))
    shade(0.85 * bump(y, line_y, 0.0010) * (1 - smooth(0.020, 0.0245, ax)), (0.42, 0.24, 0.22))
    # Eyes: a narrow almond, its lid heavier outside; the white, a dark iris and one light in it.
    ex = ax - 0.0312
    span = np.clip(1 - (ex / 0.0142) ** 2, 0, 1)
    tilt = 0.09 * ex
    lid = EYES + tilt + 0.0056 * span**0.62
    under = EYES + tilt - 0.0038 * span**0.75
    fine = 0.0005
    opening = smooth(-fine, fine, lid - y) * smooth(-fine, fine, y - under) * (span > 0)
    cover(opening, (0.90, 0.90, 0.90))
    r = np.hypot(ex + 0.0004, y - (EYES + 0.0010))
    cover(opening * (1 - smooth(0.0051, 0.0057, r)), (0.15, 0.095, 0.075))
    cover(opening * (1 - smooth(0.0022, 0.0027, r)), (0.03, 0.025, 0.025))
    gleam = np.hypot(x - np.sign(x) * 0.0312 - 0.0019, y - (EYES + 0.0030))
    cover(opening * (1 - smooth(0.0007, 0.0013, gleam)), (0.95, 0.95, 0.95))
    shade(opening * 0.55 * smooth(0.0035, 0.0, lid - y), (0.45, 0.42, 0.42))
    near = 1 - smooth(0.0140, 0.0162, np.abs(ex))
    cover(0.92 * bump(y, lid + 0.0003, 0.00100 + 0.0004 * smooth(0.0, 0.012, ex)) * near, (0.10, 0.075, 0.07))
    shade(0.55 * bump(y, under - 0.0002, 0.0007) * near, (0.50, 0.38, 0.35))
    shade(0.55 * bump(y, lid + 0.0030, 0.0008) * near, (0.62, 0.48, 0.44))
    # Brows: hairs along a low arch, thinning outward.
    bx = ax - 0.0320
    arch = BROWS + 0.0018 - 0.0030 * (bx / 0.019) ** 2 + 0.05 * bx
    thick = 0.0034 * (1 - 0.55 * smooth(-0.004, 0.020, bx))
    hairs = 0.78 + 0.22 * noise(rng, n, n, 260, 120)
    brow = (1 - smooth(0.6 * thick, 1.25 * thick, np.abs(y - arch))) * (1 - smooth(0.0165, 0.0205, np.abs(bx)))
    cover(0.80 * brow * hairs, (0.13, 0.10, 0.09))
    # Skin is never one flat tone.
    rgb *= (1 + 0.010 * noise(rng, n, n, 24, 24) + 0.008 * noise(rng, n, n, 120, 120))[:, :, None]
    small = np.clip(rgb, 0, 1).reshape(n // 2, 2, n // 2, 2, 3).mean((1, 3))
    picture("face.jpg", small)


def hair(rng: np.random.Generator) -> None:
    """Strands along v, repeating both ways: locks, strands in them, and the light across them."""
    w = h = 256
    u, v = coords(w, h)
    # Bends the strands along v without breaking the repeat.
    bent = u + 0.010 * np.sin(2 * np.pi * v) + 0.005 * np.sin(4 * np.pi * v + 1.3)
    out = np.zeros_like(u)
    for cells, weight in ((9, 0.30), (24, 0.30), (64, 0.28), (128, 0.20)):
        row = rng.uniform(-1, 1, cells)
        at = (bent % 1) * cells
        i = np.floor(at).astype(int)
        t = at - i
        t = t * t * (3 - 2 * t)
        out += weight * (row[i % cells] * (1 - t) + row[(i + 1) % cells] * t)
    light = 0.74 + 0.30 * out + 0.07 * np.sin(2 * np.pi * v)
    picture("hair.jpg", light)


def shoes(rng: np.random.Generator) -> None:
    """A lace-up from the sole (v = 0) to the ankle, heel at u = 0.5, toe at 0; tinted per person."""
    w, h = 256, 128
    u, v = coords(w, h)
    toe = np.minimum(u, 1 - u)
    light = np.ones_like(u) * 0.90
    sole = 1 - smooth(0.27, 0.29, v)
    light = light * (1 - sole) + 0.62 * sole
    light *= 1 - 0.45 * bump(v, 0.285, 0.020)  # the welt
    light *= 1 - 0.25 * bump(v, 0.10, 0.02)
    light *= 1 - 0.30 * bump(toe - 0.055 - 0.10 * (v - 0.3), 0.0, 0.006) * smooth(0.30, 0.34, v)  # toe cap
    light *= 1 - 0.28 * bump(np.abs(u - 0.5) - 0.13 + 0.05 * v, 0.0, 0.006) * smooth(0.30, 0.34, v)  # heel
    eyelets = 0.5 + 0.5 * np.cos(2 * np.pi * v * 14)
    light *= 1 - 0.42 * bump(toe, 0.0, 0.045) * smooth(0.60, 0.68, v) * eyelets  # laces
    light *= 1 - 0.50 * smooth(0.93, 1.0, v)
    light *= 1 + 0.03 * noise(rng, w, h, 60, 40)
    # Creased across the ball of the foot, scuffed at the toe and the heel, the sole dirty.
    crease = np.maximum(bump(toe, 0.115, 0.007), 0.8 * bump(toe, 0.145, 0.006)) * bump(v, 0.55, 0.16)
    scuff = np.clip(noise(rng, w, h, 80, 26) - 0.25, 0, 1) * np.maximum(bump(toe, 0.0, 0.10), bump(toe, 0.5, 0.06))
    dirt = np.clip(0.5 + noise(rng, w, h, 18, 6), 0, 1)
    light *= 1 - 0.30 * crease - 0.38 * scuff * bump(v, 0.36, 0.12) - 0.30 * dirt * (1 - smooth(0.12, 0.42, v))
    picture("shoes.jpg", light)


BAG_W, BAG_H = 0.80, 0.50


def bag(rng: np.random.Generator) -> None:
    """A nylon day pack: its front's middle at u = 0.5 (rounded_box starts at the person's side), zips
    across it, a webbing strip below v = 0.1 for the straps."""
    w = h = 256
    u, v = coords(w, h)
    aspect = BAG_W / BAG_H
    z = 0.0030 * folds(rng, w, h, 4, 5, 0.3, 0.12) + 0.0015 * noise(rng, w, h, 6, 6)
    tone = np.ones_like(u)
    arch = 0.86 - 1.1 * (u - 0.5) ** 2
    for d in (np.abs(v - arch), np.abs(v - 0.455) + 0.2 * (np.abs(u - 0.5) > 0.21)):
        z += 0.0014 * bump(d, 0.0, 0.010) + groove(d, 0.0035, 0.0022)
        tone *= 1 - 0.45 * bump(d, 0.0, 0.006)
    for at in (0.30, 0.70):
        z += groove((u - at) * aspect, 0.004, 0.0016)
    strap = 1 - smooth(0.095, 0.105, v)
    z = z * (1 - strap) + strap * 0.0006 * np.cos(2 * np.pi * v * 64)
    tone *= 1 + 0.03 * np.cos(2 * np.pi * u * 64) * np.cos(2 * np.pi * v * 64)
    # Rubbed pale at the corners and the bottom, with a few scratches.
    rub = (1 - smooth(0.12, 0.24, v)) * smooth(0.105, 0.12, v) * np.clip(0.4 + noise(rng, w, h, 22, 22), 0, 1)
    scratch = np.clip(folds(rng, w, h, 9, 9, 1.2, 0.05) - 0.80, 0, 1) * 5
    tone = 0.86 * tone * worn(rng, w, h, 0.09) + 0.30 * rub + 0.05 * scratch
    cloth("bag", z, BAG_W, BAG_H, 0.45, tone)


MAKERS = (shirt, knit, jacket, shirtfront, pants, face, hair, shoes, bag)


def main() -> None:
    for i, make in enumerate(MAKERS):
        make(np.random.default_rng(SEED + i))
    if len(sys.argv) > 1:
        files = sorted(OUT.glob("*.jpg"))
        tile = 384
        sheet = Image.new("RGB", (tile * 4, tile * -(-len(files) // 4)), "gray")
        for i, f in enumerate(files):
            im = Image.open(f)
            im.thumbnail((tile, tile))
            sheet.paste(im, (i % 4 * tile, i // 4 * tile))
        sheet.save(sys.argv[1])
    for f in sorted(OUT.glob("*.jpg")):
        print(f"{f.name}\t{f.stat().st_size}")


if __name__ == "__main__":
    main()
