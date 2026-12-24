# 大型路線バス（ノンステップ、都市型 前乗り中降り）for TOKYO OPEN DRIVE.
#
#   nix develop .#blender -c blender --background --factory-startup \
#     --python scripts/blender/bus.py -- public/models/bus.glb
#
# Game coordinates (+Y up, nose toward +Z, ground at y = 0, the bus's left = +X, the kerb side in
# Japan), exported with export_yup=False. 10.50 × 2.49 × 3.10 m, wheelbase 5.30 m (front axle
# z = +2.80, rear axle z = −2.50), 275/70R22.5 tyres; the figures sit inside the public data of
# Japanese 10.4–10.7 m low-floor city buses (see knowledge/large-vehicles-blender.md).
#
# Nodes under the root "Bus" (whose extras carry the dimensions and axle positions):
#   Body                      everything static, one mesh (one draw call per material)
#   WheelFL/FR/RL/RR          origin at the hub, axle along X (spin about local X); the rear ones
#                             are dual tyres. FL/RL are on the left (+X).
#   DoorFrontA/DoorFrontB     the two leaves of the front door (左側), origin on the hinge line;
#                             open = rotate about Y by extras.openAngle (folding inward)
#   DoorMiddle                the middle door leaf; open = translate by extras.openOffset (slides
#                             rearward behind the body side)
# Lamp materials keep car.glb's names (HeadLamp, TailLamp, IndicatorL/R, Reverse) plus MarkerLamp
# (amber side markers); Dest is the LED destination display (emissive texture).
# Displays, stickers and the plate: assets/bus/textures (scripts/textures/bus_textures.py); the skin with
# its livery, dirt and glass: scripts/textures/heavy_wear.py. Its parts: heavy_common.py.
import os
import sys

import bmesh
import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import heavy_common as hc
from heavy_common import (
    CAR,
    HEAVY,
    ROOT,
    Mesh,
    arch,
    atlas,
    cut_end,
    cut_side,
    lamp,
    material,
    oblong,
    plan,
    quad,
    side_quad,
)
from vehicle_layout import CITY_BUS as LAYOUT

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
OUT = os.path.abspath(ARGS[0]) if ARGS else os.path.join(ROOT, "public", "models", "bus.glb")
TEX = os.path.join(ROOT, "assets", "bus", "textures")

LENGTH, WIDTH, HEIGHT = 10.50, 2.49, 3.10
FRONT, REAR = LENGTH / 2, -LENGTH / 2
HW = WIDTH / 2
ROOF = 2.98  # body roof; the air-conditioner pod brings the total to HEIGHT
AXLE_F, AXLE_R = 2.80, -2.50
WHEEL_R = 0.478  # 275/70R22.5
TYRE_W = 0.275
RIM_R = 0.29
TRACK_F, TRACK_R = 2.06, 1.82
DUAL = 0.32  # centre-to-centre of the rear twin tyres
ARCH_R = 0.56
DOOR_F = (4.90, 3.95)  # front door opening, z from → to (left side)
DOOR_M = (0.55, -0.55)  # middle door opening
DOOR_BOTTOM, DOOR_HEAD = 0.30, 2.30
SILL, WIN_HEAD, RAIL = 1.28, 2.50, 2.74
SCREEN_BOTTOM = 1.10
WIN_REAR = -4.80  # last side window ends here

# Atlas boxes (pixels, top-left origin) shared with scripts/textures/bus_textures.py.
DEST_TEX = (1024, 256)
DEST = {"front": (0, 0, 1024, 160), "side": (0, 160, 512, 256), "rear": (512, 160, 896, 256)}
DECAL_TEX = (256, 128)
DECALS = {"entry": (0, 0, 128, 64), "exit": (128, 0, 256, 64), "oneman": (0, 64, 256, 128)}

hc.start()
SKIN, ROUGH = os.path.join(HEAVY, "bus_skin.jpg"), os.path.join(HEAVY, "bus_rough.jpg")
material("Paint", metallic=0.1, roughness=0.6, tex=SKIN, rough=ROUGH)
hc.common_materials("bus", "wheel_bus.jpg")
material("Interior", 0xB9BEC4, roughness=0.85, tex=os.path.join(CAR, "plastic.jpg"), tile=0.5)  # door wells
material("Decal", roughness=0.4, tex=os.path.join(TEX, "bus_decals.png"), clip=True)
material("Dest", roughness=0.3, tex=os.path.join(TEX, "bus_dest.png"), emissive=True)
material("Plate", roughness=0.45, tex=os.path.join(TEX, "bus_plate.png"), clip=True)
material("Louvre", roughness=0.7, tex=os.path.join(HEAVY, "louvre.jpg"))
SKINS = ("Paint", "Glass")

body = Mesh()
NOSE, TAIL = FRONT - 0.02, REAR + 0.03


def front_z(y):
    """The middle of the nose: upright to the screen's foot, leaning back above it."""
    return NOSE - 0.17 * max(0.0, (y - 0.95) / (ROOF - 0.95)) ** 1.4


def rear_z(y):
    return TAIL + 0.07 * max(0.0, (y - 1.9) / (ROOF - 1.9)) ** 1.5


def body_plan(y, inset=0.0):
    foot = 0.035 * max(0.0, (0.34 - y) / 0.10)
    return plan(front_z(y) - inset, rear_z(y) + inset, HW - foot - inset, bow=0.10, nose=0.20, tail=0.11, bow_rear=0.05)


BOTTOM = 0.25
shoulder = 0.22
levels = [(y, body_plan(y)) for y in (BOTTOM, 0.34, 0.60, 0.95, 1.30, 1.75, 2.20, 2.50, ROOF - shoulder)]
levels += [(y, body_plan(y, d)) for y, d in hc.rounded([], ROOF, shoulder, 6)]
hc.stack(body, levels, "Paint")


def inside(name):
    """Opens a shape cut into the skin."""
    k = body.slot(name)
    bmesh.ops.delete(body.bm, geom=[f for f in body.bm.faces if f.material_index == k], context="FACES")


# ---- doors first: they open the wall that the windows are cut into
for z0, z1 in (DOOR_F, DOOR_M):
    cut_side(body, 1, HW, [(z1, DOOR_BOTTOM), (z0, DOOR_BOTTOM), (z0, DOOR_HEAD), (z1, DOOR_HEAD)], "Dest", "Paint")
inside("Dest")
for z in (AXLE_F, AXLE_R):
    arch(body, HW, z, WHEEL_R, ARCH_R, BOTTOM, "Paint", inner=0.66)

# ---- glazing: one band to look at, each pane set in black rubber
PANES = {
    1: ((3.86, 2.32), (2.24, 0.66), (-0.66, -2.02), (-2.10, -3.42), (-3.50, -4.78)),
    -1: (
        *((4.74, 3.96), (3.88, 2.32), (2.24, 1.34), (1.26, -0.02)),
        *((-0.10, -1.36), (-1.44, -2.72), (-2.80, -3.76), (-3.84, -4.78)),
    ),
}
for side, panes in PANES.items():
    for z0, z1 in panes:
        cut_side(body, side, HW, oblong(z1, z0, SILL, WIN_HEAD, 0.05, 3), "Glass", "Paint", lip="Trim", depth=0.008)
        if z0 - z1 > 1.0:  # the sliding pane's rail
            body.box((side * (HW - 0.002), 2.12, (z0 + z1) / 2), (0.012, 0.025, z0 - z1 - 0.06), "Trim")
screen = [(-1.13, SCREEN_BOTTOM), (1.13, SCREEN_BOTTOM), (1.13, 2.80), (1.02, 2.88), (-1.02, 2.88), (-1.13, 2.80)]
cut_end(body, 1, NOSE, screen, "Glass", "Paint", lip="Trim", depth=0.008)
cut_end(body, 1, NOSE, [(-1.13, 2.50), (1.13, 2.50), (1.13, 2.89), (-1.13, 2.89)], "Trim", "Glass")
cut_end(body, -1, TAIL, oblong(-0.92, 0.92, 2.00, 2.60, 0.07, 3), "Glass", "Paint", lip="Trim", depth=0.008)

# ---- nose: display, lamps, plate, wipers, ワンマン sign, mirrors
FACE = NOSE
quad(body, 1, -0.875, 0.875, 2.555, 2.825, front_z(2.66) + 0.012, "Dest", atlas(DEST["front"], DEST_TEX))
body.box((0.0, 2.69, front_z(2.66) - 0.035), (1.80, 0.32, 0.08), "Trim", soft=0.01)
for s in (1, -1):
    turn = "IndicatorL" if s > 0 else "IndicatorR"
    eye = [(0.56, 0.60), (0.98, 0.58), (1.02, 0.80), (0.60, 0.77)]
    cut_end(body, 1, FACE, eye, "HeadLamp", "Paint", lip="Trim", depth=0.012, whole=True, side=s)
    cut_end(body, 1, FACE, oblong(1.045, 1.15, 0.60, 0.79, 0.02, 2), turn, "Paint", lip="Trim", whole=True, side=s)
    lamp(body, (s * 0.86, 0.40, FACE - 0.045), (0.17, 0.06, 0.03), "MarkerLamp")
    lamp(body, (s * 0.90, 2.93, front_z(2.93) - 0.07), (0.10, 0.03, 0.03), "HeadLamp")  # upper clearance lamps
cut_end(body, 1, FACE, oblong(-0.50, 0.50, 0.66, 0.76, 0.03, 2), "Louvre", "Paint", lip="Trim", depth=0.015, whole=True)
quad(body, 1, -0.22, 0.22, 0.31, 0.53, FACE + 0.018, "Plate")
body.box((0.0, 0.42, FACE + 0.002), (0.47, 0.25, 0.026), "Trim", soft=0.006)
for x0, x1 in ((0.03, 0.92), (-0.95, -0.08)):
    y = SCREEN_BOTTOM + 0.07
    body.tube([(x0, SCREEN_BOTTOM - 0.03, FACE + 0.02), (x0 * 0.45 + x1 * 0.55, y, FACE + 0.03)], 0.011, "Trim", 5)
    body.beam((x0 + 0.10, y - 0.01, FACE + 0.012), (x1, y + 0.02, FACE + 0.02 - 0.07 * x1 * x1), 0.018, "Trim")
quad(body, 1, 0.55, 0.80, 1.18, 1.305, front_z(1.25) - 0.02, "Decal", atlas(DECALS["oneman"], DECAL_TEX))
for s in (1, -1):  # mirrors on arms that reach forward and down from the roof's corners
    arm = [
        (s * 1.06, 2.84, FRONT - 0.30),
        (s * 1.22, 2.90, FRONT + 0.02),
        (s * 1.33, 2.78, FRONT + 0.27),
        (s * 1.36, 2.40, FRONT + 0.33),
    ]
    body.tube(arm, 0.020, "Trim", 8)
    hc.mirror(body, (s * 1.36, 2.12, FRONT + 0.33), (0.21, 0.42, 0.10), s)
body.lathe(
    [(-0.06, 0.05), (-0.01, 0.105), (0.02, 0.10), (0.04, 0.05)], (0.92, 2.45, FRONT + 0.14), "Trim", segs=14, axis="Y"
)
body.tube([(0.92, 2.49, FRONT + 0.14), (0.96, 2.72, FRONT - 0.02)], 0.011, "Trim", 6)

# ---- tail: display, louvre, lamps, plate, bumper, exhaust
quad(body, -1, 0.45, -0.45, 2.32, 2.54, rear_z(2.43) - 0.012, "Dest", atlas(DEST["rear"], DEST_TEX))
body.box((0.0, 2.43, rear_z(2.43) + 0.02), (0.94, 0.25, 0.05), "Trim", soft=0.008)
cut_end(body, -1, TAIL, oblong(-0.78, 0.78, 1.34, 1.78, 0.03, 2), "Louvre", "Paint", lip="Trim", depth=0.02, whole=True)
body.box((0.0, 0.47, TAIL + 0.0), (2.18, 0.20, 0.12), "Trim", soft=0.04)
quad(body, -1, 0.22, -0.22, 0.64, 0.86, TAIL - 0.016, "Plate")
body.box((0.0, 0.75, TAIL + 0.002), (0.47, 0.25, 0.028), "Trim", soft=0.006)
lamp(body, (0.0, 0.90, TAIL - 0.006), (0.20, 0.03, 0.03), "HeadLamp")
lamp(body, (0.0, 2.69, rear_z(2.69) - 0.0), (0.40, 0.045, 0.03), "TailLamp")
for s in (1, -1):
    x = s * (HW - 0.215)
    zz = TAIL + 0.035
    body.box((x, 0.99, zz + 0.012), (0.20, 0.62, 0.05), "Trim", soft=0.02)
    for y, r, mat in (
        (1.20, 0.072, "IndicatorL" if s > 0 else "IndicatorR"),
        (1.03, 0.082, "TailLamp"),
        (0.86, 0.066, "Reverse"),
        (0.735, 0.045, "TailLamp"),
    ):
        body.lathe([(-0.030, r * 0.85), (-0.018, r), (0.0, r)], (x, y, zz), mat, segs=16, axis="Z")
    lamp(body, (s * 0.90, 2.90, rear_z(2.90) + 0.06), (0.10, 0.035, 0.03), "TailLamp")
    body.tube(
        [
            (s * 0.78, 1.90, TAIL + 0.03),
            (s * 0.78, 1.88, TAIL - 0.03),
            (s * 0.62, 1.88, TAIL - 0.03),
            (s * 0.62, 1.90, TAIL + 0.02),
        ],
        0.012,
        "Steel",
        6,
    )
body.lathe([(-0.06, 0.055), (0.10, 0.055)], (0.75, 0.32, TAIL + 0.05), "Chassis", segs=12, axis="Z")

# ---- sides: lamps, display, sticker; the rubbing strip; the driver's window handle
for side in (1, -1):
    for z in (1.55, -1.55, -3.95):
        lamp(body, (side * (HW + 0.0), 0.42, z), (0.02, 0.045, 0.10), "MarkerLamp", facing="x")
    lamp(
        body,
        (side * (HW + 0.002), 0.98, 3.64),
        (0.028, 0.06, 0.14),
        "IndicatorL" if side > 0 else "IndicatorR",
        facing="x",
    )
    for z0, z1 in ((2.05, 0.60), (-0.62, -1.85), (-3.15, -5.0)):
        body.box((side * (HW + 0.003), 0.335, (z0 + z1) / 2), (0.018, 0.035, abs(z0 - z1)), "Trim", soft=0.006)
side_quad(body, 1, HW - 0.004, 3.40, 2.42, 2.22, 2.42, "Dest", atlas(DEST["side"], DEST_TEX))

# ---- door wells (seen through an open door)
for z0, z1, depth in ((DOOR_F[0], DOOR_F[1], 0.75), (DOOR_M[0], DOOR_M[1], 0.65)):
    xi, xo = HW - depth, HW - 0.02
    y0, y1 = 0.33, DOOR_HEAD
    body.face([(xo, y0, z0), (xo, y0, z1), (xi, y0, z1), (xi, y0, z0)], "Interior", facing=(0, 1, 0))  # step
    body.face([(xi, y0, z0), (xi, y0, z1), (xi, y1, z1), (xi, y1, z0)], "Interior", facing=(1, 0, 0))  # back
    body.face([(xo, y1, z0), (xi, y1, z0), (xi, y1, z1), (xo, y1, z1)], "Interior", facing=(0, -1, 0))
    body.face([(xo, y0, z0), (xi, y0, z0), (xi, y1, z0), (xo, y1, z0)], "Interior", facing=(0, 0, -1))
    body.face([(xo, y0, z1), (xi, y0, z1), (xi, y1, z1), (xo, y1, z1)], "Interior", facing=(0, 0, 1))
    body.box((HW - 0.035, 0.325, (z0 + z1) / 2), (0.05, 0.02, z0 - z1), "MarkerLamp")  # the step's yellow edge
    for z in (z0 - 0.06, z1 + 0.06):  # grab rails
        body.tube([(xo - 0.10, 0.75, z), (xo - 0.10, 2.0, z)], 0.016, "MarkerLamp", 8)

# ---- roof: the air conditioner's pod with its grilles, escape hatch, ventilators
body.box((0.0, ROOF + 0.045, 0.55), (1.90, 0.15, 2.70), "Paint", soft=0.05)
for s in (1, -1):
    for z in (1.25, 0.55, -0.15):
        body.box((s * 0.55, ROOF + 0.118, z), (0.55, 0.012, 0.50), "Chassis")
body.box((0.0, ROOF + 0.015, -2.60), (0.70, 0.06, 0.70), "Trim", soft=0.02)
for z in (3.4, -4.1):
    body.box((0.0, ROOF + 0.02, z), (0.46, 0.08, 0.42), "Paint", soft=0.03)

bus = bpy.data.objects.new("Bus", None)
bpy.context.scene.collection.objects.link(bus)
body.obj("Body", LAYOUT, SKINS, bus)


# ---------------------------------------------------------------------------- doors


def door_leaf(name, z_from, z_to, x_out, origin, sticker=None, glass0=0.62):
    """One leaf: a slim frame round tall glass, over a kick panel that carries its piece of the livery.
    Built in place, origin at `origin` (the hinge or reference point)."""
    m = Mesh()
    za, zb = max(z_from, z_to) - 0.008, min(z_from, z_to) + 0.008
    t, zc = 0.034, (za + zb) / 2
    x = x_out - t / 2
    top = DOOR_HEAD - 0.012
    low = DOOR_BOTTOM + 0.025
    m.box((x, (low + glass0) / 2, zc), (t, glass0 - low, za - zb), "Paint", soft=0.006)
    m.box((x, top - 0.035, zc), (t, 0.07, za - zb), "Paint", soft=0.006)
    for zz in (za - 0.024, zb + 0.024):
        m.box((x, (glass0 + top) / 2, zz), (t, top - glass0, 0.048), "Paint", soft=0.006)
    m.box((x, (glass0 + top - 0.07) / 2, zc), (t * 0.4, top - 0.07 - glass0, za - zb - 0.09), "Glass")
    for zz in (za - 0.004, zb + 0.004):  # rubber where the leaves meet
        m.box((x, (low + top) / 2, zz), (t * 0.7, top - low, 0.012), "Trim")
    m.tube(
        [
            (x + 0.012, 0.95, zb + 0.05),
            (x + 0.035, 1.0, zb + 0.05),
            (x + 0.035, 1.55, zb + 0.05),
            (x + 0.012, 1.60, zb + 0.05),
        ],
        0.009,
        "Steel",
        6,
    )
    if sticker:
        side_quad(
            m, 1, x + t * 0.2 + 0.003, zc + 0.10, zc - 0.10, 1.75, 1.85, "Decal", atlas(DECALS[sticker], DECAL_TEX)
        )
    return m.obj(name, LAYOUT, SKINS, bus, origin=origin)


mid_f = (DOOR_F[0] + DOOR_F[1]) / 2
leaf_a = door_leaf("DoorFrontA", DOOR_F[0], mid_f, HW - 0.004, (HW - 0.02, DOOR_BOTTOM, DOOR_F[0]))
leaf_b = door_leaf("DoorFrontB", mid_f, DOOR_F[1], HW - 0.004, (HW - 0.02, DOOR_BOTTOM, DOOR_F[1]), "entry")
leaf_m = door_leaf("DoorMiddle", DOOR_M[0], DOOR_M[1], HW - 0.035, (HW - 0.05, DOOR_BOTTOM, DOOR_M[0]), "exit")
# Opening: the front leaves fold inward about their hinges, the middle leaf slides rearward.
leaf_a["openAngle"] = 1.40
leaf_b["openAngle"] = -1.40
leaf_m["openOffset"] = [0.0, 0.0, -(DOOR_M[0] - DOOR_M[1]) - 0.02]

# ---------------------------------------------------------------------------- wheels

tyre = {"radius": WHEEL_R, "rim": RIM_R, "width": TYRE_W}
hc.wheel("WheelFL", (TRACK_F / 2, WHEEL_R, AXLE_F), 1, bus, **tyre)
hc.wheel("WheelFR", (-TRACK_F / 2, WHEEL_R, AXLE_F), -1, bus, **tyre)
hc.wheel("WheelRL", (TRACK_R / 2, WHEEL_R, AXLE_R), 1, bus, dual=DUAL, **tyre)
hc.wheel("WheelRR", (-TRACK_R / 2, WHEEL_R, AXLE_R), -1, bus, dual=DUAL, **tyre)

bus["length"] = LENGTH
bus["width"] = WIDTH
bus["height"] = HEIGHT
bus["wheelbase"] = round(AXLE_F - AXLE_R, 4)
bus["frontAxleZ"] = AXLE_F
bus["rearAxleZ"] = AXLE_R
bus["wheelRadius"] = WHEEL_R
bus["trackFront"] = TRACK_F
bus["trackRear"] = TRACK_R

hc.export(OUT)
