# /// script
# requires-python = ">=3.11"
# dependencies = [
#     "pillow>=10.0.0",
#     "numpy>=1.26.0",
# ]
# [tool.uv]
# exclude-newer = "2026-10-03T00:00:00Z"
# ///
"""Pictures for the police officers on foot and the motorcycle officer (scripts/blender/police.py,
police_bike.py; the layouts are figure.py's).

    uv run scripts/textures/police_textures.py [contact-sheet.png]

Writes assets/police/textures/:
  uniform.jpg, uniform_normal.jpg     the 活動服, white based: the model multiplies it by the cloth's
                                      colour, so 冬/合 (紺) and 夏服 (水色) share it
  kit.jpg                             a 4 × 4 atlas in full colour: leather, metal, insignia, cap, radio
  vest.jpg, vest_normal.jpg           the fluorescent mesh of the 夜光チョッキ
  rider_jacket.jpg, …_normal.jpg      the 乗車服's jacket with the pale vest and the white belt
  rider_breeches.jpg, …_normal.jpg    its breeches with the yellow side stripe (側章)
  boots.jpg                           long riding boots
  helmet.jpg                          the white helmet's shell

Everything has been worn for a while: cloth faded and rumpled where it bends, leather creased and
scuffed at its edges, metal scratched and dull, the helmet with stone chips and road film.
No emblem, wordmark or lettering: the cap badge and the sleeve patch are plain shapes, so the figure
reads as a Japanese police officer without the 旭日章 or any organisation's name. Fixed seed.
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
    fbm,
    folds,
    grime,
    groove,
    inside,
    line,
    mixed,
    noise,
    normal_map,
    patches,
    scratches,
    shading,
    smooth,
    to_image,
    top_folds,
    worn,
    write,
)
from PIL import Image

SEED = 1948
OUT = Path(__file__).resolve().parent.parent.parent / "assets" / "police" / "textures"
LEG_W, LEG_H = 0.46, 0.90  # as human_textures.py's trousers

ROYAL_BLUE = np.array([0.105, 0.250, 0.500])
VEST_BLUE = np.array([0.600, 0.685, 0.765])
SILVER = np.array([0.74, 0.76, 0.79])


def picture(name: str, rgb: Field) -> None:
    write(OUT / name, to_image(rgb))


def flat(w: int, h: int, colour) -> Field:
    return np.ones((h, w, 1)) * np.asarray(colour, dtype=float)


def frame(u: Field, v: Field, u0: float, v0: float, u1: float, v1: float) -> list[tuple[float, float]]:
    return [(u0, v0), (u1, v0), (u1, v1), (u0, v1), (u0, v0)]


# ---------------------------------------------------------------- the officer on foot

UNIFORM_LOW, UNIFORM_HIGH = 0.880, 1.492  # figure.py's UNIFORM


def uniform_v(y: float) -> float:
    return 0.125 + 0.875 * (y - UNIFORM_LOW) / (UNIFORM_HIGH - UNIFORM_LOW)


def uniform(rng: np.random.Generator) -> None:
    w = h = 512
    u, v = coords(w, h)
    z = top_folds(rng, w, h, 0.0044)
    tone = np.ones_like(u)
    body = smooth(0.125, 0.13, v)
    band = smooth(uniform_v(0.928), uniform_v(0.931), v) * (1 - smooth(uniform_v(0.964), uniform_v(0.967), v))
    # The hem belt: flat at the front, gathered by elastic across the back.
    back = smooth(0.52, 0.56, u) * (1 - smooth(0.94, 0.98, u))
    z = z * (1 - 0.7 * band) + band * back * 0.0016 * np.cos(2 * np.pi * u * 74)
    for y in (0.930, 0.966):
        z += groove(v - uniform_v(y), 0.0030, 0.0016)
    # The front: a placket with four buttons up to the open collar, the collar's fall either side.
    front = np.abs(u - 0.25) * TOP_W
    top = uniform_v(1.315)
    placket = (1 - smooth(top, top + 0.01, v)) * smooth(uniform_v(0.966), uniform_v(0.970), v)
    z += placket * (0.0008 * (1 - smooth(0.014, 0.016, front)) + groove(front - 0.0170, 0.0020, 0.0012))
    buttons = [(0.25, y) for y in np.linspace(uniform_v(0.995), top - 0.02, 4)]
    for side in (-1, 1):
        fall = [
            (0.25 + side * 0.004, top),
            (0.25 + side * 0.100, uniform_v(1.400)),
            (0.25 + side * 0.125, uniform_v(1.440)),
            (0.25 + side * 0.070, 1.0),
            (0.25 + side * 0.045, 1.0),
        ]
        z += 0.0015 * blur(inside(u, v, fall), 1.0) + groove(line(u, v, fall[:4], ASPECT), 0.0030, 0.0024)
        tone *= 1 - 0.22 * bump(line(u, v, fall[:4], ASPECT), 0.0, 0.0035)
        # A patch pocket with a pleat and a buttoned flap on each breast.
        x0, x1 = 0.25 + side * 0.055, 0.25 + side * 0.155
        low, high, flap = uniform_v(1.125), uniform_v(1.255), uniform_v(1.215)
        pocket = frame(u, v, min(x0, x1), low, max(x0, x1), high)
        z += 0.0009 * blur(inside(u, v, pocket[:-1]), 1) + groove(line(u, v, pocket, ASPECT), 0.0024, 0.0015)
        cover = frame(u, v, min(x0, x1) - 0.004, flap, max(x0, x1) + 0.004, high)
        z += 0.0010 * blur(inside(u, v, cover[:-1]), 1) + groove(line(u, v, cover, ASPECT), 0.0024, 0.0018)
        middle = (x0 + x1) / 2
        z += groove((u - middle) * ASPECT, 0.0030, 0.0014) * inside(u, v, pocket[:-1]) * (1 - inside(u, v, cover[:-1]))
        buttons.append((middle, (flap + high) / 2))
    for bu, bv in buttons:
        d = np.hypot((u - bu) * TOP_W, (v - bv) * TOP_H)
        z += 0.0018 * (1 - smooth(0.0055, 0.0075, d))
        tone *= 1 - 0.45 * (1 - smooth(0.0060, 0.0080, d)) + 0.25 * bump(d, 0.0, 0.0025)
    # Yoke and middle seam of the back, side seams, the cuff.
    z += groove(v - uniform_v(1.365), 0.0028, 0.0014) * smooth(0.49, 0.51, u)
    z += groove((u - 0.75) * ASPECT, 0.0022, 0.0009) * body
    for seam in (0.0, 0.5, 1.0):
        z += groove((u - seam) * ASPECT, 0.0022, 0.0010) * body
    z += groove(v - 0.0125, 0.0012, 0.0014)
    twill = np.cos(2 * np.pi * (u * 128 + v * 128))
    # Shiny and pale where the belt, the seat and the elbows rub, dark where hands go.
    tone *= 1 + 0.10 * bump(v, 0.050, 0.010) * np.clip(0.5 + noise(rng, w, h, 8, 60), 0, 1)
    tone *= 1 - 0.10 * bump(v, uniform_v(1.215), 0.02) - 0.12 * (1 - smooth(0.0, 0.012, v))
    tone *= worn(rng, w, h, 0.075) * (1 + 0.016 * twill + 0.012 * noise(rng, w, h, 170, 170))
    picture("uniform.jpg", shading(z, 0.42) * tone)
    write(OUT / "uniform_normal.jpg", normal_map(z, TOP_W, TOP_H))


CELL = 128


def disc(u: Field, v: Field, cx: float, cy: float, rx: float, ry: float) -> Field:
    return np.hypot((u - cx) / rx, (v - cy) / ry)


def kit(rng: np.random.Generator) -> None:
    """The atlas (scripts/blender/police.py's CELLS, row by row from the top left)."""
    n = CELL
    u, v = coords(n, n)
    edge = np.minimum(np.minimum(u, 1 - u), np.minimum(v, 1 - v))
    grain = 1 + 0.05 * noise(rng, n, n, 60, 60)
    cells = []

    def leather(colour, scuff: float, crease: float) -> Field:
        rgb = flat(n, n, colour) * grain[:, :, None]
        wrinkle = folds(rng, n, n, 5, 7, 0.6, 0.2)
        rgb = rgb * (1 - crease * wrinkle)[:, :, None]
        rub = (1 - smooth(0.0, 0.16, edge)) * np.clip(0.45 + fbm(rng, n, n, 9, 9), 0, 1)
        marks = np.maximum(rub, scratches(rng, n, n, 26, (0.08, 0.35), 0.4, 0.9))
        return mixed(rgb, (0.34, 0.31, 0.28), scuff * marks)

    def metal(colour, brush: float) -> Field:
        light = 0.80 + 0.25 * np.sin(np.pi * u) + brush * noise(rng, n, n, 3, 60)
        rgb = flat(n, n, colour) * light[:, :, None]
        dull = np.clip(0.35 + 0.6 * fbm(rng, n, n, 4, 4), 0, 1)
        rgb = mixed(rgb, np.asarray(colour) * 0.55, 0.35 * dull)
        return mixed(rgb, np.minimum(1, np.asarray(colour) * 1.35), 0.6 * scratches(rng, n, n, 40, (0.05, 0.4)))

    gold = (0.70, 0.53, 0.18)
    cells.append(leather((0.090, 0.085, 0.080), 0.50, 0.35))  # leather
    cells.append(metal(tuple(SILVER), 0.05))  # silver
    cells.append(metal(gold, 0.04))  # gold
    cells.append(metal((0.70, 0.72, 0.74), 0.03))  # idbadge
    felt = flat(n, n, (0.115, 0.145, 0.235)) * (grain * worn(rng, n, n, 0.12))[:, :, None]
    lint = 0.10 * patches(fbm(rng, n, n, 40, 40, 2), 0.03, 0.05)
    cells.append(mixed(felt, (0.42, 0.44, 0.48), lint))  # capnavy
    cells.append(flat(n, n, (0.085, 0.085, 0.092)) * (1 + 0.35 * np.cos(2 * np.pi * v * 16))[:, :, None])  # capband
    gloss = flat(n, n, (0.040, 0.040, 0.045)) * (1 + 0.25 * fbm(rng, n, n, 3, 3))[:, :, None]
    cells.append(mixed(gloss, (0.30, 0.30, 0.31), 0.45 * scratches(rng, n, n, 45, (0.05, 0.3), 0.0, 1.2)))  # glossblack
    white = flat(n, n, (0.93, 0.93, 0.91)) * worn(rng, n, n, 0.07)[:, :, None]
    cells.append(mixed(white, (0.62, 0.60, 0.54), 0.30 * grime(rng, n, n, 0.35)))  # white
    # Spare (the shirt and tie have their own picture): the radio's cord clip, plain rubber.
    cells.append(leather((0.11, 0.11, 0.12), 0.2, 0.1))
    # The cap badge: an oval ring round a raised middle on black felt, deliberately not the 旭日章.
    badge = flat(n, n, (0.060, 0.060, 0.068))
    d = disc(u, v, 0.5, 0.5, 0.36, 0.42)
    shine = (0.70 + 0.5 * smooth(-0.5, 0.6, (v - 0.5) - (u - 0.5)))[:, :, None]
    badge = mixed(badge, np.asarray(gold) * shine, 1 - smooth(0.96, 1.0, d))
    badge = mixed(badge, np.asarray(gold) * 0.42, bump(d, 0.72, 0.09))
    badge = mixed(badge, np.minimum(1, np.asarray(gold) * 1.35 * shine), 1 - smooth(0.36, 0.44, d))
    cells.append(badge)
    # The sleeve patch: a navy field in a gold border.
    patch = flat(n, n, (0.085, 0.115, 0.205)) * grain[:, :, None]
    rim = np.maximum(bump(edge, 0.07, 0.022), bump(v, 0.62, 0.018) * (edge > 0.09))
    thread = 0.8 + 0.2 * np.cos(2 * np.pi * (u + v) * 32)
    cells.append(mixed(patch, np.asarray(gold)[None, None, :] * thread[:, :, None], np.clip(rim * 1.2, 0, 1)))
    rank = metal((0.72, 0.73, 0.75), 0.03)
    rank = mixed(rank, (0.150, 0.185, 0.300), bump(v, 0.5, 0.16) > 0.45)
    cells.append(mixed(rank, gold, ((np.abs(u - 0.5) < 0.10) & (np.abs(v - 0.5) < 0.30)).astype(float)))
    radio = flat(n, n, (0.120, 0.122, 0.130)) * grain[:, :, None]
    slots = ((np.abs(v - 0.62) < 0.24) & (np.abs(u - 0.5) < 0.32)) * smooth(0.2, 0.5, np.cos(2 * np.pi * v * 13))
    radio = mixed(mixed(radio, (0.03, 0.03, 0.03), slots), (0.24, 0.245, 0.26), (disc(u, v, 0.5, 0.2, 0.18, 0.08) < 1))
    cells.append(mixed(radio, (0.40, 0.40, 0.41), 0.5 * scratches(rng, n, n, 18, (0.05, 0.25)) + 0.3 * (edge < 0.03)))
    sole = leather((0.150, 0.150, 0.156), 0.2, 0.2)
    cells.append(mixed(sole, (0.34, 0.31, 0.27), 0.5 * grime(rng, n, n, 0.7)))
    twist = 1 + 0.4 * np.cos(2 * np.pi * (u * 8 + v * 8))
    cells.append(flat(n, n, (0.075, 0.075, 0.085)) * twist[:, :, None])  # cord
    cells.append(flat(n, n, (0.20, 0.17, 0.15)))
    rows = [np.concatenate(cells[r * 4 : r * 4 + 4], axis=1) for r in range(4)]
    picture("kit.jpg", np.concatenate(rows, axis=0))


def vest(rng: np.random.Generator) -> None:
    """Mesh, the front's zip at u = 0.25; bound edges, greyed where it has been worn and washed."""
    w, h = 512, 256
    u, v = coords(w, h)
    z = 0.0035 * folds(rng, w, h, 7, 3, 0.2, 0.10) + 0.0012 * noise(rng, w, h, 8, 5)
    holes = np.clip(np.sin(2 * np.pi * u * 128) * np.sin(2 * np.pi * v * 64), 0, 1)
    rgb = flat(w, h, (0.745, 0.900, 0.130)) * (shading(z, 0.35) - 0.10 * holes)[:, :, None]
    fade = np.clip(0.35 + 0.6 * fbm(rng, w, h, 5, 3), 0, 1)
    rgb = mixed(rgb, (0.83, 0.90, 0.42), 0.35 * fade)
    stain = 0.20 * patches(fbm(rng, w, h, 5, 3), 0.12, 0.30) + 0.25 * grime(rng, w, h, 0.4)
    rgb = mixed(rgb, (0.36, 0.38, 0.22), stain)
    zip_line = np.abs(u - 0.25)
    rgb = mixed(rgb, (0.22, 0.25, 0.12), 1 - smooth(0.004, 0.006, zip_line))
    for at in (0.0, 0.5, 1.0):
        rgb = mixed(rgb, (0.42, 0.52, 0.10), 0.7 * bump(u - at, 0.0, 0.004))
    rgb = mixed(rgb, (0.46, 0.56, 0.12), np.maximum(1 - smooth(0.02, 0.03, v), smooth(0.97, 0.98, v)))
    picture("vest.jpg", rgb)
    write(OUT / "vest_normal.jpg", normal_map(z, 1.02, 0.36))


# ---------------------------------------------------------------- the motorcycle officer

RIDING_LOW, RIDING_HIGH = 0.835, 1.505  # figure.py's RIDING


def riding_v(y: float) -> float:
    return 0.125 + 0.875 * (y - RIDING_LOW) / (RIDING_HIGH - RIDING_LOW)


def rider_jacket(rng: np.random.Generator) -> None:
    w = h = 512
    u, v = coords(w, h)
    z = top_folds(rng, w, h, 0.0046)
    twill = 1 + 0.03 * np.cos(2 * np.pi * (u * 128 + v * 128))
    rgb = ROYAL_BLUE * np.ones((h, w, 1))
    low, high = riding_v(1.000), riding_v(1.455)
    shell = np.zeros_like(u)
    piping = np.zeros_like(u)
    for middle in (0.25, 0.75):
        pts = [
            (middle - 0.215, low),
            (middle + 0.215, low),
            (middle + 0.205, riding_v(1.24)),
            (middle + 0.145, riding_v(1.33)),
            (middle + 0.155, high),
            (middle - 0.155, high),
            (middle - 0.145, riding_v(1.33)),
            (middle - 0.205, riding_v(1.24)),
        ]
        shell = np.maximum(shell, inside(u, v, pts))
        piping = np.maximum(piping, 1 - smooth(0.0055, 0.0075, line(u, v, [*pts, pts[0]], ASPECT)))
    # The vest is quilted over its pads: it stands off the jacket and creases less.
    z = z * (1 - 0.55 * shell) + 0.0030 * blur(shell, 1.5) + 0.0010 * piping
    for y in (1.10, 1.22):
        z += groove(v - riding_v(y), 0.0030, 0.0016) * shell
    rgb = mixed(rgb, VEST_BLUE, shell)
    rgb = mixed(rgb, (0.93, 0.95, 0.97), piping)
    zip_line = np.abs(u - 0.25) * TOP_W
    rgb = mixed(rgb, (0.20, 0.21, 0.24), (1 - smooth(0.004, 0.006, zip_line)) * (v > low) * (v < high))
    # A plate on the left breast, pouches on the right.
    plate = frame(u, v, 0.325, riding_v(1.300), 0.385, riding_v(1.320))
    rgb = mixed(rgb, SILVER, inside(u, v, plate[:-1]))
    pouch = frame(u, v, 0.115, riding_v(1.115), 0.195, riding_v(1.200))
    z += 0.0040 * blur(inside(u, v, pouch[:-1]), 1.2) + groove(line(u, v, pouch, ASPECT), 0.003, 0.0020)
    # The white belt with its buckle.
    belt = smooth(riding_v(0.934), riding_v(0.937), v) * (1 - smooth(riding_v(0.973), riding_v(0.976), v))
    z = z * (1 - 0.8 * belt) + 0.0030 * blur(belt, 1.0)
    rgb = mixed(rgb, (0.92, 0.92, 0.90), belt)
    buckle = frame(u, v, 0.226, riding_v(0.932), 0.274, riding_v(0.978))
    rgb = mixed(rgb, SILVER * 0.9, inside(u, v, buckle[:-1]))
    rgb = mixed(rgb, (0.30, 0.31, 0.33), bump(line(u, v, buckle, ASPECT), 0.0, 0.004))
    z += groove(v - 0.0125, 0.0012, 0.0014)
    # Exhaust and road dirt on the pale parts, sun on the shoulders, the cuffs rubbed.
    rgb = rgb * (shading(z, 0.42) * worn(rng, w, h, 0.09) * twill)[:, :, None]
    dirt = np.clip(0.25 + 0.7 * fbm(rng, w, h, 7, 7), 0, 1)
    rgb = mixed(rgb, (0.33, 0.33, 0.32), 0.20 * dirt * np.maximum(shell, belt) + 0.45 * piping * dirt)
    faded = np.clip(0.4 + 0.7 * fbm(rng, w, h, 6, 9), 0, 1) * (1 - shell) * (1 - belt)
    rgb = mixed(rgb, (0.32, 0.43, 0.62), 0.22 * faded)
    picture("rider_jacket.jpg", rgb)
    write(OUT / "rider_jacket_normal.jpg", normal_map(z, TOP_W, TOP_H))


def rider_breeches(rng: np.random.Generator) -> None:
    """The outer seam at u = 0 (figure.py's legs) with the yellow stripe on it; the seat above v 0.88."""
    w = h = 512
    u, v = coords(w, h)
    knee, hip = bump(v, 0.418, 0.075), bump(v, 0.84, 0.08)
    z = 0.0050 * folds(rng, w, h, 3, 17, 0.25, 0.10) * (0.15 + 0.9 * knee + 0.55 * hip)
    z += 0.0020 * noise(rng, w, h, 4, 6) + groove((u - 0.5) * LEG_W / LEG_H, 0.0022, 0.0011)
    side = np.minimum(u, 1 - u) * LEG_W
    stripe = 1 - smooth(0.0105, 0.0125, side)
    z += 0.0007 * stripe + groove(side - 0.013, 0.0018, 0.0010)
    twill = 1 + 0.03 * np.cos(2 * np.pi * (u * 128 + v * 160))
    rgb = mixed(ROYAL_BLUE * np.ones((h, w, 1)), (0.80, 0.62, 0.12), stripe)
    rgb = rgb * (shading(z, 0.42) * worn(rng, w, h, 0.08) * twill)[:, :, None]
    front = bump(u, 0.25, 0.12)
    rub = front * bump(v, 0.44, 0.10) + bump(u, 0.5, 0.14) * bump(v, 0.70, 0.16) + bump(v, 0.93, 0.06)
    rgb = mixed(rgb, (0.34, 0.45, 0.63), 0.30 * np.clip(rub, 0, 1) * np.clip(0.6 + fbm(rng, w, h, 9, 14), 0, 1))
    picture("rider_breeches.jpg", rgb)
    write(OUT / "rider_breeches_normal.jpg", normal_map(z, LEG_W, LEG_H))


def boots(rng: np.random.Generator) -> None:
    """Black leather: the foot below v 0.30 (toe at u = 0), the shaft above it, creased at the ankle,
    scuffed by the gear lever on the toe and by the engine on the inside."""
    w, h = 256, 256
    u, v = coords(w, h)
    toe = np.minimum(u, 1 - u)
    light = 1 + 0.10 * fbm(rng, w, h, 6, 6)
    ankle = bump(v, 0.40, 0.09)
    light *= 1 - 0.45 * folds(rng, w, h, 4, 14, 0.12, 0.08) * (0.15 + ankle + 0.4 * bump(v, 0.17, 0.05))
    light *= 1 - 0.5 * bump(v, 0.085, 0.012) - 0.4 * bump(v, 0.965, 0.008) - 0.3 * bump(np.abs(u - 0.5), 0.0, 0.006)
    rgb = flat(w, h, (0.095, 0.092, 0.092)) * light[:, :, None]
    rub = bump(toe, 0.0, 0.10) * bump(v, 0.17, 0.05) + 0.6 * bump(u, 0.25, 0.14) * bump(v, 0.62, 0.20)
    marks = np.clip(rub * (0.4 + fbm(rng, w, h, 24, 24, 3)), 0, 1)
    marks += 0.6 * scratches(rng, w, h, 60, (0.03, 0.2), 0.3, 0.8)
    rgb = mixed(rgb, (0.33, 0.31, 0.29), np.clip(0.55 * marks, 0, 1))
    rgb = mixed(rgb, (0.36, 0.33, 0.28), 0.65 * grime(rng, w, h, 0.22))
    picture("boots.jpg", rgb)


def helmet(rng: np.random.Generator) -> None:
    """The white shell seen as a map (u round it, front at 0.5; v from the rim to the crown)."""
    w, h = 512, 256
    u, v = coords(w, h)
    rgb = flat(w, h, (0.945, 0.945, 0.935)) * (1 + 0.012 * fbm(rng, w, h, 5, 4))[:, :, None]
    rgb = mixed(rgb, (0.58, 0.55, 0.49), 0.42 * grime(rng, w, h, 0.42))
    rgb = mixed(rgb, (0.50, 0.50, 0.49), 0.35 * scratches(rng, w, h, 70, (0.01, 0.10), 0.0, 1.4))
    front = bump(u, 0.5, 0.16)
    chips = patches(fbm(rng, w, h, 70, 35, 2), 0.005, 0.03) * np.clip(front + 0.2, 0, 1)
    rgb = mixed(rgb, (0.24, 0.24, 0.25), 0.65 * chips)
    rgb = mixed(rgb, (0.10, 0.10, 0.11), 1 - smooth(0.030, 0.040, v))  # the rubber rim
    picture("helmet.jpg", rgb)


MAKERS = (uniform, kit, vest, rider_jacket, rider_breeches, boots, helmet)


def main() -> None:
    for i, make in enumerate(MAKERS):
        make(np.random.default_rng(SEED + i))
    files = sorted(OUT.glob("*.jpg"))
    if len(sys.argv) > 1:
        tile = 384
        sheet = Image.new("RGB", (tile * 4, tile * -(-len(files) // 4)), "gray")
        for i, f in enumerate(files):
            im = Image.open(f)
            im.thumbnail((tile, tile))
            sheet.paste(im, (i % 4 * tile, i // 4 * tile))
        sheet.save(sys.argv[1])
    for f in files:
        print(f"{f.name}\t{f.stat().st_size}")


if __name__ == "__main__":
    main()
