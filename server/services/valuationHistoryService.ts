import type { StockRecord } from '../../src/types/market.ts';
import {
  getValuationHistoryDb,
  MIN_REAL_VALUATION_MONTHS,
  type RealValuationPercentileResult,
  type ValuationMonthlyRow,
} from '../db/valuationHistoryDb.ts';

const YAHOO_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json',
};

const backfillAttemptCache = new Map<string, number>();
const BACKFILL_COOLDOWN_MS = 24 * 60 * 60_000;

function toYahooSymbol(ticker: string): string {
  const clean = ticker.trim().toUpperCase().replace(/^(NSE|BSE):/, '').replace(/-EQ$/, '');
  if (clean === 'NIFTY' || clean === 'NIFTY 50' || clean === '^NSEI') return '^NSEI';
  if (clean === 'SENSEX' || clean === 'BSE SENSEX' || clean === '^BSESN') return '^BSESN';
  if (clean === 'BANKNIFTY' || clean === 'BANK NIFTY' || clean === '^NSEBANK') return '^NSEBANK';
  return clean.includes('.') ? clean : `${clean}.NS`;
}

function toMonthKeyUtc(epochSec: number): string {
  const d = new Date(epochSec * 1000);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${yyyy}-${mm}`;
}

export function recordLiveValuationSnapshots(stocks: StockRecord[]): number {
  const db = getValuationHistoryDb();
  const d = new Date();
  const monthKey = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  const rows: ValuationMonthlyRow[] = [];

  for (const s of stocks) {
    if (!Number.isFinite(s.cmp) || s.cmp <= 0) continue;
    const pe = s.trailingPe > 0 ? s.trailingPe : s.fwdPe > 0 ? s.fwdPe : null;
    const pb = s.pbRatio > 0 ? s.pbRatio : null;
    const ey = s.earningsYieldPct > 0 ? s.earningsYieldPct : pe ? Number(((1 / pe) * 100).toFixed(2)) : null;
    if (pe === null && pb === null) continue;
    rows.push({
      ticker: s.ticker,
      monthKey,
      cmp: s.cmp,
      trailingPe: pe,
      pbRatio: pb,
      earningsYieldPct: ey,
      source: 'LIVE_SNAPSHOT',
    });
  }

  return db.upsertRows(rows);
}

interface FundamentalAnchor {
  epsTtm: number | null;
  bvps: number | null;
  annualEpsByYear: Map<number, number>;
}

async function fetchYahoo10yMonthlyCloses(
  yahooSym: string
): Promise<Array<{ monthKey: string; close: number }>> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSym)}?range=10y&interval=1mo`;
  const resp = await fetch(url, {
    headers: YAHOO_HEADERS,
    signal: AbortSignal.timeout(7000),
  });
  if (!resp.ok) return [];
  const json = (await resp.json()) as {
    chart?: {
      result?: Array<{
        timestamp?: number[];
        indicators?: { quote?: Array<{ close?: Array<number | null> }> };
      }>;
    };
  };
  const res = json?.chart?.result?.[0];
  const ts = Array.isArray(res?.timestamp) ? res.timestamp : [];
  const closes = res?.indicators?.quote?.[0]?.close ?? [];
  const out: Array<{ monthKey: string; close: number }> = [];
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i];
    const c = closes[i];
    if (typeof t === 'number' && typeof c === 'number' && Number.isFinite(c) && c > 0) {
      out.push({ monthKey: toMonthKeyUtc(t), close: c });
    }
  }
  return out;
}

async function fetchYahooFundamentalsAnchor(
  yahooSym: string,
  fallbackStock?: StockRecord
): Promise<FundamentalAnchor> {
  const annualEpsByYear = new Map<number, number>();
  let epsTtm: number | null =
    fallbackStock && fallbackStock.cmp > 0 && fallbackStock.trailingPe > 0
      ? fallbackStock.cmp / fallbackStock.trailingPe
      : null;
  let bvps: number | null =
    fallbackStock && fallbackStock.cmp > 0 && fallbackStock.pbRatio > 0
      ? fallbackStock.cmp / fallbackStock.pbRatio
      : null;

  try {
    const url = `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(
      yahooSym
    )}?modules=defaultKeyStatistics,incomeStatementHistory`;
    const resp = await fetch(url, {
      headers: YAHOO_HEADERS,
      signal: AbortSignal.timeout(6500),
    });
    if (resp.ok) {
      const json = (await resp.json()) as {
        quoteSummary?: {
          result?: Array<{
            defaultKeyStatistics?: {
              trailingEps?: { raw?: number };
              bookValue?: { raw?: number };
            };
            incomeStatementHistory?: {
              incomeStatementHistory?: Array<{
                endDate?: { fmt?: string };
                netIncome?: { raw?: number };
              }>;
            };
          }>;
        };
      };
      const r0 = json?.quoteSummary?.result?.[0];
      const te = r0?.defaultKeyStatistics?.trailingEps?.raw;
      const bv = r0?.defaultKeyStatistics?.bookValue?.raw;
      if (typeof te === 'number' && Number.isFinite(te) && te > 0) epsTtm = te;
      if (typeof bv === 'number' && Number.isFinite(bv) && bv > 0) bvps = bv;

      // Capture year-by-year net income ratios relative to most recent year to scale EPS backward causally
      const stmts = r0?.incomeStatementHistory?.incomeStatementHistory ?? [];
      const datedNi = stmts
        .map((st) => ({
          year: Number(String(st.endDate?.fmt ?? '').slice(0, 4)),
          ni: st.netIncome?.raw ?? null,
        }))
        .filter((x): x is { year: number; ni: number } => Number.isFinite(x.year) && x.year > 2000 && typeof x.ni === 'number' && x.ni > 0)
        .sort((a, b) => b.year - a.year);
      if (epsTtm !== null && datedNi.length > 0 && datedNi[0].ni > 0) {
        const latestNi = datedNi[0].ni;
        for (const item of datedNi) {
          annualEpsByYear.set(item.year, epsTtm * (item.ni / latestNi));
        }
      }
    }
  } catch {
    // Fallback strictly to live trailing EPS / BVPS only if available — never invent fake sine curves
  }

  return { epsTtm, bvps, annualEpsByYear };
}

/**
 * Resolves real valuation percentiles for a batch of tickers using SQLite cache
 * plus bounded-concurrency on-demand backfill from Yahoo 10Y monthly prices and real EPS/BVPS.
 */
export async function getOrBackfillValuationPercentiles(params: {
  tickers: string[];
  stocksByTicker: Map<string, StockRecord>;
  forceRefresh?: boolean;
}): Promise<Record<string, RealValuationPercentileResult>> {
  const db = getValuationHistoryDb();
  const out: Record<string, RealValuationPercentileResult> = {};
  const uniqueTickers = Array.from(
    new Set(params.tickers.map((t) => t.trim().toUpperCase()).filter(Boolean))
  ).slice(0, 60);

  const toBackfill: string[] = [];
  const nowMs = Date.now();

  for (const ticker of uniqueTickers) {
    const stock = params.stocksByTicker.get(ticker);
    const livePe = stock && stock.trailingPe > 0 ? stock.trailingPe : stock && stock.fwdPe > 0 ? stock.fwdPe : null;
    const livePb = stock && stock.pbRatio > 0 ? stock.pbRatio : null;
    const liveEy = stock && stock.earningsYieldPct > 0 ? stock.earningsYieldPct : null;

    const cached = db.getRealPercentiles(ticker, livePe, livePb, liveEy);
    if (!params.forceRefresh && cached.sampleMonths >= MIN_REAL_VALUATION_MONTHS) {
      out[ticker] = cached;
      continue;
    }

    const lastAttempt = backfillAttemptCache.get(ticker) ?? 0;
    if (!params.forceRefresh && nowMs - lastAttempt < BACKFILL_COOLDOWN_MS) {
      out[ticker] = cached;
      continue;
    }

    toBackfill.push(ticker);
  }

  const concurrency = 4;
  for (let i = 0; i < toBackfill.length; i += concurrency) {
    const batch = toBackfill.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async (ticker) => {
        backfillAttemptCache.set(ticker, Date.now());
        const stock = params.stocksByTicker.get(ticker);
        const livePe = stock && stock.trailingPe > 0 ? stock.trailingPe : stock && stock.fwdPe > 0 ? stock.fwdPe : null;
        const livePb = stock && stock.pbRatio > 0 ? stock.pbRatio : null;
        const liveEy = stock && stock.earningsYieldPct > 0 ? stock.earningsYieldPct : null;

        try {
          const yahooSym = toYahooSymbol(ticker);
          const [monthlyCloses, anchor] = await Promise.all([
            fetchYahoo10yMonthlyCloses(yahooSym),
            fetchYahooFundamentalsAnchor(yahooSym, stock),
          ]);

          if (monthlyCloses.length >= MIN_REAL_VALUATION_MONTHS && (anchor.annualEpsByYear.size > 0 || anchor.bvps !== null)) {
            const yearsAvailable = Array.from(anchor.annualEpsByYear.keys()).sort((a, b) => a - b);
            const rows: ValuationMonthlyRow[] = [];

            for (const bar of monthlyCloses) {
              const barYear = Number(bar.monthKey.slice(0, 4));
              // Strictly causal EPS lookup: use latest annual EPS with year <= barYear (only populate years covered by real statements)
              let matchedEps: number | null = null;
              for (let y = yearsAvailable.length - 1; y >= 0; y--) {
                if (yearsAvailable[y] <= barYear) {
                  matchedEps = anchor.annualEpsByYear.get(yearsAvailable[y]) ?? null;
                  break;
                }
              }
              const pe = matchedEps !== null && matchedEps > 0 ? Number((bar.close / matchedEps).toFixed(2)) : null;
              const pb =
                anchor.bvps !== null && anchor.bvps > 0 && barYear >= new Date().getUTCFullYear() - 5
                  ? Number((bar.close / anchor.bvps).toFixed(2))
                  : null;
              if (pe === null && pb === null) continue;
              rows.push({
                ticker,
                monthKey: bar.monthKey,
                cmp: bar.close,
                trailingPe: pe,
                pbRatio: pb,
                earningsYieldPct: pe !== null && pe > 0 ? Number(((1 / pe) * 100).toFixed(2)) : null,
                source: 'REAL_BACKFILL',
              });
            }

            if (rows.length > 0) {
              db.upsertRows(rows);
            }
          }
        } catch {
          // Graceful degradation: leave as INSUFFICIENT_HISTORY rather than synthesizing fake values
        }

        out[ticker] = db.getRealPercentiles(ticker, livePe, livePb, liveEy);
      })
    );
  }

  return out;
}
