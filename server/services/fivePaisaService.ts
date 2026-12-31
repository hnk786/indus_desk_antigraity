import fs from 'node:fs';
import path from 'node:path';
import type { ChartInterval, ChartOhlcvBar } from '../../src/types/market.ts';
import {
  getResampleFetchSpec,
  resampleOhlcvBars,
} from '../../src/components/Charts/chartPhase2Helpers.ts';
import { aggregateDailyBarsToPeriod } from '../../src/utils/fyersHistoryHelper.ts';
import { brokerTrafficController } from './brokerTrafficController.ts';

const CACHE_DIR = path.resolve(process.cwd(), '.cache');
const FIVEPAISA_MASTER_CACHE_FILE = path.join(CACHE_DIR, '5paisa-scrip-master-v1.json');
const MASTER_TTL_MS = 12 * 60 * 60 * 1000;

const FIVEPAISA_API_BASE = 'https://Openapi.5paisa.com/VendorsAPI/Service1.svc';
const FIVEPAISA_HIST_BASE = 'https://openapi.5paisa.com/V2/historical';
const FIVEPAISA_MASTER_CSV_URL = 'https://images.5paisa.com/website/scripmaster-csv-format.csv';
const FIVEPAISA_MASTER_ALL_URL = `${FIVEPAISA_API_BASE}/ScripMaster/segment/All`;

export interface FivePaisaCredentials {
  appKey?: string;
  encryKey?: string;
  userId?: string;
  clientCode?: string;
  accessToken?: string;
}

export interface FivePaisaFetchDiagnostic {
  httpStatus?: number;
  error?: string;
  isAuthError?: boolean;
  isRateLimit?: boolean;
  isEmpty?: boolean;
}

export interface FivePaisaScrip {
  exch: string; // 'N' | 'B' | 'M'
  exchType: string; // 'C' | 'D' | 'U'
  scripCode: number;
  name: string;
  root: string;
  fullName?: string;
  expiryDate?: string; // 'YYYY-MM-DD'
  strikeRate: number;
  cpType: string; // 'CE' | 'PE' | 'XX' | ''
  lotSize?: number;
}

export interface FivePaisaScripQuery {
  exch?: 'N' | 'B' | 'M';
  exchType: 'C' | 'D';
  underlying: string;
  kind: 'EQ' | 'FUT' | 'OPT';
  expiryDate?: string;
  expirySelector?: string; // 'NEAR' | 'NEXT' | 'YYYY-MM-DD'
  strike?: number;
  optionType?: 'CE' | 'PE';
}

export interface FivePaisaOrderPayloadInput {
  appKey: string;
  clientCode: string;
  side: 'BUY' | 'SELL';
  exch: 'N' | 'B' | 'M';
  exchType: 'C' | 'D';
  scripCode: number;
  qty: number;
  orderType: 'MARKET' | 'LIMIT' | 'SL' | 'SL-M';
  productType: 'INTRADAY' | 'CNC' | 'NRML';
  price?: number;
  triggerPrice?: number;
  remoteOrderId: string;
}

export function cleanFivePaisaBearer(token?: string): string {
  return String(token || '').replace(/^bearer\s+/i, '').trim();
}

export function parseFivePaisaExpiry(raw?: string): string | undefined {
  const s = String(raw || '').trim();
  if (!s || s === '0') return undefined;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  if (/^\d{8}$/.test(s)) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  const dmy = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  const parsed = Date.parse(s);
  if (Number.isFinite(parsed) && parsed > 0) {
    const ist = new Date(parsed + 330 * 60_000);
    const y = ist.getUTCFullYear();
    const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
    const d = String(ist.getUTCDate()).padStart(2, '0');
    if (y >= 2000 && y <= 2100) return `${y}-${m}-${d}`;
  }
  return undefined;
}

/**
 * Parses a 5paisa candle timestamp to UTC epoch milliseconds.
 * Naive ISO timestamps (`YYYY-MM-DDTHH:MM:SS`) are NSE/BSE IST wall-clock times (+05:30).
 */
export function parseFivePaisaIstTimestamp(raw: unknown): number {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return NaN;
    return raw > 1e12 ? raw : raw * 1000;
  }
  const s = String(raw || '').trim();
  if (!s) return NaN;
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return Number.isFinite(n) && n > 0 ? (n > 1e12 ? n : n * 1000) : NaN;
  }
  // If timezone offset (Z or +/-HH:MM) is already present, parse directly.
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    return Date.parse(s);
  }
  // Naive timestamp: treat as IST (+05:30).
  const normalized = s.replace(' ', 'T');
  return Date.parse(`${normalized}+05:30`);
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === ',' && !inQuotes) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

function toScripFromRecord(rec: Record<string, unknown>): FivePaisaScrip | null {
  const get = (...keys: string[]): unknown => {
    for (const k of keys) {
      if (rec[k] !== undefined && rec[k] !== null && rec[k] !== '') return rec[k];
    }
    return undefined;
  };
  const exch = String(get('exch', 'Exch', 'EXCH') ?? '').trim().toUpperCase();
  const exchType = String(get('exchtype', 'ExchType', 'EXCHTYPE') ?? '').trim().toUpperCase();
  if (exch !== 'N' && exch !== 'B' && exch !== 'M') return null;
  if (exchType !== 'C' && exchType !== 'D' && exchType !== 'U') return null;

  const scripCode = Number(get('scripcode', 'Scripcode', 'ScripCode', 'SCRIPCODE'));
  if (!Number.isFinite(scripCode) || scripCode <= 0) return null;

  const name = String(get('name', 'Name', 'NAME', 'Symbol', 'symbol') ?? '').trim().toUpperCase();
  const rootRaw = String(get('root', 'Root', 'ROOT', 'SymbolRoot', 'symbolroot') ?? '').trim().toUpperCase();
  const fullName = String(get('fullname', 'FullName', 'FULLNAME') ?? '').trim().toUpperCase() || undefined;
  const root = rootRaw || (name.split(/\s+/)[0] ?? '');
  const strikeRate = Number(get('strikerate', 'StrikeRate', 'STRIKERATE', 'StrikePrice') ?? 0);
  const cpRaw = String(get('cptype', 'CpType', 'CPTYPE', 'ScripType') ?? '').trim().toUpperCase();
  const cpType = cpRaw === 'CE' || cpRaw === 'PE' ? cpRaw : cpRaw === 'XX' ? 'XX' : '';
  const expiryDate = parseFivePaisaExpiry(String(get('expiry', 'Expiry', 'EXPIRY') ?? ''));
  const lotRaw = Number(get('lotsize', 'LotSize', 'LOTSIZE'));

  return {
    exch,
    exchType,
    scripCode: Math.round(scripCode),
    name,
    root,
    ...(fullName ? { fullName } : {}),
    ...(expiryDate ? { expiryDate } : {}),
    strikeRate: Number.isFinite(strikeRate) ? strikeRate : 0,
    cpType,
    ...(Number.isFinite(lotRaw) && lotRaw > 0 ? { lotSize: Math.round(lotRaw) } : {}),
  };
}

export function parseFivePaisaScripMasterCsv(csv: string): FivePaisaScrip[] {
  const lines = csv.split(/\r?\n/);
  if (lines.length < 2) return [];
  const headerCols = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const idx = (names: string[]): number => {
    for (const n of names) {
      const pos = headerCols.indexOf(n);
      if (pos >= 0) return pos;
    }
    return -1;
  };
  const iExch = idx(['exch']);
  const iExchType = idx(['exchtype']);
  const iCode = idx(['scripcode']);
  const iName = idx(['name', 'symbol']);
  const iRoot = idx(['root', 'symbolroot']);
  const iFull = idx(['fullname']);
  const iExpiry = idx(['expiry']);
  const iStrike = idx(['strikerate', 'strikeprice']);
  const iCp = idx(['cptype', 'scriptype']);
  const iLot = idx(['lotsize']);

  if (iExch < 0 || iExchType < 0 || iCode < 0) return [];

  const out: FivePaisaScrip[] = [];
  for (let r = 1; r < lines.length; r++) {
    const line = lines[r];
    if (!line) continue;
    const cols = splitCsvLine(line);
    const exch = (cols[iExch] ?? '').trim().toUpperCase();
    const exchType = (cols[iExchType] ?? '').trim().toUpperCase();
    // Only cache NSE/BSE Cash & F&O derivatives to keep memory/disk footprint compact
    if ((exch !== 'N' && exch !== 'B') || (exchType !== 'C' && exchType !== 'D')) continue;
    const scripCode = Number(cols[iCode]);
    if (!Number.isFinite(scripCode) || scripCode <= 0) continue;

    const name = (iName >= 0 ? cols[iName] : '').trim().toUpperCase();
    const rootRaw = (iRoot >= 0 ? cols[iRoot] : '').trim().toUpperCase();
    const fullName = iFull >= 0 ? cols[iFull]?.trim().toUpperCase() || undefined : undefined;
    const root = rootRaw || (name.split(/\s+/)[0] ?? '');
    const strikeRate = iStrike >= 0 ? Number(cols[iStrike] || 0) : 0;
    const cpRaw = (iCp >= 0 ? cols[iCp] : '').trim().toUpperCase();
    const cpType = cpRaw === 'CE' || cpRaw === 'PE' ? cpRaw : cpRaw === 'XX' ? 'XX' : '';
    const expiryDate = iExpiry >= 0 ? parseFivePaisaExpiry(cols[iExpiry]) : undefined;
    const lotRaw = iLot >= 0 ? Number(cols[iLot]) : NaN;

    out.push({
      exch,
      exchType,
      scripCode: Math.round(scripCode),
      name,
      root,
      ...(fullName ? { fullName } : {}),
      ...(expiryDate ? { expiryDate } : {}),
      strikeRate: Number.isFinite(strikeRate) ? strikeRate : 0,
      cpType,
      ...(Number.isFinite(lotRaw) && lotRaw > 0 ? { lotSize: Math.round(lotRaw) } : {}),
    });
  }
  return out;
}

export function parseFivePaisaScripMasterPayload(rawText: string): FivePaisaScrip[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object'
        ? (parsed as { data?: unknown[]; ScripMaster?: unknown[]; body?: { ScripMaster?: unknown[] } }).data ??
          (parsed as { ScripMaster?: unknown[] }).ScripMaster ??
          (parsed as { body?: { ScripMaster?: unknown[] } }).body?.ScripMaster ??
          []
        : [];
      if (!Array.isArray(list)) return [];
      const out: FivePaisaScrip[] = [];
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const scrip = toScripFromRecord(item as Record<string, unknown>);
        if (scrip && (scrip.exch === 'N' || scrip.exch === 'B') && (scrip.exchType === 'C' || scrip.exchType === 'D')) {
          out.push(scrip);
        }
      }
      return out;
    } catch {
      return [];
    }
  }
  return parseFivePaisaScripMasterCsv(trimmed);
}

let masterCache: { fetchedAt: number; items: FivePaisaScrip[] } | null = null;
let masterInFlight: Promise<FivePaisaScrip[]> | null = null;

export async function getFivePaisaScripMaster(): Promise<FivePaisaScrip[]> {
  if (masterCache && Date.now() - masterCache.fetchedAt < MASTER_TTL_MS && masterCache.items.length > 0) {
    return masterCache.items;
  }
  try {
    if (fs.existsSync(FIVEPAISA_MASTER_CACHE_FILE)) {
      const stat = fs.statSync(FIVEPAISA_MASTER_CACHE_FILE);
      if (Date.now() - stat.mtimeMs < MASTER_TTL_MS) {
        const parsed = JSON.parse(fs.readFileSync(FIVEPAISA_MASTER_CACHE_FILE, 'utf8')) as FivePaisaScrip[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          masterCache = { fetchedAt: stat.mtimeMs, items: parsed };
          return parsed;
        }
      }
    }
  } catch {}

  if (masterInFlight) return masterInFlight;
  masterInFlight = (async () => {
    try {
      let items: FivePaisaScrip[] = [];
      for (const url of [FIVEPAISA_MASTER_CSV_URL, FIVEPAISA_MASTER_ALL_URL]) {
        try {
          const resp = await fetch(url, { signal: AbortSignal.timeout(18000) });
          if (!resp.ok) continue;
          const text = await resp.text();
          items = parseFivePaisaScripMasterPayload(text);
          if (items.length > 0) break;
        } catch {
          // try next official master endpoint
        }
      }
      if (items.length > 0) {
        masterCache = { fetchedAt: Date.now(), items };
        try {
          fs.mkdirSync(CACHE_DIR, { recursive: true });
          fs.writeFileSync(FIVEPAISA_MASTER_CACHE_FILE, JSON.stringify(items), 'utf8');
        } catch {}
      }
      return items.length > 0 ? items : masterCache?.items ?? [];
    } finally {
      masterInFlight = null;
    }
  })();

  return masterInFlight;
}

export function normalizeFivePaisaUnderlying(raw: string): { code: string; exch: 'N' | 'B' } {
  const clean = raw
    .trim()
    .toUpperCase()
    .replace(/^(NSE|NFO|BSE|BFO):/, '')
    .replace(/-EQ$/, '');
  if (clean === 'NIFTY 50' || clean === 'NIFTY50' || clean === 'NIFTY') return { code: 'NIFTY', exch: 'N' };
  if (clean === 'BANK NIFTY' || clean === 'NIFTY BANK' || clean === 'BANKNIFTY') return { code: 'BANKNIFTY', exch: 'N' };
  if (clean === 'NIFTY FIN SERVICE' || clean === 'FINNIFTY') return { code: 'FINNIFTY', exch: 'N' };
  if (clean === 'NIFTY MIDCAP 100' || clean === 'MIDCPNIFTY') return { code: 'MIDCPNIFTY', exch: 'N' };
  if (clean === 'SENSEX' || clean === 'BSE SENSEX') return { code: 'SENSEX', exch: 'B' };
  return { code: clean.replace(/\s+/g, ''), exch: 'N' };
}

export function matchFivePaisaScrip(
  master: ReadonlyArray<FivePaisaScrip>,
  query: FivePaisaScripQuery,
  todayIstIso?: string
): FivePaisaScrip | null {
  const { code, exch: inferredExch } = normalizeFivePaisaUnderlying(query.underlying);
  const targetExch = query.exch ?? inferredExch;

  if (query.kind === 'EQ' || query.exchType === 'C') {
    const eqPool = master.filter((m) => m.exch === targetExch && m.exchType === 'C');
    const exact = eqPool.find(
      (m) => m.name === code || m.root === code || m.name === `${code}-EQ`
    );
    return exact ?? null;
  }

  const todayKey = todayIstIso || (() => {
    const ist = new Date(Date.now() + 330 * 60_000);
    return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${String(
      ist.getUTCDate()
    ).padStart(2, '0')}`;
  })();

  const foPool = master.filter(
    (m) =>
      m.exch === targetExch &&
      m.exchType === 'D' &&
      (m.root === code || m.name.startsWith(`${code} `))
  );
  if (foPool.length === 0) return null;

  if (query.kind === 'FUT') {
    const futs = foPool
      .filter((m) => m.cpType !== 'CE' && m.cpType !== 'PE')
      .sort((a, b) => (a.expiryDate || '9999-99-99').localeCompare(b.expiryDate || '9999-99-99'));
    if (futs.length === 0) return null;
    const active = futs.filter((f) => !f.expiryDate || f.expiryDate >= todayKey);
    const pool = active.length > 0 ? active : futs;
    if (query.expirySelector === 'NEXT' && pool.length > 1) return pool[1];
    if (query.expiryDate) {
      return (
        pool.find((f) => f.expiryDate === query.expiryDate) ||
        pool.find((f) => f.expiryDate?.slice(0, 7) === query.expiryDate!.slice(0, 7)) ||
        pool[0]
      );
    }
    return pool[0];
  }

  // OPT
  if (!query.optionType || !Number.isFinite(query.strike)) return null;
  const opts = foPool
    .filter(
      (m) =>
        m.cpType === query.optionType &&
        Math.abs(m.strikeRate - query.strike!) < 0.05
    )
    .sort((a, b) => (a.expiryDate || '9999-99-99').localeCompare(b.expiryDate || '9999-99-99'));
  if (opts.length === 0) return null;

  if (query.expiryDate) {
    const exact = opts.find((o) => o.expiryDate === query.expiryDate);
    if (exact) return exact;
  }
  const active = opts.filter((o) => !o.expiryDate || o.expiryDate >= todayKey);
  return active[0] ?? opts[0];
}

export function normalizeFivePaisaCandles(rawCandles: unknown): ChartOhlcvBar[] {
  if (!Array.isArray(rawCandles) || rawCandles.length === 0) return [];
  const dedup = new Map<number, ChartOhlcvBar>();
  for (const row of rawCandles) {
    let ts = NaN;
    let open = NaN;
    let high = NaN;
    let low = NaN;
    let close = NaN;
    let volume = 0;

    if (Array.isArray(row) && row.length >= 5) {
      ts = parseFivePaisaIstTimestamp(row[0]);
      open = Number(row[1]);
      high = Number(row[2]);
      low = Number(row[3]);
      close = Number(row[4]);
      volume = Number(row[5] ?? 0);
    } else if (row && typeof row === 'object') {
      const o = row as Record<string, unknown>;
      ts = parseFivePaisaIstTimestamp(o.Timestamp ?? o.timestamp ?? o.Time ?? o.time ?? o.Date);
      open = Number(o.Open ?? o.open);
      high = Number(o.High ?? o.high);
      low = Number(o.Low ?? o.low);
      close = Number(o.Close ?? o.close);
      volume = Number(o.Volume ?? o.volume ?? 0);
    } else {
      continue;
    }

    if (!Number.isFinite(ts) || !Number.isFinite(close) || close <= 0) continue;
    const safeOpen = Number.isFinite(open) && open > 0 ? open : close;
    const safeHigh = Number.isFinite(high) && high > 0 ? Math.max(high, safeOpen, close) : Math.max(safeOpen, close);
    const safeLow = Number.isFinite(low) && low > 0 ? Math.min(low, safeOpen, close) : Math.min(safeOpen, close);
    dedup.set(ts, {
      timestamp: ts,
      open: Math.round(safeOpen * 100) / 100,
      high: Math.round(safeHigh * 100) / 100,
      low: Math.round(safeLow * 100) / 100,
      close: Math.round(close * 100) / 100,
      volume: Number.isFinite(volume) && volume >= 0 ? Math.round(volume) : 0,
    });
  }
  return Array.from(dedup.values()).sort((a, b) => a.timestamp - b.timestamp);
}

function toIstDateKey(ms: number): string {
  const ist = new Date(ms + 330 * 60_000);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${String(
    ist.getUTCDate()
  ).padStart(2, '0')}`;
}

export function mapIntervalToFivePaisa(interval: ChartInterval): {
  unit: '1m' | '5m' | '10m' | '15m' | '30m' | '60m' | '1d';
  bucketMinutes?: number;
  aggregateTo?: 'week' | 'month';
  isIntraday: boolean;
} {
  if (interval === '1m') return { unit: '1m', isIntraday: true };
  if (interval === '3m') return { unit: '1m', bucketMinutes: 3, isIntraday: true };
  if (interval === '5m') return { unit: '5m', isIntraday: true };
  if (interval === '15m') return { unit: '15m', isIntraday: true };
  if (interval === '30m') return { unit: '30m', isIntraday: true };
  if (interval === '75m') return { unit: '15m', bucketMinutes: 75, isIntraday: true };
  if (interval === '1h') return { unit: '60m', isIntraday: true };
  if (interval === '2h') return { unit: '60m', bucketMinutes: 120, isIntraday: true };
  if (interval === '4h') return { unit: '60m', bucketMinutes: 240, isIntraday: true };
  if (interval === '1w') return { unit: '1d', aggregateTo: 'week', isIntraday: false };
  if (interval === '1M') return { unit: '1d', aggregateTo: 'month', isIntraday: false };
  return { unit: '1d', isIntraday: false };
}

export async function fetchFivePaisaHistoricalBars(params: {
  exch: 'N' | 'B' | 'M';
  exchType: 'C' | 'D';
  scripCode: number;
  brokerSymbol: string;
  interval: ChartInterval;
  range: string;
  accessToken: string;
  fromDate?: string;
  toDate?: string;
}): Promise<{ bars: ChartOhlcvBar[]; brokerSymbol: string; diagnostic?: FivePaisaFetchDiagnostic }> {
  const bearer = cleanFivePaisaBearer(params.accessToken);
  if (!bearer) {
    return {
      bars: [],
      brokerSymbol: params.brokerSymbol,
      diagnostic: { error: '5paisa JWT Access Token is missing', isAuthError: true },
    };
  }

  const spec = mapIntervalToFivePaisa(params.interval);
  const daysBack = spec.isIntraday
    ? params.range === '1d'
      ? 4
      : params.range === '5d'
      ? 8
      : params.range === '59d'
      ? 59
      : 28
    : params.range === '3mo'
    ? 95
    : params.range === '6mo'
    ? 190
    : params.range === '2y'
    ? 730
    : 365;

  const toDate =
    params.toDate && /^\d{4}-\d{2}-\d{2}$/.test(params.toDate)
      ? params.toDate
      : toIstDateKey(Date.now());
  const fromDate =
    params.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(params.fromDate)
      ? params.fromDate
      : toIstDateKey(Date.now() - daysBack * 86_400_000);

  const exchTypePath = params.exchType.toLowerCase();
  const url = `${FIVEPAISA_HIST_BASE}/${params.exch}/${exchTypePath}/${params.scripCode}/${spec.unit}?from=${encodeURIComponent(
    fromDate
  )}&end=${encodeURIComponent(toDate)}`;

  try {
    const resp = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `bearer ${bearer}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!resp.ok) {
      if (resp.status === 429) {
        brokerTrafficController.record429('FIVEPAISA', '5paisa historical API HTTP 429.');
      }
      return {
        bars: [],
        brokerSymbol: params.brokerSymbol,
        diagnostic: {
          httpStatus: resp.status,
          error: `5paisa HTTP ${resp.status}`,
          isAuthError: resp.status === 401 || resp.status === 403,
          isRateLimit: resp.status === 429,
        },
      };
    }

    const json = (await resp.json().catch(() => null)) as {
      status?: string;
      message?: string;
      data?: { candles?: unknown };
    } | null;

    if (!json || (json.status && String(json.status).toLowerCase() !== 'success')) {
      return {
        bars: [],
        brokerSymbol: params.brokerSymbol,
        diagnostic: {
          error: json?.message ? `5paisa: ${json.message}` : '5paisa returned non-success status',
        },
      };
    }

    let bars = normalizeFivePaisaCandles(json.data?.candles);
    if (bars.length === 0) {
      return {
        bars: [],
        brokerSymbol: params.brokerSymbol,
        diagnostic: { isEmpty: true },
      };
    }

    const resampleSpec = getResampleFetchSpec(params.interval);
    if (spec.bucketMinutes) {
      bars = resampleOhlcvBars(bars, spec.bucketMinutes);
    } else if (resampleSpec && resampleSpec.bucketMinutes && spec.isIntraday) {
      bars = resampleOhlcvBars(bars, resampleSpec.bucketMinutes);
    }
    if (spec.aggregateTo) {
      bars = aggregateDailyBarsToPeriod(bars, spec.aggregateTo);
    }

    return { bars, brokerSymbol: params.brokerSymbol };
  } catch (err) {
    return {
      bars: [],
      brokerSymbol: params.brokerSymbol,
      diagnostic: {
        error: err instanceof Error ? err.message : '5paisa historical request failed',
      },
    };
  }
}

export async function fetchFivePaisaSpotCandles(
  symbol: string,
  interval: ChartInterval,
  range: string,
  accessToken: string,
  explicitDates?: { fromDate?: string; toDate?: string }
): Promise<ChartOhlcvBar[] | null> {
  const master = await getFivePaisaScripMaster();
  if (master.length === 0) return null;
  const scrip = matchFivePaisaScrip(master, {
    exchType: 'C',
    underlying: symbol,
    kind: 'EQ',
  });
  if (!scrip) return null;
  const res = await fetchFivePaisaHistoricalBars({
    exch: scrip.exch as 'N' | 'B' | 'M',
    exchType: 'C',
    scripCode: scrip.scripCode,
    brokerSymbol: scrip.name || symbol,
    interval,
    range,
    accessToken,
    fromDate: explicitDates?.fromDate,
    toDate: explicitDates?.toDate,
  });
  return res.bars.length > 0 ? res.bars : null;
}

export async function exchangeFivePaisaRequestToken(params: {
  appKey: string;
  encryKey: string;
  userId: string;
  requestToken: string;
}): Promise<{
  success: boolean;
  accessToken?: string;
  clientCode?: string;
  clientName?: string;
  error?: string;
}> {
  const appKey = params.appKey.trim();
  const encryKey = params.encryKey.trim();
  const userId = params.userId.trim();
  const requestToken = params.requestToken.trim();
  if (!appKey || !encryKey || !userId || !requestToken) {
    return {
      success: false,
      error: '5paisa App Key, Encryption Key, User ID, and Request Token are all required.',
    };
  }

  try {
    const resp = await fetch(`${FIVEPAISA_API_BASE}/GetAccessToken`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        head: { Key: appKey },
        body: {
          RequestToken: requestToken,
          EncryKey: encryKey,
          UserId: userId,
        },
      }),
      signal: AbortSignal.timeout(8000),
    });
    const json = (await resp.json().catch(() => null)) as {
      head?: {
        status?: string | number;
        Status?: string | number;
        statusDescription?: string;
        StatusDescription?: string;
        responseCode?: string;
      };
      body?: {
        AccessToken?: string;
        accessToken?: string;
        ClientCode?: string;
        clientCode?: string;
        ClientName?: string;
        clientName?: string;
        Message?: string;
        message?: string;
      };
    } | null;

    const accessToken = String(json?.body?.AccessToken ?? json?.body?.accessToken ?? '').trim();
    const rawStatus = json?.head?.status ?? json?.head?.Status;
    const headOk = rawStatus === undefined || rawStatus === null || String(rawStatus) === '' || String(rawStatus) === '0';
    if (!resp.ok || !headOk || !accessToken) {
      const rawMsg = String(
        json?.body?.Message ??
          json?.body?.message ??
          json?.head?.statusDescription ??
          json?.head?.StatusDescription ??
          ''
      ).trim();
      const safeMsg =
        rawMsg && rawMsg.toLowerCase() !== 'success'
          ? rawMsg
          : `5paisa token exchange failed (HTTP ${resp.status}, status=${String(rawStatus ?? 'none')}, hasToken=${Boolean(accessToken)}). Check App Key / Encryption Key / User ID / RequestToken.`;
      console.warn(
        `[5paisa] GetAccessToken failed: http=${resp.status} status=${String(rawStatus ?? 'none')} hasToken=${Boolean(accessToken)} msg=${rawMsg || 'none'}`
      );
      return {
        success: false,
        error: safeMsg,
      };
    }
    return {
      success: true,
      accessToken,
      clientCode: String(json?.body?.ClientCode ?? json?.body?.clientCode ?? ''),
      clientName: String(json?.body?.ClientName ?? json?.body?.clientName ?? ''),
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : '5paisa token exchange request failed.',
    };
  }
}

export async function verifyFivePaisaConnection(params: {
  appKey: string;
  accessToken: string;
  clientCode: string;
}): Promise<{ success: boolean; message?: string; error?: string }> {
  const bearer = cleanFivePaisaBearer(params.accessToken);
  const clientCode = params.clientCode.trim();

  if (!bearer) {
    return {
      success: false,
      error: 'Provide your daily 5paisa JWT Access Token (or exchange a Request Token below).',
    };
  }

  // Verify using the read-only Market Data API (never touches trading/margin/order endpoints)
  const toDate = toIstDateKey(Date.now());
  const fromDate = toIstDateKey(Date.now() - 10 * 86_400_000);
  const probeUrl = `${FIVEPAISA_HIST_BASE}/N/c/2885/1d?from=${encodeURIComponent(
    fromDate
  )}&end=${encodeURIComponent(toDate)}`;

  try {
    const resp = await fetch(probeUrl, {
      method: 'GET',
      headers: {
        Authorization: `bearer ${bearer}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(7000),
    });
    const json = (await resp.json().catch(() => null)) as {
      status?: string;
      message?: string;
      data?: { candles?: unknown };
    } | null;

    if (resp.ok && json && String(json.status ?? '').toLowerCase() !== 'error') {
      const suffix = clientCode ? ` (${clientCode})` : '';
      return {
        success: true,
        message: `5paisa Data API (read-only) verified${suffix}. Live order placement is disabled.`,
      };
    }

    const detail = json?.message || `HTTP ${resp.status}`;
    return {
      success: false,
      error: `5paisa Data API rejected token: ${detail}. Daily JWT Access Tokens expire at 11:59 PM IST.`,
    };
  } catch {
    return {
      success: false,
      error: '5paisa Data API gateway unreachable right now. Check token/network.',
    };
  }
}

export function buildFivePaisaPlaceOrderBody(input: FivePaisaOrderPayloadInput): {
  head: { Key: string };
  body: {
    ClientCode: string;
    OrderType: 'B' | 'S';
    Exchange: 'N' | 'B' | 'M';
    ExchangeType: 'C' | 'D';
    ScripCode: number;
    ScripData: string;
    Qty: number;
    Price: number;
    IsIntraday: boolean;
    DisQty: number;
    StopLossPrice: number;
    AHPlaced: 'N';
    isMTF: false;
    RemoteOrderID: string;
  };
} {
  const isMarketLike = input.orderType === 'MARKET' || input.orderType === 'SL-M';
  const isStopLike = input.orderType === 'SL' || input.orderType === 'SL-M';
  return {
    head: { Key: input.appKey.trim() },
    body: {
      ClientCode: input.clientCode.trim(),
      OrderType: input.side === 'SELL' ? 'S' : 'B',
      Exchange: input.exch,
      ExchangeType: input.exchType,
      ScripCode: Math.round(input.scripCode),
      ScripData: '',
      Qty: Math.max(1, Math.round(input.qty)),
      Price: isMarketLike ? 0 : Number((input.price ?? 0).toFixed(2)),
      IsIntraday: input.productType === 'INTRADAY',
      DisQty: 0,
      StopLossPrice: isStopLike ? Number((input.triggerPrice ?? 0).toFixed(2)) : 0,
      AHPlaced: 'N',
      isMTF: false,
      RemoteOrderID: input.remoteOrderId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20) || `IND_${Date.now()}`,
    },
  };
}

export async function placeFivePaisaOrder(params: {
  creds: { appKey: string; accessToken: string; clientCode: string };
  payload: Omit<FivePaisaOrderPayloadInput, 'appKey' | 'clientCode'>;
}): Promise<{ ok: boolean; orderId?: string; message: string; raw?: unknown }> {
  const bearer = cleanFivePaisaBearer(params.creds.accessToken);
  if (!bearer || !params.creds.appKey.trim() || !params.creds.clientCode.trim()) {
    return { ok: false, message: '5paisa App Key, Client Code, and JWT Access Token are required.' };
  }
  const reqBody = buildFivePaisaPlaceOrderBody({
    ...params.payload,
    appKey: params.creds.appKey,
    clientCode: params.creds.clientCode,
  });

  try {
    const resp = await fetch(`${FIVEPAISA_API_BASE}/V1/PlaceOrderRequest`, {
      method: 'POST',
      headers: {
        Authorization: `bearer ${bearer}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(reqBody),
      signal: AbortSignal.timeout(8000),
    });
    const json = (await resp.json().catch(() => null)) as {
      head?: { status?: string | number; statusDescription?: string };
      body?: {
        Status?: number;
        Message?: string;
        BrokerOrderID?: string | number;
        ExchOrderID?: string | number;
      };
    } | null;

    const ok =
      resp.ok &&
      (json?.body?.Status === 0 || String(json?.head?.status ?? '') === '0') &&
      Boolean(json?.body?.BrokerOrderID || json?.body?.Message?.toLowerCase().includes('success'));

    if (!ok) {
      return {
        ok: false,
        message:
          json?.body?.Message ||
          json?.head?.statusDescription ||
          `5paisa order rejected (HTTP ${resp.status}).`,
        raw: json,
      };
    }
    return {
      ok: true,
      orderId: json?.body?.BrokerOrderID ? String(json.body.BrokerOrderID) : undefined,
      message: json?.body?.Message || '5paisa order placed',
      raw: json,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : '5paisa order request failed.',
    };
  }
}

export async function fetchFivePaisaOrderBook(creds: {
  appKey: string;
  accessToken: string;
  clientCode: string;
}): Promise<{
  ok: boolean;
  orders: Array<{
    orderId: string;
    symbol: string;
    side: string;
    qty: number;
    status: string;
    price: number;
    product: string;
  }>;
  error?: string;
}> {
  const bearer = cleanFivePaisaBearer(creds.accessToken);
  if (!bearer || !creds.appKey.trim() || !creds.clientCode.trim()) {
    return { ok: false, orders: [], error: '5paisa App Key, Client Code, and JWT Access Token required.' };
  }
  try {
    const resp = await fetch(`${FIVEPAISA_API_BASE}/V4/OrderBook`, {
      method: 'POST',
      headers: {
        Authorization: `bearer ${bearer}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        head: { Key: creds.appKey.trim() },
        body: { ClientCode: creds.clientCode.trim() },
      }),
      signal: AbortSignal.timeout(7000),
    });
    const json = (await resp.json().catch(() => null)) as {
      body?: { OrderBookDetail?: Array<Record<string, unknown>>; Message?: string };
    } | null;
    if (!resp.ok) {
      return { ok: false, orders: [], error: `5paisa order book error (${resp.status})` };
    }
    const rawList = Array.isArray(json?.body?.OrderBookDetail) ? json!.body!.OrderBookDetail! : [];
    const orders = rawList.map((o) => ({
      orderId: String(o.BrokerOrderID ?? o.RemoteOrderID ?? ''),
      symbol: String(o.ScripName ?? o.ScripCode ?? ''),
      side: String(o.OrderType ?? '').toUpperCase() === 'S' ? 'SELL' : 'BUY',
      qty: Number(o.Qty ?? 0),
      status: String(o.Status ?? o.OrderStatus ?? ''),
      price: Number(o.AveragePrice ?? o.Rate ?? 0),
      product: o.DelvIntra === 'I' ? 'INTRADAY' : 'DELIVERY',
    }));
    return { ok: true, orders };
  } catch (err) {
    return {
      ok: false,
      orders: [],
      error: err instanceof Error ? err.message : 'Failed to load 5paisa order book.',
    };
  }
}

export async function fetchFivePaisaPortfolio(creds: {
  appKey: string;
  accessToken: string;
  clientCode: string;
}): Promise<{
  ok: boolean;
  items: Array<{
    ticker: string;
    qty: number;
    avgPrice: number;
    ltp: number;
    pnl: number;
    source: 'HOLDING' | 'POSITION';
  }>;
  error?: string;
}> {
  const bearer = cleanFivePaisaBearer(creds.accessToken);
  if (!bearer || !creds.appKey.trim() || !creds.clientCode.trim()) {
    return { ok: false, items: [], error: '5paisa App Key, Client Code, and JWT Access Token are required.' };
  }
  const headers = {
    Authorization: `bearer ${bearer}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  const body = JSON.stringify({
    head: { Key: creds.appKey.trim() },
    body: { ClientCode: creds.clientCode.trim() },
  });

  try {
    const [holdResp, posResp] = await Promise.all([
      fetch(`${FIVEPAISA_API_BASE}/V3/Holding`, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(7000),
      }),
      fetch(`${FIVEPAISA_API_BASE}/V3/NetPositionNetWise`, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(7000),
      }),
    ]);

    if (!holdResp.ok && !posResp.ok) {
      return { ok: false, items: [], error: '5paisa session expired or invalid.' };
    }

    const holdJson = (await holdResp.json().catch(() => null)) as {
      body?: { Data?: Array<Record<string, unknown>> };
    } | null;
    const posJson = (await posResp.json().catch(() => null)) as {
      body?: { NetPositionDetail?: Array<Record<string, unknown>> };
    } | null;

    const holdings = (Array.isArray(holdJson?.body?.Data) ? holdJson!.body!.Data! : []).map((h) => {
      const qty = Number(h.Quantity ?? h.PoolQty ?? 0);
      const avg = Number(h.AvgRate ?? 0);
      const ltp = Number(h.CurrentPrice ?? h.LTP ?? 0);
      return {
        ticker: String(h.Symbol ?? h.ScripName ?? '').trim().toUpperCase(),
        qty,
        avgPrice: avg,
        ltp,
        pnl: Number((ltp - avg) * qty),
        source: 'HOLDING' as const,
      };
    });

    const positions = (Array.isArray(posJson?.body?.NetPositionDetail)
      ? posJson!.body!.NetPositionDetail!
      : []
    ).map((p) => ({
      ticker: String(p.ScripName ?? '').trim().toUpperCase(),
      qty: Number(p.NetQty ?? 0),
      avgPrice: Number(p.NetRate ?? 0),
      ltp: Number(p.LTP ?? 0),
      pnl: Number(p.RealizedProfit ?? 0) + Number(p.UnrealizedProfit ?? 0),
      source: 'POSITION' as const,
    }));

    return {
      ok: true,
      items: [...holdings, ...positions].filter((x) => x.ticker && x.qty !== 0),
    };
  } catch (err) {
    return {
      ok: false,
      items: [],
      error: err instanceof Error ? err.message : 'Failed to fetch 5paisa portfolio.',
    };
  }
}

export async function panicSquareOffFivePaisaPositions(creds: {
  appKey: string;
  accessToken: string;
  clientCode: string;
}): Promise<{ ok: boolean; closedCount: number; message: string }> {
  const bearer = cleanFivePaisaBearer(creds.accessToken);
  if (!bearer || !creds.appKey.trim() || !creds.clientCode.trim()) {
    return { ok: false, closedCount: 0, message: '5paisa credentials missing for panic exit.' };
  }
  try {
    const resp = await fetch(`${FIVEPAISA_API_BASE}/V3/NetPositionNetWise`, {
      method: 'POST',
      headers: {
        Authorization: `bearer ${bearer}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        head: { Key: creds.appKey.trim() },
        body: { ClientCode: creds.clientCode.trim() },
      }),
      signal: AbortSignal.timeout(7000),
    });
    const json = (await resp.json().catch(() => null)) as {
      body?: { NetPositionDetail?: Array<Record<string, unknown>> };
    } | null;
    if (!resp.ok) {
      return { ok: false, closedCount: 0, message: `5paisa positions fetch failed (HTTP ${resp.status}).` };
    }
    const open = (Array.isArray(json?.body?.NetPositionDetail) ? json!.body!.NetPositionDetail! : []).filter(
      (p) => Number(p.NetQty ?? 0) !== 0 && Number(p.ScripCode ?? 0) > 0
    );
    let closedCount = 0;
    for (const pos of open) {
      const netQty = Number(pos.NetQty ?? 0);
      const exchRaw = String(pos.Exch ?? 'N').toUpperCase();
      const exch: 'N' | 'B' | 'M' = exchRaw === 'B' ? 'B' : exchRaw === 'M' ? 'M' : 'N';
      const exchType: 'C' | 'D' = String(pos.ExchType ?? 'C').toUpperCase() === 'D' ? 'D' : 'C';
      const res = await placeFivePaisaOrder({
        creds,
        payload: {
          side: netQty > 0 ? 'SELL' : 'BUY',
          exch,
          exchType,
          scripCode: Number(pos.ScripCode),
          qty: Math.abs(Math.round(netQty)),
          orderType: 'MARKET',
          productType: exchType === 'D' ? 'NRML' : 'INTRADAY',
          remoteOrderId: `PANIC_${Date.now().toString(36)}_${closedCount}`,
        },
      });
      if (res.ok) closedCount++;
    }
    return {
      ok: closedCount === open.length,
      closedCount,
      message:
        open.length === 0
          ? 'No open 5paisa positions to square off.'
          : `5paisa panic exit dispatched (${closedCount}/${open.length} positions).`,
    };
  } catch (err) {
    return {
      ok: false,
      closedCount: 0,
      message: err instanceof Error ? err.message : '5paisa panic square-off failed.',
    };
  }
}
