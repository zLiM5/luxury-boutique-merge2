import gsap from 'gsap';
import { Container, FederatedPointerEvent, Graphics, Rectangle, Sprite, Text, Texture } from 'pixi.js';
import { BoardSkinBaker } from '../board/BoardSkinBaker';

export const UI_FONT_STACK = '"Nunito", "Noto Sans SC", "Hiragino Sans GB", "PingFang SC", sans-serif';

const CJK_NO_LINE_START = new Set('，。！？、；：）》】·…~～％%”’');

/** 中文避头尾智能折行（杜绝逗号、句号、中点等标点孤立出现在行首） */
export function formatCjkWrap(text: string, maxUnitsPerLine: number): string {
  if (!text || maxUnitsPerLine <= 2) return text;
  const paragraphs = text.split('\n');
  const wrappedParagraphs = paragraphs.map((para) => {
    const chars = Array.from(para);
    const lines: string[] = [];
    let cur = '';
    let curUnits = 0;

    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      if (ch === ' ' && cur.length === 0) continue;
      const u = /[\u0020-\u007e]/.test(ch) ? 0.55 : 1;
      if (curUnits + u > maxUnitsPerLine && cur.length > 0) {
        if (ch === ' ') {
          lines.push(cur);
          cur = '';
          curUnits = 0;
          continue;
        }
        if (CJK_NO_LINE_START.has(ch)) {
          // 标点避头：优先把行尾前一个字顺移到下一行，让标点跟随前字
          const curChars = Array.from(cur);
          if (curChars.length > 2) {
            const carried = curChars.pop()!;
            lines.push(curChars.join(''));
            cur = carried + ch;
            curUnits = (/[\u0020-\u007e]/.test(carried) ? 0.55 : 1) + u;
          } else {
            cur += ch;
            lines.push(cur);
            cur = '';
            curUnits = 0;
          }
          continue;
        }
        lines.push(cur);
        cur = ch;
        curUnits = u;
      } else {
        cur += ch;
        curUnits += u;
      }
    }
    if (cur.length > 0) lines.push(cur);
    return lines.join('\n');
  });
  return wrappedParagraphs.join('\n');
}

export type JuicyTone = 'green' | 'gold' | 'red' | 'purple' | 'cream' | 'muted';

export interface PressFeedbackOptions {
  scaleDown?: number;
  baseScale?: number;
  onTap?: (e: FederatedPointerEvent) => void;
  stopPropagation?: boolean;
}

/** 为任意 Pixi 交互容器挂载统一「按下压缩 + 松手 Q 弹回弹」触控反馈 */
export function attachPressFeedback(node: Container, opts: PressFeedbackOptions = {}) {
  const scaleDown = opts.scaleDown ?? 0.93;
  const baseScale = opts.baseScale ?? 1;
  const stopPropagation = !!opts.stopPropagation;

  node.eventMode = 'static';
  node.cursor = 'pointer';

  node.on('pointerdown', (e) => {
    if (stopPropagation) e.stopPropagation();
    if (node.destroyed) return;
    const firstFrameScale = baseScale * Math.min(0.955, scaleDown + 0.02);
    node.scale.set(firstFrameScale);
    gsap.to(node.scale, {
      x: baseScale * scaleDown,
      y: baseScale * scaleDown,
      duration: 0.07,
      ease: 'power2.out',
      overwrite: 'auto'
    });
  });

  const release = () => {
    if (node.destroyed) return;
    gsap.to(node.scale, {
      x: baseScale,
      y: baseScale,
      duration: 0.2,
      ease: 'back.out(2.4)',
      overwrite: 'auto'
    });
  };
  node.on('pointerup', release);
  node.on('pointerupoutside', release);
  node.on('pointercancel', release);

  if (opts.onTap) {
    const tapHandler = opts.onTap;
    node.on('pointertap', (e) => {
      if (stopPropagation) e.stopPropagation();
      if (node.destroyed) return;
      tapHandler(e);
    });
  }
}

/** 安全的水平弹性抖动（锁定基准坐标，避免连点造成位置漂移） */
export function shakeNode(node: Container | undefined, amplitude = 4) {
  if (!node || node.destroyed) return;
  const tagged = node as Container & { __shakeBaseX?: number };
  if (tagged.__shakeBaseX === undefined) {
    tagged.__shakeBaseX = node.x;
  }
  const baseX = tagged.__shakeBaseX;
  gsap.killTweensOf(node, 'x');
  gsap.fromTo(
    node,
    { x: baseX - amplitude },
    { x: baseX, duration: 0.26, ease: 'elastic.out(1.4, 0.28)' }
  );
}

export interface JuicyButtonOptions {
  w: number;
  h: number;
  label: string;
  tone?: JuicyTone;
  skinCache: Map<string, Texture>;
  textures?: Map<string, Texture>;
  iconKey?: string;
  iconSize?: number;
  iconAlpha?: number;
  fontSize?: number;
  onTap?: (e: FederatedPointerEvent) => void;
  allowTapWhenMuted?: boolean;
  stopPropagation?: boolean;
  minHitSize?: number;
  labelId?: string;
}

/** 全局统一 3D 果冻/鎏金按钮工厂（支持内嵌图标、安全缩放与按压回弹） */
export function createJuicyButton(opts: JuicyButtonOptions): Container {
  const {
    w,
    h,
    label,
    tone = 'gold',
    skinCache,
    textures,
    iconKey,
    iconSize,
    iconAlpha = 1,
    fontSize,
    onTap,
    allowTapWhenMuted = false,
    stopPropagation = false,
    minHitSize,
    labelId
  } = opts;

  const c = new Container();
  if (labelId) c.label = labelId;

  const key = `jbtn_${w}_${h}_${tone}`;
  let tex = skinCache.get(key);
  if (!tex) {
    tex = BoardSkinBaker.bakeJuicyButton(w, h, tone);
    skinCache.set(key, tex);
  }
  const bg = new Sprite(tex);
  bg.anchor.set(0.5);
  bg.width = w + 12;
  bg.height = h + 12;
  c.addChild(bg);

  const content = new Container();
  const isLight = tone === 'cream' || tone === 'gold';
  const resolvedFontSize = fontSize ?? (h >= 40 ? 14 : 11.5);
  const txt = new Text({
    text: label,
    style: {
      fontFamily: UI_FONT_STACK,
      fontSize: resolvedFontSize,
      fontWeight: '900',
      fill: isLight ? 0x54290b : 0xffffff
    }
  });
  txt.anchor.set(0, 0.5);
  txt.y = -0.5;

  const iconTex = iconKey && textures ? textures.get(iconKey) : undefined;
  if (iconTex) {
    const targetDim = iconSize ?? Math.min(24, Math.max(14, h - 8));
    const ico = new Sprite(iconTex);
    ico.anchor.set(0.5);
    ico.scale.set(Math.min(targetDim / iconTex.width, targetDim / iconTex.height));
    ico.alpha = iconAlpha;
    const gap = 4;
    const totalW = targetDim + gap + txt.width;
    ico.x = -totalW / 2 + targetDim / 2;
    txt.x = -totalW / 2 + targetDim + gap;
    content.addChild(ico, txt);
  } else {
    txt.anchor.set(0.5);
    txt.x = 0;
    content.addChild(txt);
  }

  const maxContentW = Math.max(24, w - 16);
  if (content.width > maxContentW) {
    content.scale.set(maxContentW / content.width);
  }
  c.addChild(content);

  if (minHitSize && (w < minHitSize || h < minHitSize)) {
    const hw = Math.max(w, minHitSize);
    const hh = Math.max(h, minHitSize);
    c.hitArea = new Rectangle(-hw / 2, -hh / 2, hw, hh);
  }

  if (onTap && (tone !== 'muted' || allowTapWhenMuted)) {
    attachPressFeedback(c, { onTap, stopPropagation });
  }

  return c;
}

/** 全站统一 3D 浮雕关闭按钮（含 ≥44×44 舒适点击热区与按压回弹） */
export function createCloseButton(opts: {
  skinCache: Map<string, Texture>;
  onTap: () => void;
  labelId?: string;
  size?: number;
}): Container {
  const size = opts.size ?? 30;
  const key = `ui_close_${size}`;
  let tex = opts.skinCache.get(key);
  if (!tex) {
    tex = BoardSkinBaker.bakeCloseButton(size);
    opts.skinCache.set(key, tex);
  }
  const btn = new Container();
  if (opts.labelId) btn.label = opts.labelId;

  const sp = new Sprite(tex);
  sp.anchor.set(0.5);
  sp.width = size + 10;
  sp.height = size + 10;
  btn.addChild(sp);

  const hit = Math.max(44, size + 14);
  btn.hitArea = new Rectangle(-hit / 2, -hit / 2, hit, hit);
  attachPressFeedback(btn, {
    scaleDown: 0.9,
    onTap: () => opts.onTap(),
    stopPropagation: true
  });
  return btn;
}

/** 顶栏右上角统一 3D 香槟金齿轮按钮 */
export function createGearButton(opts: {
  skinCache: Map<string, Texture>;
  onTap: () => void;
  size?: number;
}): Container {
  const size = opts.size ?? 30;
  const key = `ui_gear_${size}`;
  let tex = opts.skinCache.get(key);
  if (!tex) {
    tex = BoardSkinBaker.bakeGearButton(size);
    opts.skinCache.set(key, tex);
  }
  const btn = new Container();
  const sp = new Sprite(tex);
  sp.anchor.set(0.5);
  sp.width = size + 10;
  sp.height = size + 10;
  btn.addChild(sp);

  const hit = Math.max(42, size + 12);
  btn.hitArea = new Rectangle(-hit / 2, -hit / 2, hit, hit);
  attachPressFeedback(btn, {
    scaleDown: 0.9,
    onTap: () => opts.onTap()
  });
  return btn;
}

/** 弹窗统一弹性入场动画 */
export function animatePopupOpen(dialog: Container, mask?: Graphics) {
  if (mask && !mask.destroyed) {
    mask.alpha = 0;
    gsap.to(mask, { alpha: 1, duration: 0.16, ease: 'power1.out' });
  }
  if (!dialog.destroyed) {
    dialog.alpha = 0;
    dialog.scale.set(0.74);
    gsap.to(dialog, { alpha: 1, duration: 0.16, ease: 'power1.out' });
    gsap.to(dialog.scale, { x: 1, y: 1, duration: 0.24, ease: 'back.out(1.7)' });
  }
}

/** 递归清理节点及其所有子孙节点上的 GSAP 补间动画，防止残留无限循环或悬空补间 */
export function killTweensTree(node: Container | null | undefined, clearMasks = false) {
  if (!node || node.destroyed) return;
  gsap.killTweensOf(node);
  if (node.scale) gsap.killTweensOf(node.scale);
  if (node.position) gsap.killTweensOf(node.position);
  if (clearMasks && node.mask) node.mask = null;
  for (const ch of node.children) {
    if (ch instanceof Container) {
      killTweensTree(ch, clearMasks);
    } else {
      gsap.killTweensOf(ch);
    }
  }
}

/** 安全清空容器全部子节点（先递归杀掉 GSAP 动画并解绑 mask，再 removeChildren，避免在 SwiftShader 下销毁带遮罩子树出错） */
export function safeClearChildren(container: Container) {
  if (container.destroyed) return;
  for (const ch of container.children) {
    if (ch instanceof Container) {
      killTweensTree(ch, true);
    } else {
      gsap.killTweensOf(ch);
    }
  }
  container.removeChildren();
}

/** 弹窗统一丝滑退场动画（立即禁用点击防止连点，播放完清理补间、解绑 mask 并移出容器） */
export function animatePopupClose(
  layer: Container,
  dialog: Container | null,
  mask: Graphics | null,
  onDone?: () => void
) {
  if (mask && !mask.destroyed) {
    mask.eventMode = 'none';
    gsap.killTweensOf(mask);
    gsap.to(mask, { alpha: 0, duration: 0.14, ease: 'power1.in' });
  }
  if (dialog && !dialog.destroyed) {
    dialog.eventMode = 'none';
    dialog.interactiveChildren = false;
    for (const ch of dialog.children) {
      if (ch instanceof Container) killTweensTree(ch);
      else gsap.killTweensOf(ch);
    }
    gsap.killTweensOf(dialog);
    gsap.killTweensOf(dialog.scale);
    gsap.to(dialog.scale, { x: 0.86, y: 0.86, duration: 0.14, ease: 'power2.in' });
    gsap.to(dialog, {
      alpha: 0,
      duration: 0.14,
      ease: 'power2.in',
      onComplete: () => {
        killTweensTree(dialog, true);
        if (dialog.parent === layer) layer.removeChild(dialog);
        if (mask && !mask.destroyed) {
          gsap.killTweensOf(mask);
          if (mask.parent === layer) layer.removeChild(mask);
        }
        onDone?.();
      }
    });
    return;
  }
  safeClearChildren(layer);
  onDone?.();
}

/** 切屏复位（保持多图层根容器 alpha === 1，避免子图层彼此透底） */
export function playScreenFadeIn(root: Container) {
  if (root.destroyed) return;
  gsap.killTweensOf(root, 'alpha');
  root.alpha = 1;
}
