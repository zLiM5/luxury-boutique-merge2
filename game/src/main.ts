import './styles/main.css';
import { sound } from './audio/SoundManager';
import { LuxuryCareMinigame } from './board/LuxuryCareMinigame';
import { MergeBoardView } from './board/MergeBoardView';
import {
  FEATURE_UNLOCK_META,
  formatCash,
  gameState,
  STORY_CHAPTERS
} from './core/GameState';
import { PixiGlobalFx, PixiTutorialOverlay } from './core/PixiTutorialAndFx';
import { DecorOption, StoryChapter } from './core/types';
import { playScreenFadeIn } from './core/UiFactory';
import { PixiLobbyView } from './lobby/PixiLobbyView';
import { platform } from './sdk/PlatformAdapter';
import { initPwa } from './pwa';
import { initQaBridge } from './qa/qaBridge';
import { PixiDramaStage } from './story/PixiDramaStage';

let boardView: MergeBoardView;
let lobbyView: PixiLobbyView;
let dramaStage: PixiDramaStage;
let careMinigame: LuxuryCareMinigame;
let tutorialOverlay: PixiTutorialOverlay;
let globalFx: PixiGlobalFx;

let currentScreen: 'board' | 'lobby' = 'board';

function syncStageAudio() {
  if (dramaStage?.isOpen()) {
    dramaStage.syncAudio();
    return;
  }
  if (careMinigame?.isOpen()) {
    sound.setBgm('care');
    sound.setAmbience('none');
    return;
  }
  if (lobbyView?.getActiveModal() === 'live') {
    sound.setBgm('live');
    sound.setAmbience('live');
    return;
  }
  if (currentScreen === 'lobby') {
    sound.setBgm('lobby');
    sound.setAmbience('none');
    return;
  }
  sound.setBgm('board');
  sound.setAmbience('none');
}

function syncStageGates() {
  if (!boardView || !lobbyView || !dramaStage) return;
  const blocked =
    lobbyView.isBlockingModalOpen() ||
    dramaStage.isOpen() ||
    !!careMinigame?.isOpen();
  boardView.externalModalOpen = blocked;
  boardView.setBoardActive(currentScreen === 'board' && !dramaStage.isOpen() && !careMinigame?.isOpen());
  lobbyView.setVisible(currentScreen === 'lobby' && !dramaStage.isOpen() && !careMinigame?.isOpen());
  if (!blocked) {
    globalFx?.flushQueuedUnlockBanners();
  }
  syncStageAudio();
}

function checkAndShowMilestones() {
  const newly = gameState.checkMilestoneUnlocks();
  newly.forEach((feat, idx) => {
    window.setTimeout(() => {
      globalFx.showUnlockBanner(feat);
    }, idx * 700);
  });
}

function switchToLobby(notifyTutorial = true) {
  currentScreen = 'lobby';
  syncStageGates();
  lobbyView.render();
  playScreenFadeIn(lobbyView.root);
  globalFx?.playScreenTransition();
  if (notifyTutorial) {
    tutorialOverlay.onEnteredLobby();
  } else {
    tutorialOverlay.scheduleRefresh();
  }
}

function switchToBoard(notifyTutorial = true) {
  currentScreen = 'board';
  syncStageGates();
  boardView.renderAll();
  playScreenFadeIn(boardView.boardRoot);
  globalFx?.playScreenTransition();
  if (notifyTutorial) {
    tutorialOverlay.onReturnedToBoard();
  }
  tutorialOverlay.scheduleRefresh();
}

function playStoryByIndex(idx: number, isReplay: boolean) {
  const act = STORY_CHAPTERS[idx];
  if (!act) return;
  if (!isReplay && idx > 0 && gameState.state.stars < act.costStars) {
    sound.error();
    globalFx.toast(`还差 ${act.costStars - gameState.state.stars} 颗口碑星`);
    return;
  }
  if (!isReplay && idx > 0) {
    gameState.state.stars -= act.costStars;
    gameState.notify();
    const { w, h } = boardView.getScreenSize();
    globalFx.playResourceSpend('stars', `-${act.costStars}`, w * 0.3, h - 46, Math.min(4, act.costStars));
  }
  tutorialOverlay.hide();
  dramaStage.playAct(act, isReplay).then(() => {
    syncStageGates();
  });
}

function handleDramaComplete(act: StoryChapter, isReplay: boolean, chosenDecor?: DecorOption) {
  const s = gameState.state;
  if (!isReplay) {
    if (act.rewardCash) {
      s.cash += act.rewardCash;
      const { w, h } = boardView.getScreenSize();
      globalFx.playResourceGain('cash', `+${formatCash(act.rewardCash)}`, w / 2, h * 0.55, 7);
    }
    if (act.rewardFans) s.fans += act.rewardFans;
    if (act.id >= 1) {
      s.staffGacha.tickets += 1;
    }
    if (chosenDecor) {
      s.shopBg = chosenDecor.bg;
      s.shopSign = chosenDecor.sign;
    }
    if (act.id === s.storyIdx) {
      s.storyIdx += 1;
    }
    checkAndShowMilestones();
    gameState.notify();
    globalFx.celebrateConfetti(36);
  }

  syncStageGates();
  if (act.id === 0 && s.tutorialStep === 'intro_drama') {
    tutorialOverlay.completeIntroDrama();
    return;
  }
  tutorialOverlay.onStoryCompleted();
  boardView.renderAll();
  lobbyView.render();
}

async function bootstrap() {
  const host = document.getElementById('pixi-board-host')!;

  boardView = new MergeBoardView(host, {
    onGoLobby: () => switchToLobby(true),
    onStateChanged: () => {
      checkAndShowMilestones();
      lobbyView?.render();
      tutorialOverlay?.scheduleRefresh();
    },
    onOpenSettings: () => {
      lobbyView.openModal('settings');
      syncStageGates();
    },
    onOpenWardrobe: () => {
      if (!gameState.isFeatureUnlocked('wardrobe')) {
        sound.error();
        globalFx.toast(FEATURE_UNLOCK_META.wardrobe.lockHint);
        return;
      }
      lobbyView.openModal('wardrobe');
      syncStageGates();
    },
    onMerge: (chain, newLv, wasLocked) => tutorialOverlay.onBoardMerge(chain, newLv, wasLocked),
    onDeliverOrder: () => {
      checkAndShowMilestones();
      tutorialOverlay.onBoardOrderDelivered();
    },
    onTapGenerator: () => tutorialOverlay.onBoardGeneratorTapped(),
    onBustFake: () => tutorialOverlay.onBoardFakeBusted(),
    onLockedFeatureTap: (feature) => {
      globalFx.toast(FEATURE_UNLOCK_META[feature].lockHint);
    },
    onRequestCareMinigame: (cellIdx, chain, lv) => {
      tutorialOverlay.hide();
      careMinigame.open(cellIdx, chain, lv).then(() => syncStageGates());
    },
    onToast: (msg, isGold) => globalFx?.toast(msg, isGold),
    onResourceGain: (kind, amountText, fromX, fromY, count) =>
      globalFx?.playResourceGain(kind, amountText, fromX, fromY, count),
    onResourceSpend: (kind, amountText, toX, toY, count) =>
      globalFx?.playResourceSpend(kind, amountText, toX, toY, count)
  });

  await boardView.init();

  const app = boardView.getApp();
  const textures = boardView.getTextures();
  const skinCache = boardView.getSkinCache();
  const { w, h } = boardView.getScreenSize();

  lobbyView = new PixiLobbyView(app, textures, skinCache, w, h, {
    onGoBoard: () => switchToBoard(true),
    onPlayStoryAct: (idx, isReplay) => playStoryByIndex(idx, isReplay),
    onRenovated: () => {
      checkAndShowMilestones();
      tutorialOverlay.onLobbyRenovated();
    },
    onHiredStaff: () => {
      boardView.renderAll();
      tutorialOverlay.onStaffHired();
    },
    onDemoShowcaseActivated: () => {
      gameState.applyDemoShowcaseState();
      tutorialOverlay.hide();
      globalFx.clearTransientFx();
      boardView.resetViewState();
      lobbyView.render();
      syncStageGates();
      globalFx.celebrateConfetti(36);
      globalFx.toast('已切换至 Lv.18 满系统顶奢演示档', true);
    },
    onSkipTutorialActivated: () => {
      gameState.skipTutorial();
      tutorialOverlay.hide();
      globalFx.clearTransientFx();
      boardView.resetViewState();
      lobbyView.render();
      syncStageGates();
      globalFx.toast('已跳过新手引导，开放全部基础经营系统', true);
    },
    onSaveResetActivated: () => {
      gameState.resetSave();
      currentScreen = 'board';
      globalFx.clearTransientFx();
      boardView.resetViewState();
      syncStageGates();
      tutorialOverlay.startOrResume();
    },
    onStateChanged: () => {
      syncStageGates();
      boardView.renderAll();
      tutorialOverlay?.scheduleRefresh();
    },
    onToast: (msg, isGold) => globalFx.toast(msg, isGold),
    onConfetti: (cnt) => globalFx.celebrateConfetti(cnt),
    onResourceGain: (kind, amountText, fromX, fromY, count) =>
      globalFx.playResourceGain(kind, amountText, fromX, fromY, count),
    onResourceSpend: (kind, amountText, toX, toY, count) =>
      globalFx.playResourceSpend(kind, amountText, toX, toY, count)
  });

  await lobbyView.preloadLobbyAssets();

  dramaStage = new PixiDramaStage(app, textures, skinCache, w, h, {
    onComplete: (act, isReplay, chosenDecor) => handleDramaComplete(act, isReplay, chosenDecor),
    onGoBoard: () => {
      syncStageGates();
      if (gameState.state.tutorialStep === 'intro_drama') {
        tutorialOverlay.completeIntroDrama();
      } else if (gameState.state.tutorialStep.startsWith('lobby_')) {
        switchToLobby(false);
      } else {
        switchToBoard(false);
      }
    },
    onPlayNextAct: (nextIdx) => playStoryByIndex(nextIdx, false)
  });

  globalFx = new PixiGlobalFx(app, textures, skinCache, w, h);
  globalFx.setSafeTop(boardView.getSafeTop());
  globalFx.setBlockingModalChecker(
    () => lobbyView.isBlockingModalOpen() || dramaStage.isOpen() || !!careMinigame?.isOpen()
  );
  globalFx.registerHudPulseHandler((kind, mode) => {
    if (currentScreen === 'board') {
      boardView.pulseHudCapsule(kind, mode);
    } else {
      lobbyView.pulseHudCapsule(kind, mode);
    }
  });

  careMinigame = new LuxuryCareMinigame(app, textures, skinCache, w, h, {
    onSuccess: (cellIdx, bonusCoins) => {
      syncStageGates();
      boardView.completeCareUnlock(cellIdx, bonusCoins);
      globalFx.celebrateConfetti(32);
      globalFx.toast(`99新奢护翻新完成！解锁单品 +${bonusCoins} 金币`, true);
    },
    onCancel: () => {
      syncStageGates();
    }
  });

  // 抖音小游戏分包静默预加载（Web/PWA 端自动跳过）
  platform.preloadSubpackage('pkg_scenes');
  platform.preloadSubpackage('pkg_audio');
  platform.preloadSubpackage('pkg_chars');
  platform.preloadSubpackage('pkg_items');

  tutorialOverlay = new PixiTutorialOverlay(
    app,
    textures,
    skinCache,
    w,
    h,
    {
      getCurrentScreen: () => currentScreen,
      switchToBoard: () => switchToBoard(false),
      switchToLobby: () => switchToLobby(false),
      isBlockingOverlayOpen: () =>
        boardView.isModalOpen() || lobbyView.isBlockingModalOpen() || dramaStage.isOpen() || !!careMinigame?.isOpen(),
      playOpeningDrama: () => playStoryByIndex(0, false),
      getCellRect: (idx) => boardView.getCellScreenRect(idx),
      getOrderCardRect: (idx) => boardView.getOrderCardScreenRect(idx),
      getShopBtnRect: () => boardView.getShopBtnScreenRect(),
      getLobbyRenovateOrbRect: () => lobbyView.getRenovateOrbRect(),
      getLobbyStoryPillRect: () => lobbyView.getStoryPillRect(),
      getLobbyStaffBtnRect: () => lobbyView.getSideBtnRect('staff'),
      getLobbyGoBoardBtnRect: () => lobbyView.getGoBoardBtnRect(),
      onAirdropCareGenerator: (cellIdx) => boardView.playAirdropEffect(cellIdx),
      onStateChanged: () => {
        boardView.renderAll();
        lobbyView.render();
      }
    },
    globalFx
  );

  const { top: initSafeTop, bottom: initSafeBottom } = boardView.getSafeInsets();
  lobbyView.resize(w, h, initSafeTop, initSafeBottom);
  dramaStage.resize(w, h, initSafeTop, initSafeBottom);
  careMinigame.resize(w, h, initSafeTop, initSafeBottom);
  globalFx.resize(w, h, initSafeTop);
  tutorialOverlay.resize(w, h);

  // 监听 iPhone 17 Safari 工具栏显隐、PWA 安全区变化与窗口尺寸变化，实时同步全部画布层
  let resizeTimer: number | null = null;
  const syncViewportResize = () => {
    if (resizeTimer !== null) window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      resizeTimer = null;
      if (!boardView.handleResize()) return;
      const size = boardView.getScreenSize();
      const insets = boardView.getSafeInsets();
      lobbyView.resize(size.w, size.h, insets.top, insets.bottom);
      dramaStage.resize(size.w, size.h, insets.top, insets.bottom);
      careMinigame.resize(size.w, size.h, insets.top, insets.bottom);
      globalFx.resize(size.w, size.h, insets.top);
      tutorialOverlay.resize(size.w, size.h);
    }, 60);
  };
  window.addEventListener('resize', syncViewportResize);
  window.addEventListener('orientationchange', syncViewportResize);
  window.visualViewport?.addEventListener('resize', syncViewportResize);

  const unlockAudioOnce = () => {
    sound.unlockAndStartBgm('board');
    syncStageAudio();
  };
  window.addEventListener('pointerdown', unlockAudioOnce, { once: true, passive: true });
  window.addEventListener('touchstart', unlockAudioOnce, { once: true, passive: true });
  window.addEventListener('pagehide', () => gameState.save());

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      gameState.save();
      sound.suspendForBackground();
    } else {
      sound.resumeFromBackground();
      syncViewportResize();
      if (gameState.applyOfflineProgress()) {
        gameState.save();
        if (currentScreen === 'lobby' && !lobbyView.isBlockingModalOpen()) {
          lobbyView.render();
        } else {
          boardView.renderAll();
        }
      }
    }
  });

  // 被动离线收益定时器（纯数据更新）
  window.setInterval(() => {
    if (!gameState.isFeatureUnlocked('offline')) return;
    const rate = gameState.getTotalOfflineRatePerHour();
    gameState.state.offlineCash += Math.max(100, Math.round(rate / 120));
    if (currentScreen === 'lobby' && !lobbyView.isBlockingModalOpen()) {
      lobbyView.render();
    }
  }, 5000);

  syncStageGates();
  tutorialOverlay.startOrResume();
  initPwa();

  if (import.meta.env.DEV || window.location.search.includes('qa=1')) {
    initQaBridge({
      boardView,
      lobbyView,
      dramaStage,
      careMinigame,
      tutorialOverlay,
      globalFx,
      getCurrentScreen: () => currentScreen,
      switchToBoard,
      switchToLobby,
      playStoryByIndex,
      syncStageGates
    });
  }
}

bootstrap();
