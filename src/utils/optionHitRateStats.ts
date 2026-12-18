export interface OptionTelemetryKeyed {
  ticker: string;
  optionType: 'CE' | 'PE';
  entryOptionPrice: number | null;
  maxSameDayGainPct: number | null;
  dayCloseGainPct: number | null;
  dayClosePrice: number | null;
  secondCloseDateIst: string;
  secondCloseTimeIst: string;
}

export interface OrbFilterableRowRef {
  ticker: string;
  sector?: string | null;
  orbSide: 'LONG' | 'SHORT';
  orbSignalState: 'ENTRY' | '2ND_CLOSE' | 'FAILED_BO' | '1ST_CLOSE' | 'SCANNING';
  last2CloseDateIst?: string | null;
  last2CloseTimeIst?: string | null;
  last2CloseSpotPrice?: number | null;
  entry?: number | null;
  cmp: number;
}

export interface HitRateSlice {
  total: number;
  h1: number;
  h2: number;
  h3: number;
  p1: number;
  p2: number;
  p3: number;
  avgMaxGainPct: number;
  avgDayClosePct: number;
  dayCloseWins: number;
  dayCloseWinRatePct: number;
}

export interface DynamicOptionHitRates {
  thresholds: [number, number, number];
  eligibleCount: number;
  loadedCount: number;
  pendingCount: number;
  combined: HitRateSlice;
  ce: HitRateSlice;
  pe: HitRateSlice;
  bySector: Map<string, HitRateSlice>;
}

export function makeOptionTelemetryKey(r: {
  ticker: string;
  orbSide: 'LONG' | 'SHORT';
  last2CloseDateIst?: string | null;
  last2CloseTimeIst?: string | null;
}): string {
  return `${r.ticker.trim().toUpperCase()}::${r.orbSide}::${r.last2CloseDateIst ?? ''}::${r.last2CloseTimeIst ?? ''}`;
}

function round1(n: number): number {
  return Number(n.toFixed(1));
}

function summarizeSlice(
  items: OptionTelemetryKeyed[],
  thresholds: [number, number, number]
): HitRateSlice {
  const valid = items.filter(
    (v) => v.entryOptionPrice !== null && v.entryOptionPrice > 0
  );
  const total = valid.length;
  if (total === 0) {
    return {
      total: 0,
      h1: 0,
      h2: 0,
      h3: 0,
      p1: 0,
      p2: 0,
      p3: 0,
      avgMaxGainPct: 0,
      avgDayClosePct: 0,
      dayCloseWins: 0,
      dayCloseWinRatePct: 0,
    };
  }
  const [t1, t2, t3] = thresholds;
  const h1 = valid.filter((v) => (v.maxSameDayGainPct ?? -Infinity) >= t1).length;
  const h2 = valid.filter((v) => (v.maxSameDayGainPct ?? -Infinity) >= t2).length;
  const h3 = valid.filter((v) => (v.maxSameDayGainPct ?? -Infinity) >= t3).length;

  const maxGains = valid
    .map((v) => v.maxSameDayGainPct)
    .filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
  const avgMaxGainPct =
    maxGains.length > 0
      ? round1(maxGains.reduce((a, b) => a + b, 0) / maxGains.length)
      : 0;

  const closeGains = valid
    .map((v) => v.dayCloseGainPct)
    .filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
  const avgDayClosePct =
    closeGains.length > 0
      ? round1(closeGains.reduce((a, b) => a + b, 0) / closeGains.length)
      : 0;
  const dayCloseWins = closeGains.filter((g) => g > 0).length;
  const dayCloseWinRatePct =
    closeGains.length > 0 ? Math.round((dayCloseWins / closeGains.length) * 100) : 0;

  return {
    total,
    h1,
    h2,
    h3,
    p1: Math.round((h1 / total) * 100),
    p2: Math.round((h2 / total) * 100),
    p3: Math.round((h3 / total) * 100),
    avgMaxGainPct,
    avgDayClosePct,
    dayCloseWins,
    dayCloseWinRatePct,
  };
}

export function computeDynamicOptionHitRates(
  filteredRows: ReadonlyArray<OrbFilterableRowRef>,
  telemetryByKey: Record<string, OptionTelemetryKeyed>,
  thresholds: [number, number, number] = [10, 20, 30]
): DynamicOptionHitRates {
  const eligible = filteredRows.filter(
    (r) =>
      (r.orbSignalState === 'ENTRY' ||
        r.orbSignalState === '2ND_CLOSE' ||
        r.orbSignalState === 'FAILED_BO') &&
      (r.last2CloseSpotPrice ?? r.entry ?? r.cmp) > 0
  );

  const matched: Array<{ row: OrbFilterableRowRef; opt: OptionTelemetryKeyed }> = [];
  for (const row of eligible) {
    const key = makeOptionTelemetryKey(row);
    const opt = telemetryByKey[key];
    if (opt && opt.entryOptionPrice !== null && opt.entryOptionPrice > 0) {
      matched.push({ row, opt });
    }
  }

  const allOpts = matched.map((m) => m.opt);
  const ceOpts = allOpts.filter((o) => o.optionType === 'CE');
  const peOpts = allOpts.filter((o) => o.optionType === 'PE');

  const bySectorRaw = new Map<string, OptionTelemetryKeyed[]>();
  for (const m of matched) {
    const sec = m.row.sector || 'Other';
    const list = bySectorRaw.get(sec) ?? [];
    list.push(m.opt);
    bySectorRaw.set(sec, list);
  }
  const bySector = new Map<string, HitRateSlice>();
  for (const [sec, list] of bySectorRaw.entries()) {
    bySector.set(sec, summarizeSlice(list, thresholds));
  }

  return {
    thresholds,
    eligibleCount: eligible.length,
    loadedCount: matched.length,
    pendingCount: Math.max(0, eligible.length - matched.length),
    combined: summarizeSlice(allOpts, thresholds),
    ce: summarizeSlice(ceOpts, thresholds),
    pe: summarizeSlice(peOpts, thresholds),
    bySector,
  };
}
