# 千葉ポートタワー (千葉市中央区中央港1丁目, in 千葉ポートパーク) at its real size, for TOKYO OPEN DRIVE.
# Registered in scripts/blender/landmarks.py LANDMARK_MODULES, which calls build(L) with itself as L
# (Builder / Palette / export / previews):
#
#   blender --background --factory-startup --python-exit-code 1 \
#     --python scripts/blender/landmarks.py -- public/models/chiba_port_tower.glb [preview-dir]
#
# Facts, their sources and how each was measured: knowledge/chiba-port-tower-blender.md. In short:
#   - tower: 125.15 m (Wikipedia; the operator's guide says 塔体高 125.20 m), lightning rod to
#     137.25 m, a rhombus of 15.12 m sides (guide) whose angles are 60° / 120° (PLATEAU LOD1 ring
#     60.1° / 120.4°, OSM way 604291866 62° / 118°), the long diagonal on bearing 50.1°;
#   - half-mirror glass, 5,571 panes of 1,375 x 875 mm (guide): 11 panes per face; a dark line every
#     4 rows (3.5 m) measured on a Commons photograph, where the clear observation floors take three
#     bands (107.65–118.15 m) under two bands of mirror glass. The guide gives the floors as 2F 105 /
#     3F 109 / 4F 113 m (4 m apart), which the photograph's 3.5 m grid does not show;
#   - the triangular podium round its foot (OSM way 23991447, the toe of its lawn slopes): a white
#     wall on the north edge, the paved deck at T.P. 8.7 m (DEM5B reads 8.1–8.6 m on it, 3.3–3.6 m
#     round it), lawn slopes down the other two sides, the white railing along the deck's edge
#     (GSI seamless aerial photograph) and five small pavilions on it (PLATEAU LOD1 boxes).
# Nothing is copied from a photograph's pixels; no logo or operator name is drawn.
#
# Coordinates as the other landmarks: +Y up, metres, origin on the ground (T.P. 3.8 m) at the
# centre of the rhombus, +Z = heading (the long diagonal, bearing 50.1°), +X its left (bearing
# 320.1°). Night: Day_<part> plus Light_<mode>_<part> per mode.
import math

from mathutils import Vector

ORIGIN = (140.0978539, 35.6004131)  # centroid of the PLATEAU LOD1 ring (bldg_16d00a9e…)
HEADING = 50.1  # bearing of the long diagonal (PLATEAU ring; OSM's is 49.8°)
BASE = 3.8  # T.P. of y = 0: GSI DEM5B on the streets round the podium is 3.3–3.6 m, PLATEAU's base 4.2 m

SIDE = 15.12
HALF_LONG = SIDE * math.cos(math.radians(30))  # 13.094 m to the acute corners (±z)
HALF_SHORT = SIDE * math.sin(math.radians(30))  # 7.56 m to the obtuse corners (±x)
HEIGHT = 125.15
ROD_TOP = 137.25
BAND = 3.5  # 4 rows of 0.875 m panes
OBS = (HEIGHT - 5 * BAND, HEIGHT - 2 * BAND)  # 107.65–118.15 m: the observation floors' clear glass
GLASS_TILE = (SIDE, 8 * BAND)  # pt_glass.jpg: one face by 8 bands (scripts/textures/port_tower_textures.py)
OBS_TILE = (SIDE, OBS[1] - OBS[0])  # pt_obs.jpg: the three observation floors

DECK = 4.9  # deck top above y = 0 (T.P. 8.7 m), just above DEM5B's highest reading on it (8.6 m)
PAVILION_TOP = 8.0  # PLATEAU's boxes on the deck top out at T.P. 11.8 m

# The PLATEAU LOD1 ring of the tower (千葉市 2024, bldg_16d00a9e-65c2-41e7-8427-55f1947abf2c), for the
# check that the model's corners land on it.
PLATEAU_RING = [
    (140.0977445, 35.6003374),
    (140.0979068, 35.6003614),
    (140.097963, 35.6004863),
    (140.0978011, 35.6004671),
]
PLATEAU_GML_ID = "bldg_16d00a9e-65c2-41e7-8427-55f1947abf2c"

# The podium: OSM way 23991447 (© OpenStreetMap contributors, ODbL 1.0; kanto extract of
# 2026-12-18), the toe of the lawn slopes and the north wall. v0 → v1 is the north wall.
PODIUM_RING = [
    (140.0972999, 35.6004155),
    (140.0984432, 35.6005740),
    (140.0983218, 35.6002980),
    (140.0981605, 35.6002896),
    (140.0981266, 35.6002151),
    (140.0980927, 35.6001408),
    (140.0981938, 35.6000231),
    (140.0980567, 35.5997032),
]
# The deck's corners besides v0 and v1 above, read on the GSI seamless aerial photograph (z18,
# registered on the PLATEAU ring to 0.4 m): the bend of the east railing, then the south apex where
# the two railings meet.
DECK_BEND = (140.0981940, 35.6004191)
DECK_APEX = (140.0979929, 35.5999350)

# Five pavilions on the deck (PLATEAU LOD1 2024: bldg_cbfddad3…, e4c9f70d…, 8d4d85c2…, 17f1a20b…,
# 3118a798…, each about 2.2 x 4.4 m), hidden in PLATEAU with the podium and drawn here.
PAVILIONS = [
    [(140.098024, 35.6001066), (140.0980013, 35.6001134), (140.0980163, 35.6001469), (140.0980391, 35.60014)],
    [(140.0980627, 35.6001946), (140.09804, 35.6002014), (140.098055, 35.6002349), (140.0980777, 35.600228)],
    [(140.0980896, 35.6002567), (140.0980669, 35.6002636), (140.0980819, 35.600297), (140.0981046, 35.6002902)],
    [(140.0980413, 35.6001497), (140.0980185, 35.6001565), (140.0980336, 35.60019), (140.0980563, 35.6001831)],
    [(140.0979941, 35.6000411), (140.0979714, 35.6000479), (140.0979864, 35.6000813), (140.0980092, 35.6000745)],
]

M_LAT = 110_540.0  # as landmarks.py


def to_model(lon, lat):
    """lon/lat -> model (x, z), the inverse of landmarks.py model_to_lonlat."""
    east = (lon - ORIGIN[0]) * 111_320.0 * math.cos(math.radians(lat))
    north = (lat - ORIGIN[1]) * M_LAT
    h = math.radians(HEADING)
    z = east * math.sin(h) + north * math.cos(h)
    x = -east * math.cos(h) + north * math.sin(h)
    return (x, z)


def wind_up(outline):
    """Order an (x, z) outline so that a face through it points +Y (Builder.prism's convention)."""
    n = len(outline)
    s = sum(outline[i][0] * outline[(i + 1) % n][1] - outline[(i + 1) % n][0] * outline[i][1] for i in range(n))
    return list(outline) if s < 0 else list(reversed(outline))


def rhombus(grow=0.0):
    """The tower's plan, `grow` metres out from each face, from the +Z (acute) corner round."""
    k = 1 + grow / (HALF_SHORT * math.cos(math.radians(30)))  # face offset → scale of the corners
    return wind_up([(0.0, HALF_LONG * k), (HALF_SHORT * k, 0.0), (0.0, -HALF_LONG * k), (-HALF_SHORT * k, 0.0)])


def face_toward(b, pts, part, want, uvs=None, smooth=False):
    """One planar face, flipped if needed so that its normal points along `want`."""
    nrm = (Vector(pts[1]) - Vector(pts[0])).cross(Vector(pts[-1]) - Vector(pts[0]))
    if nrm.dot(Vector(want)) < 0:
        pts = list(reversed(pts))
        uvs = list(reversed(uvs)) if uvs else None
    b.face(pts, part, uvs, smooth)


def lit(color, k=1.0, tex=None):
    return {"emission": (color[0] * k, color[1] * k, color[2] * k, 1.0), "strength": 1.0, "emit_tex": tex}


def closest_on_chain(chain, p):
    """(arc length along the polyline `chain`, point) of the point of `chain` closest to p."""
    best = (float("inf"), 0.0, chain[0])
    acc = 0.0
    for a, b in zip(chain, chain[1:], strict=False):
        ab = (b[0] - a[0], b[1] - a[1])
        seg = math.hypot(*ab)
        t = 0.0 if seg == 0 else max(0.0, min(1.0, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / seg**2))
        q = (a[0] + ab[0] * t, a[1] + ab[1] * t)
        d = math.dist(p, q)
        if d < best[0]:
            best = (d, acc + seg * t, q)
        acc += seg
    return best[1], best[2]


def chain_lengths(chain):
    acc = [0.0]
    for a, b in zip(chain, chain[1:], strict=False):
        acc.append(acc[-1] + math.dist(a, b))
    return acc


def slopes(b, top, toe, y_top, y_toe, part):
    """Lawn slope between the deck's edge `top` and the toe line `toe` (open polylines, same ends).

    Zipper by arc length: every toe vertex is placed at its closest point's arc length on the top
    chain, and triangles advance along whichever chain's next vertex comes first.
    """
    st = chain_lengths(top)
    stoe = [closest_on_chain(top, p)[0] for p in toe]
    stoe[0], stoe[-1] = 0.0, st[-1]
    i = j = 0
    while i < len(top) - 1 or j < len(toe) - 1:
        go_top = j == len(toe) - 1 or (i < len(top) - 1 and st[i + 1] <= stoe[j + 1])
        if go_top:
            tri = [(top[i][0], y_top, top[i][1]), (top[i + 1][0], y_top, top[i + 1][1]), (toe[j][0], y_toe, toe[j][1])]
            i += 1
        else:
            tri = [(top[i][0], y_top, top[i][1]), (toe[j + 1][0], y_toe, toe[j + 1][1]), (toe[j][0], y_toe, toe[j][1])]
            j += 1
        area = (Vector(tri[1]) - Vector(tri[0])).cross(Vector(tri[2]) - Vector(tri[0])).length
        if area > 1e-6:
            face_toward(b, tri, part, (0, 1, 0), [(p[0] / 4, p[2] / 4) for p in tri])


def railing(b, a, c, inside, y, part, step=2.4):
    """White railing along a → c on the deck: posts, a top and a middle rail, and short cross-pieces
    inward (the pergola-like white band the aerial photograph shows along the deck's edge)."""
    pa, pc = Vector((a[0], y, a[1])), Vector((c[0], y, c[1]))
    run = pc - pa
    n = max(1, round(run.length / step))
    inward = Vector((-run.z, 0, run.x)).normalized()
    if inward.dot(Vector((inside[0] - a[0], 0, inside[1] - a[1]))) < 0:  # toward `inside` (the deck)
        inward = -inward
    for k in range(n + 1):
        p = pa + run * (k / n)
        b.beam(p, p + Vector((0, 1.15, 0)), 0.12, 0.12, part)
        b.beam(p + Vector((0, 1.15, 0)), p + Vector((0, 1.15, 0)) + inward * 1.2, 0.1, 0.08, part, normal=(0, 1, 0))
    for h in (0.55, 1.15):
        b.beam(pa + Vector((0, h, 0)), pc + Vector((0, h, 0)), 0.08, 0.1, part, normal=(0, 1, 0))
    back = Vector((0, 1.15, 0)) + inward * 1.2
    b.beam(pa + back, pc + back, 0.08, 0.1, part, normal=(0, 1, 0))


def build_chiba_port_tower(L):
    modes = ["observation", "lightsOut"]
    pal = L.Palette(modes)
    lamp = {"emission": (1.0, 0.02, 0.01, 1.0), "strength": 20.0}
    obs_light = {"emission": (1.0, 1.0, 1.0, 1.0), "strength": 0.9, "emit_tex": "pt_obs_night.png"}
    # Half-mirror glass: fully metallic panes (pt_glass_mr.png, PANE_METALLIC), so a face is only the
    # sky it reflects, tinted by the base colour, and takes no diffuse light; the two faces seen at
    # once differ as the skies they reflect do. The map makes the frames duller and varies the panes.
    pal.add("PT_Glass", color=0xFFFFFF, tex="pt_glass.jpg", rough_tex="pt_glass_mr.png", roughness=1.0, metallic=1.0)
    pal.add("PT_Obs", {"observation": obs_light}, color=0xFFFFFF, tex="pt_obs.jpg", roughness=0.18, metallic=0.25)
    pal.add("PT_Frame", color=0x4E555C, metallic=0.6, roughness=0.4)
    # the coping round the roof: a light line against the sky in the photographs (Commons 20111028c)
    pal.add("PT_Coping", color=0xC4C8CC, metallic=0.5, roughness=0.35)
    pal.add("PT_Roof", color=0x8C8C8A, roughness=0.85)
    pal.add("PT_Mast", color=0xB4B8BC, metallic=0.5, roughness=0.45)
    pal.add("PT_AviationLamp", {m: lamp for m in modes}, color=0x601010, roughness=0.3)
    pal.add("PT_Wall", color=0xD6D4CE, roughness=0.8)
    entrance = lit((1.0, 0.86, 0.66), 0.5)
    pal.add("PT_WallGlass", {"observation": entrance}, color=0x3A4652, metallic=0.5, roughness=0.2)
    pal.add("PT_Deck", color=0xA8A39A, roughness=0.9)
    pal.add("PT_Grass", color=0x5D7438, roughness=0.95, two_sided=True)
    pal.add("PT_Rail", color=0xEEEEEA, roughness=0.6)

    near = L.Builder("ChibaPortTower_Near")
    outline = rhombus()
    # shaft: mirror glass to the observation floors, the clear floors, two bands of mirror above
    near.prism(outline, -1.0, OBS[0], "PT_Glass", uv_side=(GLASS_TILE[0], OBS[0], GLASS_TILE[1]))
    near.prism(outline, OBS[0], OBS[1], "PT_Obs", uv_side=(OBS_TILE[0], OBS[0], OBS_TILE[1]))
    near.prism(outline, OBS[1], HEIGHT, "PT_Glass", uv_side=(GLASS_TILE[0], OBS[1], GLASS_TILE[1]))
    # the corner mullions (dark, as the photographs) and the coping round the roof
    for x, z in outline:
        near.beam(Vector((x, -1.0, z)), Vector((x, HEIGHT, z)), 0.22, 0.22, "PT_Frame", normal=(x, 0, z))
    near.prism(rhombus(0.08), HEIGHT - 0.35, HEIGHT + 0.25, "PT_Coping", cap_top="PT_Coping")
    near.prism(rhombus(-0.6), HEIGHT + 0.25, HEIGHT + 0.3, "PT_Roof", cap_top="PT_Roof")
    # roof: handrail, two equipment boxes, the lattice-less mast and its lightning rod
    rail = rhombus(-0.5)
    for (x0, z0), (x1, z1) in zip(rail, rail[1:] + rail[:1], strict=True):
        near.beam(Vector((x0, HEIGHT + 1.35, z0)), Vector((x1, HEIGHT + 1.35, z1)), 0.06, 0.06, "PT_Mast")
    near.box((0.0, HEIGHT + 1.2, 3.0), (2.4, 1.8, 3.2), "PT_Roof")
    near.box((1.5, HEIGHT + 0.9, -4.5), (1.6, 1.2, 1.6), "PT_Roof")
    near.beam(Vector((0.0, HEIGHT + 0.3, -1.0)), Vector((0.0, 132.5, -1.0)), 0.35, 0.35, "PT_Mast")
    near.beam(Vector((0.0, 132.5, -1.0)), Vector((0.0, ROD_TOP, -1.0)), 0.08, 0.08, "PT_Mast")
    for y, half in ((130.0, 1.6), (131.6, 1.0)):  # cross-arms with small antennas (photographs)
        near.beam(Vector((-half, y, -1.0)), Vector((half, y, -1.0)), 0.08, 0.08, "PT_Mast")
    for side in (-1, 1):
        whip = Vector((side * 4.2, HEIGHT + 0.3, 0.0))
        near.beam(whip, whip + Vector((0, 2.9, 0)), 0.06, 0.06, "PT_Mast")
    for x, z in rhombus(-0.35):  # obstruction lamps on the four corners and the mast head
        near.box((x, HEIGHT + 0.55, z), (0.45, 0.45, 0.45), "PT_AviationLamp")
    near.box((0.0, 132.7, -1.0), (0.45, 0.45, 0.45), "PT_AviationLamp")

    # podium
    ring = [to_model(*p) for p in PODIUM_RING]
    a, b_, bend, apex = ring[0], ring[1], to_model(*DECK_BEND), to_model(*DECK_APEX)
    deck = wind_up([a, b_, bend, apex])
    near.face([(x, DECK, z) for x, z in deck], "PT_Deck", [(x / 4, z / 4) for x, z in deck])
    # north wall a → b_ (its outside is away from the apex), fascia, and the glazed band of the 1F
    wall_out = Vector((b_[1] - a[1], 0, -(b_[0] - a[0]))).normalized()
    if wall_out.dot(Vector((apex[0] - a[0], 0, apex[1] - a[1]))) > 0:
        wall_out = -wall_out
    pa, pb = Vector((a[0], 0, a[1])), Vector((b_[0], 0, b_[1]))
    top = DECK + 0.9
    inset = -wall_out * 0.3

    def at(p, y, shift=None):
        return p + Vector((0, y, 0)) + (shift if shift is not None else Vector())

    length = (pb - pa).length
    wall_uv = [(0, -0.25), (length / 4, -0.25), (length / 4, top / 4), (0, top / 4)]
    face_toward(near, [at(pa, -1.0), at(pb, -1.0), at(pb, top), at(pa, top)], "PT_Wall", wall_out, wall_uv)
    face_toward(near, [at(pa, top, inset), at(pb, top, inset), at(pb, top), at(pa, top)], "PT_Wall", (0, 1, 0))
    face_toward(
        near, [at(pa, top, inset), at(pb, top, inset), at(pb, DECK, inset), at(pa, DECK, inset)], "PT_Wall", -wall_out
    )
    g0, g1 = pa + (pb - pa) * 0.22 + wall_out * 0.04, pa + (pb - pa) * 0.78 + wall_out * 0.04
    face_toward(near, [at(g0, 0.6), at(g1, 0.6), at(g1, 3.6), at(g0, 3.6)], "PT_WallGlass", wall_out)
    # lawn slopes from the deck edge b_ → bend → apex → a down to the OSM toe v1 → v7 → v0
    slopes(near, [b_, bend, apex, a], ring[1:] + ring[:1], DECK, -0.6, "PT_Grass")
    middle = ((a[0] + b_[0] + apex[0]) / 3, (a[1] + b_[1] + apex[1]) / 3)
    railing(near, b_, bend, middle, DECK, "PT_Rail")
    railing(near, bend, apex, middle, DECK, "PT_Rail")
    railing(near, apex, a, middle, DECK, "PT_Rail")
    for pav in PAVILIONS:
        o = wind_up([to_model(*p) for p in pav])
        near.prism(o, DECK - 0.2, PAVILION_TOP, "PT_Wall", uv_side=(4.0, 0.0, 4.0), cap_top="PT_Roof")

    # far: the shaft in three parts and the podium as a block
    pal.add("PT_FarGlass", color=0x7096C0, metallic=1.0, roughness=0.12)  # pt_glass.jpg's tint, PANE_METALLIC
    pal.add("PT_FarObs", {"observation": lit((0.55, 0.47, 0.36))}, color=0x404C58, roughness=0.3)
    pal.add("PT_FarLamp", {m: lamp for m in modes}, color=0x601010, roughness=0.3)
    pal.add("PT_FarPodium", color=0xB8B4AA, roughness=0.9)
    far = L.Builder("ChibaPortTower_Far")
    far.prism(outline, -1.0, OBS[0], "PT_FarGlass")
    far.prism(outline, OBS[0], OBS[1], "PT_FarObs")
    far.prism(outline, OBS[1], HEIGHT, "PT_FarGlass", cap_top="PT_FarGlass")
    far.beam(Vector((0.0, HEIGHT, -1.0)), Vector((0.0, ROD_TOP, -1.0)), 0.4, 0.4, "PT_FarGlass")
    far.box((0.0, HEIGHT + 0.6, 0.0), (1.2, 1.2, 1.2), "PT_FarLamp")
    far.prism(deck, -1.0, DECK, "PT_FarPodium", cap_top="PT_FarPodium")

    root = L.bpy.data.objects.new("ChibaPortTower", None)
    L.SCENE.collection.objects.link(root)
    near_ob, far_ob = near.finish(pal, root), far.finish(pal, root)

    # The model's corners must land on PLATEAU's ring (heading and centre check).
    corners = [L.model_to_lonlat(ORIGIN, HEADING, x, z) for x, z in rhombus()]
    worst = max(
        min(
            math.hypot((lon - plon) * 111_320.0 * math.cos(math.radians(lat)), (lat - plat) * M_LAT)
            for plon, plat in PLATEAU_RING
        )
        for lon, lat in corners
    )
    L.log("corner_check", worstMetres=round(worst, 2))
    assert worst < 0.8, worst

    footprint = [[round(c, 7) for c in L.model_to_lonlat(ORIGIN, HEADING, x, z)] for x, z in rhombus(0.5)]
    meta = {
        "id": "chiba_port_tower",
        "name": "千葉ポートタワー",
        "lon": ORIGIN[0],
        "lat": ORIGIN[1],
        "heading": HEADING,
        "baseHeight": BASE,
        "height": HEIGHT,
        "farDistance": 1500,
        "footprint": footprint,
        "extraFootprints": [[list(p) for p in PODIUM_RING]],
        "solid": True,
        "plateau": [
            {
                "gmlId": PLATEAU_GML_ID,
                "hide": True,
                "note": (
                    "PLATEAU 千葉市 2024 LOD1 の塔（菱形、高さ 12.4 m の箱）。台座の 5 棟の小屋"
                    "（bldg_cbfddad3・e4c9f70d・8d4d85c2・17f1a20b・3118a798）は"
                    " extraFootprints の台座の輪で隠れ、模型が描く"
                ),
            }
        ],
        "sources": [
            L.SOURCES["osm"],
            "出典：国土交通省 PLATEAU 3D都市モデル（2024 年度 千葉市 LOD1）を加工して作成（PDL1.0）",
            "出典：国土地理院 数値標高モデル（5m メッシュ）・シームレス空中写真（台座の高さと形の計測）",
        ],
        "lightModes": [
            {"id": "observation", "name": "展望フロアの明かりと航空障害灯（営業中）"},
            {"id": "lightsOut", "name": "閉館後（航空障害灯のみ）"},
        ],
        "lightSchedule": {
            "source": (
                "千葉市 記者発表 2026-04-16「千葉ポートタワーは4月25日にグランドオープンします」の開館時間"
                "（冬季 10〜5 月 平日 9:00〜19:00・土日祝 9:00〜20:00、夏期 6〜9 月 9:00〜21:00）。"
                "冬季の時刻で書き、夏期の 21:00 と祝日は区別していない（予定表の書式に日付つきの時間帯が無い）。"
                "閉館後の展望フロアの消灯は仮定。季節のクリスマスツリーのイルミネーション（1987 年から 11 月下旬〜）は"
                "形・色の一次情報が無く描いていない"
            ),
            "on": "sunset",
            "off": "20:00",
            "rules": [{"mode": "lightsOut", "weekdays": [1, 2, 3, 4, 5], "from": "19:00", "to": "20:00"}],
            "after": "lightsOut",
        },
    }
    return root, near_ob, far_ob, pal, meta


BUILDERS = {
    "chiba_port_tower": build_chiba_port_tower,
}

# Review views (eye, target, lens mm, resolution): from the park (the reference photograph's spot,
# SE), from the north car park, the top, and far away (the far LOD).
_PARK = to_model(140.09861, 35.598713)  # where the reference photograph was taken (views/chiba.json, 160° / 200 m)
_NORTH = to_model(140.0978, 35.6016)  # the car park north of the podium
_EAST = to_model(140.0992, 35.6003)  # the plaza east of it
PREVIEW_VIEWS = {
    "chiba_port_tower": {
        "park": ((_PARK[0], 1.6, _PARK[1]), (0.0, 55.0, 0.0), 26, (900, 1200)),
        "north": ((_NORTH[0], 1.6, _NORTH[1]), (0.0, 30.0, 0.0), 24, (1200, 900)),
        "east": ((_EAST[0], 1.6, _EAST[1]), (0.0, 25.0, -20.0), 24, (1200, 900)),
        "top": ((-25.0, 128.0, 10.0), (0.0, 122.0, 0.0), 30, (1200, 900)),
        "far": ((-1200.0, 30.0, -300.0), (0.0, 60.0, 0.0), 120, (600, 900)),
    },
}
