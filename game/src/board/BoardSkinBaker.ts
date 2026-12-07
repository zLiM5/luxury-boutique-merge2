import { Texture } from 'pixi.js';

const DPR = 2;

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * DPR);
  canvas.height = Math.ceil(h * DPR);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(DPR, DPR);
  return [canvas, ctx];
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export class BoardSkinBaker {
  /** 顶栏奶油香槟金立体胶囊（对标 05 概念图顶部 4 枚悬浮胶囊） */
  public static bakeHudPill(w: number, h: number, progressRatio?: number): Texture {
    const pad = 6;
    const [canvas, ctx] = createCanvas(w + pad * 2, h + pad * 2);
    const x = pad;
    const y = pad;
    const r = h / 2;

    // 柔和环境投影
    ctx.save();
    ctx.shadowColor = 'rgba(52, 26, 8, 0.34)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 3;
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = '#78471e';
    ctx.fill();
    ctx.restore();

    // 外层深棕描边 + 3D 底唇
    roundRectPath(ctx, x, y, w, h + 1.5, r);
    ctx.fillStyle = '#6c3d18';
    ctx.fill();

    // 香槟金金属外圈
    const rimGrad = ctx.createLinearGradient(0, y, 0, y + h);
    rimGrad.addColorStop(0, '#fff7e2');
    rimGrad.addColorStop(0.45, '#e2b879');
    rimGrad.addColorStop(1, '#a97435');
    roundRectPath(ctx, x + 1.4, y + 1.2, w - 2.8, h - 2.4, r - 1.2);
    ctx.fillStyle = rimGrad;
    ctx.fill();

    // 奶油杏仁内槽
    const innerX = x + 3.4;
    const innerY = y + 3.2;
    const innerW = w - 6.8;
    const innerH = h - 6.4;
    const innerGrad = ctx.createLinearGradient(0, innerY, 0, innerY + innerH);
    innerGrad.addColorStop(0, '#e8d0aa');
    innerGrad.addColorStop(0.35, '#f7ebd4');
    innerGrad.addColorStop(1, '#fcf5e6');
    roundRectPath(ctx, innerX, innerY, innerW, innerH, innerH / 2);
    ctx.fillStyle = innerGrad;
    ctx.fill();

    // 可选等级经验条（左侧星星等级胶囊专用）
    if (typeof progressRatio === 'number' && progressRatio > 0) {
      ctx.save();
      roundRectPath(ctx, innerX + 1.5, innerY + 1.5, innerW - 3, innerH - 3, (innerH - 3) / 2);
      ctx.clip();
      const fillW = Math.max(8, (innerW - 3) * Math.min(1, progressRatio));
      const barGrad = ctx.createLinearGradient(0, innerY, 0, innerY + innerH);
      barGrad.addColorStop(0, '#ffe694');
      barGrad.addColorStop(0.55, '#f2b33d');
      barGrad.addColorStop(1, '#d4881c');
      roundRectPath(ctx, innerX + 1.5, innerY + 1.5, fillW, innerH - 3, (innerH - 3) / 2);
      ctx.fillStyle = barGrad;
      ctx.fill();
      ctx.restore();
    }

    // 顶部细微内凹阴影
    ctx.save();
    roundRectPath(ctx, innerX, innerY, innerW, innerH, innerH / 2);
    ctx.clip();
    ctx.strokeStyle = 'rgba(138, 90, 38, 0.28)';
    ctx.lineWidth = 2;
    roundRectPath(ctx, innerX, innerY + 0.8, innerW, innerH, innerH / 2);
    ctx.stroke();
    ctx.restore();

    return Texture.from(canvas);
  }

  /** 顾客右侧竖向奶油气泡订单卡（含左侧指向人物的连体圆润尖角） */
  public static bakeSpeechCard(w: number, h: number, isVip: boolean, isReady: boolean): Texture {
    const tailW = 9;
    const pad = 8;
    const [canvas, ctx] = createCanvas(w + tailW + pad * 2, h + pad * 2);
    const bx = pad + tailW;
    const by = pad;
    const r = 14;
    const tailY = by + h * 0.54;

    const traceBubble = (ox = 0, oy = 0) => {
      const x = bx + ox;
      const y = by + oy;
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, tailY + 7, r);
      ctx.lineTo(x, tailY + 6.5);
      ctx.quadraticCurveTo(x - tailW * 0.65, tailY + 3, x - tailW, tailY);
      ctx.quadraticCurveTo(x - tailW * 0.65, tailY - 3, x, tailY - 6.5);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    };

    // 立体投影
    ctx.save();
    ctx.shadowColor = 'rgba(48, 24, 6, 0.30)';
    ctx.shadowBlur = 9;
    ctx.shadowOffsetY = 4;
    traceBubble(0, 1.5);
    ctx.fillStyle = isVip ? '#8c5612' : '#8a5d32';
    ctx.fill();
    ctx.restore();

    // 外描边底色
    traceBubble(0, 1.5);
    ctx.fillStyle = isReady ? '#2f7c31' : isVip ? '#9c6214' : '#8b5e34';
    ctx.fill();

    // 主体奶油渐变
    traceBubble(0, 0);
    const grad = ctx.createLinearGradient(0, by, 0, by + h);
    if (isReady) {
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.55, '#f6fff3');
      grad.addColorStop(1, '#e3f7dc');
    } else if (isVip) {
      grad.addColorStop(0, '#fffef7');
      grad.addColorStop(0.5, '#fff5da');
      grad.addColorStop(1, '#f9e3ad');
    } else {
      grad.addColorStop(0, '#fffefb');
      grad.addColorStop(0.6, '#fbf2e1');
      grad.addColorStop(1, '#f1dfc2');
    }
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.lineWidth = 2;
    ctx.strokeStyle = isReady ? '#56b849' : isVip ? '#e0a43b' : '#cba06d';
    ctx.stroke();

    // 内部顶部白色瓷感高光边
    ctx.save();
    traceBubble(0, 0);
    ctx.clip();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.lineWidth = 2.5;
    traceBubble(0, 1.4);
    ctx.stroke();
    ctx.restore();

    return Texture.from(canvas);
  }

  /** 未集齐订单底部柔和凹槽底托 */
  public static bakePendingSlot(w: number, h: number): Texture {
    const [canvas, ctx] = createCanvas(w + 4, h + 4);
    roundRectPath(ctx, 2, 2, w, h, 9);
    const g = ctx.createLinearGradient(0, 2, 0, 2 + h);
    g.addColorStop(0, '#e3cfa9');
    g.addColorStop(1, '#eeddc0');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = '#c8aa7b';
    ctx.stroke();
    return Texture.from(canvas);
  }

  /**
   * 1:1 概念图四层雕花胡桃木+香槟金立体画框 & 无缝内凹 7x9 双色棋盘
   */
  public static bakeSculptedBoard(
    boardW: number,
    boardH: number,
    framePad: number,
    cellSize: number,
    cols: number,
    rows: number
  ): Texture {
    const shadowMargin = 10;
    const [canvas, ctx] = createCanvas(boardW + shadowMargin * 2, boardH + shadowMargin * 2);
    const ox = shadowMargin;
    const oy = shadowMargin;

    // 1. 棋盘落台厚重阴影
    ctx.save();
    ctx.shadowColor = 'rgba(28, 12, 3, 0.52)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 6;
    roundRectPath(ctx, ox, oy, boardW, boardH, 22);
    ctx.fillStyle = '#4a260e';
    ctx.fill();
    ctx.restore();

    // 2. 最外层暖焦糖胡桃木厚边框（对标概念图温润暖木金画框色调）
    const woodGrad = ctx.createLinearGradient(0, oy, 0, oy + boardH);
    woodGrad.addColorStop(0, '#965d2d');
    woodGrad.addColorStop(0.5, '#76441d');
    woodGrad.addColorStop(1, '#562e11');
    roundRectPath(ctx, ox, oy, boardW, boardH, 22);
    ctx.fillStyle = woodGrad;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#47240c';
    ctx.stroke();

    // 外木框顶部微高光
    ctx.save();
    roundRectPath(ctx, ox + 1.5, oy + 1.5, boardW - 3, boardH - 3, 20.5);
    ctx.strokeStyle = 'rgba(255, 222, 168, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    // 3. 第二层浮雕香槟金金属画框
    const m1 = 4.5;
    const goldGrad = ctx.createLinearGradient(ox, oy, ox + boardW * 0.35, oy + boardH);
    goldGrad.addColorStop(0, '#fff2cf');
    goldGrad.addColorStop(0.28, '#e3b56e');
    goldGrad.addColorStop(0.68, '#d49d4f');
    goldGrad.addColorStop(1, '#9f6924');
    roundRectPath(ctx, ox + m1, oy + m1, boardW - m1 * 2, boardH - m1 * 2, 18);
    ctx.fillStyle = goldGrad;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#6c3e16';
    ctx.stroke();

    // 金框高光脊线
    roundRectPath(ctx, ox + m1 + 2, oy + m1 + 2, boardW - (m1 + 2) * 2, boardH - (m1 + 2) * 2, 16);
    ctx.strokeStyle = 'rgba(255, 249, 228, 0.72)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // 4. 第三层内嵌木槽沟壑
    const wellX = ox + framePad;
    const wellY = oy + framePad;
    const wellW = cols * cellSize;
    const wellH = rows * cellSize;

    roundRectPath(ctx, wellX - 3, wellY - 3, wellW + 6, wellH + 6, 13);
    ctx.fillStyle = '#6f411b';
    ctx.fill();

    // 5. 无缝内凹 7x9 暖象牙 & 香槟驼色格纹（0 缝隙，真实棋盘质感！）
    ctx.save();
    roundRectPath(ctx, wellX, wellY, wellW, wellH, 10);
    ctx.clip();

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const tx = wellX + c * cellSize;
        const ty = wellY + r * cellSize;
        const isLight = (r + c) % 2 === 0;
        const g = ctx.createLinearGradient(tx, ty, tx, ty + cellSize);
        if (isLight) {
          g.addColorStop(0, '#faf2e4');
          g.addColorStop(1, '#f3e6ce');
        } else {
          g.addColorStop(0, '#e3cca6');
          g.addColorStop(1, '#d9be94');
        }
        ctx.fillStyle = g;
        ctx.fillRect(tx, ty, cellSize + 0.4, cellSize + 0.4);

        // 极其克制的瓷砖微倒角高光（非网页粗边框）
        ctx.strokeStyle = isLight ? 'rgba(255, 253, 248, 0.55)' : 'rgba(255, 244, 222, 0.25)';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(tx + 0.5, ty + 0.5, cellSize - 1, cellSize - 1);
      }
    }

    // 棋盘四壁内凹环境暗角阴影（让棋盘真正沉入雕花画框内部！）
    const topSh = ctx.createLinearGradient(0, wellY, 0, wellY + 14);
    topSh.addColorStop(0, 'rgba(66, 35, 10, 0.30)');
    topSh.addColorStop(1, 'rgba(66, 35, 10, 0)');
    ctx.fillStyle = topSh;
    ctx.fillRect(wellX, wellY, wellW, 14);

    const leftSh = ctx.createLinearGradient(wellX, 0, wellX + 10, 0);
    leftSh.addColorStop(0, 'rgba(66, 35, 10, 0.20)');
    leftSh.addColorStop(1, 'rgba(66, 35, 10, 0)');
    ctx.fillStyle = leftSh;
    ctx.fillRect(wellX, wellY, 10, wellH);

    const rightSh = ctx.createLinearGradient(wellX + wellW - 10, 0, wellX + wellW, 0);
    rightSh.addColorStop(0, 'rgba(66, 35, 10, 0)');
    rightSh.addColorStop(1, 'rgba(66, 35, 10, 0.18)');
    ctx.fillStyle = rightSh;
    ctx.fillRect(wellX + wellW - 10, wellY, 10, wellH);

    ctx.restore();

    // 内框金色压边细线 + 四角欧式浮雕卷草角花（对标概念图画框转角雕花！）
    roundRectPath(ctx, wellX - 0.5, wellY - 0.5, wellW + 1, wellH + 1, 10.5);
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#8b5422';
    ctx.stroke();

    const corners: [number, number, number, number][] = [
      [wellX, wellY, 1, 1],
      [wellX + wellW, wellY, -1, 1],
      [wellX, wellY + wellH, 1, -1],
      [wellX + wellW, wellY + wellH, -1, -1]
    ];
    corners.forEach(([cx, cy, sx, sy]) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(sx, sy);
      ctx.beginPath();
      ctx.moveTo(-2, 24);
      ctx.quadraticCurveTo(-2, -2, 24, -2);
      ctx.quadraticCurveTo(13, 2.5, 9, 6.5);
      ctx.arc(9.5, 9.5, 3.2, -Math.PI * 0.25, Math.PI * 1.15);
      ctx.quadraticCurveTo(2.5, 13, -2, 24);
      ctx.closePath();
      const cg = ctx.createLinearGradient(-2, -2, 16, 16);
      cg.addColorStop(0, '#fff6d8');
      cg.addColorStop(0.55, '#eab968');
      cg.addColorStop(1, '#b87c2e');
      ctx.fillStyle = cg;
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = '#754419';
      ctx.stroke();
      ctx.restore();
    });

    return Texture.from(canvas);
  }

  /** 底部栏圆角立体奶油金框底座（左店铺钮 / 中物品铭牌 / 右保险柜钮） */
  public static bakeDockPanel(w: number, h: number, radius = 18): Texture {
    const pad = 7;
    const [canvas, ctx] = createCanvas(w + pad * 2, h + pad * 2);
    const x = pad;
    const y = pad;

    // 落台投影
    ctx.save();
    ctx.shadowColor = 'rgba(20, 8, 2, 0.48)';
    ctx.shadowBlur = 9;
    ctx.shadowOffsetY = 4;
    roundRectPath(ctx, x, y, w, h + 2, radius);
    ctx.fillStyle = '#4e290f';
    ctx.fill();
    ctx.restore();

    // 底部 3D 深棕立体厚唇
    roundRectPath(ctx, x, y + 2.5, w, h, radius);
    ctx.fillStyle = '#5c3112';
    ctx.fill();

    // 外层香槟金立体凸边
    const goldRim = ctx.createLinearGradient(0, y, 0, y + h);
    goldRim.addColorStop(0, '#fff4d4');
    goldRim.addColorStop(0.5, '#dfb068');
    goldRim.addColorStop(1, '#9e6825');
    roundRectPath(ctx, x, y, w, h, radius);
    ctx.fillStyle = goldRim;
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = '#633614';
    ctx.stroke();

    // 内部温暖羊皮奶油面板
    const inM = 4;
    const bodyGrad = ctx.createLinearGradient(0, y + inM, 0, y + h - inM);
    bodyGrad.addColorStop(0, '#fffcf4');
    bodyGrad.addColorStop(0.65, '#f6e7cb');
    bodyGrad.addColorStop(1, '#ead3ad');
    roundRectPath(ctx, x + inM, y + inM, w - inM * 2, h - inM * 2, radius - 3.5);
    ctx.fillStyle = bodyGrad;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = '#cfa366';
    ctx.stroke();

    // 顶部白色果冻高光弧
    ctx.save();
    roundRectPath(ctx, x + inM + 2, y + inM + 1.5, w - (inM + 2) * 2, 10, radius - 5);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();

    return Texture.from(canvas);
  }

  /** 柜台石材压条与底部深胡桃木实木台面 */
  public static bakeCounterWood(w: number, h: number, counterLineY: number): Texture {
    const [canvas, ctx] = createCanvas(w, h);

    // 柜台前沿暖香槟大理石横梁（承托三位半身顾客）
    const ledgeH = 14;
    const ledgeY = counterLineY - 6;
    const ledgeGrad = ctx.createLinearGradient(0, ledgeY, 0, ledgeY + ledgeH);
    ledgeGrad.addColorStop(0, '#fff5df');
    ledgeGrad.addColorStop(0.45, '#DFC195');
    ledgeGrad.addColorStop(1, '#8d5b2d');
    ctx.fillStyle = ledgeGrad;
    ctx.fillRect(0, ledgeY, w, ledgeH);

    ctx.strokeStyle = '#6b3f19';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, ledgeY);
    ctx.lineTo(w, ledgeY);
    ctx.stroke();

    // 棋盘中下部深胡桃木护墙板/柜体
    const woodGrad = ctx.createLinearGradient(0, counterLineY + 6, 0, h);
    woodGrad.addColorStop(0, '#7d4c25');
    woodGrad.addColorStop(0.7, '#643919');
    woodGrad.addColorStop(1, '#48260e');
    ctx.fillStyle = woodGrad;
    ctx.fillRect(0, counterLineY + 6, w, h - counterLineY);

    // 竖向实木拼板纹理暗线（概念图底部真实木柜肌理）
    const plankCount = 7;
    const pw = w / plankCount;
    for (let i = 1; i < plankCount; i++) {
      const px = Math.round(i * pw);
      ctx.strokeStyle = 'rgba(38, 16, 4, 0.32)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, counterLineY + 8);
      ctx.lineTo(px, h);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255, 210, 150, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px + 1.5, counterLineY + 8);
      ctx.lineTo(px + 1.5, h);
      ctx.stroke();
    }

    return Texture.from(canvas);
  }

  /** 内圈封印单品的半透明手绘丝缕蛛网层（彻底告别黄色十字硬线！） */
  public static bakeCobwebOverlay(size: number): Texture {
    const [canvas, ctx] = createCanvas(size, size);
    ctx.save();
    roundRectPath(ctx, 1, 1, size - 2, size - 2, 8);
    ctx.clip();

    // 柔和蒙尘暗角
    const dust = ctx.createRadialGradient(size / 2, size / 2, size * 0.12, size / 2, size / 2, size * 0.68);
    dust.addColorStop(0, 'rgba(244, 232, 212, 0.14)');
    dust.addColorStop(1, 'rgba(120, 88, 52, 0.36)');
    ctx.fillStyle = dust;
    ctx.fillRect(0, 0, size, size);

    // 左上角与右上角自然蛛丝弧网
    const drawCornerWeb = (ox: number, oy: number, startAng: number, endAng: number) => {
      ctx.strokeStyle = 'rgba(255, 250, 240, 0.72)';
      ctx.lineWidth = 1.15;
      const rays = 5;
      for (let i = 0; i <= rays; i++) {
        const a = startAng + ((endAng - startAng) * i) / rays;
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.lineTo(ox + Math.cos(a) * size * 0.68, oy + Math.sin(a) * size * 0.68);
        ctx.stroke();
      }
      for (const rad of [size * 0.2, size * 0.36, size * 0.52]) {
        ctx.beginPath();
        for (let i = 0; i <= rays; i++) {
          const a = startAng + ((endAng - startAng) * i) / rays;
          const px = ox + Math.cos(a) * rad;
          const py = oy + Math.sin(a) * rad;
          if (i === 0) ctx.moveTo(px, py);
          else {
            const prevA = startAng + ((endAng - startAng) * (i - 0.5)) / rays;
            ctx.quadraticCurveTo(
              ox + Math.cos(prevA) * (rad * 0.86),
              oy + Math.sin(prevA) * (rad * 0.86),
              px,
              py
            );
          }
        }
        ctx.stroke();
      }
    };

    drawCornerWeb(0, 0, 0.05, Math.PI * 0.48);
    drawCornerWeb(size, 0, Math.PI * 0.54, Math.PI * 0.95);
    ctx.restore();
    return Texture.from(canvas);
  }

  /** 合成高光暖金星芒光晕（温润奶油金径向柔光，无生硬十字细刺） */
  public static bakeGoldenBloom(size: number): Texture {
    const [canvas, ctx] = createCanvas(size, size);
    const cx = size / 2;
    const cy = size / 2;

    const rad = ctx.createRadialGradient(cx, cy, 4, cx, cy, size * 0.48);
    rad.addColorStop(0, 'rgba(255, 252, 230, 0.96)');
    rad.addColorStop(0.36, 'rgba(255, 214, 102, 0.68)');
    rad.addColorStop(0.72, 'rgba(245, 174, 58, 0.20)');
    rad.addColorStop(1, 'rgba(245, 174, 58, 0)');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, size, size);

    return Texture.from(canvas);
  }

  /** 紫光假货柔和径向呼吸光晕（取代生硬紫色圆饼） */
  public static bakeVioletBloom(size: number): Texture {
    const [canvas, ctx] = createCanvas(size, size);
    const cx = size / 2;
    const cy = size / 2;
    const rad = ctx.createRadialGradient(cx, cy, 2, cx, cy, size * 0.48);
    rad.addColorStop(0, 'rgba(225, 175, 255, 0.72)');
    rad.addColorStop(0.55, 'rgba(180, 102, 255, 0.32)');
    rad.addColorStop(1, 'rgba(155, 72, 240, 0)');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, size, size);
    return Texture.from(canvas);
  }

  /** 晶莹虹彩肥皂泡泡球体（彻底告别“📺白嫖”文字框） */
  public static bakeIridescentBubble(size: number): Texture {
    const [canvas, ctx] = createCanvas(size, size);
    const cx = size / 2;
    const cy = size / 2;
    const r = size * 0.44;

    const body = ctx.createRadialGradient(cx - r * 0.25, cy - r * 0.25, r * 0.1, cx, cy, r);
    body.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
    body.addColorStop(0.62, 'rgba(175, 236, 255, 0.22)');
    body.addColorStop(0.86, 'rgba(255, 196, 240, 0.45)');
    body.addColorStop(1, 'rgba(255, 252, 230, 0.78)');

    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = body;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.stroke();

    // 左上果冻反光月牙
    ctx.save();
    ctx.translate(cx - r * 0.38, cy - r * 0.38);
    ctx.rotate(-Math.PI / 4);
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 0.28, r * 0.11, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.86)';
    ctx.fill();
    ctx.restore();

    // 右下次级反光点
    ctx.beginPath();
    ctx.arc(cx + r * 0.42, cy + r * 0.42, r * 0.08, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.fill();

    return Texture.from(canvas);
  }

  /** 选中格柔和香槟金四角游标 */
  public static bakeSelectionCursor(size: number): Texture {
    const [canvas, ctx] = createCanvas(size, size);
    const m = 2.5;
    const len = size * 0.26;
    const r = 8;

    ctx.strokeStyle = '#ff9f1c';
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';

    const drawCorner = (ox: number, oy: number, sx: number, sy: number) => {
      ctx.save();
      ctx.translate(ox, oy);
      ctx.scale(sx, sy);
      ctx.beginPath();
      ctx.moveTo(m, m + len);
      ctx.arcTo(m, m, m + len, m, r);
      ctx.lineTo(m + len, m);
      ctx.stroke();

      ctx.strokeStyle = '#fff9db';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.restore();
    };

    drawCorner(0, 0, 1, 1);
    drawCorner(size, 0, -1, 1);
    drawCorner(0, size, 1, -1);
    drawCorner(size, size, -1, -1);

    return Texture.from(canvas);
  }

  /** 游戏内弹窗雕花木金面板（用于保险柜与合成链图鉴，彻底告别白底网页弹窗） */
  public static bakePopupModal(w: number, h: number): Texture {
    return this.bakeDockPanel(w, h, 24);
  }

  /** 弹窗内凹丝绒格子槽 */
  public static bakeRecessedSlot(size: number): Texture {
    const [canvas, ctx] = createCanvas(size, size);
    const g = ctx.createLinearGradient(0, 0, 0, size);
    g.addColorStop(0, '#dfc8a2');
    g.addColorStop(1, '#f5e8cf');
    roundRectPath(ctx, 1.5, 1.5, size - 3, size - 3, 12);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = '#c49d68';
    ctx.stroke();
    return Texture.from(canvas);
  }

  /** 右侧紧凑顾客订单竖卡（纯需求物品紧凑卡片，供棋盘页左侧大老板娘坐镇构图专用） */
  public static bakeCompactOrderCard(w: number, h: number, isVip: boolean, isReady: boolean): Texture {
    const pad = 7;
    const [canvas, ctx] = createCanvas(w + pad * 2, h + pad * 2);
    const x = pad;
    const y = pad;
    const r = Math.min(13, Math.floor(h * 0.26));

    ctx.save();
    ctx.shadowColor = 'rgba(46, 22, 6, 0.30)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 4;
    roundRectPath(ctx, x, y + 1.5, w, h, r);
    ctx.fillStyle = isReady ? '#2c7a30' : isVip ? '#9c6214' : '#7d5027';
    ctx.fill();
    ctx.restore();

    roundRectPath(ctx, x, y + 1.5, w, h, r);
    ctx.fillStyle = isReady ? '#2f7c31' : isVip ? '#9c6214' : '#8b5e34';
    ctx.fill();

    roundRectPath(ctx, x, y, w, h, r);
    const grad = ctx.createLinearGradient(0, y, 0, y + h);
    if (isReady) {
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.55, '#f4fff1');
      grad.addColorStop(1, '#dff6d7');
    } else if (isVip) {
      grad.addColorStop(0, '#fffef7');
      grad.addColorStop(0.5, '#fff4d6');
      grad.addColorStop(1, '#f7dea2');
    } else {
      grad.addColorStop(0, '#fffefb');
      grad.addColorStop(0.6, '#faf0de');
      grad.addColorStop(1, '#efdcc0');
    }
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = isReady ? '#52b846' : isVip ? '#e0a43b' : '#cba06d';
    ctx.stroke();

    // 顶部内瓷白高光边
    ctx.save();
    roundRectPath(ctx, x, y, w, h, r);
    ctx.clip();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.lineWidth = 2.4;
    roundRectPath(ctx, x, y + 1.3, w, h, r);
    ctx.stroke();
    ctx.restore();

    return Texture.from(canvas);
  }

  /** 分离式订单奖励金额小胶囊（独立于上方需求物品卡） */
  public static bakeOrderRewardPill(w: number, h: number, isVip: boolean, isReady: boolean): Texture {
    const pad = 5;
    const [canvas, ctx] = createCanvas(w + pad * 2, h + pad * 2);
    const x = pad;
    const y = pad;
    const r = h / 2;

    ctx.save();
    ctx.shadowColor = 'rgba(46, 22, 6, 0.26)';
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 2;
    roundRectPath(ctx, x, y + 1.5, w, h, r);
    ctx.fillStyle = isReady ? '#2c7a30' : isVip ? '#9c6214' : '#8b5e34';
    ctx.fill();
    ctx.restore();

    roundRectPath(ctx, x, y + 1.5, w, h, r);
    ctx.fillStyle = isReady ? '#2c7a30' : isVip ? '#9c6214' : '#8b5e34';
    ctx.fill();

    roundRectPath(ctx, x, y, w, h, r);
    const grad = ctx.createLinearGradient(0, y, 0, y + h);
    if (isReady) {
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.55, '#eefce8');
      grad.addColorStop(1, '#d5f3c8');
    } else if (isVip) {
      grad.addColorStop(0, '#fffef5');
      grad.addColorStop(0.55, '#ffefc4');
      grad.addColorStop(1, '#f5d17d');
    } else {
      grad.addColorStop(0, '#fffdf7');
      grad.addColorStop(0.55, '#f8ead0');
      grad.addColorStop(1, '#ebd3ab');
    }
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.lineWidth = isReady || isVip ? 1.8 : 1.6;
    ctx.strokeStyle = isReady ? '#4cb543' : isVip ? '#dc9b28' : '#c89a5e';
    ctx.stroke();

    ctx.save();
    roundRectPath(ctx, x, y, w, h, r);
    ctx.clip();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 1.8;
    roundRectPath(ctx, x, y + 1.2, w, h, r);
    ctx.stroke();
    ctx.restore();

    return Texture.from(canvas);
  }

  /** 顾客圆形香槟金头像徽章外框 */
  public static bakeAvatarMedallion(size: number, isVip = false): Texture {
    const pad = 4;
    const [canvas, ctx] = createCanvas(size + pad * 2, size + pad * 2);
    const cx = size / 2 + pad;
    const cy = size / 2 + pad;
    const r = size / 2;

    ctx.save();
    ctx.shadowColor = 'rgba(42, 20, 5, 0.32)';
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = '#6c3e18';
    ctx.fill();
    ctx.restore();

    const rim = ctx.createLinearGradient(0, cy - r, 0, cy + r);
    rim.addColorStop(0, '#fff7de');
    rim.addColorStop(0.5, isVip ? '#f5b841' : '#dfb370');
    rim.addColorStop(1, '#9c6626');
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = rim;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = '#683b16';
    ctx.stroke();

    const bg = ctx.createRadialGradient(cx, cy - r * 0.2, 2, cx, cy, r - 3);
    bg.addColorStop(0, '#fffaf0');
    bg.addColorStop(1, '#e8cfa6');
    ctx.beginPath();
    ctx.arc(cx, cy, r - 3, 0, Math.PI * 2);
    ctx.fillStyle = bg;
    ctx.fill();

    return Texture.from(canvas);
  }

  /** 店铺主界面超大果冻翠绿镶香槟金主按钮（1:1 复刻 04 概念图 Start Business 按钮！） */
  public static bakeHeroGreenCta(w: number, h: number): Texture {
    const pad = 10;
    const [canvas, ctx] = createCanvas(w + pad * 2, h + pad * 2);
    const x = pad;
    const y = pad;
    const r = h / 2;

    // 柔和深棕悬浮大投影
    ctx.save();
    ctx.shadowColor = 'rgba(28, 12, 3, 0.46)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 6;
    roundRectPath(ctx, x, y + 2, w, h, r);
    ctx.fillStyle = '#5e3413';
    ctx.fill();
    ctx.restore();

    // 外层立体香槟金金属厚包边
    roundRectPath(ctx, x, y + 2.5, w, h, r);
    ctx.fillStyle = '#6b3b15';
    ctx.fill();

    const goldRim = ctx.createLinearGradient(0, y, 0, y + h);
    goldRim.addColorStop(0, '#fff5d6');
    goldRim.addColorStop(0.48, '#e5b769');
    goldRim.addColorStop(1, '#a36b24');
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = goldRim;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#683914';
    ctx.stroke();

    // 内芯饱满翡翠果冻绿渐变
    const inM = 5.5;
    const gx = x + inM;
    const gy = y + inM;
    const gw = w - inM * 2;
    const gh = h - inM * 2;
    const gr = gh / 2;

    // 深绿底部立体暗唇
    roundRectPath(ctx, gx, gy + 1.5, gw, gh, gr);
    ctx.fillStyle = '#0e6928';
    ctx.fill();

    const jellyGrad = ctx.createLinearGradient(0, gy, 0, gy + gh);
    jellyGrad.addColorStop(0, '#72f261');
    jellyGrad.addColorStop(0.45, '#29bf3b');
    jellyGrad.addColorStop(1, '#128a2e');
    roundRectPath(ctx, gx, gy, gw, gh - 1.5, gr);
    ctx.fillStyle = jellyGrad;
    ctx.fill();

    // 顶部通透果冻胶囊白高光带
    const glossGrad = ctx.createLinearGradient(0, gy + 2, 0, gy + gh * 0.46);
    glossGrad.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
    glossGrad.addColorStop(1, 'rgba(255, 255, 255, 0.04)');
    roundRectPath(ctx, gx + 8, gy + 2.5, gw - 16, gh * 0.42, (gh * 0.42) / 2);
    ctx.fillStyle = glossGrad;
    ctx.fill();

    return Texture.from(canvas);
  }

  /** 通用厚涂 3D 果冻/鎏金按钮（彻底消灭全部 CSS .juicy-btn 与 .biz-action！） */
  public static bakeJuicyButton(
    w: number,
    h: number,
    tone: 'green' | 'gold' | 'red' | 'purple' | 'cream' | 'muted' = 'gold'
  ): Texture {
    const pad = 6;
    const [canvas, ctx] = createCanvas(w + pad * 2, h + pad * 2);
    const x = pad;
    const y = pad;
    const r = Math.min(h / 2, 16);

    const palettes: Record<string, [string, string, string, string, string]> = {
      green: ['#7bf26b', '#27b838', '#118028', '#0a5218', '#d6ffd0'],
      gold: ['#fff0b8', '#f0b23a', '#c97b14', '#6e3d08', '#fff9de'],
      red: ['#ff9c91', '#e6483d', '#ab2219', '#5c0e09', '#ffd8d4'],
      purple: ['#dca6ff', '#9c4ae8', '#6820b0', '#3a0c69', '#f3deff'],
      cream: ['#fffdf7', '#f5e4c4', '#dec192', '#7a5026', '#ffffff'],
      muted: ['#e5d9c5', '#cbb89b', '#ab9576', '#69573f', '#f5ede0']
    };
    const [cTop, cMid, cBot, cLip, cRim] = palettes[tone] || palettes.gold;

    ctx.save();
    ctx.shadowColor = 'rgba(28, 12, 3, 0.34)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 3;
    roundRectPath(ctx, x, y + 2, w, h, r);
    ctx.fillStyle = cLip;
    ctx.fill();
    ctx.restore();

    // 底部 3D 硬边厚唇
    roundRectPath(ctx, x, y + 2.5, w, h, r);
    ctx.fillStyle = cLip;
    ctx.fill();

    // 按钮渐变主体
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, cTop);
    g.addColorStop(0.5, cMid);
    g.addColorStop(1, cBot);
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = cLip;
    ctx.stroke();

    // 内高光边与顶部果冻反光带
    roundRectPath(ctx, x + 1.5, y + 1.5, w - 3, h - 3, Math.max(4, r - 1.5));
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = cRim;
    ctx.stroke();

    const gloss = ctx.createLinearGradient(0, y + 2, 0, y + h * 0.44);
    gloss.addColorStop(0, 'rgba(255, 255, 255, 0.62)');
    gloss.addColorStop(1, 'rgba(255, 255, 255, 0.02)');
    roundRectPath(ctx, x + 6, y + 2.5, Math.max(8, w - 12), h * 0.38, (h * 0.38) / 2);
    ctx.fillStyle = gloss;
    ctx.fill();

    return Texture.from(canvas);
  }

  /** 店员 / 分店 / 剧集列表横向奶油金铭牌卡 */
  public static bakeListCard(w: number, h: number, highlight = false): Texture {
    const pad = 5;
    const [canvas, ctx] = createCanvas(w + pad * 2, h + pad * 2);
    const x = pad;
    const y = pad;
    const r = 15;

    ctx.save();
    ctx.shadowColor = 'rgba(46, 22, 6, 0.18)';
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 2;
    roundRectPath(ctx, x, y + 1, w, h, r);
    ctx.fillStyle = '#8b5c2e';
    ctx.fill();
    ctx.restore();

    const g = ctx.createLinearGradient(0, y, 0, y + h);
    if (highlight) {
      g.addColorStop(0, '#fffef6');
      g.addColorStop(1, '#fae7b8');
    } else {
      g.addColorStop(0, '#fffdf8');
      g.addColorStop(1, '#f3e3c6');
    }
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = highlight ? 2.2 : 1.6;
    ctx.strokeStyle = highlight ? '#e09b2d' : '#cfa670';
    ctx.stroke();

    return Texture.from(canvas);
  }

  /** 深棕鎏金标题横幅（用于门牌、章节铭牌、系统解锁横幅） */
  public static bakeRibbonPlaque(w: number, h: number): Texture {
    const pad = 6;
    const [canvas, ctx] = createCanvas(w + pad * 2, h + pad * 2);
    const x = pad;
    const y = pad;
    const r = h / 2;

    ctx.save();
    ctx.shadowColor = 'rgba(18, 7, 2, 0.45)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 3;
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = '#3b1d09';
    ctx.fill();
    ctx.restore();

    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, '#693916');
    g.addColorStop(1, '#3d1e09');
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#f2c36b';
    ctx.stroke();

    return Texture.from(canvas);
  }

  /** 美漫短剧底部厚涂奶油金对话台底座 */
  public static bakeDramaBox(w: number, h: number): Texture {
    return this.bakeDockPanel(w, h, 22);
  }

  /** 纯手绘质感 2D 金色引导箭头光标（彻底替代系统 Emoji 👆！） */
  public static bakePointerCursor(size = 48): Texture {
    const [canvas, ctx] = createCanvas(size, size);
    ctx.save();
    ctx.translate(size * 0.35, size * 0.32);
    ctx.rotate(-0.35);

    ctx.shadowColor = 'rgba(32, 14, 3, 0.48)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 3;

    ctx.beginPath();
    ctx.moveTo(0, -14);
    ctx.lineTo(13, 14);
    ctx.lineTo(4, 10);
    ctx.lineTo(7, 22);
    ctx.lineTo(-3, 22);
    ctx.lineTo(-2, 10);
    ctx.lineTo(-11, 14);
    ctx.closePath();

    const g = ctx.createLinearGradient(-8, -14, 10, 22);
    g.addColorStop(0, '#fffbe6');
    g.addColorStop(0.5, '#ffd452');
    g.addColorStop(1, '#e08b14');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = '#5c2e09';
    ctx.stroke();
    ctx.restore();

    return Texture.from(canvas);
  }

  /** 圆形 3D 浮雕底座绘图辅助函数（供圆钮、齿轮钮、关闭钮共用，避免创建临时 Texture） */
  private static drawCircleIconBase(
    ctx: CanvasRenderingContext2D,
    size: number,
    pad: number,
    tone: 'brown' | 'gold' | 'green' | 'cream' = 'brown'
  ) {
    const cx = size / 2 + pad;
    const cy = size / 2 + pad;
    const r = size / 2;

    const palettes: Record<string, [string, string, string, string]> = {
      brown: ['#a2632b', '#744019', '#4a240b', '#e6b86e'],
      gold: ['#fff0b8', '#f0b23a', '#c97b14', '#fff7dc'],
      green: ['#7bf26b', '#27b838', '#118028', '#d6ffd0'],
      cream: ['#fffdf7', '#f3e1c0', '#d8b786', '#ffffff']
    };
    const [cTop, cMid, cBot, cInner] = palettes[tone] || palettes.brown;

    // 柔和投影
    ctx.save();
    ctx.shadowColor = 'rgba(26, 10, 2, 0.42)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy + 1.5, r, 0, Math.PI * 2);
    ctx.fillStyle = '#4e270b';
    ctx.fill();
    ctx.restore();

    // 香槟金金属外圈
    const rimGrad = ctx.createLinearGradient(0, cy - r, 0, cy + r);
    rimGrad.addColorStop(0, '#fff7de');
    rimGrad.addColorStop(0.5, '#e2b368');
    rimGrad.addColorStop(1, '#9a6421');
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = rimGrad;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = '#5e3210';
    ctx.stroke();

    // 立体色阶内芯
    const ir = r - 2.6;
    const innerGrad = ctx.createLinearGradient(0, cy - ir, 0, cy + ir);
    innerGrad.addColorStop(0, cTop);
    innerGrad.addColorStop(0.52, cMid);
    innerGrad.addColorStop(1, cBot);
    ctx.beginPath();
    ctx.arc(cx, cy, ir, 0, Math.PI * 2);
    ctx.fillStyle = innerGrad;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = cInner;
    ctx.stroke();

    // 顶部果冻反光月牙
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, ir - 0.5, 0, Math.PI * 2);
    ctx.clip();
    ctx.beginPath();
    ctx.ellipse(cx, cy - ir * 0.42, ir * 0.72, ir * 0.34, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.fill();
    ctx.restore();
  }

  /** 圆形 3D 浮雕底座（供奢护工具台等复用） */
  public static bakeCircleIconButton(
    size: number,
    tone: 'brown' | 'gold' | 'green' | 'cream' = 'brown'
  ): Texture {
    const pad = 5;
    const [canvas, ctx] = createCanvas(size + pad * 2, size + pad * 2);
    this.drawCircleIconBase(ctx, size, pad, tone);
    return Texture.from(canvas);
  }

  /** 顶栏右上角 3D 香槟金 8 齿设置按钮（替代 Unicode ⚙） */
  public static bakeGearButton(size = 30): Texture {
    const pad = 5;
    const [canvas, ctx] = createCanvas(size + pad * 2, size + pad * 2);
    this.drawCircleIconBase(ctx, size, pad, 'brown');

    const cx = size / 2 + pad;
    const cy = size / 2 + pad;
    const outerR = size * 0.31;
    const innerR = size * 0.22;
    const teeth = 8;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.shadowColor = 'rgba(35, 14, 2, 0.45)';
    ctx.shadowBlur = 2;
    ctx.shadowOffsetY = 1;

    ctx.beginPath();
    for (let i = 0; i < teeth * 2; i++) {
      const ang = (i * Math.PI) / teeth - Math.PI / (teeth * 2);
      const rad = i % 2 === 0 ? outerR : innerR;
      const px = Math.cos(ang) * rad;
      const py = Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();

    const g = ctx.createLinearGradient(0, -outerR, 0, outerR);
    g.addColorStop(0, '#fff7d6');
    g.addColorStop(0.5, '#ffd466');
    g.addColorStop(1, '#d48d24');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = '#5c2e0a';
    ctx.stroke();

    // 中心轴孔
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.10, 0, Math.PI * 2);
    ctx.fillStyle = '#6c3914';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#ffebb5';
    ctx.stroke();
    ctx.restore();

    return Texture.from(canvas);
  }

  /** 全站统一 3D 浮雕关闭按钮（替代扁平棕圆 + ✕） */
  public static bakeCloseButton(size = 30): Texture {
    const pad = 5;
    const [canvas, ctx] = createCanvas(size + pad * 2, size + pad * 2);
    this.drawCircleIconBase(ctx, size, pad, 'brown');

    const cx = size / 2 + pad;
    const cy = size / 2 + pad;
    const arm = size * 0.19;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.lineCap = 'round';
    ctx.shadowColor = 'rgba(35, 14, 2, 0.45)';
    ctx.shadowBlur = 2;
    ctx.shadowOffsetY = 1;

    ctx.beginPath();
    ctx.moveTo(-arm, -arm);
    ctx.lineTo(arm, arm);
    ctx.moveTo(arm, -arm);
    ctx.lineTo(-arm, arm);
    ctx.lineWidth = 3.2;
    ctx.strokeStyle = '#fff8e6';
    ctx.stroke();
    ctx.restore();

    return Texture.from(canvas);
  }

  /** 图鉴 6 链 3D 奶油金圆角选项卡底座 */
  public static bakeTabButton(w: number, h: number, active: boolean): Texture {
    const pad = 4;
    const [canvas, ctx] = createCanvas(w + pad * 2, h + pad * 2);
    const x = pad;
    const y = pad;
    const r = 10;

    if (active) {
      ctx.save();
      ctx.shadowColor = 'rgba(72, 36, 8, 0.28)';
      ctx.shadowBlur = 5;
      ctx.shadowOffsetY = 2;
      roundRectPath(ctx, x, y + 1.5, w, h, r);
      ctx.fillStyle = '#a35b0f';
      ctx.fill();
      ctx.restore();

      roundRectPath(ctx, x, y + 1.5, w, h, r);
      ctx.fillStyle = '#a35b0f';
      ctx.fill();

      const g = ctx.createLinearGradient(0, y, 0, y + h);
      g.addColorStop(0, '#fff7d4');
      g.addColorStop(0.55, '#ffe08a');
      g.addColorStop(1, '#f4bc4c');
      roundRectPath(ctx, x, y, w, h, r);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = '#c87416';
      ctx.stroke();

      const gloss = ctx.createLinearGradient(0, y + 1.5, 0, y + h * 0.42);
      gloss.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
      gloss.addColorStop(1, 'rgba(255, 255, 255, 0.04)');
      roundRectPath(ctx, x + 3, y + 1.8, w - 6, h * 0.36, 6);
      ctx.fillStyle = gloss;
      ctx.fill();
    } else {
      const g = ctx.createLinearGradient(0, y, 0, y + h);
      g.addColorStop(0, '#ead4b0');
      g.addColorStop(1, '#f7ebd5');
      roundRectPath(ctx, x, y, w, h, r);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = '#c89f6d';
      ctx.stroke();
    }

    return Texture.from(canvas);
  }

  /** 暖象牙金大理石工作台面（奢护翻新 / 鉴真打假 / 直播播台共用） */
  public static bakeMarbleCounter(w: number, h: number): Texture {
    const [canvas, ctx] = createCanvas(w, h);

    // 主体大理石温润奶杏渐变
    const baseGrad = ctx.createLinearGradient(0, 0, 0, h);
    baseGrad.addColorStop(0, '#fcf4e4');
    baseGrad.addColorStop(0.18, '#f5e6cc');
    baseGrad.addColorStop(0.65, '#ebd6b4');
    baseGrad.addColorStop(1, '#d8ba8c');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, w, h);

    // 柔和天然云石纹理（冷暖双色晕染+矿物金丝脉络）
    const cloudSpots: [number, number, number, string][] = [
      [w * 0.18, h * 0.32, w * 0.28, 'rgba(255, 252, 245, 0.36)'],
      [w * 0.72, h * 0.24, w * 0.32, 'rgba(218, 189, 145, 0.24)'],
      [w * 0.45, h * 0.68, w * 0.36, 'rgba(255, 248, 232, 0.30)'],
      [w * 0.85, h * 0.76, w * 0.25, 'rgba(196, 158, 108, 0.22)']
    ];
    cloudSpots.forEach(([cx, cy, r, col]) => {
      const rg = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
      rg.addColorStop(0, col);
      rg.addColorStop(1, 'rgba(245, 230, 204, 0)');
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    });

    // 矿物天然大理石脉络（主脉 + 细支脉）
    for (let i = 0; i < 6; i++) {
      const y0 = 18 + i * (h / 6.2);
      ctx.beginPath();
      ctx.moveTo(0, y0);
      ctx.bezierCurveTo(
        w * 0.28,
        y0 + (i % 2 === 0 ? -18 : 16),
        w * 0.64,
        y0 + (i % 2 === 0 ? 22 : -18),
        w,
        y0 + (i % 3 === 0 ? -10 : 12)
      );
      ctx.lineWidth = i % 2 === 0 ? 1.8 : 1.0;
      ctx.strokeStyle = i % 2 === 0 ? 'rgba(198, 166, 122, 0.45)' : 'rgba(255, 250, 238, 0.58)';
      ctx.stroke();
    }

    // 顶部香槟金金属包边与台沿倒影
    const rimGrad = ctx.createLinearGradient(0, 0, 0, 8);
    rimGrad.addColorStop(0, '#fff7dc');
    rimGrad.addColorStop(0.55, '#dfb367');
    rimGrad.addColorStop(1, '#9e6b29');
    ctx.fillStyle = rimGrad;
    ctx.fillRect(0, 0, w, 7);

    const lipGlow = ctx.createLinearGradient(0, 7, 0, 24);
    lipGlow.addColorStop(0, 'rgba(138, 92, 42, 0.26)');
    lipGlow.addColorStop(1, 'rgba(138, 92, 42, 0)');
    ctx.fillStyle = lipGlow;
    ctx.fillRect(0, 7, w, 17);

    // 底部柔和暖棕景深收口
    const botShade = ctx.createLinearGradient(0, h * 0.58, 0, h);
    botShade.addColorStop(0, 'rgba(116, 74, 34, 0)');
    botShade.addColorStop(1, 'rgba(116, 74, 34, 0.28)');
    ctx.fillStyle = botShade;
    ctx.fillRect(0, h * 0.58, w, h * 0.42);

    return Texture.from(canvas);
  }

  /** 黑金高奢 SSR 专属列表卡片底板 */
  public static bakeSsrListCard(w: number, h: number): Texture {
    const pad = 5;
    const [canvas, ctx] = createCanvas(w + pad * 2, h + pad * 2);
    const x = pad;
    const y = pad;
    const r = 15;

    ctx.save();
    ctx.shadowColor = 'rgba(26, 10, 2, 0.42)';
    ctx.shadowBlur = 7;
    ctx.shadowOffsetY = 3;
    roundRectPath(ctx, x, y + 1.5, w, h, r);
    ctx.fillStyle = '#241106';
    ctx.fill();
    ctx.restore();

    const bgGrad = ctx.createLinearGradient(x, y, x + w, y + h);
    bgGrad.addColorStop(0, '#3a200f');
    bgGrad.addColorStop(0.45, '#593317');
    bgGrad.addColorStop(1, '#291408');
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = bgGrad;
    ctx.fill();

    // 45° 香槟金箔斜向光泽带
    ctx.save();
    roundRectPath(ctx, x, y, w, h, r);
    ctx.clip();
    const sheen = ctx.createLinearGradient(x + w * 0.2, y, x + w * 0.68, y + h);
    sheen.addColorStop(0, 'rgba(255, 224, 145, 0)');
    sheen.addColorStop(0.5, 'rgba(255, 224, 145, 0.16)');
    sheen.addColorStop(1, 'rgba(255, 224, 145, 0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(x, y, w, h);

    // 右侧微弱金星纹装饰
    ctx.fillStyle = 'rgba(255, 228, 160, 0.14)';
    [
      [x + w - 94, y + 18, 6],
      [x + w - 76, y + h - 18, 4.5],
      [x + w - 114, y + h - 22, 3.5]
    ].forEach(([sx, sy, sr]) => {
      ctx.beginPath();
      ctx.moveTo(sx, sy - sr);
      ctx.quadraticCurveTo(sx, sy, sx + sr, sy);
      ctx.quadraticCurveTo(sx, sy, sx, sy + sr);
      ctx.quadraticCurveTo(sx, sy, sx - sr, sy);
      ctx.quadraticCurveTo(sx, sy, sx, sy - sr);
      ctx.fill();
    });
    ctx.restore();

    // 双层鎏金亮边
    const rim = ctx.createLinearGradient(0, y, 0, y + h);
    rim.addColorStop(0, '#fff2bc');
    rim.addColorStop(0.5, '#f0aa30');
    rim.addColorStop(1, '#b87214');
    roundRectPath(ctx, x, y, w, h, r);
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = rim;
    ctx.stroke();

    roundRectPath(ctx, x + 2.2, y + 2.2, w - 4.4, h - 4.4, Math.max(8, r - 2.2));
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255, 240, 195, 0.48)';
    ctx.stroke();

    return Texture.from(canvas);
  }

  /** 3D 厚涂果冻立体爱心贴图（直播粒子专用，替代纯文本 ♥） */
  public static bakeLiveHeartSprite(size = 32, colorA = '#ff7096', colorB = '#d91c52'): Texture {
    const pad = 4;
    const [canvas, ctx] = createCanvas(size + pad * 2, size + pad * 2);
    const cx = pad + size / 2;
    const cy = pad + size / 2 + 1;
    const s = size * 0.44;

    const traceHeart = () => {
      ctx.beginPath();
      ctx.moveTo(cx, cy + s * 0.88);
      ctx.bezierCurveTo(cx - s * 1.15, cy + s * 0.25, cx - s * 1.05, cy - s * 0.72, cx - s * 0.42, cy - s * 0.78);
      ctx.bezierCurveTo(cx - s * 0.14, cy - s * 0.80, cx, cy - s * 0.50, cx, cy - s * 0.36);
      ctx.bezierCurveTo(cx, cy - s * 0.50, cx + s * 0.14, cy - s * 0.80, cx + s * 0.42, cy - s * 0.78);
      ctx.bezierCurveTo(cx + s * 1.05, cy - s * 0.72, cx + s * 1.15, cy + s * 0.25, cx, cy + s * 0.88);
      ctx.closePath();
    };

    ctx.save();
    ctx.shadowColor = 'rgba(92, 10, 34, 0.36)';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 2;
    traceHeart();
    ctx.fillStyle = colorB;
    ctx.fill();
    ctx.restore();

    const hg = ctx.createLinearGradient(cx, cy - s * 0.8, cx, cy + s * 0.9);
    hg.addColorStop(0, colorA);
    hg.addColorStop(1, colorB);
    traceHeart();
    ctx.fillStyle = hg;
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = '#fff5e6';
    ctx.stroke();

    // 左上角果冻高光点
    ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
    ctx.beginPath();
    ctx.ellipse(cx - s * 0.42, cy - s * 0.36, s * 0.20, s * 0.11, -0.5, 0, Math.PI * 2);
    ctx.fill();

    return Texture.from(canvas);
  }

  /** 对标 02_奢护翻新页.jpg 右上角立体翡翠绿鎏金上扬大箭头徽章 */
  public static bakeUpArrowEmblem(size = 42): Texture {
    const pad = 4;
    const [canvas, ctx] = createCanvas(size + pad * 2, size + pad * 2);
    const cx = pad + size / 2;
    const cy = pad + size / 2;

    const traceArrow = () => {
      ctx.beginPath();
      ctx.moveTo(cx + size * 0.32, cy - size * 0.36);
      ctx.lineTo(cx - size * 0.04, cy - size * 0.30);
      ctx.lineTo(cx + size * 0.08, cy - size * 0.16);
      ctx.quadraticCurveTo(cx - size * 0.16, cy + size * 0.04, cx - size * 0.36, cy + size * 0.10);
      ctx.lineTo(cx - size * 0.26, cy + size * 0.34);
      ctx.quadraticCurveTo(cx + size * 0.02, cy + size * 0.24, cx + size * 0.24, cy - size * 0.02);
      ctx.lineTo(cx + size * 0.36, cy + size * 0.10);
      ctx.closePath();
    };

    ctx.save();
    ctx.shadowColor = 'rgba(14, 58, 20, 0.42)';
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 2;
    traceArrow();
    ctx.fillStyle = '#0e6924';
    ctx.fill();
    ctx.restore();

    const ag = ctx.createLinearGradient(cx - size * 0.3, cy + size * 0.3, cx + size * 0.35, cy - size * 0.35);
    ag.addColorStop(0, '#22b838');
    ag.addColorStop(0.55, '#59e858');
    ag.addColorStop(1, '#a9ff7a');
    traceArrow();
    ctx.fillStyle = ag;
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#ffe994';
    ctx.stroke();

    return Texture.from(canvas);
  }

  /** 静奢高定名师实体名片底板：R 珠光象牙白 / SR 祖母绿丝绒 / SSR 曜石黑金 / locked 柔雾磨砂 */
  public static bakeStaffLuxuryCard(
    w: number,
    h: number,
    tier: 'R' | 'SR' | 'SSR' | 'locked'
  ): Texture {
    const pad = 6;
    const [canvas, ctx] = createCanvas(w + pad * 2, h + pad * 2);
    const x = pad;
    const y = pad;
    const r = 14;

    ctx.save();
    ctx.shadowColor = tier === 'SSR' ? 'rgba(20, 10, 4, 0.45)' : 'rgba(66, 38, 14, 0.24)';
    ctx.shadowBlur = tier === 'SSR' ? 10 : 7;
    ctx.shadowOffsetY = 3;
    roundRectPath(ctx, x, y + 1.5, w, h, r);
    ctx.fillStyle = tier === 'SSR' ? '#140c08' : tier === 'SR' ? '#0f291f' : '#9c7850';
    ctx.fill();
    ctx.restore();

    const grad = ctx.createLinearGradient(x, y, x + w * 0.4, y + h);
    if (tier === 'SSR') {
      grad.addColorStop(0, '#322219');
      grad.addColorStop(0.5, '#241913');
      grad.addColorStop(1, '#18100c');
    } else if (tier === 'SR') {
      grad.addColorStop(0, '#265c48');
      grad.addColorStop(0.55, '#1d4939');
      grad.addColorStop(1, '#133528');
    } else if (tier === 'R') {
      grad.addColorStop(0, '#fffefb');
      grad.addColorStop(0.6, '#fcf5e6');
      grad.addColorStop(1, '#f2e4ca');
    } else {
      grad.addColorStop(0, '#f5ebd9');
      grad.addColorStop(1, '#eadbc2');
    }
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = grad;
    ctx.fill();

    // 45° 轻奢柔光纹理
    ctx.save();
    roundRectPath(ctx, x, y, w, h, r);
    ctx.clip();
    const sheen = ctx.createLinearGradient(x, y, x + w, y + h * 0.8);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0)');
    sheen.addColorStop(
      0.48,
      tier === 'SSR'
        ? 'rgba(247, 217, 148, 0.14)'
        : tier === 'SR'
          ? 'rgba(226, 185, 114, 0.12)'
          : 'rgba(255, 255, 255, 0.35)'
    );
    sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(x, y, w, h);

    // 底部柔和压暗（确保文字与星标绝对清晰）
    if (tier !== 'locked') {
      const botFade = ctx.createLinearGradient(0, y + h * 0.56, 0, y + h);
      botFade.addColorStop(0, 'rgba(0, 0, 0, 0)');
      botFade.addColorStop(
        1,
        tier === 'SSR'
          ? 'rgba(12, 7, 4, 0.72)'
          : tier === 'SR'
            ? 'rgba(11, 32, 24, 0.68)'
            : 'rgba(235, 214, 182, 0.55)'
      );
      ctx.fillStyle = botFade;
      ctx.fillRect(x, y + h * 0.56, w, h * 0.44);
    }
    ctx.restore();

    // 外细框与内嵌烫金细线
    if (tier === 'locked') {
      ctx.save();
      ctx.setLineDash([4, 4]);
      roundRectPath(ctx, x + 1, y + 1, w - 2, h - 2, r - 1);
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = '#c8aa7e';
      ctx.stroke();
      ctx.restore();
    } else {
      const outerStroke =
        tier === 'SSR' ? '#f7d994' : tier === 'SR' ? '#e2b972' : '#c6ae8f';
      roundRectPath(ctx, x + 0.8, y + 0.8, w - 1.6, h - 1.6, r);
      ctx.lineWidth = tier === 'SSR' ? 1.8 : 1.4;
      ctx.strokeStyle = outerStroke;
      ctx.stroke();

      roundRectPath(ctx, x + 4.2, y + 4.2, w - 8.4, h - 8.4, Math.max(6, r - 3.5));
      ctx.lineWidth = 0.8;
      ctx.strokeStyle =
        tier === 'SSR'
          ? 'rgba(247, 217, 148, 0.45)'
          : tier === 'SR'
            ? 'rgba(226, 185, 114, 0.42)'
            : 'rgba(185, 163, 137, 0.45)';
      ctx.stroke();
    }

    return Texture.from(canvas);
  }

  /** 沙龙火漆邀约信封（支持 R 象牙白 / SR 祖母绿 / SSR 曜石黑金） */
  public static bakeWaxSealEnvelope(
    w: number,
    h: number,
    tier: 'R' | 'SR' | 'SSR',
    cardBack = false
  ): Texture {
    const pad = 10;
    const [canvas, ctx] = createCanvas(w + pad * 2, h + pad * 2);
    const x = pad;
    const y = pad;
    const r = 14;

    ctx.save();
    ctx.shadowColor = 'rgba(18, 9, 4, 0.46)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 6;
    roundRectPath(ctx, x, y + 2, w, h, r);
    ctx.fillStyle = '#1a0e06';
    ctx.fill();
    ctx.restore();

    const bodyGrad = ctx.createLinearGradient(x, y, x + w, y + h);
    if (tier === 'SSR') {
      bodyGrad.addColorStop(0, '#33231a');
      bodyGrad.addColorStop(0.5, '#241913');
      bodyGrad.addColorStop(1, '#170f0b');
    } else if (tier === 'SR') {
      bodyGrad.addColorStop(0, '#275e49');
      bodyGrad.addColorStop(0.5, '#1d4939');
      bodyGrad.addColorStop(1, '#133327');
    } else {
      bodyGrad.addColorStop(0, '#fffdf7');
      bodyGrad.addColorStop(0.55, '#f8eedc');
      bodyGrad.addColorStop(1, '#ead8ba');
    }
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = bodyGrad;
    ctx.fill();

    const lineCol =
      tier === 'SSR'
        ? 'rgba(247, 217, 148, 0.65)'
        : tier === 'SR'
          ? 'rgba(226, 185, 114, 0.62)'
          : 'rgba(184, 146, 94, 0.58)';

    roundRectPath(ctx, x + 0.8, y + 0.8, w - 1.6, h - 1.6, r);
    ctx.lineWidth = tier === 'SSR' ? 1.8 : 1.3;
    ctx.strokeStyle = lineCol;
    ctx.stroke();

    if (cardBack) {
      // 翻牌背面：细框菱形沙龙压印
      roundRectPath(ctx, x + 7, y + 7, w - 14, h - 14, Math.max(6, r - 5));
      ctx.lineWidth = 0.9;
      ctx.strokeStyle = lineCol;
      ctx.stroke();

      const cx = x + w / 2;
      const cy = y + h / 2;
      const d = Math.min(w, h) * 0.16;
      ctx.beginPath();
      ctx.moveTo(cx, cy - d);
      ctx.lineTo(cx + d, cy);
      ctx.lineTo(cx, cy + d);
      ctx.lineTo(cx - d, cy);
      ctx.closePath();
      ctx.strokeStyle = lineCol;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      return Texture.from(canvas);
    }

    // 信封 V 型折痕
    const flapY = y + h * 0.48;
    ctx.beginPath();
    ctx.moveTo(x + 4, y + 4);
    ctx.lineTo(x + w / 2, flapY);
    ctx.lineTo(x + w - 4, y + 4);
    ctx.strokeStyle = lineCol;
    ctx.lineWidth = 1.3;
    ctx.stroke();

    // 中央立体香槟金火漆圆印
    const sx = x + w / 2;
    const sy = flapY + 2;
    const sr = Math.min(w, h) * 0.13;
    ctx.save();
    ctx.shadowColor = 'rgba(22, 10, 3, 0.42)';
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 2;
    const sealGrad = ctx.createRadialGradient(sx - sr * 0.3, sy - sr * 0.3, 2, sx, sy, sr);
    sealGrad.addColorStop(0, '#fff2c2');
    sealGrad.addColorStop(0.55, '#dfb05b');
    sealGrad.addColorStop(1, '#9d6a22');
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fillStyle = sealGrad;
    ctx.fill();
    ctx.restore();

    ctx.beginPath();
    ctx.arc(sx, sy, sr * 0.72, 0, Math.PI * 2);
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = 'rgba(255, 248, 224, 0.75)';
    ctx.stroke();

    return Texture.from(canvas);
  }

  /** 克制奶油双分段胶囊切换条（沙龙邀约 / 驻店团队） */
  public static bakeSegmentedBar(w: number, h: number, activeIndex: 0 | 1): Texture {
    const pad = 3;
    const [canvas, ctx] = createCanvas(w + pad * 2, h + pad * 2);
    const x = pad;
    const y = pad;
    const r = h / 2;

    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = '#ead9be';
    ctx.fill();
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = '#d1b58b';
    ctx.stroke();

    const segW = (w - 6) / 2;
    const segH = h - 6;
    const sx = x + 3 + (activeIndex === 1 ? segW : 0);
    const sy = y + 3;

    ctx.save();
    ctx.shadowColor = 'rgba(72, 42, 16, 0.16)';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 1.5;
    const activeGrad = ctx.createLinearGradient(0, sy, 0, sy + segH);
    activeGrad.addColorStop(0, '#fffdf8');
    activeGrad.addColorStop(1, '#fbf0dc');
    roundRectPath(ctx, sx, sy, segW, segH, segH / 2);
    ctx.fillStyle = activeGrad;
    ctx.fill();
    ctx.restore();

    roundRectPath(ctx, sx, sy, segW, segH, segH / 2);
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = '#dfb777';
    ctx.stroke();

    return Texture.from(canvas);
  }
}
