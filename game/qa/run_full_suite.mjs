import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GAME_DIR = path.resolve(__dirname, '..');
const PORT = 4174;
const PREVIEW_URL = `http://127.0.0.1:${PORT}/?qa=1`;

function parseArgs() {
  const args = process.argv.slice(2);
  return {
    strict: args.includes('--strict'),
    skipBuild: args.includes('--skip-build')
  };
}

function runSync(cmd, args, label, envExtra = {}) {
  console.log(`\n>>> [${label}] ${cmd} ${args.join(' ')}`);
  const res = spawnSync(cmd, args, {
    cwd: GAME_DIR,
    stdio: 'inherit',
    env: { ...process.env, ...envExtra }
  });
  return res.status === 0;
}

async function waitForServer(url, timeoutMs = 25000) {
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
  throw new Error(`Preview server failed to respond at ${url}`);
}

function readJsonSafe(p, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return fallback;
  }
}

function buildGateSummary(reports) {
  const { staticRep, assetRep, dspRep, ecoRep, designRep, playRep, extRep, visRep } = reports;

  const playFailed = (playRep?.assertions || []).filter((a) => !a.ok);
  const extBySuite = {};
  for (const a of extRep?.assertions || []) {
    if (!extBySuite[a.suite]) extBySuite[a.suite] = { total: 0, failed: [] };
    extBySuite[a.suite].total += 1;
    if (!a.ok) extBySuite[a.suite].failed.push(`${a.name} (${a.detail})`);
  }

  const suiteGate = (key) => {
    const s = extBySuite[key];
    if (!s) return { status: 'FAIL', detail: 'Suite did not run' };
    if (s.failed.length > 0) return { status: 'FAIL', detail: s.failed.join('; ') };
    return { status: 'PASS', detail: `${s.total}/${s.total} passed` };
  };

  const f2p = ecoRep?.personas?.f2p_casual;
  const ad = ecoRep?.personas?.ad_engaged;

  const gates = [
    {
      id: 'M01_DesignSystem_Static',
      status: staticRep?.module1_designSystem?.status || 'FAIL',
      detail: `unusedUI=${staticRep?.module1_designSystem?.unusedUiAssets?.length ?? '?'}, bareBtn=${staticRep?.module1_designSystem?.bareGraphicsButtons?.length ?? '?'}, emojis=${staticRep?.module1_designSystem?.leakedEmojis?.length ?? '?'}, fontIssues=${staticRep?.module1_designSystem?.fontStackIssues?.length ?? '?'}`
    },
    {
      id: 'M02_Audio_Runtime_Probe',
      ...suiteGate('E1_Audio')
    },
    {
      id: 'M03_Motion_CrossTick_Press',
      ...suiteGate('E2_Motion')
    },
    {
      id: 'M04_NegativeUX_HitArea44px',
      status:
        (extBySuite.E3_NegativeUX?.failed.length || 0) + (extBySuite.E3_HitArea?.failed.length || 0) > 0
          ? 'FAIL'
          : 'PASS',
      detail: `NegUX fail=${extBySuite.E3_NegativeUX?.failed.length ?? '?'}, Undersized>=44px=${extRep?.suites?.E3_undersizedTargets?.length ?? '?'}`
    },
    {
      id: 'M05_SafeArea_And_Resize',
      ...suiteGate('E4_SafeArea')
    },
    {
      id: 'M06_ContactSheet_GoldenDiff',
      status: visRep ? (visRep.goldenRegression?.significantChanges > 0 ? 'WARN' : 'PASS') : 'FAIL',
      detail: visRep
        ? `manifest=${visRep.manifestItemsCount}, golden=${visRep.goldenRegression?.mode}(sigDiffs=${visRep.goldenRegression?.significantChanges ?? 0})`
        : 'Missing visual_report.json'
    },
    {
      id: 'M07_AssetHygiene_ScreenColor',
      status:
        assetRep?.status === 'FAIL'
          ? 'FAIL'
          : assetRep?.status === 'WARN' || visRep?.screenAnomaliesCount > 0
            ? 'WARN'
            : 'PASS',
      detail: `assets=${assetRep?.totalImages ?? '?'} (fail=${assetRep?.failureCount ?? '?'}, warn=${assetRep?.warningCount ?? '?'}), screenAnomalies=${visRep?.screenAnomaliesCount ?? '?'}`
    },
    {
      id: 'M08_Audio_DSP_Waveform',
      status: dspRep?.status || 'FAIL',
      detail: `wavs=${dspRep?.totalWavs ?? '?'}, fail=${dspRep?.failures?.length ?? '?'}, warn=${dspRep?.warnings?.length ?? '?'}, similar=${dspRep?.similarSfxPairs?.length ?? '?'}`
    },
    {
      id: 'M09_RealGameState_Economy_3Persona',
      status: ecoRep?.status || 'FAIL',
      detail: ecoRep
        ? `runs=${ecoRep.numRuns}, softlocks=${ecoRep.softlockCount}, f2pD1Orders=${f2p?.d1Session1?.medianOrders ?? '?'}, adChoke=${ad?.boardHealth?.boardChokeRatePct ?? '?'}%, alerts=${ecoRep.designAlerts?.length ?? '?'}`
        : 'Missing economy_sim.json'
    },
    {
      id: 'M10_ChaosMonkey_Stress',
      ...suiteGate('E5_Chaos')
    },
    {
      id: 'M11_Data_Narrative_Graph',
      status: staticRep?.module11_dataAndNarrative?.status || 'FAIL',
      detail: `missingAssets=${staticRep?.module11_dataAndNarrative?.missingAssets?.length ?? '?'}, unmappedFx=${staticRep?.module11_dataAndNarrative?.unmappedFx?.length ?? '?'}, placeholders=${staticRep?.module11_dataAndNarrative?.placeholderTexts?.length ?? '?'}`
    },
    {
      id: 'M12_Persistence_ClockMock',
      ...suiteGate('E6_SaveAndTime')
    },
    {
      id: 'M13_Memory_Tween_Soak',
      ...suiteGate('E7_MemorySoak')
    },
    {
      id: 'M14_Platform_Douyin_Devices',
      status:
        staticRep?.module14_platformAndSpec?.status === 'FAIL' || (extBySuite.E8_DeviceAndPlatform?.failed.length || 0) > 0
          ? 'FAIL'
          : staticRep?.module14_platformAndSpec?.status || 'PASS',
      detail: `distTotalMB=${staticRep?.module14_platformAndSpec?.distAudit?.totalDistMB ?? '?'}, mainMB=${staticRep?.module14_platformAndSpec?.distAudit?.mainPackageMB ?? '?'}, runtimeFail=${extBySuite.E8_DeviceAndPlatform?.failed.length ?? '?'}`
    },
    {
      id: 'M15_CorePlaytest_35Assertions',
      status: playFailed.length > 0 ? 'FAIL' : 'PASS',
      detail: playRep
        ? `${playRep.assertions.length - playFailed.length}/${playRep.assertions.length} passed, http404=${playRep.httpFailures?.length ?? '?'}, pageErr=${playRep.pageErrors?.length ?? '?'}`
        : 'Missing report.json'
    },
    {
      id: 'M16_NarrativeEmotion_Flywheel',
      status: designRep?.status || 'FAIL',
      detail: designRep
        ? `emotionMismatch=${designRep.emotionAndPortraits?.emotionMismatches?.length ?? '?'}, deadBossMoods=${designRep.emotionAndPortraits?.deadBossMoods?.length ?? '?'}, portraitGaps=${designRep.emotionAndPortraits?.portraitMappingGaps?.length ?? '?'}, isolatedSys=${designRep.systemFlywheel?.isolatedSystems?.length ?? '?'}`
        : 'Missing design_narrative_audit.json'
    },
    {
      id: 'M17_Benchmark_Visual_Critique',
      status: visRep ? visRep.status : 'FAIL',
      detail: visRep
        ? `benchmarks=${visRep.benchmarkComparisons?.length ?? 0}, stagnantMotion=${visRep.motionStrips?.stagnantCount ?? 0}, heuristicAlerts=${visRep.benchmarkHeuristics?.alerts?.length ?? 0}`
        : 'Missing visual_report.json'
    }
  ];

  return gates;
}

function buildExecutiveSummaryCn(runDir, gates, reports) {
  const { staticRep, assetRep, dspRep, ecoRep, designRep, playRep, extRep, visRep } = reports;
  const passGates = gates.filter((g) => g.status === 'PASS');
  const warnGates = gates.filter((g) => g.status === 'WARN');
  const failGates = gates.filter((g) => g.status === 'FAIL');

  const lines = [
    `## 0. 本轮跑测结论一图流（看这里就够了）`,
    ``,
    `> **总览**：共 ${gates.length} 项质检门禁 —— **✅ ${passGates.length} 项通过** ｜ **⚠️ ${warnGates.length} 项警告** ｜ **❌ ${failGates.length} 项阻塞失败**`,
    ``
  ];

  // 1. 哪些通过了
  lines.push(`### ✅ 1. 本轮已通过的部分`);
  const engFailCount = gates
    .filter((g) => !['M09_RealGameState_Economy_3Persona', 'M16_NarrativeEmotion_Flywheel', 'M17_Benchmark_Visual_Critique'].includes(g.id))
    .filter((g) => g.status === 'FAIL').length;
  lines.push(
    engFailCount === 0
      ? `- **工程与稳定性底线全过**：核心玩法跑测（${playRep?.assertions?.length ?? '?'}/${playRep?.assertions?.length ?? '?'}）、扩展抗压/安全区/音频/抖音广告 3 态（${extRep?.assertions?.length ?? '?'}/${extRep?.assertions?.length ?? '?'}）、静态设计系统（M01）、资产规范（${assetRep?.totalImages ?? '?'}张）、音频DSP（${dspRep?.totalWavs ?? '?'}条）全部通过，0 崩溃 / 0 死图 / 0 卡死。`
      : `- 通过门禁：${passGates.map((g) => `\`${g.id}\``).join('、') || '无'}`
  );
  if (ecoRep?.status === 'PASS') {
    const f2p = ecoRep.personas?.f2p_casual;
    lines.push(
      `- **真实经济与首日节奏健康**：零氪玩家首管 100 体力可交 ${f2p?.d1Session1?.medianOrders ?? '?'} 单，订单金币占比 ${f2p?.economyBalance?.cashSourceShare?.ordersPct ?? '?'}%，0 软锁 / 0 死单。`
    );
  }
  if (designRep?.status === 'PASS') {
    lines.push(`- **短剧叙事与系统飞轮闭环**：0 情绪穿帮台词、0 主角表情断链、选项与高定穿搭均真实作用于玩法收益。`);
  }
  if (visRep?.status === 'PASS') {
    lines.push(`- **视觉对标与动效规范达标**：5 张概念图对比、4 帧动效序列与多组件接触表无异常警告。`);
  }
  lines.push('');

  // 2. 哪里被卡住了
  const blockers = [...failGates, ...warnGates];
  lines.push(`### 🚧 2. 当前被卡住的地方（需重点关注）`);
  if (blockers.length === 0) {
    lines.push(`- 🎉 本轮无任何阻塞项或警告项，全部 17 项门禁均已通过！`);
  } else {
    for (const g of blockers) {
      const icon = g.status === 'FAIL' ? '❌ [阻塞]' : '⚠️ [体验警告]';
      if (g.id === 'M09_RealGameState_Economy_3Persona') {
        const alertTxt = (ecoRep?.designAlerts || []).map((a) => `${a.code}: ${a.detail}`).join('；') || g.detail;
        lines.push(`- ${icon} **真实经济数值与棋盘节奏（M09）**：${alertTxt}`);
      } else if (g.id === 'M16_NarrativeEmotion_Flywheel') {
        const ep = designRep?.emotionAndPortraits || {};
        lines.push(
          `- ${icon} **短剧图文情绪与系统飞轮（M16）**：情绪穿帮 ${ep.emotionMismatches?.length ?? 0} 处、主角表情未映射 ${ep.deadBossMoods?.length ?? 0} 处、立绘差分缺口 ${ep.portraitMappingGaps?.length ?? 0} 处、孤岛系统 ${designRep?.systemFlywheel?.isolatedSystems?.length ?? 0} 个。`
        );
      } else if (g.id === 'M17_Benchmark_Visual_Critique') {
        const hAlerts = (visRep?.benchmarkHeuristics?.alerts || []).map((a) => a.detail).join('；');
        lines.push(`- ${icon} **美术对标与动效审查（M17）**：${hAlerts || g.detail}`);
      } else {
        lines.push(`- ${icon} **${g.id}**：${g.detail}`);
      }
    }
  }
  lines.push('');

  // 3. 接下来要改什么
  lines.push(`### 🛠️ 3. 接下来具体要改什么（按优先级）`);
  const todos = [];
  if (failGates.length > 0) {
    for (const fg of failGates) {
      if (fg.id === 'M16_NarrativeEmotion_Flywheel') {
        todos.push(`**P0（修叙事穿帮）**：检查 \`src/data/story_chapters.json\` 与 \`src/story/PixiDramaStage.ts\`，补齐情绪不匹配或立绘缺口。`);
      } else if (fg.id === 'M14_Platform_Douyin_Devices') {
        todos.push(`**P0（修小游戏包体/沙箱）**：检查失败的设备或抖音激励广告断言（${fg.detail}）。`);
      } else {
        todos.push(`**P0（修工程阻塞）**：定位并修复 \`${fg.id}\` 失败项（${fg.detail}）。`);
      }
    }
  }
  for (const al of ecoRep?.designAlerts || []) {
    todos.push(`**策划调优（${al.code}）**：调整 \`src/core/GameState.ts\` 订单公式或 \`src/data/branches.json\`/\`story_chapters.json\` 产出占比 — ${al.detail}`);
  }
  for (const ha of visRep?.benchmarkHeuristics?.alerts || []) {
    todos.push(`**美术/交互优化（${ha.code}）**：对照 \`visual/benchmark_comparisons/\` 修改对应场景（${ha.detail}）。`);
  }
  if (todos.length === 0) {
    todos.push(`**可进入人工/真机终审（L4）**：打开 \`visual/benchmark_comparisons/\` 5 张概念图并排对比板、\`visual/drama_emotion_sheet.png\` 与 \`visual/motion_strips.png\` 做肉眼终审，并在真机上完成拖拽手感和 D1 10 分钟试玩。`);
  }
  todos.forEach((t, i) => lines.push(`${i + 1}. ${t}`));
  lines.push('');
  lines.push(`> **快捷入口**：核心报告 [FULL_QA_REPORT.md](file://${runDir}/FULL_QA_REPORT.md) ｜ 概念图对比 \`visual/benchmark_comparisons/\` ｜ 剧情情绪图 [drama_emotion_sheet.png](file://${runDir}/visual/drama_emotion_sheet.png)`);
  lines.push('');
  return lines.join('\n');
}

function writeMarkdownReport(runDir, gates, reports) {
  const { staticRep, assetRep, dspRep, ecoRep, designRep, playRep, extRep, visRep } = reports;
  const passCnt = gates.filter((g) => g.status === 'PASS').length;
  const warnCnt = gates.filter((g) => g.status === 'WARN').length;
  const failCnt = gates.filter((g) => g.status === 'FAIL').length;

  const execSummaryCn = buildExecutiveSummaryCn(runDir, gates, reports);
  fs.writeFileSync(path.join(runDir, 'SUMMARY_CN.md'), execSummaryCn + '\n', 'utf8');

  const lines = [
    `# Full-Spectrum Product Quality & QA Report (v2.0)`,
    ``,
    `- **Run Directory**: \`${runDir}\``,
    `- **Generated At**: ${new Date().toISOString()}`,
    `- **Gate Summary**: **${passCnt} PASS** | **${warnCnt} WARN** | **${failCnt} FAIL** (Total ${gates.length} gates)`,
    ``,
    execSummaryCn,
    `## 1. 17-Module Engineering, Design & Art Gate Matrix`,
    ``,
    `| Gate ID | Status | Key Telemetry & Evidence |`,
    `| :--- | :--- | :--- |`,
    ...gates.map((g) => `| \`${g.id}\` | **${g.status}** | ${g.detail.replace(/\|/g, '\\|')} |`),
    ``,
    `## 2. Concrete Engineering & Hygiene Defects (M01–M15)`,
    ``
  ];

  if (staticRep?.module1_designSystem?.unusedUiAssets?.length) {
    lines.push(`### Unused UI Assets (M01)`);
    staticRep.module1_designSystem.unusedUiAssets.forEach((u) => lines.push(`- \`${u.asset}\`: ${u.note}`));
    lines.push('');
  }
  if (staticRep?.module1_designSystem?.bareGraphicsButtons?.length) {
    lines.push(`### Bare Clickable Graphics Buttons (M01)`);
    staticRep.module1_designSystem.bareGraphicsButtons.forEach((b) => lines.push(`- \`${b.file}:${b.line}\` — \`${b.snippet}\``));
    lines.push('');
  }
  if (staticRep?.module1_designSystem?.leakedEmojis?.length) {
    lines.push(`### Leaked System Emojis in UI Source (M01)`);
    staticRep.module1_designSystem.leakedEmojis.forEach((e) => lines.push(`- \`${e.file}:${e.line}\` — ${e.literal}`));
    lines.push('');
  }
  if (dspRep?.warnings?.length || dspRep?.similarSfxPairs?.length || dspRep?.failures?.length) {
    lines.push(`### Audio DSP Issues (M08)`);
    [...(dspRep.failures || []), ...(dspRep.warnings || [])].forEach((t) =>
      lines.push(`- \`${t.file}\`: ${t.issues.join(', ')} (RMS=${t.rmsDbfs}dBFS, dur=${t.durationSec}s)`)
    );
    (dspRep.similarSfxPairs || []).forEach((p) =>
      lines.push(`- Near-duplicate SFX: \`${p.a}\` <-> \`${p.b}\` (cosine=${p.cosineSimilarity}, durRatio=${p.durRatio})`)
    );
    lines.push('');
  }
  if (assetRep?.warnings?.length || assetRep?.failures?.length) {
    lines.push(`### Asset Physical Hygiene (M07)`);
    [...(assetRep.failures || []), ...(assetRep.warnings || [])].forEach((a) =>
      lines.push(`- \`${a.file}\`: ${a.issues.join(', ')} (${a.width}x${a.height}, ${a.sizeKB}KB)`)
    );
    lines.push('');
  }
  if (extRep?.suites?.E3_undersizedTargets?.length) {
    lines.push(`### Undersized Interactive Hit Targets < 44x44px (M04)`);
    extRep.suites.E3_undersizedTargets.forEach((u) =>
      lines.push(`- [${u.screen}] \`${u.label}\`: ${u.hitW}x${u.hitH}px`)
    );
    lines.push('');
  }
  if (extRep?.suites?.E4_safeViolations?.length) {
    lines.push(`### Safe-Area Violations at top=59 / bottom=34 (M05)`);
    extRep.suites.E4_safeViolations.forEach((v) =>
      lines.push(`- [${v.screen}] \`${v.label}\`: ${JSON.stringify(v.stageBounds)} (${JSON.stringify(v.violation)})`)
    );
    lines.push('');
  }
  if (staticRep?.module14_platformAndSpec?.distAudit?.exceedsDouyin20MBTotal) {
    const d = staticRep.module14_platformAndSpec.distAudit;
    lines.push(`### Douyin Mini-Game Package Budget Alert (M14)`);
    lines.push(`- \`dist/\` total is **${d.totalDistMB} MB** (> 20 MB ceiling); non-audio/scenes main package is **${d.mainPackageMB} MB** (> 4 MB ceiling). Recommend moving \`chars/\` or \`items/\` into subpackages / CDN.`);
    lines.push('');
  }

  const extFails = (extRep?.assertions || []).filter((a) => !a.ok);
  const playFails = (playRep?.assertions || []).filter((a) => !a.ok);
  if (extFails.length || playFails.length) {
    lines.push(`### Failed Runtime Assertions`);
    playFails.forEach((f) => lines.push(`- [Playtest] \`${f.name}\`: ${f.detail}`));
    extFails.forEach((f) => lines.push(`- [${f.suite}] \`${f.name}\`: ${f.detail}`));
    lines.push('');
  }

  // Section 3: Real GameState.ts 3-Persona Economy & D1 Pacing Dashboard
  lines.push(`## 3. Real \`GameState.ts\` 3-Persona Economy & D1 Pacing Dashboard (M09)`);
  lines.push(`- **Engine**: \`${ecoRep?.engine ?? 'N/A'}\` | **Softlocks**: **${ecoRep?.softlockCount ?? '?'} / ${ecoRep?.numRuns ?? '?'}** | **Unfulfillable**: **${ecoRep?.unfulfillableOrderCount ?? '?'}**`);
  lines.push('');
  if (ecoRep?.personas) {
    lines.push(`| Persona | D1 Sess1 Orders | Med Order Cash | Orders Cash Share | Offline Share | Board Choke (<=5 free) | Toxic Orders (>25⚡) | Act 15 (14d) |`);
    lines.push(`| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |`);
    for (const p of Object.values(ecoRep.personas)) {
      lines.push(
        `| \`${p.id}\` | ${p.d1Session1.medianOrders} | ${p.economyBalance.medianOrderCash} | ${p.economyBalance.cashSourceShare.ordersPct}% | ${p.economyBalance.cashSourceShare.offlinePct}% | ${p.boardHealth.boardChokeRatePct}% | ${p.boardHealth.toxicOrderRatePct}% | ${p.storyCompletionRatePct}% |`
      );
    }
    lines.push('');
  }
  if (ecoRep?.designAlerts?.length) {
    lines.push(`### Economy & Pacing Design Alerts`);
    ecoRep.designAlerts.forEach((a) => lines.push(`- **[${a.severity}] \`${a.code}\`**: ${a.detail}`));
    lines.push('');
  }

  // Section 4: Narrative Emotion & System Flywheel Audit (M16)
  lines.push(`## 4. Narrative Emotion & System Flywheel Audit (M16)`);
  if (designRep) {
    const ep = designRep.emotionAndPortraits || {};
    const np = designRep.narrativePacing || {};
    const sf = designRep.systemFlywheel || {};
    lines.push(`- **Avg Line Length**: ${np.avgLineChars} chars | **Cosmetic-Only Choices**: ${np.cosmeticOnlyChoicesPct}% (${np.stateDivergentChoices}/${np.totalChoiceNodes} affect state) | **Weak Opening Hooks**: ${np.weakHookActs?.length ?? 0}`);
    if (ep.emotionMismatches?.length) {
      lines.push(`### Emotion Mismatches (Text/Emote vs Portrait Mood)`);
      ep.emotionMismatches.forEach((m) => lines.push(`- **[${m.severity}] \`${m.loc}\`** (${m.name}, mood=\`${m.mood}\`, emote=\`${m.emote}\`): ${m.reason} — "${m.text}"`));
    }
    if (ep.deadBossMoods?.length) {
      lines.push(`### Unhandled Boss Moods in \`resolvePortraitKey()\``);
      ep.deadBossMoods.forEach((d) => lines.push(`- \`boss.${d.mood}\`: ${d.reason}`));
    }
    if (ep.portraitMappingGaps?.length) {
      lines.push(`### Portrait Expression Coverage Gaps (${ep.portraitMappingGaps.length} unique)`);
      ep.portraitMappingGaps.slice(0, 10).forEach((g) => lines.push(`- \`${g.loc}\`: ${g.issue}`));
    }
    if (sf.isolatedSystems?.length || sf.staffClaimMismatches?.length || sf.unimplementedStaffPerks?.length) {
      lines.push(`### System Flywheel & Perk Gaps`);
      sf.isolatedSystems?.forEach((s) => lines.push(`- **Isolated System (\`${s.system}\`)**: ${s.issue}`));
      sf.staffClaimMismatches?.forEach((c) => lines.push(`- **Staff Text Mismatch (\`${c.id}\`)**: ${c.reason}`));
      sf.unimplementedStaffPerks?.forEach((u) => lines.push(`- **Unimplemented Staff Perk (\`${u.id}\`)**: ${u.effectType}=${u.effectVal}`));
    }
    lines.push('');
  }

  // Section 5: Concept-Art Benchmark & Motion Critique Pack (M17)
  lines.push(`## 5. Concept-Art Benchmark & Motion Critique Pack (M17)`);
  lines.push(`- **Contact Sheets**: \`visual/contact_buttons.png\`, \`visual/contact_close_btns.png\`, \`visual/contact_hud_and_modals.png\``);
  lines.push(`- **Drama Emotion Alignment**: \`visual/drama_emotion_sheet.png\``);
  lines.push(`- **Motion Sequence Strips**: \`visual/motion_strips.png\` (stagnant bursts: ${visRep?.motionStrips?.stagnantCount ?? '?'})`);
  if (visRep?.benchmarkComparisons?.length) {
    lines.push(`- **Live vs Concept Benchmark Boards**: ${visRep.benchmarkComparisons.map((b) => `\`visual/benchmark_comparisons/${b.id}.png\``).join(', ')}`);
  }
  if (visRep?.benchmarkHeuristics?.alerts?.length) {
    lines.push(`### Objective Visual Benchmark Alerts`);
    visRep.benchmarkHeuristics.alerts.forEach((a) => lines.push(`- **[${a.severity}] \`${a.code}\`**: ${a.detail}`));
  }
  if (visRep?.motionStrips?.bursts?.length) {
    lines.push(`### Motion Arc Mid-Frame Pixel Deltas (140ms)`);
    visRep.motionStrips.bursts.forEach((b) => lines.push(`- \`${b.burst}\` (${b.title}): 140ms Δ=${b.midFrameDeltaPct}%${b.stagnant ? ' **[STAGNANT]**' : ''}`));
  }
  lines.push(`- **Soak Telemetry** (${extRep?.suites?.E7_soak?.rendererNote ?? 'headless'}): ${JSON.stringify(extRep?.suites?.E7_soak ?? {})}`);
  lines.push('');

  // Section 6: L4 Real-Device / Human Sign-Off Checklist
  lines.push(`## 6. L4 Real-Device Sign-Off Checklist (Cannot Be Automated in Headless)`);
  lines.push(`- [ ] **Thumb Drag Friction & Merge Snap Feel** on real iOS/Android touchscreens (60fps tactile responsiveness)`);
  lines.push(`- [ ] **Real-Device GPU Frame Pacing & Thermal Stability** (Headless SwiftShader p50/p95 frame times are software-rendered and not valid FPS)`);
  lines.push(`- [ ] **Audio Mix Balance & Merge Combo Satisfaction** on phone speakers / earbuds in real play`);
  lines.push(`- [ ] **D1 Retention & Ad Motivation Playtest** with fresh target players (first 10 minutes unguided session)`);
  lines.push('');

  fs.writeFileSync(path.join(runDir, 'FULL_QA_REPORT.md'), lines.join('\n'), 'utf8');
}

function writeReviewPackets(runDir, reports) {
  const packetDir = path.join(runDir, 'review_packets');
  fs.mkdirSync(packetDir, { recursive: true });
  const { staticRep, assetRep, dspRep, ecoRep, designRep, playRep, extRep, visRep } = reports;

  fs.writeFileSync(
    path.join(packetDir, 'art_director.json'),
    JSON.stringify(
      {
        role: 'Art Director (v2.0 Anti-Sycophancy)',
        mandatoryImages: [
          ...(visRep?.benchmarkComparisons || []).map((b) => `visual/benchmark_comparisons/${b.id}.png`),
          'visual/drama_emotion_sheet.png',
          'visual/contact_buttons.png',
          'visual/contact_close_btns.png',
          'visual/contact_hud_and_modals.png'
        ],
        benchmarkHeuristics: visRep?.benchmarkHeuristics,
        module1_designSystem: staticRep?.module1_designSystem,
        assetAuditSummary: {
          status: assetRep?.status,
          totalImages: assetRep?.totalImages,
          totalSizeMB: assetRep?.totalSizeMB,
          failures: assetRep?.failures,
          warnings: assetRep?.warnings
        },
        visualReport: visRep,
        graphicsOnlyRuntimeButtons: extRep?.suites?.E3_graphicsOnlyBtns
      },
      null,
      2
    )
  );

  fs.writeFileSync(
    path.join(packetDir, 'motion_ux_director.json'),
    JSON.stringify(
      {
        role: 'Motion & Game-Feel Director (v2.0)',
        mandatoryImages: ['visual/motion_strips.png'],
        motionStrips: visRep?.motionStrips,
        assertions: (extRep?.assertions || []).filter((a) =>
          ['E2_Motion', 'E3_NegativeUX', 'E3_HitArea', 'E4_SafeArea', 'E5_Chaos'].includes(a.suite)
        ),
        undersizedTargets: extRep?.suites?.E3_undersizedTargets,
        safeViolations: extRep?.suites?.E4_safeViolations,
        l4RealDeviceChecklistRequired: ['thumb_drag_snap_feel', 'real_gpu_60fps_frame_pacing']
      },
      null,
      2
    )
  );

  fs.writeFileSync(
    path.join(packetDir, 'economy_design_director.json'),
    JSON.stringify(
      {
        role: 'System & Economy Designer (v2.0)',
        economySim: ecoRep,
        systemFlywheel: designRep?.systemFlywheel,
        narrativePacing: designRep?.narrativePacing,
        dataAndNarrative: staticRep?.module11_dataAndNarrative,
        platformCompliance: staticRep?.module14_platformAndSpec,
        playtestSummary: {
          totalAssertions: playRep?.assertions?.length,
          failedAssertions: (playRep?.assertions || []).filter((a) => !a.ok),
          httpFailures: playRep?.httpFailures,
          pageErrors: playRep?.pageErrors
        },
        resilienceAndSoakAssertions: (extRep?.assertions || []).filter((a) =>
          ['E6_SaveAndTime', 'E7_MemorySoak', 'E8_DeviceAndPlatform'].includes(a.suite)
        ),
        soakMetrics: extRep?.suites?.E7_soak
      },
      null,
      2
    )
  );

  fs.writeFileSync(
    path.join(packetDir, 'narrative_audio_director.json'),
    JSON.stringify(
      {
        role: 'Narrative & Audio Director (v2.0)',
        mandatoryImages: ['visual/drama_emotion_sheet.png'],
        emotionAndPortraits: designRep?.emotionAndPortraits,
        narrativePacing: designRep?.narrativePacing,
        audioRuntimeAssertions: (extRep?.assertions || []).filter(
          (a) => a.suite === 'E1_Audio' || a.name === 'audio_concurrent_voices_bounded'
        ),
        docs06Coverage: {
          specAudioExpectedCount: staticRep?.module14_platformAndSpec?.specAudioExpectedCount,
          audioFilesCount: staticRep?.module14_platformAndSpec?.audioFilesCount,
          specAudioMissing: staticRep?.module14_platformAndSpec?.specAudioMissing,
          uncachedAudioInSw: staticRep?.module14_platformAndSpec?.distAudit?.uncachedAudioInSw
        },
        audioDspSummary: {
          status: dspRep?.status,
          totalWavs: dspRep?.totalWavs,
          bgmCount: dspRep?.bgmCount,
          ambCount: dspRep?.ambCount,
          sfxCount: dspRep?.sfxCount,
          failures: dspRep?.failures,
          warnings: dspRep?.warnings,
          similarSfxPairs: dspRep?.similarSfxPairs
        }
      },
      null,
      2
    )
  );
}

async function main() {
  const { strict, skipBuild } = parseArgs();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const runDir = path.join(GAME_DIR, 'qa', 'runs', `full-${stamp}`);
  fs.mkdirSync(runDir, { recursive: true });

  if (!skipBuild) {
    const built = runSync('npm', ['run', 'build'], 'M00_Build');
    if (!built) process.exit(1);
  }

  const staticPath = path.join(runDir, 'static_audit.json');
  const assetPath = path.join(runDir, 'asset_audit.json');
  const dspPath = path.join(runDir, 'audio_dsp_audit.json');
  const ecoPath = path.join(runDir, 'economy_sim.json');
  const designPath = path.join(runDir, 'design_narrative_audit.json');
  const playDir = path.join(runDir, 'playtest');
  const extDir = path.join(runDir, 'extended');
  const visDir = path.join(runDir, 'visual');

  runSync('node', ['qa/static_audit.mjs', `--out=${staticPath}`], 'M01_M11_M14_Static');
  runSync('python3', ['qa/visual_and_asset_audit.py', `--out=${assetPath}`], 'M07_AssetHygiene');
  runSync('python3', ['qa/audio_dsp_audit.py', `--out=${dspPath}`], 'M08_AudioDSP');
  runSync('node', ['qa/economy_sim.mjs', `--out=${ecoPath}`], 'M09_RealGameState_Economy');
  runSync('node', ['qa/design_and_narrative_audit.mjs', `--out=${designPath}`], 'M16_DesignAndNarrative');

  // Shared preview server for runtime suites
  console.log(`\n>>> [Runtime Server] Starting vite preview on ${PREVIEW_URL}`);
  const previewProc = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
    cwd: GAME_DIR,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    await waitForServer(PREVIEW_URL);
    runSync('node', ['qa/run_playtest.mjs', `--out-dir=${playDir}`], 'M15_CorePlaytest', {
      QA_BASE_URL: PREVIEW_URL
    });
    runSync('node', ['qa/run_extended_qa.mjs', `--out-dir=${extDir}`], 'M02_to_M14_ExtendedRuntime', {
      QA_BASE_URL: PREVIEW_URL
    });
  } finally {
    previewProc.kill('SIGTERM');
  }

  runSync(
    'python3',
    [
      'qa/visual_contact_sheet.py',
      `--manifest=${path.join(extDir, 'components_manifest.json')}`,
      '--shots-dirs',
      path.join(extDir, 'ext_screenshots'),
      path.join(playDir, 'screenshots'),
      `--playtest-report=${path.join(playDir, 'report.json')}`,
      `--out-dir=${visDir}`
    ],
    'M06_M17_BenchmarkVisualPack'
  );

  const reports = {
    staticRep: readJsonSafe(staticPath),
    assetRep: readJsonSafe(assetPath),
    dspRep: readJsonSafe(dspPath),
    ecoRep: readJsonSafe(ecoPath),
    designRep: readJsonSafe(designPath),
    playRep: readJsonSafe(path.join(playDir, 'report.json')),
    extRep: readJsonSafe(path.join(extDir, 'extended_report.json')),
    visRep: readJsonSafe(path.join(visDir, 'visual_report.json'))
  };

  const gates = buildGateSummary(reports);
  fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify({ runDir, gates }, null, 2), 'utf8');
  writeMarkdownReport(runDir, gates, reports);
  writeReviewPackets(runDir, reports);

  // Update qa/runs/latest symlink for convenience
  const latestLink = path.join(GAME_DIR, 'qa', 'runs', 'latest');
  try {
    if (fs.existsSync(latestLink) || fs.lstatSync(latestLink)) fs.rmSync(latestLink, { recursive: true, force: true });
  } catch {
    // ignore
  }
  try {
    fs.symlinkSync(runDir, latestLink);
  } catch {
    // ignore
  }

  console.log('\n==================================================');
  console.log(`FULL QA & PRODUCT ELEVATION SUITE COMPLETE -> ${path.join(runDir, 'FULL_QA_REPORT.md')}`);
  console.log('==================================================');
  gates.forEach((g) => console.log(`[${g.status.padEnd(4)}] ${g.id}: ${g.detail}`));
  console.log('\n' + fs.readFileSync(path.join(runDir, 'SUMMARY_CN.md'), 'utf8'));

  if (strict && gates.some((g) => g.status === 'FAIL')) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
