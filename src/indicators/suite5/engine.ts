import {
  computeAdxSeries,
  computeAtrSeries,
  computeEmaSeries,
  computeFibState,
  computeMacdSeriesRaw,
  computePivotHigh,
  computePivotLow,
  computeSingleTfSnapshot,
  computeSmaSeries,
  fibZoneLabel,
} from './mtfAggregator.ts';
import { computeInrPositionSize, computeRiskReward, evaluateIstSession } from './riskAndSession.ts';
import { computeSuite5Sentiment } from './sentiment.ts';
import {
  DEFAULT_SUITE5_CONFIG,
  type Suite5AnalysisResult,
  type Suite5Bar,
  type Suite5Config,
  type Suite5FibLevel,
  type Suite5MacdPoint,
  type Suite5SentimentSummary,
  type Suite5SrZone,
  type Suite5SweepEvent,
  type Suite5TfRow,
  type Suite5TimeframeKey,
  type Suite5TradeLogItem,
} from './types.ts';

const FIB_RATIOS = [0.0, 0.236, 0.382, 0.5, 0.618, 0.786, 1.0, 1.272, 1.618];
const FIB_LABELS = ['0%', '23.6%', '38.2%', '50%', '61.8%', '78.6%', '100%', '127.2%', '161.8%'];

const TF_ORDER: Array<{ tf: Suite5TimeframeKey; label: string }> = [
  { tf: 'M', label: '1M' },
  { tf: 'W', label: '1W' },
  { tf: 'D', label: '1D' },
  { tf: '240', label: '4H' },
  { tf: '60', label: '1H' },
  { tf: '15', label: '15m' },
  { tf: '5', label: '5m' },
];

function computeCascade(flags: boolean[]): number {
  let count = 0;
  for (const f of flags) {
    if (f) count += 1;
    else break;
  }
  return count;
}

function gradeLetter(score: number): 'A' | 'B' | 'C' {
  return score >= 70 ? 'A' : score >= 50 ? 'B' : 'C';
}

function fmtShortDate(ts: number): string {
  const d = new Date(ts + 5.5 * 60 * 60 * 1000);
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
  return `${d.getUTCDate()} ${mon}`;
}

export function runSuite5Analysis(params: {
  symbol: string;
  chartInterval: string;
  chartBars: Suite5Bar[];
  mtfBars: Partial<Record<Suite5TimeframeKey, Suite5Bar[]>>;
  sentimentProxies?: Array<{
    id: string;
    label: string;
    price: number | null;
    chgPct: number | null;
    aboveEma20?: boolean | null;
    invertRiskOff: boolean;
    weight: number;
  }>;
  config?: Partial<Suite5Config>;
}): Suite5AnalysisResult {
  const cfg: Suite5Config = { ...DEFAULT_SUITE5_CONFIG, ...params.config };
  const bars = [...params.chartBars].sort((a, b) => a.timestamp - b.timestamp);
  const isIntraday = ['1m', '3m', '5m', '15m', '30m', '1h', '60', '240', '4h'].includes(
    params.chartInterval.toLowerCase(),
  );

  // -------------------------------------------------------------------------
  // 1. Single-pass MTF Dashboard Rows (6 timeframes)
  // -------------------------------------------------------------------------
  const rows: Suite5TfRow[] = [];
  const htfAboveSoFar: boolean[] = [];

  for (const { tf, label } of TF_ORDER) {
    const tfBars = params.mtfBars[tf] ?? (tf === 'D' ? bars : []);
    const row = computeSingleTfSnapshot({
      tf,
      tfLabel: label,
      bars: tfBars,
      cfg,
      htfAboveFlags: [...htfAboveSoFar],
    });
    rows.push(row);
    htfAboveSoFar.push(row.aboveZero);
  }

  const [rM, rW, rD, rH4, rH1, rM15, rM5] = rows;
  const maxScore = 28; // 7+6+5+4+3+2+1
  const score =
    (rM.aboveZero ? 7 : -7) +
    (rW.aboveZero ? 6 : -6) +
    (rD.aboveZero ? 5 : -5) +
    (rH4.aboveZero ? 4 : -4) +
    (rH1.aboveZero ? 3 : -3) +
    (rM15.aboveZero ? 2 : -2) +
    (rM5.aboveZero ? 1 : -1);

  const bullCount = rows.filter((r) => r.bullMacd).length;
  const bearCount = rows.length - bullCount;
  const bullConfluence = bullCount >= cfg.confN;
  const bearConfluence = bearCount >= cfg.confN;
  const bullCascade = computeCascade(rows.map((r) => r.bullMacd));
  const bearCascade = computeCascade(rows.map((r) => !r.bullMacd));

  const bias: Suite5AnalysisResult['bias'] =
    rM.bullMacd && rW.bullMacd && rD.bullMacd
      ? 'BULL'
      : !rM.bullMacd && !rW.bullMacd && !rD.bullMacd
        ? 'BEAR'
        : 'MIXED';

  const avgSQ = Math.round(rows.reduce((s, r) => s + r.sq, 0) / rows.length);
  const maxSQ = Math.max(...rows.map((r) => r.sq));

  const candleBullCount = rows.filter((r) => r.candleBias === 1).length;
  const candleBearCount = rows.filter((r) => r.candleBias === -1).length;
  const candleAlignScore = score > 0 ? candleBullCount : candleBearCount;

  // -------------------------------------------------------------------------
  // 2. Sentiment (INDIAVIX, NIFTY, USDINR, BANKNIFTY)
  // -------------------------------------------------------------------------
  const sentiment: Suite5SentimentSummary = computeSuite5Sentiment({
    proxies: params.sentimentProxies ?? [],
    cfg,
  });

  // -------------------------------------------------------------------------
  // 3. Chart-TF Core Series (unconditional rolling computations)
  // -------------------------------------------------------------------------
  const closes = bars.map((b) => b.close);
  const vols = bars.map((b) => Math.max(0, b.volume ?? 0));
  const { macd, signal, hist } = computeMacdSeriesRaw(closes, cfg.fastLen, cfg.slowLen, cfg.signalLen);
  const ema7Arr = computeEmaSeries(closes, cfg.ema7Len);
  const ema50Arr = computeEmaSeries(closes, cfg.ema50Len);
  const ema200Arr = computeEmaSeries(closes, cfg.ema200Len);
  const xoFastArr = computeEmaSeries(closes, cfg.xoFastLen);
  const xoSlowArr = computeEmaSeries(closes, cfg.xoSlowLen);
  const atrArr = computeAtrSeries(bars, cfg.xoAtrLen);
  const adxArr = computeAdxSeries(bars, cfg.adxLen);
  const atrPctArr = bars.map((b, i) =>
    Number.isFinite(atrArr[i]) && b.close > 0 ? (atrArr[i] / b.close) * 100 : NaN,
  );
  const atrPctSma50 = computeSmaSeries(
    atrPctArr.map((v) => (Number.isFinite(v) ? v : 0)),
    50,
  );
  const volSma20 = computeSmaSeries(vols, 20);

  // Pivot arrays for divergences & sweeps
  const divPhP = computePivotHigh(closes, cfg.pivLB);
  const divPlP = computePivotLow(closes, cfg.pivLB);
  const divPhM = computePivotHigh(macd, cfg.pivLB);
  const divPlM = computePivotLow(macd, cfg.pivLB);

  const lqPh = computePivotHigh(bars.map((b) => b.high), cfg.lqLen);
  const lqPl = computePivotLow(bars.map((b) => b.low), cfg.lqLen);

  // -------------------------------------------------------------------------
  // 4. Bar-by-bar State Machine (Crossover-gated 500-bar targets, Partial T1->BE)
  // -------------------------------------------------------------------------
  let xoState: 'PCO' | 'NCO' | '' = '';
  let xoBullT1: number | null = null;
  let xoBullT2: number | null = null;
  let xoBearT1: number | null = null;
  let xoBearT2: number | null = null;
  let xoActiveBullT1: number | null = null;
  let xoActiveBullT2: number | null = null;
  let xoActiveBearT1: number | null = null;
  let xoActiveBearT2: number | null = null;
  let xoActiveBullSL: number | null = null;
  let xoActiveBearSL: number | null = null;

  let ptDir: 'BULL' | 'BEAR' | '' = '';
  let ptEntryPrices: number[] = [];
  let ptRisk: number | null = null;
  let ptQtyUnits: number | null = null;
  let ptPartialDone = false;
  let ptPartialPx: number | null = null;
  let ptGrade: 'A' | 'B' | 'C' | '' = '';
  let ptGradeVal: number | null = null;
  let tradeBarCount = 0;

  let stTrades = 0;
  let stWins = 0;
  let stGrossWin = 0;
  let stGrossLoss = 0;
  let stEquityR = 0;
  let stPeakR = 0;
  let stMaxDD = 0;

  const log: Suite5TradeLogItem[] = [];
  const sweeps: Suite5SweepEvent[] = [];
  const macdSeries: Suite5MacdPoint[] = [];

  let lqHi: number | null = null;
  let lqLo: number | null = null;
  let lastFadeUpBar = -999;
  let lastFadeDnBar = -999;

  // Grade helper
  const lastIdx = bars.length - 1;
  const chartFib = lastIdx >= 0 ? computeFibState(bars, cfg.pivLB, lastIdx) : { fibHigh: null, fibLow: null, fibDir: 1 as const, fibZone: 0 };
  const fibGoldBull = chartFib.fibDir === 1 && (chartFib.fibZone === 2 || chartFib.fibZone === 3);
  const fibGoldBear = chartFib.fibDir === -1 && (chartFib.fibZone === 2 || chartFib.fibZone === 3);
  const fibWideBull = chartFib.fibDir === 1 && chartFib.fibZone >= 1 && chartFib.fibZone <= 4;
  const fibWideBear = chartFib.fibDir === -1 && chartFib.fibZone >= 1 && chartFib.fibZone <= 4;

  const lastMacd = lastIdx >= 0 ? macd[lastIdx] : 0;
  let rkLo = Infinity;
  let rkHi = -Infinity;
  for (let k = Math.max(0, lastIdx - cfg.macdRkLen + 1); k <= lastIdx; k += 1) {
    if (macd[k] < rkLo) rkLo = macd[k];
    if (macd[k] > rkHi) rkHi = macd[k];
  }
  const rkChart = rkHi === rkLo ? 50 : ((lastMacd - rkLo) / (rkHi - rkLo)) * 100;
  const gAdx = Number.isFinite(adxArr[lastIdx]) ? Math.min(adxArr[lastIdx] / 40, 1) : 0;
  const gVol =
    Number.isFinite(volSma20[lastIdx]) && volSma20[lastIdx] > 0
      ? Math.min(vols[lastIdx] / volSma20[lastIdx] / 2, 1)
      : 0.5;
  const useSn = cfg.snOn && sentiment.score !== null;
  const gSnB = sentiment.score !== null ? (sentiment.score + 100) / 200 : 0.5;
  const gSnR = sentiment.score !== null ? (100 - sentiment.score) / 200 : 0.5;
  const wSum = Math.max(
    cfg.wConf + cfg.gwAdx + cfg.wVolG + cfg.wFibG + cfg.wCndl + cfg.wRankG + (useSn ? cfg.wSentG : 0),
    0.0001,
  );
  const tfLen = Math.max(1, rows.length);
  const gradeBull = Number(
    (
      ((cfg.wConf * (bullCount / tfLen) +
        cfg.gwAdx * gAdx +
        cfg.wVolG * gVol +
        cfg.wFibG * (fibGoldBull ? 1 : fibWideBull ? 0.5 : 0) +
        cfg.wCndl * (candleBullCount / tfLen) +
        cfg.wRankG * (rkChart / 100) +
        (useSn ? cfg.wSentG * gSnB : 0)) /
        wSum) *
      100
    ).toFixed(1),
  );
  const gradeBear = Number(
    (
      ((cfg.wConf * (bearCount / tfLen) +
        cfg.gwAdx * gAdx +
        cfg.wVolG * gVol +
        cfg.wFibG * (fibGoldBear ? 1 : fibWideBear ? 0.5 : 0) +
        cfg.wCndl * (candleBearCount / tfLen) +
        cfg.wRankG * ((100 - rkChart) / 100) +
        (useSn ? cfg.wSentG * gSnR : 0)) /
        wSum) *
      100
    ).toFixed(1),
  );

  // HTF rejection filter from Daily candle
  const htfRejectingBull = cfg.htfCandleFilter && rD.candleRej && rD.candleRejDir === -1;
  const htfRejectingBear = cfg.htfCandleFilter && rD.candleRej && rD.candleRejDir === 1;
  const htfBullOk = !htfRejectingBear;
  const htfBearOk = !htfRejectingBull;

  const minAlign = cfg.macdFilterMode === 'Strict (3/3)' ? 3 : 2;
  const macdBullFilter = (rH1.macdUp ? 1 : 0) + (rH4.macdUp ? 1 : 0) + (rD.macdUp ? 1 : 0) >= minAlign;
  const macdBearFilter = (!rH1.macdUp ? 1 : 0) + (!rH4.macdUp ? 1 : 0) + (!rD.macdUp ? 1 : 0) >= minAlign;

  // Precompute optional HTF MACD overlay aligned strictly by timestamp (no lookahead)
  const htfOverlayTf: 'None' | Suite5TimeframeKey = cfg.pnOvSel ?? 'None';
  const htfBarsForOverlay =
    htfOverlayTf !== 'None' ? (params.mtfBars[htfOverlayTf] ?? []) : [];
  const htfSorted = [...htfBarsForOverlay].sort((a, b) => a.timestamp - b.timestamp);
  const htfRaw =
    htfSorted.length > 0
      ? computeMacdSeriesRaw(
          htfSorted.map((x) => x.close),
          cfg.fastLen,
          cfg.slowLen,
          cfg.signalLen,
        )
      : null;

  const lookupHtfMacd = (ts: number, kScale: number): { htfMacd: number | null; htfSignal: number | null } => {
    if (!htfRaw || htfSorted.length === 0) return { htfMacd: null, htfSignal: null };
    let lo = 0;
    let hi = htfSorted.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (htfSorted[mid].timestamp <= ts) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    const useIdx = !cfg.rtMtf && best >= 1 ? best - 1 : best;
    if (useIdx < 0) return { htfMacd: null, htfSignal: null };
    return {
      htfMacd: Number((htfRaw.macd[useIdx] * kScale).toFixed(4)),
      htfSignal: Number((htfRaw.signal[useIdx] * kScale).toFixed(4)),
    };
  };

  for (let i = 0; i < bars.length; i += 1) {
    const b = bars[i];
    const atr = Number.isFinite(atrArr[i]) ? atrArr[i] : b.high - b.low;
    const prevBull = i >= 1 ? closes[i - 1] > xoFastArr[i - 1] && closes[i - 1] > xoSlowArr[i - 1] : false;
    const prevBear = i >= 1 ? closes[i - 1] < xoFastArr[i - 1] && closes[i - 1] < xoSlowArr[i - 1] : false;
    const prevGray = !prevBull && !prevBear;

    const xoBull = closes[i] > xoFastArr[i] && closes[i] > xoSlowArr[i];
    const xoBear = closes[i] < xoFastArr[i] && closes[i] < xoSlowArr[i];
    const xoCrossUp = i >= 1 && xoFastArr[i - 1] <= xoSlowArr[i - 1] && xoFastArr[i] > xoSlowArr[i];
    const xoCrossDn = i >= 1 && xoFastArr[i - 1] >= xoSlowArr[i - 1] && xoFastArr[i] < xoSlowArr[i];

    if (xoCrossUp) xoState = 'PCO';
    else if (xoCrossDn) xoState = 'NCO';

    // Crossover-gated 500-bar target lookup (per handover rule)
    if (xoCrossUp || xoCrossDn) {
      const lookStart = Math.max(0, i - cfg.xoLookback);
      let maxBull = -Infinity;
      let minBear = Infinity;
      let sumXo = 0;
      let cntXo = 0;
      let sumXu = 0;
      let cntXu = 0;
      let openBase = b.close;

      for (let k = lookStart; k <= i; k += 1) {
        if (closes[k] > xoFastArr[k] && closes[k] > xoSlowArr[k] && closes[k] > maxBull) maxBull = closes[k];
        if (closes[k] < xoFastArr[k] && closes[k] < xoSlowArr[k] && closes[k] < minBear) minBear = closes[k];
        if (k >= 1 && xoFastArr[k - 1] <= xoSlowArr[k - 1] && xoFastArr[k] > xoSlowArr[k]) {
          sumXo += closes[k];
          cntXo += 1;
          openBase = bars[k].open;
        }
        if (k >= 1 && xoFastArr[k - 1] >= xoSlowArr[k - 1] && xoFastArr[k] < xoSlowArr[k]) {
          sumXu += closes[k];
          cntXu += 1;
        }
      }
      const avgXo = cntXo > 0 ? sumXo / cntXo : b.close;
      const avgXu = cntXu > 0 ? sumXu / cntXu : b.close;
      if (!Number.isFinite(maxBull)) maxBull = b.close;
      if (!Number.isFinite(minBear)) minBear = b.close;

      xoBullT1 = openBase + (maxBull - avgXo) / 2;
      xoBullT2 = openBase + (maxBull - avgXo);
      xoBearT1 = openBase - (avgXu - minBear) / 2;
      xoBearT2 = openBase - avgXu + minBear;

      if (xoCrossUp) {
        xoActiveBullT1 = xoBullT1;
        xoActiveBullT2 = xoBullT2;
        xoActiveBullSL = b.low - atr;
        xoActiveBearT1 = null;
        xoActiveBearT2 = null;
        xoActiveBearSL = null;
      } else {
        xoActiveBearT1 = xoBearT1;
        xoActiveBearT2 = xoBearT2;
        xoActiveBearSL = b.high + atr;
        xoActiveBullT1 = null;
        xoActiveBullT2 = null;
        xoActiveBullSL = null;
      }
    }

    // Track MACD histogram fade & liquidity sweeps
    const fade: -1 | 0 | 1 =
      i >= 2 && hist[i - 1] > 0 && hist[i - 1] > hist[i - 2] && hist[i] < hist[i - 1]
        ? 1
        : i >= 2 && hist[i - 1] < 0 && hist[i - 1] < hist[i - 2] && hist[i] > hist[i - 1]
          ? -1
          : 0;
    if (fade === 1) lastFadeUpBar = i;
    if (fade === -1) lastFadeDnBar = i;

    if (lqPh[i] !== null) lqHi = lqPh[i];
    if (lqPl[i] !== null) lqLo = lqPl[i];
    const okBearFade = !cfg.lqReqFade || i - lastFadeUpBar <= cfg.lqFadeWin;
    const okBullFade = !cfg.lqReqFade || i - lastFadeDnBar <= cfg.lqFadeWin;

    if (lqHi !== null && b.high > lqHi && b.close < lqHi && okBearFade) {
      sweeps.push({ timestamp: b.timestamp, direction: 'BEAR', level: lqHi, close: b.close });
      lqHi = null;
    } else if (lqHi !== null && b.high > lqHi) {
      lqHi = null;
    }
    if (lqLo !== null && b.low < lqLo && b.close > lqLo && okBullFade) {
      sweeps.push({ timestamp: b.timestamp, direction: 'BULL', level: lqLo, close: b.close });
      lqLo = null;
    } else if (lqLo !== null && b.low < lqLo) {
      lqLo = null;
    }

    // Position state machine
    const sess = evaluateIstSession(b.timestamp, isIntraday, cfg);
    const bullT1Hit = xoActiveBullT1 !== null && b.high >= xoActiveBullT1;
    const bullT2Hit = xoActiveBullT2 !== null && b.high >= xoActiveBullT2;
    const bearT1Hit = xoActiveBearT1 !== null && b.low <= xoActiveBearT1;
    const bearT2Hit = xoActiveBearT2 !== null && b.low <= xoActiveBearT2;
    const bullSLHit = xoActiveBullSL !== null && b.low <= xoActiveBullSL;
    const bearSLHit = xoActiveBearSL !== null && b.high >= xoActiveBearSL;

    // Partial T1 -> Break-Even shift
    if (cfg.usePartial && ptDir === 'BULL' && !ptPartialDone && bullT1Hit && xoActiveBullT1 !== null) {
      ptPartialDone = true;
      ptPartialPx = xoActiveBullT1;
      if (cfg.beAfterT1 && ptEntryPrices.length > 0) {
        const be = ptEntryPrices.reduce((s, x) => s + x, 0) / ptEntryPrices.length;
        xoActiveBullSL = xoActiveBullSL === null ? be : Math.max(xoActiveBullSL, be);
      }
    }
    if (cfg.usePartial && ptDir === 'BEAR' && !ptPartialDone && bearT1Hit && xoActiveBearT1 !== null) {
      ptPartialDone = true;
      ptPartialPx = xoActiveBearT1;
      if (cfg.beAfterT1 && ptEntryPrices.length > 0) {
        const be = ptEntryPrices.reduce((s, x) => s + x, 0) / ptEntryPrices.length;
        xoActiveBearSL = xoActiveBearSL === null ? be : Math.min(xoActiveBearSL, be);
      }
    }

    const avgEntry = ptEntryPrices.length > 0 ? ptEntryPrices.reduce((s, x) => s + x, 0) / ptEntryPrices.length : null;
    const slLineBull = cfg.exitOnStopLine && ptDir === 'BULL' && bullSLHit;
    const slLineBear = cfg.exitOnStopLine && ptDir === 'BEAR' && bearSLHit;
    const bullTPFired = ptDir === 'BULL' && prevGray && xoBear;
    const bearTPFired = ptDir === 'BEAR' && prevGray && xoBull;
    const evEOD = sess.isEodSquareOff && ptDir !== '';
    const flipLoss =
      avgEntry !== null && ((bullTPFired && b.close < avgEntry) || (bearTPFired && b.close > avgEntry));
    const eodLoss =
      evEOD && avgEntry !== null && ((ptDir === 'BULL' && b.close < avgEntry) || (ptDir === 'BEAR' && b.close > avgEntry));

    const evSL = slLineBull || slLineBear || flipLoss || eodLoss;
    const evTP = (bullTPFired || bearTPFired || (evEOD && !eodLoss)) && !evSL;

    if ((evSL || evTP) && ptDir !== '' && avgEntry !== null) {
      const exitPx = slLineBull ? (xoActiveBullSL ?? b.close) : slLineBear ? (xoActiveBearSL ?? b.close) : b.close;
      const dirSign = ptDir === 'BULL' ? 1 : -1;
      if (ptRisk && ptRisk > 0) {
        const fracRem = ptPartialDone ? 1 - cfg.partialPct / 100 : 1;
        const rExit = (dirSign * (exitPx - avgEntry)) / ptRisk;
        const rPart = ptPartialDone && ptPartialPx !== null ? (dirSign * (ptPartialPx - avgEntry)) / ptRisk : 0;
        const rTot = rPart * (1 - fracRem) + rExit * fracRem;
        stTrades += 1;
        if (rTot > 0) {
          stWins += 1;
          stGrossWin += rTot;
        } else {
          stGrossLoss += -rTot;
        }
        stEquityR += rTot;
        stPeakR = Math.max(stPeakR, stEquityR);
        stMaxDD = Math.max(stMaxDD, stPeakR - stEquityR);
      }
      const openItem = log.find((x) => x.outcome === 'OPEN');
      if (openItem) {
        openItem.outcome = evSL ? 'SL' : 'TP';
        openItem.exitPx = exitPx;
        openItem.exitTimeMs = b.timestamp;
        const raw = ((exitPx - openItem.entryPx) / openItem.entryPx) * 100;
        openItem.pnlPct = Number((ptDir === 'BEAR' ? -raw : raw).toFixed(2));
      }
      ptDir = '';
      ptEntryPrices = [];
      ptPartialDone = false;
      ptPartialPx = null;
      tradeBarCount = 0;
    } else if (ptDir !== '') {
      tradeBarCount += 1;
    }

    if (bullT1Hit) xoActiveBullT1 = null;
    if (bullT2Hit) xoActiveBullT2 = null;
    if (bearT1Hit) xoActiveBearT1 = null;
    if (bearT2Hit) xoActiveBearT2 = null;

    if (cfg.trailStop) {
      if (xoActiveBullSL !== null && b.low - atr > xoActiveBullSL) xoActiveBullSL = b.low - atr;
      if (xoActiveBearSL !== null && b.high + atr < xoActiveBearSL) xoActiveBearSL = b.high + atr;
    }

    // Fresh Entries (respecting all quality gates: minGrade, regimeMode, fibGate, snGate)
    const volOk = !cfg.useVolFilter || (Number.isFinite(volSma20[i]) && vols[i] > volSma20[i]);
    const barAdx = adxArr[i];
    const barAtrPct = atrPctArr[i];
    const barVol = Number.isFinite(barAtrPct) && Number.isFinite(atrPctSma50[i]) && barAtrPct > atrPctSma50[i] * cfg.rgVolMult;
    const barTrend = Number.isFinite(barAdx) && barAdx >= cfg.rgAdxMin;
    const barRegime: 'TREND' | 'RANGE' | 'VOLATILE' = barVol ? 'VOLATILE' : barTrend ? 'TREND' : 'RANGE';
    const regimeOk =
      cfg.regimeMode === 'Off' ||
      (cfg.regimeMode === 'Block RANGE' ? barRegime !== 'RANGE' : barRegime === 'TREND');
    const gradeOkBull = cfg.minGrade === 'Off' || (cfg.minGrade === 'B' ? gradeBull >= 50 : gradeBull >= 70);
    const gradeOkBear = cfg.minGrade === 'Off' || (cfg.minGrade === 'B' ? gradeBear >= 50 : gradeBear >= 70);
    const fibOkBull =
      cfg.fibGate === 'Off' || (cfg.fibGate === 'Golden (38.2-61.8)' ? fibGoldBull : fibWideBull);
    const fibOkBear =
      cfg.fibGate === 'Off' || (cfg.fibGate === 'Golden (38.2-61.8)' ? fibGoldBear : fibWideBear);
    const snScoreVal = sentiment.score;
    const snOkBull =
      !cfg.snOn ||
      cfg.snGate === 'Off' ||
      snScoreVal === null ||
      (cfg.snGate === 'Block counter-sentiment' ? snScoreVal > -cfg.snThr : snScoreVal >= cfg.snThr);
    const snOkBear =
      !cfg.snOn ||
      cfg.snGate === 'Off' ||
      snScoreVal === null ||
      (cfg.snGate === 'Block counter-sentiment' ? snScoreVal < cfg.snThr : snScoreVal <= -cfg.snThr);

    const gateBull = regimeOk && fibOkBull && snOkBull && gradeOkBull;
    const gateBear = regimeOk && fibOkBear && snOkBear && gradeOkBear;

    if (ptDir === '' && prevGray && volOk && sess.sessionAllowed) {
      if (xoBull && macdBullFilter && htfBullOk && gateBull) {
        ptDir = 'BULL';
        ptEntryPrices = [b.close];
        const stopDist = xoActiveBullSL !== null ? Math.abs(b.close - xoActiveBullSL) : atr;
        ptRisk = Math.max(0.01, stopDist);
        const sizing = computeInrPositionSize({
          acctSize: cfg.acctSize,
          riskPct: cfg.riskPct,
          stopDistance: ptRisk,
          pointValue: cfg.pointValue,
          lotSize: cfg.lotSize,
        });
        ptQtyUnits = sizing.units;
        ptGradeVal = gradeBull;
        ptGrade = gradeLetter(gradeBull);
        log.unshift({
          type: '▲ ENTRY',
          entryTimeMs: b.timestamp,
          exitTimeMs: null,
          entryPx: b.close,
          exitPx: null,
          outcome: 'OPEN',
          pnlPct: null,
          grade: `${ptGrade} ${Math.round(ptGradeVal)}`,
        });
      } else if (xoBear && macdBearFilter && htfBearOk && gateBear) {
        ptDir = 'BEAR';
        ptEntryPrices = [b.close];
        const stopDist = xoActiveBearSL !== null ? Math.abs(xoActiveBearSL - b.close) : atr;
        ptRisk = Math.max(0.01, stopDist);
        const sizing = computeInrPositionSize({
          acctSize: cfg.acctSize,
          riskPct: cfg.riskPct,
          stopDistance: ptRisk,
          pointValue: cfg.pointValue,
          lotSize: cfg.lotSize,
        });
        ptQtyUnits = sizing.units;
        ptGradeVal = gradeBear;
        ptGrade = gradeLetter(gradeBear);
        log.unshift({
          type: '▼ ENTRY',
          entryTimeMs: b.timestamp,
          exitTimeMs: null,
          entryPx: b.close,
          exitPx: null,
          outcome: 'OPEN',
          pnlPct: null,
          grade: `${ptGrade} ${Math.round(ptGradeVal)}`,
        });
      }
    }

    // Build MACD sub-pane point (keep last 160 bars for crisp rendering)
    if (i >= Math.max(0, bars.length - 160)) {
      const kScale = cfg.pnUsePct && b.close > 0 ? 100 / b.close : 1;
      const cross: 'PCO' | 'NCO' | null =
        i >= 1 && macd[i - 1] <= signal[i - 1] && macd[i] > signal[i]
          ? 'PCO'
          : i >= 1 && macd[i - 1] >= signal[i - 1] && macd[i] < signal[i]
            ? 'NCO'
            : null;
      const pctGap = b.close > 0 ? (Math.abs(macd[i] - signal[i]) / b.close) * 100 : 999;
      const converge =
        i >= 1 && ((macd[i] > signal[i] && macd[i] < macd[i - 1]) || (macd[i] < signal[i] && macd[i] > macd[i - 1]));
      const preX = cfg.preXWarn && pctGap < cfg.preXPct && converge;
      const divCode: -2 | -1 | 0 | 1 | 2 =
        divPlP[i] !== null && divPlM[i] !== null
          ? 1
          : divPhP[i] !== null && divPhM[i] !== null
            ? -1
            : 0;
      const htfOv = lookupHtfMacd(b.timestamp, kScale);
      macdSeries.push({
        timestamp: b.timestamp,
        dateLabel: fmtShortDate(b.timestamp),
        close: Number(b.close.toFixed(2)),
        macd: Number((macd[i] * kScale).toFixed(4)),
        signal: Number((signal[i] * kScale).toFixed(4)),
        hist: Number((hist[i] * kScale).toFixed(4)),
        htfMacd: htfOv.htfMacd,
        htfSignal: htfOv.htfSignal,
        fade,
        cross,
        preX,
        divCode,
        ema7: Number.isFinite(ema7Arr[i]) ? Number(ema7Arr[i].toFixed(2)) : null,
        ema50: Number.isFinite(ema50Arr[i]) ? Number(ema50Arr[i].toFixed(2)) : null,
        ema200: Number.isFinite(ema200Arr[i]) ? Number(ema200Arr[i].toFixed(2)) : null,
      });
    }
  }

  // -------------------------------------------------------------------------
  // 5. Fib Levels & Auto-Merged Multi-TF S/R Zones
  // -------------------------------------------------------------------------
  const spotPrice = bars[lastIdx]?.close ?? 0;
  const chartFibLevels: Suite5FibLevel[] = [];
  if (chartFib.fibHigh !== null && chartFib.fibLow !== null && chartFib.fibHigh !== chartFib.fibLow) {
    const rng = chartFib.fibHigh - chartFib.fibLow;
    for (let i = 0; i < FIB_RATIOS.length; i += 1) {
      const ratio = FIB_RATIOS[i];
      chartFibLevels.push({
        ratio,
        label: FIB_LABELS[i],
        price: Number((chartFib.fibLow + ratio * rng).toFixed(2)),
        isGolden: i === 2 || i === 3 || i === 4,
        isExtension: i >= 7,
      });
    }
  }

  const srZones: Suite5SrZone[] = [];
  const lastAtr = Number.isFinite(atrArr[lastIdx]) && atrArr[lastIdx] > 0 ? atrArr[lastIdx] : spotPrice * 0.015;
  const mergeDist = lastAtr * cfg.srMergeAtr;
  const pad = lastAtr * cfg.srPadAtr;
  const candidates: Array<{ px: number; tag: string }> = [];

  for (const r of rows) {
    if (r.distResPct !== null) {
      candidates.push({ px: spotPrice * (1 + r.distResPct / 100), tag: r.tfLabel });
    }
    if (r.distSupPct !== null) {
      candidates.push({ px: spotPrice * (1 - r.distSupPct / 100), tag: r.tfLabel });
    }
  }
  candidates.sort((a, b) => Math.abs(a.px - spotPrice) - Math.abs(b.px - spotPrice));

  for (const c of candidates) {
    const existing = srZones.find((z) => Math.abs(c.px - z.center) <= mergeDist);
    if (existing) {
      existing.low = Math.min(existing.low, c.px - pad);
      existing.high = Math.max(existing.high, c.px + pad);
      existing.touches += 1;
      if (!existing.tags.includes(c.tag)) existing.tags += `·${c.tag}`;
    } else if (srZones.length < cfg.srMax) {
      srZones.push({
        type: c.px >= spotPrice ? 'R' : 'S',
        center: Number(c.px.toFixed(2)),
        low: Number((c.px - pad).toFixed(2)),
        high: Number((c.px + pad).toFixed(2)),
        tags: c.tag,
        touches: 1,
      });
    }
  }

  // Final Regime & Position Summary
  const rgAdx = lastIdx >= 0 ? adxArr[lastIdx] : NaN;
  const rgAtrPct = lastIdx >= 0 ? atrPctArr[lastIdx] : NaN;
  const rgVolatile =
    Number.isFinite(rgAtrPct) &&
    Number.isFinite(atrPctSma50[lastIdx]) &&
    rgAtrPct > atrPctSma50[lastIdx] * cfg.rgVolMult;
  const regimeTxt: 'TREND' | 'RANGE' | 'VOLATILE' = rgVolatile
    ? 'VOLATILE'
    : Number.isFinite(rgAdx) && rgAdx >= cfg.rgAdxMin
      ? 'TREND'
      : 'RANGE';

  const activeAvg =
    ptEntryPrices.length > 0 ? ptEntryPrices.reduce((s, x) => s + x, 0) / ptEntryPrices.length : null;
  const activeSL = ptDir === 'BULL' ? xoActiveBullSL : ptDir === 'BEAR' ? xoActiveBearSL : null;
  const activeT1 = ptDir === 'BULL' ? xoActiveBullT1 : ptDir === 'BEAR' ? xoActiveBearT1 : null;
  const activeT2 = ptDir === 'BULL' ? xoActiveBullT2 : ptDir === 'BEAR' ? xoActiveBearT2 : null;
  const activePnlPct =
    activeAvg !== null && activeAvg > 0
      ? Number(
          (((spotPrice - activeAvg) / activeAvg) * 100 * (ptDir === 'BEAR' ? -1 : 1)).toFixed(2),
        )
      : null;

  const lastSess = evaluateIstSession(bars[lastIdx]?.timestamp ?? Date.now(), isIntraday, cfg);
  const riskAmtInr = Number(((cfg.acctSize * cfg.riskPct) / 100).toFixed(0));

  const xoBullAligned = xoState === 'PCO' && rM.bullMacd && rW.bullMacd && rD.bullMacd;
  const xoBearAligned = xoState === 'NCO' && !rM.bullMacd && !rW.bullMacd && !rD.bullMacd;
  const xoAlign: Suite5AnalysisResult['xoAlign'] =
    xoBullAligned || xoBearAligned ? 'XO=BIAS' : xoState !== '' ? 'XO#BIAS' : '-';

  return {
    symbol: params.symbol,
    chartInterval: params.chartInterval,
    asOfMs: bars[lastIdx]?.timestamp ?? Date.now(),
    spotPrice: Number(spotPrice.toFixed(2)),
    score,
    scoreTrend: score > 0 ? '+' : score < 0 ? '-' : '=',
    bias,
    bullCount,
    bearCount,
    bullConfluence,
    bearConfluence,
    bullCascade,
    bearCascade,
    avgSQ,
    maxSQ,
    candleAlignScore,
    xoState,
    xoAlign,
    xoSqueeze: rD.xoSqueeze,
    rows,
    chartFibLevels,
    chartFibDir: chartFib.fibDir,
    chartFibZoneLabel: fibZoneLabel(chartFib.fibZone, chartFib.fibDir),
    srZones,
    sweeps: sweeps.slice(-15),
    macdSeries,
    sentiment,
    position: {
      direction: ptDir,
      barsInTrade: tradeBarCount,
      avgEntry: activeAvg !== null ? Number(activeAvg.toFixed(2)) : null,
      pnlPct: activePnlPct,
      activeT1: activeT1 !== null ? Number(activeT1.toFixed(2)) : null,
      activeT2: activeT2 !== null ? Number(activeT2.toFixed(2)) : null,
      activeSL: activeSL !== null ? Number(activeSL.toFixed(2)) : null,
      rrT1: computeRiskReward(activeAvg, activeT1, activeSL, ptDir),
      rrT2: computeRiskReward(activeAvg, activeT2, activeSL, ptDir),
      partialDone: ptPartialDone,
      qtyUnits: ptQtyUnits,
      qtyLots: ptQtyUnits !== null && cfg.lotSize > 1 ? Math.floor(ptQtyUnits / cfg.lotSize) : ptQtyUnits,
      riskAmtInr,
      gradeLetter: ptGrade,
      gradeScore: ptGradeVal,
      regimeTxt,
      sessionTxt: lastSess.sessionLabel,
      stats: {
        trades: stTrades,
        wins: stWins,
        winRatePct: stTrades > 0 ? Number(((stWins / stTrades) * 100).toFixed(0)) : null,
        avgR: stTrades > 0 ? Number((stEquityR / stTrades).toFixed(2)) : null,
        profitFactor: stGrossLoss > 0 ? Number((stGrossWin / stGrossLoss).toFixed(2)) : stGrossWin > 0 ? 99 : null,
        maxDrawdownR: Number(stMaxDD.toFixed(2)),
        equityR: Number(stEquityR.toFixed(2)),
      },
      log: log.slice(0, 12),
    },
    gradeBull,
    gradeBear,
    maxScore,
    tfCount: rows.length,
    htfOverlayTf,
    nonRepaintingMode: !cfg.rtMtf,
  };
}
