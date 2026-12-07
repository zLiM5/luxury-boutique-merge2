export type ChainKey = 'bag' | 'acc' | 'shoe' | 'perf' | 'watch' | 'jewel';

export interface ChainItemMeta {
  lv: number;
  name: string;
  asset: string;
  emoji: string;
  val: number;
}

export interface GeneratorMeta {
  id: string;
  name: string;
  asset: string;
  emoji: string;
  unlockBranch: string;
  mainChain: ChainKey;
  subChain: ChainKey | null;
  subChance: number;
  fakeEvery: number;
  desc: string;
}

export type CellData =
  | { type: 'gen'; genId: string }
  | { type: 'item'; chain: ChainKey; lv: number; locked?: boolean; crate?: boolean }
  | { type: 'fake' }
  | { type: 'bubble'; chain: ChainKey; lv: number; expireAt: number };

export interface OrderReq {
  chain: ChainKey;
  lv: number;
}

export interface CustomerOrder {
  id: string;
  avatar: string;
  name: string;
  quote: string;
  reqs: OrderReq[];
  cash: number;
  stars: number;
  isVip?: boolean;
}

export type DramaMood =
  | 'neutral'
  | 'happy'
  | 'confident'
  | 'smirk'
  | 'fierce'
  | 'smug'
  | 'shock'
  | 'panic'
  | 'sad'
  | 'excited'
  | 'sinister';

export type DramaFx = 'none' | 'shake' | 'flash' | 'shock' | 'sparkle' | 'stamp' | 'rain';

export interface StoryEvidence {
  asset: string;
  title: string;
  subtitle?: string;
  badge?: string;
  badgeTone?: 'gold' | 'red' | 'green' | 'purple';
  compareFrom?: string;
}

export interface StoryChoiceOption {
  label: string;
  tone: 'sharp' | 'classy';
  rewardCash?: number;
  rewardFans?: number;
  rewardStars?: number;
  rewardTag?: string;
  replyLine: StoryLine;
  reactionLine: StoryLine;
}

export interface StoryUvScan {
  prompt: string;
  evidenceAsset: string;
  evidenceTitle: string;
  watermarkText: string;
  stampText: string;
  detailNote: string;
}

export interface StoryLine {
  side: 'left' | 'right' | 'center';
  char: string;
  name: string;
  mood: DramaMood;
  text: string;
  fx?: DramaFx;
  emote?: string;
  evidence?: StoryEvidence | null;
  sceneBg?: string;
  uvScan?: StoryUvScan;
  choices?: StoryChoiceOption[];
}

export interface DecorOption {
  label: string;
  subtitle?: string;
  bg: string;
  sign: string;
  theme: string;
}

export interface StoryChapter {
  id: number;
  actCode: string;
  chapterNum: number;
  chapter: string;
  title: string;
  teaser: string;
  nextHook?: string;
  sceneBg: string;
  atmosphere?: 'none' | 'rain' | 'spotlight' | 'gala' | 'live';
  costStars: number;
  lines: StoryLine[];
  decorOptions?: DecorOption[];
  rewardCash?: number;
  rewardFans?: number;
  unlockNote?: string;
}

export type StaffRarity = 'R' | 'SR' | 'SSR';
export type StaffRole = '鉴真' | '搭配' | '销售' | '安保';
export type StaffEffectType = 'critSpawn' | 'orderBonus' | 'fanBonus' | 'maxEnergy';

export interface StaffMeta {
  id: string;
  name: string;
  title: string;
  rarity: StaffRarity;
  role: StaffRole;
  emoji: string;
  asset: string;
  cost: number;
  quote: string;
  effectType: StaffEffectType;
  effectVal: number;
  fakeEnergyGain?: number;
  fakeCashBonus?: number;
  bubbleChanceBonus?: number;
  offlineMultBonus?: number;
  vipOrderBonus?: number;
  desc: string;
  star3Desc?: string;
}

export interface StaffOwnedState {
  star: number;
  shards: number;
}

export interface StaffGachaState {
  tickets: number;
  medals: number;
  pitySr: number;
  pitySsr: number;
  totalPulls: number;
  ssrPulledCount: number;
  lastFreeDate: string;
  adPullsDate: string;
  adPullsToday: number;
}

export interface GachaPullResultItem {
  staff: StaffMeta;
  isNew: boolean;
  shardsGained: number;
  medalsGained: number;
  starBefore: number;
  starAfter: number;
  shardsAfter: number;
  canUpgradeAfter: boolean;
}

export interface GachaPullOutcome {
  ok: boolean;
  reason?: 'invalid_count' | 'no_ad_left' | 'insufficient_funds';
  payType?: 'free' | 'ad' | 'ticket' | 'cash';
  cashSpent?: number;
  ticketsSpent?: number;
  results: GachaPullResultItem[];
  pitySrAfter: number;
  pitySsrAfter: number;
}

export interface BranchMeta {
  id: string;
  name: string;
  emoji: string;
  bg: string;
  cost: number;
  ratePerHour: number;
  unlockGen: string | null;
  desc: string;
}

export type TutorialStep =
  | 'intro_drama'
  | 'board_merge_basic'
  | 'board_merge_cobweb'
  | 'board_deliver_first'
  | 'board_tap_generator'
  | 'board_bust_fake'
  | 'board_go_lobby'
  | 'lobby_renovate_first'
  | 'lobby_story_first'
  | 'lobby_hire_staff'
  | 'lobby_return_board'
  | 'completed';

export type UnlockFeatureKey =
  | 'lobby'
  | 'vault'
  | 'renovate'
  | 'story'
  | 'staff'
  | 'wardrobe'
  | 'online'
  | 'branch'
  | 'offline';

export type OutfitRarity = '经典' | '高定' | '臻藏' | '典藏';

export interface OutfitMeta {
  id: string;
  name: string;
  shortName: string;
  tag: string;
  rarity: OutfitRarity;
  asset: string;
  icon: string;
  cost: number;
  orderBonus?: number;
  fanBonus?: number;
  desc: string;
  equipQuote: string;
}

export interface SaveState {
  introDone: boolean;
  tutorialStep: TutorialStep;
  tutorialGenTaps: number;
  claimedGraduation: boolean;
  unlockedFeatures: UnlockFeatureKey[];
  maxOrderSlots: number;
  level: number;
  cash: number;
  gems: number;
  stars: number;
  energy: number;
  maxEnergy: number;
  fans: number;
  onlineLv: number;
  offlineCash: number;
  lastSavedAt: number;
  storyIdx: number;
  currentBranchId: string;
  shopBg: string;
  shopSign: string;
  genClicks: number;
  ordersCompleted: number;
  hiredStaff: string[];
  staffRoster: Record<string, StaffOwnedState>;
  staffGacha: StaffGachaState;
  unlockedBranches: string[];
  branchLevels?: Record<string, number>;
  builtFurniture: string[];
  grid: (CellData | null)[];
  storage: (CellData | null)[];
  storageCap: number;
  orders: CustomerOrder[];
  bossOutfit: string;
  ownedOutfits: string[];
  discoveredItems: string[];
  claimedCodexRewards: string[];
}
