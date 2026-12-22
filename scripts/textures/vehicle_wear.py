# /// script
# requires-python = ">=3.11"
# dependencies = [
#     "pillow>=10.0.0",
#     "numpy>=1.26.0",
# ]
# [tool.uv]
# exclude-newer = "2026-10-03T00:00:00Z"
# ///
"""Vehicle surfaces as they look in use: paint with road film, stone chips and scratches where a car
gets them, dusty glass, brake dust on the wheels, worn plastic and seats, hazed lamps.

    uv run scripts/textures/vehicle_wear.py [preview.png]

The paint is a multiplier (white = clean), because the game gives each car its colour. Beside it goes a
roughness and metalness picture: dirt is matt and hides the metallic flakes. The model scripts place
both by scripts/textures/vehicle_layout.py. No photographs, no real makes or marks.
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parent))

from fields import (  # noqa: E402
    Field,
    blur,
    bump,
    coords,
    fbm,
    mixed,
    noise,
    normal_map,
    patches,
    runs,
    rusted,
    sample,
    scratches,
    smooth,
    specks,
    to_image,
    write,
)
from vehicle_layout import HATCHBACK, Layout  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "assets" / "car" / "textures"

FILM = (0.60, 0.53, 0.44)  # what road film leaves of the paint's colour
SOOT = (0.24, 0.23, 0.22)
CHIP = (0.34, 0.33, 0.33)  # primer grey seen through the paint


# ---------------------------------------------------------------- paint


class View:
    """One flat view of the body: metres a (across) and b (up) at every texel."""

    def __init__(self, layout: Layout, name: str) -> None:
        self.layout, self.name = layout, name
        mw, mh = layout.size_m
        w, h = layout.size_px
        self.k = w / mw
        ox, oy = layout.origin(name)
        ew, eh = layout.extent(name)
        self.x0, self.x1 = round(ox * self.k), round((ox + ew) * self.k)
        self.y0, self.y1 = round(h - (oy + eh) / mh * h), round(h - oy / mh * h)
        self.w, self.h = self.x1 - self.x0, self.y1 - self.y0
        u, v = coords(self.w, self.h)
        self.a, self.b = u * ew, v * eh

    def put(self, sheet: Field, part: Field) -> None:
        """Into the sheet, its edge carried on into the gap round it."""
        m = 5
        padded = np.pad(part, ((m, m), (m, m), (0, 0)), mode="edge")
        y0, x0 = max(0, self.y0 - m), max(0, self.x0 - m)
        y1, x1 = min(sheet.shape[0], self.y1 + m), min(sheet.shape[1], self.x1 + m)
        sheet[y0:y1, x0:x1] = padded[y0 - self.y0 + m : y1 - self.y0 + m, x0 - self.x0 + m : x1 - self.x0 + m]


def chips(rng: np.random.Generator, view: View, where: Field, count: int, size: tuple[float, float]) -> Field:
    """Spots where the paint is knocked off, thrown by `where` (0…1 = how likely there)."""
    out = np.zeros((view.h, view.w))
    done = 0
    for _ in range(count * 40):
        if done >= count:
            break
        x, y = rng.integers(0, view.w), rng.integers(0, view.h)
        if rng.random() > where[y, x]:
            continue
        done += 1
        r = rng.uniform(*size) * view.k
        n = int(np.ceil(r)) + 1
        ys, xs = np.mgrid[max(0, y - n) : min(view.h, y + n + 1), max(0, x - n) : min(view.w, x + n + 1)]
        squash = rng.uniform(0.5, 1.0)
        d = np.hypot((xs - x) * squash, ys - y)
        spot = np.clip(r - d + 0.5, 0, 1) * rng.uniform(0.5, 1.0)
        out[ys, xs] = np.maximum(out[ys, xs], spot)
    return out


def shut(view: View, d: Field) -> tuple[Field, Field]:
    """A panel gap from the distance (m) to it: the dark line and the shade beside it."""
    return np.clip(1.25 - d / 0.0034, 0, 1), np.exp(-((d / 0.016) ** 2))


def side_view(rng: np.random.Generator, layout: Layout, view: View) -> tuple[Field, Field]:
    z, y = view.a + layout.z0, view.b + layout.y0
    w, h = view.w, view.h
    belt = np.interp(z, [p[0] for p in layout.belt], [p[1] for p in layout.belt])
    rgb = np.ones((h, w, 3)) * (0.975 + 0.02 * fbm(rng, w, h, 5, 3, 3))[:, :, None]

    # Road film from the sill up, higher behind each wheel, where the tyre throws it.
    up = (y - layout.y0) / 0.62
    film = 0.75 * np.clip(1 - up * (1.15 + 0.5 * fbm(rng, w, h, 6, 3, 3)), 0, 1) ** 1.6
    for wheel in layout.wheels:
        back, over = wheel - z, y - layout.hub_y
        r = np.hypot(back, over)
        fan = smooth(layout.arch * 0.92, layout.arch * 1.1, r) * np.clip(1.15 - (r - layout.arch) / 0.55, 0, 1)
        fan *= smooth(-0.10, 0.30, back) * (1 - smooth(-0.10, 0.36, over))
        film = np.maximum(film, 0.95 * fan * (0.65 + 0.5 * fbm(rng, w, h, 40, 9, 3)))
        film = np.maximum(film, 0.55 * bump(r, layout.arch + 0.008, 0.022))
    splash = specks(rng, w, h, 0.22) * np.clip(1.15 - up, 0, 1) ** 1.5 * np.clip(0.6 + fbm(rng, w, h, 9, 3, 2), 0, 1)
    film = np.clip(film + 0.45 * splash, 0, 1)

    # Rain carries the dust of the glass, the handles and the lid down the doors.
    drip = np.zeros((h, w))
    drip[np.abs(y - belt) < 1.2 / view.k] = 1
    drip *= np.clip(noise(rng, w, h, 95, 2) * 1.6 - 0.5, 0, 1)
    for hz, hy in layout.handles:
        drip[(np.abs(z - hz) < 0.08) & (np.abs(y - hy + 0.02) < 1.2 / view.k)] = 0.55
    trails = blur(runs(drip, int(0.16 * view.k)), 1.2, 0)
    trails *= np.clip(0.6 + 0.6 * noise(rng, w, h, 60, 6), 0, 1) * (y < belt)

    line, shade = np.zeros((h, w)), np.zeros((h, w))
    for sz in layout.shuts:
        gap, s = shut(view, np.where((y < belt - 0.005) & (y > layout.y0 + 0.09), np.abs(z - sz), 9))
        line, shade = np.maximum(line, gap), np.maximum(shade, s)
    if layout.fuel and view.name == "right":
        gap, s = shut(view, np.abs(np.maximum(np.abs(z - layout.fuel[0]), np.abs(y - layout.fuel[1])) - 0.075))
        line, shade = np.maximum(line, gap), np.maximum(shade, 0.7 * s)

    # A hand finds the handle a thousand times: rings and nails have scratched the paint round it.
    near = np.zeros((h, w))
    for hz, hy in layout.handles:
        near = np.maximum(near, np.exp(-(((z - hz) / 0.10) ** 2) - ((y - hy) / 0.035) ** 2))
    fine = scratches(rng, w, h, 420, (0.004, 0.02), 0.1, 0.5) * near
    long = scratches(rng, w, h, 26, (0.03, 0.22), 0.02, 0.07) * np.clip(1.25 - up, 0, 1)
    long = np.maximum(long, 0.6 * scratches(rng, w, h, 40, (0.01, 0.05), 0.0, 0.5))
    edge = np.zeros((h, w))
    for sz in layout.shuts:
        edge = np.maximum(edge, (np.abs(z - sz) < 0.010) & (y < belt) & (y > layout.y0 + 0.1))
    knocked = chips(rng, view, edge * 1.0, 26, (0.0025, 0.007))
    low = np.clip(1.2 - (y - layout.y0) / 0.30, 0, 1)
    knocked = np.maximum(knocked, chips(rng, view, low * smooth(-1.0, 1.0, z) + 0.004, 60, (0.002, 0.006)))

    rgb *= (1 - 0.30 * shade)[:, :, None]
    rgb = mixed(rgb, (1.0, 1.0, 1.0), 0.30 * long + 0.35 * fine)
    rgb = mixed(rgb, CHIP, 0.8 * knocked)
    rgb = mixed(rgb, FILM, np.clip(0.88 * film + 0.32 * trails + 0.25 * shade * low, 0, 1))
    rgb = mixed(rgb, (0.03, 0.03, 0.035), line)
    dull = np.clip(film + 0.5 * trails + 0.7 * line + 0.35 * long + 0.8 * knocked, 0, 1)
    return rgb, dull


def top_view(rng: np.random.Generator, layout: Layout, view: View) -> tuple[Field, Field]:
    z, x = view.a + layout.z0, view.b - layout.half
    w, h = view.w, view.h
    nose, cowl = layout.z1 - 0.20, layout.cowl
    rgb = np.ones((h, w, 3)) * (0.975 + 0.02 * fbm(rng, w, h, 5, 3, 3))[:, :, None]
    # Dust lies thickest where the wind leaves it: the roof's rear, along the gutters, by the screen.
    lie = 0.16 + 0.14 * fbm(rng, w, h, 7, 5, 4)
    lie += 0.22 * bump(np.abs(x), layout.half - 0.24, 0.05) * (z < layout.roof[1]) * (z > layout.roof[0])
    lie += 0.25 * smooth(layout.roof[1] - 0.3, layout.roof[0], z)
    if layout.bonnet:
        lie += 0.30 * bump(z, cowl + 0.07, 0.07)
    # Dried drops: a ring of what the water held, each its own size.
    drops = np.zeros((h, w))
    for _ in range(520):
        cz, cx, r = rng.uniform(0, w), rng.uniform(0, h), rng.uniform(0.003, 0.012) * view.k
        n = int(r + 3)
        ys, xs = np.mgrid[max(0, int(cx) - n) : min(h, int(cx) + n), max(0, int(cz) - n) : min(w, int(cz) + n)]
        ring = np.exp(-(((np.hypot(xs - cz, ys - cx) - r) / 0.8) ** 2)) * rng.uniform(0.2, 0.7)
        drops[ys, xs] = np.maximum(drops[ys, xs], ring)
    swirl = scratches(rng, w, h, 240, (0.006, 0.03), 0.0, 1.6) * np.clip(0.5 + fbm(rng, w, h, 4, 4, 2), 0, 1)
    line, shade, knocked = np.zeros((h, w)), np.zeros((h, w)), np.zeros((h, w))
    if layout.bonnet:
        lead, wide = layout.bonnet
        lead = lead - layout.bow[0] * (x / 0.95) ** 2  # the edge follows the nose's bow
        d = np.where((z > cowl) & (z < lead), np.abs(np.abs(x) - (wide + 0.12 * smooth(nose, cowl, z))), 9)
        d = np.minimum(d, np.where(np.abs(x) < wide, np.abs(z - lead), 9))
        if layout.boot:
            edge, broad = layout.boot
            d = np.minimum(d, np.where(z < edge, np.abs(np.abs(x) - broad), 9))
            d = np.minimum(d, np.where(np.abs(x) < broad, np.abs(z - edge), 9))
        line, shade = shut(view, d)
        knocked = chips(rng, view, smooth(nose - 0.65, nose + 0.1, z) ** 2, 130, (0.0008, 0.0032))
    droppings = patches(fbm(rng, w, h, 30, 14, 2), 0.0016, 0.03) * (z > layout.screen[1] - 0.1)

    rgb *= (1 - 0.28 * shade)[:, :, None]
    rgb = mixed(rgb, (1.0, 1.0, 1.0), 0.22 * swirl)
    rgb = mixed(rgb, CHIP, 0.85 * knocked)
    rgb = mixed(rgb, (0.74, 0.70, 0.62), np.clip(lie * 0.75 + 0.35 * drops, 0, 0.8))
    rgb = mixed(rgb, (0.90, 0.89, 0.82), 0.8 * droppings)
    rgb = mixed(rgb, (0.03, 0.03, 0.035), line)
    return rgb, np.clip(lie * 1.3 + 0.5 * drops + 0.7 * line + 0.2 * swirl + knocked + droppings, 0, 1)


def end_view(rng: np.random.Generator, layout: Layout, view: View) -> tuple[Field, Field]:
    x, y = view.a - layout.half, view.b + layout.y0
    road = y - layout.ground
    w, h = view.w, view.h
    front = view.name == "front"
    rgb = np.ones((h, w, 3)) * (0.975 + 0.02 * fbm(rng, w, h, 4, 3, 3))[:, :, None]
    up = (y - layout.y0) / (0.50 if front else 0.85)
    film = 0.8 * np.clip(1 - up * (1.1 + 0.55 * fbm(rng, w, h, 5, 3, 4)), 0, 1) ** 1.3
    line, shade = np.zeros((h, w)), np.zeros((h, w))
    soot = np.zeros((h, w))
    if front:
        flies = chips(rng, view, np.clip(1.2 - np.abs(road - 0.71) / 0.5, 0, 1), 90, (0.0008, 0.0028))
        knocked = chips(rng, view, np.clip(1.2 - np.abs(road - 0.66) / 0.4, 0, 1), 110, (0.0008, 0.0034))
    else:
        flies = np.zeros((h, w))
        knocked = chips(rng, view, bump(road, 0.56, 0.05), 24, (0.002, 0.006))
        if layout.tailgate:
            gate, wide = layout.tailgate
            d = np.where(np.abs(x) < wide, np.abs(y - gate), 9)
            d = np.minimum(d, np.where((y > gate) & (road < 1.06), np.abs(np.abs(x) - wide - 0.05 * (y - gate)), 9))
            line, shade = shut(view, d)
        if layout.exhaust:
            ex, ey = layout.exhaust
            soot = np.exp(-(((x - ex) / 0.13) ** 2) - ((y - ey) / 0.10) ** 2)
    # Car parks: the corners of the bumpers are rubbed, sideways, down to the primer.
    corner = np.clip((np.abs(x) - 0.55 * layout.half) / (0.35 * layout.half), 0, 1) * bump(road, 0.54, 0.14)
    rub = scratches(rng, w, h, 150, (0.02, 0.14), 0.0, 0.06) * corner
    if rng.random() < 0.8:
        rub *= smooth(-0.2, 0.4, fbm(rng, w, h, 3, 3, 2))

    rgb *= (1 - 0.28 * shade)[:, :, None]
    rgb = mixed(rgb, CHIP, np.clip(0.8 * knocked + 0.75 * rub, 0, 1))
    rgb = mixed(rgb, FILM, 0.85 * film)
    rgb = mixed(rgb, SOOT, 0.7 * soot)
    rgb = mixed(rgb, (0.20, 0.17, 0.10), 0.7 * flies)
    rgb = mixed(rgb, (0.03, 0.03, 0.035), line)
    return rgb, np.clip(film + soot + knocked + rub + flies + 0.7 * line, 0, 1)


def paint(layout: Layout, seed: int) -> tuple[Image.Image, Image.Image]:
    """The paint's multiplier, and its roughness (G) and metalness (B) as shares of the material's."""
    rng = np.random.default_rng(seed)
    w, h = layout.size_px
    rgb = np.ones((h, w, 3)) * 0.97
    dull = np.zeros((h, w, 1)) + 0.1
    for name in ("left", "right", "top", "front", "rear", "spare"):
        view = View(layout, name)
        if name in ("left", "right"):
            colour, matt = side_view(rng, layout, view)
        elif name in ("front", "rear"):
            colour, matt = end_view(rng, layout, view)
        elif name == "top":
            colour, matt = top_view(rng, layout, view)
        else:
            colour = np.ones((view.h, view.w, 3)) * (0.95 + 0.03 * fbm(rng, view.w, view.h, 6, 6, 3))[:, :, None]
            lie = np.clip(0.18 + 0.2 * fbm(rng, view.w, view.h, 9, 9, 3), 0, 1)
            colour, matt = mixed(colour, FILM, 0.5 * lie), lie
        view.put(rgb, colour)
        view.put(dull, matt[:, :, None])
    d = dull[:, :, 0]
    packed = np.stack((np.ones_like(d), 0.36 + 0.64 * d, 1 - 0.92 * d), axis=2)
    return to_image(rgb), to_image(packed).resize((w // 2, h // 2), Image.Resampling.BOX)


# ---------------------------------------------------------------- glass


def glass(layout: Layout, seed: int, solid: bool) -> Image.Image:
    """Glass on the paint's layout: dust with the wipers' sweep wiped out of it, and the dirt in the
    corners. `solid`: the far car's opaque glass, with the seats it would show drawn in."""
    rng = np.random.default_rng(seed)
    w, h = layout.size_px
    w, h = w // 3, h // 3
    mw, mh = layout.size_m
    u, v = coords(w, h)
    x_m, y_m = u * mw, v * mh
    dust = np.clip(0.10 + 0.08 * fbm(rng, w, h, 14, 10, 4), 0, 1)
    shape = np.zeros((h, w))
    ox, oy = layout.origin("top")
    z, x = x_m - ox + layout.z0, y_m - oy - layout.half
    # The screen: two blades pivoting at the cowl leave the corners and the middle's top dirty.
    cowl = layout.cowl
    screen = (z > cowl - 0.85) & (z < cowl + 0.05) & (np.abs(x) < layout.half)
    swept = np.zeros((h, w))
    for pivot in (0.52, -0.12):
        r = np.hypot((z - cowl) * 1.18, x - pivot)
        ang = np.arctan2(cowl - z, x - pivot)
        arc = smooth(0.12, 0.15, r) * (1 - smooth(0.60, 0.62, r)) * smooth(0.05, 0.1, ang) * (1 - smooth(2.7, 2.8, ang))
        swept = np.maximum(swept, arc)
        dust += 0.10 * bump(r, 0.615, 0.012) * screen * (ang > 0.05) * (ang < 2.8)
    dust = np.where(screen, dust * (1.9 - 1.6 * swept) + 0.10 * bump(z, cowl - 0.02, 0.05), dust)
    foot, top = layout.screen
    rear = (z < top) & (z > foot) & (np.abs(x) < layout.half)
    dust = np.where(rear, dust * 2.0 + 0.12 * smooth(foot + 0.3, foot + 0.1, z), dust)
    for name in ("left", "right"):
        ox, oy = layout.origin(name)
        sz, sy = x_m - ox + layout.z0, y_m - oy + layout.y0
        here = (sz > layout.z0) & (sz < layout.z1) & (sy > layout.y0) & (sy < layout.y1)
        belt = np.interp(sz, [p[0] for p in layout.belt], [p[1] for p in layout.belt])
        dust = np.where(here, dust + 0.22 * np.clip(1 - (sy - belt) / 0.10, 0, 1) ** 2, dust)
        road = sy - layout.ground
        for seat in layout.seats:
            back = np.maximum(np.abs(sz - seat - 0.10 * (1.16 - road)) - 0.075, road - 1.19)
            head = np.maximum(np.abs(sz - seat + 0.03) - 0.055, np.abs(road - 1.27) - 0.065)
            shape = np.maximum(shape, here * (1 - smooth(-0.012, 0.012, np.minimum(back, head))))
    streak = patches(fbm(rng, w, h, 50, 12, 2), 0.05, 0.06)
    dust = np.clip(dust + 0.07 * streak, 0, 0.75)
    if solid:
        base = np.ones((h, w, 3)) * np.array((0.085, 0.105, 0.12))
        base += 0.05 * smooth(cowl - 0.95, cowl - 0.45, z)[:, :, None] * screen[:, :, None]
        base = mixed(base, (0.035, 0.036, 0.040), 0.85 * blur(shape, 1.0))
        return to_image(mixed(base, (0.52, 0.49, 0.43), 0.75 * dust))
    alpha = 0.42 + 0.50 * dust
    colour = mixed(np.ones((h, w, 3)) * np.array((0.063, 0.086, 0.11)), (0.55, 0.52, 0.46), np.clip(1.25 * dust, 0, 1))
    return to_image(np.dstack((colour, alpha)))


# ---------------------------------------------------------------- wheels


def polar(n: int) -> tuple[Field, Field]:
    """Radius (1 at the picture's edge) and angle at each texel."""
    u, v = coords(n, n)
    return np.hypot(u - 0.5, v - 0.5) * 2, np.arctan2(v - 0.5, u - 0.5)


def ring_noise(rng: np.random.Generator, r: Field, a: Field, nr: int, na: int) -> Field:
    """Noise over a disc, `na` cells round and `nr` out."""
    return sample(fbm(rng, 512, 256, na, nr, 3), a / (2 * np.pi) + 0.5, np.clip(r, 0, 1))


def rim(seed: int) -> Image.Image:
    """An alloy wheel seen from outside, the picture's edge at the lip's: brake dust in the corners and
    toward the middle, the lip rubbed on kerbs over part of its round."""
    rng = np.random.default_rng(seed)
    n = 512
    r, a = polar(n)
    rgb = np.ones((n, n, 3)) * (0.93 + 0.04 * ring_noise(rng, r, a, 5, 9))[:, :, None]
    dust = np.clip(
        0.30 + 0.45 * ring_noise(rng, r, a, 4, 7) + 0.35 * bump(r, 0.80, 0.10) + 0.4 * bump(r, 0.2, 0.12), 0, 1
    )
    rgb = mixed(rgb, (0.30, 0.22, 0.16), 0.62 * dust)
    spray = specks(rng, n, n, 0.16, (0.7, 1.3, 2.4)) * np.clip(0.5 + 0.7 * ring_noise(rng, r, a, 3, 6), 0, 1)
    rgb = mixed(rgb, (0.20, 0.15, 0.12), 0.45 * spray)
    hit = smooth(0.1, 0.5, ring_noise(rng, r, a, 1, 3)) * smooth(0.93, 0.955, r)
    score = np.clip(noise(rng, n, n, 3, 160) * 1.5, 0, 1)
    rgb = mixed(rgb, (0.55, 0.55, 0.56), 0.8 * hit)
    rgb = mixed(rgb, (0.96, 0.96, 0.96), 0.6 * hit * score)
    rgb = mixed(rgb, (0.97, 0.97, 0.97), 0.3 * scratches(rng, n, n, 60, (0.02, 0.10), 0, 1.6))
    return to_image(rgb)


def disc(seed: int) -> Image.Image:
    """A brake disc: bright and scored where the pads run, rusty at its edge and on the bell."""
    rng = np.random.default_rng(seed)
    n = 256
    r, a = polar(n)
    score = np.interp(r, np.linspace(0, 1.5, 400), 0.86 + 0.10 * rng.uniform(-1, 1, 400))
    rgb = np.repeat(score[:, :, None], 3, axis=2) * (0.95 + 0.05 * ring_noise(rng, r, a, 3, 5))[:, :, None]
    swept = smooth(0.52, 0.56, r) * (1 - smooth(0.93, 0.96, r))
    rust = np.clip(1 - swept, 0, 1) * np.clip(0.75 + 0.4 * ring_noise(rng, r, a, 8, 14), 0, 1)
    return to_image(rusted(rng, rgb, rust))


def caliper(seed: int) -> Image.Image:
    rng = np.random.default_rng(seed)
    n = 128
    dust = np.clip(0.45 + 0.5 * fbm(rng, n, n, 4, 4, 4), 0, 1)
    rgb = mixed(np.ones((n, n, 3)) * np.array((0.62, 0.12, 0.10)), (0.17, 0.13, 0.11), 0.8 * dust)
    return to_image(rusted(rng, rgb, 0.8 * patches(fbm(rng, n, n, 6, 6, 3), 0.10)))


# ---------------------------------------------------------------- plastic, cloth, chrome (tiles)


def plastic(seed: int) -> tuple[Image.Image, Image.Image]:
    """Unpainted black plastic, 0.5 m a tile: grained, greyed by the sun, dusty, scuffed."""
    rng = np.random.default_rng(seed)
    n = 512
    grain = blur(rng.uniform(-1, 1, (n, n)), 1.1)
    grey = np.clip(0.42 + 0.35 * fbm(rng, n, n, 3, 3, 4), 0, 1)
    rgb = np.ones((n, n, 3)) * (0.080 + 0.055 * grey + 0.03 * grain)[:, :, None]
    dust = np.clip(0.2 + 0.55 * fbm(rng, n, n, 5, 5, 4), 0, 1)
    rgb = mixed(rgb, (0.31, 0.275, 0.23), 0.45 * dust)
    rgb = mixed(rgb, (0.36, 0.36, 0.35), 0.45 * scratches(rng, n, n, 70, (0.02, 0.2), 0, 0.5))
    return to_image(rgb), normal_map(grain * 0.00016, 0.5, 0.5)


def cloth(seed: int) -> tuple[Image.Image, Image.Image]:
    """Seat cloth, 0.25 m a tile: a coarse weave, rubbed light where people sit and stained."""
    rng = np.random.default_rng(seed)
    n = 512
    u, v = coords(n, n)
    warp = np.sin(u * 2 * np.pi * 64) * np.where(np.floor(v * 64) % 2 == 0, 1, -1)
    weave = blur(0.5 * warp + 0.5 * np.sin(v * 2 * np.pi * 64), 0.8)
    rubbed = np.clip(0.3 + 0.5 * fbm(rng, n, n, 2, 2, 3), 0, 1)
    rgb = np.ones((n, n, 3)) * np.array((0.165, 0.175, 0.20)) * (1 + 0.22 * weave)[:, :, None]
    rgb = mixed(rgb, (0.36, 0.35, 0.34), 0.35 * rubbed)
    rgb = mixed(rgb, (0.10, 0.085, 0.07), 0.45 * patches(fbm(rng, n, n, 3, 3, 3), 0.07, 0.1))
    return to_image(rgb), normal_map(weave * 0.0005, 0.25, 0.25)


def chrome(seed: int) -> Image.Image:
    """Bright trim, a multiplier: water marks, fine scratches, pits of rust along the edges."""
    rng = np.random.default_rng(seed)
    n = 256
    rgb = np.ones((n, n, 3)) * (0.93 + 0.05 * fbm(rng, n, n, 5, 5, 3))[:, :, None]
    rgb = mixed(rgb, (0.62, 0.60, 0.55), 0.25 * np.clip(0.2 + fbm(rng, n, n, 8, 8, 3), 0, 1))
    rgb = mixed(rgb, (0.5, 0.5, 0.5), 0.5 * scratches(rng, n, n, 90, (0.02, 0.15), 0, 0.6))
    return to_image(rusted(rng, rgb, 0.8 * specks(rng, n, n, 0.010, (0.7, 1.4))))


def white_plastic(seed: int) -> Image.Image:
    """The taxi lamp's housing: yellowed by the sun, streaked by rain."""
    rng = np.random.default_rng(seed)
    n = 256
    rgb = np.ones((n, n, 3)) * np.array((0.93, 0.92, 0.88))
    rgb = mixed(rgb, (0.84, 0.77, 0.58), np.clip(0.35 + 0.35 * fbm(rng, n, n, 3, 3, 3), 0, 1))
    start = patches(fbm(rng, n, n, 24, 8, 2), 0.05)
    return to_image(mixed(rgb, (0.38, 0.35, 0.30), 0.16 * blur(runs(start, 60), 1.5, 0)))


# ---------------------------------------------------------------- lamps and grille


def big(w: int, h: int, colour: tuple[int, int, int], k: int = 3) -> tuple[Image.Image, ImageDraw.ImageDraw, int]:
    im = Image.new("RGB", (w * k, h * k), colour)
    return im, ImageDraw.Draw(im), k


def as_field(im: Image.Image, w: int, h: int) -> Field:
    return np.asarray(im.resize((w, h), Image.Resampling.LANCZOS)).astype(np.float64) / 255


def lamp_front(seed: int) -> Image.Image:
    """The left headlamp behind its lens, u from the grille outward: two projectors, a light guide along
    the lower edge, ribbed bezel. The lens has hazed and yellowed along the top, where the sun is."""
    rng = np.random.default_rng(seed)
    w, h = 512, 256
    u, v = coords(w, h)
    rgb = np.ones((h, w, 3)) * (0.10 + 0.05 * v)[:, :, None]
    ribs = 0.5 + 0.5 * np.sin(u * 2 * np.pi * 46 + v * 8)
    rgb += (0.10 * ribs * smooth(0.15, 0.6, v))[:, :, None]
    bezel = bump(v, 0.80 - 0.10 * (1 - u), 0.035)
    rgb = mixed(rgb, (0.62, 0.64, 0.67), bezel)
    for cx, cy, r in ((0.30, 0.50, 0.23), (0.60, 0.53, 0.25)):
        d = np.hypot((u - cx) * 2, v - cy)
        rgb = mixed(rgb, (0.05, 0.05, 0.055), 1 - smooth(r * 1.10, r * 1.16, d))
        rgb = mixed(rgb, (0.70, 0.72, 0.75), bump(d, r * 1.02, 0.014))
        rgb = mixed(rgb, (0.33, 0.35, 0.38), 0.8 * bump(d, r * 0.86, 0.02))
        lens = 1 - smooth(r * 0.72, r * 0.76, d)
        rgb = mixed(rgb, (0.17, 0.21, 0.27), lens)
        glint = np.exp(-((((u - cx) * 2 + r * 0.25) / (r * 0.30)) ** 2) - ((v - cy - r * 0.30) / (r * 0.18)) ** 2)
        rgb = mixed(rgb, (0.82, 0.88, 0.95), 0.85 * glint * lens)
        rgb = mixed(rgb, (0.45, 0.50, 0.58), 0.5 * lens * bump(d, r * 0.45, 0.03))
    guide = bump(v, 0.17 + 0.05 * u, 0.045) * smooth(0.04, 0.08, u) * (1 - smooth(0.95, 0.98, u))
    guide = np.maximum(guide, bump(u, 0.955, 0.016) * smooth(0.18, 0.24, v) * (1 - smooth(0.72, 0.8, v)))
    rgb = mixed(rgb, (0.93, 0.95, 0.97), np.clip(guide * 1.2, 0, 1))
    haze = np.clip(0.55 * smooth(0.45, 1.0, v) * (0.8 + 0.5 * fbm(rng, w, h, 5, 4, 4)), 0, 1)
    rgb = mixed(rgb, (0.66, 0.62, 0.48), 0.62 * haze)
    rgb = mixed(rgb, (0.80, 0.80, 0.78), 0.30 * scratches(rng, w, h, 150, (0.01, 0.06), 0, 0.9))
    rgb = mixed(rgb, (0.36, 0.31, 0.25), 0.45 * np.clip(1 - v / 0.22, 0, 1) * (0.7 + 0.4 * fbm(rng, w, h, 8, 4, 3)))
    return to_image(rgb)


def lamp_rear(seed: int) -> Image.Image:
    """The left tail lamp, u from the tailgate outward: a light guide round diamonds of reflector."""
    rng = np.random.default_rng(seed)
    w, h = 512, 256
    u, v = coords(w, h)
    rgb = np.ones((h, w, 3)) * np.array((0.30, 0.020, 0.022))
    cells = np.abs(np.sin((u * 2 + v) * 40)) * np.abs(np.sin((u * 2 - v) * 40))
    rgb *= (0.70 + 0.7 * cells)[:, :, None]
    # Two light guides that part toward the car's side, and between them a row of thin upright bars.
    spread = 0.10 + 0.16 * smooth(0.0, 0.75, u)
    ends = smooth(0.03, 0.07, u) * (1 - smooth(0.93, 0.96, u))
    for sign in (1, -1):
        guide = 1 - smooth(0.030, 0.050, np.abs(v - 0.52 - sign * spread))
        rgb = mixed(rgb, (0.95, 0.15, 0.11), guide * ends)
        rgb = mixed(rgb, (1.0, 0.46, 0.38), 0.7 * ends * (1 - smooth(0.006, 0.020, np.abs(v - 0.52 - sign * spread))))
    bars = smooth(0.55, 0.8, np.sin(u * 2 * np.pi * 22)) * (np.abs(v - 0.52) < spread - 0.07) * ends
    rgb = mixed(rgb, (0.66, 0.05, 0.05), 0.85 * bars)
    rgb = mixed(rgb, (0.10, 0.008, 0.01), 0.8 * bump(np.minimum(v, 1 - v), 0.0, 0.035))
    film = np.clip(0.22 + 0.30 * fbm(rng, w, h, 5, 3, 4) + 0.35 * (1 - v), 0, 1)
    rgb = mixed(rgb, (0.36, 0.27, 0.22), 0.45 * film)
    rgb = mixed(rgb, (0.85, 0.55, 0.50), 0.30 * scratches(rng, w, h, 110, (0.01, 0.07), 0, 0.7))
    return to_image(rgb)


def lens(seed: int, colour: tuple[float, float, float]) -> Image.Image:
    """A small lamp's ribbed lens (indicator, reverse, reflector), a multiplier of the lamp's colour."""
    rng = np.random.default_rng(seed)
    w, h = 128, 64
    u, v = coords(w, h)
    rgb = np.ones((h, w, 3)) * np.asarray(colour) * (0.80 + 0.20 * np.abs(np.sin(u * np.pi * 16)))[:, :, None]
    rgb *= (0.86 + 0.14 * np.abs(np.sin(v * np.pi * 5)))[:, :, None]
    film = np.clip(0.25 + 0.4 * fbm(rng, w, h, 5, 3, 3) + 0.25 * (1 - v), 0, 1)
    return to_image(mixed(rgb, (0.45, 0.38, 0.30), 0.40 * film))


def mesh(seed: int) -> tuple[Image.Image, Image.Image]:
    """The grille's honeycomb, 0.2 × 0.2 m a tile of 8 × 7 cells: black holes, dusty bars, a dead fly."""
    rng = np.random.default_rng(seed)
    n = 512
    u, v = coords(n, n)
    best, second = np.full((n, n), 9.0), np.full((n, n), 9.0)
    nx, ny = 8, 8
    for j in range(-1, ny + 2):
        for i in range(-1, nx + 2):
            d = np.hypot((u * nx - i - 0.5 * (j % 2)) * 1.0, (v * ny - j) * 0.92)
            nearer = d < best
            second = np.where(nearer, best, np.minimum(second, d))
            best = np.where(nearer, d, best)
    bar = 1 - smooth(0.10, 0.20, second - best)
    rgb = np.ones((n, n, 3)) * 0.012
    rgb = mixed(rgb, (0.10, 0.10, 0.105), bar)
    dust = np.clip(0.35 + 0.6 * fbm(rng, n, n, 4, 4, 4), 0, 1)
    rgb = mixed(rgb, (0.34, 0.30, 0.25), 0.5 * dust * bar)
    rgb = mixed(rgb, (0.30, 0.24, 0.14), 0.8 * bar * specks(rng, n, n, 0.03, (1.5, 3.0)))
    return to_image(rgb), normal_map(bar * 0.004, 0.2, 0.2)


# ---------------------------------------------------------------- the far car's sheet
# scripts/blender/car.py DETAIL: everything on it that is neither paint nor glass, in one picture, so a
# far car is a few draw calls. Squares in quarters of the sheet, (column, row) from the lower left.


def far_wheel(sidewall: Image.Image, seed: int) -> Field:
    """A wheel from the side: tyre, five twin spokes, the dark behind them."""
    rng = np.random.default_rng(seed)
    n = 512
    r, a = polar(n)
    rgb = np.ones((n, n, 3)) * 0.045
    face = np.zeros((n, n))
    for i in range(5):
        for off in (-0.15, 0.15):
            t = 2 * np.pi * i / 5 + np.pi / 2 + off
            along, across = r * np.cos(a - t), r * np.sin(a - t)
            face = np.maximum(face, (along > 0) * (1 - smooth(0.036, 0.050, np.abs(across))) * (r < 0.64))
    disc_ = (1 - smooth(0.46, 0.48, r)) * 0.8
    rgb = mixed(rgb, (0.27, 0.26, 0.25), disc_)
    face = np.maximum(face, 1 - smooth(0.17, 0.19, r))
    face = np.maximum(face, bump(r, 0.655, 0.022))
    alloy = np.asarray(rim(seed).resize((n, n))).astype(np.float64) / 255 * 0.62
    rgb = rgb * (1 - face[:, :, None]) + alloy * face[:, :, None]
    rgb = mixed(rgb, (0.05, 0.05, 0.05), 0.8 * bump(r, 0.03, 0.03))
    tyre = np.asarray(sidewall.convert("RGBA").resize((n, n))).astype(np.float64) / 255
    rubber = np.where(tyre[:, :, 3:] > 0.5, tyre[:, :, :3], 0.07)
    # The sidewall picture runs from its rim (r 0.53) to its edge (0.96); here the tyre is 0.67 … 1.
    ang = a
    rr = np.interp(r, (0.67, 1.0), (0.545, 0.94))
    us, vs = 0.5 + 0.5 * rr * np.cos(ang), 0.5 + 0.5 * rr * np.sin(ang)
    wall = np.dstack([sample(rubber[:, :, c], us, vs) for c in range(3)])
    dust = np.clip(0.35 + 0.4 * ring_noise(rng, r, a, 4, 9), 0, 1)
    wall = mixed(wall, (0.33, 0.30, 0.26), 0.35 * dust)
    return np.where((r > 0.67)[:, :, None], wall, rgb)


def far_sheet(seed: int) -> Image.Image:
    n = 1024
    q = n // 4
    sheet = Image.new("RGB", (n, n), (18, 19, 21))

    def put(im: Image.Image, col: float, row: float, w: float = 1, h: float = 1) -> None:
        sheet.paste(
            im.convert("RGB").resize((int(w * q), int(h * q)), Image.Resampling.LANCZOS),
            (int(col * q), int(n - (row + h) * q)),
        )

    put(to_image(far_wheel(Image.open(OUT / "tire_sidewall.png"), seed)), 0, 2, 2, 2)
    put(plastic(seed + 1)[0], 2, 2, 2, 2)
    honey = mesh(seed + 2)[0].resize((q, q), Image.Resampling.LANCZOS)
    wide = Image.new("RGB", (3 * q, q))
    for i in range(3):
        wide.paste(honey, (i * q, 0))
    put(wide, 0, 1, 3, 1)
    put(Image.open(OUT / "tire_tread.png"), 3, 1, 1, 1)
    for col, name in ((0, "plate_private.png"), (1, "plate_commercial.png")):
        plate = Image.open(OUT / name).convert("RGBA")
        ground = Image.new("RGBA", plate.size, (24, 25, 27, 255))
        ground.alpha_composite(plate)
        put(ground, col, 0.5, 1, 0.5)
    rng = np.random.default_rng(seed + 3)
    gloss = np.ones((q, q, 3)) * 0.05 + 0.03 * np.clip(fbm(rng, q, q, 4, 4, 3), 0, 1)[:, :, None]
    put(to_image(gloss), 2, 0, 1, 1)
    put(
        to_image(np.ones((q, q, 3)) * np.array((0.42, 0.47, 0.52)) * (0.8 + 0.3 * coords(q, q)[1])[:, :, None]),
        3,
        0,
        1,
        1,
    )
    put(lens(seed + 4, (0.86, 0.45, 0.10)), 0, 0, 1, 0.5)
    put(white_plastic(seed + 5), 1, 0, 1, 0.5)
    return sheet


def main() -> None:
    made: dict[str, Image.Image] = {}
    made["paint.jpg"], made["paint_rough.jpg"] = paint(HATCHBACK, 20)
    made["glass.png"] = glass(HATCHBACK, 31, solid=False)
    made["glass_far.jpg"] = glass(HATCHBACK, 31, solid=True)
    made["rim.jpg"] = rim(41)
    made["disc.jpg"] = disc(42)
    made["caliper.jpg"] = caliper(43)
    made["plastic.jpg"], made["plastic_normal.png"] = plastic(51)
    made["cloth.jpg"], made["cloth_normal.png"] = cloth(52)
    made["chrome.jpg"] = chrome(53)
    made["white_plastic.jpg"] = white_plastic(54)
    made["lamp_front.jpg"] = lamp_front(61)
    made["lamp_rear.jpg"] = lamp_rear(62)
    made["lens.jpg"] = lens(63, (0.98, 0.98, 0.98))
    made["mesh.jpg"], made["mesh_normal.png"] = mesh(64)
    made["far_sheet.jpg"] = far_sheet(70)
    for name, image in made.items():
        write(OUT / name, image)
        print(f"{name}: {image.width}×{image.height}, {(OUT / name).stat().st_size / 1024:.0f} KB")
    if len(sys.argv) > 1:
        cell = 420
        cols = 4
        rows = -(-len(made) // cols)
        sheet = Image.new("RGB", (cols * cell, rows * cell), (90, 90, 90))
        for i, image in enumerate(made.values()):
            thumb = image.convert("RGB")
            thumb.thumbnail((cell - 6, cell - 6))
            sheet.paste(thumb, (i % cols * cell + 3, i // cols * cell + 3))
        sheet.save(sys.argv[1])


if __name__ == "__main__":
    main()
