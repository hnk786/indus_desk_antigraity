export type BeneishFlag = 'CLEAN' | 'WATCH' | 'HIGH RISK';

export interface StockForensics {
  piotroskiScore: number | null; // 0..9 when valid, null when unavailable
  beneishMScore: number | null;
  beneishFlag: BeneishFlag | null;
  debtToEquity: number | null;
  interestCoverage: number | null;
  cfoToEbitdaPct: number | null;
  receivableDays: number | null;
  receivableDaysYoyDelta: number | null;
  contingentLiabPctNetWorth: number | null;
  flags: string[];
}

export interface NormalizedStockRecord {
  ticker: string;
  name: string;
  // Hierarchy: sector > group > industry > stock
  sector: string | null;
  group: string | null;
  industry: string | null;
  marketCapCr: number | null;
  cmp: number | null;
  pe: number | null;
  pb: number | null;
  roePct: number | null;
  rocePct: number | null;
  piotroskiFScore: number | null;
  beneishMScore: number | null;
  beneishRiskFlag: BeneishFlag | null;
  forensics: StockForensics;
  updatedAtIso: string | null;
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function cleanText(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.replace(/\s+/g, ' ').trim();
  if (!trimmed || trimmed === '-' || trimmed === '—' || trimmed.toLowerCase() === 'n/a') {
    return null;
  }
  return trimmed;
}

function toNum(val: unknown): number | null {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null;
  }
  if (typeof val === 'string') {
    const cleaned = val.replace(/[₹,%]/g, '').trim();
    if (!cleaned || cleaned === '-' || cleaned === '—' || cleaned.toLowerCase() === 'n/a') {
      return null;
    }
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseBeneishFlag(val: unknown): BeneishFlag | null {
  if (val === 'CLEAN' || val === 'WATCH' || val === 'HIGH RISK') {
    return val;
  }
  return null;
}

export function normalizeStockRecord(
  raw: Record<string, unknown> | null | undefined,
): NormalizedStockRecord | null {
  if (!isPlainRecord(raw)) return null;

  const rawTicker = cleanText(raw.ticker);
  if (!rawTicker) return null;

  const ticker = rawTicker.toUpperCase();
  const forensicsObj = isPlainRecord(raw.forensics) ? raw.forensics : {};

  // Preserve hierarchy without forcing a fixed sector cap or "IT" fallback
  const sector = cleanText(raw.sector);
  const group = cleanText(raw.group ?? raw.macroSector);
  const industry = cleanText(raw.industry ?? raw.basicIndustry);

  const rawPiotroski = toNum(
    forensicsObj.piotroskiScore ?? raw.piotroskiFScore ?? raw.piotroskiScore,
  );
  const piotroskiScore =
    rawPiotroski !== null && rawPiotroski >= 0 && rawPiotroski <= 9
      ? Math.round(rawPiotroski)
      : null;

  const beneishMScore = toNum(forensicsObj.beneishMScore ?? raw.beneishMScore);
  const beneishFlag = parseBeneishFlag(forensicsObj.beneishFlag ?? raw.beneishRiskFlag);

  const forensics: StockForensics = {
    piotroskiScore,
    beneishMScore,
    beneishFlag,
    debtToEquity: toNum(forensicsObj.debtToEquity ?? raw.debtToEquity),
    interestCoverage: toNum(forensicsObj.interestCoverage),
    cfoToEbitdaPct: toNum(forensicsObj.cfoToEbitdaPct),
    receivableDays: toNum(forensicsObj.receivableDays),
    receivableDaysYoyDelta: toNum(forensicsObj.receivableDaysYoyDelta),
    contingentLiabPctNetWorth: toNum(forensicsObj.contingentLiabPctNetWorth),
    flags: Array.isArray(forensicsObj.flags)
      ? forensicsObj.flags.filter((f): f is string => typeof f === 'string')
      : [],
  };

  return {
    ticker,
    name: cleanText(raw.name) ?? ticker,
    sector,
    group,
    industry,
    marketCapCr: toNum(raw.marketCapCr),
    cmp: toNum(raw.cmp),
    pe: toNum(raw.pe ?? raw.trailingPe),
    pb: toNum(raw.pb ?? raw.pbRatio),
    roePct: toNum(raw.roePct),
    rocePct: toNum(raw.rocePct),
    piotroskiFScore: piotroskiScore,
    beneishMScore,
    beneishRiskFlag: beneishFlag,
    forensics,
    updatedAtIso: cleanText(raw.updatedAtIso),
  };
}