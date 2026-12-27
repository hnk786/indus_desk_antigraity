import { BRAND } from '../../shared/brand.ts';
import {
  GoogleGenAI,
  ThinkingLevel,
  Type,
  type Content,
  type FunctionCall,
  type FunctionDeclaration,
  type Part,
} from '@google/genai';
import type { MarketDataset, StockRecord } from '../../src/types/market.ts';
import { isNiftyFnoTicker } from '../../src/data/nseUniverses.ts';
import { computeSectorRankings } from '../../src/utils/analytics.ts';
import {
  buildPlaybookContext,
  evaluateStrategyPlaybook,
  STRATEGY_PLAYBOOKS,
  type StrategyPlaybook,
} from '../../src/utils/strategyPlaybooks.ts';
import { computeAltronOverlay, type AltronTrendVal } from '../engines/altronEngine.ts';
import {
  getAltronMtfBundleWithBars,
  scanWatchlistWithAltron,
} from '../services/altronService.ts';
import { getSectoralIndicesIntradaySnapshot } from '../services/liveMarketService.ts';
import {
  describeExtensionToolStart,
  executeExtensionCopilotTool,
  EXTENSION_TOOL_DECLARATIONS,
  tryDeterministicFastPath,
  tryDeterministicQuotaRescue,
  type CopilotCard,
} from './deskCopilotExtensions.ts';
import {
  buildCopilotCacheKey,
  compactCopilotHistory,
  getCachedCopilotResponse,
  getCandidateModelsForDepth,
  getCopilotQuotaStatus,
  markModelCooldown,
  recordCacheHit,
  recordFastPathHit,
  recordGeminiCall,
  recordLocalOnlyHit,
  recordQuotaRescue,
  resetCopilotQuotaStateForTests,
  selectRelevantTools,
  setCachedCopilotResponse,
  shouldAutoEnableWebSearch,
  type CopilotQuotaStatusSnapshot,
} from './copilotQuotaManager.ts';

export type { CopilotCard, CopilotQuotaStatusSnapshot };

export const DESK_COPILOT_QUICK_MODEL = 'gemini-3.5-flash-lite';
export const DESK_COPILOT_FALLBACK_MODEL = 'gemini-3.1-flash-lite';
export const DESK_COPILOT_MODEL = 'gemini-4-hydrogen';
const MAX_HISTORY_MESSAGES = 12;

export const COPILOT_MODELS = {
  quick: DESK_COPILOT_QUICK_MODEL,
  fallback: DESK_COPILOT_FALLBACK_MODEL,
  deep: DESK_COPILOT_MODEL,
};

export function getDeskCopilotQuotaStatus(): CopilotQuotaStatusSnapshot {
  return getCopilotQuotaStatus(COPILOT_MODELS);
}

export function resetCopilotModelCooldownForTests(): void {
  resetCopilotQuotaStateForTests();
}

export function isQuotaOrRateLimitError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const status = typeof (err as { status?: unknown })?.status === 'number' ? (err as { status: number }).status : 0;
  if (status === 429) return true;
  return (
    raw.includes('RESOURCE_EXHAUSTED') ||
    raw.includes('Too Many Requests') ||
    raw.includes('"code":429') ||
    raw.includes('"code": 429') ||
    /quota exceeded|rate[- ]?limit/i.test(raw)
  );
}

export function formatCopilotApiError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'AI Desk Copilot request failed.');

  // Unwrap nested JSON error payloads returned by @google/genai
  let parsedMessage = raw;
  let parsedCode = typeof (err as { status?: unknown })?.status === 'number' ? (err as { status: number }).status : 0;
  let parsedStatus = '';
  for (let i = 0; i < 3; i++) {
    const trimmed = parsedMessage.trim();
    if (!trimmed.startsWith('{')) break;
    try {
      const obj = JSON.parse(trimmed) as {
        error?: { code?: number; status?: string; message?: string };
        code?: number;
        status?: string;
        message?: string;
      };
      const inner = obj.error ?? obj;
      if (typeof inner.code === 'number') parsedCode = inner.code;
      if (typeof inner.status === 'string') parsedStatus = inner.status;
      if (typeof inner.message === 'string' && inner.message.trim()) {
        parsedMessage = inner.message;
      } else {
        break;
      }
    } catch {
      break;
    }
  }

  if (parsedCode === 429 || parsedStatus === 'RESOURCE_EXHAUSTED' || isQuotaOrRateLimitError(raw)) {
    const retryMatch = parsedMessage.match(/Please retry in ((?:\d+(?:\.\d+)?[hms])+)/i);
    const retryNote = retryMatch ? ` (quota resets in ~${retryMatch[1].replace(/\.\d+s$/, 's')})` : '';
    return `Gemini Free Tier daily request quota reached${retryNote}. Upgrade to a billing-enabled API key in Settings > Secrets to increase your quota, or try again once the limit resets.`;
  }

  if (
    parsedCode === 403 ||
    parsedStatus === 'PERMISSION_DENIED' ||
    /API_KEY_INVALID|invalid api key/i.test(parsedMessage)
  ) {
    return 'Gemini API key authentication failed. Please check or update your API key in Settings > Secrets.';
  }

  return parsedMessage.length > 360 ? `${parsedMessage.slice(0, 357)}...` : parsedMessage;
}

function getThinkingLevelForModel(model: string, depth: CopilotDepthMode): ThinkingLevel {
  if (model === DESK_COPILOT_QUICK_MODEL || model === DESK_COPILOT_FALLBACK_MODEL) {
    return depth === 'deep' ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL;
  }
  return depth === 'deep' ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW;
}

export type CopilotDepthMode = 'quick' | 'deep';

export interface CopilotMessage {
  role: 'user' | 'assistant';
  content: string;
  createdAtIso?: string;
}

export interface CopilotPortfolioHoldingSummary {
  ticker: string;
  quantity: number;
  avgCost: number;
  cmp?: number;
  weightPct?: number;
  pnlPct?: number;
  sector?: string;
}

export interface CopilotContext {
  activeSection?: string;
  activeTicker?: string | null;
  watchlistName?: string | null;
  watchlistTickers?: string[];
  portfolioSummary?: {
    name?: string;
    holdingsCount: number;
    totalValueInr?: number;
    topHoldings?: CopilotPortfolioHoldingSummary[];
  };
}

export type CopilotAction =
  | { type: 'OPEN_CHART'; label: string; ticker: string }
  | { type: 'OPEN_CHART_ALTRON'; label: string; ticker: string }
  | { type: 'INSPECT_STOCK'; label: string; ticker: string }
  | { type: 'OPEN_RESEARCH_STUDIO'; label: string; ticker: string }
  | { type: 'COMPARE_PEERS'; label: string; tickers: string[] }
  | {
      type: 'PUSH_WATCHLIST_TO_CHARTS';
      label: string;
      name: string;
      tickers: string[];
      strategyId?: string;
    }
  | { type: 'ADD_TO_WATCHLIST'; label: string; tickers: string[] }
  | { type: 'OPEN_SCREENER'; label: string; sector?: string }
  | { type: 'NAVIGATE_SECTION'; label: string; section: string };

export interface CopilotToolTrace {
  name: string;
  label: string;
  summary: string;
}

export interface CopilotCitation {
  title: string;
  uri: string;
}

export interface CopilotResponse {
  reply: string;
  actions: CopilotAction[];
  followUps: string[];
  toolsUsed: CopilotToolTrace[];
  detectedTickers: string[];
  citations?: CopilotCitation[];
  cards?: CopilotCard[];
  immediateAction?: CopilotAction;
  fastPath?: boolean;
  cached?: boolean;
  quotaRescue?: boolean;
  quotaNotice?: string;
  modelUsed: string;
  depth: CopilotDepthMode;
  latencyMs: number;
}

export type CopilotStreamEvent =
  | { type: 'status'; text: string }
  | { type: 'tool_start'; name: string; label: string }
  | { type: 'tool_done'; tool: CopilotToolTrace }
  | { type: 'token'; text: string }
  | { type: 'done'; response: CopilotResponse }
  | { type: 'error'; error: string };

export interface CopilotBrokerMeta {
  brokerId?: string;
  apiKey?: string;
  accessToken?: string;
}

export interface DeskCopilotDependencies {
  fetchAltronSnapshot?: (symbol: string, brokerMeta?: CopilotBrokerMeta) => Promise<Record<string, unknown>>;
  scanAltronWatchlist?: (
    tickers: string[],
    brokerMeta?: CopilotBrokerMeta
  ) => Promise<Record<string, unknown>>;
  fetchSectoralIntraday?: (brokerMeta?: CopilotBrokerMeta) => Promise<Record<string, unknown>>;
  hydrateDwmRsiIfNeeded?: (dataset: MarketDataset) => Promise<void>;
  fetchOptionChain?: (
    symbol: string,
    expiry?: string,
    brokerMeta?: CopilotBrokerMeta
  ) => Promise<import('../services/fnoBrokerService.ts').OptionChainResponsePayload>;
  evaluateStrategyOnSymbol?: (params: {
    symbol: string;
    strategyId?: string;
  }) => Promise<Awaited<ReturnType<typeof import('../services/fnoBrokerService.ts').evaluateSingleStrategyOnSymbol>>>;
  runTechnicalScan?: (
    tickers: string[]
  ) => Promise<Awaited<ReturnType<typeof import('../services/technicalScanService.ts').runTechnicalScanBatch>>>;
}

const SYSTEM_INSTRUCTION = `You are the ${BRAND.name} AI Copilot — an institutional Indian equity research & trading desk assistant inside ${BRAND.name}.

RULES:
1. ZERO HALLUCINATION: Never invent prices, RSI, P/E, ROE, VGM, ORB, IV/VRP, flows, or earnings. Call live tools first; say "Not available" when null.
2. SEBI-SAFE FRAMING: Objective data, levels, and risk invalidation only — never personalized buy/sell directives or guaranteed returns.
3. TOOL SELECTION:
   - Pulse/Nifty/VIX/breadth → get_market_pulse; Sectors/RRG → get_sector_heatmap_and_rrg; Readiness/12-Themes → get_market_readiness_and_themes.
   - Single stock VGM/RSI/fundamentals → get_stock_profile; Peers → compare_peers; DCF/SOTP/BFSI/forensics → get_valuation_and_forensics.
   - Intraday Altron 15m ORB/Sniper → get_altron_snapshot / scan_altron_watchlist; Sizing → calculate_position_size; Daily technicals → get_technical_signals.
   - Screening/Playbooks/GFS Bearish DWM → screen_stocks_or_playbook; Stage 2 & Conviction 0–100 → scan_stage_and_conviction.
   - Edge Desk Apex A++ / Quant Journal (WR, PF, Max DD, BTST, quote health) → get_edge_desk_and_journal.
   - Theta Desk v2 IV/IVP/VRP scanner + Broker IV snapshots → get_theta_iv_and_vrp; Option Chain/PCR/Max Pain/Strategy Lab → get_options_and_strategy_intel; F&O OI/Intraday Scorecard → scan_fno_and_intraday_scorecard.
   - Auto-Pilot (PAPER/SEMI_AUTO, kill switch, Telegram pre-flight, graduation) & Zero-429 WS Warehouse (WS recorder, option bar cache, AWAITING_QUOTE) → get_autopilot_and_warehouse_status.
   - Flows/Deals/Reg-30 → get_flows_deals_disclosures; MF/News → get_mutual_fund_and_news_intel / analyze_mutual_fund_analytics; Commodities/Calendar → get_commodities_and_calendar; Filings → search_company_filings; Portfolio → get_portfolio_diagnostics; Factor Backtest → run_factor_backtest; UI Actions → execute_workspace_command.
4. PLATFORM KNOWLEDGE: ${BRAND.name} combines Nifty 500 VGM & Stage 2+ Conviction, Altron 15m ORB + Momentum Flow, **Edge Desk Apex A++** (regime-aligned grading, RVOL, VRP, 1/3-1/3-1/3 scaled exits) + **Quant Journal** (equal-weight daily basket PF/DD/expectancy), **Theta Desk v2** (IVP, VRP = IV - HV20, real Broker IV snapshots), **Auto-Pilot Control Room** (PAPER/SEMI_AUTO, Telegram Approve/Skip), and **Zero-429 WS Warehouse** (interval-isolated SQLite option bar cache + live WS candle recorder).
5. STYLE: Crisp Markdown, uppercase NSE symbols (**RELIANCE**), ₹ prices, Cr values, tight tables. Quick mode: 100–220 words. Deep Desk: Executive Readout, Metrics, Risk/Invalidation, Catalysts. Use activeTicker for "this stock".`;

const TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'get_market_pulse',
    description:
      'Get an instant live Indian market pulse: macro tape (Nifty 50, Bank Nifty, India VIX, USD/INR, Crude, Gold), Nifty 500 breadth (advancers/decliners, % above 50-DMA & 200-DMA, VGM Grade A count), latest FII/DII net flows, top intraday gainers/losers, and critical desk alerts.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'get_stock_profile',
    description:
      'Fetch live market quote, VGM score/grades, 4-horizon momentum (LT/MT/SW/ID), Daily/Weekly/Monthly RSI(14), fundamentals (P/E, P/B, ROE, ROCE, OPM, CAGR, Market Cap), 50/200-DMA, delivery %, forensic flags, MF ownership, and recent deals/disclosures for an Indian NSE stock.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        ticker: {
          type: Type.STRING,
          description: 'NSE stock symbol or company name, e.g. RELIANCE, HDFCBANK, TCS, TATAMOTORS, INFY.',
        },
      },
      required: ['ticker'],
    },
  },
  {
    name: 'get_altron_snapshot',
    description:
      'Compute the live Altron 15m Opening Range Breakout (ORB) & 5-Star MTF overlay snapshot for an NSE stock: MTF trends (15m/1H/4H/1D + 3m/5m/1W), Sniper Line, ORB High/Low, 5-star count, active entry/SL/T1-T3 levels, and position status.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        ticker: {
          type: Type.STRING,
          description: 'NSE stock symbol, e.g. RELIANCE, SBIN, ICICIBANK, INFY.',
        },
      },
      required: ['ticker'],
    },
  },
  {
    name: 'scan_altron_watchlist',
    description:
      'Scan up to 15 liquid NSE F&O stocks (or a specific list / sector) with the live Altron 15m ORB 5-Star engine to find active BUY/SELL signals, ARMED breakout setups, and highest-star Long/Short confluence right now.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        tickers: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Optional explicit list of up to 15 NSE tickers to scan.',
        },
        sector: {
          type: Type.STRING,
          description: 'Optional sector to select top F&O stocks from (e.g. IT, BFSI, Auto, Pharma, Metals, Energy).',
        },
        sideFilter: {
          type: Type.STRING,
          description: 'Optional filter: ALL (default), LONG, or SHORT.',
        },
        minStars: {
          type: Type.NUMBER,
          description: 'Optional minimum Altron star count (0-5, default 3).',
        },
      },
    },
  },
  {
    name: 'screen_stocks_or_playbook',
    description:
      'Run a prebuilt Smart Strategy Playbook (bullish, bearish, intraday, or Chartink GFS Bearish DWM) OR filter the live Nifty 500 universe by custom fundamental, VGM, RSI, DMA, sector, and momentum criteria.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        playbookQuery: {
          type: Type.STRING,
          description:
            'Optional playbook ID or name/keyword (e.g. "gfs bearish dwm", "early vgm ignition", "bearish", "intraday", "list" to list available playbooks).',
        },
        sector: {
          type: Type.STRING,
          description: 'Optional sector filter, e.g. IT, BFSI, Auto, Pharma, Metals, FMCG, Energy, Media, Realty.',
        },
        fnoOnly: {
          type: Type.BOOLEAN,
          description: 'If true, restrict matches to NSE F&O (Futures & Options) eligible stocks.',
        },
        vgmGrades: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Optional list of VGM grades to include, e.g. ["A", "B"].',
        },
        minVgmScore: { type: Type.NUMBER, description: 'Minimum composite VGM score (0-100).' },
        maxPe: { type: Type.NUMBER, description: 'Maximum Forward/Trailing P/E multiple.' },
        minRoe: { type: Type.NUMBER, description: 'Minimum ROE %.' },
        minRoce: { type: Type.NUMBER, description: 'Minimum ROCE %.' },
        above200Dma: { type: Type.BOOLEAN, description: 'True = above 200-DMA, False = below 200-DMA.' },
        minDailyRsi: { type: Type.NUMBER, description: 'Minimum Daily RSI(14).' },
        maxDailyRsi: { type: Type.NUMBER, description: 'Maximum Daily RSI(14).' },
        maxWeeklyRsi: { type: Type.NUMBER, description: 'Maximum Weekly RSI(14).' },
        maxMonthlyRsi: { type: Type.NUMBER, description: 'Maximum Monthly RSI(14).' },
        minLtMomentum: { type: Type.NUMBER, description: 'Minimum Long-Term momentum score (0-100).' },
        maxLtMomentum: { type: Type.NUMBER, description: 'Maximum Long-Term momentum score (0-100).' },
        minSwingMomentum: { type: Type.NUMBER, description: 'Minimum Swing momentum score (0-100).' },
        maxSwingMomentum: { type: Type.NUMBER, description: 'Maximum Swing momentum score (0-100).' },
        sortBy: {
          type: Type.STRING,
          description:
            'Sort metric: vgmScore (default), change1dPct, change1mPct, ltMomentum, swingMomentum, intradayMomentum, dailyRsi, fwdPe, roePct, marketCapCr.',
        },
        sortDir: {
          type: Type.STRING,
          description: 'Sort direction: desc (default) or asc.',
        },
        limit: {
          type: Type.NUMBER,
          description: 'Maximum rows to return (default 10, max 20).',
        },
      },
    },
  },
  {
    name: 'get_sector_heatmap_and_rrg',
    description:
      'Fetch live NSE sectoral indices intraday performance (Nifty Bank, IT, Auto, Pharma, FMCG, Metal, Realty, Energy, PSU Bank, Fin Services, Media, Nifty 50) vs Previous Close and Today Open, plus RRG quadrant rankings (Leading, Improving, Weakening, Lagging).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        baseline: {
          type: Type.STRING,
          description: 'Preferred sort baseline: PREV_CLOSE (default) or TODAY_OPEN.',
        },
      },
    },
  },
  {
    name: 'compare_peers',
    description:
      'Compare 2 to 5 Indian NSE stocks side-by-side on CMP, returns, VGM grades, valuation (P/E, P/B, EV/EBITDA), profitability (ROE, ROCE, OPM), growth, D/W/M RSI, 4-horizon momentum, and 200-DMA status.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        tickers: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'List of 2 to 5 NSE stock symbols or names to compare.',
        },
      },
      required: ['tickers'],
    },
  },
  {
    name: 'get_flows_deals_disclosures',
    description:
      'Fetch live FII/DII cash market flows, recent institutional Bulk/Block deals, Reg-30 corporate disclosures (Beat/Miss), and upcoming earnings/corporate calendar events.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        ticker: {
          type: Type.STRING,
          description: 'Optional NSE ticker to filter deals, disclosures, and calendar events.',
        },
        category: {
          type: Type.STRING,
          description: 'Optional focus: ALL (default), FLOWS, DEALS, DISCLOSURES, or CALENDARS.',
        },
      },
    },
  },
  {
    name: 'get_mutual_fund_and_news_intel',
    description:
      'Fetch live AMFI Mutual Fund scheme rankings (by category or search), institutional MF ownership & monthly accumulation/exits for a stock, and scored market RSS news headlines.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        ticker: {
          type: Type.STRING,
          description: 'Optional NSE stock ticker to check MF ownership and stock-specific news.',
        },
        category: {
          type: Type.STRING,
          description: 'Optional Mutual Fund category (e.g. Flexi Cap, Mid Cap, Small Cap, Large Cap, ELSS).',
        },
        query: {
          type: Type.STRING,
          description: 'Optional keyword to filter news headlines or scheme names.',
        },
        sector: {
          type: Type.STRING,
          description: 'Optional sector filter for News Impact AI headlines (e.g. IT, Banking, Auto, Pharma).',
        },
      },
    },
  },
  {
    name: 'get_portfolio_diagnostics',
    description:
      'Run a quantitative health and risk check on the user active portfolio: sector concentration, stocks below 200-DMA, forensic/pledge warnings, weak long-term momentum holdings, and top/bottom performers.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  ...EXTENSION_TOOL_DECLARATIONS,
];

function roundNum(val: number | null | undefined, digits = 2): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  const f = 10 ** digits;
  return Math.round(val * f) / f;
}

function trendLabel(v: AltronTrendVal | null | undefined): string {
  if (v === 1) return 'BULL';
  if (v === -1) return 'BEAR';
  if (v === 0) return 'NEUTRAL';
  return 'N/A';
}

function describeToolStart(name: string, args: Record<string, unknown>): string {
  switch (name) {
    case 'get_market_pulse':
      return 'Reading Live Market Pulse & Breadth';
    case 'get_stock_profile':
      return `Loading Profile · ${String(args.ticker ?? '').toUpperCase()}`;
    case 'get_altron_snapshot':
      return `Computing Altron 15m ORB · ${String(args.ticker ?? '').toUpperCase()}`;
    case 'scan_altron_watchlist':
      return args.sector
        ? `Scanning ${String(args.sector)} Altron 15m Setups`
        : 'Scanning F&O Leaders on Altron 15m';
    case 'screen_stocks_or_playbook':
      return args.playbookQuery
        ? `Running Playbook · ${String(args.playbookQuery)}`
        : 'Screening Live Nifty 500';
    case 'get_sector_heatmap_and_rrg':
      return 'Fetching 12-Sector Heatmap & RRG';
    case 'compare_peers':
      return 'Building Peer Comparison Matrix';
    case 'get_flows_deals_disclosures':
      return args.ticker
        ? `Checking Flows & Reg-30 · ${String(args.ticker).toUpperCase()}`
        : 'Checking FII/DII Flows & Deals';
    case 'get_mutual_fund_and_news_intel':
      return args.ticker
        ? `Checking MF Ownership & News · ${String(args.ticker).toUpperCase()}`
        : 'Checking AMFI Mutual Funds & News';
    case 'get_portfolio_diagnostics':
      return 'Auditing Active Portfolio Risk';
    default:
      return describeExtensionToolStart(name, args) ?? `Running ${name}`;
  }
}

export function findStockByQuery(stocks: StockRecord[], query: string): StockRecord | null {
  const clean = query.trim().toUpperCase().replace(/^NSE:/, '').replace(/\.NS$/, '');
  if (!clean) return null;

  const exact = stocks.find((s) => s.ticker.toUpperCase() === clean);
  if (exact) return exact;

  const compact = clean.replace(/[^A-Z0-9]/g, '');
  const exactCompact = stocks.find(
    (s) => s.ticker.toUpperCase().replace(/[^A-Z0-9]/g, '') === compact
  );
  if (exactCompact) return exactCompact;

  const byNameExact = stocks.find((s) => s.name.toUpperCase().includes(clean));
  if (byNameExact) return byNameExact;

  const tokens = clean.split(/\s+/).filter((t) => t.length >= 2);
  if (tokens.length > 0) {
    const scored = stocks
      .map((s) => {
        const hay = `${s.ticker} ${s.name}`.toUpperCase();
        const hits = tokens.filter((t) => hay.includes(t)).length;
        return { s, hits };
      })
      .filter((x) => x.hits === tokens.length)
      .sort((a, b) => (b.s.marketCapCr ?? 0) - (a.s.marketCapCr ?? 0));
    if (scored.length > 0) return scored[0].s;
  }

  return null;
}

function summarizeStockCompact(s: StockRecord): Record<string, unknown> {
  const mh = s.vgmBreakdown?.momentumHorizons;
  return {
    ticker: s.ticker,
    companyName: s.name,
    sector: s.sector ?? s.macroSector,
    industry: s.industry,
    isFno: isNiftyFnoTicker(s.ticker),
    cmp: roundNum(s.cmp),
    change1dPct: roundNum(s.change1dPct),
    change5dPct: roundNum(s.change5dPct),
    change1mPct: roundNum(s.change1mPct),
    vgmGrade: s.vgmGrade,
    vgmScore: roundNum(s.vgmScore, 1),
    vScore: roundNum(s.vgmBreakdown?.valuePercentile, 1),
    gScore: roundNum(s.vgmBreakdown?.growthPercentile, 1),
    mScore: roundNum(s.vgmBreakdown?.momentumPercentile, 1),
    momentumHorizons: {
      lt: roundNum(mh?.longTerm?.score, 1),
      mt: roundNum(mh?.mediumTerm?.score, 1),
      sw: roundNum(mh?.swing?.score, 1),
      id: roundNum(mh?.intraday?.score, 1),
      alignment: mh?.alignmentTag ?? null,
    },
    rsi: {
      daily14: roundNum(s.swingRsi14, 1),
      weekly14: roundNum(s.weeklyRsi14, 1),
      monthly14: roundNum(s.monthlyRsi14, 1),
    },
    fwdPe: roundNum(s.fwdPe, 1),
    trailingPe: roundNum(s.trailingPe, 1),
    pbRatio: roundNum(s.pbRatio, 2),
    roePct: roundNum(s.roePct, 1),
    rocePct: roundNum(s.rocePct, 1),
    patCagr3yPct: roundNum(s.patCagr3yPct, 1),
    marketCapCr: roundNum(s.marketCapCr, 0),
    above50Dma: s.above50Dma ?? null,
    above200Dma: s.above200Dma ?? null,
    beneishZone: s.forensicProfile?.beneish?.zone ?? s.beneishRiskFlag ?? null,
  };
}

function findMatchingPlaybook(query: string): StrategyPlaybook | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;

  const byId = STRATEGY_PLAYBOOKS.find((p) => p.id.toLowerCase() === q);
  if (byId) return byId;

  if (q.includes('gfs') || (q.includes('dwm') && q.includes('bear'))) {
    return STRATEGY_PLAYBOOKS.find((p) => p.id === '__smart_bear_gfs_dwm') ?? null;
  }
  if (q.includes('early') && q.includes('vgm')) {
    return STRATEGY_PLAYBOOKS.find((p) => p.id === '__smart_vgm_early_ignition') ?? null;
  }

  const tokens = q.split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
  let best: { p: StrategyPlaybook; score: number } | null = null;
  for (const p of STRATEGY_PLAYBOOKS) {
    const hay = `${p.id} ${p.name} ${p.shortName} ${p.category} ${p.direction} ${p.formulaBadge}`.toLowerCase();
    let score = 0;
    if (hay.includes(q)) score += 10;
    for (const t of tokens) {
      if (hay.includes(t)) score += 2;
    }
    if (score > 0 && (!best || score > best.score)) {
      best = { p, score };
    }
  }
  return best && best.score >= 3 ? best.p : null;
}

export interface ToolExecutionAccumulator {
  traces: CopilotToolTrace[];
  inspectedTickers: string[];
  altronTickers: string[];
  comparedTickers: string[];
  watchlistPush?: {
    name: string;
    tickers: string[];
    strategyId?: string;
  };
  screenedSector?: string;
  touchedSectors: boolean;
  touchedFlows: boolean;
  touchedPortfolio: boolean;
  touchedScreener: boolean;
  touchedMarketPulse: boolean;
  touchedMfNews: boolean;
  touchedOptions?: boolean;
  cards: CopilotCard[];
  immediateAction?: CopilotAction;
}

export async function executeCopilotTool(
  name: string,
  args: Record<string, unknown>,
  dataset: MarketDataset,
  context: CopilotContext,
  acc: ToolExecutionAccumulator,
  brokerMeta?: CopilotBrokerMeta,
  deps?: DeskCopilotDependencies
): Promise<Record<string, unknown>> {
  const stocks = dataset.stocks ?? [];

  if (name === 'get_market_pulse') {
    acc.touchedMarketPulse = true;
    const total = stocks.length;
    const advancers = stocks.filter((s) => (s.change1dPct ?? 0) > 0).length;
    const decliners = stocks.filter((s) => (s.change1dPct ?? 0) < 0).length;
    const above50 = stocks.filter((s) => s.above50Dma).length;
    const above200 = stocks.filter((s) => s.above200Dma).length;
    const gradeA = stocks.filter((s) => s.vgmGrade === 'A').length;
    const gradeB = stocks.filter((s) => s.vgmGrade === 'B').length;

    const sorted1d = [...stocks].sort((a, b) => (b.change1dPct ?? 0) - (a.change1dPct ?? 0));
    const topGainers = sorted1d.slice(0, 5).map((s) => ({
      ticker: s.ticker,
      cmp: roundNum(s.cmp, 2),
      change1dPct: roundNum(s.change1dPct, 2),
      vgmGrade: s.vgmGrade,
    }));
    const topLosers = sorted1d
      .slice(-5)
      .reverse()
      .map((s) => ({
        ticker: s.ticker,
        cmp: roundNum(s.cmp, 2),
        change1dPct: roundNum(s.change1dPct, 2),
        vgmGrade: s.vgmGrade,
      }));

    const tape = (dataset.tape ?? []).slice(0, 10).map((t) => ({
      symbol: t.symbol,
      label: t.label,
      lastValue: roundNum(t.lastValue, 2),
      change1dPct: roundNum(t.change1dPct, 2),
      change1mPct: roundNum(t.change1mPct, 2),
    }));

    const flows = (dataset.fiiDiiFlows ?? []).slice(-3);
    const latestFlow = flows.length > 0 ? flows[flows.length - 1] : null;
    const topAlerts = (dataset.alerts ?? []).slice(0, 5).map((a) => ({
      ticker: a.ticker,
      severity: a.severity,
      category: a.category,
      trigger: a.trigger,
    }));

    acc.traces.push({
      name,
      label: 'Market Pulse & Breadth',
      summary: `${advancers} Adv / ${decliners} Dec · ${total > 0 ? Math.round((above200 / total) * 100) : 0}% > 200-DMA`,
    });

    return {
      syncedAtIst: dataset.syncedAtIst,
      universeCount: total,
      tape,
      breadth: {
        advancers,
        decliners,
        unchanged: Math.max(0, total - advancers - decliners),
        advanceDeclineRatio: decliners > 0 ? roundNum(advancers / decliners, 2) : null,
        pctAbove50Dma: total > 0 ? roundNum((above50 / total) * 100, 1) : null,
        pctAbove200Dma: total > 0 ? roundNum((above200 / total) * 100, 1) : null,
        vgmGradeACount: gradeA,
        vgmGradeBCount: gradeB,
      },
      latestFiiDii: latestFlow
        ? {
            date: latestFlow.date,
            fiiNetCr: roundNum(latestFlow.fiiNetCr, 1),
            diiNetCr: roundNum(latestFlow.diiNetCr, 1),
            niftyClose: roundNum(latestFlow.niftyClose, 1),
          }
        : null,
      topGainers,
      topLosers,
      topAlerts,
    };
  }

  if (name === 'get_stock_profile') {
    const tickerArg = typeof args.ticker === 'string' ? args.ticker : '';
    const stock = findStockByQuery(stocks, tickerArg);
    if (!stock) {
      acc.traces.push({
        name,
        label: `Lookup ${tickerArg || 'ticker'}`,
        summary: 'Not found in live Nifty 500 universe',
      });
      return {
        found: false,
        error: `Ticker "${tickerArg}" was not found in the loaded Nifty 500 universe (${stocks.length} stocks).`,
      };
    }

    if (!acc.inspectedTickers.includes(stock.ticker)) {
      acc.inspectedTickers.push(stock.ticker);
    }
    if (!acc.cards.some((c) => c.type === 'stock_snapshot' && c.ticker === stock.ticker)) {
      acc.cards.push({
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
      });
    }

    const upper = stock.ticker.toUpperCase();
    const mfOwn = dataset.stockMfOwnership?.[upper];
    const recentDeals = (dataset.deals ?? [])
      .filter((d) => d.ticker.toUpperCase() === upper)
      .slice(0, 4)
      .map((d) => ({
        date: d.date,
        type: d.dealType,
        side: d.side,
        client: d.entity,
        valueCr: roundNum(d.dealSizeCr, 1),
      }));
    const recentDisclosures = (dataset.reg30Disclosures ?? [])
      .filter((r) => r.ticker.toUpperCase() === upper)
      .slice(0, 4)
      .map((r) => ({
        date: r.timestampIst,
        category: r.category,
        impact: r.impact,
        headline: r.headline,
      }));

    acc.traces.push({
      name,
      label: `Stock Profile · ${stock.ticker}`,
      summary: `CMP ₹${roundNum(stock.cmp)} · VGM ${stock.vgmGrade} (${roundNum(stock.vgmScore, 0)})`,
    });

    return {
      found: true,
      ...summarizeStockCompact(stock),
      evEbitda: roundNum(stock.evEbitda, 1),
      opmPct: roundNum(stock.opmPct, 1),
      revenueCagr3yPct: roundNum(stock.revenueCagr3yPct, 1),
      epsGrowthPct: roundNum(stock.epsGrowthPct, 1),
      dividendYieldPct: roundNum(stock.dividendYieldPct, 2),
      promoterPledgePct: roundNum(stock.promoterPledgePct, 2),
      dma50: roundNum(stock.dma50, 2),
      dma200: roundNum(stock.dma200, 2),
      high52w: roundNum(stock.high52w, 2),
      low52w: roundNum(stock.low52w, 2),
      pctFrom52wHigh:
        stock.high52w && stock.high52w > 0
          ? roundNum(((stock.cmp - stock.high52w) / stock.high52w) * 100, 1)
          : null,
      deliveryPct: roundNum(stock.deliveryPct, 1),
      beta: roundNum(stock.beta, 2),
      forensics: {
        beneishZone: stock.forensicProfile?.beneish?.zone ?? stock.beneishRiskFlag ?? null,
        piotroskiScore: stock.forensicProfile?.piotroski?.score ?? stock.piotroskiFScore ?? null,
        altmanZone: stock.forensicProfile?.altman?.zone ?? null,
      },
      mfOwnership: mfOwn
        ? {
            schemesHolding: mfOwn.schemeCount,
            totalMfHoldingPct: roundNum(mfOwn.totalMfHoldingPct, 2),
            momChangeBps: roundNum(mfOwn.momChangeBps, 1),
          }
        : null,
      recentDeals,
      recentDisclosures,
    };
  }

  if (name === 'get_altron_snapshot') {
    const rawTicker = typeof args.ticker === 'string' ? args.ticker.trim().toUpperCase() : '';
    const resolved =
      findStockByQuery(stocks, rawTicker)?.ticker ??
      rawTicker.replace(/^NSE:/, '').replace(/\.NS$/, '');
    if (!resolved) {
      return { ok: false, error: 'Ticker is required for Altron snapshot.' };
    }

    if (!acc.altronTickers.includes(resolved)) acc.altronTickers.push(resolved);
    if (!acc.inspectedTickers.includes(resolved)) acc.inspectedTickers.push(resolved);

    if (deps?.fetchAltronSnapshot) {
      const custom = await deps.fetchAltronSnapshot(resolved, brokerMeta);
      acc.traces.push({
        name,
        label: `Altron 15m · ${resolved}`,
        summary: String(custom.positionText ?? 'Computed live ORB + MTF snapshot'),
      });
      return custom;
    }

    try {
      const { bundle, bars15m } = await getAltronMtfBundleWithBars({
        symbol: resolved,
        includeLowerTfs: false,
        brokerMeta,
      });
      const result = computeAltronOverlay(bars15m, bundle);
      const hud = result.hud;
      const lastBar = bars15m.length > 0 ? bars15m[bars15m.length - 1] : null;
      const recentMarkers = result.markers.slice(-5).map((m) => ({
        kind: m.kind,
        text: m.text,
        price: roundNum(m.price, 2),
        timeIso: new Date(m.timestamp).toISOString(),
      }));

      acc.traces.push({
        name,
        label: `Altron 15m · ${resolved}`,
        summary: hud
          ? `${hud.side === 1 ? 'Bull' : 'Bear'} ${hud.stars}/5★ · 1D ${trendLabel(hud.t1d)}`
          : 'No intraday bars',
      });

      return {
        ok: Boolean(hud),
        symbol: resolved,
        asOfIso: bundle.asOfIso,
        lastClose15m: lastBar ? roundNum(lastBar.close, 2) : null,
        hud: hud
          ? {
              mtfTrends: {
                t15m: trendLabel(hud.t15m),
                t1h: trendLabel(hud.t1h),
                t4h: trendLabel(hud.t4h),
                t1dHardFilter: trendLabel(hud.t1d),
                t1w: trendLabel(hud.trendTable.t1w),
              },
              primaryEmaTrend: trendLabel(hud.primTrend),
              rsi14_15m: roundNum(hud.rsi, 1),
              advMacd1h: trendLabel(hud.advMacd),
              volumeRatioVs20Sma: roundNum(hud.volRatio, 2),
              volumeOk: hud.volOk,
              orbHigh: roundNum(hud.orH, 2),
              orbLow: roundNum(hud.orL, 2),
              orbStatus: hud.orStatus,
              sniperLine: roundNum(hud.sniperLine, 2),
              sniperDirection: hud.stUp ? 'BULL' : 'BEAR',
              biasSide: hud.side === 1 ? 'BULL' : 'BEAR',
              starScore: `${hud.stars}/5`,
              consecutiveClosesOutsideOrb: { upRun: hud.upRun, dnRun: hud.dnRun },
              tradeState:
                hud.tradeDir === 1 ? 'LONG_ACTIVE' : hud.tradeDir === -1 ? 'SHORT_ACTIVE' : 'FLAT',
              positionText: hud.positionText,
              entry: roundNum(hud.entry, 2),
              stopLoss: roundNum(hud.sl, 2),
              targets: {
                t1: roundNum(hud.tp1, 2),
                t2: roundNum(hud.tp2, 2),
                t3: roundNum(hud.tp3, 2),
              },
              targetsHitCount: hud.hits,
            }
          : null,
        recentSignals: recentMarkers,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch Altron 15m bars';
      acc.traces.push({ name, label: `Altron 15m · ${resolved}`, summary: `Error: ${msg}` });
      return { ok: false, symbol: resolved, error: msg };
    }
  }

  if (name === 'scan_altron_watchlist') {
    const sectorArg = typeof args.sector === 'string' ? args.sector.trim() : '';
    const sideFilter = String(args.sideFilter ?? 'ALL').toUpperCase();
    const minStars = typeof args.minStars === 'number' ? Math.max(0, Math.min(5, args.minStars)) : 3;

    let candidateTickers: string[] = [];
    if (Array.isArray(args.tickers) && args.tickers.length > 0) {
      candidateTickers = args.tickers
        .map((t) => findStockByQuery(stocks, String(t))?.ticker ?? String(t).trim().toUpperCase())
        .filter((t) => t.length > 0)
        .slice(0, 15);
    } else {
      let pool = stocks.filter((s) => isNiftyFnoTicker(s.ticker));
      if (sectorArg) {
        const secLower = sectorArg.toLowerCase();
        pool = pool.filter(
          (s) =>
            (s.sector ?? '').toLowerCase().includes(secLower) ||
            (s.macroSector ?? '').toLowerCase().includes(secLower) ||
            (s.industry ?? '').toLowerCase().includes(secLower)
        );
      }
      // Pick the most active intraday / high-conviction F&O movers (top 12 for fast latency)
      pool = [...pool].sort(
        (a, b) =>
          Math.abs(b.change1dPct ?? 0) * 1.5 +
          (b.vgmScore ?? 0) * 0.05 -
          (Math.abs(a.change1dPct ?? 0) * 1.5 + (a.vgmScore ?? 0) * 0.05)
      );
      candidateTickers = pool.slice(0, 12).map((s) => s.ticker);
    }

    if (candidateTickers.length === 0) {
      acc.traces.push({
        name,
        label: 'Altron 15m Batch Scan',
        summary: 'No matching F&O candidates',
      });
      return { ok: false, scannedCount: 0, matches: [], error: 'No matching F&O tickers to scan.' };
    }

    if (deps?.scanAltronWatchlist) {
      const custom = await deps.scanAltronWatchlist(candidateTickers, brokerMeta);
      acc.traces.push({
        name,
        label: 'Altron 15m Batch Scan',
        summary: `Scanned ${candidateTickers.length} symbols`,
      });
      return custom;
    }

    try {
      const scan = await scanWatchlistWithAltron({
        tickers: candidateTickers,
        brokerMeta,
      });

      const statusRank = (st: string) =>
        st === 'BUY' || st === 'SELL' ? 3 : st === 'ARMED_LONG' || st === 'ARMED_SHORT' ? 2 : 1;

      const filtered = scan.items
        .filter((item) => {
          if (sideFilter === 'LONG' && item.side !== 'LONG') return false;
          if (sideFilter === 'SHORT' && item.side !== 'SHORT') return false;
          return item.stars >= minStars || item.status !== 'FLAT';
        })
        .sort((a, b) => statusRank(b.status) - statusRank(a.status) || b.stars - a.stars);

      const top = filtered.slice(0, 10);
      for (const item of top.slice(0, 3)) {
        if (!acc.altronTickers.includes(item.symbol)) acc.altronTickers.push(item.symbol);
        if (!acc.inspectedTickers.includes(item.symbol)) acc.inspectedTickers.push(item.symbol);
      }

      if (top.length >= 2) {
        acc.watchlistPush = {
          name: sectorArg ? `Altron 15m · ${sectorArg}` : 'Copilot Altron 15m Scan',
          tickers: top.map((i) => i.symbol),
          strategyId: '__altron_5star_orb',
        };
      }

      acc.traces.push({
        name,
        label: sectorArg ? `Altron Scan · ${sectorArg}` : 'Altron 15m F&O Scan',
        summary: `${top.length} setups found across ${scan.scannedCount} scanned`,
      });

      return {
        ok: true,
        scannedCount: scan.scannedCount,
        sideFilter,
        minStars,
        matchCount: filtered.length,
        matches: top.map((i) => ({
          symbol: i.symbol,
          status: i.status,
          side: i.side,
          stars: `${i.stars}/5`,
          t1dFilter: trendLabel(i.t1d),
          cmp: roundNum(i.cmp, 2),
          orbHigh: roundNum(i.orH, 2),
          orbLow: roundNum(i.orL, 2),
          entry: roundNum(i.entry, 2),
          sl: roundNum(i.sl, 2),
          tp1: roundNum(i.tp1, 2),
          tp2: roundNum(i.tp2, 2),
          rsi: roundNum(i.rsi, 1),
          volRatio: roundNum(i.volRatio, 2),
          positionText: i.positionText,
        })),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Altron batch scan failed';
      acc.traces.push({ name, label: 'Altron 15m Scan', summary: `Error: ${msg}` });
      return { ok: false, error: msg };
    }
  }

  if (name === 'screen_stocks_or_playbook') {
    acc.touchedScreener = true;
    const playbookQuery = typeof args.playbookQuery === 'string' ? args.playbookQuery.trim() : '';
    const limit = Math.min(20, Math.max(1, Number(args.limit) || 10));
    const fnoOnly = Boolean(args.fnoOnly);
    const sectorArg = typeof args.sector === 'string' ? args.sector.trim() : '';
    if (sectorArg) acc.screenedSector = sectorArg;

    if (playbookQuery.toLowerCase() === 'list') {
      acc.traces.push({
        name,
        label: 'Playbook Directory',
        summary: `${STRATEGY_PLAYBOOKS.length} prebuilt playbooks`,
      });
      return {
        mode: 'PLAYBOOK_LIST',
        totalPlaybooks: STRATEGY_PLAYBOOKS.length,
        playbooks: STRATEGY_PLAYBOOKS.map((p) => ({
          id: p.id,
          shortName: p.shortName,
          direction: p.direction,
          category: p.category,
          horizon: p.momentumHorizon,
          formula: p.formulaBadge,
        })),
      };
    }

    if (playbookQuery) {
      const pb = findMatchingPlaybook(playbookQuery);
      if (pb) {
        if (pb.requiresDwmRsiSync && deps?.hydrateDwmRsiIfNeeded) {
          const hydratedCount = stocks.filter(
            (s) => typeof s.weeklyRsi14 === 'number' && typeof s.monthlyRsi14 === 'number'
          ).length;
          if (hydratedCount < 20) {
            await deps.hydrateDwmRsiIfNeeded(dataset);
          }
        }
        const sectorRankings = computeSectorRankings(stocks);
        const sectorQuadrantMap = new Map(sectorRankings.map((r) => [r.sector, r.quadrant]));
        const ctx = buildPlaybookContext({
          stockMfOwnership: dataset.stockMfOwnership,
          sectorQuadrantMap,
          deals: dataset.deals,
          disclosures: dataset.reg30Disclosures,
        });
        let matched = evaluateStrategyPlaybook(pb, stocks, ctx, { fnoOnly, limit: 0 });
        if (sectorArg) {
          const secLower = sectorArg.toLowerCase();
          matched = matched.filter(
            (s) =>
              (s.sector ?? '').toLowerCase().includes(secLower) ||
              (s.macroSector ?? '').toLowerCase().includes(secLower) ||
              (s.industry ?? '').toLowerCase().includes(secLower)
          );
        }
        const top = matched.slice(0, limit);
        for (const s of top.slice(0, 3)) {
          if (!acc.inspectedTickers.includes(s.ticker)) acc.inspectedTickers.push(s.ticker);
        }
        if (matched.length >= 2) {
          acc.watchlistPush = {
            name: pb.shortName,
            tickers: matched.slice(0, 25).map((s) => s.ticker),
          };
        }
        acc.traces.push({
          name,
          label: `Playbook · ${pb.shortName}`,
          summary: `${matched.length} live match${matched.length === 1 ? '' : 'es'}`,
        });
        return {
          mode: 'PLAYBOOK',
          playbook: {
            id: pb.id,
            name: pb.name,
            direction: pb.direction,
            category: pb.category,
            formulaBadge: pb.formulaBadge,
            rationale: pb.rationale,
          },
          totalMatches: matched.length,
          showing: top.length,
          matches: top.map((s) => summarizeStockCompact(s)),
        };
      }
    }

    const gradesSet = Array.isArray(args.vgmGrades)
      ? new Set(args.vgmGrades.map((g) => String(g).trim().toUpperCase()))
      : null;

    let filtered = stocks.filter((s) => {
      if (fnoOnly && !isNiftyFnoTicker(s.ticker)) return false;
      if (sectorArg) {
        const secLower = sectorArg.toLowerCase();
        const matchesSec =
          (s.sector ?? '').toLowerCase().includes(secLower) ||
          (s.macroSector ?? '').toLowerCase().includes(secLower) ||
          (s.industry ?? '').toLowerCase().includes(secLower);
        if (!matchesSec) return false;
      }
      if (gradesSet && gradesSet.size > 0 && !gradesSet.has(s.vgmGrade.toUpperCase())) return false;
      if (typeof args.minVgmScore === 'number' && s.vgmScore < args.minVgmScore) return false;
      const pe = s.fwdPe || s.trailingPe;
      if (typeof args.maxPe === 'number' && (!pe || pe <= 0 || pe > args.maxPe)) return false;
      if (typeof args.minRoe === 'number' && (s.roePct ?? -999) < args.minRoe) return false;
      if (typeof args.minRoce === 'number' && (s.rocePct ?? -999) < args.minRoce) return false;
      if (typeof args.above200Dma === 'boolean' && Boolean(s.above200Dma) !== args.above200Dma) {
        return false;
      }
      if (typeof args.minDailyRsi === 'number' && (s.swingRsi14 ?? -1) < args.minDailyRsi) return false;
      if (typeof args.maxDailyRsi === 'number' && (s.swingRsi14 ?? 999) > args.maxDailyRsi) return false;
      if (typeof args.maxWeeklyRsi === 'number' && (s.weeklyRsi14 ?? 999) > args.maxWeeklyRsi) {
        return false;
      }
      if (typeof args.maxMonthlyRsi === 'number' && (s.monthlyRsi14 ?? 999) > args.maxMonthlyRsi) {
        return false;
      }
      const mh = s.vgmBreakdown?.momentumHorizons;
      const lt = mh?.longTerm?.score ?? null;
      const sw = mh?.swing?.score ?? null;
      if (typeof args.minLtMomentum === 'number' && (lt === null || lt < args.minLtMomentum)) {
        return false;
      }
      if (typeof args.maxLtMomentum === 'number' && (lt === null || lt > args.maxLtMomentum)) {
        return false;
      }
      if (typeof args.minSwingMomentum === 'number' && (sw === null || sw < args.minSwingMomentum)) {
        return false;
      }
      if (typeof args.maxSwingMomentum === 'number' && (sw === null || sw > args.maxSwingMomentum)) {
        return false;
      }
      return true;
    });

    const sortBy = typeof args.sortBy === 'string' ? args.sortBy : 'vgmScore';
    const dir = String(args.sortDir ?? 'desc').toLowerCase() === 'asc' ? 1 : -1;
    const metricVal = (s: StockRecord): number => {
      const mh = s.vgmBreakdown?.momentumHorizons;
      switch (sortBy) {
        case 'change1dPct':
          return s.change1dPct ?? 0;
        case 'change1mPct':
          return s.change1mPct ?? 0;
        case 'ltMomentum':
          return mh?.longTerm?.score ?? 0;
        case 'swingMomentum':
          return mh?.swing?.score ?? 0;
        case 'intradayMomentum':
          return mh?.intraday?.score ?? 0;
        case 'dailyRsi':
          return s.swingRsi14 ?? 50;
        case 'fwdPe':
          return s.fwdPe || s.trailingPe || 999;
        case 'roePct':
          return s.roePct ?? 0;
        case 'marketCapCr':
          return s.marketCapCr ?? 0;
        default:
          return s.vgmScore ?? 0;
      }
    };
    filtered = [...filtered].sort((a, b) => (metricVal(a) - metricVal(b)) * dir);
    const top = filtered.slice(0, limit);
    for (const s of top.slice(0, 3)) {
      if (!acc.inspectedTickers.includes(s.ticker)) acc.inspectedTickers.push(s.ticker);
    }
    if (filtered.length >= 2) {
      acc.watchlistPush = {
        name: sectorArg ? `Copilot Screen · ${sectorArg}` : 'Copilot Live Screen',
        tickers: filtered.slice(0, 25).map((s) => s.ticker),
      };
    }

    acc.traces.push({
      name,
      label: sectorArg ? `Screener · ${sectorArg}` : 'Live Nifty 500 Screener',
      summary: `${filtered.length} matches (showing top ${top.length})`,
    });

    return {
      mode: 'CUSTOM_SCREEN',
      totalMatches: filtered.length,
      showing: top.length,
      sortBy,
      matches: top.map((s) => summarizeStockCompact(s)),
    };
  }

  if (name === 'get_sector_heatmap_and_rrg') {
    acc.touchedSectors = true;
    const baseline = String(args.baseline ?? 'PREV_CLOSE').toUpperCase();
    const rrgRankings = computeSectorRankings(stocks).map((r) => ({
      sector: r.sector,
      quadrant: r.quadrant,
      stockCount: r.stockCount,
      avgVgmScore: roundNum(r.avgVgmScore, 1),
      change1mPct: roundNum(r.change1mPct, 2),
      rsRatio: roundNum(r.rsRatio, 2),
      rsMomentum: roundNum(r.rsMomentum, 2),
    }));

    let intradayIndices: Record<string, unknown> | null = null;
    try {
      if (deps?.fetchSectoralIntraday) {
        intradayIndices = await deps.fetchSectoralIntraday(brokerMeta);
      } else {
        const snap = await getSectoralIndicesIntradaySnapshot({
          brokerConfig:
            brokerMeta?.apiKey && brokerMeta?.accessToken
              ? {
                  brokerId: brokerMeta.brokerId ?? 'FYERS',
                  apiKey: brokerMeta.apiKey,
                  accessToken: brokerMeta.accessToken,
                }
              : undefined,
        });
        const sortedTiles = [...snap.indices].sort((a, b) => {
          const av = baseline === 'TODAY_OPEN' ? (a.openReturnPct ?? -999) : (a.prevCloseReturnPct ?? -999);
          const bv = baseline === 'TODAY_OPEN' ? (b.openReturnPct ?? -999) : (b.prevCloseReturnPct ?? -999);
          return bv - av;
        });
        intradayIndices = {
          syncedAtIst: snap.syncedAtIst,
          sessionDateIso: snap.sessionDateIso,
          indices: sortedTiles.map((t) => ({
            name: t.name,
            symbol: t.symbol,
            mappedSector: t.mappedSector,
            lastPrice: roundNum(t.last, 2),
            changeFromPrevClosePct: roundNum(t.prevCloseReturnPct, 2),
            changeFromOpenPct: roundNum(t.openReturnPct, 2),
            source: t.feedSource,
          })),
        };
      }
    } catch {
      intradayIndices = null;
    }

    acc.traces.push({
      name,
      label: 'Sector Heatmap & RRG',
      summary: `${rrgRankings.length} RRG sectors · live intraday indices`,
    });

    return {
      baseline,
      intradayIndices,
      rrgRankings,
    };
  }

  if (name === 'compare_peers') {
    const rawList = Array.isArray(args.tickers) ? args.tickers.map((x) => String(x)) : [];
    const found: StockRecord[] = [];
    const missing: string[] = [];
    for (const q of rawList.slice(0, 5)) {
      const match = findStockByQuery(stocks, q);
      if (match) {
        if (!found.some((f) => f.ticker === match.ticker)) found.push(match);
      } else if (q.trim()) {
        missing.push(q.trim());
      }
    }
    acc.comparedTickers = found.map((f) => f.ticker);
    for (const f of found.slice(0, 2)) {
      if (!acc.inspectedTickers.includes(f.ticker)) acc.inspectedTickers.push(f.ticker);
    }

    acc.traces.push({
      name,
      label: `Peer Compare · ${found.map((f) => f.ticker).join(' vs ') || 'None'}`,
      summary: `${found.length} stocks compared`,
    });

    return {
      comparedCount: found.length,
      missing,
      peers: found.map((s) => ({
        ...summarizeStockCompact(s),
        evEbitda: roundNum(s.evEbitda, 1),
        opmPct: roundNum(s.opmPct, 1),
        revenueCagr3yPct: roundNum(s.revenueCagr3yPct, 1),
        deliveryPct: roundNum(s.deliveryPct, 1),
        piotroskiScore: s.forensicProfile?.piotroski?.score ?? s.piotroskiFScore ?? null,
      })),
    };
  }

  if (name === 'get_flows_deals_disclosures') {
    acc.touchedFlows = true;
    const tickerFilter = typeof args.ticker === 'string' ? args.ticker.trim().toUpperCase() : '';
    const category = String(args.category ?? 'ALL').toUpperCase();

    const recentFlows = (dataset.fiiDiiFlows ?? []).slice(-5).map((f) => ({
      date: f.date,
      fiiNetCr: roundNum(f.fiiNetCr, 1),
      diiNetCr: roundNum(f.diiNetCr, 1),
      niftyClose: roundNum(f.niftyClose, 1),
    }));
    const sumFii5d = recentFlows.reduce((sum, f) => sum + (f.fiiNetCr ?? 0), 0);
    const sumDii5d = recentFlows.reduce((sum, f) => sum + (f.diiNetCr ?? 0), 0);

    const deals = (dataset.deals ?? [])
      .filter((d) => !tickerFilter || d.ticker.toUpperCase() === tickerFilter)
      .slice(0, 8)
      .map((d) => ({
        date: d.date,
        ticker: d.ticker,
        dealType: d.dealType,
        side: d.side,
        clientName: d.entity,
        valueCr: roundNum(d.dealSizeCr, 1),
      }));

    const disclosures = (dataset.reg30Disclosures ?? [])
      .filter((r) => !tickerFilter || r.ticker.toUpperCase() === tickerFilter)
      .slice(0, 8)
      .map((r) => ({
        ticker: r.ticker,
        timestampIst: r.timestampIst,
        category: r.category,
        impact: r.impact,
        headline: r.headline,
      }));

    const calendars = (dataset.calendars ?? [])
      .filter((c) => !tickerFilter || (c.ticker ?? '').toUpperCase() === tickerFilter)
      .slice(0, 8)
      .map((c) => ({
        date: c.date,
        ticker: c.ticker ?? null,
        category: c.category,
        title: c.title,
      }));

    acc.traces.push({
      name,
      label: tickerFilter ? `Flows & Filings · ${tickerFilter}` : 'Flows, Deals & Reg-30',
      summary: `${recentFlows.length} flow days · ${deals.length} deals · ${disclosures.length} filings`,
    });

    return {
      tickerFilter: tickerFilter || null,
      category,
      fiiDiiSummary5d:
        category === 'ALL' || category === 'FLOWS'
          ? {
              fii5dNetCr: roundNum(sumFii5d, 1),
              dii5dNetCr: roundNum(sumDii5d, 1),
              sessions: recentFlows,
            }
          : undefined,
      deals: category === 'ALL' || category === 'DEALS' ? deals : undefined,
      reg30Disclosures: category === 'ALL' || category === 'DISCLOSURES' ? disclosures : undefined,
      upcomingEvents: category === 'ALL' || category === 'CALENDARS' ? calendars : undefined,
    };
  }

  if (name === 'get_mutual_fund_and_news_intel') {
    acc.touchedMfNews = true;
    const rawTicker = typeof args.ticker === 'string' ? args.ticker.trim() : '';
    const resolvedTicker = rawTicker ? findStockByQuery(stocks, rawTicker)?.ticker ?? rawTicker.toUpperCase() : '';
    const categoryArg = typeof args.category === 'string' ? args.category.trim().toLowerCase() : '';
    const queryArg = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
    const sectorArg = typeof args.sector === 'string' ? args.sector.trim().toLowerCase() : '';

    if (resolvedTicker && !acc.inspectedTickers.includes(resolvedTicker)) {
      acc.inspectedTickers.push(resolvedTicker);
    }

    const mfOwn = resolvedTicker ? dataset.stockMfOwnership?.[resolvedTicker.toUpperCase()] : null;

    let schemes = dataset.mutualFunds ?? [];
    if (categoryArg) {
      schemes = schemes.filter((m) => m.category.toLowerCase().includes(categoryArg));
    }
    if (queryArg) {
      schemes = schemes.filter(
        (m) =>
          m.schemeName.toLowerCase().includes(queryArg) ||
          m.amc.toLowerCase().includes(queryArg) ||
          m.category.toLowerCase().includes(queryArg)
      );
    }
    const topSchemes = [...schemes]
      .sort((a, b) => (b.return3yPct || b.return1yPct || 0) - (a.return3yPct || a.return1yPct || 0))
      .slice(0, 6)
      .map((m) => ({
        schemeName: m.schemeName,
        amc: m.amc,
        category: m.category,
        aumCr: roundNum(m.aumCr, 0),
        return1yPct: roundNum(m.return1yPct, 1),
        return3yPct: roundNum(m.return3yPct, 1),
        sharpe: roundNum(m.sharpe, 2),
        expenseRatio: roundNum(m.expenseRatio, 2),
      }));

    let news = dataset.news ?? [];
    if (resolvedTicker) {
      const upper = resolvedTicker.toUpperCase();
      news = news.filter(
        (n) =>
          n.affectedTickers.some((t) => t.toUpperCase() === upper) ||
          n.headline.toUpperCase().includes(upper)
      );
    } else if (sectorArg) {
      news = news.filter(
        (n) =>
          n.affectedSectors.some((s) => s.toLowerCase().includes(sectorArg)) ||
          n.headline.toLowerCase().includes(sectorArg)
      );
    } else if (queryArg) {
      news = news.filter(
        (n) =>
          n.headline.toLowerCase().includes(queryArg) ||
          n.impactSummary.toLowerCase().includes(queryArg) ||
          n.affectedSectors.some((s) => s.toLowerCase().includes(queryArg))
      );
    }
    const positiveCount = news.filter((n) => n.sentiment === 'POSITIVE').length;
    const negativeCount = news.filter((n) => n.sentiment === 'NEGATIVE').length;
    const neutralCount = news.length - positiveCount - negativeCount;

    const topNews = news.slice(0, 8).map((n) => ({
      headline: n.headline,
      source: n.source,
      publishedAt: n.publishedAt,
      sentiment: n.sentiment,
      plLineItem: n.plLineItem,
      affectedSectors: n.affectedSectors.slice(0, 3),
      affectedTickers: n.affectedTickers.slice(0, 4),
      impactSummary: n.impactSummary,
    }));

    acc.traces.push({
      name,
      label: resolvedTicker
        ? `MF & News · ${resolvedTicker}`
        : sectorArg
        ? `News Impact · ${args.sector}`
        : 'Mutual Funds & News Intel',
      summary: `${topSchemes.length} schemes · ${topNews.length} headlines`,
    });

    return {
      ticker: resolvedTicker || null,
      sector: sectorArg || null,
      newsSentimentSummary: {
        totalMatched: news.length,
        positive: positiveCount,
        negative: negativeCount,
        neutral: neutralCount,
      },
      stockMfOwnership: mfOwn
        ? {
            schemeCount: mfOwn.schemeCount,
            amcCount: mfOwn.amcCount,
            totalMfHoldingPct: roundNum(mfOwn.totalMfHoldingPct, 2),
            totalMfValueCr: roundNum(mfOwn.totalMfValueCr, 0),
            momChangeBps: roundNum(mfOwn.momChangeBps, 1),
            newEntriesCount: mfOwn.newEntriesCount,
            increasedCount: mfOwn.increasedCount,
            reducedCount: mfOwn.reducedCount,
            exitsCount: mfOwn.exitsCount,
            topHolders: (mfOwn.holders ?? []).slice(0, 4).map((h) => ({
              schemeName: h.schemeName,
              amc: h.amc,
              weightPct: roundNum(h.weightPct, 2),
            })),
          }
        : null,
      topSchemes,
      newsHeadlines: topNews,
    };
  }

  if (name === 'get_portfolio_diagnostics') {
    acc.touchedPortfolio = true;
    const summary = context.portfolioSummary;
    const holdings = summary?.topHoldings ?? [];
    if (holdings.length === 0) {
      acc.traces.push({
        name,
        label: 'Portfolio Diagnostics',
        summary: 'No active holdings provided',
      });
      return {
        hasHoldings: false,
        message: 'No holdings are currently loaded in the active portfolio.',
      };
    }

    const enriched = holdings.map((h) => {
      const live = findStockByQuery(stocks, h.ticker);
      return {
        ticker: h.ticker,
        quantity: h.quantity,
        avgCost: roundNum(h.avgCost, 2),
        cmp: roundNum(live?.cmp ?? h.cmp, 2),
        weightPct: roundNum(h.weightPct, 1),
        pnlPct: roundNum(h.pnlPct, 1),
        sector: live?.sector ?? live?.macroSector ?? h.sector ?? 'Other',
        vgmGrade: live?.vgmGrade ?? null,
        vgmScore: roundNum(live?.vgmScore, 1),
        beta: roundNum(live?.beta, 2),
        above200Dma: live?.above200Dma ?? null,
        ltMomentum: roundNum(live?.vgmBreakdown?.momentumHorizons?.longTerm?.score, 1),
        beneishZone: live?.forensicProfile?.beneish?.zone ?? live?.beneishRiskFlag ?? null,
        promoterPledgePct: roundNum(live?.promoterPledgePct, 1),
      };
    });

    const sectorWeights: Record<string, number> = {};
    let totalW = 0;
    let betaW = 0;
    let betaNum = 0;
    let vgmW = 0;
    let vgmNum = 0;
    let above200Weight = 0;
    let known200Weight = 0;

    for (const h of enriched) {
      const w = h.weightPct ?? 0;
      totalW += w;
      sectorWeights[h.sector] = (sectorWeights[h.sector] ?? 0) + w;
      if (typeof h.beta === 'number' && w > 0) {
        betaW += w;
        betaNum += h.beta * w;
      }
      if (typeof h.vgmScore === 'number' && w > 0) {
        vgmW += w;
        vgmNum += h.vgmScore * w;
      }
      if (h.above200Dma !== null && w > 0) {
        known200Weight += w;
        if (h.above200Dma) above200Weight += w;
      }
    }

    const weightedBeta = betaW > 0 ? roundNum(betaNum / betaW, 2) : null;
    const weightedVgmScore = vgmW > 0 ? roundNum(vgmNum / vgmW, 1) : null;
    const above200DmaWeightPct = known200Weight > 0 ? roundNum((above200Weight / known200Weight) * 100, 1) : null;
    const totalVal = typeof summary?.totalValueInr === 'number' ? summary.totalValueInr : null;
    const stressDown5PctInr =
      totalVal !== null && weightedBeta !== null ? Math.round(-0.05 * weightedBeta * totalVal) : null;

    const sortedSectors = Object.entries(sectorWeights)
      .map(([sector, weightPct]) => ({ sector, weightPct: roundNum(weightPct, 1) }))
      .sort((a, b) => (b.weightPct ?? 0) - (a.weightPct ?? 0));

    const below200Dma = enriched.filter((h) => h.above200Dma === false).map((h) => h.ticker);
    const weakLtMomentum = enriched
      .filter((h) => typeof h.ltMomentum === 'number' && h.ltMomentum < 40)
      .map((h) => ({ ticker: h.ticker, ltMomentum: h.ltMomentum }));
    const forensicFlags = enriched
      .filter(
        (h) =>
          (h.beneishZone && h.beneishZone !== 'CLEAN') ||
          (typeof h.promoterPledgePct === 'number' && h.promoterPledgePct > 10)
      )
      .map((h) => ({
        ticker: h.ticker,
        beneishZone: h.beneishZone,
        promoterPledgePct: h.promoterPledgePct,
      }));
    const concentratedStocks = enriched
      .filter((h) => (h.weightPct ?? 0) > 20)
      .map((h) => ({ ticker: h.ticker, weightPct: h.weightPct }));

    acc.cards.push({
      type: 'portfolio_audit',
      portfolioName: summary?.name ?? 'Active Portfolio',
      holdingsCount: summary?.holdingsCount ?? enriched.length,
      totalValueInr: roundNum(totalVal, 0),
      weightedBeta,
      weightedVgm: weightedVgmScore,
      above200DmaWeightPct,
      below200DmaTickers: below200Dma,
      forensicTickers: forensicFlags.map((f) => f.ticker),
      topSector: sortedSectors[0]?.sector ?? null,
      topSectorWeightPct: sortedSectors[0]?.weightPct ?? null,
      stressDown5PctInr,
    });

    acc.traces.push({
      name,
      label: 'Portfolio Diagnostics',
      summary: `${enriched.length} holdings · β ${weightedBeta ?? '—'} · ${below200Dma.length} <200D`,
    });

    return {
      hasHoldings: true,
      portfolioName: summary?.name ?? 'Active Portfolio',
      holdingsCount: summary?.holdingsCount ?? enriched.length,
      totalValueInr: roundNum(totalVal, 0),
      totalWeightCoveredPct: roundNum(totalW, 1),
      weightedBeta,
      weightedVgmScore,
      above200DmaWeightPct,
      stressTestNiftyMinus5PctInr: stressDown5PctInr,
      sectorWeightsPct: sortedSectors,
      concentratedStocks,
      below200Dma,
      weakLtMomentum,
      forensicFlags,
      holdings: enriched,
    };
  }

  const extResult = await executeExtensionCopilotTool(
    name,
    args,
    dataset,
    context,
    acc,
    findStockByQuery,
    brokerMeta,
    deps
  );
  if (extResult !== null) {
    return extResult;
  }

  return { error: `Unknown tool "${name}"` };
}

export function extractDetectedTickers(
  reply: string,
  acc: ToolExecutionAccumulator,
  stocks: StockRecord[]
): string[] {
  const validSet = new Set(stocks.map((s) => s.ticker.toUpperCase()));
  const ordered: string[] = [];
  const push = (t: string) => {
    const up = t.toUpperCase();
    if (validSet.has(up) && !ordered.includes(up)) ordered.push(up);
  };

  for (const t of acc.altronTickers) push(t);
  for (const t of acc.comparedTickers) push(t);
  for (const t of acc.inspectedTickers) push(t);
  if (acc.watchlistPush) {
    for (const t of acc.watchlistPush.tickers.slice(0, 6)) push(t);
  }

  // Also scan uppercase tokens in reply that match known NSE symbols (length >= 3 to skip noise like 'IT', 'ON')
  const matches = reply.match(/\b[A-Z][A-Z0-9&-]{2,18}\b/g) ?? [];
  for (const m of matches) {
    if (ordered.length >= 8) break;
    push(m);
  }

  return ordered.slice(0, 8);
}

export function deriveActionsAndFollowUps(
  acc: ToolExecutionAccumulator,
  context: CopilotContext
): { actions: CopilotAction[]; followUps: string[] } {
  const actions: CopilotAction[] = [];
  const followUps: string[] = [];

  if (acc.watchlistPush && acc.watchlistPush.tickers.length >= 2) {
    actions.push({
      type: 'PUSH_WATCHLIST_TO_CHARTS',
      label: `Send ${acc.watchlistPush.tickers.length} to Charts Watchlist`,
      name: acc.watchlistPush.name,
      tickers: acc.watchlistPush.tickers,
      strategyId: acc.watchlistPush.strategyId,
    });
  }

  if (acc.comparedTickers.length >= 2) {
    actions.push({
      type: 'COMPARE_PEERS',
      label: `Compare ${acc.comparedTickers.slice(0, 3).join(' vs ')}`,
      tickers: acc.comparedTickers.slice(0, 5),
    });
  }

  const primaryTicker = acc.altronTickers[0] ?? acc.inspectedTickers[0] ?? null;
  if (primaryTicker) {
    actions.push({
      type: 'OPEN_CHART_ALTRON',
      label: `Altron 15m · ${primaryTicker}`,
      ticker: primaryTicker,
    });
    actions.push({
      type: 'OPEN_CHART',
      label: `Chart · ${primaryTicker}`,
      ticker: primaryTicker,
    });
    actions.push({
      type: 'INSPECT_STOCK',
      label: `Inspect ${primaryTicker}`,
      ticker: primaryTicker,
    });
    if (!acc.watchlistPush && acc.comparedTickers.length < 2) {
      actions.push({
        type: 'OPEN_RESEARCH_STUDIO',
        label: `Research Note · ${primaryTicker}`,
        ticker: primaryTicker,
      });
    }
  }

  if (acc.touchedScreener) {
    actions.push({
      type: 'OPEN_SCREENER',
      label: acc.screenedSector ? `Screener · ${acc.screenedSector}` : 'Open Screener',
      sector: acc.screenedSector,
    });
  }

  if (acc.touchedSectors) {
    actions.push({
      type: 'NAVIGATE_SECTION',
      label: 'Sector Heatmap & RRG',
      section: 'sectors',
    });
  }

  if (acc.touchedFlows) {
    actions.push({
      type: 'NAVIGATE_SECTION',
      label: 'Flows & Deals',
      section: 'flows',
    });
  }

  if (acc.touchedMfNews) {
    actions.push({
      type: 'NAVIGATE_SECTION',
      label: 'Mutual Funds Desk',
      section: 'mutual-funds',
    });
  }

  if (acc.touchedPortfolio && context.activeSection !== 'portfolio') {
    actions.push({
      type: 'NAVIGATE_SECTION',
      label: 'Portfolio Quant',
      section: 'portfolio',
    });
  }

  if (acc.touchedOptions && context.activeSection !== 'options-opstra') {
    actions.push({
      type: 'NAVIGATE_SECTION',
      label: 'Options & Strategy Lab',
      section: 'options-opstra',
    });
  }

  if (primaryTicker) {
    if (!acc.altronTickers.includes(primaryTicker)) {
      followUps.push(`Check ${primaryTicker} Altron 15m ORB & Sniper Line`);
    } else {
      followUps.push(`Check ${primaryTicker} VGM fundamentals & MF ownership`);
    }
    followUps.push(`Any bulk deals, news, or Reg-30 filings for ${primaryTicker}?`);
  }
  if (acc.touchedMarketPulse || acc.touchedSectors) {
    followUps.push('Scan top F&O leaders for live Altron 4-star/5-star ORB setups');
  }
  if (acc.touchedScreener) {
    followUps.push('Run the GFS Bearish DWM swing scanner on F&O stocks');
  }
  if (followUps.length < 3) {
    followUps.push('Give me the live market pulse, Nifty breadth & FII/DII flows');
  }
  if (followUps.length < 3) {
    followUps.push('Which NSE sectors are leading today vs prev close?');
  }

  return {
    actions: actions.slice(0, 6),
    followUps: Array.from(new Set(followUps)).slice(0, 3),
  };
}

export function validateCopilotRequest(body: unknown): {
  ok: true;
  messages: CopilotMessage[];
  context: CopilotContext;
  depth: CopilotDepthMode;
  webSearch: boolean;
  localOnly: boolean;
} | {
  ok: false;
  error: string;
} {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const rawMessages = (body as { messages?: unknown }).messages;
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
    return { ok: false, error: 'Provide at least one message in messages[].' };
  }

  const normalized: CopilotMessage[] = [];
  for (const item of rawMessages.slice(-MAX_HISTORY_MESSAGES)) {
    if (!item || typeof item !== 'object') continue;
    const role = (item as { role?: unknown }).role;
    const content = (item as { content?: unknown }).content;
    if ((role === 'user' || role === 'assistant') && typeof content === 'string') {
      const trimmed = content.trim();
      if (trimmed.length > 0) {
        normalized.push({
          role,
          content: trimmed.slice(0, 2500),
        });
      }
    }
  }

  if (normalized.length === 0 || normalized[normalized.length - 1].role !== 'user') {
    return { ok: false, error: 'The latest message must be a non-empty user prompt.' };
  }

  const rawDepth = (body as { depth?: unknown }).depth;
  const depth: CopilotDepthMode = rawDepth === 'deep' ? 'deep' : 'quick';

  const rawCtx = (body as { context?: unknown }).context;
  const context: CopilotContext = {};
  if (rawCtx && typeof rawCtx === 'object') {
    const c = rawCtx as Record<string, unknown>;
    if (typeof c.activeSection === 'string') context.activeSection = c.activeSection.slice(0, 60);
    if (typeof c.activeTicker === 'string' && c.activeTicker.trim()) {
      context.activeTicker = c.activeTicker.trim().toUpperCase().slice(0, 30);
    }
    if (typeof c.watchlistName === 'string' && c.watchlistName.trim()) {
      context.watchlistName = c.watchlistName.trim().slice(0, 80);
    }
    if (Array.isArray(c.watchlistTickers)) {
      const cleanedWl = Array.from(
        new Set(
          c.watchlistTickers
            .slice(0, 45)
            .map((t) => String(t ?? '').trim().toUpperCase().slice(0, 30))
            .filter(Boolean)
        )
      );
      if (cleanedWl.length > 0) context.watchlistTickers = cleanedWl;
    }
    if (c.portfolioSummary && typeof c.portfolioSummary === 'object') {
      const ps = c.portfolioSummary as Record<string, unknown>;
      const topHoldings = Array.isArray(ps.topHoldings)
        ? ps.topHoldings
            .slice(0, 25)
            .filter((h): h is Record<string, unknown> => Boolean(h && typeof h === 'object'))
            .map((h) => ({
              ticker: String(h.ticker ?? '').trim().toUpperCase().slice(0, 30),
              quantity: Number(h.quantity) || 0,
              avgCost: Number(h.avgCost) || 0,
              cmp: typeof h.cmp === 'number' ? h.cmp : undefined,
              weightPct: typeof h.weightPct === 'number' ? h.weightPct : undefined,
              pnlPct: typeof h.pnlPct === 'number' ? h.pnlPct : undefined,
              sector: typeof h.sector === 'string' ? h.sector.slice(0, 40) : undefined,
            }))
            .filter((h) => h.ticker.length > 0)
        : [];
      context.portfolioSummary = {
        name: typeof ps.name === 'string' ? ps.name.slice(0, 80) : undefined,
        holdingsCount: Number(ps.holdingsCount) || topHoldings.length,
        totalValueInr: typeof ps.totalValueInr === 'number' ? ps.totalValueInr : undefined,
        topHoldings,
      };
    }
  }

  const rawWebSearch = (body as { webSearch?: unknown }).webSearch;
  const webSearch = rawWebSearch === true;
  const rawLocalOnly = (body as { localOnly?: unknown }).localOnly;
  const localOnly = rawLocalOnly === true;

  return { ok: true, messages: normalized, context, depth, webSearch, localOnly };
}

function buildContextBanner(
  context: CopilotContext,
  dataset: MarketDataset,
  depth: CopilotDepthMode
): string {
  const parts: string[] = [
    `Live Market Universe: ${dataset.stocks.length} Nifty 500 stocks (synced ${dataset.syncedAtIst || dataset.asOfDate}).`,
    `Response Depth Mode: ${depth === 'deep' ? 'DEEP DESK (multi-tool cross-check + structured thesis & risk matrix)' : 'QUICK (concise scannable readout)'}.`,
  ];
  if (context.activeSection) parts.push(`User current screen: ${context.activeSection}.`);
  if (context.activeTicker) parts.push(`Active ticker on screen: ${context.activeTicker}.`);
  if (context.watchlistName) parts.push(`Active watchlist: ${context.watchlistName}.`);
  if (context.watchlistTickers && context.watchlistTickers.length > 0) {
    parts.push(`Active watchlist tickers (${context.watchlistTickers.length}): ${context.watchlistTickers.slice(0, 15).join(', ')}.`);
  }
  if (context.portfolioSummary && context.portfolioSummary.holdingsCount > 0) {
    parts.push(`Active portfolio has ${context.portfolioSummary.holdingsCount} holdings.`);
  }
  return parts.join(' ');
}

function createInitialAccumulator(): ToolExecutionAccumulator {
  return {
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
}

function collectCitationsFromCandidate(candidate: unknown, target: CopilotCitation[]): void {
  const chunks = (
    candidate as {
      groundingMetadata?: {
        groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
      };
    }
  )?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return;
  for (const ch of chunks) {
    const uri = ch?.web?.uri?.trim();
    if (!uri) continue;
    if (target.some((t) => t.uri === uri)) continue;
    const title = ch?.web?.title?.trim() || uri.replace(/^https?:\/\//, '').split('/')[0];
    target.push({ title, uri });
  }
}

function buildContents(
  messages: CopilotMessage[],
  context: CopilotContext,
  dataset: MarketDataset,
  depth: CopilotDepthMode
): Content[] {
  const contextNote = buildContextBanner(context, dataset, depth);
  return messages.map((m, idx) => {
    const isLastUser = idx === messages.length - 1 && m.role === 'user';
    const text = isLastUser ? `[Workspace Context: ${contextNote}]\n\n${m.content}` : m.content;
    return {
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text }],
    };
  });
}

export async function runDeskCopilotChat(params: {
  ai: GoogleGenAI | null;
  messages: CopilotMessage[];
  context: CopilotContext;
  dataset: MarketDataset;
  depth?: CopilotDepthMode;
  webSearch?: boolean;
  localOnly?: boolean;
  brokerMeta?: CopilotBrokerMeta;
  deps?: DeskCopilotDependencies;
}): Promise<CopilotResponse> {
  const startedAt = Date.now();
  const { ai, messages, context, dataset, brokerMeta, deps } = params;
  const depth: CopilotDepthMode = params.depth === 'deep' ? 'deep' : 'quick';
  const latestUserPrompt = messages[messages.length - 1]?.content ?? '';
  const useWebSearch = Boolean(params.webSearch) || shouldAutoEnableWebSearch(latestUserPrompt);

  if (params.localOnly || !ai) {
    recordLocalOnlyHit();
    return tryDeterministicQuotaRescue({
      prompt: latestUserPrompt,
      context,
      dataset,
      findStockByQuery,
      brokerMeta,
      deps,
      executeTool: (toolName, toolArgs, fastAcc) =>
        executeCopilotTool(toolName, toolArgs, dataset, context, fastAcc, brokerMeta, deps),
      startedAt,
      mode: params.localOnly ? 'local_only' : 'quota_rescue',
      notice: params.localOnly ? undefined : 'GEMINI_API_KEY not configured on server.',
    });
  }

  if (depth !== 'deep') {
    const fastRes = await tryDeterministicFastPath({
      prompt: latestUserPrompt,
      context,
      dataset,
      findStockByQuery,
      brokerMeta,
      deps,
      executeTool: (toolName, toolArgs, fastAcc) =>
        executeCopilotTool(toolName, toolArgs, dataset, context, fastAcc, brokerMeta, deps),
      startedAt,
    });
    if (fastRes) {
      recordFastPathHit();
      return fastRes;
    }
  }

  const cacheKey = buildCopilotCacheKey({
    prompt: latestUserPrompt,
    context,
    depth,
    webSearch: useWebSearch,
    syncedAtIst: dataset.syncedAtIst || dataset.asOfDate,
  });
  const cachedRes = getCachedCopilotResponse(cacheKey);
  if (cachedRes) {
    recordCacheHit();
    return cachedRes;
  }

  const candidatesInit = getCandidateModelsForDepth(depth, COPILOT_MODELS);
  if (candidatesInit.length === 0) {
    recordQuotaRescue();
    return tryDeterministicQuotaRescue({
      prompt: latestUserPrompt,
      context,
      dataset,
      findStockByQuery,
      brokerMeta,
      deps,
      executeTool: (toolName, toolArgs, fastAcc) =>
        executeCopilotTool(toolName, toolArgs, dataset, context, fastAcc, brokerMeta, deps),
      startedAt,
      mode: 'quota_rescue',
      notice: 'All Gemini models are in rate-limit cooldown — serving live local desk data.',
    });
  }

  const acc = createInitialAccumulator();
  const compactedMessages = compactCopilotHistory(messages, depth);
  const contents = buildContents(compactedMessages, context, dataset, depth);
  const scopedTools = selectRelevantTools(latestUserPrompt, context, depth, TOOL_DECLARATIONS);
  const maxRounds = depth === 'deep' ? 3 : 2;
  const citations: CopilotCitation[] = [];

  let activeModel = candidatesInit[0];
  let finalReply = '';
  let webSearchSupported = useWebSearch;

  const callGenerateWithFallback = async (withTools: boolean) => {
    const candidates = getCandidateModelsForDepth(depth, COPILOT_MODELS);
    if (candidates.length === 0) {
      throw Object.assign(new Error('RESOURCE_EXHAUSTED: All Gemini models cooled down.'), { status: 429 });
    }
    const ordered = [
      ...(candidates.includes(activeModel) ? [activeModel] : []),
      ...candidates.filter((m) => m !== activeModel),
    ];

    let lastErr: unknown;
    for (let i = 0; i < ordered.length; i++) {
      const model = ordered[i];
      const attemptHybridSearch = withTools && webSearchSupported;
      try {
        recordGeminiCall();
        const res = await ai.models.generateContent({
          model,
          contents,
          config: {
            systemInstruction: SYSTEM_INSTRUCTION,
            ...(withTools
              ? attemptHybridSearch
                ? {
                    tools: [{ googleSearch: {} }, { functionDeclarations: scopedTools }],
                    toolConfig: { includeServerSideToolInvocations: true },
                  }
                : { tools: [{ functionDeclarations: scopedTools }] }
              : {}),
            thinkingConfig: { thinkingLevel: getThinkingLevelForModel(model, depth) },
          },
        });
        activeModel = model;
        collectCitationsFromCandidate(res.candidates?.[0], citations);
        return res;
      } catch (err) {
        lastErr = err;
        if (attemptHybridSearch && !isQuotaOrRateLimitError(err)) {
          webSearchSupported = false;
          recordGeminiCall();
          const retryRes = await ai.models.generateContent({
            model,
            contents,
            config: {
              systemInstruction: SYSTEM_INSTRUCTION,
              tools: [{ functionDeclarations: scopedTools }],
              thinkingConfig: { thinkingLevel: getThinkingLevelForModel(model, depth) },
            },
          });
          activeModel = model;
          return retryRes;
        }
        if (isQuotaOrRateLimitError(err)) {
          markModelCooldown(model, err);
          if (i + 1 < ordered.length) {
            activeModel = ordered[i + 1];
            continue;
          }
        }
        throw err;
      }
    }
    throw lastErr;
  };

  try {
    for (let round = 0; round < maxRounds; round++) {
      const response = await callGenerateWithFallback(true);

      const modelContent = response.candidates?.[0]?.content;
      const functionCalls = response.functionCalls;

      if (!functionCalls || functionCalls.length === 0) {
        finalReply = (response.text ?? '').trim();
        break;
      }

      if (modelContent) {
        contents.push(modelContent);
      }

      const responseParts: Part[] = [];
      for (const call of functionCalls) {
        const toolName = call.name ?? '';
        const toolArgs = (call.args && typeof call.args === 'object' ? call.args : {}) as Record<
          string,
          unknown
        >;
        const result = await executeCopilotTool(
          toolName,
          toolArgs,
          dataset,
          context,
          acc,
          brokerMeta,
          deps
        );
        responseParts.push({
          functionResponse: {
            ...(call.id ? { id: call.id } : {}),
            name: toolName,
            response: result,
          },
        });
      }

      contents.push({
        role: 'user',
        parts: responseParts,
      });
    }

    if (!finalReply) {
      const synth = await callGenerateWithFallback(false);
      finalReply = (synth.text ?? '').trim();
    }
  } catch (err) {
    if (isQuotaOrRateLimitError(err)) {
      recordQuotaRescue();
      return tryDeterministicQuotaRescue({
        prompt: latestUserPrompt,
        context,
        dataset,
        findStockByQuery,
        brokerMeta,
        deps,
        executeTool: (toolName, toolArgs, fastAcc) =>
          executeCopilotTool(toolName, toolArgs, dataset, context, fastAcc, brokerMeta, deps),
        startedAt,
        mode: 'quota_rescue',
        notice: formatCopilotApiError(err),
      });
    }
    throw err;
  }

  if (!finalReply) {
    throw new Error('AI Desk Copilot returned an empty response.');
  }

  if (citations.length > 0 && !acc.traces.some((t) => t.name === 'google_search')) {
    acc.traces.push({
      name: 'google_search',
      label: 'Web Grounding',
      summary: `${citations.length} verified source${citations.length === 1 ? '' : 's'}`,
    });
  }

  const { actions, followUps } = deriveActionsAndFollowUps(acc, context);
  const detectedTickers = extractDetectedTickers(finalReply, acc, dataset.stocks);

  const out: CopilotResponse = {
    reply: finalReply,
    actions: acc.immediateAction ? [acc.immediateAction, ...actions].slice(0, 5) : actions,
    followUps,
    toolsUsed: acc.traces,
    detectedTickers,
    citations: citations.length > 0 ? citations : undefined,
    cards: acc.cards.length > 0 ? acc.cards : undefined,
    immediateAction: acc.immediateAction,
    modelUsed: activeModel,
    depth,
    latencyMs: Date.now() - startedAt,
  };
  setCachedCopilotResponse(cacheKey, out, latestUserPrompt);
  return out;
}

export async function runDeskCopilotStream(params: {
  ai: GoogleGenAI | null;
  messages: CopilotMessage[];
  context: CopilotContext;
  dataset: MarketDataset;
  depth?: CopilotDepthMode;
  webSearch?: boolean;
  localOnly?: boolean;
  brokerMeta?: CopilotBrokerMeta;
  deps?: DeskCopilotDependencies;
  onEvent: (event: CopilotStreamEvent) => void;
}): Promise<CopilotResponse> {
  const startedAt = Date.now();
  const { ai, messages, context, dataset, brokerMeta, deps, onEvent } = params;
  const depth: CopilotDepthMode = params.depth === 'deep' ? 'deep' : 'quick';
  const latestUserPrompt = messages[messages.length - 1]?.content ?? '';
  const useWebSearch = Boolean(params.webSearch) || shouldAutoEnableWebSearch(latestUserPrompt);

  if (params.localOnly || !ai) {
    recordLocalOnlyHit();
    const localRes = await tryDeterministicQuotaRescue({
      prompt: latestUserPrompt,
      context,
      dataset,
      findStockByQuery,
      brokerMeta,
      deps,
      executeTool: (toolName, toolArgs, fastAcc) =>
        executeCopilotTool(toolName, toolArgs, dataset, context, fastAcc, brokerMeta, deps),
      startedAt,
      mode: params.localOnly ? 'local_only' : 'quota_rescue',
      notice: params.localOnly ? undefined : 'GEMINI_API_KEY not configured on server.',
    });
    for (const t of localRes.toolsUsed) onEvent({ type: 'tool_done', tool: t });
    onEvent({ type: 'token', text: localRes.reply });
    onEvent({ type: 'done', response: localRes });
    return localRes;
  }

  if (depth !== 'deep') {
    const fastRes = await tryDeterministicFastPath({
      prompt: latestUserPrompt,
      context,
      dataset,
      findStockByQuery,
      brokerMeta,
      deps,
      executeTool: (toolName, toolArgs, fastAcc) =>
        executeCopilotTool(toolName, toolArgs, dataset, context, fastAcc, brokerMeta, deps),
      startedAt,
    });
    if (fastRes) {
      recordFastPathHit();
      for (const t of fastRes.toolsUsed) {
        onEvent({ type: 'tool_done', tool: t });
      }
      onEvent({ type: 'token', text: fastRes.reply });
      onEvent({ type: 'done', response: fastRes });
      return fastRes;
    }
  }

  const cacheKey = buildCopilotCacheKey({
    prompt: latestUserPrompt,
    context,
    depth,
    webSearch: useWebSearch,
    syncedAtIst: dataset.syncedAtIst || dataset.asOfDate,
  });
  const cachedRes = getCachedCopilotResponse(cacheKey);
  if (cachedRes) {
    recordCacheHit();
    for (const t of cachedRes.toolsUsed) onEvent({ type: 'tool_done', tool: t });
    onEvent({ type: 'token', text: cachedRes.reply });
    onEvent({ type: 'done', response: cachedRes });
    return cachedRes;
  }

  const candidatesInit = getCandidateModelsForDepth(depth, COPILOT_MODELS);
  if (candidatesInit.length === 0) {
    recordQuotaRescue();
    const rescue = await tryDeterministicQuotaRescue({
      prompt: latestUserPrompt,
      context,
      dataset,
      findStockByQuery,
      brokerMeta,
      deps,
      executeTool: (toolName, toolArgs, fastAcc) =>
        executeCopilotTool(toolName, toolArgs, dataset, context, fastAcc, brokerMeta, deps),
      startedAt,
      mode: 'quota_rescue',
      notice: 'All Gemini models are in rate-limit cooldown — serving live local desk data.',
    });
    for (const t of rescue.toolsUsed) onEvent({ type: 'tool_done', tool: t });
    onEvent({ type: 'token', text: rescue.reply });
    onEvent({ type: 'done', response: rescue });
    return rescue;
  }

  const acc = createInitialAccumulator();
  const compactedMessages = compactCopilotHistory(messages, depth);
  const contents = buildContents(compactedMessages, context, dataset, depth);
  const scopedTools = selectRelevantTools(latestUserPrompt, context, depth, TOOL_DECLARATIONS);
  const maxRounds = depth === 'deep' ? 3 : 2;
  const citations: CopilotCitation[] = [];

  let activeModel = candidatesInit[0];
  let finalReply = '';
  let webSearchSupported = useWebSearch;

  onEvent({
    type: 'status',
    text: useWebSearch
      ? `Routing (${activeModel}, ${scopedTools.length} tools + web)...`
      : `Routing (${activeModel}, ${scopedTools.length} tools)...`,
  });

  const runStreamRound = async (withTools: boolean) => {
    const candidates = getCandidateModelsForDepth(depth, COPILOT_MODELS);
    if (candidates.length === 0) {
      throw Object.assign(new Error('RESOURCE_EXHAUSTED: All Gemini models cooled down.'), { status: 429 });
    }
    const ordered = [
      ...(candidates.includes(activeModel) ? [activeModel] : []),
      ...candidates.filter((m) => m !== activeModel),
    ];

    let lastErr: unknown;
    for (let i = 0; i < ordered.length; i++) {
      const model = ordered[i];
      const roundParts: Part[] = [];
      const collectedCalls: FunctionCall[] = [];
      let roundText = '';
      let emittedAnyToken = false;
      const attemptHybridSearch = withTools && webSearchSupported;

      try {
        recordGeminiCall();
        const stream = await ai.models.generateContentStream({
          model,
          contents,
          config: {
            systemInstruction: SYSTEM_INSTRUCTION,
            ...(withTools
              ? attemptHybridSearch
                ? {
                    tools: [{ googleSearch: {} }, { functionDeclarations: scopedTools }],
                    toolConfig: { includeServerSideToolInvocations: true },
                  }
                : { tools: [{ functionDeclarations: scopedTools }] }
              : {}),
            thinkingConfig: { thinkingLevel: getThinkingLevelForModel(model, depth) },
          },
        });

        for await (const chunk of stream) {
          collectCitationsFromCandidate(chunk.candidates?.[0], citations);
          const candidateParts = chunk.candidates?.[0]?.content?.parts;
          if (Array.isArray(candidateParts) && candidateParts.length > 0) {
            for (const p of candidateParts) {
              roundParts.push(p);
              if (p.functionCall) {
                collectedCalls.push(p.functionCall);
              }
            }
          } else if (chunk.functionCalls && chunk.functionCalls.length > 0) {
            for (const fc of chunk.functionCalls) {
              collectedCalls.push(fc);
              roundParts.push({ functionCall: fc });
            }
          }

          const chunkText = chunk.text ?? '';
          if (chunkText && collectedCalls.length === 0) {
            emittedAnyToken = true;
            roundText += chunkText;
            onEvent({ type: 'token', text: chunkText });
          }
        }

        activeModel = model;
        return { roundParts, collectedCalls, roundText };
      } catch (err) {
        lastErr = err;
        if (attemptHybridSearch && !emittedAnyToken && !isQuotaOrRateLimitError(err)) {
          webSearchSupported = false;
          recordGeminiCall();
          const retryStream = await ai.models.generateContentStream({
            model,
            contents,
            config: {
              systemInstruction: SYSTEM_INSTRUCTION,
              tools: [{ functionDeclarations: scopedTools }],
              thinkingConfig: { thinkingLevel: getThinkingLevelForModel(model, depth) },
            },
          });
          const retryParts: Part[] = [];
          const retryCalls: FunctionCall[] = [];
          let retryText = '';
          for await (const chunk of retryStream) {
            const candidateParts = chunk.candidates?.[0]?.content?.parts;
            if (Array.isArray(candidateParts) && candidateParts.length > 0) {
              for (const p of candidateParts) {
                retryParts.push(p);
                if (p.functionCall) retryCalls.push(p.functionCall);
              }
            } else if (chunk.functionCalls && chunk.functionCalls.length > 0) {
              for (const fc of chunk.functionCalls) {
                retryCalls.push(fc);
                retryParts.push({ functionCall: fc });
              }
            }
            const chunkText = chunk.text ?? '';
            if (chunkText && retryCalls.length === 0) {
              retryText += chunkText;
              onEvent({ type: 'token', text: chunkText });
            }
          }
          activeModel = model;
          return { roundParts: retryParts, collectedCalls: retryCalls, roundText: retryText };
        }
        if (!emittedAnyToken && isQuotaOrRateLimitError(err)) {
          markModelCooldown(model, err);
          if (i + 1 < ordered.length) {
            activeModel = ordered[i + 1];
            onEvent({
              type: 'status',
              text: `Rate limit on ${model} — switching to ${activeModel}...`,
            });
            continue;
          }
        }
        throw err;
      }
    }
    throw lastErr;
  };

  try {
    for (let round = 0; round < maxRounds; round++) {
      const { roundParts, collectedCalls, roundText } = await runStreamRound(true);

      if (collectedCalls.length === 0) {
        finalReply = roundText.trim();
        break;
      }

      if (roundParts.length > 0) {
        contents.push({ role: 'model', parts: roundParts });
      }

      const responseParts: Part[] = [];
      for (const call of collectedCalls) {
        const toolName = call.name ?? '';
        const toolArgs = (call.args && typeof call.args === 'object' ? call.args : {}) as Record<
          string,
          unknown
        >;
        const startLabel = describeToolStart(toolName, toolArgs);
        onEvent({ type: 'tool_start', name: toolName, label: startLabel });

        const traceCountBefore = acc.traces.length;
        const result = await executeCopilotTool(
          toolName,
          toolArgs,
          dataset,
          context,
          acc,
          brokerMeta,
          deps
        );
        const latestTrace =
          acc.traces.length > traceCountBefore
            ? acc.traces[acc.traces.length - 1]
            : { name: toolName, label: startLabel, summary: 'Done' };
        onEvent({ type: 'tool_done', tool: latestTrace });

        responseParts.push({
          functionResponse: {
            ...(call.id ? { id: call.id } : {}),
            name: toolName,
            response: result,
          },
        });
      }

      contents.push({ role: 'user', parts: responseParts });
      onEvent({ type: 'status', text: 'Synthesizing live desk readout...' });
    }

    if (!finalReply) {
      const { roundText } = await runStreamRound(false);
      finalReply = roundText.trim();
    }
  } catch (err) {
    if (isQuotaOrRateLimitError(err)) {
      recordQuotaRescue();
      const rescue = await tryDeterministicQuotaRescue({
        prompt: latestUserPrompt,
        context,
        dataset,
        findStockByQuery,
        brokerMeta,
        deps,
        executeTool: (toolName, toolArgs, fastAcc) =>
          executeCopilotTool(toolName, toolArgs, dataset, context, fastAcc, brokerMeta, deps),
        startedAt,
        mode: 'quota_rescue',
        notice: formatCopilotApiError(err),
      });
      for (const t of rescue.toolsUsed) onEvent({ type: 'tool_done', tool: t });
      onEvent({ type: 'token', text: rescue.reply });
      onEvent({ type: 'done', response: rescue });
      return rescue;
    }
    throw err;
  }

  if (!finalReply) {
    throw new Error('AI Desk Copilot returned an empty response.');
  }

  if (citations.length > 0 && !acc.traces.some((t) => t.name === 'google_search')) {
    acc.traces.push({
      name: 'google_search',
      label: 'Web Grounding',
      summary: `${citations.length} verified source${citations.length === 1 ? '' : 's'}`,
    });
  }

  const { actions, followUps } = deriveActionsAndFollowUps(acc, context);
  const detectedTickers = extractDetectedTickers(finalReply, acc, dataset.stocks);

  const response: CopilotResponse = {
    reply: finalReply,
    actions: acc.immediateAction ? [acc.immediateAction, ...actions].slice(0, 5) : actions,
    followUps,
    toolsUsed: acc.traces,
    detectedTickers,
    citations: citations.length > 0 ? citations : undefined,
    cards: acc.cards.length > 0 ? acc.cards : undefined,
    immediateAction: acc.immediateAction,
    modelUsed: activeModel,
    depth,
    latencyMs: Date.now() - startedAt,
  };
  setCachedCopilotResponse(cacheKey, response, latestUserPrompt);
  onEvent({ type: 'done', response });
  return response;
}

// =============================================================================
// VOICE COMMAND TRANSCRIPTION (gemini-3.5-transcribe) & SPOKEN REPLIES (TTS)
// =============================================================================

export const DESK_TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';
export const DESK_TTS_MODEL = 'gemini-3.8-flash-lite-tts';

const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/aac',
  'audio/flac',
]);

export function normalizeAudioMimeType(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const base = raw.split(';')[0].trim().toLowerCase();
  if (!ALLOWED_AUDIO_MIME_TYPES.has(base)) return null;
  return base === 'audio/x-wav' ? 'audio/wav' : base;
}

export async function transcribeDeskVoiceCommand(params: {
  ai: GoogleGenAI;
  audioBase64: string;
  mimeType: string;
  activeTicker?: string | null;
}): Promise<{ transcript: string; modelUsed: string; latencyMs: number }> {
  const startedAt = Date.now();
  const normalizedMime = normalizeAudioMimeType(params.mimeType);
  if (!normalizedMime) {
    throw new Error(`Unsupported audio MIME type: ${params.mimeType}`);
  }

  const cleanB64 = params.audioBase64.replace(/^data:[^;]+;base64,/, '').trim();
  if (!cleanB64 || cleanB64.length < 32) {
    throw new Error('Audio recording is empty. Please speak clearly and try again.');
  }
  if (cleanB64.length > 12 * 1024 * 1024) {
    throw new Error('Audio clip is too large (max ~8 MB). Keep voice commands under 60 seconds.');
  }

  const tickerHint = params.activeTicker
    ? ` The user currently has ${params.activeTicker} open on screen.`
    : '';

  const response = await params.ai.models.generateContent({
    model: DESK_TRANSCRIBE_MODEL,
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: normalizedMime,
            data: cleanB64,
          },
        },
        {
          text:
            `Transcribe this spoken voice command accurately into crisp English text for an Indian stock market research terminal (${BRAND.name}). ` +
            `Recognize NSE tickers & finance terms accurately (e.g., RELIANCE, HDFCBANK, ICICIBANK, TCS, INFY, SBIN, TATAMOTORS, Nifty 50, Bank Nifty, Nifty Media, India VIX, Altron ORB, Sniper Line, GFS Bearish DWM, VGM, RSI, 200-DMA, FII/DII, Reg-30, F&O).` +
            `${tickerHint} Return ONLY the clean transcribed question or command without quotes, timestamps, or commentary.`,
        },
      ],
    },
  });

  const transcript = (response.text ?? '').trim().replace(/^["']|["']$/g, '').trim();
  if (!transcript) {
    throw new Error('Could not detect speech in the recording. Please try speaking closer to the mic.');
  }

  return {
    transcript,
    modelUsed: DESK_TRANSCRIBE_MODEL,
    latencyMs: Date.now() - startedAt,
  };
}

export function prepareSpeechText(markdown: string, maxChars = 1100): string {
  const lines = markdown
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => {
      if (!line) return false;
      // Drop markdown table separator lines
      if (/^\|?(\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?$/.test(line)) return false;
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) return false;
      return true;
    })
    .map((line) => {
      // Convert table rows to readable comma-separated phrases
      if (line.includes('|')) {
        return line
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim())
          .filter(Boolean)
          .join(', ');
      }
      return line
        .replace(/^#{1,4}\s+/, '')
        .replace(/^[-*•]\s+/, '')
        .replace(/^\d+\.\s+/, '');
    });

  const plain = lines
    .join('. ')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/₹/g, 'Rupees ')
    .replace(/\s+/g, ' ')
    .replace(/\.\s*\./g, '.')
    .trim();

  if (plain.length <= maxChars) return plain;
  const sliced = plain.slice(0, maxChars);
  const lastStop = Math.max(sliced.lastIndexOf('. '), sliced.lastIndexOf('! '), sliced.lastIndexOf('? '));
  return lastStop > maxChars * 0.5 ? sliced.slice(0, lastStop + 1) : `${sliced.trim()}...`;
}

export async function synthesizeDeskVoiceReply(params: {
  ttsAi: GoogleGenAI;
  text: string;
  voiceName?: string;
}): Promise<{ audioBase64: string; mimeType: string; voiceName: string; latencyMs: number }> {
  const startedAt = Date.now();
  const cleanText = prepareSpeechText(params.text);
  if (!cleanText || cleanText.length < 2) {
    throw new Error('No text available to synthesize.');
  }

  const allowedVoices = new Set(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr', 'Aoede']);
  const voiceName =
    params.voiceName && allowedVoices.has(params.voiceName) ? params.voiceName : 'Kore';

  const response = await params.ttsAi.models.generateContent({
    model: DESK_TTS_MODEL,
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: cleanText,
            speechMetadata: {
              style: 'Clear, concise institutional equity research desk anchor',
            },
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName },
        },
      },
    },
  });

  const audioPart = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
  if (!audioPart?.data) {
    throw new Error('Voice synthesis returned no audio data.');
  }

  return {
    audioBase64: audioPart.data,
    mimeType: audioPart.mimeType || 'audio/wav',
    voiceName,
    latencyMs: Date.now() - startedAt,
  };
}

