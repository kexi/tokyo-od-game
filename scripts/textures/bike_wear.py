# /// script
# requires-python = ">=3.11"
# dependencies = [
#     "pillow>=10.0.0",
#     "numpy>=1.26.0",
#     "requests>=2.31.0",
# ]
# [tool.uv]
# exclude-newer = "2026-10-03T00:00:00Z"
# ///
"""The two-wheelers' surfaces in use: paint, engine, frame, seat, wheels, the rider's jacket and helmet.

    uv run scripts/textures/bike_wear.py

Writes the pictures of both motorcycles and the rider (assets/motorbike/textures), of the bicycles
(assets/bicycle/textures) and of the 白バイ's shells (assets/police_vehicles/textures/shirobai_skin*.jpg).
Wear sits where riding puts it: knees rub the tank, boots the tail, stones hit the front, a header blues at
the engine's end, brakes blacken the wheel. The places come from vehicle_layout.py, as the models' do.
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))

from fields import (  # noqa: E402
    Field,
    blur,
    bump,
    coords,
    fbm,
    folds,
    inside,
    line,
    mixed,
    noise,
    patches,
    runs,
    rusted,
    scratches,
    shading,
    smooth,
    specks,
    to_image,
    top_folds,
    worn,
    write,
)
from police_vehicle_textures import generate_shirobai_box_side, generate_shirobai_box_top  # noqa: E402
from police_wear import lettering  # noqa: E402
from vehicle_layout import (  # noqa: E402
    BICYCLE_CELLS,
    BICYCLE_SHEET,
    CELLS,
    PARTS,
    POLICE_BIKE,
    ROADSTER,
    WHEEL,
    WHEEL_CELLS,
    Layout,
)
from vehicle_wear import CHIP, FILM, View, chips, polar, ring_noise  # noqa: E402

ASSETS = Path(__file__).resolve().parents[2] / "assets"
OUT = ASSETS / "motorbike" / "textures"
MUD = (0.34, 0.30, 0.24)
OIL = (0.055, 0.045, 0.035)
Pictures = tuple[Field, Field, Field]  # colour, roughness, metalness


def packed(rough: Field, metal: Field) -> Image.Image:
    """glTF's roughness (G) and metalness (B)."""
    return to_image(np.stack((np.ones_like(rough), rough, metal), axis=2))


# ---------------------------------------------------------------- paint


def paint_view(rng: np.random.Generator, layout: Layout, name: str, police: bool) -> tuple[Field, Field]:
    """One view's colour (a multiplier of the paint's) and roughness."""
    view = View(layout, name)
    w, h, at = view.w, view.h, layout.extra
    rgb = np.ones((h, w, 3)) * (0.965 + 0.025 * fbm(rng, w, h, 4, 3, 3))[:, :, None]
    rough = 0.30 + 0.06 * fbm(rng, w, h, 5, 4, 3)
    fine = scratches(rng, w, h, int(260 * layout.length), (0.01, 0.07), 0.0, 1.2)
    rgb = mixed(rgb, (0.80, 0.80, 0.80), 0.22 * fine)
    rough += 0.20 * fine
    if name in ("left", "right"):
        z, y = view.a + layout.z0, view.b + layout.y0
        # Thighs and knees polish the tank dull and leave fine upright rubs.
        knee = bump(z, at["tank0"] + 0.17, 0.13) * bump(y, at["knee"], 0.07)
        rub = knee * np.clip(0.75 + 0.6 * fbm(rng, w, h, 14, 14, 3), 0, 1)
        cuts = scratches(rng, w, h, 420, (0.008, 0.035), 1.2, 0.5)
        rgb = mixed(rgb, (0.70, 0.69, 0.67), 0.28 * rub)
        rgb = mixed(rgb, (0.50, 0.49, 0.48), 0.55 * cuts * smooth(0.05, 0.5, knee))
        rough += 0.33 * rub
        # A leg swung over scuffs the tail with its boot.
        tail = bump(z, 0.5 * (at["tail0"] + at["tail1"]), 0.20) * bump(y, at["tail"], 0.07)
        boot = scratches(rng, w, h, 60, (0.015, 0.09), 0.2, 0.35, 2.0) * smooth(0.12, 0.5, tail)
        rgb = mixed(rgb, CHIP, 0.62 * boot)
        rough += 0.4 * boot
        # Road dirt: low down and round the wheels, thrown back from them.
        near = np.zeros((h, w))
        for hub in layout.wheels:
            reach = np.hypot(z - hub, y - layout.hub_y) - layout.arch
            near = np.maximum(near, np.exp(-np.clip(reach, 0, 9) / 0.10))
        film = np.clip(near * (0.62 + 0.5 * fbm(rng, w, h, 9, 7, 4)), 0, 1)
        film = np.maximum(film, 0.5 * smooth(0.75, 0.35, y) * np.clip(0.6 + 0.5 * fbm(rng, w, h, 7, 5, 4), 0, 1))
        splash = specks(rng, w, h, 0.10, (0.7, 1.2, 2.2)) * np.clip(near * 1.5 + 0.15 * smooth(1.0, 0.5, y), 0, 1)
        dirt = np.clip(film * 0.75 + splash * 0.8, 0, 1)
        gone = chips(rng, view, bump(z, layout.z1 - 0.12, 0.22) + 0.25 * near, 90, (0.0012, 0.004))
        if police:
            # The crash bars and garage doors have been at the boxes' corners.
            corner = np.maximum(bump(z, at["box0"] + 0.02, 0.05), bump(z, at["box1"] - 0.02, 0.05)) * bump(y, 0.5, 0.10)
            hits = scratches(rng, w, h, 90, (0.01, 0.06), 0.1, 0.6, 2.0) * smooth(0.1, 0.6, corner)
            rgb = mixed(rgb, CHIP, 0.6 * hits)
            for box_y in (0.445, 0.765):  # dirt in the lids' seams
                seam = bump(y, box_y, 0.006) * (z < at["box1"] + 0.02) * (z > at["box0"] - 0.02)
                rgb = mixed(rgb, (0.25, 0.23, 0.20), 0.5 * seam)
    elif name in ("front", "rear"):
        y = view.b + layout.y0
        film = np.clip(0.30 + 0.35 * fbm(rng, w, h, 5, 6, 4) + 0.45 * smooth(0.75, 0.4, y), 0, 1)
        flies = specks(rng, w, h, 0.012, (1.0, 1.8)) if name == "front" else 0.0
        rgb = mixed(rgb, (0.30, 0.26, 0.15), 0.6 * flies * np.ones((h, w)))
        dirt = np.clip(0.55 * film + 0.5 * specks(rng, w, h, 0.05) * (y < 0.8), 0, 1)
        gone = chips(rng, view, np.ones((h, w)) * (1.0 if name == "front" else 0.15), 110, (0.0012, 0.004))
    elif name == "top":
        z, x = view.a + layout.z0, view.b - layout.half
        # Behind the filler: a zip and a belt buckle have scratched the lacquer; petrol dried round the cap.
        lap = bump(z, at["tank0"] + 0.06, 0.07) * bump(x, 0.0, 0.10)
        zip_ = scratches(rng, w, h, 320, (0.008, 0.04), 0.3, 0.7) * smooth(0.05, 0.5, lap)
        rgb = mixed(rgb, (0.50, 0.49, 0.48), 0.55 * zip_)
        rough += 0.25 * lap
        cap = np.hypot(z - at["tank1"] + 0.17, x)
        spill = smooth(0.12, 0.05, cap) * np.clip(0.35 + 0.7 * fbm(rng, w, h, 20, 9, 3), 0, 1)
        rgb = mixed(rgb, (0.74, 0.66, 0.50), 0.35 * spill)
        rough += 0.2 * spill
        rain = bump(np.abs(fbm(rng, w, h, 26, 13, 2)), 0.0, 0.10) * np.clip(0.4 + fbm(rng, w, h, 5, 3, 3), 0, 1)
        dirt = np.clip(0.18 + 0.25 * fbm(rng, w, h, 6, 4, 4), 0, 1) + 0.22 * rain
        gone = chips(rng, view, bump(z, layout.z1 - 0.1, 0.18) + 0.1, 40, (0.001, 0.003))
    else:
        dirt = np.clip(0.35 + 0.3 * fbm(rng, w, h, 5, 5, 4), 0, 1)
        gone = np.zeros((h, w))
    if police:
        dirt = dirt * 0.62  # washed at the end of a shift
    rgb = mixed(rgb, FILM, np.clip(0.80 * dirt, 0, 0.85))
    rgb = mixed(rgb, CHIP, 0.9 * gone)
    if police:
        ink = np.zeros((h, w))
        if name in ("left", "right"):
            word = generate_shirobai_box_side()
            # The left side is drawn nose to the right, as if seen through the bike: words are mirrored.
            if name == "left":
                word = word.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
            middle = (0.5 * (at["box0"] + at["box1"]) - layout.z0, 0.60 - layout.y0)
            ink = lettering(view, word, middle, (0.42, 0.24))
        elif name == "top":
            # Read from the left: the picture's right is the tail and its top the bike's right side.
            word = generate_shirobai_box_top().transpose(Image.Transpose.ROTATE_180)
            ink = lettering(view, word, (at["top"] - layout.z0, layout.half), (0.29, 0.29))
        fade = np.clip(0.93 + 0.10 * fbm(rng, w, h, 40, 30, 2), 0, 1) * (1 - 0.7 * fine)
        rgb = mixed(rgb, (0.055, 0.055, 0.065), ink * fade)
    rough = np.clip(rough + 0.42 * dirt + 0.25 * gone, 0.12, 0.95)
    return rgb, rough


def paint(layout: Layout, seed: int, police: bool = False) -> tuple[Image.Image, Image.Image]:
    rng = np.random.default_rng(seed)
    w, h = layout.size_px
    rgb = np.ones((h, w, 3)) * np.array((0.86, 0.84, 0.80))
    rough = np.full((h, w, 1), 0.5)
    for name in ("left", "right", "front", "rear", "top", "spare"):
        view = View(layout, name)
        colour, dull = paint_view(rng, layout, name, police)
        view.put(rgb, colour)
        view.put(rough, dull[:, :, None])
    rough = rough[:, :, 0]
    small = packed(rough, np.ones_like(rough)).resize((w // 2, h // 2), Image.Resampling.BOX)
    return to_image(rgb), small


# ---------------------------------------------------------------- the small parts' surfaces


def cast(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """Cast alloy, once silver: chalky where salt got at it, oil sweated from the joints and dusted over."""
    grain = blur(rng.uniform(-1, 1, (h, w)), 0.8)
    rgb = np.ones((h, w, 3)) * (0.40 + 0.05 * fbm(rng, w, h, 5, 4, 4) + 0.045 * grain)[:, :, None]
    chalk = patches(fbm(rng, w, h, 9, 7, 5), 0.14, 0.32)
    rgb = mixed(rgb, (0.66, 0.66, 0.63), 0.55 * chalk)
    oil = patches(fbm(rng, w, h, 4, 3, 5), 0.20, 0.45)
    rgb = mixed(rgb, OIL, 0.68 * np.clip(oil + 0.4 * runs(oil, 40), 0, 1))
    dust = np.clip(0.3 + 0.6 * fbm(rng, w, h, 6, 5, 4), 0, 1)
    rgb = mixed(rgb, MUD, 0.38 * dust)
    rgb = mixed(rgb, (0.74, 0.74, 0.74), 0.55 * scratches(rng, w, h, 40, (0.02, 0.10), 0.3, 1.0))
    return rgb, np.clip(0.52 + 0.3 * chalk + 0.25 * dust - 0.25 * oil, 0, 1), np.clip(0.75 - 0.5 * dust, 0, 1)


def black(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """Frame paint: chipped to the primer and the steel, which rusts and weeps; boots have polished it."""
    rgb = np.ones((h, w, 3)) * (0.055 + 0.015 * fbm(rng, w, h, 5, 4, 3))[:, :, None]
    dust = np.clip(0.22 + 0.55 * fbm(rng, w, h, 5, 4, 4), 0, 1)
    rgb = mixed(rgb, MUD, 0.36 * dust)
    rubbed = patches(fbm(rng, w, h, 4, 3, 4), 0.10, 0.12)
    cuts = scratches(rng, w, h, 90, (0.02, 0.12), 0.0, 0.7)
    rgb = mixed(rgb, (0.42, 0.42, 0.43), 0.55 * cuts * (0.35 + rubbed))
    chip = np.clip(specks(rng, w, h, 0.006, (0.8, 1.4, 2.4)) * 1.4 - 0.2, 0, 1)
    rust = np.maximum(chip, 0.9 * patches(fbm(rng, w, h, 13, 10, 5), 0.016, 0.05))
    rgb = rusted(rng, rgb, 0.9 * rust, 22)
    return rgb, np.clip(0.38 + 0.4 * dust + 0.4 * rust - 0.1 * rubbed, 0, 1), np.clip(0.25 - 0.25 * dust, 0, 1)


def heat(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """Stainless pipe: blue and violet by the engine, straw further on, then grey; mud baked on below."""
    u, v = coords(w, h)
    at = u + 0.05 * fbm(rng, w, h, 6, 3, 3)
    stops = [0.0, 0.07, 0.16, 0.26, 0.40, 0.60, 1.0]
    tints = [(0.30, 0.28, 0.27), (0.27, 0.32, 0.46), (0.42, 0.30, 0.42), (0.62, 0.46, 0.27), (0.68, 0.60, 0.48)]
    tints += [(0.64, 0.62, 0.59), (0.60, 0.60, 0.60)]
    rgb = np.stack([np.interp(at, stops, [t[i] for t in tints]) for i in range(3)], axis=2)
    rgb *= (0.93 + 0.08 * noise(rng, w, h, 4, 60))[:, :, None]
    baked = np.clip(bump(v, 0.5, 0.22) * (0.55 + 0.8 * fbm(rng, w, h, 12, 4, 4)), 0, 1)
    rgb = mixed(rgb, (0.20, 0.155, 0.11), 0.72 * baked)
    rust = patches(fbm(rng, w, h, 18, 7, 4), 0.05, 0.05)
    rgb = rusted(rng, rgb, 0.7 * rust)
    return rgb, np.clip(0.25 + 0.5 * baked + 0.4 * rust, 0, 1), np.clip(1 - 0.8 * baked - 0.8 * rust, 0, 1)


def steel(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """Plated steel: bright, water-marked, pitted with rust that gathers in patches."""
    rgb = np.ones((h, w, 3)) * np.array((0.70, 0.71, 0.73)) * (0.95 + 0.05 * fbm(rng, w, h, 5, 4, 3))[:, :, None]
    film = np.clip(0.15 + 0.6 * fbm(rng, w, h, 6, 5, 4), 0, 1)
    rgb = mixed(rgb, (0.50, 0.47, 0.42), 0.35 * film)
    where = np.clip(0.15 + 1.4 * fbm(rng, w, h, 5, 4, 3), 0, 1)
    pits = specks(rng, w, h, 0.045, (0.6, 1.0, 1.7)) * where
    rgb = rusted(rng, rgb, 0.9 * np.maximum(pits, patches(fbm(rng, w, h, 12, 9, 5), 0.018, 0.04)), 14)
    cuts = scratches(rng, w, h, 60, (0.02, 0.12), 0.0, 0.8)
    rgb = mixed(rgb, (0.9, 0.9, 0.9), 0.4 * cuts)
    return rgb, np.clip(0.14 + 0.4 * film + 0.6 * pits, 0, 1), np.clip(1 - 0.35 * film - 0.9 * pits, 0, 1)


def plastic(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """Unpainted black plastic: bleached grey by the sun in places, scuffed, dust in the grain."""
    grain = blur(rng.uniform(-1, 1, (h, w)), 0.9)
    sun = np.clip(0.35 + 0.6 * fbm(rng, w, h, 3, 3, 4), 0, 1)
    rgb = np.ones((h, w, 3)) * (0.050 + 0.075 * sun + 0.020 * grain)[:, :, None]
    dust = np.clip(0.10 + 0.55 * fbm(rng, w, h, 6, 5, 4), 0, 1)
    rgb = mixed(rgb, MUD, 0.34 * dust)
    cuts = scratches(rng, w, h, 70, (0.02, 0.14), 0.0, 0.8)
    rgb = mixed(rgb, (0.34, 0.34, 0.34), 0.5 * cuts)
    return rgb, np.clip(0.60 + 0.15 * sun + 0.2 * dust, 0, 1), np.zeros((h, w))


def seat(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """Seat vinyl: creased, shiny where the rider sits, cracked and once glued."""
    grain = blur(rng.uniform(-1, 1, (h, w)), 1.0)
    crease = folds(rng, w, h, 5, 9, 0.25, 0.08)
    height = -0.0010 * crease + 0.00012 * grain
    shine = np.clip(0.4 + 0.7 * fbm(rng, w, h, 3, 2, 3), 0, 1)
    rgb = np.ones((h, w, 3)) * ((0.060 + 0.020 * shine) * (0.75 + 0.3 * shading(height, 0.8)))[:, :, None]
    crack = smooth(0.90, 0.99, folds(rng, w, h, 16, 12, 0.4, 0.05)) * patches(fbm(rng, w, h, 4, 3, 3), 0.22, 0.1)
    rgb = mixed(rgb, (0.36, 0.32, 0.26), 0.75 * crack)
    dust = np.clip(0.15 + 0.5 * fbm(rng, w, h, 7, 5, 4), 0, 1)
    rgb = mixed(rgb, (0.38, 0.35, 0.30), 0.24 * dust)
    return rgb, np.clip(0.70 - 0.30 * shine + 0.25 * dust, 0, 1), np.zeros((h, w))


def rubber(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """Grips: ribbed, the ribs worn smooth and greasy in the palm's place."""
    u, v = coords(w, h)
    flat = np.clip(0.4 + 0.8 * fbm(rng, w, h, 4, 3, 3), 0, 1)
    ribs = (0.5 + 0.5 * np.sin(u * 2 * np.pi * 64)) * (1 - 0.8 * flat)
    rgb = np.ones((h, w, 3)) * (0.045 + 0.030 * ribs + 0.02 * flat)[:, :, None]
    rgb = mixed(rgb, MUD, 0.22 * np.clip(0.2 + fbm(rng, w, h, 8, 4, 3), 0, 1))
    del v
    return rgb, np.clip(0.85 - 0.35 * flat, 0, 1), np.zeros((h, w))


def alloy(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """Machined alloy: brushed along, dulled, white bloom, gouges where it met the road."""
    brush = noise(rng, w, h, 5, 150) * 0.5 + noise(rng, w, h, 9, 200) * 0.5
    rgb = np.ones((h, w, 3)) * (0.58 + 0.05 * brush + 0.04 * fbm(rng, w, h, 4, 3, 3))[:, :, None]
    bloom = patches(fbm(rng, w, h, 10, 8, 5), 0.10, 0.10)
    rgb = mixed(rgb, (0.76, 0.76, 0.73), 0.5 * bloom)
    dust = np.clip(0.2 + 0.6 * fbm(rng, w, h, 5, 5, 4), 0, 1)
    rgb = mixed(rgb, (0.27, 0.24, 0.20), 0.42 * dust)
    gouge = scratches(rng, w, h, 50, (0.02, 0.10), 0.0, 0.5, 2.0)
    rgb = mixed(rgb, (0.86, 0.86, 0.87), 0.6 * gouge)
    return rgb, np.clip(0.34 + 0.35 * dust + 0.3 * bloom, 0, 1), np.clip(0.95 - 0.6 * dust - 0.4 * bloom, 0, 1)


SURFACES = {
    "cast": cast,
    "black": black,
    "heat": heat,
    "steel": steel,
    "plastic": plastic,
    "seat": seat,
    "rubber": rubber,
    "alloy": alloy,
}


def parts(seed: int) -> tuple[Image.Image, Image.Image]:
    rgb = np.zeros((PARTS, PARTS, 3))
    rough, metal = np.zeros((PARTS, PARTS)), np.zeros((PARTS, PARTS))
    for i, (name, (x0, y0, x1, y1)) in enumerate(CELLS.items()):
        box = np.s_[y0:y1, x0:x1]
        rgb[box], rough[box], metal[box] = SURFACES[name](np.random.default_rng(seed + i), x1 - x0, y1 - y0)
    return to_image(rgb), packed(rough, metal).resize((PARTS // 2, PARTS // 2), Image.Resampling.BOX)


# ---------------------------------------------------------------- wheels


def wheel_side(rng: np.random.Generator, n: int) -> Pictures:
    """Tyre wall and painted rim. The rim's share of the radius is the models' (0.216 of 0.293 … 0.315 m):
    they lay wall and rim on their own rings (bike_common.py), so here the edge is at 0.70."""
    r, a = polar(n)
    wall = 0.060 + 0.018 * ring_noise(rng, r, a, 5, 40)
    for at in (0.79, 0.88, 0.95):
        wall *= 1 + 0.9 * bump(r, at, 0.005)
    letters = (np.abs(r - 0.835) < 0.018) & (ring_noise(rng, r, a, 2, 130) > 0.12) & (np.sin(a * 2 + 0.6) > 0.55)
    wall = np.where(letters, wall * 1.7, wall)
    tyre = np.repeat(wall[:, :, None], 3, axis=2)
    dust = np.clip(0.30 + 0.5 * ring_noise(rng, r, a, 3, 9) + 0.3 * smooth(0.85, 1.0, r), 0, 1)
    tyre = mixed(tyre, MUD, 0.42 * dust)
    q = r / 0.70
    rim = np.ones((n, n, 3)) * (0.075 + 0.012 * ring_noise(rng, r, a, 4, 9))[:, :, None]
    brake = np.clip(0.20 + 0.45 * ring_noise(rng, r, a, 3, 8) + 0.4 * bump(q, 0.30, 0.20), 0, 1)
    rim = mixed(rim, (0.26, 0.19, 0.14), 0.62 * brake)
    rim = mixed(rim, MUD, 0.45 * specks(rng, n, n, 0.12, (0.7, 1.2, 2.2)))
    kerb = smooth(0.92, 0.97, q) * smooth(0.15, 0.5, ring_noise(rng, r, a, 1, 5))
    lever = np.clip(specks(rng, n, n, 0.02, (1.0, 1.8)) * 1.5 - 0.3, 0, 1) * smooth(0.86, 0.95, q)
    bare = np.clip(kerb * np.clip(0.4 + noise(rng, n, n, 40, 40), 0, 1) + lever, 0, 1)
    rim = mixed(rim, (0.62, 0.62, 0.63), 0.85 * bare)
    is_rim = (r < 0.70)[:, :, None]
    rough = np.where(r < 0.70, 0.42 + 0.35 * brake, 0.88)
    return np.where(is_rim, rim, tyre), rough, np.where(r < 0.70, 0.15 + 0.7 * bare, 0.0)


def disc(rng: np.random.Generator, n: int) -> Pictures:
    """A drilled brake disc: scored bright by the pads, straw from heat, the carrier dull, holes clogged."""
    r, a = polar(n)
    score = np.interp(r, np.linspace(0, 1.5, 500), 0.60 + 0.09 * rng.uniform(-1, 1, 500))
    rgb = np.repeat(score[:, :, None], 3, axis=2) * (0.95 + 0.06 * ring_noise(rng, r, a, 3, 5))[:, :, None]
    rgb = mixed(rgb, (0.52, 0.41, 0.26), 0.35 * np.clip(0.3 + ring_noise(rng, r, a, 2, 4), 0, 1))
    hole = np.zeros((n, n))
    for i in range(36):
        t = 2 * np.pi * i / 36
        at = (0.74, 0.83, 0.92)[i % 3]
        d = np.hypot(r * np.cos(a - t) - at, r * np.sin(a - t))
        hole = np.maximum(hole, 1 - smooth(0.022, 0.032, d))
    rgb = mixed(rgb, (0.05, 0.045, 0.04), hole)
    bell = 1 - smooth(0.62, 0.64, r)
    rgb = mixed(rgb, (0.085, 0.080, 0.075), bell)
    rust = patches(ring_noise(rng, r, a, 9, 26), 0.10, 0.06) * np.maximum(bell, smooth(0.965, 0.98, r))
    rgb = rusted(rng, rgb, 0.85 * rust)
    return rgb, np.clip(0.28 + 0.4 * bell + 0.4 * rust, 0, 1), np.clip(1 - 0.6 * bell - 0.8 * rust - hole, 0, 1)


def sprocket(rng: np.random.Generator, n: int) -> Pictures:
    """The rear sprocket: greased black toward the teeth, the teeth worn bright, holes cut out."""
    r, a = polar(n)
    rgb = np.ones((n, n, 3)) * (0.42 + 0.06 * ring_noise(rng, r, a, 5, 9))[:, :, None]
    for i in range(6):
        t = 2 * np.pi * (i + 0.5) / 6
        d = np.hypot((r * np.cos(a - t) - 0.60) / 0.13, r * np.sin(a - t) / 0.17)
        rgb = mixed(rgb, (0.03, 0.03, 0.03), 1 - smooth(0.9, 1.05, d))
    grease = np.clip(smooth(0.55, 0.95, r) + 0.5 * ring_noise(rng, r, a, 4, 12), 0, 1)
    rgb = mixed(rgb, OIL, 0.75 * grease)
    teeth = smooth(0.95, 0.98, r)
    rgb = mixed(rgb, (0.60, 0.59, 0.57), 0.7 * teeth)
    return rgb, np.clip(0.45 + 0.25 * grease, 0, 1), np.clip(0.9 - 0.7 * grease + 0.5 * teeth, 0, 1)


def tread(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """Round the tyre along u: grooves aslant from the middle, the middle worn flat, stones, one scab."""
    u, v = coords(w, h)
    off = v - 0.5
    rgb = np.ones((h, w)) * (0.085 + 0.020 * fbm(rng, w, h, 20, 7, 4))
    flat = bump(off, 0.02, 0.13)
    rgb = rgb * (1 + 0.55 * flat)
    phase = (u * 12 + np.abs(off) * 2.4 + 0.25 * (off > 0)) % 1
    cut = (1 - smooth(0.05, 0.075, np.abs(phase - 0.5))) * smooth(0.10, 0.13, np.abs(off))
    cut *= 1 - smooth(0.40, 0.43, np.abs(off))
    rgb = rgb * (1 - 0.80 * cut)
    out = np.repeat(rgb[:, :, None], 3, axis=2)
    dust = np.clip(0.25 + 0.6 * fbm(rng, w, h, 14, 5, 4) + 0.25 * smooth(0.25, 0.45, np.abs(off)), 0, 1)
    out = mixed(out, MUD, 0.42 * dust)
    out = mixed(out, (0.50, 0.48, 0.45), 0.7 * specks(rng, w, h, 0.004, (1.2, 1.8)) * cut)
    return out, np.clip(0.80 + 0.15 * dust - 0.15 * flat, 0, 1), np.zeros((h, w))


def chain(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """Links side by side along u: pins, plates, grease that has caught the grit."""
    u, v = coords(w, h)
    step = (u * 40) % 1
    d = np.hypot((step - 0.5) * w / 40, (v - 0.5) * h)
    plate = 1 - smooth(0.32, 0.40, np.abs(v - 0.5) + 0.10 * np.cos((u * 20) * 2 * np.pi))
    rgb = np.ones((h, w, 3)) * (0.10 + 0.22 * plate)[:, :, None]
    rgb = mixed(rgb, (0.55, 0.52, 0.48), 0.8 * (1 - smooth(4, 6, d)))
    grease = np.clip(0.45 + 0.6 * fbm(rng, w, h, 14, 3, 4), 0, 1)
    rgb = mixed(rgb, OIL, 0.6 * grease)
    rust = patches(fbm(rng, w, h, 30, 5, 4), 0.12, 0.07)
    return rusted(rng, rgb, 0.6 * rust), np.clip(0.4 + 0.3 * rust, 0, 1), np.clip(0.8 - 0.6 * grease - rust, 0, 1)


def wheels(seed: int) -> tuple[Image.Image, Image.Image]:
    rgb = np.zeros((WHEEL, WHEEL, 3))
    rough, metal = np.zeros((WHEEL, WHEEL)), np.zeros((WHEEL, WHEEL))
    rng = np.random.default_rng(seed)
    for name, make in (
        ("side", wheel_side),
        ("disc", disc),
        ("sprocket", sprocket),
        ("tread", tread),
        ("chain", chain),
    ):
        x0, y0, x1, y1 = WHEEL_CELLS[name]
        box = np.s_[y0:y1, x0:x1]
        made = make(rng, x1 - x0) if name in ("side", "disc", "sprocket") else make(rng, x1 - x0, y1 - y0)
        rgb[box], rough[box], metal[box] = made
    return to_image(rgb), packed(rough, metal).resize((WHEEL // 2, WHEEL // 2), Image.Resampling.BOX)


# ---------------------------------------------------------------- bicycles


def plated(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """Cheap chrome left out in the rain: rust in freckles and in whole patches, the rest gone dull."""
    rgb, rough, metal = steel(rng, w, h)
    field = fbm(rng, w, h, 7, 5, 5)
    rust = np.maximum(patches(field, 0.09, 0.10), specks(rng, w, h, 0.09, (0.6, 1.0, 1.6)) * smooth(0.0, 0.7, field))
    rgb = rusted(rng, rgb, 0.9 * rust, 10)
    return rgb, np.clip(rough + 0.10 + 0.5 * rust, 0, 1), np.clip(metal - 0.9 * rust, 0, 1)


def cycle_tyre(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """Both walls and the tread between them: ribs worn away along the middle, walls cracked and dusty."""
    u, v = coords(w, h)
    off = np.abs(v - 0.5)
    base = 0.075 + 0.02 * fbm(rng, w, h, 24, 5, 4)
    ribs = (off < 0.17) * (0.5 + 0.5 * np.sin(u * 2 * np.pi * 130 + 40 * (v - 0.5)))
    base *= 1 - 0.45 * ribs * smooth(0.03, 0.10, off)
    rgb = np.repeat(base[:, :, None], 3, axis=2)
    dust = np.clip(0.25 + 0.55 * fbm(rng, w, h, 16, 4, 4) + 0.2 * smooth(0.10, 0.2, off), 0, 1)
    rgb = mixed(rgb, MUD, 0.45 * dust)
    line_ = bump(off, 0.33, 0.012)
    rgb = mixed(rgb, (0.42, 0.41, 0.38), 0.30 * line_ * np.clip(0.5 + fbm(rng, w, h, 20, 3, 2), 0, 1))
    return rgb, np.clip(0.82 + 0.13 * dust, 0, 1), np.zeros((h, w))


def saddle(rng: np.random.Generator, w: int, h: int) -> Pictures:
    rgb, rough, metal = seat(rng, w, h)
    split = patches(fbm(rng, w, h, 10, 6, 5), 0.018, 0.03)  # the foam where the cover has torn
    return mixed(rgb, (0.55, 0.45, 0.26), 0.85 * split), np.clip(rough + 0.2 * split, 0, 1), metal


def tape(rng: np.random.Generator, w: int, h: int) -> Pictures:
    rgb = np.ones((h, w, 3)) * np.array((0.80, 0.66, 0.22)) * (0.9 + 0.12 * fbm(rng, w, h, 8, 3, 3))[:, :, None]
    gone = patches(fbm(rng, w, h, 20, 6, 4), 0.10, 0.05)
    return mixed(rgb, (0.62, 0.60, 0.55), gone), np.full((h, w), 0.6), np.zeros((h, w))


CYCLE = {
    "steel": plated,
    "alloy": alloy,
    "tyre": cycle_tyre,
    "plastic": plastic,
    "grip": rubber,
    "saddle": saddle,
    "chain": chain,
    "tape": tape,
}


def bicycle_parts(seed: int) -> tuple[Image.Image, Image.Image]:
    w, h = BICYCLE_SHEET
    rgb, rough, metal = np.zeros((h, w, 3)), np.ones((h, w)), np.zeros((h, w))
    for i, (name, (x0, y0, x1, y1)) in enumerate(BICYCLE_CELLS.items()):
        box = np.s_[y0:y1, x0:x1]
        rgb[box], rough[box], metal[box] = CYCLE[name](np.random.default_rng(seed + i), x1 - x0, y1 - y0)
    return to_image(rgb), packed(rough, metal).resize((w // 2, h // 2), Image.Resampling.BOX)


def bicycle_paint(seed: int) -> tuple[Image.Image, Image.Image]:
    """The tubes' paint, a multiplier: rubbed by locks and other bicycles, chipped, rust weeping from the chips."""
    rng = np.random.default_rng(seed)
    n = 512
    rgb = np.ones((n, n, 3)) * (0.94 + 0.04 * fbm(rng, n, n, 4, 4, 3))[:, :, None]
    dust = np.clip(0.15 + 0.5 * fbm(rng, n, n, 5, 5, 4), 0, 1)
    rgb = mixed(rgb, FILM, 0.45 * dust)
    rub = scratches(rng, n, n, 160, (0.02, 0.14), 0.0, 0.9, 1.6) * np.clip(0.4 + fbm(rng, n, n, 4, 4, 3), 0, 1)
    rgb = mixed(rgb, CHIP, 0.7 * rub)
    where = np.clip(0.2 + 1.1 * fbm(rng, n, n, 5, 5, 3), 0, 1)
    chip = np.clip(specks(rng, n, n, 0.030, (0.9, 1.6, 2.8)) * 1.3 * where, 0, 1)
    chip = np.maximum(chip, 0.8 * patches(fbm(rng, n, n, 12, 12, 5), 0.010, 0.03))
    rgb = rusted(rng, rgb, 0.9 * chip, 12)
    rough = np.clip(0.36 + 0.35 * dust + 0.3 * rub + 0.5 * chip, 0, 1)
    return to_image(rgb), packed(rough, 1 - 0.9 * chip).resize((n // 2, n // 2), Image.Resampling.BOX)


# ---------------------------------------------------------------- the rider


def jacket(seed: int) -> Image.Image:
    """A riding jacket's cloth, a multiplier of its colour, on the tops' picture (fields.py): a zip, shoulder
    and side panels, a strap at the waist; the elbows and shoulders rubbed, the seams grey with road film."""
    rng = np.random.default_rng(seed)
    w, h = 768, 768
    u, v = coords(w, h)
    aspect = 1.02 / 0.80
    height = top_folds(rng, w, h, 0.0045)
    seams = np.full((h, w), 9.0)
    for m in (0.0, 1.0):  # both halves of the front, and of the back
        for middle in (0.25, 0.75):
            for side in (-1, 1):
                pts = [
                    (middle + side * x + m - (1 if m else 0), y) for x, y in ((0.12, 0.13), (0.105, 0.42), (0.14, 0.72))
                ]
                seams = np.minimum(seams, line(u, v, pts, aspect))
                yoke = [(middle + side * x, y) for x, y in ((0.0, 0.80), (0.10, 0.775), (0.23, 0.80))]
                seams = np.minimum(seams, line(u, v, yoke, aspect))
    height -= 0.0010 * np.exp(-((seams / 0.004) ** 2))
    shade = shading(height, 0.55)
    rgb = np.ones((h, w, 3)) * (0.86 * shade * worn(rng, w, h, 0.10))[:, :, None]
    # Darker panels at the sides and over the shoulders.
    side_panel = 1 - smooth(0.095, 0.105, np.minimum(np.abs(u - 0.5), np.minimum(u, 1 - u)))
    trunk = smooth(0.118, 0.13, v)
    rgb = mixed(rgb, rgb * 0.52, side_panel * trunk * smooth(0.80, 0.77, v))
    sleeve = 1 - trunk
    s = np.clip(v / 0.09, 0, 1)
    rgb = mixed(rgb, rgb * 0.52, sleeve * bump(s, 0.47, 0.13) * 0.9)
    zip_line = np.abs(u - 0.25) * aspect
    rgb = mixed(rgb, (0.10, 0.10, 0.10), (1 - smooth(0.006, 0.008, zip_line)) * trunk)
    teeth = (1 - smooth(0.0015, 0.0025, zip_line)) * (np.sin(v * 2 * np.pi * 130) > 0) * trunk
    rgb = mixed(rgb, (0.62, 0.60, 0.56), 0.9 * teeth)
    pocket = np.zeros((h, w))
    for x in (0.165, 0.335):
        d = line(
            u, v, [(x - 0.018, 0.30), (x + 0.018, 0.40)] if x < 0.25 else [(x + 0.018, 0.30), (x - 0.018, 0.40)], aspect
        )
        pocket = np.maximum(pocket, 1 - smooth(0.004, 0.006, d))
    rgb = mixed(rgb, (0.12, 0.12, 0.12), 0.85 * pocket)
    # A pale reflective band across the back and round the upper arm, cracked by washing.
    band = bump(v, 0.70, 0.013) ** 4 * (np.abs(u - 0.75) < 0.16)
    band = np.maximum(band, sleeve * bump(s, 0.72, 0.012) ** 4)
    cracked = np.clip(1 - 1.4 * patches(fbm(rng, w, h, 60, 40, 3), 0.25, 0.1), 0.25, 1)
    rgb = mixed(rgb, (0.90, 0.91, 0.92), band * cracked)
    film = np.clip(0.15 + 0.5 * fbm(rng, w, h, 5, 5, 4) + 0.3 * np.exp(-seams / 0.02), 0, 1)
    rgb = mixed(rgb, (0.42, 0.39, 0.34), 0.20 * film)
    rubbed = sleeve * bump(s, 0.47, 0.10) + trunk * smooth(0.84, 0.93, v) * 0.6
    rgb = mixed(rgb, (0.72, 0.71, 0.69), 0.35 * rubbed * np.clip(0.5 + 0.8 * fbm(rng, w, h, 20, 20, 3), 0, 1))
    return to_image(rgb)


def helmet(seed: int) -> tuple[Image.Image, Image.Image]:
    """A full-face helmet's shell, a multiplier of its colour: u round the head (0.5 in front), v from the
    neck to the crown. Two dark sweeps along the sides, flies in front, a graze where it was dropped."""
    rng = np.random.default_rng(seed)
    w, h = 768, 384
    u, v = coords(w, h)
    rgb = np.ones((h, w, 3)) * (0.95 + 0.03 * fbm(rng, w, h, 5, 4, 3))[:, :, None]
    for side in (-1, 1):

        def at(x: float, side: int = side) -> float:
            return 0.5 + side * x

        sweep = [
            (at(0.16), 0.60),
            (at(0.30), 0.70),
            (at(0.46), 0.86),
            (at(0.46), 0.80),
            (at(0.30), 0.60),
            (at(0.15), 0.53),
        ]
        lower = [
            (at(0.10), 0.27),
            (at(0.27), 0.42),
            (at(0.44), 0.70),
            (at(0.44), 0.66),
            (at(0.28), 0.36),
            (at(0.12), 0.21),
        ]
        for shape in (sweep, lower):
            rgb = mixed(rgb, (0.13, 0.13, 0.14), blur(inside(u, v, shape), 0.7))
    scratch = scratches(rng, w, h, 150, (0.01, 0.06), 0.0, 1.4)
    rgb = mixed(rgb, (0.68, 0.68, 0.68), 0.4 * scratch)
    drop = np.exp(-((np.hypot((u - 0.17) * 2.0, v - 0.62) / 0.075) ** 2))
    graze = np.clip(drop * (0.4 + 1.2 * noise(rng, w, h, 10, 110)), 0, 1)
    rgb = mixed(rgb, CHIP, 0.8 * graze)
    flies = specks(rng, w, h, 0.010, (0.9, 1.6)) * bump(u, 0.5, 0.17)
    rgb = mixed(rgb, (0.26, 0.23, 0.13), 0.75 * flies)
    film = np.clip(0.12 + 0.35 * fbm(rng, w, h, 7, 4, 4), 0, 1)
    rgb = mixed(rgb, FILM, 0.30 * film)
    rough = np.clip(0.20 + 0.25 * scratch + 0.45 * graze + 0.35 * film + 0.3 * flies, 0, 1)
    return to_image(rgb), packed(rough, np.zeros((h, w))).resize((w // 2, h // 2), Image.Resampling.BOX)


def headlamp(seed: int) -> Image.Image:
    """A round headlight: the reflector's flutes behind the glass, the bulb and its cap, a pass lamp below;
    flies and a haze on the glass."""
    rng = np.random.default_rng(seed)
    n = 256
    r, a = polar(n)
    u, v = coords(n, n)
    flute = 0.5 + 0.5 * np.cos(a * 22)
    glow = 0.42 + 0.30 * flute * smooth(0.25, 0.6, r) + 0.25 * bump(r, 0.72, 0.12)
    rgb = np.repeat(glow[:, :, None], 3, axis=2) * np.array((0.97, 0.98, 1.0))
    bulb = np.hypot(u - 0.5, v - 0.56) * 2
    rgb = mixed(rgb, (1.0, 0.97, 0.88), bump(bulb, 0.0, 0.30))
    rgb = mixed(rgb, (0.55, 0.57, 0.60), 1 - smooth(0.13, 0.15, bulb))
    rgb = mixed(rgb, (0.16, 0.17, 0.18), 0.8 * bump(bulb, 0.15, 0.015))
    rgb = mixed(rgb, (0.20, 0.21, 0.23), 0.6 * bump(v, 0.24, 0.012) * (r < 0.9))
    rgb = mixed(rgb, (0.10, 0.10, 0.11), smooth(0.93, 0.97, r))
    rgb = mixed(rgb, (0.55, 0.51, 0.43), 0.28 * np.clip(0.2 + fbm(rng, n, n, 5, 5, 4), 0, 1))
    return to_image(mixed(rgb, (0.22, 0.19, 0.11), 0.8 * specks(rng, n, n, 0.012, (0.9, 1.6))))


def gear(seed: int) -> Image.Image:
    """Leather of gloves (left half) and boots (right half): creased, the edges rubbed grey, dusty toes (v 0)."""
    rng = np.random.default_rng(seed)
    w, h = 512, 256
    u, v = coords(w, h)
    crease = folds(rng, w, h, 14, 9, 0.2, 0.06)
    rgb = np.ones((h, w, 3)) * (0.075 * shading(-0.0010 * crease, 0.8) * worn(rng, w, h, 0.25))[:, :, None]
    rubbed = patches(fbm(rng, w, h, 12, 7, 4), 0.14, 0.35)
    rgb = mixed(rgb, (0.27, 0.25, 0.23), 0.55 * rubbed)
    toe = (u > 0.5) * smooth(0.45, 0.05, v) * np.clip(0.6 + 0.6 * fbm(rng, w, h, 12, 6, 3), 0, 1)
    rgb = mixed(rgb, MUD, 0.55 * toe)
    # The gear lever has worn a pale patch into the left boot's top; both share the picture.
    rgb = mixed(rgb, (0.38, 0.35, 0.31), 0.5 * np.exp(-((np.hypot((u - 0.80) * 2, v - 0.28) / 0.07) ** 2)))
    return to_image(rgb)


def main() -> None:
    made: dict[Path, Image.Image] = {}
    made[OUT / "bike_paint.jpg"], made[OUT / "bike_paint_rough.jpg"] = paint(ROADSTER, 2101)
    police = ASSETS / "police_vehicles" / "textures"
    made[police / "shirobai_skin.jpg"], made[police / "shirobai_skin_rough.jpg"] = paint(POLICE_BIKE, 2102, True)
    made[OUT / "bike_parts.jpg"], made[OUT / "bike_parts_rough.jpg"] = parts(2110)
    made[OUT / "bike_wheel.jpg"], made[OUT / "bike_wheel_rough.jpg"] = wheels(2130)
    made[OUT / "rider_jacket.jpg"] = jacket(2140)
    made[OUT / "rider_helmet.jpg"], made[OUT / "rider_helmet_rough.jpg"] = helmet(2141)
    made[OUT / "rider_gear.jpg"] = gear(2142)
    made[OUT / "bike_headlamp.jpg"] = headlamp(2143)
    cycles = ASSETS / "bicycle" / "textures"
    made[cycles / "bicycle_parts.jpg"], made[cycles / "bicycle_parts_rough.jpg"] = bicycle_parts(2150)
    made[cycles / "bicycle_paint.jpg"], made[cycles / "bicycle_paint_rough.jpg"] = bicycle_paint(2170)
    for path, image in made.items():
        write(path, image)
        print(f"{path.relative_to(ASSETS.parent)}  {image.size[0]}x{image.size[1]}  {path.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
