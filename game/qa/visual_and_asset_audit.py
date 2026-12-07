import argparse
import json
import os
from pathlib import Path
import numpy as np
from PIL import Image

GAME_DIR = Path(__file__).resolve().parents[1]
ASSETS_DIR = GAME_DIR / "public" / "assets"

SIZE_LIMITS_KB = {
    "items": 250,
    "ui": 250,
    "evidence": 450,
    "furniture": 600,
    "chars": 700,
    "scenes": 1200,
}

# Skip clipping check for full-bleed / intentionally edge-bleeding folders
CLIP_EXEMPT_CATEGORIES = {"scenes", "chars", "evidence"}


def analyze_image(path: Path, category: str):
    rel = str(path.relative_to(ASSETS_DIR)).replace("\\", "/")
    size_kb = round(path.stat().st_size / 1024.0, 1)
    issues = []

    try:
        with Image.open(path) as im:
            im.load()
            w, h = im.size
            mode = im.mode
            arr = np.asarray(im.convert("RGBA"))
    except Exception as exc:
        return {
            "file": rel,
            "category": category,
            "sizeKB": size_kb,
            "error": f"decode_failed: {exc}",
            "issues": ["decode_failed"],
        }

    if max(w, h) > 2048:
        issues.append(f"oversize_dimensions:{w}x{h}")

    limit_kb = SIZE_LIMITS_KB.get(category, 600)
    if size_kb > limit_kb:
        issues.append(f"oversize_file:{size_kb}KB>{limit_kb}KB")

    rgb = arr[:, :, :3]
    alpha = arr[:, :, 3]
    if float(np.std(rgb)) < 1.0:
        issues.append("blank_or_uniform_rgb")

    opaque_mask = alpha > 200
    opaque_ratio = float(np.mean(opaque_mask))
    if mode in ("RGBA", "LA", "PA") and opaque_ratio < 0.005:
        issues.append("nearly_empty_alpha")

    edge_clip_sides = []
    if category not in CLIP_EXEMPT_CATEGORIES and opaque_ratio < 0.96:
        # Check if opaque pixels heavily touch edges -> clipped sprite
        borders = {
            "top": opaque_mask[0, :],
            "bottom": opaque_mask[-1, :],
            "left": opaque_mask[:, 0],
            "right": opaque_mask[:, -1],
        }
        for side, vec in borders.items():
            if float(np.mean(vec)) > 0.30:
                edge_clip_sides.append(side)
        if len(edge_clip_sides) >= 2:
            issues.append(f"alpha_edge_clipped:{','.join(edge_clip_sides)}")

    # Matte halo detection on RGBA cutouts (items/ui)
    white_fringe_ratio = 0.0
    if category in ("items", "ui") and opaque_ratio < 0.95:
        fringe_mask = (alpha >= 12) & (alpha <= 200)
        fringe_count = int(np.sum(fringe_mask))
        if fringe_count > 30:
            fringe_rgb = rgb[fringe_mask]
            pure_white_fringe = np.all(fringe_rgb > 246, axis=1)
            white_fringe_ratio = round(float(np.mean(pure_white_fringe)), 3)
            # Flag only high ratio AND significant absolute count so soft glow sprites don't false-positive
            if white_fringe_ratio > 0.55 and fringe_count > 120:
                issues.append(f"white_matte_halo_ratio:{white_fringe_ratio}")

    return {
        "file": rel,
        "category": category,
        "width": w,
        "height": h,
        "mode": mode,
        "sizeKB": size_kb,
        "opaqueRatio": round(opaque_ratio, 3),
        "edgeClipSides": edge_clip_sides,
        "whiteFringeRatio": white_fringe_ratio,
        "issues": issues,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default=str(GAME_DIR / "qa" / "runs" / "latest" / "asset_audit.json"))
    args = parser.parse_args()

    out_path = Path(args.out).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)

    results = []
    for root, _, files in os.walk(ASSETS_DIR):
        for fname in sorted(files):
            if not fname.lower().endswith((".png", ".webp", ".jpg", ".jpeg")):
                continue
            full = Path(root) / fname
            rel_parts = full.relative_to(ASSETS_DIR).parts
            category = rel_parts[0] if len(rel_parts) > 1 else "root"
            results.append(analyze_image(full, category))

    failures = [r for r in results if any(i.startswith(("decode_failed", "oversize_dimensions", "blank_or_uniform", "nearly_empty")) for i in r["issues"])]
    warnings = [r for r in results if r["issues"] and r not in failures]

    status = "FAIL" if failures else ("WARN" if warnings else "PASS")
    report = {
        "status": status,
        "totalImages": len(results),
        "totalSizeMB": round(sum(r["sizeKB"] for r in results) / 1024.0, 2),
        "failureCount": len(failures),
        "warningCount": len(warnings),
        "failures": failures,
        "warnings": warnings,
    }
    out_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")

    print(f"=== Asset Hygiene Audit ({status}) ===")
    print(f"Scanned {len(results)} images ({report['totalSizeMB']} MB) | failures={len(failures)} | warnings={len(warnings)}")
    for item in (failures + warnings)[:10]:
        print(f"  - {item['file']}: {', '.join(item['issues'])}")


if __name__ == "__main__":
    main()
