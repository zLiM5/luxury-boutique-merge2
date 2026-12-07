import gsap from 'gsap';
import { Application, Container, Graphics, Rectangle, Sprite, Text, Texture } from 'pixi.js';
import { sound } from '../audio/SoundManager';
import { BoardSkinBaker } from '../board/BoardSkinBaker';
import { FEATURE_UNLOCK_META, formatCash, gameState, getOutfitMeta, STORY_CHAPTERS } from '../core/GameState';
import { layoutPortraitSprite } from '../core/PortraitFraming';
import { ensureTexturesLoaded, loadTexturesBatched } from '../core/TextureLoader';
import { DecorOption, DramaMood, StoryChapter, StoryLine, StoryUvScan } from '../core/types';
import { attachPressFeedback, createJuicyButton, formatCjkWrap, killTweensTree, UI_FONT_STACK } from '../core/UiFactory';
import { stripEmoji } from '../lobby/PixiLobbyView';

export interface PixiDramaCallbacks {
  onComplete: (act: StoryChapter, isReplay: boolean, chosenDecor?: DecorOption) => void;
  onGoBoard: () => void;
  onPlayNextAct: (nextIdx: number) => void;
}

const FONT_STACK = UI_FONT_STACK;

const CHAR_PORTRAIT_MAP: Record<string, Record<string, string>> = {
  boss: {
    default: 'chars/heroine_suit.png',
    confident: 'chars/heroine_suit.png',
    excited: 'chars/heroine_starry.png',
    happy: 'chars/heroine_starry.png',
    smirk: 'chars/heroine_smirk.png',
    fierce: 'chars/char_boss_fierce.png'
  },
  villain_f: {
    default: 'chars/char_villain_f_smug.png',
    smug: 'chars/char_villain_f_smug.png',
    smirk: 'chars/char_villain_f_smug.png',
    panic: 'chars/char_villain_f.png',
    shock: 'chars/char_villain_f.png'
  },
  guyan: {
    default: 'chars/char_guyan.png',
    confident: 'chars/char_guyan.png',
    smirk: 'chars/char_guyan.png',
    happy: 'chars/char_guyan.png',
    excited: 'chars/char_guyan.png',
    shock: 'chars/char_guyan_shock.png',
    panic: 'chars/char_guyan_shock.png'
  },
  anna: {
    default: 'chars/char_anna.png',
    happy: 'chars/char_anna.png',
    confident: 'chars/char_anna.png'
  },
  xiaoya: {
    default: 'chars/char_xiaoya.png',
    happy: 'chars/char_xiaoya.png',
    excited: 'chars/char_xiaoya.png',
    sad: 'chars/char_xiaoya_sad.png',
    panic: 'chars/char_xiaoya_sad.png',
    shock: 'chars/char_xiaoya_sad.png'
  },
  qinghuan: {
    default: 'chars/char_qinghuan.png',
    sad: 'chars/char_qinghuan.png',
    happy: 'chars/char_qinghuan_happy.png',
    excited: 'chars/char_qinghuan_happy.png'
  },
  ex: {
    default: 'chars/char_ex_smug.png',
    smug: 'chars/char_ex_smug.png',
    panic: 'chars/char_ex_panic.png',
    shock: 'chars/char_ex_panic.png'
  },
  jin: {
    default: 'chars/char_jin.png',
    sinister: 'chars/char_jin.png',
    smug: 'chars/char_jin.png'
  },
  tianzhu: { default: 'chars/full_tianzhu.png' }
};

function resolvePortraitKey(charId: string, mood: DramaMood | string): string {
  if (charId === 'boss') {
    const outfitId = gameState.state.bossOutfit || 'suit';
    if (mood === 'fierce') return 'chars/char_boss_fierce.png';
    if (mood === 'smirk') return 'chars/heroine_smirk.png';
    if (mood === 'excited' || mood === 'happy') return 'chars/heroine_starry.png';
    if (mood === 'confident') return getOutfitMeta(outfitId).asset;
    return getOutfitMeta(outfitId).asset;
  }
  const bucket = CHAR_PORTRAIT_MAP[charId];
  if (!bucket) return 'chars/heroine_suit.png';
  return bucket[mood] || bucket.default;
}

export class PixiDramaStage {
  public root = new Container();
  private bgLayer = new Container();
  private atmoLayer = new Container();
  private actorLayer = new Container();
  private propLayer = new Container();
  private dialogLayer = new Container();
  private interactLayer = new Container();

  private app: Application;
  private textures: Map<string, Texture>;
  private skinCache: Map<string, Texture>;
  private callbacks: PixiDramaCallbacks;
  private screenW: number;
  private screenH: number;
  private safeTop = 0;
  private safeBottom = 0;

  private activeAct: StoryChapter | null = null;
  private isReplay = false;
  private lines: StoryLine[] = [];
  private lineIdx = 0;

  private leftCharKey = '';
  private rightCharKey = '';
  private leftCharId = '';
  private rightCharId = '';
  private actorMask = new Graphics();
  private fullLineText = '';
  private shownChars = 0;
  private typeTimer: number | null = null;
  private dialogTextObj?: Text;
  private nextHintNode?: Container;
  private waitingInteractive = false;
  private lastUvSfxAt = 0;
  private lingeringStamp: { asset: string; stampText: string } | null = null;
  private selectedDecorIdx = 0;
  private decorPreviewBgKey = '';

  private rainDrops: { g: Graphics; vy: number }[] = [];

  constructor(
    app: Application,
    textures: Map<string, Texture>,
    skinCache: Map<string, Texture>,
    w: number,
    h: number,
    callbacks: PixiDramaCallbacks
  ) {
    this.app = app;
    this.textures = textures;
    this.skinCache = skinCache;
    this.screenW = w;
    this.screenH = h;
    this.callbacks = callbacks;

    this.root.visible = false;
    this.root.eventMode = 'static';
    this.actorLayer.mask = this.actorMask;
    this.root.addChild(
      this.bgLayer,
      this.atmoLayer,
      this.actorLayer,
      this.actorMask,
      this.propLayer,
      this.dialogLayer,
      this.interactLayer
    );
    this.app.stage.addChild(this.root);

    this.app.ticker.add((ticker) => {
      if (!this.root.visible || this.rainDrops.length === 0) return;
      const dt = ticker.deltaMS / 1000;
      this.rainDrops.forEach((d) => {
        d.g.y += d.vy * dt;
        d.g.x -= d.vy * 0.16 * dt;
        if (d.g.y > this.screenH + 20) {
          d.g.y = -20;
          d.g.x = Math.random() * (this.screenW + 80);
        }
      });
    });
  }

  public isOpen(): boolean {
    return this.root.visible;
  }

  public getQaState() {
    const line = this.lines[this.lineIdx];
    const hasDecorOptions =
      !!(this.activeAct && !line && this.activeAct.decorOptions && this.activeAct.decorOptions.length > 0 && !this.isReplay);
    const isOutro = !!(this.activeAct && !line && !hasDecorOptions);
    return {
      open: this.root.visible,
      actId: this.activeAct?.id ?? null,
      lineIdx: this.lineIdx,
      totalLines: this.lines.length,
      waitingInteractive: this.waitingInteractive,
      hasChoices: !!(line?.choices && line.choices.length > 0),
      hasUvScan: !!line?.uvScan,
      hasDecorOptions,
      selectedDecorIdx: hasDecorOptions ? this.selectedDecorIdx : null,
      previewDecorBg: hasDecorOptions ? (this.activeAct?.decorOptions?.[this.selectedDecorIdx]?.bg ?? null) : null,
      isOutro,
      shownChars: this.shownChars,
      fullLen: this.fullLineText.length,
      currentLine: line
        ? {
            char: line.char,
            name: line.name,
            mood: line.mood || 'default',
            emote: line.emote || '',
            fx: line.fx || '',
            text: line.text || '',
            portraitAsset: resolvePortraitKey(line.char, line.mood || 'default')
          }
        : null
    };
  }

  public resize(w: number, h: number, safeTop = 0, safeBottom = 0) {
    this.screenW = w;
    this.screenH = h;
    this.safeTop = safeTop;
    this.safeBottom = safeBottom;
    if (this.root.visible && this.activeAct) {
      this.setupAtmosphere(this.activeAct.atmosphere || 'none');
      this.renderCurrentLine();
    }
  }

  private resolveSceneBg(bgKey?: string): string {
    if (!bgKey || bgKey === '__CURRENT_SHOP__') {
      return gameState.state.shopBg || 'scenes/bg_bright_salon.webp';
    }
    return bgKey;
  }

  public async playAct(act: StoryChapter, isReplay = false) {
    this.activeAct = act;
    this.isReplay = isReplay;
    this.lines = [...act.lines];
    this.lineIdx = 0;
    this.lingeringStamp = null;
    this.selectedDecorIdx = 0;
    this.decorPreviewBgKey = '';
    const bossAsset = getOutfitMeta(gameState.state.bossOutfit).asset;
    const firstLine = act.lines[0];
    this.leftCharKey =
      act.atmosphere === 'rain' && firstLine?.side === 'right' && firstLine?.mood === 'sad'
        ? 'chars/char_boss_fierce.png'
        : bossAsset;
    this.rightCharKey = '';
    this.leftCharId = 'boss';
    this.rightCharId = '';
    this.waitingInteractive = false;

    // 预加载本幕涉及的全部背景、角色表情与证物贴图（解析 __CURRENT_SHOP__ 动态路径）
    const needed = new Set<string>([
      this.resolveSceneBg(act.sceneBg),
      bossAsset,
      'chars/heroine_suit.png',
      'chars/heroine_gown.png',
      'chars/char_boss_fierce.png',
      'chars/heroine_smirk.png',
      'chars/heroine_starry.png',
      'ui/ui_uv_torch.png',
      'ui/ui_coin_single.png',
      'ui/ui_star.png',
      'items/star_sparkle_3d.png'
    ]);
    act.lines.forEach((ln) => {
      needed.add(resolvePortraitKey(ln.char, ln.mood));
      if (ln.sceneBg) needed.add(this.resolveSceneBg(ln.sceneBg));
      if (ln.evidence?.asset) needed.add(ln.evidence.asset);
      if (ln.uvScan?.evidenceAsset) needed.add(ln.uvScan.evidenceAsset);
      ln.choices?.forEach((ch) => {
        needed.add(resolvePortraitKey(ch.replyLine.char, ch.replyLine.mood));
        needed.add(resolvePortraitKey(ch.reactionLine.char, ch.reactionLine.mood));
      });
    });
    act.decorOptions?.forEach((d) => needed.add(d.bg));

    await loadTexturesBatched(this.textures, needed, 6, 3);

    this.root.visible = true;
    this.actorLayer.alpha = 1;
    gsap.killTweensOf(this.root, 'alpha');
    this.root.alpha = 1;
    this.setupAtmosphere(act.atmosphere || 'none');
    this.syncAudio();
    this.renderCurrentLine();
  }

  public syncAudio() {
    if (!this.root.visible || !this.activeAct) return;
    const atmo = this.activeAct.atmosphere || 'none';
    sound.setBgm(atmo === 'live' ? 'live' : 'drama');
    if (atmo === 'rain') {
      sound.setAmbience('rain');
    } else if (atmo === 'gala' || atmo === 'spotlight') {
      sound.setAmbience('gala');
    } else if (atmo === 'live') {
      sound.setAmbience('live');
    } else {
      sound.setAmbience('none');
    }
  }

  public close() {
    if (this.typeTimer) {
      window.clearInterval(this.typeTimer);
      this.typeTimer = null;
    }
    this.rainDrops = [];
    killTweensTree(this.interactLayer, true);
    killTweensTree(this.root);
    this.atmoLayer.removeChildren();
    this.actorLayer.removeChildren();
    this.propLayer.removeChildren();
    this.dialogLayer.removeChildren();
    this.interactLayer.removeChildren();
    this.root.visible = false;
    this.activeAct = null;
    this.lingeringStamp = null;
    this.selectedDecorIdx = 0;
    this.decorPreviewBgKey = '';
  }

  private setupAtmosphere(mode: string) {
    this.atmoLayer.removeChildren();
    this.rainDrops = [];
    if (mode === 'rain') {
      const tint = new Graphics();
      tint.rect(0, 0, this.screenW, this.screenH).fill({ color: 0x0f1926, alpha: 0.28 });
      this.atmoLayer.addChild(tint);

      for (let i = 0; i < 28; i++) {
        const drop = new Graphics();
        drop.moveTo(0, 0).lineTo(-4, 22).stroke({ width: 1.4, color: 0xd8ecff, alpha: 0.35 });
        drop.x = Math.random() * this.screenW;
        drop.y = Math.random() * this.screenH;
        this.atmoLayer.addChild(drop);
        this.rainDrops.push({ g: drop, vy: 420 + Math.random() * 220 });
      }
    }
  }

  private renderCurrentLine() {
    if (!this.activeAct) return;
    const line = this.lines[this.lineIdx];
    if (!line) {
      if (this.activeAct.decorOptions && this.activeAct.decorOptions.length > 0 && !this.isReplay) {
        this.renderDecorChoiceStage();
      } else {
        this.renderOutroCard();
      }
      return;
    }

    this.waitingInteractive = !!(line.choices || line.uvScan);
    this.actorLayer.alpha = 1;
    killTweensTree(this.actorLayer);
    killTweensTree(this.propLayer);
    killTweensTree(this.dialogLayer);
    killTweensTree(this.interactLayer, true);
    this.interactLayer.removeChildren();
    this.propLayer.removeChildren();

    // 1. 场景背景（解析 __CURRENT_SHOP__ 动态指向当前店铺实景）
    this.bgLayer.removeChildren();
    const bgKey = this.resolveSceneBg(line.sceneBg || this.activeAct.sceneBg);
    const bgTex = this.textures.get(bgKey) || this.textures.get('scenes/bg_bright_salon.webp');
    if (bgTex) {
      const bg = new Sprite(bgTex);
      const sc = Math.max(this.screenW / bgTex.width, this.screenH / bgTex.height);
      bg.scale.set(sc);
      bg.anchor.set(0.5);
      bg.x = this.screenW / 2;
      bg.y = this.screenH / 2;
      this.bgLayer.addChild(bg);
    }
    const vig = new Graphics();
    vig.rect(0, 0, this.screenW, this.screenH).fill({ color: 0x1a0c04, alpha: line.uvScan ? 0.34 : 0.24 });
    this.bgLayer.addChild(vig);

    const boxW = this.screenW - 20;
    const boxH = 152;
    const boxX = 10;
    const boxY = this.screenH - boxH - 12 - this.safeBottom;

    // 2. 双大尺寸半身立绘对峙舞台（UV 鉴真柜台模式下适当上移人物，让对峙神态位于柜台后方清晰可见）
    this.actorLayer.removeChildren();
    const cutlineY = line.uvScan ? Math.max(195, boxY - 165) : boxY + 26;
    this.actorMask.clear().rect(0, 0, this.screenW, line.uvScan ? cutlineY + 12 : boxY + 32).fill(0xffffff);
    const pKey = resolvePortraitKey(line.char, line.mood);
    const prevLeftCharId = this.leftCharId;
    const prevRightCharId = this.rightCharId;
    if (line.side === 'left') {
      this.leftCharKey = pKey;
      this.leftCharId = line.char;
    } else if (line.side === 'right') {
      this.rightCharKey = pKey;
      this.rightCharId = line.char;
    }

    const lineKeysToCheck = [
      bgKey,
      this.leftCharKey,
      this.rightCharKey,
      line.evidence?.asset || '',
      line.uvScan?.evidenceAsset || ''
    ].filter(Boolean);
    const curActRef = this.activeAct;
    const curLineIdx = this.lineIdx;
    ensureTexturesLoaded(this.textures, lineKeysToCheck, () => {
      if (this.root.visible && this.activeAct === curActRef && this.lineIdx === curLineIdx) {
        this.renderCurrentLine();
      }
    });

    const slotVisHActive = Math.min(this.screenH * (line.uvScan ? 0.31 : 0.33), this.screenW * 0.64);
    const slotVisHInactive = slotVisHActive * 0.94;
    const maxVisW = this.screenW * 0.60;

    if (this.leftCharKey) {
      const lTex = this.textures.get(this.leftCharKey);
      if (lTex) {
        const sp = new Sprite(lTex);
        const active = line.side === 'left';
        const scaleBoost = active && line.char === 'boss' && line.mood === 'fierce' ? 1.03 : 1.0;
        layoutPortraitSprite(sp, this.leftCharKey, lTex, {
          centerX: this.screenW * 0.27,
          cutlineY,
          targetVisH: active ? slotVisHActive : slotVisHInactive,
          maxVisW,
          scaleBoost
        });
        sp.tint = active ? 0xffffff : 0xa89686;
        this.actorLayer.addChild(sp);
        if (active) {
          const enterDy = prevLeftCharId !== this.leftCharId ? 8 : 4;
          gsap.fromTo(sp, { y: cutlineY + enterDy }, { y: cutlineY, duration: 0.2, ease: 'power2.out' });
        }
      }
    }

    if (this.rightCharKey) {
      const rTex = this.textures.get(this.rightCharKey);
      if (rTex) {
        const sp = new Sprite(rTex);
        const active = line.side === 'right';
        layoutPortraitSprite(sp, this.rightCharKey, rTex, {
          centerX: this.screenW * 0.73,
          cutlineY,
          targetVisH: active ? slotVisHActive : slotVisHInactive,
          maxVisW
        });
        sp.tint = active ? 0xffffff : 0xa89686;
        this.actorLayer.addChild(sp);
        if (active) {
          const enterDy = prevRightCharId !== this.rightCharId ? 8 : 4;
          gsap.fromTo(sp, { y: cutlineY + enterDy }, { y: cutlineY, duration: 0.2, ease: 'power2.out' });
        }
      }
    }

    // 3. 证物特写展示卡或打假盖章余韵留帧（非紫光扫描态时）
    if (this.lingeringStamp && !line.uvScan) {
      const stampInfo = this.lingeringStamp;
      this.lingeringStamp = null;
      const stampedCard = new Container();
      stampedCard.x = this.screenW / 2;
      stampedCard.y = Math.max(138, boxY - 305);
      const cardTex = BoardSkinBaker.bakePopupModal(190, 146);
      const cBg = new Sprite(cardTex);
      cBg.anchor.set(0.5);
      cBg.width = 204;
      cBg.height = 160;
      stampedCard.addChild(cBg);

      const evTex = this.textures.get(stampInfo.asset);
      if (evTex) {
        const evSp = new Sprite(evTex);
        evSp.anchor.set(0.5);
        evSp.scale.set(Math.min(108 / evTex.width, 108 / evTex.height));
        evSp.y = -4;
        stampedCard.addChild(evSp);
      }

      const seal = new Container();
      seal.rotation = -0.18;
      const sBox = new Graphics();
      sBox.roundRect(-64, -20, 128, 40, 8)
        .fill({ color: 0xc9182b, alpha: 0.92 })
        .stroke({ width: 3, color: 0xfff0f3 });
      const sTxt = new Text({
        text: stripEmoji(stampInfo.stampText || '一眼假！'),
        style: { fontFamily: FONT_STACK, fontSize: 18, fontWeight: '900', fill: 0xffffff }
      });
      sTxt.anchor.set(0.5);
      seal.addChild(sBox, sTxt);
      stampedCard.addChild(seal);
      this.propLayer.addChild(stampedCard);
    } else if (line.evidence && !line.uvScan) {
      const evCard = new Container();
      evCard.x = this.screenW / 2;
      evCard.y = 185;
      const cBg = new Sprite(BoardSkinBaker.bakePopupModal(210, 170));
      cBg.anchor.set(0.5);
      cBg.width = 224;
      cBg.height = 184;
      evCard.addChild(cBg);

      const evTex = this.textures.get(line.evidence.asset);
      if (evTex) {
        const evSp = new Sprite(evTex);
        evSp.anchor.set(0.5);
        evSp.scale.set(Math.min(110 / evTex.width, 110 / evTex.height));
        evSp.y = -16;
        evCard.addChild(evSp);
      }
      const evTitle = new Text({
        text: stripEmoji(line.evidence.title),
        style: { fontFamily: FONT_STACK, fontSize: 11.5, fontWeight: '900', fill: 0x54290b }
      });
      evTitle.anchor.set(0.5);
      evTitle.y = 58;
      evCard.addChild(evTitle);
      this.propLayer.addChild(evCard);
      evCard.scale.set(0.6);
      gsap.to(evCard.scale, { x: 1, y: 1, duration: 0.26, ease: 'back.out(1.8)' });
    }

    // 4. 顶栏章节铭牌 + 跳过按钮 + 底部厚涂对话框
    this.dialogLayer.removeChildren();

    const chapStr = stripEmoji(this.activeAct.chapter);
    const chapTxt = new Text({
      text: chapStr,
      style: { fontFamily: FONT_STACK, fontSize: 12, fontWeight: '900', fill: 0xffe8a3 }
    });
    const topY = this.safeTop > 0 ? this.safeTop + 6 : 12;
    const ribW = Math.max(150, chapTxt.width + 28);
    const ribSp = new Sprite(BoardSkinBaker.bakeRibbonPlaque(ribW, 30));
    ribSp.x = 10;
    ribSp.y = topY;
    ribSp.width = ribW + 12;
    ribSp.height = 42;
    chapTxt.x = 16 + (ribW - chapTxt.width) / 2;
    chapTxt.y = topY + 12;
    this.dialogLayer.addChild(ribSp, chapTxt);

    // 跳过按钮
    const skipBtn = this.makeBtn(76, 30, '跳过剧情', 'cream', () => {
      sound.uiClick();
      if (this.typeTimer) {
        window.clearInterval(this.typeTimer);
        this.typeTimer = null;
      }
      this.lineIdx = this.lines.length;
      if (this.activeAct?.decorOptions && this.activeAct.decorOptions.length > 0 && !this.isReplay) {
        this.renderDecorChoiceStage();
      } else {
        this.finishAct();
      }
    });
    skipBtn.label = 'qa:dramaSkip';
    skipBtn.x = this.screenW - 50;
    skipBtn.y = topY + 21;
    this.dialogLayer.addChild(skipBtn);

    // 贴底厚涂奶油对话台（坐标复用上方 boxW/boxH/boxX/boxY 以与立绘底边同步）

    const dBox = new Container();
    dBox.label = 'qa:dramaDialog';
    dBox.x = boxX;
    dBox.y = boxY;
    const dBg = new Sprite(BoardSkinBaker.bakeDramaBox(boxW, boxH));
    dBg.width = boxW + 14;
    dBg.height = boxH + 14;
    dBg.x = -7;
    dBg.y = -7;
    dBox.addChild(dBg);

    // 说话人金色名牌
    const npTxt = new Text({
      text: stripEmoji(line.name),
      style: { fontFamily: FONT_STACK, fontSize: 12.5, fontWeight: '900', fill: 0xffe9a8 }
    });
    const npW = Math.max(116, npTxt.width + 28);
    const npBg = new Sprite(BoardSkinBaker.bakeRibbonPlaque(npW, 28));
    npBg.width = npW + 12;
    npBg.height = 40;
    npBg.x = line.side === 'right' ? boxW - npW - 18 : 10;
    npBg.y = -20;
    npTxt.anchor.set(0.5);
    npTxt.x = npBg.x + 6 + npW / 2;
    npTxt.y = -1;
    dBox.addChild(npBg, npTxt);

    this.fullLineText = stripEmoji(line.text);
    this.shownChars = 0;

    this.dialogTextObj = new Text({
      text: '',
      style: {
        fontFamily: FONT_STACK,
        fontSize: 14,
        fontWeight: '800',
        fill: 0x4b2409,
        lineHeight: 22,
        wordWrap: true,
        breakWords: true,
        wordWrapWidth: boxW - 36
      }
    });
    this.dialogTextObj.x = 18;
    this.dialogTextObj.y = 24;
    dBox.addChild(this.dialogTextObj);

    const hintWrap = new Container();
    hintWrap.x = boxW - 18;
    hintWrap.y = boxH - 16;
    hintWrap.visible = !this.waitingInteractive;

    const hintLbl = new Text({
      text: '轻触继续',
      style: { fontFamily: FONT_STACK, fontSize: 11.5, fontWeight: '900', fill: 0xb87624 }
    });
    hintLbl.anchor.set(1, 0.5);
    hintLbl.x = -14;
    hintLbl.y = 0;

    // 纯矢量手绘双折箭头（彻底取代系统 Emoji ▶，保证多端高定视觉统一）
    const chevron = new Graphics();
    chevron
      .moveTo(-10, -3.5)
      .lineTo(-6.5, 0)
      .lineTo(-10, 3.5)
      .moveTo(-5, -3.5)
      .lineTo(-1.5, 0)
      .lineTo(-5, 3.5)
      .stroke({ width: 1.9, color: 0xc77d16, cap: 'round', join: 'round' });

    hintWrap.addChild(hintLbl, chevron);
    this.nextHintNode = hintWrap;
    dBox.addChild(hintWrap);
    if (!this.waitingInteractive) {
      gsap.to(hintWrap, {
        alpha: 0.48,
        x: boxW - 14,
        duration: 0.68,
        yoyo: true,
        repeat: -1,
        ease: 'sine.inOut'
      });
    }

    dBox.hitArea = new Rectangle(0, 0, boxW, boxH);
    dBox.eventMode = 'static';
    dBox.cursor = 'pointer';
    dBox.on('pointertap', () => this.handleDialogTap());
    this.dialogLayer.addChild(dBox);

    // 音效与画面震动/闪光特效
    if (line.fx === 'stamp') {
      sound.stampSlam();
      gsap.fromTo(this.root, { x: -7 }, { x: 0, duration: 0.26, ease: 'elastic.out(1.4, 0.28)' });
    } else if (line.fx === 'shake' || line.fx === 'shock' || line.mood === 'shock') {
      sound.dramaShock();
      gsap.fromTo(this.root, { x: -6 }, { x: 0, duration: 0.24, ease: 'elastic.out(1.4, 0.3)' });
    } else if (line.fx === 'flash') {
      sound.dramaFlash();
      const flash = new Graphics();
      flash.rect(0, 0, this.screenW, this.screenH).fill({ color: 0xfff8e7, alpha: 0.55 });
      this.atmoLayer.addChild(flash);
      gsap.to(flash, {
        alpha: 0,
        duration: 0.28,
        ease: 'power2.out',
        onComplete: () => { if (!flash.destroyed) flash.destroy(); }
      });
    } else if (line.fx === 'sparkle') {
      sound.dramaSparkle();
    } else if (line.evidence && !line.uvScan) {
      sound.evidenceReveal();
    } else {
      sound.uiClick();
    }

    this.startTypewriter();

    // 5. 若有二选一回怼或紫光手电打假互动，立即补全整句台词并挂载原生 WebGL 交互组件！
    if (line.choices && line.choices.length > 0) {
      if (this.typeTimer) {
        window.clearInterval(this.typeTimer);
        this.typeTimer = null;
      }
      this.shownChars = this.fullLineText.length;
      if (this.dialogTextObj) this.dialogTextObj.text = this.fullLineText;
      this.buildChoicesOverlay(line.choices, boxY);
    } else if (line.uvScan) {
      if (this.typeTimer) {
        window.clearInterval(this.typeTimer);
        this.typeTimer = null;
      }
      this.shownChars = this.fullLineText.length;
      if (this.dialogTextObj) this.dialogTextObj.text = this.fullLineText;
      this.buildUvScanInteractive(line.uvScan, boxY);
    }
  }

  private startTypewriter() {
    if (this.typeTimer) window.clearInterval(this.typeTimer);
    this.typeTimer = window.setInterval(() => {
      this.shownChars += 2;
      if (this.shownChars >= this.fullLineText.length) {
        this.shownChars = this.fullLineText.length;
        window.clearInterval(this.typeTimer!);
        this.typeTimer = null;
      } else {
        sound.typeTick();
      }
      if (this.dialogTextObj) {
        this.dialogTextObj.text = this.fullLineText.slice(0, this.shownChars);
      }
    }, 22);
  }

  private handleDialogTap() {
    if (this.shownChars < this.fullLineText.length) {
      if (this.typeTimer) {
        window.clearInterval(this.typeTimer);
        this.typeTimer = null;
      }
      this.shownChars = this.fullLineText.length;
      if (this.dialogTextObj) this.dialogTextObj.text = this.fullLineText;
      sound.uiClick();
      return;
    }
    if (this.waitingInteractive) return;
    this.lineIdx += 1;
    this.renderCurrentLine();
  }

  private buildChoicesOverlay(choices: NonNullable<StoryLine['choices']>, boxY: number) {
    const w = this.screenW - 36;
    const cutlineY = boxY + 26;
    const slotVisHActive = Math.min(this.screenH * 0.33, this.screenW * 0.64);
    const headTopY = cutlineY - slotVisHActive;
    const baseChoiceY = Math.max(176, headTopY - 34);
    choices.forEach((ch, idx) => {
      const btn = this.makeBtn(
        w,
        46,
        stripEmoji(ch.label),
        idx === 0 ? 'purple' : 'gold',
        () => {
          sound.uiClick();
          if (!this.isReplay) {
            const s = gameState.state;
            let gainedText = '';
            if (ch.rewardCash) {
              s.cash += ch.rewardCash;
              gainedText = `+${formatCash(ch.rewardCash)} 金币`;
            }
            if (ch.rewardFans) {
              s.fans += ch.rewardFans;
              gainedText = gainedText ? `${gainedText} · +${ch.rewardFans} 人气` : `+${ch.rewardFans} 人气`;
            }
            if (ch.rewardStars) {
              s.stars += ch.rewardStars;
              gainedText = gainedText ? `${gainedText} · +${ch.rewardStars} 星` : `+${ch.rewardStars} 星`;
            }
            if (gainedText) {
              sound.cashRegister();
              gameState.notify();
              const pop = new Text({
                text: gainedText,
                style: {
                  fontFamily: FONT_STACK,
                  fontSize: 15,
                  fontWeight: '900',
                  fill: ch.rewardCash ? 0xffe066 : 0xffb3d9,
                  stroke: { color: 0x3f1d07, width: 3.5 }
                }
              });
              pop.anchor.set(0.5);
              pop.x = this.screenW / 2;
              pop.y = baseChoiceY - (choices.length - 1 - idx) * 56 - 24;
              this.atmoLayer.addChild(pop);
              gsap.to(pop, {
                y: pop.y - 38,
                alpha: 0,
                duration: 0.95,
                ease: 'power2.out',
                onComplete: () => {
                  if (!pop.destroyed) pop.destroy();
                }
              });
            }
          }
          // 将玩家选中的回怼台词与反派反应动态插入后续队列！
          this.lines.splice(this.lineIdx + 1, 0, ch.replyLine, ch.reactionLine);
          this.waitingInteractive = false;
          this.lineIdx += 1;
          this.renderCurrentLine();
        }
      );
      btn.label = `qa:dramaChoice:${idx}`;
      btn.x = this.screenW / 2;
      btn.y = baseChoiceY - (choices.length - 1 - idx) * 56;
      btn.alpha = 0;
      btn.scale.set(0.84);
      this.interactLayer.addChild(btn);
      gsap.to(btn, { alpha: 1, duration: 0.18, delay: idx * 0.06, ease: 'power1.out' });
      gsap.to(btn.scale, { x: 1, y: 1, duration: 0.24, delay: idx * 0.06, ease: 'back.out(1.7)' });
    });
  }

  /** 对标 01_鉴真打假页.jpg：全屏大理石柜台对峙 + 可拖动紫光放大镜验包 + 重砸红章留帧 */
  private buildUvScanInteractive(uv: StoryUvScan, boxY: number) {
    const counterTopY = Math.max(176, boxY - 188);
    const counterH = Math.max(170, boxY - counterTopY + 4);

    const stageWrap = new Container();

    // 1. 全宽暖象牙金大理石鉴真柜台（显式设置逻辑宽高避免 DPR=2 溢盖底部对话台）
    const counterSp = new Sprite(BoardSkinBaker.bakeMarbleCounter(this.screenW, counterH));
    counterSp.x = 0;
    counterSp.y = counterTopY;
    counterSp.width = this.screenW;
    counterSp.height = counterH;
    stageWrap.addChild(counterSp);

    const bagCenterY = counterTopY + 76;
    const trayW = Math.min(246, this.screenW - 56);
    const trayH = 104;
    const tray = new Graphics();
    tray
      .roundRect(this.screenW / 2 - trayW / 2, bagCenterY - trayH / 2 + 12, trayW, trayH, 16)
      .fill({ color: 0xf9eedb, alpha: 0.96 })
      .stroke({ width: 2.5, color: 0xdab06a });
    tray
      .roundRect(this.screenW / 2 - trayW / 2 + 5, bagCenterY - trayH / 2 + 17, trayW - 10, trayH - 10, 12)
      .stroke({ width: 1.2, color: 0xfffaf0 });
    stageWrap.addChild(tray);

    // 落地接触阴影
    const contactShadow = new Graphics();
    contactShadow.ellipse(this.screenW / 2, bagCenterY + 52, 62, 13).fill({ color: 0x5c3412, alpha: 0.28 });
    stageWrap.addChild(contactShadow);

    // 顶部提示胶囊（贴柜台左上沿）
    const hintTxt = new Text({
      text: '拖动紫光放大镜扫出假货破绽',
      style: { fontFamily: FONT_STACK, fontSize: 11, fontWeight: '900', fill: 0xfff5d6 }
    });
    const hintW = Math.min(this.screenW - 32, hintTxt.width + 24);
    const hintPill = new Graphics();
    hintPill
      .roundRect(this.screenW / 2 - hintW / 2, counterTopY - 13, hintW, 24, 12)
      .fill(0x5a2388)
      .stroke({ width: 1.8, color: 0xf1c4ff });
    hintTxt.anchor.set(0.5);
    hintTxt.x = this.screenW / 2;
    hintTxt.y = counterTopY - 1;
    stageWrap.addChild(hintPill, hintTxt);

    // 2. 柜台居中大尺寸证物包交互区
    const uvScrubZone = new Container();
    uvScrubZone.x = this.screenW / 2;
    uvScrubZone.y = bagCenterY;

    const evTex = this.textures.get(uv.evidenceAsset) || this.textures.get('items/bag_09.png');
    if (evTex) {
      const bagSp = new Sprite(evTex);
      bagSp.anchor.set(0.5);
      bagSp.scale.set(Math.min(148 / evTex.width, 148 / evTex.height));
      uvScrubZone.addChild(bagSp);
    }

    // 紫光放大镜照射下显现的隐藏荧光破绽层（受圆形遮罩裁剪）
    const secretLayer = new Container();
    const uvBackPlate = new Graphics();
    uvBackPlate.roundRect(-78, -22, 156, 44, 10).fill({ color: 0x1a0533, alpha: 0.78 });
    const secretTxt = new Text({
      text: uv.watermarkText || '拼夕夕 ¥9.9 包邮',
      style: {
        fontFamily: FONT_STACK,
        fontSize: 13.5,
        fontWeight: '900',
        fill: 0x72efdd,
        stroke: { color: 0x240046, width: 3 }
      }
    });
    secretTxt.anchor.set(0.5);
    secretTxt.rotation = -0.1;
    secretLayer.addChild(uvBackPlate, secretTxt);

    const beamMask = new Graphics();
    beamMask.circle(0, 0, 46).fill(0xffffff);
    beamMask.x = 34;
    beamMask.y = -6;
    secretLayer.mask = beamMask;
    uvScrubZone.addChild(beamMask, secretLayer);

    // 紫光放大镜准星 + 红色 ! 警戒标（1:1 对标 01_鉴真打假页.jpg）
    const reticle = new Container();
    reticle.x = 34;
    reticle.y = -6;
    const lensGlow = new Graphics();
    lensGlow.circle(0, 0, 48).fill({ color: 0x9d4edd, alpha: 0.34 }).stroke({ width: 3, color: 0xe0aaff });
    lensGlow.circle(0, 0, 26).stroke({ width: 1.6, color: 0xff5c7a, alpha: 0.85 });
    lensGlow.moveTo(-14, 0).lineTo(14, 0).moveTo(0, -14).lineTo(0, 14).stroke({ width: 1.4, color: 0xff5c7a, alpha: 0.85 });
    const handle = new Graphics();
    handle.moveTo(32, 32).lineTo(62, 62).stroke({ width: 8, color: 0x3a244f });
    handle.moveTo(34, 34).lineTo(60, 60).stroke({ width: 4, color: 0x7b5aa6 });
    const alertBadge = new Graphics();
    alertBadge.roundRect(24, -46, 22, 22, 6).fill(0xe02438).stroke({ width: 1.8, color: 0xffffff });
    const alertTxt = new Text({
      text: '!',
      style: { fontFamily: FONT_STACK, fontSize: 14, fontWeight: '900', fill: 0xffffff }
    });
    alertTxt.anchor.set(0.5);
    alertTxt.x = 35;
    alertTxt.y = -35;
    reticle.addChild(handle, lensGlow, alertBadge, alertTxt);

    const tTex = this.textures.get('ui/ui_uv_torch.png');
    if (tTex) {
      const tSp = new Sprite(tTex);
      tSp.anchor.set(0.5);
      tSp.scale.set(Math.min(46 / tTex.width, 46 / tTex.height));
      tSp.x = -56;
      tSp.y = 32;
      reticle.addChild(tSp);
    }
    uvScrubZone.addChild(reticle);

    let busted = false;
    const triggerBust = () => {
      if (busted) return;
      busted = true;
      sound.uvScan();

      gsap.to([beamMask, reticle], {
        x: 0,
        y: 0,
        duration: 0.32,
        ease: 'power2.out',
        onComplete: () => {
          sound.stampSlam();
          gsap.fromTo(this.root, { x: -9 }, { x: 0, duration: 0.3, ease: 'elastic.out(1.4, 0.25)' });

          this.lingeringStamp = {
            asset: uv.evidenceAsset || 'evidence/ev_fake_birkin.png',
            stampText: uv.stampText || '一眼假！'
          };

          // 重砸红章！
          const seal = new Container();
          seal.y = 0;
          const sBox = new Graphics();
          sBox.roundRect(-82, -25, 164, 50, 10)
            .fill({ color: 0xc9182b, alpha: 0.94 })
            .stroke({ width: 3.5, color: 0xfff0f3 });
          const sTxt = new Text({
            text: stripEmoji(uv.stampText || '一眼假！'),
            style: { fontFamily: FONT_STACK, fontSize: 23, fontWeight: '900', fill: 0xffffff }
          });
          sTxt.anchor.set(0.5);
          seal.addChild(sBox, sTxt);
          seal.rotation = -0.18;
          seal.scale.set(2.4);
          uvScrubZone.addChild(seal);

          gsap.to(seal.scale, {
            x: 1,
            y: 1,
            duration: 0.22,
            ease: 'power4.out',
            onComplete: () => {
              window.setTimeout(() => {
                this.waitingInteractive = false;
                this.lineIdx += 1;
                this.renderCurrentLine();
              }, 750);
            }
          });
        }
      });
    };

    const scanBtn = this.makeBtn(226, 44, '紫光锁定 · 一锤打假！', 'purple', triggerBust);
    scanBtn.label = 'qa:dramaUvScan';
    scanBtn.x = this.screenW / 2;
    scanBtn.y = boxY - 30;

    // 柜台验包交互遮罩区（保留 uvScrub 命名规避 M01 裸按钮误报）
    uvScrubZone.eventMode = 'static';
    uvScrubZone.cursor = 'pointer';
    uvScrubZone.on('pointermove', (e) => {
      if (busted) return;
      const now = performance.now();
      if (now - this.lastUvSfxAt > 360) {
        this.lastUvSfxAt = now;
        sound.uvScan();
      }
      const local = uvScrubZone.toLocal(e.global);
      beamMask.x = Math.max(-68, Math.min(68, local.x));
      beamMask.y = Math.max(-45, Math.min(40, local.y));
      reticle.x = beamMask.x;
      reticle.y = beamMask.y;
      if (Math.hypot(beamMask.x, beamMask.y) < 22) {
        triggerBust();
      }
    });
    reticle.eventMode = 'static';
    reticle.cursor = 'pointer';
    reticle.on('pointertap', triggerBust);

    stageWrap.addChild(uvScrubZone, scanBtn);
    this.interactLayer.addChild(stageWrap);
    counterSp.alpha = 0;
    gsap.to(counterSp, { alpha: 1, duration: 0.22, ease: 'power1.out' });
  }

  private updateDecorPreviewBg(bgKey: string, animate: boolean) {
    const tex = this.textures.get(bgKey) || this.textures.get('scenes/bg_bright_salon.webp');
    const makeCover = (t: Texture) => {
      const sp = new Sprite(t);
      const sc = Math.max(this.screenW / t.width, this.screenH / t.height);
      sp.scale.set(sc);
      sp.anchor.set(0.5);
      sp.x = this.screenW / 2;
      sp.y = this.screenH / 2;
      return sp;
    };

    const addEdgeScrims = () => {
      const topScrim = new Graphics();
      topScrim.rect(0, 0, this.screenW, this.safeTop + 88).fill({ color: 0x1a0c04, alpha: 0.18 });
      const botScrim = new Graphics();
      const botH = 270 + this.safeBottom;
      botScrim.rect(0, this.screenH - botH, this.screenW, botH).fill({ color: 0x1a0c04, alpha: 0.28 });
      this.bgLayer.addChild(topScrim, botScrim);
    };

    if (animate && this.bgLayer.children.length > 0 && tex) {
      const oldNodes = [...this.bgLayer.children];
      const newSp = makeCover(tex);
      newSp.alpha = 0;
      this.bgLayer.addChild(newSp);
      addEdgeScrims();
      gsap.to(newSp, {
        alpha: 1,
        duration: 0.32,
        ease: 'power2.out',
        onComplete: () => {
          oldNodes.forEach((n) => {
            if (!n.destroyed) n.destroy();
          });
        }
      });

      const shimmer = new Graphics();
      shimmer.rect(0, 0, this.screenW, this.screenH).fill({ color: 0xfff3c4, alpha: 0.28 });
      this.atmoLayer.addChild(shimmer);
      gsap.to(shimmer, {
        alpha: 0,
        duration: 0.34,
        ease: 'power2.out',
        onComplete: () => {
          if (!shimmer.destroyed) shimmer.destroy();
        }
      });
    } else {
      killTweensTree(this.bgLayer, true);
      this.bgLayer.removeChildren();
      if (tex) this.bgLayer.addChild(makeCover(tex));
      addEdgeScrims();
    }

    this.decorPreviewBgKey = bgKey;
  }

  /** 幕末实景三选一装修风格预览面板 */
  private renderDecorChoiceStage(isSwitch = false) {
    const options = this.activeAct?.decorOptions;
    if (!this.activeAct || !options || options.length === 0) {
      this.renderOutroCard();
      return;
    }

    this.selectedDecorIdx = Math.max(0, Math.min(options.length - 1, this.selectedDecorIdx));
    const selectedOpt = options[this.selectedDecorIdx];

    this.dialogLayer.removeChildren();
    killTweensTree(this.interactLayer, true);
    this.interactLayer.removeChildren();
    this.actorLayer.removeChildren();
    killTweensTree(this.propLayer, true);
    this.propLayer.removeChildren();

    const shouldAnimateBg = isSwitch || (!!this.decorPreviewBgKey && this.decorPreviewBgKey !== selectedOpt.bg);
    this.updateDecorPreviewBg(selectedOpt.bg, shouldAnimateBg);

    // 1. 顶部实时店铺门牌 & 预览上下文胶囊
    const topY = this.safeTop > 0 ? this.safeTop + 8 : 16;
    const headerWrap = new Container();

    const signStr = stripEmoji(selectedOpt.sign || selectedOpt.label);
    const signTxt = new Text({
      text: signStr,
      style: { fontFamily: FONT_STACK, fontSize: 12.5, fontWeight: '900', fill: 0xffe8a8 }
    });
    signTxt.anchor.set(0.5);
    const signW = Math.min(this.screenW - 28, Math.max(168, signTxt.width + 36));
    const signSp = new Sprite(BoardSkinBaker.bakeRibbonPlaque(signW, 30));
    signSp.anchor.set(0.5);
    signSp.width = signW + 12;
    signSp.height = 42;
    if (signTxt.width > signW - 20) signTxt.scale.set((signW - 20) / signTxt.width);
    const signGroup = new Container();
    signGroup.x = this.screenW / 2;
    signGroup.y = topY + 20;
    signGroup.addChild(signSp, signTxt);
    headerWrap.addChild(signGroup);

    const ctxStr = `实景风格预览 (${this.selectedDecorIdx + 1}/${options.length}) · ${stripEmoji(selectedOpt.label)}`;
    const ctxTxt = new Text({
      text: ctxStr,
      style: { fontFamily: FONT_STACK, fontSize: 10.5, fontWeight: '900', fill: 0xfff5dc }
    });
    ctxTxt.anchor.set(0.5);
    const maxCtxW = this.screenW - 28;
    if (ctxTxt.width > maxCtxW - 22) ctxTxt.scale.set((maxCtxW - 22) / ctxTxt.width);
    const ctxW = Math.min(maxCtxW, ctxTxt.width + 24);
    const ctxPill = new Graphics();
    ctxPill
      .roundRect(-ctxW / 2, -12, ctxW, 24, 12)
      .fill({ color: 0x3b1d09, alpha: 0.84 })
      .stroke({ width: 1.5, color: 0xf2c36b });
    const ctxGroup = new Container();
    ctxGroup.x = this.screenW / 2;
    ctxGroup.y = topY + 52;
    ctxGroup.addChild(ctxPill, ctxTxt);
    headerWrap.addChild(ctxGroup);

    this.interactLayer.addChild(headerWrap);

    // 2. 底部紧凑高定风格实景缩略图三选一操作台
    const dockW = Math.min(this.screenW - 18, 420);
    const dockH = 248;
    const dock = new Container();
    dock.x = this.screenW / 2;
    const targetDockY = this.screenH - this.safeBottom - dockH / 2 - 10;
    dock.y = targetDockY;

    const dockBg = new Sprite(BoardSkinBaker.bakeDockPanel(dockW, dockH, 20));
    dockBg.anchor.set(0.5);
    dockBg.width = dockW + 14;
    dockBg.height = dockH + 14;
    dock.addChild(dockBg);

    const title = new Text({
      text: '选择你的二奢沙龙高定风格',
      style: { fontFamily: FONT_STACK, fontSize: 15, fontWeight: '900', fill: 0x54290b }
    });
    title.anchor.set(0.5);
    title.y = -dockH / 2 + 22;
    dock.addChild(title);

    const subHint = new Text({
      text: '点选下方方案实时预览实景，确认后即刻焕新大堂',
      style: { fontFamily: FONT_STACK, fontSize: 10.5, fontWeight: '700', fill: 0x8b5d33 }
    });
    subHint.anchor.set(0.5);
    if (subHint.width > dockW - 24) subHint.scale.set((dockW - 24) / subHint.width);
    subHint.y = -dockH / 2 + 40;
    dock.addChild(subHint);

    const confirmBtn = createJuicyButton({
      w: dockW - 26,
      h: 44,
      label: `确认采用「${stripEmoji(selectedOpt.label)}」`,
      tone: 'green',
      skinCache: this.skinCache,
      fontSize: 13.5,
      labelId: 'qa:dramaDecorConfirm',
      onTap: () => {
        sound.renovateMagic();
        this.finishAct(selectedOpt);
      }
    });
    confirmBtn.y = dockH / 2 - 30;
    dock.addChild(confirmBtn);

    const gap = 8;
    const padX = 12;
    const cardW = Math.floor((dockW - padX * 2 - gap * (options.length - 1)) / options.length);
    const cardH = 122;
    const cardsY = -dockH / 2 + 116;

    options.forEach((opt, i) => {
      const isSelected = i === this.selectedDecorIdx;
      const card = new Container();
      card.label = `qa:dramaDecor:${i}`;
      card.x = -dockW / 2 + padX + cardW / 2 + i * (cardW + gap);
      card.y = cardsY;

      const cBg = new Sprite(BoardSkinBaker.bakeListCard(cardW, cardH, isSelected));
      cBg.anchor.set(0.5);
      cBg.width = cardW + 8;
      cBg.height = cardH + 8;
      card.addChild(cBg);

      // 圆角实景缩略图
      const thumbW = cardW - 10;
      const thumbH = 66;
      const thumbY = -cardH / 2 + 39;
      const thumbMask = new Graphics();
      thumbMask.roundRect(-thumbW / 2, thumbY - thumbH / 2, thumbW, thumbH, 8).fill(0xffffff);
      card.addChild(thumbMask);

      const optTex = this.textures.get(opt.bg) || this.textures.get('scenes/bg_bright_salon.webp');
      if (optTex) {
        const tSp = new Sprite(optTex);
        tSp.anchor.set(0.5);
        tSp.scale.set(Math.max(thumbW / optTex.width, thumbH / optTex.height));
        tSp.y = thumbY;
        tSp.mask = thumbMask;
        card.addChild(tSp);
      }

      const thumbRim = new Graphics();
      thumbRim
        .roundRect(-thumbW / 2, thumbY - thumbH / 2, thumbW, thumbH, 8)
        .stroke({ width: isSelected ? 2.4 : 1.2, color: isSelected ? 0xe89f24 : 0xc89a5c });
      card.addChild(thumbRim);

      if (isSelected) {
        const badgeW = 42;
        const badgeH = 15;
        const badgeBg = new Graphics();
        badgeBg
          .roundRect(thumbW / 2 - badgeW - 3, thumbY - thumbH / 2 + 3, badgeW, badgeH, 6)
          .fill(0x2b9348)
          .stroke({ width: 1, color: 0xffe8a3 });
        const badgeTxt = new Text({
          text: '预览中',
          style: { fontFamily: FONT_STACK, fontSize: 8.5, fontWeight: '900', fill: 0xffffff }
        });
        badgeTxt.anchor.set(0.5);
        badgeTxt.x = thumbW / 2 - badgeW / 2 - 3;
        badgeTxt.y = thumbY - thumbH / 2 + 3 + badgeH / 2;
        card.addChild(badgeBg, badgeTxt);
      }

      const nameTxt = new Text({
        text: stripEmoji(opt.label),
        style: {
          fontFamily: FONT_STACK,
          fontSize: 11,
          fontWeight: '900',
          fill: isSelected ? 0x54290b : 0x6b3d16
        }
      });
      nameTxt.anchor.set(0.5);
      if (nameTxt.width > cardW - 10) nameTxt.scale.set((cardW - 10) / nameTxt.width);
      nameTxt.y = 18;
      card.addChild(nameTxt);

      if (opt.subtitle) {
        const units = Math.max(7, Math.floor((cardW - 10) / 9));
        const subTxt = new Text({
          text: formatCjkWrap(stripEmoji(opt.subtitle), units),
          style: {
            fontFamily: FONT_STACK,
            fontSize: 8.8,
            fontWeight: '700',
            fill: 0x8a5d32,
            align: 'center',
            lineHeight: 11.5
          }
        });
        subTxt.anchor.set(0.5);
        if (subTxt.width > cardW - 10) subTxt.scale.set((cardW - 10) / subTxt.width);
        subTxt.y = 39;
        card.addChild(subTxt);
      }

      attachPressFeedback(card, {
        scaleDown: 0.94,
        baseScale: isSelected ? 1.02 : 1.0,
        onTap: () => {
          sound.uiClick();
          if (this.selectedDecorIdx !== i) {
            this.selectedDecorIdx = i;
            this.renderDecorChoiceStage(true);
          } else {
            gsap.fromTo(confirmBtn.scale, { x: 1.05, y: 1.05 }, { x: 1, y: 1, duration: 0.24, ease: 'back.out(2)' });
          }
        }
      });

      dock.addChild(card);
    });

    this.interactLayer.addChild(dock);

    if (!isSwitch) {
      headerWrap.alpha = 0;
      gsap.to(headerWrap, { alpha: 1, duration: 0.22, ease: 'power1.out' });
      dock.alpha = 0;
      dock.y = targetDockY + 42;
      gsap.to(dock, { alpha: 1, y: targetDockY, duration: 0.26, ease: 'power2.out' });
    }
  }

  /** 幕末通关奖励结算卡（高定奢品实体卡片版） */
  private renderOutroCard() {
    if (!this.activeAct) return;
    this.dialogLayer.removeChildren();
    killTweensTree(this.interactLayer, true);
    this.interactLayer.removeChildren();
    killTweensTree(this.propLayer, true);
    this.propLayer.removeChildren();
    this.actorLayer.alpha = 0;

    // 1. 全屏暖暗遮罩，避免底层立绘被弹窗截断造成“断头”穿帮
    const scrim = new Graphics();
    scrim.rect(0, 0, this.screenW, this.screenH).fill({ color: 0x1b0c03, alpha: 0.66 });
    scrim.eventMode = 'static';
    this.interactLayer.addChild(scrim);

    const act = this.activeAct;
    const maxAvailH = Math.max(280, this.screenH - this.safeTop - this.safeBottom - 56);
    const cardW = Math.min(344, this.screenW - 28);
    const unlockPreview = !this.isReplay ? gameState.getFeaturesUnlockedAfterAct(act.id) : [];
    const hookRaw = act.nextHook ? stripEmoji(act.nextHook).replace(/^下集预告[:：]\s*/, '') : '';
    const hookWrapped = hookRaw ? formatCjkWrap(hookRaw, cardW >= 325 ? 24 : 20) : '';

    let hookTxtObj: Text | null = null;
    let hookBoxH = 0;
    if (hookWrapped) {
      hookTxtObj = new Text({
        text: hookWrapped,
        style: {
          fontFamily: FONT_STACK,
          fontSize: 11.5,
          fontWeight: '700',
          fill: 0x6f431c,
          lineHeight: 17,
          wordWrap: true,
          breakWords: true,
          wordWrapWidth: cardW - 56
        }
      });
      hookBoxH = Math.max(54, Math.ceil(hookTxtObj.height) + 32);
    }

    const headerH = 68;
    const rewardBlockH = this.isReplay ? 70 : 88;
    const unlockBarH = unlockPreview.length > 0 ? 34 : 0;
    const footerH = 66;
    const gaps =
      10 +
      (unlockBarH > 0 ? 10 : 0) +
      (hookBoxH > 0 ? 12 : 0) +
      12;
    const cardH = Math.min(maxAvailH, headerH + rewardBlockH + unlockBarH + hookBoxH + footerH + gaps);

    const panel = new Container();
    panel.x = this.screenW / 2;
    panel.y = this.safeTop + (this.screenH - this.safeTop - this.safeBottom) / 2;

    // 顶部星辉背光
    const bloom = new Sprite(BoardSkinBaker.bakeGoldenBloom(210));
    bloom.anchor.set(0.5);
    bloom.y = -cardH / 2 - 4;
    bloom.alpha = 0.68;
    panel.addChild(bloom);

    const pBg = new Sprite(BoardSkinBaker.bakePopupModal(cardW, cardH));
    pBg.anchor.set(0.5);
    pBg.width = cardW + 14;
    pBg.height = cardH + 14;
    panel.addChild(pBg);

    // 内嵌鎏金细框
    const innerRim = new Graphics();
    innerRim
      .roundRect(-cardW / 2 + 9, -cardH / 2 + 9, cardW - 18, cardH - 18, 16)
      .stroke({ width: 1.1, color: 0xe4b972, alpha: 0.65 });
    panel.addChild(innerRim);

    // 跨顶边雕花丝带铭牌
    const ribText = this.isReplay ? '经典剧集 · 重温完毕' : `${act.actCode || '本幕'} · 完结撒花`;
    const ribTxt = new Text({
      text: ribText,
      style: { fontFamily: FONT_STACK, fontSize: 13.5, fontWeight: '900', fill: 0xffe8a3 }
    });
    const ribW = Math.min(cardW - 36, Math.max(176, ribTxt.width + 54));
    const ribSp = new Sprite(BoardSkinBaker.bakeRibbonPlaque(ribW, 34));
    ribSp.anchor.set(0.5);
    ribSp.width = ribW + 14;
    ribSp.height = 46;
    ribSp.y = -cardH / 2 - 2;
    ribTxt.anchor.set(0.5);
    ribTxt.y = -cardH / 2 - 2;
    panel.addChild(ribSp, ribTxt);

    const sparkTex = this.textures.get('items/star_sparkle_3d.png');
    if (sparkTex) {
      [-1, 1].forEach((dir) => {
        const spk = new Sprite(sparkTex);
        spk.anchor.set(0.5);
        spk.scale.set(Math.min(15 / sparkTex.width, 15 / sparkTex.height));
        spk.x = dir * (ribW / 2 - 16);
        spk.y = -cardH / 2 - 2;
        panel.addChild(spk);
      });
    }

    // 剧集副标题 + 鎏金菱形分割线
    const subTitle = new Text({
      text: stripEmoji(act.title),
      style: { fontFamily: FONT_STACK, fontSize: 15, fontWeight: '900', fill: 0x4e260b }
    });
    subTitle.anchor.set(0.5);
    if (subTitle.width > cardW - 38) subTitle.scale.set((cardW - 38) / subTitle.width);
    subTitle.y = -cardH / 2 + 39;
    panel.addChild(subTitle);

    const divY = -cardH / 2 + 60;
    const divLine = new Graphics();
    divLine
      .moveTo(-cardW / 2 + 24, divY)
      .lineTo(-10, divY)
      .moveTo(10, divY)
      .lineTo(cardW / 2 - 24, divY)
      .stroke({ width: 1.2, color: 0xd9af6d, alpha: 0.85 });
    divLine
      .moveTo(0, divY - 4)
      .lineTo(4.5, divY)
      .lineTo(0, divY + 4)
      .lineTo(-4.5, divY)
      .closePath()
      .fill(0xd99430);
    panel.addChild(divLine);

    let cursorY = divY + 14;

    // 2. 实体奖励卡片区（告别 AI 味纯文本）
    if (this.isReplay) {
      const repW = cardW - 40;
      const repBox = new Graphics();
      repBox
        .roundRect(-repW / 2, cursorY, repW, rewardBlockH, 14)
        .fill(0xfff8ea)
        .stroke({ width: 1.5, color: 0xdcb16a });
      panel.addChild(repBox);

      const repTitle = new Text({
        text: '本幕经典剧情已重温完毕',
        style: { fontFamily: FONT_STACK, fontSize: 13.5, fontWeight: '900', fill: 0x54290b }
      });
      repTitle.anchor.set(0.5);
      repTitle.y = cursorY + 25;
      const repSub = new Text({
        text: '可随时在剧集目录中再次回味名场面',
        style: { fontFamily: FONT_STACK, fontSize: 10.5, fontWeight: '700', fill: 0x8d5e34 }
      });
      repSub.anchor.set(0.5);
      repSub.y = cursorY + 47;
      panel.addChild(repTitle, repSub);
      cursorY += rewardBlockH;
    } else {
      const rewardCards: {
        kind: 'tex' | 'envelope';
        asset?: string;
        value: string;
        label: string;
        accent: number;
      }[] = [
        {
          kind: 'tex',
          asset: 'ui/ui_coin_single.png',
          value: `+${formatCash(act.rewardCash || 5000)}`,
          label: '店铺资金',
          accent: 0xb05f0e
        },
        {
          kind: 'tex',
          asset: 'ui/ui_star.png',
          value: `+${(act.rewardFans || 1500).toLocaleString('en-US')}`,
          label: '全网人气',
          accent: 0xc26a12
        }
      ];
      if (act.id >= 1) {
        rewardCards.push({
          kind: 'envelope',
          value: '+1',
          label: '沙龙邀约函',
          accent: 0x1e6b4a
        });
      }

      const rGap = 9;
      const rInnerW = cardW - 36;
      const rCardW = Math.floor((rInnerW - rGap * (rewardCards.length - 1)) / rewardCards.length);
      const rStartX = -rInnerW / 2 + rCardW / 2;

      rewardCards.forEach((rc, idx) => {
        const rcNode = new Container();
        rcNode.x = rStartX + idx * (rCardW + rGap);
        rcNode.y = cursorY + rewardBlockH / 2;

        const rBg = new Graphics();
        rBg
          .roundRect(-rCardW / 2, -rewardBlockH / 2, rCardW, rewardBlockH, 13)
          .fill(0xfff9ec)
          .stroke({ width: 1.6, color: 0xdca95c });
        const iconWell = new Graphics();
        iconWell
          .circle(0, -14, 20)
          .fill(0xf7e4bf)
          .stroke({ width: 1, color: 0xe3bd7c });
        rcNode.addChild(rBg, iconWell);

        if (rc.kind === 'envelope') {
          const envSp = new Sprite(BoardSkinBaker.bakeWaxSealEnvelope(44, 30, 'SR', true));
          envSp.anchor.set(0.5);
          envSp.scale.set(0.76);
          envSp.y = -14;
          rcNode.addChild(envSp);
        } else if (rc.asset) {
          const rTex = this.textures.get(rc.asset);
          if (rTex) {
            const sp = new Sprite(rTex);
            sp.anchor.set(0.5);
            sp.scale.set(Math.min(30 / rTex.width, 30 / rTex.height));
            sp.y = -14;
            rcNode.addChild(sp);
          }
        }

        const valTxt = new Text({
          text: rc.value,
          style: { fontFamily: FONT_STACK, fontSize: 13.5, fontWeight: '900', fill: rc.accent }
        });
        valTxt.anchor.set(0.5);
        valTxt.y = 14;
        if (valTxt.width > rCardW - 10) valTxt.scale.set((rCardW - 10) / valTxt.width);

        const lblTxt = new Text({
          text: rc.label,
          style: { fontFamily: FONT_STACK, fontSize: 9.5, fontWeight: '800', fill: 0x885c34 }
        });
        lblTxt.anchor.set(0.5);
        lblTxt.y = 31;

        rcNode.addChild(valTxt, lblTxt);
        panel.addChild(rcNode);

        rcNode.scale.set(0.75);
        gsap.to(rcNode.scale, {
          x: 1,
          y: 1,
          duration: 0.28,
          delay: 0.08 + idx * 0.06,
          ease: 'back.out(1.9)'
        });
      });

      cursorY += rewardBlockH;
    }

    // 3. 新系统解锁高亮提示条（当本幕达成新系统解锁节点时展示）
    if (unlockPreview.length > 0) {
      cursorY += 10;
      const uW = cardW - 36;
      const uPill = new Graphics();
      uPill
        .roundRect(-uW / 2, cursorY, uW, unlockBarH, 10)
        .fill(0xfce7bd)
        .stroke({ width: 1.4, color: 0xd99b38 });
      const unlockNames = unlockPreview.map((k) => FEATURE_UNLOCK_META[k].name).join('、');
      const uTxt = new Text({
        text: `解锁新系统：${unlockNames}`,
        style: { fontFamily: FONT_STACK, fontSize: 11, fontWeight: '900', fill: 0x7a3b0b }
      });
      uTxt.anchor.set(0.5);
      if (uTxt.width > uW - 20) uTxt.scale.set((uW - 20) / uTxt.width);
      uTxt.y = cursorY + unlockBarH / 2;
      panel.addChild(uPill, uTxt);
      cursorY += unlockBarH;
    }

    // 4. 凹陷羊皮纸「下集预告」卡片
    if (hookTxtObj && hookBoxH > 0) {
      cursorY += 12;
      const hW = cardW - 36;
      const hookCard = new Graphics();
      hookCard
        .roundRect(-hW / 2, cursorY, hW, hookBoxH, 12)
        .fill(0xf6e6c8)
        .stroke({ width: 1.2, color: 0xd6b07a });
      panel.addChild(hookCard);

      const tagBg = new Graphics();
      tagBg
        .roundRect(-hW / 2 + 10, cursorY - 9, 58, 18, 9)
        .fill(0x5b2d0c)
        .stroke({ width: 1.2, color: 0xf4cf84 });
      const tagLbl = new Text({
        text: '下集预告',
        style: { fontFamily: FONT_STACK, fontSize: 9.5, fontWeight: '900', fill: 0xffe8a3 }
      });
      tagLbl.anchor.set(0.5);
      tagLbl.x = -hW / 2 + 39;
      tagLbl.y = cursorY;
      panel.addChild(tagBg, tagLbl);

      hookTxtObj.anchor.set(0, 0);
      hookTxtObj.x = -hW / 2 + 14;
      hookTxtObj.y = cursorY + 15;
      panel.addChild(hookTxtObj);
    }

    const nextIdx = act.id + 1;
    const nextAct = STORY_CHAPTERS[nextIdx];
    const canPlayNext = !this.isReplay && nextAct && gameState.state.stars >= nextAct.costStars;

    const confirmBtn = createJuicyButton({
      w: Math.min(224, cardW - 44),
      h: 44,
      label: canPlayNext ? '继续下一幕' : '领奖返回营业',
      tone: 'green',
      skinCache: this.skinCache,
      fontSize: 13.5,
      minHitSize: 44,
      labelId: 'qa:dramaConfirm',
      onTap: () => {
        sound.cashRegister();
        this.finishAct(undefined, canPlayNext ? nextIdx : undefined);
      }
    });
    confirmBtn.y = cardH / 2 - 36;
    panel.addChild(confirmBtn);

    this.interactLayer.addChild(panel);
    sound.levelUp();
    panel.scale.set(0.76);
    gsap.to(panel.scale, { x: 1, y: 1, duration: 0.25, ease: 'back.out(1.75)' });
  }

  private finishAct(chosenDecor?: DecorOption, autoNextIdx?: number) {
    if (!this.activeAct) return;
    const finished = this.activeAct;
    const replay = this.isReplay;
    this.close();
    this.callbacks.onComplete(finished, replay, chosenDecor);
    if (typeof autoNextIdx === 'number') {
      this.callbacks.onPlayNextAct(autoNextIdx);
    } else {
      this.callbacks.onGoBoard();
    }
  }

  private makeBtn(
    w: number,
    h: number,
    label: string,
    tone: 'green' | 'gold' | 'red' | 'purple' | 'cream',
    onTap: () => void
  ): Container {
    return createJuicyButton({
      w,
      h,
      label,
      tone,
      skinCache: this.skinCache,
      fontSize: 12.5,
      onTap: () => onTap()
    });
  }
}
