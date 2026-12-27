import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { ensureStudioMediaDir, getStudioMediaPath } from './voiceStudioTtsService.ts';
import {
  buildAssCaptions,
  extractHeroStat,
  REEL_THEME_CONFIG,
  type ReelVisualTheme,
} from './reelVoiceRouter.ts';

const execFileAsync = promisify(execFile);

export interface FfmpegStatus {
  available: boolean;
  ffmpegPath: string | null;
  ffprobePath: string | null;
  version: string | null;
}

let cachedFfmpegPath: string | null | undefined;

export function resolveExecutablePath(exeName: 'ffmpeg' | 'ffprobe'): string | null {
  const envKey = exeName === 'ffmpeg' ? 'FFMPEG_PATH' : 'FFPROBE_PATH';
  const fromEnv = (process.env[envKey] || '').trim();
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;

  const wingetLink = path.join(
    process.env.LOCALAPPDATA || '',
    'Microsoft',
    'WinGet',
    'Links',
    `${exeName}.exe`
  );
  if (process.env.LOCALAPPDATA && fs.existsSync(wingetLink)) return wingetLink;

  const chocoPath = path.join('C:\\ProgramData\\chocolatey\\bin', `${exeName}.exe`);
  if (fs.existsSync(chocoPath)) return chocoPath;

  const manualPath = path.join('C:\\ffmpeg\\bin', `${exeName}.exe`);
  if (fs.existsSync(manualPath)) return manualPath;

  return exeName;
}

export async function getFfmpegStatus(): Promise<FfmpegStatus> {
  const ffmpegPath = cachedFfmpegPath !== undefined ? cachedFfmpegPath : resolveExecutablePath('ffmpeg');
  const ffprobePath = resolveExecutablePath('ffprobe');
  if (!ffmpegPath) {
    return { available: false, ffmpegPath: null, ffprobePath: null, version: null };
  }
  try {
    const { stdout } = await execFileAsync(ffmpegPath, ['-version'], { timeout: 5000 });
    const firstLine = (stdout || '').split(/\r?\n/)[0]?.trim() || 'ffmpeg';
    cachedFfmpegPath = ffmpegPath;
    return {
      available: true,
      ffmpegPath,
      ffprobePath,
      version: firstLine.slice(0, 80),
    };
  } catch {
    cachedFfmpegPath = null;
    return { available: false, ffmpegPath: null, ffprobePath: null, version: null };
  }
}

export async function probeAudioDurationSec(audioPath: string): Promise<number> {
  const ffprobe = resolveExecutablePath('ffprobe');
  if (!ffprobe) return 15;
  try {
    const { stdout } = await execFileAsync(
      ffprobe,
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', audioPath],
      { timeout: 8000 }
    );
    const val = Number((stdout || '').trim());
    if (Number.isFinite(val) && val > 0.5 && val < 600) {
      return Number(val.toFixed(2));
    }
  } catch {
    // fallback below
  }
  return 15;
}

export function wrapCaptionText(raw: string, maxCharsPerLine = 26, maxLines = 5): string {
  const words = String(raw || '').replace(/[^\x20-\x7E\u20B9]/g, ' ').replace(/\s+/g, ' ').trim().split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!word) continue;
    const next = current ? `${current} ${word}` : word;
    if (next.length <= maxCharsPerLine) {
      current = next;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines.join('\n');
}

function escapeFilterFilePath(filePath: string): string {
  // FFmpeg filtergraph escaping for Windows paths: forward slashes + escaped colon
  return filePath.replace(/\\/g, '/').replace(/:/g, '\\:');
}

function pickWindowsFontPath(): string | null {
  const candidates = [
    'C:\\Windows\\Fonts\\segoeuib.ttf',
    'C:\\Windows\\Fonts\\arialbd.ttf',
    'C:\\Windows\\Fonts\\calibrib.ttf',
    'C:\\Windows\\Fonts\\segoeui.ttf',
    'C:\\Windows\\Fonts\\arial.ttf',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function resolveBgImagePath(bgImage: 'hero-desk.jpg' | 'lifestyle-calm.jpg'): string | null {
  const candidate = path.resolve(process.cwd(), 'public', 'landing', bgImage);
  if (fs.existsSync(candidate)) return candidate;
  const fallback = path.resolve(process.cwd(), 'public', 'landing', 'hero-desk.jpg');
  if (fs.existsSync(fallback)) return fallback;
  return null;
}

export interface RenderReelResult {
  ok: boolean;
  filename?: string;
  filePath?: string;
  durationSec?: number;
  sizeBytes?: number;
  theme?: ReelVisualTheme;
  musicEnabled?: boolean;
  error?: string;
}

/**
 * Renders an engaging native 1080x1920 H.264 + AAC .mp4 vertical Reel:
 * - Ken Burns animated real editorial background photo (public/landing/*.jpg)
 * - Theme-matched scrim & translucent glass card (Editorial Warm / Newsroom Dark / Signal Terminal / Slate Institutional)
 * - Instagram-Stories segmented top progress bar
 * - Auto-extracted oversized hero stat callout per slide
 * - Creator-style 2-4 word pop captions (.ass via libass)
 * - Optional subtle ambient bed ducked softly under the voiceover
 */
export async function renderVerticalReelMp4(params: {
  id: string;
  audioPath: string;
  slides: string[];
  brandName: string;
  topic: string;
  script?: string;
  theme?: ReelVisualTheme;
  musicEnabled?: boolean;
  disclaimer?: string;
}): Promise<RenderReelResult> {
  const status = await getFfmpegStatus();
  if (!status.available || !status.ffmpegPath) {
    return { ok: false, error: 'ffmpeg is not available on this server.' };
  }
  if (!fs.existsSync(params.audioPath)) {
    return { ok: false, error: `Audio file missing: ${params.audioPath}` };
  }

  const theme: ReelVisualTheme = params.theme && REEL_THEME_CONFIG[params.theme]
    ? params.theme
    : 'EDITORIAL_WARM';
  const th = REEL_THEME_CONFIG[theme];
  const musicEnabled = params.musicEnabled !== false;

  ensureStudioMediaDir();
  const safeId = params.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || `reel_${Date.now()}`;
  const outFilename = `${safeId}.mp4`;
  const outPath = getStudioMediaPath(outFilename);
  if (!outPath) return { ok: false, error: 'Invalid output filename.' };

  const durationSec = await probeAudioDurationSec(params.audioPath);
  const rawSlides = (params.slides?.length ? params.slides : [params.topic]).slice(0, 6);
  const slideDur = durationSec / rawSlides.length;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 've-reel-'));
  const fontFile = pickWindowsFontPath();
  const fontOpt = fontFile ? `fontfile='${escapeFilterFilePath(fontFile)}':` : '';
  const bgPath = resolveBgImagePath(th.bgImage);

  try {
    const brandPath = path.join(tmpDir, 'brand.txt');
    const topicPath = path.join(tmpDir, 'topic.txt');
    const discPath = path.join(tmpDir, 'disc.txt');
    const themeTagPath = path.join(tmpDir, 'themetag.txt');
    const assPath = path.join(tmpDir, 'captions.ass');

    fs.writeFileSync(brandPath, (params.brandName || 'VECTOREDGE').toUpperCase(), 'utf8');
    fs.writeFileSync(topicPath, wrapCaptionText(params.topic, 38, 2), 'utf8');
    fs.writeFileSync(themeTagPath, th.label.toUpperCase(), 'utf8');
    fs.writeFileSync(
      discPath,
      wrapCaptionText(params.disclaimer || 'Research only. Not SEBI-registered investment advice.', 62, 2),
      'utf8'
    );

    const captionScript = (params.script && params.script.trim().length > 0)
      ? params.script
      : rawSlides.join(' ');
    fs.writeFileSync(
      assPath,
      buildAssCaptions({
        script: captionScript,
        durationSec,
        theme,
        wordsPerChunk: 3,
      }),
      'utf8'
    );

    const filters: string[] = [];

    // 1. Background: Ken Burns slow zoom on real editorial photo (or fallback solid color)
    if (bgPath) {
      filters.push(
        `scale=1296:2304:force_original_aspect_ratio=increase`,
        `crop=1296:2304`,
        `zoompan=z='min(1.0+0.0005*on,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=1080x1920:fps=30`
      );
    }

    // 2. Theme-matched scrim over photo for strong contrast
    filters.push(
      `drawbox=x=0:y=0:w=iw:h=ih:color=${th.scrimColor}@${th.scrimOpacity}:t=fill`
    );

    // 3. Top Instagram-Stories segmented progress bar
    const barTotalW = 952;
    const barGap = 12;
    const segCount = rawSlides.length;
    const segW = Math.floor((barTotalW - barGap * (segCount - 1)) / segCount);
    const barY = 86;
    const barH = 9;
    for (let i = 0; i < segCount; i++) {
      const segX = 64 + i * (segW + barGap);
      const segStart = i * slideDur;
      const segEnd = (i + 1) * slideDur;
      // Track
      filters.push(`drawbox=x=${segX}:y=${barY}:w=${segW}:h=${barH}:color=0xFFFFFF@0.26:t=fill`);
      // Active filling segment
      filters.push(
        `drawbox=x=${segX}:y=${barY}:w='min(${segW},max(4,${segW}*(t-${segStart.toFixed(2)})/${Math.max(0.1, slideDur).toFixed(2)}))':h=${barH}:color=${th.accentHex.replace('#', '0x')}:t=fill:enable='between(t,${segStart.toFixed(2)},${segEnd.toFixed(2)})'`
      );
      // Completed segment
      if (i < segCount - 1) {
        filters.push(
          `drawbox=x=${segX}:y=${barY}:w=${segW}:h=${barH}:color=${th.accentHex.replace('#', '0x')}:t=fill:enable='gte(t,${segEnd.toFixed(2)})'`
        );
      }
    }

    // 4. Brand header + Theme pill + Topic subtitle
    const accent = th.accentHex.replace('#', '0x');
    filters.push(
      // Brand title
      `drawtext=${fontOpt}expansion=none:textfile='${escapeFilterFilePath(brandPath)}':fontsize=40:fontcolor=${accent}:x=64:y=130`,
      // Subtle theme pill on top right
      `drawbox=x=736:y=126:w=280:h=46:color=${accent}@0.18:t=fill`,
      `drawbox=x=736:y=126:w=280:h=46:color=${accent}@0.75:t=2`,
      `drawtext=${fontOpt}expansion=none:textfile='${escapeFilterFilePath(themeTagPath)}':fontsize=20:fontcolor=0xFFFFFF:x=736+(280-text_w)/2:y=139`,
      // Topic subtitle
      `drawtext=${fontOpt}expansion=none:textfile='${escapeFilterFilePath(topicPath)}':fontsize=30:fontcolor=0xFFFFFF@0.86:x=64:y=194:line_spacing=10`
    );

    // 5. Translucent Glass Content Card
    const cardX = 64;
    const cardY = 310;
    const cardW = 952;
    const cardH = 840;
    filters.push(
      `drawbox=x=${cardX}:y=${cardY}:w=${cardW}:h=${cardH}:color=${th.cardColor}@${th.cardOpacity}:t=fill`,
      `drawbox=x=${cardX}:y=${cardY}:w=${cardW}:h=${cardH}:color=${th.cardBorderColor}@0.45:t=3`,
      `drawbox=x=${cardX}:y=${cardY}:w=${cardW}:h=14:color=${accent}:t=fill`
    );

    // 6. Slides with auto-extracted Hero Stat callout
    for (let i = 0; i < rawSlides.length; i++) {
      const start = (i * slideDur).toFixed(2);
      const end = (i === rawSlides.length - 1 ? durationSec + 0.1 : (i + 1) * slideDur).toFixed(2);
      const slideText = rawSlides[i];
      const heroStat = extractHeroStat(slideText);

      const pillPath = path.join(tmpDir, `pill_${i}.txt`);
      const sPath = path.join(tmpDir, `slide_${i}.txt`);
      fs.writeFileSync(pillPath, `0${i + 1} / 0${rawSlides.length}`, 'utf8');

      // Pill badge inside card
      filters.push(
        `drawbox=x=120:y=372:w=160:h=48:color=${accent}@0.18:t=fill:enable='between(t,${start},${end})'`,
        `drawbox=x=120:y=372:w=160:h=48:color=${accent}:t=2:enable='between(t,${start},${end})'`,
        `drawtext=${fontOpt}expansion=none:textfile='${escapeFilterFilePath(pillPath)}':fontsize=28:fontcolor=${accent}:x=120+(160-text_w)/2:y=383:enable='between(t,${start},${end})'`
      );

      if (heroStat) {
        const statPath = path.join(tmpDir, `stat_${i}.txt`);
        fs.writeFileSync(statPath, heroStat, 'utf8');
        fs.writeFileSync(sPath, wrapCaptionText(slideText, 24, 5), 'utf8');
        filters.push(
          `drawtext=${fontOpt}expansion=none:textfile='${escapeFilterFilePath(statPath)}':fontsize=136:fontcolor=${accent}:x=120:y=470:enable='between(t,${start},${end})'`,
          `drawbox=x=120:y=632:w=140:h=6:color=${accent}@0.7:t=fill:enable='between(t,${start},${end})'`,
          `drawtext=${fontOpt}expansion=none:textfile='${escapeFilterFilePath(sPath)}':fontsize=52:fontcolor=${th.textColor}:x=120:y=672:line_spacing=20:enable='between(t,${start},${end})'`
        );
      } else {
        fs.writeFileSync(sPath, wrapCaptionText(slideText, 20, 6), 'utf8');
        filters.push(
          `drawtext=${fontOpt}expansion=none:textfile='${escapeFilterFilePath(sPath)}':fontsize=60:fontcolor=${th.textColor}:x=120:y=500:line_spacing=24:enable='between(t,${start},${end})'`
        );
      }
    }

    // 7. Creator-style pop captions (.ass via libass)
    filters.push(`ass='${escapeFilterFilePath(assPath)}'`);

    // 8. Footer disclaimer inside lower safe band
    filters.push(
      `drawtext=${fontOpt}expansion=none:textfile='${escapeFilterFilePath(discPath)}':fontsize=24:fontcolor=0xFFFFFF@0.65:x=(w-text_w)/2:y=1812:line_spacing=8`
    );

    const videoInputArgs = bgPath
      ? ['-loop', '1', '-framerate', '30', '-t', durationSec.toFixed(2), '-i', bgPath]
      : ['-f', 'lavfi', '-i', `color=c=${th.scrimColor}:s=1080x1920:r=30:d=${durationSec.toFixed(2)}`];

    const fadeOutStart = Math.max(0.4, durationSec - 1.2).toFixed(2);
    const runRender = async (withMusic: boolean): Promise<void> => {
      if (withMusic) {
        // Input 0: background image/color, Input 1: voiceover, Input 2-4: warm ambient sine chord
        const filterComplex = [
          `[0:v]${filters.join(',')}[vout]`,
          `[2:a][3:a][4:a]amix=inputs=3:normalize=0,lowpass=f=520,volume=0.04,afade=t=in:st=0:d=0.8,afade=t=out:st=${fadeOutStart}:d=1.2[bed]`,
          `[1:a]asplit=2[vo1][vo2]`,
          `[bed][vo2]sidechaincompress=threshold=0.03:ratio=6:attack=30:release=250[ducked]`,
          `[vo1][ducked]amix=inputs=2:duration=first:normalize=0[aout]`,
        ].join(';');

        const args = [
          '-y',
          ...videoInputArgs,
          '-i', params.audioPath,
          '-f', 'lavfi', '-t', durationSec.toFixed(2), '-i', 'sine=frequency=174.61:sample_rate=44100',
          '-f', 'lavfi', '-t', durationSec.toFixed(2), '-i', 'sine=frequency=220:sample_rate=44100',
          '-f', 'lavfi', '-t', durationSec.toFixed(2), '-i', 'sine=frequency=261.63:sample_rate=44100',
          '-filter_complex', filterComplex,
          '-map', '[vout]',
          '-map', '[aout]',
          '-c:v', 'libx264',
          '-preset', 'fast',
          '-crf', '21',
          '-pix_fmt', 'yuv420p',
          '-c:a', 'aac',
          '-b:a', '128k',
          '-shortest',
          '-movflags', '+faststart',
          outPath,
        ];
        await execFileAsync(status.ffmpegPath!, args, { timeout: 150_000 });
      } else {
        const args = [
          '-y',
          ...videoInputArgs,
          '-i', params.audioPath,
          '-vf', filters.join(','),
          '-c:v', 'libx264',
          '-preset', 'fast',
          '-crf', '21',
          '-pix_fmt', 'yuv420p',
          '-c:a', 'aac',
          '-b:a', '128k',
          '-shortest',
          '-movflags', '+faststart',
          outPath,
        ];
        await execFileAsync(status.ffmpegPath!, args, { timeout: 150_000 });
      }
    };

    let usedMusic = musicEnabled;
    if (musicEnabled) {
      try {
        await runRender(true);
      } catch {
        // Graceful fallback to voice-only AAC if complex audio graph ever fails
        usedMusic = false;
        await runRender(false);
      }
    } else {
      await runRender(false);
    }

    const stat = fs.statSync(outPath);
    return {
      ok: true,
      filename: outFilename,
      filePath: outPath,
      durationSec,
      sizeBytes: stat.size,
      theme,
      musicEnabled: usedMusic,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message.slice(0, 320) : 'ffmpeg render failed.',
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup failure
    }
  }
}
