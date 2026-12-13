# /// script
# requires-python = ">=3.12"
# dependencies = ["pillow>=10.0.0", "segno>=1.6.6"]
# ///
"""The QR code a teaser shows over the whole picture: the code on white with its quiet zone, a word under it.

    uv run scripts/teaser/qr.py <out.png> <url> [label]

Made here from the address, with no web service. Error level M: what is left after the video's
compression is read off another screen by a phone. Every module is MODULE px square, whole pixels,
so that its edges stay sharp in the frame.
"""

import sys

import segno
from PIL import Image, ImageDraw, ImageFont

MODULE = 5
# The quiet zone the standard asks for (ISO/IEC 18004: 4 modules).
QUIET = 4
LABEL_H = 28
LABEL_PX = 18
FONT = "/System/Library/Fonts/ヒラギノ角ゴシック W6.ttc"


def main() -> None:
    out, url = sys.argv[1], sys.argv[2]
    label = sys.argv[3] if len(sys.argv) > 3 else ""
    rows = [list(row) for row in segno.make(url, error="m", micro=False).matrix_iter(scale=MODULE, border=QUIET)]
    side = len(rows)
    img = Image.new("RGB", (side, side + (LABEL_H if label else 0)), "white")
    for y, row in enumerate(rows):
        for x, dark in enumerate(row):
            if dark:
                img.putpixel((x, y), (0, 0, 0))
    if label:
        font = ImageFont.truetype(FONT, LABEL_PX)
        # In the strip under the code, its quiet zone kept clear.
        ImageDraw.Draw(img).text((side / 2, side + LABEL_H / 2 - 5), label, fill="black", font=font, anchor="mm")
    img.save(out)


if __name__ == "__main__":
    main()
