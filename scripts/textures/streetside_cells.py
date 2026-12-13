"""Where each printed face lies on streetside_signs.png, the one sheet of the kerbside's printed things.

Pure data, read by streetside_textures.py (which paints the sheet) and by
scripts/blender/kerbside_parts.py (which maps the parts onto it), so that a cell is written down once.
Pixels from the sheet's top left: (left, top, right, bottom).
"""

from __future__ import annotations

WIDTH, HEIGHT = 2048, 1024

CELLS: dict[str, tuple[int, int, int, int]] = {
    "noboriA": (0, 0, 256, 1024),
    "noboriB": (256, 0, 512, 1024),
    "board": (512, 0, 1024, 717),
    # The awnings' cloth: the wall's edge at the top, the valance's hem at the foot.
    "awningRed": (1028, 4, 1360, 180),
    "awningGreen": (1368, 4, 1700, 180),
    "awningPlain": (1708, 4, 2040, 180),
    "shutter": (1028, 188, 1536, 596),
    "cardSale": (1544, 188, 1672, 268),
    "cardPrice": (1544, 276, 1672, 356),
    "crate": (1680, 188, 1936, 284),
    # The roadworks' board (550 x 1,400 mm) and the bars between its cones.
    "worksSign": (1544, 372, 1720, 820),
    "bar": (1680, 292, 2040, 316),
    # タクシー乗り場's board (a square) and the 周辺案内図's (1,680 x 1,130 mm).
    "taxi": (1728, 324, 1984, 580),
    "map": (1028, 608, 1536, 950),
}

# Plain colours in a grid of squares on the sheet's free corner: a part of several colours stays one
# mesh with one material.
SWATCHES: dict[str, tuple[int, int, int]] = {
    "white": (238, 238, 234),
    "metal": (176, 180, 184),
    "steel": (112, 117, 122),
    "dark": (38, 40, 43),
    "wood": (158, 118, 76),
    "woodDark": (98, 70, 44),
    "cardboard": (190, 154, 108),
    "greenCloth": (38, 92, 62),
    "leaf": (74, 128, 52),
    "orange": (226, 130, 34),
    "red": (190, 42, 36),
    "yellow": (232, 196, 60),
    "purple": (96, 58, 112),
    "paleGreen": (170, 196, 104),
    "blue": (50, 94, 156),
    "brown": (132, 92, 58),
    "coneRed": (206, 52, 30),
    "sand": (150, 140, 118),
}
SWATCH_COLUMNS, SWATCH_SIZE = 8, 64
SWATCH_LEFT, SWATCH_TOP = 512, 728


def swatch_cell(name: str) -> tuple[int, int, int, int]:
    i = list(SWATCHES).index(name)
    x = SWATCH_LEFT + (i % SWATCH_COLUMNS) * SWATCH_SIZE
    y = SWATCH_TOP + (i // SWATCH_COLUMNS) * SWATCH_SIZE
    return (x, y, x + SWATCH_SIZE, y + SWATCH_SIZE)


def uv(cell: tuple[int, int, int, int]) -> tuple[float, float, float, float]:
    """A cell as (u0, v0, u1, v1): Blender's v runs up from the image's foot."""
    left, top, right, bottom = cell
    return (left / WIDTH, 1 - bottom / HEIGHT, right / WIDTH, 1 - top / HEIGHT)
