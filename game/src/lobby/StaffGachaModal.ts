import { Container, Graphics, Rectangle, Sprite, Text, Texture } from 'pixi.js';
import { formatCash, gameState, STAFF_LIST } from '../core/GameState';
import {
  canUpgradeStaff,
  countUpgradeableStaff,
  FIVE_CASH_COST,
  getNextStarShardCost,
  getPullCostPreview,
  getRemainingAdPulls,
  getStaffStarMult,
  hasDailyFreePull,
  MAX_STAFF_STAR,
  MEDAL_SHARD_PACK_COST,
  MEDAL_SHARD_PACK_SIZE,
  MEDAL_UNLOCK_COST,
  SINGLE_CASH_COST,
  SSR_PITY_LIMIT
} from '../core/StaffGachaEngine';
import { StaffMeta, StaffRarity } from '../core/types';
import {
  attachPressFeedback,
  createCloseButton,
  createJuicyButton,
  shakeNode,
  UI_FONT_STACK
} from '../core/UiFactory';
import { sound } from '../audio/SoundManager';
import { BoardSkinBaker } from '../board/BoardSkinBaker';

const FONT_STACK = UI_FONT_STACK;

export interface StaffModalViewState {
  tab: 'invite' | 'roster';
  page: number;
  featuredIdx: number;
  detailStaffId: string | null;
  showProbInfo: boolean;
}

export interface StaffModalRenderOpts {
  dialog: Container;
  w: number;
  h: number;
  state: StaffModalViewState;
  textures: Map<string, Texture>;
  skinCache: Map<string, Texture>;
  onStateChange: (next: StaffModalViewState) => void;
  onPull: (count: 1 | 5) => void;
  onAdPull: () => void;
  onRefreshLobby: () => void;
  onToast: (msg: string) => void;
  onConfetti: (count: number) => void;
  onResourceGain?: (kind: 'energy', label: string, x: number, y: number, count?: number) => void;
  screenW: number;
  screenH: number;
}

const RARITY_TITLE: Record<StaffRarity, string> = {
  R: '资深',
  SR: '特聘',
  SSR: '首席'
};

function getCardPalette(rarity: StaffRarity, locked = false) {
  if (locked) {
    return { nameCol: 0x7c5b3d, subCol: 0x9b7a5a, badgeBg: 0xcab293, badgeTxt: 0x5c3c1e };
  }
  if (rarity === 'SSR') {
    return { nameCol: 0xfff0c4, subCol: 0xe3c284, badgeBg: 0xdca542, badgeTxt: 0x24160b };
  }
  if (rarity === 'SR') {
    return { nameCol: 0xfaf5e6, subCol: 0xc2dfcf, badgeBg: 0xe0b768, badgeTxt: 0x16382b };
  }
  return { nameCol: 0x4a260e, subCol: 0x8a613a, badgeBg: 0xb99d7a, badgeTxt: 0xffffff };
}

function makeFittedPortrait(
  textures: Map<string, Texture>,
  asset: string,
  boxW: number,
  boxH: number,
  alignTop = false
): Sprite {
  const tex = textures.get(asset) || textures.get('chars/char_guyan.png');
  const sp = new Sprite(tex || Texture.EMPTY);
  if (!tex) return sp;
  const isFullBody = asset.includes('full_');
  if (alignTop || isFullBody) {
    // 半身框内统一裁取头肩（全身像做 1.48× 放大顶对齐，保证与半身立绘头肩比例协调）
    const scaleBoost = isFullBody ? 1.52 : 1.04;
    const sc = Math.max(boxW / tex.width, boxH / tex.height) * scaleBoost;
    sp.anchor.set(0.5, 0.04);
    sp.scale.set(sc);
  } else {
    const sc = Math.min(boxW / tex.width, boxH / tex.height);
    sp.anchor.set(0.5, 1.0);
    sp.scale.set(sc);
  }
  return sp;
}

function formatStarLine(star: number): string {
  if (star <= 0) return '未结识';
  return '★'.repeat(star) + '☆'.repeat(Math.max(0, MAX_STAFF_STAR - star));
}

function formatEffectSummary(st: StaffMeta, star: number): string {
  const mult = getStaffStarMult(Math.max(1, star));
  const val = st.effectVal * mult;
  if (st.effectType === 'critSpawn') return `进货箱直出 Lv.2 概率 +${Math.round(val * 100)}%`;
  if (st.effectType === 'orderBonus') return `顾客订单收益 +${Math.round(val * 100)}%`;
  if (st.effectType === 'fanBonus') return `订单涨粉倍率 +${Math.round(val * 100)}%`;
  return `体力上限 +${Math.round(val)}`;
}

export function populateStaffGachaDialog(opts: StaffModalRenderOpts) {
  const { dialog, w, h, state, textures, skinCache, onStateChange } = opts;
  const s = gameState.state;
  const gacha = s.staffGacha;
  const top = -h / 2;
  const bot = h / 2;
  const compact = h < 440;

  // 1. 顶部大字距标题 & 左侧克制 [i] 概率公示按钮
  const title = new Text({
    text: '沙  龙  邀  约',
    style: { fontFamily: FONT_STACK, fontSize: 17, fontWeight: '900', fill: 0x4e260b }
  });
  title.anchor.set(0.5);
  title.y = top + 25;
  dialog.addChild(title);

  const infoBtn = new Container();
  infoBtn.label = 'qa:gachaInfoBtn';
  infoBtn.x = -w / 2 + 24;
  infoBtn.y = top + 25;
  const infoKey = 'gacha_info_circle_28';
  let infoTex = skinCache.get(infoKey);
  if (!infoTex) {
    infoTex = BoardSkinBaker.bakeSegmentedBar(28, 28, 0);
    skinCache.set(infoKey, infoTex);
  }
  const infoCircle = new Graphics();
  infoCircle.circle(0, 0, 12.5).fill({ color: 0xf7ebd4 }).stroke({ width: 1.3, color: 0xc49c66 });
  const infoTxt = new Text({
    text: 'i',
    style: { fontFamily: FONT_STACK, fontSize: 13, fontWeight: '900', fill: 0x6e4118 }
  });
  infoTxt.anchor.set(0.5);
  infoTxt.y = -0.5;
  infoBtn.addChild(infoCircle, infoTxt);
  infoBtn.hitArea = new Rectangle(-22, -22, 44, 44);
  attachPressFeedback(infoBtn, {
    scaleDown: 0.9,
    stopPropagation: true,
    onTap: () => {
      sound.uiClick();
      onStateChange({ ...state, showProbInfo: !state.showProbInfo });
    }
  });
  dialog.addChild(infoBtn);

  // 2. 双分段胶囊切换栏（沙龙邀约 | 驻店团队）
  const segW = Math.min(246, w - 60);
  const segH = 34;
  const segY = top + (compact ? 56 : 62);
  const activeIdx: 0 | 1 = state.tab === 'roster' ? 1 : 0;
  const segKey = `seg_${segW}_${segH}_${activeIdx}`;
  let segTex = skinCache.get(segKey);
  if (!segTex) {
    segTex = BoardSkinBaker.bakeSegmentedBar(segW, segH, activeIdx);
    skinCache.set(segKey, segTex);
  }
  const segBg = new Sprite(segTex);
  segBg.anchor.set(0.5);
  segBg.width = segW + 6;
  segBg.height = segH + 6;
  segBg.y = segY;
  dialog.addChild(segBg);

  const ownedCount = Object.keys(s.staffRoster || {}).length;
  const upgradeableCount = countUpgradeableStaff(s.staffRoster || {});

  const makeSegHit = (idx: 0 | 1, labelStr: string, qaId: string, showDot: boolean) => {
    const segBtn = new Container();
    segBtn.label = qaId;
    segBtn.x = idx === 0 ? -segW / 4 : segW / 4;
    segBtn.y = segY;
    segBtn.hitArea = new Rectangle(-segW / 4, -22, segW / 2, 44);
    const active = activeIdx === idx;
    const lbl = new Text({
      text: labelStr,
      style: {
        fontFamily: FONT_STACK,
        fontSize: 12,
        fontWeight: active ? '900' : '700',
        fill: active ? 0x4e260b : 0x8b6238
      }
    });
    lbl.anchor.set(0.5);
    segBtn.addChild(lbl);
    if (showDot) {
      const dot = new Graphics();
      dot.circle(lbl.width / 2 + 7, -4, 3.8).fill(0x2d9c53).stroke({ width: 1, color: 0xfff8eb });
      segBtn.addChild(dot);
    }
    attachPressFeedback(segBtn, {
      scaleDown: 0.96,
      onTap: () => {
        if (active) return;
        sound.uiClick();
        onStateChange({
          ...state,
          tab: idx === 0 ? 'invite' : 'roster',
          detailStaffId: null,
          showProbInfo: false
        });
      }
    });
    dialog.addChild(segBtn);
  };

  makeSegHit(0, '沙龙邀约', 'qa:staffTab:invite', hasDailyFreePull(gacha) || gacha.tickets > 0);
  makeSegHit(1, `驻店团队 (${ownedCount}/${STAFF_LIST.length})`, 'qa:staffTab:roster', upgradeableCount > 0);

  // 3. 根据当前模式渲染内容
  if (state.tab === 'invite') {
    renderInviteTab(opts, segY + segH / 2 + (compact ? 10 : 14), bot);
  } else {
    renderRosterTab(opts, segY + segH / 2 + (compact ? 10 : 12), bot);
  }

  // 4. 名师履历详情浮层（仅点开某张名片时浮现）
  if (state.detailStaffId) {
    renderStaffDetailOverlay(opts);
  }

  // 5. 概率与保底规则公示浮层
  if (state.showProbInfo) {
    renderProbInfoOverlay(opts);
  }
}

function renderInviteTab(opts: StaffModalRenderOpts, contentTop: number, modalBot: number) {
  const { dialog, w, state, textures, skinCache, onStateChange } = opts;
  const s = gameState.state;
  const gacha = s.staffGacha;

  const ssrList = STAFF_LIST.filter((st) => st.rarity === 'SSR');
  const featured = ssrList[Math.abs(state.featuredIdx) % ssrList.length] || STAFF_LIST[0];
  const isOwned = Boolean(s.staffRoster?.[featured.id]);

  // 底部按钮区与文字微链留出精确高度
  const adLinkH = 44;
  const btnH = 48;
  const bottomPad = 12;
  const adCenterY = modalBot - bottomPad - 18;
  const btnCenterY = adCenterY - 38;
  const frameBottom = btnCenterY - btnH / 2 - 12;
  const frameW = w - 36;
  const frameH = Math.max(178, frameBottom - contentTop);
  const frameCenterY = contentTop + frameH / 2;

  // 主卡片画框：采用奶油象牙白纸面 + 细香槟金边框（克制留白）
  const frameKey = `gacha_showcase_${frameW}_${frameH}`;
  let frameTex = skinCache.get(frameKey);
  if (!frameTex) {
    frameTex = BoardSkinBaker.bakeStaffLuxuryCard(frameW, frameH, 'R');
    skinCache.set(frameKey, frameTex);
  }
  const frameBox = new Container();
  frameBox.y = frameCenterY;
  const frameBg = new Sprite(frameTex);
  frameBg.anchor.set(0.5);
  frameBg.width = frameW + 12;
  frameBg.height = frameH + 12;
  frameBox.addChild(frameBg);

  // 左上轻柔小字标签：本期特邀名师
  const tagTxt = new Text({
    text: `特邀名师 · ${featured.role}`,
    style: { fontFamily: FONT_STACK, fontSize: 10.5, fontWeight: '800', fill: 0x9c7244 }
  });
  tagTxt.x = -frameW / 2 + 14;
  tagTxt.y = -frameH / 2 + 12;
  frameBox.addChild(tagTxt);

  // 右上唯一轻胶囊：邀约函 ×N（不堆砌多余货币）
  const ticketText = new Text({
    text: `邀约函 ×${gacha.tickets}`,
    style: { fontFamily: FONT_STACK, fontSize: 10.5, fontWeight: '900', fill: 0x5c3412 }
  });
  const tPillW = Math.max(72, ticketText.width + 18);
  const tPill = new Graphics();
  tPill
    .roundRect(frameW / 2 - tPillW - 12, -frameH / 2 + 9, tPillW, 21, 10.5)
    .fill({ color: 0xf7ebd2 })
    .stroke({ width: 1, color: 0xd6b072 });
  ticketText.anchor.set(0.5);
  ticketText.x = frameW / 2 - tPillW / 2 - 12;
  ticketText.y = -frameH / 2 + 19.5;
  frameBox.addChild(tPill, ticketText);

  // 中央特邀立绘（柔和香槟光晕衬底 + 遮罩精准裁剪）
  const artAreaTop = -frameH / 2 + 34;
  const artAreaH = Math.max(82, frameH - 118);
  const artAreaW = Math.min(180, frameW - 84);
  const artClip = new Graphics();
  artClip.roundRect(-artAreaW / 2, artAreaTop, artAreaW, artAreaH, 10).fill(0xffffff);
  const artCont = new Container();
  artCont.mask = artClip;

  const bloom = new Graphics();
  bloom.circle(0, artAreaTop + artAreaH * 0.56, artAreaH * 0.5).fill({ color: 0xf5dfb4, alpha: 0.42 });
  artCont.addChild(bloom);

  const portrait = makeFittedPortrait(textures, featured.asset, artAreaW, artAreaH + 14, false);
  portrait.x = 0;
  portrait.y = portrait.anchor.y < 0.5 ? artAreaTop + 2 : artAreaTop + artAreaH + 4;
  artCont.addChild(portrait);
  frameBox.addChild(artClip, artCont);

  // 左右低调切换箭头（切换浏览 4 位 SSR 首席）
  const makeArrow = (dir: -1 | 1) => {
    const arr = new Container();
    arr.label = dir < 0 ? 'qa:gachaPrevFeatured' : 'qa:gachaNextFeatured';
    arr.x = dir * (frameW / 2 - 22);
    arr.y = artAreaTop + artAreaH * 0.52;
    arr.hitArea = new Rectangle(-22, -22, 44, 44);
    const ch = new Text({
      text: dir < 0 ? '‹' : '›',
      style: { fontFamily: FONT_STACK, fontSize: 22, fontWeight: '700', fill: 0xb1895a }
    });
    ch.anchor.set(0.5);
    arr.addChild(ch);
    attachPressFeedback(arr, {
      scaleDown: 0.88,
      onTap: () => {
        sound.uiClick();
        const nextIdx = (state.featuredIdx + dir + ssrList.length) % ssrList.length;
        onStateChange({ ...state, featuredIdx: nextIdx });
      }
    });
    frameBox.addChild(arr);
  };
  makeArrow(-1);
  makeArrow(1);

  // 立绘下方：姓名、语录与极细腕表式大保底进度线
  const nameLine = new Text({
    text: `${featured.name} · ${featured.title}${isOwned ? '（已入驻）' : ''}`,
    style: { fontFamily: FONT_STACK, fontSize: 13.5, fontWeight: '900', fill: 0x4a260e }
  });
  nameLine.anchor.set(0.5);
  nameLine.y = frameH / 2 - 64;
  if (nameLine.width > frameW - 28) {
    nameLine.scale.set((frameW - 28) / nameLine.width);
  }
  frameBox.addChild(nameLine);

  const quoteLine = new Text({
    text: `“${featured.quote}”`,
    style: {
      fontFamily: FONT_STACK,
      fontSize: 10.5,
      fontWeight: '700',
      fill: 0x876039,
      wordWrap: true,
      breakWords: true,
      wordWrapWidth: frameW - 36,
      align: 'center'
    }
  });
  quoteLine.anchor.set(0.5, 0);
  quoteLine.y = frameH / 2 - 48;
  frameBox.addChild(quoteLine);

  const leftToSsr = Math.max(1, SSR_PITY_LIMIT - gacha.pitySsr);
  const pityTxt = new Text({
    text: `再邀 ${leftToSsr} 位，必遇首席名师`,
    style: { fontFamily: FONT_STACK, fontSize: 10, fontWeight: '800', fill: 0xa2743c }
  });
  pityTxt.anchor.set(0.5);
  pityTxt.y = frameH / 2 - 20;
  frameBox.addChild(pityTxt);

  // 2px 极细腕表进度线
  const lineW = Math.min(200, frameW - 60);
  const ratio = Math.min(1, gacha.pitySsr / SSR_PITY_LIMIT);
  const track = new Graphics();
  track.roundRect(-lineW / 2, frameH / 2 - 9, lineW, 2.5, 1.25).fill(0xe4d2b4);
  if (ratio > 0) {
    track.roundRect(-lineW / 2, frameH / 2 - 9, Math.max(4, lineW * ratio), 2.5, 1.25).fill(0xc9923b);
  }
  frameBox.addChild(track);

  dialog.addChild(frameBox);

  // 底部双主按钮：单次邀约（qa:staffBtn:0） & 连续邀约 5 位（qa:gachaFive）
  const singleCost = getPullCostPreview(s, 1, 'normal');
  const fiveCost = getPullCostPreview(s, 5, 'normal');
  const btnW = Math.floor((w - 46) / 2);

  const singleLabel =
    singleCost.payType === 'free'
      ? '今日免费邀约'
      : singleCost.payType === 'ticket'
        ? '邀约 1 位 (函×1)'
        : `邀约 1 位 (${formatCash(SINGLE_CASH_COST)})`;

  const singleTone = singleCost.payType === 'free' ? 'green' : singleCost.affordable ? 'cream' : 'muted';
  const singleBtn = createJuicyButton({
    w: btnW,
    h: btnH,
    label: singleLabel,
    tone: singleTone,
    fontSize: 12.5,
    skinCache,
    textures,
    allowTapWhenMuted: true,
    labelId: 'qa:staffBtn:0',
    onTap: () => {
      if (!singleCost.affordable) {
        sound.error();
        shakeNode(singleBtn, 4);
        opts.onToast(`还差 ${formatCash(SINGLE_CASH_COST - s.cash)} 金币，回棋盘交付订单即可筹集`);
        return;
      }
      sound.uiClick();
      opts.onPull(1);
    }
  });
  singleBtn.x = -btnW / 2 - 5;
  singleBtn.y = btnCenterY;
  dialog.addChild(singleBtn);

  const fiveLabel =
    fiveCost.payType === 'ticket'
      ? '连续邀约 5 位 (函×5)'
      : `连续邀约 5 位 (${formatCash(FIVE_CASH_COST)})`;

  const fiveBtn = createJuicyButton({
    w: btnW,
    h: btnH,
    label: fiveLabel,
    tone: fiveCost.affordable ? 'gold' : 'muted',
    fontSize: 12.5,
    skinCache,
    textures,
    allowTapWhenMuted: true,
    labelId: 'qa:gachaFive',
    onTap: () => {
      if (!fiveCost.affordable) {
        sound.error();
        shakeNode(fiveBtn, 4);
        opts.onToast(`还差 ${formatCash(FIVE_CASH_COST - s.cash)} 金币，交付几单再来连续邀约`);
        return;
      }
      sound.uiClick();
      opts.onPull(5);
    }
  });
  fiveBtn.x = btnW / 2 + 5;
  fiveBtn.y = btnCenterY;
  dialog.addChild(fiveBtn);

  // 最底部居中极简文字微链（热区 ≥44px 高）
  const remAd = getRemainingAdPulls(gacha);
  const adLink = new Container();
  adLink.label = 'qa:gachaAdBtn';
  adLink.y = adCenterY;
  const adTxt = new Text({
    text: remAd > 0 ? `▷ 观看沙龙短片 · 获赠 1 份邀约 (${remAd}/3)` : '今日沙龙短片邀约已领完',
    style: {
      fontFamily: FONT_STACK,
      fontSize: 11,
      fontWeight: '800',
      fill: remAd > 0 ? 0x8d5e2d : 0xb39a7d
    }
  });
  adTxt.anchor.set(0.5);
  adLink.addChild(adTxt);
  adLink.hitArea = new Rectangle(-Math.max(120, adTxt.width / 2 + 16), -adLinkH / 2, Math.max(240, adTxt.width + 32), adLinkH);
  attachPressFeedback(adLink, {
    scaleDown: 0.96,
    onTap: () => {
      if (remAd <= 0) {
        sound.error();
        opts.onToast('今日免费沙龙短片次数已用完，明日再来吧');
        return;
      }
      sound.uiClick();
      opts.onAdPull();
    }
  });
  dialog.addChild(adLink);
}

function renderRosterTab(opts: StaffModalRenderOpts, contentTop: number, modalBot: number) {
  const { dialog, w, state, textures, skinCache, onStateChange } = opts;
  const s = gameState.state;
  const bonuses = gameState.getTotalStaffBonuses();

  // 1 行极简全队生效总加成摘要
  const summaryTxt = new Text({
    text: `暴击 +${Math.round(bonuses.critSpawn * 100)}%  ·  溢价 +${Math.round(bonuses.orderBonus * 100)}%  ·  涨粉 +${Math.round(bonuses.fanBonus * 100)}%  ·  体力 +${bonuses.maxEnergy}`,
    style: {
      fontFamily: FONT_STACK,
      fontSize: 10.5,
      fontWeight: '800',
      fill: 0x7c532c
    }
  });
  summaryTxt.anchor.set(0.5);
  summaryTxt.y = contentTop + 10;
  if (summaryTxt.width > w - 28) summaryTxt.scale.set((w - 28) / summaryTxt.width);
  dialog.addChild(summaryTxt);

  // 2×2 大尺寸实体名片网格（每页 4 张，共 3 页）
  const perPage = 4;
  const totalPages = Math.max(1, Math.ceil(STAFF_LIST.length / perPage));
  const page = Math.min(totalPages - 1, Math.max(0, state.page));
  const slice = STAFF_LIST.slice(page * perPage, (page + 1) * perPage);

  const pagerH = 44;
  const gridTop = contentTop + 26;
  const gridBot = modalBot - pagerH - 6;
  const colGap = 10;
  const rowGap = 10;
  const cardW = Math.floor((w - 36 - colGap) / 2);
  const cardH = Math.max(106, Math.floor((gridBot - gridTop - rowGap) / 2));

  slice.forEach((st, idx) => {
    const owned = s.staffRoster?.[st.id];
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const cx = (col === 0 ? -1 : 1) * (cardW / 2 + colGap / 2);
    const cy = gridTop + cardH / 2 + row * (cardH + rowGap);

    const card = new Container();
    card.label = `qa:staffCard:${idx}`;
    card.x = cx;
    card.y = cy;

    const tier = owned ? st.rarity : 'locked';
    const cKey = `staff_card_${cardW}_${cardH}_${tier}`;
    let cTex = skinCache.get(cKey);
    if (!cTex) {
      cTex = BoardSkinBaker.bakeStaffLuxuryCard(cardW, cardH, tier);
      skinCache.set(cKey, cTex);
    }
    const bg = new Sprite(cTex);
    bg.anchor.set(0.5);
    bg.width = cardW + 12;
    bg.height = cardH + 12;
    card.addChild(bg);

    const pal = getCardPalette(st.rarity, !owned);

    if (owned) {
      const artH = Math.max(52, cardH - 42);
      const artTop = -cardH / 2 + 8;
      const maskG = new Graphics();
      maskG.roundRect(-cardW / 2 + 8, artTop, cardW - 16, artH, 8).fill(0xffffff);
      const sp = makeFittedPortrait(textures, st.asset, cardW - 22, artH + 6, false);
      sp.x = 0;
      sp.y = sp.anchor.y < 0.5 ? artTop + 2 : artTop + artH + 2;
      sp.mask = maskG;
      card.addChild(maskG, sp);
    } else {
      const hintTxt = new Text({
        text: '虚位以待',
        style: { fontFamily: FONT_STACK, fontSize: 13, fontWeight: '900', fill: 0xa68766 }
      });
      hintTxt.anchor.set(0.5);
      hintTxt.y = -18;
      const roleTxt = new Text({
        text: `${RARITY_TITLE[st.rarity]} · ${st.role}`,
        style: { fontFamily: FONT_STACK, fontSize: 10, fontWeight: '700', fill: 0x9b7a5a }
      });
      roleTxt.anchor.set(0.5);
      roleTxt.y = 2;
      card.addChild(hintTxt, roleTxt);
    }

    // 底部姓名与极简星标/稀有度
    const nameTxt = new Text({
      text: owned ? st.name : st.title,
      style: { fontFamily: FONT_STACK, fontSize: 12, fontWeight: '900', fill: pal.nameCol }
    });
    nameTxt.anchor.set(0, 0.5);
    nameTxt.x = -cardW / 2 + 10;
    nameTxt.y = cardH / 2 - 23;
    if (nameTxt.width > cardW - 56) nameTxt.scale.set((cardW - 56) / nameTxt.width);
    card.addChild(nameTxt);

    // 右下品质小标
    const rTag = new Text({
      text: st.rarity,
      style: { fontFamily: FONT_STACK, fontSize: 9.5, fontWeight: '900', fill: pal.subCol }
    });
    rTag.anchor.set(1, 0.5);
    rTag.x = cardW / 2 - 10;
    rTag.y = cardH / 2 - 23;
    card.addChild(rTag);

    const subTxt = new Text({
      text: owned ? formatStarLine(owned.star) : '沙龙邀约结识',
      style: { fontFamily: FONT_STACK, fontSize: 10, fontWeight: '800', fill: pal.subCol }
    });
    subTxt.anchor.set(0, 0.5);
    subTxt.x = -cardW / 2 + 10;
    subTxt.y = cardH / 2 - 9;
    card.addChild(subTxt);

    if (canUpgradeStaff(s.staffRoster || {}, st.id)) {
      const upDot = new Graphics();
      upDot.circle(cardW / 2 - 12, -cardH / 2 + 12, 4.5).fill(0x2fb35c).stroke({ width: 1.2, color: 0xffffff });
      card.addChild(upDot);
    }

    card.hitArea = new Rectangle(-cardW / 2, -cardH / 2, cardW, cardH);
    attachPressFeedback(card, {
      scaleDown: 0.95,
      onTap: () => {
        sound.uiClick();
        onStateChange({ ...state, detailStaffId: st.id });
      }
    });
    dialog.addChild(card);
  });

  // 底部柔和翻页条（保证 >=44×44 点击热区）
  const pagerY = modalBot - 22;
  const pageLabel = new Text({
    text: `${page + 1} / ${totalPages}`,
    style: { fontFamily: FONT_STACK, fontSize: 12, fontWeight: '800', fill: 0x6c421d }
  });
  pageLabel.anchor.set(0.5);
  pageLabel.y = pagerY;
  dialog.addChild(pageLabel);

  const makePageBtn = (dir: -1 | 1, enabled: boolean, qaId: string) => {
    const btn = new Container();
    btn.label = qaId;
    btn.x = dir * 56;
    btn.y = pagerY;
    btn.hitArea = new Rectangle(-22, -22, 44, 44);
    const arrow = new Text({
      text: dir < 0 ? '‹' : '›',
      style: { fontFamily: FONT_STACK, fontSize: 22, fontWeight: '800', fill: enabled ? 0x5c3310 : 0xcab293 }
    });
    arrow.anchor.set(0.5);
    btn.addChild(arrow);
    if (enabled) {
      attachPressFeedback(btn, {
        scaleDown: 0.88,
        onTap: () => {
          sound.uiClick();
          onStateChange({ ...state, page: page + dir });
        }
      });
    }
    dialog.addChild(btn);
  };
  makePageBtn(-1, page > 0, 'qa:staffPrevPage');
  makePageBtn(1, page < totalPages - 1, 'qa:staffNextPage');
}

function renderStaffDetailOverlay(opts: StaffModalRenderOpts) {
  const { dialog, w, h, state, textures, skinCache, onStateChange } = opts;
  const st = STAFF_LIST.find((x) => x.id === state.detailStaffId);
  if (!st) return;

  const s = gameState.state;
  const owned = s.staffRoster?.[st.id];
  const medals = s.staffGacha.medals;

  const scrim = new Graphics();
  scrim.rect(-w / 2, -h / 2, w, h).fill({ color: 0x1b0e06, alpha: 0.56 });
  scrim.eventMode = 'static';
  scrim.on('pointertap', (e) => {
    e.stopPropagation();
    sound.uiClick();
    onStateChange({ ...state, detailStaffId: null });
  });
  dialog.addChild(scrim);

  const cardW = Math.min(320, w - 32);
  const cardH = Math.min(392, h - 42);
  const panel = new Container();
  panel.eventMode = 'static';
  panel.on('pointertap', (e) => e.stopPropagation());

  const bgTex = BoardSkinBaker.bakePopupModal(cardW, cardH);
  const bgSp = new Sprite(bgTex);
  bgSp.anchor.set(0.5);
  bgSp.width = cardW + 14;
  bgSp.height = cardH + 14;
  panel.addChild(bgSp);

  const closeBtn = createCloseButton({
    skinCache,
    labelId: 'qa:staffDetailClose',
    onTap: () => {
      sound.uiClick();
      onStateChange({ ...state, detailStaffId: null });
    }
  });
  closeBtn.x = cardW / 2 - 22;
  closeBtn.y = -cardH / 2 + 24;
  panel.addChild(closeBtn);

  // 顶部小型高定名片头像框
  const avW = 104;
  const avH = 114;
  const avCardTex = BoardSkinBaker.bakeStaffLuxuryCard(avW, avH, owned ? st.rarity : 'locked');
  const avCard = new Sprite(avCardTex);
  avCard.anchor.set(0.5);
  avCard.width = avW + 12;
  avCard.height = avH + 12;
  avCard.y = -cardH / 2 + 84;
  panel.addChild(avCard);

  const avMask = new Graphics();
  avMask.roundRect(-avW / 2 + 6, avCard.y - avH / 2 + 6, avW - 12, avH - 12, 8).fill(0xffffff);
  const avSp = makeFittedPortrait(textures, st.asset, avW - 12, avH - 6, false);
  avSp.x = 0;
  avSp.y = avSp.anchor.y < 0.5 ? avCard.y - avH / 2 + 8 : avCard.y + avH / 2 - 6;
  avSp.alpha = owned ? 1 : 0.45;
  avSp.mask = avMask;
  panel.addChild(avMask, avSp);

  const nameTxt = new Text({
    text: `${st.name} · ${st.title}`,
    style: { fontFamily: FONT_STACK, fontSize: 15, fontWeight: '900', fill: 0x4e260b }
  });
  nameTxt.anchor.set(0.5);
  nameTxt.y = avCard.y + avH / 2 + 20;
  if (nameTxt.width > cardW - 36) nameTxt.scale.set((cardW - 36) / nameTxt.width);
  panel.addChild(nameTxt);

  const starTxt = new Text({
    text: `${RARITY_TITLE[st.rarity]} · ${st.role}   ${owned ? formatStarLine(owned.star) : '尚未结识'}`,
    style: { fontFamily: FONT_STACK, fontSize: 11, fontWeight: '800', fill: 0x99652b }
  });
  starTxt.anchor.set(0.5);
  starTxt.y = nameTxt.y + 20;
  panel.addChild(starTxt);

  const quoteTxt = new Text({
    text: `“${st.quote}”`,
    style: {
      fontFamily: FONT_STACK,
      fontSize: 10.5,
      fontWeight: '700',
      fill: 0x875c34,
      wordWrap: true,
      breakWords: true,
      wordWrapWidth: cardW - 44,
      align: 'center'
    }
  });
  quoteTxt.anchor.set(0.5, 0);
  quoteTxt.y = starTxt.y + 14;
  panel.addChild(quoteTxt);

  const curStar = owned ? owned.star : 1;
  const nextCost = owned ? getNextStarShardCost(owned.star) : null;
  const effLine =
    owned && nextCost !== null
      ? `当前效果：${formatEffectSummary(st, curStar)}\n下星效果：${formatEffectSummary(st, curStar + 1)}`
      : `${st.desc}${st.star3Desc ? `\n${st.star3Desc}` : ''}`;

  const descTxt = new Text({
    text: effLine,
    style: {
      fontFamily: FONT_STACK,
      fontSize: 11,
      fontWeight: '800',
      fill: 0x563112,
      wordWrap: true,
      breakWords: true,
      wordWrapWidth: cardW - 42,
      align: 'center',
      lineHeight: 16
    }
  });
  descTxt.anchor.set(0.5, 0);
  descTxt.y = quoteTxt.y + quoteTxt.height + 10;
  panel.addChild(descTxt);

  // 碎片进度或溢出举荐信操作区
  const actionY = cardH / 2 - 42;
  if (owned) {
    if (nextCost !== null) {
      const barW = Math.min(200, cardW - 64);
      const ratio = Math.min(1, owned.shards / nextCost);
      const barY = actionY - 38;
      const bar = new Graphics();
      bar.roundRect(-barW / 2, barY, barW, 6, 3).fill(0xe4d2b4);
      if (ratio > 0) bar.roundRect(-barW / 2, barY, Math.max(6, barW * ratio), 6, 3).fill(0x2fb35c);
      const pTxt = new Text({
        text: `履历碎片 ${owned.shards} / ${nextCost}`,
        style: { fontFamily: FONT_STACK, fontSize: 10.5, fontWeight: '800', fill: 0x6b4520 }
      });
      pTxt.anchor.set(0.5);
      pTxt.y = barY - 11;
      panel.addChild(bar, pTxt);

      const canUp = owned.shards >= nextCost;
      if (canUp || medals <= 0) {
        const upBtn = createJuicyButton({
          w: cardW - 60,
          h: 44,
          label: canUp ? `晋升至 ${owned.star + 1}★` : `尚需 ${nextCost - owned.shards} 履历碎片`,
          tone: canUp ? 'green' : 'muted',
          fontSize: 13,
          skinCache,
          textures,
          allowTapWhenMuted: true,
          labelId: 'qa:staffUpgradeBtn',
          onTap: () => {
            if (!canUp) {
              sound.error();
              shakeNode(upBtn, 4);
              opts.onToast('再次邀约到同一名师即可积累履历碎片');
              return;
            }
            const res = gameState.upgradeStaff(st.id);
            if (res.ok) {
              sound.staffStarUp();
              opts.onConfetti(22);
              if (res.energyDelta > 0) {
                opts.onResourceGain?.('energy', `+${res.energyDelta}`, opts.screenW / 2, opts.screenH * 0.5, 4);
              }
              opts.onToast(`${st.name} 已晋升至 ${res.newStar}★`);
              opts.onRefreshLobby();
              onStateChange({ ...state });
            }
          }
        });
        upBtn.y = actionY;
        panel.addChild(upBtn);
      } else {
        // 持有举荐信且碎片暂不足时，底部并排提供「晋升」与「以举荐信补齐」
        const packCost = MEDAL_SHARD_PACK_COST[st.rarity];
        const canMedal = medals >= packCost;
        const mBtn = createJuicyButton({
          w: cardW - 56,
          h: 44,
          label: `举荐信 ×${packCost} 补齐 +${MEDAL_SHARD_PACK_SIZE} 碎片 (持有 ${medals})`,
          tone: canMedal ? 'gold' : 'muted',
          fontSize: 11.5,
          skinCache,
          textures,
          allowTapWhenMuted: true,
          labelId: 'qa:staffMedalBtn',
          onTap: () => {
            if (!canMedal) {
              sound.error();
              shakeNode(mBtn, 4);
              opts.onToast(`举荐信不足（当前 ${medals}/${packCost}），满星名师重复邀约可获得`);
              return;
            }
            const r = gameState.redeemStaffByMedals(st.id);
            if (r.ok) {
              sound.staffStarUp();
              opts.onToast(`已为 ${st.name} 补齐 ${r.shardsAdded} 履历碎片`);
              opts.onRefreshLobby();
              onStateChange({ ...state });
            }
          }
        });
        mBtn.y = actionY;
        panel.addChild(mBtn);
      }
    } else {
      const maxTxt = new Text({
        text: '已达 5★ 沙龙巅峰合伙人',
        style: { fontFamily: FONT_STACK, fontSize: 12, fontWeight: '900', fill: 0xb6761b }
      });
      maxTxt.anchor.set(0.5);
      maxTxt.y = actionY;
      panel.addChild(maxTxt);
    }
  } else {
    const unlockCost = MEDAL_UNLOCK_COST[st.rarity];
    if (medals > 0) {
      const canRedeem = medals >= unlockCost;
      const rBtn = createJuicyButton({
        w: cardW - 56,
        h: 44,
        label: `以举荐信定向邀约 (${medals}/${unlockCost})`,
        tone: canRedeem ? 'gold' : 'muted',
        fontSize: 12,
        skinCache,
        textures,
        allowTapWhenMuted: true,
        labelId: 'qa:staffMedalBtn',
        onTap: () => {
          if (!canRedeem) {
            sound.error();
            shakeNode(rBtn, 4);
            opts.onToast(`尚差 ${unlockCost - medals} 封举荐信`);
            return;
          }
          const r = gameState.redeemStaffByMedals(st.id);
          if (r.ok) {
            sound.gachaReveal(st.rarity);
            opts.onConfetti(24);
            opts.onToast(`${st.name} 已受邀入驻沙龙`);
            opts.onRefreshLobby();
            onStateChange({ ...state });
          }
        }
      });
      rBtn.y = actionY;
      panel.addChild(rBtn);
    } else {
      const lockTip = new Text({
        text: '通过「沙龙邀约」结识后入驻团队',
        style: { fontFamily: FONT_STACK, fontSize: 11.5, fontWeight: '800', fill: 0x8f673e }
      });
      lockTip.anchor.set(0.5);
      lockTip.y = actionY;
      panel.addChild(lockTip);
    }
  }

  dialog.addChild(panel);
}

function renderProbInfoOverlay(opts: StaffModalRenderOpts) {
  const { dialog, w, h, state, skinCache, textures, onStateChange } = opts;
  const scrim = new Graphics();
  scrim.rect(-w / 2, -h / 2, w, h).fill({ color: 0x1b0e06, alpha: 0.56 });
  scrim.eventMode = 'static';
  scrim.on('pointertap', (e) => {
    e.stopPropagation();
    sound.uiClick();
    onStateChange({ ...state, showProbInfo: false });
  });
  dialog.addChild(scrim);

  const boxW = Math.min(326, w - 30);
  const boxH = Math.min(358, h - 50);
  const box = new Container();
  box.eventMode = 'static';
  box.on('pointertap', (e) => e.stopPropagation());

  const bgTex = BoardSkinBaker.bakePopupModal(boxW, boxH);
  const bgSp = new Sprite(bgTex);
  bgSp.anchor.set(0.5);
  bgSp.width = boxW + 14;
  bgSp.height = boxH + 14;
  box.addChild(bgSp);

  const closeBtn = createCloseButton({
    skinCache,
    labelId: 'qa:gachaInfoClose',
    onTap: () => {
      sound.uiClick();
      onStateChange({ ...state, showProbInfo: false });
    }
  });
  closeBtn.x = boxW / 2 - 22;
  closeBtn.y = -boxH / 2 + 24;
  box.addChild(closeBtn);

  const t = new Text({
    text: '沙龙名录与邀约说明',
    style: { fontFamily: FONT_STACK, fontSize: 15.5, fontWeight: '900', fill: 0x4e260b }
  });
  t.anchor.set(0.5);
  t.y = -boxH / 2 + 26;
  box.addChild(t);

  const bodyStr = [
    '【品级基础概率（含保底综合概率）】',
    '· SSR 首席名师（曜石黑金）：5.0%（综合 6.0%）',
    '· SR 特聘名师（祖母绿）：25.0%（综合 28.1%）',
    '· R 资深顾问（象牙白）：70.0%（综合 65.9%）',
    '',
    '【礼遇保底规则】',
    '· 连续 10 次邀约必得至少 1 位 SR 或以上名师。',
    '· 连续 30 次未遇首席名师后，每次概率递增 +8%，第 40 次 100% 必遇 SSR 首席名师。',
    '· 前 2 位结识的 SSR 首席名师必定不重复。',
    '',
    '【履历晋升与举荐信】',
    '· 重复结识将自动转为该名师履历碎片（R+10 / SR+20 / SSR+30），用于 1★→5★ 晋升。',
    '· 满 5★ 后再次结识将转化为「举荐信」，可在名师详情中定向邀约或补齐碎片。'
  ].join('\n');

  const body = new Text({
    text: bodyStr,
    style: {
      fontFamily: FONT_STACK,
      fontSize: 10.5,
      fontWeight: '700',
      fill: 0x5c3614,
      wordWrap: true,
      breakWords: true,
      wordWrapWidth: boxW - 36,
      lineHeight: 15
    }
  });
  body.x = -boxW / 2 + 18;
  body.y = -boxH / 2 + 54;
  box.addChild(body);

  const okBtn = createJuicyButton({
    w: 132,
    h: 44,
    label: '知晓',
    tone: 'gold',
    fontSize: 13,
    skinCache,
    textures,
    onTap: () => {
      sound.uiClick();
      onStateChange({ ...state, showProbInfo: false });
    }
  });
  okBtn.y = boxH / 2 - 34;
  box.addChild(okBtn);

  dialog.addChild(box);
}
