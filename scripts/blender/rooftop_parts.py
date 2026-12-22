# 屋上の設備 (what stands on Tokyo's flat roofs) for TOKYO OPEN DRIVE: 階段室, 昇降機塔・機械室,
# 高置水槽, キュービクル, 室外機 (two kinds), 冷却塔, 屋上広告の骨組み, 手すり and パラペット.
#
#   nix develop .#blender -c blender --background --factory-startup \
#     --python scripts/blender/rooftop_parts.py -- public/models/rooftop_parts.glb
#
# Sizes come from assets/rooftops/parts.json (written from src/world/rooftopSpec.ts, the definition
# the game also places by). Every part stays inside its size: checked below, so the script fails
# rather than let a part stand into its neighbour. No maker's name, logo or lettering is drawn, and the
# 屋上広告 is the bare frame.
#
# Game coordinates: +Y up, the roof at y = 0, each part centred on x = z = 0, its long side along X,
# its front to +Z. Exported with export_yup=False. One node a part under the root `RooftopParts`,
# and `<Node>Far` for beyond ~80 m; the game lays the shared picture of worn stuff on them (post_common.py),
# so each part is one draw call.
import hashlib
import json
import math
import os
import sys

import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import heavy_common as hc  # noqa: E402
from post_common import Post, post_materials  # noqa: E402

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
OUT = os.path.abspath(ARGS[0]) if ARGS else os.path.join(hc.ROOT, "public", "models", "rooftop_parts.glb")

with open(os.path.join(hc.ROOT, "assets", "rooftops", "parts.json"), "rb") as f:
    SPEC_BYTES = f.read()
SPEC = json.loads(SPEC_BYTES)

hc.start()
post_materials()
root = bpy.data.objects.new("RooftopParts", None)
bpy.context.scene.collection.objects.link(root)


class Roof(Post):
    """What stands on a roof; `is_far`: as it is seen from across the street, without its small fittings, a
    fifth of the triangles. Why not decimated: boxes and tubes have nothing to thin out but their shape."""

    def __init__(self, seed, is_far):
        super().__init__(seed)
        self.is_far = is_far

    def box(self, center, size, mat, rot=None, soft=0.0, fill=False):
        is_small = (sorted(size)[1] < 0.08 and max(size) < 3) or max(size) < 0.2
        if self.is_far and is_small:
            return None
        return super().box(center, size, mat, rot=rot, soft=0.0 if self.is_far else soft, fill=fill)

    def tube(self, points, radius, mat, segs=8, whole=False, closed=True):
        if not self.is_far:
            super().tube(points, radius, mat, segs=segs, whole=whole, closed=closed)

    def lathe(self, profile, center, mat, segs=20, axis="X", smooth=True):
        if not self.is_far:
            super().lathe(profile, center, mat, segs=segs, axis=axis, smooth=smooth)

    def slats(self, x0, x1, y0, y1, z, rows, cell, side=1, deep=0.03, back="black"):
        if self.is_far:
            self.panel((x0 + x1) / 2, (y0 + y1) / 2, z, x1 - x0, y1 - y0, side, "frame")
        else:
            super().slats(x0, x1, y0, y1, z, rows, cell, side, deep, back)


def fan(m, x, y, z, radius, facing, segs=12):
    """A fan behind its guard, looking along +Y or +Z: the dark well, four blades, rings and spokes of wire."""
    up = facing == "Y"

    def at(r, a, lift):
        u, v = r * math.cos(a), r * math.sin(a)
        return (x + u, y + lift, z + v) if up else (x + u, y + v, z + lift)

    way = (0, 1, 0) if up else (0, 0, 1)
    turns = [2 * math.pi * k / segs for k in range(segs)]
    m.count += 1
    m.face([at(radius, a, 0) for a in turns], "black", facing=way)
    if m.is_far:
        return
    for k in range(4):
        a = k * math.pi / 2 + 0.3
        m.count += 1
        blade = [at(0.12 * radius, a, 0.012), at(0.9 * radius, a - 0.10, 0.012)]
        blade += [at(0.86 * radius, a + 0.55, 0.026), at(0.12 * radius, a + 0.9, 0.022)]
        m.face(blade, "steel", facing=way)
    for share in (0.36, 0.70, 0.99):
        m.count += 1
        for a, b in zip(turns, [*turns[1:], turns[0]], strict=True):
            r0, r1 = share * radius - 0.006, share * radius + 0.006
            m.face([at(r0, a, 0.04), at(r1, a, 0.04), at(r1, b, 0.04), at(r0, b, 0.04)], "iron", facing=way)
    for k in range(4):
        a = k * math.pi / 4
        wide = 0.006 / radius
        m.count += 1
        spoke = [at(radius, a - wide, 0.042), at(radius, a + wide, 0.042)]
        spoke += [at(radius, a + math.pi - wide, 0.042), at(radius, a + math.pi + wide, 0.042)]
        m.face(spoke, "iron", facing=way)


def door(m, x, front, w=0.95, h=2.1):
    """A steel door in its frame, with its handle, hinges, sill and a small wired window."""
    for s in (1, -1):
        m.box((x + s * (w / 2 + 0.02), h / 2 + 0.02, front + 0.015), (0.05, h + 0.04, 0.05), "frame")
    m.box((x, h + 0.02, front + 0.015), (w + 0.09, 0.05, 0.05), "frame")
    m.box((x, h / 2 + 0.03, front + 0.005), (w, h - 0.06, 0.02), "door")
    m.panel(x - w * 0.18, h * 0.76, front + 0.017, 0.22, 0.42, 1, "black")
    m.tube([(x + w * 0.38, 0.98, front + 0.045), (x + w * 0.38 - 0.12, 0.98, front + 0.045)], 0.011, "steel", segs=6)
    m.box((x + w * 0.38, 0.97, front + 0.022), (0.05, 0.16, 0.012), "steel")
    for y in (0.3, h - 0.3):
        m.tube([(x - w / 2, y - 0.05, front + 0.024), (x - w / 2, y + 0.05, front + 0.024)], 0.012, "iron", segs=6)
    m.box((x, 0.04, front + 0.05), (w + 0.25, 0.08, 0.10), "slab")


def ladder(m, x, z, y0, y1, wide, across, rungs):
    """Two rails with round rungs; `across`: the axis the rungs lie along."""
    off = Vector((wide / 2, 0, 0)) if across == "x" else Vector((0, 0, wide / 2))
    for s in (1, -1):
        p = Vector((x, 0, z)) + off * s
        m.box((p.x, (y0 + y1) / 2, p.z), (0.035, y1 - y0, 0.035), "steel")
    for k in range(rungs):
        p = Vector((x, y0 + (y1 - y0) * (k + 0.6) / rungs, z))
        m.tube([p - off, p + off], 0.011, "steel", segs=5, closed=False)


def cap(m, x, y1, z, sx, sz, thick):
    """A roof slab with a drip edge: its foot drawn in under the lip."""
    m.box((x, y1 - thick / 2, z), (sx, thick, sz), "slab", soft=0.02)


def stair(is_far):
    sx, sy, sz = SPEC["stair"]["size"]
    m = Roof(1, is_far)
    slab = 0.16
    m.box((0, (sy - slab) / 2, -0.02), (sx - 0.16, sy - slab, sz - 0.22), "wall")
    cap(m, 0, sy, 0, sx, sz, slab)
    front = -0.02 + (sz - 0.22) / 2
    door(m, -0.25, front)
    side = (sx - 0.16) / 2
    m.box((side + 0.012, 1.7, -0.5), (0.03, 0.66, 0.96), "frame")
    m.box((side + 0.022, 1.7, -0.5), (0.02, 0.56, 0.86), "black")
    for k in range(4):  # the window's blades
        m.box((side + 0.030, 1.48 + 0.14 * k, -0.5), (0.012, 0.05, 0.84), "steel")
    # The rain pipe.
    m.tube([(0.72, 0, front + 0.04), (0.72, sy - slab, front + 0.04)], 0.035, "cream", segs=8, closed=False)
    m.lathe(
        [(2.28, 0.03), (2.30, 0.07), (2.36, 0.075), (2.38, 0.05)], (-0.25, 0, front + 0.05), "cream", segs=8, axis="Y"
    )
    return m


def machine(is_far):
    sx, sy, sz = SPEC["machine"]["size"]
    m = Roof(2, is_far)
    slab, low = 0.2, 2.75
    # The lift machine room (tall) and the stair's head beside it (lower), one building of two heights.
    tall_w = sx * 0.6
    x_tall = -sx / 2 + tall_w / 2
    m.box((x_tall, (sy - slab) / 2, 0), (tall_w - 0.16, sy - slab, sz - 0.2), "wall")
    cap(m, x_tall, sy, 0, tall_w, sz, slab)
    low_w = sx - tall_w
    x_low = sx / 2 - low_w / 2
    m.box((x_low - 0.05, (low - slab) / 2, -0.1), (low_w - 0.06, low - slab, sz - 0.5), "wall")
    cap(m, x_low - 0.02, low, -0.1, low_w - 0.04, sz - 0.3, slab)
    door(m, x_low, -0.1 + (sz - 0.5) / 2)
    front = (sz - 0.2) / 2
    m.slats(x_tall - 1.1, x_tall + 0.3, 2.3, 3.3, front + 0.003, 7, "frame", deep=0.05)
    m.slats(x_tall - 1.1, x_tall + 0.3, 2.3, 3.3, -front - 0.003, 7, "frame", side=-1, deep=0.05)
    door(m, x_tall + 0.95, front, 0.8, 2.0)
    # 点検のはしご up the tall part, on the low roof's side.
    ladder(m, x_tall + (tall_w - 0.16) / 2 + 0.06, -0.9, low, sy - 0.05, 0.4, "z", 5)
    m.tube(
        [(-sx / 2 + 0.3, 0, front + 0.04), (-sx / 2 + 0.3, sy - slab, front + 0.04)],
        0.04,
        "cream",
        segs=8,
        closed=False,
    )
    m.box((x_low + 0.75, 1.3, -0.1 + (sz - 0.5) / 2 + 0.05), (0.32, 0.45, 0.12), "unit", soft=0.01)  # a switch box
    return m


def tank(is_far):
    sx, sy, sz = SPEC["tank"]["size"]
    m = Roof(3, is_far)
    stand, lid = 0.6, 0.12
    bx, bz = sx - 0.2, sz - 0.2
    top = sy - lid
    # Pressed panels, two up and two across, each bulging a little; their flanges stand out as ribs.
    m.box((0, (stand + top) / 2, 0), (bx - 0.02, top - stand, bz - 0.02), "frp")
    rows = ((stand + (stand + top) / 2) / 2, (top + (stand + top) / 2) / 2)
    pw, ph = bx / 2 - 0.10, (top - stand) / 2 - 0.10
    for y in rows:
        for s in (1, -1):
            for x in (-bx / 4, bx / 4):
                m.box((x, y, s * bz / 2), (pw, ph, 0.04), "frp", soft=0.018)
            m.box((s * bx / 2, y, 0), (0.04, ph, bz - 0.10), "frp", soft=0.018)
    for y in (stand + 0.03, (stand + top) / 2, top - 0.03):
        m.box((0, y, 0), (bx + 0.08, 0.05, bz + 0.08), "frp")
    for x in (-bx / 2 + 0.01, 0, bx / 2 - 0.01):
        m.box((x, (stand + top) / 2, 0), (0.05, top - stand, bz + 0.07), "frp")
    m.box((0, top + 0.02, 0), (bx + 0.1, 0.04, bz + 0.1), "frp", soft=0.012)
    # マンホール, 10 cm proud of the lid, and the vent beside it.
    m.lathe(
        [(top + 0.03, 0.27), (sy - 0.03, 0.27), (sy - 0.03, 0.30), (sy, 0.29)], (0.45, 0, 0.2), "frp", segs=14, axis="Y"
    )
    m.tube([(-0.2, top, -0.3), (-0.2, sy - 0.03, -0.3)], 0.05, "cream", segs=8)
    for x in (-bx / 2 + 0.08, 0, bx / 2 - 0.08):
        for z in (-bz / 2 + 0.08, bz / 2 - 0.08):
            m.box((x, stand / 2, z), (0.09, stand, 0.09), "frame")
            m.box((x, 0.03, z), (0.18, 0.06, 0.18), "slab")
    for z in (-bz / 2 + 0.08, bz / 2 - 0.08):
        m.box((0, stand - 0.05, z), (bx, 0.1, 0.09), "frame")
    ladder(m, -0.55, sz / 2 - 0.03, 0.0, sy - 0.1, 0.4, "x", 7)
    m.tube([(sx / 2 - 0.06, 0, -0.3), (sx / 2 - 0.06, stand + 0.3, -0.3)], 0.045, "steel", segs=8, closed=False)
    m.tube([(sx / 2 - 0.06, stand + 0.3, -0.3), (bx / 2 - 0.05, stand + 0.3, -0.3)], 0.045, "steel", segs=8)
    m.lathe(
        [(0.28, 0.045), (0.28, 0.058), (0.40, 0.058), (0.40, 0.045)], (sx / 2 - 0.06, 0, -0.3), "iron", segs=8, axis="Y"
    )
    return m


def cubicle(is_far):
    sx, sy, sz = SPEC["cubicle"]["size"]
    m = Roof(4, is_far)
    base, roof = 0.2, 0.1
    m.box((0, base / 2, 0), (sx - 0.1, base, sz - 0.15), "slab")
    m.box((0, (base + sy - roof) / 2, 0), (sx - 0.12, sy - roof - base, sz - 0.16), "unit")
    m.box((0, sy - roof / 2, 0), (sx, roof, sz), "unit", soft=0.02)
    front = (sz - 0.16) / 2
    doors = 4
    width = (sx - 0.12) / doors
    tall = sy - roof - base - 0.08
    for s in (-1, 1):
        for k in range(doors):
            x = -(sx - 0.12) / 2 + (k + 0.5) * width
            m.box((x, base + tall / 2 + 0.04, s * (front + 0.010)), (width - 0.035, tall, 0.022), "unit", soft=0.006)
            m.slats(x - width * 0.3, x + width * 0.3, base + 0.18, base + 0.48, s * (front + 0.022), 5, "unit", s, 0.02)
            m.box((x + s * width * 0.34, 1.2, s * (front + 0.032)), (0.035, 0.20, 0.024), "black", soft=0.006)
            for y in (0.45, 1.9):
                m.box((x - s * width * 0.46, y, s * (front + 0.026)), (0.03, 0.10, 0.02), "iron")
    for x in (-sx / 2 + 0.3, sx / 2 - 0.3):  # the lifting eyes' plates and the roof's vent
        m.box((x, sy - 0.12, front + 0.035), (0.10, 0.06, 0.03), "iron")
    return m


def ac_large(is_far):
    sx, sy, sz = SPEC["acLarge"]["size"]
    m = Roof(5, is_far)
    base = 0.15
    for z in (-sz / 2 + 0.08, sz / 2 - 0.08):
        m.box((0, base / 2, z), (sx, base, 0.10), "frame")
        for x in (-sx / 2 + 0.2, 0, sx / 2 - 0.2):
            m.box((x, 0.02, z), (0.16, 0.04, 0.14), "black")
    n = 3
    pitch = sx / n
    w, d, top = pitch - 0.05, sz - 0.12, sy - 0.14
    for k in range(n):
        x = -sx / 2 + pitch * (k + 0.5)
        m.box((x, (base + top) / 2, 0), (w, top - base, d), "unit", soft=0.012)
        # The coil's fins on both long sides, above the service panel, behind their wire guard.
        for s in (-1, 1):
            tall, middle = (top - base) * 0.60, (base + top) / 2 + 0.2
            m.panel(x, middle, s * (d / 2 + 0.004), w - 0.12, tall, s, "fin")
            for q in range(5):
                m.box((x, middle + tall * (q / 4 - 0.5), s * (d / 2 + 0.014)), (w - 0.10, 0.012, 0.012), "unit")
            for q in (-1, 0, 1):
                m.box((x + q * (w - 0.12) / 2, middle, s * (d / 2 + 0.014)), (0.012, tall, 0.014), "unit")
            m.box((x, base + 0.17, s * (d / 2 + 0.006)), (w - 0.16, 0.26, 0.014), "unit", soft=0.004)
        ring = [
            (top - 0.01, d * 0.47),
            (top + 0.03, d * 0.455),
            (sy - 0.01, d * 0.44),
            (sy, d * 0.425),
            (top, d * 0.40),
        ]
        n_turns = 8 if is_far else 16
        ring = [ring[0], ring[3]] if is_far else ring
        turns = [2 * math.pi * i / n_turns for i in range(n_turns)]
        m.count += 1
        for (y0, r0), (y1, r1) in zip(ring, ring[1:], strict=False):
            for a, b in zip(turns, [*turns[1:], turns[0]], strict=True):
                quad = [
                    (x + r * math.cos(t), y, r * math.sin(t))
                    for y, r, t in ((y0, r0, a), (y1, r1, a), (y1, r1, b), (y0, r0, b))
                ]
                t = (a + b) / 2 if b > a else a + 0.2
                way = Vector((math.cos(t), 0.4, math.sin(t)))
                m.face(quad, "unit", facing=way if r1 > d * 0.41 else -way + Vector((0, 0.8, 0)), smooth=True)
        fan(m, x, sy - 0.06, 0, d * 0.42, "Y", 8 if is_far else 14)
    m.tube([(-sx / 2 + 0.1, 0.10, -sz / 2 + 0.05), (sx / 2 - 0.1, 0.10, -sz / 2 + 0.05)], 0.035, "cream", segs=8)
    return m


def ac_small(is_far):
    sx, sy, sz = SPEC["acSmall"]["size"]
    m = Roof(6, is_far)
    base = 0.14
    for z in (-sz / 2 + 0.06, sz / 2 - 0.06):
        m.box((0, base / 2, z), (sx, base, 0.10), "slab", soft=0.01)
    w, d, h = sx / 2 - 0.08, sz - 0.12, sy - base
    for s in (-1, 1):
        x = s * (sx / 4)
        m.box((x, base + h / 2, -0.03), (w, h, d), "unit", soft=0.014)
        for y in (base + h * 0.27, base + h * 0.73):
            fan(m, x - 0.08, y, d / 2 - 0.028, 0.28, "Z")
        m.panel(x, base + h / 2, -0.03 - d / 2 - 0.003, w - 0.10, h - 0.16, -1, "fin")
        m.box((x + w / 2 - 0.07, base + h * 0.30, d / 2 - 0.026), (0.10, h * 0.5, 0.012), "unit", soft=0.004)
        pipe = [(x + w / 2 - 0.05, base + 0.16, d / 2 - 0.03), (x + w / 2 - 0.05, base + 0.10, d / 2 + 0.03)]
        m.tube([*pipe, (x + w / 2 - 0.05, 0.03, d / 2 + 0.035)], 0.022, "cream", segs=6)
    return m


def cooling(is_far):
    sx, sy, sz = SPEC["cooling"]["size"]
    m = Roof(7, is_far)
    base, ring = 0.35, 0.35
    top = sy - ring
    for x in (-sx / 2 + 0.15, sx / 2 - 0.15):
        m.box((x, base / 2, 0), (0.12, base, sz - 0.1), "frame")
        for z in (-sz / 2 + 0.2, sz / 2 - 0.2):
            m.box((x, 0.04, z), (0.24, 0.08, 0.24), "slab")
    m.box((0, base + 0.2, 0), (sx - 0.06, 0.4, sz - 0.06), "frp", soft=0.03)  # the basin
    m.box((0, (base + top) / 2, 0), (sx - 0.2, top - base, sz - 0.12), "frp", soft=0.02)
    for x in (-0.7, 0, 0.7):  # the casing's ribs
        for s in (1, -1):
            m.box((x, (base + 0.4 + top) / 2, s * (sz / 2 - 0.05)), (0.05, top - base - 0.42, 0.03), "frp")
    for s in (-1, 1):
        # Louvred air intakes on the two short sides.
        x = s * (sx / 2 - 0.1)
        m.box((x, (base + 0.4 + top) / 2, 0), (0.04, top - base - 0.6, sz - 0.4), "black")
        for k in range(0 if is_far else 8):
            y = base + 0.56 + k * (top - base - 0.78) / 7
            a, b, z = x + s * 0.075, x + s * 0.015, sz / 2 - 0.2
            m.count += 1
            m.face(
                [(a, y - 0.04, -z), (a, y - 0.04, z), (b, y + 0.06, z), (b, y + 0.06, -z)], "frp", facing=(s, 0.5, 0)
            )
            m.face(
                [(a, y - 0.04, -z), (a, y - 0.04, z), (b, y + 0.06, z), (b, y + 0.06, -z)], "frp", facing=(-s, -0.5, 0)
            )
    r = sz / 2 - 0.2
    wall = [
        (top - 0.01, r),
        (top + 0.06, r * 0.95),
        (sy - 0.08, r * 0.94),
        (sy, r * 0.99),
        (sy, r * 0.95),
        (top + 0.1, r * 0.91),
    ]
    n_turns = 10 if is_far else 20
    turns = [2 * math.pi * i / n_turns for i in range(n_turns)]
    m.count += 1
    for i, ((y0, r0), (y1, r1)) in enumerate(zip(wall, wall[1:], strict=False)):
        for a, b in zip(turns, [*turns[1:], turns[0] + 2 * math.pi], strict=True):
            quad = [
                (q * math.cos(t), y, q * math.sin(t))
                for y, q, t in ((y0, r0, a), (y1, r1, a), (y1, r1, b), (y0, r0, b))
            ]
            t = (a + b) / 2
            way = Vector((math.cos(t), 0, math.sin(t))) * (1 if i < 3 else -1) + Vector((0, 0.5 if i >= 2 else 0, 0))
            m.face(quad, "frp", facing=way, smooth=True)
    fan(m, 0, sy - 0.14, 0, r * 0.92, "Y", n_turns)
    m.box((0, sy - 0.05, 0), (r * 1.88, 0.05, 0.05), "steel")
    m.lathe(
        [(sy - 0.14, 0.12), (sy - 0.04, 0.12), (sy - 0.02, 0.08)], (0, 0, 0), "tank", segs=10, axis="Y"
    )  # its motor
    m.tube([(0.9, base + 0.1, sz / 2 - 0.05), (0.9, 0.10, sz / 2 - 0.06)], 0.05, "steel", segs=8)
    ladder(m, -0.9, sz / 2 - 0.02, 0.0, top, 0.36, "x", 6)
    return m


def billboard(is_far):
    sx, sy, sz = SPEC["billboard"]["size"]
    m = Roof(8, is_far)
    t = 0.1
    front, back = sz / 2 - t / 2, -sz / 2 + t / 2
    xs = [-sx / 2 + t / 2 + (sx - t) * k / 4 for k in range(5)]
    ys = [0.5 + (sy - 0.5 - t / 2) * k / 3 for k in range(4)]
    for x in xs:
        # H-section posts: two flanges and the web between them.
        for s in (1, -1):
            m.box((x, sy / 2, front + s * 0.044), (t, sy, 0.010), "frame")
        m.box((x, sy / 2, front), (0.008, sy, 0.080), "frame")
        m.box((x, 0.012, front), (min(0.2, t), 0.024, t), "iron")
        # A raking strut from the post's head down to the roof behind.
        m.bar((x, sy * 0.82, front - 0.04), (x, 0.10, back + 0.02), 0.065, 0.065, "frame", soft=0.0)
        m.bar((x, sy * 0.42, front - 0.04), (x, sy * 0.41, 0.02), 0.05, 0.05, "frame", soft=0.0)
        m.box((x, 0.05, back + 0.02), (0.1, 0.1, 0.12), "slab")
        m.box((x, sy * 0.82, front - 0.05), (0.012, 0.16, 0.09), "iron")  # the gusset
    for y in ys:
        for q, h in ((0.014, 0.05), (-0.014, 0.05)):  # angles across, their two legs
            m.box(
                (0, y + q * 0, front + 0.030 + q),
                (sx - 2 * t, h if q > 0 else 0.007, 0.007 if q > 0 else 0.035),
                "frame",
            )
    for k in range(0, 4, 2):
        for a, b in ((xs[k], xs[k + 1]), (xs[k + 2], xs[k + 1])):
            m.bar((a, ys[0], front - 0.01), (b, ys[-1], front - 0.01), 0.045, 0.012, "frame", soft=0.0)
    m.box((0, ys[1] - 0.12, -0.18), (sx - 0.2, 0.03, 0.35), "steel")  # the painters' walk behind it
    return m


def rail(is_far):
    sx, sy, sz = SPEC["rail"]["size"]
    m = Roof(9, is_far)
    m.box((0, sy - 0.02, 0), (sx, 0.04, 0.06), "steel", soft=0.0)
    for y in (0.2, 0.5, 0.8):
        m.tube([(-sx / 2, y, 0), (sx / 2, y, 0)], 0.014, "steel", segs=6, closed=False)
    # The end posts are halves: the next module's makes them whole.
    for k in range(3):
        x = -sx / 2 + sx * k / 2
        w = 0.05 if k == 1 else 0.025
        x += 0.0125 if k == 0 else (-0.0125 if k == 2 else 0)
        m.box((x, sy / 2 - 0.02, 0), (w, sy - 0.04, 0.05), "steel")
        m.box((x, 0.006, 0), (w, 0.012, sz), "iron")
    return m


def parapet(is_far):
    sx, sy, sz = SPEC["parapet"]["size"]
    m = Roof(10, is_far)
    m.box((0, (sy - 0.06) / 2, 0), (sx, sy - 0.06, sz - 0.04), "slab")
    m.box((0, sy - 0.02, 0), (sx, 0.04, sz), "sheet")  # the coping's sheet, its lips turned down
    if not is_far:
        for s in (1, -1):
            m.box((0, sy - 0.045, s * (sz / 2 - 0.004)), (sx, 0.05, 0.008), "sheet")
    return m


BUILD = {
    "stair": stair,
    "machine": machine,
    "tank": tank,
    "cubicle": cubicle,
    "acLarge": ac_large,
    "acSmall": ac_small,
    "cooling": cooling,
    "billboard": billboard,
    "rail": rail,
    "parapet": parapet,
}
assert set(BUILD) == set(SPEC), "rooftopSpec.ts and rooftop_parts.py name different parts"
# A railing is all bars.
ONE_SHAPE = ("rail",)
misfits = []
for key, build in BUILD.items():
    ob = build(False).obj(SPEC[key]["node"], parent=root)
    if key not in ONE_SHAPE:
        build(True).obj(SPEC[key]["node"] + "Far", parent=root)
    size = SPEC[key]["size"]
    xs, ys, zs = ([v.co[a] for v in ob.data.vertices] for a in range(3))
    bounds = (min(xs), max(xs), min(ys), max(ys), min(zs), max(zs))
    limits = (-size[0] / 2, size[0] / 2, 0, size[1], -size[2] / 2, size[2] / 2)
    for i, (got, limit) in enumerate(zip(bounds, limits, strict=True)):
        out = limit - got if i % 2 == 0 else got - limit
        if out > 1e-4:
            misfits.append(f"{key} stands {out:.3f} m out of its size (bound {i}: {got:.3f}, limit {limit:.3f})")
if misfits:
    raise SystemExit("\n".join(misfits))

root["specSha256"] = hashlib.sha256(SPEC_BYTES).hexdigest()
hc.export(OUT)
