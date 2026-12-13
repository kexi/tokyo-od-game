# What stands along Tokyo's kerbsides for TOKYO OPEN DRIVE: a vending machine with one of two lit
# windows, its recycling bin, a ママチャリ on its stand and a 軽ワゴン; before the buildings a 鉢植え, a
# プランター, an air-conditioner's 室外機, a ゴミ集積所's folded net and its box, two のぼり, an A型の立て看板
# and a postbox; on and before the shops' walls three 日よけ, a shutter and two lots of goods; by wide roads a
# panel of the 歩行者用の柵 and a roadworks; round a station a rack for bicycles, a タクシーのりば and a 周辺案内図;
# and a カーブミラー's pole and one mirror on its arm.
#
#   nix develop .#blender -c blender --background --factory-startup --python-exit-code 1 \
#     --python scripts/blender/kerbside_parts.py -- public/models/kerbside.glb [preview-dir]
#
# Sizes come from assets/kerbside/parts.json (written from src/world/kerbsideSpec.ts, which the game
# places them by); a part that leaves its box stops the script. No maker's name, logo, or lettering
# but the common words on the machines' windows (scripts/textures/vending_textures.py); the car's
# plates are blank.
#
# Game coordinates: +Y up, the ground at y = 0, the box's middle at x = z = 0; +Z is the machine's
# front (its back to the wall) and the vehicles' nose. Exported with export_yup=False. Materials named
# `Tint*` take the instance's colour; the game merges the others of a part into one mesh with their
# colours on the vertices (kerbside.ts), so a part is two draw calls however many materials it has.
# - Vending, VendingDisplayA / B (the lit window alone), RecycleBin, ParkedBike, KeiWagon.
# - PotPlant, Planter (TintPot), AirCon (TintAircon), GarbageNet, GarbageBox (TintNet), NoboriPole with
#   NoboriFlagA / B, StandBoard with StandBoardFace (the cloth and the board printed from
#   assets/kerbside/textures/streetside_signs.png, drawn as they are), PostBox (no mark).
# - AwningRed / Green / Plain, Shutter (these two take the instance's colour as a whole), GoodsFruit,
#   GoodsWagon, GoodsCovered, Fence, Roadworks (cones, bars and board), BikeRack, TaxiSign, MapBoard:
#   one mesh each with the printed sheet's material alone, their plain colours from its swatches, so each is
#   one draw call.
# - MirrorPole with
#   its child MirrorBar across it (along X), and MirrorHead with MirrorGlass (a mirror of its own material).
#   The mirror's frame has its clamp on the bar at x = z = 0 and looks along +Z; the game hangs one for each
#   arm of the junction, side by side on the bar.
#
# Why a bicycle of its own and not bicycle.glb's: that one is 5,200 triangles in 22 primitives with
# its moving parts apart, for a few riders; this stands still, in rows.
import hashlib
import json
import math
import os
import sys

from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "..", "textures"))
import police_common as pc  # noqa: E402
import streetside_cells as sheet  # noqa: E402
from police_common import Mesh, empty, log, material  # noqa: E402

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
OUT = os.path.abspath(ARGS[0]) if ARGS else os.path.join(pc.ROOT, "public", "models", "kerbside.glb")
PREVIEW = os.path.abspath(ARGS[1]) if len(ARGS) > 1 else None

with open(os.path.join(pc.ROOT, "assets", "kerbside", "parts.json"), "rb") as f:
    SPEC_BYTES = f.read()
S = json.loads(SPEC_BYTES)

pc.reset()
material("TintVending", 0xFFFFFF, roughness=0.45)
material("VendingDark", 0x24282C, roughness=0.6)
material("VendingSteel", 0xA9AEB2, metallic=0.4, roughness=0.4)
material("VendingPad", 0xD8DADA, roughness=0.5)
TEX = os.path.join(pc.ROOT, "assets", "kerbside", "textures")
material("VendingDisplay", 0xFFFFFF, roughness=0.15, tex="vending_display.png", tex_dir=TEX, emissive=True)
material("BinBody", 0x6E7A80, roughness=0.7)
material("BinLid", 0x2F6B8E, roughness=0.6)
material("BinHole", 0x15181A, roughness=0.8)
material("TintBike", 0xFFFFFF, roughness=0.35)
material("BikeRubber", 0x1A1B1C, roughness=0.85)
material("BikeMetal", 0xB4B8BB, metallic=0.5, roughness=0.35)
material("BikeBasket", 0x55595C, roughness=0.5)
material("BikeSaddle", 0x26211E, roughness=0.7)
material("BikeReflector", 0xB3261E, roughness=0.3)
material("TintCar", 0xFFFFFF, roughness=0.3)
material("CarGlass", 0x10161B, roughness=0.08)
material("CarTrim", 0x17191B, roughness=0.7)
material("CarRubber", 0x141516, roughness=0.9)
material("CarWheel", 0x9EA3A7, metallic=0.5, roughness=0.4)
material("CarLamp", 0xD9E0E2, roughness=0.15)
material("CarTail", 0x8E1712, roughness=0.25)
material("CarPlate", 0xE3B81C, roughness=0.5)
material("TintPot", 0xFFFFFF, roughness=0.75)
material("PotSoil", 0x3B2A1F, roughness=0.95)
material("Leaf", 0x3F7A36, roughness=0.8)
material("LeafDark", 0x2C5A2A, roughness=0.85)
material("Flower", 0xD2475A, roughness=0.6)
material("TintAircon", 0xFFFFFF, roughness=0.55)
material("AirconGrille", 0x2A2D30, roughness=0.7)
material("AirconFoot", 0x4A4E52, roughness=0.8)
material("PipeCover", 0xE2DFD4, roughness=0.6)
material("TintNet", 0xFFFFFF, roughness=0.85)
material("NetFrame", 0x8C9296, metallic=0.3, roughness=0.5)
material("NoboriBase", 0xEDEDE8, roughness=0.5)
material("NoboriMetal", 0xC4C8CB, metallic=0.6, roughness=0.3)
material("StreetsideSigns", 0xFFFFFF, roughness=0.8, tex="streetside_signs.png", tex_dir=TEX, double_sided=True)
material("BoardFrame", 0x3A2A1E, roughness=0.75)
material("PostRed", 0xC8161E, roughness=0.4)
material("PostSlot", 0x161718, roughness=0.8)
material("PostPlate", 0xF2F2F2, roughness=0.5)
material("PostFoot", 0x55595C, roughness=0.6)
material("MirrorOrange", 0xE36A1C, roughness=0.45)
material("MirrorDark", 0x303336, roughness=0.6)
material("MirrorGlass", 0xD2D8DE, metallic=1.0, roughness=0.05)
root = empty("Kerbside")


# ---------------------------------------------------------------------------- vending machine
v = S["vending"]
W, D, H = v["width"], v["depth"], v["height"]
win = v["display"]
FRONT = D / 2 - 0.03  # the door's face; the trim stands out from it to the box's own depth
LEGS = 0.08
vm = Mesh(["TintVending", "VendingDark", "VendingSteel", "VendingPad"])
vm.box((0, LEGS + (H - LEGS) / 2, -0.015), (W, H - LEGS, D - 0.03), "TintVending")
vm.box((0, LEGS / 2, -0.03), (W - 0.08, LEGS, D - 0.12), "VendingDark")
# The window's frame: four bars round it, standing out, so the glass lies back in the door.
y0, y1 = win["y"] - win["height"] / 2, win["y"] + win["height"] / 2
bar = (W - win["width"]) / 2 - 0.005
for sx in (-1, 1):
    vm.box(
        (sx * (win["width"] / 2 + bar / 2), win["y"], FRONT + 0.014), (bar, win["height"] + 0.06, 0.028), "VendingDark"
    )
for y in (y0 - 0.015, y1 + 0.015):
    vm.box((0, y, FRONT + 0.014), (win["width"], 0.03, 0.028), "VendingDark")
# Below it: the coin and note panel on the right, the chute's flap along the bottom.
PANEL_Y = y0 - 0.16
vm.box((W / 2 - 0.17, PANEL_Y, FRONT + 0.006), (0.2, 0.2, 0.012), "VendingSteel")
vm.box((W / 2 - 0.2, PANEL_Y + 0.05, FRONT + 0.014), (0.1, 0.02, 0.006), "VendingDark")
vm.box((W / 2 - 0.11, PANEL_Y + 0.02, FRONT + 0.014), (0.02, 0.05, 0.006), "VendingDark")
vm.box((W / 2 - 0.17, PANEL_Y - 0.055, FRONT + 0.014), (0.08, 0.05, 0.006), "VendingDark")
vm.box((-0.12, PANEL_Y, FRONT + 0.004), (0.5, 0.16, 0.008), "VendingPad")
vm.box((-0.02, LEGS + 0.2, FRONT + 0.006), (0.74, 0.2, 0.012), "VendingSteel")
vm.box((-0.02, LEGS + 0.2, FRONT + 0.014), (0.66, 0.14, 0.006), "VendingDark")
vm.obj("Vending", parent=root)
for k, name in enumerate(("VendingDisplayA", "VendingDisplayB")):
    glass = Mesh(["VendingDisplay"])
    u0, u1 = k / 2, (k + 1) / 2
    hw = win["width"] / 2
    z = FRONT + 0.006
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
bn = Mesh(["BinBody", "BinLid", "BinHole"])
bn.box((0, (b["height"] - 0.22) / 2, 0), (b["width"] - 0.02, b["height"] - 0.22, b["depth"] - 0.02), "BinBody")
bn.box((0, b["height"] - 0.11, 0), (b["width"], 0.22, b["depth"]), "BinLid")
for sx in (-1, 1):
    bn.tube(
        (sx * 0.09, b["height"] - 0.11, b["depth"] / 2 - 0.02),
        (sx * 0.09, b["height"] - 0.11, b["depth"] / 2 - 0.0005),
        0.055,
        0.055,
        "BinHole",
        segs=10,
    )
# The holes' discs lie a hair proud of the lid: pulled inside the box by the check below.
for vert in bn.bm.verts:
    vert.co.z = min(vert.co.z, b["depth"] / 2)
bn.obj("RecycleBin", parent=root)


# ---------------------------------------------------------------------------- bicycle on its stand
def ring(mesh, centre, radius, half_width, thick, mat, segs=16, start=0.0, sweep=2 * math.pi):
    """A band in the plane x = const round `centre` (y, z): outer face, inner face and both sides."""
    cy, cz = centre
    is_closed = sweep >= 2 * math.pi - 1e-6
    n = segs if is_closed else segs + 1
    loops = []
    for k in range(n):
        a = start + sweep * k / segs
        c, s = math.cos(a), math.sin(a)
        loops.append(
            [
                mesh.bm.verts.new((x, cy + r * s, cz + r * c))
                for x, r in (
                    (-half_width, radius - thick),
                    (half_width, radius - thick),
                    (half_width, radius),
                    (-half_width, radius),
                )
            ]
        )
    for k in range(segs):
        p, q = loops[k], loops[(k + 1) % n]
        a = start + sweep * (k + 0.5) / segs
        out = (0, math.sin(a), math.cos(a))
        for i, facing in ((2, out), (0, tuple(-o for o in out)), (1, (1, 0, 0)), (3, (-1, 0, 0))):
            j = (i + 1) % 4
            mesh.face([p[i], p[j], q[j], q[i]], mat, facing=facing)


bike = S["bicycle"]
R = 0.33
HALF = bike["length"] / 2
# The mudguards reach 2.5 cm beyond the tyres.
ZF, ZR = HALF - R - 0.026, -(HALF - R - 0.026)
bk = Mesh(["TintBike", "BikeRubber", "BikeMetal", "BikeBasket", "BikeSaddle", "BikeReflector"])
for z in (ZF, ZR):
    ring(bk, (R, z), R, 0.019, 0.034, "BikeRubber", segs=18)
    ring(bk, (R, z), R - 0.034, 0.013, 0.016, "BikeMetal", segs=18)
    bk.tube((-0.05, R, z), (0.05, R, z), 0.02, 0.02, "BikeMetal", segs=6)
    # Spokes: crossed flat strips, enough to read as a wheel and not a hoop.
    for k in range(6):
        a = math.pi * k / 6
        dy, dz = math.sin(a) * (R - 0.045), math.cos(a) * (R - 0.045)
        bk.beam((0.008 * (-1) ** k, R - dy, z - dz), (0.008 * (-1) ** k, R + dy, z + dz), 0.005, "BikeMetal")
    # Mudguards.
    ring(bk, (R, z), R + 0.025, 0.026, 0.004, "BikeMetal", segs=9, start=math.radians(12), sweep=math.radians(165))
head_top, head_bot = Vector((0, 0.82, ZF - 0.2)), Vector((0, 0.6, ZF - 0.13))
bb = Vector((0, 0.28, -0.06))
seat_top = Vector((0, 0.74, -0.26))
# The low frame of a ママチャリ, its front fork, and the rear triangle.
for p0, p1, t in (
    (head_bot, bb + Vector((0, 0.03, 0)), 0.034),
    (head_bot + Vector((0, 0.1, -0.03)), bb + Vector((0, 0.16, -0.05)), 0.026),
    (bb, seat_top, 0.03),
    (head_bot, head_top, 0.036),
):
    bk.beam(p0, p1, t, "TintBike")
for sx in (-1, 1):
    x = Vector((sx * 0.05, 0, 0))
    bk.beam(bb + x * 0.6, Vector((0, R, ZR)) + x, 0.017, "TintBike")
    bk.beam(seat_top + Vector((sx * 0.015, -0.1, 0)), Vector((0, R, ZR)) + x, 0.014, "TintBike")
    bk.beam(head_bot + Vector((sx * 0.03, 0, 0)), Vector((0, R, ZF)) + x, 0.018, "TintBike")
# Saddle, handlebar with its grips, basket, carrier, chain case, cranks and pedals.
bk.beam(seat_top, seat_top + Vector((0, 0.09, -0.02)), 0.025, "BikeMetal")
bk.box((0, 0.86, -0.3), (0.2, 0.06, 0.24), "BikeSaddle")
bk.beam(head_top, head_top + Vector((0, 0.14, -0.04)), 0.024, "BikeMetal")
bar_y, bar_z = 0.98, ZF - 0.25
bk.beam((-0.16, bar_y, bar_z), (0.16, bar_y, bar_z), 0.02, "BikeMetal")
for sx in (-1, 1):
    bk.beam((sx * 0.16, bar_y, bar_z), (sx * (bike["width"] / 2 - 0.015), bar_y, bar_z - 0.2), 0.02, "BikeMetal")
    bk.beam(
        (sx * (bike["width"] / 2 - 0.03), bar_y, bar_z - 0.14),
        (sx * (bike["width"] / 2 - 0.018), bar_y, bar_z - 0.25),
        0.032,
        "BikeSaddle",
    )
bz0, bz1, by0, by1 = ZF - 0.1, ZF + 0.17, 0.72, 0.96
bk.box((0, by0, (bz0 + bz1) / 2), (0.28, 0.012, bz1 - bz0), "BikeBasket")
for sx in (-1, 1):
    bk.box((sx * 0.15, (by0 + by1) / 2, (bz0 + bz1) / 2), (0.01, by1 - by0, bz1 - bz0), "BikeBasket")
for z in (bz0, bz1):
    bk.box((0, (by0 + by1) / 2, z), (0.3, by1 - by0, 0.01), "BikeBasket")
bk.box((0, R + 0.4, ZR + 0.02), (0.13, 0.014, 0.34), "BikeMetal")
for sx in (-1, 1):
    bk.beam((sx * 0.06, R + 0.4, ZR), (sx * 0.06, R, ZR), 0.01, "BikeMetal")
bk.box((0.06, (bb.y + R) / 2, (bb.z + ZR) / 2), (0.02, 0.11, abs(ZR - bb.z) + 0.1), "BikeMetal")
bk.beam((0.085, bb.y, bb.z), (0.085, bb.y - 0.02, bb.z + 0.16), 0.02, "BikeMetal")
bk.beam((-0.085, bb.y, bb.z), (-0.085, bb.y + 0.02, bb.z - 0.16), 0.02, "BikeMetal")
bk.box((0.13, bb.y - 0.02, bb.z + 0.16), (0.08, 0.025, 0.07), "BikeRubber")
bk.box((-0.13, bb.y + 0.02, bb.z - 0.16), (0.08, 0.025, 0.07), "BikeRubber")
# The two-legged stand, down, under the rear hub; the reflector.
for sx in (-1, 1):
    bk.beam((sx * 0.05, R, ZR), (sx * 0.13, 0.012, ZR - 0.06), 0.016, "BikeMetal")
bk.beam((-0.13, 0.012, ZR - 0.06), (0.13, 0.012, ZR - 0.06), 0.018, "BikeMetal")
bk.box((0, R + 0.3, ZR - 0.3), (0.06, 0.04, 0.015), "BikeReflector")
bk.obj("ParkedBike", parent=root)

# ---------------------------------------------------------------------------- 軽ワゴン
k = S["kei"]
KW, KL, KH = k["width"] / 2, k["length"] / 2, k["height"]
WR = 0.28
SILL, BELT = 0.2, 0.95
SIDE = KW - 0.024  # the doors' skin; the arch, the tyre and the wheel stand out from it in steps
car = Mesh(["TintCar", "CarGlass", "CarTrim", "CarRubber", "CarWheel", "CarLamp", "CarTail", "CarPlate"])


def prism(mesh, outline, half, mat, top_half=None, y_from=0.0, y_to=1.0):
    """The side outline [(z, y)] (seen from +X, anticlockwise from the rear sill) drawn out across the
    car; above y_from the half width eases to top_half at y_to (tumblehome)."""

    def half_at(y):
        if top_half is None or y <= y_from:
            return half
        return half + (top_half - half) * min(1.0, (y - y_from) / (y_to - y_from))

    left = [mesh.bm.verts.new((half_at(y), y, z)) for z, y in outline]
    right = [mesh.bm.verts.new((-half_at(y), y, z)) for z, y in outline]
    mesh.face(left, mat, facing=(1, 0, 0))
    mesh.face(right, mat, facing=(-1, 0, 0))
    cz = sum(z for z, _ in outline) / len(outline)
    cy = sum(y for _, y in outline) / len(outline)
    for i in range(len(outline)):
        j = (i + 1) % len(outline)
        mid = ((outline[i][0] + outline[j][0]) / 2 - cz, (outline[i][1] + outline[j][1]) / 2 - cy)
        mesh.face([left[i], left[j], right[j], right[i]], mat, facing=(0, mid[1], mid[0]))


# The lower body to the beltline with its short bonnet, then the glasshouse and the roof.
prism(
    car,
    [
        (-KL + 0.02, SILL),
        (KL - 0.04, SILL),
        (KL - 0.02, 0.55),
        (KL - 0.07, 0.86),
        (KL - 0.16, 0.95),
        (KL - 0.5, 1.02),
        (-KL + 0.03, BELT + 0.05),
        (-KL + 0.02, 0.5),
    ],
    SIDE,
    "TintCar",
    top_half=SIDE - 0.02,
    y_from=0.6,
    y_to=1.0,
)
ROOF = KH - 0.09
ws0, ws1 = KL - 0.52, KL - 0.98  # the windscreen's foot and head (z)
prism(
    car,
    [(-KL + 0.05, BELT), (ws0, BELT + 0.05), (ws1, ROOF), (-KL + 0.14, ROOF)],
    KW - 0.035,
    "CarGlass",
    top_half=KW - 0.12,
    y_from=BELT,
    y_to=ROOF,
)
prism(
    car,
    [(-KL + 0.12, ROOF), (ws1 + 0.03, ROOF), (ws1 - 0.06, KH - 0.015), (-0.3, KH), (-KL + 0.26, KH - 0.02)],
    KW - 0.11,
    "TintCar",
    top_half=KW - 0.19,
    y_from=ROOF,
    y_to=KH,
)
# Pillars over the glass: painted bars from the beltline to the roof, leaning in with it.
for sx in (-1, 1):
    lo, hi = sx * (KW - 0.052), sx * (KW - 0.125)
    for z0, z1, t in (
        (ws0 - 0.03, ws1 - 0.02, 0.05),
        (0.12, 0.1, 0.06),
        (-0.62, -0.62, 0.06),
        (-KL + 0.09, -KL + 0.17, 0.09),
    ):
        car.beam((lo, BELT, z0), (hi, ROOF, z1), t, "TintCar")
for sx in (-1, 1):
    for z in (KL - 0.62, -KL + 0.55):
        # The arch: a dark disc a hair proud of the side; the wheel in it.
        car.tube((sx * (KW - 0.16), WR, z), (sx * (KW - 0.017), WR, z), WR + 0.05, WR + 0.05, "CarTrim", segs=14)
        car.tube((sx * (KW - 0.16), WR, z), (sx * (KW - 0.009), WR, z), WR, WR, "CarRubber", segs=14)
        car.tube((sx * (KW - 0.02), WR, z), (sx * KW, WR, z), WR * 0.66, WR * 0.62, "CarWheel", segs=10)
    # Head and tail lamps, the door mirrors, the door handles.
    car.box((sx * (KW - 0.17), 0.72, KL - 0.045), (0.24, 0.15, 0.07), "CarLamp")
    car.box((sx * (KW - 0.085), 0.98, -KL + 0.035), (0.11, 0.34, 0.05), "CarTail")
    car.box((sx * (SIDE - 0.004), 0.87, 0.2), (0.02, 0.025, 0.14), "CarTrim")
    car.box((sx * (SIDE - 0.004), 0.87, -0.5), (0.02, 0.025, 0.14), "CarTrim")
    car.box((sx * (KW - 0.0555), 1.04, ws0 - 0.16), (0.11, 0.13, 0.06), "TintCar")
car.box((0, 0.38, KL - 0.04), (KW * 1.5, 0.16, 0.06), "CarTrim")
car.box((0, 0.3, -KL + 0.03), (KW * 1.7, 0.13, 0.06), "CarTrim")
# Blank yellow plates (軽自動車の自家用は黄地), 330 × 165 mm.
car.box((0, 0.4, KL - 0.006), (0.33, 0.165, 0.012), "CarPlate")
car.box((0, 0.58, -KL + 0.012), (0.33, 0.165, 0.016), "CarPlate")
car.box((0, 0.14, 0), (KW * 1.7, 0.12, KL * 1.7), "CarTrim")
# The arches' discs reach under the road: flattened just above it, where the tyre hides them.
for vert in car.bm.verts:
    vert.co.y = max(vert.co.y, 0.0)
car.obj("KeiWagon", parent=root)


# ---------------------------------------------------------------------------- 鉢植え・プランター
def slab(mesh, centre, size, angle_x, mat):
    """A box turned by angle_x about X (its +Y towards +Z for a positive angle)."""
    mesh.box(centre, size, mat, rot=Matrix.Rotation(angle_x, 3, "X"))


def leaves(mesh, blobs, mat):
    """A bush: low-poly tufts, each (centre, radii)."""
    for centre, radii in blobs:
        mesh.ellipsoid(centre, radii, mat, segs=6, rows=4)


def soften(ob):
    """The leaves shaded round, the pot under them flat."""
    for poly in ob.data.polygons:
        poly.use_smooth = ob.data.materials[poly.material_index].name.startswith("Leaf")


p = S["pot"]
pt = Mesh(["TintPot", "PotSoil", "Leaf", "LeafDark"])
PR = p["width"] / 2 - 0.01
pt.tube((0, 0, 0), (0, 0.3, 0), PR - 0.04, PR, "TintPot", segs=12)
pt.tube((0, 0.29, 0), (0, 0.3, 0), PR - 0.015, PR - 0.015, "PotSoil", segs=12)
PH = p["height"]
leaves(
    pt,
    [
        ((-0.06, 0.42, 0.04), (0.12, 0.13, 0.12)),
        ((0.02, PH - 0.13, 0.0), (0.11, 0.13, 0.11)),
        ((0.09, 0.5, 0.06), (0.08, 0.1, 0.09)),
    ],
    "Leaf",
)
leaves(pt, [((0.07, 0.4, -0.05), (0.11, 0.12, 0.12)), ((-0.07, 0.54, -0.04), (0.09, 0.11, 0.1))], "LeafDark")
for vert in pt.bm.verts:
    vert.co.x = max(-p["width"] / 2, min(p["width"] / 2, vert.co.x))
    vert.co.z = max(-p["depth"] / 2, min(p["depth"] / 2, vert.co.z))
    vert.co.y = min(p["height"], vert.co.y)
soften(pt.obj("PotPlant", parent=root))

q = S["planter"]
pl = Mesh(["TintPot", "PotSoil", "Leaf", "LeafDark", "Flower"])
pl.box((0, 0.11, 0), (q["width"] - 0.01, 0.22, q["depth"] - 0.01), "TintPot")
pl.box((0, 0.215, 0), (q["width"] - 0.05, 0.012, q["depth"] - 0.05), "PotSoil")
leaves(pl, [((-0.2, 0.34, 0), (0.115, 0.15, 0.11)), ((0.08, 0.35, 0.01), (0.11, 0.16, 0.1))], "Leaf")
leaves(pl, [((-0.06, 0.32, -0.01), (0.11, 0.13, 0.1)), ((0.21, 0.32, 0), (0.11, 0.14, 0.11))], "LeafDark")
for x, y, z in ((-0.23, 0.47, 0.04), (-0.12, 0.41, 0.08), (0.05, 0.5, 0.03), (0.15, 0.4, 0.09), (0.24, 0.44, 0.04)):
    pl.ellipsoid((x, y, z), (0.028, 0.025, 0.028), "Flower", segs=5, rows=2)
soften(pl.obj("Planter", parent=root))

# ---------------------------------------------------------------------------- 室外機
a = S["aircon"]
UW, UH, UD = 0.78, 0.55, 0.26
UZ = a["depth"] / 2 - UD / 2 - 0.005  # its back 5 cm off the wall's pipe cover
FOOT = 0.06
ac = Mesh(["TintAircon", "AirconGrille", "AirconFoot", "PipeCover"])
ac.box((0, FOOT + UH / 2, UZ), (UW, UH, UD), "TintAircon")
for sx in (-1, 1):
    ac.box((sx * (UW / 2 - 0.08), FOOT / 2, UZ), (0.08, FOOT, UD - 0.02), "AirconFoot")
# The fan behind its round grille on the left, the vents and the valves on the right.
ac.tube(
    (-0.12, FOOT + UH / 2, UZ + UD / 2 - 0.004),
    (-0.12, FOOT + UH / 2, UZ + UD / 2 + 0.002),
    0.21,
    0.21,
    "AirconGrille",
    segs=20,
)
for k in range(5):
    ac.box((0.27, FOOT + 0.12 + k * 0.08, UZ + UD / 2 + 0.001), (0.16, 0.012, 0.004), "AirconGrille")
ac.box((UW / 2 - 0.05, FOOT + 0.14, UZ), (0.04, 0.1, UD * 0.6), "AirconGrille")
# The pipes in their cover: out of the unit's side and up the wall into the house.
PX = UW / 2 - 0.09
PZ = -a["depth"] / 2 + 0.035
ac.box((PX, FOOT + 0.2, (PZ + UZ - UD / 2) / 2), (0.08, 0.07, UZ - UD / 2 - PZ + 0.07), "PipeCover")
ac.box((PX, (FOOT + 0.2 + a["height"]) / 2, PZ), (0.08, a["height"] - FOOT - 0.2, 0.07), "PipeCover")
ac.obj("AirCon", parent=root)

# ---------------------------------------------------------------------------- ゴミ集積所
g = S["garbageNet"]
gn = Mesh(["TintNet"])
# A net gathered into a heap: wide and low, with a smaller fold over it.
NW, ND = g["width"] / 2 - 0.01, g["depth"] / 2 - 0.02
gn.loft(
    [
        (0, NW, ND, 0, 0),
        (0.06, NW * 0.96, ND * 0.95, 0, 0),
        (0.12, NW * 0.72, ND * 0.7, 0.03, -0.01),
        (0.15, NW * 0.3, ND * 0.3, 0.08, 0),
    ],
    10,
    "TintNet",
)
gn.loft(
    [
        (0.08, NW * 0.5, ND * 0.62, -0.2, 0.04),
        (0.16, NW * 0.42, ND * 0.5, -0.2, 0.03),
        (0.21, NW * 0.2, ND * 0.2, -0.17, 0.02),
    ],
    8,
    "TintNet",
)
gn.obj("GarbageNet", parent=root)

g = S["garbageBox"]
gb = Mesh(["TintNet", "NetFrame"])
GW, GD, GH = g["width"], g["depth"], g["height"]
T = 0.03
for sx in (-1, 1):
    for sz in (-1, 1):
        gb.box((sx * (GW / 2 - T / 2), GH / 2, sz * (GD / 2 - T / 2)), (T, GH, T), "NetFrame")
for y in (T / 2, GH - 0.06):
    gb.box((0, y, GD / 2 - T / 2), (GW, T, T), "NetFrame")
    gb.box((0, y, -GD / 2 + T / 2), (GW, T, T), "NetFrame")
# Mesh panels on four sides, the lid a little over the top.
gb.box((0, GH / 2 - 0.03, GD / 2 - 0.012), (GW - 2 * T, GH - 0.1, 0.01), "TintNet")
gb.box((0, GH / 2 - 0.03, -GD / 2 + 0.012), (GW - 2 * T, GH - 0.1, 0.01), "TintNet")
for sx in (-1, 1):
    gb.box((sx * (GW / 2 - 0.012), GH / 2 - 0.03, 0), (0.01, GH - 0.1, GD - 2 * T), "TintNet")
slab(gb, (0, GH - 0.03, 0.0), (GW, 0.02, GD - 0.02), 0.03, "TintNet")
gb.obj("GarbageBox", parent=root)

# ---------------------------------------------------------------------------- のぼり
n = S["nobori"]
fl = n["flag"]
POLE_X = -0.2
nb = Mesh(["NoboriBase", "NoboriMetal"])
nb.box((POLE_X, 0.09, 0), (0.3, 0.18, 0.3), "NoboriBase")
nb.tube((POLE_X, 0.18, 0), (POLE_X, n["height"] - 0.05, 0), 0.014, 0.012, "NoboriMetal", segs=8)
TOP = fl["bottom"] + fl["height"]
nb.beam((POLE_X, TOP, 0), (POLE_X + fl["width"] + 0.02, TOP, 0), 0.012, "NoboriMetal")
nb.obj("NoboriPole", parent=root)
for k, name in enumerate(("NoboriFlagA", "NoboriFlagB")):
    cloth = Mesh(["StreetsideSigns"])
    u0, _, u1, _ = sheet.uv(sheet.CELLS[f"nobori{'AB'[k]}"])
    x0, x1 = POLE_X + 0.01, POLE_X + 0.01 + fl["width"]
    y0, y1 = fl["bottom"], TOP - 0.005
    cloth.face(
        [(x0, y0, 0), (x1, y0, 0), (x1, y1, 0), (x0, y1, 0)],
        "StreetsideSigns",
        uvs=[(u0, 0), (u1, 0), (u1, 1), (u0, 1)],
        facing=(0, 0, 1),
    )
    cloth.obj(name, parent=root)

# ---------------------------------------------------------------------------- 立て看板（A 型）
b = S["standBoard"]
face = b["face"]
LEAN = math.atan(0.22 / 0.92)
BOARD = (b["width"] - 0.02, 0.92, 0.025)
CY, CZ = 0.49, 0.13
sb = Mesh(["BoardFrame"])
for sz in (-1, 1):
    slab(sb, (0, CY, sz * CZ), BOARD, -sz * LEAN, "BoardFrame")
sb.box((0, 0.93, 0), (b["width"] - 0.06, 0.02, 0.05), "BoardFrame")
sb.obj("StandBoard", parent=root)
normal = Vector((0, math.sin(LEAN), math.cos(LEAN)))
up = Vector((0, math.cos(LEAN), -math.sin(LEAN)))
centre = Vector((0, CY, CZ)) + normal * (BOARD[2] / 2 + 0.002) + up * ((face["y"] - CY) / math.cos(LEAN))
hw, hh = face["width"] / 2, face["height"] / 2
side = Vector((1, 0, 0))
bu0, bv0, bu1, bv1 = sheet.uv(sheet.CELLS["board"])
board_face = Mesh(["StreetsideSigns"])
board_face.face(
    [
        centre - side * hw - up * hh,
        centre + side * hw - up * hh,
        centre + side * hw + up * hh,
        centre - side * hw + up * hh,
    ],
    "StreetsideSigns",
    uvs=[(bu0, bv0), (bu1, bv0), (bu1, bv1), (bu0, bv1)],
    facing=tuple(normal),
)
board_face.obj("StandBoardFace", parent=root)

# ---------------------------------------------------------------------------- 郵便差出箱（印なし）
o = S["postbox"]
pb = Mesh(["PostRed", "PostSlot", "PostPlate", "PostFoot"])
BR = o["depth"] / 2 - 0.01
TOP_Y = o["height"] - BR
pb.box((0, 0.25, 0), (0.12, 0.5, 0.12), "PostFoot")
pb.box((0, (0.5 + TOP_Y) / 2, 0), (o["width"] - 0.02, TOP_Y - 0.5, 2 * BR), "PostRed")
# Its ends 2 mm inside the body's, whose sides they would share a plane with.
pb.tube((-(o["width"] / 2 - 0.012), TOP_Y, 0), (o["width"] / 2 - 0.012, TOP_Y, 0), BR, BR, "PostRed", segs=16)
for vert in pb.bm.verts:
    vert.co.y = max(vert.co.y, 0.0)
pb.box((0, TOP_Y - 0.06, BR + 0.004), (0.26, 0.03, 0.008), "PostSlot")
pb.box((0, TOP_Y - 0.26, BR + 0.004), (0.2, 0.14, 0.008), "PostPlate")
pb.obj("PostBox", parent=root)


# ---------------------------------------------------------------------------- on the printed sheet alone
SHEET = "StreetsideSigns"


class Printed(Mesh):
    """A part of one mesh on the printed sheet: `cell` quads show a cell of it, the rest one of its plain colours."""

    def __init__(self):
        super().__init__([SHEET])

    def quad(self, corners, cell, facing, part=(0.0, 0.0, 1.0, 1.0)):
        """corners: foot left, foot right, top right, top left as seen from the front; `part` of the cell."""
        u0, v0, u1, v1 = sheet.uv(sheet.CELLS[cell])
        pu0, pv0, pu1, pv1 = part
        a, b = u0 + (u1 - u0) * pu0, u0 + (u1 - u0) * pu1
        c, d = v0 + (v1 - v0) * pv0, v0 + (v1 - v0) * pv1
        self.face(corners, SHEET, uvs=[(a, c), (b, c), (b, d), (a, d)], facing=facing)

    def plain(self, colour, draw):
        """What `draw(mesh)` adds, in one of the sheet's plain colours."""
        before = set(self.bm.faces)
        draw(self)
        u0, v0, u1, v1 = sheet.uv(sheet.swatch_cell(colour))
        for f in self.bm.faces:
            if f in before:
                continue
            for loop in f.loops:
                loop[self.uv].uv = ((u0 + u1) / 2, (v0 + v1) / 2)


# 日よけ: the roller's box on the wall, the cloth down to the front bar, the valance hanging from it, and
# the two arms that hold the bar out. 3 m wide; the game stretches it to the shop's front.
aw = S["awning"]
AH = aw["width"] / 2
BACK, FRONT_Z = -aw["depth"] / 2, aw["depth"] / 2 - 0.012
ROLL_Y, BAR_Y = aw["height"] - 0.08, aw["bottom"] + 0.2
# Where the cloth's cell folds over the bar (streetside_textures.py awning: its seam).
SEAM = 0.18
for name, cell in (("AwningRed", "awningRed"), ("AwningGreen", "awningGreen"), ("AwningPlain", "awningPlain")):
    ob = Printed()
    ob.plain("metal", lambda m: m.box((0, ROLL_Y, BACK + 0.07), (2 * AH, 0.15, 0.14), SHEET))
    top = [(-AH, BAR_Y, FRONT_Z), (AH, BAR_Y, FRONT_Z), (AH, ROLL_Y, BACK + 0.14), (-AH, ROLL_Y, BACK + 0.14)]
    ob.quad(top, cell, (0, 1, 0.5), (0, SEAM, 1, 1))
    hem = [(-AH, aw["bottom"], FRONT_Z), (AH, aw["bottom"], FRONT_Z), (AH, BAR_Y, FRONT_Z), (-AH, BAR_Y, FRONT_Z)]
    ob.quad(hem, cell, (0, 0, 1), (0, 0, 1, SEAM))
    ob.plain("metal", lambda m: m.box((0, BAR_Y - 0.02, FRONT_Z - 0.03), (2 * AH - 0.04, 0.035, 0.035), SHEET))
    for sx in (-1, 1):
        # The folding arm, its elbow a little in from the cloth's side.
        wall, elbow = (sx * (AH - 0.35), ROLL_Y - 0.12, BACK + 0.04), (sx * (AH - 0.12), ROLL_Y - 0.24, 0.0)
        hand = (sx * (AH - 0.3), BAR_Y - 0.02, FRONT_Z - 0.03)
        ob.plain("steel", lambda m, a=wall, b=elbow, c=hand: (m.beam(a, b, 0.028, SHEET), m.beam(b, c, 0.028, SHEET)))
    ob.obj(name, parent=root)

# シャッター: the curtain between its rails, the roller's box over it. Its back is the wall.
sh = S["shutter"]
SW, SB, CURTAIN = sh["width"] / 2, -sh["depth"] / 2, sh["curtain"]
st = Printed()
st.quad(
    [
        (-SW + 0.06, 0, SB + 0.05),
        (SW - 0.06, 0, SB + 0.05),
        (SW - 0.06, CURTAIN, SB + 0.05),
        (-SW + 0.06, CURTAIN, SB + 0.05),
    ],
    "shutter",
    (0, 0, 1),
)
for sx in (-1, 1):
    st.plain("metal", lambda m, x=sx: m.box((x * (SW - 0.035), CURTAIN / 2, SB + 0.04), (0.07, CURTAIN, 0.08), SHEET))
st.plain(
    "metal",
    lambda m: m.box((0, (CURTAIN + sh["height"]) / 2, 0), (2 * SW, sh["height"] - CURTAIN, sh["depth"] - 0.002), SHEET),
)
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
        mesh.plain("brown", lambda m: m.beam(foot, tip, 0.014, SHEET))
    mesh.quad(
        [
            (x - w / 2, y - dy, z + dz),
            (x + w / 2, y - dy, z + dz),
            (x + w / 2, y + dy, z - dz),
            (x - w / 2, y + dy, z - dz),
        ],
        cell,
        (0, 0, 1),
    )


fruit = Printed()
# The stand under its green cloth, and the higher step behind.
fruit.plain("greenCloth", lambda m: m.box((0, 0.2, 0), (go["width"] - 0.02, 0.4, go["depth"] - 0.02), SHEET))
fruit.plain("greenCloth", lambda m: m.box((0, 0.465, -GD2 / 2), (go["width"] - 0.03, 0.13, GD2 - 0.03), SHEET))
FRUITS = (("orange", "red", "paleGreen"), ("yellow", "leaf", "purple"))
for row, (base_y, cz) in enumerate(((0.4, GD2 / 2), (0.53, -GD2 / 2))):
    for col in range(3):
        cx = (col - 1) * 0.295
        half, deep, tall = 0.135, GD2 / 2 - 0.02, 0.12
        for z, facing in ((cz + deep, (0, 0, 1)), (cz - deep, (0, 0, -1))):
            fruit.quad(
                [
                    (cx - half, base_y, z),
                    (cx + half, base_y, z),
                    (cx + half, base_y + tall, z),
                    (cx - half, base_y + tall, z),
                ],
                "crate",
                facing,
            )
        for x, facing in ((cx - half, (-1, 0, 0)), (cx + half, (1, 0, 0))):
            fruit.quad(
                [
                    (x, base_y, cz - deep),
                    (x, base_y, cz + deep),
                    (x, base_y + tall, cz + deep),
                    (x, base_y + tall, cz - deep),
                ],
                "crate",
                facing,
            )
        for i in range(3):
            for j in range(3):
                at = (cx + (i - 1) * 0.083, base_y + tall - 0.005, cz + (j - 1) * 0.078)
                fruit.plain(
                    FRUITS[row][col], lambda m, c=at: m.ellipsoid(c, (0.044, 0.04, 0.042), SHEET, segs=5, rows=3)
                )
price(fruit, "cardPrice", (-0.295, 0.64, GD2 - 0.12), 0.16, 0.1)
price(fruit, "cardPrice", (0.295, 0.64, GD2 - 0.12), 0.16, 0.1)
price(fruit, "cardSale", (0, 0.83, -GD2 / 2), 0.3, 0.19, 0.12)
fruit.obj("GoodsFruit", parent=root)

wagon = Printed()
for sx in (-1, 1):
    for sz in (-1, 1):
        foot = (sx * (GW2 - 0.04), 0.0, sz * (GD2 - 0.04))
        wagon.plain("metal", lambda m, p=foot: m.beam((p[0], 0.06, p[2]), (p[0], 0.72, p[2]), 0.025, SHEET))
        wagon.plain("dark", lambda m, p=foot: m.box((p[0], 0.03, p[2]), (0.03, 0.06, 0.05), SHEET))
wagon.plain("white", lambda m: m.box((0, 0.6, 0), (go["width"] - 0.04, 0.22, go["depth"] - 0.04), SHEET))
wagon.plain("metal", lambda m: m.box((0, 0.25, 0), (go["width"] - 0.08, 0.02, go["depth"] - 0.08), SHEET))
GOODS = ("red", "blue", "yellow", "cardboard", "paleGreen", "orange", "purple", "white", "brown", "leaf")
for k in range(10):
    i, j = k % 5, k // 5
    tall = 0.07 + 0.035 * ((k * 7) % 4)
    at = ((i - 2) * 0.162, 0.71 + tall / 2, (j - 0.5) * 0.25)
    turn = Matrix.Rotation(0.18 * ((k * 5) % 3 - 1), 3, "Y")
    wagon.plain(GOODS[k], lambda m, c=at, h=tall, r=turn: m.box(c, (0.13, h, 0.19), SHEET, rot=r))
for k in range(3):
    at = ((k - 1) * 0.26, 0.36, 0)
    wagon.plain("cardboard", lambda m, c=at: m.box(c, (0.23, 0.2, 0.34), SHEET))
price(wagon, "cardSale", (0, 0.6, GD2 - 0.012), 0.34, 0.17, 0.0)
price(wagon, "cardPrice", (-0.26, 0.86, 0.06), 0.15, 0.1)
wagon.obj("GoodsWagon", parent=root)

# 店じまい: the display still occupies its place on the pavement after the stock is put away.
cover = Printed()
for sx in (-1, 1):
    for sz in (-1, 1):
        foot = (sx * (GW2 - 0.055), 0.07, sz * (GD2 - 0.055))
        cover.plain("dark", lambda m, p=foot: m.box(p, (0.045, 0.14, 0.05), SHEET))


def drape(mesh):
    """A slightly sagging canvas with a gathered hem and a pair of ties."""
    rim = [(GW2, GD2), (-GW2, GD2), (-GW2, -GD2), (GW2, -GD2)]
    levels = [(0.12, 0.0), (0.22, 0.023), (0.66, 0.012), (0.726, 0.04)]
    for a, b in zip(rim, rim[1:] + rim[:1], strict=True):
        normal = (a[0] + b[0], 0, a[1] + b[1])
        previous = []
        for i in range(13):
            t = i / 12
            fold = (1 - math.cos(t * math.tau * 6)) * 0.006
            edge = []
            for j, (y, inset) in enumerate(levels):
                pad = inset + fold * (1 - j / 3)
                x = (a[0] * (1 - t) + b[0] * t) * (1 - pad / GW2)
                z = (a[1] * (1 - t) + b[1] * t) * (1 - pad / GD2)
                edge.append((x, y - (fold if j == 0 else 0), z))
            if previous:
                for j in range(3):
                    mesh.face([previous[j], edge[j], edge[j + 1], previous[j + 1]], SHEET, facing=normal)
                mesh.face([previous[-1], edge[-1], (0, 0.716, 0)], SHEET, facing=(0, 1, 0))
            previous = edge


cover.plain("greenCloth", drape)
for sign in (-1, 1):
    x = sign * GW2 * 0.62
    cover.plain("dark", lambda m, x=x: m.box((x, 0.725, 0), (0.028, 0.007, 2 * (GD2 - 0.037)), SHEET))
    for side in (-1, 1):
        strap = [
            (x, y, side * (GD2 - inset)) for y, inset in ((0.13, 0.006), (0.22, 0.021), (0.66, 0.01), (0.725, 0.037))
        ]
        for a, b in zip(strap, strap[1:], strict=False):
            cover.plain("dark", lambda m, a=a, b=b: m.beam(a, b, 0.012, SHEET))
cover.obj("GoodsCovered", parent=root)

# 歩行者用の柵: one panel of white pipes, three rails between two posts, the ends bent round to the ground rail.
fe = S["fence"]
FW, FT = fe["width"] / 2 - 0.022, fe["height"] - 0.022
fence = Printed()
for y, r in ((FT, 0.0215), (0.5, 0.014), (0.22, 0.014)):
    fence.plain("white", lambda m, y=y, r=r: m.tube((-FW, y, 0), (FW, y, 0), r, r, SHEET, segs=6, caps=False))
for x, y0, r in ((-FW, 0.2, 0.0215), (FW, 0.2, 0.0215), (-FW * 0.72, 0.0, 0.03), (FW * 0.72, 0.0, 0.03)):
    fence.plain("white", lambda m, x=x, y=y0, r=r: m.tube((x, y, 0), (x, FT, 0), r, r, SHEET, segs=6, caps=False))
fence.obj("Fence", parent=root)

# 工事: a line of cones joined by bars on the lane's side, and the 工事中 board facing the traffic that comes to it
# (−Z), a sandbag on its foot.
rw = S["roadworks"]
RL, CONE_H = rw["length"] / 2, 0.7
works = Printed()
FIRST = RL - 0.2 - (rw["cones"] - 1) * rw["pitch"]
for k in range(rw["cones"]):
    cz = FIRST + k * rw["pitch"]
    works.plain("dark", lambda m, z=cz: m.box((0, 0.02, z), (0.38, 0.04, 0.38), SHEET))
    # Red with two white bands: five rings up the cone.
    for (y0, r0), (y1, r1), colour in (
        ((0.04, 0.145), (0.2, 0.115), "coneRed"),
        ((0.2, 0.115), (0.32, 0.092), "white"),
        ((0.32, 0.092), (0.42, 0.073), "coneRed"),
        ((0.42, 0.073), (0.54, 0.05), "white"),
        ((0.54, 0.05), (CONE_H, 0.024), "coneRed"),
    ):
        works.plain(
            colour,
            lambda m, z=cz, a=y0, b=y1, p=r0, q=r1: m.tube((0, a, z), (0, b, z), p, q, SHEET, segs=10, caps=False),
        )
    works.plain("coneRed", lambda m, z=cz: m.tube((0, CONE_H - 0.002, z), (0, CONE_H, z), 0.024, 0.02, SHEET, segs=10))
    is_last = k == rw["cones"] - 1
    if is_last:
        continue
    # The bar's rings sit on the cones' necks; its four sides carry the stripes.
    y, z0, z1, t = 0.6, cz, cz + rw["pitch"], 0.018
    works.quad([(t, y - t, z1), (t, y - t, z0), (t, y + t, z0), (t, y + t, z1)], "bar", (1, 0, 0))
    works.quad([(-t, y - t, z0), (-t, y - t, z1), (-t, y + t, z1), (-t, y + t, z0)], "bar", (-1, 0, 0))
    works.quad([(-t, y + t, z0), (-t, y + t, z1), (t, y + t, z1), (t, y + t, z0)], "bar", (0, 1, 0))
    works.quad([(-t, y - t, z0), (-t, y - t, z1), (t, y - t, z1), (t, y - t, z0)], "bar", (0, -1, 0))
# The board stands in a low frame, leaning back 5°, 1,400 x 550 mm.
SIGN_Z, SIGN_W, SIGN_H, SIGN_LEAN = -RL + 0.06, 0.55 / 2, 1.38, math.radians(5)
foot_y = 0.03
head_y, head_z = foot_y + SIGN_H * math.cos(SIGN_LEAN), SIGN_Z + SIGN_H * math.sin(SIGN_LEAN)
works.quad(
    [(SIGN_W, foot_y, SIGN_Z), (-SIGN_W, foot_y, SIGN_Z), (-SIGN_W, head_y, head_z), (SIGN_W, head_y, head_z)],
    "worksSign",
    (0, 0.1, -1),
)
works.plain(
    "steel",
    lambda m: m.face(
        [
            (-SIGN_W, foot_y, SIGN_Z + 0.012),
            (SIGN_W, foot_y, SIGN_Z + 0.012),
            (SIGN_W, head_y, head_z + 0.012),
            (-SIGN_W, head_y, head_z + 0.012),
        ],
        SHEET,
        facing=(0, -0.1, 1),
    ),
)
for sx in (-1, 1):
    x = sx * (SIGN_W - 0.02)
    works.plain(
        "steel", lambda m, x=x: m.beam((x, head_y * 0.7, head_z - 0.02), (x, 0.015, SIGN_Z + 0.5), 0.025, SHEET)
    )
    works.plain("steel", lambda m, x=x: m.beam((x, 0.015, SIGN_Z), (x, 0.015, SIGN_Z + 0.52), 0.028, SHEET))
works.plain("sand", lambda m: m.ellipsoid((0, 0.07, SIGN_Z + 0.36), (0.25, 0.07, 0.13), SHEET, segs=8, rows=4))
works.obj("Roadworks", parent=root)

# 駐輪ラック: two rails on the ground along the row and, for each place, a channel and two hoops for the wheel that
# goes in, along the bicycle as the game stands it there (kerbsidePlan.ts fitRack: its nose to the back, −Z).
br = S["bikeRack"]
rack = Printed()
for z in (-0.5, 0.1):
    rack.plain("steel", lambda m, z=z: m.box((0, 0.015, z), (br["width"] - 0.6, 0.03, 0.05), SHEET))
heading = math.pi - br["turn"]
ahead = Vector((math.sin(heading), 0, math.cos(heading)))
aside = Vector((math.cos(heading), 0, -math.sin(heading)))
# The front wheel's middle, from the bicycle's (above: ZF).
WHEEL = bike["length"] / 2 - 0.33 - 0.026
for k in range(br["bikes"]):
    place = Vector(((k - (br["bikes"] - 1) / 2) * br["pitch"], 0, 0))
    hub = place + ahead * WHEEL + Vector((0, 0.012, 0))
    for sx in (-1, 1):
        # Either side of a wheel 4 cm wide: a low hoop, up, over and down again.
        a0, a1 = hub - ahead * 0.24 + aside * sx * 0.035, hub + ahead * 0.24 + aside * sx * 0.035
        t0, t1 = a0 + ahead * 0.06 + Vector((0, 0.42, 0)), a1 - ahead * 0.06 + Vector((0, 0.42, 0))
        for p, q in ((a0, t0), (t0, t1), (t1, a1)):
            rack.plain("metal", lambda m, p=p, q=q: m.tube(p, q, 0.011, 0.011, SHEET, segs=5, caps=False))
    for sx in (-1, 1):
        p = hub - ahead * 0.32 + aside * sx * 0.03 + Vector((0, 0.03, 0))
        q = hub + ahead * 0.28 + aside * sx * 0.03 + Vector((0, 0.03, 0))
        rack.plain("steel", lambda m, p=p, q=q: m.beam(p, q, 0.014, SHEET))
rack.obj("BikeRack", parent=root)

# タクシーのりば: the pole in its round foot, the board on it printed on both faces (±Z).
tx = S["taxiSign"]
BOARD, TOP_OF = tx["board"] / 2, tx["height"] - 0.03
taxi = Printed()
taxi.plain("dark", lambda m: m.tube((0, 0, 0), (0, 0.05, 0), 0.145, 0.135, SHEET, segs=14))
taxi.plain("metal", lambda m: m.tube((0, 0.05, 0), (0, tx["height"], 0), 0.03, 0.03, SHEET, segs=10))
taxi.plain("white", lambda m: m.box((0, TOP_OF - BOARD, 0), (2 * BOARD, 2 * BOARD, 0.07), SHEET))
for z, s in ((0.037, 1), (-0.037, -1)):
    foot, head_of = TOP_OF - 2 * BOARD, TOP_OF
    taxi.quad(
        [(-s * BOARD, foot, z), (s * BOARD, foot, z), (s * BOARD, head_of, z), (-s * BOARD, head_of, z)],
        "taxi",
        (0, 0, s),
    )
taxi.obj("TaxiSign", parent=root)

# 周辺案内図: the board in its frame between two posts, the map on its front.
mb = S["mapBoard"]
mf = mb["face"]
MW, MF, MC = mb["width"] / 2, mf["width"] / 2, mf["bottom"] + mf["height"] / 2
board_map = Printed()
for sx in (-1, 1):
    board_map.plain(
        "dark", lambda m, x=sx * (MW - 0.04): m.box((x, mb["height"] / 2, 0), (0.08, mb["height"], 0.08), SHEET)
    )
board_map.plain("dark", lambda m: m.box((0, MC, 0), (2 * MW - 0.16, mf["height"] + 0.08, 0.06), SHEET))
board_map.plain("steel", lambda m: m.box((0, mb["height"] - 0.015, 0.01), (2 * MW, 0.03, mb["depth"] - 0.03), SHEET))
Z_MAP = 0.033
board_map.quad(
    [
        (-MF, mf["bottom"], Z_MAP),
        (MF, mf["bottom"], Z_MAP),
        (MF, mf["bottom"] + mf["height"], Z_MAP),
        (-MF, mf["bottom"] + mf["height"], Z_MAP),
    ],
    "map",
    (0, 0, 1),
)
board_map.obj("MapBoard", parent=root)

# ---------------------------------------------------------------------------- カーブミラー
m = S["mirrorPole"]
mp = Mesh(["MirrorOrange", "MirrorDark"])
mp.tube((0, 0, 0), (0, 0.12, 0), 0.048, 0.048, "MirrorDark", segs=12)
mp.tube((0, 0.12, 0), (0, m["height"] - 0.04, 0), 0.038, 0.038, "MirrorOrange", segs=12)
mp.tube((0, m["height"] - 0.04, 0), (0, m["height"], 0), 0.046, 0.04, "MirrorOrange", segs=12)
mirror_pole = mp.obj("MirrorPole", parent=root)

f = S["mirrorFace"]
mi = f["mirror"]
RIM = mi["diameter"] / 2 + 0.03
MY = mi["bottom"] + RIM
OUT_Z = mi["out"]
# The bar across the pole that the mirrors hang from, with its clamp: the pole's child, drawn with it.
bar = Mesh(["MirrorOrange", "MirrorDark"])
bar.tube((0, MY - 0.07, 0), (0, MY + 0.07, 0), 0.05, 0.05, "MirrorDark", segs=12)
bar.beam((-mi["aside"], MY, 0), (mi["aside"], MY, 0), 0.04, "MirrorOrange")
bar.obj("MirrorBar", parent=mirror_pole)
mh = Mesh(["MirrorOrange", "MirrorDark"])
# The mirror's clamp on the bar, its stub arm, and its housing.
mh.tube((0, MY - 0.05, 0), (0, MY + 0.05, 0), 0.035, 0.035, "MirrorDark", segs=8)
mh.beam((0, MY, 0), (0, MY, OUT_Z - 0.08), 0.05, "MirrorOrange")
mh.tube((0, MY, OUT_Z - 0.1), (0, MY, OUT_Z), RIM - 0.12, RIM, "MirrorOrange", segs=24)
mh.obj("MirrorHead", parent=root)
# The glass is a convex mirror (道路反射鏡 are 凸面鏡): a dome DOME deep over its φ800 mm, and on it the
# normals of a sphere whose edge leans NORMAL_EDGE from the axis. Why the normals lean more than the dome:
# the game reflects only the sky's environment, not the street, so the real curve (R 3 m or so, under 8° at
# the edge) would show a flat, even patch of sky; leaning 30° the reflection takes in the sky, the horizon
# and the ground as a bent band, the wide-angle look of a curve mirror, and its edge darkens with it.
glass = Mesh(["MirrorGlass"])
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
glass_ob = glass.obj("MirrorGlass", parent=root, smooth=True)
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
    ("KeiWagon", "kei"),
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

if PREVIEW:
    os.makedirs(PREVIEW, exist_ok=True)
    # The tints as the game would give them.
    for name, colour in (
        ("TintVending", 0xC8D4DA),
        ("TintBike", 0x37597A),
        ("TintCar", 0xCFC6B4),
        ("TintPot", 0xA65A38),
        ("TintAircon", 0xE6E3D8),
        ("TintNet", 0x2F6FB5),
    ):
        pc.MAT[name].node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = pc.lin(colour)
    cam = pc.preview_setup(lens=40, ground=12.0)
    objs = {o.name: o for o in pc.scene().objects}
    for name in ("VendingDisplayB",):
        objs[name].location.x = 1.1
    objs["RecycleBin"].location.x = 0.8
    objs["ParkedBike"].location.x = -2.2
    objs["KeiWagon"].location.x = -4.6
    # The things before the buildings in a row behind the others, the mirror at its end.
    for name, x in (
        ("PotPlant", 0.0),
        ("Planter", 0.6),
        ("AirCon", 1.5),
        ("GarbageNet", 2.6),
        ("GarbageBox", 4.0),
        ("NoboriPole", 5.2),
        ("NoboriFlagA", 5.2),
        ("StandBoard", 6.2),
        ("StandBoardFace", 6.2),
        ("PostBox", 7.0),
        ("MirrorPole", 8.2),
        ("MirrorHead", 8.2),
        ("MirrorGlass", 8.2),
    ):
        objs[name].location = (x, 0, -3.0)
    objs["NoboriFlagB"].location = (5.8, 0, -3.0)
    for name, (x, z) in {
        "AwningRed": (-8.0, -6.0),
        "AwningGreen": (-4.6, -6.0),
        "AwningPlain": (-1.2, -6.0),
        "Shutter": (2.4, -6.4),
        "GoodsFruit": (-7.4, -5.9),
        "GoodsWagon": (-4.6, -5.9),
        "GoodsCovered": (-2.4, -5.9),
        "Fence": (5.0, 4.0),
        "Roadworks": (7.4, 3.0),
        "BikeRack": (14.0, 0.0),
        "TaxiSign": (18.6, 0.4),
        "MapBoard": (20.4, 0.0),
    }.items():
        objs[name].location = (x, 0, z)
    for view, (eye, target) in {
        "streetside": ((3.4, 1.9, 6.4), (3.4, 1.0, -3.0)),
        "shops": ((-2.4, 2.6, 1.0), (-3.0, 1.7, -6.0)),
        "goods": ((-6.0, 1.5, -3.0), (-6.0, 0.6, -5.9)),
        "station": ((17.6, 1.7, 5.4), (17.0, 1.0, 0.0)),
        "works": ((4.2, 1.6, -1.6), (6.4, 0.6, 2.4)),
        "plants": ((0.3, 1.3, -0.6), (0.3, 0.35, -3.0)),
        "mirror": ((5.6, 1.7, 2.6), (8.2, 1.9, -3.0)),
        "vending": ((0.9, 1.5, 3.4), (0.3, 0.95, 0.0)),
        "bike": ((-0.6, 1.3, 2.2), (-2.2, 0.55, 0.0)),
        "kei-front": ((-1.2, 1.7, 5.0), (-4.6, 0.8, 0.0)),
        "kei-rear": ((-8.2, 1.9, -4.4), (-4.6, 0.8, 0.0)),
    }.items():
        pc.render(cam, os.path.join(PREVIEW, f"kerbside-{view}.png"), eye, target)
