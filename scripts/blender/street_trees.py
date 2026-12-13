# 街路樹 (street trees) for TOKYO OPEN DRIVE: six crown shapes, each at three levels of detail.
#
#   nix develop .#blender -c blender --background --factory-startup \
#     --python scripts/blender/street_trees.py -- public/models/street_trees.glb [preview-dir]
#
# Sizes come from assets/trees/forms.json (src/world/streetTreeSpec.ts, the definition the game scales
# each tree by); the leaves are cut out of assets/trees/textures/tree_atlas.png
# (scripts/textures/tree_textures.py). All random numbers come from fixed seeds.
#
# Game coordinates: +Y up, ground at y = 0, the trunk at x = z = 0. Exported with export_yup=False.
# Nodes under the root `StreetTrees`: `Cone0`, `Cone1`, `Cone2` (near, middle, far), and the same for
# Vase, Round, Small, Umbrella, Weeping; and `Pit`, the planting pit. Each is one mesh of one
# material, trunk, branches and leaves
# together, so a form at a level is one draw call. What is what is told by the second UV map:
# - u, the order: 0 wood (the bark's colour); -0.4 the fine twigs, drawn only while the crown is thin (in full
#   leaf they would stick out grey); -1 the planting pit (the texture's own colour); above 0 a
#   leaf card: the game shows it while the tree has at least that share of its leaves, so a crown thins
#   out card by card in autumn. Why not by the alpha: a card cut away to nothing is still drawn.
# - v, the shade: 0 deep inside the crown .. 1 at its outside.
import hashlib
import json
import math
import os
import random
import sys

import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import police_common as pc  # noqa: E402
from police_common import empty, log, material  # noqa: E402

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
OUT = os.path.abspath(ARGS[0]) if ARGS else os.path.join(pc.ROOT, "public", "models", "street_trees.glb")
PREVIEW = os.path.abspath(ARGS[1]) if len(ARGS) > 1 else None

with open(os.path.join(pc.ROOT, "assets", "trees", "forms.json"), "rb") as f:
    SPEC_BYTES = f.read()
SPEC = json.loads(SPEC_BYTES)
PIT = SPEC["pit"]

TAU = 2 * math.pi
UP = Vector((0, 1, 0))
# Tiles of the atlas (column, row from the top).
BROAD, FINE, GINKGO, STRANDS = [(0, 0), (1, 0)], [(2, 0), (3, 0)], [(0, 1), (1, 1)], [(2, 1), (3, 1)]
TWIGS, BARK, SOIL = [(0, 2), (1, 2)], (2, 2), (3, 2)
FAR_LEAF, FAR_BARE = [(0, 3), (1, 3)], [(2, 3), (3, 3)]
MARKS = SPEC["marks"]
WOOD, TWIG, PIT_ORDER = 0.0, MARKS["twig"], MARKS["pit"]
LEAF_FROM = MARKS["leafFrom"]


def in_tile(tile, u, v, inset=0.012):
    """(u, v) of a tile (v up) as the atlas's UV."""
    u, v = inset + u * (1 - 2 * inset), inset + v * (1 - 2 * inset)
    return ((tile[0] + u) / 4, 1 - (tile[1] + 1 - v) / 4)


class Tree:
    """Triangles with their own normals, atlas UVs, and (order, shade)."""

    def __init__(self):
        self.verts, self.normals, self.uvs, self.marks, self.faces = [], [], [], [], []

    def vert(self, p, n, uv, mark):
        self.verts.append(tuple(p))
        self.normals.append(tuple(Vector(n).normalized()))
        self.uvs.append(uv)
        self.marks.append(mark)
        return len(self.verts) - 1

    def quad(self, a, b, c, d):
        self.faces += [(a, b, c), (a, c, d)]

    def limb(self, path, radii, sides, shade=0.8):
        """A bending, tapering branch through the points of `path`."""
        rings = []
        for i, (p, r) in enumerate(zip(path, radii, strict=True)):
            along = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
            side = along.cross(Vector((0.31, 0.12, 0.94))).normalized()
            other = along.cross(side)
            ring = []
            for k in range(sides + 1):
                a = TAU * k / sides
                out = side * math.cos(a) + other * math.sin(a)
                ring.append(self.vert(p + out * r, out, in_tile(BARK, k / sides, (i % 2) * 1.0), (WOOD, shade)))
            rings.append(ring)
        for lower, upper in zip(rings, rings[1:], strict=False):
            for k in range(sides):
                self.quad(lower[k], lower[k + 1], upper[k + 1], upper[k])

    def card(self, centre, across, up, tile, mark, normal_of, flip=False):
        """A flat piece: `across` and `up` are its half sides. Lit by normal_of(corner), not by its face."""
        corners = []
        for u, v in ((0, 0), (1, 0), (1, 1), (0, 1)):
            p = centre + across * (2 * u - 1) + up * (2 * v - 1)
            corners.append(self.vert(p, normal_of(p), in_tile(tile, 1 - u if flip else u, v), mark))
        self.quad(*corners)

    def obj(self, name, parent):
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.verts, [], self.faces)
        me.materials.append(pc.MAT["StreetTree"])
        atlas, marks = me.uv_layers.new(name="UVMap"), me.uv_layers.new(name="Marks")
        for loop in me.loops:
            atlas.data[loop.index].uv = self.uvs[loop.vertex_index]
            order, shade = self.marks[loop.vertex_index]
            # The exporter writes 1 - v: so the game reads v as the shade.
            marks.data[loop.index].uv = (order, 1 - shade)
        for p in me.polygons:
            p.use_smooth = True
        me.normals_split_custom_set_from_vertices(self.normals)
        ob = bpy.data.objects.new(name, me)
        pc.scene().collection.objects.link(ob)
        ob.parent = parent
        return ob


# ---------------------------------------------------------------------------- the shapes
# The crown's radius (share of half the spread) at t = 0 (its base) .. 1 (its top).
def dome(t, middle, reach):
    """A round top: 1 at `middle`, 0 at `reach` past it."""
    return math.sqrt(max(0.0, 1 - ((t - middle) / reach) ** 2))


def swelling(t, least, until):
    """From `least` at the base to 1 at `until`, fast and then slow."""
    return least + (1 - least) * math.sin(min(1.0, t / until) * math.pi / 2)


PROFILE = {
    "cone": lambda t: 0.55 + 1.5 * t if t < 0.3 else 1.0 - 0.86 * ((t - 0.3) / 0.7) ** 1.35,
    "vase": lambda t: swelling(t, 0.28, 0.68) if t < 0.68 else dome(t, 0.68, 0.34),
    "round": lambda t: dome(t, 0.46, 0.56),
    "small": lambda t: dome(t, 0.55, 0.6),
    "umbrella": lambda t: swelling(t, 0.45, 0.5) if t < 0.5 else dome(t, 0.5, 0.53),
    "weeping": lambda t: 0.9 + 0.1 * t if t < 0.55 else dome(t, 0.55, 0.47),
}
LEAF = {"cone": GINKGO, "vase": FINE, "round": BROAD, "small": BROAD, "umbrella": FINE, "weeping": FINE}
# Leaf cards near and middle, and a near card's side (m).
CARDS = {
    "cone": (92, 26, 1.45),
    "vase": (120, 30, 2.1),
    "round": (84, 24, 1.5),
    "small": (46, 16, 1.0),
    "umbrella": (88, 26, 1.75),
    "weeping": (30, 12, 1.5),
}
# The limbs: how many, where they leave the trunk (share of the crown's base), how far up and out they reach.
LIMBS = {
    "cone": (9, None, 0.0),
    "vase": (6, 0.78, 0.8),
    "round": (6, 0.95, 0.62),
    "small": (5, 0.62, 0.62),
    "umbrella": (6, 0.8, 0.5),
    "weeping": (5, 0.98, 0.72),
}


def crown_point(form, s, t, a, share):
    """The point of the crown at the height t, the bearing a, `share` of the way out."""
    r = PROFILE[form](t) * s["spread"] / 2 * share
    y = s["crownBase"] + (s["height"] - s["crownBase"]) * t
    return Vector((math.cos(a) * r, y, math.sin(a) * r))


def limbs(form, s, rng, count):
    """Paths of the trunk and the main branches."""
    n, leave, reach = LIMBS[form]
    n = min(n, count)
    top = s["height"]
    has_leader = form in ("cone", "round")
    lean = lambda k: Vector((rng.uniform(-1, 1), 0, rng.uniform(-1, 1))) * k  # noqa: E731
    trunk_top = top * 0.93 if has_leader else s["crownBase"] * leave
    trunk = [
        Vector((0, -0.3, 0)),
        Vector((0, trunk_top * 0.35, 0)) + lean(0.05),
        Vector((0, trunk_top * 0.7, 0)) + lean(0.09),
    ]
    trunk.append(Vector((0, trunk_top, 0)) + lean(0.06))
    out = []
    for k in range(n):
        a = TAU * (k + rng.uniform(-0.25, 0.25)) / n + (2.4 * k if form == "cone" else 0)
        if form == "cone":
            t = 0.06 + 0.74 * k / n
            end = crown_point(form, s, min(0.98, t + 0.1), a, 0.8)
            y = end.y - (Vector((end.x, 0, end.z)).length * 1.1 + 0.2)
            start = Vector((0, max(s["crownBase"] * 0.75, y), 0))
        else:
            t = reach + rng.uniform(-0.1, 0.14)
            end = crown_point(form, s, t, a, 0.78)
            start = Vector((0, s["crownBase"] * leave + (0.5 * k / n if has_leader else -0.12 * (k % 3)), 0))
        mid = start.lerp(end, 0.5)
        # Upright first and then out (箒形), or out first and then up (傘形).
        mid += UP * ((end - start).length * (0.1 if form in ("vase", "weeping") else -0.02)) + lean(0.08)
        out.append([start, mid, end])
    return trunk, out


def build(form, lod, parent):
    s = SPEC["forms"][form]
    rng = random.Random(f"street-tree-{form}-{lod if lod < 2 else 1}")
    tree = Tree()
    centre = Vector((0, s["crownBase"] + (s["height"] - s["crownBase"]) * 0.42, 0))
    # A crown is lit as one round body: each leaf by where it lies in it, a little upwards.
    body = lambda p: (Vector(p) - centre).normalized() + UP * 0.35  # noqa: E731
    r0 = s["trunk"]
    sides = (9, 5, 3)[lod]
    trunk, arms = limbs(form, s, rng, (99, 4, 0)[lod])
    r_top = r0 * (0.22 if form in ("cone", "round") else 0.62)
    if lod == 2:
        tree.limb([Vector((0, -0.2, 0)), Vector((0, s["crownBase"] * 1.15, 0))], [r0, r0 * 0.7], 3)
    else:
        tree.limb(trunk, [r0 * 1.25, r0, r0 * 0.8, r_top], sides)
        for path in arms:
            r = r0 * (0.5 if form != "cone" else 0.3)
            tree.limb(path, [r, r * 0.62, r * 0.22], (5, 3)[lod])

    # Bare twigs, there all year: what is left of the crown in winter.
    if lod < 2:
        ends = [(p[1], p[2]) for p in arms] + ([(trunk[2], trunk[3])] if form in ("cone", "round") else [])
        for k, (mid, end) in enumerate(ends):
            size = s["spread"] * {"cone": 0.17, "umbrella": 0.14}.get(form, 0.18) * (1.0 if lod == 0 else 1.25)
            turns = (2, 1)[lod] if form != "weeping" else 1
            for j in range(turns):
                way = ((end - mid).normalized() + UP * 0.7).normalized()
                side = way.cross(Vector((math.cos(k * 2.1 + j * 1.57), 0.1, math.sin(k * 2.1 + j * 1.57)))).normalized()
                foot = mid.lerp(end, 0.45 if j == 0 else 0.8)
                tree.card(foot + way * size, side * size, way * size, TWIGS[(k + j) % 2], (TWIG, 0.9), body)
        # And a whole bare crown crossed through the middle, so that it is as wide as the one in leaf.
        for j in range((3, 2)[lod]):
            a = math.pi * j / (3, 2)[lod] + 0.4
            # A cone's crown is narrow where the tile's is widest.
            low, high = s["crownBase"] * 0.8, s["height"] * (0.84 if form == "cone" else 0.98)
            across = Vector((math.cos(a), 0, math.sin(a))) * s["spread"] / 2 * (0.72 if form == "cone" else 0.95)
            tree.card(
                Vector((0, (low + high) / 2, 0)), across, UP * (high - low) / 2,
                FAR_BARE[j % 2], (TWIG, 0.75), body, flip=j == 2,
            )  # fmt: skip

        count, side = CARDS[form][lod], CARDS[form][2] * (1.0, 1.75)[lod]
        for k in range(count):
            # Evenly over the crown: the golden angle round it, the height by equal steps.
            t = (k + 0.5) / count
            t = t**0.85
            a = k * 2.399963 + rng.uniform(-0.3, 0.3)
            # The outer cards stand in by most of their half, so that the crown is as wide as it says.
            rim = 1 - 0.8 * side / s["spread"]
            share = (0.5 if k % 4 == 0 else rim) + rng.uniform(-0.1, 0.06)
            p = crown_point(form, s, t, a, share)
            out = Vector((math.cos(a), 0, math.sin(a)))
            facing = (
                out * (1.1 - 0.5 * t) + UP * (0.15 + 0.9 * t) + Vector([rng.uniform(-0.55, 0.55) for _ in range(3)])
            ).normalized()
            across = facing.cross(UP).normalized()
            up = across.cross(facing).normalized()
            turn = Matrix.Rotation(rng.uniform(0, TAU), 3, facing)
            half = side * rng.uniform(0.82, 1.15) / 2
            order = LEAF_FROM + (1 - LEAF_FROM) * ((k * 0.618034) % 1)
            shade = min(1.0, 0.35 + 0.65 * share / rim * (0.75 + 0.35 * t))
            tree.card(p, turn @ across * half, turn @ up * half, LEAF[form][k % 2], (order, shade), body)
        if form == "weeping":
            # The hanging shoots, from the crown's shoulder down almost to the ground.
            hang = (34, 12)[lod]
            for k in range(hang):
                a = TAU * k / hang * (3 if lod == 0 else 1) + rng.uniform(-0.2, 0.2)
                share = 0.62 + 0.36 * ((k * 0.618034) % 1)
                top = crown_point(form, s, 0.72 + rng.uniform(-0.12, 0.08), a, share)
                length = (top.y - s["crownBase"] * 0.8) * rng.uniform(0.75, 1.0)
                across = Vector((-math.sin(a), 0, math.cos(a))) * (0.55, 1.1)[lod]
                order = LEAF_FROM + (1 - LEAF_FROM) * ((k * 0.381966) % 1)
                down = top - UP * length / 2 + Vector((math.cos(a), 0, math.sin(a))) * 0.1
                tree.card(down, across, UP * length / 2, STRANDS[k % 2], (order, 0.6 + 0.4 * share), body)
    else:
        low, high = s["crownBase"] * 0.92, s["height"] * 1.02
        for j, order in enumerate((0.12, 0.3, 0.55)):
            a = math.pi * j / 3 + 0.2
            across = Vector((math.cos(a), 0, math.sin(a))) * s["spread"] * 0.5
            mid = Vector((0, (low + high) / 2, 0))
            tree.card(mid, across, UP * (high - low) / 2, FAR_LEAF[j % 2], (order, 0.85), body, flip=j == 2)
        flat = Vector((0, low + (high - low) * 0.55, 0))
        wide = s["spread"] * 0.5
        tree.card(flat, Vector((wide, 0, 0)), Vector((0, 0, wide)), FAR_LEAF[0], (0.2, 0.95), lambda p: UP)
        for j in range(2):
            a = math.pi * j / 2 + 0.6
            across = Vector((math.cos(a), 0, math.sin(a))) * s["spread"] / 2 * (0.72 if form == "cone" else 0.95)
            foot, top = s["crownBase"] * 0.8, s["height"] * (0.84 if form == "cone" else 0.98)
            mid = Vector((0, (foot + top) / 2, 0))
            tree.card(mid, across, UP * (top - foot) / 2, FAR_BARE[j], (TWIG, 0.75), body)

    return tree.obj(f"{form.capitalize()}{lod}", parent)


def pit(parent):
    """植樹桝: soil, and the low concrete kerb round it."""
    tree = Tree()
    h, w, rise = PIT["side"] / 2, PIT["kerb"], PIT["rise"]
    mark = (PIT_ORDER, 1.0)
    concrete = lambda u: in_tile(SOIL, u, 0.95)  # noqa: E731

    def flat(x0, z0, x1, z1, y, uv=None):
        uvs = uv or [in_tile(SOIL, u, v * 0.8) for u, v in ((0, 0), (0, 1), (1, 1), (1, 0))]
        corners = ((x0, z0), (x0, z1), (x1, z1), (x1, z0))
        a = [tree.vert((x, y, z), UP, t, mark) for (x, z), t in zip(corners, uvs, strict=True)]
        tree.quad(*a)

    flat(-h + w, -h + w, h - w, h - w, rise * 0.75)
    grey = [concrete(0.2), concrete(0.3), concrete(0.4), concrete(0.5)]
    for x0, z0, x1, z1 in (
        (-h, -h, h, -h + w),
        (-h, h - w, h, h),
        (-h, -h + w, -h + w, h - w),
        (h - w, -h + w, h, h - w),
    ):
        flat(x0, z0, x1, z1, rise, grey)
    ring = [(-h, -h), (-h, h), (h, h), (h, -h)]
    for k in range(4):
        (xa, za), (xb, zb) = ring[k], ring[(k + 1) % 4]
        n = Vector(((xa + xb) / 2, 0, (za + zb) / 2))
        tree.quad(
            *(
                tree.vert(p, n, t, mark)
                for p, t in zip(((xa, -0.15, za), (xb, -0.15, zb), (xb, rise, zb), (xa, rise, za)), grey, strict=True)
            )
        )
    tree.obj("Pit", parent)


pc.reset()
TEXTURES = os.path.join(pc.ROOT, "assets", "trees", "textures")
material("StreetTree", tex="tree_atlas.png", tex_dir=TEXTURES, roughness=0.9, clip=True, double_sided=True)
root = empty("StreetTrees")
for form in SPEC["forms"]:
    for lod in range(3):
        build(form, lod, root)
pit(root)

root["specSha256"] = hashlib.sha256(SPEC_BYTES).hexdigest()
tris = {o.name: pc.tris(o) for o in pc.scene().objects if o.type == "MESH"}
pc.export_glb(OUT)
log("exported", file=OUT, bytes=os.path.getsize(OUT), tris=tris, total=sum(tris.values()))

if PREVIEW:
    os.makedirs(PREVIEW, exist_ok=True)
    cam = pc.preview_setup(lens=40, ground=60.0)
    objs = {o.name: o for o in pc.scene().objects}
    for i, form in enumerate(SPEC["forms"]):
        for lod in range(3):
            objs[f"{form.capitalize()}{lod}"].location = (i * 8 - 20, 0, -lod * 14)
    for view, (eye, target) in {
        "near": ((0, 4.0, 30), (0, 5.0, 0)),
        "all": ((0, 16.0, 44), (0, 4.0, -14)),
    }.items():
        pc.render(cam, os.path.join(PREVIEW, f"trees-{view}.png"), eye, target)
