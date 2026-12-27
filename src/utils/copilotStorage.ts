import { BRAND } from '../../shared/brand';

export type CopilotSaasTier = 'free' | 'pro' | 'pro_plus';

export interface SaasTierSpec {
  id: CopilotSaasTier;
  label: string;
  priceLabel: string;
  dailyAiLimit: number | null; // null = unlimited
  allowVoicePtt: boolean;
  allowDeepDesk: boolean;
  allowLiveVoice: boolean;
}

export const SAAS_TIER_SPECS: Record<CopilotSaasTier, SaasTierSpec> = {
  free: {
    id: 'free',
    label: 'Free',
    priceLabel: '₹0/mo',
    dailyAiLimit: 5,
    allowVoicePtt: false,
    allowDeepDesk: false,
    allowLiveVoice: false,
  },
  pro: {
    id: 'pro',
    label: 'Pro',
    priceLabel: '₹999/mo',
    dailyAiLimit: 50,
    allowVoicePtt: true,
    allowDeepDesk: false,
    allowLiveVoice: false,
  },
  pro_plus: {
    id: 'pro_plus',
    label: 'Pro+',
    priceLabel: '₹2,499/mo',
    dailyAiLimit: null,
    allowVoicePtt: true,
    allowDeepDesk: true,
    allowLiveVoice: true,
  },
};

export interface PinnedDeskNote {
  id: string;
  ticker: string | null;
  title: string;
  content: string;
  createdAtIso: string;
}

export interface StoredCopilotThread<TTurn> {
  id: string;
  title: string;
  createdAtIso: string;
  updatedAtIso: string;
  messages: TTurn[];
}

const LEGACY_HISTORY_KEY = 'indus_desk_copilot_history_v1';
const THREADS_KEY = 'indus_desk_copilot_threads_v2';
const NOTES_KEY = 'indus_desk_copilot_pinned_notes_v1';
const TIER_KEY = 'indus_desk_copilot_saas_tier_v1';
const USAGE_KEY = 'indus_desk_copilot_daily_usage_v1';

export function deriveThreadTitle(firstPrompt: string): string {
  const clean = firstPrompt.replace(/\s+/g, ' ').trim();
  if (!clean) return 'New Desk Thread';
  return clean.length > 36 ? `${clean.slice(0, 35)}…` : clean;
}

export function createEmptyThread<TTurn>(): StoredCopilotThread<TTurn> {
  const now = new Date().toISOString();
  return {
    id: `th_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: 'New Desk Thread',
    createdAtIso: now,
    updatedAtIso: now,
    messages: [],
  };
}

export function loadCopilotThreads<TTurn extends { role?: string; content?: string }>(
  sanitizeTurn: (raw: TTurn) => TTurn
): StoredCopilotThread<TTurn>[] {
  try {
    const raw = localStorage.getItem(THREADS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.slice(0, 18).map((th: StoredCopilotThread<TTurn>) => ({
          id: String(th.id || `th_${Date.now()}`),
          title: String(th.title || 'Desk Thread'),
          createdAtIso: String(th.createdAtIso || new Date().toISOString()),
          updatedAtIso: String(th.updatedAtIso || new Date().toISOString()),
          messages: Array.isArray(th.messages) ? th.messages.slice(-24).map(sanitizeTurn) : [],
        }));
      }
    }

    // Migrate legacy single thread seamlessly
    const legacy = localStorage.getItem(LEGACY_HISTORY_KEY);
    if (legacy) {
      const parsedLegacy = JSON.parse(legacy);
      if (Array.isArray(parsedLegacy) && parsedLegacy.length > 0) {
        const sanitized = parsedLegacy.slice(-24).map(sanitizeTurn);
        const firstUser = sanitized.find((m) => m.role === 'user');
        const now = new Date().toISOString();
        return [
          {
            id: `th_migrated_${Date.now()}`,
            title: deriveThreadTitle(firstUser?.content ?? 'Previous Desk Session'),
            createdAtIso: now,
            updatedAtIso: now,
            messages: sanitized,
          },
        ];
      }
    }
  } catch {
    // ignore storage read error
  }
  return [createEmptyThread<TTurn>()];
}

export function saveCopilotThreads<TTurn>(threads: StoredCopilotThread<TTurn>[]): void {
  try {
    localStorage.setItem(THREADS_KEY, JSON.stringify(threads.slice(0, 18)));
  } catch {
    // ignore storage quota errors
  }
}

export function loadPinnedNotes(): PinnedDeskNote[] {
  try {
    const raw = localStorage.getItem(NOTES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.slice(0, 40);
    }
  } catch {
    // ignore
  }
  return [];
}

export function savePinnedNotes(notes: PinnedDeskNote[]): void {
  try {
    localStorage.setItem(NOTES_KEY, JSON.stringify(notes.slice(0, 40)));
  } catch {
    // ignore
  }
}

export function loadCopilotTier(): CopilotSaasTier {
  try {
    const raw = localStorage.getItem(TIER_KEY);
    if (raw === 'free' || raw === 'pro' || raw === 'pro_plus') return raw;
  } catch {
    // ignore
  }
  return 'pro_plus';
}

export function saveCopilotTier(tier: CopilotSaasTier): void {
  try {
    localStorage.setItem(TIER_KEY, tier);
  } catch {
    // ignore
  }
}

function getTodayKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function loadDailyAiUsage(): number {
  try {
    const raw = localStorage.getItem(USAGE_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { date?: string; count?: number };
    if (parsed.date === getTodayKey() && typeof parsed.count === 'number') {
      return Math.max(0, parsed.count);
    }
  } catch {
    // ignore
  }
  return 0;
}

export function incrementDailyAiUsage(): number {
  const next = loadDailyAiUsage() + 1;
  try {
    localStorage.setItem(USAGE_KEY, JSON.stringify({ date: getTodayKey(), count: next }));
  } catch {
    // ignore
  }
  return next;
}

const LOCAL_ONLY_KEY = 'indus_desk_copilot_local_only_v1';

export function loadCopilotLocalOnly(): boolean {
  try {
    return localStorage.getItem(LOCAL_ONLY_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveCopilotLocalOnly(enabled: boolean): void {
  try {
    localStorage.setItem(LOCAL_ONLY_KEY, enabled ? '1' : '0');
  } catch {
    // ignore
  }
}

export function exportMarkdownBrief(filenamePrefix: string, content: string): void {
  const safeName = filenamePrefix.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40) || 'vectoredge_brief';
  const stamp = getTodayKey();
  const md = `# ${BRAND.name} · Copilot Brief\n_Generated ${new Date().toLocaleString()}_\n\n${content}\n`;
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}_${stamp}.md`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
