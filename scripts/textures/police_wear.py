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
"""The police saloon's surfaces in use: the patrol car's black and white with its lettering, the unmarked
car's paint, their glass and their alloy wheel.

    uv run scripts/textures/police_wear.py

The dirt is vehicle_wear.py's, laid on the saloon's own places (vehicle_layout.SALOON). The patrol car is
washed often, so it carries less of it, and it shows on the black half most. No emblem and no force's name.
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))

from fields import Field, blur, bump, coords, fbm, mixed, scratches, smooth, to_image, write  # noqa: E402
from police_vehicle_textures import patrol_door, patrol_rear, patrol_roof  # noqa: E402
from vehicle_layout import SALOON  # noqa: E402
from vehicle_wear import View, glass, paint, polar, rim, ring_noise  # noqa: E402

OUT = Path(__file__).resolve().parents[2] / "assets" / "police_vehicles" / "textures"

WHITE = (0.945, 0.945, 0.93)
BLACK = (0.050, 0.052, 0.060)
DUST = (0.50, 0.46, 0.40)

# Where the white ends (z, y): over the headlamps, along the doors at half their height, and up to the
# top of the rear bumper, as on the patrol cars on the road.
DIVIDE = ((2.5, 0.90), (2.24, 0.86), (2.10, 0.755), (1.85, 0.70), (0.80, 0.615), (-0.40, 0.635), (-1.40, 0.68))
DIVIDE += ((-1.90, 0.70), (-2.5, 0.70))


def lettering(view: View, picture: Image.Image, at: tuple[float, float], size: tuple[float, float]) -> Field:
    """The ink (0…1) of a drawn word on a view, its middle `at` and its `size` in metres."""
    w, h = round(size[0] * view.k), round(size[1] * view.k)
    ink = np.asarray(picture.getchannel("A").resize((w, h), Image.Resampling.LANCZOS)).astype(np.float64) / 255
    out = np.zeros((view.h, view.w))
    x = round(at[0] * view.k - w / 2)
    y = round(view.h - at[1] * view.k - h / 2)
    out[y : y + h, x : x + w] = ink
    return out


def livery(name: str) -> Field:
    """One view of the clean car."""
    view = View(SALOON, name)
    white = np.ones((view.h, view.w, 3)) * np.array(WHITE)
    edge = 0.6 / view.k
    if name in ("left", "right"):
        z, y = view.a + SALOON.z0, view.b + SALOON.y0
        line = np.interp(z, *zip(*sorted(DIVIDE), strict=True))
        rgb = mixed(white, BLACK, 1 - smooth(-edge, edge, y - line))
        word = patrol_door()
        # The left side is drawn nose to the right, as if seen through the car: its words are mirrored.
        if name == "left":
            word = word.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        return mixed(rgb, BLACK, lettering(view, word, (-0.24 - SALOON.z0, 0.765 - SALOON.y0), (1.62, 0.21)))
    if name == "front":
        return mixed(white, BLACK, 1 - smooth(-edge, edge, view.b + SALOON.y0 - 0.93))  # the roof's parts are white
    if name == "rear":
        y = view.b + SALOON.y0
        rgb = mixed(white, BLACK, 1 - smooth(-edge, edge, y - 0.70))
        word = patrol_rear().transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        return mixed(rgb, WHITE, lettering(view, word, (SALOON.half, 0.525 - SALOON.y0), (0.80, 0.20)))
    if name == "top":
        z, x = view.a + SALOON.z0, view.b - SALOON.half
        # The black runs up over the bonnet's leading edge in an arc.
        arc = 2.13 + 0.16 * (x / 0.75) ** 2
        rgb = mixed(white, BLACK, smooth(-edge, edge, z - arc))
        word = patrol_roof().rotate(-90, expand=True)  # read from behind, by a helicopter
        return mixed(rgb, BLACK, lettering(view, word, (-0.86 - SALOON.z0, SALOON.half), (0.36, 0.72)))
    return np.ones((view.h, view.w, 3)) * np.array(BLACK)  # the bumpers from below


def patrol() -> tuple[Image.Image, Image.Image]:
    film, rough = paint(SALOON, 131)
    wear = np.asarray(film).astype(np.float64) / 255
    base = np.ones_like(wear) * np.array(WHITE)
    for name in ("left", "right", "top", "front", "rear", "spare"):
        View(SALOON, name).put(base, livery(name))
    # As carPaint.ts dirties the cars of the street, at half strength: film covers the black, too.
    much = 0.55
    lie = 0.8 * (1 - np.exp(-4 * much * np.clip(wear[:, :, 0] - wear[:, :, 2], 0, 1)))
    rgb = mixed(base * (1 + much * (wear - 1)), DUST, lie)
    # A chip in the black shows the primer under it, lighter than the paint; the multiplier only darkens.
    # Chips are small: what is dark over a hand's breadth is soot, and a dark line is a gap.
    grey = wear.mean(axis=2)
    dark = np.clip(0.75 - grey, 0, 1) * (np.ptp(wear, axis=2) < 0.05)
    gap = blur((grey < 0.15).astype(np.float64), 1.5) > 0.04
    chip = np.clip(dark - 1.5 * blur(dark, 9), 0, 1) * ~gap
    rgb = mixed(rgb, (0.42, 0.42, 0.42), np.clip(2.2 * chip, 0, 0.9) * (base.mean(axis=2) < 0.3))
    return to_image(rgb), rough


def wheel(seed: int) -> Image.Image:
    """An alloy wheel with ten spokes and its tyre from the side, and the tread below (heavy_common's
    wheel picture: the side in the upper square, the tread strip under it)."""
    rng = np.random.default_rng(seed)
    n = 512
    r, a = polar(n)
    lip = 0.655  # the rim's edge over the tyre's
    rubber = 0.085 + 0.02 * ring_noise(rng, r, a, 5, 40)
    for at in (0.70, 0.93, 0.965):
        rubber *= 1 + 0.9 * bump(r, at, 0.006)
    letters = (np.abs(r - 0.82) < 0.026) & (ring_noise(rng, r, a, 2, 120) > 0.1) & (np.abs(np.sin(a)) > 0.86)
    rubber = np.where(letters, rubber * 1.5, rubber)
    rgb = np.repeat(rubber[:, :, None], 3, axis=2) * np.array((1.0, 1.0, 1.03))
    dust = np.clip(0.25 + 0.45 * ring_noise(rng, r, a, 3, 8) + 0.3 * smooth(0.85, 1.0, r), 0, 1)
    rgb = mixed(rgb, (0.34, 0.30, 0.25), 0.34 * dust)
    kerbed = scratches(rng, n, n, 60, (0.02, 0.08), 0.0, 1.6) * (r > 0.86) * (ring_noise(rng, r, a, 2, 5) > 0.1)
    rgb = mixed(rgb, (0.32, 0.31, 0.30), 0.5 * kerbed)

    # Behind the spokes: the barrel in the dark, the scored disc, the caliper at the top rear.
    behind = np.ones((n, n, 3)) * 0.035
    score = np.interp(r, np.linspace(0, 1, 240), 0.30 + 0.05 * rng.uniform(-1, 1, 240))
    disc = smooth(0.16, 0.18, r) * (1 - smooth(0.48, 0.49, r))
    behind = mixed(behind, np.repeat(score[:, :, None], 3, axis=2) * np.array((1.0, 0.95, 0.90)), 0.9 * disc)
    behind = mixed(behind, (0.20, 0.11, 0.07), 0.6 * bump(r, 0.485, 0.012))
    grip = smooth(0.30, 0.33, r) * (1 - smooth(0.50, 0.53, r)) * (np.cos(a - 2.5) > 0.90)
    behind = mixed(behind, (0.16, 0.15, 0.15), 0.9 * grip)
    alloy = np.asarray(rim(seed + 1).resize((n, n))).astype(np.float64) / 255
    metal = np.array((0.66, 0.67, 0.69)) * alloy
    face = np.zeros((n, n))
    for i in range(SPOKES):
        t = 2 * np.pi * i / SPOKES
        along, across = r * np.cos(a - t), r * np.sin(a - t)
        half = np.interp(along, (0.10, 0.30, 0.64), (0.045, 0.034, 0.050))
        face = np.maximum(face, (along > 0) * (1 - smooth(half, half + 0.012, np.abs(across))))
    face = np.maximum(face * (r < lip), np.maximum(1 - smooth(0.165, 0.175, r), smooth(0.600, 0.612, r)))
    shade = np.ones((n, n))
    for i in range(5):
        t = 2 * np.pi * (i + 0.5) / 5
        shade -= 0.75 * np.exp(-(((r * np.cos(a - t) - 0.105) ** 2 + (r * np.sin(a - t)) ** 2) / 0.018**2))
    shade -= 0.5 * bump(r, 0.058, 0.004)
    inner = behind * (1 - face[:, :, None]) + metal * (face * np.clip(shade, 0, 1))[:, :, None]
    rgb = np.where((r < lip)[:, :, None], inner, rgb)
    rgb = mixed(rgb, (0.02, 0.02, 0.02), 0.8 * bump(r, lip + 0.004, 0.006))

    u, v = coords(n, 128)
    tread = 0.10 + 0.015 * fbm(rng, n, 128, 24, 8, 3)
    for at in (0.22, 0.40, 0.60, 0.78):
        tread *= 1 - 0.75 * bump(v, at, 0.018)
    cross = smooth(0.85, 0.96, np.sin((u * 24 + 1.5 * np.abs(v - 0.5)) * 2 * np.pi)) * (np.abs(v - 0.5) > 0.13)
    tread *= 1 - 0.6 * blur(cross, 0.6)
    lay = 0.35 * np.clip(fbm(rng, n, 128, 9, 4, 4) + 0.35, 0, 1)
    return to_image(np.concatenate((rgb, mixed(np.repeat(tread[:, :, None], 3, axis=2), (0.33, 0.29, 0.24), lay))))


SPOKES = 10  # scripts/blender/police_car.py puts its spokes on these


def main() -> None:
    made: dict[str, Image.Image] = {}
    made["patrol_skin.jpg"], made["patrol_skin_rough.jpg"] = patrol()
    made["saloon_paint.jpg"], made["saloon_paint_rough.jpg"] = paint(SALOON, 132)
    made["saloon_glass.jpg"] = glass(SALOON, 133, solid=True)
    made["saloon_wheel.jpg"] = wheel(134)
    for name, image in made.items():
        write(OUT / name, image)
        print(f"{name}: {image.width}×{image.height}, {(OUT / name).stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    main()
