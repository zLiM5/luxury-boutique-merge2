import gsap from 'gsap';
import { Container, Graphics, Rectangle, Sprite, Text, Texture } from 'pixi.js';
import { sound } from '../audio/SoundManager';
import { BoardSkinBaker } from '../board/BoardSkinBaker';
import { formatCash, gameState } from '../core/GameState';
import { FIVE_CASH_COST, getPullCostPreview } from '../core/StaffGachaEngine';
import { GachaPullOutcome, GachaPullResultItem, StaffRarity } from '../core/types';
import {
  attachPressFeedback,
  createJuicyButton,
  killTweensTree,
  safeClearChildren,
  UI_FONT_STACK
} from '../core/UiFactory';
import { platform } from '../sdk/PlatformAdapter';

const FONT_STACK = UI_FONT_STACK;

export interface GachaRevealCallbacks {
  onClose: () => void;
  onPullAgain: (count: 1 | 5) => void;
}

const RARITY_RANK: Record<StaffRarity, number> = { R: 1, SR: 2, SSR: 3 };

function getHighestRarity(items: GachaPullResultItem[]): StaffRarity {
  let best: StaffRarity = 'R';
  for (const it of items) {
    if (RARITY_RANK[it.staff.rarity] > RARITY_RANK[best]) best = it.staff.rarity;
  }
  return best;
}

function makePortraitSprite(textures: Map<string, Texture>, asset: string, w: number, h: number): Sprite {
  const tex = textures.get(asset) || textures.get('chars/char_guyan.png');
  const sp = new Sprite(tex || Texture.EMPTY);
  if (!tex) return sp;
  const isFull = asset.includes('full_');
  if (isFull) {
    const sc = Math.max(w / tex.width, h / tex.height) * 1.52;
    sp.anchor.set(0.5, 0.04);
    sp.scale.set(sc);
  } else {
    const sc = Math.min(w / tex.width, h / tex.height);
    sp.anchor.set(0.5, 1.0);
    sp.scale.set(sc);
  }
  return sp;
}

export class GachaRevealOverlay {
  public readonly root = new Container();
  private textures: Map<string, Texture>;
  private skinCache: Map<string, Texture>;
  private screenW: number;
  private screenH: number;
  private safeTop = 0;
  private safeBottom = 0;
  private openState = false;
  private outcome: GachaPullOutcome | null = null;
  private callbacks: GachaRevealCallbacks | null = null;
  private autoOpenTimer: number | null = null;
  private revealTimers: number[] = [];

  constructor(
    textures: Map<string, Texture>,
    skinCache: Map<string, Texture>,
    w: number,
    h: number
  ) {
    this.textures = textures;
    this.skinCache = skinCache;
    this.screenW = w;
    this.screenH = h;
    this.root.visible = false;
    this.root.eventMode = 'none';
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public resize(w: number, h: number, safeTop = 0, safeBottom = 0) {
    this.screenW = w;
    this.screenH = h;
    this.safeTop = safeTop;
    this.safeBottom = safeBottom;
  }

  public close() {
    if (this.autoOpenTimer !== null) {
      window.clearTimeout(this.autoOpenTimer);
      this.autoOpenTimer = null;
    }
    this.revealTimers.forEach((id) => window.clearTimeout(id));
    this.revealTimers = [];
    killTweensTree(this.root, true);
    safeClearChildren(this.root);
    this.root.visible = false;
    this.root.eventMode = 'none';
    this.openState = false;
    this.outcome = null;
  }

  public open(outcome: GachaPullOutcome, callbacks: GachaRevealCallbacks) {
    this.close();
    if (!outcome.ok || outcome.results.length === 0) return;

    this.outcome = outcome;
    this.callbacks = callbacks;
    this.openState = true;
    this.root.visible = true;
    this.root.eventMode = 'static';

    this.playEnvelopeStage(outcome);
  }

  private playEnvelopeStage(outcome: GachaPullOutcome) {
    safeClearChildren(this.root);
    const highest = getHighestRarity(outcome.results);

    // 1. 深烘咖啡色柔焦压暗遮罩（静谧仪式感）
    const mask = new Graphics();
    mask.rect(0, 0, this.screenW, this.screenH).fill({ color: 0x1a0f08, alpha: 0.82 });
    mask.eventMode = 'static';
    mask.alpha = 0;
    this.root.addChild(mask);
    gsap.to(mask, { alpha: 1, duration: 0.2, ease: 'power1.out' });

    const cx = this.screenW / 2;
    const cy = this.safeTop + (this.screenH - this.safeTop - this.safeBottom) / 2;

    // 2. 高定实体火漆信封（象牙白 / 祖母绿 / 曜石黑金）
    const envW = Math.min(256, this.screenW - 56);
    const envH = Math.round(envW * 0.64);
    const envKey = `wax_env_${envW}_${envH}_${highest}`;
    let envTex = this.skinCache.get(envKey);
    if (!envTex) {
      envTex = BoardSkinBaker.bakeWaxSealEnvelope(envW, envH, highest, false);
      this.skinCache.set(envKey, envTex);
    }

    const envWrap = new Container();
    envWrap.x = cx;
    envWrap.y = cy + 28;
    envWrap.alpha = 0;
    envWrap.scale.set(0.88);

    const envSp = new Sprite(envTex);
    envSp.anchor.set(0.5);
    envSp.width = envW + 20;
    envSp.height = envH + 20;
    envWrap.addChild(envSp);

    const tapHint = new Text({
      text: outcome.results.length === 5 ? '轻触火漆 · 启封五位沙龙邀约' : '轻触火漆 · 启封沙龙邀约函',
      style: { fontFamily: FONT_STACK, fontSize: 12, fontWeight: '800', fill: 0xf4dec0 }
    });
    tapHint.anchor.set(0.5);
    tapHint.y = envH / 2 + 26;
    envWrap.addChild(tapHint);

    this.root.addChild(envWrap);
    sound.gachaEnvelopeOpen();

    gsap.to(envWrap, { alpha: 1, y: cy, duration: 0.28, ease: 'power2.out' });
    gsap.to(envWrap.scale, { x: 1, y: 1, duration: 0.32, ease: 'power3.out' });

    let opened = false;
    const triggerOpen = () => {
      if (opened || envWrap.destroyed || !this.openState) return;
      opened = true;
      if (this.autoOpenTimer !== null) {
        window.clearTimeout(this.autoOpenTimer);
        this.autoOpenTimer = null;
      }
      platform.vibrate(highest === 'SSR' ? 'heavy' : 'light');
      gsap.to(envWrap, {
        alpha: 0,
        y: cy - 22,
        duration: 0.2,
        ease: 'power2.in',
        onComplete: () => {
          if (!this.openState || this.root.destroyed) return;
          if (outcome.results.length === 1) {
            this.renderSingleReveal(outcome.results[0]);
          } else {
            this.renderFiveReveal(outcome.results);
          }
        }
      });
    };

    envWrap.hitArea = new Rectangle(-envW / 2 - 20, -envH / 2 - 20, envW + 40, envH + 64);
    attachPressFeedback(envWrap, {
      scaleDown: 0.96,
      onTap: () => triggerOpen()
    });
    mask.on('pointertap', () => triggerOpen());

    // 0.55 秒后自然自动启封，避免用户发呆卡流程
    this.autoOpenTimer = window.setTimeout(() => triggerOpen(), 550);
  }

  private renderSingleReveal(item: GachaPullResultItem) {
    safeClearChildren(this.root);
    const st = item.staff;
    const rarity = st.rarity;

    const mask = new Graphics();
    mask.rect(0, 0, this.screenW, this.screenH).fill({ color: 0x1a0f08, alpha: 0.84 });
    mask.eventMode = 'static';
    this.root.addChild(mask);

    const cx = this.screenW / 2;
    const availH = Math.max(300, this.screenH - this.safeTop - this.safeBottom);
    const cy = this.safeTop + availH * 0.45;

    const cardW = Math.min(266, this.screenW - 54);
    const cardH = Math.min(358, Math.round(availH * 0.64));

    const cardWrap = new Container();
    cardWrap.x = cx;
    cardWrap.y = cy + 36;
    cardWrap.alpha = 0;
    cardWrap.scale.set(0.86);

    const cardKey = `reveal_single_${cardW}_${cardH}_${rarity}`;
    let cardTex = this.skinCache.get(cardKey);
    if (!cardTex) {
      cardTex = BoardSkinBaker.bakeStaffLuxuryCard(cardW, cardH, rarity);
      this.skinCache.set(cardKey, cardTex);
    }
    const bg = new Sprite(cardTex);
    bg.anchor.set(0.5);
    bg.width = cardW + 12;
    bg.height = cardH + 12;
    cardWrap.addChild(bg);

    const isDark = rarity !== 'R';
    const titleCol = isDark ? 0xfff0c4 : 0x4a260e;
    const subCol = isDark ? 0xe3c284 : 0x876039;

    // 左上低调品级标识
    const badge = new Text({
      text: `${rarity} · ${st.role}`,
      style: { fontFamily: FONT_STACK, fontSize: 11, fontWeight: '900', fill: subCol }
    });
    badge.x = -cardW / 2 + 16;
    badge.y = -cardH / 2 + 14;
    cardWrap.addChild(badge);

    // 右上温和圆戳：初见入驻 / 履历 +N / 举荐信 +N
    const stampLabel = item.isNew
      ? '新入驻'
      : item.medalsGained > 0
        ? `举荐信 +${item.medalsGained}`
        : `履历 +${item.shardsGained}`;
    const stampTxt = new Text({
      text: stampLabel,
      style: { fontFamily: FONT_STACK, fontSize: 10.5, fontWeight: '900', fill: isDark ? 0x24160b : 0xffffff }
    });
    const stW = Math.max(54, stampTxt.width + 14);
    const stBg = new Graphics();
    stBg
      .roundRect(cardW / 2 - stW - 14, -cardH / 2 + 12, stW, 20, 10)
      .fill(item.isNew ? (isDark ? 0xeac06c : 0x2f854d) : 0xc59a5b);
    stampTxt.anchor.set(0.5);
    stampTxt.x = cardW / 2 - stW / 2 - 14;
    stampTxt.y = -cardH / 2 + 22;
    cardWrap.addChild(stBg, stampTxt);

    // 居中立绘裁切框
    const artTop = -cardH / 2 + 40;
    const artH = Math.max(120, cardH - 166);
    const artW = cardW - 44;
    const artMask = new Graphics();
    artMask.roundRect(-artW / 2, artTop, artW, artH, 10).fill(0xffffff);
    const sp = makePortraitSprite(this.textures, st.asset, artW, artH + 12);
    sp.x = 0;
    sp.y = sp.anchor.y < 0.5 ? artTop + 2 : artTop + artH + 2;
    sp.mask = artMask;
    cardWrap.addChild(artMask, sp);

    // 姓名与头衔
    const nameTxt = new Text({
      text: `${st.name} · ${st.title}`,
      style: { fontFamily: FONT_STACK, fontSize: 15, fontWeight: '900', fill: titleCol }
    });
    nameTxt.anchor.set(0.5);
    nameTxt.y = artTop + artH + 18;
    if (nameTxt.width > cardW - 28) nameTxt.scale.set((cardW - 28) / nameTxt.width);
    cardWrap.addChild(nameTxt);

    const quoteTxt = new Text({
      text: `“${st.quote}”`,
      style: {
        fontFamily: FONT_STACK,
        fontSize: 10.5,
        fontWeight: '700',
        fill: subCol,
        wordWrap: true,
        breakWords: true,
        wordWrapWidth: cardW - 34,
        align: 'center'
      }
    });
    quoteTxt.anchor.set(0.5, 0);
    quoteTxt.y = nameTxt.y + 16;
    cardWrap.addChild(quoteTxt);

    const descTxt = new Text({
      text: st.desc,
      style: {
        fontFamily: FONT_STACK,
        fontSize: 10.5,
        fontWeight: '800',
        fill: titleCol,
        wordWrap: true,
        breakWords: true,
        wordWrapWidth: cardW - 34,
        align: 'center'
      }
    });
    descTxt.anchor.set(0.5, 1);
    descTxt.y = cardH / 2 - 16;
    cardWrap.addChild(descTxt);

    // SSR 专属 45° 香槟金慢速扫光与克制金尘
    if (rarity === 'SSR') {
      this.addSsrSheen(cardWrap, cardW, cardH);
    }

    this.root.addChild(cardWrap);
    sound.gachaReveal(rarity);

    gsap.to(cardWrap, { alpha: 1, y: cy, duration: 0.36, ease: 'power3.out' });
    gsap.to(cardWrap.scale, { x: 1, y: 1, duration: 0.36, ease: 'power3.out' });

    // 底部克制确认按钮
    const confirmBtn = createJuicyButton({
      w: Math.min(220, this.screenW - 80),
      h: 48,
      label: '收下名片',
      tone: 'gold',
      fontSize: 14,
      skinCache: this.skinCache,
      textures: this.textures,
      labelId: 'qa:gachaConfirm',
      onTap: () => {
        sound.uiClick();
        const cb = this.callbacks;
        this.close();
        cb?.onClose();
      }
    });
    confirmBtn.x = cx;
    confirmBtn.y = Math.min(this.screenH - this.safeBottom - 36, cy + cardH / 2 + 44);
    confirmBtn.alpha = 0;
    this.root.addChild(confirmBtn);
    gsap.to(confirmBtn, { alpha: 1, duration: 0.25, delay: 0.18 });
  }

  private renderFiveReveal(items: GachaPullResultItem[]) {
    safeClearChildren(this.root);
    const highest = getHighestRarity(items);
    sound.gachaReveal(highest);

    const mask = new Graphics();
    mask.rect(0, 0, this.screenW, this.screenH).fill({ color: 0x1a0f08, alpha: 0.85 });
    mask.eventMode = 'static';
    this.root.addChild(mask);

    const cx = this.screenW / 2;
    const topY = this.safeTop + 58;
    const botY = this.screenH - this.safeBottom - 38;
    const availH = Math.max(250, botY - topY - 46);

    // 上 2 下 3 呼吸错落名片阵
    const gapX = 10;
    const gapY = 10;
    const cardW = Math.min(106, Math.floor((this.screenW - 44 - gapX * 2) / 3));
    const cardH = Math.min(148, Math.floor((availH - gapY - 26) / 2));
    const gridCenterY = topY + 26 + availH / 2;
    const topRowY = gridCenterY - cardH / 2 - gapY / 2 - 4;
    const botRowY = gridCenterY + cardH / 2 + gapY / 2 - 4;
    const headerY = Math.max(this.safeTop + 56, topRowY - cardH / 2 - 30);

    const title = new Text({
      text: '沙 龙 名 录 展 卷',
      style: { fontFamily: FONT_STACK, fontSize: 16, fontWeight: '900', fill: 0xf7e4c4 }
    });
    title.anchor.set(0.5);
    title.x = cx;
    title.y = headerY;
    this.root.addChild(title);

    const positions: [number, number][] = [
      [cx - (cardW + gapX) * 0.5, topRowY],
      [cx + (cardW + gapX) * 0.5, topRowY],
      [cx - (cardW + gapX), botRowY],
      [cx, botRowY],
      [cx + (cardW + gapX), botRowY]
    ];

    const flipped = new Array(items.length).fill(false);
    const cardContainers: Container[] = [];
    let actionRowShown = false;

    const actionRow = new Container();
    actionRow.x = cx;
    actionRow.y = botY;
    actionRow.visible = false;
    actionRow.alpha = 0;

    const confirmBtn = createJuicyButton({
      w: 132,
      h: 46,
      label: '收下名片',
      tone: 'cream',
      fontSize: 13,
      skinCache: this.skinCache,
      textures: this.textures,
      labelId: 'qa:gachaConfirm',
      onTap: () => {
        sound.uiClick();
        const cb = this.callbacks;
        this.close();
        cb?.onClose();
      }
    });
    confirmBtn.x = -74;
    actionRow.addChild(confirmBtn);

    const fivePreview = getPullCostPreview(gameState.state, 5, 'normal');
    const againLabel =
      fivePreview.payType === 'ticket'
        ? '再邀 5 位 (函×5)'
        : `再邀 5 位 (${formatCash(FIVE_CASH_COST)})`;
    const againBtn = createJuicyButton({
      w: 144,
      h: 46,
      label: againLabel,
      tone: fivePreview.affordable ? 'gold' : 'muted',
      fontSize: 12,
      skinCache: this.skinCache,
      textures: this.textures,
      allowTapWhenMuted: true,
      labelId: 'qa:gachaAgain',
      onTap: () => {
        if (!fivePreview.affordable) {
          sound.error();
          return;
        }
        sound.uiClick();
        const cb = this.callbacks;
        this.close();
        cb?.onPullAgain(5);
      }
    });
    againBtn.x = 74;
    actionRow.addChild(againBtn);

    const skipBtn = new Container();
    skipBtn.label = 'qa:gachaSkip';
    skipBtn.x = this.screenW - 58;
    skipBtn.y = headerY;
    skipBtn.hitArea = new Rectangle(-44, -22, 88, 44);
    const skipTxt = new Text({
      text: '全部翻开',
      style: { fontFamily: FONT_STACK, fontSize: 12, fontWeight: '800', fill: 0xe6caa0 }
    });
    skipTxt.anchor.set(0.5);
    skipBtn.addChild(skipTxt);

    const checkAllFlipped = () => {
      if (actionRowShown) return;
      if (flipped.every(Boolean)) {
        actionRowShown = true;
        skipBtn.visible = false;
        actionRow.visible = true;
        gsap.to(actionRow, { alpha: 1, duration: 0.25, ease: 'power1.out' });
      }
    };

    const flipCard = (idx: number) => {
      if (flipped[idx] || !this.openState) return;
      const node = cardContainers[idx];
      if (!node || node.destroyed) return;
      flipped[idx] = true;
      const item = items[idx];

      gsap.to(node.scale, {
        x: 0.05,
        duration: 0.14,
        ease: 'power2.in',
        onComplete: () => {
          if (node.destroyed) return;
          this.populateRevealedMiniCard(node, item, cardW, cardH);
          gsap.to(node.scale, {
            x: 1,
            duration: 0.22,
            ease: 'power3.out',
            onComplete: () => checkAllFlipped()
          });
        }
      });
    };

    attachPressFeedback(skipBtn, {
      scaleDown: 0.94,
      onTap: () => {
        sound.uiClick();
        items.forEach((_, idx) => {
          const tid = window.setTimeout(() => flipCard(idx), idx * 45);
          this.revealTimers.push(tid);
        });
      }
    });

    items.forEach((item, idx) => {
      const [px, py] = positions[idx];
      const node = new Container();
      node.x = px;
      node.y = py - 14;
      node.alpha = 0;

      const backKey = `gacha_back_${cardW}_${cardH}_${item.staff.rarity}`;
      let backTex = this.skinCache.get(backKey);
      if (!backTex) {
        backTex = BoardSkinBaker.bakeWaxSealEnvelope(cardW, cardH, item.staff.rarity, true);
        this.skinCache.set(backKey, backTex);
      }
      const backSp = new Sprite(backTex);
      backSp.anchor.set(0.5);
      backSp.width = cardW + 20;
      backSp.height = cardH + 20;
      node.addChild(backSp);

      node.hitArea = new Rectangle(-cardW / 2, -cardH / 2, cardW, cardH);
      attachPressFeedback(node, {
        scaleDown: 0.94,
        onTap: () => {
          sound.uiClick();
          flipCard(idx);
        }
      });

      this.root.addChild(node);
      cardContainers.push(node);

      gsap.to(node, {
        alpha: 1,
        y: py,
        duration: 0.24,
        delay: idx * 0.06,
        ease: 'power2.out'
      });

      // 自动错峰柔和翻开（从容赏析，无需疯狂点点点）
      const tid = window.setTimeout(() => {
        if (this.openState && !flipped[idx]) {
          flipCard(idx);
        }
      }, 360 + idx * 140);
      this.revealTimers.push(tid);
    });

    this.root.addChild(skipBtn, actionRow);
  }

  private populateRevealedMiniCard(node: Container, item: GachaPullResultItem, w: number, h: number) {
    safeClearChildren(node);
    const st = item.staff;
    const rarity = st.rarity;

    const cardKey = `reveal_mini_${w}_${h}_${rarity}`;
    let cardTex = this.skinCache.get(cardKey);
    if (!cardTex) {
      cardTex = BoardSkinBaker.bakeStaffLuxuryCard(w, h, rarity);
      this.skinCache.set(cardKey, cardTex);
    }
    const bg = new Sprite(cardTex);
    bg.anchor.set(0.5);
    bg.width = w + 12;
    bg.height = h + 12;
    node.addChild(bg);

    const isDark = rarity !== 'R';
    const nameCol = isDark ? 0xfff0c4 : 0x4a260e;
    const subCol = isDark ? 0xe3c284 : 0x876039;

    const artTop = -h / 2 + 8;
    const artH = Math.max(60, h - 50);
    const artMask = new Graphics();
    artMask.roundRect(-w / 2 + 7, artTop, w - 14, artH, 8).fill(0xffffff);
    const sp = makePortraitSprite(this.textures, st.asset, w - 16, artH + 6);
    sp.x = 0;
    sp.y = sp.anchor.y < 0.5 ? artTop + 2 : artTop + artH + 2;
    sp.mask = artMask;
    node.addChild(artMask, sp);

    const nameTxt = new Text({
      text: st.name,
      style: { fontFamily: FONT_STACK, fontSize: 11.5, fontWeight: '900', fill: nameCol }
    });
    nameTxt.anchor.set(0, 0.5);
    nameTxt.x = -w / 2 + 9;
    nameTxt.y = h / 2 - 26;
    if (nameTxt.width > w - 42) nameTxt.scale.set((w - 42) / nameTxt.width);
    node.addChild(nameTxt);

    const rTxt = new Text({
      text: rarity,
      style: { fontFamily: FONT_STACK, fontSize: 9, fontWeight: '900', fill: subCol }
    });
    rTxt.anchor.set(1, 0.5);
    rTxt.x = w / 2 - 9;
    rTxt.y = h / 2 - 26;
    node.addChild(rTxt);

    const subLabel = item.isNew
      ? '新入驻'
      : item.medalsGained > 0
        ? `举荐信 +${item.medalsGained}`
        : `履历 +${item.shardsGained}`;
    const subTxt = new Text({
      text: subLabel,
      style: {
        fontFamily: FONT_STACK,
        fontSize: 9.5,
        fontWeight: '800',
        fill: item.isNew ? (isDark ? 0xffe296 : 0x2a7d44) : subCol
      }
    });
    subTxt.anchor.set(0, 0.5);
    subTxt.x = -w / 2 + 9;
    subTxt.y = h / 2 - 11;
    node.addChild(subTxt);

    if (rarity === 'SSR') {
      this.addSsrSheen(node, w, h);
    }
  }

  private addSsrSheen(cardWrap: Container, w: number, h: number) {
    const sheenClip = new Graphics();
    sheenClip.roundRect(-w / 2, -h / 2, w, h, 14).fill(0xffffff);
    const sheen = new Graphics();
    sheen.rect(-36, -h, 42, h * 2).fill({ color: 0xffe8a8, alpha: 0.24 });
    sheen.rotation = 0.45;
    sheen.x = -w * 0.75;
    sheen.mask = sheenClip;
    cardWrap.addChild(sheenClip, sheen);
    gsap.to(sheen, {
      x: w * 0.85,
      duration: 1.35,
      delay: 0.15,
      ease: 'power2.inOut',
      onComplete: () => {
        if (!sheen.destroyed) {
          sheen.mask = null;
          sheen.destroy();
        }
        if (!sheenClip.destroyed) sheenClip.destroy();
      }
    });
  }
}
