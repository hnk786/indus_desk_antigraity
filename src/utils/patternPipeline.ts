import { useCallback, useEffect, useState } from 'react';
import type {
  StructuralChartPattern,
  StructuralChartPatternSummary,
  StructuralPatternPolarity,
  StructuralPatternStatus,
  StructuralPatternType,
} from './chartPatternEngine';

export type PatternPipelineStage =
  | 'WATCHING'
  | 'READY_AT_PIVOT'
  | 'TRIGGERED'
  | 'ARCHIVED';

export interface PatternPipelineItem {
  key: string;
  ticker: string;
  patternId: string;
  patternType: StructuralPatternType;
  patternLabel: string;
  polarity: StructuralPatternPolarity;
  detectedStatus: StructuralPatternStatus;
  pipelineStage: PatternPipelineStage;
  confidence: number;
  breakoutPrice: number;
  targetPrice: number;
  stopLoss: number;
  rrRatio: number;
  durationBars: number;
  startedAtTs?: number;
  formedAtTs?: number;
  formedBarsAgo?: number;
  formedDaysAgo?: number;
  addedCmp: number;
  addedAtIso: string;
  note: string;
}

const STORAGE_KEY = 'nv_pattern_pipeline_v1';
const CHANGE_EVENT = 'nv-pattern-pipeline-changed';

export function makePipelineKey(ticker: string, patternId: string): string {
  return `${ticker.trim().toUpperCase()}__${patternId.trim()}`;
}

export function defaultStageForPatternStatus(
  status: StructuralPatternStatus
): PatternPipelineStage {
  if (status === 'BREAKOUT') return 'TRIGGERED';
  if (status === 'NEAR_PIVOT') return 'READY_AT_PIVOT';
  return 'WATCHING';
}

export function formatPatternDateShort(ts?: number): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return '—';
  try {
    return new Date(ts).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      timeZone: 'Asia/Kolkata',
    });
  } catch {
    return '—';
  }
}

export function formatPatternDateFull(ts?: number): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return '—';
  try {
    return new Date(ts).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: '2-digit',
      timeZone: 'Asia/Kolkata',
    });
  } catch {
    return '—';
  }
}

export function formatPatternAgeShort(
  formedDaysAgo?: number,
  formedBarsAgo?: number
): string {
  if (typeof formedBarsAgo === 'number' && Number.isFinite(formedBarsAgo)) {
    if (formedBarsAgo === 0) return 'Today';
    if (typeof formedDaysAgo === 'number' && Number.isFinite(formedDaysAgo)) {
      return `${formedDaysAgo}d ago`;
    }
    return `${formedBarsAgo}b ago`;
  }
  if (typeof formedDaysAgo === 'number' && Number.isFinite(formedDaysAgo)) {
    return formedDaysAgo === 0 ? 'Today' : `${formedDaysAgo}d ago`;
  }
  return '—';
}

export function loadPatternPipeline(): PatternPipelineItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PatternPipelineItem =>
        Boolean(item) &&
        typeof item.key === 'string' &&
        typeof item.ticker === 'string' &&
        typeof item.patternId === 'string'
    );
  } catch {
    return [];
  }
}

export function savePatternPipeline(items: PatternPipelineItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, 250)));
    window.dispatchEvent(new Event(CHANGE_EVENT));
  } catch {
    // ignore storage quota errors
  }
}

export function buildPipelineItemFromPattern(params: {
  ticker: string;
  cmp: number;
  pattern: StructuralChartPattern | StructuralChartPatternSummary;
  pipelineStage?: PatternPipelineStage;
  note?: string;
}): PatternPipelineItem {
  const ticker = params.ticker.trim().toUpperCase();
  const p = params.pattern;
  return {
    key: makePipelineKey(ticker, p.id),
    ticker,
    patternId: p.id,
    patternType: p.patternType,
    patternLabel: p.label,
    polarity: p.polarity,
    detectedStatus: p.status,
    pipelineStage: params.pipelineStage ?? defaultStageForPatternStatus(p.status),
    confidence: p.confidence,
    breakoutPrice: p.breakoutPrice,
    targetPrice: p.targetPrice,
    stopLoss: p.stopLoss,
    rrRatio: p.rrRatio,
    durationBars: p.durationBars,
    startedAtTs: p.startedAtTs,
    formedAtTs: p.formedAtTs,
    formedBarsAgo: p.formedBarsAgo,
    formedDaysAgo: p.formedDaysAgo,
    addedCmp: params.cmp,
    addedAtIso: new Date().toISOString(),
    note: params.note ?? '',
  };
}

export function usePatternPipeline() {
  const [items, setItems] = useState<PatternPipelineItem[]>(() => loadPatternPipeline());

  useEffect(() => {
    const sync = () => setItems(loadPatternPipeline());
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const addOrUpdateItem = useCallback(
    (item: PatternPipelineItem) => {
      const current = loadPatternPipeline();
      const idx = current.findIndex((x) => x.key === item.key);
      const next =
        idx >= 0
          ? current.map((x, i) =>
              i === idx
                ? {
                    ...item,
                    pipelineStage: x.pipelineStage,
                    note: x.note || item.note,
                    addedAtIso: x.addedAtIso,
                  }
                : x
            )
          : [item, ...current];
      savePatternPipeline(next);
      setItems(next);
    },
    []
  );

  const addManyItems = useCallback((incoming: PatternPipelineItem[]) => {
    if (incoming.length === 0) return;
    const current = loadPatternPipeline();
    const map = new Map<string, PatternPipelineItem>();
    for (const c of current) map.set(c.key, c);
    for (const inc of incoming) {
      const existing = map.get(inc.key);
      if (existing) {
        map.set(inc.key, {
          ...inc,
          pipelineStage: existing.pipelineStage,
          note: existing.note || inc.note,
          addedAtIso: existing.addedAtIso,
        });
      } else {
        map.set(inc.key, inc);
      }
    }
    const next = Array.from(map.values());
    savePatternPipeline(next);
    setItems(next);
  }, []);

  const removeItem = useCallback((key: string) => {
    const next = loadPatternPipeline().filter((x) => x.key !== key);
    savePatternPipeline(next);
    setItems(next);
  }, []);

  const toggleItem = useCallback((item: PatternPipelineItem) => {
    const current = loadPatternPipeline();
    const exists = current.some((x) => x.key === item.key);
    const next = exists
      ? current.filter((x) => x.key !== item.key)
      : [item, ...current];
    savePatternPipeline(next);
    setItems(next);
  }, []);

  const setItemStage = useCallback((key: string, stage: PatternPipelineStage) => {
    const next = loadPatternPipeline().map((x) =>
      x.key === key ? { ...x, pipelineStage: stage } : x
    );
    savePatternPipeline(next);
    setItems(next);
  }, []);

  const setItemNote = useCallback((key: string, note: string) => {
    const next = loadPatternPipeline().map((x) =>
      x.key === key ? { ...x, note } : x
    );
    savePatternPipeline(next);
    setItems(next);
  }, []);

  const clearStageOrAll = useCallback((stage?: PatternPipelineStage) => {
    const next = stage
      ? loadPatternPipeline().filter((x) => x.pipelineStage !== stage)
      : [];
    savePatternPipeline(next);
    setItems(next);
  }, []);

  return {
    items,
    addOrUpdateItem,
    addManyItems,
    removeItem,
    toggleItem,
    setItemStage,
    setItemNote,
    clearStageOrAll,
  };
}
