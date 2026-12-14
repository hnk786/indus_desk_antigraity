import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Film,
  Sparkles,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import type {
  TutorialVideoCourse,
  TutorialVideoChapter,
  VideoSceneKind,
} from '../../data/sectionTutorials';

interface InteractiveTutorialPlayerProps {
  course: TutorialVideoCourse;
  customVideoUrl?: string;
  onPlaybackComplete?: (courseId: string) => void;
}

const SPEED_OPTIONS = [1, 1.25, 1.5, 2] as const;

function formatTime(sec: number): string {
  const clamped = Math.max(0, Math.floor(sec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function parseCustomEmbed(url: string): { kind: 'iframe' | 'video'; src: string } | null {
  const trimmed = url.trim();
  if (!trimmed) return null;

  // YouTube watch / share / shorts / embed
  const ytMatch = trimmed.match(
    /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/
  );
  if (ytMatch?.[1]) {
    return {
      kind: 'iframe',
      src: `https://www.youtube.com/embed/${ytMatch[1]}?rel=0`,
    };
  }

  // Loom share -> embed
  const loomMatch = trimmed.match(/loom\.com\/(?:share|embed)\/([A-Za-z0-9]+)/);
  if (loomMatch?.[1]) {
    return {
      kind: 'iframe',
      src: `https://www.loom.com/embed/${loomMatch[1]}`,
    };
  }

  // Direct MP4 / WebM / Ogg
  if (/\.(mp4|webm|ogg)(\?.*)?$/i.test(trimmed)) {
    return { kind: 'video', src: trimmed };
  }

  // Fallback iframe for other embeddable URLs
  if (/^https?:\/\//i.test(trimmed)) {
    return { kind: 'iframe', src: trimmed };
  }

  return null;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scene: VideoSceneKind,
  progress: number,
  chapterProgress: number,
  chapter: TutorialVideoChapter,
  courseTitle: string
) {
  // Background
  const bgGrad = ctx.createLinearGradient(0, 0, w, h);
  bgGrad.addColorStop(0, '#070b14');
  bgGrad.addColorStop(0.55, '#0b1220');
  bgGrad.addColorStop(1, '#09101c');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, w, h);

  // Subtle grid
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
  ctx.lineWidth = 1;
  const gridStep = 40;
  for (let gx = 0; gx < w; gx += gridStep) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, h);
    ctx.stroke();
  }
  for (let gy = 0; gy < h; gy += gridStep) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(w, gy);
    ctx.stroke();
  }

  // Top mock browser / terminal chrome
  ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
  ctx.fillRect(0, 0, w, 46);
  ctx.strokeStyle = 'rgba(51, 65, 85, 0.7)';
  ctx.beginPath();
  ctx.moveTo(0, 46);
  ctx.lineTo(w, 46);
  ctx.stroke();

  // Window dots
  const dotColors = ['#ef4444', '#f59e0b', '#22c55e'];
  dotColors.forEach((col, idx) => {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(22 + idx * 18, 23, 5, 0, Math.PI * 2);
    ctx.fill();
  });

  // Top bar title
  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 12px Inter, system-ui, sans-serif';
  ctx.fillText(`INDUS EQUITY DESK  •  ${courseTitle.toUpperCase()}`, 88, 27);

  // Animated highlight pill
  const pulse = 0.7 + 0.3 * Math.sin(progress * Math.PI * 10);
  drawRoundedRect(ctx, w - 250, 11, 230, 24, 12);
  ctx.fillStyle = `rgba(56, 189, 248, ${0.14 * pulse + 0.08})`;
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
  ctx.stroke();
  ctx.fillStyle = '#7dd3fc';
  ctx.font = '600 11px Inter, system-ui, sans-serif';
  ctx.fillText(`▶ ${chapter.highlightLabel}`, w - 236, 27);

  const padX = 28;
  const contentY = 66;
  const contentW = w - padX * 2;
  const contentH = h - contentY - 26;

  // Scene-specific visuals
  if (scene === 'MORNING_OVERVIEW') {
    // 4 KPI Cards across top
    const kpis = [
      { label: 'NIFTY 50', val: '24,862.40', chg: '+0.84%', col: '#22c55e' },
      { label: 'INDIA VIX', val: '13.42', chg: '-3.10%', col: '#38bdf8' },
      { label: 'ADV / DEC', val: '342 / 158', chg: 'Bullish Breadth', col: '#22c55e' },
      { label: 'FII FLOW', val: '+₹2,418 Cr', chg: 'Cash + Index Long', col: '#a855f7' },
    ];
    const cardW = (contentW - 36) / 4;
    kpis.forEach((k, i) => {
      const reveal = Math.min(1, Math.max(0, chapterProgress * 3 - i * 0.25));
      const x = padX + i * (cardW + 12);
      ctx.save();
      ctx.globalAlpha = 0.2 + 0.8 * reveal;
      drawRoundedRect(ctx, x, contentY, cardW, 74, 10);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(51, 65, 85, 0.8)';
      ctx.stroke();

      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 11px Inter, system-ui, sans-serif';
      ctx.fillText(k.label, x + 14, contentY + 22);
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 18px Inter, system-ui, sans-serif';
      ctx.fillText(k.val, x + 14, contentY + 46);
      ctx.fillStyle = k.col;
      ctx.font = '600 11px Inter, system-ui, sans-serif';
      ctx.fillText(k.chg, x + 14, contentY + 63);
      ctx.restore();
    });

    // Sector Heatmap Grid + Long/Short Buildup Panel
    const leftW = contentW * 0.58;
    const rightW = contentW - leftW - 16;
    const boxY = contentY + 90;
    const boxH = contentH - 90;

    drawRoundedRect(ctx, padX, boxY, leftW, boxH, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.75)';
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 13px Inter, system-ui, sans-serif';
    ctx.fillText('Daily Intraday Sector Heatmap (vs Open)', padX + 16, boxY + 26);

    const sectors = [
      { name: 'NIFTY IT', pct: '+1.92%', bull: true },
      { name: 'PSU BANK', pct: '+1.45%', bull: true },
      { name: 'AUTO', pct: '+0.98%', bull: true },
      { name: 'PHARMA', pct: '+0.61%', bull: true },
      { name: 'METAL', pct: '-0.42%', bull: false },
      { name: 'FMCG', pct: '-0.78%', bull: false },
    ];
    const tileW = (leftW - 44) / 3;
    const tileH = (boxH - 64) / 2;
    sectors.forEach((sec, idx) => {
      const colIdx = idx % 3;
      const rowIdx = Math.floor(idx / 3);
      const tx = padX + 16 + colIdx * (tileW + 6);
      const ty = boxY + 42 + rowIdx * (tileH + 8);
      drawRoundedRect(ctx, tx, ty, tileW, tileH, 8);
      ctx.fillStyle = sec.bull
        ? 'rgba(22, 163, 74, 0.20)'
        : 'rgba(220, 38, 38, 0.18)';
      ctx.fill();
      ctx.strokeStyle = sec.bull
        ? 'rgba(34, 197, 94, 0.45)'
        : 'rgba(239, 68, 68, 0.45)';
      ctx.stroke();

      ctx.fillStyle = '#cbd5e1';
      ctx.font = '600 11px Inter, system-ui, sans-serif';
      ctx.fillText(sec.name, tx + 10, ty + 22);
      ctx.fillStyle = sec.bull ? '#4ade80' : '#f87171';
      ctx.font = '700 16px Inter, system-ui, sans-serif';
      ctx.fillText(sec.pct, tx + 10, ty + 48);
    });

    // Right panel: Institutional Long/Short Buildup
    const rx = padX + leftW + 16;
    drawRoundedRect(ctx, rx, boxY, rightW, boxH, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.75)';
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 13px Inter, system-ui, sans-serif';
    ctx.fillText('Long & Short Buildup Movers', rx + 16, boxY + 26);

    const movers = [
      { sym: 'PERSISTENT', tag: 'LONG BUILDUP', chg: '+3.8%', oi: '+14.2% OI', bull: true },
      { sym: 'TRENT', tag: 'LONG BUILDUP', chg: '+2.9%', oi: '+9.7% OI', bull: true },
      { sym: 'HAL', tag: 'SHORT COVERING', chg: '+2.4%', oi: '-6.1% OI', bull: true },
      { sym: 'INDUSINDBK', tag: 'SHORT BUILDUP', chg: '-3.1%', oi: '+18.4% OI', bull: false },
    ];
    movers.forEach((mv, idx) => {
      const my = boxY + 42 + idx * 42;
      drawRoundedRect(ctx, rx + 14, my, rightW - 28, 34, 6);
      ctx.fillStyle = 'rgba(30, 41, 59, 0.75)';
      ctx.fill();
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 12px Inter, system-ui, sans-serif';
      ctx.fillText(mv.sym, rx + 24, my + 21);
      ctx.fillStyle = mv.bull ? '#4ade80' : '#f87171';
      ctx.font = '600 11px Inter, system-ui, sans-serif';
      ctx.fillText(`${mv.chg}  ${mv.oi}`, rx + rightW - 135, my + 21);
    });
  } else if (scene === 'VGM_SCREENER') {
    // VGM Hero Score Table + Conviction Bars
    drawRoundedRect(ctx, padX, contentY, contentW, contentH, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.8)';
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 14px Inter, system-ui, sans-serif';
    ctx.fillText('VGM Hero Screener  •  Nifty 500 + F&O Filter Active', padX + 18, contentY + 28);

    // Filter pills
    const pills = ['F&O Only ✓', 'Grade A / B', 'VGM ≥ 80', 'Long Buildup'];
    pills.forEach((p, idx) => {
      const px = padX + 18 + idx * 124;
      drawRoundedRect(ctx, px, contentY + 42, 114, 24, 6);
      ctx.fillStyle = idx === 0 ? 'rgba(56, 189, 248, 0.22)' : 'rgba(30, 41, 59, 0.9)';
      ctx.fill();
      ctx.strokeStyle = idx === 0 ? '#38bdf8' : '#475569';
      ctx.stroke();
      ctx.fillStyle = idx === 0 ? '#7dd3fc' : '#cbd5e1';
      ctx.font = '600 11px Inter, system-ui, sans-serif';
      ctx.fillText(p, px + 12, contentY + 58);
    });

    const rows = [
      { sym: 'BEL', grade: 'A', vgm: 96, val: 82, gro: 94, mom: 95, price: '₹318.40' },
      { sym: 'TVSMOTOR', grade: 'A', vgm: 93, val: 74, gro: 91, mom: 96, price: '₹2,642.00' },
      { sym: 'TRENT', grade: 'A', vgm: 91, val: 68, gro: 97, mom: 92, price: '₹6,890.00' },
      { sym: 'CHOLAFIN', grade: 'B', vgm: 85, val: 79, gro: 86, mom: 84, price: '₹1,412.50' },
    ];
    rows.forEach((r, idx) => {
      const ry = contentY + 84 + idx * 54;
      const anim = Math.min(1, Math.max(0.15, chapterProgress * 2.2 - idx * 0.15));
      drawRoundedRect(ctx, padX + 18, ry, contentW - 36, 44, 8);
      ctx.fillStyle = idx === 0 ? 'rgba(56, 189, 248, 0.09)' : 'rgba(30, 41, 59, 0.65)';
      ctx.fill();
      ctx.strokeStyle = idx === 0 ? 'rgba(56, 189, 248, 0.4)' : 'rgba(51, 65, 85, 0.5)';
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 13px Inter, system-ui, sans-serif';
      ctx.fillText(r.sym, padX + 32, ry + 27);

      // Grade badge
      drawRoundedRect(ctx, padX + 130, ry + 11, 28, 22, 5);
      ctx.fillStyle = r.grade === 'A' ? '#16a34a' : '#0284c7';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 12px Inter, system-ui, sans-serif';
      ctx.fillText(r.grade, padX + 139, ry + 26);

      // VGM animated bar
      const barX = padX + 185;
      const barW = 240;
      ctx.fillStyle = '#1e293b';
      drawRoundedRect(ctx, barX, ry + 16, barW, 12, 6);
      ctx.fill();
      drawRoundedRect(ctx, barX, ry + 16, (barW * r.vgm * anim) / 100, 12, 6);
      ctx.fillStyle = '#38bdf8';
      ctx.fill();

      ctx.fillStyle = '#7dd3fc';
      ctx.font = '700 13px Inter, system-ui, sans-serif';
      ctx.fillText(`VGM ${Math.round(r.vgm * anim)}`, barX + barW + 14, ry + 27);

      ctx.fillStyle = '#94a3b8';
      ctx.font = '500 11px Inter, system-ui, sans-serif';
      ctx.fillText(`V:${r.val}  G:${r.gro}  M:${r.mom}`, barX + barW + 84, ry + 26);

      ctx.fillStyle = '#4ade80';
      ctx.font = '700 13px Inter, system-ui, sans-serif';
      ctx.fillText(r.price, w - 130, ry + 27);
    });
  } else if (scene === 'ALTRON_ORB_BTST') {
    // Left: 15m ORB chart with 2nd-close trigger; Right: 7-Star / 9-Star Checklist
    const leftW = contentW * 0.56;
    const rightW = contentW - leftW - 16;

    drawRoundedRect(ctx, padX, contentY, leftW, contentH, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.8)';
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 13px Inter, system-ui, sans-serif';
    ctx.fillText('Altron 15m ORB Breakout + Confluence Targets', padX + 16, contentY + 26);

    // ORB Band
    const orbTop = contentY + 125;
    const orbBot = contentY + 185;
    ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
    ctx.fillRect(padX + 20, orbTop, leftW - 40, orbBot - orbTop);
    ctx.strokeStyle = '#38bdf8';
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(padX + 20, orbTop);
    ctx.lineTo(padX + leftW - 20, orbTop);
    ctx.stroke();
    ctx.strokeStyle = '#f472b6';
    ctx.beginPath();
    ctx.moveTo(padX + 20, orbBot);
    ctx.lineTo(padX + leftW - 20, orbBot);
    ctx.stroke();
    ctx.setLineDash([]);

    // Target T1 line
    const t1Y = contentY + 68;
    ctx.strokeStyle = '#4ade80';
    ctx.beginPath();
    ctx.moveTo(padX + 20, t1Y);
    ctx.lineTo(padX + leftW - 20, t1Y);
    ctx.stroke();
    ctx.fillStyle = '#4ade80';
    ctx.font = '600 11px Inter, system-ui, sans-serif';
    ctx.fillText('T1 Confluence Zone (PDH + Cam R3)', padX + 26, t1Y - 6);

    // Candles animating across
    const candleOffsets = [0, -10, 12, -5, 24, 42, 56, 74, 86];
    const visibleCandles = Math.max(3, Math.floor(candleOffsets.length * Math.min(1, chapterProgress * 1.4 + 0.3)));
    for (let i = 0; i < visibleCandles; i++) {
      const cx = padX + 42 + i * 38;
      const lift = candleOffsets[i] ?? 0;
      const cy = orbBot - 25 - lift;
      const isBull = i >= 1;
      ctx.fillStyle = isBull ? '#22c55e' : '#ef4444';
      ctx.fillRect(cx - 6, cy - 18, 12, 24);
      ctx.fillRect(cx - 1, cy - 26, 2, 38);
      if (i === 5) {
        ctx.fillStyle = '#38bdf8';
        ctx.font = '700 10px Inter, system-ui, sans-serif';
        ctx.fillText('2ND CLOSE BUY ★7/7', cx - 35, cy - 32);
      }
    }

    // Right: Star checklist
    const rx = padX + leftW + 16;
    drawRoundedRect(ctx, rx, contentY, rightW, contentH, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.8)';
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 13px Inter, system-ui, sans-serif';
    ctx.fillText('7-Star ORB / 9-Star BTST Matrix', rx + 16, contentY + 26);

    const stars = [
      '★1 MTF Alignment (15m/1H/4H/1D)',
      '★2 Primary EMA20 > EMA50',
      '★3 RSI + MACD + Same-Slot Vol',
      '★4 2nd Close Outside Range',
      '★5 Gap & Stop Risk Sanity',
      '★6 Room to Run (Confluence)',
      '★7 Nifty & RS Context',
      '★8-9 BTST Overnight & Liquidity',
    ];
    stars.forEach((st, idx) => {
      const sy = contentY + 44 + idx * 30;
      const lit = chapterProgress * stars.length >= idx;
      drawRoundedRect(ctx, rx + 14, sy, rightW - 28, 24, 5);
      ctx.fillStyle = lit ? 'rgba(22, 163, 74, 0.16)' : 'rgba(30, 41, 59, 0.6)';
      ctx.fill();
      ctx.fillStyle = lit ? '#4ade80' : '#94a3b8';
      ctx.font = '600 11px Inter, system-ui, sans-serif';
      ctx.fillText(`${lit ? '✓' : '○'}  ${st}`, rx + 22, sy + 16);
    });
  } else if (scene === 'SUPERCHARTS') {
    // 1+2 Layout: Left Primary Spot + Right ATM CE & ATM PE
    const leftW = contentW * 0.54;
    const rightW = contentW - leftW - 14;
    const halfH = (contentH - 12) / 2;

    const panes = [
      { x: padX, y: contentY, w: leftW, h: contentH, title: 'NIFTY SPOT  •  15m  •  Primary', col: '#38bdf8' },
      { x: padX + leftW + 14, y: contentY, w: rightW, h: halfH, title: 'ATM 24900 CE  •  5m  •  OI Profile', col: '#22c55e' },
      { x: padX + leftW + 14, y: contentY + halfH + 12, w: rightW, h: halfH, title: 'ATM 24900 PE  •  5m  •  OI Profile', col: '#ef4444' },
    ];

    panes.forEach((p, idx) => {
      drawRoundedRect(ctx, p.x, p.y, p.w, p.h, 10);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(51, 65, 85, 0.8)';
      ctx.stroke();

      ctx.fillStyle = '#e2e8f0';
      ctx.font = '600 12px Inter, system-ui, sans-serif';
      ctx.fillText(p.title, p.x + 14, p.y + 24);

      // Animated wave line inside each pane
      ctx.strokeStyle = p.col;
      ctx.lineWidth = 2;
      ctx.beginPath();
      const steps = 28;
      for (let s = 0; s <= steps; s++) {
        const px = p.x + 16 + ((p.w - 32) * s) / steps;
        const amp = idx === 2 ? -1 : 1;
        const py =
          p.y +
          p.h * 0.58 -
          amp * Math.sin(s * 0.35 + progress * 8 + idx) * (p.h * 0.18) -
          amp * (s / steps) * (p.h * 0.14);
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.lineWidth = 1;
    });
  } else if (scene === 'BROKERS_FNO') {
    // Broker WebSocket Tick Stream + F&O OI Heatmap
    const leftW = contentW * 0.45;
    const rightW = contentW - leftW - 14;

    drawRoundedRect(ctx, padX, contentY, leftW, contentH, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.8)';
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 13px Inter, system-ui, sans-serif';
    ctx.fillText('Live Broker WebSocket Feed', padX + 16, contentY + 28);

    const brokers = [
      { name: 'Upstox V3 WebSocket', status: 'CONNECTED • 500/500 Syms', col: '#22c55e' },
      { name: 'Fyers v3 TBT Socket', status: 'READY • Tick-by-Tick', col: '#38bdf8' },
      { name: 'Dynamic F&O Universe', status: '228 Contracts Synced', col: '#a855f7' },
    ];
    brokers.forEach((b, idx) => {
      const by = contentY + 48 + idx * 66;
      drawRoundedRect(ctx, padX + 16, by, leftW - 32, 52, 8);
      ctx.fillStyle = 'rgba(30, 41, 59, 0.85)';
      ctx.fill();
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 12px Inter, system-ui, sans-serif';
      ctx.fillText(b.name, padX + 28, by + 22);
      ctx.fillStyle = b.col;
      ctx.font = '600 11px Inter, system-ui, sans-serif';
      ctx.fillText(`● ${b.status}`, padX + 28, by + 40);
    });

    const rx = padX + leftW + 14;
    drawRoundedRect(ctx, rx, contentY, rightW, contentH, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.8)';
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 13px Inter, system-ui, sans-serif';
    ctx.fillText('F&O OI Buildup Heatmap & Opstra Greeks', rx + 16, contentY + 28);

    const cells = ['LONG', 'LONG', 'SHORT COV', 'SHORT', 'LONG', 'SHORT', 'UNWIND', 'LONG'];
    const cw = (rightW - 44) / 4;
    const ch = (contentH - 68) / 2;
    cells.forEach((c, idx) => {
      const cx = rx + 16 + (idx % 4) * (cw + 4);
      const cy = contentY + 46 + Math.floor(idx / 4) * (ch + 6);
      const isLong = c.includes('LONG') || c.includes('COV');
      drawRoundedRect(ctx, cx, cy, cw, ch, 8);
      ctx.fillStyle = isLong ? 'rgba(22, 163, 74, 0.24)' : 'rgba(220, 38, 38, 0.22)';
      ctx.fill();
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 11px Inter, system-ui, sans-serif';
      ctx.fillText(c, cx + 10, cy + 28);
      ctx.fillStyle = isLong ? '#4ade80' : '#f87171';
      ctx.font = '600 11px Inter, system-ui, sans-serif';
      ctx.fillText(isLong ? '+11.4% OI' : '+14.8% OI', cx + 10, cy + 48);
    });
  } else {
    // NEWS_VALUATION_TG
    drawRoundedRect(ctx, padX, contentY, contentW, contentH, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.8)';
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 14px Inter, system-ui, sans-serif';
    ctx.fillText('News Impact Wire  +  DCF Valuation  +  Telegram Alerts', padX + 18, contentY + 28);

    const items = [
      { tag: 'AI HIGH IMPACT', txt: 'RELIANCE: New Energy Gigafactory Commissioning Timeline', badge: '+2.4% Catalyst' },
      { tag: 'DCF VALUATION', txt: 'Intrinsic Fair Value ₹1,485 vs Spot ₹1,328 (+11.8% Margin of Safety)', badge: 'Undervalued' },
      { tag: 'TELEGRAM BOT', txt: 'Instant Alert Pushed: BEL 7/7 ORB Breakout + Volume 2.3x', badge: 'Delivered ✓' },
    ];
    items.forEach((it, idx) => {
      const iy = contentY + 52 + idx * 78;
      drawRoundedRect(ctx, padX + 18, iy, contentW - 36, 62, 10);
      ctx.fillStyle = 'rgba(30, 41, 59, 0.8)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
      ctx.stroke();

      ctx.fillStyle = '#38bdf8';
      ctx.font = '700 11px Inter, system-ui, sans-serif';
      ctx.fillText(it.tag, padX + 32, iy + 22);
      ctx.fillStyle = '#f8fafc';
      ctx.font = '600 13px Inter, system-ui, sans-serif';
      ctx.fillText(it.txt, padX + 32, iy + 44);

      drawRoundedRect(ctx, w - 185, iy + 18, 136, 26, 13);
      ctx.fillStyle = 'rgba(34, 197, 94, 0.2)';
      ctx.fill();
      ctx.fillStyle = '#4ade80';
      ctx.font = '700 11px Inter, system-ui, sans-serif';
      ctx.fillText(it.badge, w - 170, iy + 35);
    });
  }
}

export const InteractiveTutorialPlayer: React.FC<InteractiveTutorialPlayerProps> = ({
  course,
  customVideoUrl = '',
  onPlaybackComplete,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [currentSec, setCurrentSec] = useState(0);
  const [speed, setSpeed] = useState<(typeof SPEED_OPTIONS)[number]>(1);
  const [preferBuiltIn, setPreferBuiltIn] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const completedCourseRef = useRef<string | null>(null);

  const customMedia = useMemo(() => parseCustomEmbed(customVideoUrl), [customVideoUrl]);
  const showCustomMedia = Boolean(customMedia) && !preferBuiltIn;

  // Reset timeline when switching course
  useEffect(() => {
    setCurrentSec(0);
    setIsPlaying(true);
    completedCourseRef.current = null;
  }, [course.id]);

  // Playback timer
  useEffect(() => {
    if (showCustomMedia || !isPlaying) return;
    let lastTs = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dt = (now - lastTs) / 1000;
      lastTs = now;
      setCurrentSec((prev) => {
        const next = prev + dt * speed;
        if (next >= course.durationSec) {
          setIsPlaying(false);
          if (completedCourseRef.current !== course.id) {
            completedCourseRef.current = course.id;
            onPlaybackComplete?.(course.id);
          }
          return course.durationSec;
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [course.id, course.durationSec, isPlaying, speed, showCustomMedia, onPlaybackComplete]);

  // Active chapter
  const { activeChapter, activeIndex, chapterProgress } = useMemo(() => {
    const chapters = course.chapters;
    let idx = 0;
    for (let i = 0; i < chapters.length; i++) {
      if (currentSec >= chapters[i].timeSec) {
        idx = i;
      }
    }
    const ch = chapters[idx];
    const nextTime = idx + 1 < chapters.length ? chapters[idx + 1].timeSec : course.durationSec;
    const span = Math.max(1, nextTime - ch.timeSec);
    const chProg = Math.min(1, Math.max(0, (currentSec - ch.timeSec) / span));
    return { activeChapter: ch, activeIndex: idx, chapterProgress: chProg };
  }, [course.chapters, course.durationSec, currentSec]);

  // Draw canvas frame
  useEffect(() => {
    if (showCustomMedia) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const cssW = 880;
    const cssH = 440;
    if (canvas.width !== cssW * dpr || canvas.height !== cssH * dpr) {
      canvas.width = cssW * dpr;
      canvas.height = cssH * dpr;
    }
    ctx.save();
    ctx.scale(dpr, dpr);
    const totalProgress = course.durationSec > 0 ? currentSec / course.durationSec : 0;
    drawScene(
      ctx,
      cssW,
      cssH,
      activeChapter.scene,
      totalProgress,
      chapterProgress,
      activeChapter,
      course.title
    );
    ctx.restore();
  }, [activeChapter, chapterProgress, course.durationSec, course.title, currentSec, showCustomMedia]);

  const handleTogglePlay = () => {
    if (currentSec >= course.durationSec) {
      setCurrentSec(0);
      setIsPlaying(true);
      return;
    }
    setIsPlaying((p) => !p);
  };

  const handleRestart = () => {
    setCurrentSec(0);
    setIsPlaying(true);
  };

  const handleSeek = (sec: number) => {
    setCurrentSec(Math.min(course.durationSec, Math.max(0, sec)));
  };

  return (
    <div
      className={`rounded-2xl border border-[var(--border-primary)] bg-[var(--bg-surface)] overflow-hidden shadow-xl ${
        isExpanded ? 'fixed inset-4 z-50 flex flex-col' : ''
      }`}
    >
      {/* Mode switcher if user attached a custom video */}
      {customMedia && (
        <div className="flex items-center justify-between px-4 py-2 bg-[var(--bg-elevated)] border-b border-[var(--border-primary)] text-xs">
          <span className="text-[var(--text-secondary)] flex items-center gap-1.5">
            <Film className="w-3.5 h-3.5 text-sky-400" />
            Custom video linked for this course
          </span>
          <button
            type="button"
            onClick={() => setPreferBuiltIn((v) => !v)}
            className="px-2.5 py-1 rounded-md border border-[var(--border-primary)] hover:border-sky-400/60 text-[var(--text-primary)] font-medium transition-colors"
          >
            {preferBuiltIn ? 'Switch to Custom Video' : 'Switch to Built-in Interactive Walkthrough'}
          </button>
        </div>
      )}

      {/* Video Stage */}
      <div className={`relative bg-[#070b14] ${isExpanded ? 'flex-1 min-h-0' : 'aspect-[2/1]'}`}>
        {showCustomMedia && customMedia ? (
          customMedia.kind === 'video' ? (
            <video
              src={customMedia.src}
              controls
              className="w-full h-full object-contain bg-black"
            />
          ) : (
            <iframe
              src={customMedia.src}
              title={course.title}
              className="w-full h-full border-0"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
            />
          )
        ) : (
          <>
            <canvas
              ref={canvasRef}
              onClick={handleTogglePlay}
              className="w-full h-full object-contain cursor-pointer block"
            />

            {/* Synchronized Caption Overlay */}
            <div className="pointer-events-none absolute inset-x-4 bottom-3 flex items-end justify-between gap-4">
              <div className="max-w-3xl rounded-xl bg-slate-950/88 backdrop-blur-md border border-slate-700/70 px-4 py-2.5 shadow-lg">
                <div className="flex items-center gap-2 text-[11px] font-semibold text-sky-400 uppercase tracking-wider mb-0.5">
                  <Sparkles className="w-3 h-3" />
                  Chapter {activeIndex + 1} of {course.chapters.length}: {activeChapter.title}
                </div>
                <p className="text-xs sm:text-sm text-slate-100 leading-snug">
                  {activeChapter.caption}
                </p>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Built-in Player Controls */}
      {!showCustomMedia && (
        <div className="px-4 py-3 bg-[var(--bg-elevated)] border-t border-[var(--border-primary)] space-y-2.5">
          {/* Scrubber + Chapter Dots */}
          <div className="relative flex items-center">
            <input
              type="range"
              min={0}
              max={course.durationSec}
              step={0.1}
              value={currentSec}
              onChange={(e) => handleSeek(Number(e.target.value))}
              aria-label="Tutorial timeline"
              className="w-full accent-sky-400 cursor-pointer h-1.5"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleTogglePlay}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs transition-colors"
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {isPlaying ? 'Pause' : currentSec >= course.durationSec ? 'Replay' : 'Play'}
              </button>

              <button
                type="button"
                onClick={handleRestart}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--border-primary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs transition-colors"
                title="Restart walkthrough"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Restart
              </button>

              <span className="text-xs font-mono text-[var(--text-secondary)] ml-1">
                {formatTime(currentSec)} / {formatTime(course.durationSec)}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              {SPEED_OPTIONS.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setSpeed(opt)}
                  className={`px-2 py-1 rounded text-[11px] font-mono font-semibold transition-colors ${
                    speed === opt
                      ? 'bg-sky-500/20 text-sky-400 border border-sky-400/50'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent'
                  }`}
                >
                  {opt}x
                </button>
              ))}

              <button
                type="button"
                onClick={() => setIsExpanded((v) => !v)}
                className="ml-1 p-1.5 rounded-lg border border-[var(--border-primary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                title={isExpanded ? 'Exit fullscreen' : 'Expand player'}
              >
                {isExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          {/* Clickable Chapter Pills */}
          <div className="flex flex-wrap gap-1.5 pt-1">
            {course.chapters.map((ch, idx) => {
              const isActive = idx === activeIndex;
              return (
                <button
                  key={ch.title}
                  type="button"
                  onClick={() => {
                    handleSeek(ch.timeSec);
                    setIsPlaying(true);
                  }}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors border ${
                    isActive
                      ? 'bg-sky-500/15 text-sky-300 border-sky-400/50'
                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-primary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span className="font-mono opacity-75 mr-1">{formatTime(ch.timeSec)}</span>
                  {ch.title}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
