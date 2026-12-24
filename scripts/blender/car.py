# Procedural compact hatchback (+ taxi variant and a low-poly LOD) for TOKYO OPEN DRIVE.
#
#   nix develop .#blender -c blender --background --factory-startup \
#     --python scripts/blender/car.py -- public/models/car.glb [preview-dir]
#
# Everything is modelled directly in game coordinates (+Y up, +Z forward, +X = the car's left)
# and exported with export_yup=False, so the glTF needs no axis conversion. Dimensions follow
# src/physics/vehicle.ts: 4.30 × 1.84 × 1.45 m, wheels at x ±0.82, z ±1.35, hub y −0.50,
# tyre radius 0.36, ground at y −0.86. Textures come from assets/car/textures (see README there).
import itertools
import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from vehicle_common import cut, disc_uv, skin_uv, tile_uv, uv_layer  # noqa: E402
from vehicle_layout import HATCHBACK  # noqa: E402  (vehicle_common puts scripts/textures on the path)

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TEX = os.path.join(ROOT, "assets", "car", "textures")
ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
OUT = os.path.abspath(ARGS[0]) if ARGS else os.path.join(ROOT, "public", "models", "car.glb")
PREVIEW = os.path.abspath(ARGS[1]) if len(ARGS) > 1 else None

WHEEL_Z = 1.35
HUB_Y = -0.50
ARCH_R = 0.41


def log(event, **fields):
    print(json.dumps({"event": event, **fields}, ensure_ascii=False), flush=True)


bpy.ops.wm.read_factory_settings(use_empty=True)
SCENE = bpy.context.scene


# ---------------------------------------------------------------------------- materials


def lin(hex_color):
    """sRGB 0xRRGGBB → linear RGBA (Principled BSDF inputs are linear)."""

    def ch(v):
        v /= 255
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4

    return (ch((hex_color >> 16) & 255), ch((hex_color >> 8) & 255), ch(hex_color & 255), 1.0)


MAT = {}
IMAGES = {}


def image(name):
    path = os.path.join(TEX, name)
    if not os.path.exists(path):
        log("texture_missing", file=name)
        return None
    if name not in IMAGES:
        IMAGES[name] = bpy.data.images.load(path)
    return IMAGES[name]


def material(
    name,
    color=0xFFFFFF,
    metallic=0.0,
    roughness=0.5,
    coat=0.0,
    alpha=1.0,
    tex=None,
    tint=None,
    emissive=None,
    normal=None,
    rough_tex=None,
):
    """Principled material; `emissive` = hex colour (or True to reuse the texture), `tint` multiplies
    the texture, `alpha` "tex" takes the texture's own, `rough_tex` holds shares of the roughness (G)
    and metalness (B)."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = lin(color)
    b.inputs["Metallic"].default_value = metallic
    b.inputs["Roughness"].default_value = roughness
    if coat:
        b.inputs["Coat Weight"].default_value = coat
        b.inputs["Coat Roughness"].default_value = 0.04
    node = None
    img = image(tex) if tex else None
    if img:
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = img
        shown = node.outputs["Color"]
        if tint is not None:
            # Image × constant is how the glTF exporter writes baseColorFactor.
            mix = nt.nodes.new("ShaderNodeMix")
            mix.data_type = "RGBA"
            mix.blend_type = "MULTIPLY"
            mix.inputs["Factor"].default_value = 1.0
            nt.links.new(shown, mix.inputs[6])
            mix.inputs[7].default_value = lin(tint)
            shown = mix.outputs[2]
        nt.links.new(shown, b.inputs["Base Color"])
        if alpha == "tex":
            nt.links.new(node.outputs["Alpha"], b.inputs["Alpha"])
            m.surface_render_method = "BLENDED"
    if emissive is not None:
        if emissive is True and node is not None:
            nt.links.new(node.outputs["Color"], b.inputs["Emission Color"])
        else:
            b.inputs["Emission Color"].default_value = lin(color if emissive is True else emissive)
        b.inputs["Emission Strength"].default_value = 1.0
    if normal:
        relief = nt.nodes.new("ShaderNodeTexImage")
        relief.image = image(normal)
        relief.image.colorspace_settings.name = "Non-Color"
        way = nt.nodes.new("ShaderNodeNormalMap")
        nt.links.new(relief.outputs["Color"], way.inputs["Color"])
        nt.links.new(way.outputs["Normal"], b.inputs["Normal"])
    if rough_tex:
        packed = nt.nodes.new("ShaderNodeTexImage")
        packed.image = image(rough_tex)
        packed.image.colorspace_settings.name = "Non-Color"
        parts = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(packed.outputs["Color"], parts.inputs["Color"])
        for channel, socket, factor in (("Green", "Roughness", roughness), ("Blue", "Metallic", metallic)):
            scale = nt.nodes.new("ShaderNodeMath")
            scale.operation = "MULTIPLY"
            nt.links.new(parts.outputs[channel], scale.inputs[0])
            scale.inputs[1].default_value = factor
            nt.links.new(scale.outputs["Value"], b.inputs[socket])
    MAT[name] = m
    return m


# Paint and lamp materials are cloned per car at runtime (colour, lamp state).
material("Paint", metallic=0.55, roughness=0.80, coat=1.0, tex="paint.jpg", tint=0x1F5FBF, rough_tex="paint_rough.jpg")
# Unpainted black plastic, wheel-well liners.
material("Trim", roughness=0.72, tex="plastic.jpg", normal="plastic_normal.png")
# The parked wipers look like Trim but have their own material: the cockpit (cockpit.glb) has
# moving wipers of its own and hides these from the driver's seat, as it hides Interior and Seat.
material("Wiper", roughness=0.62, tex="plastic.jpg")
material("Blackout", roughness=0.16, coat=1.0, tex="glass_far.jpg", tint=0x6A6E75)  # gloss-black B-pillar
material("Glass", roughness=0.05, alpha="tex", tex="glass.png")
material("GlassLow", metallic=0.4, roughness=0.12, tex="glass_far.jpg")  # opaque for the LOD
material("Gap", 0x07080A, roughness=0.8)  # the dark of a joint: nothing of it can be seen
material("Chrome", metallic=1.0, roughness=0.16, tex="chrome.jpg", tint=0xD9DDE2)
material("Mirror", 0xB8C2CC, metallic=1.0, roughness=0.03)  # clean: the law wants it so
material("Interior", roughness=0.85, tex="plastic.jpg", tint=0xE8E8F0, normal="plastic_normal.png")
material("Seat", roughness=0.9, tex="cloth.jpg", normal="cloth_normal.png")
material("HeadLamp", tex="lamp_front.jpg", roughness=0.10, coat=1.0, emissive=True)
material("TailLamp", 0x8A0A0A, tex="lamp_rear.jpg", roughness=0.12, coat=1.0, emissive=True)
material("IndicatorL", tex="lens.jpg", tint=0xC96A00, roughness=0.15, emissive=0xFF8A00)
material("IndicatorR", tex="lens.jpg", tint=0xC96A00, roughness=0.15, emissive=0xFF8A00)
material("Reverse", tex="lens.jpg", tint=0xDADDE0, roughness=0.1, emissive=0xFFFFFF)
material("Reflector", tex="lens.jpg", tint=0x9A0808, roughness=0.25)
material("Grille", tex="mesh.jpg", roughness=0.55, normal="mesh_normal.png")
material("PlatePrivate", tex="plate_private.png", roughness=0.5)
material("PlateCommercial", tex="plate_commercial.png", roughness=0.5)
material("TaxiSign", 0xF6EFC8, tex="taxi_sign.png", roughness=0.35, emissive=True)
material("TaxiSignBody", tex="white_plastic.jpg", roughness=0.45)
material("Vacancy", tex="vacancy_sign.png", roughness=0.3, emissive=True)
material("TireTread", 0x1B1C1E, tex="tire_tread.png", roughness=0.92)
material("TireSidewall", 0x1F2023, tex="tire_sidewall.png", roughness=0.85)
material("Rim", metallic=0.9, roughness=0.34, tex="rim.jpg", tint=0xD2D6DC)
material("Disc", metallic=0.8, roughness=0.45, tex="disc.jpg", tint=0x8A8D91)
material("Caliper", roughness=0.5, tex="caliper.jpg")
material("LampLowFront", tex="lamp_front.jpg", roughness=0.1, emissive=True)
material("LampLowRear", tex="lamp_rear.jpg", roughness=0.1, emissive=True)
# Everything else of the far car in one picture, so that it is one draw call (vehicle_wear.py far_sheet).
material("FarSheet", roughness=0.7, tex="far_sheet.jpg")


# ---------------------------------------------------------------------------- mesh helpers


def new_object(name, bm, mats, parent=None, smooth=True, sharp_angle=None):
    if sharp_angle is not None:
        for e in bm.edges:
            if len(e.link_faces) == 2 and e.calc_face_angle(0) > math.radians(sharp_angle):
                e.smooth = False
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(MAT[m])
    for p in me.polygons:
        p.use_smooth = smooth
    ob = bpy.data.objects.new(name, me)
    SCENE.collection.objects.link(ob)
    if parent is not None:
        ob.parent = parent
    return ob


def empty(name, parent=None):
    ob = bpy.data.objects.new(name, None)
    SCENE.collection.objects.link(ob)
    if parent is not None:
        ob.parent = parent
    return ob


def apply_modifiers(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    ob.modifiers.clear()
    old = ob.data
    ob.data = me
    bpy.data.meshes.remove(old)


def join_into(target, objects):
    """Merge meshes into `target` (one object, one glTF mesh → one draw call per material)."""
    objects = [o for o in objects if o is not target and o.type == "MESH"]
    if not objects:
        return target
    # Join merges UV maps by name and drops them when the target has none: give everyone one.
    for o in [target, *objects]:
        if "UVMap" not in o.data.uv_layers:
            # A new map starts as a per-face 0–1 unwrap, which would split every vertex on export.
            layer = o.data.uv_layers.new(name="UVMap")
            for d in layer.data:
                d.uv = (0.0, 0.0)
    for o in objects:  # parents are identity empties here, but bake their transforms anyway
        o.data.transform(o.matrix_world)
        o.matrix_world = target.matrix_world.inverted()
    with bpy.context.temp_override(
        active_object=target, selected_editable_objects=[target, *objects], selected_objects=[target, *objects]
    ):
        bpy.ops.object.join()
    return target


def mark_sharp(ob, angle):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    for e in bm.edges:
        if len(e.link_faces) == 2 and e.calc_face_angle(0) > math.radians(angle):
            e.smooth = False
    bm.to_mesh(ob.data)
    bm.free()


def box(bm, center, size, mat=0, rot=None):
    """Axis-aligned (then optionally rotated) box added to `bm`; returns its faces."""
    cx, cy, cz = center
    sx, sy, sz = (s / 2 for s in size)
    vs = []
    for dx, dy, dz in [
        (-1, -1, -1),
        (1, -1, -1),
        (1, 1, -1),
        (-1, 1, -1),
        (-1, -1, 1),
        (1, -1, 1),
        (1, 1, 1),
        (-1, 1, 1),
    ]:
        p = Vector((dx * sx, dy * sy, dz * sz))
        if rot is not None:
            p = rot @ p
        vs.append(bm.verts.new(p + Vector((cx, cy, cz))))
    faces = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (2, 3, 7, 6), (1, 2, 6, 5), (0, 4, 7, 3)]
    out = []
    for f in faces:
        face = bm.faces.new([vs[i] for i in f])
        face.material_index = mat
        out.append(face)
    return out


def cylinder_x(bm, x0, x1, radius, segments, mat_side=0, mat_cap=None, center=(0.0, 0.0)):
    """Closed cylinder along X from x0 to x1 (cap at x1 gets `mat_cap`)."""
    cy, cz = center
    ring0, ring1 = [], []
    for i in range(segments):
        a = 2 * math.pi * i / segments
        y, z = cy + radius * math.cos(a), cz + radius * math.sin(a)
        ring0.append(bm.verts.new((x0, y, z)))
        ring1.append(bm.verts.new((x1, y, z)))
    for i in range(segments):
        j = (i + 1) % segments
        f = bm.faces.new((ring0[i], ring0[j], ring1[j], ring1[i]))
        f.material_index = mat_side
    f0 = bm.faces.new(list(reversed(ring0)))
    f1 = bm.faces.new(ring1)
    f0.material_index = mat_side
    f1.material_index = mat_side if mat_cap is None else mat_cap


# ---------------------------------------------------------------------------- body loft

# Piecewise-linear profiles along z (front +2.15 → rear −2.15); subdivision smooths them.
HALF_WIDTH = [
    (2.15, 0.66),
    (2.12, 0.80),
    (2.05, 0.870),
    (1.92, 0.900),
    (1.75, 0.915),
    (1.4, 0.92),
    (-1.6, 0.92),
    (-1.9, 0.905),
    (-2.02, 0.885),
    (-2.10, 0.82),
    (-2.15, 0.68),
]
BOTTOM = [
    (2.15, -0.46),
    (2.12, -0.56),
    (2.05, -0.62),
    (1.9, -0.655),
    (1.6, -0.675),
    (-1.6, -0.675),
    (-1.9, -0.645),
    (-2.05, -0.60),
    (-2.12, -0.54),
    (-2.15, -0.46),
]
SHOULDER = [
    (2.15, -0.06),
    (2.12, 0.005),
    (2.05, 0.045),
    (1.92, 0.070),
    (1.6, 0.095),
    (1.2, 0.122),
    (0.93, 0.130),  # 2026-10-05: was 0.162, lowered with the cowl (see TOP)
    (0.5, 0.178),
    (0.0, 0.192),
    (-0.5, 0.206),
    (-1.0, 0.222),
    (-1.5, 0.238),
    (-1.76, 0.245),
    (-1.9, 0.236),
    (-2.02, 0.19),
    (-2.10, 0.08),
    (-2.15, -0.05),
]
TOP = [
    (2.15, -0.01),
    (2.12, 0.045),
    (2.05, 0.085),
    (1.92, 0.112),
    (1.6, 0.134),
    (1.2, 0.153),
    # Windscreen base (cowl), 2026-10-05: was 0.198, 3.8 cm lower so the glass reaches 5° below the
    # V2 eye point of UN R125 for the driver's seat (knowledge/cockpit-blender.md); the bonnet's rear
    # and the screen's lower part follow it.
    (0.93, 0.160),
    (0.80, 0.250),
    (0.65, 0.338),
    (0.50, 0.415),
    (0.35, 0.485),
    (0.20, 0.548),
    (0.05, 0.585),
    (-0.12, 0.600),
    (-0.6, 0.606),
    (-0.95, 0.600),
    (-1.20, 0.585),
    (-1.36, 0.555),
    (-1.52, 0.48),
    (-1.64, 0.405),
    (-1.76, 0.31),
    (-1.90, 0.262),
    (-2.02, 0.205),
    (-2.10, 0.095),
    (-2.15, -0.03),
]
# Station z values: window and pillar edges fall on stations so material borders follow them.
STATIONS = [
    2.15,
    2.12,
    2.05,
    1.92,
    1.75,
    1.55,
    1.35,
    1.15,
    0.93,
    0.80,
    0.65,
    0.50,
    0.35,
    0.20,
    0.05,
    -0.12,
    -0.30,
    -0.42,
    -0.60,
    -0.80,
    -0.95,
    -1.10,
    -1.20,
    -1.36,
    -1.52,
    -1.64,
    -1.76,
    -1.90,
    -2.02,
    -2.10,
    -2.15,
]
# Half cross-section parts (segments each): underbody, rocker, side, shoulder, window, roof rail, top.
SEG = [3, 2, 5, 2, 2, 1, 4]
PART = [p for p, n in enumerate(SEG) for _ in range(n)]
NSEG = len(PART)
BELT_J = sum(SEG[:4])  # vertex index of the beltline (crisp shoulder crease)


def interp(table, z):
    pts = sorted(table)
    if z <= pts[0][0]:
        return pts[0][1]
    if z >= pts[-1][0]:
        return pts[-1][1]
    for (z0, v0), (z1, v1) in zip(pts, pts[1:], strict=False):
        if z0 <= z <= z1:
            return v0 + (v1 - v0) * (z - z0) / (z1 - z0)
    return pts[-1][1]


def section(z):
    """Right half (x ≥ 0) of the cross-section at z: NSEG+1 points, bottom centre → top centre."""
    w, yb, ys, yt = interp(HALF_WIDTH, z), interp(BOTTOM, z), interp(SHOULDER, z), interp(TOP, z)
    g = min(1.0, max(0.0, yt - ys) / 0.4)  # 0 on bonnet/boot, 1 under the full-height roof
    x5 = w - 0.05 - 0.13 * g  # tumblehome
    key = [
        (0.0, yb),
        (w - 0.12, yb),
        (w, yb + 0.12),
        (w + 0.012, ys - 0.10),
        (w - 0.035, ys),
        (x5, max(ys + 0.012, yt - 0.065)),
        (x5 - 0.035 - 0.08 * (1 - g), max(ys + 0.022, yt - 0.025)),
        (0.0, yt),
    ]
    pts = []
    for k, n in enumerate(SEG):
        (xa, ya), (xb, yb2) = key[k], key[k + 1]
        for i in range(n):
            t = i / n
            pts.append((xa + (xb - xa) * t, ya + (yb2 - ya) * t))
    pts.append(key[-1])
    return pts


def face_material(part, z_mid, h_mid):
    """Material slot for a loft face (see BODY_MATS)."""
    if part == 0:
        return 1  # Trim (underbody)
    if part == 4 and h_mid > 0.06:  # side glass band
        if -0.42 < z_mid < -0.30:
            return 3  # Blackout B-pillar
        if -0.30 < z_mid < 0.93 or -1.10 < z_mid < -0.42 or -1.52 < z_mid < -1.20:
            return 2  # Glass
    if part == 6:
        if 0.20 < z_mid < 0.93 and h_mid > 0.03:
            return 2  # windscreen
        if -1.76 < z_mid < -1.36:
            return 2  # hatch glass
    return 0  # Paint


BODY_MATS = [
    "Paint",
    "Trim",
    "Glass",
    "Blackout",
    "Gap",
    "HeadLamp",
    "TailLamp",
    "IndicatorL",
    "IndicatorR",
    "Reverse",
    "Reflector",
    "Grille",
    "Chrome",
]
M = {name: i for i, name in enumerate(BODY_MATS)}


def smoothstep(a, b, x):
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def bell(x, width):
    return math.exp(-((x / width) ** 2))


def warp(p):
    """Bend the loft's flat ends: seen from above the nose and the tail are bows (so the lamps look round
    the corner), and from the side the nose leans back above the bumper."""
    x, y, z = p
    if z > 1.4:
        k = smoothstep(1.4, 2.12, z)
        p.z = z - k * (HATCHBACK.bow[0] * (x / 0.95) ** 2 + 0.050 * smoothstep(-0.20, 0.06, y))
    elif z < -1.8:
        k = smoothstep(-1.8, -2.12, z)
        p.z = z + k * (HATCHBACK.bow[1] * (x / 0.95) ** 2 + 0.035 * smoothstep(-0.26, -0.20, y))


def sculpt(p):
    """The pressed lines of the doors, wings and bonnet, on the fine skin only."""
    x, y, z = p
    side = 1 if x > 0 else -1
    if abs(x) > 0.80 and -0.62 < y < 0.14:
        ends = smoothstep(2.05, 1.6, z) * smoothstep(-2.02, -1.7, z)
        line = 0.055 - 0.022 * z  # the shoulder's edge, rising to the rear
        push = 0.010 * bell(y - line, 0.030) - 0.016 * bell(y - (line - 0.105), 0.060)
        push += 0.010 * bell(y + 0.40, 0.055) - 0.007 * bell(y + 0.27, 0.05)
        flare = 0.0
        for wheel in (WHEEL_Z, -WHEEL_Z):
            r = math.hypot(z - wheel, y - HUB_Y)
            if r < 0.62:
                flare = max(flare, smoothstep(0.62, 0.46, r))
        p.x = x + side * ends * (push * (1 - flare) + 0.010 * flare)
    if 0.98 < z < 2.02 and y > 0.02 and abs(x) < 0.80:
        crease = 0.40 + 0.16 * smoothstep(2.0, 1.0, z)
        p.y = y + 0.009 * bell(abs(x) - crease, 0.05) * smoothstep(0.98, 1.15, z) * smoothstep(2.02, 1.8, z)


def front_and_rear(bm, fine):
    """Lamps, grilles, bumper and plate recess, cut into the skin. The far car's are flat."""
    deep = (lambda d: d) if fine else (lambda d: 0.0)
    paint = {M["Paint"]}
    for side, tag in ((1, "L"), (-1, "R")):
        eye = [(-0.225, -0.030), (-0.05, -0.066), (0.20, -0.036), (0.235, 0.050), (0.10, 0.066), (-0.215, 0.018)]
        yaw = side * math.radians(27)
        at = (side * 0.655, -0.045, 1.95)
        cut(bm, at, yaw, eye, M["HeadLamp"], paint, side, depth=deep(0.006), lip=M["Gap"])
        under = [(-0.06, -0.094), (0.185, -0.066), (0.185, -0.049), (-0.06, -0.078)]
        cut(bm, at, yaw, under, M[f"Indicator{tag}"], paint, side, depth=deep(0.003), lip=M["Gap"])
        # The bumper's corners: a black pocket with the fog lamp in it.
        low = (side * 0.735, -0.40, 1.95)
        pocket = [(-0.085, -0.075), (0.085, -0.095), (0.115, 0.035), (0.075, 0.085), (-0.055, 0.045)]
        cut(bm, low, yaw, pocket, M["Trim"], paint, side, depth=deep(0.022), tile=0.5)
        round_ = [
            (0.005 + 0.036 * math.cos(a), -0.02 + 0.036 * math.sin(a)) for a in [i * math.pi / 5 for i in range(10)]
        ]
        cut(bm, low, yaw, round_, M["Chrome"], {M["Trim"]}, side, depth=deep(0.004), tile=0.25)

        rear = math.pi - side * math.radians(26)
        at = (side * 0.665, 0.085, -1.98)
        tail = [(-0.235, -0.040), (0.10, -0.058), (0.215, -0.030), (0.235, 0.052), (0.02, 0.066), (-0.235, 0.030)]
        cut(bm, at, rear, tail, M["TailLamp"], paint, side, depth=deep(0.004), lip=M["Gap"])
        turn = [(0.03, -0.016), (0.165, -0.016), (0.165, 0.018), (0.03, 0.018)]
        cut(bm, at, rear, turn, M[f"Indicator{tag}"], {M["TailLamp"]}, side)
        back = [(-0.20, -0.014), (-0.07, -0.014), (-0.07, 0.012), (-0.20, 0.012)]
        cut(bm, at, rear, back, M["Reverse"], {M["TailLamp"]}, side)
        glow = [(-0.075, -0.014), (0.075, -0.014), (0.075, 0.014), (-0.075, 0.014)]
        cut(bm, (side * 0.70, -0.44, -2.0), math.pi - side * 0.3, glow, M["Reflector"], paint, side, depth=deep(0.002))

    ahead, behind = (0.0, 0.0, 2.1), (0.0, 0.0, -2.1)
    bar = [(-0.42, -0.076), (0.42, -0.076), (0.425, -0.064), (-0.425, -0.064)]
    cut(bm, ahead, 0.0, bar, M["Chrome"], paint, tile=0.25)
    upper = [(-0.395, -0.150), (0.395, -0.150), (0.42, -0.080), (-0.42, -0.080)]
    cut(bm, ahead, 0.0, upper, M["Grille"], paint, depth=deep(0.022), lip=M["Trim"], tile=0.2)
    lower = [(-0.51, -0.520), (0.51, -0.520), (0.44, -0.265), (-0.44, -0.265)]
    cut(bm, ahead, 0.0, lower, M["Grille"], paint, depth=deep(0.030), lip=M["Trim"], tile=0.2)
    chin = [(-0.70, -0.66), (0.70, -0.66), (0.62, -0.555), (-0.62, -0.555)]
    cut(bm, ahead, 0.0, chin, M["Trim"], paint, tile=0.5)
    skirt = [(-0.66, -0.67), (0.66, -0.67), (0.58, -0.500), (-0.58, -0.500)]
    cut(bm, behind, math.pi, skirt, M["Trim"], paint, depth=deep(0.012), tile=0.5)
    garnish = [(-0.27, -0.040), (0.27, -0.040), (0.275, -0.022), (-0.275, -0.022)]
    cut(bm, behind, math.pi, garnish, M["Chrome"], paint, tile=0.25)
    if fine:
        plate = [(-0.235, -0.245), (0.235, -0.245), (0.255, -0.046), (-0.255, -0.046)]
        cut(bm, behind, math.pi, plate, M["Paint"], paint, depth=0.014)


def build_body(name, levels, parent):
    bm = bmesh.new()
    crease = bm.edges.layers.float.new("crease_edge")
    rings = []
    heights = []
    for z in STATIONS:
        pts = section(z)
        ring = [bm.verts.new((0.0, pts[0][1], z))]
        ring += [bm.verts.new((pts[j][0], pts[j][1], z)) for j in range(1, NSEG + 1)]
        ring += [bm.verts.new((-pts[j][0], pts[j][1], z)) for j in range(NSEG - 1, 0, -1)]
        rings.append(ring)
        heights.append(max(0.0, interp(TOP, z) - interp(SHOULDER, z)))
    n = 2 * NSEG
    for k in range(len(rings) - 1):
        z_mid = (STATIONS[k] + STATIONS[k + 1]) / 2
        h_mid = (heights[k] + heights[k + 1]) / 2
        for r in range(n):
            seg = r if r < NSEG else n - r - 1
            f = bm.faces.new((rings[k][r], rings[k][(r + 1) % n], rings[k + 1][(r + 1) % n], rings[k + 1][r]))
            f.material_index = face_material(PART[seg], z_mid, h_mid)
            if PART[seg] == 0 and abs(z_mid) > 1.98:
                f.material_index = 0  # the bumpers are painted round to below; their black parts are cut in
    # Beltline crease on both sides keeps the shoulder line crisp after subdivision.
    for k in range(len(rings) - 1):
        for r in (BELT_J, n - BELT_J):
            e = bm.edges.get((rings[k][r], rings[k + 1][r]))
            if e:
                e[crease] = 0.55
    # Close the ends with shrinking rings and a small fan (keeps quads across the fascia).
    for ring, z, sign in ((rings[0], STATIONS[0], 1), (rings[-1], STATIONS[-1], -1)):
        cy = sum(v.co.y for v in ring) / len(ring)
        prev = ring
        for scale, dz in ((0.72, 0.012), (0.42, 0.02)):
            nxt = [bm.verts.new((v.co.x * scale, cy + (v.co.y - cy) * scale, z + sign * dz)) for v in ring]
            for r in range(n):
                f = bm.faces.new((prev[r], prev[(r + 1) % n], nxt[(r + 1) % n], nxt[r]))
                f.material_index = 0
            prev = nxt
        tip = bm.verts.new((0.0, cy, z + sign * 0.024))
        for r in range(n):
            bm.faces.new((prev[r], prev[(r + 1) % n], tip)).material_index = 0
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if not levels:
        for v in bm.verts:
            warp(v.co)
    ob = new_object(name, bm, BODY_MATS, parent)
    if levels:
        sub = ob.modifiers.new("subdivide", "SUBSURF")
        sub.levels = levels
        sub.render_levels = levels
        apply_modifiers(ob)
        for v in ob.data.vertices:
            sculpt(v.co)
            warp(v.co)
    # Wheel arches: one cylinder through the car per axle; the cut faces become black liners.
    for zc in (WHEEL_Z, -WHEEL_Z):
        cbm = bmesh.new()
        cylinder_x(cbm, -1.3, 1.3, ARCH_R, 48, center=(HUB_Y, zc))
        cutter = new_object(f"{name}_arch", cbm, ["Trim"], smooth=True)
        mod = ob.modifiers.new("arch", "BOOLEAN")
        mod.operation = "DIFFERENCE"
        mod.solver = "EXACT"
        mod.material_mode = "TRANSFER"
        mod.object = cutter
        apply_modifiers(ob)
        bpy.data.objects.remove(cutter)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    # A wall at the inner side of each wheel's well: the arches are one tunnel through the car, and one
    # saw the street on the other side over the tyre.
    n = 24 if levels else 12
    for zc in (WHEEL_Z, -WHEEL_Z):
        for side in (1, -1):
            r = ARCH_R + 0.01
            turn = [2 * math.pi * i / n for i in range(n)]
            wall = [
                bm.verts.new((side * 0.60, max(HUB_Y + r * math.sin(a), -0.67), zc + r * math.cos(a))) for a in turn
            ]
            f = bm.faces.new(wall)
            f.material_index = M["Trim"]
            f.normal_update()
            if f.normal.x * side < 0:
                f.normal_flip()
    if levels:
        # A bulkhead under the bonnet's rear edge. From the driver's eye a thin strip under the glass looks in
        # below the bonnet, and one saw the backs of the head lamps there. Its top follows the skin.
        z, ends = 1.05, []
        for i in range(17):
            x = -0.80 + 0.1 * i
            ok, top, _, _ = ob.ray_cast(Vector((x, 1.0, z)), Vector((0, -1, 0)))
            if ok:
                ends.append([bm.verts.new((x, y, z)) for y in (top.y - 0.004, -0.10)])
        for (a, b), (c, d) in itertools.pairwise(ends):
            f = bm.faces.new((a, b, d, c))
            f.material_index = M["Trim"]
    front_and_rear(bm, fine=levels > 0)
    skin_uv(bm, HATCHBACK, {M["Paint"], M["Glass"], M["Blackout"]})
    if levels:
        plain = [f for f in bm.faces if f.material_index == M["Trim"]]
        tile_uv(bm, {M["Trim"]}, 0.5)
        log("body", faces=len(bm.faces), trim=len(plain))
    bm.to_mesh(ob.data)
    bm.free()
    mark_sharp(ob, 38)
    return ob


# ---------------------------------------------------------------------------- surface tools


class Surface:
    """Ray casts against the finished body, for decals that hug its curvature."""

    def __init__(self, ob):
        self.ob = ob

    def hit(self, origin, direction, distance=3.0):
        ok, loc, nor, _ = self.ob.ray_cast(Vector(origin), Vector(direction).normalized(), distance=distance)
        return (loc, nor) if ok else None


def decal(
    name,
    surf,
    center,
    yaw,
    pitch,
    width,
    height,
    mat,
    parent,
    segs=(12, 4),
    uv=(0, 0, 1, 1),
    flip_u=False,
    offset=0.004,
    shape=None,
):
    """Grid projected onto the body along −normal; UVs span `uv` = (u0, v0, u1, v1)."""
    n = Vector((math.sin(yaw) * math.cos(pitch), math.sin(pitch), math.cos(yaw) * math.cos(pitch)))
    right = Vector((math.cos(yaw), 0.0, -math.sin(yaw)))
    up = n.cross(right).normalized()
    nx, ny = segs
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new("UVMap")
    grid = {}
    texcoord = {}
    c = Vector(center)
    missed = 0
    for i in range(nx + 1):
        for j in range(ny + 1):
            s, t = i / nx, j / ny
            a, b = (s - 0.5) * width, (t - 0.5) * height
            if shape:
                a, b = shape(a, b, s, t)
            start = c + n * 0.5 + right * a + up * b
            h = surf.hit(start, -n)
            if h is None:
                missed += 1
                p = c + right * a + up * b
            else:
                p = h[0] + h[1] * offset
            grid[i, j] = bm.verts.new(p)
            u0, v0, u1, v1 = uv
            texcoord[i, j] = (u0 + (u1 - u0) * ((1 - s) if flip_u else s), v0 + (v1 - v0) * t)
    for i in range(nx):
        for j in range(ny):
            corners = [(i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1)]
            f = bm.faces.new([grid[k] for k in corners])
            for loop, k in zip(f.loops, corners, strict=True):
                loop[uvl].uv = texcoord[k]
    bm.normal_update()
    for f in bm.faces:
        if f.normal.dot(n) < 0:
            f.normal_flip()
    if missed:
        log("decal_missed_vertices", decal=name, missed=missed)
    return new_object(name, bm, [mat], parent)


def stroke(name, surf, rays, width, mat, parent, offset=0.0025):
    """Thin ribbon along the surface hits of `rays` [(origin, direction)], e.g. panel gaps."""
    hits = [h for h in (surf.hit(o, d) for o, d in rays) if h]
    if len(hits) < 2:
        log("stroke_skipped", stroke=name)
        return None
    bm = bmesh.new()
    left, right = [], []
    for i, (p, nrm) in enumerate(hits):
        t = (hits[min(i + 1, len(hits) - 1)][0] - hits[max(i - 1, 0)][0]).normalized()
        side = nrm.cross(t).normalized() * (width / 2)
        q = p + nrm * offset
        left.append(bm.verts.new(q + side))
        right.append(bm.verts.new(q - side))
    for i in range(len(hits) - 1):
        f = bm.faces.new((left[i], right[i], right[i + 1], left[i + 1]))
        f.normal_update()
        if f.normal.dot(hits[i][1]) < 0:
            f.normal_flip()
    return new_object(name, bm, [mat], parent)


def flat_plate(name, surf, y, sign, mat, parent):
    """Flat 330×165 mm number plate on the bumper face (front sign=1, rear −1), with a black backing."""
    h = surf.hit((0.0, y, sign * 3.0), (0.0, 0.0, -sign))
    z = (h[0].z if h else sign * 2.12) + sign * 0.012
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new("UVMap")
    w, ht = 0.33, 0.165
    # Seen from outside, +u runs toward +X at the front and −X at the rear.
    corners = [(-w / 2, -ht / 2), (w / 2, -ht / 2), (w / 2, ht / 2), (-w / 2, ht / 2)]
    vs = [bm.verts.new((sign * a, y + b, z)) for a, b in corners]
    f = bm.faces.new(vs)
    for loop, (a, b) in zip(f.loops, corners, strict=True):
        loop[uvl].uv = (a / w + 0.5, b / ht + 0.5)
    f.normal_update()
    if f.normal.z * sign < 0:
        f.normal_flip()
    plate = new_object(name, bm, [mat], parent, smooth=False)
    bbm = bmesh.new()
    box(bbm, (0.0, y, z - sign * 0.008), (w + 0.03, ht + 0.03, 0.012))
    tile_uv(bbm, {0}, 0.5)
    new_object(name + "Frame", bbm, ["Trim"], parent, smooth=False)
    return plate


# ---------------------------------------------------------------------------- wheel


def ring_radii(img):
    """Inner/outer radius (fraction of the image width) of the opaque ring in tire_sidewall.png."""
    if img is None:
        return 0.27, 0.5
    w, h = img.size
    px = img.pixels[:]
    row = h // 2
    opaque = [px[(row * w + x) * 4 + 3] > 0.5 for x in range(w // 2, w)]
    inner = next((i for i, o in enumerate(opaque) if o), 0)
    outer = len(opaque) - next((i for i, o in enumerate(reversed(opaque)) if o), 0)
    return inner / w, outer / w


TIRE = [
    (-0.098, 0.238),
    (-0.108, 0.262),
    (-0.1125, 0.29),
    (-0.1125, 0.318),
    (-0.108, 0.338),
    (-0.098, 0.350),
    (-0.080, 0.355),
    (-0.04, 0.356),
    (0.0, 0.356),
    (0.04, 0.356),
    (0.080, 0.355),
    (0.098, 0.350),
    (0.108, 0.338),
    (0.1125, 0.318),
    (0.1125, 0.29),
    (0.108, 0.262),
    (0.098, 0.238),
]
RIM = [
    (-0.100, 0.205),
    (-0.102, 0.232),
    (-0.096, 0.237),
    (0.090, 0.237),
    (0.098, 0.243),
    (0.107, 0.241),
    (0.105, 0.226),
    (0.094, 0.217),
    (0.080, 0.212),
    (-0.100, 0.205),
]


def build_wheel(name, parent=None):
    """Tyre, 5 twin-spoke rim, disc and hub; axle along X, outer face +X, origin at the hub."""
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new("UVMap")
    N = 72
    r_in, r_out = ring_radii(IMAGES.get("tire_sidewall.png") or image("tire_sidewall.png"))
    side_min, side_max = TIRE[0][1], 0.352

    def lathe(profile, mat_of, uv_of):
        cols = []
        for i in range(N):
            a = 2 * math.pi * i / N
            cols.append([bm.verts.new((x, r * math.cos(a), r * math.sin(a))) for x, r in profile])
        for i in range(N):
            i2 = (i + 1) % N
            for k in range(len(profile) - 1):
                f = bm.faces.new((cols[i][k], cols[i][k + 1], cols[i2][k + 1], cols[i2][k]))
                f.material_index = mat_of(k)
                for loop, (col, kk) in zip(f.loops, [(i, k), (i, k + 1), (i + 1, k + 1), (i + 1, k)], strict=True):
                    loop[uvl].uv = uv_of(col, kk, profile)

    def tire_mat(k):
        return 0 if TIRE[k][1] >= 0.349 and TIRE[k + 1][1] >= 0.349 else 1

    def tire_uv(col, k, profile):
        x, r = profile[k]
        a = 2 * math.pi * col / N
        if r >= 0.349:  # tread: 3 repeats around, across the tread width
            return (3 * col / N, (x + 0.1) / 0.2)
        rho = r_in + (r - side_min) / (side_max - side_min) * (r_out - r_in)
        # Outer face is seen from +X (image right = −Z), inner face from −X (image right = +Z).
        s = -1 if x > 0 else 1
        return (0.5 + s * rho * math.sin(a), 0.5 + rho * math.cos(a))

    lathe(TIRE, tire_mat, tire_uv)
    lathe(RIM, lambda k: 2, lambda col, k, p: (0.0, 0.0))
    # Five twin spokes: dished toward the hub, wider at both ends, their front edges bevelled.
    sections = (
        (0.060, 0.017, 0.093),
        (0.105, 0.0125, 0.091),
        (0.160, 0.0135, 0.087),
        (0.200, 0.017, 0.087),
        (0.222, 0.026, 0.090),
    )
    for i in range(5):
        for off in (-0.150, 0.150):
            a = 2 * math.pi * i / 5 + off
            rings = []
            for r, half, x_front in sections:
                # The pair leans together toward the hub.
                lean = -off * 0.25 * (r - 0.06) / 0.16
                rot = Matrix.Rotation(a + lean, 3, "X")
                cross = [
                    (x_front, -half * 0.62),
                    (x_front, half * 0.62),
                    (x_front - 0.007, half),
                    (x_front - 0.034, half * 0.8),
                    (x_front - 0.034, -half * 0.8),
                    (x_front - 0.007, -half),
                ]
                rings.append([bm.verts.new(rot @ Vector((dx, r, dz))) for dx, dz in cross])
            for r0, r1 in zip(rings, rings[1:], strict=False):
                for k in range(6):
                    f = bm.faces.new((r0[k], r0[(k + 1) % 6], r1[(k + 1) % 6], r1[k]))
                    f.material_index = 2
    cylinder_x(bm, 0.050, 0.096, 0.070, 24, mat_side=2)  # hub
    cylinder_x(bm, 0.096, 0.101, 0.030, 16, mat_side=2, mat_cap=4)  # centre cap
    for i in range(5):
        a = 2 * math.pi * i / 5 + math.pi / 5
        cylinder_x(bm, 0.080, 0.101, 0.0095, 6, mat_side=4, center=(0.050 * math.cos(a), 0.050 * math.sin(a)))
    cylinder_x(bm, -0.030, -0.002, 0.172, 40, mat_side=3)  # brake disc
    disc_uv(bm, {2}, 0.246)
    disc_uv(bm, {3}, 0.180)
    tile_uv(bm, {4}, 0.25)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ob = new_object(name, bm, ["TireTread", "TireSidewall", "Rim", "Disc", "Chrome"], parent)
    mark_sharp(ob, 45)
    return ob


def build_caliper(name, parent=None):
    bm = bmesh.new()
    rot = Matrix.Rotation(math.radians(-45), 3, "X")  # top-rear quadrant (rear = −Z)
    box(bm, (0.012, 0.112, -0.112), (0.05, 0.06, 0.13), rot=rot)
    tile_uv(bm, {0}, 0.13)
    ob = new_object(name, bm, ["Caliper"], parent, smooth=False)
    return ob


def sheet(col, row, w=1.0, h=1.0):
    """A cell of the far car's picture, in quarters of it from the lower left, held off its edges."""
    e = 0.004
    return (col / 4 + e, row / 4 + e, (col + w) / 4 - e, (row + h) / 4 - e)


WHEEL_CELL, PLASTIC_CELL, MESH_CELL, TREAD_CELL = sheet(0, 2, 2, 2), sheet(2, 2, 2, 2), sheet(0, 1, 3, 1), sheet(3, 1)
PLATE_CELL, TAXI_PLATE_CELL = sheet(0, 0.5, 1, 0.5), sheet(1, 0.5, 1, 0.5)
GLOSS_CELL, MIRROR_CELL, AMBER_CELL, WHITE_CELL = sheet(2, 0), sheet(3, 0), sheet(0, 0, 1, 0.5), sheet(1, 0, 1, 0.5)


def cell_uv(bm, faces, box_, spread, tall=None, middle=0.0):
    """Put faces on a cell of the sheet, `spread` metres across it (and `tall` up it, about `middle`),
    each seen along its main axis."""
    tall = tall or spread
    uvl = uv_layer(bm)
    u0, v0, u1, v1 = box_
    for f in faces:
        n = f.normal
        for loop in f.loops:
            p = loop.vert.co
            x, y, z = abs(n.x), abs(n.y), abs(n.z)
            a, b = (p.z, p.y) if x >= y and x >= z else (p.x, p.z) if y >= z else (p.x, p.y)
            s, t = min(max(a / spread + 0.5, 0), 1), min(max((b - middle) / tall + 0.5, 0), 1)
            loop[uvl].uv = (u0 + (u1 - u0) * s, v0 + (v1 - v0) * t)


def build_wheel_low(name):
    """Tread, and a face with the whole wheel's picture on it, a little hollow."""
    n = 16
    bm = bmesh.new()
    uvl = uv_layer(bm)
    turn = [(0.355 * math.cos(2 * math.pi * i / n), 0.355 * math.sin(2 * math.pi * i / n)) for i in range(n)]
    inner = [bm.verts.new((-0.1, y, z)) for y, z in turn]
    outer = [bm.verts.new((0.105, y, z)) for y, z in turn]
    dish = [bm.verts.new((0.104, y * 0.67, z * 0.67)) for y, z in turn]
    hub = bm.verts.new((0.075, 0, 0))
    u0, v0, u1, v1 = TREAD_CELL
    for i in range(n):
        j = (i + 1) % n
        tread = bm.faces.new((inner[i], inner[j], outer[j], outer[i]))
        for loop, (s, t) in zip(tread.loops, ((0, 0), (1, 0), (1, 1), (0, 1)), strict=True):
            s = (i + s) % 4 / 4 if not (s == 1 and i % 4 == 3) else 1
            loop[uvl].uv = (u0 + (u1 - u0) * s, v0 + (v1 - v0) * t)
        bm.faces.new((outer[i], outer[j], dish[j], dish[i])).material_index = 1
        bm.faces.new((dish[i], dish[j], hub)).material_index = 1
    disc_uv(bm, {1}, 0.355, box=WHEEL_CELL)
    for f in bm.faces:
        f.material_index = 0
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        out_ = Vector((0, *f.calc_center_median()[1:])) if abs(f.normal.x) < 0.5 else Vector((1, 0, 0))
        if f.normal.dot(out_) < 0:
            f.normal_flip()
    return new_object(name, bm, ["FarSheet"], smooth=False)


# ---------------------------------------------------------------------------- assemble: hi

car = empty("CarHi")
body = build_body("Body", 2, car)
surf = Surface(body)

# Cabin lining: the body shell pushed 2.5 cm inward with flipped faces, minus the glass, so the
# roof, pillars and door cards are visible from outside through the windows.
lbm = bmesh.new()
lbm.from_mesh(body.data)
bmesh.ops.delete(lbm, geom=[f for f in lbm.faces if f.material_index == BODY_MATS.index("Glass")], context="FACES")
for v in lbm.verts:
    v.co -= v.normal * 0.025
bmesh.ops.reverse_faces(lbm, faces=lbm.faces)
for f in lbm.faces:
    f.material_index = 0
tile_uv(lbm, {0}, 0.5)
lining = new_object("Lining", lbm, ["Interior"], car)
dec = lining.modifiers.new("decimate", "DECIMATE")
dec.ratio = 0.3
apply_modifiers(lining)

# Interior: dashboard, right-hand-drive steering wheel (driver on −X), seats, floor.
ibm = bmesh.new()
box(ibm, (0.0, 0.08, 0.70), (1.58, 0.22, 0.42), mat=0)
box(ibm, (0.0, -0.44, -0.30), (1.62, 0.04, 2.2), mat=0)
for x in (-0.38, 0.38):
    box(ibm, (x, -0.30, -0.12), (0.50, 0.12, 0.50), mat=1)
    box(ibm, (x, 0.02, -0.40), (0.48, 0.58, 0.12), mat=1, rot=Matrix.Rotation(math.radians(-14), 3, "X"))
    box(ibm, (x, 0.38, -0.47), (0.26, 0.16, 0.10), mat=1)
box(ibm, (0.0, -0.30, -0.98), (1.40, 0.12, 0.48), mat=1)
box(ibm, (0.0, 0.0, -1.22), (1.40, 0.56, 0.12), mat=1, rot=Matrix.Rotation(math.radians(-10), 3, "X"))
wheel_tilt = Matrix.Rotation(math.radians(-62), 3, "X")
for i in range(16):  # steering wheel rim as 16 small segments
    a0, a1 = 2 * math.pi * i / 16, 2 * math.pi * (i + 1) / 16
    mid = (a0 + a1) / 2
    p = wheel_tilt @ Vector((0.18 * math.cos(mid), 0.0, 0.18 * math.sin(mid)))
    rot = wheel_tilt @ Matrix.Rotation(-mid, 3, "Y")
    box(ibm, (-0.37 + p.x, 0.14 + p.y, 0.40 + p.z), (0.03, 0.03, 0.075), mat=0, rot=rot)
tile_uv(ibm, {0, 1}, {0: 0.5, 1: 0.25})
interior = new_object("Interior", ibm, ["Interior", "Seat"], car)
sub = interior.modifiers.new("soften", "SUBSURF")
sub.levels = 1
apply_modifiers(interior)

# The small lamps that sit on the skin (the rest is cut into it: front_and_rear).
for side in (1, -1):
    tag = "L" if side > 0 else "R"
    decal(
        f"SideRepeater{tag}",
        surf,
        (side * 0.93, 0.0, 1.60),
        side * math.pi / 2,
        0.0,
        0.07,
        0.022,
        f"Indicator{tag}",
        car,
        segs=(3, 1),
    )
decal(
    "BrakeLampHigh",
    surf,
    (0.0, 0.565, -1.38),
    math.pi,
    math.radians(40),
    0.36,
    0.025,
    "TailLamp",
    car,
    segs=(6, 1),
    uv=(0.3, 0.45, 0.7, 0.55),
)

# Wipers and sills. The panels' shut lines are in the paint picture, with the dirt that gathers there.
for side in (1, -1):
    stroke(
        f"Wiper{side}",
        surf,
        [((side * (0.05 + 0.055 * i), 1.5, 0.90 - 0.004 * i), (0, -1, 0)) for i in range(11)],
        0.016,
        "Wiper",
        car,
        offset=0.012,
    )
    stroke(
        f"Sill{side}",
        surf,
        [((side * 1.4, -0.60, z), (-side, 0, 0)) for z in [0.90 - 0.06 * i for i in range(31)] if z > -0.92],
        0.05,
        "Trim",
        car,
        offset=0.002,
    )

# Mirrors, handles, spoiler, antenna, exhaust.
mbm = bmesh.new()
# On the door at the window's front corner, just above the belt. Until 2026-10-05 they were 12 cm
# further forward and 3 cm higher (z 0.78, y 0.27), on the A-pillar's root, where the pillar hid
# most of the left one (36%) from the driver's seat; here both are seen whole from DriverEye.
MIRROR_Z = 0.66
MIRROR_Y = 0.24
mirror_x = {}
for side in (1, -1):
    h = surf.hit((side * 1.5, MIRROR_Y - 0.04, MIRROR_Z), (-side, 0, 0))
    root_x = abs(h[0].x) if h else 0.88
    mirror_x[side] = root_x
    # The housing: round in front, its rear edge crisp round the glass (softened below).
    shell = box(mbm, (side * (root_x + 0.125), MIRROR_Y, MIRROR_Z + 0.004), (0.215, 0.125, 0.095), mat=0)
    crisp = mbm.edges.layers.float.get("crease_edge") or mbm.edges.layers.float.new("crease_edge")
    corner = mbm.verts.layers.float.get("crease_vert") or mbm.verts.layers.float.new("crease_vert")
    for f in shell:
        if min(v.co.z for v in f.verts) == max(v.co.z for v in f.verts) and f.verts[0].co.z < MIRROR_Z:
            for e in f.edges:
                e[crisp] = 0.95
            for v in f.verts:
                v[corner] = 0.85
    box(mbm, (side * (root_x + 0.01), MIRROR_Y - 0.03, MIRROR_Z + 0.01), (0.07, 0.035, 0.055), mat=1)  # stalk
skin_uv(mbm, HATCHBACK, {0}, small=True)
tile_uv(mbm, {1}, 0.5)
mirrors = new_object("Mirrors", mbm, ["Paint", "Trim"], car)
sub = mirrors.modifiers.new("soften", "SUBSURF")
sub.levels = 2
apply_modifiers(mirrors)
for side in (1, -1):
    tag = "L" if side > 0 else "R"
    gbm = bmesh.new()
    box(gbm, (side * (mirror_x[side] + 0.125), MIRROR_Y, MIRROR_Z - 0.043), (0.17, 0.085, 0.004))
    new_object(f"MirrorGlass{tag}", gbm, ["Mirror"], car, smooth=False)
    decal(
        f"MirrorRepeater{tag}",
        Surface(mirrors),
        (side * (mirror_x[side] + 0.16), MIRROR_Y - 0.02, MIRROR_Z + 0.04),
        side * 0.9,
        -0.3,
        0.07,
        0.015,
        f"Indicator{tag}",
        car,
        segs=(3, 1),
    )
hbm = bmesh.new()
for side in (1, -1):
    for z, y in HATCHBACK.handles:
        h = surf.hit((side * 1.4, y, z), (-side, 0, 0))
        x = h[0].x if h else side * 0.93
        box(hbm, (x + side * 0.024, y, z), (0.030, 0.042, 0.23))  # the grip, off the door on two feet
        for end in (-0.075, 0.075):
            box(hbm, (x + side * 0.006, y, z + end), (0.05, 0.040, 0.050))
skin_uv(hbm, HATCHBACK, {0}, small=True)
handles = new_object("Handles", hbm, ["Paint"], car)
sub = handles.modifiers.new("soften", "SUBSURF")
sub.levels = 2
apply_modifiers(handles)
sbm = bmesh.new()
# Roof spoiler resting on the roof's trailing edge (ray-cast so it never floats).
roof_hit = surf.hit((0.0, 2.0, -1.36), (0, -1, 0))
top = roof_hit[0].y if roof_hit else interp(TOP, -1.36)
box(sbm, (0.0, top - 0.012, -1.40), (1.24, 0.075, 0.30), rot=Matrix.Rotation(math.radians(-6), 3, "X"))
bmesh.ops.recalc_face_normals(sbm, faces=sbm.faces)
skin_uv(sbm, HATCHBACK, {0}, small=True)
spoiler = new_object("Spoiler", sbm, ["Paint"], car)
sub = spoiler.modifiers.new("soften", "SUBSURF")
sub.levels = 2
apply_modifiers(spoiler)
abm = bmesh.new()
box(
    abm,
    (0.0, surf.hit((0.0, 2.0, -1.05), (0, -1, 0))[0].y + 0.016, -1.05),
    (0.065, 0.085, 0.21),
    rot=Matrix.Rotation(math.radians(-12), 3, "X"),
)
fin = new_object("Antenna", abm, ["Blackout"], car)
sub = fin.modifiers.new("soften", "SUBSURF")
sub.levels = 2
apply_modifiers(fin)
ebm = bmesh.new()
cylinder_x(ebm, -0.10, 0.10, 0.030, 16)
bmesh.ops.rotate(ebm, verts=ebm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, "Y"))
bmesh.ops.translate(ebm, verts=ebm.verts, vec=(0.42, -0.595, -2.05))
tile_uv(ebm, {0}, 0.25)
new_object("Exhaust", ebm, ["Chrome"], car)

# Number plates: private by default; the taxi set is toggled by the game.
private = empty("Private", car)
flat_plate("PlateFront", surf, -0.36, 1, "PlatePrivate", private)
flat_plate("PlateRear", surf, -0.14, -1, "PlatePrivate", private)
taxi = empty("Taxi", car)
flat_plate("PlateFrontTaxi", surf, -0.36, 1, "PlateCommercial", taxi)
flat_plate("PlateRearTaxi", surf, -0.14, -1, "PlateCommercial", taxi)


def taxi_sign(name, parent, z=-0.20, far=False):
    """屋根上表示灯: tapered box, sign artwork on the front and back faces."""
    roof = interp(TOP, z)
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new("UVMap")
    w0, w1, h, d = 0.29, 0.25, 0.16, 0.075
    y0, y1 = roof + 0.005, roof + 0.005 + h
    v = {}
    for zs in (1, -1):
        v[zs, 0, -1] = bm.verts.new((-w0, y0, z + zs * d))
        v[zs, 0, 1] = bm.verts.new((w0, y0, z + zs * d))
        v[zs, 1, 1] = bm.verts.new((w1, y1, z + zs * d * 0.8))
        v[zs, 1, -1] = bm.verts.new((-w1, y1, z + zs * d * 0.8))
    for zs in (1, -1):
        quad = [v[zs, 0, -1], v[zs, 0, 1], v[zs, 1, 1], v[zs, 1, -1]]
        f = bm.faces.new(quad if zs > 0 else list(reversed(quad)))
        f.material_index = 0
        for loop in f.loops:
            x, y = loop.vert.co.x, loop.vert.co.y
            u = (x / w0 + 1) / 2
            loop[uvl].uv = (u if zs > 0 else 1 - u, (y - y0) / h)
    for a, b, c, dd in [
        ((1, 0, 1), (-1, 0, 1), (-1, 1, 1), (1, 1, 1)),
        ((1, 1, -1), (-1, 1, -1), (-1, 1, 1), (1, 1, 1)),
        ((1, 0, -1), (1, 1, -1), (-1, 1, -1), (-1, 0, -1)),
        ((1, 0, -1), (-1, 0, -1), (-1, 0, 1), (1, 0, 1)),
    ]:
        f = bm.faces.new([v[k] for k in (a, b, c, dd)])
        f.material_index = 1
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if far:
        cell_uv(bm, [f for f in bm.faces if f.material_index == 1], WHITE_CELL, 0.7)
    else:
        tile_uv(bm, {1}, 0.7)
    return new_object(name, bm, ["TaxiSign", "FarSheet" if far else "TaxiSignBody"], parent, smooth=False)


taxi_sign("TaxiSign", taxi)
vbm = bmesh.new()
vuv = vbm.loops.layers.uv.new("UVMap")
# 空車表示 on the passenger (left, +X) side of the dashboard, facing out through the windscreen.
quad = [(0.36, 0.215, 0.885), (0.58, 0.215, 0.885), (0.58, 0.27, 0.872), (0.36, 0.27, 0.872)]
f = vbm.faces.new([vbm.verts.new(p) for p in quad])
for loop, uv in zip(f.loops, [(0, 0), (1, 0), (1, 1), (0, 1)], strict=True):
    loop[vuv].uv = uv
f.normal_update()
if f.normal.z < 0:
    f.normal_flip()
new_object("Vacancy", vbm, ["Vacancy"], taxi, smooth=False)

wheel = build_wheel("Wheel")
caliper = build_caliper("Caliper")

# ---------------------------------------------------------------------------- assemble: low LOD

low = empty("CarLow")
body_low = build_body("BodyLow", 0, low)
low_surf = Surface(body_low)


def far_plate(name, y, sign, cell, parent, lift=0.0):
    """A number plate on the sheet, standing just off the bumper."""
    h = low_surf.hit((0.0, y, sign * 3.0), (0.0, 0.0, -sign))
    z = (h[0].z if h else sign * 2.12) + sign * (0.012 + lift)
    bm = bmesh.new()
    uvl = uv_layer(bm)
    f = bm.faces.new(
        [bm.verts.new((sign * a * 0.165, y + b * 0.0825, z)) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    )
    u0, v0, u1, v1 = cell
    for loop, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1)), strict=True):
        loop[uvl].uv = uv
    f.normal_update()
    if f.normal.z * sign < 0:
        f.normal_flip()
    return new_object(name, bm, ["FarSheet"], parent, smooth=False)


# The far car keeps five materials: paint, glass, the two lamps, and the sheet for all the rest.
lbm = bmesh.new()
lbm.from_mesh(body_low.data)
lbm.normal_update()
FAR_CELLS = {
    "Trim": (PLASTIC_CELL, 4.4),
    "Blackout": (GLOSS_CELL, 2.0),
    "Grille": (MESH_CELL, 1.05, 0.46, -0.30),
    "Chrome": (MIRROR_CELL, 1.0),
}
FAR_CELLS |= {"IndicatorL": (AMBER_CELL, 2.2), "IndicatorR": (AMBER_CELL, 2.2), "Reverse": (WHITE_CELL, 2.2)}
FAR_CELLS |= {"Reflector": (AMBER_CELL, 2.2), "Gap": (GLOSS_CELL, 2.0)}
for part, place in FAR_CELLS.items():
    cell_uv(lbm, [f for f in lbm.faces if f.material_index == M[part]], *place)
lbm.to_mesh(body_low.data)
lbm.free()
for part in FAR_CELLS:
    body_low.data.materials[M[part]] = MAT["FarSheet"]
for part, far in (("Glass", "GlassLow"), ("HeadLamp", "LampLowFront"), ("TailLamp", "LampLowRear")):
    body_low.data.materials[M[part]] = MAT[far]
mbm = bmesh.new()
for side in (1, -1):
    box(mbm, (side * (mirror_x[side] + 0.115), MIRROR_Y, MIRROR_Z), (0.19, 0.105, 0.075))
bmesh.ops.recalc_face_normals(mbm, faces=mbm.faces)
glass_faces = [f for f in mbm.faces if f.normal.z < -0.9]
skin_uv(mbm, HATCHBACK, {0}, small=True)
cell_uv(mbm, glass_faces, MIRROR_CELL, 0.8)
for f in glass_faces:
    f.material_index = 1
new_object("MirrorsLow", mbm, ["Paint", "FarSheet"], low)
far_plate("PlateFrontLow", -0.36, 1, PLATE_CELL, low)
far_plate("PlateRearLow", -0.14, -1, PLATE_CELL, low)
taxi_low = empty("TaxiLow", low)
taxi_sign("TaxiSignLow", taxi_low, far=True)
far_plate("PlateFrontTaxiLow", -0.36, 1, TAXI_PLATE_CELL, taxi_low, 0.006)
far_plate("PlateRearTaxiLow", -0.14, -1, TAXI_PLATE_CELL, taxi_low, 0.006)
wheel_low = build_wheel_low("WheelLow")
low_wheels = []
for x, z in ((0.82, WHEEL_Z), (-0.82, WHEEL_Z), (0.82, -WHEEL_Z), (-0.82, -WHEEL_Z)):
    w = wheel_low.copy()
    w.data = wheel_low.data.copy()
    SCENE.collection.objects.link(w)
    w.location = (x, HUB_Y, z)
    w.rotation_euler = (0.0, math.pi if x < 0 else 0.0, 0.0)  # rim face outward
    bpy.context.view_layer.update()
    low_wheels.append(w)
join_into(body_low, [c for c in low.children if c.type == "MESH"] + low_wheels)
bpy.data.objects.remove(wheel_low)

# Hi: everything that is always shown becomes one mesh; the Private/Taxi variants stay separate.
bpy.context.view_layer.update()
join_into(body, [c for c in car.children if c.type == "MESH"])

# ---------------------------------------------------------------------------- export

for ob in list(SCENE.objects):
    ob.select_set(False)
os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format="GLB",
    export_yup=False,
    export_apply=True,
    export_draco_mesh_compression_enable=True,
    export_draco_mesh_compression_level=6,
    export_image_format="AUTO",
    export_cameras=False,
    export_lights=False,
)


def tris(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons) if ob.type == "MESH" else 0


def subtree(root):
    return [root] + [c for c in root.children_recursive]


log(
    "exported",
    file=OUT,
    bytes=os.path.getsize(OUT),
    tris={
        "CarHi": sum(tris(o) for o in subtree(car)),
        "Wheel": tris(wheel),
        "CarLow": sum(tris(o) for o in subtree(low)),
    },
    materials={"Body": len(body.data.materials), "BodyLow": len(body_low.data.materials)},
)

# ---------------------------------------------------------------------------- previews (not exported)

if PREVIEW:
    os.makedirs(PREVIEW, exist_ok=True)
    for z, x in ((WHEEL_Z, 0.82), (WHEEL_Z, -0.82), (-WHEEL_Z, 0.82), (-WHEEL_Z, -0.82)):
        for src, mirror in ((wheel, x < 0), (caliper, x < 0)):
            c = src.copy()
            SCENE.collection.objects.link(c)
            c.location = (x, HUB_Y, z)
            c.scale = (-1 if mirror else 1, 1, 1)
    low.location = (3.2, 0, 0)
    taxi_parts = subtree(taxi) + subtree(taxi_low)

    def show_taxi(on):
        for o in taxi_parts:
            o.hide_render = not on
        for o in subtree(private):
            o.hide_render = on

    gbm = bmesh.new()
    for p in [(-30, -0.86, -30), (30, -0.86, -30), (30, -0.86, 30), (-30, -0.86, 30)]:
        gbm.verts.new(p)
    gbm.faces.new(gbm.verts)
    material("Ground", 0x6C7076, roughness=0.9)
    new_object("Ground", gbm, ["Ground"], smooth=False)
    world = bpy.data.worlds.new("World")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.62, 0.70, 0.80, 1)
    world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.9
    SCENE.world = world
    sun = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", "SUN"))
    sun.data.energy = 3.5
    sun.data.angle = math.radians(4)
    # Lights shine along local −Z; aim it down (−Y) from the front-left.
    sun.rotation_euler = (math.radians(-62), math.radians(32), 0)
    SCENE.collection.objects.link(sun)
    cam = bpy.data.objects.new("Camera", bpy.data.cameras.new("Camera"))
    cam.data.lens = 50
    SCENE.collection.objects.link(cam)
    SCENE.camera = cam
    SCENE.render.engine = "CYCLES"
    SCENE.cycles.device = "CPU"
    SCENE.cycles.samples = int(os.environ.get("PREVIEW_SAMPLES", "64"))
    SCENE.cycles.use_denoising = True
    SCENE.render.resolution_x = 1280
    SCENE.render.resolution_y = 720
    views = {
        "front34": ((-5.0, 1.2, 6.2), (-0.2, -0.1, 0.0), False),
        "rear34": ((-5.2, 1.5, -6.0), (-0.2, -0.1, 0.0), False),
        "side": ((-8.0, 0.1, 0.0), (0.0, -0.15, 0.0), False),
        "front": ((0.0, 0.1, 7.2), (0.0, -0.2, 0.0), False),
        "wheel": ((-2.3, -0.35, 2.4), (-0.82, -0.5, 1.35), False),
        "taxi": ((-5.6, 2.0, 5.2), (0.0, -0.1, 0.0), True),
        "low": ((9.5, 1.6, 6.4), (3.2, -0.2, 0.0), False),
    }
    for view, (eye, target, is_taxi) in views.items():
        show_taxi(is_taxi)
        cam.location = eye
        # Camera looks along local −Z with local +Y up; the world's up here is +Y, not Blender's +Z.
        fwd = (Vector(target) - Vector(eye)).normalized()
        right = fwd.cross(Vector((0.0, 1.0, 0.0))).normalized()
        up = right.cross(fwd)
        cam.rotation_euler = Matrix((right, up, -fwd)).transposed().to_euler()
        SCENE.render.filepath = os.path.join(PREVIEW, f"car-{view}.png")
        bpy.ops.render.render(write_still=True)
        log("preview", view=view, file=SCENE.render.filepath)
