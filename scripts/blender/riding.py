"""A seamless rider: body.py's people, bent once and for all to sit on a vehicle.

The web game bends the skin of its walkers as they move (src/world/body.ts). A rider hardly moves, so the
same bend is done here and the result exported as a plain mesh: a vertex is turned about its joint by its
share of the joint's own turn. The spine leans too, from the hips to between the shoulders, so that a
back is round. Hands and feet are told where they are; the elbows and knees follow (two_bone).

    rest: figure.py's standing person, feet at the origin → the bike's coordinates
"""

import math
from collections.abc import Sequence
from dataclasses import dataclass, field

import body as skin
import bpy
import figure as fig
from mathutils import Matrix, Quaternion, Vector

WAIST, CHEST = 0.93, 1.30  # y between which the back bends
WRIST_DROP = fig.SLEEVE  # below the shoulder
ANKLE = Vector((0.0, skin.ANKLE_AT[0], skin.ANKLE_AT[1]))
DOWN = Vector((0, -1, 0))


def rest_joint(joint: int) -> Vector:
    side = 1 if joint % 2 else -1
    base = joint - joint % 2
    if base == skin.SHOULDER:
        return Vector((side * fig.SHOULDER[0], fig.SHOULDER[1], 0.0))
    if base == skin.ELBOW:
        return Vector((side * fig.SHOULDER[0], fig.SHOULDER[1] - fig.ELBOW_DROP, 0.0))
    if base == skin.HIP:
        return Vector((side * fig.HIP[0], fig.HIP[1], 0.0))
    if base == skin.KNEE:
        return Vector((side * fig.HIP[0], fig.HIP[1] - fig.KNEE_DROP, fig.KNEE_Z))
    return Vector((side * fig.HIP[0], ANKLE.y, ANKLE.z))


def two_bone(root: Vector, target: Vector, a: float, b: float, pole: Vector) -> Vector:
    """The middle joint of two bones of length a and b from root to target, bent toward `pole`."""
    way = target - root
    d = min(way.length, a + b - 1e-4)
    way.normalize()
    out = (pole - way * pole.dot(way)).normalized()
    along = (a * a + d * d - b * b) / (2 * d)
    return root + way * along + out * math.sqrt(max(0.0, a * a - along * along))


def aim(down: Vector, ahead: Vector) -> Quaternion:
    """The turn that takes a limb hanging down and facing +Z to point along `down` and face `ahead`."""
    y = -down.normalized()
    z = (ahead - y * ahead.dot(y)).normalized()
    return Matrix((y.cross(z), y, z)).transposed().to_quaternion()


@dataclass
class Seat:
    """Where a rider is: hips' middle, lean of the pelvis and of the chest (radians, forward), and by
    side (+1 left) the wrists, the ankles, the way the elbows and knees point, the soles' pitch."""

    hips: Vector
    pelvis: float
    chest: float
    wrist: dict[int, Vector]
    ankle: dict[int, Vector]
    elbow: dict[int, Vector]
    knee: dict[int, Vector]
    head: float = 0.0  # pitch of the face, + = looking down
    sole: float = 0.0  # + = toes down
    toe_out: float = 0.0
    turns: dict[int, Quaternion] = field(default_factory=dict)  # each joint's turn, before the spine's
    places: dict[int, Vector] = field(default_factory=dict)

    def __post_init__(self) -> None:
        for side in (1, -1):
            self._arm(side)
            self._leg(side)

    # ------------------------------------------------ the spine

    def lean(self, y: float) -> float:
        return self.pelvis + (self.chest - self.pelvis) * fig.smooth(WAIST, CHEST, y)

    def spine(self, y: float) -> tuple[Vector, Matrix]:
        """Where the height y of the standing trunk's middle line comes to lie, and how it is turned."""
        at = Vector(self.hips)
        steps = 24
        size = (y - fig.HIP[1]) / steps
        for i in range(steps):
            a = self.lean(fig.HIP[1] + size * (i + 0.5))
            at += Vector((0, math.cos(a), math.sin(a))) * size
        return at, Matrix.Rotation(self.lean(y), 3, "X")

    def place(self, p: Vector, y: float) -> Vector:
        at, turn = self.spine(y)
        return at + turn @ (p - Vector((0, y, 0)))

    def unplace(self, p: Vector, y: float) -> Vector:
        at, turn = self.spine(y)
        return turn.transposed() @ (p - at) + Vector((0, y, 0))

    # ------------------------------------------------ the limbs, solved in the trunk's own frame

    def _arm(self, side: int) -> None:
        y = fig.SHOULDER[1]
        s, e = skin.joint_of(skin.SHOULDER, side), skin.joint_of(skin.ELBOW, side)
        _, turn = self.spine(y)
        target = self.unplace(self.wrist[side], y)
        root = rest_joint(s)
        lower = WRIST_DROP - fig.ELBOW_DROP
        elbow = two_bone(root, target, fig.ELBOW_DROP, lower, turn.transposed() @ self.elbow[side])
        up, low = elbow - root, target - elbow
        self.turns[s], self.places[s] = aim(up, low), root
        self.turns[e], self.places[e] = aim(low, -up), elbow

    def _leg(self, side: int) -> None:
        y = fig.HIP[1]
        h, k, a = (skin.joint_of(j, side) for j in (skin.HIP, skin.KNEE, skin.ANKLE))
        _, turn = self.spine(y)
        back = turn.transposed()
        target = self.unplace(self.ankle[side], y)
        root = rest_joint(h)
        knee = two_bone(root, target, fig.KNEE_DROP, fig.HIP[1] - fig.KNEE_DROP - ANKLE.y, back @ self.knee[side])
        up, low = knee - root, target - knee
        self.turns[h], self.places[h] = aim(up, -low), root
        self.turns[k], self.places[k] = aim(low, up), knee
        foot = Matrix.Rotation(side * self.toe_out, 3, "Y") @ Matrix.Rotation(self.sole, 3, "X")
        self.turns[a], self.places[a] = (back @ foot).to_quaternion(), target

    def bend(self, p: Vector, joint: int, share: float) -> Vector:
        above = {skin.ELBOW: skin.SHOULDER, skin.KNEE: skin.HIP, skin.ANKLE: skin.KNEE}.get(joint - joint % 2)
        upper = Quaternion() if above is None else self.turns[above + joint % 2]
        lower = self.turns[joint].copy()
        if upper.dot(lower) < 0:
            lower.negate()
        turn = upper.slerp(lower, share)
        moved = self.places[joint] + turn @ (p - rest_joint(joint))
        base = joint - joint % 2
        root = fig.SHOULDER[1] if base <= skin.ELBOW else fig.HIP[1]
        height = root if base in (skin.ELBOW, skin.KNEE, skin.ANKLE) else fig.mix(p.y, root, share)
        return self.place(moved, max(fig.HIP[1], height))

    def pose(self, body: skin.Body) -> None:
        """Bends everything built so far; what is added afterwards is in the bike's coordinates."""
        for v in body.bm.verts:
            v.co = self.bend(v.co.copy(), v[body.joint], v[body.share])

    def pose_head(self, ob, neck: float = 1.50) -> None:
        """Puts a standing person's head (or helmet) on the neck."""
        at = self.place(Vector((0, neck, -0.012)), neck)
        turn = Matrix.Rotation(self.head, 4, "X")
        ob.data.transform(Matrix.Translation(at) @ turn @ Matrix.Translation(Vector((0, -neck, 0.012))))


def finish(body: skin.Body, name: str, mats: Sequence):
    """The posed skin as an object, without the joints' map: nothing bends it any more."""
    return fig.Part.finish(body, name, mats)


# ---------------------------------------------------------------- hands on the grips

_fists: dict[int, tuple[list[Vector], list[tuple[int, ...]]]] = {}


def add_fist(body: skin.Body, side: int, grip: Vector, wrist: Vector, mat: int, uv: fig.UV, faces: int = 420) -> None:
    """A gloved hand closed round a handlebar's grip (its middle, axis X) out of a sleeve ending at `wrist`:
    fingers over it and under it, two of them out on the lever, the thumb below."""
    part = fig.Part()
    g, w = Vector(grip), Vector(wrist)

    def limb(points: Sequence, radii: Sequence[float], n: int = 10) -> None:
        pts = [Vector(p) for p in points]
        rings, across = [], None
        for i, p in enumerate(pts):
            way = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
            across = (Vector((1, 0, 0)) if across is None else across).copy()
            across = (across - way * across.dot(way)).normalized()
            up = way.cross(across)
            rings.append(
                [
                    p + radii[i] * (across * math.cos(2 * math.pi * k / n) + up * math.sin(2 * math.pi * k / n))
                    for k in range(n)
                ]
            )
        part.skin(rings, lambda i, k: uv, 0, start=True, end=True)

    knuckles = g + Vector((0, 0.030, 0.012))
    heel = g + Vector((-side * 0.004, 0.012, -0.030))
    # The back of the hand: a flat palm of four bones from the wrist to the knuckles.
    for i in range(4):
        x = side * (0.030 - 0.020 * i)
        root = w.lerp(heel, 0.35) + Vector((x * 0.55, 0.004, 0))
        knuckle = knuckles + Vector((x, -0.004 * abs(i - 1.3), 0))
        limb([w + Vector((x * 0.35, 0, 0)), root, heel + Vector((x, 0.016, 0)), knuckle], [0.021, 0.021, 0.019, 0.0135])
        out = i >= 2  # toward the bike's middle: on the lever
        if out:
            tip = [(0.020, 0.046), (0.004, 0.066), (-0.016, 0.062)]
        else:
            tip = [(0.008, 0.036), (-0.018, 0.033), (-0.031, 0.008), (-0.026, -0.012)]
        limb(
            [knuckle, *(g + Vector((x, y, z)) for y, z in tip)],
            [0.0135, 0.0120, 0.0112, 0.0105, 0.0095][: len(tip) + 1],
        )
    thumb = [heel + Vector((-side * 0.030, 0.004, 0.0)), g + Vector((-side * 0.050, -0.012, -0.022))]
    thumb += [g + Vector((-side * 0.052, -0.031, 0.002)), g + Vector((-side * 0.040, -0.030, 0.022))]
    limb(thumb, [0.017, 0.0145, 0.0125, 0.0105])
    ob = part.finish("fist", [])
    for kind, settings in (
        ("REMESH", {"mode": "VOXEL", "voxel_size": 0.0032}),
        ("SMOOTH", {"factor": 0.5, "iterations": 3}),
    ):
        m = ob.modifiers.new(kind, kind)
        for key, value in settings.items():
            setattr(m, key, value)
    graph = bpy.context.evaluated_depsgraph_get()
    count = len(ob.evaluated_get(graph).data.polygons) * 2
    thin = ob.modifiers.new("DECIMATE", "DECIMATE")
    thin.ratio = faces / max(1, count)
    graph.update()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(graph))
    verts = [body.bm.verts.new(v.co) for v in me.vertices]
    for ring in {frozenset(p.vertices): tuple(p.vertices) for p in me.polygons}.values():
        body.face([verts[i] for i in ring], [uv] * len(ring), mat)
    bpy.data.objects.remove(ob)
    bpy.data.meshes.remove(me)
