# 案内標識 (方面及び方向 108 系) の支柱・腕・標示板 for TOKYO OPEN DRIVE.
#
#   nix develop .#blender -c blender --background --factory-startup \
#     --python scripts/blender/guide_signs.py -- public/models/guide_signs.glb [preview-dir]
#
# Game coordinates (+Y up, +Z = the side the board face looks at), exported with export_yup=False,
# like scripts/blender/signs.py. The game (src/world/guideSigns.ts) instances every part and
# scales the unit ones to each sign:
#
#   GuidePole   片持式（F 形）の支柱: 鋼管 φ267.4 mm, 7.6 m, base plate and anchor-nut covers at y = 0,
#               cap on top. Scaled in Y only by small amounts (7.0–8.2 m).
#   GuideArm    腕: 鋼管 φ139.8 mm from x = 0 (the pole axis) to x = 1, scaled in X to its length;
#               the flange that bolts it to the pole is a separate part (GuideFlange).
#   GuideFlange the arm's two-piece band around the pole, centred on the pole axis.
#   GuideBoard  標示板: 1 × 1 m aluminium plate (face at z = 0 toward +Z, material GuideFace with
#               UV 0–1 over the face) on two vertical channel rails behind it (z < 0); scaled in
#               X and Y to the board. The face texture is drawn per sign at runtime.
#   GuidePost   路側式の支柱: 鋼管 φ89.1 mm from y = 0 to 1 with a cap, scaled in Y.
#   GantryLeg   門型の脚: 鋼管 φ318.5 mm from y = 0 to 1, scaled in Y; GantryFoot its base plate.
#   GantryTruss 門型の梁の 1 節: 1 m along X, 0.8 m square; the game repeats it across the span
#               (src/signs/mount.ts resolveGantry). Used from G6 (都市高速).
#
# Sizes: 道路標識設置基準 (片持式・門型式 の標示板の設置高さ 5.0 m 標準, 4.7 m 以上) and the usual
# F-pole steel (φ267.4 / φ139.8 mm, STK400 galvanised). Board 2.8 × 2.2 m at 30 cm letters
# (国土交通省「案内標識の文字の大きさ」Q&A: 交差点案内標識 220 × 280 cm, 予告 240 × 280 cm).
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import heavy_common as hc  # noqa: E402
from post_common import Post, post_materials  # noqa: E402

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.abspath(ARGS[0]) if ARGS else os.path.join(ROOT, "public", "models", "guide_signs.glb")
PREVIEW = os.path.abspath(ARGS[1]) if len(ARGS) > 1 else None

POLE_R = 0.2674 / 2
POLE_H = 7.6
ARM_R = 0.1398 / 2
POST_R = 0.0891 / 2
# 門型 (G4): φ318.5 mm legs and a 0.8 m square truss of φ114.3 chords, in 1 m bays. Usual sizes,
# not a standard's (src/signs/mount.ts MEMBER_SIZES, verified: false).
LEG_R = 0.3185 / 2
TRUSS_D = 0.8
CHORD_R = 0.1143 / 2
BOARD_T = 0.003  # aluminium sheet
RAIL_W = 0.075  # channel rails behind the board
RAIL_D = 0.04


hc.start()
SCENE = bpy.context.scene
post_materials()
# The face colour is a placeholder (the game draws it).
hc.material("GuideFace", 0x1D4F9C, roughness=0.45)


def foot(m, radius, plate, thick, bolts, rib):
    """What a big pole stands on: its base plate, the anchor nuts on their washers, the welded ribs."""
    m.box((0, thick / 2, 0), (plate, thick, plate), "iron", soft=0.004)
    for x in (-bolts, bolts):
        for z in (-bolts, bolts):
            m.lathe(
                [(thick, 0.045), (thick + 0.006, 0.045), (thick + 0.008, 0.030)], (x, 0, z), "iron", segs=10, axis="Y"
            )
            m.tube([(x, thick, z), (x, thick + 0.034, z)], 0.030, "iron", segs=6)
            m.tube([(x, thick + 0.03, z), (x, thick + 0.075, z)], 0.015, "iron", segs=6)
    tall, wide = rib
    for k in range(4):
        way = Vector((math.cos(k * math.pi / 2), 0, math.sin(k * math.pi / 2)))
        aside = Vector((-way.z, 0, way.x)) * 0.006
        a, b = way * (radius - 0.004), way * (radius + wide)
        shape = [a, b, b + Vector((0, 0.05, 0)), a + Vector((0, tall, 0))]  # its top slopes down to the plate
        shape = [p + Vector((0, thick, 0)) for p in shape]
        m.count += 1
        for s in (1, -1):
            m.face([p + aside * s for p in shape], "steel", facing=aside * s)
        slope = [shape[2] + aside, shape[2] - aside, shape[3] - aside, shape[3] + aside]
        m.face(slope, "steel", facing=way + Vector((0, 1, 0)))
        outer = [shape[1] + aside, shape[1] - aside, shape[2] - aside, shape[2] + aside]
        m.face(outer, "steel", facing=way)


# ---------------------------------------------------------------- pole (片持式 F 形)
m = Post(1)
m.wrap((0, 0, 0), (0, POLE_H, 0), POLE_R, POLE_R, "post", segs=22)
m.dome((0, POLE_H, 0), POLE_R + 0.004, 0.06, "steel", segs=22)
foot(m, POLE_R, 0.62, 0.03, 0.23, (0.28, 0.12))
m.panel(0, 0.75, POLE_R + 0.002, 0.10, 0.16, 1, "sheet")  # the hand hole's cover
for q in (-0.065, 0.065):
    m.bolt_at((0, 0.75 + q, POLE_R + 0.002), (0, 0, 1), 0.007)
m.obj("GuidePole", angle=50)

# ---------------------------------------------------------------- arm
m = Post(2)
m.wrap((0, 0, 0), (1, 0, 0), ARM_R, ARM_R, "post", segs=16, share=(0.08, 1.0))
m.count += 1
m.face(
    [(1.0, ARM_R * math.cos(2 * math.pi * k / 16), ARM_R * math.sin(2 * math.pi * k / 16)) for k in range(16)],
    "iron",
    facing=(1, 0, 0),
)
m.obj("GuideArm", angle=50)

# ---------------------------------------------------------------- flange (band around the pole)
m = Post(3)
m.strap(POLE_R + 0.002, 0, 0.11, "steel", segs=22, thick=0.012)
for s in (1, -1):  # where its two halves are bolted, across the arm
    for x in (-0.009, 0.009):
        m.box((x, 0, s * (POLE_R + 0.045)), (0.010, 0.20, 0.07), "steel", soft=0.002)
    for y in (-0.065, 0.065):
        m.tube([(-0.026, y, s * (POLE_R + 0.05)), (0.026, y, s * (POLE_R + 0.05))], 0.011, "iron", segs=6)
# The two bolted plates between the band and the arm.
m.box((POLE_R + 0.034, 0, 0), (0.05, 0.16, 0.16), "steel")
for x in (0.064, 0.080):
    m.box((POLE_R + x, 0, 0), (0.014, 0.26, 0.24), "steel", soft=0.003)
for y in (-0.10, 0.10):
    for z in (-0.09, 0.09):
        m.tube([(POLE_R + 0.045, y, z), (POLE_R + 0.100, y, z)], 0.012, "iron", segs=6)
m.obj("GuideFlange", angle=50)

# ---------------------------------------------------------------- board (unit 1 × 1 m)
m = Post(4)
corners = [(-0.5, -0.5), (0.5, -0.5), (0.5, 0.5), (-0.5, 0.5)]
# Blender UVs run up the image (the glTF exporter flips v): the board's top edge is v = 1.
uvs = [(x + 0.5, y + 0.5) for x, y in corners]
m.face([(x, y, 0.0) for x, y in corners], "GuideFace", uvs=uvs, facing=(0, 0, 1))
m.count += 1
for i in range(4):
    (xa, ya), (xb, yb) = corners[i], corners[(i + 1) % 4]
    edge = [(xa, ya, 0), (xb, yb, 0), (xb, yb, -BOARD_T), (xa, ya, -BOARD_T)]
    m.face(edge, "sheet", facing=(xa + xb, ya + yb, 0))
m.count += 1
m.face([(x, y, -BOARD_T) for x, y in corners], "sheet", facing=(0, 0, -1))
# Two vertical channel rails, a quarter of the width in from each edge, that the arms clamp to, and the
# stiffeners riveted across the back between them.
for x in (-0.25, 0.25):
    m.box((x, 0, -BOARD_T - 0.0025), (RAIL_W, 0.96, 0.005), "steel")
    for s in (1, -1):
        m.box((x + s * (RAIL_W / 2 - 0.003), 0, -BOARD_T - RAIL_D / 2), (0.006, 0.96, RAIL_D), "steel")
for y in (-0.46, -0.155, 0.155, 0.46):
    m.box((0, y, -BOARD_T - 0.006), (0.98, 0.014, 0.012), "sheet")
m.obj("GuideBoard")

# ---------------------------------------------------------------- post (路側式)
m = Post(5)
m.wrap((0, 0, 0), (0, 1, 0), POST_R, POST_R, "post", segs=14)
m.lid(1.0, POST_R, "black", 14)
m.obj("GuidePost", angle=60)

# ---------------------------------------------------------------- 門型 (gantry), G4
# Leg: φ318.5 pipe from y = 0 to 1, scaled in Y to the truss's top.
m = Post(6)
m.wrap((0, 0, 0), (0, 1, 0), LEG_R, LEG_R, "post", segs=22)
m.lid(1.0, LEG_R, "steel", 22)
m.obj("GantryLeg", angle=50)

# Foot: base plate, anchor-nut covers and ribs, as the F pole's (not scaled).
m = Post(7)
foot(m, LEG_R, 0.72, 0.035, 0.27, (0.30, 0.14))
m.obj("GantryFoot", angle=50)

# Truss bay: 1 m along X from x = 0, a TRUSS_D square about y = z = 0. Four chords, the frame at
# x = 0 (the next bay closes this one) and a diagonal in each face, so bays repeat without gaps.
# Why not one long truss scaled to the span: the diagonals would lean with the scale.
m = Post(8)
h = TRUSS_D / 2 - CHORD_R
corners = [(-h, -h), (h, -h), (h, h), (-h, h)]  # (y, z)
for y, z in corners:
    # Closed: the end bays' chords stop at the legs' axes and would show open past the legs.
    m.tube([(0, y, z), (1, y, z)], CHORD_R, "steel", segs=12)
    m.box((0, y, z), (0.16, 0.006, 0.17), "iron")  # the gusset where the struts meet
for k in range(4):
    (y0, z0), (y1, z1) = corners[k], corners[(k + 1) % 4]
    m.tube([(0, y0, z0), (0, y1, z1)], CHORD_R * 0.6, "steel", segs=8, closed=False)  # frame
    m.tube([(0, y0, z0), (1, y1, z1)], CHORD_R * 0.5, "steel", segs=8, closed=False)  # diagonal
m.obj("GantryTruss", angle=50)

# The game reads the dimensions it lays the parts out with from the root's extras.
root = bpy.data.objects.new("GuideSigns", None)
SCENE.collection.objects.link(root)
for ob in list(SCENE.objects):
    if ob is not root:
        ob.parent = root
root["poleHeight"] = POLE_H
root["poleRadius"] = POLE_R
root["armRadius"] = ARM_R
root["postRadius"] = POST_R
root["railOffset"] = BOARD_T + RAIL_D

hc.export(OUT)

if PREVIEW:
    os.makedirs(PREVIEW, exist_ok=True)

    # One F-pole as the game assembles it: board 2.8 × 2.2 m, bottom at 5.0 m, 0.6 m from the pole.
    def place(name, loc, scale=(1, 1, 1)):
        ob = bpy.data.objects[name].copy()
        ob.parent = None
        SCENE.collection.objects.link(ob)
        ob.location = loc
        ob.scale = scale
        return ob

    w, h, bottom = 2.8, 2.2, 5.0
    place("GuidePole", (0.0, 0.0, 0.0))
    cx = POLE_R + 0.6 + w / 2
    z = -(POLE_R + 0.02)
    for y in (bottom + h * 0.25, bottom + h * 0.75):
        place("GuideArm", (0.0, y, z - ARM_R), (cx + w / 2 - 0.2, 1, 1))
        place("GuideFlange", (0.0, y, 0.0))
    place("GuideBoard", (cx, bottom + h / 2, z + BOARD_T + RAIL_D), (w, h, 1))
    for x in (-0.3, 0.3):
        place("GuidePost", (6.0 + x, 0.0, 0.0), (1, 3.4, 1))
    place("GuideBoard", (6.0, 2.5 + 0.75, 0.06), (1.9, 1.5, 1))
    for ob in list(SCENE.objects):
        if ob.parent is root:
            ob.hide_render = True
    world = bpy.data.worlds.new("World")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.62, 0.70, 0.80, 1)
    SCENE.world = world
    sun = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", "SUN"))
    sun.data.energy = 3.0
    sun.rotation_euler = (math.radians(-55), math.radians(25), 0)
    SCENE.collection.objects.link(sun)
    cam = bpy.data.objects.new("Camera", bpy.data.cameras.new("Camera"))
    SCENE.collection.objects.link(cam)
    SCENE.camera = cam
    SCENE.render.engine = "CYCLES"
    SCENE.cycles.device = "CPU"
    SCENE.cycles.samples = 32
    SCENE.render.resolution_x = 1280
    SCENE.render.resolution_y = 720
    views = {"front": ((2.5, 3.0, 16.0), (2.5, 3.6, 0.0)), "back": ((-3.0, 4.0, -9.0), (1.5, 4.5, 0.0))}
    for view, (eye, target) in views.items():
        cam.location = eye
        fwd = (Vector(target) - Vector(eye)).normalized()
        right = fwd.cross(Vector((0.0, 1.0, 0.0))).normalized()
        up = right.cross(fwd)
        cam.rotation_euler = Matrix((right, up, -fwd)).transposed().to_euler()
        SCENE.render.filepath = os.path.join(PREVIEW, f"guide-{view}.png")
        bpy.ops.render.render(write_still=True)
        hc.log("preview", view=view)
