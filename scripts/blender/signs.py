# 道路標識の板・支柱・取付金具 for TOKYO OPEN DRIVE.
#
#   nix develop .#blender -c blender --background --factory-startup \
#     --python scripts/blender/signs.py -- public/models/signs.glb [preview-dir]
#
# Game coordinates (+Y up, +Z = the side the sign face looks at), exported with export_yup=False.
# Plates are centred on their own origin with the face toward +Z; the face primitive uses the
# material "SignFace" with UVs covering the plate's bounding box (0–1), so the game can swap in any
# texture from assets/signs/textures. Which plates there are and their outlines (別表第二 standard
# dimensions, mm) come from assets/signs/registry.json `plates`, which scripts/signs.ts writes from
# src/signs/plates.ts: run `just make-sign-registry` first. Node names are the registry's keys
# (PlateCircle, PlateRect120x90 …) and are fixed: the game and the definitions look plates up by
# them. Why not draw every plate here as before: the sizes were then written twice (here and in the
# definitions), and the texture boxes in a third place. Posts are 60.5 mm galvanised steel pipe.
# The mounts (G4, src/signs/mount.ts) are built from unit members: SignPostUnit (1 m of pipe),
# SignPostCap, SignRail (1 m along X), SignBand, SignalBand (on the φ260 signal pole),
# BarrierBracket (on a 壁高欄) and GirderHanger (1 m along Y); the game stretches or repeats them.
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
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.abspath(ARGS[0]) if ARGS else os.path.join(ROOT, "public", "models", "signs.glb")
PREVIEW = os.path.abspath(ARGS[1]) if len(ARGS) > 1 else None
TEX = os.path.join(ROOT, "assets", "signs", "textures")

THICK = 0.004  # aluminium plate with a rolled edge
RIM = 0.012  # rolled edge depth behind the face
POST_R = 0.03025
POST_H = 3.2
# The 車両用 signal pole a SignalBand clamps (src/world/trafficControl.ts POLE_RADIUS; the
# signal model's pole is scaled to it). tests/signMount.test.ts keeps both equal to mount.ts.
SIGNAL_POLE_R = 0.13
# From a plate's face to the axis of the post behind it (src/signs/mount.ts: postRadius + 0.02).
POST_STANDOFF = POST_R + 0.02


hc.start()
SCENE = bpy.context.scene
post_materials()
MAT = hc.MAT
# The face texture is replaced per sign at runtime; speed_40 is only a placeholder for previews.
hc.material("SignFace", 0xFFFFFF, roughness=0.45, tex=os.path.join(TEX, "speed_40.png"), clip=True)


def plate(name, outline, uv_box):
    """Flat plate from a 2D outline (counter-clockwise, metres): textured face, rolled edge, back."""
    m = Post(sum(map(ord, name)))
    (u0x, u0y), (u1x, u1y) = uv_box  # outline coordinates that map to UV (0,0) and (1,1)
    front = [m.bm.verts.new((x, y, 0.0)) for x, y in outline]
    back = [m.bm.verts.new((x, y, -RIM)) for x, y in outline]
    inner = [m.bm.verts.new((x * 0.985, y * 0.985, -THICK)) for x, y in outline]
    uvs = [((x - u0x) / (u1x - u0x), (y - u0y) / (u1y - u0y)) for x, y in outline]
    m.face(front, "SignFace", uvs=uvs, facing=(0, 0, 1))  # the artwork must face +Z
    n = len(outline)
    m.count += 1
    for i in range(n):
        j = (i + 1) % n
        out = Vector((outline[i][0] + outline[j][0], outline[i][1] + outline[j][1], 0))
        m.face([front[j], front[i], back[i], back[j]], "sheet", facing=out)  # rolled edge
        m.face([back[j], back[i], inner[i], inner[j]], "sheet", facing=-out)  # lip
    m.count += 1
    m.face(list(reversed(inner)), "sheet", facing=(0, 0, -1))  # back sheet
    return m.obj(name, angle=40)


def rounded(points, radius, steps=6):
    """Round the corners of a convex counter-clockwise polygon with arcs of `radius`."""
    out = []
    n = len(points)
    for i in range(n):
        p = Vector(points[i])
        a = (Vector(points[i - 1]) - p).normalized()
        b = (Vector(points[(i + 1) % n]) - p).normalized()
        half = math.acos(max(-1.0, min(1.0, a.dot(b)))) / 2
        dist = radius / math.tan(half)
        start = p + a * dist
        end = p + b * dist
        centre = p + (a + b).normalized() * (radius / math.sin(half))
        a0 = math.atan2(start.y - centre.y, start.x - centre.x)
        a1 = math.atan2(end.y - centre.y, end.x - centre.x)
        # The short way round, which on a convex counter-clockwise outline turns left (+).
        delta = (a1 - a0 + math.pi) % (2 * math.pi) - math.pi
        for k in range(steps + 1):
            t = a0 + delta * k / steps
            out.append((centre.x + radius * math.cos(t), centre.y + radius * math.sin(t)))
    return out


def circle(r, segments=48):
    return [
        (r * math.cos(2 * math.pi * i / segments), r * math.sin(2 * math.pi * i / segments)) for i in range(segments)
    ]


def rect_outline(w, h):
    return [(-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2)]


def outline_of(p):
    """The outline (counter-clockwise, metres, corners still sharp) of a registry plate and its
    corner radius. The texture box (UV 0–1) is the outline's bounding box, as plateBoxMm gives it."""
    shape = p["shape"]
    if shape == "circle":
        return circle(p["diameterMm"] / 2000), 0.0
    corner = p["cornerMm"] / 1000
    if shape == "triangle_down":
        # Counter-clockwise: top-left → bottom apex → top-right. The texture's top edge is the
        # plate's top edge and its bottom-centre is the apex.
        side = p["sideMm"] / 1000
        tri_h = side * math.sqrt(3) / 2
        return [(-side / 2, tri_h / 2), (0.0, -tri_h / 2), (side / 2, tri_h / 2)], corner
    if shape == "diamond":
        # A square on its corner; the texture covers its bounding square (the diagonal).
        half_diag = p["sideMm"] / 1000 * math.sqrt(2) / 2
        return [(0.0, -half_diag), (half_diag, 0.0), (0.0, half_diag), (-half_diag, 0.0)], corner
    if shape == "pentagon":
        # An equilateral triangle on a base of the same width (407).
        w, base = p["widthMm"] / 1000, p["baseMm"] / 1000
        h = w * math.sqrt(3) / 2 + base
        return [
            (-w / 2, -h / 2),
            (w / 2, -h / 2),
            (w / 2, -h / 2 + base),
            (0.0, h / 2),
            (-w / 2, -h / 2 + base),
        ], corner
    return rect_outline(p["widthMm"] / 1000, p["heightMm"] / 1000), corner


def bounds(points):
    xs = [x for x, _ in points]
    ys = [y for _, y in points]
    return ((min(xs), min(ys)), (max(xs), max(ys)))


# Plates: every plate of registry.json (src/signs/plates.ts), in its order, named by its node. The
# texture covers the sharp outline's bounding box; the corners are rounded after.
REGISTRY = json.load(open(os.path.join(ROOT, "assets", "signs", "registry.json"), encoding="utf-8"))
for node, spec in REGISTRY["plates"].items():
    points, radius = outline_of(spec)
    plate(node, rounded(points, radius) if radius > 0 else points, bounds(points))


POST_SEGS = 14


def post(name):
    """60.5 mm steel pipe from the ground (origin) up to POST_H, with a domed cap."""
    m = Post(11)
    m.wrap((0, 0, 0), (0, POST_H, 0), POST_R, POST_R, "post", segs=POST_SEGS)
    m.dome((0, POST_H, 0), POST_R + 0.002, 0.02, "black", segs=POST_SEGS)
    return m.obj(name, angle=60)


def bracket(name):
    """Back rail and U-band clamp joining a plate (at z = 0) to a post behind it (axis at z = −0.05)."""
    m = Post(12)
    m.box((0, 0, -0.018), (0.40, 0.04, 0.012), "steel", soft=0.002)  # horizontal rail riveted to the plate back
    m.box((0, 0, -0.035), (0.05, 0.05, 0.025), "iron")  # saddle
    m.strap(POST_R + 0.004, 0, 0.018, "iron", segs=20, axis_z=-0.05, a0=math.pi, sweep=math.pi)  # round the post
    return m.obj(name)


post("Post")
bracket("Bracket")


# ---------------------------------------------------------------- unit members (G4)
# The game builds every mount from these (src/signs/mount.ts resolveMount places them, stretched
# along their unit axis). Post and Bracket above stay for compatibility; the game no longer uses
# them. Why not stretch Bracket to each plate: its U-band would stretch with the rail, and the
# 40 cm rail stuck out past the 30 cm 通学路 plate (knowledge/sign-system.md, G2 残課題).


def post_unit(name):
    """60.5 mm pipe from y = 0 to 1, open ends: the game scales it in Y to the post's height."""
    m = Post(13)
    m.wrap((0, 0, 0), (0, 1, 0), POST_R, POST_R, "post", segs=POST_SEGS)
    return m.obj(name, angle=60)


def post_cap(name):
    """The domed cap sitting on a post's top (origin at the pipe's end)."""
    m = Post(14)
    m.dome((0, 0, 0), POST_R, 0.02, "black", segs=POST_SEGS)
    return m.obj(name, angle=60)


def rail(name):
    """The horizontal rail riveted to a plate's back (plate face at z = 0), 1 m along X, centred: a channel
    whose lips look away from the plate."""
    m = Post(15)
    m.box((0, 0, -0.0135), (1.0, 0.04, 0.003), "steel")
    for y in (-0.018, 0.018):
        m.box((0, y, -0.0195), (1.0, 0.004, 0.009), "steel")
    return m.obj(name)


def post_band(name):
    """Saddle and U-band joining a plate's rail to a 60.5 mm post (axis at z = −POST_STANDOFF), its two bolts."""
    m = Post(16)
    m.box((0, 0, -0.035), (0.05, 0.05, 0.025), "iron", soft=0.004)
    m.strap(POST_R + 0.003, 0, 0.018, "iron", segs=24, axis_z=-POST_STANDOFF, a0=math.pi, sweep=math.pi)
    for s in (1, -1):
        m.box((s * (POST_R + 0.008), 0, -POST_STANDOFF + 0.012), (0.018, 0.034, 0.030), "iron")
        m.bolt_at((s * (POST_R + 0.017), 0, -POST_STANDOFF + 0.012), (s, 0, 0), 0.007)
    return m.obj(name)


def signal_band(name):
    """Two-piece band round the signal pole (axis at z = −(SIGNAL_POLE_R + 0.05)) and the saddle
    from the plate's rail to the pole's surface, with the bolt lugs either side."""
    m = Post(17)
    axis = -(SIGNAL_POLE_R + 0.05)
    m.strap(SIGNAL_POLE_R + 0.003, 0, 0.022, "iron", segs=24, axis_z=axis)
    m.box((0, 0, -0.037), (0.06, 0.05, 0.026), "iron", soft=0.004)  # saddle: rail back (−0.024) to the pole (−0.05)
    for s in (-1, 1):
        for z in (-0.009, 0.009):  # bolt lugs, a gap between the two halves
            m.box((s * (SIGNAL_POLE_R + 0.022), 0, axis + z), (0.035, 0.044, 0.006), "iron")
        p = (s * (SIGNAL_POLE_R + 0.026), 0, axis)
        m.tube([(p[0], 0, axis - 0.022), (p[0], 0, axis + 0.022)], 0.006, "iron", segs=6)
    return m.obj(name, angle=50)


def barrier_bracket(name):
    """Clamp on a 壁高欄's top (origin at the top's centre): base plate, socket for the 60.5 mm
    post, and two anchor bolts. Sized for a parapet 0.25 m wide or more."""
    m = Post(18)
    m.box((0, 0.012, 0), (0.24, 0.024, 0.22), "steel", soft=0.003)
    m.tube([(0, 0.024, 0), (0, 0.16, 0)], POST_R + 0.008, "steel", segs=POST_SEGS)
    for x in (-0.09, 0.09):
        for z in (-0.08, 0.08):
            m.bolt_at((x, 0.024, z), (0, 1, 0), 0.014)
    for k in range(4):  # ribs from the plate to the socket
        way = Vector((math.cos(k * math.pi / 2), 0, math.sin(k * math.pi / 2)))
        size = (0.045, 0.07, 0.007) if k % 2 == 0 else (0.007, 0.07, 0.045)
        m.box(way * (POST_R + 0.026) + Vector((0, 0.058, 0)), size, "steel")
    return m.obj(name)


def girder_hanger(name):
    """A channel bolted to a girder's face (z = 0) holding a board's back at z = 0.06; 1 m along Y,
    centred, scaled to the board's height."""
    m = Post(19)
    m.box((0, 0, 0.0125), (0.075, 1.0, 0.005), "steel")
    for x in (-0.035, 0.035):
        m.box((x, 0, 0.0325), (0.005, 1.0, 0.035), "steel")
    for y in (-0.45, 0.45):
        m.box((0, y, 0.006), (0.16, 0.08, 0.012), "iron")  # bolt plates on the girder
        for x in (-0.06, 0.06):
            m.bolt_at((x, y, 0.012), (0, 0, 1), 0.011)
    return m.obj(name)


post_unit("SignPostUnit")
post_cap("SignPostCap")
rail("SignRail")
post_band("SignBand")
signal_band("SignalBand")
barrier_bracket("BarrierBracket")
girder_hanger("GirderHanger")

hc.export(OUT)

if PREVIEW:
    os.makedirs(PREVIEW, exist_ok=True)
    # A post with a stack of plates, as the game assembles them.
    shapes = ["PlateCircle", "PlateRect", "PlateTriangle", "PlateSquare", "PlateDiamond", "PlatePentagon"]
    for i, name in enumerate(shapes):
        src = bpy.data.objects[name]
        for x in (0.0,):
            p = src.copy()
            SCENE.collection.objects.link(p)
            p.location = (x + i * 1.1 - 2.75, 1.5, 0.05)
            pp = bpy.data.objects["Post"].copy()
            SCENE.collection.objects.link(pp)
            pp.location = (x + i * 1.1 - 2.75, 0.0, 0.0)
            b = bpy.data.objects["Bracket"].copy()
            SCENE.collection.objects.link(b)
            b.location = (x + i * 1.1 - 2.75, 1.5, 0.05)
    artwork = {
        "PlateCircle": "speed_40.png",
        "PlateRect": "one_way.png",
        "PlateTriangle": "stop.png",
        "PlateSquare": "crosswalk.png",
        "PlateDiamond": "201a.png",
        "PlatePentagon": "407a.png",
    }
    for ob in list(SCENE.objects):
        base = ob.name.split(".")[0]
        if ob.type != "MESH" or base not in artwork or ob.name == base:
            continue
        face = MAT["SignFace"].copy()
        face.node_tree.nodes["Image Texture"].image = bpy.data.images.load(os.path.join(TEX, artwork[base]))
        ob.data = ob.data.copy()
        ob.data.materials[0] = face
    for ob in list(SCENE.objects):
        is_original = "." not in ob.name  # copies are named PlateCircle.001 …
        if is_original and ob.type == "MESH":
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
    from mathutils import Matrix

    views = {"front": ((0.0, 1.6, 9.0), (0.0, 1.3, 0.0)), "back": ((-1.5, 1.9, -4.0), (0.0, 1.4, 0.0))}
    for view, (eye, target) in views.items():
        cam.location = eye
        fwd = (Vector(target) - Vector(eye)).normalized()
        right = fwd.cross(Vector((0.0, 1.0, 0.0))).normalized()
        up = right.cross(fwd)
        cam.rotation_euler = Matrix((right, up, -fwd)).transposed().to_euler()
        SCENE.render.filepath = os.path.join(PREVIEW, f"signs-{view}.png")
        bpy.ops.render.render(write_still=True)
        hc.log("preview", view=view)
