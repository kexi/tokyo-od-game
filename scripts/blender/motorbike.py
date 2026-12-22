# 250 cc motorcycle (軽二輪, ridden on a 普通自動二輪免許) with its rider, for TOKYO OPEN DRIVE.
#
#   nix develop .#blender -c blender --background --factory-startup \
#     --python scripts/blender/motorbike.py -- [public/models/motorbike.glb]
#
# Game coordinates (+Y up, nose toward +Z, ground at y = 0, the rider's left = +X), exported with
# export_yup=False; the origin is the middle of the overall length. 2.05 × 0.78 × 1.06 m,
# wheelbase 1.38 m, 110/70-17 and 140/70-17 tyres, 25° rake, seat 0.79 m: inside the public
# figures of Japanese 250 cc road bikes (knowledge/large-vehicles-blender.md). No maker's shape or name.
#
# Nodes under the root "Motorbike" (extras = dimensions, axles, steering axis):
#   Body          frame, tank, seat, engine, exhaust, swingarm, chain, lamps, rear plate (rear only)
#   Steer         fork, handlebar, headlight, front indicators and fender; its local +Y is the
#                 steering axis (tilted 25° back), so steering = rotation about local Y
#     WheelFront  origin at the front axle, axle along X (spin about local X)
#   WheelRear     origin at the rear axle
#   Rider         the rider in one skin, posed once (riding.py): hands on the grips, feet on the pegs
# Materials: Paint (the bodywork; the game gives every bike its colour), Parts (one worn picture for all
# the metal, rubber and plastic), Wheel, Plate, the lamps with car.glb's names; RiderJacket, RiderPants
# and Helmet (coloured by the game too), RiderGear, Visor. Pictures: scripts/textures/bike_wear.py.
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

sys.dont_write_bytecode = True  # no __pycache__ next to the scripts
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bike_common as bc  # noqa: E402
import heavy_common as hc  # noqa: E402

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
OUT = os.path.abspath(ARGS[0]) if ARGS else os.path.join(hc.ROOT, "public", "models", "motorbike.glb")
HUMAN = os.path.join(hc.ROOT, "assets", "human", "textures")

LENGTH, WIDTH, HEIGHT = 2.05, 0.78, 1.06
AXLE_F, AXLE_R = 0.695, -0.685
R_F, W_F = 0.293, 0.110  # 110/70-17
R_R, W_R = 0.314, 0.140  # 140/70-17
RAKE = math.radians(25)
TRAIL = 0.095
SEAT_Y = 0.79


def axis_z(y):
    """z of the steering axis at height y (it meets the ground TRAIL ahead of the contact patch)."""
    return AXLE_F + TRAIL - y * math.tan(RAKE)


hc.start()
import body as skin  # noqa: E402  (they make meshes: only once the scene is empty)
import figure as fig  # noqa: E402
import riding  # noqa: E402
from vehicle_layout import ROADSTER  # noqa: E402

SCENE = bpy.context.scene

# ---------------------------------------------------------------------------- materials

bc.bike_materials()
paint = [os.path.join(bc.BIKE, f"bike_paint{part}.jpg") for part in ("", "_rough")]
hc.material("Paint", 0x1F4E8C, metallic=0.35, roughness=0.9, tex=paint[0], rough=paint[1])
hc.material("Plate", roughness=0.45, tex=os.path.join(bc.BIKE, "motorbike_plate.png"), clip=True)
hc.material("RiderJacket", 0x3C4654, roughness=0.8, tex=os.path.join(bc.BIKE, "rider_jacket.jpg"))
hc.material("RiderPants", 0x343C4C, roughness=0.88, tex=os.path.join(HUMAN, "pants.jpg"))
hc.material("RiderGear", roughness=0.55, tex=os.path.join(bc.BIKE, "rider_gear.jpg"))
shell = [os.path.join(bc.BIKE, f"rider_helmet{part}.jpg") for part in ("", "_rough")]
hc.material("Helmet", 0xE8E8E6, roughness=1.0, tex=shell[0], rough=shell[1])
hc.material("Visor", 0x0E1216, metallic=0.3, roughness=0.12)

root = bpy.data.objects.new("Motorbike", None)
SCENE.collection.objects.link(root)

# ---------------------------------------------------------------------------- body (static)

m = bc.Bike(11)
HEAD = Vector((0.0, 0.80, axis_z(0.80)))
PIVOT = Vector((0.0, 0.44, -0.22))  # swingarm pivot
UP = Vector((0.0, math.cos(RAKE), -math.sin(RAKE)))  # along the steering axis

m.tube([HEAD - UP * 0.10, HEAD + UP * 0.09], 0.036, "black", segs=14)
for y in (-0.10, 0.08):
    m.tube([HEAD + UP * y, HEAD + UP * (y + 0.014)], 0.041, "alloy", segs=14)
for s in (1, -1):
    # A trellis of tubes: a main one over the engine to the pivot, a lower one, struts between.
    top = [(s * 0.035, 0.855, axis_z(0.855) - 0.02), (s * 0.105, 0.785, 0.24), (s * 0.135, 0.70, 0.06)]
    top += [(s * 0.135, 0.585, -0.10), (s * 0.125, 0.455, -0.205)]
    low = [(s * 0.035, 0.715, axis_z(0.715) - 0.02), (s * 0.115, 0.625, 0.27), (s * 0.140, 0.560, 0.10)]
    low += [(s * 0.140, 0.505, -0.08)]
    top, low = bc.curve(top, 4), bc.curve(low, 4)
    m.tube(top, 0.0150, "black", segs=10)
    m.tube(low, 0.0135, "black", segs=10)
    for i, j in ((3, 1), (3, 5), (7, 5), (7, 9), (11, 9)):
        m.tube([top[i], low[j]], 0.0095, "black", segs=8)
    m.box((s * 0.128, 0.47, -0.205), (0.030, 0.17, 0.085), "alloy", soft=0.012)  # the pivot's plate
    bc.bolts(m, [(s * 0.143, 0.44, -0.22)], (s, 0, 0), 0.016)
    bc.bolts(m, [(s * 0.143, 0.52, -0.19), (s * 0.143, 0.41, -0.185)], (s, 0, 0))
    # Seat rails, their strut, a grab rail.
    rail = [(s * 0.128, 0.60, -0.10), (s * 0.105, 0.715, -0.28), (s * 0.085, 0.755, -0.52), (s * 0.062, 0.785, -0.80)]
    m.tube(bc.curve(rail, 4), 0.0125, "black", segs=8)
    m.tube([(s * 0.128, 0.50, -0.21), (s * 0.088, 0.750, -0.50)], 0.0105, "black", segs=8)
    grab = [(s * 0.105, 0.765, -0.50), (s * 0.150, 0.810, -0.60), (s * 0.135, 0.838, -0.80), (s * 0.05, 0.842, -0.87)]
    m.tube(bc.curve(grab, 4), 0.0095, "plastic", segs=8)
    # Swingarm: a box section that tapers to the chain adjuster.
    m.bar((s * 0.105, PIVOT.y, PIVOT.z + 0.02), (s * 0.106, R_R + 0.012, AXLE_R + 0.06), 0.030, 0.052, "alloy", 0.008)
    m.bar((s * 0.106, R_R, AXLE_R + 0.085), (s * 0.106, R_R, AXLE_R - 0.050), 0.028, 0.042, "alloy", 0.006)
    m.tube([(s * 0.120, R_R, AXLE_R), (s * 0.132, R_R, AXLE_R)], 0.017, "steel", segs=6)
    # Footrests: the rider's with its bracket and rubber, the pillion's folded on a hanger.
    m.box((s * 0.150, 0.365, -0.185), (0.016, 0.120, 0.075), "alloy", soft=0.006)
    m.tube([(s * 0.155, 0.335, -0.160), (s * 0.180, 0.335, -0.160)], 0.010, "steel", segs=8)
    m.bar((s * 0.178, 0.335, -0.160), (s * 0.248, 0.338, -0.160), 0.030, 0.018, "rubber", 0.005)
    hanger = [(s * 0.100, 0.620, -0.36), (s * 0.140, 0.500, -0.44), (s * 0.146, 0.425, -0.47)]
    m.tube(bc.curve(hanger, 3), 0.010, "alloy", segs=8)
    m.bar((s * 0.150, 0.425, -0.47), (s * 0.215, 0.432, -0.47), 0.026, 0.015, "rubber", 0.004)
m.tube([(-0.105, PIVOT.y - 0.005, PIVOT.z - 0.07), (0.105, PIVOT.y - 0.005, PIVOT.z - 0.07)], 0.022, "alloy", segs=10)
m.tube([(-0.12, R_R, AXLE_R), (0.12, R_R, AXLE_R)], 0.010, "steel", segs=8)
# Gear lever (left), brake pedal and its cylinder (right), side stand, folded.
m.tube(bc.curve([(0.165, 0.345, -0.13), (0.178, 0.325, -0.05), (0.180, 0.345, 0.015)], 3), 0.0065, "steel", segs=6)
m.tube([(0.172, 0.348, 0.015), (0.215, 0.348, 0.015)], 0.0095, "rubber", segs=8)
m.tube(bc.curve([(-0.165, 0.335, -0.14), (-0.182, 0.315, -0.05), (-0.185, 0.335, 0.025)], 3), 0.0065, "steel", segs=6)
m.box((-0.200, 0.340, 0.030), (0.045, 0.010, 0.026), "steel", soft=0.003)
m.tube([(-0.168, 0.40, -0.215), (-0.168, 0.50, -0.225)], 0.013, "black", segs=8)
stand = [(0.115, 0.255, -0.10), (0.150, 0.225, -0.24), (0.165, 0.215, -0.38)]
m.tube(bc.curve(stand, 3), 0.0095, "black", segs=8)
m.box((0.170, 0.212, -0.395), (0.036, 0.010, 0.040), "steel", soft=0.003)

# Rear shock: body, reservoir collar, the spring wound round it.
low, high = Vector((0.0, 0.40, -0.38)), Vector((0.0, 0.70, -0.24))
m.tube([low, high], 0.017, "alloy", segs=10)
m.tube([high.lerp(low, 0.10), high.lerp(low, 0.16)], 0.036, "black", segs=14)
way = (high - low).normalized()
u = way.orthogonal().normalized()
w = way.cross(u)
coil = []
for i in range(6 * 9 + 1):
    t = i / 9 * 2 * math.pi
    coil.append(low.lerp(high, 0.12 + 0.72 * i / 54) + (u * math.cos(t) + w * math.sin(t)) * 0.031)
m.tube(coil, 0.0060, "black", segs=5)

# Tank: broad in front, drawn in at the knees, a crease along its shoulder.


def knees(p, turn):
    side = math.copysign(1, p.x) if abs(p.x) > 1e-6 else 0
    dent = 0.034 * fig.bump(p.z, 0.02, 0.13) * fig.bump(p.y, 0.835, 0.055)
    crease = 0.006 * fig.bump(p.y, 0.915 + 0.10 * (p.z - 0.2), 0.012)
    keep = min(1.0, abs(p.x) / 0.09)
    return Vector((p.x - side * (dent - crease) * keep, p.y, p.z))


m.loft(
    [
        (-0.080, 0.075, 0.775, 0.850),
        (-0.030, 0.118, 0.762, 0.902),
        (0.070, 0.158, 0.752, 0.970),
        (0.200, 0.180, 0.748, 1.006),
        (0.320, 0.172, 0.758, 0.998),
        (0.400, 0.128, 0.785, 0.958),
        (0.430, 0.090, 0.810, 0.925),
    ],
    "Paint",
    n=2.5,
    segs=30,
    steps=3,
    shape=knees,
)
m.lathe([(0.996, 0.040), (1.006, 0.040), (1.012, 0.034)], (0, 0, 0.235), "steel", segs=20, axis="Y")
m.box((0.0, 1.013, 0.222), (0.012, 0.005, 0.022), "plastic", soft=0.002)
# Shrouds from the tank down round the radiator, with a dark duct behind each.
for s in (1, -1):
    outline = [(0.390, 0.905), (0.440, 0.800), (0.390, 0.640), (0.300, 0.615), (0.235, 0.730), (0.230, 0.835)]
    m.count += 1
    rows = []
    for out, grow in ((0.150, 0.92), (0.186, 1.0), (0.196, 0.90), (0.200, 0.55)):
        zc = sum(z for z, _ in outline) / 6
        yc = sum(y for _, y in outline) / 6
        rows.append(
            [
                m.bm.verts.new((s * (out - 0.10 * max(0.0, z - 0.33)), yc + (y - yc) * grow, zc + (z - zc) * grow))
                for z, y in outline
            ]
        )
    for a, b in zip(rows, rows[1:], strict=False):
        for k in range(6):
            j = (k + 1) % 6
            m.face([a[k], a[j], b[j], b[k]] if s < 0 else [a[j], a[k], b[k], b[j]], "Paint", smooth=True)
    m.face(rows[-1] if s < 0 else rows[-1][::-1], "Paint", smooth=True)
    m.box((s * 0.150, 0.755, 0.330), (0.040, 0.20, 0.12), "plastic", soft=0.010)
    # Side panel under the seat, two bolts in it.
    m.loft(
        [(-0.330, 0.012, 0.640, 0.725), (-0.220, 0.017, 0.560, 0.745), (-0.085, 0.014, 0.590, 0.745)],
        "Paint",
        n=3.0,
        segs=14,
        steps=2,
        x=s * 0.140,
    )
    bc.bolts(m, [(s * 0.156, 0.705, -0.13), (s * 0.156, 0.690, -0.27)], (s, 0, 0), 0.006)
# Radiator: core, tanks, fan's shroud, the hoses to the engine.
lean = Matrix.Rotation(-0.25, 3, "X")
m.box((0.0, 0.665, 0.365), (0.265, 0.215, 0.026), "cast", rot=lean, soft=0.004)
for i in range(9):
    m.box(
        Vector((0, 0.665, 0.365)) + lean @ Vector((0, -0.092 + 0.023 * i, 0.012)),
        (0.245, 0.004, 0.012),
        "black",
        rot=lean,
    )
for y in (-0.112, 0.112):
    m.box(Vector((0, 0.665, 0.365)) + lean @ Vector((0, y, 0)), (0.285, 0.026, 0.036), "black", rot=lean, soft=0.008)
m.tube(bc.curve([(-0.10, 0.765, 0.335), (-0.125, 0.735, 0.25), (-0.09, 0.690, 0.19)], 4), 0.014, "rubber", segs=8)
m.tube(bc.curve([(0.11, 0.560, 0.375), (0.150, 0.470, 0.29), (0.140, 0.420, 0.19)], 4), 0.014, "rubber", segs=8)

# Seat: the rider's dish, the step up to the pillion's pad; the tail's cowl under it.
m.loft(
    [
        (-0.055, 0.080, 0.755, 0.810),
        (-0.110, 0.118, 0.748, 0.800),
        (-0.210, 0.142, 0.742, SEAT_Y),
        (-0.330, 0.145, 0.744, SEAT_Y + 0.004),
        (-0.415, 0.122, 0.760, 0.826),
        (-0.470, 0.112, 0.780, 0.866),
        (-0.590, 0.100, 0.795, 0.876),
        (-0.690, 0.074, 0.808, 0.872),
    ],
    "seat",
    n=3.0,
    segs=22,
    steps=2,
)
for z, half in ((-0.445, 0.118), (-0.075, 0.095)):  # piping across the seams
    y = 0.848 if z < -0.4 else 0.808
    m.tube(
        bc.curve([(-half, y - 0.045, z), (-half * 0.75, y, z), (half * 0.75, y, z), (half, y - 0.045, z)], 3),
        0.004,
        "rubber",
        segs=5,
    )
m.loft(
    [
        (-0.360, 0.122, 0.690, 0.768),
        (-0.480, 0.118, 0.705, 0.800),
        (-0.640, 0.098, 0.735, 0.826),
        (-0.800, 0.072, 0.770, 0.842),
        (-0.890, 0.048, 0.795, 0.842),
    ],
    "Paint",
    n=2.8,
    segs=20,
    steps=2,
)
m.box((0.0, 0.715, -0.60), (0.150, 0.035, 0.36), "plastic", rot=Matrix.Rotation(0.13, 3, "X"), soft=0.012)

# Engine: crankcase with its split, covers, sump, cylinders with fins, head and cam cover.
m.box((0.0, 0.400, 0.055), (0.225, 0.175, 0.37), "cast", soft=0.030)
m.box((0.0, 0.352, 0.070), (0.245, 0.012, 0.36), "cast", soft=0.004)
m.box((0.0, 0.295, 0.080), (0.170, 0.075, 0.25), "cast", soft=0.022)
m.box((0.0, 0.462, -0.060), (0.215, 0.110, 0.16), "cast", soft=0.028)  # gearbox
for s, z, y, r in ((1, 0.030, 0.385, 0.088), (-1, 0.085, 0.385, 0.100), (-1, -0.055, 0.440, 0.055)):
    m.lathe(
        [
            (s * 0.105, r + 0.008),
            (s * 0.128, r + 0.006),
            (s * 0.140, r - 0.004),
            (s * 0.147, r - 0.020),
            (s * 0.148, r * 0.45),
            (s * 0.143, r * 0.40),
        ]
        if s > 0
        else [
            (s * 0.143, r * 0.40),
            (s * 0.148, r * 0.45),
            (s * 0.147, r - 0.020),
            (s * 0.140, r - 0.004),
            (s * 0.128, r + 0.006),
            (s * 0.105, r + 0.008),
        ],
        (0, y, z),
        "cast",
        segs=26,
    )
    ring = [
        (s * 0.128, y + (r + 0.002) * math.sin(a), z + (r + 0.002) * math.cos(a))
        for a in (2 * math.pi * k / 8 for k in range(8))
    ]
    bc.bolts(m, ring, (s, 0, 0), 0.0055)
m.tube([(-0.146, 0.385, 0.085), (-0.152, 0.385, 0.085)], 0.022, "alloy", segs=14)  # oil filler
tilt = Matrix.Rotation(0.34, 3, "X")  # the cylinders lean forward
base = Vector((0.0, 0.475, 0.155))
m.box(base + tilt @ Vector((0, 0.055, 0)), (0.200, 0.135, 0.135), "cast", rot=tilt, soft=0.010)
for k in range(5):
    m.box(base + tilt @ Vector((0, 0.022 + 0.021 * k, 0)), (0.228, 0.0060, 0.160), "cast", rot=tilt)
m.box(base + tilt @ Vector((0, 0.150, 0)), (0.215, 0.050, 0.150), "cast", rot=tilt, soft=0.010)
m.box(base + tilt @ Vector((0, 0.192, 0)), (0.205, 0.042, 0.140), "black", rot=tilt, soft=0.016)
bc.bolts(
    m, [base + tilt @ Vector((x, 0.213, z)) for x in (-0.07, 0.07) for z in (-0.045, 0.045)], tilt @ Vector((0, 1, 0))
)
for x in (0.052, -0.052):  # plugs' leads, intakes back to the airbox
    m.tube(
        bc.curve(
            [base + tilt @ Vector((x, 0.210, 0)), base + tilt @ Vector((x, 0.245, -0.03)), Vector((x, 0.755, 0.06))], 3
        ),
        0.006,
        "rubber",
        segs=6,
    )
    m.tube(
        bc.curve([base + tilt @ Vector((x, 0.150, -0.07)), Vector((x, 0.640, 0.035)), Vector((x, 0.650, -0.03))], 3),
        0.024,
        "rubber",
        segs=10,
    )
m.box((0.0, 0.660, -0.115), (0.190, 0.130, 0.19), "plastic", soft=0.025)  # airbox
m.box((0.0, 0.585, -0.27), (0.150, 0.110, 0.11), "plastic", soft=0.012)  # battery's tray

# Exhaust: a header per cylinder, down, under and together; the silencer with its shield and tip.
for x in (0.052, -0.052):
    start = base + tilt @ Vector((x, 0.150, 0.070))
    pipe = [
        start,
        start + Vector((0, -0.012, 0.050)),
        (x, 0.440, 0.360),
        (x * 0.95, 0.290, 0.300),
        (x * 0.8, 0.222, 0.180),
    ]
    pipe += [(x * 0.35 - 0.02, 0.208, 0.020), (-0.055, 0.212, -0.080)]
    m.tube(bc.curve(pipe, 4), 0.0185, "heat", segs=10, whole=True)
    m.tube([start, start + Vector((0, -0.003, 0.010))], 0.030, "steel", segs=10)
m.tube(
    bc.curve([(-0.050, 0.212, -0.070), (-0.090, 0.215, -0.180), (-0.150, 0.245, -0.290)], 4), 0.027, "steel", segs=12
)
can = [Vector((-0.152, 0.248, -0.295)), Vector((-0.170, 0.300, -0.420)), Vector((-0.185, 0.385, -0.650))]
way = (can[2] - can[1]).normalized()
m.tube(
    [can[0], can[0].lerp(can[1], 0.55), can[1], can[2], can[2] + way * 0.014],
    [0.028, 0.050, 0.060, 0.056, 0.047],
    "steel",
    segs=18,
)
m.tube([can[2], can[2] + way * 0.045], 0.027, "black", segs=14)
for t in (0.12, 0.90):
    p = can[1].lerp(can[2], t)
    m.tube([p - way * 0.008, p + way * 0.008], 0.0625, "alloy", segs=18)
m.bar(
    can[1].lerp(can[2], 0.25) + Vector((-0.058, 0.012, 0)),
    can[1].lerp(can[2], 0.75) + Vector((-0.056, 0.012, 0)),
    0.008,
    0.062,
    "black",
    0.003,
)
m.tube([can[1].lerp(can[2], 0.9), Vector((-0.135, 0.470, -0.52))], 0.008, "black", segs=6)

# Final drive.
bc.chain(m, 0.064, (0.430, -0.075, 0.034), (R_R, AXLE_R, 0.096))
m.box((0.090, 0.430, -0.075), (0.050, 0.125, 0.125), "plastic", soft=0.030)  # sprocket's cover
m.bar((0.070, 0.480, -0.20), (0.070, R_R + 0.115, AXLE_R + 0.02), 0.030, 0.008, "plastic", 0.002)  # chain guard
m.guard((R_R, AXLE_R), R_R + 0.030, 0.075, 48, 112, "plastic", steps=8)  # hugger
bc.caliper(m, (-0.082, R_R + 0.075, AXLE_R + 0.055), -1, Matrix.Rotation(-0.9, 3, "X"))

# Tail: lamp, plate's hanger with its lamp and reflector, indicators.
m.loft([(-0.925, 0.046, 0.802, 0.836), (-0.885, 0.050, 0.796, 0.842)], "plastic", n=3.4, segs=14, steps=1)
m.box((0.0, 0.819, -0.938), (0.086, 0.028, 0.018), "TailLamp", soft=0.006, fill=True)
hang = [(0.0, 0.775, -0.80), (0.0, 0.700, -0.90), (0.0, 0.630, -0.955)]
for a, b in zip(hang, hang[1:], strict=False):
    m.bar(a, b, 0.070, 0.014, "plastic", 0.004)
m.box((0.0, 0.645, -0.970), (0.075, 0.022, 0.036), "plastic", soft=0.006)
m.box((0.0, 0.634, -0.975), (0.050, 0.006, 0.020), "HeadLamp", fill=True)
bc.plate(m, (0.0, 0.565, -0.985), math.radians(12))
m.box((0.0, 0.482, -0.972), (0.080, 0.036, 0.010), "TailLamp", soft=0.003, fill=True)  # 後部反射器
for s, mat in ((1, "IndicatorL"), (-1, "IndicatorR")):
    bc.indicator(m, (s * 0.030, 0.722, -0.880), (s * 0.150, 0.735, -0.890), mat)
m.obj("Body", layout=ROADSTER, skins=("Paint",), parent=root, angle=40)

# ---------------------------------------------------------------------------- steering (fork etc.)

STEER_M = Matrix.Translation(HEAD) @ Matrix.Rotation(-RAKE, 4, "X")
m = bc.Bike(12)
axle = Vector((0.0, R_F, AXLE_F))
reach = (0.905 - R_F) / UP.y
bc.fork(m, axle, UP, 0.095, reach, 0.165)
top = axle + UP * reach
bar_c = Vector((0.0, 0.970, top.z - 0.020))
GRIP = Vector((0.312, 0.985, bar_c.z - 0.045))
for s in (1, -1):
    m.tube([top + Vector((s * 0.040, 0, 0)), bar_c + Vector((s * 0.040, 0, 0))], 0.015, "alloy", segs=10)
    m.box(bar_c + Vector((s * 0.040, 0, 0)), (0.034, 0.038, 0.040), "alloy", soft=0.008)
bar = [
    Vector((s * x, y, bar_c.z + z))
    for s, x, y, z in ((-1, 0.37, 0.985, -0.053), (-1, 0.19, 0.984, -0.022), (-1, 0.09, 0.970, 0.0))
]
bar += [bar_c + Vector((0, 0, 0))] + [Vector((-p.x, p.y, p.z)) for p in reversed(bar)]
m.tube(bc.curve(bar, 3), 0.0112, "black", segs=10)
HEADLIGHT = Vector((0.0, 0.815, axis_z(0.815) + 0.165))
for s in (1, -1):
    root_ = bc.controls(m, (s * GRIP.x, GRIP.y, GRIP.z), s, 0.056, lean=-0.17)
    bc.mirror(m, root_, (s * 0.318, 1.130 - 0.105, root_.z + 0.045), s, size=(0.115, 0.066))
    # Cables: from the lever round the headlight into the frame.
    a = root_ + Vector((-s * 0.012, 0, 0.010))
    m.tube(
        bc.curve(
            [
                a,
                a + Vector((-s * 0.10, 0.010, 0.075)),
                Vector((s * 0.045, 0.875, top.z + 0.10)),
                Vector((s * 0.040, 0.760, top.z + 0.03)),
            ],
            5,
        ),
        0.0042,
        "rubber",
        segs=5,
    )
# The brake fluid's pot on the right lever.
m.lathe([(1.005, 0.017), (1.030, 0.018), (1.033, 0.015)], (-0.215, 0, bar_c.z - 0.005), "plastic", segs=14, axis="Y")
hose = [
    Vector((-0.20, 0.99, bar_c.z + 0.02)),
    Vector((-0.12, 0.86, top.z + 0.075)),
    Vector((-0.115, 0.62, AXLE_F - 0.10)),
]
hose += [Vector((-0.095, R_F + 0.12, AXLE_F - 0.125))]
m.tube(bc.curve(hose, 5), 0.0045, "rubber", segs=5)
# Headlight: a deep shell, a chrome ring, the domed lens with its picture.
c = HEADLIGHT
m.lathe(
    [(-0.120, 0.022), (-0.105, 0.050), (-0.070, 0.075), (-0.020, 0.086), (0.004, 0.087)], c, "black", segs=26, axis="Z"
)
m.lathe([(0.000, 0.089), (0.010, 0.089), (0.013, 0.081)], c, "steel", segs=26, axis="Z")
rings = []
for depth, r in ((0.012, 0.080), (0.022, 0.060), (0.027, 0.032), (0.028, 0.006)):
    rings.append(
        [
            m.bm.verts.new(c + Vector((r * math.cos(2 * math.pi * k / 26), r * math.sin(2 * math.pi * k / 26), depth)))
            for k in range(26)
        ]
    )
for a, b in zip(rings, [*rings[1:], None], strict=True):
    faces = [[a[k], a[(k + 1) % 26], b[(k + 1) % 26], b[k]] for k in range(26)] if b else [a]
    for ring in faces:
        uvs = [(0.5 + 0.48 * (v.co.x - c.x) / 0.080, 0.5 + 0.48 * (v.co.y - c.y) / 0.080) for v in ring]
        m.face(ring, "HeadLamp", uvs=uvs, smooth=True)
for s, mat in ((1, "IndicatorL"), (-1, "IndicatorR")):
    m.tube([c + Vector((s * 0.080, 0, -0.025)), (s * 0.095, c.y + 0.01, top.z + 0.055)], 0.007, "black", segs=6)
    bc.indicator(m, c + Vector((s * 0.080, -0.010, -0.040)), c + Vector((s * 0.165, -0.010, -0.040)), mat)
# Clock: a round dial behind a small screen.
face = Vector((0.0, 0.955, c.z - 0.075))
rot = Matrix.Rotation(-0.75, 3, "X")
m.box(face, (0.150, 0.088, 0.034), "plastic", rot=rot, soft=0.014)
m.box(face + rot @ Vector((0, 0, -0.016)), (0.128, 0.066, 0.006), "black", rot=rot, soft=0.003)
m.loft(
    [(c.z - 0.060, 0.090, 0.885, 1.000), (c.z - 0.020, 0.075, 0.880, 0.965), (c.z + 0.005, 0.045, 0.880, 0.925)],
    "Paint",
    n=2.4,
    segs=18,
    steps=2,
)
m.guard((R_F, AXLE_F), R_F + 0.026, 0.068, 18, 148, "Paint")
for s in (1, -1):
    m.bar(
        (s * 0.066, R_F + 0.235, AXLE_F - 0.075),
        (s * 0.090, R_F + 0.090, AXLE_F - 0.055),
        0.006,
        0.050,
        "plastic",
        0.002,
    )
bc.caliper(m, (-0.080, R_F + 0.080, AXLE_F - 0.105), -1, Matrix.Rotation(0.65, 3, "X"))
steer = m.obj("Steer", matrix=STEER_M, layout=ROADSTER, skins=("Paint",), angle=40)
steer.parent = root

front = bc.wheel("WheelFront", R_F, W_F, 0.145, (-1,), 13)
front.parent = steer
front.matrix_local = STEER_M.inverted() @ Matrix.Translation(axle)
rear = bc.wheel("WheelRear", R_R, W_R, 0.105, (-1,), 14, sprocket=0.100)
rear.parent = root
rear.location = (0.0, R_R, AXLE_R)

# ---------------------------------------------------------------------------- rider

SOLE = math.radians(7)
PEG = Vector((0.205, 0.346, -0.160))
seat = riding.Seat(
    hips=Vector((0.0, 0.868, -0.205)),
    pelvis=math.radians(8),
    chest=math.radians(33),
    wrist={s: Vector((s * (GRIP.x - 0.012), GRIP.y + 0.042, GRIP.z - 0.078)) for s in (1, -1)},
    ankle={s: Vector((s * PEG.x, PEG.y + 0.098, PEG.z - 0.075)) for s in (1, -1)},
    elbow={s: Vector((s * 0.75, -0.55, -0.35)) for s in (1, -1)},
    knee={s: Vector((s * 0.12, 0.8, 0.6)) for s in (1, -1)},
    head=math.radians(6),
    sole=SOLE,
    toe_out=math.radians(5),
)
JACKET, PANTS, GEAR, HELMET, VISOR = range(5)
people = skin.Body()
skin.add_upper(people, fig.RIDING, JACKET, thick=1.12, end=0.47)  # the sleeve ends inside the glove
y, w, f, b, cz = fig.RIDING[-1]
collar = [
    fig.trunk_ring((y - 0.012 + h, w + g, f + g, b + g, cz)) for h, g in ((0, 0.004), (0.040, 0.0), (0.030, -0.010))
]
before = set(people.bm.verts)
people.skin(collar, lambda i, k: (0.52, 0.985), JACKET)
neck = [fig.limb_ring(0, at_y, -0.012, 0.058, 0.060, 14) for at_y in (1.44, 1.50, 1.58)]
people.skin(neck, lambda i, k: (0.2, 0.5), GEAR, end=True)  # a neck warmer up into the helmet
people.bind_new(before, skin.SHOULDER, 0.0)
skin.add_legs(people, PANTS, full=0.008)
for side in (1, -1):
    old = set(people.bm.faces)
    skin.add_shoe(people, side, GEAR)
    skin.add_gauntlet(people, side, GEAR, (0.2, 0.5), 1.10)
    for face_ in people.bm.faces:
        if face_ not in old:
            for loop in face_.loops:
                loop[people.uv].uv.x = (
                    0.52 + 0.46 * (loop[people.uv].uv.x % 1.0001) if loop[people.uv].uv.y != 0.5 else 0.2
                )
seat.pose(people)
for side in (1, -1):
    riding.add_fist(people, side, Vector((side * GRIP.x, GRIP.y, GRIP.z)), seat.wrist[side], GEAR, (0.2, 0.5))

# Full-face helmet, built standing round the head (figure.py) and then set on the neck.
helmet = fig.Part()
HC = Vector((0.0, 1.652, 0.004))
VISOR_HALF, VISOR_LOW, VISOR_HIGH = math.radians(66), -0.030, 0.052


def shell_at(turn, y, grow=0.0):
    """A point of the shell: turn from the front, y from its middle."""
    v = y / 0.146
    r = math.sqrt(max(0.0, 1 - min(1.0, abs(v)) ** 2.3))
    ahead = max(0.0, math.cos(turn))
    behind = max(0.0, -math.cos(turn))
    x = 0.128 * r * math.sin(turn)
    z = (0.150 if ahead else 0.158) * r * math.cos(turn)
    # The chin bar stands out ahead and holds its width; the back runs out over the neck.
    chin = fig.smooth(0.0, -0.075, y) * ahead**2
    z += 0.034 * chin
    if y < -0.03:
        low = fig.smooth(-0.03, -0.12, y)
        x *= 1 + 0.12 * low
        z *= 1 + 0.10 * low * (ahead**2) + 0.02 * low * behind
    z -= 0.016 * behind**3 * fig.bump(y, 0.045, 0.035)  # a lip for the wind
    n = Vector((x / 0.128**2, max(-0.2, y) / 0.146**2 * 0.9, z / 0.155**2))
    n = n.normalized() if n.length > 1e-6 else Vector((0, 1, 0))
    return tuple(HC + Vector((x, y, z)) + n * grow)


AROUND = 40
levels = [-0.118, -0.108, -0.085, -0.055, VISOR_LOW, -0.005, 0.022, VISOR_HIGH, 0.075, 0.098, 0.118, 0.133, 0.143]
grid = [[shell_at(2 * math.pi * i / AROUND, y) for i in range(AROUND)] for y in levels]


def shell_uv(i, k):
    # u 0.5 in front: the ring starts there, so it runs 0.5 … 1.5 and wraps.
    return 0.5 + i / AROUND, (levels[k] + 0.125) / 0.271


helmet.skin(grid, shell_uv, HELMET, end=True, tip=tuple(HC + Vector((0, 0.146, 0))))
# The rim rolled in to a dark lining.
rim = [shell_at(2 * math.pi * i / AROUND, levels[0]) for i in range(AROUND)]
inner = [tuple(HC + (Vector(p) - HC) @ Matrix.Diagonal((0.80, 1.0, 0.80)) + Vector((0, 0.012, 0))) for p in rim]
deep = [tuple(Vector(p) + Vector((0, 0.06, 0))) for p in inner]
helmet.skin([deep, inner, rim], lambda i, k: (0.2, 0.5), GEAR, start=True)
# The visor: a shell of its own, proud of the helmet, its edges closed.
STEPS = 16
turns = [-VISOR_HALF + 2 * VISOR_HALF * i / STEPS for i in range(STEPS + 1)]
heights = [VISOR_LOW - 0.006, -0.008, 0.022, VISOR_HIGH + 0.004]
front_ = [[shell_at(t, y, 0.0045) for t in turns] for y in heights]
helmet.skin(front_, lambda i, k: (0.5, 0.5), VISOR, closed=False)
edge = [front_[0], [shell_at(t, heights[0], -0.002) for t in turns]]
helmet.skin(edge[::-1], lambda i, k: (0.5, 0.5), VISOR, closed=False)
edge = [front_[-1], [shell_at(t, heights[-1], -0.002) for t in turns]]
helmet.skin(edge, lambda i, k: (0.5, 0.5), VISOR, closed=False)


def disc_at(turn, y, r, mat, wide=1.0, proud=0.010):
    p, q = Vector(shell_at(turn, y)), Vector(shell_at(turn, y, 0.010))
    n = (q - p).normalized()
    side_ = n.cross(Vector((0, 1, 0))).normalized()
    up_ = side_.cross(n)
    rings_ = [
        [
            tuple(p + n * d + (side_ * wide * math.cos(a) + up_ * math.sin(a)) * r * g)
            for a in (2 * math.pi * k / 12 for k in range(12))
        ]
        for d, g in ((0.0, 1.0), (0.8 * proud, 0.95), (proud, 0.75))
    ]
    helmet.skin([ring[::-1] for ring in rings_], lambda i, k: (0.2, 0.5), mat, end=True)


for t in (-1, 1):  # the visor's pivots, the vents over the brow
    disc_at(t * VISOR_HALF * 1.04, 0.012, 0.024, GEAR)
    disc_at(t * 0.34, 0.100, 0.0055, GEAR, wide=3.2, proud=0.004)
disc_at(0.0, -0.082, 0.008, GEAR, wide=3.4, proud=0.003)
hc_mats = [hc.MAT[n] for n in ("RiderJacket", "RiderPants", "RiderGear", "Helmet", "Visor")]
helmet_ob = helmet.finish("HelmetParts", hc_mats)
seat.pose_head(helmet_ob)
rider = riding.finish(people, "Rider", hc_mats)
with bpy.context.temp_override(active_object=rider, selected_editable_objects=[rider, helmet_ob]):
    bpy.ops.object.join()
rider.parent = root

root["length"] = LENGTH
root["width"] = WIDTH
root["height"] = HEIGHT
root["wheelbase"] = round(AXLE_F - AXLE_R, 4)
root["frontAxleZ"] = AXLE_F
root["rearAxleZ"] = AXLE_R
root["wheelRadiusFront"] = R_F
root["wheelRadiusRear"] = R_R
root["steerAxisTilt"] = RAKE  # Steer's local +Y leans back by this much from vertical
root["seatHeight"] = SEAT_Y

hc.export(OUT)
