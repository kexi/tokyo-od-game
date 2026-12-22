"""A clothed body as one mesh, bent by its joints: the seamless people of TOKYO OPEN DRIVE.

figure.py gives the measures (joints, sections of the trunk and limbs) and the head, hair and bags;
this module joins the trunk to the sleeves and the seat to the trouser legs in one skin each, so a
shoulder, an elbow, a hip or a knee has no edge that could open.

Every vertex says how it is bent: a joint and how far (0…1) it follows that joint's lower part. The game
turns a vertex about the joint by that share of the joint's own turn (src/world/body.ts), so a sleeve
curves round the elbow at its full thickness. Why not two bones with weights, as glTF skins do: a straight
mix of two placements thins the limb at a bend, and at the 110° of a cyclist's knee it all but
closes. A joint and a share need two numbers, and they travel as the second UV map ("Joint": u the
joint's number, v the share), which glTF, Draco and the engine already carry.
"""

import math
from collections.abc import Callable, Sequence

import bmesh
import bpy
import figure as fig
from mathutils import Vector

# Joint numbers, right then left as the game keeps its limbs. ankles: the shoe's turn.
SHOULDER, ELBOW, HIP, KNEE, ANKLE = 0, 2, 4, 6, 8
ANKLE_AT = (0.085, -0.004)  # y, z of the ankle's pivot

ELBOW_BEND = 0.060  # half the length of sleeve that curves round the elbow
KNEE_BEND = 0.080
N = 32  # round the trunk
M = 16  # round a sleeve: the armhole's edge, 4 + 4 + 4 + 4
SEAT = 24  # round the seat of the trousers
LEG = 16  # half the seat and the three points between the legs


def joint_of(base: int, side: int) -> int:
    return base + (1 if side > 0 else 0)


def spline(rows: Sequence[Sequence[float]], at: float) -> list[float]:
    """The row at `at` (the first number, rising) with smooth values between the given ones."""
    if at <= rows[0][0]:
        return [at, *rows[0][1:]]
    if at >= rows[-1][0]:
        return [at, *rows[-1][1:]]
    k = next(i for i, r in enumerate(rows) if r[0] >= at)
    a, b = rows[k - 1], rows[k]
    p, q = rows[max(0, k - 2)], rows[min(len(rows) - 1, k + 1)]
    h = b[0] - a[0]
    t = (at - a[0]) / h
    out = [at]
    for i in range(1, len(a)):
        m0 = (b[i] - p[i]) / (b[0] - p[0]) * h
        m1 = (q[i] - a[i]) / (q[0] - a[0]) * h
        t2, t3 = t * t, t * t * t
        out.append((2 * t3 - 3 * t2 + 1) * a[i] + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * b[i] + (t3 - t2) * m1)
    return out


class Body(fig.Part):
    """A Part whose vertices know their joint."""

    def __init__(self) -> None:
        super().__init__()
        self.joint = self.bm.verts.layers.int.new("joint")
        self.share = self.bm.verts.layers.float.new("share")

    def bind(self, vert, joint: int, share: float) -> None:
        vert[self.joint] = joint
        vert[self.share] = share

    def bind_new(self, before: set, joint: int, share: float | Callable[[Vector], float]) -> None:
        """Everything built since `before` (a set of the vertices then) follows one joint."""
        for v in self.bm.verts:
            if v not in before:
                self.bind(v, joint, share(v.co) if callable(share) else share)

    def quad(self, verts: Sequence, uvs: Sequence[fig.UV], mat: int, flip: bool = False) -> None:
        if flip:
            verts, uvs = verts[::-1], uvs[::-1]
        self.face(verts, uvs, mat)

    def soften(self, verts: Sequence, times: int, factor: float = 0.5) -> None:
        for _ in range(times):
            bmesh.ops.smooth_vert(
                self.bm, verts=list(verts), factor=factor, use_axis_x=True, use_axis_y=True, use_axis_z=True
            )

    def finish(self, name: str, mats: Sequence, origin=(0.0, 0.0, 0.0)):
        bend = self.bm.loops.layers.uv.new("Joint")
        for f in self.bm.faces:
            for loop in f.loops:
                # glTF turns v over.
                loop[bend].uv = (loop.vert[self.joint], 1.0 - loop.vert[self.share])
        return super().finish(name, mats, origin)


# ---------------------------------------------------------------- trunk and sleeves

ARMHOLE = (1.272, 1.312, 1.352, 1.392, 1.429)  # heights of its rows, armpit to shoulder
SLEEVE_TOP = 4  # rings between the armhole and the level one under the arm


def narrowed(y: float, w: float) -> float:
    """The chest between the arms: a trunk's sections include the shoulders, which are the sleeves' here."""
    return w - 0.030 * fig.smooth(1.06, 1.26, y) * (1 - fig.smooth(1.425, 1.476, y))


def narrow(trunk: fig.Trunk) -> fig.Trunk:
    """A trunk as it is worn here, for what lies on it (a bag's straps, a vest)."""
    return [(y, narrowed(y, w), *rest) for y, w, *rest in trunk]


def trunk_heights(trunk: fig.Trunk) -> list[float]:
    low = [row[0] for row in trunk if row[0] < 1.255]
    ys = [low[0]]
    for a, b in zip(low, low[1:], strict=False):
        steps = max(1, round((b - a) / 0.055))
        ys += [a + (b - a) * (i + 1) / steps for i in range(steps)]
    return [*ys, *ARMHOLE, *(row[0] for row in trunk if row[0] > 1.44)]


def add_shell(body: Body, trunk: fig.Trunk, mat: int) -> dict[int, list]:
    """The trunk with a hole for each arm; the holes' edges by side, from the top round by the front."""
    ys = trunk_heights(trunk)
    rows = []
    for y in ys:
        _, w, f, b, cz = spline(trunk, y)
        rows.append((y, narrowed(y, w), f, b, cz))
    grid = [[body.bm.verts.new(p) for p in fig.trunk_ring(row, N)] for row in rows]
    first, last = ys.index(ARMHOLE[0]), ys.index(ARMHOLE[-1])
    quarter = N // 4
    for k in range(len(rows) - 1):
        for i in range(N):
            j = (i + 1) % N
            is_side = i in range(quarter - 2, quarter + 2) or i in range(3 * quarter - 2, 3 * quarter + 2)
            if is_side and first <= k < last:
                continue
            # The front's middle at u = 0.25, the picture's edge at the right side.
            u = ((i - 3 * quarter) % N) / N
            v0, v1 = (fig.trunk_v(ys[m], trunk) for m in (k, k + 1))
            body.quad(
                (grid[k][i], grid[k][j], grid[k + 1][j], grid[k + 1][i]),
                ((u, v0), (u + 1 / N, v0), (u + 1 / N, v1), (u, v1)),
                mat,
            )
    # The hem turned in, so nobody sees into the garment from below; a hem that covers the seat gives
    # with the thighs.
    y, w, f, b, cz = rows[0]
    inner = [body.bm.verts.new(p) for p in fig.trunk_ring((y + 0.02, w - 0.03, f - 0.03, b - 0.03, cz), N)]
    for i in range(N):
        j = (i + 1) % N
        u = i / N
        body.quad(
            (inner[i], inner[j], grid[0][j], grid[0][i]),
            ((u, 0.14), (u + 1 / N, 0.14)) + ((u + 1 / N, 0.13), (u, 0.13)),
            mat,
        )
    for vert in (*(v for ring in grid for v in ring), *inner):
        x, height, _ = vert.co
        give = 0.45 * fig.smooth(0.955, 0.800, height) * fig.smooth(0.0, 0.10, abs(x))
        body.bind(vert, joint_of(HIP, 1 if x > 0 else -1), give)

    def edge(side: int) -> list:
        def at(row: int, column: int):
            return grid[row][column if side > 0 else (N - column) % N]

        q = quarter
        loop = [at(last, q - c) for c in range(3)]
        loop += [at(last - k, q - 2) for k in range(1, 5)]
        loop += [at(first, q - 2 + c) for c in range(1, 5)]
        loop += [at(first + k, q + 2) for k in range(1, 5)]
        return [*loop, at(last, q + 1)]

    return {side: edge(side) for side in (1, -1)}


# From the armpit: how far the shoulder's outside is as the sleeve turns down, degrees and metres.
CROWN = ((20.0, 0.160), (42.0, 0.1415), (66.0, 0.1085), (90.0, 0.0890))

Rows = Sequence[tuple[float, float, float, float]]  # drop below the shoulder, rx, rz, centre z
SLEEVE_ROWS: Rows = (
    (0.128, 0.0490, 0.0545, -0.005),
    (0.160, 0.0475, 0.0520, -0.004),
    (0.205, 0.0450, 0.0480, -0.003),
    (0.270, 0.0425, 0.0455, -0.002),
    (0.330, 0.0428, 0.0470, 0.001),
    (0.410, 0.0375, 0.0420, 0.002),
    (0.485, 0.0325, 0.0370, 0.002),
)
SLEEVE_RINGS = (0.160, 0.190, 0.215, 0.235, 0.253, 0.270, 0.287, 0.305, 0.325, 0.355, 0.400, 0.445, 0.485)


def arm_share(side: int, drop: float) -> tuple[int, float]:
    """The joint and share of a sleeve's ring `drop` below the shoulder."""
    if drop < 0.20:
        return joint_of(SHOULDER, side), 1.0
    return joint_of(ELBOW, side), fig.smooth(-ELBOW_BEND, ELBOW_BEND, drop - fig.ELBOW_DROP)


def sleeve_ring(side: int, drop: float, rx: float, rz: float, cz: float) -> list[tuple[float, float, float]]:
    """From the outside round by the front, as the armhole's edge runs."""
    x, y = side * fig.SHOULDER[0], fig.SHOULDER[1] - drop
    turn = [2 * math.pi * j / M for j in range(M)]
    return [(x + side * rx * math.cos(a), y, cz + rz * math.sin(a)) for a in turn]


def loft(body: Body, rings: list[list], uvs: list[Callable[[int], fig.UV]], mat: int, flip: bool) -> None:
    n = len(rings[0])
    for k in range(len(rings) - 1):
        for j in range(n):
            i = (j + 1) % n
            quad = (rings[k][j], rings[k][i], rings[k + 1][i], rings[k + 1][j])
            body.quad(quad, (uvs[k](j), uvs[k](j + 1), uvs[k + 1](j + 1), uvs[k + 1](j)), mat, flip)


def add_sleeve(body: Body, hole: list, side: int, mat: int, thick: float, cuff: float, end: float) -> list:
    """The sleeve out of the armhole and down to its cuff, `end` below the shoulder; the rings of the
    shoulder, which are softened with the chest round them afterwards."""
    crown = []
    for degrees, reach in CROWN:
        a = math.radians(degrees)
        level = degrees / 90
        # The armpit, let down a little ring by ring so that the inner side has a length of its own.
        px, py = 0.143 - 0.010 * level, ARMHOLE[0] - 0.016 * level
        out = reach * (1 + 0.5 * (thick - 1))
        ring = []
        for j in range(M):
            t = 2 * math.pi * j / M
            d = out * (0.5 + 0.5 * math.cos(t))
            z = -0.006 + thick * fig.mix(0.060, 0.0545, level) * math.sin(t)
            ring.append(body.bm.verts.new((side * (px + math.sin(a) * d), py + math.cos(a) * d, z)))
        crown.append(ring)
    rings = [hole, *crown]
    lengths = [-0.02, 0.0, 0.03, 0.07, 0.128]
    for drop in (*(d for d in SLEEVE_RINGS if d < end - 0.015), end):
        _, rx, rz, cz = spline(SLEEVE_ROWS, drop)
        w = thick * (cuff if drop == end else 1.0)
        rings.append([body.bm.verts.new(p) for p in sleeve_ring(side, drop, rx * w, rz * w, cz)])
        lengths.append(drop)
        for v in rings[-1]:
            body.bind(v, *arm_share(side, drop))
    # The cuff turned in.
    _, rx, rz, cz = spline(SLEEVE_ROWS, end)
    rings.append([body.bm.verts.new(p) for p in sleeve_ring(side, end - 0.006, rx * 0.80, rz * 0.80, cz)])
    lengths.append(end)
    for v in rings[-1]:
        body.bind(v, *arm_share(side, end))
    uvs = [
        (lambda j, d=d: ((j / M + 0.25) if side > 0 else (0.25 - j / M), min(0.09, fig.sleeve_v(d, fig.SLEEVE))))
        for d in lengths
    ]
    loft(body, rings, uvs, mat, flip=side < 0)
    for ring in crown:
        for v in ring:
            body.bind(v, joint_of(SHOULDER, side), 1.0)
    return crown


def settle(body: Body, crown: list, hole: list, side: int) -> None:
    """How far the shoulder's skin follows the arm: 0 on the chest, 1 on the sleeve, evenly between."""
    near = set(hole)
    for _ in range(2):
        near |= {e.other_vert(v) for v in near for e in v.link_edges}
    level = set(crown[-1])
    free = [v for v in (near | {v for ring in crown[:-1] for v in ring}) if v not in level]
    free = [v for v in free if v.co.x * side > 0.02 and v.co.y > ARMHOLE[0] - 0.075]
    inside = {v for ring in crown for v in ring}
    share = {v: (1.0 if v in inside else 0.0) for v in free}
    for v in free:
        for e in v.link_edges:
            o = e.other_vert(v)
            share.setdefault(o, 1.0 if o in inside or o[body.joint] in (0, 1, 2, 3) and o[body.share] > 0 else 0.0)
    for _ in range(80):
        for v in free:
            links = [e.other_vert(v) for e in v.link_edges]
            share[v] = sum(share[o] for o in links) / len(links)
    for v in free:
        # Under the arm the chest stays: followed evenly, a raised arm would pull a fold of it out.
        under = fig.smooth(1.40, 1.29, v.co.y)
        body.bind(v, joint_of(SHOULDER, side), share[v] ** (1 + 1.6 * under))


def add_upper(
    body: Body, trunk: fig.Trunk, mat: int = 0, thick: float = 1.0, cuff: float = 1.0, end: float = fig.SLEEVE
) -> None:
    holes = add_shell(body, trunk, mat)
    crowns = {side: add_sleeve(body, holes[side], side, mat, thick, cuff, end) for side in (1, -1)}
    for side in (1, -1):
        soft = set(holes[side]) | {v for ring in crowns[side] for v in ring}
        soft |= {e.other_vert(v) for v in holes[side] for e in v.link_edges}
        body.soften(soft, 2, 0.45)
        settle(body, crowns[side], holes[side], side)


# ---------------------------------------------------------------- hands


def hand_mesh(faces: int = 300) -> tuple[list[Vector], list[tuple[int, ...]]]:
    """figure.py's left hand, its palm, fingers and thumb run together into one skin: middle of the
    wrist at the origin."""
    part = fig.Part()
    fig.add_hand(part, 1, 0.0, 0.0, 0, fig.PLAIN_SKIN, solid=True)
    ob = part.finish("hand", [])
    for kind, settings in (
        ("REMESH", {"mode": "VOXEL", "voxel_size": 0.0028}),
        ("SMOOTH", {"factor": 0.5, "iterations": 4}),
        ("DECIMATE", {}),
    ):
        m = ob.modifiers.new(kind, kind)
        for key, value in settings.items():
            setattr(m, key, value)
    graph = bpy.context.evaluated_depsgraph_get()
    ob.modifiers["DECIMATE"].show_viewport = False
    count = len(ob.evaluated_get(graph).data.polygons) * 2
    ob.modifiers["DECIMATE"].show_viewport = True
    ob.modifiers["DECIMATE"].ratio = faces / max(1, count)
    graph.update()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(graph))
    # Thinned that far, two fingers' skins may share a triangle: once is enough.
    faces_of = {frozenset(p.vertices): tuple(p.vertices) for p in me.polygons}
    out = [v.co.copy() for v in me.vertices], list(faces_of.values())
    bpy.data.objects.remove(ob)
    bpy.data.meshes.remove(me)
    return out


_hand: tuple[list[Vector], list[tuple[int, ...]]] | None = None


def add_hand(body: Body, side: int, mat: int, uv: fig.UV = fig.PLAIN_SKIN) -> None:
    global _hand
    _hand = _hand or hand_mesh()
    at = Vector((side * fig.SHOULDER[0], fig.SHOULDER[1] - fig.SLEEVE, 0.0))
    points, faces = _hand
    verts = [body.bm.verts.new(at + Vector((side * p.x, p.y, p.z))) for p in points]
    for v in verts:
        body.bind(v, joint_of(ELBOW, side), 1.0)
    for f in faces:
        ring = [verts[i] for i in f]
        body.face(ring if side > 0 else ring[::-1], [uv] * len(f), mat)


def tube(
    body: Body, rings: list[list[tuple[float, float, float]]], uvs: list[Callable[[int], fig.UV]], mat: int, side: int
) -> list[list]:
    """A sleeve's or a boot's run of rings, from the top down, as new skin."""
    made = [[body.bm.verts.new(p) for p in ring] for ring in rings]
    loft(body, made, uvs, mat, flip=side < 0)
    return made


def add_bare_arm(body: Body, side: int, mat: int, top: float = 0.100) -> None:
    """The arm out of a short sleeve, from inside it to the wrist."""
    rows = (
        (0.100, 0.0390, 0.0440, -0.004),
        (0.190, 0.0385, 0.0425, -0.003),
        (0.245, 0.0370, 0.0395, -0.002),
        (0.270, 0.0365, 0.0390, -0.001),
        (0.320, 0.0385, 0.0425, 0.001),
        (0.380, 0.0355, 0.0400, 0.002),
        (0.460, 0.0270, 0.0320, 0.002),
        (0.508, 0.0215, 0.0275, 0.002),
    )
    drops = [top, 0.150, *(d for d in SLEEVE_RINGS if d > 0.18), 0.508]
    rings = [sleeve_ring(side, d, *spline(rows, d)[1:]) for d in drops]
    made = tube(body, rings, [lambda _j: fig.PLAIN_SKIN] * len(rings), mat, side)
    for ring, drop in zip(made, drops, strict=True):
        for v in ring:
            body.bind(v, *arm_share(side, drop))


def add_gauntlet(body: Body, side: int, mat: int, uv: fig.UV, thick: float) -> None:
    """A riding glove's flared cuff over the sleeve's end."""
    flare = ((0.435, 0.0400, 0.0450), (0.431, 0.0470, 0.0520), (0.485, 0.0400, 0.0450), (0.529, 0.0270, 0.0345))
    rings = [sleeve_ring(side, d, rx * thick, rz * thick, 0.002) for d, rx, rz in flare]
    for ring in tube(body, rings, [lambda _j: uv] * len(rings), mat, side):
        for v in ring:
            body.bind(v, joint_of(ELBOW, side), 1.0)


# ---------------------------------------------------------------- seat and legs

SEAT_ROWS = (  # y, half-width, front, back, centre z
    (0.822, 0.1700, 0.090, 0.108, -0.002),
    (0.860, 0.1675, 0.093, 0.110, -0.002),
    (0.900, 0.1600, 0.092, 0.106, 0.000),
    (0.940, 0.1500, 0.091, 0.098, 0.001),
    (0.985, 0.1400, 0.090, 0.090, 0.002),
)
LEG_ROWS: Rows = (  # drop below the hip, rx, rz, centre z
    (0.100, 0.0800, 0.0935, -0.004),
    (0.180, 0.0755, 0.0850, 0.002),
    (0.300, 0.0665, 0.0715, 0.007),
    (0.385, 0.0610, 0.0640, 0.011),
    (0.420, 0.0605, 0.0640, 0.012),
    (0.470, 0.0590, 0.0640, 0.008),
    (0.510, 0.0580, 0.0640, 0.002),
    (0.620, 0.0550, 0.0600, -0.004),
    (0.730, 0.0530, 0.0590, -0.004),
    (0.800, 0.0540, 0.0640, 0.002),
)
SLIM_ROWS: Rows = (
    (0.100, 0.0770, 0.0880, -0.004),
    (0.180, 0.0690, 0.0770, 0.002),
    (0.300, 0.0595, 0.0640, 0.007),
    (0.385, 0.0545, 0.0575, 0.011),
    (0.420, 0.0540, 0.0580, 0.012),
    (0.470, 0.0510, 0.0580, 0.004),
    (0.510, 0.0500, 0.0575, -0.001),
    (0.620, 0.0440, 0.0490, -0.006),
    (0.730, 0.0355, 0.0400, -0.007),
    (0.772, 0.0420, 0.0570, -0.002),
)
LEG_RINGS = (
    0.100,
    0.135,
    0.180,
    0.235,
    0.290,
    0.330,
    0.360,
    0.385,
    0.405,
    0.425,
    0.447,
    0.475,
    0.510,
    0.560,
    0.620,
    0.690,
    0.745,
)


def leg_share(side: int, drop: float, x: float) -> tuple[int, float]:
    """The joint and share of the trousers `drop` below the hip, `x` from the middle."""
    if drop > 0.26:
        return joint_of(KNEE, side), fig.smooth(-KNEE_BEND, KNEE_BEND, drop - fig.KNEE_DROP)
    # Nothing at the waistband, all of it a hand below the hip; the crotch stays with the seat.
    inner = fig.smooth(0.0, 0.055, abs(x))
    return joint_of(HIP, side), fig.smooth(-0.095, 0.125, drop) * fig.mix(inner, 1.0, fig.smooth(0.08, 0.15, drop))


def leg_turn(j: int) -> float:
    """Where point j of a leg's ring is, from the front round by the outside: 13 of the seat's half,
    then three between the legs."""
    return math.radians(-30 + 20 * j if j <= 12 else 210 + 30 * (j - 12))


def add_legs(body: Body, mat: int = 0, rows: Rows = LEG_ROWS, full: float = 0.0, waist: float = 0.985) -> None:
    """The seat and both legs in one; `full` (m) fuller at the hips, for a top so short that they show."""
    seat = [row for row in SEAT_ROWS if row[0] < waist - 0.01]
    seat.append(tuple(spline(SEAT_ROWS, waist)))
    grid = []
    for y, w, f, b, cz in seat:
        ring = []
        for x, _, z in fig.trunk_ring((y, w, f, b, cz), SEAT, full):
            # The buttocks, either side of the middle.
            back = 0.010 * fig.bump(abs(x), 0.070, 0.045) * fig.bump(y, 0.850, 0.050) if z < 0 else 0.0
            ring.append(body.bm.verts.new((x, y, z - back)))
        grid.append(ring)

    def seat_v(y: float) -> float:
        return 0.88 + 0.10 * (y - fig.HIP[1]) / 0.125

    for k in range(len(seat) - 1):
        for i in range(SEAT):
            j = (i + 1) % SEAT
            u, v0, v1 = i / SEAT + 0.25, seat_v(seat[k][0]), seat_v(seat[k + 1][0])
            quad = (grid[k][i], grid[k][j], grid[k + 1][j], grid[k + 1][i])
            body.quad(quad, ((u, v0), (u + 1 / SEAT, v0), (u + 1 / SEAT, v1), (u, v1)), mat)
    crotch = [body.bm.verts.new(p) for p in ((0.0, 0.786, -0.056), (0.0, 0.772, -0.004), (0.0, 0.788, 0.048))]
    for side in (1, -1):
        turn = 0.25 if side < 0 else 0.75
        top = [grid[0][i if side > 0 else (SEAT - i) % SEAT] for i in range(13)] + crotch
        rings, drops = [top], [0.045]
        hem = rows[-1][0]
        for drop in (*(d for d in LEG_RINGS if d < hem - 0.015), hem):
            _, rx, rz, cz = spline(rows, drop)
            x = side * (fig.HIP[0] - 0.008 * (1 - fig.smooth(0.10, 0.25, drop)))
            ring = []
            for j in range(LEG):
                px, pz = fig.ring_point(leg_turn(j), rx, rz, rz)
                ring.append(body.bm.verts.new((x + side * px, fig.HIP[1] - drop, cz + pz)))
            rings.append(ring)
            drops.append(drop)
        _, rx, rz, cz = spline(rows, hem)
        inner = [fig.ring_point(leg_turn(j), rx - 0.009, rz - 0.010, rz - 0.010) for j in range(LEG)]
        y = fig.HIP[1] - hem + 0.008
        rings.append([body.bm.verts.new((side * (fig.HIP[0] + px), y, cz + pz)) for px, pz in inner])
        drops.append(hem)

        def uv(drop: float, turn: float = turn, side: int = side) -> Callable[[int], fig.UV]:
            def at(k: int) -> fig.UV:
                around = (leg_turn(k) if k < LEG else leg_turn(0) + 2 * math.pi) / (2 * math.pi)
                return side * around + turn, fig.leg_v(drop)

            return at

        loft(body, rings, [uv(d) for d in drops], mat, flip=side > 0)
        for ring, drop in zip(rings[1:], drops[1:], strict=True):
            for v in ring:
                body.bind(v, *leg_share(side, drop, v.co.x))
        body.soften((*top[1:12], *rings[1]), 2, 0.4)
    body.soften(crotch, 1, 0.4)
    for v in (*(v for ring in grid for v in ring), *crotch):
        body.bind(v, *leg_share(1 if v.co.x > 0 else -1, fig.HIP[1] - v.co.y, v.co.x))


def add_shoe(body: Body, side: int, mat: int, low: bool = False) -> None:
    before = set(body.bm.verts)
    fig.add_shoe(body, side * fig.HIP[0], mat, low)
    # Its collar gives between the leg and the foot.
    body.bind_new(before, joint_of(ANKLE, side), lambda p: 1.0 - 0.6 * fig.smooth(0.060, 0.088, p.y))


# Breeches in a long boot: they end inside it, a hand below the knee.
BREECHES_ROWS: Rows = (*LEG_ROWS[:5], (0.470, 0.0560, 0.0610, 0.008), (0.510, 0.0500, 0.0560, 0.003))
BOOT_ROWS = (  # drop below the knee, rx, rz, centre z
    (0.038, 0.0520, 0.0600, 0.006),
    (0.036, 0.0590, 0.0670, 0.006),
    (0.060, 0.0580, 0.0660, 0.004),
    (0.095, 0.0570, 0.0650, 0.000),
    (0.130, 0.0560, 0.0640, -0.004),
    (0.220, 0.0460, 0.0530, -0.008),
    (0.300, 0.0380, 0.0440, -0.010),
    (0.330, 0.0375, 0.0450, -0.009),
    (0.352, 0.0385, 0.0480, -0.006),
)


def add_boot(body: Body, side: int, mat: int) -> None:
    """A long riding boot: v of the boot's picture 0.30 at the ankle to 1 at its top, the foot below."""
    x, y = side * fig.HIP[0], fig.HIP[1] - fig.KNEE_DROP
    rings = [
        [(side * px, py, pz) for px, py, pz in fig.limb_ring(side * x, y - d, z, rx, rz, LEG)]
        for d, rx, rz, z in BOOT_ROWS
    ]
    uvs = [(lambda j, d=d: (side * j / LEG, fig.mix(0.30, 1.0, (0.352 - d) / 0.316))) for d, *_ in BOOT_ROWS]
    made = [[body.bm.verts.new(p) for p in ring] for ring in rings]
    loft(body, made, uvs, mat, flip=side > 0)
    for ring, (drop, *_) in zip(made, BOOT_ROWS, strict=True):
        for v in ring:
            joint, share = leg_share(side, fig.KNEE_DROP + drop, v.co.x)
            body.bind(v, joint, share)
    before = set(body.bm.faces)
    add_shoe(body, side, mat)
    for f in body.bm.faces:
        if f not in before:
            for loop in f.loops:
                loop[body.uv].uv.y *= 0.30
