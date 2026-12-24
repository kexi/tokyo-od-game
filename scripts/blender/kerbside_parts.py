# What stands along Tokyo's kerbsides for TOKYO OPEN DRIVE: a vending machine with one of two lit
# windows, its recycling bin, a ママチャリ on its stand and a 軽ワゴン; before the buildings a 鉢植え, a
# プランター, an air-conditioner's 室外機, a ゴミ集積所's folded net and its box, two のぼり, an A型の立て看板
# and a postbox; on and before the shops' walls three 日よけ, a shutter and two lots of goods; by wide roads a
# panel of the 歩行者用の柵 and a roadworks; round a station a rack for bicycles, a タクシーのりば and a 周辺案内図;
# and a カーブミラー's pole and one mirror on its arm.
#
#   nix develop .#blender -c blender --background --factory-startup --python-exit-code 1 \
#     --python scripts/blender/kerbside_parts.py -- public/models/kerbside.glb
#
# Sizes come from assets/kerbside/parts.json (written from src/world/kerbsideSpec.ts, which the game
# places them by); a part that leaves its box stops the script. No maker's name, logo, or lettering
# but the common words on the machines' windows (scripts/textures/vending_textures.py); the car's
# plates are blank.
#
# Game coordinates: +Y up, the ground at y = 0, the box's middle at x = z = 0; +Z is the machine's
# front (its back to the wall) and the vehicles' nose. Exported with export_yup=False.
#
# Everything is worn: two pictures of samples (scripts/textures/street_wear.py, streetside_textures.py)
# clothe all the parts, each piece from a place of its own (street_common.py). Materials named `Tint*` take the
# instance's colour, `StreetParts` is drawn as it is; the game merges a part's meshes by these two, so a
# part is at most two draw calls (kerbside.ts).
# - Vending, VendingDisplayA / B (the lit window alone), RecycleBin, ParkedBike and KeiWagon, and
#   ParkedBikeFar and KeiWagonFar, which are drawn from a few car lengths on (kerbside.ts CLOSE_WITHIN).
# - PotPlant, Planter (TintPot), AirCon (TintAircon), GarbageNet, GarbageBox (TintNet), NoboriPole with
#   NoboriFlagA / B, StandBoard with StandBoardFace (cloth and board from the printed sheet), PostBox (no mark).
# - AwningRed / Green / Plain, Shutter (these two take the instance's colour as a whole), GoodsFruit,
#   GoodsWagon, GoodsCovered, Fence, Roadworks (cones, bars and board), BikeRack, TaxiSign, MapBoard:
#   one mesh each with the printed sheet's material alone, so each is one draw call.
# - MirrorPole with
#   its child MirrorBar across it (along X), and MirrorHead with MirrorGlass (a mirror of its own material).
#   The mirror's frame has its clamp on the bar at x = z = 0 and looks along +Z; the game hangs one for each
#   arm of the junction, side by side on the bar.
#
# Why a bicycle of its own and not bicycle.glb's: that one is 8,500 triangles in many primitives with
# its moving parts apart, for a few riders; this stands still, in rows.
import hashlib
import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "..", "textures"))
import heavy_common as hc  # noqa: E402
import police_common as pc  # noqa: E402
from bike_common import curve  # noqa: E402
from police_common import empty, log  # noqa: E402
from street_common import PRINTED, TEX, Printed, Street, seeded, street_materials, turn_x  # noqa: E402
from vehicle_layout import KEI  # noqa: E402

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
OUT = os.path.abspath(ARGS[0]) if ARGS else os.path.join(pc.ROOT, "public", "models", "kerbside.glb")

with open(os.path.join(pc.ROOT, "assets", "kerbside", "parts.json"), "rb") as f:
    SPEC_BYTES = f.read()
S = json.loads(SPEC_BYTES)

pc.reset()
street_materials(("TintVending", "TintBike", "TintPot", "TintAircon", "TintNet"))
hc.material("VendingDisplay", roughness=0.15, tex=os.path.join(TEX, "vending_display.png"), emissive=True)
hc.material(
    "TintCar",
    metallic=0.15,
    roughness=0.8,
    tex=os.path.join(TEX, "kei_skin.jpg"),
    rough=os.path.join(TEX, "kei_rough.jpg"),
)
hc.material(PRINTED, roughness=0.8, tex=os.path.join(TEX, "streetside_signs.jpg"))
hc.material("MirrorGlass", 0xD2D8DE, metallic=1.0, roughness=0.05)
hc.MAT["VendingDisplay"].use_backface_culling = True
root = empty("Kerbside")
TAU = 2 * math.pi


def ring(centre, radius, n, axis="z", start=0.0, sweep=TAU):
    """Points round a circle in the plane across `axis`."""
    cx, cy, cz = centre
    out = []
    for k in range(n):
        a = start + sweep * k / (n if sweep >= TAU - 1e-6 else n - 1)
        c, s = radius * math.cos(a), radius * math.sin(a)
        out.append({"x": (cx, cy + s, cz + c), "y": (cx + c, cy, cz + s), "z": (cx + c, cy + s, cz)}[axis])
    return out


# ---------------------------------------------------------------------------- vending machine
v = S["vending"]
W, D, H = v["width"], v["depth"], v["height"]
win = v["display"]
FRONT = D / 2 - 0.045  # the door's face; the trim stands out from it to the box's own depth
LEGS = 0.09
vm = Street(11, "TintVending", ("enamel",))
# The cabinet and its door, a dark joint between them; feet, and the plinth's slats that let the heat out.
vm.span(-W / 2 + 0.002, W / 2 - 0.002, LEGS, H - 0.004, -D / 2, FRONT - 0.075, "enamel", soft=0.012)
vm.span(-W / 2 + 0.008, W / 2 - 0.008, LEGS + 0.006, H - 0.012, FRONT - 0.076, FRONT - 0.066, "dark")
vm.span(-W / 2 + 0.002, W / 2 - 0.002, LEGS, H - 0.004, FRONT - 0.067, FRONT, "enamel", soft=0.014)
vm.span(-W / 2 + 0.05, W / 2 - 0.05, 0.025, LEGS, -D / 2 + 0.06, FRONT - 0.05, "dark")
for sx in (-1, 1):
    for z in (-D / 2 + 0.08, FRONT - 0.09):
        vm.lathe(
            [(0.0, 0.036), (0.012, 0.036), (0.02, 0.014), (LEGS, 0.014)], (sx * (W / 2 - 0.08), 0, z), "steel", 8, "Y"
        )
    for k in range(7):  # louvres low on both sides
        vm.box((sx * (W / 2 - 0.001), 0.20 + 0.032 * k, -0.10), (0.006, 0.013, 0.30), "dark")
for k in range(5):
    vm.box((0, 0.034 + 0.011 * k, FRONT - 0.045), (W - 0.12, 0.005, 0.012), "steel")
y0, y1 = win["y"] - win["height"] / 2, win["y"] + win["height"] / 2
hw = win["width"] / 2
# The window's frame, mitred and bevelled, standing out so that the glass lies back in the door.
outer = [
    (-W / 2 + 0.012, y0 - 0.035),
    (W / 2 - 0.012, y0 - 0.035),
    (W / 2 - 0.012, y1 + 0.035),
    (-W / 2 + 0.012, y1 + 0.035),
]
inner = [(-hw, y0), (hw, y0), (hw, y1), (-hw, y1)]
mid = [((a[0] * 0.35 + b[0] * 0.65), (a[1] * 0.35 + b[1] * 0.65)) for a, b in zip(outer, inner, strict=True)]
for ring_a, za, ring_b, zb, way in (
    (outer, FRONT, outer, FRONT + 0.026, "out"),
    (outer, FRONT + 0.026, mid, FRONT + 0.034, "front"),
    (mid, FRONT + 0.034, inner, FRONT + 0.028, "front"),
    (inner, FRONT + 0.028, inner, FRONT + 0.004, "in"),
):
    vm.count += 1
    for k in range(4):
        j = (k + 1) % 4
        a, b, c, d = ring_a[k], ring_a[j], ring_b[j], ring_b[k]
        side = ((0, -1, 0), (1, 0, 0), (0, 1, 0), (-1, 0, 0))[k]
        facing = {"out": side, "front": (0, 0, 1), "in": tuple(-c_ for c_ in side)}[way]
        vm.face([(*a, za), (*b, za), (*c, zb), (*d, zb)], "dark", facing=facing)
# Below it: a poster's panel, the coin and note panel, the chute with its flap, the lock and the hinges.
PY = y0 - 0.165
vm.box((-0.135, PY, FRONT + 0.004), (0.60, 0.19, 0.012), "plastic", soft=0.003)
vm.box((W / 2 - 0.155, PY, FRONT + 0.006), (0.235, 0.215, 0.016), "steel", soft=0.004)
vm.box((W / 2 - 0.19, PY + 0.065, FRONT + 0.016), (0.125, 0.034, 0.012), "dark", soft=0.003)  # notes
vm.box((W / 2 - 0.19, PY + 0.067, FRONT + 0.023), (0.092, 0.006, 0.004), "lens")
vm.lathe([(0.0, 0.017), (0.012, 0.015)], (W / 2 - 0.085, PY + 0.06, FRONT + 0.013), "dark", 10, "Z")  # coins
vm.box((W / 2 - 0.085, PY + 0.06, FRONT + 0.0255), (0.004, 0.022, 0.002), "steel")
vm.box((W / 2 - 0.10, PY + 0.012, FRONT + 0.018), (0.04, 0.018, 0.012), "reflector", soft=0.003)  # change lever
vm.box((W / 2 - 0.20, PY + 0.010, FRONT + 0.015), (0.09, 0.030, 0.004), "tail")  # the amount's display
vm.box((W / 2 - 0.155, PY - 0.062, FRONT + 0.012), (0.12, 0.062, 0.012), "dark", soft=0.004)  # change cup
vm.box((W / 2 - 0.155, PY - 0.048, FRONT + 0.020), (0.105, 0.036, 0.004), "glass", rot=turn_x(-0.18))
CY = LEGS + 0.20
vm.box((-0.03, CY, FRONT + 0.004), (0.78, 0.235, 0.022), "steel", soft=0.008)
vm.box((-0.03, CY, FRONT + 0.010), (0.69, 0.165, 0.016), "dark", soft=0.004)
vm.box((-0.03, CY + 0.012, FRONT + 0.026), (0.67, 0.128, 0.007), "glass", rot=turn_x(-0.10), soft=0.002)
vm.box((-0.03, CY - 0.060, FRONT + 0.026), (0.30, 0.012, 0.010), "steel", soft=0.003)
vm.lathe([(0.0, 0.021), (0.010, 0.021), (0.016, 0.016)], (W / 2 - 0.06, CY + 0.02, FRONT - 0.001), "steel", 12, "Z")
for y in (0.24, H - 0.14):
    vm.box((-W / 2 + 0.006, y, FRONT - 0.07), (0.010, 0.10, 0.035), "steel", soft=0.003)
vm.box((0, H - 0.075, FRONT + 0.002), (W - 0.30, 0.055, 0.006), "plastic")
vm.fit((W, H, D))
vm.obj("Vending", parent=root)
for k, name in enumerate(("VendingDisplayA", "VendingDisplayB")):
    glass = hc.Mesh()
    u0, u1 = k / 2, (k + 1) / 2
    z = FRONT + 0.008
    # Seen from +Z, +X is on the right hand.
    glass.face(
        [(-hw, y0, z), (hw, y0, z), (hw, y1, z), (-hw, y1, z)],
        "VendingDisplay",
        uvs=[(u0, 0), (u1, 0), (u1, 1), (u0, 1)],
        facing=(0, 0, 1),
    )
    glass.obj(name, parent=root)

# ---------------------------------------------------------------------------- recycling bin
b = S["bin"]
BW, BD, BH = b["width"] / 2, b["depth"] / 2, b["height"]
bn = Street(12)


def box_ring(m, half_w, half_d, y, r=0.035):
    """A rounded rectangle at height y, 16 points."""
    pts = hc.oblong(-half_w, half_w, -half_d, half_d, r, 3)
    return [m.bm.verts.new((x, y, z)) for x, z in pts]


def shell(m, rings, cell, cap_top=False, cap_foot=False):
    m.count += 1
    for lo, hi in zip(rings, rings[1:], strict=False):
        n = len(lo)
        for i in range(n):
            j = (i + 1) % n
            mid_ = (lo[i].co + lo[j].co) / 2
            up = 0.3 if hi[i].co.y == lo[i].co.y else 0.0
            m.face([lo[i], lo[j], hi[j], hi[i]], cell, facing=(mid_.x, up, mid_.z), smooth=True)
    if cap_top:
        m.face(rings[-1], cell, facing=(0, 1, 0))
    if cap_foot:
        m.face(rings[0], cell, facing=(0, -1, 0))


shell(
    bn,
    [
        box_ring(bn, BW - i, BD - i, y)
        for y, i in ((0.0, 0.045), (0.03, 0.038), (0.05, 0.038), (0.40, 0.024), (0.78, 0.012))
    ],
    "bin",
)
shell(
    bn,
    [
        box_ring(bn, BW - i, BD - i, y)
        for y, i in ((0.755, 0.004), (0.80, 0.002), (0.93, 0.008), (0.975, 0.022), (BH - 0.004, 0.06))
    ],
    "lid",
    cap_top=True,
)
for sx in (-1, 1):
    for sz in (-1, 1):  # two round holes in front and behind, their rims proud, the dark in them
        at = (sx * 0.088, 0.865, sz * (BD - 0.006))
        bn.lathe([(-0.012, 0.072), (0.003, 0.070), (0.004, 0.058), (-0.010, 0.056)], at, "dark", 14, "Z")
    bn.box((sx * (BW - 0.016), 0.66, 0), (0.024, 0.035, 0.14), "bin", soft=0.008)  # handles
bn.box((0, 0.56, BD - 0.020), (0.24, 0.17, 0.004), "plastic")  # what was the label
bn.fit((2 * BW, BH, 2 * BD))
bn.obj("RecycleBin", parent=root)

# ---------------------------------------------------------------------------- bicycle on its stand
bike = S["bicycle"]
R = 0.33
HALF = bike["length"] / 2
# The mudguards reach 2.5 cm beyond the tyres.
ZF, ZR = HALF - R - 0.027, -(HALF - R - 0.027)


def band(m, centre, profile, cell, segs, a0=0.0, sweep=TAU):
    """A turned band about the axle: `profile` of (x, radius) all round its section, open at the ends of a sweep."""
    m.count += 1
    cy, cz = centre
    n = segs if sweep >= TAU - 1e-6 else segs + 1
    loops = []
    for k in range(n):
        a = a0 + sweep * k / segs
        loops.append([m.bm.verts.new((x, cy + r * math.sin(a), cz + r * math.cos(a))) for x, r in profile])
    middle = sum(r for _, r in profile) / len(profile)
    around = 0.0
    for k in range(segs):
        p, q = loops[k], loops[(k + 1) % n]
        a = a0 + sweep * (k + 0.5) / segs
        for i in range(len(profile)):
            j = (i + 1) % len(profile)
            x = (profile[i][0] + profile[j][0]) / 2
            dr = (profile[i][1] + profile[j][1]) / 2 - middle
            long = sweep / segs * middle
            uvs = [
                (around, 0.02 * i),
                (around, 0.02 * i + 0.02),
                (around + long, 0.02 * i + 0.02),
                (around + long, 0.02 * i),
            ]
            m.face(
                [p[i], p[j], q[j], q[i]],
                cell,
                uvs=uvs,
                facing=(x, dr * math.sin(a), dr * math.cos(a)),
                smooth=True,
                metric=True,
            )
        around += long


def bicycle(name, near, seed):
    """A ママチャリ on its two-legged stand; `near`: with its cables, rods and basket wires."""
    m = Street(seed, "TintBike", ("enamel",))
    segs, bars = (26, 6) if near else (12, 3)

    def bar(points, r, cell="steel", n=None):
        m.tube(points, r, cell, segs=n or bars, closed=near)

    for z in (ZF, ZR):
        tyre = (
            [
                (-0.013, R - 0.034),
                (-0.020, R - 0.018),
                (-0.011, R - 0.003),
                (0.0, R),
                (0.011, R - 0.003),
                (0.020, R - 0.018),
                (0.013, R - 0.034),
            ]
            if near
            else [(-0.018, R - 0.032), (-0.015, R), (0.015, R), (0.018, R - 0.032)]
        )
        band(m, (R, z), tyre, "rubber", segs)
        band(
            m, (R, z), [(-0.013, R - 0.034), (0.013, R - 0.034), (0.010, R - 0.048), (-0.010, R - 0.048)], "steel", segs
        )
        m.tube([(-0.05, R, z), (0.05, R, z)], 0.018, "steel", segs=8 if near else 4)
        count = 14 if near else 6
        for k in range(count):  # spokes, each to its own side of the hub
            a, x = TAU * k / count, 0.022 * (-1) ** k
            foot = (x, R + 0.016 * math.sin(a + 0.9), z + 0.016 * math.cos(a + 0.9))
            m.tube(
                [foot, (0, R + (R - 0.047) * math.sin(a), z + (R - 0.047) * math.cos(a))],
                0.0022,
                "steel",
                3,
                closed=False,
            )
        gr = R + 0.021
        guard = [
            (-0.027, gr - 0.012),
            (-0.018, gr + 0.001),
            (0.0, gr + 0.005),
            (0.018, gr + 0.001),
            (0.027, gr - 0.012),
            (0.0, gr - 0.001),
        ]
        if not near:
            guard = [(-0.027, gr - 0.008), (0.0, gr + 0.004), (0.027, gr - 0.008)]
        a0, sweep = (math.radians(-12), math.radians(150)) if z == ZF else (math.radians(38), math.radians(164))
        band(m, (R, z), guard, "steel", 12 if near else 6, a0, sweep)
        if near:  # its stays
            for sx in (-1, 1):
                a = a0 + 0.12 if z == ZF else a0 + sweep - 0.12
                end = (sx * 0.026, R + gr * math.sin(a), z + gr * math.cos(a))
                m.tube([(sx * 0.055, R, z), end], 0.0025, "steel", 3, closed=False)
    head_top, head_bot = Vector((0, 0.82, ZF - 0.225)), Vector((0, 0.60, ZF - 0.150))
    bb, seat_top = Vector((0, 0.28, -0.06)), Vector((0, 0.74, -0.26))
    axle = Vector((0, R, ZR))
    # The low bent frame of a ママチャリ, its brace, the head and seat tubes, the rear triangle.
    low = [
        head_bot + Vector((0, 0.05, -0.02)),
        (0, 0.49, ZF - 0.27),
        (0, 0.345, ZF - 0.42),
        bb + Vector((0, 0.01, 0.03)),
    ]
    bar(curve(low, 4 if near else 1), 0.021, "enamel", 8 if near else 4)
    bar([bb, seat_top], 0.016, "enamel", 8 if near else 4)
    bar([head_bot, head_top], 0.021, "enamel", 8 if near else 4)
    m.tube([bb - Vector((0.036, 0, 0)), bb + Vector((0.036, 0, 0))], 0.024, "enamel", 8 if near else 4)
    for sx in (-1, 1):
        x = Vector((sx * 0.055, 0, 0))
        bar([bb + x * 0.5, bb.lerp(axle, 0.5) + x * 0.95, axle + x], 0.010, "enamel")
        bar([seat_top + Vector((sx * 0.014, -0.10, 0)), axle + x], 0.008, "enamel")
        bar(
            [
                head_bot + Vector((sx * 0.030, -0.01, 0.01)),
                Vector((sx * 0.046, R + 0.12, ZF - 0.045)),
                Vector((sx * 0.050, R, ZF)),
            ],
            0.012,
            "enamel",
        )
    # Saddle on its post and springs.
    bar([seat_top, seat_top + Vector((0, 0.10, -0.03))], 0.013)
    sy, sz = 0.875, -0.31
    rows = [
        (0.145, 0.020, 0.0),
        (0.08, 0.030, 0.004),
        (0.0, 0.058, 0.006),
        (-0.07, 0.098, 0.010),
        (-0.115, 0.080, 0.008),
    ]
    m.count += 1
    prev = None
    for dz, half, up in rows:
        row = [
            m.bm.verts.new((half * c, sy + up + 0.026 * s, sz + dz))
            for c, s in ((-1, -1.0), (-0.8, 0.5), (0, 1.0), (0.8, 0.5), (1, -1.0))
        ]
        if prev:
            for i in range(4):
                m.face([prev[i], prev[i + 1], row[i + 1], row[i]], "dark", facing=((i - 1.5) * 0.4, 1, 0), smooth=True)
            m.face([prev[0], row[0], row[4], prev[4]], "dark", facing=(0, -1, 0))
        else:
            m.face(row, "dark", facing=(0, 0, 1))
        prev = row
    m.face(prev, "dark", facing=(0, 0, -1))
    if near:
        for sx in (-1, 1):
            spring = [(sx * 0.052, sy - 0.075 + 0.05 * i / 9, sz - 0.075) for i in range(10)]
            spring = [
                (p[0] + 0.012 * math.cos(i * 2.1), p[1], p[2] + 0.012 * math.sin(i * 2.1)) for i, p in enumerate(spring)
            ]
            m.tube(spring, 0.003, "steel", 3, closed=False)
    # Stem and swept-back handlebar, grips, brake levers, bell, lock's cable.
    stem = head_top + Vector((0, 0.13, -0.035))
    bar([head_top, stem], 0.012)
    end = bike["width"] / 2 - 0.018
    for sx in (-1, 1):
        sweep_ = [
            stem,
            stem + Vector((sx * 0.10, 0.045, 0.035)),
            stem + Vector((sx * 0.20, 0.055, -0.03)),
            (sx * (end - 0.012), 0.99, ZF - 0.44),
            (sx * end, 0.985, ZF - 0.52),
        ]
        path = curve(sweep_, 3 if near else 1)
        bar(path, 0.011)
        m.tube(
            [path[-1] - (path[-1] - path[-3 if near else -2]).normalized() * 0.11, path[-1]],
            0.017,
            "rubber",
            7 if near else 4,
        )
        if near:
            lever = path[-1] - (path[-1] - path[-3]).normalized() * 0.12
            m.tube(
                [lever, lever + Vector((sx * 0.004, -0.030, 0.0)), lever + Vector((sx * 0.012, -0.045, -0.09))],
                0.005,
                "steel",
                4,
            )
            m.tube(
                curve(
                    [
                        lever,
                        lever + Vector((-sx * 0.04, 0.02, 0.10)),
                        (sx * 0.02, 0.86, ZF - 0.14),
                        (sx * 0.02, 0.66, ZF - 0.10),
                    ],
                    3,
                ),
                0.003,
                "rubber",
                3,
                closed=False,
            )
    if near:
        m.lathe([(0.0, 0.022), (0.014, 0.020), (0.022, 0.010)], (0.13, stem.y + 0.055, stem.z + 0.02), "steel", 9, "Y")
    # The basket: wire, or from afar a box that looks like it; the lamp under it.
    bz0, bz1, by0, by1 = ZF - 0.165, ZF + 0.115, 0.70, 0.945
    lo, hi, lz0, lz1 = 0.125, 0.165, bz0 + 0.015, bz1 - 0.045

    def wall(k, t, h):
        """A point `t` along side k of the basket at the share h of its height."""
        w = lo + (hi - lo) * h
        za, zb = lz0 + (bz0 - lz0) * h, lz1 + (bz1 - lz1) * h
        y = by0 + (by1 - by0) * h
        corners = [(-w, za), (w, za), (w, zb), (-w, zb)]
        (xa, z_a), (xb, z_b) = corners[k], corners[(k + 1) % 4]
        return (xa + (xb - xa) * t, y, z_a + (z_b - z_a) * t)

    if near:
        for h in (0.0, 0.33, 0.66, 1.0):
            loop = [wall(k, 0, h) for k in range(4)]
            m.tube([*loop, loop[0]], 0.0055 if h == 1.0 else 0.0028, "steel", 3, closed=False)
        for k in range(4):
            for i in range(7):
                m.tube([wall(k, i / 7, 0), wall(k, i / 7, 1)], 0.0024, "steel", 3, closed=False)
        for i in range(1, 7):
            x = -lo + 2 * lo * i / 7
            m.tube([(x, by0, lz0), (x, by0, lz1)], 0.0024, "steel", 3, closed=False)
    else:
        for k in range(4):
            quad = [wall(k, 0, 0), wall(k, 1, 0), wall(k, 1, 1), wall(k, 0, 1)]
            way = ((0, 0, -1), (1, 0, 0), (0, 0, 1), (-1, 0, 0))[k]
            m.count += 1
            m.face(quad, "net", facing=way)
            m.face(quad, "net", facing=tuple(-c for c in way))
        m.face([(-lo, by0, lz0), (lo, by0, lz0), (lo, by0, lz1), (-lo, by0, lz1)], "net", facing=(0, 1, 0))
    m.box((0, 0.635, ZF - 0.045), (0.06, 0.06, 0.07), "dark", soft=0.012 if near else 0.0)
    m.pic(
        [
            (-0.024, 0.612, ZF - 0.009),
            (0.024, 0.612, ZF - 0.009),
            (0.024, 0.658, ZF - 0.009),
            (-0.024, 0.658, ZF - 0.009),
        ],
        "lens",
        facing=(0, 0, 1),
    )
    # Carrier, chain case, cranks, pedals, the ring lock, the stand down under the hub, the reflector.
    ry = R + 0.385
    if near:
        for x in (-0.055, -0.018, 0.018, 0.055):
            m.tube([(x, ry, ZR + 0.19), (x, ry, ZR - 0.16)], 0.004, "steel", 4)
        for z in (ZR + 0.19, ZR + 0.02, ZR - 0.16):
            m.tube([(-0.062, ry, z), (0.062, ry, z)], 0.005, "steel", 4)
    else:
        m.box((0, ry, ZR + 0.015), (0.12, 0.010, 0.35), "steel")
    for sx in (-1, 1):
        for dz in (0.10, -0.10) if near else (0.0,):
            m.tube([(sx * 0.058, ry, ZR + dz), (sx * 0.058, R + 0.01, ZR)], 0.004, "steel", 3, closed=False)
    case = [
        (bb.z + 0.10 * math.cos(a), bb.y + 0.085 * math.sin(a))
        for a in (math.radians(-90 + 180 * i / 6) for i in range(7))
    ]
    case += [
        (ZR - 0.05 + 0.02 * math.cos(a), R + 0.055 * math.sin(a))
        for a in (math.radians(90 + 180 * i / 4) for i in range(5))
    ]
    m.count += 1
    for x, way in ((0.074, 1), (0.050, -1)):
        m.face([(x, y, z) for z, y in case], "enamel", facing=(way, 0, 0))
    for (za, ya), (zb, yb) in zip(case, [*case[1:], case[0]], strict=True):
        m.face(
            [(0.050, ya, za), (0.074, ya, za), (0.074, yb, zb), (0.050, yb, zb)],
            "enamel",
            facing=(0, ya + yb - 2 * 0.30, (za + zb) / 2 + 0.33),
        )
    for sx in (-1, 1):
        x, dy, dz = sx * 0.090, -sx * 0.055, sx * 0.150
        bar([(x, bb.y, bb.z), (x, bb.y + dy, bb.z + dz)], 0.009)
        m.box((sx * 0.135, bb.y + dy, bb.z + dz), (0.080, 0.022, 0.066), "rubber", soft=0.005 if near else 0.0)
        bar([(sx * 0.050, R, ZR), (sx * 0.135, 0.012, ZR - 0.075)], 0.008)
    bar([(-0.140, 0.012, ZR - 0.075), (0.140, 0.012, ZR - 0.075)], 0.009)
    if near:
        m.tube(ring((0.0, R + 0.02, ZR + 0.03), 0.10, 9, "z", math.radians(-20), math.radians(220)), 0.007, "steel", 4)
        m.box((0.0, 0.52, -0.165), (0.036, 0.055, 0.004), "plate", rot=turn_x(-0.4))
    m.box((0, R + 0.30, ZR - 0.265), (0.055, 0.040, 0.014), "tail", soft=0.004 if near else 0.0)
    m.fit((bike["width"], bike["height"], bike["length"]))
    m.obj(name, parent=root)


bicycle("ParkedBike", True, 21)
bicycle("ParkedBikeFar", False, 22)

# ---------------------------------------------------------------------------- 軽ワゴン
k = S["kei"]
KW, KL, KH = k["width"] / 2, k["length"] / 2, k["height"]
SKIN = "TintCar"
HALF_K = 0.700
NOSE, TAIL = KL - 0.022, -(KL - 0.020)
car = Street(31)
FACE = ((0.17, -0.085), (0.23, -0.022), (0.40, 0.0), (0.66, -0.010), (0.80, -0.035), (0.90, -0.085), (0.955, -0.175),
        (0.985, -0.300), (1.010, -0.425), (1.060, -0.500), (1.30, -0.690), (1.52, -0.880), (1.60, -0.965))  # fmt: skip


def kei_plan(y, front, inset=0.0):
    lean = 0.085 * max(0.0, (y - 0.98) / 0.77) ** 1.25
    waist = 0.012 * math.exp(-(((y - 0.62) / 0.06) ** 2))  # a pressed line along the doors
    foot = 0.030 * max(0.0, (0.34 - y) / 0.17)
    half = HALF_K - lean - foot - waist - inset
    bow = 0.075 if y < 1.0 else 0.075 + 0.05 * min(1.0, (y - 1.0) / 0.3)
    tail_in = 0.10 * max(0.0, (y - 1.0) / 0.75) ** 1.4
    return hc.plan(NOSE + front - inset, TAIL + tail_in + inset, half, bow=bow, nose=0.13, tail=0.07, bow_rear=0.02)


levels = [(y, kei_plan(y, z)) for y, z in FACE]
levels += [(y, kei_plan(y, -0.965 - 0.35 * d, d)) for y, d in hc.rounded([], KH - 0.006, 0.12, 3)]
hc.stack(car, levels, SKIN, bottom="dark")


def opening(cut, *args, cell="glass", depth=0.005, **kw):
    car.take(cut(car, *args, cell, SKIN, lip="dark", depth=depth, **kw), cell)
    car.adopt("dark")


opening(hc.cut_end, 1, 1.2, [(-0.60, 1.065), (0.60, 1.065), (0.52, 1.575), (-0.52, 1.575)])
opening(hc.cut_end, -1, TAIL, [(-0.56, 1.03), (0.56, 1.03), (0.50, 1.56), (-0.50, 1.56)])
for s in (1, -1):
    opening(hc.cut_side, s, HALF_K, [(0.13, 1.03), (0.98, 1.03), (0.93, 1.13), (0.62, 1.54), (0.13, 1.54)])
    opening(hc.cut_side, s, HALF_K, hc.oblong(-0.73, 0.03, 1.03, 1.54, 0.05, 2))
    opening(hc.cut_side, s, HALF_K, [(-1.50, 1.03), (-0.85, 1.03), (-0.85, 1.54), (-1.40, 1.54)])
    eye = [(0.36, 0.70), (0.60, 0.72), (0.655, 0.90), (0.42, 0.865)]
    car.take(hc.cut_end(car, 1, NOSE, eye, "lens", SKIN, lip="dark", depth=0.006, side=s), "lens")
    car.adopt("dark")
    for y_0, y_1, cell in ((0.86, 1.30, "tail"), (0.75, 0.85, "reflector")):
        car.take(hc.cut_end(car, -1, TAIL, hc.oblong(0.575, 0.665, y_0, y_1, 0.02, 1), cell, SKIN, side=s), cell)
opening(hc.cut_end, 1, NOSE, hc.oblong(-0.36, 0.36, 0.30, 0.42, 0.03, 2), cell="dark", depth=0.03)
opening(hc.cut_end, 1, NOSE, hc.oblong(-0.30, 0.30, 0.755, 0.805, 0.02, 2), cell="dark", depth=0.015)
for z in KEI.wheels:
    hc.arch(car, HALF_K, z, KEI.hub_y, KEI.arch, 0.17, SKIN, inner=0.34, lip_mat="dark")
car.adopt("dark")
for s in (1, -1):
    x = s * HALF_K
    for z, y in KEI.handles[:2]:
        car.box((x - s * 0.004, y, z), (0.022, 0.028, 0.15), SKIN, soft=0.007)
    # Folded mirrors, as one leaves them in a narrow street; side sills; the sliding door's rail.
    car.box((s * (HALF_K - 0.020), 1.10, 0.80), (0.075, 0.17, 0.19), SKIN, soft=0.022)
    car.box((x + s * 0.001, 1.10, 0.695), (0.058, 0.145, 0.012), "glass")
    car.box((s * (HALF_K - 0.026), 0.185, -0.03), (0.030, 0.050, 1.45), "dark", soft=0.008)
    car.box((x - s * 0.003, 0.955, -1.12), (0.012, 0.018, 0.62), "dark")
car.box((0, 0.50, NOSE + 0.004), (0.335, 0.170, 0.018), "dark", soft=0.004)
car.pic(
    [
        (-0.165, 0.418, NOSE + 0.015),
        (0.165, 0.418, NOSE + 0.015),
        (0.165, 0.582, NOSE + 0.015),
        (-0.165, 0.582, NOSE + 0.015),
    ],
    "plate",
    facing=(0, 0, 1),
)
car.box((0, 0.66, TAIL - 0.002), (0.335, 0.170, 0.020), "dark", soft=0.004)
car.pic(
    [
        (0.165, 0.578, TAIL - 0.014),
        (-0.165, 0.578, TAIL - 0.014),
        (-0.165, 0.742, TAIL - 0.014),
        (0.165, 0.742, TAIL - 0.014),
    ],
    "plate",
    facing=(0, 0, -1),
)
car.box((0, 0.80, TAIL + 0.002), (0.44, 0.030, 0.026), SKIN, soft=0.008)
car.box((0, 0.36, TAIL - 0.001), (1.18, 0.050, 0.026), "dark", soft=0.008)
for x0, x1 in ((0.02, 0.50), (-0.52, -0.06)):
    car.tube([(x0, 1.045, NOSE - 0.480), (x1, 1.075, NOSE - 0.505 - 0.12 * x1 * x1)], 0.007, "dark", 4)
car.tube([(-0.02, 1.05, TAIL - 0.002), (0.34, 1.075, TAIL + 0.004)], 0.007, "dark", 4)
car.tube([(0.30, KH - 0.05, -0.55), (0.30, KH - 0.006, -0.72)], 0.004, "dark", 4)
car.tube([(-0.42, 0.20, TAIL + 0.08), (-0.42, 0.20, TAIL + 0.005)], 0.020, "steel", 8)
WR = KEI.hub_y
for s in (1, -1):
    for z in KEI.wheels:
        c = (s * 0.600, WR, z)
        wide = [
            (-0.075, 0.180),
            (-0.075, WR - 0.02),
            (-0.055, WR),
            (0.055, WR),
            (0.075, WR - 0.02),
            (0.078, 0.205),
            (0.070, 0.172),
        ]
        car.lathe([(s * a, r) for a, r in wide], c, "rubber", 18, "X")
        cap = [(0.060, 0.174), (0.072, 0.172), (0.066, 0.135), (0.074, 0.075), (0.082, 0.030), (0.080, 0.004)]
        car.lathe([(s * a, r) for a, r in cap], c, "steel", 18, "X")
        for i in range(9):  # the hub cap's slots
            a = TAU * i / 9
            at = (c[0] + s * 0.069, WR + 0.150 * math.sin(a), z + 0.150 * math.cos(a))
            car.box(at, (0.006, 0.040, 0.020), "dark", rot=Matrix.Rotation(-a, 3, "X"))
bmesh.ops.recalc_face_normals(car.bm, faces=[f for f in car.bm.faces if f.material_index == car.slot(SKIN)])
car.fit((k["width"], KH, k["length"]))
kei = car.obj("KeiWagon", layout=KEI, skins=(SKIN,), parent=root)
# From afar: the same van with its nearly flat stretches as single faces. Why not the modifier's collapse: it
# pulls the corners of the grille and the windows, which are cut into the skin, across the paint.
kei_far = kei.copy()
kei_far.data = kei.data.copy()
kei_far.name = kei_far.data.name = "KeiWagonFar"
bpy.context.scene.collection.objects.link(kei_far)
thin = kei_far.modifiers.new("thin", "DECIMATE")
thin.decimate_type = "DISSOLVE"
thin.angle_limit = math.radians(18)
thin.delimit = {"UV", "MATERIAL"}
bpy.context.view_layer.objects.active = kei_far
bpy.ops.object.modifier_apply(modifier=thin.name)

# ---------------------------------------------------------------------------- 鉢植え・プランター
p = S["pot"]
pt = Street(41, "TintPot", ("pot",))
rng = seeded("pot")
PR = p["width"] / 2 - 0.012
pt.lathe(
    [
        (0.0, PR - 0.055),
        (0.02, PR - 0.048),
        (0.235, PR - 0.014),
        (0.240, PR),
        (0.292, PR + 0.004),
        (0.298, PR - 0.004),
        (0.292, PR - 0.022),
        (0.262, PR - 0.030),
    ],
    (0, 0, 0),
    "pot",
    16,
    "Y",
)
pt.lathe([(0.262, PR - 0.028), (0.272, 0.03)], (0, 0, 0), "soil", 12, "Y")
for a, lean, tall in ((0.3, 0.05, 0.62), (2.5, 0.06, 0.55), (4.4, 0.05, 0.50)):  # stems
    foot, top = (
        Vector((0.03 * math.cos(a), 0.26, 0.03 * math.sin(a))),
        Vector((lean * math.cos(a), tall, lean * math.sin(a))),
    )
    pt.tube([foot, (foot + top) / 2 + Vector((0.012, 0, 0.008)), top], 0.007, "wood", 5)
PH = p["height"]
pt.bush((-0.045, 0.42, 0.035), (0.125, 0.115, 0.125), 26, 0.090, rng, 0.35)
pt.bush((0.060, 0.45, -0.045), (0.110, 0.115, 0.115), 22, 0.085, rng, 0.75)
pt.bush((0.010, PH - 0.150, 0.005), (0.110, 0.120, 0.110), 26, 0.085, rng, 0.35)
pt.fit((p["width"], PH, p["depth"]))
pt.obj("PotPlant", parent=root)

q = S["planter"]
pl = Street(42, "TintPot", ("pot",))
rng = seeded("planter")
QW, QD = q["width"] / 2 - 0.004, q["depth"] / 2 - 0.004
shell(
    pl,
    [
        box_ring(pl, QW - i, QD - i, y, 0.03)
        for y, i in (
            (0.0, 0.040),
            (0.01, 0.034),
            (0.175, 0.014),
            (0.180, 0.0),
            (0.214, 0.0),
            (0.214, 0.018),
            (0.185, 0.022),
        )
    ],
    "pot",
)
for x in (-0.18, 0.0, 0.18):  # ribs pressed in its front
    pl.box((x, 0.10, QD - 0.022), (0.012, 0.13, 0.010), "pot", rot=turn_x(0.12))
pl.face(
    [
        (-QW + 0.02, 0.196, QD - 0.02),
        (QW - 0.02, 0.196, QD - 0.02),
        (QW - 0.02, 0.196, -QD + 0.02),
        (-QW + 0.02, 0.196, -QD + 0.02),
    ],
    "soil",
    facing=(0, 1, 0),
)
for i, x in enumerate((-0.215, -0.075, 0.07, 0.21)):
    pl.bush((x, 0.315 + 0.02 * (i % 2), 0.0), (0.100, 0.125, 0.105), 20, 0.078, rng, (0.3, 0.7)[i % 2])
for i in range(9):
    x, y, z = -0.25 + 0.062 * i, 0.43 + 0.05 * ((i * 5) % 3), 0.055 - 0.05 * ((i * 7) % 3)
    n = Vector((rng.uniform(-0.4, 0.4), 1.0, rng.uniform(0.0, 0.8))).normalized()
    a_, b_ = n.orthogonal().normalized(), n.cross(n.orthogonal().normalized())
    c, r = Vector((x, y, z)), 0.026
    pl.tube([c - Vector((0, 0.10, 0)), c], 0.0025, "leaf", 3, closed=False)
    rim = [c + (a_ * math.cos(TAU * j / 6) + b_ * math.sin(TAU * j / 6)) * r + n * 0.008 for j in range(6)]
    for j in range(6):  # a cup of petals, the cell's picture turned about its middle
        t0, t1 = TAU * j / 6, TAU * (j + 1) / 6
        uvs = (
            (0.5, 0.5),
            (0.5 + 0.48 * math.cos(t0), 0.5 + 0.48 * math.sin(t0)),
            (0.5 + 0.48 * math.cos(t1), 0.5 + 0.48 * math.sin(t1)),
        )
        for facing in (n, -n):
            pl.pic([c, rim[j], rim[(j + 1) % 6]], "flower", uvs, facing=facing)
pl.fit((q["width"], q["height"], q["depth"]))
pl.obj("Planter", parent=root)

# ---------------------------------------------------------------------------- 室外機
a = S["aircon"]
UW, UH, UD = 0.78, 0.55, 0.255
UZ = a["depth"] / 2 - UD / 2 - 0.012  # its back 5 cm off the wall's pipe cover
FOOT = 0.075
ac = Street(43, "TintAircon", ("plastic",))
ac.box((0, FOOT + UH / 2, UZ), (UW, UH, UD), "plastic", soft=0.012)
ac.box((0, FOOT + UH - 0.004, UZ), (UW + 0.012, 0.022, UD + 0.012), "plastic", soft=0.006)
for sx in (-1, 1):  # on two blocks, by its feet of sheet
    ac.box((sx * (UW / 2 - 0.11), 0.028, UZ), (0.10, 0.056, UD + 0.02), "bin", soft=0.006)
    ac.box((sx * (UW / 2 - 0.11), 0.066, UZ), (0.06, 0.020, UD + 0.015), "steel")
ZF_ = UZ + UD / 2
FX, FY, FR = -0.115, FOOT + UH / 2 - 0.005, 0.212
# The fan in its round opening: the dark behind, three blades, the guard's rings and rays.
ac.lathe([(0.0005, FR + 0.012), (0.006, FR + 0.006), (0.004, FR)], (FX, FY, ZF_), "plastic", 28, "Z")
ac.face([(x, y, ZF_ + 0.0015) for x, y, _ in ring((FX, FY, 0), FR, 24)], "dark", facing=(0, 0, 1))
for i in range(3):
    t = TAU * i / 3 + 0.4
    blade = [(0.045, -0.35), (0.19, -0.30), (0.195, 0.35), (0.10, 0.55), (0.045, 0.45)]
    ac.count += 1
    ac.face(
        [(FX + r * math.cos(t + d), FY + r * math.sin(t + d), ZF_ + 0.003 + 0.003 * (d > 0)) for r, d in blade],
        "bin",
        facing=(0, 0, 1),
    )
ac.lathe([(0.0, 0.050), (0.008, 0.046), (0.012, 0.0)], (FX, FY, ZF_ + 0.002), "bin", 14, "Z")
for r in (0.065, 0.105, 0.145, 0.182):
    loop = ring((FX, FY, ZF_ + 0.009), r, 22)
    ac.tube([*loop, loop[0]], 0.0022, "dark", 3, closed=False)
for i in range(12):
    t = TAU * i / 12
    c, s_ = math.cos(t), math.sin(t)
    ac.tube(
        [(FX + 0.05 * c, FY + 0.05 * s_, ZF_ + 0.010), (FX + FR * c, FY + FR * s_, ZF_ + 0.006)],
        0.0022,
        "dark",
        3,
        closed=False,
    )
for i in range(9):  # louvres on the right, the maker's plate gone
    ac.box((0.285, FOOT + 0.12 + 0.036 * i, ZF_ + 0.001), (0.14, 0.010, 0.006), "dark", rot=turn_x(0.4))
ac.box((UW / 2 + 0.001, FOOT + 0.20, UZ - 0.02), (0.012, 0.22, 0.13), "plastic", soft=0.004)  # the valves' lid
for y in (FOOT + 0.13, FOOT + 0.19):
    ac.lathe([(0.0, 0.017), (0.02, 0.017), (0.026, 0.011)], (UW / 2 - 0.02, y, UZ - 0.075), "steel", 8, "X")
# The pipes in their cover, taped where they leave it: out of the unit's side and up the wall into the house.
PX = UW / 2 - 0.09
PZ = -a["depth"] / 2 + 0.036
back = UZ - UD / 2
ac.box((PX, FOOT + 0.20, (PZ + back) / 2 + 0.01), (0.075, 0.065, back - PZ + 0.05), "enamel", soft=0.012)
ac.box((PX, (FOOT + 0.17 + a["height"]) / 2, PZ), (0.078, a["height"] - FOOT - 0.17, 0.068), "enamel", soft=0.014)
for y in (0.62, 1.22):
    ac.box((PX, y, PZ + 0.002), (0.088, 0.045, 0.070), "enamel", soft=0.008)
drain = curve(
    [
        (PX - 0.06, FOOT + 0.04, back + 0.02),
        (PX - 0.10, 0.05, back - 0.012),
        (PX - 0.20, 0.014, back - 0.02),
        (PX - 0.42, 0.012, back - 0.025),
    ],
    3,
)
ac.tube(drain, 0.010, "bin", 6)
ac.fit((a["width"], a["height"], a["depth"]))
ac.obj("AirCon", parent=root)

# ---------------------------------------------------------------------------- ゴミ集積所
g = S["garbageNet"]
gn = Street(44, "TintNet", ("net",))
NW, ND, NH = g["width"] / 2 - 0.02, g["depth"] / 2 - 0.02, g["height"]
HEAPS = ((-0.30, -0.02, 0.20, 0.17), (0.02, 0.06, 0.17, 0.12), (0.28, -0.05, 0.22, 0.15), (0.08, -0.14, 0.15, 0.13))


def heap(a_, b_):
    """The net over what it is folded on: heaps, creases, a hem that wanders."""
    x, z = (a_ - 0.5) * 2, (b_ - 0.5) * 2
    k_ = 1 - 0.10 * abs(math.sin(5.1 * x + 2.3 * z)) * max(abs(x), abs(z)) ** 3
    k_ /= max(1.0, math.hypot(x, z) / 1.22)
    px, pz = x * NW * k_, z * ND * k_
    h_ = sum(t * math.exp(-(((px - cx) / r) ** 2) - ((pz - cz) / (r * 0.8)) ** 2) for cx, cz, r, t in HEAPS)
    edge = min(1.0, 5.0 * (1 - max(abs(x), abs(z))))
    crease = 0.012 * math.sin(23 * px + 9 * pz) + 0.010 * math.sin(31 * pz - 13 * px)
    return (px, max(0.004, min(NH, edge * (h_ + 0.018 + crease))), -pz)


gn.grid(heap, 18, 11, "net", facing=(0, 1, 0))
for x, z, r in ((-NW + 0.10, ND - 0.05, 0.035), (NW - 0.12, -ND + 0.06, 0.04), (NW - 0.09, ND - 0.07, 0.035)):
    gn.box((x, r * 0.8, z), (0.10, r * 1.6, 0.06), "bin", soft=0.012)  # stones and blocks on its hem
gn.obj("GarbageNet", parent=root)

g = S["garbageBox"]
gb = Street(45, "TintNet", ("net",))
GW, GD, GH = g["width"] / 2, g["depth"] / 2, g["height"]
T = 0.016
for sx in (-1, 1):
    for sz in (-1, 1):
        gb.tube([(sx * (GW - T), 0.0, sz * (GD - T)), (sx * (GW - T), GH - 0.06, sz * (GD - T))], 0.0145, "steel", 8)
        gb.box((sx * (GW - T), 0.010, sz * (GD - T)), (0.030, 0.020, 0.030), "rubber")
for y in (0.09, GH - 0.075):
    loop = [(-GW + T, y, -GD + T), (GW - T, y, -GD + T), (GW - T, y, GD - T), (-GW + T, y, GD - T)]
    for p0, p1 in zip(loop, [*loop[1:], loop[0]], strict=True):
        gb.tube([p0, p1], 0.0115, "steel", 6)
gb.box((0, 0.10, 0), (2 * GW - 0.05, 0.008, 2 * GD - 0.05), "steel")
# Net laced to the frame, bellied out by what has leaned on it, seen from both sides.
for way in (-1, 1):
    for sz in (-1, 1):

        def side(a_, b_, s=sz):
            belly = 0.010 * math.sin(math.pi * a_) * math.sin(math.pi * b_) * (1 + 0.5 * math.sin(9 * a_))
            return ((a_ - 0.5) * (2 * GW - 0.05), 0.09 + b_ * (GH - 0.165), s * (GD - T - 0.012 + belly))

        def end_(a_, b_, s=sz):
            belly = 0.010 * math.sin(math.pi * a_) * math.sin(math.pi * b_)
            return (s * (GW - T - 0.012 + belly), 0.09 + b_ * (GH - 0.165), (a_ - 0.5) * (2 * GD - 0.05))

        gb.grid(side, 5, 3, "net", facing=(0, 0, sz * way))
        gb.grid(end_, 3, 3, "net", facing=(sz * way, 0, 0))
# The lid in two leaves, one sagging, with a handle each and hinges behind.
for sx in (-1, 1):
    tilt = 0.0 if sx > 0 else 0.012

    def leaf_(a_, b_, s=sx, d=tilt):
        x = s * (0.006 + a_ * (GW - 0.012))
        return (
            x,
            GH - 0.030 - d * b_ * 2 - 0.012 * math.sin(math.pi * a_) * math.sin(math.pi * b_),
            -GD + 0.01 + b_ * (2 * GD - 0.02),
        )

    for up in (1, -1):
        gb.grid(leaf_, 4, 4, "net", facing=(0, up, 0))
    rim = [leaf_(0, 0), leaf_(1, 0), leaf_(1, 1), leaf_(0, 1)]
    gb.tube([*rim, rim[0]], 0.010, "steel", 6)
    c = leaf_(0.5, 1)
    gb.tube(
        [
            (c[0] - 0.06, c[1], c[2]),
            (c[0] - 0.05, c[1] + 0.024, c[2] - 0.004),
            (c[0] + 0.05, c[1] + 0.024, c[2] - 0.004),
            (c[0] + 0.06, c[1], c[2]),
        ],
        0.005,
        "steel",
        5,
    )
gb.fit((2 * GW, GH, 2 * GD))
gb.obj("GarbageBox", parent=root)

# ---------------------------------------------------------------------------- のぼり
n = S["nobori"]
fl = n["flag"]
POLE_X = -0.2
nb = Street(46)
TOP = fl["bottom"] + fl["height"]
# A tank of water for its foot, moulded, with its cap; a pole in two lengths with their collar; the arm.
shell(
    nb,
    [
        [nb.bm.verts.new((POLE_X + x, y, z)) for x, z in hc.oblong(-r, r, -r, r, 0.05, 3)]
        for y, r in (
            (0.0, 0.146),
            (0.02, 0.152),
            (0.07, 0.152),
            (0.085, 0.140),
            (0.10, 0.150),
            (0.145, 0.146),
            (0.165, 0.120),
        )
    ],
    "plastic",
    cap_top=True,
)
nb.lathe([(0.16, 0.045), (0.20, 0.040), (0.235, 0.022)], (POLE_X, 0, 0), "plastic", 12, "Y")
nb.lathe([(0.16, 0.028), (0.185, 0.026)], (POLE_X + 0.09, 0, 0.08), "lid", 10, "Y")
nb.tube([(POLE_X, 0.20, 0), (POLE_X, 1.36, 0)], 0.0135, "steel", 8)
nb.lathe([(1.33, 0.018), (1.37, 0.018), (1.385, 0.012)], (POLE_X, 0, 0), "lid", 8, "Y")
nb.tube([(POLE_X, 1.36, 0), (POLE_X, n["height"] - 0.03, 0)], 0.0105, "steel", 8)
nb.lathe([(0.0, 0.013), (0.02, 0.013), (0.028, 0.006)], (POLE_X, n["height"] - 0.03, 0), "lid", 8, "Y")
nb.tube([(POLE_X, TOP + 0.012, 0), (POLE_X + fl["width"] + 0.03, TOP + 0.004, 0)], 0.0065, "steel", 6)
nb.obj("NoboriPole", parent=root)
for k, name in enumerate(("NoboriFlagA", "NoboriFlagB")):
    cloth = Printed(47 + k)

    def flag(a_, b_, k=k):
        """Held along the pole and the arm, free at its lower corner, where the wind has it."""
        free = a_ * (0.35 + 0.65 * (1 - b_))
        z = 0.050 * free * math.sin(3.2 * a_ + 5.4 * (1 - b_) + 1.7 * k) + 0.012 * free * math.sin(11 * b_ + k)
        x = POLE_X + 0.012 + fl["width"] * (a_ - 0.03 * free)
        return (x, fl["bottom"] + (fl["height"] - 0.005) * b_ + 0.02 * free * (1 - b_), z)

    # Both faces of the print: the back shows it mirrored, as thin cloth does.
    for way in (1, -1):
        cloth.grid(flag, 5, 12, f"nobori{'AB'[k]}", picture=True, facing=(0, 0, way))
    cloth.obj(name, parent=root)

# ---------------------------------------------------------------------------- 立て看板（A 型）
b = S["standBoard"]
face = b["face"]
LEAN = math.atan(0.21 / 0.92)
CY, CZ = 0.475, 0.125
SBW = b["width"] / 2 - 0.012
sb = Street(48)
for sz in (-1, 1):
    rot = turn_x(-sz * LEAN)

    def put(x, y, z, size, cell, sz=sz, rot=rot, soft=0.004):
        """A piece of one leaf, given in the leaf's own frame."""
        sb.box(Vector((0, CY, sz * CZ)) + rot @ Vector((x, y, sz * z)), size, cell, rot=rot, soft=soft)

    for sx in (-1, 1):
        put(sx * (SBW - 0.017), 0, 0, (0.034, 0.93, 0.026), "wood")
    put(0, 0.44, 0, (2 * SBW - 0.07, 0.036, 0.024), "wood")
    put(0, -0.29, 0, (2 * SBW - 0.07, 0.036, 0.024), "wood")
    put(0, 0.077, -0.003, (2 * SBW - 0.066, 0.70, 0.010), "dark", soft=0.0)
for sx in (-1, 1):  # hinges on the top, a chain between the legs
    sb.box((sx * 0.13, 0.938, 0), (0.055, 0.008, 0.06), "steel", soft=0.002)
    sb.tube(
        [(sx * (SBW - 0.02), 0.30, -0.165), (sx * (SBW - 0.02), 0.255, 0.0), (sx * (SBW - 0.02), 0.30, 0.165)],
        0.0035,
        "steel",
        4,
    )
sb.fit((b["width"], b["height"], b["depth"]))
sb.obj("StandBoard", parent=root)
normal = Vector((0, math.sin(LEAN), math.cos(LEAN)))
up = Vector((0, math.cos(LEAN), -math.sin(LEAN)))
centre = Vector((0, CY, CZ)) + normal * 0.006 + up * ((face["y"] - CY) / math.cos(LEAN))
hw, hh = face["width"] / 2 - 0.004, face["height"] / 2
side = Vector((1, 0, 0))
board_face = Printed(49)
board_face.quad(
    [
        centre - side * hw - up * hh,
        centre + side * hw - up * hh,
        centre + side * hw + up * hh,
        centre - side * hw + up * hh,
    ],
    "board",
    tuple(normal),
)
board_face.obj("StandBoardFace", parent=root)

# ---------------------------------------------------------------------------- 郵便差出箱（印なし）
o = S["postbox"]
pb = Street(50)
OW, OD, OH = o["width"] / 2, o["depth"] / 2, o["height"]
# The box: its section from the side, a rounded brow over the slots, drawn out across it with soft ends.
SECTION = [(-OD + 0.012, 0.50), (OD - 0.045, 0.50), (OD - 0.032, 0.52), (OD - 0.032, 1.07), (OD - 0.012, 1.085)]
SECTION += [
    (OD - 0.012 - 0.17 * (1 - math.cos(t)), 1.13 + 0.135 * math.sin(t))
    for t in (math.radians(15 * i) for i in range(7))
]
SECTION += [(-OD + 0.06, OH - 0.013), (-OD + 0.022, OH - 0.035), (-OD + 0.012, OH - 0.07)]
mid_z, mid_y = 0.0, 0.88
pb.count += 1
cols = []
for x, shrink in ((-OW + 0.004, 0.975), (-OW + 0.014, 1.0), (OW - 0.014, 1.0), (OW - 0.004, 0.975)):
    cols.append(
        [
            pb.bm.verts.new((x, mid_y + (y - mid_y) * (0.5 + shrink / 2), mid_z + (z - mid_z) * shrink))
            for z, y in SECTION
        ]
    )
for c0, c1 in zip(cols, cols[1:], strict=False):
    for i in range(len(SECTION)):
        j = (i + 1) % len(SECTION)
        (za, ya), (zb, yb) = SECTION[i], SECTION[j]
        pb.face([c0[i], c1[i], c1[j], c0[j]], "red", facing=(0, za - zb, yb - ya))
pb.face(cols[0], "red", facing=(-1, 0, 0))
pb.face(cols[-1], "red", facing=(1, 0, 0))
# Two slots under the brow with their flaps, the collection times' plate, the door with its lock, hinges.
ZB = OD - 0.032
for x, w_ in ((-0.095, 0.150), (0.095, 0.150)):
    pb.box((x, 1.030, ZB), (w_, 0.042, 0.010), "steel", soft=0.003)
    pb.box((x, 1.030, ZB + 0.004), (w_ - 0.022, 0.022, 0.006), "dark")
pb.box((0, 0.915, ZB), (0.25, 0.115, 0.008), "plastic", soft=0.003)
pb.box((0, 0.690, ZB - 0.001), (0.335, 0.300, 0.012), "red", soft=0.004)
pb.lathe([(0.0, 0.014), (0.008, 0.013), (0.010, 0.004)], (0.130, 0.700, ZB + 0.004), "steel", 10, "Z")
for y in (0.60, 0.78):
    pb.tube([(-0.170, y - 0.025, ZB + 0.003), (-0.170, y + 0.025, ZB + 0.003)], 0.007, "steel", 6)
# Its leg, and the plate bolted to the pavement.
pb.box((0, 0.265, 0), (0.135, 0.48, 0.135), "red", soft=0.012)
pb.box((0, 0.008, 0), (0.27, 0.016, 0.27), "steel", soft=0.004)
for sx in (-1, 1):
    for sz in (-1, 1):
        pb.bolt((sx * 0.108, 0.016, sz * 0.108), (0, 1, 0), 0.012)
pb.fit((o["width"], OH, o["depth"]))
pb.obj("PostBox", parent=root)


# ---------------------------------------------------------------------------- on the printed sheet alone
# 日よけ: the roller's box on the wall, the cloth down to the front bar, the valance hanging from it, and
# the two arms that hold the bar out. 3 m wide; the game stretches it to the shop's front.
aw = S["awning"]
AH = aw["width"] / 2
BACK, FRONT_Z = -aw["depth"] / 2, aw["depth"] / 2 - 0.022
ROLL_Y, BAR_Y = aw["height"] - 0.085, aw["bottom"] + 0.2
# Where the cloth's cell folds over the bar (streetside_textures.py awning: its seam).
SEAM = 0.18
ARMS = (-AH + 0.35, 0.0, AH - 0.35)
for index, (name, cell) in enumerate(
    (("AwningRed", "awningRed"), ("AwningGreen", "awningGreen"), ("AwningPlain", "awningPlain"))
):
    ob = Printed(60 + index)
    ob.lathe([(-AH, 0.070), (AH, 0.070)], (0, ROLL_Y, BACK + 0.078), "metal", 10, "X")
    ob.box((0, ROLL_Y + 0.025, BACK + 0.045), (2 * AH, 0.105, 0.088), "metal", soft=0.01)

    def slope(a_, b_):
        """The cloth from the bar up to the roller: it hangs between the arms and is tight at both ends."""
        x = (a_ - 0.5) * 2 * AH
        sag = 0.035 * math.sin(math.pi * b_) * (0.65 + 0.35 * math.cos(3 * TAU * a_))
        return (x, BAR_Y + (ROLL_Y + 0.03 - BAR_Y) * b_ - sag, FRONT_Z + (BACK + 0.12 - FRONT_Z) * b_)

    def hem(a_, b_, s=index):
        """The valance: it waves a little, more at its foot."""
        x, loose = (a_ - 0.5) * 2 * AH, 1 - b_
        z = FRONT_Z + 0.014 * loose * math.sin(TAU * (6.5 * a_ + 0.3 * s)) + 0.004 * loose
        return (x, aw["bottom"] + (BAR_Y - aw["bottom"]) * b_ + 0.010 * loose * math.sin(TAU * 9 * a_), z)

    for way in (1, -1):
        ob.grid(slope, 12, 4, cell, (0, SEAM, 1, 1), picture=True, facing=(0, way, way * 0.5))
        ob.grid(hem, 26, 2, cell, (0, 0, 1, SEAM), picture=True, facing=(0, 0, way))
    ob.tube(
        [(-AH + 0.01, BAR_Y - 0.022, FRONT_Z - 0.028), (AH - 0.01, BAR_Y - 0.022, FRONT_Z - 0.028)], 0.017, "metal", 8
    )
    for sx in (-1, 1):
        # The folding arm, its elbow a little in from the cloth's side.
        wall, elbow = (
            Vector((sx * (AH - 0.35), ROLL_Y - 0.12, BACK + 0.04)),
            Vector((sx * (AH - 0.12), ROLL_Y - 0.24, 0.0)),
        )
        hand = Vector((sx * (AH - 0.3), BAR_Y - 0.022, FRONT_Z - 0.03))
        ob.bar(wall, elbow, 0.024, 0.042, "steel", soft=0.006)
        ob.bar(elbow, hand, 0.022, 0.036, "steel", soft=0.006)
        for c in (wall, elbow, hand):
            ob.lathe([(-0.030, 0.024), (0.030, 0.024)], tuple(c), "metal", 8, "Y")
        ob.box((wall.x, ROLL_Y - 0.09, BACK + 0.012), (0.09, 0.16, 0.022), "steel", soft=0.004)
    ob.fit((aw["width"], aw["height"], aw["depth"]))
    ob.obj(name, parent=root)

# シャッター: the curtain between its rails, the roller's box over it. Its back is the wall.
sh = S["shutter"]
SW, SB, CURTAIN = sh["width"] / 2, -sh["depth"] / 2, sh["curtain"]
st = Printed(64)
SLATS = 15  # each of these holds two of the picture's


def curtain(a_, b_):
    """Slats that bulge between their joints, knocked in a little low down."""
    bulge = 0.010 * abs(math.sin(math.pi * SLATS * b_))
    dent = 0.018 * math.exp(-(((a_ - 0.63) / 0.10) ** 2) - ((b_ - 0.22) / 0.09) ** 2)
    return ((a_ - 0.5) * 2 * (SW - 0.06), CURTAIN * b_, SB + 0.045 + bulge - dent)


st.grid(curtain, 8, SLATS * 2, "shutter", picture=True)
st.box((0, 0.030, SB + 0.056), (2 * SW - 0.13, 0.056, 0.030), "metal", soft=0.006)  # the foot bar, its lock, its pull
st.box((0, 0.034, SB + 0.074), (0.085, 0.034, 0.008), "dark", soft=0.003)
st.box((0.30, 0.040, SB + 0.074), (0.16, 0.018, 0.010), "steel", soft=0.003)
for sx in (-1, 1):
    st.box((sx * (SW - 0.035), CURTAIN / 2, SB + 0.045), (0.070, CURTAIN, 0.088), "metal", soft=0.005)
    st.box((sx * (SW - 0.073), CURTAIN / 2, SB + 0.076), (0.008, CURTAIN, 0.012), "dark")
st.box((0, (CURTAIN + sh["height"]) / 2, 0), (2 * SW, sh["height"] - CURTAIN, sh["depth"] - 0.004), "metal", soft=0.012)
for x in (-0.75, 0.0, 0.75):  # the box's sheets, joined
    st.box((x, (CURTAIN + sh["height"]) / 2, 0.0), (0.016, sh["height"] - CURTAIN - 0.02, sh["depth"] - 0.001), "steel")
st.box((SW - 0.035, 1.02, SB + 0.094), (0.048, 0.085, 0.014), "dark", soft=0.004)  # the switch's box
st.fit((sh["width"], sh["height"], sh["depth"]))
st.obj("Shutter", parent=root)

# 店先の商品: a stand with two steps of fruit crates, and a wagon of small boxes, each with its price cards.
go = S["goods"]
GW2, GD2 = go["width"] / 2, go["depth"] / 2


def price(mesh, cell, centre, w, h, lean=0.25):
    """A card on a stick, leaning back, its face to the street."""
    x, y, z = centre
    dz = math.sin(lean) * h / 2
    dy = math.cos(lean) * h / 2
    # The flat sale board is already fixed to the wagon. Only leaning cards need a support.
    if lean > 0:
        foot = (x, y - dy - 0.165, z + dz - 0.008)
        tip = (x, y - dy + 0.018, z + dz - 0.008)
        mesh.tube([foot, tip], 0.006, "brown", 5)
    corners = [
        (x - w / 2, y - dy, z + dz),
        (x + w / 2, y - dy, z + dz),
        (x + w / 2, y + dy, z - dz),
        (x - w / 2, y + dy, z - dz),
    ]
    mesh.quad(corners, cell, (0, 0, 1))
    mesh.count += 1
    mesh.face([(p[0], p[1], p[2] - 0.003) for p in corners], "cardboard", facing=(0, 0, -1))


def skirt(mesh, half_w, half_d, y0, y1, cell, waves, deep=0.012, top=True):
    """Cloth over a stand: flat on top, falling in folds that open toward the floor."""
    mesh.count += 1
    n = 4 * waves * 2
    rows = []
    for y, loose in ((y1, 0.0), (y1 - 0.02, 0.15), ((y0 + y1) / 2, 0.6), (y0, 1.0)):
        row = []
        for i in range(n):
            t = i / n * 4
            side_, s_ = int(t), t - int(t)
            ax, az = ((-1, 1), (1, 1), (1, -1), (-1, -1))[side_]
            bx, bz = ((1, 1), (1, -1), (-1, -1), (-1, 1))[side_]
            x, z = (ax + (bx - ax) * s_) * half_w, (az + (bz - az) * s_) * half_d
            k_ = 1 - (deep * loose * (0.5 + 0.5 * math.cos(math.pi * i)) + 0.02 * (1 - loose)) / min(half_w, half_d)
            row.append(mesh.bm.verts.new((x * k_, y, z * k_)))
        rows.append(row)
    for hi, lo in zip(rows, rows[1:], strict=False):
        for i in range(n):
            j = (i + 1) % n
            c = (hi[i].co + hi[j].co) / 2
            way = (
                (c.x / half_w**2, 0.05, c.z / half_d**2)
                if abs(c.x) < half_w * 0.97 and abs(c.z) < half_d * 0.97
                else None
            )
            normal_ = way or ((c.x, 0, 0) if abs(c.x) / half_w > abs(c.z) / half_d else (0, 0, c.z))
            mesh.face([hi[i], hi[j], lo[j], lo[i]], cell, facing=normal_, smooth=True)
    if top:
        mesh.face(rows[0], cell, facing=(0, 1, 0))


fruit = Printed(65)
rng = seeded("fruit")
# The stand under its green cloth, and the higher step behind.
skirt(fruit, GW2 - 0.004, GD2 - 0.004, 0.025, 0.40, "greenCloth", 11)
fruit.box((0, 0.465, -GD2 / 2), (go["width"] - 0.03, 0.13, GD2 - 0.03), "greenCloth", soft=0.012)
for sx in (-1, 1):
    fruit.box((sx * (GW2 - 0.08), 0.0125, 0), (0.05, 0.025, 2 * GD2 - 0.12), "steel")
FRUITS = (("orange", "red", "paleGreen"), ("yellow", "leaf", "purple"))
for row, (base_y, cz) in enumerate(((0.4, GD2 / 2), (0.53, -GD2 / 2))):
    for col in range(3):
        cx = (col - 1) * 0.295
        half, deep, tall = 0.135, GD2 / 2 - 0.02, 0.12
        for z, facing in ((cz + deep, (0, 0, 1)), (cz - deep, (0, 0, -1))):
            corners = [
                (cx - half, base_y, z),
                (cx + half, base_y, z),
                (cx + half, base_y + tall, z),
                (cx - half, base_y + tall, z),
            ]
            fruit.quad(corners, "crate", facing)
            fruit.box((cx, base_y + tall, z), (2 * half + 0.008, 0.008, 0.010), "wood")
        for x, facing in ((cx - half, (-1, 0, 0)), (cx + half, (1, 0, 0))):
            corners = [
                (x, base_y, cz - deep),
                (x, base_y, cz + deep),
                (x, base_y + tall, cz + deep),
                (x, base_y + tall, cz - deep),
            ]
            fruit.quad(corners, "crate", facing)
            fruit.box((x, base_y + tall, cz), (0.010, 0.008, 2 * deep), "wood")
        fruit.face(
            [
                (cx - half, base_y + tall - 0.03, cz + deep),
                (cx + half, base_y + tall - 0.03, cz + deep),
                (cx + half, base_y + tall - 0.03, cz - deep),
                (cx - half, base_y + tall - 0.03, cz - deep),
            ],
            "cardboard",
            facing=(0, 1, 0),
        )
        # Heaped, one or two already sold, no two of a size.
        for i in range(3):
            for j in range(3):
                if rng.random() < 0.10:
                    continue
                size = rng.uniform(0.90, 1.08)
                at = (
                    cx + (i - 1) * 0.083 + rng.uniform(-0.007, 0.007),
                    base_y + tall - 0.005 + 0.012 * (i == 1) * (j == 1),
                    cz + (j - 1) * 0.078 + rng.uniform(-0.007, 0.007),
                )
                fruit.ellipsoid(at, (0.044 * size, 0.041 * size, 0.042 * size), FRUITS[row][col], 7, 5)
                if FRUITS[row][col] in ("red", "paleGreen"):
                    fruit.tube(
                        [(at[0], at[1] + 0.036 * size, at[2]), (at[0] + 0.004, at[1] + 0.054 * size, at[2] + 0.003)],
                        0.0025,
                        "brown",
                        3,
                        closed=False,
                    )
price(fruit, "cardPrice", (-0.295, 0.64, GD2 - 0.12), 0.16, 0.1)
price(fruit, "cardPrice", (0.295, 0.64, GD2 - 0.12), 0.16, 0.1)
price(fruit, "cardSale", (0, 0.83, -GD2 / 2), 0.3, 0.19, 0.12)
fruit.fit((go["width"], go["height"], go["depth"]))
fruit.obj("GoodsFruit", parent=root)

wagon = Printed(66)
rng = seeded("wagon")
for sx in (-1, 1):
    for sz in (-1, 1):
        x, z = sx * (GW2 - 0.04), sz * (GD2 - 0.04)
        wagon.tube([(x, 0.065, z), (x, 0.73, z)], 0.0125, "metal", 8)
        wagon.lathe([(-0.011, 0.028), (0.011, 0.028)], (x, 0.030, z), "dark", 10, "X")
        wagon.box((x, 0.055, z), (0.032, 0.030, 0.020), "steel", soft=0.004)
# Its tray of sheet with a rolled edge, a rack below.
TW, TD = go["width"] / 2 - 0.02, go["depth"] / 2 - 0.02
for sz in (-1, 1):
    wagon.box((0, 0.60, sz * (TD - 0.005)), (2 * TW, 0.22, 0.010), "white")
for sx in (-1, 1):
    wagon.box((sx * (TW - 0.005), 0.60, 0), (0.010, 0.22, 2 * TD), "white")
wagon.box((0, 0.655, 0), (2 * TW - 0.01, 0.010, 2 * TD - 0.01), "white")
loop = [(-TW, 0.71, -TD), (TW, 0.71, -TD), (TW, 0.71, TD), (-TW, 0.71, TD)]
wagon.tube([*loop, loop[0]], 0.008, "metal", 6)
for i in range(7):
    z = -TD + 0.03 + (2 * TD - 0.06) * i / 6
    wagon.tube([(-TW + 0.02, 0.25, z), (TW - 0.02, 0.25, z)], 0.005, "metal", 4)
for sz in (-1, 1):
    wagon.tube([(-TW + 0.02, 0.244, sz * (TD - 0.02)), (TW - 0.02, 0.244, sz * (TD - 0.02))], 0.008, "metal", 5)
GOODS = ("red", "blue", "yellow", "cardboard", "paleGreen", "orange", "purple", "white", "brown", "leaf")
for k in range(10):
    i, j = k % 5, k // 5
    tall = 0.10 + 0.035 * ((k * 7) % 4)
    at = ((i - 2) * 0.162 + rng.uniform(-0.008, 0.008), 0.662 + tall / 2, (j - 0.5) * 0.25)
    turn = Matrix.Rotation(rng.uniform(-0.22, 0.22), 3, "Y")
    wagon.box(at, (0.13, tall, 0.19), GOODS[k], rot=turn, soft=0.004)
    wagon.box((at[0], at[1] + tall / 2 + 0.001, at[2]), (0.034, 0.002, 0.188), "sand", rot=turn)  # its tape
for k in range(3):
    at = ((k - 1) * 0.26, 0.355, 0.02 * (k - 1))
    turn = Matrix.Rotation(0.07 * (k - 1), 3, "Y")
    wagon.box(at, (0.23, 0.2, 0.34), "cardboard", rot=turn, soft=0.003)
    wagon.box((at[0], at[1] + 0.1005, at[2]), (0.05, 0.002, 0.338), "brown", rot=turn)
price(wagon, "cardSale", (0, 0.6, GD2 - 0.012), 0.34, 0.17, 0.0)
price(wagon, "cardPrice", (-0.26, 0.86, 0.06), 0.15, 0.1)
wagon.fit((go["width"], go["height"], go["depth"]))
wagon.obj("GoodsWagon", parent=root)

# 店じまい: the display still occupies its place on the pavement after the stock is put away.
cover = Printed(67)
for sx in (-1, 1):
    for sz in (-1, 1):
        cover.box((sx * (GW2 - 0.055), 0.07, sz * (GD2 - 0.055)), (0.045, 0.14, 0.05), "dark", soft=0.005)


def drape(mesh):
    """A slightly sagging canvas with a gathered hem and a pair of ties."""
    mesh.count += 1
    rim = [(GW2, GD2), (-GW2, GD2), (-GW2, -GD2), (GW2, -GD2)]
    levels = [(0.12, 0.0), (0.22, 0.023), (0.45, 0.020), (0.66, 0.012), (0.726, 0.04)]
    for a, b in zip(rim, rim[1:] + rim[:1], strict=True):
        normal = (a[0] + b[0], 0, a[1] + b[1])
        previous = []
        for i in range(17):
            t = i / 16
            fold = (1 - math.cos(t * math.tau * 6)) * 0.007 * (0.6 + 0.4 * math.sin(5 * t + a[0] * 7))
            edge = []
            for j, (y, inset) in enumerate(levels):
                pad = inset + fold * (1 - j / 4)
                x = (a[0] * (1 - t) + b[0] * t) * (1 - pad / GW2)
                z = (a[1] * (1 - t) + b[1] * t) * (1 - pad / GD2)
                edge.append((x, y - (fold if j == 0 else 0), z))
            if previous:
                for j in range(len(levels) - 1):
                    mesh.face(
                        [previous[j], edge[j], edge[j + 1], previous[j + 1]], "greenCloth", facing=normal, smooth=True
                    )
                mesh.face([previous[-1], edge[-1], (0, 0.712, 0)], "greenCloth", facing=(0, 1, 0))
            previous = edge


drape(cover)
for sign in (-1, 1):
    x = sign * GW2 * 0.62
    cover.box((x, 0.725, 0), (0.028, 0.007, 2 * (GD2 - 0.037)), "dark")
    for side in (-1, 1):
        strap = [
            (x, y, side * (GD2 - inset))
            for y, inset in ((0.13, 0.006), (0.22, 0.021), (0.45, 0.018), (0.66, 0.010), (0.725, 0.037))
        ]
        cover.tube(strap, 0.007, "dark", 4)
cover.obj("GoodsCovered", parent=root)

# 歩行者用の柵: one panel of white pipes, three rails between two posts, the ends bent round to the ground rail.
fe = S["fence"]
FW, FT = fe["width"] / 2 - 0.022, fe["height"] - 0.022
fence = Printed(68)
BEND = 0.10
arc = [
    (FW - BEND + BEND * math.sin(t), FT - BEND + BEND * math.cos(t), 0)
    for t in (math.radians(90 * i / 5) for i in range(6))
]
hoop = [*arc, (FW, 0.22, 0)]
fence.tube([*((-x, y, z) for x, y, z in reversed(hoop)), *hoop], 0.0215, "white", 9)
for y in (0.5, 0.22):
    fence.tube([(-FW, y, 0), (FW, y, 0)], 0.014, "white", 7)
for sx in (-1, 1):
    x = sx * FW * 0.72
    fence.tube([(x, 0.0, 0), (x, FT, 0)], 0.0285, "white", 10)
    fence.lathe([(0.0, 0.033), (0.045, 0.033), (0.055, 0.029)], (x, 0, 0), "steel", 10, "Y")
    for y in (0.5, 0.22, FT):  # welded collars, bolts
        fence.lathe([(-0.022, 0.0305), (0.022, 0.0305)], (x, y if y < FT else FT - 0.03, 0), "white", 10, "Y")
    for y in (0.5, 0.22):
        fence.bolt((x, y, 0.029), (0, 0, 1), 0.007)
fence.fit((fe["width"], fe["height"], fe["depth"]))
fence.obj("Fence", parent=root)

# 工事: a line of cones joined by bars on the lane's side, and the 工事中 board facing the traffic that comes to it
# (−Z), a sandbag on its foot.
rw = S["roadworks"]
RL, CONE_H = rw["length"] / 2, 0.7
works = Printed(69)
rng = seeded("works")
FIRST = RL - 0.2 - (rw["cones"] - 1) * rw["pitch"]
for k in range(rw["cones"]):
    cz = FIRST + k * rw["pitch"]
    turn = Matrix.Rotation(rng.uniform(-0.12, 0.12), 3, "Y")
    works.box((0, 0.018, cz), (0.36, 0.036, 0.36), "dark", rot=turn, soft=0.010)
    # Red with two white bands, a lip where it stands in its foot, a rounded top with a hole.
    for rings in (
        ((0.034, 0.158, "coneRed"), (0.048, 0.150, "coneRed"), (0.200, 0.117, "coneRed")),
        ((0.200, 0.1185, "white"), (0.320, 0.0945, "white")),
        ((0.320, 0.093, "coneRed"), (0.420, 0.073, "coneRed")),
        ((0.420, 0.0745, "white"), (0.540, 0.0510, "white")),
        (
            (0.540, 0.050, "coneRed"),
            (CONE_H - 0.02, 0.026, "coneRed"),
            (CONE_H, 0.022, "coneRed"),
            (CONE_H - 0.004, 0.012, "coneRed"),
        ),
    ):
        works.lathe([(y, r) for y, r, _ in rings], (0, 0, cz), rings[0][2], 14, "Y")
    is_last = k == rw["cones"] - 1
    if is_last:
        continue
    # The bar's rings sit on the cones' necks; its four sides carry the stripes.
    y, z0, z1, t = 0.6, cz, cz + rw["pitch"], 0.017
    works.quad(
        [(t, y - t, z1 - 0.04), (t, y - t, z0 + 0.04), (t, y + t, z0 + 0.04), (t, y + t, z1 - 0.04)], "bar", (1, 0, 0)
    )
    works.quad(
        [(-t, y - t, z0 + 0.04), (-t, y - t, z1 - 0.04), (-t, y + t, z1 - 0.04), (-t, y + t, z0 + 0.04)],
        "bar",
        (-1, 0, 0),
    )
    works.quad(
        [(-t, y + t, z0 + 0.04), (-t, y + t, z1 - 0.04), (t, y + t, z1 - 0.04), (t, y + t, z0 + 0.04)], "bar", (0, 1, 0)
    )
    works.quad(
        [(-t, y - t, z0 + 0.04), (-t, y - t, z1 - 0.04), (t, y - t, z1 - 0.04), (t, y - t, z0 + 0.04)],
        "bar",
        (0, -1, 0),
    )
    for z, lift in ((z0, 0.012), (z1, -0.012)):
        works.lathe(
            [(-0.011, 0.040), (-0.011, 0.056), (0.011, 0.056), (0.011, 0.040)], (0, y + lift, z), "dark", 10, "Y"
        )
# The board stands in a low frame, leaning back 5°, 1,400 x 550 mm.
SIGN_Z, SIGN_W, SIGN_H, SIGN_LEAN = -RL + 0.06, 0.55 / 2, 1.38, math.radians(5)
foot_y = 0.03
head_y, head_z = foot_y + SIGN_H * math.cos(SIGN_LEAN), SIGN_Z + SIGN_H * math.sin(SIGN_LEAN)
corners = [(SIGN_W, foot_y, SIGN_Z), (-SIGN_W, foot_y, SIGN_Z), (-SIGN_W, head_y, head_z), (SIGN_W, head_y, head_z)]
works.quad(corners, "worksSign", (0, 0.1, -1))
works.count += 1
works.face([(x, y, z + 0.012) for x, y, z in corners], "metal", facing=(0, -0.1, 1))
frame = [(x * 0.985, y, z + 0.008) for x, y, z in corners]
works.tube([*frame, frame[0]], 0.011, "steel", 6)
for sx in (-1, 1):
    x = sx * (SIGN_W - 0.02)
    works.tube([(x, head_y * 0.7, head_z - 0.02), (x, 0.015, SIGN_Z + 0.5)], 0.0125, "steel", 6)
    works.tube([(x, 0.015, SIGN_Z), (x, 0.015, SIGN_Z + 0.52)], 0.0140, "steel", 6)
    works.lathe([(-0.016, 0.018), (0.016, 0.018)], (x, 0.62, head_z - 0.04), "dark", 6, "X")
works.tube([(-SIGN_W + 0.02, 0.015, SIGN_Z + 0.5), (SIGN_W - 0.02, 0.015, SIGN_Z + 0.5)], 0.0125, "steel", 6)


def bag(a_, b_):
    """A sandbag slumped over the frame's bar, its mouth tied to one side."""
    t, u_ = a_ * TAU, b_
    long = -0.24 + 0.48 * u_
    fat = math.sin(math.pi * min(1.0, 0.06 + u_ * 0.94)) ** 0.55 * (1 - 0.45 * max(0.0, u_ - 0.8) / 0.2)
    lump = 1 + 0.10 * math.sin(3 * t + 7 * u_) + 0.06 * math.sin(5 * t - 11 * u_)
    y_ = 0.066 + 0.066 * fat * lump * math.sin(t)
    return (long, max(0.004, min(0.145, y_)), SIGN_Z + 0.36 + 0.125 * fat * lump * math.cos(t))


works.count += 1
rows = [[works.bm.verts.new(bag(i / 10, j / 8)) for i in range(10)] for j in range(9)]
for lo_, hi_ in zip(rows, rows[1:], strict=False):
    for i in range(10):
        j = (i + 1) % 10
        c = (lo_[i].co + hi_[j].co) / 2
        works.face([lo_[i], lo_[j], hi_[j], hi_[i]], "sand", facing=(0, c.y - 0.066, c.z - SIGN_Z - 0.36), smooth=True)
works.face(rows[0], "sand", facing=(-1, 0, 0))
works.face(rows[-1], "sand", facing=(1, 0, 0))
works.fit((rw["width"], rw["height"], rw["length"]))
works.obj("Roadworks", parent=root)

# 駐輪ラック: two rails on the ground along the row and, for each place, a channel and two hoops for the wheel that
# goes in, along the bicycle as the game stands it there (kerbsidePlan.ts fitRack: its nose to the back, −Z).
br = S["bikeRack"]
rack = Printed(70)
for z in (-0.5, 0.1):
    rack.box((0, 0.015, z), (br["width"] - 0.6, 0.03, 0.05), "steel", soft=0.004)
    for x in (-3.2, -1.05, 1.05, 3.2):
        rack.box((x, 0.006, z), (0.12, 0.012, 0.12), "steel", soft=0.003)
        rack.bolt((x, 0.012, z + 0.042), (0, 1, 0), 0.009)
heading = math.pi - br["turn"]
ahead = Vector((math.sin(heading), 0, math.cos(heading)))
aside = Vector((math.cos(heading), 0, -math.sin(heading)))
# The front wheel's middle, from the bicycle's (above: ZF).
WHEEL = bike["length"] / 2 - 0.33 - 0.027
for k in range(br["bikes"]):
    place = Vector(((k - (br["bikes"] - 1) / 2) * br["pitch"], 0, 0))
    hub = place + ahead * WHEEL + Vector((0, 0.012, 0))
    for sx in (-1, 1):
        # Either side of a wheel 4 cm wide: a low hoop, up, over and down again.
        a0, a1 = hub - ahead * 0.24 + aside * sx * 0.036, hub + ahead * 0.24 + aside * sx * 0.036
        rise = Vector((0, 0.42, 0))
        path = [a0, a0 + ahead * 0.045 + rise * 0.82, a0 + ahead * 0.085 + rise * 0.97, a0 + ahead * 0.14 + rise]
        path += [a1 - ahead * 0.14 + rise, a1 - ahead * 0.085 + rise * 0.97, a1 - ahead * 0.045 + rise * 0.82, a1]
        rack.tube(path, 0.0105, "metal", 6)
    for sx in (-1, 1):
        p = hub - ahead * 0.32 + aside * sx * 0.03 + Vector((0, 0.03, 0))
        q = hub + ahead * 0.28 + aside * sx * 0.03 + Vector((0, 0.03, 0))
        rack.bar(p, q, 0.006, 0.030, "steel", soft=0.0015)
rack.obj("BikeRack", parent=root)

# タクシーのりば: the pole in its round foot, the board on it printed on both faces (±Z).
tx = S["taxiSign"]
BOARD, TOP_OF = tx["board"] / 2, tx["height"] - 0.03
taxi = Printed(71)
taxi.lathe([(0.0, 0.146), (0.028, 0.146), (0.046, 0.130), (0.056, 0.050), (0.075, 0.034)], (0, 0, 0), "dark", 20, "Y")
taxi.tube([(0, 0.05, 0), (0, tx["height"] - 0.012, 0)], 0.0285, "metal", 12)
taxi.lathe([(0.0, 0.031), (0.008, 0.030), (0.012, 0.012)], (0, tx["height"] - 0.012, 0), "dark", 12, "Y")
taxi.box((0, TOP_OF - BOARD, 0), (2 * BOARD, 2 * BOARD, 0.070), "white", soft=0.008)
for y in (TOP_OF - 2 * BOARD - 0.03, 1.2):
    taxi.lathe([(-0.018, 0.034), (0.018, 0.034)], (0, y, 0), "steel", 12, "Y")
for z, s in ((0.0362, 1), (-0.0362, -1)):
    foot, head_of, w_ = TOP_OF - 2 * BOARD + 0.008, TOP_OF - 0.008, BOARD - 0.008
    taxi.quad([(-s * w_, foot, z), (s * w_, foot, z), (s * w_, head_of, z), (-s * w_, head_of, z)], "taxi", (0, 0, s))
taxi.fit((tx["width"], tx["height"], tx["depth"]))
taxi.obj("TaxiSign", parent=root)

# 周辺案内図: the board in its frame between two posts, the map on its front.
mb = S["mapBoard"]
mf = mb["face"]
MW, MF, MC = mb["width"] / 2, mf["width"] / 2, mf["bottom"] + mf["height"] / 2
board_map = Printed(72)
for sx in (-1, 1):
    x = sx * (MW - 0.04)
    board_map.box((x, mb["height"] / 2 - 0.01, 0), (0.08, mb["height"] - 0.02, 0.08), "dark", soft=0.010)
    board_map.box((x, 0.010, 0), (0.079, 0.020, 0.135), "steel", soft=0.004)
    for sz in (-1, 1):
        board_map.bolt((x, 0.020, sz * 0.054), (0, 1, 0), 0.010)
board_map.box((0, MC, 0), (2 * MW - 0.16, mf["height"] + 0.08, 0.056), "dark", soft=0.004)
for y in (mf["bottom"] - 0.012, mf["bottom"] + mf["height"] + 0.012):  # the frame proud of the map
    board_map.box((0, y, 0.030), (2 * MF + 0.05, 0.024, 0.016), "steel", soft=0.003)
for sx in (-1, 1):
    board_map.box((sx * (MF + 0.013), MC, 0.030), (0.024, mf["height"] + 0.046, 0.016), "steel", soft=0.003)
board_map.box((0, mb["height"] - 0.016, 0.01), (2 * MW, 0.032, mb["depth"] - 0.03), "steel", soft=0.006)
for x in (-0.5, 0.0, 0.5):  # sheets joined on its back
    board_map.box((x, MC, -0.029), (0.030, mf["height"] + 0.06, 0.006), "steel")
Z_MAP = 0.033
corners = [
    (-MF, mf["bottom"], Z_MAP),
    (MF, mf["bottom"], Z_MAP),
    (MF, mf["bottom"] + mf["height"], Z_MAP),
    (-MF, mf["bottom"] + mf["height"], Z_MAP),
]
board_map.quad(corners, "map", (0, 0, 1))
board_map.fit((mb["width"], mb["height"], mb["depth"]))
board_map.obj("MapBoard", parent=root)

# ---------------------------------------------------------------------------- カーブミラー
m = S["mirrorPole"]
mp = Street(81)
# The pole in its collar of mortar, banded where a plate once was, capped.
mp.lathe([(0.0, 0.049), (0.05, 0.049), (0.075, 0.040)], (0, 0, 0), "bin", 14, "Y")
mp.tube([(0, 0.05 + (m["height"] - 0.10) * i / 4, 0) for i in range(5)], 0.038, "orange", 14)
mp.lathe([(0.0, 0.041), (0.026, 0.040), (0.040, 0.030), (0.048, 0.006)], (0, m["height"] - 0.052, 0), "orange", 14, "Y")
for y in (1.30, 1.62):
    mp.lathe([(-0.009, 0.0405), (0.009, 0.0405)], (0, y, 0), "steel", 14, "Y")
mirror_pole = mp.obj("MirrorPole", parent=root)

f = S["mirrorFace"]
mi = f["mirror"]
RIM = mi["diameter"] / 2 + 0.03
MY = mi["bottom"] + RIM
OUT_Z = mi["out"]
# The bar across the pole that the mirrors hang from, with its clamp: the pole's child, drawn with it.
bar = Street(82)
bar.lathe([(-0.07, 0.044), (-0.066, 0.049), (0.066, 0.049), (0.07, 0.044)], (0, MY, 0), "steel", 14, "Y")
for sx in (-1, 1):
    for y in (-0.04, 0.04):
        bar.tube([(sx * 0.030, MY + y, -0.058), (sx * 0.030, MY + y, 0.058)], 0.006, "steel", 6)
bar.tube([(-mi["aside"], MY, 0), (mi["aside"], MY, 0)], 0.021, "orange", 10)
bar.obj("MirrorBar", parent=mirror_pole)
mh = Street(83)
# The mirror's clamp on the bar, its stub arm, its dished housing, and the hood over it.
mh.lathe([(-0.045, 0.030), (0.045, 0.030)], (0, MY, 0), "steel", 10, "X")
mh.tube([(0, MY, 0), (0, MY, OUT_Z - 0.09)], 0.022, "steel", 10)
mh.lathe([(-0.012, 0.070), (0.0, 0.070)], (0, MY, OUT_Z - 0.088), "steel", 12, "Z")
mh.lathe(
    [
        (-0.090, 0.075),
        (-0.082, RIM - 0.13),
        (-0.055, RIM - 0.045),
        (-0.012, RIM - 0.006),
        (0.0, RIM),
        (0.012, RIM),
        (0.014, RIM - 0.010),
        (0.006, RIM - 0.028),
    ],
    (0, MY, OUT_Z),
    "orange",
    36,
    "Z",
)
for k in range(6):
    t = TAU * k / 6 + 0.3
    mh.bolt(
        ((RIM - 0.060) * math.cos(t), MY + (RIM - 0.060) * math.sin(t), OUT_Z - 0.058),
        (0.3 * math.cos(t), 0.3 * math.sin(t), -1),
        0.009,
    )
hood = [(math.radians(28 + 124 * i / 12)) for i in range(13)]
mh.count += 1
for t0, t1 in zip(hood, hood[1:], strict=False):

    def edge(t, z, r=RIM + 0.002):
        deep = 0.13 * math.sin((t - hood[0]) / (hood[-1] - hood[0]) * math.pi) ** 0.5
        return (r * math.cos(t), MY + r * math.sin(t) + 0.02 * z, OUT_Z + z * deep)

    quad = [edge(t0, 0), edge(t1, 0), edge(t1, 1), edge(t0, 1)]
    middle = ((t0 + t1) / 2,)
    out = (math.cos(middle[0]), math.sin(middle[0]), 0)
    mh.face(quad, "orange", facing=out, smooth=True)
    mh.face(quad, "orange", facing=tuple(-c for c in out), smooth=True)
mh.fit((f["width"], f["height"], f["depth"]))
mh.obj("MirrorHead", parent=root)
# The glass is a convex mirror (道路反射鏡 are 凸面鏡): a dome DOME deep over its φ800 mm, and on it the
# normals of a sphere whose edge leans NORMAL_EDGE from the axis. Why the normals lean more than the dome:
# the game reflects only the sky's environment, not the street, so the real curve (R 3 m or so, under 8° at
# the edge) would show a flat, even patch of sky; leaning 30° the reflection takes in the sky, the horizon
# and the ground as a bent band, the wide-angle look of a curve mirror, and its edge darkens with it.
glass = hc.Mesh()
DOME, SEGS, RINGS = 0.05, 32, 8
NORMAL_EDGE = math.radians(30)
GLASS_R = mi["diameter"] / 2
SPHERE = GLASS_R / math.sin(NORMAL_EDGE)
rings = []
normals = {}
for i in range(RINGS):
    t = 1 - i / RINGS
    r = t * GLASS_R
    z = OUT_Z + 0.004 + DOME * (1 - t * t)
    turns = [2 * math.pi * k / SEGS for k in range(SEGS)]
    ring = []
    for a in turns:
        x, y = math.cos(a) * r, math.sin(a) * r
        v = glass.bm.verts.new((x, MY + y, z))
        normals[v] = (x / SPHERE, y / SPHERE, math.sqrt(1 - (r / SPHERE) ** 2))
        ring.append(v)
    rings.append(ring)
apex = glass.bm.verts.new((0, MY, OUT_Z + 0.004 + DOME))
normals[apex] = (0.0, 0.0, 1.0)
for outer, inner in zip(rings, rings[1:], strict=False):
    for k in range(SEGS):
        n = (k + 1) % SEGS
        glass.face([outer[k], outer[n], inner[n], inner[k]], "MirrorGlass", facing=(0, 0, 1))
for k in range(SEGS):
    glass.face([rings[-1][k], rings[-1][(k + 1) % SEGS], apex], "MirrorGlass", facing=(0, 0, 1))
glass.bm.verts.index_update()
order = sorted(normals, key=lambda v: v.index)
sphere_normals = [normals[v] for v in order]
glass_ob = glass.obj("MirrorGlass", parent=root)
glass_ob.data.normals_split_custom_set_from_vertices(sphere_normals)


# ---------------------------------------------------------------------------- checks, extras & export
def check(name, size):
    """A part must lie in the box the game keeps clear for it."""
    ob = next(o for o in pc.scene().objects if o.name == name)
    tol = 1e-3
    for vert in ob.data.vertices:
        x, y, z = ob.matrix_world @ vert.co
        is_in = abs(x) <= size["width"] / 2 + tol and -tol <= y <= size["height"] + tol
        is_in = is_in and abs(z) <= size.get("depth", size.get("length")) / 2 + tol
        if not is_in:
            raise SystemExit(f"{name} leaves its box at {(x, y, z)}: {size}")


for part, key in (
    ("Vending", "vending"),
    ("VendingDisplayA", "vending"),
    ("VendingDisplayB", "vending"),
    ("RecycleBin", "bin"),
    ("ParkedBike", "bicycle"),
    ("ParkedBikeFar", "bicycle"),
    ("KeiWagon", "kei"),
    ("KeiWagonFar", "kei"),
    ("PotPlant", "pot"),
    ("Planter", "planter"),
    ("AirCon", "aircon"),
    ("GarbageNet", "garbageNet"),
    ("GarbageBox", "garbageBox"),
    ("NoboriPole", "nobori"),
    ("NoboriFlagA", "nobori"),
    ("NoboriFlagB", "nobori"),
    ("StandBoard", "standBoard"),
    ("StandBoardFace", "standBoard"),
    ("PostBox", "postbox"),
    ("AwningRed", "awning"),
    ("AwningGreen", "awning"),
    ("AwningPlain", "awning"),
    ("Shutter", "shutter"),
    ("GoodsFruit", "goods"),
    ("GoodsWagon", "goods"),
    ("GoodsCovered", "goods"),
    ("Fence", "fence"),
    ("Roadworks", "roadworks"),
    ("BikeRack", "bikeRack"),
    ("TaxiSign", "taxiSign"),
    ("MapBoard", "mapBoard"),
    ("MirrorPole", "mirrorPole"),
    ("MirrorBar", "mirrorFace"),
    ("MirrorHead", "mirrorFace"),
    ("MirrorGlass", "mirrorFace"),
):
    check(part, S[key])
root["specSha256"] = hashlib.sha256(SPEC_BYTES).hexdigest()
tris = {o.name: pc.tris(o) for o in pc.scene().objects if o.type == "MESH"}
pc.export_glb(OUT)
log("exported", file=OUT, bytes=os.path.getsize(OUT), tris=tris, total=sum(tris.values()))
