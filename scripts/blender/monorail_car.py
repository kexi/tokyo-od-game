# 懸垂式モノレールの車（2 両編成の先頭車 1 両）for TOKYO OPEN DRIVE.
#
#   nix develop .#blender -c blender --background --factory-startup --python-exit-code 1 \
#     --python scripts/blender/monorail_car.py -- public/models/monorail_car.glb [preview-dir]
#
# The general shape of a SAFEGE (懸垂式) car such as the 千葉都市モノレール 0形: a car body hung under the
# track girder, its bogies inside the girder (not modelled: the girder hides them), a hanger up through
# the girder's slot at each bogie, a rounded cab end with a large windscreen, a flat gangway end. The
# livery is made up (warm white, a sea-green band, a dark window band): no operator's colours, mark,
# number or destination text (AGENTS.md).
#
# Game coordinates (+Y up, the cab toward +Z, the car's left = +X), exported with export_yup=False.
# The origin is on the track axis at the girder's underside (the soffit, railViaducts.ts / TrackPlan
# soffit): the game puts it there. The car's lowest point is at y = -HANG.
#
# Sizes (m). Public figures (src/world/railViaductAssumptions.ts MONORAIL_CAR, ja.wikipedia.org
# 「千葉都市モノレール0形電車」, read 2026-12-19): 全長 15.400 (between the coupled ends), 車体長 14.800,
# 車体幅 2.580, 全高 3.085 (taken as the body's height). Assumptions (MONORAIL_HANG, MONORAIL_BOGIE):
# the body hangs HANG = 3.6 below the soffit, the bogies are BOGIE = 9.0 apart.
# tests/monorailTrains.test.ts reads the glb's bounds and extras against those TS values.
#
# Nodes under the root "MonorailCar" (whose extras carry the sizes):
#   Body    everything but the glass, one mesh (one material each part)
#   Glass   the windscreen, the side and door windows (drawn with a glossy material)
import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.abspath(ARGS[0]) if ARGS else os.path.join(ROOT, "public", "models", "monorail_car.glb")
PREVIEW = os.path.abspath(ARGS[1]) if len(ARGS) > 1 else None

LENGTH = 15.40  # 全長 (public): the car's share of the set, coupled end to coupled end
BODY_LENGTH = 14.80  # 車体長 (public)
WIDTH = 2.58  # 車体幅 (public)
BODY_HEIGHT = 3.085  # 全高 (public), taken as the body's height
HANG = 3.60  # MONORAIL_HANG (assumption): soffit to the car's lowest point
BOGIE = 9.0  # MONORAIL_BOGIE (assumption): bogie centre to bogie centre

HW = WIDTH / 2
ROOF = -(HANG - BODY_HEIGHT)  # the body's roof under the soffit
BOTTOM = -HANG
FRONT = BODY_LENGTH / 2  # the cab end
REAR = -BODY_LENGTH / 2  # the gangway end
NOSE = 5.30  # where the cab end starts to round off
SLOT = 0.5  # MONORAIL_GIRDER slot: the hanger must pass through it

# Bands on the side (y): window head and sill, the dark window band round them, the coloured band.
TRIM_TOP, WIN_TOP, WIN_BOTTOM, TRIM_BOTTOM = -0.95, -1.05, -2.10, -2.20
BAND_TOP, BAND_BOTTOM = -2.30, -2.50
DOOR_TOP, DOOR_BOTTOM = -1.00, -2.90
SKIRT = -3.05  # below this the body is the underside's grey
# Doors (two a side, z from → to) and the side windows between them (each split into panes).
DOORS = [(-4.05, -2.75), (1.35, 2.65)]
WINDOWS = [(-6.95, -4.35), (-2.45, 1.05), (2.95, 4.75)]
PANE = 1.30  # pane length: a pillar between panes
PILLAR = 0.07
DOOR_WINDOW_INSET = 0.18

COLOURS = {
    # Linear RGB (glTF baseColorFactor).
    "Paint": ((0.62, 0.62, 0.60), 0.45),
    "Roof": ((0.42, 0.42, 0.42), 0.6),
    "Under": ((0.22, 0.22, 0.23), 0.7),
    "Trim": ((0.03, 0.035, 0.04), 0.35),
    "Band": ((0.0, 0.19, 0.2), 0.4),
    "Door": ((0.55, 0.55, 0.54), 0.45),
    "Glass": ((0.015, 0.022, 0.03), 0.06),
    "Lamp": ((0.9, 0.88, 0.78), 0.3),
    "Hanger": ((0.14, 0.14, 0.15), 0.6),
}


def log(event, **fields):
    print(json.dumps({"event": event, **fields}, ensure_ascii=False), flush=True)


bpy.ops.wm.read_factory_settings(use_empty=True)
SCENE = bpy.context.scene
MATS = {}
for name, (rgb, rough) in COLOURS.items():
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*rgb, 1)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = 0.0
    MATS[name] = m

# ---------------------------------------------------------------------------- cross-section


# The right half (x >= 0) of the section, roof centre round to the bottom centre: band edges are
# points so that each face lies in one band.
def arc(cx, cy, r, a0, a1, n):
    return [
        (cx + r * math.cos(a0 + (a1 - a0) * k / n), cy + r * math.sin(a0 + (a1 - a0) * k / n)) for k in range(n + 1)
    ]


ROOF_R = 0.34
LOW_R = 0.55
PROFILE = [(0.0, ROOF), (0.45, ROOF - 0.01), (0.85, ROOF - 0.035)]
PROFILE += arc(HW - ROOF_R, ROOF - 0.04 - ROOF_R + 0.0, ROOF_R, math.pi / 2, 0.0, 4)[1:]
for y in (TRIM_TOP, WIN_TOP, WIN_BOTTOM, TRIM_BOTTOM, BAND_TOP, BAND_BOTTOM):
    PROFILE.append((HW, y))
# Slight tumblehome below the band, then the rounded bottom.
PROFILE.append((HW - 0.02, DOOR_BOTTOM))
PROFILE += arc(HW - 0.02 - LOW_R, BOTTOM + LOW_R, LOW_R, 0.0, -math.pi / 2, 5)[1:]
PROFILE.append((0.0, BOTTOM))
# Keep it strictly downward-ordered at the arc join (the first arc point repeats the side's x).
PROFILE = [
    p for i, p in enumerate(PROFILE) if i == 0 or (abs(p[0] - PROFILE[i - 1][0]) + abs(p[1] - PROFILE[i - 1][1])) > 1e-4
]
M = len(PROFILE)


def band_of(y0, y1):
    """The band a face spanning y0..y1 of the unscaled section lies in."""
    y = (y0 + y1) / 2
    if y > TRIM_TOP:
        return "roof"
    if y > WIN_TOP:
        return "trim"
    if y > WIN_BOTTOM:
        return "window"
    if y > TRIM_BOTTOM:
        return "trim"
    if y > BAND_TOP:
        return "paint"
    if y > BAND_BOTTOM:
        return "band"
    if y > SKIRT:
        return "paint"
    return "under"


# ---------------------------------------------------------------------------- stations along the car


def nose(z):
    """The cab end's taper at z: (half-width scale, roof drop, bottom rise), 0 behind NOSE."""
    if z <= NOSE:
        return 1.0, 0.0, 0.0
    t = (z - NOSE) / (FRONT - NOSE)
    return math.sqrt(max(0.0, 1.0 - 0.62 * t**2.4)), 0.22 * t**2, 0.85 * t**1.7


stations = {REAR, FRONT, NOSE}
for a, b in DOORS:
    stations |= {a, b, a + 0.05, b - 0.05, a + DOOR_WINDOW_INSET, b - DOOR_WINDOW_INSET}
for a, b in WINDOWS:
    n = max(1, round((b - a) / PANE))
    for k in range(n + 1):
        z = a + (b - a) * k / n
        stations |= {z - PILLAR / 2, z + PILLAR / 2}
for k in range(1, 9):
    stations.add(NOSE + (FRONT - NOSE) * k / 9)
# Even stations along the plain stretches, so the girder's shading has vertices to work with.
z = REAR
while z < NOSE:
    stations.add(round(z, 3))
    z += 1.0
STATIONS = sorted(s for s in stations if REAR <= s <= FRONT)


def side_part(z0, z1, band):
    """What a side face from z0 to z1 in a band is: glass, trim, door, band, paint …"""
    z = (z0 + z1) / 2
    if z > NOSE:
        t = (z - NOSE) / (FRONT - NOSE)
        # The windscreen wraps round the cab end: the window and trim bands, and up into the roof's edge.
        if band in ("window", "trim") and t > 0.25:
            return "Glass"
        return {"roof": "Roof", "trim": "Trim", "window": "Glass", "band": "Band", "under": "Under"}.get(band, "Paint")
    for a, b in DOORS:
        if a <= z <= b:
            if band in ("roof", "under"):
                break
            is_edge = z < a + 0.05 or z > b - 0.05
            if is_edge:
                return "Trim"
            is_door_window = band == "window" and a + DOOR_WINDOW_INSET < z < b - DOOR_WINDOW_INSET
            return "Glass" if is_door_window else "Door"
    if band == "window":
        for a, b in WINDOWS:
            if a <= z <= b:
                n = max(1, round((b - a) / PANE))
                is_pillar = any(abs(z - (a + (b - a) * k / n)) < PILLAR / 2 + 1e-6 for k in range(n + 1))
                return "Trim" if is_pillar else "Glass"
        return "Trim"
    return {"roof": "Roof", "trim": "Trim", "band": "Band", "under": "Under"}.get(band, "Paint")


# ---------------------------------------------------------------------------- body


class Mesh:
    def __init__(self):
        self.bm = bmesh.new()
        self.names = []

    def mat(self, name):
        if name not in self.names:
            self.names.append(name)
        return self.names.index(name)

    def face(self, verts, name):
        f = self.bm.faces.new(verts)
        f.material_index = self.mat(name)
        f.smooth = True
        return f

    def obj(self, name, parent=None):
        me = bpy.data.meshes.new(name)
        self.bm.normal_update()
        self.bm.to_mesh(me)
        self.bm.free()
        for n in self.names:
            me.materials.append(MATS[n])
        ob = bpy.data.objects.new(name, me)
        SCENE.collection.objects.link(ob)
        if parent:
            ob.parent = parent
        return ob


root = bpy.data.objects.new("MonorailCar", None)
SCENE.collection.objects.link(root)
body = Mesh()
glass = Mesh()
bm = body.bm


def ring(z):
    """The section at z as (right, left) vertex lists, cab-end taper applied."""
    sx, drop, rise = nose(z)
    span = ROOF - BOTTOM
    pts = []
    for x, y in PROFILE:
        u = (y - BOTTOM) / span
        yy = (BOTTOM + rise) + u * ((ROOF - drop) - (BOTTOM + rise))
        pts.append((x * sx, yy))
    right = [bm.verts.new((x, y, z)) for x, y in pts]
    left = [right[0]] + [bm.verts.new((-x, y, z)) for x, y in pts[1:-1]] + [right[-1]]
    return right, left


rings = [ring(z) for z in STATIONS]
for k in range(len(STATIONS) - 1):
    z0, z1 = STATIONS[k], STATIONS[k + 1]
    (r0, l0), (r1, l1) = rings[k], rings[k + 1]
    for i in range(M - 1):
        band = band_of(PROFILE[i][1], PROFILE[i + 1][1])
        part = side_part(z0, z1, band)
        target = glass if part == "Glass" else body
        if target is glass:
            # The glass is its own mesh: copy the four corners into it.
            for a, b, c, d in ((r0[i], r0[i + 1], r1[i + 1], r1[i]), (l0[i], l1[i], l1[i + 1], l0[i + 1])):
                vs = [glass.bm.verts.new(v.co) for v in (a, b, c, d)]
                glass.face(vs, "Glass")
            continue
        # Right side faces outward (+X, winding seen from outside), left mirrored.
        body.face([r0[i], r0[i + 1], r1[i + 1], r1[i]], part)
        body.face([l0[i], l1[i], l1[i + 1], l0[i + 1]], part)


def end_cap(rgt, lft, is_front):
    """The end as a ladder of quads between the paired right and left points (each row one band)."""
    for i in range(M - 1):
        band = band_of(PROFILE[i][1], PROFILE[i + 1][1])
        if is_front:
            # The cab end's face is painted down to its bottom edge (the underside's grey is underneath).
            part = {"window": "Glass", "trim": "Glass", "band": "Band", "roof": "Roof"}.get(band, "Paint")
        else:
            part = {"under": "Under", "roof": "Roof"}.get(band, "Paint")
        quad = [rgt[i], rgt[i + 1], lft[i + 1], lft[i]]
        uniq = []
        for v in quad:
            if v not in uniq:
                uniq.append(v)
        if len(uniq) < 3:
            continue
        if part == "Glass":
            glass.face([glass.bm.verts.new(v.co) for v in uniq], "Glass")
        else:
            body.face(uniq, part)


end_cap(*rings[-1], True)
end_cap(*rings[0], False)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
bmesh.ops.recalc_face_normals(glass.bm, faces=glass.bm.faces)


def box(m, x0, x1, y0, y1, z0, z1, name):
    vs = [m.bm.verts.new((x, y, z)) for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)]
    idx = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    for f in idx:
        face = m.face([vs[i] for i in f], name)
        face.smooth = False
    return vs


# Head lamps under the windscreen, a little proud of the cab end; the gangway's bellows at the rear.
_, drop_f, rise_f = nose(FRONT)
lamp_y = BOTTOM + rise_f + 0.12
for sx in (-1, 1):
    box(body, sx * 0.42 - 0.14, sx * 0.42 + 0.14, lamp_y, lamp_y + 0.12, FRONT - 0.02, FRONT + 0.03, "Lamp")
box(body, -0.55, 0.55, -3.05, -0.95, REAR - (LENGTH - BODY_LENGTH) / 2, REAR + 0.01, "Trim")
# The hangers up through the girder's slot (narrower than it), on a low fairing on the roof.
HANGER_HALF = 0.11
for zc in (-BOGIE / 2, BOGIE / 2):
    box(body, -HANGER_HALF, HANGER_HALF, ROOF - 0.05, 0.30, zc - 0.55, zc + 0.55, "Hanger")
    box(body, -0.62, 0.62, ROOF - 0.08, ROOF + 0.12, zc - 1.25, zc + 1.25, "Roof")
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

body_ob = body.obj("Body", root)
glass_ob = glass.obj("Glass", root)
for ob in (body_ob, glass_ob):
    # Smooth across the round section, sharp where the bands and the ends meet at an angle.
    with bpy.context.temp_override(object=ob, selected_editable_objects=[ob], active_object=ob):
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(35))

root["length"] = LENGTH
root["bodyLength"] = BODY_LENGTH
root["width"] = WIDTH
root["bodyHeight"] = BODY_HEIGHT
root["hang"] = HANG
root["bogie"] = BOGIE
root["hangerHalf"] = HANGER_HALF
root["hangerTop"] = 0.30

# ---------------------------------------------------------------------------- export

os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format="GLB",
    export_yup=False,
    export_apply=True,
    export_extras=True,
    export_draco_mesh_compression_enable=True,
    export_draco_mesh_compression_level=6,
    export_cameras=False,
    export_lights=False,
)
tris = {o.name: sum(len(p.vertices) - 2 for p in o.data.polygons) for o in SCENE.objects if o.type == "MESH"}
log("exported", file=OUT, bytes=os.path.getsize(OUT), tris=tris, total=sum(tris.values()))

# ---------------------------------------------------------------------------- previews (not exported)

if PREVIEW:
    os.makedirs(PREVIEW, exist_ok=True)
    # A girder over the car (as railViaducts.ts draws it) for scale: 2.0 wide, 1.8 deep, from the soffit.
    girder_mat = bpy.data.materials.new("Girder")
    girder_mat.use_nodes = True
    girder_mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.56, 0.56, 0.55, 1)
    gm = bpy.data.meshes.new("Girder")
    gb = bmesh.new()
    bmesh.ops.create_cube(gb, size=1.0)
    bmesh.ops.scale(gb, vec=(2.0, 1.8, 40.0), verts=gb.verts)
    bmesh.ops.translate(gb, vec=(0, 0.9, 0), verts=gb.verts)
    gb.to_mesh(gm)
    gm.materials.append(girder_mat)
    g = bpy.data.objects.new("Girder", gm)
    SCENE.collection.objects.link(g)
    # A second car coupled behind, turned round, as the game draws a set.
    twin = bpy.data.objects.new("Twin", None)
    SCENE.collection.objects.link(twin)
    for ob in (body_ob, glass_ob):
        c = bpy.data.objects.new(ob.name + "Twin", ob.data)
        SCENE.collection.objects.link(c)
        c.parent = twin
    twin.rotation_euler = (0, math.pi, 0)
    twin.location = (0, 0, -LENGTH)
    world = bpy.data.worlds.new("World")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.6, 0.68, 0.8, 1)
    SCENE.world = world
    sun = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", "SUN"))
    sun.data.energy = 3.5
    sun.rotation_euler = (math.radians(-60), math.radians(35), 0)
    SCENE.collection.objects.link(sun)
    cam = bpy.data.objects.new("Camera", bpy.data.cameras.new("Camera"))
    cam.data.lens = 35
    SCENE.collection.objects.link(cam)
    SCENE.camera = cam
    SCENE.render.engine = "BLENDER_EEVEE"
    SCENE.render.resolution_x = 1280
    SCENE.render.resolution_y = 720
    views = {
        "front-left": ((9.0, -4.5, 16.0), (0.0, -1.8, 4.0)),
        "below": ((6.0, -9.0, 4.0), (0.0, -1.5, -4.0)),
        "side": ((22.0, -2.0, -7.0), (0.0, -1.8, -7.0)),
        "front": ((0.0, -2.0, 18.0), (0.0, -2.0, 0.0)),
    }
    for view, (eye, target) in views.items():
        cam.location = eye
        fwd = (Vector(target) - Vector(eye)).normalized()
        right = fwd.cross(Vector((0.0, 1.0, 0.0))).normalized()
        up = right.cross(fwd)
        cam.rotation_euler = Matrix((right, up, -fwd)).transposed().to_euler()
        SCENE.render.filepath = os.path.join(PREVIEW, f"monorail-car-{view}.png")
        bpy.ops.render.render(write_still=True)
        log("preview", view=view)
