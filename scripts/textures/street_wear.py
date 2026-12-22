# /// script
# requires-python = ">=3.11"
# dependencies = [
#     "pillow>=10.0.0",
#     "numpy>=1.26.0",
# ]
# [tool.uv]
# exclude-newer = "2026-10-03T00:00:00Z"
# ///
"""What the things by the roadside are made of, as years in the street leave it.

Writes assets/kerbside/textures/street_parts.jpg and street_parts_rough.jpg: samples of painted sheet,
galvanised steel, plastic, clay, wood, leaves and so on, side by side (places: streetside_cells.py PARTS).
Rust starts at chips and edges and runs down with the rain; the sun yellows plastic; dirt lies in patches.
The scripts lay each part on a place of its own (scripts/blender/street_common.py). Also kei_skin.jpg and
kei_rough.jpg, the parked van's paint in the vehicles' five views (vehicle_layout.py KEI).

Usage: uv run scripts/textures/street_wear.py   (through `just make-kerbside-models`)
Knowledge: knowledge/street-things-models.md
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
    mixed,
    noise,
    patches,
    runs,
    rusted,
    scratches,
    smooth,
    specks,
    to_image,
    write,
)
from streetside_cells import PARTS, PARTS_HEIGHT, PARTS_WIDTH  # noqa: E402
from vehicle_layout import KEI  # noqa: E402
from vehicle_wear import paint  # noqa: E402

OUT = Path(__file__).resolve().parents[2] / "assets" / "kerbside" / "textures"
SEED = 20261222
SOOT = (0.20, 0.19, 0.175)  # what traffic and rain leave on walls and boxes
DUST = (0.45, 0.41, 0.35)
Pictures = tuple[Field, Field, Field]  # colour, roughness, metalness


def flat(h: int, w: int, colour: tuple[float, float, float], shade: Field) -> Field:
    return np.ones((h, w, 3)) * np.asarray(colour) * shade[:, :, None]


def painted(
    rng: np.random.Generator, w: int, h: int, colour: tuple[float, float, float], rust: float, chalk: float = 0.3
) -> Pictures:
    """Painted steel sheet: chalked by the sun, streaked with soot, chipped to rust that runs."""
    rgb = flat(h, w, colour, 0.96 + 0.035 * fbm(rng, w, h, 4, 3, 3))
    pale = np.clip(chalk + 0.8 * fbm(rng, w, h, 3, 3, 3), 0, 1)
    rgb = mixed(rgb, tuple(0.62 * c + 0.34 for c in colour), 0.35 * pale)
    drip = np.clip(noise(rng, w, h, max(8, w // 9), 3) * 0.7 + 0.5 * fbm(rng, w, h, 5, 2, 3), 0, 1)
    film = np.clip(0.5 * drip + 0.35 * np.clip(fbm(rng, w, h, 4, 4, 4), 0, 1), 0, 1)
    rgb = mixed(rgb, SOOT, 0.42 * film)
    cuts = scratches(rng, w, h, int(w * h / 5200), (0.01, 0.08), 0.0, 0.9)
    rgb = mixed(rgb, (0.60, 0.60, 0.59), 0.55 * cuts)
    where = patches(fbm(rng, w, h, 4, 3, 3), 0.30, 0.25)
    chip = np.clip(specks(rng, w, h, 0.005 * rust, (1.0, 1.8, 3.2)) * 1.3 - 0.15, 0, 1) * where
    sore = patches(fbm(rng, w, h, 14, 11, 5), 0.013 * rust, 0.03) * np.clip(0.2 + where, 0, 1)
    sick = np.maximum(chip, sore)
    rgb = rusted(rng, rgb, 0.95 * sore, 46)
    rgb = rusted(rng, rgb, 0.95 * chip, 7)
    return rgb, np.clip(0.36 + 0.28 * pale + 0.3 * film + 0.4 * sick, 0, 1), 0.0 * film


def enamel(rng: np.random.Generator, w: int, h: int) -> Pictures:
    return painted(rng, w, h, (0.955, 0.955, 0.945), 1.0)


def red(rng: np.random.Generator, w: int, h: int) -> Pictures:
    return painted(rng, w, h, (0.72, 0.085, 0.085), 1.1, 0.25)


def orange(rng: np.random.Generator, w: int, h: int) -> Pictures:
    return painted(rng, w, h, (0.88, 0.40, 0.11), 1.5, 0.45)


def plastic(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """White plastic and painted housings: yellowed, streaked under every edge, spotted with mildew."""
    rgb = flat(h, w, (0.945, 0.940, 0.915), 0.97 + 0.03 * fbm(rng, w, h, 4, 4, 3))
    sun = np.clip(0.35 + 0.8 * fbm(rng, w, h, 2, 3, 3), 0, 1)
    rgb = mixed(rgb, (0.84, 0.78, 0.62), 0.5 * sun)
    drip = np.clip(noise(rng, w, h, w // 8, 2) - 0.1 + 0.4 * fbm(rng, w, h, 4, 2, 3), 0, 1)
    rgb = mixed(rgb, SOOT, 0.45 * drip)
    mould = specks(rng, w, h, 0.035, (0.7, 1.2, 2.0)) * patches(fbm(rng, w, h, 5, 5, 4), 0.22, 0.2)
    rgb = mixed(rgb, (0.20, 0.23, 0.17), 0.6 * mould)
    rgb = mixed(rgb, (0.55, 0.54, 0.51), 0.45 * scratches(rng, w, h, 60, (0.02, 0.12), 0.0, 0.9))
    return rgb, np.clip(0.48 + 0.2 * sun + 0.3 * drip, 0, 1), np.zeros((h, w))


def steel(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """Hot-dip galvanised: spangled grey, white bloom, rust where it was cut or hit."""
    spangle = np.clip(noise(rng, w, h, w // 9, h // 9), -1, 1)
    rgb = flat(h, w, (0.60, 0.615, 0.625), 0.95 + 0.06 * spangle + 0.06 * fbm(rng, w, h, 4, 3, 3))
    bloom = patches(fbm(rng, w, h, 8, 7, 5), 0.16, 0.18)
    rgb = mixed(rgb, (0.80, 0.81, 0.80), 0.5 * bloom)
    film = np.clip(0.15 + 0.7 * fbm(rng, w, h, 5, 4, 4), 0, 1)
    rgb = mixed(rgb, SOOT, 0.4 * film)
    sick = np.maximum(
        patches(fbm(rng, w, h, 11, 9, 5), 0.03, 0.05),
        specks(rng, w, h, 0.02, (0.8, 1.4, 2.4)) * patches(fbm(rng, w, h, 4, 3, 3), 0.3, 0.2),
    )
    rgb = rusted(rng, rgb, 0.9 * sick, 34)
    return rgb, np.clip(0.42 + 0.3 * bloom + 0.25 * film + 0.4 * sick, 0, 1), np.clip(0.7 - 0.5 * film - sick, 0, 1)


def dark(rng: np.random.Generator, w: int, h: int) -> Pictures:
    grain = blur(rng.uniform(-1, 1, (h, w)), 0.9)
    sun = np.clip(0.3 + 0.7 * fbm(rng, w, h, 3, 3, 4), 0, 1)
    rgb = flat(h, w, (1.0, 1.02, 1.05), 0.075 + 0.085 * sun + 0.018 * grain)
    dust = np.clip(0.15 + 0.6 * fbm(rng, w, h, 6, 5, 4), 0, 1)
    rgb = mixed(rgb, DUST, 0.30 * dust)
    rgb = mixed(rgb, (0.42, 0.42, 0.42), 0.5 * scratches(rng, w, h, 70, (0.02, 0.14), 0.0, 0.8))
    rgb = rusted(rng, rgb, 0.7 * patches(fbm(rng, w, h, 13, 12, 5), 0.010, 0.03), 16)
    return rgb, np.clip(0.52 + 0.2 * sun + 0.2 * dust, 0, 1), np.zeros((h, w))


def rubber(rng: np.random.Generator, w: int, h: int) -> Pictures:
    rgb = flat(h, w, (1.0, 0.98, 0.95), 0.085 + 0.03 * fbm(rng, w, h, 8, 4, 4))
    dust = np.clip(0.3 + 0.7 * fbm(rng, w, h, 7, 3, 4), 0, 1)
    return mixed(rgb, DUST, 0.36 * dust), np.clip(0.8 + 0.15 * dust, 0, 1), np.zeros((h, w))


def moulded(rng: np.random.Generator, w: int, h: int, colour: tuple[float, float, float]) -> Pictures:
    """A bin's plastic: bleached, splashed with what was in the cans, a torn label's glue."""
    rgb = flat(h, w, colour, 0.96 + 0.05 * fbm(rng, w, h, 4, 4, 3))
    pale = np.clip(0.3 + 0.8 * fbm(rng, w, h, 3, 3, 3), 0, 1)
    rgb = mixed(rgb, tuple(0.6 * c + 0.30 for c in colour), 0.5 * pale)
    spill = np.clip(runs(patches(fbm(rng, w, h, 14, 14, 4), 0.008, 0.02), 34), 0, 1)
    rgb = mixed(rgb, (0.24, 0.17, 0.11), 0.6 * spill * np.clip(0.5 + noise(rng, w, h, w // 6, 3), 0, 1))
    film = np.clip(0.1 + 0.7 * fbm(rng, w, h, 5, 4, 4), 0, 1)
    rgb = mixed(rgb, SOOT, 0.4 * film)
    rgb = mixed(rgb, (0.72, 0.74, 0.74), 0.5 * scratches(rng, w, h, 60, (0.03, 0.18), 0.2, 1.0))
    return rgb, np.clip(0.55 + 0.2 * pale + 0.2 * film, 0, 1), np.zeros((h, w))


def bin_(rng: np.random.Generator, w: int, h: int) -> Pictures:
    return moulded(rng, w, h, (0.43, 0.475, 0.50))


def lid(rng: np.random.Generator, w: int, h: int) -> Pictures:
    return moulded(rng, w, h, (0.17, 0.40, 0.55))


def wood(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """Stained boards along u, greyed where the varnish has gone."""
    u, v = coords(w, h)
    wave = 0.10 * noise(rng, w, h, 3, 4)
    rings = 0.5 + 0.5 * np.sin((v + wave) * 90 + 3 * noise(rng, w, h, 2, 10))
    rgb = flat(h, w, (0.36, 0.225, 0.13), 0.80 + 0.28 * rings + 0.10 * noise(rng, w, h, 8, 80))
    bare = np.clip(patches(fbm(rng, w, h, 4, 6, 4), 0.32, 0.25), 0, 1)
    rgb = mixed(rgb, flat(h, w, (0.52, 0.47, 0.40), 0.8 + 0.25 * rings), 0.65 * bare)
    crack = scratches(rng, w, h, 45, (0.05, 0.25), 0.0, 0.03)
    rgb = mixed(rgb, (0.10, 0.075, 0.055), 0.75 * crack)
    del u
    return rgb, np.clip(0.55 + 0.35 * bare, 0, 1), np.zeros((h, w))


def pot(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """Unglazed clay: lime weeping through, moss at the foot, water marks round it."""
    _, v = coords(w, h)
    rgb = flat(h, w, (0.93, 0.92, 0.90), 0.92 + 0.08 * fbm(rng, w, h, 6, 5, 4))
    lime = patches(fbm(rng, w, h, 7, 5, 5), 0.20, 0.22)
    rgb = mixed(rgb, (1.0, 1.0, 1.0), 0.6 * lime)
    damp = np.clip(smooth(0.45, 0.05, v) + 0.5 * fbm(rng, w, h, 8, 3, 4), 0, 1)
    rgb = mixed(rgb, (0.44, 0.45, 0.36), 0.55 * damp)
    rgb = mixed(rgb, (0.24, 0.32, 0.14), 0.6 * patches(fbm(rng, w, h, 11, 9, 4), 0.10, 0.08) * smooth(0.6, 0.2, v))
    return rgb, np.clip(0.75 + 0.2 * lime, 0, 1), np.zeros((h, w))


def soil(rng: np.random.Generator, w: int, h: int) -> Pictures:
    rgb = flat(h, w, (0.20, 0.145, 0.10), 0.8 + 0.5 * np.clip(fbm(rng, w, h, 14, 14, 3), -1, 1))
    rgb = mixed(rgb, (0.50, 0.44, 0.36), 0.8 * specks(rng, w, h, 0.05, (0.8, 1.5)))
    return rgb, np.full((h, w), 0.95), np.zeros((h, w))


def leaf(rng: np.random.Generator, w: int, h: int, colour: tuple[float, float, float]) -> Pictures:
    """One blade, its rib up the middle: veins, a yellowed edge, a few brown spots and dust."""
    u, v = coords(w, h)
    side = np.abs(u - 0.5) * 2
    vein = np.abs(((v * 7 - side * 2.2) % 1) - 0.5)
    rgb = flat(h, w, colour, 0.86 + 0.16 * smooth(0.02, 0.2, vein) + 0.12 * fbm(rng, w, h, 4, 4, 4))
    rgb = mixed(rgb, tuple(min(1.0, 1.5 * c + 0.12) for c in colour), 0.7 * bump(u, 0.5, 0.035))
    old = np.clip(smooth(0.7, 1.0, side) * (0.4 + fbm(rng, w, h, 5, 5, 3)) + smooth(0.86, 1.0, v), 0, 1)
    rgb = mixed(rgb, (0.55, 0.47, 0.17), 0.65 * old)
    rgb = mixed(rgb, (0.25, 0.16, 0.08), 0.7 * specks(rng, w, h, 0.02, (1.0, 2.0)))
    rgb = mixed(rgb, DUST, 0.16 * np.clip(0.4 + fbm(rng, w, h, 4, 4, 3), 0, 1))
    return rgb, np.full((h, w), 0.62), np.zeros((h, w))


def leaf_young(rng: np.random.Generator, w: int, h: int) -> Pictures:
    return leaf(rng, w, h, (0.27, 0.46, 0.17))


def leaf_old(rng: np.random.Generator, w: int, h: int) -> Pictures:
    return leaf(rng, w, h, (0.15, 0.31, 0.13))


def flower(rng: np.random.Generator, w: int, h: int) -> Pictures:
    u, v = coords(w, h)
    r = np.hypot(u - 0.5, v - 0.5) * 2
    rgb = flat(h, w, (0.86, 0.26, 0.38), 0.85 + 0.2 * fbm(rng, w, h, 6, 6, 3))
    rgb = mixed(rgb, (0.97, 0.72, 0.76), 0.7 * smooth(0.3, 1.0, r))
    rgb = mixed(rgb, (0.93, 0.78, 0.25), smooth(0.26, 0.16, r))
    return rgb, np.full((h, w), 0.6), np.zeros((h, w))


def net(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """A crow net: thin cords knotted aslant, the dark of what lies under it between them, dirty."""
    u, v = coords(w, h)
    wobble = 0.012 * noise(rng, w, h, 7, 7)
    a, b = ((u + v + wobble) * 22) % 1, ((u - v + wobble) * 22) % 1
    cord = np.maximum(smooth(0.30, 0.16, np.abs(a - 0.5)), smooth(0.30, 0.16, np.abs(b - 0.5)))
    knot = smooth(0.30, 0.16, np.hypot(a - 0.5, b - 0.5))
    rgb = flat(h, w, (0.16, 0.16, 0.155), 1 + 0.4 * fbm(rng, w, h, 5, 5, 3))
    rgb = mixed(rgb, flat(h, w, (0.88, 0.88, 0.86), 0.85 + 0.15 * noise(rng, w, h, 40, 40)), cord)
    rgb = mixed(rgb, (1.0, 1.0, 0.98), 0.6 * knot)
    rgb = mixed(rgb, SOOT, 0.45 * np.clip(0.1 + 0.8 * fbm(rng, w, h, 4, 4, 4), 0, 1))
    return rgb, np.full((h, w), 0.85), np.zeros((h, w))


def glass(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """A parked van's windows: dark, dusted, the rain's runs dried on them."""
    rgb = flat(h, w, (0.075, 0.095, 0.110), 1 + 0.12 * fbm(rng, w, h, 3, 3, 3))
    dust = np.clip(0.25 + 0.6 * fbm(rng, w, h, 5, 4, 4) + 0.3 * noise(rng, w, h, w // 5, 2), 0, 1)
    return mixed(rgb, DUST, 0.20 * dust), np.clip(0.08 + 0.35 * dust, 0, 1), np.zeros((h, w))


def lamp(rng: np.random.Generator, w: int, h: int, colour: tuple[float, float, float]) -> Pictures:
    """A lamp's lens: ribs over the reflector, dark round the edge, dulled."""
    u, v = coords(w, h)
    ribs = 0.5 + 0.5 * np.cos(u * 2 * np.pi * 12)
    edge = np.minimum(np.minimum(u, 1 - u) * 6, np.minimum(v, 1 - v) * 5)
    rgb = flat(h, w, colour, (0.70 + 0.3 * ribs) * (0.45 + 0.55 * np.clip(edge, 0, 1)))
    rgb = mixed(rgb, DUST, 0.25 * np.clip(0.4 + fbm(rng, w, h, 4, 3, 3), 0, 1))
    return rgb, np.full((h, w), 0.22), np.zeros((h, w))


def lens(rng: np.random.Generator, w: int, h: int) -> Pictures:
    return lamp(rng, w, h, (0.84, 0.87, 0.88))


def tail(rng: np.random.Generator, w: int, h: int) -> Pictures:
    return lamp(rng, w, h, (0.62, 0.07, 0.055))


def reflector(rng: np.random.Generator, w: int, h: int) -> Pictures:
    return lamp(rng, w, h, (0.90, 0.42, 0.06))


def plate(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """A 軽's yellow plate, blank, with its two bolts and a dusty rim."""
    u, v = coords(w, h)
    rgb = flat(h, w, (0.89, 0.72, 0.13), 0.96 + 0.05 * fbm(rng, w, h, 4, 3, 3))
    for x in (0.22, 0.78):
        rgb = mixed(rgb, (0.45, 0.45, 0.44), smooth(0.030, 0.020, np.hypot(u - x, (v - 0.86) * 0.67)))
    dust = np.clip(smooth(0.5, 0.0, v) + 0.4 * fbm(rng, w, h, 6, 4, 3), 0, 1)
    return mixed(rgb, DUST, 0.35 * dust), np.full((h, w), 0.5), np.zeros((h, w))


SURFACES = {
    "enamel": enamel,
    "plastic": plastic,
    "steel": steel,
    "rubber": rubber,
    "dark": dark,
    "bin": bin_,
    "lid": lid,
    "red": red,
    "orange": orange,
    "wood": wood,
    "pot": pot,
    "soil": soil,
    "leaf": leaf_young,
    "leafDark": leaf_old,
    "flower": flower,
    "net": net,
    "glass": glass,
    "lens": lens,
    "tail": tail,
    "plate": plate,
    "reflector": reflector,
}


def main() -> None:
    rgb = np.ones((PARTS_HEIGHT, PARTS_WIDTH, 3)) * 0.5
    rough, metal = np.ones((PARTS_HEIGHT, PARTS_WIDTH)), np.zeros((PARTS_HEIGHT, PARTS_WIDTH))
    for i, (name, (x0, y0, x1, y1)) in enumerate(PARTS.items()):
        box = np.s_[y0:y1, x0:x1]
        rgb[box], rough[box], metal[box] = SURFACES[name](np.random.default_rng(SEED + i), x1 - x0, y1 - y0)
    packed = to_image(np.stack((np.ones_like(rough), rough, metal), axis=2))
    write(OUT / "street_parts.jpg", to_image(rgb))
    half = (PARTS_WIDTH // 2, PARTS_HEIGHT // 2)
    write(OUT / "street_parts_rough.jpg", packed.resize(half, Image.Resampling.BOX))
    skin, dull = paint(KEI, SEED + 60)
    write(OUT / "kei_skin.jpg", skin)
    write(OUT / "kei_rough.jpg", dull.resize((dull.width // 2, dull.height // 2), Image.Resampling.BOX))


if __name__ == "__main__":
    main()
