import type {
  AdrInrParityQuote,
  EtfFactorSpreads,
  GlobalPulseSnapshot,
  GlobalTickerQuote,
} from '../services/globalPulseService.ts';

export type GiftDataSource = 'TV_LIVE' | 'TV_DELAYED' | 'NSEIX_LIVE' | 'MANUAL' | 'MODEL_EST';
export type GiftSessionPhase = 'SESSION_1' | 'SESSION_2' | 'SESSION_BREAK' | 'WEEKEND';
export type GiftGapClass = 'FLAT' | 'MODERATE' | 'EXTREME';
export type GiftDivergenceLabel = 'RESILIENT' | 'ALIGNED' | 'HEADWIND';
export type GiftHandoverLabel = 'S2_TO_S1_REVERSAL' | 'ACCELERATING' | 'MIXED' | 'INSUFFICIENT_DATA';

export interface GiftPlaybook {
  gapClass: GiftGapClass;
  headline: string;
  actionBullets: string[];
  expiryCaution: string;
  extremeGapWarning: boolean;
}

export interface AdrPairDivergence {
  pair: string;
  sector: string;
  leaderSymbol: string;
  laggardSymbol: string;
  leaderPct: number;
  laggardPct: number;
  spreadPct: number;
  flagged: boolean;
  note: string;
}

export interface EtfBreadthSignal {
  sminMinusIndaPct: number | null;
  glinMinusIndaPct: number | null;
  incoMinusIndaPct: number | null;
  niftyProxyAvgPct: number | null;
  label: 'SMALL_CAP_LEADING' | 'BALANCED' | 'SMALL_CAP_LAGGING' | 'UNAVAILABLE';
  note: string;
}

export interface GiftModelEstimate {
  estPrice: number;
  estTrueGapPts: number;
  estTrueGapPct: number;
  estRawGapPts: number;
  rangeLowPts: number;
  rangeHighPts: number;
  anchorUsed: 'ETF_INR_BLEND' | 'ETF_INR_ONLY' | 'MACRO_MODEL_ONLY' | 'FLAT_DEFAULT';
  etfImpliedInrPct: number | null;
  macroImpliedPct: number;
  basisAppliedPts: number;
}

export interface GiftSessionHandover {
  label: GiftHandoverLabel;
  session2Close: number | null;
  s2MovePts: number | null;
  s1MovePts: number | null;
  reversalAlert: boolean;
  note: string;
}

export interface GiftNiftyIntelSnapshot {
  asOfIso: string;
  source: GiftDataSource;
  sourceDetail: string;
  isDelayed: boolean;
  feedLagSec: number | null;
  session: GiftSessionPhase;
  sessionLabel: string;
  price: number;
  niftyPrevClose: number;
  nearBasisPts: number;
  nearBasisPct: number;
  basisSource: string;
  rawGapPts: number;
  rawGapPct: number;
  trueGapPts: number;
  trueGapPct: number;
  macroExpectedPct: number;
  macroExpectedPts: number;
  divergencePts: number;
  divergencePct: number;
  divergenceLabel: GiftDivergenceLabel;
  divergenceNote: string;
  modelEstimate: GiftModelEstimate;
  sessionHandover: GiftSessionHandover;
  playbook: GiftPlaybook;
  etfBreadth: EtfBreadthSignal;
  indiaEtfs: GlobalTickerQuote[];
  indiaAdrs: GlobalTickerQuote[];
  adrParity: AdrInrParityQuote[];
  adrPairDivergences: AdrPairDivergence[];
  tailwindSectors: string[];
  headwindSectors: string[];
  openImpactBullets: string[];
  globalRiskScore: number;
  globalRiskLabel: string;
  usdInr: number | null;
  usdInrChangePct: number | null;
  indiaVix: number | null;
  alertTriggers: string[];
}

export interface GiftSnapshotOutcomeRow {
  tradeDateIst: string;
  slot: string;
  source: GiftDataSource;
  giftPrice: number;
  niftyPrevClose: number;
  nearBasisPts: number;
  trueGapPts: number;
  niftyOpen: number | null;
  nifty0930Close: number | null;
  niftyDayHigh: number | null;
  niftyDayLow: number | null;
  niftyClose: number | null;
}

export interface GapFillBucketStat {
  gapClass: GiftGapClass;
  count: number;
  filledCount: number;
  fillRatePct: number | null;
  continuationCount: number;
  continuationRatePct: number | null;
  avgOpenVsPredErrorPts: number | null;
}

export interface GapFillAnalytics {
  sampleCount: number;
  overallFillRatePct: number | null;
  fadeRatePct: number | null;
  continuationRatePct: number | null;
  avgBasisErrorPts: number | null;
  avgAbsOpenErrorPts: number | null;
  byBucket: Record<GiftGapClass, GapFillBucketStat>;
  calibrationNote: string;
}

const IST_OFFSET_MS = 330 * 60_000;

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

export function getIstDateParts(nowMs: number): {
  dateIst: string;
  timeIst: string;
  weekday: number; // 0=Sun..6=Sat
  hhmm: number;
} {
  const ist = new Date(nowMs + IST_OFFSET_MS);
  const iso = ist.toISOString();
  const h = ist.getUTCHours();
  const m = ist.getUTCMinutes();
  return {
    dateIst: iso.slice(0, 10),
    timeIst: iso.slice(11, 16),
    weekday: ist.getUTCDay(),
    hhmm: h * 100 + m,
  };
}

/**
 * Classifies GIFT Nifty (NSE IX) 21-hour trading session in IST:
 * - Session 1 (Asia/India): Mon–Fri 06:30–15:40 IST
 * - Session 2 (EU/US Overnight): Mon–Fri 16:35–23:59 IST & Tue–Sat 00:00–02:45 IST
 * - Break: weekday 02:45–06:30 & 15:40–16:35 IST
 * - Weekend: Sat 02:45 through Mon 06:30 IST
 */
export function classifyGiftSession(nowMs: number): {
  session: GiftSessionPhase;
  label: string;
} {
  const { weekday, hhmm } = getIstDateParts(nowMs);
  const isMonToFri = weekday >= 1 && weekday <= 5;
  const isTueToSat = weekday >= 2 && weekday <= 6;

  if (weekday === 0) {
    return { session: 'WEEKEND', label: 'Weekend Closed' };
  }
  if (weekday === 6 && hhmm >= 245) {
    return { session: 'WEEKEND', label: 'Weekend Closed' };
  }
  if (isTueToSat && hhmm < 245) {
    return { session: 'SESSION_2', label: 'Session 2 · US/EU Overnight' };
  }
  if (weekday === 1 && hhmm < 630) {
    return { session: 'WEEKEND', label: 'Pre-Open · Opens 06:30 IST' };
  }
  if (isMonToFri && hhmm >= 630 && hhmm < 1540) {
    return { session: 'SESSION_1', label: 'Session 1 · Asia / India' };
  }
  if (isMonToFri && hhmm >= 1635) {
    return { session: 'SESSION_2', label: 'Session 2 · US/EU Overnight' };
  }
  return { session: 'SESSION_BREAK', label: 'Session Break' };
}

/**
 * Parse a TradingView timestamp (ISO string, epoch seconds, or epoch ms) into epoch ms.
 */
export function parseFlexibleTimestampMs(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw < 1e12 ? Math.round(raw * 1000) : Math.round(raw);
  }
  if (typeof raw === 'string' && raw.trim()) {
    const num = Number(raw.trim());
    if (Number.isFinite(num) && num > 0) {
      return num < 1e12 ? Math.round(num * 1000) : Math.round(num);
    }
    const parsed = Date.parse(raw.trim());
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return null;
}

/**
 * Honest TradingView webhook freshness check: flags `TV_DELAYED` when bar time
 * lags wall-clock (`timenow` or server clock) by more than 3 minutes (e.g. 15-min NSEIX delay).
 */
export function detectTvFeedFreshness(params: {
  barTimeRaw?: unknown;
  timeNowRaw?: unknown;
  receivedAtMs: number;
  maxLiveLagMs?: number;
}): { source: 'TV_LIVE' | 'TV_DELAYED'; isDelayed: boolean; feedLagSec: number | null; barTimeMs: number } {
  const maxLag = params.maxLiveLagMs ?? 3 * 60_000;
  const barMs = parseFlexibleTimestampMs(params.barTimeRaw);
  const refMs = parseFlexibleTimestampMs(params.timeNowRaw) ?? params.receivedAtMs;
  if (barMs === null) {
    return { source: 'TV_LIVE', isDelayed: false, feedLagSec: null, barTimeMs: refMs };
  }
  const lagMs = Math.max(0, refMs - barMs);
  const isDelayed = lagMs > maxLag;
  return {
    source: isDelayed ? 'TV_DELAYED' : 'TV_LIVE',
    isDelayed,
    feedLagSec: Math.round(lagMs / 1000),
    barTimeMs: barMs,
  };
}

export function computeMacroImpliedPct(globalRiskScore: number): number {
  if (!Number.isFinite(globalRiskScore)) return 0;
  return round2(clamp(globalRiskScore * 0.018, -2.5, 2.5));
}

export function estimateImpliedOpenFromGlobalPulse(params: {
  niftyPrevClose: number;
  nearBasisPts: number;
  globalPulse: Pick<GlobalPulseSnapshot, 'riskScore' | 'etfSpreads' | 'usdInrChangePct'> | null;
}): GiftModelEstimate {
  const prev = params.niftyPrevClose > 0 ? params.niftyPrevClose : 24000;
  const basis = Number.isFinite(params.nearBasisPts) ? params.nearBasisPts : 0;
  const riskScore = params.globalPulse?.riskScore ?? 0;
  const macroImpliedPct = computeMacroImpliedPct(riskScore);

  const etfUsdPct = params.globalPulse?.etfSpreads?.niftyProxyAvgPct ?? null;
  const fxPct = params.globalPulse?.usdInrChangePct ?? 0;
  const etfImpliedInrPct =
    etfUsdPct !== null && Number.isFinite(etfUsdPct)
      ? round2(((1 + etfUsdPct / 100) * (1 + (Number.isFinite(fxPct) ? fxPct : 0) / 100) - 1) * 100)
      : null;

  let blendedPct = 0;
  let anchorUsed: GiftModelEstimate['anchorUsed'] = 'FLAT_DEFAULT';
  if (etfImpliedInrPct !== null && params.globalPulse) {
    blendedPct = round2(clamp(etfImpliedInrPct * 0.7 + macroImpliedPct * 0.3, -4.5, 4.5));
    anchorUsed = 'ETF_INR_BLEND';
  } else if (etfImpliedInrPct !== null) {
    blendedPct = round2(clamp(etfImpliedInrPct, -4.5, 4.5));
    anchorUsed = 'ETF_INR_ONLY';
  } else if (params.globalPulse) {
    blendedPct = macroImpliedPct;
    anchorUsed = 'MACRO_MODEL_ONLY';
  }

  const estTrueGapPts = round1((blendedPct / 100) * prev);
  const estRawGapPts = round1(estTrueGapPts + basis);
  const estPrice = round1(prev + estRawGapPts);
  const halfBand = Math.max(25, round1(Math.abs(estTrueGapPts) * 0.28));

  return {
    estPrice,
    estTrueGapPts,
    estTrueGapPct: blendedPct,
    estRawGapPts,
    rangeLowPts: round1(estTrueGapPts - halfBand),
    rangeHighPts: round1(estTrueGapPts + halfBand),
    anchorUsed,
    etfImpliedInrPct,
    macroImpliedPct,
    basisAppliedPts: round1(basis),
  };
}

export function classifyGapPlaybook(trueGapPts: number): GiftPlaybook {
  const absGap = Math.abs(trueGapPts);
  const dir = trueGapPts >= 0 ? 'gap-up' : 'gap-down';
  if (absGap <= 50) {
    return {
      gapClass: 'FLAT',
      headline: `Flat Open (${trueGapPts >= 0 ? '+' : ''}${round1(trueGapPts)} pts) — ORB Breakout / Range Playbook`,
      actionBullets: [
        'Low overnight imbalance; prioritize 15m Opening Range (09:15–09:30 IST) breakout & VWAP slope.',
        'Respect nearest Call/Put OI walls as intraday mean-reversion boundaries unless volume expands.',
      ],
      expiryCaution: 'Neutral gap: follow Expiry Alpha v6.0 TWAP/ORB regime gate normally.',
      extremeGapWarning: false,
    };
  }
  if (absGap <= 140) {
    return {
      gapClass: 'MODERATE',
      headline: `Moderate ${dir === 'gap-up' ? 'Gap-Up' : 'Gap-Down'} (${trueGapPts >= 0 ? '+' : ''}${round1(trueGapPts)} pts) — Watch OI Wall Reaction`,
      actionBullets: [
        `Check whether Nifty ${dir === 'gap-up' ? 'Call writers cover above' : 'Put writers defend below'} the opening strike in first 15 min.`,
        'Prefer confirmation on first 5m/15m pullback hold rather than chasing the 09:15:01 tick.',
      ],
      expiryCaution: 'Moderate gap: avoid fighting strong writer unwinding after 09:30 IST.',
      extremeGapWarning: false,
    };
  }
  return {
    gapClass: 'EXTREME',
    headline: `Extreme ${dir === 'gap-up' ? 'Gap-Up' : 'Gap-Down'} (${trueGapPts >= 0 ? '+' : ''}${round1(trueGapPts)} pts) — Elevated Gap-Fade Risk`,
    actionBullets: [
      `Large ${dir} often exhausts overnight stops; wait for 09:15–09:30 IST candle close before directional entries.`,
      'Continuation requires first 15m holding outside the gap with sustained OI unwinding; failure risks sharp fade toward prior close.',
    ],
    expiryCaution: 'EXTREME GAP: high gamma & option IV-crush risk at open — verify Expiry Alpha v6.0 VIX/ORB exhaustion gate.',
    extremeGapWarning: true,
  };
}

export function evaluateEtfBreadthSignal(spreads: EtfFactorSpreads | null | undefined): EtfBreadthSignal {
  const sminMinusInda = spreads?.sminMinusIndaPct ?? null;
  const glinMinusInda = spreads?.glinMinusIndaPct ?? null;
  const incoMinusInda = spreads?.incoMinusIndaPct ?? null;
  const niftyProxyAvgPct = spreads?.niftyProxyAvgPct ?? null;

  if (sminMinusInda === null) {
    return {
      sminMinusIndaPct: null,
      glinMinusIndaPct: glinMinusInda,
      incoMinusIndaPct: incoMinusInda,
      niftyProxyAvgPct,
      label: 'UNAVAILABLE',
      note: 'Waiting for SMIN / INDA US quotes.',
    };
  }
  if (sminMinusInda >= 0.45) {
    return {
      sminMinusIndaPct: sminMinusInda,
      glinMinusIndaPct: glinMinusInda,
      incoMinusIndaPct: incoMinusInda,
      niftyProxyAvgPct,
      label: 'SMALL_CAP_LEADING',
      note: `Overseas small-caps outperforming large-caps by +${sminMinusInda.toFixed(2)}% — constructive mid/small-cap breadth.`,
    };
  }
  if (sminMinusInda <= -0.45) {
    return {
      sminMinusIndaPct: sminMinusInda,
      glinMinusIndaPct: glinMinusInda,
      incoMinusIndaPct: incoMinusInda,
      niftyProxyAvgPct,
      label: 'SMALL_CAP_LAGGING',
      note: `SMIN lags INDA by ${sminMinusInda.toFixed(2)}% — overseas FII caution in mid/small-caps; be selective on breakouts.`,
    };
  }
  return {
    sminMinusIndaPct: sminMinusInda,
    glinMinusIndaPct: glinMinusInda,
    incoMinusIndaPct: incoMinusInda,
    niftyProxyAvgPct,
    label: 'BALANCED',
    note: `SMIN vs INDA spread (${sminMinusInda >= 0 ? '+' : ''}${sminMinusInda.toFixed(2)}%) shows balanced broad-cap appetite.`,
  };
}

export function detectAdrPairDivergences(
  adrParity: AdrInrParityQuote[],
  thresholdPct = 0.8,
): AdrPairDivergence[] {
  const bySym = new Map(adrParity.map((a) => [a.adrSymbol.toUpperCase(), a]));
  const pairs: Array<{ a: string; b: string; sector: string }> = [
    { a: 'HDB', b: 'IBN', sector: 'Private Banks' },
    { a: 'INFY', b: 'WIT', sector: 'IT Services' },
    { a: 'INFY', b: 'CTSH', sector: 'IT Bellwethers' },
  ];
  const out: AdrPairDivergence[] = [];
  for (const p of pairs) {
    const qa = bySym.get(p.a);
    const qb = bySym.get(p.b);
    if (!qa || !qb || qa.impliedInrGapPct === null || qb.impliedInrGapPct === null) continue;
    const leader = qa.impliedInrGapPct >= qb.impliedInrGapPct ? qa : qb;
    const laggard = qa.impliedInrGapPct >= qb.impliedInrGapPct ? qb : qa;
    const spread = round2(leader.impliedInrGapPct! - laggard.impliedInrGapPct!);
    const flagged = spread >= thresholdPct;
    out.push({
      pair: `${p.a} vs ${p.b}`,
      sector: p.sector,
      leaderSymbol: leader.indiaTicker ?? leader.adrSymbol,
      laggardSymbol: laggard.indiaTicker ?? laggard.adrSymbol,
      leaderPct: leader.impliedInrGapPct!,
      laggardPct: laggard.impliedInrGapPct!,
      spreadPct: spread,
      flagged,
      note: flagged
        ? `${leader.indiaTicker ?? leader.adrSymbol} leads ${laggard.indiaTicker ?? laggard.adrSymbol} by +${spread.toFixed(2)}% (INR adj) — watch relative pairs.`
        : `${p.sector} ADRs aligned within ${spread.toFixed(2)}%.`,
    });
  }
  return out;
}

export function computeSessionHandover(params: {
  livePrice: number;
  niftyPrevClose: number;
  nearBasisPts: number;
  session2Close: number | null | undefined;
}): GiftSessionHandover {
  const s2 =
    typeof params.session2Close === 'number' && Number.isFinite(params.session2Close) && params.session2Close > 0
      ? params.session2Close
      : null;
  if (s2 === null) {
    return {
      label: 'INSUFFICIENT_DATA',
      session2Close: null,
      s2MovePts: null,
      s1MovePts: null,
      reversalAlert: false,
      note: 'Record or stream the 02:45 IST Session 2 close to enable S2→S1 handover analysis.',
    };
  }
  const s2MovePts = round1(s2 - params.niftyPrevClose - params.nearBasisPts);
  const s1MovePts = round1(params.livePrice - s2);
  const opp = s2MovePts * s1MovePts < 0;
  if (opp && Math.abs(s1MovePts) >= 40) {
    const strong = Math.abs(s1MovePts) >= 80;
    return {
      label: 'S2_TO_S1_REVERSAL',
      session2Close: round1(s2),
      s2MovePts,
      s1MovePts,
      reversalAlert: strong,
      note: `Overnight S2 ${s2MovePts >= 0 ? '+' : ''}${s2MovePts} pts, but Asia S1 reversing ${s1MovePts >= 0 ? '+' : ''}${s1MovePts} pts${strong ? ' (strong fade/absorption)' : ''}.`,
    };
  }
  if (!opp && Math.abs(s2MovePts) >= 25 && Math.abs(s1MovePts) >= 25) {
    return {
      label: 'ACCELERATING',
      session2Close: round1(s2),
      s2MovePts,
      s1MovePts,
      reversalAlert: false,
      note: `Aligned momentum: S2 ${s2MovePts >= 0 ? '+' : ''}${s2MovePts} pts followed by S1 ${s1MovePts >= 0 ? '+' : ''}${s1MovePts} pts.`,
    };
  }
  return {
    label: 'MIXED',
    session2Close: round1(s2),
    s2MovePts,
    s1MovePts,
    reversalAlert: false,
    note: `Muted handover: S2 ${s2MovePts >= 0 ? '+' : ''}${s2MovePts} pts → S1 ${s1MovePts >= 0 ? '+' : ''}${s1MovePts} pts.`,
  };
}

export function computeGiftIntel(params: {
  nowMs?: number;
  livePrice?: number | null;
  source?: GiftDataSource;
  sourceDetail?: string;
  isDelayed?: boolean;
  feedLagSec?: number | null;
  niftyPrevClose: number;
  nearBasisPts: number;
  basisSource: string;
  session2Close?: number | null;
  globalPulse: GlobalPulseSnapshot | null;
}): GiftNiftyIntelSnapshot {
  const nowMs = params.nowMs ?? Date.now();
  const prevClose = params.niftyPrevClose > 0 ? round1(params.niftyPrevClose) : 24000;
  const nearBasisPts = Number.isFinite(params.nearBasisPts) ? round1(params.nearBasisPts) : 0;
  const nearBasisPct = prevClose > 0 ? round2((nearBasisPts / prevClose) * 100) : 0;

  const modelEstimate = estimateImpliedOpenFromGlobalPulse({
    niftyPrevClose: prevClose,
    nearBasisPts,
    globalPulse: params.globalPulse,
  });

  const hasLive = typeof params.livePrice === 'number' && Number.isFinite(params.livePrice) && params.livePrice > 0;
  const source: GiftDataSource = hasLive ? (params.source ?? 'MANUAL') : 'MODEL_EST';
  const price = hasLive ? round1(params.livePrice!) : modelEstimate.estPrice;
  const sourceDetail =
    params.sourceDetail ??
    (source === 'MODEL_EST'
      ? `Indicative estimate (${modelEstimate.anchorUsed.replace(/_/g, ' ')}) — no live NSEIX tick received yet`
      : source);

  const rawGapPts = round1(price - prevClose);
  const rawGapPct = prevClose > 0 ? round2((rawGapPts / prevClose) * 100) : 0;
  const trueGapPts = round1(rawGapPts - nearBasisPts);
  const trueGapPct = prevClose > 0 ? round2((trueGapPts / prevClose) * 100) : 0;

  const macroExpectedPct = modelEstimate.macroImpliedPct;
  const macroExpectedPts = round1((macroExpectedPct / 100) * prevClose);
  const divergencePct = round2(trueGapPct - macroExpectedPct);
  const divergencePts = round1(trueGapPts - macroExpectedPts);

  const divergenceLabel: GiftDivergenceLabel =
    divergencePct >= 0.25 ? 'RESILIENT' : divergencePct <= -0.25 ? 'HEADWIND' : 'ALIGNED';
  const divergenceNote =
    divergenceLabel === 'RESILIENT'
      ? `GIFT outperforms macro-implied open by +${divergencePts} pts (+${divergencePct.toFixed(2)}%) — signals India/FII absorption.`
      : divergenceLabel === 'HEADWIND'
        ? `GIFT lags macro-implied open by ${divergencePts} pts (${divergencePct.toFixed(2)}%) — hidden domestic headwind / distribution warning.`
        : `GIFT tracks global macro cues closely (${divergencePts >= 0 ? '+' : ''}${divergencePts} pts).`;

  const sessionMeta = classifyGiftSession(nowMs);
  const sessionHandover = computeSessionHandover({
    livePrice: price,
    niftyPrevClose: prevClose,
    nearBasisPts,
    session2Close: params.session2Close,
  });
  const playbook = classifyGapPlaybook(trueGapPts);
  const etfBreadth = evaluateEtfBreadthSignal(params.globalPulse?.etfSpreads);
  const adrParity = params.globalPulse?.adrInrParity ?? [];
  const adrPairDivergences = detectAdrPairDivergences(adrParity);

  const alertTriggers: string[] = [];
  if (Math.abs(trueGapPts) >= 120) {
    alertTriggers.push(`LARGE_GAP:${trueGapPts >= 0 ? '+' : ''}${trueGapPts}pts`);
  }
  if (Math.abs(divergencePct) >= 0.5) {
    alertTriggers.push(`DIVERGENCE:${divergenceLabel}:${divergencePct >= 0 ? '+' : ''}${divergencePct}%`);
  }
  if (sessionHandover.reversalAlert) {
    alertTriggers.push(`S1_REVERSAL:${sessionHandover.s1MovePts}pts`);
  }

  return {
    asOfIso: new Date(nowMs).toISOString(),
    source,
    sourceDetail,
    isDelayed: Boolean(params.isDelayed || source === 'TV_DELAYED'),
    feedLagSec: params.feedLagSec ?? null,
    session: sessionMeta.session,
    sessionLabel: sessionMeta.label,
    price,
    niftyPrevClose: prevClose,
    nearBasisPts,
    nearBasisPct,
    basisSource: params.basisSource,
    rawGapPts,
    rawGapPct,
    trueGapPts,
    trueGapPct,
    macroExpectedPct,
    macroExpectedPts,
    divergencePts,
    divergencePct,
    divergenceLabel,
    divergenceNote,
    modelEstimate,
    sessionHandover,
    playbook,
    etfBreadth,
    indiaEtfs: params.globalPulse?.indiaEtfs ?? [],
    indiaAdrs: params.globalPulse?.indiaAdrs ?? [],
    adrParity,
    adrPairDivergences,
    tailwindSectors: params.globalPulse?.transmission?.tailwindSectors ?? [],
    headwindSectors: params.globalPulse?.transmission?.headwindSectors ?? [],
    openImpactBullets: params.globalPulse?.transmission?.openImpactBullets ?? [],
    globalRiskScore: params.globalPulse?.riskScore ?? 0,
    globalRiskLabel: params.globalPulse?.riskLabel ?? 'NEUTRAL',
    usdInr: params.globalPulse?.usdInr ?? null,
    usdInrChangePct: params.globalPulse?.usdInrChangePct ?? null,
    indiaVix: params.globalPulse?.indiaVix ?? null,
    alertTriggers,
  };
}

/**
 * Empirical gap-fill, fade vs continuation, and basis prediction error stats
 * computed from historical `gift_nifty_snapshots` rows paired with realized NSE Nifty OHLC.
 */
export function computeGapFillAnalytics(rows: GiftSnapshotOutcomeRow[]): GapFillAnalytics {
  const emptyBucket = (gapClass: GiftGapClass): GapFillBucketStat => ({
    gapClass,
    count: 0,
    filledCount: 0,
    fillRatePct: null,
    continuationCount: 0,
    continuationRatePct: null,
    avgOpenVsPredErrorPts: null,
  });

  const buckets: Record<GiftGapClass, { stat: GapFillBucketStat; errSum: number }> = {
    FLAT: { stat: emptyBucket('FLAT'), errSum: 0 },
    MODERATE: { stat: emptyBucket('MODERATE'), errSum: 0 },
    EXTREME: { stat: emptyBucket('EXTREME'), errSum: 0 },
  };

  let sampleCount = 0;
  let filledTotal = 0;
  let fadeTotal = 0;
  let continuationTotal = 0;
  let basisErrorSum = 0;
  let absOpenErrSum = 0;

  for (const r of rows) {
    if (
      r.niftyOpen === null ||
      r.niftyClose === null ||
      !Number.isFinite(r.niftyOpen) ||
      !Number.isFinite(r.niftyClose) ||
      !Number.isFinite(r.niftyPrevClose) ||
      r.niftyPrevClose <= 0
    ) {
      continue;
    }
    const predGap = r.trueGapPts;
    const cls = classifyGapPlaybook(predGap).gapClass;
    const actualOpenGap = r.niftyOpen - r.niftyPrevClose;
    const openError = actualOpenGap - predGap;
    const dayHigh = r.niftyDayHigh ?? Math.max(r.niftyOpen, r.niftyClose);
    const dayLow = r.niftyDayLow ?? Math.min(r.niftyOpen, r.niftyClose);

    // Gap fill: price retraced across yesterday's close during the session
    const filled =
      actualOpenGap > 10
        ? dayLow <= r.niftyPrevClose
        : actualOpenGap < -10
          ? dayHigh >= r.niftyPrevClose
          : true;

    const continued =
      actualOpenGap > 10
        ? r.niftyClose > r.niftyOpen
        : actualOpenGap < -10
          ? r.niftyClose < r.niftyOpen
          : false;

    const faded =
      actualOpenGap > 10
        ? r.niftyClose < r.niftyOpen
        : actualOpenGap < -10
          ? r.niftyClose > r.niftyOpen
          : false;

    sampleCount += 1;
    if (filled) filledTotal += 1;
    if (faded) fadeTotal += 1;
    if (continued) continuationTotal += 1;
    basisErrorSum += openError;
    absOpenErrSum += Math.abs(openError);

    const b = buckets[cls];
    b.stat.count += 1;
    if (filled) b.stat.filledCount += 1;
    if (continued) b.stat.continuationCount += 1;
    b.errSum += openError;
  }

  for (const key of ['FLAT', 'MODERATE', 'EXTREME'] as const) {
    const b = buckets[key];
    if (b.stat.count > 0) {
      b.stat.fillRatePct = round1((b.stat.filledCount / b.stat.count) * 100);
      b.stat.continuationRatePct = round1((b.stat.continuationCount / b.stat.count) * 100);
      b.stat.avgOpenVsPredErrorPts = round1(b.errSum / b.stat.count);
    }
  }

  return {
    sampleCount,
    overallFillRatePct: sampleCount > 0 ? round1((filledTotal / sampleCount) * 100) : null,
    fadeRatePct: sampleCount > 0 ? round1((fadeTotal / sampleCount) * 100) : null,
    continuationRatePct: sampleCount > 0 ? round1((continuationTotal / sampleCount) * 100) : null,
    avgBasisErrorPts: sampleCount > 0 ? round1(basisErrorSum / sampleCount) : null,
    avgAbsOpenErrorPts: sampleCount > 0 ? round1(absOpenErrSum / sampleCount) : null,
    byBucket: {
      FLAT: buckets.FLAT.stat,
      MODERATE: buckets.MODERATE.stat,
      EXTREME: buckets.EXTREME.stat,
    },
    calibrationNote:
      sampleCount < 20
        ? `Collecting journal samples (${sampleCount}/20 completed sessions) before auto-calibrating basis weights.`
        : `Calibrated across ${sampleCount} sessions · avg basis bias ${round1(basisErrorSum / sampleCount) >= 0 ? '+' : ''}${round1(basisErrorSum / sampleCount)} pts.`,
  };
}
