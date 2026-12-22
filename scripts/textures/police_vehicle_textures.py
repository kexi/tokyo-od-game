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
"""Procedural texture generator for Tokyo Open Drive police vehicle models.

Generates the police vehicles' lamps, plates, badge and lettering with reproducible procedural
techniques, fixed random seeds, and open-source licensed font (Noto Sans JP, SIL OFL 1.1).

Usage:
    uv run scripts/textures/police_vehicle_textures.py
"""

from __future__ import annotations

import math
import random
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

# Ensure sibling texture modules can be imported
SCRIPTS_DIR = Path(__file__).resolve().parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from car_textures import draw_license_plate, get_noto_font  # noqa: E402

# Deterministic seed for reproducible procedural generation
SEED = 42
random.seed(SEED)
np.random.seed(SEED)

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
OUTPUT_DIR = PROJECT_ROOT / "assets" / "police_vehicles" / "textures"

# Color constants
GREEN_PLATE = (18, 96, 48, 255)


def draw_text_with_tracking(
    draw: ImageDraw.ImageDraw,
    xy: tuple[int, int],
    text: str,
    font: ImageFont.FreeTypeFont,
    fill: tuple[int, ...] | str,
    tracking_px: int = 0,
) -> int:
    """Draw text with horizontal tracking (letter spacing) and return total width."""
    x, y = xy
    orig_x = x
    for char in text:
        draw.text((x, y), char, font=font, fill=fill)
        bbox = font.getbbox(char)
        char_width = bbox[2] - bbox[0] if bbox else 0
        x += char_width + tracking_px
    return x - orig_x - (tracking_px if text else 0)


def measure_text_with_tracking(text: str, font: ImageFont.FreeTypeFont, tracking_px: int = 0) -> int:
    """Measure total width of text rendered with tracking."""
    total = 0
    for char in text:
        bbox = font.getbbox(char)
        char_width = bbox[2] - bbox[0] if bbox else 0
        total += char_width + tracking_px
    return max(0, total - (tracking_px if text else 0))


def find_font_for_height(
    sample_text: str, target_height_px: float, bold: bool = True, initial_guess: int = 50
) -> tuple[ImageFont.FreeTypeFont, int]:
    """Find the font size that renders glyphs with visual height closest to target_height_px."""
    low = 10
    high = 400
    best_size = initial_guess
    best_diff = 9999.0
    for size in range(low, high, 2):
        f = get_noto_font(size, bold=bold)
        bbox = f.getbbox(sample_text)
        h = bbox[3] - bbox[1] if bbox else size
        diff = abs(h - target_height_px)
        if diff < best_diff:
            best_diff = diff
            best_size = size
        if h > target_height_px + 5:
            break
    return get_noto_font(best_size, bold=bold), best_size


# ----------------------------------------------------------------------
# 5: Patrol Door Decal (1024x256) - RGBA Transparent
# ----------------------------------------------------------------------
def patrol_door(width: int = 1024, height: int = 256) -> Image.Image:
    """Generate 'PATROL' side door decal in black (#111111), height ~60%, centered, wide tracking."""
    img = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    target_h = height * 0.60  # ~154px
    font, _ = find_font_for_height("PATROL", target_h, bold=True, initial_guess=200)

    text = "PATROL"
    tracking = 40
    tw = measure_text_with_tracking(text, font, tracking_px=tracking)
    bbox = font.getbbox("PATROL")
    bh = bbox[3] - bbox[1]

    tx = (width - tw) // 2
    ty = (height - bh) // 2 - bbox[1]

    draw_text_with_tracking(draw, (tx, ty), text, font, fill=(17, 17, 17, 255), tracking_px=tracking)
    return img


# ----------------------------------------------------------------------
# 6: Patrol Rear Decal (512x128) - RGBA Transparent
# ----------------------------------------------------------------------
def patrol_rear(width: int = 512, height: int = 128) -> Image.Image:
    """Generate 'PATROL' rear bumper decal in white (#F4F4F0), height ~65%, centered."""
    img = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    target_h = height * 0.65  # ~83px
    font, _ = find_font_for_height("PATROL", target_h, bold=True, initial_guess=100)

    text = "PATROL"
    tracking = 16
    tw = measure_text_with_tracking(text, font, tracking_px=tracking)
    bbox = font.getbbox("PATROL")
    bh = bbox[3] - bbox[1]

    tx = (width - tw) // 2
    ty = (height - bh) // 2 - bbox[1]

    draw_text_with_tracking(draw, (tx, ty), text, font, fill=(244, 244, 240, 255), tracking_px=tracking)
    return img


# ----------------------------------------------------------------------
# 7: Patrol Roof Decal (512x256) - RGBA Transparent
# ----------------------------------------------------------------------
def patrol_roof(width: int = 512, height: int = 256) -> Image.Image:
    """Generate rooftop patrol number '27' in black (#111111), height ~85%, centered."""
    img = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    target_h = height * 0.85  # ~218px
    font, _ = find_font_for_height("27", target_h, bold=True, initial_guess=280)

    text = "27"
    tracking = 10
    tw = measure_text_with_tracking(text, font, tracking_px=tracking)
    bbox = font.getbbox("27")
    bh = bbox[3] - bbox[1]

    tx = (width - tw) // 2
    ty = (height - bh) // 2 - bbox[1]

    draw_text_with_tracking(draw, (tx, ty), text, font, fill=(17, 17, 17, 255), tracking_px=tracking)
    return img


# ----------------------------------------------------------------------
# 8: Patrol Badge (128x128) - RGBA Transparent
# ----------------------------------------------------------------------
def generate_patrol_badge(width: int = 128, height: int = 128) -> Image.Image:
    """Generate generic gold shield badge: flat top, pointed bottom, gold bevel, recessed blank center circle."""
    img = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Classic pointed shield geometry
    shield_pts = [
        (22, 18),  # top-left
        (106, 18),  # top-right
        (106, 68),  # right-waist
        (64, 114),  # bottom-tip
        (22, 68),  # left-waist
    ]

    # Gold gradient fill
    shield_mask = Image.new("L", (width, height), 0)
    ImageDraw.Draw(shield_mask).polygon(shield_pts, fill=255)

    gold_grad = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    for y in range(height):
        t = y / float(height)
        # Rich gold gradient: light champagne gold at top -> deep amber gold at bottom
        r = int(248 * (1.0 - 0.3 * t))
        g = int(218 * (1.0 - 0.38 * t))
        b = int(90 * (1.0 - 0.65 * t))
        for x in range(width):
            gold_grad.putpixel((x, y), (r, g, b, 255))

    img.paste(gold_grad, (0, 0), mask=shield_mask)

    # Shield beveled outer border
    draw.polygon(shield_pts, outline=(130, 95, 15, 255), width=2)
    # Bright highlight on top and left edges
    draw.line([(22, 18), (106, 18)], fill=(255, 245, 180, 255), width=2)
    draw.line([(22, 18), (22, 68), (64, 114)], fill=(255, 235, 150, 255), width=2)
    # Dark shadow on right edge
    draw.line([(106, 18), (106, 68), (64, 114)], fill=(110, 75, 10, 255), width=2)

    # Inner recessed blank circle
    cx, cy = 64, 60
    cr = 22
    # Recessed shadow ring (dark top, light bottom)
    draw.ellipse(
        [cx - cr, cy - cr, cx + cr, cy + cr],
        fill=(195, 155, 45, 255),
        outline=(110, 75, 10, 255),
        width=2,
    )
    # Inner circle base
    draw.ellipse(
        [cx - (cr - 2), cy - (cr - 2), cx + (cr - 2), cy + (cr - 2)],
        fill=(215, 175, 55, 255),
    )
    # Subtle inner bevel
    draw.arc(
        [cx - (cr - 2), cy - (cr - 2), cx + (cr - 2), cy + (cr - 2)],
        start=180,
        end=360,
        fill=(120, 85, 15, 255),
        width=2,
    )
    draw.arc(
        [cx - (cr - 2), cy - (cr - 2), cx + (cr - 2), cy + (cr - 2)],
        start=0,
        end=180,
        fill=(255, 240, 160, 255),
        width=1,
    )

    return img


# ----------------------------------------------------------------------
# 9: Patrol Lightbar (512x128) - Opaque RGB
# ----------------------------------------------------------------------
def generate_patrol_lightbar(width: int = 512, height: int = 128) -> Image.Image:
    """Generate red emergency lightbar lens (half unit): 6 LED reflector modules, clear-red ends."""
    img = Image.new("RGBA", (width, height), (60, 8, 12, 255))

    # Base polycarbonate red lens background
    for y in range(height):
        for x in range(width):
            # u=0 and u=1 ends (outer 6% ~ 31px) are clearer brighter red
            u = x / float(width)
            edge_dist = min(u, 1.0 - u)
            end_boost = 1.0 + 0.35 * max(0.0, (0.06 - edge_dist) / 0.06)

            v_factor = math.sin((y / float(height)) * math.pi)
            rib = math.cos((x / 4.0) * (2.0 * math.pi)) * 10.0

            r_val = int(np.clip((140.0 + 75.0 * (v_factor**0.8) + rib) * end_boost, 0, 255))
            g_val = int(np.clip((8.0 + 12.0 * (v_factor**1.2)) * end_boost, 0, 255))
            b_val = int(np.clip((10.0 + 14.0 * (v_factor**1.2)) * end_boost, 0, 255))
            img.putpixel((x, y), (r_val, g_val, b_val, 255))

    # 6 LED reflector modules horizontally equidistant
    num_modules = 6
    margin_x = 48
    spacing = (width - 2 * margin_x) / (num_modules - 1)
    cy = height // 2

    overlay = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    odraw = ImageDraw.Draw(overlay)

    rx_max = int(spacing * 0.42)
    ry_max = 38

    for i in range(num_modules):
        mx = int(margin_x + i * spacing)

        # Chrome reflector cup
        for rx in range(rx_max, 0, -2):
            ry = int(ry_max * (rx / float(rx_max)))
            ref_shade = int(90 + 140 * math.cos((rx / float(rx_max)) * math.pi * 1.5) ** 2)
            odraw.ellipse(
                [mx - rx, cy - ry, mx + rx, cy + ry],
                fill=(min(255, ref_shade + 60), int(ref_shade * 0.25), int(ref_shade * 0.25), 110),
            )

        # Stepped Fresnel rings
        for step_r in [22, 14, 8]:
            odraw.ellipse(
                [mx - step_r, cy - int(step_r * 0.8), mx + step_r, cy + int(step_r * 0.8)],
                outline=(255, 160, 120, 180),
                width=1,
            )

        # High-power LED emitter die
        odraw.ellipse([mx - 9, cy - 8, mx + 9, cy + 8], fill=(255, 70, 50, 230))
        odraw.ellipse([mx - 5, cy - 5, mx + 5, cy + 5], fill=(255, 200, 140, 245))
        odraw.ellipse([mx - 2, cy - 2, mx + 2, cy + 2], fill=(255, 255, 245, 255))

    blurred_glow = overlay.filter(ImageFilter.GaussianBlur(1.5))
    img = Image.alpha_composite(img, overlay)
    img = Image.alpha_composite(img, blurred_glow)

    # Top and bottom housing shadow/bezel
    draw = ImageDraw.Draw(img)
    draw.rectangle([0, 0, width - 1, 3], fill=(30, 4, 6, 200))
    draw.rectangle([0, height - 4, width - 1, height - 1], fill=(30, 4, 6, 200))

    return img.convert("RGB")


# ----------------------------------------------------------------------
# 10: Patrol Speaker (256x128) - Opaque RGB
# ----------------------------------------------------------------------
def generate_patrol_speaker(width: int = 256, height: int = 128) -> Image.Image:
    """Generate siren speaker front: dark grey housing, perforated grille mesh, 4 corner bolts."""
    img = Image.new("RGBA", (width, height), (42, 45, 50, 255))
    draw = ImageDraw.Draw(img)

    # Inner recessed grille chamber
    gw = width - 24
    gh = height - 24
    gx0, gy0 = 12, 12
    gx1, gy1 = gx0 + gw, gy0 + gh

    draw.rounded_rectangle([gx0, gy0, gx1, gy1], radius=8, fill=(18, 20, 24, 255), outline=(24, 26, 30, 255), width=2)

    # Perforated circular hole mesh (staggered honeycomb grid)
    hole_r = 2.4
    dx = 8.0
    dy = 7.0
    cols = int(gw / dx) + 1
    rows = int(gh / dy) + 1

    for r in range(rows):
        for c in range(cols):
            offset_x = (dx / 2.0) if (r % 2 != 0) else 0.0
            hx = gx0 + 8 + c * dx + offset_x
            hy = gy0 + 8 + r * dy
            if gx0 + 6 < hx < gx1 - 6 and gy0 + 6 < hy < gy1 - 6:
                # Hole depth shadow
                draw.ellipse(
                    [hx - hole_r, hy - hole_r, hx + hole_r, hy + hole_r],
                    fill=(8, 9, 11, 255),
                    outline=(38, 42, 48, 255),
                    width=1,
                )

    # 4 Corner mounting hex bolts
    bolt_coords = [(10, 10), (width - 10, 10), (10, height - 10), (width - 10, height - 10)]
    for bx, by in bolt_coords:
        draw.ellipse([bx - 5, by - 5, bx + 5, by + 5], fill=(30, 32, 36, 255))
        draw.ellipse(
            [bx - 3, by - 3, bx + 3, by + 3],
            fill=(180, 185, 192, 255),
            outline=(100, 105, 112, 255),
            width=1,
        )
        draw.point([(bx - 1, by - 1)], fill=(240, 245, 255, 255))

    return img.convert("RGB")


# ----------------------------------------------------------------------
# 11: Patrol License Plate (512x256) - RGBA
# ----------------------------------------------------------------------
def generate_patrol_plate(width: int = 512, height: int = 256) -> Image.Image:
    """Generate 8-number police patrol car private plate: 品川 800 す 11-08."""
    return draw_license_plate(
        plate_type="private",
        place_text="品川",
        class_code="800",
        hiragana="す",
        number_text="11-08",
        width=width,
        height=height,
    )


# ----------------------------------------------------------------------
# 12: Red Beacon Lens (128x128) - Opaque RGB
# ----------------------------------------------------------------------
def generate_red_lens(width: int = 128, height: int = 128) -> Image.Image:
    """Generate circular emergency red beacon lens: concentric Fresnel rings, bright incandescent core."""
    img = Image.new("RGBA", (width, height), (22, 24, 28, 255))
    draw = ImageDraw.Draw(img)

    cx, cy = width // 2, height // 2
    r_max = width // 2 - 4

    for y in range(height):
        for x in range(width):
            dist = math.hypot(x - cx, y - cy)
            if dist <= r_max:
                t = dist / float(r_max)
                # Concentric Fresnel prism steps
                fresnel = 18.0 * math.cos(dist * (2.0 * math.pi / 6.0))
                # Falloff from bright center to darker ruby rim
                r_val = int(np.clip((230.0 * (1.0 - 0.65 * t) + fresnel), 20, 255))
                g_val = int(np.clip((35.0 * (1.0 - 0.8 * t) + fresnel * 0.1), 4, 255))
                b_val = int(np.clip((40.0 * (1.0 - 0.8 * t) + fresnel * 0.15), 6, 255))
                img.putpixel((x, y), (r_val, g_val, b_val, 255))

    # Bright incandescent bulb reflection core
    core_layer = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    cdraw = ImageDraw.Draw(core_layer)
    cdraw.ellipse([cx - 10, cy - 10, cx + 10, cy + 10], fill=(255, 140, 80, 200))
    cdraw.ellipse([cx - 5, cy - 5, cx + 5, cy + 5], fill=(255, 240, 200, 255))
    cdraw.ellipse([cx - 2, cy - 2, cx + 2, cy + 2], fill=(255, 255, 255, 255))

    core_glow = core_layer.filter(ImageFilter.GaussianBlur(1.5))
    img = Image.alpha_composite(img, core_layer)
    img = Image.alpha_composite(img, core_glow)

    # Outer chrome bezel ring
    draw = ImageDraw.Draw(img)
    draw.ellipse(
        [cx - r_max, cy - r_max, cx + r_max, cy + r_max],
        outline=(140, 145, 155, 255),
        width=3,
    )

    return img.convert("RGB")


# ----------------------------------------------------------------------
# 13: Unmarked Plate (512x256) - RGBA
# ----------------------------------------------------------------------
def generate_unmarked_plate(width: int = 512, height: int = 256) -> Image.Image:
    """Generate unmarked patrol car private plate: 品川 300 た 37-64."""
    return draw_license_plate(
        plate_type="private",
        place_text="品川",
        class_code="300",
        hiragana="た",
        number_text="37-64",
        width=width,
        height=height,
    )


# ----------------------------------------------------------------------
# 14: Shirobai Motorcycle Plate (460x250) - RGBA
# ----------------------------------------------------------------------
def _glyph_to_cell(ch: str, box_mm: tuple[float, float, float, float], k: int) -> tuple[Image.Image, tuple[int, int]]:
    """Render character large, crop to ink, and stretch to fit exact box_mm cell (x0, y0, x1, y1)."""
    font = get_noto_font(200, bold=True)
    canvas = Image.new("L", (260, 260), 0)
    ImageDraw.Draw(canvas).text((130, 130), ch, font=font, fill=255, anchor="mm")
    ink = canvas.crop(canvas.getbbox())
    x0, y0, x1, y1 = (round(v * k) for v in box_mm)
    return ink.resize((x1 - x0, y1 - y0), Image.Resampling.LANCZOS), (x0, y0)


def generate_shirobai_plate(width: int = 460, height: int = 250) -> Image.Image:
    """Generate small motorcycle (>250cc) rear plate: 230x125mm with green outer border.

    品川 2 す 11-08 (架空).
    """
    k = 2  # 2 px / mm -> 460 x 250 px
    img = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    # Base white plate
    d.rounded_rectangle([0, 0, width - 1, height - 1], radius=8 * k, fill=(248, 250, 246, 255))

    # Outer green border (distinctive requirement for 小型二輪 >= 251cc)
    border_inset = 3 * k
    d.rounded_rectangle(
        [border_inset, border_inset, width - 1 - border_inset, height - 1 - border_inset],
        radius=5 * k,
        outline=GREEN_PLATE,
        width=2 * k,
    )

    ink = Image.new("RGBA", img.size, GREEN_PLATE)
    cells = [
        ("2", (55, 13, 77, 43)),  # 分類番号 (小型二輪)
        ("品", (78, 13, 102, 43)),
        ("川", (103, 13, 127, 43)),
        ("す", (150, 13, 175, 43)),  # ひらがな
        ("1", (16.5, 53, 51.5, 113)),
        ("1", (62.5, 53, 97.5, 113)),
        ("0", (132.5, 53, 167.5, 113)),
        ("8", (178.5, 53, 213.5, 113)),
    ]

    for ch, box in cells:
        mask, pos = _glyph_to_cell(ch, box, k)
        img.paste(ink.crop((0, 0) + mask.size), pos, mask)

    # Center hyphen
    d.rectangle([107.5 * k, 79 * k, 122.5 * k, 87 * k], fill=GREEN_PLATE)

    # Bolt holes
    for x in (40, 138.5):
        cy = 28 * k
        d.ellipse([(x - 6) * k, cy - 6 * k, (x + 6) * k, cy + 6 * k], fill=(200, 204, 206, 255))
        d.ellipse([(x - 3) * k, cy - 3 * k, (x + 3) * k, cy + 3 * k], fill=(150, 154, 158, 255))

    return img


# # ----------------------------------------------------------------------
# 15: Shirobai Side Box Decal (512x256) - RGBA Transparent
# ----------------------------------------------------------------------
def generate_shirobai_box_side(width: int = 512, height: int = 256) -> Image.Image:
    """Generate motorcycle side box decal: Top 'PATROL' (height ~30%), Bottom '7' (height ~45%), centered."""
    img = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Top 'PATROL'
    target_h_patrol = height * 0.30  # ~77px
    font_patrol, _ = find_font_for_height("PATROL", target_h_patrol, bold=True, initial_guess=90)
    tracking_patrol = 20
    tw_p = measure_text_with_tracking("PATROL", font_patrol, tracking_px=tracking_patrol)
    bbox_p = font_patrol.getbbox("PATROL")
    tx_p = (width - tw_p) // 2
    ty_p = int(height * 0.12) - bbox_p[1]
    draw_text_with_tracking(
        draw, (tx_p, ty_p), "PATROL", font_patrol, fill=(17, 17, 17, 255), tracking_px=tracking_patrol
    )

    # Bottom '7'
    target_h_num = height * 0.45  # ~115px
    font_num, _ = find_font_for_height("7", target_h_num, bold=True, initial_guess=140)
    bbox_n = font_num.getbbox("7")
    tw_n = bbox_n[2] - bbox_n[0]
    bh_n = bbox_n[3] - bbox_n[1]
    tx_n = (width - tw_n) // 2 - bbox_n[0]
    ty_n = int(height * 0.50) + (int(height * 0.45) - bh_n) // 2 - bbox_n[1]
    draw.text((tx_n, ty_n), "7", font=font_num, fill=(17, 17, 17, 255))

    return img


# ----------------------------------------------------------------------
# 16: Shirobai Top Box Decal (256x256) - RGBA Transparent
# ----------------------------------------------------------------------
def generate_shirobai_box_top(width: int = 256, height: int = 256) -> Image.Image:
    """Generate top box machine number '07' in black, height ~70%, centered."""
    img = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    target_h = height * 0.70  # ~179px
    font, _ = find_font_for_height("07", target_h, bold=True, initial_guess=220)

    text = "07"
    tracking = 8
    tw = measure_text_with_tracking(text, font, tracking_px=tracking)
    bbox = font.getbbox("07")
    bh = bbox[3] - bbox[1]

    tx = (width - tw) // 2
    ty = (height - bh) // 2 - bbox[1]

    draw_text_with_tracking(draw, (tx, ty), text, font, fill=(17, 17, 17, 255), tracking_px=tracking)
    return img


# ----------------------------------------------------------------------
# 17: Shirobai Wheel (512x256) - RGBA
# ----------------------------------------------------------------------
def generate_shirobai_wheel(width: int = 512, height: int = 256) -> Image.Image:
    """Generate motorcycle wheel: Left 6-spoke dark cast wheel, Right drilled brake disc."""
    img = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    c, R = 128, 127
    rim_dark = (32, 34, 38, 255)

    # 1. Left half (u=0.25, v=0.5): 6-spoke cast wheel
    # Rim band
    d.ellipse([c - R, c - R, c + R, c + R], fill=rim_dark)
    # Outer silver lip accent line
    d.ellipse([c - R + 2, c - R + 2, c + R - 2, c + R - 2], outline=(175, 180, 188, 255), width=2)
    # Transparent open gaps
    d.ellipse([c - R + 14, c - R + 14, c + R - 14, c + R - 14], fill=(0, 0, 0, 0))

    # 6 Cast spokes
    num_spokes = 6
    for k in range(num_spokes):
        a = 2 * math.pi * k / num_spokes
        x1 = c + (R - 12) * math.cos(a)
        y1 = c + (R - 12) * math.sin(a)
        d.line([(c, c), (x1, y1)], fill=rim_dark, width=14)
        # Subtle spoke bevel highlight
        d.line([(c, c), (x1, y1)], fill=(75, 80, 88, 255), width=2)

    # Center hub
    d.ellipse([c - 32, c - 32, c + 32, c + 32], fill=(55, 58, 64, 255))
    d.ellipse([c - 14, c - 14, c + 14, c + 14], fill=(160, 165, 172, 255))

    # 2. Right half (u=0.75, v=0.5): Drilled steel brake disc
    c2 = 384
    # Steel disc friction ring
    d.ellipse([c2 - R, c - R, c2 + R, c + R], fill=(182, 186, 192, 255))
    # Inner open cut
    d.ellipse([c2 - 76, c - 76, c2 + 76, c + 76], fill=(0, 0, 0, 0))

    # Drilled holes pattern
    for k in range(24):
        a = 2 * math.pi * k / 24
        rr = 100 + (8 if k % 2 else -6)
        hx = c2 + rr * math.cos(a)
        hy = c + rr * math.sin(a)
        d.ellipse([hx - 4.5, hy - 4.5, hx + 4.5, hy + 4.5], fill=(0, 0, 0, 0))

    # Inner dark carrier floating bobbins & arms
    for k in range(6):
        a = 2 * math.pi * k / 6
        d.line([(c2, c), (c2 + 80 * math.cos(a), c + 80 * math.sin(a))], fill=(50, 52, 58, 255), width=14)
        # Floating bobbin pins
        bx = c2 + 76 * math.cos(a)
        by = c + 76 * math.sin(a)
        d.ellipse([bx - 6, by - 6, bx + 6, by + 6], fill=(130, 135, 142, 255))

    d.ellipse([c2 - 32, c - 32, c2 + 32, c + 32], fill=(50, 52, 58, 255))
    d.ellipse([c2 - 16, c - 16, c2 + 16, c + 16], fill=(0, 0, 0, 0))

    return img


# ----------------------------------------------------------------------
# Main Execution Entry Point
# ----------------------------------------------------------------------
def main() -> None:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    print("Generating police vehicle textures for Tokyo Open Drive...")

    generators = {
        # Patrol Car
        "patrol_badge.png": generate_patrol_badge,
        "patrol_lightbar.png": generate_patrol_lightbar,
        "patrol_speaker.png": generate_patrol_speaker,
        "patrol_plate.png": generate_patrol_plate,
        "red_lens.png": generate_red_lens,
        # Unmarked Cruiser
        "unmarked_plate.png": generate_unmarked_plate,
        # Shirobai
        "shirobai_plate.png": generate_shirobai_plate,
        "shirobai_box_side.png": generate_shirobai_box_side,
        "shirobai_box_top.png": generate_shirobai_box_top,
        "shirobai_wheel.png": generate_shirobai_wheel,
    }

    for filename, gen_fn in generators.items():
        img = gen_fn()
        out_path = OUTPUT_DIR / filename
        img.save(str(out_path), "PNG", optimize=True)
        file_size_kb = out_path.stat().st_size / 1024
        print(f"  -> Saved {out_path.name} ({img.width}x{img.height}, {img.mode}, {file_size_kb:.1f} KB)")

    print("\nAll police vehicle textures generated successfully!")


if __name__ == "__main__":
    main()
