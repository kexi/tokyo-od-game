# 信号機（車両用灯器・歩行者用灯器・信号柱）for TOKYO OPEN DRIVE.
#
#   nix develop .#blender -c blender --background --factory-startup \
#     --python scripts/blender/signals.py -- public/models/signals.glb [preview-dir]
#
# Game coordinates (+Y up, lamp faces toward +Z), exported with export_yup=False. Parts:
# - One housing per head type in assets/signals/heads.json (written from src/signals/heads.ts by
#   `just make-signal-layout`): SignalHead (車両用 LED 薄型 3 灯横型 1.15 × 0.40 m, 300 mm lamps
#   0.37 m apart), SignalHeadVertical (3 灯縦型), SignalHeadRightArrow / SignalHeadArrows (横型 with
#   the arrow row under it), PedHead (歩行者用 2 灯縦型 0.36 × 0.72 m, 250 mm square lenses, upper =
#   止まれ). Each has a visor (庇) per lamp and a hanger on top (or a bracket behind for PedHead);
#   origin at the main housing's centre, front face z = 0. An empty `<node>_<lamp>` marks each lens
#   centre (tests/signalHeads.test.ts checks 施行令第3条 against them).
# - SignalLamp: one 300 mm lens disc (UV 0–1 over the disc) for the game to tint and light;
#   SignalArrowLamp: an arrow pointing up (直進) on the same UV square, turned for left/right;
#   PedLamp: one 250 mm square lens.
# - PushButtonBox (歩行者用押ボタン箱, assets/signals/heads.json `buttons`): the box banded to a
#   pole, its round button and the おまちください window; origin at the box's centre, face z = 0,
#   the band toward −Z. Empties PushButtonBox_button / PushButtonBox_wait mark the button and lamp.
#   PushButtonLamp: a 1 × 1 m window (UV 0–1) the game scales to the lamp's size and tints.
# - SignalPole: tapered steel pole of unit height (the game stretches it along Y);
#   SignalArm: overhang arm of unit length along +Y (the game turns +Y toward the head).
# Everything but the lenses is laid on the shared picture of worn stuff (post_common.py).
# Lens artwork comes from assets/signals/textures (agy); the game swaps textures and colours.
# With a preview dir, every head is also rendered lit, mounted as the game mounts it, from the
# front, 30° and 60° off its axis, and from a driver's seat 30 m away (<preview>/<id>-<view>.png).
import hashlib
import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import heavy_common as hc  # noqa: E402
from bike_common import curve  # noqa: E402
from post_common import Post, post_materials, rounded_rect  # noqa: E402

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.abspath(ARGS[0]) if ARGS else os.path.join(ROOT, "public", "models", "signals.glb")
PREVIEW = os.path.abspath(ARGS[1]) if len(ARGS) > 1 else None
TEX = os.path.join(ROOT, "assets", "signals", "textures")

# Head types, lamp positions and mounts come from src/signals (via scripts/signals.ts), the same
# definitions the game places lamps by. Why not constants here: the lamp spacing was once written
# both here and in the game, and two copies drift.
with open(os.path.join(ROOT, "assets", "signals", "heads.json"), "rb") as f:
    REG_BYTES = f.read()
REG = json.loads(REG_BYTES)
# Written into the glb's scene extras: tests/signalHeads.test.ts compares it with heads.json to
# catch a glb not rebuilt after the definitions changed.
REG_SHA256 = hashlib.sha256(REG_BYTES).hexdigest()


hc.start()
SCENE = bpy.context.scene
post_materials()
MAT, lin = hc.MAT, hc.lin
# The game lights the lenses with its own materials (assets/signals/textures), so the export
# carries no images for them.
for lens_name in ("Lens", "PedLens", "WaitLens"):
    hc.material(lens_name, 0xFFFFFF, roughness=0.3)


def lens_radius(head):
    return head["lens"]["sizeMm"] / 2000


def visor(m, x, y, r, depth, sweep):
    """A hood over a round lamp: a curved sheet with a thickness, open below, cut back towards its ends, a turned
    lip at its mouth."""
    m.count += 1
    n = 16
    rows = []
    for k in range(n + 1):
        t = k / n
        a = math.radians(90 - sweep / 2 + sweep * t)
        reach = depth * (0.42 + 0.58 * min(1.0, 3.2 * min(t, 1 - t)) ** 0.7)
        out = Vector((math.cos(a), math.sin(a), 0))
        at = Vector((x, y, 0))
        rows.append(
            [
                m.bm.verts.new(at + out * q + Vector((0, 0, z)))
                for q, z in ((r, 0.0), (r * 1.06, reach), (r * 1.06 + 0.005, reach), (r + 0.006, 0.0))
            ]
        )
    for a, b in zip(rows, rows[1:], strict=False):
        middle = (a[0].co + b[0].co) / 2 - Vector((x, y, 0))
        for i, facing in ((0, -middle), (1, (0, 0, 1)), (2, middle)):
            m.face([a[i], a[i + 1], b[i + 1], b[i]], "black" if i == 0 else "paint", facing=facing, smooth=i != 1)
    for end in (rows[0], rows[-1]):
        m.face(end, "paint", facing=(0, -1, 0))


def build_head(head):
    """One housing node from its registry entry: rounded boxes, a door for every lens with its hinge and catch, a
    dark well, a visor, the fitting."""
    m = Post(sum(map(ord, head["id"])))
    hs = head["housing"]
    for b in head["housings"]:
        shape = rounded_rect(b["wM"], b["hM"], hs["cornerM"])
        m.housing([(b["x"] + x, b["y"] + y) for x, y in shape], -hs["dM"], 0.0, "paint", bevel=0.010)
    r = lens_radius(head)
    bezel = head["lens"]["bezelM"]
    visor_def = head["visor"]
    for p in head["layout"]:
        x, y = p["x"], p["y"]
        m.count += 1
        if head["lens"]["shape"] == "round":
            ring = [(math.cos(2 * math.pi * k / 28), math.sin(2 * math.pi * k / 28)) for k in range(28)]
            well = [(x + a * (r + bezel), y + b * (r + bezel)) for a, b in ring]
        else:
            well = [(x + a, y + b) for a, b in rounded_rect(2 * (r + bezel), 2 * (r + bezel), 0.012, 2)]
        m.face([(a, b, 0.0012) for a, b in well], "black", facing=(0, 0, 1))
        if visor_def:
            size = r + visor_def["gapM"]
            if head["lens"]["shape"] == "round":
                visor(m, x, y, size, visor_def["depthM"], visor_def["sweepDeg"])
            else:
                visor_square(m, x, y, size, visor_def["depthM"])
        # The door's catch and the seam beside it, where the housing opens for a lamp.
        across = head["orientation"] == "horizontal"
        gap = head["pitchM"] / 2
        if p is not head["layout"][-1] and not p["lamp"].startswith("arrow-"):
            seam = (x - gap, y, 0.0006) if across else (x, y - gap, 0.0006)
            wide = (0.004, hs["hM"] * 0.9) if across else (hs["wM"] * 0.9, 0.004)
            m.panel(seam[0], seam[1], seam[2], *wide, 1, "black")
    top = hs["hM"] / 2
    for s in (1, -1):  # catches under the main housing
        m.box((s * hs["wM"] * 0.32, -top - 0.004, -hs["dM"] * 0.45), (0.035, 0.012, 0.028), "iron", soft=0.002)
    if head["fitting"] == "hanger":
        # A short pipe up to the arm, a clamp plate with its bolts, the cable that goes in beside it.
        z = -hs["dM"] / 2
        m.tube([(0.0, top, z), (0.0, top + REG["hangerM"], z)], 0.03, "steel", segs=12)
        m.box((0.0, top + 0.02, z), (0.22, 0.04, 0.09), "iron", soft=0.006)
        for x in (-0.08, 0.08):
            m.bolt_at((x, top + 0.04, z), (0, 1, 0), 0.012)
        loop = [(0.16, top - 0.01, z), (0.17, top + 0.07, z), (0.12, top + 0.15, z), (0.034, top + 0.20, z)]
        m.tube(curve(loop, 3), 0.009, "black", segs=5)
    else:
        # Bracket back to the pole (the game stands the head beside its pole).
        m.box((0.0, 0.0, -hs["dM"] - 0.09), (0.08, 0.30, 0.18), "paint", soft=0.010)
        for y in (-0.10, 0.10):
            m.box((0.0, y, -hs["dM"] - 0.165), (0.13, 0.035, 0.03), "iron", soft=0.004)
    # The arrow row hangs from the main housing on two straps behind it.
    for row in head["housings"][1:]:
        gap_top, gap_bottom = -hs["hM"] / 2, row["y"] + row["hM"] / 2
        for side in (-1, 1):
            sx = row["x"] + side * (row["wM"] / 2 - 0.06)
            tall = gap_top - gap_bottom + 0.06
            m.box((sx, (gap_top + gap_bottom) / 2, -hs["dM"] / 2), (0.05, tall, 0.06), "iron", soft=0.004)
    ob = m.obj(head["node"])
    # Each lens centre as an empty under the housing (`<node>_<lamp>`): tests/signalHeads.test.ts
    # reads them from the glb to check 施行令第3条 on the model itself. Why not a "." or ":" in the
    # name: GLTFLoader strips those from node names.
    for p in head["layout"]:
        e = bpy.data.objects.new(f"{head['node']}_{p['lamp']}", None)
        e.location = (p["x"], p["y"], 0.0)
        e.parent = ob
        SCENE.collection.objects.link(e)
    return ob


def visor_square(m, x, y, half, depth):
    """A pedestrian lamp's hood: a roof and two cheeks that slope away below, each a thin sheet."""
    m.count += 1
    t = 0.005
    line = [(-half, -half * 0.55), (-half, half), (half, half), (half, -half * 0.55)]
    far = [(-half, half * 0.15), (-half, half), (half, half), (half, half * 0.15)]
    ways = ((-1, 0, 0), (0, 1, 0), (1, 0, 0))
    for i, facing in enumerate(ways):
        a, b, c, d = line[i], line[i + 1], far[i], far[i + 1]
        out = Vector(facing)
        shell = [Vector((x + p[0], y + p[1], z)) for p, z in ((a, 0.0), (b, 0.0), (d, depth), (c, depth))]
        m.face(shell, "black", facing=-out)
        m.face([p + out * t for p in shell], "paint", facing=out)
        edge = [shell[3], shell[2], shell[2] + out * t, shell[3] + out * t]
        m.face(edge, "paint", facing=(0, 0, 1))


def lens_object(name, outline, size, mat):
    """A flat lens at z = 0 whose UV 0–1 covers a size × size square round its centre."""
    m = hc.Mesh()
    uvs = [(0.5 + x / size, 0.5 + y / size) for x, y in outline]
    m.face([(x, y, 0.0) for x, y in outline], mat, uvs=uvs, facing=(0, 0, 1))
    return m.obj(name)


# ---------------------------------------------------------------- 灯器（assets/signals/heads.json）
HEADS = {h["id"]: h for h in REG["heads"]}
for h in REG["heads"]:
    build_head(h)

LAMP_R = lens_radius(HEADS["vehicle-h3"])
segs = 32
lens_object(
    "SignalLamp",
    [(LAMP_R * math.cos(2 * math.pi * i / segs), LAMP_R * math.sin(2 * math.pi * i / segs)) for i in range(segs)],
    2 * LAMP_R,
    "Lens",
)

PED_LAMP = HEADS["ped-v2"]["lens"]["sizeMm"] / 1000
h = PED_LAMP / 2
lens_object("PedLamp", ((-h, -h), (h, -h), (h, h), (-h, h)), PED_LAMP, "PedLens")


def arrow_outline(r):
    """An arrow pointing up (+Y, 直進) inside a lens of radius r; the game turns it for left/right."""
    shaft, head_w, tip, neck, tail = 0.26 * r, 0.78 * r, 0.74 * r, 0.12 * r, -0.70 * r
    return [
        (-shaft / 2, tail),
        (shaft / 2, tail),
        (shaft / 2, neck),
        (head_w / 2, neck),
        (0.0, tip),
        (-head_w / 2, neck),
        (-shaft / 2, neck),
    ]


# Concave outline: one n-gon renders, but triangulate so every importer agrees on the fill.
arrow = lens_object("SignalArrowLamp", arrow_outline(LAMP_R), 2 * LAMP_R, "Lens")
bm = bmesh.new()
bm.from_mesh(arrow.data)
bmesh.ops.triangulate(bm, faces=bm.faces, quad_method="BEAUTY", ngon_method="EAR_CLIP")
bm.to_mesh(arrow.data)
bm.free()


# ---------------------------------------------------------------- 押ボタン箱（heads.json の buttons）
def build_button_box(b):
    """The box: a rounded body, a dark face panel, the round button in its collar, the lamp's bezel, the bands."""
    m = Post(77)
    hs = b["housing"]
    m.housing(rounded_rect(hs["wM"], hs["hM"], hs["cornerM"], 3), -hs["dM"], 0.0, "cream", bevel=0.006)
    inset = 0.012
    m.count += 1
    face = rounded_rect(hs["wM"] - 2 * inset, hs["hM"] - 2 * inset, hs["cornerM"] / 2, 2)
    m.face([(x, y, 0.001) for x, y in face], "black", facing=(0, 0, 1))
    r, y = b["button"]["diameterM"] / 2, b["button"]["y"]
    # The button stands 8 mm proud of the face, in a steel collar.
    m.lathe([(0.001, r + 0.007), (0.005, r + 0.006), (0.005, r), (0.002, r)], (0, y, 0), "iron", segs=20, axis="Z")
    m.lathe([(0.001, r), (0.006, r), (0.008, r - 0.003)], (0, y, 0), "key", segs=20, axis="Z")
    lw, lh, ly = b["waitLamp"]["wM"] / 2 + 0.006, b["waitLamp"]["hM"] / 2 + 0.006, b["waitLamp"]["y"]
    m.count += 1
    m.face(
        [(-lw, ly - lh, 0.002), (lw, ly - lh, 0.002), (lw, ly + lh, 0.002), (-lw, ly + lh, 0.002)],
        "black",
        facing=(0, 0, 1),
    )
    for x in (-1, 1):
        for q in (-1, 1):
            m.bolt_at((x * (hs["wM"] / 2 - 0.018), q * (hs["hM"] / 2 - 0.018), 0.0005), (0, 0, 1), 0.004)
    # The bands round the pole (電柱抱込式) behind the box, reaching back to the pole's axis.
    reach = b["offsetM"] - hs["dM"]
    for q in (-0.06, 0.06):
        m.box((0.0, q, -hs["dM"] - reach / 2), (hs["wM"] * 0.5, 0.022, reach), "iron", soft=0.003)
    m.tube([(0.03, -hs["hM"] / 2, -0.04), (0.03, -hs["hM"] / 2 - 0.10, -0.06)], 0.010, "black", segs=6)
    ob = m.obj(b["node"])
    for name, at, z in (("button", b["button"]["y"], 0.008), ("wait", ly, 0.0)):
        e = bpy.data.objects.new(f"{b['node']}_{name}", None)
        e.location = (0.0, at, z)
        e.parent = ob
        SCENE.collection.objects.link(e)
    return ob


BUTTONS = REG.get("buttons", [])
for b in BUTTONS:
    build_button_box(b)
lens_object("PushButtonLamp", ((-0.5, -0.5), (0.5, -0.5), (0.5, 0.5), (-0.5, 0.5)), 1.0, "WaitLens")

# ---------------------------------------------------------------- 信号柱・アーム
m = Post(5)
m.wrap((0, 0, 0), (0, 1, 0), 0.135, 0.10, "post", segs=18)
m.lid(1.0, 0.10, "iron", 18)
m.obj("SignalPole", angle=60)
m = Post(6)
m.wrap((0, 0, 0), (0, 1, 0), 0.075, 0.075, "post", segs=14, share=(0.08, 1.0))
m.lid(0.0, 0.075, "iron", 14, up=-1)
m.lid(1.0, 0.075, "iron", 14)
m.obj("SignalArm", angle=60)

SCENE["signalHeadsSha256"] = REG_SHA256
hc.export(OUT)

# ---------------------------------------------------------------- 多視点レビュー
# The game's lit colours (LAMP_COLOURS in src/signals/heads.ts), so the review shows its hues.
LIT = {
    use: {name: lin(hex_color)[:3] for name, hex_color in colours.items()}
    for use, colours in REG["lampColours"].items()
    if use != "off"
}


def lit_material(name, rgb, image=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    # Black base: the game draws lit lenses unlit, so neither the sun nor a visor's shadow shows
    # on them; only the emission does.
    b.inputs["Base Color"].default_value = (0.0, 0.0, 0.0, 1)
    b.inputs["Emission Color"].default_value = (*rgb, 1)
    # 1.0: any stronger clips the green channel and 青 (0x19e6b4) reads as cyan.
    b.inputs["Emission Strength"].default_value = 1.0
    if image and os.path.exists(image):
        # The pictogram mask (white figure on a dark plate) times the lamp colour, as in the game.
        tex = m.node_tree.nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(image)
        mix = m.node_tree.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        mix.inputs["Factor"].default_value = 1.0
        mix.inputs["B"].default_value = (*rgb, 1)
        m.node_tree.links.new(tex.outputs["Color"], mix.inputs["A"])
        m.node_tree.links.new(mix.outputs["Result"], b.inputs["Emission Color"])
    return m


def lamp_colour(lamp):
    return "green" if lamp.startswith("arrow-") else lamp


def place(src, name, matrix, mat):
    ob = bpy.data.objects.new(name, src.data.copy())
    ob.data.materials[0] = mat
    ob.matrix_world = matrix
    SCENE.collection.objects.link(ob)
    return ob


def assemble(head):
    """The head as the game mounts it, every lens lit in its own colour; returns the head's centre."""
    objs = {o.name: o for o in SCENE.objects}
    is_vehicle = head["use"] == "vehicle"
    mount = REG["mounts"][head["mount"]]
    scale = mount["drawScale"]
    centre = Vector((0.0, mount["centreHeightM"], 0.0))
    housing = objs[head["node"]]
    housing.hide_render = False
    housing.matrix_world = Matrix.Translation(centre) @ Matrix.Scale(scale, 4)
    shown = [housing]
    for p in head["layout"]:
        colour = lamp_colour(p["lamp"])
        if p["lamp"].startswith("arrow-"):
            src, image = objs["SignalArrowLamp"], None
        elif is_vehicle:
            src, image = objs["SignalLamp"], None
        else:
            src = objs["PedLamp"]
            image = os.path.join(TEX, "ped_stop.png" if p["lamp"] == "red" else "ped_go.png")
        local = Matrix.Translation((p["x"], p["y"], REG["lensZM"])) @ Matrix.Rotation(p["turn"], 4, "Z")
        mat = lit_material(f"Lit-{head['id']}-{p['lamp']}", LIT[head["use"]][colour], image)
        shown.append(place(src, f"Review-{p['lamp']}", housing.matrix_world @ local, mat))
    if is_vehicle:
        # Arm from a pole on the driver's left (−X) to the hanger's top.
        arm_y = centre.y + head["hangM"] * scale
        pole = place(
            objs["SignalPole"],
            "Review-pole",
            Matrix.Translation((-3.4, 0, -0.07)) @ Matrix.Diagonal((1, arm_y + 0.25, 1, 1)),
            MAT["WornPost"],
        )
        arm = place(
            objs["SignalArm"],
            "Review-arm",
            Matrix.Translation((-3.4, arm_y, -0.07))
            @ Matrix.Rotation(math.radians(-90), 4, "Z")
            @ Matrix.Diagonal((1, 3.4, 1, 1)),
            MAT["WornPost"],
        )
        shown += [pole, arm]
    else:
        pole = place(
            objs["SignalPole"],
            "Review-pole",
            Matrix.Translation((0, 0, -mount["offsetM"])) @ Matrix.Diagonal((1, mount["centreHeightM"] + 0.55, 1, 1)),
            MAT["WornPost"],
        )
        shown.append(pole)
    return centre, shown


def look(cam, eye, target):
    cam.location = eye
    fwd = (Vector(target) - Vector(eye)).normalized()
    right = fwd.cross(Vector((0.0, 1.0, 0.0))).normalized()
    up = right.cross(fwd)
    cam.rotation_euler = Matrix((right, up, -fwd)).transposed().to_euler()


if PREVIEW:
    os.makedirs(PREVIEW, exist_ok=True)
    for o in SCENE.objects:
        o.hide_render = True
    world = bpy.data.worlds.new("World")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.55, 0.65, 0.78, 1)
    SCENE.world = world
    sun = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", "SUN"))
    sun.data.energy = 3.0
    sun.rotation_euler = (math.radians(-55), math.radians(30), 0)
    SCENE.collection.objects.link(sun)
    ground = bpy.data.objects.new("Ground", bpy.data.meshes.new("Ground"))
    gbm = bmesh.new()
    gbm.faces.new([gbm.verts.new((x, 0.0, z)) for x, z in ((-80, 80), (80, 80), (80, -80), (-80, -80))])
    gbm.to_mesh(ground.data)
    gbm.free()
    hc.material("Asphalt", 0x55585C, roughness=0.9)
    ground.data.materials.append(MAT["Asphalt"])
    SCENE.collection.objects.link(ground)
    cam = bpy.data.objects.new("Camera", bpy.data.cameras.new("Camera"))
    cam.data.lens = 50
    SCENE.collection.objects.link(cam)
    SCENE.camera = cam
    SCENE.render.engine = "CYCLES"
    SCENE.cycles.device = "CPU"
    SCENE.cycles.samples = 32
    SCENE.render.resolution_x = 1280
    SCENE.render.resolution_y = 720
    # Standard, not the default AgX: AgX desaturates bright emission toward white, and the review
    # has to tell 赤・黄・青 apart.
    SCENE.view_settings.view_transform = "Standard"
    for head in REG["heads"]:
        centre, shown = assemble(head)
        scale = REG["mounts"][head["mount"]]["drawScale"]
        top = max(b["y"] + b["hM"] / 2 for b in head["housings"])
        bottom = min(b["y"] - b["hM"] / 2 for b in head["housings"])
        width = max(b["wM"] for b in head["housings"])
        # Fit the housing (and the hanger above it) with a margin: 50 mm lens, 16:9.
        near = max(1.95 * width * scale, 3.5 * ((top - bottom) * scale + 0.4))
        focus = centre + Vector((0.0, (top + bottom) / 2 * scale, 0.0))
        views = {}
        for deg in (0, 30, 60):
            a = math.radians(deg)
            views[f"oblique{deg:02d}" if deg else "front"] = (
                (focus.x + near * math.sin(a), focus.y, focus.z + near * math.cos(a)),
                focus,
            )
        # A driver 30 m short of the head, eyes 1.2 m up, sitting 1.5 m right of the head's line.
        views["driver30m"] = ((1.5, 1.2, 30.0), focus)
        for view, (eye, target) in views.items():
            look(cam, eye, target)
            SCENE.render.filepath = os.path.join(PREVIEW, f"{head['id']}-{view}.png")
            bpy.ops.render.render(write_still=True)
            hc.log("preview", head=head["id"], view=view)
        for o in shown:
            o.hide_render = True
    # 押ボタン箱 on its pole, under the pedestrian head as on a 単路 crossing, its lamp lit; views
    # as for the heads, plus a walker's eye 1.5 m in front of it.
    objs = {o.name: o for o in SCENE.objects}
    ped = HEADS["ped-v2"]
    ped_mount = REG["mounts"][ped["mount"]]
    for b in BUTTONS:
        centre, shown = assemble(ped)
        box_obj = objs[b["node"]]
        box_obj.hide_render = False
        box_centre = Vector((0.0, b["bottomM"] + b["housing"]["hM"] / 2, -ped_mount["offsetM"] + b["offsetM"]))
        box_obj.matrix_world = Matrix.Translation(box_centre)
        lw, lh, ly = b["waitLamp"]["wM"], b["waitLamp"]["hM"], b["waitLamp"]["y"]
        lamp = place(
            objs["PushButtonLamp"],
            "Review-wait",
            Matrix.Translation(box_centre + Vector((0.0, ly, REG["lensZM"]))) @ Matrix.Diagonal((lw, lh, 1, 1)),
            lit_material("Lit-wait", lin(b["waitColour"])[:3]),
        )
        shown += [box_obj, lamp]
        focus = box_centre
        views = {}
        for deg in (0, 30, 60):
            a = math.radians(deg)
            views[f"oblique{deg:02d}" if deg else "front"] = (
                (focus.x + 0.9 * math.sin(a), focus.y + 0.1, focus.z + 0.9 * math.cos(a)),
                focus,
            )
        views["walker"] = ((0.3, 1.6, focus.z + 1.5), focus)
        views["pole"] = ((1.2, 1.5, 4.5), Vector((0.0, 1.8, 0.0)))
        views["driver30m"] = ((3.0, 1.2, 30.0), Vector((0.0, 1.8, 0.0)))
        for view, (eye, target) in views.items():
            look(cam, eye, target)
            SCENE.render.filepath = os.path.join(PREVIEW, f"{b['id']}-{view}.png")
            bpy.ops.render.render(write_still=True)
            hc.log("preview", head=b["id"], view=view)
        for o in shown:
            o.hide_render = True
