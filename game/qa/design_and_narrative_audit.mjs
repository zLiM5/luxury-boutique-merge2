import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GAME_DIR = path.resolve(__dirname, '..');
const SRC_DIR = path.join(GAME_DIR, 'src');

function parseArgs() {
  const outArg = process.argv.find((a) => a.startsWith('--out='));
  return {
    outPath: outArg
      ? path.resolve(process.cwd(), outArg.slice(6))
      : path.join(__dirname, 'runs', 'latest', 'design_narrative_audit.json')
  };
}

function readJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(SRC_DIR, relPath), 'utf8'));
}

function readText(relPath) {
  return fs.readFileSync(path.join(SRC_DIR, relPath), 'utf8');
}

const DISTRESS_TEXT_RE =
  /扫地出门|霸占|别扛着|哭|委屈|血口喷人|嫉妒|砸|滚|假货|骗|背叛|离婚|出轨|栽赃|羞辱|破产|完蛋|求饶|慌|发抖|死守|欺负|下跪/;
const TRIUMPH_TEXT_RE = /爆火|热搜|恭喜|发财|冠军|拿下|庆祝|破千万|巅峰|全款|翻倍|500 万播放|排到巷子口/;
const NEGATIVE_EMOTES = new Set(['💔', '💢', '😭', '😱', '😡', '🤬', '😰', '🥶']);
const POSITIVE_MOODS = new Set(['excited', 'happy']);
const PANIC_MOODS = new Set(['panic', 'shock']);

function extractCharPortraitMap(dramaCode) {
  const startMatch = dramaCode.match(/const\s+CHAR_PORTRAIT_MAP[^=]*=\s*\{/);
  if (!startMatch) return {};
  const startIdx = startMatch.index + startMatch[0].length - 1;
  let depth = 0;
  let endIdx = -1;
  for (let i = startIdx; i < dramaCode.length; i++) {
    const ch = dramaCode[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        endIdx = i;
        break;
      }
    }
  }
  if (endIdx === -1) return {};
  const block = dramaCode.slice(startIdx, endIdx + 1);
  try {
    // Parse JS object literal safely
    return new Function(`return (${block})`)();
  } catch {
    return {};
  }
}

function extractResolvePortraitFn(dramaCode) {
  const m = dramaCode.match(/function\s+resolvePortraitKey\s*\([^)]*\)\s*:\s*string\s*\{[\s\S]*?\n\}/);
  return m ? m[0] : '';
}

function runEmotionAndPortraitAudit(storyData, dramaCode) {
  const charMap = extractCharPortraitMap(dramaCode);
  const resolveFnBody = extractResolvePortraitFn(dramaCode);

  const emotionMismatches = [];
  const portraitMappingGaps = [];
  const deadBossMoods = [];

  // Check if boss moods in CHAR_PORTRAIT_MAP are actually handled in resolvePortraitKey
  const bossMap = charMap.boss || {};
  for (const moodKey of Object.keys(bossMap)) {
    if (moodKey === 'default') continue;
    if (!resolveFnBody.includes(`'${moodKey}'`) && !resolveFnBody.includes(`"${moodKey}"`)) {
      deadBossMoods.push({
        char: 'boss',
        mood: moodKey,
        mappedAssetInTable: bossMap[moodKey],
        reason: `resolvePortraitKey() never checks mood === '${moodKey}', silently falling back to default outfit portrait`
      });
    }
  }

  const gapSet = new Set();

  const inspectLine = (line, loc, actId) => {
    if (!line || !line.char) return;
    const mood = line.mood || 'default';
    const emote = line.emote || '';
    const text = line.text || '';

    // 16A. Text/Emote vs Mood emotion alignment
    const hasDistressCue = (DISTRESS_TEXT_RE.test(text) && !TRIUMPH_TEXT_RE.test(text)) || NEGATIVE_EMOTES.has(emote);
    const hasTriumphCue = TRIUMPH_TEXT_RE.test(text);

    if (hasDistressCue && POSITIVE_MOODS.has(mood)) {
      emotionMismatches.push({
        severity: 'HIGH',
        actId,
        loc,
        char: line.char,
        name: line.name,
        mood,
        emote,
        text: text.slice(0, 70),
        reason: `Distress/conflict text or emote (${emote || 'text'}) paired with smiling/positive mood '${mood}'`
      });
    } else if (hasTriumphCue && PANIC_MOODS.has(mood) && line.char !== 'villain_f' && line.char !== 'ex') {
      emotionMismatches.push({
        severity: 'MEDIUM',
        actId,
        loc,
        char: line.char,
        name: line.name,
        mood,
        emote,
        text: text.slice(0, 70),
        reason: `Positive triumph text paired with panic/shock mood '${mood}'`
      });
    }

    // 16B. Portrait expression coverage per (char, mood)
    const bucket = charMap[line.char];
    if (!bucket) {
      const gk = `${line.char}::NO_CHAR_ENTRY`;
      if (!gapSet.has(gk)) {
        gapSet.add(gk);
        portraitMappingGaps.push({
          char: line.char,
          mood,
          loc,
          issue: `Character '${line.char}' missing from CHAR_PORTRAIT_MAP`
        });
      }
      return;
    }

    if (mood !== 'default') {
      if (line.char === 'boss') {
        if (!resolveFnBody.includes(`'${mood}'`)) {
          const gk = `boss::${mood}`;
          if (!gapSet.has(gk)) {
            gapSet.add(gk);
            portraitMappingGaps.push({
              char: 'boss',
              mood,
              loc,
              issue: `boss mood '${mood}' used in script but unhandled in resolvePortraitKey() (renders default smile)`
            });
          }
        }
      } else if (!bucket[mood]) {
        const gk = `${line.char}::${mood}`;
        if (!gapSet.has(gk)) {
          gapSet.add(gk);
          portraitMappingGaps.push({
            char: line.char,
            mood,
            loc,
            issue: `${line.char} uses mood '${mood}' but has only default portrait (${bucket.default})`
          });
        }
      }
    }
  };

  storyData.forEach((act) => {
    (act.lines || []).forEach((ln, li) => {
      inspectLine(ln, `act[${act.id}].lines[${li}]`, act.id);
      if (Array.isArray(ln.choices)) {
        ln.choices.forEach((ch, ci) => {
          inspectLine(ch.replyLine, `act[${act.id}].lines[${li}].choices[${ci}].replyLine`, act.id);
          inspectLine(ch.reactionLine, `act[${act.id}].lines[${li}].choices[${ci}].reactionLine`, act.id);
        });
      }
    });
  });

  return { emotionMismatches, portraitMappingGaps, deadBossMoods };
}

function runNarrativePacingAudit(storyData) {
  const weakHookActs = [];
  const verboseLines = [];
  let totalChoiceNodes = 0;
  let stateDivergentChoices = 0;

  let totalLines = 0;
  let totalChars = 0;

  for (const act of storyData) {
    const lines = act.lines || [];
    const opening = lines.slice(0, 3);
    const hasHookSignal = opening.some(
      (l) =>
        DISTRESS_TEXT_RE.test(l.text || '') ||
        Boolean(l.fx) ||
        Boolean(l.evidence) ||
        Boolean(l.uvScan) ||
        (l.choices && l.choices.length > 0)
    );
    if (!hasHookSignal) {
      weakHookActs.push({ actId: act.id, title: act.title, reason: 'First 3 lines lack conflict cue, fx, evidence, or choice' });
    }

    lines.forEach((l, li) => {
      const len = (l.text || '').length;
      totalLines += 1;
      totalChars += len;
      if (len > 72) {
        verboseLines.push({ loc: `act[${act.id}].lines[${li}]`, len, preview: (l.text || '').slice(0, 55) });
      }
      if (Array.isArray(l.choices) && l.choices.length > 0) {
        totalChoiceNodes += 1;
        const hasGameplayEffect = l.choices.some(
          (ch) =>
            ch.rewardCash !== undefined ||
            ch.rewardFans !== undefined ||
            ch.rewardStars !== undefined ||
            ch.nextActId !== undefined ||
            ch.flag !== undefined
        );
        if (hasGameplayEffect) stateDivergentChoices += 1;
      }
    });
  }

  const avgLineChars = totalLines > 0 ? Number((totalChars / totalLines).toFixed(1)) : 0;
  const cosmeticOnlyChoicesPct =
    totalChoiceNodes > 0 ? Number((((totalChoiceNodes - stateDivergentChoices) / totalChoiceNodes) * 100).toFixed(1)) : 0;

  return {
    totalActs: storyData.length,
    totalLines,
    avgLineChars,
    weakHookActs,
    verboseLines,
    totalChoiceNodes,
    stateDivergentChoices,
    cosmeticOnlyChoicesPct
  };
}

function runSystemFlywheelAudit(staffData, outfitsData, gameStateCode, boardCode, lobbyCode) {
  const allGameplayCode = `${gameStateCode}\n${boardCode}\n${lobbyCode}`;

  // 1. Verify every staff effectType is implemented & check text claims vs code
  const unimplementedStaffPerks = [];
  const staffClaimMismatches = [];

  for (const st of staffData) {
    const { id, name, effectType, effectVal, desc } = st;
    let implemented = false;
    if (effectType === 'critSpawn') implemented = gameStateCode.includes("effectType === 'critSpawn'");
    else if (effectType === 'orderBonus') implemented = gameStateCode.includes("effectType === 'orderBonus'");
    else if (effectType === 'fanBonus') implemented = gameStateCode.includes("effectType === 'fanBonus'");
    else if (effectType === 'maxEnergy') {
      implemented =
        gameStateCode.includes("effectType === 'maxEnergy'") ||
        gameStateCode.includes(`'${id}'`) ||
        lobbyCode.includes(`'${id}'`) ||
        lobbyCode.includes("effectType === 'maxEnergy'");
    }
    if (!implemented) {
      unimplementedStaffPerks.push({ id, name, effectType, effectVal });
    }

    // Check secondary perk claims inside staff desc (e.g., "打假掉体力", "泡泡概率提升")
    if (desc.includes('打假掉体力')) {
      const hasFakeEnergyHook = boardCode.includes('guyan') && boardCode.includes('energy');
      if (!hasFakeEnergyHook) {
        staffClaimMismatches.push({
          id,
          name,
          claim: '打假掉体力',
          reason: "Text promises energy drop on busting fake when hired, not matched to 'guyan' in MergeBoardView.ts"
        });
      }
    }
    if (desc.includes('泡泡概率')) {
      const hasBubbleHook = boardCode.includes('anna') && boardCode.includes('bubble');
      if (!hasBubbleHook) {
        staffClaimMismatches.push({
          id,
          name,
          claim: '泡泡概率提升',
          reason: "Text promises higher bubble rate, not matched to 'anna' in MergeBoardView.ts"
        });
      }
    }
  }

  // 2. Check isolated / purely cosmetic progression systems (e.g. outfits)
  const isolatedSystems = [];
  const paidOutfits = outfitsData.filter((o) => o.cost > 0);
  const outfitAffectsMechanics =
    /getOutfitBonus|outfitBonus|ownedOutfits\.length\s*\*/.test(gameStateCode) ||
    /bossOutfit.*(?:bonus|mult|rate|energy|cash|fan)/i.test(boardCode) ||
    /bossOutfit.*(?:bonus|mult|rate|energy|cash|fan)/i.test(lobbyCode);

  if (paidOutfits.length > 0 && !outfitAffectsMechanics) {
    isolatedSystems.push({
      system: 'Wardrobe (outfits.json)',
      paidItems: paidOutfits.length,
      maxCost: Math.max(...paidOutfits.map((o) => o.cost)),
      issue: 'Paid outfits (up to 108K cash) are purely visual skins with 0 gameplay/revenue/story bonus in GameState or Board'
    });
  }

  // 3. Check FTUE tutorial step count from types.ts
  const typesCode = readText('core/types.ts');
  const tutTypeBlock = typesCode.match(/export\s+type\s+TutorialStep\s*=([\s\S]*?);/);
  const uniqueSteps = tutTypeBlock
    ? [...tutTypeBlock[1].matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]).filter((s) => s !== 'completed')
    : [];

  return {
    staffChecked: staffData.length,
    unimplementedStaffPerks,
    staffClaimMismatches,
    isolatedSystems,
    ftueDetectedStepCount: uniqueSteps.length
  };
}

function main() {
  const { outPath } = parseArgs();
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  const storyData = readJson('data/story_chapters.json');
  const staffData = readJson('data/staff.json');
  const outfitsData = readJson('data/outfits.json');

  const dramaCode = readText('story/PixiDramaStage.ts');
  const gameStateCode = readText('core/GameState.ts');
  const boardCode = readText('board/MergeBoardView.ts');
  const lobbyCode = readText('lobby/PixiLobbyView.ts');

  const emotionAudit = runEmotionAndPortraitAudit(storyData, dramaCode);
  const pacingAudit = runNarrativePacingAudit(storyData);
  const flywheelAudit = runSystemFlywheelAudit(staffData, outfitsData, gameStateCode, boardCode, lobbyCode);

  const highEmotionCnt = emotionAudit.emotionMismatches.filter((e) => e.severity === 'HIGH').length;
  const hasFail = highEmotionCnt > 0 || flywheelAudit.unimplementedStaffPerks.length > 0;
  const hasWarn =
    emotionAudit.emotionMismatches.length > 0 ||
    emotionAudit.portraitMappingGaps.length > 0 ||
    emotionAudit.deadBossMoods.length > 0 ||
    pacingAudit.cosmeticOnlyChoicesPct >= 99 ||
    flywheelAudit.staffClaimMismatches.length > 0 ||
    flywheelAudit.isolatedSystems.length > 0;

  const status = hasFail ? 'FAIL' : hasWarn ? 'WARN' : 'PASS';

  const report = {
    status,
    generatedAt: new Date().toISOString(),
    emotionAndPortraits: emotionAudit,
    narrativePacing: pacingAudit,
    systemFlywheel: flywheelAudit
  };

  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');

  console.log(`=== Design, Narrative & System Flywheel Audit (${status}) ===`);
  console.log(
    `EmotionMismatches=${emotionAudit.emotionMismatches.length} (HIGH=${highEmotionCnt}) | DeadBossMoods=${emotionAudit.deadBossMoods.length} | PortraitGaps=${emotionAudit.portraitMappingGaps.length}`
  );
  console.log(
    `AvgLineChars=${pacingAudit.avgLineChars} | CosmeticChoices=${pacingAudit.cosmeticOnlyChoicesPct}% | StaffClaimGaps=${flywheelAudit.staffClaimMismatches.length} | IsolatedSystems=${flywheelAudit.isolatedSystems.length}`
  );
}

main();
