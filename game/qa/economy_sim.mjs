import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import esbuild from '../node_modules/esbuild/lib/main.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GAME_DIR = path.resolve(__dirname, '..');

async function loadRealGameStateModule() {
  const platformStubPlugin = {
    name: 'node-platform-stub',
    setup(build) {
      build.onResolve({ filter: /PlatformAdapter/ }, () => ({
        path: 'virtual-platform-adapter',
        namespace: 'virtual-platform'
      }));
      build.onLoad({ filter: /.*/, namespace: 'virtual-platform' }, () => ({
        contents: `
          const store = new Map();
          export const platform = {
            isDouyinMiniGame: false,
            getItem: (k) => store.has(k) ? store.get(k) : null,
            setItem: (k, v) => { store.set(k, String(v)); },
            removeItem: (k) => { store.delete(k); },
            vibrate: () => {},
            preloadSubpackage: async () => {},
            createMiniGameAudio: () => null,
            showRewardedAd: (_id, onReward, fallback) => {
              if (fallback) fallback();
              else if (onReward) onReward();
            }
          };
        `,
        loader: 'js'
      }));
    }
  };

  const result = await esbuild.build({
    entryPoints: [path.join(GAME_DIR, 'src', 'core', 'GameState.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    plugins: [platformStubPlugin]
  });

  const tmpFile = path.join(os.tmpdir(), `luxury_gamestate_${process.pid}_${Date.now()}.mjs`);
  fs.writeFileSync(tmpFile, result.outputFiles[0].text, 'utf8');
  try {
    const mod = await import(pathToFileURL(tmpFile).href);
    return mod;
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // ignore cleanup error
    }
  }
}

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function percentile(arr, p) {
  if (!arr.length) return null;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

function mean(arr) {
  if (!arr.length) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

const PERSONAS = [
  {
    id: 'f2p_casual',
    label: '零氪轻度玩家（每天2次上线，不看广告）',
    sessionsPerDay: 2,
    hoursBetweenSessions: 12,
    adRefillsPerDay: 0,
    offlineMult: 1,
    livestreamPerDay: 0,
    maxDays: 14,
    strategy: 'balanced'
  },
  {
    id: 'ad_engaged',
    label: '广告活跃玩家（每天3次上线，3次激励补体力+3倍离线+直播）',
    sessionsPerDay: 3,
    hoursBetweenSessions: 8,
    adRefillsPerDay: 3,
    offlineMult: 3,
    livestreamPerDay: 1,
    maxDays: 14,
    strategy: 'balanced'
  },
  {
    id: 'hardcore_optimized',
    label: '重度精算玩家（每天4次上线，5次补体力+优先雇佣增效店员）',
    sessionsPerDay: 4,
    hoursBetweenSessions: 6,
    adRefillsPerDay: 5,
    offlineMult: 3,
    livestreamPerDay: 2,
    maxDays: 14,
    strategy: 'staff_first'
  }
];

function findMergePair(grid, CHAINS) {
  for (let i = 0; i < grid.length; i++) {
    const a = grid[i];
    if (!a || a.type !== 'item' || a.crate || a.locked) continue;
    const maxLv = CHAINS[a.chain].length;
    if (a.lv >= maxLv) continue;
    // Prefer merging into unlocked matching item or cobweb-locked tile
    for (let j = 0; j < grid.length; j++) {
      if (j === i) continue;
      const b = grid[j];
      if (!b || b.type !== 'item' || b.crate) continue;
      if (b.chain === a.chain && b.lv === a.lv) {
        return [i, j];
      }
    }
  }
  return null;
}

function estimateOrderEnergyCost(reqs, CHAINS) {
  let est = 0;
  for (const r of reqs) {
    // Lv.k takes roughly 2^(k-1) Lv.1 drops, slightly offset by crit spawns & subchains
    const baseDrops = Math.pow(2, Math.max(0, r.lv - 1));
    const isSub = r.chain === 'acc' || r.chain === 'perf';
    est += isSub ? baseDrops * 2.5 : baseDrops;
  }
  return est;
}

function runPersonaPlaythrough(gsMod, persona, seed) {
  const {
    GameStateManager,
    CHAINS,
    GENERATORS,
    STORY_CHAPTERS,
    STAFF_LIST,
    BRANCH_LIST,
    OUTFIT_LIST,
    GRID_SIZE
  } = gsMod;

  const origRandom = Math.random;
  Math.random = makeRng(seed);

  try {
    const gm = new GameStateManager();
    gm.resetSave();
    const s = gm.state;

    // Track real economy sources & sinks
    const cashSources = { orders: 0, story: 0, offline: 0, fake: 0, recycle: 0, other: 0 };
    const cashSinks = { staff: 0, branches: 0, branchUpgrades: 0, outfits: 0, onlineUpgrade: 0 };
    const orderCashList = [];
    let toxicOrderCount = 0;
    let totalGeneratedOrders = 0;
    let unfulfillableOrders = 0;
    let softlocked = false;
    let forcedRecycles = 0;

    let freeCellsSamples = [];
    let chokeTurns = 0;
    let totalBoardTurns = 0;
    let actions = 0;
    let firstEnergyEmptyAtOrder = null;

    const milestones = {
      firstOutfit12K: null,
      topOutfit108K: null,
      firstStaff: null,
      branch_b2_150K: null,
      branch_b3_650K: null,
      branch_b4_2500K: null,
      storyAct5: null,
      storyAct15: null
    };

    let d1Session1 = null;

    // Simulate authentic FTUE Act 0 completion + starting onboarding flow
    const act0 = STORY_CHAPTERS[0];
    if (act0) {
      s.cash += act0.rewardCash || 0;
      cashSources.story += act0.rewardCash || 0;
      s.fans += act0.rewardFans || 0;
      s.storyIdx = 1;
    }
    s.introDone = true;
    s.tutorialStep = 'completed';
    s.claimedGraduation = true;
    s.maxOrderSlots = 3;
    ['lobby', 'renovate', 'story', 'staff'].forEach((f) => gm.unlockFeature(f));
    gm.checkMilestoneUnlocks();
    gm.ensureShoeGeneratorOnBoard();
    gm.ensureOrderSlotCount();

    const getGenMeta = (id) => GENERATORS.find((g) => g.id === id) || GENERATORS[0];

    const isReachable = (chain, lv) => {
      const arr = CHAINS[chain];
      if (!arr || lv < 1 || lv > arr.length) return false;
      const gensOnBoard = s.grid.filter((c) => c && c.type === 'gen').map((c) => getGenMeta(c.genId));
      return gensOnBoard.some((g) => g.mainChain === chain || g.subChain === chain);
    };

    const recordDayMilestone = (key, dayIdx) => {
      if (milestones[key] === null) {
        milestones[key] = { day: dayIdx, orders: s.ordersCompleted };
      }
    };

    const applyPurchases = (dayIdx) => {
      // 1. Advance Story Acts when stars allow
      while (s.storyIdx < STORY_CHAPTERS.length) {
        const nextAct = STORY_CHAPTERS[s.storyIdx];
        if (!nextAct || s.stars < (nextAct.costStars || 0)) break;
        s.stars -= nextAct.costStars || 0;
        const rc = nextAct.rewardCash || 0;
        const rf = nextAct.rewardFans || 0;
        s.cash += rc;
        s.fans += rf;
        cashSources.story += rc;
        if (s.storyIdx >= 1) s.staffGacha.tickets += 1;
        s.storyIdx += 1;
        gm.checkMilestoneUnlocks();
        if (s.storyIdx >= 5) recordDayMilestone('storyAct5', dayIdx);
        if (s.storyIdx >= STORY_CHAPTERS.length) recordDayMilestone('storyAct15', dayIdx);
      }

      // 2. Furniture renovation (each costs 2 stars, up to 4 zones)
      const zones = ['zone_bags', 'zone_bar', 'zone_chandelier', 'zone_sofa'];
      for (const z of zones) {
        if (!s.builtFurniture.includes(z) && s.stars >= 2) {
          s.stars -= 2;
          s.builtFurniture.push(z);
          gm.checkMilestoneUnlocks();
        }
      }

      // 3. Staff gacha pulls (tickets/free/cash) & star upgrades + Branches & Outfits
      const tryBuyStaff = () => {
        // Use free daily or tickets when available
        for (let guard = 0; guard < 6; guard++) {
          if (s.staffGacha.tickets >= 5) {
            const out = gm.pullStaffGacha(5, 'normal');
            if (out.ok) recordDayMilestone('firstStaff', dayIdx);
            continue;
          }
          if (s.staffGacha.tickets >= 1) {
            const out = gm.pullStaffGacha(1, 'normal');
            if (out.ok) recordDayMilestone('firstStaff', dayIdx);
            continue;
          }
          break;
        }

        // Pull 5x when cash comfortably allows (keep reserve for branches in branch_first)
        const reserve = persona.strategy === 'staff_first' ? 12000 : 80000;
        if (s.hiredStaff.length < STAFF_LIST.length && s.cash >= 55000 + reserve) {
          const out = gm.pullStaffGacha(5, 'normal');
          if (out.ok) {
            cashSinks.staff += out.cashSpent || 0;
            recordDayMilestone('firstStaff', dayIdx);
          }
        } else if (s.hiredStaff.length === 0 && s.cash >= 12000) {
          const out = gm.pullStaffGacha(1, 'normal');
          if (out.ok) {
            cashSinks.staff += out.cashSpent || 0;
            recordDayMilestone('firstStaff', dayIdx);
          }
        }

        for (const st of STAFF_LIST) {
          if (gm.canUpgradeAnyStaff(st.id)) {
            gm.upgradeStaff(st.id);
          }
        }
      };

      const tryBuyBranch = () => {
        if (!gm.isFeatureUnlocked('branch')) return;
        for (const br of BRANCH_LIST) {
          if (!s.unlockedBranches.includes(br.id) && s.cash >= br.cost) {
            s.cash -= br.cost;
            cashSinks.branches += br.cost;
            s.unlockedBranches.push(br.id);
            if (br.unlockGen) gm.addGeneratorToBoard(br.unlockGen);
            if (br.id === 'b2') recordDayMilestone('branch_b2_150K', dayIdx);
            if (br.id === 'b3') recordDayMilestone('branch_b3_650K', dayIdx);
            if (br.id === 'b4') recordDayMilestone('branch_b4_2500K', dayIdx);
          }
        }
      };

      const tryBuyOutfit = () => {
        if (!gm.isFeatureUnlocked('wardrobe')) return;
        for (const o of OUTFIT_LIST) {
          if (o.cost > 0 && !s.ownedOutfits.includes(o.id) && s.cash >= o.cost) {
            // In staff_first strategy, delay cosmetic outfits until b2 or key staff hired
            if (persona.strategy === 'staff_first' && !s.unlockedBranches.includes('b2')) continue;
            s.cash -= o.cost;
            cashSinks.outfits += o.cost;
            s.ownedOutfits.push(o.id);
            if (o.cost === 12000) recordDayMilestone('firstOutfit12K', dayIdx);
            if (o.cost >= 108000) recordDayMilestone('topOutfit108K', dayIdx);
          }
        }
      };

      if (persona.strategy === 'staff_first') {
        tryBuyStaff();
        tryBuyBranch();
        tryBuyOutfit();
      } else {
        tryBuyBranch();
        tryBuyStaff();
        tryBuyOutfit();
      }

      // Upgrade online livestream level & branch star levels rationally:
      // before unlocking flagship branch b4 (2.5M), limit early upgrades so cash isn't drained before b4
      const hasB4 = s.unlockedBranches.includes('b4');
      if (gm.isFeatureUnlocked('online') && (hasB4 || s.onlineLv < 4)) {
        const upCost = gm.getOnlineUpgradeCost();
        if (upCost !== null && s.cash >= upCost) {
          s.cash -= upCost;
          cashSinks.onlineUpgrade += upCost;
          s.onlineLv += 1;
        }
      }
      for (const br of BRANCH_LIST) {
        if (!hasB4 && (gm.getBranchLevel(br.id) >= 2)) continue;
        const bCost = gm.getBranchUpgradeCost(br.id);
        if (bCost !== null && (hasB4 || bCost <= 100000) && s.cash >= bCost) {
          const res = gm.upgradeBranch(br.id);
          if (res.ok) {
            cashSinks.branchUpgrades += res.cost;
          }
        }
      }
    };

    // Simulate days & finite sessions
    for (let day = 1; day <= persona.maxDays; day++) {
      let refillsRemainingToday = persona.adRefillsPerDay;
      let livestreamsRemainingToday = persona.livestreamPerDay;

      for (let sess = 1; sess <= persona.sessionsPerDay; sess++) {
        // Apply realistic offline time between sessions (except very first boot)
        if (!(day === 1 && sess === 1)) {
          s.lastSavedAt = Date.now() - persona.hoursBetweenSessions * 3600 * 1000;
          gm.applyOfflineProgress();
          if (gm.isFeatureUnlocked('offline') && s.offlineCash > 0) {
            const gain = s.offlineCash * persona.offlineMult;
            s.cash += gain;
            cashSources.offline += gain;
            s.offlineCash = 0;
          }
        }

        // Optional daily livestream mini-burst when unlocked
        if (livestreamsRemainingToday > 0 && gm.isFeatureUnlocked('online')) {
          livestreamsRemainingToday -= 1;
          const liveFans = Math.round(450 * gm.getFanMultiplier());
          const liveCash = Math.round(600 * (1 + s.onlineLv * 0.25));
          s.fans += liveFans;
          s.cash += liveCash;
          cashSources.other += liveCash;
        }

        let sessionSteps = 0;
        while (sessionSteps < 450) {
          sessionSteps += 1;
          actions += 1;

          applyPurchases(day);

          const freeCount = s.grid.filter((c) => c === null).length;
          freeCellsSamples.push(freeCount);
          totalBoardTurns += 1;
          if (freeCount <= 5) chokeTurns += 1;

          // 1. Bust fake items
          const fakeIdx = s.grid.findIndex((c) => c && c.type === 'fake');
          if (fakeIdx !== -1) {
            s.grid[fakeIdx] = null;
            const fakeReward = 260;
            s.cash += fakeReward;
            cashSources.fake += fakeReward;
            s.stars += 1;
            continue;
          }

          // 1b. Smart Vault management (withdraw needed items, only store non-needed items when board is tight <= 3 free)
          const neededKeys = new Set(s.orders.flatMap((o) => o.reqs.map((r) => `${r.chain}:${r.lv}`)));
          const neededChainsSet = new Set(s.orders.flatMap((o) => o.reqs.map((r) => r.chain)));
          let movedVault = false;
          for (let si = 0; si < s.storage.length; si++) {
            const stItem = s.storage[si];
            if (stItem && stItem.type === 'item' && neededKeys.has(`${stItem.chain}:${stItem.lv}`)) {
              const eIdx = s.grid.findIndex((c) => c === null);
              if (eIdx !== -1) {
                s.grid[eIdx] = stItem;
                s.storage[si] = null;
                movedVault = true;
                break;
              }
            }
          }
          if (movedVault) continue;

          if (gm.isFeatureUnlocked('vault') && freeCount <= 2) {
            const emptyVaultIdx = s.storage.findIndex((x) => x === null);
            if (emptyVaultIdx !== -1) {
              // Only store high-level items from chains NOT currently requested by any order (never starve active merge chain!)
              let storeGridIdx = -1;
              let bestScore = -1;
              for (let i = 0; i < GRID_SIZE; i++) {
                const c = s.grid[i];
                if (c && c.type === 'item' && !c.locked && !c.crate && !neededChainsSet.has(c.chain) && c.lv >= 2) {
                  const score = c.lv;
                  if (score > bestScore) {
                    bestScore = score;
                    storeGridIdx = i;
                  }
                }
              }
              if (storeGridIdx !== -1) {
                s.storage[emptyVaultIdx] = s.grid[storeGridIdx];
                s.grid[storeGridIdx] = null;
                continue;
              }
            }
          }

          // 2. Deliver any ready order using real GameState formula
          const readyIdx = s.orders.findIndex((o) => gm.isOrderReady(o));
          if (readyIdx !== -1) {
            const ord = s.orders[readyIdx];
            for (const req of ord.reqs) {
              const idx = s.grid.findIndex(
                (c) => c && c.type === 'item' && !c.locked && c.chain === req.chain && c.lv === req.lv
              );
              if (idx !== -1) s.grid[idx] = null;
            }
            const realCash = Math.round(ord.cash * gm.getOrderCashMultiplier());
            s.cash += realCash;
            s.stars += ord.stars;
            s.ordersCompleted += 1;
            cashSources.orders += realCash;
            orderCashList.push(realCash);
            gm.checkMilestoneUnlocks();

            const nextOrd = gm.generateDynamicOrder();
            totalGeneratedOrders += 1;
            const estEnergy = estimateOrderEnergyCost(nextOrd.reqs, CHAINS);
            if (estEnergy > 25) toxicOrderCount += 1;
            for (const r of nextOrd.reqs) {
              if (!isReachable(r.chain, r.lv)) unfulfillableOrders += 1;
            }
            s.orders[readyIdx] = nextOrd;
            continue;
          }

          // 3. Merge matching pair
          const pair = findMergePair(s.grid, CHAINS);
          if (pair) {
            const [fromIdx, toIdx] = pair;
            const src = s.grid[fromIdx];
            const nextLv = src.lv + 1;
            s.grid[fromIdx] = null;
            s.grid[toIdx] = { type: 'item', chain: src.chain, lv: nextLv };
            gm.crackAdjacentCrates(toIdx);
            if (gm.markItemDiscovered(src.chain, nextLv)) {
              const rew = gm.claimCodexReward(src.chain, nextLv);
              if (rew.ok) {
                // energy already added by claimCodexReward
              }
            }
            continue;
          }

          // 4. Tap generator if energy > 0 and empty cell exists
          const emptyIdx = s.grid.findIndex((c) => c === null);
          if (emptyIdx !== -1) {
            if (s.energy <= 0) {
              if (firstEnergyEmptyAtOrder === null) {
                firstEnergyEmptyAtOrder = s.ordersCompleted;
              }
              if (refillsRemainingToday > 0) {
                refillsRemainingToday -= 1;
                s.energy = Math.min(s.maxEnergy, s.energy + 50);
              } else {
                // End of current session (no magical free infinite energy!)
                break;
              }
            }

            // Pick generator for a missing requirement of the easiest active order (just like a real player)
            const sortedOrders = [...s.orders].sort(
              (a, b) => estimateOrderEnergyCost(a.reqs, CHAINS) - estimateOrderEnergyCost(b.reqs, CHAINS)
            );
            let targetChain = sortedOrders[0]?.reqs[0]?.chain || 'bag';
            for (const ord of sortedOrders) {
              const missingReq = ord.reqs.find((r) => {
                const have = s.grid.filter((c) => c && c.type === 'item' && !c.locked && c.chain === r.chain && c.lv === r.lv).length;
                const needCnt = ord.reqs.filter((x) => x.chain === r.chain && x.lv === r.lv).length;
                return have < needCnt;
              });
              if (missingReq) {
                targetChain = missingReq.chain;
                break;
              }
            }
            const gens = s.grid.filter((c) => c && c.type === 'gen').map((c) => getGenMeta(c.genId));
            const gen =
              gens.find((g) => g.mainChain === targetChain || g.subChain === targetChain) ||
              gens[0];

            s.energy -= 1;
            s.genClicks += 1;
            if (gen.fakeEvery && s.genClicks % gen.fakeEvery === 0) {
              s.grid[emptyIdx] = { type: 'fake' };
            } else {
              const useSub = gen.subChain && Math.random() < (gen.subChance || 0.16);
              const outChain = useSub ? gen.subChain : gen.mainChain;
              const lv = Math.random() < gm.getCritSpawnChance() ? 2 : 1;
              s.grid[emptyIdx] = { type: 'item', chain: outChain, lv };
              if (gm.markItemDiscovered(outChain, lv)) {
                gm.claimCodexReward(outChain, lv);
              }
            }
            continue;
          }

          // 5. Board completely full and no merge/order -> prefer recycling items NOT in active order chains first
          let recycleIdx = -1;
          let bestPenalty = 9999;
          for (let i = 0; i < GRID_SIZE; i++) {
            const c = s.grid[i];
            if (c && c.type === 'item' && !c.locked && !c.crate) {
              const penalty = (neededChainsSet.has(c.chain) ? 100 : 0) + c.lv;
              if (penalty < bestPenalty) {
                bestPenalty = penalty;
                recycleIdx = i;
              }
            }
          }
          if (recycleIdx !== -1) {
            const rc = s.grid[recycleIdx];
            const sellCash = Math.max(15, (rc?.lv || 1) * 25);
            s.grid[recycleIdx] = null;
            s.cash += sellCash;
            cashSources.recycle += sellCash;
            forcedRecycles += 1;
            continue;
          }

          softlocked = true;
          break;
        }

        if (day === 1 && sess === 1) {
          d1Session1 = {
            ordersCompleted: s.ordersCompleted,
            cashEarned: s.cash - 1500,
            starsEarned: s.stars,
            storyAct: s.storyIdx,
            unlockedFeaturesCount: s.unlockedFeatures.length,
            firstEnergyEmptyAtOrder: firstEnergyEmptyAtOrder ?? s.ordersCompleted
          };
        }

        if (softlocked) break;
      }

      if (softlocked) break;
    }

    const totalSourceCash = Object.values(cashSources).reduce((a, b) => a + b, 0) || 1;
    const medianOrderCash = percentile(orderCashList, 50) || 0;

    return {
      seed,
      actions,
      softlocked,
      unfulfillableOrders,
      completedStory: s.storyIdx >= STORY_CHAPTERS.length,
      storyIdxReached: s.storyIdx,
      ordersCompleted: s.ordersCompleted,
      finalCash: s.cash,
      d1Session1,
      milestones,
      boardHealth: {
        avgFreeCells: Number(mean(freeCellsSamples).toFixed(2)),
        boardChokeRatePct: Number(((chokeTurns / Math.max(1, totalBoardTurns)) * 100).toFixed(2)),
        forcedRecycles,
        toxicOrderRatePct: Number(((toxicOrderCount / Math.max(1, totalGeneratedOrders)) * 100).toFixed(2))
      },
      economyBalance: {
        medianOrderCash,
        p95OrderCash: percentile(orderCashList, 95) || 0,
        orderToBranchB2Ratio: medianOrderCash > 0 ? Number((150000 / medianOrderCash).toFixed(1)) : 9999,
        orderToTopOutfitRatio: medianOrderCash > 0 ? Number((108000 / medianOrderCash).toFixed(1)) : 9999,
        cashSourceShare: {
          ordersPct: Number(((cashSources.orders / totalSourceCash) * 100).toFixed(1)),
          storyPct: Number(((cashSources.story / totalSourceCash) * 100).toFixed(1)),
          offlinePct: Number(((cashSources.offline / totalSourceCash) * 100).toFixed(1)),
          fakePct: Number(((cashSources.fake / totalSourceCash) * 100).toFixed(1))
        }
      }
    };
  } finally {
    Math.random = origRandom;
  }
}

function summarizePersona(persona, runs) {
  const softlocks = runs.filter((r) => r.softlocked).length;
  const unfulfillable = runs.reduce((acc, r) => acc + r.unfulfillableOrders, 0);
  const completedCount = runs.filter((r) => r.completedStory).length;

  const d1 = {
    medianOrders: percentile(runs.map((r) => r.d1Session1.ordersCompleted), 50),
    medianCashEarned: percentile(runs.map((r) => r.d1Session1.cashEarned), 50),
    medianStoryAct: percentile(runs.map((r) => r.d1Session1.storyAct), 50),
    medianFirstEnergyEmptyAtOrder: percentile(runs.map((r) => r.d1Session1.firstEnergyEmptyAtOrder), 50)
  };

  const milestoneSummary = {};
  const milestoneKeys = Object.keys(runs[0].milestones);
  for (const k of milestoneKeys) {
    const reached = runs.map((r) => r.milestones[k]).filter(Boolean);
    milestoneSummary[k] = {
      reachRatePct: Number(((reached.length / runs.length) * 100).toFixed(1)),
      medianDay: reached.length ? percentile(reached.map((x) => x.day), 50) : null,
      medianOrders: reached.length ? percentile(reached.map((x) => x.orders), 50) : null
    };
  }

  const boardHealth = {
    avgFreeCells: Number(mean(runs.map((r) => r.boardHealth.avgFreeCells)).toFixed(2)),
    boardChokeRatePct: Number(mean(runs.map((r) => r.boardHealth.boardChokeRatePct)).toFixed(2)),
    medianForcedRecycles: percentile(runs.map((r) => r.boardHealth.forcedRecycles), 50),
    toxicOrderRatePct: Number(mean(runs.map((r) => r.boardHealth.toxicOrderRatePct)).toFixed(2))
  };

  const economyBalance = {
    medianOrderCash: percentile(runs.map((r) => r.economyBalance.medianOrderCash), 50),
    p95OrderCash: percentile(runs.map((r) => r.economyBalance.p95OrderCash), 50),
    orderToBranchB2Ratio: Number(mean(runs.map((r) => r.economyBalance.orderToBranchB2Ratio)).toFixed(1)),
    orderToTopOutfitRatio: Number(mean(runs.map((r) => r.economyBalance.orderToTopOutfitRatio)).toFixed(1)),
    cashSourceShare: {
      ordersPct: Number(mean(runs.map((r) => r.economyBalance.cashSourceShare.ordersPct)).toFixed(1)),
      storyPct: Number(mean(runs.map((r) => r.economyBalance.cashSourceShare.storyPct)).toFixed(1)),
      offlinePct: Number(mean(runs.map((r) => r.economyBalance.cashSourceShare.offlinePct)).toFixed(1)),
      fakePct: Number(mean(runs.map((r) => r.economyBalance.cashSourceShare.fakePct)).toFixed(1))
    }
  };

  return {
    id: persona.id,
    label: persona.label,
    runsCount: runs.length,
    softlockCount: softlocks,
    unfulfillableOrderCount: unfulfillable,
    storyCompletionRatePct: Number(((completedCount / runs.length) * 100).toFixed(1)),
    medianTotalOrders14d: percentile(runs.map((r) => r.ordersCompleted), 50),
    medianFinalCash14d: percentile(runs.map((r) => r.finalCash), 50),
    d1Session1: d1,
    progressionDays: milestoneSummary,
    boardHealth,
    economyBalance
  };
}

async function main() {
  const outArg = process.argv.find((a) => a.startsWith('--out='));
  const runsArg = process.argv.find((a) => a.startsWith('--runs='));
  const outPath = outArg
    ? path.resolve(process.cwd(), outArg.slice(6))
    : path.join(__dirname, 'runs', 'latest', 'economy_sim.json');
  const runsPerPersona = runsArg ? Math.max(10, Number(runsArg.slice(7))) : 100;

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const gsMod = await loadRealGameStateModule();

  const personasReport = {};
  let totalRuns = 0;
  let totalSoftlocks = 0;
  let totalUnfulfillable = 0;
  const allActions = [];

  for (let pi = 0; pi < PERSONAS.length; pi++) {
    const persona = PERSONAS[pi];
    const runs = [];
    for (let i = 1; i <= runsPerPersona; i++) {
      const seed = 20000 + pi * 5000 + i * 37;
      const res = runPersonaPlaythrough(gsMod, persona, seed);
      runs.push(res);
      allActions.push(res.actions);
    }
    const summary = summarizePersona(persona, runs);
    personasReport[persona.id] = summary;
    totalRuns += runs.length;
    totalSoftlocks += summary.softlockCount;
    totalUnfulfillable += summary.unfulfillableOrderCount;
  }

  // Design Health Alerts based on real GameState telemetry
  const designAlerts = [];
  const f2p = personasReport.f2p_casual;
  const ad = personasReport.ad_engaged;

  if (f2p.d1Session1.medianOrders < 2) {
    designAlerts.push({
      severity: 'FAIL',
      code: 'd1_session1_too_shallow',
      detail: `F2P Session 1 completes only ${f2p.d1Session1.medianOrders} orders on initial 100 energy.`
    });
  }
  if (f2p.boardHealth.boardChokeRatePct > 25) {
    designAlerts.push({
      severity: 'WARN',
      code: 'board_choke_high',
      detail: `F2P board has <=5 free cells on ${f2p.boardHealth.boardChokeRatePct}% of turns (median forced recycles=${f2p.boardHealth.medianForcedRecycles}).`
    });
  }
  if (ad.boardHealth.toxicOrderRatePct > 20) {
    designAlerts.push({
      severity: 'WARN',
      code: 'toxic_orders_frequent',
      detail: `${ad.boardHealth.toxicOrderRatePct}% of generated orders require >25 energy each.`
    });
  }
  if (f2p.economyBalance.orderToBranchB2Ratio > 60) {
    designAlerts.push({
      severity: 'WARN',
      code: 'pricing_disconnect_orders_vs_sinks',
      detail: `Median order pays ${f2p.economyBalance.medianOrderCash} cash while Branch 2 costs 150K (${f2p.economyBalance.orderToBranchB2Ratio}x median orders) and orders contribute only ${f2p.economyBalance.cashSourceShare.ordersPct}% of cash vs ${f2p.economyBalance.cashSourceShare.offlinePct}% offline.`
    });
  }
  if (f2p.progressionDays.branch_b4_2500K.reachRatePct < 50) {
    designAlerts.push({
      severity: 'WARN',
      code: 'f2p_14d_endgame_unreachable',
      detail: `Only ${f2p.progressionDays.branch_b4_2500K.reachRatePct}% of F2P players unlock Branch 4 (2.5M) within 14 days.`
    });
  }
  if (f2p.d1Session1.medianStoryAct < 3) {
    designAlerts.push({
      severity: 'WARN',
      code: 'f2p_d1_story_pace_slow',
      detail: `F2P Session 1 reaches only Story Act ${f2p.d1Session1.medianStoryAct}.`
    });
  }

  const hasFail = totalSoftlocks > 0 || totalUnfulfillable > 0 || designAlerts.some((a) => a.severity === 'FAIL');
  const hasWarn = designAlerts.some((a) => a.severity === 'WARN');
  const status = hasFail ? 'FAIL' : hasWarn ? 'WARN' : 'PASS';

  const report = {
    status,
    engine: 'real_GameState.ts_esbuild_bundle',
    numRuns: totalRuns,
    runsPerPersona,
    softlockCount: totalSoftlocks,
    unfulfillableOrderCount: totalUnfulfillable,
    storyCompletionRatePct: ad.storyCompletionRatePct,
    medianTotalActions: percentile(allActions, 50),
    personas: personasReport,
    designAlerts
  };

  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(`=== Real GameState Economy & D1 Simulation (${status}) ===`);
  console.log(
    `TotalRuns=${totalRuns} (${runsPerPersona}x3 personas) | softlocks=${totalSoftlocks} | unfulfillable=${totalUnfulfillable} | alerts=${designAlerts.length}`
  );
  for (const p of Object.values(personasReport)) {
    console.log(
      `  [${p.id}] D1_Sess1_Orders=${p.d1Session1.medianOrders}, MedOrderCash=${p.economyBalance.medianOrderCash}, OrdersShare=${p.economyBalance.cashSourceShare.ordersPct}%, OfflineShare=${p.economyBalance.cashSourceShare.offlinePct}%, Choke=${p.boardHealth.boardChokeRatePct}%, Act15Reach=${p.storyCompletionRatePct}%`
    );
  }
  for (const al of designAlerts) {
    console.log(`  [${al.severity}] ${al.code}: ${al.detail}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
