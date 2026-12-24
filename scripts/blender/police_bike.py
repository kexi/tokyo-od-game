# 白バイ (交通取締用自動二輪車, a large police motorcycle) and its 交通機動隊 rider for TOKYO OPEN DRIVE.
#
#   nix develop .#blender -c blender --background --factory-startup \
#     --python scripts/blender/police_bike.py -- shirobai [public/models/police_shirobai.glb] [preview-dir]
#   ... --python scripts/blender/police_bike.py -- rider [public/models/police_rider.glb] [preview-dir]
#
# Game coordinates (+Y up, nose toward +Z, ground at y = 0, the rider's left = +X), exported with
# export_yup=False. "shirobai" is the motorcycle with the seated rider, "rider" the same officer
# standing (for a stop on foot), laid out exactly like human.glb.
#
# Motorcycle (root "PoliceShirobai", extras = dimensions, axles, steering axis), after the public
# figures of the 1,300 cc base model of the current 白バイ (2.22 m long, 1.515 m wheelbase, 25° caster,
# 99 mm trail, 120/70ZR17 and 180/55ZR17, seat 790 mm) plus the police fittings visible on Commons
# photos: half fairing and screen, front crash bars carrying the two red lamps with the siren and
# megaphone trumpets (left = megaphone, right = siren), white side boxes inside rear crash bars,
# the radio top box with its number on top, two antennas and the tall rear rotating beacon.
#   Body         frame-mounted parts, one mesh (fairing, screen and headlight are frame-mounted)
#   Steer        fork, handlebar, mirrors, front fender; its local +Y is the steering axis (25°
#                back), so steering = rotation about local Y
#     WheelFront origin at the front axle, axle along X (spin about local X, + = forward)
#   WheelRear    origin at the rear axle
#   Siren        empty at the right-hand trumpet (positional siren audio)
#   Rider        the officer in one skin (body.py), posed once by riding.py: hands on the grips, boots
#                on the footrests
# Materials: PaintWhite (one picture for the shells with the lettering and the dirt), Parts and Wheel as
# the motorbike's (bike_common.py; pictures: scripts/textures/bike_wear.py).
# Beacon materials as ambulance.glb: BeaconL (+X lamp, left half of the rear dome) and BeaconR.
# Lamp materials keep car.glb's names. No real emblem or wordmark (generic gold shield, PATROL,
# made-up numbers; textures by agy, scripts/textures/police_vehicle_textures.py).
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

sys.dont_write_bytecode = True  # no __pycache__ next to the scripts
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bike_common as bc  # noqa: E402
import body as skin  # noqa: E402
import figure as fig  # noqa: E402
import heavy_common as hc  # noqa: E402
import police_common as pc  # noqa: E402
import riding  # noqa: E402
from police_common import Mesh, empty, log, material  # noqa: E402
from vehicle_layout import POLICE_BIKE  # noqa: E402

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
VARIANT = ARGS[0] if ARGS else "shirobai"
if VARIANT not in ("shirobai", "rider"):
    raise SystemExit(f"unknown variant {VARIANT!r} (shirobai | rider)")
OUT = os.path.abspath(ARGS[1]) if len(ARGS) > 1 else os.path.join(pc.ROOT, "public", "models", f"police_{VARIANT}.glb")
PREVIEW = os.path.abspath(ARGS[2]) if len(ARGS) > 2 else None
OFFICER_TEX = os.path.join(pc.ROOT, "assets", "police", "textures")

# ---------------------------------------------------------------------------- skeleton (figure.py)

HEAD_C = 1.665

pc.reset()
SCENE = bpy.context.scene

# ---------------------------------------------------------------------------- materials

# Rider (乗車服: blue riding jacket and breeches with the yellow side stripe, pale vest with
# reflective edging and a white belt in the jacket texture, white gloves, black boots, white
# open-face helmet with a raised shield).
material("Skin", tex="face.jpg", tex_dir=pc.HUMAN_TEX, tint=0xE6C2A4, roughness=0.55)
material("Jacket", tex="rider_jacket.jpg", normal="rider_jacket_normal.jpg", tex_dir=OFFICER_TEX, roughness=0.8)
material("Breeches", tex="rider_breeches.jpg", normal="rider_breeches_normal.jpg", tex_dir=OFFICER_TEX, roughness=0.8)
material("Gloves", tex="kit.jpg", tex_dir=OFFICER_TEX, roughness=0.7)
material("Boots", tex="boots.jpg", tex_dir=OFFICER_TEX, roughness=0.34, coat=0.3)
material("Helmet", tex="helmet.jpg", tex_dir=OFFICER_TEX, roughness=0.24, coat=0.8)
material("HelmetLiner", 0x1A1B1E, roughness=0.9)
material("Shield", 0x5A6876, metallic=0.2, roughness=0.05, alpha=0.55)
material("Badge", 0xC9A23A, tex="patrol_badge.png", metallic=0.8, roughness=0.3, clip=True)
if VARIANT == "shirobai":
    bc.bike_materials()
    paint = [os.path.join(pc.TEX, f"shirobai_skin{part}.jpg") for part in ("", "_rough")]
    hc.material("PaintWhite", 0xF2F3F1, metallic=0.1, roughness=0.9, tex=paint[0], rough=paint[1])
    material("Screen", 0x56636F, metallic=0.2, roughness=0.05, alpha=0.45)
    material("Plate", 0xFFFFFF, tex="shirobai_plate.png", roughness=0.45, clip=True)
    for name in ("BeaconL", "BeaconR"):
        material(name, 0xD8141C, tex="red_lens.png", roughness=0.25, emissive=True)
    hc.MAT |= {name: pc.MAT[name] for name in ("Screen", "Plate", "BeaconL", "BeaconR")}


# ---------------------------------------------------------------------------- rider meshes
# figure.py's body in the riding clothes, built standing; every part's origin is its joint.

GLOVE_UV = (0.875, 0.62)  # kit.jpg's white cloth


def add_throat(part):
    """A stand-up collar closed at the throat."""
    y, w, f, b, cz = fig.RIDING[-1]
    rings = [
        fig.trunk_ring((y - 0.012 + lift, w + out, f + out, b + out, cz)) for lift, out in ((0, 0.004), (0.036, -0.002))
    ]
    part.skin([*rings, fig.trunk_ring((y + 0.022, w - 0.007, f - 0.007, b - 0.007, cz))], lambda i, k: (0.52, 0.985), 0)


def build_head(name):
    head = fig.head_part()
    ob = head.finish(name, [pc.MAT["Skin"]])
    m = Mesh(["Helmet", "HelmetLiner", "Shield", "Badge"])
    # Open-face helmet: a shell round the skull, open from the brow down at the front and from the
    # jaw down at the sides; a dark liner shows inside the opening.
    hc = Vector((0.0, HEAD_C + 0.010, -0.012))
    hr = (0.118, 0.137, 0.138)

    def is_open(p):
        rel = p - hc
        is_face = rel.z > 0.030 and rel.y < 0.034
        is_neck = rel.y < -0.085 - 0.03 * max(0.0, -rel.z / hr[2])
        return is_face or is_neck

    def shell_uv(local, mid):
        # The seam behind; a face across it keeps to one side.
        turn = 0.5 + math.atan2(local.x, local.z) / (2 * math.pi)
        middle = 0.5 + math.atan2(mid.x, mid.z) / (2 * math.pi)
        if abs(local.x) < 1e-5 and abs(local.z) < 1e-5:
            turn = middle
        turn += round(middle - turn)
        return turn, 0.10 + 0.90 * min(1.0, max(0.0, (local.y / hr[1] + 0.72) / 1.72))

    for mat, scale, flip in (("Helmet", 1.0, False), ("HelmetLiner", 0.955, True)):
        faces = m.ellipsoid(tuple(hc), tuple(r * scale for r in hr), mat, segs=30, rows=18, uv_of=shell_uv)
        for f in faces:
            if is_open(f.calc_center_median()):
                m.bm.faces.remove(f)
                continue
            # An open shell: orient every face by hand (outward, the liner inward).
            f.normal_update()
            is_outward = f.normal.dot(f.calc_center_median() - hc) > 0
            if is_outward == flip:
                f.normal_flip()
            f.tag = True
    for v in [v for v in m.bm.verts if not v.link_faces]:
        m.bm.verts.remove(v)
    # The opening's ragged edge pulled straight and joined to the liner by a rubber beading.
    rim = [e for e in m.bm.edges if len(e.link_faces) == 1]
    for v in {v for e in rim for v in e.verts}:
        rel = v.co - hc
        if rel.z > 0.045 and rel.y > 0.0:
            v.co.y = hc.y + 0.038
        elif rel.z > 0.0 and -0.075 < rel.y < 0.034:
            v.co.z = hc.z + 0.036
    outer = [e for e in rim if e.link_faces[0].material_index == m.mat("Helmet")]
    for e in outer:
        a, b = (v.co.copy() for v in e.verts)
        inner = [hc + (p - hc) * 0.94 for p in (a, b)]
        proud = [hc + (p - hc) * 1.012 for p in (a, b)]
        m.face([proud[0], proud[1], inner[1], inner[0]], "HelmetLiner")
    # Shield raised over the brow, the badge above it, a chin strap.
    rows = []
    for y in (0.036, 0.062, 0.088, 0.108):
        row = []
        for k in range(13):
            a = math.radians(-66 + 132 * k / 12)
            t = y / hr[1]
            sc = math.sqrt(max(0.0, 1 - t * t)) + 0.045
            row.append(m.bm.verts.new(tuple(hc + Vector((hr[0] * sc * math.sin(a), y, hr[2] * sc * math.cos(a))))))
        rows.append(row)
    for lo, hi in zip(rows, rows[1:], strict=False):
        for k in range(12):
            m.face([lo[k], lo[k + 1], hi[k + 1], hi[k]], "Shield", facing=(0, 0.3, 1))
    by, s = 0.112, 0.019
    lean = hr[1] / hr[2] * by / hr[1] / math.sqrt(1 - (by / hr[1]) ** 2)
    bz = hc.z + hr[2] * math.sqrt(1 - (by / hr[1]) ** 2) + 0.007
    tilt = min(1.0, lean) * s
    m.face(
        [
            (-s, hc.y + by - s, bz + tilt),
            (s, hc.y + by - s, bz + tilt),
            (s, hc.y + by + s, bz - tilt),
            (-s, hc.y + by + s, bz - tilt),
        ],
        "Badge",
        uvs=[(0, 0), (1, 0), (1, 1), (0, 1)],
        facing=(0, 0.4, 1),
    )
    path = [(0.088, HEAD_C - 0.030, 0.012), (0.066, HEAD_C - 0.108, 0.030), (0.030, HEAD_C - 0.146, 0.062)]
    path += [(-x, y, z) for x, y, z in reversed(path)]
    for p, q in zip(path, path[1:], strict=False):
        m.beam(p, q, 0.010, "HelmetLiner")
    pc.join_into(ob, [m.obj("Shell", smooth=True)])
    pc.mark_sharp(ob, 50)
    return ob


def build_clothes():
    """The rider's upper and lower clothes, standing, bent by the joints (body.py)."""
    upper = skin.Body()
    skin.add_upper(upper, fig.RIDING, 0, thick=1.10, end=0.47)  # the sleeve ends inside the glove
    add_throat(upper)
    for side in (1, -1):
        skin.add_gauntlet(upper, side, 1, GLOVE_UV, 1.08)
    lower = skin.Body()
    skin.add_legs(lower, 0, skin.BREECHES_ROWS, full=0.006)
    for side in (1, -1):
        skin.add_boot(lower, side, 1)
    return upper, lower


def build_standing(root):
    """The rider on foot: the clothes in one skin each."""
    mat = pc.MAT
    upper, lower = build_clothes()
    for side in (1, -1):
        skin.add_hand(upper, side, 1, GLOVE_UV)
    parts = [
        upper.finish("Upper", [mat["Jacket"], mat["Gloves"]]),
        lower.finish("Lower", [mat["Breeches"], mat["Boots"]]),
        build_head("Head"),
    ]
    for part in parts:
        part.parent = root


# ---------------------------------------------------------------------------- variant: standing rider

if VARIANT == "rider":
    root = empty("ShirobaiRider")
    build_standing(root)
    root["height"] = round(HEAD_C + 0.175, 3)
    root["skeleton"] = "human.glb"  # the joints of the pedestrians
    pc.export_glb(OUT)
    log(
        "exported",
        file=OUT,
        bytes=os.path.getsize(OUT),
        tris={o.name: pc.tris(o) for o in SCENE.objects if o.type == "MESH"},
        total=sum(pc.tris(o) for o in SCENE.objects if o.type == "MESH"),
    )
    if PREVIEW:
        os.makedirs(PREVIEW, exist_ok=True)
        cam = pc.preview_setup(lens=60, ground=5.0)
        for view, (eye, target) in {
            "front": ((1.0, 1.3, 3.6), (0.0, 0.95, 0.0)),
            "back": ((-1.2, 1.4, -3.4), (0.0, 1.0, 0.0)),
            "side": ((3.6, 1.1, 0.3), (0.0, 0.95, 0.0)),
            "face": ((0.25, 1.70, 0.85), (0.0, 1.66, 0.0)),
        }.items():
            pc.render(cam, os.path.join(PREVIEW, f"police-rider-{view}.png"), eye, target)
    raise SystemExit(0)

# ---------------------------------------------------------------------------- motorcycle

WIDTH = 0.93  # outside the rear crash bars
AXLE_F, AXLE_R = 0.805, -0.71  # 1.515 m wheelbase
R_F, W_F = 0.300, 0.120  # 120/70ZR17
R_R, W_R = 0.315, 0.180  # 180/55ZR17
RIM_R = 0.216
RAKE = math.radians(25)
TRAIL = 0.099
SEAT_Y = 0.79


def axis_z(y):
    """z of the steering axis at height y (it meets the ground TRAIL ahead of the contact patch)."""
    return AXLE_F + TRAIL - y * math.tan(RAKE)


root = empty("PoliceShirobai")
HEAD = Vector((0.0, 0.82, axis_z(0.82)))
UP = Vector((0.0, math.cos(RAKE), -math.sin(RAKE)))  # along the steering axis
PIVOT_Y, PIVOT_Z = 0.46, -0.24
m = bc.Bike(21)

# Frame: head tube, a double cradle round the engine, seat rails, swingarm, twin shocks with their springs.
m.tube([HEAD - UP * 0.12, HEAD + UP * 0.11], 0.040, "black", segs=14)
for s in (1, -1):
    main = [(s * 0.040, 0.895, axis_z(0.895) - 0.03), (s * 0.115, 0.830, 0.22), (s * 0.135, 0.785, 0.00)]
    main += [(s * 0.140, 0.650, -0.17), (s * 0.135, PIVOT_Y, PIVOT_Z)]
    m.tube(bc.curve(main, 4), 0.0190, "black", segs=10)
    down = [(s * 0.045, 0.740, axis_z(0.740) - 0.03), (s * 0.115, 0.480, 0.365), (s * 0.130, 0.235, 0.330)]
    down += [
        (s * 0.140, 0.170, 0.180),
        (s * 0.140, 0.172, -0.120),
        (s * 0.138, 0.300, -0.225),
        (s * 0.135, PIVOT_Y, PIVOT_Z),
    ]
    m.tube(bc.curve(down, 4), 0.0165, "black", segs=10)
    rail = [(s * 0.135, 0.770, -0.03), (s * 0.115, 0.790, -0.30), (s * 0.100, 0.815, -0.62), (s * 0.085, 0.830, -0.84)]
    m.tube(bc.curve(rail, 3), 0.0140, "black", segs=8)
    m.box((s * 0.135, PIVOT_Y, PIVOT_Z), (0.030, 0.130, 0.090), "alloy", soft=0.014)
    bc.bolts(m, [(s * 0.150, PIVOT_Y, PIVOT_Z)], (s, 0, 0), 0.017)
    m.bar((s * 0.128, PIVOT_Y, PIVOT_Z + 0.02), (s * 0.130, R_R + 0.010, AXLE_R + 0.06), 0.034, 0.058, "alloy", 0.010)
    m.bar((s * 0.130, R_R, AXLE_R + 0.09), (s * 0.130, R_R, AXLE_R - 0.055), 0.030, 0.046, "alloy", 0.006)
    m.tube([(s * 0.145, R_R, AXLE_R), (s * 0.158, R_R, AXLE_R)], 0.019, "steel", segs=6)
    foot, top = Vector((s * 0.158, R_R + 0.055, AXLE_R + 0.11)), Vector((s * 0.128, 0.790, -0.47))
    m.tube([foot, foot.lerp(top, 0.45)], 0.022, "alloy", segs=12)
    m.tube([foot, top], 0.009, "steel", segs=8)
    m.tube([foot.lerp(top, 0.90), top], 0.024, "alloy", segs=12)
    way = (top - foot).normalized()
    u = way.orthogonal().normalized()
    w = way.cross(u)
    turns = [(i / 8, i / 8 * 2 * math.pi) for i in range(8 * 8 + 1)]
    coil = [foot.lerp(top, 0.16 + 0.093 * n) + (u * math.cos(t) + w * math.sin(t)) * 0.030 for n, t in turns]
    m.tube(coil, 0.0055, "steel", segs=5)
    # Footrest, its hanger; the pedal and the lever.
    m.box((s * 0.165, 0.345, -0.085), (0.018, 0.130, 0.090), "alloy", soft=0.008)
    m.tube([(s * 0.165, 0.325, -0.050), (s * 0.200, 0.325, -0.050)], 0.011, "steel", segs=8)
    m.bar((s * 0.198, 0.325, -0.050), (s * 0.272, 0.328, -0.050), 0.034, 0.020, "rubber", 0.006)
    lever = [(s * 0.180, 0.335, -0.02), (s * 0.198, 0.310, 0.06), (s * 0.200, 0.325, 0.125)]
    m.tube(bc.curve(lever, 3), 0.0070, "steel", segs=6)
    m.tube([(s * 0.190, 0.328, 0.125), (s * 0.238, 0.328, 0.125)], 0.010, "rubber", segs=8)
m.tube([(-0.14, R_R, AXLE_R), (0.14, R_R, AXLE_R)], 0.011, "steel", segs=8)

# Engine: an in-line four across the frame. Case, sump, covers, fins, head, two cam covers.
m.box((0.0, 0.330, 0.050), (0.400, 0.190, 0.40), "cast", soft=0.034)
m.box((0.0, 0.215, 0.080), (0.230, 0.090, 0.26), "cast", soft=0.026)
m.box((0.0, 0.420, -0.095), (0.300, 0.130, 0.17), "cast", soft=0.032)
for s, z, y, r in (
    (1, 0.080, 0.330, 0.098),
    (-1, 0.080, 0.330, 0.092),
    (-1, -0.080, 0.335, 0.108),
    (1, -0.095, 0.350, 0.070),
):
    cover = [
        (0.190, r + 0.008),
        (0.222, r + 0.006),
        (0.240, r - 0.006),
        (0.248, r - 0.026),
        (0.249, r * 0.5),
        (0.243, r * 0.42),
    ]
    cover = [(s * a, q) for a, q in (cover if s > 0 else reversed(cover))]
    m.lathe(cover, (0, y, z), "steel", segs=28)
    angles = [2 * math.pi * k / 8 + 0.2 for k in range(8)]
    bc.bolts(m, [(s * 0.220, y + r * math.sin(a), z + r * math.cos(a)) for a in angles], (s, 0, 0), 0.0055)
tilt = Matrix.Rotation(0.26, 3, "X")
base = Vector((0.0, 0.420, 0.155))
m.box(base + tilt @ Vector((0, 0.070, 0)), (0.350, 0.160, 0.140), "cast", rot=tilt, soft=0.012)
for k in range(6):
    m.box(base + tilt @ Vector((0, 0.020 + 0.023 * k, 0)), (0.385, 0.0065, 0.172), "cast", rot=tilt)
m.box(base + tilt @ Vector((0, 0.185, 0)), (0.385, 0.066, 0.175), "cast", rot=tilt, soft=0.014)
for z in (-0.048, 0.048):
    m.box(base + tilt @ Vector((0, 0.236, z)), (0.390, 0.044, 0.074), "steel", rot=tilt, soft=0.020)
    for s in (1, -1):
        p = base + tilt @ Vector((s * 0.188, 0.236, z))
        m.tube([p, p + Vector((s * 0.014, 0, 0))], 0.026, "steel", segs=16)
for x in (0.135, 0.045, -0.045, -0.135):  # leads and carburettors
    a = base + tilt @ Vector((x, 0.250, 0))
    m.tube(bc.curve([a, a + Vector((0, 0.030, -0.02)), Vector((x * 0.6, 0.800, 0.12))], 3), 0.006, "rubber", segs=5)
    b = base + tilt @ Vector((x, 0.185, -0.085))
    m.tube([b, b + Vector((0, 0.008, -0.075))], 0.026, "rubber", segs=10)
    m.box(b + Vector((0, 0.010, -0.110)), (0.066, 0.085, 0.060), "cast", soft=0.012)
m.box((0.0, 0.640, -0.120), (0.200, 0.140, 0.15), "plastic", soft=0.024)
# Radiator: core, tanks and guard bars; hoses.
lean = Matrix.Rotation(-0.15, 3, "X")
core = Vector((0.0, 0.575, 0.415))
m.box(core, (0.360, 0.270, 0.028), "cast", rot=lean, soft=0.004)
for i in range(12):
    m.box(core + lean @ Vector((0, -0.121 + 0.022 * i, 0.013)), (0.335, 0.004, 0.012), "black", rot=lean)
for s in (1, -1):
    m.box(core + Vector((s * 0.188, 0, 0)), (0.030, 0.285, 0.042), "black", rot=lean, soft=0.010)
    hose = [core + Vector((s * 0.150, 0.130, -0.02)), (s * 0.165, 0.690, 0.300), (s * 0.120, 0.640, 0.220)]
    m.tube(bc.curve(hose, 4), 0.016, "rubber", segs=8)
# Exhaust: four headers, side by side in front, together under the engine, one silencer on the right.
for x in (0.135, 0.045, -0.045, -0.135):
    a = base + tilt @ Vector((x, 0.180, 0.080))
    pipe = [a, a + Vector((0, -0.016, 0.045)), (x, 0.420, 0.375), (x * 0.95, 0.240, 0.350), (x * 0.75, 0.150, 0.230)]
    pipe += [(x * 0.35 - 0.02, 0.128, 0.040), (-0.045, 0.135, -0.070)]
    m.tube(bc.curve(pipe, 4), 0.0195, "heat", segs=10, whole=True)
    m.tube([a, a + Vector((0, -0.004, 0.012))], 0.031, "steel", segs=10)
m.tube(
    bc.curve([(-0.040, 0.135, -0.060), (-0.110, 0.150, -0.170), (-0.185, 0.215, -0.300)], 4), 0.034, "steel", segs=12
)
can = [Vector((-0.188, 0.220, -0.300)), Vector((-0.200, 0.262, -0.400)), Vector((-0.212, 0.350, -0.830))]
way = (can[2] - can[1]).normalized()
m.tube(
    [can[0], can[0].lerp(can[1], 0.5), can[1], can[2], can[2] + way * 0.016],
    [0.034, 0.052, 0.062, 0.060, 0.050],
    "steel",
    segs=20,
)
m.tube([can[2], can[2] + way * 0.050], 0.028, "black", segs=14)
for t in (0.10, 0.92):
    p = can[1].lerp(can[2], t)
    m.tube([p - way * 0.008, p + way * 0.008], 0.0650, "alloy", segs=20)
bc.chain(m, 0.088, (0.430, -0.110, 0.036), (R_R, AXLE_R, 0.100))
m.box((0.140, 0.425, -0.120), (0.090, 0.120, 0.130), "cast", soft=0.030)
m.bar((0.094, 0.490, -0.24), (0.094, R_R + 0.125, AXLE_R + 0.02), 0.034, 0.009, "steel", 0.002)
bc.caliper(m, (-0.096, R_R + 0.080, AXLE_R + 0.060), -1, Matrix.Rotation(-0.9, 3, "X"))

# Tank with its knee pads, filler; side covers; the seat; the tail and the mudguards.


def knees(p, turn):
    side = math.copysign(1, p.x) if abs(p.x) > 1e-6 else 0
    dent = 0.036 * fig.bump(p.z, 0.10, 0.13) * fig.bump(p.y, 0.945, 0.065)
    return Vector((p.x - side * dent * min(1.0, abs(p.x) / 0.10), p.y, p.z))


tank = [(0.015, 0.095, 0.850, 0.940), (0.060, 0.145, 0.842, 1.010), (0.160, 0.190, 0.835, 1.085)]
tank += [(0.300, 0.205, 0.835, 1.118), (0.430, 0.185, 0.850, 1.095), (0.520, 0.120, 0.885, 1.020)]
m.loft(tank, "PaintWhite", n=2.5, segs=30, steps=4, shape=knees)
m.lathe([(1.104, 0.046), (1.119, 0.046), (1.125, 0.038)], (0, 0, 0.305), "steel", segs=22, axis="Y")
for s in (1, -1):
    m.loft(
        [(0.030, 0.009, 0.905, 0.955), (0.110, 0.012, 0.885, 0.990), (0.200, 0.010, 0.895, 0.980)],
        "rubber",
        n=3.0,
        segs=12,
        steps=2,
        x=s * 0.166,
    )
    m.loft(
        [(-0.390, 0.016, 0.640, 0.765), (-0.240, 0.024, 0.580, 0.775), (-0.085, 0.018, 0.600, 0.775)],
        "PaintWhite",
        n=3.2,
        segs=16,
        steps=2,
        x=s * 0.150,
    )
    bc.bolts(m, [(s * 0.176, 0.735, -0.13), (s * 0.174, 0.660, -0.33)], (s, 0, 0), 0.007)
m.loft(
    [
        (0.030, 0.090, 0.800, 0.862),
        (-0.050, 0.145, 0.775, 0.812),
        (-0.190, 0.168, 0.768, SEAT_Y),
        (-0.330, 0.168, 0.772, SEAT_Y + 0.006),
        (-0.420, 0.150, 0.790, 0.842),
        (-0.560, 0.128, 0.808, 0.880),
        (-0.660, 0.085, 0.828, 0.880),
    ],
    "seat",
    n=3.0,
    segs=24,
    steps=3,
)
m.loft(
    [
        (-0.400, 0.148, 0.700, 0.800),
        (-0.620, 0.126, 0.735, 0.848),
        (-0.790, 0.090, 0.765, 0.852),
        (-0.850, 0.055, 0.785, 0.838),
    ],
    "PaintWhite",
    n=2.8,
    segs=20,
    steps=3,
)
m.guard((R_R, AXLE_R), R_R + 0.040, 0.100, 58, 172, "PaintWhite", crown=0.022, steps=16)

# Half fairing fixed to the frame, its headlight behind glass, indicators, the screen, the instruments.
nose = [(0.545, 0.195, 0.880, 1.085), (0.600, 0.250, 0.825, 1.115), (0.680, 0.262, 0.795, 1.120)]
nose += [(0.760, 0.232, 0.797, 1.098), (0.815, 0.185, 0.815, 1.060), (0.850, 0.138, 0.838, 1.010)]


def fairing(p, turn):
    """The brow leans back toward the screen; a crease runs from the headlight to the sides, hollow below."""
    front_ = fig.smooth(0.60, 0.80, p.z)
    side = math.copysign(1, p.x) if abs(p.x) > 1e-6 else 0
    line = 0.955 - 0.10 * (0.82 - p.z)
    crease = 0.012 * fig.bump(p.y, line, 0.014) - 0.016 * fig.bump(p.y, line - 0.062, 0.030)
    keep = min(1.0, abs(p.x) / 0.12)
    return Vector((p.x + side * crease * keep, p.y, p.z - 0.42 * front_ * max(0.0, p.y - 0.985)))


m.loft(nose, "PaintWhite", n=2.6, segs=56, steps=4, shape=fairing, ends=0.30)
lens = [(-0.060, 0.968), (-0.128, 0.950), (-0.112, 0.888), (-0.078, 0.862), (0.078, 0.862), (0.112, 0.888)]
lens += [(0.128, 0.950), (0.060, 0.968)]
hc.cut_end(m, 1, 0.80, lens[::-1], "HeadLamp", "PaintWhite", lip="black", depth=0.010, whole=True)
m.adopt("black")
for s in (1, -1):  # ducts below the headlight's ends, a dark inner shell towards the forks
    m.box((s * 0.168, 0.848, 0.795), (0.062, 0.022, 0.040), "black", rot=Matrix.Rotation(s * 0.70, 3, "Y"), soft=0.008)
m.loft([(0.535, 0.175, 0.900, 1.065), (0.575, 0.190, 0.880, 1.075)], "plastic", n=2.6, segs=24, steps=1)
for s, mat in ((1, "IndicatorL"), (-1, "IndicatorR")):
    m.box((s * 0.250, 0.905, 0.690), (0.040, 0.044, 0.100), "plastic", soft=0.014)
    m.box((s * 0.256, 0.905, 0.698), (0.040, 0.034, 0.088), mat, soft=0.012, fill=True)
SCREEN_W, SCREEN_H = 12, 5
sheets = []
for off in (0.0, -0.004):  # both faces: it is seen from the saddle too
    grid = []
    for j in range(SCREEN_H + 1):
        t = j / SCREEN_H
        half, y0, z0 = 0.215 - 0.035 * t - 0.030 * t**4, 1.085 + 0.265 * t, 0.745 - 0.150 * t - 0.035 * t * t
        row = []
        for i in range(SCREEN_W + 1):
            q = 2 * i / SCREEN_W - 1
            row.append(m.bm.verts.new((half * q, y0 - 0.030 * t * q**4, z0 - 0.085 * q * q + off)))
        grid.append(row)
    sheets.append(grid)
for grid, way in ((sheets[0], 1), (sheets[1], -1)):
    for j in range(SCREEN_H):
        for i in range(SCREEN_W):
            quad = [grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]]
            m.face(quad, "Screen", facing=(0, 0.4 * way, way), smooth=True)
rim = [v.co.copy() for v in sheets[0][0][::-1]] + [row[0].co.copy() for row in sheets[0][1:]]
rim += [v.co.copy() for v in sheets[0][-1][1:]] + [row[-1].co.copy() for row in sheets[0][-2::-1]]
m.tube(rim, 0.0042, "rubber", segs=5, closed=False)
dash = Matrix.Rotation(-0.80, 3, "X")
at = Vector((0.0, 1.085, 0.570))
m.box(at, (0.300, 0.115, 0.050), "plastic", rot=dash, soft=0.018)
for x in (-0.072, 0.072):  # two dials in bright rims
    p = at + dash @ Vector((x, 0.0, -0.024))
    q = dash @ Vector((0, 0, -1))
    m.tube([p, p + q * 0.012], 0.046, "steel", segs=20)
    m.tube([p, p + q * 0.013], 0.041, "black", segs=20)
m.box((0.0, 1.150, 0.600), (0.090, 0.055, 0.040), "plastic", soft=0.010)  # the radar's display

# Crash bars in front with the red lamps on the trumpets (left the megaphone, right the siren).
for s, mat in ((1, "BeaconL"), (-1, "BeaconR")):
    guard = [(s * 0.110, 0.700, 0.370), (s * 0.290, 0.690, 0.400), (s * 0.385, 0.600, 0.400), (s * 0.395, 0.420, 0.350)]
    guard += [(s * 0.300, 0.250, 0.250), (s * 0.140, 0.195, 0.150)]
    m.tube(bc.curve(guard, 4), 0.0150, "steel", segs=10)
    m.tube([(s * 0.385, 0.520, 0.385), (s * 0.130, 0.480, 0.330)], 0.0110, "steel", segs=8)
    c = Vector((s * 0.385, 0.680, 0.440))
    m.tube([c + Vector((0, -0.075, -0.045)), c + Vector((0, -0.010, -0.045))], 0.012, "black", segs=8)
    horn = [(-0.135, 0.020), (-0.125, 0.034), (-0.075, 0.040), (-0.030, 0.052), (0.000, 0.070), (0.006, 0.070)]
    m.lathe(horn, c, "PaintWhite", segs=24, axis="Z")
    dome = []
    for depth, r in ((0.004, 0.062), (0.020, 0.060), (0.036, 0.048), (0.046, 0.026), (0.049, 0.004)):
        around = [2 * math.pi * k / 20 for k in range(20)]
        dome.append([m.bm.verts.new(c + Vector((r * math.cos(t), r * math.sin(t), depth))) for t in around])
    for a, b in zip(dome, [*dome[1:], None], strict=True):
        for ring in [[a[k], a[(k + 1) % 20], b[(k + 1) % 20], b[k]] for k in range(20)] if b else [a]:
            uvs = [(0.5 + 0.42 * (v.co.x - c.x) / 0.062, 0.5 + 0.42 * (v.co.y - c.y) / 0.062) for v in ring]
            m.face(ring, mat, uvs=uvs, smooth=True)

# Side boxes with lids, latches and hinges, behind the rear crash bars; the radio's box on its carrier.
BOX_X, BOX_Y, BOX_Z = (0.225, 0.430), (0.445, 0.820), (-0.90, -0.42)
for s in (1, -1):
    xs = (s * BOX_X[0], s * BOX_X[1])
    m.span(*xs, BOX_Y[0], 0.760, *BOX_Z, "PaintWhite", soft=0.034)
    m.span(
        s * (BOX_X[0] - 0.004),
        s * (BOX_X[1] + 0.004),
        0.766,
        BOX_Y[1],
        BOX_Z[0] - 0.004,
        BOX_Z[1] + 0.004,
        "PaintWhite",
        soft=0.034,
    )
    m.span(s * BOX_X[0], s * (BOX_X[1] + 0.001), 0.756, 0.770, BOX_Z[0] + 0.012, BOX_Z[1] - 0.012, "steel")
    for z in (-0.78, -0.54):
        m.box((s * (BOX_X[1] + 0.006), 0.762, z), (0.012, 0.058, 0.030), "steel", soft=0.004)
    bar = [
        (s * 0.120, 0.790, -0.360),
        (s * 0.330, 0.800, -0.375),
        (s * 0.450, 0.770, -0.390),
        (s * 0.455, 0.600, -0.395),
    ]
    bar += [
        (s * 0.455, 0.440, -0.410),
        (s * 0.455, 0.415, -0.640),
        (s * 0.440, 0.420, -0.890),
        (s * 0.230, 0.430, -0.925),
    ]
    m.tube(bc.curve(bar, 4), 0.0135, "steel", segs=10)
    m.tube(
        bc.curve([(s * 0.455, 0.470, -0.400), (s * 0.300, 0.455, -0.350), (s * 0.140, 0.480, -0.290)], 3),
        0.0115,
        "steel",
        segs=8,
    )
    m.bar((s * 0.100, 0.640, -0.66), (s * 0.230, 0.640, -0.66), 0.030, 0.030, "black", 0.004)
for x in (-0.13, 0.0, 0.13):
    m.tube([(x, 0.880, -0.560), (x, 0.880, -0.950)], 0.009, "black", segs=8)
for z in (-0.60, -0.90):
    m.tube([(-0.16, 0.880, z), (0.16, 0.880, z)], 0.009, "black", segs=8)
    m.tube([(0.0, 0.880, z), (0.0, 0.820, z)], 0.014, "black", segs=8)
TOP_Y, TOP_Z = (0.892, 1.095), (-0.955, -0.595)
m.span(-0.185, 0.185, TOP_Y[0], 1.040, *TOP_Z, "PaintWhite", soft=0.030)
m.span(-0.189, 0.189, 1.046, TOP_Y[1], TOP_Z[0] - 0.004, TOP_Z[1] + 0.004, "PaintWhite", soft=0.022)
m.span(-0.180, 0.180, 1.036, 1.050, TOP_Z[0] + 0.006, TOP_Z[1] - 0.006, "rubber")
for x in (-0.11, 0.11):
    m.box((x, 1.040, TOP_Z[0] - 0.006), (0.030, 0.055, 0.012), "steel", soft=0.004)
yt = TOP_Y[1] - 0.004
m.lathe([(yt, 0.018), (yt + 0.028, 0.012), (yt + 0.034, 0.006)], (-0.150, 0, -0.925), "rubber", segs=10, axis="Y")
m.tube([(-0.150, yt + 0.02, -0.925), (-0.160, yt + 0.80, -0.985)], [0.0045, 0.0018], "black", segs=6)  # long antenna
m.lathe([(yt, 0.016), (yt + 0.024, 0.010)], (0.150, 0, -0.925), "rubber", segs=10, axis="Y")
m.tube([(0.150, yt + 0.02, -0.925), (0.150, yt + 0.30, -0.945)], [0.0045, 0.0030], "black", segs=6)
pole_top = 1.40
m.lathe([(yt, 0.034), (yt + 0.010, 0.034), (yt + 0.016, 0.020)], (0, 0, -0.925), "steel", segs=16, axis="Y")
m.tube([(0.0, yt, -0.925), (0.0, pole_top, -0.925)], [0.0150, 0.0135], "steel", segs=12)
collar = [(pole_top - 0.010, 0.030), (pole_top + 0.004, 0.072), (pole_top + 0.036, 0.074), (pole_top + 0.040, 0.066)]
m.lathe(collar, (0, 0, -0.925), "PaintWhite", segs=24, axis="Y")
dome = []
for up, r in ((0.034, 0.066), (0.085, 0.066), (0.112, 0.058), (0.132, 0.040), (0.143, 0.018), (0.145, 0.003)):
    around = [2 * math.pi * k / 24 for k in range(24)]
    dome.append([m.bm.verts.new((r * math.sin(t), pole_top + up, -0.925 + r * math.cos(t))) for t in around])
for a, b in zip(dome, [*dome[1:], None], strict=True):
    for k in range(24):
        ring = [a[k], a[(k + 1) % 24], b[(k + 1) % 24], b[k]] if b else [a[k], a[(k + 1) % 24], a[12]]
        if len({v.index if v.index >= 0 else id(v) for v in ring}) < len(ring) or len(set(ring)) < 3:
            continue
        mid = sum(v.co.x for v in ring) / len(ring)
        uvs = []
        for v in ring:  # the lens' picture is a disc: nothing outside it
            side, up = (v.co.z + 0.925) / 0.066, (v.co.y - pole_top - 0.090) / 0.055
            far = 0.44 / max(1.0, math.hypot(side, up))
            uvs.append((0.5 + side * far, 0.5 + up * far))
        m.face(ring, "BeaconL" if mid > 0 else "BeaconR", uvs=uvs, smooth=True)

# Tail lamp, rear indicators, plate (小型二輪, rear only) and its lamp.
m.box((0.0, 0.812, -0.862), (0.170, 0.062, 0.030), "plastic", soft=0.012)
m.box((0.0, 0.812, -0.874), (0.150, 0.046, 0.022), "TailLamp", soft=0.008, fill=True)
for s, mat in ((1, "IndicatorL"), (-1, "IndicatorR")):
    bc.indicator(m, (s * 0.040, 0.735, -0.850), (s * 0.165, 0.735, -0.880), mat)
hang = [(0.0, 0.770, -0.82), (0.0, 0.700, -0.90), (0.0, 0.640, -0.940)]
for a, b in zip(hang, hang[1:], strict=False):
    m.bar(a, b, 0.080, 0.016, "plastic", 0.004)
m.box((0.0, 0.660, -0.950), (0.080, 0.024, 0.036), "plastic", soft=0.006)
m.box((0.0, 0.648, -0.955), (0.055, 0.006, 0.020), "HeadLamp", fill=True)
bc.plate(m, (0.0, 0.580, -0.965), math.radians(12))
m.obj("Body", layout=POLICE_BIKE, skins=("PaintWhite",), parent=root, angle=40)
siren = empty("Siren", root, location=(-0.385, 0.68, 0.45))

# ---------------------------------------------------------------------------- steering

STEER_M = Matrix.Translation(HEAD) @ Matrix.Rotation(-RAKE, 4, "X")
m = bc.Bike(22)
axle_f = Vector((0.0, R_F, AXLE_F))
reach = (0.945 - R_F) / UP.y
bc.fork(m, axle_f, UP, 0.105, reach, 0.175, thick=1.12)
top = axle_f + UP * reach
bar_c = Vector((0.0, 1.030, top.z - 0.030))
GRIP = Vector((0.348, 1.045, bar_c.z - 0.095))
for s in (1, -1):
    m.tube([top + Vector((s * 0.045, 0, 0)), bar_c + Vector((s * 0.045, 0, 0))], 0.016, "alloy", segs=10)
    m.box(bar_c + Vector((s * 0.045, 0, 0)), (0.036, 0.040, 0.042), "alloy", soft=0.008)
half = [
    (0.405, 1.045, GRIP.z - 0.016),
    (0.270, 1.046, GRIP.z + 0.022),
    (0.130, 1.036, bar_c.z - 0.006),
    (0.0, 1.030, bar_c.z),
]
bar = [Vector((-x, y, z)) for x, y, z in half] + [Vector(p) for p in half[-2::-1]]
m.tube(bc.curve(bar, 3), 0.0118, "steel", segs=10)
for s in (1, -1):
    fitting = bc.controls(m, (s * GRIP.x, GRIP.y, GRIP.z), s, 0.058, lean=-0.26)
    bc.mirror(m, fitting, (s * 0.335, GRIP.y + 0.165, GRIP.z + 0.075), s, size=(0.130, 0.082))
    a = fitting + Vector((-s * 0.012, 0, 0.010))
    line = [
        a,
        a + Vector((-s * 0.09, 0.012, 0.060)),
        Vector((s * 0.060, 0.930, top.z + 0.050)),
        Vector((s * 0.050, 0.800, top.z + 0.020)),
    ]
    m.tube(bc.curve(line, 5), 0.0045, "rubber", segs=5)
    m.lathe(
        [(1.062, 0.020), (1.092, 0.021), (1.095, 0.017)], (s * 0.235, 0, GRIP.z + 0.045), "plastic", segs=14, axis="Y"
    )
    hose = [
        Vector((s * 0.215, 1.050, GRIP.z + 0.055)),
        Vector((s * 0.150, 0.880, top.z + 0.040)),
        Vector((s * 0.135, 0.600, AXLE_F - 0.090)),
    ]
    m.tube(bc.curve([*hose, Vector((s * 0.105, R_F + 0.13, AXLE_F - 0.13))], 5), 0.0048, "rubber", segs=5)
    bc.caliper(m, (s * 0.092, R_F + 0.085, AXLE_F - 0.110), s, Matrix.Rotation(0.65, 3, "X"))
    m.bar(
        (s * 0.074, R_F + 0.240, AXLE_F - 0.080), (s * 0.100, R_F + 0.095, AXLE_F - 0.058), 0.007, 0.055, "steel", 0.002
    )
m.guard((R_F, AXLE_F), R_F + 0.028, 0.074, 14, 156, "PaintWhite", steps=18)
steer = m.obj("Steer", matrix=STEER_M, layout=POLICE_BIKE, skins=("PaintWhite",), angle=40)
steer.parent = root
front = bc.wheel("WheelFront", R_F, W_F, 0.155, (1, -1), 23)
front.parent = steer
front.matrix_local = STEER_M.inverted() @ Matrix.Translation(axle_f)
rear = bc.wheel("WheelRear", R_R, W_R, 0.125, (-1,), 24, sprocket=0.104)
rear.parent = root
rear.location = (0.0, R_R, AXLE_R)

# ---------------------------------------------------------------------------- rider on the bike

PEG = Vector((0.232, 0.337, -0.050))
seat = riding.Seat(
    hips=Vector((0.0, 0.872, -0.200)),
    pelvis=math.radians(3),
    chest=math.radians(18),  # upright touring posture
    wrist={s: Vector((s * (GRIP.x - 0.010), GRIP.y + 0.046, GRIP.z - 0.076)) for s in (1, -1)},
    ankle={s: Vector((s * PEG.x, PEG.y + 0.098, PEG.z - 0.075)) for s in (1, -1)},
    elbow={s: Vector((s * 0.7, -0.75, -0.25)) for s in (1, -1)},
    knee={s: Vector((s * 0.18, 0.8, 0.6)) for s in (1, -1)},
    head=math.radians(5),
    sole=math.radians(6),
    toe_out=math.radians(6),
)
upper, lower = build_clothes()
seat.pose(upper)
seat.pose(lower)
for side in (1, -1):
    riding.add_fist(upper, side, Vector((side * GRIP.x, GRIP.y, GRIP.z)), seat.wrist[side], 1, GLOVE_UV)
rider = riding.finish(upper, "Rider", [pc.MAT["Jacket"], pc.MAT["Gloves"]])
legs = riding.finish(lower, "Lower", [pc.MAT["Breeches"], pc.MAT["Boots"]])
head = build_head("Head")
head.data.transform(Matrix.Translation(head.location))
head.location = (0.0, 0.0, 0.0)
seat.pose_head(head)
bpy.context.view_layer.update()
pc.join_into(rider, [legs, head])
rider.parent = root

# Origin at the middle of the overall length (tyre front to the rear hugger), as motorbike.glb.
bpy.context.view_layer.update()
zs = [
    (o.matrix_world @ v.co).z
    for o in root.children_recursive
    if o.type == "MESH" and o.name != "Rider"
    for v in o.data.vertices
]
SHIFT = (max(zs) + min(zs)) / 2
for o in root.children:
    o.location.z -= SHIFT
root["length"] = round(max(zs) - min(zs), 3)
root["width"] = WIDTH
root["height"] = round(pole_top + 0.035 + 0.11, 3)  # top of the rear beacon (antennas excluded)
root["wheelbase"] = round(AXLE_F - AXLE_R, 4)
root["frontAxleZ"] = round(AXLE_F - SHIFT, 4)
root["rearAxleZ"] = round(AXLE_R - SHIFT, 4)
root["wheelRadiusFront"] = R_F
root["wheelRadiusRear"] = R_R
root["steerAxisTilt"] = round(RAKE, 6)  # Steer's local +Y leans back by this much from vertical
root["seatHeight"] = SEAT_Y

pc.export_glb(OUT)
log(
    "exported",
    file=OUT,
    bytes=os.path.getsize(OUT),
    tris={o.name: pc.tris(o) for o in SCENE.objects if o.type == "MESH"},
    total=sum(pc.tris(o) for o in SCENE.objects if o.type == "MESH"),
)

# ---------------------------------------------------------------------------- previews (not exported)

if PREVIEW:
    os.makedirs(PREVIEW, exist_ok=True)
    cam = pc.preview_setup(lens=50, ground=6.0)
    rider_parts = [rider]
    views = {
        "front-left": ((3.4, 1.7, 3.9), (0.0, 0.85, 0.1), True),
        "rear-right": ((-3.4, 1.8, -3.9), (0.0, 0.9, -0.1), True),
        "left": ((5.4, 1.0, 0.0), (0.0, 0.85, 0.0), True),
        "right": ((-5.4, 1.0, 0.0), (0.0, 0.85, 0.0), True),
        "front": ((0.0, 1.1, 5.2), (0.0, 0.85, 0.0), True),
        "rear": ((0.0, 1.2, -5.2), (0.0, 0.85, 0.0), True),
        "bike-left": ((3.6, 1.2, 0.4), (0.0, 0.7, 0.0), False),
        "top": ((1.8, 3.8, -1.6), (0.0, 0.9, -0.3), False),
    }
    for view, (eye, target, with_rider) in views.items():
        for o in rider_parts:
            o.hide_render = not with_rider
        pc.render(cam, os.path.join(PREVIEW, f"police-shirobai-{view}.png"), eye, target)
