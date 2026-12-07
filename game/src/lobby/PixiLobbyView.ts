import gsap from 'gsap';
import { Application, Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import { sound } from '../audio/SoundManager';
import { BoardSkinBaker } from '../board/BoardSkinBaker';
import { CodexViewState, populateCodexDialog } from '../board/CodexModal';
import { GachaRevealOverlay } from './GachaRevealOverlay';
import { populateStaffGachaDialog, StaffModalViewState } from './StaffGachaModal';
import {
  BRANCH_LIST,
  FEATURE_UNLOCK_META,
  formatCash,
  gameState,
  getOutfitMeta,
  MAX_BRANCH_LV,
  MAX_ONLINE_LV,
  OUTFIT_LIST,
  STAFF_LIST,
  STORY_CHAPTERS
} from '../core/GameState';
import { ScreenRect } from '../core/PixiTutorialAndFx';
import { ensureTexturesLoaded, loadTexturesBatched } from '../core/TextureLoader';
import { buildTopHudBar, HudResourceKind, pulseHudNode } from '../core/TopHudLayout';
import { UnlockFeatureKey } from '../core/types';
import {
  animatePopupClose,
  animatePopupOpen,
  attachPressFeedback,
  createCloseButton,
  createJuicyButton,
  formatCjkWrap,
  JuicyTone,
  killTweensTree,
  safeClearChildren,
  shakeNode,
  UI_FONT_STACK
} from '../core/UiFactory';
import { platform } from '../sdk/PlatformAdapter';
import { APP_BUILD_TIME, APP_VERSION, verifyOnlineVersion } from '../core/appVersion';
import { checkForPwaUpdate } from '../pwa';

export type LobbyModalTab =
  | 'story'
  | 'staff'
  | 'branch'
  | 'online'
  | 'settings'
  | 'live'
  | 'ad'
  | 'wardrobe'
  | 'codex'
  | null;

export interface LobbyCallbacks {
  onGoBoard: () => void;
  onPlayStoryAct: (storyIdx: number, isReplay: boolean) => void;
  onRenovated: () => void;
  onHiredStaff: () => void;
  onDemoShowcaseActivated: () => void;
  onSkipTutorialActivated: () => void;
  onSaveResetActivated: () => void;
  onStateChanged: () => void;
  onToast: (msg: string, isGold?: boolean) => void;
  onConfetti: (count?: number) => void;
  onResourceGain?: (kind: 'cash' | 'stars' | 'energy', amountText: string, fromX: number, fromY: number, count?: number) => void;
  onResourceSpend?: (kind: 'cash' | 'stars' | 'energy', amountText: string, toX?: number, toY?: number, count?: number) => void;
}

const FONT_STACK = UI_FONT_STACK;

interface RenovateStep {
  id: string;
  name: string;
  shortTitle: string;
  furnitureAsset: string;
  bossLine: string;
  xPct: number;
  yPct: number;
  costStars: number;
}

const RENOVATE_STEPS: RenovateStep[] = [
  {
    id: 'zone_bags',
    name: '点亮高奢展柜',
    shortTitle: '高奢名包展柜',
    furnitureAsset: 'furniture/furn_shelf.png',
    bossLine: '高奢名包展柜点亮啦！这排面瞬间不一样了~',
    xPct: 17,
    yPct: 34,
    costStars: 1
  },
  {
    id: 'zone_bar',
    name: '点亮香槟展廊',
    shortTitle: '香槟鉴真展廊',
    furnitureAsset: 'furniture/furn_counter.png',
    bossLine: '香槟鉴真展廊就位，贵宾进门就有仪式感！',
    xPct: 82,
    yPct: 50,
    costStars: 1
  },
  {
    id: 'zone_chandelier',
    name: '点亮水晶吊灯',
    shortTitle: '璀璨水晶吊灯',
    furnitureAsset: 'furniture/furn_chandelier.png',
    bossLine: '水晶吊灯一亮，整个沙龙都在发光！',
    xPct: 51,
    yPct: 21,
    costStars: 2
  },
  {
    id: 'zone_sofa',
    name: '焕新丝绒客厅',
    shortTitle: '丝绒贵宾客厅',
    furnitureAsset: 'furniture/furn_sofa.png',
    bossLine: '丝绒贵宾区焕新完成，顶奢沙龙成型啦！',
    xPct: 18,
    yPct: 54,
    costStars: 2
  }
];

const BOSS_QUOTES = [
  '来得正好，今天刚收了一批专柜级尖货~',
  '点右侧衣帽间，随时挑选镇场高定战袍！',
  '把咱们的二奢沙龙一路开遍全国CBD！'
];

export function stripEmoji(raw: string): string {
  return raw
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{25B6}\u{25C0}\u{23E9}-\u{23FA}\u{FE0F}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export class PixiLobbyView {
  public root = new Container();
  private bgLayer = new Container();
  private decorLayer = new Container();
  private heroLayer = new Container();
  private uiLayer = new Container();
  private sweepLayer = new Container();
  public modalLayer = new Container();

  private app: Application;
  private textures: Map<string, Texture>;
  private skinCache: Map<string, Texture>;
  private callbacks: LobbyCallbacks;
  private screenW: number;
  private screenH: number;
  private safeTop = 0;
  private safeBottom = 0;
  private hudNodes?: Record<HudResourceKind, Container>;

  private activeModal: LobbyModalTab = null;
  private modalDialogNode: Container | null = null;
  private modalMaskNode: Graphics | null = null;
  private codexState: CodexViewState = { chain: 'bag', selectedLv: 1 };
  private previewOutfitId = 'suit';
  private storyPage = 0;
  private staffModalState: StaffModalViewState = {
    tab: 'invite',
    page: 0,
    featuredIdx: 0,
    detailStaffId: null,
    showProbInfo: false
  };
  private gachaOverlay: GachaRevealOverlay;
  private confirmResetOpen = false;
  private versionCheckState: 'idle' | 'checking' | 'latest' | 'outdated' | 'offline' | 'dev' = 'idle';
  private remoteVersionLabel = '';

  private bossSpeech = '';
  private bossQuoteIdx = 0;
  private speechTimer: number | null = null;
  private lastDecorSignature = '';
  private pendingBuiltZoneId: string | null = null;
  private pendingPrevBgKey: string | null = null;
  private lastRenderedBgKey = '';
  private heroCelebrationPending = false;
  private lastTopY = 12;

  // 供新手引导精确聚光灯框选的屏幕矩形
  private renovateOrbRect: ScreenRect | null = null;
  private storyPillRect: ScreenRect | null = null;
  private goBoardBtnRect: ScreenRect | null = null;
  private sideBtnRects = new Map<string, ScreenRect>();

  // 10秒直播间与激励补给状态
  private liveTimerId: number | null = null;
  private liveSecLeft = 10;
  private liveEarned = 0;
  private liveHype = 15;
  private liveViewerCount = 12.8;
  private liveHypeMaxPlayed = false;
  private liveDanmuList: { avatar: string; text: string }[] = [];
  private liveTimerTextObj?: Text;
  private adTitle = '';
  private adDesc = '';
  private adIconKey = 'ui/gen_energy_chest.png';
  private adConfirmFn: (() => void) | null = null;

  constructor(
    app: Application,
    textures: Map<string, Texture>,
    skinCache: Map<string, Texture>,
    w: number,
    h: number,
    callbacks: LobbyCallbacks
  ) {
    this.app = app;
    this.textures = textures;
    this.skinCache = skinCache;
    this.screenW = w;
    this.screenH = h;
    this.callbacks = callbacks;

    this.root.visible = false;
    this.root.addChild(this.bgLayer, this.decorLayer, this.heroLayer, this.uiLayer, this.sweepLayer);
    this.app.stage.addChild(this.root);
    // modalLayer 挂在全局较高层，使棋盘页点击右上齿轮也能复用同一套纯画布设置弹窗！
    this.app.stage.addChild(this.modalLayer);
    this.gachaOverlay = new GachaRevealOverlay(textures, skinCache, w, h);
    this.app.stage.addChild(this.gachaOverlay.root);
  }

  public async preloadLobbyAssets() {
    const extra = [
      'scenes/bg_bright_salon.webp',
      'scenes/bg_shop1_ruin.webp',
      'scenes/bg_shop1_cream.webp',
      'scenes/bg_shop1_retro.webp',
      'scenes/bg_shop1_gold.webp',
      'scenes/bg_shop2_cbd.webp',
      'scenes/bg_shop3_watch.webp',
      'scenes/bg_shop4_vip.webp',
      'scenes/salon_stage_0.webp',
      'scenes/salon_stage_1.webp',
      'scenes/salon_stage_2.webp',
      'scenes/salon_stage_3.webp',
      'scenes/salon_stage_4.webp',
      'scenes/bg_livestream_clean.webp',
      'furniture/furn_shelf.png',
      'furniture/furn_counter.png',
      'furniture/furn_chandelier.png',
      'furniture/furn_sofa.png',
      'furniture/furn_plant.png',
      'chars/heroine_suit.png',
      'chars/heroine_gown.png',
      'chars/heroine_champagne.png',
      'chars/heroine_smirk.png',
      'chars/heroine_starry.png',
      'chars/char_guyan.png',
      'chars/char_anna.png',
      'chars/char_boss.png',
      'chars/char_villain_f.png',
      'chars/cust_01.png',
      'chars/cust_02.png',
      'chars/cust_03.png',
      'chars/cust_04.png',
      'chars/cust_05.png',
      'chars/cust_06.png',
      'items/bag_11.png',
      'items/star_sparkle_3d.png',
      'ui/ui_cash.png'
    ];
    STAFF_LIST.forEach((st) => extra.push(st.asset));
    OUTFIT_LIST.forEach((o) => {
      extra.push(o.asset, o.icon);
    });

    await loadTexturesBatched(this.textures, extra, 6, 3);
  }

  public setVisible(v: boolean) {
    this.root.visible = v;
    this.root.eventMode = v ? 'passive' : 'none';
    if (!v) {
      this.gachaOverlay.close();
      killTweensTree(this.sweepLayer, true);
      this.sweepLayer.removeChildren();
      killTweensTree(this.decorLayer, true);
      this.decorLayer.removeChildren();
      this.lastDecorSignature = '';
      this.lastRenderedBgKey = '';
      this.pendingBuiltZoneId = null;
      this.pendingPrevBgKey = null;
      this.heroCelebrationPending = false;
    }
    if (v) this.render();
  }

  public resize(w: number, h: number, safeTop = 0, safeBottom = 0) {
    this.screenW = w;
    this.screenH = h;
    this.safeTop = safeTop;
    this.safeBottom = safeBottom;
    this.lastDecorSignature = '';
    this.gachaOverlay.resize(w, h, safeTop, safeBottom);
    if (this.root.visible || this.activeModal) {
      this.render();
    }
  }

  public pulseHudCapsule(kind: HudResourceKind, mode: 'gain' | 'spend') {
    pulseHudNode(this.hudNodes?.[kind], mode);
  }

  public getActiveModal(): LobbyModalTab {
    return this.activeModal;
  }

  public isBlockingModalOpen(): boolean {
    return this.activeModal !== null || this.gachaOverlay.isOpen();
  }

  public getRenovateOrbRect(): ScreenRect | null {
    return this.renovateOrbRect;
  }

  public getStoryPillRect(): ScreenRect | null {
    return this.storyPillRect;
  }

  public getGoBoardBtnRect(): ScreenRect | null {
    return this.goBoardBtnRect;
  }

  public getSideBtnRect(key: string): ScreenRect | null {
    return this.sideBtnRects.get(key) || null;
  }

  public openModal(tab: LobbyModalTab) {
    this.activeModal = tab;
    this.confirmResetOpen = false;
    if (tab === 'wardrobe') {
      this.previewOutfitId = gameState.state.bossOutfit || 'suit';
    } else if (tab === 'staff') {
      this.staffModalState = {
        ...this.staffModalState,
        detailStaffId: null,
        showProbInfo: false
      };
    } else if (tab === 'settings') {
      this.versionCheckState = 'checking';
      this.remoteVersionLabel = '';
      void verifyOnlineVersion().then((res) => {
        if (!this.modalDialogNode || this.modalDialogNode.destroyed || this.activeModal !== 'settings') return;
        this.versionCheckState = res.status;
        this.remoteVersionLabel = res.remoteVersion || '';
        if (res.status === 'outdated') {
          void checkForPwaUpdate();
        }
        this.renderModal(false);
      });
    }
    this.renderModal(true);
    this.callbacks.onStateChanged();
  }

  public closeModal(animated = false) {
    this.gachaOverlay.close();
    if (this.liveTimerId) {
      window.clearInterval(this.liveTimerId);
      this.liveTimerId = null;
    }
    this.liveTimerTextObj = undefined;
    this.activeModal = null;
    if (animated && this.modalDialogNode) {
      const d = this.modalDialogNode;
      const m = this.modalMaskNode;
      this.modalDialogNode = null;
      this.modalMaskNode = null;
      animatePopupClose(this.modalLayer, d, m);
      this.callbacks.onStateChanged();
      return;
    }
    this.modalDialogNode = null;
    this.modalMaskNode = null;
    safeClearChildren(this.modalLayer);
    this.callbacks.onStateChanged();
  }

  public openAdReward(
    title: string,
    desc: string,
    onConfirm: () => void,
    iconKey = 'ui/gen_energy_chest.png'
  ) {
    platform.showRewardedAd('tt_ad_luxury_reward', onConfirm, () => {
      this.adTitle = stripEmoji(title);
      this.adDesc = stripEmoji(desc);
      this.adIconKey = iconKey;
      this.adConfirmFn = onConfirm;
      this.openModal('ad');
    });
  }

  private resolveSalonBgKey(): string {
    const s = gameState.state;
    if (s.shopBg === 'scenes/bg_shop4_vip.webp') {
      const stageIdx = Math.min(4, s.builtFurniture.length);
      const stageKey = `scenes/salon_stage_${stageIdx}.webp`;
      if (this.textures.has(stageKey)) return stageKey;
      return 'scenes/bg_shop4_vip.webp';
    }
    if (s.shopBg && s.shopBg !== 'scenes/bg_shop1_ruin.webp' && this.textures.has(s.shopBg)) {
      return s.shopBg;
    }
    return 'scenes/bg_shop1_ruin.webp';
  }

  private getRenovateOrbPos(step: RenovateStep, topY: number): { x: number; y: number } {
    const w = this.screenW;
    const h = this.screenH;
    const minTop = topY + 96;
    const maxBot = h - 210 - this.safeBottom;
    const clampY = (val: number, low = minTop) => Math.max(low, Math.min(maxBot, val));

    if (step.id === 'zone_bags') {
      return { x: Math.max(54, Math.round(w * 0.17)), y: clampY(Math.round(h * 0.34), topY + 118) };
    }
    if (step.id === 'zone_bar') {
      return { x: Math.min(w - 56, Math.round(w * 0.82)), y: clampY(Math.round(h * 0.50), topY + 266) };
    }
    if (step.id === 'zone_chandelier') {
      return { x: Math.round(w * 0.51), y: clampY(Math.round(h * 0.21), topY + 96) };
    }
    return { x: Math.max(56, Math.round(w * 0.18)), y: clampY(Math.round(h * 0.54), topY + 140) };
  }

  private getRenovateZoneAnchor(zoneId: string, topY: number): { x: number; y: number } {
    const w = this.screenW;
    const h = this.screenH;
    if (zoneId === 'zone_bags') {
      return { x: Math.round(w * 0.18), y: Math.round(h * 0.53) };
    }
    if (zoneId === 'zone_bar') {
      return { x: Math.round(w * 0.80), y: Math.round(h * 0.59) };
    }
    if (zoneId === 'zone_chandelier') {
      return { x: Math.round(w * 0.51), y: Math.max(topY + 62, Math.round(h * 0.18)) };
    }
    return { x: Math.round(w * 0.22), y: Math.round(h * 0.68) };
  }

  public render() {
    if (!this.root.visible) {
      if (this.activeModal) this.renderModal(false);
      return;
    }
    this.renderBackground();
    this.renderHudAndControls();
    this.renderDecorLayer(this.lastTopY);
    this.renderHeroineAndOrb(this.lastTopY);
    if (this.activeModal) this.renderModal(false);
  }

  private renderBackground() {
    const bgKey = this.resolveSalonBgKey();
    const tex = this.textures.get(bgKey) || this.textures.get('scenes/bg_bright_salon.webp');
    const prevKey = this.pendingPrevBgKey;
    this.pendingPrevBgKey = null;

    killTweensTree(this.bgLayer, true);
    this.bgLayer.removeChildren();

    const makeCoverSprite = (t: Texture) => {
      const sp = new Sprite(t);
      const sc = Math.max(this.screenW / t.width, this.screenH / t.height);
      sp.scale.set(sc);
      sp.anchor.set(0.5);
      sp.x = this.screenW / 2;
      sp.y = this.screenH / 2;
      return sp;
    };

    if (prevKey && prevKey !== bgKey && this.textures.has(prevKey) && tex) {
      const prevSp = makeCoverSprite(this.textures.get(prevKey)!);
      const newSp = makeCoverSprite(tex);
      newSp.alpha = 0;
      this.bgLayer.addChild(prevSp, newSp);
      gsap.to(newSp, {
        alpha: 1,
        duration: 0.45,
        ease: 'power2.out',
        onComplete: () => {
          if (!prevSp.destroyed) prevSp.destroy();
        }
      });
    } else if (tex) {
      this.bgLayer.addChild(makeCoverSprite(tex));
    }

    this.lastRenderedBgKey = bgKey;

    // 底部轻柔暖棕压暗衬托双果冻主按钮
    const gradH = 120 + this.safeBottom;
    const botGrad = new Graphics();
    botGrad.rect(0, this.screenH - gradH, this.screenW, gradH).fill({ color: 0x2d1606, alpha: 0.28 });
    this.bgLayer.addChild(botGrad);
  }

  private renderDecorLayer(topY: number) {
    const s = gameState.state;
    const bgKey = this.lastRenderedBgKey || this.resolveSalonBgKey();
    const sig = `${bgKey}|${s.builtFurniture.join(',')}|${this.screenW}x${this.screenH}|${this.safeTop}|${this.safeBottom}`;
    const animateZoneId = this.pendingBuiltZoneId;
    this.pendingBuiltZoneId = null;

    if (!animateZoneId && this.lastDecorSignature === sig) {
      return;
    }
    this.lastDecorSignature = sig;
    killTweensTree(this.decorLayer, true);
    this.decorLayer.removeChildren();

    const builtSet = new Set(s.builtFurniture);
    const builtCount = RENOVATE_STEPS.filter((st) => builtSet.has(st.id)).length;
    const bloomTex = this.skinCache.get('golden_bloom');
    const sparkleTex = this.textures.get('items/star_sparkle_3d.png');

    const addSparkleTwinkle = (parent: Container, x: number, y: number, size: number, delay = 0) => {
      if (!sparkleTex) return;
      const sp = new Sprite(sparkleTex);
      sp.anchor.set(0.5);
      sp.scale.set(Math.min(size / sparkleTex.width, size / sparkleTex.height));
      sp.x = x;
      sp.y = y;
      sp.alpha = 0.28;
      parent.addChild(sp);
      gsap.to(sp, {
        alpha: 0.96,
        rotation: 0.4,
        duration: 0.95,
        delay,
        yoyo: true,
        repeat: -1,
        ease: 'sine.inOut'
      });
    };

    const addZoneBloom = (parent: Container, x: number, y: number, w: number, h: number, baseAlpha: number, isNewlyBuilt: boolean) => {
      if (!bloomTex) return;
      const aura = new Sprite(bloomTex);
      aura.anchor.set(0.5);
      aura.width = w;
      aura.height = h;
      aura.x = x;
      aura.y = y;
      aura.alpha = baseAlpha;
      parent.addChild(aura);
      if (isNewlyBuilt) {
        aura.scale.set(0.25);
        aura.alpha = 0.95;
        gsap.to(aura, {
          width: w,
          height: h,
          alpha: baseAlpha,
          duration: 0.52,
          ease: 'back.out(1.6)',
          onComplete: () => {
            if (aura.destroyed) return;
            gsap.to(aura, { alpha: baseAlpha * 0.72, duration: 1.8, yoyo: true, repeat: -1, ease: 'sine.inOut' });
          }
        });
      } else {
        gsap.to(aura, { alpha: baseAlpha * 0.72, duration: 1.8, yoyo: true, repeat: -1, ease: 'sine.inOut' });
      }
    };

    if (bgKey === 'scenes/bg_shop1_ruin.webp') {
      // 破败起步档口：随建造家具逐步提亮室温，并安放真实 3D 家具切图
      const targetDim = Math.max(0, 0.22 - builtCount * 0.055);
      if (animateZoneId || targetDim > 0.005) {
        const veil = new Graphics();
        veil.rect(0, 0, this.screenW, this.screenH).fill({ color: 0x1c1008, alpha: 1 });
        const prevDim = animateZoneId ? Math.min(0.22, targetDim + 0.055) : targetDim;
        veil.alpha = prevDim;
        this.decorLayer.addChild(veil);
        if (animateZoneId && Math.abs(prevDim - targetDim) > 0.001) {
          gsap.to(veil, { alpha: targetDim, duration: 0.4, ease: 'power2.out' });
        }
      }

      const depthOrder = ['zone_chandelier', 'zone_bags', 'zone_bar', 'zone_sofa'];
      for (const zoneId of depthOrder) {
        if (!builtSet.has(zoneId)) continue;
        const anchor = this.getRenovateZoneAnchor(zoneId, topY);
        const zoneCont = new Container();
        zoneCont.x = anchor.x;
        zoneCont.y = anchor.y;
        const isNew = animateZoneId === zoneId;

        if (zoneId === 'zone_chandelier') {
          const cone = new Graphics();
          cone
            .moveTo(-26, -24)
            .lineTo(26, -24)
            .lineTo(135, 220)
            .lineTo(-135, 220)
            .closePath()
            .fill({ color: 0xffe29a, alpha: 0.14 });
          zoneCont.addChild(cone);
          addZoneBloom(zoneCont, 0, 12, 240, 200, 0.55, isNew);

          const tex = this.textures.get('furniture/furn_chandelier.png');
          if (tex) {
            const sp = new Sprite(tex);
            sp.anchor.set(0.5);
            sp.scale.set(Math.min(138, this.screenH * 0.17) / tex.height);
            zoneCont.addChild(sp);
          }
          addSparkleTwinkle(zoneCont, -34, 18, 16, 0.1);
          addSparkleTwinkle(zoneCont, 32, 24, 15, 0.55);
        } else if (zoneId === 'zone_bags') {
          const shadow = new Graphics();
          shadow.ellipse(0, 74, 54, 14).fill({ color: 0x261206, alpha: 0.34 });
          zoneCont.addChild(shadow);
          addZoneBloom(zoneCont, 0, -6, 175, 235, 0.58, isNew);

          const tex = this.textures.get('furniture/furn_shelf.png');
          if (tex) {
            const sp = new Sprite(tex);
            sp.anchor.set(0.5);
            sp.scale.set(Math.min(220, this.screenH * 0.27) / tex.height);
            zoneCont.addChild(sp);
          }
          addSparkleTwinkle(zoneCont, -24, -46, 18, 0.15);
          addSparkleTwinkle(zoneCont, 26, -12, 15, 0.65);
        } else if (zoneId === 'zone_bar') {
          const shadow = new Graphics();
          shadow.ellipse(0, 44, 64, 14).fill({ color: 0x261206, alpha: 0.32 });
          zoneCont.addChild(shadow);
          addZoneBloom(zoneCont, 0, -8, 190, 140, 0.5, isNew);

          const tex = this.textures.get('furniture/furn_counter.png');
          if (tex) {
            const sp = new Sprite(tex);
            sp.anchor.set(0.5);
            sp.scale.set(Math.min(168, this.screenW * 0.43) / tex.width);
            zoneCont.addChild(sp);
          }
          addSparkleTwinkle(zoneCont, -12, -26, 16, 0.3);
        } else if (zoneId === 'zone_sofa') {
          const plantTex = this.textures.get('furniture/furn_plant.png');
          if (plantTex) {
            const px = Math.round(this.screenW * 0.86) - anchor.x;
            const py = Math.round(this.screenH * 0.44) - anchor.y;
            const pShadow = new Graphics();
            pShadow.ellipse(px, py + 44, 24, 7).fill({ color: 0x261206, alpha: 0.25 });
            const plantSp = new Sprite(plantTex);
            plantSp.anchor.set(0.5);
            plantSp.scale.set(Math.min(126, this.screenH * 0.15) / plantTex.height);
            plantSp.x = px;
            plantSp.y = py;
            zoneCont.addChild(pShadow, plantSp);
          }

          const shadow = new Graphics();
          shadow.ellipse(0, 36, 70, 16).fill({ color: 0x261206, alpha: 0.32 });
          zoneCont.addChild(shadow);
          addZoneBloom(zoneCont, 0, -4, 195, 145, 0.45, isNew);

          const tex = this.textures.get('furniture/furn_sofa.png');
          if (tex) {
            const sp = new Sprite(tex);
            sp.anchor.set(0.5);
            sp.scale.set(Math.min(182, this.screenW * 0.45) / tex.width);
            zoneCont.addChild(sp);
          }
          addSparkleTwinkle(zoneCont, 28, -14, 15, 0.45);
        }

        if (isNew) {
          zoneCont.alpha = 0;
          zoneCont.scale.set(0.28);
          zoneCont.y = anchor.y - 26;
          gsap.to(zoneCont, { alpha: 1, duration: 0.22, ease: 'power2.out' });
          gsap.to(zoneCont, { y: anchor.y, duration: 0.42, ease: 'power2.out' });
          gsap.to(zoneCont.scale, { x: 1, y: 1, duration: 0.48, ease: 'back.out(1.75)' });

          if (bloomTex) {
            const fl = new Sprite(bloomTex);
            fl.anchor.set(0.5);
            fl.width = 160;
            fl.height = 160;
            fl.alpha = 0.95;
            fl.scale.set(0.3);
            zoneCont.addChild(fl);
            gsap.to(fl.scale, { x: 2.1, y: 2.1, duration: 0.55, ease: 'power2.out' });
            gsap.to(fl, {
              alpha: 0,
              duration: 0.55,
              ease: 'power2.out',
              onComplete: () => {
                if (!fl.destroyed) fl.destroy();
              }
            });
          }
        }

        this.decorLayer.addChild(zoneCont);
      }
      return;
    }

    // 换装风格沙龙 / 江景顶奢舞台：非 salon_stage_* 随建造进度逐级祛暗，全风格分区点亮聚光与星芒
    const isStageBg = bgKey.startsWith('scenes/salon_stage_');
    if (!isStageBg && (builtCount < 4 || animateZoneId)) {
      const targetDim = Math.max(0, (4 - builtCount) * 0.065);
      const prevDim = animateZoneId ? Math.min(0.26, targetDim + 0.065) : targetDim;
      if (prevDim > 0.002 || targetDim > 0.002) {
        const veil = new Graphics();
        veil.rect(0, 0, this.screenW, this.screenH).fill({ color: 0x160c05, alpha: 1 });
        veil.alpha = prevDim;
        this.decorLayer.addChild(veil);
        if (animateZoneId && Math.abs(prevDim - targetDim) > 0.001) {
          gsap.to(veil, { alpha: targetDim, duration: 0.45, ease: 'power2.out' });
        }
      }
    }

    const zones = ['zone_chandelier', 'zone_bags', 'zone_bar', 'zone_sofa'];
    for (const zoneId of zones) {
      if (!builtSet.has(zoneId)) continue;
      const anchor = this.getRenovateZoneAnchor(zoneId, topY);
      const isNew = animateZoneId === zoneId;
      const zoneCont = new Container();
      zoneCont.x = anchor.x;
      zoneCont.y = anchor.y;

      if (zoneId === 'zone_chandelier') {
        const cone = new Graphics();
        cone
          .moveTo(-28, -18)
          .lineTo(28, -18)
          .lineTo(140, 210)
          .lineTo(-140, 210)
          .closePath()
          .fill({ color: 0xffe4a0, alpha: 0.11 });
        zoneCont.addChild(cone);
        addZoneBloom(zoneCont, 0, 10, 250, 190, 0.55, isNew);
        addSparkleTwinkle(zoneCont, -30, 16, 16, 0.15);
        addSparkleTwinkle(zoneCont, 28, 22, 15, 0.6);
      } else if (zoneId === 'zone_bags') {
        addZoneBloom(zoneCont, 0, -10, 185, 240, 0.55, isNew);
        addSparkleTwinkle(zoneCont, -20, -48, 17, 0.1);
        addSparkleTwinkle(zoneCont, 22, -6, 15, 0.5);
      } else if (zoneId === 'zone_bar') {
        addZoneBloom(zoneCont, 0, -6, 195, 165, 0.52, isNew);
        addSparkleTwinkle(zoneCont, -16, -24, 16, 0.25);
        addSparkleTwinkle(zoneCont, 24, 6, 14, 0.7);
      } else if (zoneId === 'zone_sofa') {
        addZoneBloom(zoneCont, 0, -4, 210, 150, 0.48, isNew);
        addSparkleTwinkle(zoneCont, 22, -16, 15, 0.35);
      }

      this.decorLayer.addChild(zoneCont);
    }
  }

  private renderHeroineAndOrb(topY = this.lastTopY) {
    killTweensTree(this.heroLayer);
    this.heroLayer.removeChildren();
    this.renovateOrbRect = null;
    const s = gameState.state;

    // 1. 展厅发光改造星球（绝不遮挡中右前景大女主）
    const nextStep = RENOVATE_STEPS.find((st) => !s.builtFurniture.includes(st.id));
    const showOrb =
      !!nextStep &&
      ((s.tutorialStep === 'lobby_renovate_first' && s.builtFurniture.length === 0) ||
        s.builtFurniture.length < RENOVATE_STEPS.length);

    if (showOrb && nextStep) {
      const { x: ox, y: oy } = this.getRenovateOrbPos(nextStep, topY);
      const afford = s.stars >= nextStep.costStars;

      const orb = new Container();
      orb.x = ox;
      orb.y = oy;

      if (afford) {
        const bloomTex = this.skinCache.get('golden_bloom');
        if (bloomTex) {
          const halo = new Sprite(bloomTex);
          halo.anchor.set(0.5);
          halo.width = 104;
          halo.height = 104;
          halo.alpha = 0.65;
          orb.addChild(halo);
          gsap.to(halo, { alpha: 0.28, duration: 0.9, yoyo: true, repeat: -1, ease: 'sine.inOut' });
        }
      }

      const orbTexKey = `orb_btn_${afford ? 'g' : 'y'}`;
      let orbTex = this.skinCache.get(orbTexKey);
      if (!orbTex) {
        orbTex = BoardSkinBaker.bakeJuicyButton(64, 64, afford ? 'green' : 'gold');
        this.skinCache.set(orbTexKey, orbTex);
      }
      const bg = new Sprite(orbTex);
      bg.anchor.set(0.5);
      bg.width = 74;
      bg.height = 74;
      orb.addChild(bg);

      const stSp = this.makeSprite('ui/ui_star.png', 28);
      stSp.y = -8;
      orb.addChild(stSp);

      const costTxt = new Text({
        text: `×${nextStep.costStars}`,
        style: {
          fontFamily: FONT_STACK,
          fontSize: 12,
          fontWeight: '900',
          fill: 0xffffff,
          stroke: { color: 0x4a2408, width: 3 }
        }
      });
      costTxt.anchor.set(0.5);
      costTxt.y = 14;
      orb.addChild(costTxt);

      // 底部精致名称丝带
      const tagTxt = new Text({
        text: nextStep.name,
        style: { fontFamily: FONT_STACK, fontSize: 10, fontWeight: '900', fill: 0xfff3c8 }
      });
      tagTxt.anchor.set(0.5);
      const tw = tagTxt.width + 16;
      const tagBg = new Graphics();
      tagBg.roundRect(-tw / 2, 34, tw, 20, 10).fill({ color: 0x3b1d09, alpha: 0.9 }).stroke({ width: 1.5, color: 0xf2c36b });
      tagTxt.y = 44;
      orb.addChild(tagBg, tagTxt);

      gsap.to(orb, { y: oy - 6, duration: 1.3, yoyo: true, repeat: -1, ease: 'sine.inOut' });

      attachPressFeedback(orb, {
        scaleDown: 0.91,
        onTap: () => this.triggerRenovate(nextStep)
      });
      this.uiLayer.addChild(orb);
      this.renovateOrbRect = { x: ox - 42, y: oy - 36, w: 84, h: 92 };
    }

    // 2. 前景黄金C位：64% 屏幕高度超大美漫性感大女主立绘！
    const heroX = Math.round(this.screenW * 0.46);
    const heroBottomY = this.screenH - 52 - this.safeBottom;
    const heroTargetH = Math.min(580, Math.round(this.screenH * 0.64));

    const bloomTex = this.skinCache.get('golden_bloom');
    if (bloomTex) {
      const aura = new Sprite(bloomTex);
      aura.anchor.set(0.5);
      aura.width = 310;
      aura.height = 350;
      aura.x = heroX;
      aura.y = heroBottomY - heroTargetH * 0.56;
      aura.alpha = 0.5;
      this.heroLayer.addChild(aura);
    }

    const outfitKey = getOutfitMeta(s.bossOutfit).asset;
    const heroTex = this.textures.get(outfitKey) || this.textures.get('chars/heroine_suit.png');
    const celebrate = this.heroCelebrationPending;
    this.heroCelebrationPending = false;
    if (heroTex) {
      const sp = new Sprite(heroTex);
      sp.anchor.set(0.5, 1.0);
      const sc = Math.min((this.screenW * 0.86) / heroTex.width, heroTargetH / heroTex.height);
      sp.scale.set(sc);
      sp.x = heroX;
      sp.y = heroBottomY;

      const startBreath = () => {
        if (sp.destroyed) return;
        gsap.to(sp.scale, {
          y: sc * 1.013,
          x: sc * 0.995,
          duration: 2.5,
          yoyo: true,
          repeat: -1,
          ease: 'sine.inOut'
        });
      };

      if (celebrate) {
        gsap.fromTo(
          sp.scale,
          { x: sc * 0.94, y: sc * 1.06 },
          { x: sc, y: sc, duration: 0.42, ease: 'elastic.out(1.2, 0.4)', onComplete: startBreath }
        );
      } else {
        startBreath();
      }

      sp.eventMode = 'static';
      sp.cursor = 'pointer';
      sp.on('pointertap', () => {
        sound.bossVoicePop();
        this.bossSpeech = BOSS_QUOTES[this.bossQuoteIdx % BOSS_QUOTES.length];
        this.bossQuoteIdx++;
        if (this.speechTimer) window.clearTimeout(this.speechTimer);
        this.speechTimer = window.setTimeout(() => {
          this.bossSpeech = '';
          this.render();
        }, 2600);
        this.render();
      });

      this.heroLayer.addChild(sp);
    }

    if (this.bossSpeech) {
      const bubble = new Container();
      bubble.x = Math.min(this.screenW - 112, Math.max(112, Math.max(176, heroX + 36)));
      bubble.y = Math.max(gameState.isTutorialActive() ? 232 : 138, heroBottomY - heroTargetH + 18);
      const bTxt = new Text({
        text: this.bossSpeech,
        style: {
          fontFamily: FONT_STACK,
          fontSize: 11.5,
          fontWeight: '900',
          fill: 0x54290b,
          wordWrap: true,
          breakWords: true,
          wordWrapWidth: Math.min(196, this.screenW - 84)
        }
      });
      bTxt.anchor.set(0.5);
      const bw = bTxt.width + 24;
      const bh = bTxt.height + 16;
      const bgTex = BoardSkinBaker.bakeListCard(bw, bh, true);
      const bgSp = new Sprite(bgTex);
      bgSp.anchor.set(0.5);
      bgSp.width = bw + 10;
      bgSp.height = bh + 10;
      bubble.addChild(bgSp, bTxt);
      bubble.scale.set(0.72);
      gsap.to(bubble.scale, { x: 1, y: 1, duration: 0.22, ease: 'back.out(1.8)' });
      this.uiLayer.addChild(bubble);
    }
  }

  private triggerRenovate(step: RenovateStep) {
    const s = gameState.state;
    if (s.stars < step.costStars) {
      platform.vibrate('light');
      sound.error();
      this.callbacks.onToast(`还差 ${step.costStars - s.stars} 颗口碑星，回棋盘交付顾客订单即可获得`);
      return;
    }

    const { x: ox, y: oy } = this.getRenovateOrbPos(step, this.lastTopY);
    const prevBgKey = this.lastRenderedBgKey || this.resolveSalonBgKey();
    s.stars -= step.costStars;
    if (!s.builtFurniture.includes(step.id)) {
      s.builtFurniture.push(step.id);
    }
    s.fans += 1500;

    this.pendingPrevBgKey = prevBgKey;
    this.pendingBuiltZoneId = step.id;
    this.heroCelebrationPending = true;
    this.bossSpeech = step.bossLine;
    if (this.speechTimer) window.clearTimeout(this.speechTimer);
    this.speechTimer = window.setTimeout(() => {
      this.bossSpeech = '';
      this.render();
    }, 3200);

    sound.renovateMagic();
    platform.vibrate('medium');
    this.callbacks.onResourceSpend?.('stars', `-${step.costStars}`, ox, oy, Math.min(4, step.costStars));

    const { x: fx, y: fy } = this.getRenovateZoneAnchor(step.id, this.lastTopY);

    // 1. 定点冲击波金环
    const ring = new Graphics();
    ring.circle(0, 0, 14).stroke({ width: 4, color: 0xffe680, alpha: 0.95 });
    ring.x = fx;
    ring.y = fy;
    this.sweepLayer.addChild(ring);
    gsap.to(ring.scale, { x: 7.8, y: 7.8, duration: 0.55, ease: 'power2.out' });
    gsap.to(ring, {
      alpha: 0,
      duration: 0.55,
      ease: 'power2.out',
      onComplete: () => {
        if (!ring.destroyed) ring.destroy();
      }
    });

    // 2. 定点金色光爆
    const bloomTex = this.skinCache.get('golden_bloom');
    if (bloomTex) {
      const flash = new Sprite(bloomTex);
      flash.anchor.set(0.5);
      flash.width = 160;
      flash.height = 160;
      flash.x = fx;
      flash.y = fy;
      flash.alpha = 0.95;
      flash.scale.set(0.3);
      this.sweepLayer.addChild(flash);
      gsap.to(flash.scale, { x: 2.0, y: 2.0, duration: 0.48, ease: 'power2.out' });
      gsap.to(flash, {
        alpha: 0,
        duration: 0.48,
        ease: 'power2.out',
        onComplete: () => {
          if (!flash.destroyed) flash.destroy();
        }
      });
    }

    // 3. 18 颗四射金色星芒粒子
    const sparkleTex = this.textures.get('items/star_sparkle_3d.png');
    for (let i = 0; i < 18; i++) {
      const ang = (Math.PI * 2 * i) / 18 + (Math.random() - 0.5) * 0.25;
      const dist = 42 + Math.random() * 88;
      let node: Sprite | Graphics;
      if (sparkleTex) {
        const sp = new Sprite(sparkleTex);
        sp.anchor.set(0.5);
        const dim = 14 + Math.random() * 14;
        sp.scale.set(dim / Math.max(sparkleTex.width, sparkleTex.height));
        node = sp;
      } else {
        const g = new Graphics();
        g.poly([0, -7, 5, 0, 0, 7, -5, 0]).fill(0xffe680);
        node = g;
      }
      node.x = fx;
      node.y = fy;
      this.sweepLayer.addChild(node);
      const dur = 0.55 + Math.random() * 0.35;
      gsap.to(node, {
        x: fx + Math.cos(ang) * dist,
        y: fy + Math.sin(ang) * dist - 24,
        rotation: (Math.random() - 0.5) * 3.5,
        alpha: 0,
        duration: dur,
        ease: 'power2.out',
        onComplete: () => {
          if (!node.destroyed) node.destroy();
        }
      });
    }

    // 4. 柔和双层金色光幕扫屏特效
    const sweep = new Container();
    const outerGlow = new Graphics();
    outerGlow.rect(0, 0, this.screenW, 136).fill({ color: 0xffe896, alpha: 0.35 });
    const innerCore = new Graphics();
    innerCore.rect(0, 34, this.screenW, 68).fill({ color: 0xfff8d6, alpha: 0.65 });
    sweep.addChild(outerGlow, innerCore);
    sweep.y = this.screenH;
    this.sweepLayer.addChild(sweep);
    gsap.to(sweep, {
      y: -140,
      alpha: 0,
      duration: 0.78,
      ease: 'power2.out',
      onComplete: () => {
        if (!sweep.destroyed) sweep.destroy();
      }
    });

    // 5. 庆祝悬浮横幅飘字
    const badgeText = `【${step.shortTitle}】已点亮！  +1,500 人气`;
    const bTxt = new Text({
      text: badgeText,
      style: { fontFamily: FONT_STACK, fontSize: 12, fontWeight: '900', fill: 0xffe8a8 }
    });
    bTxt.anchor.set(0.5);
    const pw = Math.min(this.screenW - 28, Math.max(180, bTxt.width + 32));
    const plaque = new Sprite(BoardSkinBaker.bakeRibbonPlaque(pw, 32));
    plaque.anchor.set(0.5);
    plaque.width = pw + 12;
    plaque.height = 42;
    if (bTxt.width > pw - 18) bTxt.scale.set((pw - 18) / bTxt.width);
    const floatBadge = new Container();
    floatBadge.addChild(plaque, bTxt);
    floatBadge.x = Math.min(Math.max(fx, pw / 2 + 12), this.screenW - pw / 2 - 12);
    floatBadge.y = Math.max(this.lastTopY + 130, fy - 48);
    floatBadge.scale.set(0.6);
    this.sweepLayer.addChild(floatBadge);
    gsap.to(floatBadge.scale, { x: 1, y: 1, duration: 0.24, ease: 'back.out(1.7)' });
    gsap.to(floatBadge, {
      y: floatBadge.y - 32,
      alpha: 0,
      delay: 1.35,
      duration: 0.45,
      ease: 'power2.out',
      onComplete: () => {
        if (!floatBadge.destroyed) floatBadge.destroy();
      }
    });

    this.callbacks.onConfetti(32);
    gameState.notify();
    this.callbacks.onRenovated();
    this.render();
  }

  private renderHudAndControls() {
    killTweensTree(this.uiLayer);
    this.uiLayer.removeChildren();
    this.sideBtnRects.clear();
    const s = gameState.state;

    // 1. 顶部悬浮四枚奶油香槟金胶囊 + 设置圆钮（与棋盘页共用 TopHudLayout，100% 像素对齐）
    const builtHud = buildTopHudBar({
      layer: this.uiLayer,
      screenW: this.screenW,
      safeTop: this.safeTop,
      state: s,
      textures: this.textures,
      skinCache: this.skinCache,
      handlers: {
        onTapLevel: () => {
          const left = 4 - (s.ordersCompleted % 4);
          this.callbacks.onToast(`店铺 Lv.${s.level} · 再交付 ${left} 单升级解锁新玩法`);
        },
        onTapEnergy: () => {
          this.openAdReward(
            '补充二奢店体力',
            '免费领取 +50 闪电体力，继续开箱寻宝！',
            () => {
              s.energy = Math.min(s.maxEnergy, s.energy + 50);
              sound.renovateMagic();
              gameState.notify();
              this.callbacks.onResourceGain?.('energy', '+50', this.screenW / 2, this.screenH / 2, 5);
              this.render();
              this.callbacks.onStateChanged();
            },
            'ui/ui_energy.png'
          );
        },
        onTapCash: () => {
          this.callbacks.onToast(`营业资金 ${formatCash(s.cash)} · 交付订单赚金币，用于招店员、开分店与购高定`);
        },
        onTapStars: () => {
          this.callbacks.onToast(`口碑星 ${s.stars} 颗 · 交付顾客订单或鉴真销毁假货获得，用于大堂翻新与解锁短剧`, true);
        },
        onTapGear: () => this.openModal('settings')
      }
    });
    this.hudNodes = builtHud.nodes;
    const topY = builtHud.layout.y;
    this.lastTopY = topY;

    // 2. 左上角鎏金店铺门牌与人气铭牌（0 Emoji！）
    const rawSign = s.shopSign || '林晚 · 香槟顶奢沙龙';
    const cleanSign = stripEmoji(s.level >= 5 && rawSign.includes('城中村') ? '林晚 · 香槟顶奢沙龙' : rawSign);
    const signTxt = new Text({
      text: cleanSign,
      style: { fontFamily: FONT_STACK, fontSize: 12, fontWeight: '900', fill: 0xffe8a8 }
    });
    const signW = Math.max(136, signTxt.width + 26);
    const signKey = `rib_${signW}_28`;
    let signTex = this.skinCache.get(signKey);
    if (!signTex) {
      signTex = BoardSkinBaker.bakeRibbonPlaque(signW, 28);
      this.skinCache.set(signKey, signTex);
    }
    const signCont = new Container();
    signCont.x = 12;
    signCont.y = topY + 41;
    const signBg = new Sprite(signTex);
    signBg.width = signW + 12;
    signBg.height = 40;
    signBg.x = -6;
    signBg.y = -6;
    signTxt.anchor.set(0.5);
    signTxt.x = signW / 2;
    signTxt.y = 14;
    signCont.addChild(signBg, signTxt);
    this.uiLayer.addChild(signCont);

    const staffSuffix = s.hiredStaff.length > 0 ? ` · ${s.hiredStaff.length}名店员驻店` : '';
    const fanLabel = `人气 ${s.fans.toLocaleString('en-US')}${staffSuffix}`;
    const fanPill = new Graphics();
    const fanTxt = new Text({
      text: fanLabel,
      style: { fontFamily: FONT_STACK, fontSize: 10, fontWeight: '800', fill: 0xfff5dc }
    });
    const fw = fanTxt.width + 18;
    const fanY = topY + 74;
    fanPill.roundRect(12, fanY, fw, 20, 10).fill({ color: 0x45220b, alpha: 0.78 }).stroke({ width: 1.2, color: 0xdba858 });
    fanTxt.x = 21;
    fanTxt.y = fanY + 4;
    this.uiLayer.addChild(fanPill, fanTxt);

    // 3. 右侧精简至最多 3 个高频运营入口（挂机收益、直播、剧集），释放背景与女主展示空间
    // 4 枚店铺经营模块（衣帽间、图鉴、店员、分店）收敛为底部横向 4 格入口条（对标 04_店铺主界面.jpg）
    const earlyLobby = s.tutorialStep === 'lobby_renovate_first' || s.tutorialStep === 'lobby_story_first';

    const makeFeatureEntry = (
      id: string,
      label: string,
      icon: string,
      opts?: { feature?: UnlockFeatureKey; badgeCount?: number; onTap?: () => void }
    ) => ({
      id,
      label,
      icon,
      feature: opts?.feature,
      badgeCount: opts?.badgeCount,
      onTap:
        opts?.onTap ||
        (() => {
          if (opts?.feature && !gameState.isFeatureUnlocked(opts.feature)) {
            sound.error();
            this.callbacks.onToast(FEATURE_UNLOCK_META[opts.feature].lockHint);
            return;
          }
          sound.uiClick();
          this.openModal(id as LobbyModalTab);
        })
    });

    const rightRailItems: ReturnType<typeof makeFeatureEntry>[] = [];
    if (gameState.isFeatureUnlocked('offline')) {
      rightRailItems.push(
        makeFeatureEntry('offline', s.offlineCash > 0 ? formatCash(s.offlineCash) : '挂机中', 'ui/ui_cash.png', {
          onTap: () => {
            sound.uiClick();
            if (s.offlineCash <= 0) {
              this.callbacks.onToast('分店正在持续创收中，稍后即可领取');
              return;
            }
            const amt = s.offlineCash;
            this.openAdReward(
              `离线收益 3 倍领取：+${formatCash(amt * 3)}`,
              '立即免费 3 倍领取沙龙离线营业额',
              () => {
                s.cash += amt * 3;
                s.offlineCash = 0;
                sound.cashRegister();
                this.callbacks.onResourceGain?.('cash', `+${formatCash(amt * 3)}`, this.screenW - 36, 158, 7);
                this.callbacks.onConfetti(24);
                gameState.notify();
                this.render();
                this.callbacks.onStateChanged();
              },
              'ui/ui_cash.png'
            );
          }
        })
      );
    }
    if (!earlyLobby || gameState.isFeatureUnlocked('story')) {
      rightRailItems.push(makeFeatureEntry('story', '剧集', 'ui/ui_star.png', { feature: 'story' }));
    }
    if (gameState.isFeatureUnlocked('online') || (!earlyLobby && s.storyIdx >= 4)) {
      rightRailItems.push(makeFeatureEntry('online', '直播', 'ui/ui_gem.png', { feature: 'online' }));
    }

    const dockX = this.screenW - 36;
    let dockY = topY + 75;
    const medKey = 'lobby_side_med_46';
    let medTex = this.skinCache.get(medKey);
    if (!medTex) {
      medTex = BoardSkinBaker.bakeAvatarMedallion(46, false);
      this.skinCache.set(medKey, medTex);
    }

    rightRailItems.forEach((item) => {
      const unlocked = !item.feature || gameState.isFeatureUnlocked(item.feature);
      const btn = new Container();
      btn.label = `qa:lobbySideBtn:${item.id}`;
      btn.x = dockX;
      btn.y = dockY;

      const bg = new Sprite(medTex!);
      bg.anchor.set(0.5);
      bg.width = 54;
      bg.height = 54;
      btn.addChild(bg);

      const ico = this.makeSprite(item.icon, 36);
      if (!unlocked) ico.alpha = 0.55;
      btn.addChild(ico);

      if (!unlocked) {
        const lk = this.makeSprite('ui/board_padlock.png', 18);
        lk.x = 14;
        lk.y = -14;
        btn.addChild(lk);
      }

      const lblTxt = new Text({
        text: item.label,
        style: { fontFamily: FONT_STACK, fontSize: 10, fontWeight: '900', fill: 0xfff3c9 }
      });
      lblTxt.anchor.set(0.5);
      const lw = Math.max(42, lblTxt.width + 14);
      const pill = new Graphics();
      pill.roundRect(-lw / 2, 16, lw, 17, 8.5).fill(0x4a260c).stroke({ width: 1.4, color: 0xf3c56b });
      lblTxt.y = 24.5;
      btn.addChild(pill, lblTxt);

      attachPressFeedback(btn, {
        scaleDown: 0.9,
        onTap: item.onTap
      });
      this.uiLayer.addChild(btn);

      this.sideBtnRects.set(item.id, { x: dockX - 27, y: dockY - 27, w: 54, h: 62 });
      dockY += 70;
    });

    // 4. 底部双前景主交互栏 + 上方 4 格水平高定功能条（衣帽间、图鉴、店员、分店）
    const botY = this.screenH - 74 - this.safeBottom;
    const margin = 12;
    const barGap = 10;
    const totalBarW = this.screenW - margin * 2;

    const bottomTileItems: ReturnType<typeof makeFeatureEntry>[] = [
      makeFeatureEntry('codex', '图鉴', 'items/bag_04.png', {
        badgeCount: gameState.getUnclaimedCodexCount(),
        onTap: () => {
          sound.uiClick();
          this.codexState = {
            chain: 'bag',
            selectedLv: Math.max(1, gameState.getHighestOwnedLv('bag'))
          };
          this.openModal('codex');
        }
      })
    ];
    if (!earlyLobby || gameState.isFeatureUnlocked('staff')) {
      bottomTileItems.push(
        makeFeatureEntry('staff', '店员', 'chars/char_guyan.png', {
          feature: 'staff',
          badgeCount: gameState.isFeatureUnlocked('staff') ? gameState.getStaffNotificationCount() : 0
        })
      );
    }
    if (gameState.isFeatureUnlocked('wardrobe') || (!earlyLobby && s.storyIdx >= 2)) {
      bottomTileItems.push(
        makeFeatureEntry('wardrobe', '衣帽间', getOutfitMeta(s.bossOutfit).icon, {
          feature: 'wardrobe'
        })
      );
    }
    if (gameState.isFeatureUnlocked('branch') || (!earlyLobby && s.storyIdx >= 7)) {
      bottomTileItems.push(makeFeatureEntry('branch', '分店', 'ui/ui_home_shop.png', { feature: 'branch' }));
    }

    const tileGap = 8;
    const tileCount = bottomTileItems.length;
    const tileW = Math.min(88, Math.floor((totalBarW - tileGap * Math.max(0, tileCount - 1)) / Math.max(1, tileCount)));
    const tileH = 54;
    const stripTotalW = tileCount * tileW + Math.max(0, tileCount - 1) * tileGap;
    const stripStartX = (this.screenW - stripTotalW) / 2;
    const stripCenterY = botY - tileH / 2 - 8;

    bottomTileItems.forEach((item, idx) => {
      const unlocked = !item.feature || gameState.isFeatureUnlocked(item.feature);
      const cx = stripStartX + idx * (tileW + tileGap) + tileW / 2;
      const tileBtn = new Container();
      tileBtn.label = `qa:lobbySideBtn:${item.id}`;
      tileBtn.x = cx;
      tileBtn.y = stripCenterY;

      const cKey = `lobby_bot_tile_${tileW}_${tileH}`;
      let cTex = this.skinCache.get(cKey);
      if (!cTex) {
        cTex = BoardSkinBaker.bakeDockPanel(tileW, tileH, 14);
        this.skinCache.set(cKey, cTex);
      }
      const bg = new Sprite(cTex);
      bg.anchor.set(0.5);
      bg.width = tileW + 10;
      bg.height = tileH + 10;
      tileBtn.addChild(bg);

      const ico = this.makeSprite(item.icon, 28);
      ico.y = -8;
      if (!unlocked) ico.alpha = 0.52;
      tileBtn.addChild(ico);

      if (!unlocked) {
        const lk = this.makeSprite('ui/board_padlock.png', 16);
        lk.x = tileW / 2 - 12;
        lk.y = -tileH / 2 + 12;
        tileBtn.addChild(lk);
      } else if (item.badgeCount && item.badgeCount > 0) {
        const dot = new Graphics();
        dot.circle(tileW / 2 - 12, -tileH / 2 + 11, 7.5).fill(0xe03131).stroke({ width: 1.4, color: 0xfff8eb });
        const bTxt = new Text({
          text: item.badgeCount > 9 ? '9+' : String(item.badgeCount),
          style: { fontFamily: FONT_STACK, fontSize: 8.5, fontWeight: '900', fill: 0xffffff }
        });
        bTxt.anchor.set(0.5);
        bTxt.x = tileW / 2 - 12;
        bTxt.y = -tileH / 2 + 11;
        tileBtn.addChild(dot, bTxt);
      }

      const lblTxt = new Text({
        text: item.label,
        style: { fontFamily: FONT_STACK, fontSize: 10, fontWeight: '900', fill: 0x54290b }
      });
      lblTxt.anchor.set(0.5);
      lblTxt.y = 14;
      tileBtn.addChild(lblTxt);

      attachPressFeedback(tileBtn, {
        scaleDown: 0.92,
        onTap: item.onTap
      });
      this.uiLayer.addChild(tileBtn);
      this.sideBtnRects.set(item.id, { x: cx - tileW / 2, y: stripCenterY - tileH / 2, w: tileW, h: tileH });
    });

    const questW = Math.round(totalBarW * 0.56);
    const startW = totalBarW - questW - barGap;
    const barH = 62;

    // 4.1 左侧短剧推进铭牌（pivot 置中心以获得居中按压弹性）
    const questCont = new Container();
    questCont.x = margin + questW / 2;
    questCont.y = botY + barH / 2;
    questCont.pivot.set(questW / 2, barH / 2);

    const qKey = `lobby_quest_${questW}_${barH}`;
    let qTex = this.skinCache.get(qKey);
    if (!qTex) {
      qTex = BoardSkinBaker.bakeDockPanel(questW, barH, 19);
      this.skinCache.set(qKey, qTex);
    }
    const qBg = new Sprite(qTex);
    qBg.width = questW + 14;
    qBg.height = barH + 14;
    qBg.x = -7;
    qBg.y = -7;
    questCont.addChild(qBg);

    const storyUnlocked = gameState.isFeatureUnlocked('story');
    const nextAct = STORY_CHAPTERS[s.storyIdx];

    const starSlot = new Container();
    starSlot.x = 28;
    starSlot.y = barH / 2;
    const stSp = this.makeSprite('ui/ui_star.png', 34);
    stSp.y = -4;
    starSlot.addChild(stSp);
    const stCostTxt = new Text({
      text: !nextAct ? '通关' : nextAct.costStars === 0 ? '免费' : `×${nextAct.costStars}`,
      style: {
        fontFamily: FONT_STACK,
        fontSize: 10.5,
        fontWeight: '900',
        fill: 0x5c2d0c,
        stroke: { color: 0xfff8e6, width: 2.5 }
      }
    });
    stCostTxt.anchor.set(0.5);
    stCostTxt.y = 14;
    starSlot.addChild(stCostTxt);
    questCont.addChild(starSlot);

    const codeStr = !nextAct
      ? '5章全线完结'
      : nextAct.actCode
        ? `${nextAct.actCode} · ${stripEmoji(nextAct.chapter)}`
        : stripEmoji(nextAct.chapter);
    const titleStr = !nextAct ? '点此重温经典剧集' : stripEmoji(nextAct.title);
    const maxQuestTxtW = Math.max(64, questW - 112);

    const cTxt = new Text({
      text: codeStr,
      style: { fontFamily: FONT_STACK, fontSize: 9.5, fontWeight: '800', fill: 0x996533 }
    });
    if (cTxt.width > maxQuestTxtW) cTxt.scale.set(maxQuestTxtW / cTxt.width);
    cTxt.x = 50;
    cTxt.y = 14;
    questCont.addChild(cTxt);

    const tTxt = new Text({
      text: titleStr,
      style: { fontFamily: FONT_STACK, fontSize: 11.5, fontWeight: '900', fill: 0x4e260b }
    });
    if (tTxt.width > maxQuestTxtW) tTxt.scale.set(maxQuestTxtW / tTxt.width);
    tTxt.x = 50;
    tTxt.y = 32;
    questCont.addChild(tTxt);

    const canPlayStory = storyUnlocked && nextAct && s.stars >= nextAct.costStars;
    const chipKey = `qchip_${canPlayStory ? 'g' : 'm'}`;
    let chipTex = this.skinCache.get(chipKey);
    if (!chipTex) {
      chipTex = BoardSkinBaker.bakeJuicyButton(44, 26, canPlayStory ? 'green' : 'muted');
      this.skinCache.set(chipKey, chipTex);
    }
    const chipSp = new Sprite(chipTex);
    chipSp.anchor.set(0.5);
    chipSp.width = 52;
    chipSp.height = 34;
    chipSp.x = questW - 28;
    chipSp.y = barH / 2;
    questCont.addChild(chipSp);

    const chipLbl = new Text({
      text: !storyUnlocked ? '待开' : !nextAct ? '回顾' : canPlayStory ? '开演' : `差${nextAct.costStars - s.stars}星`,
      style: { fontFamily: FONT_STACK, fontSize: 10.5, fontWeight: '900', fill: 0xffffff }
    });
    chipLbl.anchor.set(0.5);
    chipLbl.x = questW - 28;
    chipLbl.y = barH / 2 - 1;
    questCont.addChild(chipLbl);

    attachPressFeedback(questCont, {
      scaleDown: 0.95,
      onTap: () => {
        if (!storyUnlocked) {
          sound.error();
          shakeNode(questCont, 4);
          this.callbacks.onToast(FEATURE_UNLOCK_META.story.lockHint);
          return;
        }
        if (!nextAct) {
          sound.uiClick();
          this.openModal('story');
          return;
        }
        if (s.stars < nextAct.costStars) {
          sound.error();
          shakeNode(questCont, 4);
          this.callbacks.onToast(`还差 ${nextAct.costStars - s.stars} 颗星，点击右侧【开始营业】交付订单即可获得`);
          return;
        }
        sound.uiClick();
        this.callbacks.onPlayStoryAct(s.storyIdx, false);
      }
    });
    this.uiLayer.addChild(questCont);
    this.storyPillRect = { x: margin, y: botY, w: questW, h: barH };

    // 4.2 右侧《04_店铺主界面》同款翡翠果冻鎏金大按钮【开始营业】（呼吸放在内层 visualWrap，外层接按压回弹）
    const startX = margin + questW + barGap;
    const startCont = new Container();
    startCont.x = startX + startW / 2;
    startCont.y = botY + barH / 2;

    const startVisual = new Container();

    const ctaKey = `hero_cta_${startW}_${barH}`;
    let ctaTex = this.skinCache.get(ctaKey);
    if (!ctaTex) {
      ctaTex = BoardSkinBaker.bakeHeroGreenCta(startW, barH);
      this.skinCache.set(ctaKey, ctaTex);
    }
    const ctaBg = new Sprite(ctaTex);
    ctaBg.anchor.set(0.5);
    ctaBg.width = startW + 20;
    ctaBg.height = barH + 20;
    startVisual.addChild(ctaBg);

    const chestGlow = this.skinCache.get('golden_bloom');
    if (chestGlow) {
      const cGlow = new Sprite(chestGlow);
      cGlow.anchor.set(0.5);
      cGlow.width = 48;
      cGlow.height = 48;
      cGlow.x = -startW / 2 + 30;
      cGlow.alpha = 0.72;
      startVisual.addChild(cGlow);
    }

    const chestIco = this.makeSprite('ui/gen_energy_chest.png', 38);
    chestIco.x = -startW / 2 + 30;
    startVisual.addChild(chestIco);

    const goMainTxt = new Text({
      text: '开始营业',
      style: {
        fontFamily: FONT_STACK,
        fontSize: 16,
        fontWeight: '900',
        fill: 0xffffff,
        stroke: { color: 0x0b5720, width: 3.5 }
      }
    });
    goMainTxt.anchor.set(0, 0.5);
    goMainTxt.x = -startW / 2 + 53;
    goMainTxt.y = -7;
    startVisual.addChild(goMainTxt);

    const goSubTxt = new Text({
      text: '合成顶奢赚星',
      style: {
        fontFamily: FONT_STACK,
        fontSize: 10,
        fontWeight: '800',
        fill: 0xf0fff2,
        stroke: { color: 0x0b5720, width: 2.2 }
      }
    });
    goSubTxt.anchor.set(0, 0.5);
    goSubTxt.x = -startW / 2 + 54;
    goSubTxt.y = 11;
    startVisual.addChild(goSubTxt);

    const glint = this.makeSprite('items/star_sparkle_3d.png', 15);
    glint.x = startW / 2 - 16;
    glint.y = -14;
    startVisual.addChild(glint);

    gsap.to(startVisual.scale, { x: 1.03, y: 1.03, duration: 0.9, yoyo: true, repeat: -1, ease: 'sine.inOut' });
    startCont.addChild(startVisual);

    attachPressFeedback(startCont, {
      scaleDown: 0.93,
      onTap: () => {
        sound.uiClick();
        this.callbacks.onGoBoard();
      }
    });
    this.uiLayer.addChild(startCont);
    this.goBoardBtnRect = { x: startX, y: botY, w: startW, h: barH };
  }

  // ==================== 纯 PixiJS 厚涂系统弹窗群（彻底清零 HTML 模态框！） ====================
  private renderModal(animateIn: boolean) {
    this.modalDialogNode = null;
    this.modalMaskNode = null;
    this.liveTimerTextObj = undefined;
    safeClearChildren(this.modalLayer);
    if (!this.activeModal) return;

    const mask = new Graphics();
    mask.rect(0, 0, this.screenW, this.screenH).fill({ color: 0x1b0c03, alpha: 0.64 });
    mask.eventMode = 'static';
    mask.on('pointertap', () => {
      if (this.activeModal === 'live') return;
      sound.uiClick();
      this.closeModal(true);
    });
    this.modalLayer.addChild(mask);
    this.modalMaskNode = mask;

    if (this.activeModal === 'live') {
      this.buildLivestreamStage();
      return;
    }

    const maxAvailH = Math.max(250, this.screenH - this.safeTop - this.safeBottom - 36);
    const cardW = this.activeModal === 'codex' ? Math.min(358, this.screenW - 24) : Math.min(386, this.screenW - 24);
    const cardH =
      this.activeModal === 'ad'
        ? Math.min(250, maxAvailH)
        : this.activeModal === 'settings'
          ? Math.min(448, maxAvailH)
          : this.activeModal === 'wardrobe'
            ? Math.min(606, maxAvailH)
            : this.activeModal === 'codex'
              ? Math.min(520, maxAvailH - 24)
              : this.activeModal === 'staff'
                ? Math.min(540, maxAvailH)
                : Math.min(496, maxAvailH);

    const dialog = new Container();
    dialog.x = this.screenW / 2;
    dialog.y = this.safeTop + (this.screenH - this.safeTop - this.safeBottom) / 2;
    dialog.eventMode = 'static';
    this.modalDialogNode = dialog;

    const bgTex = BoardSkinBaker.bakePopupModal(cardW, cardH);
    const bg = new Sprite(bgTex);
    bg.anchor.set(0.5);
    bg.width = cardW + 14;
    bg.height = cardH + 14;
    dialog.addChild(bg);

    // 统一 3D 浮雕关闭按钮
    const closeBtn = createCloseButton({
      skinCache: this.skinCache,
      labelId: 'qa:lobbyModalClose',
      onTap: () => {
        sound.uiClick();
        this.closeModal(true);
      }
    });
    closeBtn.x = cardW / 2 - 22;
    closeBtn.y = -cardH / 2 + 24;
    dialog.addChild(closeBtn);

    if (this.activeModal === 'story') this.populateStoryModal(dialog, cardW, cardH);
    else if (this.activeModal === 'staff') this.populateStaffModal(dialog, cardW, cardH);
    else if (this.activeModal === 'branch') this.populateBranchModal(dialog, cardW, cardH);
    else if (this.activeModal === 'online') this.populateOnlineModal(dialog, cardW, cardH);
    else if (this.activeModal === 'settings') this.populateSettingsModal(dialog, cardW, cardH);
    else if (this.activeModal === 'ad') this.populateAdModal(dialog, cardW, cardH);
    else if (this.activeModal === 'wardrobe') this.populateWardrobeModal(dialog, cardW, cardH);
    else if (this.activeModal === 'codex') {
      populateCodexDialog({
        dialog,
        w: cardW,
        h: cardH,
        state: this.codexState,
        textures: this.textures,
        skinCache: this.skinCache,
        onStateChange: (next) => {
          this.codexState = next;
          this.renderModal(false);
        },
        onClaimReward: (_chain, _lv, energy) => {
          this.callbacks.onResourceGain?.('energy', `+${energy}`, this.screenW / 2, this.screenH * 0.62, 4);
          this.render();
          this.callbacks.onStateChanged();
        },
        onClaimAllRewards: (count, totalEnergy) => {
          this.callbacks.onResourceGain?.('energy', `+${totalEnergy}`, this.screenW / 2, this.screenH * 0.62, 5);
          this.callbacks.onToast(`一键领取 ${count} 项图鉴奖励，获得 +${totalEnergy} 体力！`, true);
          this.render();
          this.callbacks.onStateChanged();
        },
        onMissingTextures: (missingKeys) => {
          ensureTexturesLoaded(this.textures, missingKeys, () => {
            if (this.activeModal === 'codex') {
              this.renderModal(false);
            }
          });
        }
      });
    }

    this.modalLayer.addChild(dialog);
    if (animateIn) {
      animatePopupOpen(dialog, mask);
    }
  }

  private addModalTitle(dialog: Container, cardH: number, text: string) {
    const t = new Text({
      text,
      style: { fontFamily: FONT_STACK, fontSize: 17, fontWeight: '900', fill: 0x54290b }
    });
    t.anchor.set(0.5);
    t.y = -cardH / 2 + 26;
    dialog.addChild(t);
  }

  private makeActionBtn(
    w: number,
    h: number,
    label: string,
    tone: JuicyTone,
    onTap?: () => void,
    allowTapWhenMuted = false,
    extra?: { iconKey?: string; iconSize?: number; iconAlpha?: number }
  ): Container {
    return createJuicyButton({
      w,
      h,
      label,
      tone,
      skinCache: this.skinCache,
      textures: this.textures,
      iconKey: extra?.iconKey,
      iconSize: extra?.iconSize,
      iconAlpha: extra?.iconAlpha,
      onTap: onTap ? () => onTap() : undefined,
      allowTapWhenMuted,
      minHitSize: Math.min(w, h) < 44 ? 44 : undefined
    });
  }

  private populateWardrobeModal(dialog: Container, w: number, h: number) {
    this.addModalTitle(dialog, h, '高定衣帽间');
    const s = gameState.state;
    const previewOutfit = getOutfitMeta(this.previewOutfitId || s.bossOutfit);
    this.previewOutfitId = previewOutfit.id;

    const ownedCount = OUTFIT_LIST.filter((o) => gameState.isOutfitOwned(o.id)).length;
    const subY = -h / 2 + 52;

    // 副标题栏：当前资金与衣帽间收藏进度
    const cashPill = new Container();
    cashPill.x = -w / 2 + 16;
    cashPill.y = subY;
    const cashTxt = new Text({
      text: `资金 ${formatCash(s.cash)}`,
      style: { fontFamily: FONT_STACK, fontSize: 11, fontWeight: '900', fill: 0x54290b }
    });
    const cashBgW = Math.max(92, cashTxt.width + 32);
    const cashBg = new Graphics();
    cashBg.roundRect(0, -11, cashBgW, 22, 11).fill(0xfff4d9).stroke({ width: 1.5, color: 0xe3b15c });
    const coinIco = this.makeSprite('ui/ui_coin_single.png', 16);
    coinIco.x = 12;
    coinIco.y = 0;
    cashTxt.x = 24;
    cashTxt.y = -6.5;
    cashPill.addChild(cashBg, coinIco, cashTxt);
    dialog.addChild(cashPill);

    const colTxt = new Text({
      text: `已收藏 ${ownedCount}/${OUTFIT_LIST.length}`,
      style: { fontFamily: FONT_STACK, fontSize: 11, fontWeight: '900', fill: 0x7c4c1f }
    });
    colTxt.anchor.set(1, 0.5);
    colTxt.x = w / 2 - 18;
    colTxt.y = subY;
    dialog.addChild(colTxt);

    // 上半区：大女主高定试穿橱窗
    const previewW = w - 30;
    const previewH = h < 580 ? Math.round(h * 0.37) : Math.round(h * 0.40);
    const previewY = -h / 2 + 70 + previewH / 2;

    const showcase = new Container();
    showcase.y = previewY;
    const scBgKey = `wardrobe_sc_${previewW}_${previewH}`;
    let scBgTex = this.skinCache.get(scBgKey);
    if (!scBgTex) {
      scBgTex = BoardSkinBaker.bakeListCard(previewW, previewH, true);
      this.skinCache.set(scBgKey, scBgTex);
    }
    const scBg = new Sprite(scBgTex);
    scBg.anchor.set(0.5);
    scBg.width = previewW + 10;
    scBg.height = previewH + 10;
    showcase.addChild(scBg);

    // 左侧立绘展示区（带圆角裁剪遮罩与金色聚光）
    const stageW = Math.round(previewW * 0.44);
    const stageH = previewH - 12;
    const stageX = -previewW / 2 + stageW / 2 + 6;

    const stageMask = new Graphics();
    stageMask.roundRect(stageX - stageW / 2, -stageH / 2, stageW, stageH, 12).fill(0xffffff);
    showcase.addChild(stageMask);

    const stagePanel = new Graphics();
    stagePanel
      .roundRect(stageX - stageW / 2, -stageH / 2, stageW, stageH, 12)
      .fill({ color: 0xffeccf, alpha: 0.72 })
      .stroke({ width: 1.4, color: 0xe7bb6d });
    showcase.addChild(stagePanel);

    const bloomTex = this.skinCache.get('golden_bloom');
    if (bloomTex) {
      const aura = new Sprite(bloomTex);
      aura.anchor.set(0.5);
      aura.width = stageW * 1.15;
      aura.height = stageH * 1.1;
      aura.x = stageX;
      aura.y = 0;
      aura.alpha = 0.65;
      aura.mask = stageMask;
      showcase.addChild(aura);
    }

    const previewTex = this.textures.get(previewOutfit.asset) || this.textures.get('chars/heroine_suit.png');
    if (previewTex) {
      const pSp = new Sprite(previewTex);
      pSp.anchor.set(0.5, 1.0);
      const sc = Math.min((stageW * 1.08) / previewTex.width, (stageH * 0.96) / previewTex.height);
      pSp.scale.set(sc);
      pSp.x = stageX;
      pSp.y = stageH / 2;
      pSp.mask = stageMask;
      showcase.addChild(pSp);
      gsap.fromTo(pSp, { alpha: 0.55, y: stageH / 2 + 8 }, { alpha: 1, y: stageH / 2, duration: 0.18, ease: 'power2.out' });
    }

    const isEquipped = s.bossOutfit === previewOutfit.id;
    const isOwned = gameState.isOutfitOwned(previewOutfit.id);
    const badgeLabel = isEquipped ? '穿着中' : isOwned ? '已拥有' : '试穿预览';
    const badgeColor = isEquipped ? 0x1e8f3a : isOwned ? 0xc77d16 : 0x6b2f45;
    const badgeTxt = new Text({
      text: badgeLabel,
      style: { fontFamily: FONT_STACK, fontSize: 9.5, fontWeight: '900', fill: 0xffffff }
    });
    const badgeW = badgeTxt.width + 14;
    const badgePill = new Graphics();
    badgePill
      .roundRect(stageX - stageW / 2 + 6, -stageH / 2 + 6, badgeW, 18, 9)
      .fill(badgeColor)
      .stroke({ width: 1, color: 0xfff3d4 });
    badgeTxt.x = stageX - stageW / 2 + 13;
    badgeTxt.y = -stageH / 2 + 9;
    showcase.addChild(badgePill, badgeTxt);

    // 右侧详情与购买/换装操作区
    const infoX = -previewW / 2 + stageW + 18;
    const infoW = previewW - stageW - 28;
    const topInfoY = -previewH / 2 + 14;

    const tagTxt = new Text({
      text: `${previewOutfit.rarity} · ${previewOutfit.tag}`,
      style: { fontFamily: FONT_STACK, fontSize: 10, fontWeight: '900', fill: 0x7a3e0d }
    });
    const tagPillW = tagTxt.width + 14;
    const tagPill = new Graphics();
    tagPill.roundRect(infoX, topInfoY, tagPillW, 19, 9.5).fill(0xfbe0a4).stroke({ width: 1, color: 0xdfa245 });
    tagTxt.x = infoX + 7;
    tagTxt.y = topInfoY + 3.5;
    showcase.addChild(tagPill, tagTxt);

    const nameTxt = new Text({
      text: previewOutfit.name,
      style: { fontFamily: FONT_STACK, fontSize: 15, fontWeight: '900', fill: 0x4e260b }
    });
    nameTxt.x = infoX;
    nameTxt.y = topInfoY + 25;
    if (nameTxt.width > infoW) nameTxt.scale.set(infoW / nameTxt.width);
    showcase.addChild(nameTxt);

    const descTxt = new Text({
      text: formatCjkWrap(previewOutfit.desc, 13.5),
      style: {
        fontFamily: FONT_STACK,
        fontSize: 10.5,
        fontWeight: '700',
        fill: 0x82532b,
        lineHeight: 15
      }
    });
    descTxt.x = infoX;
    descTxt.y = topInfoY + 49;
    showcase.addChild(descTxt);

    const bonusParts: string[] = [];
    if (previewOutfit.orderBonus) bonusParts.push(`订单溢价 +${Math.round(previewOutfit.orderBonus * 100)}%`);
    if (previewOutfit.fanBonus) bonusParts.push(`涨粉 +${Math.round(previewOutfit.fanBonus * 100)}%`);
    const bonusStr = bonusParts.length > 0 ? `穿搭赋能：${bonusParts.join(' · ')}` : '经典免费起步穿搭';
    const statusStr = isEquipped
      ? `${bonusStr} · 穿着中`
      : isOwned
        ? `${bonusStr} · 已收录`
        : `${bonusStr} · 需 ${formatCash(previewOutfit.cost)}`;
    const statusTxt = new Text({
      text: statusStr,
      style: {
        fontFamily: FONT_STACK,
        fontSize: 10,
        fontWeight: '800',
        fill: isOwned ? 0x227834 : 0xa15118,
        wordWrap: true,
        breakWords: true,
        wordWrapWidth: infoW
      }
    });
    statusTxt.x = infoX;
    statusTxt.y = previewH / 2 - 68;
    showcase.addChild(statusTxt);

    const ctaW = Math.min(168, infoW);
    const ctaH = 36;
    let ctaLabel = '当前穿着中';
    let ctaTone: 'green' | 'gold' | 'muted' = 'muted';
    let ctaTap: (() => void) | undefined;
    let allowMutedTap = false;

    if (isEquipped) {
      ctaLabel = '当前穿着中';
      ctaTone = 'muted';
    } else if (isOwned) {
      ctaLabel = '立即换上';
      ctaTone = 'green';
      ctaTap = () => {
        gameState.equipOutfit(previewOutfit.id);
        sound.renovateMagic();
        this.bossSpeech = previewOutfit.equipQuote;
        this.callbacks.onConfetti(22);
        this.callbacks.onToast(`已换上【${previewOutfit.name}】`, true);
        this.render();
        this.callbacks.onStateChanged();
      };
    } else if (s.cash >= previewOutfit.cost) {
      ctaLabel = `购买 ${formatCash(previewOutfit.cost)}`;
      ctaTone = 'gold';
      ctaTap = () => {
        const res = gameState.buyOutfit(previewOutfit.id);
        if (!res.ok) return;
        sound.cashRegister();
        this.callbacks.onResourceSpend?.('cash', `-${formatCash(previewOutfit.cost)}`, this.screenW / 2, this.screenH * 0.42, 5);
        this.bossSpeech = previewOutfit.equipQuote;
        this.callbacks.onConfetti(36);
        this.callbacks.onToast(`购入高定【${previewOutfit.name}】并已换装！`, true);
        this.render();
        this.callbacks.onStateChanged();
      };
    } else {
      ctaLabel = `购买 ${formatCash(previewOutfit.cost)}`;
      ctaTone = 'muted';
      allowMutedTap = true;
      ctaTap = () => {
        sound.error();
        this.callbacks.onToast(
          `还差 ${formatCash(previewOutfit.cost - s.cash)} 金币，去棋盘交付订单赚取资金吧`
        );
      };
    }

    const ctaBtn = this.makeActionBtn(ctaW, ctaH, ctaLabel, ctaTone, ctaTap, allowMutedTap);
    ctaBtn.label = 'qa:wardrobeCta';
    ctaBtn.x = infoX + ctaW / 2;
    ctaBtn.y = previewH / 2 - 26;
    showcase.addChild(ctaBtn);
    dialog.addChild(showcase);

    // 下半区：4×2 全部高定服装选择网格（第 2 行居中展示，完整露出全部 7 套造型）
    const gridTopY = previewY + previewH / 2 + 10;
    const gridBottomY = h / 2 - 14;
    const gridAvailH = Math.max(152, gridBottomY - gridTopY);
    const cols = 4;
    const rows = 2;
    const colGap = 7;
    const rowGap = 8;
    const tileW = Math.floor((previewW - colGap * (cols - 1)) / cols);
    const tileH = Math.floor((gridAvailH - rowGap * (rows - 1)) / rows);

    const items = OUTFIT_LIST;
    items.forEach((o, idx) => {
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      const itemsInRow = r === 1 ? Math.max(1, items.length - cols) : cols;
      const rowTotalW = itemsInRow * tileW + (itemsInRow - 1) * colGap;
      const rowStartX = -rowTotalW / 2 + tileW / 2;
      const tx = rowStartX + c * (tileW + colGap);
      const ty = gridTopY + tileH / 2 + r * (tileH + rowGap);

      const selected = o.id === previewOutfit.id;
      const equipped = o.id === s.bossOutfit;
      const owned = gameState.isOutfitOwned(o.id);

      const tile = new Container();
      tile.label = `qa:wardrobeTile:${idx}`;
      tile.x = tx;
      tile.y = ty;

      const tKey = `wardrobe_tile_${tileW}_${tileH}_${selected ? 'sel' : 'nor'}`;
      let tTex = this.skinCache.get(tKey);
      if (!tTex) {
        tTex = BoardSkinBaker.bakeListCard(tileW, tileH, selected);
        this.skinCache.set(tKey, tTex);
      }
      const tBg = new Sprite(tTex);
      tBg.anchor.set(0.5);
      tBg.width = tileW + 8;
      tBg.height = tileH + 8;
      tile.addChild(tBg);

      if (selected) {
        const ring = new Graphics();
        ring.roundRect(-tileW / 2 + 1, -tileH / 2 + 1, tileW - 2, tileH - 2, 12).stroke({
          width: 2.4,
          color: 0xf4a922
        });
        tile.addChild(ring);
      }

      const thumbMask = new Graphics();
      thumbMask.roundRect(-tileW / 2 + 4, -tileH / 2 + 4, tileW - 8, tileH - 28, 9).fill(0xffffff);
      tile.addChild(thumbMask);

      const oTex = this.textures.get(o.asset) || this.textures.get('chars/heroine_suit.png');
      if (oTex) {
        const thSp = new Sprite(oTex);
        thSp.anchor.set(0.5, 0.14);
        const sc = Math.max((tileW - 4) / oTex.width, ((tileH - 20) * 1.42) / oTex.height);
        thSp.scale.set(sc);
        thSp.x = 0;
        thSp.y = -tileH / 2 + 6;
        thSp.alpha = owned ? 1 : 0.78;
        thSp.mask = thumbMask;
        tile.addChild(thSp);
      }

      if (equipped) {
        const eqTxt = new Text({
          text: '穿着',
          style: { fontFamily: FONT_STACK, fontSize: 8.5, fontWeight: '900', fill: 0xffffff }
        });
        const eqPill = new Graphics();
        eqPill.roundRect(-tileW / 2 + 6, -tileH / 2 + 6, eqTxt.width + 10, 15, 7.5).fill(0x1f993d);
        eqTxt.x = -tileW / 2 + 11;
        eqTxt.y = -tileH / 2 + 8;
        tile.addChild(eqPill, eqTxt);
      }

      if (!owned) {
        const lockSp = this.makeSprite('ui/board_padlock.png', 16);
        lockSp.x = tileW / 2 - 14;
        lockSp.y = -tileH / 2 + 14;
        tile.addChild(lockSp);
      }

      // 底部名称/价格条
      const stripH = 22;
      const strip = new Graphics();
      strip
        .roundRect(-tileW / 2 + 4, tileH / 2 - stripH - 3, tileW - 8, stripH, 7)
        .fill(owned ? 0x5c2f10 : 0x3b1d09);
      tile.addChild(strip);

      if (owned) {
        const lbl = new Text({
          text: o.shortName,
          style: { fontFamily: FONT_STACK, fontSize: 10.5, fontWeight: '900', fill: 0xfff5db }
        });
        lbl.anchor.set(0.5);
        lbl.y = tileH / 2 - stripH / 2 - 3;
        tile.addChild(lbl);
      } else {
        const priceTxt = new Text({
          text: formatCash(o.cost),
          style: { fontFamily: FONT_STACK, fontSize: 10.5, fontWeight: '900', fill: 0xffe082 }
        });
        priceTxt.anchor.set(0, 0.5);
        const totalW = 14 + 3 + priceTxt.width;
        const cIco = this.makeSprite('ui/ui_coin_single.png', 14);
        cIco.x = -totalW / 2 + 7;
        cIco.y = tileH / 2 - stripH / 2 - 3;
        priceTxt.x = -totalW / 2 + 17;
        priceTxt.y = tileH / 2 - stripH / 2 - 3;
        tile.addChild(cIco, priceTxt);
      }

      attachPressFeedback(tile, {
        scaleDown: 0.94,
        onTap: () => {
          sound.uiClick();
          this.previewOutfitId = o.id;
          this.renderModal(false);
        }
      });
      dialog.addChild(tile);
    });
  }

  private populateStoryModal(dialog: Container, w: number, h: number) {
    this.addModalTitle(dialog, h, '大女主逆袭短剧目录');
    const s = gameState.state;
    const perPage = 4;
    const totalPages = Math.max(1, Math.ceil(STORY_CHAPTERS.length / perPage));
    this.storyPage = Math.min(totalPages - 1, Math.max(0, this.storyPage));
    const slice = STORY_CHAPTERS.slice(this.storyPage * perPage, (this.storyPage + 1) * perPage);

    const rowW = w - 34;
    const rowH = 82;
    slice.forEach((ch, idx) => {
      const realIdx = this.storyPage * perPage + idx;
      const done = realIdx < s.storyIdx;
      const isCur = realIdx === s.storyIdx;
      const canPlay = isCur && s.stars >= ch.costStars;

      const row = new Container();
      row.y = -h / 2 + 94 + idx * (rowH + 10);
      const rBg = new Sprite(BoardSkinBaker.bakeListCard(rowW, rowH, isCur));
      rBg.anchor.set(0.5);
      rBg.width = rowW + 10;
      rBg.height = rowH + 10;
      row.addChild(rBg);

      const st = this.makeSprite('ui/ui_star.png', 36);
      st.x = -rowW / 2 + 30;
      row.addChild(st);

      const head = new Text({
        text: `${ch.actCode ? ch.actCode + ' · ' : ''}${stripEmoji(ch.title)}`,
        style: { fontFamily: FONT_STACK, fontSize: 13, fontWeight: '900', fill: 0x4e260b }
      });
      head.x = -rowW / 2 + 56;
      head.y = -20;
      if (head.width > rowW - 148) head.scale.set((rowW - 148) / head.width);
      row.addChild(head);

      const desc = new Text({
        text: done ? '已解锁通关 · 支持免费重温' : `${stripEmoji(ch.chapter)} · 需 ${ch.costStars} 星`,
        style: { fontFamily: FONT_STACK, fontSize: 10.5, fontWeight: '700', fill: 0x8a5d32 }
      });
      desc.x = -rowW / 2 + 56;
      desc.y = 4;
      row.addChild(desc);

      const btn = this.makeActionBtn(
        72,
        32,
        done ? '重温' : isCur ? (canPlay ? '开演' : `差${Math.max(1, ch.costStars - s.stars)}星`) : '待解锁',
        done ? 'cream' : canPlay ? 'green' : 'muted',
        done || canPlay
          ? () => {
              sound.uiClick();
              const replay = done;
              this.closeModal(false);
              this.callbacks.onPlayStoryAct(realIdx, replay);
            }
          : () => {
              sound.error();
              shakeNode(btn, 4);
              this.callbacks.onToast(
                isCur
                  ? `还差 ${Math.max(1, ch.costStars - s.stars)} 颗口碑星，回棋盘交付订单即可获得`
                  : '请先完成上一幕剧情后再解锁本幕'
              );
            },
        true
      );
      btn.label = `qa:storyBtn:${realIdx}`;
      btn.x = rowW / 2 - 46;
      row.addChild(btn);
      dialog.addChild(row);
    });

    if (totalPages > 1) {
      this.addPaginationBar(dialog, h, this.storyPage, totalPages, (nextP) => {
        this.storyPage = nextP;
        this.renderModal(false);
      });
    }
  }

  private triggerStaffGachaPull(count: 1 | 5, mode: 'normal' | 'ad' = 'normal') {
    const prevMaxEnergy = gameState.state.maxEnergy;
    const outcome = gameState.pullStaffGacha(count, mode);
    if (!outcome.ok) {
      sound.error();
      this.callbacks.onToast(mode === 'ad' ? '今日免费沙龙短片次数已用完' : '营业资金或邀约函不足');
      return;
    }

    if (outcome.cashSpent && outcome.cashSpent > 0) {
      this.callbacks.onResourceSpend?.(
        'cash',
        `-${formatCash(outcome.cashSpent)}`,
        this.screenW / 2,
        this.screenH * 0.5,
        Math.min(7, count + 3)
      );
    }
    const energyDelta = gameState.state.maxEnergy - prevMaxEnergy;
    if (energyDelta > 0) {
      this.callbacks.onResourceGain?.('energy', `+${energyDelta}`, this.screenW / 2, this.screenH * 0.5, 4);
    }

    this.callbacks.onHiredStaff();
    this.render();

    this.gachaOverlay.open(outcome, {
      onClose: () => {
        this.render();
        this.callbacks.onStateChanged();
      },
      onPullAgain: (againCount) => {
        this.triggerStaffGachaPull(againCount, 'normal');
      }
    });
  }

  private populateStaffModal(dialog: Container, w: number, h: number) {
    populateStaffGachaDialog({
      dialog,
      w,
      h,
      state: this.staffModalState,
      textures: this.textures,
      skinCache: this.skinCache,
      screenW: this.screenW,
      screenH: this.screenH,
      onStateChange: (next) => {
        this.staffModalState = next;
        this.renderModal(false);
      },
      onPull: (count) => this.triggerStaffGachaPull(count, 'normal'),
      onAdPull: () => {
        this.openAdReward(
          '沙龙短片 · 获赠邀约函',
          '观看一段沙龙风尚短片，立即获得 1 次免费名师邀约！',
          () => {
            this.activeModal = 'staff';
            this.renderModal(false);
            this.triggerStaffGachaPull(1, 'ad');
          },
          'chars/char_guyan.png'
        );
      },
      onRefreshLobby: () => {
        this.render();
        this.callbacks.onStateChanged();
      },
      onToast: (msg) => this.callbacks.onToast(msg),
      onConfetti: (cnt) => this.callbacks.onConfetti(cnt),
      onResourceGain: this.callbacks.onResourceGain
    });
  }

  private populateBranchModal(dialog: Container, w: number, h: number) {
    this.addModalTitle(dialog, h, '全国连锁商业版图');
    const s = gameState.state;
    const rowW = w - 34;
    const rowH = 88;

    BRANCH_LIST.forEach((br, idx) => {
      const unlocked = s.unlockedBranches.includes(br.id);
      const isCur = s.currentBranchId === br.id;
      const canBuy = !unlocked && s.cash >= br.cost;
      const brLv = gameState.getBranchLevel(br.id);
      const upCost = unlocked ? gameState.getBranchUpgradeCost(br.id) : null;
      const realRate = Math.round(br.ratePerHour * (1 + (brLv - 1) * 0.35));

      const row = new Container();
      row.y = -h / 2 + 98 + idx * (rowH + 12);
      const rBg = new Sprite(BoardSkinBaker.bakeListCard(rowW, rowH, isCur));
      rBg.anchor.set(0.5);
      rBg.width = rowW + 10;
      rBg.height = rowH + 10;
      row.addChild(rBg);

      // 分店专属实景圆角缩略图 + 星级铭牌
      const thumbWrap = new Container();
      thumbWrap.x = -rowW / 2 + 34;
      const thumbSize = 52;
      const thumbMask = new Graphics();
      thumbMask.roundRect(-thumbSize / 2, -thumbSize / 2, thumbSize, thumbSize, 11).fill(0xffffff);
      thumbWrap.addChild(thumbMask);

      const bgTex = this.textures.get(br.bg) || this.textures.get('ui/ui_home_shop.png');
      if (bgTex) {
        const bgSp = new Sprite(bgTex);
        bgSp.anchor.set(0.5);
        const sc = Math.max(thumbSize / bgTex.width, thumbSize / bgTex.height);
        bgSp.scale.set(sc);
        if (!unlocked) bgSp.alpha = 0.62;
        bgSp.mask = thumbMask;
        thumbWrap.addChild(bgSp);
      }

      const thumbRim = new Graphics();
      thumbRim
        .roundRect(-thumbSize / 2, -thumbSize / 2, thumbSize, thumbSize, 11)
        .stroke({ width: isCur ? 2.2 : 1.6, color: isCur ? 0xe09b2d : 0xc89a5c });
      thumbWrap.addChild(thumbRim);

      if (unlocked) {
        const lvPill = new Graphics();
        lvPill.roundRect(-thumbSize / 2 + 2, thumbSize / 2 - 15, 28, 13, 5).fill(0x4a2408).stroke({ width: 1, color: 0xf7ca68 });
        const lvTxt = new Text({
          text: `Lv.${brLv}`,
          style: { fontFamily: FONT_STACK, fontSize: 8.5, fontWeight: '900', fill: 0xffe8a3 }
        });
        lvTxt.anchor.set(0.5);
        lvTxt.x = -thumbSize / 2 + 16;
        lvTxt.y = thumbSize / 2 - 8.5;
        thumbWrap.addChild(lvPill, lvTxt);
      } else {
        const lk = this.makeSprite('ui/board_padlock.png', 18);
        lk.x = 16;
        lk.y = -16;
        thumbWrap.addChild(lk);
      }
      row.addChild(thumbWrap);

      const head = new Text({
        text: `${stripEmoji(br.name)}${isCur ? '（当前）' : ''}`,
        style: { fontFamily: FONT_STACK, fontSize: 12.5, fontWeight: '900', fill: 0x4e260b }
      });
      head.x = -rowW / 2 + 68;
      head.y = -24;
      if (head.width > rowW - 166) head.scale.set((rowW - 166) / head.width);
      row.addChild(head);

      const rawDesc = unlocked
        ? `${stripEmoji(br.desc)}\n挂机 +${formatCash(realRate)}/时 · 全店溢价 +${(brLv - 1) * 5}%`
        : `${stripEmoji(br.desc)}\n挂机 +${formatCash(br.ratePerHour)}/时`;
      const desc = new Text({
        text: formatCjkWrap(rawDesc, 18),
        style: {
          fontFamily: FONT_STACK,
          fontSize: 9.8,
          fontWeight: '700',
          fill: 0x8a5d32,
          lineHeight: 13.5
        }
      });
      desc.x = -rowW / 2 + 68;
      desc.y = -4;
      row.addChild(desc);

      let btnLabel = formatCash(br.cost);
      let btnTone: JuicyTone = canBuy ? 'green' : 'muted';
      let onTap: (() => void) | undefined;
      let allowMuted = !unlocked;

      if (unlocked && !isCur) {
        btnLabel = '切换入驻';
        btnTone = 'gold';
        onTap = () => {
          s.currentBranchId = br.id;
          s.shopSign = br.name;
          s.shopBg = br.bg;
          sound.uiClick();
          gameState.notify();
          this.render();
        };
      } else if (unlocked && isCur) {
        if (upCost !== null) {
          btnLabel = `升星 ${formatCash(upCost)}`;
          btnTone = s.cash >= upCost ? 'green' : 'muted';
          allowMuted = true;
          onTap = () => {
            const res = gameState.upgradeBranch(br.id);
            if (res.ok) {
              sound.renovateMagic();
              this.callbacks.onResourceSpend?.('cash', `-${formatCash(res.cost)}`, this.screenW / 2, this.screenH * 0.5, 5);
              this.callbacks.onConfetti(26);
              this.callbacks.onToast(`【${stripEmoji(br.name)}】升至 ${res.nextLv} 星！离线与订单收益全面飙升`, true);
              this.render();
              this.callbacks.onStateChanged();
            } else {
              sound.error();
              shakeNode(btn, 4);
              this.callbacks.onToast(`还差 ${formatCash(upCost - s.cash)} 金币即可将【${stripEmoji(br.name)}】升至 ${brLv + 1} 星`);
            }
          };
        } else {
          btnLabel = '满星驻店';
          btnTone = 'muted';
          allowMuted = false;
        }
      } else if (canBuy) {
        onTap = () => {
          s.cash -= br.cost;
          s.unlockedBranches.push(br.id);
          if (!s.branchLevels) s.branchLevels = { b1: 1 };
          s.branchLevels[br.id] = 1;
          s.currentBranchId = br.id;
          s.shopSign = br.name;
          s.shopBg = br.bg;
          if (br.unlockGen) gameState.addGeneratorToBoard(br.unlockGen);
          sound.renovateMagic();
          this.callbacks.onResourceSpend?.('cash', `-${formatCash(br.cost)}`, this.screenW / 2, this.screenH * 0.5, 6);
          this.callbacks.onConfetti(36);
          gameState.notify();
          this.render();
          this.callbacks.onStateChanged();
        };
      } else {
        onTap = () => {
          sound.error();
          shakeNode(btn, 4);
          this.callbacks.onToast(`还差 ${formatCash(br.cost - s.cash)} 金币即可开业【${stripEmoji(br.name)}】`);
        };
      }

      const btn = this.makeActionBtn(82, 32, btnLabel, btnTone, onTap, allowMuted);
      btn.label = `qa:branchBtn:${idx}`;
      btn.x = rowW / 2 - 48;
      row.addChild(btn);
      dialog.addChild(row);
    });
  }

  private populateOnlineModal(dialog: Container, w: number, h: number) {
    this.addModalTitle(dialog, h, '女王高奢直播中心');
    const s = gameState.state;
    const upCost = gameState.getOnlineUpgradeCost();
    const rowW = w - 34;

    // 卡片 1：直播间等级与订单倍率
    const c1 = new Container();
    c1.y = -h / 2 + 115;
    const bg1 = new Sprite(BoardSkinBaker.bakeListCard(rowW, 108, true));
    bg1.anchor.set(0.5);
    bg1.width = rowW + 10;
    bg1.height = 118;
    c1.addChild(bg1);

    const gem = this.makeSprite('ui/ui_gem.png', 48);
    gem.x = -rowW / 2 + 34;
    c1.addChild(gem);

    const h1 = new Text({
      text: `老板娘直播间 Lv.${s.onlineLv}/${MAX_ONLINE_LV}`,
      style: { fontFamily: FONT_STACK, fontSize: 14, fontWeight: '900', fill: 0x4e260b }
    });
    h1.x = -rowW / 2 + 66;
    h1.y = -28;
    c1.addChild(h1);

    const d1 = new Text({
      text: `当前粉丝 ${s.fans.toLocaleString('en-US')}\n全局棋盘订单加成 ×${(1 + (s.onlineLv - 1) * 0.18).toFixed(2)}`,
      style: { fontFamily: FONT_STACK, fontSize: 11, fontWeight: '700', fill: 0x85582e, lineHeight: 17 }
    });
    d1.x = -rowW / 2 + 66;
    d1.y = -4;
    c1.addChild(d1);

    const canUp = upCost !== null && s.cash >= upCost;
    const upBtn = this.makeActionBtn(
      84,
      34,
      upCost === null ? '已满级' : `升级 ${formatCash(upCost)}`,
      upCost === null ? 'muted' : canUp ? 'gold' : 'muted',
      upCost !== null
        ? canUp
          ? () => {
              s.cash -= upCost;
              s.onlineLv += 1;
              s.fans += 6000;
              sound.cashRegister();
              this.callbacks.onResourceSpend?.('cash', `-${formatCash(upCost)}`, this.screenW / 2, this.screenH * 0.5, 5);
              gameState.notify();
              this.render();
            }
          : () => {
              sound.error();
              shakeNode(upBtn, 4);
              this.callbacks.onToast(`还差 ${formatCash(upCost - s.cash)} 金币即可升级直播间`);
            }
        : undefined,
      upCost !== null
    );
    upBtn.label = 'qa:onlineUpBtn';
    upBtn.x = rowW / 2 - 52;
    c1.addChild(upBtn);
    dialog.addChild(c1);

    // 卡片 2：10 秒爆单秒杀专场
    const c2 = new Container();
    c2.y = -h / 2 + 255;
    const bg2 = new Sprite(BoardSkinBaker.bakeListCard(rowW, 118, false));
    bg2.anchor.set(0.5);
    bg2.width = rowW + 10;
    bg2.height = 128;
    c2.addChild(bg2);

    const cashIco = this.makeSprite('ui/ui_cash.png', 48);
    cashIco.x = -rowW / 2 + 34;
    c2.addChild(cashIco);

    const h2 = new Text({
      text: '10 秒高奢秒杀狂欢场',
      style: { fontFamily: FONT_STACK, fontSize: 14, fontWeight: '900', fill: 0x4e260b }
    });
    h2.x = -rowW / 2 + 66;
    h2.y = -28;
    c2.addChild(h2);

    const d2 = new Text({
      text: formatCjkWrap('进入纯画布直播间狂点上链接，热度满格触发 1.5 倍带货佣金暴击！', 14.5),
      style: {
        fontFamily: FONT_STACK,
        fontSize: 11,
        fontWeight: '700',
        fill: 0x85582e,
        lineHeight: 16
      }
    });
    d2.x = -rowW / 2 + 66;
    d2.y = -4;
    c2.addChild(d2);

    const liveBtn = this.makeActionBtn(82, 36, '立即开播', 'green', () => {
      sound.uiClick();
      this.startLivestream();
    });
    liveBtn.label = 'qa:onlineLiveBtn';
    liveBtn.x = rowW / 2 - 52;
    c2.addChild(liveBtn);
    dialog.addChild(c2);
  }

  private populateSettingsModal(dialog: Container, w: number, h: number) {
    this.addModalTitle(dialog, h, '游戏设置与存档管理');
    const s = gameState.state;
    const rowW = w - 38;

    const summary = new Text({
      text: `当前进度：Lv.${s.level} · 金币 ${formatCash(s.cash)} · 已完成 ${s.ordersCompleted} 单`,
      style: { fontFamily: FONT_STACK, fontSize: 11.5, fontWeight: '800', fill: 0x7d5128 }
    });
    summary.anchor.set(0.5);
    summary.y = -h / 2 + 54;
    dialog.addChild(summary);

    let curY = -h / 2 + 100;

    // 1. 音乐与音效独立开关（并排双槽位局部刷新，切换任意项绝不销毁兄弟按钮）
    const halfBtnW = Math.floor((rowW - 10) / 2);
    const bgmSlot = new Container();
    bgmSlot.x = -(halfBtnW / 2 + 5);
    bgmSlot.y = curY;
    const sfxSlot = new Container();
    sfxSlot.x = halfBtnW / 2 + 5;
    sfxSlot.y = curY;
    dialog.addChild(bgmSlot, sfxSlot);

    const renderBgmBtn = () => {
      safeClearChildren(bgmSlot);
      const btn = this.makeActionBtn(
        halfBtnW,
        42,
        `音乐：${sound.bgmEnabled ? '开启' : '关闭'}`,
        sound.bgmEnabled ? 'cream' : 'muted',
        () => {
          sound.toggleBgm();
          if (sound.sfxEnabled) sound.uiClick();
          renderBgmBtn();
        },
        true,
        {
          iconKey: 'ui/ui_sound.png',
          iconSize: 20,
          iconAlpha: sound.bgmEnabled ? 1 : 0.42
        }
      );
      btn.label = 'qa:settingsBgmBtn';
      bgmSlot.addChild(btn);
    };

    const renderSfxBtn = () => {
      safeClearChildren(sfxSlot);
      const btn = this.makeActionBtn(
        halfBtnW,
        42,
        `音效：${sound.sfxEnabled ? '开启' : '关闭'}`,
        sound.sfxEnabled ? 'cream' : 'muted',
        () => {
          sound.toggleSfx();
          if (sound.sfxEnabled) sound.uiClick();
          renderSfxBtn();
        },
        true,
        {
          iconKey: 'ui/ui_sound.png',
          iconSize: 20,
          iconAlpha: sound.sfxEnabled ? 1 : 0.42
        }
      );
      btn.label = 'qa:settingsSfxBtn';
      sfxSlot.addChild(btn);
    };

    renderBgmBtn();
    renderSfxBtn();
    curY += 52;

    // 2. 跳过新手引导（如处于引导中）
    if (gameState.isTutorialActive()) {
      const skipBtn = this.makeActionBtn(rowW, 42, '跳过剩余新手引导（直达自由经营）', 'gold', () => {
        sound.uiClick();
        this.closeModal();
        this.callbacks.onSkipTutorialActivated();
      });
      skipBtn.y = curY;
      dialog.addChild(skipBtn);
      curY += 52;
    }

    // 3. 切换 Lv.18 满系统演示档
    const demoBtn = this.makeActionBtn(rowW, 42, '切换满系统演示档（Lv.18 全解锁）', 'gold', () => {
      sound.renovateMagic();
      this.closeModal();
      this.callbacks.onDemoShowcaseActivated();
    });
    demoBtn.y = curY;
    dialog.addChild(demoBtn);
    curY += 54;

    // 4. 重置存档与二次确认
    if (!this.confirmResetOpen) {
      const rstBtn = this.makeActionBtn(rowW, 42, '清空重置存档（从头体验雨夜开局）', 'red', () => {
        sound.uiClick();
        this.confirmResetOpen = true;
        this.renderModal(false);
      });
      rstBtn.y = curY;
      dialog.addChild(rstBtn);
    } else {
      const warn = new Text({
        text: '确定清空当前进度并从序幕重新开始吗？',
        style: { fontFamily: FONT_STACK, fontSize: 11.5, fontWeight: '900', fill: 0xb02518 }
      });
      warn.anchor.set(0.5);
      warn.y = curY - 10;
      dialog.addChild(warn);

      const cancelB = this.makeActionBtn(136, 36, '保留存档', 'cream', () => {
        sound.uiClick();
        this.confirmResetOpen = false;
        this.renderModal(false);
      });
      cancelB.x = -76;
      cancelB.y = curY + 22;

      const confirmB = this.makeActionBtn(136, 36, '确认清空', 'red', () => {
        sound.uiClick();
        this.closeModal();
        this.callbacks.onSaveResetActivated();
      });
      confirmB.x = 76;
      confirmB.y = curY + 22;
      dialog.addChild(cancelB, confirmB);
    }

    // 5. 底部版本标识与线上最新版实时校对区
    const divLine = new Graphics();
    divLine.moveTo(-rowW / 2 + 8, h / 2 - 64).lineTo(rowW / 2 - 8, h / 2 - 64).stroke({ width: 1, color: 0xe3c898, alpha: 0.75 });
    dialog.addChild(divLine);

    const verTxt = new Text({
      text: `版本号：${APP_VERSION}`,
      style: {
        fontFamily: FONT_STACK,
        fontSize: 11.5,
        fontWeight: '900',
        fill: 0x5c3010,
        wordWrap: true,
        breakWords: true,
        wordWrapWidth: rowW,
        align: 'center'
      }
    });
    verTxt.anchor.set(0.5);
    verTxt.label = 'qa:settingsVersionText';
    verTxt.y = h / 2 - 46;
    dialog.addChild(verTxt);

    let statusText = `构建 ${APP_BUILD_TIME} · 正在校对线上版本...`;
    let statusColor = 0x8c6239;
    if (this.versionCheckState === 'latest') {
      statusText = `构建 ${APP_BUILD_TIME} · 已与线上最新版一致`;
      statusColor = 0x1d7a42;
    } else if (this.versionCheckState === 'outdated') {
      statusText = `线上新版：${this.remoteVersionLabel}（刷新或重开更新）`;
      statusColor = 0xb45309;
    } else if (this.versionCheckState === 'offline') {
      statusText = `构建 ${APP_BUILD_TIME} · 离线运行模式`;
      statusColor = 0x8c6239;
    } else if (this.versionCheckState === 'dev') {
      statusText = `构建 ${APP_BUILD_TIME} · 本地开发版`;
      statusColor = 0x8c6239;
    }

    const statusTxt = new Text({
      text: statusText,
      style: {
        fontFamily: FONT_STACK,
        fontSize: 10.5,
        fontWeight: '800',
        fill: statusColor,
        wordWrap: true,
        breakWords: true,
        wordWrapWidth: rowW,
        align: 'center'
      }
    });
    statusTxt.anchor.set(0.5);
    statusTxt.label = 'qa:settingsVersionStatus';
    statusTxt.y = h / 2 - 24;
    dialog.addChild(statusTxt);
  }

  private populateAdModal(dialog: Container, _w: number, h: number) {
    this.addModalTitle(dialog, h, this.adTitle || '二奢沙龙专属补给');

    const ico = this.makeSprite(this.adIconKey || 'ui/gen_energy_chest.png', 66);
    ico.y = -18;
    dialog.addChild(ico);

    const desc = new Text({
      text: this.adDesc,
      style: {
        fontFamily: FONT_STACK,
        fontSize: 12,
        fontWeight: '800',
        fill: 0x7d4f25,
        wordWrap: true,
        wordWrapWidth: 280,
        align: 'center'
      }
    });
    desc.anchor.set(0.5);
    desc.y = 32;
    dialog.addChild(desc);

    const claimBtn = this.makeActionBtn(186, 42, '立即免费领取', 'green', () => {
      sound.uiClick();
      const fn = this.adConfirmFn;
      this.adConfirmFn = null;
      this.closeModal(false);
      fn?.();
    });
    claimBtn.label = 'qa:adClaimBtn';
    claimBtn.y = h / 2 - 36;
    dialog.addChild(claimBtn);
  }

  /** 纯 PixiJS 全屏 10 秒女王直播爆单舞台 */
  private startLivestream() {
    this.activeModal = 'live';
    this.liveSecLeft = 10;
    this.liveEarned = 0;
    this.liveHype = 16;
    this.liveViewerCount = 12.8;
    this.liveHypeMaxPlayed = false;
    this.liveDanmuList = [
      { avatar: 'chars/cust_02.png', text: '榜一大哥进入直播间：这成色绝了，直接上链接！' }
    ];
    sound.dramaFlash();
    this.renderModal(true);
    this.callbacks.onStateChanged();

    if (this.liveTimerId) window.clearInterval(this.liveTimerId);
    this.liveTimerId = window.setInterval(() => {
      this.liveSecLeft -= 1;
      if (this.liveSecLeft > 0 && this.liveSecLeft <= 3) {
        sound.countdownTick();
      }
      if (this.liveSecLeft <= 0) {
        window.clearInterval(this.liveTimerId!);
        this.liveTimerId = null;
        const mult = this.liveHype >= 85 ? 1.5 : 1.0;
        const bonus = Math.max(800, Math.round(this.liveEarned * mult));
        gameState.state.cash += bonus;
        gameState.state.fans += Math.round(800 * gameState.getFanMultiplier());
        sound.cashRegister();
        window.setTimeout(() => sound.levelUp(), 180);
        this.callbacks.onResourceGain?.('cash', `+${formatCash(bonus)}`, this.screenW / 2, this.screenH * 0.5, 7);
        this.callbacks.onConfetti(38);
        this.callbacks.onToast(`直播爆单收官！入账 +${formatCash(bonus)}`, true);
        gameState.notify();
        this.closeModal(false);
        this.render();
        return;
      }
      // 仅增量更新倒计时文本，绝不销毁整屏粒子与弹幕动画！
      if (this.liveTimerTextObj && !this.liveTimerTextObj.destroyed) {
        this.liveTimerTextObj.text = `00:${String(Math.max(0, this.liveSecLeft)).padStart(2, '0')}`;
      }
    }, 1000);
  }

  private spawnLiveTapParticles(particleLayer: Container, buttonY: number) {
    if (particleLayer.destroyed || !particleLayer.parent) return;

    let heartTexA = this.skinCache.get('live_heart_pink');
    if (!heartTexA) {
      heartTexA = BoardSkinBaker.bakeLiveHeartSprite(30, '#ff85a6', '#e6225a');
      this.skinCache.set('live_heart_pink', heartTexA);
    }
    let heartTexB = this.skinCache.get('live_heart_gold');
    if (!heartTexB) {
      heartTexB = BoardSkinBaker.bakeLiveHeartSprite(28, '#ffb3c6', '#c9184a');
      this.skinCache.set('live_heart_gold', heartTexB);
    }

    const count = 3;
    for (let i = 0; i < count; i++) {
      const particle = new Container();
      const roll = Math.random();
      if (roll < 0.56) {
        const hSp = new Sprite(Math.random() < 0.5 ? heartTexA : heartTexB);
        hSp.anchor.set(0.5);
        const sc = 0.42 + Math.random() * 0.14;
        hSp.scale.set(sc);
        particle.addChild(hSp);
      } else if (roll < 0.82) {
        const coin = this.makeSprite('ui/ui_coin_single.png', 24 + Math.random() * 6);
        particle.addChild(coin);
      } else {
        const cash = this.makeSprite('ui/ui_cash.png', 28 + Math.random() * 6);
        particle.addChild(cash);
      }

      particle.x = this.screenW * (0.64 + Math.random() * 0.28);
      particle.y = buttonY - 26 - Math.random() * 18;
      particle.alpha = 0;
      particle.scale.set(0.65);
      particle.rotation = (Math.random() - 0.5) * 0.34;
      particleLayer.addChild(particle);

      const duration = 0.65 + Math.random() * 0.26;
      const delay = i * 0.035;
      gsap.to(particle, {
        x: particle.x + (Math.random() - 0.5) * 48,
        y: particle.y - 104 - Math.random() * 52,
        alpha: 1,
        rotation: particle.rotation + (Math.random() - 0.5) * 0.55,
        duration: duration * 0.42,
        delay,
        ease: 'power2.out',
        onComplete: () => {
          if (particle.destroyed) return;
          gsap.to(particle, {
            alpha: 0,
            y: particle.y - 26,
            duration: duration * 0.58,
            ease: 'power1.in',
            onComplete: () => {
              if (!particle.destroyed) particle.destroy({ children: true });
            }
          });
        }
      });
      gsap.to(particle.scale, {
        x: 1.08,
        y: 1.08,
        duration: duration * 0.45,
        delay,
        yoyo: true,
        repeat: 1,
        ease: 'back.out(1.7)'
      });
    }
  }

  private buildLivestreamStage() {
    const s = gameState.state;
    const stage = new Container();
    stage.eventMode = 'static';

    const bgTex =
      this.textures.get('scenes/bg_livestream_clean.webp') || this.textures.get('scenes/bg_bright_salon.webp');
    if (bgTex) {
      const bg = new Sprite(bgTex);
      const sc = Math.max(this.screenW / bgTex.width, this.screenH / bgTex.height);
      bg.scale.set(sc);
      bg.anchor.set(0.5);
      bg.x = this.screenW / 2;
      bg.y = this.screenH / 2;
      stage.addChild(bg);
    }

    const shade = new Graphics();
    shade.rect(0, 0, this.screenW, this.screenH).fill({ color: 0x1a0b04, alpha: 0.22 });
    stage.addChild(shade);

    const topY = this.safeTop > 0 ? this.safeTop + 10 : 18;
    const botPad = this.safeBottom;

    // 直播间 C 位大女主（微偏左站位，右侧前瞻展台托出高奢孤品包，1:1 对标 03_直播秒杀页.jpg）
    const heroWrap = new Container();
    const heroKey = getOutfitMeta(s.bossOutfit).asset;
    const hTex = this.textures.get(heroKey) || this.textures.get('chars/heroine_suit.png');
    if (hTex) {
      const hSp = new Sprite(hTex);
      hSp.anchor.set(0.5, 1.0);
      const sc = Math.min((this.screenW * 0.84) / hTex.width, (this.screenH * 0.64) / hTex.height);
      hSp.scale.set(sc);
      hSp.x = this.screenW * 0.41;
      hSp.y = this.screenH - 110 - botPad;
      heroWrap.addChild(hSp);
    }
    stage.addChild(heroWrap);

    // 前景暖象牙金大理石播台（缓存贴图并显式设宽高原尺寸匹配 DPR=2）
    const deskY = this.screenH - 238 - botPad;
    const deskKey = `live_marble_desk_${this.screenW}`;
    let deskTex = this.skinCache.get(deskKey);
    if (!deskTex) {
      deskTex = BoardSkinBaker.bakeMarbleCounter(this.screenW, 134);
      this.skinCache.set(deskKey, deskTex);
    }
    const deskSp = new Sprite(deskTex);
    deskSp.x = 0;
    deskSp.y = deskY;
    deskSp.width = this.screenW;
    deskSp.height = 134;
    stage.addChild(deskSp);

    // 播台右上角主推高光顶奢孤品【喜马拉雅鳄鱼皮】+ 柔金背光 + 闪烁金星
    const featuredWrap = new Container();
    featuredWrap.x = this.screenW * 0.77;
    featuredWrap.y = deskY - 22;
    const bagGlowTex = this.skinCache.get('golden_bloom');
    if (bagGlowTex) {
      const fGlow = new Sprite(bagGlowTex);
      fGlow.anchor.set(0.5);
      fGlow.width = 166;
      fGlow.height = 166;
      fGlow.alpha = 0.88;
      featuredWrap.addChild(fGlow);
    }
    const fShadow = new Graphics();
    fShadow.ellipse(0, 46, 56, 12).fill({ color: 0x4a2408, alpha: 0.34 });
    featuredWrap.addChild(fShadow);
    const featBag = this.makeSprite('items/bag_11.png', 124);
    featuredWrap.addChild(featBag);
    [
      [-52, -34, 15],
      [54, -28, 13],
      [-40, 36, 12],
      [48, 32, 14]
    ].forEach(([ox, oy, sz], idx) => {
      const st = this.makeSprite('items/star_sparkle_3d.png', sz);
      st.x = ox;
      st.y = oy;
      featuredWrap.addChild(st);
      gsap.to(st.scale, {
        x: st.scale.x * 0.55,
        y: st.scale.y * 0.55,
        duration: 0.7 + idx * 0.15,
        yoyo: true,
        repeat: -1,
        ease: 'sine.inOut'
      });
    });
    const tagPill = new Graphics();
    tagPill.roundRect(-38, 44, 76, 20, 10).fill(0xc9182b).stroke({ width: 1.5, color: 0xffe494 });
    const tagTxt = new Text({
      text: '孤品秒杀',
      style: { fontFamily: FONT_STACK, fontSize: 10, fontWeight: '900', fill: 0xffffff }
    });
    tagTxt.anchor.set(0.5);
    tagTxt.y = 54;
    featuredWrap.addChild(tagPill, tagTxt);
    stage.addChild(featuredWrap);

    // 顶栏 ● LIVE 胶囊 + 实时观看人数 + 倒计时（避让安全区）
    const livePill = new Graphics();
    livePill.roundRect(16, topY, 76, 30, 15).fill(0xd92b2b).stroke({ width: 2, color: 0xfff0e6 });
    const liveDot = new Graphics();
    liveDot.circle(29, topY + 15, 4.5).fill(0xffffff);
    const liveTxt = new Text({
      text: 'LIVE',
      style: { fontFamily: FONT_STACK, fontSize: 13, fontWeight: '900', fill: 0xffffff }
    });
    liveTxt.x = 39;
    liveTxt.y = topY + 6.5;
    stage.addChild(livePill, liveDot, liveTxt);

    const viewPill = new Graphics();
    viewPill.roundRect(98, topY, 82, 30, 15).fill({ color: 0x3b1d09, alpha: 0.84 }).stroke({ width: 1.6, color: 0xf0be66 });
    const viewTxt = new Text({
      text: `${this.liveViewerCount.toFixed(1)}K 围观`,
      style: { fontFamily: FONT_STACK, fontSize: 11, fontWeight: '900', fill: 0xfff0c9 }
    });
    viewTxt.anchor.set(0.5);
    viewTxt.x = 139;
    viewTxt.y = topY + 15;
    stage.addChild(viewPill, viewTxt);

    const timerPill = new Graphics();
    timerPill.roundRect(this.screenW - 102, topY, 86, 30, 15).fill(0x4a2408).stroke({ width: 2, color: 0xf7ca68 });
    const timerTxt = new Text({
      text: `00:${String(Math.max(0, this.liveSecLeft)).padStart(2, '0')}`,
      style: { fontFamily: FONT_STACK, fontSize: 15, fontWeight: '900', fill: 0xffe8a3 }
    });
    timerTxt.anchor.set(0.5);
    timerTxt.x = this.screenW - 59;
    timerTxt.y = topY + 15;
    this.liveTimerTextObj = timerTxt;
    stage.addChild(timerPill, timerTxt);

    // HYPE 烈焰热度条（对标 03_直播秒杀页.jpg）
    const barW = this.screenW - 44;
    const barY = topY + 52;
    const hypeTitle = new Text({
      text: 'HYPE 热度狂飙',
      style: {
        fontFamily: FONT_STACK,
        fontSize: 12,
        fontWeight: '900',
        fill: 0xffe066,
        stroke: { color: 0x6b2000, width: 3.5 }
      }
    });
    hypeTitle.anchor.set(0.5);
    hypeTitle.x = this.screenW / 2;
    hypeTitle.y = barY - 11;
    stage.addChild(hypeTitle);

    const barBg = new Graphics();
    barBg.roundRect(22, barY, barW, 20, 10).fill(0x3d1e09).stroke({ width: 2.2, color: 0xf2c36b });
    const barFill = new Graphics();
    const flameTip = new Graphics();
    const redrawHypeBar = () => {
      const fillW = Math.max(18, (barW - 4) * Math.min(1, this.liveHype / 100));
      barFill.clear();
      barFill.roundRect(24, barY + 2, fillW, 16, 8).fill(this.liveHype >= 85 ? 0x29bf3b : 0xf59f00);
      barFill.roundRect(27, barY + 4, Math.max(8, fillW - 8), 5, 2.5).fill({ color: 0xfff5c4, alpha: 0.55 });
      flameTip.clear();
      flameTip
        .circle(24 + fillW, barY + 10, this.liveHype >= 85 ? 11 : 8)
        .fill({ color: this.liveHype >= 85 ? 0x72f261 : 0xff6b2b, alpha: 0.72 });
    };
    redrawHypeBar();
    stage.addChild(barBg, barFill, flameTip);

    // 独立滚动带头像弹幕层（不重复同文案，不挡主包，不被倒计时清空）
    const danmuLayer = new Container();
    const renderDanmu = () => {
      safeClearChildren(danmuLayer);
      const list = this.liveDanmuList.slice(-3);
      list.forEach((item, i) => {
        const y = this.screenH - 232 - botPad + i * 32;
        const dt = new Text({
          text: item.text,
          style: { fontFamily: FONT_STACK, fontSize: 10.5, fontWeight: '800', fill: 0xfff8eb }
        });
        const maxTextW = this.screenW * 0.56;
        if (dt.width > maxTextW) dt.scale.set(maxTextW / dt.width);
        const dw = Math.min(this.screenW - 36, dt.width + 40);
        const dp = new Graphics();
        dp.roundRect(14, y, dw, 26, 13).fill({ color: 0x2b1305, alpha: 0.82 }).stroke({ width: 1.2, color: 0xe6b55c });
        danmuLayer.addChild(dp);

        const avMask = new Graphics();
        avMask.circle(27, y + 13, 10).fill(0xffffff);
        danmuLayer.addChild(avMask);
        const aTex = this.textures.get(item.avatar);
        if (aTex) {
          const aSp = new Sprite(aTex);
          aSp.anchor.set(0.5);
          aSp.scale.set(Math.max(20 / aTex.width, 20 / aTex.height));
          aSp.x = 27;
          aSp.y = y + 13;
          aSp.mask = avMask;
          danmuLayer.addChild(aSp);
        }

        dt.x = 42;
        dt.y = y + 6;
        danmuLayer.addChild(dt);
      });
    };
    renderDanmu();
    stage.addChild(danmuLayer);

    // 底部成交额与狂点大按钮
    const earnPanel = new Sprite(BoardSkinBaker.bakeDockPanel(this.screenW - 28, 108, 22));
    earnPanel.x = 7;
    earnPanel.y = this.screenH - 128 - botPad;
    earnPanel.width = this.screenW - 14;
    earnPanel.height = 122;
    stage.addChild(earnPanel);

    const earnTxt = new Text({
      text: `本场成交额：+${formatCash(this.liveEarned)}${this.liveHype >= 85 ? '（热度满格 ×1.5！）' : ''}`,
      style: { fontFamily: FONT_STACK, fontSize: 14, fontWeight: '900', fill: 0x54290b }
    });
    earnTxt.anchor.set(0.5);
    earnTxt.x = this.screenW / 2;
    earnTxt.y = this.screenH - 96 - botPad;
    stage.addChild(earnTxt);

    // 点击时只更新数值、孤品包 Q 弹与独立粒子层，确保连点喷涌动画跨秒完整播放
    const liveParticleLayer = new Container();
    liveParticleLayer.label = 'fx:liveTapParticles';

    const danmuPool: { avatar: string; text: string }[] = [
      { avatar: 'chars/cust_04.png', text: '沪上沈太太：这只喜马拉雅成色太正了，已拍！' },
      { avatar: 'chars/cust_02.png', text: '榜一大哥：老板娘气场绝了，全包！' },
      { avatar: 'chars/cust_01.png', text: '精致白领：手慢无，抢到一只中古方胖子！' },
      { avatar: 'chars/cust_06.png', text: '二奢藏家：鉴定专业，关注老板娘不迷路！' },
      { avatar: 'chars/cust_03.png', text: '名媛小苏：刚刚抢到满钻表，顺便蹲下一波！' },
      { avatar: 'chars/cust_05.png', text: '新粉路人：从热搜追过来的，这波价格真香！' }
    ];

    const btnCenterY = this.screenH - 48 - botPad;
    const tapBtn = this.makeActionBtn(this.screenW - 64, 48, '狂点！3 2 1 上链接！', 'gold', () => {
      const gain = 450 * s.onlineLv;
      this.liveEarned += gain;
      this.liveHype = Math.min(100, this.liveHype + 8);
      this.liveViewerCount = Number((this.liveViewerCount + 0.6).toFixed(1));
      viewTxt.text = `${this.liveViewerCount.toFixed(1)}K 围观`;
      sound.liveTap();
      if (this.liveHype >= 85 && !this.liveHypeMaxPlayed) {
        this.liveHypeMaxPlayed = true;
        sound.liveHypeMax();
      }
      gsap.fromTo(
        featuredWrap.scale,
        { x: 1.09, y: 0.93 },
        { x: 1, y: 1, duration: 0.2, ease: 'back.out(2.2)', overwrite: 'auto' }
      );
      this.spawnLiveTapParticles(liveParticleLayer, btnCenterY);
      const recentTexts = new Set(this.liveDanmuList.slice(-3).map((d) => d.text));
      const candidates = danmuPool.filter((d) => !recentTexts.has(d.text));
      if (candidates.length > 0) {
        this.liveDanmuList.push(candidates[Math.floor(Math.random() * candidates.length)]);
        renderDanmu();
      }
      redrawHypeBar();
      earnTxt.text =
        '本场成交额：+' +
        formatCash(this.liveEarned) +
        (this.liveHype >= 85 ? '（热度满格 ×1.5！）' : '');
    });
    tapBtn.label = 'qa:liveTapBtn';
    tapBtn.x = this.screenW / 2;
    tapBtn.y = btnCenterY;
    stage.addChild(tapBtn, liveParticleLayer);

    this.modalLayer.addChild(stage);
  }

  private addPaginationBar(
    dialog: Container,
    cardH: number,
    curPage: number,
    totalPages: number,
    onChange: (p: number) => void
  ) {
    const y = cardH / 2 - 28;
    const prev = this.makeActionBtn(68, 28, '上一页', curPage > 0 ? 'cream' : 'muted', () => {
      sound.uiClick();
      onChange(curPage - 1);
    });
    prev.label = 'qa:pagePrev';
    prev.x = -86;
    prev.y = y;

    const pTxt = new Text({
      text: `${curPage + 1} / ${totalPages}`,
      style: { fontFamily: FONT_STACK, fontSize: 12, fontWeight: '900', fill: 0x6b3d16 }
    });
    pTxt.anchor.set(0.5);
    pTxt.y = y;

    const next = this.makeActionBtn(68, 28, '下一页', curPage < totalPages - 1 ? 'cream' : 'muted', () => {
      sound.uiClick();
      onChange(curPage + 1);
    });
    next.label = 'qa:pageNext';
    next.x = 86;
    next.y = y;
    dialog.addChild(prev, pTxt, next);
  }

  private makeSprite(assetKey: string, maxDim: number): Sprite | Container {
    const tex = this.textures.get(assetKey);
    if (tex && !tex.destroyed && tex.width > 0 && tex.height > 0) {
      const sp = new Sprite(tex);
      sp.anchor.set(0.5);
      sp.scale.set(Math.min(maxDim / tex.width, maxDim / tex.height));
      return sp;
    }
    ensureTexturesLoaded(this.textures, [assetKey], () => {
      if (this.activeModal) {
        this.renderModal(false);
      } else if (this.root.visible) {
        this.render();
      }
    });
    const g = new Graphics();
    g.circle(0, 0, maxDim * 0.35).fill(0xf0b849);
    return g;
  }
}
