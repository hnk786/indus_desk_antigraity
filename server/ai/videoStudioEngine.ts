import { Type, type GoogleGenAI } from '@google/genai';
import type {
  CustomPdfTemplate,
  ReelScriptPackage,
  ReelSlideCue,
  ScheduledCarouselDeck,
  StockRecord,
  TtsAudioResult,
  VoiceoverVoiceName,
} from '../../src/types/market.ts';

export interface VoiceCatalogOption {
  name: VoiceoverVoiceName;
  label: string;
  profile: string;
  cadence: string;
}

export const VOICE_CATALOG: VoiceCatalogOption[] = [
  {
    name: 'Kore',
    label: 'Kore — Crisp Institutional Anchor',
    profile: 'Clear, authoritative research desk narration',
    cadence: 'Balanced · 150 WPM',
  },
  {
    name: 'Charon',
    label: 'Charon — Deep Macro Strategist',
    profile: 'Measured, high-conviction baritone for deep dives',
    cadence: 'Deliberate · 140 WPM',
  },
  {
    name: 'Puck',
    label: 'Puck — High-Energy Market Tape',
    profile: 'Punchy, fast-paced hook delivery for Reels & Shorts',
    cadence: 'Upbeat · 162 WPM',
  },
  {
    name: 'Aoede',
    label: 'Aoede — Studio Educator',
    profile: 'Warm, structured cadence ideal for Unlearning Technicals',
    cadence: 'Articulate · 148 WPM',
  },
];

const VALID_VOICES: ReadonlySet<VoiceoverVoiceName> = new Set([
  'Kore',
  'Puck',
  'Charon',
  'Aoede',
]);

const KEN_BURNS_CYCLE: ReelSlideCue['kenBurnsMotion'][] = [
  'zoom-in',
  'pan-right',
  'zoom-out',
  'pan-left',
];

export function isValidVoiceName(value: unknown): value is VoiceoverVoiceName {
  return typeof value === 'string' && VALID_VOICES.has(value as VoiceoverVoiceName);
}

export function resolveBrandWatermark(badge: string): {
  brandWatermark: string;
  suppressSwipePrompt: boolean;
} {
  const normalized = (badge || '').trim().toUpperCase();
  if (normalized === 'UT') {
    return {
      brandWatermark: 'Unlearning Technicals',
      suppressSwipePrompt: true,
    };
  }
  return {
    brandWatermark: 'Indus Equity Desk',
    suppressSwipePrompt: false,
  };
}

/**
 * Removes any "Swipe" call-to-action phrasing when generating Unlearning Technicals
 * reels/shorts so UT decks strictly stay clean, standalone video masterclasses.
 */
export function sanitizeReelCopy(text: string, suppressSwipePrompt: boolean): string {
  let cleaned = (text || '').replace(/\s+/g, ' ').trim();
  if (suppressSwipePrompt) {
    cleaned = cleaned
      .replace(/\bswipe\s*(left|right|up|on|through|for\s+more)?\s*[›»>→-]*/gi, '')
      .replace(/\bkeep\s+swiping\b/gi, '')
      .replace(/\s+([.,!?;:])/g, '$1')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }
  return cleaned;
}

function countWords(text: string): number {
  const trimmed = (text || '').trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

function collectSlideSnippets(
  template: CustomPdfTemplate,
  filledSlots: Record<string, string>,
  pageIndex: number
): string[] {
  const page = template.pages[pageIndex];
  if (!page) return [];
  const snippets: string[] = [];
  for (const slot of page.slots) {
    const val = (filledSlots[slot.id] ?? slot.staticValue ?? '').trim();
    if (!val || /^\[.*\]$/.test(val)) continue;
    if (/template:\s*placeholders/i.test(val)) continue;
    if (/illustrative\.\s*replace/i.test(val)) continue;
    if (!snippets.includes(val)) {
      snippets.push(val);
    }
  }
  return snippets;
}

function extractKeyMetricCallout(snippets: string[], stock?: StockRecord): string | undefined {
  const metricMatch = snippets.find((s) =>
    /(?:Rs\.?|₹|%|x\b|cr\b|\/5|VGM|PE|ROE|ROCE|DMA|RSI)/i.test(s) && s.length <= 42
  );
  if (metricMatch) return metricMatch;
  if (stock) {
    return `${stock.ticker} ₹${stock.cmp.toLocaleString('en-IN')} · VGM ${stock.vgmGrade}`;
  }
  return undefined;
}

/**
 * Builds a deterministic 45–60 second slide-by-slide voiceover script strictly grounded
 * in the deck's filled slot values and live desk numbers.
 */
export function buildDeterministicVoiceoverScript(
  deck: ScheduledCarouselDeck,
  template: CustomPdfTemplate,
  stock?: StockRecord
): ReelScriptPackage {
  const { brandWatermark, suppressSwipePrompt } = resolveBrandWatermark(deck.badge);
  const pageCount = Math.max(1, template.pages.length);
  // Target 48–56 seconds across the full deck regardless of slide count (usually 6–10 slides)
  const targetTotalSec = Math.min(58, Math.max(46, pageCount * 6));
  const baseSlideSec = Number((targetTotalSec / pageCount).toFixed(1));

  const cues: ReelSlideCue[] = template.pages.map((page, idx) => {
    const snippets = collectSlideSnippets(template, deck.filledSlots, idx);
    const title = sanitizeReelCopy(
      page.slideTitle || `Slide ${idx + 1}`,
      suppressSwipePrompt
    );
    const primary = snippets[0] ?? deck.topic;
    const secondary = snippets[1] ?? '';
    const tertiary = snippets[2] ?? '';
    const keyMetric = extractKeyMetricCallout(snippets, idx === 0 ? stock : undefined);

    let narration = '';
    if (idx === 0) {
      if (suppressSwipePrompt) {
        narration = `Welcome to ${brandWatermark}. Today's 60-second masterclass breaks down ${deck.topic}. Watch closely as we strip away retail noise and focus purely on price structure and institutional probability.`;
      } else if (stock) {
        narration = `${deck.seriesTitle}: ${stock.name} trades at rupees ${stock.cmp.toLocaleString('en-IN')} with a VGM grade of ${stock.vgmGrade}. Here is what the institutional tape is pricing in on ${deck.topic}.`;
      } else {
        narration = `${deck.seriesTitle} from ${brandWatermark}. Today we break down ${deck.topic}, anchored by live Nifty 500 institutional positioning and margin math.`;
      }
    } else if (idx === pageCount - 1) {
      const closingDetail = [primary, secondary].filter(Boolean).join('. ');
      narration = suppressSwipePrompt
        ? `Final rule to lock in: ${closingDetail || deck.topic}. Save this breakdown and review it before your next NSE session. Educational analysis only.`
        : `Desk takeaway: ${closingDetail || deck.topic}. Follow ${brandWatermark} for daily institutional equity breakdowns. For educational and research purposes only.`;
    } else {
      const normTitle = title.toLowerCase().replace(/[^a-z0-9]/g, '');
      const uniqueFacts = [primary, secondary, tertiary]
        .filter(Boolean)
        .filter((f) => {
          const nf = f.toLowerCase().replace(/[^a-z0-9]/g, '');
          return nf !== normTitle && !normTitle.includes(nf) && !nf.startsWith(normTitle);
        });
      const facts = uniqueFacts.slice(0, 3).join('. ');
      narration = facts
        ? `${title}: ${facts}.`
        : `${title}: focus on how earnings quality, capital allocation, and institutional flows align on ${deck.topic}.`;
    }

    narration = sanitizeReelCopy(narration, suppressSwipePrompt);
    // Keep per-slide narration tight (14–26 words) so total script sits cleanly inside 45–60s
    const words = narration.split(/\s+/);
    if (words.length > 26) {
      narration = words.slice(0, 25).join(' ').replace(/[,;:\-]+$/, '') + '.';
    }

    const durationSec = Number(
      Math.max(4.5, Math.min(9.5, Math.max(baseSlideSec, words.length / 2.65))).toFixed(1)
    );

    const captionHeadline = sanitizeReelCopy(
      (snippets[0] && snippets[0].length <= 58 ? snippets[0] : title).slice(0, 58),
      suppressSwipePrompt
    );

    return {
      slideIndex: idx,
      slideTitle: title,
      narration,
      captionHeadline,
      keyMetricCallout: keyMetric ? sanitizeReelCopy(keyMetric, suppressSwipePrompt) : undefined,
      durationSec,
      kenBurnsMotion: KEN_BURNS_CYCLE[idx % KEN_BURNS_CYCLE.length],
    };
  });

  // Normalize total duration cleanly into the 45–60 second Shorts/Reels window
  const rawTotal = cues.reduce((acc, c) => acc + c.durationSec, 0);
  if (rawTotal < 45 || rawTotal > 60) {
    const target = rawTotal < 45 ? 48 : 56;
    const scale = target / Math.max(1, rawTotal);
    for (const cue of cues) {
      cue.durationSec = Number(Math.max(4.0, cue.durationSec * scale).toFixed(1));
    }
  }

  const totalDurationSec = Number(
    cues.reduce((acc, c) => acc + c.durationSec, 0).toFixed(1)
  );
  const fullTranscript = cues.map((c) => c.narration).join(' ');

  return {
    deckId: deck.id,
    badge: deck.badge,
    dayOfWeek: deck.dayOfWeek,
    brandWatermark,
    suppressSwipePrompt,
    topic: deck.topic,
    ticker: deck.ticker,
    totalDurationSec,
    wordCount: countWords(fullTranscript),
    fullTranscript,
    cues,
    modelUsed: 'deterministic-desk-narrator',
    fallbackUsed: true,
    generatedAtIso: new Date().toISOString(),
  };
}

/**
 * Uses Gemini `gemini-3.8-flash` (with thinkingBudget: 0) to generate a punchy,
 * slide-by-slide 45–60 second spoken voiceover script synced to every slide's numbers.
 * Falls back cleanly to deterministic desk narration if Gemini is unavailable.
 */
export async function generateVoiceoverScriptWithGemini(
  ai: GoogleGenAI | null,
  deck: ScheduledCarouselDeck,
  template: CustomPdfTemplate,
  stock?: StockRecord
): Promise<ReelScriptPackage> {
  const baseline = buildDeterministicVoiceoverScript(deck, template, stock);
  if (!ai) {
    return baseline;
  }

  const { brandWatermark, suppressSwipePrompt } = resolveBrandWatermark(deck.badge);
  const slideSummaries = template.pages.map((page, idx) => ({
    slideIndex: idx,
    slideTitle: page.slideTitle || `Slide ${idx + 1}`,
    filledFacts: collectSlideSnippets(template, deck.filledSlots, idx).slice(0, 6),
  }));

  const prompt = `Create a punchy 45-to-60-second vertical Reel/Shorts spoken voiceover script for an Indian institutional equity research deck.
Brand Watermark: ${brandWatermark}
Series: ${deck.badge} | ${deck.seriesTitle} (${deck.dayOfWeek})
Topic: ${deck.topic}
${stock ? `Live Stock Metrics: ${stock.ticker} (${stock.name}), CMP Rs ${stock.cmp}, 1D ${stock.change1dPct}%, Fwd P/E ${stock.fwdPe}x, ROE ${stock.roePct}%, VGM ${stock.vgmGrade} (${stock.vgmScore}/100), Delivery ${stock.deliveryPct}%.` : ''}

Slide-by-slide verified data (you MUST produce exactly ${template.pages.length} cues matching slideIndex 0..${template.pages.length - 1}):
${JSON.stringify(slideSummaries)}

STRICT RULES:
1. Total spoken narration across all slides MUST be 125 to 155 words (45 to 58 seconds total at natural studio speaking speed).
2. Anchor every slide to its actual filled numbers and facts — zero invented statistics.
3. Sound crisp, authoritative, and broadcast-ready (no markdown, no hashtags, no emojis, no bullet symbols).
4. ${suppressSwipePrompt ? 'CRITICAL: This is an Unlearning Technicals masterclass video — NEVER use the word "Swipe" or "Swipe left/right" anywhere.' : 'Keep transitions smooth and natural for vertical video viewers.'}
5. End the final slide with a concise educational compliance note ("Educational research only.").`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3.8-flash',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingBudget: 0 },
          temperature: 0.45,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              cues: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    slideIndex: { type: Type.INTEGER },
                    narration: { type: Type.STRING },
                    captionHeadline: { type: Type.STRING },
                    keyMetricCallout: { type: Type.STRING },
                    durationSec: { type: Type.NUMBER },
                  },
                  required: ['slideIndex', 'narration', 'captionHeadline', 'durationSec'],
                },
              },
            },
            required: ['cues'],
          },
          abortSignal: controller.signal,
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        cues?: Array<{
          slideIndex?: number;
          narration?: string;
          captionHeadline?: string;
          keyMetricCallout?: string;
          durationSec?: number;
        }>;
      };

      if (!Array.isArray(parsed.cues) || parsed.cues.length === 0) {
        return baseline;
      }

      const mergedCues: ReelSlideCue[] = baseline.cues.map((baseCue, idx) => {
        const aiCue =
          parsed.cues?.find((c) => c.slideIndex === idx) ?? parsed.cues?.[idx];
        const narration = sanitizeReelCopy(
          aiCue?.narration || baseCue.narration,
          suppressSwipePrompt
        );
        const captionHeadline = sanitizeReelCopy(
          (aiCue?.captionHeadline || baseCue.captionHeadline).slice(0, 62),
          suppressSwipePrompt
        );
        const rawDur = Number(aiCue?.durationSec);
        const estFromWords = Math.max(4.2, countWords(narration) / 2.6);
        const durationSec = Number(
          Math.max(
            4.2,
            Math.min(10.0, Number.isFinite(rawDur) && rawDur >= 3.5 ? rawDur : estFromWords)
          ).toFixed(1)
        );
        return {
          ...baseCue,
          narration: narration || baseCue.narration,
          captionHeadline: captionHeadline || baseCue.captionHeadline,
          keyMetricCallout: aiCue?.keyMetricCallout
            ? sanitizeReelCopy(aiCue.keyMetricCallout.slice(0, 44), suppressSwipePrompt)
            : baseCue.keyMetricCallout,
          durationSec,
        };
      });

      // Keep total runtime squarely inside 45-60s
      const sumSec = mergedCues.reduce((a, b) => a + b.durationSec, 0);
      if (sumSec < 45 || sumSec > 60) {
        const target = sumSec < 45 ? 48 : 57;
        const factor = target / Math.max(1, sumSec);
        for (const c of mergedCues) {
          c.durationSec = Number(Math.max(4.0, c.durationSec * factor).toFixed(1));
        }
      }

      const totalDurationSec = Number(
        mergedCues.reduce((a, b) => a + b.durationSec, 0).toFixed(1)
      );
      const fullTranscript = mergedCues.map((c) => c.narration).join(' ');

      return {
        ...baseline,
        cues: mergedCues,
        totalDurationSec,
        wordCount: countWords(fullTranscript),
        fullTranscript,
        modelUsed: 'gemini-3.8-flash',
        fallbackUsed: false,
        generatedAtIso: new Date().toISOString(),
      };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return baseline;
  }
}

/**
 * Ensures audio bytes have a valid 44-byte RIFF WAV header.
 * Unary Gemini 3.8 Flash TTS returns a complete WAV file directly; this guards
 * against double-wrapping RIFF headers while safely wrapping raw L16 PCM if ever returned.
 */
export function ensureWavBuffer(
  rawBytes: Buffer,
  sampleRate = 24000,
  channels = 1,
  bitsPerSample = 16
): Buffer {
  if (
    rawBytes.length >= 12 &&
    rawBytes[0] === 0x52 && // R
    rawBytes[1] === 0x49 && // I
    rawBytes[2] === 0x46 && // F
    rawBytes[3] === 0x46 && // F
    rawBytes[8] === 0x57 && // W
    rawBytes[9] === 0x41 && // A
    rawBytes[10] === 0x56 && // V
    rawBytes[11] === 0x45 // E
  ) {
    return rawBytes;
  }

  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 4, 'ascii');
  header.writeUInt32LE(36 + rawBytes.length, 4);
  header.write('WAVE', 8, 4, 'ascii');
  header.write('fmt ', 12, 4, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 4, 'ascii');
  header.writeUInt32LE(rawBytes.length, 40);
  return Buffer.concat([header, rawBytes]);
}

export function estimateWavDurationSec(wavBuffer: Buffer): number {
  if (wavBuffer.length <= 44) return 0;
  const byteRate = wavBuffer.readUInt32LE(28);
  if (byteRate > 0) {
    return Number(((wavBuffer.length - 44) / byteRate).toFixed(2));
  }
  return Number(((wavBuffer.length - 44) / 48000).toFixed(2));
}

/**
 * Synthesizes natural studio narration via Gemini TTS (`gemini-3.8-flash-tts`,
 * secondary fallback `gemini-3.8-flash-lite-tts`). If quota or API key is unavailable,
 * returns a structured Web Speech API fallback payload so the browser studio never breaks.
 */
export async function synthesizeVoiceoverWithGeminiTts(
  ai: GoogleGenAI | null,
  transcript: string,
  voiceName: VoiceoverVoiceName = 'Kore'
): Promise<TtsAudioResult> {
  const safeVoice: VoiceoverVoiceName = isValidVoiceName(voiceName) ? voiceName : 'Kore';
  const cleanTranscript = (transcript || '').replace(/\s+/g, ' ').trim().slice(0, 3500);
  const estDuration = Number(Math.max(5, countWords(cleanTranscript) / 2.6).toFixed(1));

  if (!cleanTranscript) {
    return {
      ok: false,
      voiceName: safeVoice,
      mimeType: 'audio/wav',
      estimatedDurationSec: 0,
      modelUsed: 'web-speech-fallback',
      fallbackToWebSpeech: true,
      fallbackReason: 'Transcript is empty.',
    };
  }

  if (!ai) {
    return {
      ok: false,
      voiceName: safeVoice,
      mimeType: 'audio/wav',
      estimatedDurationSec: estDuration,
      modelUsed: 'web-speech-fallback',
      fallbackToWebSpeech: true,
      fallbackReason:
        'GEMINI_API_KEY is not configured on the server. Switched cleanly to Browser Web Speech API narration.',
    };
  }

  const candidateModels = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'] as const;
  let lastError = 'Gemini TTS audio quota unavailable.';

  for (const model of candidateModels) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: `Speak with crisp, confident Indian institutional financial anchor cadence, natural pauses between sentences, and clear pronunciation of rupees and percentages:\n\n${cleanTranscript}`,
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: safeVoice,
              },
            },
          },
        },
      });

      const inlineData = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      if (!inlineData?.data) {
        lastError = `No audio payload returned by ${model}.`;
        continue;
      }

      const rawBuffer = Buffer.from(inlineData.data, 'base64');
      const wavBuffer = ensureWavBuffer(rawBuffer, 24000, 1, 16);
      const durationSec = estimateWavDurationSec(wavBuffer) || estDuration;

      return {
        ok: true,
        voiceName: safeVoice,
        mimeType: 'audio/wav',
        audioBase64: wavBuffer.toString('base64'),
        estimatedDurationSec: durationSec,
        modelUsed: model,
        fallbackToWebSpeech: false,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    ok: false,
    voiceName: safeVoice,
    mimeType: 'audio/wav',
    estimatedDurationSec: estDuration,
    modelUsed: 'web-speech-fallback',
    fallbackToWebSpeech: true,
    fallbackReason: `Gemini TTS unavailable (${lastError.slice(0, 140)}). Browser Web Speech API narration fallback is ready.`,
  };
}
