import gsap from 'gsap';
import { Application, Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import { sound } from '../audio/SoundManager';
import { BoardSkinBaker } from '../board/BoardSkinBaker';
import { FEATURE_UNLOCK_META, gameState, getOutfitMeta, STORY_CHAPTERS } from './GameState';
import { computeTopHudLayout, HudResourceKind } from './TopHudLayout';
import { ChainKey, TutorialStep, UnlockFeatureKey } from './types';
import { attachPressFeedback, killTweensTree, UI_FONT_STACK } from './UiFactory';
import { stripEmoji } from '../lobby/PixiLobbyView';

export interface ScreenRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PixiTutorialBridge {
  getCurrentScreen: () => 'board' | 'lobby';
  switchToBoard: () => void;
  switchToLobby: () => void;
  isBlockingOverlayOpen: () => boolean;
  playOpeningDrama: () => void;
  getCellRect: (idx: number) => ScreenRect | null;
  getOrderCardRect: (orderIdx: number) => ScreenRect | null;
  getShopBtnRect: () => ScreenRect | null;
  getLobbyRenovateOrbRect: () => ScreenRect | null;
  getLobbyStoryPillRect: () => ScreenRect | null;
  getLobbyStaffBtnRect: () => ScreenRect | null;
  getLobbyGoBoardBtnRect: () => ScreenRect | null;
  onAirdropCareGenerator: (cellIdx: number) => void;
  onStateChanged: () => void;
}

const FONT_STACK = UI_FONT_STACK;

const STEP_NUM: Record<TutorialStep, number> = {
  intro_drama: 0,
  board_merge_basic: 1,
  board_merge_cobweb: 2,
  board_deliver_first: 3,
  board_tap_generator: 4,
  board_bust_fake: 5,
  board_go_lobby: 6,
  lobby_renovate_first: 7,
  lobby_story_first: 8,
  lobby_hire_staff: 9,
  lobby_return_board: 10,
  completed: 11
};

/** 100% 纯 PixiJS 全局动效层（礼花、丝带飘字、新系统解锁横幅，彻底取代 DOM #fx-layer！） */
export class PixiGlobalFx {
  public root = new Container();
  private app: Application;
  private textures: Map<string, Texture>;
  private skinCache: Map<string, Texture>;
  private screenW: number;
  private screenH: number;
  private safeTop = 0;
  private hudPulseHandler: ((kind: HudResourceKind, mode: 'gain' | 'spend') => void) | null = null;
  private blockingModalCheck?: () => boolean;
  private queuedUnlockBanners: UnlockFeatureKey[] = [];
  private transientLayer = new Container();
  private recentToasts: { msg: string; isGold: boolean; at: number }[] = [];

  constructor(
    app: Application,
    textures: Map<string, Texture>,
    skinCache: Map<string, Texture>,
    w: number,
    h: number
  ) {
    this.app = app;
    this.textures = textures;
    this.skinCache = skinCache;
    this.screenW = w;
    this.screenH = h;
    this.root.eventMode = 'none';
    this.root.addChild(this.transientLayer);
    this.app.stage.addChild(this.root);
  }

  public setBlockingModalChecker(fn: () => boolean) {
    this.blockingModalCheck = fn;
  }

  public clearTransientFx() {
    this.queuedUnlockBanners = [];
    const killTree = (node: Container) => {
      gsap.killTweensOf(node);
      gsap.killTweensOf(node.scale);
      for (const ch of node.children) {
        if (ch instanceof Container) killTree(ch);
        else gsap.killTweensOf(ch);
      }
    };
    this.transientLayer.children.forEach((ch) => {
      if (ch instanceof Container) killTree(ch);
      else gsap.killTweensOf(ch);
    });
    gsap.globalTimeline.getChildren(true, true, false).forEach((tw) => {
      const targets = (tw as gsap.core.Tween).targets?.() || [];
      if (targets.some((t: unknown) => typeof t === 'object' && t !== null && (t as { __qaTransient?: boolean }).__qaTransient)) {
        tw.kill();
      }
    });
    this.transientLayer.removeChildren().forEach((ch) => ch.destroy({ children: true }));
  }

  public flushQueuedUnlockBanners() {
    if (this.blockingModalCheck?.() || this.queuedUnlockBanners.length === 0) return;
    const list = [...this.queuedUnlockBanners];
    this.queuedUnlockBanners = [];
    list.forEach((feat, idx) => {
      window.setTimeout(() => this.showUnlockBanner(feat), idx * 700);
    });
  }

  public resize(w: number, h: number, safeTop = 0) {
    this.screenW = w;
    this.screenH = h;
    this.safeTop = safeTop;
  }

  public playScreenTransition() {
    const veil = new Graphics();
    veil.rect(0, 0, this.screenW, this.screenH).fill({ color: 0x2b1407, alpha: 1 });
    veil.alpha = 0.36;
    this.transientLayer.addChild(veil);
    gsap.to(veil, {
      alpha: 0,
      duration: 0.18,
      ease: 'power2.out',
      onComplete: () => {
        if (!veil.destroyed) veil.destroy();
      }
    });
  }

  public getRecentToasts() {
    return [...this.recentToasts];
  }

  public clearRecentToasts() {
    this.recentToasts = [];
  }

  public toast(rawMsg: string, isGold = false) {
    const msg = stripEmoji(rawMsg);
    if (!msg) return;
    this.recentToasts.push({ msg, isGold, at: Date.now() });
    if (this.recentToasts.length > 30) {
      this.recentToasts.shift();
    }

    const cont = new Container();
    cont.x = this.screenW / 2;
    cont.y = this.safeTop + 74;

    const txt = new Text({
      text: msg,
      style: {
        fontFamily: FONT_STACK,
        fontSize: 12,
        fontWeight: '900',
        fill: isGold ? 0xffe8a3 : 0xfff8eb
      }
    });
    txt.anchor.set(0.5);
    const w = Math.min(this.screenW - 28, txt.width + 32);
    if (txt.width > w - 24) txt.scale.set((w - 24) / txt.width);

    const key = `fx_rib_${w}_32`;
    let tex = this.skinCache.get(key);
    if (!tex) {
      tex = BoardSkinBaker.bakeRibbonPlaque(w, 32);
      this.skinCache.set(key, tex);
    }
    const bg = new Sprite(tex);
    bg.anchor.set(0.5);
    bg.width = w + 12;
    bg.height = 44;
    cont.addChild(bg, txt);
    this.transientLayer.addChild(cont);

    cont.alpha = 0;
    cont.scale.set(0.84);
    gsap.to(cont, {
      alpha: 1,
      y: this.safeTop + 54,
      duration: 0.22,
      ease: 'back.out(1.7)',
      onComplete: () => {
        gsap.to(cont, {
          alpha: 0,
          y: this.safeTop + 36,
          delay: 1.15,
          duration: 0.35,
          onComplete: () => cont.destroy()
        });
      }
    });
    gsap.to(cont.scale, { x: 1, y: 1, duration: 0.22, ease: 'back.out(1.7)' });
  }

  public showUnlockBanner(feat: UnlockFeatureKey) {
    if (this.blockingModalCheck?.()) {
      if (!this.queuedUnlockBanners.includes(feat)) {
        this.queuedUnlockBanners.push(feat);
      }
      return;
    }
    const meta = FEATURE_UNLOCK_META[feat];
    const w = this.screenW - 34;
    const h = 62;
    const cont = new Container();
    cont.x = this.screenW / 2;
    cont.y = gameState.isTutorialActive() ? this.safeTop + 172 : this.safeTop + 88;

    const bg = new Sprite(BoardSkinBaker.bakeDockPanel(w, h, 18));
    bg.anchor.set(0.5);
    bg.width = w + 14;
    bg.height = h + 14;
    cont.addChild(bg);

    const stTex = this.textures.get('ui/ui_star.png');
    if (stTex) {
      const st = new Sprite(stTex);
      st.anchor.set(0.5);
      st.scale.set(Math.min(38 / stTex.width, 38 / stTex.height));
      st.x = -w / 2 + 28;
      cont.addChild(st);
    }

    const t1 = new Text({
      text: `解锁新玩法 · ${meta.name}`,
      style: { fontFamily: FONT_STACK, fontSize: 13, fontWeight: '900', fill: 0x54290b }
    });
    t1.x = -w / 2 + 54;
    t1.y = -16;
    cont.addChild(t1);

    const t2 = new Text({
      text: stripEmoji(meta.unlockDesc),
      style: { fontFamily: FONT_STACK, fontSize: 10.5, fontWeight: '700', fill: 0x8b5d33 }
    });
    if (t2.width > w - 68) t2.scale.set((w - 68) / t2.width);
    t2.x = -w / 2 + 54;
    t2.y = 4;
    cont.addChild(t2);

    this.transientLayer.addChild(cont);
    sound.chestOpen();
    cont.scale.set(0.75);
    gsap.to(cont.scale, {
      x: 1,
      y: 1,
      duration: 0.28,
      ease: 'back.out(1.8)',
      onComplete: () => {
        gsap.to(cont, {
          alpha: 0,
          y: this.safeTop + 58,
          delay: 2.1,
          duration: 0.4,
          onComplete: () => cont.destroy()
        });
      }
    });
  }

  public setSafeTop(safeTop: number) {
    this.safeTop = safeTop;
  }

  public registerHudPulseHandler(fn: (kind: HudResourceKind, mode: 'gain' | 'spend') => void) {
    this.hudPulseHandler = fn;
  }

  private getHudTarget(kind: HudResourceKind): { x: number; y: number } {
    const rect = computeTopHudLayout(this.screenW, this.safeTop)[kind];
    return { x: rect.cx, y: rect.cy };
  }

  private makeIconSprite(assetKey: string, maxDim: number): Sprite | Container {
    const tex = this.textures.get(assetKey);
    if (tex) {
      const sp = new Sprite(tex);
      sp.anchor.set(0.5);
      const sc = Math.min(maxDim / tex.width, maxDim / tex.height);
      sp.scale.set(sc);
      return sp;
    }
    const fallback = new Graphics();
    fallback.circle(0, 0, maxDim * 0.35).fill(0xf3c363);
    return fallback;
  }

  private spawnHudRing(x: number, y: number, color: number, withSparks = false) {
    const ring = new Graphics();
    ring.circle(0, 0, 12).stroke({ width: 3, color });
    ring.x = x;
    ring.y = y;
    this.transientLayer.addChild(ring);
    gsap.to(ring.scale, { x: 2.5, y: 2.5, duration: 0.32, ease: 'power2.out' });
    gsap.to(ring, { alpha: 0, duration: 0.32, onComplete: () => { if (!ring.destroyed) ring.destroy(); } });

    if (withSparks) {
      for (let i = 0; i < 4; i++) {
        const ang = (Math.PI * 2 * i) / 4 + 0.4;
        const dist = 20 + Math.random() * 12;
        const sp = this.makeIconSprite('items/star_sparkle_3d.png', 12);
        sp.x = x;
        sp.y = y;
        this.transientLayer.addChild(sp);
        gsap.to(sp, {
          x: x + Math.cos(ang) * dist,
          y: y + Math.sin(ang) * dist,
          alpha: 0,
          duration: 0.36,
          ease: 'power2.out',
          onComplete: () => { if (!sp.destroyed) sp.destroy(); }
        });
      }
    }
  }

  public spawnFloatDelta(
    kind: 'cash' | 'stars' | 'energy',
    text: string,
    x: number,
    y: number,
    mode: 'gain' | 'spend',
    driftY?: number
  ) {
    const assetMap: Record<'cash' | 'stars' | 'energy', string> = {
      cash: 'ui/ui_coin_single.png',
      stars: 'ui/ui_star.png',
      energy: 'ui/ui_energy.png'
    };
    const cont = new Container();
    cont.x = x;
    cont.y = y;

    const fillColor =
      mode === 'spend' ? 0xff8f7a : kind === 'cash' ? 0xfff3a3 : 0x9bff8c;
    const strokeColor = mode === 'spend' ? 0x521006 : 0x4a2408;

    const ico = this.makeIconSprite(assetMap[kind], 15);
    const lbl = new Text({
      text,
      style: {
        fontFamily: FONT_STACK,
        fontSize: 13,
        fontWeight: '900',
        fill: fillColor,
        stroke: { color: strokeColor, width: 3.5 }
      }
    });
    lbl.anchor.set(0, 0.5);
    const totalW = 15 + 3 + lbl.width;
    ico.x = -totalW / 2 + 7.5;
    lbl.x = ico.x + 10;
    lbl.y = -0.5;
    cont.addChild(ico, lbl);
    this.transientLayer.addChild(cont);

    const targetDrift = driftY ?? (mode === 'gain' ? -34 : 24);
    cont.scale.set(0.65);
    gsap.to(cont.scale, {
      x: 1.06,
      y: 1.06,
      duration: 0.18,
      ease: 'back.out(2.2)',
      onComplete: () => {
        if (!cont.destroyed) {
          gsap.to(cont.scale, { x: 1, y: 1, duration: 0.14 });
        }
      }
    });
    gsap.to(cont, {
      y: y + targetDrift,
      duration: 0.78,
      ease: 'power2.out'
    });
    gsap.to(cont, {
      alpha: 0,
      delay: 0.42,
      duration: 0.36,
      onComplete: () => { if (!cont.destroyed) cont.destroy(); }
    });
  }

  public playResourceGain(
    kind: 'cash' | 'stars' | 'energy',
    amountText: string,
    fromX: number,
    fromY: number,
    count = 5
  ) {
    const assetMap: Record<'cash' | 'stars' | 'energy', string> = {
      cash: 'ui/ui_coin_single.png',
      stars: 'ui/ui_star.png',
      energy: 'ui/ui_energy.png'
    };
    const { x: endX, y: endY } = this.getHudTarget(kind);
    const sourceOffsetY = kind === 'stars' ? -18 : 0;
    this.spawnFloatDelta(kind, amountText, fromX, fromY + sourceOffsetY, 'gain', -34);

    const totalCount = Math.max(1, Math.min(8, count));
    for (let i = 0; i < totalCount; i++) {
      const sp = this.makeIconSprite(assetMap[kind], 22);
      sp.x = fromX;
      sp.y = fromY + sourceOffsetY;
      this.transientLayer.addChild(sp);

      const jx = (Math.random() - 0.5) * 40;
      const jy = (Math.random() - 0.5) * 26;
      const ctrlX = (fromX + endX) / 2 + (Math.random() - 0.5) * 100;
      const ctrlY = Math.min(fromY, endY) - 42 - Math.random() * 40;
      const prog = { t: 0, __qaTransient: true };

      gsap.to(prog, {
        t: 1,
        duration: 0.48 + Math.random() * 0.14,
        delay: i * 0.045,
        ease: 'power2.inOut',
        onUpdate: () => {
          if (sp.destroyed) return;
          const t = prog.t;
          const inv = 1 - t;
          sp.x = inv * inv * (fromX + jx) + 2 * inv * t * ctrlX + t * t * endX;
          sp.y = inv * inv * (fromY + sourceOffsetY + jy) + 2 * inv * t * ctrlY + t * t * endY;
        },
        onComplete: () => {
          if (sp.destroyed) return;
          sp.destroy();
          if (kind === 'stars') {
            sound.starTick();
          } else if (kind === 'energy') {
            sound.energyTick();
          } else {
            sound.coinTick();
          }
          this.hudPulseHandler?.(kind, 'gain');
          if (i === 0) {
            this.spawnHudRing(endX, endY, 0xffe478, true);
            this.spawnFloatDelta(kind, amountText, endX, endY + 20, 'gain', 18);
          }
        }
      });
    }
  }

  public playResourceSpend(
    kind: 'cash' | 'stars' | 'energy',
    amountText: string,
    toX?: number,
    toY?: number,
    count = 3
  ) {
    const assetMap: Record<'cash' | 'stars' | 'energy', string> = {
      cash: 'ui/ui_coin_single.png',
      stars: 'ui/ui_star.png',
      energy: 'ui/ui_energy.png'
    };
    const { x: startX, y: startY } = this.getHudTarget(kind);
    this.hudPulseHandler?.(kind, 'spend');
    this.spawnHudRing(startX, startY, 0xff7b63, false);
    this.spawnFloatDelta(kind, amountText, startX, startY + 20, 'spend', 22);

    if (toX === undefined || toY === undefined) return;

    if (kind === 'energy') {
      this.spawnFloatDelta('energy', amountText, toX, toY - 12, 'spend', -26);
      const bolt = this.makeIconSprite('ui/ui_energy.png', 18);
      bolt.x = startX;
      bolt.y = startY;
      this.transientLayer.addChild(bolt);
      const ctrlX = (startX + toX) / 2 - 24;
      const ctrlY = (startY + toY) / 2 - 20;
      const prog = { t: 0, __qaTransient: true };
      gsap.to(prog, {
        t: 1,
        duration: 0.22,
        ease: 'power2.in',
        onUpdate: () => {
          if (bolt.destroyed) return;
          const t = prog.t;
          const inv = 1 - t;
          bolt.x = inv * inv * startX + 2 * inv * t * ctrlX + t * t * toX;
          bolt.y = inv * inv * startY + 2 * inv * t * ctrlY + t * t * toY;
        },
        onComplete: () => { if (!bolt.destroyed) bolt.destroy(); }
      });
      return;
    }

    const totalCount = Math.max(1, Math.min(5, count));
    for (let i = 0; i < totalCount; i++) {
      const sp = this.makeIconSprite(assetMap[kind], 21);
      sp.x = startX;
      sp.y = startY;
      this.transientLayer.addChild(sp);

      const ctrlX = (startX + toX) / 2 + (Math.random() - 0.5) * 70;
      const ctrlY = Math.min(startY, toY) + 36 + Math.random() * 24;
      const prog = { t: 0, __qaTransient: true };

      gsap.to(prog, {
        t: 1,
        duration: 0.38 + Math.random() * 0.1,
        delay: i * 0.04,
        ease: 'power2.out',
        onUpdate: () => {
          if (sp.destroyed) return;
          const t = prog.t;
          const inv = 1 - t;
          sp.x = inv * inv * startX + 2 * inv * t * ctrlX + t * t * toX;
          sp.y = inv * inv * startY + 2 * inv * t * ctrlY + t * t * toY;
        },
        onComplete: () => {
          if (sp.destroyed) return;
          sp.destroy();
          if (i === 0) {
            this.spawnHudRing(toX, toY, 0xffe478, true);
            this.spawnFloatDelta(kind, amountText, toX, toY - 16, 'spend', -24);
          }
        }
      });
    }
  }

  public celebrateConfetti(count = 32) {
    const palette = [0xffd54f, 0xff8a65, 0x4dd0e1, 0xf06292, 0x81c784, 0xfff3b0];
    for (let i = 0; i < count; i++) {
      const g = new Graphics();
      g.roundRect(-4.5, -2.5, 9, 5, 2).fill(palette[i % palette.length]);
      g.x = Math.random() * this.screenW;
      g.y = -14;
      this.transientLayer.addChild(g);

      gsap.to(g, {
        y: this.screenH + 30,
        x: g.x + (Math.random() - 0.5) * 140,
        rotation: (Math.random() - 0.5) * 12,
        duration: 1.1 + Math.random() * 0.8,
        delay: Math.random() * 0.3,
        ease: 'power1.out',
        onComplete: () => { if (!g.destroyed) g.destroy(); }
      });
    }
  }
}

/** 100% 纯 PixiJS 非阻塞聚光灯新手引导层（镂空遮罩 + 手绘金色光标 + 大女主教练卡） */
export class PixiTutorialOverlay {
  public root = new Container();
  private dimLayer = new Graphics();
  private ringLayer = new Container();
  private pointerLayer = new Container();
  private coachLayer = new Container();

  private app: Application;
  private textures: Map<string, Texture>;
  private skinCache: Map<string, Texture>;
  private bridge: PixiTutorialBridge;
  private fx: PixiGlobalFx;
  private screenW: number;
  private screenH: number;
  private pointerTween: gsap.core.Tween | null = null;

  constructor(
    app: Application,
    textures: Map<string, Texture>,
    skinCache: Map<string, Texture>,
    w: number,
    h: number,
    bridge: PixiTutorialBridge,
    fx: PixiGlobalFx
  ) {
    this.app = app;
    this.textures = textures;
    this.skinCache = skinCache;
    this.screenW = w;
    this.screenH = h;
    this.bridge = bridge;
    this.fx = fx;

    this.root.eventMode = 'passive';
    this.dimLayer.eventMode = 'none';
    this.ringLayer.eventMode = 'none';
    this.pointerLayer.eventMode = 'none';
    this.root.addChild(this.dimLayer, this.ringLayer, this.pointerLayer, this.coachLayer);
    this.app.stage.addChild(this.root);
  }

  public resize(w: number, h: number) {
    this.screenW = w;
    this.screenH = h;
    if (this.root.visible) {
      this.scheduleRefresh();
    }
  }

  public startOrResume() {
    const step = gameState.state.tutorialStep;
    if (step === 'completed') {
      this.hide();
      return;
    }
    if (step === 'intro_drama') {
      this.hide();
      this.bridge.playOpeningDrama();
      return;
    }
    this.refresh();
  }

  public completeIntroDrama() {
    gameState.setTutorialStep('board_merge_basic');
    gameState.notify();
    this.bridge.switchToBoard();
    this.refresh();
  }

  public hide() {
    if (this.pointerTween) {
      this.pointerTween.kill();
      this.pointerTween = null;
    }
    killTweensTree(this.ringLayer);
    killTweensTree(this.pointerLayer);
    killTweensTree(this.coachLayer);
    this.root.visible = false;
  }

  public scheduleRefresh() {
    window.setTimeout(() => this.refresh(), 60);
  }

  public refresh() {
    const s = gameState.state;
    const step = s.tutorialStep;
    if (step === 'completed' || step === 'intro_drama' || this.bridge.isBlockingOverlayOpen()) {
      this.hide();
      return;
    }

    // 自动切屏保障引导目标可见
    const isLobbyStep = step.startsWith('lobby_');
    if (isLobbyStep && this.bridge.getCurrentScreen() !== 'lobby') {
      this.bridge.switchToLobby();
      return;
    }
    if (!isLobbyStep && this.bridge.getCurrentScreen() !== 'board') {
      this.bridge.switchToBoard();
      return;
    }

    let r1: ScreenRect | null = null;
    let r2: ScreenRect | null = null;
    let coachMsg = '';
    let coachAtBottom = true;

    if (step === 'board_merge_basic') {
      r1 = this.bridge.getCellRect(30);
      r2 = this.bridge.getCellRect(31);
      coachMsg = '将左侧帆布防尘袋拖到右侧同款上，两两合成升级！';
      coachAtBottom = true;
    } else if (step === 'board_merge_cobweb') {
      const lv2Unlocked = s.grid.findIndex((c) => c && c.type === 'item' && !c.locked && c.chain === 'bag' && c.lv === 2);
      const lv2Cobweb = s.grid.findIndex((c) => c && c.type === 'item' && c.locked && !c.crate && c.chain === 'bag' && c.lv === 2);
      r1 = lv2Unlocked >= 0 ? this.bridge.getCellRect(lv2Unlocked) : this.bridge.getCellRect(31);
      r2 = lv2Cobweb >= 0 ? this.bridge.getCellRect(lv2Cobweb) : this.bridge.getCellRect(24);
      coachMsg = '拖入同级卡包破除蛛网锁，顺便震碎紧邻的尘封木箱！';
      coachAtBottom = true;
    } else if (step === 'board_deliver_first') {
      r1 = this.bridge.getOrderCardRect(0);
      coachMsg = '首单已备齐！轻触顾客卡片上的果冻绿勾交付赚取金币与口碑星！';
      coachAtBottom = true;
    } else if (step === 'board_tap_generator') {
      const genIdx = s.grid.findIndex((c) => c && c.type === 'gen');
      r1 = genIdx >= 0 ? this.bridge.getCellRect(genIdx) : null;
      coachMsg = `连续轻触底部闪电进货箱开出新品（${s.tutorialGenTaps}/2）！`;
      coachAtBottom = false;
    } else if (step === 'board_bust_fake') {
      const fakeIdx = s.grid.findIndex((c) => c && c.type === 'fake');
      r1 = fakeIdx >= 0 ? this.bridge.getCellRect(fakeIdx) : null;
      coachMsg = '发现混入的紫光问题包！轻触它当场鉴真销毁赚取口碑星！';
      coachAtBottom = true;
    } else if (step === 'board_go_lobby') {
      r1 = this.bridge.getShopBtnRect();
      coachMsg = '赚够口碑星啦！轻触左下角橘棚店铺按钮回到沙龙大堂！';
      coachAtBottom = false;
    } else if (step === 'lobby_renovate_first') {
      r1 = this.bridge.getLobbyRenovateOrbRect();
      coachMsg = '轻触发光星星圆球，点亮咱们的第一组高奢名包展柜！';
      coachAtBottom = true;
    } else if (step === 'lobby_story_first') {
      r1 = this.bridge.getLobbyStoryPillRect();
      coachMsg = '轻触左下角短剧铭牌，开启第一章逆袭大戏并挑选装修风格！';
      coachAtBottom = false;
    } else if (step === 'lobby_hire_staff') {
      r1 = this.bridge.getLobbyStaffBtnRect();
      coachMsg = '轻触下方【店员】进入沙龙邀约，用免费邀约函结识首位精英名师！';
      coachAtBottom = false;
    } else if (step === 'lobby_return_board') {
      r1 = this.bridge.getLobbyGoBoardBtnRect();
      coachMsg = '新手筹备圆满完成！轻触右下【开始营业】领取高定鞋履箱空投！';
      coachAtBottom = false;
    }

    if (!r1) {
      this.hide();
      return;
    }

    this.root.visible = true;
    this.drawCutoutMask(r1, r2);
    this.drawRingsAndPointer(r1, r2);
    this.drawCoachCard(STEP_NUM[step], coachMsg, coachAtBottom);
  }

  private drawCutoutMask(r1: ScreenRect, r2: ScreenRect | null) {
    this.dimLayer.clear();
    this.dimLayer.rect(0, 0, this.screenW, this.screenH).fill({ color: 0x160a03, alpha: 0.44 });
    const pad = 6;
    this.dimLayer.roundRect(r1.x - pad, r1.y - pad, r1.w + pad * 2, r1.h + pad * 2, 14).cut();
    if (r2) {
      this.dimLayer.roundRect(r2.x - pad, r2.y - pad, r2.w + pad * 2, r2.h + pad * 2, 14).cut();
    }
  }

  private drawRingsAndPointer(r1: ScreenRect, r2: ScreenRect | null) {
    if (this.pointerTween) {
      this.pointerTween.kill();
      this.pointerTween = null;
    }
    killTweensTree(this.ringLayer);
    killTweensTree(this.pointerLayer);
    this.ringLayer.removeChildren();
    this.pointerLayer.removeChildren();

    const addRing = (r: ScreenRect, color: number) => {
      const g = new Graphics();
      g.roundRect(r.x - 5, r.y - 5, r.w + 10, r.h + 10, 14).stroke({ width: 3, color });
      this.ringLayer.addChild(g);
      gsap.to(g, { alpha: 0.45, duration: 0.7, yoyo: true, repeat: -1, ease: 'sine.inOut' });
    };
    addRing(r1, 0xffd452);
    if (r2) addRing(r2, 0x5be36b);

    let ptrTex = this.skinCache.get('tut_pointer');
    if (!ptrTex) {
      ptrTex = BoardSkinBaker.bakePointerCursor(48);
      this.skinCache.set('tut_pointer', ptrTex);
    }

    const c1x = r1.x + r1.w / 2;
    const c1y = r1.y + r1.h / 2;

    if (r2) {
      const c2x = r2.x + r2.w / 2;
      const c2y = r2.y + r2.h / 2;
      const line = new Graphics();
      line.moveTo(c1x, c1y).lineTo(c2x, c2y).stroke({ width: 3, color: 0xffe382, alpha: 0.78 });
      this.pointerLayer.addChild(line);

      const ptr = new Sprite(ptrTex);
      ptr.anchor.set(0.3, 0.25);
      ptr.width = 44;
      ptr.height = 44;
      ptr.x = c1x;
      ptr.y = c1y + 10;
      this.pointerLayer.addChild(ptr);

      this.pointerTween = gsap.to(ptr, {
        x: c2x,
        y: c2y + 10,
        duration: 1.05,
        repeat: -1,
        ease: 'power2.inOut'
      });
    } else {
      const ptr = new Sprite(ptrTex);
      ptr.anchor.set(0.3, 0.25);
      ptr.width = 44;
      ptr.height = 44;
      ptr.x = c1x + 6;
      ptr.y = c1y + 14;
      this.pointerLayer.addChild(ptr);

      this.pointerTween = gsap.to(ptr, {
        y: c1y + 24,
        x: c1x + 12,
        duration: 0.55,
        yoyo: true,
        repeat: -1,
        ease: 'sine.inOut'
      });
    }
  }

  private drawCoachCard(stepIdx: number, msg: string, atBottom: boolean) {
    killTweensTree(this.coachLayer, true);
    this.coachLayer.removeChildren();
    const w = this.screenW - 26;
    const h = 76;
    const card = new Container();
    card.x = this.screenW / 2;
    const isLobby = this.bridge.getCurrentScreen() === 'lobby';
    const topSafeY = isLobby ? 168 : 112;
    card.y = atBottom ? this.screenH - 126 : topSafeY;

    const bg = new Sprite(BoardSkinBaker.bakeDockPanel(w, h, 18));
    bg.anchor.set(0.5);
    bg.width = w + 14;
    bg.height = h + 14;
    card.addChild(bg);

    // 左侧圆形大女主教练胸像
    const med = new Sprite(BoardSkinBaker.bakeAvatarMedallion(48, true));
    med.anchor.set(0.5);
    med.width = 56;
    med.height = 56;
    med.x = -w / 2 + 34;
    card.addChild(med);

    const bossTex =
      this.textures.get(getOutfitMeta(gameState.state.bossOutfit).asset) ||
      this.textures.get('chars/heroine_suit.png');
    if (bossTex) {
      const m = new Graphics();
      m.circle(-w / 2 + 34, 0, 21).fill(0xffffff);
      const sp = new Sprite(bossTex);
      sp.anchor.set(0.5, 0.18);
      sp.scale.set((44 / bossTex.width) * 1.45);
      sp.x = -w / 2 + 34;
      sp.y = -4;
      sp.mask = m;
      card.addChild(m, sp);
    }

    const badge = new Text({
      text: `开业指引 ${stepIdx}/10`,
      style: { fontFamily: FONT_STACK, fontSize: 10.5, fontWeight: '900', fill: 0xb06814 }
    });
    badge.x = -w / 2 + 68;
    badge.y = -25;
    card.addChild(badge);

    const body = new Text({
      text: msg,
      style: {
        fontFamily: FONT_STACK,
        fontSize: 12,
        fontWeight: '800',
        fill: 0x4e260b,
        wordWrap: true,
        breakWords: true,
        wordWrapWidth: w - 144,
        lineHeight: 17
      }
    });
    body.x = -w / 2 + 68;
    body.y = -6;
    card.addChild(body);

    // 右上角跳过指引小果冻钮
    const skipKey = 'tut_skip_56_24';
    let sTex = this.skinCache.get(skipKey);
    if (!sTex) {
      sTex = BoardSkinBaker.bakeJuicyButton(56, 24, 'cream');
      this.skinCache.set(skipKey, sTex);
    }
    const skipBtn = new Container();
    skipBtn.x = w / 2 - 36;
    skipBtn.y = -18;
    const sBg = new Sprite(sTex);
    sBg.anchor.set(0.5);
    sBg.width = 66;
    sBg.height = 34;
    const sTxt = new Text({
      text: '跳过',
      style: { fontFamily: FONT_STACK, fontSize: 10.5, fontWeight: '900', fill: 0x6b3d16 }
    });
    sTxt.anchor.set(0.5);
    skipBtn.addChild(sBg, sTxt);
    attachPressFeedback(skipBtn, {
      scaleDown: 0.9,
      onTap: () => {
        sound.uiClick();
        gameState.skipTutorial();
        this.hide();
        this.fx.toast('已跳过新手引导，开放全部基础经营功能', true);
        this.bridge.onStateChanged();
      }
    });
    card.addChild(skipBtn);

    this.coachLayer.addChild(card);
    gsap.fromTo(card.scale, { x: 0.92, y: 0.92 }, { x: 1, y: 1, duration: 0.22, ease: 'back.out(1.7)' });
  }

  // ==================== 引导状态推进钩子 ====================
  public onBoardMerge(chain: ChainKey, newLv: number, wasLocked: boolean) {
    const s = gameState.state;
    if (s.tutorialStep === 'board_merge_basic' && chain === 'bag' && newLv >= 2) {
      gameState.setTutorialStep('board_merge_cobweb');
      gameState.notify();
      this.scheduleRefresh();
    } else if (s.tutorialStep === 'board_merge_cobweb' && (wasLocked || newLv >= 3)) {
      gameState.setTutorialStep('board_deliver_first');
      gameState.notify();
      this.scheduleRefresh();
    }
  }

  public onBoardOrderDelivered() {
    const s = gameState.state;
    if (s.tutorialStep === 'board_deliver_first') {
      gameState.setTutorialStep('board_tap_generator');
      gameState.notify();
      this.scheduleRefresh();
    }
  }

  public onBoardGeneratorTapped() {
    const s = gameState.state;
    if (s.tutorialStep === 'board_tap_generator') {
      s.tutorialGenTaps += 1;
      if (s.tutorialGenTaps >= 2) {
        gameState.setTutorialStep('board_bust_fake');
      }
      gameState.notify();
      this.scheduleRefresh();
    }
  }

  public onBoardFakeBusted() {
    const s = gameState.state;
    if (s.tutorialStep === 'board_bust_fake') {
      if (gameState.unlockFeature('lobby')) this.fx.showUnlockBanner('lobby');
      gameState.unlockFeature('renovate');
      gameState.setTutorialStep('board_go_lobby');
      gameState.notify();
      this.bridge.onStateChanged();
      this.scheduleRefresh();
    }
  }

  public onEnteredLobby() {
    const s = gameState.state;
    if (s.tutorialStep === 'board_go_lobby') {
      gameState.setTutorialStep('lobby_renovate_first');
      gameState.notify();
    }
    this.scheduleRefresh();
  }

  public onLobbyRenovated() {
    const s = gameState.state;
    if (s.tutorialStep === 'lobby_renovate_first') {
      if (gameState.unlockFeature('story')) this.fx.showUnlockBanner('story');
      const nextAct = STORY_CHAPTERS[s.storyIdx] || STORY_CHAPTERS[1];
      s.stars = Math.max(s.stars, nextAct?.costStars ?? 2);
      gameState.setTutorialStep('lobby_story_first');
      gameState.notify();
      this.bridge.onStateChanged();
    }
    this.scheduleRefresh();
  }

  public onStoryCompleted() {
    const s = gameState.state;
    if (s.tutorialStep === 'lobby_story_first') {
      if (gameState.unlockFeature('staff')) this.fx.showUnlockBanner('staff');
      s.cash = Math.max(s.cash, 12000);
      s.staffGacha.tickets = Math.max(s.staffGacha.tickets, 1);
      gameState.setTutorialStep('lobby_hire_staff');
      gameState.notify();
      this.bridge.switchToLobby();
      this.bridge.onStateChanged();
    }
    this.scheduleRefresh();
  }

  public onStaffHired() {
    const s = gameState.state;
    if (s.tutorialStep === 'lobby_hire_staff') {
      gameState.setTutorialStep('lobby_return_board');
      gameState.notify();
      this.bridge.onStateChanged();
    }
    this.scheduleRefresh();
  }

  public onReturnedToBoard() {
    const s = gameState.state;
    if (s.tutorialStep === 'lobby_return_board') {
      gameState.setTutorialStep('completed');
      s.maxOrderSlots = 3;
      s.claimedGraduation = true;
      const dropIdx = gameState.ensureShoeGeneratorOnBoard();
      gameState.ensureOrderSlotCount();
      gameState.notify();
      this.hide();
      if (dropIdx !== -1) {
        this.bridge.onAirdropCareGenerator(dropIdx);
      } else {
        sound.levelUp();
      }
      this.fx.celebrateConfetti(38);
      this.fx.toast('正式营业开启！空投解锁【高定鞋履箱】与三顾客席位！', true);
    }
  }
}
