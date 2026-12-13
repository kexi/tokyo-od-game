# /// script
# requires-python = ">=3.11"
# dependencies = [
#     "pillow>=10.0.0",
#     "numpy>=1.26.0",
#     "requests>=2.31.0",
# ]
# [tool.uv]
# exclude-newer = "2026-10-03T00:00:00Z"
# ///
"""Browser-tab / home-screen icon: a round 規制標識-style plate with a blue 「法」.

    uv run scripts/textures/favicon.py public

Writes favicon.ico (16, 32, 48), icon-192.png and apple-touch-icon.png (180, opaque: iOS fills
transparency with black) into the given folder. Same colours as the 法令厳守 plate on the start
screen and og_image.py: white ground, red ring, blue lettering. It is not a real sign (no sign has
a kanji alone on it), so it reads as the game's mark, not as a speed limit.

Each size is drawn at 8× and scaled down; the ring is thicker at the small sizes so it still reads
at 16 px. Text uses the pinned Noto Sans JP from car_textures.py (SIL OFL 1.1).
"""

from __future__ import annotations

import sys
from pathlib import Path

from car_textures import get_noto_font
from PIL import Image, ImageDraw

RED = (215, 38, 46)
BLUE = (27, 63, 149)
WHITE = (255, 255, 255)
NAVY = (11, 19, 32)  # index.html theme-color #0b1320
SS = 8  # supersampling


def plate(size: int, *, opaque: bool = False) -> Image.Image:
    """The round plate at `size` px; `opaque` puts it on the theme navy (for apple-touch-icon)."""
    big = size * SS
    img = Image.new("RGBA", (big, big), NAVY + (255,) if opaque else (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # Small icons fill the square; the touch icon leaves a margin because iOS rounds its corners.
    margin = round(big * (0.1 if opaque else 0.0))
    box = (margin, margin, big - 1 - margin, big - 1 - margin)
    dia = big - 2 * margin
    ring = dia * (0.16 if size <= 32 else 0.12)
    d.ellipse(box, fill=RED)
    d.ellipse(
        (box[0] + ring, box[1] + ring, box[2] - ring, box[3] - ring),
        fill=WHITE,
    )
    font = get_noto_font(round(dia * (0.62 if size <= 32 else 0.56)), bold=True)
    cx = cy = big / 2
    d.text((cx, cy), "法", font=font, fill=BLUE, anchor="mm")
    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    icons = [plate(s) for s in (16, 32, 48)]
    icons[2].save(out / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)], append_images=icons[:2])
    plate(192).save(out / "icon-192.png", optimize=True)
    plate(180, opaque=True).convert("RGB").save(out / "apple-touch-icon.png", optimize=True)


if __name__ == "__main__":
    main()
