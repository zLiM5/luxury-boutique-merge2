import gsap from 'gsap';
import { Circle, Container, Graphics, Rectangle, Sprite, Text, Texture } from 'pixi.js';
import { sound } from '../audio/SoundManager';
import { LuxuryCareMinigame } from '../board/LuxuryCareMinigame';
import { MergeBoardView } from '../board/MergeBoardView';
import { gameState } from '../core/GameState';
import { getRemainingAdPulls, hasDailyFreePull } from '../core/StaffGachaEngine';
import { PixiGlobalFx, PixiTutorialOverlay, ScreenRect } from '../core/PixiTutorialAndFx';
import { CellData, SaveState, TutorialStep } from '../core/types';
import { LobbyModalTab, PixiLobbyView } from '../lobby/PixiLobbyView';
import { PixiDramaStage } from '../story/PixiDramaStage';

export interface QaBridgeContext {
  boardView: MergeBoardView;
  lobbyView: PixiLobbyView;
  dramaStage: PixiDramaStage;
  careMinigame: LuxuryCareMinigame;
  tutorialOverlay: PixiTutorialOverlay;
  globalFx: PixiGlobalFx;
  getCurrentScreen: () => 'board' | 'lobby';
  switchToBoard: (notify?: boolean) => void;
  switchToLobby: (notify?: boolean) => void;
  playStoryByIndex: (idx: number, isReplay: boolean) => void;
  syncStageGates: () => void;
}

interface QaRuntimeError {
  type: 'error' | 'unhandledrejection' | 'console.error' | 'pixi.warn';
  message: string;
  at: number;
}

function isObjectVisible(node: Container | null): boolean {
  let cur: Container | null = node;
  while (cur) {
    if (!cur.visible || cur.alpha <= 0.01) return false;
    cur = cur.parent;
  }
  return true;
}

export function initQaBridge(ctx: QaBridgeContext) {
  const runtimeErrors: QaRuntimeError[] = [];

  window.addEventListener('error', (ev) => {
    runtimeErrors.push({
      type: 'error',
      message: `${ev.message} (${ev.filename}:${ev.lineno})`,
      at: Date.now()
    });
  });

  window.addEventListener('unhandledrejection', (ev) => {
    runtimeErrors.push({
      type: 'unhandledrejection',
      message: String(ev.reason),
      at: Date.now()
    });
  });

  const origError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    runtimeErrors.push({
      type: 'console.error',
      message: args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '),
      at: Date.now()
    });
    origError(...args);
  };

  const origWarn = console.warn.bind(console);
  console.warn = (...args: unknown[]) => {
    const msg = args.map((a) => String(a)).join(' ');
    if (/Texture|Assets|PixiJS|WebGL/i.test(msg)) {
      runtimeErrors.push({
        type: 'pixi.warn',
        message: msg,
        at: Date.now()
      });
    }
    origWarn(...args);
  };

  const app = ctx.boardView.getApp();
  const flushStage = () => {
    try {
      app?.render();
    } catch {
      // ignore headless render flush errors
    }
  };

  const toViewportRect = (rect: ScreenRect | null | undefined): ScreenRect | null => {
    if (!rect) return null;
    const canvas = app?.canvas;
    const { w, h } = ctx.boardView.getScreenSize();
    if (!canvas || w <= 0 || h <= 0) return rect;
    const cr = canvas.getBoundingClientRect();
    const sx = cr.width / w;
    const sy = cr.height / h;
    return {
      x: cr.left + rect.x * sx,
      y: cr.top + rect.y * sy,
      w: rect.w * sx,
      h: rect.h * sy
    };
  };

  const shellRectToViewport = (rect: ScreenRect | null | undefined): ScreenRect | null => {
    if (!rect) return null;
    const shell = document.getElementById('phone-shell');
    if (!shell) return toViewportRect(rect);
    const sr = shell.getBoundingClientRect();
    return {
      x: sr.left + rect.x,
      y: sr.top + rect.y,
      w: rect.w,
      h: rect.h
    };
  };

  const collectLabeledRects = (): Record<string, ScreenRect> => {
    const out: Record<string, ScreenRect> = {};
    const walk = (node: Container) => {
      if (!node.visible || node.alpha <= 0.01) return;
      if (node.label && node.label.startsWith('qa:')) {
        try {
          const b = node.getBounds();
          if (b.width > 0 && b.height > 0) {
            const vr = toViewportRect({ x: b.x, y: b.y, w: b.width, h: b.height });
            if (vr) out[node.label.slice(3)] = vr;
          }
        } catch {
          // ignore bounds error on detached nodes
        }
      }
      for (const ch of node.children) {
        if (ch instanceof Container) walk(ch);
      }
    };
    walk(app.stage);
    return out;
  };

  const qaApi = {
    getState() {
      const s = gameState.state;
      const canvas = app?.canvas;
      const cr = canvas?.getBoundingClientRect();
      return {
        screen: ctx.getCurrentScreen(),
        tutorialStep: s.tutorialStep,
        tutorialGenTaps: s.tutorialGenTaps,
        introDone: s.introDone,
        externalModalOpen: ctx.boardView.externalModalOpen,
        boardPopup: ctx.boardView.getActivePopup(),
        lobbyModal: ctx.lobbyView.getActiveModal(),
        drama: ctx.dramaStage.getQaState(),
        care: ctx.careMinigame.getQaState(),
        resources: {
          level: s.level,
          cash: s.cash,
          gems: s.gems,
          stars: s.stars,
          energy: s.energy,
          maxEnergy: s.maxEnergy,
          fans: s.fans,
          offlineCash: s.offlineCash
        },
        storyIdx: s.storyIdx,
        ordersCompleted: s.ordersCompleted,
        maxOrderSlots: s.maxOrderSlots,
        unlockedFeatures: [...s.unlockedFeatures],
        builtFurniture: [...s.builtFurniture],
        hiredStaff: [...s.hiredStaff],
        staffRoster: { ...s.staffRoster },
        staffGacha: {
          ...s.staffGacha,
          hasDailyFree: hasDailyFreePull(s.staffGacha),
          remainingAdPulls: getRemainingAdPulls(s.staffGacha)
        },
        unlockedBranches: [...s.unlockedBranches],
        bossOutfit: s.bossOutfit,
        ownedOutfits: [...s.ownedOutfits],
        discoveredCount: s.discoveredItems.length,
        orders: s.orders.map((o, idx) => ({
          idx,
          id: o.id,
          name: o.name,
          isVip: !!o.isVip,
          cash: o.cash,
          stars: o.stars,
          reqs: o.reqs,
          deliverable: o.reqs.every(
            (r) => s.grid.findIndex((c) => c && c.type === 'item' && !c.locked && c.chain === r.chain && c.lv === r.lv) !== -1
          )
        })),
        gridSummary: s.grid.map((c, idx) => {
          if (!c) return null;
          if (c.type === 'gen') return { idx, type: 'gen', genId: c.genId };
          if (c.type === 'fake') return { idx, type: 'fake' };
          if (c.type === 'bubble') return { idx, type: 'bubble', chain: c.chain, lv: c.lv };
          return { idx, type: 'item', chain: c.chain, lv: c.lv, locked: !!c.locked, crate: !!c.crate };
        }).filter(Boolean),
        storageUsed: s.storage.filter(Boolean).length,
        screenSize: ctx.boardView.getScreenSize(),
        safeInsets: ctx.boardView.getSafeInsets(),
        canvasRect: cr ? { x: cr.left, y: cr.top, w: cr.width, h: cr.height } : null
      };
    },

    getRects() {
      const cells: Record<number, ScreenRect> = {};
      for (let i = 0; i < 63; i++) {
        const r = shellRectToViewport(ctx.boardView.getCellScreenRect(i));
        if (r) cells[i] = r;
      }

      const orders: Record<number, ScreenRect> = {};
      for (let i = 0; i < gameState.state.orders.length; i++) {
        const r = shellRectToViewport(ctx.boardView.getOrderCardScreenRect(i));
        if (r) orders[i] = r;
      }

      const sideBtns: Record<string, ScreenRect> = {};
      ['outfit', 'codex', 'offline', 'story', 'staff', 'branch', 'online'].forEach((k) => {
        const r = toViewportRect(ctx.lobbyView.getSideBtnRect(k));
        if (r) sideBtns[k] = r;
      });

      return {
        cells,
        orders,
        shopBtn: shellRectToViewport(ctx.boardView.getShopBtnScreenRect()),
        vaultBtn: shellRectToViewport(ctx.boardView.getVaultBtnScreenRect()),
        lobbyRenovateOrb: toViewportRect(ctx.lobbyView.getRenovateOrbRect()),
        lobbyStoryPill: toViewportRect(ctx.lobbyView.getStoryPillRect()),
        lobbyGoBoardBtn: toViewportRect(ctx.lobbyView.getGoBoardBtnRect()),
        lobbySideBtns: sideBtns,
        labeled: collectLabeledRects()
      };
    },

    inspectScene() {
      const { w, h } = ctx.boardView.getScreenSize();
      const emptyTextures: { label: string; x: number; y: number }[] = [];
      const overflowTexts: { text: string; bounds: { x: number; y: number; w: number; h: number } }[] = [];
      let visibleSprites = 0;
      let visibleTexts = 0;

      const walk = (node: Container) => {
        if (!isObjectVisible(node)) return;
        if (node instanceof Sprite) {
          visibleSprites += 1;
          const tex = node.texture;
          if (!tex || tex === Texture.EMPTY || tex.width <= 1 || tex.height <= 1) {
            const b = node.getBounds();
            emptyTextures.push({
              label: node.label || node.parent?.label || 'sprite',
              x: Math.round(b.x),
              y: Math.round(b.y)
            });
          }
        } else if (node instanceof Text) {
          visibleTexts += 1;
          const txt = node.text?.trim();
          if (txt) {
            const b = node.getBounds();
            // 仅检测明显超出画布左右边界或顶部/底部严重裁切的文本（排除带有遮罩的剪裁容器或居中弹窗动画中文本）
            const inScrollableOrMasked = (() => {
              let p: Container | null = node.parent;
              while (p) {
                if (p.mask) return true;
                p = p.parent;
              }
              return false;
            })();
            if (!inScrollableOrMasked && (b.x < -6 || b.x + b.width > w + 6 || b.y < -6 || b.y + b.height > h + 6)) {
              overflowTexts.push({
                text: txt.slice(0, 40),
                bounds: {
                  x: Math.round(b.x),
                  y: Math.round(b.y),
                  w: Math.round(b.width),
                  h: Math.round(b.height)
                }
              });
            }
          }
        }
        for (const ch of node.children) {
          if (ch instanceof Container) walk(ch);
        }
      };

      walk(app.stage);

      return {
        visibleSprites,
        visibleTexts,
        emptyTextures,
        overflowTexts,
        activeTweens: gsap.globalTimeline.getChildren(true, true, false).length
      };
    },

    getRuntimeErrors() {
      return [...runtimeErrors];
    },

    clearRuntimeErrors() {
      runtimeErrors.length = 0;
    },

    getAudioState() {
      return sound.getDebugState();
    },

    clearAudioEvents() {
      sound.clearDebugEvents();
    },

    getRecentToasts() {
      return ctx.globalFx.getRecentToasts();
    },

    clearRecentToasts() {
      ctx.globalFx.clearRecentToasts();
    },

    getNodeScale(qaLabel: string) {
      let found: Container | null = null;
      const target1 = qaLabel.startsWith('qa:') ? qaLabel : `qa:${qaLabel}`;
      const walk = (node: Container) => {
        if (found || !isObjectVisible(node)) return;
        if (node.label === target1 || node.label === qaLabel) {
          found = node;
          return;
        }
        for (const ch of node.children) {
          if (ch instanceof Container) walk(ch);
        }
      };
      walk(app.stage);
      if (!found) return null;
      const target = found as Container;
      return {
        x: Number(target.scale.x.toFixed(4)),
        y: Number(target.scale.y.toFixed(4))
      };
    },

    inspectMemoryAndScene() {
      let totalDisplayObjects = 0;
      let visibleDisplayObjects = 0;
      let spriteCount = 0;
      let graphicsCount = 0;
      let textCount = 0;
      let liveParticleCount = 0;

      const walkAll = (node: Container, parentVisible: boolean) => {
        totalDisplayObjects += 1;
        const vis = parentVisible && node.visible && node.alpha > 0.01;
        if (vis) visibleDisplayObjects += 1;
        if (node instanceof Sprite) spriteCount += 1;
        else if (node instanceof Graphics) graphicsCount += 1;
        else if (node instanceof Text) textCount += 1;
        if (vis && node.label === 'fx:liveTapParticles') {
          liveParticleCount = node.children.length;
        }
        for (const ch of node.children) {
          if (ch instanceof Container) walkAll(ch, vis);
        }
      };
      walkAll(app.stage, true);

      return {
        totalDisplayObjects,
        visibleDisplayObjects,
        spriteCount,
        graphicsCount,
        textCount,
        activeTweens: gsap.globalTimeline.getChildren(true, true, false).length,
        liveParticleCount
      };
    },

    inspectInteractiveTargets() {
      const { h } = ctx.boardView.getScreenSize();
      const { top: safeTop, bottom: safeBottom } = ctx.boardView.getSafeInsets();
      const out: {
        label: string;
        bounds: ScreenRect;
        stageBounds: ScreenRect;
        hitW: number;
        hitH: number;
        scaleX: number;
        scaleY: number;
        hasPointerDown: boolean;
        safeViolation: { top: boolean; bottom: boolean };
        isGraphicsOnlyButton: boolean;
        isScrim: boolean;
        nodeKind: 'sprite' | 'graphics' | 'container';
      }[] = [];

      const walk = (node: Container) => {
        if (!isObjectVisible(node)) return;
        if (node.eventMode === 'static' && node !== app.stage) {
          try {
            const b = node.getBounds();
            if (b.width > 4 && b.height > 4) {
              const stageBounds = {
                x: Math.round(b.x),
                y: Math.round(b.y),
                w: Math.round(b.width),
                h: Math.round(b.height)
              };
              let hitW = b.width;
              let hitH = b.height;
              const wt = node.worldTransform;
              const sx = Math.hypot(wt.a, wt.b) || 1;
              const sy = Math.hypot(wt.c, wt.d) || 1;
              if (node.hitArea instanceof Rectangle) {
                hitW = Math.max(hitW, node.hitArea.width * sx);
                hitH = Math.max(hitH, node.hitArea.height * sy);
              } else if (node.hitArea instanceof Circle) {
                const d = node.hitArea.radius * 2;
                hitW = Math.max(hitW, d * sx);
                hitH = Math.max(hitH, d * sy);
              }
              const vr = toViewportRect(stageBounds) || stageBounds;
              const label = node.label || node.parent?.label || '';
              const hasSprite =
                node instanceof Sprite ||
                node.children.some((ch) => ch instanceof Sprite && ch.visible && ch.alpha > 0.01);
              const hasGraphics =
                node instanceof Graphics ||
                node.children.some((ch) => ch instanceof Graphics && ch.visible && ch.alpha > 0.01);
              const isScrim = /scrim|mask|overlay|backdrop/i.test(label) || (b.width >= 300 && b.height >= 400);
              const topInvade = !isScrim && safeTop > 0 && b.y < safeTop - 1 && b.y + b.height > 2;
              const bottomInvade = !isScrim && safeBottom > 0 && b.y + b.height > h - safeBottom + 1 && b.y < h - 2;
              const nodeKind = node instanceof Sprite ? 'sprite' : node instanceof Graphics ? 'graphics' : 'container';
              out.push({
                label,
                bounds: vr,
                stageBounds,
                hitW: Math.round(hitW),
                hitH: Math.round(hitH),
                scaleX: Number(node.scale.x.toFixed(3)),
                scaleY: Number(node.scale.y.toFixed(3)),
                hasPointerDown: node.listenerCount('pointerdown') > 0,
                safeViolation: { top: topInvade, bottom: bottomInvade },
                isGraphicsOnlyButton: !isScrim && hasGraphics && !hasSprite,
                isScrim,
                nodeKind
              });
            }
          } catch {
            // ignore detached node bounds
          }
        }
        for (const ch of node.children) {
          if (ch instanceof Container) walk(ch);
        }
      };
      walk(app.stage);
      return out;
    },

    actions: {
      resetSave() {
        ctx.dramaStage.close();
        ctx.careMinigame.close();
        ctx.lobbyView.closeModal();
        ctx.boardView.closePopupModal();
        ctx.globalFx.clearTransientFx();
        gameState.resetSave();
        ctx.switchToBoard(false);
        ctx.boardView.resetViewState();
        ctx.syncStageGates();
        ctx.tutorialOverlay.startOrResume();
        flushStage();
      },
      skipTutorial() {
        ctx.dramaStage.close();
        ctx.careMinigame.close();
        ctx.globalFx.clearTransientFx();
        gameState.skipTutorial();
        ctx.tutorialOverlay.hide();
        ctx.boardView.resetViewState();
        ctx.lobbyView.render();
        ctx.syncStageGates();
        flushStage();
      },
      applyDemoShowcase() {
        ctx.dramaStage.close();
        ctx.careMinigame.close();
        ctx.lobbyView.closeModal();
        ctx.boardView.closePopupModal();
        ctx.globalFx.clearTransientFx();
        gameState.applyDemoShowcaseState();
        ctx.tutorialOverlay.hide();
        ctx.switchToBoard(false);
        ctx.boardView.resetViewState();
        ctx.lobbyView.render();
        ctx.syncStageGates();
        flushStage();
      },
      switchToBoard() {
        ctx.switchToBoard(false);
        flushStage();
      },
      switchToLobby() {
        ctx.switchToLobby(false);
        flushStage();
      },
      openLobbyModal(tab: LobbyModalTab) {
        ctx.switchToLobby(false);
        ctx.lobbyView.openModal(tab);
        ctx.syncStageGates();
        flushStage();
      },
      closeLobbyModal() {
        ctx.lobbyView.closeModal();
        ctx.syncStageGates();
      },
      closeBoardPopup() {
        ctx.boardView.closePopupModal();
        ctx.syncStageGates();
      },
      playStory(idx: number, isReplay = true) {
        ctx.tutorialOverlay.hide();
        ctx.playStoryByIndex(idx, isReplay);
      },
      openCareMinigame(cellIdx = 24) {
        ctx.tutorialOverlay.hide();
        ctx.switchToBoard(false);
        const cell = gameState.state.grid[cellIdx];
        const chain = cell && cell.type === 'item' ? cell.chain : 'bag';
        const lv = cell && cell.type === 'item' ? cell.lv : 4;
        ctx.careMinigame.open(cellIdx, chain, lv).then(() => {
          ctx.syncStageGates();
          flushStage();
        });
        flushStage();
      },
      setResources(patch: Partial<Pick<SaveState, 'cash' | 'gems' | 'stars' | 'energy' | 'maxEnergy' | 'fans' | 'level'>>) {
        Object.assign(gameState.state, patch);
        gameState.notify();
        ctx.boardView.renderAll();
        ctx.lobbyView.render();
        flushStage();
      },
      jumpTutorialStep(step: TutorialStep) {
        gameState.setTutorialStep(step);
        gameState.notify();
        ctx.tutorialOverlay.startOrResume();
      },
      injectCell(idx: number, cell: CellData | null) {
        if (idx >= 0 && idx < gameState.state.grid.length) {
          gameState.state.grid[idx] = cell;
          gameState.notify();
          ctx.boardView.renderAll();
          flushStage();
        }
      },
      setupTierShowcase() {
        const s = gameState.state;
        const placements: [number, CellData][] = [
          [16, { type: 'item', chain: 'bag', lv: 1 }],
          [17, { type: 'item', chain: 'bag', lv: 3 }],
          [18, { type: 'item', chain: 'bag', lv: 5 }],
          [19, { type: 'item', chain: 'bag', lv: 8 }],
          [20, { type: 'item', chain: 'bag', lv: 10 }],
          [23, { type: 'item', chain: 'bag', lv: 11 }],
          [24, { type: 'item', chain: 'watch', lv: 9 }],
          [25, { type: 'item', chain: 'jewel', lv: 9 }],
          [26, { type: 'item', chain: 'shoe', lv: 8 }]
        ];
        placements.forEach(([idx, c]) => {
          s.grid[idx] = c;
        });
        gameState.notify();
        ctx.boardView.renderAll();
      },
      completeAllRenovations() {
        const s = gameState.state;
        s.builtFurniture = ['zone_bags', 'zone_bar', 'zone_chandelier', 'zone_sofa'];
        s.shopBg = 'scenes/bg_shop1_gold.webp';
        s.shopSign = '林晚 · 顶奢黄金沙龙';
        gameState.notify();
        ctx.lobbyView.render();
      },
      setSafeInsets(top: number, bottom: number) {
        (window as unknown as { __QA_SAFE_INSETS__?: { top: number; bottom: number } }).__QA_SAFE_INSETS__ = {
          top,
          bottom
        };
        window.dispatchEvent(new Event('resize'));
      },
      setBoardFullForQa() {
        const s = gameState.state;
        for (let i = 0; i < s.grid.length; i++) {
          if (!s.grid[i]) {
            s.grid[i] = { type: 'item', chain: 'bag', lv: 1 };
          }
        }
        gameState.notify();
        ctx.boardView.renderAll();
      },
      triggerOfflineProgress() {
        const changed = gameState.applyOfflineProgress();
        gameState.notify();
        ctx.boardView.renderAll();
        ctx.lobbyView.render();
        return changed;
      },
      getActiveTweenTargetsCount() {
        return gsap.globalTimeline.getChildren(true, true, false).length;
      },
      getAudioState() {
        return sound.getDebugState();
      }
    }
  };

  (window as unknown as { __QA__?: typeof qaApi }).__QA__ = qaApi;
}
