# 配電柱 (concrete distribution pole) for TOKYO OPEN DRIVE: the pole of Tokyo's residential streets
# with its 高圧 腕金 and pin insulators, the 低圧 rack, the 通信線 clamps, a 柱上変圧器 and a
# 通信線の接続箱 that only some poles carry, and a plain pole for the distance.
#
#   nix develop .#blender -c blender --background --factory-startup \
#     --python scripts/blender/utility_pole.py -- public/models/utility_pole.glb
#
# Dimensions come from assets/poles/pole.json (written from src/world/utilityPoleSpec.ts, the
# definition the game also hangs the wires by). Why not constants here: the wire holds were once
# going to be written both here and in the game, and two copies drift. No company name, logo or
# pole number plate text is drawn.
#
# Game coordinates: +Y up, ground at y = 0, the pole's axis at x = z = 0, +Z towards the
# carriageway (the 腕金 lies across the road), the wires run along ±X. Exported with
# export_yup=False. Nodes under the root `UtilityPole`; the game draws each as one InstancedMesh for its
# iron and one for the rest (post_common.py, src/world/postLook.ts):
# - PoleBody: the tapered concrete shaft with its cap and the earth wire's pipe up its back.
# - PoleBand: the yellow-and-black sleeve near the ground.
# - PoleHardware: 腕金, its braces, the 低圧 rack and the 通信 clamps, their straps, the 足場ボルト.
# - PoleInsulators: the three 高圧 pin insulators and the 低圧 spool insulators.
# - PoleTransformer: the 柱上変圧器 with its hanger, ribs and bushings (only on some poles).
# - PoleClosure: the 接続箱 on the upper 通信 cable (only on some poles).
# - PoleFar: a 6-sided shaft, a plain arm and the insulators' stumps, for poles beyond the near distance.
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
OUT = os.path.abspath(ARGS[0]) if ARGS else os.path.join(hc.ROOT, "public", "models", "utility_pole.glb")

with open(os.path.join(hc.ROOT, "assets", "poles", "pole.json"), "rb") as f:
    SPEC_BYTES = f.read()
S = json.loads(SPEC_BYTES)

H, R_TOP, R_GROUND = S["height"], S["radiusTop"], S["radiusGround"]
BURIED = 0.3  # so that a sloping pavement does not show its foot (post_wear.py paints it so)
hi, lo, co, tr, cl, st = (S[k] for k in ("high", "low", "comm", "transformer", "closure", "steps"))


def radius_at(y):
    """Shaft radius at height y (linear taper from the ground to the top)."""
    return R_GROUND + (R_TOP - R_GROUND) * (y / H)


hc.start()
post_materials()
root = bpy.data.objects.new("UtilityPole", None)
bpy.context.scene.collection.objects.link(root)

# ---------------------------------------------------------------------------- shaft
m = Post(1)
m.wrap((0, -BURIED, 0), (0, H, 0), radius_at(-BURIED), R_TOP, "shaft", segs=18)
m.dome((0, H, 0), R_TOP + 0.006, 0.035, "black", segs=18, rows=2)
# 接地線の保護管: a grey pipe up the back, held by three clips.
back = [(0.0, y, -(radius_at(y) + 0.014)) for y in (-0.1, 1.2, 2.55)]
m.tube(back, 0.013, "cream", segs=6)
m.obj("PoleBody", parent=root)

# ---------------------------------------------------------------------------- striped sleeve
m = Post(2)
b = S["band"]
foot, head = (radius_at(b[k]) + b["pad"] for k in ("from", "to"))
rings = m.wrap((0, b["from"], 0), (0, b["to"], 0), foot, head, "band", segs=20)
m.count += 1
for y, r, way in ((b["from"], foot, -1), (b["to"], head, 1)):  # its edges, back to the concrete
    for k in range(20):
        a0, a1 = (2 * math.pi * i / 20 for i in (k, k + 1))
        edge = [(q * math.cos(a), y, q * math.sin(a)) for a, q in ((a0, r), (a1, r), (a1, r - 0.01), (a0, r - 0.01))]
        m.face(edge, "black", facing=(0, way, 0))
m.obj("PoleBand", parent=root)

# ---------------------------------------------------------------------------- hardware
m = Post(3)


def strap(y, half=0.03):
    """A pole band in two halves, bolted together on ±X."""
    r = radius_at(y - half) + 0.002
    m.strap(r, y, half, "iron", segs=10, thick=0.006)
    for s in (1, -1):
        m.box((s * (r + 0.022), y, 0), (0.04, half * 1.7, 0.026), "iron")


arm_z0, arm_z1 = (hi["armCentre"] + s * hi["armLength"] / 2 for s in (-1, 1))
# 腕金: a 75 × 75 square pipe, its ends closed, on a band and two braces.
m.box((0, hi["armY"], hi["armCentre"]), (0.075, 0.075, hi["armLength"]), "steel", soft=0.008)
strap(hi["armY"] - 0.075)
for s in (1, -1):  # the U-bolt over the arm
    m.tube([(s * 0.05, hi["armY"] - 0.06, 0.05), (s * 0.05, hi["armY"] + 0.045, 0.05)], 0.008, "iron", segs=6)
m.box((0, hi["armY"] + 0.044, 0.05), (0.13, 0.012, 0.05), "iron")
for z_end in (arm_z0 + 0.15, arm_z1 - 0.15):
    m.bar((0.042, hi["armY"] - 0.55, 0), (0.042, hi["armY"] - 0.02, z_end * 0.75), 0.008, 0.038, "steel", soft=0.0)
    m.bolt_at((0.046, hi["armY"] - 0.02, z_end * 0.75), (1, 0, 0), 0.012)
strap(hi["armY"] - 0.55)
# 低圧 rack: an upright channel on two brackets on the road side.
top, low = max(lo["y"]) + 0.12, min(lo["y"]) - 0.12
m.box((0, (top + low) / 2, lo["z"] - 0.006), (0.055, top - low, 0.010), "steel")
for s in (1, -1):
    m.box((s * 0.026, (top + low) / 2, lo["z"] + 0.006), (0.006, top - low, 0.028), "steel")
for y in (top - 0.05, low + 0.05):
    m.bar((0, y, radius_at(y) * 0.8), (0, y, lo["z"] - 0.01), 0.036, 0.030, "steel")
    strap(y)
for y in lo["y"]:  # the spools' pins
    m.tube([(0, y - 0.05, lo["z"] + 0.03), (0, y + 0.05, lo["z"] + 0.03)], 0.007, "iron", segs=6)
# 通信 clamps: a short arm for each cable, its clamp in two halves.
for y in co["y"]:
    m.bar((0, y, radius_at(y) * 0.8), (0, y, co["z"] + 0.03), 0.030, 0.036, "steel")
    m.box((0, y, co["z"]), (0.12, 0.058, 0.046), "iron")
    for s in (1, -1):
        m.bolt_at((s * 0.038, y + 0.029, co["z"]), (0, 1, 0), 0.010)
    strap(y, 0.022)
# 足場ボルト: alternating sides, at right angles to the arm (along ±X), up to below the rack.
y, k = st["from"], 0
while y < low - 0.3:
    s, r = (1 if k % 2 == 0 else -1), radius_at(y)
    m.tube([(s * (r - 0.02), y, 0), (s * (r + st["length"]), y, 0)], st["radius"], "iron", segs=5)
    y += st["pitch"]
    k += 1
m.obj("PoleHardware", parent=root)

# ---------------------------------------------------------------------------- insulators
m = Post(4)
sits = hi["armY"] + 0.0375
for z in hi["z"]:
    # A pin insulator: its pin, three sheds each smaller than the one below, the groove for the wire.
    h = hi["insulator"]
    m.tube([(0, sits, z), (0, sits + h * 0.3, z)], 0.011, "iron", segs=6)
    profile = [(0.20, 0.030), (0.18, 0.064), (0.27, 0.066), (0.38, 0.036), (0.40, 0.056), (0.48, 0.056)]
    profile += [(0.62, 0.032), (0.80, 0.030), (0.88, 0.042), (1.0, 0.030)]
    m.lathe([(sits + a * h, r) for a, r in profile], (0, 0, z), "porcelain", segs=9, axis="Y")
for y in lo["y"]:
    spool = [(-0.038, 0.022), (-0.036, 0.033), (-0.014, 0.022), (0.014, 0.022), (0.036, 0.033), (0.038, 0.022)]
    m.lathe([(y + a, r) for a, r in spool], (0, 0, lo["z"] + 0.03), "porcelain", segs=8, axis="Y")
m.obj("PoleInsulators", parent=root)

# ---------------------------------------------------------------------------- transformer
m = Post(5)
y0, y1 = (tr["y"] + s * tr["height"] / 2 for s in (-1, 1))
R = tr["radius"]
c = Vector((0, 0, tr["z"]))
can = [(y0, R * 0.90), (y0 + 0.02, R * 0.985), (y0 + 0.05, R * 0.985), (y1 - 0.06, R * 0.985)]
can += [(y1 - 0.055, R * 1.03), (y1 - 0.01, R * 1.03), (y1 + 0.015, R * 0.93), (y1 + 0.05, R * 0.55)]
m.lathe(can, c, "tank", segs=20, axis="Y")
for i in range(12):  # cooling ribs, none where it is held
    a = 2 * math.pi * (i + 0.5) / 12
    if math.sin(a) < 0.8:
        p = c + Vector((math.cos(a), 0, math.sin(a))) * (R + 0.016)
        q = (p + Vector((0, y0 + 0.14, 0)), p + Vector((0, y1 - 0.16, 0)))
        m.bar(*q, 0.012, 0.050, "tank", soft=0.0, up=(math.cos(a), 0, math.sin(a)))
m.panel(0, tr["y"] - 0.1, tr["z"] - R - 0.012, 0.12, 0.08, -1, "sheet")  # a blank name plate
for y in (y0 + 0.15, y1 - 0.15):
    r = radius_at(y - 0.04) + 0.003
    m.strap(r, y, 0.04, "iron", segs=14, thick=0.007)
    for s in (1, -1):
        m.bar((s * 0.07, y, 0), (s * 0.07, y, tr["z"] + R * 0.6), 0.010, 0.060, "iron", soft=0.0)
for dx in (-0.09, 0.09):  # bushings on the lid, towards the 高圧 and 低圧 wires
    sheds = [(0.03, 0.030), (0.07, 0.034), (0.08, 0.022), (0.11, 0.030), (0.12, 0.020), (0.15, 0.026), (0.18, 0.013)]
    m.lathe([(y1 + a, r) for a, r in sheds], (dx, 0, tr["z"]), "porcelain", segs=10, axis="Y")
    m.tube([(dx, y1 + 0.17, tr["z"]), (dx, y1 + 0.2, tr["z"])], 0.008, "iron", segs=6)
m.obj("PoleTransformer", parent=root)

# ---------------------------------------------------------------------------- closure
m = Post(6)
sx, sy, sz = cl["size"]
at = Vector((cl["x"], cl["y"] - sy / 2 - 0.02, co["z"]))
m.box(at, (sx, sy, sz), "black", soft=0.03)
m.box(at + Vector((0, 0.005, 0)), (sx + 0.012, 0.022, sz + 0.016), "black", soft=0.004)  # where its halves meet
for i in range(4):
    p = at + Vector((sx * (i - 1.5) / 4.2, 0.005, sz / 2 + 0.012))
    m.box(p, (0.03, 0.05, 0.012), "iron", soft=0.002)
for s in (-1, 1):
    ends = [at + Vector((s * (sx / 2 + d), 0, 0)) for d in (-0.02, 0.02, 0.06)]
    m.tube(ends, [0.07, 0.062, 0.030], "black", segs=10)
m.obj("PoleClosure", parent=root)

# ---------------------------------------------------------------------------- far LOD
m = Post(7)
m.wrap((0, -BURIED, 0), (0, H, 0), radius_at(-BURIED), R_TOP, "shaft", segs=6)
m.box((0, hi["armY"], hi["armCentre"]), (0.08, 0.08, hi["armLength"]), "steel")
m.obj("PoleFar", parent=root)

# ---------------------------------------------------------------------------- extras & export
root["specSha256"] = hashlib.sha256(SPEC_BYTES).hexdigest()
root["height"] = H
hc.export(OUT)
