# What poles, signals, sign posts and rooftop plant are built of (utility_pole.py, signals.py, signs.py,
# guide_signs.py, rooftop_parts.py): a mesh whose parts take worn samples from one picture, wrapped poles,
# straps, louvres and rounded housings.
#
# The picture (assets/posts/textures/post_parts.jpg, scripts/textures/post_wear.py; places: post_cells.py) is
# not in the glbs: five models share it, and the game loads it once (src/world/postLook.ts). Here each cell has
# a material of its own, `Worn<Cell>`, with the cell's mean colour, which is what the macOS app draws.
#
# Game coordinates: +Y up, the ground at y = 0, +Z the front.
import math
import os
import sys

from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "..", "textures"))
import heavy_common as hc  # noqa: E402
import post_cells as cells  # noqa: E402
from bike_common import Bike, cell_uv  # noqa: E402
from street_common import Street  # noqa: E402

# Cell: mean colour, metalness, roughness.
PLAIN = {
    "shaft": (0xA19F96, 0.0, 0.88),
    "post": (0x969A9C, 0.5, 0.55),
    "band": (0x8E7418, 0.0, 0.6),
    "porcelain": (0xBDBDB6, 0.0, 0.4),
    "black": (0x24262A, 0.0, 0.65),
    "cream": (0xDDD8C8, 0.0, 0.6),
    "tank": (0x8A9294, 0.1, 0.55),
    "iron": (0x7D7873, 0.45, 0.6),
    "sheet": (0x9CA1A5, 0.5, 0.5),
    "steel": (0x989C9F, 0.5, 0.55),
    "paint": (0xA7ADB1, 0.1, 0.55),
    "wall": (0xA39F95, 0.0, 0.93),
    "slab": (0x868580, 0.0, 0.93),
    "unit": (0xACABA2, 0.0, 0.6),
    "frp": (0xB2AF98, 0.0, 0.62),
    "fin": (0x55585A, 0.2, 0.7),
    "frame": (0x676A69, 0.1, 0.65),
    "door": (0x6F797E, 0.0, 0.6),
    "key": (0xD9CB97, 0.0, 0.4),
}


def worn(cell):
    return "Worn" + cell[0].upper() + cell[1:]


def post_materials():
    assert set(PLAIN) == set(cells.CELLS), "post_cells.py and post_common.py name different stuffs"
    for cell, (colour, metal, rough) in PLAIN.items():
        hc.material(worn(cell), colour, metallic=metal, roughness=rough)


class Post(Street):
    cells, sheet, per_m = cells.CELLS, (cells.SIZE, cells.SIZE), cells.PER_M

    def slot(self, mat):
        return hc.Mesh.slot(self, worn(mat) if mat in self.cells else mat)

    def face(self, verts, mat, **kw):
        return Bike.face(self, verts, mat, **kw)

    def wrap(self, p0, p1, r0, r1, cell, segs=16, share=(0.0, 1.0), rows=1):
        """A round pole from its foot p0 to p1 that shows the whole cell, wrapped once round it; `share`: the
        part of the cell's height it takes. Open at both ends."""
        a, b = Vector(p0), Vector(p1)
        way = (b - a).normalized()
        # Around from +X towards +Z for an upright one (post_wear.py puts the step bolts' rust at ±X).
        side = Vector((1, 0, 0)) if abs(way.x) < 0.9 else Vector((0, 1, 0))
        side = (side - way * side.dot(way)).normalized()
        other = side.cross(way)
        rings = []
        for i in range(rows + 1):
            t = i / rows
            r = r0 + (r1 - r0) * t
            rings.append(
                [
                    self.bm.verts.new(
                        a.lerp(b, t)
                        + r * (side * math.cos(2 * math.pi * k / segs) + other * math.sin(2 * math.pi * k / segs))
                    )
                    for k in range(segs)
                ]
            )
        for i in range(rows):
            v0, v1 = (share[0] + (share[1] - share[0]) * j / rows for j in (i, i + 1))
            for k in range(segs):
                j = (k + 1) % segs
                spots = ((k, v0), (k + 1, v0), (k + 1, v1), (k, v1))
                uvs = [cell_uv(self.cells, self.sheet, cell, u / segs, 0.003 + 0.994 * v) for u, v in spots]
                quad = [rings[i][k], rings[i][j], rings[i + 1][j], rings[i + 1][k]]
                middle = sum((v.co for v in quad), Vector()) / 4
                axis = a + way * (middle - a).dot(way)
                f = self.face(quad, cell, uvs=uvs, facing=middle - axis, smooth=True)
                f[self.cell] = 0
        return rings

    def lid(self, y, radius, cell, segs=16, up=1):
        """A flat disc over an upright pole's end."""
        self.count += 1
        turns = [2 * math.pi * k / segs for k in range(segs)]
        self.face([(radius * math.cos(a), y, radius * math.sin(a)) for a in turns], cell, facing=(0, up, 0))

    def dome(self, centre, radius, height, cell, segs=16, rows=3, way=(0, 1, 0)):
        """A cap over an open end: a flattened half ball."""
        self.count += 1
        c, up = Vector(centre), Vector(way).normalized()
        side = up.orthogonal().normalized()
        other = up.cross(side)
        rings = []
        for i in range(rows):
            t = math.pi / 2 * i / rows
            rings.append(
                [
                    self.bm.verts.new(
                        c
                        + up * height * math.sin(t)
                        + radius
                        * math.cos(t)
                        * (side * math.cos(2 * math.pi * k / segs) + other * math.sin(2 * math.pi * k / segs))
                    )
                    for k in range(segs)
                ]
            )
        tip = self.bm.verts.new(c + up * height)
        for k in range(segs):
            j = (k + 1) % segs
            for a, b in zip(rings, rings[1:], strict=False):
                self.face([a[k], a[j], b[j], b[k]], cell, smooth=True, facing=(a[k].co + b[j].co) / 2 - c)
            self.face([rings[-1][k], rings[-1][j], tip], cell, smooth=True, facing=up)

    def strap(self, radius, y, half, cell="iron", segs=16, axis_z=0.0, a0=0.0, sweep=2 * math.pi, thick=0.005):
        """A flat band round an upright axis, `sweep` of the way, open where a pole hides it."""
        self.count += 1
        rows = []
        n = max(3, round(segs * sweep / (2 * math.pi)))
        for i in range(n + 1):
            a = a0 + sweep * i / n
            c, s = math.cos(a), math.sin(a)
            rows.append(
                [
                    self.bm.verts.new((r * c, y + h, axis_z + r * s))
                    for r, h in ((radius, -half), (radius + thick, -half), (radius + thick, half), (radius, half))
                ]
            )
        for i, (p, q) in enumerate(zip(rows, rows[1:], strict=False)):
            a = a0 + sweep * (i + 0.5) / n
            out = Vector((math.cos(a), 0, math.sin(a)))
            for k, facing in ((0, (0, -1, 0)), (1, out), (2, (0, 1, 0))):
                self.face([p[k], p[k + 1], q[k + 1], q[k]], cell, facing=facing, smooth=k == 1)

    def housing(self, outline, z0, z1, cell, bevel=0.012, back=True):
        """A box of any convex outline (x, y; counter-clockwise) from z0 to z1, the front's edge rounded."""
        self.count += 1
        cx = sum(x for x, _ in outline) / len(outline)
        cy = sum(y for _, y in outline) / len(outline)
        half = max(abs(x - cx) for x, _ in outline), max(abs(y - cy) for _, y in outline)

        def ring(z, inset):
            kx, ky = 1 - inset / half[0], 1 - inset / half[1]
            return [self.bm.verts.new((cx + (x - cx) * kx, cy + (y - cy) * ky, z)) for x, y in outline]

        rings = [ring(z0, bevel * 0.6), ring(z0 + bevel * 0.6, 0), ring(z1 - bevel, 0)]
        rings += [ring(z1 - bevel * 0.3, bevel * 0.3), ring(z1, bevel)]
        n = len(outline)
        for a, b in zip(rings, rings[1:], strict=False):
            for k in range(n):
                j = (k + 1) % n
                self.face([a[k], a[j], b[j], b[k]], cell, smooth=True)
        self.count += 1
        self.face(rings[-1], cell, facing=(0, 0, 1))
        if back:
            self.count += 1
            self.face(list(reversed(rings[0])), cell, facing=(0, 0, -1))

    def bolt_at(self, at, way, r=0.012, cell="iron"):
        """A hexagon head standing on a surface."""
        p, w = Vector(at), Vector(way).normalized()
        self.tube([p, p + w * r * 0.8], r, cell, segs=6)

    def panel(self, x, y, z, w, h, side, cell):
        """A flat panel on a wall that looks along side × Z."""
        self.count += 1
        a, b = w / 2, h / 2
        corners = [(x - a, y - b, z), (x + a, y - b, z), (x + a, y + b, z), (x - a, y + b, z)]
        self.face(corners, cell, facing=(0, 0, side))

    def slats(self, x0, x1, y0, y1, z, rows, cell, side=1, deep=0.03, back="black"):
        """A louvre on a wall that looks along side × Z: leaning blades before the dark, in a thin frame."""
        self.panel((x0 + x1) / 2, (y0 + y1) / 2, z, x1 - x0, y1 - y0, side, back)
        step = (y1 - y0) / rows
        for k in range(rows):
            y = y0 + step * k
            self.count += 1
            top, foot = y + step * 0.95, y + step * 0.18
            blade = [(x0, foot, z + side * deep), (x1, foot, z + side * deep), (x1, top, z), (x0, top, z)]
            self.face(blade, cell, facing=(0, 0.4, side))
        t = 0.03
        for x in (x0, x1):
            self.box((x, (y0 + y1) / 2, z + side * deep / 2), (t, y1 - y0 + t, deep), cell)
        for y in (y0, y1):
            self.box(((x0 + x1) / 2, y, z + side * deep / 2), (x1 - x0 + t, t, deep), cell)


def rounded_rect(w, h, r, steps=5):
    """Counter-clockwise outline of a w × h rectangle with corner radius r (x right, y up)."""
    out = []
    corners = ((w / 2 - r, -h / 2 + r, -90), (w / 2 - r, h / 2 - r, 0))
    corners += ((-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180))
    for cx, cy, a0 in corners:
        for k in range(steps + 1):
            a = math.radians(a0 + 90 * k / steps)
            out.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return out


def turn_y(angle):
    return Matrix.Rotation(angle, 3, "Y")
