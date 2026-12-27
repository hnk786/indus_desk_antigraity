import { BRAND } from '../../shared/brand.ts';
import { Type, type FunctionDeclaration } from '@google/genai';
import { getApexDeskSnapshot, getEdgeDeskQuantJournal } from '../services/apexDeskService.ts';
import { scanIvAndVrp, getVrpAlphaCurve } from '../services/ivScannerService.ts';
import { getBrokerIvStatus } from '../services/brokerIvSnapshotService.ts';
import { getOrchestratorReadiness, getOrchestratorStatus } from '../services/algoOrchestrator.ts';
import { wsCandleRecorder } from '../services/wsCandleRecorder.ts';
import { getAltronOptionStatsDb } from '../db/altronOptionStatsDb.ts';
import { listHmLifecycleTrades } from '../db/hilegaLifecycleDb.ts';
import type {
  BacktestHorizon,
  BacktestRankingFactor,
  BacktestRebalanceFreq,
  MarketDataset,
  StockRecord,
} from '../../src/types/market.ts';
import { isNiftyFnoTicker } from '../../src/data/nseUniverses.ts';
import { computeSectorRankings } from '../../src/utils/analytics.ts';
import {
  buildInitialSotpModel,
  getConglomerateProfile,
} from '../../src/data/conglomerateRegistry.ts';
import { computeSotpValuation } from '../../src/utils/sotpEngine.ts';
import { runValuationWorkbench } from '../engines/valuationEngine.ts';
import { computeBfsiValuation } from '../engines/forensicEngine.ts';
import { runFactorBacktest } from '../engines/backtestEngine.ts';
import {
  computeFundOverlapComparison,
  computeHistoricalSipXirr,
  computeRollingReturns,
} from '../engines/mfEngine.ts';
import { getCommodityMarginImpactPanel } from '../engines/commodityEngine.ts';
import { getAltronMtfBundleWithBars, scanWatchlistWithAltron } from '../services/altronService.ts';
import { computeAltronOverlay } from '../engines/altronEngine.ts';
import { getSectoralIndicesIntradaySnapshot } from '../services/liveMarketService.ts';
import {
  buildPlaybookContext,
  evaluateStrategyPlaybook,
  STRATEGY_PLAYBOOKS,
} from '../../src/utils/strategyPlaybooks.ts';
import {
  ALL_STRATEGIES,
} from '../engines/strategy/index.ts';
import {
  evaluateSingleStrategyOnSymbol,
  fetchLiveOptionChainAndExpiries,
} from '../services/fnoBrokerService.ts';
import { runTechnicalScanBatch } from '../services/technicalScanService.ts';
import {
  computeMarketStageStructure,
  computeNiftyValuationSnapshot,
  computeUniverseStageAnalyses,
  matchesGuruTemplate,
  type GuruTemplateId,
} from '../../src/utils/stageAnalysisEngine.ts';
import { computeFnoScannerUniverse } from '../../src/utils/fnoScannerEngine.ts';
import { computeIntradayScorecard } from '../../src/utils/intradayScorecardEngine.ts';
import {
  computeMarketReadinessChecklist,
  computeThematicStageBreadth,
} from '../../src/utils/phase3Engines.ts';
import { computeConvictionLeaderboard } from '../../src/utils/phase4Engines.ts';
import { computeTechnicalCrossoverScanner } from '../../src/utils/phase5Engines.ts';
import type {
  CopilotAction,
  CopilotBrokerMeta,
  CopilotContext,
  CopilotResponse,
  DeskCopilotDependencies,
  ToolExecutionAccumulator,
} from './deskCopilot.ts';

export type CopilotCard =
  | {
      type: 'stock_snapshot';
      ticker: string;
      companyName: string;
      sector: string;
      cmp: number;
      change1dPct: number;
      vgmGrade: string;
      vgmScore: number;
      rsi14: number | null;
      pe: number | null;
      roePct: number | null;
      above200Dma: boolean | null;
      alignment: string | null;
    }
  | {
      type: 'trade_ticket';
      ticker: string;
      side: 'LONG' | 'SHORT';
      source: string;
      entry: number;
      stopLoss: number;
      t1: number;
      t2: number;
      t3: number;
      quantity: number;
      capitalInr: number;
      riskPct: number;
      rupeeRisk: number;
      positionValueInr: number;
      capitalUsedPct: number;
      rrT1: number;
      rrT2: number;
      altronStars?: number | null;
    }
  | {
      type: 'backtest_summary';
      factor: string;
      rebalance: string;
      horizon: string;
      topN: number;
      cagrPct: number;
      benchmarkCagrPct: number;
      alphaPct: number;
      maxDrawdownPct: number;
      sharpeRatio: number;
      winRatePct: number;
      topTickers: string[];
    }
  | {
      type: 'morning_brief';
      asOfIst: string;
      niftyValue: number | null;
      niftyChgPct: number | null;
      vixValue: number | null;
      advancers: number;
      decliners: number;
      above200DmaPct: number;
      fiiNetCr: number | null;
      diiNetCr: number | null;
      topSector: string | null;
      topSectorChgPct: number | null;
      laggingSector: string | null;
      laggingSectorChgPct: number | null;
      criticalAlertsCount: number;
    }
  | {
      type: 'option_chain';
      symbol: string;
      spotPrice: number;
      indiaVix: number;
      atmStrike: number;
      atmIvPct: number;
      ivRank: number;
      pcrOi: number;
      maxPainStrike: number;
      selectedExpiry: string;
      dteDays: number;
      atmStraddleInr: number | null;
      expectedMoveLower: number;
      expectedMoveUpper: number;
      expectedMovePct: number;
      callWallStrike: number | null;
      putWallStrike: number | null;
      sourceMode: 'BROKER_LIVE' | 'NSE_PUBLIC' | 'BSM_THEORETICAL';
      sourceLabel: string;
    }
  | {
      type: 'portfolio_audit';
      portfolioName: string;
      holdingsCount: number;
      totalValueInr: number | null;
      weightedBeta: number | null;
      weightedVgm: number | null;
      above200DmaWeightPct: number | null;
      below200DmaTickers: string[];
      forensicTickers: string[];
      topSector: string | null;
      topSectorWeightPct: number | null;
      stressDown5PctInr: number | null;
    };

export const EXTENSION_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'get_valuation_and_forensics',
    description:
      'Compute DCF fair value, upside/downside %, Reverse-DCF market-implied 5Y FCF growth, BFSI P/B-vs-RoE valuation (for banks/NBFCs), SOTP conglomerate sum-of-parts (for ITC/RELIANCE/LT etc.), plus Beneish M-Score, Piotroski F-Score, and promoter pledge forensic audit.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        ticker: {
          type: Type.STRING,
          description: 'NSE stock ticker or company name (e.g. HDFCBANK, ITC, RELIANCE, TCS).',
        },
      },
      required: ['ticker'],
    },
  },
  {
    name: 'run_factor_backtest',
    description:
      'Run a live quantitative Nifty 500 factor backtest (Composite VGM, Value, Growth, Momentum, or Piotroski >= 7) returning CAGR, Alpha vs Nifty 500, Max Drawdown, Sharpe, Win Rate, and current top ranked constituents.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        rankingFactor: {
          type: Type.STRING,
          description: 'One of COMPOSITE_VGM, VALUE, GROWTH, MOMENTUM, PIOTROSKI_7. Defaults to COMPOSITE_VGM.',
        },
        rebalance: {
          type: Type.STRING,
          description: 'MONTHLY, QUARTERLY, or SEMI_ANNUAL. Defaults to QUARTERLY.',
        },
        horizon: {
          type: Type.STRING,
          description: '1Y, 3Y, or 5Y. Defaults to 3Y.',
        },
        topN: {
          type: Type.NUMBER,
          description: 'Portfolio basket size (e.g. 10, 15, 20, 25). Defaults to 15.',
        },
      },
    },
  },
  {
    name: 'analyze_mutual_fund_analytics',
    description:
      'Run institutional Mutual Fund analytics: pairwise portfolio overlap between 2-5 Indian mutual funds, 1Y/3Y/5Y rolling returns consistency, or historical monthly SIP XIRR calculation.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        mode: {
          type: Type.STRING,
          description: 'One of overlap, rolling, or sip.',
        },
        schemeQueries: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Array of 1 to 5 mutual fund scheme names or AMFI codes (e.g. ["Parag Parikh Flexi Cap", "HDFC Flexi Cap"]).',
        },
        windowYears: {
          type: Type.NUMBER,
          description: 'Rolling return window in years (1, 3, or 5) when mode is rolling.',
        },
        monthlySipInr: {
          type: Type.NUMBER,
          description: 'Monthly SIP amount in INR when mode is sip (default 25000).',
        },
        tenureYears: {
          type: Type.NUMBER,
          description: 'SIP tenure in years (1-10) when mode is sip (default 5).',
        },
      },
      required: ['mode'],
    },
  },
  {
    name: 'get_commodities_and_calendar',
    description:
      'Check global/MCX commodity prices & Nifty 500 margin beneficiaries/headwinds (Crude Oil, Gold, Copper, Aluminium, Steel, Natural Gas) AND upcoming macro/earnings/dividend/split calendar events.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        commodityQuery: {
          type: Type.STRING,
          description: 'Optional commodity name (e.g. Crude, Brent, Gold, Copper, Steel, Gas).',
        },
        ticker: {
          type: Type.STRING,
          description: 'Optional NSE stock ticker to filter corporate events (earnings, dividends, splits).',
        },
        includeCalendar: {
          type: Type.BOOLEAN,
          description: 'Include upcoming macro & corporate calendar events (default true).',
        },
      },
    },
  },
  {
    name: 'search_company_filings',
    description:
      'Search uploaded and desk-archived company filings (earnings concall transcripts, annual reports, investor presentations, credit rating rationales) and Reg-30 disclosures for a ticker or keyword.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        ticker: {
          type: Type.STRING,
          description: 'Optional NSE ticker to filter filings.',
        },
        query: {
          type: Type.STRING,
          description: 'Keyword or question topic to search inside filing text (e.g. margin guidance, capex, order book, attrition).',
        },
      },
    },
  },
  {
    name: 'calculate_position_size',
    description:
      'Calculate institutional trade position sizing (exact share quantity, ₹ risk, position value, capital allocation %, and T1/T2/T3 Risk:Reward) using live Altron 15m ORB Entry & Sniper Line Stop-Loss or custom levels.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        ticker: {
          type: Type.STRING,
          description: 'NSE stock ticker (e.g. RELIANCE, SBIN, TATAMOTORS).',
        },
        capitalInr: {
          type: Type.NUMBER,
          description: 'Total trading capital in INR (e.g. 500000 for ₹5 Lakh). Defaults to 500000.',
        },
        riskPct: {
          type: Type.NUMBER,
          description: 'Percentage of capital to risk per trade (e.g. 1 for 1%). Defaults to 1.',
        },
        side: {
          type: Type.STRING,
          description: 'Optional LONG or SHORT. If omitted, inferred from live Altron trend/signal.',
        },
        customEntry: {
          type: Type.NUMBER,
          description: 'Optional manual entry price override.',
        },
        customStopLoss: {
          type: Type.NUMBER,
          description: 'Optional manual stop-loss price override.',
        },
      },
      required: ['ticker'],
    },
  },
  {
    name: 'execute_workspace_command',
    description:
      `Execute an immediate UI navigation or watchlist action in ${BRAND.name}: open a stock chart, open Altron 15m chart, inspect stock detail, open research studio, add tickers to the user watchlist, or switch to a terminal section.`,
    parameters: {
      type: Type.OBJECT,
      properties: {
        command: {
          type: Type.STRING,
          description:
            'One of: open_chart, open_altron, inspect_stock, open_research_studio, add_to_watchlist, navigate_section.',
        },
        ticker: {
          type: Type.STRING,
          description: 'Single NSE ticker for chart/inspect/studio commands.',
        },
        tickers: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Tickers to add to the user watchlist.',
        },
        section: {
          type: Type.STRING,
          description:
            'Target section ID for navigate_section: briefing, charts, screener, sectors, compare, studio, mutual-funds, flows, calendars, news-ai, commodities, portfolio, doc-vault, reg30-disclosures, options-opstra.',
        },
      },
      required: ['command'],
    },
  },
  {
    name: 'get_options_and_strategy_intel',
    description:
      'Fetch live F&O Option Chain analytics (Spot, ATM Strike, ATM IV, IV Rank, PCR OI, Max Pain, 1-sigma Expected Move, ATM Straddle premium, Top Call/Put OI walls) for NIFTY, BANKNIFTY, FINNIFTY, SENSEX, or F&O stocks, OR evaluate any of the 24 Strategy Lab rule-based strategies on a symbol.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        mode: {
          type: Type.STRING,
          description: 'One of: option_chain (default), strategy_eval, or strategy_list.',
        },
        symbol: {
          type: Type.STRING,
          description: 'Underlying symbol (e.g. NIFTY, BANKNIFTY, RELIANCE, HDFCBANK, TCS). Defaults to NIFTY.',
        },
        expiry: {
          type: Type.STRING,
          description: 'Optional expiry date YYYY-MM-DD.',
        },
        strategyQuery: {
          type: Type.STRING,
          description: 'Strategy ID or keyword when mode is strategy_eval (e.g. strangle, iron condor, vgm, covered call).',
        },
      },
    },
  },
  {
    name: 'get_technical_signals',
    description:
      'Fetch live 1-year daily technical indicator signals for 1 to 12 NSE stocks (or top sector movers): 20/50/200 EMA stack, Ichimoku Cloud, MACD, ADX/+DI/-DI, Bollinger Band Squeeze %, 20D Donchian breakout, Volume Ratio vs 20D, Alpha vs Nifty 1M/3M, Candlestick/Chart patterns, and composite TechRating.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        ticker: {
          type: Type.STRING,
          description: 'Single NSE ticker for deep technical readout.',
        },
        tickers: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Optional list of up to 12 NSE tickers to scan.',
        },
        sector: {
          type: Type.STRING,
          description: 'Optional sector to scan top 8 movers if tickers omitted.',
        },
      },
    },
  },
  {
    name: 'scan_stage_and_conviction',
    description:
      'Scan the live Nifty 500 universe using the Phase 1 Weinstein Stage (1–4, ES2/MS2/LS2 maturity), RS Rating (1–99), 55D Pivot/VCP Breakouts, Guru Templates (minervini-sepa, oneil-canslim, darvas-55d, weinstein-es2, vcp-coil), Institutional Clean Gate, and the Phase 4 Unified Conviction Score (0–100) with Entry Trigger, Stop Loss, 2.2R Target, and risk-normalized position sizing.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        stage: {
          type: Type.STRING,
          description: 'Optional stage filter: STAGE_1, STAGE_1B, STAGE_2, STAGE_3, STAGE_4.',
        },
        maturity: {
          type: Type.STRING,
          description: 'Optional Stage 2 maturity filter: ES2 (Early Stage 2), MS2 (Mid), LS2 (Late).',
        },
        guruTemplate: {
          type: Type.STRING,
          description: 'Optional Guru template ID: minervini-sepa, oneil-canslim, darvas-55d, weinstein-es2, vcp-coil.',
        },
        tier: {
          type: Type.STRING,
          description: 'Optional Conviction Tier: TIER_1_CONVICTION, ACTIONABLE_SETUP, WATCHLIST_COIL, AVOID_WEAK.',
        },
        theme: {
          type: Type.STRING,
          description: 'Optional theme or sector filter (e.g. Defence, PSU, IT, Capital Goods, Auto, BFSI).',
        },
        minRs: {
          type: Type.NUMBER,
          description: 'Minimum RS Rating (1–99).',
        },
        minConviction: {
          type: Type.NUMBER,
          description: 'Minimum Unified Conviction Score (0–100).',
        },
        institutionalCleanOnly: {
          type: Type.BOOLEAN,
          description: 'If true, restrict to Institutional Clean (3+/4 sponsorship + clean forensics) stocks.',
        },
        fnoOnly: {
          type: Type.BOOLEAN,
          description: 'If true, restrict to NSE F&O stocks.',
        },
        capitalInr: {
          type: Type.NUMBER,
          description: 'Optional portfolio capital in INR for sizing (default 1000000).',
        },
        riskPct: {
          type: Type.NUMBER,
          description: 'Optional risk per trade % (default 1.0).',
        },
        limit: {
          type: Type.NUMBER,
          description: 'Max rows to return (default 10, max 20).',
        },
      },
    },
  },
  {
    name: 'get_market_readiness_and_themes',
    description:
      'Compute the Phase 3 Daily Market Readiness & Institutional Execution Playbook (readiness score 0–100, posture label, max exposure cap %, suggested risk per trade %, 6-point checklist), Nifty 50 P/E & BEER valuation strip, Stage 1–4 market breadth counts, and the 12-Theme Stage 2 Breadth Matrix (Leading/Accumulating/Rotating/Lagging themes with top Stage 2 leaders).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        topThemesLimit: {
          type: Type.NUMBER,
          description: 'Number of themes to return (default 12).',
        },
      },
    },
  },
  {
    name: 'scan_fno_and_intraday_scorecard',
    description:
      'Run the Phase 2 F&O OI Buildup, PCR, Max Pain, IV Rank & Trap Risk scanner alongside the live Intraday Signal Scorecard (VWAP Momentum, ORB Breakout, GFS Pullback, NR7 Squeeze, Intraday Breakdown) with live CMP, per-ticker Current Return %, Cumulative Return %, Avg Live R-Multiple, Entry/SL/T1/T2.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        buildupFilter: {
          type: Type.STRING,
          description: 'Optional F&O buildup filter: LONG_BUILDUP, SHORT_COVERING, SHORT_BUILDUP, LONG_UNWINDING.',
        },
        strategyFilter: {
          type: Type.STRING,
          description: 'Optional Intraday strategy filter: VWAP_MOMENTUM, ORB_BREAKOUT, GFS_PULLBACK, NR7_SQUEEZE, INTRADAY_BREAKDOWN.',
        },
        limit: {
          type: Type.NUMBER,
          description: 'Max items per table (default 8, max 15).',
        },
      },
    },
  },
  {
    name: 'get_edge_desk_and_journal',
    description:
      'Get live Edge Desk Apex A++ setups (grading, sizing multiplier, regime alignment, RVOL, VRP, quote-validation status) and Edge Desk Quant Journal metrics (win rate, profit factor, expectancy, max drawdown, Apex A++ vs All).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        mode: {
          type: Type.STRING,
          description: 'One of: both (default), apex, or journal.',
        },
        timeframe: {
          type: Type.STRING,
          description: '15m (default), 1h, 1d, or ALL.',
        },
        gradeFilter: {
          type: Type.STRING,
          description: 'For journal: ALL (default), APP (Apex A++), or AP_PLUS.',
        },
        limit: {
          type: Type.NUMBER,
          description: 'Max setup rows (default 8, max 15).',
        },
      },
    },
  },
  {
    name: 'get_theta_iv_and_vrp',
    description:
      'Get Theta Desk v2 IV & VRP scanner results (Current IV, IVP, IV Rank, HV20, VRP spread, Broker IV snapshot coverage vs Black-Scholes, and top option-selling candidates) plus the VRP Alpha Curve.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        ticker: {
          type: Type.STRING,
          description: 'Optional NSE F&O ticker filter.',
        },
        regime: {
          type: Type.STRING,
          description: 'Optional VRP regime filter: ALL (default), VERY_RICH, RICH, FAIR, CHEAP.',
        },
        limit: {
          type: Type.NUMBER,
          description: 'Max rows to return (default 8, max 15).',
        },
      },
    },
  },
  {
    name: 'get_autopilot_and_warehouse_status',
    description:
      'Get Auto-Pilot Orchestrator status (mode PAPER/SEMI_AUTO, kill switch, open positions, realized P&L %, graduation meter, Telegram pre-flight readiness, F&O ban count) and Zero-429 WS Warehouse health (WS recorder ticks/flushes, stall watchdog, option bar cache count, AWAITING_QUOTE count).',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
];

function roundNum(val: number | null | undefined, digits = 2): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  const f = 10 ** digits;
  return Math.round(val * f) / f;
}

export function describeExtensionToolStart(name: string, args: Record<string, unknown>): string | null {
  switch (name) {
    case 'get_valuation_and_forensics':
      return `Running DCF, SOTP & Forensics · ${String(args.ticker ?? '').toUpperCase()}`;
    case 'run_factor_backtest':
      return `Backtesting ${String(args.rankingFactor ?? 'COMPOSITE_VGM')} Factor`;
    case 'analyze_mutual_fund_analytics':
      return `Computing MF ${String(args.mode ?? 'overlap').toUpperCase()} Analytics`;
    case 'get_commodities_and_calendar':
      return args.commodityQuery
        ? `Checking Commodity Margin Impact · ${String(args.commodityQuery)}`
        : 'Checking Commodities & Event Calendar';
    case 'search_company_filings':
      return args.ticker
        ? `Searching Filings & Concalls · ${String(args.ticker).toUpperCase()}`
        : 'Searching Company Document Vault';
    case 'calculate_position_size':
      return `Sizing Trade & Altron Risk · ${String(args.ticker ?? '').toUpperCase()}`;
    case 'execute_workspace_command':
      return `Executing Desk Command · ${String(args.command ?? '')}`;
    case 'get_options_and_strategy_intel':
      return String(args.mode ?? 'option_chain').toLowerCase() === 'strategy_list'
        ? 'Listing 24 Strategy Lab Models'
        : `Analyzing F&O Chain & Greeks · ${String(args.symbol ?? 'NIFTY').toUpperCase()}`;
    case 'get_technical_signals':
      return args.ticker
        ? `Computing Technicals · ${String(args.ticker).toUpperCase()}`
        : 'Scanning Live Daily Technicals';
    case 'scan_stage_and_conviction':
      return args.guruTemplate
        ? `Scanning Stage 2 & Conviction · ${String(args.guruTemplate)}`
        : 'Computing Unified Stage 2 & Conviction Leaderboard';
    case 'get_market_readiness_and_themes':
      return 'Evaluating 6-Point Market Readiness & 12-Theme Stage 2 Breadth';
    case 'scan_fno_and_intraday_scorecard':
      return 'Scanning F&O OI Buildup & Live Intraday Signal Scorecard';
    case 'get_edge_desk_and_journal':
      return 'Reading Edge Desk Apex A++ & Quant Journal';
    case 'get_theta_iv_and_vrp':
      return 'Scanning Theta Desk v2 IV/VRP & Broker IV';
    case 'get_autopilot_and_warehouse_status':
      return 'Checking Auto-Pilot Readiness & WS Warehouse';
    default:
      return null;
  }
}

export async function executeExtensionCopilotTool(
  name: string,
  args: Record<string, unknown>,
  dataset: MarketDataset,
  _context: CopilotContext,
  acc: ToolExecutionAccumulator,
  findStockByQuery: (stocks: StockRecord[], q: string) => StockRecord | null,
  brokerMeta?: CopilotBrokerMeta,
  deps?: DeskCopilotDependencies
): Promise<Record<string, unknown> | null> {
  const stocks = dataset.stocks ?? [];

  if (name === 'get_valuation_and_forensics') {
    const query = String(args.ticker ?? '').trim();
    const stock = findStockByQuery(stocks, query);
    if (!stock) {
      return { found: false, message: `Ticker "${query}" not found in Nifty 500 universe.` };
    }
    if (!acc.inspectedTickers.includes(stock.ticker)) acc.inspectedTickers.push(stock.ticker);

    let dcfSummary: Record<string, unknown> | null = null;
    if (stock.forwardIntelligence?.fundamentals) {
      const f = stock.forwardIntelligence.fundamentals;
      const val = runValuationWorkbench(f, stock.cmp, f.defaultAssumptions);
      dcfSummary = {
        blendedFairValue: roundNum(val.blendedBaseFairValue, 1),
        blendedUpsidePct: roundNum(val.blendedBaseUpsidePct, 1),
        gordonFairValue: roundNum(val.gordonBaseFairValue, 1),
        exitMultipleFairValue: roundNum(val.exitMultipleBaseFairValue, 1),
        waccPct: val.assumptions.waccPct,
        terminalGrowthPct: val.assumptions.terminalGrowthPct,
        reverseDcfImplied5yFcfCagrPct: roundNum(val.reverseDcf.implied5yFcfCagrPct, 1),
        historical5yFcfCagrPct: roundNum(val.reverseDcf.historical5yFcfCagrPct, 1),
        reverseDcfVerdict: val.reverseDcf.verdict,
      };
    }

    let bfsiSummary: Record<string, unknown> | null = null;
    if (stock.forensicProfile?.isBfsi && stock.forensicProfile.bfsiMetrics) {
      const bfsi = computeBfsiValuation(stock, stock.forensicProfile.bfsiMetrics, stocks);
      bfsiSummary = {
        pbRoeFairValue: roundNum(bfsi.pbRoeRegressionFairValue, 1),
        pbRoeUpsidePct: roundNum(bfsi.pbRoeUpsidePct, 1),
        excessReturnFairValue: roundNum(bfsi.excessReturnFairValue, 1),
        excessReturnUpsidePct: roundNum(bfsi.excessReturnUpsidePct, 1),
        currentPAbv: roundNum(bfsi.currentPAbv, 2),
        peerMedianPAbv: roundNum(bfsi.peerMedianPAbv, 2),
      };
    }

    let sotpSummary: Record<string, unknown> | null = null;
    const conglo = getConglomerateProfile(stock.ticker);
    if (conglo) {
      const model = buildInitialSotpModel(stock, stocks);
      const sotp = computeSotpValuation(stock, model, stocks);
      sotpSummary = {
        conglomerateName: conglo.ticker,
        sotpFairValuePerShare: roundNum(sotp.sotpFairValuePerShare, 1),
        sotpUpsidePct: roundNum(sotp.upsidePct, 1),
        holdingDiscountPct: sotp.holdcoDiscountPct,
        segmentCount: model.segments.length,
      };
    }

    const forensic = {
      beneishMScore: roundNum(stock.forensicProfile?.beneish?.score, 2),
      beneishZone: stock.forensicProfile?.beneish?.zone ?? stock.beneishRiskFlag ?? 'CLEAN',
      piotroskiFScore: stock.piotroskiFScore ?? null,
      promoterHoldingPct: roundNum(stock.promoterHoldingPct, 1),
      promoterPledgePct: roundNum(stock.promoterPledgePct, 1),
      altmanZScore: roundNum(stock.forensicProfile?.altman?.score, 2),
      flags: (stock.forensicFlags ?? []).slice(0, 6),
    };

    acc.traces.push({
      name,
      label: `Valuation & Forensics · ${stock.ticker}`,
      summary: dcfSummary
        ? `DCF ₹${dcfSummary.blendedFairValue} (${Number(dcfSummary.blendedUpsidePct) >= 0 ? '+' : ''}${dcfSummary.blendedUpsidePct}%) · Beneish ${forensic.beneishZone}`
        : `CMP ₹${roundNum(stock.cmp, 1)} · Beneish ${forensic.beneishZone}`,
    });

    return {
      found: true,
      ticker: stock.ticker,
      companyName: stock.name,
      sector: stock.sector ?? stock.macroSector,
      cmp: roundNum(stock.cmp, 2),
      dcf: dcfSummary,
      bfsiValuation: bfsiSummary,
      sotp: sotpSummary,
      forensics: forensic,
    };
  }

  if (name === 'run_factor_backtest') {
    const rawFactor = String(args.rankingFactor ?? 'COMPOSITE_VGM').toUpperCase();
    const validFactors: BacktestRankingFactor[] = [
      'COMPOSITE_VGM',
      'VALUE',
      'GROWTH',
      'MOMENTUM',
      'PIOTROSKI_7',
    ];
    const rankingFactor = validFactors.includes(rawFactor as BacktestRankingFactor)
      ? (rawFactor as BacktestRankingFactor)
      : 'COMPOSITE_VGM';

    const rawReb = String(args.rebalance ?? 'QUARTERLY').toUpperCase();
    const validReb: BacktestRebalanceFreq[] = ['MONTHLY', 'QUARTERLY'];
    const rebalance = validReb.includes(rawReb as BacktestRebalanceFreq)
      ? (rawReb as BacktestRebalanceFreq)
      : 'QUARTERLY';

    const rawHor = String(args.horizon ?? '3Y').toUpperCase();
    const validHor: BacktestHorizon[] = ['1Y', '3Y', '5Y'];
    const horizon = validHor.includes(rawHor as BacktestHorizon) ? (rawHor as BacktestHorizon) : '3Y';

    const topN = Math.max(5, Math.min(30, Number(args.topN) || 15));

    const result = runFactorBacktest(stocks, {
      universe: 'NIFTY_500',
      rankingFactor,
      rebalance,
      horizon,
      topN,
    });

    const topTickers = result.currentConstituents.slice(0, 12).map((c) => c.ticker);
    if (topTickers.length >= 2) {
      acc.watchlistPush = {
        name: `Backtest · ${rankingFactor} Top ${topN}`,
        tickers: topTickers,
      };
    }

    acc.cards.push({
      type: 'backtest_summary',
      factor: rankingFactor,
      rebalance,
      horizon,
      topN,
      cagrPct: roundNum(result.metrics.strategyCagrPct, 1) ?? 0,
      benchmarkCagrPct: roundNum(result.metrics.benchmarkCagrPct, 1) ?? 0,
      alphaPct: roundNum(result.metrics.alphaPct, 1) ?? 0,
      maxDrawdownPct: roundNum(result.metrics.maxDrawdownPct, 1) ?? 0,
      sharpeRatio: roundNum(result.metrics.sharpeRatio, 2) ?? 0,
      winRatePct: roundNum(result.metrics.winRatePct, 1) ?? 0,
      topTickers: topTickers.slice(0, 8),
    });

    acc.traces.push({
      name,
      label: `Backtest · ${rankingFactor}`,
      summary: `CAGR ${roundNum(result.metrics.strategyCagrPct, 1)}% · Alpha ${roundNum(result.metrics.alphaPct, 1)}% · Sharpe ${roundNum(result.metrics.sharpeRatio, 2)}`,
    });

    return {
      config: result.config,
      metrics: {
        strategyCagrPct: roundNum(result.metrics.strategyCagrPct, 2),
        benchmarkCagrPct: roundNum(result.metrics.benchmarkCagrPct, 2),
        alphaPct: roundNum(result.metrics.alphaPct, 2),
        maxDrawdownPct: roundNum(result.metrics.maxDrawdownPct, 2),
        sharpeRatio: roundNum(result.metrics.sharpeRatio, 2),
        winRatePct: roundNum(result.metrics.winRatePct, 1),
        finalValue10L: roundNum(result.metrics.finalValue10L, 0),
        benchmarkFinalValue10L: roundNum(result.metrics.benchmarkFinalValue10L, 0),
      },
      currentConstituents: result.currentConstituents.slice(0, 10).map((c) => ({
        ticker: c.ticker,
        sector: c.sector,
        vgmScore: roundNum(c.vgmScore, 1),
        weightPct: roundNum(c.weightPct, 1),
      })),
    };
  }

  if (name === 'analyze_mutual_fund_analytics') {
    acc.touchedMfNews = true;
    const mode = String(args.mode ?? 'overlap').toLowerCase();
    const rawQueries = Array.isArray(args.schemeQueries)
      ? args.schemeQueries.map((q) => String(q ?? '').trim()).filter(Boolean)
      : [];
    const mfs = dataset.mutualFunds ?? [];

    const resolveScheme = (q: string) => {
      const lower = q.toLowerCase();
      const exactCode = mfs.find((m) => m.schemeCode.toLowerCase() === lower);
      if (exactCode) return exactCode;
      const tokens = lower.split(/\s+/).filter((t) => t.length >= 2);
      const scored = mfs
        .map((m) => {
          const hay = `${m.schemeName} ${m.amc} ${m.category}`.toLowerCase();
          const hits = tokens.filter((t) => hay.includes(t)).length;
          return { m, hits, exact: hay.includes(lower) ? 10 : 0 };
        })
        .filter((x) => x.hits > 0)
        .sort((a, b) => b.exact + b.hits - (a.exact + a.hits) || (b.m.aumCr ?? 0) - (a.m.aumCr ?? 0));
      return scored[0]?.m ?? null;
    };

    const resolved = rawQueries
      .map(resolveScheme)
      .filter((s): s is NonNullable<typeof s> => Boolean(s));

    const withSafeNavHistory = <T extends (typeof mfs)[number]>(scheme: T): T => {
      if (Array.isArray(scheme.navHistory60m) && scheme.navHistory60m.length > 0) {
        return scheme;
      }
      const fallbackDate = dataset.asOfDate || new Date().toISOString().slice(0, 10);
      const navVal = Math.max(10, Number(scheme.latestNav) || 50);
      return {
        ...scheme,
        navHistory60m: [
          {
            dateIso: fallbackDate,
            label: fallbackDate.slice(0, 7),
            nav: navVal,
            benchmarkNav: 100,
          },
        ],
      };
    };

    if (mode === 'sip') {
      const rawTarget = resolved[0] ?? mfs[0];
      if (!rawTarget) return { error: 'No mutual fund schemes loaded in dataset.' };
      const target = withSafeNavHistory(rawTarget);
      const sipAmt = Number(args.monthlySipInr) || 25000;
      const years = Math.max(1, Math.min(10, Number(args.tenureYears) || 5));
      const res = computeHistoricalSipXirr(target, sipAmt, years, 0);
      acc.traces.push({
        name,
        label: `SIP XIRR · ${target.schemeName.slice(0, 26)}`,
        summary: `₹${sipAmt.toLocaleString('en-IN')}/mo × ${years}Y → XIRR ${roundNum(res.xirrPct, 1)}%`,
      });
      return {
        mode: 'sip',
        schemeName: res.schemeName,
        monthlySipInr: res.monthlySipInr,
        tenureYears: res.tenureYears,
        totalInvestedInr: roundNum(res.totalInvested, 0),
        currentCorpusInr: roundNum(res.currentCorpus, 0),
        absoluteGainInr: roundNum(res.absoluteGain, 0),
        absoluteReturnPct: roundNum(res.absoluteReturnPct, 1),
        xirrPct: roundNum(res.xirrPct, 2),
      };
    }

    if (mode === 'rolling') {
      const safeMfs = mfs.map(withSafeNavHistory);
      const codes = (resolved.length > 0 ? resolved : safeMfs.slice(0, 2))
        .slice(0, 3)
        .map((m) => m.schemeCode);
      const rawWin = Number(args.windowYears);
      const win: 1 | 3 | 5 = rawWin === 1 || rawWin === 5 ? rawWin : 3;
      const res = computeRollingReturns(safeMfs, codes, win);
      acc.traces.push({
        name,
        label: `Rolling ${win}Y MF Returns`,
        summary: `${res.summaries.length} series vs ${res.benchmarkLabel}`,
      });
      return {
        mode: 'rolling',
        windowYears: res.windowYears,
        benchmarkLabel: res.benchmarkLabel,
        summaries: res.summaries.map((s) => ({
          schemeName: s.schemeName,
          avgPct: roundNum(s.avgPct, 1),
          minPct: roundNum(s.minPct, 1),
          maxPct: roundNum(s.maxPct, 1),
          pctAbove12: roundNum(s.pctAbove12, 1),
          pctAbove15: roundNum(s.pctAbove15, 1),
        })),
      };
    }

    // Default: overlap
    const codes = (resolved.length >= 2 ? resolved : mfs.slice(0, 2)).slice(0, 5).map((m) => m.schemeCode);
    const overlap = computeFundOverlapComparison(mfs, codes);
    const pairwise = overlap.matrix
      .filter((c) => c.rowCode < c.colCode)
      .map((c) => {
        const a = overlap.schemes.find((s) => s.schemeCode === c.rowCode)?.schemeName ?? c.rowCode;
        const b = overlap.schemes.find((s) => s.schemeCode === c.colCode)?.schemeName ?? c.colCode;
        return {
          fundA: a,
          fundB: b,
          overlapPct: roundNum(c.overlapPct, 1),
          sharedStockCount: c.sharedStockCount,
        };
      });

    acc.traces.push({
      name,
      label: 'MF Portfolio Overlap',
      summary: pairwise[0]
        ? `${pairwise[0].overlapPct}% overlap (${pairwise[0].sharedStockCount} shared stocks)`
        : `${overlap.schemes.length} funds analyzed`,
    });

    return {
      mode: 'overlap',
      funds: overlap.schemes.map((s) => ({ schemeCode: s.schemeCode, schemeName: s.schemeName, category: s.category })),
      pairwiseOverlap: pairwise,
      topSharedHoldings: overlap.overlappingStocks.slice(0, 10).map((o) => ({
        ticker: o.ticker,
        sector: o.sector,
        heldByCount: o.heldByCount,
        avgWeightPct: roundNum(o.avgWeight, 2),
      })),
    };
  }

  if (name === 'get_commodities_and_calendar') {
    const q = String(args.commodityQuery ?? '').trim().toLowerCase();
    const tickerFilter = String(args.ticker ?? '').trim().toUpperCase();
    const includeCal = args.includeCalendar !== false;

    const commodities = dataset.commoditiesExtended ?? [];
    const matchedCommodities = q
      ? commodities.filter((c) => `${c.label} ${c.symbol} ${c.id}`.toLowerCase().includes(q))
      : commodities.slice(0, 6);

    const primaryComm = matchedCommodities[0] ?? commodities[0] ?? null;
    const impactPanel = primaryComm ? getCommodityMarginImpactPanel(primaryComm, stocks) : null;

    const events = includeCal
      ? (dataset.calendars ?? [])
          .filter((ev) => !tickerFilter || (ev.ticker ?? '').toUpperCase() === tickerFilter)
          .slice(0, 12)
          .map((ev) => ({
            date: ev.date,
            category: ev.category,
            title: ev.title,
            ticker: ev.ticker ?? null,
            impact: ev.impact,
            consensus: ev.consensus,
            prior: ev.prior,
          }))
      : [];

    acc.traces.push({
      name,
      label: primaryComm && q ? `Commodity · ${primaryComm.label}` : 'Commodities & Calendar',
      summary: `${matchedCommodities.length} commodities · ${events.length} events`,
    });

    return {
      commodities: matchedCommodities.map((c) => ({
        label: c.label,
        symbol: c.symbol,
        lastValue: roundNum(c.lastValue, 2),
        unit: c.unit,
        change1dPct: roundNum(c.change1dPct, 2),
        change1mPct: roundNum(c.change1mPct, 2),
      })),
      marginImpact: impactPanel
        ? {
            commodity: impactPanel.commodityName,
            beneficiaries: impactPanel.beneficiaries.slice(0, 6).map((b) => ({
              ticker: b.ticker,
              companyName: b.companyName,
              sensitivityNote: b.transmissionChannel,
              ebitdaBpsPer5PctMove: b.ebitdaBpsPer5PctMove,
              cmp: roundNum(b.cmp, 1),
            })),
            headwinds: impactPanel.headwinds.slice(0, 6).map((h) => ({
              ticker: h.ticker,
              companyName: h.companyName,
              sensitivityNote: h.transmissionChannel,
              ebitdaBpsPer5PctMove: h.ebitdaBpsPer5PctMove,
              cmp: roundNum(h.cmp, 1),
            })),
          }
        : null,
      upcomingEvents: events,
    };
  }

  if (name === 'search_company_filings') {
    const rawTicker = String(args.ticker ?? '').trim();
    const resolvedStock = rawTicker ? findStockByQuery(stocks, rawTicker) : null;
    const ticker = resolvedStock?.ticker ?? rawTicker.toUpperCase();
    const q = String(args.query ?? '').trim().toLowerCase();

    if (resolvedStock && !acc.inspectedTickers.includes(resolvedStock.ticker)) {
      acc.inspectedTickers.push(resolvedStock.ticker);
    }

    const docs = (dataset.companyDocuments ?? []).filter((d) => {
      if (ticker && d.ticker.toUpperCase() !== ticker) return false;
      if (q) {
        const hay = `${d.title} ${d.docType} ${d.extractedText}`.toLowerCase();
        return q.split(/\s+/).filter((t) => t.length >= 2).some((tok) => hay.includes(tok));
      }
      return true;
    });

    const excerpts = docs.slice(0, 4).map((d) => {
      let snippet = d.extractedText.slice(0, 520);
      if (q) {
        const idx = d.extractedText.toLowerCase().indexOf(q.split(/\s+/)[0]);
        if (idx > 40) {
          snippet = '...' + d.extractedText.slice(Math.max(0, idx - 120), idx + 400);
        }
      }
      return {
        ticker: d.ticker,
        docType: d.docType,
        fiscalQuarter: d.fiscalQuarter,
        filingDate: d.filingDate,
        title: d.title,
        excerpt: snippet.trim(),
      };
    });

    const reg30 = (dataset.reg30Disclosures ?? [])
      .filter((r) => !ticker || r.ticker.toUpperCase() === ticker)
      .slice(0, 5)
      .map((r) => ({
        ticker: r.ticker,
        category: r.category,
        headline: r.headline,
        impact: r.impact,
        timestampIst: r.timestampIst,
      }));

    acc.traces.push({
      name,
      label: ticker ? `Filings & Concalls · ${ticker}` : 'Document Vault Search',
      summary: `${excerpts.length} filings · ${reg30.length} Reg-30 items`,
    });

    return {
      ticker: ticker || 'ALL',
      matchedFilingsCount: docs.length,
      filings: excerpts,
      reg30Disclosures: reg30,
    };
  }

  if (name === 'calculate_position_size') {
    const query = String(args.ticker ?? '').trim();
    const stock = findStockByQuery(stocks, query);
    if (!stock) {
      return { found: false, message: `Ticker "${query}" not found in Nifty 500 universe.` };
    }
    if (!acc.inspectedTickers.includes(stock.ticker)) acc.inspectedTickers.push(stock.ticker);
    if (!acc.altronTickers.includes(stock.ticker)) acc.altronTickers.push(stock.ticker);

    const capitalInr = Math.max(10_000, Math.min(1_000_000_000, Number(args.capitalInr) || 500_000));
    const riskPct = Math.max(0.1, Math.min(10, Number(args.riskPct) || 1));
    const rupeeRiskBudget = (capitalInr * riskPct) / 100;

    let entry = Number(args.customEntry) || 0;
    let stopLoss = Number(args.customStopLoss) || 0;
    let side: 'LONG' | 'SHORT' = String(args.side ?? '').toUpperCase() === 'SHORT' ? 'SHORT' : 'LONG';
    let t1 = 0;
    let t2 = 0;
    let t3 = 0;
    let source = 'Custom Levels';
    let altronStars: number | null = null;

    if (!entry || !stopLoss) {
      try {
        const { bundle, bars15m } = await getAltronMtfBundleWithBars({
          symbol: stock.ticker,
          brokerMeta,
        });
        const altron = computeAltronOverlay(bars15m, bundle);
        const snap = altron.hud;
        const lastBarClose = bars15m[bars15m.length - 1]?.close ?? stock.cmp;
        if (snap) {
          altronStars = snap.stars;
          const inferredSide: 'LONG' | 'SHORT' =
            String(args.side ?? '').toUpperCase() === 'SHORT'
              ? 'SHORT'
              : String(args.side ?? '').toUpperCase() === 'LONG'
              ? 'LONG'
              : snap.tradeDir === -1 || snap.side === -1
              ? 'SHORT'
              : 'LONG';
          side = inferredSide;

          const basePrice = snap.entry ?? lastBarClose ?? stock.cmp;
          const sniper = snap.sl ?? snap.sniperLine;
          entry = entry || basePrice;
          if (!stopLoss && sniper && Math.abs(entry - sniper) > entry * 0.002) {
            if ((side === 'LONG' && sniper < entry) || (side === 'SHORT' && sniper > entry)) {
              stopLoss = sniper;
            }
          }
          if (snap.tp1 && snap.tp2 && snap.tp3 && snap.tradeDir === (side === 'LONG' ? 1 : -1)) {
            t1 = snap.tp1;
            t2 = snap.tp2;
            t3 = snap.tp3;
          }
          source = 'Altron 15m ORB / Sniper Line';
        }
      } catch {
        entry = entry || stock.cmp;
        source = 'CMP + 2% Structural Stop';
      }
    }

    if (!entry || entry <= 0) entry = stock.cmp;
    if (!stopLoss || stopLoss <= 0 || Math.abs(entry - stopLoss) < entry * 0.001) {
      stopLoss = side === 'LONG' ? entry * 0.98 : entry * 1.02;
      if (source === 'Altron 15m ORB / Sniper Line') {
        source = 'Altron CMP + 2% Volatility Stop';
      }
    }

    const riskPerShare = Math.abs(entry - stopLoss);
    const dir = side === 'LONG' ? 1 : -1;
    if (!t1) t1 = entry + dir * riskPerShare * 1.5;
    if (!t2) t2 = entry + dir * riskPerShare * 2.5;
    if (!t3) t3 = entry + dir * riskPerShare * 3.5;

    const rawQty = Math.floor(rupeeRiskBudget / riskPerShare);
    const maxAffordableQty = Math.floor(capitalInr / entry);
    const quantity = Math.max(1, Math.min(rawQty, maxAffordableQty));
    const positionValueInr = quantity * entry;
    const actualRupeeRisk = quantity * riskPerShare;
    const rrT1 = Math.abs(t1 - entry) / riskPerShare;
    const rrT2 = Math.abs(t2 - entry) / riskPerShare;

    acc.cards.push({
      type: 'trade_ticket',
      ticker: stock.ticker,
      side,
      source,
      entry: roundNum(entry, 2) ?? entry,
      stopLoss: roundNum(stopLoss, 2) ?? stopLoss,
      t1: roundNum(t1, 2) ?? t1,
      t2: roundNum(t2, 2) ?? t2,
      t3: roundNum(t3, 2) ?? t3,
      quantity,
      capitalInr: Math.round(capitalInr),
      riskPct: roundNum(riskPct, 2) ?? riskPct,
      rupeeRisk: Math.round(actualRupeeRisk),
      positionValueInr: Math.round(positionValueInr),
      capitalUsedPct: roundNum((positionValueInr / capitalInr) * 100, 1) ?? 0,
      rrT1: roundNum(rrT1, 2) ?? 1.5,
      rrT2: roundNum(rrT2, 2) ?? 2.5,
      altronStars,
    });

    acc.traces.push({
      name,
      label: `Position Size · ${stock.ticker} (${side})`,
      summary: `${quantity} qty · Entry ₹${roundNum(entry, 1)} · SL ₹${roundNum(stopLoss, 1)} · Risk ₹${Math.round(actualRupeeRisk).toLocaleString('en-IN')}`,
    });

    return {
      found: true,
      ticker: stock.ticker,
      side,
      source,
      entry: roundNum(entry, 2),
      stopLoss: roundNum(stopLoss, 2),
      riskPerShare: roundNum(riskPerShare, 2),
      targets: { t1: roundNum(t1, 2), t2: roundNum(t2, 2), t3: roundNum(t3, 2) },
      quantity,
      capitalInr: Math.round(capitalInr),
      riskPct,
      rupeeRisk: Math.round(actualRupeeRisk),
      positionValueInr: Math.round(positionValueInr),
      capitalUsedPct: roundNum((positionValueInr / capitalInr) * 100, 1),
      rrT1: roundNum(rrT1, 2),
      rrT2: roundNum(rrT2, 2),
      altronStars,
    };
  }

  if (name === 'execute_workspace_command') {
    const cmd = String(args.command ?? '').trim().toLowerCase();
    const rawTicker = String(args.ticker ?? '').trim();
    const stock = rawTicker ? findStockByQuery(stocks, rawTicker) : null;
    const ticker = stock?.ticker ?? (rawTicker ? rawTicker.toUpperCase() : '');

    let action: CopilotAction | null = null;
    if (cmd === 'open_altron' && ticker) {
      action = { type: 'OPEN_CHART_ALTRON', label: `Altron 15m · ${ticker}`, ticker };
    } else if (cmd === 'open_chart' && ticker) {
      action = { type: 'OPEN_CHART', label: `Chart · ${ticker}`, ticker };
    } else if (cmd === 'inspect_stock' && ticker) {
      action = { type: 'INSPECT_STOCK', label: `Inspect ${ticker}`, ticker };
    } else if (cmd === 'open_research_studio' && ticker) {
      action = { type: 'OPEN_RESEARCH_STUDIO', label: `Research Studio · ${ticker}`, ticker };
    } else if (cmd === 'add_to_watchlist') {
      const list = Array.isArray(args.tickers)
        ? args.tickers
            .map((t) => findStockByQuery(stocks, String(t ?? ''))?.ticker ?? String(t ?? '').trim().toUpperCase())
            .filter(Boolean)
        : ticker
        ? [ticker]
        : [];
      if (list.length > 0) {
        action = {
          type: 'ADD_TO_WATCHLIST',
          label: `Add ${list.slice(0, 3).join(', ')} to Watchlist`,
          tickers: Array.from(new Set(list)),
        };
      }
    } else if (cmd === 'navigate_section' && typeof args.section === 'string') {
      action = {
        type: 'NAVIGATE_SECTION',
        label: `Open ${args.section}`,
        section: args.section.trim().toLowerCase(),
      };
    }

    if (!action) {
      return { executed: false, message: 'Could not resolve target ticker or section for command.' };
    }

    acc.immediateAction = action;
    acc.traces.push({
      name,
      label: `Desk Action · ${action.label}`,
      summary: 'Dispatched to terminal',
    });
    return { executed: true, action };
  }

  if (name === 'get_options_and_strategy_intel') {
    acc.touchedOptions = true;
    const mode = String(args.mode ?? 'option_chain').trim().toLowerCase();
    const rawSym = String(args.symbol ?? 'NIFTY').trim();
    const matchedStock = findStockByQuery(stocks, rawSym);
    const symbol = matchedStock?.ticker ?? rawSym.toUpperCase();

    if (mode === 'strategy_list') {
      acc.traces.push({
        name,
        label: 'Strategy Lab Directory',
        summary: `${ALL_STRATEGIES.length} institutional F&O & equity strategies`,
      });
      return {
        mode: 'strategy_list',
        totalStrategies: ALL_STRATEGIES.length,
        strategies: ALL_STRATEGIES.map((s) => ({
          id: s.id,
          name: s.name,
          segment: s.segment,
          regime: s.regime,
          instrumentType: s.instrumentType,
          timeframe: s.timeframe,
          tags: s.tags.slice(0, 4),
        })),
      };
    }

    if (mode === 'strategy_eval') {
      const sq = String(args.strategyQuery ?? '').trim().toLowerCase();
      const strategy =
        ALL_STRATEGIES.find(
          (s) =>
            s.id.toLowerCase() === sq ||
            s.name.toLowerCase().includes(sq) ||
            (sq && `${s.segment} ${s.regime} ${s.instrumentType} ${s.tags.join(' ')}`.toLowerCase().includes(sq))
        ) ?? ALL_STRATEGIES[0];

      if (matchedStock && !acc.inspectedTickers.includes(matchedStock.ticker)) {
        acc.inspectedTickers.push(matchedStock.ticker);
      }

      const evalRes = deps?.evaluateStrategyOnSymbol
        ? await deps.evaluateStrategyOnSymbol({ symbol, strategyId: strategy.id })
        : await evaluateSingleStrategyOnSymbol(dataset, { symbol, strategyId: strategy.id });

      acc.traces.push({
        name,
        label: `Strategy Eval · ${symbol}`,
        summary: `${strategy.name} → ${evalRes.matched ? 'TRIGGERED' : 'NO TRIGGER'}`,
      });

      return {
        mode: 'strategy_eval',
        symbol: evalRes.symbol,
        strategyId: evalRes.strategyId,
        strategyName: evalRes.strategyName,
        matched: evalRes.matched,
        failedFilters: evalRes.failedFilters,
        failedTriggers: evalRes.failedTriggers,
        resolvedLegs: evalRes.resolvedLegs.slice(0, 4).map((l) => ({
          side: l.side,
          instrument: l.instrument,
          strike: l.strike,
          expiryDate: l.expiryDate,
          lots: l.lots,
          estimatedPrice: roundNum(l.estimatedPrice, 2),
        })),
        signal: evalRes.signal
          ? {
              direction: evalRes.signal.direction,
              confidenceScore: evalRes.signal.confidenceScore,
              entryPrice: evalRes.signal.entryPrice,
              suggestedStopLoss: evalRes.signal.suggestedStopLoss,
              suggestedTarget: evalRes.signal.suggestedTarget,
              matchedReasons: evalRes.signal.matchedReasons.slice(0, 5),
            }
          : null,
      };
    }

    const serverBrokerCfg =
      brokerMeta?.apiKey && brokerMeta?.accessToken
        ? {
            brokerId: (brokerMeta.brokerId?.toUpperCase() || 'FYERS') as 'FYERS',
            apiKey: brokerMeta.apiKey,
            accessToken: brokerMeta.accessToken,
          }
        : undefined;

    const chain = deps?.fetchOptionChain
      ? await deps.fetchOptionChain(symbol, typeof args.expiry === 'string' ? args.expiry : undefined, brokerMeta)
      : await fetchLiveOptionChainAndExpiries({
          dataset,
          symbol,
          requestedExpiry: typeof args.expiry === 'string' ? args.expiry : undefined,
          brokerConfig: serverBrokerCfg,
        });

    if (matchedStock && !acc.inspectedTickers.includes(matchedStock.ticker)) {
      acc.inspectedTickers.push(matchedStock.ticker);
    }

    const atmRow = chain.rows.find((r) => r.isAtm) ?? chain.rows[Math.floor(chain.rows.length / 2)];
    const atmStraddleInr = atmRow ? roundNum(atmRow.ce.ltp + atmRow.pe.ltp, 2) : null;
    const topCallWalls = [...chain.rows]
      .sort((a, b) => b.ce.oi - a.ce.oi)
      .slice(0, 3)
      .map((r) => ({ strike: r.strike, oi: r.ce.oi, iv: r.ce.iv, ltp: r.ce.ltp }));
    const topPutWalls = [...chain.rows]
      .sort((a, b) => b.pe.oi - a.pe.oi)
      .slice(0, 3)
      .map((r) => ({ strike: r.strike, oi: r.pe.oi, iv: r.pe.iv, ltp: r.pe.ltp }));

    acc.cards.push({
      type: 'option_chain',
      symbol: chain.canonicalSymbol,
      spotPrice: chain.spotPrice,
      indiaVix: chain.indiaVix,
      atmStrike: chain.atmStrike,
      atmIvPct: chain.atmIvPct,
      ivRank: chain.ivRank,
      pcrOi: chain.pcrOi,
      maxPainStrike: chain.maxPainStrike,
      selectedExpiry: chain.selectedExpiry,
      dteDays: chain.dteDays,
      atmStraddleInr,
      expectedMoveLower: chain.expectedMove1Sigma.lower,
      expectedMoveUpper: chain.expectedMove1Sigma.upper,
      expectedMovePct: chain.expectedMove1Sigma.movePct,
      callWallStrike: topCallWalls[0]?.strike ?? null,
      putWallStrike: topPutWalls[0]?.strike ?? null,
      sourceMode: chain.sourceMode,
      sourceLabel: chain.sourceLabel,
    });

    acc.traces.push({
      name,
      label: `Option Chain · ${chain.canonicalSymbol}`,
      summary: `PCR ${chain.pcrOi} · Max Pain ${chain.maxPainStrike} · IV ${chain.atmIvPct}%`,
    });

    return {
      mode: 'option_chain',
      symbol: chain.canonicalSymbol,
      spotPrice: chain.spotPrice,
      indiaVix: chain.indiaVix,
      hv20Pct: chain.hv20Pct,
      atmStrike: chain.atmStrike,
      atmIvPct: chain.atmIvPct,
      ivRank: chain.ivRank,
      lotSize: chain.lotSize,
      selectedExpiry: chain.selectedExpiry,
      dteDays: chain.dteDays,
      pcrOi: chain.pcrOi,
      maxPainStrike: chain.maxPainStrike,
      atmStraddleInr,
      expectedMove1Sigma: chain.expectedMove1Sigma,
      topCallWalls,
      topPutWalls,
      sourceMode: chain.sourceMode,
      sourceLabel: chain.sourceLabel,
      brokerNotice: chain.brokerNotice ?? null,
    };
  }

  if (name === 'get_technical_signals') {
    const singleRaw = typeof args.ticker === 'string' ? args.ticker.trim() : '';
    const sectorArg = typeof args.sector === 'string' ? args.sector.trim() : '';
    let targets: string[] = [];

    if (singleRaw) {
      const resolved = findStockByQuery(stocks, singleRaw)?.ticker ?? singleRaw.toUpperCase();
      if (resolved) targets = [resolved];
    } else if (Array.isArray(args.tickers) && args.tickers.length > 0) {
      targets = args.tickers
        .map((t) => findStockByQuery(stocks, String(t))?.ticker ?? String(t).trim().toUpperCase())
        .filter(Boolean)
        .slice(0, 12);
    } else {
      let pool = stocks;
      if (sectorArg) {
        const secLower = sectorArg.toLowerCase();
        pool = pool.filter(
          (s) =>
            (s.sector ?? '').toLowerCase().includes(secLower) ||
            (s.macroSector ?? '').toLowerCase().includes(secLower)
        );
      }
      targets = [...pool]
        .sort((a, b) => Math.abs(b.change1dPct ?? 0) - Math.abs(a.change1dPct ?? 0))
        .slice(0, 8)
        .map((s) => s.ticker);
    }

    if (targets.length === 0) {
      return { ok: false, error: 'No valid tickers provided for technical scan.' };
    }

    const scanRes = deps?.runTechnicalScan
      ? await deps.runTechnicalScan(targets)
      : await runTechnicalScanBatch(targets, false);

    const rows = Object.values(scanRes.records).map((r) => ({
      ticker: r.ticker,
      cmp: roundNum(r.lastClose, 2),
      rating: r.techRating,
      ratingScore: r.techScore,
      trendRegime: r.trendRegime,
      emaStack: r.emaStack,
      ichimokuState: r.ichimokuCloud,
      macdState: r.macdState,
      rsi14: roundNum(r.rsi14, 1),
      adx14: roundNum(r.adx14, 1),
      bbSqueezePct: roundNum(r.bbSqueezePct, 1),
      volRatio20d: roundNum(r.volRatio20d, 2),
      donchian20Breakout: r.donchian20Breakout,
      alpha1mVsNifty: roundNum(r.alpha1mVsNifty, 2),
      alpha3mVsNifty: roundNum(r.alpha3mVsNifty, 2),
      patterns: r.patterns,
    }));

    for (const r of rows.slice(0, 3)) {
      if (!acc.inspectedTickers.includes(r.ticker)) acc.inspectedTickers.push(r.ticker);
    }
    if (rows.length >= 2) {
      acc.watchlistPush = {
        name: sectorArg ? `Technical Scan · ${sectorArg}` : 'Copilot Technical Scan',
        tickers: rows.map((r) => r.ticker),
      };
    }

    acc.traces.push({
      name,
      label: targets.length === 1 ? `Technicals · ${targets[0]}` : `Technical Scan · ${targets.length} stocks`,
      summary:
        rows.length === 1
          ? `${rows[0].rating} · ${rows[0].emaStack} · ADX ${rows[0].adx14 ?? 'N/A'}`
          : `${rows.length} scanned`,
    });

    return {
      ok: true,
      scannedCount: scanRes.scannedCount,
      signals: rows,
    };
  }

  if (name === 'scan_stage_and_conviction') {
    acc.touchedScreener = true;
    const sectorRankings = computeSectorRankings(stocks);
    const sectorQuadMap = new Map(sectorRankings.map((s) => [s.sector, s.quadrant]));
    const analyses = computeUniverseStageAnalyses(stocks, {
      sectorQuadrantBySector: sectorQuadMap,
      stockMfOwnership: dataset.stockMfOwnership,
      disclosures: dataset.reg30Disclosures,
    });
    const capitalInr = Number(args.capitalInr) > 0 ? Number(args.capitalInr) : 1_000_000;
    const riskPct = Number(args.riskPct) > 0 ? Number(args.riskPct) : 1.0;
    const { rows, summary } = computeConvictionLeaderboard({
      stocks,
      analyses,
      stockMfOwnership: dataset.stockMfOwnership,
      disclosures: dataset.reg30Disclosures,
      capitalInr,
      riskPerTradePct: riskPct,
    });

    const stageFilter = String(args.stage ?? '').trim().toUpperCase();
    const maturityFilter = String(args.maturity ?? '').trim().toUpperCase();
    const guruTemplate = String(args.guruTemplate ?? '').trim().toLowerCase();
    const tierFilter = String(args.tier ?? '').trim().toUpperCase();
    const themeFilter = String(args.theme ?? '').trim().toLowerCase();
    const minRs = typeof args.minRs === 'number' ? args.minRs : 0;
    const minConviction = typeof args.minConviction === 'number' ? args.minConviction : 0;
    const institutionalCleanOnly = Boolean(args.institutionalCleanOnly);
    const fnoOnly = Boolean(args.fnoOnly);
    const limit = Math.max(1, Math.min(20, Number(args.limit) || 10));

    const stockByTicker = new Map(stocks.map((s) => [s.ticker, s]));
    const filtered = rows.filter((r) => {
      if (stageFilter && r.stage !== stageFilter) return false;
      if (maturityFilter && r.stage2Maturity !== maturityFilter) return false;
      if (tierFilter && r.convictionTier !== tierFilter) return false;
      if (
        themeFilter &&
        !r.primaryTheme.toLowerCase().includes(themeFilter) &&
        !r.sector.toLowerCase().includes(themeFilter)
      ) {
        return false;
      }
      if (minRs > 0 && r.rsRating < minRs) return false;
      if (minConviction > 0 && r.convictionScore < minConviction) return false;
      if (institutionalCleanOnly && !r.isInstitutionalClean) return false;
      if (fnoOnly && !r.isFno) return false;
      if (guruTemplate) {
        const s = stockByTicker.get(r.ticker);
        const a = analyses.get(r.ticker);
        if (!s || !a || !matchesGuruTemplate(s, a, guruTemplate as GuruTemplateId)) return false;
      }
      return true;
    });

    const top = filtered.slice(0, limit);
    if (top.length > 0) {
      acc.watchlistPush = {
        name: guruTemplate
          ? `Copilot · ${guruTemplate.toUpperCase()}`
          : tierFilter === 'TIER_1_CONVICTION'
          ? 'Copilot · Tier-1 Conviction'
          : 'Copilot · Stage 2 Conviction',
        tickers: top.map((r) => r.ticker),
      };
    }

    return {
      totalEvaluated: summary.totalEvaluated,
      matchedCount: filtered.length,
      summary: {
        tier1Count: summary.tier1Count,
        actionableCount: summary.actionableCount,
        watchlistCoilCount: summary.watchlistCoilCount,
        avgConvictionTop20: summary.avgConvictionTop20,
        leadingThemeAlignedCount: summary.leadingThemeAlignedCount,
        fnoAlignedCount: summary.fnoAlignedCount,
      },
      matches: top.map((r) => ({
        ticker: r.ticker,
        name: r.name,
        sector: r.sector,
        theme: r.primaryTheme,
        themeRegime: r.themeRegime,
        cmp: r.cmp,
        change1dPct: r.change1dPct,
        stageShort: r.stageShort,
        stage: r.stage,
        maturity: r.stage2Maturity,
        rsRating: r.rsRating,
        rsBlueDot: r.rsBlueDot,
        breakoutStatus: r.breakoutStatus,
        vcpTightnessScore: r.vcpTightnessScore,
        isInstitutionalClean: r.isInstitutionalClean,
        vgmGrade: r.vgmGrade,
        fnoSignal: r.fnoSignal,
        convictionScore: r.convictionScore,
        convictionTier: r.convictionTier,
        subScores: {
          stageTrendPts: r.stageTrendPts,
          rsBreakoutPts: r.rsBreakoutPts,
          instVgmPts: r.instVgmPts,
          themeFnoPts: r.themeFnoPts,
        },
        executionPlan: {
          entryTrigger: r.entryTrigger,
          stopLoss: r.stopLoss,
          target2R: r.target2R,
          riskPctFromEntry: r.riskPctFromEntry,
          suggestedQty: r.suggestedQty,
          capitalRequiredInr: r.capitalRequiredInr,
        },
        signalTags: r.signalTags,
      })),
    };
  }

  if (name === 'get_market_readiness_and_themes') {
    acc.touchedSectors = true;
    acc.touchedMarketPulse = true;
    const vixRow = (dataset.tape ?? []).find(
      (t) => t.id.toLowerCase().includes('vix') || t.symbol.toUpperCase().includes('VIX')
    );
    const indiaVix = typeof vixRow?.lastValue === 'number' ? vixRow.lastValue : null;

    const sectorRankings = computeSectorRankings(stocks);
    const sectorQuadMap = new Map(sectorRankings.map((s) => [s.sector, s.quadrant]));
    const analyses = computeUniverseStageAnalyses(stocks, {
      sectorQuadrantBySector: sectorQuadMap,
      stockMfOwnership: dataset.stockMfOwnership,
      disclosures: dataset.reg30Disclosures,
    });
    const structure = computeMarketStageStructure(analyses);
    const valuation = computeNiftyValuationSnapshot(stocks, dataset.tape ?? [], dataset.fiiDiiFlows ?? []);
    const readiness = computeMarketReadinessChecklist({
      stocks,
      tape: dataset.tape ?? [],
      fiiDiiFlows: dataset.fiiDiiFlows ?? [],
      indiaVix,
      disclosures: dataset.reg30Disclosures,
      ownershipMap: dataset.stockMfOwnership,
    });
    const { themes, summary: themeSummary } = computeThematicStageBreadth(stocks, analyses);
    const limit = Math.max(1, Math.min(12, Number(args.topThemesLimit) || 12));

    return {
      readiness: {
        readinessScore: readiness.readinessScore,
        postureLabel: readiness.postureLabel,
        exposureCapPct: readiness.exposureCapPct,
        suggestedRiskPerTradePct: readiness.suggestedRiskPerTradePct,
        actionDirective: readiness.actionDirective,
        focusThemes: readiness.focusThemes,
        checks: readiness.checks,
      },
      marketStageStructure: {
        total: structure.total,
        stage1Count: structure.stage1Count,
        stage1bCount: structure.stage1bCount,
        stage2Count: structure.stage2Count,
        stage2Pct: structure.stage2Pct,
        stage3Count: structure.stage3Count,
        stage4Count: structure.stage4Count,
        stage4Pct: structure.stage4Pct,
        es2Count: structure.es2Count,
        confirmedBreakoutCount: structure.confirmedBreakoutCount,
        pendingBreakoutCount: structure.pendingBreakoutCount,
        institutionalCleanStage2Count: structure.institutionalCleanStage2Count,
        exposurePosture: structure.exposurePosture,
      },
      niftyValuation: {
        liveNiftyPe: valuation.liveNiftyPe,
        median25yPe: valuation.median25yPe,
        beerRatio: valuation.beerRatio,
        zone: valuation.zone,
      },
      themeSummary,
      themes: themes.slice(0, limit).map((t) => ({
        id: t.id,
        name: t.name,
        shortName: t.shortName,
        regimeTag: t.regimeTag,
        stockCount: t.stockCount,
        stage2Count: t.stage2Count,
        stage2BreadthPct: t.stage2BreadthPct,
        avgRsRating: t.avgRsRating,
        avg1mPct: t.avg1mPct,
        breakoutCount: t.breakoutCount,
        topLeaders: t.leaders.slice(0, 3).map((l) => ({
          ticker: l.ticker,
          cmp: l.cmp,
          rsRating: l.rsRating,
          stageShort: l.stageShort,
        })),
      })),
    };
  }

  if (name === 'scan_fno_and_intraday_scorecard') {
    acc.touchedOptions = true;
    acc.touchedScreener = true;
    const sectorRankings = computeSectorRankings(stocks);
    const sectorQuadMap = new Map(sectorRankings.map((s) => [s.sector, s.quadrant]));
    const analyses = computeUniverseStageAnalyses(stocks, {
      sectorQuadrantBySector: sectorQuadMap,
      stockMfOwnership: dataset.stockMfOwnership,
      disclosures: dataset.reg30Disclosures,
    });
    const fno = computeFnoScannerUniverse(stocks, analyses, dataset.tape ?? []);
    const scorecard = computeIntradayScorecard(stocks, analyses);

    const buildupFilter = String(args.buildupFilter ?? '').trim().toUpperCase();
    const strategyFilter = String(args.strategyFilter ?? '').trim().toUpperCase();
    const limit = Math.max(1, Math.min(15, Number(args.limit) || 8));

    const fnoRows = buildupFilter
      ? fno.rows.filter((r) => r.buildup === buildupFilter)
      : fno.rows;
    const sigRows = strategyFilter
      ? scorecard.signals.filter((s) => s.strategy === strategyFilter)
      : scorecard.signals;

    return {
      fnoSummary: fno.summary,
      topFnoSetups: fnoRows.slice(0, limit).map((r) => ({
        ticker: r.ticker,
        sector: r.sector,
        cmp: r.cmp,
        change1dPct: r.change1dPct,
        buildup: r.buildup,
        oiChangePct: r.oiChangePct,
        pcrOi: r.pcrOi,
        maxPainStrike: r.maxPainStrike,
        ivRank: r.ivRank,
        deliveryPct: r.deliveryPct,
        stageShortBadge: r.stageShortBadge,
        rsRating: r.rsRating,
        confluenceTag: r.confluenceTag,
        convictionScore: r.convictionScore,
      })),
      intradayScorecardSummary: scorecard.summary,
      topIntradaySignals: sigRows.slice(0, limit).map((s) => ({
        ticker: s.ticker,
        sector: s.sector,
        cmp: s.cmp,
        direction: s.direction,
        strategy: s.strategyLabel,
        status: s.statusLabel,
        entryPrice: s.entryPrice,
        stopLoss: s.stopLoss,
        target1: s.target1,
        currentReturnPct: s.currentReturnPct,
        liveRMultiple: s.liveRMultiple,
        rvol: s.rvol,
        confluenceScore: s.confluenceScore,
        stageShortBadge: s.stageShortBadge,
      })),
    };
  }

  if (name === 'get_edge_desk_and_journal') {
    const mode = String(args.mode ?? 'both').toLowerCase();
    const tf = typeof args.timeframe === 'string' && args.timeframe.trim() ? args.timeframe.trim() : '15m';
    const limit = Math.max(3, Math.min(15, Number(args.limit) || 8));
    const gradeFilterRaw = String(args.gradeFilter ?? 'ALL').toUpperCase();
    const gradeFilter: 'ALL' | 'APP' | 'AP_PLUS' =
      gradeFilterRaw === 'APP' || gradeFilterRaw === 'AP_PLUS' ? gradeFilterRaw : 'ALL';

    let apexSnap: ReturnType<typeof getApexDeskSnapshot> | null = null;
    let journalAll: ReturnType<typeof getEdgeDeskQuantJournal> | null = null;
    let journalFiltered: ReturnType<typeof getEdgeDeskQuantJournal> | null = null;
    try {
      if (mode === 'both' || mode === 'apex') {
        apexSnap = getApexDeskSnapshot({ timeframe: tf, status: 'ALL', limit });
      }
      if (mode === 'both' || mode === 'journal') {
        journalAll = getEdgeDeskQuantJournal({ gradeFilter: 'ALL' });
        journalFiltered =
          gradeFilter === 'ALL'
            ? getEdgeDeskQuantJournal({ gradeFilter: 'APP' })
            : getEdgeDeskQuantJournal({ gradeFilter });
      }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Edge Desk unavailable.' };
    }

    const awaitingTrades = listHmLifecycleTrades({ timeframe: tf === 'ALL' ? undefined : tf, limit: 5000 }).filter(
      (t) => t.isFno && t.optionPriceStatus !== 'LIVE'
    ).length;

    const topSetups = (apexSnap?.setups ?? []).slice(0, limit).map((s) => ({
      ticker: s.ticker,
      side: s.side,
      status: s.status,
      entryDateIst: s.entryDateIst,
      entryTimeIst: s.entryTimeIst,
      stars: s.stars,
      apexGrade: s.apexGrade,
      apexScore: s.apexScore,
      sizingMultiplier: s.sizingMultiplier,
      intelScore: s.intelScore,
      optionCurrentGainPct: s.optionCurrentGainPct,
      peakOptionGainPct: s.peakOptionGainPct,
      optionPriceStatus: s.optionPriceStatus,
      optionQuoteReason: s.optionQuoteReason ?? null,
    }));

    acc.traces.push({
      name,
      label: mode === 'journal' ? 'Edge Desk Quant Journal' : 'Edge Desk Apex A++ & Journal',
      summary: journalAll
        ? `${apexSnap?.summary.apexPpCount ?? 0} A++ · WR ${journalAll.summary.winRatePct.toFixed(1)}% · PF ${journalAll.summary.profitFactor.toFixed(2)}`
        : `${apexSnap?.summary.totalSetups ?? 0} setups · ${apexSnap?.summary.apexPpCount ?? 0} Apex A++`,
    });

    return {
      ok: true,
      timeframe: tf,
      awaitingQuoteCount: awaitingTrades,
      apexSummary: apexSnap?.summary ?? null,
      topSetups,
      journalAllSummary: journalAll?.summary ?? null,
      journalApexAppSummary: journalFiltered?.summary ?? null,
    };
  }

  if (name === 'get_theta_iv_and_vrp') {
    acc.touchedOptions = true;
    const tickerFilter = typeof args.ticker === 'string' ? args.ticker.trim().toUpperCase() : '';
    const regimeRaw = String(args.regime ?? 'ALL').toUpperCase();
    const regime =
      regimeRaw === 'VERY_RICH' || regimeRaw === 'RICH' || regimeRaw === 'FAIR' || regimeRaw === 'CHEAP'
        ? regimeRaw
        : 'ALL';
    const limit = Math.max(3, Math.min(15, Number(args.limit) || 8));

    const scan = scanIvAndVrp({
      regime,
      search: tickerFilter || undefined,
      minObs: tickerFilter ? 1 : 3,
    });
    const curve = getVrpAlphaCurve();
    const brokerIv = getBrokerIvStatus();
    const rows = scan.rows.slice(0, limit).map((r) => ({
      ticker: r.ticker,
      optType: r.latestOptType,
      strike: r.latestStrike,
      dte: r.latestDte,
      currentIvPct: roundNum(r.currentIvPct, 1),
      brokerIvPct: roundNum(r.brokerIvPct ?? null, 1),
      ivpPct: roundNum(r.ivpPct, 0),
      hv20Pct: roundNum(r.hv20Pct, 1),
      vrpPct: roundNum(r.vrpPct, 1),
      vrpRegime: r.vrpRegime,
      sellerWinRatePct: roundNum(r.sellerWinRatePct, 1),
      verdict: r.verdict,
    }));

    acc.traces.push({
      name,
      label: tickerFilter ? `Theta IV/VRP · ${tickerFilter}` : 'Theta Desk v2 IV & VRP Scanner',
      summary: `${scan.summary.sellCandidates} sell candidates · ${brokerIv.totalRows} broker IV snapshots`,
    });

    return {
      ok: true,
      summary: scan.summary,
      totalSymbols: scan.totalSymbols,
      brokerIvCoverage: {
        totalRows: brokerIv.totalRows,
        distinctTickers: brokerIv.uniqueTickers,
        tokenReady: brokerIv.tokenReady,
        latestDateIst: brokerIv.latestDateIst,
      },
      vrpCurveBuckets: curve.buckets?.slice(0, 6) ?? [],
      rows,
    };
  }

  if (name === 'get_autopilot_and_warehouse_status') {
    const orch = getOrchestratorStatus();
    const ready = getOrchestratorReadiness();
    const ws = wsCandleRecorder.getStatus();
    const all15 = listHmLifecycleTrades({ timeframe: '15m', limit: 5000 });
    const live15 = all15.filter((t) => t.optionPriceStatus === 'LIVE').length;
    const awaiting15 = all15.filter((t) => t.isFno && t.optionPriceStatus === 'AWAITING_QUOTE').length;
    const optCacheCount = (() => {
      try {
        const db = getAltronOptionStatsDb() as unknown as {
          db?: { prepare: (s: string) => { get: () => { cnt?: number } } };
        };
        return Number(db.db?.prepare("SELECT COUNT(*) as cnt FROM option_contract_bars_cache WHERE status = 'OK'").get()?.cnt ?? 0);
      } catch {
        return 0;
      }
    })();

    acc.traces.push({
      name,
      label: 'Auto-Pilot & WS Warehouse',
      summary: `${orch.config.mode} · ${orch.openPositionsCount} open · ${ws.barsFlushed} eq / ${ws.optionBarsFlushed} opt bars`,
    });

    return {
      ok: true,
      autopilot: {
        mode: orch.config.mode,
        activePreset: orch.config.activePreset,
        killSwitchActive: orch.killSwitchActive,
        openPositionsCount: orch.openPositionsCount,
        dailyRealizedPnlPct: roundNum(orch.dailyRealizedPnlPct, 2),
        ticksExecuted: orch.ticksExecuted,
        trackRecord: orch.trackRecord,
        readiness: ready,
      },
      warehouse: {
        wsEnabled: ws.enabled,
        marketOpenNow: ws.marketOpenNow,
        stallWarning: ws.stallWarning,
        activeSymbols: ws.activeSymbols,
        registeredOptionContracts: ws.registeredOptionContracts,
        barsFlushed: ws.barsFlushed,
        optionBarsFlushed: ws.optionBarsFlushed,
        cachedOptionContractsOk: optCacheCount,
        lifecycle15mLiveCount: live15,
        lifecycle15mAwaitingCount: awaiting15,
      },
    };
  }

  return null;
}

// =============================================================================
// ZERO-QUOTA DETERMINISTIC FAST PATH (<100ms, 0 Gemini API calls)
// =============================================================================

function parseInrAmount(raw: string): number {
  const clean = raw.replace(/[₹,\s]/g, '').toLowerCase();
  const m = clean.match(/^(\d+(?:\.\d+)?)(cr|crore|l|lac|lakh|k)?$/);
  if (!m) return 500_000;
  const num = Number(m[1]);
  const unit = m[2] ?? '';
  if (unit === 'cr' || unit === 'crore') return num * 10_000_000;
  if (unit === 'l' || unit === 'lac' || unit === 'lakh') return num * 100_000;
  if (unit === 'k') return num * 1_000;
  return num;
}

const SECTION_ALIAS_MAP: Record<string, { id: string; label: string }> = {
  briefing: { id: 'briefing', label: 'Morning Briefing' },
  morning: { id: 'briefing', label: 'Morning Briefing' },
  charts: { id: 'charts', label: 'Charts Terminal' },
  chart: { id: 'charts', label: 'Charts Terminal' },
  screener: { id: 'screener', label: 'Nifty 500 Screener' },
  sectors: { id: 'sectors', label: 'Sector Heatmap & RRG' },
  sector: { id: 'sectors', label: 'Sector Heatmap & RRG' },
  heatmap: { id: 'sectors', label: 'Sector Heatmap & RRG' },
  rrg: { id: 'sectors', label: 'Sector Heatmap & RRG' },
  compare: { id: 'compare', label: 'Peer Compare' },
  studio: { id: 'studio', label: 'Research Studio' },
  'mutual funds': { id: 'mutual-funds', label: 'Mutual Funds' },
  'mutual-funds': { id: 'mutual-funds', label: 'Mutual Funds' },
  mf: { id: 'mutual-funds', label: 'Mutual Funds' },
  flows: { id: 'flows', label: 'Flows & Deals' },
  calendars: { id: 'calendars', label: 'Calendars' },
  calendar: { id: 'calendars', label: 'Calendars' },
  news: { id: 'news-ai', label: 'News Impact' },
  commodities: { id: 'commodities', label: 'Commodities' },
  portfolio: { id: 'portfolio', label: 'Portfolio Quant' },
  filings: { id: 'doc-vault', label: 'Document Vault' },
  'doc-vault': { id: 'doc-vault', label: 'Document Vault' },
  reg30: { id: 'reg30-disclosures', label: 'Reg-30 Disclosures' },
  options: { id: 'options-opstra', label: 'Options & Strategy Lab' },
};

export async function tryDeterministicFastPath(params: {
  prompt: string;
  context: CopilotContext;
  dataset: MarketDataset;
  findStockByQuery: (stocks: StockRecord[], q: string) => StockRecord | null;
  brokerMeta?: CopilotBrokerMeta;
  deps?: DeskCopilotDependencies;
  executeTool?: (
    name: string,
    args: Record<string, unknown>,
    acc: ToolExecutionAccumulator
  ) => Promise<Record<string, unknown>>;
  startedAt: number;
}): Promise<CopilotResponse | null> {
  const { prompt, context, dataset, findStockByQuery, brokerMeta, deps, executeTool, startedAt } = params;
  const trimmed = prompt.trim();
  const lower = trimmed.toLowerCase();
  const stocks = dataset.stocks ?? [];

  // 1. Direct UI / Voice Navigation: "open RELIANCE chart", "open TCS with altron", "switch to screener"
  const openAltronMatch = trimmed.match(
    /^(?:open|show|load|launch)\s+([a-z0-9&.\-\s]{2,24}?)\s+(?:on\s+)?(?:15m\s+)?(?:with\s+)?altron(?:\s+chart)?$/i
  );
  if (openAltronMatch) {
    const stock = findStockByQuery(stocks, openAltronMatch[1]);
    if (stock) {
      const action: CopilotAction = {
        type: 'OPEN_CHART_ALTRON',
        label: `Altron 15m · ${stock.ticker}`,
        ticker: stock.ticker,
      };
      return {
        reply: `Opening **${stock.ticker}** (${stock.name}) on the **15m Altron Overlay** chart now. CMP: **₹${roundNum(stock.cmp, 2)}** (${(stock.change1dPct ?? 0) >= 0 ? '+' : ''}${roundNum(stock.change1dPct, 2)}%).`,
        actions: [action, { type: 'INSPECT_STOCK', label: `Inspect ${stock.ticker}`, ticker: stock.ticker }],
        immediateAction: action,
        followUps: [
          `Check ${stock.ticker} Altron 15m ORB, Sniper Line & 5-Star alignment`,
          `Size ${stock.ticker} for ₹5L at 1% risk`,
          `Check ${stock.ticker} DCF fair value & forensics`,
        ],
        toolsUsed: [{ name: 'execute_workspace_command', label: `Fast Command · Altron ${stock.ticker}`, summary: '0 API quota' }],
        detectedTickers: [stock.ticker],
        modelUsed: 'desk-fast-path',
        depth: 'quick',
        fastPath: true,
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  const openChartMatch = trimmed.match(/^(?:open|show|load)\s+([a-z0-9&.\-\s]{2,24}?)\s+chart$/i);
  if (openChartMatch) {
    const stock = findStockByQuery(stocks, openChartMatch[1]);
    if (stock) {
      const action: CopilotAction = {
        type: 'OPEN_CHART',
        label: `Chart · ${stock.ticker}`,
        ticker: stock.ticker,
      };
      return {
        reply: `Opening **${stock.ticker}** (${stock.name}) live chart. CMP: **₹${roundNum(stock.cmp, 2)}** (${(stock.change1dPct ?? 0) >= 0 ? '+' : ''}${roundNum(stock.change1dPct, 2)}%) · VGM **${stock.vgmGrade}** (${roundNum(stock.vgmScore, 0)}).`,
        actions: [
          action,
          { type: 'OPEN_CHART_ALTRON', label: `Altron 15m · ${stock.ticker}`, ticker: stock.ticker },
        ],
        immediateAction: action,
        followUps: [
          `Check ${stock.ticker} Altron 15m ORB & Sniper Line`,
          `Size ${stock.ticker} for ₹5L at 1% risk`,
          `Compare ${stock.ticker} with top sector peers`,
        ],
        toolsUsed: [{ name: 'execute_workspace_command', label: `Fast Command · Chart ${stock.ticker}`, summary: '0 API quota' }],
        detectedTickers: [stock.ticker],
        modelUsed: 'desk-fast-path',
        depth: 'quick',
        fastPath: true,
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  const navMatch = trimmed.match(/^(?:go to|switch to|open|navigate to)\s+([a-z0-9\s-]{2,24})$/i);
  if (navMatch) {
    const key = navMatch[1].trim().toLowerCase();
    const target = SECTION_ALIAS_MAP[key];
    if (target) {
      const action: CopilotAction = {
        type: 'NAVIGATE_SECTION',
        label: `Open ${target.label}`,
        section: target.id,
      };
      return {
        reply: `Switched your workspace to **${target.label}**.`,
        actions: [action],
        immediateAction: action,
        followUps: [
          'Morning desk brief',
          'Scan top F&O movers for live Altron 4-star / 5-star ORB setups',
          'Run the GFS Bearish DWM swing scanner on F&O stocks',
        ],
        toolsUsed: [{ name: 'execute_workspace_command', label: `Navigate · ${target.label}`, summary: '0 API quota' }],
        detectedTickers: [],
        modelUsed: 'desk-fast-path',
        depth: 'quick',
        fastPath: true,
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  // 2. Direct Add to Watchlist: "add TCS and INFY to watchlist"
  const addWlMatch = trimmed.match(/^add\s+(.+?)\s+to\s+(?:my\s+)?watchlist$/i);
  if (addWlMatch) {
    const tokens = addWlMatch[1].split(/[,&\s]+|\band\b/i).map((t) => t.trim()).filter((t) => t.length >= 2);
    const resolved = Array.from(
      new Set(
        tokens
          .map((t) => findStockByQuery(stocks, t)?.ticker)
          .filter((t): t is string => Boolean(t))
      )
    );
    if (resolved.length > 0) {
      const action: CopilotAction = {
        type: 'ADD_TO_WATCHLIST',
        label: `Add ${resolved.join(', ')} to Watchlist`,
        tickers: resolved,
      };
      return {
        reply: `Added **${resolved.join(', ')}** to your active ${BRAND.name} watchlist.`,
        actions: [
          action,
          {
            type: 'PUSH_WATCHLIST_TO_CHARTS',
            label: `Open ${resolved.length} in Charts`,
            name: 'Copilot Watchlist',
            tickers: resolved,
          },
        ],
        immediateAction: action,
        followUps: [
          `Scan ${resolved.join(', ')} on Altron 15m ORB`,
          `Compare ${resolved.slice(0, 3).join(', ')} side by side`,
          'Morning desk brief',
        ],
        toolsUsed: [{ name: 'execute_workspace_command', label: 'Watchlist Updated', summary: `${resolved.length} tickers · 0 quota` }],
        detectedTickers: resolved,
        modelUsed: 'desk-fast-path',
        depth: 'quick',
        fastPath: true,
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  // 3. Quick single-stock quote lookup: "cmp of SBIN", "price of RELIANCE", "quote TCS"
  const quoteMatch = trimmed.match(
    /^(?:cmp|price|quote|ltp|check quote)\s+(?:of\s+|for\s+)?([a-z0-9&.\-\s]{2,26})$/i
  );
  if (quoteMatch) {
    const stock = findStockByQuery(stocks, quoteMatch[1]);
    if (stock) {
      const card: CopilotCard = {
        type: 'stock_snapshot',
        ticker: stock.ticker,
        companyName: stock.name,
        sector: stock.sector ?? stock.macroSector ?? 'Equities',
        cmp: roundNum(stock.cmp, 2) ?? stock.cmp,
        change1dPct: roundNum(stock.change1dPct, 2) ?? 0,
        vgmGrade: stock.vgmGrade,
        vgmScore: roundNum(stock.vgmScore, 1) ?? 0,
        rsi14: roundNum(stock.swingRsi14, 1),
        pe: roundNum(stock.trailingPe ?? stock.fwdPe, 1),
        roePct: roundNum(stock.roePct, 1),
        above200Dma: stock.above200Dma ?? null,
        alignment: stock.vgmBreakdown?.momentumHorizons?.alignmentTag ?? null,
      };
      return {
        reply: `**${stock.ticker}** (${stock.name}) live desk snapshot — **₹${card.cmp}** (${card.change1dPct >= 0 ? '+' : ''}${card.change1dPct}%), VGM **${card.vgmGrade}** (${card.vgmScore}), Daily RSI(14) **${card.rsi14 ?? 'N/A'}**, ${card.above200Dma ? 'above' : 'below'} 200-DMA.`,
        cards: [card],
        actions: [
          { type: 'OPEN_CHART_ALTRON', label: `Altron 15m · ${stock.ticker}`, ticker: stock.ticker },
          { type: 'INSPECT_STOCK', label: `Inspect ${stock.ticker}`, ticker: stock.ticker },
          { type: 'ADD_TO_WATCHLIST', label: `+ Watchlist ${stock.ticker}`, tickers: [stock.ticker] },
        ],
        followUps: [
          `Check ${stock.ticker} Altron 15m ORB, Sniper Line & 5-Star alignment`,
          `Check ${stock.ticker} DCF fair value & forensics`,
          `Size ${stock.ticker} for ₹5L at 1% risk`,
        ],
        toolsUsed: [{ name: 'get_stock_profile', label: `Instant Quote · ${stock.ticker}`, summary: `CMP ₹${card.cmp} · 0 quota` }],
        detectedTickers: [stock.ticker],
        modelUsed: 'desk-fast-path',
        depth: 'quick',
        fastPath: true,
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  // 4. Instant Position Sizing: "/size RELIANCE 500000 1" or "size RELIANCE for 5L at 1% risk"
  const sizeMatch = trimmed.match(
    /^(?:\/size|size|position\s+size)\s+([a-z0-9&.-]+)(?:\s+(?:long|short))?(?:\s+(?:for|with|capital))?\s*([₹\d.,]+(?:cr|crore|l|lac|lakh|k)?)?(?:\s+(?:at|risk))?\s*(\d+(?:\.\d+)?)?%?(?:\s+risk)?/i
  );
  if (sizeMatch && sizeMatch[1]) {
    const stock = findStockByQuery(stocks, sizeMatch[1]);
    if (stock) {
      const capitalInr = sizeMatch[2] ? parseInrAmount(sizeMatch[2]) : 500_000;
      const riskPct = sizeMatch[3] ? Number(sizeMatch[3]) : 1;
      const side = /\bshort\b/i.test(trimmed) ? 'SHORT' : /\blong\b/i.test(trimmed) ? 'LONG' : undefined;
      const acc: ToolExecutionAccumulator = {
        traces: [],
        inspectedTickers: [],
        altronTickers: [],
        comparedTickers: [],
        cards: [],
        touchedSectors: false,
        touchedFlows: false,
        touchedPortfolio: false,
        touchedScreener: false,
        touchedMarketPulse: false,
        touchedMfNews: false,
      };
      const res = await executeExtensionCopilotTool(
        'calculate_position_size',
        { ticker: stock.ticker, capitalInr, riskPct, side },
        dataset,
        context,
        acc,
        findStockByQuery,
        brokerMeta,
        deps
      );
      if (res && res.found) {
        return {
          reply: `**Position Sizing Ticket · ${stock.ticker} (${res.side})**\nBased on **${res.source}** with ₹${Number(res.capitalInr).toLocaleString('en-IN')} capital and **${res.riskPct}% risk** (₹${Number(res.rupeeRisk).toLocaleString('en-IN')} max loss): buy/sell **${res.quantity} shares** at **₹${res.entry}** with Stop-Loss at **₹${res.stopLoss}**.`,
          cards: acc.cards,
          actions: [
            { type: 'OPEN_CHART_ALTRON', label: `Altron 15m · ${stock.ticker}`, ticker: stock.ticker },
            { type: 'ADD_TO_WATCHLIST', label: `+ Watchlist ${stock.ticker}`, tickers: [stock.ticker] },
          ],
          followUps: [
            `Check ${stock.ticker} Altron 15m ORB, Sniper Line & 5-Star alignment`,
            `Check ${stock.ticker} DCF fair value & forensics`,
            'Morning desk brief',
          ],
          toolsUsed: acc.traces,
          detectedTickers: [stock.ticker],
          modelUsed: 'desk-fast-path',
          depth: 'quick',
          fastPath: true,
          latencyMs: Date.now() - startedAt,
        };
      }
    }
  }

  // 5. Morning Desk Brief & 09:30 ORB Ready Check (Zero-Quota Macro!)
  if (
    lower === '/morning' ||
    lower === 'morning brief' ||
    lower === 'morning desk brief' ||
    lower.includes('09:30 orb ready check') ||
    lower === 'orb ready check'
  ) {
    const tape = dataset.tape ?? [];
    const nifty = tape.find((t) => /nifty\s*50/i.test(t.label) || t.id === 'nifty50');
    const vix = tape.find((t) => /vix/i.test(t.label) || /vix/i.test(t.symbol));
    const advancers = stocks.filter((s) => (s.change1dPct ?? 0) > 0).length;
    const decliners = stocks.filter((s) => (s.change1dPct ?? 0) < 0).length;
    const above200Pct = stocks.length > 0 ? Math.round((stocks.filter((s) => s.above200Dma).length / stocks.length) * 100) : 0;
    const latestFlow = (dataset.fiiDiiFlows ?? [])[dataset.fiiDiiFlows.length - 1] ?? null;

    let topSector: { name: string; chg: number } | null = null;
    let lagSector: { name: string; chg: number } | null = null;
    try {
      const secSnap = await getSectoralIndicesIntradaySnapshot({});
      const sorted = [...secSnap.indices]
        .filter((i) => typeof i.prevCloseReturnPct === 'number')
        .sort((a, b) => (b.prevCloseReturnPct ?? 0) - (a.prevCloseReturnPct ?? 0));
      if (sorted[0]) {
        topSector = { name: sorted[0].name, chg: roundNum(sorted[0].prevCloseReturnPct, 2) ?? 0 };
      }
      if (sorted[sorted.length - 1]) {
        lagSector = {
          name: sorted[sorted.length - 1].name,
          chg: roundNum(sorted[sorted.length - 1].prevCloseReturnPct, 2) ?? 0,
        };
      }
    } catch {
      const rankings = computeSectorRankings(stocks);
      if (rankings[0]) {
        topSector = { name: rankings[0].sector, chg: roundNum(rankings[0].change1dPct, 2) ?? 0 };
      }
      if (rankings[rankings.length - 1]) {
        lagSector = {
          name: rankings[rankings.length - 1].sector,
          chg: roundNum(rankings[rankings.length - 1].change1dPct, 2) ?? 0,
        };
      }
    }

    const fnoLeaders = stocks
      .filter((s) => isNiftyFnoTicker(s.ticker) && s.above200Dma && s.vgmGrade === 'A')
      .sort((a, b) => Math.abs(b.change1dPct ?? 0) - Math.abs(a.change1dPct ?? 0))
      .slice(0, 6);

    const critAlerts = (dataset.alerts ?? []).filter((a) => a.severity === 'CRITICAL');
    const upcomingEvents = (dataset.calendars ?? []).slice(0, 4);

    const briefCard: CopilotCard = {
      type: 'morning_brief',
      asOfIst: dataset.syncedAtIst || dataset.asOfDate,
      niftyValue: roundNum(nifty?.lastValue, 1),
      niftyChgPct: roundNum(nifty?.change1dPct, 2),
      vixValue: roundNum(vix?.lastValue, 2),
      advancers,
      decliners,
      above200DmaPct: above200Pct,
      fiiNetCr: roundNum(latestFlow?.fiiNetCr, 0),
      diiNetCr: roundNum(latestFlow?.diiNetCr, 0),
      topSector: topSector?.name ?? null,
      topSectorChgPct: topSector?.chg ?? null,
      laggingSector: lagSector?.name ?? null,
      laggingSectorChgPct: lagSector?.chg ?? null,
      criticalAlertsCount: critAlerts.length,
    };

    const isOrbCheck = lower.includes('orb');
    const candidateLines = fnoLeaders
      .map(
        (s) =>
          `| **${s.ticker}** | ₹${roundNum(s.cmp, 1)} | ${(s.change1dPct ?? 0) >= 0 ? '+' : ''}${roundNum(s.change1dPct, 2)}% | ${s.vgmGrade} (${roundNum(s.vgmScore, 0)}) | ${roundNum(s.swingRsi14, 1) ?? 'N/A'} |`
      )
      .join('\n');

    const eventLines = upcomingEvents
      .map((e) => `- **${e.date}** · ${e.category}: ${e.title}`)
      .join('\n');

    const reply = [
      `### ${isOrbCheck ? '09:30 IST Altron ORB Ready Check' : `${BRAND.name} Morning Desk Brief`} (${dataset.syncedAtIst || dataset.asOfDate})`,
      `- **Tape & Breadth**: Nifty 50 at **${briefCard.niftyValue ?? 'N/A'}** (${briefCard.niftyChgPct !== null ? `${briefCard.niftyChgPct >= 0 ? '+' : ''}${briefCard.niftyChgPct}%` : 'N/A'}) · India VIX **${briefCard.vixValue ?? 'N/A'}** · Breadth **${advancers}↑ / ${decliners}↓** (${above200Pct}% above 200-DMA).`,
      latestFlow
        ? `- **Institutional Flows**: FII Net **₹${briefCard.fiiNetCr} Cr** · DII Net **₹${briefCard.diiNetCr} Cr** (${latestFlow.date}).`
        : '',
      topSector
        ? `- **Sector Rotation**: Leader **${topSector.name}** (${topSector.chg >= 0 ? '+' : ''}${topSector.chg}%) · Laggard **${lagSector?.name ?? 'N/A'}** (${lagSector ? `${lagSector.chg >= 0 ? '+' : ''}${lagSector.chg}%` : 'N/A'}).`
        : '',
      fnoLeaders.length > 0
        ? `\n#### High-Conviction F&O ORB Candidates (Grade A · >200-DMA)\n| Ticker | CMP | 1D % | VGM | RSI(14) |\n| --- | --- | --- | --- | --- |\n${candidateLines}`
        : '',
      eventLines ? `\n#### Key Desk Calendar\n${eventLines}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const leaderTickers = fnoLeaders.map((s) => s.ticker);
    return {
      reply,
      cards: [briefCard],
      actions: [
        ...(leaderTickers.length >= 2
          ? [
              {
                type: 'PUSH_WATCHLIST_TO_CHARTS' as const,
                label: `Load ${leaderTickers.length} ORB Candidates`,
                name: 'Morning ORB Candidates',
                tickers: leaderTickers,
                strategyId: '__altron_5star_orb',
              },
            ]
          : []),
        { type: 'NAVIGATE_SECTION', label: 'Sector Heatmap & RRG', section: 'sectors' },
        { type: 'NAVIGATE_SECTION', label: 'Flows & Deals', section: 'flows' },
      ],
      followUps: [
        'Scan top F&O movers for live Altron 4-star / 5-star ORB setups',
        'Run the GFS Bearish DWM swing scanner on F&O stocks',
        'Audit my active portfolio for below-200DMA and forensic risks',
      ],
      toolsUsed: [
        { name: 'get_market_pulse', label: 'Morning Desk Aggregator', summary: `${advancers}↑/${decliners}↓ · 0 quota` },
      ],
      detectedTickers: leaderTickers,
      modelUsed: 'desk-fast-path',
      depth: 'quick',
      fastPath: true,
      latencyMs: Date.now() - startedAt,
    };
  }

  // 6. Instant GFS Bearish DWM Scanner (Zero-Quota Fast Path!)
  if (
    lower === '/gfs' ||
    lower === 'gfs bearish' ||
    lower === 'gfs bearish scan' ||
    lower === 'run gfs bearish dwm' ||
    lower === 'run gfs bearish'
  ) {
    if (deps?.hydrateDwmRsiIfNeeded) {
      try {
        await deps.hydrateDwmRsiIfNeeded(dataset);
      } catch {
        // proceed with cached RSI
      }
    }
    const playbook = STRATEGY_PLAYBOOKS.find((p) => p.id === '__smart_bear_gfs_dwm');
    if (playbook) {
      const ctxPb = buildPlaybookContext({
        stockMfOwnership: dataset.stockMfOwnership,
        deals: dataset.deals,
        disclosures: dataset.reg30Disclosures,
      });
      const matches = evaluateStrategyPlaybook(playbook, dataset.stocks, ctxPb, {
        fnoOnly: true,
        limit: 0,
      }).sort((a, b) => (a.swingRsi14 ?? 50) - (b.swingRsi14 ?? 50));

      const top = matches.slice(0, 12);
      const table = top
        .map(
          (s) =>
            `| **${s.ticker}** | ₹${roundNum(s.cmp, 1)} | ${roundNum(s.change1dPct, 2)}% | ${roundNum(s.swingRsi14, 1) ?? '—'} | ${roundNum(s.weeklyRsi14, 1) ?? '—'} | ${roundNum(s.monthlyRsi14, 1) ?? '—'} |`
        )
        .join('\n');

      const tickers = top.map((s) => s.ticker);
      return {
        reply:
          matches.length > 0
            ? `### GFS Bearish DWM Swing Scanner (NSE F&O)\nFound **${matches.length}** bearish multi-timeframe RSI matches (Monthly, Weekly & Daily RSI(14) aligned bearish):\n\n| Ticker | CMP | 1D % | Daily RSI | Weekly RSI | Monthly RSI |\n| --- | --- | --- | --- | --- | --- |\n${table}`
            : `### GFS Bearish DWM Swing Scanner (NSE F&O)\nCurrently **0 NSE F&O stocks** satisfy all three strict Daily/Weekly/Monthly RSI bearish conditions simultaneously.`,
        actions: [
          ...(tickers.length >= 2
            ? [
                {
                  type: 'PUSH_WATCHLIST_TO_CHARTS' as const,
                  label: `Send ${tickers.length} GFS Bearish to Charts`,
                  name: 'GFS Bearish DWM',
                  tickers,
                  strategyId: '__smart_bear_gfs_dwm',
                },
              ]
            : []),
          { type: 'OPEN_SCREENER', label: 'Open Screener' },
        ],
        followUps: [
          tickers[0] ? `Check ${tickers[0]} Altron 15m ORB & Sniper Line` : 'Scan top F&O movers for live Altron ORB setups',
          tickers[0] ? `Size ${tickers[0]} short for ₹5L at 1% risk` : 'Morning desk brief',
          'Which NSE sectors are weakest today?',
        ],
        toolsUsed: [
          {
            name: 'screen_stocks_or_playbook',
            label: 'Fast Playbook · GFS Bearish DWM',
            summary: `${matches.length} F&O matches · 0 quota`,
          },
        ],
        detectedTickers: tickers.slice(0, 8),
        modelUsed: 'desk-fast-path',
        depth: 'quick',
        fastPath: true,
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  // 7. Scan Active Watchlist Fast Path: "scan my watchlist" / "scan my current watchlist"
  if (
    /^scan\s+(?:my\s+)?(?:current\s+|active\s+)?watchlist$/i.test(trimmed) &&
    context.watchlistTickers &&
    context.watchlistTickers.length > 0
  ) {
    const wlTickers = context.watchlistTickers.slice(0, 12);
    const { items } = await scanWatchlistWithAltron({ tickers: wlTickers, brokerMeta });
    const rows = [...items]
      .sort((a, b) => b.stars - a.stars)
      .slice(0, 10)
      .map(
        (r) =>
          `| **${r.symbol}** | ₹${roundNum(r.cmp, 1) ?? '—'} | ${r.stars}★ ${r.side} | ${r.status} | ₹${roundNum(r.sl, 1) ?? '—'} |`
      )
      .join('\n');

    return {
      reply: `### Live Altron 15m Scan · ${context.watchlistName || 'Active Watchlist'} (${wlTickers.length} stocks)\n\n| Ticker | CMP | Stars | Signal | Stop-Loss |\n| --- | --- | --- | --- | --- |\n${rows}`,
      actions: [
        {
          type: 'PUSH_WATCHLIST_TO_CHARTS',
          label: `Open ${wlTickers.length} in Altron Charts`,
          name: context.watchlistName || 'Active Watchlist',
          tickers: wlTickers,
          strategyId: '__altron_5star_orb',
        },
      ],
      followUps: [
        wlTickers[0] ? `Size ${wlTickers[0]} for ₹5L at 1% risk` : 'Morning desk brief',
        'Run the GFS Bearish DWM swing scanner on F&O stocks',
        'Which NSE sectors are leading today?',
      ],
      toolsUsed: [
        {
          name: 'scan_altron_watchlist',
          label: `Altron Scan · ${context.watchlistName || 'Watchlist'}`,
          summary: `${items.length} scanned · 0 quota`,
        },
      ],
      detectedTickers: wlTickers.slice(0, 8),
      modelUsed: 'desk-fast-path',
      depth: 'quick',
      fastPath: true,
      latencyMs: Date.now() - startedAt,
    };
  }

  // 8. Instant Option Chain / PCR / Max Pain Fast Path: "/options NIFTY", "option chain BANKNIFTY", "pcr of RELIANCE"
  const optionsMatch = trimmed.match(
    /^(?:\/options|option\s*chain|options\s+chain|pcr|max\s*pain)\s+(?:of\s+|for\s+|on\s+)?([a-z0-9&\s.-]{2,24})$/i
  );
  if (optionsMatch || /^\/options$/i.test(trimmed)) {
    const rawSym = optionsMatch?.[1]?.trim() || context.activeTicker || 'NIFTY';
    const acc: ToolExecutionAccumulator = {
      traces: [],
      inspectedTickers: [],
      altronTickers: [],
      comparedTickers: [],
      cards: [],
      touchedSectors: false,
      touchedFlows: false,
      touchedPortfolio: false,
      touchedScreener: false,
      touchedMarketPulse: false,
      touchedMfNews: false,
      touchedOptions: false,
    };
    const res = await executeExtensionCopilotTool(
      'get_options_and_strategy_intel',
      { mode: 'option_chain', symbol: rawSym },
      dataset,
      context,
      acc,
      findStockByQuery,
      brokerMeta,
      deps
    );
    if (res && res.mode === 'option_chain') {
      const wallsCall = Array.isArray(res.topCallWalls)
        ? (res.topCallWalls as Array<{ strike: number; oi: number }>)
            .map((w) => `${w.strike} (${w.oi.toLocaleString('en-IN')})`)
            .join(', ')
        : '—';
      const wallsPut = Array.isArray(res.topPutWalls)
        ? (res.topPutWalls as Array<{ strike: number; oi: number }>)
            .map((w) => `${w.strike} (${w.oi.toLocaleString('en-IN')})`)
            .join(', ')
        : '—';
      const mv = res.expectedMove1Sigma as { lower: number; upper: number; movePct: number };
      const reply = [
        `### F&O Option Chain Readout · ${res.symbol} (${res.selectedExpiry}, ${res.dteDays} DTE)`,
        `- **Spot & Vol**: **₹${Number(res.spotPrice).toLocaleString('en-IN')}** · India VIX **${res.indiaVix}%** · ATM IV **${res.atmIvPct}%** (IV Rank **${res.ivRank}**) · HV20 **${res.hv20Pct}%**`,
        `- **Positioning**: PCR (OI) **${res.pcrOi}** · Max Pain **${res.maxPainStrike}** · ATM Straddle **₹${res.atmStraddleInr ?? 'N/A'}**`,
        `- **1σ Expected Range**: **${mv.lower.toLocaleString('en-IN')} – ${mv.upper.toLocaleString('en-IN')}** (±${mv.movePct}%)`,
        `- **Top Call Resistance Walls**: ${wallsCall}`,
        `- **Top Put Support Walls**: ${wallsPut}`,
        `- **Feed Source**: \`${res.sourceMode}\` (${res.sourceLabel})`,
      ].join('\n');

      const symStr = String(res.symbol);
      return {
        reply,
        cards: acc.cards,
        actions: [
          { type: 'NAVIGATE_SECTION', label: 'Open Options & Strategy Lab', section: 'options-opstra' },
          ...(findStockByQuery(stocks, symStr)
            ? [{ type: 'OPEN_CHART_ALTRON' as const, label: `Altron 15m · ${symStr}`, ticker: symStr }]
            : []),
        ],
        followUps: [
          `Evaluate Iron Condor or Short Strangle strategies on ${symStr}`,
          `Check ${symStr} technical regime and momentum`,
          'Morning desk brief',
        ],
        toolsUsed: acc.traces.map((t) => ({ ...t, summary: `${t.summary} · 0 quota` })),
        detectedTickers: acc.inspectedTickers,
        modelUsed: 'desk-fast-path',
        depth: 'quick',
        fastPath: true,
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  // 9. Instant Live Daily Technicals Fast Path: "/tech RELIANCE", "technicals of TCS"
  const techMatch = trimmed.match(
    /^(?:\/tech|technicals?|tech\s+scan)\s+(?:of\s+|for\s+|on\s+)?([a-z0-9&.\-\s]{2,24})$/i
  );
  if (techMatch || (/^\/tech$/i.test(trimmed) && context.activeTicker)) {
    const targetQuery = techMatch?.[1]?.trim() || context.activeTicker || '';
    const stock = findStockByQuery(stocks, targetQuery);
    if (stock) {
      const acc: ToolExecutionAccumulator = {
        traces: [],
        inspectedTickers: [],
        altronTickers: [],
        comparedTickers: [],
        cards: [],
        touchedSectors: false,
        touchedFlows: false,
        touchedPortfolio: false,
        touchedScreener: false,
        touchedMarketPulse: false,
        touchedMfNews: false,
      };
      const res = await executeExtensionCopilotTool(
        'get_technical_signals',
        { ticker: stock.ticker },
        dataset,
        context,
        acc,
        findStockByQuery,
        brokerMeta,
        deps
      );
      const signals = Array.isArray(res?.signals) ? (res.signals as Array<Record<string, unknown>>) : [];
      if (signals.length > 0) {
        const sig = signals[0];
        const pats = Array.isArray(sig.patterns) && sig.patterns.length > 0 ? (sig.patterns as string[]).join(', ') : 'None';
        const reply = [
          `### Live Daily Technicals · ${stock.ticker} (${sig.rating})`,
          `- **Trend & Stack**: Regime **${sig.trendRegime}** · EMA Stack **${sig.emaStack}** · Ichimoku **${sig.ichimokuState}** · MACD **${sig.macdState}**`,
          `- **Oscillators & Squeeze**: RSI(14) **${sig.rsi14 ?? 'N/A'}** · ADX(14) **${sig.adx14 ?? 'N/A'}** · BB Squeeze **${sig.bbSqueezePct ?? 'N/A'}%** · Vol Ratio **${sig.volRatio20d ?? 'N/A'}x**`,
          `- **Relative Alpha vs Nifty**: 1M **${sig.alpha1mVsNifty ?? 'N/A'}%** · 3M **${sig.alpha3mVsNifty ?? 'N/A'}%** · Patterns: **${pats}**`,
        ].join('\n');

        return {
          reply,
          actions: [
            { type: 'OPEN_CHART_ALTRON', label: `Altron 15m · ${stock.ticker}`, ticker: stock.ticker },
            { type: 'INSPECT_STOCK', label: `Inspect ${stock.ticker}`, ticker: stock.ticker },
          ],
          followUps: [
            `Check ${stock.ticker} Altron 15m ORB & Sniper Line`,
            `Run DCF fair value & forensics on ${stock.ticker}`,
            `Size ${stock.ticker} for ₹5L at 1% risk`,
          ],
          toolsUsed: acc.traces.map((t) => ({ ...t, summary: `${t.summary} · 0 quota` })),
          detectedTickers: [stock.ticker],
          modelUsed: 'desk-fast-path',
          depth: 'quick',
          fastPath: true,
          latencyMs: Date.now() - startedAt,
        };
      }
    }
  }

  // 10. Instant Portfolio Audit Fast Path: "/audit", "audit portfolio", "audit my portfolio"
  if (
    executeTool &&
    (/^(?:\/audit|audit\s+(?:my\s+)?portfolio)$/i.test(trimmed) ||
      lower === 'audit my active portfolio for below-200dma and forensic risks')
  ) {
    const acc: ToolExecutionAccumulator = {
      traces: [],
      inspectedTickers: [],
      altronTickers: [],
      comparedTickers: [],
      cards: [],
      touchedSectors: false,
      touchedFlows: false,
      touchedPortfolio: false,
      touchedScreener: false,
      touchedMarketPulse: false,
      touchedMfNews: false,
    };
    const diag = await executeTool('get_portfolio_diagnostics', {}, acc);
    if (diag && diag.hasHoldings) {
      const below = (diag.below200Dma as string[]) ?? [];
      const foren = (diag.forensicFlags as Array<{ ticker: string; beneishZone: string }>) ?? [];
      const topSec = (diag.sectorWeightsPct as Array<{ sector: string; weightPct: number }>)?.[0];
      const reply = [
        `### Active Portfolio Risk Audit · ${String(diag.portfolioName ?? 'Desk Portfolio')}`,
        `- **Scale & Risk**: **${diag.holdingsCount}** holdings · Value **₹${Number(diag.totalValueInr ?? 0).toLocaleString('en-IN')}** · Weighted Beta **${diag.weightedBeta ?? 'N/A'}** · Weighted VGM **${diag.weightedVgmScore ?? 'N/A'}**`,
        `- **Trend Breadth**: **${diag.above200DmaWeightPct ?? 'N/A'}%** of capital above 200-DMA${below.length > 0 ? ` · Below 200-DMA: **${below.join(', ')}**` : ' (0 holdings below 200-DMA)'}`,
        topSec ? `- **Top Sector Concentration**: **${topSec.sector}** at **${topSec.weightPct}%** weight` : '',
        foren.length > 0 ? `- **Forensic Alerts**: ${foren.map((f) => `${f.ticker} (${f.beneishZone})`).join(', ')}` : '- **Forensic Alerts**: None flagged',
      ]
        .filter(Boolean)
        .join('\n');

      return {
        reply,
        cards: acc.cards,
        actions: [{ type: 'NAVIGATE_SECTION', label: 'Portfolio Quant', section: 'portfolio' }],
        followUps: [
          below[0] ? `Check ${below[0]} DCF fair value & Altron ORB` : 'Morning desk brief',
          'Scan top F&O movers for live Altron 4-star / 5-star ORB setups',
          'Which NSE sectors are leading today?',
        ],
        toolsUsed: acc.traces.map((t) => ({ ...t, summary: `${t.summary} · 0 quota` })),
        detectedTickers: below.slice(0, 8),
        modelUsed: 'desk-fast-path',
        depth: 'quick',
        fastPath: true,
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  // 11. Instant Peer Comparison Fast Path: "/compare TCS INFY HCLTECH" or "compare RELIANCE vs ONGC"
  const compareMatch = trimmed.match(/^(?:\/compare|compare)\s+(.+)$/i);
  if (executeTool && compareMatch) {
    const rawTokens = compareMatch[1]
      .replace(/\b(vs|and|with|side\s+by\s+side)\b/gi, ',')
      .split(/[,\s]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2);
    const matchedTickers = Array.from(
      new Set(rawTokens.map((t) => findStockByQuery(stocks, t)?.ticker).filter((t): t is string => Boolean(t)))
    ).slice(0, 5);
    if (matchedTickers.length >= 2) {
      const acc: ToolExecutionAccumulator = {
        traces: [],
        inspectedTickers: [],
        altronTickers: [],
        comparedTickers: [],
        cards: [],
        touchedSectors: false,
        touchedFlows: false,
        touchedPortfolio: false,
        touchedScreener: false,
        touchedMarketPulse: false,
        touchedMfNews: false,
      };
      const cmp = await executeTool('compare_peers', { tickers: matchedTickers }, acc);
      const peers = Array.isArray(cmp?.peers) ? (cmp.peers as Array<Record<string, unknown>>) : [];
      if (peers.length >= 2) {
        const rows = peers
          .map(
            (p) =>
              `| **${p.ticker}** | ₹${p.cmp} | ${Number(p.change1dPct ?? 0) >= 0 ? '+' : ''}${p.change1dPct}% | ${p.vgmGrade} (${p.vgmScore}) | ${p.fwdPe ?? p.trailingPe ?? '—'}x | ${p.roePct ?? '—'}% | ${(p.rsi as { daily14?: number })?.daily14 ?? '—'} | ${p.above200Dma ? '>200D' : '<200D'} |`
          )
          .join('\n');
        return {
          reply: `### Peer Comparison · ${matchedTickers.join(' vs ')}\n\n| Ticker | CMP | 1D % | VGM | P/E | ROE | RSI | Trend |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n${rows}`,
          actions: [
            { type: 'COMPARE_PEERS', label: `Compare ${matchedTickers.slice(0, 3).join(' vs ')}`, tickers: matchedTickers },
            { type: 'OPEN_CHART_ALTRON', label: `Altron 15m · ${matchedTickers[0]}`, ticker: matchedTickers[0] },
          ],
          followUps: [
            `Run DCF fair value & forensics on ${matchedTickers[0]}`,
            `Check ${matchedTickers[1]} Altron 15m ORB`,
            'Which NSE sectors are leading today?',
          ],
          toolsUsed: acc.traces.map((t) => ({ ...t, summary: `${t.summary} · 0 quota` })),
          detectedTickers: matchedTickers,
          modelUsed: 'desk-fast-path',
          depth: 'quick',
          fastPath: true,
          latencyMs: Date.now() - startedAt,
        };
      }
    }
  }

  // 12. Instant Phase 4 Stage 2 & Conviction Leaderboard Fast Path: "/conviction", "/stage", "stage 2 leaders"
  if (
    /^(?:\/conviction|\/stage(?:\s+2)?|stage\s*2\s+leaders|high\s+conviction\s+setups|tier\s*1\s+conviction|early\s+stage\s*2)$/i.test(
      trimmed
    )
  ) {
    const acc: ToolExecutionAccumulator = {
      traces: [],
      inspectedTickers: [],
      altronTickers: [],
      comparedTickers: [],
      cards: [],
      touchedSectors: false,
      touchedFlows: false,
      touchedPortfolio: false,
      touchedScreener: true,
      touchedMarketPulse: false,
      touchedMfNews: false,
    };
    const isEs2 = /early\s+stage\s*2/i.test(trimmed);
    const res = await executeExtensionCopilotTool(
      'scan_stage_and_conviction',
      {
        stage: 'STAGE_2',
        maturity: isEs2 ? 'ES2' : undefined,
        limit: 8,
      },
      dataset,
      context,
      acc,
      findStockByQuery,
      brokerMeta,
      deps
    );
    const matches = Array.isArray(res?.matches) ? (res.matches as Array<Record<string, unknown>>) : [];
    const sum = (res?.summary as Record<string, unknown>) ?? {};
    const rowsMd =
      matches.length > 0
        ? matches
            .map((m) => {
              const plan = (m.executionPlan as Record<string, unknown>) ?? {};
              return `| **${m.ticker}** | ₹${m.cmp} | ${m.stageShort} | RS ${m.rsRating} | **${m.convictionScore}** | ${m.theme} | ₹${plan.entryTrigger} / SL ₹${plan.stopLoss} |`;
            })
            .join('\n')
        : '| — | No Stage 2 setups in current slice | — | — | — | — | — |';

    const reply = [
      `### Institutional Stage 2 & Conviction Leaderboard`,
      `- **Universe Breadth**: Tier-1 Conviction **${sum.tier1Count ?? 0}** · Actionable Setups **${sum.actionableCount ?? 0}** · Top-20 Avg Score **${sum.avgConvictionTop20 ?? 0}/100** · Leading-Theme Aligned **${sum.leadingThemeAlignedCount ?? 0}**`,
      '',
      '| Ticker | CMP | Stage | RS | Conviction | Theme | Entry / Stop |',
      '| --- | --- | --- | --- | --- | --- | --- |',
      rowsMd,
    ].join('\n');

    const topTickers = matches.map((m) => String(m.ticker));
    return {
      reply,
      actions: [
        { type: 'NAVIGATE_SECTION', label: 'Open Conviction Lab', section: 'screener' },
        ...(topTickers.length > 0
          ? [
              {
                type: 'PUSH_WATCHLIST_TO_CHARTS' as const,
                label: `Send ${topTickers.length} to Charts`,
                name: 'Copilot · Stage 2 Conviction',
                tickers: topTickers,
              },
            ]
          : []),
      ],
      followUps: [
        '/readiness',
        '/fno',
        topTickers[0] ? `Size ${topTickers[0]} for ₹10L at 1% risk` : 'Give me the live market pulse',
      ],
      toolsUsed: [
        {
          name: 'scan_stage_and_conviction',
          label: 'Stage 2 & Conviction',
          summary: `Ranked ${String(res?.totalEvaluated ?? stocks.length)} stocks · ${matches.length} Stage 2 leaders · 0 quota`,
        },
      ],
      detectedTickers: topTickers,
      modelUsed: 'desk-fast-path',
      depth: 'quick',
      fastPath: true,
      latencyMs: Date.now() - startedAt,
    };
  }

  // 13. Instant Phase 3 Market Readiness & 12-Theme Breadth Fast Path: "/readiness", "/themes"
  if (
    /^(?:\/readiness|\/themes|market\s+readiness|leading\s+themes|theme\s+breadth|exposure\s+playbook)$/i.test(
      trimmed
    )
  ) {
    const acc: ToolExecutionAccumulator = {
      traces: [],
      inspectedTickers: [],
      altronTickers: [],
      comparedTickers: [],
      cards: [],
      touchedSectors: true,
      touchedFlows: false,
      touchedPortfolio: false,
      touchedScreener: false,
      touchedMarketPulse: true,
      touchedMfNews: false,
    };
    const res = await executeExtensionCopilotTool(
      'get_market_readiness_and_themes',
      { topThemesLimit: 6 },
      dataset,
      context,
      acc,
      findStockByQuery,
      brokerMeta,
      deps
    );
    const rd = (res?.readiness as Record<string, unknown>) ?? {};
    const st = (res?.marketStageStructure as Record<string, unknown>) ?? {};
    const val = (res?.niftyValuation as Record<string, unknown>) ?? {};
    const themes = Array.isArray(res?.themes) ? (res.themes as Array<Record<string, unknown>>) : [];
    const themeRows = themes
      .map((t) => {
        const leaders = Array.isArray(t.topLeaders)
          ? (t.topLeaders as Array<{ ticker: string }>).map((l) => l.ticker).join(', ')
          : '—';
        return `| **${t.shortName}** | ${t.regimeTag} | ${t.stage2BreadthPct}% (${t.stage2Count}/${t.stockCount}) | RS ${t.avgRsRating} | ${leaders || '—'} |`;
      })
      .join('\n');

    const reply = [
      `### Daily Market Readiness & 12-Theme Stage 2 Breadth`,
      `- **Readiness Playbook**: Score **${rd.readinessScore ?? 0}/100** · Posture **${rd.postureLabel ?? 'SELECTIVE'}** · Max Exposure Cap **${rd.exposureCapPct ?? 50}%** · Risk/Trade **${rd.suggestedRiskPerTradePct ?? 0.75}%**`,
      `- **Stage Structure & Valuation**: Stage 2 **${st.stage2Pct ?? 0}%** (${st.stage2Count ?? 0}/${st.total ?? 0}) · 55D Confirmed BO **${st.confirmedBreakoutCount ?? 0}** · Nifty P/E **${val.liveNiftyPe ?? '—'}x** · BEER **${val.beerRatio ?? '—'}** (${val.zone ?? 'FAIR'})`,
      `- **Desk Directive**: ${String(rd.actionDirective ?? '')}`,
      '',
      '| Theme | Regime | Stage 2 Breadth | Avg RS | Top Leaders |',
      '| --- | --- | --- | --- | --- |',
      themeRows || '| — | No thematic data | — | — | — |',
    ].join('\n');

    return {
      reply,
      actions: [
        { type: 'NAVIGATE_SECTION', label: 'Thematic Breadth Matrix', section: 'sectors' },
        { type: 'NAVIGATE_SECTION', label: 'Conviction Leaderboard', section: 'screener' },
      ],
      followUps: ['/conviction', '/fno', '/audit'],
      toolsUsed: [
        {
          name: 'get_market_readiness_and_themes',
          label: 'Market Readiness & Themes',
          summary: `Readiness ${rd.readinessScore ?? 0}/100 · ${themes.length} themes ranked · 0 quota`,
        },
      ],
      detectedTickers: [],
      modelUsed: 'desk-fast-path',
      depth: 'quick',
      fastPath: true,
      latencyMs: Date.now() - startedAt,
    };
  }

  // 14. Instant Phase 2 F&O OI Buildup & Intraday Signal Scorecard Fast Path: "/fno", "/scorecard"
  if (
    /^(?:\/fno|\/scorecard|fno\s+oi\s+buildup|intraday\s+scorecard|short\s+squeeze\s+scan)$/i.test(
      trimmed
    )
  ) {
    const acc: ToolExecutionAccumulator = {
      traces: [],
      inspectedTickers: [],
      altronTickers: [],
      comparedTickers: [],
      cards: [],
      touchedSectors: false,
      touchedFlows: false,
      touchedPortfolio: false,
      touchedScreener: true,
      touchedMarketPulse: false,
      touchedMfNews: false,
      touchedOptions: true,
    };
    const res = await executeExtensionCopilotTool(
      'scan_fno_and_intraday_scorecard',
      {
        buildupFilter: /short\s+squeeze/i.test(trimmed) ? 'SHORT_COVERING' : undefined,
        limit: 6,
      },
      dataset,
      context,
      acc,
      findStockByQuery,
      brokerMeta,
      deps
    );
    const fnoSum = (res?.fnoSummary as Record<string, unknown>) ?? {};
    const fnoTop = Array.isArray(res?.topFnoSetups)
      ? (res.topFnoSetups as Array<Record<string, unknown>>)
      : [];
    const scSum = (res?.intradayScorecardSummary as Record<string, unknown>) ?? {};
    const sigTop = Array.isArray(res?.topIntradaySignals)
      ? (res.topIntradaySignals as Array<Record<string, unknown>>)
      : [];

    const sigRows = sigTop
      .map(
        (s) =>
          `| **${s.ticker}** | ₹${s.cmp} | ${s.direction} · ${s.strategy} | ₹${s.entryPrice} | ${Number(s.currentReturnPct) >= 0 ? '+' : ''}${s.currentReturnPct}% (${s.liveRMultiple}R) | ${s.status} |`
      )
      .join('\n');

    const fnoRows = fnoTop
      .map(
        (r) =>
          `| **${r.ticker}** | ₹${r.cmp} | ${r.buildup} (${Number(r.oiChangePct) >= 0 ? '+' : ''}${r.oiChangePct}%) | PCR ${r.pcrOi} | IVR ${r.ivRank} | ${r.stageShortBadge} |`
      )
      .join('\n');

    const reply = [
      `### F&O OI Buildup & Live Intraday Signal Scorecard`,
      `- **F&O Pulse**: Long Buildup **${fnoSum.longBuildupCount ?? 0}** · Short Covering **${fnoSum.shortCoveringCount ?? 0}** · Short Buildup **${fnoSum.shortBuildupCount ?? 0}** · Median PCR **${fnoSum.medianPcr ?? '—'}** · Bullish Sector **${fnoSum.topBullishSector ?? '—'}**`,
      `- **Intraday Scorecard**: **${scSum.totalSignals ?? 0}** signals · Win/Profit Rate **${scSum.winOrProfitRatePct ?? 0}%** · Cumulative Return **${Number(scSum.cumulativeReturnPct ?? 0) >= 0 ? '+' : ''}${scSum.cumulativeReturnPct ?? 0}%** · Avg Live R **${scSum.avgLiveRMultiple ?? 0}R**`,
      '',
      '**Top Intraday Signals (Live CMP & Return %)**',
      '| Ticker | CMP | Setup | Entry | Live Return | Status |',
      '| --- | --- | --- | --- | --- | --- |',
      sigRows || '| — | No active intraday signals | — | — | — | — |',
      '',
      '**Top F&O OI Buildup Setups**',
      '| Ticker | CMP | OI Buildup | PCR | IV Rank | Stage |',
      '| --- | --- | --- | --- | --- | --- |',
      fnoRows || '| — | No F&O setups in slice | — | — | — | — |',
    ].join('\n');

    const detected = Array.from(
      new Set([...sigTop.map((s) => String(s.ticker)), ...fnoTop.map((r) => String(r.ticker))])
    ).slice(0, 8);

    return {
      reply,
      actions: [
        { type: 'NAVIGATE_SECTION', label: 'F&O & Intraday Desk', section: 'options-opstra' },
        ...(detected.length > 0
          ? [
              {
                type: 'PUSH_WATCHLIST_TO_CHARTS' as const,
                label: `Send ${detected.length} to Charts`,
                name: 'Copilot · F&O & Intraday',
                tickers: detected,
              },
            ]
          : []),
      ],
      followUps: ['/conviction', '/readiness', '/options NIFTY'],
      toolsUsed: [
        {
          name: 'scan_fno_and_intraday_scorecard',
          label: 'F&O & Intraday Scorecard',
          summary: `${fnoSum.totalFno ?? 0} F&O + ${scSum.totalSignals ?? 0} Intraday signals · 0 quota`,
        },
      ],
      detectedTickers: detected,
      modelUsed: 'desk-fast-path',
      depth: 'quick',
      fastPath: true,
      latencyMs: Date.now() - startedAt,
    };
  }

  // 15. Instant Phase 5 Technical Crossover Scanner Fast Path: "/crossovers", "golden cross", "supertrend flips"
  if (
    /^(?:\/crossovers|\/golden|golden\s+cross|death\s+cross|supertrend\s+flips?|macd\s+cross(?:over)?s?|fresh\s+crossovers?)$/i.test(
      trimmed
    )
  ) {
    const analyses = computeUniverseStageAnalyses(stocks);
    const scan = computeTechnicalCrossoverScanner(stocks, analyses);
    const isBear = /death\s+cross/i.test(trimmed);
    const filtered = scan.rows.filter((m) =>
      isBear ? m.direction === 'BEARISH' : m.direction === 'BULLISH'
    );
    const topRows = (filtered.length > 0 ? filtered : scan.rows).slice(0, 8);

    const rowsMd =
      topRows.length > 0
        ? topRows
            .map(
              (m) =>
                `| **${m.ticker}** | ₹${m.cmp.toFixed(1)} | ${m.signalLabel} | ${m.freshnessLabel} | ${m.stageShort} · RS ${m.rsRating} | ${m.detailNote} |`
            )
            .join('\n')
        : '| — | No fresh technical crossovers in current slice | — | — | — | — |';

    const reply = [
      `### Fresh Technical Crossover Scanner (Zero-Quota Live Readout)`,
      `- **Universe Totals**: **${scan.summary.totalSignals}** matches · Fresh Today **${scan.summary.freshTodayCount}** · Golden Cross **${scan.summary.goldenCrossCount}** · Death Cross **${scan.summary.deathCrossCount}** · Supertrend Bull **${scan.summary.supertrendBullCount}** · MACD Bull **${scan.summary.macdBullCount}**`,
      '',
      '| Ticker | CMP | Signal | Timing | Stage / RS | Trigger Detail |',
      '| --- | --- | --- | --- | --- | --- |',
      rowsMd,
    ].join('\n');

    const detected: string[] = Array.from(new Set(topRows.map((r) => r.ticker))).slice(0, 8);
    return {
      reply,
      actions: [
        { type: 'NAVIGATE_SECTION', label: 'Open Crossover Scanners', section: 'technicals' },
        ...(detected.length > 0
          ? [
              {
                type: 'PUSH_WATCHLIST_TO_CHARTS' as const,
                label: `Send ${detected.length} to Charts`,
                name: 'Copilot · Fresh Crossovers',
                tickers: detected,
              },
            ]
          : []),
      ],
      followUps: ['/conviction', '/readiness', '/fno'],
      toolsUsed: [
        {
          name: 'compute_technical_crossovers',
          label: 'Technical Crossover Scanner',
          summary: `${scan.summary.totalSignals} matches (${scan.summary.freshTodayCount} Fresh Today) · 0 quota`,
        },
      ],
      detectedTickers: detected,
      modelUsed: 'desk-fast-path',
      depth: 'quick',
      fastPath: true,
      latencyMs: Date.now() - startedAt,
    };
  }

  // 16. Edge Desk Apex A++ & Quant Journal Fast Path: "/apex", "/journal"
  if (
    /^(?:\/(?:apex|journal)\b|(?:best|top|live)\s+apex\b|edge\s*desk\b|quant\s+journal\b)/i.test(
      trimmed
    )
  ) {
    const isJournalOnly = /^\/journal\b|quant\s+journal/i.test(trimmed);
    const acc: ToolExecutionAccumulator = {
      traces: [],
      inspectedTickers: [],
      altronTickers: [],
      comparedTickers: [],
      cards: [],
      touchedSectors: false,
      touchedFlows: false,
      touchedPortfolio: false,
      touchedScreener: true,
      touchedMarketPulse: false,
      touchedMfNews: false,
    };
    const res = await executeExtensionCopilotTool(
      'get_edge_desk_and_journal',
      { mode: isJournalOnly ? 'journal' : 'both', timeframe: '15m', limit: 6 },
      dataset,
      context,
      acc,
      findStockByQuery,
      brokerMeta,
      deps
    );
    if (res && res.ok) {
      const aSum = (res.apexSummary as Record<string, unknown>) ?? null;
      const jAll = (res.journalAllSummary as Record<string, unknown>) ?? null;
      const jApp = (res.journalApexAppSummary as Record<string, unknown>) ?? null;
      const setups = Array.isArray(res.topSetups) ? (res.topSetups as Array<Record<string, unknown>>) : [];
      const setupRows = setups
        .map(
          (s) =>
            `| **${s.ticker}** | ${s.side} | ${s.apexGrade} (${s.apexScore}) | ${s.sizingMultiplier} | ${s.optionCurrentGainPct != null ? `${Number(s.optionCurrentGainPct) > 0 ? '+' : ''}${Number(s.optionCurrentGainPct).toFixed(1)}%` : String(s.optionQuoteReason ?? 'Pending')} | ${s.status} |`
        )
        .join('\n');

      const lines = [
        `### ${isJournalOnly ? 'Edge Desk Quant Journal' : 'Edge Desk Apex A++ & Quant Journal'} (15m · 0 Quota)`,
      ];
      if (jAll) {
        lines.push(
          `- **ALL 15m**: n=**${jAll.totalTrades}** · WR **${Number(jAll.winRatePct).toFixed(1)}%** · Expectancy **${Number(jAll.expectancyPct) >= 0 ? '+' : ''}${Number(jAll.expectancyPct).toFixed(2)}%** · PF **${Number(jAll.profitFactor).toFixed(2)}** · Max DD **${Number(jAll.maxDrawdownPct).toFixed(2)}%**`
        );
      }
      if (jApp) {
        lines.push(
          `- **Apex A++**: n=**${jApp.totalTrades}** · WR **${Number(jApp.winRatePct).toFixed(1)}%** · Expectancy **${Number(jApp.expectancyPct) >= 0 ? '+' : ''}${Number(jApp.expectancyPct).toFixed(2)}%** · PF **${Number(jApp.profitFactor).toFixed(2)}** · Comp **${Number(jApp.totalCompoundedPct) >= 0 ? '+' : ''}${Number(jApp.totalCompoundedPct).toFixed(2)}%**`
        );
      }
      if (aSum) {
        lines.push(
          `- **Live Queue**: **${aSum.apexPpCount ?? 0}** Apex A++ · **${aSum.size15x ?? 0}** 1.5x setups · **${res.awaitingQuoteCount ?? 0}** awaiting validated 15m option bars`
        );
      }
      if (!isJournalOnly && setupRows) {
        lines.push('', '| Ticker | Side | Grade | Size | Opt % | Status |', '| --- | --- | --- | --- | --- | --- |', setupRows);
      }
      const detected = setups.map((s) => String(s.ticker)).slice(0, 8);
      return {
        reply: lines.join('\n'),
        actions: [
          { type: 'OPEN_SCREENER', label: 'Open Edge Desk' },
          ...(detected.length > 0
            ? [{ type: 'INSPECT_STOCK' as const, label: `Inspect ${detected[0]}`, ticker: detected[0] }]
            : []),
        ],
        followUps: ['/theta', '/autopilot', '/warehouse'],
        toolsUsed: acc.traces.map((t) => ({ ...t, summary: `${t.summary} · 0 quota` })),
        detectedTickers: detected,
        modelUsed: 'desk-fast-path',
        depth: 'quick',
        fastPath: true,
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  // 17. Theta Desk v2 IV/VRP Scanner & Broker IV Fast Path: "/theta", "/iv", "/vrp", "what is vrp"
  if (/^what\s+is\s+vrp\b/i.test(trimmed)) {
    return {
      reply: [
        `### VRP (Volatility Risk Premium) Explained`,
        `- **Formula**: \`VRP = Implied Volatility (IV) − Historical Realized Volatility (HV20)\`.`,
        `- **When VRP > 0 (Rich / Very Rich)**: Options are pricing in *more* movement than the stock has actually realized — structurally favorable for **option sellers** (Theta Desk credit spreads / iron condors).`,
        `- **When VRP ≤ 0 (Cheap)**: Options are priced below realized volatility — structurally better for **option buyers** (Edge Desk Apex A++ debit breakouts).`,
        `- **${BRAND.name} Usage**: Run \`/theta\` to see live IV, IVP, HV20, VRP, and Broker IV vs Black-Scholes snapshots.`,
      ].join('\n'),
      actions: [{ type: 'NAVIGATE_SECTION', label: 'Open Theta Desk', section: 'options-opstra' }],
      followUps: ['/theta', '/apex', '/options NIFTY'],
      toolsUsed: [{ name: 'desk_glossary', label: 'Concept Guide · VRP', summary: '0 quota' }],
      detectedTickers: [],
      modelUsed: 'desk-fast-path',
      depth: 'quick',
      fastPath: true,
      latencyMs: Date.now() - startedAt,
    };
  }

  const thetaMatch = trimmed.match(/^(?:\/(?:theta|iv|vrp)|theta\s+desk|iv\s+scanner|vrp\s+(?:scanner|leaders|curve))(?:\s+([a-z0-9&.-]+))?/i);
  if (thetaMatch) {
    const tickerArg = thetaMatch[1]?.trim().toUpperCase() || undefined;
    const acc: ToolExecutionAccumulator = {
      traces: [],
      inspectedTickers: [],
      altronTickers: [],
      comparedTickers: [],
      cards: [],
      touchedSectors: false,
      touchedFlows: false,
      touchedPortfolio: false,
      touchedScreener: false,
      touchedMarketPulse: false,
      touchedMfNews: false,
      touchedOptions: true,
    };
    const res = await executeExtensionCopilotTool(
      'get_theta_iv_and_vrp',
      { ticker: tickerArg, limit: 8 },
      dataset,
      context,
      acc,
      findStockByQuery,
      brokerMeta,
      deps
    );
    if (res && res.ok) {
      const sum = (res.summary as Record<string, unknown>) ?? {};
      const brk = (res.brokerIvCoverage as Record<string, unknown>) ?? {};
      const rows = Array.isArray(res.rows) ? (res.rows as Array<Record<string, unknown>>) : [];
      const table = rows
        .map(
          (r) =>
            `| **${r.ticker}** | ${r.optType} ${r.strike} (${r.dte}d) | ${r.currentIvPct}%${r.brokerIvPct != null ? ` / Brk ${r.brokerIvPct}%` : ''} | ${r.ivpPct}% | ${Number(r.vrpPct) >= 0 ? '+' : ''}${r.vrpPct}% | ${r.sellerWinRatePct}% | ${r.verdict} |`
        )
        .join('\n');
      const detected = rows.map((r) => String(r.ticker)).slice(0, 8);
      return {
        reply: [
          `### Theta Desk v2 · IV & VRP Scanner (0 Quota)`,
          `- **Universe Regimes**: Very Rich **${sum.veryRichCount ?? 0}** · Rich **${sum.richCount ?? 0}** · Fair **${sum.fairCount ?? 0}** · Cheap **${sum.cheapCount ?? 0}** · Sell Candidates **${sum.sellCandidates ?? 0}**`,
          `- **Broker IV Snapshots**: **${brk.totalRows ?? 0}** rows across **${brk.distinctTickers ?? 0}** tickers${brk.latestDateIst ? ` (latest ${brk.latestDateIst})` : ''}`,
          '',
          rows.length > 0
            ? `| Ticker | Leg | BS / Broker IV | IVP | VRP | Sell WR | Verdict |\n| --- | --- | --- | --- | --- | --- | --- |\n${table}`
            : 'No symbols match the current filter.',
        ].join('\n'),
        actions: [{ type: 'NAVIGATE_SECTION', label: 'Open Options / Theta Desk', section: 'options-opstra' }],
        followUps: ['/options NIFTY', '/apex', '/autopilot'],
        toolsUsed: acc.traces.map((t) => ({ ...t, summary: `${t.summary} · 0 quota` })),
        detectedTickers: detected,
        modelUsed: 'desk-fast-path',
        depth: 'quick',
        fastPath: true,
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  // 18. Auto-Pilot & Zero-429 WS Warehouse Status Fast Path: "/autopilot", "/warehouse"
  if (
    /^(?:\/(?:autopilot|warehouse)\b|auto[\s-]?pilot\s+(?:status|readiness)\b|ws\s+(?:recorder|warehouse)\b|warehouse\s+status\b|missing\s+option\s+data\b)/i.test(
      trimmed
    )
  ) {
    const acc: ToolExecutionAccumulator = {
      traces: [],
      inspectedTickers: [],
      altronTickers: [],
      comparedTickers: [],
      cards: [],
      touchedSectors: false,
      touchedFlows: false,
      touchedPortfolio: false,
      touchedScreener: false,
      touchedMarketPulse: false,
      touchedMfNews: false,
    };
    const res = await executeExtensionCopilotTool(
      'get_autopilot_and_warehouse_status',
      {},
      dataset,
      context,
      acc,
      findStockByQuery,
      brokerMeta,
      deps
    );
    if (res && res.ok) {
      const ap = (res.autopilot as Record<string, unknown>) ?? {};
      const rd = (ap.readiness as Record<string, unknown>) ?? {};
      const tr = (ap.trackRecord as Record<string, unknown>) ?? {};
      const wh = (res.warehouse as Record<string, unknown>) ?? {};
      return {
        reply: [
          `### Auto-Pilot Control Room & WS Warehouse Status (0 Quota)`,
          `- **Auto-Pilot**: Mode **${ap.mode}** · Preset **${ap.activePreset}** · Kill Switch **${ap.killSwitchActive ? 'ON' : 'OFF'}** · Open Positions **${ap.openPositionsCount}** · Realized P&L **${Number(ap.dailyRealizedPnlPct ?? 0) >= 0 ? '+' : ''}${ap.dailyRealizedPnlPct}%**`,
          `- **Pre-Flight Readiness**: Broker WS **${rd.brokerWsLive ? 'LIVE' : 'OFFLINE'}** · Telegram Owners **${rd.telegramOwnerConfigured ? rd.telegramOwnerCount : 'MISSING'}** · F&O Ban List **${rd.fnoBanListReady ? `${rd.fnoBanCount} tickers` : 'Pending'}** · Graduation **${tr.tradingDaysLogged ?? 0}/30d (${tr.graduationStatus ?? 'INCUBATING'})**`,
          `- **Zero-429 WS Warehouse**: Enabled **${wh.wsEnabled ? 'YES' : 'NO'}** · Stall Warning **${wh.stallWarning ? 'YES' : 'NO'}** · Flushed **${wh.barsFlushed}** equity / **${wh.optionBarsFlushed}** option bars · Cached Option Contracts **${wh.cachedOptionContractsOk}**`,
          `- **Edge Desk 15m Data Health**: **${wh.lifecycle15mLiveCount}** LIVE · **${wh.lifecycle15mAwaitingCount}** AWAITING_QUOTE`,
        ].join('\n'),
        actions: [{ type: 'OPEN_SCREENER', label: 'Open Edge Desk / Auto-Pilot' }],
        followUps: ['/apex', '/journal', '/theta'],
        toolsUsed: acc.traces.map((t) => ({ ...t, summary: `${t.summary} · 0 quota` })),
        detectedTickers: [],
        modelUsed: 'desk-fast-path',
        depth: 'quick',
        fastPath: true,
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  return null;
}

/**
 * Deterministic Rescue Engine invoked when Gemini API quota is exhausted (429)
 * or when the user enables Local-Only (0 Quota) mode. Guarantees useful live
 * VectorEdge answers instead of a dead error wall.
 */
export async function tryDeterministicQuotaRescue(params: {
  prompt: string;
  context: CopilotContext;
  dataset: MarketDataset;
  findStockByQuery: (stocks: StockRecord[], q: string) => StockRecord | null;
  brokerMeta?: CopilotBrokerMeta;
  deps?: DeskCopilotDependencies;
  executeTool: (
    name: string,
    args: Record<string, unknown>,
    acc: ToolExecutionAccumulator
  ) => Promise<Record<string, unknown>>;
  startedAt: number;
  mode: 'local_only' | 'quota_rescue';
  notice?: string;
}): Promise<CopilotResponse> {
  const { prompt, context, dataset, findStockByQuery, brokerMeta, deps, executeTool, startedAt, mode, notice } = params;
  const stocks = dataset.stocks ?? [];
  const prefixBanner =
    mode === 'local_only'
      ? `> **Local-Only Mode (0 Gemini Quota):** Answering directly from live ${BRAND.name} engines & SQLite.\n\n`
      : `> **Quota Rescue Active (0 Gemini Quota):** ${notice || 'Gemini API quota reached — showing live local data instead of failing.'}\n\n`;

  const fp = await tryDeterministicFastPath({
    prompt,
    context,
    dataset,
    findStockByQuery,
    brokerMeta,
    deps,
    executeTool,
    startedAt,
  });
  if (fp) {
    return {
      ...fp,
      reply: `${prefixBanner}${fp.reply}`,
      modelUsed: mode === 'local_only' ? 'desk-local-only' : 'desk-quota-rescue',
      quotaRescue: mode === 'quota_rescue',
      quotaNotice: notice,
    };
  }

  const lower = prompt.toLowerCase();
  const acc: ToolExecutionAccumulator = {
    traces: [],
    inspectedTickers: [],
    altronTickers: [],
    comparedTickers: [],
    cards: [],
    touchedSectors: false,
    touchedFlows: false,
    touchedPortfolio: false,
    touchedScreener: false,
    touchedMarketPulse: false,
    touchedMfNews: false,
  };

  const tokens = prompt.match(/\b[A-Z][A-Z0-9&-]{2,14}\b/g) ?? [];
  const mentionedStock =
    tokens
      .map((tk) => findStockByQuery(stocks, tk))
      .find((s): s is StockRecord => Boolean(s)) ??
    (context.activeTicker ? findStockByQuery(stocks, context.activeTicker) : null);

  if (mentionedStock) {
    const prof = await executeTool('get_stock_profile', { ticker: mentionedStock.ticker }, acc);
    const mh = prof.momentumHorizons as { lt?: number; mt?: number; sw?: number; id?: number; alignment?: string } | undefined;
    const rsi = prof.rsi as { daily14?: number; weekly14?: number; monthly14?: number } | undefined;
    const reply = [
      `${prefixBanner}### Live Desk Snapshot · ${mentionedStock.ticker} (${mentionedStock.name})`,
      `- **Price & Trend**: **₹${prof.cmp}** (${Number(prof.change1dPct ?? 0) >= 0 ? '+' : ''}${prof.change1dPct}%) · ${prof.above200Dma ? 'Above' : 'Below'} 200-DMA · Sector: **${prof.sector}**`,
      `- **VGM & Quality**: Grade **${prof.vgmGrade}** (${prof.vgmScore}/100) · P/E **${prof.fwdPe ?? prof.trailingPe ?? 'N/A'}x** · ROE **${prof.roePct ?? 'N/A'}%** · Beneish **${(prof.forensics as { beneishZone?: string } | undefined)?.beneishZone ?? prof.beneishZone ?? 'N/A'}**`,
      `- **Momentum & RSI**: LT **${mh?.lt ?? '—'}** / MT **${mh?.mt ?? '—'}** / SW **${mh?.sw ?? '—'}** · RSI D/W/M **${rsi?.daily14 ?? '—'} / ${rsi?.weekly14 ?? '—'} / ${rsi?.monthly14 ?? '—'}**`,
      `\n_Tip: Use \`/apex\`, \`/journal\`, \`/theta\`, \`/autopilot\`, \`/options ${mentionedStock.ticker}\`, \`/tech ${mentionedStock.ticker}\`, or \`/size ${mentionedStock.ticker} 5L 1%\` for instant 0-quota deep dives._`,
    ].join('\n');
    return {
      reply,
      cards: acc.cards,
      actions: [
        { type: 'INSPECT_STOCK', label: `Inspect ${mentionedStock.ticker}`, ticker: mentionedStock.ticker },
        { type: 'OPEN_CHART_ALTRON', label: `Altron 15m · ${mentionedStock.ticker}`, ticker: mentionedStock.ticker },
      ],
      followUps: [`/options ${mentionedStock.ticker}`, `/tech ${mentionedStock.ticker}`, '/apex'],
      toolsUsed: acc.traces.map((t) => ({ ...t, summary: `${t.summary} · 0 quota` })),
      detectedTickers: [mentionedStock.ticker],
      modelUsed: mode === 'local_only' ? 'desk-local-only' : 'desk-quota-rescue',
      depth: 'quick',
      fastPath: true,
      quotaRescue: mode === 'quota_rescue',
      quotaNotice: notice,
      latencyMs: Date.now() - startedAt,
    };
  }

  if (/\b(apex|edge|journal|theta|vrp|iv|autopilot|algo|warehouse)\b/.test(lower)) {
    const fallbackCmd = /\b(theta|vrp|iv)\b/.test(lower)
      ? '/theta'
      : /\b(autopilot|algo|warehouse)\b/.test(lower)
      ? '/autopilot'
      : '/apex';
    const sub = await tryDeterministicFastPath({
      prompt: fallbackCmd,
      context,
      dataset,
      findStockByQuery,
      brokerMeta,
      deps,
      executeTool,
      startedAt,
    });
    if (sub) {
      return {
        ...sub,
        reply: `${prefixBanner}${sub.reply}`,
        modelUsed: mode === 'local_only' ? 'desk-local-only' : 'desk-quota-rescue',
        quotaRescue: mode === 'quota_rescue',
        quotaNotice: notice,
      };
    }
  }

  const pulse = await tryDeterministicFastPath({
    prompt: '/morning',
    context,
    dataset,
    findStockByQuery,
    brokerMeta,
    deps,
    executeTool,
    startedAt,
  });
  return pulse
    ? {
        ...pulse,
        reply: `${prefixBanner}${pulse.reply}\n\n_0-quota commands: \`/apex\` · \`/journal\` · \`/theta\` · \`/autopilot\` · \`/warehouse\` · \`/conviction\` · \`/readiness\` · \`/fno\` · \`/options NIFTY\` · \`/size RELIANCE 5L 1%\`_`,
        modelUsed: mode === 'local_only' ? 'desk-local-only' : 'desk-quota-rescue',
        quotaRescue: mode === 'quota_rescue',
        quotaNotice: notice,
      }
    : {
        reply: `${prefixBanner}Try one of these instant 0-quota commands: \`/morning\`, \`/apex\`, \`/journal\`, \`/theta\`, \`/autopilot\`, \`/warehouse\`, \`/conviction\`, \`/readiness\`, \`/fno\`, \`/crossovers\`, \`/options NIFTY\`, or \`CMP of RELIANCE\`.`,
        actions: [{ type: 'OPEN_SCREENER', label: 'Open Edge Desk' }],
        followUps: ['/morning', '/apex', '/theta'],
        toolsUsed: [{ name: 'quota_rescue', label: 'Local Desk Fallback', summary: '0 quota' }],
        detectedTickers: [],
        modelUsed: mode === 'local_only' ? 'desk-local-only' : 'desk-quota-rescue',
        depth: 'quick',
        fastPath: true,
        quotaRescue: mode === 'quota_rescue',
        quotaNotice: notice,
        latencyMs: Date.now() - startedAt,
      };
}
