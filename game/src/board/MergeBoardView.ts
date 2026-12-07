import gsap from 'gsap';
import { Application, Container, Graphics, Rectangle, Sprite, Text, Texture } from 'pixi.js';
import { sound } from '../audio/SoundManager';
import {
  CHAINS,
  COLS,
  formatCash,
  formatOrderReward,
  gameState,
  GENERATORS,
  getGeneratorMeta,
  getItemMeta,
  getOutfitMeta,
  GRID_SIZE,
  OUTFIT_LIST,
  ROWS,
  STORY_CHAPTERS
} from '../core/GameState';
import { computeReferenceUpperH, layoutPortraitSprite } from '../core/PortraitFraming';
import { ensureTexturesLoaded, loadTexturesBatched } from '../core/TextureLoader';
import { buildTopHudBar, HudResourceKind, pulseHudNode } from '../core/TopHudLayout';
import { CellData, ChainKey } from '../core/types';
import {
  animatePopupClose,
  animatePopupOpen,
  attachPressFeedback,
  createCloseButton,
  createJuicyButton,
  killTweensTree,
  safeClearChildren,
  shakeNode,
  UI_FONT_STACK
} from '../core/UiFactory';
import { platform } from '../sdk/PlatformAdapter';
import { BoardSkinBaker } from './BoardSkinBaker';
import { CODEX_CHAIN_META, CodexViewState, populateCodexDialog } from './CodexModal';

export interface BoardCallbacks {
  onGoLobby: () => void;
  onStateChanged?: () => void;
  onOpenSettings?: () => void;
  onOpenWardrobe?: () => void;
  onMerge?: (chain: ChainKey, newLv: number, wasLocked: boolean) => void;
  onDeliverOrder?: () => void;
  onTapGenerator?: () => void;
  onBustFake?: () => void;
  onLockedFeatureTap?: (feature: 'lobby' | 'vault') => void;
  onRequestCareMinigame?: (cellIdx: number, chain: ChainKey, lv: number) => void;
  onToast?: (msg: string, isGold?: boolean) => void;
  onResourceGain?: (kind: 'cash' | 'stars' | 'energy', amountText: string, fromX: number, fromY: number, count?: number) => void;
  onResourceSpend?: (kind: 'cash' | 'stars' | 'energy', amountText: string, toX?: number, toY?: number, count?: number) => void;
}

const FONT_STACK = UI_FONT_STACK;

export class MergeBoardView {
  private host: HTMLElement;
  private callbacks: BoardCallbacks;
  private app!: Application;

  // 分层舞台架构（严格复刻概念图前后遮挡景深关系！）
  private envLayer = new Container();
  private hudLayer = new Container();
  private customerLayer = new Container();
  private boardFrameLayer = new Container();
  private glowUnderLayer = new Container();
  private itemLayer = new Container();
  private dragLayer = new Container();
  private dockLayer = new Container();
  private flyVfxLayer = new Container();
  private popupLayer = new Container();
  public boardRoot = new Container();

  private screenW = 402;
  private screenH = 874;
  private safeTop = 0;
  private safeBottom = 0;
  private topHudBottom = 48;
  private boardX = 12;
  private boardY = 200;
  private boardW = 406;
  private boardH = 516;
  private framePad = 11;
  private cellSize = 54;
  private dockY = 760;

  private selectedIdx = 30; // 默认展示中央高光四级包，开屏底栏即刻还原概念图 Lv.4 铭牌！
  private userSelected = false;
  private hoverMergeIdx = -1;
  private hintPair: [number, number] | null = [30, 31];

  private textures = new Map<string, Texture>();
  private skinCache = new Map<string, Texture>();
  private nodeMap = new Map<number, Container>();
  private rotatingHalos: Container[] = [];
  private bokehDots: { sp: Graphics; vy: number; baseAlpha: number; phase: number }[] = [];

  private shopBtnPos = { x: 45, y: 800 };

  private hudNodes?: Record<HudResourceKind, Container>;
  private shopBtnNode?: Container;
  private vaultBtnNode?: Container;
  private heroineSprite?: Sprite;
  private bossSpeechText = '';
  private bossSpeechTimer: number | null = null;
  private bossQuoteCursor = 0;
  private bossMoodOverride: 'normal' | 'smirk' | 'starry' = 'normal';
  private bossMoodTimer: number | null = null;
  private lastBossMoodAt = 0;
  private static readonly BOSS_MOOD_COOLDOWN_MS = 8000;
  private static readonly BOSS_MOOD_DURATION_MS = 1600;
  private shopBtnRect = { x: 12, y: 760, w: 64, h: 64 };
  private vaultBtnRect = { x: 354, y: 760, w: 64, h: 64 };
  private orderCardRects: { x: number; y: number; w: number; h: number }[] = [];

  private dragInfo: {
    fromIdx: number;
    sprite: Container;
    startX: number;
    startY: number;
    moved: boolean;
  } | null = null;

  private lastActionAt = Date.now();
  private hintTimer: number | null = null;
  private activePopup: 'vault' | 'chain' | 'energy' | 'bubble' | null = null;
  private popupDialogNode: Container | null = null;
  private popupMaskNode: Graphics | null = null;
  private pendingBubbleIdx = -1;
  private previewTarget: { chain: ChainKey; lv: number } | null = null;
  private codexState: CodexViewState | null = null;
  private lastSold: { idx: number; item: CellData; cashGain: number; timer: number | null } | null = null;
  private hoverVault = false;
  public externalModalOpen = false;

  constructor(host: HTMLElement, callbacks: BoardCallbacks) {
    this.host = host;
    this.callbacks = callbacks;
  }

  public async init() {
    const rect = this.host.getBoundingClientRect();
    this.screenW = Math.max(320, Math.ceil(rect.width || 402));
    this.screenH = Math.max(568, Math.ceil(rect.height || 874));
    this.readSafeAreaInsets();

    this.computeLayout();

    this.app = new Application();
    await this.app.init({
      width: this.screenW,
      height: this.screenH,
      backgroundColor: 0x3b200d,
      preference: 'webgl',
      antialias: true,
      resolution: Math.min(window.devicePixelRatio || 1, 3),
      autoDensity: true
    });

    this.host.innerHTML = '';
    this.host.appendChild(this.app.canvas);
    this.app.canvas.style.display = 'block';
    this.app.canvas.style.width = '100%';
    this.app.canvas.style.height = '100%';
    this.app.canvas.style.touchAction = 'none';

    this.boardRoot.addChild(
      this.envLayer,
      this.customerLayer,
      this.boardFrameLayer,
      this.glowUnderLayer,
      this.itemLayer,
      this.dockLayer,
      this.hudLayer,
      this.dragLayer,
      this.flyVfxLayer,
      this.popupLayer
    );
    this.app.stage.addChild(this.boardRoot);

    await this.preloadAllTextures();
    this.buildStaticEnvironment();
    this.buildBoardSculptedFrame();
    this.bindStageEvents();

    // 确认初始选中项有效
    if (!gameState.state.grid[this.selectedIdx]) {
      this.selectedIdx = this.findDefaultShowcaseIdx();
    }
    this.refreshHintPair();
    this.renderAll();

    // 60fps 细腻呼吸光效与金色散景微粒
    this.app.ticker.add((ticker) => {
      const dt = ticker.deltaMS / 1000;
      const t = performance.now() / 1000;
      this.rotatingHalos.forEach((h, i) => {
        h.rotation += dt * (i % 2 === 0 ? 0.55 : -0.45);
      });
      this.bokehDots.forEach((b) => {
        b.sp.y -= b.vy * dt;
        b.sp.alpha = b.baseAlpha * (0.65 + 0.35 * Math.sin(t * 2.1 + b.phase));
        if (b.sp.y < -12) b.sp.y = this.boardY + 20;
      });
    });

    // 4.5 秒无操作轻柔呼吸提示一对可合并单品
    this.hintTimer = window.setInterval(() => {
      if (this.activePopup || this.dragInfo) return;
      if (Date.now() - this.lastActionAt >= 4500) {
        this.refreshHintPair();
        this.pulseHintPair();
        this.lastActionAt = Date.now() - 1500;
      }
    }, 1200);
  }

  private readSafeAreaInsets() {
    if (typeof window !== 'undefined' && window.location.search.includes('qa=1')) {
      const injected = (window as unknown as { __QA_SAFE_INSETS__?: { top: number; bottom: number } })
        .__QA_SAFE_INSETS__;
      if (
        injected &&
        Number.isFinite(injected.top) &&
        Number.isFinite(injected.bottom) &&
        injected.top >= 0 &&
        injected.bottom >= 0
      ) {
        this.safeTop = Math.round(injected.top);
        this.safeBottom = Math.round(injected.bottom);
        return;
      }
      const params = new URLSearchParams(window.location.search);
      const qTop = params.get('qaSafeTop');
      const qBottom = params.get('qaSafeBottom');
      if (qTop !== null || qBottom !== null) {
        const parsedTop = Number(qTop ?? 0);
        const parsedBottom = Number(qBottom ?? 0);
        if (Number.isFinite(parsedTop) && parsedTop >= 0 && Number.isFinite(parsedBottom) && parsedBottom >= 0) {
          this.safeTop = Math.round(parsedTop);
          this.safeBottom = Math.round(parsedBottom);
          return;
        }
      }
    }
    const probe = document.createElement('div');
    probe.style.cssText =
      'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
      'padding-top:env(safe-area-inset-top, 0px);padding-bottom:env(safe-area-inset-bottom, 0px);';
    document.body.appendChild(probe);
    const cs = getComputedStyle(probe);
    this.safeTop = Math.round(parseFloat(cs.paddingTop) || 0);
    this.safeBottom = Math.round(parseFloat(cs.paddingBottom) || 0);
    probe.remove();
  }

  public setPaused(paused: boolean) {
    if (!this.app) return;
    if (paused) {
      this.app.ticker.stop();
    } else {
      this.app.ticker.start();
    }
  }

  private bakeDynamicSkins() {
    this.skinCache.set('cobweb_veil', BoardSkinBaker.bakeCobwebOverlay(this.cellSize));
    this.skinCache.set('golden_bloom', BoardSkinBaker.bakeGoldenBloom(this.cellSize * 2.5));
    this.skinCache.set('violet_bloom', BoardSkinBaker.bakeVioletBloom(this.cellSize * 1.4));
    this.skinCache.set('bubble_orb', BoardSkinBaker.bakeIridescentBubble(this.cellSize));
    this.skinCache.set('sel_cursor', BoardSkinBaker.bakeSelectionCursor(this.cellSize));
  }

  public handleResize(): boolean {
    if (!this.app) return false;
    const rect = this.host.getBoundingClientRect();
    const nextW = Math.max(320, Math.ceil(rect.width || this.screenW));
    const nextH = Math.max(568, Math.ceil(rect.height || this.screenH));
    const prevTop = this.safeTop;
    const prevBottom = this.safeBottom;
    this.readSafeAreaInsets();

    if (
      nextW === this.screenW &&
      nextH === this.screenH &&
      prevTop === this.safeTop &&
      prevBottom === this.safeBottom
    ) {
      return false;
    }

    const prevCellSize = this.cellSize;
    this.screenW = nextW;
    this.screenH = nextH;
    this.app.renderer.resize(nextW, nextH);
    this.computeLayout();
    if (this.cellSize !== prevCellSize) {
      this.bakeDynamicSkins();
    }
    this.buildStaticEnvironment();
    this.buildBoardSculptedFrame();
    this.renderAll();
    this.callbacks.onStateChanged?.();
    return true;
  }

  private computeLayout() {
    this.topHudBottom = this.safeTop > 0 ? this.safeTop + 42 : 48;
    const dockH = 64;
    const bottomMargin =
      this.safeBottom > 0 ? this.safeBottom + 6 : Math.max(10, Math.round(this.screenH * 0.014));
    const boardToDockGap = Math.max(10, Math.min(16, Math.round(this.screenH * 0.015)));
    const dockAreaH = dockH + bottomMargin + boardToDockGap;

    // 适配 iPhone 17 (402x874 / 19.56:9) 等长屏：棋盘尽量吃满横向宽度，底栏紧贴底部安全区，多余纵向空间归上方大女主与顾客舞台
    const minCustomerZone = Math.max(166, Math.round(this.screenH * 0.22));
    const availForBoardH = this.screenH - this.topHudBottom - minCustomerZone - dockAreaH;
    this.framePad = this.screenW <= 415 ? 9 : 11;
    const horizMargin = this.screenW <= 415 ? 8 : 14;
    const availForBoardW = this.screenW - horizMargin;

    this.cellSize = Math.max(
      36,
      Math.floor(
        Math.min(
          (availForBoardW - this.framePad * 2) / COLS,
          (availForBoardH - this.framePad * 2) / ROWS
        )
      )
    );
    this.boardW = COLS * this.cellSize + this.framePad * 2;
    this.boardH = ROWS * this.cellSize + this.framePad * 2;
    this.boardX = Math.round((this.screenW - this.boardW) / 2);

    this.dockY = this.screenH - dockH - bottomMargin;
    this.boardY = Math.max(this.topHudBottom + 154, this.dockY - boardToDockGap - this.boardH);
  }

  private async preloadAllTextures() {
    const paths = new Set<string>([
      'scenes/bg_board_table.webp',
      'ui/ui_energy.png',
      'ui/ui_cash.png',
      'ui/ui_star.png',
      'ui/ui_gem.png',
      'ui/ui_home_shop.png',
      'ui/ui_vault_box.png',
      'ui/ui_sound.png',
      'ui/ui_plus.png',
      'ui/board_crate_lock.png',
      'ui/board_padlock.png',
      'ui/ui_coin_single.png',
      'ui/btn_check_green.png',
      'ui/ui_info_i.png',
      'ui/gen_energy_chest.png',
      'ui/ui_uv_torch.png',
      'ui/ui_store_in.png',
      'ui/ui_sell_tag.png',
      'items/item_fake_bag.png',
      'items/star_sparkle_3d.png',
      'chars/heroine_suit.png',
      'chars/heroine_gown.png',
      'chars/heroine_champagne.png',
      'chars/heroine_smirk.png',
      'chars/heroine_starry.png',
      'ui/care_tool_brush.png',
      'chars/cust_waist_01.png',
      'chars/cust_waist_02.png',
      'chars/cust_waist_03.png',
      'chars/cust_waist_04.png',
      'chars/cust_waist_05.png',
      'chars/cust_waist_06.png'
    ]);

    GENERATORS.forEach((g) => paths.add(g.asset));
    (Object.keys(CHAINS) as ChainKey[]).forEach((ck) => {
      CHAINS[ck].forEach((m) => paths.add(m.asset));
    });
    OUTFIT_LIST.forEach((o) => {
      paths.add(o.asset);
      paths.add(o.icon);
    });

    await loadTexturesBatched(this.textures, paths, 6, 3);

    // 预烘焙高频皮肤纹理
    this.skinCache.set('cobweb_veil', BoardSkinBaker.bakeCobwebOverlay(this.cellSize));
    this.skinCache.set('golden_bloom', BoardSkinBaker.bakeGoldenBloom(this.cellSize * 2.5));
    this.skinCache.set('violet_bloom', BoardSkinBaker.bakeVioletBloom(this.cellSize * 1.4));
    this.skinCache.set('bubble_orb', BoardSkinBaker.bakeIridescentBubble(this.cellSize));
    this.skinCache.set('sel_cursor', BoardSkinBaker.bakeSelectionCursor(this.cellSize));
  }

  private buildStaticEnvironment() {
    this.envLayer.removeChildren();
    this.bokehDots = [];

    // 1. 顶部虚化暖香槟奢品展柜实景背景
    const bgTex = this.textures.get('scenes/bg_board_table.webp');
    if (bgTex) {
      const bg = new Sprite(bgTex);
      const scale = Math.max(this.screenW / bgTex.width, (this.boardY + 120) / (bgTex.height * 0.68));
      bg.scale.set(scale);
      bg.anchor.set(0.5, 0);
      bg.x = this.screenW / 2;
      bg.y = -18;
      this.envLayer.addChild(bg);
    }

    // 暖奶油环境柔光罩（保证顶部 HUD 与顾客人物干净通透）
    const warmWash = new Graphics();
    warmWash.rect(0, 0, this.screenW, this.boardY + 14).fill({ color: 0xfff3dc, alpha: 0.12 });
    this.envLayer.addChild(warmWash);

    // 轻柔漂浮金色散景光斑
    for (let i = 0; i < 10; i++) {
      const dot = new Graphics();
      const rad = 3 + Math.random() * 6;
      dot.circle(0, 0, rad).fill({ color: 0xfff4cf, alpha: 1 });
      dot.x = 20 + Math.random() * (this.screenW - 40);
      dot.y = 20 + Math.random() * this.boardY;
      const baseAlpha = 0.12 + Math.random() * 0.18;
      dot.alpha = baseAlpha;
      this.envLayer.addChild(dot);
      this.bokehDots.push({ sp: dot, vy: 5 + Math.random() * 8, baseAlpha, phase: Math.random() * 6 });
    }

    // 2. 柜台石材横梁与下方深胡桃木竖纹护墙台面
    const counterTex = BoardSkinBaker.bakeCounterWood(this.screenW, this.screenH, this.boardY + 4);
    const counterSp = new Sprite(counterTex);
    counterSp.width = this.screenW;
    counterSp.height = this.screenH;
    this.envLayer.addChild(counterSp);
  }

  private buildBoardSculptedFrame() {
    this.boardFrameLayer.removeChildren();
    const shadowMargin = 10;
    const boardTex = BoardSkinBaker.bakeSculptedBoard(
      this.boardW,
      this.boardH,
      this.framePad,
      this.cellSize,
      COLS,
      ROWS
    );
    const sp = new Sprite(boardTex);
    sp.width = this.boardW + shadowMargin * 2;
    sp.height = this.boardH + shadowMargin * 2;
    sp.x = this.boardX - shadowMargin;
    sp.y = this.boardY - shadowMargin;
    this.boardFrameLayer.addChild(sp);
  }

  // ==================== 坐标换算 ====================
  public cellTopLeft(idx: number) {
    const r = Math.floor(idx / COLS);
    const c = idx % COLS;
    return {
      x: this.boardX + this.framePad + c * this.cellSize,
      y: this.boardY + this.framePad + r * this.cellSize
    };
  }

  public cellCenter(idx: number) {
    const tl = this.cellTopLeft(idx);
    return { x: tl.x + this.cellSize / 2, y: tl.y + this.cellSize / 2 };
  }

  private toShellRect(x: number, y: number, w: number, h: number): { x: number; y: number; w: number; h: number } {
    const shell = document.getElementById('phone-shell');
    const canvas = this.app?.canvas;
    if (!shell || !canvas || this.screenW <= 0 || this.screenH <= 0) {
      return { x, y, w, h };
    }
    const shellRect = shell.getBoundingClientRect();
    const canvasRect = canvas.getBoundingClientRect();
    if (canvasRect.width <= 0 || canvasRect.height <= 0) {
      return { x, y, w, h };
    }
    const sx = canvasRect.width / this.screenW;
    const sy = canvasRect.height / this.screenH;
    const ox = canvasRect.left - shellRect.left;
    const oy = canvasRect.top - shellRect.top;
    return {
      x: ox + x * sx,
      y: oy + y * sy,
      w: w * sx,
      h: h * sy
    };
  }

  public getCellScreenRect(idx: number): { x: number; y: number; w: number; h: number } | null {
    if (idx < 0 || idx >= GRID_SIZE) return null;
    const tl = this.cellTopLeft(idx);
    return this.toShellRect(tl.x, tl.y, this.cellSize, this.cellSize);
  }

  public getOrderCardScreenRect(orderIdx: number): { x: number; y: number; w: number; h: number } | null {
    const r = this.orderCardRects[orderIdx];
    if (!r) return null;
    return this.toShellRect(r.x, r.y, r.w, r.h);
  }

  public getShopBtnScreenRect(): { x: number; y: number; w: number; h: number } {
    return this.toShellRect(this.shopBtnRect.x, this.shopBtnRect.y, this.shopBtnRect.w, this.shopBtnRect.h);
  }

  public getVaultBtnScreenRect(): { x: number; y: number; w: number; h: number } {
    return this.toShellRect(this.vaultBtnRect.x, this.vaultBtnRect.y, this.vaultBtnRect.w, this.vaultBtnRect.h);
  }

  public getApp(): Application {
    return this.app;
  }

  public getSafeTop(): number {
    return this.safeTop;
  }

  public pulseHudCapsule(kind: HudResourceKind, mode: 'gain' | 'spend') {
    pulseHudNode(this.hudNodes?.[kind], mode);
  }

  public getTextures(): Map<string, Texture> {
    return this.textures;
  }

  public getSkinCache(): Map<string, Texture> {
    return this.skinCache;
  }

  public getScreenSize(): { w: number; h: number } {
    return { w: this.screenW, h: this.screenH };
  }

  public getSafeInsets(): { top: number; bottom: number } {
    return { top: this.safeTop, bottom: this.safeBottom };
  }

  public setBoardActive(active: boolean) {
    this.boardRoot.visible = active;
    this.boardRoot.eventMode = active ? 'passive' : 'none';
  }

  public isModalOpen(): boolean {
    return this.activePopup !== null;
  }

  public getActivePopup() {
    return this.activePopup;
  }

  public closePopupModal() {
    this.closePopup();
  }

  public resetViewState() {
    this.closePopup();
    if (this.dragInfo) {
      this.dragLayer.removeChild(this.dragInfo.sprite);
      this.dragInfo.sprite.destroy();
      this.dragInfo = null;
    }
    this.hoverMergeIdx = -1;
    this.userSelected = false;
    this.selectedIdx = this.findDefaultShowcaseIdx();
    this.refreshHintPair();
    this.renderAll();
  }

  public playAirdropEffect(cellIdx: number) {
    this.renderAll();
    const node = this.nodeMap.get(cellIdx);
    const center = this.cellCenter(cellIdx);
    sound.renovateMagic();
    if (node) {
      gsap.fromTo(
        node,
        { y: center.y - 120, alpha: 0 },
        {
          y: center.y,
          alpha: 1,
          duration: 0.55,
          ease: 'bounce.out',
          onComplete: () => {
            this.spawnMergeSparkles(center.x, center.y, 16);
          }
        }
      );
      gsap.fromTo(node.scale, { x: 0.4, y: 0.4 }, { x: 1, y: 1, duration: 0.42, ease: 'back.out(2)' });
    } else {
      this.spawnMergeSparkles(center.x, center.y, 14);
    }
  }

  public pointToIndex(gx: number, gy: number): number {
    const lx = gx - (this.boardX + this.framePad);
    const ly = gy - (this.boardY + this.framePad);
    if (lx < 0 || ly < 0) return -1;
    const c = Math.floor(lx / this.cellSize);
    const r = Math.floor(ly / this.cellSize);
    if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return -1;
    return r * COLS + c;
  }

  private findDefaultShowcaseIdx(): number {
    const s = gameState.state;
    let bestIdx = -1;
    let bestScore = -1;
    s.grid.forEach((cell, idx) => {
      if (!cell) return;
      if (cell.type === 'item' && !cell.locked && cell.lv > bestScore) {
        bestScore = cell.lv;
        bestIdx = idx;
      }
    });
    if (bestIdx !== -1) return bestIdx;
    return s.grid.findIndex((c) => c && c.type === 'gen');
  }

  // ==================== 全画面统一渲染 ====================
  public renderAll() {
    this.renderTopHud();
    this.renderCounterOrders();
    this.renderItems();
    this.renderBottomDock();
    if (this.activePopup) {
      this.renderActivePopup();
    }
  }

  /** 1. 顶部悬浮奶油金四胶囊 HUD + 右侧设置与存档齿轮按钮（与大堂页像素级对齐） */
  private renderTopHud() {
    killTweensTree(this.hudLayer);
    this.hudLayer.removeChildren();
    const s = gameState.state;
    const built = buildTopHudBar({
      layer: this.hudLayer,
      screenW: this.screenW,
      safeTop: this.safeTop,
      state: s,
      textures: this.textures,
      skinCache: this.skinCache,
      handlers: {
        onTapLevel: () => {
          const left = 4 - (s.ordersCompleted % 4);
          this.callbacks.onToast?.(`店铺 Lv.${s.level} · 再交付 ${left} 单升级解锁新玩法`);
        },
        onTapEnergy: () => this.openEnergyRefillFlow(),
        onTapCash: () => {
          this.callbacks.onToast?.(`营业资金 ${formatCash(s.cash)} · 交付订单赚金币，用于大堂招店员、开分店与购高定`);
        },
        onTapStars: () => {
          this.callbacks.onToast?.(`口碑星 ${s.stars} 颗 · 交付顾客订单或鉴真销毁假货获得，用于大堂翻新与解锁短剧`, true);
        },
        onTapGear: () => this.callbacks.onOpenSettings?.()
      }
    });
    this.hudNodes = built.nodes;
  }

  /** 2. 左侧大比例性感老板娘坐镇柜台 + 右侧精致顾客圆章订单卡舞台 */
  private renderCounterOrders() {
    if (this.heroineSprite) {
      gsap.killTweensOf(this.heroineSprite.scale);
      gsap.killTweensOf(this.heroineSprite);
      this.heroineSprite = undefined;
    }
    killTweensTree(this.customerLayer, true);
    this.customerLayer.removeChildren();
    this.orderCardRects = [];
    const s = gameState.state;
    const mult = gameState.getOrderCashMultiplier();
    const availH = Math.max(150, this.boardY - this.topHudBottom + 4);

    // ==================== A. 左侧 39% 黄金C位：大比例美漫性感大女主坐镇 ====================
    const heroZoneW = Math.round(this.boardW * 0.39);
    const heroCenterX = this.boardX + Math.round(heroZoneW * 0.41);
    // 以柜台顶边作为腰胸齐平基准线，确保切换表情时头顶、视线与头身比例 0px 跳变
    const heroCutlineY = this.boardY + 6;
    const targetSlotVisH = Math.min(226, Math.round(availH * 0.96));
    const maxVisW = heroZoneW * 1.15;

    const bloomTex = this.skinCache.get('golden_bloom');
    if (bloomTex) {
      const spotlight = new Sprite(bloomTex);
      spotlight.anchor.set(0.5);
      spotlight.width = heroZoneW * 1.45;
      spotlight.height = availH * 1.25;
      spotlight.x = heroCenterX;
      spotlight.y = this.boardY - availH * 0.44;
      spotlight.alpha = 0.55;
      this.customerLayer.addChild(spotlight);
    }

    const outfitMeta = getOutfitMeta(s.bossOutfit);
    const outfitTex = this.textures.get(outfitMeta.asset) || this.textures.get('chars/heroine_suit.png');
    const canUseSuitExpr = (s.bossOutfit || 'suit') === 'suit';
    const moodAsset =
      canUseSuitExpr && this.bossMoodOverride === 'smirk'
        ? 'chars/heroine_smirk.png'
        : canUseSuitExpr && this.bossMoodOverride === 'starry'
          ? 'chars/heroine_starry.png'
          : outfitMeta.asset;
    const heroTex = this.textures.get(moodAsset) || outfitTex;
    const resolvedAssetKey = this.textures.has(moodAsset) ? moodAsset : outfitMeta.asset;
    const heroWrap = new Container();
    heroWrap.x = heroCenterX;
    heroWrap.y = heroCutlineY;

    if (heroTex) {
      const heroSp = new Sprite(heroTex);
      const lockedVisH = outfitTex
        ? computeReferenceUpperH(outfitMeta.asset, outfitTex, targetSlotVisH, maxVisW)
        : targetSlotVisH;
      const sc = layoutPortraitSprite(heroSp, resolvedAssetKey, heroTex, {
        centerX: 0,
        cutlineY: 0,
        targetVisH: lockedVisH,
        maxVisW: maxVisW * 1.25
      });
      heroWrap.addChild(heroSp);
      this.heroineSprite = heroSp;

      // 富有魅力的柔顺呼吸微动
      gsap.to(heroSp.scale, {
        y: sc * 1.016,
        x: sc * 0.993,
        duration: 2.2,
        yoyo: true,
        repeat: -1,
        ease: 'sine.inOut'
      });

      heroWrap.eventMode = 'static';
      heroWrap.cursor = 'pointer';
      heroWrap.on('pointertap', () => {
        sound.bossVoicePop();
        const quotes = gameState.isFeatureUnlocked('wardrobe')
          ? [
              '眼毒手稳，这单姐翻倍拿下~',
              '假货敢进我的门？紫光灯伺候！',
              '点我左下换装钮，随时打开高定衣帽间~'
            ]
          : [
              '眼毒手稳，这单姐翻倍拿下~',
              '假货敢进我的门？紫光灯伺候！',
              '多攒口碑星推进剧情，就能解锁更多沙龙特权~'
            ];
        this.bossSpeechText = quotes[this.bossQuoteCursor % quotes.length];
        this.bossQuoteCursor++;
        this.spawnMergeSparkles(heroCenterX + 16, this.boardY - availH * 0.58, 7);
        if (this.bossSpeechTimer) window.clearTimeout(this.bossSpeechTimer);
        this.bossSpeechTimer = window.setTimeout(() => {
          this.bossSpeechText = '';
          this.renderCounterOrders();
        }, 2500);
        this.renderCounterOrders();
        if (this.heroineSprite) {
          gsap.fromTo(this.heroineSprite, { y: 0 }, { y: -6, duration: 0.14, yoyo: true, repeat: 1, ease: 'power2.out' });
        }
      });
    }
    this.customerLayer.addChild(heroWrap);

    // 左下柜台边精致高定衣帽间圆章（第一章通关后解锁展示，避免新手期视觉过载）
    if (gameState.isFeatureUnlocked('wardrobe')) {
      const dressBtn = new Container();
      dressBtn.x = this.boardX + 22;
      dressBtn.y = this.boardY - 26;
      const medKey = 'dress_med_32';
      let medTex = this.skinCache.get(medKey);
      if (!medTex) {
        medTex = BoardSkinBaker.bakeAvatarMedallion(32, true);
        this.skinCache.set(medKey, medTex);
      }
      const dBg = new Sprite(medTex);
      dBg.anchor.set(0.5);
      dBg.width = 38;
      dBg.height = 38;
      dressBtn.addChild(dBg);
      const broochSp = this.makeSprite(outfitMeta.icon, 20);
      dressBtn.addChild(broochSp);

      const dressLbl = new Text({
        text: '换装',
        style: { fontFamily: FONT_STACK, fontSize: 8.5, fontWeight: '900', fill: 0xfff3c9 }
      });
      dressLbl.anchor.set(0.5);
      const dlw = dressLbl.width + 10;
      const dressPill = new Graphics();
      dressPill.roundRect(-dlw / 2, 9, dlw, 13, 6.5).fill(0x4a260c).stroke({ width: 1.1, color: 0xf3c56b });
      dressLbl.y = 15.5;
      dressBtn.addChild(dressPill, dressLbl);

      attachPressFeedback(dressBtn, {
        scaleDown: 0.9,
        onTap: () => {
          sound.uiClick();
          this.callbacks.onOpenWardrobe?.();
        }
      });
      this.customerLayer.addChild(dressBtn);
    }

    // 点击老板娘浮现的轻熟御姐台词气泡（统一 3D 奶油金铭牌样式 + 弹出动效）
    if (this.bossSpeechText) {
      const spBubble = new Container();
      spBubble.x = heroCenterX + 12;
      spBubble.y = Math.max(this.topHudBottom + 10, this.boardY - availH + 16);
      const bTxt = new Text({
        text: this.bossSpeechText,
        style: {
          fontFamily: FONT_STACK,
          fontSize: 10.5,
          fontWeight: '900',
          fill: 0x54290b,
          wordWrap: true,
          breakWords: true,
          wordWrapWidth: 168
        }
      });
      bTxt.anchor.set(0.5);
      const bw = Math.max(110, bTxt.width + 20);
      const bh = Math.max(26, bTxt.height + 12);
      const spKey = `board_speech_${Math.round(bw)}_${Math.round(bh)}`;
      let spTex = this.skinCache.get(spKey);
      if (!spTex) {
        spTex = BoardSkinBaker.bakeListCard(bw, bh, true);
        this.skinCache.set(spKey, spTex);
      }
      const bBg = new Sprite(spTex);
      bBg.anchor.set(0.5);
      bBg.width = bw + 10;
      bBg.height = bh + 10;
      spBubble.addChild(bBg, bTxt);
      spBubble.scale.set(0.72);
      gsap.to(spBubble.scale, { x: 1, y: 1, duration: 0.2, ease: 'back.out(1.8)' });
      this.customerLayer.addChild(spBubble);
    }

    // ==================== B. 右侧 60% 柜台订单区：无框顾客立绘 + 紧凑需求卡 + 分离式金额胶囊 ====================
    const rightStartX = this.boardX + heroZoneW + 8;
    const rightAvailW = this.boardW - heroZoneW - 10;
    const visibleOrders = s.orders.slice(0, 3);
    const activeCount = Math.max(1, visibleOrders.length);
    const gap = rightAvailW < 210 ? 5 : 7;
    const maxCardW =
      activeCount === 1
        ? 88
        : activeCount === 2
          ? 82
          : Math.floor((rightAvailW - gap * (activeCount - 1)) / activeCount);
    const cardW = Math.min(88, Math.max(62, maxCardW));

    const zoneH = Math.max(150, this.boardY - this.topHudBottom);
    const bottomMargin = zoneH >= 182 ? 8 : 6;
    const actionH = zoneH >= 182 ? 28 : 24;
    const actionGap = 3;
    const rewardH = zoneH >= 182 ? 22 : 20;
    const sepGap = 5;
    const orderH = Math.min(54, Math.max(46, Math.round(zoneH * 0.27)));
    const totalBlockH = orderH + sepGap + rewardH + actionGap + actionH;

    const orderCardY = this.boardY - bottomMargin - totalBlockH;
    const standeeSpace = Math.max(48, orderCardY - (this.topHudBottom + 6));

    const totalCardsW = activeCount * cardW + (activeCount - 1) * gap;
    const startX = rightStartX + Math.round((rightAvailW - totalCardsW) / 2);

    visibleOrders.forEach((ord, idx) => {
      const ready = gameState.isOrderReady(ord);
      const orderMult = ord.isVip ? gameState.getOrderCashMultiplier(true) : mult;
      const finalCash = Math.round((ord.cash * orderMult) / 10) * 10;
      const cx = startX + idx * (cardW + gap);

      const cardWrap = new Container();
      cardWrap.x = cx;
      cardWrap.y = orderCardY;
      this.orderCardRects[idx] = { x: cx, y: orderCardY, w: cardW, h: totalBlockH };

      // 1. 顾客半身立绘直接坐镇需求卡正上方（无圆形头像框，下缘自然收入卡片背面）
      const custWrap = new Container();
      custWrap.x = cardW / 2;
      custWrap.y = 0;

      const custPath = ord.avatar.endsWith('.png') ? ord.avatar : `chars/cust_waist_0${(idx % 6) + 1}.png`;
      const custTex = this.textures.get(custPath) || this.textures.get('chars/cust_waist_01.png');
      if (custTex) {
        const scaleByW = (cardW + 4) / custTex.width;
        const scaleByH = standeeSpace / (custTex.height * 0.64);
        const cSc = Math.min(scaleByW, scaleByH);
        const tuckY = Math.min(orderH - 10, Math.round(custTex.height * cSc * 0.23));

        const custSp = new Sprite(custTex);
        custSp.anchor.set(0.5, 1.0);
        custSp.scale.set(cSc);
        custSp.y = tuckY;
        custWrap.addChild(custSp);
      }

      const standeeClip = new Graphics();
      standeeClip.rect(-24, -standeeSpace - 40, cardW + 48, standeeSpace + 40 + 16).fill(0xffffff);
      custWrap.mask = standeeClip;
      cardWrap.addChild(standeeClip, custWrap);

      // 2. 紧凑需求物品卡片（仅放需求单品）
      const cardCacheKey = `compact_ord_${cardW}_${orderH}_${ord.isVip ? 1 : 0}_${ready ? 1 : 0}`;
      let cardTex = this.skinCache.get(cardCacheKey);
      if (!cardTex) {
        cardTex = BoardSkinBaker.bakeCompactOrderCard(cardW, orderH, !!ord.isVip, ready);
        this.skinCache.set(cardCacheKey, cardTex);
      }
      const cardBg = new Sprite(cardTex);
      const pad = 7;
      cardBg.width = cardW + pad * 2;
      cardBg.height = orderH + pad * 2;
      cardBg.x = -pad;
      cardBg.y = -pad;
      cardWrap.addChild(cardBg);

      let metCount = 0;
      const isDual = ord.reqs.length >= 2;
      const iconSize = isDual
        ? Math.round(Math.min(cardW * 0.44, orderH * 0.68))
        : Math.round(Math.min(cardW * 0.58, orderH * 0.78));

      ord.reqs.forEach((req, rIdx) => {
        const meta = getItemMeta(req.chain, req.lv);
        const hasIt = gameState.countAvailableItems(req.chain, req.lv) >= 1;
        if (hasIt) metCount++;

        const iconCont = new Container();
        iconCont.x = isDual ? (rIdx === 0 ? cardW * 0.28 : cardW * 0.72) : cardW / 2;
        iconCont.y = orderH / 2;

        const sp = this.makeSprite(meta.asset, iconSize);
        iconCont.addChild(sp);

        // 未完成订单支持独立点选任意需求单品（双需求订单可分别查看来源与进化图鉴）
        if (!ready) {
          iconCont.eventMode = 'static';
          iconCont.cursor = 'pointer';
          iconCont.on('pointertap', (e) => {
            e.stopPropagation();
            sound.uiClick();
            this.highlightOrderChainOnBoard(req.chain, req.lv);
          });
        }

        if (hasIt && !ready) {
          const dot = new Graphics();
          dot.circle(iconSize * 0.32, -iconSize * 0.28, 6).fill(0x2eb82e).stroke({ width: 1.5, color: 0xffffff });
          iconCont.addChild(dot);
          const ck = new Text({
            text: '✓',
            style: { fontFamily: FONT_STACK, fontSize: 8, fontWeight: '900', fill: 0xffffff }
          });
          ck.anchor.set(0.5);
          ck.x = iconSize * 0.32;
          ck.y = -iconSize * 0.28 - 0.5;
          iconCont.addChild(ck);
        }
        cardWrap.addChild(iconCont);
      });

      // 3. 分离式独立金币奖励胶囊
      const rewardY = orderH + sepGap;
      const rewCacheKey = `ord_rew_${cardW}_${rewardH}_${ord.isVip ? 1 : 0}_${ready ? 1 : 0}`;
      let rewTex = this.skinCache.get(rewCacheKey);
      if (!rewTex) {
        rewTex = BoardSkinBaker.bakeOrderRewardPill(cardW, rewardH, !!ord.isVip, ready);
        this.skinCache.set(rewCacheKey, rewTex);
      }
      const rewPad = 5;
      const rewBg = new Sprite(rewTex);
      rewBg.width = cardW + rewPad * 2;
      rewBg.height = rewardH + rewPad * 2;
      rewBg.x = -rewPad;
      rewBg.y = rewardY - rewPad;
      cardWrap.addChild(rewBg);

      const rewardRow = new Container();
      rewardRow.x = cardW / 2;
      rewardRow.y = rewardY + rewardH / 2;

      const coinSp = this.makeSprite('ui/ui_coin_single.png', 12);
      const rewTxt = new Text({
        text: formatOrderReward(finalCash),
        style: {
          fontFamily: FONT_STACK,
          fontSize: 10.5,
          fontWeight: '900',
          fill: 0x5c2d0c
        }
      });
      rewTxt.anchor.set(0, 0.5);

      const starSp = this.makeSprite('ui/ui_star.png', 12);
      const starTxt = new Text({
        text: `+${ord.stars}`,
        style: {
          fontFamily: FONT_STACK,
          fontSize: 10.5,
          fontWeight: '900',
          fill: 0xb85d00
        }
      });
      starTxt.anchor.set(0, 0.5);

      const coinPartW = 12 + 2 + rewTxt.width;
      const starPartW = 12 + 1.5 + starTxt.width;
      const midGap = 4;
      const totalRewW = coinPartW + midGap + starPartW;

      coinSp.x = -totalRewW / 2 + 6;
      coinSp.y = 0;
      rewTxt.x = coinSp.x + 8;
      rewTxt.y = -0.5;

      starSp.x = coinSp.x - 6 + coinPartW + midGap + 6;
      starSp.y = 0;
      starTxt.x = starSp.x + 7.5;
      starTxt.y = -0.5;

      rewardRow.addChild(coinSp, rewTxt, starSp, starTxt);
      if (totalRewW > cardW - 8) {
        rewardRow.scale.set((cardW - 8) / totalRewW);
      }
      cardWrap.addChild(rewardRow);

      // 4. 底部等比例果冻绿勾按钮 [✓] 或进度槽
      const actionCenterY = rewardY + rewardH + actionGap + actionH / 2;
      if (ready) {
        const checkBtn = new Container();
        checkBtn.x = cardW / 2;
        checkBtn.y = actionCenterY;
        const chkSp = this.makeSprite('ui/btn_check_green.png', actionH);
        checkBtn.addChild(chkSp);

        gsap.to(chkSp.scale, {
          x: chkSp.scale.x * 1.08,
          y: chkSp.scale.y * 1.08,
          duration: 0.65,
          yoyo: true,
          repeat: -1,
          ease: 'sine.inOut'
        });

        cardWrap.eventMode = 'static';
        cardWrap.cursor = 'pointer';
        cardWrap.on('pointerdown', () => {
          gsap.to(checkBtn.scale, { x: 0.9, y: 0.9, duration: 0.08, overwrite: 'auto' });
        });
        const relCheck = () => gsap.to(checkBtn.scale, { x: 1, y: 1, duration: 0.2, ease: 'back.out(2.2)', overwrite: 'auto' });
        cardWrap.on('pointerup', relCheck);
        cardWrap.on('pointerupoutside', relCheck);
        cardWrap.on('pointertap', () => {
          this.deliverOrderAnimated(idx, finalCash, cx + cardW / 2, orderCardY + orderH / 2, custWrap);
        });
        cardWrap.addChild(checkBtn);
      } else {
        const slotW = Math.max(44, cardW - 14);
        const slotH = Math.min(20, actionH - 2);
        const pKey = `pending_${slotW}_${slotH}`;
        let pTex = this.skinCache.get(pKey);
        if (!pTex) {
          pTex = BoardSkinBaker.bakePendingSlot(slotW, slotH);
          this.skinCache.set(pKey, pTex);
        }
        const pSlot = new Sprite(pTex);
        pSlot.anchor.set(0.5);
        pSlot.width = slotW + 4;
        pSlot.height = slotH + 4;
        pSlot.x = cardW / 2;
        pSlot.y = actionCenterY;
        cardWrap.addChild(pSlot);

        const progTxt = new Text({
          text: `${metCount}/${ord.reqs.length}`,
          style: {
            fontFamily: FONT_STACK,
            fontSize: 10.5,
            fontWeight: '800',
            fill: metCount > 0 ? 0x2f7c31 : 0x8b5e34
          }
        });
        progTxt.anchor.set(0.5);
        progTxt.x = cardW / 2;
        progTxt.y = actionCenterY - 0.5;
        cardWrap.addChild(progTxt);

        cardWrap.eventMode = 'static';
        cardWrap.cursor = 'pointer';
        cardWrap.on('pointerdown', () => {
          gsap.to(pSlot.scale, { x: 0.94, y: 0.94, duration: 0.08, overwrite: 'auto' });
        });
        const relSlot = () => gsap.to(pSlot.scale, { x: 1, y: 1, duration: 0.18, ease: 'back.out(2)', overwrite: 'auto' });
        cardWrap.on('pointerup', relSlot);
        cardWrap.on('pointerupoutside', relSlot);
        cardWrap.on('pointertap', () => {
          sound.uiClick();
          const missing = ord.reqs.find((r) => gameState.countAvailableItems(r.chain, r.lv) < 1) || ord.reqs[0];
          this.highlightOrderChainOnBoard(missing.chain, missing.lv);
        });
      }

      this.customerLayer.addChild(cardWrap);
    });
  }

  private highlightOrderChainOnBoard(chain: ChainKey, targetLv: number) {
    this.clearLastSold();
    this.previewTarget = { chain, lv: targetLv };
    // 优先脉冲棋盘上同链物品或对应生成器
    let pulsed = false;
    gameState.state.grid.forEach((cell, idx) => {
      if (!cell) return;
      const isSameChain = cell.type === 'item' && !cell.locked && cell.chain === chain;
      const isMatchingGen =
        cell.type === 'gen' &&
        (getGeneratorMeta(cell.genId).mainChain === chain || getGeneratorMeta(cell.genId).subChain === chain);
      if (isSameChain || isMatchingGen) {
        const n = this.nodeMap.get(idx);
        if (n) {
          gsap.fromTo(n.scale, { x: 0.9, y: 0.9 }, { x: 1.14, y: 1.14, duration: 0.22, yoyo: true, repeat: 3 });
          if (!pulsed) {
            this.selectedIdx = idx;
            pulsed = true;
          }
        }
      }
    });
    this.renderBottomDock({ chain, lv: targetLv });
  }

  /** 交付订单全套手游级爽感动画：棋盘单品飞入顾客卡 → 顾客欢呼 → 金币星星弧线飞入 HUD */
  private deliverOrderAnimated(
    orderIdx: number,
    finalCash: number,
    cardGlobalX: number,
    cardGlobalY: number,
    portraitNode: Container
  ) {
    if (this.activePopup) return;
    const ord = gameState.state.orders[orderIdx];
    if (!ord || !gameState.isOrderReady(ord)) return;

    sound.cashRegister();

    // 1. 扣除棋盘物品并生成飞行残影飞入顾客气泡卡
    ord.reqs.forEach((r, i) => {
      const pos = gameState.state.grid.findIndex(
        (c) => c && c.type === 'item' && !c.locked && c.chain === r.chain && c.lv === r.lv
      );
      if (pos !== -1) {
        const start = this.cellCenter(pos);
        const meta = getItemMeta(r.chain, r.lv);
        gameState.state.grid[pos] = null;
        if (this.selectedIdx === pos) this.selectedIdx = -1;

        const flyer = this.makeSprite(meta.asset, this.cellSize * 0.88);
        flyer.x = start.x;
        flyer.y = start.y;
        this.flyVfxLayer.addChild(flyer);

        gsap.to(flyer, {
          x: cardGlobalX,
          y: cardGlobalY - 16,
          duration: 0.26,
          delay: i * 0.05,
          ease: 'back.in(1.2)',
          onComplete: () => {
            flyer.destroy();
            this.spawnMergeSparkles(cardGlobalX, cardGlobalY - 12, 6);
          }
        });
      }
    });

    // 2. 顾客开心弹跳
    gsap.fromTo(
      portraitNode,
      { y: portraitNode.y },
      { y: portraitNode.y - 12, duration: 0.16, yoyo: true, repeat: 1, ease: 'power2.out' }
    );

    // 3. 结算经济与新顾客入场
    const fanGain = Math.round(500 * gameState.state.onlineLv * gameState.getFanMultiplier());
    gameState.state.cash += finalCash;
    gameState.state.stars += ord.stars;
    gameState.state.fans += fanGain;
    gameState.state.ordersCompleted += 1;
    const leveledUp = gameState.state.ordersCompleted % 4 === 0;
    if (leveledUp) {
      gameState.state.level += 1;
      window.setTimeout(() => sound.levelUp(), 220);
    }
    gameState.state.orders[orderIdx] = gameState.generateDynamicOrder();

    if (this.selectedIdx === -1 || !gameState.state.grid[this.selectedIdx]) {
      this.selectedIdx = this.findDefaultShowcaseIdx();
    }
    this.refreshHintPair();
    gameState.notify();

    // 4. 真实立体金币与星星精灵沿贝塞尔曲线飞入 HUD（仅升级或高额订单触发切表情，日常小单轻快弹跳）
    platform.vibrate('medium');
    if (leveledUp || ord.stars >= 2 || finalCash >= 5000) {
      this.flashBossMood('starry');
    } else if (this.heroineSprite) {
      gsap.fromTo(this.heroineSprite, { y: 0 }, { y: -4, duration: 0.13, yoyo: true, repeat: 1, ease: 'power2.out' });
    }
    this.callbacks.onResourceGain?.('cash', formatOrderReward(finalCash), cardGlobalX, cardGlobalY, 6);
    this.callbacks.onResourceGain?.('stars', `+${ord.stars}`, cardGlobalX, cardGlobalY - 12, Math.min(4, ord.stars + 1));

    window.setTimeout(() => {
      this.renderAll();
      this.callbacks.onStateChanged?.();
      this.callbacks.onDeliverOrder?.();
    }, 240);
  }

  /** 3. 核心 7x9 二奢棋盘精灵层（100% 纯净美术贴图，0 文字狗皮膏药！） */
  public renderItems(spawnFrom?: { fromIdx: number; toIdx: number }) {
    killTweensTree(this.glowUnderLayer);
    killTweensTree(this.itemLayer);
    this.glowUnderLayer.removeChildren();
    this.itemLayer.removeChildren();
    this.nodeMap.clear();
    this.rotatingHalos = [];

    const s = this.cellSize;

    // 3.1 选中格香槟金四角游标（仅在玩家主动点击单品后浮现，保持开屏中央双包纯净对称！）
    if (this.userSelected && this.selectedIdx >= 0 && gameState.state.grid[this.selectedIdx]) {
      const selTex = this.skinCache.get('sel_cursor');
      if (selTex) {
        const cur = new Sprite(selTex);
        cur.anchor.set(0.5);
        cur.width = s;
        cur.height = s;
        const center = this.cellCenter(this.selectedIdx);
        cur.x = center.x;
        cur.y = center.y;
        this.glowUnderLayer.addChild(cur);
      }
    }

    // 3.2 拖拽悬停可合成目标背光 OR 居中高光成对物品暖金星芒背光（复刻 05 概念图视觉中心！）
    const bloomTex = this.skinCache.get('golden_bloom');
    if (bloomTex) {
      if (this.hoverMergeIdx >= 0) {
        const hc = this.cellCenter(this.hoverMergeIdx);
        const bl = new Sprite(bloomTex);
        bl.anchor.set(0.5);
        bl.width = s * 2.45;
        bl.height = s * 2.45;
        bl.x = hc.x;
        bl.y = hc.y;
        this.glowUnderLayer.addChild(bl);
        this.rotatingHalos.push(bl);
      } else if (this.hintPair && !this.dragInfo) {
        const [a, b] = this.hintPair;
        if (gameState.state.grid[a] && gameState.state.grid[b]) {
          const ca = this.cellCenter(a);
          const cb = this.cellCenter(b);
          const dist = Math.hypot(ca.x - cb.x, ca.y - cb.y);
          if (dist <= s * 1.6) {
            // 相邻成对物品共享一片绚烂暖金星芒场（1:1 概念图中央双菱格包效果！）
            const midGlow = new Sprite(bloomTex);
            midGlow.anchor.set(0.5);
            midGlow.width = s * 3.05;
            midGlow.height = s * 2.7;
            midGlow.x = (ca.x + cb.x) / 2;
            midGlow.y = (ca.y + cb.y) / 2;
            midGlow.alpha = 0.95;
            this.glowUnderLayer.addChild(midGlow);
            this.rotatingHalos.push(midGlow);

            // 点缀 5 枚错落闪烁四角金星（复刻概念图中央璀璨金星环绕）
            const offsets = [
              [-s * 0.76, -s * 0.44, 15],
              [s * 0.78, -s * 0.36, 13],
              [-s * 0.52, s * 0.52, 12],
              [s * 0.56, s * 0.48, 13],
              [0, -s * 0.60, 11]
            ];
            offsets.forEach(([ox, oy, sz], idx) => {
              const st = this.makeSprite('items/star_sparkle_3d.png', sz);
              st.x = midGlow.x + ox;
              st.y = midGlow.y + oy;
              this.glowUnderLayer.addChild(st);
              gsap.to(st.scale, {
                x: st.scale.x * 0.45,
                y: st.scale.y * 0.45,
                duration: 0.8 + idx * 0.2,
                yoyo: true,
                repeat: -1,
                ease: 'sine.inOut'
              });
            });
          }
        }
      }
    }

    // 收集当前订单所需的单品 key
    const neededKeys = new Set<string>();
    gameState.state.orders.forEach((o) => {
      o.reqs.forEach((r) => neededKeys.add(`${r.chain}:${r.lv}`));
    });

    // 3.3 逐格构建高精度单品节点
    gameState.state.grid.forEach((cell, idx) => {
      if (!cell) return;
      const node = this.buildCellNode(cell, idx, neededKeys);
      const center = this.cellCenter(idx);
      node.x = center.x;
      node.y = center.y;

      // 如果是相邻居中成对提示项，给予概念图同款微倾呼应角度（-6° / +6°）
      if (this.hintPair && !this.dragInfo) {
        const [ha, hb] = this.hintPair;
        const ca = this.cellCenter(ha);
        const cb = this.cellCenter(hb);
        if (Math.hypot(ca.x - cb.x, ca.y - cb.y) <= s * 1.5) {
          if (idx === ha) node.rotation = -0.09;
          if (idx === hb) node.rotation = 0.09;
        }
      }

      this.itemLayer.addChild(node);
      this.nodeMap.set(idx, node);

      // 生成器抛物线果冻喷射动画
      if (spawnFrom && spawnFrom.toIdx === idx) {
        const src = this.cellCenter(spawnFrom.fromIdx);
        const prog = { t: 0 };
        const ctrlX = (src.x + center.x) / 2;
        const ctrlY = Math.min(src.y, center.y) - 42;
        node.scale.set(0.28);
        gsap.to(node.scale, { x: 1, y: 1, duration: 0.3, ease: 'back.out(2.1)' });
        gsap.to(prog, {
          t: 1,
          duration: 0.27,
          ease: 'power2.out',
          onUpdate: () => {
            const t = prog.t;
            const inv = 1 - t;
            node.x = inv * inv * src.x + 2 * inv * t * ctrlX + t * t * center.x;
            node.y = inv * inv * src.y + 2 * inv * t * ctrlY + t * t * center.y;
          }
        });
      }
    });

    // 3.4 拖拽悬停可合成目标格：呼吸吸附放大 + 下一级进化预览徽章（Anticipation）
    if (this.hoverMergeIdx >= 0 && this.dragInfo) {
      const hoverNode = this.nodeMap.get(this.hoverMergeIdx);
      const dstCell = gameState.state.grid[this.hoverMergeIdx];
      if (hoverNode && dstCell && dstCell.type === 'item' && dstCell.lv < CHAINS[dstCell.chain].length) {
        gsap.to(hoverNode.scale, {
          x: 1.13,
          y: 1.13,
          duration: 0.22,
          yoyo: true,
          repeat: -1,
          ease: 'sine.inOut'
        });
        const hc = this.cellCenter(this.hoverMergeIdx);
        const nextMeta = getItemMeta(dstCell.chain, dstCell.lv + 1);
        const preview = new Container();
        preview.x = hc.x;
        preview.y = Math.max(this.boardY + 18, hc.y - s * 0.66);
        const pBg = new Graphics();
        pBg.roundRect(-24, -15, 48, 30, 15).fill(0xfff9e6).stroke({ width: 2, color: 0xf0aa28 });
        const pIco = this.makeSprite(nextMeta.asset, 22);
        pIco.x = -9;
        const pLv = new Text({
          text: `L${dstCell.lv + 1}`,
          style: { fontFamily: FONT_STACK, fontSize: 9.5, fontWeight: '900', fill: 0x7c3e08 }
        });
        pLv.anchor.set(0.5);
        pLv.x = 12;
        preview.addChild(pBg, pIco, pLv);
        this.itemLayer.addChild(preview);
      }
    }
  }

  private buildCellNode(cell: CellData, _idx: number, neededKeys: Set<string>): Container {
    const cont = new Container();
    const s = this.cellSize;

    // A. 外圈四角《Gossip Harbor》蛛网木箱金锁（邻格合成自动震碎！）
    if (cell.type === 'item' && cell.crate) {
      const crateSp = this.makeSprite('ui/board_crate_lock.png', s * 0.96);
      cont.addChild(crateSp);
      return cont;
    }

    // 真实接地椭圆软阴影
    const shadow = new Graphics();
    shadow.ellipse(0, s * 0.33, s * 0.31, s * 0.09).fill({ color: 0x593211, alpha: 0.22 });
    cont.addChild(shadow);

    // B. 奢品生成器宝箱（暖金背光 + 宝箱主体 + 右下立体闪电标）
    if (cell.type === 'gen') {
      const meta = getGeneratorMeta(cell.genId);
      const bloom = this.skinCache.get('golden_bloom');
      if (bloom) {
        const aura = new Sprite(bloom);
        aura.anchor.set(0.5);
        aura.width = s * 1.25;
        aura.height = s * 1.25;
        aura.alpha = 0.72;
        cont.addChild(aura);
      }

      const genAsset = cell.genId === 'gen_bag' ? 'ui/gen_energy_chest.png' : meta.asset;
      const chest = this.makeSprite(genAsset, s * 0.88);
      cont.addChild(chest);

      const bolt = this.makeSprite('ui/ui_energy.png', s * 0.42);
      bolt.x = s * 0.28;
      bolt.y = s * 0.27;
      cont.addChild(bolt);
      return cont;
    }

    // C. 紫光假货刺客（柔和径向紫光呼吸晕 + 立体紫光手电角标，消除生硬圆饼！）
    if (cell.type === 'fake') {
      const vTex = this.skinCache.get('violet_bloom');
      if (vTex) {
        const uvHalo = new Sprite(vTex);
        uvHalo.anchor.set(0.5);
        uvHalo.width = s * 1.25;
        uvHalo.height = s * 1.25;
        cont.addChild(uvHalo);
        gsap.to(uvHalo.scale, {
          x: uvHalo.scale.x * 1.14,
          y: uvHalo.scale.y * 1.14,
          duration: 0.85,
          yoyo: true,
          repeat: -1,
          ease: 'sine.inOut'
        });
      }

      const fakeSp = this.makeSprite('items/item_fake_bag.png', s * 0.82);
      cont.addChild(fakeSp);

      const torch = this.makeSprite('ui/ui_uv_torch.png', s * 0.38);
      torch.x = s * 0.27;
      torch.y = -s * 0.25;
      cont.addChild(torch);
      return cont;
    }

    // D. 晶莹虹彩惊喜泡泡（无“📺白嫖”文字框！）
    if (cell.type === 'bubble') {
      const meta = getItemMeta(cell.chain, cell.lv);
      const inner = this.makeSprite(meta.asset, s * 0.66);
      cont.addChild(inner);

      const orbTex = this.skinCache.get('bubble_orb');
      if (orbTex) {
        const orb = new Sprite(orbTex);
        orb.anchor.set(0.5);
        orb.width = s * 0.94;
        orb.height = s * 0.94;
        cont.addChild(orb);
      }
      gsap.to(cont, { y: cont.y - 3.5, duration: 1.1, yoyo: true, repeat: -1, ease: 'sine.inOut' });
      return cont;
    }

    // E. 常规与蛛网封印奢品单品
    const meta = getItemMeta(cell.chain, cell.lv);

    // 视觉阶梯强化：Lv.4~7 经典大牌带柔和暖金底光；Lv.8~11 顶级 UR 带流光金边 + 旋转星芒 + 呼吸四角星
    if (!cell.locked && cell.lv >= 8) {
      const bloom = this.skinCache.get('golden_bloom');
      if (bloom) {
        const urGlow = new Sprite(bloom);
        urGlow.anchor.set(0.5);
        urGlow.width = s * 1.42;
        urGlow.height = s * 1.42;
        urGlow.alpha = 0.88;
        cont.addChild(urGlow);
        this.rotatingHalos.push(urGlow);
      }
      const rim = new Graphics();
      rim.roundRect(-s * 0.44, -s * 0.44, s * 0.88, s * 0.88, 9)
        .stroke({ width: 2, color: 0xf7c948, alpha: 0.82 });
      cont.addChild(rim);
    } else if (!cell.locked && cell.lv >= 4) {
      const bloom = this.skinCache.get('golden_bloom');
      if (bloom) {
        const midGlow = new Sprite(bloom);
        midGlow.anchor.set(0.5);
        midGlow.width = s * 1.06;
        midGlow.height = s * 1.06;
        midGlow.alpha = 0.30;
        cont.addChild(midGlow);
      }
    }

    const icon = this.makeSprite(meta.asset, s * 0.86);
    if (cell.locked) {
      icon.alpha = 0.72;
      icon.tint = 0xeadbc5;
    }
    cont.addChild(icon);

    if (!cell.locked && cell.lv >= 8) {
      const starA = this.makeSprite('items/star_sparkle_3d.png', s * 0.28);
      starA.x = -s * 0.32;
      starA.y = -s * 0.30;
      const starB = this.makeSprite('items/star_sparkle_3d.png', s * 0.22);
      starB.x = s * 0.30;
      starB.y = s * 0.28;
      cont.addChild(starA, starB);
      gsap.to(starA, { alpha: 0.35, duration: 0.85, yoyo: true, repeat: -1, ease: 'sine.inOut' });
      gsap.to(starB, { alpha: 0.35, duration: 1.05, delay: 0.35, yoyo: true, repeat: -1, ease: 'sine.inOut' });
    }

    if (cell.locked) {
      // 丝缕半透明蛛网罩 + 右下角饱满立体黄金挂锁
      const veilTex = this.skinCache.get('cobweb_veil');
      if (veilTex) {
        const veil = new Sprite(veilTex);
        veil.anchor.set(0.5);
        veil.width = s * 0.94;
        veil.height = s * 0.94;
        cont.addChild(veil);
      }
      const lockSp = this.makeSprite('ui/board_padlock.png', s * 0.38);
      lockSp.x = s * 0.28;
      lockSp.y = s * 0.28;
      cont.addChild(lockSp);
    } else if (neededKeys.has(`${cell.chain}:${cell.lv}`)) {
      // 订单满足微绿勾角标（精致克制，位于右上角）
      const badge = new Graphics();
      badge.circle(s * 0.3, -s * 0.3, 7.5).fill(0x2fb344).stroke({ width: 1.6, color: 0xffffff });
      cont.addChild(badge);
      const ck = new Text({ text: '✓', style: { fontFamily: FONT_STACK, fontSize: 9.5, fontWeight: '900', fill: 0xffffff } });
      ck.anchor.set(0.5);
      ck.x = s * 0.3;
      ck.y = -s * 0.3 - 0.5;
      cont.addChild(ck);
    }

    return cont;
  }

  /** 4. 底部三段式厚涂奶油金船坞栏（1:1 概念图：左店铺方钮 + 中物品铭牌 + 右保险柜方钮） */
  private renderBottomDock(previewOverride?: { chain: ChainKey; lv: number }) {
    killTweensTree(this.dockLayer);
    this.dockLayer.removeChildren();
    const s = gameState.state;

    const btnSize = 64;
    const marginX = this.boardX;
    const gap = 9;
    const plaqueW = this.boardW - btnSize * 2 - gap * 2;
    const y = this.dockY;

    const sqKey = `dock_sq_${btnSize}`;
    let sqTex = this.skinCache.get(sqKey);
    if (!sqTex) {
      sqTex = BoardSkinBaker.bakeDockPanel(btnSize, btnSize, 17);
      this.skinCache.set(sqKey, sqTex);
    }

    // 4.1 左按钮：返回店铺大堂（新手前期未解锁时呈温和锁态）
    const lobbyUnlocked = gameState.isFeatureUnlocked('lobby');
    const shopBtn = new Container();
    shopBtn.x = marginX + btnSize / 2;
    shopBtn.y = y + btnSize / 2;
    shopBtn.pivot.set(btnSize / 2, btnSize / 2);
    const shopBg = new Sprite(sqTex);
    shopBg.width = btnSize + 14;
    shopBg.height = btnSize + 14;
    shopBg.x = -7;
    shopBg.y = -7;
    shopBtn.addChild(shopBg);

    const shopIco = this.makeSprite('ui/ui_home_shop.png', 46);
    shopIco.x = btnSize / 2;
    shopIco.y = btnSize / 2;
    if (!lobbyUnlocked) shopIco.alpha = 0.4;
    shopBtn.addChild(shopIco);

    if (!lobbyUnlocked) {
      const lockIco = this.makeSprite('ui/board_padlock.png', 24);
      lockIco.x = btnSize - 13;
      lockIco.y = btnSize - 13;
      shopBtn.addChild(lockIco);
    } else {
      // 若有口碑星星且已达到下一幕装修或剧情门槛，右上角点缀红点星标
      const nextStory = STORY_CHAPTERS[s.storyIdx];
      const needRenovate = s.builtFurniture.length < 4 && s.stars >= 1;
      if ((nextStory && s.stars >= nextStory.costStars) || needRenovate) {
        const dot = new Graphics();
        dot.circle(btnSize - 4, 5, 8).fill(0xe03131).stroke({ width: 1.8, color: 0xfff8eb });
        shopBtn.addChild(dot);
        const stNum = new Text({
          text: String(s.stars),
          style: { fontFamily: FONT_STACK, fontSize: 9.5, fontWeight: '900', fill: 0xffffff }
        });
        stNum.anchor.set(0.5);
        stNum.x = btnSize - 4;
        stNum.y = 4.5;
        shopBtn.addChild(stNum);
      }
    }

    attachPressFeedback(shopBtn, {
      scaleDown: 0.92,
      onTap: () => {
        if (!gameState.isFeatureUnlocked('lobby')) {
          sound.error();
          shakeNode(shopBtn, 3);
          this.callbacks.onLockedFeatureTap?.('lobby');
          return;
        }
        sound.uiClick();
        this.callbacks.onGoLobby();
      }
    });
    this.shopBtnNode = shopBtn;
    this.shopBtnPos = { x: marginX + btnSize / 2, y: y + btnSize / 2 };
    this.shopBtnRect = { x: marginX, y, w: btnSize, h: btnSize };
    this.dockLayer.addChild(shopBtn);

    // 4.2 中央：当前选中奢品详情铭牌（完全对标概念图 [图标] Lv.4 名称 + 右上 (i)）
    const plaqueX = marginX + btnSize + gap;
    const plKey = `dock_pl_${plaqueW}_${btnSize}`;
    let plTex = this.skinCache.get(plKey);
    if (!plTex) {
      plTex = BoardSkinBaker.bakeDockPanel(plaqueW, btnSize, 17);
      this.skinCache.set(plKey, plTex);
    }

    const plaque = new Container();
    plaque.x = plaqueX;
    plaque.y = y;
    const plBg = new Sprite(plTex);
    plBg.width = plaqueW + 14;
    plBg.height = btnSize + 14;
    plBg.x = -7;
    plBg.y = -7;
    plaque.addChild(plBg);

    const activePreview = previewOverride ?? this.previewTarget;

    // 若处于“刚回收可撤销”保护期，原位展示无损撤销条，彻底杜绝误卖高等级奢品！
    if (this.lastSold && !activePreview) {
      const soldItem = this.lastSold.item;
      const soldMeta = soldItem.type === 'item' ? getItemMeta(soldItem.chain, soldItem.lv) : getItemMeta('bag', 1);
      const thumb = this.makeSprite(soldMeta.asset, 40);
      thumb.x = 30;
      thumb.y = btnSize / 2;
      thumb.alpha = 0.55;
      plaque.addChild(thumb);

      const undoMaxW = Math.max(78, plaqueW - 56 - 68);
      const titleTxt = new Text({
        text: `已回收 +${formatCash(this.lastSold.cashGain)}`,
        style: { fontFamily: FONT_STACK, fontSize: 13, fontWeight: '900', fill: 0x54290b }
      });
      if (titleTxt.width > undoMaxW) titleTxt.scale.set(undoMaxW / titleTxt.width);
      titleTxt.anchor.set(0, 0.5);
      titleTxt.x = 54;
      titleTxt.y = btnSize / 2 - 8;
      plaque.addChild(titleTxt);

      const subTxt = new Text({
        text: '点右侧可无损撤销还原',
        style: { fontFamily: FONT_STACK, fontSize: 10, fontWeight: '700', fill: 0x2b8a3e }
      });
      if (subTxt.width > undoMaxW) subTxt.scale.set(undoMaxW / subTxt.width);
      subTxt.anchor.set(0, 0.5);
      subTxt.x = 54;
      subTxt.y = btnSize / 2 + 10;
      plaque.addChild(subTxt);

      const undoBtn = createJuicyButton({
        w: 54,
        h: 30,
        label: '撤销',
        tone: 'green',
        skinCache: this.skinCache,
        fontSize: 11.5,
        minHitSize: 40,
        onTap: () => this.undoLastSell()
      });
      undoBtn.x = plaqueW - 34;
      undoBtn.y = btnSize / 2;
      plaque.addChild(undoBtn);
    } else {
      const cell = activePreview
        ? ({ type: 'item', chain: activePreview.chain, lv: activePreview.lv } as CellData)
        : this.selectedIdx >= 0
          ? s.grid[this.selectedIdx]
          : null;

      let thumbAsset = 'items/bag_04.png';
      let mainTitle = 'Lv.4 普拉哒腋下包';
      let subHint = '轻触棋盘单品 · 点此查图鉴';
      let subColor = 0x8b5d33;
      let infoChain: ChainKey | null = 'bag';
      let infoLv = 1;
      let canSell = false;
      let canCareMinigame = false;
      let sellCoins = 0;

      const vaultUnlockedNow = gameState.isFeatureUnlocked('vault');
      const neededKeys = new Set<string>();
      s.orders.forEach((o) => o.reqs.forEach((r) => neededKeys.add(`${r.chain}:${r.lv}`)));

      if (cell) {
        if (cell.type === 'gen') {
          const g = getGeneratorMeta(cell.genId);
          thumbAsset = cell.genId === 'gen_bag' ? 'ui/gen_energy_chest.png' : g.asset;
          mainTitle = g.name;
          const mainShort = CODEX_CHAIN_META[g.mainChain].short;
          subHint = g.subChain
            ? `1体力产${mainShort} · 伴生${CODEX_CHAIN_META[g.subChain].short}`
            : `1体力产出${mainShort}链单品`;
          infoChain = g.mainChain;
          infoLv = Math.max(1, gameState.getHighestOwnedLv(g.mainChain));
        } else if (cell.type === 'fake') {
          thumbAsset = 'items/item_fake_bag.png';
          mainTitle = '疑似高仿问题包';
          subHint = '点击鉴真打假，赢金币与 +1 星';
          infoChain = null;
        } else if (cell.type === 'bubble') {
          const m = getItemMeta(cell.chain, cell.lv);
          thumbAsset = m.asset;
          mainTitle = `泡泡 · Lv.${cell.lv} ${m.name}`;
          subHint = '点击泡泡免费开启同款奢品';
          infoChain = cell.chain;
          infoLv = cell.lv;
        } else if (cell.type === 'item') {
          const m = getItemMeta(cell.chain, cell.lv);
          if (cell.crate) {
            thumbAsset = 'ui/board_crate_lock.png';
            mainTitle = '尘封奢品木箱';
            subHint = '在紧邻格子合成任意物品震碎';
            infoChain = null; // 不剧透未拆封木箱内物品
          } else if (cell.locked) {
            thumbAsset = m.asset;
            mainTitle = `Lv.${cell.lv} ${m.name}`;
            infoChain = cell.chain;
            infoLv = cell.lv;
            canCareMinigame = !activePreview && !gameState.isTutorialActive();
            subHint = canCareMinigame ? '点右侧软刷擦亮翻新解锁！' : '拖入同款单品破除蛛网锁';
          } else {
            thumbAsset = m.asset;
            mainTitle = `Lv.${cell.lv} ${m.name}`;
            infoChain = cell.chain;
            infoLv = cell.lv;
            sellCoins = Math.max(20, Math.round((m.val / 10) * 0.4));
            const isMax = cell.lv >= CHAINS[cell.chain].length;
            const isOrderNeed = neededKeys.has(`${cell.chain}:${cell.lv}`);
            canSell = this.userSelected && !activePreview && !gameState.isTutorialActive();

            if (activePreview) {
              subHint = '订单需求单品 · 点此查进化链';
              subColor = 0x2b8a3e;
            } else if (!this.userSelected) {
              subHint = '点此查看全套二奢进化图鉴';
            } else if (isOrderNeed) {
              subHint = '顾客急需单品 · 可直接交付';
              subColor = 0x2b8a3e;
            } else if (isMax) {
              subHint = vaultUnlockedNow ? '顶奢满级 · 可拖入保险柜' : '该系列最高等级顶奢藏品';
              subColor = 0xb45309;
            } else {
              subHint = vaultUnlockedNow ? `回收 +${formatCash(sellCoins)} · 可拖入柜` : `回收 +${formatCash(sellCoins)}`;
            }
          }
        }
      }

      // 左侧高清奢品缩略图
      const thumb = this.makeSprite(thumbAsset, 44);
      thumb.x = 30;
      thumb.y = btnSize / 2;
      plaque.addChild(thumb);

      // 中部厚重深棕主标题 + 温润副文案（释放右侧双图标挤压空间，标题不再变形）
      const rightActionPad = canSell ? 64 : canCareMinigame ? 44 : 28;
      const maxTextW = Math.max(84, plaqueW - 56 - rightActionPad);

      const titleTxt = new Text({
        text: mainTitle,
        style: {
          fontFamily: FONT_STACK,
          fontSize: 13.5,
          fontWeight: '900',
          fill: 0x54290b
        }
      });
      if (titleTxt.width > maxTextW) {
        titleTxt.scale.set(maxTextW / titleTxt.width);
      }
      titleTxt.anchor.set(0, 0.5);
      titleTxt.x = 56;
      titleTxt.y = subHint ? btnSize / 2 - 8 : btnSize / 2;
      plaque.addChild(titleTxt);

      if (subHint) {
        const subTxt = new Text({
          text: subHint,
          style: {
            fontFamily: FONT_STACK,
            fontSize: 10,
            fontWeight: '700',
            fill: subColor
          }
        });
        if (subTxt.width > maxTextW) {
          subTxt.scale.set(maxTextW / subTxt.width);
        }
        subTxt.anchor.set(0, 0.5);
        subTxt.x = 56;
        subTxt.y = btnSize / 2 + 10;
        plaque.addChild(subTxt);
      }

      // 左侧+中部整块主体作为大热区打开进化图鉴，彻底解决 (i) 与右侧回收按钮误触冲突！
      if (infoChain) {
        const tapChain = infoChain;
        const tapLv = infoLv;
        const isOrderPreview = !!activePreview;
        const infoZoneW = plaqueW - (canSell ? 64 : canCareMinigame ? 44 : 0);

        const infoHit = new Container();
        infoHit.label = 'qa:boardInfoBtn';
        infoHit.hitArea = new Rectangle(0, 0, Math.max(80, infoZoneW), btnSize);
        attachPressFeedback(infoHit, {
          scaleDown: 0.99,
          onTap: () => {
            sound.uiClick();
            this.openCodexPopup({
              chain: tapChain,
              selectedLv: tapLv,
              focusChain: isOrderPreview ? undefined : tapChain,
              focusLv: isOrderPreview ? undefined : tapLv,
              targetChain: isOrderPreview ? tapChain : undefined,
              targetLv: isOrderPreview ? tapLv : undefined
            });
          }
        });
        plaque.addChild(infoHit);

        // 右上角圆润 (i) 图标视觉标识 + 未领图鉴奖励小红点（点击整个铭牌主区均可打开图鉴）
        const infoBtn = this.makeSprite('ui/ui_info_i.png', 19);
        infoBtn.x = canSell || canCareMinigame ? plaqueW - 14 : plaqueW - 15;
        infoBtn.y = 13;
        plaque.addChild(infoBtn);

        const unclaimed = gameState.getUnclaimedCodexCount();
        if (unclaimed > 0) {
          const rDot = new Graphics();
          rDot.circle(infoBtn.x + 7, infoBtn.y - 7, 5).fill(0xe03131).stroke({ width: 1.4, color: 0xfff8eb });
          plaque.addChild(rDot);
        }
      }

      // 当选中战损蛛网锁单品时，右侧提供【马毛软刷】进入奢护翻新
      if (canCareMinigame && cell && cell.type === 'item') {
        const brushBtn = this.makeSprite('ui/care_tool_brush.png', 28);
        brushBtn.label = 'qa:boardBrushBtn';
        brushBtn.x = plaqueW - 22;
        brushBtn.y = btnSize - 18;
        attachPressFeedback(brushBtn, {
          scaleDown: 0.88,
          baseScale: brushBtn.scale.x,
          stopPropagation: true,
          onTap: () => {
            sound.uiClick();
            this.callbacks.onRequestCareMinigame?.(this.selectedIdx, cell.chain, cell.lv);
          }
        });
        plaque.addChild(brushBtn);
      }

      // 当选中可自由移动单品时，右侧底部提供 3D 果冻【回收】吊牌按钮（语义明确、带原位撤销保护）
      if (canSell) {
        const sellBtn = createJuicyButton({
          w: 54,
          h: 24,
          label: '回收',
          tone: 'gold',
          skinCache: this.skinCache,
          textures: this.textures,
          iconKey: 'ui/ui_sell_tag.png',
          iconSize: 14,
          fontSize: 10,
          stopPropagation: true,
          minHitSize: 38,
          labelId: 'qa:boardSellBtn',
          onTap: () => {
            this.sellSelectedItem(sellCoins);
          }
        });
        sellBtn.x = plaqueW - 31;
        sellBtn.y = btnSize - 17;
        plaque.addChild(sellBtn);
      }
    }

    this.dockLayer.addChild(plaque);

    // 4.3 右按钮：真皮二奢保险柜（完成新手营业引导后解锁，支持直接拖拽单品松手存入！）
    const vaultUnlocked = gameState.isFeatureUnlocked('vault');
    const vaultX = plaqueX + plaqueW + gap;
    const vaultBtn = new Container();
    vaultBtn.x = vaultX + btnSize / 2;
    vaultBtn.y = y + btnSize / 2;
    vaultBtn.pivot.set(btnSize / 2, btnSize / 2);
    const vaultBg = new Sprite(sqTex);
    vaultBg.width = btnSize + 14;
    vaultBg.height = btnSize + 14;
    vaultBg.x = -7;
    vaultBg.y = -7;
    vaultBtn.addChild(vaultBg);

    if (this.hoverVault && vaultUnlocked) {
      const hi = new Graphics();
      hi.roundRect(-2, -2, btnSize + 4, btnSize + 4, 18).stroke({ width: 3, color: 0xf59f00 });
      vaultBtn.addChild(hi);
      vaultBtn.scale.set(1.1);
    }

    const vaultIco = this.makeSprite(
      this.hoverVault && vaultUnlocked ? 'ui/ui_store_in.png' : 'ui/ui_vault_box.png',
      46
    );
    vaultIco.x = btnSize / 2;
    vaultIco.y = btnSize / 2;
    if (!vaultUnlocked) vaultIco.alpha = 0.4;
    vaultBtn.addChild(vaultIco);

    if (!vaultUnlocked) {
      const lockIco = this.makeSprite('ui/board_padlock.png', 24);
      lockIco.x = btnSize - 13;
      lockIco.y = btnSize - 13;
      vaultBtn.addChild(lockIco);
    } else {
      const usedVault = s.storage.filter(Boolean).length;
      if (usedVault > 0) {
        const cntPill = new Graphics();
        cntPill.roundRect(btnSize - 28, 4, 24, 15, 7.5).fill(0x6c3d18).stroke({ width: 1.4, color: 0xfff3d1 });
        vaultBtn.addChild(cntPill);
        const cntTxt = new Text({
          text: `${usedVault}/${s.storageCap}`,
          style: { fontFamily: FONT_STACK, fontSize: 9, fontWeight: '900', fill: 0xfff8e7 }
        });
        cntTxt.anchor.set(0.5);
        cntTxt.x = btnSize - 16;
        cntTxt.y = 11.5;
        vaultBtn.addChild(cntTxt);
      }
    }

    attachPressFeedback(vaultBtn, {
      scaleDown: 0.92,
      baseScale: this.hoverVault && vaultUnlocked ? 1.1 : 1,
      onTap: () => {
        if (!gameState.isFeatureUnlocked('vault')) {
          sound.error();
          shakeNode(vaultBtn, 3);
          this.callbacks.onLockedFeatureTap?.('vault');
          return;
        }
        sound.uiClick();
        this.openPopup('vault');
      }
    });
    this.vaultBtnNode = vaultBtn;
    this.vaultBtnRect = { x: vaultX, y, w: btnSize, h: btnSize };
    this.dockLayer.addChild(vaultBtn);
  }

  private storeCellToVault(cellIdx: number) {
    if (cellIdx < 0) return;
    if (!gameState.isFeatureUnlocked('vault')) {
      sound.error();
      this.callbacks.onLockedFeatureTap?.('vault');
      return;
    }
    const s = gameState.state;
    const cell = s.grid[cellIdx];
    if (!cell || cell.type !== 'item' || cell.locked) return;

    const slot = s.storage.findIndex((x) => x === null);
    if (slot === -1) {
      sound.error();
      this.callbacks.onToast?.('保险柜已满，请先取出藏品再存入');
      this.openPopup('vault');
      return;
    }

    this.clearLastSold();
    this.previewTarget = null;
    const fromCenter = this.cellCenter(cellIdx);
    const meta = getItemMeta(cell.chain, cell.lv);
    s.storage[slot] = cell;
    s.grid[cellIdx] = null;
    this.selectedIdx = this.findDefaultShowcaseIdx();
    this.refreshHintPair();
    sound.vaultStore();
    gameState.notify();

    // 飞入右下角保险柜动画
    const vaultCenterX = this.boardX + this.boardW - 32;
    const vaultCenterY = this.dockY + 32;
    const flyer = this.makeSprite(meta.asset, this.cellSize * 0.8);
    flyer.x = fromCenter.x;
    flyer.y = fromCenter.y;
    this.flyVfxLayer.addChild(flyer);
    gsap.to(flyer, {
      x: vaultCenterX,
      y: vaultCenterY,
      scaleX: 0.3,
      scaleY: 0.3,
      duration: 0.28,
      ease: 'power2.in',
      onComplete: () => {
        flyer.destroy();
        this.renderAll();
      }
    });
    this.renderAll();
  }

  private clearLastSold() {
    if (this.lastSold?.timer) {
      window.clearTimeout(this.lastSold.timer);
    }
    this.lastSold = null;
  }

  private sellSelectedItem(cashGain: number) {
    if (this.selectedIdx < 0) return;
    const s = gameState.state;
    const sellIdx = this.selectedIdx;
    const cell = s.grid[sellIdx];
    if (!cell || cell.type !== 'item' || cell.locked) return;

    this.clearLastSold();
    this.previewTarget = null;
    const fromCenter = this.cellCenter(sellIdx);
    s.grid[sellIdx] = null;
    s.cash += cashGain;
    this.selectedIdx = this.findDefaultShowcaseIdx();
    this.refreshHintPair();
    sound.cashRegister();
    gameState.notify();

    const timer = window.setTimeout(() => {
      this.lastSold = null;
      this.renderBottomDock();
    }, 5000);
    this.lastSold = { idx: sellIdx, item: { ...cell }, cashGain, timer };

    this.callbacks.onResourceGain?.('cash', `+${formatCash(cashGain)}`, fromCenter.x, fromCenter.y, 4);
    this.renderAll();
  }

  private undoLastSell() {
    if (!this.lastSold) return;
    const { idx, item, cashGain } = this.lastSold;
    const s = gameState.state;
    const targetIdx = !s.grid[idx] ? idx : gameState.findNearestEmpty(idx);
    if (targetIdx === -1) {
      sound.error();
      this.callbacks.onToast?.('棋盘已满，无法撤销回收');
      this.clearLastSold();
      this.renderBottomDock();
      return;
    }

    this.clearLastSold();
    s.grid[targetIdx] = item;
    s.cash = Math.max(0, s.cash - cashGain);
    this.selectedIdx = targetIdx;
    this.userSelected = true;
    this.refreshHintPair();
    sound.genPop();
    gameState.notify();
    this.renderAll();

    const restoredNode = this.nodeMap.get(targetIdx);
    if (restoredNode) {
      gsap.fromTo(restoredNode.scale, { x: 0.35, y: 0.35 }, { x: 1, y: 1, duration: 0.28, ease: 'back.out(2.2)' });
    }
    const rc = this.cellCenter(targetIdx);
    this.spawnMergeSparkles(rc.x, rc.y, 7);
  }

  private grantEnergyReward(amount: number) {
    gameState.state.energy = Math.min(gameState.state.maxEnergy, gameState.state.energy + amount);
    sound.renovateMagic();
    gameState.notify();
    this.callbacks.onResourceGain?.('energy', `+${amount}`, this.screenW / 2, this.screenH / 2, 5);
    this.closePopup(false);
    this.renderAll();
    this.callbacks.onStateChanged?.();
  }

  private openEnergyRefillFlow() {
    platform.showRewardedAd(
      'tt_ad_luxury_reward',
      () => this.grantEnergyReward(50),
      () => this.openPopup('energy')
    );
  }

  // ==================== 游戏内原生厚涂弹窗（0 网页白框！） ====================
  private openCodexPopup(state: CodexViewState) {
    this.codexState = state;
    this.openPopup('chain');
  }

  private openPopup(kind: 'vault' | 'chain' | 'energy' | 'bubble') {
    this.activePopup = kind;
    this.renderActivePopup(true);
  }

  private closePopup(animated = false) {
    this.activePopup = null;
    if (animated && this.popupDialogNode) {
      const d = this.popupDialogNode;
      const m = this.popupMaskNode;
      this.popupDialogNode = null;
      this.popupMaskNode = null;
      animatePopupClose(this.popupLayer, d, m);
      return;
    }
    this.popupDialogNode = null;
    this.popupMaskNode = null;
    safeClearChildren(this.popupLayer);
  }

  private renderActivePopup(animateIn = false) {
    this.popupDialogNode = null;
    this.popupMaskNode = null;
    safeClearChildren(this.popupLayer);
    if (!this.activePopup) return;

    // 柔和暗暖遮罩
    const mask = new Graphics();
    mask.rect(0, 0, this.screenW, this.screenH).fill({ color: 0x1e0e04, alpha: 0.58 });
    mask.eventMode = 'static';
    mask.on('pointertap', () => {
      sound.uiClick();
      this.closePopup(true);
    });
    this.popupLayer.addChild(mask);
    this.popupMaskNode = mask;

    const maxAvailH = Math.max(240, this.screenH - this.safeTop - this.safeBottom - 36);
    const cardW = this.activePopup === 'chain' ? Math.min(358, this.screenW - 24) : Math.min(356, this.screenW - 28);
    const cardH =
      this.activePopup === 'chain'
        ? Math.min(520, maxAvailH - 24)
        : this.activePopup === 'vault'
          ? Math.min(290, maxAvailH)
          : Math.min(236, maxAvailH);
    const dialog = new Container();
    dialog.x = this.screenW / 2;
    dialog.y = this.safeTop + (this.screenH - this.safeTop - this.safeBottom) / 2;
    dialog.eventMode = 'static';
    this.popupDialogNode = dialog;

    const bgTex = BoardSkinBaker.bakePopupModal(cardW, cardH);
    const bg = new Sprite(bgTex);
    bg.anchor.set(0.5);
    bg.width = cardW + 14;
    bg.height = cardH + 14;
    dialog.addChild(bg);

    // 统一 3D 浮雕关闭按钮
    const closeBtn = createCloseButton({
      skinCache: this.skinCache,
      labelId: 'qa:boardPopupClose',
      onTap: () => {
        sound.uiClick();
        this.closePopup(true);
      }
    });
    closeBtn.x = cardW / 2 - 22;
    closeBtn.y = -cardH / 2 + 24;
    dialog.addChild(closeBtn);

    if (this.activePopup === 'vault') {
      this.populateVaultPopup(dialog, cardW, cardH);
    } else if (this.activePopup === 'chain') {
      this.populateChainPopup(dialog, cardW, cardH);
    } else if (this.activePopup === 'energy') {
      this.populateRewardPopup(
        dialog,
        cardW,
        cardH,
        '补充二奢店体力',
        'ui/ui_energy.png',
        '免费领取 +50 闪电体力，继续开箱寻宝！',
        () => this.grantEnergyReward(50)
      );
    } else if (this.activePopup === 'bubble') {
      const bCell = this.pendingBubbleIdx >= 0 ? gameState.state.grid[this.pendingBubbleIdx] : null;
      const bMeta = bCell && bCell.type === 'bubble' ? getItemMeta(bCell.chain, bCell.lv) : getItemMeta('bag', 4);
      this.populateRewardPopup(
        dialog,
        cardW,
        cardH,
        `惊喜泡泡 · ${bMeta.name}`,
        bMeta.asset,
        `免费戳破晶莹泡泡，直接获得 Lv.${bMeta.lv} ${bMeta.name}！`,
        () => {
          const cur = gameState.state.grid[this.pendingBubbleIdx];
          if (cur && cur.type === 'bubble') {
            gameState.state.grid[this.pendingBubbleIdx] = { type: 'item', chain: cur.chain, lv: cur.lv };
            this.recordDiscovery(cur.chain, cur.lv);
            this.selectedIdx = this.pendingBubbleIdx;
            sound.bubblePop();
            const pt = this.cellCenter(this.pendingBubbleIdx);
            this.spawnMergeSparkles(pt.x, pt.y, 12);
            gameState.notify();
          }
          this.closePopup(false);
          this.renderAll();
        }
      );
    }

    this.popupLayer.addChild(dialog);
    if (animateIn) {
      animatePopupOpen(dialog, mask);
    }
  }

  private populateVaultPopup(dialog: Container, _w: number, h: number) {
    const title = new Text({
      text: '真皮二奢保险柜',
      style: { fontFamily: FONT_STACK, fontSize: 17, fontWeight: '900', fill: 0x54290b }
    });
    title.anchor.set(0.5);
    title.y = -h / 2 + 26;
    dialog.addChild(title);

    const sub = new Text({
      text: '轻触格内藏品即可取回棋盘空位',
      style: { fontFamily: FONT_STACK, fontSize: 11.5, fontWeight: '700', fill: 0x8b5e34 }
    });
    sub.anchor.set(0.5);
    sub.y = -h / 2 + 49;
    dialog.addChild(sub);

    const slotSize = 76;
    const gap = 14;
    const slotTex = BoardSkinBaker.bakeRecessedSlot(slotSize);

    for (let i = 0; i < gameState.state.storageCap; i++) {
      const col = i % 3;
      const row = Math.floor(i / 3);
      const sx = (col - 1) * (slotSize + gap);
      const sy = -18 + row * (slotSize + gap);

      const slotC = new Container();
      slotC.label = `qa:vaultSlot:${i}`;
      slotC.x = sx;
      slotC.y = sy;
      const sBg = new Sprite(slotTex);
      sBg.anchor.set(0.5);
      sBg.width = slotSize;
      sBg.height = slotSize;
      slotC.addChild(sBg);

      const item = gameState.state.storage[i];
      if (item && item.type === 'item') {
        const meta = getItemMeta(item.chain, item.lv);
        const sp = this.makeSprite(meta.asset, 56);
        slotC.addChild(sp);

        const lv = new Text({
          text: `Lv.${item.lv}`,
          style: { fontFamily: FONT_STACK, fontSize: 10, fontWeight: '900', fill: 0x5c2d0c }
        });
        lv.anchor.set(0.5);
        lv.y = slotSize / 2 - 10;
        slotC.addChild(lv);

        attachPressFeedback(slotC, {
          scaleDown: 0.92,
          onTap: () => {
            const empty = gameState.findNearestEmpty(31);
            if (empty === -1) {
              sound.error();
              shakeNode(slotC, 4);
              this.callbacks.onToast?.('棋盘已满，请先腾出空位再取出藏品');
              return;
            }
            gameState.state.grid[empty] = item;
            gameState.state.storage[i] = null;
            this.selectedIdx = empty;
            this.userSelected = true;
            this.refreshHintPair();
            sound.vaultStore();
            gameState.notify();
            this.closePopup(false);
            this.renderAll();
            const restored = this.nodeMap.get(empty);
            if (restored) {
              gsap.fromTo(restored.scale, { x: 0.38, y: 0.38 }, { x: 1, y: 1, duration: 0.28, ease: 'back.out(2.2)' });
            }
            const pt = this.cellCenter(empty);
            this.spawnMergeSparkles(pt.x, pt.y, 7);
          }
        });
      }
      dialog.addChild(slotC);
    }
  }

  private populateChainPopup(dialog: Container, w: number, h: number) {
    if (!this.codexState) {
      const cell = this.selectedIdx >= 0 ? gameState.state.grid[this.selectedIdx] : null;
      let chainKey: ChainKey = 'bag';
      let curLv = 1;
      if (cell) {
        if (cell.type === 'gen') {
          chainKey = getGeneratorMeta(cell.genId).mainChain;
          curLv = Math.max(1, gameState.getHighestOwnedLv(chainKey));
        } else if (cell.type === 'item' || cell.type === 'bubble') {
          chainKey = cell.chain;
          curLv = cell.lv;
        }
      }
      this.codexState = {
        chain: chainKey,
        selectedLv: curLv,
        focusChain: chainKey,
        focusLv: curLv
      };
    }

    populateCodexDialog({
      dialog,
      w,
      h,
      state: this.codexState,
      textures: this.textures,
      skinCache: this.skinCache,
      onStateChange: (next) => {
        this.codexState = next;
        this.renderActivePopup(false);
      },
      onClaimReward: (_chain, _lv, energy) => {
        this.callbacks.onResourceGain?.('energy', `+${energy}`, this.screenW / 2, this.screenH * 0.62, 4);
        this.renderTopHud();
        this.renderBottomDock();
        this.callbacks.onStateChanged?.();
      },
      onClaimAllRewards: (count, totalEnergy) => {
        this.callbacks.onResourceGain?.('energy', `+${totalEnergy}`, this.screenW / 2, this.screenH * 0.62, 5);
        this.callbacks.onToast?.(`一键领取 ${count} 项图鉴奖励，获得 +${totalEnergy} 体力！`, true);
        this.renderTopHud();
        this.renderBottomDock();
        this.callbacks.onStateChanged?.();
      },
      onMissingTextures: (missingKeys) => {
        ensureTexturesLoaded(this.textures, missingKeys, () => {
          if (this.activePopup === 'chain') {
            this.renderActivePopup(false);
          }
          this.renderItems();
          this.renderBottomDock();
        });
      }
    });
  }

  private recordDiscovery(chain: ChainKey, lv: number) {
    if (gameState.markItemDiscovered(chain, lv)) {
      const meta = getItemMeta(chain, lv);
      if (!gameState.isTutorialActive()) {
        sound.chestOpen();
        this.callbacks.onToast?.(`解锁新图鉴：Lv.${lv} ${meta.name}（点底栏领体力！）`, true);
      }
    }
  }

  private isPointOverVault(x: number, y: number): boolean {
    if (!gameState.isFeatureUnlocked('vault')) return false;
    const pad = 12;
    const r = this.vaultBtnRect;
    return x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad;
  }

  private populateRewardPopup(
    dialog: Container,
    _w: number,
    h: number,
    heading: string,
    iconPath: string,
    desc: string,
    onConfirm: () => void
  ) {
    const title = new Text({
      text: heading,
      style: { fontFamily: FONT_STACK, fontSize: 17, fontWeight: '900', fill: 0x54290b }
    });
    title.anchor.set(0.5);
    title.y = -h / 2 + 28;
    dialog.addChild(title);

    const ico = this.makeSprite(iconPath, 68);
    ico.y = -18;
    dialog.addChild(ico);

    const sub = new Text({
      text: desc,
      style: { fontFamily: FONT_STACK, fontSize: 12, fontWeight: '700', fill: 0x7c4e25 }
    });
    sub.anchor.set(0.5);
    sub.y = 32;
    dialog.addChild(sub);

    // 3D 果冻绿确认大按钮
    const btn = createJuicyButton({
      w: 176,
      h: 42,
      label: '立即免费领取',
      tone: 'green',
      skinCache: this.skinCache,
      fontSize: 14,
      labelId: 'qa:boardPopupClaim',
      onTap: onConfirm
    });
    btn.y = h / 2 - 36;
    dialog.addChild(btn);
  }

  // ==================== 棋盘物理拖拽与核心交互 ====================
  private bindStageEvents() {
    this.app.stage.eventMode = 'static';
    this.app.stage.hitArea = this.app.screen;

    this.app.stage.on('pointerdown', (e) => {
      if (!this.boardRoot.visible || this.activePopup || this.externalModalOpen) return;
      sound.unlockAndStartBgm();
      this.lastActionAt = Date.now();

      const idx = this.pointToIndex(e.global.x, e.global.y);
      if (idx === -1) return;

      const cell = gameState.state.grid[idx];
      if (!cell) {
        return;
      }

      this.previewTarget = null;
      this.clearLastSold();

      if (cell.type === 'gen') {
        this.userSelected = true;
        this.handleTapGenerator(idx);
        return;
      }

      if (cell.type === 'fake') {
        this.userSelected = true;
        this.handleBustFake(idx);
        return;
      }

      if (cell.type === 'bubble') {
        this.userSelected = true;
        this.selectedIdx = idx;
        this.pendingBubbleIdx = idx;
        sound.uiClick();
        this.renderBottomDock();
        this.openPopup('bubble');
        return;
      }

      if (cell.type === 'item' && cell.locked) {
        this.userSelected = true;
        this.selectedIdx = idx;
        sound.uiClick();
        this.renderItems();
        this.renderBottomDock();
        const node = this.nodeMap.get(idx);
        if (node) {
          gsap.fromTo(node, { rotation: -0.09 }, { rotation: 0, duration: 0.28, ease: 'elastic.out(1.2, 0.3)' });
        }
        return;
      }

      if (cell.type === 'item') {
        this.userSelected = true;
        this.selectedIdx = idx;
        sound.dragPick();
        const meta = getItemMeta(cell.chain, cell.lv);
        const ghost = this.makeSprite(meta.asset, this.cellSize * 1.06);
        ghost.x = e.global.x;
        ghost.y = e.global.y - 24;
        this.dragLayer.addChild(ghost);

        const orig = this.nodeMap.get(idx);
        if (orig) orig.alpha = 0.28;

        this.dragInfo = {
          fromIdx: idx,
          sprite: ghost,
          startX: e.global.x,
          startY: e.global.y,
          moved: false
        };
        this.renderBottomDock();
      }
    });

    this.app.stage.on('pointermove', (e) => {
      if (!this.dragInfo) return;
      this.dragInfo.sprite.x = e.global.x;
      this.dragInfo.sprite.y = e.global.y - 28;

      if (Math.hypot(e.global.x - this.dragInfo.startX, e.global.y - this.dragInfo.startY) > 6) {
        this.dragInfo.moved = true;
      }

      const toIdx = this.resolveMagneticDropIndex(e.global.x, e.global.y, this.dragInfo.fromIdx);
      const src = gameState.state.grid[this.dragInfo.fromIdx];
      let nextHover = -1;
      if (toIdx !== -1 && toIdx !== this.dragInfo.fromIdx && src && src.type === 'item') {
        const dst = gameState.state.grid[toIdx];
        if (
          dst &&
          dst.type === 'item' &&
          !dst.crate &&
          dst.chain === src.chain &&
          dst.lv === src.lv &&
          src.lv < CHAINS[src.chain].length
        ) {
          nextHover = toIdx;
        }
      }
      const nextHoverVault = this.dragInfo.moved && this.isPointOverVault(e.global.x, e.global.y);
      if (nextHoverVault !== this.hoverVault) {
        this.hoverVault = nextHoverVault;
        this.renderBottomDock();
      }

      if (nextHover !== this.hoverMergeIdx) {
        this.hoverMergeIdx = nextHover;
        this.renderItems();
        const orig = this.nodeMap.get(this.dragInfo.fromIdx);
        if (orig) orig.alpha = 0.28;
      }
    });

    const finishDrag = (e: { global: { x: number; y: number } }) => {
      if (!this.dragInfo) return;
      const { fromIdx, sprite, moved } = this.dragInfo;
      this.dragLayer.removeChild(sprite);
      sprite.destroy();
      this.dragInfo = null;
      this.hoverMergeIdx = -1;
      const droppedOnVault = moved && this.isPointOverVault(e.global.x, e.global.y);
      this.hoverVault = false;

      if (droppedOnVault) {
        this.storeCellToVault(fromIdx);
        return;
      }

      if (moved) {
        const toIdx = this.resolveMagneticDropIndex(e.global.x, e.global.y, fromIdx);
        if (toIdx !== -1 && toIdx !== fromIdx) {
          this.executeDrop(fromIdx, toIdx);
          return;
        }
        // 未落在有效目标格：柔顺弹回原位
        const srcCell = gameState.state.grid[fromIdx];
        if (srcCell && srcCell.type === 'item') {
          const fromCenter = this.cellCenter(fromIdx);
          const meta = getItemMeta(srcCell.chain, srcCell.lv);
          const snap = this.makeSprite(meta.asset, this.cellSize * 0.9);
          snap.x = e.global.x;
          snap.y = e.global.y - 28;
          this.flyVfxLayer.addChild(snap);
          this.renderItems();
          this.renderBottomDock();
          const origNode = this.nodeMap.get(fromIdx);
          if (origNode) origNode.alpha = 0;
          gsap.to(snap, {
            x: fromCenter.x,
            y: fromCenter.y,
            duration: 0.14,
            ease: 'power2.out',
            onComplete: () => {
              if (!snap.destroyed) snap.destroy();
              if (origNode && !origNode.destroyed) {
                origNode.alpha = 1;
                gsap.fromTo(origNode.scale, { x: 1.08, y: 1.08 }, { x: 1, y: 1, duration: 0.16, ease: 'back.out(2)' });
              }
            }
          });
          return;
        }
      }
      this.renderItems();
      this.renderBottomDock();
    };

    this.app.stage.on('pointerup', finishDrag);
    this.app.stage.on('pointerupoutside', finishDrag);
  }

  private handleTapGenerator(idx: number) {
    this.selectedIdx = idx;
    const node = this.nodeMap.get(idx);
    if (node) {
      gsap.fromTo(node.scale, { x: 1.16, y: 0.84 }, { x: 1, y: 1, duration: 0.26, ease: 'elastic.out(1.2, 0.4)' });
    }

    if (gameState.state.energy <= 0) {
      sound.error();
      this.openEnergyRefillFlow();
      return;
    }

    const emptyIdx = gameState.findNearestEmpty(idx);
    if (emptyIdx === -1) {
      sound.error();
      shakeNode(node, 4);
      this.callbacks.onToast?.('棋盘已满，请先合成、回收或存入保险柜');
      this.renderBottomDock();
      return;
    }

    const cell = gameState.state.grid[idx];
    if (!cell || cell.type !== 'gen') return;
    const gen = getGeneratorMeta(cell.genId);

    gameState.state.energy -= 1;
    gameState.state.genClicks += 1;
    const genCenter = this.cellCenter(idx);
    this.callbacks.onResourceSpend?.('energy', '-1', genCenter.x, genCenter.y, 1);

    if (gameState.state.tutorialStep === 'board_tap_generator' && cell.genId === 'gen_bag') {
      // 新手开箱阶段必出经典 Lv.1 帆布防尘袋，确保体验流畅无干扰
      gameState.state.grid[emptyIdx] = { type: 'item', chain: 'bag', lv: 1 };
      sound.genPop();
    } else if (gen.fakeEvery > 0 && gameState.state.genClicks % gen.fakeEvery === 0) {
      gameState.state.grid[emptyIdx] = { type: 'fake' };
      sound.uvScan();
    } else {
      const useSub = gen.subChain && Math.random() < gen.subChance;
      const chain: ChainKey = useSub ? gen.subChain! : gen.mainChain;
      const critChance = gameState.getCritSpawnChance();
      const spawnLv = !useSub && Math.random() < critChance ? 2 : 1;
      gameState.state.grid[emptyIdx] = { type: 'item', chain, lv: spawnLv };
      this.recordDiscovery(chain, spawnLv);
      if (spawnLv >= 2) {
        sound.critSpawn();
      } else {
        sound.genPop();
      }
    }

    this.refreshHintPair();
    gameState.notify();
    this.renderTopHud();
    this.renderCounterOrders();
    this.renderItems({ fromIdx: idx, toIdx: emptyIdx });
    this.renderBottomDock();
    this.callbacks.onStateChanged?.();
    this.callbacks.onTapGenerator?.();
  }

  public flashBossMood(mood: 'smirk' | 'starry', force = false) {
    const now = Date.now();
    if (!force && now - this.lastBossMoodAt < MergeBoardView.BOSS_MOOD_COOLDOWN_MS) {
      if (this.heroineSprite) {
        gsap.fromTo(this.heroineSprite, { y: 0 }, { y: -5, duration: 0.14, yoyo: true, repeat: 1, ease: 'power2.out' });
      }
      return;
    }
    this.lastBossMoodAt = now;
    if ((gameState.state.bossOutfit || 'suit') !== 'suit') {
      if (this.heroineSprite) {
        gsap.fromTo(this.heroineSprite, { y: 0 }, { y: -7, duration: 0.16, yoyo: true, repeat: 1, ease: 'power2.out' });
      }
      return;
    }
    this.bossMoodOverride = mood;
    if (this.bossMoodTimer) window.clearTimeout(this.bossMoodTimer);
    this.bossMoodTimer = window.setTimeout(() => {
      this.bossMoodOverride = 'normal';
      this.renderCounterOrders();
    }, MergeBoardView.BOSS_MOOD_DURATION_MS);
    this.renderCounterOrders();
  }

  public completeCareUnlock(cellIdx: number, bonusCoins: number) {
    const cell = gameState.state.grid[cellIdx];
    if (cell && cell.type === 'item') {
      cell.locked = false;
      cell.crate = false;
      this.recordDiscovery(cell.chain, cell.lv);
    }
    gameState.state.cash += bonusCoins;
    this.selectedIdx = cellIdx;
    this.userSelected = true;
    this.refreshHintPair();
    gameState.notify();

    const center = this.cellCenter(cellIdx);
    this.spawnMergeSparkles(center.x, center.y, 16);
    this.callbacks.onResourceGain?.('cash', `+${formatCash(bonusCoins)}`, center.x, center.y, 6);
    this.flashBossMood('starry', true);
    this.renderAll();
    this.callbacks.onStateChanged?.();
  }

  private handleBustFake(idx: number) {
    const center = this.cellCenter(idx);
    const baseFakeCash = gameState.isTutorialActive() ? 1200 : 4500;
    const fakeCash = Math.round(baseFakeCash * gameState.getFakeBustCashMultiplier());
    // guyan 鉴真赋能打假回体力，xiaoya 赋能打假赏金提成
    const energyGain = gameState.getFakeBustEnergyGain();
    gameState.state.grid[idx] = null;
    gameState.state.cash += fakeCash;
    gameState.state.stars += 1;
    if (energyGain > 0) {
      gameState.state.energy = Math.min(gameState.state.maxEnergy, gameState.state.energy + energyGain);
    }

    sound.stampSlam();
    platform.vibrate('heavy');
    this.flashBossMood('smirk');

    // 紫光手电扇形扫描闪光 + 金币星星爆射
    const cone = new Graphics();
    cone.circle(center.x, center.y, this.cellSize * 0.65).fill({ color: 0xc77dff, alpha: 0.65 });
    this.flyVfxLayer.addChild(cone);
    gsap.to(cone, {
      alpha: 0,
      duration: 0.32,
      onComplete: () => cone.destroy()
    });

    this.spawnMergeSparkles(center.x, center.y, 10);
    this.callbacks.onResourceGain?.('cash', `+${formatCash(fakeCash)}`, center.x, center.y, 5);
    this.callbacks.onResourceGain?.('stars', '+1', center.x, center.y - 10, 2);
    if (energyGain > 0) {
      this.callbacks.onResourceGain?.('energy', `+${energyGain}`, center.x, center.y + 12, 2);
    }

    this.selectedIdx = this.findDefaultShowcaseIdx();
    this.refreshHintPair();
    gameState.notify();
    this.renderAll();
    this.callbacks.onStateChanged?.();
    this.callbacks.onBustFake?.();
  }

  private executeDrop(fromIdx: number, toIdx: number) {
    const src = gameState.state.grid[fromIdx];
    const dst = gameState.state.grid[toIdx];
    if (!src || src.type !== 'item') return;

    // 1. 移入空格（加 Q 弹落位动效）
    if (!dst) {
      gameState.state.grid[toIdx] = src;
      gameState.state.grid[fromIdx] = null;
      this.selectedIdx = toIdx;
      this.refreshHintPair();
      sound.dropTile();
      gameState.notify();
      this.renderItems();
      this.renderBottomDock();
      const landed = this.nodeMap.get(toIdx);
      if (landed) {
        gsap.fromTo(landed.scale, { x: 1.14, y: 0.88 }, { x: 1, y: 1, duration: 0.22, ease: 'back.out(2.2)' });
      }
      return;
    }

    // 2. 同链同级合成升级（非木箱外皮状态下支持直接合成破除蛛网锁！）
    if (
      dst.type === 'item' &&
      !dst.crate &&
      dst.chain === src.chain &&
      dst.lv === src.lv &&
      src.lv < CHAINS[src.chain].length
    ) {
      const nextLv = src.lv + 1;
      const wasLocked = !!dst.locked;
      gameState.state.grid[toIdx] = { type: 'item', chain: src.chain, lv: nextLv, locked: false, crate: false };
      gameState.state.grid[fromIdx] = null;
      this.recordDiscovery(src.chain, nextLv);
      this.selectedIdx = toIdx;

      const center = this.cellCenter(toIdx);
      if (wasLocked) {
        sound.unlockDust();
      } else {
        sound.merge(nextLv);
      }
      this.spawnMergeSparkles(center.x, center.y, nextLv >= 6 ? 16 : 11);

      // 核心机制：震碎上下左右紧邻的蛛网木箱外皮！
      const cracked = gameState.crackAdjacentCrates(toIdx);
      if (cracked.length > 0) {
        sound.crateBreak();
        cracked.forEach((cIdx) => {
          const cc = this.cellCenter(cIdx);
          this.spawnCrateShards(cc.x, cc.y);
        });
      }

      // Lv.4+ 概率伴生晶莹惊喜泡泡（anna / sophie 赋能泡泡概率提升）
      const bubbleChance = gameState.getBubbleSpawnChance();
      if (nextLv >= 4 && Math.random() < bubbleChance) {
        const empty = gameState.findNearestEmpty(toIdx);
        if (empty !== -1) {
          gameState.state.grid[empty] = {
            type: 'bubble',
            chain: src.chain,
            lv: nextLv,
            expireAt: Date.now() + 60000
          };
          sound.bubbleSpawn();
        }
      }

      this.refreshHintPair();
      gameState.notify();
      this.renderAll();

      const mergedNode = this.nodeMap.get(toIdx);
      if (mergedNode) {
        gsap.fromTo(
          mergedNode.scale,
          { x: 0.42, y: 0.42 },
          { x: 1, y: 1, duration: 0.32, ease: 'back.out(2.3)' }
        );
      }
      this.spawnMergeImpactWave(toIdx, center.x, center.y, nextLv >= 5);
      this.callbacks.onStateChanged?.();
      this.callbacks.onMerge?.(src.chain, nextLv, wasLocked);
      return;
    }

    // 3. 两个未锁定常规单品互换位置（双向平滑滑入落位）
    if (dst.type === 'item' && !dst.locked && !dst.crate) {
      const fromPt = this.cellCenter(fromIdx);
      const toPt = this.cellCenter(toIdx);
      gameState.state.grid[toIdx] = src;
      gameState.state.grid[fromIdx] = dst;
      this.selectedIdx = toIdx;
      this.refreshHintPair();
      sound.dropTile();
      gameState.notify();
      this.renderItems();
      this.renderBottomDock();
      const nodeTo = this.nodeMap.get(toIdx);
      const nodeFrom = this.nodeMap.get(fromIdx);
      if (nodeTo) {
        gsap.fromTo(nodeTo.scale, { x: 1.12, y: 0.9 }, { x: 1, y: 1, duration: 0.2, ease: 'back.out(2)' });
      }
      if (nodeFrom) {
        gsap.fromTo(nodeFrom, { x: toPt.x, y: toPt.y }, { x: fromPt.x, y: fromPt.y, duration: 0.18, ease: 'power2.out' });
      }
      return;
    }

    // 木箱不可直接交换：先重绘再抖动提示在邻格合成震碎
    if (dst.type === 'item' && dst.crate) {
      sound.error();
      this.selectedIdx = toIdx;
      this.renderItems();
      this.renderBottomDock();
      const cn = this.nodeMap.get(toIdx);
      shakeNode(cn, 4);
      this.callbacks.onToast?.('尘封木箱不可移动，请在紧邻格子合成物品震碎');
      return;
    }

    this.renderItems();
    this.renderBottomDock();
  }

  // ==================== 动效辅助系统 ====================
  private makeSprite(assetKey: string, maxDim: number): Sprite | Container {
    const tex = this.textures.get(assetKey);
    if (tex && !tex.destroyed && tex.width > 0 && tex.height > 0) {
      const sp = new Sprite(tex);
      sp.anchor.set(0.5);
      const sc = Math.min(maxDim / tex.width, maxDim / tex.height);
      sp.scale.set(sc);
      return sp;
    }
    ensureTexturesLoaded(this.textures, [assetKey], () => {
      if (!this.boardRoot.destroyed && this.boardRoot.visible) {
        this.renderItems();
        this.renderBottomDock();
      }
    });
    const fallback = new Graphics();
    fallback.circle(0, 0, maxDim * 0.35).fill(0xf3c363);
    return fallback;
  }

  /** 磁吸目标格解析：精确格优先可合成，否则在 0.62 格半径内吸附最近的可合成目标 */
  private resolveMagneticDropIndex(gx: number, gy: number, fromIdx: number): number {
    const exactIdx = this.pointToIndex(gx, gy);
    const src = gameState.state.grid[fromIdx];
    const canMergeWith = (idx: number): boolean => {
      if (idx === -1 || idx === fromIdx || !src || src.type !== 'item') return false;
      const dst = gameState.state.grid[idx];
      return !!(
        dst &&
        dst.type === 'item' &&
        !dst.crate &&
        dst.chain === src.chain &&
        dst.lv === src.lv &&
        src.lv < CHAINS[src.chain].length
      );
    };
    if (canMergeWith(exactIdx)) return exactIdx;

    const maxDist = this.cellSize * 0.62;
    let bestIdx = -1;
    let bestDist = maxDist;
    for (let i = 0; i < GRID_SIZE; i++) {
      if (!canMergeWith(i)) continue;
      const c = this.cellCenter(i);
      const d = Math.hypot(gx - c.x, gy - c.y);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx !== -1 ? bestIdx : exactIdx;
  }

  /** 三拍式合成冲击波 + 邻格微弹波纹（强化打击峰） */
  private spawnMergeImpactWave(toIdx: number, x: number, y: number, isHighTier: boolean) {
    const bloomTex = this.skinCache.get('golden_bloom');
    if (bloomTex) {
      const flash = new Sprite(bloomTex);
      flash.anchor.set(0.5);
      flash.x = x;
      flash.y = y;
      flash.width = this.cellSize * 0.6;
      flash.height = this.cellSize * 0.6;
      flash.alpha = 0.92;
      this.flyVfxLayer.addChild(flash);
      const targetDim = this.cellSize * (isHighTier ? 2.4 : 1.95);
      gsap.to(flash, {
        width: targetDim,
        height: targetDim,
        alpha: 0,
        duration: 0.3,
        ease: 'power2.out',
        onComplete: () => { if (!flash.destroyed) flash.destroy(); }
      });
    }

    const shockRing = new Graphics();
    shockRing.circle(0, 0, this.cellSize * 0.25).stroke({ width: isHighTier ? 4 : 3, color: 0xfffdf0, alpha: 0.92 });
    shockRing.x = x;
    shockRing.y = y;
    this.flyVfxLayer.addChild(shockRing);
    gsap.to(shockRing.scale, { x: 2.35, y: 2.35, duration: 0.28, ease: 'power2.out' });
    gsap.to(shockRing, {
      alpha: 0,
      duration: 0.28,
      ease: 'power1.out',
      onComplete: () => { if (!shockRing.destroyed) shockRing.destroy(); }
    });

    // 上下左右邻格受冲击波微弹（不改变真实格子坐标）
    const r = Math.floor(toIdx / COLS);
    const c = toIdx % COLS;
    const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    for (const [dr, dc] of dirs) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS) continue;
      const nIdx = nr * COLS + nc;
      const node = this.nodeMap.get(nIdx);
      if (!node || node.destroyed) continue;
      const origin = this.cellCenter(nIdx);
      gsap.fromTo(
        node,
        { x: origin.x + dc * 3, y: origin.y + dr * 3 },
        { x: origin.x, y: origin.y, duration: 0.22, ease: 'elastic.out(1.2, 0.35)' }
      );
    }
  }

  /** 合成星芒火花爆裂（全部使用四角金星贴图与暖金光环，0 文字干扰） */
  private spawnMergeSparkles(x: number, y: number, count = 10) {
    const ring = new Graphics();
    ring.circle(0, 0, 10).stroke({ width: 3.5, color: 0xffe484 });
    ring.x = x;
    ring.y = y;
    this.flyVfxLayer.addChild(ring);
    gsap.to(ring.scale, { x: 3.6, y: 3.6, duration: 0.34, ease: 'power2.out' });
    gsap.to(ring, { alpha: 0, duration: 0.34, onComplete: () => ring.destroy() });

    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.3;
      const dist = 26 + Math.random() * 30;
      const sp = this.makeSprite('items/star_sparkle_3d.png', 11 + Math.random() * 7);
      sp.x = x;
      sp.y = y;
      this.flyVfxLayer.addChild(sp);

      gsap.to(sp, {
        x: x + Math.cos(ang) * dist,
        y: y + Math.sin(ang) * dist,
        rotation: Math.random() * 2.5,
        alpha: 0,
        duration: 0.38 + Math.random() * 0.16,
        ease: 'power2.out',
        onComplete: () => sp.destroy()
      });
    }
  }

  /** 蛛网木箱震碎木屑特效 */
  private spawnCrateShards(x: number, y: number) {
    const colors = [0x9c632d, 0xd8a35d, 0xfff0c4, 0x6f4018];
    for (let i = 0; i < 10; i++) {
      const g = new Graphics();
      g.roundRect(-4, -2.5, 8, 5, 2).fill(colors[i % colors.length]);
      g.x = x;
      g.y = y;
      this.flyVfxLayer.addChild(g);
      const ang = (Math.PI * 2 * i) / 10 + Math.random() * 0.3;
      const dist = 24 + Math.random() * 24;
      gsap.to(g, {
        x: x + Math.cos(ang) * dist,
        y: y + Math.sin(ang) * dist + 10,
        rotation: (Math.random() - 0.5) * 6,
        alpha: 0,
        duration: 0.42,
        ease: 'power2.out',
        onComplete: () => g.destroy()
      });
    }
  }

  private refreshHintPair() {
    const groups = new Map<string, number[]>();
    gameState.state.grid.forEach((cell, idx) => {
      if (cell && cell.type === 'item' && !cell.crate && cell.lv < CHAINS[cell.chain].length) {
        const k = `${cell.chain}:${cell.lv}`;
        const arr = groups.get(k) || [];
        arr.push(idx);
        groups.set(k, arr);
      }
    });

    // 优先选择等级最高、且紧邻的一对未锁单品作为视觉高光对
    let bestPair: [number, number] | null = null;
    let bestScore = -1;

    for (const [k, idxs] of groups.entries()) {
      const unlocked = idxs.filter((i) => !(gameState.state.grid[i] as { locked?: boolean })?.locked);
      if (idxs.length >= 2 && unlocked.length >= 1) {
        const lv = Number(k.split(':')[1]);
        const a = unlocked[0];
        const b = idxs.find((i) => i !== a)!;
        const ca = this.cellCenter(a);
        const cb = this.cellCenter(b);
        const adjBonus = Math.hypot(ca.x - cb.x, ca.y - cb.y) <= this.cellSize * 1.4 ? 10 : 0;
        const score = lv + adjBonus;
        if (score > bestScore) {
          bestScore = score;
          bestPair = [a, b];
        }
      }
    }
    this.hintPair = bestPair;
  }

  private pulseHintPair() {
    if (!this.hintPair) return;
    this.hintPair.forEach((idx) => {
      const n = this.nodeMap.get(idx);
      if (n) {
        gsap.fromTo(
          n.scale,
          { x: 1, y: 1 },
          { x: 1.11, y: 1.11, duration: 0.24, yoyo: true, repeat: 3, ease: 'sine.inOut' }
        );
      }
    });
  }
}
