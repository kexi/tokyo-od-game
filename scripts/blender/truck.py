# Trucks for TOKYO OPEN DRIVE: a 10t-class 3-axle aluminium wing van (大型, 後2軸) and an 8t
# 増トン flatbed (平ボディ, 低床). One variant per run:
#
#   nix develop .#blender -c blender --background --factory-startup \
#     --python scripts/blender/truck.py -- 10t public/models/truck10t.glb
#   nix develop .#blender -c blender --background --factory-startup \
#     --python scripts/blender/truck.py -- 8t public/models/truck8t.glb
#
# Game coordinates (+Y up, nose toward +Z, ground at y = 0, the truck's left = +X), exported with
# export_yup=False; the origin is the middle of the overall length. Sizes follow public figures
# (knowledge/large-vehicles-blender.md): the 10t-class van is 11.98 × 2.49 × 3.79 m (within the
# 12 m / 2.5 m / 3.8 m limits) with 275/80R22.5 tyres; the 8t flatbed is 8.81 × 2.49 × 2.78 m with
# a 6.5 m deck 0.93 m off the ground and 225/80R17.5 tyres. Both carry green 事業用 plates,
# 最大積載量 on the cab doors and on the rear (保安基準 第18条第8項 requires the rear) and the
# 大型後部反射器 (第38条の2: freight vehicles of 7 t GVW or more).
#
# Nodes under the root ("Truck10t" / "Truck8t", extras = dimensions, axles, weights):
#   Body                       everything static, one mesh
#   WheelFL/FR                 steered front wheels, origin at the hub, axle along X
#   WheelR1L/R1R/R2L/R2R       (10t) twin tyres on the two rear axles
#   WheelRL/RR                 (8t) twin tyres on the rear axle
# What the parts are built of: heavy_common.py. Their worn pictures: scripts/textures/heavy_wear.py.
# Lamp materials keep car.glb's names (HeadLamp, TailLamp, IndicatorL/R, Reverse) plus MarkerLamp.
# Paint is the cab colour (clone it to recolour). Lettering and plates: assets/truck/textures.
import math
import os
import sys

import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import heavy_common as hc  # noqa: E402
from heavy_common import (  # noqa: E402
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
)
from vehicle_layout import FLATBED, WING_VAN  # noqa: E402

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
VARIANT = ARGS[0] if ARGS else "10t"
OUT = os.path.abspath(ARGS[1]) if len(ARGS) > 1 else os.path.join(ROOT, "public", "models", f"truck{VARIANT}.glb")
TEX = os.path.join(ROOT, "assets", "truck", "textures")

SPECS = {
    "10t": {
        "name": "Truck10t",
        "length": 11.98,
        "width": 2.49,
        "height": 3.79,
        "paint": 0xF2F2EF,
        "cab_len": 2.10,
        "cab_w": 2.49,
        "cab_bottom": 0.92,
        "screen_bottom": 1.86,
        "sill": 2.02,
        "head": 2.80,
        "rail": 2.92,
        "roof": 3.08,
        "front_overhang": 1.42,
        # Catalogue wheelbase 7,125 mm read as 5,815 (front → first rear) + 1,310 (rear pair).
        "rear_axles": [5.815, 7.125],
        "wheel_r": 0.506,  # 275/80R22.5
        "tyre_w": 0.276,
        "rim_r": 0.286,
        "track_f": 2.06,
        "track_r": 1.835,
        "dual": 0.33,
        "arch_r": 0.58,
        "door": (0.36, 1.46),  # behind the front face
        "body": "wing",
        "floor": 1.12,  # underside of the wing body
        "frame": (0.78, 1.02),
        "payload": 13500,
        "gvw": 24950,
        "load": "load10",
        "grille": "grille10",
        "plate": "10t",
        "bumper": (0.42, 0.90),
    },
    "8t": {
        "name": "Truck8t",
        "length": 8.81,
        "width": 2.49,
        "height": 2.78,
        "paint": 0xA9C4DC,
        "cab_len": 1.95,
        "cab_w": 2.30,
        "cab_bottom": 0.76,
        "screen_bottom": 1.55,
        "sill": 1.70,
        "head": 2.50,
        "rail": 2.62,
        "roof": 2.78,
        "front_overhang": 1.15,
        "rear_axles": [5.50],
        "wheel_r": 0.402,  # 225/80R17.5: the low deck (930 mm) leaves no room for 19.5-inch tyres
        "tyre_w": 0.226,
        "rim_r": 0.222,
        "track_f": 1.92,
        "track_r": 1.74,
        "dual": 0.29,
        "arch_r": 0.47,
        "door": (0.36, 1.32),
        "body": "flat",
        "deck": 0.93,  # deck surface (床面地上高)
        "gate_h": 0.45,
        "frame": (0.52, 0.78),
        "payload": 8200,
        "gvw": 14150,
        "load": "load8",
        "grille": "grille8",
        "plate": "8t",
        "bumper": (0.36, 0.76),
    },
}
SP = SPECS[VARIANT]
LENGTH, WIDTH, HEIGHT = SP["length"], SP["width"], SP["height"]
FRONT, REAR = LENGTH / 2, -LENGTH / 2
HW = WIDTH / 2
CAB_HW = SP["cab_w"] / 2
CAB_BACK = FRONT - SP["cab_len"]
AXLE_F = round(FRONT - SP["front_overhang"], 4)
REAR_AXLES = [round(AXLE_F - d, 4) for d in SP["rear_axles"]]
PIVOT_Z = round(sum(REAR_AXLES) / len(REAR_AXLES), 4)  # turning centre of a tandem: midway between the axles
WHEEL_R = SP["wheel_r"]
ARCH_R = SP["arch_r"]
LAYOUT = WING_VAN if VARIANT == "10t" else FLATBED

DECAL_TEX = (1024, 256)
DECALS = {"load10": (0, 0, 512, 96), "load8": (0, 96, 512, 192), "reflector": (512, 0, 1024, 128)}
PLATE_TEX = (512, 512)
PLATES = {"10t": (0, 0, 512, 256), "8t": (0, 256, 512, 512)}
WING = SP["body"] == "wing"

hc.start()
NAME = f"truck{VARIANT}"
SKIN, ROUGH = os.path.join(HEAVY, f"{NAME}_skin.jpg"), os.path.join(HEAVY, f"{NAME}_rough.jpg")
hc.common_materials(NAME, "wheel_truck.jpg")
material("Paint", SP["paint"], metallic=0.15, roughness=0.6, tex=SKIN, rough=ROUGH)
material("Box", metallic=0.45, roughness=0.75, tex=SKIN, rough=ROUGH)
material("Aluminium", metallic=0.45, roughness=0.75, tex=SKIN, rough=ROUGH)
material("Deck", roughness=0.85, tex=os.path.join(HEAVY, "deck.jpg"), tile=1.2)
material("Grille", roughness=0.5, metallic=0.3, tex=os.path.join(HEAVY, f"{SP['grille']}.jpg"))
material("Decal", roughness=0.4, tex=os.path.join(TEX, "truck_decals.png"), clip=True)
material("Plate", roughness=0.45, tex=os.path.join(TEX, "truck_plates.png"), clip=True)
material("Mesh", roughness=0.6, tex=os.path.join(CAR, "mesh.jpg"), tile=0.5)
SKINS = ("Paint", "Box", "Aluminium", "Glass")

body = Mesh()

# ---------------------------------------------------------------------------- cab

SB, SILL, HEAD, ROOF = SP["screen_bottom"], SP["sill"], SP["head"], SP["roof"]
CAB_BOTTOM = SP["cab_bottom"]
DOOR_FRONT, DOOR_REAR = FRONT - SP["door"][0], FRONT - SP["door"][1]
RAKE = 0.24
NOSE = FRONT - 0.03  # the bumper stands a little ahead of the cab


def front_z(y):
    """The nose's middle at a height: upright to the screen, then leaning back."""
    return NOSE - RAKE * max(0.0, (y - SB) / (ROOF - SB)) ** 1.15


def cab_plan(y, inset=0.0):
    lean = 0.035 * max(0.0, (y - SILL) / (ROOF - SILL))
    return plan(front_z(y) - inset, CAB_BACK + 0.4 * inset, CAB_HW - lean - inset, bow=0.09, nose=0.19, tail=0.05)


shoulder = 0.17
levels = [(CAB_BOTTOM, cab_plan(CAB_BOTTOM, 0.03)), (CAB_BOTTOM + 0.03, cab_plan(CAB_BOTTOM + 0.03))]
levels += [(y, cab_plan(y)) for y in (CAB_BOTTOM + 0.35, SB, (SB + HEAD) / 2, HEAD, ROOF - shoulder)]
levels += [(y, cab_plan(y, d)) for y, d in hc.rounded([], ROOF, shoulder, 5, 1.0)]
hc.stack(body, levels, "Paint")

glass_half = CAB_HW - 0.075
cut_end(
    body,
    1,
    NOSE,
    [(-glass_half, SB + 0.03), (glass_half, SB + 0.03), (glass_half - 0.03, HEAD), (-glass_half + 0.03, HEAD)],
    "Glass",
    "Paint",
    lip="Trim",
    depth=0.006,
)
cowl = SB - 0.12
cut_end(body, 1, NOSE, oblong(-glass_half, glass_half, cowl, SB + 0.02, 0.02, 1), "Trim", "Paint", depth=0.012)
g0, g1 = CAB_BOTTOM + 0.16, cowl - 0.05
gx = CAB_HW - 0.24
cut_end(
    body,
    1,
    NOSE,
    [(-gx + 0.06, g0), (gx - 0.06, g0), (gx, g1), (-gx, g1)],
    "Grille",
    "Paint",
    lip="Trim",
    depth=0.025,
    whole=True,
)
for s in (1, -1):
    zf, zr = DOOR_FRONT - 0.05, DOOR_REAR + 0.07
    cut_side(  # the glass drops toward the mirror, so that the driver sees the kerb
        body,
        s,
        CAB_HW,
        [(zr, SILL), (zf - 0.30, SILL), (zf, SILL - 0.13), (zf, HEAD - 0.10), (zf - 0.06, HEAD), (zr, HEAD)],
        "Glass",
        "Paint",
        lip="Trim",
        depth=0.006,
    )
arch(body, CAB_HW, AXLE_F, WHEEL_R, ARCH_R, CAB_BOTTOM, "Paint", inner=0.55)

# The bumper with its lamps, the air intakes and the steps.
b0, b1 = SP["bumper"]
bumper = "Paint" if WING else "Trim"
back = AXLE_F + ARCH_R + 0.05


def bumper_plan(inset=0.0):
    return plan(FRONT + 0.035 - inset, back, CAB_HW + 0.005 - inset, bow=0.10, nose=0.20, tail=0.02)


hc.stack(
    body,
    [
        (b0, bumper_plan(0.05)),
        (b0 + 0.05, bumper_plan(0.012)),
        (b0 + 0.12, bumper_plan()),
        (b1 - 0.05, bumper_plan()),
        (b1 + 0.005, bumper_plan(0.03)),
    ],
    bumper,
)
FACE = FRONT + 0.035
ly0, ly1 = b0 + 0.17, b0 + 0.34
for s in (1, -1):
    turn = "IndicatorL" if s > 0 else "IndicatorR"
    xo = CAB_HW - 0.19
    cut_end(
        body,
        1,
        FACE,
        [(xo - 0.46, ly0 + 0.02), (xo, ly0), (xo, ly1), (xo - 0.43, ly1)],
        "HeadLamp",
        bumper,
        lip="Trim",
        depth=0.012,
        whole=True,
        side=s,
    )
    cut_end(
        body,
        1,
        FACE,
        oblong(xo + 0.02, xo + 0.12, ly0, ly1, 0.02, 2),
        turn,
        bumper,
        lip="Trim",
        depth=0.006,
        whole=True,
        side=s,
    )
    lamp(body, (s * (xo - 0.12), b0 + 0.075, FACE - 0.075), (0.12, 0.055, 0.03), "MarkerLamp" if WING else "HeadLamp")
    lamp(body, (s * (CAB_HW + 0.004), CAB_BOTTOM + 0.42, FRONT - 0.30), (0.026, 0.055, 0.13), turn, facing="x")
    for k, y in enumerate((b0 + 0.05, b0 + 0.27)):  # the way up to the door
        cut_side(
            body,
            s,
            CAB_HW,
            oblong(back + 0.06, FRONT - 0.30, y, y + 0.15, 0.03, 2),
            "Chassis",
            bumper,
            lip="Trim",
            depth=0.13,
        )
        body.span(
            s * (CAB_HW - 0.12),
            s * (CAB_HW + 0.012),
            y + 0.0,
            y + 0.022,
            back + 0.08,
            FRONT - 0.32,
            "Steel",
            soft=0.006,
        )
        del k
cut_end(body, 1, FACE, oblong(-0.40, 0.40, b0 + 0.27, b0 + 0.36, 0.02, 2), "Mesh", bumper, lip="Trim", depth=0.03)
quad(body, 1, -0.22, 0.22, b0 + 0.02, b0 + 0.24, FACE + 0.012, "Plate", atlas(PLATES[SP["plate"]], PLATE_TEX))
body.box((0.0, b0 + 0.13, FACE + 0.0), (0.47, 0.25, 0.02), "Trim", soft=0.008)

for s in (1, -1):
    x = s * CAB_HW
    # Handle in its dished recess, grab rail, rubbing strip.
    hz, hy = LAYOUT.handles[0]
    body.box((x + s * 0.004, hy, hz), (0.012, 0.075, 0.20), "Trim", soft=0.005)
    body.box((x + s * 0.020, hy + 0.008, hz), (0.018, 0.028, 0.17), "Paint", soft=0.008)
    rail = DOOR_REAR - 0.06
    body.tube(
        [
            (x, SILL - 0.42, rail),
            (x + s * 0.045, SILL - 0.38, rail),
            (x + s * 0.045, HEAD - 0.32, rail),
            (x, HEAD - 0.28, rail),
        ],
        0.013,
        "Steel",
        6,
    )
    lw = 0.62
    zc = (DOOR_FRONT + DOOR_REAR) / 2
    hc.side_quad(  # 最大積載量 on the doors (customary; the rear one is what 保安基準 requires)
        body,
        s,
        CAB_HW + 0.0025,
        zc + lw / 2,
        zc - lw / 2,
        SILL - 0.62,
        SILL - 0.62 + lw * 96 / 512,
        "Decal",
        atlas(DECALS[SP["load"]], DECAL_TEX),
    )
    # The big mirror and the wide-angle one under it, on a stay from the door's front pillar.
    mx, mz = s * (CAB_HW + 0.26), FRONT - 0.17
    body.tube(
        [
            (x - s * 0.03, HEAD - 0.02, FRONT - 0.42),
            (mx, HEAD + 0.0, mz + 0.02),
            (mx, HEAD - 0.86, mz + 0.02),
            (x - s * 0.01, HEAD - 0.90, FRONT - 0.40),
        ],
        0.014,
        "Trim",
        6,
    )
    hc.mirror(body, (mx, HEAD - 0.29, mz), (0.22, 0.44, 0.085), s)
    hc.mirror(body, (mx, HEAD - 0.66, mz), (0.21, 0.20, 0.085), s)
    # Fairing that closes the gap to the load.
    body.box(
        (s * (CAB_HW - 0.05), (CAB_BOTTOM + ROOF) / 2 + 0.05, CAB_BACK - 0.03),
        (0.03, ROOF - CAB_BOTTOM - 0.25, 0.16),
        "Paint",
        soft=0.012,
    )
# The mirror over the kerb-side corner (直前直左確認鏡).
body.tube(
    [
        (CAB_HW - 0.12, ROOF - 0.10, front_z(ROOF) - 0.02),
        (CAB_HW - 0.06, ROOF - 0.02, FRONT + 0.10),
        (CAB_HW - 0.06, ROOF - 0.12, FRONT + 0.14),
    ],
    0.012,
    "Trim",
    6,
)
body.lathe(
    [(-0.05, 0.07), (0.0, 0.115), (0.02, 0.115), (0.04, 0.08)],
    (CAB_HW - 0.06, ROOF - 0.20, FRONT + 0.14),
    "Trim",
    segs=14,
    axis="Y",
)
# Sun visor on brackets, with the marker lamps over it.
vy, vz = HEAD + 0.06, front_z(HEAD) - 0.02
for k in range(8):
    xa, xb = (-1 + k / 4) * (CAB_HW - 0.20), (-1 + (k + 1) / 4) * (CAB_HW - 0.20)
    za, zb = (vz - 0.09 * (x / CAB_HW) ** 2 for x in (xa, xb))
    for (y0, d0), (y1, d1), up in (
        ((vy + 0.05, 0.0), (vy - 0.02, 0.17), 1),
        ((vy + 0.035, 0.0), (vy - 0.035, 0.17), -1),
        ((vy - 0.02, 0.17), (vy - 0.035, 0.17), 0),
    ):
        body.face(
            [(xa, y0, za + d0), (xb, y0, zb + d0), (xb, y1, zb + d1), (xa, y1, za + d1)],
            "Trim",
            facing=(0, up, 0.3 if up >= 0 else 0),
        )
for k in range(5):
    x = (k - 2) * 0.36
    lamp(
        body,
        (x, HEAD + 0.165, front_z(HEAD + 0.165) - 0.09 * (x / CAB_HW) ** 2 + 0.005),
        (0.10, 0.035, 0.03),
        "MarkerLamp",
    )
for x0, x1 in ((0.05, 0.86), (-0.95, -0.14)):  # wipers at rest, on their arms
    y = SB + 0.05
    wz = front_z(y) - 0.02
    body.tube([(x0, SB - 0.04, wz + 0.03), ((x0 * 0.4 + x1 * 0.6), y + 0.005, wz + 0.055)], 0.010, "Trim", 5)
    body.beam((x0 + 0.12, y - 0.002, wz + 0.035), (x1, y + 0.03, wz + (0.0 if abs(x1) > 0.5 else 0.03)), 0.016, "Trim")
body.tube(
    [(-CAB_HW + 0.22, ROOF - 0.02, CAB_BACK + 0.35), (-CAB_HW + 0.18, ROOF + 0.55, CAB_BACK + 0.10)], 0.006, "Trim", 5
)
fz = AXLE_F
for s in (1, -1):  # behind the front wheel the mudguard hangs from the frame
    hc.fender(body, s, SP["track_f"] / 2 - 0.20, CAB_HW - 0.02, fz, WHEEL_R, ARCH_R - 0.01, 125, 185)

# ---------------------------------------------------------------------------- chassis

f0, f1 = SP["frame"]
for s in (1, -1):
    body.span(s * 0.38, s * 0.46, f0, f1, AXLE_F + 0.55, REAR + 0.25, "Chassis")  # frame rails
for z in (AXLE_F + 0.3, (AXLE_F + REAR_AXLES[0]) / 2, REAR_AXLES[0] + 0.7, REAR + 0.4):
    body.span(-0.40, 0.40, f0 + 0.05, f1 - 0.05, z - 0.05, z + 0.05, "Chassis")
body.lathe(
    [(-0.55, 0.20), (-0.35, 0.24), (0.35, 0.24), (0.55, 0.16)],
    (0.0, f0 - 0.02, AXLE_F - 0.75),
    "Chassis",
    segs=12,
    axis="Z",
)  # gearbox
prop = REAR_AXLES[0]
body.tube([(0.0, f0, AXLE_F - 1.2), (0.0, WHEEL_R, prop + 0.25)], 0.055, "Chassis", 10)
for z in (AXLE_F, *REAR_AXLES):
    body.tube(
        [(-SP["track_r"] / 2, WHEEL_R, z), (SP["track_r"] / 2, WHEEL_R, z)],
        0.07 if z != AXLE_F else 0.05,
        "Chassis",
        10,
    )
    if z != AXLE_F:
        body.lathe([(-0.20, 0.08), (-0.10, 0.20), (0.06, 0.22), (0.20, 0.10)], (0.0, WHEEL_R, z), "Chassis", segs=14)
    for s in (1, -1):  # leaf springs
        for k in range(3):
            body.span(
                s * 0.40,
                s * 0.49,
                WHEEL_R + 0.09 + 0.022 * k,
                WHEEL_R + 0.108 + 0.022 * k,
                z - 0.62 + 0.13 * (2 - k),
                z + 0.62 - 0.13 * (2 - k),
                "Chassis",
            )
gap0, gap1 = AXLE_F - ARCH_R - 0.12, REAR_AXLES[0] + WHEEL_R + 0.20
tank = min(1.25, gap0 - gap1 - 0.7)
tz = gap0 - 0.18 - tank / 2
ty = f0 - 0.06
body.box((-(HW - 0.40), ty, tz), (0.52, 0.52, tank), "Steel", soft=0.09)
for dz in (-0.3, 0.3):  # the tank's straps
    body.box((-(HW - 0.40), ty, tz + dz * tank), (0.545, 0.545, 0.05), "Trim", soft=0.09)
body.lathe([(0.0, 0.05), (0.035, 0.05)], (-(HW - 0.30), ty + 0.26, tz + tank * 0.42), "Trim", segs=10, axis="Y")
body.box((HW - 0.40, f0 - 0.08, tz + tank / 2 - 0.32), (0.52, 0.44, 0.60), "Trim", soft=0.03)  # batteries
for k, y in enumerate((f0 - 0.17, f0 + 0.10)):
    body.lathe(
        [(-0.42, 0.06), (-0.38, 0.12), (0.38, 0.12), (0.42, 0.06)],
        (HW - 0.40, y, tz - 0.42),
        "Steel" if k else "Chassis",
        segs=14,
        axis="Z",
    )
for s in (1, -1):  # 巻き込み防止装置: the side guards between the wheels
    gx = HW - 0.06
    for y in (0.44, 0.67):
        body.box((s * gx, y + 0.035, (gap0 + gap1) / 2), (0.035, 0.075, gap0 - gap1), "Steel", soft=0.012)
    for z in (gap0 - 0.06, gap0 - (gap0 - gap1) * 0.36, gap0 - (gap0 - gap1) * 0.68, gap1 + 0.06):
        body.span(s * (gx - 0.02), s * (gx - 0.06), 0.42, f1, z - 0.03, z + 0.03, "Chassis")
    flap = REAR_AXLES[-1] - WHEEL_R - 0.20
    body.box((s * (SP["track_r"] / 2 + 0.02), 0.42, flap), (0.56, 0.50, 0.012), "Trim")

bar_z = REAR + (0.12 if WING else 0.10)
body.box(
    (0.0, 0.49, bar_z + 0.05), (WIDTH - 0.16, 0.13, 0.10), "Steel" if not WING else "Trim", soft=0.02
)  # 突入防止装置
lamp_y = max(f0 + 0.04, 0.72)
body.box((0.0, lamp_y, bar_z + 0.07), (WIDTH - 0.22, 0.05, 0.05), "Chassis")
for s in (1, -1):
    body.span(s * 0.40, s * 0.46, 0.46, f0 + 0.1, bar_z + 0.03, bar_z + 0.09, "Chassis")
    quad(
        body,
        -1,
        s * 0.98 if s > 0 else -0.46,
        s * 0.46 if s > 0 else -0.98,
        0.43,
        0.555,
        bar_z - 0.004,
        "Decal",
        atlas(DECALS["reflector"], DECAL_TEX),
    )
    unit = s * (HW - 0.42)
    body.box((unit, lamp_y, bar_z + 0.03), (0.60, 0.17, 0.06), "Trim", soft=0.015)
    for x, mat in ((0.19, "IndicatorL" if s > 0 else "IndicatorR"), (0.0, "TailLamp"), (-0.19, "Reverse")):
        body.lathe(
            [(-0.022, 0.070), (-0.004, 0.066)][::-1],
            (unit + s * x, lamp_y, bar_z),
            mat,
            segs=16,
            axis="Z",
            smooth=False,
        )
quad(body, -1, 0.22, -0.22, lamp_y - 0.13, lamp_y + 0.09, bar_z - 0.012, "Plate", atlas(PLATES[SP["plate"]], PLATE_TEX))
body.box((0.0, lamp_y - 0.02, bar_z + 0.0), (0.47, 0.25, 0.02), "Trim", soft=0.006)
lamp(body, (0.0, lamp_y + 0.115, bar_z - 0.02), (0.16, 0.025, 0.03), "HeadLamp")  # licence-plate lamp

# ---------------------------------------------------------------------------- load

if WING:
    zf, zr = CAB_BACK - 0.12, REAR
    y0, y1 = SP["floor"], HEIGHT
    outline = plan(zf, zr, HW, nose=0.05, tail=0.02)
    inner = plan(zf - 0.02, zr, HW - 0.02, nose=0.05, tail=0.02)
    hc.stack(body, [(y0, outline), (y1 - 0.02, outline), (y1, inner)], "Box")
    for s in (1, -1):
        body.span(s * 0.40, s * 0.50, f1 - 0.01, y0 - 0.07, zf - 0.1, zr + 0.1, "Chassis")
        body.span(s * (HW - 0.07), s * (HW - 0.01), y0 - 0.10, y0, zf, zr, "Steel")
    for k in range(17):  # the floor's cross-members, seen under it from the kerb
        z = zf - 0.25 - (zf - zr - 0.5) * k / 16
        body.span(-HW + 0.07, HW - 0.07, y0 - 0.09, y0 - 0.003, z - 0.03, z + 0.03, "Chassis")
    gate = LAYOUT.extra["gate"]
    ribs = [REAR + 0.05 + 1.62 * k for k in range(6)] + [zf - 0.05]
    for s in (1, -1):
        for z in ribs:  # latches of the drop sides
            body.box((s * (HW + 0.008), gate - 0.05, z), (0.022, 0.13, 0.05), "Steel", soft=0.006)
        for k in range(12):  # their hinges
            z = zf - 0.45 - (zf - zr - 0.9) * k / 11
            body.box((s * (HW + 0.005), y0 + 0.05, z), (0.016, 0.07, 0.09), "Steel", soft=0.004)
        body.box((s * (HW + 0.004), gate + 0.0, (zf + zr) / 2), (0.014, 0.035, zf - zr - 0.06), "Box", soft=0.005)
        for k in range(6):  # 側方灯
            z = zf - 0.6 - (zf - zr - 1.2) * k / 5
            lamp(body, (s * (HW + 0.0), y0 - 0.05, z), (0.03, 0.045, 0.11), "MarkerLamp", facing="x")
        # Rear frame, lock rods on their guides, hinges.
        body.box((s * (HW - 0.035), (y0 + y1) / 2, zr - 0.012), (0.075, y1 - y0, 0.03), "Steel", soft=0.006)
        for k in range(2):
            x = s * (0.30 + 0.62 * k)
            body.tube([(x, y0 + 0.06, zr - 0.035), (x, y1 - 0.10, zr - 0.035)], 0.017, "Steel", 8)
            for y in (y0 + 0.10, y0 + 0.55, (y0 + y1) / 2 + 0.2, y1 - 0.14):
                body.box((x, y, zr - 0.025), (0.09, 0.05, 0.05), "Steel", soft=0.006)
            body.box((x + s * 0.12, y0 + 0.52, zr - 0.045), (0.26, 0.035, 0.02), "Steel", soft=0.006)  # its handle
        for y in (y0 + 0.4, (y0 + y1) / 2, y1 - 0.4):
            body.box((s * (HW - 0.10), y, zr - 0.02), (0.16, 0.07, 0.035), "Steel", soft=0.008)
        lamp(body, (s * (HW - 0.15), y1 - 0.055, zr - 0.02), (0.12, 0.045, 0.03), "TailLamp")  # 後部上側端灯
        lamp(body, (s * (HW - 0.15), y1 - 0.055, zf + 0.01), (0.12, 0.045, 0.03), "HeadLamp")  # 前部上側端灯
    body.box((0.0, y1 - 0.05, zr - 0.012), (WIDTH - 0.08, 0.10, 0.03), "Steel", soft=0.006)
    body.box((0.0, y0 + 0.03, zr - 0.03), (WIDTH - 0.02, 0.10, 0.07), "Trim", soft=0.02)  # dock rubber
    quad(
        body,
        -1,
        -0.345,
        -0.875,
        y0 + 0.62,
        y0 + 0.62 + 0.53 * 96 / 512,
        zr - 0.004,
        "Decal",
        atlas(DECALS[SP["load"]], DECAL_TEX),
    )
    # Roof deflector: one curved shell from the cab's roof up to the body's.
    za, zb = front_z(ROOF) - 0.24, CAB_BACK - 0.02
    rows = []
    for i in range(9):
        t = i / 8
        z = za + (zb - za) * t
        y = ROOF - 0.03 + (HEIGHT - 0.06 - ROOF) * math.sin(t * math.pi / 2) ** 1.15
        half = 0.86 + 0.24 * t
        r = 0.05 + 0.10 * t
        row = [(-half - 0.02, ROOF - 0.05, z)]
        for a in range(5):
            b = math.radians(90 * a / 4)
            row.append((-half + r - r * math.cos(b), max(y - r + r * math.sin(b), ROOF - 0.045), z))
        row += [(-x, yy, zz) for x, yy, zz in reversed(row)]
        rows.append([body.bm.verts.new(p) for p in row])
    for a, b in zip(rows, rows[1:], strict=False):
        for i in range(len(a) - 1):
            x = (a[i].co.x + a[i + 1].co.x) / 2
            body.face([a[i], a[i + 1], b[i + 1], b[i]], "Paint", facing=(x * 0.6, 1, 0.8))
    body.face([(v.co.x, v.co.y, v.co.z) for v in rows[-1]], "Chassis", facing=(0, 0, -1))
    for s in (1, -1):  # one guard over both rear axles
        hc.fender(body, s, SP["track_r"] / 2 - 0.28, HW - 0.05, REAR_AXLES[0], WHEEL_R, WHEEL_R + 0.075, 20, 90)
        hc.fender(body, s, SP["track_r"] / 2 - 0.28, HW - 0.05, REAR_AXLES[1], WHEEL_R, WHEEL_R + 0.075, 90, 165)
        body.span(
            s * (SP["track_r"] / 2 - 0.28),
            s * (HW - 0.05),
            WHEEL_R * 2 + 0.06,
            WHEEL_R * 2 + 0.09,
            REAR_AXLES[0],
            REAR_AXLES[1],
            "Trim",
        )
else:
    zf, zr = CAB_BACK - 0.22, REAR
    dy, gh = SP["deck"], SP["gate_h"]
    for s in (1, -1):
        body.box((s * (HW - 0.04), dy - 0.05, (zf + zr) / 2), (0.08, 0.10, zf - zr), "Steel", soft=0.012)
    for z in (zf - 0.03, zr + 0.03):
        body.box((0.0, dy - 0.05, z), (WIDTH - 0.16, 0.10, 0.06), "Steel")
    m = 1.2
    ends = [(HW - 0.05, zf), (-HW + 0.05, zf), (-HW + 0.05, zr), (HW - 0.05, zr)]
    body.face([(x, dy + 0.002, z) for x, z in ends], "Deck", uvs=[(z / m, x / m) for x, z in ends], facing=(0, 1, 0))
    body.face([(x, dy - 0.06, z) for x, z in ends], "Chassis", facing=(0, -1, 0))
    for k in range(13):
        z = zf - 0.2 - (zf - zr - 0.4) * k / 12
        body.span(-HW + 0.08, HW - 0.08, dy - 0.13, dy - 0.06, z - 0.025, z + 0.025, "Chassis")
    for s in (1, -1):
        body.span(s * 0.38, s * 0.50, f1 - 0.01, dy - 0.10, zf, zr + 0.05, "Chassis")
        cuts = [zf, zf - (zf - zr) / 3, zf - 2 * (zf - zr) / 3, zr]
        for za, zb in zip(cuts, cuts[1:], strict=False):  # アオリ in three lengths
            body.box(
                (s * (HW - 0.022), dy + gh / 2, (za + zb) / 2), (0.042, gh, za - zb - 0.05), "Aluminium", soft=0.01
            )
            for dz in (0.35, -0.35):
                body.box(
                    (s * (HW + 0.004), dy + 0.04, (za + zb) / 2 + dz * (za - zb)),
                    (0.018, 0.10, 0.07),
                    "Steel",
                    soft=0.005,
                )
        for z in cuts:
            zz = min(max(z, zr + 0.03), zf - 0.03)
            body.box((s * (HW - 0.025), dy + gh / 2 - 0.02, zz), (0.065, gh + 0.10, 0.055), "Steel", soft=0.01)
            body.box((s * (HW + 0.013), dy + gh - 0.07, zz), (0.02, 0.11, 0.09), "Trim", soft=0.006)  # its latch
        for k in range(9):  # rope hooks under the deck's edge
            z = zf - 0.3 - (zf - zr - 0.6) * k / 8
            body.tube(
                [
                    (s * (HW - 0.02), dy - 0.09, z - 0.05),
                    (s * (HW + 0.02), dy - 0.14, z - 0.04),
                    (s * (HW + 0.02), dy - 0.14, z + 0.04),
                    (s * (HW - 0.02), dy - 0.09, z + 0.05),
                ],
                0.009,
                "Steel",
                5,
            )
        for k in range(4):  # 側方灯
            z = zf - 0.5 - (zf - zr - 1.0) * k / 3
            lamp(body, (s * (HW + 0.0), dy - 0.05, z), (0.03, 0.045, 0.11), "MarkerLamp", facing="x")
        lamp(body, (s * (HW - 0.17), dy - 0.05, zr - 0.005), (0.12, 0.045, 0.03), "TailLamp")
        hc.fender(body, s, SP["track_r"] / 2 - 0.27, HW - 0.05, REAR_AXLES[0], WHEEL_R, WHEEL_R + 0.05, 25, 160)
    body.box((0.0, dy + gh / 2, zr + 0.022), (WIDTH - 0.09, gh, 0.042), "Aluminium", soft=0.01)
    quad(
        body, -1, 0.5, -0.5, dy + 0.14, dy + 0.14 + 96 / 512, zr - 0.003, "Decal", atlas(DECALS[SP["load"]], DECAL_TEX)
    )
    # 鳥居: the headboard behind the cab, of round bars, with a mesh between them.
    top = ROOF - 0.05
    hz = zf - 0.05
    for s in (1, -1):
        body.box((s * (HW - 0.06), (dy + top) / 2, hz), (0.07, top - dy, 0.07), "Steel", soft=0.012)
    body.box((0.0, dy + gh / 2, hz), (WIDTH - 0.16, gh, 0.04), "Aluminium", soft=0.008)
    for y in (top - 0.03, top - 0.40, dy + gh + 0.30):
        body.tube([(-HW + 0.08, y, hz), (HW - 0.08, y, hz)], 0.027, "Steel", 8)
    for k in range(7):
        x = (k - 3) * 0.34
        body.tube([(x, dy + gh, hz), (x, top - 0.03, hz)], 0.015, "Steel", 6)
    for x, h in ((0.62, 0.0), (0.30, 0.03)):  # a tarpaulin rolled against the headboard, two chocks
        body.lathe(
            [(-0.52, 0.05), (-0.50, 0.10 + h), (0.0, 0.115 + h), (0.48, 0.095 + h), (0.52, 0.04)],
            (0.35 - x, dy + 0.11, zf - 0.24 - x * 0.5),
            "Trim",
            segs=10,
        )
    for x in (-0.75, -0.55):
        body.box((x, dy + 0.07, zf - 0.22), (0.13, 0.13, 0.22), "MarkerLamp", soft=0.02)

root = bpy.data.objects.new(SP["name"], None)
bpy.context.scene.collection.objects.link(root)
body.obj("Body", LAYOUT, SKINS, root)

# ---------------------------------------------------------------------------- wheels

tyre = {"radius": WHEEL_R, "rim": SP["rim_r"], "width": SP["tyre_w"]}
hc.wheel("WheelFL", (SP["track_f"] / 2, WHEEL_R, AXLE_F), 1, root, **tyre)
hc.wheel("WheelFR", (-SP["track_f"] / 2, WHEEL_R, AXLE_F), -1, root, **tyre)
for k, z in enumerate(REAR_AXLES):
    tag = "R" if len(REAR_AXLES) == 1 else f"R{k + 1}"
    for s, letter in ((1, "L"), (-1, "R")):
        hc.wheel(f"Wheel{tag}{letter}", (s * SP["track_r"] / 2, WHEEL_R, z), s, root, dual=SP["dual"], **tyre)
root["length"] = LENGTH
root["width"] = WIDTH
root["height"] = HEIGHT
root["frontAxleZ"] = AXLE_F
root["rearAxlesZ"] = REAR_AXLES
root["rearAxleZ"] = PIVOT_Z  # the tandem turns about the point midway between its axles
root["wheelbase"] = round(AXLE_F - PIVOT_Z, 4)
root["wheelRadius"] = WHEEL_R
root["trackFront"] = SP["track_f"]
root["trackRear"] = SP["track_r"]
root["maxPayloadKg"] = SP["payload"]
root["grossWeightKg"] = SP["gvw"]

hc.export(OUT)
