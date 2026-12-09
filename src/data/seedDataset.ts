import type {
  CalendarEvent,
  DeskAlert,
  FeedTimestamp,
  FiiDiiSession,
  InstitutionalDeal,
  MarketDataset,
  MfHolding4MRecord,
  MfMonthlyCashAllocation,
  MfMonthlyHoldingPoint,
  MutualFundScheme,
  NavHistoryPoint,
  NewsImpactItem,
  PortfolioModel,
  ResearchReportRecord,
  SectorName,
  StockRecord,
  TapeInstrument,
} from '../types/market.ts';
import { toFirestoreDocId } from '../utils/analytics.ts';
import { buildForensicsFromProfile } from '../utils/stockDisplay.ts';
import { computeVgmRankings } from '../../server/engines/vgmEngine.ts';
import {
  classifyHoldingAction,
  computeInvertedStockMfOwnership,
  computeMutualFundStarRatings,
  computeShareChangePct,
} from '../../server/engines/mfEngine.ts';
import { buildStockForwardIntelligence } from './forwardIntelSeed.ts';
import { SEED_MACRO_EVENTS, SEED_NEWS_ITEMS } from './macroNewsSeed.ts';
import { buildInstitutionalCommoditiesDataset } from '../../server/engines/commodityEngine.ts';
import {
  attachForensicProfiles,
  buildForensicDeskAlerts,
} from '../../server/engines/forensicEngine.ts';
import {
  buildSeedCompanyDocuments,
  buildSeedReg30Disclosures,
} from './filingsAndReg30Seed';
import {
  buildSeedBrandPresets,
  buildSeedGeneratedPosts,
} from './socialStudioSeed';
import {
  buildSeedAutopilotQueue,
  buildSeedCustomPdfTemplates,
  buildSeedScheduledCarousels,
} from './carouselAutopilotSeed';

interface Phase2StockMeta {
  macroSector: string;
  industry: string;
  basicIndustry: string;
  trailingPe: number;
  evEbitda: number;
  opmPct: number;
  revenueCagr3yPct: number;
  revenueCagr5yPct: number;
  patCagr3yPct: number;
  change3mPct: number;
  change6mPct: number;
  change12mPct: number;
  epsRevisionTrendPct: number;
}

const PHASE2_FUNDAMENTALS: Record<string, Phase2StockMeta> = {
  // IT (6)
  TCS: {
    macroSector: 'Information Technology',
    industry: 'IT - Software',
    basicIndustry: 'Computers - Software & Consulting',
    trailingPe: 30.8,
    evEbitda: 21.4,
    opmPct: 26.8,
    revenueCagr3yPct: 11.4,
    revenueCagr5yPct: 10.6,
    patCagr3yPct: 11.9,
    change3mPct: 8.6,
    change6mPct: 15.2,
    change12mPct: 18.4,
    epsRevisionTrendPct: 2.8,
  },
  INFY: {
    macroSector: 'Information Technology',
    industry: 'IT - Software',
    basicIndustry: 'Computers - Software & Consulting',
    trailingPe: 28.9,
    evEbitda: 19.6,
    opmPct: 23.9,
    revenueCagr3yPct: 10.8,
    revenueCagr5yPct: 11.2,
    patCagr3yPct: 9.8,
    change3mPct: 7.4,
    change6mPct: 18.6,
    change12mPct: 26.5,
    epsRevisionTrendPct: 2.1,
  },
  HCLTECH: {
    macroSector: 'Information Technology',
    industry: 'IT - Software',
    basicIndustry: 'Computers - Software & Consulting',
    trailingPe: 29.4,
    evEbitda: 18.8,
    opmPct: 22.4,
    revenueCagr3yPct: 12.6,
    revenueCagr5yPct: 11.9,
    patCagr3yPct: 13.8,
    change3mPct: 11.2,
    change6mPct: 24.4,
    change12mPct: 34.2,
    epsRevisionTrendPct: 4.2,
  },
  TECHM: {
    macroSector: 'Information Technology',
    industry: 'IT - Software',
    basicIndustry: 'Computers - Software & Consulting',
    trailingPe: 36.2,
    evEbitda: 22.8,
    opmPct: 13.2,
    revenueCagr3yPct: 6.4,
    revenueCagr5yPct: 7.1,
    patCagr3yPct: 5.2,
    change3mPct: 5.8,
    change6mPct: 16.4,
    change12mPct: 28.9,
    epsRevisionTrendPct: 1.4,
  },
  WIPRO: {
    macroSector: 'Information Technology',
    industry: 'IT - Software',
    basicIndustry: 'Computers - Software & Consulting',
    trailingPe: 24.6,
    evEbitda: 14.9,
    opmPct: 18.8,
    revenueCagr3yPct: 4.8,
    revenueCagr5yPct: 6.2,
    patCagr3yPct: 3.1,
    change3mPct: -2.4,
    change6mPct: 4.2,
    change12mPct: 9.6,
    epsRevisionTrendPct: -3.2,
  },
  PERSISTENT: {
    macroSector: 'Information Technology',
    industry: 'IT - Software',
    basicIndustry: 'Digital Engineering & ER&D',
    trailingPe: 61.5,
    evEbitda: 41.2,
    opmPct: 17.6,
    revenueCagr3yPct: 26.4,
    revenueCagr5yPct: 24.8,
    patCagr3yPct: 28.9,
    change3mPct: 18.4,
    change6mPct: 36.2,
    change12mPct: 62.4,
    epsRevisionTrendPct: 6.8,
  },

  // Metals (4)
  HINDALCO: {
    macroSector: 'Commodities',
    industry: 'Non - Ferrous Metals',
    basicIndustry: 'Aluminium',
    trailingPe: 13.4,
    evEbitda: 7.1,
    opmPct: 13.8,
    revenueCagr3yPct: 14.2,
    revenueCagr5yPct: 13.1,
    patCagr3yPct: 21.4,
    change3mPct: 14.6,
    change6mPct: 22.8,
    change12mPct: 38.6,
    epsRevisionTrendPct: 5.9,
  },
  NATIONALUM: {
    macroSector: 'Commodities',
    industry: 'Non - Ferrous Metals',
    basicIndustry: 'Aluminium',
    trailingPe: 14.8,
    evEbitda: 8.2,
    opmPct: 27.4,
    revenueCagr3yPct: 16.8,
    revenueCagr5yPct: 14.6,
    patCagr3yPct: 34.5,
    change3mPct: 19.2,
    change6mPct: 31.4,
    change12mPct: 74.2,
    epsRevisionTrendPct: 8.4,
  },
  HINDZINC: {
    macroSector: 'Commodities',
    industry: 'Non - Ferrous Metals',
    basicIndustry: 'Zinc & Silver',
    trailingPe: 24.2,
    evEbitda: 13.8,
    opmPct: 48.2,
    revenueCagr3yPct: 9.8,
    revenueCagr5yPct: 9.4,
    patCagr3yPct: 11.2,
    change3mPct: 8.4,
    change6mPct: 12.6,
    change12mPct: 46.8,
    epsRevisionTrendPct: 2.2,
  },
  VEDL: {
    macroSector: 'Commodities',
    industry: 'Diversified Metals',
    basicIndustry: 'Diversified Metals & Mining',
    trailingPe: 15.6,
    evEbitda: 6.4,
    opmPct: 26.9,
    revenueCagr3yPct: 11.2,
    revenueCagr5yPct: 10.4,
    patCagr3yPct: 14.6,
    change3mPct: 6.8,
    change6mPct: 14.2,
    change12mPct: 58.4,
    epsRevisionTrendPct: 1.8,
  },

  // BFSI (4)
  ICICIBANK: {
    macroSector: 'Financial Services',
    industry: 'Banks',
    basicIndustry: 'Private Sector Bank',
    trailingPe: 20.4,
    evEbitda: 13.4,
    opmPct: 34.8,
    revenueCagr3yPct: 18.6,
    revenueCagr5yPct: 16.4,
    patCagr3yPct: 24.2,
    change3mPct: 10.4,
    change6mPct: 18.9,
    change12mPct: 31.2,
    epsRevisionTrendPct: 4.4,
  },
  HDFCBANK: {
    macroSector: 'Financial Services',
    industry: 'Banks',
    basicIndustry: 'Private Sector Bank',
    trailingPe: 19.6,
    evEbitda: 12.8,
    opmPct: 32.4,
    revenueCagr3yPct: 16.4,
    revenueCagr5yPct: 15.8,
    patCagr3yPct: 17.6,
    change3mPct: 8.2,
    change6mPct: 16.4,
    change12mPct: 16.8,
    epsRevisionTrendPct: 2.6,
  },
  SBIN: {
    macroSector: 'Financial Services',
    industry: 'Banks',
    basicIndustry: 'Public Sector Bank',
    trailingPe: 11.4,
    evEbitda: 8.6,
    opmPct: 28.2,
    revenueCagr3yPct: 14.8,
    revenueCagr5yPct: 12.9,
    patCagr3yPct: 26.8,
    change3mPct: 6.9,
    change6mPct: 11.8,
    change12mPct: 36.4,
    epsRevisionTrendPct: 3.1,
  },
  BAJFINANCE: {
    macroSector: 'Financial Services',
    industry: 'Finance',
    basicIndustry: 'Non Banking Financial Company (NBFC)',
    trailingPe: 27.6,
    evEbitda: 16.2,
    opmPct: 38.6,
    revenueCagr3yPct: 26.2,
    revenueCagr5yPct: 22.8,
    patCagr3yPct: 22.4,
    change3mPct: -4.2,
    change6mPct: -2.8,
    change12mPct: -6.4,
    epsRevisionTrendPct: -3.8,
  },

  // Auto (4)
  'M&M': {
    macroSector: 'Consumer Discretionary',
    industry: 'Automobiles',
    basicIndustry: 'Passenger Cars & Utility Vehicles',
    trailingPe: 30.4,
    evEbitda: 18.6,
    opmPct: 19.4,
    revenueCagr3yPct: 22.4,
    revenueCagr5yPct: 17.8,
    patCagr3yPct: 28.6,
    change3mPct: 12.8,
    change6mPct: 26.4,
    change12mPct: 68.5,
    epsRevisionTrendPct: 6.2,
  },
  MARUTI: {
    macroSector: 'Consumer Discretionary',
    industry: 'Automobiles',
    basicIndustry: 'Passenger Cars & Utility Vehicles',
    trailingPe: 26.4,
    evEbitda: 17.4,
    opmPct: 12.6,
    revenueCagr3yPct: 15.6,
    revenueCagr5yPct: 12.4,
    patCagr3yPct: 21.8,
    change3mPct: -2.6,
    change6mPct: 1.4,
    change12mPct: 12.2,
    epsRevisionTrendPct: -1.4,
  },
  TATAMOTORS: {
    macroSector: 'Consumer Discretionary',
    industry: 'Automobiles',
    basicIndustry: 'Passenger Cars & Utility Vehicles',
    trailingPe: 10.4,
    evEbitda: 5.8,
    opmPct: 13.4,
    revenueCagr3yPct: 12.8,
    revenueCagr5yPct: 8.6,
    patCagr3yPct: 9.2,
    change3mPct: -18.4,
    change6mPct: -14.2,
    change12mPct: 8.6,
    epsRevisionTrendPct: -7.6,
  },
  'BAJAJ-AUTO': {
    macroSector: 'Consumer Discretionary',
    industry: 'Automobiles',
    basicIndustry: '2/3 Wheelers',
    trailingPe: 33.2,
    evEbitda: 24.6,
    opmPct: 20.2,
    revenueCagr3yPct: 16.4,
    revenueCagr5yPct: 11.8,
    patCagr3yPct: 18.9,
    change3mPct: -8.2,
    change6mPct: 6.8,
    change12mPct: 44.2,
    epsRevisionTrendPct: -2.1,
  },

  // Pharma (3)
  SUNPHARMA: {
    macroSector: 'Healthcare',
    industry: 'Pharmaceuticals & Biotechnology',
    basicIndustry: 'Specialty Pharmaceuticals',
    trailingPe: 41.2,
    evEbitda: 28.4,
    opmPct: 28.1,
    revenueCagr3yPct: 13.8,
    revenueCagr5yPct: 11.9,
    patCagr3yPct: 19.6,
    change3mPct: 7.8,
    change6mPct: 19.4,
    change12mPct: 42.6,
    epsRevisionTrendPct: 4.1,
  },
  CIPLA: {
    macroSector: 'Healthcare',
    industry: 'Pharmaceuticals & Biotechnology',
    basicIndustry: 'Generics & Formulations',
    trailingPe: 27.8,
    evEbitda: 17.6,
    opmPct: 25.4,
    revenueCagr3yPct: 11.2,
    revenueCagr5yPct: 10.4,
    patCagr3yPct: 16.4,
    change3mPct: 2.6,
    change6mPct: 8.9,
    change12mPct: 24.8,
    epsRevisionTrendPct: 1.5,
  },
  DRREDDY: {
    macroSector: 'Healthcare',
    industry: 'Pharmaceuticals & Biotechnology',
    basicIndustry: 'Generics & Formulations',
    trailingPe: 19.8,
    evEbitda: 12.9,
    opmPct: 26.2,
    revenueCagr3yPct: 10.4,
    revenueCagr5yPct: 9.8,
    patCagr3yPct: 14.2,
    change3mPct: -4.8,
    change6mPct: 3.1,
    change12mPct: 11.4,
    epsRevisionTrendPct: -2.9,
  },

  // FMCG (3)
  ITC: {
    macroSector: 'Fast Moving Consumer Goods',
    industry: 'Diversified FMCG',
    basicIndustry: 'Diversified FMCG',
    trailingPe: 28.6,
    evEbitda: 20.8,
    opmPct: 36.4,
    revenueCagr3yPct: 10.6,
    revenueCagr5yPct: 9.8,
    patCagr3yPct: 12.8,
    change3mPct: 2.4,
    change6mPct: 9.2,
    change12mPct: 10.8,
    epsRevisionTrendPct: 1.2,
  },
  HINDUNILVR: {
    macroSector: 'Fast Moving Consumer Goods',
    industry: 'Diversified FMCG',
    basicIndustry: 'Personal & Household Products',
    trailingPe: 55.4,
    evEbitda: 38.2,
    opmPct: 23.6,
    revenueCagr3yPct: 6.2,
    revenueCagr5yPct: 8.4,
    patCagr3yPct: 5.9,
    change3mPct: -9.8,
    change6mPct: -3.4,
    change12mPct: -4.2,
    epsRevisionTrendPct: -4.5,
  },
  NESTLEIND: {
    macroSector: 'Fast Moving Consumer Goods',
    industry: 'Food Products',
    basicIndustry: 'Packaged Foods',
    trailingPe: 68.4,
    evEbitda: 46.8,
    opmPct: 24.1,
    revenueCagr3yPct: 9.4,
    revenueCagr5yPct: 10.2,
    patCagr3yPct: 10.8,
    change3mPct: -7.4,
    change6mPct: -6.1,
    change12mPct: -5.8,
    epsRevisionTrendPct: -3.4,
  },
};

function generatePriceSeries(cmp: number, change1mPct: number, seed: number): { date: string; close: number }[] {
  const dates = [
    '10 Nov', '11 Nov', '12 Nov', '13 Nov', '14 Nov',
    '17 Nov', '18 Nov', '19 Nov', '20 Nov', '21 Nov', '24 Nov', '25 Nov',
  ];
  const start = cmp / (1 + change1mPct / 100);
  return dates.map((date, idx) => {
    const progress = idx / (dates.length - 1);
    const wave = Math.sin(idx * 1.15 + seed) * (cmp * 0.012);
    const raw = idx === dates.length - 1 ? cmp : start + (cmp - start) * progress + wave;
    return {
      date,
      close: Math.round(raw * 10) / 10,
    };
  });
}

function generatePriceSeries12m(
  cmp: number,
  change1mPct: number,
  change3mPct: number,
  change6mPct: number,
  change12mPct: number,
  seed: number
): { month: string; close: number }[] {
  const months = [
    'Dec 25', 'Jan 26', 'Feb 26', 'Mar 26', 'Apr 26', 'May 26',
    'Jun 26', 'Jul 26', 'Aug 26', 'Sep 26', 'Oct 26', 'Nov 26',
  ];
  const anchor0 = cmp / (1 + change12mPct / 100);
  const anchor5 = cmp / (1 + change6mPct / 100);
  const anchor8 = cmp / (1 + change3mPct / 100);
  const anchor10 = cmp / (1 + change1mPct / 100);

  const interp = (a: number, b: number, t: number, idx: number) => {
    const wave = Math.sin(idx * 1.35 + seed * 0.9) * (cmp * 0.018);
    return Math.round((a + (b - a) * t + wave) * 10) / 10;
  };

  return months.map((month, idx) => {
    let close = cmp;
    if (idx === 0) close = Math.round(anchor0 * 10) / 10;
    else if (idx < 5) close = interp(anchor0, anchor5, idx / 5, idx);
    else if (idx === 5) close = Math.round(anchor5 * 10) / 10;
    else if (idx < 8) close = interp(anchor5, anchor8, (idx - 5) / 3, idx);
    else if (idx === 8) close = Math.round(anchor8 * 10) / 10;
    else if (idx < 10) close = interp(anchor8, anchor10, (idx - 8) / 2, idx);
    else if (idx === 10) close = Math.round(anchor10 * 10) / 10;
    else close = cmp;

    return { month, close: Math.max(1, close) };
  });
}

const MF_MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Generates a realistic 60-month historical NAV series (Dec 2021 -> Nov 2026)
 * anchored to latestNav, 1Y, 3Y, and 5Y CAGR, plus a paired Category Benchmark NAV curve.
 */
function generateNavHistory60m(
  latestNav: number,
  return1yPct: number,
  return3yPct: number,
  return5yPct: number,
  alpha: number,
  stdDevPct: number,
  seed: number
): NavHistoryPoint[] {
  const totalMonths = 60;
  // End month: Nov 2026 -> index 59. Start month: Dec 2021 -> index 0.
  const nav59 = latestNav;
  const nav47 = nav59 / (1 + return1yPct / 100);
  const nav23 = nav59 / Math.pow(1 + return3yPct / 100, 3);
  const nav0 = nav59 / Math.pow(1 + return5yPct / 100, 59 / 12);

  const bench59 = 1000;
  const bench1y = Math.max(4.5, return1yPct - alpha * 0.85);
  const bench3y = Math.max(5.0, return3yPct - alpha * 0.9);
  const bench5y = Math.max(5.5, return5yPct - alpha * 0.9);
  const bench47 = bench59 / (1 + bench1y / 100);
  const bench23 = bench59 / Math.pow(1 + bench3y / 100, 3);
  const bench0 = bench59 / Math.pow(1 + bench5y / 100, 59 / 12);

  const volScale = Math.min(0.055, Math.max(0.001, (stdDevPct / 100) * 0.24));

  const interpExp = (a: number, b: number, t: number) => a * Math.pow(b / Math.max(0.01, a), t);

  const points: NavHistoryPoint[] = [];
  for (let i = 0; i < totalMonths; i++) {
    const absMonth = 2021 * 12 + 11 + i; // Dec 2021 = 2021*12 + 11
    const y = Math.floor(absMonth / 12);
    const m = absMonth % 12;
    const label = `${MF_MONTH_LABELS[m]} ${String(y).slice(-2)}`;
    const dateIso = `${y}-${String(m + 1).padStart(2, '0')}-25`;

    let baseNav: number;
    let baseBench: number;
    if (i <= 23) {
      const t = i / 23;
      baseNav = interpExp(nav0, nav23, t);
      baseBench = interpExp(bench0, bench23, t);
    } else if (i <= 47) {
      const t = (i - 23) / 24;
      baseNav = interpExp(nav23, nav47, t);
      baseBench = interpExp(bench23, bench47, t);
    } else {
      const t = (i - 47) / 12;
      baseNav = interpExp(nav47, nav59, t);
      baseBench = interpExp(bench47, bench59, t);
    }

    // Keep exact anchors at idx 0, 23, 47, 59; apply realistic Indian cycle oscillation in between
    const isAnchor = i === 0 || i === 23 || i === 47 || i === 59;
    const cycleWave = isAnchor
      ? 0
      : (Math.sin(i * 0.52 + seed * 0.7) * 0.65 + Math.cos(i * 0.27 + seed * 0.3) * 0.35) * volScale;
    const benchWave = isAnchor
      ? 0
      : (Math.sin(i * 0.52 + 0.4) * 0.65 + Math.cos(i * 0.27 + 0.2) * 0.35) * (volScale * 0.82);

    const nav = Math.round(Math.max(10, baseNav * (1 + cycleWave)) * 100) / 100;
    const benchmarkNav = Math.round(Math.max(10, baseBench * (1 + benchWave)) * 100) / 100;

    points.push({ month: label, dateIso, nav, benchmarkNav });
  }

  return points;
}

const AMFI_DISCLOSURE_MONTHS: [string, string, string, string] = [
  'Aug 26',
  'Sep 26',
  'Oct 26',
  'Nov 26',
];

interface Scheme4MBlueprint {
  cashDebt4m: [number, number, number, number];
  holdings: Array<{
    ticker: string;
    weights: [number, number, number, number]; // Aug 26, Sep 26, Oct 26, Nov 26 (% of AUM)
  }>;
}

// Realistic 4-month AMFI equity holdings across the 15 schemes mapped strictly to the 24 Nifty 500 stocks
const AMFI_4M_BLUEPRINTS: Record<string, Scheme4MBlueprint> = {
  PPFAS_FLEXI: {
    cashDebt4m: [15.4, 14.8, 14.2, 13.6],
    holdings: [
      { ticker: 'HDFCBANK', weights: [7.62, 7.84, 7.88, 8.12] }, // INCREASED
      { ticker: 'ITC', weights: [5.28, 5.34, 5.36, 5.46] }, // INCREASED
      { ticker: 'ICICIBANK', weights: [4.45, 4.58, 4.64, 4.82] }, // INCREASED
      { ticker: 'HCLTECH', weights: [3.62, 3.74, 3.83, 4.15] }, // INCREASED
      { ticker: 'CIPLA', weights: [3.12, 3.14, 3.10, 3.18] }, // INCREASED
      { ticker: 'INFY', weights: [3.40, 3.25, 3.12, 2.86] }, // REDUCED
      { ticker: 'MARUTI', weights: [2.85, 2.68, 2.42, 2.15] }, // REDUCED
      { ticker: 'NATIONALUM', weights: [0, 0, 0, 1.84] }, // NEW_ENTRY
      { ticker: 'SUNPHARMA', weights: [0, 0, 0, 1.62] }, // NEW_ENTRY
      { ticker: 'TATAMOTORS', weights: [2.15, 1.72, 1.18, 0] }, // COMPLETE_EXIT
      { ticker: 'WIPRO', weights: [1.45, 1.10, 0.74, 0] }, // COMPLETE_EXIT
    ],
  },
  HDFC_FLEXI: {
    cashDebt4m: [7.8, 7.2, 6.9, 6.4],
    holdings: [
      { ticker: 'ICICIBANK', weights: [8.64, 8.82, 8.93, 9.15] }, // INCREASED
      { ticker: 'HDFCBANK', weights: [7.95, 8.12, 8.24, 8.42] }, // INCREASED
      { ticker: 'SBIN', weights: [5.80, 5.92, 6.02, 6.18] }, // INCREASED
      { ticker: 'INFY', weights: [4.95, 5.04, 5.12, 5.24] }, // INCREASED
      { ticker: 'HINDALCO', weights: [3.10, 3.32, 3.54, 3.92] }, // INCREASED
      { ticker: 'M&M', weights: [3.45, 3.62, 3.78, 4.05] }, // INCREASED
      { ticker: 'CIPLA', weights: [2.84, 2.68, 2.52, 2.28] }, // REDUCED
      { ticker: 'BAJFINANCE', weights: [3.12, 2.85, 2.54, 2.12] }, // REDUCED
      { ticker: 'PERSISTENT', weights: [0, 0, 0, 2.18] }, // NEW_ENTRY
      { ticker: 'HINDUNILVR', weights: [1.92, 1.48, 0.96, 0] }, // COMPLETE_EXIT
    ],
  },
  ICICI_BLUECHIP: {
    cashDebt4m: [6.2, 5.9, 5.5, 5.1],
    holdings: [
      { ticker: 'ICICIBANK', weights: [8.92, 9.08, 9.20, 9.48] }, // INCREASED
      { ticker: 'HDFCBANK', weights: [8.25, 8.42, 8.56, 8.76] }, // INCREASED
      { ticker: 'INFY', weights: [6.48, 6.60, 6.70, 6.84] }, // INCREASED
      { ticker: 'SUNPHARMA', weights: [4.42, 4.58, 4.73, 4.92] }, // INCREASED
      { ticker: 'M&M', weights: [3.86, 4.08, 4.29, 4.65] }, // INCREASED
      { ticker: 'TCS', weights: [4.55, 4.42, 4.30, 4.08] }, // REDUCED
      { ticker: 'MARUTI', weights: [3.42, 3.24, 3.05, 2.74] }, // REDUCED
      { ticker: 'ITC', weights: [3.22, 3.20, 3.18, 3.18] }, // UNCHANGED
      { ticker: 'HINDALCO', weights: [0, 0, 0, 2.46] }, // NEW_ENTRY
      { ticker: 'TATAMOTORS', weights: [2.48, 1.94, 1.32, 0] }, // COMPLETE_EXIT
    ],
  },
  MIRAE_LARGECAP: {
    cashDebt4m: [2.6, 2.4, 2.1, 1.9],
    holdings: [
      { ticker: 'HDFCBANK', weights: [9.18, 9.32, 9.46, 9.62] }, // INCREASED
      { ticker: 'ICICIBANK', weights: [8.04, 8.18, 8.31, 8.45] }, // INCREASED
      { ticker: 'INFY', weights: [6.65, 6.74, 6.82, 6.92] }, // INCREASED
      { ticker: 'TCS', weights: [4.90, 4.98, 5.06, 5.14] }, // INCREASED
      { ticker: 'SBIN', weights: [4.25, 4.34, 4.43, 4.55] }, // INCREASED
      { ticker: 'BAJFINANCE', weights: [3.95, 3.74, 3.52, 3.18] }, // REDUCED
      { ticker: 'DRREDDY', weights: [2.75, 2.62, 2.48, 2.26] }, // REDUCED
      { ticker: 'HCLTECH', weights: [0, 0, 0, 2.64] }, // NEW_ENTRY
      { ticker: 'BAJAJ-AUTO', weights: [2.30, 2.26, 2.24, 2.24] }, // UNCHANGED
      { ticker: 'WIPRO', weights: [1.84, 1.42, 0.88, 0] }, // COMPLETE_EXIT
    ],
  },
  AXIS_BLUECHIP: {
    cashDebt4m: [4.8, 5.2, 5.6, 6.1],
    holdings: [
      { ticker: 'ICICIBANK', weights: [9.52, 9.64, 9.74, 9.84] }, // INCREASED
      { ticker: 'HDFCBANK', weights: [8.76, 8.88, 9.00, 9.12] }, // INCREASED
      { ticker: 'BAJFINANCE', weights: [7.12, 6.88, 6.63, 6.45] }, // REDUCED
      { ticker: 'TCS', weights: [5.64, 5.70, 5.76, 5.82] }, // INCREASED
      { ticker: 'HINDUNILVR', weights: [4.75, 4.58, 4.38, 4.24] }, // REDUCED
      { ticker: 'NESTLEIND', weights: [3.92, 3.74, 3.56, 3.28] }, // REDUCED
      { ticker: 'INFY', weights: [4.80, 4.82, 4.84, 4.84] }, // UNCHANGED
      { ticker: 'SUNPHARMA', weights: [0, 0, 0, 2.86] }, // NEW_ENTRY
      { ticker: 'M&M', weights: [0, 0, 0, 2.54] }, // NEW_ENTRY
      { ticker: 'TATAMOTORS', weights: [2.62, 2.15, 1.48, 0] }, // COMPLETE_EXIT
    ],
  },
  HDFC_MIDCAP: {
    cashDebt4m: [6.8, 6.4, 5.9, 5.6],
    holdings: [
      { ticker: 'PERSISTENT', weights: [3.92, 4.18, 4.46, 4.84] }, // INCREASED
      { ticker: 'NATIONALUM', weights: [2.45, 2.68, 2.90, 3.42] }, // INCREASED
      { ticker: 'HINDALCO', weights: [2.42, 2.58, 2.72, 2.96] }, // INCREASED
      { ticker: 'CIPLA', weights: [2.40, 2.48, 2.55, 2.65] }, // INCREASED
      { ticker: 'TECHM', weights: [1.95, 2.04, 2.13, 2.28] }, // INCREASED
      { ticker: 'BAJAJ-AUTO', weights: [2.35, 2.18, 2.02, 1.78] }, // REDUCED
      { ticker: 'DRREDDY', weights: [2.10, 1.98, 1.88, 1.64] }, // REDUCED
      { ticker: 'M&M', weights: [0, 0, 0, 2.14] }, // NEW_ENTRY
      { ticker: 'HINDZINC', weights: [1.96, 1.54, 1.08, 0] }, // COMPLETE_EXIT
    ],
  },
  KOTAK_EMERGING: {
    cashDebt4m: [4.2, 3.9, 3.7, 3.4],
    holdings: [
      { ticker: 'PERSISTENT', weights: [3.48, 3.68, 3.86, 4.12] }, // INCREASED
      { ticker: 'NATIONALUM', weights: [2.15, 2.34, 2.52, 2.86] }, // INCREASED
      { ticker: 'M&M', weights: [2.28, 2.42, 2.55, 2.75] }, // INCREASED
      { ticker: 'DRREDDY', weights: [2.00, 2.05, 2.10, 2.18] }, // INCREASED
      { ticker: 'HCLTECH', weights: [1.78, 1.85, 1.92, 2.04] }, // INCREASED
      { ticker: 'TECHM', weights: [2.18, 2.04, 1.92, 1.72] }, // REDUCED
      { ticker: 'NESTLEIND', weights: [1.85, 1.72, 1.58, 1.34] }, // REDUCED
      { ticker: 'HINDALCO', weights: [0, 0, 0, 1.92] }, // NEW_ENTRY
      { ticker: 'WIPRO', weights: [1.54, 1.18, 0.72, 0] }, // COMPLETE_EXIT
    ],
  },
  NIPPON_SMALLCAP: {
    cashDebt4m: [5.4, 4.9, 4.6, 4.2],
    holdings: [
      { ticker: 'NATIONALUM', weights: [1.82, 2.02, 2.20, 2.64] }, // INCREASED
      { ticker: 'PERSISTENT', weights: [1.96, 2.10, 2.20, 2.48] }, // INCREASED
      { ticker: 'HDFCBANK', weights: [1.86, 1.94, 2.00, 2.12] }, // INCREASED
      { ticker: 'HINDALCO', weights: [1.45, 1.56, 1.68, 1.94] }, // INCREASED
      { ticker: 'SBIN', weights: [1.55, 1.62, 1.68, 1.82] }, // INCREASED
      { ticker: 'TECHM', weights: [1.68, 1.56, 1.44, 1.24] }, // REDUCED
      { ticker: 'VEDL', weights: [1.52, 1.38, 1.22, 0.96] }, // REDUCED
      { ticker: 'HCLTECH', weights: [0, 0, 0, 1.58] }, // NEW_ENTRY
      { ticker: 'TATAMOTORS', weights: [1.42, 1.12, 0.74, 0] }, // COMPLETE_EXIT
    ],
  },
  SBI_SMALLCAP: {
    cashDebt4m: [8.4, 8.1, 7.6, 7.2],
    holdings: [
      { ticker: 'NATIONALUM', weights: [2.42, 2.58, 2.73, 2.95] }, // INCREASED
      { ticker: 'CIPLA', weights: [2.14, 2.22, 2.28, 2.42] }, // INCREASED
      { ticker: 'TECHM', weights: [1.86, 1.94, 2.02, 2.18] }, // INCREASED
      { ticker: 'HINDZINC', weights: [2.24, 2.10, 1.97, 1.85] }, // REDUCED
      { ticker: 'SUNPHARMA', weights: [1.54, 1.58, 1.62, 1.72] }, // INCREASED
      { ticker: 'BAJAJ-AUTO', weights: [1.92, 1.78, 1.66, 1.48] }, // REDUCED
      { ticker: 'PERSISTENT', weights: [0, 0, 0, 1.96] }, // NEW_ENTRY
      { ticker: 'VEDL', weights: [1.65, 1.28, 0.84, 0] }, // COMPLETE_EXIT
    ],
  },
  QUANT_ELSS: {
    cashDebt4m: [8.6, 7.4, 6.2, 5.4],
    holdings: [
      { ticker: 'HINDALCO', weights: [5.24, 5.62, 5.97, 6.45] }, // INCREASED
      { ticker: 'SBIN', weights: [5.42, 5.56, 5.70, 5.92] }, // INCREASED
      { ticker: 'SUNPHARMA', weights: [5.02, 5.14, 5.26, 5.42] }, // INCREASED
      { ticker: 'VEDL', weights: [3.86, 3.96, 4.06, 4.18] }, // INCREASED
      { ticker: 'ITC', weights: [3.72, 3.78, 3.84, 3.94] }, // INCREASED
      { ticker: 'NATIONALUM', weights: [0, 0, 0, 3.86] }, // NEW_ENTRY
      { ticker: 'PERSISTENT', weights: [0, 0, 0, 3.12] }, // NEW_ENTRY
      { ticker: 'HINDZINC', weights: [3.65, 3.24, 2.86, 2.34] }, // REDUCED
      { ticker: 'BAJFINANCE', weights: [3.48, 2.86, 2.14, 0] }, // COMPLETE_EXIT
      { ticker: 'HINDUNILVR', weights: [2.64, 2.10, 1.42, 0] }, // COMPLETE_EXIT
    ],
  },
  MIRAE_ELSS: {
    cashDebt4m: [2.4, 2.1, 1.9, 1.8],
    holdings: [
      { ticker: 'HDFCBANK', weights: [8.12, 8.28, 8.44, 8.64] }, // INCREASED
      { ticker: 'ICICIBANK', weights: [6.86, 7.04, 7.18, 7.42] }, // INCREASED
      { ticker: 'INFY', weights: [5.48, 5.60, 5.70, 5.84] }, // INCREASED
      { ticker: 'M&M', weights: [3.82, 4.02, 4.18, 4.48] }, // INCREASED
      { ticker: 'HCLTECH', weights: [3.48, 3.60, 3.74, 3.92] }, // INCREASED
      { ticker: 'SBIN', weights: [3.94, 3.76, 3.60, 3.34] }, // REDUCED
      { ticker: 'MARUTI', weights: [2.98, 2.84, 2.68, 2.42] }, // REDUCED
      { ticker: 'DRREDDY', weights: [0, 0, 0, 2.26] }, // NEW_ENTRY
      { ticker: 'WIPRO', weights: [1.74, 1.32, 0.82, 0] }, // COMPLETE_EXIT
    ],
  },
  UTI_NIFTY50: {
    cashDebt4m: [0.4, 0.3, 0.3, 0.2],
    holdings: [
      { ticker: 'HDFCBANK', weights: [11.24, 11.38, 11.48, 11.62] }, // INCREASED
      { ticker: 'ICICIBANK', weights: [8.08, 8.18, 8.26, 8.42] }, // INCREASED
      { ticker: 'INFY', weights: [5.98, 6.04, 6.10, 6.18] }, // INCREASED
      { ticker: 'TCS', weights: [4.02, 4.04, 4.06, 4.12] }, // INCREASED
      { ticker: 'ITC', weights: [3.98, 4.00, 4.01, 4.05] }, // UNCHANGED
      { ticker: 'SBIN', weights: [3.12, 3.16, 3.20, 3.26] }, // INCREASED
      { ticker: 'M&M', weights: [2.42, 2.52, 2.60, 2.74] }, // INCREASED
      { ticker: 'SUNPHARMA', weights: [1.86, 1.90, 1.94, 2.02] }, // INCREASED
      { ticker: 'HINDUNILVR', weights: [2.24, 2.18, 2.12, 2.04] }, // REDUCED
      { ticker: 'TATAMOTORS', weights: [1.84, 1.72, 1.62, 1.46] }, // REDUCED
      { ticker: 'BAJFINANCE', weights: [2.08, 2.02, 1.96, 1.88] }, // REDUCED
    ],
  },
  HDFC_CORPBOND: {
    cashDebt4m: [100, 100, 100, 100],
    holdings: [],
  },
  ICICI_CORPBOND: {
    cashDebt4m: [100, 100, 100, 100],
    holdings: [],
  },
  SBI_LIQUID: {
    cashDebt4m: [100, 100, 100, 100],
    holdings: [],
  },
};

function build4MHoldingsAndAllocations(
  schemeCode: string,
  aumCr: number,
  assetClass: MutualFundScheme['assetClass'],
  stockByTicker: Map<string, StockRecord>
): {
  disclosureMonths: [string, string, string, string];
  holdings4m: MfHolding4MRecord[];
  monthlyAllocations: [
    MfMonthlyCashAllocation,
    MfMonthlyCashAllocation,
    MfMonthlyCashAllocation,
    MfMonthlyCashAllocation,
  ];
  derivedTopHoldings: { ticker: string; weightPct: number; momDeltaBps: number }[];
} {
  const bp = AMFI_4M_BLUEPRINTS[schemeCode];
  if (!bp || assetClass === 'Debt') {
    const allocs = AMFI_DISCLOSURE_MONTHS.map((month) => ({
      month,
      equityPct: 0,
      cashDebtPct: 100,
      sectorWeights: {},
    })) as [
      MfMonthlyCashAllocation,
      MfMonthlyCashAllocation,
      MfMonthlyCashAllocation,
      MfMonthlyCashAllocation,
    ];
    return {
      disclosureMonths: AMFI_DISCLOSURE_MONTHS,
      holdings4m: [],
      monthlyAllocations: allocs,
      derivedTopHoldings: [],
    };
  }

  // Slight realistic AUM growth across the 4 disclosure cycles (Aug -> Nov)
  const aumFactors = [0.955, 0.972, 0.986, 1.0];
  const holdings4m: MfHolding4MRecord[] = [];

  for (const item of bp.holdings) {
    const stock = stockByTicker.get(item.ticker);
    if (!stock) continue;

    // Derive approximate monthly prices for Aug, Sep, Oct, Nov from stock's 1M/3M moves
    const p3 = stock.cmp;
    const p2 = p3 / (1 + stock.change1mPct / 100);
    const p0 = p3 / (1 + stock.change3mPct / 100);
    const p1 = p0 + (p2 - p0) * 0.52;
    const prices = [p0, p1, p2, p3];

    const months = AMFI_DISCLOSURE_MONTHS.map((month, idx) => {
      const weightPct = Math.round(item.weights[idx] * 100) / 100;
      if (weightPct <= 0) {
        return { month, weightPct: 0, shares: 0 };
      }
      const valueInr = aumCr * aumFactors[idx] * 1e7 * (weightPct / 100);
      const rawShares = valueInr / Math.max(1, prices[idx]);
      // Round to clean institutional lots of 100 shares (min 100)
      const shares = Math.max(100, Math.round(rawShares / 100) * 100);
      return { month, weightPct, shares };
    }) as [
      MfMonthlyHoldingPoint,
      MfMonthlyHoldingPoint,
      MfMonthlyHoldingPoint,
      MfMonthlyHoldingPoint,
    ];

    const actionTag = classifyHoldingAction(months[2].shares, months[3].shares);
    holdings4m.push({
      ticker: stock.ticker,
      companyName: stock.name,
      sector: (stock.sector as SectorName) ?? 'IT',
      months,
      change1mShares: months[3].shares - months[2].shares,
      change3mShares: months[3].shares - months[0].shares,
      change1mSharesPct: computeShareChangePct(months[2].shares, months[3].shares),
      change3mSharesPct: computeShareChangePct(months[0].shares, months[3].shares),
      actionTag,
    });
  }

  // Compute monthly sector allocation weights scaled cleanly to Equity % = 100 - cashDebtPct
  const monthlyAllocations = AMFI_DISCLOSURE_MONTHS.map((month, idx) => {
    const cashDebtPct = Math.round(bp.cashDebt4m[idx] * 10) / 10;
    const equityPct = Math.round((100 - cashDebtPct) * 10) / 10;
    const rawSectorTotals: Partial<Record<SectorName, number>> = {};
    let trackedSum = 0;
    for (const h of holdings4m) {
      const wt = h.months[idx].weightPct;
      if (wt > 0) {
        rawSectorTotals[h.sector] = (rawSectorTotals[h.sector] ?? 0) + wt;
        trackedSum += wt;
      }
    }
    const sectorWeights: Partial<Record<SectorName, number>> = {};
    // Normalize tracked sector weights proportionally across the full equity book so sector charts sum cleanly
    const scale = trackedSum > 0 ? equityPct / trackedSum : 0;
    for (const [sec, val] of Object.entries(rawSectorTotals)) {
      sectorWeights[sec as SectorName] = Math.round((val as number) * scale * 10) / 10;
    }
    return {
      month,
      equityPct,
      cashDebtPct,
      sectorWeights,
    };
  }) as [
    MfMonthlyCashAllocation,
    MfMonthlyCashAllocation,
    MfMonthlyCashAllocation,
    MfMonthlyCashAllocation,
  ];

  // Keep topHoldings strictly synced with the top 5 active positions in Nov 26
  const derivedTopHoldings = holdings4m
    .filter((h) => h.months[3].weightPct > 0)
    .sort((a, b) => b.months[3].weightPct - a.months[3].weightPct)
    .slice(0, 5)
    .map((h) => ({
      ticker: h.ticker,
      weightPct: h.months[3].weightPct,
      momDeltaBps: Math.round((h.months[3].weightPct - h.months[2].weightPct) * 100),
    }));

  return {
    disclosureMonths: AMFI_DISCLOSURE_MONTHS,
    holdings4m,
    monthlyAllocations,
    derivedTopHoldings,
  };
}

type RawSeedMutualFund = Omit<
  MutualFundScheme,
  | 'starRating'
  | 'ratingStatus'
  | 'unratedReason'
  | 'categoryPercentile'
  | 'rupeeVestScore'
  | 'navHistory60m'
  | 'disclosureMonths'
  | 'holdings4m'
  | 'monthlyAllocations'
>;

function makeMutualFund(
  raw: RawSeedMutualFund,
  seed: number,
  stockByTicker: Map<string, StockRecord>
): MutualFundScheme {
  const { disclosureMonths, holdings4m, monthlyAllocations, derivedTopHoldings } =
    build4MHoldingsAndAllocations(raw.schemeCode, raw.aumCr, raw.assetClass, stockByTicker);

  return {
    ...raw,
    topHoldings: derivedTopHoldings.length > 0 ? derivedTopHoldings : raw.topHoldings,
    starRating: null,
    ratingStatus: 'RATED',
    categoryPercentile: null,
    rupeeVestScore: 50,
    navHistory60m: generateNavHistory60m(
      raw.latestNav,
      raw.return1yPct,
      raw.return3yPct,
      raw.return5yPct,
      raw.alpha,
      raw.stdDevPct,
      seed
    ),
    disclosureMonths,
    holdings4m,
    monthlyAllocations,
  };
}

type RawSeedStockInput = Omit<
  StockRecord,
  | 'docId'
  | 'macroSector'
  | 'industry'
  | 'basicIndustry'
  | 'change3mPct'
  | 'change6mPct'
  | 'trailingPe'
  | 'evEbitda'
  | 'earningsYieldPct'
  | 'opmPct'
  | 'revenueCagr3yPct'
  | 'revenueCagr5yPct'
  | 'patCagr3yPct'
  | 'epsRevisionTrendPct'
  | 'above50Dma'
  | 'above200Dma'
  | 'vgmBreakdown'
  | 'priceHistory'
  | 'priceHistory12m'
  | 'forensics'
>;

function makeStock(raw: RawSeedStockInput, seed: number): StockRecord {
  const meta = PHASE2_FUNDAMENTALS[raw.ticker];
  const trailingPe = meta?.trailingPe ?? Math.round(raw.fwdPe * 1.09 * 10) / 10;
  const earningsYieldPct = trailingPe > 0 ? Math.round((100 / trailingPe) * 100) / 100 : 0;
  const groupName = meta?.macroSector ?? raw.sector ?? null;

  return {
    ...raw,
    docId: toFirestoreDocId(raw.ticker),
    macroSector: groupName ?? 'Unclassified',
    group: groupName,
    industry: meta?.industry ?? raw.sector ?? '',
    basicIndustry: meta?.basicIndustry ?? raw.sector ?? '',
    forensics: buildForensicsFromProfile(null, raw.forensicFlags),
    change3mPct: meta?.change3mPct ?? Math.round(raw.change1mPct * 2.1 * 10) / 10,
    change6mPct: meta?.change6mPct ?? Math.round(raw.change1mPct * 3.4 * 10) / 10,
    trailingPe,
    evEbitda: meta?.evEbitda ?? Math.round(raw.fwdPe * 0.68 * 10) / 10,
    earningsYieldPct,
    opmPct: meta?.opmPct ?? 20.0,
    revenueCagr3yPct: meta?.revenueCagr3yPct ?? raw.revGrowthPct,
    revenueCagr5yPct: meta?.revenueCagr5yPct ?? raw.revGrowthPct,
    patCagr3yPct: meta?.patCagr3yPct ?? raw.epsGrowthPct,
    epsRevisionTrendPct: meta?.epsRevisionTrendPct ?? 0,
    above50Dma: raw.cmp >= raw.dma50,
    above200Dma: raw.cmp >= raw.dma200,
    vgmBreakdown: {
      valuePercentile: 50,
      growthPercentile: 50,
      momentumPercentile: 50,
      rawWeightedScore: raw.vgmScore,
      compositeScore: raw.vgmScore,
      vGrade: raw.vGrade,
      gGrade: raw.gGrade,
      mGrade: raw.mGrade,
      vgmGrade: raw.vgmGrade,
      sectorPeerCount: 4,
      valueMetrics: [],
      growthMetrics: [],
      momentumMetrics: [],
    },
    priceHistory: generatePriceSeries(raw.cmp, raw.change1mPct, seed),
    priceHistory12m: generatePriceSeries12m(
      raw.cmp,
      raw.change1mPct,
      meta?.change3mPct ?? raw.change1mPct * 2,
      meta?.change6mPct ?? raw.change1mPct * 3.2,
      meta?.change12mPct ?? raw.change1mPct * 4.5,
      seed
    ),
  };
}

export function buildSeedDataset(syncedAtIso = '2026-11-25T15:45:00+05:30'): MarketDataset {
  const commoditiesExtended: TapeInstrument[] = buildInstitutionalCommoditiesDataset();
  const commById = new Map(commoditiesExtended.map((c) => [c.id, c]));
  const usdInrLive = commById.get('usd_inr')!;
  const brentLive = commById.get('brent_crude')!;
  const goldLive = commById.get('mcx_gold')!;

  const tape: TapeInstrument[] = [
    {
      id: 'nifty_50',
      symbol: 'NIFTY 50',
      label: 'NIFTY 50',
      lastValue: 24862.4,
      change1dPct: 0.64,
      change1mPct: 2.4,
      unit: 'PTS',
      format: 'index',
      sparkline: [24280, 24355, 24410, 24360, 24495, 24580, 24640, 24610, 24705, 24862.4],
      impactSectors: ['BFSI', 'IT', 'Auto'],
      beneficiaries: ['HDFCBANK', 'ICICIBANK', 'TCS'],
      headwinds: ['INDVIX'],
    },
    {
      id: 'nifty_500',
      symbol: 'NIFTY 500',
      label: 'NIFTY 500',
      lastValue: 22914.75,
      change1dPct: 0.78,
      change1mPct: 3.1,
      unit: 'PTS',
      format: 'index',
      sparkline: [22210, 22310, 22390, 22320, 22480, 22570, 22610, 22690, 22737, 22914.75],
      impactSectors: ['Metals', 'Auto', 'Pharma'],
      beneficiaries: ['PERSISTENT', 'HINDALCO', 'M&M'],
      headwinds: ['WIPRO'],
    },
    {
      id: 'bank_nifty',
      symbol: 'BANK NIFTY',
      label: 'BANK NIFTY',
      lastValue: 53418.2,
      change1dPct: 0.92,
      change1mPct: 3.65,
      unit: 'PTS',
      format: 'index',
      sparkline: [51640, 51890, 52120, 52010, 52340, 52510, 52790, 52880, 52931, 53418.2],
      impactSectors: ['BFSI'],
      beneficiaries: ['ICICIBANK', 'HDFCBANK', 'SBIN'],
      headwinds: ['BAJFINANCE'],
    },
    {
      id: 'india_vix',
      symbol: 'INDIA VIX',
      label: 'INDIA VIX',
      lastValue: 13.42,
      change1dPct: -4.18,
      change1mPct: -11.4,
      unit: 'VOL',
      format: 'vol',
      sparkline: [15.4, 15.1, 14.8, 15.2, 14.6, 14.3, 14.1, 14.25, 14.01, 13.42],
      impactSectors: ['BFSI', 'IT', 'Auto'],
      beneficiaries: ['BAJFINANCE', 'M&M'],
      headwinds: [],
    },
    {
      ...usdInrLive,
      label: 'USD/INR',
    },
    {
      ...brentLive,
      label: 'BRENT CRUDE',
    },
    {
      ...goldLive,
      label: 'MCX GOLD',
    },
  ];

  // 24 Nifty 500 stocks across 6 sectors matching prompt specification
  const rawStocks: StockRecord[] = [
    // IT (6): TCS, INFY, HCLTECH, TECHM, WIPRO, PERSISTENT
    makeStock({
      ticker: 'TCS',
      name: 'Tata Consultancy Services',
      sector: 'IT',
      cmp: 4286.5,
      change1dPct: 1.42,
      change1mPct: 4.8,
      high52w: 4592.0,
      low52w: 3591.0,
      marketCapCr: 1550820,
      fwdPe: 28.4,
      pbRatio: 16.2,
      roePct: 51.4,
      rocePct: 64.2,
      epsGrowthPct: 11.8,
      revGrowthPct: 8.6,
      deliveryPct: 68.4,
      dma50: 4148.0,
      dma200: 4032.0,
      vGrade: 'B',
      gGrade: 'B',
      mGrade: 'A',
      vgmGrade: 'A',
      vgmScore: 86,
      promoterHoldingPct: 71.8,
      promoterPledgePct: 0,
      fiiHoldingPct: 12.6,
      diiHoldingPct: 10.9,
      mfHoldingPct: 4.4,
      beta: 0.78,
      dividendYieldPct: 1.72,
      forensicFlags: [],
      thesisSummary: 'BFSI vertical recovery in North America and GenAI cloud migration deal pipeline lifting FY27 EBIT margin trajectory toward 26%.',
    }, 1),
    makeStock({
      ticker: 'INFY',
      name: 'Infosys Ltd',
      sector: 'IT',
      cmp: 1924.8,
      change1dPct: 1.18,
      change1mPct: 3.9,
      high52w: 1991.0,
      low52w: 1358.0,
      marketCapCr: 799410,
      fwdPe: 26.8,
      pbRatio: 8.9,
      roePct: 32.1,
      rocePct: 41.5,
      epsGrowthPct: 10.4,
      revGrowthPct: 7.9,
      deliveryPct: 64.2,
      dma50: 1872.0,
      dma200: 1744.0,
      vGrade: 'B',
      gGrade: 'B',
      mGrade: 'A',
      vgmGrade: 'B',
      vgmScore: 81,
      promoterHoldingPct: 14.6,
      promoterPledgePct: 0,
      fiiHoldingPct: 33.4,
      diiHoldingPct: 37.8,
      mfHoldingPct: 20.1,
      beta: 0.86,
      dividendYieldPct: 2.15,
      forensicFlags: [],
      thesisSummary: 'Raised FY26 constant-currency revenue guidance on European manufacturing & financial services discretionary rebound.',
    }, 2),
    makeStock({
      ticker: 'HCLTECH',
      name: 'HCL Technologies Ltd',
      sector: 'IT',
      cmp: 1868.4,
      change1dPct: 1.86,
      change1mPct: 6.2,
      high52w: 1912.0,
      low52w: 1235.0,
      marketCapCr: 506980,
      fwdPe: 27.1,
      pbRatio: 7.4,
      roePct: 24.8,
      rocePct: 31.2,
      epsGrowthPct: 13.6,
      revGrowthPct: 9.4,
      deliveryPct: 71.5,
      dma50: 1794.0,
      dma200: 1658.0,
      vGrade: 'B',
      gGrade: 'A',
      mGrade: 'A',
      vgmGrade: 'A',
      vgmScore: 88,
      promoterHoldingPct: 60.8,
      promoterPledgePct: 0,
      fiiHoldingPct: 18.9,
      diiHoldingPct: 15.4,
      mfHoldingPct: 8.9,
      beta: 0.82,
      dividendYieldPct: 2.84,
      forensicFlags: [],
      thesisSummary: 'Industry-leading ER&D and software product annuity mix driving superior cash conversion (>120% FCF/NI) and dividend visibility.',
    }, 3),
    makeStock({
      ticker: 'TECHM',
      name: 'Tech Mahindra Ltd',
      sector: 'IT',
      cmp: 1712.2,
      change1dPct: 0.54,
      change1mPct: 2.1,
      high52w: 1775.0,
      low52w: 1164.0,
      marketCapCr: 167450,
      fwdPe: 31.6,
      pbRatio: 6.1,
      roePct: 16.4,
      rocePct: 21.0,
      epsGrowthPct: 24.2,
      revGrowthPct: 5.2,
      deliveryPct: 56.8,
      dma50: 1680.0,
      dma200: 1510.0,
      vGrade: 'C',
      gGrade: 'B',
      mGrade: 'B',
      vgmGrade: 'B',
      vgmScore: 71,
      promoterHoldingPct: 35.0,
      promoterPledgePct: 0,
      fiiHoldingPct: 24.2,
      diiHoldingPct: 29.8,
      mfHoldingPct: 15.2,
      beta: 0.94,
      dividendYieldPct: 2.34,
      forensicFlags: [],
      thesisSummary: 'Project Fortius margin turnaround progressing on pyramid optimization, though telecom vertical spend remains sluggish.',
    }, 4),
    makeStock({
      ticker: 'WIPRO',
      name: 'Wipro Ltd',
      sector: 'IT',
      cmp: 542.6,
      change1dPct: -1.64,
      change1mPct: -3.2,
      high52w: 584.0,
      low52w: 412.0,
      marketCapCr: 283820,
      fwdPe: 22.9,
      pbRatio: 3.7,
      roePct: 15.1,
      rocePct: 18.4,
      epsGrowthPct: 4.8,
      revGrowthPct: 1.9,
      deliveryPct: 44.1,
      dma50: 556.0,
      dma200: 549.0,
      vGrade: 'B',
      gGrade: 'D',
      mGrade: 'D',
      vgmGrade: 'D',
      vgmScore: 46,
      promoterHoldingPct: 72.8,
      promoterPledgePct: 0,
      fiiHoldingPct: 7.4,
      diiHoldingPct: 8.6,
      mfHoldingPct: 3.8,
      beta: 0.91,
      dividendYieldPct: 0.35,
      forensicFlags: ['200-DMA Breach'],
      thesisSummary: 'Lost 200-DMA support after soft Capco consulting billings and lagging large-deal TCV conversion versus Tier-1 peers.',
    }, 5),
    makeStock({
      ticker: 'PERSISTENT',
      name: 'Persistent Systems Ltd',
      sector: 'IT',
      cmp: 5840.0,
      change1dPct: 2.74,
      change1mPct: 8.9,
      high52w: 5985.0,
      low52w: 3232.0,
      marketCapCr: 91040,
      fwdPe: 52.4,
      pbRatio: 16.8,
      roePct: 26.2,
      rocePct: 32.8,
      epsGrowthPct: 27.5,
      revGrowthPct: 21.4,
      deliveryPct: 62.9,
      dma50: 5490.0,
      dma200: 4720.0,
      vGrade: 'D',
      gGrade: 'A',
      mGrade: 'A',
      vgmGrade: 'A',
      vgmScore: 84,
      promoterHoldingPct: 30.7,
      promoterPledgePct: 0,
      fiiHoldingPct: 24.8,
      diiHoldingPct: 27.9,
      mfHoldingPct: 22.4,
      beta: 1.08,
      dividendYieldPct: 0.48,
      forensicFlags: [],
      thesisSummary: 'Fastest-growing Indian mid-cap digital engineering leader delivering 18 consecutive quarters of sequential USD revenue expansion.',
    }, 6),

    // Metals (4): HINDZINC, HINDALCO, NATIONALUM, VEDL
    makeStock({
      ticker: 'HINDALCO',
      name: 'Hindalco Industries Ltd',
      sector: 'Metals',
      cmp: 718.4,
      change1dPct: 2.95,
      change1mPct: 9.4,
      high52w: 772.0,
      low52w: 496.0,
      marketCapCr: 161420,
      fwdPe: 11.8,
      pbRatio: 1.48,
      roePct: 14.9,
      rocePct: 16.2,
      epsGrowthPct: 22.4,
      revGrowthPct: 12.1,
      deliveryPct: 66.8,
      dma50: 678.0,
      dma200: 632.0,
      vGrade: 'A',
      gGrade: 'A',
      mGrade: 'A',
      vgmGrade: 'A',
      vgmScore: 93,
      promoterHoldingPct: 34.6,
      promoterPledgePct: 0,
      fiiHoldingPct: 27.9,
      diiHoldingPct: 25.4,
      mfHoldingPct: 14.8,
      beta: 1.24,
      dividendYieldPct: 0.56,
      forensicFlags: [],
      thesisSummary: 'Upstream India aluminium EBITDA surging on LME breakout & captive coal integration; Novelis Bay Minette capex de-risking.',
    }, 7),
    makeStock({
      ticker: 'NATIONALUM',
      name: 'National Aluminium Co',
      sector: 'Metals',
      cmp: 248.6,
      change1dPct: 3.42,
      change1mPct: 11.8,
      high52w: 262.0,
      low52w: 118.0,
      marketCapCr: 45650,
      fwdPe: 12.6,
      pbRatio: 2.95,
      roePct: 21.8,
      rocePct: 27.4,
      epsGrowthPct: 38.2,
      revGrowthPct: 19.6,
      deliveryPct: 58.4,
      dma50: 224.0,
      dma200: 192.0,
      vGrade: 'A',
      gGrade: 'A',
      mGrade: 'A',
      vgmGrade: 'A',
      vgmScore: 91,
      promoterHoldingPct: 51.3,
      promoterPledgePct: 0,
      fiiHoldingPct: 12.1,
      diiHoldingPct: 16.8,
      mfHoldingPct: 11.4,
      beta: 1.38,
      dividendYieldPct: 2.42,
      forensicFlags: [],
      thesisSummary: 'Pure-play alumina spot price beneficiary with debt-free balance sheet and 5th stream refinery expansion commissioning.',
    }, 8),
    makeStock({
      ticker: 'HINDZINC',
      name: 'Hindustan Zinc Ltd',
      sector: 'Metals',
      cmp: 534.2,
      change1dPct: 1.92,
      change1mPct: 6.4,
      high52w: 807.0,
      low52w: 285.0,
      marketCapCr: 225710,
      fwdPe: 21.4,
      pbRatio: 14.8,
      roePct: 58.6,
      rocePct: 48.2,
      epsGrowthPct: 18.4,
      revGrowthPct: 14.2,
      deliveryPct: 52.3,
      dma50: 512.0,
      dma200: 486.0,
      vGrade: 'C',
      gGrade: 'B',
      mGrade: 'A',
      vgmGrade: 'B',
      vgmScore: 78,
      promoterHoldingPct: 63.4,
      promoterPledgePct: 38.2,
      fiiHoldingPct: 1.8,
      diiHoldingPct: 4.1,
      mfHoldingPct: 1.4,
      beta: 1.18,
      dividendYieldPct: 5.4,
      forensicFlags: ['Promoter Pledge >20%'],
      thesisSummary: 'First-quartile zinc & silver cost curve generates massive FCF, offset by parent-level pledge overhang and OFS supply.',
    }, 9),
    makeStock({
      ticker: 'VEDL',
      name: 'Vedanta Ltd',
      sector: 'Metals',
      cmp: 476.8,
      change1dPct: 1.12,
      change1mPct: 4.9,
      high52w: 526.0,
      low52w: 249.0,
      marketCapCr: 186430,
      fwdPe: 11.4,
      pbRatio: 5.2,
      roePct: 31.4,
      rocePct: 22.8,
      epsGrowthPct: 26.8,
      revGrowthPct: 11.5,
      deliveryPct: 49.6,
      dma50: 462.0,
      dma200: 418.0,
      vGrade: 'A',
      gGrade: 'B',
      mGrade: 'B',
      vgmGrade: 'B',
      vgmScore: 76,
      promoterHoldingPct: 56.4,
      promoterPledgePct: 99.9,
      fiiHoldingPct: 11.4,
      diiHoldingPct: 14.2,
      mfHoldingPct: 5.8,
      beta: 1.41,
      dividendYieldPct: 7.2,
      forensicFlags: ['Promoter Pledge >20%', 'Parent Refinancing Watch'],
      thesisSummary: 'Demerger value-unlock across aluminium, power, and zinc-silver assets; high promoter encumbrance warrants tight risk sizing.',
    }, 10),

    // BFSI (4): HDFCBANK, ICICIBANK, BAJFINANCE, SBIN
    makeStock({
      ticker: 'ICICIBANK',
      name: 'ICICI Bank Ltd',
      sector: 'BFSI',
      cmp: 1326.5,
      change1dPct: 1.38,
      change1mPct: 5.6,
      high52w: 1362.0,
      low52w: 985.0,
      marketCapCr: 935840,
      fwdPe: 18.2,
      pbRatio: 3.1,
      roePct: 18.4,
      rocePct: 14.8,
      epsGrowthPct: 15.2,
      revGrowthPct: 14.6,
      deliveryPct: 74.2,
      dma50: 1278.0,
      dma200: 1192.0,
      vGrade: 'B',
      gGrade: 'A',
      mGrade: 'A',
      vgmGrade: 'A',
      vgmScore: 92,
      promoterHoldingPct: 0,
      promoterPledgePct: 0,
      fiiHoldingPct: 45.6,
      diiHoldingPct: 44.8,
      mfHoldingPct: 30.2,
      beta: 1.04,
      dividendYieldPct: 0.78,
      forensicFlags: [],
      thesisSummary: 'Best-in-class 2.3% RoA, pristine GNPA (2.0%), and industry-leading CASA mobilization sustaining premium institutional ownership.',
    }, 11),
    makeStock({
      ticker: 'HDFCBANK',
      name: 'HDFC Bank Ltd',
      sector: 'BFSI',
      cmp: 1784.2,
      change1dPct: 0.96,
      change1mPct: 4.4,
      high52w: 1812.0,
      low52w: 1363.0,
      marketCapCr: 1361250,
      fwdPe: 17.6,
      pbRatio: 2.65,
      roePct: 16.2,
      rocePct: 13.4,
      epsGrowthPct: 12.4,
      revGrowthPct: 11.8,
      deliveryPct: 76.8,
      dma50: 1712.0,
      dma200: 1618.0,
      vGrade: 'A',
      gGrade: 'B',
      mGrade: 'A',
      vgmGrade: 'A',
      vgmScore: 89,
      promoterHoldingPct: 0,
      promoterPledgePct: 0,
      fiiHoldingPct: 48.2,
      diiHoldingPct: 35.4,
      mfHoldingPct: 24.6,
      beta: 0.96,
      dividendYieldPct: 1.12,
      forensicFlags: [],
      thesisSummary: 'LDR normalization ahead of schedule with deposit accretion outpacing loan growth and MSCI weight inflows supporting technicals.',
    }, 12),
    makeStock({
      ticker: 'SBIN',
      name: 'State Bank of India',
      sector: 'BFSI',
      cmp: 862.4,
      change1dPct: 1.24,
      change1mPct: 4.1,
      high52w: 912.0,
      low52w: 600.0,
      marketCapCr: 769640,
      fwdPe: 10.6,
      pbRatio: 1.72,
      roePct: 17.9,
      rocePct: 12.9,
      epsGrowthPct: 14.8,
      revGrowthPct: 12.2,
      deliveryPct: 61.5,
      dma50: 834.0,
      dma200: 798.0,
      vGrade: 'A',
      gGrade: 'B',
      mGrade: 'A',
      vgmGrade: 'A',
      vgmScore: 87,
      promoterHoldingPct: 57.5,
      promoterPledgePct: 0,
      fiiHoldingPct: 11.2,
      diiHoldingPct: 24.4,
      mfHoldingPct: 13.5,
      beta: 1.16,
      dividendYieldPct: 1.62,
      forensicFlags: [],
      thesisSummary: 'Decade-low credit cost (~38 bps) and 15% corporate + SME loan growth driving sustainable >1.1% RoA at <1.8x P/B.',
    }, 13),
    makeStock({
      ticker: 'BAJFINANCE',
      name: 'Bajaj Finance Ltd',
      sector: 'BFSI',
      cmp: 6812.0,
      change1dPct: -0.92,
      change1mPct: -2.4,
      high52w: 7830.0,
      low52w: 6188.0,
      marketCapCr: 421940,
      fwdPe: 23.4,
      pbRatio: 4.8,
      roePct: 21.2,
      rocePct: 14.6,
      epsGrowthPct: 18.9,
      revGrowthPct: 24.5,
      deliveryPct: 58.2,
      dma50: 6995.0,
      dma200: 7024.0,
      vGrade: 'B',
      gGrade: 'B',
      mGrade: 'D',
      vgmGrade: 'C',
      vgmScore: 63,
      promoterHoldingPct: 54.7,
      promoterPledgePct: 0,
      fiiHoldingPct: 20.6,
      diiHoldingPct: 14.9,
      mfHoldingPct: 9.8,
      beta: 1.12,
      dividendYieldPct: 0.54,
      forensicFlags: ['200-DMA Breach', 'Unsecured Credit Cost Tick-up'],
      thesisSummary: 'Strong 28% AUM growth tempered by elevated rural B2C/unsecured credit cost; watching Q3 bounce rates closely.',
    }, 14),

    // Auto (4): M&M, TATAMOTORS, MARUTI, BAJAJ-AUTO
    makeStock({
      ticker: 'M&M',
      name: 'Mahindra & Mahindra Ltd',
      sector: 'Auto',
      cmp: 3048.6,
      change1dPct: 2.14,
      change1mPct: 7.2,
      high52w: 3222.0,
      low52w: 1575.0,
      marketCapCr: 379120,
      fwdPe: 26.2,
      pbRatio: 6.4,
      roePct: 22.4,
      rocePct: 21.8,
      epsGrowthPct: 21.6,
      revGrowthPct: 16.8,
      deliveryPct: 69.2,
      dma50: 2918.0,
      dma200: 2645.0,
      vGrade: 'B',
      gGrade: 'A',
      mGrade: 'A',
      vgmGrade: 'A',
      vgmScore: 90,
      promoterHoldingPct: 18.6,
      promoterPledgePct: 0,
      fiiHoldingPct: 41.8,
      diiHoldingPct: 26.9,
      mfHoldingPct: 15.8,
      beta: 1.09,
      dividendYieldPct: 0.72,
      forensicFlags: [],
      thesisSummary: 'SUV revenue market share at record 22.8% with XUV 3XO & Thar Roxx backlog; above-normal monsoon reviving high-margin tractor cycle.',
    }, 15),
    makeStock({
      ticker: 'MARUTI',
      name: 'Maruti Suzuki India Ltd',
      sector: 'Auto',
      cmp: 11842.0,
      change1dPct: 0.68,
      change1mPct: 1.8,
      high52w: 13680.0,
      low52w: 9832.0,
      marketCapCr: 372310,
      fwdPe: 24.1,
      pbRatio: 4.3,
      roePct: 16.8,
      rocePct: 21.4,
      epsGrowthPct: 11.4,
      revGrowthPct: 9.2,
      deliveryPct: 67.4,
      dma50: 11960.0,
      dma200: 12040.0,
      vGrade: 'B',
      gGrade: 'C',
      mGrade: 'C',
      vgmGrade: 'C',
      vgmScore: 61,
      promoterHoldingPct: 58.2,
      promoterPledgePct: 0,
      fiiHoldingPct: 18.4,
      diiHoldingPct: 19.6,
      mfHoldingPct: 12.1,
      beta: 0.89,
      dividendYieldPct: 1.08,
      forensicFlags: ['200-DMA Breach'],
      thesisSummary: 'CNG & Hybrid mix expansion protecting ASP, while higher festive retail discounts weigh near-term EBITDA margin.',
    }, 16),
    makeStock({
      ticker: 'TATAMOTORS',
      name: 'Tata Motors Ltd',
      sector: 'Auto',
      cmp: 814.5,
      change1dPct: -2.18,
      change1mPct: -7.4,
      high52w: 1179.0,
      low52w: 772.0,
      marketCapCr: 299740,
      fwdPe: 11.2,
      pbRatio: 3.2,
      roePct: 28.4,
      rocePct: 19.8,
      epsGrowthPct: -4.2,
      revGrowthPct: 3.1,
      deliveryPct: 48.2,
      dma50: 904.0,
      dma200: 968.0,
      vGrade: 'A',
      gGrade: 'D',
      mGrade: 'F',
      vgmGrade: 'D',
      vgmScore: 44,
      promoterHoldingPct: 42.6,
      promoterPledgePct: 0,
      fiiHoldingPct: 18.2,
      diiHoldingPct: 16.4,
      mfHoldingPct: 9.2,
      beta: 1.32,
      dividendYieldPct: 0.74,
      forensicFlags: ['200-DMA Breach', 'JLR China Wholesale Miss'],
      thesisSummary: 'Net-debt-free domestic PV/CV business overshadowed by JLR China demand softness and EU aluminium supply disruption.',
    }, 17),
    makeStock({
      ticker: 'BAJAJ-AUTO',
      name: 'Bajaj Auto Ltd',
      sector: 'Auto',
      cmp: 9418.0,
      change1dPct: -0.46,
      change1mPct: -4.1,
      high52w: 12774.0,
      low52w: 6120.0,
      marketCapCr: 263010,
      fwdPe: 29.4,
      pbRatio: 9.8,
      roePct: 29.6,
      rocePct: 36.2,
      epsGrowthPct: 16.4,
      revGrowthPct: 15.1,
      deliveryPct: 60.8,
      dma50: 9980.0,
      dma200: 9520.0,
      vGrade: 'C',
      gGrade: 'B',
      mGrade: 'D',
      vgmGrade: 'C',
      vgmScore: 59,
      promoterHoldingPct: 55.1,
      promoterPledgePct: 0,
      fiiHoldingPct: 14.2,
      diiHoldingPct: 9.4,
      mfHoldingPct: 5.6,
      beta: 0.93,
      dividendYieldPct: 0.86,
      forensicFlags: [],
      thesisSummary: 'Chetak EV scaling to #2 domestic e-2W market share and Freedom 125 CNG ramp-up offsetting soft festive 125cc commentary.',
    }, 18),

    // Pharma (3): SUNPHARMA, CIPLA, DRREDDY
    makeStock({
      ticker: 'SUNPHARMA',
      name: 'Sun Pharmaceutical Inds',
      sector: 'Pharma',
      cmp: 1852.4,
      change1dPct: 1.14,
      change1mPct: 3.4,
      high52w: 1960.0,
      low52w: 1208.0,
      marketCapCr: 444460,
      fwdPe: 36.8,
      pbRatio: 6.8,
      roePct: 16.9,
      rocePct: 19.6,
      epsGrowthPct: 17.8,
      revGrowthPct: 11.4,
      deliveryPct: 72.1,
      dma50: 1814.0,
      dma200: 1692.0,
      vGrade: 'C',
      gGrade: 'A',
      mGrade: 'A',
      vgmGrade: 'B',
      vgmScore: 80,
      promoterHoldingPct: 54.5,
      promoterPledgePct: 0,
      fiiHoldingPct: 18.1,
      diiHoldingPct: 18.6,
      mfHoldingPct: 11.9,
      beta: 0.64,
      dividendYieldPct: 0.74,
      forensicFlags: [],
      thesisSummary: 'Global Specialty franchise (Ilumya, Winlevi, Cequa) crossing $1.2B run-rate with superior 28% EBITDA margin resilience.',
    }, 19),
    makeStock({
      ticker: 'CIPLA',
      name: 'Cipla Ltd',
      sector: 'Pharma',
      cmp: 1528.6,
      change1dPct: 0.42,
      change1mPct: 1.2,
      high52w: 1702.0,
      low52w: 1202.0,
      marketCapCr: 123460,
      fwdPe: 25.2,
      pbRatio: 4.4,
      roePct: 16.4,
      rocePct: 21.8,
      epsGrowthPct: 12.2,
      revGrowthPct: 8.8,
      deliveryPct: 65.4,
      dma50: 1544.0,
      dma200: 1488.0,
      vGrade: 'B',
      gGrade: 'B',
      mGrade: 'C',
      vgmGrade: 'B',
      vgmScore: 73,
      promoterHoldingPct: 31.7,
      promoterPledgePct: 0,
      fiiHoldingPct: 28.4,
      diiHoldingPct: 24.8,
      mfHoldingPct: 16.8,
      beta: 0.58,
      dividendYieldPct: 0.85,
      forensicFlags: [],
      thesisSummary: 'US respiratory & peptide franchise steady alongside One-India chronic outperformance; Goa USFDA clearance unlocks gAbraxane.',
    }, 20),
    makeStock({
      ticker: 'DRREDDY',
      name: 'Dr. Reddys Laboratories',
      sector: 'Pharma',
      cmp: 1264.8,
      change1dPct: -0.78,
      change1mPct: -1.9,
      high52w: 1421.0,
      low52w: 1094.0,
      marketCapCr: 105520,
      fwdPe: 18.9,
      pbRatio: 3.5,
      roePct: 19.8,
      rocePct: 24.2,
      epsGrowthPct: 7.4,
      revGrowthPct: 10.6,
      deliveryPct: 63.2,
      dma50: 1304.0,
      dma200: 1278.0,
      vGrade: 'A',
      gGrade: 'C',
      mGrade: 'D',
      vgmGrade: 'C',
      vgmScore: 64,
      promoterHoldingPct: 26.6,
      promoterPledgePct: 0,
      fiiHoldingPct: 29.1,
      diiHoldingPct: 23.4,
      mfHoldingPct: 12.6,
      beta: 0.62,
      dividendYieldPct: 0.64,
      forensicFlags: ['gRevlimid Cliff Risk FY26'],
      thesisSummary: 'Attractive 19x P/E with Nicotinell NRT acquisition accretive, but street discounting gRevlimid exclusivity cliff post-Jan 2026.',
    }, 21),

    // FMCG (3): ITC, HINDUNILVR, NESTLEIND
    makeStock({
      ticker: 'ITC',
      name: 'ITC Ltd',
      sector: 'FMCG',
      cmp: 478.4,
      change1dPct: 0.52,
      change1mPct: -0.8,
      high52w: 528.0,
      low52w: 399.0,
      marketCapCr: 598420,
      fwdPe: 26.4,
      pbRatio: 8.1,
      roePct: 28.4,
      rocePct: 37.2,
      epsGrowthPct: 8.6,
      revGrowthPct: 7.8,
      deliveryPct: 73.6,
      dma50: 486.0,
      dma200: 462.0,
      vGrade: 'B',
      gGrade: 'C',
      mGrade: 'C',
      vgmGrade: 'B',
      vgmScore: 72,
      promoterHoldingPct: 0,
      promoterPledgePct: 0,
      fiiHoldingPct: 40.4,
      diiHoldingPct: 44.2,
      mfHoldingPct: 12.4,
      beta: 0.56,
      dividendYieldPct: 2.94,
      forensicFlags: [],
      thesisSummary: 'ITC Hotels demerger unlocking ROCE expansion; stable cigarette tax regime and leaf-tobacco export gains cushion FMCG inflation.',
    }, 22),
    makeStock({
      ticker: 'HINDUNILVR',
      name: 'Hindustan Unilever Ltd',
      sector: 'FMCG',
      cmp: 2448.0,
      change1dPct: -1.12,
      change1mPct: -4.6,
      high52w: 3035.0,
      low52w: 2172.0,
      marketCapCr: 575180,
      fwdPe: 51.8,
      pbRatio: 11.4,
      roePct: 20.6,
      rocePct: 27.8,
      epsGrowthPct: 5.2,
      revGrowthPct: 4.1,
      deliveryPct: 68.9,
      dma50: 2610.0,
      dma200: 2540.0,
      vGrade: 'F',
      gGrade: 'D',
      mGrade: 'F',
      vgmGrade: 'D',
      vgmScore: 41,
      promoterHoldingPct: 61.9,
      promoterPledgePct: 0,
      fiiHoldingPct: 12.2,
      diiHoldingPct: 14.1,
      mfHoldingPct: 5.2,
      beta: 0.49,
      dividendYieldPct: 1.72,
      forensicFlags: ['200-DMA Breach', 'Urban Volume Deceleration'],
      thesisSummary: 'Urban consumption slowdown and palm-oil/tea input inflation pressuring near-term gross margins despite rural green shoots.',
    }, 23),
    makeStock({
      ticker: 'NESTLEIND',
      name: 'Nestle India Ltd',
      sector: 'FMCG',
      cmp: 2292.5,
      change1dPct: -0.84,
      change1mPct: -3.5,
      high52w: 2778.0,
      low52w: 2210.0,
      marketCapCr: 221040,
      fwdPe: 64.2,
      pbRatio: 58.4,
      roePct: 92.4,
      rocePct: 112.0,
      epsGrowthPct: 6.4,
      revGrowthPct: 5.8,
      deliveryPct: 66.1,
      dma50: 2418.0,
      dma200: 2486.0,
      vGrade: 'F',
      gGrade: 'D',
      mGrade: 'D',
      vgmGrade: 'D',
      vgmScore: 45,
      promoterHoldingPct: 62.8,
      promoterPledgePct: 0,
      fiiHoldingPct: 11.4,
      diiHoldingPct: 9.8,
      mfHoldingPct: 4.6,
      beta: 0.44,
      dividendYieldPct: 1.38,
      forensicFlags: ['200-DMA Breach'],
      thesisSummary: 'Category dominance in infant nutrition & Maggi intact, but coffee/cocoa inflation and 64x valuation cap near-term upside.',
    }, 24),
  ];

  // Apply deterministic Zacks-inspired sector-relative VGM matrix engine across all 24 Nifty 500 stocks,
  // attach Forward Intelligence (5Y FCF, Reverse DCF, guidance, catalysts, consensus),
  // and attach Institutional Forensics, BFSI Polymorphic Valuation, 5Y Bands & 4Q Shareholding.
  const stocks: StockRecord[] = attachForensicProfiles(
    computeVgmRankings(rawStocks).map((stock) => ({
      ...stock,
      forwardIntelligence: buildStockForwardIntelligence(stock),
    }))
  ).map((stock) => {
    const forensics = buildForensicsFromProfile(stock.forensicProfile, stock.forensicFlags);
    return {
      ...stock,
      group: stock.group ?? stock.macroSector ?? null,
      forensics,
      piotroskiFScore: forensics.piotroskiScore,
      beneishMScore: forensics.beneishMScore,
      beneishRiskFlag: forensics.beneishFlag,
    };
  });

  // 10 sessions of FII/DII Cash Flows (INR Cr)
  const fiiDiiFlows: FiiDiiSession[] = [
    { date: '2026-11-12', label: '12 Nov', fiiNetCr: -2418, diiNetCr: 2890, totalNetCr: 472, niftyClose: 24280 },
    { date: '2026-11-13', label: '13 Nov', fiiNetCr: -1865, diiNetCr: 2340, totalNetCr: 475, niftyClose: 24355 },
    { date: '2026-11-14', label: '14 Nov', fiiNetCr: -940, diiNetCr: 1680, totalNetCr: 740, niftyClose: 24410 },
    { date: '2026-11-17', label: '17 Nov', fiiNetCr: -1520, diiNetCr: 1210, totalNetCr: -310, niftyClose: 24360 },
    { date: '2026-11-18', label: '18 Nov', fiiNetCr: 685, diiNetCr: 1490, totalNetCr: 2175, niftyClose: 24495 },
    { date: '2026-11-19', label: '19 Nov', fiiNetCr: 1140, diiNetCr: 1320, totalNetCr: 2460, niftyClose: 24580 },
    { date: '2026-11-20', label: '20 Nov', fiiNetCr: 842, diiNetCr: 915, totalNetCr: 1757, niftyClose: 24640 },
    { date: '2026-11-21', label: '21 Nov', fiiNetCr: -620, diiNetCr: 1185, totalNetCr: 565, niftyClose: 24610 },
    { date: '2026-11-24', label: '24 Nov', fiiNetCr: 1648, diiNetCr: 1840, totalNetCr: 3488, niftyClose: 24705 },
    { date: '2026-11-25', label: '25 Nov', fiiNetCr: 2184, diiNetCr: 1462, totalNetCr: 3646, niftyClose: 24862 },
  ];

  const deals: InstitutionalDeal[] = [
    {
      id: 'deal_01',
      date: '25 Nov 2026',
      ticker: 'ICICIBANK',
      companyName: 'ICICI Bank Ltd',
      dealType: 'BLOCK',
      side: 'BUY',
      entity: 'GIC Singapore Sovereign Fund',
      dealSizeCr: 1428,
      avgPrice: 1318.4,
      pctEquity: 0.15,
    },
    {
      id: 'deal_02',
      date: '25 Nov 2026',
      ticker: 'HINDALCO',
      companyName: 'Hindalco Industries',
      dealType: 'BULK',
      side: 'BUY',
      entity: 'SBI Mutual Fund (Active Equity)',
      dealSizeCr: 612,
      avgPrice: 711.2,
      pctEquity: 0.38,
    },
    {
      id: 'deal_03',
      date: '24 Nov 2026',
      ticker: 'PERSISTENT',
      companyName: 'Persistent Systems',
      dealType: 'BLOCK',
      side: 'BUY',
      entity: 'Kotak Institutional Equities Desk',
      dealSizeCr: 486,
      avgPrice: 5720.0,
      pctEquity: 0.54,
    },
    {
      id: 'deal_04',
      date: '24 Nov 2026',
      ticker: 'TATAMOTORS',
      companyName: 'Tata Motors Ltd',
      dealType: 'BLOCK',
      side: 'SELL',
      entity: 'Capital Group Emerging Markets',
      dealSizeCr: 894,
      avgPrice: 826.5,
      pctEquity: 0.3,
    },
    {
      id: 'deal_05',
      date: '21 Nov 2026',
      ticker: 'HINDZINC',
      companyName: 'Hindustan Zinc Ltd',
      dealType: 'INSIDER',
      side: 'SELL',
      entity: 'Vedanta Resources Promoter Group',
      dealSizeCr: 1120,
      avgPrice: 528.0,
      pctEquity: 0.49,
    },
    {
      id: 'deal_06',
      date: '21 Nov 2026',
      ticker: 'M&M',
      companyName: 'Mahindra & Mahindra',
      dealType: 'BULK',
      side: 'BUY',
      entity: 'Norges Bank Investment Mgmt',
      dealSizeCr: 745,
      avgPrice: 2992.0,
      pctEquity: 0.2,
    },
  ];

  const baseAlerts: DeskAlert[] = [
    {
      id: 'alert_01',
      ticker: 'VEDL',
      companyName: 'Vedanta Ltd',
      sector: 'Metals',
      severity: 'CRITICAL',
      category: 'FORENSIC',
      trigger: 'Promoter Pledge >20% (99.9%)',
      detail: 'Nearly full promoter stake remains encumbered ahead of HoldCo bond maturity window.',
      detectedAt: 'Today, 09:18 IST',
    },
    {
      id: 'alert_02',
      ticker: 'TATAMOTORS',
      companyName: 'Tata Motors Ltd',
      sector: 'Auto',
      severity: 'CRITICAL',
      category: 'THESIS_BREAK',
      trigger: '200-DMA Breach (-15.9% below)',
      detail: 'Sustained close below ₹968 200-DMA following JLR China retail cut & institutional block supply.',
      detectedAt: 'Today, 14:42 IST',
    },
    {
      id: 'alert_03',
      ticker: 'HINDZINC',
      companyName: 'Hindustan Zinc Ltd',
      sector: 'Metals',
      severity: 'WARNING',
      category: 'FORENSIC',
      trigger: 'Promoter Pledge >20% (38.2%)',
      detail: 'Incremental pledge release awaited post special dividend payout; OFS overhang persists.',
      detectedAt: 'Today, 11:05 IST',
    },
    {
      id: 'alert_04',
      ticker: 'HINDUNILVR',
      companyName: 'Hindustan Unilever',
      sector: 'FMCG',
      severity: 'WARNING',
      category: 'THESIS_BREAK',
      trigger: '200-DMA Breach + Urban Volume Miss',
      detail: 'Broke ₹2,540 structural support as urban FMCG volume growth moderated to 2.1% YoY.',
      detectedAt: 'Yesterday, 15:30 IST',
    },
    {
      id: 'alert_05',
      ticker: 'BAJFINANCE',
      companyName: 'Bajaj Finance Ltd',
      sector: 'BFSI',
      severity: 'WARNING',
      category: 'THESIS_BREAK',
      trigger: '200-DMA Breach + Credit Cost Watch',
      detail: 'Trading below ₹7,024 200-DMA; credit cost tracking top end of 200–205 bps guidance.',
      detectedAt: 'Yesterday, 15:30 IST',
    },
  ];
  const alerts: DeskAlert[] = buildForensicDeskAlerts(stocks, baseAlerts);

  const calendars: CalendarEvent[] = [
    ...SEED_MACRO_EVENTS.map((ev) => ({ ...ev })),
    {
      id: 'cal_01',
      date: '25 Nov 2026',
      timeIst: '16:30 IST',
      category: 'EARNINGS',
      title: 'Investor Analyst Day & FY27 Margin Update',
      ticker: 'HCLTECH',
      region: 'INDIA',
      countryCode: 'IN',
      impact: 'HIGH',
      consensus: 'EBIT 18.8%',
      prior: 'EBIT 18.2%',
      actual: null,
      surpriseDirection: 'UPCOMING',
      releaseStatus: 'UPCOMING',
      isToday: true,
    },
    {
      id: 'cal_02',
      date: '25 Nov 2026',
      timeIst: '17:15 IST',
      category: 'EARNINGS',
      title: 'Q3 Mid-Quarter Deal Pipeline Briefing',
      ticker: 'PERSISTENT',
      region: 'INDIA',
      countryCode: 'IN',
      impact: 'MEDIUM',
      consensus: 'TCV $540M',
      prior: 'TCV $492M',
      actual: null,
      surpriseDirection: 'UPCOMING',
      releaseStatus: 'UPCOMING',
      isToday: true,
    },
    {
      id: 'corp_01',
      date: '28 Nov 2026',
      timeIst: '09:15 IST',
      category: 'CORP_ACTION',
      corporateActionType: 'DIVIDEND',
      dividendSubtype: 'Interim',
      dividendYieldPct: 3.56,
      title: 'Interim Dividend ₹19.00/sh (3.56% Yield)',
      ticker: 'HINDZINC',
      companyName: 'Hindustan Zinc Ltd',
      sector: 'Metals',
      exDate: '28 Nov 2026',
      exDateIso: '2026-11-28',
      recordDate: '29 Nov 2026',
      termsOrRatio: '₹19.00 / sh Interim · Yield 3.56%',
      daysToEx: 3,
      region: 'INDIA',
      countryCode: 'IN',
      impact: 'HIGH',
      consensus: '₹19.00 / sh',
      prior: '₹10.00 / sh',
      actual: null,
      surpriseDirection: 'UPCOMING',
      releaseStatus: 'UPCOMING',
      sourceAgency: 'NSE Corporate Actions',
      isToday: false,
    },
    {
      id: 'corp_02',
      date: '02 Dec 2026',
      timeIst: '09:15 IST',
      category: 'CORP_ACTION',
      corporateActionType: 'DIVIDEND',
      dividendSubtype: 'Interim',
      dividendYieldPct: 2.94,
      title: 'Interim Dividend ₹6.50/sh (2.94% Yield)',
      ticker: 'ITC',
      companyName: 'ITC Ltd',
      sector: 'FMCG',
      exDate: '02 Dec 2026',
      exDateIso: '2026-12-02',
      recordDate: '03 Dec 2026',
      termsOrRatio: '₹6.50 / sh Interim · Yield 2.94%',
      daysToEx: 7,
      region: 'INDIA',
      countryCode: 'IN',
      impact: 'HIGH',
      consensus: '₹6.50 / sh',
      prior: '₹6.25 / sh',
      actual: null,
      surpriseDirection: 'UPCOMING',
      releaseStatus: 'UPCOMING',
      sourceAgency: 'NSE Corporate Actions',
      isToday: false,
    },
    {
      id: 'corp_03',
      date: '04 Dec 2026',
      timeIst: '09:15 IST',
      category: 'CORP_ACTION',
      corporateActionType: 'BONUS',
      title: 'Bonus Issue 1:1 (1 Bonus Share per 1 Held)',
      ticker: 'PERSISTENT',
      companyName: 'Persistent Systems Ltd',
      sector: 'IT',
      exDate: '04 Dec 2026',
      exDateIso: '2026-12-04',
      recordDate: '05 Dec 2026',
      termsOrRatio: '1:1 Bonus Issue',
      daysToEx: 9,
      region: 'INDIA',
      countryCode: 'IN',
      impact: 'HIGH',
      consensus: '1:1 Bonus',
      prior: 'Board Approved',
      actual: null,
      surpriseDirection: 'UPCOMING',
      releaseStatus: 'UPCOMING',
      sourceAgency: 'BSE / NSE Filings',
      isToday: false,
    },
    {
      id: 'corp_04',
      date: '05 Dec 2026',
      timeIst: '09:15 IST',
      category: 'CORP_ACTION',
      corporateActionType: 'DIVIDEND',
      dividendSubtype: 'Interim',
      dividendYieldPct: 2.42,
      title: 'Interim Dividend ₹4.00/sh (2.42% Yield)',
      ticker: 'NATIONALUM',
      companyName: 'National Aluminium Co',
      sector: 'Metals',
      exDate: '05 Dec 2026',
      exDateIso: '2026-12-05',
      recordDate: '06 Dec 2026',
      termsOrRatio: '₹4.00 / sh Interim · Yield 2.42%',
      daysToEx: 10,
      region: 'INDIA',
      countryCode: 'IN',
      impact: 'MEDIUM',
      consensus: '₹4.00 / sh',
      prior: '₹3.00 / sh',
      actual: null,
      surpriseDirection: 'UPCOMING',
      releaseStatus: 'UPCOMING',
      sourceAgency: 'NSE Corporate Actions',
      isToday: false,
    },
    {
      id: 'corp_05',
      date: '08 Dec 2026',
      timeIst: '09:15 IST',
      category: 'CORP_ACTION',
      corporateActionType: 'SPLIT',
      title: 'Stock Split 5:1 (Face Value ₹5 → ₹1)',
      ticker: 'M&M',
      companyName: 'Mahindra & Mahindra Ltd',
      sector: 'Auto',
      exDate: '08 Dec 2026',
      exDateIso: '2026-12-08',
      recordDate: '09 Dec 2026',
      termsOrRatio: 'FV ₹5 → ₹1 (5:1 Split)',
      daysToEx: 13,
      region: 'INDIA',
      countryCode: 'IN',
      impact: 'HIGH',
      consensus: 'FV ₹5 → ₹1',
      prior: 'EGM Cleared',
      actual: null,
      surpriseDirection: 'UPCOMING',
      releaseStatus: 'UPCOMING',
      sourceAgency: 'BSE / NSE Filings',
      isToday: false,
    },
    {
      id: 'corp_06',
      date: '09 Dec 2026',
      timeIst: '09:15 IST',
      category: 'CORP_ACTION',
      corporateActionType: 'DIVIDEND',
      dividendSubtype: 'Special',
      dividendYieldPct: 1.77,
      title: 'Interim ₹10 + Special ₹66 Dividend (1.77% Yield)',
      ticker: 'TCS',
      companyName: 'Tata Consultancy Services',
      sector: 'IT',
      exDate: '09 Dec 2026',
      exDateIso: '2026-12-09',
      recordDate: '10 Dec 2026',
      termsOrRatio: '₹76.00 / sh (₹10 Int + ₹66 Spl) · 1.77%',
      daysToEx: 14,
      region: 'INDIA',
      countryCode: 'IN',
      impact: 'HIGH',
      consensus: '₹76.00 / sh',
      prior: '₹28.00 / sh',
      actual: null,
      surpriseDirection: 'UPCOMING',
      releaseStatus: 'UPCOMING',
      sourceAgency: 'NSE Corporate Actions',
      isToday: false,
    },
    {
      id: 'corp_07',
      date: '11 Dec 2026',
      timeIst: '09:15 IST',
      category: 'CORP_ACTION',
      corporateActionType: 'BUYBACK',
      title: 'Tender Offer Buyback ₹4,000 Cr @ ₹10,500/sh',
      ticker: 'BAJAJ-AUTO',
      companyName: 'Bajaj Auto Ltd',
      sector: 'Auto',
      exDate: '11 Dec 2026',
      exDateIso: '2026-12-11',
      recordDate: '12 Dec 2026',
      termsOrRatio: 'Tender ₹10,500/sh · ₹4,000 Cr',
      daysToEx: 16,
      region: 'INDIA',
      countryCode: 'IN',
      impact: 'HIGH',
      consensus: '₹10,500 / sh',
      prior: 'SEBI Approved',
      actual: null,
      surpriseDirection: 'UPCOMING',
      releaseStatus: 'UPCOMING',
      sourceAgency: 'SEBI Buyback Filing',
      isToday: false,
    },
    {
      id: 'corp_08',
      date: '15 Dec 2026',
      timeIst: '09:15 IST',
      category: 'CORP_ACTION',
      corporateActionType: 'RIGHTS',
      title: 'Rights Issue 1:10 @ ₹390/sh (18% Discount to CMP)',
      ticker: 'VEDL',
      companyName: 'Vedanta Ltd',
      sector: 'Metals',
      exDate: '15 Dec 2026',
      exDateIso: '2026-12-15',
      recordDate: '16 Dec 2026',
      termsOrRatio: '1:10 Rights @ ₹390/sh',
      daysToEx: 20,
      region: 'INDIA',
      countryCode: 'IN',
      impact: 'HIGH',
      consensus: '1:10 @ ₹390',
      prior: 'Record Date Set',
      actual: null,
      surpriseDirection: 'UPCOMING',
      releaseStatus: 'UPCOMING',
      sourceAgency: 'NSE Corporate Actions',
      isToday: false,
    },
    {
      id: 'corp_09',
      date: '16 Dec 2026',
      timeIst: '09:15 IST',
      category: 'CORP_ACTION',
      corporateActionType: 'BUYBACK',
      title: 'Tender Buyback ₹9,300 Cr @ ₹2,150/sh (+11.7% Prem)',
      ticker: 'INFY',
      companyName: 'Infosys Ltd',
      sector: 'IT',
      exDate: '16 Dec 2026',
      exDateIso: '2026-12-16',
      recordDate: '17 Dec 2026',
      termsOrRatio: 'Tender ₹2,150/sh · ₹9,300 Cr',
      daysToEx: 21,
      region: 'INDIA',
      countryCode: 'IN',
      impact: 'HIGH',
      consensus: '₹2,150 / sh',
      prior: 'Board Approved',
      actual: null,
      surpriseDirection: 'UPCOMING',
      releaseStatus: 'UPCOMING',
      sourceAgency: 'SEBI Buyback Filing',
      isToday: false,
    },
    {
      id: 'corp_10',
      date: '18 Dec 2026',
      timeIst: '09:15 IST',
      category: 'CORP_ACTION',
      corporateActionType: 'BONUS',
      title: 'Bonus Issue 1:1 (Capitalization of Reserves)',
      ticker: 'HDFCBANK',
      companyName: 'HDFC Bank Ltd',
      sector: 'BFSI',
      exDate: '18 Dec 2026',
      exDateIso: '2026-12-18',
      recordDate: '19 Dec 2026',
      termsOrRatio: '1:1 Bonus Issue',
      daysToEx: 23,
      region: 'INDIA',
      countryCode: 'IN',
      impact: 'HIGH',
      consensus: '1:1 Bonus',
      prior: 'Shareholder Vote',
      actual: null,
      surpriseDirection: 'UPCOMING',
      releaseStatus: 'UPCOMING',
      sourceAgency: 'NSE Corporate Actions',
      isToday: false,
    },
    {
      id: 'corp_11',
      date: '20 Nov 2026',
      timeIst: '09:15 IST',
      category: 'CORP_ACTION',
      corporateActionType: 'DIVIDEND',
      dividendSubtype: 'Interim',
      dividendYieldPct: 2.84,
      title: 'Q2 Interim Dividend ₹12.00/sh (2.84% Yield)',
      ticker: 'HCLTECH',
      companyName: 'HCL Technologies Ltd',
      sector: 'IT',
      exDate: '20 Nov 2026',
      exDateIso: '2026-11-20',
      recordDate: '21 Nov 2026',
      termsOrRatio: '₹12.00 / sh Interim · Yield 2.84%',
      daysToEx: -5,
      region: 'INDIA',
      countryCode: 'IN',
      impact: 'MEDIUM',
      consensus: '₹12.00 / sh',
      prior: '₹12.00 / sh',
      actual: '₹12.00 / sh',
      surpriseDelta: 'In-line',
      surpriseDirection: 'INLINE',
      releaseStatus: 'RELEASED',
      sourceAgency: 'NSE Corporate Actions',
      isToday: false,
    },
    {
      id: 'corp_12',
      date: '18 Nov 2026',
      timeIst: '09:15 IST',
      category: 'CORP_ACTION',
      corporateActionType: 'SPLIT',
      title: 'Stock Split 5:1 (Face Value ₹5 → ₹1 Executed)',
      ticker: 'DRREDDY',
      companyName: "Dr. Reddy's Laboratories",
      sector: 'Pharma',
      exDate: '18 Nov 2026',
      exDateIso: '2026-11-18',
      recordDate: '19 Nov 2026',
      termsOrRatio: 'FV ₹5 → ₹1 (5:1 Split)',
      daysToEx: -7,
      region: 'INDIA',
      countryCode: 'IN',
      impact: 'MEDIUM',
      consensus: 'FV ₹5 → ₹1',
      prior: 'Completed',
      actual: '5:1 Split',
      surpriseDelta: 'Executed',
      surpriseDirection: 'INLINE',
      releaseStatus: 'RELEASED',
      sourceAgency: 'BSE / NSE Filings',
      isToday: false,
    },
  ];

  const news: NewsImpactItem[] = SEED_NEWS_ITEMS.map((item) => ({
    ...item,
    affectedSectors: [...item.affectedSectors],
    affectedTickers: [...item.affectedTickers],
  }));

  const stockByTicker = new Map(stocks.map((s) => [s.ticker, s]));

  const rawMutualFunds: MutualFundScheme[] = [
    makeMutualFund(
      {
        schemeCode: 'PPFAS_FLEXI',
        schemeName: 'Parag Parikh Flexi Cap Fund',
        amc: 'PPFAS Mutual Fund',
        assetClass: 'Equity',
        category: 'Flexi Cap',
        plan: 'Direct Growth',
        aumCr: 84620,
        trackRecordYears: 13.5,
        latestNav: 86.42,
        change1dPct: 0.72,
        return1mPct: 3.4,
        return3mPct: 8.6,
        return6mPct: 14.2,
        return1yPct: 24.8,
        return3yPct: 21.4,
        return5yPct: 24.1,
        return10yPct: 19.8,
        portfolioPe: 21.4,
        portfolioPb: 3.4,
        largeCapPct: 72.4,
        midCapPct: 14.2,
        smallCapPct: 13.4,
        turnoverPct: 14.2,
        ytmPct: null,
        modifiedDurationYrs: null,
        expenseRatio: 0.62,
        alpha: 6.8,
        beta: 0.74,
        sharpe: 1.58,
        sortino: 2.34,
        stdDevPct: 11.4,
        infoRatio: 1.18,
        topHoldings: [
          { ticker: 'HDFCBANK', weightPct: 8.12, momDeltaBps: 24 },
          { ticker: 'ITC', weightPct: 5.46, momDeltaBps: 10 },
          { ticker: 'ICICIBANK', weightPct: 4.82, momDeltaBps: 18 },
          { ticker: 'HCLTECH', weightPct: 4.15, momDeltaBps: 32 },
          { ticker: 'CIPLA', weightPct: 3.18, momDeltaBps: 8 },
        ],
      },
      1,
      stockByTicker
    ),
    makeMutualFund(
      {
        schemeCode: 'HDFC_FLEXI',
        schemeName: 'HDFC Flexi Cap Fund',
        amc: 'HDFC Mutual Fund',
        assetClass: 'Equity',
        category: 'Flexi Cap',
        plan: 'Direct Growth',
        aumCr: 66480,
        trackRecordYears: 13.8,
        latestNav: 1984.6,
        change1dPct: 0.88,
        return1mPct: 3.8,
        return3mPct: 9.2,
        return6mPct: 15.6,
        return1yPct: 27.6,
        return3yPct: 23.2,
        return5yPct: 25.4,
        return10yPct: 17.6,
        portfolioPe: 22.8,
        portfolioPb: 3.7,
        largeCapPct: 76.2,
        midCapPct: 15.8,
        smallCapPct: 8.0,
        turnoverPct: 28.5,
        ytmPct: null,
        modifiedDurationYrs: null,
        expenseRatio: 0.74,
        alpha: 7.4,
        beta: 0.89,
        sharpe: 1.54,
        sortino: 2.21,
        stdDevPct: 13.1,
        infoRatio: 1.12,
        topHoldings: [
          { ticker: 'ICICIBANK', weightPct: 9.15, momDeltaBps: 22 },
          { ticker: 'HDFCBANK', weightPct: 8.42, momDeltaBps: 18 },
          { ticker: 'SBIN', weightPct: 6.18, momDeltaBps: 16 },
          { ticker: 'INFY', weightPct: 5.24, momDeltaBps: 12 },
          { ticker: 'HINDALCO', weightPct: 3.92, momDeltaBps: 38 },
        ],
      },
      2,
      stockByTicker
    ),
    makeMutualFund(
      {
        schemeCode: 'ICICI_BLUECHIP',
        schemeName: 'ICICI Prudential Bluechip Fund',
        amc: 'ICICI Prudential AMC',
        assetClass: 'Equity',
        category: 'Large Cap',
        plan: 'Direct Growth',
        aumCr: 64190,
        trackRecordYears: 13.8,
        latestNav: 114.85,
        change1dPct: 0.78,
        return1mPct: 3.1,
        return3mPct: 7.9,
        return6mPct: 13.4,
        return1yPct: 24.4,
        return3yPct: 19.6,
        return5yPct: 21.2,
        return10yPct: 16.4,
        portfolioPe: 23.6,
        portfolioPb: 3.9,
        largeCapPct: 86.5,
        midCapPct: 10.2,
        smallCapPct: 3.3,
        turnoverPct: 24.0,
        ytmPct: null,
        modifiedDurationYrs: null,
        expenseRatio: 0.86,
        alpha: 5.1,
        beta: 0.88,
        sharpe: 1.41,
        sortino: 2.04,
        stdDevPct: 12.2,
        infoRatio: 0.96,
        topHoldings: [
          { ticker: 'ICICIBANK', weightPct: 9.48, momDeltaBps: 28 },
          { ticker: 'HDFCBANK', weightPct: 8.76, momDeltaBps: 20 },
          { ticker: 'INFY', weightPct: 6.84, momDeltaBps: 14 },
          { ticker: 'SUNPHARMA', weightPct: 4.92, momDeltaBps: 19 },
          { ticker: 'M&M', weightPct: 4.65, momDeltaBps: 36 },
        ],
      },
      3,
      stockByTicker
    ),
    makeMutualFund(
      {
        schemeCode: 'MIRAE_LARGECAP',
        schemeName: 'Mirae Asset Large Cap Fund',
        amc: 'Mirae Asset AMC',
        assetClass: 'Equity',
        category: 'Large Cap',
        plan: 'Direct Growth',
        aumCr: 40280,
        trackRecordYears: 13.8,
        latestNav: 118.32,
        change1dPct: 0.56,
        return1mPct: 2.4,
        return3mPct: 6.2,
        return6mPct: 11.1,
        return1yPct: 19.4,
        return3yPct: 15.1,
        return5yPct: 17.6,
        return10yPct: 15.2,
        portfolioPe: 24.4,
        portfolioPb: 4.1,
        largeCapPct: 84.2,
        midCapPct: 12.1,
        smallCapPct: 3.7,
        turnoverPct: 31.4,
        ytmPct: null,
        modifiedDurationYrs: null,
        expenseRatio: 0.54,
        alpha: 1.4,
        beta: 0.94,
        sharpe: 1.04,
        sortino: 1.52,
        stdDevPct: 13.0,
        infoRatio: 0.42,
        topHoldings: [
          { ticker: 'HDFCBANK', weightPct: 9.62, momDeltaBps: 16 },
          { ticker: 'ICICIBANK', weightPct: 8.45, momDeltaBps: 14 },
          { ticker: 'INFY', weightPct: 6.92, momDeltaBps: 10 },
          { ticker: 'TCS', weightPct: 5.14, momDeltaBps: 8 },
          { ticker: 'SBIN', weightPct: 4.55, momDeltaBps: 12 },
        ],
      },
      4,
      stockByTicker
    ),
    makeMutualFund(
      {
        schemeCode: 'AXIS_BLUECHIP',
        schemeName: 'Axis Bluechip Fund',
        amc: 'Axis Mutual Fund',
        assetClass: 'Equity',
        category: 'Large Cap',
        plan: 'Direct Growth',
        aumCr: 33940,
        trackRecordYears: 13.8,
        latestNav: 67.18,
        change1dPct: 0.42,
        return1mPct: 1.9,
        return3mPct: 5.1,
        return6mPct: 9.8,
        return1yPct: 17.2,
        return3yPct: 12.4,
        return5yPct: 14.8,
        return10yPct: 13.6,
        portfolioPe: 29.8,
        portfolioPb: 5.2,
        largeCapPct: 89.4,
        midCapPct: 8.6,
        smallCapPct: 2.0,
        turnoverPct: 38.2,
        ytmPct: null,
        modifiedDurationYrs: null,
        expenseRatio: 0.68,
        alpha: -1.6,
        beta: 0.91,
        sharpe: 0.82,
        sortino: 1.18,
        stdDevPct: 13.4,
        infoRatio: -0.28,
        topHoldings: [
          { ticker: 'ICICIBANK', weightPct: 9.84, momDeltaBps: 10 },
          { ticker: 'HDFCBANK', weightPct: 9.12, momDeltaBps: 12 },
          { ticker: 'BAJFINANCE', weightPct: 6.45, momDeltaBps: -18 },
          { ticker: 'TCS', weightPct: 5.82, momDeltaBps: 6 },
          { ticker: 'HINDUNILVR', weightPct: 4.24, momDeltaBps: -14 },
        ],
      },
      5,
      stockByTicker
    ),
    makeMutualFund(
      {
        schemeCode: 'HDFC_MIDCAP',
        schemeName: 'HDFC Mid-Cap Opportunities Fund',
        amc: 'HDFC Mutual Fund',
        assetClass: 'Equity',
        category: 'Mid Cap',
        plan: 'Direct Growth',
        aumCr: 76340,
        trackRecordYears: 13.8,
        latestNav: 196.45,
        change1dPct: 1.12,
        return1mPct: 4.6,
        return3mPct: 10.8,
        return6mPct: 18.4,
        return1yPct: 31.2,
        return3yPct: 26.8,
        return5yPct: 27.9,
        return10yPct: 20.4,
        portfolioPe: 27.4,
        portfolioPb: 4.4,
        largeCapPct: 14.2,
        midCapPct: 68.6,
        smallCapPct: 17.2,
        turnoverPct: 21.6,
        ytmPct: null,
        modifiedDurationYrs: null,
        expenseRatio: 0.78,
        alpha: 8.1,
        beta: 0.86,
        sharpe: 1.66,
        sortino: 2.42,
        stdDevPct: 14.6,
        infoRatio: 1.24,
        topHoldings: [
          { ticker: 'PERSISTENT', weightPct: 4.84, momDeltaBps: 38 },
          { ticker: 'NATIONALUM', weightPct: 3.42, momDeltaBps: 52 },
          { ticker: 'HINDALCO', weightPct: 2.96, momDeltaBps: 24 },
          { ticker: 'CIPLA', weightPct: 2.65, momDeltaBps: 10 },
          { ticker: 'TECHM', weightPct: 2.28, momDeltaBps: 15 },
        ],
      },
      6,
      stockByTicker
    ),
    makeMutualFund(
      {
        schemeCode: 'KOTAK_EMERGING',
        schemeName: 'Kotak Emerging Equity Fund',
        amc: 'Kotak Mahindra AMC',
        assetClass: 'Equity',
        category: 'Mid Cap',
        plan: 'Direct Growth',
        aumCr: 50820,
        trackRecordYears: 13.8,
        latestNav: 146.9,
        change1dPct: 0.94,
        return1mPct: 3.9,
        return3mPct: 9.4,
        return6mPct: 16.8,
        return1yPct: 28.9,
        return3yPct: 23.4,
        return5yPct: 26.2,
        return10yPct: 19.6,
        portfolioPe: 31.2,
        portfolioPb: 5.1,
        largeCapPct: 12.6,
        midCapPct: 69.8,
        smallCapPct: 17.6,
        turnoverPct: 18.4,
        ytmPct: null,
        modifiedDurationYrs: null,
        expenseRatio: 0.42,
        alpha: 5.6,
        beta: 0.84,
        sharpe: 1.48,
        sortino: 2.15,
        stdDevPct: 14.1,
        infoRatio: 0.94,
        topHoldings: [
          { ticker: 'PERSISTENT', weightPct: 4.12, momDeltaBps: 26 },
          { ticker: 'NATIONALUM', weightPct: 2.86, momDeltaBps: 34 },
          { ticker: 'M&M', weightPct: 2.75, momDeltaBps: 20 },
          { ticker: 'DRREDDY', weightPct: 2.18, momDeltaBps: 8 },
          { ticker: 'HCLTECH', weightPct: 2.04, momDeltaBps: 12 },
        ],
      },
      7,
      stockByTicker
    ),
    makeMutualFund(
      {
        schemeCode: 'NIPPON_SMALLCAP',
        schemeName: 'Nippon India Small Cap Fund',
        amc: 'Nippon India AMC',
        assetClass: 'Equity',
        category: 'Small Cap',
        plan: 'Direct Growth',
        aumCr: 61450,
        trackRecordYears: 13.8,
        latestNav: 189.24,
        change1dPct: 1.38,
        return1mPct: 5.2,
        return3mPct: 11.9,
        return6mPct: 20.6,
        return1yPct: 34.6,
        return3yPct: 29.4,
        return5yPct: 33.8,
        return10yPct: 24.2,
        portfolioPe: 29.6,
        portfolioPb: 4.8,
        largeCapPct: 11.8,
        midCapPct: 18.4,
        smallCapPct: 69.8,
        turnoverPct: 22.8,
        ytmPct: null,
        modifiedDurationYrs: null,
        expenseRatio: 0.68,
        alpha: 9.8,
        beta: 0.89,
        sharpe: 1.72,
        sortino: 2.54,
        stdDevPct: 16.4,
        infoRatio: 1.38,
        topHoldings: [
          { ticker: 'NATIONALUM', weightPct: 2.64, momDeltaBps: 44 },
          { ticker: 'PERSISTENT', weightPct: 2.48, momDeltaBps: 28 },
          { ticker: 'HDFCBANK', weightPct: 2.12, momDeltaBps: 12 },
          { ticker: 'HINDALCO', weightPct: 1.94, momDeltaBps: 26 },
          { ticker: 'SBIN', weightPct: 1.82, momDeltaBps: 14 },
        ],
      },
      8,
      stockByTicker
    ),
    makeMutualFund(
      {
        schemeCode: 'SBI_SMALLCAP',
        schemeName: 'SBI Small Cap Fund',
        amc: 'SBI Mutual Fund',
        assetClass: 'Equity',
        category: 'Small Cap',
        plan: 'Direct Growth',
        aumCr: 32890,
        trackRecordYears: 13.8,
        latestNav: 192.68,
        change1dPct: 0.84,
        return1mPct: 3.1,
        return3mPct: 7.4,
        return6mPct: 13.9,
        return1yPct: 23.8,
        return3yPct: 21.6,
        return5yPct: 26.8,
        return10yPct: 22.1,
        portfolioPe: 32.4,
        portfolioPb: 5.3,
        largeCapPct: 6.2,
        midCapPct: 19.4,
        smallCapPct: 74.4,
        turnoverPct: 19.2,
        ytmPct: null,
        modifiedDurationYrs: null,
        expenseRatio: 0.66,
        alpha: 4.9,
        beta: 0.78,
        sharpe: 1.36,
        sortino: 1.98,
        stdDevPct: 14.8,
        infoRatio: 0.78,
        topHoldings: [
          { ticker: 'NATIONALUM', weightPct: 2.95, momDeltaBps: 22 },
          { ticker: 'CIPLA', weightPct: 2.42, momDeltaBps: 14 },
          { ticker: 'TECHM', weightPct: 2.18, momDeltaBps: 16 },
          { ticker: 'HINDZINC', weightPct: 1.85, momDeltaBps: -12 },
          { ticker: 'SUNPHARMA', weightPct: 1.72, momDeltaBps: 10 },
        ],
      },
      9,
      stockByTicker
    ),
    makeMutualFund(
      {
        schemeCode: 'QUANT_ELSS',
        schemeName: 'Quant ELSS Tax Saver Fund',
        amc: 'Quant Mutual Fund',
        assetClass: 'Equity',
        category: 'ELSS',
        plan: 'Direct Growth',
        aumCr: 10640,
        trackRecordYears: 13.8,
        latestNav: 412.56,
        change1dPct: 1.24,
        return1mPct: 4.2,
        return3mPct: 8.8,
        return6mPct: 15.2,
        return1yPct: 29.4,
        return3yPct: 25.1,
        return5yPct: 31.4,
        return10yPct: 21.8,
        portfolioPe: 24.8,
        portfolioPb: 4.2,
        largeCapPct: 68.4,
        midCapPct: 20.6,
        smallCapPct: 11.0,
        turnoverPct: 112.0,
        ytmPct: null,
        modifiedDurationYrs: null,
        expenseRatio: 0.58,
        alpha: 8.6,
        beta: 1.04,
        sharpe: 1.49,
        sortino: 2.18,
        stdDevPct: 16.8,
        infoRatio: 1.08,
        topHoldings: [
          { ticker: 'HINDALCO', weightPct: 6.45, momDeltaBps: 48 },
          { ticker: 'SBIN', weightPct: 5.92, momDeltaBps: 22 },
          { ticker: 'SUNPHARMA', weightPct: 5.42, momDeltaBps: 16 },
          { ticker: 'VEDL', weightPct: 4.18, momDeltaBps: 12 },
          { ticker: 'ITC', weightPct: 3.94, momDeltaBps: 10 },
        ],
      },
      10,
      stockByTicker
    ),
    makeMutualFund(
      {
        schemeCode: 'MIRAE_ELSS',
        schemeName: 'Mirae Asset ELSS Tax Saver Fund',
        amc: 'Mirae Asset AMC',
        assetClass: 'Equity',
        category: 'ELSS',
        plan: 'Direct Growth',
        aumCr: 24860,
        trackRecordYears: 10.9,
        latestNav: 51.48,
        change1dPct: 0.74,
        return1mPct: 2.9,
        return3mPct: 7.3,
        return6mPct: 13.1,
        return1yPct: 23.6,
        return3yPct: 18.2,
        return5yPct: 21.4,
        return10yPct: 17.8,
        portfolioPe: 25.6,
        portfolioPb: 4.3,
        largeCapPct: 71.2,
        midCapPct: 17.6,
        smallCapPct: 11.2,
        turnoverPct: 46.5,
        ytmPct: null,
        modifiedDurationYrs: null,
        expenseRatio: 0.59,
        alpha: 3.9,
        beta: 0.92,
        sharpe: 1.28,
        sortino: 1.84,
        stdDevPct: 13.6,
        infoRatio: 0.72,
        topHoldings: [
          { ticker: 'HDFCBANK', weightPct: 8.64, momDeltaBps: 20 },
          { ticker: 'ICICIBANK', weightPct: 7.42, momDeltaBps: 24 },
          { ticker: 'INFY', weightPct: 5.84, momDeltaBps: 14 },
          { ticker: 'M&M', weightPct: 4.48, momDeltaBps: 30 },
          { ticker: 'HCLTECH', weightPct: 3.92, momDeltaBps: 18 },
        ],
      },
      11,
      stockByTicker
    ),
    makeMutualFund(
      {
        schemeCode: 'UTI_NIFTY50',
        schemeName: 'UTI Nifty 50 Index Fund',
        amc: 'UTI Mutual Fund',
        assetClass: 'ETF',
        category: 'Index/ETF',
        plan: 'Direct Growth',
        aumCr: 20410,
        trackRecordYears: 13.8,
        latestNav: 174.92,
        change1dPct: 0.64,
        return1mPct: 2.4,
        return3mPct: 6.1,
        return6mPct: 11.4,
        return1yPct: 20.6,
        return3yPct: 15.8,
        return5yPct: 18.1,
        return10yPct: 14.4,
        portfolioPe: 22.9,
        portfolioPb: 3.6,
        largeCapPct: 98.4,
        midCapPct: 1.6,
        smallCapPct: 0.0,
        turnoverPct: 4.8,
        ytmPct: null,
        modifiedDurationYrs: null,
        expenseRatio: 0.18,
        alpha: 0.1,
        beta: 1.0,
        sharpe: 1.14,
        sortino: 1.66,
        stdDevPct: 12.8,
        infoRatio: 0.12,
        topHoldings: [
          { ticker: 'HDFCBANK', weightPct: 11.62, momDeltaBps: 14 },
          { ticker: 'ICICIBANK', weightPct: 8.42, momDeltaBps: 16 },
          { ticker: 'INFY', weightPct: 6.18, momDeltaBps: 8 },
          { ticker: 'TCS', weightPct: 4.12, momDeltaBps: 6 },
          { ticker: 'ITC', weightPct: 4.05, momDeltaBps: 4 },
        ],
      },
      12,
      stockByTicker
    ),
    makeMutualFund(
      {
        schemeCode: 'HDFC_CORPBOND',
        schemeName: 'HDFC Corporate Bond Fund',
        amc: 'HDFC Mutual Fund',
        assetClass: 'Debt',
        category: 'Corporate Bond',
        plan: 'Direct Growth',
        aumCr: 31750,
        trackRecordYears: 13.8,
        latestNav: 32.84,
        change1dPct: 0.03,
        return1mPct: 0.68,
        return3mPct: 2.04,
        return6mPct: 4.18,
        return1yPct: 8.42,
        return3yPct: 7.45,
        return5yPct: 7.68,
        return10yPct: 7.92,
        portfolioPe: null,
        portfolioPb: null,
        largeCapPct: 0,
        midCapPct: 0,
        smallCapPct: 0,
        turnoverPct: 62.0,
        ytmPct: 7.62,
        modifiedDurationYrs: 3.84,
        expenseRatio: 0.35,
        alpha: 1.12,
        beta: 0.94,
        sharpe: 1.46,
        sortino: 2.18,
        stdDevPct: 1.42,
        infoRatio: 0.92,
        topHoldings: [],
      },
      13,
      stockByTicker
    ),
    makeMutualFund(
      {
        schemeCode: 'ICICI_CORPBOND',
        schemeName: 'ICICI Prudential Corporate Bond Fund',
        amc: 'ICICI Prudential AMC',
        assetClass: 'Debt',
        category: 'Corporate Bond',
        plan: 'Direct Growth',
        aumCr: 28940,
        trackRecordYears: 13.8,
        latestNav: 30.16,
        change1dPct: 0.02,
        return1mPct: 0.64,
        return3mPct: 1.92,
        return6mPct: 3.96,
        return1yPct: 8.15,
        return3yPct: 7.28,
        return5yPct: 7.42,
        return10yPct: 7.68,
        portfolioPe: null,
        portfolioPb: null,
        largeCapPct: 0,
        midCapPct: 0,
        smallCapPct: 0,
        turnoverPct: 58.4,
        ytmPct: 7.54,
        modifiedDurationYrs: 2.65,
        expenseRatio: 0.36,
        alpha: 0.88,
        beta: 0.86,
        sharpe: 1.38,
        sortino: 2.02,
        stdDevPct: 1.26,
        infoRatio: 0.78,
        topHoldings: [],
      },
      14,
      stockByTicker
    ),
    makeMutualFund(
      {
        schemeCode: 'SBI_LIQUID',
        schemeName: 'SBI Liquid Fund',
        amc: 'SBI Mutual Fund',
        assetClass: 'Debt',
        category: 'Liquid',
        plan: 'Direct Growth',
        aumCr: 68420,
        trackRecordYears: 13.8,
        latestNav: 4018.45,
        change1dPct: 0.02,
        return1mPct: 0.59,
        return3mPct: 1.78,
        return6mPct: 3.62,
        return1yPct: 7.36,
        return3yPct: 6.48,
        return5yPct: 5.56,
        return10yPct: 6.38,
        portfolioPe: null,
        portfolioPb: null,
        largeCapPct: 0,
        midCapPct: 0,
        smallCapPct: 0,
        turnoverPct: 0,
        ytmPct: 7.18,
        modifiedDurationYrs: 0.14,
        expenseRatio: 0.22,
        alpha: 0.32,
        beta: 0.45,
        sharpe: 1.18,
        sortino: 1.74,
        stdDevPct: 0.38,
        infoRatio: 0.64,
        topHoldings: [],
      },
      15,
      stockByTicker
    ),
  ];

  const mutualFunds: MutualFundScheme[] = computeMutualFundStarRatings(rawMutualFunds);
  const stockMfOwnership = computeInvertedStockMfOwnership(stocks, mutualFunds);

  const reports: ResearchReportRecord[] = [
    {
      id: 'rep_hindalco_q3',
      ticker: 'HINDALCO',
      title: 'Upstream Aluminium Supercycle & Captive Coal Margin Expansion',
      rating: 'OVERWEIGHT',
      targetPrice: 840,
      cmpAtNote: 718.4,
      thesisSummary:
        'LME Aluminium breaking above $2,640/MT paired with Chakla captive coal mine ramp-up positions Hindalco India upstream EBITDA for a 24% YoY step-up in FY27. Novelis recycled-content beverage can margins remain structurally resilient at $525/t.',
      keyRisks: 'Bay Minette capex overrun beyond $4.1B or sharp reversal in Chinese smelter discipline.',
      visibility: 'public_desk',
      authorName: 'Indus Metals Desk',
      authorId: 'indus_desk_core',
      updatedAtIso: syncedAtIso,
    },
    {
      id: 'rep_icicibank_core',
      ticker: 'ICICIBANK',
      title: 'Compounder Anchor: Best-in-Class 2.3% RoA & Deposit Franchise',
      rating: 'OVERWEIGHT',
      targetPrice: 1520,
      cmpAtNote: 1326.5,
      thesisSummary:
        'ICICI Bank continues to outperform private banking peers on both granular retail deposit accretion and low credit cost (42 bps). Digital business banking ecosystems drive high-yield fee income without sacrificing underwriting discipline.',
      keyRisks: 'Faster-than-expected RBI repo rate cuts compressing EBLR-linked NIMs by >15 bps.',
      visibility: 'public_desk',
      authorName: 'Indus BFSI Desk',
      authorId: 'indus_desk_core',
      updatedAtIso: syncedAtIso,
    },
    {
      id: 'rep_tcs_bfsi',
      ticker: 'TCS',
      title: 'North America BFSI Recovery & Enterprise AI Cloud Deals',
      rating: 'OVERWEIGHT',
      targetPrice: 4750,
      cmpAtNote: 4286.5,
      thesisSummary:
        'Improving US regional and money-center bank IT spending combined with $9B+ quarterly TCV run-rate points to accelerating CC growth in H2 FY27. Sub-contractor unwind provides 80 bps EBIT margin buffer.',
      keyRisks: 'USD/INR sharp appreciation or delayed client ramp-ups in European retail accounts.',
      visibility: 'public_desk',
      authorName: 'Indus Tech Desk',
      authorId: 'indus_desk_core',
      updatedAtIso: syncedAtIso,
    },
  ];

  const rawPortfolioHoldings = [
    { ticker: 'ICICIBANK', quantity: 280, avgCost: 1145, buyDateIso: '2025-05-14' },
    { ticker: 'HDFCBANK', quantity: 210, avgCost: 1580, buyDateIso: '2025-03-18' },
    { ticker: 'TCS', quantity: 85, avgCost: 3840, buyDateIso: '2025-02-12' },
    { ticker: 'HINDALCO', quantity: 460, avgCost: 610, buyDateIso: '2025-07-22' },
    { ticker: 'M&M', quantity: 110, avgCost: 2560, buyDateIso: '2025-06-05' },
    { ticker: 'PERSISTENT', quantity: 55, avgCost: 4680, buyDateIso: '2025-04-10' },
    { ticker: 'SUNPHARMA', quantity: 160, avgCost: 1590, buyDateIso: '2025-08-02' },
    { ticker: 'TATAMOTORS', quantity: 240, avgCost: 925, buyDateIso: '2025-09-15' },
  ];
  const totalPortMv = rawPortfolioHoldings.reduce((sum, h) => {
    const cmp = stockByTicker.get(h.ticker)?.cmp ?? h.avgCost;
    return sum + h.quantity * cmp;
  }, 0);

  const defaultPortfolio: PortfolioModel = {
    id: 'indus_core_india_alpha',
    name: 'Indus Core India Alpha (8-Stock Institutional Portfolio)',
    benchmark: 'NIFTY 500 TRI',
    holdings: rawPortfolioHoldings.map((h) => {
      const cmp = stockByTicker.get(h.ticker)?.cmp ?? h.avgCost;
      const weightPct =
        totalPortMv > 0 ? Math.round(((h.quantity * cmp) / totalPortMv) * 1000) / 10 : 12.5;
      return {
        ...h,
        weightPct,
      };
    }),
    watchlist: ['NATIONALUM', 'HINDZINC', 'INFY', 'VEDL', 'BAJAJ-AUTO'],
    savedScreens: [
      {
        id: 'screen_core_compounders',
        name: 'Core VGM Quality Compounders',
        query:
          'VGM Grade A or B stocks with ROCE > 20%, Fwd P/E < 30, Clean Beneish M-Score, and price above 200 DMA',
        pills: [
          {
            id: 'vgmGrade_in_A_B',
            field: 'vgmGrade',
            operator: 'in',
            value: ['A', 'B'],
            label: 'VGM A / B',
            category: 'VGM',
          },
          {
            id: 'rocePct_gte_20',
            field: 'rocePct',
            operator: 'gte',
            value: 20,
            label: 'ROCE ≥ 20%',
            category: 'Quality',
          },
          {
            id: 'fwdPe_lte_30',
            field: 'fwdPe',
            operator: 'lte',
            value: 30,
            label: 'Fwd P/E ≤ 30x',
            category: 'Valuation',
          },
          {
            id: 'beneishZone_eq_CLEAN',
            field: 'beneishZone',
            operator: 'eq',
            value: 'CLEAN',
            label: 'Beneish: CLEAN',
            category: 'Forensics',
          },
          {
            id: 'above200Dma_eq_true',
            field: 'above200Dma',
            operator: 'eq',
            value: true,
            label: 'Above 200-DMA',
            category: 'Technical',
          },
        ],
        createdAtIso: syncedAtIso,
      },
    ],
    updatedAtIso: syncedAtIso,
  };

  const companyDocuments = buildSeedCompanyDocuments(syncedAtIso);
  const reg30Disclosures = buildSeedReg30Disclosures();
  const brandPresets = buildSeedBrandPresets(syncedAtIso);
  const generatedPosts = buildSeedGeneratedPosts(syncedAtIso);
  const customPdfTemplates = buildSeedCustomPdfTemplates(syncedAtIso);
  const autopilotQueue = buildSeedAutopilotQueue();

  const feedTimestamps: FeedTimestamp[] = [
    {
      feed: 'NSE EOD Bhavcopy & Delivery',
      source: 'NSE India / CM-UDiFF',
      lastSyncedIst: '25 Nov, 15:45 IST',
      status: 'SYNCED',
      recordCount: 24,
    },
    {
      feed: 'FII / DII Cash & F&O Flows',
      source: 'NSDL / NSE Provisional',
      lastSyncedIst: '25 Nov, 18:10 IST',
      status: 'SYNCED',
      recordCount: 10,
    },
    {
      feed: 'SEBI Bulk, Block & Insider',
      source: 'NSE / BSE Surveillance',
      lastSyncedIst: '25 Nov, 17:35 IST',
      status: 'SYNCED',
      recordCount: 6,
    },
    {
      feed: 'AMFI Mutual Fund Holdings',
      source: 'RupeeVest / AMFI Monthly',
      lastSyncedIst: '15 Nov, 20:00 IST',
      status: 'SYNCED',
      recordCount: 15,
    },
    {
      feed: 'FX & Global Commodity Tape',
      source: 'MCX / LME / ICE Brent / RBI FX',
      lastSyncedIst: '25 Nov, 15:44 IST',
      status: 'SYNCED',
      recordCount: commoditiesExtended.length,
    },
    {
      feed: 'Macro & Corporate Actions',
      source: 'RBI / MoSPI / NSE Corporate Filings',
      lastSyncedIst: '25 Nov, 15:43 IST',
      status: 'SYNCED',
      recordCount: calendars.length,
    },
    {
      feed: 'News Impact AI Wire',
      source: 'Indus NLP / Gemini 3.8 Flash',
      lastSyncedIst: '25 Nov, 15:42 IST',
      status: 'SYNCED',
      recordCount: SEED_NEWS_ITEMS.length,
    },
    {
      feed: 'Institutional Document Vault',
      source: 'NSE / BSE Concalls & Credit Notes',
      lastSyncedIst: '25 Nov, 15:45 IST',
      status: 'SYNCED',
      recordCount: companyDocuments.length,
    },
    {
      feed: 'SEBI Reg. 30 & Form C Ledger',
      source: 'NSE / BSE LODR & PIT Surveillance',
      lastSyncedIst: '25 Nov, 15:45 IST',
      status: 'SYNCED',
      recordCount: reg30Disclosures.length,
    },
  ];

  const baseDataset: MarketDataset = {
    asOfDate: '25 Nov 2026',
    syncedAtIst: '25 Nov, 15:45 IST',
    syncedAtIso,
    source: 'SEED_API',
    tape,
    commoditiesExtended,
    stocks,
    fiiDiiFlows,
    deals,
    alerts,
    calendars,
    news,
    mutualFunds,
    stockMfOwnership,
    reports,
    defaultPortfolio,
    companyDocuments,
    reg30Disclosures,
    brandPresets,
    generatedPosts,
    customPdfTemplates,
    scheduledCarousels: [],
    autopilotQueue,
    feedTimestamps,
  };

  baseDataset.scheduledCarousels = buildSeedScheduledCarousels(
    baseDataset,
    customPdfTemplates,
    autopilotQueue,
    syncedAtIso
  );

  return baseDataset;
}
