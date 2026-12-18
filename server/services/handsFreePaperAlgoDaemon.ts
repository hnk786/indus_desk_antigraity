import type { MarketDataset } from '../../src/types/market.ts';
import { computeSectorRankings } from '../../src/utils/analytics.ts';
import { evaluateTechnoFundaUniverse } from '../engines/technoFundaGateEngine.ts';
import {
  computeAttributionThrottleRules,
  computeTradeAttributionReport,
  evaluateEventGuardAndPead,
  evaluateMarketRegimeGovernor,
  evaluateOptionChainOiWall,
  evaluateSmartMoneyAccumulation,
  matchTradeThrottleRules,
  type OiWallAssessment,
} from '../engines/algoIntelligenceEngine.ts';
import {
  appendAlgoAudit,
  evaluatePreTradeRiskGate,
  getAlgoRiskConfig,
  getRuntimeBrokerSession,
} from './algoRiskGuard.ts';
import { isNseMarketOpenIst, scanAltronCombinedUniverse } from './altronService.ts';
import {
  refreshOpenOptionTradePrices,
  resolveAltronAtmOptionTrade,
  resolveManagedTradePrice,
} from './altronOptionExecutor.ts';
import { fetchLiveOptionChainAndExpiries } from './fnoBrokerService.ts';
import { isAnyFnoEligibleSymbol } from './fnoInstrumentResolver.ts';
import {
  computeRiskBasedQty,
  computeStructuralInitialSl,
  createManagedTrade,
  listManagedTrades,
  syncManagedTradesWithMarket,
} from './tradeManagementService.ts';

export interface HandsFreeDaemonStatus {
  active: boolean;
  runningNow: boolean;
  lastScanSlotIst: string | null;
  lastScanAtIso: string | null;
  lastScanQualifiedCount: number;
  lastEnteredTickers: string[];
  lastError: string | null;
}

const daemonState: HandsFreeDaemonStatus = {
  active: false,
  runningNow: false,
  lastScanSlotIst: null,
  lastScanAtIso: null,
  lastScanQualifiedCount: 0,
  lastEnteredTickers: [],
  lastError: null,
};

let timerHandle: ReturnType<typeof setInterval> | null = null;
let lastTmsSyncMs = 0;

function getIstSlotInfo(nowMs = Date.now()): {
  dateKey: string;
  hhmm: number;
  slotKey: string;
  secInto15m: number;
} {
  const ist = new Date(nowMs + 330 * 60_000);
  const yyyy = ist.getUTCFullYear();
  const mm = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(ist.getUTCDate()).padStart(2, '0');
  const hh = ist.getUTCHours();
  const min = ist.getUTCMinutes();
  const sec = ist.getUTCSeconds();
  const bucketMin = Math.floor(min / 15) * 15;
  const dateKey = `${yyyy}-${mm}-${dd}`;
  return {
    dateKey,
    hhmm: hh * 100 + min,
    slotKey: `${dateKey}T${String(hh).padStart(2, '0')}:${String(bucketMin).padStart(2, '0')}`,
    secInto15m: (min % 15) * 60 + sec,
  };
}

export function getHandsFreePaperAlgoStatus(): HandsFreeDaemonStatus {
  return {
    ...daemonState,
    active: getAlgoRiskConfig().handsFreePaperAlgo && !getAlgoRiskConfig().killSwitchActive,
  };
}

export async function runHandsFreePaperAlgoTick(params: {
  getDataset: () => MarketDataset;
  manualTrigger?: boolean;
}): Promise<HandsFreeDaemonStatus> {
  const riskCfg = getAlgoRiskConfig();
  if (!params.manualTrigger && (!riskCfg.handsFreePaperAlgo || riskCfg.killSwitchActive)) {
    return getHandsFreePaperAlgoStatus();
  }
  if (daemonState.runningNow) {
    return getHandsFreePaperAlgoStatus();
  }

  const dataset = params.getDataset();
  if (!dataset || dataset.stocks.length === 0) {
    return getHandsFreePaperAlgoStatus();
  }

  const { dateKey, hhmm, slotKey } = getIstSlotInfo();
  daemonState.runningNow = true;
  daemonState.lastError = null;

  try {
    const nifty500 = dataset.stocks.slice(0, 510);
    const stockByTicker = new Map(nifty500.map((s) => [s.ticker.toUpperCase(), s]));
    const regime = evaluateMarketRegimeGovernor({
      stocks: nifty500,
      tape: dataset.tape ?? [],
    });
    const sectorRrgMap = new Map(
      computeSectorRankings(nifty500).map((r) => [r.sector, r.quadrant])
    );
    const tfEval = evaluateTechnoFundaUniverse({
      stocks: nifty500,
      preset: riskCfg.handsFreePreset,
      sectorRrgMap,
      ownershipMap: dataset.stockMfOwnership,
    });

    const qualifiedStocks = nifty500.filter((s) =>
      tfEval.resultsByTicker.get(s.ticker.toUpperCase())?.fundamentalPassed
    );
    daemonState.lastScanQualifiedCount = qualifiedStocks.length;

    const scanRes = await scanAltronCombinedUniverse({
      stocks: qualifiedStocks.map((s) => ({
        ticker: s.ticker,
        sector: s.sector ?? undefined,
        cmp: s.cmp,
      })),
    });

    const existingTodayKeys = new Set(
      listManagedTrades()
        .filter((t) => t.mode === 'PAPER' && t.openedAtIso.slice(0, 10) === dateKey)
        .map((t) => `${t.ticker.toUpperCase()}::${t.side}`)
    );

    const attributionReport = computeTradeAttributionReport(listManagedTrades());
    const throttleRules = computeAttributionThrottleRules(attributionReport);
    const runtimeBroker = getRuntimeBrokerSession();

    const openCount = listManagedTrades().filter((t) => t.status !== 'CLOSED').length;
    let remainingOpenSlots = Math.max(0, riskCfg.maxOpenPositions - openCount);
    const entered: string[] = [];

    // Pre-score & rank candidates so PEAD Leaders and Smart Money Leaders get priority slots
    const rankedCandidates = scanRes.rows
      .filter((r) => {
        if (r.orbStars < riskCfg.handsFreeMinStars) return false;
        if (r.orbSignalState !== 'ENTRY' && r.orbSignalState !== '2ND_CLOSE') return false;
        const ticker = r.ticker.trim().toUpperCase();
        return !existingTodayKeys.has(`${ticker}::${r.orbSide}`);
      })
      .map((r) => {
        const ticker = r.ticker.trim().toUpperCase();
        const stockObj = stockByTicker.get(ticker);
        const tf = tfEval.resultsByTicker.get(ticker);
        const evPead = stockObj
          ? evaluateEventGuardAndPead({
              stock: stockObj,
              calendars: dataset.calendars ?? [],
              disclosures: dataset.reg30Disclosures ?? [],
              news: dataset.news ?? [],
            })
          : null;
        const smartMoney = stockObj
          ? evaluateSmartMoneyAccumulation({
              stock: stockObj,
              mfOwnership: dataset.stockMfOwnership?.[ticker] ?? null,
            })
          : null;
        const priorityScore =
          (evPead?.isPeadLeader ? 25 : 0) +
          (smartMoney?.score ?? 50) * 0.35 +
          r.orbStars * 10 +
          (tf?.fundamentalScore ?? 50) * 0.25;
        return { r, ticker, stockObj, tf, evPead, smartMoney, priorityScore };
      })
      .sort((a, b) => b.priorityScore - a.priorityScore);

    for (const item of rankedCandidates) {
      if (remainingOpenSlots <= 0) break;
      const { r, ticker, tf, evPead, smartMoney } = item;

      const entry = r.entry ?? r.cmp;
      if (!entry || entry <= 0) continue;

      const c1 = r.candleTelemetry?.candle1;
      const c2 = r.candleTelemetry?.candle2;
      const lows = [c1?.low, c2?.low].filter((v): v is number => typeof v === 'number' && v > 0);
      const highs = [c1?.high, c2?.high].filter((v): v is number => typeof v === 'number' && v > 0);

      const { initialSl, stopSource } = computeStructuralInitialSl({
        side: r.orbSide,
        entryPrice: entry,
        candleLow: lows.length > 0 ? Math.min(...lows) : null,
        candleHigh: highs.length > 0 ? Math.max(...highs) : null,
        orH: r.orH,
        orL: r.orL,
      });

      const throttleMatch = matchTradeThrottleRules({
        rules: throttleRules,
        side: r.orbSide,
        orbStars: r.orbStars,
        technoFundaScore: tf?.fundamentalScore,
      });

      // Live F&O Option-Chain OI Wall check (strictly live broker only; zero estimation)
      let oiWall: OiWallAssessment | null = null;
      if (riskCfg.enforceOiWallFilter && runtimeBroker && isAnyFnoEligibleSymbol(ticker)) {
        try {
          const chain = await fetchLiveOptionChainAndExpiries({
            dataset,
            symbol: ticker,
            brokerConfig: runtimeBroker,
          });
          if (chain.sourceMode === 'BROKER_LIVE') {
            oiWall = evaluateOptionChainOiWall({
              symbol: ticker,
              side: r.orbSide,
              spotPrice: chain.spotPrice,
              rows: chain.rows,
            });
          }
        } catch {
          // Non-fatal: skip OI wall check if live chain fetch errors transiently
        }
      }

      // Dynamic Risk Sizing: Regime * PEAD boost (1.2x) * Smart Money Leader boost (1.15x) * Attribution Throttle
      const peadBoost = evPead?.isPeadLeader ? 1.2 : 1.0;
      const smBoost = smartMoney?.tier === 'ACCUMULATION_LEADER' ? 1.15 : 1.0;
      const compositeBoost = Math.min(1.3, peadBoost * smBoost);
      const throttleScale = throttleMatch.riskScale;
      const scaledRiskInr = Math.max(
        500,
        Math.round(
          riskCfg.maxRiskPerTradeInr *
            Math.max(0.25, regime.riskScale) *
            compositeBoost *
            (throttleScale > 0 ? throttleScale : 1)
        )
      );
      const qty = computeRiskBasedQty({
        entryPrice: entry,
        initialSl,
        maxCapitalPerTradeInr: riskCfg.maxCapitalPerTradeInr,
        maxRiskPerTradeInr: scaledRiskInr,
      });

      const optRes = await resolveAltronAtmOptionTrade({
        underlying: ticker,
        signalSide: r.orbSide,
        spotPrice: entry,
        underlyingSl: initialSl,
        dataset,
        brokerConfig: runtimeBroker,
        maxCapitalPerTradeInr: riskCfg.maxCapitalPerTradeInr,
        maxRiskPerTradeInr: scaledRiskInr,
      });

      if (optRes.status === 'LIVE_UNAVAILABLE') {
        appendAlgoAudit({
          symbol: `${ticker} ${r.orbSide === 'LONG' ? 'ATM CE' : 'ATM PE'}`,
          side: 'BUY',
          qty: 0,
          productType: 'INTRADAY',
          strategyId: 'HANDS_FREE_PAPER_6_7_STAR',
          gateStatus: 'BLOCKED',
          reason: optRes.reason,
          broker: 'PAPER_DESK',
        });
        continue;
      }

      const optTrade = optRes.status === 'RESOLVED' ? optRes.trade : null;

      const execSymbol = optTrade ? optTrade.optionSymbol : ticker;
      const orderSide: 'BUY' | 'SELL' = optTrade ? 'BUY' : r.orbSide === 'SHORT' ? 'SELL' : 'BUY';
      const tradeSide: 'LONG' | 'SHORT' = optTrade ? 'LONG' : r.orbSide;
      const execQty = optTrade ? optTrade.qty : qty;
      const execEntry = optTrade ? optTrade.entryPrice : entry;
      const execSl = optTrade ? optTrade.initialSl : initialSl;
      const idemKey = `TF_HF::PAPER::${dateKey}::${ticker}::${r.orbSide}`;

      if (existingTodayKeys.has(`${execSymbol}::${tradeSide}`)) {
        continue;
      }

      const gate = evaluatePreTradeRiskGate(
        {
          symbol: execSymbol,
          side: orderSide,
          qty: execQty,
          orderType: 'MARKET',
          productType: 'INTRADAY',
          stopLossPrice: execSl,
          strategyId: 'HANDS_FREE_PAPER_6_7_STAR',
          idempotencyKey: idemKey,
          bypassMarketHours: true,
          technoFundaContext: {
            preset: riskCfg.handsFreePreset,
            fundamentalPassed: tf?.fundamentalPassed ?? true,
            fundamentalScore: tf?.fundamentalScore ?? 50,
            techStars: r.orbStars,
            rrgQuadrant: tf?.rrgQuadrant ?? null,
          },
        },
        {
          estimatedPrice: execEntry,
          openPositionsCount: openCount + entered.length,
          regime,
          eventPead: evPead,
          oiWall,
          attributionThrottle: throttleMatch,
        }
      );

      const peadTag = evPead?.isPeadLeader ? ' · PEAD 1.2x' : '';
      const smTag = smartMoney ? ` · SM ${smartMoney.score}/100` : '';
      const gexTag = oiWall && oiWall.gammaRegime !== 'UNAVAILABLE' ? ` · ${oiWall.gammaRegime}` : '';
      const optTag = optTrade
        ? ` · ATM ${optTrade.optionType} ${optTrade.strike} (${optTrade.expiry})`
        : '';
      const reason = gate.allowed
        ? `Hands-Free Paper filled ${execSymbol} @ ₹${execEntry.toFixed(2)} (${regime.regime} ${Math.round(regime.riskScale * 100)}% · Funda ${tf?.fundamentalScore ?? 50}/100 · ${r.orbStars}/7★${optTag}${smTag}${peadTag}${gexTag} · SL ₹${execSl.toFixed(2)})`
        : gate.reason;

      appendAlgoAudit({
        symbol: execSymbol,
        side: orderSide,
        qty: execQty,
        productType: 'INTRADAY',
        strategyId: 'HANDS_FREE_PAPER_6_7_STAR',
        gateStatus: gate.allowed ? 'FILLED' : 'BLOCKED',
        reason,
        broker: 'PAPER_DESK',
      });

      if (gate.allowed) {
        createManagedTrade({
          ticker: execSymbol,
          mode: 'PAPER',
          productType: 'INTRADAY',
          side: tradeSide,
          qty: execQty,
          entryPrice: execEntry,
          initialSl: execSl,
          stopSource: optTrade ? 'BREAKOUT_CANDLES' : stopSource,
          orH: optTrade ? null : r.orH,
          orL: optTrade ? null : r.orL,
          tp1: optTrade
            ? optTrade.tp1
            : r.tp1
            ? { price: r.tp1, label: r.tp1Label || 'Zone T1', score: r.tp1Score ?? 2 }
            : null,
          tp2: optTrade
            ? optTrade.tp2
            : r.tp2
            ? { price: r.tp2, label: r.tp2Label || 'Zone T2', score: r.tp2Score ?? 2 }
            : null,
          tp3: optTrade
            ? optTrade.tp3
            : r.tp3
            ? { price: r.tp3, label: r.tp3Label || 'Zone T3', score: r.tp3Score ?? 2 }
            : null,
          technoFundaScore: tf?.fundamentalScore,
          orbStars: r.orbStars,
          btstScore: r.btst?.best.score ?? null,
        });
        existingTodayKeys.add(`${ticker}::${r.orbSide}`);
        existingTodayKeys.add(`${execSymbol}::${tradeSide}`);
        entered.push(`${execSymbol} (${r.orbStars}★)`);
        remainingOpenSlots--;
      }
    }

    daemonState.lastScanSlotIst = `${slotKey} IST (hhmm=${hhmm})`;
    daemonState.lastScanAtIso = new Date().toISOString();
    daemonState.lastEnteredTickers = entered;
  } catch (err) {
    daemonState.lastError = err instanceof Error ? err.message : 'Hands-Free Paper tick failed.';
  } finally {
    daemonState.runningNow = false;
  }

  return getHandsFreePaperAlgoStatus();
}

export function startHandsFreePaperAlgoDaemon(getDataset: () => MarketDataset): void {
  if (timerHandle) return;
  daemonState.active = true;

  timerHandle = setInterval(() => {
    const now = Date.now();
    const riskCfg = getAlgoRiskConfig();
    if (!riskCfg.handsFreePaperAlgo || riskCfg.killSwitchActive) return;
    if (!isNseMarketOpenIst(now)) return;

    const dataset = getDataset();
    if (!dataset || dataset.stocks.length === 0) return;

    // 1. Evaluate active managed trades every ~30s during market hours
    if (now - lastTmsSyncMs >= 30_000) {
      lastTmsSyncMs = now;
      const byTicker = new Map(dataset.stocks.map((s) => [s.ticker.toUpperCase(), s.cmp]));
      void refreshOpenOptionTradePrices(listManagedTrades(), riskCfg ? getRuntimeBrokerSession() : null).finally(() => {
        syncManagedTradesWithMarket(
          (ticker) => resolveManagedTradePrice(ticker, dataset, byTicker),
          riskCfg.autoPromoteBtst
        );
      });
    }

    // 2. Run 15m Techno-Funda 6/7-star scan once per 15m candle close (09:30-15:20 IST, ~20s after candle close)
    const { hhmm, slotKey, secInto15m } = getIstSlotInfo(now);
    if (
      hhmm >= 930 &&
      hhmm <= 1520 &&
      secInto15m >= 20 &&
      daemonState.lastScanSlotIst?.startsWith(slotKey) !== true &&
      !daemonState.runningNow
    ) {
      void runHandsFreePaperAlgoTick({ getDataset });
    }
  }, 15_000);
}
