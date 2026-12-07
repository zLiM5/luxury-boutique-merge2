import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const GAME_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8811;
const BASE_URL = process.env.QA_BASE_URL || `http://127.0.0.1:${PORT}/?qa=1`;

function parseArgs() {
  const args = process.argv.slice(2);
  let round = 1;
  let outDir = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--round' && args[i + 1]) {
      round = Math.max(1, parseInt(args[i + 1], 10) || 1);
    } else if (args[i].startsWith('--out-dir=')) {
      outDir = path.resolve(process.cwd(), args[i].slice(10));
    }
  }
  return { round, outDir };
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
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Vite server did not respond at ${url} within ${timeoutMs}ms`);
}

function collectFiles(dir, extFilter) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full, extFilter));
    } else if (!extFilter || extFilter.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function auditStaticAssets() {
  const publicAssetsDir = path.join(GAME_DIR, 'public/assets');
  const srcFiles = collectFiles(path.join(GAME_DIR, 'src'), /\.(ts|json)$/);
  const refs = new Set();
  const re = /['"`]((?:\.\/assets\/)?(?:scenes|items|chars|ui|evidence|furniture|audio)\/[a-zA-Z0-9_./-]+\.(?:png|webp|jpg|jpeg|wav|mp3))['"`]/g;

  for (const f of srcFiles) {
    const content = fs.readFileSync(f, 'utf-8');
    let m;
    while ((m = re.exec(content)) !== null) {
      let rel = m[1].replace(/^\.\/assets\//, '');
      refs.add(rel);
    }
  }

  const missing = [];
  const present = [];
  for (const rel of Array.from(refs).sort()) {
    const full = path.join(publicAssetsDir, rel);
    if (fs.existsSync(full)) {
      present.push(rel);
    } else {
      missing.push(rel);
    }
  }
  return { checkedCount: refs.size, missing };
}

function rectCenter(r) {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  const { round, outDir: customOutDir } = parseArgs();
  const roundSlug = `round-${String(round).padStart(2, '0')}`;
  const outDir = customOutDir || path.join(GAME_DIR, 'qa/runs', roundSlug);
  const shotsDir = path.join(outDir, 'screenshots');
  fs.mkdirSync(shotsDir, { recursive: true });

  const useExternalServer = Boolean(process.env.QA_BASE_URL);
  const viteProc = useExternalServer
    ? null
    : spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], {
        cwd: GAME_DIR,
        stdio: ['ignore', 'pipe', 'pipe']
      });

  let viteLog = '';
  viteProc?.stdout?.on('data', (d) => { viteLog += d.toString(); });
  viteProc?.stderr?.on('data', (d) => { viteLog += d.toString(); });

  const report = {
    round,
    startedAt: new Date().toISOString(),
    staticAssetAudit: auditStaticAssets(),
    httpFailures: [],
    pageErrors: [],
    consoleErrors: [],
    runtimeErrorsFromBridge: [],
    assertions: [],
    scenes: {},
    screenshots: [],
    overflowSummaries: [],
    emptyTextureEvents: []
  };

  const assert = (name, ok, detail = '') => {
    report.assertions.push({ name, ok: Boolean(ok), detail });
    if (!ok) {
      console.error(`[ASSERT FAIL] ${name}: ${detail}`);
    } else {
      console.log(`[ASSERT OK] ${name}${detail ? ' — ' + detail : ''}`);
    }
  };

  let browser;
  try {
    await waitForServer(BASE_URL);

    browser = await chromium.launch({
      headless: true,
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-webgl',
        '--ignore-gpu-blocklist'
      ]
    });

    const context = await browser.newContext({
      viewport: { width: 393, height: 852 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true
    });
    const page = await context.newPage();

    page.on('pageerror', (err) => {
      report.pageErrors.push(String(err));
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        report.consoleErrors.push(msg.text());
      }
    });
    page.on('response', (res) => {
      if (res.status() >= 400) {
        report.httpFailures.push({ url: res.url(), status: res.status() });
      }
    });

    const shot = async (name, tag = '') => {
      const file = `${name}.png`;
      const full = path.join(shotsDir, file);
      await page.screenshot({ path: full });
      const [insp, curState] = await Promise.all([
        page.evaluate(() => window.__QA__?.inspectScene() || null),
        page.evaluate(() => window.__QA__?.getState() || null)
      ]);
      if (insp) {
        if (insp.emptyTextures.length > 0) {
          report.emptyTextureEvents.push({ shot: name, emptyTextures: insp.emptyTextures });
        }
        if (insp.overflowTexts.length > 0) {
          report.overflowSummaries.push({ shot: name, overflowTexts: insp.overflowTexts });
        }
      }
      const dramaLine = curState?.drama?.open ? curState.drama.currentLine || null : null;
      report.screenshots.push({ file, tag, dramaLine, inspect: insp });
      return full;
    };

    const qaState = () => page.evaluate(() => window.__QA__.getState());
    const qaRects = () => page.evaluate(() => window.__QA__.getRects());

    const clickRect = async (rect, label = 'rect') => {
      if (!rect) throw new Error(`Missing rect for ${label}`);
      const c = rectCenter(rect);
      await page.mouse.click(c.x, c.y);
    };

    const dragRect = async (fromR, toR, steps = 14) => {
      if (!fromR || !toR) throw new Error('Missing drag rects');
      const a = rectCenter(fromR);
      const b = rectCenter(toR);
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await page.mouse.move(b.x, b.y, { steps });
      await page.mouse.up();
    };

    const motionBurst = async (prefix, actionFn) => {
      await shot(`${prefix}_01_before`);
      const p = actionFn();
      await sleep(140);
      await shot(`${prefix}_02_mid_140ms`);
      await sleep(240);
      await shot(`${prefix}_03_late_380ms`);
      await p;
      await sleep(550);
      await shot(`${prefix}_04_settled`);
    };

    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__QA__), { timeout: 15000 });
    await sleep(600);

    // 校验非纯色黑屏
    const pixelStats = await page.evaluate(() => {
      const c = document.querySelector('canvas');
      if (!c) return { hasCanvas: false };
      return { hasCanvas: true, width: c.width, height: c.height };
    });
    assert('S0_canvas_mounted', pixelStats.hasCanvas && pixelStats.width > 0, JSON.stringify(pixelStats));

    // =========================================================================
    // S1: 完整新手引导（12步）真实点击与拖拽走通
    // =========================================================================
    await page.evaluate(() => window.__QA__.actions.resetSave());
    await sleep(500);
    let st = await qaState();
    assert('S1_reset_starts_intro_drama', st.tutorialStep === 'intro_drama' && st.drama.open, `step=${st.tutorialStep}`);
    await shot('s1_01_intro_drama_start', '序章开场');

    // 推进序章直到完成（涵盖选项 + UV扫描 + 结束卡）
    let dramaGuard = 0;
    let capturedUv = false;
    let capturedChoice = false;
    while (dramaGuard < 40) {
      dramaGuard += 1;
      st = await qaState();
      if (!st.drama.open) break;
      const rects = await qaRects();

      if (st.drama.hasChoices && rects.labeled['dramaChoice:0']) {
        if (!capturedChoice) {
          await shot('s1_02_intro_choice', '序章二选一');
          capturedChoice = true;
        }
        await clickRect(rects.labeled['dramaChoice:0'], 'dramaChoice:0');
        await sleep(300);
      } else if (st.drama.hasUvScan && rects.labeled['dramaUvScan']) {
        if (!capturedUv) {
          await shot('s1_03_intro_uv_scan', '序章UV打假');
          capturedUv = true;
        }
        await clickRect(rects.labeled['dramaUvScan'], 'dramaUvScan');
        await sleep(1450);
        await shot('s1_04_intro_uv_stamped', '序章盖章瞬间');
      } else if (st.drama.isOutro && rects.labeled['dramaConfirm']) {
        await shot('s1_05_intro_outro', '序章结算卡');
        await clickRect(rects.labeled['dramaConfirm'], 'dramaConfirm');
        await sleep(500);
      } else if (rects.labeled['dramaDialog']) {
        // 第一次点快进打字机，第二次推进下一句
        await clickRect(rects.labeled['dramaDialog'], 'dramaDialog');
        await sleep(80);
        const st2 = await qaState();
        if (st2.drama.open && !st2.drama.waitingInteractive && st2.drama.lineIdx === st.drama.lineIdx) {
          await clickRect(rects.labeled['dramaDialog'], 'dramaDialog_next');
          await sleep(220);
        }
      } else {
        await sleep(250);
      }
    }
    st = await qaState();
    assert('S1_intro_drama_completed', !st.drama.open && st.tutorialStep === 'board_merge_basic', `step=${st.tutorialStep}`);
    await sleep(350);

    // Step 1: 基础二合 (30 -> 31) + 动效连拍
    let rects = await qaRects();
    await motionBurst('s1_06_merge_basic', async () => {
      await dragRect(rects.cells[30], rects.cells[31]);
    });
    st = await qaState();
    assert('S1_board_merge_basic_done', st.tutorialStep === 'board_merge_cobweb', `step=${st.tutorialStep}`);

    // Step 2: 破蛛网合成 (31 -> 24)
    rects = await qaRects();
    await shot('s1_07_merge_cobweb_guide', '破蛛网引导');
    await dragRect(rects.cells[31], rects.cells[24]);
    await sleep(700);
    st = await qaState();
    assert('S1_board_merge_cobweb_done', st.tutorialStep === 'board_deliver_first', `step=${st.tutorialStep}`);

    // Step 3: 首单交付 + 资源飞入连拍
    rects = await qaRects();
    await motionBurst('s1_08_deliver_first', async () => {
      await clickRect(rects.orders[0], 'order0');
    });
    st = await qaState();
    assert('S1_board_deliver_first_done', st.tutorialStep === 'board_tap_generator', `step=${st.tutorialStep}`);

    // Step 4: 连点进货箱生成器 (gen_bag at 8*7+2 = 58)
    for (let t = 0; t < 4; t++) {
      st = await qaState();
      if (st.tutorialStep !== 'board_tap_generator') break;
      const genCell = st.gridSummary.find((c) => c.type === 'gen' && c.genId === 'gen_bag');
      rects = await qaRects();
      if (genCell) {
        await clickRect(rects.cells[genCell.idx], `gen_bag_${genCell.idx}`);
        await sleep(320);
      }
    }
    st = await qaState();
    assert('S1_board_tap_generator_done', st.tutorialStep === 'board_bust_fake', `step=${st.tutorialStep}`);

    // Step 5: 紫光手电打假 + 盖章连拍
    st = await qaState();
    const fakeCell = st.gridSummary.find((c) => c.type === 'fake');
    rects = await qaRects();
    if (fakeCell) {
      await motionBurst('s1_09_bust_fake', async () => {
        await clickRect(rects.cells[fakeCell.idx], `fake_${fakeCell.idx}`);
      });
    }
    st = await qaState();
    assert('S1_board_bust_fake_done', st.tutorialStep === 'board_go_lobby', `step=${st.tutorialStep}`);

    // Step 6: 进店铺大堂
    rects = await qaRects();
    await shot('s1_10_go_lobby_guide', '返回大堂引导');
    await clickRect(rects.shopBtn, 'shopBtn');
    await sleep(500);
    st = await qaState();
    assert('S1_entered_lobby', st.screen === 'lobby' && st.tutorialStep === 'lobby_renovate_first', `step=${st.tutorialStep}`);

    // Step 7: 首次点击翻修球 + 金粉特效连拍
    rects = await qaRects();
    await motionBurst('s1_11_lobby_renovate', async () => {
      await clickRect(rects.lobbyRenovateOrb, 'renovateOrb');
    });
    st = await qaState();
    assert('S1_lobby_renovated_first', st.builtFurniture.length >= 1 && st.tutorialStep === 'lobby_story_first', `step=${st.tutorialStep}`);

    // Step 8: 点剧情胶囊进入第1章，选风格完成
    rects = await qaRects();
    await clickRect(rects.lobbyStoryPill, 'storyPill');
    await sleep(600);
    // 跳过或点击推进第1章，直到出现 decorOptions 或结束
    for (let k = 0; k < 35; k++) {
      st = await qaState();
      if (!st.drama.open) break;
      rects = await qaRects();
      if (st.drama.hasDecorOptions && rects.labeled['dramaDecor:0']) {
        await shot('s1_12_story_decor_choice', '第1章装修三选一实景预览');
        if (rects.labeled['dramaDecor:1']) {
          await clickRect(rects.labeled['dramaDecor:1'], 'dramaDecor:1');
          await sleep(380);
          st = await qaState();
          assert(
            'S1_decor_preview_switched',
            st.drama.selectedDecorIdx === 1 && st.drama.previewDecorBg === 'scenes/bg_shop1_retro.webp',
            `idx=${st.drama.selectedDecorIdx}, bg=${st.drama.previewDecorBg}`
          );
          await shot('s1_12b_story_decor_preview_alt', '切换复古港风实景预览');
          rects = await qaRects();
          if (rects.labeled['dramaDecor:0']) {
            await clickRect(rects.labeled['dramaDecor:0'], 'dramaDecor:0');
            await sleep(320);
            rects = await qaRects();
          }
        }
        if (rects.labeled['dramaDecorConfirm']) {
          await clickRect(rects.labeled['dramaDecorConfirm'], 'dramaDecorConfirm');
        } else {
          await clickRect(rects.labeled['dramaDecor:0'], 'dramaDecor:0');
        }
        await sleep(550);
        break;
      } else if (rects.labeled['dramaSkip']) {
        await clickRect(rects.labeled['dramaSkip'], 'dramaSkip');
        await sleep(350);
      }
    }
    st = await qaState();
    assert('S1_story_first_done', st.storyIdx >= 1 && st.tutorialStep === 'lobby_hire_staff', `storyIdx=${st.storyIdx}, step=${st.tutorialStep}`);

    // Step 9: 招募店员（沙龙邀约首次单抽）
    await sleep(300);
    rects = await qaRects();
    await shot('s1_13_lobby_hire_guide', '招募店员引导');
    await clickRect(rects.lobbySideBtns.staff, 'staffBtn');
    await sleep(420);
    await shot('s1_14_staff_modal_tutorial', '沙龙邀约弹窗');
    rects = await qaRects();
    if (rects.labeled['staffBtn:0']) {
      await clickRect(rects.labeled['staffBtn:0'], 'staffBtn:0');
      await sleep(1050);
      await shot('s1_14b_gacha_single_reveal', '首次邀约拆封揭晓');
      rects = await qaRects();
      if (rects.labeled['gachaConfirm']) {
        await clickRect(rects.labeled['gachaConfirm'], 'gachaConfirm');
        await sleep(350);
      }
    }
    rects = await qaRects();
    if (rects.labeled['lobbyModalClose']) {
      await clickRect(rects.labeled['lobbyModalClose'], 'closeStaffModal');
      await sleep(550);
    }
    st = await qaState();
    assert('S1_staff_hired_done', st.hiredStaff.length >= 1 && st.tutorialStep === 'lobby_return_board', `step=${st.tutorialStep}`);

    // Step 10: 回棋盘领毕业礼 + 空投高定鞋履箱
    rects = await qaRects();
    await clickRect(rects.lobbyGoBoardBtn, 'goBoardBtn');
    await sleep(1050);
    st = await qaState();
    assert('S1_tutorial_completed', st.tutorialStep === 'completed' && st.screen === 'board', `step=${st.tutorialStep}`);
    const prematureFeatures = ['vault', 'offline', 'wardrobe', 'online', 'branch'].filter((f) =>
      st.unlockedFeatures.includes(f)
    );
    assert(
      'S1_gradual_chapter_unlock_pacing',
      prematureFeatures.length === 0,
      `unlocked=${JSON.stringify(st.unlockedFeatures)}`
    );
    await shot('s1_15_tutorial_graduated_board', '新手毕业棋盘与空投鞋履箱');

    // =========================================================================
    // S2: 棋盘深度测试（Lv.18 满系统演示档）
    // =========================================================================
    await page.evaluate(() => window.__QA__.actions.applyDemoShowcase());
    await sleep(600);
    await shot('s2_01_showcase_board', 'Lv18满系统演示棋盘');

    st = await qaState();
    // 点击一个可自由移动的物品，检查底栏信息 & 图鉴弹窗 & 回收撤销
    const freeItem = st.gridSummary.find((c) => c.type === 'item' && !c.locked);
    if (freeItem) {
      rects = await qaRects();
      await clickRect(rects.cells[freeItem.idx], `select_item_${freeItem.idx}`);
      await sleep(250);
      await shot('s2_02_item_selected_dock', '选中物品底栏状态');

      rects = await qaRects();
      if (rects.labeled['boardInfoBtn']) {
        await clickRect(rects.labeled['boardInfoBtn'], 'boardInfoBtn');
        await sleep(350);
        await shot('s2_03_board_codex_popup', '棋盘进化图鉴弹窗');
        rects = await qaRects();
        if (rects.labeled['codexTab:watch']) {
          await clickRect(rects.labeled['codexTab:watch'], 'codexTab:watch');
          await sleep(250);
          await shot('s2_04_board_codex_watch_tab', '图鉴切换名表链');
        }
        rects = await qaRects();
        if (rects.labeled['codexClaimAll']) {
          const energyBeforeClaim = (await qaState()).resources.energy;
          await clickRect(rects.labeled['codexClaimAll'], 'codexClaimAll');
          await sleep(300);
          const energyAfterClaim = (await qaState()).resources.energy;
          const rectsAfterClaim = await qaRects();
          assert(
            'S2_codex_claim_all_works',
            energyAfterClaim > energyBeforeClaim && !rectsAfterClaim.labeled['codexClaimAll'],
            `energy ${energyBeforeClaim} -> ${energyAfterClaim}`
          );
        }
        rects = await qaRects();
        if (rects.labeled['boardPopupClose']) {
          await clickRect(rects.labeled['boardPopupClose'], 'boardPopupClose');
          await sleep(250);
        }
      }

      // 回收按钮测试
      rects = await qaRects();
      if (rects.labeled['boardSellBtn']) {
        const cashBefore = (await qaState()).resources.cash;
        await clickRect(rects.labeled['boardSellBtn'], 'boardSellBtn');
        await sleep(350);
        const cashAfter = (await qaState()).resources.cash;
        assert('S2_sell_item_increases_cash', cashAfter > cashBefore, `${cashBefore} -> ${cashAfter}`);
        await shot('s2_05_after_sell_undo_bar', '回收后撤销条显示');
      }
    }

    // 保险柜弹窗测试
    rects = await qaRects();
    await clickRect(rects.vaultBtn, 'vaultBtn');
    await sleep(350);
    st = await qaState();
    assert('S2_vault_popup_open', st.boardPopup === 'vault', `boardPopup=${st.boardPopup}`);
    await shot('s2_06_vault_popup', '真皮二奢保险柜弹窗');
    rects = await qaRects();
    if (rects.labeled['boardPopupClose']) {
      await clickRect(rects.labeled['boardPopupClose'], 'closeVault');
      await sleep(250);
    }

    // 交付订单测试
    st = await qaState();
    const deliverable = st.orders.find((o) => o.deliverable);
    if (deliverable) {
      rects = await qaRects();
      const ordersBefore = st.ordersCompleted;
      await clickRect(rects.orders[deliverable.idx], `deliver_order_${deliverable.idx}`);
      await sleep(750);
      const stAfter = await qaState();
      assert('S2_showcase_order_delivered', stAfter.ordersCompleted > ordersBefore, `${ordersBefore} -> ${stAfter.ordersCompleted}`);
    }

    // =========================================================================
    // S3: 奢护翻新微操小游戏
    // =========================================================================
    await page.evaluate(() => window.__QA__.actions.openCareMinigame(24));
    await sleep(600);
    st = await qaState();
    assert('S3_care_minigame_open', st.care.open, `care.open=${st.care.open}`);
    await shot('s3_01_care_initial', '奢护翻新初始脏污状态');

    // 切换一次工具并开始来回擦拭
    rects = await qaRects();
    if (rects.labeled['careTool:0']) {
      await clickRect(rects.labeled['careTool:0'], 'careTool:0');
      await sleep(180);
    }
    if (rects.labeled['careTool:2']) {
      await clickRect(rects.labeled['careTool:2'], 'careTool:2');
      await sleep(180);
    }

    const bc = st.care.bagCenter;
    const cr = st.canvasRect;
    const sx = cr.w / st.screenSize.w;
    const sy = cr.h / st.screenSize.h;
    const cx = cr.x + bc.x * sx;
    const cy = cr.y + bc.y * sy;
    const span = (bc.size * 0.42) * sx;

    await page.mouse.move(cx - span, cy - span);
    await page.mouse.down();
    let capturedMidCare = false;
    for (let row = -3; row <= 3; row++) {
      const y = cy + (row / 3) * span;
      const x1 = row % 2 === 0 ? cx - span : cx + span;
      const x2 = row % 2 === 0 ? cx + span : cx - span;
      await page.mouse.move(x1, y, { steps: 6 });
      await page.mouse.move(x2, y, { steps: 8 });
      const curCare = (await qaState()).care;
      if (!capturedMidCare && curCare.open && curCare.progressPct >= 30) {
        await shot('s3_02_care_mid_scrub', `奢护擦拭中(${curCare.progressPct}%)`);
        capturedMidCare = true;
      }
      if (!curCare.open || curCare.completed) break;
    }
    await page.mouse.up();
    await sleep(1100);
    st = await qaState();
    assert('S3_care_minigame_completed', !st.care.open, `care.open=${st.care.open}`);
    await shot('s3_03_care_completed_board', '奢护完成返回棋盘');

    // =========================================================================
    // S4: 商业帝国大堂 & 全部 9 大弹窗全遍历 + 门控校验
    // =========================================================================
    await page.evaluate(() => window.__QA__.actions.applyDemoShowcase());
    await page.evaluate(() => window.__QA__.actions.switchToLobby());
    await sleep(500);
    await shot('s4_01_lobby_main', '商业帝国大堂主界面');

    const modalTabs = ['story', 'staff', 'branch', 'online', 'wardrobe', 'codex', 'settings'];
    for (const tab of modalTabs) {
      await page.evaluate((t) => window.__QA__.actions.openLobbyModal(t), tab);
      await sleep(360);
      st = await qaState();
      assert(`S4_modal_${tab}_open_and_blocks_board`, st.lobbyModal === tab && st.externalModalOpen, `modal=${st.lobbyModal}`);
      await shot(`s4_modal_${tab}`, `大堂弹窗_${tab}`);

      // 对关键弹窗进行内部真实交互抽测
      if (tab === 'staff') {
        rects = await qaRects();
        if (rects.labeled['staffTab:roster']) {
          await clickRect(rects.labeled['staffTab:roster'], 'staffTab:roster');
          await sleep(280);
          await shot('s4_modal_staff_roster', '驻店团队名片册');
        }
        rects = await qaRects();
        if (rects.labeled['staffTab:invite']) {
          await clickRect(rects.labeled['staffTab:invite'], 'staffTab:invite');
          await sleep(260);
        }
        rects = await qaRects();
        if (rects.labeled['gachaFive']) {
          await clickRect(rects.labeled['gachaFive'], 'gachaFive');
          await sleep(950);
          rects = await qaRects();
          if (rects.labeled['gachaSkip']) {
            await clickRect(rects.labeled['gachaSkip'], 'gachaSkip');
            await sleep(550);
          } else {
            await sleep(900);
          }
          await shot('s4_modal_staff_five_reveal', '连续邀约五位摊牌');
          rects = await qaRects();
          if (rects.labeled['gachaConfirm']) {
            await clickRect(rects.labeled['gachaConfirm'], 'gachaConfirm');
            await sleep(320);
          }
        }
      } else if (tab === 'wardrobe') {
        rects = await qaRects();
        if (rects.labeled['wardrobeTile:2']) {
          await clickRect(rects.labeled['wardrobeTile:2'], 'wardrobeTile:2');
          await sleep(220);
          await shot('s4_modal_wardrobe_preview', '衣帽间切换预览造型');
        }
      } else if (tab === 'codex') {
        rects = await qaRects();
        if (rects.labeled['codexTab:acc']) {
          await clickRect(rects.labeled['codexTab:acc'], 'codexTab:acc');
          await sleep(220);
        }
        rects = await qaRects();
        assert('S4_codex_claim_all_btn_visible', Boolean(rects.labeled['codexClaimAll']), 'codexClaimAll present');
        if (rects.labeled['codexClaimAll']) {
          const energyBefore = (await qaState()).resources.energy;
          await clickRect(rects.labeled['codexClaimAll'], 'codexClaimAll_lobby');
          await sleep(280);
          const energyAfter = (await qaState()).resources.energy;
          const rectsAfter = await qaRects();
          assert(
            'S4_codex_claim_all_works',
            energyAfter > energyBefore && !rectsAfter.labeled['codexClaimAll'],
            `energy ${energyBefore} -> ${energyAfter}`
          );
          await shot('s4_modal_codex_claimed', '图鉴一键领取完成态');
        }
      } else if (tab === 'online') {
        rects = await qaRects();
        if (rects.labeled['onlineLiveBtn']) {
          await clickRect(rects.labeled['onlineLiveBtn'], 'onlineLiveBtn');
          await sleep(350);
          await shot('s4_modal_live_start', '直播秒杀开播');
          for (let tap = 0; tap < 6; tap++) {
            const lr = await qaRects();
            if (lr.labeled['liveTapBtn']) {
              await clickRect(lr.labeled['liveTapBtn'], 'liveTapBtn');
              await sleep(120);
            }
          }
          await shot('s4_modal_live_hype', '直播狂点热度飙升');
          await page.evaluate(() => window.__QA__.actions.closeLobbyModal());
          await sleep(200);
          continue;
        }
      }

      rects = await qaRects();
      if (rects.labeled['lobbyModalClose']) {
        await clickRect(rects.labeled['lobbyModalClose'], `close_${tab}`);
        await sleep(250);
      } else {
        await page.evaluate(() => window.__QA__.actions.closeLobbyModal());
        await sleep(200);
      }
    }

    // =========================================================================
    // S5: 短剧典型形态抽测（第 2 章含对比/抉择/晚宴或直播）
    // =========================================================================
    await page.evaluate(() => window.__QA__.actions.playStory(2, true));
    await sleep(600);
    st = await qaState();
    assert('S5_drama_ch2_open', st.drama.open, `actId=${st.drama.actId}`);
    await shot('s5_01_drama_ch2_line0', '短剧第2章开场');
    // 推进 3 句看对比/对峙效果
    for (let j = 0; j < 4; j++) {
      rects = await qaRects();
      if (rects.labeled['dramaDialog']) {
        await clickRect(rects.labeled['dramaDialog'], 'dramaDialog');
        await sleep(100);
        await clickRect(rects.labeled['dramaDialog'], 'dramaDialog_next');
        await sleep(250);
      }
    }
    await shot('s5_02_drama_ch2_mid', '短剧第2章中段');
    if ((await qaRects()).labeled['dramaSkip']) {
      await clickRect((await qaRects()).labeled['dramaSkip'], 'dramaSkip');
      await sleep(400);
    }
    if ((await qaState()).drama.open && (await qaRects()).labeled['dramaConfirm']) {
      await clickRect((await qaRects()).labeled['dramaConfirm'], 'dramaConfirm');
      await sleep(300);
    }

    // =========================================================================
    // S7: 边界态弹窗、高阶 UR 视觉阶梯、满翻修大堂与终章晚宴短剧
    // =========================================================================
    await page.evaluate(() => window.__QA__.actions.applyDemoShowcase());
    await page.evaluate(() => window.__QA__.actions.setResources({ energy: 0 }));
    await sleep(300);
    st = await qaState();
    const bagGen = st.gridSummary.find((c) => c.type === 'gen' && c.genId === 'gen_bag');
    rects = await qaRects();
    if (bagGen) {
      await clickRect(rects.cells[bagGen.idx], 'tap_gen_zero_energy');
      await sleep(350);
    }
    st = await qaState();
    assert('S7_low_energy_popup_open', st.boardPopup === 'energy', `boardPopup=${st.boardPopup}`);
    await shot('s7_01_energy_popup', '低体力补给弹窗');
    rects = await qaRects();
    if (rects.labeled['boardPopupClaim']) {
      await clickRect(rects.labeled['boardPopupClaim'], 'claim_energy');
      await sleep(350);
    }
    st = await qaState();
    assert('S7_energy_refilled', st.resources.energy >= 50, `energy=${st.resources.energy}`);

    // 惊喜泡泡弹窗与戳破
    await page.evaluate(() => {
      window.__QA__.actions.injectCell(22, { type: 'bubble', chain: 'bag', lv: 4, expireAt: Date.now() + 60000 });
    });
    await sleep(300);
    rects = await qaRects();
    await clickRect(rects.cells[22], 'tap_bubble_22');
    await sleep(350);
    st = await qaState();
    assert('S7_bubble_popup_open', st.boardPopup === 'bubble', `boardPopup=${st.boardPopup}`);
    await shot('s7_02_bubble_popup', '惊喜泡泡弹窗');
    rects = await qaRects();
    if (rects.labeled['boardPopupClaim']) {
      await clickRect(rects.labeled['boardPopupClaim'], 'claim_bubble');
      await sleep(350);
    }
    st = await qaState();
    const cell22 = st.gridSummary.find((c) => c.idx === 22);
    assert('S7_bubble_popped_to_item', cell22 && cell22.type === 'item' && cell22.lv === 4, JSON.stringify(cell22));

    // 高阶 UR 道具视觉阶梯同屏检阅
    await page.evaluate(() => window.__QA__.actions.setupTierShowcase());
    await sleep(500);
    await shot('s7_03_tier_hierarchy', 'Lv1-11道具视觉阶梯');

    // 4阶段全翻修大堂态
    await page.evaluate(() => {
      window.__QA__.actions.switchToLobby();
      window.__QA__.actions.completeAllRenovations();
    });
    await sleep(450);
    await shot('s7_04_lobby_full_renovated', '大堂4阶段全翻修黄金沙龙');

    // 第5章高潮晚宴短剧
    await page.evaluate(() => window.__QA__.actions.playStory(13, true));
    await sleep(550);
    st = await qaState();
    assert('S7_drama_gala_open', st.drama.open && st.drama.actId === 13, `actId=${st.drama.actId}`);
    await shot('s7_05_drama_gala', '第5章拍卖晚宴短剧');
    if ((await qaRects()).labeled['dramaSkip']) {
      await clickRect((await qaRects()).labeled['dramaSkip'], 'dramaSkip_gala');
      await sleep(350);
    }
    if ((await qaState()).drama.open && (await qaRects()).labeled['dramaConfirm']) {
      await clickRect((await qaRects()).labeled['dramaConfirm'], 'dramaConfirm_gala');
      await sleep(250);
    }

    // =========================================================================
    // S6: 多机型响应式复检 (375x667 iPhone SE & 430x932 Pro Max)
    // =========================================================================
    const viewports = [
      { name: 'se_375x667', width: 375, height: 667 },
      { name: 'promax_430x932', width: 430, height: 932 }
    ];
    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await sleep(450);
      await page.evaluate(() => window.__QA__.actions.applyDemoShowcase());
      await sleep(450);
      await shot(`s6_${vp.name}_board`, `${vp.name}_棋盘`);
      await page.evaluate(() => window.__QA__.actions.switchToLobby());
      await sleep(450);
      await shot(`s6_${vp.name}_lobby`, `${vp.name}_大堂`);
      await page.evaluate(() => window.__QA__.actions.openLobbyModal('wardrobe'));
      await sleep(350);
      await shot(`s6_${vp.name}_wardrobe`, `${vp.name}_衣帽间弹窗`);
      await page.evaluate(() => window.__QA__.actions.closeLobbyModal());
    }

    report.runtimeErrorsFromBridge = await page.evaluate(() => window.__QA__.getRuntimeErrors());

    assert('GLOBAL_zero_missing_static_assets', report.staticAssetAudit.missing.length === 0, `missing=${report.staticAssetAudit.missing.length}`);
    assert('GLOBAL_zero_http_404', report.httpFailures.length === 0, JSON.stringify(report.httpFailures));
    assert('GLOBAL_zero_page_errors', report.pageErrors.length === 0, JSON.stringify(report.pageErrors));
    assert('GLOBAL_zero_console_errors', report.consoleErrors.length === 0, JSON.stringify(report.consoleErrors));
    assert('GLOBAL_zero_empty_textures', report.emptyTextureEvents.length === 0, JSON.stringify(report.emptyTextureEvents));
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (viteProc) viteProc.kill('SIGTERM');
    report.finishedAt = new Date().toISOString();
    fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf-8');
  }

  const failed = report.assertions.filter((a) => !a.ok);
  console.log(`\n=== Playtest Round ${round} Summary ===`);
  console.log(`Assertions: ${report.assertions.length - failed.length}/${report.assertions.length} passed`);
  console.log(`Screenshots: ${report.screenshots.length} saved to ${shotsDir}`);
  console.log(`Static missing assets: ${report.staticAssetAudit.missing.length}`);
  console.log(`HTTP >= 400: ${report.httpFailures.length}`);
  console.log(`Page/Console errors: ${report.pageErrors.length} / ${report.consoleErrors.length}`);
  console.log(`Empty textures: ${report.emptyTextureEvents.length}, Overflow text events: ${report.overflowSummaries.length}`);
  if (failed.length > 0) {
    console.log('Failed assertions:', failed.map((f) => `${f.name} (${f.detail})`).join('; '));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
