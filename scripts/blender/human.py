# Pedestrians for TOKYO OPEN DRIVE: three tops, two cuts of trousers, a long skirt, five heads of hair and
# a backpack on one jointed figure (scripts/blender/figure.py has the body and its measurements).
#
#   nix develop .#blender -c blender --background --factory-startup \
#     --python scripts/blender/human.py -- public/models/human.glb
#
# Game coordinates (+Y up, facing +Z, feet at y = 0, the person's left = +X), exported with
# export_yup=False. Parts are separate nodes whose origins are the joints, so the game can pose them
# (src/world/human.ts) and dress each person from them (src/world/humanLook.ts):
#
#   Torso, TorsoKnit, TorsoJacket   a shirt, a sweatshirt, a jacket over shirt and tie
#   UpperArmL/R, ForearmL/R         sleeves and hands (pivots: shoulder, elbow); …Knit…, …Jacket… for
#                                   the other tops
#   ThighL/R, ShinL/R               trousers and shoes (pivots: hip, knee); …Slim… = narrow ones
#   Skirt                           a long skirt, its origin at the waist (the game widens it with the step)
#   Head, HeadSoft (a narrower jaw), HairShort/Crop/Bob/Long/Bun, Backpack
#
# The macOS app draws Torso, Head, HairShort and the plain limbs (native/src/Assets.cpp).
# Pictures: assets/human/textures (scripts/textures/human_textures.py), white based: the game tints
# Skin, Shirt / Knit / Jacket, Pants / Skirt, Shoes, Hair and Bag per person.
import json
import math
import os
import sys

import bpy

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import body  # noqa: E402
import figure as fig  # noqa: E402

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
OUT = os.path.abspath(ARGS[0]) if ARGS else os.path.join(ROOT, "public", "models", "human.glb")
TEX = os.path.join(ROOT, "assets", "human", "textures")


def log(event, **fields):
    print(json.dumps({"event": event, **fields}, ensure_ascii=False), flush=True)


bpy.ops.wm.read_factory_settings(use_empty=True)
SCENE = bpy.context.scene


def material(name, image, roughness, normal=None, strength=1.0, double_sided=False):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = not double_sided
    nodes, links = m.node_tree.nodes, m.node_tree.links
    b = nodes["Principled BSDF"]
    b.inputs["Roughness"].default_value = roughness
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(os.path.join(TEX, image), check_existing=True)
    links.new(tex.outputs["Color"], b.inputs["Base Color"])
    if normal:
        bump = nodes.new("ShaderNodeTexImage")
        bump.image = bpy.data.images.load(os.path.join(TEX, normal), check_existing=True)
        bump.image.colorspace_settings.name = "Non-Color"
        way = nodes.new("ShaderNodeNormalMap")
        way.inputs["Strength"].default_value = strength
        links.new(bump.outputs["Color"], way.inputs["Color"])
        links.new(way.outputs["Normal"], b.inputs["Normal"])
    return m


SKIN = material("Skin", "face.jpg", 0.55)
SHIRT = material("Shirt", "shirt.jpg", 0.85, "shirt_normal.jpg")
KNIT = material("Knit", "knit.jpg", 0.95, "knit_normal.jpg")
JACKET = material("Jacket", "jacket.jpg", 0.80, "jacket_normal.jpg")
FRONT = material("Shirtfront", "shirtfront.jpg", 0.75)
PANTS = material("Pants", "pants.jpg", 0.88, "pants_normal.jpg")
SKIRT = material("Skirt", "pants.jpg", 0.85, "pants_normal.jpg")
SHOES = material("Shoes", "shoes.jpg", 0.45)
HAIR = material("Hair", "hair.jpg", 0.6, double_sided=True)
BAG = material("Bag", "bag.jpg", 0.75, "bag_normal.jpg")

# ---------------------------------------------------------------- bodies, each one skin (body.py)

for name, trunk, cloth, thick, cuff in (
    ("", fig.SHIRT, SHIRT, 1.0, 1.0),
    ("Knit", fig.KNIT, KNIT, 1.10, 0.98),
    ("Jacket", fig.JACKET, JACKET, 1.06, 1.12),
):
    upper = body.Body()
    body.add_upper(upper, trunk, 0, thick, cuff)
    mats = [cloth, SKIN]
    if name == "":
        fig.add_collar(upper, trunk, 0, 0.90)
    elif name == "Jacket":
        fig.add_shirtfront(upper, trunk, 2)
        fig.add_collar(upper, trunk, 2, 0.95, stand=0.024)
        fig.add_collar(upper, trunk, 0, 0.88, stand=0.010, open_front=1.7, grow=0.009)
        mats.append(FRONT)
    else:
        fig.add_hood(upper, trunk, 0)
    for side in (1, -1):
        body.add_hand(upper, side, 1)
    upper.finish(f"Upper{name}", mats)

for name, rows in (("", body.LEG_ROWS), ("Slim", body.SLIM_ROWS)):
    lower = body.Body()
    body.add_legs(lower, 0, rows)
    for side in (1, -1):
        body.add_shoe(lower, side, 1)
    lower.finish(f"Lower{name}", [PANTS, SHOES])

# The plain set again in rigid parts, a joint at each one's origin: the macOS app poses these
# (native/src/Assets.cpp), and the bicycles' and strollers' scripts are solved on their pivots.
part = fig.Part()
fig.add_trunk(part, fig.SHIRT)
fig.add_pelvis(part, 1)
fig.add_collar(part, fig.SHIRT, 0, 0.90)
part.finish("Torso", [SHIRT, PANTS])
for side, end in ((1, "L"), (-1, "R")):
    fig.upper_arm(side, f"UpperArm{end}", [SHIRT])
    fig.forearm(side, f"Forearm{end}", [SHIRT, SKIN], fig.PLAIN_SKIN)
    fig.thigh(side, f"Thigh{end}", [PANTS])
    fig.shin(side, f"Shin{end}", [PANTS, SHOES])

fig.skirt("Skirt", [SKIRT])

# ---------------------------------------------------------------- head and hair

head = fig.head_part()
skull = head.bvh()
head.finish("Head", [SKIN])
fig.head_part(soft=True).finish("HeadSoft", [SKIN])


def front(a):
    return max(0.0, math.cos(a))


# Short, brushed forward and aside, over the ears' tops.
fig.hair_part(
    skull,
    fig.round_head(57, 78, 93, 138),
    lambda a, t: 0.022 + 0.010 * front(a) * math.sin(math.pi * min(1, t * 1.1)) - 0.016 * t**2 - 0.003 * math.sin(a),
    locks=4.0,
).finish("HairShort", [HAIR])
# Cropped close at the sides and back, longer on top.
fig.hair_part(
    skull,
    fig.round_head(48, 68, 93, 134),
    lambda a, t: 0.018 * (1 - fig.smooth(0.30, 0.65, t)) + 0.0045,
    locks=1.5,
).finish("HairCrop", [HAIR])
# A bob to the jaw, with a fringe.
fig.hair_part(
    skull,
    fig.round_head(80, 88, 104, 118),
    lambda a, t: 0.022 - 0.008 * t * front(a),
    fall=lambda a: 0.070 * fig.smooth(0.55, 0.05, math.cos(a)),
    locks=3.0,
).finish("HairBob", [HAIR])
# Long, down the back and over the shoulders.
fig.hair_part(
    skull,
    fig.round_head(64, 84, 104, 116),
    lambda a, t: 0.020 - 0.007 * t * front(a),
    fall=lambda a: 0.23 * fig.smooth(0.40, -0.35, math.cos(a)),
    locks=2.5,
).finish("HairLong", [HAIR])
# Tied up behind.
bun = fig.hair_part(skull, fig.round_head(54, 74, 93, 138), lambda a, t: 0.013 - 0.008 * t, locks=1.0)
fig.add_bun(bun, (0.0, 1.725, -0.128), 0.038)
bun.finish("HairBun", [HAIR])

fig.backpack("Backpack", [BAG], body.narrow(fig.KNIT))

# ---------------------------------------------------------------- export

os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format="GLB",
    export_yup=False,
    export_apply=True,
    export_draco_mesh_compression_enable=True,
    export_image_format="AUTO",
    export_cameras=False,
    export_lights=False,
)
tris = {o.name: sum(len(p.vertices) - 2 for p in o.data.polygons) for o in SCENE.objects if o.type == "MESH"}
log("exported", file=OUT, bytes=os.path.getsize(OUT), tris=tris)
