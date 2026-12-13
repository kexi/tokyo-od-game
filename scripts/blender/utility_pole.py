# 配電柱 (concrete distribution pole) for TOKYO OPEN DRIVE: the pole of Tokyo's residential streets
# with its 高圧 腕金 and pin insulators, the 低圧 rack, the 通信線 clamps, a 柱上変圧器 and a
# 通信線の接続箱 that only some poles carry, and a plain pole for the distance.
#
#   nix develop .#blender -c blender --background --factory-startup \
#     --python scripts/blender/utility_pole.py -- public/models/utility_pole.glb [preview-dir]
#
# Dimensions come from assets/poles/pole.json (written from src/world/utilityPoleSpec.ts, the
# definition the game also hangs the wires by). Why not constants here: the wire holds were once
# going to be written both here and in the game, and two copies drift. No company name, logo or
# pole number plate text is drawn.
#
# Game coordinates: +Y up, ground at y = 0, the pole's axis at x = z = 0, +Z towards the
# carriageway (the 腕金 lies across the road), the wires run along ±X. Exported with
# export_yup=False. Nodes under the root `UtilityPole`, one material each (or two for the band), so
# the game draws each as one InstancedMesh:
# - PoleBody: the tapered concrete shaft with its top cap.
# - PoleBand: the yellow-and-black diagonal sleeve near the ground (two materials).
# - PoleHardware: 腕金, its braces, the 低圧 rack and the 通信 clamps, the 足場ボルト.
# - PoleInsulators: the three 高圧 pin insulators and the 低圧 spool insulators.
# - PoleTransformer: the 柱上変圧器 with its hanger and bushings (only on some poles).
# - PoleClosure: the 接続箱 on the upper 通信 cable (only on some poles).
# - PoleFar: a 6-sided shaft and a plain arm, for poles beyond the near distance.
import hashlib
import json
import math
import os
import sys

from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import police_common as pc  # noqa: E402
from police_common import Mesh, empty, log, material  # noqa: E402

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
OUT = os.path.abspath(ARGS[0]) if ARGS else os.path.join(pc.ROOT, "public", "models", "utility_pole.glb")
PREVIEW = os.path.abspath(ARGS[1]) if len(ARGS) > 1 else None

with open(os.path.join(pc.ROOT, "assets", "poles", "pole.json"), "rb") as f:
    SPEC_BYTES = f.read()
S = json.loads(SPEC_BYTES)

H = S["height"]
R_TOP = S["radiusTop"]
R_GROUND = S["radiusGround"]


def radius_at(y):
    """Shaft radius at height y (linear taper from the ground to the top)."""
    return R_GROUND + (R_TOP - R_GROUND) * (y / H)


pc.reset()
material("Concrete", 0xB9B7B1, roughness=0.85)
material("BandYellow", 0xE8B90E, roughness=0.6)
material("BandBlack", 0x1E1E1E, roughness=0.6)
material("Steel", 0x7E8387, metallic=0.6, roughness=0.5)
material("Porcelain", 0xD9DCDA, roughness=0.3)
material("Tank", 0x9AA2A4, metallic=0.3, roughness=0.55)
material("Closure", 0x3A3D40, roughness=0.6)
root = empty("UtilityPole")

# ---------------------------------------------------------------------------- shaft
SEGS = 14
body = Mesh(["Concrete"])
body.tube((0, -0.3, 0), (0, H, 0), radius_at(-0.3), R_TOP, "Concrete", segs=SEGS)
body.obj("PoleBody", parent=root, smooth=True)

# ---------------------------------------------------------------------------- striped sleeve
# Diagonal stripes from quads: each quad takes the colour of the stripe its centre falls in.
band = Mesh(["BandYellow", "BandBlack"])
b = S["band"]
AROUND, ROWS = 20, 26
rings = []
for j in range(ROWS + 1):
    y = b["from"] + (b["to"] - b["from"]) * j / ROWS
    r = radius_at(y) + b["pad"]
    rings.append(
        [
            band.bm.verts.new((r * math.cos(2 * math.pi * k / AROUND), y, r * math.sin(2 * math.pi * k / AROUND)))
            for k in range(AROUND)
        ]
    )
for j in range(ROWS):
    for k in range(AROUND):
        n = (k + 1) % AROUND
        yc = b["from"] + (b["to"] - b["from"]) * (j + 0.5) / ROWS
        stripe = math.floor((yc + (k + 0.5) / AROUND * 2 * b["stripe"]) / b["stripe"]) % 2
        f = band.face([rings[j][k], rings[j + 1][k], rings[j + 1][n], rings[j][n]], ["BandYellow", "BandBlack"][stripe])
        f.tag = True
        f.normal_update()
        centre = f.calc_center_median()
        if f.normal.dot(centre - Vector((0, centre.y, 0))) < 0:
            f.normal_flip()
band.obj("PoleBand", parent=root, smooth=True)

# ---------------------------------------------------------------------------- hardware
hw = Mesh(["Steel"])
hi = S["high"]
arm_z0 = hi["armCentre"] - hi["armLength"] / 2
arm_z1 = hi["armCentre"] + hi["armLength"] / 2
# 腕金: a 75 × 75 angle, modelled as a box, held by a band and two diagonal braces.
hw.box((0, hi["armY"], hi["armCentre"]), (0.075, 0.075, hi["armLength"]), "Steel")
hw.tube(
    (0, hi["armY"] - 0.06, 0),
    (0, hi["armY"] + 0.06, 0),
    radius_at(hi["armY"]) + 0.012,
    radius_at(hi["armY"]) + 0.012,
    "Steel",
    segs=10,
)
for z_end in (arm_z0 + 0.15, arm_z1 - 0.15):
    hw.beam((0, hi["armY"] - 0.55, 0), (0, hi["armY"] - 0.03, z_end * 0.75), 0.03, "Steel")
hw.tube(
    (0, hi["armY"] - 0.6, 0),
    (0, hi["armY"] - 0.5, 0),
    radius_at(hi["armY"] - 0.55) + 0.01,
    radius_at(hi["armY"] - 0.55) + 0.01,
    "Steel",
    segs=10,
)
# 低圧 rack: a vertical bar on a bracket on the road side.
lo = S["low"]
rack_top = max(lo["y"]) + 0.12
rack_bot = min(lo["y"]) - 0.12
hw.box((0, (rack_top + rack_bot) / 2, lo["z"]), (0.05, rack_top - rack_bot, 0.025), "Steel")
for y in (rack_top - 0.05, rack_bot + 0.05):
    hw.beam((0, y, 0), (0, y, lo["z"]), 0.035, "Steel")
# 通信 clamps: a short arm per cable.
co = S["comm"]
for y in co["y"]:
    hw.beam((0, y, 0), (0, y, co["z"] + 0.04), 0.04, "Steel")
    hw.box((0, y, co["z"]), (0.12, 0.06, 0.05), "Steel")
# 足場ボルト: alternating sides, at right angles to the arm (along ±X), up to below the rack.
st = S["steps"]
y = st["from"]
k = 0
while y < rack_bot - 0.3:
    side = 1 if k % 2 == 0 else -1
    r = radius_at(y)
    hw.tube((side * (r - 0.02), y, 0), (side * (r + st["length"]), y, 0), st["radius"], st["radius"], "Steel", segs=6)
    y += st["pitch"]
    k += 1
hw.obj("PoleHardware", parent=root)

# ---------------------------------------------------------------------------- insulators
ins = Mesh(["Porcelain"])
top_of_arm = hi["armY"] + 0.0375
for z in hi["z"]:
    # A pin insulator: pin, then two sheds narrowing to the wire's groove.
    ins.tube((0, top_of_arm, z), (0, top_of_arm + 0.05, z), 0.012, 0.012, "Porcelain", segs=8)
    ins.tube((0, top_of_arm + 0.04, z), (0, top_of_arm + 0.09, z), 0.065, 0.045, "Porcelain", segs=10)
    ins.tube((0, top_of_arm + 0.09, z), (0, top_of_arm + hi["insulator"], z), 0.05, 0.035, "Porcelain", segs=10)
for y in lo["y"]:
    ins.tube((0, y - 0.035, lo["z"] + 0.03), (0, y + 0.035, lo["z"] + 0.03), 0.03, 0.03, "Porcelain", segs=8)
ins.obj("PoleInsulators", parent=root, smooth=True)

# ---------------------------------------------------------------------------- transformer
tr = S["transformer"]
tk = Mesh(["Tank"])
y0 = tr["y"] - tr["height"] / 2
y1 = tr["y"] + tr["height"] / 2
tk.tube((0, y0, tr["z"]), (0, y1, tr["z"]), tr["radius"], tr["radius"], "Tank", segs=16)
tk.tube((0, y1, tr["z"]), (0, y1 + 0.05, tr["z"]), tr["radius"], tr["radius"] * 0.8, "Tank", segs=16)
# Cooling fins: four thin plates round the tank.
for a in range(4):
    ang = a * math.pi / 2 + math.pi / 4
    cx, cz = math.cos(ang) * (tr["radius"] + 0.02), tr["z"] + math.sin(ang) * (tr["radius"] + 0.02)
    tk.box((cx, tr["y"], cz), (0.05, tr["height"] * 0.7, 0.05), "Tank")
# Hanger: two bands on the pole and the bracket out to the tank.
for y in (y0 + 0.15, y1 - 0.15):
    r = radius_at(y) + 0.012
    tk.tube((0, y - 0.04, 0), (0, y + 0.04, 0), r, r, "Tank", segs=10)
    tk.beam((0, y, 0), (0, y, tr["z"] + tr["radius"] * 0.6), 0.05, "Tank")
# Bushings on the lid, towards the 高圧 and 低圧 wires.
for dx in (-0.09, 0.09):
    tk.tube((dx, y1 + 0.05, tr["z"]), (dx, y1 + 0.2, tr["z"]), 0.025, 0.018, "Tank", segs=8)
tk.obj("PoleTransformer", parent=root, smooth=False)

# ---------------------------------------------------------------------------- closure
cl = S["closure"]
cb = Mesh(["Closure"])
sx, sy, sz = cl["size"]
cb.box((cl["x"], cl["y"] - sy / 2 - 0.02, co["z"]), (sx, sy, sz), "Closure")
cb.tube(
    (cl["x"] - sx / 2 - 0.06, cl["y"] - sy / 2 - 0.02, co["z"]),
    (cl["x"] - sx / 2, cl["y"] - sy / 2 - 0.02, co["z"]),
    0.05,
    0.07,
    "Closure",
    segs=8,
)
cb.tube(
    (cl["x"] + sx / 2, cl["y"] - sy / 2 - 0.02, co["z"]),
    (cl["x"] + sx / 2 + 0.06, cl["y"] - sy / 2 - 0.02, co["z"]),
    0.07,
    0.05,
    "Closure",
    segs=8,
)
cb.obj("PoleClosure", parent=root)

# ---------------------------------------------------------------------------- far LOD
far = Mesh(["Concrete"])
far.tube((0, -0.3, 0), (0, H, 0), radius_at(-0.3), R_TOP, "Concrete", segs=6, caps=False)
far.box((0, hi["armY"], hi["armCentre"]), (0.08, 0.08, hi["armLength"]), "Concrete")
far.obj("PoleFar", parent=root)

# ---------------------------------------------------------------------------- extras & export
root["specSha256"] = hashlib.sha256(SPEC_BYTES).hexdigest()
root["height"] = H

tris = {o.name: pc.tris(o) for o in pc.scene().objects if o.type == "MESH"}
pc.export_glb(OUT)
log("exported", file=OUT, bytes=os.path.getsize(OUT), tris=tris, total=sum(tris.values()))

if PREVIEW:
    os.makedirs(PREVIEW, exist_ok=True)
    cam = pc.preview_setup(lens=35, ground=20.0)
    objs = {o.name: o for o in pc.scene().objects}
    objs["PoleFar"].location.x = 4.0
    for view, (eye, target) in {
        "whole": ((10.0, 6.0, 14.0), (1.5, 6.0, 0.0)),
        "top": ((2.6, 11.6, 3.0), (0.0, 10.2, 0.0)),
        "foot": ((1.4, 1.4, 2.0), (0.0, 1.2, 0.0)),
    }.items():
        pc.render(cam, os.path.join(PREVIEW, f"utility-pole-{view}.png"), eye, target)
