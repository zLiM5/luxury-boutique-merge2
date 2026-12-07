from __future__ import annotations
import os
from PIL import Image
from process_assets import (
    OUT_DIR,
    RAW_DIR,
    remove_white_bg_decontaminated,
    slice_grid,
)


def convert_scene_webp(src_name: str, dst_name: str, target_w: int = 750):
    src_path = os.path.join(RAW_DIR, src_name)
    if not os.path.exists(src_path):
        print(f"[SKIP] missing scene: {src_path}")
        return
    im = Image.open(src_path).convert("RGB")
    ratio = target_w / im.width
    target_h = int(round(im.height * ratio))
    resized = im.resize((target_w, target_h), Image.Resampling.LANCZOS)
    out_dir = os.path.join(OUT_DIR, "scenes")
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, dst_name)
    resized.save(out_path, "WEBP", quality=88, method=6)
    print(f"[OK] scenes/{dst_name} ({target_w}x{target_h})")


def main():
    # 1. 新增 4 位核心短剧角色半身立绘（底边齐平，适配全屏短剧舞台贴底站位）
    slice_grid(
        os.path.join(RAW_DIR, "sheet_drama_cast_new.png"),
        2, 2,
        ["char_ex_smug", "char_qinghuan", "char_xiaoya", "char_jin"],
        "chars",
        target_size=(512, 560),
        pad_ratio=0.03,
        bottom_flush=True,
        margin_pct=0.015,
        hole_punch_set=set()
    )

    # 2. 核心 4 张微表情差分（林晚挑眉冷笑 / 林晚霸气抱臂 / 白薇薇嚣张挑眉 / 顾言瞳孔地震）
    slice_grid(
        os.path.join(RAW_DIR, "sheet_drama_moods_core.png"),
        2, 2,
        ["char_boss_smirk", "char_boss_fierce", "char_villain_f_smug", "char_guyan_shock"],
        "chars",
        target_size=(512, 560),
        pad_ratio=0.03,
        bottom_flush=True,
        margin_pct=0.015,
        hole_punch_set=set()
    )

    # 3. 补充 2 张微表情差分（周明轩社死崩溃求饶 / 沈清欢破涕为笑）
    slice_grid(
        os.path.join(RAW_DIR, "sheet_drama_moods_extra.png"),
        2, 1,
        ["char_ex_panic", "char_qinghuan_happy"],
        "chars",
        target_size=(512, 560),
        pad_ratio=0.03,
        bottom_flush=True,
        margin_pct=0.015,
        hole_punch_set=set()
    )

    # 4. 4 件核心奢品证物特写（开启提手/放大镜内孔自动镂空，零裁边保护提手）
    slice_grid(
        os.path.join(RAW_DIR, "sheet_drama_evidence.png"),
        2, 2,
        ["ev_fake_birkin", "ev_splice_bag", "ev_stained_himalaya", "ev_fake_patek"],
        "evidence",
        target_size=(420, 420),
        pad_ratio=0.05,
        bottom_flush=False,
        margin_pct=0.0,
        hole_punch_set={"ev_fake_birkin", "ev_splice_bag", "ev_stained_himalaya"}
    )

    # 5. 短剧竖屏高清实景（无伪 UI 残留）
    convert_scene_webp("bg_auction_gala.png", "bg_auction_gala.webp", target_w=750)
    convert_scene_webp("bg_shop1_retro.png", "bg_shop1_retro.webp", target_w=750)
    convert_scene_webp("bg_livestream_clean.png", "bg_livestream_clean.webp", target_w=750)

    print("=== All new drama assets sliced & exported! ===")


if __name__ == "__main__":
    main()
