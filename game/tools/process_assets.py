from __future__ import annotations
import json
import os
import sys
import cv2
import numpy as np
from PIL import Image

GAME_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW_DIR = os.path.join(GAME_DIR, "raw_assets")
OUT_DIR = os.path.join(GAME_DIR, "public", "assets")
DATA_DIR = os.path.join(GAME_DIR, "src", "data")


def remove_white_bg_decontaminated(
    pil_img: Image.Image,
    punch_interior_holes: bool = False,
    protect_bottom_cut: bool = False
) -> Image.Image:
    """
    高精度外部洪泛抠图 + 闭合提手/戒圈纯白内孔自动镂空 + 连续边缘 Alpha 羽化 + 白色背景色彩反混合。
    """
    rgb = np.array(pil_img.convert("RGB"), dtype=np.float32)
    h, w, _ = rgb.shape

    min_c = rgb.min(axis=2)
    max_c = rgb.max(axis=2)
    chroma = max_c - min_c
    luma = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]

    # 1. 外部背景洪泛识别（半身立绘底部横切处仅从纯白种子起算，保护浅色西装下摆高光不被误穿透！）
    white_cand = ((min_c >= 230) & (chroma <= 26)).astype(np.uint8)
    if protect_bottom_cut:
        white_cand[h - 6 :, :] = ((min_c[h - 6 :, :] >= 250) & (chroma[h - 6 :, :] <= 5)).astype(np.uint8)
    num_labels, labels = cv2.connectedComponentsWithStats(white_cand, connectivity=4)[:2]
    border_labels = set(
        np.concatenate([labels[0, :], labels[h - 1, :], labels[:, 0], labels[:, w - 1]])
    )
    border_labels.discard(0)
    bg_mask = np.isin(labels, list(border_labels)).astype(np.uint8)

    # 2. 针对包袋提手、戒指、手镯、项链等闭合轮廓内部的纯白背景孔洞自动镂空
    if punch_interior_holes:
        strict_white = ((min_c >= 238) & (chroma <= 18)).astype(np.uint8)
        n_sw, sw_labels, sw_stats, _ = cv2.connectedComponentsWithStats(strict_white, connectivity=4)
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
        for lbl in range(1, n_sw):
            area = sw_stats[lbl, cv2.CC_STAT_AREA]
            if area < 35:
                continue
            comp = (sw_labels == lbl).astype(np.uint8)
            # 若已属外部背景则跳过
            if np.any(comp & bg_mask):
                continue
            # 检查孔洞外围 2px 环带是否主要由深色描边像素包围（真实提手/戒圈内侧必有深棕描边！）
            dilated = cv2.dilate(comp, kernel, iterations=1)
            ring = (dilated > 0) & (strict_white == 0)
            if np.sum(ring) < 12:
                continue
            ring_luma = luma[ring]
            mean_val = float(np.mean(min_c[comp > 0]))
            mean_chr = float(np.mean(chroma[comp > 0]))
            dark_outline_ratio = float(np.mean(ring_luma < 155.0))
            if mean_val >= 245.0 and mean_chr <= 9.5 and dark_outline_ratio >= 0.45:
                # 将连通到该纯白孔洞的近白过渡像素一并归入镂空背景
                dil_hole = cv2.dilate(comp, kernel, iterations=1)
                near_hole = (dil_hole > 0) & (white_cand > 0)
                bg_mask = np.maximum(bg_mask, np.maximum(comp, near_hole.astype(np.uint8)))

    fg_mask = (1 - bg_mask).astype(np.uint8)
    num_fg, fg_labels, stats, _ = cv2.connectedComponentsWithStats(fg_mask, connectivity=8)
    clean_fg = np.zeros_like(fg_mask)
    for lbl in range(1, num_fg):
        if stats[lbl, cv2.CC_STAT_AREA] >= 24:
            clean_fg[fg_labels == lbl] = 1

    dist_inside = cv2.distanceTransform(clean_fg, cv2.DIST_L2, 5)
    alpha = np.where(clean_fg > 0, 1.0, 0.0).astype(np.float32)

    edge_band = (dist_inside > 0) & (dist_inside <= 3.0)
    whiteness = np.clip((min_c - 125.0) / (246.0 - 125.0), 0.0, 1.0)
    dist_factor = np.clip((dist_inside - 0.35) / 2.2, 0.0, 1.0)
    edge_alpha = np.minimum(
        1.0 - whiteness * (1.0 - dist_factor),
        dist_factor * 0.65 + (1.0 - whiteness) * 0.85
    )
    alpha[edge_band] = np.clip(edge_alpha[edge_band], 0.0, 1.0)

    smooth_a = cv2.GaussianBlur(alpha, (3, 3), 0.65)
    boundary_ring = (dist_inside <= 2.2) & (smooth_a > 0.02)
    alpha[boundary_ring] = np.minimum(alpha[boundary_ring], smooth_a[boundary_ring])
    alpha[alpha < 0.05] = 0.0

    # 白色背景色彩去污（彻底消除内孔与外轮廓白边）
    decontam = rgb.copy()
    semi = (alpha > 0.0) & (alpha < 0.97)
    a_exp = np.maximum(alpha[semi, None], 0.18)
    decontam[semi] = np.clip((rgb[semi] - (1.0 - a_exp) * 255.0) / a_exp, 0.0, 255.0)

    rgba = np.dstack([
        np.round(decontam).astype(np.uint8),
        np.round(alpha * 255.0).astype(np.uint8)
    ])
    return Image.fromarray(rgba)


def enhance_shop_awning(pil_rgba: Image.Image) -> Image.Image:
    """将左下角店铺图标的上部遮阳篷条纹提亮为概念图同款暖爱马仕橘红，增强奶油底对比度"""
    arr = np.array(pil_rgba).astype(np.float32)
    h, w, _ = arr.shape
    # 遮阳篷位于图像上半部分 y in [0.16h .. 0.48h]
    y_idx = np.arange(h)[:, None]
    in_awning_band = (y_idx >= int(h * 0.16)) & (y_idx <= int(h * 0.47)) & (arr[:, :, 3] > 120)
    r, g, b = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2]
    # 仅针对暖米金暗条纹赋予活力暖珊瑚橘色调，保留浅奶油条纹形成经典双色遮阳篷！
    darker_stripe = in_awning_band & (r > 175) & (g > 125) & (g < 212) & ((r - b) > 35)
    arr[darker_stripe, 0] = np.clip(arr[darker_stripe, 0] * 1.12 + 18, 0, 255)
    arr[darker_stripe, 1] = np.clip(arr[darker_stripe, 1] * 0.68, 0, 255)
    arr[darker_stripe, 2] = np.clip(arr[darker_stripe, 2] * 0.52, 0, 255)
    return Image.fromarray(np.round(arr).astype(np.uint8))


def trim_and_pad(
    img: Image.Image,
    target_size=(256, 256),
    pad_ratio=0.06,
    bottom_flush=False
) -> Image.Image:
    arr = np.array(img)
    ys, xs = np.where(arr[:, :, 3] > 12)
    if len(xs) == 0 or len(ys) == 0:
        return Image.new("RGBA", target_size, (0, 0, 0, 0))

    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    cropped = img.crop((x0, y0, x1, y1))

    tw, th = target_size
    if bottom_flush:
        max_w = int(tw * (1 - pad_ratio * 2))
        max_h = int(th * (1 - pad_ratio))
        cropped.thumbnail((max_w, max_h), Image.Resampling.LANCZOS)
        canvas = Image.new("RGBA", target_size, (0, 0, 0, 0))
        ox = (tw - cropped.width) // 2
        oy = th - cropped.height
        canvas.paste(cropped, (ox, oy), cropped)
        return canvas

    max_w = int(tw * (1 - pad_ratio * 2))
    max_h = int(th * (1 - pad_ratio * 2))
    cropped.thumbnail((max_w, max_h), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", target_size, (0, 0, 0, 0))
    ox = (tw - cropped.width) // 2
    oy = (th - cropped.height) // 2
    canvas.paste(cropped, (ox, oy), cropped)
    return canvas


def slice_grid(
    sheet_path: str,
    cols: int,
    rows: int,
    names: list[str],
    out_subdir: str,
    target_size=(256, 256),
    pad_ratio=0.06,
    bottom_flush=False,
    margin_pct=0.02,
    hole_punch_set: set[str] | None = None
):
    if not os.path.exists(sheet_path):
        print(f"[SKIP] missing sheet: {sheet_path}")
        return
    im = Image.open(sheet_path).convert("RGB")
    cw = im.width / cols
    ch = im.height / rows
    out_folder = os.path.join(OUT_DIR, out_subdir)
    os.makedirs(out_folder, exist_ok=True)

    for idx, name in enumerate(names):
        if not name:
            continue
        r = idx // cols
        c = idx % cols
        mx = cw * margin_pct
        my = ch * margin_pct
        box = (
            int(c * cw + mx),
            int(r * ch + my),
            int((c + 1) * cw - mx),
            int((r + 1) * ch - my),
        )
        cell = im.crop(box)
        punch = (hole_punch_set is None and out_subdir == "items") or (
            hole_punch_set is not None and name in hole_punch_set
        )
        clean = remove_white_bg_decontaminated(cell, punch_interior_holes=punch)
        final_im = trim_and_pad(
            clean,
            target_size=target_size,
            pad_ratio=pad_ratio,
            bottom_flush=bottom_flush,
        )
        if name == "ui_home_shop":
            final_im = enhance_shop_awning(final_im)
        out_path = os.path.join(out_folder, f"{name}.png")
        final_im.save(out_path, "PNG", optimize=True)
        print(f"[OK] {out_subdir}/{name}.png")


def process_heroines():
    """超高分辨率美漫性感大女主全套造型立绘（720x1080 底部贴齐，精准镂空叉腰手臂三角孔）"""
    chars_dir = os.path.join(OUT_DIR, "chars")
    os.makedirs(chars_dir, exist_ok=True)
    heroine_specs = [
        ("heroine_white_suit", "heroine_suit"),
        ("heroine_velvet_gown", "heroine_gown"),
        ("heroine_tweed_set", "heroine_tweed"),
        ("heroine_emerald_cheongsam", "heroine_cheongsam"),
        ("heroine_camel_trench", "heroine_trench"),
        ("heroine_gold_gala", "heroine_gold_gala"),
    ]
    for raw_stem, out_name in heroine_specs:
        src_path = None
        for ext in (".jpg", ".jpeg", ".png", ".webp"):
            cand = os.path.join(RAW_DIR, f"{raw_stem}{ext}")
            if os.path.exists(cand):
                src_path = cand
                break
        if not src_path:
            print(f"[SKIP] missing raw heroine asset for {raw_stem}")
            continue
        raw_im = Image.open(src_path).convert("RGB")
        clean_im = remove_white_bg_decontaminated(raw_im, punch_interior_holes=True, protect_bottom_cut=True)
        final_hero = trim_and_pad(clean_im, target_size=(720, 1080), pad_ratio=0.02, bottom_flush=True)
        final_hero.save(os.path.join(chars_dir, f"{out_name}.png"), "PNG", optimize=True)
        print(f"[OK] chars/{out_name}.png (720x1080 HD)")


def main():
    if "--heroines-only" in sys.argv[1:]:
        process_heroines()
        return

    os.makedirs(OUT_DIR, exist_ok=True)

    # 1. 名包链（开启提手内孔镂空！）
    slice_grid(
        os.path.join(RAW_DIR, "sheet_bags.jpg"), 4, 3,
        ["gen_bag", "bag_01", "bag_02", "bag_03",
         "bag_04", "bag_05", "bag_06", "bag_07",
         "bag_08", "bag_09", "bag_10", "bag_11"],
        "items", (256, 256), pad_ratio=0.05,
        hole_punch_set={"bag_03", "bag_04", "bag_05", "bag_06", "bag_07", "bag_08", "bag_09", "bag_10", "bag_11"}
    )

    # 2. 原图集保留配饰/香氛/假货切图（跳过已废弃的洗护链图标）
    slice_grid(
        os.path.join(RAW_DIR, "sheet_care.jpg"), 4, 3,
        ["", "", "", "",
         "", "", "", "",
         "acc_01", "acc_02", "perf_03", "item_fake_bag"],
        "items", (256, 256), pad_ratio=0.05,
        hole_punch_set={"acc_01", "acc_02", "item_fake_bag"}
    )

    # 2b. 高定鞋履链（3x3，保护浅色鞋面/鞋袋不被穿透，仅按需镂空带内孔鞋带）
    slice_grid(
        os.path.join(RAW_DIR, "sheet_shoes.jpg"), 3, 3,
        ["gen_shoe", "shoe_01", "shoe_02",
         "shoe_03", "shoe_04", "shoe_05",
         "shoe_06", "shoe_07", "shoe_08"],
        "items", (256, 256), pad_ratio=0.05,
        hole_punch_set={"shoe_05"}
    )

    # 3. 配饰香氛副链
    slice_grid(
        os.path.join(RAW_DIR, "sheet_subchains_acc_perf.jpg"), 3, 3,
        ["acc_03", "acc_04", "acc_05",
         "acc_06", "perf_01", "perf_02",
         "perf_04", "perf_05", "perf_06"],
        "items", (256, 256), pad_ratio=0.05,
        hole_punch_set={"acc_06", "perf_04"}
    )

    # 4. 名表高珠基础
    slice_grid(
        os.path.join(RAW_DIR, "sheet_watch_jewel.jpg"), 4, 3,
        ["gen_watch", "watch_01", "watch_03", "watch_06",
         "watch_08", "watch_09", "watch_10", "gen_jewelry",
         "jewel_03", "jewel_04", "jewel_08", "jewel_10"],
        "items", (256, 256), pad_ratio=0.05,
        hole_punch_set={"watch_01", "jewel_03", "jewel_04", "jewel_08", "jewel_10"}
    )

    # 5. 名表高珠补齐（开启戒圈/手镯/项链中心孔镂空！）
    slice_grid(
        os.path.join(RAW_DIR, "sheet_missing_watch_jewel.jpg"), 4, 3,
        ["watch_02", "watch_04", "watch_05", "watch_07",
         "jewel_01", "jewel_02", "jewel_05", "jewel_06",
         "jewel_07", "jewel_09", "pillow_display", "star_sparkle_3d"],
        "items", (256, 256), pad_ratio=0.05,
        hole_punch_set={"watch_02", "jewel_02", "jewel_05", "jewel_06", "jewel_07", "jewel_09"}
    )

    # 6. 通用 UI 图标（含店铺遮阳篷暖橘色对比增强）
    slice_grid(
        os.path.join(RAW_DIR, "sheet_ui.jpg"), 4, 2,
        ["ui_energy", "ui_cash", "ui_star", "ui_gem",
         "ui_home_shop", "ui_vault_box", "ui_sound", "ui_plus"],
        "ui", (256, 256), pad_ratio=0.05,
        hole_punch_set=set()
    )

    # 7. 棋盘专属道具（挂锁锁梁内孔与吊牌挂环内孔自动镂空！）
    slice_grid(
        os.path.join(RAW_DIR, "sheet_board_props.jpg"), 3, 3,
        ["board_crate_lock", "board_padlock", "ui_coin_single",
         "btn_check_green", "ui_info_i", "gen_energy_chest",
         "ui_uv_torch", "ui_store_in", "ui_sell_tag"],
        "ui", (256, 256), pad_ratio=0.04,
        hole_punch_set={"board_crate_lock", "board_padlock", "ui_sell_tag"}
    )

    # 8. 超高分辨率美漫性感大女主全套造型立绘（720x1080 底部贴齐）
    process_heroines()

    # 9. 明亮阳光香槟金高奢主展厅实景
    salon_src = os.path.join(RAW_DIR, "bg_bright_salon_main.jpg")
    if os.path.exists(salon_src):
        scenes_dir = os.path.join(OUT_DIR, "scenes")
        os.makedirs(scenes_dir, exist_ok=True)
        sim = Image.open(salon_src).convert("RGB").resize((860, 1530), Image.Resampling.LANCZOS)
        sim.save(os.path.join(scenes_dir, "bg_bright_salon.webp"), "WEBP", quality=88)
        print("[OK] scenes/bg_bright_salon.webp")

    print("=== Pass 2 interior-hole-free assets regenerated ===")


if __name__ == "__main__":
    main()
