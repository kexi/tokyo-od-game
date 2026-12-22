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
"""Procedural texture generator for Tokyo Open Drive ambulance model.

Generates the red light bar's lens and the number plate with reproducible procedural techniques,
fixed random seeds, and open-source licensed font (Noto Sans JP, SIL OFL 1.1). The body's red band,
its lettering and its dirt are part of the skin's picture (heavy_wear.py).

Usage:
    uv run scripts/textures/ambulance_textures.py
"""

from __future__ import annotations

import math
import random
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

# Ensure sibling texture modules can be imported
SCRIPTS_DIR = Path(__file__).resolve().parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from car_textures import draw_license_plate  # noqa: E402

# Deterministic seed for reproducible procedural generation
SEED = 42
random.seed(SEED)
np.random.seed(SEED)

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
OUTPUT_DIR = PROJECT_ROOT / "assets" / "ambulance" / "textures"


# ----------------------------------------------------------------------
# 4: Ambulance Lightbar (256x64) - Opaque Fresnel LED Lens / Emissive
# ----------------------------------------------------------------------
def generate_ambulance_lightbar(width: int = 256, height: int = 64) -> Image.Image:
    """Generate rooftop emergency red lightbar lens texture with LED nodes and reflectors."""
    # 1. Base deep ruby-red polycarbonate lens background
    y_coords, x_coords = np.mgrid[0:height, 0:width].astype(np.float32)

    # Vertical gradient: darker at top and bottom housing rims
    v_factor = np.sin((y_coords / height) * np.pi)
    base_r = 130.0 + 75.0 * (v_factor**0.8)
    base_g = 6.0 + 10.0 * (v_factor**1.2)
    base_b = 8.0 + 12.0 * (v_factor**1.2)

    # Subtle Fresnel vertical fluting/ribs on the outer lens (period of 4 pixels)
    fresnel_ribs = np.cos((x_coords / 4.0) * (2.0 * np.pi)) * 14.0
    base_r = np.clip(base_r + fresnel_ribs, 0.0, 255.0)

    # Lens edge bezel (top and bottom border shadow)
    bezel_mask = np.ones((height, width), dtype=np.float32)
    bezel_mask[0:3, :] *= 0.35
    bezel_mask[-3:, :] *= 0.35
    base_r *= bezel_mask
    base_g *= bezel_mask
    base_b *= bezel_mask

    rgb_base = np.stack([base_r, base_g, base_b], axis=-1).astype(np.uint8)
    img = Image.fromarray(rgb_base, "RGB").convert("RGBA")

    # 2. Procedural LED nodes and multi-faceted parabolic reflectors
    # 8 LED light emitter modules arranged horizontally
    num_leds = 8
    led_margin = 16
    led_spacing = (width - 2 * led_margin) / (num_leds - 1)
    led_cy = height // 2

    overlay = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    odraw = ImageDraw.Draw(overlay)

    # Draw reflector cups behind each LED
    reflector_radius_x = int(led_spacing * 0.44)
    reflector_radius_y = 22

    for i in range(num_leds):
        cx = int(led_margin + i * led_spacing)

        # Chrome/silver faceted parabolic reflector cup
        for rx in range(reflector_radius_x, 0, -2):
            ry = int(reflector_radius_y * (rx / reflector_radius_x))
            ref_shade = int(80 + 140 * math.cos((rx / reflector_radius_x) * math.pi * 1.5) ** 2)
            odraw.ellipse(
                [cx - rx, led_cy - ry, cx + rx, led_cy + ry],
                fill=(min(255, ref_shade + 60), int(ref_shade * 0.3), int(ref_shade * 0.3), 110),
            )

        # Concentric stepped prism rings around LED
        for step_r in [12, 8, 5]:
            odraw.ellipse(
                [cx - step_r, led_cy - int(step_r * 0.8), cx + step_r, led_cy + int(step_r * 0.8)],
                outline=(255, 140, 100, 160),
                width=1,
            )

        # High-intensity LED emitter die (white-hot core + intense crimson glow)
        odraw.ellipse([cx - 7, led_cy - 6, cx + 7, led_cy + 6], fill=(255, 60, 40, 220))
        odraw.ellipse([cx - 4, led_cy - 4, cx + 4, led_cy + 4], fill=(255, 190, 120, 240))
        odraw.ellipse([cx - 2, led_cy - 2, cx + 2, led_cy + 2], fill=(255, 250, 235, 255))

    # Apply slight bloom to overlay
    blurred_glow = overlay.filter(ImageFilter.GaussianBlur(1.2))
    img = Image.alpha_composite(img, overlay)
    img = Image.alpha_composite(img, blurred_glow)

    # 3. Micro-grain diffusion texture across the lens
    noise = np.random.uniform(-4.0, 4.0, (height, width, 3)).astype(np.float32)
    img_arr = np.array(img, dtype=np.float32)
    img_arr[:, :, :3] = np.clip(img_arr[:, :, :3] + noise, 0, 255)
    return Image.fromarray(img_arr.astype(np.uint8), "RGBA")


def generate_ambulance_plate() -> Image.Image:
    """Class 8 (特種用途自動車) on the white ground of a private vehicle; the number is made up."""
    return draw_license_plate("private", "品川", "830", "さ", "24-68")


# ----------------------------------------------------------------------
# Main Execution Entry Point
# ----------------------------------------------------------------------
def main() -> None:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    print("Generating ambulance textures for Tokyo Open Drive...")

    generators = {
        "ambulance_lightbar.png": generate_ambulance_lightbar,
        "ambulance_plate.png": generate_ambulance_plate,
    }

    for filename, gen_fn in generators.items():
        print(f"Generating {filename}...")
        img = gen_fn()
        out_path = OUTPUT_DIR / filename
        img.save(str(out_path), "PNG", optimize=True)
        file_size_kb = out_path.stat().st_size / 1024
        print(f"  -> Saved {out_path.name} ({img.width}x{img.height}, {img.mode}, {file_size_kb:.1f} KB)")

    print("\nAll ambulance textures generated successfully!")


if __name__ == "__main__":
    main()
