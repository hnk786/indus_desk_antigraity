import {
  extractStockVgmFactors,
  getStockIntradayRvol,
  getStockSwingRvol,
} from '../../server/engines/vgmEngine.ts';
import type {
  InstitutionalDeal,
  MomentumHorizonId,
  Reg30Disclosure,
  RrgQuadrant,
  StockMfOwnership,
  StockRecord,
  VgmFactorFilterState,
} from '../types/market.ts';
import { isNiftyFnoTicker } from '../data/nseUniverses.ts';
import type { ScreenerSortKey } from './analytics.ts';
import { getDisplaySector, getStockPiotroskiScore } from './stockDisplay.ts';

export type PlaybookDirection = 'BULLISH' | 'BEARISH';

export type PlaybookCategory =
  | 'CORE_INVESTING'
  | 'SWING_CATALYST'
  | 'INTRADAY_MOMENTUM'
  | 'BEARISH_SHORT'
  | 'RISK_RADAR';

export const PLAYBOOK_HORIZON_TAG: Record<
  MomentumHorizonId,
  { short: string; label: string }
> = {
  canonical: { short: 'CAN', label: 'Canonical Composite Momentum' },
  longTerm: { short: 'LT', label: 'Long-Term (6M–12M) Momentum' },
  mediumTerm: { short: 'MT', label: 'Medium-Term (1M–3M) Momentum' },
  swing: { short: 'SW', label: 'Swing (2D–15D) Momentum' },
  intraday: { short: 'ID', label: 'Intraday (Session) Momentum' },
};

export interface PlaybookEvalContext {
  stockMfOwnership?: Record<string, StockMfOwnership>;
  sectorQuadrantMap?: Map<string, RrgQuadrant>;
  deals?: InstitutionalDeal[];
  disclosures?: Reg30Disclosure[];
  buyDealTickers?: Set<string>;
  sellDealTickers?: Set<string>;
  bullishReg30Tickers?: Set<string>;
  bearishReg30Tickers?: Set<string>;
}

export interface StrategyPlaybook {
  id: string;
  name: string;
  shortName: string;
  direction: PlaybookDirection;
  category: PlaybookCategory;
  momentumHorizon: MomentumHorizonId;
  defaultSortBy?: ScreenerSortKey;
  formulaBadge: string;
  rationale: string;
  /** When true, requires Daily/Weekly/Monthly Wilder RSI(14) hydration via /api/momentum/sync-dwm-rsi */
  requiresDwmRsiSync?: boolean;
  /** Optional VGM filter range patch applied when selected in the Screener */
  vgmRangePatch?: Partial<Pick<VgmFactorFilterState, 'vRange' | 'gRange' | 'mRange'>>;
  match: (stock: StockRecord, ctx: PlaybookEvalContext) => boolean;
  score: (stock: StockRecord, ctx: PlaybookEvalContext) => number;
}

function getFactors(s: StockRecord, horizon: MomentumHorizonId = 'canonical') {
  const f = extractStockVgmFactors(s, horizon);
  return {
    v: f.vScore ?? s.vgmBreakdown?.valuePercentile ?? 0,
    g: f.gScore ?? s.vgmBreakdown?.growthPercentile ?? 0,
    m: f.mScore,
    comp: f.compositeVgm ?? s.vgmScore ?? 0,
  };
}

function getBeneishZone(s: StockRecord): string {
  return (s.forensicProfile?.beneish?.zone ?? s.beneishRiskFlag ?? 'CLEAN').toUpperCase();
}

function getPctFrom52wHigh(s: StockRecord): number {
  if (!s.high52w || s.high52w <= 0 || !s.cmp) return 99;
  return ((s.high52w - s.cmp) / s.high52w) * 100;
}

function getPctAbove52wLow(s: StockRecord): number {
  if (!s.low52w || s.low52w <= 0 || !s.cmp) return 99;
  return ((s.cmp - s.low52w) / s.low52w) * 100;
}

function hasLiveIntradayFeed(s: StockRecord): boolean {
  return s.intradayFeedSource === 'YAHOO_REALTIME' || s.intradayFeedSource === 'BROKER_FYERS';
}

function getIntradayOpenReturnPct(s: StockRecord): number | null {
  if (typeof s.intradayOpen !== 'number' || s.intradayOpen <= 0 || !s.cmp) return null;
  return ((s.cmp - s.intradayOpen) / s.intradayOpen) * 100;
}

function getIntradayGapPct(s: StockRecord): number | null {
  if (
    typeof s.intradayOpen !== 'number' ||
    s.intradayOpen <= 0 ||
    typeof s.intradayPrevClose !== 'number' ||
    s.intradayPrevClose <= 0
  ) {
    return null;
  }
  return ((s.intradayOpen - s.intradayPrevClose) / s.intradayPrevClose) * 100;
}

function getIntradayRangePosition(s: StockRecord): number | null {
  if (
    typeof s.intradayHigh !== 'number' ||
    typeof s.intradayLow !== 'number' ||
    !s.cmp ||
    s.intradayHigh <= s.intradayLow
  ) {
    return null;
  }
  return Math.max(0, Math.min(1, (s.cmp - s.intradayLow) / (s.intradayHigh - s.intradayLow)));
}

function getIntradayRangePct(s: StockRecord): number | null {
  if (
    typeof s.intradayHigh !== 'number' ||
    typeof s.intradayLow !== 'number' ||
    s.intradayLow <= 0 ||
    s.intradayHigh <= s.intradayLow
  ) {
    return null;
  }
  return ((s.intradayHigh - s.intradayLow) / s.intradayLow) * 100;
}

function getOpenToLowWickPct(s: StockRecord): number | null {
  if (
    typeof s.intradayOpen !== 'number' ||
    s.intradayOpen <= 0 ||
    typeof s.intradayLow !== 'number' ||
    s.intradayLow <= 0
  ) {
    return null;
  }
  return Math.max(0, ((s.intradayOpen - s.intradayLow) / s.intradayOpen) * 100);
}

function getHighToOpenWickPct(s: StockRecord): number | null {
  if (
    typeof s.intradayOpen !== 'number' ||
    s.intradayOpen <= 0 ||
    typeof s.intradayHigh !== 'number' ||
    s.intradayHigh <= 0
  ) {
    return null;
  }
  return Math.max(0, ((s.intradayHigh - s.intradayOpen) / s.intradayOpen) * 100);
}

export function buildPlaybookContext(params: {
  stockMfOwnership?: Record<string, StockMfOwnership>;
  sectorQuadrantMap?: Map<string, RrgQuadrant>;
  deals?: InstitutionalDeal[];
  disclosures?: Reg30Disclosure[];
}): PlaybookEvalContext {
  const buyDealTickers = new Set<string>();
  const sellDealTickers = new Set<string>();
  for (const d of params.deals ?? []) {
    if (d.side === 'BUY') buyDealTickers.add(d.ticker.toUpperCase());
    else if (d.side === 'SELL') sellDealTickers.add(d.ticker.toUpperCase());
  }
  const bullishReg30Tickers = new Set<string>();
  const bearishReg30Tickers = new Set<string>();
  for (const r of params.disclosures ?? []) {
    if (r.impact === 'BEAT / POSITIVE') bullishReg30Tickers.add(r.ticker.toUpperCase());
    else if (r.impact === 'MISS / CAUTIOUS') bearishReg30Tickers.add(r.ticker.toUpperCase());
  }
  return {
    ...params,
    buyDealTickers,
    sellDealTickers,
    bullishReg30Tickers,
    bearishReg30Tickers,
  };
}

export const STRATEGY_PLAYBOOKS: StrategyPlaybook[] = [
  // =========================================================================
  // USER CORE THESIS & ADJACENT BAND (CANONICAL · BULLISH)
  // =========================================================================
  {
    id: '__smart_vgm_early_ignition',
    name: 'Early VGM Ignition (V≥60 · G≥60 · M:60–90)',
    shortName: 'Early VGM Ignition',
    direction: 'BULLISH',
    category: 'CORE_INVESTING',
    momentumHorizon: 'canonical',
    formulaBadge: 'V≥60 · G≥60 · M 60–90',
    rationale:
      'Reasonable GARP value + solid growth visibility where canonical momentum has just ignited (60–89) before reaching crowded 90+ territory.',
    vgmRangePatch: {
      vRange: { min: 60, max: null },
      gRange: { min: 60, max: null },
      mRange: { min: 60, max: 89.9 },
    },
    match: (s) => {
      const { v, g, m } = getFactors(s, 'canonical');
      return m !== null && v >= 60 && g >= 60 && m >= 60 && m < 90;
    },
    score: (s) => {
      const { v, g, m } = getFactors(s, 'canonical');
      const cleanBonus = getBeneishZone(s) === 'CLEAN' ? 6 : 0;
      const pioBonus = (getStockPiotroskiScore(s) ?? 0) >= 6 ? 4 : 0;
      return v * 0.35 + g * 0.35 + (m ?? 0) * 0.3 + cleanBonus + pioBonus;
    },
  },
  {
    id: '__smart_vgm_coiled_spring',
    name: 'Pre-Ignition Coiled Spring (V≥60 · G≥60 · M:35–60)',
    shortName: 'Coiled Spring (Pre-M)',
    direction: 'BULLISH',
    category: 'CORE_INVESTING',
    momentumHorizon: 'canonical',
    formulaBadge: 'V≥60 · G≥60 · M 35–60',
    rationale:
      'Deep-value high-growth setups coiling ahead of canonical momentum breakout (35–59) — ideal alert watchlist before ignition.',
    vgmRangePatch: {
      vRange: { min: 60, max: null },
      gRange: { min: 60, max: null },
      mRange: { min: 35, max: 59.9 },
    },
    match: (s) => {
      const { v, g, m } = getFactors(s, 'canonical');
      return m !== null && v >= 60 && g >= 60 && m >= 35 && m < 60;
    },
    score: (s) => {
      const { v, g, m } = getFactors(s, 'canonical');
      const dmaBonus = s.above200Dma ? 8 : 0;
      return v * 0.35 + g * 0.35 + (m ?? 0) * 0.2 + s.deliveryPct * 0.1 + dmaBonus;
    },
  },

  // =========================================================================
  // LONG-TERM & POSITIONAL CORE INVESTING PLAYBOOKS (LT / MT · BULLISH)
  // =========================================================================
  {
    id: '__smart_low_beta_compounders',
    name: 'Low-Beta Defensive Compounders',
    shortName: 'Low-Beta Compounders',
    direction: 'BULLISH',
    category: 'CORE_INVESTING',
    momentumHorizon: 'longTerm',
    formulaBadge: 'β≤0.90 · V≥60 · LT M 50–88 · >200D',
    rationale:
      'Capital-preservation compounders with low Nifty beta, strong ROCE, reasonable valuation, and intact 6M–12M long-term uptrend.',
    match: (s) => {
      const { v, m } = getFactors(s, 'longTerm');
      return (
        m !== null &&
        s.beta > 0 &&
        s.beta <= 0.9 &&
        v >= 60 &&
        s.rocePct >= 15 &&
        s.above200Dma &&
        m >= 50 &&
        m <= 88
      );
    },
    score: (s) => {
      const { v, comp } = getFactors(s, 'longTerm');
      return comp * 0.5 + v * 0.3 + s.dividendYieldPct * 6 + (1 - s.beta) * 20;
    },
  },
  {
    id: '__smart_quality_pullback',
    name: 'Quality Compounder Pullback (Stage-2 Dip)',
    shortName: 'Quality Stage-2 Dip',
    direction: 'BULLISH',
    category: 'CORE_INVESTING',
    momentumHorizon: 'longTerm',
    formulaBadge: '>200D · ROCE≥15% · LT M 55–88 · Dip',
    rationale:
      'High-ROCE, high-growth compounders with intact 6M–12M long-term leadership above 200-DMA experiencing a routine dip below 50-DMA or red 1M.',
    match: (s) => {
      const { g, m } = getFactors(s, 'longTerm');
      const pio = getStockPiotroskiScore(s) ?? 6;
      const isPullback = !s.above50Dma || s.change1mPct <= -2;
      return (
        m !== null &&
        s.above200Dma &&
        isPullback &&
        s.rocePct >= 15 &&
        g >= 65 &&
        pio >= 6 &&
        m >= 55 &&
        m <= 88
      );
    },
    score: (s) => {
      const { v, g, m } = getFactors(s, 'longTerm');
      return s.rocePct * 0.8 + g * 0.45 + v * 0.35 + (m ?? 0) * 0.2;
    },
  },
  {
    id: '__smart_deep_value_clean',
    name: 'Deep Value + Clean Forensics',
    shortName: 'Deep Value + Clean',
    direction: 'BULLISH',
    category: 'CORE_INVESTING',
    momentumHorizon: 'longTerm',
    formulaBadge: 'V A/B · Clean · Pio≥6 · LT Trend',
    rationale:
      'Value Grade A/B stocks passing Beneish M-Score clean check and Piotroski F-Score ≥ 6, ranked by structural 6M–12M long-term momentum.',
    match: (s) =>
      (s.vGrade === 'A' || s.vGrade === 'B') &&
      getBeneishZone(s) === 'CLEAN' &&
      (getStockPiotroskiScore(s) ?? 0) >= 6,
    score: (s) => {
      const { v, m, comp } = getFactors(s, 'longTerm');
      return comp * 0.45 + v * 0.35 + (m ?? 0) * 0.2;
    },
  },
  {
    id: '__smart_stealth_amfi',
    name: 'Stealth Institutional Accumulation',
    shortName: 'Stealth Inst. Buying',
    direction: 'BULLISH',
    category: 'CORE_INVESTING',
    momentumHorizon: 'mediumTerm',
    formulaBadge: 'V≥55 · G≥55 · MT M 40–78 · Del≥50%',
    rationale:
      'Domestic funds & high-delivery institutional buying accumulating while valuation stays reasonable and 1M–3M medium-term momentum remains uncrowded.',
    match: (s, ctx) => {
      const { v, g, m } = getFactors(s, 'mediumTerm');
      if (m === null || v < 55 || g < 55 || m < 40 || m > 78) return false;
      if (s.change1mPct < -8 || s.change1mPct > 15) return false;
      const mf = ctx.stockMfOwnership?.[s.ticker.toUpperCase()];
      if (mf) {
        const netBuyers = mf.newEntriesCount + mf.increasedCount > mf.reducedCount + mf.exitsCount;
        return mf.momChangeBps > 3 || netBuyers;
      }
      // Fallback before AMFI ownership hydrates: elevated BSE delivery + Stage-2 200-DMA trend
      return s.deliveryPct >= 50 && s.above200Dma;
    },
    score: (s, ctx) => {
      const { comp } = getFactors(s, 'mediumTerm');
      const mf = ctx.stockMfOwnership?.[s.ticker.toUpperCase()];
      const mfBoost = mf ? Math.min(35, mf.momChangeBps * 0.6 + (mf.newEntriesCount + mf.increasedCount) * 1.5) : 0;
      return comp + s.deliveryPct * 0.25 + mfBoost;
    },
  },
  {
    id: '__smart_rrg_laggard_catchup',
    name: 'RRG Sector Laggard Catch-Up',
    shortName: 'RRG Sector Catch-Up',
    direction: 'BULLISH',
    category: 'CORE_INVESTING',
    momentumHorizon: 'mediumTerm',
    formulaBadge: 'RRG Lead/Imp · V≥60 · G≥60 · MT M 45–80',
    rationale:
      'Reasonably valued, high-growth peers inside Leading or Improving RRG sectors whose 1M–3M medium-term trend has not yet reached crowded 80+ momentum.',
    match: (s, ctx) => {
      const { v, g, m } = getFactors(s, 'mediumTerm');
      if (m === null || v < 60 || g < 60 || m < 45 || m >= 80) return false;
      const sec = getDisplaySector(s);
      const quad = ctx.sectorQuadrantMap?.get(sec);
      if (quad) return quad === 'LEADING' || quad === 'IMPROVING';
      return s.above200Dma;
    },
    score: (s, ctx) => {
      const { v, g, m } = getFactors(s, 'mediumTerm');
      const quad = ctx.sectorQuadrantMap?.get(getDisplaySector(s));
      const quadBonus = quad === 'IMPROVING' ? 10 : quad === 'LEADING' ? 6 : 0;
      return v * 0.4 + g * 0.4 + (m ?? 0) * 0.2 + quadBonus;
    },
  },
  {
    id: '__smart_deep_value_turnaround',
    name: 'Deep Value Turnaround (Forensic Shield)',
    shortName: 'Deep Value Turnaround',
    direction: 'BULLISH',
    category: 'CORE_INVESTING',
    momentumHorizon: 'mediumTerm',
    formulaBadge: 'V≥72 · Pio≥6 · Clean · MT M 40–80',
    rationale:
      'Piotroski-verified deep value setups with zero/low pledge and clean Beneish M-Score beginning a 1M–3M medium-term turn above 50-DMA.',
    match: (s) => {
      const { v, m } = getFactors(s, 'mediumTerm');
      const pio = getStockPiotroskiScore(s) ?? 0;
      return (
        m !== null &&
        v >= 72 &&
        pio >= 6 &&
        getBeneishZone(s) === 'CLEAN' &&
        s.promoterPledgePct <= 2 &&
        s.above50Dma &&
        m >= 40 &&
        m <= 80
      );
    },
    score: (s) => {
      const { v, comp } = getFactors(s, 'mediumTerm');
      const pio = getStockPiotroskiScore(s) ?? 0;
      return v * 0.5 + comp * 0.3 + pio * 3;
    },
  },
  {
    id: '__smart_grade_a',
    name: 'VGM Grade A Leaders (Top 30)',
    shortName: 'VGM Grade A Leaders',
    direction: 'BULLISH',
    category: 'CORE_INVESTING',
    momentumHorizon: 'canonical',
    formulaBadge: 'VGM Grade A',
    rationale: 'Top-quintile composite Value, Growth, and Canonical Momentum institutional leaders.',
    match: (s) => s.vgmGrade === 'A',
    score: (s) => s.vgmScore,
  },

  // =========================================================================
  // MEDIUM-TERM CATALYSTS, TACTICAL SWING & HIGH-RVOL MOVERS (MT / SW · BULLISH)
  // =========================================================================
  {
    id: '__smart_pead_catalyst',
    name: 'Earnings Momentum & Catalyst Drift (PEAD)',
    shortName: 'PEAD Catalyst Drift',
    direction: 'BULLISH',
    category: 'SWING_CATALYST',
    momentumHorizon: 'mediumTerm',
    formulaBadge: 'EPS≥15% / Reg30+ · G≥60 · MT M 55–88',
    rationale:
      'Post-earnings 1M–3M medium-term drift & fresh bullish Reg-30 / bulk-buy catalysts backed by upward EPS revisions or 15%+ EPS growth.',
    match: (s, ctx) => {
      const { g, m } = getFactors(s, 'mediumTerm');
      if (m === null) return false;
      const u = s.ticker.toUpperCase();
      const hasCatalyst =
        s.epsRevisionTrendPct > 0 ||
        Boolean(ctx.bullishReg30Tickers?.has(u)) ||
        Boolean(ctx.buyDealTickers?.has(u)) ||
        (s.epsGrowthPct >= 15 && s.change1mPct >= 2 && s.above50Dma);
      return hasCatalyst && g >= 60 && m >= 55 && m < 88 && s.deliveryPct >= 45;
    },
    score: (s, ctx) => {
      const { g, m } = getFactors(s, 'mediumTerm');
      const u = s.ticker.toUpperCase();
      const catBoost =
        (ctx.bullishReg30Tickers?.has(u) ? 12 : 0) +
        (ctx.buyDealTickers?.has(u) ? 12 : 0) +
        Math.max(0, s.epsRevisionTrendPct) * 2;
      return g * 0.45 + (m ?? 0) * 0.35 + s.deliveryPct * 0.2 + catBoost;
    },
  },
  {
    id: '__smart_insider_mf_double',
    name: 'Insider / Block + Institutional Conviction',
    shortName: 'Insider + Inst. Conviction',
    direction: 'BULLISH',
    category: 'SWING_CATALYST',
    momentumHorizon: 'mediumTerm',
    formulaBadge: 'Bulk/Promoter/FII · MT M<88 · V≥55',
    rationale:
      'Smart-money footprint combining institutional bulk/block buying or high promoter/FII skin-in-game with uncrowded medium-term momentum.',
    match: (s, ctx) => {
      const { v, m } = getFactors(s, 'mediumTerm');
      if (m === null || v < 55 || m >= 88) return false;
      const u = s.ticker.toUpperCase();
      const mf = ctx.stockMfOwnership?.[u];
      const hasDeal = Boolean(ctx.buyDealTickers?.has(u));
      const hasMfBuy = mf
        ? mf.momChangeBps > 0 || mf.newEntriesCount + mf.increasedCount > mf.reducedCount + mf.exitsCount
        : false;
      if (hasDeal && (hasMfBuy || s.mfHoldingPct >= 3 || s.deliveryPct >= 40)) return true;
      if (hasMfBuy && s.promoterHoldingPct >= 45 && s.promoterPledgePct <= 2 && s.deliveryPct >= 45) {
        return true;
      }
      return (
        s.above200Dma &&
        s.deliveryPct >= 45 &&
        s.promoterPledgePct <= 2 &&
        (s.promoterHoldingPct >= 50 || s.fiiHoldingPct >= 15)
      );
    },
    score: (s, ctx) => {
      const { comp } = getFactors(s, 'mediumTerm');
      const u = s.ticker.toUpperCase();
      const dealBonus = ctx.buyDealTickers?.has(u) ? 30 : 0;
      const mf = ctx.stockMfOwnership?.[u];
      const mfBonus = mf ? Math.max(0, mf.momChangeBps) * 0.5 : 0;
      return comp + dealBonus + mfBonus;
    },
  },
  {
    id: '__smart_vcp_hi_deliv',
    name: 'VCP Squeeze + High-Delivery Breakout',
    shortName: 'VCP + High Delivery',
    direction: 'BULLISH',
    category: 'SWING_CATALYST',
    momentumHorizon: 'swing',
    formulaBadge: 'V≥35 · G≥55 · SW M 60–90 · Near 52W',
    rationale:
      'Stage-2 leaders coiling within 15% of 52-week highs breaking out on 2D–15D swing momentum (60–89) with institutional delivery ≥ 40%.',
    match: (s) => {
      const { v, g, m } = getFactors(s, 'swing');
      return (
        m !== null &&
        v >= 35 &&
        g >= 55 &&
        m >= 60 &&
        m < 90 &&
        s.above50Dma &&
        s.above200Dma &&
        s.deliveryPct >= 40 &&
        getPctFrom52wHigh(s) <= 15
      );
    },
    score: (s) => {
      const { comp, m } = getFactors(s, 'swing');
      const proximityBonus = Math.max(0, 15 - getPctFrom52wHigh(s)) * 2;
      return comp * 0.45 + (m ?? 0) * 0.35 + s.deliveryPct * 0.25 + proximityBonus;
    },
  },
  {
    id: '__smart_hi_deliv_breakout',
    name: 'High-Delivery Breakouts',
    shortName: 'High-Delivery Breakouts',
    direction: 'BULLISH',
    category: 'SWING_CATALYST',
    momentumHorizon: 'swing',
    formulaBadge: '>200D · SW M≥55 · Del≥50%',
    rationale: 'Stocks above 200-DMA advancing with 2D–15D swing momentum ≥ 55 and institutional delivery ≥ 50%.',
    match: (s) => {
      const { m } = getFactors(s, 'swing');
      return m !== null && m >= 55 && s.above200Dma && s.deliveryPct >= 50 && s.change1mPct > 0;
    },
    score: (s) => {
      const { comp, m } = getFactors(s, 'swing');
      return comp * 0.35 + (m ?? 0) * 0.35 + s.deliveryPct * 0.3;
    },
  },
  {
    id: '__smart_swing_rvol_movers',
    name: 'Swing High-RVol Movers (2D–15D · RVol ≥ 1.5x)',
    shortName: 'Swing High-RVol Movers',
    direction: 'BULLISH',
    category: 'SWING_CATALYST',
    momentumHorizon: 'swing',
    defaultSortBy: 'swingRvol',
    formulaBadge: 'SW M≥65 · RVol≥1.5x · +Move',
    rationale:
      'Swing momentum leaders (2D–15D) expanding on ≥ 1.5x relative volume vs 20-day average with active positive multi-day price expansion.',
    vgmRangePatch: {
      vRange: { min: null, max: null },
      gRange: { min: null, max: null },
      mRange: { min: 65, max: null },
    },
    match: (s) => {
      const { m } = getFactors(s, 'swing');
      const rvol = getStockSwingRvol(s);
      if (m === null || m < 65 || rvol === null || rvol < 1.5) return false;
      const trendOk =
        s.above50Dma ||
        (typeof s.swingEma20 === 'number' && s.swingEma20 > 0 && s.cmp > s.swingEma20);
      const moveOk =
        (typeof s.change5dPct === 'number' ? s.change5dPct >= 2 : s.change1mPct >= 3) ||
        s.change1dPct >= 1.5;
      return trendOk && moveOk;
    },
    score: (s) => {
      const { m } = getFactors(s, 'swing');
      const rvol = getStockSwingRvol(s) ?? 0;
      const move = typeof s.change5dPct === 'number' ? s.change5dPct : s.change1mPct * 0.4;
      return (m ?? 0) * 0.5 + Math.min(5, rvol) * 12 + Math.max(0, move);
    },
  },
  {
    id: '__smart_turtle_55d',
    name: '55-Day Turtle Breakout (Channel High + RVol)',
    shortName: '55D Turtle Breakout',
    direction: 'BULLISH',
    category: 'SWING_CATALYST',
    momentumHorizon: 'mediumTerm',
    defaultSortBy: 'swingRvol',
    formulaBadge: '>55D High · >200D · RVol≥1.5x',
    rationale:
      'Classic Turtle 55-day channel breakout above the trailing 55-session closing high on ≥ 1.5x volume (or ≥ 45% delivery) inside a Stage-2 (>200-DMA) uptrend.',
    vgmRangePatch: {
      vRange: { min: null, max: null },
      gRange: { min: null, max: null },
      mRange: { min: 60, max: null },
    },
    match: (s) => {
      const { m } = getFactors(s, 'mediumTerm');
      if (m === null || m < 60 || !s.above200Dma) return false;
      const hist = s.priceHistory;
      if (!Array.isArray(hist) || hist.length < 30) return false;
      const lookback = hist.slice(-56, -1);
      if (lookback.length < 20) return false;
      const high55 = Math.max(...lookback.map((p) => p.close));
      if (s.cmp < high55 * 0.998) return false;
      const rvol = getStockSwingRvol(s) ?? 0;
      return rvol >= 1.5 || s.deliveryPct >= 45;
    },
    score: (s) => {
      const { m } = getFactors(s, 'mediumTerm');
      const rvol = getStockSwingRvol(s) ?? 1;
      return (m ?? 0) * 0.6 + Math.min(4, rvol) * 10 + Math.max(0, s.change1dPct) * 2;
    },
  },
  {
    id: '__smart_ema20_pullback',
    name: '20-EMA Swing Pullback (Stage-2 Dip Reset)',
    shortName: '20-EMA Pullback',
    direction: 'BULLISH',
    category: 'SWING_CATALYST',
    momentumHorizon: 'swing',
    defaultSortBy: 'vgmScore',
    formulaBadge: '>200D & >50D · Near 20EMA (±2%) · RSI 40–60',
    rationale:
      'High-probability swing continuation: Stage-2 leaders above 50/200-DMA pulling back cleanly to within ±2% of their 20-EMA with RSI resetting into 40–60.',
    vgmRangePatch: {
      vRange: { min: 35, max: null },
      gRange: { min: 45, max: null },
      mRange: { min: 50, max: null },
    },
    match: (s) => {
      if (!s.above200Dma || !s.above50Dma) return false;
      const ema20 = s.swingEma20;
      if (typeof ema20 !== 'number' || ema20 <= 0) return false;
      const distPct = Math.abs(((s.cmp - ema20) / ema20) * 100);
      if (distPct > 2.2) return false;
      const rsi = s.swingRsi14 ?? 50;
      return rsi >= 40 && rsi <= 62;
    },
    score: (s) => {
      const ema20 = s.swingEma20 || s.cmp;
      const tightness = Math.max(0, 2.5 - Math.abs(((s.cmp - ema20) / ema20) * 100)) * 12;
      return s.vgmScore * 0.6 + tightness + (s.deliveryPct ?? 0) * 0.2;
    },
  },

  // =========================================================================
  // INTRADAY MOMENTUM & LIVE RVOL MOVERS (ID · BULLISH — ZERO HALLUCINATION)
  // =========================================================================
  {
    id: '__smart_intraday_rvol_movers',
    name: 'Intraday High-RVol Movers (Live Session · RVol ≥ 1.5x)',
    shortName: 'Intraday High-RVol Movers',
    direction: 'BULLISH',
    category: 'INTRADAY_MOMENTUM',
    momentumHorizon: 'intraday',
    defaultSortBy: 'intradayRvol',
    formulaBadge: 'ID M≥60 · Live RVol≥1.5x · +Move',
    rationale:
      'Strict zero-hallucination bullish intraday movers: only stocks with verified Yahoo Real-Time or Fyers live quotes, session RVol ≥ 1.5x vs 10D avg, Intraday Momentum ≥ 60, and positive session gain.',
    vgmRangePatch: {
      vRange: { min: null, max: null },
      gRange: { min: null, max: null },
      mRange: { min: 60, max: null },
    },
    match: (s) => {
      if (!hasLiveIntradayFeed(s)) return false;
      const { m } = getFactors(s, 'intraday');
      const rvol = getStockIntradayRvol(s);
      if (m === null || m < 60 || rvol === null || rvol < 1.5) return false;
      const openRet = getIntradayOpenReturnPct(s);
      return s.change1dPct >= 1.0 || (openRet !== null && openRet >= 1.0);
    },
    score: (s) => {
      const { m } = getFactors(s, 'intraday');
      const rvol = getStockIntradayRvol(s) ?? 0;
      return (m ?? 0) * 0.55 + Math.min(5, rvol) * 10 + Math.max(0, s.change1dPct) * 2;
    },
  },
  {
    id: '__smart_intraday_open_low_drive',
    name: 'Open = Low Bullish Drive (ORB Long)',
    shortName: 'Open = Low Drive',
    direction: 'BULLISH',
    category: 'INTRADAY_MOMENTUM',
    momentumHorizon: 'intraday',
    defaultSortBy: 'intradayRvol',
    formulaBadge: 'Open≈Low · +Open≥1% · Top 30% Range',
    rationale:
      'Classic NSE institutional open-drive buyer scanner: verified live quotes where session Open is within 0.35% of Day Low, price expanded ≥ +1% above Open, and holds in the top 30% of intraday range.',
    vgmRangePatch: {
      vRange: { min: null, max: null },
      gRange: { min: null, max: null },
      mRange: { min: 55, max: null },
    },
    match: (s) => {
      if (!hasLiveIntradayFeed(s)) return false;
      const { m } = getFactors(s, 'intraday');
      const wickPct = getOpenToLowWickPct(s);
      const openRet = getIntradayOpenReturnPct(s);
      const rangePos = getIntradayRangePosition(s);
      if (m === null || m < 55 || wickPct === null || openRet === null || rangePos === null) {
        return false;
      }
      return wickPct <= 0.35 && openRet >= 1.0 && rangePos >= 0.7;
    },
    score: (s) => {
      const { m } = getFactors(s, 'intraday');
      const openRet = getIntradayOpenReturnPct(s) ?? 0;
      const wickPct = getOpenToLowWickPct(s) ?? 0.35;
      const rvol = getStockIntradayRvol(s) ?? 1;
      return (m ?? 0) * 0.45 + openRet * 6 + (0.4 - wickPct) * 25 + Math.min(4, rvol) * 6;
    },
  },
  {
    id: '__smart_intraday_gap_up_go',
    name: 'Gap-Up & Go Continuation (Intraday Long)',
    shortName: 'Gap-Up & Go',
    direction: 'BULLISH',
    category: 'INTRADAY_MOMENTUM',
    momentumHorizon: 'intraday',
    defaultSortBy: 'intradayRvol',
    formulaBadge: 'Gap≥+1% · >Open · RVol≥1.2x',
    rationale:
      'Stocks gapping up ≥ +1% at 9:15 AM open that refuse to fade — extending further above Open with ≥ 1.2x session RVol and holding upper 40% of today’s range.',
    vgmRangePatch: {
      vRange: { min: null, max: null },
      gRange: { min: null, max: null },
      mRange: { min: 55, max: null },
    },
    match: (s) => {
      if (!hasLiveIntradayFeed(s)) return false;
      const { m } = getFactors(s, 'intraday');
      const gapPct = getIntradayGapPct(s);
      const openRet = getIntradayOpenReturnPct(s);
      const rangePos = getIntradayRangePosition(s);
      const rvol = getStockIntradayRvol(s);
      if (
        m === null ||
        m < 55 ||
        gapPct === null ||
        openRet === null ||
        rangePos === null ||
        rvol === null
      ) {
        return false;
      }
      return gapPct >= 1.0 && openRet >= 0.35 && rangePos >= 0.6 && rvol >= 1.2;
    },
    score: (s) => {
      const { m } = getFactors(s, 'intraday');
      const gapPct = getIntradayGapPct(s) ?? 0;
      const openRet = getIntradayOpenReturnPct(s) ?? 0;
      const rvol = getStockIntradayRvol(s) ?? 0;
      return (m ?? 0) * 0.45 + Math.min(6, gapPct) * 4 + openRet * 6 + Math.min(5, rvol) * 7;
    },
  },
  {
    id: '__smart_intraday_gap_down_reversal',
    name: 'Gap-Down V-Reversal / Short Trap (Intraday Long)',
    shortName: 'Gap-Down V-Reversal',
    direction: 'BULLISH',
    category: 'INTRADAY_MOMENTUM',
    momentumHorizon: 'intraday',
    defaultSortBy: 'intradayRvol',
    formulaBadge: 'Gap≤−0.75% · +Open≥1% · Reclaiming',
    rationale:
      'Institutional dip-buying & trapped-shorts squeeze scanner: stocks that gapped down ≥ 0.75% vs previous close, then reversed sharply ≥ +1% above today’s Open into the top 35% of session range.',
    vgmRangePatch: {
      vRange: { min: null, max: null },
      gRange: { min: null, max: null },
      mRange: { min: 50, max: null },
    },
    match: (s) => {
      if (!hasLiveIntradayFeed(s)) return false;
      const gapPct = getIntradayGapPct(s);
      const openRet = getIntradayOpenReturnPct(s);
      const rangePos = getIntradayRangePosition(s);
      if (gapPct === null || openRet === null || rangePos === null) return false;
      return gapPct <= -0.75 && openRet >= 1.0 && rangePos >= 0.65;
    },
    score: (s) => {
      const gapPct = getIntradayGapPct(s) ?? 0;
      const openRet = getIntradayOpenReturnPct(s) ?? 0;
      const rvol = getStockIntradayRvol(s) ?? 1;
      const rangePos = getIntradayRangePosition(s) ?? 0.5;
      return openRet * 10 + Math.abs(Math.min(0, gapPct)) * 4 + rangePos * 20 + Math.min(4, rvol) * 5;
    },
  },
  {
    id: '__smart_intraday_day_high_vwap_breakout',
    name: 'Day-High & VWAP Breakout Leaders (Intraday Long)',
    shortName: 'Day-High VWAP Breakout',
    direction: 'BULLISH',
    category: 'INTRADAY_MOMENTUM',
    momentumHorizon: 'intraday',
    defaultSortBy: 'intradayRvol',
    formulaBadge: 'Top 12% Range · >VWAP · >50D · ID M≥65',
    rationale:
      'Mid-session & afternoon momentum continuation: stocks pinned in the top 12% of today’s range (≥1.5% day expansion), trading above session VWAP and 50-DMA with Intraday Momentum ≥ 65.',
    vgmRangePatch: {
      vRange: { min: null, max: null },
      gRange: { min: null, max: null },
      mRange: { min: 65, max: null },
    },
    match: (s) => {
      if (!hasLiveIntradayFeed(s)) return false;
      const { m } = getFactors(s, 'intraday');
      const rangePos = getIntradayRangePosition(s);
      const rangePct = getIntradayRangePct(s);
      const openRet = getIntradayOpenReturnPct(s);
      if (m === null || m < 65 || rangePos === null || rangePct === null) return false;
      const vwapOk =
        typeof s.intradayVwap === 'number' && s.intradayVwap > 0
          ? s.cmp >= s.intradayVwap
          : (openRet ?? 0) >= 1.2;
      return s.above50Dma && rangePos >= 0.88 && rangePct >= 1.5 && vwapOk;
    },
    score: (s) => {
      const { m } = getFactors(s, 'intraday');
      const rangePos = getIntradayRangePosition(s) ?? 0;
      const rangePct = getIntradayRangePct(s) ?? 0;
      const rvol = getStockIntradayRvol(s) ?? 1;
      return (m ?? 0) * 0.5 + rangePos * 25 + Math.min(8, rangePct) * 3 + Math.min(4, rvol) * 6;
    },
  },

  // =========================================================================
  // BEARISH / SHORT-SIDE PLAYBOOKS (LT · MT · SWING · INTRADAY · RISK RADAR)
  // =========================================================================
  {
    id: '__smart_bear_stage4_breakdown',
    name: 'Stage-4 Structural Breakdown (LT Short)',
    shortName: 'Stage-4 Breakdown',
    direction: 'BEARISH',
    category: 'BEARISH_SHORT',
    momentumHorizon: 'longTerm',
    formulaBadge: '<200D · <50D · LT M≤35 · Near 52W Low',
    rationale:
      'Persistent Stage-4 downtrend below both 200-DMA and 50-DMA with bottom-tier 6M–12M long-term momentum (≤35), negative 3M trend, and trading within 22% of 52-week lows.',
    vgmRangePatch: {
      vRange: { min: null, max: null },
      gRange: { min: null, max: null },
      mRange: { min: null, max: 35 },
    },
    match: (s) => {
      const { m } = getFactors(s, 'longTerm');
      return (
        m !== null &&
        m <= 35 &&
        !s.above200Dma &&
        !s.above50Dma &&
        s.change3mPct <= -5 &&
        getPctAbove52wLow(s) <= 22
      );
    },
    score: (s) => {
      const { g, m } = getFactors(s, 'longTerm');
      const lowProxBonus = Math.max(0, 22 - getPctAbove52wLow(s)) * 1.2;
      return (
        (100 - (m ?? 50)) * 0.45 +
        Math.min(40, Math.abs(Math.min(0, s.change3mPct))) * 1.1 +
        (100 - g) * 0.25 +
        lowProxBonus
      );
    },
  },
  {
    id: '__smart_bear_rrg_lagging_fade',
    name: 'RRG Lagging Sector Breakdown (MT Short)',
    shortName: 'RRG Lagging Short',
    direction: 'BEARISH',
    category: 'BEARISH_SHORT',
    momentumHorizon: 'mediumTerm',
    formulaBadge: 'RRG Lag/Weak · MT M≤35 · <50D',
    rationale:
      'Weak 1M–3M medium-term laggards (MT M ≤ 35) below 50-DMA inside Lagging or Weakening RRG sectors — avoids deep-value bounce traps by screening out top-tier valuation.',
    vgmRangePatch: {
      vRange: { min: null, max: null },
      gRange: { min: null, max: null },
      mRange: { min: null, max: 35 },
    },
    match: (s, ctx) => {
      const { v, g, m } = getFactors(s, 'mediumTerm');
      if (m === null || m > 35 || s.above50Dma || s.change1mPct > -3) return false;
      if (v > 65 && g > 65) return false;
      const sec = getDisplaySector(s);
      const quad = ctx.sectorQuadrantMap?.get(sec);
      if (quad) return quad === 'LAGGING' || quad === 'WEAKENING';
      return !s.above200Dma;
    },
    score: (s, ctx) => {
      const { comp, m } = getFactors(s, 'mediumTerm');
      const quad = ctx.sectorQuadrantMap?.get(getDisplaySector(s));
      const quadBonus = quad === 'LAGGING' ? 12 : quad === 'WEAKENING' ? 6 : 0;
      return (
        (100 - (m ?? 50)) * 0.45 +
        Math.min(35, Math.abs(Math.min(0, s.change1mPct))) * 1.3 +
        (100 - comp) * 0.2 +
        quadBonus
      );
    },
  },
  {
    id: '__smart_bear_inst_distribution',
    name: 'Institutional Distribution & Earnings Miss (MT Short)',
    shortName: 'Inst. Distribution',
    direction: 'BEARISH',
    category: 'BEARISH_SHORT',
    momentumHorizon: 'mediumTerm',
    formulaBadge: 'Sell Deal / MF Exit / Reg30− · MT M≤40',
    rationale:
      'Smart-money exit footprint combining bulk/block sell deals, MF ownership reduction, bearish Reg-30 misses, or negative EPS revisions with broken 50-DMA and MT Momentum ≤ 40.',
    vgmRangePatch: {
      vRange: { min: null, max: null },
      gRange: { min: null, max: null },
      mRange: { min: null, max: 40 },
    },
    match: (s, ctx) => {
      const { m } = getFactors(s, 'mediumTerm');
      if (m === null || m > 40 || s.above50Dma) return false;
      const u = s.ticker.toUpperCase();
      const mf = ctx.stockMfOwnership?.[u];
      const hasSellDeal = Boolean(ctx.sellDealTickers?.has(u));
      const hasBearReg30 = Boolean(ctx.bearishReg30Tickers?.has(u));
      const hasMfExit = mf
        ? mf.momChangeBps < -3 || mf.exitsCount + mf.reducedCount > mf.newEntriesCount + mf.increasedCount
        : false;
      const hasEarningsSlip =
        s.epsRevisionTrendPct < 0 || (s.epsGrowthPct < 0 && s.change1mPct <= -4 && s.deliveryPct >= 45);
      return hasSellDeal || hasBearReg30 || hasMfExit || hasEarningsSlip;
    },
    score: (s, ctx) => {
      const { m } = getFactors(s, 'mediumTerm');
      const u = s.ticker.toUpperCase();
      const mf = ctx.stockMfOwnership?.[u];
      const dealBonus = ctx.sellDealTickers?.has(u) ? 25 : 0;
      const regBonus = ctx.bearishReg30Tickers?.has(u) ? 18 : 0;
      const mfBonus = mf && mf.momChangeBps < 0 ? Math.min(22, Math.abs(mf.momChangeBps) * 0.6) : 0;
      return (
        (100 - (m ?? 50)) * 0.4 +
        dealBonus +
        regBonus +
        mfBonus +
        Math.abs(Math.min(0, s.change1mPct))
      );
    },
  },
  {
    id: '__smart_bear_dead_cat_bounce',
    name: 'Bearish Rally Rejection / Dead-Cat Fade (Swing Short)',
    shortName: 'Bearish Rally Fade',
    direction: 'BEARISH',
    category: 'BEARISH_SHORT',
    momentumHorizon: 'swing',
    formulaBadge: '<200D · LT M≤42 · SW Fade · Red Turn',
    rationale:
      'Stocks locked in a primary downtrend below 200-DMA (LT M ≤ 42) rolling over after a weak bounce or failing beneath 50-DMA / 20-EMA — tactical swing short entry zone.',
    vgmRangePatch: {
      vRange: { min: null, max: null },
      gRange: { min: null, max: null },
      mRange: { min: null, max: 55 },
    },
    match: (s) => {
      const lt = getFactors(s, 'longTerm');
      const sw = getFactors(s, 'swing');
      if (lt.m === null || sw.m === null) return false;
      if (s.above200Dma || s.above50Dma || lt.m > 42) return false;
      const rsiOk = typeof s.swingRsi14 === 'number' ? s.swingRsi14 <= 56 : true;
      const bouncedThenRejected =
        typeof s.change5dPct === 'number' && s.change5dPct >= 1.0 && s.change1dPct <= -0.5;
      const emaRejection =
        typeof s.swingEma20 === 'number' && s.swingEma20 > 0
          ? s.cmp <= s.swingEma20 * 1.015 && s.change1dPct < 0 && s.change1mPct <= -2
          : s.change1dPct <= -0.8 && s.change1mPct <= -3;
      return sw.m >= 12 && sw.m <= 55 && rsiOk && (bouncedThenRejected || emaRejection);
    },
    score: (s) => {
      const lt = getFactors(s, 'longTerm');
      const sw = getFactors(s, 'swing');
      return (
        (100 - (lt.m ?? 50)) * 0.4 +
        (100 - (sw.m ?? 50)) * 0.3 +
        Math.abs(Math.min(0, s.change1dPct)) * 5 +
        (100 - lt.g) * 0.2
      );
    },
  },
  {
    id: '__smart_bear_swing_rvol_breakdown',
    name: 'Swing High-RVol Breakdowns (2D–15D · RVol ≥ 1.5x)',
    shortName: 'Swing High-RVol Breakdowns',
    direction: 'BEARISH',
    category: 'BEARISH_SHORT',
    momentumHorizon: 'swing',
    defaultSortBy: 'swingRvol',
    formulaBadge: 'SW M≤35 · RVol≥1.5x · −Move',
    rationale:
      'Bearish mirror of Swing High-RVol Movers: stocks breaking down on ≥ 1.5x relative volume vs 20-day average with weak Swing Momentum (≤35) and active multi-day price decline.',
    vgmRangePatch: {
      vRange: { min: null, max: null },
      gRange: { min: null, max: null },
      mRange: { min: null, max: 35 },
    },
    match: (s) => {
      const { m } = getFactors(s, 'swing');
      const rvol = getStockSwingRvol(s);
      if (m === null || m > 35 || rvol === null || rvol < 1.5) return false;
      const belowTrend =
        !s.above50Dma ||
        (typeof s.swingEma20 === 'number' && s.swingEma20 > 0 && s.cmp < s.swingEma20);
      const dropOk =
        (typeof s.change5dPct === 'number' ? s.change5dPct <= -2 : s.change1mPct <= -3) ||
        s.change1dPct <= -1.5;
      return belowTrend && dropOk;
    },
    score: (s) => {
      const { m } = getFactors(s, 'swing');
      const rvol = getStockSwingRvol(s) ?? 0;
      const drop = typeof s.change5dPct === 'number' ? s.change5dPct : s.change1mPct * 0.4;
      return (100 - (m ?? 50)) * 0.5 + Math.min(5, rvol) * 12 + Math.abs(Math.min(0, drop));
    },
  },
  {
    id: '__smart_bear_gfs_dwm',
    name: 'GFS Bearish DWM (Chartink · F&O Swing Short)',
    shortName: 'GFS Bearish DWM',
    direction: 'BEARISH',
    category: 'BEARISH_SHORT',
    momentumHorizon: 'swing',
    requiresDwmRsiSync: true,
    formulaBadge: 'F&O · D-RSI 36–42 · W≤40 · M≤40',
    rationale:
      'Exact Chartink GFS Bearish DWM (Grandfather-Father-Son) Futures scanner: NSE F&O stocks where Monthly RSI(14) ≤ 40 and Weekly RSI(14) ≤ 40 confirm macro downtrend while Daily RSI(14) sits strictly between 36 and 42 for swing short continuation.',
    vgmRangePatch: {
      vRange: { min: null, max: null },
      gRange: { min: null, max: null },
      mRange: { min: null, max: null },
    },
    match: (s) => {
      if (!isNiftyFnoTicker(s.ticker)) return false;
      const dRsi = s.swingRsi14;
      const wRsi = s.weeklyRsi14;
      const mRsi = s.monthlyRsi14;
      if (
        typeof dRsi !== 'number' ||
        typeof wRsi !== 'number' ||
        typeof mRsi !== 'number' ||
        !Number.isFinite(dRsi) ||
        !Number.isFinite(wRsi) ||
        !Number.isFinite(mRsi)
      ) {
        return false;
      }
      return dRsi > 36 && dRsi < 42 && wRsi <= 40 && mRsi <= 40;
    },
    score: (s) => {
      const dRsi = typeof s.swingRsi14 === 'number' ? s.swingRsi14 : 39;
      const wRsi = typeof s.weeklyRsi14 === 'number' ? s.weeklyRsi14 : 40;
      const mRsi = typeof s.monthlyRsi14 === 'number' ? s.monthlyRsi14 : 40;
      const { m } = getFactors(s, 'swing');
      // Deeper macro weakness (lower Monthly & Weekly RSI) + closer to 40 resistance breakdown band ranks highest
      const macroWeakness = (40 - mRsi) * 1.4 + (40 - wRsi) * 1.2;
      const dailyZoneTightness = 12 - Math.abs(dRsi - 39) * 2;
      const swingWeakBonus = m !== null ? (100 - m) * 0.25 : 0;
      return 50 + macroWeakness + dailyZoneTightness + swingWeakBonus;
    },
  },
  {
    id: '__smart_bear_intraday_rvol_selloff',
    name: 'Intraday High-RVol Sell-Offs (Live Session · RVol ≥ 1.5x)',
    shortName: 'Intraday High-RVol Sell-Offs',
    direction: 'BEARISH',
    category: 'BEARISH_SHORT',
    momentumHorizon: 'intraday',
    defaultSortBy: 'intradayRvol',
    formulaBadge: 'ID M≤40 · Live RVol≥1.5x · −Move',
    rationale:
      'Strict zero-hallucination bearish intraday breakdown movers: only stocks with verified Yahoo Real-Time or Fyers live quotes, session RVol ≥ 1.5x vs 10D avg, Intraday Momentum ≤ 40, and active negative session drop.',
    vgmRangePatch: {
      vRange: { min: null, max: null },
      gRange: { min: null, max: null },
      mRange: { min: null, max: 40 },
    },
    match: (s) => {
      if (!hasLiveIntradayFeed(s)) return false;
      const { m } = getFactors(s, 'intraday');
      const rvol = getStockIntradayRvol(s);
      if (m === null || m > 40 || rvol === null || rvol < 1.5) return false;
      const openRet = getIntradayOpenReturnPct(s);
      return s.change1dPct <= -1.0 || (openRet !== null && openRet <= -1.0);
    },
    score: (s) => {
      const { m } = getFactors(s, 'intraday');
      const rvol = getStockIntradayRvol(s) ?? 0;
      const openRet = getIntradayOpenReturnPct(s) ?? 0;
      const dropMag = Math.max(Math.abs(Math.min(0, s.change1dPct)), Math.abs(Math.min(0, openRet)));
      return (100 - (m ?? 50)) * 0.55 + Math.min(5, rvol) * 10 + dropMag * 2;
    },
  },
  {
    id: '__smart_bear_intraday_open_high_rejection',
    name: 'Open = High Bearish Drive (ORB Short)',
    shortName: 'Open = High Short',
    direction: 'BEARISH',
    category: 'BEARISH_SHORT',
    momentumHorizon: 'intraday',
    defaultSortBy: 'intradayRvol',
    formulaBadge: 'Open≈High · −Open≤−1% · Bottom 30% Range',
    rationale:
      'Classic NSE institutional open-drive seller scanner: verified live quotes where session Open is within 0.35% of Day High, price sold off ≥ 1% below Open, and stays pinned in bottom 30% of range.',
    vgmRangePatch: {
      vRange: { min: null, max: null },
      gRange: { min: null, max: null },
      mRange: { min: null, max: 45 },
    },
    match: (s) => {
      if (!hasLiveIntradayFeed(s)) return false;
      const { m } = getFactors(s, 'intraday');
      const wickPct = getHighToOpenWickPct(s);
      const openRet = getIntradayOpenReturnPct(s);
      const rangePos = getIntradayRangePosition(s);
      if (m === null || m > 45 || wickPct === null || openRet === null || rangePos === null) {
        return false;
      }
      return wickPct <= 0.35 && openRet <= -1.0 && rangePos <= 0.3;
    },
    score: (s) => {
      const { m } = getFactors(s, 'intraday');
      const openRet = getIntradayOpenReturnPct(s) ?? 0;
      const wickPct = getHighToOpenWickPct(s) ?? 0.35;
      const rvol = getStockIntradayRvol(s) ?? 1;
      return (
        (100 - (m ?? 50)) * 0.45 +
        Math.abs(Math.min(0, openRet)) * 6 +
        (0.4 - wickPct) * 25 +
        Math.min(4, rvol) * 6
      );
    },
  },
  {
    id: '__smart_bear_intraday_gap_up_fade',
    name: 'Gap-Up Fade / Long Trap (Intraday Short)',
    shortName: 'Gap-Up Fade Short',
    direction: 'BEARISH',
    category: 'BEARISH_SHORT',
    momentumHorizon: 'intraday',
    defaultSortBy: 'intradayRvol',
    formulaBadge: 'Gap≥+0.75% · −Open≤−1% · Fading',
    rationale:
      'Trapped breakout-buyer fade scanner: stocks that gapped up ≥ +0.75% vs previous close at 9:15 AM, then reversed ≥ 1% below today’s Open into the bottom 35% of session range.',
    vgmRangePatch: {
      vRange: { min: null, max: null },
      gRange: { min: null, max: null },
      mRange: { min: null, max: 50 },
    },
    match: (s) => {
      if (!hasLiveIntradayFeed(s)) return false;
      const gapPct = getIntradayGapPct(s);
      const openRet = getIntradayOpenReturnPct(s);
      const rangePos = getIntradayRangePosition(s);
      if (gapPct === null || openRet === null || rangePos === null) return false;
      return gapPct >= 0.75 && openRet <= -1.0 && rangePos <= 0.35;
    },
    score: (s) => {
      const gapPct = getIntradayGapPct(s) ?? 0;
      const openRet = getIntradayOpenReturnPct(s) ?? 0;
      const rvol = getStockIntradayRvol(s) ?? 1;
      const rangePos = getIntradayRangePosition(s) ?? 0.5;
      return (
        Math.abs(Math.min(0, openRet)) * 10 +
        Math.max(0, gapPct) * 4 +
        (1 - rangePos) * 20 +
        Math.min(4, rvol) * 5
      );
    },
  },
  {
    id: '__smart_bear_intraday_gap_down_breakdown',
    name: 'Gap-Down & Breakdown Continuation (Intraday Short)',
    shortName: 'Gap-Down Breakdown',
    direction: 'BEARISH',
    category: 'BEARISH_SHORT',
    momentumHorizon: 'intraday',
    defaultSortBy: 'intradayRvol',
    formulaBadge: 'Gap≤−1% · <Open · RVol≥1.2x',
    rationale:
      'Stocks gapping down ≥ 1% at open that keep bleeding below Open on ≥ 1.2x session RVol while trapped in the lower 40% of today’s range with weak Intraday Momentum (≤45).',
    vgmRangePatch: {
      vRange: { min: null, max: null },
      gRange: { min: null, max: null },
      mRange: { min: null, max: 45 },
    },
    match: (s) => {
      if (!hasLiveIntradayFeed(s)) return false;
      const { m } = getFactors(s, 'intraday');
      const gapPct = getIntradayGapPct(s);
      const openRet = getIntradayOpenReturnPct(s);
      const rangePos = getIntradayRangePosition(s);
      const rvol = getStockIntradayRvol(s);
      if (
        m === null ||
        m > 45 ||
        gapPct === null ||
        openRet === null ||
        rangePos === null ||
        rvol === null
      ) {
        return false;
      }
      return gapPct <= -1.0 && openRet <= -0.35 && rangePos <= 0.4 && rvol >= 1.2;
    },
    score: (s) => {
      const { m } = getFactors(s, 'intraday');
      const gapPct = getIntradayGapPct(s) ?? 0;
      const openRet = getIntradayOpenReturnPct(s) ?? 0;
      const rvol = getStockIntradayRvol(s) ?? 0;
      return (
        (100 - (m ?? 50)) * 0.45 +
        Math.min(6, Math.abs(Math.min(0, gapPct))) * 4 +
        Math.abs(Math.min(0, openRet)) * 6 +
        Math.min(5, rvol) * 7
      );
    },
  },
  {
    id: '__smart_bear_intraday_day_low_vwap_breakdown',
    name: 'Day-Low & VWAP Breakdown Shorts (Intraday Short)',
    shortName: 'Day-Low VWAP Short',
    direction: 'BEARISH',
    category: 'BEARISH_SHORT',
    momentumHorizon: 'intraday',
    defaultSortBy: 'intradayRvol',
    formulaBadge: 'Bottom 12% Range · <VWAP · <50D · ID M≤35',
    rationale:
      'Mid-session & afternoon short continuation: stocks pinned in the bottom 12% of today’s range (≥1.5% day expansion), below session VWAP and 50-DMA with Intraday Momentum ≤ 35.',
    vgmRangePatch: {
      vRange: { min: null, max: null },
      gRange: { min: null, max: null },
      mRange: { min: null, max: 35 },
    },
    match: (s) => {
      if (!hasLiveIntradayFeed(s)) return false;
      const { m } = getFactors(s, 'intraday');
      const rangePos = getIntradayRangePosition(s);
      const rangePct = getIntradayRangePct(s);
      const openRet = getIntradayOpenReturnPct(s);
      if (m === null || m > 35 || rangePos === null || rangePct === null) return false;
      const vwapOk =
        typeof s.intradayVwap === 'number' && s.intradayVwap > 0
          ? s.cmp <= s.intradayVwap
          : (openRet ?? 0) <= -1.2;
      return !s.above50Dma && rangePos <= 0.12 && rangePct >= 1.5 && vwapOk;
    },
    score: (s) => {
      const { m } = getFactors(s, 'intraday');
      const rangePos = getIntradayRangePosition(s) ?? 1;
      const rangePct = getIntradayRangePct(s) ?? 0;
      const rvol = getStockIntradayRvol(s) ?? 1;
      return (
        (100 - (m ?? 50)) * 0.5 +
        (1 - rangePos) * 25 +
        Math.min(8, rangePct) * 3 +
        Math.min(4, rvol) * 6
      );
    },
  },
  {
    id: '__smart_bear_forensic_trap',
    name: 'Forensic Red-Flag & Weak VGM Short Radar',
    shortName: 'Forensic Short Radar',
    direction: 'BEARISH',
    category: 'BEARISH_SHORT',
    momentumHorizon: 'canonical',
    formulaBadge: 'Red Flag / Pio≤4 / Pledge · <200D · M≤45',
    rationale:
      'Stocks below 200-DMA with weak canonical momentum (≤45) compounded by forensic red flags (Beneish warning, promoter pledge ≥ 10%, Piotroski ≤ 4, or VGM Grade F).',
    vgmRangePatch: {
      vRange: { min: null, max: null },
      gRange: { min: null, max: null },
      mRange: { min: null, max: 45 },
    },
    match: (s) => {
      const { m } = getFactors(s, 'canonical');
      if (m === null || m > 45 || s.above200Dma) return false;
      const pio = getStockPiotroskiScore(s);
      const hasRedFlag =
        getBeneishZone(s) !== 'CLEAN' ||
        s.promoterPledgePct >= 10 ||
        (pio !== null && pio <= 4) ||
        s.vgmGrade === 'F';
      return hasRedFlag;
    },
    score: (s) => {
      const { comp, m } = getFactors(s, 'canonical');
      const pio = getStockPiotroskiScore(s);
      const flagBoost =
        (getBeneishZone(s) !== 'CLEAN' ? 18 : 0) +
        (s.promoterPledgePct >= 10 ? 14 : 0) +
        (pio !== null && pio <= 4 ? 12 : 0) +
        (s.vgmGrade === 'F' ? 10 : 0);
      return (100 - (m ?? 50)) * 0.4 + (100 - comp) * 0.3 + flagBoost;
    },
  },

  // =========================================================================
  // EXIT / RISK RADAR (CANONICAL · BEARISH / TRIM)
  // =========================================================================
  {
    id: '__smart_crowded_exhaustion',
    name: 'Crowded Exhaustion Radar (Exit / Trim Watch)',
    shortName: 'Crowded Exhaustion',
    direction: 'BEARISH',
    category: 'RISK_RADAR',
    momentumHorizon: 'canonical',
    formulaBadge: 'M≥90 · V≤35 · Stretched',
    rationale:
      'Opposite of Early Ignition: extreme 90+ canonical momentum paired with expensive bottom-third valuation (and/or MF trimming) — monitor for trailing stop tightening or mean-reversion short setup.',
    vgmRangePatch: {
      vRange: { min: null, max: 35 },
      gRange: { min: null, max: null },
      mRange: { min: 90, max: null },
    },
    match: (s, ctx) => {
      const { v, m } = getFactors(s, 'canonical');
      if (m === null || m < 90 || v > 35) return false;
      const mf = ctx.stockMfOwnership?.[s.ticker.toUpperCase()];
      const mfSelling = mf
        ? mf.momChangeBps < 0 || mf.exitsCount + mf.reducedCount > mf.newEntriesCount + mf.increasedCount
        : false;
      return m >= 90 && (v <= 35 || mfSelling);
    },
    score: (s, ctx) => {
      const { v, m } = getFactors(s, 'canonical');
      const mf = ctx.stockMfOwnership?.[s.ticker.toUpperCase()];
      const sellBoost = mf && mf.momChangeBps < 0 ? Math.min(20, Math.abs(mf.momChangeBps) * 0.5) : 0;
      return (m ?? 0) + (40 - v) * 0.6 + sellBoost;
    },
  },
];

export const PLAYBOOK_BY_ID = new Map<string, StrategyPlaybook>(
  STRATEGY_PLAYBOOKS.map((p) => [p.id, p])
);

export function evaluateStrategyPlaybook(
  playbook: StrategyPlaybook,
  stocks: StockRecord[],
  ctx: PlaybookEvalContext,
  options?: { fnoOnly?: boolean; limit?: number }
): StockRecord[] {
  const fnoOnly = Boolean(options?.fnoOnly);
  const limit = options?.limit ?? 40;
  const matched = stocks.filter((s) => {
    if (fnoOnly && !isNiftyFnoTicker(s.ticker)) return false;
    return playbook.match(s, ctx);
  });
  matched.sort((a, b) => playbook.score(b, ctx) - playbook.score(a, ctx));
  return limit > 0 ? matched.slice(0, limit) : matched;
}
