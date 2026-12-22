# What the made-up chains' places are built of (コンビニの店先・コインパーキングの看板と精算機・ガソリンスタンド)
# for TOKYO OPEN DRIVE.
#
#   nix develop .#blender -c blender --background --factory-startup \
#     --python scripts/blender/chain_parts.py -- public/models/chain_parts.glb
#
# Game coordinates (+Y up, +Z the front, x to the right of who looks at it), exported with export_yup=False.
# The game (src/world/chainSpots.ts) puts them where src/world/chainSpotsPlan.ts says, those of a unit size
# stretched to what the place has room for, and writes everything near the camera into two meshes. Nodes:
# - Fascia: 1 × 1 × 1, open at its ends: a run of a lit sign box (a store's band, the edge of a canopy);
#   FasciaCapL / FasciaCapR close it. FasciaCorner: 1 m high, round the outer corner of two runs.
# - Window: one pane of a store, 1.6 × 2.53 m. Door: its sliding doors, 2.0 × 2.53 m. Poster: 0.55 × 0.8 m.
#   Bins: three bins, 1.36 × 0.95 × 0.42 m.
# - SignConv / SignPark / SignFuel: the pole signs (5.5, 3.4, 7 m; POLE_SIZE in chainSpotsPlan.ts).
#   PayMachine: 0.55 × 1.45 × 0.45 m.
# - Pillar (0.45 m square, 4.9 m), Island (1.0 × 0.2 × 3.2 m), Pump (0.9 × 1.65 × 0.6 m), CanopyLamp, and
#   Soffit and Roof (1 × 1 m, laid as the canopy's under side and top).
# Materials say what a face shows. Band, Pole, Panel: the chain's own cell of the sheet
# (assets/chainspots/textures/chainspots.png), Pane: one of the shared cells, chosen by the game; all with uv
# 0–1 over the cell. Art: the shared cells at their places on the sheet. Ground: the chain's colour. Worn…:
# the shared picture of worn stuff (post_common.py). The rest: a plain colour; Lamp gives light.
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import heavy_common as hc  # noqa: E402
from post_common import Post, post_materials, rounded_rect  # noqa: E402

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
OUT = os.path.abspath(ARGS[0]) if ARGS else os.path.join(hc.ROOT, "public", "models", "chain_parts.glb")
with open(os.path.join(hc.ROOT, "assets", "chainspots", "chains.json"), encoding="utf-8") as f:
    SPEC = json.load(f)
CELLS = SPEC["sheet"]["art"]
WIDE, TALL = SPEC["sheet"]["width"], SPEC["sheet"]["row"] * len(SPEC["chains"])
WHOLE = ((0, 0), (1, 0), (1, 1), (0, 1))

hc.start()
post_materials()
for name in ("Band", "Pole", "Panel", "Pane", "Art", "Ground"):
    hc.material(name, 0xFFFFFF, roughness=0.4)
for name, colour, rough in (
    ("Lamp", 0xFFFFFF, 0.4),
    ("Sheet", 0xD9DCDD, 0.5),  # the painted panels under a canopy
    ("Dark", 0x25282B, 0.6),
    ("Rubber", 0x17181A, 0.8),
    ("Handle", 0xB9BDC0, 0.25),
    ("Red", 0xB3231F, 0.45),
    ("Amber", 0xD9A514, 0.45),
    ("Green", 0x1F7A45, 0.45),
):
    hc.material(name, colour, roughness=rough)


class Part(Post):
    def shows(self, corners, mat, uvs=WHOLE, facing=(0, 0, 1)):
        """A face with a picture: corners foot left, foot right, top right, top left as seen from its front."""
        return self.face(corners, mat, uvs=uvs, facing=facing)

    def art(self, cell, x, y, z, w, h, side=1, part=(0.0, 0.0, 1.0, 1.0)):
        """A shared cell (or `part` of it: left, foot, right, top) upright, centred on x, its foot at y."""
        c = CELLS[cell]
        a0, b0, a1, b1 = part
        u0, u1 = ((c["x"] + 1 + a * (c["w"] - 2)) / WIDE for a in (a0, a1))
        v0, v1 = (1 - (c["y"] + 1 + (1 - b) * (c["h"] - 2)) / TALL for b in (b0, b1))
        s = side * w / 2
        corners = [(x - s, y, z), (x + s, y, z), (x + s, y + h, z), (x - s, y + h, z)]
        return self.shows(corners, "Art", [(u0, v0), (u1, v0), (u1, v1), (u0, v1)], (0, 0, side))


# ---------------------------------------------------------------- the lit box round a roof and over a store

# (depth from the back, height) of a run's front, its edges rounded; the sign itself is the upright part.
LIP = [(1.0, 0.0), (0.12, 0.0), (0.03, 0.012), (0.0, 0.04), (0.0, 0.96), (0.03, 0.988), (0.12, 1.0), (1.0, 1.0)]

m = Part(1)
for k, (a, b) in enumerate(zip(LIP, LIP[1:], strict=False)):
    is_sign = k == 3
    corners = [(-0.5, a[1], 0.5 - a[0]), (0.5, a[1], 0.5 - a[0]), (0.5, b[1], 0.5 - b[0]), (-0.5, b[1], 0.5 - b[0])]
    out = (0, b[0] - a[0], b[1] - a[1])
    # The sign's rounded edges go on with the picture, so that a stripe at its foot runs round.
    m.shows(corners, "Band", [(0, a[1]), (1, a[1]), (1, b[1]), (0, b[1])], out)
m.face([(-0.5, 0, -0.5), (0.5, 0, -0.5), (0.5, 1, -0.5), (-0.5, 1, -0.5)], "sheet", facing=(0, 0, -1))
m.obj("Fascia", angle=80)
for name, side in (("FasciaCapL", -1), ("FasciaCapR", 1)):
    m = Part(2)
    m.face([(0, y, 0.5 - d) for d, y in LIP], "Ground", facing=(side, 0, 0))
    m.obj(name)

# Round a canopy's corner: a quarter turn of the same outline, 0.12 m across, the edge's ends inside it.
m = Part(3)
R = 0.12
for i in range(4):
    a0, a1 = (math.pi / 2 * j / 4 for j in (i, i + 1))
    for a, b in zip(LIP[1:], LIP[2:-1], strict=False):
        spots = []
        for t, (d, y) in ((a0, a), (a1, a), (a1, b), (a0, b)):
            r = R * (1 - d)
            spots.append((r * math.cos(t) - R, y, r * math.sin(t) - R))
        mid = (a0 + a1) / 2
        m.shows(
            spots, "Band", [(0.01, a[1]), (0.02, a[1]), (0.02, b[1]), (0.01, b[1])], (math.cos(mid), 0, math.sin(mid))
        )
m.obj("FasciaCorner", angle=80)

# ---------------------------------------------------------------- a store's front

H = 2.53  # to a hand under the band


def frame(m, w, h, stiles, rails, deep=0.055, wide=0.05):
    """Aluminium round the panes: uprights at `stiles`, bars at `rails`, their foot in a stainless sill."""
    for x in stiles:
        m.box((x, h / 2, deep / 2), (wide, h, deep), "sheet", soft=0.004)
    for y in rails:
        m.box((0, y, deep / 2 - 0.004), (w - wide, wide, deep - 0.008), "sheet", soft=0.004)
    m.box((0, 0.05, 0.03), (w, 0.10, 0.10), "steel", soft=0.008)


W = 1.6
m = Part(4)
m.shows([(-W / 2, 0.1, 0.004), (W / 2, 0.1, 0.004), (W / 2, H, 0.004), (-W / 2, H, 0.004)], "Pane")
frame(m, W, H, (-W / 2 + 0.024, W / 2 - 0.024), (2.1, H - 0.025))
m.obj("Window")

m = Part(5)
m.shows([(-0.275, 0, 0.012), (0.275, 0, 0.012), (0.275, 0.8, 0.012), (-0.275, 0.8, 0.012)], "Pane")
m.obj("Poster")

W = 2.0
m = Part(6)
m.art("door", 0, 0.04, 0.004, W - 0.06, 2.12)
for s in (1, -1):
    m.box((s * (W / 2 - 0.03), H / 2, 0.045), (0.06, H, 0.09), "sheet", soft=0.005)
    m.box((s * 0.028, 1.09, 0.03), (0.05, 2.1, 0.05), "sheet", soft=0.004)  # where the leaves meet
    m.box((s * 0.46, 0.06, 0.028), (0.88, 0.09, 0.045), "steel", soft=0.004)
    m.tube(
        [(s * 0.105, 0.82, 0.03), (s * 0.105, 0.82, 0.075), (s * 0.105, 1.28, 0.075), (s * 0.105, 1.28, 0.03)],
        0.011,
        "Handle",
    )
m.box((0, 2.2, 0.075), (W, 0.16, 0.15), "sheet", soft=0.012)  # the rail's cover
m.box((0, 2.2, 0.165), (0.24, 0.055, 0.05), "black", soft=0.012)  # the eye that opens them
m.panel(0, 2.4, 0.01, W - 0.1, 0.22, 1, "Dark")
m.box((0, 0.012, 0.42), (1.7, 0.024, 0.7), "Rubber", soft=0.006)  # the mat
m.obj("Door")

m = Part(7)
W, D = 1.36, 0.42
m.box((0, 0.49, 0), (W, 0.86, D), "steel", soft=0.016)
m.box((0, 0.93, -0.01), (W + 0.02, 0.035, D + 0.03), "sheet", soft=0.010)
m.box((0, 0.03, -0.01), (W - 0.08, 0.06, D - 0.06), "black")
m.art("bins", 0, 0.08, D / 2 + 0.002, W - 0.03, 0.82)
for k in (-1, 0, 1):
    m.tube(
        [
            (k * 0.45 - 0.05, 0.34, D / 2),
            (k * 0.45 - 0.05, 0.34, D / 2 + 0.03),
            (k * 0.45 + 0.05, 0.34, D / 2 + 0.03),
            (k * 0.45 + 0.05, 0.34, D / 2),
        ],
        0.006,
        "Handle",
        segs=6,
    )
m.obj("Bins")

# ---------------------------------------------------------------- the pole signs


def lit_box(m, y0, w, h, deep, mat, corner=0.05):
    """A lit sign: a rounded frame of aluminium, a face on either side set back in it."""
    c = y0 + h / 2
    outline = [(x, c + y) for x, y in rounded_rect(w, h, corner, 4)]
    n = len(outline)
    lip, back = 0.026, 0.016
    inner = [(x * (1 - 2 * lip / w), c + (y - c) * (1 - 2 * lip / h)) for x, y in outline]
    for k in range(n):
        j = (k + 1) % n
        (x0, ya), (x1, yb) = outline[k], outline[j]
        m.count += 1 if k % 6 == 0 else 0
        m.face(
            [(x0, ya, deep / 2), (x1, yb, deep / 2), (x1, yb, -deep / 2), (x0, ya, -deep / 2)],
            "sheet",
            facing=((x0 + x1) / 2, (ya + yb) / 2 - c, 0),
        )
        for s in (1, -1):
            z, zi = s * deep / 2, s * (deep / 2 - back)
            (i0, ia), (i1, ib) = inner[k], inner[j]
            m.face([(x0, ya, z), (x1, yb, z), (i1, ib, zi), (i0, ia, zi)], "sheet", facing=(0, 0, s))
    for s in (1, -1):
        z = s * (deep / 2 - back)
        uvs = [(0.5 + s * x / w, (y - y0) / h) for x, y in inner]
        m.shows([(x, y, z) for x, y in inner], mat, uvs, (0, 0, s))


def pole_foot(m, r, plate, bolts=4):
    m.box((0, 0.012, 0), (plate, 0.024, plate), "iron", soft=0.004)
    for k in range(bolts):
        a = math.pi / 4 + 2 * math.pi * k / bolts
        q = plate * 0.6
        m.bolt_at((q * math.cos(a), 0.024, q * math.sin(a)), (0, 1, 0), r=0.016)
    for k in range(4):  # gussets
        a = math.pi / 2 * k
        c, s = math.cos(a), math.sin(a)
        at = (c * (r + 0.03), 0.09, s * (r + 0.03))
        m.box(at, (0.07 if c else 0.01, 0.14, 0.07 if s else 0.01), "iron")


def sign(name, seed, top, face, panel, r, deep=0.32, panel_deep=0.28):
    m = Part(seed)
    under = top - face - panel - 0.08
    m.wrap((0, 0, 0), (0, top - 0.15, 0), r, r * 0.92, "post", segs=14)
    lit_box(m, top - face, face, face, deep, "Pole", corner=face * 0.05)
    lit_box(m, under, face, panel, panel_deep, "Panel", corner=0.03)
    for s in (1, -1):  # the stays between the two boxes
        m.box((s * face * 0.32, top - face - 0.04, 0), (0.05, 0.1, 0.05), "steel")
    return m, under


m, under = sign("SignConv", 11, 5.5, 1.8, 1.2, 0.085)
pole_foot(m, 0.085, 0.36)
m.tube([(0.1, 0.0, 0.03), (0.1, 1.1, 0.03), (0.088, 1.16, 0.02), (0.088, under, 0.02)], 0.014, "steel", segs=6)
m.box((0, 1.28, 0.105), (0.16, 0.24, 0.1), "unit", soft=0.01)  # its switch
m.obj("SignConv")

m, under = sign("SignPark", 12, 3.4, 1.1, 0.75, 0.05)
pole_foot(m, 0.05, 0.26)
for s in (1, -1):
    m.box((0, 1.2, s * 0.062), (0.58, 0.3, 0.012), "sheet", soft=0.003)
    m.art("rules", 0, 1.063, s * 0.0695, 0.56, 0.274, side=s)
m.strap(0.052, 0.45, 0.3, cell="band", segs=14, thick=0.003)
m.strap(0.056, 1.14, 0.02)
m.strap(0.056, 1.27, 0.02)
m.obj("SignPark")

m, under = sign("SignFuel", 13, 7.0, 2.2, 2.2, 0.10)
m.box((0, 0.14, 0), (0.62, 0.3, 0.62), "slab", soft=0.03)
pole_foot(m, 0.1, 0.4)
m.box((0, 1.45, 0.12), (0.2, 0.32, 0.12), "unit", soft=0.012)
m.tube([(0.118, 0.28, 0), (0.118, under, 0)], 0.016, "steel", segs=6)
for s in (1, -1):  # an arm under the boxes
    m.bar((0, under - 0.35, 0), (s * 0.8, under - 0.02, 0), 0.06, 0.06, "steel")
m.obj("SignFuel")

# ---------------------------------------------------------------- the pay machine

W, H, D = 0.55, 1.45, 0.45
m = Part(21)
m.box((0, 0.05, 0), (W + 0.12, 0.10, D + 0.12), "slab", soft=0.012)
m.box((0, 0.10 + (H - 0.22) / 2, 0), (W, H - 0.22, D), "Ground", soft=0.018)
m.art("pay", 0, 0.115, D / 2 + 0.002, W - 0.045, H - 0.26)
m.box((0, H - 0.085, 0.045), (W + 0.05, 0.05, D + 0.14), "Dark", soft=0.014)  # its hood
m.box((0, H - 0.03, 0), (0.3, 0.06, 0.16), "Lamp", soft=0.012)
m.box((0, 0.395, D / 2 + 0.02), (0.22, 0.02, 0.05), "Handle", soft=0.004)
for s in (1, -1):
    for k in range(5):
        m.box((s * (W / 2 + 0.001), 0.32 + 0.035 * k, -0.05), (0.004, 0.014, 0.2), "Dark")
m.bolt_at((-W / 2, 1.0, -0.12), (-1, 0, 0), r=0.018, cell="steel")
m.obj("PayMachine")

# ---------------------------------------------------------------- a filling station


def ground_outline(half_x, half_z, r, steps=4):
    return [(x, z) for x, z in rounded_rect(half_x * 2, half_z * 2, r, steps)]


def upright(m, outline, y0, y1, cell, steps=1):
    """A column of any rounded plan."""
    m.count += 1
    rows = [[m.bm.verts.new((x, y0 + (y1 - y0) * k / steps, z)) for x, z in outline] for k in range(steps + 1)]
    n = len(outline)
    for a, b in zip(rows, rows[1:], strict=False):
        for k in range(n):
            j = (k + 1) % n
            out = ((a[k].co + a[j].co) / 2).copy()
            out.y = 0
            m.face([a[k], a[j], b[j], b[k]], cell, facing=out, smooth=True)
    return rows


m = Part(31)
S = 0.225
upright(m, ground_outline(S, S, 0.05), 0.0, 0.16, "slab")
for y0, y1 in ((1.03, 2.0), (2.012, 2.98), (2.992, 3.94), (3.952, 4.9)):  # cladding, its joints a finger wide
    upright(m, ground_outline(S - 0.008, S - 0.008, 0.045), y0, y1, "cream")
upright(m, ground_outline(S - 0.02, S - 0.02, 0.04), 0.16, 4.9, "black")
upright(m, ground_outline(S - 0.002, S - 0.002, 0.05), 0.18, 1.02, "band")
m.tube([(S + 0.02, 0.2, -0.1), (S + 0.02, 4.85, -0.1)], 0.028, "unit")  # the rain comes down here
for y in (0.6, 1.9, 3.2, 4.5):
    m.box((S + 0.012, y, -0.1), (0.05, 0.03, 0.08), "iron")
m.box((0, 1.55, S + 0.03), (0.2, 0.62, 0.12), "Red", soft=0.02)  # the extinguisher's box
m.panel(0, 1.6, S + 0.0915, 0.12, 0.34, 1, "Dark")
m.obj("Pillar")

m = Part(32)
outline = ground_outline(0.5, 1.6, 0.42, 6)
upright(m, ground_outline(0.492, 1.592, 0.415, 6), 0.0, 0.15, "band")
rows = upright(m, outline, 0.15, 0.188, "slab")
top = [(x * 0.975, 0.2, z * 0.992) for x, z in outline]
m.count += 1
for k in range(len(outline)):
    j = (k + 1) % len(outline)
    m.face([rows[-1][k], rows[-1][j], top[j], top[k]], "slab", facing=(0, 1, 0), smooth=True)
m.face(top, "slab", facing=(0, 1, 0))
for s in (1, -1):  # hoops that keep cars off the pump
    pts = [(-0.34, 0.19, s * 1.3), (-0.34, 0.72, s * 1.3)]
    pts += [(-0.34 + 0.12 * (1 - math.cos(a)), 0.72 + 0.12 * math.sin(a), s * 1.3) for a in (0.52, 1.05, 1.57)]
    pts += [(-x, y, z) for x, y, z in reversed(pts)]
    m.tube(pts, 0.036, "band", segs=10)
    for x in (-0.34, 0.34):
        m.box((x, 0.205, s * 1.3), (0.15, 0.014, 0.15), "iron", soft=0.004)
m.box((0.0, 0.36, 0.86), (0.36, 0.32, 0.26), "Red", soft=0.02)  # the box of sand
m.box((0.0, 0.53, 0.86), (0.4, 0.03, 0.3), "Red", soft=0.01)
m.box((0.0, 0.62, -0.92), (0.3, 0.84, 0.2), "unit", soft=0.02)  # paper and water for the windows
m.panel(0.0, 0.82, -0.819, 0.2, 0.12, 1, "Dark")
m.obj("Island")

m = Part(33)
W, H, D = 0.9, 1.65, 0.6
m.box((0, 0.04, 0), (W - 0.04, 0.08, D - 0.04), "black")
m.box((0, 0.08 + 1.36 / 2, 0), (W, 1.36, D - 0.06), "unit", soft=0.02)
m.box((0, H - 0.105, 0), (W + 0.02, 0.2, D), "Ground", soft=0.035)  # the chain's colour on its head
for s in (1, -1):
    z = s * (D / 2 - 0.029)
    m.art("pump", 0, 0.14, z, W - 0.05, 1.25, side=s)
    for k, paint in enumerate(("Red", "Amber", "Green")):
        # As seen from this side: the same order on both.
        x = s * W * (-0.4 + 0.1175 + 0.293 * k)
        y = 0.14 + 1.25 * 0.215
        m.box((x, y + 0.06, z + s * 0.035), (0.05, 0.15, 0.06), paint, soft=0.012)  # the nozzle in its pocket
        m.box((x, y + 0.02, z + s * 0.075), (0.026, 0.12, 0.022), "Dark", soft=0.006)
        m.tube([(x, y + 0.02, z + s * 0.03), (x, y - 0.1, z + s * 0.012)], 0.012, "Handle", segs=6)
        foot, side = 0.16 + 0.03 * k, x + s * 0.05
        hose = [(x, y + 0.13, z + s * 0.05), (x + s * 0.02, y + 0.2, z + s * 0.09), (side, y + 0.05, z + s * 0.125)]
        hose += [(side + s * 0.02, foot, z + s * 0.12), (side + s * 0.05, foot + 0.05, z + s * 0.1)]
        hose += [(side + s * 0.055, 0.9, z + s * 0.05), (side + s * 0.05, 1.38, z + s * 0.02)]
        from_curve = []
        for i in range(len(hose) - 1):  # rounded
            p0, p1, p2, p3 = hose[max(i - 1, 0)], hose[i], hose[i + 1], hose[min(i + 2, len(hose) - 1)]
            for q in range(4):
                t = q / 4
                from_curve.append(
                    tuple(
                        0.5
                        * (
                            2 * p1[c]
                            + (p2[c] - p0[c]) * t
                            + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t * t
                            + (3 * p1[c] - p0[c] - 3 * p2[c] + p3[c]) * t**3
                        )
                        for c in range(3)
                    )
                )
        m.tube([*from_curve, hose[-1]], 0.012, "Rubber", segs=6)
for s in (1, -1):
    for k in range(6):
        m.box((s * (W / 2 + 0.001), 0.3 + 0.05 * k, 0), (0.006, 0.02, 0.3), "Dark")
m.obj("Pump")

m = Part(34)
m.box((0, -0.02, 0), (1.24, 0.06, 0.42), "Sheet", soft=0.012)
m.face(
    [(-0.57, -0.052, -0.16), (0.57, -0.052, -0.16), (0.57, -0.052, 0.16), (-0.57, -0.052, 0.16)],
    "Lamp",
    facing=(0, -1, 0),
)
m.obj("CanopyLamp")

# A panel seen from below, a dark joint along two of its edges.
m = Part(35)
J = 0.012
m.face([(-0.5 + J, 0, -0.5 + J), (0.5, 0, -0.5 + J), (0.5, 0, 0.5), (-0.5 + J, 0, 0.5)], "Sheet", facing=(0, -1, 0))
m.face([(-0.5, 0, -0.5), (0.5, 0, -0.5), (0.5, 0, -0.5 + J), (-0.5, 0, -0.5 + J)], "Dark", facing=(0, -1, 0))
m.face([(-0.5, 0, -0.5 + J), (-0.5 + J, 0, -0.5 + J), (-0.5 + J, 0, 0.5), (-0.5, 0, 0.5)], "Dark", facing=(0, -1, 0))
m.obj("Soffit")

# Folded sheet on top, two ribs to a metre.
m = Part(36)
m.count += 1
fold = [(-0.5, 0.0), (-0.32, 0.0), (-0.28, 0.06), (-0.22, 0.06), (-0.18, 0.0)]
fold += [(x + 0.5, y) for x, y in fold] + [(0.5, 0.0)]
for a, b in zip(fold, fold[1:], strict=False):
    if a[0] == b[0]:
        continue
    m.face([(a[0], a[1], 0.5), (b[0], b[1], 0.5), (b[0], b[1], -0.5), (a[0], a[1], -0.5)], "sheet", facing=(0, 1, 0))
m.obj("Roof")

hc.export(OUT)
