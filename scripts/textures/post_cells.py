"""Where each worn sample lies on post_parts.jpg, the one picture of poles, signals, sign posts and rooftops.

Pure data, read by post_wear.py (which paints it) and by scripts/blender/post_common.py (which lays the parts
on it). Pixels from the picture's top left: (left, top, right, bottom).
"""

from __future__ import annotations

SIZE = 2048
PER_M = 300.0  # texels to a metre of a part, where it fits in its cell

CELLS: dict[str, tuple[int, int, int, int]] = {
    # Wrapped once round a whole pole, its foot at the cell's foot: these know where the ground is.
    "shaft": (0, 0, 384, 2048),  # the 電柱, 11.7 m of concrete
    "post": (384, 0, 640, 2048),  # a steel pole or an arm, whatever its length
    "band": (640, 0, 1024, 600),  # the 電柱's yellow and black sleeve
    # Samples: a part takes a place of its own in them.
    "porcelain": (640, 600, 832, 856),
    "black": (832, 600, 1024, 856),
    "cream": (640, 856, 1024, 1112),
    "tank": (640, 1112, 1024, 1496),
    "iron": (640, 1496, 1024, 1752),  # brackets, bands and bolts
    "sheet": (640, 1752, 1024, 2048),  # the bare aluminium of a sign's back
    "steel": (1024, 0, 1536, 512),
    "paint": (1536, 0, 2048, 512),  # a signal's grey
    "wall": (1024, 512, 1536, 1024),
    "slab": (1536, 512, 2048, 1024),
    "unit": (1024, 1024, 1536, 1536),  # an air conditioner's or a cabinet's painted sheet
    "frp": (1536, 1024, 2048, 1536),
    "fin": (1024, 1536, 1408, 1920),
    "frame": (1408, 1536, 1792, 1920),  # a hoarding's painted steel, the rustiest of all
    "door": (1792, 1536, 2048, 1920),
    "key": (1024, 1920, 1152, 2048),  # a push button's pale yellow
}
