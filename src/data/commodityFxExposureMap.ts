import type { StockRecord } from '../types/market';

export type CommodityDirection = 'BENEFICIARY' | 'COST_HEADWIND' | 'PASS_THROUGH' | 'LOW_EXPOSURE';
export type FxDirection = 'WEAK_INR_HELPS' | 'STRONG_INR_HELPS' | 'NEUTRAL';
export type CommodityGroup =
  | 'BRENT_CRUDE'
  | 'NATURAL_GAS'
  | 'METALS_LME'
  | 'STEEL_IRON_ORE'
  | 'COAL_POWER'
  | 'GOLD_PRECIOUS'
  | 'AGRI_PALM_OIL'
  | 'CHEMICALS_API'
  | 'RATES_DOMESTIC';

export interface StockCommodityFxExposure {
  primaryCommodity: string;
  secondaryCommodity?: string;
  commodityGroup: CommodityGroup;
  commodityDirection: CommodityDirection;
  primaryFxPair: 'USD/INR' | 'EUR/INR' | 'GBP/INR' | 'JPY/INR';
  fxDirection: FxDirection;
  fxNote: string;
  rationale: string;
  basis: 'TICKER_EXACT' | 'INDUSTRY_MAP' | 'SECTOR_MAP';
}

type ExposureTemplate = Omit<StockCommodityFxExposure, 'basis'>;

const EXACT_TICKER_MAP: Record<string, ExposureTemplate> = {
  // Oil & Gas — Upstream & Refining / OMC / Gas
  ONGC: {
    primaryCommodity: 'Brent Crude',
    secondaryCommodity: 'Natural Gas',
    commodityGroup: 'BRENT_CRUDE',
    commodityDirection: 'BENEFICIARY',
    primaryFxPair: 'USD/INR',
    fxDirection: 'WEAK_INR_HELPS',
    fxNote: 'USD-linked crude & gas realizations',
    rationale: 'Higher crude lifts realization above windfall/statutory floor.',
  },
  OIL: {
    primaryCommodity: 'Brent Crude',
    secondaryCommodity: 'Natural Gas',
    commodityGroup: 'BRENT_CRUDE',
    commodityDirection: 'BENEFICIARY',
    primaryFxPair: 'USD/INR',
    fxDirection: 'WEAK_INR_HELPS',
    fxNote: 'USD-linked crude realizations',
    rationale: 'Upstream producer directly leveraged to Brent & domestic gas.',
  },
  RELIANCE: {
    primaryCommodity: 'Brent Crude (GRMs)',
    secondaryCommodity: 'Petchem / Polymer',
    commodityGroup: 'BRENT_CRUDE',
    commodityDirection: 'PASS_THROUGH',
    primaryFxPair: 'USD/INR',
    fxDirection: 'WEAK_INR_HELPS',
    fxNote: 'Export-linked refining & O2C USD margins',
    rationale: 'Refining GRMs & petchem spreads drive O2C; Retail/Jio buffer volatility.',
  },
  IOC: {
    primaryCommodity: 'Brent Crude',
    secondaryCommodity: 'Singapore GRM',
    commodityGroup: 'BRENT_CRUDE',
    commodityDirection: 'COST_HEADWIND',
    primaryFxPair: 'USD/INR',
    fxDirection: 'STRONG_INR_HELPS',
    fxNote: 'Heavy crude import bill in USD',
    rationale: 'OMC marketing margins expand when Brent & USD/INR cool.',
  },
  BPCL: {
    primaryCommodity: 'Brent Crude',
    secondaryCommodity: 'Singapore GRM',
    commodityGroup: 'BRENT_CRUDE',
    commodityDirection: 'COST_HEADWIND',
    primaryFxPair: 'USD/INR',
    fxDirection: 'STRONG_INR_HELPS',
    fxNote: 'Crude import cost sensitivity',
    rationale: 'Lower crude supports auto-fuel marketing spreads & working capital.',
  },
  HPCL: {
    primaryCommodity: 'Brent Crude',
    secondaryCommodity: 'Singapore GRM',
    commodityGroup: 'BRENT_CRUDE',
    commodityDirection: 'COST_HEADWIND',
    primaryFxPair: 'USD/INR',
    fxDirection: 'STRONG_INR_HELPS',
    fxNote: 'High marketing leverage to crude imports',
    rationale: 'Highest marketing-to-refining ratio among OMCs; cools with Brent.',
  },
  GAIL: {
    primaryCommodity: 'Natural Gas (LNG)',
    secondaryCommodity: 'LPG / Petchem',
    commodityGroup: 'NATURAL_GAS',
    commodityDirection: 'PASS_THROUGH',
    primaryFxPair: 'USD/INR',
    fxDirection: 'STRONG_INR_HELPS',
    fxNote: 'USD-linked LNG sourcing contracts',
    rationale: 'Transmission volumes benefit from softer spot LNG prices.',
  },
  IGL: {
    primaryCommodity: 'Natural Gas (APM/LNG)',
    commodityGroup: 'NATURAL_GAS',
    commodityDirection: 'COST_HEADWIND',
    primaryFxPair: 'USD/INR',
    fxDirection: 'STRONG_INR_HELPS',
    fxNote: 'RLNG import component in USD',
    rationale: 'CGD gross margins depend on APM allocation vs imported spot LNG.',
  },
  MGL: {
    primaryCommodity: 'Natural Gas (APM/LNG)',
    commodityGroup: 'NATURAL_GAS',
    commodityDirection: 'COST_HEADWIND',
    primaryFxPair: 'USD/INR',
    fxDirection: 'STRONG_INR_HELPS',
    fxNote: 'Imported LNG cost component',
    rationale: 'Lower gas feedstock lifts CNG/PNG unit EBITDA per scm.',
  },
  PETRONET: {
    primaryCommodity: 'Natural Gas (LNG)',
    commodityGroup: 'NATURAL_GAS',
    commodityDirection: 'PASS_THROUGH',
    primaryFxPair: 'USD/INR',
    fxDirection: 'NEUTRAL',
    fxNote: 'Tolling/regasification fee model',
    rationale: 'Softer LNG prices drive higher terminal utilization & volumes.',
  },

  // Aviation & Paints & Tyres & Adhesives
  INDIGO: {
    primaryCommodity: 'ATF / Brent Crude',
    commodityGroup: 'BRENT_CRUDE',
    commodityDirection: 'COST_HEADWIND',
    primaryFxPair: 'USD/INR',
    fxDirection: 'STRONG_INR_HELPS',
    fxNote: 'USD lease rentals, spares & fuel',
    rationale: 'Fuel (~35–40% of opex) and USD aircraft leases dominate margins.',
  },
  ASIANPAINT: {
    primaryCommodity: 'Crude Derivatives / TiO2',
    secondaryCommodity: 'Monomers / Solvents',
    commodityGroup: 'BRENT_CRUDE',
    commodityDirection: 'COST_HEADWIND',
    primaryFxPair: 'USD/INR',
    fxDirection: 'STRONG_INR_HELPS',
    fxNote: 'Imported TiO2 & crude-linked monomers',
    rationale: '~45–50% of raw material basket tracks crude derivatives & TiO2.',
  },
  BERGEPAINT: {
    primaryCommodity: 'Crude Derivatives / TiO2',
    commodityGroup: 'BRENT_CRUDE',
    commodityDirection: 'COST_HEADWIND',
    primaryFxPair: 'USD/INR',
    fxDirection: 'STRONG_INR_HELPS',
    fxNote: 'Imported crude solvents & TiO2',
    rationale: 'Gross margin expands meaningfully on crude & TiO2 deflation.',
  },
  PIDILITIND: {
    primaryCommodity: 'VAM / Crude Derivatives',
    commodityGroup: 'CHEMICALS_API',
    commodityDirection: 'COST_HEADWIND',
    primaryFxPair: 'USD/INR',
    fxDirection: 'STRONG_INR_HELPS',
    fxNote: 'Imported Vinyl Acetate Monomer (VAM)',
    rationale: 'VAM price cycles strongly dictate adhesive gross margins.',
  },
  MRF: {
    primaryCommodity: 'Natural Rubber',
    secondaryCommodity: 'Crude / Carbon Black',
    commodityGroup: 'BRENT_CRUDE',
    commodityDirection: 'COST_HEADWIND',
    primaryFxPair: 'USD/INR',
    fxDirection: 'STRONG_INR_HELPS',
    fxNote: 'Imported rubber & crude derivatives',
    rationale: 'Natural rubber + synthetic rubber/carbon black form ~70% of RM.',
  },
  APOLLOTYRE: {
    primaryCommodity: 'Natural Rubber',
    secondaryCommodity: 'Crude / Carbon Black',
    commodityGroup: 'BRENT_CRUDE',
    commodityDirection: 'COST_HEADWIND',
    primaryFxPair: 'EUR/INR',
    fxDirection: 'NEUTRAL',
    fxNote: 'European ops revenue balances USD imports',
    rationale: 'Rubber & carbon black inflation compress tyre EBITDA/kg.',
  },
  BALKRISIND: {
    primaryCommodity: 'Natural Rubber',
    secondaryCommodity: 'Crude / Carbon Black',
    commodityGroup: 'BRENT_CRUDE',
    commodityDirection: 'COST_HEADWIND',
    primaryFxPair: 'EUR/INR',
    fxDirection: 'WEAK_INR_HELPS',
    fxNote: 'Heavy EU/US OHT export mix',
    rationale: 'Strong export realizations hedge rubber/freight cycles.',
  },

  // Metals & Mining
  TATASTEEL: {
    primaryCommodity: 'Steel (HRC) / Coking Coal',
    secondaryCommodity: 'Iron Ore',
    commodityGroup: 'STEEL_IRON_ORE',
    commodityDirection: 'BENEFICIARY',
    primaryFxPair: 'USD/INR',
    fxDirection: 'WEAK_INR_HELPS',
    fxNote: 'Import-parity steel pricing in USD',
    rationale: 'Captive India iron ore; coking coal imports are key cost swing.',
  },
  JSWSTEEL: {
    primaryCommodity: 'Steel (HRC) / Coking Coal',
    secondaryCommodity: 'Iron Ore',
    commodityGroup: 'STEEL_IRON_ORE',
    commodityDirection: 'BENEFICIARY',
    primaryFxPair: 'USD/INR',
    fxDirection: 'WEAK_INR_HELPS',
    fxNote: 'Export & import-parity steel realizations',
    rationale: 'EBITDA/t sensitive to China HRC spreads & seaborne coking coal.',
  },
  JINDALSTEL: {
    primaryCommodity: 'Steel / Iron Ore',
    secondaryCommodity: 'Thermal & Coking Coal',
    commodityGroup: 'STEEL_IRON_ORE',
    commodityDirection: 'BENEFICIARY',
    primaryFxPair: 'USD/INR',
    fxDirection: 'WEAK_INR_HELPS',
    fxNote: 'Import-parity steel realization',
    rationale: 'High flat/long steel leverage with improving raw-material integration.',
  },
  HINDALCO: {
    primaryCommodity: 'LME Aluminium',
    secondaryCommodity: 'LME Copper / Alumina',
    commodityGroup: 'METALS_LME',
    commodityDirection: 'BENEFICIARY',
    primaryFxPair: 'USD/INR',
    fxDirection: 'WEAK_INR_HELPS',
    fxNote: 'USD-linked LME realizations & Novelis',
    rationale: 'Direct LME aluminium beta plus US/EU Novelis beverage-can spreads.',
  },
  NATIONALUM: {
    primaryCommodity: 'LME Aluminium',
    secondaryCommodity: 'Alumina',
    commodityGroup: 'METALS_LME',
    commodityDirection: 'BENEFICIARY',
    primaryFxPair: 'USD/INR',
    fxDirection: 'WEAK_INR_HELPS',
    fxNote: 'USD-linked alumina & aluminium exports',
    rationale: 'Integrated bauxite-alumina-metal play with high spot LME sensitivity.',
  },
  VEDL: {
    primaryCommodity: 'LME Zinc / Aluminium',
    secondaryCommodity: 'Brent Crude',
    commodityGroup: 'METALS_LME',
    commodityDirection: 'BENEFICIARY',
    primaryFxPair: 'USD/INR',
    fxDirection: 'WEAK_INR_HELPS',
    fxNote: 'USD commodity revenue vs USD debt',
    rationale: 'Diversified zinc, aluminium, oil & silver commodity earnings.',
  },
  HINDZINC: {
    primaryCommodity: 'LME Zinc',
    secondaryCommodity: 'Silver',
    commodityGroup: 'METALS_LME',
    commodityDirection: 'BENEFICIARY',
    primaryFxPair: 'USD/INR',
    fxDirection: 'WEAK_INR_HELPS',
    fxNote: 'LME zinc & LBMA silver USD pricing',
    rationale: 'Global low-cost zinc producer with material silver upside.',
  },
  COALINDIA: {
    primaryCommodity: 'Thermal Coal',
    commodityGroup: 'COAL_POWER',
    commodityDirection: 'BENEFICIARY',
    primaryFxPair: 'USD/INR',
    fxDirection: 'NEUTRAL',
    fxNote: 'Domestic INR FSA & e-auction pricing',
    rationale: 'E-auction premiums track international Newcastle coal benchmarks.',
  },
  NMDC: {
    primaryCommodity: 'Iron Ore',
    commodityGroup: 'STEEL_IRON_ORE',
    commodityDirection: 'BENEFICIARY',
    primaryFxPair: 'USD/INR',
    fxDirection: 'WEAK_INR_HELPS',
    fxNote: 'Indirect global iron ore parity',
    rationale: 'Domestic lump/fines realizations follow global iron ore trends.',
  },

  // Gold & Jewellery / Gold Finance
  TITAN: {
    primaryCommodity: 'Gold',
    secondaryCommodity: 'Diamonds',
    commodityGroup: 'GOLD_PRECIOUS',
    commodityDirection: 'PASS_THROUGH',
    primaryFxPair: 'USD/INR',
    fxDirection: 'NEUTRAL',
    fxNote: 'Gold-on-lease hedging offsets FX',
    rationale: 'Making charges pass through; steep gold spikes can temper volume.',
  },
  KALYANKJIL: {
    primaryCommodity: 'Gold',
    commodityGroup: 'GOLD_PRECIOUS',
    commodityDirection: 'PASS_THROUGH',
    primaryFxPair: 'USD/INR',
    fxDirection: 'NEUTRAL',
    fxNote: 'Middle East USD-pegged revenue hedge',
    rationale: 'Volume-led jewellery retailer; hedges bullion price swings.',
  },
  MUTHOOTFIN: {
    primaryCommodity: 'Gold',
    commodityGroup: 'GOLD_PRECIOUS',
    commodityDirection: 'BENEFICIARY',
    primaryFxPair: 'USD/INR',
    fxDirection: 'NEUTRAL',
    fxNote: 'Domestic INR gold-loan book',
    rationale: 'Higher gold prices expand collateral LTV headroom & AUM growth.',
  },
  MANAPPURAM: {
    primaryCommodity: 'Gold',
    commodityGroup: 'GOLD_PRECIOUS',
    commodityDirection: 'BENEFICIARY',
    primaryFxPair: 'USD/INR',
    fxDirection: 'NEUTRAL',
    fxNote: 'Domestic INR lending book',
    rationale: 'Rising gold supports AUM expansion & lowers collateral risk.',
  },

  // IT Services — Pure USD/EUR Exporters
  TCS: {
    primaryCommodity: 'Low Commodity (Tech)',
    commodityGroup: 'RATES_DOMESTIC',
    commodityDirection: 'LOW_EXPOSURE',
    primaryFxPair: 'USD/INR',
    fxDirection: 'WEAK_INR_HELPS',
    fxNote: '~50% NA USD, ~30% EU/UK billing',
    rationale: '1% INR depreciation typically adds ~25–35 bps EBIT margin tailwind.',
  },
  INFY: {
    primaryCommodity: 'Low Commodity (Tech)',
    commodityGroup: 'RATES_DOMESTIC',
    commodityDirection: 'LOW_EXPOSURE',
    primaryFxPair: 'USD/INR',
    fxDirection: 'WEAK_INR_HELPS',
    fxNote: '~60% NA USD billing',
    rationale: 'Strong natural USD export tailwind on INR weakness.',
  },
  HCLTECH: {
    primaryCommodity: 'Low Commodity (Tech)',
    commodityGroup: 'RATES_DOMESTIC',
    commodityDirection: 'LOW_EXPOSURE',
    primaryFxPair: 'USD/INR',
    fxDirection: 'WEAK_INR_HELPS',
    fxNote: '~60%+ NA USD revenue',
    rationale: 'Services & software renewals gain INR translation on weak rupee.',
  },
  WIPRO: {
    primaryCommodity: 'Low Commodity (Tech)',
    commodityGroup: 'RATES_DOMESTIC',
    commodityDirection: 'LOW_EXPOSURE',
    primaryFxPair: 'USD/INR',
    fxDirection: 'WEAK_INR_HELPS',
    fxNote: 'High USD/EUR export exposure',
    rationale: 'Currency tailwind cushions margin during discretionary slowdowns.',
  },
  TECHM: {
    primaryCommodity: 'Low Commodity (Tech)',
    commodityGroup: 'RATES_DOMESTIC',
    commodityDirection: 'LOW_EXPOSURE',
    primaryFxPair: 'USD/INR',
    fxDirection: 'WEAK_INR_HELPS',
    fxNote: 'Global telecom USD/EUR contracts',
    rationale: 'USD/EUR weakness vs INR directly aids operating margin recovery.',
  },
  LTIM: {
    primaryCommodity: 'Low Commodity (Tech)',
    commodityGroup: 'RATES_DOMESTIC',
    commodityDirection: 'LOW_EXPOSURE',
    primaryFxPair: 'USD/INR',
    fxDirection: 'WEAK_INR_HELPS',
    fxNote: '~70% North America USD revenue',
    rationale: 'Among the highest USD-revenue concentration Indian IT peers.',
  },

  // Auto
  MARUTI: {
    primaryCommodity: 'Steel / Aluminium',
    secondaryCommodity: 'Precious Metals (PGM)',
    commodityGroup: 'STEEL_IRON_ORE',
    commodityDirection: 'COST_HEADWIND',
    primaryFxPair: 'JPY/INR',
    fxDirection: 'STRONG_INR_HELPS',
    fxNote: 'JPY-denominated royalty & imports',
    rationale: 'Softer JPY and flat steel prices expand PV gross margins.',
  },
  TATAMOTORS: {
    primaryCommodity: 'Steel / Aluminium',
    secondaryCommodity: 'Battery Metals',
    commodityGroup: 'STEEL_IRON_ORE',
    commodityDirection: 'COST_HEADWIND',
    primaryFxPair: 'GBP/INR',
    fxDirection: 'WEAK_INR_HELPS',
    fxNote: 'JLR UK/EU/US global revenue mix',
    rationale: 'JLR drives consolidated FX & aluminium/battery-cost sensitivity.',
  },
  'M&M': {
    primaryCommodity: 'Steel / Aluminium',
    commodityGroup: 'STEEL_IRON_ORE',
    commodityDirection: 'COST_HEADWIND',
    primaryFxPair: 'USD/INR',
    fxDirection: 'NEUTRAL',
    fxNote: 'Largely domestic tractor & SUV mix',
    rationale: 'Steel sheet & tyre prices influence SUV/farm-equipment margins.',
  },
  'BAJAJ-AUTO': {
    primaryCommodity: 'Steel / Aluminium',
    commodityGroup: 'STEEL_IRON_ORE',
    commodityDirection: 'COST_HEADWIND',
    primaryFxPair: 'USD/INR',
    fxDirection: 'WEAK_INR_HELPS',
    fxNote: '~40–45% 2W/3W export billing in USD',
    rationale: 'USD export realizations cushion domestic metal cost swings.',
  },

  // FMCG
  HINDUNILVR: {
    primaryCommodity: 'Palm Oil / Agri',
    secondaryCommodity: 'Crude Packaging (HDPE)',
    commodityGroup: 'AGRI_PALM_OIL',
    commodityDirection: 'COST_HEADWIND',
    primaryFxPair: 'USD/INR',
    fxDirection: 'STRONG_INR_HELPS',
    fxNote: 'Imported palm oil & LAB/crude',
    rationale: 'Palm oil (soaps) and crude derivatives (packaging/detergents).',
  },
  BRITANNIA: {
    primaryCommodity: 'Wheat / Sugar / Palm Oil',
    secondaryCommodity: 'Milk / Packaging',
    commodityGroup: 'AGRI_PALM_OIL',
    commodityDirection: 'COST_HEADWIND',
    primaryFxPair: 'USD/INR',
    fxDirection: 'NEUTRAL',
    fxNote: 'Mostly domestic agri basket',
    rationale: 'Flour, sugar, palm oil & packaging dictate biscuit gross margins.',
  },
  NESTLEIND: {
    primaryCommodity: 'Milk / Coffee / Cocoa',
    secondaryCommodity: 'Wheat / Edible Oil',
    commodityGroup: 'AGRI_PALM_OIL',
    commodityDirection: 'COST_HEADWIND',
    primaryFxPair: 'USD/INR',
    fxDirection: 'STRONG_INR_HELPS',
    fxNote: 'Imported coffee/cocoa sensitivity',
    rationale: 'Dairy, coffee & cocoa inflation drive pricing-action cycles.',
  },
  MARICO: {
    primaryCommodity: 'Copra / Edible Oils',
    secondaryCommodity: 'HDPE / Crude Packaging',
    commodityGroup: 'AGRI_PALM_OIL',
    commodityDirection: 'COST_HEADWIND',
    primaryFxPair: 'USD/INR',
    fxDirection: 'NEUTRAL',
    fxNote: 'Domestic copra dominant',
    rationale: 'Copra deflation directly expands Parachute/Saffola gross margins.',
  },
};

function matchRules(text: string): ExposureTemplate | null {
  const hay = text.trim().toLowerCase();
  if (!hay) return null;

  if (/\b(it\s*-|software|information technology|computer|cloud|digital|saas)\b/.test(hay) || hay === 'it') {
    return {
      primaryCommodity: 'Low Commodity (IT Services)',
      commodityGroup: 'RATES_DOMESTIC',
      commodityDirection: 'LOW_EXPOSURE',
      primaryFxPair: 'USD/INR',
      fxDirection: 'WEAK_INR_HELPS',
      fxNote: 'Export billing in USD/EUR',
      rationale: 'Software & IT services earn predominantly foreign-currency revenue.',
    };
  }
  if (/\b(pharma|pharmaceuticals?|drug|biotech|bulk drugs?)\b/.test(hay)) {
    return {
      primaryCommodity: 'API / Specialty Solvents',
      commodityGroup: 'CHEMICALS_API',
      commodityDirection: 'PASS_THROUGH',
      primaryFxPair: 'USD/INR',
      fxDirection: 'WEAK_INR_HELPS',
      fxNote: 'US/EU generic & specialty exports',
      rationale: 'Weak INR aids export realizations; China KSM/API prices affect costs.',
    };
  }
  if (/\b(hospital|diagnostic|healthcare|medical equipment)\b/.test(hay)) {
    return {
      primaryCommodity: 'Medical Consumables (Low)',
      commodityGroup: 'RATES_DOMESTIC',
      commodityDirection: 'LOW_EXPOSURE',
      primaryFxPair: 'USD/INR',
      fxDirection: 'NEUTRAL',
      fxNote: 'Predominantly domestic INR services',
      rationale: 'Low direct commodity volatility; imported equipment minor FX exposure.',
    };
  }
  if (/\b(paint|paints|coatings?)\b/.test(hay)) {
    return {
      primaryCommodity: 'Crude Derivatives / TiO2',
      commodityGroup: 'BRENT_CRUDE',
      commodityDirection: 'COST_HEADWIND',
      primaryFxPair: 'USD/INR',
      fxDirection: 'STRONG_INR_HELPS',
      fxNote: 'Imported crude solvents & TiO2',
      rationale: 'Paints benefit when Brent crude and USD/INR ease.',
    };
  }
  if (/\b(tyre|tyres|rubber)\b/.test(hay)) {
    return {
      primaryCommodity: 'Natural Rubber / Carbon Black',
      commodityGroup: 'BRENT_CRUDE',
      commodityDirection: 'COST_HEADWIND',
      primaryFxPair: 'USD/INR',
      fxDirection: 'STRONG_INR_HELPS',
      fxNote: 'Imported rubber & crude inputs',
      rationale: 'Rubber and crude-linked carbon black dominate tyre cost structure.',
    };
  }
  if (/\b(aviation|airline|airlines|air transport)\b/.test(hay)) {
    return {
      primaryCommodity: 'ATF / Brent Crude',
      commodityGroup: 'BRENT_CRUDE',
      commodityDirection: 'COST_HEADWIND',
      primaryFxPair: 'USD/INR',
      fxDirection: 'STRONG_INR_HELPS',
      fxNote: 'USD fuel & lease costs',
      rationale: 'Airlines have direct negative sensitivity to ATF and weak INR.',
    };
  }
  if (/\b(realty|real estate|residential|commercial projects?|housing)\b/.test(hay)) {
    return {
      primaryCommodity: 'Steel / Cement / Copper',
      commodityGroup: 'STEEL_IRON_ORE',
      commodityDirection: 'COST_HEADWIND',
      primaryFxPair: 'USD/INR',
      fxDirection: 'NEUTRAL',
      fxNote: 'Domestic INR real-estate demand',
      rationale: 'Steel, cement & copper govern construction cost per sq ft.',
    };
  }
  if (/\b(auto|automobile|automobiles|auto components?|ancillar|passenger cars?|utility vehicles?|2\/3 wheelers?|tractors?|commercial vehicles?)\b/.test(hay)) {
    return {
      primaryCommodity: 'Steel / Aluminium',
      commodityGroup: 'STEEL_IRON_ORE',
      commodityDirection: 'COST_HEADWIND',
      primaryFxPair: 'USD/INR',
      fxDirection: 'NEUTRAL',
      fxNote: 'Domestic bias; export OEMs hedge FX',
      rationale: 'Sheet steel, aluminium & rubber represent core auto input costs.',
    };
  }
  if (/\b(cement|construction materials?|building materials?|ceramics?|tiles?|sanitaryware)\b/.test(hay)) {
    return {
      primaryCommodity: 'Petcoke / Coal / Diesel',
      commodityGroup: 'COAL_POWER',
      commodityDirection: 'COST_HEADWIND',
      primaryFxPair: 'USD/INR',
      fxDirection: 'STRONG_INR_HELPS',
      fxNote: 'Imported petcoke & freight energy',
      rationale: 'Power, fuel & freight (~50% of cost) ease with coal/crude relief.',
    };
  }
  if (/\b(refiner|refining|petrochemical|oil exploration|oil & gas|petroleum|crude oil)\b/.test(hay)) {
    return {
      primaryCommodity: 'Brent Crude',
      commodityGroup: 'BRENT_CRUDE',
      commodityDirection: 'PASS_THROUGH',
      primaryFxPair: 'USD/INR',
      fxDirection: 'STRONG_INR_HELPS',
      fxNote: 'USD crude import & crack spreads',
      rationale: 'Margin depends on upstream vs downstream crude & refining spreads.',
    };
  }
  if (/\b(natural gas|gas transmission|cgd|lng|lpg|city gas)\b/.test(hay)) {
    return {
      primaryCommodity: 'Natural Gas (LNG)',
      commodityGroup: 'NATURAL_GAS',
      commodityDirection: 'COST_HEADWIND',
      primaryFxPair: 'USD/INR',
      fxDirection: 'STRONG_INR_HELPS',
      fxNote: 'USD-linked LNG procurement',
      rationale: 'Lower gas feedstock improves CGD/distribution unit margins.',
    };
  }
  if (/\b(steel|iron ore|sponge iron|ferro|pig iron)\b/.test(hay)) {
    return {
      primaryCommodity: 'Steel / Iron Ore / Coking Coal',
      commodityGroup: 'STEEL_IRON_ORE',
      commodityDirection: 'BENEFICIARY',
      primaryFxPair: 'USD/INR',
      fxDirection: 'WEAK_INR_HELPS',
      fxNote: 'Global import-parity pricing',
      rationale: 'Spreads depend on HRC prices vs coking coal & iron ore.',
    };
  }
  if (/\b(aluminium|copper|zinc|metals?|mining|minerals?|non\s*-?\s*ferrous)\b/.test(hay)) {
    return {
      primaryCommodity: 'LME Base Metals',
      commodityGroup: 'METALS_LME',
      commodityDirection: 'BENEFICIARY',
      primaryFxPair: 'USD/INR',
      fxDirection: 'WEAK_INR_HELPS',
      fxNote: 'USD-denominated LME benchmarks',
      rationale: 'Revenue tracks global LME commodity cycle directly.',
    };
  }
  if (/\b(coal|power generation|power transmission|electricity|power|utilities)\b/.test(hay)) {
    return {
      primaryCommodity: 'Thermal Coal / Power Fuel',
      commodityGroup: 'COAL_POWER',
      commodityDirection: 'PASS_THROUGH',
      primaryFxPair: 'USD/INR',
      fxDirection: 'NEUTRAL',
      fxNote: 'Largely regulated domestic tariffs',
      rationale: 'Fuel pass-through tariffs insulate regulated power utilities.',
    };
  }
  if (/\b(jewellery|jewelry|gold|bullion|gems?|diamond|diamonds)\b/.test(hay)) {
    return {
      primaryCommodity: 'Gold / Precious Metals',
      commodityGroup: 'GOLD_PRECIOUS',
      commodityDirection: 'PASS_THROUGH',
      primaryFxPair: 'USD/INR',
      fxDirection: 'NEUTRAL',
      fxNote: 'Bullion hedge offsets USD swings',
      rationale: 'Retailers pass through bullion; demand elasticity watches price spikes.',
    };
  }
  if (/\b(chemicals?|fertilizer|fertiliser|agrochem|pesticides?|specialty chem|dyes?|pigments?|fluorochem)\b/.test(hay)) {
    return {
      primaryCommodity: 'Crude Feedstock / Specialty Chem',
      commodityGroup: 'CHEMICALS_API',
      commodityDirection: 'PASS_THROUGH',
      primaryFxPair: 'USD/INR',
      fxDirection: 'WEAK_INR_HELPS',
      fxNote: 'Global export pricing vs imports',
      rationale: 'Specialty & agrochem exporters balance feedstock vs USD realizations.',
    };
  }
  if (/\b(sugar|agri|tea|coffee|edible oil|food products?|packaged foods?|dairy|breweries|distilleries|beverages?)\b/.test(hay)) {
    return {
      primaryCommodity: 'Agri Basket / Sugar / Edible Oil',
      commodityGroup: 'AGRI_PALM_OIL',
      commodityDirection: 'PASS_THROUGH',
      primaryFxPair: 'USD/INR',
      fxDirection: 'NEUTRAL',
      fxNote: 'Domestic MSP / crop-cycle pricing',
      rationale: 'Monsoon, MSP & global soft-commodity spreads govern margins.',
    };
  }
  if (/\b(fmcg|fast moving|personal products?|household products?|staples?|tobacco)\b/.test(hay)) {
    return {
      primaryCommodity: 'Palm Oil / Agri / Packaging',
      commodityGroup: 'AGRI_PALM_OIL',
      commodityDirection: 'COST_HEADWIND',
      primaryFxPair: 'USD/INR',
      fxDirection: 'STRONG_INR_HELPS',
      fxNote: 'Imported oils & crude packaging',
      rationale: 'Lower agri & crude packaging costs support gross margin expansion.',
    };
  }
  if (/\b(consumer durables?|appliances?|electronics?|electrical equipment|cables?|wires?|footwear|apparel|textiles?|retail)\b/.test(hay)) {
    return {
      primaryCommodity: 'Copper / Polymers / Cotton',
      commodityGroup: 'METALS_LME',
      commodityDirection: 'COST_HEADWIND',
      primaryFxPair: 'USD/INR',
      fxDirection: 'STRONG_INR_HELPS',
      fxNote: 'Imported electronic/polymer inputs',
      rationale: 'Input metals, plastics & cotton drive consumer discretionary margins.',
    };
  }
  if (/\b(bank|banks|banking|nbfc|financial|finance|insurance|capital markets?|amc|brokerage|fintech|housing finance)\b/.test(hay)) {
    return {
      primaryCommodity: 'Low Commodity (Rates Sensitive)',
      commodityGroup: 'RATES_DOMESTIC',
      commodityDirection: 'LOW_EXPOSURE',
      primaryFxPair: 'USD/INR',
      fxDirection: 'NEUTRAL',
      fxNote: 'RBI Repo / G-Sec yield driven',
      rationale: 'Minimal direct commodity risk; sensitive to domestic inflation & rates.',
    };
  }
  if (/\b(aerospace|defense|defence|capital goods?|heavy electrical|engineering|infrastructure|construction|epc|ports?|logistics|shipping|railways?)\b/.test(hay)) {
    return {
      primaryCommodity: 'Steel / Cement / Copper',
      commodityGroup: 'STEEL_IRON_ORE',
      commodityDirection: 'COST_HEADWIND',
      primaryFxPair: 'USD/INR',
      fxDirection: 'NEUTRAL',
      fxNote: 'Domestic order books & escalation clauses',
      rationale: 'Input metals/cement affect fixed-price project execution margins.',
    };
  }
  if (/\b(telecom|telecommunication|tower|broadband)\b/.test(hay)) {
    return {
      primaryCommodity: 'Low Commodity (Energy Minor)',
      commodityGroup: 'RATES_DOMESTIC',
      commodityDirection: 'LOW_EXPOSURE',
      primaryFxPair: 'USD/INR',
      fxDirection: 'STRONG_INR_HELPS',
      fxNote: 'Imported USD network capex',
      rationale: 'Largely domestic INR ARPU; minor FX impact on equipment capex.',
    };
  }
  if (/\b(paper|packaging|plastics?|glass)\b/.test(hay)) {
    return {
      primaryCommodity: 'Wood Pulp / Polymers',
      commodityGroup: 'CHEMICALS_API',
      commodityDirection: 'COST_HEADWIND',
      primaryFxPair: 'USD/INR',
      fxDirection: 'STRONG_INR_HELPS',
      fxNote: 'Imported pulp & crude-linked resin',
      rationale: 'Pulp, waste paper & polymer resin drive packaging margins.',
    };
  }

  return null;
}

function mapByIndustryOrSector(stock: StockRecord): { tpl: ExposureTemplate; basis: 'INDUSTRY_MAP' | 'SECTOR_MAP' } {
  // Tiered matching: most-specific field first so broad macroSector words never hijack specific industries
  const fromBasic = matchRules(stock.basicIndustry ?? '');
  if (fromBasic) return { tpl: fromBasic, basis: 'INDUSTRY_MAP' };

  const fromIndustry = matchRules(stock.industry ?? '');
  if (fromIndustry) return { tpl: fromIndustry, basis: 'INDUSTRY_MAP' };

  const fromSector = matchRules(stock.sector ?? '');
  if (fromSector) return { tpl: fromSector, basis: 'SECTOR_MAP' };

  const fromMacro = matchRules(stock.macroSector ?? '');
  if (fromMacro) return { tpl: fromMacro, basis: 'SECTOR_MAP' };

  return {
    tpl: {
      primaryCommodity: 'Broad Energy / Rates',
      commodityGroup: 'RATES_DOMESTIC',
      commodityDirection: 'LOW_EXPOSURE',
      primaryFxPair: 'USD/INR',
      fxDirection: 'NEUTRAL',
      fxNote: 'Domestic INR revenue profile',
      rationale: 'Indirect macro exposure via domestic inflation, freight & interest rates.',
    },
    basis: 'SECTOR_MAP',
  };
}

export function getStockCommodityFxExposure(stock: StockRecord): StockCommodityFxExposure {
  const upper = stock.ticker.toUpperCase();
  const exact = EXACT_TICKER_MAP[upper];
  if (exact) {
    return { ...exact, basis: 'TICKER_EXACT' };
  }
  const { tpl, basis } = mapByIndustryOrSector(stock);
  return { ...tpl, basis };
}
