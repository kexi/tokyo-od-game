"""Where each vehicle's skin lies on its paint picture. Shared by the pictures' script
(scripts/textures/vehicle_wear.py) and the models' (scripts/blender/*.py), so that a scratch by a door
handle or the dirt behind a wheel is drawn where the model has the handle and the wheel.

The picture holds five flat views of the body at one scale, each looking straight at that side:

    left side  | front
    right side | rear
    top        | spare (plain paint: small parts)

Game frame: +Y up, +Z forward, +X the vehicle's left. No numpy and no bpy here: both sides import it.
"""

from __future__ import annotations

from dataclasses import dataclass, field

GAP = 0.05  # m between two views, so that no view's edge samples its neighbour


@dataclass(frozen=True)
class Layout:
    name: str
    z0: float  # rear end
    z1: float  # front end
    y0: float  # the skin's lowest edge
    y1: float  # highest point the side view shows
    half: float  # half the width
    wheels: tuple[float, ...]  # hubs' z
    hub_y: float
    arch: float  # arch radius
    belt: tuple[tuple[float, float], ...]  # (z, y) where the side glass begins
    shuts: tuple[float, ...] = ()  # doors' vertical shut lines (z)
    handles: tuple[tuple[float, float], ...] = ()  # (z, y)
    fuel: tuple[float, float] | None = None  # the filler's lid, right side (z, y)
    tailgate: tuple[float, float] | None = None  # (y of the shut line, half width)
    bonnet: tuple[float, float] | None = None  # (z of the leading edge, half width)
    roof: tuple[float, float] = (0.0, 0.0)  # z of the roof's rear and front ends
    exhaust: tuple[float, float] | None = None  # (x, y)
    boot: tuple[float, float] | None = None  # a saloon's lid from above: (z of its front edge, half width)
    bow: tuple[float, float] = (0.0, 0.0)  # how far the corners stand back from the middle: nose, tail
    ground: float = 0.0  # the road's y
    cowl: float = 0.95  # z of the windscreen's foot
    screen: tuple[float, float] = (-1.85, -1.3)  # the rear screen's foot and top (z)
    seats: tuple[float, ...] = (-0.45, -1.22)  # the seats' backs (z), drawn in opaque glass
    wide: int = 1536  # texels across
    extra: dict[str, float] = field(default_factory=dict)

    @property
    def length(self) -> float:
        return self.z1 - self.z0

    @property
    def tall(self) -> float:
        return self.y1 - self.y0

    @property
    def size_m(self) -> tuple[float, float]:
        """The whole picture in metres."""
        return self.length + 2 * self.half + 3 * GAP, 2 * self.tall + 2 * self.half + 4 * GAP

    @property
    def size_px(self) -> tuple[int, int]:
        w, h = self.size_m
        return self.wide, int(round(self.wide * h / w / 8)) * 8

    def origin(self, view: str) -> tuple[float, float]:
        """Metres from the picture's lower left corner to a view's lower left corner."""
        x = GAP if view in ("left", "right", "top") else self.length + 2 * GAP
        low = GAP
        middle = low + 2 * self.half + GAP
        high = middle + self.tall + GAP
        y = {"top": low, "spare": low, "right": middle, "rear": middle, "left": high, "front": high}[view]
        return x, y

    def extent(self, view: str) -> tuple[float, float]:
        if view in ("left", "right"):
            return self.length, self.tall
        if view == "top":
            return self.length, 2 * self.half
        if view == "spare":
            return 2 * self.half, 2 * self.half
        return 2 * self.half, self.tall

    def view_of(self, n: tuple[float, float, float]) -> str:
        """The view a face with this normal is taken from."""
        x, y, z = n
        if abs(x) * 1.05 >= max(abs(y), abs(z)):
            return "left" if x > 0 else "right"
        if y > 0 and y >= abs(z) * 0.95:
            return "top"
        if y < 0 and -y >= abs(z):
            return "spare"
        return "front" if z > 0 else "rear"

    def uv(self, view: str, p: tuple[float, float, float]) -> tuple[float, float]:
        """glTF/Blender uv (v up) of a point in a view; held inside the view."""
        x, y, z = p
        ox, oy = self.origin(view)
        w, h = self.extent(view)
        if view in ("left", "right"):
            a, b = z - self.z0, y - self.y0
        elif view == "top":
            a, b = z - self.z0, x + self.half
        elif view == "spare":
            a, b = x + self.half, (z - self.z0) / self.length * h
        else:
            a, b = x + self.half, y - self.y0
        a, b = min(max(a, 0.0), w), min(max(b, 0.0), h)
        mw, mh = self.size_m
        return (ox + a) / mw, (oy + b) / mh


# scripts/blender/car.py: the hatchback of the player, of the taxis and of the traffic.
HATCHBACK = Layout(
    name="car",
    z0=-2.20,
    z1=2.20,
    y0=-0.70,
    y1=0.65,
    half=0.95,
    wheels=(1.35, -1.35),
    hub_y=-0.50,
    arch=0.41,
    belt=((-2.2, 0.20), (-1.9, 0.236), (-1.5, 0.238), (-0.5, 0.206), (0.5, 0.178), (0.93, 0.13), (2.2, 0.05)),
    shuts=(0.93, -0.36, -0.95),
    handles=((-0.24, 0.09), (-0.83, 0.105)),
    fuel=(-1.55, 0.09),
    tailgate=(-0.27, 0.62),
    bonnet=(1.99, 0.66),
    roof=(-1.3, 0.2),
    exhaust=(0.42, -0.60),
    bow=(0.17, 0.10),
    ground=-0.86,
)

# scripts/blender/police_car.py: the saloon of the patrol car and of the unmarked one, y from the ground.
SALOON = Layout(
    name="saloon",
    z0=-2.50,
    z1=2.50,
    y0=0.15,
    y1=1.50,
    half=0.93,
    wheels=(1.50, -1.42),
    hub_y=0.334,
    arch=0.385,
    belt=((-2.5, 0.96), (-1.5, 1.01), (-0.5, 0.985), (0.5, 0.965), (0.9, 0.94), (2.5, 0.82)),
    shuts=(0.86, -0.37, -1.16),
    handles=((-0.25, 0.875), (-1.03, 0.895)),
    fuel=(-1.72, 0.87),
    tailgate=(0.60, 0.60),
    bonnet=(2.30, 0.66),
    roof=(-1.15, 0.0),
    exhaust=(0.50, 0.27),
    boot=(-1.86, 0.64),
    bow=(0.20, 0.12),
    cowl=0.86,
    screen=(-1.80, -1.14),
    seats=(-0.42, -1.10),
    wide=2048,
)

# scripts/blender/truck.py: y from the ground (the trucks', the bus's and the ambulance's origin).
WING_VAN = Layout(
    name="truck10t",
    z0=-5.99,
    z1=5.99,
    y0=0.36,
    y1=3.80,
    half=1.25,
    wheels=(4.57, -1.245, -2.555),
    hub_y=0.506,
    arch=0.58,
    belt=((3.9, 2.02), (5.99, 2.02)),
    shuts=(5.63, 4.53),
    handles=((4.70, 1.90),),
    roof=(-5.99, 3.77),
    wide=2048,
    extra={"box": 3.77, "floor": 1.12, "gate": 1.78, "cab": 3.89, "head": 2.84},
)
FLATBED = Layout(
    name="truck8t",
    z0=-4.405,
    z1=4.405,
    y0=0.30,
    y1=2.80,
    half=1.25,
    wheels=(3.255, -2.245),
    hub_y=0.402,
    arch=0.47,
    belt=((2.45, 1.70), (4.405, 1.70)),
    shuts=(4.045, 3.085),
    handles=((3.25, 1.58),),
    roof=(2.45, 4.2),
    wide=2048,
    extra={"box": 2.235, "floor": 0.83, "gate": 1.40, "cab": 2.455, "head": 2.54},
)
# scripts/blender/bus.py
CITY_BUS = Layout(
    name="bus",
    z0=-5.25,
    z1=5.25,
    y0=0.22,
    y1=3.12,
    half=1.25,
    wheels=(2.80, -2.50),
    hub_y=0.478,
    arch=0.56,
    belt=((-5.25, 1.28), (5.25, 1.28)),
    roof=(-5.0, 5.0),
    exhaust=(0.75, 0.40),
    wide=2048,
)
# scripts/blender/ambulance.py
AMBULANCE = Layout(
    name="ambulance",
    z0=-2.80,
    z1=2.80,
    y0=0.30,
    y1=2.52,
    half=0.95,
    wheels=(1.80, -1.70),
    hub_y=0.36,
    arch=0.43,
    belt=((-2.8, 1.36), (1.0, 1.30), (2.0, 1.22), (2.8, 1.10)),
    shuts=(1.98, 0.86, -0.42),
    handles=((0.98, 1.12), (-0.28, 1.12)),
    fuel=(0.55, 0.98),
    roof=(-2.7, 0.9),
    exhaust=(-0.55, 0.32),
    wide=2048,
)
