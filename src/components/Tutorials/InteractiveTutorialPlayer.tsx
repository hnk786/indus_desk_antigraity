import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Film,
  Sparkles,
  Maximize2,
  Minimize2,
  Volume2,
  VolumeX,
  Music2,
} from 'lucide-react';
import type {
  TutorialVideoCourse,
  TutorialVideoChapter,
  VideoSceneKind,
} from '../../data/sectionTutorials';
import {
  pickBestNaturalVoice,
  playTutorialSfx,
  TutorialSoundBed,
} from './tutorialAudioEngine';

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

function easeOutCubic(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return 1 - Math.pow(1 - c, 3);
}

function easeInOutCubic(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function parseCustomEmbed(url: string): { kind: 'iframe' | 'video'; src: string } | null {
  const trimmed = url.trim();
  if (!trimmed) return null;

  const ytMatch = trimmed.match(
    /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/
  );
  if (ytMatch?.[1]) {
    return { kind: 'iframe', src: `https://www.youtube.com/embed/${ytMatch[1]}?rel=0` };
  }

  const loomMatch = trimmed.match(/loom\.com\/(?:share|embed)\/([A-Za-z0-9]+)/);
  if (loomMatch?.[1]) {
    return { kind: 'iframe', src: `https://www.loom.com/embed/${loomMatch[1]}` };
  }

  if (/\.(mp4|webm|ogg)(\?.*)?$/i.test(trimmed)) {
    return { kind: 'video', src: trimmed };
  }

  if (/^https?:\/\//i.test(trimmed)) {
    return { kind: 'iframe', src: trimmed };
  }

  return null;
}

function playUiSfx(kind: 'click' | 'chime') {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    const now = ctx.currentTime;
    if (kind === 'click') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(640, now);
      osc.frequency.exponentialRampToValueAtTime(220, now + 0.055);
      gain.gain.setValueAtTime(0.035, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      osc.start(now);
      osc.stop(now + 0.065);
    } else {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(659.25, now + 0.07);
      gain.gain.setValueAtTime(0.03, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now);
      osc.stop(now + 0.23);
    }
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 300);
  } catch {
    // Ignore autoplay restrictions
  }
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

function drawAnimatedCursor(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  clickProgress: number
) {
  // Click ripple ring
  if (clickProgress > 0 && clickProgress < 1) {
    const ringR = 6 + easeOutCubic(clickProgress) * 26;
    ctx.save();
    ctx.strokeStyle = `rgba(56, 189, 248, ${(1 - clickProgress) * 0.9})`;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(x, y, ringR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Pointer arrow
  const scale = clickProgress > 0 && clickProgress < 0.25 ? 0.86 : 1;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.shadowColor = 'rgba(0,0,0,0.65)';
  ctx.shadowBlur = 8;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, 18);
  ctx.lineTo(5, 14);
  ctx.lineTo(9, 22);
  ctx.lineTo(12, 20.5);
  ctx.lineTo(8, 12.5);
  ctx.lineTo(14, 12);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#0f172a';
  ctx.stroke();
  ctx.restore();
}

function drawSpotlightCallout(
  ctx: CanvasRenderingContext2D,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  badgeText: string,
  progress: number
) {
  const alpha = easeOutCubic(Math.min(1, progress * 3));
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2;
  ctx.shadowColor = 'rgba(56, 189, 248, 0.55)';
  ctx.shadowBlur = 14;
  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 10);
  ctx.stroke();
  ctx.shadowBlur = 0;

  // Floating callout pill
  ctx.font = '700 11px Inter, system-ui, sans-serif';
  const textW = ctx.measureText(badgeText).width + 20;
  const pillX = Math.min(860 - textW, Math.max(16, boxX + 8));
  const pillY = Math.max(54, boxY - 30);
  drawRoundedRect(ctx, pillX, pillY, textW, 22, 11);
  ctx.fillStyle = '#0284c7';
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillText(badgeText, pillX + 10, pillY + 15);
  ctx.restore();
}

function drawIntroBumper(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  course: TutorialVideoCourse,
  introT: number
) {
  const fadeOut = introT > 0.78 ? 1 - (introT - 0.78) / 0.22 : 1;
  const slideUp = (1 - easeOutCubic(Math.min(1, introT * 2))) * 24;

  ctx.save();
  ctx.globalAlpha = Math.max(0, fadeOut);

  const grad = ctx.createRadialGradient(w * 0.5, h * 0.42, 20, w * 0.5, h * 0.45, w * 0.65);
  grad.addColorStop(0, 'rgba(14, 165, 233, 0.22)');
  grad.addColorStop(0.6, '#09101f');
  grad.addColorStop(1, '#050811');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Track Pill
  const pillW = 170;
  drawRoundedRect(ctx, (w - pillW) / 2, h * 0.3 + slideUp, pillW, 26, 13);
  ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.5)';
  ctx.stroke();
  ctx.fillStyle = '#7dd3fc';
  ctx.font = '700 11px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`INDUS ACADEMY  •  ${course.track.toUpperCase()}`, w / 2, h * 0.3 + 17 + slideUp);

  // Course Title
  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 28px Inter, system-ui, sans-serif';
  ctx.fillText(course.title, w / 2, h * 0.46 + slideUp);

  // Subtitle
  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 14px Inter, system-ui, sans-serif';
  ctx.fillText(course.subtitle, w / 2, h * 0.55 + slideUp);

  // Animated accent bar
  const barW = 260 * easeInOutCubic(Math.min(1, introT * 1.6));
  drawRoundedRect(ctx, (w - barW) / 2, h * 0.62 + slideUp, barW, 4, 2);
  ctx.fillStyle = '#38bdf8';
  ctx.fill();

  ctx.textAlign = 'left';
  ctx.restore();
}

function drawExplainerFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scene: VideoSceneKind,
  beat: 0 | 1 | 2,
  progress: number,
  chProg: number,
  chapter: TutorialVideoChapter,
  course: TutorialVideoCourse,
  currentSec: number
) {
  // Base background
  const bgGrad = ctx.createLinearGradient(0, 0, w, h);
  bgGrad.addColorStop(0, '#070b14');
  bgGrad.addColorStop(0.55, '#0b1220');
  bgGrad.addColorStop(1, '#09101c');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, w, h);

  // Subtle grid
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.05)';
  ctx.lineWidth = 1;
  for (let gx = 0; gx < w; gx += 40) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, h);
    ctx.stroke();
  }
  for (let gy = 0; gy < h; gy += 40) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(w, gy);
    ctx.stroke();
  }

  // Virtual camera zoom for Beat 1 & 2 focus
  const camEase = easeInOutCubic(Math.min(1, chProg * 2.2));
  let camScale = 1;
  let camFocusX = w / 2;
  let camFocusY = h / 2;

  if (beat === 1 && (scene === 'MORNING_OVERVIEW' || scene === 'VGM_SCREENER')) {
    camScale = lerp(1, 1.045, camEase);
    camFocusX = w * 0.42;
    camFocusY = h * 0.52;
  } else if (beat === 2 && scene === 'MORNING_OVERVIEW') {
    camScale = lerp(1, 1.05, camEase);
    camFocusX = w * 0.72;
    camFocusY = h * 0.6;
  }

  ctx.save();
  ctx.translate(camFocusX, camFocusY);
  ctx.scale(camScale, camScale);
  ctx.translate(-camFocusX, -camFocusY);

  // Top mock browser / terminal chrome
  ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
  ctx.fillRect(0, 0, w, 46);
  ctx.strokeStyle = 'rgba(51, 65, 85, 0.7)';
  ctx.beginPath();
  ctx.moveTo(0, 46);
  ctx.lineTo(w, 46);
  ctx.stroke();

  ['#ef4444', '#f59e0b', '#22c55e'].forEach((col, idx) => {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(22 + idx * 18, 23, 5, 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 12px Inter, system-ui, sans-serif';
  ctx.fillText(`INDUS EQUITY DESK  •  ${course.title.toUpperCase()}`, 88, 27);

  drawRoundedRect(ctx, w - 255, 11, 235, 24, 12);
  ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
  ctx.stroke();
  ctx.fillStyle = '#7dd3fc';
  ctx.font = '600 11px Inter, system-ui, sans-serif';
  ctx.fillText(`▶ ${chapter.highlightLabel}`, w - 242, 27);

  const padX = 28;
  const contentY = 64;
  const contentW = w - padX * 2;
  const contentH = h - contentY - 24;

  // Cursor timing helper
  const cursorT = easeInOutCubic(Math.min(1, Math.max(0, (chProg - 0.12) / 0.35)));
  const clickTrigger = chProg >= 0.48 && chProg <= 0.75 ? (chProg - 0.48) / 0.27 : 0;
  const clickedYet = chProg >= 0.5;

  if (scene === 'MORNING_OVERVIEW') {
    const kpis = [
      { label: 'NIFTY 50', val: '24,862.40', chg: '+0.84%', col: '#22c55e' },
      { label: 'INDIA VIX', val: '13.42', chg: '-3.10%', col: '#38bdf8' },
      { label: 'STAGE 2 %', val: '58.4%', chg: 'Uptrend Regime', col: '#22c55e' },
      { label: 'FII FLOW', val: '+₹2,418 Cr', chg: 'Cash + Index Long', col: '#a855f7' },
    ];
    const cardW = (contentW - 36) / 4;
    kpis.forEach((k, i) => {
      const reveal = easeOutCubic(Math.min(1, chProg * 2.5 - i * 0.12));
      const x = padX + i * (cardW + 12);
      ctx.save();
      ctx.globalAlpha = beat === 0 ? 0.3 + 0.7 * reveal : 0.75;
      drawRoundedRect(ctx, x, contentY, cardW, 70, 10);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.fill();
      ctx.strokeStyle = beat === 0 && i === 2 ? '#38bdf8' : 'rgba(51, 65, 85, 0.8)';
      ctx.stroke();

      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 10px Inter, system-ui, sans-serif';
      ctx.fillText(k.label, x + 14, contentY + 20);
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 17px Inter, system-ui, sans-serif';
      ctx.fillText(k.val, x + 14, contentY + 43);
      ctx.fillStyle = k.col;
      ctx.font = '600 11px Inter, system-ui, sans-serif';
      ctx.fillText(k.chg, x + 14, contentY + 60);
      ctx.restore();
    });

    const leftW = contentW * 0.56;
    const rightW = contentW - leftW - 16;
    const boxY = contentY + 86;
    const boxH = contentH - 86;

    // Sector Heatmap
    drawRoundedRect(ctx, padX, boxY, leftW, boxH, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.75)';
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 13px Inter, system-ui, sans-serif';
    ctx.fillText('Daily Intraday Sector Heatmap', padX + 16, boxY + 26);

    // Toggle pill: vs Prev Close | vs Today's Open
    const toggleX = padX + leftW - 154;
    const toggleY = boxY + 10;
    const vsOpenActive = beat === 1 ? clickedYet : beat === 2;
    drawRoundedRect(ctx, toggleX, toggleY, 138, 24, 6);
    ctx.fillStyle = vsOpenActive ? 'rgba(56, 189, 248, 0.25)' : 'rgba(30, 41, 59, 0.9)';
    ctx.fill();
    ctx.strokeStyle = vsOpenActive ? '#38bdf8' : '#475569';
    ctx.stroke();
    ctx.fillStyle = vsOpenActive ? '#7dd3fc' : '#cbd5e1';
    ctx.font = '600 10px Inter, system-ui, sans-serif';
    ctx.fillText(vsOpenActive ? '● vs Today Open' : '○ vs Prev Close', toggleX + 14, toggleY + 16);

    const sectors = vsOpenActive
      ? [
          { name: 'NIFTY IT', pct: '+2.34%', bull: true },
          { name: 'PSU BANK', pct: '+1.88%', bull: true },
          { name: 'AUTO', pct: '+1.12%', bull: true },
          { name: 'DEFENCE', pct: '+0.94%', bull: true },
          { name: 'METAL', pct: '-0.38%', bull: false },
          { name: 'FMCG', pct: '-0.92%', bull: false },
        ]
      : [
          { name: 'NIFTY IT', pct: '+1.10%', bull: true },
          { name: 'PSU BANK', pct: '+0.85%', bull: true },
          { name: 'AUTO', pct: '+0.42%', bull: true },
          { name: 'PHARMA', pct: '+0.28%', bull: true },
          { name: 'METAL', pct: '-0.19%', bull: false },
          { name: 'FMCG', pct: '-0.44%', bull: false },
        ];
    const tileW = (leftW - 44) / 3;
    const tileH = (boxH - 64) / 2;
    sectors.forEach((sec, idx) => {
      const tx = padX + 16 + (idx % 3) * (tileW + 6);
      const ty = boxY + 44 + Math.floor(idx / 3) * (tileH + 8);
      drawRoundedRect(ctx, tx, ty, tileW, tileH, 8);
      ctx.fillStyle = sec.bull ? 'rgba(22, 163, 74, 0.22)' : 'rgba(220, 38, 38, 0.20)';
      ctx.fill();
      ctx.strokeStyle = sec.bull ? 'rgba(34, 197, 94, 0.45)' : 'rgba(239, 68, 68, 0.45)';
      ctx.stroke();

      ctx.fillStyle = '#cbd5e1';
      ctx.font = '600 11px Inter, system-ui, sans-serif';
      ctx.fillText(sec.name, tx + 10, ty + 24);
      ctx.fillStyle = sec.bull ? '#4ade80' : '#f87171';
      ctx.font = '700 16px Inter, system-ui, sans-serif';
      ctx.fillText(sec.pct, tx + 10, ty + 50);
    });

    // Right panel: F&O OI Buildup Heatmap
    const rx = padX + leftW + 16;
    drawRoundedRect(ctx, rx, boxY, rightW, boxH, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.75)';
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 13px Inter, system-ui, sans-serif';
    ctx.fillText('F&O OI Buildup Heatmap', rx + 16, boxY + 26);

    const movers = [
      { sym: 'PERSISTENT', tag: 'S2 • LONG BUILDUP', chg: '+3.8%', oi: '+14.2% OI', bull: true },
      { sym: 'TRENT', tag: 'S2 • LONG BUILDUP', chg: '+2.9%', oi: '+9.7% OI', bull: true },
      { sym: 'HAL', tag: 'SHORT COVERING', chg: '+2.4%', oi: '-6.1% OI', bull: true },
      { sym: 'INDUSINDBK', tag: 'S4 • SHORT BUILDUP', chg: '-3.1%', oi: '+18.4% OI', bull: false },
    ];
    movers.forEach((mv, idx) => {
      const my = boxY + 42 + idx * 46;
      const highlight = beat === 2 && (idx === 0 || idx === 3);
      drawRoundedRect(ctx, rx + 14, my, rightW - 28, 38, 7);
      ctx.fillStyle = highlight ? 'rgba(56, 189, 248, 0.16)' : 'rgba(30, 41, 59, 0.75)';
      ctx.fill();
      if (highlight) {
        ctx.strokeStyle = '#38bdf8';
        ctx.stroke();
      }
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 12px Inter, system-ui, sans-serif';
      ctx.fillText(mv.sym, rx + 24, my + 16);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 10px Inter, system-ui, sans-serif';
      ctx.fillText(mv.tag, rx + 24, my + 30);
      ctx.fillStyle = mv.bull ? '#4ade80' : '#f87171';
      ctx.font = '700 11px Inter, system-ui, sans-serif';
      ctx.fillText(`${mv.chg}  ${mv.oi}`, rx + rightW - 132, my + 23);
    });

    if (beat === 0) {
      drawSpotlightCallout(ctx, padX, contentY, contentW, 70, 'Step 1: Check VIX & Stage 2 Breadth', chProg);
    } else if (beat === 1) {
      drawSpotlightCallout(ctx, toggleX - 4, toggleY - 4, 146, 32, 'Click "vs Today Open" to spot leaders', chProg);
      drawAnimatedCursor(ctx, lerp(padX + 120, toggleX + 65, cursorT), lerp(boxY + 120, toggleY + 12, cursorT), clickTrigger);
    } else {
      drawSpotlightCallout(ctx, rx, boxY, rightW, boxH, 'Isolate S2 Long & S4 Short Buildups', chProg);
      drawAnimatedCursor(ctx, lerp(padX + 200, rx + 120, cursorT), lerp(boxY + 80, boxY + 62, cursorT), clickTrigger);
    }
  } else if (scene === 'VGM_SCREENER') {
    drawRoundedRect(ctx, padX, contentY, contentW, contentH, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.8)';
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 14px Inter, system-ui, sans-serif';
    ctx.fillText('VGM Hero Screener  •  Nifty 500 Institutional Ranking', padX + 18, contentY + 28);

    const fnoOn = beat >= 1 ? (beat === 1 ? clickedYet : true) : false;
    const pills = [
      { label: fnoOn ? '☑ F&O Only (224)' : '☐ F&O Only', active: fnoOn },
      { label: 'Grade A / B', active: true },
      { label: '55D Turtle BO', active: beat === 1 && clickedYet },
      { label: 'Push to Telegram ✈', active: beat === 2 && clickedYet },
    ];
    pills.forEach((p, idx) => {
      const px = padX + 18 + idx * 142;
      drawRoundedRect(ctx, px, contentY + 42, 132, 26, 6);
      ctx.fillStyle = p.active ? 'rgba(56, 189, 248, 0.24)' : 'rgba(30, 41, 59, 0.9)';
      ctx.fill();
      ctx.strokeStyle = p.active ? '#38bdf8' : '#475569';
      ctx.stroke();
      ctx.fillStyle = p.active ? '#7dd3fc' : '#cbd5e1';
      ctx.font = '600 11px Inter, system-ui, sans-serif';
      ctx.fillText(p.label, px + 10, contentY + 59);
    });

    const rows = [
      { sym: 'BEL', grade: 'A', vgm: 96, val: 82, gro: 94, mom: 95, price: '₹318.40' },
      { sym: 'TVSMOTOR', grade: 'A', vgm: 93, val: 74, gro: 91, mom: 96, price: '₹2,642.00' },
      { sym: 'TRENT', grade: 'A', vgm: 91, val: 68, gro: 97, mom: 92, price: '₹6,890.00' },
      { sym: 'CHOLAFIN', grade: 'B', vgm: 85, val: 79, gro: 86, mom: 84, price: '₹1,412.50' },
    ];
    rows.forEach((r, idx) => {
      const ry = contentY + 86 + idx * 54;
      const anim = easeOutCubic(Math.min(1, chProg * 2.2 - idx * 0.12));
      drawRoundedRect(ctx, padX + 18, ry, contentW - 36, 44, 8);
      ctx.fillStyle = idx === 0 ? 'rgba(56, 189, 248, 0.10)' : 'rgba(30, 41, 59, 0.65)';
      ctx.fill();
      ctx.strokeStyle = idx === 0 ? 'rgba(56, 189, 248, 0.4)' : 'rgba(51, 65, 85, 0.5)';
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 13px Inter, system-ui, sans-serif';
      ctx.fillText(r.sym, padX + 32, ry + 27);

      drawRoundedRect(ctx, padX + 130, ry + 11, 28, 22, 5);
      ctx.fillStyle = r.grade === 'A' ? '#16a34a' : '#0284c7';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 12px Inter, system-ui, sans-serif';
      ctx.fillText(r.grade, padX + 139, ry + 26);

      const barX = padX + 185;
      const barW = 240;
      drawRoundedRect(ctx, barX, ry + 16, barW, 12, 6);
      ctx.fillStyle = '#1e293b';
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

    if (beat === 0) {
      drawSpotlightCallout(ctx, padX + 18, contentY + 84, contentW - 36, 100, 'Rank Nifty 500 by VGM 0–100 Score', chProg);
    } else if (beat === 1) {
      drawSpotlightCallout(ctx, padX + 14, contentY + 38, 280, 34, 'Toggle F&O Only & Swing Playbooks', chProg);
      drawAnimatedCursor(ctx, lerp(padX + 260, padX + 75, cursorT), lerp(contentY + 180, contentY + 55, cursorT), clickTrigger);
    } else {
      const tgBtnX = padX + 18 + 3 * 142;
      drawSpotlightCallout(ctx, tgBtnX - 4, contentY + 38, 140, 34, '1-Click Broadcast to Telegram', chProg);
      drawAnimatedCursor(ctx, lerp(padX + 120, tgBtnX + 68, cursorT), lerp(contentY + 180, contentY + 55, cursorT), clickTrigger);
      if (clickedYet) {
        drawRoundedRect(ctx, w - 310, h - 78, 265, 36, 10);
        ctx.fillStyle = 'rgba(22, 163, 74, 0.92)';
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 12px Inter, system-ui, sans-serif';
        ctx.fillText('✓ Top 10 VGM Setups Pushed to Telegram!', w - 294, h - 55);
      }
    }
  } else if (scene === 'ALTRON_ORB_BTST') {
    const leftW = contentW * 0.56;
    const rightW = contentW - leftW - 16;

    drawRoundedRect(ctx, padX, contentY, leftW, contentH, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.8)';
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 13px Inter, system-ui, sans-serif';
    ctx.fillText(
      beat === 2 ? '13:30 IST Cutoff → BTST Watch Overnight' : 'ORB Strike 15m (09:15–09:30) + Confluence Targets',
      padX + 16,
      contentY + 26
    );

    const orbTop = contentY + 132;
    const orbBot = contentY + 190;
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

    if (beat >= 1) {
      const t1Y = contentY + 72;
      ctx.strokeStyle = '#4ade80';
      ctx.beginPath();
      ctx.moveTo(padX + 20, t1Y);
      ctx.lineTo(padX + leftW - 20, t1Y);
      ctx.stroke();
      ctx.fillStyle = '#4ade80';
      ctx.font = '600 11px Inter, system-ui, sans-serif';
      ctx.fillText('T1 Confluence Zone (PDH + Cam R3)', padX + 26, t1Y - 6);
    }

    const candleOffsets = [0, -8, 12, -4, 28, 46, 62, 78, 92];
    const visibleCandles =
      beat === 0
        ? Math.max(2, Math.floor(6 * Math.min(1, chProg * 1.4 + 0.25)))
        : candleOffsets.length;
    for (let i = 0; i < visibleCandles; i++) {
      const cx = padX + 42 + i * 38;
      const lift = candleOffsets[i] ?? 0;
      const cy = orbBot - 25 - lift;
      ctx.fillStyle = i >= 1 ? '#22c55e' : '#ef4444';
      ctx.fillRect(cx - 6, cy - 18, 12, 24);
      ctx.fillRect(cx - 1, cy - 26, 2, 38);
      if (i === 5) {
        ctx.fillStyle = '#38bdf8';
        ctx.font = '700 10px Inter, system-ui, sans-serif';
        ctx.fillText('2ND CLOSE ★7/7', cx - 32, cy - 32);
      }
    }

    const rx = padX + leftW + 16;
    drawRoundedRect(ctx, rx, contentY, rightW, contentH, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.8)';
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 13px Inter, system-ui, sans-serif';
    ctx.fillText(beat === 2 ? '9-Star BTST / STBT Rating' : '7-Star ORB Entry Checklist', rx + 16, contentY + 26);

    const stars = [
      '★1 MTF Alignment (15m/1H/4H/1D)',
      '★2 Primary EMA20 > EMA50',
      '★3 RSI + MACD + Same-Slot Vol',
      '★4 2nd Close Outside Range',
      '★5 Gap & Stop Risk Sanity',
      '★6 Room to Run (Confluence)',
      '★7 Nifty & RS Context',
      beat === 2 ? '★8-9 BTST Overnight & Liquidity' : 'T1/T2/T3 Level Targets Armed',
    ];
    stars.forEach((st, idx) => {
      const sy = contentY + 44 + idx * 31;
      const lit = beat === 0 ? idx < 4 : beat === 1 ? chProg * 7 >= idx : true;
      drawRoundedRect(ctx, rx + 14, sy, rightW - 28, 24, 5);
      ctx.fillStyle = lit ? 'rgba(22, 163, 74, 0.16)' : 'rgba(30, 41, 59, 0.6)';
      ctx.fill();
      ctx.fillStyle = lit ? '#4ade80' : '#94a3b8';
      ctx.font = '600 11px Inter, system-ui, sans-serif';
      ctx.fillText(`${lit ? '✓' : '○'}  ${st}`, rx + 22, sy + 16);
    });

    if (beat === 2) {
      const isFinal = clickedYet;
      drawRoundedRect(ctx, rx + 14, contentY + contentH - 44, rightW - 28, 30, 8);
      ctx.fillStyle = isFinal ? '#16a34a' : '#d97706';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 12px Inter, system-ui, sans-serif';
      ctx.fillText(
        isFinal ? 'FINAL VERDICT (15:15): 9/9 BTST CANDIDATE' : 'PROVISIONAL (13:00): 8/9 · Monitoring Close',
        rx + 26,
        contentY + contentH - 24
      );
    }
  } else if (scene === 'SUPERCHARTS') {
    if (beat === 0) {
      // Clean Single Chart + Slim Toolbar
      drawRoundedRect(ctx, padX, contentY, contentW, contentH, 12);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(51, 65, 85, 0.8)';
      ctx.stroke();

      ctx.fillStyle = '#e2e8f0';
      ctx.font = '700 13px Inter, system-ui, sans-serif';
      ctx.fillText('RELIANCE  •  15m  •  Clean Default (Candles + VOL)', padX + 18, contentY + 28);

      // Single-row toolbar pills
      const tools = ['5m', '15m', '1H', '1D', 'Tools ▾', 'Lin / %', 'PNG'];
      tools.forEach((t, i) => {
        const tx = padX + 18 + i * 72;
        drawRoundedRect(ctx, tx, contentY + 42, 64, 22, 5);
        ctx.fillStyle = i === 1 ? 'rgba(56, 189, 248, 0.25)' : 'rgba(30, 41, 59, 0.85)';
        ctx.fill();
        ctx.fillStyle = i === 1 ? '#7dd3fc' : '#cbd5e1';
        ctx.font = '600 11px Inter, system-ui, sans-serif';
        ctx.fillText(t, tx + 12, contentY + 57);
      });

      // Clean candlesticks
      for (let i = 0; i < 20; i++) {
        const cx = padX + 36 + i * 36;
        const wave = Math.sin(i * 0.4 + progress * 2) * 28 + i * 3.5;
        const cy = contentY + 230 - wave;
        const bull = i % 3 !== 0;
        ctx.fillStyle = bull ? '#22c55e' : '#ef4444';
        ctx.fillRect(cx - 5, cy - 14, 10, 22);
        ctx.fillRect(cx - 1, cy - 22, 2, 36);
      }
      drawSpotlightCallout(ctx, padX + 14, contentY + 38, 510, 30, 'Slim Single-Row Toolbar + Clean Price Action', chProg);
    } else {
      // Beat 1 & 2: 1+2 Spot + ATM CE/PE + Right Rail in Beat 2
      const railW = beat === 2 && clickedYet ? 190 : 0;
      const chartAreaW = contentW - (railW > 0 ? railW + 12 : 0);
      const leftW = chartAreaW * 0.54;
      const rightW = chartAreaW - leftW - 14;
      const halfH = (contentH - 12) / 2;

      const panes = [
        { x: padX, y: contentY, w: leftW, h: contentH, title: 'NIFTY SPOT  •  15m  •  Spot Sync ON', col: '#38bdf8' },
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

        ctx.strokeStyle = p.col;
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let s = 0; s <= 24; s++) {
          const px = p.x + 16 + ((p.w - 32) * s) / 24;
          const amp = idx === 2 ? -1 : 1;
          const py =
            p.y +
            p.h * 0.58 -
            amp * Math.sin(s * 0.35 + progress * 8 + idx) * (p.h * 0.16) -
            amp * (s / 24) * (p.h * 0.14);
          if (s === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
        ctx.lineWidth = 1;
      });

      if (railW > 0) {
        const rx = padX + chartAreaW + 12;
        drawRoundedRect(ctx, rx, contentY, railW, contentH, 10);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.95)';
        ctx.fill();
        ctx.strokeStyle = '#38bdf8';
        ctx.stroke();
        ctx.fillStyle = '#7dd3fc';
        ctx.font = '700 12px Inter, system-ui, sans-serif';
        ctx.fillText('Right Rail • Quick Card', rx + 14, contentY + 26);
        ['VGM: 96 (Grade A)', 'Stage: S2 Uptrend', 'PCR: 1.24 Bullish', 'IV Rank: 34%'].forEach((item, i) => {
          ctx.fillStyle = '#cbd5e1';
          ctx.font = '600 11px Inter, system-ui, sans-serif';
          ctx.fillText(item, rx + 14, contentY + 62 + i * 28);
        });
      }

      if (beat === 1) {
        drawSpotlightCallout(ctx, padX + leftW + 14, contentY, rightW, contentH, '1+2 Layout: ATM CE & PE Stacked Right', chProg);
      } else {
        drawSpotlightCallout(ctx, padX, contentY, contentW, contentH, 'Press Shift+Z (Zen) or Open Right Rail', chProg);
      }
    }
  } else if (scene === 'BROKERS_FNO') {
    const leftW = contentW * 0.45;
    const rightW = contentW - leftW - 14;

    drawRoundedRect(ctx, padX, contentY, leftW, contentH, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.8)';
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 13px Inter, system-ui, sans-serif';
    ctx.fillText('Broker OAuth & v3 WebSocket Stream', padX + 16, contentY + 28);

    const connected = beat > 0 || clickedYet;
    const brokers = [
      { name: 'Upstox V3 WebSocket', status: connected ? 'WS LIVE • 500/500 Syms' : 'Click Login with OAuth', col: connected ? '#22c55e' : '#f59e0b' },
      { name: 'Fyers v3 TBT Socket', status: 'READY • Tick-by-Tick', col: '#38bdf8' },
      { name: 'Official NSE F&O Master', status: '224 Active Contracts + Ban Radar', col: '#a855f7' },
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
    ctx.fillText(
      beat === 2 ? 'Opstra Payoff, Greeks & F&O Ban List' : 'Sub-Second Screener Tick Feed',
      rx + 16,
      contentY + 28
    );

    const tickJitter = Math.sin(currentSec * 6) * 0.45;
    const ticks = [
      { sym: 'NIFTY 24900 CE', ltp: (148.2 + tickJitter).toFixed(2), extra: 'IV 13.8% • Δ 0.52' },
      { sym: 'RELIANCE', ltp: (1328.4 + tickJitter).toFixed(2), extra: '+1.42% • WS LIVE' },
      { sym: 'HDFCBANK', ltp: (1764.1 - tickJitter).toFixed(2), extra: '+0.94% • WS LIVE' },
      { sym: 'F&O BAN RADAR', ltp: '3 Stocks', extra: 'HINDCOPPER, RBLBANK, SAIL' },
    ];
    ticks.forEach((tk, idx) => {
      const ty = contentY + 48 + idx * 54;
      drawRoundedRect(ctx, rx + 16, ty, rightW - 32, 44, 8);
      ctx.fillStyle = 'rgba(30, 41, 59, 0.78)';
      ctx.fill();
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 12px Inter, system-ui, sans-serif';
      ctx.fillText(tk.sym, rx + 26, ty + 20);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '500 11px Inter, system-ui, sans-serif';
      ctx.fillText(tk.extra, rx + 26, ty + 35);
      ctx.fillStyle = '#4ade80';
      ctx.font = '700 13px Inter, system-ui, sans-serif';
      ctx.fillText(tk.ltp, rx + rightW - 105, ty + 27);
    });

    if (beat === 0) {
      drawSpotlightCallout(ctx, padX + 12, contentY + 44, leftW - 24, 60, '1-Click OAuth → 500 Symbols Connected', chProg);
      drawAnimatedCursor(ctx, lerp(padX + 200, padX + 140, cursorT), lerp(contentY + 200, contentY + 75, cursorT), clickTrigger);
    } else if (beat === 1) {
      drawSpotlightCallout(ctx, rx + 12, contentY + 44, rightW - 24, 168, 'Real-Time Sub-Second Ticks', chProg);
    } else {
      drawSpotlightCallout(ctx, rx + 12, contentY + 208, rightW - 24, 52, 'Official NSE F&O Ban Radar', chProg);
    }
  } else if (scene === 'NEWS_VALUATION_TG') {
    // NEWS_VALUATION_TG
    drawRoundedRect(ctx, padX, contentY, contentW, contentH, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.8)';
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 14px Inter, system-ui, sans-serif';
    ctx.fillText('15-Source News Wire  +  AI Deep Score  +  Telegram Cron', padX + 18, contentY + 28);

    const items = [
      { tag: 'SEBI / RBI / NSE WIRE', txt: 'RBI Holds Repo Rate · Positive Liquidity Guidance for PSU Banks', badge: '15 Live Sources' },
      { tag: 'GEMINI AI DEEP SCORE', txt: 'RELIANCE: +2.4% EBITDA Catalyst · DCF Fair Value ₹1,485 (+11.8%)', badge: 'Score 9.2 / 10' },
      { tag: 'TELEGRAM CRON BOT', txt: 'Scheduled Morning (08:45), Intraday (12:30) & EOD (15:45) Digests', badge: 'Delivered ✓' },
    ];
    items.forEach((it, idx) => {
      const iy = contentY + 52 + idx * 78;
      const activeRow = beat === idx;
      drawRoundedRect(ctx, padX + 18, iy, contentW - 36, 62, 10);
      ctx.fillStyle = activeRow ? 'rgba(56, 189, 248, 0.14)' : 'rgba(30, 41, 59, 0.72)';
      ctx.fill();
      ctx.strokeStyle = activeRow ? '#38bdf8' : 'rgba(51, 65, 85, 0.6)';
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

    const focusY = contentY + 52 + beat * 78;
    drawSpotlightCallout(ctx, padX + 16, focusY - 2, contentW - 32, 66, chapter.highlightLabel, chProg);
    drawAnimatedCursor(ctx, lerp(w - 260, w - 120, cursorT), lerp(focusY + 40, focusY + 30, cursorT), clickTrigger);
  } else if (scene === 'EDGE_DESK_APEX') {
    const leftW = contentW * 0.52;
    const rightW = contentW - leftW - 14;

    drawRoundedRect(ctx, padX, contentY, leftW, contentH, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.8)';
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 13px Inter, system-ui, sans-serif';
    ctx.fillText('Chronological Reality (SL-Before-T1 @ -1.2% Drag)', padX + 16, contentY + 28);

    const bars = [
      { label: 'Unfiltered 15m', pct: 46, note: 'PF 0.93', col: '#ef4444' },
      { label: 'Old Apex (-12% SL)', pct: 60, note: 'vs 80.8% Touch', col: '#f59e0b' },
      { label: 'Apex A++ (-20% SL)', pct: 78.6, note: 'PF 1.99', col: '#22c55e' },
      { label: 'Regime <10:30 + ORB', pct: 82.4, note: 'PF 2.52', col: '#38bdf8' },
    ];
    const anim = Math.min(1, chProg * 1.4 + 0.2);
    bars.forEach((b, i) => {
      const by = contentY + 54 + i * 52;
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '600 11px Inter, system-ui, sans-serif';
      ctx.fillText(b.label, padX + 16, by + 12);
      ctx.fillStyle = b.col;
      ctx.fillText(`${b.pct.toFixed(1)}% · ${b.note}`, padX + leftW - 122, by + 12);
      drawRoundedRect(ctx, padX + 16, by + 20, leftW - 32, 16, 6);
      ctx.fillStyle = 'rgba(30, 41, 59, 0.9)';
      ctx.fill();
      drawRoundedRect(ctx, padX + 16, by + 20, Math.max(12, ((leftW - 32) * (b.pct / 100)) * anim), 16, 6);
      ctx.fillStyle = b.col;
      ctx.fill();
    });

    const rx = padX + leftW + 14;
    drawRoundedRect(ctx, rx, contentY, rightW, contentH, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.8)';
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 13px Inter, system-ui, sans-serif';
    ctx.fillText('Apex A++ Zero-Lookahead Gates', rx + 16, contentY + 28);
    const gates = [
      { k: 'ORB Strike ✓', v: 'Confluence Verified', ok: true },
      { k: 'Live Slot Breadth', v: 'Regime Aligned', ok: true },
      { k: 'Same-Slot RVOL', v: '≥ 1.5× Prior Days', ok: beat >= 1 },
      { k: 'Entry VRP', v: '< +12% (Fair Priced)', ok: beat >= 1 },
      { k: 'Stop-Loss Lab', v: '-20% SL · -1.2% Cost', ok: beat >= 2 },
    ];
    gates.forEach((g, i) => {
      const gy = contentY + 48 + i * 42;
      drawRoundedRect(ctx, rx + 14, gy, rightW - 28, 34, 8);
      ctx.fillStyle = g.ok ? 'rgba(34, 197, 94, 0.14)' : 'rgba(30, 41, 59, 0.8)';
      ctx.fill();
      ctx.fillStyle = g.ok ? '#4ade80' : '#94a3b8';
      ctx.font = '700 11px Inter, system-ui, sans-serif';
      ctx.fillText(`${g.ok ? '✓' : '•'} ${g.k}`, rx + 24, gy + 21);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '600 10px Inter, system-ui, sans-serif';
      ctx.fillText(g.v, rx + rightW - 126, gy + 21);
    });
    drawSpotlightCallout(ctx, beat === 0 ? padX : rx, contentY, beat === 0 ? leftW : rightW, contentH, chapter.highlightLabel, chProg);
  } else if (scene === 'THETA_DESK_VRP') {
    const leftW = contentW * 0.54;
    const rightW = contentW - leftW - 14;

    drawRoundedRect(ctx, padX, contentY, leftW, contentH, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.8)';
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 13px Inter, system-ui, sans-serif';
    ctx.fillText('Theta Desk v2: BS History + Live Upstox Broker IV', padX + 16, contentY + 28);

    const rows = [
      { sym: 'BEL', bs: '19.7%', brk: '17.8%', pcr: '0.44', dte: '18d' },
      { sym: 'AXISBANK', bs: '15.7%', brk: '14.7%', pcr: '0.47', dte: '18d' },
      { sym: 'APOLLOHOSP', bs: '16.4%', brk: '19.0%', pcr: '0.80', dte: '18d' },
    ];
    rows.forEach((r, i) => {
      const ry = contentY + 54 + i * 68;
      drawRoundedRect(ctx, padX + 14, ry, leftW - 28, 56, 10);
      ctx.fillStyle = 'rgba(30, 41, 59, 0.82)';
      ctx.fill();
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 13px Inter, system-ui, sans-serif';
      ctx.fillText(r.sym, padX + 26, ry + 24);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 10px Inter, system-ui, sans-serif';
      ctx.fillText(`${r.dte} • PCR ${r.pcr} • BS IV ${r.bs}`, padX + 26, ry + 42);
      drawRoundedRect(ctx, padX + leftW - 118, ry + 14, 90, 26, 8);
      ctx.fillStyle = 'rgba(14, 165, 233, 0.2)';
      ctx.fill();
      ctx.fillStyle = '#38bdf8';
      ctx.font = '700 11px Inter, system-ui, sans-serif';
      ctx.fillText(`Brk ${r.brk}`, padX + leftW - 106, ry + 31);
    });

    const rx = padX + leftW + 14;
    drawRoundedRect(ctx, rx, contentY, rightW, contentH, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.8)';
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 13px Inter, system-ui, sans-serif';
    ctx.fillText('Defined-Risk Credit Spread (>7 DTE)', rx + 16, contentY + 28);
    // Payoff wing curve
    ctx.strokeStyle = '#4ade80';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(rx + 28, contentY + 185);
    ctx.lineTo(rx + 96, contentY + 185);
    ctx.lineTo(rx + 150, contentY + 100);
    ctx.lineTo(rx + rightW - 28, contentY + 100);
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.fillStyle = '#4ade80';
    ctx.font = '700 11px Inter, system-ui, sans-serif';
    ctx.fillText('Sell ATM Leg (VRP ≥ +12%)', rx + 146, contentY + 86);
    ctx.fillStyle = '#f87171';
    ctx.fillText('OTM Hedge Wing (Capped Loss)', rx + 26, contentY + 206);
    ctx.fillStyle = '#38bdf8';
    ctx.font = '600 11px Inter, system-ui, sans-serif';
    ctx.fillText('✓ Copy TG Spread Card • Avoid ≤7 DTE', rx + 26, contentY + 240);

    drawSpotlightCallout(ctx, beat === 2 ? rx : padX, contentY, beat === 2 ? rightW : leftW, contentH, chapter.highlightLabel, chProg);
  } else if (scene === 'AUTOPILOT_CONTROL') {
    // Top Pre-Flight Strip
    drawRoundedRect(ctx, padX, contentY, contentW, 44, 10);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.8)';
    ctx.stroke();

    const pills = [
      { t: 'WS: LIVE', col: '#22c55e' },
      { t: 'Opt Legs: 120', col: '#38bdf8' },
      { t: 'TG: PAIRED', col: '#22c55e' },
      { t: 'F&O Ban: OK', col: '#22c55e' },
      { t: 'Earnings: 60', col: '#a855f7' },
      { t: 'Grad: 12/30d', col: '#f59e0b' },
    ];
    pills.forEach((p, i) => {
      const px = padX + 14 + i * ((contentW - 28) / 6);
      drawRoundedRect(ctx, px, contentY + 9, (contentW - 56) / 6, 26, 6);
      ctx.fillStyle = 'rgba(30, 41, 59, 0.95)';
      ctx.fill();
      ctx.fillStyle = p.col;
      ctx.font = '700 11px Inter, system-ui, sans-serif';
      ctx.fillText(p.t, px + 8, contentY + 26);
    });

    const cardY = contentY + 58;
    const cardH = contentH - 58;
    const leftW = contentW * 0.54;
    const rightW = contentW - leftW - 14;

    drawRoundedRect(ctx, padX, cardY, leftW, cardH, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fill();
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 13px Inter, system-ui, sans-serif';
    ctx.fillText('Graduation Meter & Risk Sizing (PAPER / SEMI_AUTO)', padX + 16, cardY + 28);
    ['BULLISH Regime  •  PF 1.82  •  n=14', 'BEARISH Regime  •  PF 1.99  •  n=19', 'NEUTRAL Regime  •  Collecting...'].forEach((line, i) => {
      ctx.fillStyle = i < 2 ? '#4ade80' : '#f59e0b';
      ctx.font = '600 12px Inter, system-ui, sans-serif';
      ctx.fillText(line, padX + 20, cardY + 62 + i * 32);
    });
    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 11px Inter, system-ui, sans-serif';
    ctx.fillText('Capital: ₹5,00,000 • Risk/Trade: 1.0% (₹5,000 max)', padX + 20, cardY + 172);
    ctx.fillText('Stops: 2s intra-bar WS ticks • Spread MTM active', padX + 20, cardY + 194);

    const rx = padX + leftW + 14;
    drawRoundedRect(ctx, rx, cardY, rightW, cardH, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fill();
    ctx.fillStyle = '#38bdf8';
    ctx.font = '700 12px Inter, system-ui, sans-serif';
    ctx.fillText('Telegram • 1-Tap SEMI_AUTO Card', rx + 16, cardY + 28);
    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 13px Inter, system-ui, sans-serif';
    ctx.fillText('TCS • 15m LONG • Apex A++', rx + 16, cardY + 60);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '600 11px Inter, system-ui, sans-serif';
    ctx.fillText('SL -20% • T1 +10% / T2 +20% / T3 +30%', rx + 16, cardY + 84);
    drawRoundedRect(ctx, rx + 16, cardY + 110, 118, 34, 8);
    ctx.fillStyle = 'rgba(34, 197, 94, 0.88)';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 12px Inter, system-ui, sans-serif';
    ctx.fillText('✅ Approve', rx + 40, cardY + 131);
    drawRoundedRect(ctx, rx + 148, cardY + 110, 108, 34, 8);
    ctx.fillStyle = 'rgba(100, 116, 139, 0.85)';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText('⏭️ Skip', rx + 176, cardY + 131);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 10px Inter, system-ui, sans-serif';
    ctx.fillText('+ 15:35 IST Automated EOD Digest', rx + 16, cardY + 176);

    if (beat === 0) {
      drawSpotlightCallout(ctx, padX, contentY, contentW, 44, chapter.highlightLabel, chProg);
    } else if (beat === 1) {
      drawSpotlightCallout(ctx, padX, cardY, leftW, cardH, chapter.highlightLabel, chProg);
    } else {
      drawSpotlightCallout(ctx, rx, cardY, rightW, cardH, chapter.highlightLabel, chProg);
    }
  } else if (scene === 'WS_WAREHOUSE') {
    const leftW = contentW * 0.44;
    const rightW = contentW - leftW - 14;

    drawRoundedRect(ctx, padX, contentY, leftW, contentH, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fill();
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 13px Inter, system-ui, sans-serif';
    ctx.fillText('Live WebSocket Inputs (0 REST Calls)', padX + 16, contentY + 28);

    const sources = [
      { n: 'FYERS_WS (Priority)', d: 'Real cumulative volume delta', c: '#22c55e' },
      { n: 'UPSTOX_WS Equities', d: '500-symbol v3 LTPC feed', c: '#38bdf8' },
      { n: 'UPSTOX_WS Options', d: '120 active NSE_FO contracts', c: '#a855f7' },
    ];
    sources.forEach((s, i) => {
      const sy = contentY + 52 + i * 64;
      drawRoundedRect(ctx, padX + 14, sy, leftW - 28, 52, 8);
      ctx.fillStyle = 'rgba(30, 41, 59, 0.85)';
      ctx.fill();
      ctx.fillStyle = s.c;
      ctx.font = '700 12px Inter, system-ui, sans-serif';
      ctx.fillText(`● ${s.n}`, padX + 26, sy + 22);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 10px Inter, system-ui, sans-serif';
      ctx.fillText(s.d, padX + 26, sy + 40);
    });

    const rx = padX + leftW + 14;
    drawRoundedRect(ctx, rx, contentY, rightW, contentH, 12);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fill();
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 13px Inter, system-ui, sans-serif';
    ctx.fillText('SQLite Persistence & 90s Stall Watchdog', rx + 16, contentY + 28);

    const dbCards = [
      { t: 'ohlcv_warehouse.db', s: 'IST-aligned 15m / 1h / 1d bars', c: '#4ade80' },
      { t: 'option_contract_bars_cache', s: 'Live 15m option candles (0× 429)', c: '#c084fc' },
      { t: '/api/health Watchdog', s: 'Amber alert if tick age > 90s', c: '#fbbf24' },
    ];
    dbCards.forEach((d, i) => {
      const dy = contentY + 52 + i * 64;
      drawRoundedRect(ctx, rx + 14, dy, rightW - 28, 52, 8);
      ctx.fillStyle = 'rgba(30, 41, 59, 0.85)';
      ctx.fill();
      ctx.fillStyle = d.c;
      ctx.font = '700 12px Inter, system-ui, sans-serif';
      ctx.fillText(d.t, rx + 26, dy + 22);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '600 10px Inter, system-ui, sans-serif';
      ctx.fillText(d.s, rx + 26, dy + 40);
    });

    drawSpotlightCallout(ctx, beat === 2 ? rx : padX, contentY, beat === 2 ? rightW : leftW, contentH, chapter.highlightLabel, chProg);
  }

  ctx.restore();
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
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(true);
  const [musicEnabled, setMusicEnabled] = useState<boolean>(true);
  const [studioActive, setStudioActive] = useState<boolean>(false);
  const [audioProgress, setAudioProgress] = useState<number>(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const soundBedRef = useRef<TutorialSoundBed | null>(null);
  const completedCourseRef = useRef<string | null>(null);
  const lastSpokenChapterRef = useRef<string | null>(null);
  const clickSfxPlayedRef = useRef<string | null>(null);
  const advanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeChapterMetaRef = useRef<{ index: number; startSec: number; endSec: number; hasAudio: boolean }>({
    index: 0,
    startSec: 0,
    endSec: course.chapters[1]?.timeSec ?? course.durationSec,
    hasAudio: Boolean(course.chapters[0]?.audioUrl),
  });
  const [beatFlash, setBeatFlash] = useState(false);

  const customMedia = useMemo(() => parseCustomEmbed(customVideoUrl), [customVideoUrl]);
  const showCustomMedia = Boolean(customMedia) && !preferBuiltIn;

  // Reset timeline, audio & speech when switching course
  useEffect(() => {
    setCurrentSec(0);
    setAudioProgress(0);
    setIsPlaying(true);
    setStudioActive(false);
    completedCourseRef.current = null;
    lastSpokenChapterRef.current = null;
    clickSfxPlayedRef.current = null;
    if (advanceTimerRef.current) {
      clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, [course.id]);

  // Cleanup all audio on unmount
  useEffect(() => {
    return () => {
      if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
      audioRef.current?.pause();
      audioRef.current = null;
      soundBedRef.current?.stop();
      soundBedRef.current = null;
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  // Ambient auto-ducked synth bed
  useEffect(() => {
    if (showCustomMedia || !isPlaying || !musicEnabled) {
      soundBedRef.current?.stop();
      soundBedRef.current = null;
      return;
    }
    if (!soundBedRef.current) {
      soundBedRef.current = new TutorialSoundBed();
      soundBedRef.current.start();
    }
    soundBedRef.current.setDucked(voiceEnabled && (studioActive || isPlaying));
  }, [isPlaying, musicEnabled, showCustomMedia, studioActive, voiceEnabled]);

  // Active chapter & beat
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
    activeChapterMetaRef.current = {
      index: idx,
      startSec: ch.timeSec,
      endSec: nextTime,
      hasAudio: Boolean(ch.audioUrl),
    };
    return { activeChapter: ch, activeIndex: idx, chapterProgress: chProg };
  }, [course.chapters, course.durationSec, currentSec]);

  // Playback timer: when studio MP3 voiceover is active, audio.onended is the ONLY authority
  // that advances across ANY chapter boundary (ch0 -> ch1 -> ch2 -> complete).
  useEffect(() => {
    if (showCustomMedia || !isPlaying) return;
    let lastTs = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dt = (now - lastTs) / 1000;
      lastTs = now;
      const meta = activeChapterMetaRef.current;
      const audio = audioRef.current;
      const lockToAudio = voiceEnabled && meta.hasAudio && audio !== null && !audio.ended && !audio.error;

      setCurrentSec((prev) => {
        if (lockToAudio && audio && audio.duration > 0 && Number.isFinite(audio.duration)) {
          const span = Math.max(0.5, meta.endSec - meta.startSec - 0.08);
          const frac = Math.min(1, Math.max(0, audio.currentTime / audio.duration));
          return meta.startSec + frac * span;
        }

        const next = prev + dt * speed;
        // Hold just before chapter boundary while MP3 is still loading or finishing final words
        if (lockToAudio && next >= meta.endSec - 0.08) {
          return Math.max(prev, meta.endSec - 0.08);
        }

        if (next >= course.durationSec) {
          setIsPlaying(false);
          if (completedCourseRef.current !== course.id) {
            completedCourseRef.current = course.id;
            playTutorialSfx('complete');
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
  }, [course.id, course.durationSec, isPlaying, speed, showCustomMedia, voiceEnabled, onPlaybackComplete]);

  // Keep HTMLAudio playback rate locked to speed button
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = speed;
      try {
        (audioRef.current as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
      } catch {
        // ignore
      }
    }
  }, [speed]);

  // ElevenLabs Studio MP3 Voiceover (with smart natural browser-voice fallback) + Whoosh Transition
  useEffect(() => {
    if (showCustomMedia) return;
    if (!voiceEnabled || !isPlaying) {
      audioRef.current?.pause();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      return;
    }

    const chapterKey = `${course.id}::${activeIndex}`;
    if (lastSpokenChapterRef.current !== chapterKey) {
      lastSpokenChapterRef.current = chapterKey;
      setAudioProgress(0);
      setBeatFlash(true);
      setTimeout(() => setBeatFlash(false), 320);
      playTutorialSfx('whoosh');

      if (advanceTimerRef.current) {
        clearTimeout(advanceTimerRef.current);
        advanceTimerRef.current = null;
      }
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }

      const fallbackSpeak = () => {
        setStudioActive(false);
        if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
        const text = activeChapter.narration ?? activeChapter.caption;
        const utter = new SpeechSynthesisUtterance(text);
        const bestVoice = pickBestNaturalVoice(window.speechSynthesis.getVoices());
        if (bestVoice) utter.voice = bestVoice;
        utter.rate = Math.min(1.5, 1.06 * speed);
        utter.pitch = 1.03;
        window.speechSynthesis.speak(utter);
      };

      if (activeChapter.audioUrl) {
        const audio = new Audio(activeChapter.audioUrl);
        audio.playbackRate = speed;
        try {
          (audio as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
        } catch {
          // ignore
        }
        audio.ontimeupdate = () => {
          if (audio.duration > 0) setAudioProgress(audio.currentTime / audio.duration);
        };
        audio.onerror = () => {
          audioRef.current = null;
          fallbackSpeak();
        };
        audio.onended = () => {
          setAudioProgress(1);
          const nextCh = course.chapters[activeIndex + 1];
          advanceTimerRef.current = setTimeout(() => {
            if (nextCh) {
              audioRef.current = null;
              setCurrentSec(nextCh.timeSec + 0.01);
            } else {
              audioRef.current = null;
              setIsPlaying(false);
              if (completedCourseRef.current !== course.id) {
                completedCourseRef.current = course.id;
                playTutorialSfx('complete');
                onPlaybackComplete?.(course.id);
              }
              setCurrentSec(course.durationSec);
            }
          }, 420);
        };
        audioRef.current = audio;
        audio
          .play()
          .then(() => {
            setStudioActive(true);
            soundBedRef.current?.setDucked(true);
          })
          .catch(() => {
            fallbackSpeak();
          });
      } else {
        fallbackSpeak();
      }
    } else if (audioRef.current && audioRef.current.paused && !audioRef.current.ended) {
      audioRef.current.play().catch(() => {});
    }
  }, [activeChapter, activeIndex, course.chapters, course.durationSec, course.id, isPlaying, onPlaybackComplete, showCustomMedia, speed, voiceEnabled]);

  // Subtle reveal tick when virtual cursor clicks
  useEffect(() => {
    if (showCustomMedia || !voiceEnabled || !isPlaying) return;
    if (chapterProgress >= 0.48 && chapterProgress <= 0.56) {
      const key = `${course.id}::${activeIndex}`;
      if (clickSfxPlayedRef.current !== key) {
        clickSfxPlayedRef.current = key;
        playTutorialSfx('tick');
      }
    }
  }, [activeIndex, chapterProgress, course.id, isPlaying, showCustomMedia, voiceEnabled]);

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

    if (currentSec < 1.6) {
      drawIntroBumper(ctx, cssW, cssH, course, currentSec / 1.6);
    } else {
      const totalProgress = course.durationSec > 0 ? currentSec / course.durationSec : 0;
      const beat = activeChapter.beatIndex ?? (Math.min(2, activeIndex) as 0 | 1 | 2);
      drawExplainerFrame(
        ctx,
        cssW,
        cssH,
        activeChapter.scene,
        beat,
        totalProgress,
        chapterProgress,
        activeChapter,
        course,
        currentSec
      );
    }

    ctx.restore();
  }, [activeChapter, activeIndex, chapterProgress, course, currentSec, showCustomMedia]);

  const resetAudioAndTimers = () => {
    if (advanceTimerRef.current) {
      clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    lastSpokenChapterRef.current = null;
    clickSfxPlayedRef.current = null;
    setAudioProgress(0);
  };

  const handleTogglePlay = () => {
    if (currentSec >= course.durationSec) {
      resetAudioAndTimers();
      setCurrentSec(0);
      setIsPlaying(true);
      return;
    }
    setIsPlaying((p) => !p);
  };

  const handleRestart = () => {
    resetAudioAndTimers();
    setCurrentSec(0);
    setIsPlaying(true);
  };

  const handleSeek = (sec: number) => {
    resetAudioAndTimers();
    setCurrentSec(Math.min(course.durationSec, Math.max(0, sec)));
  };

  return (
    <div
      className={`rounded-2xl border border-[var(--border-primary)] bg-[var(--bg-surface)] overflow-hidden shadow-xl ${
        isExpanded ? 'fixed inset-4 z-50 flex flex-col' : ''
      }`}
    >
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
            {preferBuiltIn ? 'Switch to Custom Video' : 'Switch to Built-in Explainer'}
          </button>
        </div>
      )}

      {/* Video Stage */}
      <div className={`relative bg-[#070b14] ${isExpanded ? 'flex-1 min-h-0' : 'aspect-[2/1]'}`}>
        {showCustomMedia && customMedia ? (
          customMedia.kind === 'video' ? (
            <video src={customMedia.src} controls className="w-full h-full object-contain bg-black" />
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
              className={`w-full h-full object-contain cursor-pointer block transition-transform duration-300 ${
                beatFlash ? 'scale-[1.018] brightness-110' : 'scale-100 brightness-100'
              }`}
            />

            {/* Broadcast Kinetic Lower-Third Subtitle Overlay */}
            <div className="pointer-events-none absolute inset-x-4 bottom-3 flex items-end justify-between gap-4">
              <div className="max-w-3xl rounded-xl bg-slate-950/92 backdrop-blur-md border border-sky-400/35 px-4 py-2.5 shadow-2xl">
                <div className="flex items-center gap-2 text-[11px] font-semibold text-sky-400 uppercase tracking-wider mb-1">
                  <Sparkles className="w-3 h-3" />
                  <span>
                    Beat {activeIndex + 1}/{course.chapters.length}: {activeChapter.title}
                  </span>
                  {studioActive && voiceEnabled && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-[9px] font-mono">
                      STUDIO · CHRIS
                    </span>
                  )}
                  {isPlaying && voiceEnabled && (
                    <span className="inline-flex items-end gap-[2px] h-3 ml-1" aria-hidden="true">
                      {[0, 1, 2, 3].map((bar) => (
                        <span
                          key={bar}
                          className="w-[2.5px] rounded-full bg-sky-400 animate-pulse"
                          style={{
                            height: `${5 + ((Math.sin(currentSec * 12 + bar * 1.9) + 1) / 2) * 7}px`,
                          }}
                        />
                      ))}
                    </span>
                  )}
                </div>
                <p className="text-xs sm:text-[13.5px] leading-snug font-medium">
                  {(() => {
                    const spoken = activeChapter.narration || activeChapter.caption;
                    const words = spoken.split(/\s+/).filter(Boolean);
                    const p = studioActive ? audioProgress : chapterProgress;
                    const activeWordIdx = Math.min(words.length - 1, Math.floor(p * words.length));
                    const emp = (activeChapter.emphasisWords || []).map((w) => w.toLowerCase());
                    return words.map((word, wi) => {
                      const clean = word.toLowerCase().replace(/[^a-z0-9+%-]/g, '');
                      const isActive = wi === activeWordIdx && isPlaying;
                      const isPast = wi < activeWordIdx;
                      const isKey = emp.some((e) => e.split(/\s+/).includes(clean));
                      return (
                        <span
                          key={`${wi}_${word}`}
                          className={`inline-block mr-1 transition-colors duration-150 ${
                            isActive
                              ? 'text-sky-300 font-bold underline decoration-sky-400/70 underline-offset-2'
                              : isKey && isPast
                              ? 'text-emerald-300 font-semibold'
                              : isPast
                              ? 'text-slate-100'
                              : 'text-slate-400'
                          }`}
                        >
                          {word}
                        </span>
                      );
                    });
                  })()}
                </p>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Controls */}
      {!showCustomMedia && (
        <div className="px-4 py-3 bg-[var(--bg-elevated)] border-t border-[var(--border-primary)] space-y-2.5">
          {/* Scrubber with chapter tick markers */}
          <div className="relative flex items-center py-1">
            <input
              type="range"
              min={0}
              max={course.durationSec}
              step={0.1}
              value={currentSec}
              onChange={(e) => handleSeek(Number(e.target.value))}
              aria-label="Tutorial timeline"
              className="w-full accent-sky-400 cursor-pointer h-1.5 relative z-10"
            />
            {course.chapters.map((ch) => {
              const leftPct = (ch.timeSec / Math.max(1, course.durationSec)) * 100;
              return (
                <span
                  key={ch.title}
                  style={{ left: `${leftPct}%` }}
                  title={`${formatTime(ch.timeSec)} — ${ch.title}`}
                  className="pointer-events-none absolute top-1/2 -translate-y-1/2 w-1 h-3 bg-sky-300/70 rounded-full z-0"
                />
              );
            })}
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

              <button
                type="button"
                onClick={() => setVoiceEnabled((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                  voiceEnabled
                    ? 'border-sky-400/50 bg-sky-500/15 text-sky-300'
                    : 'border-[var(--border-primary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
                title={voiceEnabled ? 'Mute voiceover & SFX' : 'Enable voiceover & SFX'}
              >
                {voiceEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                {voiceEnabled ? 'Voice On' : 'Muted'}
              </button>

              <button
                type="button"
                onClick={() => setMusicEnabled((m) => !m)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                  musicEnabled
                    ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-300'
                    : 'border-[var(--border-primary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
                title={musicEnabled ? 'Mute ambient synth bed' : 'Enable ambient synth bed'}
              >
                <Music2 className="w-3.5 h-3.5" />
                {musicEnabled ? 'Music On' : 'Music Off'}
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
