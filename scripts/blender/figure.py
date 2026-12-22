"""The people of TOKYO OPEN DRIVE: one jointed figure, measured like a person, for every script that
builds one (human.py, police.py, police_bike.py).

Game coordinates: +Y up, facing +Z, feet at y = 0, the person's left = +X. Lengths in metres for a
1.76 m adult, the heights of the joints kept from the figure before it (the bicycles', the pushed
stroller's and the macOS app's poses are solved on them): shoulder 1.40, elbow 0.27 below it, hip
0.86, knee 0.42 below it, the hand's middle 0.315 below the elbow.

The web game wears seamless clothes that bend (body.py, on these measurements). The rigid limb parts
here are for whoever poses plain nodes: the macOS app and the riders on vehicles. So that a bent joint
of theirs shows no gap, both parts are round about the joint's own X axis there, the lower one a
little larger.
"""

import math
from collections.abc import Callable, Sequence

import bmesh
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SHOULDER = (0.185, 1.40)  # x, y of the arm pivots
ELBOW_DROP = 0.27
HAND_DROP = 0.315  # elbow → middle of the hand
HIP = (0.095, 0.86)  # x, y of the leg pivots
KNEE_DROP = 0.42
KNEE_Z = 0.012

# The head: chin, mouth, nose, eyes, brows and crown (y), the eyes at half the head's height.
CHIN, MOUTH, NOSE, EYES, BROWS, CROWN = 1.527, 1.570, 1.594, 1.641, 1.664, 1.757
FACE_HALF = 0.086  # face.jpg spans ±this in x and FACE_Y in y
FACE_Y = (1.515, 1.770)

UV = tuple[float, float]
PLAIN_SKIN: UV = (0.5, 0.80)  # the forehead of face.jpg: skin with nothing painted on it


def signed_power(value: float, power: float) -> float:
    return math.copysign(abs(value) ** power, value)


def ring_point(theta: float, w: float, f: float, b: float, power: float = 2.0) -> tuple[float, float]:
    """(x, z) of a rounded section: half-width w, depth f ahead and b behind; theta 0 = front, +90° = left."""
    s, c = math.sin(theta), math.cos(theta)
    e = 2.0 / power
    return w * signed_power(s, e), (f if c > 0 else b) * signed_power(c, e)


def bump(value: float, centre: float, width: float) -> float:
    return math.exp(-(((value - centre) / width) ** 2))


def mix(a: float, b: float, t: float) -> float:
    return a + (b - a) * min(1.0, max(0.0, t))


class Part:
    """A mesh under construction, in the figure's standing coordinates."""

    def __init__(self) -> None:
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new("UVMap")

    def face(self, verts: Sequence, uvs: Sequence[UV | None], mat: int) -> None:
        """A corner without a UV makes the whole face plain skin, so no face stretches the picture."""
        f = self.bm.faces.new(verts)
        if any(uv is None for uv in uvs):
            uvs = [PLAIN_SKIN] * len(verts)
        f.material_index = mat
        for loop, uv in zip(f.loops, uvs, strict=True):
            loop[self.uv].uv = uv

    def skin(
        self,
        rings: Sequence[Sequence[tuple[float, float, float]]],
        uv: Callable[[int, int], UV | None],
        mat: int = 0,
        start: bool = False,
        end: bool = False,
        closed: bool = True,
        tip: tuple[float, float, float] | None = None,
    ) -> list[list]:
        """Joins rings of points into a tube (outward when each ring runs counter-clockwise seen from
        the end the rings lead to). uv(i, k) for point i (0…n, n being the first again) of ring k;
        `start` / `end` close the tube with a fan, round the ring's middle or, at the end, `tip`."""
        grid = [[self.bm.verts.new(p) for p in ring] for ring in rings]
        n = len(rings[0])
        for k in range(len(rings) - 1):
            for i in range(n if closed else n - 1):
                j = (i + 1) % n
                self.face(
                    (grid[k][i], grid[k][j], grid[k + 1][j], grid[k + 1][i]),
                    (uv(i, k), uv(i + 1, k), uv(i + 1, k + 1), uv(i, k + 1)),
                    mat,
                )
        for k, wanted, flip in ((0, start, True), (len(rings) - 1, end, False)):
            if not wanted:
                continue
            pointed = tip is not None and not flip
            mid = self.bm.verts.new(tip if pointed else sum((v.co for v in grid[k]), Vector()) / n)
            for i in range(n):
                j = (i + 1) % n
                a, b = uv(i, k), uv(i + 1, k)
                middle = None if a is None or b is None else (0.5 * (a[0] + b[0]), a[1])
                tri = (grid[k][i], grid[k][j], mid), (a, b, middle)
                self.face(*((t[::-1] for t in tri) if flip else tri), mat)
        return grid

    def bvh(self) -> BVHTree:
        self.bm.normal_update()
        return BVHTree.FromBMesh(self.bm)

    def finish(self, name: str, mats: Sequence, origin: tuple[float, float, float] = (0.0, 0.0, 0.0)):
        """The object, its origin (the joint) at `origin`."""
        bmesh.ops.remove_doubles(self.bm, verts=self.bm.verts, dist=1e-6)
        bmesh.ops.translate(self.bm, verts=self.bm.verts, vec=-Vector(origin))
        me = bpy.data.meshes.new(name)
        self.bm.to_mesh(me)
        self.bm.free()
        for m in mats:
            me.materials.append(m)
        for p in me.polygons:
            p.use_smooth = True
        ob = bpy.data.objects.new(name, me)
        ob.location = origin
        bpy.context.scene.collection.objects.link(ob)
        return ob


# ---------------------------------------------------------------- trunk


Trunk = Sequence[tuple[float, float, float, float, float]]  # y, half-width, front, back, centre z

# An untucked shirt over trousers.
SHIRT: Trunk = (
    (0.822, 0.183, 0.133, 0.144, 0.000),
    (0.872, 0.177, 0.121, 0.133, 0.000),
    (0.940, 0.160, 0.107, 0.110, 0.002),
    (1.030, 0.151, 0.105, 0.096, 0.004),
    (1.120, 0.154, 0.110, 0.100, 0.004),
    (1.210, 0.163, 0.118, 0.110, 0.002),
    (1.290, 0.172, 0.121, 0.118, -0.002),
    (1.350, 0.178, 0.114, 0.118, -0.006),
    (1.398, 0.181, 0.096, 0.108, -0.010),
    (1.428, 0.172, 0.078, 0.092, -0.014),
    (1.452, 0.130, 0.066, 0.080, -0.016),
    (1.474, 0.084, 0.060, 0.068, -0.014),
    (1.488, 0.065, 0.058, 0.060, -0.010),
)
# A jacket: a padded shoulder, a waist, a longer skirt; closed by one button.
JACKET: Trunk = (
    (0.790, 0.192, 0.140, 0.150, 0.000),
    (0.855, 0.185, 0.127, 0.138, 0.000),
    (0.940, 0.168, 0.114, 0.114, 0.002),
    (1.030, 0.159, 0.113, 0.102, 0.004),
    (1.120, 0.163, 0.118, 0.106, 0.004),
    (1.210, 0.172, 0.125, 0.115, 0.002),
    (1.290, 0.181, 0.127, 0.123, -0.002),
    (1.350, 0.188, 0.120, 0.123, -0.006),
    (1.402, 0.193, 0.102, 0.113, -0.010),
    (1.436, 0.184, 0.084, 0.098, -0.014),
    (1.458, 0.138, 0.071, 0.085, -0.016),
    (1.480, 0.086, 0.063, 0.073, -0.014),
    (1.494, 0.068, 0.061, 0.065, -0.010),
)
# A knitted top or sweatshirt: loose, gathered at a ribbed hem on the hips.
KNIT: Trunk = (
    (0.835, 0.168, 0.112, 0.127, 0.000),
    (0.880, 0.175, 0.119, 0.132, 0.000),
    (0.925, 0.182, 0.127, 0.134, 0.000),
    (1.010, 0.176, 0.123, 0.121, 0.002),
    (1.110, 0.170, 0.120, 0.112, 0.003),
    (1.210, 0.173, 0.124, 0.116, 0.002),
    (1.290, 0.179, 0.126, 0.122, -0.002),
    (1.350, 0.183, 0.118, 0.121, -0.006),
    (1.400, 0.186, 0.099, 0.111, -0.010),
    (1.431, 0.176, 0.081, 0.095, -0.014),
    (1.455, 0.134, 0.069, 0.083, -0.016),
    (1.478, 0.086, 0.062, 0.071, -0.014),
    (1.494, 0.067, 0.060, 0.062, -0.010),
)
# An officer's blouson: gathered into a belt at the hips, over the trousers.
UNIFORM: Trunk = (
    (0.880, 0.176, 0.118, 0.131, 0.000),
    (0.902, 0.173, 0.116, 0.128, 0.000),
    (0.932, 0.174, 0.119, 0.127, 0.000),
    (0.966, 0.177, 0.122, 0.125, 0.001),
    (1.030, 0.168, 0.118, 0.113, 0.003),
    (1.120, 0.165, 0.118, 0.108, 0.004),
    (1.210, 0.173, 0.125, 0.116, 0.002),
    (1.290, 0.181, 0.127, 0.123, -0.002),
    (1.350, 0.187, 0.119, 0.122, -0.006),
    (1.402, 0.191, 0.101, 0.112, -0.010),
    (1.434, 0.181, 0.083, 0.097, -0.014),
    (1.457, 0.136, 0.070, 0.084, -0.016),
    (1.479, 0.086, 0.0625, 0.072, -0.014),
    (1.492, 0.067, 0.060, 0.064, -0.010),
)
# A motorcycle officer's jacket with the pale vest over it, belted, its skirt over the breeches.
RIDING: Trunk = (
    (0.835, 0.187, 0.127, 0.141, 0.000),
    (0.880, 0.181, 0.123, 0.136, 0.000),
    (0.935, 0.171, 0.118, 0.123, 0.001),
    (0.975, 0.169, 0.118, 0.119, 0.002),
    (1.030, 0.174, 0.125, 0.119, 0.003),
    (1.120, 0.178, 0.131, 0.120, 0.004),
    (1.210, 0.185, 0.136, 0.126, 0.002),
    (1.290, 0.190, 0.136, 0.131, -0.002),
    (1.350, 0.193, 0.127, 0.129, -0.006),
    (1.402, 0.195, 0.107, 0.117, -0.010),
    (1.436, 0.185, 0.088, 0.101, -0.014),
    (1.460, 0.140, 0.074, 0.088, -0.016),
    (1.482, 0.088, 0.066, 0.076, -0.014),
    (1.505, 0.069, 0.064, 0.067, -0.010),
)
TRUNK_POWER = 2.45
AROUND = 20


def trunk_v(y: float, trunk: Trunk) -> float:
    """v in a top's picture: 1/8 at the hem to 1 at the collar, the eighth below kept for the sleeves."""
    return 0.125 + 0.875 * (y - trunk[0][0]) / (trunk[-1][0] - trunk[0][0])


def trunk_ring(row: tuple[float, float, float, float, float], n: int = AROUND, grow: float = 0.0) -> list:
    y, w, f, b, cz = row
    out = []
    for i in range(n):
        x, z = ring_point(2 * math.pi * i / n, w + grow, f + grow, b + grow, TRUNK_POWER)
        out.append((x, y, cz + z))
    return out


def add_trunk(part: Part, trunk: Trunk, mat: int = 0) -> None:
    # The front's middle is at u = 0.25 of the picture and the back's at 0.75: the rings start at the
    # right side, the picture's edge, so no face straddles u = 0 | 1.
    n = AROUND
    start = 3 * n // 4
    rings = []
    for row in trunk:
        ring = trunk_ring(row)
        rings.append(ring[start:] + ring[:start])

    def uv(i: int, k: int) -> UV:
        return i / n, trunk_v(trunk[k][0], trunk)

    grid = part.skin(rings, uv, mat)
    # The hem turned in, so nobody sees into the garment from below.
    y, w, f, b, cz = trunk[0]
    inner = trunk_ring((y + 0.02, w - 0.03, f - 0.03, b - 0.03, cz))
    inner = inner[start:] + inner[:start]
    lower = [part.bm.verts.new(p) for p in inner]
    for i in range(n):
        j = (i + 1) % n
        part.face(
            (lower[i], lower[j], grid[0][j], grid[0][i]),
            ((i / n, 0.14), ((i + 1) / n, 0.14), ((i + 1) / n, 0.13), (i / n, 0.13)),
            mat,
        )


def add_pelvis(part: Part, mat: int, full: float = 0.0) -> None:
    """The seat of the trousers under the top, between the legs' round tops; `full` (m) fuller at the
    hips, for a top so short that they show."""
    rows = (
        (0.778, 0.030, 0.034, 0.046, -0.004, 0.66),
        (0.800, 0.095, 0.064, 0.080, -0.004, 0.72),
        (0.845, 0.150, 0.080, 0.102, -0.004, 0.80),
        (0.900, 0.152, 0.088, 0.102, 0.000, 0.88),
        (0.985, 0.140, 0.090, 0.090, 0.002, 0.98),
    )
    n = 16
    rings = [trunk_ring(r[:5], n, full * min(1.0, max(0.0, (r[0] - 0.79) / 0.055))) for r in rows]
    part.skin(rings, lambda i, k: (i / n + 0.25, rows[k][5]), mat, start=True)


def add_collar(
    part: Part, trunk: Trunk, mat: int, v: float, stand: float = 0.022, open_front: float = 0.42, grow: float = 0.0
) -> None:
    """A turned-down shirt collar: up round the neck and out again, its points either side of the front."""
    y, w, f, b, cz = trunk[-1]
    n = 18
    profile = ((0.000, 0.000), (stand, -0.007), (stand + 0.002, -0.001), (-0.014, 0.013))
    rings = []
    for lift, out in profile:
        ring = []
        for i in range(n):
            t = open_front * 0.5 + (2 * math.pi - open_front) * i / (n - 1)
            x, z = ring_point(t, w + out + grow, f + out + grow, b + out + grow, 2.1)
            front = max(0.0, math.cos(t)) ** 3
            drop = -0.018 * front - (0.022 * front if out > 0.01 else 0.0)
            ring.append((x, y + lift + drop, cz + z + 0.006 * front))
        rings.append(ring)
    part.skin(rings, lambda i, k: (0.04 + 0.4 * i / n, v + 0.004 * k), mat, closed=False)


def trunk_at(trunk: Trunk, theta: float, v: float) -> tuple[Vector, Vector]:
    """The point of a trunk at `v` of its picture, `theta` round it, and which way is out there."""
    y = trunk[0][0] + (v - 0.125) / 0.875 * (trunk[-1][0] - trunk[0][0])
    k = max(1, next((i for i, row in enumerate(trunk) if row[0] >= y), len(trunk) - 1))
    a, b = trunk[k - 1], trunk[k]
    t = (y - a[0]) / (b[0] - a[0])
    w, f, r, cz = (a[i] + (b[i] - a[i]) * t for i in range(1, 5))
    x, z = ring_point(theta, w, f, r, TRUNK_POWER)
    return Vector((x, y, cz + z)), Vector((x / w**2, 0.0, z / f**2)).normalized()


def add_shirtfront(part: Part, trunk: Trunk, mat: int, low: float = 0.50, half: float = 0.055) -> None:
    """The shirt and tie in a jacket's opening: from the button (v = low) to the collar, `half` a turn
    wide there; shirtfront.jpg stretched over it."""
    rows, cols = 8, 6
    grid = []
    for k in range(rows + 1):
        v = mix(low, 1.0, k / rows)
        wide = mix(0.003, half, k / rows)
        ring = []
        for i in range(cols + 1):
            at, out = trunk_at(trunk, 2 * math.pi * wide * (2 * i / cols - 1), v)
            ring.append(part.bm.verts.new(at + out * 0.0042))
        grid.append(ring)

    def uv(i: int, k: int) -> UV:
        # The picture keeps its proportions: the opening is a wedge cut out of it.
        wide = mix(0.003, half, k / rows) / half
        return 0.5 + 0.5 * wide * (2 * i / cols - 1), k / rows

    for k in range(rows):
        for i in range(cols):
            part.face(
                (grid[k][i], grid[k][i + 1], grid[k + 1][i + 1], grid[k + 1][i]),
                (uv(i, k), uv(i + 1, k), uv(i + 1, k + 1), uv(i, k + 1)),
                mat,
            )


# ---------------------------------------------------------------- arms


def limb_ring(x: float, y: float, z: float, rx: float, rz: float, n: int, power: float = 2.0) -> list:
    out = []
    for i in range(n):
        dx, dz = ring_point(2 * math.pi * i / n, rx, rz, rz, power)
        out.append((x + dx, y, z + dz))
    return out


Limb = Sequence[tuple[float, float, float, float]]  # drop below the joint, rx, rz, centre z


def add_limb(part: Part, x: float, y0: float, rows: Limb, uv: Callable[[int, int], UV], mat: int, n: int) -> None:
    """A tube down from (x, y0): rows from the bottom up, closed at both ends."""
    rings = [limb_ring(x, y0 - d, z, rx, rz, n) for d, rx, rz, z in reversed(rows)]
    part.skin(rings, uv, mat, start=True, end=True)


def dome(radius: tuple[float, float], z: float, steps: Sequence[float] = (75, 45, 18)) -> list:
    """The round top of a limb about its joint: rows above the pivot."""
    rx, rz = radius
    return [
        (-rz * math.sin(math.radians(a)), rx * math.cos(math.radians(a)), rz * math.cos(math.radians(a)), z)
        for a in steps
    ]


def sleeve_v(drop: float, length: float) -> float:
    """v in a top's picture for the sleeve: 0 at the cuff to 0.09 at the shoulder, short of the hem."""
    return 0.09 * (1 - drop / length)


SLEEVE = 0.515  # shoulder → cuff


def upper_arm(side: int, name: str, mats: Sequence, thick: float = 1.0):
    """The sleeve from the shoulder: low and leaning inward on top, so it runs on from the trunk's slope."""
    x, y = side * SHOULDER[0], SHOULDER[1]
    a, b = 0.049 * thick, 0.057 * thick
    rows = [  # drop, rx, rz, centre z, inward
        (-0.034 * thick, 0.026, 0.030, -0.010, 0.026),
        (-0.027 * thick, 0.040, 0.044, -0.009, 0.014),
        (-0.010, 0.0475 * thick, 0.0535 * thick, -0.007, 0.004),
        (0.020, a, b, -0.006, 0.0),
        (0.110, 0.047 * thick, 0.052 * thick, -0.004, 0.0),
        (0.190, 0.044 * thick, 0.047 * thick, -0.003, 0.0),
        (0.245, 0.0430 * thick, 0.0455 * thick, -0.001, 0.0),
        (0.275, 0.0425 * thick, 0.0450 * thick, 0.0, 0.0),
        (0.300, 0.030 * thick, 0.032 * thick, 0.0, 0.0),
    ]
    part = Part()
    n = 10
    order = list(reversed(rows))
    rings = [limb_ring(x - side * inward, y - d, z, rx, rz, n) for d, rx, rz, z, inward in order]
    part.skin(rings, lambda i, k: (i / n, sleeve_v(max(0.0, order[k][0]), SLEEVE)), 0, start=True, end=True)
    return part.finish(name, mats, (x, y, 0.0))


def upper_arm_short(side: int, name: str, mats: Sequence):
    """A short sleeve and the bare arm under it (mats: cloth, skin)."""
    x, y = side * SHOULDER[0], SHOULDER[1]
    sleeve = [  # drop, rx, rz, centre z, inward
        (-0.034, 0.026, 0.030, -0.010, 0.026),
        (-0.027, 0.040, 0.044, -0.009, 0.014),
        (-0.010, 0.0480, 0.0540, -0.007, 0.004),
        (0.020, 0.050, 0.058, -0.006, 0.0),
        (0.090, 0.050, 0.056, -0.004, 0.0),
        (0.155, 0.053, 0.059, -0.003, 0.0),
        (0.153, 0.043, 0.048, -0.003, 0.0),
    ]
    part = Part()
    n = 10
    order = list(reversed(sleeve))
    rings = [limb_ring(x - side * inward, y - d, z, rx, rz, n) for d, rx, rz, z, inward in order]
    part.skin(rings, lambda i, k: (i / n, sleeve_v(max(0.0, order[k][0]), SLEEVE)), 0, end=True)
    arm = [
        (0.110, 0.0385, 0.0435, -0.004),
        (0.190, 0.0380, 0.0420, -0.003),
        (0.245, 0.0370, 0.0395, -0.001),
        (0.275, 0.0360, 0.0385, 0.0),
        (0.300, 0.024, 0.026, 0.0),
    ]
    add_limb(part, x, y, arm, lambda _i, _k: PLAIN_SKIN, 1, n)
    return part.finish(name, mats, (x, y, 0.0))


def forearm_bare(side: int, name: str, mats: Sequence):
    """The bare forearm of a short sleeve (mats: skin, hand)."""
    x, y = side * SHOULDER[0], SHOULDER[1] - ELBOW_DROP
    wrist = SLEEVE - ELBOW_DROP
    rows = [
        *dome((0.0355, 0.0380), 0.0, (70, 35)),
        (0.000, 0.0372, 0.0395, 0.0),
        (0.050, 0.0385, 0.0425, 0.001),
        (0.110, 0.0355, 0.0400, 0.002),
        (0.190, 0.0270, 0.0320, 0.002),
        (wrist, 0.0215, 0.0275, 0.002),
        (wrist + 0.012, 0.0205, 0.0270, 0.002),
    ]
    part = Part()
    add_limb(part, x, y, rows, lambda _i, _k: PLAIN_SKIN, 0, 10)
    add_hand(part, side, x, y - wrist, 1, PLAIN_SKIN)
    return part.finish(name, mats, (x, y, 0.0))


def add_hand(part: Part, side: int, x: float, wrist: float, mat: int, uv: UV, solid: bool = False) -> None:
    """A relaxed hand: the palm toward the thigh, the fingers a little curled in and back. `solid`: every
    piece closed at both ends, to be run together (body.py)."""

    def plain(_i: int, _k: int) -> UV:
        return uv

    inward = -side
    # Palm: thin across, broad along the arm's front-back.
    rows = (
        (wrist + 0.030, 0.0215, 0.027, 0.0, 0.000),
        (wrist - 0.010, 0.0170, 0.030, 0.0, 0.002),
        (wrist - 0.045, 0.0155, 0.040, 0.002, 0.004),
        (wrist - 0.088, 0.0130, 0.041, 0.006, 0.004),
    )
    rings = []
    for y, rx, rz, dx, z in reversed(rows):
        rings.append([(x + inward * dx + px, y, z + pz) for px, _, pz in limb_ring(0, 0, 0, rx, rz, 8, 2.6)])
    part.skin(rings, plain, mat, start=True, end=solid)
    # Four fingers in two joints, then the thumb.
    tip = wrist - 0.088
    for f, length in enumerate((0.062, 0.072, 0.067, 0.052)):
        z = 0.034 - 0.020 * f
        a = (x + inward * 0.006, tip + 0.006, z)
        m = (x + inward * 0.012, tip - length * 0.55, z - 0.002)
        e = (x + inward * 0.028, tip - length, z - 0.004)
        rings = [limb_ring(px, py, pz, r, r * 1.05, 5) for (px, py, pz), r in ((e, 0.0065), (m, 0.0088), (a, 0.0098))]
        part.skin(rings, plain, mat, start=True, end=solid)
    a = (x + inward * 0.006, wrist - 0.022, 0.030)
    m = (x + inward * 0.018, wrist - 0.056, 0.052)
    e = (x + inward * 0.024, wrist - 0.088, 0.056)
    rings = [limb_ring(px, py, pz, r, r, 5) for (px, py, pz), r in ((e, 0.0070), (m, 0.0100), (a, 0.0130))]
    part.skin(rings, plain, mat, start=True, end=solid)


def forearm(
    side: int,
    name: str,
    mats: Sequence,
    skin_uv: UV,
    thick: float = 1.0,
    cuff: float = 1.0,
    gauntlet: bool = False,
    finish: bool = True,
):
    """The sleeve from the elbow, its cuff and the hand (mats: cloth, hand); `gauntlet`: a riding
    glove's flared cuff over the sleeve. Without `finish`, the Part."""
    x, y = side * SHOULDER[0], SHOULDER[1] - ELBOW_DROP
    wrist = SLEEVE - ELBOW_DROP  # cuff below the elbow
    rows = [
        *dome((0.0410 * thick, 0.0440 * thick), 0.0, (70, 35)),
        (0.000, 0.0430 * thick, 0.0458 * thick, 0.0),
        (0.060, 0.0425 * thick, 0.0470 * thick, 0.001),
        (0.140, 0.0375 * thick, 0.0420 * thick, 0.002),
        (wrist - 0.030, 0.0325 * thick, 0.0370 * thick, 0.002),
        (wrist, 0.0330 * cuff, 0.0375 * cuff, 0.002),
        (wrist - 0.004, 0.0250, 0.0290, 0.002),
    ]
    part = Part()
    n = 10
    order = list(reversed(rows))
    add_limb(part, x, y, rows, lambda i, k: (i / n, sleeve_v(ELBOW_DROP + max(0.0, order[k][0]), SLEEVE)), 0, n)
    add_hand(part, side, x, y - wrist, 1, skin_uv)
    if gauntlet:
        flare = [  # drop, rx, rz
            (wrist - 0.080, 0.0400, 0.0450),
            (wrist - 0.084, 0.0470, 0.0520),
            (wrist - 0.030, 0.0400, 0.0450),
            (wrist + 0.014, 0.0270, 0.0345),
        ]
        rings = [limb_ring(x, y - d, 0.002, rx * thick, rz * thick, n) for d, rx, rz in reversed(flare)]
        part.skin(rings, lambda _i, _k: skin_uv, 1)
    return part.finish(name, mats, (x, y, 0.0)) if finish else part


# ---------------------------------------------------------------- legs

LEG = 0.80  # hip → trouser hem


def leg_v(drop: float) -> float:
    """v in pants.jpg: 0 at the hem, 0.88 at the hip; the waistband above is the pelvis's."""
    return 0.88 * (1 - max(0.0, drop) / LEG)


def thigh(side: int, name: str, mats: Sequence, slim: bool = False):
    x, y = side * HIP[0], HIP[1]
    s = 0.90 if slim else 1.0
    rows = [
        *dome((0.072 * s, 0.090 * s), -0.004, (60, 30)),
        (0.000, 0.075 * s, 0.095 * s, -0.004),
        (0.080, 0.077 * s, 0.092 * s, -0.002),
        (0.180, 0.074 * s, 0.083 * s, 0.002),
        (0.300, 0.066 * s, 0.071 * s, 0.007),
        (0.385, 0.0605 * s, 0.0635 * s, 0.011),
        (0.425, 0.0600 * s, 0.0630 * s, 0.012),
        (0.455, 0.044 * s, 0.046 * s, 0.012),
    ]
    part = Part()
    n = 12
    order = list(reversed(rows))
    # The outer seam (u = 0) on the outside of each leg.
    turn = 0.25 if side < 0 else 0.75
    add_limb(part, x, y, rows, lambda i, k: (i / n + turn, leg_v(order[k][0])), 0, n)
    return part.finish(name, mats, (x, y, 0.0))


def add_shoe(part: Part, x: float, mat: int, low: bool) -> None:
    """A shoe with a sole, a rounded toe and an instep; `low` = a pump cut below the ankle."""
    top = 0.062 if low else 0.088
    rows = [  # y, half-width, toe, heel, v
        (0.000, 0.040, 0.158, 0.080, 0.02),
        (0.010, 0.045, 0.168, 0.086, 0.10),
        (0.026, 0.045, 0.168, 0.086, 0.24),
        (0.030, 0.043, 0.164, 0.084, 0.34),
        (0.052, 0.041, 0.140, 0.081, 0.55),
        (0.070 if not low else 0.058, 0.037, 0.090, 0.072, 0.76),
        (top, 0.034, 0.044 if not low else 0.070, 0.052 if not low else 0.062, 0.97),
    ]
    n = 14
    rings = []
    for y, w, f, b, _ in rows:
        ring = []
        for i in range(n):
            t = 2 * math.pi * i / n
            px, pz = ring_point(t, w, f, b, 2.9 if math.cos(t) > 0 else 2.3)
            # The waist of the foot under the instep; the toe turned a little out.
            px *= 1 - 0.14 * bump(pz, -0.005, 0.035)
            ring.append((x + px, y, 0.005 + pz))
        rings.append(ring)
    part.skin(rings, lambda i, k: (i / n, rows[k][4]), mat, start=True, end=True)


def shin(side: int, name: str, mats: Sequence, slim: bool = False):
    x, y = side * HIP[0], HIP[1] - KNEE_DROP
    if slim:
        rows = [
            *dome((0.0515, 0.0540), 0.012, (65, 32)),
            (0.000, 0.0545, 0.0572, 0.012),
            (0.090, 0.0500, 0.0570, 0.000),
            (0.200, 0.0440, 0.0490, -0.006),
            (0.320, 0.0350, 0.0390, -0.008),
            (0.366, 0.0365, 0.0410, -0.006),
            (0.362, 0.0270, 0.0310, -0.008),
        ]
    else:
        rows = [
            *dome((0.0565, 0.0595), 0.012, (65, 32)),
            (0.000, 0.0603, 0.0633, 0.012),
            (0.090, 0.0580, 0.0640, 0.002),
            (0.200, 0.0550, 0.0600, -0.004),
            (0.310, 0.0530, 0.0590, -0.004),
            (LEG - KNEE_DROP, 0.0540, 0.0640, 0.002),
            (LEG - KNEE_DROP - 0.008, 0.0440, 0.0520, 0.002),
        ]
    part = Part()
    n = 12
    order = list(reversed(rows))
    turn = 0.25 if side < 0 else 0.75
    add_limb(part, x, y, rows, lambda i, k: (i / n + turn, leg_v(KNEE_DROP + max(0.0, order[k][0]))), 0, n)
    add_shoe(part, x, 1, low=False)
    return part.finish(name, mats, (x, y, KNEE_Z))


def boot_shin(side: int, name: str, mats: Sequence):
    """Breeches into a long riding boot (mats: cloth, boot): v of the boot's picture 0.30 at the ankle to
    1 at its top, the foot below."""
    x, y = side * HIP[0], HIP[1] - KNEE_DROP
    n = 12
    turn = 0.25 if side < 0 else 0.75
    part = Part()
    knee = [
        *dome((0.0565, 0.0595), 0.012, (65, 32)),
        (0.000, 0.0603, 0.0633, 0.012),
        (0.050, 0.0560, 0.0610, 0.008),
        (0.090, 0.0500, 0.0560, 0.003),
    ]
    order = list(reversed(knee))
    add_limb(part, x, y, knee, lambda i, k: (i / n + turn, leg_v(KNEE_DROP + max(0.0, order[k][0]))), 0, n)
    shaft = (  # drop, rx, rz, centre z
        (0.352, 0.0385, 0.0480, -0.006),
        (0.300, 0.0380, 0.0440, -0.010),
        (0.220, 0.0460, 0.0530, -0.008),
        (0.130, 0.0560, 0.0640, -0.004),
        (0.060, 0.0580, 0.0660, 0.004),
        (0.036, 0.0590, 0.0670, 0.006),
        (0.038, 0.0520, 0.0600, 0.006),
    )
    rings = [limb_ring(x, y - d, z, rx, rz, n) for d, rx, rz, z in shaft]
    part.skin(rings, lambda i, k: (i / n, mix(0.30, 1.0, (0.352 - shaft[k][0]) / 0.316)), 1)
    before = set(part.bm.faces)
    add_shoe(part, x, 1, low=False)
    for f in part.bm.faces:
        if f not in before:
            for loop in f.loops:
                loop[part.uv].uv.y *= 0.30
    return part.finish(name, mats, (x, y, KNEE_Z))


# ---------------------------------------------------------------- head

# Round the head, closer together over the face: degrees from the front.
HEAD_TURN = (0, 7, 15, 25, 38, 54, 72, 92, 116, 146, 180)
# y, half-width, front, back, centre z, squareness.
HEAD_ROWS = (
    (1.440, 0.0560, 0.047, 0.056, -0.012, 2.0),
    (1.490, 0.0520, 0.046, 0.054, -0.006, 2.0),
    (1.518, 0.0520, 0.052, 0.054, 0.000, 2.0),
    (1.5275, 0.0500, 0.073, 0.056, 0.002, 2.0),
    (1.537, 0.0530, 0.086, 0.060, 0.002, 2.0),
    (1.553, 0.0600, 0.088, 0.068, 0.002, 2.1),
    (1.563, 0.0630, 0.087, 0.072, 0.001, 2.1),
    (1.571, 0.0650, 0.090, 0.075, 0.001, 2.15),
    (1.580, 0.0668, 0.089, 0.079, 0.000, 2.2),
    (1.594, 0.0690, 0.089, 0.084, -0.001, 2.2),
    (1.606, 0.0705, 0.089, 0.088, -0.002, 2.2),
    (1.622, 0.0720, 0.088, 0.092, -0.004, 2.2),
    (1.640, 0.0735, 0.086, 0.096, -0.006, 2.2),
    (1.658, 0.0750, 0.091, 0.098, -0.007, 2.2),
    (1.680, 0.0760, 0.092, 0.099, -0.008, 2.2),
    (1.706, 0.0740, 0.086, 0.096, -0.009, 2.15),
    (1.730, 0.0640, 0.070, 0.082, -0.010, 2.1),
    (1.748, 0.0420, 0.045, 0.054, -0.011, 2.0),
)


def head_point(theta: float, row: Sequence[float], relief: float = 1.0) -> tuple[float, float, float]:
    y, w, f, b, cz, power = row
    x, z = ring_point(theta, w, f, b, power)
    if z > 0:
        ax = abs(x)
        # Nose: a ridge from between the eyes to the tip, then cut back under it.
        along = min(1.0, max(0.0, (BROWS - 0.006 - y) / (BROWS - NOSE - 0.006)))
        ridge = 0.004 + 0.020 * along**1.3 if NOSE - 0.004 < y < BROWS else 0.0
        z += relief * ridge * math.exp(-((ax / (0.0065 + 0.007 * along)) ** 2))
        # Eye sockets, cheekbones, lips and the hollow under them.
        z -= 0.0075 * bump(ax, 0.031, 0.016) * bump(y, EYES, 0.013)
        z += 0.0035 * bump(ax, 0.040, 0.018) * bump(y, 1.612, 0.016)
        z += 0.0035 * bump(ax, 0.0, 0.020) * bump(y, MOUTH + 0.001, 0.007)
        z -= 0.0030 * bump(ax, 0.0, 0.022) * bump(y, 1.555, 0.006)
    return x, y, cz + z


def face_uv(x: float, y: float) -> UV:
    return 0.5 + 0.5 * x / FACE_HALF, (y - FACE_Y[0]) / (FACE_Y[1] - FACE_Y[0])


def head_part(soft: bool = False) -> Part:
    """The head and neck; `soft`: a narrower jaw and a lower brow and nose."""
    part = Part()
    turns = [math.radians(d) for d in HEAD_TURN]
    turns += [2 * math.pi - t for t in reversed(turns[1:-1])]
    n = len(turns)
    rows = [(y, w * (1 - 0.09 * smooth(1.625, 1.555, y)), *rest) for y, w, *rest in HEAD_ROWS] if soft else HEAD_ROWS
    rings = [[head_point(t, row, 0.80 if soft else 1.0) for t in turns] for row in rows]

    def uv(i: int, k: int) -> UV | None:
        x, y, z = rings[k][i % n]
        # Straight on from the front as far as the temples; the rest plain skin.
        return None if z < 0.012 or y < CHIN - 0.004 else face_uv(x, y)

    part.skin(rings, uv, 0, end=True)
    for side in (1, -1):  # ears
        cx, cy, cz = side * 0.0755, 1.627, -0.010
        rings = []
        for lean, w, h in ((-0.004, 0.012, 0.021), (0.006, 0.0165, 0.0295), (0.0105, 0.014, 0.026)):
            ring = []
            for i in range(8):
                a = 2 * math.pi * i / 8 * side
                ring.append((cx + side * lean, cy + h * math.cos(a), cz - lean * 0.9 + w * math.sin(a)))
            rings.append(ring)
        part.skin(rings, lambda _i, _k: PLAIN_SKIN, 0, end=True)
    return part


# ---------------------------------------------------------------- hair


SKULL = Vector((0.0, 1.665, -0.008))


def hair_part(
    bvh: BVHTree,
    edge: Callable[[float], float],
    thick: Callable[[float, float], float],
    fall: Callable[[float], float] | None = None,
    locks: float = 2.5,
    n: int = 28,
    rows: int = 8,
) -> Part:
    """Hair as a shell over the head: from the crown down to `edge(theta)` (degrees from the crown),
    `thick(theta, t)` metres proud of the skin (t: 0 crown … 1 edge), its edge turned in to the skin.
    `fall(theta)`: how far (m) it hangs below the edge, for long hair; `locks`: how ragged the edge is."""
    part = Part()
    turns = [2 * math.pi * i / n for i in range(n)]
    rings: list[list[tuple[float, float, float]]] = []

    def surface(theta: float, polar: float, proud: float) -> tuple[float, float, float]:
        d = Vector((math.sin(polar) * math.sin(theta), math.cos(polar), math.sin(polar) * math.cos(theta)))
        hit = bvh.ray_cast(SKULL + d * 0.4, -d)[0]
        p = (hit if hit is not None else SKULL + d * 0.08) + d * proud
        return p.x, p.y, p.z

    for r in range(1, rows + 1):
        t = r / rows
        # Locks: every other column stands a little higher and ends a little lower.
        ring = []
        for i, a in enumerate(turns):
            lock = 1 if i % 2 else -1
            ring.append(surface(a, math.radians(edge(a) + locks * lock * t) * t, thick(a, t) * (1 + 0.16 * lock * t)))
        rings.append(ring)
    if fall is not None:
        last = rings[-1]
        for s in (0.33, 0.67, 1.0):
            ring = []
            for a, (x, y, z) in zip(turns, last, strict=True):
                d = fall(a)
                out = 1 + (0.10 * math.sin(math.pi * s) - 0.05 * s) * min(1.0, d / 0.1)
                back = -0.020 * s * min(1.0, d / 0.2) * max(0.0, -math.cos(a))
                ring.append((x * out, y - d * s, z * out + back))
            rings.append(ring)
    # The edge turned in, to the skin or behind the strands.
    ring = []
    for x, y, z in rings[-1]:
        ring.append((x * 0.86, y + 0.006, (z + 0.008) * 0.86 - 0.008))
    rings.append(ring)
    count = len(rings)
    down = list(reversed(rings))  # bottom → top, as the other tubes run
    crown = surface(0.0, 0.0, thick(math.pi / 2, 0.0))
    part.skin(down, lambda i, k: (3 * i / n, 1.4 * (count - 1 - k) / count), 0, end=True, tip=crown)
    return part


def smooth(a: float, b: float, value: float) -> float:
    t = min(1.0, max(0.0, (value - a) / (b - a)))
    return t * t * (3 - 2 * t)


def round_head(front: float, temple: float, side: float, back: float) -> Callable[[float], float]:
    """Where the hair ends, in degrees from the crown, by the angle round the head."""

    def f(theta: float) -> float:
        d = abs(math.degrees(math.atan2(math.sin(theta), math.cos(theta))))  # 0 front … 180 back
        if d < 50:
            return mix(front, temple, smooth(20, 50, d))
        if d < 95:
            return mix(temple, side, smooth(50, 95, d))
        return mix(side, back, smooth(95, 145, d))

    return f


def add_bun(part: Part, centre: tuple[float, float, float], radius: float) -> None:
    n, rows = 12, 7
    cx, cy, cz = centre
    rings = []
    for k in range(1, rows):
        a = math.pi * k / rows
        r = radius * math.sin(a) * (1 + 0.05 * math.sin(5 * a))
        rings.append(
            [
                (
                    cx + r * math.sin(2 * math.pi * i / n),
                    cy - 0.9 * radius * math.cos(a),
                    cz + r * math.cos(2 * math.pi * i / n),
                )
                for i in range(n)
            ]
        )
    part.skin(rings, lambda i, k: (i / n, 0.5 * k / rows), 0, start=True, end=True)


# ---------------------------------------------------------------- hood, skirt, bag


def add_hood(part: Part, trunk: Trunk, mat: int) -> None:
    """A sweatshirt's hood lying on the shoulders: a soft roll round the neck, fullest behind."""
    y, w, f, b, cz = trunk[-1]
    n, m = 18, 7
    rings = []
    for j in range(m + 1):
        a = math.radians(-150 + 260 * j / m)
        ring = []
        for i in range(n):
            t = 2 * math.pi * i / n
            back = 0.5 - 0.5 * math.cos(t)
            r = mix(0.011, 0.030, back**1.5)
            out = r * (0.55 + math.cos(a))
            up = r * math.sin(a) * mix(1.0, 1.15, back)
            x, z = ring_point(t, w + out, f + out, b + out, 2.1)
            ring.append((x, y + up - 0.020 * (1 - back) + 0.006 * back, cz + z))
        rings.append(ring)
    part.skin(rings, lambda i, k: (0.52 + 0.4 * i / n, 0.60 + 0.25 * k / m), mat)


WAIST = 1.035


def skirt(name: str, mats: Sequence):
    """A flared skirt with soft pleats to below the knee, the top tucked into it at the waist."""
    n = 28
    rows = (  # y, half-width, front, back, pleat depth, v
        (0.450, 0.222, 0.222, 0.240, 0.0140, 0.02),
        (0.560, 0.214, 0.200, 0.216, 0.0110, 0.20),
        (0.690, 0.203, 0.172, 0.188, 0.0080, 0.42),
        (0.800, 0.192, 0.146, 0.162, 0.0045, 0.60),
        (0.900, 0.178, 0.124, 0.138, 0.0018, 0.76),
        (1.000, 0.163, 0.119, 0.113, 0.0, 0.90),
        (WAIST, 0.160, 0.118, 0.107, 0.0, 0.97),
        (WAIST, 0.146, 0.101, 0.093, 0.0, 0.98),
    )
    part = Part()
    rings = []
    for y, w, f, b, pleat, _ in rows:
        ring = []
        for i in range(n):
            out = pleat * (1 if i % 2 else -1)
            x, z = ring_point(2 * math.pi * i / n, w + out, f + out, b + out, TRUNK_POWER)
            ring.append((x, y, z))
        rings.append(ring)
    part.skin(rings, lambda i, k: (2 * i / n, rows[k][5]), 0)
    y, w, f, b, _, _ = rows[0]
    inner = [ring_point(2 * math.pi * i / n, w - 0.02, f - 0.02, b - 0.02, 2.15) for i in range(n)]
    # The hem turned in, and the inside as far as anyone sees.
    up = [
        ring_point(2 * math.pi * i / n, rows[2][1] - 0.02, rows[2][2] - 0.02, rows[2][3] - 0.02, 2.15) for i in range(n)
    ]
    part.skin(
        [[(x, rows[2][0], z) for x, z in up], [(x, y + 0.004, z) for x, z in inner], rings[0]],
        lambda i, k: (2 * i / n, (0.4, 0.03, 0.02)[k]),
        0,
    )
    return part.finish(name, mats, (0.0, WAIST, 0.0))


def rounded_box(
    part: Part, centre: tuple[float, float, float], size: tuple[float, float, float], power: float, uv, mat: int
) -> None:
    """A soft box: superellipse sections up its height, pinched at both ends."""
    n = 20
    cx, cy, cz = centre
    w, h, d = size
    rows = (
        (-0.50, 0.80),
        (-0.47, 0.93),
        (-0.38, 1.0),
        (0.0, 1.03),
        (0.30, 1.0),
        (0.42, 0.92),
        (0.49, 0.72),
        (0.51, 0.45),
    )
    rings = []
    for at, s in rows:
        ring = []
        for i in range(n):
            x, z = ring_point(2 * math.pi * i / n, w / 2 * s, d / 2 * s, d / 2 * s, power)
            ring.append((cx + x, cy + h * at, cz + z))
        rings.append(ring)
    part.skin(rings, lambda i, k: uv(i / n, rows[k][0] + 0.5), mat, start=True, end=True)


def backpack(name: str, mats: Sequence, trunk: Trunk):
    """A day pack: the body, a front pocket and two straps over the shoulders. bag.jpg: the right half
    is the back of the pack (seen from behind the person), the left its sides, the strip at the
    bottom the straps."""
    part = Part()
    rounded_box(part, (0.0, 1.195, -0.200), (0.285, 0.430, 0.150), 3.6, lambda u, v: (u, 0.12 + 0.88 * min(1.0, v)), 0)
    rounded_box(part, (0.0, 1.105, -0.283), (0.215, 0.200, 0.050), 3.2, lambda u, v: (u, 0.16 + 0.36 * min(1.0, v)), 0)
    for side in (1, -1):
        # Over the shoulder and down the chest to under the arm, following the trunk.
        path = []
        for y in (1.02, 1.10, 1.19, 1.28, 1.35, 1.40):
            v = trunk_v(y, trunk)
            at, out = trunk_at(trunk, side * math.radians(mix(74, 38, (y - 1.02) / 0.36)), v)
            path.append(at + out * 0.008)
        for turn in (100, 128):
            at, out = trunk_at(trunk, side * math.radians(turn), trunk_v(1.005, trunk))
            path.insert(0, at + out * 0.011)
        path.append(Vector((side * 0.104, 1.462, 0.030)))
        path.append(Vector((side * 0.098, 1.482, -0.030)))
        path.append(Vector((side * 0.092, 1.440, -0.105)))
        path.append(Vector((side * 0.090, 1.360, -0.140)))
        grid = []
        for i, p in enumerate(path):
            a, b = path[max(0, i - 1)], path[min(len(path) - 1, i + 1)]
            along = (b - a).normalized()
            out = Vector((p.x * 0.4, 0.3 if p.y > 1.42 else 0.0, p.z + 0.02)).normalized()
            across = along.cross(out).normalized() * 0.024
            lift = out * 0.007
            grid.append(
                [
                    part.bm.verts.new(q)
                    for q in (p - across, p - across * 0.9 + lift, p + across * 0.9 + lift, p + across)
                ]
            )
        for i in range(len(grid) - 1):
            for j in range(3):
                quad = (grid[i][j], grid[i][j + 1], grid[i + 1][j + 1], grid[i + 1][j])
                uvs = (
                    (0.09 * i, 0.03 * j),
                    (0.09 * i, 0.03 * (j + 1)),
                    (0.09 * (i + 1), 0.03 * (j + 1)),
                    (0.09 * (i + 1), 0.03 * j),
                )
                part.face(quad[::-1], uvs[::-1], 0)
    bmesh.ops.recalc_face_normals(part.bm, faces=part.bm.faces)
    return part.finish(name, mats)
