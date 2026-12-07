import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GAME_DIR = path.resolve(__dirname, '..');
const PORT = 8812;
const BASE_URL = process.env.QA_BASE_URL || `http://127.0.0.1:${PORT}/?qa=1`;

function parseArgs() {
  const args = process.argv.slice(2);
  let outDir = path.join(GAME_DIR, 'qa', 'runs', 'latest-extended');
  for (const a of args) {
    if (a.startsWith('--out-dir=')) outDir = path.resolve(process.cwd(), a.slice(10));
  }
  return { outDir };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function rectCenter(r) {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

async function waitForServer(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await sleep(250);
  }
  throw new Error(`Server did not respond at ${url}`);
}

function withQuery(baseUrl, extraParams) {
  const u = new URL(baseUrl);
  for (const [k, v] of Object.entries(extraParams)) {
    u.searchParams.set(k, String(v));
  }
  return u.toString();
}

async function launchBrowser() {
  return chromium.launch({
    headless: true,
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-webgl',
      '--ignore-gpu-blocklist'
    ]
  });
}

async function main() {
  const { outDir } = parseArgs();
  const shotsDir = path.join(outDir, 'ext_screenshots');
  fs.mkdirSync(shotsDir, { recursive: true });

  const useExternal = Boolean(process.env.QA_BASE_URL);
  const viteProc = useExternal
    ? null
    : spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], {
        cwd: GAME_DIR,
        stdio: ['ignore', 'pipe', 'pipe']
      });

  const report = {
    startedAt: new Date().toISOString(),
    baseUrl: BASE_URL,
    assertions: [],
    suites: {},
    pageErrors: [],
    consoleErrors: [],
    httpFailures: [],
    runtimeErrorsFromBridge: []
  };
  const componentsManifest = [];

  const assert = (suite, name, ok, detail = '') => {
    report.assertions.push({ suite, name, ok: Boolean(ok), detail });
    if (!ok) {
      console.error(`[EXT FAIL][${suite}] ${name}: ${detail}`);
    } else {
      console.log(`[EXT OK][${suite}] ${name}${detail ? ' — ' + detail : ''}`);
    }
  };

  let browser;
  try {
    await waitForServer(BASE_URL);
    browser = await launchBrowser();

    const context = await browser.newContext({
      viewport: { width: 393, height: 852 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true
    });
    const page = await context.newPage();

    page.on('pageerror', (err) => report.pageErrors.push(String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') report.consoleErrors.push(msg.text());
    });
    page.on('response', (res) => {
      if (res.status() >= 400 && !res.url().includes('__qa_fail_test__')) {
        report.httpFailures.push({ url: res.url(), status: res.status() });
      }
    });

    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__QA__), { timeout: 15000 });
    await sleep(500);

    // Trigger real user gesture to unlock AudioContext
    await page.mouse.click(200, 420);
    await page.evaluate(() => window.__QA__.actions.applyDemoShowcase());
    await sleep(600);

    const seenManifestKeys = new Set();
    const recordComponents = async (screenTag, shotName) => {
      const fullShot = path.join(shotsDir, `${shotName}.png`);
      await page.screenshot({ path: fullShot });
      const targets = await page.evaluate(() => window.__QA__.inspectInteractiveTargets());
      const interesting = targets.filter(
        (t) =>
          !t.isScrim &&
          t.label &&
          !t.label.startsWith('cell_') &&
          t.bounds.w >= 14 &&
          t.bounds.h >= 14 &&
          (t.label.startsWith('qa:') || (t.hasPointerDown && t.bounds.w <= 260 && t.bounds.h <= 140))
      );
      for (const t of interesting) {
        const dedupKey = `${screenTag}::${t.label}`;
        if (seenManifestKeys.has(dedupKey)) continue;
        seenManifestKeys.add(dedupKey);
        componentsManifest.push({
          screen: screenTag,
          label: t.label,
          bounds: t.bounds,
          hitW: t.hitW,
          hitH: t.hitH,
          isGraphicsOnlyButton: t.isGraphicsOnlyButton,
          nodeKind: t.nodeKind,
          dpr: 2,
          shotPath: fullShot
        });
      }
      if (screenTag === 'lobby') {
        const rects = await page.evaluate(() => window.__QA__.getRects());
        for (const [key, b] of Object.entries(rects.lobbySideBtns || {})) {
          const dedupKey = `lobby::lobbySideBtn:${key}`;
          if (seenManifestKeys.has(dedupKey)) continue;
          seenManifestKeys.add(dedupKey);
          componentsManifest.push({
            screen: 'lobby',
            label: `qa:lobbySideBtn:${key}`,
            bounds: b,
            hitW: Math.round(b.w),
            hitH: Math.round(b.h),
            isGraphicsOnlyButton: false,
            nodeKind: 'container',
            dpr: 2,
            shotPath: fullShot
          });
        }
      }
      return targets;
    };

    // =========================================================================
    // E1: Audio Runtime Probe (BGM switch, Pitch Escalation, Care Tools, Drama FX, Persist)
    // =========================================================================
    await page.evaluate(() => window.__QA__.clearAudioEvents());
    await page.evaluate(() => window.__QA__.actions.switchToLobby());
    await sleep(300);
    const bgmLobby = (await page.evaluate(() => window.__QA__.getAudioState())).desiredBgm;
    assert('E1_Audio', 'bgm_switches_to_lobby', bgmLobby === 'lobby', `desired=${bgmLobby}`);

    await page.evaluate(() => window.__QA__.actions.switchToBoard());
    await sleep(300);
    const bgmBoard = (await page.evaluate(() => window.__QA__.getAudioState())).desiredBgm;
    assert('E1_Audio', 'bgm_switches_to_board', bgmBoard === 'board', `desired=${bgmBoard}`);

    // Merge pitch escalation test: merge Lv1+1->2, Lv2+2->3, Lv3+3->4 within 1.5s, plus Lv7+7->8 UR
    await page.evaluate(() => {
      const qa = window.__QA__;
      qa.clearAudioEvents();
      qa.actions.injectCell(49, { type: 'item', chain: 'bag', lv: 1 });
      qa.actions.injectCell(50, { type: 'item', chain: 'bag', lv: 1 });
      qa.actions.injectCell(51, { type: 'item', chain: 'bag', lv: 2 });
      qa.actions.injectCell(52, { type: 'item', chain: 'bag', lv: 3 });
      qa.actions.injectCell(53, { type: 'item', chain: 'bag', lv: 7 });
      qa.actions.injectCell(54, { type: 'item', chain: 'bag', lv: 7 });
    });
    await sleep(250);
    const rE1 = await page.evaluate(() => window.__QA__.getRects());
    const dragPair = async (a, b) => {
      const ca = rectCenter(rE1.cells[a]);
      const cb = rectCenter(rE1.cells[b]);
      await page.mouse.move(ca.x, ca.y);
      await page.mouse.down();
      await page.mouse.move(cb.x, cb.y, { steps: 8 });
      await page.mouse.up();
      await sleep(160);
    };
    await dragPair(49, 50); // -> Lv.2 at 50
    await dragPair(50, 51); // -> Lv.3 at 51
    await dragPair(51, 52); // -> Lv.4 at 52
    await dragPair(53, 54); // -> Lv.8 UR at 54

    const audioAfterMerge = await page.evaluate(() => window.__QA__.getAudioState());
    const mergeRates = audioAfterMerge.recentEvents
      .filter((e) => e.type === 'merge' && typeof e.playbackRate === 'number')
      .map((e) => e.playbackRate);
    const pitchEscalated = mergeRates.length >= 3 && mergeRates[1] > mergeRates[0] && mergeRates[2] >= mergeRates[1];
    const urMerged = audioAfterMerge.recentEvents.some((e) => e.type === 'ur_merge');
    assert('E1_Audio', 'merge_pitch_escalation', pitchEscalated, `rates=${JSON.stringify(mergeRates)}`);
    assert('E1_Audio', 'ur_merge_sfx_fired', urMerged);

    // Care 3-tool distinct sounds
    await page.evaluate(() => {
      window.__QA__.clearAudioEvents();
      window.__QA__.actions.openCareMinigame(24);
    });
    await sleep(350);
    const bgmCare = (await page.evaluate(() => window.__QA__.getAudioState())).desiredBgm;
    assert('E1_Audio', 'bgm_switches_to_care', bgmCare === 'care', `desired=${bgmCare}`);
    for (const toolId of [0, 1, 2]) {
      const tr = (await page.evaluate(() => window.__QA__.getRects())).labeled[`careTool:${toolId}`];
      if (tr) {
        await page.mouse.click(tr.x + tr.w / 2, tr.y + tr.h / 2);
        await sleep(120);
      }
      // Scrub across center bag region (bagCenterY is 0.415 * 852 ~= 353)
      await page.mouse.move(175, 345);
      await page.mouse.down();
      await page.mouse.move(225, 365, { steps: 6 });
      await page.mouse.up();
      await sleep(190);
    }
    const careEvents = (await page.evaluate(() => window.__QA__.getAudioState())).recentEvents.map((e) => e.type);
    const hasCareSpray = careEvents.includes('care_spray');
    const hasCareBrush = careEvents.includes('brush_scrub');
    const hasCareCloth = careEvents.includes('care_cloth');
    assert(
      'E1_Audio',
      'care_three_tools_distinct_sfx',
      hasCareSpray && hasCareBrush && hasCareCloth,
      `spray=${hasCareSpray},brush=${hasCareBrush},cloth=${hasCareCloth}`
    );
    const careClose = (await page.evaluate(() => window.__QA__.getRects())).labeled['careClose'];
    if (careClose) await page.mouse.click(careClose.x + careClose.w / 2, careClose.y + careClose.h / 2);
    await sleep(300);

    // Drama ambience & FX audio check (Act 0 has rain + flash + shake/shock)
    await page.evaluate(() => {
      window.__QA__.clearAudioEvents();
      window.__QA__.actions.playStory(0, true);
    });
    await sleep(350);
    const dramaAudioInit = await page.evaluate(() => window.__QA__.getAudioState());
    assert('E1_Audio', 'drama_bgm_and_rain_ambience', dramaAudioInit.desiredBgm === 'drama' && dramaAudioInit.desiredAmbience === 'rain', `bgm=${dramaAudioInit.desiredBgm},amb=${dramaAudioInit.desiredAmbience}`);
    // Advance 3 dialogue lines via dramaDialog to capture flash/shake SFX
    for (let k = 0; k < 4; k++) {
      const dlg = (await page.evaluate(() => window.__QA__.getRects())).labeled['dramaDialog'];
      if (dlg) await page.mouse.click(dlg.x + dlg.w / 2, dlg.y + dlg.h / 2);
      await sleep(180);
    }
    const dramaEvents = (await page.evaluate(() => window.__QA__.getAudioState())).recentEvents.map((e) => e.type);
    assert(
      'E1_Audio',
      'drama_fx_sfx_triggered',
      dramaEvents.includes('drama_flash') || dramaEvents.includes('drama_shock'),
      `events=${JSON.stringify([...new Set(dramaEvents)])}`
    );
    const skipBtn = (await page.evaluate(() => window.__QA__.getRects())).labeled['dramaSkip'];
    if (skipBtn) await page.mouse.click(skipBtn.x + skipBtn.w / 2, skipBtn.y + skipBtn.h / 2);
    await sleep(300);
    const confirmBtn = (await page.evaluate(() => window.__QA__.getRects())).labeled['dramaConfirm'];
    if (confirmBtn) await page.mouse.click(confirmBtn.x + confirmBtn.w / 2, confirmBtn.y + confirmBtn.h / 2);
    await sleep(300);

    // Verify Gala ambience (Act 13)
    await page.evaluate(() => window.__QA__.actions.playStory(13, true));
    await sleep(300);
    const galaAudio = await page.evaluate(() => window.__QA__.getAudioState());
    assert('E1_Audio', 'drama_gala_ambience_active', galaAudio.desiredAmbience === 'gala', `amb=${galaAudio.desiredAmbience}`);
    const skipBtn2 = (await page.evaluate(() => window.__QA__.getRects())).labeled['dramaSkip'];
    if (skipBtn2) await page.mouse.click(skipBtn2.x + skipBtn2.w / 2, skipBtn2.y + skipBtn2.h / 2);
    await sleep(250);
    const confirmBtn2 = (await page.evaluate(() => window.__QA__.getRects())).labeled['dramaConfirm'];
    if (confirmBtn2) await page.mouse.click(confirmBtn2.x + confirmBtn2.w / 2, confirmBtn2.y + confirmBtn2.h / 2);
    await sleep(250);

    // Audio mute persistence across reload
    await page.evaluate(() => window.__QA__.actions.openLobbyModal('settings'));
    await sleep(350);
    const setRects = await page.evaluate(() => window.__QA__.getRects());
    if (setRects.labeled['settingsBgmBtn'] && setRects.labeled['settingsSfxBtn']) {
      const bgmC = rectCenter(setRects.labeled['settingsBgmBtn']);
      const sfxC = rectCenter(setRects.labeled['settingsSfxBtn']);
      await page.mouse.click(bgmC.x, bgmC.y);
      await sleep(120);
      await page.mouse.click(sfxC.x, sfxC.y);
      await sleep(200);
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForFunction(() => Boolean(window.__QA__), { timeout: 15000 });
      await sleep(350);
      const afterReloadMute = await page.evaluate(() => window.__QA__.getAudioState());
      assert(
        'E1_Audio',
        'audio_mute_persists_across_reload',
        afterReloadMute.bgmEnabled === false && afterReloadMute.sfxEnabled === false,
        `bgm=${afterReloadMute.bgmEnabled},sfx=${afterReloadMute.sfxEnabled}`
      );
      // Re-enable both
      await page.evaluate(() => window.__QA__.actions.openLobbyModal('settings'));
      await sleep(300);
      const setRects2 = await page.evaluate(() => window.__QA__.getRects());
      if (setRects2.labeled['settingsBgmBtn'] && setRects2.labeled['settingsSfxBtn']) {
        const c1 = rectCenter(setRects2.labeled['settingsBgmBtn']);
        const c2 = rectCenter(setRects2.labeled['settingsSfxBtn']);
        await page.mouse.click(c1.x, c1.y);
        await sleep(100);
        await page.mouse.click(c2.x, c2.y);
        await sleep(150);
      }
      await page.evaluate(() => window.__QA__.actions.closeLobbyModal());
    } else {
      assert('E1_Audio', 'settings_audio_buttons_found', false, 'Missing settingsBgmBtn/settingsSfxBtn');
    }

    // =========================================================================
    // E2: Cross-Tick Livestream Particles + Press-Feedback + Shake Tween Survival
    // =========================================================================
    await page.evaluate(() => {
      window.__QA__.actions.applyDemoShowcase();
      window.__QA__.actions.openLobbyModal('online');
    });
    await sleep(350);
    const onlineLiveBtn = (await page.evaluate(() => window.__QA__.getRects())).labeled['onlineLiveBtn'];
    assert('E2_Motion', 'online_live_btn_present', Boolean(onlineLiveBtn));
    if (onlineLiveBtn) {
      await page.evaluate(() => window.__QA__.clearAudioEvents());
      const lc = rectCenter(onlineLiveBtn);
      await page.mouse.click(lc.x, lc.y);
      await sleep(250);
      const liveAudioInit = await page.evaluate(() => window.__QA__.getAudioState());
      assert(
        'E1_Audio',
        'live_bgm_and_ambience_active',
        liveAudioInit.desiredBgm === 'live' && liveAudioInit.desiredAmbience === 'live',
        `bgm=${liveAudioInit.desiredBgm},amb=${liveAudioInit.desiredAmbience}`
      );
      const liveTapRect = (await page.evaluate(() => window.__QA__.getRects())).labeled['liveTapBtn'];
      assert('E2_Motion', 'live_tap_btn_present', Boolean(liveTapRect));
      await page.screenshot({ path: path.join(shotsDir, 'cmp_livestream.png') });

      // Press-feedback check on liveTapBtn (multi-sample to tolerate headless software-GL frame jitter)
      if (liveTapRect) {
        const tc = rectCenter(liveTapRect);
        await page.mouse.move(tc.x, tc.y);
        await page.mouse.down();
        let minDownX = 1;
        for (const waitMs of [40, 50, 60]) {
          await sleep(waitMs);
          const sc = await page.evaluate(() => window.__QA__.getNodeScale('liveTapBtn'));
          if (sc && sc.x < minDownX) minDownX = sc.x;
        }
        await page.mouse.up();
        await sleep(280);
        const upScale = await page.evaluate(() => window.__QA__.getNodeScale('liveTapBtn'));
        assert(
          'E2_Motion',
          'press_feedback_squash_and_bounce',
          Boolean(upScale && minDownX < 0.97 && upScale.x >= 0.99),
          `down=${minDownX},up=${upScale?.x}`
        );

        // Cross-tick (> 2.2s) continuous tapping to verify liveParticleLayer is NOT destroyed on 1000ms timer ticks
        const particleSamples = [];
        const startT = Date.now();
        while (Date.now() - startT < 2250) {
          await page.mouse.click(tc.x, tc.y);
          await sleep(140);
          const snap = await page.evaluate(() => window.__QA__.inspectMemoryAndScene());
          particleSamples.push(snap.liveParticleCount);
        }
        const postTickMin = Math.min(...particleSamples.slice(2));
        const liveAudio = await page.evaluate(() => window.__QA__.getAudioState());
        assert(
          'E2_Motion',
          'livestream_particles_survive_1s_timer_ticks',
          postTickMin > 0 && Math.max(...particleSamples) >= 3,
          `samples=${JSON.stringify(particleSamples)}`
        );
        assert(
          'E2_Motion',
          'audio_concurrent_voices_bounded',
          (liveAudio.peakConcurrentVoices || 0) <= 24,
          `peakVoices=${liveAudio.peakConcurrentVoices}`
        );
      }
      await page.evaluate(() => window.__QA__.actions.closeLobbyModal());
    }

    // Swallowed shake tween check: tap locked item on board -> verify active tween alive at +110ms
    await page.evaluate(() => {
      window.__QA__.actions.switchToBoard();
      window.__QA__.actions.injectCell(45, { type: 'item', chain: 'bag', lv: 2, locked: true });
    });
    await sleep(300);
    const lockRect = (await page.evaluate(() => window.__QA__.getRects())).cells[45];
    if (lockRect) {
      const beforeTw = await page.evaluate(() => window.__QA__.actions.getActiveTweenTargetsCount());
      await page.mouse.click(lockRect.x + lockRect.w / 2, lockRect.y + lockRect.h / 2);
      await sleep(110);
      const midTw = await page.evaluate(() => window.__QA__.actions.getActiveTweenTargetsCount());
      assert('E2_Motion', 'locked_item_shake_tween_survives', midTw > beforeTw || midTw > 0, `before=${beforeTw},mid=${midTw}`);
    }

    // =========================================================================
    // E3: Negative UX Consistency + >=44px Hit Area + Component Manifest
    // =========================================================================
    await page.evaluate(() => {
      window.__QA__.actions.applyDemoShowcase();
      window.__QA__.actions.setResources({ cash: 0, stars: 0, gems: 0 });
      window.__QA__.clearRecentToasts();
      window.__QA__.clearAudioEvents();
    });
    await sleep(250);

    // Check board full negative feedback (first tap selects if unselected, second tap attempts spawn)
    await page.evaluate(() => {
      window.__QA__.actions.setBoardFullForQa();
      window.__QA__.clearRecentToasts();
      window.__QA__.clearAudioEvents();
    });
    await sleep(250);
    const genCellIdx = await page.evaluate(
      () => window.__QA__.getState().gridSummary.find((c) => c.type === 'gen')?.idx ?? 58
    );
    const genRectFull = (await page.evaluate(() => window.__QA__.getRects())).cells[genCellIdx];
    if (genRectFull) {
      const gc = rectCenter(genRectFull);
      await page.mouse.click(gc.x, gc.y);
      await sleep(120);
      await page.mouse.click(gc.x, gc.y);
      await sleep(220);
    }
    const fullToasts = await page.evaluate(() => window.__QA__.getRecentToasts());
    const fullAudio = (await page.evaluate(() => window.__QA__.getAudioState())).recentEvents;
    assert(
      'E3_NegativeUX',
      'board_full_tap_triggers_error_and_toast',
      fullToasts.length > 0 && fullAudio.some((e) => e.type === 'error_buzz'),
      `toasts=${fullToasts.length}`
    );

    // Check Staff & Branch & Wardrobe insufficient resource tap consistency + gather Component Manifest
    await page.evaluate(() => window.__QA__.actions.applyDemoShowcase());
    await sleep(300);
    await recordComponents('board', 'cmp_board');

    await page.evaluate(() => window.__QA__.actions.switchToLobby());
    await sleep(350);
    await recordComponents('lobby', 'cmp_lobby');

    // Open & capture all major modals for Contact Sheet + 44px hit-area check
    const undersizedTargets = [];
    const graphicsOnlyBtns = [];
    const checkTargetsOnScreen = async (tag, shotFile) => {
      const ts = await recordComponents(tag, shotFile);
      for (const t of ts) {
        if (t.label && (t.hitW < 44 || t.hitH < 44)) {
          undersizedTargets.push({ screen: tag, label: t.label, hitW: t.hitW, hitH: t.hitH });
        }
        if (t.label && t.isGraphicsOnlyButton) {
          graphicsOnlyBtns.push({ screen: tag, label: t.label, bounds: t.bounds });
        }
      }
    };

    for (const modalTab of ['wardrobe', 'staff', 'branch', 'online', 'settings']) {
      await page.evaluate((m) => window.__QA__.actions.openLobbyModal(m), modalTab);
      await sleep(350);
      await checkTargetsOnScreen(`modal_${modalTab}`, `cmp_modal_${modalTab}`);
    }
    // Check insufficient cash tap on Staff & Branch
    await page.evaluate(() => {
      window.__QA__.actions.setResources({ cash: 0, stars: 0, gems: 0 });
      window.__QA__.clearRecentToasts();
      window.__QA__.clearAudioEvents();
      window.__QA__.actions.openLobbyModal('branch');
    });
    await sleep(300);
    const branchBtn = (await page.evaluate(() => window.__QA__.getRects())).labeled['branchBtn:1']
      || (await page.evaluate(() => window.__QA__.getRects())).labeled['branchBtn:0'];
    if (branchBtn) {
      await page.mouse.click(branchBtn.x + branchBtn.w / 2, branchBtn.y + branchBtn.h / 2);
      await sleep(200);
      const negToasts = await page.evaluate(() => window.__QA__.getRecentToasts());
      const negAudio = (await page.evaluate(() => window.__QA__.getAudioState())).recentEvents;
      assert(
        'E3_NegativeUX',
        'branch_insufficient_cash_gives_error_toast',
        negToasts.length > 0 && negAudio.some((e) => e.type === 'error_buzz'),
        `toasts=${negToasts.length}`
      );
    }
    await page.evaluate(() => window.__QA__.actions.closeLobbyModal());

    // Open Codex & Care & Board Popup for Contact Sheets + hit checks
    // Reset clean board state so residual branch insufficient-cash Toast is cleared before capturing Codex
    await page.evaluate(() => {
      window.__QA__.actions.applyDemoShowcase();
      window.__QA__.clearRecentToasts();
    });
    await sleep(300);
    await page.evaluate(() => window.__QA__.actions.openLobbyModal('codex'));
    await sleep(350);
    await checkTargetsOnScreen('modal_codex', 'cmp_modal_codex');
    await page.evaluate(() => window.__QA__.actions.closeLobbyModal());

    await page.evaluate(() => window.__QA__.actions.openCareMinigame(24));
    await sleep(350);
    await checkTargetsOnScreen('care', 'cmp_care');
    const cClose = (await page.evaluate(() => window.__QA__.getRects())).labeled['careClose'];
    if (cClose) await page.mouse.click(cClose.x + cClose.w / 2, cClose.y + cClose.h / 2);
    await sleep(250);

    assert(
      'E3_HitArea',
      'all_labeled_buttons_meet_44px_touch_target',
      undersizedTargets.length === 0,
      undersizedTargets.length ? JSON.stringify(undersizedTargets.slice(0, 6)) : 'all >= 44px'
    );
    report.suites.E3_undersizedTargets = undersizedTargets;
    report.suites.E3_graphicsOnlyBtns = graphicsOnlyBtns;

    // =========================================================================
    // E4: Non-Zero Safe Area (safeTop=59, safeBottom=34) + Dynamic Resize
    // =========================================================================
    await page.evaluate(() => window.__QA__.actions.setSafeInsets(59, 34));
    await sleep(400);
    const safeCheck = await page.evaluate(() => window.__QA__.getState().safeInsets);
    assert('E4_SafeArea', 'injected_safe_insets_applied', safeCheck.top === 59 && safeCheck.bottom === 34, JSON.stringify(safeCheck));

    const safeViolations = [];
    const checkSafeScreen = async (tag) => {
      const targets = await page.evaluate(() => window.__QA__.inspectInteractiveTargets());
      for (const t of targets) {
        if (t.safeViolation.top || t.safeViolation.bottom) {
          safeViolations.push({ screen: tag, label: t.label, stageBounds: t.stageBounds, violation: t.safeViolation });
        }
      }
    };
    await page.evaluate(() => window.__QA__.actions.applyDemoShowcase());
    await sleep(350);
    await checkSafeScreen('board_safe59');
    await page.evaluate(() => window.__QA__.actions.switchToLobby());
    await sleep(350);
    await checkSafeScreen('lobby_safe59');
    await page.evaluate(() => window.__QA__.actions.openLobbyModal('online'));
    await sleep(300);
    const oLive2 = (await page.evaluate(() => window.__QA__.getRects())).labeled['onlineLiveBtn'];
    if (oLive2) {
      await page.mouse.click(oLive2.x + oLive2.w / 2, oLive2.y + oLive2.h / 2);
      await sleep(300);
      await checkSafeScreen('livestream_safe59');
      // Dynamic viewport resize while Livestream open
      await page.setViewportSize({ width: 375, height: 667 });
      await sleep(300);
      await checkSafeScreen('livestream_resize_375x667');
      await page.setViewportSize({ width: 393, height: 852 });
      await sleep(300);
      await page.evaluate(() => window.__QA__.actions.closeLobbyModal());
    }
    await page.evaluate(() => window.__QA__.actions.openCareMinigame(24));
    await sleep(350);
    await checkSafeScreen('care_safe59');
    await page.setViewportSize({ width: 430, height: 932 });
    await sleep(350);
    await checkSafeScreen('care_resize_430x932');
    const cClose2 = (await page.evaluate(() => window.__QA__.getRects())).labeled['careClose'];
    if (cClose2) await page.mouse.click(cClose2.x + cClose2.w / 2, cClose2.y + cClose2.h / 2);
    await page.setViewportSize({ width: 393, height: 852 });
    await page.evaluate(() => window.__QA__.actions.setSafeInsets(0, 0));
    await sleep(300);

    assert(
      'E4_SafeArea',
      'zero_interactive_safe_area_violations',
      safeViolations.length === 0,
      safeViolations.length ? JSON.stringify(safeViolations.slice(0, 6)) : 'clean'
    );
    report.suites.E4_safeViolations = safeViolations;

    // =========================================================================
    // E5: Chaos Monkey (Rage-Tap, Dirty Drag, Mid-Animation Interrupts)
    // =========================================================================
    await page.evaluate(() => window.__QA__.actions.applyDemoShowcase());
    await sleep(350);
    // Dirty Drag tests: verify item count conservation
    const preGridCount = await page.evaluate(() => window.__QA__.getState().gridSummary.length);
    const rectsChaos = await page.evaluate(() => window.__QA__.getRects());
    const anyItemCell = await page.evaluate(() => {
      const it = window.__QA__.getState().gridSummary.find((c) => c.type === 'item' && !c.locked && !c.crate);
      return it ? it.idx : 30;
    });
    const srcCellR = rectsChaos.cells[anyItemCell];
    if (srcCellR) {
      const c = rectCenter(srcCellR);
      // 1) Drag onto top HUD (10, 10)
      await page.mouse.move(c.x, c.y);
      await page.mouse.down();
      await page.mouse.move(10, 10, { steps: 6 });
      await page.mouse.up();
      await sleep(120);
      // 2) Drag offscreen (-30, 400)
      await page.mouse.move(c.x, c.y);
      await page.mouse.down();
      await page.mouse.move(-30, 400, { steps: 6 });
      await page.mouse.up();
      await sleep(120);
      // 3) Micro 3px drag
      await page.mouse.move(c.x, c.y);
      await page.mouse.down();
      await page.mouse.move(c.x + 3, c.y + 2, { steps: 2 });
      await page.mouse.up();
      await sleep(150);
    }
    const postGridCount = await page.evaluate(() => window.__QA__.getState().gridSummary.length);
    assert('E5_Chaos', 'dirty_drags_conserve_grid_items', preGridCount === postGridCount, `pre=${preGridCount},post=${postGridCount}`);

    // Rage-Tap deliverable order + mid-fly board<->lobby interrupt
    await page.evaluate(() => {
      const qa = window.__QA__;
      qa.actions.injectCell(49, { type: 'item', chain: 'bag', lv: 4 });
      qa.actions.injectCell(50, { type: 'item', chain: 'bag', lv: 3 });
    });
    await sleep(250);
    const ordRect = (await page.evaluate(() => window.__QA__.getRects())).orders[0];
    const cashBefore = (await page.evaluate(() => window.__QA__.getState())).resources.cash;
    if (ordRect) {
      const oc = rectCenter(ordRect);
      for (let i = 0; i < 8; i++) {
        await page.mouse.click(oc.x, oc.y);
        await sleep(25);
      }
    }
    await sleep(60);
    await page.evaluate(() => window.__QA__.actions.switchToLobby());
    await sleep(120);
    await page.evaluate(() => window.__QA__.actions.switchToBoard());
    await sleep(300);
    const cashAfter = (await page.evaluate(() => window.__QA__.getState())).resources.cash;
    assert(
      'E5_Chaos',
      'rage_tap_and_interrupt_no_negative_cash',
      Number.isFinite(cashAfter) && cashAfter >= cashBefore,
      `before=${cashBefore},after=${cashAfter}`
    );

    // Mid-care cancel & reopen + Mid-drama skip
    await page.evaluate(() => window.__QA__.actions.openCareMinigame(24));
    await sleep(250);
    await page.mouse.move(175, 345);
    await page.mouse.down();
    await page.mouse.move(225, 365, { steps: 4 });
    await page.mouse.up();
    await sleep(100);
    const cCloseEarly = (await page.evaluate(() => window.__QA__.getRects())).labeled['careClose'];
    if (cCloseEarly) await page.mouse.click(cCloseEarly.x + cCloseEarly.w / 2, cCloseEarly.y + cCloseEarly.h / 2);
    await sleep(250);
    const stateAfterInterrupt = await page.evaluate(() => window.__QA__.getState());
    assert('E5_Chaos', 'care_early_cancel_unlocks_board', stateAfterInterrupt.externalModalOpen === false, `modal=${stateAfterInterrupt.externalModalOpen}`);

    // =========================================================================
    // E7: PixiJS + GSAP Memory & Frame-Rate Soak Detector (before page reloads in E6)
    // =========================================================================
    await page.evaluate(() => window.__QA__.actions.applyDemoShowcase());
    await sleep(400);
    const baselineMem = await page.evaluate(() => window.__QA__.inspectMemoryAndScene());
    const frameDeltas = [];

    // Run RAF sampler in browser during soak cycles
    await page.evaluate(() => {
      const deltas = [];
      let last = performance.now();
      window.__QA_SOAK_ACTIVE__ = true;
      window.__QA_FRAME_DELTAS__ = deltas;
      const tick = (now) => {
        deltas.push(now - last);
        last = now;
        if (window.__QA_SOAK_ACTIVE__) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });

    for (let cy = 0; cy < 15; cy++) {
      const tab = ['wardrobe', 'staff', 'branch', 'settings', 'codex'][cy % 5];
      await page.evaluate((t) => window.__QA__.actions.openLobbyModal(t), tab);
      await sleep(70);
      await page.evaluate(() => window.__QA__.actions.closeLobbyModal());
      if (cy % 2 === 0) {
        await page.evaluate(() => window.__QA__.actions.switchToBoard());
        await sleep(50);
        await page.evaluate(() => window.__QA__.actions.switchToLobby());
      }
    }
    await page.evaluate(() => window.__QA__.actions.switchToBoard());
    await sleep(600);

    const soakStats = await page.evaluate(() => {
      window.__QA_SOAK_ACTIVE__ = false;
      const deltas = (window.__QA_FRAME_DELTAS__ || []).slice(2).sort((a, b) => a - b);
      const p50 = deltas.length ? deltas[Math.floor(deltas.length * 0.5)] : 0;
      const p95 = deltas.length ? deltas[Math.floor(deltas.length * 0.95)] : 0;
      return {
        mem: window.__QA__.inspectMemoryAndScene(),
        p50FrameMs: Number(p50.toFixed(2)),
        p95FrameMs: Number(p95.toFixed(2)),
        samples: deltas.length
      };
    });
    const growthPct = Number(
      (((soakStats.mem.totalDisplayObjects - baselineMem.totalDisplayObjects) / Math.max(1, baselineMem.totalDisplayObjects)) * 100).toFixed(1)
    );
    report.suites.E7_soak = {
      baselineMem,
      postSoakMem: soakStats.mem,
      growthPct,
      p50FrameMs: soakStats.p50FrameMs,
      p95FrameMs: soakStats.p95FrameMs,
      rendererNote: 'headless_swiftshader_not_real_gpu_fps'
    };
    assert(
      'E7_MemorySoak',
      'no_display_object_leak_after_soak',
      growthPct <= 30,
      `baseline=${baselineMem.totalDisplayObjects},post=${soakStats.mem.totalDisplayObjects},growth=${growthPct}%`
    );
    assert(
      'E7_MemorySoak',
      'no_tween_leak_after_soak',
      soakStats.mem.activeTweens <= baselineMem.activeTweens + 18,
      `baseline=${baselineMem.activeTweens},post=${soakStats.mem.activeTweens}`
    );

    // =========================================================================
    // E6: Save Persistence, Corrupt JSON / Quota Resilience, Clock-Mock Time-Travel
    // =========================================================================
    await page.evaluate(() => {
      window.__QA__.actions.applyDemoShowcase();
      window.__QA__.actions.setResources({ cash: 998877 });
    });
    await sleep(250);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__QA__), { timeout: 15000 });
    await sleep(400);
    const reloadedCash = (await page.evaluate(() => window.__QA__.getState())).resources.cash;
    assert('E6_SaveAndTime', 'save_persists_across_reload', reloadedCash === 998877, `cash=${reloadedCash}`);

    // Corrupt save recovery
    await page.evaluate(() => {
      localStorage.setItem('luxury_boss_merge2_v6_save', '{CORRUPT_JSON:::!!!');
    });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__QA__), { timeout: 15000 });
    const recoveredState = await page.evaluate(() => window.__QA__.getState());
    assert('E6_SaveAndTime', 'corrupt_save_recovers_gracefully', Number.isFinite(recoveredState.resources.cash));

    // Clock-Mock Time Travel (+5m, +2h, +7d, -24h backwards)
    const timeContext = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2 });
    await timeContext.addInitScript(() => {
      window.__QA_TIME_OFFSET_MS__ = 0;
      const OrigDate = Date;
      const origNow = OrigDate.now.bind(OrigDate);
      OrigDate.now = () => origNow() + (window.__QA_TIME_OFFSET_MS__ || 0);
    });
    const timePage = await timeContext.newPage();
    timePage.on('pageerror', (e) => report.pageErrors.push(`clockMock:${e}`));
    await timePage.goto(BASE_URL, { waitUntil: 'networkidle' });
    await timePage.waitForFunction(() => Boolean(window.__QA__), { timeout: 15000 });
    await timePage.evaluate(() => window.__QA__.actions.applyDemoShowcase());
    await sleep(250);

    let timeHealthy = true;
    for (const shiftMs of [5 * 60e3, 2 * 3600e3, 7 * 86400e3, -24 * 3600e3]) {
      await timePage.evaluate((ms) => {
        window.__QA_TIME_OFFSET_MS__ += ms;
        window.__QA__.actions.triggerOfflineProgress();
      }, shiftMs);
      await sleep(100);
      const rs = (await timePage.evaluate(() => window.__QA__.getState())).resources;
      if (
        !Number.isFinite(rs.cash) ||
        !Number.isFinite(rs.energy) ||
        !Number.isFinite(rs.offlineCash) ||
        rs.energy < 0 ||
        rs.energy > rs.maxEnergy ||
        rs.offlineCash < 0
      ) {
        timeHealthy = false;
      }
    }
    assert('E6_SaveAndTime', 'clock_mock_time_travel_forward_and_backward_safe', timeHealthy);
    await timeContext.close();

    // =========================================================================
    // E8: Extreme Device Matrix + Slow Network Failure + Douyin window.tt Sandbox
    // =========================================================================
    const extremeDevices = [
      { name: 'se1_320x568', w: 320, h: 568 },
      { name: 'tall_390x900', w: 390, h: 900 },
      { name: 'ipad_768x1024', w: 768, h: 1024 },
      { name: 'landscape_852x393', w: 852, h: 393 }
    ];
    for (const dev of extremeDevices) {
      await page.setViewportSize({ width: dev.w, height: dev.h });
      await sleep(300);
      await page.evaluate(() => window.__QA__.actions.applyDemoShowcase());
      await sleep(250);
      const sc = await page.evaluate(() => window.__QA__.inspectScene());
      assert(
        'E8_DeviceAndPlatform',
        `device_${dev.name}_zero_empty_textures`,
        sc.emptyTextures.length === 0,
        `empty=${sc.emptyTextures.length}`
      );
      await page.screenshot({ path: path.join(shotsDir, `dev_${dev.name}.png`) });
    }
    await page.setViewportSize({ width: 393, height: 852 });

    // Resiliency against HTTP 500 audio asset load failure
    const failCtx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2 });
    const failPage = await failCtx.newPage();
    const fatalErrorsOn500 = [];
    failPage.on('pageerror', (e) => fatalErrorsOn500.push(String(e)));
    await failPage.route('**/assets/audio/amb_gala.wav', (route) => route.fulfill({ status: 500, body: 'fail' }));
    await failPage.goto(BASE_URL, { waitUntil: 'networkidle' });
    await failPage.waitForFunction(() => Boolean(window.__QA__), { timeout: 15000 });
    await failPage.evaluate(() => window.__QA__.actions.playStory(13, true));
    await sleep(350);
    assert('E8_DeviceAndPlatform', 'graceful_fallback_on_asset_500', fatalErrorsOn500.length === 0);
    await failCtx.close();

    // Douyin window.tt mock sandbox + 3 rewarded ad paths
    const ttCtx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2 });
    await ttCtx.addInitScript(() => {
      const store = new Map();
      window.__TT_QA_AD_MODE__ = 'ended'; // 'ended' | 'aborted' | 'reject'
      window.__TT_AUDIO_CREATED__ = 0;
      window.__TT_SUBPKG_CALLED__ = [];
      window.tt = {
        getStorageSync: (k) => store.get(k) || '',
        setStorageSync: (k, v) => { store.set(k, String(v)); },
        removeStorageSync: (k) => { store.delete(k); },
        vibrateShort: () => {},
        loadSubpackage: (opts) => {
          window.__TT_SUBPKG_CALLED__.push(opts.name);
          opts.success?.();
        },
        createInnerAudioContext: () => {
          window.__TT_AUDIO_CREATED__ += 1;
          return { src: '', loop: false, volume: 1, autoplay: false, play() {}, pause() {}, stop() {}, destroy() {} };
        },
        createRewardedVideoAd: () => {
          const listeners = new Set();
          return {
            onClose: (cb) => listeners.add(cb),
            offClose: (cb) => listeners.delete(cb),
            load: () => Promise.resolve(),
            show: () => {
              if (window.__TT_QA_AD_MODE__ === 'reject') return Promise.reject(new Error('ad failed'));
              const ended = window.__TT_QA_AD_MODE__ === 'ended';
              setTimeout(() => {
                listeners.forEach((cb) => cb({ isEnded: ended }));
              }, 20);
              return Promise.resolve();
            }
          };
        }
      };
    });
    const ttPage = await ttCtx.newPage();
    const ttErrors = [];
    ttPage.on('pageerror', (e) => ttErrors.push(String(e)));
    await ttPage.goto(BASE_URL, { waitUntil: 'networkidle' });
    await ttPage.waitForFunction(() => Boolean(window.__QA__), { timeout: 15000 });
    await sleep(300);
    const ttCheck = await ttPage.evaluate(() => ({
      subpkgs: window.__TT_SUBPKG_CALLED__,
      audioCreated: window.__TT_AUDIO_CREATED__,
      errors: 0
    }));
    assert(
      'E8_DeviceAndPlatform',
      'douyin_tt_sandbox_boots_and_subpackages_loaded',
      ttErrors.length === 0 && ttCheck.subpkgs.includes('pkg_audio') && ttCheck.subpkgs.includes('pkg_scenes'),
      `subpkgs=${JSON.stringify(ttCheck.subpkgs)},ttAudio=${ttCheck.audioCreated},errs=${ttErrors.length}`
    );

    // Real 3-state rewarded video ad verification via HUD energy capsule tap
    await ttPage.evaluate(() => window.__QA__.actions.applyDemoShowcase());
    await sleep(450);
    const clickEnergyCapsule = async () => {
      await sleep(320);
      const r = (await ttPage.evaluate(() => window.__QA__.getRects())).labeled['hudCapsuleEnergy'];
      if (r) await ttPage.mouse.click(r.x + r.w / 2, r.y + r.h / 2);
      await sleep(380);
    };

    // 1) Ad watched to end -> +50 energy
    await ttPage.evaluate(() => {
      window.__TT_QA_AD_MODE__ = 'ended';
      window.__QA__.actions.setResources({ energy: 10 });
    });
    await clickEnergyCapsule();
    const energyAfterEnded = (await ttPage.evaluate(() => window.__QA__.getState())).resources.energy;
    assert(
      'E8_DeviceAndPlatform',
      'douyin_rewarded_ad_ended_grants_energy',
      energyAfterEnded === 60,
      `energy=${energyAfterEnded}`
    );

    // 2) Ad aborted early -> 0 reward
    await ttPage.evaluate(() => {
      window.__TT_QA_AD_MODE__ = 'aborted';
      window.__QA__.actions.setResources({ energy: 10 });
    });
    await clickEnergyCapsule();
    const energyAfterAborted = (await ttPage.evaluate(() => window.__QA__.getState())).resources.energy;
    assert(
      'E8_DeviceAndPlatform',
      'douyin_rewarded_ad_aborted_no_reward',
      energyAfterAborted === 10,
      `energy=${energyAfterAborted}`
    );

    // 3) Ad rejected -> graceful fallback to web energy popup
    await ttPage.evaluate(() => {
      window.__TT_QA_AD_MODE__ = 'reject';
      window.__QA__.actions.setResources({ energy: 10 });
    });
    await clickEnergyCapsule();
    const popupAfterReject = (await ttPage.evaluate(() => window.__QA__.getState())).boardPopup;
    assert(
      'E8_DeviceAndPlatform',
      'douyin_rewarded_ad_reject_fallback_popup',
      popupAfterReject === 'energy',
      `popup=${popupAfterReject}`
    );

    await ttCtx.close();

    report.runtimeErrorsFromBridge = await page.evaluate(() => window.__QA__.getRuntimeErrors());
    assert('GLOBAL_EXT', 'zero_page_errors', report.pageErrors.length === 0, JSON.stringify(report.pageErrors));
    assert('GLOBAL_EXT', 'zero_console_errors', report.consoleErrors.length === 0, JSON.stringify(report.consoleErrors));
    assert('GLOBAL_EXT', 'zero_http_failures', report.httpFailures.length === 0, JSON.stringify(report.httpFailures));
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (viteProc) viteProc.kill('SIGTERM');
    report.finishedAt = new Date().toISOString();
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'extended_report.json'), JSON.stringify(report, null, 2), 'utf8');
    fs.writeFileSync(path.join(outDir, 'components_manifest.json'), JSON.stringify(componentsManifest, null, 2), 'utf8');
  }

  const failed = report.assertions.filter((a) => !a.ok);
  console.log(`\n=== Extended QA Summary: ${report.assertions.length - failed.length}/${report.assertions.length} passed ===`);
  if (failed.length) {
    console.log('Failed:', failed.map((f) => `[${f.suite}] ${f.name} (${f.detail})`).join('; '));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
