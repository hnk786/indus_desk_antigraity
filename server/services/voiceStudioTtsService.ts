import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_VOICESTUDIO_URL = (process.env.VOICESTUDIO_URL || 'http://localhost:3900').replace(/\/+$/, '');
export const DEFAULT_VOICESTUDIO_VOICE_ID = '258c3b9c'; // Haroon (cloned voice)
export const DEFAULT_VOICESTUDIO_MODEL = 'omnivoice';
export const STUDIO_MEDIA_DIR = path.resolve(process.cwd(), 'server/data/studio-media');

export interface VoiceStudioProfile {
  id: string;
  name: string;
  kind: string;
  language: string;
  hasRef: boolean;
}

export interface VoiceStudioStatus {
  online: boolean;
  baseUrl: string;
  profiles: VoiceStudioProfile[];
  error?: string;
}

export interface VoiceStudioTtsRequest {
  text: string;
  baseUrl?: string;
  voiceId?: string;
  instruct?: string;
  model?: string;
  speed?: number;
  numStep?: 16 | 32;
  responseFormat?: 'mp3' | 'wav';
}

export interface VoiceStudioTtsResult {
  ok: boolean;
  audioBuffer?: Buffer;
  mimeType?: string;
  voiceId: string;
  model: string;
  error?: string;
}

export function sanitizeMediaFilename(raw: string): string | null {
  const base = path.basename(String(raw || '').trim());
  if (!/^[a-zA-Z0-9._-]+\.(mp3|mp4|wav)$/i.test(base)) return null;
  if (base.includes('..')) return null;
  return base;
}

export function ensureStudioMediaDir(): void {
  if (!fs.existsSync(STUDIO_MEDIA_DIR)) {
    fs.mkdirSync(STUDIO_MEDIA_DIR, { recursive: true });
  }
}

export function getStudioMediaPath(filename: string): string | null {
  const safe = sanitizeMediaFilename(filename);
  if (!safe) return null;
  return path.join(STUDIO_MEDIA_DIR, safe);
}

export function saveStudioMediaBuffer(filename: string, buf: Buffer): { filePath: string; sizeBytes: number } {
  const filePath = getStudioMediaPath(filename);
  if (!filePath) throw new Error(`Invalid studio media filename: ${filename}`);
  ensureStudioMediaDir();
  fs.writeFileSync(filePath, buf);
  return { filePath, sizeBytes: buf.length };
}

export function buildVoiceStudioSpeechPayload(req: VoiceStudioTtsRequest) {
  const speed = typeof req.speed === 'number' && Number.isFinite(req.speed)
    ? Math.max(0.5, Math.min(2.0, req.speed))
    : 1.0;
  const numStep: 16 | 32 = req.numStep === 32 ? 32 : 16;
  const base: Record<string, unknown> = {
    model: (req.model || DEFAULT_VOICESTUDIO_MODEL).trim(),
    voice: (req.voiceId || DEFAULT_VOICESTUDIO_VOICE_ID).trim(),
    input: String(req.text || '').trim().slice(0, 4000),
    // Use fast native WAV + denoise:false (avoids VoiceStudio internal MP3/denoise hang; ffmpeg encodes AAC/MP3 locally)
    response_format: req.responseFormat === 'mp3' ? 'mp3' : 'wav',
    speed,
    denoise: false,
    num_step: numStep,
  };
  if (req.instruct && req.instruct.trim()) {
    base.instruct = req.instruct.trim();
  }
  return base as {
    model: string;
    voice: string;
    input: string;
    response_format: 'mp3' | 'wav';
    speed: number;
    denoise: boolean;
    num_step: 16 | 32;
    instruct?: string;
  };
}

export async function getVoiceStudioStatus(baseUrlRaw?: string): Promise<VoiceStudioStatus> {
  const baseUrl = (baseUrlRaw || DEFAULT_VOICESTUDIO_URL).replace(/\/+$/, '');
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const resp = await fetch(`${baseUrl}/profiles`, { signal: controller.signal });
    clearTimeout(timer);
    if (!resp.ok) {
      return { online: false, baseUrl, profiles: [], error: `HTTP ${resp.status}` };
    }
    const raw = (await resp.json()) as Array<Record<string, unknown>>;
    const profiles: VoiceStudioProfile[] = Array.isArray(raw)
      ? raw.map((p) => ({
          id: String(p.id || ''),
          name: String(p.name || 'Unnamed'),
          kind: String(p.kind || 'unknown'),
          language: String(p.language || 'Auto'),
          hasRef: Boolean(p.ref_audio_path),
        })).filter((p) => p.id.length > 0)
      : [];
    return { online: true, baseUrl, profiles };
  } catch (err) {
    return {
      online: false,
      baseUrl,
      profiles: [],
      error: err instanceof Error ? err.message : 'VoiceStudio unreachable',
    };
  }
}

export async function synthesizeWithVoiceStudio(req: VoiceStudioTtsRequest): Promise<VoiceStudioTtsResult> {
  const baseUrl = (req.baseUrl || DEFAULT_VOICESTUDIO_URL).replace(/\/+$/, '');
  const payload = buildVoiceStudioSpeechPayload(req);
  if (!payload.input) {
    return {
      ok: false,
      voiceId: payload.voice,
      model: payload.model,
      error: 'Script text cannot be empty.',
    };
  }

  try {
    const controller = new AbortController();
    // Local neural synthesis can take 10–60s on CPU/GPU for a 30s script
    const timer = setTimeout(() => controller.abort(), 180_000);
    const resp = await fetch(`${baseUrl}/v1/audio/speech`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer not-needed',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!resp.ok) {
      const errTxt = await resp.text().catch(() => '');
      return {
        ok: false,
        voiceId: payload.voice,
        model: payload.model,
        error: `VoiceStudio HTTP ${resp.status}: ${errTxt.slice(0, 200)}`,
      };
    }

    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length < 200) {
      return {
        ok: false,
        voiceId: payload.voice,
        model: payload.model,
        error: 'VoiceStudio returned empty audio.',
      };
    }

    return {
      ok: true,
      audioBuffer: buf,
      mimeType: payload.response_format === 'wav' ? 'audio/wav' : 'audio/mpeg',
      voiceId: payload.voice,
      model: payload.model,
    };
  } catch (err) {
    return {
      ok: false,
      voiceId: payload.voice,
      model: payload.model,
      error: err instanceof Error ? err.message : 'VoiceStudio synthesis failed.',
    };
  }
}
