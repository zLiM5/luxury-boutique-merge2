import { Container, Graphics, Rectangle, Sprite, Text, Texture } from 'pixi.js';
import {
  BRANCH_LIST,
  CHAINS,
  formatCash,
  gameState,
  getItemMeta
} from '../core/GameState';
import { ChainKey } from '../core/types';
import { attachPressFeedback, createJuicyButton, UI_FONT_STACK } from '../core/UiFactory';
import { sound } from '../audio/SoundManager';
import { BoardSkinBaker } from './BoardSkinBaker';

const FONT_STACK = UI_FONT_STACK;

export const CODEX_CHAIN_ORDER: ChainKey[] = ['bag', 'acc', 'shoe', 'perf', 'watch', 'jewel'];

export const CODEX_CHAIN_META: Record<
  ChainKey,
  { title: string; short: string; icon: string }
> = {
  bag: { title: '经典高奢名包进化图鉴', short: '名包', icon: 'items/bag_04.png' },
  acc: { title: '丝巾高定配饰进化图鉴', short: '配饰', icon: 'items/acc_02.png' },
  shoe: { title: '高定奢品鞋履进化图鉴', short: '鞋履', icon: 'items/shoe_07.png' },
  perf: { title: '沙龙高定香氛进化图鉴', short: '香氛', icon: 'items/perf_04.png' },
  watch: { title: '瑞士传奇名表进化图鉴', short: '名表', icon: 'items/watch_08.png' },
  jewel: { title: '传世璀璨高珠进化图鉴', short: '高珠', icon: 'items/jewel_08.png' }
};

export interface CodexViewState {
  chain: ChainKey;
  selectedLv: number;
  focusLv?: number;
  focusChain?: ChainKey;
  targetLv?: number;
  targetChain?: ChainKey;
}

export interface CodexRenderOptions {
  dialog: Container;
  w: number;
  h: number;
  state: CodexViewState;
  textures: Map<string, Texture>;
  skinCache: Map<string, Texture>;
  onStateChange: (next: CodexViewState) => void;
  onClaimReward?: (chain: ChainKey, lv: number, energy: number) => void;
  onClaimAllRewards?: (count: number, totalEnergy: number) => void;
  onMissingTextures?: (missingKeys: string[]) => void;
}

function makeSprite(textures: Map<string, Texture>, assetKey: string, maxDim: number): Sprite | Container {
  const tex = textures.get(assetKey);
  if (tex && !tex.destroyed && tex.width > 0 && tex.height > 0) {
    const sp = new Sprite(tex);
    sp.anchor.set(0.5);
    const sc = Math.min(maxDim / tex.width, maxDim / tex.height);
    sp.scale.set(sc);
    return sp;
  }
  const fallback = new Graphics();
  const s = maxDim * 0.72;
  fallback
    .roundRect(-s / 2, -s / 2, s, s, 7)
    .fill({ color: 0xedd6ae, alpha: 0.75 })
    .stroke({ width: 1.2, color: 0xd1a86d });
  return fallback;
}

function pickDefaultLvForChain(chain: ChainKey, targetChain?: ChainKey, targetLv?: number): number {
  const list = CHAINS[chain];
  // 1. 优先定位可领奖的等级
  const claimable = list.find((m) => gameState.isCodexRewardClaimable(chain, m.lv));
  if (claimable) return claimable.lv;
  // 2. 其次定位订单目标
  if (targetChain === chain && targetLv) return targetLv;
  // 3. 其次定位棋盘当前最高级或已发现最高级
  const owned = gameState.getHighestOwnedLv(chain);
  if (owned > 0) return owned;
  const discovered = [...list].reverse().find((m) => gameState.isItemDiscovered(chain, m.lv));
  return discovered ? discovered.lv : 1;
}

/** 渲染高交互二奢进化图鉴内容（棋盘页与大堂页共用） */
export function populateCodexDialog(opts: CodexRenderOptions) {
  const {
    dialog,
    w,
    h,
    state,
    textures,
    skinCache,
    onStateChange,
    onClaimReward,
    onClaimAllRewards,
    onMissingTextures
  } = opts;
  const chainKey = state.chain;
  const items = CHAINS[chainKey];
  const metaInfo = CODEX_CHAIN_META[chainKey];
  const top = -h / 2;
  const bot = h / 2;

  const srcInfo = gameState.getSourceGeneratorForChain(chainKey);
  const neededKeys = new Set<string>([
    'ui/ui_energy.png',
    ...CODEX_CHAIN_ORDER.map((ch) => CODEX_CHAIN_META[ch].icon),
    ...items.map((m) => m.asset)
  ]);
  if (srcInfo) {
    neededKeys.add(srcInfo.gen.id === 'gen_bag' ? 'ui/gen_energy_chest.png' : srcInfo.gen.asset);
  }
  const missingKeys = Array.from(neededKeys).filter((k) => {
    const t = textures.get(k);
    return !t || t.destroyed || t.width <= 0 || t.height <= 0;
  });
  if (missingKeys.length > 0) {
    onMissingTextures?.(missingKeys);
  }

  const progress = gameState.getCodexProgress(chainKey);
  const totalProgress = gameState.getCodexProgress();
  const totalUnclaimed = gameState.getUnclaimedCodexCount();
  const totalUnclaimedEnergy = gameState.getTotalUnclaimedCodexEnergy();

  // 1. 顶部标题与收集进度
  const title = new Text({
    text: metaInfo.title,
    style: { fontFamily: FONT_STACK, fontSize: 15.5, fontWeight: '900', fill: 0x54290b }
  });
  title.anchor.set(0.5);
  title.x = -8;
  title.y = top + 22;
  if (title.width > w - 84) {
    title.scale.set((w - 84) / title.width);
  }
  dialog.addChild(title);

  const progText = new Text({
    text:
      totalUnclaimed > 0
        ? `本链已收录 ${progress.discovered}/${progress.total}  ·  全图鉴 ${totalProgress.discovered}/${totalProgress.total}  ·  可领 ${totalUnclaimed} 项`
        : `本链已收录 ${progress.discovered}/${progress.total}  ·  全图鉴 ${totalProgress.discovered}/${totalProgress.total}`,
    style: { fontFamily: FONT_STACK, fontSize: 10, fontWeight: '700', fill: 0x8b5e34 }
  });
  progText.anchor.set(0.5);
  if (progText.width > w - 32) {
    progText.scale.set((w - 32) / progText.width);
  }
  progText.y = top + 40;
  dialog.addChild(progText);

  // 2. 六大合成链切换 Tab 栏
  const tabPadX = 14;
  const tabGap = 5;
  const tabW = Math.floor((w - tabPadX * 2 - tabGap * (CODEX_CHAIN_ORDER.length - 1)) / CODEX_CHAIN_ORDER.length);
  const tabH = 38;
  const tabY = top + 72;

  CODEX_CHAIN_ORDER.forEach((ch, idx) => {
    const active = ch === chainKey;
    const unclaimed = gameState.getUnclaimedCodexCount(ch);
    const tx = -w / 2 + tabPadX + tabW / 2 + idx * (tabW + tabGap);

    const tab = new Container();
    tab.label = `qa:codexTab:${ch}`;
    tab.x = tx;
    tab.y = tabY;

    const tabKey = `codex_tab_${tabW}_${tabH}_${active ? 1 : 0}`;
    let tabTex = skinCache.get(tabKey);
    if (!tabTex) {
      tabTex = BoardSkinBaker.bakeTabButton(tabW, tabH, active);
      skinCache.set(tabKey, tabTex);
    }
    const bg = new Sprite(tabTex);
    bg.anchor.set(0.5);
    bg.width = tabW + 8;
    bg.height = tabH + 8;
    tab.addChild(bg);

    const ico = makeSprite(textures, CODEX_CHAIN_META[ch].icon, 20);
    ico.y = -6;
    if (!active) ico.alpha = 0.85;
    tab.addChild(ico);

    const lbl = new Text({
      text: CODEX_CHAIN_META[ch].short,
      style: {
        fontFamily: FONT_STACK,
        fontSize: 9.5,
        fontWeight: active ? '900' : '700',
        fill: active ? 0x54290b : 0x855a30
      }
    });
    lbl.anchor.set(0.5);
    lbl.y = 11;
    tab.addChild(lbl);

    if (unclaimed > 0) {
      const dot = new Graphics();
      dot.circle(tabW / 2 - 4, -tabH / 2 + 4, 5.5).fill(0xe03131).stroke({ width: 1.4, color: 0xfff8eb });
      tab.addChild(dot);
    }

    tab.hitArea = new Rectangle(
      -Math.max(tabW, 44) / 2,
      -Math.max(tabH, 44) / 2,
      Math.max(tabW, 44),
      Math.max(tabH, 44)
    );
    attachPressFeedback(tab, {
      scaleDown: 0.92,
      onTap: () => {
        if (ch === chainKey) return;
        sound.uiClick();
        onStateChange({
          ...state,
          chain: ch,
          selectedLv: pickDefaultLvForChain(ch, state.targetChain, state.targetLv)
        });
      }
    });

    dialog.addChild(tab);
  });

  // 3. 产出途径（来源生成器）信息条 + 主副链快捷跳转
  const srcBarW = w - 28;
  const srcBarH = 34;
  const srcBarY = top + 114;

  const srcBar = new Container();
  srcBar.y = srcBarY;
  const srcBg = new Graphics();
  srcBg.roundRect(-srcBarW / 2, -srcBarH / 2, srcBarW, srcBarH, 10)
    .fill(0xf6e6c8)
    .stroke({ width: 1.2, color: 0xd6b07a });
  srcBar.addChild(srcBg);

  if (srcInfo) {
    const { gen, isSub } = srcInfo;
    const genAsset = gen.id === 'gen_bag' ? 'ui/gen_energy_chest.png' : gen.asset;
    const genSp = makeSprite(textures, genAsset, 26);
    genSp.x = -srcBarW / 2 + 19;
    srcBar.addChild(genSp);

    const branchUnlocked = gameState.state.unlockedBranches.includes(gen.unlockBranch);
    const branchMeta = BRANCH_LIST.find((b) => b.id === gen.unlockBranch);
    const ratePct = Math.round((gen.subChance || 0) * 100);

    let sourceText = isSub
      ? `来源：${gen.name}（概率 ${ratePct}% 伴生产出）`
      : `来源：${gen.name}（消耗 1 体力主产）`;
    if (!branchUnlocked && branchMeta) {
      sourceText = `来源：${gen.name}（解锁「${branchMeta.name}」获得）`;
    }

    const hasJumpBtn = (!isSub && !!gen.subChain) || isSub;
    const jumpW = hasJumpBtn ? 78 : 0;
    const maxSrcW = srcBarW - 44 - jumpW;

    const srcTxt = new Text({
      text: sourceText,
      style: {
        fontFamily: FONT_STACK,
        fontSize: 10.5,
        fontWeight: '800',
        fill: branchUnlocked ? 0x623613 : 0x9c4620
      }
    });
    srcTxt.anchor.set(0, 0.5);
    srcTxt.x = -srcBarW / 2 + 36;
    if (srcTxt.width > maxSrcW) {
      srcTxt.scale.set(maxSrcW / srcTxt.width);
    }
    srcBar.addChild(srcTxt);

    // 主链 ↔ 副链快捷切换按钮
    if (hasJumpBtn) {
      const targetJumpChain: ChainKey = isSub ? gen.mainChain : gen.subChain!;
      const jumpLabel = isSub
        ? `主产:${CODEX_CHAIN_META[targetJumpChain].short}→`
        : `伴生:${CODEX_CHAIN_META[targetJumpChain].short}→`;

      const jBtn = createJuicyButton({
        w: 72,
        h: 24,
        label: jumpLabel,
        tone: 'gold',
        skinCache,
        fontSize: 9.5,
        minHitSize: 44,
        onTap: () => {
          sound.uiClick();
          onStateChange({
            ...state,
            chain: targetJumpChain,
            selectedLv: pickDefaultLvForChain(targetJumpChain, state.targetChain, state.targetLv)
          });
        }
      });
      jBtn.x = srcBarW / 2 - 42;
      srcBar.addChild(jBtn);
    }
  }
  dialog.addChild(srcBar);

  // 4. 带进化箭头的合成链网格（垂直居中于可用高度）
  const detailH = 74;
  const detailCenterY = bot - detailH / 2 - 12;
  const gridTopLimit = srcBarY + srcBarH / 2 + 12;
  const gridBotLimit = detailCenterY - detailH / 2 - 10;
  const gridAvailH = Math.max(150, gridBotLimit - gridTopLimit);

  const cols = 4;
  const rows = Math.ceil(items.length / cols);
  const colGap = 16;
  const rowGap = 20;
  const maxSlotByW = Math.floor((w - 30 - (cols - 1) * colGap) / cols);
  const maxSlotByH = Math.floor((gridAvailH - (rows - 1) * rowGap - 14) / rows);
  const slotS = Math.max(44, Math.min(60, maxSlotByW, maxSlotByH));
  const slotTex = BoardSkinBaker.bakeRecessedSlot(slotS);

  const totalGridH = rows * slotS + (rows - 1) * rowGap + 12;
  const gridStartY = gridTopLimit + Math.max(0, (gridAvailH - totalGridH) / 2) + slotS / 2;

  // 收集当前订单需求集合，用于让未合成过的订单目标也清晰可见
  const activeOrderKeys = new Set<string>();
  gameState.state.orders.forEach((o) => o.reqs.forEach((r) => activeOrderKeys.add(`${r.chain}:${r.lv}`)));

  items.forEach((m, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    const sx = (c - (cols - 1) / 2) * (slotS + colGap);
    const sy = gridStartY + r * (slotS + rowGap);

    const discovered = gameState.isItemDiscovered(chainKey, m.lv);
    const isOrderNeed =
      (state.targetChain === chainKey && state.targetLv === m.lv) ||
      activeOrderKeys.has(`${chainKey}:${m.lv}`);
    const isCurrentFocus = state.focusChain === chainKey && state.focusLv === m.lv;
    const isSelected = state.selectedLv === m.lv;
    const claimable = gameState.isCodexRewardClaimable(chainKey, m.lv);

    // 格子间进化方向箭头 →
    if (i < items.length - 1 && c < cols - 1) {
      const arrow = new Text({
        text: '→',
        style: {
          fontFamily: FONT_STACK,
          fontSize: 12,
          fontWeight: '900',
          fill: discovered ? 0xb57229 : 0xc6a57a
        }
      });
      arrow.anchor.set(0.5);
      arrow.x = sx + slotS / 2 + colGap / 2;
      arrow.y = sy;
      dialog.addChild(arrow);
    }

    const box = new Container();
    box.x = sx;
    box.y = sy;

    const sBg = new Sprite(slotTex);
    sBg.anchor.set(0.5);
    sBg.width = slotS;
    sBg.height = slotS;
    box.addChild(sBg);

    // 物品图标（已发现全彩；订单需求半透预览；未发现深棕剪影 + 问号）
    const sp = makeSprite(textures, m.asset, slotS * 0.74);
    if (!discovered) {
      if (isOrderNeed) {
        sp.alpha = 0.68;
      } else {
        if (sp instanceof Sprite) {
          sp.tint = 0x5c3618;
        }
        sp.alpha = 0.32;
      }
    }
    box.addChild(sp);

    if (!discovered && !isOrderNeed) {
      const q = new Text({
        text: '?',
        style: {
          fontFamily: FONT_STACK,
          fontSize: Math.round(slotS * 0.42),
          fontWeight: '900',
          fill: 0x7b4c24
        }
      });
      q.anchor.set(0.5);
      box.addChild(q);
    }

    // 边框优先级：选中查看 > 可领奖 > 订单目标 > 当前棋盘选中
    if (isSelected) {
      const sel = new Graphics();
      sel.roundRect(-slotS / 2 - 1, -slotS / 2 - 1, slotS + 2, slotS + 2, 12)
        .stroke({ width: 2.8, color: 0xf08c00 });
      box.addChild(sel);
    } else if (claimable) {
      const glow = new Graphics();
      glow.roundRect(-slotS / 2, -slotS / 2, slotS, slotS, 11)
        .stroke({ width: 2.2, color: 0x2ea824 });
      box.addChild(glow);
    } else if (isOrderNeed) {
      const ordBox = new Graphics();
      ordBox.roundRect(-slotS / 2, -slotS / 2, slotS, slotS, 11)
        .stroke({ width: 2, color: 0x2f9e44 });
      box.addChild(ordBox);
    } else if (isCurrentFocus) {
      const curBox = new Graphics();
      curBox.roundRect(-slotS / 2, -slotS / 2, slotS, slotS, 11)
        .stroke({ width: 2, color: 0xd98218 });
      box.addChild(curBox);
    }

    // 左上角语义微标签（订单 / 当前）
    if (isOrderNeed || isCurrentFocus) {
      const tagColor = isOrderNeed ? 0x2b8a3e : 0xd97706;
      const tagText = isOrderNeed ? '订单' : '当前';
      const tagBg = new Graphics();
      tagBg.roundRect(-slotS / 2 - 2, -slotS / 2 - 6, 26, 13, 6.5)
        .fill(tagColor)
        .stroke({ width: 1.2, color: 0xfff8eb });
      const tLbl = new Text({
        text: tagText,
        style: { fontFamily: FONT_STACK, fontSize: 8, fontWeight: '900', fill: 0xffffff }
      });
      tLbl.anchor.set(0.5);
      tLbl.x = -slotS / 2 + 11;
      tLbl.y = -slotS / 2 + 0.5;
      box.addChild(tagBg, tLbl);
    }

    // 右上角可领奖红点徽章
    if (claimable) {
      const rDot = new Graphics();
      rDot.circle(slotS / 2 - 4, -slotS / 2 + 4, 6.5).fill(0xe03131).stroke({ width: 1.4, color: 0xfff8eb });
      const rTxt = new Text({
        text: '领',
        style: { fontFamily: FONT_STACK, fontSize: 7.5, fontWeight: '900', fill: 0xffffff }
      });
      rTxt.anchor.set(0.5);
      rTxt.x = slotS / 2 - 4;
      rTxt.y = -slotS / 2 + 4;
      box.addChild(rDot, rTxt);
    }

    const lbl = new Text({
      text: `Lv.${m.lv}`,
      style: {
        fontFamily: FONT_STACK,
        fontSize: 9.5,
        fontWeight: isSelected ? '900' : '800',
        fill: isSelected ? 0xb45309 : discovered ? 0x6b3d16 : 0x9c7b58
      }
    });
    lbl.anchor.set(0.5);
    lbl.y = slotS / 2 + 9;
    box.addChild(lbl);

    attachPressFeedback(box, {
      scaleDown: 0.92,
      onTap: () => {
        sound.uiClick();
        onStateChange({ ...state, selectedLv: m.lv });
      }
    });

    dialog.addChild(box);
  });

  // 5. 底部选中单品详情条（二奢名称 + 参考市值 + 进化说明 + 首合领奖按钮）
  const selLv = Math.min(items.length, Math.max(1, state.selectedLv || 1));
  const selMeta = getItemMeta(chainKey, selLv);
  const selDiscovered = gameState.isItemDiscovered(chainKey, selLv);
  const selOrderNeed =
    (state.targetChain === chainKey && state.targetLv === selLv) ||
    activeOrderKeys.has(`${chainKey}:${selLv}`);
  const isMaxLv = selLv >= items.length;

  const detW = w - 28;
  const det = new Container();
  det.y = detailCenterY;

  const detBg = new Graphics();
  detBg.roundRect(-detW / 2, -detailH / 2, detW, detailH, 14)
    .fill(0xfff5df)
    .stroke({ width: 1.8, color: 0xd9a75a });
  det.addChild(detBg);

  const detIconBg = new Graphics();
  detIconBg.roundRect(-detW / 2 + 8, -26, 52, 52, 11)
    .fill(0xf0dbb5)
    .stroke({ width: 1.2, color: 0xd1a86d });
  det.addChild(detIconBg);

  const detSp = makeSprite(textures, selMeta.asset, 42);
  detSp.x = -detW / 2 + 34;
  if (!selDiscovered && !selOrderNeed) {
    if (detSp instanceof Sprite) detSp.tint = 0x5c3618;
    detSp.alpha = 0.35;
  }
  det.addChild(detSp);

  if (!selDiscovered && !selOrderNeed) {
    const q2 = new Text({
      text: '?',
      style: { fontFamily: FONT_STACK, fontSize: 20, fontWeight: '900', fill: 0x7b4c24 }
    });
    q2.anchor.set(0.5);
    q2.x = -detW / 2 + 34;
    det.addChild(q2);
  }

  const rightActionW = totalUnclaimed > 0 ? 110 : selDiscovered ? 58 : 10;
  const textLeft = -detW / 2 + 68;
  const textMaxW = detW - 76 - rightActionW;

  const nameStr = selDiscovered || selOrderNeed
    ? `Lv.${selLv} ${selMeta.name}${isMaxLv ? ' · MAX' : ''}`
    : `Lv.${selLv} 未解锁高奢珍品`;

  const nameTxt = new Text({
    text: nameStr,
    style: { fontFamily: FONT_STACK, fontSize: 13.5, fontWeight: '900', fill: 0x54290b }
  });
  nameTxt.anchor.set(0, 0.5);
  nameTxt.x = textLeft;
  nameTxt.y = -15;
  if (nameTxt.width > textMaxW) {
    nameTxt.scale.set(textMaxW / nameTxt.width);
  }
  det.addChild(nameTxt);

  const valLine = selDiscovered || selOrderNeed
    ? `参考市值 ${formatCash(selMeta.val)}${selOrderNeed ? '  ·  顾客急需' : ''}`
    : `将 2 个 Lv.${Math.max(1, selLv - 1)} 合成即可解锁`;
  const valTxt = new Text({
    text: valLine,
    style: {
      fontFamily: FONT_STACK,
      fontSize: 10.5,
      fontWeight: '800',
      fill: selOrderNeed ? 0x2b8a3e : 0xb05a14
    }
  });
  valTxt.anchor.set(0, 0.5);
  valTxt.x = textLeft;
  valTxt.y = 3;
  if (valTxt.width > textMaxW) {
    valTxt.scale.set(textMaxW / valTxt.width);
  }
  det.addChild(valTxt);

  const tipLine = isMaxLv
    ? '该系列最高等级传世藏品'
    : selDiscovered
      ? `2 个同款可进化为 Lv.${selLv + 1}`
      : '首次合成解锁可领体力奖励';
  const tipTxt = new Text({
    text: tipLine,
    style: { fontFamily: FONT_STACK, fontSize: 9.5, fontWeight: '700', fill: 0x8b6238 }
  });
  tipTxt.anchor.set(0, 0.5);
  tipTxt.x = textLeft;
  tipTxt.y = 19;
  if (tipTxt.width > textMaxW) {
    tipTxt.scale.set(textMaxW / tipTxt.width);
  }
  det.addChild(tipTxt);

  // 右侧：全图鉴一键领取奖励按钮 或 已收录小章
  if (totalUnclaimed > 0) {
    const claimAllBtn = createJuicyButton({
      w: 102,
      h: 36,
      label: `一键领 +${totalUnclaimedEnergy}`,
      tone: 'green',
      skinCache,
      textures,
      iconKey: 'ui/ui_energy.png',
      iconSize: 15,
      fontSize: 11,
      minHitSize: 44,
      labelId: 'qa:codexClaimAll',
      onTap: () => {
        const res = gameState.claimAllCodexRewards();
        if (res.ok) {
          sound.renovateMagic();
          if (onClaimAllRewards) {
            onClaimAllRewards(res.count, res.totalEnergy);
          } else {
            onClaimReward?.(chainKey, selLv, res.totalEnergy);
          }
          onStateChange({ ...state });
        }
      }
    });
    claimAllBtn.x = detW / 2 - 57;

    const badgeDot = new Graphics();
    badgeDot.circle(47, -15, 7.5).fill(0xe03131).stroke({ width: 1.4, color: 0xfff8eb });
    const badgeNum = new Text({
      text: totalUnclaimed > 9 ? '9+' : String(totalUnclaimed),
      style: { fontFamily: FONT_STACK, fontSize: 8.5, fontWeight: '900', fill: 0xffffff }
    });
    badgeNum.anchor.set(0.5);
    badgeNum.x = 47;
    badgeNum.y = -15;
    claimAllBtn.addChild(badgeDot, badgeNum);

    det.addChild(claimAllBtn);
  } else if (selDiscovered) {
    const badge = new Container();
    badge.x = detW / 2 - 32;
    const bBg = new Graphics();
    bBg.roundRect(-24, -11, 48, 22, 11).fill(0xe9d3ab).stroke({ width: 1.2, color: 0xc89d60 });
    const bTxt = new Text({
      text: '已收录',
      style: { fontFamily: FONT_STACK, fontSize: 9.5, fontWeight: '800', fill: 0x6f4219 }
    });
    bTxt.anchor.set(0.5);
    badge.addChild(bBg, bTxt);
    det.addChild(badge);
  }

  dialog.addChild(det);
}
