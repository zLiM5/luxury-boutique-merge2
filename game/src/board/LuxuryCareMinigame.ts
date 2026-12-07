import gsap from 'gsap';
import { Application, BlurFilter, Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import { sound } from '../audio/SoundManager';
import { getItemMeta } from '../core/GameState';
import { loadTexturesBatched } from '../core/TextureLoader';
import { ChainKey } from '../core/types';
import { attachPressFeedback, createCloseButton, killTweensTree, safeClearChildren, UI_FONT_STACK } from '../core/UiFactory';
import { platform } from '../sdk/PlatformAdapter';
import { BoardSkinBaker } from './BoardSkinBaker';

export interface CareMinigameCallbacks {
  onSuccess: (cellIdx: number, bonusCoins: number) => void;
  onCancel: () => void;
}

const FONT_STACK = UI_FONT_STACK;

/**
 * 1:1 对标《02_奢护翻新页.jpg》纯 WebGL 奢护翻新微操关卡：
 * - 底层高清 99新奢品 + 顶层实时可擦除 Canvas2D Alpha Mask 战损发霉污渍层
 * - 底部三段工具切换（泡沫喷雾 -> 马毛软刷 -> 抛光金布）
 * - 顶部实时估值飙升进度条 + 擦除达 85% 触发 45° 金色扫光焕新解锁！
 */
export class LuxuryCareMinigame {
  public root = new Container();
  private app: Application;
  private textures: Map<string, Texture>;
  private skinCache: Map<string, Texture>;
  private screenW: number;
  private screenH: number;
  private safeTop = 0;
  private safeBottom = 0;
  private callbacks: CareMinigameCallbacks;

  private activeCellIdx = -1;
  private activeChain: ChainKey = 'bag';
  private activeLv = 4;
  private activeTool: 0 | 1 | 2 = 1; // 0:泡沫喷雾 1:马毛刷 2:抛光金布

  // 实时擦除画布与网格采样进度
  private grimeCanvas!: HTMLCanvasElement;
  private grimeCtx!: CanvasRenderingContext2D;
  private grimeTex: Texture | null = null;
  private grimeSprite: Sprite | null = null;
  private gridCols = 14;
  private gridRows = 14;
  private clearedCells = new Set<number>();
  private progressPct = 0;
  private lastStepSoundBucket = 0;
  private lastBrushSfxAt = 0;
  private completed = false;

  private progressFill?: Graphics;
  private valText?: Text;
  private toolFollowSprite?: Sprite;
  private vfxLayer = new Container();
  private bagCenterX = 215;
  private bagCenterY = 400;
  private bagDisplaySize = 270;
  private isPointerDown = false;
  private closing = false;

  constructor(
    app: Application,
    textures: Map<string, Texture>,
    skinCache: Map<string, Texture>,
    w: number,
    h: number,
    callbacks: CareMinigameCallbacks
  ) {
    this.app = app;
    this.textures = textures;
    this.skinCache = skinCache;
    this.screenW = w;
    this.screenH = h;
    this.callbacks = callbacks;

    this.root.visible = false;
    this.root.eventMode = 'static';
    this.app.stage.addChild(this.root);
  }

  public resize(w: number, h: number, safeTop = 0, safeBottom = 0) {
    this.screenW = w;
    this.screenH = h;
    this.safeTop = safeTop;
    this.safeBottom = safeBottom;
    if (this.root.visible) {
      this.buildStage();
    }
  }

  public isOpen(): boolean {
    return this.root.visible && !this.closing;
  }

  public getQaState() {
    return {
      open: this.isOpen(),
      cellIdx: this.activeCellIdx,
      chain: this.activeChain,
      lv: this.activeLv,
      activeTool: this.activeTool,
      progressPct: this.progressPct,
      completed: this.completed,
      bagCenter: { x: this.bagCenterX, y: this.bagCenterY, size: this.bagDisplaySize }
    };
  }

  public async open(cellIdx: number, chain: ChainKey, lv: number) {
    gsap.killTweensOf(this.root, 'alpha');
    this.closing = false;
    this.root.interactiveChildren = true;
    this.activeCellIdx = cellIdx;
    this.activeChain = chain;
    this.activeLv = lv;
    this.activeTool = 1;
    this.clearedCells.clear();
    this.progressPct = 0;
    this.lastStepSoundBucket = 0;
    this.completed = false;
    this.isPointerDown = false;

    const needed = [
      'scenes/bg_bright_salon.webp',
      'ui/care_tool_spray.png',
      'ui/care_tool_brush.png',
      'ui/care_tool_cloth.png',
      'ui/care_foam_cluster.png',
      'items/star_sparkle_3d.png',
      getItemMeta(chain, lv).asset
    ];
    await loadTexturesBatched(this.textures, needed, 6, 3);

    this.buildStage();
    this.root.visible = true;
    gsap.killTweensOf(this.root, 'alpha');
    this.root.alpha = 1;
    sound.uiClick();
  }

  public close(animated = false) {
    this.closing = true;
    const cleanup = () => {
      this.closing = false;
      this.root.visible = false;
      this.root.alpha = 1;
      safeClearChildren(this.root);
      if (this.grimeTex) {
        this.grimeTex.destroy(true);
        this.grimeTex = null;
      }
    };
    if (animated && this.root.visible) {
      this.root.interactiveChildren = false;
      gsap.killTweensOf(this.root, 'alpha');
      gsap.to(this.root, {
        alpha: 0,
        duration: 0.16,
        ease: 'power1.in',
        onComplete: () => {
          this.root.interactiveChildren = true;
          cleanup();
        }
      });
      return;
    }
    gsap.killTweensOf(this.root, 'alpha');
    this.root.interactiveChildren = true;
    cleanup();
  }

  private buildStage() {
    this.root.removeChildren();
    this.vfxLayer = new Container();

    // 1. 景深虚化高奢展厅背景 + 层次感大理石操作台面（对标 02_奢护翻新页.jpg）
    const bgTex = this.textures.get('scenes/bg_bright_salon.webp');
    if (bgTex) {
      const bg = new Sprite(bgTex);
      const sc = Math.max(this.screenW / bgTex.width, this.screenH / bgTex.height);
      bg.scale.set(sc);
      bg.anchor.set(0.5);
      bg.x = this.screenW / 2;
      bg.y = this.screenH / 2;
      bg.alpha = 0.88;
      bg.filters = [new BlurFilter({ strength: 8, quality: 3 })];
      this.root.addChild(bg);
    }

    const veil = new Graphics();
    veil.rect(0, 0, this.screenW, this.screenH).fill({ color: 0xfff3d8, alpha: 0.28 });
    this.root.addChild(veil);

    // 大理石工作台面 + 羊皮护理托垫（对标 02_奢护翻新页.jpg，显式设置逻辑宽高匹配 DPR=2 画布）
    const tableY = this.screenH * 0.53;
    const tableH = Math.max(120, Math.ceil(this.screenH - tableY));
    const tableSp = new Sprite(BoardSkinBaker.bakeMarbleCounter(this.screenW, tableH));
    tableSp.x = 0;
    tableSp.y = tableY;
    tableSp.width = this.screenW;
    tableSp.height = tableH;
    this.root.addChild(tableSp);

    // 2. 顶部估值飙升进度条 + 翡翠绿光泽条 + 右侧立体翻倍大箭头徽章 + 3D 关闭按钮
    const meta = getItemMeta(this.activeChain, this.activeLv);
    const barW = Math.min(258, this.screenW - 134);
    const barX = (this.screenW - barW) / 2 - 12;
    const barY = this.safeTop > 0 ? this.safeTop + 10 : 26;

    const barTrack = new Graphics();
    barTrack.roundRect(barX, barY, barW, 28, 14).fill(0x4d280d).stroke({ width: 2.8, color: 0xf4c362 });
    this.root.addChild(barTrack);

    this.progressFill = new Graphics();
    this.root.addChild(this.progressFill);

    const crownCoin = this.makeSprite('ui/ui_coin_single.png', 38);
    crownCoin.x = barX - 2;
    crownCoin.y = barY + 14;
    this.root.addChild(crownCoin);

    const upArrowSp = new Sprite(BoardSkinBaker.bakeUpArrowEmblem(42));
    upArrowSp.anchor.set(0.5);
    upArrowSp.width = 44;
    upArrowSp.height = 44;
    upArrowSp.x = barX + barW + 4;
    upArrowSp.y = barY + 12;
    this.root.addChild(upArrowSp);

    this.valText = new Text({
      text: `奢护翻新 · ${meta.name}（0%）`,
      style: {
        fontFamily: FONT_STACK,
        fontSize: 13.5,
        fontWeight: '900',
        fill: 0x4d2308,
        stroke: { color: 0xfff8ea, width: 2.5 }
      }
    });
    this.valText.anchor.set(0.5);
    this.valText.x = this.screenW / 2;
    this.valText.y = barY + 48;
    this.root.addChild(this.valText);

    const closeBtn = createCloseButton({
      skinCache: this.skinCache,
      labelId: 'qa:careClose',
      onTap: () => {
        sound.uiClick();
        this.close(true);
        this.callbacks.onCancel();
      }
    });
    closeBtn.x = this.screenW - 28;
    closeBtn.y = barY + 14;
    this.root.addChild(closeBtn);

    // 3. 放大居中奢品本体 + 羊皮金边托垫 + 稳固落地接触阴影 + 实时可擦除战损污渍层
    this.bagCenterX = this.screenW / 2;
    this.bagCenterY = this.screenH * 0.435;
    this.bagDisplaySize = Math.min(342, this.screenW * 0.84);

    const shadowBaseY = this.bagCenterY + this.bagDisplaySize * 0.40;
    const matW = Math.min(this.screenW - 36, this.bagDisplaySize * 0.96);
    const matH = 68;
    const careMat = new Graphics();
    careMat
      .roundRect(this.bagCenterX - matW / 2, shadowBaseY - 14, matW, matH, 18)
      .fill({ color: 0xf9ebd0, alpha: 0.94 })
      .stroke({ width: 2.4, color: 0xd7ab60 });
    careMat
      .roundRect(this.bagCenterX - matW / 2 + 5, shadowBaseY - 9, matW - 10, matH - 10, 14)
      .stroke({ width: 1.2, color: 0xfffaf0 });
    this.root.addChild(careMat);

    const floorShadow = new Graphics();
    floorShadow.ellipse(this.bagCenterX, shadowBaseY + 6, this.bagDisplaySize * 0.44, 19)
      .fill({ color: 0x5c3412, alpha: 0.18 });
    floorShadow.ellipse(this.bagCenterX, shadowBaseY, this.bagDisplaySize * 0.35, 11)
      .fill({ color: 0x3f2209, alpha: 0.36 });
    this.root.addChild(floorShadow);

    const itemTex = this.textures.get(meta.asset);
    if (itemTex) {
      const cleanSp = new Sprite(itemTex);
      cleanSp.anchor.set(0.5);
      cleanSp.scale.set(Math.min(this.bagDisplaySize / itemTex.width, this.bagDisplaySize / itemTex.height));
      cleanSp.x = this.bagCenterX;
      cleanSp.y = this.bagCenterY;
      this.root.addChild(cleanSp);

      // 离屏生成与奢品同轮廓的战损污渍+发霉斑+暗沉氧化层
      this.bakeGrimeOverlay(itemTex);
      if (this.grimeTex) {
        this.grimeSprite = new Sprite(this.grimeTex);
        this.grimeSprite.anchor.set(0.5);
        this.grimeSprite.width = this.bagDisplaySize;
        this.grimeSprite.height = this.bagDisplaySize;
        this.grimeSprite.x = this.bagCenterX;
        this.grimeSprite.y = this.bagCenterY;
        this.root.addChild(this.grimeSprite);
      }
    }

    const dockW = Math.min(340, this.screenW - 36);
    const dockH = 98;
    const dockY = this.screenH - 122 - this.safeBottom;

    const tipPill = new Graphics();
    const tipY = Math.min(dockY - 24, Math.max(tableY + 24, this.bagCenterY + this.bagDisplaySize * 0.51));
    const tip = new Text({
      text: '按住奢品来回擦拭，唤醒 99 新高奢光泽！',
      style: { fontFamily: FONT_STACK, fontSize: 12, fontWeight: '900', fill: 0x6b3c14 }
    });
    tip.anchor.set(0.5);
    tip.x = this.screenW / 2;
    tip.y = tipY;
    const pillW = Math.min(this.screenW - 36, tip.width + 28);
    tipPill.roundRect(this.screenW / 2 - pillW / 2, tipY - 14, pillW, 28, 14)
      .fill({ color: 0xfff8ea, alpha: 0.94 })
      .stroke({ width: 1.6, color: 0xd9ad64 });
    this.root.addChild(tipPill, tip);

    // 4. 底部三段工具台（3D 香槟金/羊皮圆章工具按钮 + 统一安全区适配）
    const dockBg = new Sprite(BoardSkinBaker.bakeDockPanel(dockW, dockH, 24));
    dockBg.anchor.set(0.5);
    dockBg.width = dockW + 14;
    dockBg.height = dockH + 14;
    dockBg.x = this.screenW / 2;
    dockBg.y = dockY + dockH / 2;
    this.root.addChild(dockBg);

    const tools: { id: 0 | 1 | 2; icon: string; name: string }[] = [
      { id: 0, icon: 'ui/care_tool_spray.png', name: '洁净泡沫' },
      { id: 1, icon: 'ui/care_tool_brush.png', name: '马毛软刷' },
      { id: 2, icon: 'ui/care_tool_cloth.png', name: '抛光金布' }
    ];

    const getCircleTex = (selected: boolean) => {
      const key = `care_tool_circle_${selected ? 'gold' : 'cream'}`;
      let cTex = this.skinCache.get(key);
      if (!cTex) {
        cTex = BoardSkinBaker.bakeCircleIconButton(62, selected ? 'gold' : 'cream');
        this.skinCache.set(key, cTex);
      }
      return cTex;
    };

    const toolEntries: {
      id: 0 | 1 | 2;
      visualWrap: Container;
      halo: Graphics;
      ringSp: Sprite;
      ico: Container;
      lbl: Text;
    }[] = [];

    const syncToolSelection = (bounceId?: number) => {
      toolEntries.forEach((entry) => {
        const selected = this.activeTool === entry.id;
        entry.halo.visible = selected;
        entry.ringSp.texture = getCircleTex(selected);
        entry.ringSp.width = 72;
        entry.ringSp.height = 72;
        const icoTarget = selected ? 44 : 40;
        if (entry.ico instanceof Sprite && entry.ico.texture.width > 0 && entry.ico.texture.height > 0) {
          entry.ico.scale.set(Math.min(icoTarget / entry.ico.texture.width, icoTarget / entry.ico.texture.height));
        } else {
          entry.ico.scale.set(selected ? 1.06 : 1);
        }
        entry.lbl.style.fill = selected ? 0x54290b : 0x7d4f25;

        const targetScale = selected ? 1.06 : 1;
        gsap.killTweensOf(entry.visualWrap.scale);
        if (bounceId === entry.id) {
          gsap.fromTo(
            entry.visualWrap.scale,
            { x: 0.88, y: 0.88 },
            { x: targetScale, y: targetScale, duration: 0.24, ease: 'back.out(2.2)' }
          );
        } else {
          entry.visualWrap.scale.set(targetScale);
        }
      });
    };

    tools.forEach((tl, idx) => {
      const bx = this.screenW / 2 + (idx - 1) * 96;
      const by = dockY + dockH / 2 - 6;

      const btn = new Container();
      btn.label = `qa:careTool:${tl.id}`;
      btn.x = bx;
      btn.y = by;

      const visualWrap = new Container();
      const halo = new Graphics();
      halo.circle(0, 0, 35).stroke({ width: 3, color: 0xffc940, alpha: 0.92 });

      const ringSp = new Sprite(getCircleTex(this.activeTool === tl.id));
      ringSp.anchor.set(0.5);
      ringSp.width = 72;
      ringSp.height = 72;
      const ico = this.makeSprite(tl.icon, this.activeTool === tl.id ? 44 : 40);
      const lbl = new Text({
        text: tl.name,
        style: {
          fontFamily: FONT_STACK,
          fontSize: 10,
          fontWeight: '900',
          fill: 0x7d4f25
        }
      });
      lbl.anchor.set(0.5);
      lbl.y = 40;

      visualWrap.addChild(halo, ringSp, ico, lbl);
      btn.addChild(visualWrap);

      attachPressFeedback(btn, {
        scaleDown: 0.91,
        baseScale: 1,
        onTap: () => {
          sound.uiClick();
          this.lastBrushSfxAt = 0;
          this.activeTool = tl.id;
          syncToolSelection(tl.id);
          this.syncFollowToolSprite();
        }
      });
      this.root.addChild(btn);
      toolEntries.push({ id: tl.id, visualWrap, halo, ringSp, ico, lbl });
    });
    syncToolSelection();

    this.root.addChild(this.vfxLayer);
    this.syncFollowToolSprite();
    this.bindScrubEvents(barX, barW, barY);
  }

  private bakeGrimeOverlay(itemTex: Texture) {
    const size = 256;
    this.grimeCanvas = document.createElement('canvas');
    this.grimeCanvas.width = size;
    this.grimeCanvas.height = size;
    const ctx = this.grimeCanvas.getContext('2d')!;
    this.grimeCtx = ctx;

    // 1. 先提取原图 Alpha 轮廓备用（Pixi v8 extract 兼容 ImageBitmap / Canvas / GPU 纹理）
    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = size;
    maskCanvas.height = size;
    const mCtx = maskCanvas.getContext('2d')!;
    let hasSilhouette = false;
    try {
      const tmpSp = new Sprite(itemTex);
      const extracted = this.app.renderer.extract.canvas(tmpSp);
      tmpSp.destroy();
      if (extracted && extracted.width > 0 && extracted.height > 0) {
        mCtx.drawImage(extracted as unknown as CanvasImageSource, 0, 0, size, size);
        hasSilhouette = true;
      }
    } catch {
      // fallback below
    }
    if (!hasSilhouette) {
      const srcRes = itemTex.source?.resource as HTMLImageElement | HTMLCanvasElement | ImageBitmap | undefined;
      if (srcRes) {
        mCtx.drawImage(srcRes, 0, 0, size, size);
        hasSilhouette = true;
      }
    }

    // 2. 用 source-over 绘制高明度反差战损污渍（暖灰蒙尘膜 + 双层孢子霉斑 + 干泥 + 清晰划痕），深/浅色包均有极强前后对比！
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = 'rgba(182, 166, 138, 0.52)';
    ctx.fillRect(0, 0, size, size);

    const moldSpots: [number, number, number, string, string][] = [
      [84, 118, 44, 'rgba(216, 232, 180, 0.62)', 'rgba(116, 162, 68, 0.94)'],
      [166, 148, 48, 'rgba(212, 228, 174, 0.58)', 'rgba(104, 148, 60, 0.92)'],
      [158, 96, 38, 'rgba(220, 235, 188, 0.55)', 'rgba(124, 168, 72, 0.90)']
    ];
    moldSpots.forEach(([cx, cy, r, outerCol, innerCol]) => {
      const outerGrad = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
      outerGrad.addColorStop(0, outerCol);
      outerGrad.addColorStop(1, 'rgba(182, 166, 138, 0)');
      ctx.fillStyle = outerGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();

      const innerGrad = ctx.createRadialGradient(cx, cy, 2, cx, cy, r * 0.62);
      innerGrad.addColorStop(0, innerCol);
      innerGrad.addColorStop(1, 'rgba(116, 162, 68, 0)');
      ctx.fillStyle = innerGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.62, 0, Math.PI * 2);
      ctx.fill();
    });

    const mudSpots: [number, number, number, string][] = [
      [126, 178, 42, 'rgba(148, 102, 54, 0.88)'],
      [112, 82, 36, 'rgba(212, 196, 166, 0.78)'],
      [128, 136, 34, 'rgba(136, 94, 48, 0.84)']
    ];
    mudSpots.forEach(([cx, cy, r, col]) => {
      const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, r);
      grad.addColorStop(0, col);
      grad.addColorStop(1, 'rgba(148, 102, 54, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    });

    // 4. 清晰磨损划痕与灰尘颗粒
    const scratches: [number, number, number, number, number][] = [
      [72, 126, 128, 160, 2.2],
      [80, 136, 122, 162, 1.4],
      [144, 106, 186, 136, 2.0],
      [150, 116, 180, 140, 1.3],
      [94, 160, 142, 140, 1.8]
    ];
    scratches.forEach(([x1, y1, x2, y2, lw]) => {
      const sg = ctx.createLinearGradient(x1, y1, x2, y2);
      sg.addColorStop(0, 'rgba(252, 244, 224, 0)');
      sg.addColorStop(0.5, 'rgba(252, 244, 224, 0.82)');
      sg.addColorStop(1, 'rgba(252, 244, 224, 0)');
      ctx.strokeStyle = sg;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo((x1 + x2) / 2 + 4, (y1 + y2) / 2 - 4, x2, y2);
      ctx.stroke();
    });

    ctx.fillStyle = 'rgba(248, 238, 214, 0.56)';
    for (let i = 0; i < 36; i++) {
      const dx = 52 + ((i * 47 + (i % 5) * 11) % 152);
      const dy = 52 + ((i * 71 + (i % 7) * 9) % 152);
      ctx.beginPath();
      ctx.arc(dx, dy, 0.8 + (i % 3) * 0.55, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. 仅在最后执行一次 destination-in，按奢品精准轮廓裁切，绝不脏到外部透明背景！
    if (hasSilhouette) {
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(maskCanvas, 0, 0, size, size);
    }
    ctx.globalCompositeOperation = 'source-over';
    this.grimeTex = Texture.from(this.grimeCanvas);
  }

  private syncFollowToolSprite() {
    if (this.toolFollowSprite) {
      this.toolFollowSprite.destroy();
      this.toolFollowSprite = undefined;
    }
    const keys = ['ui/care_tool_spray.png', 'ui/care_tool_brush.png', 'ui/care_tool_cloth.png'];
    const tex = this.textures.get(keys[this.activeTool]);
    if (tex) {
      const sp = new Sprite(tex);
      sp.anchor.set(0.5);
      sp.scale.set(Math.min(72 / tex.width, 72 / tex.height));
      sp.visible = false;
      this.vfxLayer.addChild(sp);
      this.toolFollowSprite = sp;
    }
  }

  private bindScrubEvents(barX: number, barW: number, barY: number) {
    const hitZone = new Graphics();
    hitZone.rect(0, 80, this.screenW, this.screenH - 220).fill({ color: 0xffffff, alpha: 0.001 });
    hitZone.eventMode = 'static';
    hitZone.cursor = 'pointer';
    this.root.addChildAt(hitZone, this.root.children.length - 1);

    const eraseAt = (gx: number, gy: number) => {
      if (this.completed) return;
      const half = this.bagDisplaySize / 2;
      const lx = gx - (this.bagCenterX - half);
      const ly = gy - (this.bagCenterY - half);
      if (lx < -20 || lx > this.bagDisplaySize + 20 || ly < -20 || ly > this.bagDisplaySize + 20) return;

      if (this.toolFollowSprite) {
        this.toolFollowSprite.visible = true;
        this.toolFollowSprite.x = gx + 18;
        this.toolFollowSprite.y = gy - 12;
        this.toolFollowSprite.rotation = Math.sin(performance.now() / 60) * 0.16;
      }

      // 将屏幕坐标映射到 256x256 污渍画布并执行 destination-out 实时擦除
      const cx = (lx / this.bagDisplaySize) * 256;
      const cy = (ly / this.bagDisplaySize) * 256;
      const brushRadius = this.activeTool === 2 ? 32 : 28;

      this.grimeCtx.save();
      this.grimeCtx.globalCompositeOperation = 'destination-out';
      const g = this.grimeCtx.createRadialGradient(cx, cy, brushRadius * 0.25, cx, cy, brushRadius);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      this.grimeCtx.fillStyle = g;
      this.grimeCtx.beginPath();
      this.grimeCtx.arc(cx, cy, brushRadius, 0, Math.PI * 2);
      this.grimeCtx.fill();
      this.grimeCtx.restore();

      if (this.grimeTex) {
        this.grimeTex.source.update();
      }

      // 音频与泡沫/星芒粒子反馈（随翻新进度微幅升调）
      const now = performance.now();
      if (now - this.lastBrushSfxAt > 140) {
        this.lastBrushSfxAt = now;
        const pNorm = this.progressPct / 100;
        if (this.activeTool === 0) sound.careSpray(pNorm);
        else if (this.activeTool === 2) sound.careCloth(pNorm);
        else sound.brushScrub(pNorm);
        this.spawnFoamOrSparkle(gx, gy);
      }

      // 采样擦除网格进度（仅统计中央核心包体区域 10x10 网格）
      const minG = 2;
      const maxG = 11;
      for (let r = minG; r <= maxG; r++) {
        for (let c = minG; c <= maxG; c++) {
          const cellX = ((c + 0.5) / this.gridCols) * 256;
          const cellY = ((r + 0.5) / this.gridRows) * 256;
          if (Math.hypot(cellX - cx, cellY - cy) <= brushRadius * 1.05) {
            this.clearedCells.add(r * this.gridCols + c);
          }
        }
      }

      const total = (maxG - minG + 1) * (maxG - minG + 1);
      this.progressPct = Math.min(100, Math.round((this.clearedCells.size / total) * 100));

      const bucket = Math.floor(this.progressPct / 12);
      if (bucket > this.lastStepSoundBucket) {
        this.lastStepSoundBucket = bucket;
        sound.polishStep(bucket);
      }

      // 更新顶部翡翠绿光泽进度条
      if (this.progressFill) {
        this.progressFill.clear();
        const fw = Math.max(14, (barW - 6) * (this.progressPct / 100));
        this.progressFill.roundRect(barX + 3, barY + 3, fw, 22, 11).fill(0x28c744);
        this.progressFill.roundRect(barX + 7, barY + 5, Math.max(8, fw - 8), 7, 3.5).fill({ color: 0xffffff, alpha: 0.42 });
      }
      const meta = getItemMeta(this.activeChain, this.activeLv);
      if (this.valText) {
        this.valText.text = `奢护翻新 · ${meta.name}（${this.progressPct}%）`;
      }

      if (this.progressPct >= 86) {
        this.triggerFinishCelebration();
      }
    };

    hitZone.on('pointerdown', (e) => {
      this.isPointerDown = true;
      eraseAt(e.global.x, e.global.y);
    });
    hitZone.on('pointermove', (e) => {
      if (this.isPointerDown) eraseAt(e.global.x, e.global.y);
    });
    const end = () => {
      this.isPointerDown = false;
      if (this.toolFollowSprite) this.toolFollowSprite.visible = false;
    };
    hitZone.on('pointerup', end);
    hitZone.on('pointerupoutside', end);
  }

  private spawnFoamOrSparkle(x: number, y: number) {
    const isCloth = this.activeTool === 2;
    const asset = isCloth ? 'items/star_sparkle_3d.png' : 'ui/care_foam_cluster.png';
    const count = 2;
    for (let i = 0; i < count; i++) {
      const sz = isCloth ? 16 + i * 5 : 32 + i * 10;
      const sp = this.makeSprite(asset, sz);
      sp.x = x + (Math.random() - 0.5) * 26;
      sp.y = y + (Math.random() - 0.5) * 20;
      const baseSc = sp.scale.x;
      this.vfxLayer.addChild(sp);
      gsap.to(sp.scale, {
        x: baseSc * 1.18,
        y: baseSc * 1.18,
        duration: 0.28,
        ease: 'power1.out'
      });
      gsap.to(sp, {
        y: sp.y - (20 + i * 10),
        alpha: 0,
        duration: isCloth ? 0.5 : 0.62,
        delay: i * 0.04,
        ease: 'power1.out',
        onComplete: () => { if (!sp.destroyed) sp.destroy(); }
      });
    }
  }

  private triggerFinishCelebration() {
    if (this.completed) return;
    this.completed = true;
    this.isPointerDown = false;
    if (this.toolFollowSprite) this.toolFollowSprite.visible = false;
    if (this.grimeSprite) {
      gsap.to(this.grimeSprite, { alpha: 0, duration: 0.25 });
    }
    if (this.progressFill && this.valText) {
      this.valText.text = '99 新奢护焕新完成！估值飙升！';
    }

    sound.polishComplete();
    platform.vibrate('heavy');

    // 45° 斜向金色扫光 + 满屏四角金星炸裂
    const sweep = new Graphics();
    sweep.rect(-24, -180, 48, 360).fill({ color: 0xfff8d1, alpha: 0.8 });
    sweep.x = this.bagCenterX - 150;
    sweep.y = this.bagCenterY;
    sweep.rotation = 0.6;
    this.vfxLayer.addChild(sweep);
    gsap.to(sweep, {
      x: this.bagCenterX + 160,
      alpha: 0,
      duration: 0.65,
      ease: 'power2.out',
      onComplete: () => sweep.destroy()
    });

    for (let i = 0; i < 16; i++) {
      const ang = (Math.PI * 2 * i) / 16;
      const dist = 60 + Math.random() * 65;
      const sp = this.makeSprite('items/star_sparkle_3d.png', 18);
      sp.x = this.bagCenterX;
      sp.y = this.bagCenterY;
      this.vfxLayer.addChild(sp);
      gsap.to(sp, {
        x: this.bagCenterX + Math.cos(ang) * dist,
        y: this.bagCenterY + Math.sin(ang) * dist,
        alpha: 0,
        duration: 0.65,
        ease: 'power2.out',
        onComplete: () => sp.destroy()
      });
    }

    const bonusCoins = Math.max(300, Math.round(getItemMeta(this.activeChain, this.activeLv).val * 0.08));
    window.setTimeout(() => {
      const idx = this.activeCellIdx;
      this.close();
      this.callbacks.onSuccess(idx, bonusCoins);
    }, 850);
  }

  private makeSprite(assetKey: string, maxDim: number): Sprite | Container {
    const tex = this.textures.get(assetKey);
    if (tex) {
      const sp = new Sprite(tex);
      sp.anchor.set(0.5);
      sp.scale.set(Math.min(maxDim / tex.width, maxDim / tex.height));
      return sp;
    }
    const g = new Graphics();
    g.circle(0, 0, maxDim * 0.35).fill(0xf3c363);
    return g;
  }
}
