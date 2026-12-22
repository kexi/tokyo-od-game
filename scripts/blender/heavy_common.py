# What the trucks, the city bus and the ambulance are built of (truck.py, bus.py, ambulance.py): a skin
# stacked from plan outlines, openings cut into it, wheel houses, rounded boxes, lamps and wheels. The
# worn pictures come from scripts/textures/heavy_wear.py, laid on by vehicle_layout.py's five views.
#
# Game coordinates (+Y up, nose toward +Z, left = +X, ground at y = 0), exported with export_yup=False.
import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import vehicle_common as vc  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
HEAVY = os.path.join(ROOT, "assets", "heavy", "textures")
CAR = os.path.join(ROOT, "assets", "car", "textures")

MAT = {}
TILE = {}  # material → metres its repeating picture spans


def log(event, **fields):
    print(json.dumps({"event": event, **fields}, ensure_ascii=False), flush=True)


def start():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def lin(hex_color):
    def ch(v):
        v /= 255
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4

    return (ch((hex_color >> 16) & 255), ch((hex_color >> 8) & 255), ch(hex_color & 255), 1.0)


def picture(path):
    name = os.path.basename(path)
    return bpy.data.images.get(name) or bpy.data.images.load(path)


def material(
    name, color=0xFFFFFF, metallic=0.0, roughness=0.5, tex=None, rough=None, emissive=None, clip=False, tile=0.0
):
    """Principled material. `color` multiplies the picture `tex` (a path); `rough` holds shares of the
    roughness (G) and metalness (B); `emissive`: a hex colour, or True to glow with the picture; `clip`:
    the picture's alpha cuts it out; `tile`: metres the picture spans where it repeats."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = lin(color)
    b.inputs["Metallic"].default_value = metallic
    b.inputs["Roughness"].default_value = roughness
    node = None
    if tex:
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = picture(tex)
        shown = node.outputs["Color"]
        if color != 0xFFFFFF:
            mix = nt.nodes.new("ShaderNodeMix")  # how the glTF exporter reads a baseColorFactor
            mix.data_type = "RGBA"
            mix.blend_type = "MULTIPLY"
            mix.inputs["Factor"].default_value = 1.0
            nt.links.new(shown, mix.inputs[6])
            mix.inputs[7].default_value = lin(color)
            shown = mix.outputs[2]
        nt.links.new(shown, b.inputs["Base Color"])
        if clip:
            rnd = nt.nodes.new("ShaderNodeMath")
            rnd.operation = "ROUND"  # glTF alphaMode MASK
            nt.links.new(node.outputs["Alpha"], rnd.inputs[0])
            nt.links.new(rnd.outputs[0], b.inputs["Alpha"])
    if rough:
        packed = nt.nodes.new("ShaderNodeTexImage")
        packed.image = picture(rough)
        packed.image.colorspace_settings.name = "Non-Color"
        parts = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(packed.outputs["Color"], parts.inputs["Color"])
        for channel, socket, factor in (("Green", "Roughness", roughness), ("Blue", "Metallic", metallic)):
            scale = nt.nodes.new("ShaderNodeMath")
            scale.operation = "MULTIPLY"
            nt.links.new(parts.outputs[channel], scale.inputs[0])
            scale.inputs[1].default_value = factor
            nt.links.new(scale.outputs["Value"], b.inputs[socket])
    if emissive is True:
        nt.links.new(node.outputs["Color"], b.inputs["Emission Color"])
        b.inputs["Emission Strength"].default_value = 1.0
    elif emissive is not None:
        b.inputs["Emission Color"].default_value = lin(emissive)
        b.inputs["Emission Strength"].default_value = 1.0
    if tile:
        TILE[name] = tile
    MAT[name] = m
    return m


def common_materials(name, wheel):
    """The materials every one of them has; `name`: whose skin sheet the glass is on."""
    material("Trim", 0xD8D8D8, roughness=0.75, tex=os.path.join(CAR, "plastic.jpg"), tile=0.5)
    material("Chassis", roughness=0.85, tex=os.path.join(HEAVY, "chassis.jpg"), tile=1.1)
    material("Steel", metallic=0.55, roughness=0.5, tex=os.path.join(HEAVY, "zinc.jpg"), tile=1.7)
    material("Glass", metallic=0.35, roughness=0.10, tex=os.path.join(HEAVY, f"{name}_glass.jpg"))
    material("HeadLamp", tex=os.path.join(CAR, "lamp_front.jpg"), roughness=0.1, emissive=True)
    lens = os.path.join(CAR, "lens.jpg")
    material("TailLamp", 0xA81010, tex=lens, roughness=0.15, emissive=0xFF2A1A)
    material("IndicatorL", 0xC96A00, tex=lens, roughness=0.15, emissive=0xFF8A00)
    material("IndicatorR", 0xC96A00, tex=lens, roughness=0.15, emissive=0xFF8A00)
    material("Reverse", 0xDADDE0, tex=lens, roughness=0.1, emissive=0xFFFFFF)
    material("MarkerLamp", 0xC96A00, tex=lens, roughness=0.2, emissive=0xFF8A00)
    material("Wheel", roughness=0.75, tex=os.path.join(HEAVY, wheel))
    material("Mirror", 0x9AA6B0, metallic=1.0, roughness=0.05)  # clean: the law wants it so


# ---------------------------------------------------------------- mesh

CUBE = ((-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1), (-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1))
SIDES = ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (2, 3, 7, 6), (1, 2, 6, 5), (0, 4, 7, 3))


class Mesh:
    """bmesh + UV layer whose material slots are addressed by name; a slot appears on first use."""

    def __init__(self):
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new("UVMap")
        self.placed = self.bm.faces.layers.int.new("placed")  # its picture is laid on already
        self.mats = []

    def slot(self, mat):
        if mat not in self.mats:
            self.mats.append(mat)
        return self.mats.index(mat)

    def face(self, verts, mat, uvs=None, facing=None, smooth=False):
        vs = [v if isinstance(v, bmesh.types.BMVert) else self.bm.verts.new(v) for v in verts]
        f = self.bm.faces.new(vs)
        f.material_index = self.slot(mat)
        f.smooth = smooth
        if uvs:
            for loop, uv in zip(f.loops, uvs, strict=True):
                loop[self.uv].uv = uv
            f[self.placed] = 1
        if facing is not None:
            f.normal_update()
            if f.normal.dot(Vector(facing)) < 0:
                f.normal_flip()
        return f

    def box(self, center, size, mat, rot=None, soft=0.0, fill=False):
        """A box; `soft`: radius of its rounded edges; `fill`: the whole picture on every side."""
        half = [s / 2 for s in size]
        vs = []
        for d in CUBE:
            p = Vector([d[i] * half[i] for i in range(3)])
            if rot is not None:
                p = rot @ p
            vs.append(self.bm.verts.new(p + Vector(center)))
        whole = ((0, 0), (1, 0), (1, 1), (0, 1))
        faces = [self.face([vs[i] for i in q], mat, uvs=whole if fill else None) for q in SIDES]
        if soft:
            edges = list({e for f in faces for e in f.edges})
            size_ = min(soft, min(size) * 0.45)
            steps = 2 if soft > 0.03 else 1
            res = bmesh.ops.bevel(  # material −1: the box's own, not the first slot's
                self.bm, geom=edges, offset=size_, segments=steps, affect="EDGES", profile=0.5, material=-1
            )
            for f in res["faces"]:
                f.smooth = True
        return faces

    def span(self, x0, x1, y0, y1, z0, z1, mat, soft=0.0, fill=False):
        """Axis-aligned box from corner to corner."""
        c = ((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
        return self.box(c, (abs(x1 - x0), abs(y1 - y0), abs(z1 - z0)), mat, soft=soft, fill=fill)

    def beam(self, p0, p1, thickness, mat):
        p0, p1 = Vector(p0), Vector(p1)
        axis = p1 - p0
        rot = axis.to_track_quat("Z", "Y").to_matrix()
        self.box((p0 + p1) / 2, (thickness, thickness, axis.length), mat, rot=rot)

    def tube(self, points, radius, mat, segs=8):
        """A round bar along points, closed at its ends."""
        pts = [Vector(p) for p in points]
        rings = []
        for i, p in enumerate(pts):
            way = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
            rot = way.to_track_quat("Z", "Y").to_matrix()
            ring = []
            for k in range(segs):
                a = 2 * math.pi * k / segs
                ring.append(self.bm.verts.new(p + rot @ Vector((radius * math.cos(a), radius * math.sin(a), 0))))
            rings.append(ring)
        for a, b in zip(rings, rings[1:], strict=False):
            for k in range(segs):
                j = (k + 1) % segs
                self.face([a[k], a[j], b[j], b[k]], mat, smooth=True)
        self.face(list(reversed(rings[0])), mat)
        self.face(rings[-1], mat)

    def lathe(self, profile, center, mat, segs=20, axis="X", smooth=True):
        """A body turned about an axis: profile of (along, radius)."""
        rings = []
        for along, r in profile:
            ring = []
            for k in range(segs):
                a = 2 * math.pi * k / segs
                c, s = r * math.cos(a), r * math.sin(a)
                p = {"X": (along, c, s), "Y": (s, along, c), "Z": (c, s, along)}[axis]
                ring.append(self.bm.verts.new(Vector(p) + Vector(center)))
            rings.append(ring)
        for a, b in zip(rings, rings[1:], strict=False):
            for k in range(segs):
                j = (k + 1) % segs
                self.face([a[k], a[j], b[j], b[k]], mat, smooth=smooth)
        self.face(list(reversed(rings[0])), mat)
        self.face(rings[-1], mat)

    def obj(self, name, layout=None, skins=(), parent=None, origin=(0.0, 0.0, 0.0), angle=35, recalc=False):
        """Lays the pictures on what has none yet and makes the object. `skins`: materials that take the
        five-view sheet of `layout`; the rest repeat theirs."""
        bm = self.bm
        if recalc:
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.normal_update()
        for f in bm.faces:
            if f[self.placed]:
                continue
            mat = self.mats[f.material_index]
            if layout is not None and mat in skins:
                view = layout.view_of(tuple(f.normal))
                for loop in f.loops:
                    p = loop.vert.co
                    if view == "spare":  # an underside: any plain paint does
                        p = Vector((max(-0.9, min(0.9, p.x)), p.y, layout.z0 + (p.z * 0.37 % 1.0) * layout.length))
                    loop[self.uv].uv = layout.uv(view, tuple(p))
            else:
                size = TILE.get(mat, 1.0)
                for loop in f.loops:
                    a, b = vc.flat_of(f.normal, loop.vert.co)
                    loop[self.uv].uv = (a / size, b / size)
        for e in bm.edges:
            if len(e.link_faces) == 2 and e.calc_face_angle(0) > math.radians(angle):
                e.smooth = False
        for f in bm.faces:
            f.smooth = True
        bmesh.ops.translate(bm, verts=bm.verts, vec=-Vector(origin))
        me = bpy.data.meshes.new(name)
        bm.faces.layers.int.remove(self.placed)
        bm.to_mesh(me)
        bm.free()
        for m in self.mats:
            me.materials.append(MAT[m])
        ob = bpy.data.objects.new(name, me)
        ob.location = origin
        bpy.context.scene.collection.objects.link(ob)
        if parent is not None:
            ob.parent = parent
        return ob


# ---------------------------------------------------------------- skins


def plan(front, rear, half, bow=0.0, nose=0.15, tail=0.05, bow_rear=0.0):
    """Half a plan outline (x ≥ 0), front middle → rear middle; `bow`: how far the front's middle stands
    ahead of its corners; `nose`, `tail`: radii of the corners. Always 20 points, so outlines stack."""
    pts = []
    turn = half - nose
    for i in range(5):
        x = turn * i / 4
        pts.append((x, front - bow * (x / half) ** 2))
    z0 = pts[-1][1] - nose
    for i in range(1, 7):
        a = math.radians(90 * i / 6)
        pts.append((turn + nose * math.sin(a), z0 + nose * math.cos(a)))
    turn = half - tail
    end = rear + bow_rear * (turn / half) ** 2
    for i in range(5):
        a = math.radians(90 * i / 4)
        pts.append((turn + tail * math.cos(a), end + tail - tail * math.sin(a)))
    for i in range(1, 5):
        x = turn * (1 - i / 4)
        pts.append((x, rear + bow_rear * (x / half) ** 2))
    return pts


def stack(mesh, levels, mat, top=True, bottom="Chassis"):
    """A closed skin from (y, plan) levels, bottom → top; both halves, joined on the middle line."""
    bm = mesh.bm
    rows = []
    for y, outline in levels:
        n = len(outline)
        right = [bm.verts.new((x, y, z)) for x, z in outline]
        left = [right[0], *(bm.verts.new((-x, y, z)) for x, z in outline[1 : n - 1]), right[-1]]
        rows.append((right, left))
    for (ra, la), (rb, lb) in zip(rows, rows[1:], strict=False):
        for i in range(len(ra) - 1):
            mesh.face([ra[i], ra[i + 1], rb[i + 1], rb[i]], mat)
            mesh.face([la[i + 1], la[i], lb[i], lb[i + 1]], mat)
    for (right, left), m, flip in ((rows[0], bottom, True), (rows[-1], mat if top else None, False)):
        if m is None:
            continue
        for i in range(len(right) - 1):
            ring = [right[i], right[i + 1], left[i + 1], left[i]]
            ring = list(dict.fromkeys(ring))
            f = mesh.face(ring, m)
            f.normal_update()
            if (f.normal.y > 0) == flip:
                f.normal_flip()
    if top and bottom:
        bmesh.ops.recalc_face_normals(
            bm, faces=list({f for row in rows for half in row for v in half for f in v.link_faces})
        )
    return rows


def rounded(levels, top, radius, steps=4, shrink=1.0):
    """Adds the rounded shoulder of a roof: `levels` ends below it with a function giving the outline of
    an inset. Returns (y, inset) pairs."""
    out = []
    for i in range(1, steps + 1):
        a = math.radians(90 * i / steps)
        out.append((top - radius + radius * math.sin(a), shrink * radius * (1 - math.cos(a))))
    return levels + out


def cut_side(mesh, side, half, points, mat, within, lip=None, depth=0.0):
    """Cut a convex shape of (z, y) points out of a side's skin (side +1: left)."""
    outline = [(-z * side, y) for z, y in points]
    faces = vc.cut(
        mesh.bm,
        (side * half, 0, 0),
        side * math.pi / 2,
        outline,
        mesh.slot(mat),
        slots(mesh, within),
        depth=depth,
        lip=None if lip is None else mesh.slot(lip),
    )
    unplace(mesh, faces)
    return faces


def cut_end(mesh, end, z, points, mat, within, lip=None, depth=0.0, pitch=0.0, whole=False, box=(0, 0, 1, 1), side=1):
    """Cut a convex shape of (x, y) points out of the nose (end +1) or the tail (−1); with `side` −1 the
    points' x runs to the right, so one shape does both of a pair. `whole`: the
    material's whole picture (or its `box`) spans the shape; else the pictures are laid on later."""
    faces = vc.cut(
        mesh.bm,
        (0, 0, z),
        0.0 if end > 0 else math.pi,
        points,
        mesh.slot(mat),
        slots(mesh, within),
        side=side,
        pitch=pitch,
        picture=box,
        depth=depth,
        lip=None if lip is None else mesh.slot(lip),
    )
    if whole:
        for f in faces:
            f[mesh.placed] = 1
    else:
        unplace(mesh, faces)
    return faces


def slots(mesh, within):
    return {mesh.slot(m) for m in ([within] if isinstance(within, str) else within)}


def unplace(mesh, faces):
    for f in faces:
        f[mesh.placed] = 0


def oblong(a0, a1, b0, b1, r=0.04, n=3):
    """A rectangle with rounded corners, as points for the cuts."""
    out = []
    for cx, cy, start_ in ((a1 - r, b1 - r, 0), (a0 + r, b1 - r, 90), (a0 + r, b0 + r, 180), (a1 - r, b0 + r, 270)):
        for i in range(n + 1):
            t = math.radians(start_ + 90 * i / n)
            out.append((cx + r * math.cos(t), cy + r * math.sin(t)))
    return out


def arch(mesh, half, z, hub, radius, foot, within, inner=0.62, mat="Trim", lip_mat="Trim"):
    """A wheel house on both sides: the skin cut away round the wheel, a rolled lip on the edge, the house
    behind it. Why it is closed inside: an open tunnel shows the street on the vehicle's far side."""
    segs = 24
    for side in (1, -1):
        ring = [
            (z + radius * math.cos(2 * math.pi * k / segs), hub + radius * math.sin(2 * math.pi * k / segs))
            for k in range(segs)
        ]
        gone = cut_side(mesh, side, half, ring, mat, within)
        if gone:
            bmesh.ops.delete(mesh.bm, geom=gone, context="FACES")
        low = math.asin(max(-0.95, min(0.95, (foot - hub) / radius)))
        angles = [low + (math.pi - 2 * low) * i / 14 for i in range(15)]
        rim = [(z + radius * math.cos(a), hub + radius * math.sin(a)) for a in angles]
        for (za, ya), (zb, yb) in zip(rim, rim[1:], strict=False):
            xo, xi = side * (half - 0.004), side * (half - inner)
            down = (0, hub - (ya + yb) / 2, z - (za + zb) / 2)
            mesh.face([(xo, ya, za), (xo, yb, zb), (xi, yb, zb), (xi, ya, za)], "Chassis", facing=down)
        mesh.face([(side * (half - inner), y, zz) for zz, y in rim], "Chassis", facing=(side, 0, 0))
        # The lip: a strip on the skin and its rolled edge.
        for (za, ya), (zb, yb) in zip(rim, rim[1:], strict=False):

            def out(zz, y, r, x, side=side):
                k = (radius + r) / radius
                return (side * x, hub + (y - hub) * k, z + (zz - z) * k)

            strip = [(-0.002, half - 0.03), (-0.002, half + 0.012), (0.03, half + 0.012), (0.042, half - 0.002)]
            for (r0, x0), (r1, x1) in zip(strip, strip[1:], strict=False):
                way = (
                    ((side, 0, 0) if x0 == x1 else (side * 0.2, (ya + yb) / 2 - hub, (za + zb) / 2 - z))
                    if r1 > r0
                    else (0, hub - (ya + yb) / 2, z - (za + zb) / 2)
                )
                mesh.face(
                    [out(za, ya, r0, x0), out(zb, yb, r0, x0), out(zb, yb, r1, x1), out(za, ya, r1, x1)],
                    lip_mat,
                    facing=way,
                )


def quad(mesh, end, x0, x1, y0, y1, z, mat, uv=((0, 0), (1, 0), (1, 1), (0, 1))):
    """A picture on the nose (end +1; x0 < x1 reads left to right) or the tail (−1; x0 > x1 does)."""
    return mesh.face([(x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z)], mat, uvs=uv, facing=(0, 0, end))


def side_quad(mesh, side, x, z0, z1, y0, y1, mat, uv=((0, 0), (1, 0), (1, 1), (0, 1))):
    """A picture on a side, read from outside; z0 is its front end on the left, its rear end on the right."""
    za, zb = (max(z0, z1), min(z0, z1)) if side > 0 else (min(z0, z1), max(z0, z1))
    return mesh.face(
        [(side * x, y0, za), (side * x, y0, zb), (side * x, y1, zb), (side * x, y1, za)],
        mat,
        uvs=uv,
        facing=(side, 0, 0),
    )


def atlas(box, tex):
    """The corner UVs of a pixel box (x0, y0, x1, y1; from the top left) of a picture of size tex."""
    x0, y0, x1, y1 = box
    w, h = tex
    return ((x0 / w, 1 - y1 / h), (x1 / w, 1 - y1 / h), (x1 / w, 1 - y0 / h), (x0 / w, 1 - y0 / h))


def lamp(mesh, center, size, mat, facing="z"):
    """A small lamp: its lens proud of a black seat."""
    cx, cy, cz = center
    sx, sy, sz = size
    grow = 0.014
    seat = (sx + grow, sy + grow, sz * 0.7) if facing == "z" else (sx * 0.7, sy + grow, sz + grow)
    mesh.box(center, seat, "Trim", soft=0.004)
    mesh.box((cx, cy, cz), size, mat, soft=0.006, fill=True)


def mirror(mesh, center, size, side):
    """A mirror's housing and its glass, facing back."""
    cx, cy, cz = center
    sx, sy, sz = size
    mesh.box(center, size, "Trim", soft=min(sx, sy, sz) * 0.35)
    mesh.face(
        [
            (cx - sx * 0.42, cy - sy * 0.43, cz - sz / 2 - 0.002),
            (cx + sx * 0.42, cy - sy * 0.43, cz - sz / 2 - 0.002),
            (cx + sx * 0.42, cy + sy * 0.43, cz - sz / 2 - 0.002),
            (cx - sx * 0.42, cy + sy * 0.43, cz - sz / 2 - 0.002),
        ],
        "Mirror",
        facing=(side * 0.0, 0, -1),
    )


# ---------------------------------------------------------------- wheels


def wheel_mesh(m, at, side, radius, rim, width, dual=0.0, nuts=10, segs=28):
    """A steel wheel and its tyre (or a twin pair), axle along X. The front's disc bulges out to the hub,
    a twin pair's lies deep. The picture (heavy_wear.wheel): the side in its upper square, the tread below."""
    w = width + dual
    r = radius
    split = 0.2  # the tread strip's share of the picture's height

    def flat(y, z):
        return 0.5 + 0.5 * z / r, split + (1 - split) * (0.5 + 0.5 * y / r)

    def ring(x, rr):
        return [
            m.bm.verts.new(
                (
                    at[0] + side * x,
                    at[1] + rr * math.cos(2 * math.pi * k / segs),
                    at[2] + rr * math.sin(2 * math.pi * k / segs),
                )
            )
            for k in range(segs)
        ]

    def band(pa, pb, tread=None):
        a, b = ring(*pa), ring(*pb)
        for k in range(segs):
            j = (k + 1) % segs
            if tread:
                u0 = (k % 4) / 4
                uvs = [
                    (u0, tread[0] * split),
                    (u0 + 0.25, tread[0] * split),
                    (u0 + 0.25, tread[1] * split),
                    (u0, tread[1] * split),
                ]
            else:
                uvs = [flat(v.co.y - at[1], v.co.z - at[2]) for v in (a[k], a[j], b[j], b[k])]
            m.face([a[k], a[j], b[j], b[k]], "Wheel", uvs=uvs)

    def tyre(x0, x1):
        """One tyre between two x: the wall bulges, the shoulder is round."""
        wall = [
            (x1 - 0.012, rim),
            (x1, rim + (r - rim) * 0.45),
            (x1 - 0.008, r - 0.045),
            (x1 - 0.030, r - 0.012),
            (x1 - 0.055, r),
        ]
        for pa, pb in zip(wall, wall[1:], strict=False):
            band(pa, pb)
        band((x1 - 0.055, r), (x0 + 0.055, r), tread=(0.98, 0.02))
        back = [(x0 + 0.055, r), (x0 + 0.02, r - 0.025), (x0, rim + (r - rim) * 0.45), (x0 + 0.012, rim)]
        for pa, pb in zip(back, back[1:], strict=False):
            band(pa, pb)

    if dual:
        tyre(w / 2 - width, w / 2)
        tyre(-w / 2, -w / 2 + width)
        deep = w / 2 - 0.15
        disc = [
            (w / 2 - 0.012, rim),
            (w / 2 - 0.004, rim * 0.965),
            (w / 2 - 0.03, rim * 0.93),
            (deep, rim * 0.86),
            (deep + 0.01, rim * 0.50),
            (deep + 0.02, rim * 0.40),
            (deep + 0.12, rim * 0.37),
            (deep + 0.13, rim * 0.30),
        ]
        seat = deep + 0.01
    else:
        tyre(-w / 2, w / 2)
        disc = [
            (w / 2 - 0.012, rim),
            (w / 2 - 0.004, rim * 0.965),
            (w / 2 - 0.03, rim * 0.93),
            (w / 2 - 0.055, rim * 0.86),
            (w / 2 - 0.008, rim * 0.62),
            (w / 2 + 0.004, rim * 0.50),
            (w / 2 + 0.004, rim * 0.34),
            (w / 2 + 0.045, rim * 0.30),
        ]
        seat = w / 2 + 0.002
    for pa, pb in zip(disc, disc[1:], strict=False):
        band(pa, pb)
    end = ring(*disc[-1])
    m.face(end, "Wheel", uvs=[flat(v.co.y - at[1], v.co.z - at[2]) for v in end], facing=(side, 0, 0))
    back = ring(-w / 2 + 0.012, rim)
    m.face(back, "Wheel", uvs=[(0.5, 0.21)] * segs, facing=(-side, 0, 0))
    for k in range(nuts):
        a = 2 * math.pi * k / nuts
        # The picture's first axis is z, its second y; angle 0 there is +z.
        y, z = 0.42 * rim * math.sin(a), 0.42 * rim * math.cos(a)
        size = 0.028 if rim > 0.2 else 0.02
        fs = m.box(
            (at[0] + side * (seat + 0.012), at[1] + y, at[2] + z),
            (0.034, size, size),
            "Wheel",
            rot=Matrix.Rotation(-a, 3, "X"),
        )
        for f in fs:
            for loop in f.loops:
                loop[m.uv].uv = flat(loop.vert.co.y - at[1], loop.vert.co.z - at[2])
            f[m.placed] = 1


def weld(m):
    """Joins the bands of wheels and turns them all outward."""
    bmesh.ops.remove_doubles(m.bm, verts=m.bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(m.bm, faces=m.bm.faces)


def fender(mesh, side, x0, x1, z, hub, radius, a0, a1, mat="Trim", steps=10):
    """A mudguard: a curved sheet with a folded edge, over a wheel from angle a0 to a1 (0: ahead)."""
    pts = [math.radians(a0 + (a1 - a0) * i / steps) for i in range(steps + 1)]

    def at(a, r, x):
        return side * x, hub + r * math.sin(a), z + r * math.cos(a)

    for a, b in zip(pts, pts[1:], strict=False):
        m = (a + b) / 2
        up = (0, math.sin(m), math.cos(m))
        down = (0, -math.sin(m), -math.cos(m))
        mesh.face(
            [
                at(a, radius + 0.015, x0),
                at(a, radius + 0.015, x1),
                at(b, radius + 0.015, x1),
                at(b, radius + 0.015, x0),
            ],
            mat,
            facing=up,
        )
        mesh.face([at(a, radius, x0), at(a, radius, x1), at(b, radius, x1), at(b, radius, x0)], mat, facing=down)
        mesh.face(
            [at(a, radius - 0.03, x1), at(a, radius + 0.015, x1), at(b, radius + 0.015, x1), at(b, radius - 0.03, x1)],
            mat,
            facing=(side, 0, 0),
        )


def wheel(name, at, side, parent, **kw):
    """A wheel as an object of its own, its origin at the hub."""
    m = Mesh()
    wheel_mesh(m, (0.0, 0.0, 0.0), side, **kw)
    weld(m)
    ob = m.obj(name, parent=parent, angle=40)
    ob.location = at
    return ob


# ---------------------------------------------------------------- out


def export(out):
    scene = bpy.context.scene
    for ob in list(scene.objects):
        ob.select_set(False)
    for ob in scene.objects:
        if ob.type != "MESH":
            continue
        bad = [p for p in ob.data.polygons if p.area < 1e-9]
        if bad:
            log("thin_faces", object=ob.name, count=len(bad))
    os.makedirs(os.path.dirname(out), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=out,
        export_format="GLB",
        export_yup=False,
        export_apply=True,
        export_extras=True,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_image_format="AUTO",
        export_cameras=False,
        export_lights=False,
    )
    tris = {o.name: sum(len(p.vertices) - 2 for p in o.data.polygons) for o in scene.objects if o.type == "MESH"}
    log("exported", file=out, bytes=os.path.getsize(out), tris=tris, total=sum(tris.values()))
