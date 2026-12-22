# Tools the vehicle scripts share: lamps, grilles and glass cut into a body's own skin, and the
# coordinates that put the worn pictures of scripts/textures/vehicle_wear.py on it.
#
# Why cut and not laid on: a panel laid a few millimetres over a coarse body sinks into it between its
# own points and flickers with it (the far cars' lamps did until 2026-12-22). A cut one is the skin.
import math
import os
import sys

import bmesh
from mathutils import Vector

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "textures"))

from vehicle_layout import Layout  # noqa: E402


def uv_layer(bm):
    return bm.loops.layers.uv.get("UVMap") or bm.loops.layers.uv.new("UVMap")


def facing(yaw, pitch=0.0):
    return Vector((math.sin(yaw) * math.cos(pitch), math.sin(pitch), math.cos(yaw) * math.cos(pitch)))


def grown(outline, by):
    """A convex outline with every edge moved out by `by`."""
    n = len(outline)
    area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(outline, [*outline[1:], outline[0]], strict=True))
    turn = 1 if area > 0 else -1
    edges = []
    for i in range(n):
        (a0, b0), (a1, b1) = outline[i], outline[(i + 1) % n]
        d = math.hypot(a1 - a0, b1 - b0)
        nx, ny = turn * (b1 - b0) / d, -turn * (a1 - a0) / d
        edges.append((a0 + nx * by, b0 + ny * by, (a1 - a0) / d, (b1 - b0) / d))
    out = []
    for i in range(n):
        (px, py, dx, dy), (qx, qy, ex, ey) = edges[i - 1], edges[i]
        det = dx * ey - dy * ex
        if abs(det) < 1e-6:
            out.append((qx, qy))
            continue
        t = ((qx - px) * ey - (qy - py) * ex) / det
        out.append((px + dx * t, py + dy * t))
    return out


def cut(bm, centre, yaw, outline, mat, within, side=1, pitch=0.0, picture=(0, 0, 1, 1), tile=0.0, depth=0.0, lip=None):
    """Cut a convex `outline` out of the skin, looking along −(yaw, pitch) at `centre`, and make what is
    inside it material `mat`. The outline is in metres (out, up): `out` grows away from the car's middle,
    so the same numbers do both sides (`side` ±1). `within`: only faces of these materials are touched.
    The picture spans the outline's box, or repeats every `tile` metres. `depth` > 0 sinks it, and a band
    of material `lip` runs round it. Why the band is a cut of its own and not an inset: an inset of the
    thin slivers a cut leaves shoots its points out across the skin."""
    if lip is not None:
        cut(bm, centre, yaw, grown(outline, 0.005), lip, within, side, pitch)
        within = {lip}
    n = facing(yaw, pitch)
    out = Vector((math.cos(yaw), 0.0, -math.sin(yaw)))
    if out.x * side < 0:
        out = -out
    up = n.cross(out)
    if up.y < 0:
        up = -up
    c = Vector(centre)
    lo = [min(p[i] for p in outline) for i in (0, 1)]
    hi = [max(p[i] for p in outline) for i in (0, 1)]

    def flat(p):
        d = p - c
        return d.dot(out), d.dot(up)

    def near(f):
        if f.material_index not in within or f.normal.dot(n) < 0.12 or (f.calc_center_median() - c).dot(n) < -0.75:
            return False
        ps = [flat(v.co) for v in f.verts]
        return all(max(p[i] for p in ps) > lo[i] and min(p[i] for p in ps) < hi[i] for i in (0, 1))

    bm.normal_update()
    faces = [f for f in bm.faces if near(f)]
    middle = (sum(p[0] for p in outline) / len(outline), sum(p[1] for p in outline) / len(outline))
    for (a0, b0), (a1, b1) in zip(outline, [*outline[1:], outline[0]], strict=True):
        normal = Vector((b1 - b0, -(a1 - a0)))
        normal.normalize()
        if normal.x * (middle[0] - a0) + normal.y * (middle[1] - b0) > 0:
            normal = -normal
        geom = [*{v for f in faces for v in f.verts}, *{e for f in faces for e in f.edges}, *faces]
        res = bmesh.ops.bisect_plane(
            bm, geom=geom, dist=1e-5, plane_co=c + out * a0 + up * b0, plane_no=out * normal.x + up * normal.y
        )
        faces = []
        for g in res["geom"]:
            if isinstance(g, bmesh.types.BMFace):
                a, b = flat(g.calc_center_median())
                if (a - a0) * normal.x + (b - b0) * normal.y < 0:
                    faces.append(g)
    for f in faces:
        f.material_index = mat
    if depth and faces:
        wall = bmesh.ops.inset_region(bm, faces=faces, thickness=0.0002, depth=-depth, use_even_offset=False)
        for f in wall["faces"]:
            f.material_index = mat if lip is None else lip
    uvl = uv_layer(bm)
    u0, v0, u1, v1 = picture
    for f in faces:
        for loop in f.loops:
            a, b = flat(loop.vert.co)
            if tile:
                loop[uvl].uv = (a / tile, b / tile)
            else:
                s = min(max((a - lo[0]) / (hi[0] - lo[0]), 0), 1)
                t = min(max((b - lo[1]) / (hi[1] - lo[1]), 0), 1)
                loop[uvl].uv = (u0 + (u1 - u0) * s, v0 + (v1 - v0) * t)
    return faces


def skin_uv(bm, layout: Layout, mats, small=False):
    """The paint picture's coordinates for the faces of these materials: each from the view it faces.
    `small`: a part of its own (a mirror, a handle) takes the plain corner of the picture instead."""
    uvl = uv_layer(bm)
    bm.normal_update()
    for f in bm.faces:
        if f.material_index not in mats:
            continue
        view = "spare" if small else layout.view_of(tuple(f.normal))
        for loop in f.loops:
            p = loop.vert.co
            if small:
                a, b = flat_of(f.normal, p)
                p = Vector((a % 1.0 - 0.5, 0.0, layout.z0 + (b % 1.0) * 0.5 * layout.length))
            loop[uvl].uv = layout.uv(view, tuple(p))


def flat_of(n, p):
    """A point seen along the axis a face looks along most."""
    x, y, z = abs(n.x), abs(n.y), abs(n.z)
    if x >= y and x >= z:
        return p.z, p.y
    if y >= z:
        return p.x, p.z
    return p.x, p.y


def tile_uv(bm, mats, size):
    """A repeating picture, `size` metres a tile, on the faces of these materials (a dict material → size
    also works), each seen along its main axis."""
    uvl = uv_layer(bm)
    bm.normal_update()
    for f in bm.faces:
        if f.material_index not in mats:
            continue
        s = size[f.material_index] if isinstance(size, dict) else size
        for loop in f.loops:
            a, b = flat_of(f.normal, loop.vert.co)
            loop[uvl].uv = (a / s, b / s)


def disc_uv(bm, mats, radius, centre=(0.0, 0.0), box=(0.0, 0.0, 1.0, 1.0)):
    """A round picture seen from +X on the faces of these materials, its edge at `radius`."""
    uvl = uv_layer(bm)
    u0, v0, u1, v1 = box
    for f in bm.faces:
        if f.material_index not in mats:
            continue
        for loop in f.loops:
            p = loop.vert.co
            s = 0.5 - (p.z - centre[1]) / (2 * radius)
            t = 0.5 + (p.y - centre[0]) / (2 * radius)
            s, t = min(max(s, 0), 1), min(max(t, 0), 1)
            loop[uvl].uv = (u0 + (u1 - u0) * s, v0 + (v1 - v0) * t)
