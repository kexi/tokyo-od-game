# 千葉城（千葉市立郷土博物館, 千葉市中央区亥鼻1-6-1, on the 亥鼻 hill in 亥鼻公園) for TOKYO OPEN DRIVE.
# Registered in scripts/blender/landmarks.py LANDMARK_MODULES, which calls build(L) with itself as L:
#
#   blender --background --factory-startup --python-exit-code 1 \
#     --python scripts/blender/landmarks.py -- public/models/chiba_castle.glb [preview-dir]
#
# Facts, their sources and how each was measured: knowledge/chiba-castle-blender.md. In short:
#   - a castle-style museum, not a reconstruction: 鉄骨鉄筋コンクリート造（城郭建築4層5階）, built
#     1966–67 as 千葉市郷土館 (千葉市立郷土博物館「施設概要」); modelled on 小田原城 and 会津若松城,
#     where no such keep ever stood (千葉市「千葉市ゆかりの…」);
#   - PLATEAU 千葉市 2024 LOD1 bldg_6e6b8b68-673c-4174-832f-44b55d1b8763 (gml:name 千葉市立郷土博物館):
#     measuredHeight 30.6 m, a 29.1 x 24.1 m rectangle (long side on bearing 104.4°) with an 8.8 x
#     10.6 m wing on its west side, base at ellipsoidal 53.82 m = T.P. 19.1 m (geoid.json 34.69 m);
#   - 建築面積 756.13 m², floors 1F 517 / 2F 469 / 3F 299 / 4F 353 / 5F 128 m² (施設概要): the
#     tiers' plans are sized to them; the tiers' heights are read off Commons photographs (ratios
#     only), so they are this model's, not measured.
# Nothing is copied from a photograph's pixels; no crest, banner or lettering is drawn.
#
# Coordinates as the other landmarks: +Y up, metres, origin on the ground (T.P. 19.1 m) at the
# centre of PLATEAU's rectangle, +Z = heading (bearing 284.3°, west, the entrance wing's side), +X
# its left (bearing 194.3°, south). Night: Day_<part> plus Light_nightGlow_<part>.
import math

from mathutils import Vector

# The middle of PLATEAU's 29.1 x 24.1 m rectangle (its four corners below).
ORIGIN = (140.1272328, 35.6045508)
HEADING = 284.3  # the rectangle's long side, toward the entrance wing (west)
BASE = 19.1  # T.P. of y = 0: PLATEAU's base, ellipsoidal 53.82 m less the geoid's 34.69 m
HEIGHT = 30.6  # PLATEAU measuredHeight: the ground to the top of the shachihoko

PLATEAU_GML_ID = "bldg_6e6b8b68-673c-4174-832f-44b55d1b8763"
# PLATEAU LOD1's outline at its base (lon, lat), from the north-west corner of the rectangle round:
# the wing on the west side sits between RING[7] and RING[2].
RING = [
    (140.1271031, 35.6046899),
    (140.1274239, 35.6046233),
    (140.1273577, 35.6044124),
    (140.1270464, 35.6044777),
    (140.1270637, 35.6045311),
    (140.1270096, 35.6045426),
    (140.1269612, 35.6045529),
    (140.126969, 35.6045828),
    (140.1269887, 35.6046461),
    (140.1270834, 35.6046266),
    (140.1270908, 35.604651),
]

HALF_Z = 14.55  # the rectangle, 29.1 m along the heading
HALF_X = 12.04  # and 24.1 m across
WING = (-4.78, 5.89, HALF_Z, 24.0)  # x0, x1, z0, z1 of the entrance wing (PLATEAU: x −4.78…5.89, to z 24.0)
PODIUM = 4.0  # top of the stone base (石垣) above the origin
WING_HALF = 3.8  # the entrance block's half width on the wing's base (assumed from a photograph, see below)

# The keep's tiers: (half along Z, half along X, wall foot, eave, overhang of the eave). Plans from
# the floor areas: 1F 517 m² ≈ 22.6 x 22.8 m; the 2nd 469 m²; the 3rd 299 m²; the 5th 128 m²
# ≈ 11.0 x 11.6 m. Heights: ratios read off Commons' Chiba_City_Folk_Museum_20111210.jpg, scaled to
# the 30.6 m of PLATEAU.
KEEP_Z = 2.6  # the keep stands to the west on the base; the east end is the flat roof of the 収蔵棟
TIERS = [
    (11.3, 11.4, PODIUM, 8.6, 2.1),
    (9.9, 10.0, 11.6, 14.4, 1.9),
    (7.8, 8.0, 17.0, 19.6, 1.8),
    (5.5, 5.8, 21.2, 24.6, 2.1),
]
LIFT = 0.85  # the eaves' corners turn up (反り)
FASCIA = 0.55  # the tiles' dark front edge under the eave
TOP_HIP = 26.9  # where the top roof's hips end and its gable (入母屋) begins
RIDGE = 28.9
SOFFIT_RISE = 1.0  # the underside of an eave rises this much from its edge to the wall (軒裏)
BALCONY = 1.1  # the 廻縁 round the top tier, out from its walls


def to_model(lon, lat):
    """lon/lat -> model (x, z), the inverse of landmarks.py model_to_lonlat."""
    east = (lon - ORIGIN[0]) * 111_320.0 * math.cos(math.radians(lat))
    north = (lat - ORIGIN[1]) * 110_540.0
    h = math.radians(HEADING)
    z = east * math.sin(h) + north * math.cos(h)
    x = -east * math.cos(h) + north * math.sin(h)
    return (x, z)


def wind_up(outline):
    """Order an (x, z) outline so that a face through it points +Y (Builder.prism's convention)."""
    n = len(outline)
    s = sum(outline[i][0] * outline[(i + 1) % n][1] - outline[(i + 1) % n][0] * outline[i][1] for i in range(n))
    return list(outline) if s < 0 else list(reversed(outline))


def rect(hz, hx, cz=0.0):
    return wind_up([(hx, cz + hz), (-hx, cz + hz), (-hx, cz - hz), (hx, cz - hz)])


def grow(quad, d):
    """A convex (x, z) outline with every edge moved `d` metres outward (wound up as rect())."""
    pts = wind_up(quad)
    n = len(pts)
    lines = []
    for i in range(n):
        (ax, az), (bx, bz) = pts[i], pts[(i + 1) % n]
        ex, ez = bx - ax, bz - az
        length = math.hypot(ex, ez)
        nx, nz = -ez / length, ex / length  # outward for this winding
        lines.append(((ax + nx * d, az + nz * d), (ex, ez)))
    out = []
    for i in range(n):
        (p, r), (q, t) = lines[i - 1], lines[i]
        cross = r[0] * t[1] - r[1] * t[0]
        k = ((q[0] - p[0]) * t[1] - (q[1] - p[1]) * t[0]) / cross
        out.append((p[0] + r[0] * k, p[1] + r[1] * k))
    return out


def face_toward(b, pts, part, want, uvs=None):
    """One planar face, flipped if needed so that its normal points along `want`."""
    nrm = (Vector(pts[1]) - Vector(pts[0])).cross(Vector(pts[-1]) - Vector(pts[0]))
    if nrm.dot(Vector(want)) < 0:
        pts = list(reversed(pts))
        uvs = list(reversed(uvs)) if uvs else None
    b.face(pts, part, uvs)


def roof_uv(p, origin, along, up_slope):
    """World-unit UVs on a roof plane: u along the eave, v up the slope (cc_roof.jpg is 3 m)."""
    d = Vector(p) - Vector(origin)
    return (d.dot(along) / 3.0, d.dot(up_slope) / 3.0)


def skirt(b, lower, y_eave, upper, y_top, lift, part, edge_part, ridge_part):
    """A tier's roof: from the eave outline `lower` (corners raised by `lift`) up to the walls of the
    tier above (`upper`, at y_top), with the fascia under the eave and a ridge on each hip.

    `lower` and `upper` are (x, z) outlines wound alike (rect()), corner i of one under corner i of
    the other.
    """
    n = len(lower)
    centre = Vector((sum(p[0] for p in lower) / n, 0, sum(p[1] for p in lower) / n))
    for i in range(n):
        j = (i + 1) % n
        c0 = Vector((lower[i][0], y_eave + lift, lower[i][1]))
        c1 = Vector((lower[j][0], y_eave + lift, lower[j][1]))
        m = (c0 + c1) / 2
        m.y = y_eave
        u0 = Vector((upper[i][0], y_top, upper[i][1]))
        u1 = Vector((upper[j][0], y_top, upper[j][1]))
        along = (c1 - c0).normalized()
        out = Vector((m.x - centre.x, 0, m.z - centre.z)).normalized()
        up_slope = ((u0 + u1) / 2 - m).normalized()
        for tri in ((c0, m, u0), (m, u1, u0), (m, c1, u1)):
            face_toward(b, tri, part, out + Vector((0, 2, 0)), [roof_uv(p, m, along, up_slope) for p in tri])
        # the fascia: the tiles' dark front edge, FASCIA deep, following the turned-up corners
        drop = Vector((0, FASCIA, 0))
        for a, c in ((c0, m), (m, c1)):
            face_toward(b, [a - drop, c - drop, c, a], edge_part, out)
        # the hip's ridge (隅棟), from the turned-up corner to the wall above
        b.beam(c0, u0, 0.32, 0.22, ridge_part, normal=(0, 1, 0))
    return centre


def soffit(b, wall, eave, y, lift, part):
    """The underside of the eave (軒裏): white, from the eave's edge (y, its corners raised by `lift`)
    up to the wall, SOFFIT_RISE higher. Why sloped and not flat: seen from the ground a flat one is
    edge-on and the roofs read as thin plates; the photographs show a broad white band under each."""
    n = len(wall)
    for i in range(n):
        j = (i + 1) % n
        top = y + SOFFIT_RISE
        ei = Vector((eave[i][0], y + lift, eave[i][1]))
        ej = Vector((eave[j][0], y + lift, eave[j][1]))
        em = (ei + ej) / 2
        em.y = y
        wi = Vector((wall[i][0], top, wall[i][1]))
        wj = Vector((wall[j][0], top, wall[j][1]))
        wm = (wi + wj) / 2
        out = Vector(
            (
                (eave[i][0] + eave[j][0]) / 2 - (wall[i][0] + wall[j][0]) / 2,
                0,
                (eave[i][1] + eave[j][1]) / 2 - (wall[i][1] + wall[j][1]) / 2,
            )
        )
        for quad in ((ei, em, wm, wi), (em, ej, wj, wm)):
            face_toward(b, list(quad), part, out - Vector((0, 3, 0)) * out.length / 3)


def gable(b, base_c, out, width, height, depth, y0, wall_part, edge_part, roof_part):
    """A 千鳥破風: a triangular gable `width` wide and `height` high facing `out` (unit, horizontal) at
    base_c (x, z) on a roof at y0, its two roof slabs running `depth` back into the roof behind."""
    o = Vector((out[0], 0, out[1])).normalized()
    side = Vector((-o.z, 0, o.x))
    c = Vector((base_c[0], y0, base_c[1]))
    left, right, apex = c - side * (width / 2), c + side * (width / 2), c + Vector((0, height, 0))
    face_toward(b, [left, right, apex], wall_part, o)
    back = -o * depth
    hang = 0.5  # the slabs reach out past the gable's face (the 破風 board's overhang)
    for edge in (left, right):
        lo = edge + o * hang - Vector((0, 0.15, 0)) + (edge - c).normalized() * 0.4
        hi = apex + o * hang + Vector((0, 0.25, 0))
        pts = [lo, hi, hi + back - o * hang, lo + back - o * hang]
        along = (hi - lo).normalized()
        face_toward(
            b, pts, roof_part, (edge - c).normalized() + Vector((0, 1.5, 0)), [roof_uv(p, lo, -o, along) for p in pts]
        )
        # the 破風板: a dark board along the gable's edge
        b.beam(lo, hi, 0.4, 0.25, edge_part, normal=o)


def build_chiba_castle(L):
    modes = ["nightGlow"]
    pal = L.Palette(modes)

    def glow(k):
        return {"nightGlow": {"emission": (0.16 * k, 0.15 * k, 0.13 * k, 1.0), "strength": 1.0}}

    pal.add("CC_Wall", glow(1.0), color=0xFFFFFF, tex="cc_wall.jpg", roughness=0.85)
    pal.add("CC_Plaster", glow(1.0), color=0xEDEDE7, roughness=0.85)
    pal.add("CC_Roof", color=0xFFFFFF, tex="cc_roof.jpg", roughness=0.55, metallic=0.1)
    pal.add("CC_RoofEdge", color=0x4C525A, roughness=0.6)
    pal.add("CC_Ridge", color=0x4A5058, roughness=0.6)
    pal.add("CC_Stone", color=0xFFFFFF, tex="cc_stone.jpg", roughness=0.9)
    pal.add("CC_Deck", color=0xA9A8A2, roughness=0.9)
    pal.add("CC_Rail", color=0x8E3B2C, roughness=0.6)
    pal.add("CC_Fence", color=0x9EA2A6, metallic=0.5, roughness=0.5)
    pal.add("CC_Shachi", color=0x56604E, metallic=0.6, roughness=0.45)
    pal.add("CC_Door", color=0x3A3A3A, roughness=0.7)

    near = L.Builder("ChibaCastle_Near")
    # the stone base over PLATEAU's rectangle, its faces battered in by 0.4 m, and the wing's base
    base = rect(HALF_Z, HALF_X)
    top = rect(HALF_Z - 0.4, HALF_X - 0.4)
    n = len(base)
    for i in range(n):
        j = (i + 1) % n
        pts = [
            (base[i][0], -3.0, base[i][1]),
            (base[j][0], -3.0, base[j][1]),
            (top[j][0], PODIUM, top[j][1]),
            (top[i][0], PODIUM, top[i][1]),
        ]
        seg = math.dist(base[i], base[j])
        out = ((base[i][0] + base[j][0]) / 2, 0, (base[i][1] + base[j][1]) / 2)
        face_toward(near, pts, "CC_Stone", out, [(0, -1.0), (seg / 6, -1.0), (seg / 6, PODIUM / 3), (0, PODIUM / 3)])
    near.face([(x, PODIUM, z) for x, z in top], "CC_Deck", [(x / 4, z / 4) for x, z in top])
    x0, x1, z0, z1 = WING
    wing = wind_up([(x1, z1), (x0, z1), (x0, z0), (x1, z0)])
    near.prism(wing, -3.0, PODIUM - 0.6, "CC_Stone", uv_side=(6.0, -1.0, 3.0))

    # the keep: walls, the roof of each tier up to the walls of the next, the soffits
    walls = []
    for k, (hz, hx, y0, y1, over) in enumerate(TIERS):
        w = rect(hz, hx, KEEP_Z)
        walls.append(w)
        near.prism(w, y0, y1 + SOFFIT_RISE, "CC_Wall", uv_side=(4.0, y0 - 0.3, 4.0))
        eave = rect(hz + over, hx + over, KEEP_Z)
        soffit(near, w, eave, y1 - FASCIA + 0.02, LIFT, "CC_Plaster")
        if k + 1 < len(TIERS):
            nz, nx, ny0 = TIERS[k + 1][0], TIERS[k + 1][1], TIERS[k + 1][2]
            skirt(near, eave, y1, rect(nz, nx, KEEP_Z), ny0, LIFT, "CC_Roof", "CC_RoofEdge", "CC_Ridge")
    # the top roof (入母屋): hips from the eave to TOP_HIP, then a gable roof with its ridge along Z
    hz, hx, _, y1, over = TIERS[-1]
    eave = rect(hz + over, hx + over, KEEP_Z)
    hip_top = rect(hz - 0.6, hx * 0.62, KEEP_Z)
    skirt(near, eave, y1, hip_top, TOP_HIP, LIFT, "CC_Roof", "CC_RoofEdge", "CC_Ridge")
    gz, gx = hz - 0.6, hx * 0.62
    for s in (1, -1):
        pts = [
            (s * gx, TOP_HIP, KEEP_Z + gz + 0.6),
            (s * gx, TOP_HIP, KEEP_Z - gz - 0.6),
            (0.0, RIDGE, KEEP_Z - gz - 0.6),
            (0.0, RIDGE, KEEP_Z + gz + 0.6),
        ]
        along = Vector((0, 0, 1))
        up_slope = (Vector(pts[3]) - Vector(pts[0])).normalized()
        face_toward(near, pts, "CC_Roof", (s, 1.2, 0), [roof_uv(p, pts[0], along, up_slope) for p in pts])
    for s in (1, -1):
        zg = KEEP_Z + s * gz
        face_toward(near, [(gx, TOP_HIP, zg), (-gx, TOP_HIP, zg), (0.0, RIDGE - 0.2, zg)], "CC_Plaster", (0, 0, s))
        for e in (gx, -gx):
            near.beam(
                Vector((e * 1.08, TOP_HIP - 0.2, zg + s * 0.5)),
                Vector((0.0, RIDGE + 0.15, zg + s * 0.5)),
                0.45,
                0.3,
                "CC_RoofEdge",
                normal=(0, 0, s),
            )
    near.beam(
        Vector((0.0, RIDGE + 0.2, KEEP_Z - gz - 0.8)),
        Vector((0.0, RIDGE + 0.2, KEEP_Z + gz + 0.8)),
        0.6,
        0.55,
        "CC_Ridge",
    )
    # the shachihoko on the ridge's ends: a body and a raised tail, up to PLATEAU's 30.6 m
    for s in (1, -1):
        zc = KEEP_Z + s * (gz + 0.5)
        near.beam(Vector((0.0, RIDGE + 0.45, zc)), Vector((0.0, HEIGHT - 0.6, zc - s * 0.35)), 0.55, 0.75, "CC_Shachi")
        near.beam(
            Vector((0.0, HEIGHT - 0.7, zc - s * 0.35)), Vector((0.0, HEIGHT, zc + s * 0.15)), 0.35, 0.5, "CC_Shachi"
        )

    # 千鳥破風: a large one in the middle of the 1st roof's long faces, two small ones on the 2nd
    hz0, hx0, _, y10, ov0 = TIERS[0]
    for s in (1, -1):
        gable(
            near,
            (0.0, KEEP_Z + s * (hz0 + ov0 - 1.2)),
            (0, s),
            11.5,
            4.6,
            4.5,
            y10 + 0.15,
            "CC_Plaster",
            "CC_RoofEdge",
            "CC_Roof",
        )
        gable(
            near,
            (s * (hx0 + ov0 - 1.2), KEEP_Z),
            (s, 0),
            7.0,
            2.6,
            3.5,
            y10 + 0.15,
            "CC_Plaster",
            "CC_RoofEdge",
            "CC_Roof",
        )
    hz1, hx1, _, y11, ov1 = TIERS[1]
    for s in (1, -1):
        for x in (-4.2, 4.2):
            gable(
                near,
                (x, KEEP_Z + s * (hz1 + ov1 - 1.0)),
                (0, s),
                4.6,
                2.1,
                3.0,
                y11 + 0.15,
                "CC_Plaster",
                "CC_RoofEdge",
                "CC_Roof",
            )
        gable(
            near,
            (s * (hx1 + ov1 - 1.0), KEEP_Z),
            (s, 0),
            4.6,
            2.1,
            3.0,
            y11 + 0.15,
            "CC_Plaster",
            "CC_RoofEdge",
            "CC_Roof",
        )

    # the 廻縁 round the top tier: its deck, the red-brown 高欄 and the tall wire fence's frame
    y_deck = TIERS[-1][2]
    deck = rect(hz + BALCONY, hx + BALCONY, KEEP_Z)
    near.prism(deck, y_deck - 0.35, y_deck, "CC_RoofEdge", cap_top="CC_Deck")
    for i in range(4):
        a, c = Vector((deck[i][0], y_deck, deck[i][1])), Vector((deck[(i + 1) % 4][0], y_deck, deck[(i + 1) % 4][1]))
        run = c - a
        posts = max(2, round(run.length / 1.8))
        for k in range(posts + 1):
            p = a + run * (k / posts)
            near.beam(p, p + Vector((0, 1.0, 0)), 0.12, 0.12, "CC_Rail")
            near.beam(p + Vector((0, 1.0, 0)), p + Vector((0, 2.4, 0)), 0.05, 0.05, "CC_Fence")
        for h, part, size in ((1.0, "CC_Rail", 0.14), (0.45, "CC_Rail", 0.08), (2.4, "CC_Fence", 0.05)):
            near.beam(a + Vector((0, h, 0)), c + Vector((0, h, 0)), size, size, part, normal=(0, 1, 0))

    # the entrance wing: a one-storey block on the wing's stone base, narrower than PLATEAU's wing
    # (the photograph from the 県庁 shows the block about a third of the keep's face wide, and the
    # 施設概要 gives the entrance block 52 m² a floor), under a gable roof facing +Z with a white
    # gable (the photograph: a 切妻 front with concave slopes, drawn here with straight ones)
    wy0, wy1 = PODIUM - 0.6, PODIUM + 3.4
    cx, half = (x0 + x1) / 2, WING_HALF
    block = wind_up([(cx + half, z1), (cx - half, z1), (cx - half, z0), (cx + half, z0)])
    near.prism(block, wy0, wy1, "CC_Wall", uv_side=(4.0, wy0, 4.0))
    near.face([(x, PODIUM - 0.6, z) for x, z in wing], "CC_Deck")
    eave_x, ridge_y, front_z = half + 0.9, wy1 + 2.6, z1 + 0.9
    for sx in (1, -1):
        pts = [
            (cx + sx * eave_x, wy1 - 0.1, front_z),
            (cx + sx * eave_x, wy1 - 0.1, z0 - 0.5),
            (cx, ridge_y, z0 - 0.5),
            (cx, ridge_y, front_z),
        ]
        along = Vector((0, 0, 1))
        up_slope = (Vector(pts[3]) - Vector(pts[0])).normalized()
        face_toward(near, pts, "CC_Roof", (sx, 1.2, 0), [roof_uv(p, pts[0], along, up_slope) for p in pts])
        face_toward(near, pts, "CC_Plaster", (-sx, -1.2, 0))  # its underside
        near.beam(
            Vector((cx + sx * eave_x, wy1 - 0.2, front_z + 0.05)),
            Vector((cx, ridge_y + 0.15, front_z + 0.05)),
            0.45,
            0.3,
            "CC_RoofEdge",
            normal=(0, 0, 1),
        )
    face_toward(
        near,
        [(cx + half, wy1, z1 + 0.3), (cx - half, wy1, z1 + 0.3), (cx, ridge_y - 0.3, z1 + 0.3)],
        "CC_Plaster",
        (0, 0, 1),
    )
    near.beam(Vector((cx, ridge_y + 0.2, z0 - 0.5)), Vector((cx, ridge_y + 0.2, front_z)), 0.5, 0.45, "CC_Ridge")
    door = [
        (cx - 1.2, wy0, z1 + 0.03),
        (cx + 1.2, wy0, z1 + 0.03),
        (cx + 1.2, wy0 + 2.5, z1 + 0.03),
        (cx - 1.2, wy0 + 2.5, z1 + 0.03),
    ]
    face_toward(near, door, "CC_Door", (0, 0, 1))

    # far: the base, the four tiers as boxes with sloped roofs, the gable roof on top
    pal.add("CC_FarWall", glow(0.8), color=0xE6E6E0, roughness=0.85)
    pal.add("CC_FarRoof", color=0x60666E, roughness=0.6)
    pal.add("CC_FarStone", color=0x84827C, roughness=0.9)
    far = L.Builder("ChibaCastle_Far")
    far.prism(base, -3.0, PODIUM, "CC_FarStone", cap_top="CC_FarStone")
    for k, (fz, fx, y0, y1, over) in enumerate(TIERS):
        far.prism(rect(fz, fx, KEEP_Z), y0, y1, "CC_FarWall")
        lower = rect(fz + over, fx + over, KEEP_Z)
        if k + 1 < len(TIERS):
            nz, nx, ny0 = TIERS[k + 1][0], TIERS[k + 1][1], TIERS[k + 1][2]
            upper, ytop = rect(nz, nx, KEEP_Z), ny0
        else:
            upper, ytop = rect(fz - 0.6, fx * 0.62, KEEP_Z), TOP_HIP
        for i in range(4):
            j = (i + 1) % 4
            pts = [
                (lower[i][0], y1, lower[i][1]),
                (lower[j][0], y1, lower[j][1]),
                (upper[j][0], ytop, upper[j][1]),
                (upper[i][0], ytop, upper[i][1]),
            ]
            mid = ((lower[i][0] + lower[j][0]) / 2, 1.0, (lower[i][1] + lower[j][1]) / 2 - KEEP_Z)
            face_toward(far, pts, "CC_FarRoof", mid)
    for s in (1, -1):
        pts = [
            (s * gx, TOP_HIP, KEEP_Z + gz),
            (s * gx, TOP_HIP, KEEP_Z - gz),
            (0.0, RIDGE, KEEP_Z - gz),
            (0.0, RIDGE, KEEP_Z + gz),
        ]
        face_toward(far, pts, "CC_FarRoof", (s, 1, 0))
        face_toward(
            far,
            [(gx, TOP_HIP, KEEP_Z + s * gz), (-gx, TOP_HIP, KEEP_Z + s * gz), (0.0, RIDGE, KEEP_Z + s * gz)],
            "CC_FarWall",
            (0, 0, s),
        )
    far.prism(wing, -3.0, PODIUM - 0.6, "CC_FarStone", cap_top="CC_FarStone")
    far.prism(block, PODIUM - 0.6, wy1, "CC_FarWall", cap_top="CC_FarRoof")

    root = L.bpy.data.objects.new("ChibaCastle", None)
    L.SCENE.collection.objects.link(root)
    near_ob, far_ob = near.finish(pal, root), far.finish(pal, root)

    # The model's rectangle must land on PLATEAU's (heading and centre check).
    corners = [L.model_to_lonlat(ORIGIN, HEADING, x, z) for x, z in rect(HALF_Z, HALF_X)]
    worst = max(
        min(
            math.hypot((lon - plon) * 111_320.0 * math.cos(math.radians(lat)), (lat - plat) * 110_540.0)
            for plon, plat in RING
        )
        for lon, lat in corners
    )
    L.log("corner_check", worstMetres=round(worst, 2))
    assert worst < 0.8, worst

    # What PLATEAU's box is hidden by: its own outline grown 0.6 m (its rectangle is skewed by up to
    # 0.6 m against the model's, and a wall left a hair outside stood through the model's roofs).
    def lonlat(ring):
        return [[round(c, 7) for c in L.model_to_lonlat(ORIGIN, HEADING, x, z)] for x, z in ring]

    main = grow([to_model(*p) for p in RING[:4]], 0.6)
    wing_ring = grow([(x1, z1), (x0, z1), (x0, z0 - 0.3), (x1, z0 - 0.3)], 0.5)
    footprint, wing_ring = lonlat(main), lonlat(wing_ring)
    meta = {
        "id": "chiba_castle",
        "name": "千葉城（千葉市立郷土博物館）",
        "lon": ORIGIN[0],
        "lat": ORIGIN[1],
        "heading": HEADING,
        "baseHeight": BASE,
        "height": HEIGHT,
        "farDistance": 900,
        "footprint": footprint,
        "extraFootprints": [wing_ring],
        "solid": True,
        "plateau": [
            {
                "gmlId": PLATEAU_GML_ID,
                "hide": True,
                "note": (
                    "PLATEAU 千葉市 2024 LOD1 の郷土博物館（measuredHeight 30.6 m、箱は 18.1 m）。"
                    "西の玄関棟の張り出しは extraFootprints の輪で隠し、模型が描く"
                ),
            }
        ],
        "sources": [
            L.SOURCES["osm"],
            "出典：国土交通省 PLATEAU 3D都市モデル（2024 年度 千葉市 LOD1）を加工して作成（PDL1.0）",
            "出典：千葉市立郷土博物館「施設概要」（構造・階数・面積）",
        ],
        "lightModes": [{"id": "nightGlow", "name": "公園の外灯の照り返し（定時のライトアップは確認できず）"}],
        "lightSchedule": {
            "source": "仮定（郷土博物館の天守の定時のライトアップは一次情報で見つからない）",
            "on": "sunset",
            "off": "24:00",
            "after": "nightGlow",
        },
    }
    return root, near_ob, far_ob, pal, meta


BUILDERS = {
    "chiba_castle": build_chiba_castle,
}

_LAWN = to_model(140.12716, 35.6039)  # the park's lawn south of the keep (views/chiba.json chiba-castle)
_EAST = to_model(140.12805, 35.6043)  # the car park east of it (chiba-castle-east)
PREVIEW_VIEWS = {
    "chiba_castle": {
        "lawn": ((_LAWN[0], 1.6, _LAWN[1]), (0.0, 14.0, 0.0), 30, (1200, 900)),
        "east": ((_EAST[0], 1.6, _EAST[1]), (0.0, 14.0, 0.0), 30, (1200, 900)),
        "west": ((0.0, 12.0, 60.0), (0.0, 14.0, 0.0), 30, (1200, 900)),
        "far": ((-600.0, 40.0, 400.0), (0.0, 15.0, 0.0), 120, (900, 700)),
    },
}
