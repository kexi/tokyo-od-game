# /// script
# requires-python = ">=3.11"
# dependencies = [
#     "pillow>=10.0.0",
#     "numpy>=1.26.0",
# ]
# [tool.uv]
# exclude-newer = "2026-10-03T00:00:00Z"
# ///
"""What poles, signals, sign posts and rooftop plant are made of, as years outdoors leave it.

Writes assets/posts/textures/post_parts.jpg and post_parts_rough.jpg (places: post_cells.py). The two poles are
wrapped whole, so that their dirt is where it belongs: splashes and moss at the foot, the scars of bicycle locks
and torn-off bills at hand height, rust below each fitting. The rest are samples (street_wear.py's surfaces and
some of its own).

Usage: uv run scripts/textures/post_wear.py   (`just make-post-wear`)
Knowledge: knowledge/street-things-models.md
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fields import (  # noqa: E402
    Field,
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
from post_cells import CELLS, SIZE  # noqa: E402
from street_wear import DUST, SOOT, Pictures, dark, flat, painted, plastic, steel  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "assets" / "posts" / "textures"
POLE = json.loads((ROOT / "assets" / "poles" / "pole.json").read_text())
BURIED = 0.3  # m of the shaft under the ground (scripts/blender/utility_pole.py)
SEED = 20261224
MOSS = (0.22, 0.27, 0.13)
GLUE = (0.80, 0.78, 0.71)


def bills(rng: np.random.Generator, u: Field, v: Field, rgb: Field, low: float, high: float, wide: float) -> Field:
    """What torn-off bills leave between two heights (shares of v): paper's corners, glue, clean squares."""
    h, w = u.shape
    for _ in range(9):
        a, b = rng.uniform(0, 1), rng.uniform(low, high)
        half, tall = wide * rng.uniform(0.5, 1.1), (high - low) * rng.uniform(0.06, 0.16)
        across = np.abs((u - a + 0.5) % 1 - 0.5) / half
        square = smooth(1.0, 0.9, across) * smooth(1.0, 0.93, np.abs(v - b) / tall)
        torn = np.clip(square * smooth(-0.1, 0.25, fbm(rng, w, h, 14, 60, 4) - rng.uniform(-0.1, 0.35)), 0, 1)
        rgb = mixed(rgb, GLUE, 0.28 * square * rng.uniform(0.3, 1.0))
        rgb = mixed(rgb, (0.90, 0.89, 0.85), 0.75 * torn)
    return rgb


def shaft(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """Spun concrete, from 0.3 m under the ground to its top."""
    u, v = coords(w, h)
    length = POLE["height"] + BURIED
    y = v * length - BURIED
    rgb = flat(h, w, (0.655, 0.645, 0.615), 0.95 + 0.05 * fbm(rng, w, h, 5, 40, 4) + 0.02 * noise(rng, w, h, 96, 900))
    rgb = mixed(rgb, (0.78, 0.77, 0.73), 0.45 * patches(fbm(rng, w, h, 6, 26, 5), 0.25, 0.25))
    rgb = mixed(rgb, (0.33, 0.32, 0.30), 0.8 * specks(rng, w, h, 0.012, (0.5, 0.9)))  # air holes
    for seam in (0.27, 0.77):  # where the two halves of the mould met
        rgb = mixed(rgb, (0.46, 0.45, 0.42), 0.4 * bump(u, seam, 0.006) * (0.6 + 0.4 * noise(rng, w, h, 3, 60)))
    # Rain draws soot down the side it falls on, all the way from the top.
    drip = np.clip(noise(rng, w, h, 34, 7) * 0.75 + 0.45 * fbm(rng, w, h, 4, 5, 3) - 0.05, 0, 1)
    rgb = mixed(rgb, SOOT, 0.62 * drip * (0.45 + 0.55 * smooth(1.5, 9.0, y)))
    rgb = mixed(rgb, (0.85, 0.84, 0.80), 0.4 * np.clip(noise(rng, w, h, 40, 6) - 0.45, 0, 1) * 2)
    crack = scratches(rng, w, h, 60, (0.10, 0.60), np.pi / 2, 0.25)
    rgb = mixed(rgb, (0.27, 0.26, 0.24), 0.65 * crack)
    # Each fitting's rust, running down from where it is: the bands, the rack, the step bolts on ±X.
    sick = np.zeros((h, w))
    high, low, steps = POLE["high"], POLE["low"], POLE["steps"]
    rings = [high["armY"], high["armY"] - 0.55, max(low["y"]) + 0.07, min(low["y"]) - 0.07]
    rings += [POLE["transformer"]["y"] - 0.25, POLE["transformer"]["y"] + 0.25]
    for at in rings:
        ragged = np.clip(0.35 + noise(rng, w, h, 26, 4), 0, 1)
        sick = np.maximum(sick, bump(y, at - 0.03, 0.035) * ragged)
    at, k = steps["from"], 0
    while at < min(low["y"]) - 0.42:
        aside = np.abs((u - (0.0 if k % 2 == 0 else 0.5) + 0.5) % 1 - 0.5) * 1.0
        sick = np.maximum(sick, smooth(0.030, 0.012, np.hypot(aside, (y - at) * 0.9)) * rng.uniform(0.5, 1.0))
        at, k = at + steps["pitch"], k + 1
    rgb = rusted(rng, rgb, 0.62 * sick, 60)
    rgb = bills(rng, u, v, rgb, (2.05 + BURIED) / length, (2.6 + BURIED) / length, 0.10)
    # The street's own dirt: a car's splashes, dogs, moss in the damp at the foot.
    foot = np.clip(smooth(1.4, 0.05, y + 0.45 * fbm(rng, w, h, 7, 30, 4)), 0, 1)
    rgb = mixed(rgb, (0.24, 0.225, 0.20), 0.6 * foot)
    damp = patches(fbm(rng, w, h, 9, 60, 5), 0.35, 0.2)
    rgb = mixed(rgb, MOSS, 0.42 * damp * smooth(0.45, 0.05, y))
    return rgb, np.clip(0.84 + 0.12 * drip, 0, 1), np.zeros((h, w))


def post(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """A galvanised steel pole: dull with streaks, scarred at hand height, rusted where it leaves the ground."""
    u, v = coords(w, h)
    spangle = noise(rng, w, h, 60, 520)
    rgb = flat(h, w, (0.585, 0.60, 0.61), 0.96 + 0.035 * spangle + 0.05 * fbm(rng, w, h, 3, 20, 4))
    bloom = patches(fbm(rng, w, h, 6, 30, 5), 0.20, 0.2)
    rgb = mixed(rgb, (0.76, 0.77, 0.765), 0.45 * bloom)
    drip = np.clip(noise(rng, w, h, 26, 6) * 0.8 + 0.35 * fbm(rng, w, h, 4, 6, 3) - 0.08, 0, 1)
    rgb = mixed(rgb, SOOT, 0.5 * drip)
    rgb = bills(rng, u, v, rgb, 0.17, 0.27, 0.16)
    lock = scratches(rng, w, h, 160, (0.06, 0.35), 0.0, 0.5) * bump(v, 0.13, 0.05)
    rgb = mixed(rgb, (0.80, 0.81, 0.82), 0.7 * lock)
    seam = smooth(0.985, 0.992, v)
    foot = np.clip(smooth(0.075, 0.004, v + 0.02 * fbm(rng, w, h, 9, 60, 4)), 0, 1)
    sick = np.maximum(
        patches(fbm(rng, w, h, 14, 70, 5), 0.015, 0.03),
        foot * np.clip(0.55 + 0.9 * fbm(rng, w, h, 12, 80, 4), 0, 1),
    )
    sick = np.maximum(sick, specks(rng, w, h, 0.012, (0.8, 1.5, 2.6)) * patches(fbm(rng, w, h, 4, 16, 3), 0.3, 0.2))
    rgb = rusted(rng, rgb, 0.92 * sick, 70)
    rgb = rusted(rng, rgb, 0.5 * seam * np.clip(0.3 + noise(rng, w, h, 20, 4), 0, 1), 90)
    rgb = mixed(rgb, DUST, 0.35 * smooth(0.12, 0.0, v))
    return rgb, np.clip(0.46 + 0.25 * bloom + 0.25 * drip + 0.4 * sick, 0, 1), np.clip(0.6 - 0.5 * drip - sick, 0, 1)


def band(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """The yellow and black sleeve against cars: stripes at 45° that meet round the pole, scraped and peeling."""
    u, v = coords(w, h)
    b = POLE["band"]
    y = v * (b["to"] - b["from"])
    stripe = 2 * b["stripe"]
    turn = (y + u * 4 * stripe) / stripe  # two pairs of stripes to a turn
    edge = np.abs((turn % 1) - 0.5)  # 0.5 on the line between two colours
    is_black = (np.floor(turn) % 2 == 1)[:, :, None]
    pale = np.clip(0.3 + 0.8 * fbm(rng, w, h, 4, 6, 4), 0, 1)
    yellow = mixed(flat(h, w, (0.86, 0.66, 0.06), 1 + 0.03 * noise(rng, w, h, 60, 90)), (0.86, 0.78, 0.42), 0.45 * pale)
    black = mixed(flat(h, w, (0.085, 0.085, 0.085), 1 + 0.2 * fbm(rng, w, h, 5, 5, 3)), (0.34, 0.33, 0.31), 0.5 * pale)
    rgb = np.where(is_black, black, yellow)
    rgb = mixed(rgb, (0.20, 0.17, 0.08), 0.5 * smooth(0.488, 0.5, edge))
    bare = np.maximum(
        patches(fbm(rng, w, h, 13, 20, 5), 0.045, 0.02),
        smooth(0.03, 0.0, np.minimum(v, 1 - v)) * np.clip(0.2 + noise(rng, w, h, 22, 3), 0, 1),
    )
    rgb = mixed(rgb, (0.60, 0.59, 0.56), 0.9 * bare)
    rub = scratches(rng, w, h, 110, (0.03, 0.16), 0.0, 0.25) * bump(v, 0.33, 0.25)  # bumpers and handlebars
    rgb = mixed(rgb, (0.66, 0.64, 0.58), 0.7 * rub)
    foot = np.clip(smooth(0.55, 0.0, v + 0.25 * fbm(rng, w, h, 7, 6, 4)), 0, 1)
    rgb = mixed(rgb, (0.23, 0.21, 0.18), 0.55 * foot)
    drip = np.clip(noise(rng, w, h, 30, 3) - 0.15, 0, 1)
    return mixed(rgb, SOOT, 0.4 * drip), np.clip(0.5 + 0.3 * pale + 0.2 * foot, 0, 1), np.zeros((h, w))


def porcelain(rng: np.random.Generator, w: int, h: int) -> Pictures:
    rgb = flat(h, w, (0.80, 0.80, 0.775), 0.97 + 0.03 * fbm(rng, w, h, 3, 3, 3))
    film = np.clip(0.2 + 0.8 * fbm(rng, w, h, 5, 5, 4), 0, 1)
    rgb = mixed(rgb, SOOT, 0.5 * film)
    return rgb, np.clip(0.18 + 0.5 * film, 0, 1), np.zeros((h, w))


def concrete(rng: np.random.Generator, w: int, h: int, colour: tuple[float, float, float], stain: float) -> Pictures:
    """Mortar or concrete left to the rain: dark runs, patched cracks, lichen."""
    rgb = flat(h, w, colour, 0.95 + 0.06 * fbm(rng, w, h, 5, 5, 5) + 0.025 * noise(rng, w, h, w // 3, h // 3))
    rgb = mixed(rgb, tuple(0.55 * c + 0.40 for c in colour), 0.4 * patches(fbm(rng, w, h, 4, 4, 5), 0.25, 0.25))
    drip = np.clip(noise(rng, w, h, 26, 3) * 0.7 + 0.6 * fbm(rng, w, h, 4, 2, 4), 0, 1)
    rgb = mixed(rgb, SOOT, stain * drip)
    crack = scratches(rng, w, h, 26, (0.08, 0.4), 0.0, 1.0)
    rgb = mixed(rgb, (0.24, 0.235, 0.22), 0.55 * crack)
    rgb = mixed(rgb, MOSS, 0.30 * patches(fbm(rng, w, h, 9, 9, 5), 0.05, 0.22))
    rgb = mixed(rgb, (0.35, 0.34, 0.32), 0.6 * specks(rng, w, h, 0.02, (0.6, 1.1)))
    return rgb, np.full((h, w), 0.93), np.zeros((h, w))


def frp(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """A water tank's panels: chalked, their fibres showing, green where the sun does not dry them."""
    rgb = flat(h, w, (0.73, 0.715, 0.62), 0.96 + 0.04 * fbm(rng, w, h, 4, 4, 3))
    fibre = scratches(rng, w, h, 700, (0.01, 0.05), 0.0, np.pi)
    rgb = mixed(rgb, (0.82, 0.81, 0.74), 0.35 * fibre)
    drip = np.clip(noise(rng, w, h, 30, 3) * 0.8 + 0.4 * fbm(rng, w, h, 4, 3, 3), 0, 1)
    rgb = mixed(rgb, (0.30, 0.31, 0.25), 0.55 * drip)
    rgb = mixed(rgb, MOSS, 0.30 * patches(fbm(rng, w, h, 7, 6, 5), 0.08, 0.25))
    return rgb, np.clip(0.55 + 0.3 * drip, 0, 1), np.zeros((h, w))


def fin(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """A heat exchanger behind its guard: thin upright fins, some bent flat, felted with dust."""
    u, _ = coords(w, h)
    lines = 0.5 + 0.5 * np.cos(2 * np.pi * (u * 48 + 0.10 * noise(rng, w, h, 9, 9)))
    bent = patches(fbm(rng, w, h, 8, 10, 4), 0.08, 0.05)
    rgb = flat(h, w, (0.34, 0.35, 0.355), 0.45 + 0.75 * (lines * (1 - bent) + 0.8 * bent))
    rgb = mixed(rgb, DUST, 0.6 * np.clip(0.15 + fbm(rng, w, h, 5, 5, 4), 0, 1))
    rgb = rusted(rng, rgb, 0.8 * patches(fbm(rng, w, h, 9, 8, 5), 0.03, 0.05), 30)
    return rgb, np.full((h, w), 0.7), 0.35 * lines


def tank(rng: np.random.Generator, w: int, h: int) -> Pictures:
    return painted(rng, w, h, (0.545, 0.575, 0.58), 1.3, 0.35)


def signal_grey(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """Painted aluminium: it chalks and streaks, its chips are bright and do not rust."""
    rgb = flat(h, w, (0.665, 0.685, 0.70), 0.97 + 0.03 * fbm(rng, w, h, 4, 4, 3))
    pale = np.clip(0.25 + 0.8 * fbm(rng, w, h, 3, 3, 4), 0, 1)
    rgb = mixed(rgb, (0.80, 0.81, 0.81), 0.45 * pale)
    drip = np.clip(noise(rng, w, h, 44, 3) * 0.8 + 0.5 * fbm(rng, w, h, 5, 2, 3) - 0.05, 0, 1)
    rgb = mixed(rgb, SOOT, 0.58 * drip)
    spots = specks(rng, w, h, 0.006, (0.8, 1.4, 2.2)) * patches(fbm(rng, w, h, 4, 4, 3), 0.3, 0.2)
    rgb = mixed(rgb, (0.86, 0.87, 0.88), 0.8 * spots)
    stain = np.clip(runs(patches(fbm(rng, w, h, 16, 14, 4), 0.004, 0.01), 60), 0, 1)
    rgb = mixed(rgb, (0.42, 0.27, 0.17), 0.45 * stain)  # its steel bolts bleed on it
    return rgb, np.clip(0.42 + 0.2 * pale + 0.3 * drip, 0, 1), np.zeros((h, w))


def sheet(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """The back of a sign: bare aluminium gone dull, its rivets' stains, handling scratches."""
    rgb = flat(h, w, (0.60, 0.615, 0.625), 0.96 + 0.03 * noise(rng, w, h, 90, 3) + 0.05 * fbm(rng, w, h, 4, 4, 4))
    white = patches(fbm(rng, w, h, 9, 8, 5), 0.14, 0.12)
    rgb = mixed(rgb, (0.80, 0.81, 0.80), 0.55 * white)
    drip = np.clip(noise(rng, w, h, 30, 3) * 0.8 + 0.4 * fbm(rng, w, h, 4, 2, 3), 0, 1)
    rgb = mixed(rgb, SOOT, 0.42 * drip)
    rgb = mixed(rgb, (0.84, 0.85, 0.86), 0.6 * scratches(rng, w, h, 60, (0.03, 0.2), 0.3, 0.9))
    return rgb, np.clip(0.42 + 0.3 * white + 0.3 * drip, 0, 1), np.clip(0.75 - 0.6 * drip - 0.4 * white, 0, 1)


def iron(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """Old galvanised brackets: grey-brown, their zinc gone at the edges."""
    rgb, rough, metal = steel(rng, w, h)
    sore = patches(fbm(rng, w, h, 10, 7, 5), 0.13, 0.10)
    return rusted(rng, 0.82 * rgb, 0.85 * sore, 26), np.clip(rough + 0.3 * sore, 0, 1), np.clip(metal - sore, 0, 1)


def key(rng: np.random.Generator, w: int, h: int) -> Pictures:
    """A push button, polished in its middle by thousands of fingers."""
    u, v = coords(w, h)
    worn = smooth(0.42, 0.1, np.hypot(u - 0.5, v - 0.5))
    rgb = flat(h, w, (0.87, 0.80, 0.55), 0.94 + 0.05 * fbm(rng, w, h, 3, 3, 3))
    rgb = mixed(rgb, (0.94, 0.90, 0.72), 0.6 * worn)
    rgb = mixed(rgb, SOOT, 0.4 * (1 - worn) * np.clip(0.3 + fbm(rng, w, h, 4, 4, 3), 0, 1))
    return rgb, 0.55 - 0.3 * worn, np.zeros((h, w))


SURFACES = {
    "shaft": shaft,
    "post": post,
    "band": band,
    "porcelain": porcelain,
    "black": dark,
    "cream": plastic,
    "tank": tank,
    "iron": iron,
    "sheet": sheet,
    "steel": steel,
    "paint": signal_grey,
    "wall": lambda rng, w, h: concrete(rng, w, h, (0.655, 0.64, 0.60), 0.55),
    "slab": lambda rng, w, h: concrete(rng, w, h, (0.54, 0.535, 0.51), 0.45),
    "unit": lambda rng, w, h: painted(rng, w, h, (0.70, 0.695, 0.655), 1.6, 0.35),
    "frp": frp,
    "fin": fin,
    "frame": lambda rng, w, h: painted(rng, w, h, (0.40, 0.425, 0.435), 4.5, 0.3),
    "door": lambda rng, w, h: painted(rng, w, h, (0.43, 0.475, 0.50), 2.0, 0.3),
    "key": key,
}


def main() -> None:
    rgb = np.full((SIZE, SIZE, 3), 0.5)
    rough, metal = np.ones((SIZE, SIZE)), np.zeros((SIZE, SIZE))
    for i, (name, (x0, y0, x1, y1)) in enumerate(CELLS.items()):
        box = np.s_[y0:y1, x0:x1]
        rgb[box], rough[box], metal[box] = SURFACES[name](np.random.default_rng(SEED + i), x1 - x0, y1 - y0)
    write(OUT / "post_parts.jpg", to_image(rgb))
    packed = to_image(np.stack((np.ones_like(rough), rough, metal), axis=2))
    write(OUT / "post_parts_rough.jpg", packed.resize((SIZE // 2, SIZE // 2), Image.Resampling.BOX))


if __name__ == "__main__":
    main()
