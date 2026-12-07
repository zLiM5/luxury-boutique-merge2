import {
  GachaPullOutcome,
  GachaPullResultItem,
  SaveState,
  StaffGachaState,
  StaffMeta,
  StaffOwnedState,
  StaffRarity
} from './types';

export const SINGLE_CASH_COST = 12000;
export const FIVE_CASH_COST = 55000;
export const DAILY_AD_PULL_LIMIT = 3;

export const SR_PITY_LIMIT = 10;
export const SSR_PITY_LIMIT = 40;
export const SSR_SOFT_PITY_START = 30;
export const SSR_SOFT_PITY_STEP = 0.08;

export const BASE_RATES: Record<StaffRarity, number> = {
  R: 0.70,
  SR: 0.25,
  SSR: 0.05
};

export const MAX_STAFF_STAR = 5;
export const STAR_MULTS = [1.0, 1.2, 1.45, 1.75, 2.1] as const;
/** 当前星级升到下一星所需碎片（下标 = 当前星级 1..4） */
export const STAR_UP_SHARDS = [0, 20, 40, 80, 120] as const;

export const DUPE_SHARDS: Record<StaffRarity, number> = {
  R: 10,
  SR: 20,
  SSR: 30
};

export const OVERFLOW_MEDALS: Record<StaffRarity, number> = {
  R: 10,
  SR: 40,
  SSR: 120
};

export const MEDAL_UNLOCK_COST: Record<StaffRarity, number> = {
  R: 30,
  SR: 60,
  SSR: 120
};

export const MEDAL_SHARD_PACK_COST: Record<StaffRarity, number> = {
  R: 15,
  SR: 30,
  SSR: 60
};

export const MEDAL_SHARD_PACK_SIZE = 10;

export function getTodayDateKey(now = Date.now()): string {
  const d = new Date(now);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function createDefaultGachaState(): StaffGachaState {
  return {
    tickets: 0,
    medals: 0,
    pitySr: 0,
    pitySsr: 0,
    totalPulls: 0,
    ssrPulledCount: 0,
    lastFreeDate: '',
    adPullsDate: '',
    adPullsToday: 0
  };
}

export function syncDailyCounters(gacha: StaffGachaState, now = Date.now()) {
  const today = getTodayDateKey(now);
  if (gacha.adPullsDate !== today) {
    gacha.adPullsDate = today;
    gacha.adPullsToday = 0;
  }
}

export function hasDailyFreePull(gacha: StaffGachaState, now = Date.now()): boolean {
  return gacha.lastFreeDate !== getTodayDateKey(now);
}

export function getRemainingAdPulls(gacha: StaffGachaState, now = Date.now()): number {
  const today = getTodayDateKey(now);
  const used = gacha.adPullsDate === today ? gacha.adPullsToday : 0;
  return Math.max(0, DAILY_AD_PULL_LIMIT - used);
}

export function getStaffStarMult(star: number): number {
  const idx = Math.max(0, Math.min(MAX_STAFF_STAR - 1, Math.round(star) - 1));
  return STAR_MULTS[idx];
}

export function getNextStarShardCost(star: number): number | null {
  if (star >= MAX_STAFF_STAR || star < 1) return null;
  return STAR_UP_SHARDS[star] ?? null;
}

export function canUpgradeStaff(roster: Record<string, StaffOwnedState>, staffId: string): boolean {
  const owned = roster[staffId];
  if (!owned) return false;
  const need = getNextStarShardCost(owned.star);
  return need !== null && owned.shards >= need;
}

export function countUpgradeableStaff(roster: Record<string, StaffOwnedState>): number {
  let count = 0;
  for (const id of Object.keys(roster)) {
    if (canUpgradeStaff(roster, id)) count += 1;
  }
  return count;
}

export interface PullCostPreview {
  payType: 'free' | 'ad' | 'ticket' | 'cash';
  ticketCost: number;
  cashCost: number;
  affordable: boolean;
}

export function getPullCostPreview(
  state: SaveState,
  count: 1 | 5,
  mode: 'normal' | 'ad' = 'normal',
  now = Date.now()
): PullCostPreview {
  const gacha = state.staffGacha;
  if (mode === 'ad') {
    const rem = getRemainingAdPulls(gacha, now);
    return { payType: 'ad', ticketCost: 0, cashCost: 0, affordable: count === 1 && rem > 0 };
  }
  if (count === 1 && hasDailyFreePull(gacha, now) && gacha.tickets <= 0) {
    return { payType: 'free', ticketCost: 0, cashCost: 0, affordable: true };
  }
  if (count === 1 && gacha.tickets >= 1) {
    return { payType: 'ticket', ticketCost: 1, cashCost: 0, affordable: true };
  }
  if (count === 1 && hasDailyFreePull(gacha, now)) {
    return { payType: 'free', ticketCost: 0, cashCost: 0, affordable: true };
  }
  if (count === 5 && gacha.tickets >= 5) {
    return { payType: 'ticket', ticketCost: 5, cashCost: 0, affordable: true };
  }
  const cashCost = count === 5 ? FIVE_CASH_COST : SINGLE_CASH_COST;
  return {
    payType: 'cash',
    ticketCost: 0,
    cashCost,
    affordable: state.cash >= cashCost
  };
}

function getSsrRateForPull(pitySsrBefore: number): number {
  const nextPullNum = pitySsrBefore + 1;
  if (nextPullNum >= SSR_PITY_LIMIT) return 1.0;
  if (nextPullNum > SSR_SOFT_PITY_START) {
    const extra = (nextPullNum - SSR_SOFT_PITY_START) * SSR_SOFT_PITY_STEP;
    return Math.min(1.0, BASE_RATES.SSR + extra);
  }
  return BASE_RATES.SSR;
}

function rollRarity(
  pitySrBefore: number,
  pitySsrBefore: number,
  forceSrPlus: boolean,
  rng: () => number
): StaffRarity {
  const ssrProb = getSsrRateForPull(pitySsrBefore);
  const r = rng();
  if (r < ssrProb) return 'SSR';

  const hitSrPity = pitySrBefore + 1 >= SR_PITY_LIMIT || forceSrPlus;
  if (hitSrPity) {
    return 'SR';
  }
  if (r < ssrProb + BASE_RATES.SR) return 'SR';
  return 'R';
}

function pickWeightedStaff(
  pool: StaffMeta[],
  roster: Record<string, StaffOwnedState>,
  rarity: StaffRarity,
  ssrPulledCount: number,
  rng: () => number
): StaffMeta {
  const candidates = pool.filter((s) => s.rarity === rarity);
  if (candidates.length === 0) return pool[0];

  const unowned = candidates.filter((s) => !roster[s.id]);
  if (rarity === 'SSR' && ssrPulledCount < 2 && unowned.length > 0) {
    return unowned[Math.floor(rng() * unowned.length)];
  }

  const weights = candidates.map((s) => (rarity === 'SSR' && !roster[s.id] ? 2 : 1));
  const totalW = weights.reduce((a, b) => a + b, 0);
  let cursor = rng() * totalW;
  for (let i = 0; i < candidates.length; i++) {
    cursor -= weights[i];
    if (cursor <= 0) return candidates[i];
  }
  return candidates[candidates.length - 1];
}

export function syncHiredStaffList(state: SaveState) {
  state.hiredStaff = Object.keys(state.staffRoster);
}

/** 原子执行一次单抽或五连抽：校验、扣费、按保底与防歪抽取并结算碎片/金章 */
export function executeStaffPull(
  state: SaveState,
  staffList: StaffMeta[],
  count: 1 | 5,
  mode: 'normal' | 'ad' = 'normal',
  rng: () => number = Math.random,
  now = Date.now()
): GachaPullOutcome {
  if (count !== 1 && count !== 5) {
    return {
      ok: false,
      reason: 'invalid_count',
      results: [],
      pitySrAfter: state.staffGacha.pitySr,
      pitySsrAfter: state.staffGacha.pitySsr
    };
  }

  syncDailyCounters(state.staffGacha, now);
  const preview = getPullCostPreview(state, count, mode, now);

  if (!preview.affordable) {
    return {
      ok: false,
      reason: mode === 'ad' ? 'no_ad_left' : 'insufficient_funds',
      results: [],
      pitySrAfter: state.staffGacha.pitySr,
      pitySsrAfter: state.staffGacha.pitySsr
    };
  }

  // 扣减对应资源（优先邀约函，其次每日免费/广告，最后钞票）
  const gacha = state.staffGacha;
  if (preview.payType === 'ad') {
    gacha.adPullsToday += 1;
  } else if (preview.payType === 'free') {
    gacha.lastFreeDate = getTodayDateKey(now);
  } else if (preview.payType === 'ticket') {
    gacha.tickets -= preview.ticketCost;
  } else if (preview.payType === 'cash') {
    state.cash -= preview.cashCost;
  }

  const results: GachaPullResultItem[] = [];
  let hasSrPlusInBatch = false;

  for (let i = 0; i < count; i++) {
    let picked: StaffMeta | undefined;

    // 新手首抽确定性剧本：第 1 次单抽必出小陆（资深鉴定师）
    if (gacha.totalPulls === 0 && count === 1) {
      picked = staffList.find((s) => s.id === 'xiaolu') || staffList[0];
      gacha.pitySr += 1;
      gacha.pitySsr += 1;
    } else {
      const forceBatchSr = count === 5 && i === 4 && !hasSrPlusInBatch;
      const rarity = rollRarity(gacha.pitySr, gacha.pitySsr, forceBatchSr, rng);
      picked = pickWeightedStaff(staffList, state.staffRoster, rarity, gacha.ssrPulledCount, rng);

      if (rarity === 'SSR') {
        gacha.pitySsr = 0;
        gacha.pitySr = 0;
        gacha.ssrPulledCount += 1;
        hasSrPlusInBatch = true;
      } else if (rarity === 'SR') {
        gacha.pitySr = 0;
        gacha.pitySsr += 1;
        hasSrPlusInBatch = true;
      } else {
        gacha.pitySr += 1;
        gacha.pitySsr += 1;
      }
    }

    gacha.totalPulls += 1;

    const existing = state.staffRoster[picked.id];
    let isNew = false;
    let shardsGained = 0;
    let medalsGained = 0;
    const starBefore = existing ? existing.star : 0;

    if (!existing) {
      isNew = true;
      state.staffRoster[picked.id] = { star: 1, shards: 0 };
    } else if (existing.star < MAX_STAFF_STAR) {
      shardsGained = DUPE_SHARDS[picked.rarity];
      existing.shards += shardsGained;
    } else {
      medalsGained = OVERFLOW_MEDALS[picked.rarity];
      gacha.medals += medalsGained;
    }

    const after = state.staffRoster[picked.id];
    results.push({
      staff: picked,
      isNew,
      shardsGained,
      medalsGained,
      starBefore,
      starAfter: after.star,
      shardsAfter: after.shards,
      canUpgradeAfter: canUpgradeStaff(state.staffRoster, picked.id)
    });
  }

  syncHiredStaffList(state);

  return {
    ok: true,
    payType: preview.payType,
    cashSpent: preview.cashCost,
    ticketsSpent: preview.ticketCost,
    results,
    pitySrAfter: gacha.pitySr,
    pitySsrAfter: gacha.pitySsr
  };
}

export function upgradeStaffStar(
  state: SaveState,
  staffId: string
): { ok: boolean; newStar: number; costShards: number } {
  const owned = state.staffRoster[staffId];
  if (!owned) return { ok: false, newStar: 0, costShards: 0 };
  const cost = getNextStarShardCost(owned.star);
  if (cost === null || owned.shards < cost) {
    return { ok: false, newStar: owned.star, costShards: cost ?? 0 };
  }
  owned.shards -= cost;
  owned.star += 1;
  return { ok: true, newStar: owned.star, costShards: cost };
}

export function redeemStaffWithMedals(
  state: SaveState,
  staffList: StaffMeta[],
  staffId: string
): { ok: boolean; mode: 'unlock' | 'shards'; medalsSpent: number; shardsAdded: number } {
  const meta = staffList.find((s) => s.id === staffId);
  if (!meta) return { ok: false, mode: 'unlock', medalsSpent: 0, shardsAdded: 0 };

  const owned = state.staffRoster[staffId];
  if (!owned) {
    const cost = MEDAL_UNLOCK_COST[meta.rarity];
    if (state.staffGacha.medals < cost) {
      return { ok: false, mode: 'unlock', medalsSpent: cost, shardsAdded: 0 };
    }
    state.staffGacha.medals -= cost;
    state.staffRoster[staffId] = { star: 1, shards: 0 };
    syncHiredStaffList(state);
    return { ok: true, mode: 'unlock', medalsSpent: cost, shardsAdded: 0 };
  }

  if (owned.star >= MAX_STAFF_STAR) {
    return { ok: false, mode: 'shards', medalsSpent: 0, shardsAdded: 0 };
  }

  const packCost = MEDAL_SHARD_PACK_COST[meta.rarity];
  if (state.staffGacha.medals < packCost) {
    return { ok: false, mode: 'shards', medalsSpent: packCost, shardsAdded: 0 };
  }
  state.staffGacha.medals -= packCost;
  owned.shards += MEDAL_SHARD_PACK_SIZE;
  return { ok: true, mode: 'shards', medalsSpent: packCost, shardsAdded: MEDAL_SHARD_PACK_SIZE };
}
