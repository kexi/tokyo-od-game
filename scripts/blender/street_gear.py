# What stands by or is carried along the street and has no model file of its own (街灯・踏切・消火栓・傘・
# 駐車監視員の帽子と端末) for TOKYO OPEN DRIVE.
#
#   nix develop .#blender -c blender --background --factory-startup \
#     --python scripts/blender/street_gear.py -- public/models/street_gear.glb
#
# Game coordinates (+Y up, the ground at y = 0), exported with export_yup=False. Nodes (src/world/streetGear.ts):
# - Lamp, LampLens: a tapered pole 10 m high, its arm along +Z; src/world/streetLights.ts scales the two to
#   the street's lamp and gives the lens its light.
# - CrossingPost (3.6 m, the alarm's), CrossingPostShort (2.3 m), CrossingBoard (one board of the X, along x),
#   CrossingLamps (the pair, its middle at y = 0), CrossingLens (one, facing +Z), CrossingGate (the barrier's
#   machine), CrossingArm (1 m along +X from its pivot, stretched to the barrier's length) and CrossingTrack
#   (0.6 m of track along z: ballast, one sleeper, two rails 1.067 m apart).
#   Sizes: CROSSING_GEAR in src/world/levelCrossingAssumptions.ts.
# - Hydrant: the red pillar of 地上式消火栓, 0.8 m. Umbrella: open over a head 1.8 m up, its shaft on x = 0.
# - WardenCap and WardenTerminal: worn on the head of human.glb and held in its forearm's frame.
# Materials: Worn… is the shared picture of worn stuff (post_common.py). The rest are plain colours that the game
# weathers: Red (cast iron, painted), Ballast (the game lays assets/ground/textures/ground_ballast.jpg on it by
# place), Canopy (the umbrella's cloth, tinted for who carries it), CapCloth, CapDark, Plastic, Screen, Keys,
# Visor, Chrome, Lens.
import itertools
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import heavy_common as hc  # noqa: E402
from bike_common import cell_uv  # noqa: E402
from post_common import Post, post_materials, rounded_rect  # noqa: E402

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
OUT = os.path.abspath(ARGS[0]) if ARGS else os.path.join(hc.ROOT, "public", "models", "street_gear.glb")

hc.start()
post_materials()
for name, colour, metal, rough in (
    ("Red", 0xB0241F, 0.0, 0.45),
    ("Canopy", 0xFFFFFF, 0.0, 0.62),
    ("CapCloth", 0x7FD0AE, 0.0, 0.85),
    ("CapDark", 0x23303A, 0.0, 0.6),
    ("Plastic", 0x2A2F36, 0.0, 0.5),
    ("Screen", 0x9DB4A6, 0.0, 0.15),
    ("Keys", 0xC4C8C6, 0.0, 0.6),
    ("Visor", 0x17191B, 0.0, 0.7),
    ("Ballast", 0x77736C, 0.0, 0.95),
    ("Lens", 0xFFFFFF, 0.0, 0.3),
    ("Chrome", 0xC9CCCE, 0.9, 0.25),
):
    hc.material(name, colour, metallic=metal, roughness=rough)

# The slanted bands of the cell "band" (post_wear.py): three yellow and black pairs take this share of its height,
# so that lengths of it follow on each other; one band is 85 px high, and falls 0.85 px to a pixel across.
THREE_PAIRS = 507 / 600
BAND_PX, FALL = 84.5, 0.85


class Gear(Post):
    def striped(self, r, y0, y1, segs=14):
        """An upright pole in slanted yellow and black from foot to top."""
        n = max(1, round((y1 - y0) / (2 * math.pi * r * 507 / 384)))
        for k in range(n):
            a, b = (y0 + (y1 - y0) * j / n for j in (k, k + 1))
            self.wrap((0, a, 0), (0, b, 0), r, r, "band", segs=segs, share=(1 - THREE_PAIRS, 1.0))

    def stripe(self, corners, yellow, turn, facing):
        """A face all in one colour of the slanted bands: a sheared patch from inside one of them."""
        x0 = 20 + 60 * (turn % 5)
        first = 98 if yellow else 14
        top = first + 169 * (turn % 2)
        spots = [(0, 70), (90, 70), (90, 8), (0, 8)]
        uvs = [
            cell_uv(self.cells, self.sheet, "band", (x0 + x) / 384, 1 - (top + y + FALL * (x0 + x)) / 600)
            for x, y in spots
        ]
        f = self.face(corners, "band", uvs=uvs, facing=facing, smooth=True)
        f[self.cell] = 0

    def foot(self, r, plate, lift=0.0):
        """A base plate with its bolts and gussets."""
        self.box((0, lift + 0.012, 0), (plate, 0.024, plate), "iron", soft=0.004)
        for k in range(4):
            a = math.pi / 4 + math.pi / 2 * k
            q = plate * 0.58
            self.bolt_at((q * math.cos(a), lift + 0.024, q * math.sin(a)), (0, 1, 0), r=0.016)
            c, s = round(math.cos(math.pi / 2 * k)), round(math.sin(math.pi / 2 * k))
            at = (c * (r + 0.025), lift + 0.08, s * (r + 0.025))
            self.box(at, (0.06 if c else 0.01, 0.12, 0.06 if s else 0.01), "iron")


# ---------------------------------------------------------------- the street lamp

# A district has 1,700 of these at once, all drawn as this one model: 656 triangles each was a fifth of the frame at
# Ginza. Some 350 now: what is spent is spent on outlines seen from the kerb, not on bolts and seams.
H, REACH, RISE = 10.0, 1.8, 0.35
m = Gear(1)
TOP = H - 0.3 - RISE  # where the arm leaves the pole
m.wrap((0, 0.02, 0), (0, TOP + 0.05, 0), 0.11, 0.075, "post", segs=10)
m.box((0, 0.012, 0), (0.42, 0.024, 0.42), "iron")
for k in range(4):
    a = math.pi / 4 + math.pi / 2 * k
    m.box((0.24 * math.cos(a), 0.031, 0.24 * math.sin(a)), (0.03, 0.016, 0.03), "iron")
for size in ((0.32, 0.12, 0.01), (0.01, 0.12, 0.32)):  # its gussets: two plates crossing in the pole
    m.box((0, 0.08, 0), size, "iron")
m.lid(TOP + 0.05, 0.076, "steel", segs=10)
# The door of its fuses, and the band with its number.
m.box((0, 0.85, 0.098), (0.115, 0.36, 0.022), "steel")
m.wrap((0, 1.565, 0), (0, 1.675, 0), 0.11, 0.11, "sheet", segs=10)
# The arm: out of a sleeve on the pole, up in a curve and level at the lamp's head.
m.box((0, TOP - 0.1, 0.06), (0.17, 0.26, 0.1), "steel")
way = []
for k in range(5):
    t = k / 4
    way.append((0, TOP - 0.1 + (RISE + 0.38) * math.sin(t * math.pi / 2) ** 1.15, 0.06 + (REACH - 0.02) * t))
for part in (way[:3], way[2:]):
    m.tube(part, 0.042, "steel", segs=6, closed=False)
# The head: a flat casting, its ribs on top to lose the heat, a bracket at its neck.
Z0, Z1 = REACH - 0.19, REACH + 0.59
m.box((0, H + 0.005, Z0 - 0.02), (0.11, 0.1, 0.12), "iron")
stations = [(Z0, 0.075, H - 0.03, H + 0.05), (Z0 + 0.14, 0.18, H - 0.034, H + 0.062)]
stations += [(Z1 - 0.1, 0.195, H - 0.034, H + 0.066), (Z1, 0.13, H - 0.03, H + 0.03)]
m.loft(stations, "sheet", n=4.5, segs=8, steps=1, ends=0.2, turns=(60,))
for k in range(3):
    m.box((-0.09 + 0.09 * k, H + 0.07, REACH + 0.24), (0.008, 0.032, 0.44), "sheet")
m.box((0, H + 0.075, REACH - 0.04), (0.07, 0.03, 0.07), "black")  # the eye that knows the dusk
m.obj("Lamp")
m = Gear(2)
m.box((0, H - 0.045, REACH + 0.2), (0.32, 0.04, 0.72), "Lens")
m.obj("LampLens")

# ---------------------------------------------------------------- the level crossing

R = 0.07
m = Gear(11)
m.box((0, 0.05, 0), (0.5, 0.1, 0.5), "slab", soft=0.02)
m.foot(R, 0.3, lift=0.1)
m.striped(R, 0.1, 3.4)
m.dome((0, 3.4, 0), R, 0.03, "black", segs=14, rows=2)
m.strap(R + 0.001, 3.2, 0.03)
# The bell's horn on top, looking at the road.
m.box((0, 3.44, 0), (0.1, 0.08, 0.1), "iron", soft=0.01)
m.lathe(
    [(0, 0.03), (0.04, 0.05), (0.12, 0.085), (0.18, 0.125), (0.185, 0.13), (0.18, 0.12), (0.05, 0.04)],
    (0, 3.52, 0.0),
    "cream",
    segs=18,
    axis="Z",
)
m.ellipsoid((0, 3.52, -0.02), (0.07, 0.07, 0.07), "black", 10, 6)
# Its cable, and the box it comes from.
m.box((0, 1.25, -R - 0.06), (0.26, 0.38, 0.14), "unit", soft=0.012)
m.tube([(0.03, 0.12, -R - 0.02), (0.03, 1.08, -R - 0.02)], 0.016, "steel", segs=6)
m.tube([(0.03, 1.42, -R - 0.02), (0.03, 2.35, -R - 0.02)], 0.012, "black", segs=6)
m.obj("CrossingPost")

m = Gear(12)
m.box((0, 0.03, 0), (0.36, 0.06, 0.36), "slab", soft=0.015)
m.striped(R * 0.8, 0.05, 2.28)
m.dome((0, 2.28, 0), R * 0.8, 0.02, "black", segs=14, rows=2)
m.strap(R * 0.8 + 0.001, 2.2, 0.03)
m.obj("CrossingPostShort")

# A board of the X: the cell's height is its length, so that the bands cross it aslant.
L, B, T = 1.2, 0.2, 0.012
m = Gear(13)
edge = rounded_rect(L, B, 0.02, 3)
for z, side in ((T, 1), (0.0, -1)):
    if side == 1:
        uvs = [
            cell_uv(m.cells, m.sheet, "band", 0.32 + 0.36 * (y / B + 0.5), 0.02 + 0.96 * (x / L + 0.5)) for x, y in edge
        ]
        f = m.face([(x, y, z) for x, y in edge], "band", uvs=uvs, facing=(0, 0, 1))
        f[m.cell] = 0
    else:
        m.count += 1
        m.face([(x, y, z) for x, y in edge], "sheet", facing=(0, 0, -1))
m.count += 1
for (x0, y0), (x1, y1) in zip(edge, edge[1:] + edge[:1], strict=True):
    if (x0, y0) != (x1, y1):
        m.face([(x0, y0, 0), (x1, y1, 0), (x1, y1, T), (x0, y0, T)], "sheet", facing=(x0 + x1, y0 + y1, 0))
for x in (-0.07, 0.07):
    m.bolt_at((x, 0, T), (0, 0, 1), r=0.012)
m.obj("CrossingBoard", angle=50)

# The pair of lamps 0.6 m apart, 0.12 m before the post; each lens 0.1 m further out.
m = Gear(14)
m.bar((-0.3, 0, -0.05), (0.3, 0, -0.05), 0.05, 0.06, "black")
m.box((0, 0, -0.045), (0.16, 0.16, 0.07), "iron", soft=0.01)
for s in (1, -1):
    x = s * 0.3
    m.lathe(
        [(-0.1, 0.0), (-0.1, 0.1), (-0.06, 0.14), (0.03, 0.15), (0.085, 0.158)], (x, 0, 0), "black", segs=24, axis="Z"
    )
    m.lathe(
        [(0.075, 0.158), (0.075, 0.235), (0.08, 0.24), (0.085, 0.235), (0.085, 0.158)],
        (x, 0, 0),
        "black",
        segs=28,
        axis="Z",
    )
    # The visor over it: open below, drawn from both sides, longest at the top.
    n = 16
    m.count += 1
    for k in range(n):
        a0, a1 = (math.radians(-20 + 220 * j / n) for j in (k, k + 1))
        deep = [0.085 + 0.2 * max(0.12, math.sin(max(0, min(math.pi, a)))) for a in (a0, a1)]
        for r, out in ((0.17, 1), (0.165, -1)):
            p = [(x + r * math.cos(a), r * math.sin(a)) for a in (a0, a1)]
            mid = (a0 + a1) / 2
            m.face(
                [(*p[0], 0.08), (*p[1], 0.08), (*p[1], deep[1]), (*p[0], deep[0])],
                "Visor",
                facing=(out * math.cos(mid), out * math.sin(mid), 0),
                smooth=True,
            )
m.obj("CrossingLamps", angle=50)

m = Gear(15)
m.lathe([(0.022, 0.0), (0.02, 0.05), (0.012, 0.1), (0.0, 0.14), (-0.012, 0.15)], (0, 0, 0), "Lens", segs=24, axis="Z")
m.obj("CrossingLens", angle=80)

# The barrier's machine: a cabinet on its footing, the shaft that turns the arm on the side to the traffic.
m = Gear(16)
m.box((0, 0.06, 0), (0.56, 0.12, 0.5), "slab", soft=0.02)
m.box((0, 0.59, 0), (0.4, 0.94, 0.34), "paint", soft=0.02)
m.box((0, 1.075, 0), (0.44, 0.05, 0.38), "paint", soft=0.016)
m.box((0, 0.5, -0.172), (0.33, 0.66, 0.012), "unit", soft=0.004)  # its door, on the far side from the cars
m.box((0.12, 0.52, -0.184), (0.03, 0.11, 0.02), "iron", soft=0.005)
for y in (0.28, 0.72):
    m.box((-0.165, y, -0.176), (0.02, 0.07, 0.02), "iron")
m.pic(
    [(-0.18, 0.14, 0.1715), (0.18, 0.14, 0.1715), (0.18, 0.42, 0.1715), (-0.18, 0.42, 0.1715)],
    "band",
    ((0, 0.1), (1, 0.1), (1, 0.6), (0, 0.6)),
    facing=(0, 0, 1),
)
m.tube([(0, 0.9, 0.15), (0, 0.9, 0.235)], 0.05, "iron", segs=14)
m.bolt_at((0, 0.9, 0.235), (0, 0, 1), r=0.03)
m.slats(-0.08, 0.08, 0.9, 1.0, -0.171, 4, "paint", side=-1, deep=0.012)
m.obj("CrossingGate")

# The arm, stretched lengthways: only what bears it. Eight pairs of yellow and black, a tube that tapers.
m = Gear(17)
N, SEGS = 16, 8
for k in range(N):
    x0, x1 = k / N, (k + 1) / N
    r0, r1 = (0.042 - 0.02 * x for x in (x0, x1))
    for j in range(SEGS):
        a0, a1 = (2 * math.pi * (i - 0.5) / SEGS for i in (j, j + 1))
        quad = [
            (x, r * math.sin(a), r * math.cos(a))
            for x, r, a in ((x0, r0, a0), (x1, r1, a0), (x1, r1, a1), (x0, r0, a1))
        ]
        mid = (a0 + a1) / 2
        m.stripe(quad, k % 2 == 0, k * 3 + j, (0, math.sin(mid), math.cos(mid)))
for x, r, way in ((0, 0.042, -1), (1, 0.022, 1)):
    ring = [
        (x, r * math.sin(2 * math.pi * (i - 0.5) / SEGS), r * math.cos(2 * math.pi * (i - 0.5) / SEGS))
        for i in range(SEGS)
    ]
    m.count += 1
    m.face(ring, "black", facing=(way, 0, 0))
m.obj("CrossingArm", angle=80)

# 0.6 m of track. The ballast's stones are the same in each, so its edges meet; the game turns every other one.
m = Gear(18)
rng = random.Random(18)
ACROSS, ALONG = 24, 5
GAUGE = 1.067 / 2
XS = [-1.75 + 3.5 * i / ACROSS for i in range(ACROSS + 1)]


def bed(x):
    """The height of the ballast's surface: level between the sleepers' ends, a slope to the ground outside."""
    return 0.13 if abs(x) < 1.15 else 0.13 - 0.2 * (abs(x) - 1.15) / 0.6


edge_bumps = [rng.uniform(-0.028, 0.028) for _ in XS]
rows = []
for j in range(ALONG + 1):
    row = []
    for i, x in enumerate(XS):
        is_edge = j in (0, ALONG)
        up = edge_bumps[i] if is_edge else rng.uniform(-0.025, 0.02)
        z = -0.3 + 0.6 * j / ALONG + (0 if is_edge else rng.uniform(-0.035, 0.035))
        row.append((x + (0 if is_edge else rng.uniform(-0.045, 0.045)), bed(x) + up, z))
    rows.append(row)
for j in range(ALONG):
    for i in range(ACROSS):
        a, b, c, d = rows[j][i], rows[j][i + 1], rows[j + 1][i + 1], rows[j + 1][i]
        for tri in ((a, b, c), (a, c, d)) if rng.random() < 0.5 else ((a, b, d), (b, c, d)):
            m.face(list(tri), "Ballast", facing=(0, 1, 0))
m.box((0, 0.11, 0), (2.0, 0.17, 0.22), "wall")
for s in (1, -1):
    for side in (1, -1):  # what holds the rail down
        m.box((s * GAUGE + side * 0.085, 0.205, 0), (0.07, 0.03, 0.09), "iron")
        m.bolt_at((s * GAUGE + side * 0.09, 0.22, 0), (0, 1, 0), r=0.016)
# Its two rails: rust brown, but for the top, which the wheels keep bright.
section = [
    (-0.055, 0.19),
    (0.055, 0.19),
    (0.055, 0.2),
    (0.012, 0.215),
    (0.01, 0.295),
    (0.032, 0.305),
    (0.032, 0.33),
    (0.026, 0.338),
]
section += [(-0.026, 0.338), (-0.032, 0.33), (-0.032, 0.305), (-0.01, 0.295), (-0.012, 0.215), (-0.055, 0.2)]
for s, (a, b) in itertools.product((1, -1), zip(section, section[1:] + section[:1], strict=True)):
    m.count += 1
    out = (b[1] - a[1], a[0] - b[0], 0)
    top = a[1] > 0.33 and b[1] > 0.33
    m.face(
        [
            (s * GAUGE + a[0], a[1], -0.3),
            (s * GAUGE + b[0], b[1], -0.3),
            (s * GAUGE + b[0], b[1], 0.3),
            (s * GAUGE + a[0], a[1], 0.3),
        ],
        "sheet" if top else "iron",
        facing=out,
    )
for s, z in itertools.product((1, -1), (1, -1)):
    m.count += 1
    m.face([(s * GAUGE + x, y, z * 0.3) for x, y in section], "iron", facing=(0, 0, z))
m.obj("CrossingTrack", angle=20)

# ---------------------------------------------------------------- the hydrant's pillar

m = Gear(21)
m.box((0, 0.02, 0), (0.42, 0.04, 0.42), "slab", soft=0.012)
m.lathe(
    [
        (0.03, 0.17),
        (0.06, 0.17),
        (0.075, 0.125),
        (0.1, 0.115),
        (0.46, 0.108),
        (0.47, 0.118),
        (0.48, 0.13),
        (0.62, 0.13),
        (0.625, 0.14),
        (0.65, 0.14),
        (0.655, 0.125),
        (0.7, 0.11),
        (0.745, 0.07),
        (0.758, 0.0),
    ],
    (0, 0, 0),
    "Red",
    segs=24,
    axis="Y",
)
for k in range(8):
    a = 2 * math.pi * k / 8
    m.bolt_at((0.15 * math.cos(a), 0.06, 0.15 * math.sin(a)), (0, 1, 0), r=0.012)
m.tube([(0, 0.75, 0), (0, 0.8, 0)], 0.02, "iron", segs=5)  # what the key turns
for s in (1, -1):
    m.tube([(s * 0.1, 0.55, 0), (s * 0.165, 0.55, 0)], 0.05, "Red", segs=14)
    m.tube([(s * 0.165, 0.55, 0), (s * 0.2, 0.55, 0)], 0.057, "steel", segs=14)
    m.tube([(s * 0.2, 0.55, 0), (s * 0.222, 0.55, 0)], 0.016, "steel", segs=5)
    m.tube(
        [(s * 0.18, 0.5, 0.02), (s * 0.165, 0.44, 0.03), (s * 0.13, 0.42, 0.03), (s * 0.108, 0.45, 0.03)],
        0.005,
        "iron",
        segs=5,
    )
m.box((0, 0.36, 0.108), (0.1, 0.07, 0.008), "steel", soft=0.004)
m.obj("Hydrant", angle=40)

# ---------------------------------------------------------------- the umbrella

m = Gear(31)
RIBS, UP, SIDE, WIDE = 8, 5, 4, 0.55
TIP, HEM = 2.175, 1.925


def cloth(turn, t, drop=0.0):
    """The canopy at `turn` (in ribs) and `t` from the tip to the hem: tight over the ribs, slack between."""
    a = 2 * math.pi * turn / RIBS
    slack = math.sin(math.pi * (turn % 1.0))
    r = WIDE * math.sin(t * 1.25) / math.sin(1.25) * (1 - 0.085 * slack * t * t)
    y = TIP - (TIP - HEM) * (1 - math.cos(t * 1.25)) / (1 - math.cos(1.25)) - 0.022 * slack * t - drop
    return (r * math.cos(a), y, r * math.sin(a))


for side in (1, -1):
    m.count += 1
    rows = [
        [m.bm.verts.new(cloth(k / SIDE, max(0.02, j / UP), 0 if side > 0 else 0.004)) for k in range(RIBS * SIDE)]
        for j in range(UP + 1)
    ]
    for j in range(UP):
        for k in range(RIBS * SIDE):
            n = (k + 1) % (RIBS * SIDE)
            u = (k % SIDE) / SIDE
            quad = [rows[j][k], rows[j][n], rows[j + 1][n], rows[j + 1][k]]
            uvs = [(u, 1 - j / UP), (u + 1 / SIDE, 1 - j / UP), (u + 1 / SIDE, 1 - (j + 1) / UP), (u, 1 - (j + 1) / UP)]
            out = sum((v.co for v in quad), rows[0][0].co * 0) / 4
            out.y = 0.25
            m.face(quad, "Canopy", uvs=uvs, facing=out * side, smooth=True)
for k in range(RIBS):
    line = [cloth(k, t, 0.009) for t in (0.03, 0.35, 0.7, 1.0)]
    m.tube(line, 0.0028, "Chrome", segs=4)
    a, b = line[1], line[2]
    joint = tuple((p + q) / 2 for p, q in zip(a, b, strict=True))
    m.tube(
        [(0.012 * math.cos(2 * math.pi * k / RIBS), 1.95, 0.012 * math.sin(2 * math.pi * k / RIBS)), joint],
        0.0022,
        "Chrome",
        segs=4,
    )
m.tube([(0, TIP - 0.01, 0), (0, TIP + 0.055, 0)], [0.008, 0.004], "Plastic", segs=8)
m.tube([(0, 1.42, 0), (0, TIP, 0)], 0.006, "Chrome", segs=8)
m.tube([(0, 1.925, 0), (0, 1.965, 0)], 0.013, "Plastic", segs=8)
hook = [(0, 1.5, 0), (0, 1.36, 0)] + [
    (0, 1.36 - 0.04 * math.sin(a), 0.04 - 0.04 * math.cos(a)) for a in (0.6, 1.2, 1.8, 2.4, 3.1)
]
m.tube(hook, 0.0115, "Plastic", segs=8)
m.obj("Umbrella", angle=80)

# ---------------------------------------------------------------- what the parking wardens have

# The cap sits over human.glb's hair (its top at y 1.785): the band round the head, a crown of eight panels.
m = Gear(41)
CX, CZ, K = 0.0, -0.008, 1.12
SEG = 32


def ring(r, y, puff=0.0):
    pts = []
    for k in range(SEG):
        a = 2 * math.pi * k / SEG
        rr = r + puff * abs(math.sin(4 * a)) ** 0.7
        pts.append(m.bm.verts.new((CX + rr * math.cos(a), y, CZ + rr * math.sin(a) * K)))
    return pts


levels = [
    (0.106, 1.708, 0.0, "CapDark"),
    (0.107, 1.734, 0.0, "CapCloth"),
    (0.112, 1.752, 0.002, "CapCloth"),
    (0.111, 1.778, 0.003, "CapCloth"),
]
levels += [(0.099, 1.797, 0.003, "CapCloth"), (0.066, 1.81, 0.002, "CapCloth"), (0.022, 1.815, 0.0, "CapCloth")]
m.count += 1
rings = [ring(r, y, puff) for r, y, puff, _ in levels]
for (_, _, _, mat), a, b in zip(levels, rings, rings[1:], strict=False):
    for k in range(SEG):
        n = (k + 1) % SEG
        mid = (a[k].co + b[n].co) / 2
        m.face([a[k], a[n], b[n], b[k]], mat, facing=(mid.x, max(0, mid.y - 1.75), mid.z), smooth=True)
m.face(rings[-1], "CapCloth", facing=(0, 1, 0), smooth=True)
m.ellipsoid((CX, 1.816, CZ), (0.008, 0.005, 0.008), "CapCloth", 8, 4)
# The peak: curved down at its sides, a little thick.
m.count += 1
for y_off, up in ((0.004, 1), (0.0, -1)):
    rows = []
    for j in range(4):
        row = []
        for k in range(13):
            a = math.radians(18 + 144 * k / 12)
            t = j / 3
            reach = 0.104 + 0.068 * t * math.sin((a - math.radians(18)) / math.radians(144) * math.pi) ** 0.6
            x, z = CX + reach * math.cos(a), CZ + reach * math.sin(a) * K
            row.append(m.bm.verts.new((x, 1.714 - 0.018 * t - 1.1 * x * x + y_off, z)))
        rows.append(row)
    for a, b in zip(rows, rows[1:], strict=False):
        for k in range(12):
            m.face([a[k], a[k + 1], b[k + 1], b[k]], "CapCloth", facing=(0, up, 0), smooth=True)
m.obj("WardenCap", angle=50)

# The terminal, upright in the hand along the forearm: its middle 0.26 m below the elbow.
m = Gear(42)
m.box((0, -0.26, 0.05), (0.074, 0.17, 0.022), "Plastic", soft=0.007)
m.box((0, -0.165, 0.05), (0.05, 0.03, 0.028), "Plastic", soft=0.007)  # its printer
m.panel(0, -0.225, 0.0615, 0.056, 0.068, 1, "Screen")
for row in range(4):
    for col in range(3):
        m.box((-0.019 + 0.019 * col, -0.278 - 0.014 * row, 0.0615), (0.014, 0.009, 0.004), "Keys", soft=0.0015)
m.tube(
    [(-0.034, -0.2, 0.038), (-0.02, -0.25, 0.012), (0.02, -0.27, 0.012), (0.034, -0.32, 0.038)],
    0.005,
    "CapDark",
    segs=6,
)
m.obj("WardenTerminal")

hc.export(OUT)
