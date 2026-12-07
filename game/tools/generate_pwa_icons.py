#!/usr/bin/env python3
"""Generate opaque RGB PNG icons for iOS Home Screen & PWA manifest from heroine portrait."""

from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SRC_PATH = ROOT / "public" / "assets" / "chars" / "char_boss.png"
OUT_DIR = ROOT / "public" / "icons"

TARGETS = [
    ("apple-touch-icon.png", 180),
    ("icon-192.png", 192),
    ("icon-512.png", 512),
]


def make_radial_bg(size: int) -> Image.Image:
    """Create a warm espresso-to-champagne-gold radial gradient background (RGB)."""
    cx, cy = size * 0.5, size * 0.36
    max_d = size * 0.78
    c_inner = (140, 83, 25)   # #8c5319 champagne-amber center
    c_outer = (59, 32, 13)    # #3b200d espresso edge

    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        dy = y - cy
        for x in range(size):
            dx = x - cx
            t = min(1.0, ((dx * dx + dy * dy) ** 0.5) / max_d)
            # Smooth ease-out curve
            t = t * t * (3.0 - 2.0 * t)
            r = int(c_inner[0] + (c_outer[0] - c_inner[0]) * t)
            g = int(c_inner[1] + (c_outer[1] - c_inner[1]) * t)
            b = int(c_inner[2] + (c_outer[2] - c_inner[2]) * t)
            px[x, y] = (r, g, b)
    return img


def render_icon(hero: Image.Image, size: int) -> Image.Image:
    canvas = make_radial_bg(size).convert("RGBA")

    # Crop upper portrait neatly (focus on face + shoulders)
    hw, hh = hero.size
    crop_h = int(min(hh, hw * 1.05))
    cropped = hero.crop((0, 0, hw, crop_h))

    # Fit portrait inside icon with clean top margin
    target_h = int(size * 0.92)
    scale = target_h / cropped.height
    new_w = max(1, int(round(cropped.width * scale)))
    new_h = max(1, int(round(cropped.height * scale)))
    resized = cropped.resize((new_w, new_h), Image.Resampling.LANCZOS)

    paste_x = (size - new_w) // 2
    paste_y = size - new_h + int(size * 0.03)
    canvas.alpha_composite(resized, (paste_x, paste_y))

    # Subtle warm champagne-gold inner border
    draw = ImageDraw.Draw(canvas)
    border_w = max(2, int(round(size * 0.025)))
    inset = border_w // 2 + max(2, int(round(size * 0.02)))
    radius = max(12, int(round(size * 0.16)))
    draw.rounded_rectangle(
        [inset, inset, size - inset - 1, size - inset - 1],
        radius=radius,
        outline=(245, 193, 86, 210),
        width=border_w,
    )

    return canvas.convert("RGB")


def main() -> None:
    if not SRC_PATH.exists():
        raise FileNotFoundError(f"Source portrait not found: {SRC_PATH}")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    hero = Image.open(SRC_PATH).convert("RGBA")

    # Trim transparent margins so framing is tight and consistent
    bbox = hero.getbbox()
    if bbox:
        hero = hero.crop(bbox)

    for filename, size in TARGETS:
        icon = render_icon(hero, size)
        out_path = OUT_DIR / filename
        icon.save(out_path, format="PNG", optimize=True)
        print(f"Generated {out_path} ({icon.size[0]}x{icon.size[1]}, mode={icon.mode})")


if __name__ == "__main__":
    main()
