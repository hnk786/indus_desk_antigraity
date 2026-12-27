export const ELEVENLABS_DEFAULT_VOICE_ID = 'iP95p4xoKVk53GoZ742B'; // Chris
export const ELEVENLABS_DEFAULT_MODEL_ID = 'eleven_multilingual_v2';

export interface ElevenLabsTtsResult {
  ok: boolean;
  audioBuffer?: Buffer;
  mimeType?: string;
  voiceId: string;
  modelId: string;
  error?: string;
}

export function isElevenLabsConfigured(): boolean {
  return Boolean((process.env.ELEVENLABS_API_KEY || '').trim());
}

/**
 * Synthesizes studio-quality narration via ElevenLabs using the server-side
 * ELEVENLABS_API_KEY (never exposed to browser clients).
 */
export async function synthesizeWithElevenLabs(params: {
  text: string;
  voiceId?: string;
  modelId?: string;
  stability?: number;
  similarityBoost?: number;
  style?: number;
}): Promise<ElevenLabsTtsResult> {
  const apiKey = (process.env.ELEVENLABS_API_KEY || '').trim();
  const voiceId = (params.voiceId || ELEVENLABS_DEFAULT_VOICE_ID).trim();
  const modelId = (params.modelId || ELEVENLABS_DEFAULT_MODEL_ID).trim();
  const text = String(params.text || '').trim();

  if (!apiKey) {
    return {
      ok: false,
      voiceId,
      modelId,
      error: 'ELEVENLABS_API_KEY is not configured on the server.',
    };
  }
  if (!text) {
    return { ok: false, voiceId, modelId, error: 'Script text cannot be empty.' };
  }

  // Cap single synthesis to 2,500 chars to protect credits from accidental huge inputs
  const safeText = text.slice(0, 2500);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    const resp = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
      {
        method: 'POST',
        headers: {
          'xi-api-key': apiKey,
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg',
        },
        body: JSON.stringify({
          text: safeText,
          model_id: modelId,
          voice_settings: {
            stability: typeof params.stability === 'number' ? params.stability : 0.36,
            similarity_boost:
              typeof params.similarityBoost === 'number' ? params.similarityBoost : 0.78,
            style: typeof params.style === 'number' ? params.style : 0.36,
            use_speaker_boost: true,
          },
        }),
        signal: controller.signal,
      }
    );
    clearTimeout(timer);

    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      return {
        ok: false,
        voiceId,
        modelId,
        error: `ElevenLabs HTTP ${resp.status}: ${errBody.slice(0, 180)}`,
      };
    }

    const arrayBuf = await resp.arrayBuffer();
    return {
      ok: true,
      audioBuffer: Buffer.from(arrayBuf),
      mimeType: 'audio/mpeg',
      voiceId,
      modelId,
    };
  } catch (err) {
    return {
      ok: false,
      voiceId,
      modelId,
      error: err instanceof Error ? err.message : 'ElevenLabs synthesis failed.',
    };
  }
}
