# What the two motorcycles are built of (motorbike.py, police_bike.py): a mesh whose small parts share one
# worn picture, bent tubes, lofted shells, cast wheels, forks and controls.
#
# Game coordinates (+Y up, nose toward +Z, left = +X, ground at y = 0). The pictures come from
# scripts/textures/bike_wear.py, their places from scripts/textures/vehicle_layout.py.
import math
import os
import random
import sys

import bmesh
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import heavy_common as hc  # noqa: E402
import vehicle_common as vc  # noqa: E402
from body import spline  # noqa: E402
from vehicle_layout import CELLS, PARTS, PARTS_PER_M, WHEEL, WHEEL_CELLS  # noqa: E402

BIKE = os.path.join(hc.ROOT, "assets", "motorbike", "textures")
RIM_R = 0.216  # 17 inches
MARGIN = 5  # texels kept free at a cell's edge


def bike_materials():
    """What both motorcycles are made of, besides their paint and the rider."""
    hc.material(
        "Parts",
        metallic=1.0,
        roughness=1.0,
        tex=os.path.join(BIKE, "bike_parts.jpg"),
        rough=os.path.join(BIKE, "bike_parts_rough.jpg"),
    )
    hc.material(
        "Wheel",
        metallic=1.0,
        roughness=1.0,
        tex=os.path.join(BIKE, "bike_wheel.jpg"),
        rough=os.path.join(BIKE, "bike_wheel_rough.jpg"),
    )
    lens = os.path.join(hc.CAR, "lens.jpg")
    hc.material("HeadLamp", tex=os.path.join(BIKE, "bike_headlamp.jpg"), roughness=0.1, emissive=True)
    hc.material("TailLamp", 0xA81010, tex=lens, roughness=0.15, emissive=0xFF2A1A)
    hc.material("IndicatorL", 0xC96A00, tex=lens, roughness=0.15, emissive=0xFF8A00)
    hc.material("IndicatorR", 0xC96A00, tex=lens, roughness=0.15, emissive=0xFF8A00)
    hc.material("Mirror", 0x9AA6B0, metallic=1.0, roughness=0.05)  # clean: the law wants it so


def curve(points, steps=5):
    """Points along a smooth line through the given ones."""
    pts = [Vector(p) for p in points]
    rows = [(float(i), *p) for i, p in enumerate(pts)]
    count = (len(pts) - 1) * steps
    return [Vector(spline(rows, i / steps)[1:]) for i in range(count + 1)]


def cell_uv(cells, size, name, a, b):
    """The uv of a share (a, b; b up) of a cell."""
    x0, y0, x1, y1 = cells[name]
    wide, tall = size if isinstance(size, tuple) else (size, size)
    return (x0 + a * (x1 - x0)) / wide, 1 - (y1 - b * (y1 - y0)) / tall


class Bike(hc.Mesh):
    """A hc.Mesh that also takes the name of a cell of the parts' picture for a material. Every part (one
    call) lies at a place of its own in its cell, so that no two of them are worn alike."""

    # Its picture (street_common.py has another): the cells, the texels across and up, how many to a metre, and the
    # material that shows it.
    cells, sheet, per_m, stuff = CELLS, (PARTS, PARTS), PARTS_PER_M, "Parts"

    def __init__(self, seed=1):
        super().__init__()
        self.names = list(self.cells)
        self.cell = self.bm.faces.layers.int.new("cell")
        self.part = self.bm.faces.layers.int.new("part")
        self.metric = self.bm.faces.layers.int.new("metric")  # its uv is in metres already
        self.count = 0
        self.rng = random.Random(seed)

    def slot(self, mat):
        return super().slot(self.stuff if mat in self.cells else mat)

    def face(self, verts, mat, uvs=None, facing=None, smooth=False, metric=False):
        f = super().face(verts, mat, uvs=uvs, facing=facing, smooth=smooth)
        if mat in self.cells:
            f[self.cell] = self.names.index(mat) + 1
            f[self.part] = self.count
            f[self.metric] = int(metric)
        return f

    def box(self, center, size, mat, rot=None, soft=0.0, fill=False):
        self.count += 1
        return super().box(center, size, mat, rot=rot, soft=soft, fill=fill)

    def bar(self, p0, p1, wide, tall, mat, soft=0.004, up=(0, 1, 0)):
        """A flat bar between two points, `tall` along `up`."""
        p0, p1 = Vector(p0), Vector(p1)
        z = (p1 - p0).normalized()
        x = Vector(up).cross(z).normalized()
        rot = Matrix((x, z.cross(x), z)).transposed()
        self.box((p0 + p1) / 2, (wide, tall, (p1 - p0).length), mat, rot=rot, soft=soft)

    def tube(self, points, radius, mat, segs=8, whole=False, closed=True):
        """A round bar along points; `radius`: one, or one per point. Its picture runs along it; `whole`:
        from end to end of the cell (a header's heat tint)."""
        self.count += 1
        pts = [Vector(p) for p in points]
        radii = list(radius) if isinstance(radius, (list, tuple)) else [radius] * len(pts)
        rings, along = [], [0.0]
        for a, b in zip(pts, pts[1:], strict=False):
            along.append(along[-1] + (b - a).length)
        side = None
        for i, p in enumerate(pts):
            way = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
            if side is None:
                side = way.orthogonal().normalized()
            side = (side - way * side.dot(way)).normalized()  # carried on, so that a bend does not twist it
            up = way.cross(side)
            ring = []
            for k in range(segs):
                t = 2 * math.pi * k / segs
                ring.append(self.bm.verts.new(p + radii[i] * (side * math.cos(t) + up * math.sin(t))))
            rings.append(ring)
        round_ = 2 * math.pi * max(radii)
        for i in range(len(rings) - 1):
            for k in range(segs):
                j = (k + 1) % segs
                if whole:
                    u0, u1 = along[i] / along[-1], along[i + 1] / along[-1]
                    uvs = [
                        cell_uv(self.cells, self.sheet, mat, 0.01 + 0.98 * u, 0.02 + 0.96 * v)
                        for u, v in ((u0, k / segs), (u0, (k + 1) / segs), (u1, (k + 1) / segs), (u1, k / segs))
                    ]
                else:
                    uvs = [
                        (along[i], round_ * k / segs),
                        (along[i], round_ * (k + 1) / segs),
                        (along[i + 1], round_ * (k + 1) / segs),
                        (along[i + 1], round_ * k / segs),
                    ]
                quad = [rings[i][k], rings[i][j], rings[i + 1][j], rings[i + 1][k]]
                f = self.face(quad, mat, uvs=uvs, smooth=True, metric=not whole)
                if whole:
                    f[self.cell] = 0
        if closed:
            self.count += 1
            self.face(list(reversed(rings[0])), mat)
            self.face(rings[-1], mat)
        return rings

    def lathe(self, profile, center, mat, segs=20, axis="X", smooth=True):
        self.count += 1
        super().lathe(profile, center, mat, segs=segs, axis=axis, smooth=smooth)

    def loft(self, stations, mat, n=2.4, segs=20, steps=3, shape=None, x=0.0, ends=0.35, turns=(35, 65, 85)):
        """A rounded shell along z through stations (z, half-width, bottom, top), smooth between them, its
        section a superellipse of exponent n; `shape(point, turn)` dents it; `ends`: how round it closes, in rings
        at `turns` degrees."""
        self.count += 1
        rows = sorted(stations)
        full = []
        for a, b in zip(rows, rows[1:], strict=False):
            full += [spline(rows, a[0] + (b[0] - a[0]) * i / steps) for i in range(steps)]
        full.append(list(rows[-1]))
        # The ends drawn in, so that they are round and not cut off.
        for at, way in ((0, -1), (-1, 1)):
            z, w, y0, y1 = full[at]
            deep = ends * min(w, (y1 - y0) / 2)
            caps = []
            for t in turns:
                a = math.radians(t)
                shrink, mid = math.cos(a), (y0 + y1) / 2
                half = (y1 - y0) / 2 * shrink
                caps.append([z + way * deep * math.sin(a), w * shrink, mid - half, mid + half])
            full = [*reversed(caps), *full] if at == 0 else [*full, *caps]
        rings = []
        for z, w, y0, y1 in full:
            mid, h = (y0 + y1) / 2, (y1 - y0) / 2
            ring = []
            for k in range(segs):
                t = 2 * math.pi * k / segs
                c, s = math.cos(t), math.sin(t)
                p = Vector(
                    (
                        w * math.copysign(abs(c) ** (2 / n), c),
                        mid + h * math.copysign(abs(s) ** (2 / n), s),
                        z,
                    )
                )
                if shape:
                    p = shape(p, t)
                ring.append(self.bm.verts.new(p + Vector((x, 0, 0))))
            rings.append(ring)
        for a, b in zip(rings, rings[1:], strict=False):
            for k in range(segs):
                j = (k + 1) % segs
                self.face([a[k], a[j], b[j], b[k]], mat, smooth=True)
        self.face(list(reversed(rings[0])), mat)
        self.face(rings[-1], mat)

    def guard(self, hub, radius, half, a0, a1, mat, crown=0.018, thick=0.006, steps=14, inner="plastic"):
        """A mudguard over a wheel, from angle a0 to a1 (degrees; 0 ahead, 90 up): crowned across, its edges
        turned down, a dark inside."""
        self.count += 1
        cy, cz = hub
        across = [(-1.0, -crown * 1.6), (-0.92, -crown * 0.55), (-0.5, -crown * 0.14), (0.0, 0.0)]
        across += [(-x, d) for x, d in reversed(across[:-1])]

        def row(a, r):
            taper = 0.75 + 0.25 * min(1.0, 4 * min(a - a0, a1 - a) / (a1 - a0) + 0.25)
            t = math.radians(a)
            return [
                self.bm.verts.new((x * half * taper, cy + (r + d) * math.sin(t), cz + (r + d) * math.cos(t)))
                for x, d in across
            ]

        angles = [a0 + (a1 - a0) * i / steps for i in range(steps + 1)]
        outer = [row(a, radius) for a in angles]
        under = [row(a, radius - thick) for a in angles]
        n = len(across)
        for i in range(steps):
            for k in range(n - 1):
                self.face([outer[i][k + 1], outer[i][k], outer[i + 1][k], outer[i + 1][k + 1]], mat, smooth=True)
                self.face([under[i][k], under[i][k + 1], under[i + 1][k + 1], under[i + 1][k]], inner, smooth=True)
            self.face([outer[i][0], under[i][0], under[i + 1][0], outer[i + 1][0]], mat)
            self.face([outer[i][-1], outer[i + 1][-1], under[i + 1][-1], under[i][-1]], mat)
        for i, flip in ((0, False), (steps, True)):
            for k in range(n - 1):
                quad = [outer[i][k], outer[i][k + 1], under[i][k + 1], under[i][k]]
                self.face(quad[::-1] if flip else quad, mat)

    def adopt(self, mat):
        """Gives the faces a cut has made in the parts' material (lips) a cell of its picture."""
        slot = self.slot(mat)
        self.count += 1
        for f in self.bm.faces:
            if f.material_index == slot and not f[self.cell] and not f[self.placed]:
                f[self.cell], f[self.part] = self.names.index(mat) + 1, self.count

    def lay(self):
        """Lays the parts' picture: each part within its own cell, shrunk only if it is larger."""
        self.bm.normal_update()
        groups = {}
        for f in self.bm.faces:
            if f[self.cell]:
                groups.setdefault((f[self.cell], f[self.part]), []).append(f)
        for (cell, _), faces in groups.items():
            x0, y0, x1, y1 = self.cells[self.names[cell - 1]]
            wide, tall = x1 - x0 - 2 * MARGIN, y1 - y0 - 2 * MARGIN
            spots = []
            for f in faces:
                for loop in f.loops:
                    if f[self.metric]:
                        spots.append((loop, *loop[self.uv].uv))
                    else:
                        spots.append((loop, *vc.flat_of(f.normal, loop.vert.co)))
            a0, a1 = min(s[1] for s in spots), max(s[1] for s in spots)
            b0, b1 = min(s[2] for s in spots), max(s[2] for s in spots)
            ka = min(self.per_m, wide / max(1e-6, a1 - a0))
            kb = min(self.per_m, tall / max(1e-6, b1 - b0))
            da = self.rng.random() * (wide - (a1 - a0) * ka)
            db = self.rng.random() * (tall - (b1 - b0) * kb)
            for loop, a, b in spots:
                x = x0 + MARGIN + da + (a - a0) * ka
                y = y1 - MARGIN - db - (b - b0) * kb
                loop[self.uv].uv = (x / self.sheet[0], 1 - y / self.sheet[1])
            for f in faces:
                f[self.placed] = 1

    def obj(self, name, matrix=None, **kw):
        """`matrix`: where the object's own axes lie (the mesh is given in the bike's coordinates)."""
        self.lay()
        for layer in ("cell", "part", "metric"):
            self.bm.faces.layers.int.remove(self.bm.faces.layers.int[layer])
        self.placed = self.bm.faces.layers.int["placed"]
        self.uv = self.bm.loops.layers.uv["UVMap"]
        ob = super().obj(name, **kw)
        if matrix is not None:
            ob.data.transform(matrix.inverted())
            ob.matrix_local = matrix
        return ob


# ---------------------------------------------------------------- wheels


def wheel(name, radius, width, disc_r, disc_sides, seed, sprocket=0.0, pairs=5, segs=36):
    """A cast wheel and its tyre, axle along X, its middle at the origin: rounded tread, `pairs` of twin
    spokes, floating discs, on the rear one the sprocket (its radius) on the left."""
    m = Bike(seed)
    hw = width / 2

    def flat(y, z):
        r = math.hypot(y, z)
        q = r / RIM_R * 0.70 if r <= RIM_R else 0.70 + 0.30 * (r - RIM_R) / (radius - RIM_R)
        k = 0.497 * q / max(r, 1e-6)
        return cell_uv(WHEEL_CELLS, WHEEL, "side", 0.5 + z * k, 0.5 + y * k)

    def round_uv(cell, r0):
        return lambda y, z: cell_uv(WHEEL_CELLS, WHEEL, cell, 0.5 + 0.495 * z / r0, 0.5 + 0.495 * y / r0)

    def ring(x, r, n=segs):
        return [
            m.bm.verts.new((x, r * math.cos(2 * math.pi * k / n), r * math.sin(2 * math.pi * k / n))) for k in range(n)
        ]

    def bands(profile, uv=flat, n=segs, tread=None):
        rings = [ring(x, r, n) for x, r in profile]
        for i in range(len(rings) - 1):
            for k in range(n):
                j = (k + 1) % n
                quad = [rings[i][k], rings[i][j], rings[i + 1][j], rings[i + 1][k]]
                if tread:
                    v0, v1 = tread[i], tread[i + 1]
                    uvs = [
                        cell_uv(WHEEL_CELLS, WHEEL, "tread", a, b)
                        for a, b in ((k / n, v0), ((k + 1) / n, v0), ((k + 1) / n, v1), (k / n, v1))
                    ]
                else:
                    uvs = [uv(v.co.y, v.co.z) for v in quad]
                m.face(quad, "Wheel", uvs=uvs, smooth=True)

    # The tyre from bead to bead over its round crown, then the rim's barrel back underneath.
    crown = []
    for i in range(9):
        t = math.radians(-64 + 16 * i)
        crown.append((hw * math.sin(t) / math.sin(math.radians(64)), radius - 0.62 * hw * (1 - math.cos(t))))
    low = crown[-1][1]
    wall = [(0.80 * hw, RIM_R + 0.002), (0.97 * hw, RIM_R + 0.5 * (low - RIM_R)), crown[-1]]
    bands([(-x, r) for x, r in wall])
    bands(crown, tread=[0.02 + 0.96 * i / 8 for i in range(9)])
    bands([*reversed(wall), (0.78 * hw, RIM_R + 0.004), (0.76 * hw, RIM_R - 0.012)])
    barrel = [(0.76 * hw, RIM_R - 0.012), (0.52 * hw, RIM_R - 0.020), (0.16 * hw, RIM_R - 0.034)]
    bands([*barrel, *((-x, r) for x, r in reversed(barrel)), (-0.78 * hw, RIM_R + 0.004), (-0.80 * hw, RIM_R + 0.002)])
    # Spokes in pairs that lean toward each other, flat ovals growing toward the hub.
    for i in range(pairs):
        for lean in (-1, 1):
            a = 2 * math.pi * i / pairs + lean * 0.10
            b = a + lean * 0.13
            root = Vector((0, math.cos(a), math.sin(a))) * 0.040
            tip = Vector((0, math.cos(b), math.sin(b))) * (RIM_R - 0.026)
            way = (tip - root).normalized()
            side = Vector((1, 0, 0)).cross(way)
            rings = []
            for t, wide, deep in (
                (0.0, 0.017, 0.030),
                (0.5, 0.0095, 0.019),
                (0.92, 0.0105, 0.015),
                (1.0, 0.017, 0.018),
            ):
                p = root.lerp(tip, t)
                rings.append(
                    [
                        m.bm.verts.new(
                            p
                            + Vector((deep * math.cos(q), 0, 0))
                            + side * wide * math.copysign(abs(math.sin(q)) ** 0.7, math.sin(q))
                        )
                        for q in (2 * math.pi * k / 8 for k in range(8))
                    ]
                )
            for r0, r1 in zip(rings, rings[1:], strict=False):
                for k in range(8):
                    j = (k + 1) % 8
                    quad = [r0[k], r0[j], r1[j], r1[k]]
                    m.face(quad, "Wheel", uvs=[flat(v.co.y, v.co.z) for v in quad], smooth=True)
    hub = [(-0.055, 0.014), (-0.055, 0.032), (-0.036, 0.034), (-0.030, 0.050), (0.030, 0.050), (0.036, 0.034)]
    hub += [(0.055, 0.032), (0.055, 0.014)]
    bands(hub, n=20)
    for x, way in ((-0.055, -1), (0.055, 1)):
        end = ring(x + way * 0.004, 0.014, 6)
        m.count += 1
        m.face(end, "steel", facing=(way, 0, 0))
    for s in disc_sides:
        x = s * 0.062
        inner, spot = 0.635 * disc_r, round_uv("disc", disc_r)
        bands(
            [(x - 0.0025, inner), (x - 0.0025, disc_r), (x + 0.0025, disc_r), (x + 0.0025, inner), (x - 0.0025, inner)],
            uv=spot,
        )
        for i in range(6):
            a = 2 * math.pi * i / 6
            p, q = (Vector((x, r * math.cos(a), r * math.sin(a))) for r in (0.030, inner + 0.008))
            m.bar(p, q, 0.007, 0.020, "black", soft=0.0, up=Vector((0, -math.sin(a), math.cos(a))))
    if sprocket:
        x = 0.064
        spot = round_uv("sprocket", sprocket)
        bands([(x - 0.003, 0.034), (x - 0.003, sprocket), (x + 0.003, sprocket), (x + 0.003, 0.034)], uv=spot, n=42)
        rim = [v for v in m.bm.verts if abs(math.hypot(v.co.y, v.co.z) - sprocket) < 1e-5 and abs(v.co.x - x) < 0.004]
        for v in rim:  # every other point is a tooth
            turn = round(math.atan2(v.co.z, v.co.y) / (2 * math.pi) * 42)
            if turn % 2:
                v.co.y *= 0.945
                v.co.z *= 0.945
    bmesh.ops.remove_doubles(m.bm, verts=m.bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(m.bm, faces=m.bm.faces)
    return m.obj(name, angle=38)


def chain(m, x, front, rear):
    """A chain round two sprockets ((y, z, radius) each) as a flat band with the chain's picture."""
    y0, z0, r0 = front
    y1, z1, r1 = rear
    slope = math.atan2(y1 - y0, z1 - z0)
    path = []
    for k in range(7):
        a = slope + math.pi / 2 + math.pi * k / 6
        path.append((y0 + r0 * math.sin(a), z0 + r0 * math.cos(a)))
    for k in range(9):
        a = slope - math.pi / 2 + math.pi * k / 8
        path.append((y1 + r1 * math.sin(a), z1 + r1 * math.cos(a)))
    path.append(path[0])
    along = 0.0
    for (ya, za), (yb, zb) in zip(path, path[1:], strict=False):
        size = math.hypot(yb - ya, zb - za)
        ny, nz = -(zb - za) / size, (yb - ya) / size
        parts = max(1, math.ceil(size / 0.30))
        for i in range(parts):
            p = [(ya + (yb - ya) * t / parts, za + (zb - za) * t / parts) for t in (i, i + 1)]
            u0 = along % 0.5
            uvs = [
                cell_uv(WHEEL_CELLS, WHEEL, "chain", a / 0.82, b)
                for a, b in ((u0, 0.05), (u0 + size / parts, 0.05), (u0 + size / parts, 0.95), (u0, 0.95))
            ]
            t = 0.007
            low = [(q[0] - ny * t, q[1] - nz * t) for q in p]
            high = [(q[0] + ny * t, q[1] + nz * t) for q in p]
            for side in (1, -1):
                quad = [(x + side * 0.007, *low[0]), (x + side * 0.007, *low[1])]
                quad += [(x + side * 0.007, *high[1]), (x + side * 0.007, *high[0])]
                m.face(quad, "Wheel", uvs=uvs, facing=(side, 0, 0))
            for edge, way in ((high, 1), (low, -1)):
                quad = [(x - 0.007, *edge[0]), (x + 0.007, *edge[0]), (x + 0.007, *edge[1]), (x - 0.007, *edge[1])]
                m.face(quad, "Wheel", uvs=uvs, facing=(0, way * ny, way * nz))
            along += size / parts


# ---------------------------------------------------------------- forks and controls


def fork(m, axle, up, half, length, seat, thick=1.0):
    """Two legs from the axle: alloy sliders, plated tubes with dust seals, two clamps; `up`: along the
    steering axis, `length`: to the top clamp, `seat`: how far below it the lower clamp is."""
    for s in (1, -1):
        foot = axle + Vector((s * half, 0, 0))
        r = 0.030 * thick
        at = [(-0.030, r * 0.55), (-0.012, r * 0.95), (0.05, r), (0.27, r), (0.285, r * 1.12), (0.305, r * 1.12)]
        m.tube([foot + up * a for a, _ in at], [q for _, q in at], "alloy", segs=14)
        m.tube([foot + up * 0.30, foot + up * 0.325], r * 0.96, "rubber", segs=12)
        m.tube([foot + up * 0.32, foot + up * (length + 0.015)], r * 0.70, "steel", segs=14)
        m.tube([foot + up * (length + 0.012), foot + up * (length + 0.024)], r * 0.62, "alloy", segs=6)
        m.tube([foot + Vector((s * 0.02, 0, 0)), foot + Vector((s * 0.040, 0, 0))], 0.013, "steel", segs=6)
    m.tube([axle + Vector((-half, 0, 0)), axle + Vector((half, 0, 0))], 0.010, "steel", segs=8)
    way = Vector((0, -up.z, up.y))
    rot = Matrix(((1, 0, 0), up, way)).transposed()
    for at in (length - 0.012, length - seat):
        c = axle + up * at
        m.box(c - way * 0.012, (2 * half - 0.01, 0.028, 0.055), "alloy", rot=rot, soft=0.008)
        for s in (1, -1):
            p = c + Vector((s * half, 0, 0))
            m.tube([p - up * 0.017, p + up * 0.017], 0.031 * thick, "alloy", segs=14)


def caliper(m, center, side, rot):
    m.box(center, (0.040, 0.105, 0.055), "black", rot=rot, soft=0.012)
    for dy in (-0.026, 0.026):
        p = Vector(center) + rot @ Vector((side * 0.020, dy, 0))
        m.tube([p, p + Vector((side * 0.006, 0, 0))], 0.017, "alloy", segs=12)


def controls(m, grip, side, reach, lean=0.0):
    """A handlebar's end: the rubber grip and its end weight, switches, lever and its clamp, the clutch
    cable's or the brake's fitting. `grip`: its middle, `reach`: half its length."""
    g = Vector(grip)
    x = Vector((side, 0, lean))
    m.tube(
        [g - x * reach, g - x * (reach - 0.006), g + x * reach, g + x * (reach + 0.004)],
        [0.0205, 0.0170, 0.0170, 0.0190],
        "rubber",
        segs=12,
    )
    m.tube([g + x * (reach + 0.004), g + x * (reach + 0.026)], [0.0150, 0.0165], "steel", segs=10)
    m.box(g - x * (reach + 0.026), (0.040, 0.040, 0.042), "plastic", soft=0.008)
    root = g - x * (reach + 0.050) + Vector((0, 0.004, 0.030))
    m.box(root, (0.034, 0.024, 0.040), "alloy", soft=0.006)
    lever = [
        root + Vector((side * 0.010, 0, 0.018)),
        g - x * (reach - 0.03) + Vector((0, -0.002, 0.066)),
        g + x * 0.02 + Vector((0, -0.006, 0.066)),
        g + x * (reach - 0.01) + Vector((0, -0.006, 0.074)),
    ]
    m.tube(curve(lever, 4), [0.0085] * 5 + [0.0062] * 7 + [0.0095], "alloy", segs=6)
    return root


def mirror(m, foot, head, side, size=(0.115, 0.070)):
    """A mirror on its stalk: housing rounded, the glass facing back."""
    c = Vector(head)
    m.tube(
        curve([foot, Vector(foot).lerp(c, 0.5) + Vector((-side * 0.010, 0.012, 0)), c + Vector((0, -0.02, 0.012))], 4),
        0.0055,
        "black",
        segs=6,
    )
    w, h = size
    turn = Matrix.Rotation(-side * math.radians(12), 3, "Y")
    rings = []
    m.count += 1
    for depth, grow in ((-0.010, 0.97), (-0.004, 1.0), (0.010, 0.94), (0.024, 0.66), (0.030, 0.30)):
        ring = []
        for k in range(16):
            t = 2 * math.pi * k / 16
            cx, sy = math.cos(t), math.sin(t)
            p = Vector(
                (
                    side * w / 2 * grow * math.copysign(abs(cx) ** 0.75, cx),
                    h / 2 * grow * math.copysign(abs(sy) ** 0.75, sy),
                    depth,
                )
            )
            ring.append(m.bm.verts.new(c + turn @ p))
        rings.append(ring)
    for a, b in zip(rings, rings[1:], strict=False):
        for k in range(16):
            j = (k + 1) % 16
            quad = [a[k], a[j], b[j], b[k]]
            m.face(quad if side > 0 else quad[::-1], "plastic", smooth=True)
    m.face(rings[-1] if side > 0 else rings[-1][::-1], "plastic")
    m.face([v.co.copy() for v in rings[0]], "Mirror", facing=(0, 0, -1))


def indicator(m, root, at, mat):
    """An indicator on its rubber stalk."""
    a = Vector(at)
    side = 1 if a.x > 0 else -1
    m.tube([root, a - Vector((side * 0.018, 0, 0))], [0.009, 0.007], "rubber", segs=6)
    m.box(a, (0.052, 0.034, 0.050), "plastic", soft=0.012)
    front = 1 if a.z > 0 else -1
    m.box(a + Vector((side * 0.003, 0, front * 0.012)), (0.046, 0.030, 0.040), mat, soft=0.010, fill=True)


def plate(m, center, tilt, size=(0.23, 0.125)):
    """The rear number plate on its bracket, leaning back."""
    c, rot = Vector(center), Matrix.Rotation(tilt, 3, "X")
    w, h = size
    corners = [c + rot @ Vector((sx * w / 2, sy * h / 2, 0.0)) for sx, sy in ((1, -1), (-1, -1), (-1, 1), (1, 1))]
    m.face(corners, "Plate", uvs=[(0, 0), (1, 0), (1, 1), (0, 1)], facing=(0, 0.2, -1))
    m.box(c + rot @ Vector((0, 0, 0.008)), (w + 0.008, h + 0.008, 0.010), "plastic", rot=rot, soft=0.003)
    for s in (1, -1):
        p = c + rot @ Vector((s * 0.07, h / 2 - 0.014, 0.0))
        m.tube([p, p - rot @ Vector((0, 0, 0.005))], 0.006, "steel", segs=6)


def bolts(m, at, normal, radius=0.007):
    """Bolt heads at the points, standing up along `normal`."""
    n = Vector(normal).normalized()
    for p in at:
        m.tube([Vector(p), Vector(p) + n * 0.006], radius, "steel", segs=6)
