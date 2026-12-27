export type ReelVisualTheme =
  | 'EDITORIAL_WARM'
  | 'NEWSROOM_DARK'
  | 'SIGNAL_TERMINAL'
  | 'SLATE_INSTITUTIONAL';

export interface ReelVoicePreset {
  id: string;
  label: string;
  icon: string;
  voiceMode: 'PROFILE' | 'PERSONALITY';
  voiceId: string;
  instruct?: string;
  speed: number;
  theme: ReelVisualTheme;
  themeLabel: string;
  accentHex: string; // #RRGGBB
  bgOverlayHex: string; // 0xRRGGBB
  cardHex: string; // 0xRRGGBB
  textHex: string; // 0xRRGGBB
  mutedHex: string; // 0xRRGGBB
  bgImage: 'hero-desk.jpg' | 'lifestyle-calm.jpg';
  reason: string;
}

export const REEL_THEME_CONFIG: Record<
  ReelVisualTheme,
  {
    label: string;
    accentHex: string;
    accentAss: string; // &HBBGGRR&
    scrimColor: string;
    scrimOpacity: number;
    cardColor: string;
    cardOpacity: number;
    cardBorderColor: string;
    textColor: string;
    mutedColor: string;
    bgImage: 'hero-desk.jpg' | 'lifestyle-calm.jpg';
  }
> = {
  EDITORIAL_WARM: {
    label: 'Editorial Warm',
    accentHex: '#F05C00',
    accentAss: '&H00005CF0&',
    scrimColor: '0x1C140E',
    scrimOpacity: 0.62,
    cardColor: '0xF8F3E7',
    cardOpacity: 0.90,
    cardBorderColor: '0xF05C00',
    textColor: '0x1C1C1E',
    mutedColor: '0x6C6964',
    bgImage: 'hero-desk.jpg',
  },
  NEWSROOM_DARK: {
    label: 'Newsroom Dark',
    accentHex: '#FEC76F',
    accentAss: '&H006FC7FE&',
    scrimColor: '0x0C0D12',
    scrimOpacity: 0.78,
    cardColor: '0x161822',
    cardOpacity: 0.86,
    cardBorderColor: '0xFEC76F',
    textColor: '0xF8F3E7',
    mutedColor: '0xA8AAB8',
    bgImage: 'hero-desk.jpg',
  },
  SIGNAL_TERMINAL: {
    label: 'Signal Terminal',
    accentHex: '#10B981',
    accentAss: '&H0081B910&',
    scrimColor: '0x07130F',
    scrimOpacity: 0.80,
    cardColor: '0x0D1F18',
    cardOpacity: 0.86,
    cardBorderColor: '0x10B981',
    textColor: '0xF0FDF4',
    mutedColor: '0x86EFAC',
    bgImage: 'lifestyle-calm.jpg',
  },
  SLATE_INSTITUTIONAL: {
    label: 'Slate Institutional',
    accentHex: '#38BDF8',
    accentAss: '&H00F8BD38&',
    scrimColor: '0x0B111A',
    scrimOpacity: 0.78,
    cardColor: '0x121C2B',
    cardOpacity: 0.86,
    cardBorderColor: '0x38BDF8',
    textColor: '0xF8FAFC',
    mutedColor: '0x94A3B8',
    bgImage: 'lifestyle-calm.jpg',
  },
};

export interface SmartVoiceOption {
  id: string;
  label: string;
  voiceMode: 'PROFILE' | 'PERSONALITY';
  voiceId: string;
  instruct?: string;
  speed: number;
  description: string;
}

export const SMART_VOICE_OPTIONS: SmartVoiceOption[] = [
  {
    id: 'haroon',
    label: 'Haroon (Your Clone)',
    voiceMode: 'PROFILE',
    voiceId: '258c3b9c',
    speed: 1.03,
    description: 'Your personal cloned voice for flagship Reels',
  },
  {
    id: 'news_anchor',
    label: 'News Anchor',
    voiceMode: 'PERSONALITY',
    voiceId: 'default',
    instruct: 'middle-aged, moderate pitch, american accent',
    speed: 1.0,
    description: 'Clear, authoritative macro & policy broadcast tone',
  },
  {
    id: 'energetic',
    label: 'Energetic Host',
    voiceMode: 'PERSONALITY',
    voiceId: 'default',
    instruct: 'young adult, high pitch',
    speed: 1.08,
    description: 'Fast, punchy energy for A+++ trade setups',
  },
  {
    id: 'corporate',
    label: 'Institutional',
    voiceMode: 'PERSONALITY',
    voiceId: 'default',
    instruct: 'middle-aged, moderate pitch',
    speed: 1.02,
    description: 'Polished desk tone for FII/DII & flow breakdowns',
  },
  {
    id: 'narrator',
    label: 'Narrator',
    voiceMode: 'PERSONALITY',
    voiceId: 'default',
    instruct: 'middle-aged, low pitch',
    speed: 0.98,
    description: 'Calm, measured documentary storytelling for rotation',
  },
  {
    id: 'storyteller',
    label: 'Storyteller',
    voiceMode: 'PERSONALITY',
    voiceId: 'default',
    instruct: 'middle-aged, moderate pitch, british accent',
    speed: 1.0,
    description: 'Engaging narrative arc for deep dives & playbooks',
  },
];

const CATALYST_DEFAULTS: Record<
  string,
  { voiceOptionId: string; theme: ReelVisualTheme; icon: string; reason: string }
> = {
  Q3_EARNINGS: {
    voiceOptionId: 'haroon',
    theme: 'EDITORIAL_WARM',
    icon: '🎙',
    reason: 'Flagship earnings preview in your personal cloned voice',
  },
  MACRO_POLICY: {
    voiceOptionId: 'news_anchor',
    theme: 'NEWSROOM_DARK',
    icon: '📺',
    reason: 'Broadcast newsroom authority for policy & expiry events',
  },
  EDGE_APLUS: {
    voiceOptionId: 'energetic',
    theme: 'SIGNAL_TERMINAL',
    icon: '⚡',
    reason: 'Fast, punchy delivery for high-conviction trade setups',
  },
  FII_DII_FLOW: {
    voiceOptionId: 'corporate',
    theme: 'SLATE_INSTITUTIONAL',
    icon: '💼',
    reason: 'Polished institutional tone for smart-money flow data',
  },
  SECTOR_RRG: {
    voiceOptionId: 'narrator',
    theme: 'EDITORIAL_WARM',
    icon: '📖',
    reason: 'Measured narrative pacing for sector rotation stories',
  },
  MF_FLOW: {
    voiceOptionId: 'haroon',
    theme: 'EDITORIAL_WARM',
    icon: '🎙',
    reason: 'Personal, relatable coaching tone for trading playbooks',
  },
};

export function pickVoicePresetForCatalyst(kind: string): ReelVoicePreset {
  const def = CATALYST_DEFAULTS[kind] ?? CATALYST_DEFAULTS.Q3_EARNINGS;
  const opt = SMART_VOICE_OPTIONS.find((v) => v.id === def.voiceOptionId) ?? SMART_VOICE_OPTIONS[0];
  const th = REEL_THEME_CONFIG[def.theme];
  return {
    id: opt.id,
    label: opt.label,
    icon: def.icon,
    voiceMode: opt.voiceMode,
    voiceId: opt.voiceId,
    instruct: opt.instruct,
    speed: opt.speed,
    theme: def.theme,
    themeLabel: th.label,
    accentHex: th.accentHex,
    bgOverlayHex: th.scrimColor,
    cardHex: th.cardColor,
    textHex: th.textColor,
    mutedHex: th.mutedColor,
    bgImage: th.bgImage,
    reason: def.reason,
  };
}

/**
 * Extracts a punchy hero stat token from a slide line (e.g. "37%", "+1.1%", "₹3,430", "T-11d")
 * so the Reel can display an oversized visual stat callout above the supporting text.
 */
export function extractHeroStat(text: string): string | null {
  const clean = String(text || '').trim();
  const patterns = [
    /[+-]?\d+(?:\.\d+)?%/,
    /₹[\d,]+(?:\.\d+)?(?:\s*(?:Cr|L|K))?/i,
    /T-\d+d/i,
    /\b\d+\/\d+\b/,
  ];
  for (const re of patterns) {
    const m = clean.match(re);
    if (m) return m[0].replace(/\s+/g, ' ').trim();
  }
  return null;
}

function formatAssTime(sec: number): string {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const cs = Math.min(99, Math.round((safe - Math.floor(safe)) * 100));
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

/**
 * Builds an Advanced SubStation Alpha (.ass) creator-style pop-caption track
 * (2–4 words per chunk, bold high-contrast outline, active accent pop animation).
 */
export function buildAssCaptions(params: {
  script: string;
  durationSec: number;
  theme: ReelVisualTheme;
  wordsPerChunk?: number;
}): string {
  const th = REEL_THEME_CONFIG[params.theme];
  const words = String(params.script || '')
    .replace(/[^\x20-\x7E\u20B9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);

  const header = [
    '[Script Info]',
    'Title: VectorEdge Reel Captions',
    'ScriptType: v4.00+',
    'PlayResX: 1080',
    'PlayResY: 1920',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Pop,Segoe UI,68,&H00FFFFFF&,${th.accentAss},&H0012100E&,&H80000000&,-1,0,0,0,100,100,1,0,1,5,2,2,80,80,255,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  if (words.length === 0 || params.durationSec <= 0.2) {
    return header.join('\n');
  }

  const chunkSize = Math.max(2, Math.min(5, params.wordsPerChunk ?? 3));
  const chunks: string[][] = [];
  for (let i = 0; i < words.length; i += chunkSize) {
    chunks.push(words.slice(i, i + chunkSize));
  }

  const step = params.durationSec / chunks.length;
  const events: string[] = [];

  for (let i = 0; i < chunks.length; i++) {
    const startSec = i * step;
    const endSec = i === chunks.length - 1 ? params.durationSec : Math.max(startSec + 0.15, (i + 1) * step - 0.02);
    const wordsClean = chunks[i].map((w) => w.replace(/[{}]/g, ''));
    // Highlight last word or any numeric/stat word with accent color
    const styled = wordsClean
      .map((w, idx) => {
        const isNum = /\d|%|₹/.test(w);
        const isAccent = isNum || (idx === wordsClean.length - 1 && wordsClean.length >= 2);
        return isAccent ? `{\\c${th.accentAss}}${w.toUpperCase()}{\\c&H00FFFFFF&}` : w.toUpperCase();
      })
      .join(' ');
    const popTag = '{\\fscx92\\fscy92\\t(0,110,\\fscx106\\fscy106)\\t(110,210,\\fscx100\\fscy100)}';
    events.push(`Dialogue: 0,${formatAssTime(startSec)},${formatAssTime(endSec)},Pop,,0,0,0,,${popTag}${styled}`);
  }

  return [...header, ...events].join('\n');
}
