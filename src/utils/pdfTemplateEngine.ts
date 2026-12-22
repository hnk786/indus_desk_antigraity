import { BRAND } from '../../shared/brand.ts';
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import type {
  CustomPdfTemplate,
  DeskMetricKey,
  MarketDataset,
  PdfFontFamily,
  PdfTemplatePageData,
  PdfTemplateSlot,
  PublishingDay,
  SocialPostStyleId,
  StockRecord,
} from '../types/market.ts';
import {
  buildCarouselVectorSpec,
  drawCarouselVectorOverlaysOnPdfPage,
} from './carouselVectorOverlays.ts';

export interface WeeklyScheduleSlotConfig {
  dayOfWeek: PublishingDay;
  shortDay: string;
  badge: 'HH' | 'BBB' | 'IX' | 'SD' | 'WT' | 'UT';
  seriesTitle: string;
  defaultFileName: string;
  brandPresetId: string;
  defaultStyleId: SocialPostStyleId;
  description: string;
  defaultTopic: string;
  defaultTicker?: string;
}

export const WEEKLY_EDITORIAL_SCHEDULE: WeeklyScheduleSlotConfig[] = [
  {
    dayOfWeek: 'Monday',
    shortDay: 'MON',
    badge: 'HH',
    seriesTitle: 'Headline to Holdings',
    defaultFileName: 'headline_to_holdings_carousel.pdf',
    brandPresetId: 'indus_equity_desk',
    defaultStyleId: 'carousel_companion',
    description: 'Translates weekend macro & commodity headlines into Nifty 500 margin beneficiaries and holdings.',
    defaultTopic: 'LME Base Metals Breakout & USD/INR 92.52: Which Nifty 500 Holdings Capture EBITDA Tailwinds',
    defaultTicker: 'HINDALCO',
  },
  {
    dayOfWeek: 'Tuesday',
    shortDay: 'TUE',
    badge: 'BBB',
    seriesTitle: 'Bull. Base. Bear.',
    defaultFileName: 'bull_base_bear_carousel.pdf',
    brandPresetId: 'indus_equity_desk',
    defaultStyleId: 'institutional_research_note',
    description: '3-scenario institutional valuation matrix with Reverse DCF targets, catalysts & downside floor.',
    defaultTopic: 'TCS 12M Scenario Tree: GenAI Cloud Margin Path Across Bull, Base & Bear Cases',
    defaultTicker: 'TCS',
  },
  {
    dayOfWeek: 'Wednesday',
    shortDay: 'WED',
    badge: 'IX',
    seriesTitle: 'Industry X-Ray',
    defaultFileName: 'industry_xray_carousel.pdf',
    brandPresetId: 'indus_equity_desk',
    defaultStyleId: 'business_model_moat',
    description: 'Deep value-chain breakdown, sector CAGR, unit economics & leader vs challenger moat comparison.',
    defaultTopic: 'Indian Private Banks X-Ray: CASA Mobilization, RoA Durability & Credit-Cost Cycles',
    defaultTicker: 'ICICIBANK',
  },
  {
    dayOfWeek: 'Thursday',
    shortDay: 'THU',
    badge: 'SD',
    seriesTitle: 'Sectors Decoded',
    defaultFileName: 'sectors_decoded_carousel.pdf',
    brandPresetId: 'indus_equity_desk',
    defaultStyleId: 'high_density_data_brief',
    description: 'Relative Rotation Graph (RRG) quadrant rotation, top sector leaders & institutional positioning.',
    defaultTopic: 'NSE Sector Rotation Decoded: Metals & Auto Leading Quadrant vs FMCG Lagging',
    defaultTicker: 'M&M',
  },
  {
    dayOfWeek: 'Friday',
    shortDay: 'FRI',
    badge: 'WT',
    seriesTitle: 'The Weekly Tape',
    defaultFileName: 'the_weekly_tape_carousel.pdf',
    brandPresetId: 'indus_equity_desk',
    defaultStyleId: 'high_density_data_brief',
    description: 'Weekly closing scorecard: Nifty 50, Bank Nifty, FII/DII cash flows, Brent, Gold & USD/INR.',
    defaultTopic: 'The Weekly Tape: FII Reversal (+Rs 2,184 cr), Nifty 24,862 & Commodity Margin Check',
    defaultTicker: 'HDFCBANK',
  },
  {
    dayOfWeek: 'Saturday',
    shortDay: 'SAT',
    badge: 'UT',
    seriesTitle: 'Unlearning Technicals Masterclass',
    defaultFileName: 'Unlearning Technicals Template.pdf',
    brandPresetId: 'unlearning_technicals',
    defaultStyleId: 'contrarian_myth_buster',
    description: 'Complete single-day 7-lesson masterclass deck dissecting one technical indicator or market structure concept.',
    defaultTopic: 'The Complete RSI Masterclass: From Retail 70/30 Traps to Institutional Momentum Execution',
    defaultTicker: 'PERSISTENT',
  },
];

export const MASTER_TEMPLATE_ASSET_URLS: Record<string, string> = {
  tpl_hh_master: '/assets/aistudio/headline_to_holdings_carousel_620d40ab.pdf',
  tpl_bbb_master: '/assets/aistudio/bull_base_bear_carousel_d083ce90.pdf',
  tpl_ix_master: '/assets/aistudio/industry_xray_carousel_129adad2.pdf',
  tpl_sd_master: '/assets/aistudio/sectors_decoded_carousel_e94e145d.pdf',
  tpl_wt_master: '/assets/aistudio/the_weekly_tape_carousel_d8a4334e.pdf',
  tpl_ut_master: '/assets/aistudio/Unlearning_Technicals_Template_37160e5f.pdf',
};

export const MASTER_TEMPLATE_ASSET_BY_BADGE: Record<string, string> = {
  HH: '/assets/aistudio/headline_to_holdings_carousel_620d40ab.pdf',
  BBB: '/assets/aistudio/bull_base_bear_carousel_d083ce90.pdf',
  IX: '/assets/aistudio/industry_xray_carousel_129adad2.pdf',
  SD: '/assets/aistudio/sectors_decoded_carousel_e94e145d.pdf',
  WT: '/assets/aistudio/the_weekly_tape_carousel_d8a4334e.pdf',
  UT: '/assets/aistudio/Unlearning_Technicals_Template_37160e5f.pdf',
};

/**
 * Resolves the bundled master PDF asset URL for any of the 6 official Mon-Sat carousel templates.
 */
export function getTemplateMasterAssetUrl(
  template: Pick<CustomPdfTemplate, 'id' | 'fileName' | 'badge' | 'isSeedTemplate'>
): string | null {
  if (MASTER_TEMPLATE_ASSET_URLS[template.id]) {
    return MASTER_TEMPLATE_ASSET_URLS[template.id];
  }
  const fn = String(template.fileName || '').toLowerCase();
  if (fn.includes('headline_to_holdings')) return MASTER_TEMPLATE_ASSET_BY_BADGE.HH;
  if (fn.includes('bull_base_bear')) return MASTER_TEMPLATE_ASSET_BY_BADGE.BBB;
  if (fn.includes('industry_xray')) return MASTER_TEMPLATE_ASSET_BY_BADGE.IX;
  if (fn.includes('sectors_decoded')) return MASTER_TEMPLATE_ASSET_BY_BADGE.SD;
  if (fn.includes('weekly_tape')) return MASTER_TEMPLATE_ASSET_BY_BADGE.WT;
  if (fn.includes('unlearning')) return MASTER_TEMPLATE_ASSET_BY_BADGE.UT;
  if (template.isSeedTemplate && MASTER_TEMPLATE_ASSET_BY_BADGE[template.badge]) {
    return MASTER_TEMPLATE_ASSET_BY_BADGE[template.badge];
  }
  return null;
}

export interface DeskMetricOption {
  key: DeskMetricKey;
  label: string;
  group: 'Stock' | 'Valuation' | 'Flows & Macro' | 'Meta';
  sample: string;
}

export const DESK_METRIC_CATALOG: DeskMetricOption[] = [
  { key: 'companyName', label: 'Company Name', group: 'Stock', sample: 'Tata Consultancy Services' },
  { key: 'ticker', label: 'NSE Ticker', group: 'Stock', sample: 'TCS' },
  { key: 'sector', label: 'Sector Name', group: 'Stock', sample: 'IT' },
  { key: 'cmp', label: 'Spot CMP (Rs.)', group: 'Stock', sample: 'Rs. 4,287' },
  { key: 'marketCapCr', label: 'Market Cap (Rs. Cr)', group: 'Stock', sample: 'Rs. 15,50,820 cr' },
  { key: 'vgmGrade', label: 'VGM Composite Grade', group: 'Stock', sample: 'Grade A' },
  { key: 'vgmScore', label: 'VGM Score (/100)', group: 'Stock', sample: '86 / 100' },
  { key: 'deliveryPct', label: 'NSE Delivery %', group: 'Stock', sample: '68.4%' },
  { key: 'peerA', label: 'Top Sector Peer A', group: 'Stock', sample: 'HCLTECH' },
  { key: 'peerB', label: 'Top Sector Peer B', group: 'Stock', sample: 'INFY' },
  { key: 'bullTarget', label: 'Bull Case 12M Target', group: 'Valuation', sample: 'Rs. 5,058 (+18%)' },
  { key: 'baseTarget', label: 'Base Case 12M Target', group: 'Valuation', sample: 'Rs. 4,715 (+10%)' },
  { key: 'bearTarget', label: 'Bear Case 12M Floor', group: 'Valuation', sample: 'Rs. 3,858 (-10%)' },
  { key: 'fwdPe', label: 'Forward P/E (x)', group: 'Valuation', sample: '28.4x' },
  { key: 'pbRatio', label: 'Price / Book (x)', group: 'Valuation', sample: '16.2x' },
  { key: 'rocePct', label: 'ROCE (%)', group: 'Valuation', sample: '64.2%' },
  { key: 'roePct', label: 'ROE (%)', group: 'Valuation', sample: '51.4%' },
  { key: 'opmPct', label: 'Operating Margin (%)', group: 'Valuation', sample: '25.8%' },
  { key: 'fiiNet', label: 'Latest FII Cash Net', group: 'Flows & Macro', sample: '+Rs. 2,184 cr' },
  { key: 'diiNet', label: 'Latest DII Cash Net', group: 'Flows & Macro', sample: '+Rs. 1,462 cr' },
  { key: 'combinedFlow', label: 'Combined FII+DII Net', group: 'Flows & Macro', sample: '+Rs. 3,646 cr' },
  { key: 'nifty50', label: 'Nifty 50 Close', group: 'Flows & Macro', sample: '24,862.4 (+0.64%)' },
  { key: 'bankNifty', label: 'Bank Nifty Close', group: 'Flows & Macro', sample: '53,418.2 (+0.92%)' },
  { key: 'usdInr', label: 'USD / INR Spot', group: 'Flows & Macro', sample: '92.52' },
  { key: 'brentCrude', label: 'Brent Crude ($/bbl)', group: 'Flows & Macro', sample: '$90.70/bbl' },
  { key: 'mcxGold', label: 'MCX Gold (INR/10g)', group: 'Flows & Macro', sample: 'Rs. 1,22,250' },
  { key: 'sectorCagr', label: 'Sector 3Y Earnings CAGR', group: 'Flows & Macro', sample: '16.8% CAGR' },
  { key: 'topSector', label: 'Top Leading Sector', group: 'Flows & Macro', sample: 'Metals (+8.1% 1M)' },
  { key: 'asOfDate', label: 'Desk As-Of Date', group: 'Meta', sample: '25 Nov 2026' },
];

export const BRACKET_TOKEN_REGEX = /\[[^\]]*\]/g;

/**
 * WinAnsi-safe sanitizer for pdf-lib StandardFonts (Helvetica, Courier, TimesRoman).
 * Strips raw LaTeX & Markdown delimiters ($, \sim, ~, **, \text{...}) while preserving
 * real USD currency amounts ($90.7/bbl, $2,685, $10.5B), and replaces Unicode symbols
 * with crisp ASCII equivalents.
 */
export function sanitizePdfText(input: string): string {
  let s = String(input ?? '');

  // Strip LaTeX wrappers & commands cleanly before WinAnsi normalization
  s = s
    .replace(/\$\$/g, '')
    .replace(/\\(?:text|mathrm|textbf|textit|mathbf)\{([^}]*)\}/g, '$1')
    .replace(/\\(?:sim|approx|simeq)\b/g, ' ')
    .replace(/\\(?:le|leq)\b/g, '<=')
    .replace(/\\(?:ge|geq)\b/g, '>=')
    .replace(/\\times\b/g, 'x')
    .replace(/\\cdot\b/g, '-')
    .replace(/\\%/g, '%')
    .replace(/\\&/g, '&')
    .replace(/\\_/g, '_')
    // Strip inline LaTeX math $...$ when interior does NOT begin with a USD digit
    .replace(/\$([^0-9$\n][^$\n]*?)\$/g, '$1')
    // Strip stray LaTeX $ delimiters that are not immediately preceding a USD currency digit
    .replace(/\$(?![0-9])/g, '')
    // Strip raw tilde & Markdown emphasis/code markers
    .replace(/~/g, '')
    .replace(/\*\*|__|`/g, '');

  return s
    .replace(/₹/g, 'Rs. ')
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/•/g, '-')
    .replace(/→/g, '->')
    .replace(/←/g, '<-')
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/×/g, 'x')
    .replace(/…/g, '...')
    .replace(/\s+/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
    .trim();
}

/**
 * Fits narrative text inside a slot character budget on a clean sentence or whole-word boundary.
 * Never slices mid-word and never appends trailing '...'.
 */
export function fitTextToCharBudget(input: string, maxChars: number): string {
  const clean = sanitizePdfText(input);
  const limit = Math.max(1, Math.floor(maxChars));
  if (clean.length <= limit) return clean;

  const slice = clean.slice(0, limit);

  // 1. Prefer ending at a complete sentence boundary (., !, ?) if >= 42% of budget
  const minSentencePos = Math.floor(limit * 0.42);
  let lastSentenceEnd = -1;
  for (let i = slice.length - 1; i >= minSentencePos; i--) {
    const ch = slice[i];
    if (ch === '.' || ch === '!' || ch === '?') {
      // Avoid breaking inside decimals like "28.4" or "Rs."
      const prevCh = i > 0 ? slice[i - 1] : '';
      const nextCh = i + 1 < clean.length ? clean[i + 1] : ' ';
      const isDecimal = ch === '.' && /\d/.test(prevCh) && /\d/.test(nextCh);
      const isRsAbbrev = ch === '.' && slice.slice(Math.max(0, i - 2), i + 1) === 'Rs.';
      if (!isDecimal && !isRsAbbrev) {
        lastSentenceEnd = i;
        break;
      }
    }
  }
  if (lastSentenceEnd >= minSentencePos) {
    return slice.slice(0, lastSentenceEnd + 1).trim();
  }

  // 2. Fall back to last clean whole-word boundary (never cutting mid-word or adding '...')
  const nextCharAfterSlice = clean[limit] ?? ' ';
  let wordSafe = /\s|[.,;:!?)]/.test(nextCharAfterSlice)
    ? slice.trim()
    : slice.slice(0, Math.max(0, slice.lastIndexOf(' '))).trim();

  if (!wordSafe) {
    return slice.trim();
  }

  // Strip dangling connectors/punctuation at the end of a clause
  wordSafe = wordSafe.replace(/[\s,;:\-/(·]+$/g, '').trim();
  wordSafe = wordSafe.replace(/\b(?:and|or|of|to|the|a|an|in|on|for|with|by|at|as|vs)$/i, '').trim();
  wordSafe = wordSafe.replace(/[\s,;:\-/(·]+$/g, '').trim();

  return wordSafe || slice.trim();
}

export function clampHexColor(hex: string | undefined, fallback = '#FAF9F6'): string {
  const clean = String(hex ?? '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(clean)) return clean.toUpperCase();
  if (/^#[0-9a-fA-F]{3}$/.test(clean)) {
    const [, r, g, b] = clean;
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return fallback;
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

export function hexToRgb01(hex: string): { r: number; g: number; b: number } {
  const safe = clampHexColor(hex, '#FAF9F6');
  return {
    r: parseInt(safe.slice(1, 3), 16) / 255,
    g: parseInt(safe.slice(3, 5), 16) / 255,
    b: parseInt(safe.slice(5, 7), 16) / 255,
  };
}

/**
 * Computes WCAG relative luminance to pick crisp light/dark text on any sampled mask background.
 */
export function computeContrastingTextHex(bgHex: string): string {
  const { r, g, b } = hexToRgb01(bgHex);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.56 ? '#0F172A' : '#FAF8F5';
}

export function medianRgbColor(samples: Array<[number, number, number]>): string {
  if (!samples || samples.length === 0) return '#FAF9F6';
  const rs = samples.map((s) => s[0]).sort((a, b) => a - b);
  const gs = samples.map((s) => s[1]).sort((a, b) => a - b);
  const bs = samples.map((s) => s[2]).sort((a, b) => a - b);
  const mid = Math.floor(samples.length / 2);
  return rgbToHex(rs[mid], gs[mid], bs[mid]);
}

function formatInrCompact(val: number): string {
  return `Rs. ${Math.round(val).toLocaleString('en-IN')}`;
}

function formatSignedCr(val: number): string {
  const sign = val >= 0 ? '+' : '-';
  return `${sign}Rs. ${Math.abs(Math.round(val)).toLocaleString('en-IN')} cr`;
}

export function resolveDeskMetricValue(
  metricKey: DeskMetricKey,
  dataset: MarketDataset,
  ticker?: string
): string {
  const stocks = dataset.stocks ?? [];
  const stock: StockRecord | undefined =
    (ticker ? stocks.find((s) => s.ticker.toUpperCase() === ticker.toUpperCase()) : undefined) ??
    stocks[0];

  const latestFlow = dataset.fiiDiiFlows?.[dataset.fiiDiiFlows.length - 1];
  const tapeById = new Map((dataset.tape ?? []).map((t) => [t.id, t]));
  const commById = new Map((dataset.commoditiesExtended ?? []).map((c) => [c.id, c]));

  const sameSectorPeers = stock
    ? stocks
        .filter((s) => s.sector === stock.sector && s.ticker !== stock.ticker)
        .sort((a, b) => b.vgmScore - a.vgmScore)
    : [];

  const basePrice = stock
    ? Math.round(stock.forwardIntelligence?.consensus?.consensusTargetPrice ?? stock.cmp * 1.1)
    : 0;
  const bullPrice = stock
    ? Math.round(Math.max(stock.cmp * 1.18, basePrice * 1.12))
    : 0;
  const bearPrice = stock
    ? Math.round(Math.min(stock.cmp * 0.88, basePrice * 0.82))
    : 0;

  switch (metricKey) {
    case 'companyName':
      return stock?.name ?? 'Nifty 500 Leader';
    case 'ticker':
      return stock?.ticker ?? 'NIFTY50';
    case 'sector':
      return stock?.sector ?? 'IT';
    case 'cmp':
      return stock ? formatInrCompact(stock.cmp) : 'Rs. 0';
    case 'marketCapCr':
      return stock ? `Rs. ${Math.round(stock.marketCapCr).toLocaleString('en-IN')} cr` : 'Rs. 0 cr';
    case 'bullTarget':
      return stock
        ? `${formatInrCompact(bullPrice)} (+${Math.round(((bullPrice - stock.cmp) / Math.max(1, stock.cmp)) * 100)}%)`
        : 'Rs. 0';
    case 'baseTarget':
      return stock
        ? `${formatInrCompact(basePrice)} (+${Math.round(((basePrice - stock.cmp) / Math.max(1, stock.cmp)) * 100)}%)`
        : 'Rs. 0';
    case 'bearTarget':
      return stock
        ? `${formatInrCompact(bearPrice)} (${Math.round(((bearPrice - stock.cmp) / Math.max(1, stock.cmp)) * 100)}%)`
        : 'Rs. 0';
    case 'vgmGrade':
      return stock ? `Grade ${stock.vgmGrade}` : 'Grade A';
    case 'vgmScore':
      return stock ? `${stock.vgmScore}/100` : '85/100';
    case 'fwdPe':
      return stock ? `${stock.fwdPe.toFixed(1)}x` : '22.0x';
    case 'pbRatio':
      return stock ? `${stock.pbRatio.toFixed(2)}x` : '3.5x';
    case 'rocePct':
      return stock ? `${stock.rocePct.toFixed(1)}%` : '22.0%';
    case 'roePct':
      return stock ? `${stock.roePct.toFixed(1)}%` : '18.5%';
    case 'opmPct':
      return stock ? `${stock.opmPct.toFixed(1)}%` : '21.0%';
    case 'deliveryPct':
      return stock ? `${stock.deliveryPct.toFixed(1)}%` : '62.0%';
    case 'peerA':
      return sameSectorPeers[0]?.ticker ?? 'INFY';
    case 'peerB':
      return sameSectorPeers[1]?.ticker ?? 'HCLTECH';
    case 'fiiNet':
      return latestFlow ? formatSignedCr(latestFlow.fiiNetCr) : '+Rs. 2,184 cr';
    case 'diiNet':
      return latestFlow ? formatSignedCr(latestFlow.diiNetCr) : '+Rs. 1,462 cr';
    case 'combinedFlow':
      return latestFlow ? formatSignedCr(latestFlow.totalNetCr) : '+Rs. 3,646 cr';
    case 'nifty50': {
      const n = tapeById.get('nifty_50');
      if (!n) return '24,862.4 (+0.64%)';
      const sign = n.change1dPct >= 0 ? '+' : '';
      return `${n.lastValue.toLocaleString('en-IN', { maximumFractionDigits: 1 })} (${sign}${n.change1dPct.toFixed(2)}%)`;
    }
    case 'bankNifty': {
      const b = tapeById.get('bank_nifty');
      if (!b) return '53,418.2 (+0.92%)';
      const sign = b.change1dPct >= 0 ? '+' : '';
      return `${b.lastValue.toLocaleString('en-IN', { maximumFractionDigits: 1 })} (${sign}${b.change1dPct.toFixed(2)}%)`;
    }
    case 'usdInr': {
      const fx = commById.get('usd_inr') ?? tapeById.get('usd_inr');
      return fx ? `${fx.lastValue.toFixed(2)}` : '92.52';
    }
    case 'brentCrude': {
      const br = commById.get('brent_crude') ?? tapeById.get('brent_crude');
      return br ? `$${br.lastValue.toFixed(2)}/bbl` : '$90.70/bbl';
    }
    case 'mcxGold': {
      const g = commById.get('mcx_gold') ?? tapeById.get('mcx_gold');
      return g ? `Rs. ${Math.round(g.lastValue).toLocaleString('en-IN')}` : 'Rs. 1,22,250';
    }
    case 'sectorCagr': {
      const secStocks = stock ? stocks.filter((s) => s.sector === stock.sector) : stocks;
      const avg =
        secStocks.length > 0
          ? secStocks.reduce((acc, s) => acc + s.epsGrowthPct, 0) / secStocks.length
          : 15.2;
      return `${avg.toFixed(1)}% CAGR`;
    }
    case 'topSector': {
      const bySec = new Map<string, number[]>();
      for (const s of stocks) {
        const sec = s.sector ?? 'Unclassified';
        const arr = bySec.get(sec) ?? [];
        arr.push(s.change1mPct);
        bySec.set(sec, arr);
      }
      let bestSec = 'Metals';
      let bestAvg = -999;
      for (const [sec, vals] of bySec.entries()) {
        const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
        if (avg > bestAvg) {
          bestAvg = avg;
          bestSec = sec;
        }
      }
      const sign = bestAvg >= 0 ? '+' : '';
      return `${bestSec} (${sign}${bestAvg.toFixed(1)}% 1M)`;
    }
    case 'asOfDate':
    default:
      return dataset.asOfDate || '25 Nov 2026';
  }
}

export interface PdfJsTextItemLike {
  str: string;
  transform: number[];
  width: number;
  height?: number;
  fontName?: string;
}

function inferSlotBindingFromContext(
  rawToken: string,
  lineContext: string
): {
  label: string;
  bindingType: 'METRIC' | 'AI_NARRATIVE';
  metricKey?: DeskMetricKey;
} {
  const tokenLower = rawToken.toLowerCase();
  const ctxLower = lineContext.toLowerCase();

  if (/dd\s*mmm|date|yyyy/.test(tokenLower)) {
    return { label: 'As-Of Date', bindingType: 'METRIC', metricKey: 'asOfDate' };
  }
  if (/company|stock|name/.test(tokenLower)) {
    return { label: 'Company Name', bindingType: 'METRIC', metricKey: 'companyName' };
  }
  if (/ticker|symbol/.test(tokenLower)) {
    return { label: 'Ticker Symbol', bindingType: 'METRIC', metricKey: 'ticker' };
  }
  if (/co\.\s*a|peer\s*a|leader/.test(tokenLower)) {
    return { label: 'Peer Company A', bindingType: 'METRIC', metricKey: 'peerA' };
  }
  if (/co\.\s*b|peer\s*b|challenger/.test(tokenLower)) {
    return { label: 'Peer Company B', bindingType: 'METRIC', metricKey: 'peerB' };
  }
  if (/one-line|reason|headline|thesis|lesson|takeaway|catalyst|summary|note|myth|truth/.test(tokenLower)) {
    return {
      label: rawToken.replace(/^\[|\]$/g, '').trim() || 'AI Narrative Slot',
      bindingType: 'AI_NARRATIVE',
    };
  }
  if (/bull/.test(ctxLower)) {
    return { label: 'Bull Case Target', bindingType: 'METRIC', metricKey: 'bullTarget' };
  }
  if (/base/.test(ctxLower)) {
    return { label: 'Base Case Target', bindingType: 'METRIC', metricKey: 'baseTarget' };
  }
  if (/bear/.test(ctxLower)) {
    return { label: 'Bear Case Floor', bindingType: 'METRIC', metricKey: 'bearTarget' };
  }
  if (/fii/.test(ctxLower)) {
    return { label: 'FII Net Flow', bindingType: 'METRIC', metricKey: 'fiiNet' };
  }
  if (/dii/.test(ctxLower)) {
    return { label: 'DII Net Flow', bindingType: 'METRIC', metricKey: 'diiNet' };
  }
  if (/nifty\s*50/.test(ctxLower)) {
    return { label: 'Nifty 50 Close', bindingType: 'METRIC', metricKey: 'nifty50' };
  }
  if (/bank\s*nifty/.test(ctxLower)) {
    return { label: 'Bank Nifty Close', bindingType: 'METRIC', metricKey: 'bankNifty' };
  }
  if (/brent|crude/.test(ctxLower)) {
    return { label: 'Brent Crude Spot', bindingType: 'METRIC', metricKey: 'brentCrude' };
  }
  if (/usd|inr|fx/.test(ctxLower)) {
    return { label: 'USD/INR Spot', bindingType: 'METRIC', metricKey: 'usdInr' };
  }
  if (/gold/.test(ctxLower)) {
    return { label: 'MCX Gold', bindingType: 'METRIC', metricKey: 'mcxGold' };
  }
  if (/roce/.test(ctxLower)) {
    return { label: 'ROCE %', bindingType: 'METRIC', metricKey: 'rocePct' };
  }
  if (/roe/.test(ctxLower)) {
    return { label: 'ROE %', bindingType: 'METRIC', metricKey: 'roePct' };
  }
  if (/p\/e|pe\b/.test(ctxLower)) {
    return { label: 'Forward P/E', bindingType: 'METRIC', metricKey: 'fwdPe' };
  }
  if (/delivery/.test(ctxLower)) {
    return { label: 'Delivery %', bindingType: 'METRIC', metricKey: 'deliveryPct' };
  }
  if (/vgm/.test(ctxLower)) {
    return { label: 'VGM Grade', bindingType: 'METRIC', metricKey: 'vgmGrade' };
  }
  if (/cagr/.test(ctxLower)) {
    return { label: 'Sector CAGR', bindingType: 'METRIC', metricKey: 'sectorCagr' };
  }
  if (/rs\.?\s*\[.*\]\s*cr/i.test(lineContext)) {
    return { label: 'Market Cap / Flow (Rs. Cr)', bindingType: 'METRIC', metricKey: 'marketCapCr' };
  }
  if (/\[[^\]]*\]\s*%/.test(lineContext)) {
    return { label: 'Key Metric %', bindingType: 'METRIC', metricKey: 'rocePct' };
  }
  if (/cmp|price/.test(ctxLower)) {
    return { label: 'Spot CMP', bindingType: 'METRIC', metricKey: 'cmp' };
  }

  const cleanLabel = rawToken.replace(/^\[|\]$/g, '').trim();
  return {
    label: cleanLabel.length > 0 ? cleanLabel : 'Narrative / Metric Slot',
    bindingType: 'AI_NARRATIVE',
  };
}

/**
 * Pure deterministic scanner over pdfjs-dist `page.getTextContent().items`.
 * Detects every bracketed placeholder token matching /\[[^\]]*\]/g — including split runs
 * where '[' and ']' land in adjacent PDF text items on the same horizontal baseline.
 */
export function detectBracketTokensInTextItems(
  items: PdfJsTextItemLike[],
  pageWidth: number,
  pageHeight: number,
  pageIndex: number
): PdfTemplateSlot[] {
  interface NormRun {
    str: string;
    x: number;
    y: number;
    width: number;
    height: number;
    fontSize: number;
    bold: boolean;
    fontFamily: PdfFontFamily;
  }

  const runs: NormRun[] = [];
  for (const item of items) {
    if (!item || typeof item.str !== 'string' || item.str.length === 0) continue;
    const t = Array.isArray(item.transform) && item.transform.length >= 6 ? item.transform : [12, 0, 0, 12, 0, 0];
    const fontSize = Math.max(7, Math.min(72, Math.hypot(t[0], t[1]) || Math.hypot(t[2], t[3]) || 12));
    const width = Math.max(4, typeof item.width === 'number' && item.width > 0 ? item.width : item.str.length * fontSize * 0.52);
    const height = Math.max(fontSize * 1.15, typeof item.height === 'number' && item.height > 0 ? item.height : fontSize * 1.2);
    const fontName = String(item.fontName ?? '');
    const bold = /bold|black|heavy|semibold|demi/i.test(fontName);
    const fontFamily: PdfFontFamily = /courier|mono|consolas|code/i.test(fontName)
      ? 'Courier'
      : /times|serif|georgia/i.test(fontName)
      ? 'Times'
      : 'Helvetica';

    runs.push({
      str: item.str,
      x: t[4],
      y: t[5],
      width,
      height,
      fontSize: Math.round(fontSize * 10) / 10,
      bold,
      fontFamily,
    });
  }

  // Group into horizontal baselines (tolerance ±3.5pt)
  const lines: NormRun[][] = [];
  for (const run of runs) {
    const existingLine = lines.find((line) => Math.abs(line[0].y - run.y) <= 3.5);
    if (existingLine) {
      existingLine.push(run);
    } else {
      lines.push([run]);
    }
  }

  // Sort lines top-to-bottom (higher PDF y first), items left-to-right
  lines.sort((a, b) => b[0].y - a[0].y);

  const detected: PdfTemplateSlot[] = [];
  let seq = 1;

  for (const line of lines) {
    line.sort((a, b) => a.x - b.x);
    const lineText = line.map((r) => r.str).join(' ');

    // Merge consecutive runs on the same baseline when brackets or split placeholder fragments
    // ('[', ']', 'L', 'LJ', '」', '[Company', '[Timing:', '[Size:') span adjacent PDF text operators.
    const isStrayBracketArtifact = (s: string): boolean => {
      const t = s.trim();
      return t === ']' || t === '[' || t === '」' || t === 'L' || t === 'LJ' || t === '[]';
    };
    const startsSplitPlaceholder = (s: string): boolean => {
      const t = s.trim();
      return (
        /^\[(?:company|timing:|size:|dd|co\.|ticker|sector|metric|driver|risk|policy)/i.test(t) ||
        t.endsWith('[')
      );
    };

    const merged: NormRun[] = [];
    for (const run of line) {
      const prev = merged[merged.length - 1];
      if (prev) {
        const openCount = (prev.str.match(/\[/g) ?? []).length;
        const closeCount = (prev.str.match(/\]/g) ?? []).length;
        const gap = run.x - (prev.x + prev.width);
        const shouldMergeUnclosed = openCount > closeCount && gap < prev.fontSize * 3.2;
        const shouldMergeStrayGlyph =
          (/\[|\]/.test(prev.str) || isStrayBracketArtifact(prev.str)) &&
          isStrayBracketArtifact(run.str) &&
          gap < prev.fontSize * 2.2;
        const shouldMergeSplitLabel =
          startsSplitPlaceholder(prev.str) &&
          openCount > closeCount &&
          gap < prev.fontSize * 3.8;
        const shouldMergePrefix =
          isStrayBracketArtifact(prev.str) &&
          gap < prev.fontSize * 1.8 &&
          (/\]|\[|company|timing|size/i.test(run.str) || isStrayBracketArtifact(run.str));

        if (
          shouldMergeUnclosed ||
          shouldMergeStrayGlyph ||
          shouldMergeSplitLabel ||
          shouldMergePrefix
        ) {
          const normalizedAppend =
            run.str.trim() === '」' || run.str.trim() === 'L' || run.str.trim() === 'LJ'
              ? openCount > closeCount
                ? ']'
                : run.str
              : run.str;
          const sep =
            gap > prev.fontSize * 0.25 &&
            !prev.str.endsWith(' ') &&
            !prev.str.endsWith('[') &&
            !normalizedAppend.startsWith(' ') &&
            !normalizedAppend.startsWith(']')
              ? ' '
              : '';
          prev.str = prev.str + sep + normalizedAppend;
          prev.width = Math.max(prev.width, run.x + run.width - prev.x);
          prev.height = Math.max(prev.height, run.height);
          continue;
        }
      }
      merged.push({ ...run });
    }

    for (const run of merged) {
      // Normalize any residual OCR/font-split bracket artifacts ('」', stray 'LJ' after '[')
      const normalizedStr = run.str
        .replace(/\[([^\]]*?)(?:」|LJ)(?=\s|$|[.,;:])/g, '[$1]')
        .replace(/\[([^\]]*?)\s+L(?=\s|$|[.,;:])/g, '[$1]');

      // Match extended prefixes like "Rs [ ] cr", "[ ]%", "[Timing: ...]", or plain "[...]"
      const extRegex = /(?:Rs\.?\s*)?\[[^\]]*\](?:\s*(?:cr|%|\/5))?/gi;
      let match: RegExpExecArray | null;
      while ((match = extRegex.exec(normalizedStr)) !== null) {
        const matchedText = match[0];
        if (!BRACKET_TOKEN_REGEX.test(matchedText)) {
          BRACKET_TOKEN_REGEX.lastIndex = 0;
          continue;
        }
        BRACKET_TOKEN_REGEX.lastIndex = 0;

        const charRatioStart = normalizedStr.length > 0 ? match.index / normalizedStr.length : 0;
        const charRatioLen = normalizedStr.length > 0 ? matchedText.length / normalizedStr.length : 1;

        const rawX = run.x + run.width * charRatioStart;
        const rawW = run.width * charRatioLen;

        // Generous +4pt horizontal and +2pt vertical padding so zero bracket glyph edges survive masking
        const padX = 4;
        const padY = 2;
        const boxX = Math.max(2, Math.round((rawX - padX) * 10) / 10);
        const minWidth =
          matchedText.length <= 4
            ? Math.max(56, run.fontSize * 3.8 + padX * 2)
            : Math.max(52, rawW + padX * 2);
        const boxW = Math.min(
          pageWidth - boxX - 4,
          Math.round(Math.max(rawW + padX * 2, minWidth) * 10) / 10
        );
        const boxH = Math.round((Math.max(run.height, run.fontSize * 1.35) + padY * 2) * 10) / 10;
        const boxY = Math.max(
          2,
          Math.min(pageHeight - boxH - 2, Math.round((run.y - run.fontSize * 0.22 - padY) * 10) / 10)
        );

        const inferred = inferSlotBindingFromContext(matchedText, lineText);
        const estimatedMaxChars = Math.max(
          10,
          Math.min(
            180,
            Math.round(
              (boxW / Math.max(6, run.fontSize * 0.52)) *
                Math.max(1, Math.floor(boxH / (run.fontSize * 1.2)))
            )
          )
        );

        detected.push({
          id: `p${pageIndex + 1}_slot_${seq++}`,
          pageIndex,
          rawToken: matchedText,
          label: inferred.label,
          x: boxX,
          y: boxY,
          width: boxW,
          height: boxH,
          fontSize: run.fontSize,
          fontFamily: run.fontFamily,
          bold: run.bold,
          align: 'left',
          maskBgHex: '#FAF9F6',
          textColorHex: '#0F172A',
          bindingType: inferred.bindingType,
          metricKey: inferred.metricKey,
          maxChars: estimatedMaxChars,
        });
      }
    }
  }

  return detected;
}

export function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToUint8(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Splits a multi-page PDF into single-page PDF base64 chunks via pdf-lib so
 * each page fits inside its own Firestore `template_pages/{pageId}` document (< 1 MiB).
 */
export async function splitPdfIntoPageChunks(
  pdfBytes: Uint8Array
): Promise<Array<{ pageIndex: number; width: number; height: number; pagePdfBase64: string; byteLength: number }>> {
  const srcDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const totalPages = srcDoc.getPageCount();
  const pages: Array<{ pageIndex: number; width: number; height: number; pagePdfBase64: string; byteLength: number }> = [];

  for (let i = 0; i < totalPages; i++) {
    const singleDoc = await PDFDocument.create();
    const [copied] = await singleDoc.copyPages(srcDoc, [i]);
    singleDoc.addPage(copied);
    const { width, height } = copied.getSize();
    const singleBytes = await singleDoc.save();
    pages.push({
      pageIndex: i,
      width: Math.round(width * 10) / 10,
      height: Math.round(height * 10) / 10,
      pagePdfBase64: uint8ToBase64(singleBytes),
      byteLength: singleBytes.byteLength,
    });
  }
  return pages;
}

/**
 * Generates an authentic flat multi-page master PDF template (with printed `[ ]` bracket tokens,
 * clean institutional card layout, and sampled editorial palettes `#FAF9F6`, `#7C1D38`, `#15803D`, `#0A1628`)
 * directly via pdf-lib so all 6 Mon-Sat templates are immediately real PDFs ready for preview, fine-tuning, and export.
 */
export async function buildMasterTemplatePdfBytes(template: CustomPdfTemplate): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fontReg = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await doc.embedFont(StandardFonts.Courier);
  const fontMonoBold = await doc.embedFont(StandardFonts.CourierBold);
  const fontTimes = await doc.embedFont(StandardFonts.TimesRoman);
  const fontTimesBold = await doc.embedFont(StandardFonts.TimesRomanBold);

  const pickFont = (family: PdfFontFamily, bold: boolean): PDFFont => {
    if (family === 'Courier') return bold ? fontMonoBold : fontMono;
    if (family === 'Times') return bold ? fontTimesBold : fontTimes;
    return bold ? fontBold : fontReg;
  };

  for (let i = 0; i < template.pages.length; i++) {
    const pageMeta = template.pages[i];
    const w = pageMeta.width || template.pageWidth || 540;
    const h = pageMeta.height || template.pageHeight || 675;
    const page = doc.addPage([w, h]);

    const bgHex = clampHexColor(pageMeta.bgHintHex, i === 0 ? '#0A1628' : '#FAF9F6');
    const bgRgb = hexToRgb01(bgHex);
    const onBgTextHex = computeContrastingTextHex(bgHex);
    const onBgRgb = hexToRgb01(onBgTextHex);

    // Full slide background
    page.drawRectangle({
      x: 0,
      y: 0,
      width: w,
      height: h,
      color: rgb(bgRgb.r, bgRgb.g, bgRgb.b),
    });

    // Top editorial header bar
    const accentHex =
      template.badge === 'UT'
        ? '#F59E0B'
        : template.badge === 'BBB'
        ? '#15803D'
        : template.badge === 'IX'
        ? '#7C1D38'
        : '#10B981';
    const accentRgb = hexToRgb01(accentHex);

    page.drawRectangle({
      x: 0,
      y: h - 6,
      width: w,
      height: 6,
      color: rgb(accentRgb.r, accentRgb.g, accentRgb.b),
    });

    // Series badge & slide index
    page.drawText(
      sanitizePdfText(`${template.badge} | ${template.seriesTitle.toUpperCase()}`),
      {
        x: 34,
        y: h - 38,
        size: 9,
        font: fontMonoBold,
        color: rgb(accentRgb.r, accentRgb.g, accentRgb.b),
      }
    );

    page.drawText(
      sanitizePdfText(`${String(i + 1).padStart(2, '0')} / ${String(template.pages.length).padStart(2, '0')}`),
      {
        x: w - 68,
        y: h - 38,
        size: 9,
        font: fontMono,
        color: rgb(onBgRgb.r, onBgRgb.g, onBgRgb.b),
        opacity: 0.7,
      }
    );

    // Thin divider rule
    page.drawRectangle({
      x: 34,
      y: h - 50,
      width: w - 68,
      height: 0.8,
      color: rgb(onBgRgb.r, onBgRgb.g, onBgRgb.b),
      opacity: 0.16,
    });

    // Slide section header
    if (pageMeta.slideTitle) {
      page.drawText(sanitizePdfText(pageMeta.slideTitle), {
        x: 34,
        y: h - 78,
        size: 13,
        font: fontBold,
        color: rgb(onBgRgb.r, onBgRgb.g, onBgRgb.b),
        opacity: 0.85,
      });
    }

    // Render each slot's card panel + printed `[ ]` bracket token so the master PDF is authentic
    for (const slot of pageMeta.slots) {
      const slotBgHex = clampHexColor(slot.maskBgHex, bgHex);
      const slotBgRgb = hexToRgb01(slotBgHex);
      const slotTxtHex = computeContrastingTextHex(slotBgHex);
      const slotTxtRgb = hexToRgb01(slotTxtHex);

      // Draw card backing if slot background differs from slide background
      if (slotBgHex !== bgHex) {
        page.drawRectangle({
          x: Math.max(16, slot.x - 10),
          y: Math.max(24, slot.y - 10),
          width: Math.min(w - 32, slot.width + 20),
          height: slot.height + 34,
          color: rgb(slotBgRgb.r, slotBgRgb.g, slotBgRgb.b),
        });
      }

      // Small field caption above the slot box
      page.drawText(sanitizePdfText(slot.label.toUpperCase()), {
        x: slot.x,
        y: Math.min(h - 60, slot.y + slot.height + 7),
        size: 7.5,
        font: fontMonoBold,
        color: rgb(slotTxtRgb.r, slotTxtRgb.g, slotTxtRgb.b),
        opacity: 0.62,
      });

      // Printed raw bracketed placeholder token `[ ]` / `[COMPANY]` / `Rs [ ] cr`
      const font = pickFont(slot.fontFamily, slot.bold);
      const safeToken = sanitizePdfText(slot.rawToken || '[ ]');
      page.drawText(safeToken, {
        x: slot.x + 2,
        y: slot.y + Math.max(4, (slot.height - slot.fontSize) * 0.45),
        size: Math.min(slot.fontSize, 24),
        font,
        color: rgb(slotTxtRgb.r, slotTxtRgb.g, slotTxtRgb.b),
      });
    }

    // Institutional footer watermark
    page.drawRectangle({
      x: 34,
      y: 40,
      width: w - 68,
      height: 0.6,
      color: rgb(onBgRgb.r, onBgRgb.g, onBgRgb.b),
      opacity: 0.16,
    });
    const footerBrand =
      template.brandPresetId === 'unlearning_technicals'
        ? 'UNLEARNING TECHNICALS  |  HAROON KOTADIYA  |  EDUCATIONAL ONLY'
        : `${BRAND.upperMark}  |  INSTITUTIONAL RESEARCH  |  NOT SEBI INVESTMENT ADVICE`;
    page.drawText(sanitizePdfText(footerBrand), {
      x: 34,
      y: 24,
      size: 7,
      font: fontMono,
      color: rgb(onBgRgb.r, onBgRgb.g, onBgRgb.b),
      opacity: 0.6,
    });
  }

  return doc.save();
}

function wrapTextToLines(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const clean = sanitizePdfText(text);
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      // Break ultra-long single tokens cleanly without inserting '...'
      if (font.widthOfTextAtSize(word, fontSize) > maxWidth) {
        let slice = word;
        while (slice.length > 2 && font.widthOfTextAtSize(slice, fontSize) > maxWidth) {
          slice = slice.slice(0, -1);
        }
        current = slice;
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Exports a filled multi-page PDF via pdf-lib:
 * 1. Loads original uploaded PDF bytes (or reassembles split `template_pages` base64 chunks, or generates master PDF).
 * 2. Renders dynamic vector overlays (moat scorecard circles, severity dots, proportional bars, real technicals
 *    sparkline, BFSI unit-economics labels, and Slide 1 template-author footer cleanup).
 * 3. Draws each slot's padded Background Mask rectangle to cleanly cover printed `[ ]` brackets.
 * 4. Renders LaTeX-free text/numbers in embedded StandardFonts with auto-scaling down to 8.5pt and
 *    sentence-boundary fitting (zero mid-word '...' truncation).
 */
export async function exportFilledCarouselPdf(options: {
  template: CustomPdfTemplate;
  filledValues: Record<string, string>;
  originalPdfBytes?: Uint8Array;
  stock?: StockRecord;
  topic?: string;
}): Promise<Uint8Array> {
  const { template, filledValues, originalPdfBytes, stock, topic } = options;

  let pdfDoc: PDFDocument;
  if (originalPdfBytes && originalPdfBytes.byteLength > 100) {
    pdfDoc = await PDFDocument.load(originalPdfBytes, { ignoreEncryption: true });
  } else if (template.pages.some((p) => p.pagePdfBase64 && p.pagePdfBase64.length > 40)) {
    pdfDoc = await PDFDocument.create();
    for (const pageMeta of template.pages) {
      if (pageMeta.pagePdfBase64 && pageMeta.pagePdfBase64.length > 40) {
        const single = await PDFDocument.load(base64ToUint8(pageMeta.pagePdfBase64), {
          ignoreEncryption: true,
        });
        const [copied] = await pdfDoc.copyPages(single, [0]);
        pdfDoc.addPage(copied);
      } else {
        pdfDoc.addPage([pageMeta.width || 540, pageMeta.height || 675]);
      }
    }
  } else {
    const generatedMaster = await buildMasterTemplatePdfBytes(template);
    pdfDoc = await PDFDocument.load(generatedMaster, { ignoreEncryption: true });
  }

  const fontMap: Record<string, PDFFont> = {
    Helvetica_false: await pdfDoc.embedFont(StandardFonts.Helvetica),
    Helvetica_true: await pdfDoc.embedFont(StandardFonts.HelveticaBold),
    Courier_false: await pdfDoc.embedFont(StandardFonts.Courier),
    Courier_true: await pdfDoc.embedFont(StandardFonts.CourierBold),
    Times_false: await pdfDoc.embedFont(StandardFonts.TimesRoman),
    Times_true: await pdfDoc.embedFont(StandardFonts.TimesRomanBold),
  };

  const pages = pdfDoc.getPages();
  for (const pageMeta of template.pages) {
    const page = pages[pageMeta.pageIndex];
    if (!page) continue;

    // 0. Draw dynamic vector widgets & template-author placeholder cleanup first
    const vectorSpec = buildCarouselVectorSpec({
      template,
      pageIndex: pageMeta.pageIndex,
      filledValues,
      stock,
      topic,
    });
    const hiddenSlotIds = new Set(vectorSpec.hiddenSlotIds);
    drawCarouselVectorOverlaysOnPdfPage(page, vectorSpec, fontMap, sanitizePdfText);

    for (const slot of pageMeta.slots) {
      if (hiddenSlotIds.has(slot.id)) continue;

      const value = filledValues[slot.id] ?? slot.staticValue ?? '';
      let safeText = sanitizePdfText(value);
      if (!safeText) continue;

      // 1. Draw padded Background Mask rectangle covering printed `[ ]` bracket tokens cleanly
      if (slot.maskBgHex && slot.maskBgHex.toLowerCase() !== 'transparent') {
        const maskRgb = hexToRgb01(slot.maskBgHex);
        const pageSize = page.getSize();
        const mx = Math.max(0, slot.x - 2.5);
        const my = Math.max(0, slot.y - 1.5);
        const mw = Math.min(pageSize.width - mx, slot.width + 5);
        const mh = Math.min(pageSize.height - my, slot.height + 3);
        page.drawRectangle({
          x: mx,
          y: my,
          width: mw,
          height: mh,
          color: rgb(maskRgb.r, maskRgb.g, maskRgb.b),
        });
      }

      // 2. Fit & wrap text cleanly inside slot bounding box, auto-scaling smoothly down to 8.5pt
      const font = fontMap[`${slot.fontFamily}_${Boolean(slot.bold)}`] ?? fontMap.Helvetica_false;
      const textRgb = hexToRgb01(slot.textColorHex || computeContrastingTextHex(slot.maskBgHex));
      const innerWidth = Math.max(12, slot.width - 4);
      const minScaleFont = Math.min(slot.fontSize || 12, 8.5);
      let activeFontSize = Math.max(minScaleFont, Math.min(72, slot.fontSize || 12));
      const isSingleLineBox = slot.height <= activeFontSize * 1.9;
      let lines = wrapTextToLines(safeText, font, activeFontSize, innerWidth);
      const lineHeight = () => activeFontSize * 1.2;

      // Auto-scale font size smoothly down to 8.5pt if text approaches box width/height
      while (
        activeFontSize > minScaleFont &&
        (lines.length * lineHeight() > slot.height + 1.5 ||
          (isSingleLineBox && lines.length > 1) ||
          lines.some((ln) => font.widthOfTextAtSize(ln, activeFontSize) > innerWidth))
      ) {
        activeFontSize = Math.max(minScaleFont, Math.round((activeFontSize - 0.5) * 10) / 10);
        lines = wrapTextToLines(safeText, font, activeFontSize, innerWidth);
      }

      const maxVisibleLines = Math.max(1, Math.floor((slot.height + 2.5) / lineHeight()));
      if (lines.length > maxVisibleLines) {
        // Fit cleanly on a sentence/word boundary so we never clip mid-sentence or emit '...'
        const approxChars = Math.max(
          8,
          Math.floor((innerWidth / Math.max(4.5, activeFontSize * 0.52)) * maxVisibleLines * 0.94)
        );
        safeText = fitTextToCharBudget(safeText, approxChars);
        lines = wrapTextToLines(safeText, font, activeFontSize, innerWidth);
      }

      const visibleLines = lines.slice(0, maxVisibleLines);
      const totalTextHeight = visibleLines.length * lineHeight();
      const startY =
        visibleLines.length === 1
          ? slot.y + Math.max(1.5, (slot.height - activeFontSize * 0.72) * 0.5)
          : slot.y +
            slot.height -
            activeFontSize * 0.92 -
            Math.max(0, (slot.height - totalTextHeight) * 0.12);

      for (let li = 0; li < visibleLines.length; li++) {
        const lineStr = visibleLines[li];
        const lineWidth = font.widthOfTextAtSize(lineStr, activeFontSize);
        let drawX = slot.x + 2;
        if (slot.align === 'center') {
          drawX = slot.x + Math.max(1, (slot.width - lineWidth) / 2);
        } else if (slot.align === 'right') {
          drawX = slot.x + Math.max(1, slot.width - lineWidth - 2);
        }

        page.drawText(lineStr, {
          x: drawX,
          y: Math.max(2, startY - li * lineHeight()),
          size: activeFontSize,
          font,
          color: rgb(textRgb.r, textRgb.g, textRgb.b),
        });
      }
    }
  }

  return pdfDoc.save();
}

export function getDayScheduleConfig(dayOfWeek: PublishingDay): WeeklyScheduleSlotConfig {
  return (
    WEEKLY_EDITORIAL_SCHEDULE.find((s) => s.dayOfWeek === dayOfWeek) ??
    WEEKLY_EDITORIAL_SCHEDULE[0]
  );
}

export function getTodayPublishingDay(): PublishingDay {
  const dayIdx = new Date().getDay(); // 0=Sun, 1=Mon ... 6=Sat
  const map: Record<number, PublishingDay> = {
    0: 'Monday',
    1: 'Monday',
    2: 'Tuesday',
    3: 'Wednesday',
    4: 'Thursday',
    5: 'Friday',
    6: 'Saturday',
  };
  return map[dayIdx] ?? 'Monday';
}

export function hydrateTemplatePageCount(template: CustomPdfTemplate): CustomPdfTemplate {
  const pages: PdfTemplatePageData[] = template.pages.map((p, idx) => ({
    ...p,
    pageIndex: idx,
    slots: p.slots.map((s) => ({ ...s, pageIndex: idx })),
  }));
  const totalSlots = pages.reduce((acc, p) => acc + p.slots.length, 0);
  return {
    ...template,
    pages,
    pageCount: pages.length,
    totalSlots,
  };
}
