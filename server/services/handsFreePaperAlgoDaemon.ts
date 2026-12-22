import type { MarketDataset } from '../../src/types/market.ts';
import { computeSectorRankings } from '../../src/utils/analytics.ts';
import { extractUnderlyingFromAnySymbol } from '../../src/utils/liveTickBarUpdater.ts';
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
import { scanAltronCombinedUniverse } from './altronService.ts';
import {
  refreshOpenOptionTradePrices,
  resolveAltronAtmOptionTrade,
  resolveManagedTradePrice,
} from './altronOptionExecutor.ts';
import { fetchLiveOptionChainAndExpiries } from './fnoBrokerService.ts';
import { isAnyFnoEligibleSymbol } from './fnoInstrumentResolver.ts';
import { assertAllowedIndexOiSymbol } from '../engines/indexOiEngine.ts';
import { getNiftyIndexDeskSnapshot } from './niftyIndexService.ts';
import { startExpiryHistoricalBackfill } from './altronOptionHistoryService.ts';
import { scanHilegaMilegaUniverse } from './hilegaMilegaService.ts';
import { resolveHilegaUniverseStocks } from './hilegaUniverseResolver.ts';
import { inferSideFromSignal, recordHilegaAlertsFromScan } from './hilegaReviewService.ts';
import {
  getIstClockNow,
  getTradeWindowBlockReason,
  isTradeInitiationAllowedIst,
  toIstDateKey,
} from './nseMarketClock.ts';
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
let lastEodHistoryDateKey: string | null = null;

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

  // Strict 09:15–15:30 IST trading window enforcement (even for manual triggers)
  if (!isTradeInitiationAllowedIst()) {
    const reason = getTradeWindowBlockReason();
    daemonState.lastError = reason;
    return getHandsFreePaperAlgoStatus();
  }

  const dataset = params.getDataset();
  if (!dataset || dataset.stocks.length === 0) {
    return getHandsFreePaperAlgoStatus();
  }

  const clock = getIstClockNow();
  const { dateKey, hhmm, slot15mIst } = clock;
  const slotKey = `${dateKey}T${slot15mIst}`;
  daemonState.runningNow = true;
  daemonState.lastError = null;

  try {
    const runtimeBroker = getRuntimeBrokerSession();
    const universe = dataset.stocks.slice(0, 510);
    const stockByTicker = new Map(universe.map((s) => [s.ticker.toUpperCase(), s]));
    const regime = evaluateMarketRegimeGovernor({
      stocks: universe,
      tape: dataset.tape ?? [],
    });
    const sectorRrgMap = new Map(
      computeSectorRankings(universe).map((r) => [r.sector, r.quadrant])
    );
    const tfEval = evaluateTechnoFundaUniverse({
      stocks: universe,
      preset: riskCfg.handsFreePreset,
      sectorRrgMap,
      ownershipMap: dataset.stockMfOwnership,
    });

    const qualifiedStocks = universe.filter((s) =>
      tfEval.resultsByTicker.get(s.ticker.toUpperCase())?.fundamentalPassed
    );
    daemonState.lastScanQualifiedCount = qualifiedStocks.length;

    const scanRes = await scanAltronCombinedUniverse({
      stocks: qualifiedStocks.map((s) => ({
        ticker: s.ticker,
        sector: s.sector ?? undefined,
        cmp: s.cmp,
      })),
      brokerMeta: runtimeBroker
        ? {
            brokerId: runtimeBroker.brokerId,
            apiKey: runtimeBroker.apiKey,
            accessToken: runtimeBroker.accessToken,
          }
        : undefined,
    });

    // IST date + underlying + strategyMode + signalSide deduplication
    const existingTodayKeys = new Set<string>();
    for (const t of listManagedTrades()) {
      if (t.mode !== 'PAPER') continue;
      const tDate = t.entryDateIst ?? toIstDateKey(t.openedAtIso);
      if (tDate !== dateKey) continue;
      const u = (t.underlyingTicker ?? extractUnderlyingFromAnySymbol(t.ticker)).toUpperCase();
      const sm = t.strategyMode ?? 'ORB_15M';
      const ss =
        t.signalSide ??
        (t.ticker.toUpperCase().endsWith(':PE') ? 'SHORT' : t.side);
      existingTodayKeys.add(`${u}::${sm}::${ss}`);
    }

    const attributionReport = computeTradeAttributionReport(listManagedTrades());
    const throttleRules = computeAttributionThrottleRules(attributionReport);

    const openCount = listManagedTrades().filter((t) => t.status !== 'CLOSED').length;
    let remainingOpenSlots = Math.max(0, riskCfg.maxOpenPositions - openCount);
    const entered: string[] = [];

    const executeSleeveCandidate = async (input: {
      r: (typeof scanRes.rows)[number];
      ticker: string;
      strategyMode: 'ORB_15M' | 'BTST_STBT';
      signalSide: 'LONG' | 'SHORT' | 'BTST' | 'STBT';
      stars: number;
      productType: 'INTRADAY' | 'NRML';
    }) => {
      const { r, ticker, strategyMode, signalSide, stars, productType } = input;
      const stockObj = stockByTicker.get(ticker);
      const tf = tfEval.resultsByTicker.get(ticker);
      const entry = r.entry ?? r.cmp;
      if (!entry || entry <= 0) return;

      const directionalSide: 'LONG' | 'SHORT' =
        signalSide === 'SHORT' || signalSide === 'STBT' ? 'SHORT' : 'LONG';
      const dedupKey = `${ticker}::${strategyMode}::${signalSide}`;
      if (existingTodayKeys.has(dedupKey)) return;

      const c1 = r.candleTelemetry?.candle1;
      const c2 = r.candleTelemetry?.candle2;
      const lows = [c1?.low, c2?.low].filter((v): v is number => typeof v === 'number' && v > 0);
      const highs = [c1?.high, c2?.high].filter((v): v is number => typeof v === 'number' && v > 0);

      const { initialSl, stopSource } = computeStructuralInitialSl({
        side: directionalSide,
        entryPrice: entry,
        candleLow: lows.length > 0 ? Math.min(...lows) : null,
        candleHigh: highs.length > 0 ? Math.max(...highs) : null,
        orH: r.orH,
        orL: r.orL,
      });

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

      const throttleMatch = matchTradeThrottleRules({
        rules: throttleRules,
        side: directionalSide,
        orbStars: r.orbStars,
        technoFundaScore: tf?.fundamentalScore,
      });

      // Live F&O Option-Chain OI Wall check (strictly live broker only)
      let oiWall: OiWallAssessment | null = null;
      if (riskCfg.enforceOiWallFilter && runtimeBroker && assertAllowedIndexOiSymbol(ticker) !== null) {
        try {
          const chain = await fetchLiveOptionChainAndExpiries({
            dataset,
            symbol: ticker,
            brokerConfig: runtimeBroker,
          });
          if (chain.sourceMode === 'BROKER_LIVE') {
            oiWall = evaluateOptionChainOiWall({
              symbol: ticker,
              side: directionalSide,
              spotPrice: chain.spotPrice,
              rows: chain.rows,
            });
          }
        } catch {
          // Non-fatal
        }
      }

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

      const strategyId =
        strategyMode === 'BTST_STBT' ? 'ALTRON_BTST_STBT_PAPER' : 'ALTRON_ORB_15M_PAPER';

      const optRes = await resolveAltronAtmOptionTrade({
        underlying: ticker,
        signalSide,
        spotPrice: entry,
        underlyingSl: initialSl,
        dataset,
        brokerConfig: runtimeBroker,
        maxCapitalPerTradeInr: riskCfg.maxCapitalPerTradeInr,
        maxRiskPerTradeInr: scaledRiskInr,
      });

      if (optRes.status === 'NON_FNO') {
        if (riskCfg.nonFnoPolicy === 'SKIP_NON_FNO' || directionalSide === 'SHORT') {
          const skipReason =
            riskCfg.nonFnoPolicy === 'SKIP_NON_FNO'
              ? `Skipped: ${ticker} is non-F&O (F&O-only policy active — no F&O contract assumed).`
              : `Blocked: Cash equity SHORT/STBT not allowed on non-F&O ticker ${ticker}.`;
          appendAlgoAudit({
            symbol: ticker,
            side: directionalSide === 'SHORT' ? 'SELL' : 'BUY',
            qty: 0,
            productType,
            strategyId,
            gateStatus: 'BLOCKED',
            reason: skipReason,
            broker: 'PAPER_DESK',
          });
          return;
        }
      }

      if (optRes.status === 'LIVE_UNAVAILABLE') {
        appendAlgoAudit({
          symbol: `${ticker} ${signalSide === 'SHORT' || signalSide === 'STBT' ? 'ATM PE' : 'ATM CE'}`,
          side: 'BUY',
          qty: 0,
          productType,
          strategyId,
          gateStatus: 'BLOCKED',
          reason: optRes.reason,
          broker: 'PAPER_DESK',
        });
        return;
      }

      const optTrade = optRes.status === 'RESOLVED' ? optRes.trade : null;
      const eqQty = computeRiskBasedQty({
        entryPrice: entry,
        initialSl,
        maxCapitalPerTradeInr: riskCfg.maxCapitalPerTradeInr,
        maxRiskPerTradeInr: scaledRiskInr,
      });

      const execSymbol = optTrade ? optTrade.optionSymbol : ticker;
      const orderSide: 'BUY' | 'SELL' = optTrade ? 'BUY' : 'BUY';
      const tradeSide: 'LONG' | 'SHORT' = optTrade ? 'LONG' : 'LONG';
      const execQty = optTrade ? optTrade.qty : eqQty;
      const execEntry = optTrade ? optTrade.entryPrice : entry;
      const execSl = optTrade ? optTrade.initialSl : initialSl;
      const idemKey = `${strategyId}::PAPER::${dateKey}::${ticker}::${signalSide}`;

      const gate = evaluatePreTradeRiskGate(
        {
          symbol: execSymbol,
          side: orderSide,
          qty: execQty,
          orderType: 'MARKET',
          productType,
          stopLossPrice: execSl,
          strategyId,
          idempotencyKey: idemKey,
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

      const optTag = optTrade
        ? ` · ATM ${optTrade.optionType} ${optTrade.strike} (${optTrade.expiry}, Lot ${optTrade.lotSize})`
        : ' · EQ LONG';
      const reason = gate.allowed
        ? `${strategyMode} Paper filled ${execSymbol} @ ₹${execEntry.toFixed(2)} (${regime.regime} · ${stars}★${optTag} · SL ₹${execSl.toFixed(2)})`
        : gate.reason;

      appendAlgoAudit({
        symbol: execSymbol,
        side: orderSide,
        qty: execQty,
        productType,
        strategyId,
        gateStatus: gate.allowed ? 'FILLED' : 'BLOCKED',
        reason,
        broker: 'PAPER_DESK',
      });

      if (gate.allowed) {
        createManagedTrade({
          ticker: execSymbol,
          mode: 'PAPER',
          productType,
          strategyMode,
          instrumentType: optTrade ? 'OPTION' : 'EQUITY',
          underlyingTicker: ticker,
          sector: stockObj?.sector ?? r.sector ?? undefined,
          signalSide,
          optionType: optTrade?.optionType,
          strike: optTrade?.strike,
          expiry: optTrade?.expiry,
          lotSize: optTrade?.lotSize,
          priceSource: optTrade ? optTrade.sourceMode : 'EQ_LIVE',
          lotSizeSource: optTrade ? optTrade.lotSizeSource : 'N_A',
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
        existingTodayKeys.add(dedupKey);
        entered.push(`${execSymbol} (${strategyMode} ${stars}★)`);
        remainingOpenSlots--;
      }
    };

    // Sleeve 1: Altron 15m ORB (09:15–15:10 IST)
    if (riskCfg.enableAltronOrbPaper && clock.isOrbEntryWindow) {
      const orbCandidates = scanRes.rows
        .filter((r) => {
          if (r.orbStars < riskCfg.handsFreeMinStars) return false;
          if (r.orbSignalState !== 'ENTRY' && r.orbSignalState !== '2ND_CLOSE') return false;
          const ticker = r.ticker.trim().toUpperCase();
          return !existingTodayKeys.has(`${ticker}::ORB_15M::${r.orbSide}`);
        })
        .sort((a, b) => b.orbStars - a.orbStars);

      for (const r of orbCandidates) {
        if (remainingOpenSlots <= 0) break;
        await executeSleeveCandidate({
          r,
          ticker: r.ticker.trim().toUpperCase(),
          strategyMode: 'ORB_15M',
          signalSide: r.orbSide,
          stars: r.orbStars,
          productType: 'INTRADAY',
        });
      }
    }

    // Sleeve 2: Altron BTST/STBT (15:00–15:28 IST)
    if (riskCfg.enableAltronBtstPaper && clock.isBtstEntryWindow) {
      const btstCandidates = scanRes.rows
        .filter((r) => {
          const best = r.btst?.best;
          if (!best || best.verdict !== 'CANDIDATE') return false;
          if (best.score < riskCfg.btstMinStars) return false;
          const ticker = r.ticker.trim().toUpperCase();
          return !existingTodayKeys.has(`${ticker}::BTST_STBT::${best.side}`);
        })
        .sort((a, b) => (b.btst?.best.score ?? 0) - (a.btst?.best.score ?? 0));

      for (const r of btstCandidates) {
        if (remainingOpenSlots <= 0) break;
        const best = r.btst!.best;
        await executeSleeveCandidate({
          r,
          ticker: r.ticker.trim().toUpperCase(),
          strategyMode: 'BTST_STBT',
          signalSide: best.side,
          stars: best.score,
          productType: 'NRML',
        });
      }
    }

    // Opt-in NIFTY & SENSEX OI Auto-Paper Sleeve (strictly NIFTY & SENSEX only)
    if (riskCfg.enableNiftyIndexAutoPaper && remainingOpenSlots > 0 && hhmm >= 930 && hhmm <= 1445) {
      for (const idxSym of ['NIFTY', 'SENSEX'] as const) {
        if (remainingOpenSlots <= 0) break;
        const alreadyOpenOrEntered =
          existingTodayKeys.has(`${idxSym}::INDEX_AUTO::LONG`) ||
          existingTodayKeys.has(`${idxSym}::INDEX_AUTO::SHORT`) ||
          listManagedTrades().some((t) => t.ticker.toUpperCase() === idxSym && t.status !== 'CLOSED');
        if (alreadyOpenOrEntered) continue;
        const idxSnap = await getNiftyIndexDeskSnapshot({
          dataset,
          symbol: idxSym,
          horizon: 'INTRADAY',
          lots: riskCfg.niftyMaxLotsPerTrade,
          brokerConfig: runtimeBroker
            ? {
                brokerId: runtimeBroker.brokerId,
                apiKey: runtimeBroker.apiKey,
                accessToken: runtimeBroker.accessToken,
                executionMode: 'PAPER',
              }
            : null,
        });
        const dec = idxSnap.decision;
        if (
          dec.playbook !== 'STAND_ASIDE' &&
          (dec.conviction === 'A+' || dec.conviction === 'A') &&
          dec.recommendedLegs.length > 0 &&
          dec.side !== 'NEUTRAL'
        ) {
          const lotSize = idxSnap.telemetry.lotSize || (idxSym === 'SENSEX' ? 20 : 75);
          const qty = riskCfg.niftyMaxLotsPerTrade * lotSize;
          const sl = dec.riskPlan.spotStopLoss ?? dec.spotPrice * (dec.side === 'LONG' ? 0.992 : 1.008);
          const orderSide = dec.side === 'SHORT' ? 'SELL' : 'BUY';
          const idxGate = evaluatePreTradeRiskGate(
            {
              symbol: idxSym,
              side: orderSide,
              qty,
              orderType: 'MARKET',
              productType: 'INTRADAY',
              stopLossPrice: sl,
              strategyId: `${idxSym}_INDEX_${dec.playbook}`,
              idempotencyKey: `${idxSym}_AUTO::${dateKey}::${dec.playbook}`,
              bypassMarketHours: true,
            },
            {
              estimatedPrice: dec.spotPrice,
              openPositionsCount: openCount + entered.length,
              regime,
              oiWall: idxSnap.telemetry.oiWall,
              attributionThrottle: null,
            }
          );
          appendAlgoAudit({
            symbol: idxSym,
            side: orderSide,
            qty,
            productType: 'INTRADAY',
            strategyId: `${idxSym}_INDEX_${dec.playbook}`,
            gateStatus: idxGate.allowed ? 'FILLED' : 'BLOCKED',
            reason: idxGate.allowed
              ? `${idxSym} Auto-Paper (${dec.conviction} · ${dec.vehicleLabel}) @ ${dec.spotPrice}`
              : idxGate.reason,
            broker: 'PAPER_DESK',
          });
          if (idxGate.allowed) {
            createManagedTrade({
              ticker: idxSym,
              mode: 'PAPER',
              productType: 'INTRADAY',
              side: dec.side,
              qty,
              entryPrice: dec.spotPrice,
              initialSl: sl,
              stopSource: 'SNIPER_LINE',
              tp1: dec.riskPlan.spotTarget1 ? { price: dec.riskPlan.spotTarget1, label: `${idxSym} T1`, score: 2 } : null,
              tp2: dec.riskPlan.spotTarget2 ? { price: dec.riskPlan.spotTarget2, label: `${idxSym} T2`, score: 3 } : null,
              technoFundaScore: Math.abs(dec.compositeScore),
            });
            existingTodayKeys.add(`${idxSym}::INDEX_AUTO::${dec.side}`);
            entered.push(`${idxSym} (${dec.playbook})`);
            remainingOpenSlots--;
          }
        }
      }
    }

    // Sleeve 3: Opt-in Hilega-Milega Auto-Paper Sleeve
    if (riskCfg.enableHilegaPaper && remainingOpenSlots > 0) {
      const hmTf =
        riskCfg.hilegaStyle === 'INTRADAY'
          ? '15m'
          : riskCfg.hilegaStyle === 'POSITIONAL'
            ? '1w'
            : riskCfg.hilegaStyle === 'INVESTMENT'
              ? '1M'
              : '1d';
      const hmBrokerMeta = runtimeBroker
        ? {
            brokerId: runtimeBroker.brokerId,
            apiKey: runtimeBroker.apiKey,
            accessToken: runtimeBroker.accessToken,
          }
        : undefined;
      const hmUniverse = riskCfg.hilegaUniverse ?? 'FNO_ALL';
      const { stocks: hmPool } = await resolveHilegaUniverseStocks({
        baseStocks: dataset.stocks,
        universe: hmUniverse,
        brokerMeta: hmBrokerMeta,
      });
      const hmScan = await scanHilegaMilegaUniverse({
        stocks: hmPool,
        universe: hmUniverse,
        timeframe: hmTf,
        mode: riskCfg.hilegaMode,
        style: riskCfg.hilegaStyle,
        brokerMeta: hmBrokerMeta,
      });

      const qualifiedHm = hmScan.rows.filter((r) => {
        if (!r.signal || r.signal === 'NEUTRAL' || r.signal === 'SQUEEZE_SKIP') return false;
        if (
          r.signal === 'EXIT_LONG' ||
          r.signal === 'EXIT_SHORT' ||
          r.signal === 'EARLY_FULL_EXIT' ||
          r.signal === 'FULL_EXIT'
        ) {
          return false;
        }
        const stars = r.sevenStar?.finalStars ?? Math.min(7, Math.max(0, Math.round(r.score / 14)));
        return stars >= riskCfg.hilegaMinStars;
      });

      if (qualifiedHm.length > 0) {
        try {
          recordHilegaAlertsFromScan({
            rows: qualifiedHm,
            style: riskCfg.hilegaStyle,
            mode: riskCfg.hilegaMode,
            minStars: riskCfg.hilegaMinStars,
            source: 'AUTO_PAPER',
          });
        } catch {
          // non-fatal ledger write
        }
      }

      for (const r of qualifiedHm) {
        if (remainingOpenSlots <= 0) break;
        const ticker = r.ticker.trim().toUpperCase();
        const side = inferSideFromSignal(r.signal);
        const dedupKey = `${ticker}::HM_${riskCfg.hilegaStyle}::${side}`;
        if (
          existingTodayKeys.has(dedupKey) ||
          listManagedTrades().some((t) => t.ticker.toUpperCase() === ticker && t.status !== 'CLOSED')
        ) {
          continue;
        }
        const entryPrice = Number.isFinite(r.entryPrice) && r.entryPrice > 0 ? r.entryPrice : r.cmp;
        if (!Number.isFinite(entryPrice) || entryPrice <= 0) continue;
        const rawSl =
          Number.isFinite(r.stopLoss) && r.stopLoss > 0
            ? r.stopLoss
            : side === 'LONG'
              ? entryPrice * 0.97
              : entryPrice * 1.03;
        const riskPerShare = Math.max(entryPrice * 0.008, Math.abs(entryPrice - rawSl));
        const sl = side === 'LONG' ? entryPrice - riskPerShare : entryPrice + riskPerShare;
        const qty = computeRiskBasedQty({
          entryPrice,
          initialSl: sl,
          maxRiskPerTradeInr: riskCfg.maxRiskPerTradeInr,
          maxCapitalPerTradeInr: riskCfg.maxCapitalPerTradeInr,
        });
        if (qty <= 0) continue;
        const orderSide = side === 'SHORT' ? 'SELL' : 'BUY';
        const productType = riskCfg.hilegaStyle === 'INTRADAY' ? 'INTRADAY' : 'CNC';
        const stars = r.sevenStar?.finalStars ?? Math.min(7, Math.max(0, Math.round(r.score / 14)));
        const gate = evaluatePreTradeRiskGate(
          {
            symbol: ticker,
            side: orderSide,
            qty,
            orderType: 'MARKET',
            productType,
            stopLossPrice: sl,
            strategyId: `HM_${riskCfg.hilegaStyle}_${r.signal}`,
            idempotencyKey: `HM_AUTO::${dateKey}::${ticker}::${r.signal}`,
            bypassMarketHours: true,
          },
          {
            estimatedPrice: entryPrice,
            openPositionsCount: openCount + entered.length,
            regime,
            oiWall: null,
            attributionThrottle: null,
          }
        );
        appendAlgoAudit({
          symbol: ticker,
          side: orderSide,
          qty,
          productType,
          strategyId: `HM_${riskCfg.hilegaStyle}_${r.signal}`,
          gateStatus: gate.allowed ? 'FILLED' : 'BLOCKED',
          reason: gate.allowed
            ? `HM Auto-Paper (${riskCfg.hilegaStyle} · ${stars}★ ${r.signal}) @ ${entryPrice.toFixed(2)}`
            : gate.reason,
          broker: 'PAPER_DESK',
        });
        if (gate.allowed) {
          const tp1 =
            side === 'LONG' ? entryPrice + riskPerShare * 1.5 : entryPrice - riskPerShare * 1.5;
          const tp2 =
            side === 'LONG' ? entryPrice + riskPerShare * 2.5 : entryPrice - riskPerShare * 2.5;
          createManagedTrade({
            ticker,
            mode: 'PAPER',
            productType,
            side,
            qty,
            entryPrice,
            initialSl: sl,
            stopSource: 'SNIPER_LINE',
            tp1: { price: Number(tp1.toFixed(2)), label: 'HM 1.5R', score: stars },
            tp2: { price: Number(tp2.toFixed(2)), label: 'HM 2.5R', score: stars },
            technoFundaScore: r.score,
          });
          existingTodayKeys.add(dedupKey);
          entered.push(`${ticker} (HM ${stars}★)`);
          remainingOpenSlots--;
        }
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
    const dataset = getDataset();
    if (!dataset || dataset.stocks.length === 0) return;

    // 0. Automatic weekday EOD option-history DB logger (once per day after 15:40 IST)
    const clock = getIstClockNow(now);
    if (
      clock.isWeekday &&
      !clock.isHoliday &&
      clock.hhmm >= 1540 &&
      lastEodHistoryDateKey !== clock.dateKey
    ) {
      const runtimeBroker = getRuntimeBrokerSession();
      if (runtimeBroker?.accessToken) {
        lastEodHistoryDateKey = clock.dateKey;
        void startExpiryHistoricalBackfill({
          dataset,
          brokerMeta: runtimeBroker,
          maxTickers: 250,
        }).catch(() => {
          // Non-fatal; user can also trigger manually from Expiry History (DB) tab
        });
      }
    }

    if (!riskCfg.handsFreePaperAlgo || riskCfg.killSwitchActive) return;
    if (!isTradeInitiationAllowedIst(now)) return;

    // 1. Evaluate active managed trades every ~90s during live trading window
    if (now - lastTmsSyncMs >= 90_000) {
      lastTmsSyncMs = now;
      const byTicker = new Map(dataset.stocks.map((s) => [s.ticker.toUpperCase(), s.cmp]));
      const niftyTape = (dataset.tape ?? []).find((t) => /^(NIFTY|NIFTY 50|\^NSEI)$/i.test(t.symbol.trim()));
      const sensexTape = (dataset.tape ?? []).find((t) => /^(SENSEX|BSE SENSEX|\^BSESN)$/i.test(t.symbol.trim()));
      if (niftyTape && niftyTape.lastValue > 0) byTicker.set('NIFTY', niftyTape.lastValue);
      if (sensexTape && sensexTape.lastValue > 0) byTicker.set('SENSEX', sensexTape.lastValue);
      void refreshOpenOptionTradePrices(
        listManagedTrades(),
        dataset,
        getRuntimeBrokerSession()
      ).finally(() => {
        syncManagedTradesWithMarket(
          (ticker) => resolveManagedTradePrice(ticker, dataset, byTicker),
          riskCfg.autoPromoteBtst
        );
      });
    }

    // 2. Run 15m ORB + BTST/STBT scan once per 15m candle close (09:30–15:28 IST)
    const slotKey = `${clock.dateKey}T${clock.slot15mIst}`;
    if (
      clock.hhmm >= 930 &&
      clock.hhmm <= 1528 &&
      clock.secInto15m >= 20 &&
      daemonState.lastScanSlotIst?.startsWith(slotKey) !== true &&
      !daemonState.runningNow
    ) {
      void runHandsFreePaperAlgoTick({ getDataset });
    }
  }, 15_000);
}
