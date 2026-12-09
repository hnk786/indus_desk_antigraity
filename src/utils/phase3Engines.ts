import type {
  FiiDiiSession,
  PortfolioHolding,
  Reg30Disclosure,
  StockMfOwnership,
  StockRecord,
  TapeInstrument,
} from "../types/market.ts";
import { isNiftyFnoTicker } from "../data/nseUniverses.ts";
import { computeFlowSummary, computeSectorRankings } from "./analytics.ts";
import { getDisplaySector, getStockIndustry } from "./stockDisplay.ts";
import {
  computeMarketStageStructure,
  computeNiftyValuationSnapshot,
  computeUniverseStageAnalyses,
  type BreakoutStatus,
  type MarketStageStructureSummary,
  type NiftyValuationSnapshot,
  type StockStageAnalysis,
} from "./stageAnalysisEngine.ts";

export interface ThemeDefinition {
  id: string;
  name: string;
  shortName: string;
  tagline: string;
  tickers: string[];
  industryKeywords: string[];
  sectorKeywords?: string[];
}

export const INDIAN_MARKET_THEMES: ThemeDefinition[] = [
  {
    id: 'defence-aerospace',
    name: 'Defence & Aerospace',
    shortName: 'Defence',
    tagline: 'Indigenous orderbooks, naval yards & radar electronics',
    tickers: ['HAL', 'BEL', 'BDL', 'MAZDOCK', 'COCHINSHIP', 'GRSE', 'DATAPATTNS', 'SOLARINDS', 'MTARTECH', 'ASTRAMICRO', 'BEML', 'BHARATFORG', 'ZEN', 'ZENTEC'],
    industryKeywords: ['aerospace', 'defense', 'defence', 'explosives', 'ship building'],
  },
  {
    id: 'power-renewables',
    name: 'Power, Grid & Renewables',
    shortName: 'Power & Grid',
    tagline: 'Transmission capex, transformers, solar & thermal generation',
    tickers: ['NTPC', 'POWERGRID', 'TATAPOWER', 'ADANIPOWER', 'ADANIGREEN', 'JSWENERGY', 'TORNTPOWER', 'NHPC', 'SJVN', 'IREDA', 'PFC', 'RECLTD', 'CGPOWER', 'SIEMENS', 'ABB', 'CUMMINSIND', 'BHEL', 'THERMAX', 'SUZLON', 'INOXWIND', 'KPIL', 'KEC', 'HITACHI', 'POWERINDIA', 'GEVT&D', 'GVT&D'],
    industryKeywords: ['power', 'heavy electrical', 'electric utilities', 'renewable', 'transmission'],
    sectorKeywords: ['Power'],
  },
  {
    id: 'railways-infra',
    name: 'Railways, EPC & Capex',
    shortName: 'Rail & Infra',
    tagline: 'Rolling stock, signalling, roads & turnkey infrastructure',
    tickers: ['IRFC', 'RVNL', 'IRCON', 'IRCTC', 'TITAGARH', 'RAILTEL', 'RITES', 'CONCOR', 'LT', 'NCC', 'NBCC', 'PNCINFRA', 'KNRCON', 'GRINFRA', 'IRB', 'GMRINFRA', 'GMRAIRPORT', 'ADANIPORTS', 'JSWINFRA', 'ENGINERSIN'],
    industryKeywords: ['civil construction', 'railways', 'port', 'airport', 'engineering - construction'],
  },
  {
    id: 'ems-electronics',
    name: 'EMS & Electronics Mfg',
    shortName: 'EMS Mfg',
    tagline: 'PLI electronics, PCB assembly, smart meters & precision cables',
    tickers: ['DIXON', 'KAYNES', 'AMBER', 'SYRMA', 'PGEL', 'POLYCAB', 'KEI', 'HAVELLS', 'FINCABLES', 'VOLTAS', 'BLUESTARCO', 'CROMPTON', 'VGUARD', 'HBLPOWER', 'ELECON'],
    industryKeywords: ['consumer electronics', 'cables', 'electrical equipment', 'electronic'],
  },
  {
    id: 'capital-markets',
    name: 'Capital Markets & Exchanges',
    shortName: 'Cap Markets',
    tagline: 'Exchanges, depositories, AMCs, wealth managers & brokers',
    tickers: ['BSE', 'MCX', 'CDSL', 'CAMS', 'KFINTECH', 'ANGELONE', 'MOTILALOFS', 'NUVAMA', '360ONE', 'HDFCAMC', 'NAM-INDIA', 'UTIAMC', 'ABSLAMC', 'IIFL', 'JIOFIN'],
    industryKeywords: ['exchange', 'depository', 'stockbroking', 'asset management', 'capital market', 'wealth'],
  },
  {
    id: 'psu-banks',
    name: 'PSU Banks',
    shortName: 'PSU Banks',
    tagline: 'Public sector lenders with clean balance sheets & credit growth',
    tickers: ['SBIN', 'BANKBARODA', 'PNB', 'CANBK', 'UNIONBANK', 'INDIANB', 'BANKINDIA', 'MAHABANK', 'UCOBANK', 'IOB', 'CENTRALBK', 'PSB'],
    industryKeywords: ['public sector bank'],
  },
  {
    id: 'private-bfsi',
    name: 'Private Banks & NBFCs',
    shortName: 'Pvt BFSI',
    tagline: 'Core private credit franchises, housing finance & insurers',
    tickers: ['HDFCBANK', 'ICICIBANK', 'KOTAKBANK', 'AXISBANK', 'INDUSINDBK', 'FEDERALBNK', 'IDFCFIRSTB', 'AUBANK', 'BANDHANBNK', 'BAJFINANCE', 'BAJAJFINSV', 'CHOLAFIN', 'SHRIRAMFIN', 'MUTHOOTFIN', 'M&MFIN', 'SBILIFE', 'HDFCLIFE', 'ICICIPRULI', 'ICICIGI', 'LICHSGFIN', 'PNBHOUSING'],
    industryKeywords: ['private sector bank', 'nbfc', 'housing finance', 'life insurance', 'general insurance'],
  },
  {
    id: 'it-digital',
    name: 'IT & Digital Engineering',
    shortName: 'IT & ER&D',
    tagline: 'Tier-1 IT services, ER&D platforms & midcap cloud specialists',
    tickers: ['TCS', 'INFY', 'HCLTECH', 'WIPRO', 'TECHM', 'LTIM', 'PERSISTENT', 'COFORGE', 'MPHASIS', 'KPITTECH', 'TATAELXSI', 'LTTS', 'CYIENT', 'ZENSARTECH', 'SONATSOFTW', 'BSOFT', 'FIRSTSOURCE', 'NEWGEN', 'INTELLECT'],
    industryKeywords: ['computers - software', 'it enabled', 'it - software', 'software'],
    sectorKeywords: ['Information Technology'],
  },
  {
    id: 'pharma-cdmo',
    name: 'Pharma, CDMO & Hospitals',
    shortName: 'Pharma & CDMO',
    tagline: 'US generics, contract research/manufacturing & hospital chains',
    tickers: ['SUNPHARMA', 'CIPLA', 'DRREDDY', 'DIVISLAB', 'LUPIN', 'AUROPHARMA', 'TORNTPHARM', 'ALKEM', 'ZYDUSLIFE', 'GLENMARK', 'BIOCON', 'LAURUSLABS', 'SYNGENE', 'SUVENPHAR', 'NEULANDLAB', 'JBCHEPHARM', 'IPCALAB', 'APOLLOHOSP', 'MAXHEALTH', 'FORTIS', 'MEDANTA', 'KIMS', 'NARAYANA', 'ASTERDM', 'LALPATHLAB', 'METROPOLIS'],
    industryKeywords: ['pharmaceuticals', 'hospital', 'healthcare', 'diagnostics', 'biotech'],
    sectorKeywords: ['Healthcare'],
  },
  {
    id: 'auto-ev',
    name: 'Auto OEMs & EV Ancillaries',
    shortName: 'Auto & EV',
    tagline: 'SUV/2W OEMs, precision forging, EV drivetrains & tyres',
    tickers: ['M&M', 'MARUTI', 'TATAMOTORS', 'BAJAJ-AUTO', 'EICHERMOT', 'TVSMOTOR', 'HEROMOTOCO', 'ASHOKLEY', 'ESCORTS', 'MOTHERSON', 'SONACOMS', 'BOSCHLTD', 'UNO MINDA', 'UNOMINDA', 'ENDURANCE', 'EXIDEIND', 'ARE&M', 'APOLLOTYRE', 'MRF', 'BALKRISIND', 'CEATLTD', 'SANSERA', 'CRAFTSMAN', 'SCHAEFFLER', 'TIINDIA'],
    industryKeywords: ['auto', 'passenger cars', '2/3 wheelers', 'tyres', 'commercial vehicles'],
    sectorKeywords: ['Automobile and Auto Components'],
  },
  {
    id: 'specialty-chem',
    name: 'Specialty Chemicals & Fluorochem',
    shortName: 'Spec Chem',
    tagline: 'Fluorochemicals, agrochem intermediates & industrial gases',
    tickers: ['PIDILITIND', 'SRF', 'NAVINFLUOR', 'FLUOROCHEM', 'DEEPAKNTR', 'PIIND', 'UPL', 'AARTIIND', 'ATUL', 'CLEAN', 'FINEORG', 'VINATIORGA', 'ALKYLAMINE', 'TATACHEM', 'DEEPAKFERT', 'COROMANDEL', 'CHAMBLFERT', 'LINDEINDIA', 'PCBL', 'ANURAS'],
    industryKeywords: ['specialty chemicals', 'pesticides', 'agrochemicals', 'fertilizers', 'industrial gases', 'chemicals'],
    sectorKeywords: ['Chemicals'],
  },
  {
    id: 'consumer-qcomm',
    name: 'Consumer, Retail & Q-Comm',
    shortName: 'Consumer',
    tagline: 'Quick commerce, value retail, jewellery, hotels & staples',
    tickers: ['TRENT', 'TITAN', 'ETERNAL', 'ZOMATO', 'SWIGGY', 'NYKAA', 'DMART', 'INDHOTEL', 'EIHOTEL', 'LEMONTREE', 'JUBLFOOD', 'DEVYANI', 'WESTLIFE', 'KALYANKJIL', 'VBL', 'HINDUNILVR', 'ITC', 'NESTLEIND', 'BRITANNIA', 'TATACONSUM', 'DABUR', 'MARICO', 'GODREJCP', 'COLPAL', 'PAGEIND', 'ABFRL', 'BATAINDIA', 'METROBRAND', 'POLICYBZR', 'PAYTM'],
    industryKeywords: ['retailing', 'e-retail', 'hotels', 'restaurants', 'gems, jewellery', 'fmcg', 'personal products'],
    sectorKeywords: ['Consumer Services', 'Fast Moving Consumer Goods'],
  },
];

export interface ThemeConstituentRow {
  ticker: string;
  name: string;
  sector: string;
  cmp: number;
  change1dPct: number;
  change1mPct: number;
  change3mPct: number;
  rsRating: number;
  stage: StockStageAnalysis['stage'];
  stageShort: string;
  maturity: StockStageAnalysis['stage2Maturity'];
  breakoutStatus: BreakoutStatus;
  institutionalScore: number;
  isClean: boolean;
  isFno: boolean;
  fwdPe: number;
  vgmGrade: StockRecord['vgmGrade'];
}

export type ThemeRegimeTag = 'LEADING' | 'ACCUMULATING' | 'ROTATING' | 'LAGGING';

export interface ThematicBreadthRecord {
  id: string;
  name: string;
  shortName: string;
  tagline: string;
  kind: 'THEME' | 'SECTOR';
  stockCount: number;
  stage2Count: number;
  stage2BreadthPct: number;
  earlyStage2Or1bCount: number;
  stage3Or4Count: number;
  breakoutCount: number;
  institutionalCleanCount: number;
  institutionalCleanPct: number;
  fnoCount: number;
  avgRsRating: number;
  avg1dPct: number;
  avg1mPct: number;
  avg3mPct: number;
  medianFwdPe: number;
  momentumRankScore: number;
  regimeTag: ThemeRegimeTag;
  leaders: ThemeConstituentRow[];
}

export interface ThematicBreadthSummary {
  topTheme: ThematicBreadthRecord | null;
  leadingCount: number;
  totalFreshEs2Or1b: number;
  totalActiveBreakouts: number;
  cleanestBucket: ThematicBreadthRecord | null;
}

function median(values: number[]): number {
  const valid = values.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  if (valid.length === 0) return 0;
  const mid = Math.floor(valid.length / 2);
  return valid.length % 2 === 0 ? (valid[mid - 1] + valid[mid]) / 2 : valid[mid];
}

function buildStageShort(analysis: StockStageAnalysis): string {
  if (analysis.stage === 'STAGE_2') {
    return `${analysis.stage2Maturity ?? 'S2'}-${analysis.techGrade}`;
  }
  if (analysis.stage === 'STAGE_1B') return 'S1B';
  if (analysis.stage === 'STAGE_1') return 'S1';
  if (analysis.stage === 'STAGE_3') return 'S3';
  return 'S4';
}

function aggregateBucket(
  id: string,
  name: string,
  shortName: string,
  tagline: string,
  kind: 'THEME' | 'SECTOR',
  members: StockRecord[],
  analyses: Map<string, StockStageAnalysis>
): ThematicBreadthRecord {
  const rows: ThemeConstituentRow[] = [];
  let stage2Count = 0;
  let earlyStage2Or1bCount = 0;
  let stage3Or4Count = 0;
  let breakoutCount = 0;
  let institutionalCleanCount = 0;
  let fnoCount = 0;
  let rsSum = 0;
  let ch1dSum = 0;
  let ch1mSum = 0;
  let ch3mSum = 0;
  const pes: number[] = [];

  for (const s of members) {
    const a = analyses.get(s.ticker);
    if (!a) continue;
    const isFno = isNiftyFnoTicker(s.ticker);
    if (isFno) fnoCount += 1;
    if (a.stage === 'STAGE_2') stage2Count += 1;
    if ((a.stage === 'STAGE_2' && a.stage2Maturity === 'ES2') || a.stage === 'STAGE_1B') {
      earlyStage2Or1bCount += 1;
    }
    if (a.stage === 'STAGE_3' || a.stage === 'STAGE_4') stage3Or4Count += 1;
    if (a.breakoutStatus === 'CONFIRMED' || a.breakoutStatus === 'PENDING') {
      breakoutCount += 1;
    }
    if (a.institutional.isInstitutionalClean) institutionalCleanCount += 1;

    rsSum += a.rsRating;
    ch1dSum += s.change1dPct || 0;
    ch1mSum += s.change1mPct || 0;
    ch3mSum += s.change3mPct || 0;
    if (s.fwdPe > 0 && s.fwdPe < 180) pes.push(s.fwdPe);

    rows.push({
      ticker: s.ticker,
      name: s.name,
      sector: getDisplaySector(s),
      cmp: s.cmp,
      change1dPct: s.change1dPct,
      change1mPct: s.change1mPct,
      change3mPct: s.change3mPct,
      rsRating: a.rsRating,
      stage: a.stage,
      stageShort: buildStageShort(a),
      maturity: a.stage2Maturity,
      breakoutStatus: a.breakoutStatus,
      institutionalScore: a.institutional.score,
      isClean: a.institutional.isInstitutionalClean,
      isFno,
      fwdPe: s.fwdPe,
      vgmGrade: s.vgmGrade,
    });
  }

  const count = rows.length || 1;
  const stage2BreadthPct = Number(((stage2Count / count) * 100).toFixed(1));
  const institutionalCleanPct = Number(((institutionalCleanCount / count) * 100).toFixed(1));
  const avgRsRating = Number((rsSum / count).toFixed(1));
  const avg1dPct = Number((ch1dSum / count).toFixed(2));
  const avg1mPct = Number((ch1mSum / count).toFixed(2));
  const avg3mPct = Number((ch3mSum / count).toFixed(2));
  const medianFwdPe = Number(median(pes).toFixed(1));

  // Composite Rotation Score: 35% Stage 2 Breadth + 30% Avg RS + 20% 1M normalized + 15% Inst Clean %
  const norm1m = Math.max(0, Math.min(100, 50 + avg1mPct * 3.5));
  const momentumRankScore = Number(
    (stage2BreadthPct * 0.35 + avgRsRating * 0.3 + norm1m * 0.2 + institutionalCleanPct * 0.15).toFixed(1)
  );

  let regimeTag: ThemeRegimeTag = 'ROTATING';
  if (stage2BreadthPct >= 50 && avgRsRating >= 58) {
    regimeTag = 'LEADING';
  } else if ((stage2BreadthPct >= 30 || earlyStage2Or1bCount >= 2) && avg1mPct >= 0) {
    regimeTag = 'ACCUMULATING';
  } else if (stage2BreadthPct < 25 && avgRsRating < 48) {
    regimeTag = 'LAGGING';
  }

  rows.sort((a, b) => {
    const stageRank = (st: StockStageAnalysis['stage']) =>
      st === 'STAGE_2' ? 4 : st === 'STAGE_1B' ? 3 : st === 'STAGE_1' ? 2 : st === 'STAGE_3' ? 1 : 0;
    const diffStage = stageRank(b.stage) - stageRank(a.stage);
    if (diffStage !== 0) return diffStage;
    return b.rsRating - a.rsRating;
  });

  return {
    id,
    name,
    shortName,
    tagline,
    kind,
    stockCount: rows.length,
    stage2Count,
    stage2BreadthPct,
    earlyStage2Or1bCount,
    stage3Or4Count,
    breakoutCount,
    institutionalCleanCount,
    institutionalCleanPct,
    fnoCount,
    avgRsRating,
    avg1dPct,
    avg1mPct,
    avg3mPct,
    medianFwdPe,
    momentumRankScore,
    regimeTag,
    leaders: rows,
  };
}

export function computeThematicStageBreadth(
  stocks: StockRecord[],
  analyses: Map<string, StockStageAnalysis>
): { themes: ThematicBreadthRecord[]; summary: ThematicBreadthSummary } {
  const results: ThematicBreadthRecord[] = [];

  for (const def of INDIAN_MARKET_THEMES) {
    const tickerSet = new Set(def.tickers.map((t) => t.toUpperCase()));
    const members = stocks.filter((s) => {
      if (tickerSet.has(s.ticker.toUpperCase())) return true;
      const ind = `${getStockIndustry(s)} ${s.basicIndustry ?? ''} ${s.industry ?? ''}`.toLowerCase();
      if (def.industryKeywords.some((kw) => ind.includes(kw))) return true;
      const sec = getDisplaySector(s);
      if (def.sectorKeywords && def.sectorKeywords.includes(sec)) return true;
      return false;
    });

    if (members.length === 0) continue;
    results.push(
      aggregateBucket(def.id, def.name, def.shortName, def.tagline, 'THEME', members, analyses)
    );
  }

  results.sort((a, b) => b.momentumRankScore - a.momentumRankScore);

  const summary = summarizeBreadthRecords(results);
  return { themes: results, summary };
}

export function computeSectorStageBreadth(
  stocks: StockRecord[],
  analyses: Map<string, StockStageAnalysis>
): { sectors: ThematicBreadthRecord[]; summary: ThematicBreadthSummary } {
  const bySector = new Map<string, StockRecord[]>();
  for (const s of stocks) {
    const sec = getDisplaySector(s);
    if (!sec || sec === 'Unclassified') continue;
    const list = bySector.get(sec) ?? [];
    list.push(s);
    bySector.set(sec, list);
  }

  const results: ThematicBreadthRecord[] = [];
  for (const [secName, members] of bySector.entries()) {
    if (members.length < 2) continue;
    const shortName = secName.length > 18 ? `${secName.slice(0, 17)}…` : secName;
    results.push(
      aggregateBucket(
        `sec-${secName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        secName,
        shortName,
        `${members.length} NSE Nifty 500 constituents in ${secName}`,
        'SECTOR',
        members,
        analyses
      )
    );
  }

  results.sort((a, b) => b.momentumRankScore - a.momentumRankScore);
  const summary = summarizeBreadthRecords(results);
  return { sectors: results, summary };
}

function summarizeBreadthRecords(records: ThematicBreadthRecord[]): ThematicBreadthSummary {
  const topTheme = records[0] ?? null;
  const leadingCount = records.filter((r) => r.regimeTag === 'LEADING').length;
  const totalFreshEs2Or1b = records.reduce((sum, r) => sum + r.earlyStage2Or1bCount, 0);
  const totalActiveBreakouts = records.reduce((sum, r) => sum + r.breakoutCount, 0);
  const cleanestBucket =
    [...records].sort((a, b) => b.institutionalCleanPct - a.institutionalCleanPct)[0] ?? null;

  return {
    topTheme,
    leadingCount,
    totalFreshEs2Or1b,
    totalActiveBreakouts,
    cleanestBucket,
  };
}

/* ============================================================================
 * B. Portfolio & Watchlist Stage Health + Trailing-Stop Audit Engine
 * ============================================================================ */

export type PortfolioActionVerdict = 'HOLD LEADER' | 'TRAIL TIGHT' | 'WATCH SUPPORT' | 'TRIM / EXIT';

export interface PortfolioStageAuditRow {
  ticker: string;
  name: string;
  sector: string;
  scope: 'HOLDING' | 'WATCHLIST';
  cmp: number;
  avgCost: number | null;
  weightPct: number;
  marketValueInr: number;
  currentReturnPct: number;
  change1dPct: number;
  stage: StockStageAnalysis['stage'];
  stageShort: string;
  rsRating: number;
  extensionFrom50DmaPct: number;
  trailingStopPrice: number;
  stopBasis: string;
  riskToStopPct: number;
  capitalAtRiskInr: number;
  institutionalScore: number;
  isClean: boolean;
  actionVerdict: PortfolioActionVerdict;
  verdictReason: string;
}

export interface PortfolioStageHealthSummary {
  healthScore: number;
  holdingsCount: number;
  stage2WeightPct: number;
  stage2HoldingsCount: number;
  atRiskWeightPct: number;
  trimExitCount: number;
  trailTightCount: number;
  cleanWeightPct: number;
  avgWeightedRs: number;
  totalCapitalAtRiskInr: number;
  totalPortfolioValueInr: number;
}

export function computePortfolioStageHealth(
  holdings: PortfolioHolding[],
  watchlistTickers: string[],
  stocks: StockRecord[],
  analyses: Map<string, StockStageAnalysis>
): {
  holdingRows: PortfolioStageAuditRow[];
  watchlistRows: PortfolioStageAuditRow[];
  summary: PortfolioStageHealthSummary;
} {
  const stockMap = new Map(stocks.map((s) => [s.ticker.toUpperCase(), s]));

  // Compute live market values first for exact weights
  const rawValues = holdings.map((h) => {
    const s = stockMap.get(h.ticker.toUpperCase());
    const cmp = s?.cmp ?? h.avgCost;
    return Math.max(0, (h.quantity || 100) * cmp);
  });
  const totalPortfolioValueInr = rawValues.reduce((a, b) => a + b, 0);

  const evaluateStockRow = (
    ticker: string,
    scope: 'HOLDING' | 'WATCHLIST',
    avgCost: number | null,
    marketValueInr: number,
    weightPct: number
  ): PortfolioStageAuditRow | null => {
    const s = stockMap.get(ticker.toUpperCase());
    const a = analyses.get(ticker.toUpperCase()) ?? (s ? analyses.get(s.ticker) : undefined);
    if (!s || !a) return null;

    const ema20 = s.swingEma20 && s.swingEma20 > 0 ? s.swingEma20 : s.cmp * 0.96;
    const dma50 = s.dma50 > 0 ? s.dma50 : s.cmp * 0.93;
    const extensionFrom50DmaPct = Number((((s.cmp - dma50) / dma50) * 100).toFixed(1));
    const currentReturnPct =
      avgCost && avgCost > 0
        ? Number((((s.cmp - avgCost) / avgCost) * 100).toFixed(2))
        : Number(s.change1mPct.toFixed(2));

    // Determine Institutional Trailing Stop
    let trailingStopPrice = dma50 * 0.99;
    let stopBasis = '50-DMA Structural';
    if (a.stage === 'STAGE_2' && (extensionFrom50DmaPct >= 18 || a.stage2Maturity === 'LS2')) {
      trailingStopPrice = Math.min(s.cmp * 0.975, Math.max(ema20 * 0.99, dma50));
      stopBasis = '20-EMA Tight Trail';
    } else if (a.stage === 'STAGE_2' && a.stage2Maturity === 'ES2') {
      trailingStopPrice = Math.min(s.cmp * 0.96, Math.max(dma50 * 0.985, s.cmp * 0.92));
      stopBasis = 'ES2 Base Support';
    } else if (a.stage === 'STAGE_2') {
      trailingStopPrice = Math.min(s.cmp * 0.96, Math.max(dma50 * 0.99, s.cmp * 0.91));
      stopBasis = '50-DMA Structural';
    } else if (a.stage === 'STAGE_3' || a.stage === 'STAGE_4') {
      trailingStopPrice = Math.min(s.cmp * 0.97, s.cmp * 0.965);
      stopBasis = 'Breakdown Hard Stop';
    } else {
      trailingStopPrice = Math.min(s.cmp * 0.965, Math.max(dma50 * 0.97, s.cmp * 0.92));
      stopBasis = 'Base Floor Trail';
    }

    trailingStopPrice = Number(Math.max(1, trailingStopPrice).toFixed(2));
    const riskToStopPct = Number(
      Math.max(0.5, ((s.cmp - trailingStopPrice) / Math.max(1, s.cmp)) * 100).toFixed(2)
    );
    const capitalAtRiskInr =
      scope === 'HOLDING' ? Math.round((marketValueInr * riskToStopPct) / 100) : 0;

    // Action Verdict
    const hasCriticalForensic = (s.forensicProfile?.activeRedFlags ?? []).some(
      (f) => f.severity === 'CRITICAL'
    );
    let actionVerdict: PortfolioActionVerdict = 'WATCH SUPPORT';
    let verdictReason = 'Basing near support; wait for Stage 2 confirmation.';

    if (a.stage === 'STAGE_4' || hasCriticalForensic || (a.stage === 'STAGE_3' && a.rsRating < 50)) {
      actionVerdict = 'TRIM / EXIT';
      verdictReason = hasCriticalForensic
        ? 'Critical forensic flag active; protect capital.'
        : a.stage === 'STAGE_4'
        ? 'Stage 4 declining below 50/200-DMA; cut laggards.'
        : `Stage 3 distribution with weak RS ${a.rsRating}.`;
    } else if (
      a.stage === 'STAGE_3' ||
      (a.stage === 'STAGE_2' && (extensionFrom50DmaPct >= 20 || a.setup.isExtendedRisk))
    ) {
      actionVerdict = 'TRAIL TIGHT';
      verdictReason =
        a.stage === 'STAGE_3'
          ? 'Stage 3 topping range; tighten stop to 20-EMA.'
          : `Extended +${extensionFrom50DmaPct}% above 50-DMA; lock gains on 20-EMA.`;
    } else if (a.stage === 'STAGE_2' && a.rsRating >= 60) {
      actionVerdict = 'HOLD LEADER';
      verdictReason = `Clean ${buildStageShort(a)} uptrend (RS ${a.rsRating}) above 50-DMA.`;
    } else if (a.stage === 'STAGE_1B') {
      actionVerdict = 'WATCH SUPPORT';
      verdictReason = `Stage 1B coiling near pivot (RS ${a.rsRating}); ready for breakout.`;
    } else {
      actionVerdict = 'WATCH SUPPORT';
      verdictReason =
        a.rsRating >= 65
          ? `Stage 1 basing (RS ${a.rsRating}); watch for Stage 2 breakout above pivot.`
          : `RS ${a.rsRating} below leadership zone; monitor 50-DMA hold.`;
    }

    return {
      ticker: s.ticker,
      name: s.name,
      sector: getDisplaySector(s),
      scope,
      cmp: s.cmp,
      avgCost,
      weightPct: Number(weightPct.toFixed(1)),
      marketValueInr: Math.round(marketValueInr),
      currentReturnPct,
      change1dPct: s.change1dPct,
      stage: a.stage,
      stageShort: buildStageShort(a),
      rsRating: a.rsRating,
      extensionFrom50DmaPct,
      trailingStopPrice,
      stopBasis,
      riskToStopPct,
      capitalAtRiskInr,
      institutionalScore: a.institutional.score,
      isClean: a.institutional.isInstitutionalClean,
      actionVerdict,
      verdictReason,
    };
  };

  const holdingRows: PortfolioStageAuditRow[] = [];
  holdings.forEach((h, idx) => {
    const val = rawValues[idx] ?? 0;
    const wt = totalPortfolioValueInr > 0 ? (val / totalPortfolioValueInr) * 100 : h.weightPct;
    const row = evaluateStockRow(h.ticker, 'HOLDING', h.avgCost, val, wt);
    if (row) holdingRows.push(row);
  });

  const heldSet = new Set(holdings.map((h) => h.ticker.toUpperCase()));
  const watchlistRows: PortfolioStageAuditRow[] = [];
  for (const t of watchlistTickers) {
    if (heldSet.has(t.toUpperCase())) continue;
    const row = evaluateStockRow(t, 'WATCHLIST', null, 0, 0);
    if (row) watchlistRows.push(row);
  }

  // Sort holdings: TRIM/EXIT first to surface risk, then TRAIL TIGHT, then highest weight
  const verdictPriority: Record<PortfolioActionVerdict, number> = {
    'TRIM / EXIT': 0,
    'TRAIL TIGHT': 1,
    'WATCH SUPPORT': 2,
    'HOLD LEADER': 3,
  };
  holdingRows.sort((a, b) => {
    const pDiff = verdictPriority[a.actionVerdict] - verdictPriority[b.actionVerdict];
    if (pDiff !== 0) return pDiff;
    return b.weightPct - a.weightPct;
  });
  watchlistRows.sort((a, b) => b.rsRating - a.rsRating);

  let stage2WeightPct = 0;
  let stage2HoldingsCount = 0;
  let atRiskWeightPct = 0;
  let trimExitCount = 0;
  let trailTightCount = 0;
  let cleanWeightPct = 0;
  let weightedRsNum = 0;
  let weightDenom = 0;
  let totalCapitalAtRiskInr = 0;

  for (const r of holdingRows) {
    const w = r.weightPct > 0 ? r.weightPct : 100 / Math.max(1, holdingRows.length);
    weightDenom += w;
    weightedRsNum += w * r.rsRating;
    totalCapitalAtRiskInr += r.capitalAtRiskInr;
    if (r.stage === 'STAGE_2') {
      stage2WeightPct += w;
      stage2HoldingsCount += 1;
    }
    if (r.actionVerdict === 'TRIM / EXIT') {
      atRiskWeightPct += w;
      trimExitCount += 1;
    } else if (r.actionVerdict === 'TRAIL TIGHT') {
      trailTightCount += 1;
    }
    if (r.isClean) {
      cleanWeightPct += w;
    }
  }

  const normDenom = weightDenom > 0 ? weightDenom : 100;
  const stage2Norm = Math.min(100, (stage2WeightPct / normDenom) * 100);
  const atRiskNorm = Math.min(100, (atRiskWeightPct / normDenom) * 100);
  const cleanNorm = Math.min(100, (cleanWeightPct / normDenom) * 100);
  const avgWeightedRs = weightDenom > 0 ? weightedRsNum / weightDenom : 0;

  // Health Score (0-100): 40% Stage 2 Weight + 30% Avg RS + 20% Clean Weight - 25% At-Risk Weight
  const rawHealth =
    holdingRows.length === 0
      ? 50
      : stage2Norm * 0.4 + avgWeightedRs * 0.35 + cleanNorm * 0.25 - atRiskNorm * 0.45;
  const healthScore = Math.round(Math.max(5, Math.min(99, rawHealth)));

  return {
    holdingRows,
    watchlistRows,
    summary: {
      healthScore,
      holdingsCount: holdingRows.length,
      stage2WeightPct: Number(stage2Norm.toFixed(1)),
      stage2HoldingsCount,
      atRiskWeightPct: Number(atRiskNorm.toFixed(1)),
      trimExitCount,
      trailTightCount,
      cleanWeightPct: Number(cleanNorm.toFixed(1)),
      avgWeightedRs: Number(avgWeightedRs.toFixed(1)),
      totalCapitalAtRiskInr,
      totalPortfolioValueInr: Math.round(totalPortfolioValueInr),
    },
  };
}

/* ============================================================================
 * C. Live Multi-Condition Scanner Alert Engine (Zero-Firestore, localStorage)
 * ============================================================================ */

export type ScannerAlertCondition =
  | 'PRICE_ABOVE'
  | 'PRICE_BELOW'
  | 'RS_ABOVE'
  | 'STAGE_2_ENTRY'
  | 'STAGE_3_4_WARN'
  | 'BREAKOUT_55D'
  | 'RVOL_SURGE';

export interface ScannerAlertRule {
  id: string;
  ticker: string;
  condition: ScannerAlertCondition;
  threshold: number;
  note: string;
  enabled: boolean;
  createdAtIso: string;
}

export interface EvaluatedScannerAlert extends ScannerAlertRule {
  companyName: string;
  sector: string;
  cmp: number;
  change1dPct: number;
  rsRating: number;
  stageShort: string;
  triggered: boolean;
  liveValueLabel: string;
  conditionLabel: string;
  distanceLabel: string;
}

export const ALERT_CONDITION_META: Record<
  ScannerAlertCondition,
  { label: string; needsThreshold: boolean; unit: string; defaultThreshold: number }
> = {
  PRICE_ABOVE: { label: 'Price Above (₹)', needsThreshold: true, unit: '₹', defaultThreshold: 1000 },
  PRICE_BELOW: { label: 'Stop / Price Below (₹)', needsThreshold: true, unit: '₹', defaultThreshold: 900 },
  RS_ABOVE: { label: 'RS Rating ≥', needsThreshold: true, unit: 'RS', defaultThreshold: 80 },
  STAGE_2_ENTRY: { label: 'Fresh Stage 2 / 1B Coil', needsThreshold: false, unit: '', defaultThreshold: 0 },
  STAGE_3_4_WARN: { label: 'Stage 3 / 4 Breakdown Warn', needsThreshold: false, unit: '', defaultThreshold: 0 },
  BREAKOUT_55D: { label: '55D Pivot Breakout / Pending', needsThreshold: false, unit: '', defaultThreshold: 0 },
  RVOL_SURGE: { label: 'Volume Surge (RVOL ≥)', needsThreshold: true, unit: 'x', defaultThreshold: 1.8 },
};

export function createDefaultScannerAlerts(
  stocks: StockRecord[],
  analyses: Map<string, StockStageAnalysis>,
  portfolioTickers: string[]
): ScannerAlertRule[] {
  const nowIso = new Date().toISOString();
  const rules: ScannerAlertRule[] = [];
  const stockMap = new Map(stocks.map((s) => [s.ticker.toUpperCase(), s]));

  // 1. Add breakdown protection alert on first 2 portfolio holdings
  for (const t of portfolioTickers.slice(0, 2)) {
    const s = stockMap.get(t.toUpperCase());
    if (!s) continue;
    rules.push({
      id: `seed-stop-${s.ticker}`,
      ticker: s.ticker,
      condition: 'STAGE_3_4_WARN',
      threshold: 0,
      note: 'Portfolio trend-break protection watch',
      enabled: true,
      createdAtIso: nowIso,
    });
  }

  // 2. Add top 2 Stage 2 breakout / high-RS alerts from live universe
  const breakoutLeaders = stocks
    .map((s) => ({ s, a: analyses.get(s.ticker) }))
    .filter((x): x is { s: StockRecord; a: StockStageAnalysis } => Boolean(x.a))
    .filter(({ a }) => a.breakoutStatus === 'CONFIRMED' || a.breakoutStatus === 'PENDING')
    .sort((x, y) => y.a.rsRating - x.a.rsRating)
    .slice(0, 2);

  for (const { s, a } of breakoutLeaders) {
    rules.push({
      id: `seed-bo-${s.ticker}`,
      ticker: s.ticker,
      condition: 'BREAKOUT_55D',
      threshold: 0,
      note: `RS ${a.rsRating} ${a.breakoutStatus.toLowerCase()} 55D pivot tracker`,
      enabled: true,
      createdAtIso: nowIso,
    });
  }

  // 3. Add a volume surge radar alert on top Stage 1B / ES2 candidate
  const coilingCandidate = stocks
    .map((s) => ({ s, a: analyses.get(s.ticker) }))
    .filter((x): x is { s: StockRecord; a: StockStageAnalysis } => Boolean(x.a))
    .find(({ a }) => a.stage === 'STAGE_1B' || (a.stage === 'STAGE_2' && a.stage2Maturity === 'ES2'));

  if (coilingCandidate) {
    rules.push({
      id: `seed-rvol-${coilingCandidate.s.ticker}`,
      ticker: coilingCandidate.s.ticker,
      condition: 'RVOL_SURGE',
      threshold: 1.8,
      note: 'Institutional accumulation volume confirmation',
      enabled: true,
      createdAtIso: nowIso,
    });
  }

  return rules;
}

export function evaluateScannerAlerts(
  rules: ScannerAlertRule[],
  stocks: StockRecord[],
  analyses: Map<string, StockStageAnalysis>
): EvaluatedScannerAlert[] {
  const stockMap = new Map(stocks.map((s) => [s.ticker.toUpperCase(), s]));

  return rules
    .map((rule): EvaluatedScannerAlert | null => {
      const s = stockMap.get(rule.ticker.toUpperCase());
      const a = s ? analyses.get(s.ticker) : undefined;
      if (!s || !a) return null;

      const rvol = Number((s.swingVolRatio20d ?? 1).toFixed(2));
      let triggered = false;
      let liveValueLabel = `₹${s.cmp.toFixed(1)}`;
      let conditionLabel = ALERT_CONDITION_META[rule.condition].label;
      let distanceLabel = '—';

      switch (rule.condition) {
        case 'PRICE_ABOVE': {
          triggered = rule.enabled && s.cmp >= rule.threshold;
          conditionLabel = `Price ≥ ₹${rule.threshold.toLocaleString('en-IN')}`;
          liveValueLabel = `CMP ₹${s.cmp.toFixed(1)}`;
          const gap = ((s.cmp - rule.threshold) / Math.max(1, rule.threshold)) * 100;
          distanceLabel = triggered ? `+${gap.toFixed(1)}% above` : `${gap.toFixed(1)}% to trigger`;
          break;
        }
        case 'PRICE_BELOW': {
          triggered = rule.enabled && s.cmp <= rule.threshold;
          conditionLabel = `Price ≤ ₹${rule.threshold.toLocaleString('en-IN')}`;
          liveValueLabel = `CMP ₹${s.cmp.toFixed(1)}`;
          const gap = ((s.cmp - rule.threshold) / Math.max(1, rule.threshold)) * 100;
          distanceLabel = triggered ? `${gap.toFixed(1)}% breached` : `+${gap.toFixed(1)}% buffer`;
          break;
        }
        case 'RS_ABOVE': {
          triggered = rule.enabled && a.rsRating >= rule.threshold;
          conditionLabel = `RS Rating ≥ ${rule.threshold}`;
          liveValueLabel = `RS ${a.rsRating}`;
          const diff = a.rsRating - rule.threshold;
          distanceLabel = triggered ? `+${diff} pts` : `${diff} pts`;
          break;
        }
        case 'STAGE_2_ENTRY': {
          triggered =
            rule.enabled &&
            ((a.stage === 'STAGE_2' && a.stage2Maturity === 'ES2') || a.stage === 'STAGE_1B');
          conditionLabel = 'Fresh ES2 / S1B Coil';
          liveValueLabel = buildStageShort(a);
          distanceLabel = triggered ? 'Active setup' : `Currently ${buildStageShort(a)}`;
          break;
        }
        case 'STAGE_3_4_WARN': {
          triggered = rule.enabled && (a.stage === 'STAGE_3' || a.stage === 'STAGE_4');
          conditionLabel = 'Stage 3 / 4 Warning';
          liveValueLabel = buildStageShort(a);
          distanceLabel = triggered ? 'Trend broken' : `Safe (${buildStageShort(a)})`;
          break;
        }
        case 'BREAKOUT_55D': {
          triggered =
            rule.enabled &&
            (a.breakoutStatus === 'CONFIRMED' || a.breakoutStatus === 'PENDING');
          conditionLabel = '55D Pivot Breakout';
          liveValueLabel =
            a.breakoutStatus === 'CONFIRMED'
              ? 'Confirmed 55D'
              : a.breakoutStatus === 'PENDING'
              ? 'Pending ≤3%'
              : a.breakoutStatus === 'COILING'
              ? 'VCP Coiling'
              : 'Inside Base';
          distanceLabel = `${a.distFromPivot55dPct >= 0 ? '+' : ''}${a.distFromPivot55dPct.toFixed(1)}% vs pivot`;
          break;
        }
        case 'RVOL_SURGE': {
          triggered = rule.enabled && rvol >= rule.threshold;
          conditionLabel = `RVOL ≥ ${rule.threshold.toFixed(1)}x`;
          liveValueLabel = `${rvol.toFixed(2)}x`;
          const diff = rvol - rule.threshold;
          distanceLabel = triggered ? `+${diff.toFixed(2)}x surge` : `${diff.toFixed(2)}x below`;
          break;
        }
      }

      return {
        ...rule,
        companyName: s.name,
        sector: getDisplaySector(s),
        cmp: s.cmp,
        change1dPct: s.change1dPct,
        rsRating: a.rsRating,
        stageShort: buildStageShort(a),
        triggered,
        liveValueLabel,
        conditionLabel,
        distanceLabel,
      };
    })
    .filter((x): x is EvaluatedScannerAlert => x !== null)
    .sort((a, b) => {
      if (a.triggered !== b.triggered) return a.triggered ? -1 : 1;
      if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
      return b.rsRating - a.rsRating;
    });
}

/* ============================================================================
 * D. Daily Market Readiness & Institutional Execution Playbook
 * ============================================================================ */

export interface ReadinessCheckItem {
  id: string;
  label: string;
  status: 'PASS' | 'CAUTION' | 'FAIL';
  metric: string;
  note: string;
}

export interface MarketReadinessPlaybook {
  readinessScore: number;
  exposureCapPct: number;
  suggestedRiskPerTradePct: number;
  postureLabel: string;
  checks: ReadinessCheckItem[];
  focusThemes: string[];
  actionDirective: string;
}

export function computeMarketReadinessChecklist(params: {
  stocks: StockRecord[];
  tape: TapeInstrument[];
  fiiDiiFlows: FiiDiiSession[];
  indiaVix: number | null;
  disclosures?: Reg30Disclosure[];
  ownershipMap?: Record<string, StockMfOwnership>;
}): MarketReadinessPlaybook {
  const { stocks, tape, fiiDiiFlows, indiaVix, disclosures, ownershipMap } = params;
  const sectorRankings = computeSectorRankings(stocks);
  const sectorQuadMap = new Map(sectorRankings.map((s) => [s.sector, s.quadrant]));
  const analyses = computeUniverseStageAnalyses(stocks, {
    sectorQuadrantBySector: sectorQuadMap,
    disclosures,
    stockMfOwnership: ownershipMap,
  });
  const structure: MarketStageStructureSummary = computeMarketStageStructure(analyses);
  const valuation: NiftyValuationSnapshot = computeNiftyValuationSnapshot(stocks, tape, fiiDiiFlows);
  const flowSummary = computeFlowSummary(fiiDiiFlows);
  const { themes } = computeThematicStageBreadth(stocks, analyses);

  const checks: ReadinessCheckItem[] = [];

  // 1. Stage 2 Market Breadth
  const s2Status: ReadinessCheckItem['status'] =
    structure.stage2Pct >= 42 ? 'PASS' : structure.stage2Pct >= 26 ? 'CAUTION' : 'FAIL';
  checks.push({
    id: 'stage2-breadth',
    label: 'Stage 2 Uptrend Breadth',
    status: s2Status,
    metric: `${structure.stage2Pct}% S2 (${structure.stage2Count}/${structure.total})`,
    note:
      s2Status === 'PASS'
        ? 'Broad institutional uptrend supports breakout follow-through.'
        : s2Status === 'CAUTION'
        ? 'Selective tape; concentrate strictly in top-RS themes.'
        : 'Narrow breadth; avoid chasing breakouts and keep cash high.',
  });

  // 2. Breakout Traction
  const boTotal = structure.confirmedBreakoutCount + structure.pendingBreakoutCount;
  const boStatus: ReadinessCheckItem['status'] =
    boTotal >= 25 ? 'PASS' : boTotal >= 10 ? 'CAUTION' : 'FAIL';
  checks.push({
    id: 'breakout-traction',
    label: '55D Pivot Breakout Pipeline',
    status: boStatus,
    metric: `${structure.confirmedBreakoutCount} Conf · ${structure.pendingBreakoutCount} Pend`,
    note:
      boStatus === 'PASS'
        ? 'Healthy pipeline of confirmed & pending 55D breakouts.'
        : boStatus === 'CAUTION'
        ? 'Moderate setup supply; wait for RVOL ≥ 1.5x confirmation.'
        : 'Dry breakout pipeline; preserve capital in basing tape.',
  });

  // 3. Nifty Valuation & BEER Ratio
  const valStatus: ReadinessCheckItem['status'] =
    valuation.zone === 'CHEAP' || valuation.zone === 'FAIR'
      ? 'PASS'
      : valuation.zone === 'STRETCHED'
      ? 'CAUTION'
      : 'FAIL';
  checks.push({
    id: 'nifty-valuation',
    label: 'Nifty PE & BEER Regime',
    status: valStatus,
    metric: `${valuation.liveNiftyPe.toFixed(1)}x PE · BEER ${valuation.beerRatio.toFixed(2)}x`,
    note:
      valStatus === 'PASS'
        ? 'Reasonable valuation cushion vs 25Y Nifty median.'
        : valStatus === 'CAUTION'
        ? 'Stretched multiple; insist on earnings growth & ROE quality.'
        : 'Expensive zone; enforce tighter trailing stops on extended names.',
  });

  // 4. Institutional Cash Flow (5D FII + DII)
  const flowStatus: ReadinessCheckItem['status'] =
    flowSummary.last5NetCr >= 1500
      ? 'PASS'
      : flowSummary.last5NetCr >= -1500
      ? 'CAUTION'
      : 'FAIL';
  checks.push({
    id: 'fii-dii-flow',
    label: '5D Institutional Liquidity',
    status: flowStatus,
    metric: `${flowSummary.last5NetCr >= 0 ? '+' : ''}₹${Math.round(flowSummary.last5NetCr).toLocaleString('en-IN')} Cr`,
    note: `${flowSummary.regime} — DII vs FII net absorption over last 5 sessions.`,
  });

  // 5. Volatility (India VIX)
  const vixVal = indiaVix ?? 14.5;
  const vixStatus: ReadinessCheckItem['status'] =
    vixVal <= 16 ? 'PASS' : vixVal <= 21 ? 'CAUTION' : 'FAIL';
  checks.push({
    id: 'india-vix',
    label: 'India VIX Volatility Guard',
    status: vixStatus,
    metric: `VIX ${vixVal.toFixed(2)}`,
    note:
      vixStatus === 'PASS'
        ? 'Calm volatility regime; normal 1.0%–1.25% stop widths work cleanly.'
        : vixStatus === 'CAUTION'
        ? 'Elevated swing noise; widen stops slightly and cut position size.'
        : 'High volatility stress; halve position size and hedge delta.',
  });

  // 6. Thematic Leadership Breadth
  const leadingThemes = themes.filter((t) => t.regimeTag === 'LEADING');
  const themeStatus: ReadinessCheckItem['status'] =
    leadingThemes.length >= 4 ? 'PASS' : leadingThemes.length >= 2 ? 'CAUTION' : 'FAIL';
  checks.push({
    id: 'theme-leadership',
    label: 'Leading Theme Pockets',
    status: themeStatus,
    metric: `${leadingThemes.length}/${themes.length} Leading Themes`,
    note:
      leadingThemes.length > 0
        ? `Capital concentrated in ${leadingThemes.slice(0, 3).map((t) => t.shortName).join(', ')}.`
        : 'No theme >50% Stage 2; stay tactical on individual catalysts.',
  });

  const points = checks.reduce(
    (sum, c) => sum + (c.status === 'PASS' ? 16.7 : c.status === 'CAUTION' ? 8.3 : 0),
    0
  );
  const readinessScore = Math.round(Math.max(0, Math.min(100, points)));

  let exposureCapPct = 50;
  let suggestedRiskPerTradePct = 0.75;
  let postureLabel = 'SELECTIVE DEPLOYMENT';
  let actionDirective =
    'Deploy selectively into Institutional-Clean Stage 2 leaders inside top-3 themes; avoid extended chases.';

  if (readinessScore >= 78) {
    exposureCapPct = 100;
    suggestedRiskPerTradePct = 1.25;
    postureLabel = 'FULL OFFENSIVE';
    actionDirective =
      'Full equity exposure warranted. Press Early Stage 2 & confirmed 55D pivot breakouts in leading themes.';
  } else if (readinessScore >= 58) {
    exposureCapPct = 75;
    suggestedRiskPerTradePct = 1.0;
    postureLabel = 'CONSTRUCTIVE SELECTIVE';
    actionDirective =
      'Maintain 65%–75% exposure in high-RS Stage 2 leaders; demand RVOL ≥ 1.5x on new breakout entries.';
  } else if (readinessScore >= 38) {
    exposureCapPct = 45;
    suggestedRiskPerTradePct = 0.75;
    postureLabel = 'DEFENSIVE ROTATION';
    actionDirective =
      'Cap equity exposure below 50%. Trim Stage 3/4 laggards and trail existing winners tightly on 20-EMA.';
  } else {
    exposureCapPct = 25;
    suggestedRiskPerTradePct = 0.5;
    postureLabel = 'CAPITAL PRESERVATION';
    actionDirective =
      'Risk-off tape. Hold high cash, halt fresh breakout pyramids, and hedge F&O index delta.';
  }

  return {
    readinessScore,
    exposureCapPct,
    suggestedRiskPerTradePct,
    postureLabel,
    checks,
    focusThemes: themes.slice(0, 3).map((t) => t.name),
    actionDirective,
  };
}
