/**
 * Local Option & Futures Replay Service (VectorEdge)
 *
 * Serves stored 15m/1h contracts and chronological bars from local
 * altron_option_stats.db (option_contract_bars_cache) & futures_warehouse.db
 * for hidden-future practice replay. Zero HTTP / broker calls.
 */
import { getAltronOptionStatsDb } from '../db/altronOptionStatsDb.ts';
import { getFuturesWarehouseDb } from '../db/futuresWarehouseDb.ts';
import { IST_OFFSET_MS } from '../services/nseMarketClock.ts';

export interface ReplayContractSummary {
  contractKey: string;
  label: string;
  instrumentType: 'OPTION' | 'FUTURES';
  ticker: string;
  interval: string;
  barCount: number;
  dates: string[];
}

export interface ReplayBar {
  tsMs: number;
  dateIst: string;
  timeIst: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  oi?: number;
}

export function listReplayContracts(params?: { limit?: number }): ReplayContractSummary[] {
  const max = Math.max(10, Math.min(200, params?.limit ?? 80));
  const out: ReplayContractSummary[] = [];
  try {
    const alDb = getAltronOptionStatsDb();
    const sqlite = (alDb as unknown as {
      db?: { prepare: (s: string) => { all: (...a: unknown[]) => Array<Record<string, unknown>> } };
    }).db;
    if (sqlite) {
      const rows = sqlite
        .prepare(`SELECT contract_key, bars_json FROM option_contract_bars_cache WHERE status='OK' LIMIT ?`)
        .all(max);
      for (const r of rows) {
        const key = String(r.contract_key ?? '');
        const p = key.split('|');
        if (p.length < 4) continue;
        let bars: Array<Record<string, unknown>> = [];
        try {
          bars = JSON.parse(String(r.bars_json ?? '[]'));
        } catch {
          continue;
        }
        if (!Array.isArray(bars) || bars.length < 8) continue;
        const datesSet = new Set<string>();
        for (const b of bars) {
          const ts = Number(b.timestamp ?? b.time ?? 0);
          const ms = ts > 0 && ts < 1e12 ? ts * 1000 : ts;
          if (ms > 0) datesSet.add(new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10));
        }
        const iv = p.length === 5 ? p[4] : '15m';
        out.push({
          contractKey: `OPT:${key}`,
          label: `${p[0]} ${p[2]} ${p[1]} (${p[3]} · ${iv})`,
          instrumentType: 'OPTION',
          ticker: p[0],
          interval: iv,
          barCount: bars.length,
          dates: Array.from(datesSet).sort(),
        });
      }
    }
  } catch {
    // non-fatal
  }

  try {
    const fwDb = getFuturesWarehouseDb();
    const contracts = fwDb.listContracts({ activeOnly: true, seriesRank: 'NEAR' }).slice(0, 25);
    for (const c of contracts) {
      const bars = fwDb.getBars({ contractKey: c.contractKey, interval: '15m' });
      if (bars.length < 20) continue;
      const dates = Array.from(new Set(bars.map((b) => b.tradeDateIst))).sort();
      out.push({
        contractKey: `FUT:${c.contractKey}|15m`,
        label: `${c.underlying} FUT (${c.expiryDateIst} · 15m)`,
        instrumentType: 'FUTURES',
        ticker: c.underlying,
        interval: '15m',
        barCount: bars.length,
        dates,
      });
    }
  } catch {
    // non-fatal
  }

  return out.sort((a, b) => b.barCount - a.barCount).slice(0, max);
}

export function getReplayBars(params: { contractKey: string; dateIst?: string }): ReplayBar[] {
  const rawKey = params.contractKey.trim();
  const wantDate = params.dateIst?.trim() || null;

  if (rawKey.startsWith('FUT:')) {
    const body = rawKey.slice(4);
    const parts = body.split('|');
    const iv = parts.length >= 2 ? parts[parts.length - 1] : '15m';
    const cKey = parts.slice(0, -1).join('|');
    try {
      const bars = getFuturesWarehouseDb().getBars({ contractKey: cKey, interval: iv === '1h' || iv === '1d' ? iv : '15m' });
      return bars
        .filter((b) => !wantDate || b.tradeDateIst === wantDate)
        .map((b) => {
          const iso = new Date(b.tsMs + IST_OFFSET_MS).toISOString();
          return {
            tsMs: b.tsMs,
            dateIst: b.tradeDateIst,
            timeIst: iso.slice(11, 16),
            open: b.open,
            high: b.high,
            low: b.low,
            close: b.close,
            volume: b.volume,
            oi: b.oi ?? undefined,
          };
        });
    } catch {
      return [];
    }
  }

  const optKey = rawKey.startsWith('OPT:') ? rawKey.slice(4) : rawKey;
  try {
    const alDb = getAltronOptionStatsDb();
    const sqlite = (alDb as unknown as {
      db?: { prepare: (s: string) => { get: (...a: unknown[]) => Record<string, unknown> | undefined } };
    }).db;
    const row = sqlite?.prepare(`SELECT bars_json FROM option_contract_bars_cache WHERE contract_key = ?`).get(optKey);
    if (!row) return [];
    const parsed = JSON.parse(String(row.bars_json ?? '[]')) as Array<Record<string, unknown>>;
    return parsed
      .map((b) => {
        const ts = Number(b.timestamp ?? b.time ?? 0);
        const ms = ts > 0 && ts < 1e12 ? ts * 1000 : ts;
        const iso = new Date(ms + IST_OFFSET_MS).toISOString();
        return {
          tsMs: ms,
          dateIst: iso.slice(0, 10),
          timeIst: iso.slice(11, 16),
          open: Number(b.open ?? b.close ?? 0),
          high: Number(b.high ?? b.close ?? 0),
          low: Number(b.low ?? b.close ?? 0),
          close: Number(b.close ?? 0),
          volume: Number(b.volume ?? 0),
          oi: b.oi != null ? Number(b.oi) : undefined,
        };
      })
      .filter((b) => b.close > 0 && (!wantDate || b.dateIst === wantDate))
      .sort((a, b) => a.tsMs - b.tsMs);
  } catch {
    return [];
  }
}
