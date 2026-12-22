# A generic police helicopter (medium twin-engine, skids) for TOKYO OPEN DRIVE: it flies over a
# car that does not stop for the police and lights it with its searchlight at night.
#
#   nix develop .#blender -c blender --background --factory-startup \
#     --python scripts/blender/police_heli.py -- [public/models/police_heli.glb] [preview-dir]
#
# Game coordinates (+Y up, nose toward +Z, ground at y = 0, the aircraft's left = +X), exported with
# export_yup=False, as the police cars. The origin is on the ground under the rotor mast; the skids
# stand on y = 0. The size is that of a medium twin (about 13.6 m nose to tail fin, a 13.8 m main
# rotor, about 4.1 m high): a class many police air units fly, but no particular type is copied.
#
# Nodes under the root (PoliceHeli, extras = dimensions):
#   Body        fuselage, tail boom, fin, stabiliser, engine cowling, mast, skids, lamps: one mesh.
#   MainRotor   origin on the rotor hub; five blades; spins about its local +Y (rotation.y).
#   TailRotor   origin on the tail-rotor hub on the fin's left (+X) side; four blades in the YZ
#               plane; spins about its local X (rotation.x).
#   Searchlight origin at the lamp's gimbal under the nose (right side); the lens faces local +Z,
#               so Object3D.lookAt(target) points it.
# Lamps keep separate materials so the game can light and flash them: AntiCollision (red, on the
# cowling and the belly), NavRed (left = +X stabiliser tip), NavGreen (right = −X tip), Strobe
# (white, fin top and tail), SearchLens (the searchlight's lens).
# White with a dark-blue band; no lettering, emblem, organisation name or registration (AGENTS.md).
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

sys.dont_write_bytecode = True  # no __pycache__ next to the scripts
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import police_common as pc  # noqa: E402
from police_common import Mesh, empty, join_into, log, material  # noqa: E402

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
OUT = os.path.abspath(ARGS[0]) if ARGS else os.path.join(pc.ROOT, "public", "models", "police_heli.glb")
PREVIEW = os.path.abspath(ARGS[1]) if len(ARGS) > 1 else None

ROTOR_R = 6.9  # main rotor radius (13.8 m disc)
ROTOR_BLADES = 5
HUB = Vector((0.0, 3.62, 0.0))
TAIL_R = 1.3
TAIL_BLADES = 4
TAIL_HUB = Vector((0.27, 2.75, -8.85))
LAMP = Vector((-0.62, 0.40, 2.90))  # searchlight gimbal, under the nose on the right
NOSE_Z, TAIL_Z = 4.42, -9.18

pc.reset()
SCENE = bpy.context.scene

# ---------------------------------------------------------------------------- materials

SKIN = "police_heli.jpg"  # scripts/textures/heli_wear.py: joints, rivets, soot, oil, chips
material("Paint", 0xF2F3F1, metallic=0.1, roughness=0.38, coat=0.4, tex=SKIN, tint=0xF6F7F5)
material("Band", 0x1C2F6B, metallic=0.2, roughness=0.38, coat=0.4, tex=SKIN, tint=0x223880)
material("Glass", 0x0F161E, metallic=0.4, roughness=0.08)  # opaque: no cabin inside
material("Trim", 0x17191C, roughness=0.6)
material("Rotor", 0x2A2C30, metallic=0.3, roughness=0.45)
material("Skid", 0x8C9096, metallic=0.8, roughness=0.35)
material("Exhaust", 0x6A5A4C, metallic=0.8, roughness=0.55)
material("Sensor", 0x22262B, metallic=0.5, roughness=0.25)
material("AntiCollision", 0xC8141A, roughness=0.2, emissive=0xFF2020)
material("NavRed", 0xC8141A, roughness=0.2, emissive=0xFF2A1A)
material("NavGreen", 0x16A040, roughness=0.2, emissive=0x20FF60)
material("Strobe", 0xE8ECF0, roughness=0.15, emissive=0xFFFFFF)
material("BladeTip", 0xE0B21C, roughness=0.55)
material("SearchBody", 0x30343A, metallic=0.6, roughness=0.35)
material("SearchLens", 0xF4F6F8, roughness=0.05, emissive=0xFFFFFF)

# ---------------------------------------------------------------------------- fuselage loft

# Stations along the length: (z, half width, bottom y, top y). Cabin from the nose to the rear of
# the cabin (z −1.6), tapering into the tail boom, which ends at the fin.
STATIONS = [
    (4.36, 0.26, 0.98, 1.36),
    (4.22, 0.56, 0.76, 1.66),
    (3.95, 0.84, 0.64, 1.94),
    (3.45, 1.03, 0.57, 2.13),
    (2.75, 1.11, 0.55, 2.24),
    (2.55, 1.12, 0.55, 2.26),
    (1.35, 1.15, 0.55, 2.30),
    (1.25, 1.15, 0.55, 2.30),
    (0.0, 1.15, 0.55, 2.30),
    (-0.15, 1.15, 0.55, 2.30),
    (-1.0, 1.13, 0.57, 2.28),
    (-1.6, 1.04, 0.63, 2.24),
    (-2.4, 0.76, 0.94, 2.14),
    (-3.2, 0.42, 1.34, 2.05),
    (-5.0, 0.32, 1.45, 2.00),
    (-7.5, 0.22, 1.58, 1.95),
    (-8.75, 0.18, 1.62, 1.97),
]
# Rows of the cross-section, as heights normalised from −1 (keel) to +1 (roof): the band and the
# window line fall on rows, so their edges stay straight.
ROWS = [-1.0, -0.9, -0.65, -0.35, -0.1, 0.05, 0.18, 0.62, 0.8, 0.93, 1.0]
EXP = 2.6  # superellipse exponent of the sections


def half_x(w, v):
    return w * max(0.0, 1.0 - abs(v) ** EXP) ** (1.0 / EXP)


def body_material(row, z):
    """Glass for the side windows (cabin, with a door pillar at z 1.25–1.35) and the windscreen
    wrapping the nose; the band on two rows (lower on the boom); paint elsewhere."""
    is_cabin = 0.0 < z < 2.55
    is_pillar = 1.25 < z < 1.35 or -0.15 < z < 0.0
    if is_cabin and row in (6, 7) and not is_pillar:
        return "Glass"
    if z > 2.75 and row >= 6:
        return "Glass"
    if z > -2.4 and row == 3:
        return "Band"
    if z <= -2.4 and row in (2, 3):
        return "Band"
    return "Paint"


def build_fuselage():
    m = Mesh(["Paint", "Band", "Glass"])
    rings = []
    for z, w, y0, y1 in STATIONS:
        yc, h = (y0 + y1) / 2, (y1 - y0) / 2
        bottom = m.bm.verts.new((0.0, y0, z))
        top = m.bm.verts.new((0.0, y1, z))
        left = [m.bm.verts.new((half_x(w, v), yc + h * v, z)) for v in ROWS[1:-1]]
        right = [m.bm.verts.new((-half_x(w, v), yc + h * v, z)) for v in ROWS[1:-1]]
        # Ring order: keel, up the left (+X) side, roof, down the right side.
        rings.append([bottom, *left, top, *reversed(right)])
    n = len(rings[0])
    nrows = len(ROWS) - 1

    def row_of(k):
        return k if k < nrows else n - 1 - k

    for a, b, sa, sb in zip(rings, rings[1:], STATIONS, STATIONS[1:], strict=False):
        z_mid = (sa[0] + sb[0]) / 2
        for k in range(n):
            j = (k + 1) % n
            m.face([a[k], a[j], b[j], b[k]], body_material(row_of(k), z_mid))
    # Nose: a fan to the tip; tail: a flat cap behind the fin.
    tip = m.bm.verts.new((0.0, (STATIONS[0][2] + STATIONS[0][3]) / 2 + 0.05, NOSE_Z))
    first = rings[0]
    for k in range(n):
        j = (k + 1) % n
        m.face([first[j], first[k], tip], "Glass" if row_of(k) >= 6 else "Paint")
    m.face(list(reversed(rings[-1])), "Paint", facing=(0, 0, -1))
    ob = m.obj("Body", smooth=True)
    pc.mark_sharp(ob, 50)
    return ob


# ---------------------------------------------------------------------------- the rest of the body


def build_cowling():
    """Engine cowling on the cabin roof, the mast fairing, intakes and exhausts."""
    m = Mesh(["Paint", "Trim", "AntiCollision", "Skid", "Exhaust"])
    m.loft_z(
        [
            (0.85, 0.30, 2.18, 2.30),
            (0.55, 0.62, 2.20, 2.70),
            (0.0, 0.72, 2.22, 2.86),
            (-1.2, 0.72, 2.20, 2.86),
            (-2.0, 0.55, 2.10, 2.70),
            (-2.45, 0.25, 2.05, 2.45),
        ],
        "Paint",
        n=2.4,
        segs=28,
    )
    for x in (0.55, -0.55):
        side = math.copysign(1, x)
        m.box((x, 2.55, 0.35), (0.09, 0.24, 0.44), "Trim", bevel=0.03, segs=3)  # intakes
        for k in range(4):
            m.box((x + side * 0.045, 2.47 + k * 0.05, 0.35), (0.02, 0.012, 0.36), "Skid", bevel=0.004)
        for k in range(6):  # cooling louvres of the engine doors
            m.box((side * 0.70, 2.5, -0.62 - k * 0.075), (0.03, 0.16, 0.022), "Trim", bevel=0.006)
        pipe = Vector((x * 0.9, 2.55, -1.85)), Vector((x * 1.05, 2.62, -2.35))
        m.tube(*pipe, 0.11, 0.125, "Exhaust", segs=20, caps=False)
        m.tube(pipe[1], pipe[0].lerp(pipe[1], 0.3), 0.112, 0.095, "Trim", segs=20)  # the dark inside
        m.tube(pipe[0].lerp(pipe[1], 0.93), pipe[1], 0.132, 0.132, "Exhaust", segs=20, caps=False)
    m.tube((0.0, 2.80, 0.0), (0.0, 3.50, 0.0), 0.2, 0.15, "Trim", segs=20)  # mast
    # Swashplate and the pitch links up to the hub.
    m.tube((0.0, 3.12, 0.0), (0.0, 3.19, 0.0), 0.27, 0.27, "Skid", segs=20)
    m.ellipsoid((0.0, 2.90, -1.75), (0.06, 0.07, 0.06), "AntiCollision", segs=10, rows=5)
    m.ellipsoid((0.0, 0.53, -0.6), (0.06, 0.06, 0.06), "AntiCollision", segs=10, rows=5)
    # Handles and hinges of the four doors, the step under them, the pitot tubes on the nose, the
    # wire cutters over and under it, the wipers, and the blade aerials on the belly and the boom.
    for s in (1, -1):
        for z in (1.5, 0.12):
            x = s * (half_x(1.15, -0.1) + 0.012)
            m.box((x, 1.36, z + 0.03), (0.03, 0.035, 0.15), "Trim", bevel=0.01)
        for z in (2.52, 1.2):
            for y in (1.0, 1.85):
                m.tube((s * 1.135, y - 0.05, z), (s * 1.135, y + 0.05, z), 0.014, 0.014, "Skid", segs=8)
        m.box((s * 1.2, 0.42, 0.85), (0.16, 0.03, 1.5), "Skid", bevel=0.012)
        for z in (0.2, 1.5):
            m.tube((s * 0.95, 0.62, z), (s * 1.18, 0.43, z), 0.018, 0.018, "Skid", segs=8)
        m.tube((s * 0.34, 0.86, 4.22), (s * 0.36, 0.82, 4.36), 0.016, 0.016, "Skid", segs=8)
        m.tube((s * 0.36, 0.82, 4.36), (s * 0.36, 0.82, 4.62), 0.013, 0.009, "Skid", segs=8)
        m.tube((s * 0.1, 1.68, 4.27), (s * 0.42, 1.98, 3.86), 0.012, 0.012, "Trim", segs=6)
    for y0, y1, z0, z1 in ((2.24, 2.62, 2.75, 2.95), (0.58, 0.2, 3.35, 3.5)):
        m.box((0, (y0 + y1) / 2, (z0 + z1) / 2), (0.02, abs(y1 - y0), 0.14), "Trim", bevel=0.006)
        m.tube((0, y0, z0 - 0.35), (0, y1, z0 + 0.02), 0.014, 0.014, "Trim", segs=6)
    for x, y, z, up in ((0.0, 0.52, 0.5, -1), (0.0, 0.54, -1.2, -1), (0.0, 2.03, -4.3, 1), (0.0, 2.0, -5.7, 1)):
        m.box((x, y + up * 0.09, z), (0.018, 0.2, 0.11), "Trim", bevel=0.008)
    return m.obj("Cowling", smooth=True)


def slab(m, outline, half_thickness, mat):
    """A thin plate in the YZ plane (fin) from its outline [(z, y)], both faces and edges."""
    left = [m.bm.verts.new((half_thickness, y, z)) for z, y in outline]
    right = [m.bm.verts.new((-half_thickness, y, z)) for z, y in outline]
    m.face(left, mat, facing=(1, 0, 0))
    m.face(list(reversed(right)), mat, facing=(-1, 0, 0))
    n = len(outline)
    for k in range(n):
        j = (k + 1) % n
        mid = Vector(((outline[k][0] + outline[j][0]) / 2, (outline[k][1] + outline[j][1]) / 2))
        centre = Vector((sum(z for z, _ in outline) / n, sum(y for _, y in outline) / n))
        out = (mid - centre).normalized()
        m.face([left[k], left[j], right[j], right[k]], mat, facing=(0, out.y, out.x))


def build_tail():
    m = Mesh(["Paint", "Band", "Skid", "NavRed", "NavGreen", "Strobe"])
    # Swept fin rising from the boom's end; the tail rotor turns on its left.
    slab(m, [(-7.85, 1.92), (-8.70, 3.95), (-9.18, 4.05), (-9.05, 1.70)], 0.06, "Paint")
    slab(m, [(-8.55, 1.64), (-8.95, 1.15), (-9.12, 1.15), (-9.0, 1.66)], 0.04, "Band")  # ventral fin
    # Horizontal stabiliser mid-boom, with end plates and the navigation lights at the tips.
    m.box((0.0, 1.86, -6.7), (2.6, 0.06, 0.55), "Paint", bevel=0.025, segs=3)
    for sign, lamp in ((1, "NavRed"), (-1, "NavGreen")):
        m.box((sign * 1.30, 1.90, -6.75), (0.04, 0.42, 0.50), "Band", bevel=0.016, segs=3)
        m.ellipsoid((sign * 1.34, 1.90, -6.55), (0.04, 0.04, 0.05), lamp, segs=8, rows=4)
    m.ellipsoid((0.0, 4.07, -9.10), (0.045, 0.045, 0.05), "Strobe", segs=8, rows=4)
    m.ellipsoid((0.0, 1.80, -8.82), (0.04, 0.04, 0.04), "Strobe", segs=8, rows=4)
    # Tail-rotor gearbox and shaft stub on the fin's left.
    m.tube((0.0, TAIL_HUB.y, TAIL_HUB.z), (TAIL_HUB.x - 0.04, TAIL_HUB.y, TAIL_HUB.z), 0.09, 0.07, "Skid", segs=16)
    # Drive-shaft cover along the boom's back and the tail skid under the fin.
    m.loft_z([(-2.9, 0.07, 1.98, 2.12), (-5.0, 0.065, 1.95, 2.06), (-7.9, 0.06, 1.90, 2.0)], "Paint", n=2.4, segs=14)
    m.tube((0.0, 1.62, -8.6), (0.0, 1.02, -9.05), 0.018, 0.018, "Skid", segs=8)
    ob = m.obj("Tail", smooth=True)
    pc.mark_sharp(ob, 35)
    return ob


def build_skids():
    m = Mesh(["Skid", "Trim"])
    r = 0.045
    for x in (1.22, -1.22):
        m.tube((x, 0.05, -1.75), (x, 0.05, 1.90), r, r, "Skid", segs=14)
        toe = [Vector((x, 0.05 + 0.27 * (k / 5) ** 2, 1.90 + 0.42 * k / 5)) for k in range(6)]
        for p0, p1 in zip(toe, toe[1:], strict=False):
            m.tube(p0, p1, r, r, "Skid", segs=14, caps=False)
        m.ellipsoid(toe[-1], (r, r, r), "Skid", segs=14, rows=6)
        m.ellipsoid((x, 0.05, -1.75), (r, r, r), "Skid", segs=14, rows=6)
        for z in (-1.5, -0.6, 0.4, 1.4):
            m.box((x, 0.02, z), (0.06, 0.03, 0.34), "Trim", bevel=0.01)  # wear shoes
        for z in (1.05, -1.05):
            m.tube((x, 0.05, z), (x * 0.78, 0.62, z), 0.04, 0.04, "Skid", segs=14)
            m.tube((x, 0.05, z - 0.07), (x, 0.05, z + 0.07), 0.058, 0.058, "Skid", segs=14)  # saddle
    for z in (1.05, -1.05):
        m.tube((0.96, 0.60, z), (-0.96, 0.60, z), 0.04, 0.04, "Skid", segs=14)
    # Sensor turret under the nose (left) and the searchlight's yoke mount (right).
    m.tube((0.60, 0.55, 3.05), (0.60, 0.48, 3.05), 0.05, 0.05, "Trim", segs=8)
    m.ellipsoid((0.60, 0.36, 3.05), (0.17, 0.17, 0.17), "Trim", segs=24, rows=14)
    m.tube((0.60, 0.37, 3.19), (0.60, 0.37, 3.225), 0.075, 0.07, "Sensor", segs=20)  # its windows
    m.tube((0.53, 0.28, 3.17), (0.53, 0.275, 3.2), 0.035, 0.032, "Sensor", segs=14)
    m.tube((LAMP.x, 0.56, LAMP.z), (LAMP.x, LAMP.y + 0.17, LAMP.z), 0.04, 0.04, "Trim", segs=8)
    m.box((LAMP.x, LAMP.y + 0.17, LAMP.z), (0.42, 0.03, 0.08), "Trim")
    for side in (1, -1):
        m.box((LAMP.x + side * 0.2, LAMP.y + 0.08, LAMP.z), (0.03, 0.18, 0.06), "Trim")
    ob = m.obj("Skids", smooth=True)
    pc.mark_sharp(ob, 40)
    return ob


# ---------------------------------------------------------------------------- moving parts


# An airfoil's outline: (share of the chord from the leading edge, share of the thickness).
FOIL = [(0.0, 0.0), (0.05, 0.55), (0.2, 1.0), (0.5, 0.8), (1.0, 0.06)]


def blade(m, place, stations, tip):
    """A blade through stations (radius, chord, thickness) in the dark of its skin, and its `tip` in
    the warning colour; place(across, up, radius) gives a point in the model."""
    outline = [(x - 0.3, t / 2) for x, t in FOIL] + [(x - 0.3, -t / 2) for x, t in reversed(FOIL[1:])]
    for part, mat in ((stations, "Rotor"), (tip, "BladeTip")):
        rings = [[m.bm.verts.new(place(x * c, t * th, r)) for x, t in outline] for r, c, th in part]
        n = len(outline)
        for a, b in zip(rings, rings[1:], strict=False):
            for k in range(n):
                j = (k + 1) % n
                m.face([a[k], a[j], b[j], b[k]], mat)
        m.face(list(reversed(rings[0])), mat)
        m.face(rings[-1], mat)


def build_main_rotor(parent):
    """Five blades and the hub, built at the hub (world coordinates) and parented there."""
    m = Mesh(["Rotor", "Trim", "Skid", "BladeTip"])
    m.tube((HUB.x, HUB.y - 0.12, HUB.z), (HUB.x, HUB.y + 0.12, HUB.z), 0.30, 0.26, "Trim", segs=24)
    m.ellipsoid((HUB.x, HUB.y + 0.13, HUB.z), (0.22, 0.10, 0.22), "Trim", segs=20, rows=8)
    for i in range(ROTOR_BLADES):
        rot = Matrix.Rotation(2 * math.pi * i / ROTOR_BLADES, 3, "Y")
        # Grip, then the blade: chord 0.53 m at the root to 0.45 m at the tip, 50 mm thick.
        m.box(HUB + rot @ Vector((0.0, 0.0, 0.42)), (0.18, 0.08, 0.36), "Trim", rot=rot, bevel=0.02)
        m.tube(HUB + rot @ Vector((0.14, -0.42, 0.24)), HUB + rot @ Vector((0.14, -0.02, 0.36)), 0.014, 0.014, "Skid")
        # The root is a cuff, then the full chord; the last hand's breadth is painted to be seen.
        blade(
            m,
            lambda x, y, r, rot=rot: HUB + rot @ Vector((x, y, r)),
            [(0.55, 0.16, 0.05), (0.8, 0.3, 0.05), (1.15, 0.53, 0.05), (6.45, 0.46, 0.05), (6.72, 0.45, 0.045)],
            [(6.72, 0.45, 0.045), (ROTOR_R, 0.36, 0.03)],
        )
    ob = m.obj("MainRotor", parent, Matrix.Translation(HUB), smooth=True)
    pc.mark_sharp(ob, 40)
    return ob


def build_tail_rotor(parent):
    """Four blades in the YZ plane on the fin's left, spinning about X."""
    m = Mesh(["Rotor", "Trim", "BladeTip"])
    m.tube(TAIL_HUB + Vector((-0.06, 0, 0)), TAIL_HUB + Vector((0.08, 0, 0)), 0.11, 0.09, "Trim", segs=10)
    for i in range(TAIL_BLADES):
        rot = Matrix.Rotation(2 * math.pi * i / TAIL_BLADES, 3, "X")
        blade(
            m,
            lambda z, x, r, rot=rot: TAIL_HUB + rot @ Vector((x, r, z)),
            [(0.12, 0.1, 0.03), (0.28, 0.2, 0.03), (1.12, 0.19, 0.028)],
            [(1.12, 0.19, 0.028), (TAIL_R, 0.15, 0.02)],
        )
    ob = m.obj("TailRotor", parent, Matrix.Translation(TAIL_HUB), smooth=True)
    pc.mark_sharp(ob, 40)
    return ob


def build_searchlight(parent):
    """The lamp alone (the yoke is on the body): a drum along +Z with the lens on its front."""
    m = Mesh(["SearchBody", "SearchLens"])
    back, front = LAMP + Vector((0, 0, -0.20)), LAMP + Vector((0, 0, 0.14))
    m.tube(back, front, 0.13, 0.16, "SearchBody", segs=16, caps=False)
    m.tube(front, front + Vector((0, 0, 0.03)), 0.175, 0.175, "SearchBody", segs=16, caps=False)  # bezel
    segs = 16
    ring = [
        m.bm.verts.new(front + Vector((0.16 * math.cos(a), 0.16 * math.sin(a), 0.02)))
        for a in (2 * math.pi * k / segs for k in range(segs))
    ]
    m.face(ring, "SearchLens", facing=(0, 0, 1))
    back_ring = [
        m.bm.verts.new(back + Vector((0.13 * math.cos(a), 0.13 * math.sin(a), 0.0)))
        for a in (2 * math.pi * k / segs for k in range(segs))
    ]
    m.face(back_ring, "SearchBody", facing=(0, 0, -1))
    return m.obj("Searchlight", parent, Matrix.Translation(LAMP), smooth=True)


# ---------------------------------------------------------------------------- assemble

root = empty("PoliceHeli")
body = build_fuselage()
join_into(body, [build_cowling(), build_tail(), build_skids()])
body.parent = root


def lay_skin(ob):
    """UVs by which way a face looks, onto the sheet's four views (heli_wear.py: heights and widths)."""
    z0, z1 = -9.3, 4.5
    px = 1536 / (z1 - z0)
    total = 2 * 424 + 2 * 304
    views = {"left": (0, 424, 0.4), "right": (424, 424, 0.4), "top": (848, 304, -1.35), "belly": (1152, 304, -1.35)}
    layer = ob.data.uv_layers["UVMap"].data
    for p in ob.data.polygons:
        if ob.data.materials[p.material_index].name not in ("Paint", "Band"):
            continue
        n = p.normal
        flat = abs(n.y) > 0.8
        start, height, low = views[("top" if n.y > 0 else "belly") if flat else ("left" if n.x > 0 else "right")]
        for i in p.loop_indices:
            co = ob.data.vertices[ob.data.loops[i].vertex_index].co
            up = min(max(((co.x if flat else co.y) - low) * px, 1.0), height - 1.0)
            layer[i].uv = ((co.z - z0) / (z1 - z0), 1 - (start + height - up) / total)


lay_skin(body)
rotor = build_main_rotor(root)
tail_rotor = build_tail_rotor(root)
lamp = build_searchlight(root)

root["length"] = round(NOSE_Z - TAIL_Z, 3)
root["width"] = 2.6  # stabiliser span (the skids are 2.53 m apart outside)
root["height"] = 4.1
root["rotorRadius"] = ROTOR_R
root["rotorBlades"] = ROTOR_BLADES
root["rotorHubY"] = round(HUB.y, 3)
root["tailRotorRadius"] = TAIL_R
root["tailRotorBlades"] = TAIL_BLADES
root["searchlight"] = [round(LAMP.x, 3), round(LAMP.y, 3), round(LAMP.z, 3)]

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
    cam = pc.preview_setup(lens=35, ground=14.0)
    rotor.rotation_euler.y = 0.3
    views = {
        "front-left": ((10.0, 4.0, 11.0), (0.0, 1.8, -1.5)),
        "rear-right": ((-10.0, 4.5, -12.0), (0.0, 1.8, -2.5)),
        "left": ((16.0, 2.2, -2.0), (0.0, 2.0, -2.0)),
        "top": ((0.5, 22.0, -1.0), (0.0, 0.0, -1.2)),
        "nose": ((-2.5, 0.6, 7.5), (-0.4, 0.8, 2.8)),
    }
    for view, (eye, target) in views.items():
        pc.render(cam, os.path.join(PREVIEW, f"police-heli-{view}.png"), eye, target)
    # Aimed: the lamp turned down and to the right, as the game aims it at a car.
    lamp.rotation_euler = (math.radians(50), math.radians(-30), 0.0)
    tail_rotor.rotation_euler.x = 0.5
    pc.render(cam, os.path.join(PREVIEW, "police-heli-aimed.png"), (-3.0, 0.7, 6.5), (-0.6, 0.4, 2.9))
