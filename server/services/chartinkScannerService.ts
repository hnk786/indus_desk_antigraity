/**
 * Chartink-Style No-Code Scanner Service (0 Broker API calls).
 * Reads real OHLCV bars from local ohlcv_warehouse.db (590x15m, 579x1d, 218x1h/1w, 51x5m),
 * runs pure TS rules/backtests, persists saved scans, and formats Telegram HTML alerts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { getOhlcvWarehouseDb } from '../db/ohlcvWarehouseDb.ts';
import { isNifty50Ticker, isNiftyFnoTicker } from '../../src/data/nseUniverses.ts';
import {
  formatChartinkGroup,
  type ChartinkBacktestParams,
  type ChartinkBacktestResult,
  type ChartinkGroup,
  type ChartinkSavedScan,
  type ChartinkScanMatch,
  type ChartinkUniverse,
  type RuleTimeframe,
} from '../../shared/chartinkRuleTypes.ts';
import {
  backtestChartinkRule,
  collectTimeframesFromGroup,
  evaluateChartinkGroup,
  type MultiTfBars,
  type SimpleOhlcvBar,
} from '../engines/chartinkRuleEngine.ts';
import { escapeTgHtml } from './telegramIntelligenceService.ts';

const SAVED_PATH = path.resolve(process.cwd(), 'server/data/chartink-saved-scans.json');
const BAR_CACHE_TTL_MS = 60_000;
const MAX_BARS_PER_SYMBOL = 320;

const tfBarsCache = new Map<
  RuleTimeframe,
  { expiresAt: number; data: Map<string, SimpleOhlcvBar[]> }
>();

function loadBarsForTimeframe(tf: RuleTimeframe): Map<string, SimpleOhlcvBar[]> {
  const now = Date.now();
  const cached = tfBarsCache.get(tf);
  if (cached && cached.expiresAt > now) return cached.data;

  const wdb = getOhlcvWarehouseDb();
  const rows = wdb
    .prepare(
      `SELECT symbol, ts_ms, open, high, low, close, volume
       FROM ohlcv_bars
       WHERE interval = ? AND close > 0
       ORDER BY symbol, ts_ms ASC`
    )
    .all(tf) as Array<Record<string, unknown>>;

  const grouped = new Map<string, SimpleOhlcvBar[]>();
  for (const r of rows) {
    const sym = String(r.symbol ?? '').trim().toUpperCase();
    if (!sym || sym.startsWith('^')) continue;
    let list = grouped.get(sym);
    if (!list) {
      list = [];
      grouped.set(sym, list);
    }
    list.push({
      tsMs: Number(r.ts_ms),
      open: Number(r.open),
      high: Number(r.high),
      low: Number(r.low),
      close: Number(r.close),
      volume: Number(r.volume ?? 0),
    });
  }

  // Trim to latest MAX_BARS_PER_SYMBOL per ticker for fast scanning & bounded RAM
  for (const [sym, list] of grouped.entries()) {
    if (list.length > MAX_BARS_PER_SYMBOL) {
      grouped.set(sym, list.slice(-MAX_BARS_PER_SYMBOL));
    }
  }

  tfBarsCache.set(tf, { expiresAt: now + BAR_CACHE_TTL_MS, data: grouped });
  return grouped;
}

function matchesUniverse(symbol: string, universe: ChartinkUniverse): boolean {
  if (universe === 'ALL' || universe === 'NIFTY_500') return true;
  if (universe === 'NIFTY_50') return isNifty50Ticker(symbol);
  return isNiftyFnoTicker(symbol);
}

export function runChartinkScan(params: {
  group: ChartinkGroup;
  universe: ChartinkUniverse;
  limit?: number;
}): {
  ok: true;
  elapsedMs: number;
  universe: ChartinkUniverse;
  timeframesUsed: RuleTimeframe[];
  symbolsScanned: number;
  matchCount: number;
  summaryText: string;
  clausePassCounts: Record<string, number>;
  matches: ChartinkScanMatch[];
} {
  const t0 = Date.now();
  const tfSet = collectTimeframesFromGroup(params.group);
  if (tfSet.size === 0) tfSet.add('1d');
  const timeframesUsed = Array.from(tfSet);

  const loadedByTf = new Map<RuleTimeframe, Map<string, SimpleOhlcvBar[]>>();
  for (const tf of timeframesUsed) {
    loadedByTf.set(tf, loadBarsForTimeframe(tf));
  }

  // Use the timeframe with the widest symbol coverage as driver
  const primaryTf = timeframesUsed.includes('1d')
    ? '1d'
    : timeframesUsed.includes('1w')
    ? '1w'
    : timeframesUsed.includes('1M')
    ? '1M'
    : timeframesUsed.includes('15m')
    ? '15m'
    : timeframesUsed[0];
  const primaryMap = loadedByTf.get(primaryTf)!;

  const symbols = Array.from(primaryMap.keys()).filter((s) => matchesUniverse(s, params.universe));
  const matches: ChartinkScanMatch[] = [];
  const clausePassCounts: Record<string, number> = {};
  const limit = Math.max(10, Math.min(300, params.limit ?? 150));

  for (const sym of symbols) {
    const barsByTf: MultiTfBars = {};
    let hasAll = true;
    for (const tf of timeframesUsed) {
      const b = loadedByTf.get(tf)?.get(sym);
      if (!b || b.length < 25) {
        hasAll = false;
        break;
      }
      barsByTf[tf] = b;
    }
    if (!hasAll) continue;

    const evalRes = evaluateChartinkGroup(params.group, barsByTf, clausePassCounts);
    if (!evalRes.passed) continue;

    const pBars = barsByTf[primaryTf]!;
    const last = pBars[pBars.length - 1];
    const prev = pBars[pBars.length - 2];
    const chgPct = prev && prev.close > 0 ? ((last.close - prev.close) / prev.close) * 100 : 0;

    const bits: string[] = [];
    if (evalRes.rsi14 !== null) bits.push(`RSI ${evalRes.rsi14}`);
    if (evalRes.volRatio20 !== null) bits.push(`Vol ${evalRes.volRatio20}×`);

    matches.push({
      symbol: sym,
      close: Number(last.close.toFixed(2)),
      changePct: Number(chgPct.toFixed(2)),
      volume: Math.round(last.volume),
      volRatio20: evalRes.volRatio20,
      rsi14: evalRes.rsi14,
      matchedSummary: bits.join(' · ') || 'Matched',
      barTimeIso: new Date(last.tsMs).toISOString().slice(0, 10),
      isFno: isNiftyFnoTicker(sym),
    });
  }

  matches.sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
  return {
    ok: true,
    elapsedMs: Date.now() - t0,
    universe: params.universe,
    timeframesUsed,
    symbolsScanned: symbols.length,
    matchCount: matches.length,
    summaryText: formatChartinkGroup(params.group),
    clausePassCounts,
    matches: matches.slice(0, limit),
  };
}

export function runChartinkBacktest(params: {
  group: ChartinkGroup;
  universe: ChartinkUniverse;
  bt: ChartinkBacktestParams;
}): ChartinkBacktestResult {
  const tfMap = loadBarsForTimeframe(params.bt.timeframe);
  const subset: Record<string, SimpleOhlcvBar[]> = {};
  let count = 0;
  for (const [sym, bars] of tfMap.entries()) {
    if (!matchesUniverse(sym, params.universe)) continue;
    subset[sym] = bars;
    count++;
    if (count >= 120) break; // keep backtests snappy (< 1.5s)
  }
  return backtestChartinkRule({
    group: params.group,
    barsBySymbol: subset,
    bt: params.bt,
  });
}

export function loadSavedChartinkScans(): ChartinkSavedScan[] {
  try {
    if (!fs.existsSync(SAVED_PATH)) return [];
    const raw = JSON.parse(fs.readFileSync(SAVED_PATH, 'utf8'));
    return Array.isArray(raw) ? (raw as ChartinkSavedScan[]) : [];
  } catch {
    return [];
  }
}

export function saveChartinkScan(input: {
  id?: string;
  name: string;
  universe: ChartinkUniverse;
  group: ChartinkGroup;
  lastMatchCount?: number;
}): ChartinkSavedScan[] {
  const current = loadSavedChartinkScans();
  const nowIso = new Date().toISOString();
  const cleanName = String(input.name || 'Untitled Scan').trim().slice(0, 80) || 'Untitled Scan';
  const existingIdx = input.id ? current.findIndex((s) => s.id === input.id) : -1;

  const scan: ChartinkSavedScan = {
    id: existingIdx >= 0 ? current[existingIdx].id : `chk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    universe: input.universe,
    group: input.group,
    createdAtIso: existingIdx >= 0 ? current[existingIdx].createdAtIso : nowIso,
    updatedAtIso: nowIso,
    lastMatchCount: input.lastMatchCount,
    lastRunAtIso: input.lastMatchCount !== undefined ? nowIso : current[existingIdx]?.lastRunAtIso,
  };

  const next =
    existingIdx >= 0
      ? current.map((s, i) => (i === existingIdx ? scan : s))
      : [scan, ...current].slice(0, 40);

  const dir = path.dirname(SAVED_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(SAVED_PATH, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

export function deleteSavedChartinkScan(id: string): ChartinkSavedScan[] {
  const next = loadSavedChartinkScans().filter((s) => s.id !== id);
  const dir = path.dirname(SAVED_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(SAVED_PATH, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

export function formatChartinkTelegramHtml(params: {
  name: string;
  universe: ChartinkUniverse;
  summaryText: string;
  matches: ChartinkScanMatch[];
}): string {
  const top = params.matches.slice(0, 15);
  const lines = top.map(
    (m) =>
      `• <b>${escapeTgHtml(m.symbol)}</b> ₹${m.close.toFixed(1)} (${m.changePct >= 0 ? '+' : ''}${m.changePct.toFixed(1)}%) — ${escapeTgHtml(m.matchedSummary)}`
  );
  return [
    `🔎 <b>No-Code Scan: ${escapeTgHtml(params.name)}</b>`,
    `<i>${escapeTgHtml(params.universe)} · ${params.matches.length} match(es)</i>`,
    `<code>${escapeTgHtml(params.summaryText.slice(0, 180))}</code>`,
    '',
    ...(lines.length ? lines : ['<i>No stocks matched on the latest bar.</i>']),
  ].join('\n');
}
