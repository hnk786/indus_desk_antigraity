import crypto from 'node:crypto';
import type { SectorName, StockRecord } from "../types/market.ts";

const VALID_SECTORS: ReadonlySet<string> = new Set<SectorName>([
  'IT',
  'Metals',
  'BFSI',
  'Auto',
  'Pharma',
  'FMCG',
]);

export function verifySyncSecret(provided: string | undefined, expected: string | undefined): boolean {
  if (!provided || !expected || expected.trim().length < 8) {
    return false;
  }
  const a = Buffer.from(provided.trim(), 'utf8');
  const b = Buffer.from(expected.trim(), 'utf8');
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

export interface SanitizedStockPatch {
  ticker: string;
  cmp?: number;
  change1dPct?: number;
  deliveryPct?: number;
  sector?: SectorName;
}

export interface SyncValidationResult {
  valid: boolean;
  error?: string;
  asOfDate?: string;
  stockPatches: SanitizedStockPatch[];
}

export function validateSyncPayload(body: unknown): SyncValidationResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { valid: false, error: 'Payload must be a JSON object.', stockPatches: [] };
  }

  const record = body as Record<string, unknown>;
  const asOfDate =
    typeof record.asOfDate === 'string' && record.asOfDate.trim().length <= 32
      ? record.asOfDate.trim()
      : undefined;

  if (record.stocks !== undefined && !Array.isArray(record.stocks)) {
    return { valid: false, error: 'stocks must be an array when provided.', stockPatches: [] };
  }

  const rawStocks = (record.stocks as unknown[]) ?? [];
  if (rawStocks.length > 500) {
    return { valid: false, error: 'stocks array exceeds maximum batch limit of 500.', stockPatches: [] };
  }

  const stockPatches: SanitizedStockPatch[] = [];
  for (const item of rawStocks) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { valid: false, error: 'Each stock patch must be an object.', stockPatches: [] };
    }
    const row = item as Record<string, unknown>;
    if (typeof row.ticker !== 'string' || !/^[A-Z0-9&\-]{1,24}$/.test(row.ticker.trim())) {
      return { valid: false, error: 'Invalid ticker format in stock patch.', stockPatches: [] };
    }
    const patch: SanitizedStockPatch = { ticker: row.ticker.trim() };

    if (row.cmp !== undefined) {
      if (typeof row.cmp !== 'number' || !Number.isFinite(row.cmp) || row.cmp <= 0) {
        return { valid: false, error: `Invalid cmp for ${patch.ticker}.`, stockPatches: [] };
      }
      patch.cmp = Math.round(row.cmp * 100) / 100;
    }
    if (row.change1dPct !== undefined) {
      if (typeof row.change1dPct !== 'number' || !Number.isFinite(row.change1dPct) || Math.abs(row.change1dPct) > 50) {
        return { valid: false, error: `Invalid change1dPct for ${patch.ticker}.`, stockPatches: [] };
      }
      patch.change1dPct = Math.round(row.change1dPct * 100) / 100;
    }
    if (row.deliveryPct !== undefined) {
      if (typeof row.deliveryPct !== 'number' || !Number.isFinite(row.deliveryPct) || row.deliveryPct < 0 || row.deliveryPct > 100) {
        return { valid: false, error: `Invalid deliveryPct for ${patch.ticker}.`, stockPatches: [] };
      }
      patch.deliveryPct = Math.round(row.deliveryPct * 10) / 10;
    }
    if (row.sector !== undefined) {
      if (typeof row.sector !== 'string' || !VALID_SECTORS.has(row.sector)) {
        return { valid: false, error: `Invalid sector for ${patch.ticker}.`, stockPatches: [] };
      }
      patch.sector = row.sector as SectorName;
    }

    stockPatches.push(patch);
  }

  return { valid: true, asOfDate, stockPatches };
}

export function applyStockPatches(stocks: StockRecord[], patches: SanitizedStockPatch[]): StockRecord[] {
  const patchMap = new Map(patches.map((p) => [p.ticker, p]));
  return stocks.map((stock) => {
    const patch = patchMap.get(stock.ticker);
    if (!patch) return stock;
    const nextCmp = patch.cmp ?? stock.cmp;
    return {
      ...stock,
      cmp: nextCmp,
      change1dPct: patch.change1dPct ?? stock.change1dPct,
      deliveryPct: patch.deliveryPct ?? stock.deliveryPct,
      sector: patch.sector ?? stock.sector,
      above50Dma: nextCmp >= stock.dma50,
      above200Dma: nextCmp >= stock.dma200,
    };
  });
}
