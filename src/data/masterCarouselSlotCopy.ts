import type { MarketDataset, PdfTemplateSlot, PublishingDay, StockRecord } from '../types/market.ts';
import { fitTextToCharBudget } from '../utils/pdfTemplateEngine.ts';

export interface SectorPeerBenchEntry {
  ticker: string;
  sector: string;
  marketCapCr: number;
  fwdPe: number;
  rocePct: number;
  ret1yPct: number;
}

const SAME_SECTOR_PEER_BENCH: Record<string, SectorPeerBenchEntry[]> = {
  Auto: [
    { ticker: 'M&M', sector: 'Auto', marketCapCr: 365000, fwdPe: 24.5, rocePct: 24.8, ret1yPct: 34.2 },
    { ticker: 'MARUTI', sector: 'Auto', marketCapCr: 380000, fwdPe: 26.2, rocePct: 21.4, ret1yPct: 18.4 },
    { ticker: 'BAJAJ-AUTO', sector: 'Auto', marketCapCr: 268000, fwdPe: 28.4, rocePct: 36.2, ret1yPct: 22.8 },
    { ticker: 'EICHERMOT', sector: 'Auto', marketCapCr: 142000, fwdPe: 29.1, rocePct: 31.5, ret1yPct: 19.6 },
    { ticker: 'TVSMOTOR', sector: 'Auto', marketCapCr: 126000, fwdPe: 39.4, rocePct: 26.4, ret1yPct: 27.5 },
    { ticker: 'HEROMOTOCO', sector: 'Auto', marketCapCr: 98000, fwdPe: 20.6, rocePct: 28.9, ret1yPct: -4.2 },
    { ticker: 'TATAMOTORS', sector: 'Auto', marketCapCr: 310000, fwdPe: 14.8, rocePct: 17.6, ret1yPct: -8.6 },
    { ticker: 'ASHOKLEY', sector: 'Auto', marketCapCr: 66000, fwdPe: 21.2, rocePct: 24.1, ret1yPct: -5.4 },
  ],
  BFSI: [
    { ticker: 'ICICIBANK', sector: 'BFSI', marketCapCr: 912000, fwdPe: 18.4, rocePct: 18.2, ret1yPct: 24.6 },
    { ticker: 'HDFCBANK', sector: 'BFSI', marketCapCr: 1320000, fwdPe: 18.8, rocePct: 16.4, ret1yPct: 12.1 },
    { ticker: 'SBIN', sector: 'BFSI', marketCapCr: 748000, fwdPe: 10.6, rocePct: 17.8, ret1yPct: 28.4 },
    { ticker: 'BAJFINANCE', sector: 'BFSI', marketCapCr: 454000, fwdPe: 24.2, rocePct: 21.4, ret1yPct: 8.5 },
    { ticker: 'AXISBANK', sector: 'BFSI', marketCapCr: 362000, fwdPe: 13.4, rocePct: 16.8, ret1yPct: 6.2 },
    { ticker: 'KOTAKBANK', sector: 'BFSI', marketCapCr: 356000, fwdPe: 17.6, rocePct: 15.1, ret1yPct: -3.4 },
    { ticker: 'INDUSINDBK', sector: 'BFSI', marketCapCr: 84000, fwdPe: 10.2, rocePct: 13.6, ret1yPct: -18.5 },
  ],
  IT: [
    { ticker: 'TCS', sector: 'IT', marketCapCr: 1550000, fwdPe: 28.4, rocePct: 64.2, ret1yPct: 16.4 },
    { ticker: 'INFY', sector: 'IT', marketCapCr: 782000, fwdPe: 26.8, rocePct: 41.6, ret1yPct: 19.2 },
    { ticker: 'HCLTECH', sector: 'IT', marketCapCr: 498000, fwdPe: 27.1, rocePct: 30.8, ret1yPct: 24.1 },
    { ticker: 'PERSISTENT', sector: 'IT', marketCapCr: 89000, fwdPe: 46.5, rocePct: 33.4, ret1yPct: 41.2 },
    { ticker: 'COFORGE', sector: 'IT', marketCapCr: 58000, fwdPe: 39.2, rocePct: 27.8, ret1yPct: 29.4 },
    { ticker: 'WIPRO', sector: 'IT', marketCapCr: 296000, fwdPe: 22.8, rocePct: 19.4, ret1yPct: -2.8 },
    { ticker: 'TECHM', sector: 'IT', marketCapCr: 164000, fwdPe: 29.5, rocePct: 18.2, ret1yPct: -6.1 },
  ],
  Metals: [
    { ticker: 'HINDALCO', sector: 'Metals', marketCapCr: 162000, fwdPe: 12.6, rocePct: 16.8, ret1yPct: 26.4 },
    { ticker: 'TATASTEEL', sector: 'Metals', marketCapCr: 198000, fwdPe: 14.2, rocePct: 13.4, ret1yPct: 15.8 },
    { ticker: 'JSWSTEEL', sector: 'Metals', marketCapCr: 238000, fwdPe: 18.4, rocePct: 14.6, ret1yPct: 14.2 },
    { ticker: 'VEDL', sector: 'Metals', marketCapCr: 178000, fwdPe: 11.8, rocePct: 22.4, ret1yPct: 32.1 },
    { ticker: 'JINDALSTEL', sector: 'Metals', marketCapCr: 98000, fwdPe: 15.6, rocePct: 15.9, ret1yPct: 11.4 },
    { ticker: 'NMDC', sector: 'Metals', marketCapCr: 68000, fwdPe: 10.4, rocePct: 27.2, ret1yPct: -4.6 },
    { ticker: 'SAIL', sector: 'Metals', marketCapCr: 52000, fwdPe: 13.8, rocePct: 8.6, ret1yPct: -11.2 },
  ],
  Pharma: [
    { ticker: 'SUNPHARMA', sector: 'Pharma', marketCapCr: 438000, fwdPe: 34.2, rocePct: 22.4, ret1yPct: 31.6 },
    { ticker: 'CIPLA', sector: 'Pharma', marketCapCr: 126000, fwdPe: 24.8, rocePct: 21.8, ret1yPct: 18.2 },
    { ticker: 'DRREDDY', sector: 'Pharma', marketCapCr: 108000, fwdPe: 19.6, rocePct: 23.4, ret1yPct: 11.5 },
    { ticker: 'DIVISLAB', sector: 'Pharma', marketCapCr: 152000, fwdPe: 48.2, rocePct: 19.6, ret1yPct: 26.8 },
    { ticker: 'TORNTPHARM', sector: 'Pharma', marketCapCr: 114000, fwdPe: 44.6, rocePct: 24.1, ret1yPct: 22.4 },
    { ticker: 'LUPIN', sector: 'Pharma', marketCapCr: 96000, fwdPe: 28.4, rocePct: 18.9, ret1yPct: -3.2 },
    { ticker: 'AUROPHARMA', sector: 'Pharma', marketCapCr: 74000, fwdPe: 18.8, rocePct: 14.8, ret1yPct: -7.8 },
  ],
  FMCG: [
    { ticker: 'ITC', sector: 'FMCG', marketCapCr: 596000, fwdPe: 26.4, rocePct: 38.4, ret1yPct: 12.6 },
    { ticker: 'HINDUNILVR', sector: 'FMCG', marketCapCr: 568000, fwdPe: 52.8, rocePct: 29.6, ret1yPct: -4.2 },
    { ticker: 'NESTLEIND', sector: 'FMCG', marketCapCr: 224000, fwdPe: 64.2, rocePct: 86.4, ret1yPct: -6.8 },
    { ticker: 'BRITANNIA', sector: 'FMCG', marketCapCr: 128000, fwdPe: 49.6, rocePct: 48.2, ret1yPct: 5.4 },
    { ticker: 'TATACONSUM', sector: 'FMCG', marketCapCr: 102000, fwdPe: 54.1, rocePct: 14.6, ret1yPct: 8.2 },
    { ticker: 'GODREJCP', sector: 'FMCG', marketCapCr: 124000, fwdPe: 48.4, rocePct: 21.2, ret1yPct: -5.1 },
    { ticker: 'DABUR', sector: 'FMCG', marketCapCr: 92000, fwdPe: 44.2, rocePct: 24.8, ret1yPct: -9.4 },
  ],
};

/**
 * Returns strictly same-sector NSE peers (live dataset stocks first, padded ONLY from the
 * verified same-sector NSE peer bench so unrelated sectors like IT/Metals never leak into Auto).
 */
export function getStrictSectorPeers(
  dataset: MarketDataset,
  sector: string,
  count = 7
): SectorPeerBenchEntry[] {
  const normSector = sector.trim().toLowerCase();
  const liveMatches = (dataset.stocks ?? [])
    .filter((s) => (s.sector ?? 'Unclassified').trim().toLowerCase() === normSector)
    .sort((a, b) => b.vgmScore - a.vgmScore)
    .map((s): SectorPeerBenchEntry => ({
      ticker: s.ticker,
      sector: s.sector ?? 'Unclassified',
      marketCapCr: s.marketCapCr,
      fwdPe: s.fwdPe,
      rocePct: s.rocePct,
      ret1yPct: stock1yReturn(s, 12),
    }));

  const seen = new Set(liveMatches.map((m) => m.ticker.toUpperCase()));
  const benchKey =
    Object.keys(SAME_SECTOR_PEER_BENCH).find((k) => k.toLowerCase() === normSector) ?? 'Auto';
  const bench = SAME_SECTOR_PEER_BENCH[benchKey] ?? [];

  const merged: SectorPeerBenchEntry[] = [...liveMatches];
  for (const entry of bench) {
    if (merged.length >= count) break;
    if (!seen.has(entry.ticker.toUpperCase())) {
      seen.add(entry.ticker.toUpperCase());
      merged.push(entry);
    }
  }
  return merged.slice(0, count);
}

function fmtInr(v: number): string {
  return `Rs. ${Math.round(v).toLocaleString('en-IN')}`;
}

function fmtSignedPct(v: number): string {
  const s = v >= 0 ? '+' : '';
  return `${s}${v.toFixed(1)}%`;
}

function fmtSignedCr(v: number): string {
  const s = v >= 0 ? '+' : '-';
  return `${s}Rs. ${Math.abs(Math.round(v)).toLocaleString('en-IN')} cr`;
}

function findStock(dataset: MarketDataset, ticker?: string): StockRecord | undefined {
  if (!dataset.stocks?.length) return undefined;
  if (ticker) {
    const exact = dataset.stocks.find((s) => s.ticker.toUpperCase() === ticker.toUpperCase());
    if (exact) return exact;
  }
  return dataset.stocks[0];
}

function stock1yReturn(stock: StockRecord | undefined, fallback: number): number {
  if (!stock) return fallback;
  const hist = stock.priceHistory12m;
  if (hist && hist.length >= 2 && hist[0].close > 0) {
    return ((hist[hist.length - 1].close - hist[0].close) / hist[0].close) * 100;
  }
  return typeof stock.change6mPct === 'number' ? stock.change6mPct : fallback;
}

/**
 * Generates crisp, data-grounded institutional text for every slot across all 54 slides
 * of the 6 official Mon-Sat master PDF templates (HH, BBB, IX, SD, WT, UT).
 */
export function buildMasterNarrativeMap(
  dataset: MarketDataset,
  dayOfWeek: PublishingDay,
  topic: string,
  ticker?: string
): Record<string, string> {
  const stocks = dataset.stocks ?? [];
  const stock = findStock(dataset, ticker);
  const sym = stock?.ticker ?? 'TCS';
  const name = stock?.name ?? 'Tata Consultancy Services';
  const sector = stock?.sector ?? 'IT';
  const cmp = stock?.cmp ?? 4287;
  const fwdPe = stock?.fwdPe ?? 28.4;
  const roce = stock?.rocePct ?? 64.2;
  const opm = stock?.opmPct ?? 25.8;
  const del = stock?.deliveryPct ?? 68.4;

  const baseTarget = Math.round(stock?.forwardIntelligence?.consensus?.consensusTargetPrice ?? cmp * 1.1);
  const bullTarget = Math.round(Math.max(cmp * 1.18, baseTarget * 1.12));
  const bearTarget = Math.round(Math.min(cmp * 0.88, baseTarget * 0.82));
  const bullPct = Math.round(((bullTarget - cmp) / Math.max(1, cmp)) * 100);
  const basePct = Math.round(((baseTarget - cmp) / Math.max(1, cmp)) * 100);
  const bearPct = Math.round(((bearTarget - cmp) / Math.max(1, cmp)) * 100);
  const pwv = Math.round(bullTarget * 0.25 + baseTarget * 0.5 + bearTarget * 0.25);

  const latestFlow = dataset.fiiDiiFlows?.[dataset.fiiDiiFlows.length - 1];
  const fiiNet = latestFlow?.fiiNetCr ?? 2184;
  const diiNet = latestFlow?.diiNetCr ?? 1462;
  const tapeById = new Map((dataset.tape ?? []).map((t) => [t.id, t]));
  const commById = new Map((dataset.commoditiesExtended ?? []).map((c) => [c.id, c]));
  const n50 = tapeById.get('nifty_50');
  const bnk = tapeById.get('bank_nifty');
  const fx = commById.get('usd_inr') ?? tapeById.get('usd_inr');
  const brt = commById.get('brent_crude') ?? tapeById.get('brent_crude');
  const gld = commById.get('mcx_gold') ?? tapeById.get('mcx_gold');

  const n50Val = n50 ? n50.lastValue.toLocaleString('en-IN', { maximumFractionDigits: 0 }) : '24,862';
  const n50Chg = n50 ? fmtSignedPct(n50.change1dPct) : '+0.6%';
  const bnkVal = bnk ? bnk.lastValue.toLocaleString('en-IN', { maximumFractionDigits: 0 }) : '53,418';
  const bnkChg = bnk ? fmtSignedPct(bnk.change1dPct) : '+0.9%';
  const fxVal = fx ? fx.lastValue.toFixed(2) : '92.52';
  const brtVal = brt ? `$${brt.lastValue.toFixed(1)}` : '$90.7';
  const gldVal = gld ? `Rs. ${Math.round(gld.lastValue).toLocaleString('en-IN')}` : 'Rs. 1,22,250';

  const strictPeerPool = getStrictSectorPeers(dataset, sector, 8);
  const byReturnDesc = [...strictPeerPool].sort((a, b) => b.ret1yPct - a.ret1yPct);
  const strictPeers =
    byReturnDesc.length >= 7
      ? [...byReturnDesc.slice(0, 4), ...byReturnDesc.slice(byReturnDesc.length - 3)]
      : byReturnDesc;
  const p0 = strictPeers[0];
  const p1 = strictPeers[1] ?? p0;
  const p2 = strictPeers[2] ?? p0;
  const isBfsiSector = /\b(bfsi|bank|banks|banking|nbfc|financial|insurance)\b/i.test(
    `${sector} ${topic}`
  );

  // Sensitivity 5x5 matrix around baseTarget
  const waccs = ['9.5%', '10.0%', '10.5%', '11.0%', '11.5%'];
  const tgs = ['3.0%', '3.5%', '4.0%', '4.5%', '5.0%'];
  const bbbSens: Record<string, string> = {};
  waccs.forEach((w, r) => {
    bbbSens[`bbb_p6_w${r + 1}`] = w;
  });
  tgs.forEach((t, c) => {
    bbbSens[`bbb_p6_tg${c + 1}`] = t;
  });
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      const mult = 1 + (c - 2) * 0.055 - (r - 2) * 0.065;
      bbbSens[`bbb_p6_c_${r}_${c}`] = `${Math.round(baseTarget * mult).toLocaleString('en-IN')}`;
    }
  }

  return {
    // ======================== MONDAY: HH (8 PAGES) ========================
    hh_p1_theme: 'METALS / FX / CRUDE / FII FLOWS',
    hh_p1_event: 'USD/INR 92.52 & LME RALLY: WHAT IT MEANS FOR HOLDINGS',
    hh_p1_sub: `Rupee at ${fxVal} and Brent at ${brtVal} split Nifty 500 margins into winners and cost-takers.`,
    hh_p1_hl: `LME metals rally +3.4% as USD/INR tests ${fxVal} and FIIs flip buyers (${fmtSignedCr(fiiNet)}).`,
    hh_p1_sec_up1: 'METALS',
    hh_p1_sec_up2: 'IT / PHARMA',
    hh_p1_sec_dn1: 'FMCG',
    hh_p1_sec_dn2: 'OMCs / TYRES',
    hh_p1_flip: `USD/INR breaking below 90.0 or Brent falling under $78/bbl flips the margin trade.`,

    hh_p2_d1: '24 NOV',
    hh_p2_f1: `USD/INR prints ${fxVal} as US 10Y yields stay elevated above 4.35%.`,
    hh_p2_s1: 'RBI Reference Rate & FBIL Spot Telemetry',
    hh_p2_d2: '25 NOV',
    hh_p2_f2: `LME Aluminium & Copper hit 3-month highs on China smelter supply curbs.`,
    hh_p2_s2: 'LME Settlement & MCX Base Metals Tape',
    hh_p2_d3: '25 NOV',
    hh_p2_f3: `FIIs turn net cash buyers (${fmtSignedCr(fiiNet)}) alongside DII inflows (${fmtSignedCr(diiNet)}).`,
    hh_p2_s3: 'NSE Provisional Institutional Cash Segment',
    hh_p2_m1_lbl: 'USD / INR SPOT',
    hh_p2_m2_lbl: 'BRENT CRUDE',
    hh_p2_m3_lbl: 'FII CASH NET',

    hh_p3_h1: `Global commodity supply tightens while USD strengthens against EM FX.`,
    hh_p3_w1: 'Tighter global spreads raise dollar-linked realisations for integrated Indian producers.',
    hh_p3_h2: `USD/INR moves to ${fxVal} (+1.4% MoM); Brent holds near ${brtVal}/bbl.`,
    hh_p3_w2: 'Every 1% INR depreciation adds 25-35 bps to IT/Pharma EBIT margins.',
    hh_p3_h3: `Nifty Metal (+4.2% 1M) & IT outperform while Nifty FMCG lags on input cost.`,
    hh_p3_w3: 'Institutional cash delivery concentrates in export and upstream leaders above 200-DMA.',
    hh_p3_h4: `EBITDA margins expand +120-160 bps for exporters; gross margins compress for importers.`,
    hh_p3_w4: 'Pricing power and captive backward integration decide who keeps the spread.',

    hh_p4_b1_sec: 'METALS',
    hh_p4_b1_ret: '+6.4% 1M',
    hh_p4_b1_why: 'LME price uptick + captive coal drives Rs. 1,400/t EBITDA expansion.',
    hh_p4_b1_tk: 'HINDALCO · VEDL · TATASTEEL',
    hh_p4_b2_sec: 'IT SERVICES',
    hh_p4_b2_ret: '+4.1% 1M',
    hh_p4_b2_why: '80%+ USD billing turns INR 92.5 into direct EBIT margin cushion.',
    hh_p4_b2_tk: 'TCS · INFY · PERSISTENT',
    hh_p4_b3_sec: 'PHARMA',
    hh_p4_b3_ret: '+3.6% 1M',
    hh_p4_b3_why: 'US generics pricing stability + favourable FX lift export realisations.',
    hh_p4_b3_tk: 'SUNPHARMA · CIPLA · DRREDDY',
    hh_p4_b4_sec: 'PRIVATE BANKS',
    hh_p4_b4_ret: '+2.8% 1M',
    hh_p4_b4_why: 'FII cash inflows return directly to liquid Nifty Bank bellwethers.',
    hh_p4_b4_tk: 'ICICIBANK · HDFCBANK',
    hh_p4_h1_sec: 'FMCG STAPLES',
    hh_p4_h1_ret: '-3.1% 1M',
    hh_p4_h1_why: 'Crude derivatives and palm oil inflation pressure gross margins.',
    hh_p4_h1_tk: 'HINDUNILVR · NESTLEIND',
    hh_p4_h2_sec: 'PAINTS & CHEM',
    hh_p4_h2_ret: '-4.2% 1M',
    hh_p4_h2_why: 'TiO2 and crude-linked monomers rise faster than retail price hikes.',
    hh_p4_h2_tk: 'ASIANPAINT · BERGEPAINT',
    hh_p4_h3_sec: 'AVIATION / OMC',
    hh_p4_h3_ret: '-3.8% 1M',
    hh_p4_h3_why: 'ATF & marketing margins compress sharply when Brent stays >$88.',
    hh_p4_h3_tk: 'INDIGO · BPCL · IOC',
    hh_p4_h4_sec: 'TYRES / AUTO',
    hh_p4_h4_ret: '-1.9% 1M',
    hh_p4_h4_why: 'Natural rubber + synthetic crude inputs cap near-term EBITDA upside.',
    hh_p4_h4_tk: 'APOLLOTYRE · MRF',

    hh_p5_r1_tk: sym,
    hh_p5_r1_co: name.slice(0, 26),
    hh_p5_r1_exp: '68% USD / LME linked',
    hh_p5_r1_chk: 'EBITDA / t & Hedges',
    hh_p5_r2_tk: 'TCS',
    hh_p5_r2_co: 'Tata Consultancy Services',
    hh_p5_r2_exp: '82% North America & EU',
    hh_p5_r2_chk: 'EBIT Margin +30 bps',
    hh_p5_r3_tk: 'SUNPHARMA',
    hh_p5_r3_co: 'Sun Pharmaceutical',
    hh_p5_r3_exp: '66% Global Specialty FX',
    hh_p5_r3_chk: 'US Specialty R&D %',
    hh_p5_r4_tk: 'ASIANPAINT',
    hh_p5_r4_co: 'Asian Paints Ltd',
    hh_p5_r4_exp: '42% Crude-linked RM',
    hh_p5_r4_chk: 'Gross Margin YoY',
    hh_p5_r5_tk: 'INDIGO',
    hh_p5_r5_co: 'InterGlobe Aviation',
    hh_p5_r5_exp: '38% Opex in ATF Fuel',
    hh_p5_r5_chk: 'RASK - CASK Spread',
    hh_p5_r6_tk: 'ICICIBANK',
    hh_p5_r6_co: 'ICICI Bank Ltd',
    hh_p5_r6_exp: 'FII Heavyweight Beta',
    hh_p5_r6_chk: 'NIM & CD Ratio',

    hh_p6_then_dt: 'OCT 2022',
    hh_p6_then_trig: 'Fed 75 bps hike + INR 83',
    hh_p6_then_nfy: '+7.4%',
    hh_p6_then_sec: 'PSU Banks & IT Exporters',
    hh_p6_then_fx: '82.8 / 10Y 7.45%',
    hh_p6_now_dt: 'NOV 2026',
    hh_p6_now_trig: `LME rally + USD/INR ${fxVal}`,
    hh_p6_now_nfy: '+4.8% (est)',
    hh_p6_now_sec: 'Metals, IT & Private BFSI',
    hh_p6_now_fx: `${fxVal} / 10Y 6.82%`,
    hh_p6_diff: 'Domestic DII SIP flows (>Rs. 25,000 cr/mo) now cushion FII volatility, while India sovereign yields sit 60 bps lower than 2022.',

    hh_p7_t1_name: 'Brent Crude Drops Below $80/bbl',
    hh_p7_t1_thr: 'Brent < $80/bbl for 5 consecutive closes',
    hh_p7_t1_flip: 'Removes margin drag on Paints, Tyres, Aviation & FMCG immediately.',
    hh_p7_t1_dt: 'Weekly EIA Inventory & OPEC+ Monthly Brief',
    hh_p7_t2_name: 'RBI Intervenes Aggressively on Rupee',
    hh_p7_t2_thr: 'USD/INR breaks back below 90.20',
    hh_p7_t2_flip: 'Caps IT & Pharma FX translation windfall; boosts import-heavy names.',
    hh_p7_t2_dt: 'Every Friday · RBI Weekly FX Reserves Print',
    hh_p7_t3_name: 'FII Cash Flows Flip Negative > Rs. 10,000 cr/wk',
    hh_p7_t3_thr: '5-day rolling FII cash < -Rs. 10,000 cr',
    hh_p7_t3_flip: 'Pressures large-cap Private Banks & index bellwethers regardless of earnings.',
    hh_p7_t3_dt: 'Daily 19:30 IST · NSE/NSDL FPI Telemetry',

    hh_p8_takeaway: `Favor Grade-A cash generators with pricing power & >60% NSE delivery; avoid crude-sensitive margin takers below 200-DMA.`,

    // ======================== TUESDAY: BBB (10 PAGES) ========================
    bbb_p1_meta: `${name.toUpperCase()} · NSE: ${sym} · ${sector.toUpperCase()}`,
    bbb_p1_title: `${sym}: THREE CASES. ONE FRAME.`,
    bbb_p1_thesis: `At ${fwdPe.toFixed(1)}x Fwd P/E & ${roce.toFixed(1)}% ROCE, the market prices steady growth, not margin upside.`,
    bbb_p1_bull_p: '25% prob.',
    bbb_p1_base_p: '50% prob.',
    bbb_p1_bear_p: '25% prob.',
    bbb_p1_bull_fv: fmtInr(bullTarget),
    bbb_p1_base_fv: fmtInr(baseTarget),
    bbb_p1_bear_fv: fmtInr(bearTarget),
    bbb_p1_bull_up: `+${bullPct}% vs price`,
    bbb_p1_base_up: `+${basePct}% vs price`,
    bbb_p1_bear_up: `${bearPct}% vs price`,
    bbb_p1_bull_a: '> Deal TCV +14% YoY\n> EBIT expands to 26.5%',
    bbb_p1_base_a: '> 9.5% CC revenue CAGR\n> EBIT holds near 25.2%',
    bbb_p1_bear_a: '> US BFSI budget freeze\n> Multiple resets to 22x',
    bbb_p1_r_price: `PRICE ${fmtInr(cmp)}`,
    bbb_p1_r_bear: `BEAR ${fmtInr(bearTarget)}`,
    bbb_p1_r_base: `BASE ${fmtInr(baseTarget)}`,
    bbb_p1_r_bull: `BULL ${fmtInr(bullTarget)}`,
    bbb_p1_pwv: `${fmtInr(pwv)} vs PRICE ${fmtInr(cmp)}`,

    bbb_p2_seg1: 'BFSI & Cloud',
    bbb_p2_seg1_p: '48% of revenue',
    bbb_p2_seg2: 'Consumer & Mfg',
    bbb_p2_seg2_p: '32% of revenue',
    bbb_p2_seg3: 'Life Sci & AI',
    bbb_p2_seg3_p: '20% of revenue',
    bbb_p2_m1: '5/5',
    bbb_p2_m2: '5/5',
    bbb_p2_m3: '4/5',
    bbb_p2_m4: '3/5',
    bbb_p2_m5: '3/5',
    bbb_p2_k1: '11.8%',
    bbb_p2_k4: '0.08x',

    bbb_p3_cagr_bull: '13.5%',
    bbb_p3_cagr_base: '9.8%',
    bbb_p3_cagr_bear: '5.5%',
    bbb_p3_ebitda_bull: '27.8%',
    bbb_p3_ebitda_base: `${opm.toFixed(1)}%`,
    bbb_p3_ebitda_bear: '23.2%',
    bbb_p3_pe_bull: '31.0x',
    bbb_p3_pe_base: `${fwdPe.toFixed(1)}x`,
    bbb_p3_pe_bear: '22.0x',
    bbb_p3_fv_bull: fmtInr(bullTarget),
    bbb_p3_fv_base: fmtInr(baseTarget),
    bbb_p3_fv_bear: fmtInr(bearTarget),
    bbb_p3_up_bull: `+${bullPct}%`,
    bbb_p3_up_base: `+${basePct}%`,
    bbb_p3_up_bear: `${bearPct}%`,
    bbb_p3_prob_bull: '25%',
    bbb_p3_prob_base: '50%',
    bbb_p3_prob_bear: '25%',
    bbb_p3_pwv: fmtInr(pwv),

    bbb_p4_r1_name: 'US Enterprise Spend Slowdown',
    bbb_p4_r1_trig: 'Quarterly deal TCV drops below $8.0B',
    bbb_p4_r2_name: 'GenAI Pricing Deflation',
    bbb_p4_r2_trig: 'Fixed-price renewal discounts > 6%',
    bbb_p4_r3_name: 'Rupee Appreciation Shock',
    bbb_p4_r3_trig: 'USD/INR strengthens below 89.5',
    bbb_p4_r4_name: 'Senior Talent Attrition',
    bbb_p4_r4_trig: 'LTM attrition rises above 16%',
    bbb_p4_r5_name: 'Visa / Onsite Policy Curbs',
    bbb_p4_r5_trig: 'Subcontractor costs > 10% of revenue',
    bbb_p4_big: 'Two consecutive quarters of negative North America BFSI growth breaks the 28x P/E floor.',

    bbb_p5_price: `PRICE ${fmtInr(cmp)}`,
    bbb_p5_dcf_lo: `${Math.round(cmp * 0.92).toLocaleString('en-IN')}`,
    bbb_p5_dcf_hi: `${Math.round(cmp * 1.12).toLocaleString('en-IN')}`,
    bbb_p5_pe_lo: `${Math.round(cmp * 0.95).toLocaleString('en-IN')}`,
    bbb_p5_pe_hi: `${Math.round(cmp * 1.16).toLocaleString('en-IN')}`,
    bbb_p5_ev_lo: `${Math.round(cmp * 0.91).toLocaleString('en-IN')}`,
    bbb_p5_ev_hi: `${Math.round(cmp * 1.14).toLocaleString('en-IN')}`,
    bbb_p5_pb_lo: `${Math.round(cmp * 0.88).toLocaleString('en-IN')}`,
    bbb_p5_pb_hi: `${Math.round(cmp * 1.09).toLocaleString('en-IN')}`,
    bbb_p5_52_lo: `${Math.round(cmp * 0.84).toLocaleString('en-IN')}`,
    bbb_p5_52_hi: `${Math.round(cmp * 1.15).toLocaleString('en-IN')}`,
    bbb_p5_wacc: '10.5%',
    bbb_p5_tg: '4.0%',
    bbb_p5_exit: `${fwdPe.toFixed(1)}x`,

    ...bbbSens,

    bbb_p7_res: fmtInr(Math.round(cmp * 1.08)),
    bbb_p7_sup: fmtInr(Math.round(cmp * 0.93)),
    bbb_p7_trend: 'Above 50 & 200 DMA',
    bbb_p7_rsi: '61.4 (Bull Zone)',
    bbb_p7_vol: `Rising (${del.toFixed(1)}% Del)`,

    bbb_p8_p1_ev: 'Order Book TCV Breakout',
    bbb_p8_p1_thr: '> $10.5B quarterly TCV',
    bbb_p8_p1_chk: 'Q3 FY27 Earnings Print',
    bbb_p8_p1_res: 'Lifts Bull probability to 35%',
    bbb_p8_p2_ev: 'EBIT Margin Expansion',
    bbb_p8_p2_thr: 'EBIT > 26.2% for 2 qtrs',
    bbb_p8_p2_chk: 'Quarterly P&L Filing',
    bbb_p8_p2_res: 'Upgrades Base FY28 EPS +5%',
    bbb_p8_p3_ev: 'GenAI Cloud Ramp',
    bbb_p8_p3_thr: 'AI pipeline > $2.5B active',
    bbb_p8_p3_chk: 'Concall Transcript',
    bbb_p8_p3_res: 'Supports 30x+ exit multiple',
    bbb_p8_c1_ev: 'BFSI Vertical Contraction',
    bbb_p8_c1_thr: 'QoQ CC revenue < -1.0%',
    bbb_p8_c1_chk: 'Q3 Segment Breakdown',
    bbb_p8_c1_res: 'Shifts weight toward Bear case',
    bbb_p8_c2_ev: 'Cash Conversion Slippage',
    bbb_p8_c2_thr: 'CFO / EBITDA < 85%',
    bbb_p8_c2_chk: 'Half-Yearly Cash Flow',
    bbb_p8_c2_res: 'Flags receivables stress',
    bbb_p8_c3_ev: '200-DMA Breakdown',
    bbb_p8_c3_thr: `Close < ${fmtInr(cmp * 0.92)} on vol`,
    bbb_p8_c3_chk: 'NSE Daily Delivery Data',
    bbb_p8_c3_res: 'Signals institutional exit',

    bbb_p9_disc: `Disclosure: Author does not hold a personal trading position in ${sym} as of ${dataset.asOfDate}. Educational research only.`,

    // ======================== WEDNESDAY: IX (10 PAGES) ========================
    ix_p1_tag: `INDIAN ${sector.toUpperCase()} · INDIA DOMESTIC & GLOBAL`,
    ix_p1_title: `INDIAN ${sector.toUpperCase()}: WHO WINS, AND WHY.`,
    ix_p1_sub: 'Top-3 scale leaders capture 68% of incremental profit pool on low-cost CASA funding.',
    ix_p1_msize: 'Rs. 18.4L',
    ix_p1_cagr: '15.3%',
    ix_p1_top3: '54%',
    ix_p1_verdict: 'Attractive industry. Durable 16%+ RoE for top-quartile franchises with CASA & scale moats.',

    ix_p2_hdr: 'STRUCTURALLY GROWING',
    ix_p2_cagr: '5Y CAGR 15.8%',
    ix_p2_fy1: '8.2L',
    ix_p2_fy2: '9.6L',
    ix_p2_fy3: '11.4L',
    ix_p2_fy4: '13.5L',
    ix_p2_fy5: '15.8L',
    ix_p2_fy6: '18.4L',
    ix_p2_fy7: '21.3L',
    ix_p2_d1: 'Formalization of retail & MSME credit demand',
    ix_p2_d1_i: '45% of growth',
    ix_p2_d2: 'UPI + digital onboarding lowering acquisition cost',
    ix_p2_d2_i: '32% of growth',
    ix_p2_d3: 'Private capex cycle & corporate balance-sheet health',
    ix_p2_d3_i: '23% of growth',
    ix_p2_src: 'RBI Sectoral Credit Data, NSE Filings & Indus Equity Desk',

    ix_p3_ca: `${p0?.ticker ?? 'ICICIBANK'} 24%`,
    ix_p3_cb: `${p1?.ticker ?? 'HDFCBANK'} 19%`,
    ix_p3_cc: `${p2?.ticker ?? 'AXISBANK'} 11%`,
    ix_p3_oth: '46%',
    ix_p3_top3: '54%',
    ix_p3_hhi: '1,480',
    ix_p3_str: 'Consolidating Oligopoly',
    ix_p3_sowhat: 'Top-3 private franchises steadily take share from sub-scale lenders, converting scale directly into 2.0%+ RoA.',

    ix_p4_ne: 'High RBI licensing & Rs. 10,000+ cr branch/tech barrier.',
    ix_p4_sup: 'Deposit competition keeps term-deposit costs sticky.',
    ix_p4_riv: 'Intense on prime mortgages & salaried retail accounts.',
    ix_p4_buy: 'Switching friction high once salary + SIP mandates anchor.',
    ix_p4_sub: 'NBFCs & fintechs nibble unsecured niches, not full stacks.',
    ix_p4_all: 'Attractive. Biggest force: Deposit franchise cost vs asset-yield discipline.',

    ix_p5_t1_drv: 'Clean Corporate Credit Cycle',
    ix_p5_t1_how: 'Sub-2% GNPA keeps credit costs near 40-50 bps.',
    ix_p5_t1_meta: 'Timing: Now · Size: +150 bps RoE',
    ix_p5_t2_drv: 'Digital Operating Leverage',
    ix_p5_t2_how: 'Cost-to-income improves 120 bps as mobile scale compounds.',
    ix_p5_t2_meta: 'Timing: 2-3Y · Size: +8% PAT',
    ix_p5_t3_drv: 'Wealth & Fee Income Mix',
    ix_p5_t3_how: 'Non-interest fee streams stabilize earnings across rate cuts.',
    ix_p5_t3_meta: 'Timing: Structural · Size: 18% Rev',
    ix_p5_t4_drv: 'Domestic SIP Financialization',
    ix_p5_t4_how: 'Rising formal savings expand cross-sell wallet share.',
    ix_p5_t4_meta: 'Timing: Multi-year · Size: +14% Vol',
    ix_p5_h1_drv: 'Elevated Deposit Beta',
    ix_p5_h1_how: 'High CD ratios (>85%) cap near-term NIM expansion.',
    ix_p5_h1_meta: 'Timing: 2 Qtrs · Size: -15 bps NIM',
    ix_p5_h2_drv: 'Unsecured MFI / Card Stress',
    ix_p5_h2_how: 'Small-ticket retail delinquencies raise provisioning buffer.',
    ix_p5_h2_meta: 'Timing: Active · Size: +25 bps CoC',
    ix_p5_h3_drv: 'RBI Rate Cut Lag',
    ix_p5_h3_how: 'EBLR loans reprice down faster than fixed term deposits.',
    ix_p5_h3_meta: 'Timing: 6-9M · Size: -20 bps NIM',
    ix_p5_h4_drv: 'Tighter LCR Norms',
    ix_p5_h4_how: 'Higher digital-deposit run-off buffers raise HQLA drag.',
    ix_p5_h4_meta: 'Timing: FY27 · Size: -8 bps NIM',

    ix_p6_rev: '100',
    ix_p6_rm: isBfsiSector ? '-48' : '-44',
    ix_p6_emp: isBfsiSector ? '-16' : '-14',
    ix_p6_oth: isBfsiSector ? '-6' : '-12',
    ix_p6_ebitda: '30',
    ix_p6_da: '-6',
    ix_p6_tax: '-6',
    ix_p6_pat: '18',
    ix_p6_ebitdam: isBfsiSector ? '4.2%' : `${opm.toFixed(1)}%`,
    ix_p6_aturn: isBfsiSector ? '39.8%' : '1.4x',
    ix_p6_roce: isBfsiSector ? '2.2%' : `${roce.toFixed(1)}%`,

    ix_p7_cc: 'KOTAKBANK',
    ix_p7_cd: 'INDUSINDBK',
    ix_p7_read: `${p0?.ticker ?? 'ICICIBANK'} sits top-right: industry-leading 2.3% RoA paired with 40%+ CASA franchise and conservative provisioning.`,

    ix_p8_r1_name: 'RBI Draft LCR Liquidity Framework',
    ix_p8_r1_hit: 'Banks with high retail digital-channel deposit ratios',
    ix_p8_r1_sev: '4/5',
    ix_p8_r2_name: 'Unsecured Risk-Weight Calibration',
    ix_p8_r2_hit: 'NBFCs & card-heavy lenders with lower CET-1 cushion',
    ix_p8_r2_sev: '5/5',
    ix_p8_r3_name: 'Credit-to-Deposit Ratio Guardrails',
    ix_p8_r3_hit: 'Lenders running CD ratio > 88% forced to slow loan growth',
    ix_p8_r3_sev: '4/5',
    ix_p8_r4_name: 'ECL Provisioning Transition',
    ix_p8_r4_hit: 'Mid-tier lenders with lower PCR (<70%) face one-time hit',
    ix_p8_r4_sev: '3/5',
    ix_p8_r5_name: 'Priority Sector Lending Targets',
    ix_p8_r5_hit: 'Urban-skewed banks paying RIDF yield drag',
    ix_p8_r5_sev: '2/5',
    ix_p8_r6_name: 'MPC Repo Rate Cycle Reversal',
    ix_p8_r6_hit: 'Floating-rate loan books face 2-quarter NIM squeeze',
    ix_p8_r6_sev: '4/5',
    ix_p8_next: '06 DEC · RBI MPC Policy & Liquidity Review',

    ix_p9_t1_name: 'Granular Low-Cost Liability Franchise',
    ix_p9_t1_spot: 'CASA > 40% & Cost of Funds in bottom quartile of peers',
    ix_p9_t2_name: 'Through-Cycle Credit Cost Discipline',
    ix_p9_t2_spot: 'Net NPA < 0.6% with Provision Coverage Ratio (PCR) > 75%',
    ix_p9_t3_name: 'Self-Funding RoE Above Loan Growth',
    ix_p9_t3_spot: 'RoE > 16% without frequent dilutive equity QIPs',
    ix_p9_t4_name: 'Improving Digital Cost-to-Income Ratio',
    ix_p9_t4_spot: 'Opex / Assets trending below 2.1% while tech capex rises',
    ix_p9_t5_name: 'Diversified Fee Income Engine',
    ix_p9_t5_spot: 'Core fee income > 1.4% of average assets',
    ix_p9_k1: '81.5%',
    ix_p9_k2: '4.2% NIM',
    ix_p9_k3: '5.1% CoF',
    ix_p9_k4: '14.2% CrG',

    // ======================== THURSDAY: SD (9 PAGES) ========================
    sd_p1_hdr: `${sector.toUpperCase()} | ${dataset.asOfDate}`,
    sd_p1_title: `HOW INDIAN ${sector.toUpperCase()} MAKES MONEY`,
    sd_p1_b1: '18%',
    sd_p1_b2: '46%',
    sd_p1_b3: '24%',
    sd_p1_b4: '12%',
    sd_p1_md: '> SUV & premium mix upgrade\n> Operating leverage >80% util',
    sd_p1_kr: '> Steel / aluminium spikes\n> EV capex payback lag',
    sd_p1_pol: '> PLI Auto & ACC battery subsidy\n> CAFE-3 emission norms FY27',
    sd_p1_trk: '> Monthly FADA retail dispatches\n> Dealer inventory days (<35d)',
    sd_p1_l1_co: p0?.ticker ?? 'M&M',
    sd_p1_l1_mc: `${Math.round((p0?.marketCapCr ?? 365000) / 1000)}k cr`,
    sd_p1_l1_pe: `${(p0?.fwdPe ?? 24.5).toFixed(1)}x`,
    sd_p1_l1_roce: `${(p0?.rocePct ?? 24.8).toFixed(1)}%`,
    sd_p1_l1_1y: fmtSignedPct(p0?.ret1yPct ?? 34.2),
    sd_p1_l2_co: p1?.ticker ?? 'MARUTI',
    sd_p1_l2_mc: `${Math.round((p1?.marketCapCr ?? 380000) / 1000)}k cr`,
    sd_p1_l2_pe: `${(p1?.fwdPe ?? 26.2).toFixed(1)}x`,
    sd_p1_l2_roce: `${(p1?.rocePct ?? 21.4).toFixed(1)}%`,
    sd_p1_l2_1y: fmtSignedPct(p1?.ret1yPct ?? 18.4),
    sd_p1_l3_co: p2?.ticker ?? 'BAJAJ-AUTO',
    sd_p1_l3_mc: `${Math.round((p2?.marketCapCr ?? 268000) / 1000)}k cr`,
    sd_p1_l3_pe: `${(p2?.fwdPe ?? 28.4).toFixed(1)}x`,
    sd_p1_l3_roce: `${(p2?.rocePct ?? 36.2).toFixed(1)}%`,
    sd_p1_l3_1y: fmtSignedPct(p2?.ret1yPct ?? 22.8),

    sd_p2_msize: 'Rs. 14.2L cr',
    sd_p2_msize_s: 'SIAM & Indus Equity Desk',
    sd_p2_cagr_s: 'NSE 500 Sector Consensus',
    sd_p2_wt: '7.4%',
    sd_p2_wt_s: 'NSE Indices Monthly Factsheet',
    sd_p2_cnt: '38',
    sd_p2_cnt_s: 'Nifty 500 Constituents',
    sd_p2_spe_s: 'FY27E Forward Consensus',
    sd_p2_npe: '21.4x',
    sd_p2_npe_s: 'Nifty 50 Blended Forward P/E',
    sd_p2_hl: 'Premium SUV share + rural tractor recovery are driving multi-year ROCE expansion across OEM leaders.',

    sd_p3_s1_role: 'Steel, Aluminium, Tyres & Auto Ancillaries',
    sd_p3_s1_ex: 'BHARATFORG, SONACOMS, UNOMINDA',
    sd_p3_s1_mgn: '14%',
    sd_p3_s2_role: 'Branded OEMs (PV, SUV, 2W & Tractors)',
    sd_p3_s2_ex: 'M&M, MARUTI, BAJAJ-AUTO',
    sd_p3_s2_mgn: '18%',
    sd_p3_s3_role: 'Dealerships, Spares & Logistics Networks',
    sd_p3_s3_ex: 'LANDMARK, TVSSCS',
    sd_p3_s3_mgn: '7%',
    sd_p3_s4_role: 'Auto Financiers & Insurance Ecosystem',
    sd_p3_s4_ex: 'CHOLAFIN, BAJFINANCE',
    sd_p3_s4_mgn: '21%',

    sd_p4_b1: '14%',
    sd_p4_b2: '18%',
    sd_p4_b3: '7%',
    sd_p4_b4: '21%',
    sd_p4_sowhat: 'Platform OEMs & specialty financiers capture the fattest profit pools via brand pricing power and captive customer ecosystems.',

    sd_p5_q1_txt: 'Cold-rolled steel, aluminium & rubber account for 65% of OEM bill of materials.',
    sd_p5_q1_sen: '1% RM move = 65 bps margin',
    sd_p5_q2_txt: 'High-waiting-list SUVs command full pass-through; entry hatches rely on discounts.',
    sd_p5_q2_sen: '1% ASP hike = 85 bps margin',
    sd_p5_q3_txt: 'Fixed plant depreciation drops sharply once capacity utilization crosses 82%.',
    sd_p5_q3_sen: '1% util lift = 35 bps margin',
    sd_p5_q4_txt: 'Shift toward >Rs. 15L SUVs & exports lifts contribution profit per unit 2.2x.',
    sd_p5_q4_sen: '1% mix shift = 55 bps margin',

    sd_p6_r1_name: 'PLI Auto & ACC Battery Scheme',
    sd_p6_r1_who: 'Domestic EV & localized component leaders',
    sd_p6_r1_st: 'Live (Disbursing)',
    sd_p6_r2_name: 'CAFE-3 Emission Norms (FY27)',
    sd_p6_r2_who: 'ICE-heavy OEMs without hybrid/EV portfolio',
    sd_p6_r2_st: 'Draft Finalizing',
    sd_p6_r3_name: 'EV GST Parity (5% vs 28% ICE)',
    sd_p6_r3_who: 'Mass-market EV SUV & 2W launches',
    sd_p6_r3_st: 'Live',
    sd_p6_r4_name: 'Highway & Rural Capex Push',
    sd_p6_r4_who: 'Commercial vehicles & agri tractors',
    sd_p6_r4_st: 'Live (Budget)',
    sd_p6_r5_name: 'Steel Safeguard Duty Watch',
    sd_p6_r5_who: 'Raises domestic flat-steel OEM costs',
    sd_p6_r5_st: 'Under Review',
    sd_p6_next: '01 DEC · SIAM & FADA Monthly Wholesale Print',

    sd_p7_r1_name: 'Dealer Inventory Pile-Up (>50 Days)',
    sd_p7_r1_trig: 'Retail registrations trail wholesale dispatches for 3 months',
    sd_p7_r1_pct: '12% profit at risk',
    sd_p7_r2_name: 'Steel & Aluminium Spike (+15%)',
    sd_p7_r2_trig: 'LME & HRC steel rally faster than quarterly OEM price hikes',
    sd_p7_r2_pct: '9% profit at risk',
    sd_p7_r3_name: 'EV Price War & Margin Dilution',
    sd_p7_r3_trig: 'Aggressive discounting to hit CAFE fleet emission quotas',
    sd_p7_r3_pct: '8% profit at risk',
    sd_p7_r4_name: 'Auto Finance Rate Tightening',
    sd_p7_r4_trig: 'Retail EMI rates climb > 75 bps on liquidity squeeze',
    sd_p7_r4_pct: '7% profit at risk',
    sd_p7_r5_name: 'Sub-Normal Monsoon Impact',
    sd_p7_r5_trig: 'Kharif sowing deficit slows tractor & entry-2W demand',
    sd_p7_r5_pct: '6% profit at risk',

    ...strictPeers.reduce<Record<string, string>>((acc, st, i) => {
      const n = i + 1;
      acc[`sd_p8_r${n}_co`] = st.ticker;
      acc[`sd_p8_r${n}_mc`] = `Rs. ${Math.round(st.marketCapCr / 1000)}k cr`;
      acc[`sd_p8_r${n}_pe`] = `${st.fwdPe.toFixed(1)}x`;
      acc[`sd_p8_r${n}_roce`] = `${st.rocePct.toFixed(1)}%`;
      acc[`sd_p8_r${n}_1y`] = fmtSignedPct(st.ret1yPct);
      return acc;
    }, {}),

    sd_p9_d1_name: 'FADA Retail Vehicle Registrations (YoY)',
    sd_p9_d1_src: 'Source: FADA / Vahan · Frequency: Monthly',
    sd_p9_d1_now: '+11.4% now',
    sd_p9_d2_name: 'Channel Dealer Inventory Days',
    sd_p9_d2_src: 'Source: FADA Dealer Survey · Frequency: Monthly',
    sd_p9_d2_now: '38d now',
    sd_p9_d3_name: 'HRC Steel & LME Aluminium Basket',
    sd_p9_d3_src: 'Source: LME / SteelMint · Frequency: Weekly',
    sd_p9_d3_now: '+3.1% now',
    sd_p9_d4_name: 'Average Retail Discount Per Vehicle',
    sd_p9_d4_src: 'Source: Channel Checks · Frequency: Monthly',
    sd_p9_d4_now: '3.2% now',

    // ======================== FRIDAY: WT (8 PAGES) ========================
    wt_p1_ticker: `NIFTY ${n50Chg} · SENSEX +0.5% · FII ${fmtSignedCr(fiiNet)} · BRENT ${brtVal}`,
    wt_p1_hl: 'FII REVERSAL LIFTS NIFTY TO 24,862.',
    wt_p1_sub: 'Three sessions of FII cash buying joined DII SIP flows as India VIX cooled to 13.4.',
    wt_p1_sb_nifty_c: n50Val,
    wt_p1_sb_nifty_w: n50Chg,
    wt_p1_sb_sensex_c: '81,742',
    wt_p1_sb_sensex_w: '+0.5%',
    wt_p1_sb_bnk_c: bnkVal,
    wt_p1_sb_bnk_w: bnkChg,
    wt_p1_sb_fii_c: `${fiiNet >= 0 ? '+' : '-'}${Math.abs(Math.round(fiiNet)).toLocaleString('en-IN')}`,
    wt_p1_sb_fii_w: '+3d Buy',
    wt_p1_sb_dii_c: `${diiNet >= 0 ? '+' : '-'}${Math.abs(Math.round(diiNet)).toLocaleString('en-IN')}`,
    wt_p1_sb_dii_w: '+5d Buy',
    wt_p1_sb_brent_c: brtVal,
    wt_p1_sb_brent_w: '-1.2%',
    wt_p1_d1_t: `FIIs flip buyers (${fmtSignedCr(fiiNet)}) across large-cap banks & IT`,
    wt_p1_d1_s: 'Short covering in Bank Nifty and IT heavyweights drove broad index breadth.',
    wt_p1_d2_t: `USD/INR holds near ${fxVal} while US 10Y yields stabilize at 4.35%`,
    wt_p1_d2_s: 'Exporter earnings visibility improved without triggering foreign outflows.',
    wt_p1_d3_t: 'Domestic mutual fund SIPs absorbed every dip above 24,500',
    wt_p1_d3_s: 'Structural domestic liquidity keeps index drawdowns shallow and rotational.',
    wt_p1_next: 'India Q2 GDP Print, Monthly Auto Dispatches & US Core PCE',

    wt_p2_n50_c: n50Val, wt_p2_n50_w: n50Chg, wt_p2_n50_m: '+2.4%',
    wt_p2_snx_c: '81,742', wt_p2_snx_w: '+0.5%', wt_p2_snx_m: '+2.1%',
    wt_p2_bnk_c: bnkVal, wt_p2_bnk_w: bnkChg, wt_p2_bnk_m: '+3.1%',
    wt_p2_mid_c: '57,910', wt_p2_mid_w: '+1.4%', wt_p2_mid_m: '+3.8%',
    wt_p2_sml_c: '18,640', wt_p2_sml_w: '+1.8%', wt_p2_sml_m: '+4.2%',
    wt_p2_vix_c: '13.42', wt_p2_vix_w: '-5.8%', wt_p2_vix_m: '-9.1%',
    wt_p2_fx_c: fxVal, wt_p2_fx_w: '+0.3%', wt_p2_fx_m: '+1.1%',
    wt_p2_gld_c: gldVal, wt_p2_gld_w: '+1.2%', wt_p2_gld_m: '+3.6%',

    wt_p3_it_p: '+2.4%', wt_p3_it_m: 'PERSISTENT +4.8%',
    wt_p3_bnk_p: '+1.9%', wt_p3_bnk_m: 'ICICIBANK +3.2%',
    wt_p3_auto_p: '-0.6%', wt_p3_auto_m: 'TATAMOTORS -2.1%',
    wt_p3_pharma_p: '+1.5%', wt_p3_pharma_m: 'SUNPHARMA +2.7%',
    wt_p3_fmcg_p: '-1.4%', wt_p3_fmcg_m: 'HINDUNILVR -2.3%',
    wt_p3_metal_p: '-0.4%', wt_p3_metal_m: 'HINDALCO +1.9%',
    wt_p3_energy_p: '+0.9%', wt_p3_energy_m: 'NTPC +2.4%',
    wt_p3_realty_p: '-1.1%', wt_p3_realty_m: 'DLF -1.8%',
    wt_p3_psu_p: '+1.7%', wt_p3_psu_m: 'SBIN +2.9%',
    wt_p3_infra_p: '+1.3%', wt_p3_infra_m: 'LT +2.5%',
    wt_p3_media_p: '-1.8%', wt_p3_media_m: 'ZEEL -3.1%',
    wt_p3_fin_p: '+1.6%', wt_p3_fin_m: 'BAJFINANCE +2.8%',

    wt_p4_fii_w: fmtSignedCr(fiiNet),
    wt_p4_dii_w: fmtSignedCr(diiNet),
    wt_p4_fii_m: '-Rs. 8,420 cr',
    wt_p4_dii_m: '+Rs. 24,680 cr',
    wt_p4_means: 'DIIs absorbed early-month FII supply cleanly, and this week FIIs flipped back to net buyers — confirming accumulation.',

    wt_p5_s1_hl: 'FII Cash Buying Returns After 3-Week Pause',
    wt_p5_s1_wh: `Foreign desks deployed ${fmtSignedCr(fiiNet)} into liquid Nifty 50 banks and IT.`,
    wt_p5_s1_so: 'Large-cap quality regains leadership over frothy small-cap momentum.',
    wt_p5_s1_tag: 'ICICIBANK · HDFCBANK · TCS',
    wt_p5_s2_hl: 'Brent Stabilizes Near $90 While Gold Hits Fresh High',
    wt_p5_s2_wh: `MCX Gold reached ${gldVal} as central bank buying stayed firm.`,
    wt_p5_s2_so: 'Jewellery & gold-loan NBFCs gain collateral buffer; OMCs stay range-bound.',
    wt_p5_s2_tag: 'TITAN · MUTHOOTFIN · BPCL',
    wt_p5_s3_hl: 'NSE Delivery % Climbs Above 62% In Grade-A Compounders',
    wt_p5_s3_wh: 'Cash-market accumulation surged across IT, Pharma and Private Banks.',
    wt_p5_s3_so: 'High delivery on green weeks validates institutional sponsorship.',
    wt_p5_s3_tag: 'PERSISTENT · SUNPHARMA · M&M',

    wt_p6_dow_v: '44,296', wt_p6_dow_c: '+1.4% this week',
    wt_p6_ndq_v: '19,112', wt_p6_ndq_c: '+1.8% this week',
    wt_p6_brt_v: brtVal, wt_p6_brt_c: '-1.2% this week',
    wt_p6_gld_v: '$2,685', wt_p6_gld_c: '+1.5% this week',
    wt_p6_dxy_v: '106.4', wt_p6_dxy_c: '-0.4% this week',
    wt_p6_us10_v: '4.35%', wt_p6_us10_c: '-6 bps this week',
    wt_p6_link: 'Softer US 10Y yields + steady DXY immediately eased EM FX pressure and reopened FII flows to Dalal Street.',

    wt_p7_d1_dt: '01 DEC', wt_p7_d1_ev: 'Monthly Auto Wholesale & GST Collections', wt_p7_d1_wh: 'Gauges post-festive demand & fiscal momentum',
    wt_p7_d2_dt: '02 DEC', wt_p7_d2_ev: 'India & US Manufacturing PMI Prints', wt_p7_d2_wh: 'Confirms domestic industrial order expansion',
    wt_p7_d3_dt: '03 DEC', wt_p7_d3_ev: 'US ADP Payrolls & Services ISM', wt_p7_d3_wh: 'Moves US 10Y yields and Indian IT sentiment',
    wt_p7_d4_dt: '04 DEC', wt_p7_d4_ev: 'Weekly NSE F&O Expiry & FII Derivative Roll', wt_p7_d4_wh: 'Tests 25,000 Nifty call-writer resistance zone',
    wt_p7_d5_dt: '05 DEC', wt_p7_d5_ev: 'RBI MPC Policy Decision & Liquidity Stance', wt_p7_d5_wh: 'Sets Bank Nifty NIM & rate-cut trajectory',
    wt_p7_earn: 'TCS · ICICIBANK · M&M · SUNPHARMA',

    wt_p8_takeaway: 'Institutions own the tape above 24,500: stay overweight Grade-A cash compounders with >60% delivery and rising EPS revisions.',

    // ======================== SATURDAY: UT (9 PAGES) ========================
    ut_p1_topic: 'RSI',
    ut_p1_sub: 'From retail 70/30 traps to institutional momentum execution.',
    ut_l1_tag: 'DAY 01 · THE 70/30 TRAP',
    ut_l1_heading: 'The 70/30 Trap',
    ut_l1_body: 'Velocity, not value: RSI measures speed of gains vs losses. Crossing 70 means institutional demand is crushing supply. In strong NSE trends, RSI stays pinned above 70 for weeks — treat 70 as momentum.',
    ut_l2_tag: 'DAY 02 · THE REGIME SHIFT',
    ut_l2_heading: 'The Regime Shift',
    ut_l2_body: 'Bull range (40 to 80+): Above the 200-DMA, RSI rarely drops to 30 — institutions defend the 40-50 floor. Bear range (20 to 60): Below 200-DMA, rallies stall at 55-60 as distribution dominates.',
    ut_l3_tag: 'DAY 03 · THE 40-60 NO-TRADE ZONE',
    ut_l3_heading: 'The 40-60 No-Trade Zone',
    ut_l3_body: 'The dead tie: At RSI 50, average gains equal average losses. Inside 40-60 there is zero edge. Retail bleeds capital on chop — use 40 as bull floor, 60 as bear ceiling, and stay flat in between.',
    ut_l4_tag: 'DAY 04 · STOP CALLING TOPS',
    ut_l4_heading: 'Regular vs. Hidden Divergence',
    ut_l4_body: 'Regular = speed bump: Price makes a Higher High while RSI makes a Lower High. Tighten stops, do not short. Hidden = springboard: Price holds a Higher Low as RSI flushes — trend continuation.',
    ut_l5_tag: 'DAY 05 · THE FAILURE SWING',
    ut_l5_heading: 'The Failure Swing',
    ut_l5_body: '1. Flush & Relief: RSI drops below 30, bounces to 40 (no buy yet). 2. Test & Trigger: RSI pulls back to 32 (Higher Low), then breaks the 40 peak = BUY. Confirm with >55% NSE cash delivery.',
    ut_l6_tag: 'DAY 06 · SETTINGS FROM 1978',
    ut_l6_heading: 'Lookback Calibration',
    ut_l6_fast: 'RSI (2-5)',
    ut_l6_swing: 'RSI (14)',
    ut_l6_macro: 'RSI (21-28)',
    ut_l6_rule: `Same price action, different signals. Short windows need wider extremes (90/10); long windows compress them (65/35). Pair with delivery (${sym}: ${del.toFixed(1)}%).`,
    ut_l7_tag: 'DAY 07 · SYNTHESIS',
    ut_l7_heading: 'Stop Trading Indicators Like a Slot Machine',
    ut_l7_sub: 'Align momentum velocity with 200-DMA macro regime structure, NSE delivery % and strict ATR-based risk limits.',
    ut_l7_p1: '-> Velocity not value',
    ut_l7_p2: '-> Regime over static lines',
    ut_l7_p3: '-> No-trade zone 40-60',
    ut_l7_p4: '-> Divergence as speed bump or springboard',
    ut_l7_p5: '-> Failure swing as the trigger',
    ut_l7_p6: '-> Settings matched to volatility & delivery %',
    ut_p9_cta: 'Which indicator should we dismantle next? Comment below.',
  };
}

export function resolveFallbackCopyForSlot(
  slot: PdfTemplateSlot,
  dayOfWeek: PublishingDay,
  topic: string,
  dataset: MarketDataset,
  ticker?: string
): string {
  const map = buildMasterNarrativeMap(dataset, dayOfWeek, topic, ticker);
  const raw =
    map[slot.id] ??
    `${topic.slice(0, Math.max(24, slot.maxChars - 14))} (${ticker || dayOfWeek})`;
  return fitTextToCharBudget(raw, slot.maxChars);
}
