import chainsRaw from '../data/chains.json';
import storyRaw from '../data/story_chapters.json';
import staffRaw from '../data/staff.json';
import branchesRaw from '../data/branches.json';
import ordersRaw from '../data/orders.json';
import { platform } from '../sdk/PlatformAdapter';
import outfitsRaw from '../data/outfits.json';
import {
  canUpgradeStaff,
  countUpgradeableStaff,
  createDefaultGachaState,
  executeStaffPull,
  getStaffStarMult,
  hasDailyFreePull,
  redeemStaffWithMedals,
  syncHiredStaffList,
  upgradeStaffStar
} from './StaffGachaEngine';
import {
  BranchMeta,
  CellData,
  ChainItemMeta,
  ChainKey,
  CustomerOrder,
  GachaPullOutcome,
  GeneratorMeta,
  OutfitMeta,
  SaveState,
  StaffMeta,
  StaffOwnedState,
  StoryChapter,
  TutorialStep,
  UnlockFeatureKey
} from './types';

export const COLS = 7;
export const ROWS = 9;
export const GRID_SIZE = COLS * ROWS;
export const MAX_BRANCH_LV = 5;
export const MAX_ONLINE_LV = 15;
const SAVE_KEY = 'luxury_boss_merge2_v6_save';
const LEGACY_SAVE_KEYS = ['luxury_boss_merge2_v5_save', 'luxury_boss_merge2_v4_save'];

export const GENERATORS = chainsRaw.generators as GeneratorMeta[];
export const CHAINS = chainsRaw.chains as Record<ChainKey, ChainItemMeta[]>;
export const STORY_CHAPTERS = storyRaw as StoryChapter[];
export const STAFF_LIST = staffRaw as StaffMeta[];
export const BRANCH_LIST = branchesRaw as BranchMeta[];
export const CUSTOMERS = ordersRaw as { id: string; avatar: string; name: string; quote: string }[];
export const OUTFIT_LIST = outfitsRaw as OutfitMeta[];
export const DEFAULT_OWNED_OUTFITS = OUTFIT_LIST.filter(o => o.cost <= 0).map(o => o.id);

export function getOutfitMeta(id?: string): OutfitMeta {
  return OUTFIT_LIST.find(o => o.id === id) || OUTFIT_LIST[0];
}

export const ALL_FEATURES: UnlockFeatureKey[] = [
  'lobby',
  'renovate',
  'story',
  'staff',
  'vault',
  'offline',
  'wardrobe',
  'online',
  'branch'
];

export const CHAPTER_FEATURE_UNLOCKS: { storyIdx: number; feature: UnlockFeatureKey; actLabel: string }[] = [
  { storyIdx: 2, feature: 'staff', actLabel: '第 1-1 幕' },
  { storyIdx: 3, feature: 'vault', actLabel: '第 1-2 幕' },
  { storyIdx: 4, feature: 'offline', actLabel: '第一章（1-3）' },
  { storyIdx: 4, feature: 'wardrobe', actLabel: '第一章（1-3）' },
  { storyIdx: 7, feature: 'online', actLabel: '第二章（2-3）' },
  { storyIdx: 10, feature: 'branch', actLabel: '第三章（3-3）' }
];

export const FEATURE_UNLOCK_META: Record<UnlockFeatureKey, { name: string; lockHint: string; unlockDesc: string }> = {
  lobby: {
    name: '店铺大堂',
    lockHint: '完成棋盘首单与打假后解锁',
    unlockDesc: '返回 2.5D 实景店铺，消耗口碑星星点亮展柜与装修！'
  },
  renovate: {
    name: '实景翻修',
    lockHint: '进入店铺大堂后解锁',
    unlockDesc: '点亮名包展柜、香槟吧台与水晶吊灯，让档口蜕变顶奢沙龙！'
  },
  story: {
    name: '大女主短剧任务',
    lockHint: '完成首次大堂翻修后解锁',
    unlockDesc: '追更 5 章逆袭短剧，解锁专属店铺风格与巨额启动资金！'
  },
  staff: {
    name: '精英店员招募',
    lockHint: '完成第 1-1 幕短剧后解锁',
    unlockDesc: '招募鉴定师、高定买手与主播站岗大堂，直接赋能棋盘爆率与订单溢价！'
  },
  vault: {
    name: '真皮二奢保险柜',
    lockHint: '完成第 1-2 幕短剧后解锁',
    unlockDesc: '拥有 6 格专属收纳空间，高阶孤品随存随取不占棋盘！'
  },
  offline: {
    name: '离线挂机收益',
    lockHint: '通关第一章（1-3）后解锁',
    unlockDesc: '店铺 24 小时自动收包盈利，上线即可 3 倍暴击领取！'
  },
  wardrobe: {
    name: '高定衣帽间',
    lockHint: '通关第一章（1-3）后解锁',
    unlockDesc: '解锁 BOSS 镇场高定战袍，穿戴与收藏均可叠加订单溢价与涨粉加成！'
  },
  online: {
    name: '线上抖音直播间',
    lockHint: '通关第二章（2-3）后解锁',
    unlockDesc: '升级直播间提升全局订单倍率，开启 10 秒爆单秒杀专场！'
  },
  branch: {
    name: '全国连锁分店版图',
    lockHint: '通关第三章（3-3）后解锁',
    unlockDesc: '扩张 CBD 买手店、名表珠宝店与外滩沙龙，解锁全新顶奢生成器！'
  }
};

export function getGeneratorMeta(id: string): GeneratorMeta {
  return GENERATORS.find(g => g.id === id) || GENERATORS[0];
}

export function getItemMeta(chain: ChainKey, lv: number): ChainItemMeta {
  const arr = CHAINS[chain];
  return arr[Math.min(Math.max(lv - 1, 0), arr.length - 1)];
}

/** 紧凑手游货币格式（对标概念图 128.5K / 8,500） */
export function formatCash(num: number): string {
  const n = Math.round(num);
  if (n >= 1000000) return (n / 1000000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 10000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'K';
  return n.toLocaleString('en-US');
}

/** 订单卡片紧凑奖励数字（1:1 真实入账金币，绝无倍率偏差！） */
export function formatOrderReward(num: number): string {
  const n = Math.max(50, Math.round(num));
  if (n >= 10000) return '+' + (n / 1000).toFixed(1).replace(/\.0$/, '') + 'K';
  return '+' + n.toLocaleString('en-US');
}

export class GameStateManager {
  public state: SaveState;
  private listeners: Set<() => void> = new Set();

  constructor() {
    this.state = this.loadOrCreate();
    this.applyOfflineProgress();
  }

  public subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  public notify() {
    this.save();
    this.listeners.forEach(fn => fn());
  }

  /** 完全重置存档：清空本地存储，回到 Lv.1 雨夜开局完整重玩新手引导 */
  public resetSave() {
    try {
      platform.removeItem(SAVE_KEY);
      LEGACY_SAVE_KEYS.forEach(k => platform.removeItem(k));
    } catch {
      // ignore storage errors
    }
    this.state = this.createInitialState();
    this.notify();
  }

  /** 跳过剩余新手引导，保留合理起步资产并开放当前阶段基础营业系统 */
  public skipTutorial(): boolean {
    const s = this.state;
    if (s.tutorialStep === 'completed') return false;

    s.introDone = true;
    s.tutorialStep = 'completed';
    s.maxOrderSlots = 3;
    s.claimedGraduation = true;
    s.cash = Math.max(s.cash, 12000);
    s.stars = Math.max(s.stars, 2);
    s.energy = Math.max(s.energy, 85);

    (['lobby', 'renovate', 'story', 'staff'] as UnlockFeatureKey[]).forEach(f => {
      if (!s.unlockedFeatures.includes(f)) s.unlockedFeatures.push(f);
    });

    this.ensureShoeGeneratorOnBoard();
    this.ensureOrderSlotCount();
    this.checkMilestoneUnlocks();
    this.notify();
    return true;
  }

  /** 切换至满系统演示档（便于评审/测试中后期玩法） */
  public applyDemoShowcaseState() {
    this.state = this.createDemoShowcaseState();
    this.notify();
  }

  public isFeatureUnlocked(key: UnlockFeatureKey): boolean {
    return this.state.unlockedFeatures.includes(key);
  }

  public unlockFeature(key: UnlockFeatureKey): boolean {
    if (this.state.unlockedFeatures.includes(key)) return false;
    this.state.unlockedFeatures.push(key);
    return true;
  }

  public isTutorialActive(): boolean {
    return this.state.tutorialStep !== 'completed';
  }

  public setTutorialStep(step: TutorialStep) {
    this.state.tutorialStep = step;
    if (step !== 'intro_drama') {
      this.state.introDone = true;
    }
  }

  /** 预判完成第 actId 幕后即将首次解锁的系统列表（用于结算卡预告） */
  public getFeaturesUnlockedAfterAct(actId: number): UnlockFeatureKey[] {
    const nextStoryIdx = Math.max(this.state.storyIdx, actId + 1);
    return CHAPTER_FEATURE_UNLOCKS
      .filter((item) => nextStoryIdx >= item.storyIdx && !this.state.unlockedFeatures.includes(item.feature))
      .map((item) => item.feature);
  }

  /** 严格按章节推进触发系统逐步解锁，避免前期信息过载，返回本次新解锁的功能列表 */
  public checkMilestoneUnlocks(): UnlockFeatureKey[] {
    const s = this.state;
    const newlyUnlocked: UnlockFeatureKey[] = [];

    for (const item of CHAPTER_FEATURE_UNLOCKS) {
      if (s.storyIdx >= item.storyIdx && !s.unlockedFeatures.includes(item.feature)) {
        s.unlockedFeatures.push(item.feature);
        newlyUnlocked.push(item.feature);
      }
    }
    return newlyUnlocked;
  }

  /** 确保订单数量与当前解锁槽位一致 */
  public ensureOrderSlotCount() {
    const s = this.state;
    while (s.orders.length < s.maxOrderSlots) {
      if (s.orders.length === 1 && s.ordersCompleted <= 2) {
        // 第 2 槽位首单给一只温和好合的 Lv.2 轻奢卡包
        s.orders.push(this.buildOrder([{ chain: 'bag', lv: 2 }], false));
      } else {
        s.orders.push(this.generateDynamicOrder());
      }
    }
  }

  /** 空投或补齐【高定鞋履箱】到黄金位（第 9 行第 5 列） */
  public ensureShoeGeneratorOnBoard(): number {
    const existsIdx = this.state.grid.findIndex(c => c && c.type === 'gen' && c.genId === 'gen_shoe');
    if (existsIdx !== -1) return existsIdx;

    const preferred = 8 * COLS + 4;
    if (!this.state.grid[preferred]) {
      this.state.grid[preferred] = { type: 'gen', genId: 'gen_shoe' };
      return preferred;
    }
    const empty = this.findNearestEmpty(preferred);
    if (empty !== -1) {
      this.state.grid[empty] = { type: 'gen', genId: 'gen_shoe' };
      return empty;
    }
    return -1;
  }

  private loadOrCreate(): SaveState {
    try {
      const raw = platform.getItem(SAVE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<SaveState>;
        if (parsed && Array.isArray(parsed.grid) && parsed.grid.length === GRID_SIZE) {
          return this.hydrateSave(parsed);
        }
      }
    } catch {
      // ignore corrupted save
    }
    return this.createInitialState();
  }

  private migrateLegacyCell(cell: CellData | null): CellData | null {
    if (!cell) return null;
    if (cell.type === 'gen' && cell.genId === 'gen_care') {
      return { ...cell, genId: 'gen_shoe' };
    }
    if ((cell.type === 'item' || cell.type === 'bubble') && (cell.chain as string) === 'care') {
      return { ...cell, chain: 'shoe' };
    }
    return cell;
  }

  private hydrateSave(parsed: Partial<SaveState>): SaveState {
    const base = this.createInitialState();
    const rawGrid = Array.isArray(parsed.grid) ? parsed.grid : base.grid;
    const rawStorage = Array.isArray(parsed.storage) ? parsed.storage : Array(6).fill(null);
    const rawOrders = Array.isArray(parsed.orders) && parsed.orders.length > 0 ? parsed.orders : base.orders;
    const validOutfitIds = new Set(OUTFIT_LIST.map(o => o.id));
    const parsedOwned = Array.isArray(parsed.ownedOutfits) ? parsed.ownedOutfits : [];
    const ownedOutfits = Array.from(
      new Set([...DEFAULT_OWNED_OUTFITS, ...parsedOwned.filter(id => validOutfitIds.has(id))])
    );
    const bossOutfit =
      typeof parsed.bossOutfit === 'string' && ownedOutfits.includes(parsed.bossOutfit)
        ? parsed.bossOutfit
        : 'suit';

    const mergedGrid = rawGrid.map(c => this.migrateLegacyCell(c));
    const mergedStorage = rawStorage.map(c => this.migrateLegacyCell(c));
    const initialDiscovered = this.collectUnlockedItemKeys(mergedGrid, mergedStorage);
    const parsedDiscovered = Array.isArray(parsed.discoveredItems)
      ? parsed.discoveredItems
      : initialDiscovered;
    const discoveredItems = Array.from(new Set([...parsedDiscovered, ...initialDiscovered]));
    const claimedCodexRewards = Array.isArray(parsed.claimedCodexRewards)
      ? parsed.claimedCodexRewards
      : Array.from(new Set(initialDiscovered));

    const parsedHired = Array.isArray(parsed.hiredStaff) ? parsed.hiredStaff : [];
    const validStaffIds = new Set(STAFF_LIST.map((st) => st.id));
    const staffRoster: Record<string, StaffOwnedState> = {};
    if (parsed.staffRoster && typeof parsed.staffRoster === 'object') {
      for (const [id, info] of Object.entries(parsed.staffRoster)) {
        if (!validStaffIds.has(id) || !info || typeof info !== 'object') continue;
        staffRoster[id] = {
          star: Math.max(1, Math.min(5, Math.round(Number(info.star) || 1))),
          shards: Math.max(0, Math.round(Number(info.shards) || 0))
        };
      }
    } else {
      parsedHired.forEach((id) => {
        if (validStaffIds.has(id) && !staffRoster[id]) {
          staffRoster[id] = { star: 1, shards: 0 };
        }
      });
    }

    const defaultGacha = createDefaultGachaState();
    const parsedGacha = parsed.staffGacha && typeof parsed.staffGacha === 'object' ? parsed.staffGacha : {};
    const staffGacha = {
      ...defaultGacha,
      ...parsedGacha,
      tickets: Math.max(0, Math.round(Number((parsedGacha as typeof defaultGacha).tickets) || 0)),
      medals: Math.max(0, Math.round(Number((parsedGacha as typeof defaultGacha).medals) || 0)),
      pitySr: Math.max(0, Math.min(9, Math.round(Number((parsedGacha as typeof defaultGacha).pitySr) || 0))),
      pitySsr: Math.max(0, Math.min(39, Math.round(Number((parsedGacha as typeof defaultGacha).pitySsr) || 0))),
      totalPulls: Math.max(0, Math.round(Number((parsedGacha as typeof defaultGacha).totalPulls) || 0)),
      ssrPulledCount: Math.max(0, Math.round(Number((parsedGacha as typeof defaultGacha).ssrPulledCount) || 0)),
      adPullsToday: Math.max(0, Math.round(Number((parsedGacha as typeof defaultGacha).adPullsToday) || 0))
    };

    const merged: SaveState = {
      ...base,
      ...parsed,
      builtFurniture: Array.isArray(parsed.builtFurniture) ? parsed.builtFurniture : [],
      staffRoster,
      staffGacha,
      hiredStaff: Object.keys(staffRoster),
      unlockedBranches: Array.isArray(parsed.unlockedBranches) && parsed.unlockedBranches.length > 0 ? parsed.unlockedBranches : ['b1'],
      branchLevels: (() => {
        const raw = parsed.branchLevels && typeof parsed.branchLevels === 'object' ? { ...parsed.branchLevels } : {};
        const branches = Array.isArray(parsed.unlockedBranches) && parsed.unlockedBranches.length > 0 ? parsed.unlockedBranches : ['b1'];
        branches.forEach((id) => {
          if (!raw[id] || raw[id] < 1) raw[id] = 1;
        });
        return raw;
      })(),
      unlockedFeatures: Array.isArray(parsed.unlockedFeatures) ? parsed.unlockedFeatures : [],
      grid: mergedGrid,
      storage: mergedStorage,
      orders: rawOrders.map(o => ({
        ...o,
        reqs: o.reqs.map(r => ((r.chain as string) === 'care' ? { ...r, chain: 'shoe' as ChainKey } : r))
      })),
      tutorialStep: parsed.tutorialStep || (parsed.introDone ? 'completed' : 'intro_drama'),
      tutorialGenTaps: typeof parsed.tutorialGenTaps === 'number' ? parsed.tutorialGenTaps : 0,
      maxOrderSlots: typeof parsed.maxOrderSlots === 'number' ? parsed.maxOrderSlots : 3,
      claimedGraduation: !!parsed.claimedGraduation,
      bossOutfit,
      ownedOutfits,
      discoveredItems,
      claimedCodexRewards
    };
    const staffEnergyCap = STAFF_LIST.filter((st) => st.effectType === 'maxEnergy').reduce((acc, st) => {
      const owned = merged.staffRoster[st.id];
      return owned ? acc + st.effectVal * getStaffStarMult(owned.star) : acc;
    }, 0);
    merged.maxEnergy = Math.max(merged.maxEnergy, 100 + Math.min(150, Math.round(staffEnergyCap)));
    for (const item of CHAPTER_FEATURE_UNLOCKS) {
      if (merged.storyIdx >= item.storyIdx && !merged.unlockedFeatures.includes(item.feature)) {
        merged.unlockedFeatures.push(item.feature);
      }
    }
    return merged;
  }

  /** 真正的 Day-1 白手起家新手初始状态（从 Lv.1 雨夜破档口开始，零视觉压迫感） */
  private createInitialState(): SaveState {
    const grid: (CellData | null)[] = Array(GRID_SIZE).fill(null);

    // 1. 四角与上方尘封木箱（6格精简布局，保证前期棋盘呼吸感；格17紧邻格24蛛网卡包）
    const crateSeeds: [number, ChainKey, number][] = [
      [0, 'bag', 3], [6, 'acc', 2],
      [2 * COLS + 3, 'bag', 2], // idx 17：第 2 步破蛛网时同步震碎的示范木箱！
      [49, 'bag', 4],
      [56, 'bag', 5], [62, 'bag', 5]
    ];
    crateSeeds.forEach(([idx, chain, lv]) => {
      grid[idx] = { type: 'item', chain, lv, locked: true, crate: true };
    });

    // 2. 蛛网金锁单品（idx 24 正好是第 2 步要拖拽合并破锁的 Lv.2 轻奢卡包！）
    const cobwebSeeds: [number, ChainKey, number][] = [
      [1, 'bag', 2],
      [5, 'acc', 2],
      [3 * COLS + 3, 'bag', 2], // idx 24：第 2 步破锁升级为 Lv.3 蔻驰小托特！
      [57, 'shoe', 2],
      [61, 'acc', 2]
    ];
    cobwebSeeds.forEach(([idx, chain, lv]) => {
      grid[idx] = { type: 'item', chain, lv, locked: true, crate: false };
    });

    // 3. 初始仅 1 个【二奢进货箱】位于底部黄金左中位（高定鞋履箱于第 10 步空投解锁！）
    grid[8 * COLS + 2] = { type: 'gen', genId: 'gen_bag' };

    // 4. 棋盘中央高光成对 Lv.1 帆布防尘袋（第 1 步直接拖拽合成 Lv.2！）
    grid[4 * COLS + 2] = { type: 'item', chain: 'bag', lv: 1 }; // idx 30
    grid[4 * COLS + 3] = { type: 'item', chain: 'bag', lv: 1 }; // idx 31

    // 5. 第 5 步教学用的 1 只紫光假货刺客（清晰立在右侧视野中）
    grid[3 * COLS + 5] = { type: 'fake' }; // idx 26

    // 6. 开局仅 1 位首单顾客：需求 Lv.3 蔻驰小托特（第 2 步合成完成即刻绿勾交付！）
    const orders: CustomerOrder[] = [
      this.buildOrderWithCustomer(0, [{ chain: 'bag', lv: 3 }], false)
    ];
    orders[0].cash = 350;
    orders[0].stars = 1;

    return {
      introDone: false,
      tutorialStep: 'intro_drama',
      tutorialGenTaps: 0,
      claimedGraduation: false,
      unlockedFeatures: [],
      maxOrderSlots: 1,
      level: 1,
      cash: 1500,
      gems: 50,
      stars: 0,
      energy: 100,
      maxEnergy: 100,
      fans: 0,
      onlineLv: 1,
      offlineCash: 0,
      lastSavedAt: Date.now(),
      storyIdx: 0,
      currentBranchId: 'b1',
      shopBg: 'scenes/bg_shop1_ruin.webp',
      shopSign: '林晚的城中村小档口',
      genClicks: 0,
      ordersCompleted: 0,
      hiredStaff: [],
      staffRoster: {},
      staffGacha: createDefaultGachaState(),
      unlockedBranches: ['b1'],
      branchLevels: { b1: 1 },
      builtFurniture: [],
      grid,
      storage: Array(6).fill(null),
      storageCap: 6,
      orders,
      bossOutfit: 'suit',
      ownedOutfits: [...DEFAULT_OWNED_OUTFITS],
      discoveredItems: ['bag:1'],
      claimedCodexRewards: ['bag:1']
    };
  }

  /** 满系统体验档（保留原概念图级全要素中后期展示，方便随时切换体验） */
  private createDemoShowcaseState(): SaveState {
    const grid: (CellData | null)[] = Array(GRID_SIZE).fill(null);

    const crateSeeds: [number, ChainKey, number][] = [
      [0, 'bag', 3], [6, 'acc', 2],
      [7, 'shoe', 2], [13, 'bag', 3],
      [49, 'bag', 4], [55, 'shoe', 3],
      [56, 'bag', 5], [62, 'bag', 5]
    ];
    crateSeeds.forEach(([idx, chain, lv]) => {
      grid[idx] = { type: 'item', chain, lv, locked: true, crate: true };
    });

    const cobwebSeeds: [number, ChainKey, number][] = [
      [1, 'bag', 2], [5, 'bag', 3],
      [57, 'shoe', 2], [61, 'acc', 2]
    ];
    cobwebSeeds.forEach(([idx, chain, lv]) => {
      grid[idx] = { type: 'item', chain, lv, locked: true, crate: false };
    });

    grid[8 * COLS + 2] = { type: 'gen', genId: 'gen_bag' };
    grid[8 * COLS + 4] = { type: 'gen', genId: 'gen_shoe' };

    grid[4 * COLS + 2] = { type: 'item', chain: 'bag', lv: 4 };
    grid[4 * COLS + 3] = { type: 'item', chain: 'bag', lv: 4 };

    grid[0 * COLS + 2] = { type: 'item', chain: 'bag', lv: 3 };
    grid[0 * COLS + 3] = { type: 'item', chain: 'bag', lv: 2 };
    grid[0 * COLS + 4] = { type: 'item', chain: 'bag', lv: 1 };
    grid[1 * COLS + 2] = { type: 'item', chain: 'shoe', lv: 2 };
    grid[1 * COLS + 4] = { type: 'item', chain: 'acc', lv: 2 };
    grid[2 * COLS + 5] = { type: 'fake' };
    grid[6 * COLS + 5] = { type: 'item', chain: 'acc', lv: 1 };
    grid[7 * COLS + 1] = { type: 'item', chain: 'bag', lv: 1 };
    grid[7 * COLS + 2] = { type: 'item', chain: 'bag', lv: 1 };
    grid[7 * COLS + 4] = { type: 'item', chain: 'acc', lv: 1 };
    grid[7 * COLS + 5] = { type: 'item', chain: 'shoe', lv: 1 };

    const orders: CustomerOrder[] = [
      this.buildOrderWithCustomer(0, [{ chain: 'bag', lv: 3 }], false),
      this.buildOrderWithCustomer(1, [{ chain: 'bag', lv: 5 }], false),
      this.buildOrderWithCustomer(2, [{ chain: 'bag', lv: 5 }, { chain: 'acc', lv: 2 }], true)
    ];

    return {
      introDone: true,
      tutorialStep: 'completed',
      tutorialGenTaps: 2,
      claimedGraduation: true,
      unlockedFeatures: [...ALL_FEATURES],
      maxOrderSlots: 3,
      level: 18,
      cash: 168500,
      gems: 420,
      stars: 12,
      energy: 90,
      maxEnergy: 130,
      fans: 12800,
      onlineLv: 2,
      offlineCash: 15000,
      lastSavedAt: Date.now(),
      storyIdx: 1,
      currentBranchId: 'b1',
      shopBg: 'scenes/bg_shop1_ruin.webp',
      shopSign: '林晚的城中村小档口',
      genClicks: 12,
      ordersCompleted: 14,
      hiredStaff: ['xiaolu', 'xiaoya', 'guyan', 'anna', 'tianzhu'],
      staffRoster: {
        xiaolu: { star: 2, shards: 45 },
        xiaoya: { star: 1, shards: 10 },
        guyan: { star: 2, shards: 15 },
        anna: { star: 1, shards: 0 },
        tianzhu: { star: 1, shards: 10 }
      },
      staffGacha: {
        ...createDefaultGachaState(),
        tickets: 6,
        medals: 60,
        pitySr: 3,
        pitySsr: 12,
        totalPulls: 12,
        ssrPulledCount: 2
      },
      unlockedBranches: ['b1'],
      branchLevels: { b1: 1 },
      builtFurniture: ['zone_bags', 'zone_bar'],
      grid,
      storage: Array(6).fill(null),
      storageCap: 6,
      orders,
      bossOutfit: 'suit',
      ownedOutfits: [...DEFAULT_OWNED_OUTFITS],
      discoveredItems: ['bag:1', 'bag:2', 'bag:3', 'bag:4', 'acc:1', 'acc:2', 'shoe:1', 'shoe:2'],
      claimedCodexRewards: ['bag:1', 'bag:2', 'bag:3', 'acc:1', 'shoe:1']
    };
  }

  public isOutfitOwned(id: string): boolean {
    const meta = OUTFIT_LIST.find(o => o.id === id);
    if (!meta) return false;
    return meta.cost <= 0 || this.state.ownedOutfits.includes(id);
  }

  public equipOutfit(id: string): boolean {
    if (!this.isOutfitOwned(id)) return false;
    if (!this.state.ownedOutfits.includes(id)) {
      this.state.ownedOutfits.push(id);
    }
    this.state.bossOutfit = id;
    this.notify();
    return true;
  }

  public buyOutfit(id: string): {
    ok: boolean;
    reason?: 'not_found' | 'owned' | 'insufficient_cash';
    shortfall?: number;
    outfit?: OutfitMeta;
  } {
    const outfit = OUTFIT_LIST.find(o => o.id === id);
    if (!outfit) return { ok: false, reason: 'not_found' };
    if (this.isOutfitOwned(id)) return { ok: false, reason: 'owned', outfit };
    if (this.state.cash < outfit.cost) {
      return {
        ok: false,
        reason: 'insufficient_cash',
        shortfall: outfit.cost - this.state.cash,
        outfit
      };
    }
    this.state.cash -= outfit.cost;
    this.state.ownedOutfits.push(id);
    this.state.bossOutfit = id;
    this.notify();
    return { ok: true, outfit };
  }

  public save() {
    this.state.lastSavedAt = Date.now();
    try {
      platform.setItem(SAVE_KEY, JSON.stringify(this.state));
    } catch {
      // ignore quota error
    }
  }

  public applyOfflineProgress(): boolean {
    if (!this.isFeatureUnlocked('offline')) return false;
    const now = Date.now();
    const elapsedSec = Math.max(0, (now - this.state.lastSavedAt) / 1000);
    if (elapsedSec > 10) {
      let changed = false;
      const energyGain = Math.floor(elapsedSec / 120);
      if (energyGain > 0) {
        const nextEnergy = Math.min(this.state.maxEnergy, this.state.energy + energyGain);
        if (nextEnergy !== this.state.energy) {
          this.state.energy = nextEnergy;
          changed = true;
        }
      }
      const hours = Math.min(8, elapsedSec / 3600);
      const earned = Math.round(this.getTotalOfflineRatePerHour() * hours);
      if (earned > 0) {
        this.state.offlineCash += earned;
        changed = true;
      }
      this.state.lastSavedAt = now;
      return changed;
    }
    return false;
  }

  public getStaffStar(id: string): number {
    return this.state.staffRoster?.[id]?.star || 0;
  }

  public getStaffEffectiveValue(st: StaffMeta): number {
    const owned = this.state.staffRoster?.[st.id];
    if (!owned) return 0;
    return st.effectVal * getStaffStarMult(owned.star);
  }

  public getTotalStaffBonuses(): {
    critSpawn: number;
    orderBonus: number;
    fanBonus: number;
    maxEnergy: number;
    offlineBonus: number;
  } {
    const roster = this.state.staffRoster || {};
    let critSpawn = 0;
    let orderBonus = 0;
    let fanBonus = 0;
    let maxEnergy = 0;
    let offlineBonus = 0;

    for (const st of STAFF_LIST) {
      const owned = roster[st.id];
      if (!owned) continue;
      const mult = getStaffStarMult(owned.star);
      if (st.effectType === 'critSpawn') critSpawn += st.effectVal * mult;
      else if (st.effectType === 'orderBonus') orderBonus += st.effectVal * mult;
      else if (st.effectType === 'fanBonus') fanBonus += st.effectVal * mult;
      else if (st.effectType === 'maxEnergy') maxEnergy += st.effectVal * mult;
      if (st.offlineMultBonus) offlineBonus += st.offlineMultBonus * mult;
    }

    return {
      critSpawn: Math.min(0.65, critSpawn),
      orderBonus,
      fanBonus,
      maxEnergy: Math.min(150, Math.round(maxEnergy)),
      offlineBonus
    };
  }

  public getCritSpawnChance(): number {
    return this.getTotalStaffBonuses().critSpawn;
  }

  public getFakeBustEnergyGain(): number {
    let total = 0;
    for (const st of STAFF_LIST) {
      if (!st.fakeEnergyGain) continue;
      const star = this.getStaffStar(st.id);
      if (star <= 0) continue;
      total += star >= 5 ? 10 : star >= 3 ? 8 : st.fakeEnergyGain;
    }
    return total;
  }

  public getFakeBustCashMultiplier(): number {
    let bonus = 0;
    for (const st of STAFF_LIST) {
      if (!st.fakeCashBonus) continue;
      const star = this.getStaffStar(st.id);
      if (star <= 0) continue;
      bonus += star >= 3 ? Math.max(0.4, st.fakeCashBonus * getStaffStarMult(star)) : st.fakeCashBonus;
    }
    return 1 + bonus;
  }

  public getBubbleSpawnChance(): number {
    let bonus = 0;
    for (const st of STAFF_LIST) {
      if (!st.bubbleChanceBonus) continue;
      const star = this.getStaffStar(st.id);
      if (star <= 0) continue;
      bonus += star >= 3 ? st.bubbleChanceBonus * 1.5 : st.bubbleChanceBonus;
    }
    return Math.min(0.34, 0.16 + bonus);
  }

  public recalcMaxEnergy(refillDelta = true): number {
    const bonus = this.getTotalStaffBonuses().maxEnergy;
    const targetMax = 100 + bonus;
    const prevMax = this.state.maxEnergy;
    if (targetMax !== prevMax) {
      const delta = targetMax - prevMax;
      this.state.maxEnergy = targetMax;
      if (refillDelta && delta > 0) {
        this.state.energy = Math.min(this.state.maxEnergy, this.state.energy + delta);
      }
      return Math.max(0, delta);
    }
    return 0;
  }

  public pullStaffGacha(count: 1 | 5, mode: 'normal' | 'ad' = 'normal', rng = Math.random): GachaPullOutcome {
    const out = executeStaffPull(this.state, STAFF_LIST, count, mode, rng);
    if (out.ok) {
      this.recalcMaxEnergy(true);
      syncHiredStaffList(this.state);
      this.notify();
    }
    return out;
  }

  public upgradeStaff(staffId: string): { ok: boolean; newStar: number; costShards: number; energyDelta: number } {
    const res = upgradeStaffStar(this.state, staffId);
    if (!res.ok) return { ...res, energyDelta: 0 };
    const energyDelta = this.recalcMaxEnergy(true);
    this.notify();
    return { ...res, energyDelta };
  }

  public redeemStaffByMedals(staffId: string) {
    const res = redeemStaffWithMedals(this.state, STAFF_LIST, staffId);
    if (res.ok) {
      this.recalcMaxEnergy(true);
      this.notify();
    }
    return res;
  }

  public getStaffNotificationCount(): number {
    const g = this.state.staffGacha;
    let count = countUpgradeableStaff(this.state.staffRoster || {});
    if (hasDailyFreePull(g)) count += 1;
    if (g.tickets > 0) count += 1;
    return count;
  }

  public canUpgradeAnyStaff(staffId: string): boolean {
    return canUpgradeStaff(this.state.staffRoster || {}, staffId);
  }

  public getOutfitBonus(): { orderBonus: number; fanBonus: number } {
    return OUTFIT_LIST.filter(o => this.isOutfitOwned(o.id)).reduce(
      (acc, o) => ({
        orderBonus: acc.orderBonus + (o.orderBonus || 0),
        fanBonus: acc.fanBonus + (o.fanBonus || 0)
      }),
      { orderBonus: 0, fanBonus: 0 }
    );
  }

  public getBranchLevel(branchId: string): number {
    return Math.max(1, Math.min(MAX_BRANCH_LV, this.state.branchLevels?.[branchId] || 1));
  }

  public getBranchUpgradeCost(branchId: string): number | null {
    if (!this.state.unlockedBranches.includes(branchId)) return null;
    const lv = this.getBranchLevel(branchId);
    if (lv >= MAX_BRANCH_LV) return null;
    const baseMap: Record<string, number> = {
      b1: 30000,
      b2: 200000,
      b3: 800000,
      b4: 2500000
    };
    const base = baseMap[branchId] || 150000;
    return Math.round((base * Math.pow(2.2, lv - 1)) / 1000) * 1000;
  }

  public upgradeBranch(branchId: string): { ok: boolean; cost: number; nextLv: number } {
    const cost = this.getBranchUpgradeCost(branchId);
    const curLv = this.getBranchLevel(branchId);
    if (cost === null) return { ok: false, cost: 0, nextLv: curLv };
    if (this.state.cash < cost) return { ok: false, cost, nextLv: curLv };
    this.state.cash -= cost;
    if (!this.state.branchLevels) this.state.branchLevels = { b1: 1 };
    const nextLv = curLv + 1;
    this.state.branchLevels[branchId] = nextLv;
    this.notify();
    return { ok: true, cost, nextLv };
  }

  public getOnlineUpgradeCost(lv = this.state.onlineLv): number | null {
    if (lv >= MAX_ONLINE_LV) return null;
    const table = [
      25000, 60000, 140000, 300000, 600000,
      1100000, 1800000, 2800000, 4200000, 6000000,
      8500000, 11500000, 15000000, 20000000
    ];
    return table[lv - 1] ?? lv * 2000000;
  }

  public getOrderCashMultiplier(isVip = false): number {
    const staffBonus = this.getTotalStaffBonuses().orderBonus;
    let vipBonus = 0;
    if (isVip) {
      for (const st of STAFF_LIST) {
        if (!st.vipOrderBonus) continue;
        const star = this.getStaffStar(st.id);
        if (star <= 0) continue;
        vipBonus += star >= 3 ? Math.max(0.35, st.vipOrderBonus * getStaffStarMult(star)) : st.vipOrderBonus;
      }
    }
    const outfitBonus = this.getOutfitBonus().orderBonus;
    const onlineMult = 1 + (this.state.onlineLv - 1) * 0.18;
    const branchPrestigeBonus = Object.values(this.state.branchLevels || {}).reduce(
      (acc, lv) => acc + Math.max(0, lv - 1) * 0.05,
      0
    );
    return onlineMult * (1 + staffBonus + vipBonus + outfitBonus + branchPrestigeBonus);
  }

  public getFanMultiplier(): number {
    const bonus = this.getTotalStaffBonuses().fanBonus;
    const outfitBonus = this.getOutfitBonus().fanBonus;
    return 1 + bonus + outfitBonus;
  }

  public getTotalOfflineRatePerHour(): number {
    const base = BRANCH_LIST
      .filter(b => this.state.unlockedBranches.includes(b.id))
      .reduce((sum, b) => sum + b.ratePerHour * (1 + (this.getBranchLevel(b.id) - 1) * 0.35), 0);
    const mult = 1 + this.getTotalStaffBonuses().offlineBonus;
    return Math.round(base * mult);
  }

  public countAvailableItems(chain: ChainKey, lv: number): number {
    return this.state.grid.filter(
      c => c && c.type === 'item' && !c.locked && c.chain === chain && c.lv === lv
    ).length;
  }

  public isOrderReady(ord: CustomerOrder): boolean {
    const needed = new Map<string, number>();
    ord.reqs.forEach(r => {
      const k = `${r.chain}:${r.lv}`;
      needed.set(k, (needed.get(k) || 0) + 1);
    });
    for (const [k, cnt] of needed.entries()) {
      const [chain, lvStr] = k.split(':') as [ChainKey, string];
      if (this.countAvailableItems(chain, Number(lvStr)) < cnt) return false;
    }
    return true;
  }

  public buildOrderWithCustomer(
    custIdx: number,
    reqs: { chain: ChainKey; lv: number }[],
    isVip = false
  ): CustomerOrder {
    const c = CUSTOMERS[custIdx % CUSTOMERS.length];
    const baseVal = reqs.reduce((sum, r) => sum + getItemMeta(r.chain, r.lv).val, 0);
    const maxLv = Math.max(...reqs.map(r => r.lv));
    const stars = isVip ? (maxLv >= 8 ? 5 : maxLv >= 6 ? 4 : 3) : (maxLv >= 5 ? 2 : 1);
    const rawCoins = Math.max(400, Math.round((baseVal * (isVip ? 0.95 : 0.65)) / 50) * 50);
    return {
      id: Math.random().toString(36).slice(2, 9),
      avatar: c.avatar,
      name: isVip ? `VIP·${c.name}` : c.name,
      quote: c.quote,
      reqs,
      cash: rawCoins,
      stars,
      isVip
    };
  }

  public buildOrder(reqs: { chain: ChainKey; lv: number }[], isVip = false): CustomerOrder {
    const usedAvatars = new Set((this.state?.orders || []).map(o => o.avatar));
    let pool = CUSTOMERS.filter(c => !usedAvatars.has(c.avatar));
    if (pool.length === 0) pool = CUSTOMERS;
    const picked = pool[Math.floor(Math.random() * pool.length)];
    const idx = CUSTOMERS.indexOf(picked);
    return this.buildOrderWithCustomer(idx >= 0 ? idx : 0, reqs, isVip);
  }

  /** 邻格发生合成时，震碎上下左右紧邻的木箱外封皮，露出内部蛛网锁奢品 */
  public crackAdjacentCrates(centerIdx: number): number[] {
    const r = Math.floor(centerIdx / COLS);
    const c = centerIdx % COLS;
    const cracked: number[] = [];
    const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    for (const [dr, dc] of dirs) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS) {
        const nIdx = nr * COLS + nc;
        const cell = this.state.grid[nIdx];
        if (cell && cell.type === 'item' && cell.crate) {
          cell.crate = false;
          cracked.push(nIdx);
        }
      }
    }
    return cracked;
  }

  public generateDynamicOrder(): CustomerOrder {
    const isVip = this.state.ordersCompleted >= 4 && (this.state.ordersCompleted + 1) % 5 === 0;
    const hasShoe = this.state.grid.some(c => c && c.type === 'gen' && c.genId === 'gen_shoe');
    const hasWatch = this.state.unlockedBranches.includes('b2');
    const hasJewel = this.state.unlockedBranches.includes('b3');
    const hasB4 = this.state.unlockedBranches.includes('b4');

    const primaryPool: ChainKey[] = ['bag'];
    if (hasWatch) primaryPool.push('watch');
    if (hasJewel) primaryPool.push('jewel');

    const hasHighTierOrder = this.state.orders.some(o => o.reqs.some(r => r.lv >= 6));
    if (isVip && !hasHighTierOrder && this.state.ordersCompleted >= 24 && Math.random() < 0.72) {
      const vipChain = primaryPool[Math.floor(Math.random() * primaryPool.length)];
      let vipLv = 6;
      if (this.state.ordersCompleted >= 160 && hasJewel) {
        vipLv = 8;
      } else if (this.state.ordersCompleted >= 95 && hasWatch) {
        vipLv = 7;
      }
      if (hasB4 && this.state.ordersCompleted >= 240 && Math.random() < 0.3) {
        vipLv = 9;
      }
      vipLv = Math.min(vipLv, CHAINS[vipChain].length);
      return this.buildOrder([{ chain: vipChain, lv: vipLv }], true);
    }

    const unlockedItems = this.state.grid.filter(
      (c): c is Extract<CellData, { type: 'item' }> => !!c && c.type === 'item' && !c.locked && c.lv >= 2 && c.lv <= 4
    );

    let mainChain = primaryPool[Math.floor(Math.random() * primaryPool.length)];
    const maxDynamicLv = this.state.ordersCompleted >= 20 ? 5 : 4;
    let lv1 = Math.max(2, Math.min(maxDynamicLv, 2 + Math.floor(this.state.ordersCompleted / 6)));

    if (unlockedItems.length > 0 && Math.random() < 0.72) {
      const activeChains = new Set<ChainKey>(['bag', 'acc']);
      if (hasShoe) {
        activeChains.add('shoe');
        activeChains.add('perf');
      }
      if (hasWatch) activeChains.add('watch');
      if (hasJewel) activeChains.add('jewel');
      const eligible = unlockedItems.filter(it => activeChains.has(it.chain));
      if (eligible.length > 0) {
        const sample = eligible[Math.floor(Math.random() * eligible.length)];
        mainChain = sample.chain;
        const isSub = mainChain === 'acc' || mainChain === 'perf';
        const lvCap = isSub ? 3 : Math.min(CHAINS[mainChain].length, maxDynamicLv);
        lv1 = Math.min(lvCap, sample.lv + (!isSub && Math.random() < 0.25 ? 1 : 0));
      }
    }

    // 前 3 单保持低阶温和，快速给正反馈
    if (this.state.ordersCompleted < 3) {
      mainChain = 'bag';
      lv1 = Math.min(3, Math.max(2, lv1));
    }

    const reqs: { chain: ChainKey; lv: number }[] = [{ chain: mainChain, lv: lv1 }];

    if (
      this.state.ordersCompleted >= 3 &&
      (this.state.ordersCompleted >= 12 ? Math.random() < 0.45 : Math.random() < 0.35 || isVip) &&
      lv1 <= 4
    ) {
      let subChain: ChainKey = hasShoe && Math.random() < 0.7 ? 'shoe' : 'acc';
      if (hasShoe && reqs[0].chain === 'bag' && Math.random() < 0.28) {
        subChain = 'perf';
      } else if (reqs[0].chain === 'watch' || reqs[0].chain === 'jewel') {
        subChain = 'acc';
      }
      const subLv = subChain === 'acc' || subChain === 'perf' ? 2 : (isVip || lv1 <= 3 ? 3 : 2);
      if (subChain !== reqs[0].chain) {
        reqs.push({ chain: subChain, lv: subLv });
      }
    }
    return this.buildOrder(reqs, isVip);
  }

  public findNearestEmpty(originIdx: number): number {
    const or = Math.floor(originIdx / COLS);
    const oc = originIdx % COLS;
    let bestIdx = -1;
    let bestDist = 999;
    for (let i = 0; i < GRID_SIZE; i++) {
      if (!this.state.grid[i]) {
        const dist = Math.abs(Math.floor(i / COLS) - or) + Math.abs((i % COLS) - oc);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
    }
    return bestIdx;
  }

  public addGeneratorToBoard(genId: string): boolean {
    if (this.state.grid.some(c => c && c.type === 'gen' && c.genId === genId)) return false;
    const empty = this.findNearestEmpty(Math.floor(GRID_SIZE / 2));
    if (empty !== -1) {
      this.state.grid[empty] = { type: 'gen', genId };
      return true;
    }
    return false;
  }

  // ==================== 进化图鉴收集与首合领奖 ====================
  private collectUnlockedItemKeys(grid: (CellData | null)[], storage: (CellData | null)[]): string[] {
    const keys = new Set<string>();
    const scan = (cells: (CellData | null)[]) => {
      cells.forEach(c => {
        if (c && c.type === 'item' && !c.locked && !c.crate) {
          keys.add(`${c.chain}:${c.lv}`);
        }
      });
    };
    scan(grid);
    scan(storage);
    return Array.from(keys);
  }

  public isItemDiscovered(chain: ChainKey, lv: number): boolean {
    return this.state.discoveredItems.includes(`${chain}:${lv}`);
  }

  public markItemDiscovered(chain: ChainKey, lv: number): boolean {
    const k = `${chain}:${lv}`;
    if (this.state.discoveredItems.includes(k)) return false;
    this.state.discoveredItems.push(k);
    return true;
  }

  public getCodexRewardEnergy(lv: number): number {
    if (lv >= 8) return 12;
    if (lv >= 4) return 8;
    return 5;
  }

  public isCodexRewardClaimable(chain: ChainKey, lv: number): boolean {
    const k = `${chain}:${lv}`;
    return this.state.discoveredItems.includes(k) && !this.state.claimedCodexRewards.includes(k);
  }

  public claimCodexReward(chain: ChainKey, lv: number): { ok: boolean; energy: number } {
    if (!this.isCodexRewardClaimable(chain, lv)) return { ok: false, energy: 0 };
    const k = `${chain}:${lv}`;
    this.state.claimedCodexRewards.push(k);
    const energy = this.getCodexRewardEnergy(lv);
    this.state.energy = Math.min(this.state.maxEnergy + 50, this.state.energy + energy);
    this.notify();
    return { ok: true, energy };
  }

  public getTotalUnclaimedCodexEnergy(chain?: ChainKey): number {
    const claimed = new Set(this.state.claimedCodexRewards);
    let sum = 0;
    for (const k of this.state.discoveredItems) {
      if (claimed.has(k)) continue;
      if (chain && !k.startsWith(`${chain}:`)) continue;
      const lv = Number(k.split(':')[1] || 1);
      sum += this.getCodexRewardEnergy(lv);
    }
    return sum;
  }

  public claimAllCodexRewards(): { ok: boolean; count: number; totalEnergy: number } {
    const claimed = new Set(this.state.claimedCodexRewards);
    let count = 0;
    let totalEnergy = 0;
    for (const k of this.state.discoveredItems) {
      if (claimed.has(k)) continue;
      const lv = Number(k.split(':')[1] || 1);
      this.state.claimedCodexRewards.push(k);
      claimed.add(k);
      count += 1;
      totalEnergy += this.getCodexRewardEnergy(lv);
    }
    if (count === 0) return { ok: false, count: 0, totalEnergy: 0 };
    this.state.energy = Math.min(this.state.maxEnergy + 200, this.state.energy + totalEnergy);
    this.notify();
    return { ok: true, count, totalEnergy };
  }

  public getUnclaimedCodexCount(chain?: ChainKey): number {
    const claimed = new Set(this.state.claimedCodexRewards);
    return this.state.discoveredItems.filter(k => {
      if (claimed.has(k)) return false;
      if (!chain) return true;
      return k.startsWith(`${chain}:`);
    }).length;
  }

  public getCodexProgress(chain?: ChainKey): { discovered: number; total: number } {
    const chains: ChainKey[] = chain ? [chain] : (Object.keys(CHAINS) as ChainKey[]);
    let total = 0;
    let discovered = 0;
    const set = new Set(this.state.discoveredItems);
    chains.forEach(ch => {
      const list = CHAINS[ch];
      total += list.length;
      list.forEach(m => {
        if (set.has(`${ch}:${m.lv}`)) discovered++;
      });
    });
    return { discovered, total };
  }

  public getSourceGeneratorForChain(chain: ChainKey): { gen: GeneratorMeta; isSub: boolean } | null {
    const main = GENERATORS.find(g => g.mainChain === chain);
    if (main) return { gen: main, isSub: false };
    const sub = GENERATORS.find(g => g.subChain === chain);
    if (sub) return { gen: sub, isSub: true };
    return null;
  }

  public getHighestOwnedLv(chain: ChainKey): number {
    let best = 0;
    const scan = (cells: (CellData | null)[]) => {
      cells.forEach(c => {
        if (c && c.type === 'item' && !c.locked && !c.crate && c.chain === chain && c.lv > best) {
          best = c.lv;
        }
      });
    };
    scan(this.state.grid);
    scan(this.state.storage);
    return best;
  }
}

export const gameState = new GameStateManager();
