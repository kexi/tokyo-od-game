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
"""The worn skins of the trucks, the city bus and the ambulance (scripts/blender/{truck,bus,ambulance}.py).

Writes to assets/heavy/textures/:
  <name>_skin.jpg, <name>_rough.jpg   five flat views of the body (vehicle_layout.py): paint, aluminium,
                                      livery and lettering, with the dirt and the damage where they arise
  <name>_glass.jpg                    the same views of the glass: what stands behind it, dust, wiper sweep
  wheel_truck.jpg, wheel_bus.jpg, wheel_van.jpg   a wheel's outside (upper square) and the tread (strip below)
  chassis.jpg, zinc.jpg, deck.jpg     repeating metres of frame paint, galvanised steel and deck boards
  grille10.jpg, grille8.jpg, louvre.jpg           what is cut into the skins

Nothing on them is a real maker's, an operator's or a brigade's: no badge, name or emblem.

Usage:
    uv run scripts/textures/heavy_wear.py [contact-sheet.png]
"""

from __future__ import annotations

import sys
from collections.abc import Callable, Sequence
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

SCRIPTS_DIR = Path(__file__).resolve().parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from bus_textures import CORAL, TEAL, wave_top  # noqa: E402
from car_textures import get_noto_font  # noqa: E402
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
from vehicle_layout import AMBULANCE, CITY_BUS, FLATBED, WING_VAN, Layout  # noqa: E402
from vehicle_wear import CHIP, FILM, SOOT, View, chips, polar, ring_noise, shut  # noqa: E402

OUT = SCRIPTS_DIR.parents[1] / "assets" / "heavy" / "textures"
ALU = np.array((0.76, 0.78, 0.80))
RED = (0.76, 0.055, 0.09)
FAR = 9.0  # m: farther than any gap

Painted = tuple[Field, Field, Field, Field]  # colour, seams (m to the nearest), rust starts, dust falls from


class Face:
    """A view with the vehicle's own coordinates at every texel: along (z, or x of an end) and height."""

    def __init__(self, layout: Layout, name: str, seed: int) -> None:
        self.layout, self.name, self.view = layout, name, View(layout, name)
        self.rng = np.random.default_rng(seed + sum(map(ord, name)))
        self.w, self.h, self.k = self.view.w, self.view.h, self.view.k
        if name in ("left", "right", "top"):
            self.s = self.view.a + layout.z0
        else:
            self.s = self.view.a - layout.half
        self.y = self.view.b + (layout.y0 if name != "top" else -layout.half)

    def noise(self, along: float, up: float, octaves: int = 3) -> Field:
        """Noise with cells of about these metres."""
        nx, ny = max(2, round(self.w / self.k / along)), max(2, round(self.h / self.k / up))
        return fbm(self.rng, self.w, self.h, nx, ny, octaves)

    def blank(self, value: float = 0.0) -> Field:
        return np.full((self.h, self.w), value)

    def near(self, level: float, width: float) -> Field:
        """1 on a level line `width` metres thick (never less than a texel)."""
        return (np.abs(self.y - level) < max(width / 2, 0.6 / self.k)).astype(float)

    def lettering(self, text: str, at: tuple[float, float], tall: float, spacing: float = 0.0) -> Field:
        """Text centred at (along, height), `tall` metres high, as it reads from outside."""
        k = 4
        font = get_noto_font(int(tall * self.k * k * 1.15), bold=True)
        gap = spacing * self.k * k
        wide = sum(font.getlength(c) for c in text) + gap * (len(text) - 1)
        im = Image.new("L", (int(wide) + 8, int(tall * self.k * k * 1.7)), 0)
        d, x = ImageDraw.Draw(im), 4.0
        for c in text:
            d.text((x, im.height / 2), c, font=font, fill=255, anchor="lm")
            x += font.getlength(c) + gap
        im = im.resize((im.width // k, im.height // k), Image.Resampling.LANCZOS)
        # The left side and the tail are seen with their first axis running right to left.
        if self.name in ("left", "rear"):
            im = im.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        out = self.blank()
        s0 = self.s[0, 0]
        cx = int((at[0] - s0) * self.k)
        cy = int(self.h - (at[1] - self.y[-1, 0]) * self.k)
        x0, y0 = cx - im.width // 2, cy - im.height // 2
        part = np.asarray(im).astype(float) / 255
        xa, xb, ya, yb = max(0, x0), min(self.w, x0 + im.width), max(0, y0), min(self.h, y0 + im.height)
        out[ya:yb, xa:xb] = part[ya - y0 : yb - y0, xa - x0 : xb - x0]
        return out


def seams(face: Face, at: Sequence[float], low: float, high: float) -> Field:
    """Metres to the nearest of these upright joints between two heights."""
    d = face.blank(FAR)
    for s in at:
        d = np.where((face.y > low) & (face.y < high), np.minimum(d, np.abs(face.s - s)), d)
    return d


def level(face: Face, y: float, a: float, b: float) -> Field:
    return np.where((face.s > a) & (face.s < b), np.abs(face.y - y), FAR)


def rivets(face: Face, lines: Field, pitch: float) -> Field:
    """Rivet heads along the lines marked by `lines`."""
    n = max(3, round(pitch * face.k))
    iy, ix = np.mgrid[0 : face.h, 0 : face.w]
    dots = lines * (((ix % n) < 2) & ((iy % n) < 2))
    return np.clip(blur(dots, 0.7) * 3.0, 0, 1)


# ---------------------------------------------------------------- weather


def weathered(face: Face, painted: Painted, rise: float, scuffs: tuple[float, float]) -> tuple[Field, Field]:
    """What years on the road do to a clean side. `rise`: how high the road film climbs (m); `scuffs`:
    the heights between which things have been rubbed along it."""
    rgb, joint, start, falls = painted
    layout, rng, w, h, k = face.layout, face.rng, face.w, face.h, face.k
    side = face.name in ("left", "right")
    foot = layout.y0
    up = (face.y - foot) / rise
    film = 0.72 * np.clip(1 - up * (1.1 + 0.5 * face.noise(1.1, 0.7)), 0, 1) ** 1.5
    if side:
        for wheel in layout.wheels:
            back, over = wheel - face.s, face.y - layout.hub_y
            r = np.hypot(back, over)
            fan = smooth(layout.arch * 0.95, layout.arch * 1.1, r) * np.clip(1.1 - (r - layout.arch) / 0.75, 0, 1)
            fan *= smooth(-0.10, 0.35, back) * (1 - smooth(0.0, 0.55, over))
            film = np.maximum(film, 0.92 * fan * (0.65 + 0.5 * face.noise(0.16, 0.24)))
            film = np.maximum(film, 0.5 * bump(r, layout.arch + 0.012, 0.03))
    else:
        film *= 1.15
    film = np.maximum(film, 0.10 + 0.10 * face.noise(1.6, 0.9))
    splash = specks(rng, w, h, 0.18) * np.clip(1.2 - up, 0, 1) ** 1.4 * np.clip(0.6 + face.noise(0.5, 0.5), 0, 1)
    film = np.clip(film + 0.45 * splash, 0, 1)

    # Rain washes the roof's dust down from every edge that holds it.
    source = falls * np.clip(noise(rng, w, h, max(8, int(w / 5)), 2) * 1.7 - 0.45, 0, 1)
    trail = blur(runs(source, int(0.55 * k)), 0.9, 0)
    trail *= np.clip(0.55 + 0.6 * face.noise(0.10, 0.5), 0, 1)

    gap, shade = shut(face.view, joint)
    count = 24 if layout is AMBULANCE else 90  # the brigade touches its paint up
    band = smooth(scuffs[0] - 0.1, scuffs[0] + 0.1, face.y) * (1 - smooth(scuffs[1] - 0.15, scuffs[1] + 0.15, face.y))
    where = np.clip(0.25 + face.noise(0.9, 0.5), 0, 1)
    long = scratches(rng, w, h, 60, (0.02, 0.16), 0.0, 0.05) * band * where
    deep = scratches(rng, w, h, 10, (0.02, 0.10), 0.0, 0.04, 2.0) * band
    fine = 0.5 * scratches(rng, w, h, 160, (0.004, 0.03), 0.0, 0.5)
    knocked = chips(rng, face.view, np.clip(band * 0.25 + 0.7 * shade, 0, 1), count, (0.004, 0.012))

    rgb = rgb * (1 - 0.26 * shade)[:, :, None] * (0.97 + 0.035 * face.noise(1.5, 1.0))[:, :, None]
    rgb = mixed(rgb, (0.95, 0.95, 0.94), np.clip(0.34 * long + 0.2 * fine, 0, 1))
    rgb = mixed(rgb, CHIP, np.clip(0.75 * knocked + 0.7 * deep, 0, 1))
    seeds = np.clip(start + 0.8 * knocked * (face.noise(0.6, 0.4) > 0.25), 0, 1)
    rgb = rusted(rng, rgb, 0.8 * seeds, int(0.16 * k))
    rgb = mixed(rgb, (0.27, 0.25, 0.22), 0.34 * trail)
    rgb = mixed(rgb, FILM, np.clip(0.86 * film, 0, 1))
    if layout.exhaust and face.name == "rear":
        ex, ey = layout.exhaust
        soot = np.exp(-(((face.s - ex) / 0.24) ** 2) - ((face.y - ey - 0.1) / 0.22) ** 2)
        rgb = mixed(rgb, SOOT, 0.6 * soot)
    if face.name == "front":
        flies = chips(
            rng,
            face.view,
            np.clip(1.1 - np.abs(face.y - foot - 1.2) / 1.5, 0, 1),
            70 if layout is AMBULANCE else 240,
            (0.002, 0.005),
        )
        rgb = mixed(rgb, (0.20, 0.17, 0.10), 0.65 * flies)
    rgb = mixed(rgb, (0.035, 0.035, 0.04), gap)
    dull = np.clip(film + 0.5 * trail + 0.8 * gap + 0.4 * long + knocked + seeds, 0, 1)
    return rgb, dull


def roof(face: Face, rgb: Field, joint: Field) -> tuple[Field, Field]:
    """A roof nobody washes: dust in sheets, dried puddles, what the birds and the trees leave."""
    rng, w, h = face.rng, face.w, face.h
    lie = np.clip(0.34 + 0.28 * face.noise(1.2, 0.8, 4), 0, 1)
    pool = patches(face.noise(0.9, 0.7, 4), 0.16, 0.05)
    edge = np.clip(1 - np.abs(blur(pool, 2) - 0.5) * 4, 0, 1)
    branch = scratches(rng, w, h, 80, (0.02, 0.12), 0.0, 0.12)
    gap, shade = shut(face.view, joint)
    droppings = patches(face.noise(0.09, 0.09, 2), 0.0012, 0.03)
    rgb = rgb * (1 - 0.3 * shade)[:, :, None]
    rgb = mixed(rgb, (0.62, 0.59, 0.52), np.clip(0.75 * lie, 0, 1))
    rgb = mixed(rgb, (0.38, 0.36, 0.31), np.clip(0.16 * blur(pool, 3) + 0.22 * edge, 0, 1))
    rgb = mixed(rgb, (0.85, 0.84, 0.80), 0.4 * branch)
    rgb = mixed(rgb, (0.90, 0.89, 0.82), 0.8 * droppings)
    rgb = mixed(rgb, (0.05, 0.05, 0.05), gap)
    return rgb, np.clip(0.4 + lie + gap, 0, 1)


# ---------------------------------------------------------------- the trucks


def cab_side(face: Face, rgb: Field) -> tuple[Field, Field, Field]:
    layout = face.layout
    x = layout.extra
    cab = face.s > x["cab"] - 0.02
    joint = np.where(cab, seams(face, layout.shuts, layout.y0 + 0.5, x["head"] + 0.04), FAR)
    joint = np.minimum(joint, level(face, x["head"] + 0.04, layout.shuts[1], layout.shuts[0]))
    joint = np.minimum(joint, level(face, layout.belt[0][1] - 0.36, layout.shuts[1], layout.shuts[0]) + 0.002)
    start = face.blank()
    for z, y in layout.handles:
        start = np.maximum(start, 0.5 * np.exp(-(((face.s - z) / 0.05) ** 2) - ((face.y - y + 0.05) / 0.02) ** 2))
    foot = np.clip(1 - (face.y - layout.y0 - 0.45) / 0.16, 0, 1) * cab
    start = np.maximum(start, foot * patches(face.noise(0.16, 0.10), 0.09, 0.05))
    # Boots on the way up wear the paint of the sill dull.
    tread = np.exp(-(((face.s - sum(layout.shuts) / 2) / 0.32) ** 2) - ((face.y - layout.y0 - 0.62) / 0.10) ** 2)
    rgb = mixed(rgb, (0.42, 0.41, 0.40), 0.6 * tread * np.clip(0.5 + face.noise(0.1, 0.1), 0, 1))
    falls = np.where(cab, face.near(layout.belt[0][1], 0.01), 0.0)
    return joint, start, falls + 0.0 * rgb[:, :, 0]


def wing_side(face: Face) -> Painted:
    """The aluminium wing van: the wing above, the drop side below it, rails, latches, rivets."""
    x = face.layout.extra
    y, z = face.y, face.s
    box = z < x["box"]
    rgb = np.where(box[:, :, None], ALU, 1.0) * np.ones((face.h, face.w, 3))
    joint, start, falls = cab_side(face, rgb)
    top = face.layout.y1
    dent = face.noise(0.9, 0.7, 2)
    rgb *= np.where(box, 1 + 0.05 * dent, 1.0)[:, :, None]
    # Extruded planks: a fine shadow every 150 mm of the wing, wider ones on the drop side.
    plank = 0.5 + 0.5 * np.cos((y - x["gate"]) / 0.15 * 2 * np.pi)
    rgb *= np.where(box & (y > x["gate"]), 1 - 0.10 * plank**14, 1.0)[:, :, None]
    drop = 0.5 + 0.5 * np.cos((y - x["floor"]) / 0.22 * 2 * np.pi)
    rgb *= np.where(box & (y < x["gate"]), 1 - 0.16 * drop**10, 1.0)[:, :, None]
    rail = box & ((y > top - 0.17) | (y < x["floor"] + 0.09) | (np.abs(y - x["gate"]) < 0.045))
    rgb = np.where(rail[:, :, None], rgb * 0.84, rgb)
    z0 = face.layout.z0
    ribs = [z0 + 0.05, *np.arange(z0 + 1.62, x["box"] - 0.4, 1.62), x["box"] - 0.05]
    d = np.min([np.abs(z - r) for r in ribs], axis=0)
    post = box & (d < 0.035) & (y > x["gate"])
    rgb = np.where(post[:, :, None], rgb * 0.90, rgb)
    joint = np.minimum(joint, np.where(box, np.minimum(np.abs(y - x["gate"]), np.abs(y - x["floor"] - 0.09)), FAR))
    joint = np.minimum(joint, np.where(box & (y < x["gate"]), np.min([np.abs(z - r) for r in ribs[::2]], axis=0), FAR))
    lines = ((np.abs(y - top + 0.17) < 0.012) | (d < 0.012)) & box
    heads = rivets(face, lines.astype(float), 0.10)
    rgb = mixed(rgb, (0.50, 0.51, 0.53), 0.7 * heads)
    # Steel latches on the aluminium: where they bolt on, rust comes out and runs.
    latch = face.blank()
    for r in ribs:
        latch = np.maximum(latch, np.exp(-(((z - r) / 0.035) ** 2) - ((y - x["gate"] + 0.05) / 0.045) ** 2))
    start = np.maximum(start, latch * np.clip(0.2 + face.noise(1.1, 0.5), 0, 1))
    start = np.maximum(start, box * patches(face.noise(0.5, 0.2), 0.02, 0.04) * (y < x["floor"] + 0.2))
    falls = np.maximum(falls, box * np.maximum(face.near(top - 0.17, 0.012), 0.8 * face.near(x["gate"], 0.012)))
    # A dock's rubber has blacked the lower rail, a branch has scored the wing's upper edge.
    rgb = mixed(rgb, (0.10, 0.10, 0.10), 0.5 * box * bump(y, x["floor"] + 0.05, 0.05) * (face.noise(0.8, 0.2) > 0.35))
    return rgb, joint, start, falls


def flat_side(face: Face) -> Painted:
    x = face.layout.extra
    y, z = face.y, face.s
    box = z < x["box"]
    rgb = np.where(box[:, :, None], ALU * 1.02, 1.0) * np.ones((face.h, face.w, 3))
    joint, start, falls = cab_side(face, rgb)
    third = (x["gate"] - x["floor"] - 0.10) / 3
    d = np.min([np.abs(y - x["floor"] - 0.10 - third * i) for i in range(4)], axis=0)
    joint = np.minimum(joint, np.where(box, d, FAR))
    # Chains and pallets go over the gates: bright scores down them, black rubber along the top.
    down = scratches(face.rng, face.w, face.h, 160, (0.003, 0.02), 1.5, 0.25) * box
    rgb = mixed(rgb, (0.97, 0.97, 0.98), 0.6 * down)
    rgb = mixed(rgb, (0.12, 0.12, 0.12), 0.5 * box * bump(y, x["gate"] - 0.03, 0.05) * (face.noise(0.4, 0.2) > 0.2))
    start = np.maximum(start, box * (y < x["floor"] + 0.12) * patches(face.noise(0.25, 0.10), 0.12, 0.05))
    return rgb, joint, start, np.maximum(falls, box * face.near(x["gate"], 0.01))


def truck_end(face: Face) -> Painted:
    layout = face.layout
    x = layout.extra
    y, s = face.y, face.s
    rgb = np.ones((face.h, face.w, 3))
    joint, start, falls = face.blank(FAR), face.blank(), face.blank()
    if face.name == "front":
        # The van's bulkhead shows above and beside the cab; the front panel lifts for the oil and water.
        cab_top = 3.08 if layout is WING_VAN else 9.0
        rgb = np.where((y > cab_top)[:, :, None], np.ones(3), rgb)
        sill = layout.belt[0][1] - 0.24
        joint = np.minimum(level(face, sill, -1.02, 1.02), seams(face, (-1.02, 1.02), layout.y0 + 0.55, sill))
        falls = face.near(sill + 0.10, 0.01) * (np.abs(s) < 1.0)
        start = patches(face.noise(0.3, 0.2), 0.010, 0.03) * (y < sill)
        return rgb, joint, start, falls
    rgb *= ALU
    if layout is WING_VAN:
        joint = np.minimum(np.abs(s) + 0.0, np.minimum(np.abs(np.abs(s) - 1.16), np.abs(y - layout.y1 + 0.13)))
        frame = (np.abs(s) > 1.16) | (y > layout.y1 - 0.13) | (y < x["floor"] + 0.08)
        rgb = np.where(frame[:, :, None], rgb * 0.82, rgb)
        rods = np.min([np.abs(np.abs(s) - r) for r in (0.30, 0.92)], axis=0)
        # The lock rods swing against the doors, and what they rub off rusts.
        rgb = mixed(rgb, (0.92, 0.93, 0.95), 0.4 * bump(rods, 0.05, 0.02) * np.clip(face.noise(0.3, 0.6), 0, 1))
        for hinge in (x["floor"] + 0.4, (x["floor"] + layout.y1) / 2, layout.y1 - 0.4):
            start = np.maximum(start, 0.7 * np.exp(-(((np.abs(s) - 1.12) / 0.04) ** 2) - ((y - hinge) / 0.05) ** 2))
        falls = np.maximum(
            face.near(layout.y1 - 0.13, 0.012), 0.5 * face.near(x["floor"] + 0.45, 0.012) * (rods < 0.06)
        )
    else:
        third = (x["gate"] - x["floor"] - 0.10) / 3
        joint = np.min([np.abs(y - x["floor"] - 0.10 - third * i) for i in range(4)], axis=0)
        falls = face.near(x["gate"], 0.01)
        start = (y < x["floor"] + 0.12) * patches(face.noise(0.25, 0.10), 0.14, 0.05)
    return rgb, joint, start, falls


# ---------------------------------------------------------------- the bus


def bus_livery(face: Face, t: Field) -> Field:
    """Ivory over a teal skirt with a coral line; t: 0 at the front, 1 at the rear."""
    rgb = np.ones((face.h, face.w, 3)) * np.array((0.945, 0.94, 0.915))
    tops = np.interp(t, np.linspace(0, 1, 200), [wave_top(v) for v in np.linspace(0, 1, 200)])
    soft = 0.5 / face.k
    rgb = mixed(rgb, np.array(CORAL[:3]) / 255, bump_box(face.y, tops + 0.07, tops + 0.10, soft))
    return mixed(rgb, np.array(TEAL[:3]) / 255, 1 - smooth(-soft, soft, face.y - tops))


def bump_box(y: Field, a: Field | float, b: Field | float, soft: float) -> Field:
    return smooth(-soft, soft, y - a) * (1 - smooth(-soft, soft, y - b))


def bus_side(face: Face) -> Painted:
    layout = face.layout
    y, z = face.y, face.s
    rgb = bus_livery(face, (layout.z1 - z) / layout.length)
    lids = (
        (4.6, 3.55, 1.95, 0.9, -0.85, -1.75, -3.25, -4.25) if face.name == "right" else (1.95, 0.9, -1.75, -3.25, -4.25)
    )
    joint = np.minimum(
        seams(face, lids, 0.30, 1.02), np.minimum(level(face, 1.02, -5.0, 5.0), level(face, 2.72, -5.1, 5.1))
    )
    start = 0.8 * patches(face.noise(0.35, 0.10), 0.10, 0.05) * (y < 0.36)
    for lid in lids:
        start = np.maximum(start, 0.55 * np.exp(-(((z - lid) / 0.02) ** 2) - ((y - 0.40) / 0.05) ** 2))
    if face.name == "right":  # the diesel's lid and its spills
        d = np.maximum(np.abs(z + 1.25), np.abs(y - 0.72)) - 0.13
        joint = np.minimum(joint, np.abs(d))
        spill = runs(((np.abs(z + 1.25) < 0.10) & (np.abs(y - 0.58) < 0.01)).astype(float), int(0.25 * face.k))
        rgb = mixed(rgb, (0.16, 0.15, 0.13), 0.45 * blur(spill, 2.0, 0) * np.clip(0.5 + face.noise(0.05, 0.4), 0, 1))
        logo = face.lettering("ノンステップバス", (-1.25, 1.14), 0.11)
    else:
        logo = face.lettering("ノンステップバス", (-1.25, 1.14), 0.11)
    rgb = mixed(rgb, np.array(TEAL[:3]) / 255, logo)
    falls = np.maximum(face.near(2.72, 0.012), 0.9 * face.near(1.28, 0.012) * (np.abs(z + 0.1) < 4.8))
    return rgb, joint, start, falls


def bus_end(face: Face) -> Painted:
    front = face.name == "front"
    rgb = bus_livery(face, face.blank(0.0 if front else 1.0))
    if front:
        joint = np.minimum(level(face, 0.95, -1.05, 1.05), seams(face, (-1.05, 1.05), 0.30, 0.95))
        return rgb, joint, face.blank(), face.near(1.10, 0.01)
    joint = np.minimum(level(face, 1.92, -0.92, 0.92), seams(face, (-0.92, 0.92), 0.60, 1.92))
    start = patches(face.noise(0.2, 0.15), 0.03, 0.04) * (np.minimum(joint, FAR) < 0.05)
    # The engine breathes out here: the tail is the dirtiest side of a bus.
    warm = np.exp(-((face.s / 0.8) ** 2) - ((face.y - 1.5) / 0.5) ** 2)
    rgb = mixed(rgb, SOOT, 0.35 * warm * np.clip(0.6 + face.noise(0.3, 0.3), 0, 1))
    return rgb, joint, start, np.maximum(face.near(1.92, 0.01), face.near(2.72, 0.012))


# ---------------------------------------------------------------- the ambulance


def ambulance_side(face: Face) -> Painted:
    layout = face.layout
    y, z = face.y, face.s
    rgb = np.ones((face.h, face.w, 3)) * 0.965
    soft = 0.5 / face.k
    long = smooth(-2.72, -2.70, z) * (1 - smooth(1.965, 1.985, z))
    rgb = mixed(rgb, RED, long * bump_box(y, 0.90, 1.06, soft))
    rgb = mixed(rgb, RED, long * bump_box(y, 0.83, 0.855, soft))
    rgb = mixed(rgb, RED, face.lettering("救急", (-0.10, 2.17), 0.25, 0.06))
    rgb = mixed(rgb, RED, face.lettering("AMBULANCE", (-1.55, 2.17), 0.16, 0.03))
    joint = seams(face, (layout.shuts[0],), 0.50, 1.22)
    joint = np.minimum(joint, seams(face, layout.shuts[1:2], 0.50, 1.98))
    if face.name == "left":  # the sliding door for the crew, and its rail
        joint = np.minimum(joint, seams(face, layout.shuts[2:], 0.50, 1.98))
        joint = np.minimum(joint, level(face, 1.98, layout.shuts[2], layout.shuts[1]))
        joint = np.minimum(joint, level(face, 1.24, -2.45, layout.shuts[2]))
    else:
        d = np.maximum(np.abs(z - 0.55), np.abs(y - 0.98)) - 0.09
        joint = np.minimum(joint, np.abs(d))
    joint = np.minimum(joint, level(face, 0.52, -1.2, 1.3))
    start = face.blank()
    for at, up in layout.handles[: 2 if face.name == "left" else 1]:
        start = np.maximum(start, 0.3 * np.exp(-(((z - at) / 0.05) ** 2) - ((y - up + 0.03) / 0.015) ** 2))
    falls = np.maximum(face.near(1.36, 0.01) * (z < 0.7), face.near(2.33, 0.01) * (z < 0.9))
    return rgb, joint, start * 0.5, 0.7 * falls


def ambulance_end(face: Face) -> Painted:
    s, y = face.s, face.y
    rgb = np.ones((face.h, face.w, 3)) * 0.965
    soft = 0.5 / face.k
    if face.name == "front":
        return rgb, level(face, 0.72, -0.75, 0.75), face.blank(), face.blank()
    rgb = mixed(rgb, RED, bump_box(y, 0.90, 1.06, soft) + bump_box(y, 0.83, 0.855, soft))
    rgb = mixed(rgb, RED, face.lettering("救急", (0.42, 1.22), 0.17, 0.02))
    joint = np.where((np.abs(s) < 0.80) & (y > 0.62) & (y < 2.22), np.abs(np.abs(s) - 0.78), FAR)
    joint = np.minimum(joint, np.minimum(level(face, 2.20, -0.78, 0.78), level(face, 0.64, -0.78, 0.78)))
    return rgb, joint, face.blank(), 0.7 * np.maximum(face.near(2.20, 0.01), face.near(1.34, 0.01) * (np.abs(s) < 0.62))


# ---------------------------------------------------------------- sheets

Side = Callable[[Face], Painted]
KINDS: dict[str, tuple[Layout, Side, Side, float, tuple[float, float], int]] = {
    "truck10t": (WING_VAN, wing_side, truck_end, 1.7, (1.1, 1.8), 210),
    "truck8t": (FLATBED, flat_side, truck_end, 1.3, (0.8, 1.4), 220),
    "bus": (CITY_BUS, bus_side, bus_end, 0.95, (0.3, 1.0), 230),
    "ambulance": (AMBULANCE, ambulance_side, ambulance_end, 0.50, (0.5, 0.95), 240),
}


def roof_of(face: Face) -> tuple[Field, Field]:
    layout = face.layout
    z, x = face.s, face.y
    rgb = np.ones((face.h, face.w, 3)) * 0.97
    joint = face.blank(FAR)
    if "box" in layout.extra:
        box = z < layout.extra["box"]
        rgb = np.where(box[:, :, None], ALU, rgb)
        if layout is WING_VAN:
            joint = np.where(box, np.minimum(np.abs(np.abs(x) - 0.12), np.abs((z + 5.99) % 1.62 - 0.81)), FAR)
        cab = np.clip((z - layout.extra["box"]) / 0.3, 0, 1)
        out, dull = roof(face, rgb, joint)
        return mixed(out, rgb[-1, -1], 0.35 * cab), dull
    if layout is CITY_BUS:
        rgb *= np.array((0.975, 0.97, 0.945))
        joint = np.minimum(np.abs((z + 5.25) % 1.5 - 0.75), np.abs(np.abs(x) - 0.98))
        return roof(face, rgb, joint)
    # The ambulance is washed at the station every day: little dust, a bonnet with 救急 for the mirrors.
    front = z > 1.0
    letters = face.blank()
    word = Image.new("L", (int(0.92 * face.k), int(0.40 * face.k)), 0)
    font = get_noto_font(int(0.36 * face.k), bold=True)
    ImageDraw.Draw(word).text((word.width / 2, word.height / 2), "救急", font=font, fill=255, anchor="mm")
    # Seen in the mirror of the car ahead: written mirrored for someone who stands before the bonnet,
    # upright toward the windscreen. The picture's first axis is z, its second x.
    turned = np.asarray(word.transpose(Image.Transpose.FLIP_LEFT_RIGHT)).astype(float) / 255
    turned = np.rot90(turned)[:, :]
    cy, cx = face.h // 2, int((2.40 - layout.z0) * face.k)
    hh, ww = turned.shape
    letters[cy - hh // 2 : cy - hh // 2 + hh, cx - ww // 2 : cx - ww // 2 + ww] = turned
    rgb = mixed(rgb, RED, letters)
    joint = np.where(front & (z > 2.02) & (z < 2.72), np.abs(np.abs(x) - 0.80), FAR)
    joint = np.minimum(joint, np.where(~front, np.abs((z + 2.8) % 1.2 - 0.6), FAR))
    out, dull = roof(face, rgb, joint)
    return rgb * 0.62 + out * 0.38, dull * 0.6


def skin(name: str) -> dict[str, Image.Image]:
    layout, side, end, rise, scuffs, seed = KINDS[name]
    w, h = layout.size_px
    rgb = np.ones((h, w, 3)) * 0.9
    dull = np.zeros((h, w, 1)) + 0.2
    for view in ("left", "right", "front", "rear", "top", "spare"):
        face = Face(layout, view, seed)
        if view in ("left", "right"):
            colour, matt = weathered(face, side(face), rise, scuffs)
        elif view in ("front", "rear"):
            colour, matt = weathered(face, end(face), rise * 0.8, scuffs)
        elif view == "top":
            colour, matt = roof_of(face)
        else:
            lie = np.clip(0.2 + 0.25 * face.noise(0.3, 0.3), 0, 1)
            ground = ALU if layout is FLATBED else np.ones(3) * 0.95
            colour, matt = mixed(np.ones((face.h, face.w, 3)) * ground, FILM, 0.5 * lie), lie
        face.view.put(rgb, colour)
        face.view.put(dull, matt[:, :, None])
    d = dull[:, :, 0]
    packed = np.stack((np.ones_like(d), 0.42 + 0.58 * d, 1 - 0.85 * d), axis=2)
    rough = to_image(packed).resize((w // 4, h // 4), Image.Resampling.BOX)
    return {f"{name}_skin.jpg": to_image(rgb), f"{name}_rough.jpg": rough, f"{name}_glass.jpg": glass(name)}


# ---------------------------------------------------------------- glass


def blob(s: Field, y: Field, at: tuple[float, float], half: tuple[float, float], round_: float = 0.05) -> Field:
    dx, dy = np.abs(s - at[0]) - half[0] + round_, np.abs(y - at[1]) - half[1] + round_
    d = np.hypot(np.maximum(dx, 0), np.maximum(dy, 0)) + np.minimum(np.maximum(dx, dy), 0) - round_
    return 1 - smooth(-0.012, 0.012, d)


def glass(name: str) -> Image.Image:
    """Dark glass with the cabin behind it drawn in: a driver's seat and wheel, a bus's seats and poles."""
    layout, _, _, _, _, seed = KINDS[name]
    small = Layout(**{**layout.__dict__, "wide": 1024})
    w, h = small.size_px
    sheet = np.ones((h, w, 3)) * np.array((0.07, 0.085, 0.10))
    for view in ("left", "right", "front", "rear", "top", "spare"):
        face = Face(small, view, seed + 7)
        s, y = face.s, face.y
        rgb = np.ones((face.h, face.w, 3)) * np.array((0.055, 0.068, 0.080))
        side = view in ("left", "right")
        dust = np.clip(0.10 + 0.08 * face.noise(0.6, 0.5), 0, 1)
        if name == "bus" and view != "top":
            sky = smooth(1.9, 2.5, y)
            rgb = mixed(rgb, (0.17, 0.19, 0.20), 0.8 * sky)
            if side:
                rgb = mixed(rgb, (0.55, 0.56, 0.52), 0.55 * bump(y, 2.40, 0.03))  # the ceiling's lamps
                for i, z in enumerate(np.arange(-4.4, 4.0, 0.78)):
                    if view == "left" and (-0.75 < z < 0.75 or z > 3.5):
                        continue
                    seat = blob(s, y, (z, 1.40), (0.10, 0.34), 0.08)
                    rgb = mixed(rgb, (0.055, 0.14, 0.20) if i % 5 else (0.24, 0.13, 0.07), 0.9 * seat)
                    if i % 2:
                        rgb = mixed(rgb, (0.62, 0.40, 0.10), 0.75 * (np.abs(s - z - 0.18) < 0.018))
                straps = ((s * 100).astype(int) % 26 < 4) & (y > 2.03) & (y < 2.18)
                rgb = mixed(rgb, (0.50, 0.50, 0.47), 0.55 * straps)
            if view == "front":
                rgb = mixed(rgb, (0.10, 0.11, 0.12), blob(s, y, (0.0, 1.18), (1.2, 0.16)))
                rgb = mixed(rgb, (0.03, 0.03, 0.035), blob(s, y, (-0.62, 1.62), (0.24, 0.42), 0.15))
                wheel = np.abs(np.hypot((s + 0.62), (y - 1.36) * 1.6) - 0.23) < 0.016
                rgb = mixed(rgb, (0.16, 0.16, 0.17), 0.9 * wheel)
                rgb = mixed(rgb, (0.24, 0.26, 0.27), blob(s, y, (0.30, 1.42), (0.13, 0.20)))  # the fare box
        elif side:
            for z, up in seats_of(name):
                rgb = mixed(rgb, (0.022, 0.024, 0.028), blob(s, y, (z, up), (0.09, 0.34), 0.07))
                rgb = mixed(rgb, (0.022, 0.024, 0.028), blob(s, y, (z - 0.02, up + 0.46), (0.05, 0.09), 0.04))
        elif view == "front":
            sill = layout.belt[-1][1] + (0.0 if name != "ambulance" else 0.22)
            rgb = mixed(rgb, (0.10, 0.11, 0.12), 1 - smooth(sill - 0.08, sill + 0.0, y))
            for x0 in (-0.52, 0.52):
                rgb = mixed(rgb, (0.022, 0.024, 0.028), blob(s, y, (x0, sill + 0.10), (0.24, 0.42), 0.14))
                rgb = mixed(rgb, (0.022, 0.024, 0.028), blob(s, y, (x0, sill + 0.58), (0.13, 0.09), 0.05))
            wheel = np.abs(np.hypot(s + 0.52, (y - sill - 0.02) * 1.8) - 0.21) < 0.016
            rgb = mixed(rgb, (0.15, 0.15, 0.16), 0.9 * wheel)
        if view == "front":
            foot = float(layout.belt[-1][1]) - (0.24 if name != "ambulance" else 0.0)
            swept = face.blank()
            for pivot in (0.05, -0.95):
                r, a = np.hypot(s - pivot, y - foot), np.arctan2(y - foot, s - pivot)
                arc = (
                    smooth(0.16, 0.20, r)
                    * (1 - smooth(0.84, 0.87, r))
                    * smooth(0.04, 0.1, a)
                    * (1 - smooth(1.9, 2.0, a))
                )
                swept = np.maximum(swept, arc)
                dust += 0.16 * bump(r, 0.86, 0.014) * (a > 0.04) * (a < 2.0)
            dust = dust * (2.3 - 2.0 * swept)
        if side:
            belt = np.interp(s, [p[0] for p in layout.belt], [p[1] for p in layout.belt])
            dust += 0.25 * np.clip(1 - (y - belt) / 0.16, 0, 1) ** 2
        streak = runs(face.near(layout.y1 - 0.62, 0.01) * np.clip(noise(face.rng, face.w, face.h, 160, 2), 0, 1), 90)
        dust = np.clip(dust * (0.6 if name == "ambulance" else 1.0) + 0.10 * streak, 0, 0.7)
        face.view.put(sheet, mixed(rgb, (0.50, 0.47, 0.41), 0.75 * dust))
    return to_image(sheet)


def seats_of(name: str) -> list[tuple[float, float]]:
    return {"truck10t": [(4.72, 2.02)], "truck8t": [(3.24, 1.70)], "ambulance": [(1.02, 1.40)]}[name]


# ---------------------------------------------------------------- wheels


def wheel(seed: int, disc: float, colour: tuple[float, float, float], holes: int, nuts: int, van: bool) -> Image.Image:
    """`disc`: the rim's radius over the tyre's. A steel disc rusts where stones have chipped it, at the
    nuts and under the rim's lip, and the brakes blacken it from the middle out."""
    rng = np.random.default_rng(seed)
    n = 512
    r, a = polar(n)
    rubber = 0.075 + 0.02 * ring_noise(rng, r, a, 5, 40)
    ring = np.zeros((n, n))
    for at in (0.70, 0.90, 0.955) if not van else (0.72, 0.93):
        ring = np.maximum(ring, bump(r, at, 0.006))
    rubber = rubber * (1 + 1.1 * ring)
    blocks = (np.sin(a * 60) > 0.2) & (r > 0.945)
    rubber = np.where(blocks, rubber * 0.55, rubber)
    letters = (
        (np.abs(r - 0.80) < 0.028) & (ring_noise(rng, r, a, 2, 120) > 0.12) & (np.abs(np.sin(a * 1.5 + 0.4)) < 0.38)
    )
    rubber = np.where(letters, rubber * 1.6, rubber)
    rgb = np.repeat(rubber[:, :, None], 3, axis=2) * np.array((1.0, 1.0, 1.03))
    dust = np.clip(0.30 + 0.45 * ring_noise(rng, r, a, 3, 8) + 0.35 * smooth(0.8, 1.0, r), 0, 1)
    rgb = mixed(rgb, (0.34, 0.30, 0.25), 0.42 * dust)
    kerbed = scratches(rng, n, n, 60, (0.02, 0.09), 0.0, 1.6) * (r > 0.80) * (ring_noise(rng, r, a, 2, 5) > 0.1)
    rgb = mixed(rgb, (0.32, 0.31, 0.30), 0.5 * kerbed)

    q = r / disc
    face = np.ones((n, n, 3)) * np.asarray(colour)
    face *= (0.93 + 0.07 * np.cos(q * 9))[:, :, None]
    lip = bump(q, 0.965, 0.022)
    well = bump(q, 0.875, 0.045)
    face *= (1 - 0.55 * well)[:, :, None]
    hole = np.zeros((n, n))
    for i in range(holes):
        t = 2 * np.pi * (i + 0.5) / holes
        along, across = r * np.cos(a - t), r * np.sin(a - t)
        d = np.hypot((along - 0.62 * disc) / 0.085, across / (0.115 if not van else 0.075)) * (0.62 / disc)
        hole = np.maximum(hole, 1 - smooth(0.92, 1.05, d))
    bolt = np.zeros((n, n))
    for i in range(nuts):
        t = 2 * np.pi * i / nuts
        d = np.hypot(r * np.cos(a - t) - 0.42 * disc, r * np.sin(a - t))
        bolt = np.maximum(bolt, np.exp(-((d / (0.035 * disc / 0.55)) ** 2)))
    brake = np.clip(0.75 - 0.75 * q + 0.35 * ring_noise(rng, r, a, 3, 7), 0, 1) + 0.5 * well
    face = mixed(face, (0.17, 0.13, 0.10), np.clip(0.55 * brake, 0, 0.8))
    chip = patches(ring_noise(rng, r, a, 14, 34), 0.045, 0.05) * smooth(0.45, 0.9, q)
    seep = np.clip(blur(bolt, 5) * 1.4 - 0.3, 0, 1) * np.clip(0.4 + ring_noise(rng, r, a, 2, 5), 0, 1)
    face = rusted(
        rng, face, np.clip(0.8 * chip + 0.65 * seep + 0.55 * lip * (ring_noise(rng, r, a, 2, 14) > 0.15), 0, 1)
    )
    face = mixed(face, (0.46, 0.41, 0.34), 0.30 * np.clip(0.4 + ring_noise(rng, r, a, 4, 10), 0, 1))
    face = mixed(face, (0.030, 0.030, 0.032), hole)
    rgb = np.where((r < disc)[:, :, None], face, rgb)
    rgb = mixed(rgb, (0.02, 0.02, 0.02), 0.8 * bump(r, disc + 0.004, 0.006))

    # The tread: grooves round the tyre, sipes across it, stones caught in them, one shoulder worn.
    th = 128
    u, v = coords(n, th)
    tread = np.ones((th, n)) * 0.105 + 0.015 * fbm(rng, n, th, 24, 8, 3)
    wander = 0.012 * np.sin(u * 2 * np.pi * 8)
    for at in (0.24, 0.41, 0.59, 0.76):
        tread *= 1 - 0.75 * bump(v, at + wander, 0.016)
    cross = smooth(0.80, 0.95, np.sin((u * 16 + 1.2 * np.abs(v - 0.5)) * 2 * np.pi)) * (np.abs(v - 0.5) > 0.29)
    tread *= 1 - 0.7 * cross
    strip = mixed(
        np.repeat(tread[:, :, None], 3, axis=2),
        (0.33, 0.29, 0.24),
        0.40 * np.clip(fbm(rng, n, th, 9, 4, 4) + 0.35, 0, 1),
    )
    return to_image(np.concatenate((rgb, strip)))


# ---------------------------------------------------------------- what repeats


def tiled(a: Field, share: float = 0.12) -> Field:
    """A field whose left and right, top and bottom meet: its far edge faded into its near one."""
    h, w = a.shape[:2]
    for axis, n in ((0, h), (1, w)):
        m = int(n * share)
        t = np.linspace(0, 1, m).reshape((-1, 1, 1) if axis == 0 else (1, -1, 1))
        t = t if a.ndim == 3 else t[:, :, 0] if axis == 0 else t[:, :, 0].reshape(1, -1) * 0 + np.linspace(0, 1, m)
        a = np.swapaxes(a, 0, axis)
        t = np.swapaxes(t, 0, axis) if axis else t
        head = a[:m] * t + a[-m:] * (1 - t)
        a = np.concatenate((head, a[m:-m]))
        a = np.swapaxes(a, 0, axis)
    return a


def chassis(seed: int) -> Image.Image:
    """Frame paint: black once, dusted brown, oily in places, rusting from the stone chips."""
    rng = np.random.default_rng(seed)
    n = 580
    rgb = np.ones((n, n, 3)) * 0.085 * (1 + 0.25 * fbm(rng, n, n, 5, 5, 4))[:, :, None]
    rgb = rusted(rng, rgb, 0.85 * patches(fbm(rng, n, n, 11, 11, 4), 0.09, 0.07), 30)
    rgb = mixed(rgb, (0.36, 0.32, 0.26), 0.42 * np.clip(0.35 + fbm(rng, n, n, 4, 4, 4), 0, 1))
    rgb = mixed(rgb, (0.03, 0.028, 0.025), 0.6 * patches(fbm(rng, n, n, 5, 3, 3), 0.12, 0.10))
    return to_image(tiled(rgb)).resize((512, 512))


def zinc(seed: int) -> Image.Image:
    """Galvanised steel: spangles, white bloom, grey handling scuffs, rust where the zinc is gone."""
    rng = np.random.default_rng(seed)
    n = 580
    cells = np.round(fbm(rng, n, n, 40, 40, 1) * 3) / 3
    rgb = np.ones((n, n, 3)) * np.array((0.66, 0.68, 0.70)) * (0.93 + 0.07 * cells)[:, :, None]
    rgb = mixed(rgb, (0.84, 0.85, 0.85), 0.5 * patches(fbm(rng, n, n, 7, 7, 4), 0.14, 0.10))
    rgb = mixed(rgb, (0.90, 0.91, 0.92), 0.6 * scratches(rng, n, n, 160, (0.02, 0.14), 0.0, 0.7))
    rgb = mixed(rgb, (0.30, 0.29, 0.27), 0.45 * patches(fbm(rng, n, n, 5, 9, 4), 0.18, 0.12))
    rgb = rusted(rng, rgb, 0.8 * patches(fbm(rng, n, n, 9, 9, 4), 0.022, 0.04), 45)
    return to_image(tiled(rgb)).resize((512, 512))


def deck(seed: int) -> Image.Image:
    """Hardwood boards along the deck (u), 150 mm each: gouged by pallets, grey where the rain stands."""
    rng = np.random.default_rng(seed)
    n = 580
    u, v = coords(n, n)
    board = np.floor(v * 8).astype(int)
    tone = rng.uniform(0.75, 1.2, 9)[board]
    grain = fbm(rng, n, n, 4, 150, 3)
    rgb = np.array((0.40, 0.29, 0.20)) * (tone * (1 + 0.18 * grain))[:, :, None]
    rgb = mixed(rgb, (0.45, 0.43, 0.40), 0.6 * np.clip(0.25 + fbm(rng, n, n, 3, 6, 4), 0, 1))
    rgb = mixed(rgb, (0.62, 0.50, 0.36), 0.7 * scratches(rng, n, n, 90, (0.04, 0.3), 0.0, 0.12, 1.6))
    rgb = mixed(rgb, (0.09, 0.08, 0.07), 0.6 * patches(fbm(rng, n, n, 6, 6, 4), 0.07, 0.07))
    gap = bump(v * 8 % 1, 0.0, 0.05) + bump(v * 8 % 1, 1.0, 0.05)
    rgb = mixed(rgb, (0.04, 0.035, 0.03), np.clip(gap, 0, 1))
    del u
    return to_image(tiled(rgb, 0.06)).resize((512, 512))


def grille(seed: int, slats: int, bright: float) -> Image.Image:
    """A truck's grille: slats with the dark between them, flies and dust on their edges."""
    rng = np.random.default_rng(seed)
    w, h = 512, 192
    u, v = coords(w, h)
    p = (v * slats) % 1
    body = smooth(0.30, 0.38, p) * (1 - smooth(0.93, 0.99, p))
    lit = body * (0.55 + 0.45 * smooth(0.4, 0.9, p))
    rgb = np.ones((h, w, 3)) * 0.022
    rgb = mixed(rgb, np.ones(3) * bright, lit)
    ribs = bump((u * 9) % 1, 0.5, 0.035) * (1 - body)
    rgb = mixed(rgb, (0.10, 0.10, 0.11), ribs)
    rim = np.minimum(np.minimum(u, 1 - u) * w / h, np.minimum(v, 1 - v))
    rgb = mixed(rgb, np.ones(3) * (bright * 1.25), bump(rim, 0.03, 0.018))
    rgb = mixed(rgb, (0.33, 0.29, 0.23), 0.5 * np.clip(0.3 + fbm(rng, w, h, 6, 4, 4), 0, 1) * (0.4 + 0.6 * body))
    rgb = mixed(rgb, (0.14, 0.11, 0.06), 0.8 * specks(rng, w, h, 0.03, (0.7, 1.3)))
    rgb = mixed(rgb, (0.75, 0.75, 0.74), 0.5 * scratches(rng, w, h, 50, (0.01, 0.05), 0, 0.5) * body)
    return to_image(rgb)


def louvre(seed: int) -> Image.Image:
    rng = np.random.default_rng(seed)
    w, h = 512, 160
    u, v = coords(w, h)
    p = (u * 34) % 1
    rgb = np.ones((h, w, 3)) * 0.02
    rgb = mixed(rgb, (0.17, 0.175, 0.185), smooth(0.42, 0.5, p) * (1 - smooth(0.9, 0.98, p)))
    rgb = mixed(rgb, (0.30, 0.27, 0.23), 0.6 * np.clip(0.3 + fbm(rng, w, h, 5, 3, 4), 0, 1))
    rgb = mixed(rgb, SOOT, 0.4 * (1 - v))
    del u
    return to_image(rgb)


def main() -> None:
    made: dict[str, Image.Image] = {
        "wheel_truck.jpg": wheel(301, 0.565, (0.80, 0.80, 0.77), 8, 10, van=False),
        "wheel_bus.jpg": wheel(302, 0.607, (0.66, 0.68, 0.70), 10, 10, van=False),
        "wheel_van.jpg": wheel(303, 0.560, (0.62, 0.64, 0.67), 12, 6, van=True),
        "chassis.jpg": chassis(311),
        "zinc.jpg": zinc(312),
        "deck.jpg": deck(313),
        "grille10.jpg": grille(321, 7, 0.42),
        "grille8.jpg": grille(322, 5, 0.16),
        "louvre.jpg": louvre(323),
    }
    with ProcessPoolExecutor(4) as pool:
        for sheets in pool.map(skin, KINDS):
            made.update(sheets)
    for name, image in made.items():
        write(OUT / name, image)
        print(f"{name}: {image.width}×{image.height}, {(OUT / name).stat().st_size / 1024:.0f} KB")
    if len(sys.argv) > 1:
        cell = 480
        rows = -(-len(made) // 4)
        sheet = Image.new("RGB", (4 * cell, rows * cell), (90, 90, 90))
        for i, image in enumerate(made.values()):
            thumb = image.convert("RGB")
            thumb.thumbnail((cell - 6, cell - 6))
            sheet.paste(thumb, (i % 4 * cell + 3, i // 4 * cell + 3))
        sheet.save(sys.argv[1])


if __name__ == "__main__":
    main()
