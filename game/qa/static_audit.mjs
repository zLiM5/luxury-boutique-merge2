import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GAME_DIR = path.resolve(__dirname, '..');
const DOCS_DIR = path.resolve(GAME_DIR, '..', 'docs');
const SRC_DIR = path.join(GAME_DIR, 'src');
const PUBLIC_ASSETS_DIR = path.join(GAME_DIR, 'public', 'assets');
const DIST_DIR = path.join(GAME_DIR, 'dist');
const QA_CONFIG_PATH = path.join(__dirname, 'qa.config.json');

const DEFAULT_QA_CONFIG = {
  safeArea: {
    includeFileSuffixes: ['View.ts', 'Stage.ts', 'Minigame.ts', 'Overlay.ts', 'Layout.ts'],
    excludeFiles: []
  },
  designSystem: {
    fontAllowedTokens: ['FONT_STACK', 'UI_FONT_STACK', 'Nunito'],
    bareGraphicsExemptPrefixes: ['src/core/UiFactory.ts', 'src/board/BoardSkinBaker.ts', 'src/qa/'],
    forbidAbsoluteAssetPaths: true
  },
  platformIsolation: {
    allowedRawApiFiles: ['src/sdk/PlatformAdapter.ts', 'src/audio/SoundManager.ts', 'src/pwa.ts'],
    allowedRawApiPrefixes: ['src/qa/']
  },
  narrative: {
    maxLineLength: 95
  },
  packageBudget: {
    maxTotalMB: 20,
    maxMainMB: 4,
    subpackageAssetDirs: ['audio', 'scenes', 'chars', 'items']
  }
};

function loadQaConfig() {
  if (!fs.existsSync(QA_CONFIG_PATH)) return { loaded: false, config: DEFAULT_QA_CONFIG };
  try {
    const raw = JSON.parse(fs.readFileSync(QA_CONFIG_PATH, 'utf8'));
    return {
      loaded: true,
      config: {
        safeArea: { ...DEFAULT_QA_CONFIG.safeArea, ...(raw.safeArea || {}) },
        designSystem: { ...DEFAULT_QA_CONFIG.designSystem, ...(raw.designSystem || {}) },
        platformIsolation: { ...DEFAULT_QA_CONFIG.platformIsolation, ...(raw.platformIsolation || {}) },
        narrative: { ...DEFAULT_QA_CONFIG.narrative, ...(raw.narrative || {}) },
        packageBudget: { ...DEFAULT_QA_CONFIG.packageBudget, ...(raw.packageBudget || {}) }
      }
    };
  } catch {
    return { loaded: false, config: DEFAULT_QA_CONFIG };
  }
}

function parseArgs() {
  const outArg = process.argv.find((a) => a.startsWith('--out='));
  return {
    outPath: outArg ? path.resolve(process.cwd(), outArg.slice(6)) : path.join(__dirname, 'runs', 'latest', 'static_audit.json')
  };
}

function listFiles(dir, exts) {
  const out = [];
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (exts.some((e) => ent.name.endsWith(e))) out.push(p);
    }
  };
  walk(dir);
  return out.sort();
}

function dirSizeBytes(dir) {
  let total = 0;
  if (!fs.existsSync(dir)) return 0;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) total += dirSizeBytes(p);
    else total += fs.statSync(p).size;
  }
  return total;
}

function stripCommentsAndRegex(code) {
  // Replace block comments and line comments with spaces while keeping newlines
  let out = code.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  out = out.replace(/(^|[^:\\])\/\/.*$/gm, (m, p1) => p1);
  return out;
}

function runModule1DesignSystem(tsFiles, cfg) {
  const rel = (p) => path.relative(GAME_DIR, p);

  // 1A. Preloaded textures vs usage in src/
  const uiAssetDisk = fs
    .readdirSync(path.join(PUBLIC_ASSETS_DIR, 'ui'))
    .filter((f) => /\.(png|webp)$/i.test(f))
    .map((f) => `ui/${f}`);

  const allSrcText = tsFiles.map((f) => ({ file: rel(f), text: fs.readFileSync(f, 'utf8') }));
  const preloadedAssets = new Set();
  for (const { text } of allSrcText) {
    const matches = text.match(/['"`]((?:ui|items|chars|scenes|evidence)\/[a-zA-Z0-9_.-]+\.(?:png|webp))['"`]/g) || [];
    for (const m of matches) preloadedAssets.add(m.slice(1, -1));
  }

  // Detect textures that only appear in preloadAllTextures() in MergeBoardView.ts
  const unusedUiAssets = [];
  for (const uiKey of uiAssetDisk) {
    let totalRefs = 0;
    const refFiles = [];
    for (const { file, text } of allSrcText) {
      if (file.startsWith('src/qa/')) continue;
      const lines = text.split('\n');
      let fileRefs = 0;
      let inPreloadBlock = false;
      for (const ln of lines) {
        if (file === 'src/board/MergeBoardView.ts' && /preloadAllTextures\s*\(/.test(ln)) {
          inPreloadBlock = true;
        }
        if (inPreloadBlock) {
          if (/\}\)\s*;/.test(ln) || /GENERATORS\.forEach/.test(ln)) {
            inPreloadBlock = false;
          }
          continue;
        }
        if (!ln.includes(uiKey)) continue;
        fileRefs += 1;
      }
      if (fileRefs > 0) {
        totalRefs += fileRefs;
        refFiles.push(`${file}(${fileRefs})`);
      }
    }
    if (totalRefs === 0) {
      unusedUiAssets.push({ asset: uiKey, note: 'Present on disk and/or preloaded, 0 functional references in src/' });
    }
  }

  // 1B. Font stack consistency check
  const fontAllowedTokens = cfg.designSystem.fontAllowedTokens || ['FONT_STACK', 'UI_FONT_STACK', 'Nunito'];
  const fontStackIssues = [];
  for (const { file, text } of allSrcText) {
    if (file.startsWith('src/qa/')) continue;
    const lines = text.split('\n');
    lines.forEach((ln, idx) => {
      if (/fontFamily\s*[:=]/i.test(ln)) {
        const windowText = lines.slice(Math.max(0, idx - 1), idx + 3).join(' ');
        const hasAllowed = fontAllowedTokens.some((tok) => ln.includes(tok) || windowText.includes(tok));
        if (!hasAllowed) {
          fontStackIssues.push({ file, line: idx + 1, snippet: ln.trim().slice(0, 120) });
        }
      }
    });
  }

  // 1C. Leaked Unicode Emojis in UI source strings (excluding typographic glyphs ✓ ♥ ✕ ✗)
  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{25B6}\u{25C0}\u{26A1}\u{2699}\u{2728}\u{2764}]/u;
  const leakedEmojis = [];
  for (const { file, text } of allSrcText) {
    if (file.startsWith('src/qa/') || file.endsWith('vite-env.d.ts')) continue;
    const clean = stripCommentsAndRegex(text);
    const lines = clean.split('\n');
    lines.forEach((ln, idx) => {
      if (
        ln.includes('stripEmoji') ||
        ln.includes('console.') ||
        ln.includes('EMOJI') ||
        /\/.*\\u/.test(ln)
      ) {
        return;
      }
      // Match single/double/template string segments on the line
      const strMatches = ln.match(/(['"`])(?:\\.|(?!\1).)*\1/g) || [];
      for (const sm of strMatches) {
        if (emojiRegex.test(sm)) {
          leakedEmojis.push({ file, line: idx + 1, literal: sm.slice(0, 80) });
        }
      }
    });
  }

  // 1D. Bare clickable Graphics buttons (not delegating to UiFactory)
  const bareExemptPrefixes = cfg.designSystem.bareGraphicsExemptPrefixes || [
    'src/core/UiFactory.ts',
    'src/board/BoardSkinBaker.ts',
    'src/qa/'
  ];
  const bareGraphicsButtons = [];
  for (const { file, text } of allSrcText) {
    if (bareExemptPrefixes.some((pfx) => file.startsWith(pfx))) {
      continue;
    }
    const clean = stripCommentsAndRegex(text);
    const lines = clean.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      if (!/\.eventMode\s*=\s*['"]static['"]/.test(ln)) continue;
      // Inspect 25 lines preceding & 10 lines following
      const ctx = lines.slice(Math.max(0, i - 25), Math.min(lines.length, i + 10)).join('\n');
      const isAllowedOverlay =
        /scrim|mask|overlay|backdrop|hitArea|cellSize|boardLayer|drag|uv|scrub|spot/i.test(ctx) ||
        /attachPressFeedback|createJuicyButton|createCircleIconButton|createCloseButton/.test(ctx);
      if (isAllowedOverlay) continue;
      if (/new Graphics\(|\.roundRect\(|\.circle\(/.test(ctx) && !/new Sprite\(/.test(ctx)) {
        bareGraphicsButtons.push({
          file,
          line: i + 1,
          snippet: ln.trim().slice(0, 100)
        });
      }
    }
  }

  // 1E. Safe Area auto-discovery coverage check across layout/view files
  const safeSuffixes = cfg.safeArea.includeFileSuffixes || ['View.ts', 'Stage.ts', 'Minigame.ts', 'Overlay.ts', 'Layout.ts'];
  const safeExcludes = new Set(cfg.safeArea.excludeFiles || []);
  const safeAreaTargets = allSrcText
    .map((x) => x.file)
    .filter((f) => !f.startsWith('src/qa/') && !safeExcludes.has(f) && safeSuffixes.some((sfx) => f.endsWith(sfx)));
  const safeAreaAudit = safeAreaTargets.map((relPath) => {
    const abs = path.join(GAME_DIR, relPath);
    const content = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '';
    const hasSafeTop = /safeTop/.test(content);
    const hasSafeBottom = /safeBottom/.test(content);
    return { file: relPath, referencesSafeTop: hasSafeTop, referencesSafeBottom: hasSafeBottom };
  });
  const safeAreaMissing = safeAreaAudit.filter((a) => !a.referencesSafeTop);

  // 1F. Relative asset path guard (forbids root-absolute '/assets/...' literals)
  const absoluteAssetPathViolations = [];
  if (cfg.designSystem.forbidAbsoluteAssetPaths !== false) {
    for (const { file, text } of allSrcText) {
      if (file.startsWith('src/qa/')) continue;
      const clean = stripCommentsAndRegex(text);
      const lines = clean.split('\n');
      lines.forEach((ln, idx) => {
        const matches = ln.match(/['"`]\/assets\/[^'"`]+['"`]/g);
        if (matches) {
          absoluteAssetPathViolations.push({ file, line: idx + 1, literal: matches[0] });
        }
      });
    }
  }

  const failed =
    unusedUiAssets.length > 0 ||
    fontStackIssues.length > 0 ||
    safeAreaMissing.length > 0 ||
    absoluteAssetPathViolations.length > 0;
  const warned = leakedEmojis.length > 0 || bareGraphicsButtons.length > 0;

  return {
    status: failed ? 'FAIL' : warned ? 'WARN' : 'PASS',
    unusedUiAssets,
    fontStackIssues,
    leakedEmojis,
    bareGraphicsButtons,
    safeAreaAudit,
    absoluteAssetPathViolations,
    preloadedCount: preloadedAssets.size
  };
}

function runModule11DataAndNarrative(cfg) {
  const loadJson = (name) => JSON.parse(fs.readFileSync(path.join(SRC_DIR, 'data', name), 'utf8'));
  const chainsData = loadJson('chains.json');
  const ordersData = loadJson('orders.json');
  const storyData = loadJson('story_chapters.json');
  const staffData = loadJson('staff.json');
  const branchesData = loadJson('branches.json');
  const outfitsData = loadJson('outfits.json');

  const dramaCode = fs.readFileSync(path.join(SRC_DIR, 'story', 'PixiDramaStage.ts'), 'utf8');
  const lobbyCode = fs.readFileSync(path.join(SRC_DIR, 'lobby', 'PixiLobbyView.ts'), 'utf8');
  const mainCode = fs.readFileSync(path.join(SRC_DIR, 'main.ts'), 'utf8');
  const soundCode = fs.readFileSync(path.join(SRC_DIR, 'audio', 'SoundManager.ts'), 'utf8');

  const missingAssets = [];
  const checkAsset = (relAsset, source) => {
    if (!relAsset || typeof relAsset !== 'string') return;
    if (!/\.(png|webp|jpg|wav|mp3|ogg)$/i.test(relAsset)) return;
    const p = path.join(PUBLIC_ASSETS_DIR, relAsset);
    if (!fs.existsSync(p)) {
      missingAssets.push({ asset: relAsset, source });
    }
  };

  // Chains & Generators
  const unreachableChains = [];
  const brokenLevels = [];
  const producedChains = new Set();
  for (const gen of chainsData.generators || []) {
    checkAsset(gen.asset, `chains.generators.${gen.id}`);
    if (gen.mainChain) producedChains.add(gen.mainChain);
    if (gen.subChain) producedChains.add(gen.subChain);
  }
  for (const [chainKey, arr] of Object.entries(chainsData.chains || {})) {
    if (!producedChains.has(chainKey)) {
      unreachableChains.push(chainKey);
    }
    arr.forEach((item, idx) => {
      if (item.lv !== idx + 1) brokenLevels.push({ chainKey, idx, lv: item.lv });
      checkAsset(item.asset, `chains.${chainKey}[${idx}]`);
    });
  }

  // Orders / Staff / Branches / Outfits
  ordersData.forEach((o, i) => checkAsset(o.avatar, `orders[${i}]`));
  staffData.forEach((s, i) => checkAsset(s.asset, `staff[${i}]`));
  branchesData.forEach((b, i) => checkAsset(b.bg, `branches[${i}]`));
  outfitsData.forEach((o, i) => {
    checkAsset(o.asset, `outfits[${i}].asset`);
    checkAsset(o.icon, `outfits[${i}].icon`);
  });

  // Narrative Graph & Dialogue Quality
  const narrativeIssues = [];
  const unmappedFx = new Set();
  const unmappedAtmospheres = new Set();
  const longLines = [];
  const placeholderTexts = [];
  const placeholderRegex = /\b(undefined|NaN|TODO|FIXME)\b|\{\{|\}\}/;

  storyData.forEach((act, idx) => {
    if (act.id !== idx) {
      narrativeIssues.push(`Act id gap/mismatch at index ${idx}: id=${act.id}`);
    }
    checkAsset(act.sceneBg, `story[${idx}].sceneBg`);
    if (act.decorChoices) {
      act.decorChoices.forEach((d, di) => checkAsset(d.bg, `story[${idx}].decorChoices[${di}].bg`));
    }
    if (act.atmosphere) {
      const atm = act.atmosphere;
      const handledInAudioOrStage =
        soundCode.includes(`'${atm}'`) ||
        dramaCode.includes(`'${atm}'`) ||
        lobbyCode.includes(`'${atm}'`) ||
        mainCode.includes(`'${atm}'`);
      if (!handledInAudioOrStage) unmappedAtmospheres.add(atm);
    }
    if (!Array.isArray(act.lines) || act.lines.length === 0) {
      narrativeIssues.push(`Act ${idx} has empty lines`);
    } else {
      const scanLine = (line, loc) => {
        if (!line) return;
        if (line.evidence?.asset) checkAsset(line.evidence.asset, `${loc}.evidence`);
        if (line.fx && !dramaCode.includes(`'${line.fx}'`)) {
          unmappedFx.add(line.fx);
        }
        if (typeof line.text === 'string') {
          if (placeholderRegex.test(line.text)) {
            placeholderTexts.push({ loc, text: line.text.slice(0, 60) });
          }
          const maxLineLen = cfg.narrative.maxLineLength || 95;
          if (line.text.length > maxLineLen) {
            longLines.push({ loc, len: line.text.length, text: line.text.slice(0, 50) });
          }
        }
        if (Array.isArray(line.choices)) {
          if (line.choices.length < 2) {
            narrativeIssues.push(`${loc} has < 2 choices`);
          }
          line.choices.forEach((ch, ci) => {
            if (!ch.label || !ch.replyLine) {
              narrativeIssues.push(`${loc}.choices[${ci}] missing label or replyLine`);
            }
            scanLine(ch.replyLine, `${loc}.choices[${ci}].replyLine`);
            scanLine(ch.reactionLine, `${loc}.choices[${ci}].reactionLine`);
          });
        }
      };
      act.lines.forEach((ln, li) => scanLine(ln, `story[${idx}].lines[${li}]`));
    }
  });

  // Scan JSON strings for leftover placeholders
  for (const [name, obj] of [
    ['orders.json', ordersData],
    ['staff.json', staffData],
    ['branches.json', branchesData],
    ['outfits.json', outfitsData]
  ]) {
    const raw = JSON.stringify(obj);
    if (placeholderRegex.test(raw)) {
      placeholderTexts.push({ loc: name, text: 'Matched placeholder token in JSON' });
    }
  }

  const failed =
    missingAssets.length > 0 ||
    unreachableChains.length > 0 ||
    brokenLevels.length > 0 ||
    narrativeIssues.length > 0 ||
    placeholderTexts.length > 0;
  const warned = unmappedFx.size > 0 || unmappedAtmospheres.size > 0 || longLines.length > 0;

  return {
    status: failed ? 'FAIL' : warned ? 'WARN' : 'PASS',
    missingAssets,
    unreachableChains,
    brokenLevels,
    narrativeIssues,
    unmappedFx: [...unmappedFx],
    unmappedAtmospheres: [...unmappedAtmospheres],
    longLines,
    placeholderTexts,
    stats: {
      generators: chainsData.generators?.length || 0,
      chains: Object.keys(chainsData.chains || {}).length,
      storyActs: storyData.length,
      staffCount: staffData.length,
      branchCount: branchesData.length,
      outfitCount: outfitsData.length
    }
  };
}

function runModule14PlatformAndSpec(tsFiles, cfg) {
  const rel = (p) => path.relative(GAME_DIR, p);

  // 14A. Parse docs/06 audio checklist coverage
  const doc06Path = path.join(DOCS_DIR, '06_全量美术动效音效资产清单.md');
  let specAudioExpected = [];
  if (fs.existsSync(doc06Path)) {
    const docTxt = fs.readFileSync(doc06Path, 'utf8');
    const tokens = docTxt.match(/\b(?:bgm|sfx)_[a-z0-9_~]+\b/g) || [];
    specAudioExpected = [...new Set(tokens)].map((t) => t.replace(/_1~10$/, '_chime'));
  }

  const audioFilesOnDisk = fs.existsSync(path.join(PUBLIC_ASSETS_DIR, 'audio'))
    ? fs.readdirSync(path.join(PUBLIC_ASSETS_DIR, 'audio')).map((f) => f.replace(/\.(wav|mp3|ogg)$/i, ''))
    : [];
  const audioSet = new Set(audioFilesOnDisk);
  const specAudioMissing = specAudioExpected.filter((name) => !audioSet.has(name));

  // 14B. Mini-game platform API hygiene (direct DOM / localStorage / raw AudioContext outside Adapter)
  const allowedRawFiles = new Set(
    cfg.platformIsolation.allowedRawApiFiles || ['src/sdk/PlatformAdapter.ts', 'src/audio/SoundManager.ts', 'src/pwa.ts']
  );
  const allowedRawPrefixes = cfg.platformIsolation.allowedRawApiPrefixes || ['src/qa/'];
  const rawApiViolations = [];
  for (const f of tsFiles) {
    const r = rel(f);
    if (allowedRawFiles.has(r) || allowedRawPrefixes.some((pfx) => r.startsWith(pfx))) {
      continue;
    }
    const clean = stripCommentsAndRegex(fs.readFileSync(f, 'utf8'));
    const lines = clean.split('\n');
    lines.forEach((ln, idx) => {
      if (/\blocalStorage\s*\./.test(ln) || /\bnew\s+(window\.)?(webkit)?AudioContext\b/.test(ln)) {
        rawApiViolations.push({ file: r, line: idx + 1, snippet: ln.trim().slice(0, 100) });
      }
    });
  }

  // 14C. Dist bundle size & SW cache verification
  const maxMainMB = cfg.packageBudget.maxMainMB || 4;
  const maxTotalMB = cfg.packageBudget.maxTotalMB || 20;
  const subpkgDirs = cfg.packageBudget.subpackageAssetDirs || ['audio', 'scenes', 'chars', 'items'];
  let distAudit = { built: false };
  if (fs.existsSync(DIST_DIR)) {
    const totalDistBytes = dirSizeBytes(DIST_DIR);
    const subBytesMap = {};
    let subTotalBytes = 0;
    for (const dirName of subpkgDirs) {
      const b = dirSizeBytes(path.join(DIST_DIR, 'assets', dirName));
      subBytesMap[dirName] = b;
      subTotalBytes += b;
    }
    const audioBytes = subBytesMap.audio ?? dirSizeBytes(path.join(DIST_DIR, 'assets', 'audio'));
    const scenesBytes = subBytesMap.scenes ?? dirSizeBytes(path.join(DIST_DIR, 'assets', 'scenes'));
    const charsBytes = subBytesMap.chars ?? dirSizeBytes(path.join(DIST_DIR, 'assets', 'chars'));
    const itemsBytes = subBytesMap.items ?? dirSizeBytes(path.join(DIST_DIR, 'assets', 'items'));
    const mainPackageBytes = totalDistBytes - subTotalBytes;
    const swPath = path.join(DIST_DIR, 'sw.js');
    const swTxt = fs.existsSync(swPath) ? fs.readFileSync(swPath, 'utf8') : '';
    const distAudioFiles = fs.existsSync(path.join(DIST_DIR, 'assets', 'audio'))
      ? fs.readdirSync(path.join(DIST_DIR, 'assets', 'audio')).filter((f) => f.endsWith('.wav'))
      : [];
    const uncachedAudioInSw = distAudioFiles.filter((f) => !swTxt.includes(f));

    distAudit = {
      built: true,
      totalDistMB: Number((totalDistBytes / (1024 * 1024)).toFixed(2)),
      mainPackageMB: Number((mainPackageBytes / (1024 * 1024)).toFixed(2)),
      audioSubpackageMB: Number((audioBytes / (1024 * 1024)).toFixed(2)),
      scenesSubpackageMB: Number((scenesBytes / (1024 * 1024)).toFixed(2)),
      charsSubpackageMB: Number((charsBytes / (1024 * 1024)).toFixed(2)),
      itemsSubpackageMB: Number((itemsBytes / (1024 * 1024)).toFixed(2)),
      distAudioCount: distAudioFiles.length,
      uncachedAudioInSw,
      exceedsDouyin4MBMain: mainPackageBytes > maxMainMB * 1024 * 1024,
      exceedsDouyin20MBTotal: totalDistBytes > maxTotalMB * 1024 * 1024
    };
  }

  const failed =
    rawApiViolations.length > 0 ||
    specAudioMissing.length > 0 ||
    (distAudit.built && (distAudit.exceedsDouyin20MBTotal || distAudit.uncachedAudioInSw.length > 0));
  const warned = distAudit.built && distAudit.exceedsDouyin4MBMain;

  return {
    status: failed ? 'FAIL' : warned ? 'WARN' : 'PASS',
    specAudioExpectedCount: specAudioExpected.length,
    audioFilesCount: audioFilesOnDisk.length,
    specAudioMissing,
    rawApiViolations,
    distAudit
  };
}

function main() {
  const { outPath } = parseArgs();
  const { loaded: configLoaded, config: cfg } = loadQaConfig();
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const tsFiles = listFiles(SRC_DIR, ['.ts']);

  const module1 = runModule1DesignSystem(tsFiles, cfg);
  const module11 = runModule11DataAndNarrative(cfg);
  const module14 = runModule14PlatformAndSpec(tsFiles, cfg);

  const report = {
    generatedAt: new Date().toISOString(),
    configLoaded,
    module1_designSystem: module1,
    module11_dataAndNarrative: module11,
    module14_platformAndSpec: module14
  };
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');

  console.log('=== Static Audit Summary ===');
  console.log(`M1 Design System: ${module1.status} | unusedUI=${module1.unusedUiAssets.length}, fontIssues=${module1.fontStackIssues.length}, emojis=${module1.leakedEmojis.length}, bareButtons=${module1.bareGraphicsButtons.length}, safeMissing=${module1.safeAreaAudit.filter((x) => !x.referencesSafeTop).length}, safeChecked=${module1.safeAreaAudit.length}, absPaths=${module1.absoluteAssetPathViolations.length}`);
  console.log(`M11 Data & Narrative: ${module11.status} | missingAssets=${module11.missingAssets.length}, unmappedFx=${module11.unmappedFx.length}, unmappedAtm=${module11.unmappedAtmospheres.length}, placeholders=${module11.placeholderTexts.length}`);
  console.log(`M14 Spec & MiniGame: ${module14.status} | specAudioMissing=${module14.specAudioMissing.length}, rawApi=${module14.rawApiViolations.length}, distMainMB=${module14.distAudit.mainPackageMB ?? 'N/A'}`);
}

main();
