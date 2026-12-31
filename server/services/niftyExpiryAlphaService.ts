import fs from 'node:fs';
import path from 'node:path';
import type { ChartOhlcvBar, MarketDataset } from '../../src/types/market.ts';
import {
  DEFAULT_EXPIRY_ALPHA_CONFIG,
  simulateExpiryAlphaBars,
  type ExpiryAlphaBar,
  type ExpiryAlphaConfig,
  type ExpiryAlphaIndexSymbol,
  type ExpiryAlphaSnapshot,
} from '../engines/niftyExpiryAlphaEngine.ts';
import {
  runExpiryAlphaBacktest,
  type ExpiryAlphaBacktestResult,
} from '../engines/niftyExpiryAlphaBacktester.ts';
import {
  buildDailyMetricsSeries,
  computeDailyCapitalMetrics,
  computeTradeMarginAndPnl,
  formatIstParts,
  getTodayIstDateKey,
  type CapitalMetricRow,
} from '../../shared/paperTradeMetrics.ts';
import { NSE_FNO_LOT_SIZES } from '../engines/strategy/strikeExpiryResolver.ts';
import { resolveNearestAtmUpstoxFoContract } from './fnoInstrumentResolver.ts';
import { ohlcvWarmupService } from './ohlcvWarmupService.ts';
import { getChartOhlcvDataset } from './chartDataService.ts';
import { getGlobalPulseSnapshot } from './globalPulseService.ts';
import { getGiftNiftyIntelSnapshot } from './giftNiftyService.ts';
import { telegramBotService } from './telegramBotService.ts';
import { emitAlert } from './alertHubService.ts';

const liveCache = new Map<string, { expiresAt: number; payload: ExpiryAlphaLiveResponse }>();
const btCache = new Map<string, { expiresAt: number; payload: ExpiryAlphaBacktestResponse }>();

export interface ExpiryAlphaGiftContext {
  source: string;
  price: number;
  trueGapPts: number;
  trueGapPct: number;
  gapClass: string;
  divergenceLabel: string;
  divergencePts: number;
  expiryCaution: string;
  extremeGapWarning: boolean;
  sminMinusIndaPct: number | null;
}

export interface ExpiryAlphaLiveResponse {
  ok: true;
  symbol: ExpiryAlphaIndexSymbol;
  barsUsed: number;
  vixSource: 'GLOBAL_PULSE' | 'DATASET' | 'DEFAULT_LOW_IV';
  snapshot: ExpiryAlphaSnapshot;
  giftContext?: ExpiryAlphaGiftContext | null;
  cached: boolean;
}

export interface ExpiryAlphaBacktestResponse {
  ok: true;
  symbol: ExpiryAlphaIndexSymbol;
  result: ExpiryAlphaBacktestResult;
  cached: boolean;
}

function toAlphaBars(bars: ChartOhlcvBar[]): ExpiryAlphaBar[] {
  return bars.map((b) => ({
    timestamp: b.timestamp,
    open: b.open,
    high: b.high,
    low: b.low,
    close: b.close,
    volume: b.volume ?? 0,
  }));
}

function resolveChartSymbol(symbol: ExpiryAlphaIndexSymbol): string {
  return symbol === 'SENSEX' ? 'SENSEX' : 'NIFTY 50';
}

async function resolveIndiaVix(
  dataset: MarketDataset | null,
): Promise<{ vix: number | null; source: 'GLOBAL_PULSE' | 'DATASET' | 'DEFAULT_LOW_IV' }> {
  try {
    const pulse = await getGlobalPulseSnapshot();
    if (typeof pulse.indiaVix === 'number' && pulse.indiaVix > 0) {
      return { vix: Number(pulse.indiaVix.toFixed(2)), source: 'GLOBAL_PULSE' };
    }
  } catch {
    // Fallback below
  }
  const maybeDatasetVix = (dataset as unknown as { marketBreadth?: { indiaVix?: number } } | null)
    ?.marketBreadth?.indiaVix;
  if (typeof maybeDatasetVix === 'number' && maybeDatasetVix > 0) {
    return { vix: Number(maybeDatasetVix.toFixed(2)), source: 'DATASET' };
  }
  return { vix: null, source: 'DEFAULT_LOW_IV' };
}

export async function getExpiryAlphaLiveSnapshot(params: {
  dataset: MarketDataset | null;
  symbol?: ExpiryAlphaIndexSymbol;
  baseLots?: number;
  gammaOnlyMode?: boolean;
  holidayMonMode?: boolean;
  onlyExpiryDays?: boolean;
  optionEntryPx?: number | null;
  forceRefresh?: boolean;
}): Promise<ExpiryAlphaLiveResponse> {
  const symbol: ExpiryAlphaIndexSymbol = params.symbol === 'SENSEX' ? 'SENSEX' : 'NIFTY';
  const baseLots = Math.max(1, Math.min(100, Math.round(params.baseLots ?? 1)));
  const gammaOnlyMode = Boolean(params.gammaOnlyMode);
  const holidayMonMode = Boolean(params.holidayMonMode);
  const onlyExpiryDays = params.onlyExpiryDays !== undefined ? Boolean(params.onlyExpiryDays) : true;
  const optPx =
    typeof params.optionEntryPx === 'number' && Number.isFinite(params.optionEntryPx) && params.optionEntryPx > 0
      ? params.optionEntryPx
      : null;

  const cacheKey = `${symbol}|${baseLots}|${gammaOnlyMode}|${holidayMonMode}|${onlyExpiryDays}|${optPx ?? 'none'}`;
  const hit = liveCache.get(cacheKey);
  if (!params.forceRefresh && hit && hit.expiresAt > Date.now()) {
    return { ...hit.payload, cached: true };
  }

  const chartSymbol = resolveChartSymbol(symbol);
  const [intradayRes, dailyRes, vixRes] = await Promise.all([
    getChartOhlcvDataset({ symbol: chartSymbol, interval: '5m', range: '5d', forceRefresh: params.forceRefresh }),
    getChartOhlcvDataset({ symbol: chartSymbol, interval: '1d', range: '1mo' }),
    resolveIndiaVix(params.dataset),
  ]);

  const bars = toAlphaBars(intradayRes.bars ?? []);
  const dailyBars = toAlphaBars(dailyRes.bars ?? []);

  const cfg: Partial<ExpiryAlphaConfig> = {
    ...DEFAULT_EXPIRY_ALPHA_CONFIG,
    symbol,
    gammaOnlyMode,
    holidayMonMode,
    onlyExpiryDays,
  };

  const sim = simulateExpiryAlphaBars({
    bars,
    dailyBars,
    config: cfg,
    vixLevel: vixRes.vix,
    baseLots,
    optionEntryPx: optPx,
  });

  let giftContext: ExpiryAlphaGiftContext | null = null;
  try {
    const gift = await getGiftNiftyIntelSnapshot(() => params.dataset, false);
    giftContext = {
      source: gift.source,
      price: gift.price,
      trueGapPts: gift.trueGapPts,
      trueGapPct: gift.trueGapPct,
      gapClass: gift.playbook.gapClass,
      divergenceLabel: gift.divergenceLabel,
      divergencePts: gift.divergencePts,
      expiryCaution: gift.playbook.expiryCaution,
      extremeGapWarning: gift.playbook.extremeGapWarning,
      sminMinusIndaPct: gift.etfBreadth.sminMinusIndaPct,
    };
  } catch {
    giftContext = null;
  }

  const payload: ExpiryAlphaLiveResponse = {
    ok: true,
    symbol,
    barsUsed: bars.length,
    vixSource: vixRes.source,
    snapshot: sim.snapshot,
    giftContext,
    cached: false,
  };

  liveCache.set(cacheKey, { expiresAt: Date.now() + 30_000, payload });
  return payload;
}

export async function runExpiryAlphaBacktestService(params: {
  symbol?: ExpiryAlphaIndexSymbol;
  frictionPts?: number;
  onlyExpiryDays?: boolean;
  gammaOnlyMode?: boolean;
  holidayMonMode?: boolean;
  forceRefresh?: boolean;
}): Promise<ExpiryAlphaBacktestResponse> {
  const symbol: ExpiryAlphaIndexSymbol = params.symbol === 'SENSEX' ? 'SENSEX' : 'NIFTY';
  const frictionPts = Number.isFinite(params.frictionPts) ? Math.max(0, Number(params.frictionPts)) : 2;
  const onlyExpiryDays = params.onlyExpiryDays !== undefined ? Boolean(params.onlyExpiryDays) : true;
  const gammaOnlyMode = Boolean(params.gammaOnlyMode);
  const holidayMonMode = Boolean(params.holidayMonMode);

  const cacheKey = `${symbol}|${frictionPts}|${onlyExpiryDays}|${gammaOnlyMode}|${holidayMonMode}`;
  const hit = btCache.get(cacheKey);
  if (!params.forceRefresh && hit && hit.expiresAt > Date.now()) {
    return { ...hit.payload, cached: true };
  }

  const chartSymbol = resolveChartSymbol(symbol);
  const [intradayRes, dailyRes] = await Promise.all([
    getChartOhlcvDataset({ symbol: chartSymbol, interval: '5m', range: '60d', forceRefresh: params.forceRefresh }),
    getChartOhlcvDataset({ symbol: chartSymbol, interval: '1d', range: '6mo' }),
  ]);

  const bars = toAlphaBars(intradayRes.bars ?? []);
  const dailyBars = toAlphaBars(dailyRes.bars ?? []);

  const result = runExpiryAlphaBacktest({
    bars,
    dailyBars,
    frictionPts,
    config: {
      symbol,
      onlyExpiryDays,
      gammaOnlyMode,
      holidayMonMode,
    },
  });

  const payload: ExpiryAlphaBacktestResponse = {
    ok: true,
    symbol,
    result,
    cached: false,
  };

  btCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60_000, payload });
  return payload;
}

export async function sendExpiryAlphaTelegramAlert(snapshot: ExpiryAlphaSnapshot): Promise<{ sent: number }> {
  const active = snapshot.activeC ?? snapshot.activeMorning;
  const lines = [
    `<b>⚡ EXPIRY ALPHA v6.0 — ${snapshot.symbol}</b>`,
    `<i>${snapshot.calendar.label}</i>`,
    ``,
    `<b>Spot:</b> ${snapshot.spotPrice.toFixed(1)} | <b>TWAP:</b> ${snapshot.twap.toFixed(1)} | <b>EMA9:</b> ${snapshot.ema9.toFixed(1)}`,
    `<b>Regime:</b> ${snapshot.regimeLabel} (Gap ${snapshot.gapPct >= 0 ? '+' : ''}${snapshot.gapPct.toFixed(2)}%)`,
    `<b>ORB (09:15–09:30):</b> ${snapshot.orbRangePct.toFixed(2)}% ${snapshot.orbNotExhausted ? '✅ OK' : '⛔ EXHAUSTED'}`,
    `<b>VIX Gate:</b> ${snapshot.vixStructure.vixLevel ?? 'N/A'} → ${snapshot.vixStructure.morningVehicle}`,
    ``,
    `<b>AG_SignalCode:</b> <code>${snapshot.agSignalCode}</code> (${snapshot.agSignalLabel})`,
    `<b>RP Multiplier:</b> <code>${snapshot.agRpMultiplier}x</code>`,
  ];

  if (active) {
    lines.push(
      ``,
      `<b>ACTIVE SLEEVE:</b> Setup ${active.sleeve} (${active.side})`,
      `<b>Entry:</b> ${active.entryPx.toFixed(1)} | <b>Spot SL:</b> ${active.slPx.toFixed(1)} | <b>T1:</b> ${active.t1Px.toFixed(1)}${active.t2Px ? ` | <b>T2:</b> ${active.t2Px.toFixed(1)}` : ''}`,
      `<b>Option Guard:</b> ${active.beMoved ? '🔒 OPTION-BE LOCKED (Move SL to Option Entry)' : '-35% Hard Option SL'}`,
    );
  }

  const sent = await telegramBotService.sendOwnerHtmlAlert(lines.join('\n'));
  return { sent };
}

let expiryAlphaTimer: ReturnType<typeof setInterval> | null = null;
let lastAlertedMorningFlatDate = '';
let lastAlertedCFlatDate = '';
let expiryTickInFlight = false;

export interface ExpiryAlphaPaperTrade {
  id: string;
  key: string; // dateKey|sleeve|entryPx
  dateKey: string;
  symbol: ExpiryAlphaIndexSymbol;
  sleeve: 'A' | 'B' | 'E' | 'C';
  side: 'CE' | 'PE';
  direction: 'LONG' | 'SHORT';
  atmStrike: number;
  contractLabel: string;
  expiryDateIst?: string | null;
  instrumentKey?: string | null;
  lotSize?: number;
  lots?: number;
  qty?: number;
  rpMultiplier: number;
  vixLevel: number | null;
  vixVehicle: string;
  entrySpotPx: number;
  currentSpotPx: number;
  spotSlPx: number;
  spotT1Px: number;
  spotT2Px: number | null;
  spotPnlPts: number;
  equivPnlPts: number; // spotPnlPts * rpMultiplier
  entryOptionPrice?: number | null;
  currentOptionPrice?: number | null;
  exitOptionPrice?: number | null;
  optionGainPct?: number | null;
  priceKind?: 'OPTION' | 'SPOT_ONLY';
  marginRequiredInr?: number | null;
  pnlInr?: number | null;
  entryTimeIst?: string;
  exitDateIst?: string | null;
  exitTimeIst?: string | null;
  t1Hit: boolean;
  beMoved: boolean;
  status: 'OPEN' | 'CLOSED';
  exitReason: string | null;
  exitSpotPx: number | null;
  openedAtIso: string;
  closedAtIso: string | null;
}

function getBaseLotSize(symbol: ExpiryAlphaIndexSymbol): number {
  return NSE_FNO_LOT_SIZES[symbol] ?? (symbol === 'SENSEX' ? 20 : 75);
}

async function fetchAtmOptionQuote(
  symbol: ExpiryAlphaIndexSymbol,
  spotPrice: number,
  side: 'CE' | 'PE',
  existingKey?: string | null,
): Promise<{
  ltp: number;
  strike: number;
  expiryDateIst: string | null;
  instrumentKey: string | null;
  lotSize: number;
} | null> {
  if (process.env.NODE_TEST_CONTEXT) return null;
  try {
    const meta = ohlcvWarmupService.getSavedBrokerMeta();
    const upstoxToken =
      meta?.brokerId === 'UPSTOX' && meta.accessToken
        ? meta.accessToken
        : meta?.dataBrokerId === 'UPSTOX' && meta.dataAccessToken
          ? meta.dataAccessToken
          : '';
    if (!upstoxToken.trim()) return null;

    let instrumentKey = existingKey ?? null;
    let strike = Math.round(spotPrice / 50) * 50;
    let expiryDateIst: string | null = null;
    let lotSize = getBaseLotSize(symbol);

    if (!instrumentKey) {
      const resolved = await resolveNearestAtmUpstoxFoContract({
        underlying: symbol,
        instrument: side,
        spotPrice,
        minDteDays: 0,
      }).catch(() => null);
      if (!resolved?.instrumentKey) return null;
      instrumentKey = resolved.instrumentKey;
      if (resolved.strike && resolved.strike > 0) strike = resolved.strike;
      expiryDateIst = resolved.expiryDate ?? null;
      if (resolved.lotSize && resolved.lotSize > 0) lotSize = resolved.lotSize;
    }

    const clean = upstoxToken.replace(/^Bearer\s+/i, '').trim();
    const res = await fetch(
      `https://api.upstox.com/v2/market-quote/ltp?instrument_key=${encodeURIComponent(instrumentKey)}`,
      {
        headers: { Authorization: `Bearer ${clean}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(6000),
      },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      data?: Record<string, { last_price?: number }>;
    };
    const first = Object.values(json.data ?? {})[0];
    const ltp = Number(first?.last_price ?? 0);
    if (!Number.isFinite(ltp) || ltp <= 0) return null;
    return { ltp: Number(ltp.toFixed(2)), strike, expiryDateIst, instrumentKey, lotSize };
  } catch {
    return null;
  }
}

function enrichExpiryAlphaTrade(t: ExpiryAlphaPaperTrade): ExpiryAlphaPaperTrade {
  const lotSize = t.lotSize ?? getBaseLotSize(t.symbol);
  const lots = t.lots ?? Math.max(1, Math.round(t.rpMultiplier));
  const qty = t.qty ?? lotSize * lots;
  const openParts = formatIstParts(t.openedAtIso);
  const closeParts = t.status === 'CLOSED' && t.closedAtIso ? formatIstParts(t.closedAtIso) : null;
  const hasRealOpt = typeof t.entryOptionPrice === 'number' && t.entryOptionPrice > 0;
  const priceKind: 'OPTION' | 'SPOT_ONLY' = hasRealOpt ? 'OPTION' : 'SPOT_ONLY';
  const refExitOrCurr =
    t.status === 'CLOSED' ? (t.exitOptionPrice ?? t.currentOptionPrice) : t.currentOptionPrice;
  const optionGainPct =
    hasRealOpt && typeof refExitOrCurr === 'number' && refExitOrCurr > 0
      ? Number((((refExitOrCurr - t.entryOptionPrice!) / t.entryOptionPrice!) * 100).toFixed(2))
      : null;
  const calc = computeTradeMarginAndPnl({
    strategyType: 'OPTION_BUY',
    entryOptionPrice: t.entryOptionPrice,
    qty,
    gainPct: optionGainPct,
    strike: t.atmStrike,
    priceKind,
  });
  return {
    ...t,
    lotSize,
    lots,
    qty,
    priceKind,
    optionGainPct,
    entryTimeIst: t.entryTimeIst ?? openParts?.timeIst ?? '—',
    exitDateIst: t.exitDateIst ?? closeParts?.dateIst ?? null,
    exitTimeIst: t.exitTimeIst ?? closeParts?.timeIst ?? null,
    marginRequiredInr: calc.marginRequiredInr,
    pnlInr: calc.pnlInr,
  };
}

const PAPER_LEDGER_FILE = path.join(process.cwd(), 'server', 'data', 'expiry-alpha-paper-ledger.json');

function loadPaperLedger(): ExpiryAlphaPaperTrade[] {
  if (process.env.NODE_TEST_CONTEXT) return [];
  try {
    if (fs.existsSync(PAPER_LEDGER_FILE)) {
      const raw = JSON.parse(fs.readFileSync(PAPER_LEDGER_FILE, 'utf8'));
      if (Array.isArray(raw)) return raw;
    }
  } catch {
    // ignore corrupt file
  }
  return [];
}

function savePaperLedger(trades: ExpiryAlphaPaperTrade[]): void {
  if (process.env.NODE_TEST_CONTEXT) return;
  try {
    fs.mkdirSync(path.dirname(PAPER_LEDGER_FILE), { recursive: true });
    fs.writeFileSync(PAPER_LEDGER_FILE, JSON.stringify(trades.slice(0, 500), null, 2), 'utf8');
  } catch {
    // ignore write error
  }
}

let paperTrades: ExpiryAlphaPaperTrade[] = loadPaperLedger();

export function getExpiryAlphaPaperLedger() {
  const enriched = paperTrades.map(enrichExpiryAlphaTrade);
  const closed = enriched.filter((t) => t.status === 'CLOSED');
  const open = enriched.filter((t) => t.status === 'OPEN');
  let wins = 0;
  let losses = 0;
  let netEquivPts = 0;
  for (const t of closed) {
    netEquivPts += t.equivPnlPts;
    if (t.equivPnlPts > 0) wins += 1;
    else if (t.equivPnlPts < 0) losses += 1;
  }
  const metricRows: CapitalMetricRow[] = enriched.map((t) => ({
    id: t.id,
    dateIst: t.dateKey,
    status: t.status,
    openedAtIso: t.openedAtIso,
    closedAtIso: t.closedAtIso,
    entryTimeIst: t.entryTimeIst,
    exitTimeIst: t.exitTimeIst,
    marginRequiredInr: t.marginRequiredInr ?? null,
    pnlInr: t.pnlInr ?? null,
    gainPct: t.optionGainPct ?? null,
    isSpotFallback: t.priceKind !== 'OPTION',
  }));
  const todayIst = getTodayIstDateKey();
  return {
    openCount: open.length,
    closedCount: closed.length,
    wins,
    losses,
    winRatePct: closed.length > 0 ? Number(((wins / closed.length) * 100).toFixed(1)) : 0,
    netEquivPts: Number(netEquivPts.toFixed(1)),
    dailyMetrics: {
      today: computeDailyCapitalMetrics(metricRows, todayIst),
      byDay: buildDailyMetricsSeries(metricRows).slice(0, 30),
    },
    openTrades: open,
    closedTrades: closed.slice(0, 100),
  };
}

async function syncPaperTradesFromSnapshot(snap: ExpiryAlphaSnapshot, dateKey: string, hhmm: number): Promise<void> {
  let changed = false;
  const actives = [snap.activeMorning, snap.activeC].filter(Boolean) as Array<NonNullable<ExpiryAlphaSnapshot['activeMorning']>>;
  const activeKeys = new Set<string>();

  for (const active of actives) {
    const key = `${dateKey}|${active.sleeve}|${active.entryPx.toFixed(1)}`;
    activeKeys.add(key);
    let existing = paperTrades.find((t) => t.key === key);
    const spotPnl = Number(
      (active.direction === 'LONG' ? snap.spotPrice - active.entryPx : active.entryPx - snap.spotPrice).toFixed(1),
    );
    const equivPnl = Number((spotPnl * active.rpMultiplier).toFixed(1));

    if (!existing) {
      const atmStrike = Math.round(active.entryPx / 50) * 50;
      const optQuote = await fetchAtmOptionQuote(snap.symbol, active.entryPx, active.side);
      const finalStrike = optQuote?.strike ?? atmStrike;
      const contractLabel = `${snap.symbol} ${finalStrike} ${active.side}`;
      const lotSize = optQuote?.lotSize ?? getBaseLotSize(snap.symbol);
      const lots = Math.max(1, Math.round(active.rpMultiplier));
      const qty = lotSize * lots;
      const nowIso = new Date().toISOString();
      const istParts = formatIstParts(nowIso);
      const marginInr = optQuote ? Number((optQuote.ltp * qty).toFixed(2)) : null;

      existing = {
        id: `ea_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        key,
        dateKey,
        symbol: snap.symbol,
        sleeve: active.sleeve,
        side: active.side,
        direction: active.direction,
        atmStrike: finalStrike,
        contractLabel,
        expiryDateIst: optQuote?.expiryDateIst ?? dateKey,
        instrumentKey: optQuote?.instrumentKey ?? null,
        lotSize,
        lots,
        qty,
        rpMultiplier: active.rpMultiplier,
        vixLevel: snap.vixStructure.vixLevel,
        vixVehicle: snap.vixStructure.morningVehicle,
        entrySpotPx: Number(active.entryPx.toFixed(1)),
        currentSpotPx: Number(snap.spotPrice.toFixed(1)),
        spotSlPx: Number(active.slPx.toFixed(1)),
        spotT1Px: Number(active.t1Px.toFixed(1)),
        spotT2Px: active.t2Px !== null ? Number(active.t2Px.toFixed(1)) : null,
        spotPnlPts: spotPnl,
        equivPnlPts: equivPnl,
        entryOptionPrice: optQuote?.ltp ?? null,
        currentOptionPrice: optQuote?.ltp ?? null,
        exitOptionPrice: null,
        optionGainPct: optQuote ? 0 : null,
        priceKind: optQuote ? 'OPTION' : 'SPOT_ONLY',
        marginRequiredInr: marginInr,
        pnlInr: optQuote ? 0 : null,
        entryTimeIst: istParts?.timeIst ?? undefined,
        exitDateIst: null,
        exitTimeIst: null,
        t1Hit: active.t1Hit,
        beMoved: active.beMoved,
        status: 'OPEN',
        exitReason: null,
        exitSpotPx: null,
        openedAtIso: nowIso,
        closedAtIso: null,
      };
      paperTrades.unshift(existing);
      changed = true;
      console.log(`[ExpiryAlpha] PAPER ENTRY: ${contractLabel} (Setup ${active.sleeve}) @ Spot ${existing.entrySpotPx} (RP ${existing.rpMultiplier}x)`);
      emitAlert({
        section: 'AUTOPILOT_EXPIRY_ALPHA',
        severity: 'CRITICAL',
        title: `⚡ [EXPIRY ALPHA v6] PAPER ENTRY — ${contractLabel}`,
        body: `Setup ${active.sleeve} (${active.side}) · RP ${active.rpMultiplier}x · Spot ${existing.entrySpotPx} · SL ${existing.spotSlPx} · T1 ${existing.spotT1Px}`,
        ticker: 'NIFTY',
        htmlBody: [
          `⚡ <b>[EXPIRY ALPHA v6] PAPER ENTRY — ${contractLabel}</b>`,
          `<b>Setup ${active.sleeve} (${active.side})</b> | RP Sizing: <code>${active.rpMultiplier}x</code>`,
          `<b>Spot Entry:</b> ${existing.entrySpotPx} | <b>SL:</b> ${existing.spotSlPx} | <b>T1:</b> ${existing.spotT1Px}${existing.spotT2Px ? ` | <b>T2:</b> ${existing.spotT2Px}` : ''}`,
          `<b>VIX Gate:</b> ${snap.vixStructure.vixLevel ?? 'N/A'} → ${snap.vixStructure.morningVehicle}`,
          `<b>Rule:</b> -35% Hard Option SL · Mandatory <b>Option-BE</b> on T1/Early-BE`,
        ].join('\n'),
        dedupeKey: `ea-entry:${key}`,
        cooldownMs: 3600_000,
      });
    } else if (existing.status === 'OPEN') {
      existing.currentSpotPx = Number(snap.spotPrice.toFixed(1));
      existing.spotSlPx = Number(active.slPx.toFixed(1));
      existing.spotPnlPts = spotPnl;
      existing.equivPnlPts = equivPnl;
      const liveOpt = await fetchAtmOptionQuote(
        existing.symbol,
        existing.currentSpotPx,
        existing.side,
        existing.instrumentKey,
      );
      if (liveOpt) {
        if (!existing.entryOptionPrice || existing.entryOptionPrice <= 0) {
          existing.entryOptionPrice = liveOpt.ltp;
          existing.priceKind = 'OPTION';
          existing.instrumentKey = liveOpt.instrumentKey;
          existing.expiryDateIst = liveOpt.expiryDateIst ?? existing.expiryDateIst ?? dateKey;
        }
        existing.currentOptionPrice = liveOpt.ltp;
        const qty = existing.qty ?? (existing.lotSize ?? getBaseLotSize(existing.symbol)) * (existing.lots ?? Math.max(1, Math.round(existing.rpMultiplier)));
        existing.qty = qty;
        const gainPct = Number((((liveOpt.ltp - existing.entryOptionPrice) / existing.entryOptionPrice) * 100).toFixed(2));
        existing.optionGainPct = gainPct;
        existing.marginRequiredInr = Number((existing.entryOptionPrice * qty).toFixed(2));
        existing.pnlInr = Number(((liveOpt.ltp - existing.entryOptionPrice) * qty).toFixed(2));
      }
      if (active.t1Hit && !existing.t1Hit) {
        existing.t1Hit = true;
        changed = true;
        emitAlert({
          section: 'AUTOPILOT_EXPIRY_ALPHA',
          severity: 'CRITICAL',
          title: `🎯 [EXPIRY ALPHA v6] T1 HIT — ${existing.contractLabel} (Setup ${existing.sleeve})`,
          body: `Spot ${existing.currentSpotPx} (${spotPnl >= 0 ? '+' : ''}${spotPnl} pts) · MANDATORY OPTION-BE: Trail SL to Option Entry Price!`,
          htmlBody: `🎯 <b>[EXPIRY ALPHA v6] T1 HIT — ${existing.contractLabel} (Setup ${existing.sleeve})</b>\nSpot: <b>${existing.currentSpotPx}</b> (${spotPnl >= 0 ? '+' : ''}${spotPnl} pts)\n🔒 <b>MANDATORY OPTION-BE:</b> Trail SL to Option Entry Price!`,
          ticker: 'NIFTY',
          dedupeKey: `ea-t1:${key}`,
          cooldownMs: 3600_000,
        });
      }
      if (active.beMoved && !existing.beMoved) {
        existing.beMoved = true;
        changed = true;
        emitAlert({
          section: 'AUTOPILOT_EXPIRY_ALPHA',
          severity: 'CRITICAL',
          title: `🔒 [EXPIRY ALPHA v6] OPTION-BE LOCKED — ${existing.contractLabel}`,
          body: `Setup ${existing.sleeve} · Move broker SL to Option Entry Price now.`,
          htmlBody: `🔒 <b>[EXPIRY ALPHA v6] OPTION-BE LOCKED — ${existing.contractLabel} (Setup ${existing.sleeve})</b>\nMove broker SL to <b>Option Entry Price</b> now.`,
          ticker: 'NIFTY',
          dedupeKey: `ea-be:${key}`,
          cooldownMs: 3600_000,
        });
      }
      changed = true;
    }
  }

  // Close any OPEN trade from today that is no longer active in snapshot
  for (const t of paperTrades) {
    if (t.status === 'OPEN' && t.dateKey === dateKey && !activeKeys.has(t.key)) {
      const isMorningEod = t.sleeve !== 'C' && hhmm >= 1445;
      const isCEod = t.sleeve === 'C' && hhmm >= 1510;
      t.status = 'CLOSED';
      t.exitSpotPx = Number(snap.spotPrice.toFixed(1));
      t.currentSpotPx = t.exitSpotPx;
      const finalSpotPnl = Number(
        (t.direction === 'LONG' ? t.exitSpotPx - t.entrySpotPx : t.entrySpotPx - t.exitSpotPx).toFixed(1),
      );
      t.spotPnlPts = finalSpotPnl;
      t.equivPnlPts = Number((finalSpotPnl * t.rpMultiplier).toFixed(1));
      t.exitReason = isMorningEod ? '14:45_AM_FLAT' : isCEod ? '15:15_HZ_FLAT' : t.t1Hit || t.beMoved ? 'BE_OR_TRAIL_EXIT' : 'SL_OR_SIGNAL_EXIT';
      const closeIso = new Date().toISOString();
      const closeParts = formatIstParts(closeIso);
      t.closedAtIso = closeIso;
      t.exitDateIst = closeParts?.dateIst ?? dateKey;
      t.exitTimeIst = closeParts?.timeIst ?? null;
      const exitOpt = await fetchAtmOptionQuote(t.symbol, t.exitSpotPx, t.side, t.instrumentKey);
      if (exitOpt && t.entryOptionPrice && t.entryOptionPrice > 0) {
        t.currentOptionPrice = exitOpt.ltp;
        t.exitOptionPrice = exitOpt.ltp;
        const qty = t.qty ?? (t.lotSize ?? getBaseLotSize(t.symbol)) * (t.lots ?? Math.max(1, Math.round(t.rpMultiplier)));
        t.qty = qty;
        t.optionGainPct = Number((((exitOpt.ltp - t.entryOptionPrice) / t.entryOptionPrice) * 100).toFixed(2));
        t.marginRequiredInr = Number((t.entryOptionPrice * qty).toFixed(2));
        t.pnlInr = Number(((exitOpt.ltp - t.entryOptionPrice) * qty).toFixed(2));
      } else if (t.currentOptionPrice && t.currentOptionPrice > 0 && t.entryOptionPrice && t.entryOptionPrice > 0) {
        t.exitOptionPrice = t.currentOptionPrice;
      }
      changed = true;
      console.log(`[ExpiryAlpha] PAPER EXIT: ${t.contractLabel} (${t.exitReason}) ${t.equivPnlPts >= 0 ? '+' : ''}${t.equivPnlPts} eq pts`);
      emitAlert({
        section: 'AUTOPILOT_EXPIRY_ALPHA',
        severity: 'CRITICAL',
        title: `🏁 [EXPIRY ALPHA v6] PAPER EXIT — ${t.contractLabel} (${t.exitReason})`,
        body: `Spot Exit ${t.exitSpotPx} · P&L ${t.spotPnlPts >= 0 ? '+' : ''}${t.spotPnlPts} pts (${t.equivPnlPts >= 0 ? '+' : ''}${t.equivPnlPts} eq pts @ ${t.rpMultiplier}x)`,
        ticker: 'NIFTY',
        htmlBody: `🏁 <b>[EXPIRY ALPHA v6] PAPER EXIT — ${t.contractLabel} (Setup ${t.sleeve})</b>\nReason: <b>${t.exitReason}</b>\nSpot Exit: <b>${t.exitSpotPx}</b> | P&L: <b>${t.spotPnlPts >= 0 ? '+' : ''}${t.spotPnlPts} pts</b> (<b>${t.equivPnlPts >= 0 ? '+' : ''}${t.equivPnlPts} eq pts</b> @ ${t.rpMultiplier}x)`,
        dedupeKey: `ea-exit:${t.key}`,
        cooldownMs: 3600_000,
      });
    }
  }

  if (changed) savePaperLedger(paperTrades);
}

/**
 * Automated 5-minute scheduler & Paper Trader for NIFTY Expiry Alpha v6.0.
 * Runs headless on weekdays (09:16–15:20 IST) and executes/tracks real paper trades
 * at ATM CE/PE for every active A/B/E/C sleeve, sending Telegram alerts on entry, T1/BE, and exit.
 */
export async function runNiftyExpiryAlphaTick(getDataset: () => MarketDataset | null): Promise<void> {
  if (expiryTickInFlight) return;
  const ist = new Date(Date.now() + 5.5 * 3600_000);
  const dow = ist.getUTCDay(); // 0=Sun, 6=Sat
  if (dow === 0 || dow === 6) return;
  const hhmm = ist.getUTCHours() * 100 + ist.getUTCMinutes();
  if (hhmm < 916 || hhmm > 1525) return;

  expiryTickInFlight = true;
  try {
    const dateKey = ist.toISOString().slice(0, 10);
    const res = await getExpiryAlphaLiveSnapshot({
      dataset: getDataset(),
      symbol: 'NIFTY',
      onlyExpiryDays: true,
      forceRefresh: true,
    });
    const snap = res.snapshot;
    if (!snap.calendar.isExpiryDay) return;

    await syncPaperTradesFromSnapshot(snap, dateKey, hhmm);

    if (hhmm >= 1444 && hhmm <= 1448 && snap.activeMorning && lastAlertedMorningFlatDate !== dateKey) {
      lastAlertedMorningFlatDate = dateKey;
      emitAlert({
        section: 'AUTOPILOT_EXPIRY_ALPHA',
        severity: 'CRITICAL',
        title: `⏰ [EXPIRY ALPHA v6] 14:45 IST FLAT — Morning Setup ${snap.activeMorning.sleeve} (${snap.activeMorning.side})`,
        body: 'Close morning expiry position before the 14:45 IST cutoff.',
        htmlBody: `⏰ <b>[EXPIRY ALPHA v6] 14:45 IST FLAT — Morning Setup ${snap.activeMorning.sleeve} (${snap.activeMorning.side})</b>`,
        ticker: 'NIFTY',
        dedupeKey: `ea-flat-am:${dateKey}`,
        cooldownMs: 3600_000,
      });
    }
    if (hhmm >= 1510 && hhmm <= 1516 && snap.activeC && lastAlertedCFlatDate !== dateKey) {
      lastAlertedCFlatDate = dateKey;
      emitAlert({
        section: 'AUTOPILOT_EXPIRY_ALPHA',
        severity: 'CRITICAL',
        title: '⏰ [EXPIRY ALPHA v6] 15:15 IST FLAT — Setup C Hero-Zero PE',
        body: 'Close Setup C Hero-Zero PE before 15:15 IST expiry settlement.',
        htmlBody: `⏰ <b>[EXPIRY ALPHA v6] 15:15 IST FLAT — Setup C Hero-Zero PE</b>`,
        ticker: 'NIFTY',
        dedupeKey: `ea-flat-c:${dateKey}`,
        cooldownMs: 3600_000,
      });
    }
  } catch (err) {
    console.warn('[ExpiryAlpha] Scheduler tick warning:', err instanceof Error ? err.message : String(err));
  } finally {
    expiryTickInFlight = false;
  }
}

export function startNiftyExpiryAlphaScheduler(getDataset: () => MarketDataset | null): void {
  if (expiryAlphaTimer || process.env.NODE_TEST_CONTEXT) return;

  // Immediate startup check so active trades (like Setup B CE!) are captured right away
  void runNiftyExpiryAlphaTick(getDataset);

  expiryAlphaTimer = setInterval(() => {
    const ist = new Date(Date.now() + 5.5 * 3600_000);
    const min = ist.getUTCMinutes();
    const sec = ist.getUTCSeconds();
    if (min % 5 === 0 && sec >= 5 && sec <= 15) {
      void runNiftyExpiryAlphaTick(getDataset);
    }
  }, 5_000);

  if (typeof expiryAlphaTimer.unref === 'function') {
    expiryAlphaTimer.unref();
  }
  console.log('[ExpiryAlpha] Automated 5-min NIFTY Expiry Alpha v6.0 Paper Trader active (09:16–15:25 IST)');
}
