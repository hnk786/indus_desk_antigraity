import type { ReelScriptPackage, ReelSlideCue } from '../types/market';

export const REEL_CANVAS_WIDTH = 1080;
export const REEL_CANVAS_HEIGHT = 1920;

export interface KenBurnsTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
}

/**
 * Computes smooth eased Ken Burns zoom & pan transform parameters for a slide
 * at normalized progress `t` in [0, 1].
 */
export function computeKenBurnsTransform(
  motion: ReelSlideCue['kenBurnsMotion'],
  tRaw: number
): KenBurnsTransform {
  const t = Math.max(0, Math.min(1, tRaw));
  // Smooth cubic ease-in-out
  const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

  switch (motion) {
    case 'zoom-in':
      return {
        scale: 1.0 + 0.08 * eased,
        offsetX: 0,
        offsetY: -8 * eased,
      };
    case 'zoom-out':
      return {
        scale: 1.08 - 0.08 * eased,
        offsetX: 0,
        offsetY: 8 * (1 - eased),
      };
    case 'pan-right':
      return {
        scale: 1.06,
        offsetX: -18 + 36 * eased,
        offsetY: 0,
      };
    case 'pan-left':
      return {
        scale: 1.06,
        offsetX: 18 - 36 * eased,
        offsetY: 0,
      };
    default:
      return { scale: 1.0, offsetX: 0, offsetY: 0 };
  }
}

export interface ActiveCaptionWindow {
  words: string[];
  activeWordInWindow: number;
  globalWordIndex: number;
}

/**
 * Slices a slide's spoken narration into readable 6-word dynamic caption chunks
 * and highlights the exact word currently being spoken at normalized progress `t`.
 */
export function getActiveCaptionWindow(
  narration: string,
  progressT: number,
  windowSize = 6
): ActiveCaptionWindow {
  const allWords = (narration || '').trim().split(/\s+/).filter(Boolean);
  if (allWords.length === 0) {
    return { words: [], activeWordInWindow: -1, globalWordIndex: -1 };
  }
  const t = Math.max(0, Math.min(0.9999, progressT));
  const globalWordIndex = Math.min(allWords.length - 1, Math.floor(t * allWords.length));
  const chunkIndex = Math.floor(globalWordIndex / windowSize);
  const start = chunkIndex * windowSize;
  const words = allWords.slice(start, start + windowSize);
  return {
    words,
    activeWordInWindow: globalWordIndex - start,
    globalWordIndex,
  };
}

export function formatSecondsClock(sec: number): string {
  const safe = Math.max(0, Math.round(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function pickSupportedVideoMimeType(): { mimeType: string; ext: 'mp4' | 'webm' } {
  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: 'video/webm', ext: 'webm' };
  }
  const candidates: Array<{ mimeType: string; ext: 'mp4' | 'webm' }> = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
    { mimeType: 'video/mp4', ext: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9,opus', ext: 'webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', ext: 'webm' },
    { mimeType: 'video/webm', ext: 'webm' },
  ];
  for (const c of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(c.mimeType)) {
        return c;
      }
    } catch {
      // try next
    }
  }
  return { mimeType: 'video/webm', ext: 'webm' };
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

export interface RenderReelFrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  script: ReelScriptPackage;
  slideImage: HTMLImageElement | null;
  cueIndex: number;
  cueProgress: number; // 0..1 within current slide
  overallProgress: number; // 0..1 across entire video
  elapsedSec: number;
}

/**
 * Composites one 9:16 vertical broadcast frame (1080×1920 native, or scaled for preview)
 * with obsidian terminal styling, Ken Burns slide animation, burned-in dynamic word-level
 * captions, progress bar, and brand watermark (strictly zero "Swipe" prompts on UT).
 */
export function renderReelFrameOnCanvas(input: RenderReelFrameInput): void {
  const {
    ctx,
    width,
    height,
    script,
    slideImage,
    cueIndex,
    cueProgress,
    overallProgress,
    elapsedSec,
  } = input;

  const s = width / REEL_CANVAS_WIDTH;
  const cue = script.cues[cueIndex] ?? script.cues[0];
  if (!cue) return;

  const isUt = script.suppressSwipePrompt || script.badge.toUpperCase() === 'UT';
  const accentHex = isUt ? '#38BDF8' : '#10B981';

  // 1. Obsidian Terminal Background (#070B14 -> #0B1324 radial depth)
  ctx.save();
  ctx.fillStyle = '#070B14';
  ctx.fillRect(0, 0, width, height);

  const glow = ctx.createRadialGradient(
    width * 0.5,
    height * 0.32,
    40 * s,
    width * 0.5,
    height * 0.38,
    width * 0.85
  );
  glow.addColorStop(0, isUt ? 'rgba(56, 189, 248, 0.14)' : 'rgba(16, 185, 129, 0.13)');
  glow.addColorStop(1, 'rgba(7, 11, 20, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // Subtle institutional grid lines
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.35)';
  ctx.lineWidth = Math.max(1, 1 * s);
  const step = 90 * s;
  for (let gx = step; gx < width; gx += step) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, height);
    ctx.stroke();
  }
  for (let gy = step; gy < height; gy += step) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(width, gy);
    ctx.stroke();
  }

  // 2. Top Brand Watermark Bar (No "Swipe" prompts ever on UT)
  const topY = 56 * s;
  const padX = 56 * s;
  drawRoundedRectPath(ctx, padX, topY, width - padX * 2, 108 * s, 18 * s);
  ctx.fillStyle = 'rgba(13, 19, 32, 0.92)';
  ctx.fill();
  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 2 * s;
  ctx.stroke();

  // Series badge box
  drawRoundedRectPath(ctx, padX + 20 * s, topY + 22 * s, 94 * s, 64 * s, 12 * s);
  ctx.fillStyle = isUt ? 'rgba(56, 189, 248, 0.16)' : 'rgba(16, 185, 129, 0.16)';
  ctx.fill();
  ctx.strokeStyle = accentHex;
  ctx.lineWidth = 2 * s;
  ctx.stroke();

  ctx.fillStyle = accentHex;
  ctx.font = `700 ${32 * s}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(script.badge.toUpperCase().slice(0, 4), padX + 67 * s, topY + 55 * s);

  // Brand watermark title
  ctx.textAlign = 'left';
  ctx.fillStyle = '#F8FAFC';
  ctx.font = `700 ${32 * s}px system-ui, -apple-system, sans-serif`;
  ctx.fillText(script.brandWatermark, padX + 136 * s, topY + 42 * s);

  ctx.fillStyle = '#94A3B8';
  ctx.font = `500 ${22 * s}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  const subLabel = isUt
    ? `MASTERCLASS · SLIDE ${cueIndex + 1}/${script.cues.length}`
    : `${script.dayOfWeek.toUpperCase()} DESK BRIEF · SLIDE ${cueIndex + 1}/${script.cues.length}`;
  ctx.fillText(subLabel, padX + 136 * s, topY + 78 * s);

  // Clock readout on top right
  ctx.textAlign = 'right';
  ctx.fillStyle = '#CBD5E1';
  ctx.font = `600 ${24 * s}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.fillText(
    `${formatSecondsClock(elapsedSec)} / ${formatSecondsClock(script.totalDurationSec)}`,
    width - padX - 24 * s,
    topY + 56 * s
  );

  // 3. Central 4:5 Filled Carousel Slide Frame with Ken Burns Motion
  const cardW = width - padX * 2;
  const cardH = Math.round(cardW * 1.18);
  const cardX = padX;
  const cardY = 204 * s;

  // Outer glow border
  drawRoundedRectPath(ctx, cardX - 3 * s, cardY - 3 * s, cardW + 6 * s, cardH + 6 * s, 26 * s);
  ctx.fillStyle = '#0D1320';
  ctx.fill();
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 3 * s;
  ctx.stroke();

  ctx.save();
  drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, 22 * s);
  ctx.clip();

  ctx.fillStyle = '#0B1220';
  ctx.fillRect(cardX, cardY, cardW, cardH);

  if (slideImage && slideImage.naturalWidth > 0) {
    const kb = computeKenBurnsTransform(cue.kenBurnsMotion, cueProgress);
    const imgAspect = slideImage.naturalWidth / slideImage.naturalHeight;
    const boxAspect = cardW / cardH;
    let drawW = cardW;
    let drawH = cardH;
    if (imgAspect > boxAspect) {
      drawW = cardW;
      drawH = cardW / imgAspect;
    } else {
      drawH = cardH;
      drawW = cardH * imgAspect;
    }
    const centerX = cardX + cardW / 2 + kb.offsetX * s;
    const centerY = cardY + cardH / 2 + kb.offsetY * s;
    const scaledW = drawW * kb.scale;
    const scaledH = drawH * kb.scale;

    ctx.drawImage(
      slideImage,
      centerX - scaledW / 2,
      centerY - scaledH / 2,
      scaledW,
      scaledH
    );
  } else {
    // Fallback crisp obsidian slide card while image loads
    ctx.fillStyle = '#0D1320';
    ctx.fillRect(cardX, cardY, cardW, cardH);
    ctx.fillStyle = accentHex;
    ctx.font = `700 ${34 * s}px ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.fillText(cue.slideTitle.toUpperCase(), cardX + cardW / 2, cardY + cardH * 0.44);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = `600 ${42 * s}px system-ui, sans-serif`;
    ctx.fillText(cue.captionHeadline.slice(0, 40), cardX + cardW / 2, cardY + cardH * 0.52);
  }

  // Smooth fade-in edge transition on slide change (first 0.35s)
  if (cueProgress < 0.08) {
    const alpha = Math.max(0, 1 - cueProgress / 0.08) * 0.35;
    ctx.fillStyle = `rgba(7, 11, 20, ${alpha.toFixed(3)})`;
    ctx.fillRect(cardX, cardY, cardW, cardH);
  }
  ctx.restore();

  // 4. Key Metric Callout Pill (above captions)
  const captionBoxY = cardY + cardH + 38 * s;
  if (cue.keyMetricCallout) {
    const label = cue.keyMetricCallout.toUpperCase();
    ctx.font = `700 ${24 * s}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    const tw = Math.min(cardW - 40 * s, ctx.measureText(label).width + 44 * s);
    const pillX = (width - tw) / 2;
    drawRoundedRectPath(ctx, pillX, captionBoxY - 12 * s, tw, 50 * s, 10 * s);
    ctx.fillStyle = isUt ? 'rgba(56, 189, 248, 0.16)' : 'rgba(16, 185, 129, 0.16)';
    ctx.fill();
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 2 * s;
    ctx.stroke();

    ctx.fillStyle = accentHex;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, width / 2, captionBoxY + 13 * s, tw - 24 * s);
  }

  // 5. Dynamic Burned-In Word-Level Captions Card
  const capY = captionBoxY + (cue.keyMetricCallout ? 58 * s : 6 * s);
  const capH = 264 * s;
  drawRoundedRectPath(ctx, padX, capY, cardW, capH, 20 * s);
  ctx.fillStyle = 'rgba(13, 19, 32, 0.96)';
  ctx.fill();
  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 2 * s;
  ctx.stroke();

  // Slide micro-title inside caption box
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#94A3B8';
  ctx.font = `600 ${22 * s}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.fillText(cue.slideTitle.toUpperCase().slice(0, 48), width / 2, capY + 38 * s);

  // Word-by-word highlighted caption lines (2 balanced lines of up to 3 words each)
  const capWin = getActiveCaptionWindow(cue.narration, cueProgress, 6);
  const line1 = capWin.words.slice(0, 3);
  const line2 = capWin.words.slice(3, 6);

  const renderHighlightedWordLine = (
    words: string[],
    startOffset: number,
    centerY: number
  ) => {
    if (words.length === 0) return;
    ctx.font = `800 ${46 * s}px system-ui, -apple-system, sans-serif`;
    const spaceW = 18 * s;
    const widths = words.map((w) => ctx.measureText(w).width);
    const totalW =
      widths.reduce((a, b) => a + b, 0) + Math.max(0, words.length - 1) * spaceW;
    let curX = (width - totalW) / 2;

    words.forEach((word, i) => {
      const isCurrent = startOffset + i === capWin.activeWordInWindow;
      const wWidth = widths[i];
      if (isCurrent) {
        drawRoundedRectPath(
          ctx,
          curX - 12 * s,
          centerY - 34 * s,
          wWidth + 24 * s,
          68 * s,
          12 * s
        );
        ctx.fillStyle = accentHex;
        ctx.fill();
        ctx.fillStyle = '#070B14';
      } else {
        ctx.fillStyle = '#F8FAFC';
      }
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(word, curX, centerY);
      curX += wWidth + spaceW;
    });
  };

  renderHighlightedWordLine(line1, 0, capY + 114 * s);
  renderHighlightedWordLine(line2, 3, capY + 194 * s);

  // 6. Bottom Progress Bar & Educational Footer Watermark
  const barY = height - 110 * s;
  const barH = 14 * s;
  drawRoundedRectPath(ctx, padX, barY, cardW, barH, 7 * s);
  ctx.fillStyle = '#1E293B';
  ctx.fill();

  const fillW = Math.max(12 * s, cardW * Math.max(0, Math.min(1, overallProgress)));
  drawRoundedRectPath(ctx, padX, barY, fillW, barH, 7 * s);
  ctx.fillStyle = accentHex;
  ctx.fill();

  // Slide tick markers along progress bar
  let accSec = 0;
  for (let i = 0; i < script.cues.length - 1; i++) {
    accSec += script.cues[i].durationSec;
    const tx = padX + (accSec / Math.max(1, script.totalDurationSec)) * cardW;
    ctx.fillStyle = '#070B14';
    ctx.fillRect(tx - 2 * s, barY, 4 * s, barH);
  }

  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748B';
  ctx.font = `600 ${22 * s}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.fillText(
    isUt ? 'UNLEARNING TECHNICALS · EDUCATIONAL SERIES' : 'INDUS EQUITY DESK · EDUCATIONAL RESEARCH',
    padX,
    height - 54 * s
  );

  ctx.textAlign = 'right';
  ctx.fillStyle = '#94A3B8';
  ctx.fillText(
    `${Math.round(overallProgress * 100)}%`,
    width - padX,
    height - 54 * s
  );
  ctx.restore();
}

export async function loadHtmlImage(src: string): Promise<HTMLImageElement | null> {
  if (!src) return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Renders the full 1080×1920 vertical video directly on an offscreen HTML5 canvas,
 * muxes the synthesized Gemini TTS WAV narration track via Web Audio MediaStreamDestination
 * (when available), and encodes a downloadable `.mp4` or `.webm` video file.
 */
export async function exportVerticalReelVideo(options: {
  script: ReelScriptPackage;
  slideImageUrls: string[];
  wavAudioBase64?: string;
  fps?: number;
  width?: number;
  height?: number;
  onProgress?: (pct: number) => void;
}): Promise<{ blob: Blob; mimeType: string; ext: 'mp4' | 'webm' }> {
  const {
    script,
    slideImageUrls,
    wavAudioBase64,
    fps = 30,
    width = REEL_CANVAS_WIDTH,
    height = REEL_CANVAS_HEIGHT,
    onProgress,
  } = options;

  const images = await Promise.all(slideImageUrls.map((u) => loadHtmlImage(u)));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to initialize 2D canvas context for vertical video export.');
  }

  const videoStream = canvas.captureStream(fps);
  const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];

  let audioCtx: AudioContext | null = null;
  let audioSource: AudioBufferSourceNode | null = null;
  let effectiveTotalSec = Math.max(4, script.totalDurationSec);

  if (wavAudioBase64) {
    try {
      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtx = new AudioCtxCtor();
      const raw = base64ToUint8Array(wavAudioBase64);
      const audioBuf = new ArrayBuffer(raw.byteLength);
      new Uint8Array(audioBuf).set(raw);
      const decoded = await audioCtx.decodeAudioData(audioBuf);
      if (decoded.duration > 3) {
        effectiveTotalSec = decoded.duration;
      }
      const dest = audioCtx.createMediaStreamDestination();
      audioSource = audioCtx.createBufferSource();
      audioSource.buffer = decoded;
      audioSource.connect(dest);
      for (const at of dest.stream.getAudioTracks()) {
        tracks.push(at);
      }
    } catch {
      // Proceed with silent video export if browser blocks AudioContext decoding
      if (audioCtx) {
        await audioCtx.close().catch(() => {});
        audioCtx = null;
      }
    }
  }

  const combinedStream = new MediaStream(tracks);
  const format = pickSupportedVideoMimeType();
  const recorder = new MediaRecorder(combinedStream, {
    mimeType: format.mimeType,
    videoBitsPerSecond: 4_500_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  // Scale slide cue durations proportionally to match exact audio duration
  const scriptDurSum = Math.max(
    1,
    script.cues.reduce((a, c) => a + c.durationSec, 0)
  );
  const scaledCues = script.cues.map((c) => ({
    ...c,
    scaledSec: (c.durationSec / scriptDurSum) * effectiveTotalSec,
  }));

  return new Promise((resolve, reject) => {
    recorder.onerror = () => {
      reject(new Error('Browser MediaRecorder failed while encoding 9:16 video.'));
    };

    recorder.onstop = () => {
      if (audioCtx) {
        void audioCtx.close().catch(() => {});
      }
      onProgress?.(100);
      resolve({
        blob: new Blob(chunks, { type: format.mimeType }),
        mimeType: format.mimeType,
        ext: format.ext,
      });
    };

    recorder.start(250);
    if (audioSource && audioCtx) {
      if (audioCtx.state === 'suspended') {
        void audioCtx.resume();
      }
      audioSource.start(0);
    }

    const startTime = performance.now();
    const totalMs = effectiveTotalSec * 1000;

    const stepFrame = () => {
      const elapsedMs = performance.now() - startTime;
      const elapsedSec = Math.min(effectiveTotalSec, elapsedMs / 1000);
      const overallProgress = Math.min(1, elapsedMs / Math.max(1, totalMs));

      // Determine active slide index and intra-slide progress
      let acc = 0;
      let activeIdx = scaledCues.length - 1;
      let cueProgress = 1;
      for (let i = 0; i < scaledCues.length; i++) {
        const dur = scaledCues[i].scaledSec;
        if (elapsedSec <= acc + dur || i === scaledCues.length - 1) {
          activeIdx = i;
          cueProgress = Math.max(0, Math.min(1, (elapsedSec - acc) / Math.max(0.1, dur)));
          break;
        }
        acc += dur;
      }

      renderReelFrameOnCanvas({
        ctx,
        width,
        height,
        script,
        slideImage: images[activeIdx] ?? images[0] ?? null,
        cueIndex: activeIdx,
        cueProgress,
        overallProgress,
        elapsedSec,
      });

      onProgress?.(Math.min(99, Math.round(overallProgress * 100)));

      if (elapsedMs < totalMs) {
        requestAnimationFrame(stepFrame);
      } else {
        try {
          audioSource?.stop();
        } catch {
          // already stopped
        }
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      }
    };

    requestAnimationFrame(stepFrame);
  });
}
