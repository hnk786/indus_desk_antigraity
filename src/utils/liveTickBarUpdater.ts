import type { ChartInterval, ChartOhlcvBar } from '../types/market.ts';

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const NSE_OPEN_MINUTE = 9 * 60 + 15; // 09:15 IST

export interface LiveTickPayload {
  symbol: string; // canonical desk symbol (e.g. 'RELIANCE', 'NIFTY 50')
  brokerSymbol?: string; // raw broker symbol (e.g. 'NSE:RELIANCE-EQ')
  ltp: number;
  changeAbs?: number;
  changePct?: number;
  prevClose?: number;
  open?: number;
  high?: number;
  low?: number;
  volume?: number; // cumulative day volume from Fyers vol_traded_today
  timestampMs: number;
}

const INDEX_ALIAS_TO_CANONICAL: Record<string, string> = {
  NIFTY: 'NIFTY 50',
  NIFTY50: 'NIFTY 50',
  'NIFTY 50': 'NIFTY 50',
  BANKNIFTY: 'BANK NIFTY',
  NIFTYBANK: 'BANK NIFTY',
  'BANK NIFTY': 'BANK NIFTY',
  'NIFTY BANK': 'BANK NIFTY',
  FINNIFTY: 'NIFTY FIN SERVICE',
  'NIFTY FIN SERVICE': 'NIFTY FIN SERVICE',
  NIFTYFINSERVICE: 'NIFTY FIN SERVICE',
  MIDCPNIFTY: 'NIFTY MIDCAP 100',
  'NIFTY MID SELECT': 'NIFTY MIDCAP 100',
  'NIFTY MIDCAP 100': 'NIFTY MIDCAP 100',
  NIFTYMIDCAP100: 'NIFTY MIDCAP 100',
  SENSEX: 'SENSEX',
  'BSE SENSEX': 'SENSEX',
  INDIAVIX: 'INDIA VIX',
  'INDIA VIX': 'INDIA VIX',
  NIFTYIT: 'NIFTY IT',
  'NIFTY IT': 'NIFTY IT',
  NIFTYPHARMA: 'NIFTY PHARMA',
  'NIFTY PHARMA': 'NIFTY PHARMA',
  NIFTYAUTO: 'NIFTY AUTO',
  'NIFTY AUTO': 'NIFTY AUTO',
  NIFTYMETAL: 'NIFTY METAL',
  'NIFTY METAL': 'NIFTY METAL',
  NIFTYFMCG: 'NIFTY FMCG',
  'NIFTY FMCG': 'NIFTY FMCG',
  NIFTYENERGY: 'NIFTY ENERGY',
  'NIFTY ENERGY': 'NIFTY ENERGY',
  NIFTYPSUBANK: 'NIFTY PSU BANK',
  'NIFTY PSU BANK': 'NIFTY PSU BANK',
  NIFTYNEXT50: 'NIFTY NEXT 50',
  NIFTYNXT50: 'NIFTY NEXT 50',
  'NIFTY NEXT 50': 'NIFTY NEXT 50',
  NIFTY100: 'NIFTY 100',
  'NIFTY 100': 'NIFTY 100',
  NIFTY200: 'NIFTY 200',
  'NIFTY 200': 'NIFTY 200',
  NIFTY500: 'NIFTY 500',
  'NIFTY 500': 'NIFTY 500',
};

const CANONICAL_TO_FYERS_WS: Record<string, string> = {
  'NIFTY 50': 'NSE:NIFTY50-INDEX',
  NIFTY: 'NSE:NIFTY50-INDEX',
  NIFTY50: 'NSE:NIFTY50-INDEX',
  'BANK NIFTY': 'NSE:NIFTYBANK-INDEX',
  BANKNIFTY: 'NSE:NIFTYBANK-INDEX',
  'NIFTY BANK': 'NSE:NIFTYBANK-INDEX',
  'NIFTY FIN SERVICE': 'NSE:FINNIFTY-INDEX',
  FINNIFTY: 'NSE:FINNIFTY-INDEX',
  'NIFTY MIDCAP 100': 'NSE:NIFTYMIDCAP100-INDEX',
  'NIFTY MID SELECT': 'NSE:MIDCPNIFTY-INDEX',
  MIDCPNIFTY: 'NSE:MIDCPNIFTY-INDEX',
  'NIFTY MIDCAP 50': 'NSE:NIFTYMIDCAP50-INDEX',
  SENSEX: 'BSE:SENSEX-INDEX',
  'BSE SENSEX': 'BSE:SENSEX-INDEX',
  'INDIA VIX': 'NSE:INDIAVIX-INDEX',
  INDIAVIX: 'NSE:INDIAVIX-INDEX',
  'NIFTY IT': 'NSE:NIFTYIT-INDEX',
  'NIFTY AUTO': 'NSE:NIFTYAUTO-INDEX',
  'NIFTY PHARMA': 'NSE:NIFTYPHARMA-INDEX',
  'NIFTY METAL': 'NSE:NIFTYMETAL-INDEX',
  'NIFTY FMCG': 'NSE:NIFTYFMCG-INDEX',
  'NIFTY ENERGY': 'NSE:NIFTYENERGY-INDEX',
  'NIFTY PSU BANK': 'NSE:NIFTYPSUBANK-INDEX',
  'NIFTY INFRA': 'NSE:NIFTYINFRA-INDEX',
  'NIFTY REALTY': 'NSE:NIFTYREALTY-INDEX',
  'NIFTY MEDIA': 'NSE:NIFTYMEDIA-INDEX',
  'NIFTY PSE': 'NSE:NIFTYPSE-INDEX',
  'NIFTY MNC': 'NSE:NIFTYMNC-INDEX',
  'NIFTY CONSUMPTION': 'NSE:NIFTYCONSUMPTION-INDEX',
  'NIFTY 100': 'NSE:NIFTY100-INDEX',
  'NIFTY 200': 'NSE:NIFTY200-INDEX',
  'NIFTY 500': 'NSE:NIFTY500-INDEX',
};

export function normalizeBrokerTickSymbol(rawSymbol: string): string {
  const upper = rawSymbol.trim().toUpperCase();
  if (!upper) return '';

  // Strip exchange prefixes and standard equity/index suffixes
  const stripped = upper
    .replace(/^(NSE|BSE|MCX|NFO|BFO):/, '')
    .replace(/-(EQ|BE|BZ|BL|SM|ST|INDEX|A|B)$/, '')
    .replace(/\.(NS|BO)$/, '')
    .trim();

  const alias =
    INDEX_ALIAS_TO_CANONICAL[stripped] ||
    INDEX_ALIAS_TO_CANONICAL[stripped.replace(/\s+/g, '')];
  if (alias) return alias;

  return stripped;
}

export interface ParsedVirtualFnoSymbol {
  kind: 'FUT' | 'OPT' | 'STRADDLE';
  underlying: string;
  expirySelector: string; // 'NEAR' | 'NEXT' | 'YYYY-MM-DD'
  strike?: number;
  optionType?: 'CE' | 'PE';
}

export function isVirtualFnoSymbol(symbolOrTicker: string): boolean {
  const s = symbolOrTicker.trim().toUpperCase();
  return /^(FUT|OPT|STRADDLE):[^:]+:/.test(s);
}

export function parseVirtualFnoSymbol(raw: string): ParsedVirtualFnoSymbol | null {
  const s = raw.trim().toUpperCase();
  const parts = s.split(':');
  if (parts.length < 3) return null;
  const kind = parts[0];
  const underlying = normalizeBrokerTickSymbol(parts[1] || '');
  if (!underlying) return null;

  if (kind === 'FUT') {
    const expirySelector = parts[2] || 'NEAR';
    return { kind: 'FUT', underlying, expirySelector };
  }
  if (kind === 'OPT' && parts.length >= 5) {
    const expirySelector = parts[2] || '';
    const strike = Number(parts[3]);
    const optionType = parts[4] === 'PE' ? 'PE' : parts[4] === 'CE' ? 'CE' : undefined;
    if (!Number.isFinite(strike) || strike <= 0 || !optionType) return null;
    return { kind: 'OPT', underlying, expirySelector, strike, optionType };
  }
  if (kind === 'STRADDLE' && parts.length >= 4) {
    const expirySelector = parts[2] || '';
    const strike = Number(parts[3]);
    if (!Number.isFinite(strike) || strike <= 0) return null;
    return { kind: 'STRADDLE', underlying, expirySelector, strike };
  }
  return null;
}

export function makeNearFuturesSymbol(underlying: string): string {
  return `FUT:${normalizeBrokerTickSymbol(underlying)}:NEAR`;
}

export function makeNextFuturesSymbol(underlying: string): string {
  return `FUT:${normalizeBrokerTickSymbol(underlying)}:NEXT`;
}

export function makeOptionContractSymbol(
  underlying: string,
  expiryIso: string,
  strike: number,
  optionType: 'CE' | 'PE'
): string {
  const k = Number.isInteger(strike) ? String(strike) : Number(strike.toFixed(2)).toString();
  return `OPT:${normalizeBrokerTickSymbol(underlying)}:${expiryIso}:${k}:${optionType}`;
}

export function makeStraddleSymbol(underlying: string, expiryIso: string, strike: number): string {
  const k = Number.isInteger(strike) ? String(strike) : Number(strike.toFixed(2)).toString();
  return `STRADDLE:${normalizeBrokerTickSymbol(underlying)}:${expiryIso}:${k}`;
}

export function extractUnderlyingFromAnySymbol(symbolOrTicker: string): string {
  const virtual = parseVirtualFnoSymbol(symbolOrTicker);
  if (virtual) return virtual.underlying;

  const s = symbolOrTicker.trim().toUpperCase().replace(/^(NSE|NFO|BSE|BFO|MCX):/, '');
  const rawMatch = s.match(/^([A-Z&-]+?)\d{2}(?:[A-Z]{3}|\d{2}|[A-Z]\d{2})(?:FUT|[\d.]+(?:CE|PE))$/);
  if (rawMatch?.[1]) {
    return normalizeBrokerTickSymbol(rawMatch[1]);
  }
  return normalizeBrokerTickSymbol(symbolOrTicker);
}

export function formatCompactFnoSymbolLabel(symbolOrTicker: string): string {
  const virtual = parseVirtualFnoSymbol(symbolOrTicker);
  if (virtual) {
    if (virtual.kind === 'FUT') {
      const expTag =
        virtual.expirySelector === 'NEAR'
          ? 'NEAR FUT'
          : virtual.expirySelector === 'NEXT'
          ? 'NEXT FUT'
          : `${virtual.expirySelector.slice(5)} FUT`;
      return `${virtual.underlying} ${expTag}`;
    }
    if (virtual.kind === 'OPT') {
      const expTag = virtual.expirySelector ? virtual.expirySelector.slice(5) : '';
      return `${virtual.underlying} ${virtual.strike} ${virtual.optionType} (${expTag})`;
    }
    const expTag = virtual.expirySelector ? virtual.expirySelector.slice(5) : '';
    return `${virtual.underlying} ${virtual.strike} STRADDLE (${expTag})`;
  }
  return symbolOrTicker.replace(/^(NSE|BSE|NFO|BFO):/, '');
}

export function isFnoContractSymbol(symbolOrTicker: string): boolean {
  if (isVirtualFnoSymbol(symbolOrTicker)) return true;
  const s = symbolOrTicker.trim().toUpperCase().replace(/^(NSE|NFO|BSE|BFO|MCX):/, '');
  return /\d+(FUT|CE|PE)$/.test(s);
}

export function toCanonicalFyersWsSymbol(symbolOrTicker: string): string | null {
  const trimmed = symbolOrTicker.trim().toUpperCase();
  if (!trimmed) return null;

  // Virtual F&O symbols are resolved on the backend to broker-native tickers before WS subscription
  if (isVirtualFnoSymbol(trimmed)) {
    return null;
  }

  // Already a Fyers-qualified symbol
  if (/^(NSE|BSE|MCX):[A-Z0-9&._\-\s]+$/.test(trimmed)) {
    return trimmed;
  }

  // Bare NSE F&O contract (e.g. NIFTY26DEC24500CE, RELIANCE26DECFUT)
  if (isFnoContractSymbol(trimmed)) {
    return `NSE:${trimmed}`;
  }

  // Skip global FX/commodities that Fyers equities/indices socket cannot subscribe to
  if (trimmed === 'USD/INR' || trimmed === 'BRENT' || trimmed === 'GOLD' || trimmed.includes('=')) {
    return null;
  }

  const normalized = normalizeBrokerTickSymbol(trimmed);
  if (CANONICAL_TO_FYERS_WS[normalized]) {
    return CANONICAL_TO_FYERS_WS[normalized];
  }
  if (CANONICAL_TO_FYERS_WS[trimmed]) {
    return CANONICAL_TO_FYERS_WS[trimmed];
  }

  // Standard NSE cash equity
  return `NSE:${normalized}-EQ`;
}

export function buildFyersWsSymbolList(params: {
  prioritySymbols?: ReadonlyArray<string>;
  watchlistSymbols?: ReadonlyArray<string>;
  universeSymbols?: ReadonlyArray<string>;
  maxCount?: number;
}): string[] {
  // Fyers Standard Plan enforces a hard 100-symbol WebSocket limit; default to 95 for safety
  const maxCount = Math.max(1, Math.min(95, params.maxCount ?? 95));
  const out: string[] = [];
  const seen = new Set<string>();

  const pushSym = (raw: string) => {
    if (out.length >= maxCount) return;
    const fyersSym = toCanonicalFyersWsSymbol(raw);
    if (!fyersSym || seen.has(fyersSym)) return;
    seen.add(fyersSym);
    out.push(fyersSym);
  };

  // Active chart panes first so open charts ALWAYS get real-time WebSocket ticks
  for (const s of params.prioritySymbols ?? []) pushSym(s);

  // Core benchmark indices next
  pushSym('NIFTY 50');
  pushSym('BANK NIFTY');
  pushSym('NIFTY FIN SERVICE');
  pushSym('NIFTY MIDCAP 100');
  pushSym('SENSEX');
  pushSym('INDIA VIX');

  for (const s of params.watchlistSymbols ?? []) pushSym(s);
  for (const s of params.universeSymbols ?? []) pushSym(s);

  return out;
}

export function getIntervalBucketMinutes(interval: ChartInterval): number | null {
  switch (interval) {
    case '1m':
      return 1;
    case '3m':
      return 3;
    case '5m':
      return 5;
    case '15m':
      return 15;
    case '30m':
      return 30;
    case '75m':
      return 75;
    case '1h':
      return 60;
    case '2h':
      return 120;
    case '4h':
      return 240;
    default:
      return null;
  }
}

function getIstParts(timestampMs: number): {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  dayStartIstMs: number;
  dateKey: string; // YYYY-MM-DD
  monthKey: string; // YYYY-MM
  isoWeekKey: string; // YYYY-Www
} {
  const istMs = timestampMs + IST_OFFSET_MS;
  const d = new Date(istMs);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const dayStartIstMs = Math.floor(istMs / DAY_MS) * DAY_MS;
  const iso = d.toISOString();

  // Compute ISO week key using IST calendar date
  const temp = new Date(Date.UTC(year, month - 1, day));
  const dayNum = temp.getUTCDay() || 7;
  temp.setUTCDate(temp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(temp.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((temp.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7);

  return {
    year,
    month,
    day,
    dayStartIstMs,
    dateKey: iso.slice(0, 10),
    monthKey: iso.slice(0, 7),
    isoWeekKey: `${temp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`,
  };
}

export function getIstAlignedBarTimestamp(
  timestampMs: number,
  interval: ChartInterval
): number {
  const mins = getIntervalBucketMinutes(interval);
  const istParts = getIstParts(timestampMs);
  const sessionOpenIstMs = istParts.dayStartIstMs + NSE_OPEN_MINUTE * 60 * 1000;

  if (mins !== null) {
    const bucketSizeMs = mins * 60 * 1000;
    const istMs = timestampMs + IST_OFFSET_MS;
    const bucketIdx = Math.floor((istMs - sessionOpenIstMs) / bucketSizeMs);
    return sessionOpenIstMs + bucketIdx * bucketSizeMs - IST_OFFSET_MS;
  }

  // Daily / Weekly / Monthly open timestamp at 09:15 IST
  return sessionOpenIstMs - IST_OFFSET_MS;
}

export interface MergeLiveTickResult {
  bar: ChartOhlcvBar;
  isNewBar: boolean;
  nextCumulativeVolume: number | undefined;
}

export function mergeLiveTickIntoBar(params: {
  lastBar: ChartOhlcvBar | undefined;
  tick: LiveTickPayload;
  interval: ChartInterval;
  prevCumulativeVolume?: number;
}): MergeLiveTickResult | null {
  const { lastBar, tick, interval, prevCumulativeVolume } = params;
  if (!Number.isFinite(tick.ltp) || tick.ltp <= 0) return null;

  const rawTickTs = tick.timestampMs;
  const normalizedTickTs =
    Number.isFinite(rawTickTs) && rawTickTs > 0
      ? rawTickTs > 1e12
        ? rawTickTs
        : rawTickTs * 1000
      : Date.now();
  const tsMs = normalizedTickTs;
  const cumVol =
    typeof tick.volume === 'number' && Number.isFinite(tick.volume) && tick.volume >= 0
      ? tick.volume
      : undefined;

  // Compute volume delta for intraday bars (Fyers `vol_traded_today` is cumulative for the session)
  let deltaVol = 0;
  if (
    cumVol !== undefined &&
    prevCumulativeVolume !== undefined &&
    cumVol >= prevCumulativeVolume
  ) {
    deltaVol = cumVol - prevCumulativeVolume;
  }

  if (!lastBar) {
    const openTs = getIstAlignedBarTimestamp(tsMs, interval);
    return {
      bar: {
        timestamp: openTs,
        open: tick.ltp,
        high: tick.ltp,
        low: tick.ltp,
        close: tick.ltp,
        volume: Math.round(cumVol ?? 0),
      },
      isNewBar: true,
      nextCumulativeVolume: cumVol ?? prevCumulativeVolume,
    };
  }

  const bucketMins = getIntervalBucketMinutes(interval);

  if (bucketMins !== null) {
    const tickBucketTs = getIstAlignedBarTimestamp(tsMs, interval);
    const lastBucketTs = getIstAlignedBarTimestamp(lastBar.timestamp, interval);

    // Same candle bucket (or stale clock behind last historical bar): update in-place keeping lastBar.timestamp
    if (tickBucketTs <= lastBucketTs || tsMs <= lastBar.timestamp + bucketMins * 60_000 - 1) {
      const updatedBar: ChartOhlcvBar = {
        ...lastBar,
        high: Math.max(lastBar.high, tick.ltp),
        low: Math.min(lastBar.low, tick.ltp),
        close: tick.ltp,
        volume: Math.max(0, Math.round((lastBar.volume || 0) + deltaVol)),
      };
      return {
        bar: updatedBar,
        isNewBar: false,
        nextCumulativeVolume: cumVol ?? prevCumulativeVolume,
      };
    }

    // Rolled into a new intraday candle bucket
    return {
      bar: {
        timestamp: tickBucketTs,
        open: tick.ltp,
        high: tick.ltp,
        low: tick.ltp,
        close: tick.ltp,
        volume: Math.max(0, Math.round(deltaVol)),
      },
      isNewBar: true,
      nextCumulativeVolume: cumVol ?? prevCumulativeVolume,
    };
  }

  // Daily / Weekly / Monthly candle matching by IST calendar period
  const lastIst = getIstParts(lastBar.timestamp);
  const tickIst = getIstParts(tsMs);

  const samePeriod =
    interval === '1d'
      ? tickIst.dateKey <= lastIst.dateKey
      : interval === '1w'
      ? tickIst.isoWeekKey <= lastIst.isoWeekKey
      : tickIst.monthKey <= lastIst.monthKey;

  if (samePeriod) {
    const dayHigh =
      interval === '1d' && typeof tick.high === 'number' && tick.high > 0
        ? Math.max(lastBar.high, tick.high, tick.ltp)
        : Math.max(lastBar.high, tick.ltp);
    const dayLow =
      interval === '1d' && typeof tick.low === 'number' && tick.low > 0
        ? Math.min(lastBar.low, tick.low, tick.ltp)
        : Math.min(lastBar.low, tick.ltp);
    const nextVol =
      interval === '1d' && cumVol !== undefined && cumVol > (lastBar.volume || 0)
        ? Math.round(cumVol)
        : Math.max(0, Math.round((lastBar.volume || 0) + deltaVol));

    return {
      bar: {
        ...lastBar,
        high: dayHigh,
        low: dayLow,
        close: tick.ltp,
        volume: nextVol,
      },
      isNewBar: false,
      nextCumulativeVolume: cumVol ?? prevCumulativeVolume,
    };
  }

  // New daily / weekly / monthly period candle
  const openPrice =
    typeof tick.open === 'number' && tick.open > 0 ? tick.open : tick.ltp;
  const highPrice =
    typeof tick.high === 'number' && tick.high > 0
      ? Math.max(tick.high, tick.ltp, openPrice)
      : Math.max(tick.ltp, openPrice);
  const lowPrice =
    typeof tick.low === 'number' && tick.low > 0
      ? Math.min(tick.low, tick.ltp, openPrice)
      : Math.min(tick.ltp, openPrice);

  return {
    bar: {
      timestamp: getIstAlignedBarTimestamp(tsMs, interval),
      open: openPrice,
      high: highPrice,
      low: lowPrice,
      close: tick.ltp,
      volume: Math.max(0, Math.round(cumVol ?? deltaVol)),
    },
    isNewBar: true,
    nextCumulativeVolume: cumVol ?? prevCumulativeVolume,
  };
}

export function toSingleHeikinAshiBar(
  rawBar: ChartOhlcvBar,
  prevHaBar: ChartOhlcvBar | { open: number; close: number } | undefined
): ChartOhlcvBar {
  const haClose = (rawBar.open + rawBar.high + rawBar.low + rawBar.close) / 4;
  const haOpen = prevHaBar
    ? (prevHaBar.open + prevHaBar.close) / 2
    : (rawBar.open + rawBar.close) / 2;
  const haHigh = Math.max(rawBar.high, haOpen, haClose);
  const haLow = Math.min(rawBar.low, haOpen, haClose);

  return {
    timestamp: rawBar.timestamp,
    open: Number(haOpen.toFixed(2)),
    high: Number(haHigh.toFixed(2)),
    low: Number(haLow.toFixed(2)),
    close: Number(haClose.toFixed(2)),
    volume: rawBar.volume,
    ...(typeof rawBar.niftyClose === 'number' ? { niftyClose: rawBar.niftyClose } : {}),
    ...(typeof rawBar.compareClose === 'number' ? { compareClose: rawBar.compareClose } : {}),
  };
}
