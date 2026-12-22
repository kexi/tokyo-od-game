"""Where each printed face lies on streetside_signs.jpg, the one sheet of the kerbside's printed things.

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

# Samples of worn stuff on the sheet's free corners, SWATCH_PER_M texels to a metre: a part of several stays one mesh
# with one material, and its pieces take places of their own (scripts/blender/street_common.py Printed).
SWATCH_PER_M = 300.0
SWATCHES: dict[str, tuple[int, int, int, int]] = {
    "white": (512, 728, 800, 876),
    "metal": (800, 728, 1024, 876),
    "steel": (512, 876, 700, 1024),
    "dark": (700, 876, 880, 1024),
    "greenCloth": (880, 876, 1024, 1024),
    "coneRed": (1728, 588, 1888, 748),
    "cardboard": (1888, 588, 2048, 748),
    "wood": (1728, 748, 1888, 828),
    "woodDark": (1888, 748, 2048, 828),
    "sand": (1728, 828, 1834, 926),
    "brown": (1834, 828, 1940, 926),
    "red": (1940, 828, 2048, 926),
    "orange": (1728, 926, 1834, 1024),
    "yellow": (1834, 926, 1940, 1024),
    "purple": (1940, 926, 2048, 1024),
    "paleGreen": (1536, 828, 1632, 926),
    "leaf": (1632, 828, 1728, 926),
    "blue": (1536, 926, 1632, 1024),
}


def swatch_cell(name: str) -> tuple[int, int, int, int]:
    return SWATCHES[name]


def uv(cell: tuple[int, int, int, int]) -> tuple[float, float, float, float]:
    """A cell as (u0, v0, u1, v1): Blender's v runs up from the image's foot."""
    left, top, right, bottom = cell
    return (left / WIDTH, 1 - bottom / HEIGHT, right / WIDTH, 1 - top / HEIGHT)


# ---------------------------------------------------------------- what the things are made of
# street_parts.jpg (street_wear.py paints it, scripts/blender/street_common.py lays the parts on it): samples of
# worn stuff, PARTS_PER_M texels to a metre. A part takes a place of its own in its cell, so that no two are worn
# alike. The pale ones (enamel, plastic, pot, net) are multipliers: the game gives each thing its colour.
PARTS_WIDTH, PARTS_HEIGHT = 2048, 1024
PARTS_PER_M = 400.0
PARTS: dict[str, tuple[int, int, int, int]] = {
    "enamel": (0, 0, 1024, 720),  # painted sheet: vending machines, frames, small cars' trims
    "plastic": (1024, 0, 1536, 512),  # white plastic and painted housings, yellowed
    "steel": (1536, 0, 2048, 384),  # galvanised
    "rubber": (1536, 384, 2048, 512),
    "dark": (1024, 512, 1536, 768),  # black plastic and black paint
    "bin": (1536, 512, 1792, 768),
    "lid": (1792, 512, 2048, 768),
    "red": (0, 720, 512, 1024),  # the postbox
    "orange": (512, 720, 1024, 864),  # curve mirrors
    "wood": (512, 864, 1024, 1024),
    "pot": (1024, 768, 1344, 1024),  # unglazed clay
    "soil": (1344, 768, 1472, 896),
    "leaf": (1344, 896, 1472, 1024),  # one leaf, its rib along v
    "leafDark": (1472, 896, 1600, 1024),
    "flower": (1472, 768, 1600, 896),
    "net": (1600, 768, 1856, 1024),
    "glass": (1856, 768, 2048, 896),
    "lens": (1856, 896, 1952, 960),
    "tail": (1952, 896, 2048, 960),
    "plate": (1856, 960, 1952, 1024),
    "reflector": (1952, 960, 2048, 1024),
}
