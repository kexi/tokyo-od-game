# 屋上の設備 (what stands on Tokyo's flat roofs) for TOKYO OPEN DRIVE: 階段室, 昇降機塔・機械室,
# 高置水槽, キュービクル, 室外機 (two kinds), 冷却塔, 屋上広告の骨組み, 手すり and パラペット.
#
#   nix develop .#blender -c blender --background --factory-startup \
#     --python scripts/blender/rooftop_parts.py -- public/models/rooftop_parts.glb [preview-dir]
#
# Sizes come from assets/rooftops/parts.json (written from src/world/rooftopSpec.ts, the definition
# the game also places by). Every part stays inside its size: checked below, so the script fails
# rather than let a part stand into its neighbour. No maker's name, logo or lettering is drawn, and the
# 屋上広告 is the bare frame.
#
# Game coordinates: +Y up, the roof at y = 0, each part centred on x = z = 0, its long side along X,
# its front to +Z. Exported with export_yup=False. One node a part under the root `RooftopParts`; the
# game merges a node's materials into vertex colours, so each part is one draw call.
import hashlib
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import police_common as pc  # noqa: E402
from police_common import Mesh, empty, log, material  # noqa: E402

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
OUT = os.path.abspath(ARGS[0]) if ARGS else os.path.join(pc.ROOT, "public", "models", "rooftop_parts.glb")
PREVIEW = os.path.abspath(ARGS[1]) if len(ARGS) > 1 else None

with open(os.path.join(pc.ROOT, "assets", "rooftops", "parts.json"), "rb") as f:
    SPEC_BYTES = f.read()
SPEC = json.loads(SPEC_BYTES)

pc.reset()
material("Wall", 0xB3AFA5, roughness=0.9)
material("Slab", 0x94938E, roughness=0.9)
material("Door", 0x7B858A, roughness=0.6)
material("Dark", 0x2E3234, roughness=0.7)
material("Steel", 0x8D9498, roughness=0.6)
material("Frp", 0xC3C0AE, roughness=0.6)
material("FrpRib", 0xA3A090, roughness=0.6)
material("Cabinet", 0xB9B4A1, roughness=0.6)
material("Unit", 0xB4B6B1, roughness=0.6)
material("Fin", 0x6E7476, roughness=0.7)
material("Tower", 0xA0ACA8, roughness=0.6)
material("Frame", 0x6F7578, roughness=0.6)
material("Curb", 0x9A9892, roughness=0.9)
material("Coping", 0xB0B2B0, roughness=0.5)
root = empty("RooftopParts")


def panel(m, x, y, z, w, h, side, mat):
    """A flat panel on a wall looking along side × Z: two triangles where a thin box would take twelve."""
    a, b = w / 2, h / 2
    m.face([(x - a, y - b, z), (x + a, y - b, z), (x + a, y + b, z), (x - a, y + b, z)], mat, facing=(0, 0, side))


def disc(m, centre, radius, facing, mat, segs=10):
    """A flat disc (a fan behind its guard) looking along +Y or +Z."""
    x, y, z = centre
    ring = []
    for k in range(segs):
        c, s = radius * math.cos(2 * math.pi * k / segs), radius * math.sin(2 * math.pi * k / segs)
        ring.append((x + c, y, z + s) if facing[1] else (x + c, y + s, z))
    m.face(ring, mat, facing=facing)


def bar(m, p0, p1, thickness, mat):
    """A square bar without its two ends (they stand in something else)."""
    m.tube(p0, p1, thickness * 0.7071, thickness * 0.7071, mat, segs=4, caps=False)


def louvre(m, x0, x1, y0, y1, z, rows, frame="Steel"):
    """A louvred opening on a face looking +Z: a dark recess behind `rows` slats."""
    panel(m, (x0 + x1) / 2, (y0 + y1) / 2, z + 0.015, x1 - x0, y1 - y0, 1, "Dark")
    step = (y1 - y0) / rows
    for k in range(rows):
        panel(m, (x0 + x1) / 2, y0 + step * (k + 0.5), z + 0.03, x1 - x0, step * 0.45, 1, frame)


def stair():
    sx, sy, sz = SPEC["stair"]["size"]
    m = Mesh(["Wall"])
    slab = 0.16
    m.box((0, (sy - slab) / 2, -0.02), (sx - 0.16, sy - slab, sz - 0.2), "Wall")
    m.box((0, sy - slab / 2, 0), (sx, slab, sz), "Slab")
    front = -0.02 + (sz - 0.2) / 2
    m.box((-0.25, 1.05, front), (0.95, 2.1, 0.06), "Door")
    m.box((0.1, 1.0, front + 0.05), (0.05, 0.14, 0.04), "Dark")
    m.box((-0.25, 0.06, front + 0.06), (1.2, 0.12, 0.1), "Slab")
    side = (sx - 0.16) / 2
    m.box((side, 1.7, -0.5), (0.05, 0.6, 0.9), "Dark")
    return m


def machine():
    sx, sy, sz = SPEC["machine"]["size"]
    m = Mesh(["Wall"])
    slab = 0.2
    low = 2.75
    # The lift machine room (tall) and the stair's head beside it (lower), one building of two heights.
    tall_w = sx * 0.6
    x_tall = -sx / 2 + tall_w / 2
    m.box((x_tall, (sy - slab) / 2, 0), (tall_w - 0.16, sy - slab, sz - 0.2), "Wall")
    m.box((x_tall, sy - slab / 2, 0), (tall_w, slab, sz), "Slab")
    low_w = sx - tall_w
    x_low = sx / 2 - low_w / 2
    m.box((x_low - 0.05, (low - slab) / 2, -0.1), (low_w - 0.06, low - slab, sz - 0.5), "Wall")
    m.box((x_low - 0.02, low - slab / 2, -0.1), (low_w - 0.04, slab, sz - 0.3), "Slab")
    front_low = -0.1 + (sz - 0.5) / 2
    m.box((x_low, 1.05, front_low), (0.95, 2.1, 0.06), "Door")
    front = (sz - 0.2) / 2
    louvre(m, x_tall - 1.1, x_tall + 0.3, 2.3, 3.3, front, 5)
    m.box((x_tall + 0.95, 1.05, front), (0.85, 2.0, 0.05), "Door")
    # 点検のはしご up the tall part, on the low roof's side.
    x = x_tall + (tall_w - 0.16) / 2 + 0.05
    for dz in (-0.2, 0.2):
        m.box((x, (low + sy) / 2, -0.9 + dz), (0.04, sy - low, 0.04), "Steel")
    for k in range(4):
        m.box((x, low + 0.25 + k * 0.35, -0.9), (0.04, 0.03, 0.4), "Steel")
    return m


def tank():
    sx, sy, sz = SPEC["tank"]["size"]
    m = Mesh(["Frp"])
    stand = 0.6
    lid = 0.12
    bx, bz = sx - 0.2, sz - 0.2
    top = sy - lid
    m.box((0, (stand + top) / 2, 0), (bx, top - stand, bz), "Frp")
    # The panels' flanges: a 1 m FRP panel's joints stand out as ribs.
    for y in (stand + 0.03, (stand + top) / 2, top - 0.03):
        m.box((0, y, 0), (bx + 0.08, 0.06, bz + 0.08), "FrpRib")
    for x in (-bx / 2, 0, bx / 2):
        m.box((x, (stand + top) / 2, 0), (0.06, top - stand, bz + 0.07), "FrpRib")
    # The lid over the panels' top edges (without it the ribs' tops fight with the tank's).
    m.box((0, top + 0.02, 0), (bx + 0.1, 0.04, bz + 0.1), "Frp")
    # マンホール, 10 cm proud of the lid.
    m.tube((0.45, top, 0.2), (0.45, sy, 0.2), 0.3, 0.3, "FrpRib", segs=10)
    for x in (-bx / 2 + 0.08, 0, bx / 2 - 0.08):
        for z in (-bz / 2 + 0.08, bz / 2 - 0.08):
            bar(m, (x, 0, z), (x, stand, z), 0.1, "Steel")
    for z in (-bz / 2 + 0.08, bz / 2 - 0.08):
        m.box((0, stand - 0.05, z), (bx, 0.1, 0.1), "Steel")
    for dx in (-0.2, 0.2):
        m.box((-0.55 + dx, (sy - 0.1) / 2, sz / 2 - 0.03), (0.04, sy - 0.1, 0.04), "Steel")
    for k in range(6):
        panel(m, -0.55, 0.3 + k * 0.36, sz / 2 - 0.03, 0.4, 0.04, 1, "Steel")
    m.tube((sx / 2 - 0.06, 0, -0.3), (sx / 2 - 0.06, stand + 0.3, -0.3), 0.05, 0.05, "Steel", segs=6, caps=False)
    return m


def cubicle():
    sx, sy, sz = SPEC["cubicle"]["size"]
    m = Mesh(["Cabinet"])
    base = 0.2
    roof = 0.1
    m.box((0, base / 2, 0), (sx - 0.1, base, sz - 0.15), "Slab")
    m.box((0, (base + sy - roof) / 2, 0), (sx - 0.12, sy - roof - base, sz - 0.16), "Cabinet")
    m.box((0, sy - roof / 2, 0), (sx, roof, sz), "Cabinet")
    front = (sz - 0.16) / 2
    doors = 4
    width = (sx - 0.12) / doors
    for k in range(doors + 1):
        x = -(sx - 0.12) / 2 + k * width
        x = max(min(x, (sx - 0.12) / 2 - 0.02), -(sx - 0.12) / 2 + 0.02)
        for s in (-1, 1):
            panel(m, x, (base + sy - roof) / 2, s * (front + 0.015), 0.03, sy - roof - base - 0.1, s, "Fin")
    for k in range(doors):
        x = -(sx - 0.12) / 2 + (k + 0.5) * width
        panel(m, x, base + 0.3, front + 0.015, width * 0.6, 0.3, 1, "Fin")
        panel(m, x + width * 0.32, 1.2, front + 0.02, 0.05, 0.18, 1, "Dark")
    return m


def ac_large():
    sx, sy, sz = SPEC["acLarge"]["size"]
    m = Mesh(["Unit"])
    base = 0.15
    for z in (-sz / 2 + 0.08, sz / 2 - 0.08):
        m.box((0, base / 2, z), (sx, base, 0.12), "Steel")
    n = 3
    pitch = sx / n
    w = pitch - 0.06
    d = sz - 0.12
    top = sy - 0.14
    for k in range(n):
        x = -sx / 2 + pitch * (k + 0.5)
        m.box((x, (base + top) / 2, 0), (w, top - base, d), "Unit")
        # The coil's dark fins on both long sides, above the service panel.
        for s in (-1, 1):
            panel(m, x, (base + top) / 2 + 0.2, s * (d / 2 + 0.015), w - 0.12, (top - base) * 0.62, s, "Fin")
        # The fan's ring and the dark of its guard on top.
        m.tube((x, top, 0), (x, sy, 0), d * 0.46, d * 0.43, "Unit", segs=10, caps=False)
        disc(m, (x, sy - 0.02, 0), d * 0.43, (0, 1, 0), "Dark")
    return m


def ac_small():
    sx, sy, sz = SPEC["acSmall"]["size"]
    m = Mesh(["Unit"])
    base = 0.14
    for z in (-sz / 2 + 0.06, sz / 2 - 0.06):
        m.box((0, base / 2, z), (sx, base, 0.1), "Slab")
    w = sx / 2 - 0.08
    d = sz - 0.09
    h = sy - base
    for s in (-1, 1):
        x = s * (sx / 4)
        m.box((x, base + h / 2, -0.02), (w, h, d), "Unit")
        for y in (base + h * 0.27, base + h * 0.73):
            disc(m, (x - 0.08, y, d / 2 - 0.005), 0.28, (0, 0, 1), "Dark")
    return m


def cooling():
    sx, sy, sz = SPEC["cooling"]["size"]
    m = Mesh(["Tower"])
    base = 0.35
    ring = 0.35
    top = sy - ring
    for x in (-sx / 2 + 0.15, sx / 2 - 0.15):
        m.box((x, base / 2, 0), (0.15, base, sz - 0.1), "Steel")
    m.box((0, base + 0.2, 0), (sx - 0.06, 0.4, sz - 0.06), "Tower")
    m.box((0, (base + top) / 2, 0), (sx - 0.2, top - base, sz - 0.12), "Tower")
    for s in (-1, 1):
        # Louvred air intakes on the two short sides.
        x = s * (sx / 2 - 0.1)
        m.box((x, (base + 0.4 + top) / 2, 0), (0.04, top - base - 0.6, sz - 0.4), "Dark")
        for k in range(6):
            y = base + 0.6 + k * (top - base - 0.8) / 6
            m.box((x + s * 0.03, y, 0), (0.08, 0.08, sz - 0.4), "Tower")
    r = sz / 2 - 0.2
    m.tube((0, top, 0), (0, sy, 0), r, r * 0.95, "Tower", segs=14, caps=False)
    disc(m, (0, sy - 0.1, 0), r * 0.95, (0, 1, 0), "Dark", segs=14)
    m.box((0, sy - 0.05, 0), (r * 1.9, 0.05, 0.05), "Steel")
    m.box((0, sy - 0.05, 0), (0.05, 0.05, r * 1.9), "Steel")
    return m


def billboard():
    sx, sy, sz = SPEC["billboard"]["size"]
    m = Mesh(["Frame"])
    t = 0.1
    front = sz / 2 - t / 2
    back = -sz / 2 + t / 2
    xs = [-sx / 2 + t / 2 + (sx - t) * k / 4 for k in range(5)]
    ys = [0.5 + (sy - 0.5 - t / 2) * k / 3 for k in range(4)]
    for x in xs:
        m.box((x, sy / 2, front), (t, sy, t), "Frame")
        # A raking strut from the post's head down to the roof behind.
        bar(m, (x, sy * 0.82, front - 0.04), (x, 0.08, back + 0.02), 0.07, "Frame")
        bar(m, (x, sy * 0.42, front), (x, sy * 0.41, 0), 0.05, "Frame")
        m.box((x, 0.04, back + 0.02), (0.1, 0.08, 0.12), "Slab")
    for y in ys:
        bar(m, (-sx / 2 + t, y, front), (sx / 2 - t, y, front), 0.06, "Frame")
    for k in range(0, 4, 2):
        bar(m, (xs[k], ys[0], front), (xs[k + 1], ys[-1], front), 0.045, "Frame")
        bar(m, (xs[k + 1], ys[-1], front), (xs[k + 2], ys[0], front), 0.045, "Frame")
    return m


def rail():
    sx, sy, sz = SPEC["rail"]["size"]
    m = Mesh(["Steel"])
    m.box((0, sy - 0.025, 0), (sx, 0.05, sz), "Steel")
    for y in (0.2, 0.5, 0.8):
        bar(m, (-sx / 2, y, 0), (sx / 2, y, 0), 0.025, "Steel")
    # The end posts are halves: the next module's makes them whole.
    for k in range(3):
        x = -sx / 2 + sx * k / 2
        w = 0.05 if k == 1 else 0.025
        x += 0.0125 if k == 0 else (-0.0125 if k == 2 else 0)
        m.box((x, sy / 2 - 0.02, 0), (w, sy - 0.04, 0.05), "Steel")
    return m


def parapet():
    sx, sy, sz = SPEC["parapet"]["size"]
    m = Mesh(["Curb"])
    m.box((0, (sy - 0.06) / 2, 0), (sx, sy - 0.06, sz - 0.04), "Curb")
    m.box((0, sy - 0.03, 0), (sx, 0.06, sz), "Coping")
    return m


BUILD = {
    "stair": stair,
    "machine": machine,
    "tank": tank,
    "cubicle": cubicle,
    "acLarge": ac_large,
    "acSmall": ac_small,
    "cooling": cooling,
    "billboard": billboard,
    "rail": rail,
    "parapet": parapet,
}
assert set(BUILD) == set(SPEC), "rooftopSpec.ts and rooftop_parts.py name different parts"
objects = {}
for key, build in BUILD.items():
    ob = build().obj(SPEC[key]["node"], parent=root)
    objects[key] = ob
    size = SPEC[key]["size"]
    xs, ys, zs = ([v.co[a] for v in ob.data.vertices] for a in range(3))
    bounds = (min(xs), max(xs), min(ys), max(ys), min(zs), max(zs))
    limits = (-size[0] / 2, size[0] / 2, 0, size[1], -size[2] / 2, size[2] / 2)
    for i, (got, limit) in enumerate(zip(bounds, limits, strict=True)):
        out = limit - got if i % 2 == 0 else got - limit
        if out > 1e-4:
            raise SystemExit(f"{key} stands {out:.3f} m out of its size (bound {i}: {got:.3f}, limit {limit:.3f})")

root["specSha256"] = hashlib.sha256(SPEC_BYTES).hexdigest()
tris = {key: pc.tris(ob) for key, ob in objects.items()}
pc.export_glb(OUT)
log("exported", file=OUT, bytes=os.path.getsize(OUT), tris=tris, total=sum(tris.values()))

if PREVIEW:
    os.makedirs(PREVIEW, exist_ok=True)
    cam = pc.preview_setup(lens=32, ground=30.0)
    places = {
        "machine": (-9, -4),
        "stair": (-4, -4),
        "cooling": (0, -4),
        "tank": (4, -4),
        "billboard": (9.5, -4),
        "cubicle": (-8, 2),
        "acLarge": (-3, 2),
        "acSmall": (1, 2),
        "rail": (5, 2),
        "parapet": (9, 2),
    }
    for key, (x, z) in places.items():
        objects[key].location = (x, 0, z)
    for view, (eye, target) in {
        "front": ((2.0, 9.0, 20.0), (0.0, 1.0, -1.0)),
        "back": ((-6.0, 10.0, -18.0), (0.0, 1.0, -1.0)),
    }.items():
        pc.render(cam, os.path.join(PREVIEW, f"rooftop-parts-{view}.png"), eye, target)
