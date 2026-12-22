# Japanese police cars for TOKYO OPEN DRIVE: the 白黒パトカー (無線警ら車) and the 覆面パトカー
# (交通取締用四輪車, unmarked with a hidden 反転式 beacon), on one mid-size RWD saloon body.
#
#   nix develop .#blender -c blender --background --factory-startup \
#     --python scripts/blender/police_car.py -- patrol [public/models/police_patrol.glb]
#   ... --python scripts/blender/police_car.py -- unmarked [public/models/police_unmarked.glb]
#
# Game coordinates (+Y up, nose toward +Z, ground at y = 0, the car's left = +X), exported with
# export_yup=False; the origin is the middle of the overall length (as ambulance.glb). The body is
# 4.91 × 1.80 × 1.455 m on a 2.92 m wheelbase with 215/55R17 tyres: the published size of the
# current patrol-car base saloon (knowledge/police-vehicles-blender.md); the light bar adds ~0.3 m.
#
# Nodes under the root (PolicePatrol / PoliceUnmarked, extras = dimensions and axles):
#   Body        everything fixed, one mesh. The patrol car's black and white, its lettering and the dirt of
#               both cars are in the skin's picture (scripts/textures/police_wear.py), laid on by
#               vehicle_layout.SALOON. Patrol: material PaintWhite carries the whole livery. Unmarked: one
#               Paint, a multiplier, so that the game can colour it.
#   WheelFL/FR/RL/RR  origin at the hub, axle along local X, right wheels mirrored in the mesh
#               (no negative scale), so every wheel spins forward with +rotation.x.
#   LightBar    (patrol) red light bar with the loudspeaker in its centre; origin on the roof pod.
#               昇降式: translate it +Y by extras.lightBarLift (its mast is modelled below it and
#               hides inside the pod and the cabin while lowered). Child empty "Siren".
#   HiddenBeacon  (unmarked) 反転式 red beacon: a roof lid whose underside carries the beacon.
#               Origin on the roof; rotation.x = 0 hides it (inside the roof), π raises it.
#   Siren       (unmarked) empty behind the grille, for positional siren audio.
# Beacon materials follow ambulance.glb: BeaconL (+X half) and BeaconR (−X half) flash alternately;
# on the patrol car they cover the light bar, the front lamps in the bumper and the rear-window
# lamps, on the unmarked car the grille lamps (前方集中式警光灯) and the halves of the hidden dome.
# Lamp materials keep car.glb's names (HeadLamp, TailLamp, IndicatorL/R, Reverse).
# No real emblem or wordmark: generic gold shield, "PATROL", made-up numbers.
import math
import os
import sys

import bmesh
import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import heavy_common as hc
from heavy_common import CAR, ROOT, Mesh, cut_end, cut_side, lamp, material, oblong, quad
from vehicle_layout import SALOON as LAYOUT

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
VARIANT = ARGS[0] if ARGS else "patrol"
if VARIANT not in ("patrol", "unmarked"):
    raise SystemExit(f"unknown variant {VARIANT!r} (patrol | unmarked)")
IS_PATROL = VARIANT == "patrol"
OUT = os.path.abspath(ARGS[1]) if len(ARGS) > 1 else os.path.join(ROOT, "public", "models", f"police_{VARIANT}.glb")
TEX = os.path.join(ROOT, "assets", "police_vehicles", "textures")

LENGTH, WIDTH, HEIGHT = 4.91, 1.80, 1.455
FRONT, REAR = LENGTH / 2, -LENGTH / 2
AXLE_F, AXLE_R = LAYOUT.wheels  # 0.955 m front overhang, 2.92 m wheelbase
TRACK = 0.775  # wheel centre from the centreline
WHEEL_R, ARCH_R = LAYOUT.hub_y, LAYOUT.arch  # 215/55R17
LIFT = 1.20  # 昇降式: the bar rises from ~1.8 m to ~3 m above the road
POD_Z = (-0.04, -0.62)  # lift housing on the roof
BAR_Z = -0.30
FLIP_Z = -0.50  # hidden beacon lid centre
SPOKES = 10  # as the wheel's picture has them (police_wear.py)

hc.start()

# ---------------------------------------------------------------- materials


def tex(name):
    return os.path.join(TEX, name)


def car(name):
    return os.path.join(CAR, name)


PAINT = "PaintWhite" if IS_PATROL else "Paint"
if IS_PATROL:
    material(PAINT, metallic=0.1, roughness=0.75, tex=tex("patrol_skin.jpg"), rough=tex("patrol_skin_rough.jpg"))
else:
    skin, rough = tex("saloon_paint.jpg"), tex("saloon_paint_rough.jpg")
    material(PAINT, 0x2B2F36, metallic=0.55, roughness=0.75, tex=skin, rough=rough)
material("Trim", 0xD8D8D8, roughness=0.72, tex=car("plastic.jpg"), tile=0.5)
material("Glass", metallic=0.35, roughness=0.08, tex=tex("saloon_glass.jpg"))
material("Chrome", 0xD9DDE2, metallic=1.0, roughness=0.18, tex=car("chrome.jpg"), tile=0.25)
material("Grille", roughness=0.55, tex=car("mesh.jpg"), tile=0.2)
material("HeadLamp", roughness=0.10, tex=car("lamp_front.jpg"), emissive=True)
material("TailLamp", roughness=0.12, tex=car("lamp_rear.jpg"), emissive=True)
for hand in "LR":
    material(f"Indicator{hand}", 0xC96A00, roughness=0.15, tex=car("lens.jpg"), emissive=0xFF8A00)
material("Reverse", 0xDADDE0, roughness=0.1, tex=car("lens.jpg"), emissive=0xFFFFFF)
material("Plate", roughness=0.45, tex=tex("patrol_plate.png" if IS_PATROL else "unmarked_plate.png"), clip=True)
material("Mirror", 0x9AA6B0, metallic=1.0, roughness=0.05)  # clean: the law wants it so
material("Wheel", metallic=0.25, roughness=0.6, tex=tex("saloon_wheel.jpg"))
for hand in "LR":
    lens = tex("patrol_lightbar.png" if IS_PATROL else "red_lens.png")
    material(f"Beacon{hand}", 0xD8141C, roughness=0.25, tex=lens, emissive=True)
if IS_PATROL:
    material("Speaker", roughness=0.6, tex=tex("patrol_speaker.png"))
    material("Badge", metallic=0.6, roughness=0.35, tex=tex("patrol_badge.png"), clip=True)
SKINS = (PAINT, "Glass")

# ---------------------------------------------------------------- the body's shape

# Piecewise-linear profiles along z; subdivision smooths them. The ends are flat here and bent by warp().
HALF_WIDTH = ((2.43, 0.70), (2.40, 0.80), (2.33, 0.850), (2.20, 0.872), (2.0, 0.884), (1.5, 0.890), (-1.6, 0.890),
              (-2.0, 0.882), (-2.25, 0.866), (-2.35, 0.84), (-2.41, 0.79), (-2.43, 0.70))  # fmt: skip
BOTTOM = ((2.43, 0.30), (2.40, 0.235), (2.33, 0.200), (2.20, 0.180), (1.6, 0.165), (-1.6, 0.165), (-2.0, 0.19),
          (-2.25, 0.23), (-2.35, 0.26), (-2.41, 0.31), (-2.43, 0.36))  # fmt: skip
SHOULDER = ((2.43, 0.735), (2.40, 0.775), (2.33, 0.805), (2.20, 0.828), (2.0, 0.848), (1.6, 0.880), (1.2, 0.912),
            (0.86, 0.938), (0.5, 0.952), (0.0, 0.966), (-0.5, 0.980), (-1.0, 0.996), (-1.5, 1.010), (-1.8, 1.016),
            (-2.1, 1.012), (-2.30, 0.998), (-2.40, 0.965), (-2.43, 0.92))  # fmt: skip
# The middle line: bonnet → windscreen (0.86 → −0.02) → roof → rear screen (−1.14 → −1.80) → boot lid.
TOP = ((2.43, 0.775), (2.40, 0.820), (2.33, 0.850), (2.20, 0.873), (2.0, 0.895), (1.6, 0.928), (1.2, 0.952),
       (0.95, 0.965), (0.86, 0.980), (0.72, 1.052), (0.55, 1.140), (0.36, 1.236), (0.18, 1.318), (0.0, 1.385),
       (-0.16, 1.428), (-0.36, 1.450), (-0.60, 1.455), (-0.82, 1.450), (-1.02, 1.432), (-1.18, 1.398), (-1.34, 1.332),
       (-1.50, 1.246), (-1.66, 1.152), (-1.80, 1.084), (-1.92, 1.064), (-2.10, 1.062), (-2.25, 1.060), (-2.33, 1.050),
       (-2.40, 1.015), (-2.43, 0.965))  # fmt: skip
STATIONS = sorted({z for z, _ in TOP} | {1.8, 1.4, -0.98, -2.0}, reverse=True)
# Half cross-section parts (segments each): underbody, rocker, side, shoulder, window, roof rail, top.
SEG = (3, 2, 5, 2, 2, 1, 4)
PART = [p for p, n in enumerate(SEG) for _ in range(n)]
NSEG = len(PART)
BELT_J = sum(SEG[:4])  # the beltline's vertex (a crisp shoulder)


def interp(table, z):
    pts = sorted(table)
    if z <= pts[0][0]:
        return pts[0][1]
    for (z0, v0), (z1, v1) in zip(pts, pts[1:], strict=False):
        if z <= z1:
            return v0 + (v1 - v0) * (z - z0) / (z1 - z0)
    return pts[-1][1]


def smoothstep(a, b, x):
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def bell(x, width):
    return math.exp(-((x / width) ** 2))


def section(z):
    """Right half (x ≥ 0) of the cross-section at z: NSEG + 1 points, bottom centre → top centre."""
    w, yb, ys, yt = (interp(t, z) for t in (HALF_WIDTH, BOTTOM, SHOULDER, TOP))
    g = min(1.0, max(0.0, yt - ys) / 0.4)  # 0 on bonnet and boot, 1 under the roof
    x5 = w - 0.05 - 0.19 * g  # tumblehome
    key = [
        (0.0, yb),
        (w - 0.12, yb),
        (w, yb + 0.12),
        (w + 0.010, ys - 0.10),
        (w - 0.030, ys),
        (x5, max(ys + 0.012, yt - 0.070)),
        (x5 - 0.045 - 0.08 * (1 - g), max(ys + 0.022, yt - 0.026)),
        (0.0, yt),
    ]
    pts = []
    for k, n in enumerate(SEG):
        (xa, ya), (xb, yb2) = key[k], key[k + 1]
        pts += [(xa + (xb - xa) * i / n, ya + (yb2 - ya) * i / n) for i in range(n)]
    return [*pts, key[-1]]


def warp(p):
    """Bend the loft's flat ends: from above the nose and the tail are bows, so the lamps look round the
    corner; from the side the nose leans back over the bumper and the boot lid ends in a lip."""
    x, y, z = p
    if z > 1.6:
        k = smoothstep(1.6, 2.40, z)
        p.z = z - k * (LAYOUT.bow[0] * (x / 0.93) ** 2 + 0.055 * smoothstep(0.62, 0.84, y))
    elif z < -1.9:
        k = smoothstep(-1.9, -2.40, z)
        p.z = z + k * (
            LAYOUT.bow[1] * (x / 0.93) ** 2 + 0.045 * smoothstep(0.60, 0.68, y) * (1 - smoothstep(0.9, 1.05, y))
        )
        p.y = y + 0.018 * smoothstep(-2.12, -2.36, z) * smoothstep(1.02, 1.05, y)


def sculpt(p):
    """The pressed lines of the sides, the bonnet and the boot lid."""
    x, y, z = p
    side = 1 if x > 0 else -1
    if abs(x) > 0.76 and 0.22 < y < 1.0:
        ends = smoothstep(2.32, 1.9, z) * smoothstep(-2.32, -2.0, z)
        line = 0.862 - 0.020 * z  # one long edge from the headlamp to the tail lamp
        push = 0.011 * bell(y - line, 0.024) - 0.015 * bell(y - (line - 0.095), 0.055)
        push += 0.012 * bell(y - 0.40, 0.050) - 0.008 * bell(y - 0.53, 0.05)
        flare = 0.0
        for wheel in (AXLE_F, AXLE_R):
            r = math.hypot(z - wheel, y - WHEEL_R)
            flare = max(flare, smoothstep(0.58, 0.42, r))
        p.x = x + side * ends * (push * (1 - flare) + 0.012 * flare)
    if 0.95 < z < 2.35 and y > 0.80 and abs(x) < 0.76:
        crease = 0.36 + 0.20 * smoothstep(2.3, 1.0, z)
        p.y = y + 0.010 * bell(abs(x) - crease, 0.045) * smoothstep(0.95, 1.15, z) * smoothstep(2.35, 2.1, z)


def loft():
    """The closed shell, subdivided twice, its wheel houses cut."""
    bm = bmesh.new()
    crease = bm.edges.layers.float.new("crease_edge")
    rings = []
    for z in STATIONS:
        pts = section(z)
        ring = [bm.verts.new((x, y, z)) for x, y in pts]
        ring += [bm.verts.new((-pts[j][0], pts[j][1], z)) for j in range(NSEG - 1, 0, -1)]
        rings.append(ring)
    n = 2 * NSEG
    for k in range(len(rings) - 1):
        z_mid = (STATIONS[k] + STATIONS[k + 1]) / 2
        for r in range(n):
            f = bm.faces.new((rings[k][r], rings[k][(r + 1) % n], rings[k + 1][(r + 1) % n], rings[k + 1][r]))
            seg = r if r < NSEG else n - r - 1
            f.material_index = 1 if PART[seg] == 0 and abs(z_mid) < 2.25 else 0
        for r in (BELT_J, n - BELT_J):
            bm.edges.get((rings[k][r], rings[k + 1][r]))[crease] = 0.55
    for ring, z, sign in ((rings[0], STATIONS[0], 1), (rings[-1], STATIONS[-1], -1)):
        cy = sum(v.co.y for v in ring) / len(ring)
        prev = ring
        for scale, dz in ((0.72, 0.012), (0.42, 0.02)):
            nxt = [bm.verts.new((v.co.x * scale, cy + (v.co.y - cy) * scale, z + sign * dz)) for v in ring]
            for r in range(n):
                bm.faces.new((prev[r], prev[(r + 1) % n], nxt[(r + 1) % n], nxt[r]))
            prev = nxt
        tip = bm.verts.new((0.0, cy, z + sign * 0.024))
        for r in range(n):
            bm.faces.new((prev[r], prev[(r + 1) % n], tip))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ob = plain_object("Shell", bm)
    sub = ob.modifiers.new("subdivide", "SUBSURF")
    sub.levels = sub.render_levels = 2
    settle(ob)
    for v in ob.data.vertices:
        sculpt(v.co)
        warp(v.co)
    thin = ob.modifiers.new("thin", "DECIMATE")  # flat stretches need no such fine net
    thin.ratio, thin.use_symmetry, thin.symmetry_axis = 0.36, True, "X"
    settle(ob)
    for zc in (AXLE_F, AXLE_R):
        cbm = bmesh.new()
        ends = [[], []]
        for i in range(48):
            a = 2 * math.pi * i / 48
            for x, ring in zip((-1.3, 1.3), ends, strict=True):
                ring.append(cbm.verts.new((x, WHEEL_R + ARCH_R * math.cos(a), zc + ARCH_R * math.sin(a))))
        for i in range(48):
            j = (i + 1) % 48
            cbm.faces.new((ends[0][i], ends[0][j], ends[1][j], ends[1][i]))
        cbm.faces.new(list(reversed(ends[0])))
        cbm.faces.new(ends[1])
        for f in cbm.faces:
            f.material_index = 1
        bmesh.ops.recalc_face_normals(cbm, faces=cbm.faces)
        cutter = plain_object("Arch", cbm)
        mod = ob.modifiers.new("arch", "BOOLEAN")
        mod.operation, mod.solver, mod.material_mode, mod.object = "DIFFERENCE", "EXACT", "TRANSFER", cutter
        settle(ob)
        bpy.data.objects.remove(cutter)
    return ob


def plain_object(name, bm):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for mat in (PAINT, "Trim"):
        me.materials.append(hc.MAT[mat])
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def settle(ob):
    """Apply the object's modifiers."""
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    ob.modifiers.clear()
    ob.data = me


shell = loft()
body = Mesh()
body.slot(PAINT)
body.slot("Trim")
body.bm.free()
body.bm = bmesh.new()
body.bm.from_mesh(shell.data)
body.uv = body.bm.loops.layers.uv.get("UVMap") or body.bm.loops.layers.uv.new("UVMap")
body.placed = body.bm.faces.layers.int.new("placed")
shell.hide_viewport = False


def hit(origin, direction):
    """Where a ray meets the bare shell: (point, normal)."""
    ok, at, normal, _ = shell.ray_cast(Vector(origin), Vector(direction).normalized(), distance=4.0)
    if not ok:
        raise SystemExit(f"no skin at {origin} along {direction}")
    return at, normal


def roof_y(z, x=0.0):
    return hit((x, 3.0, z), (0, -1, 0))[0].y


def side_x(y, z):
    return hit((1.6, y, z), (-1, 0, 0))[0].x


# ---------------------------------------------------------------- what is cut into it

# The wells' inner walls: the arches are one tunnel through the car, and one saw the street through it.
for zc in (AXLE_F, AXLE_R):
    for side in (1, -1):
        r = ARCH_R + 0.01
        turn = [2 * math.pi * i / 24 for i in range(24)]
        wall = [(side * 0.60, max(WHEEL_R + r * math.sin(a), 0.17), zc + r * math.cos(a)) for a in turn]
        body.face(wall, "Trim", facing=(side, 0, 0))

screen = [(-0.735, 0.995), (0.735, 0.995), (0.560, 1.388), (-0.560, 1.388)]
cut_end(body, 1, 0.9, screen, "Glass", PAINT, lip="Trim", depth=0.004)
back = [(-0.680, 1.092), (0.680, 1.092), (0.545, 1.385), (-0.545, 1.385)]
cut_end(body, -1, -1.75, back, "Glass", PAINT, lip="Trim", depth=0.004)
for s in (1, -1):
    door = [(-0.335, 1.000), (0.70, 0.975), (0.66, 1.010), (0.10, 1.285), (-0.10, 1.352), (-0.335, 1.378)]
    cut_side(body, s, 0.86, door, "Glass", PAINT, lip="Trim", depth=0.004)
    rear = [(-1.36, 1.030), (-0.415, 1.002), (-0.415, 1.380), (-0.80, 1.372), (-1.06, 1.330), (-1.34, 1.150)]
    cut_side(body, s, 0.86, rear, "Glass", PAINT, lip="Trim", depth=0.004)
    pillar = [(-0.422, 1.002), (-0.328, 1.000), (-0.328, 1.379), (-0.422, 1.381)]
    cut_side(body, s, 0.86, pillar, "Trim", PAINT)
    # A bright strip under the windows.
    strip = [(-1.46, 1.012), (0.74, 0.958), (0.74, 0.968), (-1.46, 1.022)]
    cut_side(body, s, 0.86, strip, "Chrome", PAINT)

    hand = "IndicatorL" if s > 0 else "IndicatorR"
    eye = [(0.440, 0.672), (0.700, 0.660), (0.850, 0.700), (0.866, 0.770), (0.790, 0.782), (0.455, 0.722)]
    cut_end(body, 1, FRONT, eye, "HeadLamp", PAINT, lip="Trim", depth=0.008, whole=True, side=s)
    under = [(0.560, 0.632), (0.800, 0.650), (0.810, 0.664), (0.565, 0.647)]
    cut_end(body, 1, FRONT, under, hand, PAINT, lip="Trim", depth=0.004, whole=True, side=s)
    pocket = [(0.600, 0.290), (0.790, 0.315), (0.800, 0.440), (0.735, 0.490), (0.640, 0.440)]
    cut_end(body, 1, FRONT, pocket, "Trim", PAINT, depth=0.025, side=s)
    fog = [(0.715 + 0.034 * math.cos(a), 0.385 + 0.034 * math.sin(a)) for a in [i * math.pi / 5 for i in range(10)]]
    cut_end(body, 1, FRONT, fog, "Chrome", "Trim", depth=0.004, side=s)

    tail = [(0.350, 0.850), (0.600, 0.832), (0.870, 0.845), (0.874, 0.950), (0.780, 0.962), (0.350, 0.915)]
    cut_end(body, -1, REAR, tail, "TailLamp", PAINT, lip="Trim", depth=0.005, whole=True, side=s)
    cut_end(body, -1, REAR, oblong(0.60, 0.80, 0.868, 0.892, 0.008, 2), hand, "TailLamp", whole=True, side=s)
    cut_end(body, -1, REAR, oblong(0.40, 0.54, 0.862, 0.884, 0.008, 2), "Reverse", "TailLamp", whole=True, side=s)

wide = [(-0.330, 0.330), (0.330, 0.330), (0.450, 0.655), (0.405, 0.705), (-0.405, 0.705), (-0.450, 0.655)]
frame = hc.vc.grown(wide, 0.016)
cut_end(body, 1, FRONT, frame, "Chrome", PAINT)
cut_end(body, 1, FRONT, wide, "Grille", "Chrome", lip="Trim", depth=0.028)
lower = [(-0.540, 0.205), (0.540, 0.205), (0.480, 0.292), (-0.480, 0.292)]
cut_end(body, 1, FRONT, lower, "Grille", PAINT, lip="Trim", depth=0.025)
skirt = [(-0.700, 0.260), (0.700, 0.260), (0.600, 0.400), (-0.600, 0.400)]
cut_end(body, -1, REAR, skirt, "Trim", PAINT, depth=0.014)
cut_end(body, -1, REAR, [(-0.340, 0.898), (0.340, 0.898), (0.340, 0.912), (-0.340, 0.912)], "Chrome", PAINT)
cut_end(body, -1, REAR, oblong(-0.235, 0.235, 0.655, 0.870, 0.03, 2), PAINT, PAINT, lip="Trim", depth=0.014)

# ---------------------------------------------------------------- what stands on it


def plate(end, y):
    at = hit((0.0, y, end * 3.0), (0, 0, -end))[0].z + end * 0.016
    body.box((0.0, y, at - end * 0.010), (0.352, 0.187, 0.016), "Trim", soft=0.004)
    quad(body, end, -end * 0.165, end * 0.165, y - 0.0825, y + 0.0825, at, "Plate")


plate(1, 0.425)
plate(-1, 0.760)
lamp(body, (0.0, 0.868, REAR + 0.006), (0.12, 0.014, 0.02), "Reverse")
shelf = roof_y(-1.78)
body.box((0.0, shelf + 0.012, -1.80), (0.34, 0.022, 0.05), "TailLamp", soft=0.006, fill=True)  # high brake lamp

for s in (1, -1):
    hand = "IndicatorL" if s > 0 else "IndicatorR"
    # Door mirrors on the front corner of the door, a lamp along the housing.
    x = side_x(0.985, 0.60)
    body.box((s * (x + 0.02), 0.985, 0.615), (0.10, 0.035, 0.055), "Trim", soft=0.012)
    shell_ = body.box((s * (x + 0.135), 1.045, 0.612), (0.215, 0.128, 0.105), PAINT, soft=0.040)
    body.face(
        [
            (s * (x + 0.045), 0.998, 0.558),
            (s * (x + 0.228), 0.998, 0.558),
            (s * (x + 0.228), 1.092, 0.558),
            (s * (x + 0.045), 1.092, 0.558),
        ],
        "Mirror",
        facing=(0, 0, -1),
    )
    body.box((s * (x + 0.175), 1.030, 0.663), (0.115, 0.014, 0.012), hand, soft=0.004, fill=True)
    # Handles: a bowl in the dark behind a grip.
    for z, y in LAYOUT.handles:
        x = side_x(y, z)
        body.box((s * (x - 0.002), y, z), (0.008, 0.044, 0.120), "Trim", soft=0.003)
        body.box((s * (x + 0.017), y + 0.002, z), (0.016, 0.024, 0.185), "Chrome", soft=0.006)
    # Twin exhaust tips under the rear bumper, and a lip along the sill.
    for dx in (0.0, 0.085):
        at = (s * (0.47 + dx), 0.268)
        body.tube([(*at, -2.20), (*at, -2.405)], 0.036, "Chrome", segs=12)
        body.tube([(*at, -2.395), (*at, -2.4055)], 0.029, "Trim", segs=12)
    body.box((s * 0.862, 0.185, 0.04), (0.055, 0.055, 2.05), "Trim", soft=0.012)
    # Wipers, parked on the cowl.
    arm = []
    for i in range(5):
        xw = s * 0.06 + (0.13 * i if s > 0 else -0.11 * i)
        zw = 0.835 - 0.10 * abs(xw) - 0.012 * i
        arm.append((xw, roof_y(zw, xw) + 0.014, zw))
    for a, b in zip(arm, arm[1:], strict=False):
        body.beam(a, b, 0.013, "Trim")

if IS_PATROL:
    # A made-up gold shield on the black nose.
    low, high = (hit((0.0, y, 3.0), (0, 0, -1))[0] + Vector((0, 0, 0.006)) for y in (0.728, 0.792))
    body.face(
        [(-0.038, low.y, low.z), (0.038, low.y, low.z), (0.038, high.y, high.z), (-0.038, high.y, high.z)],
        "Badge",
        uvs=((0, 0), (1, 0), (1, 1), (0, 1)),
        facing=(0, 0, 1),
    )
    for s, mat in ((1, "BeaconL"), (-1, "BeaconR")):
        # Front red lamps on the bumper, rear ones at the top of the rear window.
        z = hit((s * 0.505, 0.300, 3.0), (0, 0, -1))[0].z
        body.box((s * 0.505, 0.300, z + 0.010), (0.150, 0.052, 0.050), "Trim", soft=0.008)
        body.box((s * 0.505, 0.300, z + 0.026), (0.132, 0.036, 0.036), mat, soft=0.008, fill=True)
        y = roof_y(-1.27, s * 0.36)
        body.box((s * 0.36, y + 0.004, -1.285), (0.240, 0.050, 0.070), "Trim", soft=0.012)
        body.box((s * 0.36, y + 0.004, -1.306), (0.215, 0.036, 0.046), mat, soft=0.008, fill=True)
    # The lift's housing: a white pod on the roof.
    top = roof_y(-0.33) + 0.17
    outline = (
        (POD_Z[0], 0.50, 0.075),
        (-0.12, 0.565, 0.152),
        (-0.22, 0.58, 0.17),
        (-0.52, 0.58, 0.17),
        (-0.585, 0.565, 0.150),
        (POD_Z[1], 0.53, 0.105),
    )
    rows = []
    for z, w, h in outline:
        ring = []
        for k in range(21):
            a = math.pi * k / 20
            c, up = math.cos(a), math.sin(a)
            xk = w * math.copysign(abs(c) ** 0.30, c)
            ring.append(body.bm.verts.new((xk, roof_y(z, xk * 0.98) - 0.02 + (h + 0.02) * abs(up) ** 0.36, z)))
        rows.append(ring)
    for a, b in zip(rows, rows[1:], strict=False):
        for k in range(20):
            body.face(
                [a[k], a[k + 1], b[k + 1], b[k]], PAINT, facing=(0, 1, 0) if 3 < k < 16 else (1 if k < 10 else -1, 0, 0)
            )
    body.face(rows[0], PAINT, facing=(0, 0, 1))
    body.face(rows[-1], PAINT, facing=(0, 0, -1))
    body.box((0.0, top + 0.004, BAR_Z), (0.62, 0.020, 0.20), "Trim", soft=0.006)
    aerial = (-1.08, 0.42, 0.06)
else:
    # 前方集中式警光灯: two red lamps behind the grille mesh.
    for s, mat in ((1, "BeaconL"), (-1, "BeaconR")):
        z = hit((s * 0.25, 0.60, 3.0), (0, 0, -1))[0].z
        body.box((s * 0.25, 0.600, z - 0.012), (0.120, 0.046, 0.030), mat, soft=0.010, fill=True)
    # The hidden beacon's opening round its lid.
    ry = roof_y(FLIP_Z)
    for dx, dz, sx, sz in (
        (0, 0.156, 0.50, 0.008),
        (0, -0.156, 0.50, 0.008),
        (0.246, 0, 0.008, 0.32),
        (-0.246, 0, 0.008, 0.32),
    ):
        body.box((dx, roof_y(FLIP_Z + dz, dx) + 0.0005, FLIP_Z + dz), (sx, 0.004, sz), "Trim")
    aerial = (-1.05, 0.20, 0.03)
z, tall, lean = aerial
foot = roof_y(z)
body.lathe([(-0.01, 0.030), (0.012, 0.024), (0.030, 0.008)], (0.0, foot, z), "Trim", segs=10, axis="Y")
body.tube([(0.0, foot, z), (0.0, foot + tall, z - lean)], 0.004, "Trim", 6)


# ---------------------------------------------------------------- assemble


def empty(name, parent=None, at=(0.0, 0.0, 0.0)):
    ob = bpy.data.objects.new(name, None)
    ob.location = at
    bpy.context.scene.collection.objects.link(ob)
    ob.parent = parent
    return ob


root = empty("PolicePatrol" if IS_PATROL else "PoliceUnmarked")
bpy.data.objects.remove(shell)
body.obj("Body", LAYOUT, SKINS, parent=root, angle=38)

if IS_PATROL:
    bar_y = top + 0.012
    bar = Mesh()
    bar.box((0.0, bar_y + 0.018, BAR_Z), (1.30, 0.030, 0.285), "Trim", soft=0.010)  # the base rail
    segs = 20
    for s, mat in ((1, "BeaconL"), (-1, "BeaconR")):
        # The lens: rounded rings along X from the loudspeaker to the rounded end.
        stations = [(0.115, 0.140, 0.130), (0.42, 0.140, 0.130), (0.57, 0.136, 0.127), (0.625, 0.122, 0.116),
                    (0.655, 0.095, 0.094), (0.668, 0.055, 0.060)]  # fmt: skip
        rings = []
        for x, deep, tall in stations:
            ring = []
            for k in range(segs):
                t = 2 * math.pi * k / segs
                c, up = math.cos(t), math.sin(t)
                y = tall * (1 + math.copysign(abs(up) ** 0.55, up)) / 2
                at = (s * x, bar_y + 0.032 + y, BAR_Z + deep * math.copysign(abs(c) ** 0.55, c))
                ring.append((bar.bm.verts.new(at), ((x - 0.115) / 0.56, min(0.96, max(0.04, y / 0.13)))))
            rings.append(ring)
        for a, b in zip(rings, rings[1:], strict=False):
            for k in range(segs):
                quadr = (a[k], a[(k + 1) % segs], b[(k + 1) % segs], b[k])
                middle = sum((v.co for v, _ in quadr), Vector()) / 4 - Vector((s * 0.35, bar_y + 0.097, BAR_Z))
                bar.face(
                    [v for v, _ in quadr],
                    mat,
                    uvs=[uv for _, uv in quadr],
                    facing=(middle.x * 0.2, middle.y, middle.z),
                    smooth=True,
                )
        bar.face([v for v, _ in rings[-1]], mat, uvs=[(0.97, 0.5)] * segs, facing=(s, 0, 0))
        bar.box((s * 0.40, bar_y + 0.012, BAR_Z), (0.05, 0.03, 0.31), "Chrome", soft=0.006)  # its clamps
    # The loudspeaker, facing front and back, under a smoked cap.
    bar.box((0.0, bar_y + 0.098, BAR_Z), (0.232, 0.136, 0.272), "Trim", soft=0.014)
    for end in (1, -1):
        quad(bar, end, -end * 0.092, end * 0.092, bar_y + 0.046, bar_y + 0.150, BAR_Z + end * 0.1375, "Speaker")
    # The lift's mast: hidden inside the pod and the cabin while the bar is down.
    for x in (0.22, -0.22):
        bar.box((x, bar_y - LIFT / 2, BAR_Z), (0.04, LIFT, 0.04), "Trim")
    light = bar.obj("LightBar", parent=root, origin=(0.0, bar_y, BAR_Z), angle=50)
    empty("Siren", light, (0.0, 0.095, 0.14))
else:
    # 反転式: the lid (paint up) carries the beacon on its underside; rotation.x = π raises it.
    lid = Mesh()
    lid.box((0.0, ry, FLIP_Z), (0.478, 0.012, 0.300), PAINT, soft=0.004)
    lid.box((0.0, ry - 0.018, FLIP_Z), (0.400, 0.024, 0.220), "Trim", soft=0.006)
    # A streamlined dome under the lid (upright once flipped), its halves by x.
    segs, rows = 20, 6
    rings = []
    for i in range(rows):
        a = math.radians(90 * i / rows)
        ring = []
        for k in range(segs):
            t = 2 * math.pi * (k + 0.5) / segs
            x, zz = 0.170 * math.cos(a) * math.cos(t), 0.098 * math.cos(a) * math.sin(t)
            at = (x, ry - 0.030 - 0.090 * math.sin(a), FLIP_Z + zz)
            ring.append((lid.bm.verts.new(at), (0.5 + 0.42 * x / 0.17, 0.5 + 0.42 * zz / 0.098)))
        rings.append(ring)

    def dome(corners):
        middle = sum((v.co for v, _ in corners), Vector()) / len(corners) - Vector((0, ry - 0.030, FLIP_Z))
        mat = "BeaconL" if middle.x > 0 else "BeaconR"
        lid.face([v for v, _ in corners], mat, uvs=[uv for _, uv in corners], facing=middle, smooth=True)

    for a, b in zip(rings, rings[1:], strict=False):
        for k in range(segs):
            j = (k + 1) % segs
            dome((a[k], a[j], b[j], b[k]))
    tip = (lid.bm.verts.new((0.0, ry - 0.120, FLIP_Z)), (0.5, 0.5))
    for k in range(segs):
        dome((rings[-1][k], rings[-1][(k + 1) % segs], tip))
    lid.obj("HiddenBeacon", LAYOUT, SKINS, parent=root, origin=(0.0, ry + 0.004, FLIP_Z), angle=50)
    empty("Siren", root, (0.0, 0.55, FRONT - 0.15))


def wheel(name, side, at):
    """Tyre, barrel and ten spokes, one picture on them all (police_wear.wheel). The outer face points to
    +X (left) or −X (right)."""
    m = Mesh()
    radius, rim, segs, strip = WHEEL_R, 0.655 * WHEEL_R, 40, 0.2

    def flat(y, z):
        return 0.5 + 0.5 * z / radius, strip + (1 - strip) * (0.5 + 0.5 * y / radius)

    def ring(x, r):
        turn = [2 * math.pi * k / segs for k in range(segs)]
        return [m.bm.verts.new((side * x, r * math.cos(t), r * math.sin(t))) for t in turn]

    def band(rings, tread=False):
        for a, b in zip(rings, rings[1:], strict=False):
            for k in range(segs):
                j = (k + 1) % segs
                quad_ = (a[k], a[j], b[j], b[k])
                u = k % 10 / 10
                on_tread = ((u, 0.196), (u + 0.1, 0.196), (u + 0.1, 0.004), (u, 0.004))
                m.face(quad_, "Wheel", uvs=on_tread if tread else [flat(v.co.y, v.co.z) for v in quad_], smooth=True)

    outer = [ring(x, r) for x, r in ((0.098, rim), (0.1075, 0.262), (0.1075, 0.290), (0.100, 0.316), (0.080, radius))]
    inner = [ring(x, r) for x, r in ((-0.080, radius), (-0.104, 0.305), (-0.1075, 0.270), (-0.098, rim))]
    band(outer)
    band([outer[-1], inner[0]], tread=True)
    band(inner)
    # The rim's lip, its barrel, and the disc and the dark behind the spokes.
    band(
        [
            outer[0],
            ring(0.103, rim - 0.004),
            ring(0.099, rim - 0.013),
            ring(0.080, rim - 0.017),
            ring(0.030, rim - 0.022),
        ]
    )
    dish = ring(0.030, rim - 0.022)
    m.face(dish, "Wheel", uvs=[flat(v.co.y, v.co.z) for v in dish], facing=(side, 0, 0))
    back = ring(-0.090, rim)
    m.face(back, "Wheel", uvs=[(0.5, 0.21)] * segs, facing=(-side, 0, 0))
    # The spokes lie where the picture has them (its first axis is z, its second y; the first points at +z).
    for i in range(SPOKES):
        t = 2 * math.pi * i / SPOKES
        rows = []
        for along, half, front in ((0.045, 0.0165, 0.088), (0.10, 0.0125, 0.094), (0.207, 0.0175, 0.092)):
            cross = ((front - 0.006, -half), (front, -half * 0.6), (front, half * 0.6), (front - 0.006, half),
                     (front - 0.036, half * 0.8), (front - 0.036, -half * 0.8))  # fmt: skip
            row = []
            for x, across in cross:
                z, y = along * math.cos(t) - across * math.sin(t), along * math.sin(t) + across * math.cos(t)
                row.append(m.bm.verts.new((side * x, y, z)))
            rows.append(row)
        for a, b in zip(rows, rows[1:], strict=False):
            for k in range(6):
                j = (k + 1) % 6
                quad_ = (a[k], a[j], b[j], b[k])
                m.face(quad_, "Wheel", uvs=[flat(v.co.y, v.co.z) for v in quad_])
    hub = [ring(0.040, 0.056), ring(0.092, 0.056), ring(0.097, 0.050), ring(0.097, 0.024), ring(0.104, 0.021)]
    band(hub)
    m.face(hub[-1], "Wheel", uvs=[flat(v.co.y, v.co.z) for v in hub[-1]], facing=(side, 0, 0))
    hc.weld(m)
    m.obj(name, parent=root, angle=40).location = at


for tag, x, z in (("FL", TRACK, AXLE_F), ("FR", -TRACK, AXLE_F), ("RL", TRACK, AXLE_R), ("RR", -TRACK, AXLE_R)):
    wheel(f"Wheel{tag}", 1 if x > 0 else -1, (x, WHEEL_R, z))

root["variant"] = VARIANT
root["length"] = LENGTH
root["width"] = WIDTH
root["height"] = round(HEIGHT + (0.17 + 0.145 if IS_PATROL else 0.0), 3)
root["bodyHeight"] = HEIGHT
root["wheelbase"] = round(AXLE_F - AXLE_R, 3)
root["frontAxleZ"] = AXLE_F
root["rearAxleZ"] = AXLE_R
root["track"] = round(2 * TRACK, 3)
root["wheelRadius"] = WHEEL_R
if IS_PATROL:
    root["lightBarLift"] = LIFT  # LightBar.position.y += lift when raised (昇降式)
else:
    root["hiddenBeaconAxis"] = "x"
    root["hiddenBeaconRaised"] = round(math.pi, 6)  # HiddenBeacon.rotation.x: 0 hidden, π raised

hc.export(OUT)
