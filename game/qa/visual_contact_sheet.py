import argparse
import json
import shutil
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFont

GAME_DIR = Path(__file__).resolve().parents[1]


def load_font(size=13):
    for candidate in (
        "/System/Library/Fonts/Hiragino Sans GB.ttc",
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "/System/Library/Fonts/Supplemental/Songti.ttc",
        "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
        "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/Library/Fonts/Arial.ttf",
    ):
        if Path(candidate).exists():
            try:
                return ImageFont.truetype(candidate, size=size)
            except Exception:
                pass
    return ImageFont.load_default()


def build_contact_sheet(items, out_path: Path, title: str, cols: int = 4, cell_w: int = 240, cell_h: int = 120):
    if not items:
        return None
    font = load_font(12)
    title_font = load_font(16)
    rows = (len(items) + cols - 1) // cols
    header_h = 40
    pad = 12
    sheet_w = cols * cell_w + (cols + 1) * pad
    sheet_h = header_h + rows * (cell_h + 34) + (rows + 1) * pad
    canvas = Image.new("RGB", (sheet_w, sheet_h), (26, 18, 14))
    draw = ImageDraw.Draw(canvas)
    draw.text((pad, 10), f"{title} ({len(items)} items)", fill=(255, 226, 168), font=title_font)

    for idx, item in enumerate(items):
        r = idx // cols
        c = idx % cols
        x0 = pad + c * (cell_w + pad)
        y0 = header_h + pad + r * (cell_h + 34 + pad)
        try:
            with Image.open(item["shotPath"]) as im:
                iw, ih = im.size
                dpr = item.get("dpr", 2)
                b = item["bounds"]
                pad_px = 6 * dpr
                left = max(0, int(b["x"] * dpr - pad_px))
                top = max(0, int(b["y"] * dpr - pad_px))
                right = min(iw, int((b["x"] + b["w"]) * dpr + pad_px))
                bottom = min(ih, int((b["y"] + b["h"]) * dpr + pad_px))
                if right - left < 4 or bottom - top < 4:
                    continue
                crop = im.crop((left, top, right, bottom)).convert("RGB")
                crop.thumbnail((cell_w - 8, cell_h - 8), Image.Resampling.LANCZOS)
                draw.rectangle([x0, y0, x0 + cell_w, y0 + cell_h + 28], outline=(90, 68, 52), fill=(38, 28, 22))
                cx = x0 + (cell_w - crop.width) // 2
                cy = y0 + (cell_h - crop.height) // 2
                canvas.paste(crop, (cx, cy))
                lbl = (item.get("label") or "").replace("qa:", "")
                caption = f"{item['screen']} | {lbl[:18]} ({item.get('hitW', '?')}x{item.get('hitH', '?')})"
                color = (
                    (255, 130, 130)
                    if (item.get("hitW", 99) < 44 or item.get("hitH", 99) < 44 or item.get("isGraphicsOnlyButton"))
                    else (225, 215, 200)
                )
                draw.text((x0 + 6, y0 + cell_h + 6), caption, fill=color, font=font)
        except Exception:
            continue

    canvas.save(out_path)
    return str(out_path)


def check_screen_anomalies(shots_dir: Path):
    anomalies = []
    if not shots_dir.exists():
        return anomalies
    for png in sorted(shots_dir.glob("*.png")):
        try:
            with Image.open(png) as im:
                small = im.convert("RGB").resize((200, 420), Image.Resampling.BILINEAR)
                arr = np.asarray(small, dtype=np.float32) / 255.0
        except Exception:
            continue

        mx = np.max(arr, axis=2)
        mn = np.min(arr, axis=2)
        diff = mx - mn
        r, g, b = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2]

        sat = np.where(mx > 1e-5, diff / (mx + 1e-6), 0.0)
        neon_cyan = (b > 0.72) & (g > 0.55) & (r < 0.35) & (sat > 0.65)
        neon_pct = round(float(np.mean(neon_cyan)) * 100.0, 2)
        mean_luma = round(float(np.mean(0.299 * r + 0.587 * g + 0.114 * b)), 3)

        issues = []
        if neon_pct > 0.8:
            issues.append(f"neon_cyan_cluster:{neon_pct}%")
        if mean_luma < 0.06:
            issues.append(f"too_dark_luma:{mean_luma}")
        elif mean_luma > 0.94:
            issues.append(f"blown_out_white:{mean_luma}")

        if issues:
            anomalies.append({"file": png.name, "neonCyanPct": neon_pct, "meanLuma": mean_luma, "issues": issues})
    return anomalies


def run_golden_diff(shots_dirs, golden_dir: Path, diff_out_dir: Path, update_golden: bool = False):
    golden_dir.mkdir(parents=True, exist_ok=True)
    diff_out_dir.mkdir(parents=True, exist_ok=True)

    existing = list(golden_dir.glob("*.png"))
    candidate_shots = []
    for sd in shots_dirs:
        if sd.exists():
            candidate_shots.extend(sorted(sd.glob("*.png")))

    if update_golden or not existing:
        copied = 0
        for p in candidate_shots[:25]:
            shutil.copy2(p, golden_dir / p.name)
            copied += 1
        return {
            "mode": "bootstrapped",
            "goldenCount": copied,
            "diffs": [],
            "significantChanges": 0,
            "note": "Regression baseline only; NOT an approval of visual quality.",
        }

    diffs = []
    for gpath in sorted(existing):
        match = next((p for p in candidate_shots if p.name == gpath.name), None)
        if not match:
            continue
        try:
            with Image.open(gpath) as ig, Image.open(match) as ic:
                ig_rgb = ig.convert("RGB")
                if ic.size != ig_rgb.size:
                    ic_rgb = ic.convert("RGB").resize(ig_rgb.size, Image.Resampling.BILINEAR)
                else:
                    ic_rgb = ic.convert("RGB")
                a = np.asarray(ig_rgb, dtype=np.int16)
                b = np.asarray(ic_rgb, dtype=np.int16)
                delta = np.max(np.abs(a - b), axis=2)
                changed_pct = round(float(np.mean(delta > 18)) * 100.0, 2)
                mae = round(float(np.mean(np.abs(a - b))) / 255.0, 4)
                entry = {"file": gpath.name, "changedPct": changed_pct, "mae": mae}
                if changed_pct > 10.0:
                    vis = np.asarray(ic_rgb).copy()
                    mask = delta > 20
                    vis[mask] = np.clip(vis[mask] * 0.4 + np.array([255, 40, 40]) * 0.6, 0, 255).astype(np.uint8)
                    diff_img = Image.fromarray(vis)
                    diff_file = diff_out_dir / f"diff_{gpath.name}"
                    diff_img.save(diff_file)
                    entry["diffFile"] = str(diff_file)
                diffs.append(entry)
        except Exception:
            continue

    sig = sum(1 for d in diffs if d["changedPct"] > 10.0)
    return {
        "mode": "compared",
        "goldenCount": len(existing),
        "comparedCount": len(diffs),
        "significantChanges": sig,
        "diffs": diffs,
        "note": "Regression delta vs previous snapshot only; NOT a visual quality approval.",
    }


def find_shot(shots_dirs, names):
    for n in names:
        for sd in shots_dirs:
            p = sd / n
            if p.exists():
                return p
    return None


def build_benchmark_comparisons(shots_dirs, concepts_dir: Path, out_dir: Path):
    bench_dir = out_dir / "benchmark_comparisons"
    bench_dir.mkdir(parents=True, exist_ok=True)
    if not concepts_dir.exists():
        return []

    pairs = [
        ("bench_board", ["cmp_board.png"], "05_二奢二合核心棋盘页.jpg", "Core Merge Board vs Concept"),
        ("bench_lobby", ["cmp_lobby.png"], "04_店铺主界面.jpg", "Shop Lobby vs Concept"),
        ("bench_care", ["cmp_care.png"], "02_奢护翻新页.jpg", "Luxury Care Minigame vs Concept"),
        ("bench_uv_scan", ["s1_03_intro_uv_scan.png", "s1_04_intro_uv_stamped.png"], "01_鉴真打假页.jpg", "UV Authentication vs Concept"),
        ("bench_livestream", ["cmp_livestream.png", "s4_modal_live_hype.png"], "03_直播秒杀页.jpg", "Livestream Hype vs Concept"),
    ]

    title_font = load_font(16)
    sub_font = load_font(13)
    created = []
    target_h = 720
    pad = 16
    header_h = 56

    for out_name, live_candidates, concept_name, label in pairs:
        live_path = find_shot(shots_dirs, live_candidates)
        concept_path = concepts_dir / concept_name
        if not live_path or not concept_path.exists():
            continue
        try:
            with Image.open(live_path) as im_l, Image.open(concept_path) as im_c:
                im_l = im_l.convert("RGB")
                im_c = im_c.convert("RGB")
                lw = max(100, int(im_l.width * (target_h / im_l.height)))
                cw = max(100, int(im_c.width * (target_h / im_c.height)))
                l_res = im_l.resize((lw, target_h), Image.Resampling.LANCZOS)
                c_res = im_c.resize((cw, target_h), Image.Resampling.LANCZOS)

                canvas = Image.new("RGB", (lw + cw + pad * 3, target_h + header_h + pad), (24, 17, 14))
                draw = ImageDraw.Draw(canvas)
                draw.text((pad, 10), f"BENCHMARK: {label}", fill=(255, 224, 150), font=title_font)
                draw.text((pad, 34), f"LIVE BUILD ({live_path.name})", fill=(175, 225, 255), font=sub_font)
                draw.text((lw + pad * 2, 34), f"CONCEPT TARGET ({concept_name})", fill=(165, 250, 185), font=sub_font)

                canvas.paste(l_res, (pad, header_h))
                canvas.paste(c_res, (lw + pad * 2, header_h))
                out_file = bench_dir / f"{out_name}.png"
                canvas.save(out_file)
                created.append({"id": out_name, "live": live_path.name, "concept": concept_name, "path": str(out_file)})
        except Exception:
            continue

    return created


def build_motion_strips(shots_dirs, out_dir: Path):
    groups = [
        ("s1_06_merge_basic", "Step 1: Basic Merge"),
        ("s1_08_deliver_first", "Step 3: Order Delivery"),
        ("s1_09_bust_fake", "Step 5: Bust Fake Stamp"),
        ("s1_11_lobby_renovate", "Step 7: Lobby Renovate"),
    ]
    suffixes = ["_01_before.png", "_02_mid_140ms.png", "_03_late_380ms.png", "_04_settled.png"]
    rows_data = []
    for prefix, title in groups:
        frames = []
        for suf in suffixes:
            p = find_shot(shots_dirs, [prefix + suf])
            if p:
                frames.append((suf.replace(".png", "").lstrip("_"), p))
        if len(frames) >= 3:
            rows_data.append((prefix, title, frames))

    if not rows_data:
        return None, []

    cell_w, cell_h = 190, 360
    pad = 12
    row_head = 26
    header_h = 44
    cols = 4
    total_w = cols * cell_w + (cols + 1) * pad
    total_h = header_h + len(rows_data) * (row_head + cell_h + pad) + pad

    canvas = Image.new("RGB", (total_w, total_h), (24, 17, 14))
    draw = ImageDraw.Draw(canvas)
    title_font = load_font(16)
    sub_font = load_font(12)
    draw.text((pad, 12), "Motion Arc Inspection (Before -> 140ms -> 380ms -> Settled)", fill=(255, 226, 168), font=title_font)

    metrics = []
    for r_idx, (prefix, title, frames) in enumerate(rows_data):
        y0 = header_h + r_idx * (row_head + cell_h + pad)
        prev_arr = None
        frame_deltas = []
        for c_idx, (tag, fpath) in enumerate(frames[:4]):
            x0 = pad + c_idx * (cell_w + pad)
            with Image.open(fpath) as im:
                rgb = im.convert("RGB")
                small_arr = np.asarray(rgb.resize((120, 240), Image.Resampling.BILINEAR), dtype=np.int16)
                delta_pct = 0.0
                if prev_arr is not None:
                    diff = np.max(np.abs(small_arr - prev_arr), axis=2)
                    delta_pct = round(float(np.mean(diff > 18)) * 100.0, 2)
                frame_deltas.append({"frame": tag, "deltaVsPrevPct": delta_pct})
                prev_arr = small_arr

                thumb = rgb.resize((cell_w - 6, cell_h - 6), Image.Resampling.LANCZOS)
                draw.rectangle([x0, y0 + row_head, x0 + cell_w, y0 + row_head + cell_h], outline=(90, 68, 52), fill=(35, 25, 20))
                canvas.paste(thumb, (x0 + 3, y0 + row_head + 3))
                lbl = f"{tag} (Δ={delta_pct}%)" if c_idx > 0 else tag
                draw.text((x0 + 6, y0 + row_head + 6), lbl, fill=(255, 245, 200), font=sub_font)

        mid_delta = frame_deltas[1]["deltaVsPrevPct"] if len(frame_deltas) > 1 else 0.0
        stagnant = mid_delta < 0.4
        row_color = (255, 130, 130) if stagnant else (175, 240, 185)
        draw.text((pad, y0 + 4), f"{title} [{prefix}] | 140ms Δ={mid_delta}%", fill=row_color, font=sub_font)
        metrics.append({"burst": prefix, "title": title, "midFrameDeltaPct": mid_delta, "stagnant": stagnant, "frames": frame_deltas})

    out_path = out_dir / "motion_strips.png"
    canvas.save(out_path)
    return str(out_path), metrics


def build_drama_emotion_sheet(shots_dirs, playtest_report_path: Path, out_dir: Path):
    meta_by_file = {}
    if playtest_report_path and playtest_report_path.exists():
        try:
            rep = json.loads(playtest_report_path.read_text(encoding="utf-8"))
            for s in rep.get("screenshots", []):
                meta_by_file[s.get("file", "")] = s
        except Exception:
            pass

    drama_candidates = [
        "s1_01_intro_drama_start.png",
        "s1_02_intro_choice.png",
        "s1_03_intro_uv_scan.png",
        "s1_04_intro_uv_stamped.png",
        "s1_05_intro_outro.png",
        "s5_01_drama_ch2_start.png",
        "s5_02_drama_ch2_mid.png",
        "s7_05_act5_gala.png",
    ]
    found = []
    for name in drama_candidates:
        p = find_shot(shots_dirs, [name])
        if p:
            found.append((name, p))

    if not found:
        return None

    cols = 2
    cell_w = 340
    img_h = 560
    caption_h = 76
    pad = 14
    header_h = 44
    rows = (len(found) + cols - 1) // cols
    sheet_w = cols * cell_w + (cols + 1) * pad
    sheet_h = header_h + rows * (img_h + caption_h + pad) + pad

    canvas = Image.new("RGB", (sheet_w, sheet_h), (24, 17, 14))
    draw = ImageDraw.Draw(canvas)
    title_font = load_font(16)
    sub_font = load_font(12)
    draw.text((pad, 12), f"Drama Emotion & Composition Alignment ({len(found)} keyframes)", fill=(255, 226, 168), font=title_font)

    for idx, (fname, fpath) in enumerate(found):
        r = idx // cols
        c = idx % cols
        x0 = pad + c * (cell_w + pad)
        y0 = header_h + r * (img_h + caption_h + pad)
        with Image.open(fpath) as im:
            thumb = im.convert("RGB")
            tw = int(thumb.width * (img_h / thumb.height))
            thumb = thumb.resize((min(cell_w - 8, tw), img_h - 8), Image.Resampling.LANCZOS)
            draw.rectangle([x0, y0, x0 + cell_w, y0 + img_h + caption_h - 6], outline=(90, 68, 52), fill=(36, 26, 20))
            canvas.paste(thumb, (x0 + (cell_w - thumb.width) // 2, y0 + 4))

        smeta = meta_by_file.get(fname, {})
        dl = smeta.get("dramaLine") or {}
        if dl:
            line1 = f"{fname} | {dl.get('name', '')} mood={dl.get('mood', '')} {dl.get('emote', '')}"
            line2 = f"portrait={dl.get('portraitAsset', '')}"
            line3 = (dl.get("text") or "")[:36]
        else:
            line1 = f"{fname} | {smeta.get('tag', 'drama keyframe')}"
            line2 = ""
            line3 = ""
        draw.text((x0 + 8, y0 + img_h + 2), line1[:46], fill=(255, 224, 150), font=sub_font)
        if line2:
            draw.text((x0 + 8, y0 + img_h + 22), line2[:46], fill=(165, 220, 255), font=sub_font)
        if line3:
            draw.text((x0 + 8, y0 + img_h + 42), line3, fill=(230, 220, 205), font=sub_font)

    out_path = out_dir / "drama_emotion_sheet.png"
    canvas.save(out_path)
    return str(out_path)


def compute_benchmark_heuristics(manifest, shots_dirs, concepts_dir: Path):
    alerts = []

    # 1. Lobby right-rail clutter count
    lobby_right_rail = [
        m for m in manifest
        if m.get("screen") == "lobby" and not m.get("isScrim") and m["bounds"]["x"] + m["bounds"]["w"] / 2 > 315
        and 70 < m["bounds"]["y"] < 720
    ]
    if len(lobby_right_rail) >= 6:
        alerts.append({
            "severity": "WARN",
            "code": "lobby_right_rail_clutter",
            "detail": f"Lobby right rail stacks {len(lobby_right_rail)} vertical buttons, competing with showcase background vs Concept 04's clean 4-bottom-tile layout."
        })

    # 2. Care background focus separation & lower-half blank space vs Concept 02
    care_live = find_shot(shots_dirs, ["cmp_care.png"])
    care_concept = concepts_dir / "02_奢护翻新页.jpg"
    care_metrics = {}
    if care_live and care_concept.exists():
        def edge_energy(img_path):
            with Image.open(img_path) as im:
                gray = np.asarray(im.convert("L").resize((240, 520), Image.Resampling.BILINEAR), dtype=np.float32)
            dx = np.abs(np.diff(gray, axis=1))
            dy = np.abs(np.diff(gray, axis=0))
            bg_strip = float(np.mean(dx[40:140, :45]) + np.mean(dy[40:140, :45]))
            center_subj = float(np.mean(dx[160:330, 60:180]) + np.mean(dy[160:330, 60:180]))
            lower_empty_std = float(np.std(gray[360:450, 30:210]))
            return bg_strip, center_subj, lower_empty_std

        l_bg, l_subj, l_low_std = edge_energy(care_live)
        c_bg, c_subj, _ = edge_energy(care_concept)
        l_ratio = round(l_subj / max(0.1, l_bg), 2)
        c_ratio = round(c_subj / max(0.1, c_bg), 2)
        care_metrics = {
            "liveSubjectToBgEdgeRatio": l_ratio,
            "conceptSubjectToBgEdgeRatio": c_ratio,
            "liveLowerHalfStd": round(l_low_std, 2),
        }
        if l_ratio < c_ratio * 0.7:
            alerts.append({
                "severity": "WARN",
                "code": "care_bg_competes_with_subject",
                "detail": f"Care minigame subject/background edge separation ratio is {l_ratio} vs Concept {c_ratio} (sharp unblurred background competes with bag)."
            })
        if l_low_std < 12.0:
            alerts.append({
                "severity": "WARN",
                "code": "care_lower_half_underutilized",
                "detail": f"Care minigame lower stage (y=68%~86%) has low visual density (std={round(l_low_std, 1)}), leaving empty table space."
            })

    # 3. Modal top-banner Toast bleed check
    toast_bleeds = []
    for sd in shots_dirs:
        if not sd.exists():
            continue
        for p in sorted(sd.glob("cmp_modal_*.png")):
            with Image.open(p) as im:
                arr = np.asarray(im.convert("RGB").resize((200, 420), Image.Resampling.BILINEAR), dtype=np.float32)
            # Check top toast zone y=16..48 across center x=40..160:
            # A real lingering toast rendered above the modal scrim has BOTH dark brown pill backdrop
            # AND undimmed bright cream/gold text pixels (R>180, G>155), unlike dimmed salon walls.
            band = arr[16:48, 40:160, :]
            dark_brown = (band[:, :, 0] < 95) & (band[:, :, 1] < 65) & (band[:, :, 2] < 45)
            undimmed_bright = (band[:, :, 0] > 180) & (band[:, :, 1] > 155)
            if float(np.mean(dark_brown)) > 0.30 and float(np.mean(undimmed_bright)) > 0.015:
                toast_bleeds.append(p.name)
    if toast_bleeds:
        alerts.append({
            "severity": "WARN",
            "code": "modal_toast_bleed",
            "detail": f"Residual top Toast banner obscures HUD in modal captures: {', '.join(toast_bleeds)}"
        })

    return {
        "lobbyRightRailButtonCount": len(lobby_right_rail),
        "careFocusMetrics": care_metrics,
        "modalToastBleeds": toast_bleeds,
        "alerts": alerts,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--shots-dirs", nargs="+", required=True)
    parser.add_argument("--golden-dir", default=str(GAME_DIR / "qa" / "golden"))
    parser.add_argument("--concepts-dir", default=str(GAME_DIR.parent / "art_concepts"))
    parser.add_argument("--playtest-report", default="")
    parser.add_argument("--update-golden", action="store_true")
    parser.add_argument("--out-dir", required=True)
    args = parser.parse_args()

    out_dir = Path(args.out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    raw_manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))

    # Filter out scrims/backdrops and deduplicate cleanly
    manifest = []
    seen = set()
    for entry in raw_manifest:
        if entry.get("isScrim"):
            continue
        b = entry.get("bounds") or {}
        if b.get("w", 0) > 300 and b.get("h", 0) > 300:
            continue
        k = (entry.get("screen", ""), entry.get("label", ""))
        if k in seen:
            continue
        seen.add(k)
        manifest.append(entry)

    buttons = []
    close_btns = []
    hud_and_modals = []
    for entry in manifest:
        lbl = (entry.get("label") or "").lower()
        if "close" in lbl or lbl.endswith("closebtn"):
            close_btns.append(entry)
        elif any(tok in lbl for tok in ("hud", "capsule", "pill", "orb", "gear", "shopbtn", "vaultbtn")):
            hud_and_modals.append(entry)
        else:
            buttons.append(entry)

    sheets = {
        "contact_buttons": build_contact_sheet(buttons[:28], out_dir / "contact_buttons.png", "All Action Buttons & Tabs", cols=4, cell_w=240, cell_h=96),
        "contact_close_btns": build_contact_sheet(close_btns[:16], out_dir / "contact_close_btns.png", "All Close (X) & Back Buttons", cols=4, cell_w=200, cell_h=96),
        "contact_hud_and_modals": build_contact_sheet(hud_and_modals[:20], out_dir / "contact_hud_and_modals.png", "HUD Capsules, Orbs & Pills", cols=4, cell_w=240, cell_h=110),
    }

    anomalies = []
    shots_paths = [Path(p) for p in args.shots_dirs]
    for sd in shots_paths:
        anomalies.extend(check_screen_anomalies(sd))

    golden = run_golden_diff(shots_paths, Path(args.golden_dir), out_dir / "golden_diffs", update_golden=args.update_golden)
    concepts_dir = Path(args.concepts_dir)
    benchmarks = build_benchmark_comparisons(shots_paths, concepts_dir, out_dir)
    motion_sheet_path, motion_metrics = build_motion_strips(shots_paths, out_dir)
    play_rep_path = Path(args.playtest_report) if args.playtest_report else None
    drama_sheet_path = build_drama_emotion_sheet(shots_paths, play_rep_path, out_dir)
    heuristics = compute_benchmark_heuristics(manifest, shots_paths, concepts_dir)

    stagnant_bursts = [m for m in motion_metrics if m.get("stagnant")]
    has_warn = bool(anomalies or heuristics["alerts"] or stagnant_bursts)

    report = {
        "status": "WARN" if has_warn else "PASS",
        "contactSheets": sheets,
        "manifestItemsCount": len(manifest),
        "screenAnomaliesCount": len(anomalies),
        "screenAnomalies": anomalies,
        "goldenRegression": golden,
        "benchmarkComparisons": benchmarks,
        "motionStrips": {
            "path": motion_sheet_path,
            "bursts": motion_metrics,
            "stagnantCount": len(stagnant_bursts),
        },
        "dramaEmotionSheetPath": drama_sheet_path,
        "benchmarkHeuristics": heuristics,
    }
    (out_dir / "visual_report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")

    print(f"=== Visual Benchmark & Motion Pack ({report['status']}) ===")
    print(
        f"Manifest={len(manifest)} | Benchmarks={len(benchmarks)} | MotionBursts={len(motion_metrics)} (stagnant={len(stagnant_bursts)}) | HeuristicsAlerts={len(heuristics['alerts'])}"
    )


if __name__ == "__main__":
    main()
