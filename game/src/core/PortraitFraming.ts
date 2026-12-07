import { Sprite, Texture } from 'pixi.js';

export interface PortraitFramingMeta {
  /** Top of visible opaque pixels / texture height */
  topRatio: number;
  /** Vertical waist/bust cutline anchor / texture height (0.68 for 3/4-body heroine outfits, 1.0 for bust portraits) */
  waistRatio: number;
  /** Horizontal center of the head region / texture width */
  headCX: number;
  /** Visible opaque width / texture width */
  visWRatio: number;
  /** Optional relative scale adjustment for close-up busts so head sizes match heroine */
  scaleMul?: number;
}

const DEFAULT_BUST_FRAMING: PortraitFramingMeta = {
  topRatio: 0.14,
  waistRatio: 1.0,
  headCX: 0.5,
  visWRatio: 0.85
};

export const PORTRAIT_FRAMING: Record<string, PortraitFramingMeta> = {
  // 720x1080 three-quarter heroine outfits (waist cutline at 0.68 aligns head size & shoulders with bust expressions)
  'chars/heroine_suit.png': { topRatio: 0.020, waistRatio: 0.680, headCX: 0.436, visWRatio: 0.864 },
  'chars/heroine_gown.png': { topRatio: 0.020, waistRatio: 0.680, headCX: 0.426, visWRatio: 0.778 },
  'chars/heroine_tweed.png': { topRatio: 0.020, waistRatio: 0.680, headCX: 0.437, visWRatio: 0.867 },
  'chars/heroine_champagne.png': { topRatio: 0.020, waistRatio: 0.680, headCX: 0.457, visWRatio: 0.792 },
  'chars/heroine_cheongsam.png': { topRatio: 0.020, waistRatio: 0.680, headCX: 0.422, visWRatio: 0.787 },
  'chars/heroine_trench.png': { topRatio: 0.020, waistRatio: 0.680, headCX: 0.435, visWRatio: 0.868 },
  'chars/heroine_gold_gala.png': { topRatio: 0.020, waistRatio: 0.680, headCX: 0.423, visWRatio: 0.786 },

  // 480x620 heroine bust expressions (waist cutline is bottom edge = 1.0)
  'chars/heroine_smirk.png': { topRatio: 0.031, waistRatio: 1.000, headCX: 0.493, visWRatio: 0.715 },
  'chars/heroine_starry.png': { topRatio: 0.031, waistRatio: 1.000, headCX: 0.489, visWRatio: 0.740 },

  // Supporting cast & expression variants
  'chars/char_boss.png': { topRatio: 0.111, waistRatio: 1.000, headCX: 0.495, visWRatio: 0.917 },
  'chars/char_boss_smirk.png': { topRatio: 0.189, waistRatio: 1.000, headCX: 0.501, visWRatio: 0.592 },
  'chars/char_boss_fierce.png': { topRatio: 0.161, waistRatio: 1.000, headCX: 0.518, visWRatio: 0.619 },
  'chars/char_xiaoya.png': { topRatio: 0.191, waistRatio: 1.000, headCX: 0.501, visWRatio: 0.721, scaleMul: 0.84 },
  'chars/char_xiaoya_sad.png': { topRatio: 0.196, waistRatio: 1.000, headCX: 0.494, visWRatio: 0.740, scaleMul: 0.84 },
  'chars/char_anna.png': { topRatio: 0.074, waistRatio: 1.000, headCX: 0.527, visWRatio: 0.906 },
  'chars/char_jin.png': { topRatio: 0.215, waistRatio: 1.000, headCX: 0.475, visWRatio: 0.960 },
  'chars/char_guyan.png': { topRatio: 0.197, waistRatio: 1.000, headCX: 0.481, visWRatio: 0.917 },
  'chars/char_guyan_shock.png': { topRatio: 0.124, waistRatio: 1.000, headCX: 0.462, visWRatio: 0.960 },
  'chars/char_villain_f.png': { topRatio: 0.127, waistRatio: 1.000, headCX: 0.519, visWRatio: 0.807 },
  'chars/char_villain_f_smug.png': { topRatio: 0.128, waistRatio: 1.000, headCX: 0.503, visWRatio: 0.960 },
  'chars/char_qinghuan.png': { topRatio: 0.194, waistRatio: 1.000, headCX: 0.533, visWRatio: 0.783 },
  'chars/char_qinghuan_happy.png': { topRatio: 0.100, waistRatio: 1.000, headCX: 0.522, visWRatio: 0.917 },
  'chars/char_ex_smug.png': { topRatio: 0.193, waistRatio: 1.000, headCX: 0.460, visWRatio: 0.931 },
  'chars/char_ex_panic.png': { topRatio: 0.157, waistRatio: 1.000, headCX: 0.459, visWRatio: 0.960 }
};

export function getPortraitFraming(assetKey: string): PortraitFramingMeta {
  return PORTRAIT_FRAMING[assetKey] || DEFAULT_BUST_FRAMING;
}

/**
 * Computes the effective upper-body visible height for a reference texture (e.g. equipped outfit)
 * constrained by both targetSlotVisH and maxVisW, so expression swaps can lock to this exact height
 * with 0px vertical jump even when the base outfit has wider outstretched arms.
 */
export function computeReferenceUpperH(
  refAssetKey: string,
  refTex: Texture,
  targetSlotVisH: number,
  maxVisW: number
): number {
  const m = getPortraitFraming(refAssetKey);
  const visUpperH = refTex.height * (m.waistRatio - m.topRatio);
  const visW = refTex.width * m.visWRatio;
  const sc = Math.min(targetSlotVisH / visUpperH, maxVisW / visW);
  return visUpperH * sc;
}

/**
 * Anchors and scales a portrait Sprite by its measured headCX & waistRatio so that:
 * - sprite.y === cutlineY (waist/counter/dialog-box line)
 * - hair top sits at cutlineY - effectiveVisH
 * - head horizontal center sits at centerX
 * Returns the computed uniform scale.
 */
export function layoutPortraitSprite(
  sprite: Sprite,
  assetKey: string,
  tex: Texture,
  opts: {
    centerX: number;
    cutlineY: number;
    targetVisH: number;
    maxVisW: number;
    scaleBoost?: number;
  }
): number {
  const m = getPortraitFraming(assetKey);
  const visUpperH = tex.height * (m.waistRatio - m.topRatio);
  const visW = tex.width * m.visWRatio;
  const baseScale = Math.min(opts.targetVisH / visUpperH, opts.maxVisW / visW);
  const scale = baseScale * (m.scaleMul ?? 1) * (opts.scaleBoost ?? 1);
  sprite.anchor.set(m.headCX, m.waistRatio);
  sprite.scale.set(scale);
  sprite.x = opts.centerX;
  sprite.y = opts.cutlineY;
  return scale;
}
