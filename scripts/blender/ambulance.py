# 高規格救急車（ハイルーフのセミボンネット型）for TOKYO OPEN DRIVE.
#
#   nix develop .#blender -c blender --background --factory-startup \
#     --python scripts/blender/ambulance.py -- public/models/ambulance.glb
#
# Game coordinates (+Y up, nose toward +Z, ground at y = 0, the vehicle's left = +X), exported
# with export_yup=False. 5.6 m long, 1.9 m wide, 2.5 m high. One object "Ambulance" for the body,
# glazing and lamps, and one "AmbulanceWheels" for the four wheels. Materials BeaconL / BeaconR are
# the two halves of the red light bar (and the rear and side beacons on that side) so the game can
# flash them alternately. The red band, 救急 / AMBULANCE and the mirrored 救急 on the bonnet (for the
# mirrors of the drivers ahead) are part of the skin's picture (scripts/textures/heavy_wear.py).
# No red cross or other emblem.
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import heavy_common as hc
from heavy_common import CAR, HEAVY, ROOT, Mesh, arch, cut_end, cut_side, lamp, material, oblong, plan, quad
from vehicle_layout import AMBULANCE as LAYOUT

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
OUT = os.path.abspath(ARGS[0]) if ARGS else os.path.join(ROOT, "public", "models", "ambulance.glb")
TEX = os.path.join(ROOT, "assets", "ambulance", "textures")

HW = 0.94
FRONT, REAR = 2.77, -2.76
AXLES = LAYOUT.wheels
WHEEL_R, ARCH_R = LAYOUT.hub_y, LAYOUT.arch
TRACK = 0.80
BOTTOM, ROOF = 0.34, 2.45

hc.start()
SKIN, ROUGH = os.path.join(HEAVY, "ambulance_skin.jpg"), os.path.join(HEAVY, "ambulance_rough.jpg")
material("Body", 0xF7F7F4, metallic=0.1, roughness=0.55, tex=SKIN, rough=ROUGH)
hc.common_materials("ambulance", "wheel_van.jpg")
material(
    "Frosted", 0xC9DCE8, roughness=0.35, tex=os.path.join(CAR, "white_plastic.jpg"), tile=0.9
)  # 患者室の曇りガラス
material("Grille", roughness=0.5, tex=os.path.join(HEAVY, "grille8.jpg"))
material("Mesh", roughness=0.6, tex=os.path.join(CAR, "mesh.jpg"), tile=0.5)
for half in "LR":
    lens = os.path.join(TEX, "ambulance_lightbar.png")
    material(f"Beacon{half}", 0xD8141C, roughness=0.25, tex=lens, emissive=True)
material("Plate", roughness=0.45, tex=os.path.join(TEX, "ambulance_plate.png"), clip=True)
SKINS = ("Body", "Glass")

body = Mesh()

# The nose by height: bumper, a short bonnet, the screen, and the high roof that hangs over the cab.
NOSE = ((BOTTOM, 2.66), (0.42, 2.75), (0.62, FRONT), (0.86, 2.755), (0.97, 2.70), (1.04, 2.60), (1.10, 2.44),
        (1.155, 2.24), (1.20, 2.06), (1.26, 1.98), (1.50, 1.74), (1.75, 1.49), (1.93, 1.32), (2.01, 1.27), (2.09, 1.27),
        (2.20, 1.21))  # fmt: skip


def body_plan(y, front, inset=0.0):
    lean = 0.045 * max(0.0, (y - 1.2) / 1.2)  # the sides lean in a little above the belt
    foot = 0.03 * max(0.0, (0.46 - y) / 0.12)
    narrow = 0.045 * math.exp(-(((y - 1.10) / 0.10) ** 2))
    half = HW - lean - foot - inset
    # The nose is round in plan at the bumper and the bonnet, flatter where the roof begins.
    bow = 0.20 if y < 1.0 else 0.20 + 0.10 * min(1.0, (y - 1.0) / 0.2)
    return plan(front - inset, REAR + 0.02 + inset, half, bow=bow, nose=0.24 - narrow, tail=0.07, bow_rear=0.03)


levels = [(y, body_plan(y, z)) for y, z in NOSE]
levels += [(y, body_plan(y, 1.21 - 0.25 * d, d)) for y, d in hc.rounded([], ROOF, 0.20, 5)]
hc.stack(body, levels, "Body")

# Glazing.
screen = [(-0.80, 1.235), (0.80, 1.235), (0.72, 1.925), (-0.72, 1.925)]
cut_end(body, 1, 1.9, screen, "Glass", "Body", lip="Trim")
for s in (1, -1):
    door = [(0.92, 1.30), (1.75, 1.30), (1.72, 1.38), (1.30, 1.86), (0.92, 1.86)]
    cut_side(body, s, HW, door, "Glass", "Body", lip="Trim", depth=0.006)
    cut_side(body, s, HW, [(1.78, 1.24), (1.92, 1.24), (1.80, 1.36)], "Trim", "Body")  # the mirror's foot
    for z0, z1 in ((-0.36, 0.78), (-2.42, -0.50)):
        cut_side(body, s, HW, oblong(z0, z1, 1.36, 1.86, 0.06, 3), "Frosted", "Body", lip="Trim", depth=0.006)
for x0, x1 in ((-0.70, -0.04), (0.04, 0.70)):
    cut_end(body, -1, REAR, oblong(x0, x1, 1.36, 1.92, 0.05, 3), "Frosted", "Body", lip="Trim", depth=0.006)
for z in AXLES:
    arch(body, HW, z, WHEEL_R, ARCH_R, BOTTOM, "Body", inner=0.42, lip_mat="Body")

# Face: lamps, grille, the lower intake, bumper corners of unpainted plastic.
for s in (1, -1):
    turn = "IndicatorL" if s > 0 else "IndicatorR"
    eye = [(0.44, 0.74), (0.80, 0.78), (0.86, 0.96), (0.50, 0.90)]
    cut_end(body, 1, FRONT, eye, "HeadLamp", "Body", lip="Trim", depth=0.008, whole=True, side=s)
    cut_end(
        body,
        1,
        FRONT,
        oblong(0.60, 0.80, 0.46, 0.55, 0.03, 2),
        turn,
        "Body",
        lip="Trim",
        depth=0.006,
        whole=True,
        side=s,
    )
    cut_side(body, s, HW, [(-2.40, 0.36), (2.55, 0.36), (2.55, 0.46), (-2.40, 0.46)], "Trim", "Body")
    lamp(body, (s * (HW + 0.002), 1.13, 1.90), (0.02, 0.035, 0.09), turn, facing="x")
cut_end(
    body,
    1,
    FRONT,
    [(-0.40, 0.74), (0.40, 0.74), (0.45, 0.88), (-0.45, 0.88)],
    "Grille",
    "Body",
    lip="Trim",
    depth=0.02,
    whole=True,
)
cut_end(body, 1, FRONT, oblong(-0.52, 0.52, 0.42, 0.56, 0.03, 2), "Mesh", "Body", lip="Trim", depth=0.03)
quad(body, 1, -0.165, 0.165, 0.575, 0.74, FRONT + 0.018, "Plate")
body.box((0.0, 0.657, FRONT + 0.003), (0.35, 0.18, 0.025), "Trim", soft=0.006)

# Tail: tall lamps on the corners, a step bumper, the two doors' hardware.
for s in (1, -1):
    x = s * (HW - 0.095)
    for y0, y1, mat in (
        (1.12, 1.30, "IndicatorL" if s > 0 else "IndicatorR"),
        (0.86, 1.10, "TailLamp"),
        (0.72, 0.84, "Reverse"),
    ):
        lamp(body, (x, (y0 + y1) / 2, REAR + 0.018), (0.105, y1 - y0 - 0.012, 0.045), mat)
    for y in (0.80, 1.50, 2.12):
        body.box((s * 0.785, y, REAR + 0.022), (0.05, 0.10, 0.035), "Body", soft=0.008)
    body.tube(
        [
            (s * 0.09, 1.02, REAR),
            (s * 0.09, 1.04, REAR - 0.045),
            (s * 0.09, 1.28, REAR - 0.045),
            (s * 0.09, 1.30, REAR),
        ],
        0.011,
        "Trim",
        6,
    )
body.box((0.0, 0.47, REAR - 0.02), (1.78, 0.16, 0.16), "Trim", soft=0.035)
body.box((0.0, 0.555, REAR - 0.03), (1.30, 0.012, 0.10), "Steel")
quad(body, -1, 0.165, -0.165, 0.62, 0.785, REAR + 0.004, "Plate")
body.box((0.0, 0.70, REAR + 0.022), (0.35, 0.18, 0.03), "Trim", soft=0.006)
lamp(body, (0.0, 0.81, REAR + 0.008), (0.14, 0.025, 0.03), "HeadLamp")

for s in (1, -1):
    x = s * HW
    for z, y in LAYOUT.handles[: 2 if s > 0 else 1]:
        body.box((x + s * 0.002, y, z), (0.010, 0.07, 0.18), "Trim", soft=0.004)
        body.box((x + s * 0.018, y + 0.006, z), (0.018, 0.026, 0.16), "Body", soft=0.008)
    # Door mirrors on short arms, with the small round one for the kerb.
    body.tube([(x - s * 0.02, 1.29, 1.82), (x + s * 0.09, 1.33, 1.86)], 0.022, "Trim", 6)
    hc.mirror(body, (x + s * 0.155, 1.46, 1.87), (0.19, 0.29, 0.11), s)
    if s > 0:  # the sliding door's rail
        body.box((x + 0.004, 1.245, -1.45), (0.014, 0.035, 1.95), "Trim", soft=0.005)
    body.tube(
        [
            (s * 0.62, ROOF - 0.05, -2.5),
            (s * 0.62, ROOF + 0.045, -2.4),
            (s * 0.62, ROOF + 0.045, 0.2),
            (s * 0.62, ROOF - 0.05, 0.3),
        ],
        0.014,
        "Trim",
        6,
    )
# Wipers, the bonnet's washer jets, the roof's ventilator and aerials.
for x0, x1 in ((0.02, 0.60), (-0.66, -0.08)):
    body.beam((x0, 1.255, 1.995), (x1, 1.29, 1.945 - 0.10 * (x1 * x1)), 0.014, "Trim")
body.box((0.0, ROOF + 0.05, -0.55), (0.62, 0.10, 0.72), "Body", soft=0.04)
body.box((0.0, ROOF + 0.03, -1.75), (0.46, 0.07, 0.46), "Trim", soft=0.02)
for x, z, h in ((0.45, -2.35, 0.42), (-0.45, -2.35, 0.30)):
    body.lathe([(0.0, 0.03), (0.03, 0.018), (0.05, 0.006)], (x, ROOF - 0.02, z), "Trim", segs=10, axis="Y")
    body.tube([(x, ROOF, z), (x, ROOF + h, z - 0.05)], 0.005, "Trim", 5)

# Red light bar let into the roof's brow, rear beacons, side flashers: left (+X) and right (−X) halves.
body.box((0.0, ROOF - 0.005, 0.98), (1.62, 0.05, 0.26), "Trim", soft=0.02)
for side, mat in ((1, "BeaconL"), (-1, "BeaconR")):
    body.box((side * 0.42, ROOF + 0.075, 0.98), (0.76, 0.13, 0.22), mat, soft=0.035, fill=True)
    body.box((side * 0.72, ROOF + 0.045, REAR + 0.16), (0.24, 0.10, 0.16), mat, soft=0.03, fill=True)
    body.box((side * (HW - 0.045), 2.19, 0.72), (0.06, 0.09, 0.24), mat, soft=0.02, fill=True)
    body.box((side * 0.30, 0.90 + 0.02, 2.70), (0.14, 0.05, 0.05), mat, soft=0.015, fill=True)  # in the grille
body.box((0.0, ROOF + 0.07, 0.98), (0.10, 0.12, 0.20), "Trim", soft=0.02)

body.obj("Ambulance", LAYOUT, SKINS)

wheels = Mesh()
for z in AXLES:
    for side in (1, -1):
        hc.wheel_mesh(
            wheels, (side * (TRACK - 0.005), WHEEL_R, z), side, radius=WHEEL_R, rim=0.205, width=0.205, nuts=6, segs=26
        )
hc.weld(wheels)
wheels.obj("AmbulanceWheels", angle=40)

hc.export(OUT)
