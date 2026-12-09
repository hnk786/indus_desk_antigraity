import type {
  CommodityCategory,
  CommodityPricePoint,
  CommodityStockSensitivity,
  CommodityTimeframe,
  CommodityTrendSignal,
  RrgQuadrant,
  SectorName,
  StockCommodityExposureSummary,
  StockRecord,
  TapeInstrument,
} from "../../src/types/market.ts";

export interface CommodityRrgItem {
  id: string;
  symbol: string;
  label: string;
  category: CommodityCategory;
  rsRatio: number;
  rsMomentum: number;
  quadrant: RrgQuadrant;
  change1mPct: number;
  change3mPct: number;
}

function classifyRrgQuadrant(rsRatio: number, rsMomentum: number): RrgQuadrant {
  if (rsRatio >= 100 && rsMomentum >= 100) return 'LEADING';
  if (rsRatio >= 100 && rsMomentum < 100) return 'WEAKENING';
  if (rsRatio < 100 && rsMomentum < 100) return 'LAGGING';
  return 'IMPROVING';
}

export function computeCommodityRrgMatrix(commodities: TapeInstrument[]): CommodityRrgItem[] {
  return commodities.map((c) => {
    const m1 = c.change1mPct ?? 0;
    const m3 = m1 * 1.5;
    const rsRatio = Number((100 + m3 * 1.5).toFixed(2));
    const rsMomentum = Number((100 + (m1 - m3 / 3) * 2).toFixed(2));
    const quadrant = classifyRrgQuadrant(rsRatio, rsMomentum);
    return {
      id: c.id,
      symbol: c.symbol,
      label: c.label,
      category: c.category ?? 'Base Metals',
      rsRatio,
      rsMomentum,
      quadrant,
      change1mPct: m1,
      change3mPct: m3,
    };
  });
}

export interface CommodityMarginImpactStockRow extends CommodityStockSensitivity {
  companyName: string;
  sector: string;
  cmp: number;
  change1dPct: number;
  vgmGrade: StockRecord['vgmGrade'];
}

export interface CommodityMarginImpactPanelData {
  commodityId: string;
  commodityName: string;
  beneficiaries: CommodityMarginImpactStockRow[];
  headwinds: CommodityMarginImpactStockRow[];
}

export interface RebasedCommodityPoint {
  date: string;
  label: string;
  [commodityId: string]: string | number;
}

interface CommodityBlueprint {
  id: string;
  symbol: string;
  label: string;
  category: CommodityCategory;
  secondaryQuote?: string;
  spot: number;
  change1dPct: number;
  change1wPct: number;
  change1mPct: number;
  changeYtdPct: number;
  high52w: number;
  low52w: number;
  unit: string;
  format: 'fx' | 'commodity';
  impactSectors: SectorName[];
  macroNote: string;
  /** Anchor prices going back: [360dAgo, 180dAgo, 90dAgo, 30dAgo, 7dAgo, 1dAgo, spot] */
  anchors: [number, number, number, number, number, number, number];
  volatility: number;
  seedPhase: number;
  marginSensitivities: CommodityStockSensitivity[];
}

/**
 * Deterministic 10-benchmark institutional commodity & FX universe
 * anchored to current market levels (Brent ~$90.7/bbl, MCX Gold ~₹1,22,250/10g,
 * Silver ~$41.5/oz & MCX ₹1,46,990/kg, LME Zinc ~$3,520/t, USD/INR ~92.52).
 */
const COMMODITY_BLUEPRINTS: CommodityBlueprint[] = [
  {
    id: 'brent_crude',
    symbol: 'BRENT CRUDE',
    label: 'Brent Crude Oil',
    category: 'Energy',
    secondaryQuote: 'ICE Front-Month · Off $104.8 High',
    spot: 90.7,
    change1dPct: -1.42,
    change1wPct: -3.65,
    change1mPct: -7.85,
    changeYtdPct: -6.4,
    high52w: 104.8,
    low52w: 76.4,
    unit: '$/bbl',
    format: 'commodity',
    impactSectors: ['Auto', 'FMCG', 'Metals'],
    macroNote:
      'Brent cooling ~13.5% off $104.8/bbl peak lowers petrochemical packaging, freight, and polymer costs across FMCG & Auto OEMs while trimming upstream O&G realizations.',
    anchors: [94.2, 99.6, 102.4, 98.4, 94.14, 92.01, 90.7],
    volatility: 0.011,
    seedPhase: 1.1,
    marginSensitivities: [
      {
        ticker: 'HINDUNILVR',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 65,
        transmissionChannel: 'Lower linear alkyl benzene (LAB) & HDPE resin packaging costs lift home-care gross margins.',
      },
      {
        ticker: 'MARUTI',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 52,
        transmissionChannel: 'Softening crude eases fuel ownership costs, plastics/tyre input bills, and dealer logistics.',
      },
      {
        ticker: 'ITC',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 38,
        transmissionChannel: 'Reduced paperboard energy & pan-India FMCG freight expenses expand non-cigarette margins.',
      },
      {
        ticker: 'BAJAJ-AUTO',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 44,
        transmissionChannel: 'Lower domestic fuel prices support entry-commuter 2W retail demand and polymer component costs.',
      },
      {
        ticker: 'VEDL',
        direction: 'HEADWIND',
        ebitdaBpsPer5PctMove: -115,
        transmissionChannel: 'Cairn India upstream oil & gas division faces lower Brent realization per barrel on softening crude.',
      },
      {
        ticker: 'SBIN',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 24,
        transmissionChannel: 'Lower India crude import bill eases sovereign bond yields and lifts PSU bank treasury MTM gains.',
      },
    ],
  },
  {
    id: 'natural_gas',
    symbol: 'NAT GAS',
    label: 'Natural Gas (Henry Hub)',
    category: 'Energy',
    secondaryQuote: 'NYMEX · LNG Asia JKM $11.8/MMBtu',
    spot: 3.42,
    change1dPct: 0.59,
    change1wPct: 1.48,
    change1mPct: 1.79,
    changeYtdPct: 4.27,
    high52w: 4.18,
    low52w: 2.34,
    unit: '$/MMBtu',
    format: 'commodity',
    impactSectors: ['Metals', 'Pharma', 'Auto'],
    macroNote:
      'Rangebound Henry Hub & Asian LNG pricing keeps industrial power/captive steam costs predictable for smelters and API pharma plants.',
    anchors: [3.18, 2.92, 3.24, 3.36, 3.37, 3.4, 3.42],
    volatility: 0.018,
    seedPhase: 2.3,
    marginSensitivities: [
      {
        ticker: 'VEDL',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 32,
        transmissionChannel: 'Stable gas realizations across Rajasthan & KG offshore fields anchor upstream energy cash flows.',
      },
      {
        ticker: 'DRREDDY',
        direction: 'HEADWIND',
        ebitdaBpsPer5PctMove: -22,
        transmissionChannel: 'Higher utility & solvent heating costs across Telangana/AP API manufacturing blocks.',
      },
      {
        ticker: 'HINDALCO',
        direction: 'HEADWIND',
        ebitdaBpsPer5PctMove: -28,
        transmissionChannel: 'Novelis North America & EU recycling furnaces carry natural gas thermal-energy sensitivity.',
      },
    ],
  },
  {
    id: 'mcx_gold',
    symbol: 'MCX GOLD',
    label: 'MCX Gold',
    category: 'Precious Metals',
    secondaryQuote: 'COMEX $3,985/oz · Rupee-Boosted High',
    spot: 122250,
    change1dPct: 0.94,
    change1wPct: 2.35,
    change1mPct: 5.82,
    changeYtdPct: 28.4,
    high52w: 123600,
    low52w: 93800,
    unit: '₹/10g',
    format: 'commodity',
    impactSectors: ['BFSI', 'Metals'],
    macroNote:
      'MCX Gold near ₹1,22,250/10g expands collateral headroom on gold-backed lending books for banks & NBFCs while signaling global safe-haven demand.',
    anchors: [95200, 104800, 111400, 115525, 119440, 121112, 122250],
    volatility: 0.007,
    seedPhase: 3.4,
    marginSensitivities: [
      {
        ticker: 'SBIN',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 34,
        transmissionChannel: 'Higher gold collateral values accelerate agri/retail gold-loan disbursements with near-zero LGD.',
      },
      {
        ticker: 'BAJFINANCE',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 42,
        transmissionChannel: 'Rising LTV cushion boosts high-yield secured gold-loan AUM growth and lowers credit cost.',
      },
      {
        ticker: 'HDFCBANK',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 20,
        transmissionChannel: 'Stronger rural/semi-urban gold loan ticket sizes support granular retail asset yields.',
      },
      {
        ticker: 'ICICIBANK',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 18,
        transmissionChannel: 'Improved collateral coverage on jewel-loan portfolios sustains sub-45 bps credit costs.',
      },
    ],
  },
  {
    id: 'silver',
    symbol: 'SILVER / MCX',
    label: 'Silver (Spot & MCX)',
    category: 'Precious Metals',
    secondaryQuote: 'MCX ₹1,46,990/kg · Spot $41.50/oz',
    spot: 41.5,
    change1dPct: 1.84,
    change1wPct: 4.12,
    change1mPct: 9.65,
    changeYtdPct: 34.8,
    high52w: 42.1,
    low52w: 29.4,
    unit: '$/oz',
    format: 'commodity',
    impactSectors: ['Metals'],
    macroNote:
      'Silver breaking above $41.5/oz (MCX ₹1,46,990/kg) on solar-PV demand directly flows to pure-play byproduct EBITDA for Hindustan Zinc & Vedanta.',
    anchors: [30.8, 34.2, 36.1, 37.85, 39.86, 40.75, 41.5],
    volatility: 0.014,
    seedPhase: 4.2,
    marginSensitivities: [
      {
        ticker: 'HINDZINC',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 145,
        transmissionChannel: 'Top-3 global refined silver producer (~750t/yr); near-100% incremental realization flows straight to EBITDA.',
      },
      {
        ticker: 'VEDL',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 78,
        transmissionChannel: 'Consolidated silver EBITDA uplift via 63.4% HINDZINC stake strengthens HoldCo deleveraging cash flows.',
      },
      {
        ticker: 'TATAMOTORS',
        direction: 'HEADWIND',
        ebitdaBpsPer5PctMove: -16,
        transmissionChannel: 'Higher silver paste/contact costs in EV power electronics and ADAS wiring modules.',
      },
    ],
  },
  {
    id: 'lme_copper',
    symbol: 'LME COPPER',
    label: 'LME Copper',
    category: 'Base Metals',
    secondaryQuote: '3M Forward · Tight Smelter TC/RCs',
    spot: 10480,
    change1dPct: 1.12,
    change1wPct: 2.64,
    change1mPct: 6.18,
    changeYtdPct: 14.9,
    high52w: 10720,
    low52w: 8740,
    unit: '$/t',
    format: 'commodity',
    impactSectors: ['Metals', 'Auto'],
    macroNote:
      'Data-center grid capex and mine supply deficits keep LME Copper elevated above $10,450/t, lifting copper cathode & rod EBITDA while pressuring EV harness costs.',
    anchors: [9120, 9480, 9690, 9870, 10210, 10364, 10480],
    volatility: 0.01,
    seedPhase: 5.0,
    marginSensitivities: [
      {
        ticker: 'HINDALCO',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 74,
        transmissionChannel: 'Birla Copper smelter & continuous-cast rod division benefits from firm copper premiums & sulphuric acid credits.',
      },
      {
        ticker: 'VEDL',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 58,
        transmissionChannel: 'Higher LME copper realizations support Fujairah/Silvassa rod realizations and KCM optionality.',
      },
      {
        ticker: 'M&M',
        direction: 'HEADWIND',
        ebitdaBpsPer5PctMove: -34,
        transmissionChannel: 'Born-EV SUVs consume 3.5x copper wiring vs ICE vehicles, elevating per-vehicle BOM costs.',
      },
      {
        ticker: 'BAJAJ-AUTO',
        direction: 'HEADWIND',
        ebitdaBpsPer5PctMove: -28,
        transmissionChannel: 'Chetak EV motor stator and harness copper intensity creates modest margin drag.',
      },
    ],
  },
  {
    id: 'lme_aluminium',
    symbol: 'LME ALUM',
    label: 'LME Aluminium',
    category: 'Base Metals',
    secondaryQuote: 'Alumina Spot $615/t · Tight Supply',
    spot: 2845,
    change1dPct: 1.65,
    change1wPct: 3.45,
    change1mPct: 7.4,
    changeYtdPct: 16.8,
    high52w: 2890,
    low52w: 2295,
    unit: '$/t',
    format: 'commodity',
    impactSectors: ['Metals', 'Auto'],
    macroNote:
      'Guinea bauxite disruptions and China 45MT smelter cap sustain LME Aluminium breakout, supercharging margins for integrated Indian bauxite-to-metal producers.',
    anchors: [2435, 2540, 2610, 2649, 2750, 2799, 2845],
    volatility: 0.011,
    seedPhase: 6.1,
    marginSensitivities: [
      {
        ticker: 'NATIONALUM',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 195,
        transmissionChannel: '100% captive Panchpatmali bauxite & surplus alumina sales deliver highest LME Aluminium operating leverage.',
      },
      {
        ticker: 'HINDALCO',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 162,
        transmissionChannel: 'Integrated India upstream smelters + Chakla captive coal expand EBITDA/tonne sharply above $1,150/t.',
      },
      {
        ticker: 'VEDL',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 138,
        transmissionChannel: '2.4 MTPA Jharsuguda/BALCO aluminium capacity benefits directly from LME rally alongside Lanjigarh refinery ramp.',
      },
      {
        ticker: 'TATAMOTORS',
        direction: 'HEADWIND',
        ebitdaBpsPer5PctMove: -58,
        transmissionChannel: 'JLR aluminium-intensive monocoque chassis & Range Rover body panels face direct input cost inflation.',
      },
      {
        ticker: 'MARUTI',
        direction: 'HEADWIND',
        ebitdaBpsPer5PctMove: -36,
        transmissionChannel: 'Engine block castings and alloy wheel aluminium inflation trims domestic PV EBITDA margin.',
      },
    ],
  },
  {
    id: 'lme_zinc',
    symbol: 'LME ZINC',
    label: 'LME Zinc',
    category: 'Base Metals',
    secondaryQuote: 'LME 3M · Multi-Year Supply Deficit',
    spot: 3520,
    change1dPct: 1.92,
    change1wPct: 4.48,
    change1mPct: 8.95,
    changeYtdPct: 24.2,
    high52w: 3565,
    low52w: 2680,
    unit: '$/t',
    format: 'commodity',
    impactSectors: ['Metals', 'Auto'],
    macroNote:
      'LME Zinc surging to ~$3,520/t on record-low concentrate treatment charges drives substantial EBITDA upgrades for Hindustan Zinc and Vedanta.',
    anchors: [2835, 2990, 3140, 3231, 3369, 3454, 3520],
    volatility: 0.012,
    seedPhase: 7.3,
    marginSensitivities: [
      {
        ticker: 'HINDZINC',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 215,
        transmissionChannel: 'First-quartile mine CoP (~$1,060/t) gives ~78% India market share pure-play pass-through on $3,520/t LME Zinc.',
      },
      {
        ticker: 'VEDL',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 124,
        transmissionChannel: 'Zinc India + Zinc International (Gamsberg) generate >40% of consolidated Vedanta EBITDA.',
      },
      {
        ticker: 'M&M',
        direction: 'HEADWIND',
        ebitdaBpsPer5PctMove: -24,
        transmissionChannel: 'Galvanized automotive sheet steel coating costs rise with zinc realizations.',
      },
      {
        ticker: 'MARUTI',
        direction: 'HEADWIND',
        ebitdaBpsPer5PctMove: -22,
        transmissionChannel: 'Higher zinc-coated body panel pass-through in semi-annual OEM steel contract resets.',
      },
    ],
  },
  {
    id: 'hrc_steel_coal',
    symbol: 'HRC STEEL',
    label: 'HRC Steel / Coking Coal',
    category: 'Base Metals',
    secondaryQuote: 'Coking Coal $204/t · China Export Cap',
    spot: 592,
    change1dPct: -0.67,
    change1wPct: -1.98,
    change1mPct: -4.82,
    changeYtdPct: -8.9,
    high52w: 695,
    low52w: 568,
    unit: '$/t',
    format: 'commodity',
    impactSectors: ['Auto', 'Metals'],
    macroNote:
      'Benign Asian HRC steel ($592/t) and softer Australian coking coal ($204/t) deliver tangible steel-sheet raw-material cost relief to Indian Auto OEMs.',
    anchors: [650, 668, 642, 622, 604, 596, 592],
    volatility: 0.009,
    seedPhase: 8.5,
    marginSensitivities: [
      {
        ticker: 'M&M',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 78,
        transmissionChannel: 'Flat & long steel account for ~38% of tractor and SUV BOM; softer HRC directly lifts auto-farm EBITDA.',
      },
      {
        ticker: 'MARUTI',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 72,
        transmissionChannel: 'Lower cold-rolled steel sheet contract resets expand PV gross margin by 65–80 bps per 5% HRC drop.',
      },
      {
        ticker: 'TATAMOTORS',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 64,
        transmissionChannel: 'Commercial vehicle chassis & domestic PV steel bill declines, cushioning JLR wholesale softness.',
      },
      {
        ticker: 'BAJAJ-AUTO',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 48,
        transmissionChannel: 'Softer alloy & flat steel prices preserve >20% EBITDA margin across motorcycles and 3-wheelers.',
      },
      {
        ticker: 'VEDL',
        direction: 'HEADWIND',
        ebitdaBpsPer5PctMove: -34,
        transmissionChannel: 'ESL Steel & iron ore realization spreads narrow under Chinese HRC export overhang.',
      },
    ],
  },
  {
    id: 'crude_palm_oil',
    symbol: 'PALM OIL',
    label: 'Crude Palm Oil (CPO)',
    category: 'Agri',
    secondaryQuote: 'Bursa Malaysia MYR 4,840/t · B40 Mandate',
    spot: 1095,
    change1dPct: 1.29,
    change1wPct: 3.11,
    change1mPct: 8.2,
    changeYtdPct: 19.4,
    high52w: 1120,
    low52w: 845,
    unit: '$/t',
    format: 'commodity',
    impactSectors: ['FMCG'],
    macroNote:
      'Indonesia B40 biodiesel blending tightens export supply, pushing CPO near $1,095/t and creating near-term gross margin pressure across soaps and packaged foods.',
    anchors: [917, 945, 978, 1012, 1062, 1081, 1095],
    volatility: 0.011,
    seedPhase: 9.2,
    marginSensitivities: [
      {
        ticker: 'HINDUNILVR',
        direction: 'HEADWIND',
        ebitdaBpsPer5PctMove: -92,
        transmissionChannel: 'Palm fatty acid distillate (PFAD) is the primary soap-noodle feedstock; 5% CPO spike trims gross margin ~90 bps.',
      },
      {
        ticker: 'NESTLEIND',
        direction: 'HEADWIND',
        ebitdaBpsPer5PctMove: -74,
        transmissionChannel: 'Edible palm oil & coffee/cocoa co-inflation pressures Maggi noodles and confectionery gross margins.',
      },
      {
        ticker: 'ITC',
        direction: 'HEADWIND',
        ebitdaBpsPer5PctMove: -32,
        transmissionChannel: 'Modest cost pressure in packaged foods (Aashirvaad/Sunfeast) largely buffered by high-margin cigarette mix.',
      },
    ],
  },
  {
    id: 'usd_inr',
    symbol: 'USD/INR',
    label: 'USD / INR Spot',
    category: 'FX',
    secondaryQuote: 'RBI Ref 92.48 · DXY 106.4',
    spot: 92.52,
    change1dPct: 0.28,
    change1wPct: 0.74,
    change1mPct: 1.85,
    changeYtdPct: 5.4,
    high52w: 92.84,
    low52w: 86.95,
    unit: 'INR',
    format: 'fx',
    impactSectors: ['IT', 'Pharma', 'Auto', 'FMCG'],
    macroNote:
      'USD/INR holding near 92.52 provides a powerful mechanical INR-revenue and EBIT-margin tailwind for Tier-1 IT services and US-generic Pharma exporters.',
    anchors: [87.78, 88.95, 90.15, 90.84, 91.84, 92.26, 92.52],
    volatility: 0.0028,
    seedPhase: 10.4,
    marginSensitivities: [
      {
        ticker: 'TCS',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 135,
        transmissionChannel: '~52% USD billing with India delivery base; every 5% INR depreciation adds ~135 bps to EBIT margin.',
      },
      {
        ticker: 'INFY',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 128,
        transmissionChannel: 'North America accounts for ~59% of revenue; rupee near 92.5 cushions wage-hike & GenAI investment drag.',
      },
      {
        ticker: 'HCLTECH',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 122,
        transmissionChannel: 'High USD-denominated ER&D and software renewals convert directly to INR free cash flow upside.',
      },
      {
        ticker: 'PERSISTENT',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 142,
        transmissionChannel: '~80% North America revenue concentration delivers industry-leading FX margin leverage.',
      },
      {
        ticker: 'TECHM',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 112,
        transmissionChannel: 'Weak INR accelerates Project Fortius EBIT margin turnaround path toward 15% FY27 target.',
      },
      {
        ticker: 'WIPRO',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 108,
        transmissionChannel: 'USD realization tailwind partially offsets muted discretionary consulting volume growth.',
      },
      {
        ticker: 'SUNPHARMA',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 118,
        transmissionChannel: 'High-margin US specialty dermatology franchise (Ilumya/Winlevi) expands INR EBITDA realizations.',
      },
      {
        ticker: 'CIPLA',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 96,
        transmissionChannel: 'North America respiratory & peptide sales realize higher rupee gross margins on 92.5 USD/INR.',
      },
      {
        ticker: 'DRREDDY',
        direction: 'TAILWIND',
        ebitdaBpsPer5PctMove: 104,
        transmissionChannel: 'US generic exports benefit from INR weakness, softening post-gRevlimid revenue transition.',
      },
      {
        ticker: 'MARUTI',
        direction: 'HEADWIND',
        ebitdaBpsPer5PctMove: -46,
        transmissionChannel: 'Imported hybrid powertrains, electronic ECUs, and Suzuki royalty outflows rise with stronger FX.',
      },
      {
        ticker: 'HDFCBANK',
        direction: 'HEADWIND',
        ebitdaBpsPer5PctMove: -18,
        transmissionChannel: 'Elevated USD/INR prompts RBI FX intervention that temporarily tightens domestic INR liquidity.',
      },
      {
        ticker: 'ICICIBANK',
        direction: 'HEADWIND',
        ebitdaBpsPer5PctMove: -14,
        transmissionChannel: 'Mild FII outflow sensitivity during sharp rupee weakness, largely mitigated by domestic deposit franchise.',
      },
      {
        ticker: 'BAJFINANCE',
        direction: 'HEADWIND',
        ebitdaBpsPer5PctMove: -22,
        transmissionChannel: 'Delayed RBI easing due to FX defense keeps incremental wholesale NBFC borrowing costs sticky.',
      },
    ],
  },
];

/**
 * Classifies a commodity's deterministic trend signal based on 1M/YTD momentum and 52W range position.
 */
export function classifyCommodityTrendSignal(input: {
  spot: number;
  low52w: number;
  high52w: number;
  change1mPct: number;
  changeYtdPct: number;
}): CommodityTrendSignal {
  const pos52w = compute52WeekPositionPct(input.spot, input.low52w, input.high52w);
  if (input.change1mPct <= -3.0 || (input.changeYtdPct <= -5.0 && pos52w < 60)) {
    return 'COST RELIEF';
  }
  if (pos52w >= 78 && (input.change1mPct >= 1.5 || input.changeYtdPct >= 10)) {
    return 'BULLISH BREAKOUT';
  }
  return 'RANGEBOUND';
}

export function compute52WeekPositionPct(spot: number, low52w: number, high52w: number): number {
  if (!Number.isFinite(spot) || !Number.isFinite(low52w) || !Number.isFinite(high52w)) return 50;
  const span = high52w - low52w;
  if (span <= 0) return 50;
  const raw = ((spot - low52w) / span) * 100;
  return Math.max(0, Math.min(100, Number(raw.toFixed(1))));
}

function formatDateIsoFromOffset(daysAgo: number): string {
  // Base as-of date: 2026-11-25
  const base = new Date(Date.UTC(2026, 10, 25));
  base.setUTCDate(base.getUTCDate() - daysAgo);
  return base.toISOString().slice(0, 10);
}

function roundForSpot(val: number, spot: number): number {
  if (spot >= 1000) return Math.round(val);
  if (spot >= 50) return Number(val.toFixed(2));
  return Number(val.toFixed(2));
}

function generateInterpolatedSeries(
  anchors: [number, number, number, number, number, number, number],
  totalDays: number,
  volatility: number,
  seedPhase: number,
  spot: number
): CommodityPricePoint[] {
  // Anchor offsets from end (daysAgo): 360, 180, 90, 30, 7, 1, 0
  const anchorDaysAgo = [360, 180, 90, 30, 7, 1, 0];
  const points: CommodityPricePoint[] = [];

  for (let i = totalDays - 1; i >= 0; i -= 1) {
    const daysAgo = i;
    // Find segment containing daysAgo
    let segIdx = anchorDaysAgo.length - 2;
    for (let s = 0; s < anchorDaysAgo.length - 1; s += 1) {
      if (daysAgo <= anchorDaysAgo[s] && daysAgo >= anchorDaysAgo[s + 1]) {
        segIdx = s;
        break;
      }
    }

    const startDay = anchorDaysAgo[segIdx];
    const endDay = anchorDaysAgo[segIdx + 1];
    const startVal = anchors[segIdx];
    const endVal = anchors[segIdx + 1];
    const ratio = startDay === endDay ? 1 : (startDay - daysAgo) / (startDay - endDay);
    const linear = startVal + (endVal - startVal) * ratio;

    // Deterministic smooth wave damped at exact endpoints (daysAgo === 0 or exact anchors)
    const isExactAnchor = daysAgo === 0 || daysAgo === 1;
    const wave = isExactAnchor
      ? 0
      : Math.sin(daysAgo * 0.42 + seedPhase) * volatility * 0.65 +
        Math.cos(daysAgo * 0.17 + seedPhase * 1.4) * volatility * 0.35;

    const close = daysAgo === 0 ? spot : roundForSpot(Math.max(0.01, linear * (1 + wave)), spot);
    points.push({
      date: formatDateIsoFromOffset(daysAgo),
      close,
    });
  }

  return points;
}

export function formatCommoditySpot(value: number, unit: string): string {
  if (unit.includes('₹')) {
    return `₹${Math.round(value).toLocaleString('en-IN')}`;
  }
  if (unit.includes('$')) {
    if (value >= 1000) return `$${Math.round(value).toLocaleString('en-US')}`;
    return `$${value.toFixed(2)}`;
  }
  return value.toFixed(2);
}

/**
 * Generates all 10 institutional commodities & FX benchmarks with 90-day daily historical arrays
 * (and 1Y history for 6M/1Y rebased overlays) and pre-mapped Nifty 500 margin sensitivities.
 */
export function buildInstitutionalCommoditiesDataset(): TapeInstrument[] {
  return COMMODITY_BLUEPRINTS.map((bp) => {
    const full1y = generateInterpolatedSeries(
      bp.anchors,
      361,
      bp.volatility,
      bp.seedPhase,
      bp.spot
    );
    const history90d = full1y.slice(-90);
    // Downsample 1Y to ~73 clean 5-day points ending on exact spot for snappy Recharts 6M/1Y rendering
    const history1y: CommodityPricePoint[] = [];
    for (let i = 0; i < full1y.length; i += 5) {
      history1y.push(full1y[i]);
    }
    if (history1y[history1y.length - 1]?.date !== full1y[full1y.length - 1]?.date) {
      history1y.push(full1y[full1y.length - 1]);
    }

    const sparkline = history90d.slice(-10).map((p) => p.close);
    const trendSignal = classifyCommodityTrendSignal({
      spot: bp.spot,
      low52w: bp.low52w,
      high52w: bp.high52w,
      change1mPct: bp.change1mPct,
      changeYtdPct: bp.changeYtdPct,
    });

    const beneficiaries = bp.marginSensitivities
      .filter((s) => s.direction === 'TAILWIND')
      .map((s) => s.ticker);
    const headwinds = bp.marginSensitivities
      .filter((s) => s.direction === 'HEADWIND')
      .map((s) => s.ticker);

    return {
      id: bp.id,
      symbol: bp.symbol,
      label: bp.label,
      category: bp.category,
      secondaryQuote: bp.secondaryQuote,
      lastValue: bp.spot,
      change1dPct: bp.change1dPct,
      change1wPct: bp.change1wPct,
      change1mPct: bp.change1mPct,
      changeYtdPct: bp.changeYtdPct,
      high52w: bp.high52w,
      low52w: bp.low52w,
      trendSignal,
      unit: bp.unit,
      format: bp.format,
      sparkline,
      history90d,
      history1y,
      impactSectors: bp.impactSectors,
      beneficiaries,
      headwinds,
      marginSensitivities: bp.marginSensitivities,
      macroNote: bp.macroNote,
    };
  });
}

function formatShortDateLabel(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const m = Number(parts[1]) - 1;
  return `${parts[2]} ${months[m] ?? parts[1]}`;
}

/**
 * Builds a Rebased = 100 multi-commodity trend series across 1M / 3M / 6M / 1Y
 * for up to 3 selected commodities simultaneously.
 */
export function buildRebasedCommoditySeries(
  commodities: TapeInstrument[],
  selectedIds: string[],
  timeframe: CommodityTimeframe
): RebasedCommodityPoint[] {
  const cappedIds = selectedIds.slice(0, 3);
  const selected = cappedIds
    .map((id) => commodities.find((c) => c.id === id))
    .filter((c): c is TapeInstrument => Boolean(c));

  if (selected.length === 0) return [];

  const sliceForTimeframe = (c: TapeInstrument): CommodityPricePoint[] => {
    const h90 = c.history90d ?? [];
    const h1y = c.history1y ?? h90;
    if (timeframe === '1M') return h90.slice(-30);
    if (timeframe === '3M') return h90;
    if (timeframe === '6M') return h1y.slice(-37);
    return h1y;
  };

  const seriesByCommodity = selected.map((c) => ({
    id: c.id,
    points: sliceForTimeframe(c),
  }));

  const refPoints = seriesByCommodity[0].points;
  if (refPoints.length === 0) return [];

  const bases = new Map<string, number>();
  for (const s of seriesByCommodity) {
    const baseVal = s.points[0]?.close || 1;
    bases.set(s.id, baseVal);
  }

  return refPoints.map((pt, idx) => {
    const row: RebasedCommodityPoint = {
      date: pt.date,
      label: formatShortDateLabel(pt.date),
    };
    for (const s of seriesByCommodity) {
      const point = s.points[Math.min(idx, s.points.length - 1)];
      const base = bases.get(s.id) ?? 1;
      row[s.id] = Number(((point.close / base) * 100).toFixed(2));
    }
    return row;
  });
}

/**
 * Maps a selected commodity into its Margin Beneficiaries (Tailwind) and Margin Headwinds (Cost Pressure)
 * enriched with Nifty 500 stock metadata and sorted by absolute EBITDA bps sensitivity.
 */
export function getCommodityMarginImpactPanel(
  commodity: TapeInstrument,
  stocks: StockRecord[]
): CommodityMarginImpactPanelData {
  const stockMap = new Map(stocks.map((s) => [s.ticker.toUpperCase(), s]));
  const sensitivities = commodity.marginSensitivities ?? [];

  const enrich = (item: CommodityStockSensitivity): CommodityMarginImpactStockRow => {
    const st = stockMap.get(item.ticker.toUpperCase());
    return {
      ...item,
      companyName: st?.name ?? item.ticker,
      sector: st?.sector ?? (commodity.impactSectors[0] ?? 'Metals'),
      cmp: st?.cmp ?? 0,
      change1dPct: st?.change1dPct ?? 0,
      vgmGrade: st?.vgmGrade ?? 'B',
    };
  };

  const beneficiaries = sensitivities
    .filter((s) => s.direction === 'TAILWIND')
    .map(enrich)
    .sort((a, b) => Math.abs(b.ebitdaBpsPer5PctMove) - Math.abs(a.ebitdaBpsPer5PctMove));

  const headwinds = sensitivities
    .filter((s) => s.direction === 'HEADWIND')
    .map(enrich)
    .sort((a, b) => Math.abs(b.ebitdaBpsPer5PctMove) - Math.abs(a.ebitdaBpsPer5PctMove));

  return {
    commodityId: commodity.id,
    commodityName: commodity.label,
    beneficiaries,
    headwinds,
  };
}

/**
 * Returns the 1-2 primary commodities driving a specific Nifty 500 stock's margins,
 * sorted by absolute EBITDA margin sensitivity (bps per 5% move).
 */
export function getStockCommodityExposures(
  ticker: string,
  commodities: TapeInstrument[],
  maxItems = 2
): StockCommodityExposureSummary[] {
  const target = ticker.trim().toUpperCase();
  const matches: StockCommodityExposureSummary[] = [];

  for (const c of commodities) {
    const hit = (c.marginSensitivities ?? []).find(
      (s) => s.ticker.toUpperCase() === target
    );
    if (!hit) continue;
    matches.push({
      commodityId: c.id,
      commodityName: c.label,
      symbol: c.symbol,
      category: c.category ?? 'Base Metals',
      spotValue: c.lastValue,
      spotDisplay: formatCommoditySpot(c.lastValue, c.unit),
      unit: c.unit,
      change1dPct: c.change1dPct,
      change1mPct: c.change1mPct,
      trendSignal: c.trendSignal ?? 'RANGEBOUND',
      direction: hit.direction,
      ebitdaBpsPer5PctMove: hit.ebitdaBpsPer5PctMove,
      transmissionChannel: hit.transmissionChannel,
    });
  }

  return matches
    .sort((a, b) => Math.abs(b.ebitdaBpsPer5PctMove) - Math.abs(a.ebitdaBpsPer5PctMove))
    .slice(0, maxItems);
}
