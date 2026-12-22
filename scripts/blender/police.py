# Street police officer (地域・交通の制服警察官, ~1.7 m) for TOKYO OPEN DRIVE.
#
#   nix develop .#blender -c blender --background --factory-startup \
#     --python scripts/blender/police.py -- public/models/police.glb [preview-dir]
#
# The body, limbs and head are figure.py's, as the pedestrians', so src/world/human.ts can animate it: game
# coordinates (+Y up, facing +Z, feet at y = 0, the person's right = −X), exported with
# export_yup=False; UpperArmL/R pivot at the shoulder, ForearmL/R at the elbow, ThighL/R at the hip
# and ShinL/R at the knee (rotation about X bends each joint; rotation about Z lifts an arm
# sideways).
#
# Uniform per 警察官の服制に関する規則 (昭和31年国家公安委員会規則第4号) 別表: the default is the
# 合/冬活動服 (紺・濃紺) with white shirt and tie, 制帽 with black visor and chin strap, black 帯革
# with holster (right), handcuff case and baton (left rear), black shoes, 警笛 on a black cord.
# Variants are separate nodes the game shows or hides:
#   Vest      夜光チョッキ (fluorescent yellow-green with reflective bands) for 交通整理・取締り
#   CapCover  白色帽子覆い for traffic duty
#   Tie       white shirt + tie in the collar V
#   OpenNeck  the bare neck in it instead, for the open-collar 夏服
#   UpperArmShortL/R + ForearmBareL/R  夏服の半袖 (instead of UpperArmL/R + ForearmL/R)
# Materials: Shirt / Pants are white-based pictures × baseColorFactor (紺 by default; 夏服 = 水色
# shirt and 藍色 trousers via material.color), Skin / Hair / Pants / Shirtfront use the pedestrians'
# pictures and names, Hands is white (cotton gloves; tint it skin for bare
# hands), Kit is a full-colour atlas (leather, metal, insignia, cap), Vest and Reflective (bands,
# cap cover; the game may raise its emission under headlights).
# No real emblem or wordmark: the cap badge and sleeve patch are generic shapes.
# Pose angles for the 道路交通法施行令 第4条 hand signals are in the glTF scene extras (userData.police).
import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import figure as fig  # noqa: E402

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.abspath(ARGS[0]) if ARGS else os.path.join(ROOT, "public", "models", "police.glb")
TEX = os.path.join(ROOT, "assets", "police", "textures")
HUMAN_TEX = os.path.join(ROOT, "assets", "human", "textures")  # shared with the pedestrians

# Uniform colours (sRGB) per the 服制 別表: 冬服・冬活動服 濃紺色, 合服 紺色, 夏服上衣 水色,
# 夏服ズボン 藍色.
COLORS = {
    "winterUniform": 0x1C2640,
    "midUniform": 0x222E4E,
    "summerShirt": 0x9CC2E8,
    "summerTrousers": 0x24375A,
    "skin": 0xE6C2A4,
    "hair": 0x1C1916,
    "gloves": 0xF4F4F0,
}


def log(event, **fields):
    print(json.dumps({"event": event, **fields}, ensure_ascii=False), flush=True)


bpy.ops.wm.read_factory_settings(use_empty=True)
SCENE = bpy.context.scene


def lin(hex_color):
    def ch(v):
        v /= 255
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4

    return (ch((hex_color >> 16) & 255), ch((hex_color >> 8) & 255), ch(hex_color & 255), 1.0)


MAT = {}


def material(
    name,
    color=0xFFFFFF,
    image=None,
    normal=None,
    tex_dir=TEX,
    factor=None,
    roughness=0.8,
    metallic=0.0,
    emission=0.0,
    double_sided=False,
):
    """Principled material; with `factor`, image × colour (exported as baseColorFactor)."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = not double_sided  # the exporter writes doubleSided from this
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    b.inputs["Roughness"].default_value = roughness
    b.inputs["Metallic"].default_value = metallic
    b.inputs["Base Color"].default_value = lin(color)
    color_out = None
    if image:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(os.path.join(tex_dir, image))
        color_out = tex.outputs["Color"]
        if factor is not None:
            mix = nt.nodes.new("ShaderNodeMix")
            mix.data_type = "RGBA"
            mix.blend_type = "MULTIPLY"
            mix.inputs["Factor"].default_value = 1.0
            mix.inputs[7].default_value = lin(factor)  # B (colour socket)
            nt.links.new(color_out, mix.inputs[6])  # A (colour socket)
            color_out = mix.outputs[2]
        nt.links.new(color_out, b.inputs["Base Color"])
    if normal:
        relief = nt.nodes.new("ShaderNodeTexImage")
        relief.image = bpy.data.images.load(os.path.join(tex_dir, normal))
        relief.image.colorspace_settings.name = "Non-Color"
        way = nt.nodes.new("ShaderNodeNormalMap")
        nt.links.new(relief.outputs["Color"], way.inputs["Color"])
        nt.links.new(way.outputs["Normal"], b.inputs["Normal"])
    if emission:
        b.inputs["Emission Strength"].default_value = emission
        if color_out is not None:
            nt.links.new(color_out, b.inputs["Emission Color"])
        else:
            b.inputs["Emission Color"].default_value = lin(color)
    MAT[name] = m
    return m


material("Skin", image="face.jpg", tex_dir=HUMAN_TEX, factor=COLORS["skin"], roughness=0.55)
material("Hair", image="hair.jpg", tex_dir=HUMAN_TEX, factor=COLORS["hair"], roughness=0.6, double_sided=True)
material("Shirt", image="uniform.jpg", normal="uniform_normal.jpg", factor=COLORS["midUniform"], roughness=0.85)
material(
    "Pants",
    image="pants.jpg",
    normal="pants_normal.jpg",
    tex_dir=HUMAN_TEX,
    factor=COLORS["midUniform"],
    roughness=0.85,
)
material("Shirtfront", image="shirtfront.jpg", tex_dir=HUMAN_TEX, roughness=0.75)
# The gloves' knit is the sweatshirt's: its picture is white, and dirtier where it is handled.
material("Hands", image="knit.jpg", tex_dir=HUMAN_TEX, factor=COLORS["gloves"], roughness=0.9)
material("Shoes", image="shoes.jpg", tex_dir=HUMAN_TEX, factor=0x1C1A19, roughness=0.35)
material("Kit", image="kit.jpg", roughness=0.45)
# Seen inside at the armholes.
material("Vest", image="vest.jpg", normal="vest_normal.jpg", roughness=0.7, emission=0.12, double_sided=True)
material("Reflective", image="kit.jpg", roughness=0.3, metallic=0.2)


class Builder(fig.Part):
    """A figure.py part whose material slots go by name, with the small shapes of the equipment."""

    def __init__(self, mats):
        super().__init__()
        self.mats = mats

    def add(self, verts, mat, uvs):
        self.face(verts, uvs, self.mats.index(mat))
        self.bm.faces.ensure_lookup_table()
        return self.bm.faces[-1]

    def done(self, name, origin=(0.0, 0.0, 0.0)):
        return self.finish(name, [MAT[m] for m in self.mats], origin)

    def loft(self, rings, segs, mat, uv_of, theta0=0.0, cap_top=False, skip=None):
        """Loft through rings [(y, rx, rz, cz)] from the bottom up. theta0 is where the UV seam sits
        (θ = 0 front, +π/2 the person's left); uv_of(s, row) gets s ∈ [0, 1] unwrapped from the seam.
        skip(theta_mid) leaves a face out."""
        grid = []
        for y, rx, rz, cz in rings:
            row = []
            for i in range(segs):
                th = theta0 + 2 * math.pi * i / segs
                row.append(self.bm.verts.new((rx * math.sin(th), y, cz + rz * math.cos(th))))
            grid.append(row)
        for k in range(len(rings) - 1):
            for i in range(segs):
                j = (i + 1) % segs
                if skip and skip(theta0 + 2 * math.pi * (i + 0.5) / segs):
                    continue
                s0, s1 = i / segs, (i + 1) / segs
                uvs = [uv_of(s0, k), uv_of(s1, k), uv_of(s1, k + 1), uv_of(s0, k + 1)]
                self.add((grid[k][i], grid[k][j], grid[k + 1][j], grid[k + 1][i]), mat, uvs)
        if cap_top:
            self.add(grid[-1], mat, [uv_of(0.5, len(rings) - 1)] * segs)

    def box(self, centre, size, axes, mat, uv_front, uv_side):
        """Box with half-extents along axes (h, v, n); the +n face shows the rect uv_front
        (u0, v0, u1, v1), the others the single point uv_side."""
        c = Vector(centre)
        h, v, n = (Vector(a).normalized() for a in axes)
        sx, sy, sz = (s / 2 for s in size)
        p = {(a, b, d): c + h * a * sx + v * b * sy + n * d * sz for a in (-1, 1) for b in (-1, 1) for d in (-1, 1)}
        vs = {k: self.bm.verts.new(q) for k, q in p.items()}
        u0, v0, u1, v1 = uv_front
        faces = [
            self.add(
                [vs[-1, -1, 1], vs[1, -1, 1], vs[1, 1, 1], vs[-1, 1, 1]], mat, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]
            )
        ]
        others = [
            [vs[-1, -1, -1], vs[-1, 1, -1], vs[1, 1, -1], vs[1, -1, -1]],
            [vs[-1, -1, -1], vs[1, -1, -1], vs[1, -1, 1], vs[-1, -1, 1]],
            [vs[-1, 1, -1], vs[-1, 1, 1], vs[1, 1, 1], vs[1, 1, -1]],
            [vs[1, -1, -1], vs[1, 1, -1], vs[1, 1, 1], vs[1, -1, 1]],
            [vs[-1, -1, -1], vs[-1, -1, 1], vs[-1, 1, 1], vs[-1, 1, -1]],
        ]
        faces += [self.add(q, mat, [uv_side] * 4) for q in others]
        bmesh.ops.recalc_face_normals(self.bm, faces=faces)  # axes may be left-handed

    def tube(self, points, radius, sides, mat, uv):
        """Open tube along a polyline (cords); outward winding."""
        pts = [Vector(p) for p in points]
        rings = []
        for k, p in enumerate(pts):
            t = (pts[min(k + 1, len(pts) - 1)] - pts[max(k - 1, 0)]).normalized()
            ref = Vector((0, 1, 0)) if abs(t.y) < 0.9 else Vector((1, 0, 0))
            a = t.cross(ref).normalized()
            b = t.cross(a)
            rings.append(
                [
                    self.bm.verts.new(p + radius * (a * math.cos(f) + b * math.sin(f)))
                    for f in [2 * math.pi * i / sides for i in range(sides)]
                ]
            )
        for k in range(len(rings) - 1):
            for i in range(sides):
                j = (i + 1) % sides
                self.add((rings[k][i], rings[k][j], rings[k + 1][j], rings[k + 1][i]), mat, [uv] * 4)

    def strip(self, points, normals, width, mat, uv_of):
        """Flat band through points, facing `normals`; uv_of(along ∈ [0,1], across ∈ {0,1})."""
        left, right = [], []
        pts = [Vector(p) for p in points]
        for k, (p, n) in enumerate(zip(pts, normals, strict=True)):
            t = (pts[min(k + 1, len(pts) - 1)] - pts[max(k - 1, 0)]).normalized()
            side = t.cross(Vector(n)).normalized()
            left.append(self.bm.verts.new(p - side * width / 2))
            right.append(self.bm.verts.new(p + side * width / 2))
        last = len(pts) - 1
        for k in range(last):
            a0, a1 = k / last, (k + 1) / last
            self.add(
                (left[k], right[k], right[k + 1], left[k + 1]),
                mat,
                [uv_of(a0, 0), uv_of(a0, 1), uv_of(a1, 1), uv_of(a1, 0)],
            )


# ---------------------------------------------------------------- kit atlas (4 × 4 cells)
CELLS = {
    "leather": 0,
    "silver": 1,
    "gold": 2,
    "idbadge": 3,
    "capnavy": 4,
    "capband": 5,
    "glossblack": 6,
    "white": 7,
    "tie": 8,
    "capbadge": 9,
    "patch": 10,
    "rank": 11,
    "radio": 12,
    "sole": 13,
    "cord": 14,
}


def kit_rect(cell, inset=0.04):
    i = CELLS[cell]
    c, r = i % 4, i // 4
    return ((c + inset) / 4, 1 - (r + 1 - inset) / 4, (c + 1 - inset) / 4, 1 - (r + inset) / 4)


def kit_uv(cell, u=0.5, v=0.5):
    u0, v0, u1, v1 = kit_rect(cell)
    return (u0 + (u1 - u0) * u, v0 + (v1 - v0) * v)


# ---------------------------------------------------------------- torso


def on_torso(y, theta, lift=0.0):
    """Point on the blouson at height y and angle θ (0 front, +π/2 left), pushed out by `lift`."""
    p, n = fig.trunk_at(fig.UNIFORM, theta, fig.trunk_v(y, fig.UNIFORM))
    return p + n * lift, n


def plate_axes(n):
    h = Vector((0, 1, 0)).cross(n).normalized()
    return h, n.cross(h), n


SEAM = -math.pi / 2  # UV seams at the person's right side

tb = Builder(["Shirt", "Pants", "Kit"])
fig.add_trunk(tb, fig.UNIFORM, 0)
fig.add_pelvis(tb, 1, full=0.019)
fig.add_collar(tb, fig.UNIFORM, 0, 0.90, stand=0.014, open_front=1.35, grow=0.004)

# Shoulder straps (肩章) along the shoulder's slope, with a button near the collar.
for side in (1, -1):
    a, b = Vector((side * 0.088, 1.481, -0.012)), Vector((side * 0.178, 1.441, -0.012))
    along = (b - a).normalized()
    up = Vector((0, 0, 1)).cross(along).normalized() * (1 if side > 0 else -1)
    tb.box(
        (a + b) / 2,
        (0.006, 0.046, (b - a).length),
        (up, Vector((0, 0, 1)), along),
        "Shirt",
        (0.6, 0.93, 0.62, 0.95),
        (0.6, 0.94),
    )
    tb.box(
        a + along * 0.014 + up * 0.004,
        (0.005, 0.013, 0.013),
        (up, Vector((0, 0, 1)), along),
        "Kit",
        kit_rect("gold"),
        kit_uv("gold"),
    )

# Duty belt (帯革): a leather band with a lip top and bottom, silver buckle at the front.
BELT = (0.874, 0.928)
belt = []
for y, lift in (
    (BELT[0], -0.002),
    (BELT[0], 0.011),
    (BELT[0] + 0.004, 0.0135),
    (BELT[1] - 0.004, 0.0135),
    (BELT[1], 0.011),
    (BELT[1], -0.002),
):
    belt.append(fig.trunk_ring((y, 0.175, 0.119, 0.130, 0.0), 24, lift))
tb.skin(belt, lambda i, k: kit_uv("leather", (i / 6) % 1.0 if i % 6 or i == 0 else 1.0, k / 5), 2)
p, n = on_torso(0.901, 0.0, lift=0.017)
tb.box(p, (0.056, 0.044, 0.008), plate_axes(n), "Kit", kit_rect("silver"), kit_uv("silver"))
for turn in (0.55, 1.15, -0.75, 2.75, -2.7, 3.5):  # keepers (帯革止め)
    p, n = on_torso(0.901, turn, lift=0.0155)
    tb.box(p, (0.017, 0.060, 0.007), plate_axes(n), "Kit", kit_rect("leather"), kit_uv("leather"))


def pouch(y, theta, size, cell="leather", lid=0.35, stud=True):
    """A box on the belt with a rounded face, a lid proud of it and a stud."""
    w, h, d = size
    p, n = on_torso(y, theta, lift=0.013 + d / 2)
    axes = plate_axes(n)
    tb.box(p, size, axes, "Kit", kit_rect(cell), kit_uv(cell))
    tb.box(p + n * d * 0.5, (w * 0.86, h * 0.92, 0.008), axes, "Kit", kit_rect(cell), kit_uv(cell))
    top = p + Vector((0, h * (0.5 - lid / 2) + 0.002, 0)) + n * 0.004
    tb.box(top, (w * 1.05, h * lid, d * 1.05), axes, "Kit", kit_rect(cell), kit_uv(cell))
    if stud:
        at = top + n * (d * 0.525 + 0.001) - Vector((0, h * lid * 0.25, 0))
        tb.box(at, (0.010, 0.010, 0.004), axes, "Kit", kit_rect("silver"), kit_uv("silver"))


# Holster (拳銃入れ) on the right hip; handcuff case (手錠入れ) at the left rear; the baton (警棒)
# in its ring behind the left arm; the radio on the left front.
pouch(0.852, -math.pi / 2 - 0.10, (0.080, 0.165, 0.040), lid=0.28)
pouch(0.892, math.pi - 0.62, (0.078, 0.072, 0.034))
pouch(0.895, 0.98, (0.056, 0.092, 0.030), cell="radio", lid=0.2, stud=False)
p, n = on_torso(0.90, math.pi / 2 + 0.52, lift=0.034)
drop = Vector((0, 1, 0))
tb.tube(
    [p + drop * 0.045, p + drop * 0.040, p - drop * 0.09, p - drop * 0.215, p - drop * 0.222],
    0.0155,
    8,
    "Kit",
    kit_uv("glossblack"),
)
tb.box(p, (0.046, 0.034, 0.042), plate_axes(n), "Kit", kit_rect("leather"), kit_uv("leather"))

# Left chest: rank insignia (階級章) and ID badge (識別章), plain plates (備考十: 左胸部).
for y, w, hgt, cell in ((1.284, 0.056, 0.017, "rank"), (1.263, 0.036, 0.013, "idbadge")):
    p, n = on_torso(y, 0.62, lift=0.004)
    tb.box(p, (w, hgt, 0.004), plate_axes(n), "Kit", kit_rect(cell), kit_uv(cell))
# Radio speaker-mic on the right chest, its curled lead under the arm.
p, n = on_torso(1.335, -0.66, lift=0.012)
tb.box(p, (0.038, 0.060, 0.022), plate_axes(n), "Kit", kit_rect("radio"), kit_uv("radio"))
lead = [
    on_torso(y, th, lift=0.007)[0]
    for y, th in ((1.306, -0.68), (1.25, -0.86), (1.16, -1.08), (1.05, -1.2), (0.94, -1.24))
]
tb.tube(lead, 0.0032, 5, "Kit", kit_uv("cord"))
# 警笛 on a black cord (約60cm の黒ひも) from the left shoulder strap into the left breast pocket.
cord = []
for y, th in ((1.440, 0.98), (1.405, 0.92), (1.355, 0.86), (1.31, 0.82), (1.262, 0.78), (1.240, 0.76)):
    cord.append(on_torso(y, th, lift=0.006)[0])
tb.tube(cord, 0.0032, 5, "Kit", kit_uv("cord"))
p, n = on_torso(1.236, 0.76, lift=0.008)
tb.box(p, (0.012, 0.022, 0.010), plate_axes(n), "Kit", kit_rect("silver"), kit_uv("silver"))
tb.done("Torso")

# ---------------------------------------------------------------- what the collar's V shows
V_LOW = fig.trunk_v(1.315, fig.UNIFORM)
vb = Builder(["Shirtfront"])
fig.add_shirtfront(vb, fig.UNIFORM, 0, low=V_LOW, half=0.075)
fig.add_collar(vb, fig.UNIFORM, 0, 0.95, stand=0.024, grow=-0.002)
vb.done("Tie")
ob = Builder(["Skin"])
fig.add_shirtfront(ob, fig.UNIFORM, 0, low=fig.trunk_v(1.36, fig.UNIFORM), half=0.070)
for f in ob.bm.faces:
    for loop in f.loops:
        loop[ob.uv].uv = fig.PLAIN_SKIN
ob.done("OpenNeck")

# ---------------------------------------------------------------- head, hair, cap (制帽)
head = fig.head_part()
skull = head.bvh()
head.finish("Head", [MAT["Skin"]])
# Cropped, and flat under the cap.
fig.hair_part(skull, fig.round_head(40, 66, 92, 134), lambda a, t: 0.0060, locks=1.2).finish("HairShort", [MAT["Hair"]])

CAP_B0, CAP_B1 = 1.698, 1.740  # the band: just above the eyebrows
BAND = (0.0885, 0.1045, -0.006)  # half-width, half-depth, middle z


def crown_rings(grow=0.0):
    rx, rz, cz = BAND
    return [
        (CAP_B1, rx + grow, rz + grow, cz),
        (CAP_B1 + 0.012, rx + 0.014 + grow, rz + 0.012 + grow, cz + 0.001),
        (CAP_B1 + 0.030, rx + 0.033 + grow, rz + 0.026 + grow, cz + 0.003),
        (CAP_B1 + 0.038, rx + 0.036 + grow, rz + 0.029 + grow, cz + 0.004),
        (CAP_B1 + 0.045 + grow, rx + 0.030 + grow, rz + 0.023 + grow, cz + 0.004),
        (CAP_B1 + 0.050 + grow, rx - 0.010 + grow, rz - 0.012 + grow, cz + 0.003),
        (CAP_B1 + 0.049 + grow, rx - 0.050 + grow, rz - 0.056 + grow, cz + 0.002),
    ]


def front_lift(builder, amount):
    """Raise the front of the crown (the saddle of a peaked cap)."""
    for v in builder.bm.verts:
        if v.co.y > CAP_B1 + 0.005:
            c = max(0.0, v.co.z) / 0.13
            v.co.y += amount * c * c * min(1.0, (v.co.y - CAP_B1) / 0.03)


cb = Builder(["Kit"])
cb.loft(crown_rings(), 24, "Kit", lambda s, row: kit_uv("capnavy", s, row / 6), cap_top=True)
front_lift(cb, 0.016)
rx, rz, cz = BAND
cb.loft(
    [(CAP_B0, rx, rz, cz), (CAP_B1, rx + 0.0015, rz + 0.0015, cz)], 24, "Kit", lambda s, row: kit_uv("capband", s, row)
)
# Inside of the band (seen from below when the head tilts).
cb.loft(
    [(CAP_B0 + 0.03, rx - 0.004, rz - 0.004, cz), (CAP_B0, rx - 0.004, rz - 0.004, cz), (CAP_B0, rx, rz, cz)],
    24,
    "Kit",
    lambda s, row: kit_uv("glossblack"),
)


def band_at(th, lift=0.0):
    n = Vector((math.sin(th) / rx, 0, math.cos(th) / rz)).normalized()
    return Vector((rx * math.sin(th), 0, cz + rz * math.cos(th))) + n * lift, n


# Visor (ひさし): a black plate from the band's front, curving down.
VIS, STEPS = 12, 3
sheets = []
for thick in (0.0, -0.003):
    rows = []
    for k in range(STEPS + 1):
        t = k / STEPS
        row = []
        for i in range(VIS + 1):
            th = -1.18 + 2.36 * i / VIS
            reach = 0.052 * max(0.0, math.cos(th * 1.27)) ** 0.6 * t
            p, _ = band_at(th, 0.001 + reach)
            row.append(cb.bm.verts.new((p.x, CAP_B0 + 0.004 + thick - 0.42 * reach - 5.0 * reach**2, p.z)))
        rows.append(row)
    sheets.append(rows)
visor = []
for rows, name in ((sheets[0], "glossblack"), (sheets[1], "leather")):
    for k in range(STEPS):
        for i in range(VIS):
            uvs = [
                kit_uv(name, *q)
                for q in (
                    (i / VIS, k / STEPS),
                    ((i + 1) / VIS, k / STEPS),
                    ((i + 1) / VIS, (k + 1) / STEPS),
                    (i / VIS, (k + 1) / STEPS),
                )
            ]
            visor.append((rows[k][i], rows[k][i + 1], rows[k + 1][i + 1], rows[k + 1][i], uvs, rows is sheets[1]))
for a, b, c, d, uvs, below in visor:
    # Counter-clockwise from above for the top sheet, from below for the lower one.
    order = ((a, b, c, d), uvs) if below else ((d, c, b, a), uvs[::-1])
    cb.add(order[0], "Kit", order[1])
for i in range(VIS):
    a, b, c, d = sheets[0][-1][i], sheets[0][-1][i + 1], sheets[1][-1][i + 1], sheets[1][-1][i]
    cb.add((d, c, b, a), "Kit", [kit_uv("glossblack")] * 4)
# Chin strap (あごひも) across the front of the band, a button at each end.
strap = [band_at(-1.42 + 2.84 * i / 12, 0.003) for i in range(13)]
cb.strip(
    [p + Vector((0, CAP_B0 + 0.012, 0)) for p, _ in strap],
    [n for _, n in strap],
    0.011,
    "Kit",
    lambda a, b: kit_uv("glossblack", a, b),
)
for th in (-1.47, 1.47):
    p, n = band_at(th, 0.005)
    cb.box(
        p + Vector((0, CAP_B0 + 0.012, 0)),
        (0.011, 0.011, 0.005),
        plate_axes(n),
        "Kit",
        kit_rect("gold"),
        kit_uv("gold"),
    )
# The badge on the crown's front, leaning out with it.
badge_n = Vector((0, -0.45, 1)).normalized()
cb.box(
    (0, CAP_B1 + 0.025, cz + rz + 0.0235),
    (0.034, 0.040, 0.004),
    plate_axes(badge_n),
    "Kit",
    kit_rect("capbadge"),
    kit_uv("gold"),
)
cb.done("Cap")

# White cap cover (白色帽子覆い) over the crown for traffic duty.
ccb = Builder(["Reflective"])
cover = crown_rings(grow=0.0035)
cover[0] = (CAP_B1 - 0.003, rx + 0.004, rz + 0.004, cz)
ccb.loft(cover, 24, "Reflective", lambda s, row: kit_uv("white", s, 1 - row / 6), cap_top=True)
front_lift(ccb, 0.016)
ccb.done("CapCover")

# ---------------------------------------------------------------- arms and legs


def add_patch(arm, y, rx, rz):
    """The sleeve patch (エンブレムの位置、右袖上腕部): a plain patch, no emblem or name."""
    x0 = -fig.SHOULDER[0]
    path = []
    for k in range(7):
        th = -math.pi / 2 - 0.58 + 1.16 * k / 6
        path.append(
            (
                Vector((x0 + (rx + 0.002) * math.sin(th), y, -0.004 + (rz + 0.002) * math.cos(th))),
                Vector((math.sin(th), 0, math.cos(th))),
            )
        )
    arm.strip([p for p, _ in path], [n for _, n in path], 0.066, "Kit", lambda a, b: kit_uv("patch", a, 1 - b))


GLOVE_UV = (0.62, 0.60)  # the plain middle of knit.jpg's back
for side, end in ((1, "L"), (-1, "R")):
    for short in (False, True):
        make = fig.upper_arm_short if short else fig.upper_arm
        ob = make(
            side, f"UpperArm{'Short' if short else ''}{end}", [MAT["Shirt"], MAT["Skin"]] if short else [MAT["Shirt"]]
        )
        if side < 0:
            pb = Builder(["Kit"])
            add_patch(
                pb,
                fig.SHOULDER[1] - (0.075 if short else 0.090),
                0.0510 if short else 0.0485,
                0.0575 if short else 0.0535,
            )
            patch = pb.done("Patch", origin=(side * fig.SHOULDER[0], fig.SHOULDER[1], 0.0))
            with bpy.context.temp_override(
                active_object=ob, selected_editable_objects=[ob, patch], selected_objects=[ob, patch]
            ):
                bpy.ops.object.join()
    fig.forearm(side, f"Forearm{end}", [MAT["Shirt"], MAT["Hands"]], GLOVE_UV)
    fig.forearm_bare(side, f"ForearmBare{end}", [MAT["Skin"], MAT["Hands"]])
    fig.thigh(side, f"Thigh{end}", [MAT["Pants"]])
    fig.shin(side, f"Shin{end}", [MAT["Pants"], MAT["Shoes"]])

# ---------------------------------------------------------------- vest (夜光チョッキ)
vestb = Builder(["Vest", "Reflective"])
VEST_LOW, VEST_HIGH = 0.950, 1.300


def vest_ring(y, grow, n=20):
    v = fig.trunk_v(y, fig.UNIFORM)
    ring = []
    for i in range(n):
        p, out = fig.trunk_at(fig.UNIFORM, SEAM + 2 * math.pi * i / n, v)
        # Hangs straight from the chest instead of following the waist.
        ring.append(p + out * (grow + 0.010 * fig.bump(y, 1.09, 0.09)))
    return ring


heights = [VEST_LOW, 1.00, 1.06, 1.12, 1.18, 1.24, VEST_HIGH]
vestb.skin(
    [vest_ring(y, 0.013) for y in heights], lambda i, k: (i / 20, (heights[k] - VEST_LOW) / (VEST_HIGH - VEST_LOW)), 0
)
for y0, y1 in ((1.005, 1.045), (1.115, 1.155)):
    vestb.skin([vest_ring(y0, 0.0155), vest_ring(y1, 0.0155)], lambda i, k: kit_uv("silver", i / 20, k), 1)
# Shoulder straps front → over the shoulder → back, each with a reflective stripe.
for side in (1, -1):
    path = [on_torso(y, side * th, 0.0145) for y, th in ((1.292, 0.62), (1.35, 0.72), (1.40, 0.86))]
    path += [
        (Vector((side * 0.120, 1.478, 0.028)), Vector((side * 0.35, 1, 0.5)).normalized()),
        (Vector((side * 0.118, 1.490, -0.014)), Vector((side * 0.35, 1, 0)).normalized()),
        (Vector((side * 0.120, 1.478, -0.060)), Vector((side * 0.35, 1, -0.6)).normalized()),
    ]
    path += [
        on_torso(y, side * th, 0.0145)
        for y, th in ((1.41, math.pi - 0.80), (1.35, math.pi - 0.70), (1.292, math.pi - 0.62))
    ]
    pts, ns = [p for p, _ in path], [n for _, n in path]
    vestb.strip(pts, ns, 0.066, "Vest", lambda a, b: (0.05 + b * 0.1, 0.1 + 0.8 * a))
    vestb.strip([p + n * 0.0025 for p, n in path], ns, 0.030, "Reflective", lambda a, b: kit_uv("silver", b, a))
vestb.done("Vest")

# ---------------------------------------------------------------- poses and variants (scene extras)
HALF_PI = math.pi / 2
POSES = {
    # Rotation (x, y, z) in radians of each pivot; parts not listed stay at 0. Arms lift sideways
    # about Z (left arm +, right arm −); rotation.x swings a limb forward (−) / back (+).
    "rest": {},
    # 施行令第4条「腕を横に水平にあげた状態」: traffic parallel to the arms = 青, traffic facing the
    # officer's front or back = 赤. Lowering the arms without turning keeps the same meaning.
    "signalHorizontal": {"UpperArmL": [0, 0, HALF_PI], "UpperArmR": [0, 0, -HALF_PI]},
    # 「腕を垂直にあげた状態」(and while raising or lowering between horizontal and vertical):
    # traffic parallel to the arms as they were horizontal = 黄, facing traffic = 赤.
    "signalVertical": {"UpperArmL": [0, 0, math.pi], "UpperArmR": [0, 0, -math.pi]},
    # Palm toward a right-turning vehicle: 停止の合図 (right arm forward).
    "stopRight": {"UpperArmR": [-1.50, 0, 0], "ForearmR": [-0.10, 0, 0]},
}
POLICE = {
    "skeleton": "human.glb (UpperArm/Forearm/Thigh/Shin pivots)",
    "poses": POSES,
    "variants": {
        "patrol": {"show": ["Cap", "Tie", "UpperArmL", "UpperArmR", "ForearmL", "ForearmR"], "handsColor": "skin"},
        "traffic": {
            "show": ["Cap", "CapCover", "Vest", "Tie", "UpperArmL", "UpperArmR", "ForearmL", "ForearmR"],
            "handsColor": "gloves",
        },
        "summer": {
            "show": ["Cap", "OpenNeck", "UpperArmShortL", "UpperArmShortR", "ForearmBareL", "ForearmBareR"],
            "shirtColor": "summerShirt",
            "pantsColor": "summerTrousers",
        },
    },
    "colors": {k: f"#{v:06x}" for k, v in COLORS.items()},
}
# Exported as a JSON object in the scene extras; GLTFLoader puts it on gltf.scene.userData.police.
SCENE["police"] = POLICE

for ob in list(SCENE.objects):
    ob.select_set(False)
os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format="GLB",
    export_yup=False,
    export_apply=True,
    export_extras=True,
    export_draco_mesh_compression_enable=True,
    export_image_format="AUTO",
    export_cameras=False,
    export_lights=False,
)
tris = {o.name: sum(len(p.vertices) - 2 for p in o.data.polygons) for o in SCENE.objects if o.type == "MESH"}
log("exported", file=OUT, bytes=os.path.getsize(OUT), tris=tris, total=sum(tris.values()))
