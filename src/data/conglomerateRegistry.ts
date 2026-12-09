import type { StockRecord } from '../types/market.ts';
import type {
  ConglomerateProfile,
  SotpModelRecord,
  SotpSegmentInput,
} from '../types/sotp.ts';

/**
 * Pure structural corporate registry for Nifty 500 diversified conglomerates & holding companies.
 * ZERO hardcoded financial numbers (no fake Revenue / EBITDA / PAT / Stake % / Net Debt).
 * All pure-play peer tickers and listed subsidiary tickers are verified live Nifty 500 symbols.
 */
export const CONGLOMERATE_REGISTRY: Record<string, ConglomerateProfile> = {
  RELIANCE: {
    ticker: 'RELIANCE',
    archetype: 'MULTI_SEGMENT',
    shortTag: 'SOTP',
    headline: 'O2C Refining + Jio Digital Telecom + Reliance Retail + New Energy',
    applesToOrangesNote:
      'Screener classifies RELIANCE under Oil & Gas Refining, yet consumer telecom (Jio) and organized retail (Reliance Retail) command structurally higher multiples than refining peers like IOC/BPCL.',
    defaultHoldcoDiscountPct: 10,
    segments: [
      {
        id: 'o2c',
        name: 'Oil-to-Chemicals (O2C)',
        businessType: 'Refining & Petrochemicals',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['IOC', 'BPCL', 'MRPL'],
        description: 'Jamnagar refining & petrochemical complex benchmarked to pure-play refiners.',
      },
      {
        id: 'jio',
        name: 'Jio Platforms (Digital & Telecom)',
        businessType: 'Telecom & Digital Services',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['BHARTIARTL', 'BHARTIHEXA', 'INDUSTOWER'],
        description: '4G/5G telecom, home broadband & digital services benchmarked to telecom pure-plays.',
      },
      {
        id: 'retail',
        name: 'Reliance Retail Ventures',
        businessType: 'Organized Retail & Omnichannel',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['DMART', 'TRENT', 'VMM'],
        description: 'Grocery, fashion, electronics & JioMart benchmarked to pure-play Indian retailers.',
      },
      {
        id: 'ep',
        name: 'Oil & Gas Exploration (KG-D6)',
        businessType: 'Upstream E&P',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['ONGC'],
        description: 'Domestic deepwater gas production benchmarked to upstream E&P.',
      },
      {
        id: 'new_energy',
        name: 'New Energy & Giga Factories',
        businessType: 'Solar / Battery / Green H2',
        valuationMethod: 'NAV_BOOK',
        purePlayPeers: ['NTPC', 'TATAPOWER', 'ADANIGREEN'],
        description: 'Jamnagar clean-energy giga-complex valued at invested capital / book until EBITDA ramp.',
      },
    ],
  },

  ITC: {
    ticker: 'ITC',
    archetype: 'MULTI_SEGMENT',
    shortTag: 'SOTP',
    headline: 'Cigarettes + FMCG-Others + Agri + Paperboards + ITC Hotels Stake',
    applesToOrangesNote:
      'Comparing ITC on consolidated P/E against pure-play HPC/Foods peers (HUL, Nestle) conflates its high-ROCE cash-cow Cigarette franchise with scaling FMCG-Others, cyclical Paperboards, and Agri.',
    defaultHoldcoDiscountPct: 15,
    segments: [
      {
        id: 'cigarettes',
        name: 'Cigarettes & Tobacco',
        businessType: 'High-Margin Core Cash Cow',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['HINDUNILVR', 'DABUR', 'MARICO'],
        description: 'Dominant Indian cigarettes franchise valued on disciplined cash-flow multiple.',
      },
      {
        id: 'fmcg_others',
        name: 'FMCG — Others (Aashirvaad / Sunfeast)',
        businessType: 'Packaged Foods & Personal Care',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['NESTLEIND', 'BRITANNIA', 'TATACONSUM', 'DABUR'],
        description: 'Branded staples, biscuits, snacks & personal care benchmarked to food FMCG pure-plays.',
      },
      {
        id: 'agri',
        name: 'Agri Business',
        businessType: 'Leaf Tobacco & Value-Added Agri',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['AWL', 'PATANJALI', 'LTFOODS'],
        description: 'Agri sourcing, spices & leaf tobacco exports.',
      },
      {
        id: 'paperboards',
        name: 'Paperboards, Paper & Packaging',
        businessType: 'Specialty Paper & Packaging',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['SRF', 'PIDILITIND'],
        description: 'Integrated paperboard & sustainable packaging business.',
      },
      {
        id: 'itchotels_stake',
        name: 'ITC Hotels (Listed Stake)',
        businessType: 'Listed Hospitality Subsidiary',
        valuationMethod: 'LISTED_STAKE',
        listedTicker: 'ITCHOTELS',
        purePlayPeers: ['INDHOTEL', 'EIHOTEL'],
        description: 'Retained listed equity stake in demerged ITC Hotels marked to live NSE market cap.',
      },
    ],
  },

  LT: {
    ticker: 'LT',
    archetype: 'MULTI_SEGMENT',
    shortTag: 'SOTP',
    headline: 'Core EPC Infrastructure + Hi-Tech/Defence + Listed IT & NBFC Stakes',
    applesToOrangesNote:
      'L&T consolidated P/E is heavily skewed because a major slice of its market cap sits in listed IT/Finance subsidiaries (LTM, LTTS, LTF) that trade on completely different multiples from core EPC.',
    defaultHoldcoDiscountPct: 20,
    segments: [
      {
        id: 'core_epc',
        name: 'Core EPC (Infrastructure & Energy Projects)',
        businessType: 'Engineering & Construction',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['SIEMENS', 'ABB', 'CUMMINSIND', 'THERMAX'],
        description: 'Core domestic & Middle East infrastructure, hydrocarbons, and power EPC.',
      },
      {
        id: 'hitech_def',
        name: 'Hi-Tech Manufacturing & Precision Engineering',
        businessType: 'Defence, Aerospace & Heavy Engg',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['BEL', 'HAL', 'BHEL'],
        description: 'Defence systems, heavy forging & electrolyser manufacturing.',
      },
      {
        id: 'ltm_stake',
        name: 'LTIMindtree (Listed Stake)',
        businessType: 'Listed IT Services Subsidiary',
        valuationMethod: 'LISTED_STAKE',
        listedTicker: 'LTM',
        purePlayPeers: ['TCS', 'INFY', 'HCLTECH'],
        description: 'Live market value of L&T shareholding in LTM.',
      },
      {
        id: 'ltts_stake',
        name: 'L&T Technology Services (Listed Stake)',
        businessType: 'Listed ER&D Subsidiary',
        valuationMethod: 'LISTED_STAKE',
        listedTicker: 'LTTS',
        purePlayPeers: ['TATAELXSI', 'TATATECH', 'PERSISTENT'],
        description: 'Live market value of L&T shareholding in LTTS.',
      },
      {
        id: 'ltf_stake',
        name: 'L&T Finance (Listed Stake)',
        businessType: 'Listed Retail NBFC Subsidiary',
        valuationMethod: 'LISTED_STAKE',
        listedTicker: 'LTF',
        purePlayPeers: ['CHOLAFIN', 'SHRIRAMFIN', 'M&MFIN'],
        description: 'Live market value of L&T shareholding in LTF.',
      },
    ],
  },

  GRASIM: {
    ticker: 'GRASIM',
    archetype: 'HOLDCO',
    shortTag: 'HoldCo',
    headline: 'UltraTech Cement + AB Capital Listed Stakes + Birla Opus Paints + VSF/Chemicals',
    applesToOrangesNote:
      'Grasim is a classic HoldCo-plus-operating hybrid: its listed stakes in UltraTech Cement and AB Capital often exceed a majority of Grasim’s market cap, making consolidated P/E meaningless without HoldCo SOTP.',
    defaultHoldcoDiscountPct: 25,
    segments: [
      {
        id: 'ultracemco_stake',
        name: 'UltraTech Cement (Listed Stake)',
        businessType: 'Listed Cement Leader',
        valuationMethod: 'LISTED_STAKE',
        listedTicker: 'ULTRACEMCO',
        purePlayPeers: ['SHREECEM', 'AMBUJACEM', 'DALBHARAT'],
        description: 'Controlling stake in India’s largest cement producer marked to live market cap.',
      },
      {
        id: 'abcapital_stake',
        name: 'Aditya Birla Capital (Listed Stake)',
        businessType: 'Listed Financial Services',
        valuationMethod: 'LISTED_STAKE',
        listedTicker: 'ABCAPITAL',
        purePlayPeers: ['BAJAJFINSV', 'CHOLAFIN', 'LTF'],
        description: 'Controlling stake in Aditya Birla Capital marked to live market cap.',
      },
      {
        id: 'vsf_chem',
        name: 'Standalone Viscose (VSF) & Chemicals',
        businessType: 'Cellulosic Fibres & Chlor-Alkali',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['SRF', 'TATACHEM', 'DEEPAKNTR'],
        description: 'Standalone cellulosic staple fibre, caustic soda & epoxy chemicals.',
      },
      {
        id: 'birla_opus',
        name: 'Birla Opus Paints & B2B E-Commerce',
        businessType: 'Decorative Paints & Building Materials',
        valuationMethod: 'EV_SALES',
        purePlayPeers: ['ASIANPAINT', 'BERGEPAINT', 'PIDILITIND'],
        description: 'Scaling decorative paints & Birla Pivot B2B platform valued on EV/Sales or invested capital.',
      },
    ],
  },

  'M&M': {
    ticker: 'M&M',
    archetype: 'MULTI_SEGMENT',
    shortTag: 'SOTP',
    headline: 'Core SUV/LCV Auto + High-ROCE Tractors + Tech Mahindra & M&M Finance Stakes',
    applesToOrangesNote:
      'M&M blends cyclical/high-growth SUVs, high-margin market-leading Farm Equipment (Tractors), and major listed stakes in Tech Mahindra and M&M Financial Services.',
    defaultHoldcoDiscountPct: 20,
    segments: [
      {
        id: 'auto',
        name: 'Automotive (SUVs, LCVs & EVs)',
        businessType: 'Passenger & Commercial Vehicles',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['MARUTI', 'TMPV', 'TMCV', 'EICHERMOT'],
        description: 'Core SUV and LCV business benchmarked to Indian OEM pure-plays.',
      },
      {
        id: 'farm',
        name: 'Farm Equipment (Tractors)',
        businessType: 'Agricultural Machinery',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['ESCORTS', 'BAJAJ-AUTO', 'TVSMOTOR'],
        description: 'High-ROCE domestic & global tractor franchise.',
      },
      {
        id: 'techm_stake',
        name: 'Tech Mahindra (Listed Stake)',
        businessType: 'Listed IT Services Associate',
        valuationMethod: 'LISTED_STAKE',
        listedTicker: 'TECHM',
        purePlayPeers: ['TCS', 'INFY', 'WIPRO'],
        description: 'Live market value of M&M stake in Tech Mahindra.',
      },
      {
        id: 'mmfin_stake',
        name: 'M&M Financial Services (Listed Stake)',
        businessType: 'Listed Rural NBFC Subsidiary',
        valuationMethod: 'LISTED_STAKE',
        listedTicker: 'M&MFIN',
        purePlayPeers: ['CHOLAFIN', 'SHRIRAMFIN', 'LTF'],
        description: 'Live market value of M&M stake in M&MFIN.',
      },
    ],
  },

  BAJAJFINSV: {
    ticker: 'BAJAJFINSV',
    archetype: 'HOLDCO',
    shortTag: 'HoldCo',
    headline: 'Bajaj Finance Listed Stake + General Insurance (BAGIC) + Life Insurance (BALIC)',
    applesToOrangesNote:
      'Bajaj Finserv is a financial services HoldCo combining its listed majority stake in Bajaj Finance with two large unlisted insurance franchises (BAGIC & BALIC) that require P/E or P/EV valuation.',
    defaultHoldcoDiscountPct: 20,
    segments: [
      {
        id: 'bajfinance_stake',
        name: 'Bajaj Finance (Listed Stake)',
        businessType: 'Listed Premier NBFC',
        valuationMethod: 'LISTED_STAKE',
        listedTicker: 'BAJFINANCE',
        purePlayPeers: ['CHOLAFIN', 'SHRIRAMFIN', 'BAJAJHFL'],
        description: 'Controlling stake in Bajaj Finance marked to live market cap.',
      },
      {
        id: 'bagic',
        name: 'Bajaj Allianz General Insurance (BAGIC)',
        businessType: 'General Insurance',
        valuationMethod: 'PE',
        purePlayPeers: ['ICICIGI', 'STARHEALTH'],
        description: 'Unlisted general insurer benchmarked to ICICI Lombard P/E.',
      },
      {
        id: 'balic',
        name: 'Bajaj Allianz Life Insurance (BALIC)',
        businessType: 'Life Insurance',
        valuationMethod: 'PE',
        purePlayPeers: ['SBILIFE', 'HDFCLIFE', 'MFSL'],
        description: 'Unlisted life insurer benchmarked to listed life insurance peers.',
      },
      {
        id: 'bfs_emerging',
        name: 'Bajaj Finserv AMC, Health & Direct',
        businessType: 'Asset Management & FinTech',
        valuationMethod: 'NAV_BOOK',
        purePlayPeers: ['HDFCAMC', 'NAM-INDIA', 'UTIAMC'],
        description: 'Scaling AMC & health-tech platforms valued at book / invested capital.',
      },
    ],
  },

  BAJAJHLDNG: {
    ticker: 'BAJAJHLDNG',
    archetype: 'HOLDCO',
    shortTag: 'HoldCo',
    headline: 'Pure Investment HoldCo: Bajaj Auto + Bajaj Finserv + Liquid Treasury',
    applesToOrangesNote:
      'Bajaj Holdings & Investment is a pure-play investment holding company whose intrinsic value is almost entirely its listed stakes in Bajaj Auto and Bajaj Finserv plus its treasury book.',
    defaultHoldcoDiscountPct: 25,
    segments: [
      {
        id: 'bajaj_auto_stake',
        name: 'Bajaj Auto (Listed Stake)',
        businessType: 'Listed 2W/3W Auto OEM',
        valuationMethod: 'LISTED_STAKE',
        listedTicker: 'BAJAJ-AUTO',
        purePlayPeers: ['TVSMOTOR', 'EICHERMOT', 'HEROMOTOCO'],
        description: 'Strategic listed equity stake in Bajaj Auto.',
      },
      {
        id: 'bajajfinsv_stake',
        name: 'Bajaj Finserv (Listed Stake)',
        businessType: 'Listed Financial HoldCo',
        valuationMethod: 'LISTED_STAKE',
        listedTicker: 'BAJAJFINSV',
        purePlayPeers: ['BAJFINANCE', 'ABCAPITAL', 'CHOLAHLDNG'],
        description: 'Strategic listed equity stake in Bajaj Finserv.',
      },
      {
        id: 'treasury_book',
        name: 'Other Investments & Fixed Income Book',
        businessType: 'Treasury & Marketable Securities',
        valuationMethod: 'NAV_BOOK',
        purePlayPeers: ['TATAINVEST', 'JIOFIN'],
        description: 'Net marketable equities, debt securities & cash held on standalone balance sheet.',
      },
    ],
  },

  ADANIENT: {
    ticker: 'ADANIENT',
    archetype: 'MULTI_SEGMENT',
    shortTag: 'SOTP',
    headline: 'Incubator: Airports + ANIL Green Energy Mfg + Roads + Data Centres + Mining',
    applesToOrangesNote:
      'Adani Enterprises is an infrastructure incubator combining regulated Airports, solar/wind/green-hydrogen manufacturing (ANIL), toll roads, data centres, and coal trading — consolidated multiples cannot reflect asset-level values.',
    defaultHoldcoDiscountPct: 15,
    segments: [
      {
        id: 'airports',
        name: 'Adani Airport Holdings',
        businessType: 'Airport Infrastructure',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['GMRAIRPORT', 'ADANIPORTS'],
        description: '7 operational airports plus Navi Mumbai International Airport.',
      },
      {
        id: 'anil',
        name: 'ANIL Ecosystem (Solar / Wind / Green H2)',
        businessType: 'Renewable Equipment Manufacturing',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['ADANIGREEN', 'TATAPOWER', 'JSWENERGY'],
        description: 'Integrated solar cell/module, wind turbine & electrolyser manufacturing.',
      },
      {
        id: 'roads',
        name: 'Adani Road Transport',
        businessType: 'Highway HAM / BOT Assets',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['LT', 'ADANIPORTS'],
        description: 'Expressway & highway portfolio.',
      },
      {
        id: 'irm_mining',
        name: 'Integrated Resources & Mining Services',
        businessType: 'Coal Trading & Mine Development',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['NMDC', 'VEDL'],
        description: 'Mature cash-generating resource management & MDO operations.',
      },
    ],
  },

  VEDL: {
    ticker: 'VEDL',
    archetype: 'MULTI_SEGMENT',
    shortTag: 'SOTP',
    headline: 'Hindustan Zinc Listed Stake + Aluminium + Cairn Oil & Gas + Power/Iron Ore',
    applesToOrangesNote:
      'Vedanta’s listed stake in Hindustan Zinc is a huge component of its consolidated enterprise value, alongside wholly-owned Aluminium smelting, Cairn Oil & Gas, and Iron Ore/Power.',
    defaultHoldcoDiscountPct: 15,
    segments: [
      {
        id: 'hindzinc_stake',
        name: 'Hindustan Zinc (Listed Stake)',
        businessType: 'Listed Zinc, Lead & Silver Miner',
        valuationMethod: 'LISTED_STAKE',
        listedTicker: 'HINDZINC',
        purePlayPeers: ['NATIONALUM', 'NMDC'],
        description: 'Majority listed stake in Hindustan Zinc marked to live market cap.',
      },
      {
        id: 'aluminium',
        name: 'Aluminium Smelting & Alumina',
        businessType: 'Integrated Primary Aluminium',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['HINDALCO', 'NATIONALUM'],
        description: 'Jharsuguda, BALCO smelters & Lanjigarh alumina refinery.',
      },
      {
        id: 'oil_gas',
        name: 'Cairn India (Oil & Gas)',
        businessType: 'Upstream Crude & Gas',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['ONGC', 'BPCL'],
        description: 'Rajasthan & offshore oil & gas blocks.',
      },
      {
        id: 'power_steel',
        name: 'Power, Iron Ore, Steel & Copper',
        businessType: 'Merchant Power & Ferrous',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['JSWENERGY', 'NTPC', 'TATASTEEL'],
        description: 'Merchant thermal power, ESL Steel & iron ore mines.',
      },
    ],
  },

  GODREJIND: {
    ticker: 'GODREJIND',
    archetype: 'HOLDCO',
    shortTag: 'HoldCo',
    headline: 'Godrej Consumer + Godrej Properties Listed Stakes + Oleo-Chemicals + Capital',
    applesToOrangesNote:
      'Godrej Industries is a classic group HoldCo whose listed stakes in GCPL and Godrej Properties dwarf its standalone Oleo-Chemicals operating business.',
    defaultHoldcoDiscountPct: 30,
    segments: [
      {
        id: 'godrejcp_stake',
        name: 'Godrej Consumer Products (Listed Stake)',
        businessType: 'Listed FMCG Subsidiary',
        valuationMethod: 'LISTED_STAKE',
        listedTicker: 'GODREJCP',
        purePlayPeers: ['HINDUNILVR', 'DABUR', 'MARICO'],
        description: 'Listed stake in GCPL marked to live NSE market cap.',
      },
      {
        id: 'godrejprop_stake',
        name: 'Godrej Properties (Listed Stake)',
        businessType: 'Listed Real Estate Developer',
        valuationMethod: 'LISTED_STAKE',
        listedTicker: 'GODREJPROP',
        purePlayPeers: ['GODREJPROP'],
        description: 'Listed stake in Godrej Properties marked to live NSE market cap.',
      },
      {
        id: 'chemicals',
        name: 'Standalone Oleo-Chemicals',
        businessType: 'Specialty Surfactants & Fatty Alcohols',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['DEEPAKNTR', 'AARTIIND', 'ATUL'],
        description: 'Standalone chemicals operating division.',
      },
      {
        id: 'godrej_capital',
        name: 'Godrej Capital & Agrovet Holdings',
        businessType: 'NBFC & Agri Holdings',
        valuationMethod: 'NAV_BOOK',
        purePlayPeers: ['CHOLAFIN', 'LTF'],
        description: 'Value of unlisted Godrej Capital NBFC & other group investments.',
      },
    ],
  },

  BHARTIARTL: {
    ticker: 'BHARTIARTL',
    archetype: 'MULTI_SEGMENT',
    shortTag: 'SOTP',
    headline: 'India Wireless & Homes + Airtel Africa + Indus Towers & Bharti Hexacom Stakes',
    applesToOrangesNote:
      'Bharti Airtel spans high-multiple Indian telecom/broadband, African FX-exposed telecom & mobile money, plus major listed stakes in Indus Towers and Bharti Hexacom.',
    defaultHoldcoDiscountPct: 15,
    segments: [
      {
        id: 'india_mobile',
        name: 'India Mobile, Homes & Airtel Business',
        businessType: 'Domestic Telecom & Enterprise',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['BHARTIHEXA', 'IDEA'],
        description: 'Core India wireless, broadband & B2B connectivity.',
      },
      {
        id: 'africa',
        name: 'Airtel Africa (Telecom & Mobile Money)',
        businessType: 'Emerging-Market Telecom & FinTech',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['BHARTIHEXA'],
        description: 'Pan-African wireless & Airtel Money operations.',
      },
      {
        id: 'industower_stake',
        name: 'Indus Towers (Listed Stake)',
        businessType: 'Listed Telecom Tower Infra',
        valuationMethod: 'LISTED_STAKE',
        listedTicker: 'INDUSTOWER',
        purePlayPeers: ['INDUSTOWER'],
        description: 'Controlling stake in Indus Towers marked to live NSE market cap.',
      },
      {
        id: 'bhartihexa_stake',
        name: 'Bharti Hexacom (Listed Stake)',
        businessType: 'Listed Regional Telecom Subsidiary',
        valuationMethod: 'LISTED_STAKE',
        listedTicker: 'BHARTIHEXA',
        purePlayPeers: ['BHARTIHEXA'],
        description: 'Majority stake in Bharti Hexacom (avoid double counting if included in India Mobile EBITDA).',
      },
    ],
  },

  ETERNAL: {
    ticker: 'ETERNAL',
    archetype: 'MULTI_SEGMENT',
    shortTag: 'SOTP',
    headline: 'Food Delivery (Zomato) + Quick Commerce (Blinkit) + Going-Out (District) + Hyperpure',
    applesToOrangesNote:
      'Eternal combines mature cash-generating Food Delivery with hyper-growth Quick Commerce (Blinkit), which is valued like high-growth retail/e-commerce rather than mature food aggregators.',
    defaultHoldcoDiscountPct: 0,
    segments: [
      {
        id: 'food_delivery',
        name: 'Food Delivery (Zomato)',
        businessType: 'Mature Consumer Internet Marketplace',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['SWIGGY', 'NYKAA'],
        description: 'Profitable food delivery marketplace.',
      },
      {
        id: 'blinkit',
        name: 'Quick Commerce (Blinkit)',
        businessType: 'Dark-Store 10-Min Retail',
        valuationMethod: 'EV_SALES',
        purePlayPeers: ['DMART', 'TRENT', 'SWIGGY'],
        description: 'High-growth quick-commerce retail benchmarked to organized retail & Swiggy Instamart.',
      },
      {
        id: 'hyperpure_district',
        name: 'Hyperpure B2B & District Going-Out',
        businessType: 'B2B Restaurant Supply & Ticketing',
        valuationMethod: 'EV_SALES',
        purePlayPeers: ['NYKAA', 'SWIGGY'],
        description: 'B2B kitchen supplies and live events/dining-out platform.',
      },
    ],
  },

  ABCAPITAL: {
    ticker: 'ABCAPITAL',
    archetype: 'MULTI_SEGMENT',
    shortTag: 'SOTP',
    headline: 'NBFC Lending + Housing Finance + Listed AMC Stake (ABSLAMC) + Life/Health Insurance',
    applesToOrangesNote:
      'Aditya Birla Capital spans lending (valued on P/B), asset management (listed ABSLAMC stake), and life/health insurance (valued on P/E or embedded value).',
    defaultHoldcoDiscountPct: 15,
    segments: [
      {
        id: 'abfl_nbfc',
        name: 'NBFC Lending (ABFL)',
        businessType: 'Diversified SME & Retail NBFC',
        valuationMethod: 'PB',
        purePlayPeers: ['CHOLAFIN', 'SHRIRAMFIN', 'LTF', 'M&MFIN'],
        description: 'Core corporate, SME & retail lending book valued on Price-to-Book.',
      },
      {
        id: 'abhfl',
        name: 'Housing Finance (ABHFL)',
        businessType: 'Affordable & Prime Housing Finance',
        valuationMethod: 'PB',
        purePlayPeers: ['PNBHOUSING', 'CANFINHOME', 'AAVAS', 'HOMEFIRST'],
        description: 'Mortgage lending franchise benchmarked to listed HFC pure-plays.',
      },
      {
        id: 'abslamc_stake',
        name: 'Aditya Birla Sun Life AMC (Listed Stake)',
        businessType: 'Listed Mutual Fund AMC',
        valuationMethod: 'LISTED_STAKE',
        listedTicker: 'ABSLAMC',
        purePlayPeers: ['HDFCAMC', 'NAM-INDIA', 'UTIAMC'],
        description: 'Listed stake in ABSLAMC marked to live market cap.',
      },
      {
        id: 'insurance',
        name: 'Life & Health Insurance (ABSLI / ABHI)',
        businessType: 'Life & Standalone Health Insurance',
        valuationMethod: 'PE',
        purePlayPeers: ['HDFCLIFE', 'SBILIFE', 'STARHEALTH'],
        description: 'Combined life and health insurance subsidiaries.',
      },
    ],
  },

  CHOLAHLDNG: {
    ticker: 'CHOLAHLDNG',
    archetype: 'HOLDCO',
    shortTag: 'HoldCo',
    headline: 'Chola Investment & Finance Listed Stake + Chola MS General Insurance',
    applesToOrangesNote:
      'Cholamandalam Financial Holdings is a Murugappa Group financial HoldCo dominated by its controlling stake in Cholamandalam Investment & Finance (CHOLAFIN) plus Chola MS General Insurance.',
    defaultHoldcoDiscountPct: 25,
    segments: [
      {
        id: 'cholafin_stake',
        name: 'Chola Investment & Finance (Listed Stake)',
        businessType: 'Listed Vehicle & LAP NBFC',
        valuationMethod: 'LISTED_STAKE',
        listedTicker: 'CHOLAFIN',
        purePlayPeers: ['BAJFINANCE', 'SHRIRAMFIN', 'M&MFIN'],
        description: 'Controlling stake in CHOLAFIN marked to live NSE market cap.',
      },
      {
        id: 'chola_ms',
        name: 'Chola MS General Insurance',
        businessType: 'General Insurance JV',
        valuationMethod: 'PE',
        purePlayPeers: ['ICICIGI', 'STARHEALTH'],
        description: 'Unlisted general insurance subsidiary valued on P/E.',
      },
    ],
  },

  JIOFIN: {
    ticker: 'JIOFIN',
    archetype: 'HOLDCO',
    shortTag: 'HoldCo',
    headline: 'Strategic Reliance Industries Stake + Core NBFC, Payments & JioBlackRock AMC',
    applesToOrangesNote:
      'Jio Financial Services holds a massive treasury stake in Reliance Industries (listed) alongside its nascent NBFC, Payments Bank, Insurance Broking, and JioBlackRock AMC franchises — standard P/E is completely distorted.',
    defaultHoldcoDiscountPct: 20,
    segments: [
      {
        id: 'ril_stake',
        name: 'Reliance Industries (Listed Treasury Stake)',
        businessType: 'Strategic Listed Equity Holding',
        valuationMethod: 'LISTED_STAKE',
        listedTicker: 'RELIANCE',
        purePlayPeers: ['RELIANCE'],
        description: 'Treasury stake in Reliance Industries marked to live NSE market cap.',
      },
      {
        id: 'core_lending_amc',
        name: 'Core Lending, Payments & JioBlackRock AMC',
        businessType: 'NBFC, Asset Management & Wealth',
        valuationMethod: 'PB',
        purePlayPeers: ['BAJFINANCE', 'HDFCAMC', '360ONE', 'NUVAMA'],
        description: 'Operating financial services platform valued on net worth / P/B.',
      },
    ],
  },

  NYKAA: {
    ticker: 'NYKAA',
    archetype: 'MULTI_SEGMENT',
    shortTag: 'SOTP',
    headline: 'Profitable Beauty & Personal Care (BPC) + Nykaa Fashion + B2B Superstore',
    applesToOrangesNote:
      'Nykaa’s consolidated EBITDA masks a highly profitable Beauty & Personal Care (BPC) core that subsidizes still-scaling Fashion and eB2B Superstore investments.',
    defaultHoldcoDiscountPct: 0,
    segments: [
      {
        id: 'bpc',
        name: 'Beauty & Personal Care (BPC)',
        businessType: 'High-Margin Omnichannel Beauty',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['TRENT', 'TITAN', 'HINDUNILVR'],
        description: 'Core e-commerce, physical retail & owned beauty brands.',
      },
      {
        id: 'fashion',
        name: 'Nykaa Fashion & eB2B Superstore',
        businessType: 'Apparel Marketplace & B2B Distribution',
        valuationMethod: 'EV_SALES',
        purePlayPeers: ['TRENT', 'VMM', 'ETERNAL'],
        description: 'Curated fashion marketplace & B2B distribution valued on EV/Sales.',
      },
    ],
  },

  SRF: {
    ticker: 'SRF',
    archetype: 'MULTI_SEGMENT',
    shortTag: 'SOTP',
    headline: 'Specialty Fluorochemicals + Packaging Films + Technical Textiles',
    applesToOrangesNote:
      'SRF’s Specialty & Fluorochemicals division commands high specialty-chem multiples, whereas Packaging Films and Technical Textiles are cyclical lower-multiple businesses.',
    defaultHoldcoDiscountPct: 0,
    segments: [
      {
        id: 'chemicals',
        name: 'Chemicals (Specialty & Fluorochemicals)',
        businessType: 'High-Value Fluoropolymers & Agro Intermediates',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['PIIND', 'NAVINFLUOR', 'FLUOROCHEM'],
        description: 'Core specialty chemicals & refrigerants benchmarked to Indian fluorochem peers.',
      },
      {
        id: 'packaging',
        name: 'Packaging Films (BOPET / BOPP)',
        businessType: 'Cyclical Packaging Substrates',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['DEEPAKNTR', 'AARTIIND', 'ATUL'],
        description: 'Global flexible packaging films division.',
      },
      {
        id: 'textiles',
        name: 'Technical Textiles',
        businessType: 'Tyre Cord & Belting Fabrics',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['ATUL', 'TATACHEM'],
        description: 'Mature cash-generating nylon tyre cord business.',
      },
    ],
  },

  HINDALCO: {
    ticker: 'HINDALCO',
    archetype: 'MULTI_SEGMENT',
    shortTag: 'SOTP',
    headline: 'Novelis (Global Beverage Cans & Auto FRP) + India Upstream Aluminium + Copper',
    applesToOrangesNote:
      'Hindalco is not a pure commodity smelter: Novelis is a global downstream recycling & rolled-products conversion business with far more stable EBITDA/tonne than upstream Indian aluminium.',
    defaultHoldcoDiscountPct: 0,
    segments: [
      {
        id: 'novelis',
        name: 'Novelis (Global Rolled Products)',
        businessType: 'Downstream Aluminium Conversion & Recycling',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['NATIONALUM', 'JSWSTEEL', 'TATASTEEL'],
        description: 'Global beverage can, automotive & specialty aluminium rolling operations.',
      },
      {
        id: 'india_alu',
        name: 'India Aluminium (Upstream & Downstream)',
        businessType: 'Integrated Smelting & Alumina',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['NATIONALUM', 'VEDL'],
        description: 'Low-cost integrated Indian alumina & primary aluminium.',
      },
      {
        id: 'copper',
        name: 'India Copper Smelting & Rods',
        businessType: 'Custom Smelting & Continuous Cast Rods',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['HINDZINC', 'NMDC'],
        description: 'Dahej copper smelter & value-added copper rods.',
      },
    ],
  },

  SIEMENS: {
    ticker: 'SIEMENS',
    archetype: 'MULTI_SEGMENT',
    shortTag: 'SOTP',
    headline: 'Smart Infrastructure + Digital Industries + Mobility (Rail) + Energy',
    applesToOrangesNote:
      'Siemens India spans factory automation software (Digital Industries), grid/building electrification (Smart Infra), and long-cycle rail locomotives (Mobility), each with distinct margin profiles.',
    defaultHoldcoDiscountPct: 0,
    segments: [
      {
        id: 'smart_infra',
        name: 'Smart Infrastructure',
        businessType: 'Electrification & Grid Automation',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['ABB', 'CGPOWER', 'POLYCAB'],
        description: 'Low/medium voltage switchgear, grid automation & building tech.',
      },
      {
        id: 'digital_ind',
        name: 'Digital Industries',
        businessType: 'Factory Automation & Motion Control',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['ABB', 'CUMMINSIND'],
        description: 'High-margin industrial automation & process controls.',
      },
      {
        id: 'mobility_energy',
        name: 'Mobility (Rail) & Energy',
        businessType: 'Locomotives, Signalling & Power',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['BHEL', 'THERMAX', 'BEL'],
        description: 'Rail locomotives, metro electrification & industrial turbines.',
      },
    ],
  },

  TATACONSUM: {
    ticker: 'TATACONSUM',
    archetype: 'MULTI_SEGMENT',
    shortTag: 'SOTP',
    headline: 'India Beverages + India Foods (Salt/Sampann/Capital Foods) + Intl Tea/Coffee + Starbucks',
    applesToOrangesNote:
      'Tata Consumer combines high-growth Indian packaged foods & RTD beverages with slower-growing mature UK/US international tea/coffee markets and the Tata Starbucks JV.',
    defaultHoldcoDiscountPct: 0,
    segments: [
      {
        id: 'india_foods_bev',
        name: 'India Branded Beverages & Foods',
        businessType: 'Domestic FMCG Staples & Growth Brands',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['NESTLEIND', 'BRITANNIA', 'HINDUNILVR', 'DABUR'],
        description: 'Tata Tea, Tata Salt, Sampann, Soulfull, Capital Foods & Organic India.',
      },
      {
        id: 'intl_bev',
        name: 'International Beverages (Tetley / Eight O’Clock)',
        businessType: 'Mature Developed-Market Tea & Coffee',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['MARICO', 'COLPAL'],
        description: 'UK, US & Canada branded beverage operations.',
      },
      {
        id: 'starbucks',
        name: 'Tata Starbucks (50% JV) & Non-Branded',
        businessType: 'QSR Cafe JV & Plantations',
        valuationMethod: 'EV_SALES',
        purePlayPeers: ['TRENT', 'INDHOTEL'],
        description: '50% economic share in Tata Starbucks cafe chain plus plantations.',
      },
    ],
  },

  TATAINVEST: {
    ticker: 'TATAINVEST',
    archetype: 'HOLDCO',
    shortTag: 'HoldCo',
    headline: 'Tata Group Listed Equities HoldCo (Titan, Trent, Tata Consumer, Tata Steel, TCS)',
    applesToOrangesNote:
      'Tata Investment Corporation is a pure investment HoldCo — its dividend-only P&L makes P/E multiples irrelevant; valuation must be anchored to NAV of its listed Tata Group equity portfolio.',
    defaultHoldcoDiscountPct: 25,
    segments: [
      {
        id: 'titan_stake',
        name: 'Titan Company (Listed Stake)',
        businessType: 'Listed Jewellery & Lifestyle',
        valuationMethod: 'LISTED_STAKE',
        listedTicker: 'TITAN',
        purePlayPeers: ['KALYANKJIL', 'TRENT'],
        description: 'Listed equity holding in Titan.',
      },
      {
        id: 'trent_stake',
        name: 'Trent (Listed Stake)',
        businessType: 'Listed Fashion Retail',
        valuationMethod: 'LISTED_STAKE',
        listedTicker: 'TRENT',
        purePlayPeers: ['DMART', 'VMM'],
        description: 'Listed equity holding in Trent.',
      },
      {
        id: 'tataconsum_stake',
        name: 'Tata Consumer Products (Listed Stake)',
        businessType: 'Listed FMCG',
        valuationMethod: 'LISTED_STAKE',
        listedTicker: 'TATACONSUM',
        purePlayPeers: ['BRITANNIA', 'NESTLEIND'],
        description: 'Listed equity holding in Tata Consumer.',
      },
      {
        id: 'other_nav',
        name: 'Other Listed & Unlisted Portfolio (Tata Sons / Debt)',
        businessType: 'Diversified Investment Book',
        valuationMethod: 'NAV_BOOK',
        purePlayPeers: ['BAJAJHLDNG', 'JIOFIN'],
        description: 'Remaining listed Tata group holdings, unlisted stakes & debt funds at fair value.',
      },
    ],
  },

  TMPV: {
    ticker: 'TMPV',
    archetype: 'MULTI_SEGMENT',
    shortTag: 'SOTP',
    headline: 'Jaguar Land Rover (Global Luxury) + India Passenger Vehicles (ICE) + India EV',
    applesToOrangesNote:
      'Tata Motors Passenger Vehicles blends global luxury OEM JLR (cyclical European/global multiples) with high-growth domestic Indian Passenger Vehicles and market-leading EVs.',
    defaultHoldcoDiscountPct: 0,
    segments: [
      {
        id: 'jlr',
        name: 'Jaguar Land Rover (JLR)',
        businessType: 'Global Luxury Automotive',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['MARUTI', 'M&M', 'EICHERMOT'],
        description: 'Range Rover, Defender & Jaguar global operations.',
      },
      {
        id: 'india_pv',
        name: 'India Passenger Vehicles (ICE)',
        businessType: 'Domestic SUVs & Hatchbacks',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['MARUTI', 'M&M'],
        description: 'Domestic ICE passenger vehicle franchise.',
      },
      {
        id: 'india_ev',
        name: 'Tata Passenger Electric Mobility (EV)',
        businessType: 'Domestic Electric Vehicles',
        valuationMethod: 'EV_SALES',
        purePlayPeers: ['M&M', 'TVSMOTOR'],
        description: 'India EV portfolio valued on EV/Sales or private-round benchmark.',
      },
    ],
  },

  PIDILITIND: {
    ticker: 'PIDILITIND',
    archetype: 'MULTI_SEGMENT',
    shortTag: 'SOTP',
    headline: 'Consumer & Bazaar (Fevicol / Dr. Fixit) + B2B Industrial Adhesives',
    applesToOrangesNote:
      'Pidilite combines a near-monopoly retail Consumer & Bazaar franchise (FMCG/paints multiples) with a more competitive B2B industrial chemicals/resins division.',
    defaultHoldcoDiscountPct: 0,
    segments: [
      {
        id: 'consumer_bazaar',
        name: 'Consumer & Bazaar (C&B)',
        businessType: 'Branded Adhesives & Waterproofing',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['ASIANPAINT', 'BERGEPAINT', 'HINDUNILVR'],
        description: 'Fevicol, Dr. Fixit, M-Seal & Roff retail franchise.',
      },
      {
        id: 'b2b',
        name: 'Business-to-Business (B2B)',
        businessType: 'Industrial Resins, Pigments & Construction Chem',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['SRF', 'ATUL', 'DEEPAKNTR'],
        description: 'Industrial adhesives, leather/textile chemicals & project waterproofing.',
      },
    ],
  },

  JSWENERGY: {
    ticker: 'JSWENERGY',
    archetype: 'MULTI_SEGMENT',
    shortTag: 'SOTP',
    headline: 'Thermal Generation + JSW Neo Renewables (Wind/Solar/Hydro) + Storage',
    applesToOrangesNote:
      'JSW Energy blends cash-generative legacy thermal plants with high-growth contracted Renewables (JSW Neo) and pumped-hydro/battery storage that command distinct EV/EBITDA multiples.',
    defaultHoldcoDiscountPct: 0,
    segments: [
      {
        id: 'thermal',
        name: 'Thermal Power Generation',
        businessType: 'PPA & Merchant Coal Power',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['NTPC', 'ADANIPOWER', 'TATAPOWER'],
        description: 'Operating thermal power fleet.',
      },
      {
        id: 'renewables',
        name: 'JSW Neo Energy (Renewables & Hydro)',
        businessType: 'Contracted Wind, Solar & Hydro',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['ADANIGREEN', 'TATAPOWER', 'NTPC'],
        description: 'Scaling green generation & energy storage platform.',
      },
    ],
  },

  TITAN: {
    ticker: 'TITAN',
    archetype: 'MULTI_SEGMENT',
    shortTag: 'SOTP',
    headline: 'Jewellery (Tanishq / CaratLane) + Watches & Wearables + EyeCare & Emerging',
    applesToOrangesNote:
      'Titan combines its dominant high-ROCE Tanishq/CaratLane Jewellery engine with Watches & Wearables, EyeCare, and incubating lifestyle brands (Taneira, Fragrances).',
    defaultHoldcoDiscountPct: 0,
    segments: [
      {
        id: 'jewellery',
        name: 'Jewellery (Tanishq, Mia, Zoya, CaratLane)',
        businessType: 'Organized Branded Jewellery',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['KALYANKJIL', 'TRENT'],
        description: 'Core branded jewellery & omni-channel CaratLane.',
      },
      {
        id: 'watches',
        name: 'Watches & Wearables',
        businessType: 'Analog & Smart Wearables',
        valuationMethod: 'EV_EBITDA',
        purePlayPeers: ['TRENT', 'PAGEIND'],
        description: 'Titan, Fastrack, Sonata & Helios retail.',
      },
      {
        id: 'eyecare_emerging',
        name: 'EyeCare & Emerging Brands (Taneira)',
        businessType: 'Optical Retail & Ethnic Wear',
        valuationMethod: 'EV_SALES',
        purePlayPeers: ['TRENT', 'VMM', 'NYKAA'],
        description: 'Titan Eye+ and scaling lifestyle brands.',
      },
    ],
  },
};

export function getConglomerateProfile(ticker: string | null | undefined): ConglomerateProfile | null {
  if (!ticker) return null;
  return CONGLOMERATE_REGISTRY[ticker.trim().toUpperCase()] ?? null;
}

export function isConglomerateTicker(ticker: string | null | undefined): boolean {
  return getConglomerateProfile(ticker) !== null;
}

export function listConglomerateTickers(): string[] {
  return Object.keys(CONGLOMERATE_REGISTRY);
}

/**
 * Builds an initial structural SOTP model with ZERO fabricated numbers.
 * - For flagged conglomerates: pre-populates verified verticals & pure-play peers (financials start null until extracted or entered).
 * - For any other Nifty 500 stock: creates a clean 2-segment editable starter anchored to same-sector peers.
 */
export function buildInitialSotpModel(
  stock: StockRecord,
  allStocks: StockRecord[]
): SotpModelRecord {
  const ticker = stock.ticker.toUpperCase();
  const profile = getConglomerateProfile(ticker);

  if (profile) {
    const segments: SotpSegmentInput[] = profile.segments.map((seg) => ({
      id: seg.id,
      name: seg.name,
      businessType: seg.businessType,
      valuationMethod: seg.valuationMethod,
      listedTicker: seg.listedTicker ?? null,
      purePlayPeers: seg.purePlayPeers,
      stakePct: null,
      revenueCr: null,
      ebitdaCr: null,
      patCr: null,
      bookValueCr: null,
      customMultiple: null,
      holdcoDiscountOverridePct: null,
      notes: seg.description,
    }));

    return {
      ticker,
      companyName: stock.name,
      archetype: profile.archetype,
      fiscalPeriod: null,
      asOfNote:
        'Structural template loaded. Extract latest Ind AS 108 segment filings or enter segment metrics to compute SOTP fair value.',
      holdcoDiscountPct: profile.defaultHoldcoDiscountPct,
      consolidatedNetDebtCr: null,
      minorityInterestCr: null,
      unallocatedCorporateCr: null,
      segments,
      sources: [],
      extractionMode: 'STRUCTURAL_ONLY',
      updatedAtIso: new Date().toISOString(),
      visibility: 'public_desk',
    };
  }

  // Generic editable starter for any other Nifty 500 stock
  const sameSectorPeers = allStocks
    .filter(
      (s) =>
        s.ticker.toUpperCase() !== ticker &&
        (s.sector ?? '') === (stock.sector ?? '') &&
        s.marketCapCr > 0
    )
    .sort((a, b) => b.marketCapCr - a.marketCapCr)
    .slice(0, 4)
    .map((s) => s.ticker);

  const isBfsi =
    Boolean(stock.forensicProfile?.isBfsi) ||
    (stock.sector ?? '').toLowerCase() === 'financial services';

  return {
    ticker,
    companyName: stock.name,
    archetype: 'MULTI_SEGMENT',
    fiscalPeriod: null,
    asOfNote:
      'Custom SOTP builder ready. Extract segment disclosures from filings or enter business verticals manually.',
    holdcoDiscountPct: 20,
    consolidatedNetDebtCr: null,
    minorityInterestCr: null,
    unallocatedCorporateCr: null,
    segments: [
      {
        id: 'core_ops',
        name: `${stock.industry || stock.sector || 'Core'} Operations`,
        businessType: stock.industry || stock.sector || 'Core Operating Business',
        valuationMethod: isBfsi ? 'PB' : 'EV_EBITDA',
        listedTicker: null,
        purePlayPeers: sameSectorPeers,
        stakePct: null,
        revenueCr: null,
        ebitdaCr: null,
        patCr: null,
        bookValueCr: null,
        customMultiple: null,
        holdcoDiscountOverridePct: null,
        notes: 'Primary operating vertical.',
      },
      {
        id: 'secondary_ops',
        name: 'Secondary / Subsidiary Business',
        businessType: 'Adjacent Vertical or Listed Stake',
        valuationMethod: isBfsi ? 'PE' : 'EV_EBITDA',
        listedTicker: null,
        purePlayPeers: sameSectorPeers.slice(0, 3),
        stakePct: null,
        revenueCr: null,
        ebitdaCr: null,
        patCr: null,
        bookValueCr: null,
        customMultiple: null,
        holdcoDiscountOverridePct: null,
        notes: 'Add a second division, subsidiary, or listed equity stake.',
      },
    ],
    sources: [],
    extractionMode: 'STRUCTURAL_ONLY',
    updatedAtIso: new Date().toISOString(),
    visibility: 'public_desk',
  };
}
