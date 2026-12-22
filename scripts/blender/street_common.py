# What the things by the roadside are built of (kerbside_parts.py): a mesh whose parts take worn samples from
# one of two sheets, foliage of single leaves, cloth, and the frame's helpers. The sheets are painted by
# scripts/textures/street_wear.py (stuff) and streetside_textures.py (printed faces); where each sample lies:
# scripts/textures/streetside_cells.py.
#
# Game coordinates: +Y up, the ground at y = 0, +Z the front.
import math
import os
import random
import sys

from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "..", "textures"))
import heavy_common as hc  # noqa: E402
import streetside_cells as sheet  # noqa: E402
from bike_common import Bike, cell_uv  # noqa: E402

TEX = os.path.join(hc.ROOT, "assets", "kerbside", "textures")
STUFF, PRINTED = "StreetParts", "StreetsideSigns"
# What the vehicles' helpers (heavy_common.py) call their underside and their trim.
ALIAS = {"Chassis": "dark", "Trim": "dark"}


def street_materials(tints):
    """One picture for everything; `tints`: the names the game gives an instance's colour to."""
    for name in (STUFF, *tints):
        hc.material(
            name,
            metallic=1.0,
            roughness=1.0,
            tex=os.path.join(TEX, "street_parts.jpg"),
            rough=os.path.join(TEX, "street_parts_rough.jpg"),
        )


class Street(Bike):
    """A thing of worn stuff. `tint`: the material that takes the instance's colour, worn by the cells `tinted`."""

    cells, sheet, per_m, stuff = sheet.PARTS, (sheet.PARTS_WIDTH, sheet.PARTS_HEIGHT), sheet.PARTS_PER_M, STUFF

    def __init__(self, seed=1, tint=None, tinted=()):
        super().__init__(seed)
        self.tint, self.tinted = tint, set(tinted)

    def slot(self, mat):
        mat = ALIAS.get(mat, mat)
        return super().slot(self.tint if mat in self.tinted else mat)

    def face(self, verts, mat, **kw):
        return super().face(verts, ALIAS.get(mat, mat), **kw)

    def take(self, faces, cell):
        """Faces a cut has made, in this stuff."""
        self.count += 1
        for f in faces:
            f.material_index = self.slot(cell)
            f[self.cell], f[self.part], f[self.placed] = self.names.index(cell) + 1, self.count, 0

    def pic(self, corners, cell, uvs=((0, 0), (1, 0), (1, 1), (0, 1)), facing=None, smooth=False):
        """A face that shows this share of the cell itself: a leaf, a lamp, a plate."""
        spots = [cell_uv(self.cells, self.sheet, cell, 0.02 + 0.96 * a, 0.02 + 0.96 * b) for a, b in uvs]
        f = self.face(corners, cell, uvs=spots, facing=facing, smooth=smooth)
        f[self.cell] = 0
        return f

    def ellipsoid(self, centre, radii, cell, segs=8, rows=5):
        self.count += 1
        cx, cy, cz = centre
        rx, ry, rz = radii
        rings = []
        for i in range(1, rows):
            t = math.pi * i / rows
            rings.append(
                [
                    self.bm.verts.new(
                        (
                            cx + rx * math.sin(t) * math.cos(2 * math.pi * k / segs),
                            cy - ry * math.cos(t),
                            cz + rz * math.sin(t) * math.sin(2 * math.pi * k / segs),
                        )
                    )
                    for k in range(segs)
                ]
            )
        low, high = self.bm.verts.new((cx, cy - ry, cz)), self.bm.verts.new((cx, cy + ry, cz))
        for k in range(segs):
            j = (k + 1) % segs
            self.face([low, rings[0][k], rings[0][j]], cell, smooth=True)
            self.face([high, rings[-1][j], rings[-1][k]], cell, smooth=True)
            for a, b in zip(rings, rings[1:], strict=False):
                self.face([a[k], b[k], b[j], a[j]], cell, smooth=True)

    def grid(self, at, across, up, cell, share=(0.0, 0.0, 1.0, 1.0), picture=False, facing=(0, 0, 1)):
        """A sheet of cloth: `at(a, b)` gives the point at these shares; `picture`: it shows the cell itself."""
        self.count += 1
        verts = [[self.bm.verts.new(at(i / across, j / up)) for i in range(across + 1)] for j in range(up + 1)]
        u0, v0, u1, v1 = share
        for j in range(up):
            for i in range(across):
                quad = [verts[j][i], verts[j][i + 1], verts[j + 1][i + 1], verts[j + 1][i]]
                if picture:
                    uvs = [
                        (u0 + (u1 - u0) * a / across, v0 + (v1 - v0) * b / up)
                        for a, b in ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))
                    ]
                    self.pic(quad, cell, uvs, facing=facing, smooth=True)
                else:
                    self.face(quad, cell, facing=facing, smooth=True)

    def leaf(self, foot, way, length, wide, cell, rng):
        """One blade from `foot` along `way`, folded on its rib, seen from both sides."""
        way = Vector(way).normalized()
        aside = way.cross(Vector((rng.uniform(-0.4, 0.4), 1, rng.uniform(-0.4, 0.4)))).normalized()
        up = aside.cross(way)
        foot = Vector(foot)
        mid = foot + way * length * 0.45
        tip = foot + way * length - up * length * 0.22  # it hangs a little at its end
        a, b = mid + aside * wide / 2 + up * wide * 0.16, mid - aside * wide / 2 + up * wide * 0.16
        for facing in (up, -up):
            self.pic([foot, a, tip], cell, ((0.5, 0), (1, 0.45), (0.5, 1)), facing=facing)
            self.pic([foot, tip, b], cell, ((0.5, 0), (0.5, 1), (0, 0.45)), facing=facing)

    def bush(self, centre, radii, count, size, rng, dark=0.45):
        """Leaves standing out of an ellipsoid all round, denser above; its heart is dark."""
        c, r = Vector(centre), Vector(radii)
        self.ellipsoid(centre, tuple(x * 0.62 for x in radii), "leafDark", 6, 4)
        for i in range(count):
            y = 1 - 1.75 * (i + 0.5) / count
            a = i * 2.39996 + rng.uniform(-0.3, 0.3)
            s = math.sqrt(max(0.0, 1 - y * y))
            n = Vector((s * math.cos(a), y, s * math.sin(a)))
            foot = c + Vector((n.x * r.x, n.y * r.y, n.z * r.z)) * 0.55
            way = n + Vector((rng.uniform(-0.5, 0.5), rng.uniform(-0.1, 0.6), rng.uniform(-0.5, 0.5)))
            long = size * rng.uniform(0.75, 1.25)
            self.leaf(foot, way, long, long * 0.46, "leafDark" if rng.random() < dark else "leaf", rng)

    def bolt(self, at, way, r=0.009, cell="steel"):
        p = Vector(at)
        self.tube([p, p + Vector(way).normalized() * r * 0.9], r, cell, segs=6)

    def fit(self, size, foot=0.0):
        """Everything held inside its box (width, height, depth)."""
        w, h, d = size[0] / 2, size[1], size[2] / 2
        for v in self.bm.verts:
            v.co.x = max(-w, min(w, v.co.x))
            v.co.y = max(foot, min(h, v.co.y))
            v.co.z = max(-d, min(d, v.co.z))


class Printed(Street):
    """A thing on the printed sheet alone: `quad` shows one of its pictures, the rest take its samples."""

    cells = {**{n: sheet.swatch_cell(n) for n in sheet.SWATCHES}, **sheet.CELLS}
    sheet, per_m, stuff = (sheet.WIDTH, sheet.HEIGHT), sheet.SWATCH_PER_M, PRINTED

    def quad(self, corners, cell, facing, part=(0.0, 0.0, 1.0, 1.0)):
        """corners: foot left, foot right, top right, top left as seen from the front; `part` of the cell."""
        u0, v0, u1, v1 = sheet.uv(self.cells[cell])
        a0, b0, a1, b1 = part
        a, b = u0 + (u1 - u0) * a0, u0 + (u1 - u0) * a1
        c, d = v0 + (v1 - v0) * b0, v0 + (v1 - v0) * b1
        f = self.face(corners, cell, uvs=[(a, c), (b, c), (b, d), (a, d)], facing=facing)
        f[self.cell] = 0
        return f


def turn_x(angle):
    """A turn about X: +Y goes towards +Z for a positive angle."""
    return Matrix.Rotation(angle, 3, "X")


def seeded(name):
    return random.Random(name)
