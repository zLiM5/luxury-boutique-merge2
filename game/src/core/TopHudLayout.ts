import gsap from 'gsap';
import { Container, Rectangle, Sprite, Text, Texture } from 'pixi.js';
import { sound } from '../audio/SoundManager';
import { BoardSkinBaker } from '../board/BoardSkinBaker';
import { formatCash } from './GameState';
import { SaveState } from './types';
import { attachPressFeedback, createGearButton, UI_FONT_STACK } from './UiFactory';

export type HudResourceKind = 'level' | 'energy' | 'cash' | 'stars';

export interface TopHudRect {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
}

export interface TopHudLayout {
  y: number;
  pillH: number;
  level: TopHudRect;
  energy: TopHudRect;
  cash: TopHudRect;
  stars: TopHudRect;
  gear: { x: number; y: number; size: number };
}

export interface BuiltTopHud {
  layout: TopHudLayout;
  nodes: Record<HudResourceKind, Container>;
  gearBtn: Container;
}

export interface TopHudHandlers {
  onTapLevel?: () => void;
  onTapEnergy?: () => void;
  onTapCash?: () => void;
  onTapStars?: () => void;
  onTapGear?: () => void;
}

const FONT_STACK = UI_FONT_STACK;

export function computeTopHudLayout(screenW: number, safeTop = 0): TopHudLayout {
  const marginX = 12;
  const gearSize = 30;
  const gearGap = 8;
  const gap = 10;
  const pillH = 29;
  const y = safeTop > 0 ? safeTop + 6 : 13;

  const usableW = screenW - marginX * 2 - gearSize - gearGap;
  const totalW = usableW - gap * 3;
  const wLv = Math.round(totalW * 0.19);
  const wEn = Math.round(totalW * 0.29);
  const wCash = Math.round(totalW * 0.29);
  const wStars = totalW - wLv - wEn - wCash;

  const makeRect = (x: number, w: number): TopHudRect => ({
    x,
    y,
    w,
    h: pillH,
    cx: x + w / 2,
    cy: y + pillH / 2
  });

  let curX = marginX;
  const level = makeRect(curX, wLv);
  curX += wLv + gap;
  const energy = makeRect(curX, wEn);
  curX += wEn + gap;
  const cash = makeRect(curX, wCash);
  curX += wCash + gap;
  const stars = makeRect(curX, wStars);

  return {
    y,
    pillH,
    level,
    energy,
    cash,
    stars,
    gear: {
      x: marginX + usableW + gearGap + gearSize / 2,
      y: y + pillH / 2,
      size: gearSize
    }
  };
}

function createCenteredHudCapsule(
  rect: TopHudRect,
  textures: Map<string, Texture>,
  skinCache: Map<string, Texture>,
  iconKey: string,
  label: string,
  progressRatio?: number,
  badgeInsideIcon?: string,
  trailingIconKey?: string
): Container {
  const c = new Container();
  c.x = rect.cx;
  c.y = rect.cy;

  const { w, h } = rect;
  const pad = 6;
  const cacheKey = `hud_${w}_${h}_${progressRatio !== undefined ? progressRatio.toFixed(2) : 'plain'}`;
  let pillTex = skinCache.get(cacheKey);
  if (!pillTex) {
    pillTex = BoardSkinBaker.bakeHudPill(w, h, progressRatio);
    skinCache.set(cacheKey, pillTex);
  }

  const bg = new Sprite(pillTex);
  bg.width = w + pad * 2;
  bg.height = h + pad * 2;
  bg.x = -w / 2 - pad;
  bg.y = -h / 2 - pad;
  c.addChild(bg);

  const iconTex = textures.get(iconKey);
  if (iconTex) {
    const ico = new Sprite(iconTex);
    ico.anchor.set(0.5);
    const targetS = badgeInsideIcon ? h + 12 : h + 8;
    const sc = Math.min(targetS / iconTex.width, targetS / iconTex.height);
    ico.scale.set(sc);
    ico.x = -w / 2 + 8;
    ico.y = 0;
    c.addChild(ico);

    if (badgeInsideIcon) {
      const lvTxt = new Text({
        text: badgeInsideIcon,
        style: {
          fontFamily: FONT_STACK,
          fontSize: 13.5,
          fontWeight: '900',
          fill: 0x5c2c09,
          stroke: { color: 0xfff8e1, width: 3 }
        }
      });
      lvTxt.anchor.set(0.5);
      lvTxt.x = -w / 2 + 8;
      lvTxt.y = 1;
      c.addChild(lvTxt);
    }
  }

  const trailingTex = trailingIconKey ? textures.get(trailingIconKey) : undefined;
  if (label) {
    const txt = new Text({
      text: label,
      style: {
        fontFamily: FONT_STACK,
        fontSize: 13,
        fontWeight: '900',
        fill: 0x5a2d0c
      }
    });
    txt.anchor.set(0.5);
    const maxTxtW = trailingTex ? Math.max(24, w - 42) : Math.max(24, w - 30);
    if (txt.width > maxTxtW) {
      txt.scale.set(maxTxtW / txt.width);
    }
    txt.x = trailingTex ? 2 : 11;
    txt.y = -0.5;
    c.addChild(txt);
  }

  if (trailingTex) {
    const tSp = new Sprite(trailingTex);
    tSp.anchor.set(0.5);
    const tDim = 15;
    tSp.scale.set(Math.min(tDim / trailingTex.width, tDim / trailingTex.height));
    tSp.x = w / 2 - 9;
    tSp.y = 0;
    c.addChild(tSp);
  }

  c.hitArea = new Rectangle(-w / 2 - 4, -20, w + 8, 44);
  return c;
}

export function buildTopHudBar(params: {
  layer: Container;
  screenW: number;
  safeTop?: number;
  state: SaveState;
  textures: Map<string, Texture>;
  skinCache: Map<string, Texture>;
  handlers?: TopHudHandlers;
}): BuiltTopHud {
  const { layer, screenW, safeTop = 0, state: s, textures, skinCache, handlers = {} } = params;
  const layout = computeTopHudLayout(screenW, safeTop);
  const xpProg = ((s.ordersCompleted % 4) + 1) / 4;

  const levelNode = createCenteredHudCapsule(
    layout.level,
    textures,
    skinCache,
    'ui/ui_star.png',
    '',
    xpProg,
    String(s.level)
  );
  levelNode.label = 'qa:hudCapsuleLevel';
  attachPressFeedback(levelNode, {
    scaleDown: 0.94,
    onTap: () => {
      sound.uiClick();
      pulseHudNode(levelNode, 'gain');
      handlers.onTapLevel?.();
    }
  });
  layer.addChild(levelNode);

  const energyNode = createCenteredHudCapsule(
    layout.energy,
    textures,
    skinCache,
    'ui/ui_energy.png',
    `${s.energy}/${s.maxEnergy}`,
    undefined,
    undefined,
    'ui/ui_plus.png'
  );
  energyNode.label = 'qa:hudCapsuleEnergy';
  attachPressFeedback(energyNode, {
    scaleDown: 0.94,
    onTap: () => {
      sound.uiClick();
      pulseHudNode(energyNode, 'gain');
      handlers.onTapEnergy?.();
    }
  });
  layer.addChild(energyNode);

  const cashNode = createCenteredHudCapsule(
    layout.cash,
    textures,
    skinCache,
    'ui/ui_coin_single.png',
    formatCash(s.cash)
  );
  cashNode.label = 'qa:hudCapsuleCash';
  attachPressFeedback(cashNode, {
    scaleDown: 0.94,
    onTap: () => {
      sound.uiClick();
      pulseHudNode(cashNode, 'gain');
      handlers.onTapCash?.();
    }
  });
  layer.addChild(cashNode);

  const starsNode = createCenteredHudCapsule(
    layout.stars,
    textures,
    skinCache,
    'ui/ui_star.png',
    `${s.stars}星`
  );
  starsNode.label = 'qa:hudCapsuleStars';
  attachPressFeedback(starsNode, {
    scaleDown: 0.94,
    onTap: () => {
      sound.uiClick();
      pulseHudNode(starsNode, 'gain');
      handlers.onTapStars?.();
    }
  });
  layer.addChild(starsNode);

  const gearBtn = createGearButton({
    skinCache,
    size: layout.gear.size,
    onTap: () => {
      sound.uiClick();
      handlers.onTapGear?.();
    }
  });
  gearBtn.x = layout.gear.x;
  gearBtn.y = layout.gear.y;
  layer.addChild(gearBtn);

  return {
    layout,
    nodes: {
      level: levelNode,
      energy: energyNode,
      cash: cashNode,
      stars: starsNode
    },
    gearBtn
  };
}

export function pulseHudNode(node: Container | undefined, mode: 'gain' | 'spend') {
  if (!node || node.destroyed) return;
  gsap.killTweensOf(node.scale);
  if (mode === 'gain') {
    gsap.fromTo(
      node.scale,
      { x: 1.16, y: 1.16 },
      { x: 1, y: 1, duration: 0.32, ease: 'back.out(2.2)' }
    );
  } else {
    gsap.fromTo(
      node.scale,
      { x: 0.88, y: 0.88 },
      { x: 1, y: 1, duration: 0.26, ease: 'back.out(2)' }
    );
  }
}
