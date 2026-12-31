import { BRAND } from '../../shared/brand.ts';
import type { NavSectionId } from '../types/market.ts';
import type { DeskMode, WorkspaceId } from '../utils/workspaceNavigation.ts';

export type TutorialPersona = 'Institutional' | 'Trader / Swing' | 'Investor';

export interface TutorialStep {
  id: string;
  title: string;
  instruction: string;
  targetArea: string;
}

export interface TutorialMetric {
  term: string;
  meaning: string;
}

export interface SectionTutorial {
  id: NavSectionId;
  workspaceId: WorkspaceId;
  workspaceLabel: string;
  title: string;
  tagline: string;
  summary: string;
  bestFor: TutorialPersona[];
  recommendedMode: DeskMode;
  bestRegimeHint: string;
  steps: TutorialStep[];
  keyMetrics: TutorialMetric[];
  proTips: string[];
  commonMistakes: string[];
  copilotPrompt: string;
}

export const SECTION_TUTORIALS: Record<NavSectionId, SectionTutorial> = {
  'data-explorer': {
    id: 'data-explorer',
    workspaceId: 'portfolio',
    workspaceLabel: 'Portfolio & Algo',
    title: 'Data & API Lab',
    tagline: 'Client SQL warehouse explorer, REST API keys, freshness SLA & Alpha Lab',
    summary:
      'Query safe read-only views across VectorEdge’s OHLCV, Futures, Setup Analytics, and GIFT Nifty warehouses with per-plan quotas, watermarked CSV exports, API keys, expectancy matrices, alpha-decay drift monitoring, and 4-layer conviction scores.',
    bestFor: ['Institutional', 'Trader / Swing'],
    recommendedMode: 'ALL',
    bestRegimeHint: 'All regimes — validate setup edge before deploying capital.',
    steps: [
      { id: 'de-1', title: 'Check Freshness SLA Strip', instruction: 'Confirm each dataset badge is GREEN before querying.', targetArea: 'Top SLA Strip' },
      { id: 'de-2', title: 'Run NL or Filtered Queries', instruction: 'Use plain English or pick a whitelisted view to preview and export CSV.', targetArea: 'Data Explorer Tab' },
      { id: 'de-3', title: 'Inspect Expectancy & Alpha Decay', instruction: 'Check which setups are HOT vs DECAYING over the past 30 days.', targetArea: 'Alpha Intelligence Tab' },
    ],
    keyMetrics: [
      { term: '4-Layer Conviction', meaning: 'Weighted blend of Technicals (30%), Derivatives (25%), Historical Edge (25%), and Macro/ADR (20%).' },
      { term: 'Alpha Drift z-score', meaning: 'Statistical shift between recent 30d win rate and full historical baseline.' },
    ],
    proTips: ['Generate a read-only API key on PRO/ELITE to load clean datasets directly into Python pandas.'],
    commonMistakes: ['Ignoring DECAYING drift flags during choppy regimes.'],
    copilotPrompt: 'Which ALTRON or HILEGA setup sleeves show the strongest expectancy and positive drift right now?',
  },
  'premarket-shocks': {
    id: 'premarket-shocks',
    workspaceId: 'gift-intel',
    workspaceLabel: 'GIFT & Global',
    title: 'Pre-Market Shock Radar',
    tagline: 'Coordinated metals, energy, FX & Asia-miner surge detection before NSE/MCX open',
    summary:
      'Monitors 22 global commodities, FX carry pairs, ASX miners, China indices, and US metal ETFs every 2 minutes (plus 0-second TradingView Pro Pine v6 webhooks) to spot Cluster Ignitions and build ranked 09:00 IST MCX & 09:15 IST NSE F&O sympathy playbooks.',
    bestFor: ['Institutional', 'Trader / Swing'],
    recommendedMode: 'ALL',
    bestRegimeHint: 'Highest edge in pre-market (06:00–09:15 IST) and evening MCX/US hours (17:00–23:30 IST).',
    steps: [
      { id: 'pm-1', title: 'Watch Cluster Ignition Banner', instruction: 'Wait for 2+ same-complex or 3+ broad metals surging together for highest conviction.', targetArea: 'Top Ignition Banner' },
      { id: 'pm-2', title: 'Verify Asia Miner Confirmation', instruction: 'Confirm BHP.AX, RIO.AX, MIN.AX, or Shanghai are green alongside metal spikes.', targetArea: 'Asia Miners Badge' },
      { id: 'pm-3', title: 'Execute Sympathy Watchlist', instruction: 'Review Beneficiaries, Headwinds, and 09:00 IST MCX contracts before NSE opens.', targetArea: 'Playbook Strip' },
    ],
    keyMetrics: [
      { term: 'Cluster Ignition', meaning: 'Coordinated 30m spike across 2+ assets in one complex or 3+ across Metals.' },
      { term: 'Asia Confirmation', meaning: 'Whether live ASX miners and Shanghai confirm the physical metals bid.' },
    ],
    proTips: ['Paste the Pine v6 script onto PEPPERSTONE:COPPER, TVC:GOLD, TVC:SILVER, and PEPPERSTONE:ALUMINIUM for 0-second volume-spike detection.'],
    commonMistakes: ['Chasing gap-ups without verifying DXY/USDJPY risk-off shocks or 5m ORB holds.'],
    copilotPrompt: 'Which NSE F&O metal or energy stocks should I watch at 09:15 IST based on current pre-market shocks?',
  },
  'gift-nifty': {
    id: 'gift-nifty',
    workspaceId: 'gift-intel',
    workspaceLabel: 'GIFT & Global',
    title: 'GIFT Nifty, ETFs & ADRs',
    tagline: '21-hour pre-open gap intelligence, US India ETFs & FX-adjusted ADR parity',
    summary:
      'Track GIFT Nifty (via TradingView Pro webhook, manual override, or honest ETF/macro model fallback) alongside 8 US-listed India ETFs, all 15 US-listed Indian ADRs/equities/IT peers, basis-adjusted true gaps, and empirical gap-fill stats.',
    bestFor: ['Institutional', 'Trader / Swing', 'Investor'],
    recommendedMode: 'ALL',
    bestRegimeHint: 'Essential pre-market (06:30–09:30 IST) and overnight US session monitoring.',
    steps: [
      {
        id: 'gift-1',
        title: 'Verify Source Fidelity Badge',
        instruction: 'Check whether the header reads TV LIVE, TV DELAYED, MANUAL, or MODEL EST before acting on gap points.',
        targetArea: 'Top Header Badges',
      },
      {
        id: 'gift-2',
        title: 'Read Basis-Adjusted True Gap',
        instruction: 'Focus on True Fair-Value Gap (which strips Nifty carry basis) rather than Raw Gap.',
        targetArea: 'Primary KPI Strip',
      },
      {
        id: 'gift-3',
        title: 'Scan US India ETFs & ADR Parity',
        instruction: 'Check SMIN − INDA for mid/small-cap FII risk appetite and HDB/IBN/INFY/WIT/RDY FX-adjusted INR gap predictions.',
        targetArea: 'ETFs Grid & ADR Parity Table',
      },
    ],
    keyMetrics: [
      { term: 'True Fair-Value Gap', meaning: 'GIFT Nifty − Prior Nifty Spot − Near-Month Nifty Futures Basis.' },
      { term: 'SMIN − INDA Spread', meaning: 'US Small-Cap India ETF minus Large-Cap India ETF daily return spread.' },
    ],
    proTips: ['Connect TradingView Pro NSEIX:NIFTY1! alerts to a public HTTPS URL (port 443) for real-time updates.'],
    commonMistakes: ['Treating raw GIFT minus Spot as the real opening gap without subtracting carry basis.'],
    copilotPrompt: 'Summarize today’s GIFT Nifty true gap, divergence, ETF breadth, and ADR opening signals.',
  },
  briefing: {
    id: 'briefing',
    workspaceId: 'today',
    workspaceLabel: 'Today',
    title: 'Market Overview',
    tagline: '60-second morning market pulse, regime compass & Nifty 500 breadth',
    summary:
      'Start every session here to read macro indices, FII/DII cash flows, Weinstein Stage 1–4 breadth, Nifty 50 valuation froth, and intraday sector heat before sizing positions.',
    bestFor: ['Institutional', 'Trader / Swing', 'Investor'],
    recommendedMode: 'ALL',
    bestRegimeHint: 'All regimes — tells you whether to press risk (Aggressive) or stay selective/defensive.',
    steps: [
      {
        id: 'briefing-1',
        title: 'Check Global Macro & VIX Strip',
        instruction:
          'Scan NIFTY 50, BANK NIFTY, INDIA VIX, USD/INR, Brent Crude, and Spot Gold at the top. Rising VIX (>18) or spiking Crude (> $90) calls for tighter stops.',
        targetArea: 'Top KPI Cards & Global Ticker Strip',
      },
      {
        id: 'briefing-2',
        title: 'Read FII / DII Net & Breadth',
        instruction:
          'Compare FII vs DII net institutional flows alongside Advancing vs Declining counts and % of Nifty 500 stocks above 50-DMA and 200-DMA.',
        targetArea: 'FII / DII Net & Market Breadth Cards',
      },
      {
        id: 'briefing-3',
        title: 'Assess Stage Structure & Froth Thermometer',
        instruction:
          'Check Market Stage Structure (S2 Advancing % vs S4 Declining %) and the Nifty 50 Valuation Thermometer (25Y median PE 20.9x) to calibrate exposure.',
        targetArea: 'Regime Compass & Valuation Thermometer',
      },
      {
        id: 'briefing-4',
        title: 'Drill into Intraday Sector Heatmap & Movers',
        instruction:
          'Toggle "vs Prev Day Close" or "vs Today\'s Open" in the Daily Intraday Sector Heatmap, then click any mover row to inspect its chart and forensics.',
        targetArea: 'Daily Intraday Sector Heatmap & Top Movers',
      },
    ],
    keyMetrics: [
      {
        term: 'S2 Advancing (ES2 / MS2 / LS2)',
        meaning:
          'Weinstein Stage 2 uptrending stocks above rising 30W/200-DMA: Early (ES2), Mid (MS2), and Late (LS2) maturity.',
      },
      {
        term: 'Inst. Clean S2',
        meaning:
          'Stage 2 stocks with clean accounting forensics (no Beneish manipulation flags) and strong institutional sponsorship.',
      },
      {
        term: 'BEER Ratio',
        meaning:
          'Bond-Equity Earnings Yield Ratio comparing G-Sec yield vs Nifty 50 earnings yield to gauge relative equity attractiveness.',
      },
    ],
    proTips: [
      'When Above 50-DMA drops below 40% while Nifty 50 looks flat, narrow leadership is masking internal weakness.',
      'Click "Stage 2+ Scanner" directly from the Regime Compass to jump into pre-filtered Stage 2 leaders.',
    ],
    commonMistakes: [
      'Ignoring India VIX and breadth divergence when buying index breakouts.',
      'Treating a single day FII outflow as a trend without checking 5-day cumulative flows.',
    ],
    copilotPrompt:
      'Summarize today’s market regime, FII/DII positioning, Stage 2 breadth, and which 2 sectors look strongest right now.',
  },

  'news-ai': {
    id: 'news-ai',
    workspaceId: 'today',
    workspaceLabel: 'Today',
    title: 'News Impact Wire',
    tagline: 'Live Indian financial RSS wire mapped to Nifty 500 tickers & sectors',
    summary:
      'Aggregates live market news from Economic Times, Moneycontrol, and Business Standard, tagging sentiment and linking headlines directly to affected stocks and sectors.',
    bestFor: ['Institutional', 'Trader / Swing', 'Investor'],
    recommendedMode: 'ALL',
    bestRegimeHint: 'Earnings seasons, RBI policy days, Budget, and high-volatility news sessions.',
    steps: [
      {
        id: 'news-1',
        title: 'Filter by Sentiment or Sector',
        instruction:
          'Use the sentiment filter (Positive / Negative / Neutral) or search box to isolate catalysts hitting your watchlist or sector.',
        targetArea: 'Wire Filter Bar',
      },
      {
        id: 'news-2',
        title: 'Inspect Linked Tickers',
        instruction:
          'Click any linked stock badge on a headline card to open its Quick Chart or full Research Notes without losing your place.',
        targetArea: 'Headline Impact Cards',
      },
      {
        id: 'news-3',
        title: 'Cross-Check Against Price Action',
        instruction:
          'Look for stocks reacting positively on heavy volume to positive news—or failing to drop on negative news (bullish absorption).',
        targetArea: 'Impact & Price Badge',
      },
    ],
    keyMetrics: [
      {
        term: 'Impact Sentiment',
        meaning: 'Automated positive, negative, or neutral classification based on earnings, order-win, or downgrade keywords.',
      },
      {
        term: 'Matched Constituent',
        meaning: 'Nifty 500 company name or ticker detected in the headline or summary.',
      },
    ],
    proTips: [
      'Combine order-win or margin-beat headlines with Stage 1B Coiling setups in the Screener for high-conviction swing trades.',
    ],
    commonMistakes: [
      'Chasing gap-up news spikes without checking 50/200-DMA overhead resistance first.',
    ],
    copilotPrompt:
      'Which Nifty 500 stocks have the highest-impact positive news catalysts today and how are they positioned technically?',
  },

  calendars: {
    id: 'calendars',
    workspaceId: 'today',
    workspaceLabel: 'Today',
    title: 'Earnings & Calendars',
    tagline: 'Upcoming quarterly results, dividend ex-dates & corporate events',
    summary:
      'Tracks upcoming earnings announcements, ex-dividend dates, splits/bonuses, and macro events so you never get blindsided by event risk or miss dividend captures.',
    bestFor: ['Institutional', 'Investor', 'Trader / Swing'],
    recommendedMode: 'INVESTOR',
    bestRegimeHint: 'Quarterly earnings windows (Jan, Apr, Jul, Oct) and dividend declaration months.',
    steps: [
      {
        id: 'cal-1',
        title: 'Switch Event Categories',
        instruction:
          'Filter between Earnings Results, Dividends / Ex-Dates, and Corporate Actions to focus on upcoming catalysts.',
        targetArea: 'Calendar Category Tabs',
      },
      {
        id: 'cal-2',
        title: 'Check Dividend Yield & Payout Timing',
        instruction:
          'Review ex-date and record-date columns alongside current yield before initiating dividend-focused positions.',
        targetArea: 'Dividend Intel Table',
      },
      {
        id: 'cal-3',
        title: 'Flag Event Risk on Open Trades',
        instruction:
          'Before entering an options or swing position, verify whether the underlying reports earnings within your holding window.',
        targetArea: 'Upcoming Results Timeline',
      },
    ],
    keyMetrics: [
      {
        term: 'Ex-Dividend Date',
        meaning: 'You must hold the stock before market open on the ex-date to receive the declared dividend.',
      },
      {
        term: 'Earnings Window',
        meaning: 'Date range around quarterly board meetings when implied volatility (IV) typically expands.',
      },
    ],
    proTips: [
      'Stocks making new 52W highs 5–10 days before earnings often signal institutional anticipation.',
    ],
    commonMistakes: [
      'Selling naked short options right across an unhedged quarterly earnings date.',
    ],
    copilotPrompt:
      'Highlight upcoming Nifty 500 earnings and high-yield ex-dividend dates this week.',
  },

  screener: {
    id: 'screener',
    workspaceId: 'discover',
    workspaceLabel: 'Discover',
    title: 'Stock Screener',
    tagline: 'Natural-language AI queries, VGM ranking, custom formulas & All-NSE expansion',
    summary:
      'Screen all ~500 Nifty 500 equities (or expand on-demand to 2,000+ All-NSE stocks) using preset institutional screens, natural-language queries, custom VGM weight sliders, or formula expressions.',
    bestFor: ['Institutional', 'Trader / Swing', 'Investor'],
    recommendedMode: 'ALL',
    bestRegimeHint: 'Works in every regime — tighten ROE/Debt filters in bear markets, loosen Momentum/Breakout filters in Stage 2 bull runs.',
    steps: [
      {
        id: 'scr-1',
        title: 'Start with a Preset or Natural Language Query',
        instruction:
          'Pick a quick preset (e.g., Stage 2+ Leaders, Quality GARP, Deep Value) OR type plain English like "ROE > 18 and PE < 25 above 200 DMA" into the AI query bar.',
        targetArea: 'AI Screener Bar & Preset Chips',
      },
      {
        id: 'scr-2',
        title: 'Tune Sector, Cap & VGM Weight Sliders',
        instruction:
          'Adjust Value, Growth, and Momentum weights dynamically and narrow by Screener.in Sector, Group, Market Cap tier, or Weinstein Stage.',
        targetArea: 'Filter Controls & VGM Weight Panel',
      },
      {
        id: 'scr-3',
        title: 'Switch to Edge Desk, Theta Desk & Auto-Pilot',
        instruction:
          'Inside Stock Screener, jump to ORB Strike, Momentum Flow (15m–1W), Edge Desk (Apex A++), Theta Desk v2 (VRP/IVP/Broker IV), or Auto-Pilot (PAPER/SEMI_AUTO).',
        targetArea: 'Screener Desk Tabs & Toolbar',
      },
    ],
    keyMetrics: [
      {
        term: 'Apex A++ Grade',
        meaning: 'Zero-lookahead quality score combining ORB Strike confluence, Regime alignment, same-slot RVOL, and Entry VRP (real chronological T1-before-SL edge).',
      },
      {
        term: 'VGM Composite Grade (A+ to F)',
        meaning: 'Sector-relative percentile blend of Value (PE, PB, Earnings Yield), Growth (EPS/Rev CAGR), and Momentum (1M/3M/6M RS).',
      },
      {
        term: 'Piotroski F-Score (0–9)',
        meaning: '9-point accounting health score checking profitability, leverage, liquidity, and operating efficiency (7–9 is strong).',
      },
      {
        term: 'Delivery %',
        meaning: 'Share of traded volume taken as actual demat delivery on NSE/BSE (>50% indicates stronger institutional accumulation).',
      },
    ],
    proTips: [
      'Save your favorite custom formula screen and reload it anytime with one click.',
      'Pair VGM Grade A/B with Stage 2 Advancing and Piotroski >= 6 to filter out low-quality momentum traps.',
    ],
    commonMistakes: [
      'Screening purely on low PE without checking ROE, Debt/Equity, or whether the stock is in a Stage 4 downtrend.',
    ],
    copilotPrompt:
      'Run a screen for Stage 2 Nifty 500 stocks with ROE > 18%, Piotroski >= 6, and positive 3M momentum.',
  },

  technicals: {
    id: 'technicals',
    workspaceId: 'discover',
    workspaceLabel: 'Discover',
    title: 'Intraday & Technicals',
    tagline: '9:15 AM Intraday Scorecard, EMA/RSI/ADX scans, crossovers & no-code backtester',
    summary:
      'Built for active swing and intraday traders: ranks live momentum setups using EMA20, Wilder RSI(14), ADX(14), Bollinger Band Squeeze, MA crossovers, seasonality, and a no-code strategy tester.',
    bestFor: ['Trader / Swing', 'Institutional'],
    recommendedMode: 'TRADER',
    bestRegimeHint: 'Trending and breakout sessions when ADX > 20 and Nifty is above 20/50-EMA.',
    steps: [
      {
        id: 'tech-1',
        title: 'Scan the 9:15 AM Intraday Scorecard',
        instruction:
          'Review Opening Range, Volume Ratio vs 20D average, and Intraday Momentum Scores to spot early institutional participation.',
        targetArea: 'Intraday Scorecard Panel',
      },
      {
        id: 'tech-2',
        title: 'Filter Technical Crossovers & BB Squeeze',
        instruction:
          'Switch to Crossovers & Seasonality to spot Golden Crosses (50/200 DMA), RSI breakouts, and tight Bollinger Band squeezes ready to expand.',
        targetArea: 'Crossovers & Seasonality Tabs',
      },
      {
        id: 'tech-3',
        title: 'Backtest Rules Without Writing Code',
        instruction:
          'Use the No-Code Strategy Backtester to test entry/exit rules across historical OHLCV bars before risking live capital.',
        targetArea: 'No-Code Backtester Tab',
      },
    ],
    keyMetrics: [
      {
        term: 'Vol Ratio (20D)',
        meaning: 'Current session volume divided by 20-day average volume; >= 1.5x confirms genuine breakout participation.',
      },
      {
        term: 'BB Squeeze %',
        meaning: 'Bollinger Band width compression percentile; lower values indicate tight volatility contraction before an expansion move.',
      },
      {
        term: 'ADX (14)',
        meaning: 'Trend strength gauge regardless of direction (>25 = strong trend, <15 = choppy range).',
      },
    ],
    proTips: [
      'Focus on BB Squeeze setups that break out in the direction of the higher-timeframe Stage 2 trend.',
    ],
    commonMistakes: [
      'Buying overbought RSI > 80 after a 5-day vertical run without waiting for an EMA20 pullback.',
    ],
    copilotPrompt:
      'Which Nifty 500 stocks currently show Bollinger Band Squeeze + Volume Ratio > 1.5x + Stage 2 uptrend?',
  },

  sectors: {
    id: 'sectors',
    workspaceId: 'discover',
    workspaceLabel: 'Discover',
    title: 'Sector Rotation (RRG)',
    tagline: 'Relative Rotation Graph playback, thematic breadth & stock treemap',
    summary:
      'Visualizes how NSE sectors rotate clockwise around Nifty 50 across Improving, Leading, Weakening, and Lagging quadrants, paired with a market-cap treemap and thematic stage breadth.',
    bestFor: ['Institutional', 'Trader / Swing', 'Investor'],
    recommendedMode: 'ALL',
    bestRegimeHint: 'Sector rotation / choppy index phases where alpha comes from shifting out of Weakening into Improving sectors.',
    steps: [
      {
        id: 'sec-1',
        title: 'Read the 4 RRG Quadrants',
        instruction:
          'Top-right (Leading) sectors outperform with rising momentum; top-left (Improving) are emerging turnarounds; bottom-right (Weakening) are losing steam; bottom-left (Lagging) underperform.',
        targetArea: 'RRG Quadrant Canvas',
      },
      {
        id: 'sec-2',
        title: 'Play Historical or Intraday Rotation Trails',
        instruction:
          'Switch between Daily and Intraday timeframes (5m/15m/1h) and press Play to watch sector tails rotate clockwise over time.',
        targetArea: 'Timeframe & Playback Controls',
      },
      {
        id: 'sec-3',
        title: 'Drill Down via Treemap & Thematic Breadth',
        instruction:
          'Use the Stock Heatmap Treemap and Thematic Stage Breadth panel below to pick the strongest individual stocks inside Leading/Improving sectors.',
        targetArea: 'Stock Heatmap Treemap & Thematic Breadth',
      },
    ],
    keyMetrics: [
      {
        term: 'JdK RS-Ratio (X-Axis)',
        meaning: 'Normalized relative strength trend vs Nifty 50 (>100 means outperforming benchmark).',
      },
      {
        term: 'JdK RS-Momentum (Y-Axis)',
        meaning: 'Rate of change of RS-Ratio (>100 means relative strength is accelerating).',
      },
    ],
    proTips: [
      'Highest-reward swing entries often come when a sector crosses from Lagging into Improving (heading north-east toward Leading).',
    ],
    commonMistakes: [
      'Averaging down into sectors deep in the Lagging quadrant pointing south-west.',
    ],
    copilotPrompt:
      'Which sectors are currently rotating from Improving into Leading on the RRG and which top 3 stocks lead each?',
  },

  charts: {
    id: 'charts',
    workspaceId: 'charts',
    workspaceLabel: 'Charts & Research',
    title: 'Supercharts',
    tagline: 'Full-screen multi-timeframe charting with live ticks, indicators & ORB Strike HUD',
    summary:
      'Professional TradingView-grade charting terminal supporting multi-timeframe NSE candles, live Fyers/Upstox WebSocket ticks (with Zero-429 SQLite bar recording), custom indicators, drawing tools, F&O 1+2 Spot + ATM CE/PE layout, and a docked watchlist.',
    bestFor: ['Trader / Swing', 'Institutional'],
    recommendedMode: 'TRADER',
    bestRegimeHint: 'All market hours for price-action execution, support/resistance mapping, and entry timing.',
    steps: [
      {
        id: 'chr-1',
        title: 'Pick Symbol & Timeframe',
        instruction:
          'Search any NSE ticker at the top of the chart or click a symbol from the right-hand Watchlist, then pick your timeframe (1m, 5m, 15m, 1H, 1D, 1W).',
        targetArea: 'Chart Top Toolbar & Watchlist',
      },
      {
        id: 'chr-2',
        title: 'Add Indicators & Strategy Overlays',
        instruction:
          'Open Indicators to layer EMA/SMA, RSI, MACD, VWAP, or toggle the ORB Strike HUD and strategy buy/sell signals directly on the canvas.',
        targetArea: 'Indicators & ORB Strike HUD Controls',
      },
      {
        id: 'chr-3',
        title: 'Annotate Levels & Switch Theme/Layout',
        instruction:
          'Use the left Drawing Toolbar for trendlines, horizontal S/R, and Fib retracements, or open the Chart Screener drawer to cycle setups rapidly.',
        targetArea: 'Left Drawing Rail & Chart Screener',
      },
    ],
    keyMetrics: [
      {
        term: 'Live Feed Badge (Fyers WS / Yahoo)',
        meaning: 'Indicates whether real-time sub-second broker ticks or delayed exchange bars are currently streaming.',
      },
      {
        term: 'ORB Strike HUD Overlay',
        meaning: 'On-chart institutional summary displaying Stage, 50/200-DMA distance, RS rank, and key pivot levels.',
      },
    ],
    proTips: [
      'Always mark weekly/daily key levels first before zooming down to 5m/15m execution timeframes.',
    ],
    commonMistakes: [
      'Cluttering the chart with 8+ overlapping oscillators that contradict raw price structure and volume.',
    ],
    copilotPrompt:
      'Analyze the technical structure, key support/resistance, and Stage status of the stock currently on my chart.',
  },

  compare: {
    id: 'compare',
    workspaceId: 'charts',
    workspaceLabel: 'Charts & Research',
    title: 'Peer Compare',
    tagline: 'Side-by-side fundamental, valuation, margin & return benchmarking',
    summary:
      'Compare multiple companies within the same sector head-to-head across valuation multiples, ROE/ROCE, margins, leverage, Piotroski F-score, and price momentum.',
    bestFor: ['Investor', 'Institutional'],
    recommendedMode: 'INVESTOR',
    bestRegimeHint: 'Portfolio construction and stock-selection phases when deciding between 2–4 sector rivals.',
    steps: [
      {
        id: 'cmp-1',
        title: 'Add 2 to 5 Sector Peers',
        instruction:
          'Select a primary stock or sector to auto-populate top peers, or add custom tickers to compare side by side.',
        targetArea: 'Peer Selector Bar',
      },
      {
        id: 'cmp-2',
        title: 'Contrast Capital Efficiency vs Valuation',
        instruction:
          'Compare ROE, ROCE, and OPM% against P/E, EV/EBITDA, and P/B to spot who commands quality at a reasonable price (GARP).',
        targetArea: 'Comparison Matrix Table',
      },
      {
        id: 'cmp-3',
        title: 'Check Relative Price Performance',
        instruction:
          'Compare 1M/3M/6M/1Y returns and Stage status to confirm the fundamental winner is also attracting market leadership.',
        targetArea: 'Momentum & Stage Comparison Rows',
      },
    ],
    keyMetrics: [
      {
        term: 'ROCE % vs ROE %',
        meaning: 'Return on Capital Employed measures pre-tax efficiency across total debt + equity, making leveraged peers comparable.',
      },
      {
        term: 'EV / EBITDA',
        meaning: 'Enterprise Value multiple factoring in net debt; superior to P/E for capital-intensive or cyclical sectors.',
      },
    ],
    proTips: [
      'The market leader with higher ROCE and slightly higher P/E often outperforms the "cheap" laggard with eroding margins.',
    ],
    commonMistakes: [
      'Comparing Banks/NBFCs on EV/EBITDA instead of P/B and ROE (BFSI companies should be judged on P/B vs ROE/GNPA).',
    ],
    copilotPrompt:
      'Compare the top 3 peers in this sector on ROCE, valuation, balance-sheet safety, and price momentum.',
  },

  studio: {
    id: 'studio',
    workspaceId: 'charts',
    workspaceLabel: 'Charts & Research',
    title: 'Research Notes',
    tagline: 'Institutional equity dossier: 4Y forensics, DCF, SOTP, 4Q shareholding & PDF report',
    summary:
      'Your deep-dive equity research workbench for any Nifty 500 stock: combines live audited 4-year statements, Piotroski & Beneish forensics, BFSI valuation, DCF & SOTP models, 4Q shareholding, and printable research reports.',
    bestFor: ['Institutional', 'Investor'],
    recommendedMode: 'INVESTOR',
    bestRegimeHint: 'Deep fundamental due diligence before committing core portfolio capital.',
    steps: [
      {
        id: 'stu-1',
        title: 'Select a Stock & Review Accounting Forensics',
        instruction:
          'Pick any ticker to load its Piotroski F-Score breakdown (F1–F9), Beneish M-Score earnings-manipulation check, and cash conversion (CFO/EBITDA).',
        targetArea: 'Ticker Selector & Forensics Card',
      },
      {
        id: 'stu-2',
        title: 'Inspect 4Q Shareholding & Valuation Bands',
        instruction:
          'Check Promoter, Pledge %, FII, and DII quarterly shifts alongside historical PE/PB valuation bands and Z-score regime.',
        targetArea: 'Shareholding 4Q & Valuation Bands',
      },
      {
        id: 'stu-3',
        title: 'Run DCF / SOTP Models & Export PDF',
        instruction:
          'Adjust growth, WACC, and terminal assumptions in the DCF or Conglomerate SOTP workbench, add thesis notes, and export an institutional PDF report.',
        targetArea: 'DCF / SOTP Workbenches & Report Exporter',
      },
    ],
    keyMetrics: [
      {
        term: 'Beneish M-Score',
        meaning: 'Probabilistic earnings-quality model; scores > -1.78 flag potential aggressive revenue/accrual accounting.',
      },
      {
        term: 'CFO / EBITDA %',
        meaning: 'Cash conversion ratio showing how much operating profit turns into actual cash (<65% warrants working-capital scrutiny).',
      },
      {
        term: 'SOTP (Sum-of-the-Parts)',
        meaning: 'Values conglomerates by applying separate multiples to each subsidiary or business vertical.',
      },
    ],
    proTips: [
      'Always check Promoter Pledge % and CFO/EBITDA conversion before trusting headline EPS growth.',
    ],
    commonMistakes: [
      'Over-tuning DCF terminal growth > 6% or WACC too low to justify an already-expensive stock price.',
    ],
    copilotPrompt:
      'Generate a concise institutional bull vs bear thesis for this company using its forensics, valuation bands, and shareholding.',
  },

  'doc-vault': {
    id: 'doc-vault',
    workspaceId: 'charts',
    workspaceLabel: 'Charts & Research',
    title: 'Filings & Vault',
    tagline: 'Annual reports, concall transcripts, investor presentations & AI Filing Q&A',
    summary:
      'Centralizes primary company documents—concall transcripts, annual reports, and investor decks—and lets you run AI-assisted Q&A directly against uploaded or linked filings.',
    bestFor: ['Institutional', 'Investor'],
    recommendedMode: 'INVESTOR',
    bestRegimeHint: 'Post-earnings research and channel-check verification.',
    steps: [
      {
        id: 'doc-1',
        title: 'Browse or Filter Company Filings',
        instruction:
          'Search by ticker or document type (Transcript, Presentation, Annual Report) to locate primary source disclosures.',
        targetArea: 'Filings List & Filters',
      },
      {
        id: 'doc-2',
        title: 'Add a Custom Filing or Link',
        instruction:
          'Click "Add Filing" to attach a BSE/NSE PDF link or paste management commentary notes into your research vault.',
        targetArea: 'Add Filing Button & Modal',
      },
      {
        id: 'doc-3',
        title: 'Query the Filing with AI Q&A',
        instruction:
          'Use the Filing Q&A panel to extract capex guidance, margin outlook, order-book commentary, and management tone shifts.',
        targetArea: 'Filing Q&A Panel',
      },
    ],
    keyMetrics: [
      {
        term: 'Guidance Delivery Tracking',
        meaning: 'Compares prior management revenue/margin commitments against actual realized numbers.',
      },
    ],
    proTips: [
      'Compare Q-o-Q management answers in the Q&A section of concall transcripts—tone shifts appear there before headline numbers.',
    ],
    commonMistakes: [
      'Relying only on media headlines instead of reading the primary concall transcript or investor presentation.',
    ],
    copilotPrompt:
      'Summarize the key capex, demand, and margin takeaways from recent filings in my vault.',
  },

  'options-opstra': {
    id: 'options-opstra',
    workspaceId: 'fno',
    workspaceLabel: 'F&O & Strategies',
    title: 'F&O & Strategy Studio',
    tagline: 'Live Option Chain OI scanner, payoff & stress simulator & forward trades ledger',
    summary:
      'Opstra-style Indian derivatives desk for Nifty, Bank Nifty, and F&O stocks: scan OI buildup & Max Pain, construct multi-leg option strategies with Greeks & payoff stress curves, and log forward paper/live trades.',
    bestFor: ['Trader / Swing', 'Institutional'],
    recommendedMode: 'TRADER',
    bestRegimeHint: 'Expiry weeks, range-bound theta markets (Iron Condor/Strangle), or event hedging.',
    steps: [
      {
        id: 'fno-1',
        title: 'Scan Option Chain, PCR & Max Pain',
        instruction:
          'Pick NIFTY, BANKNIFTY, or an F&O stock in the OI Scanner to inspect Call/Put OI walls, Change in OI, Put-Call Ratio (PCR), and IV Percentile.',
        targetArea: 'F&O OI Scanner Panel',
      },
      {
        id: 'fno-2',
        title: 'Build Multi-Leg Payoff & Stress Curves',
        instruction:
          'Add Buy/Sell CE or PE legs (or load a template like Bull Call Spread, Iron Condor, Straddle) and inspect T+0 vs Expiry payoff, Max Profit/Loss, and Breakevens.',
        targetArea: 'Payoff & Stress Chart',
      },
      {
        id: 'fno-3',
        title: 'Configure Rule Builder & Forward Ledger',
        instruction:
          'Define systematic entry/exit rules in the Rule Builder and track live MTM performance in the Forward Trades Ledger.',
        targetArea: 'Rule Builder & Forward Trades Ledger',
      },
    ],
    keyMetrics: [
      {
        term: 'PCR (Put-Call Ratio)',
        meaning: 'Total Put OI divided by Call OI (>1.2 leans bullish support; <0.7 signals heavy call writing resistance).',
      },
      {
        term: 'Max Pain',
        meaning: 'Strike price where option buyers experience maximum aggregate loss at expiry—often acts as an expiry magnet.',
      },
      {
        term: 'VRP (IV − HV20) & Broker IV',
        meaning: 'Variance Risk Premium compares option Implied Volatility against prior 20-day realized volatility. Theta Desk pairs zero-API Black-Scholes IV history with live Upstox broker_iv_snapshots (Brk % badge).',
      },
      {
        term: 'DTE Gamma-Trap (>7 DTE)',
        meaning: 'Short spreads prefer >7 DTE to avoid expiry-week gamma spikes; Theta Desk automatically flags ≤7 DTE as gamma risk.',
      },
      {
        term: 'IV Skew & Theta',
        meaning: 'Implied Volatility pricing across strikes plus daily time decay earned (positive Theta) or paid (negative Theta).',
      },
    ],
    proTips: [
      'Sell option spreads when IV Rank/Percentile is elevated (>60) and switch to debit spreads/long options when IV is cheap (<25).',
    ],
    commonMistakes: [
      'Selling uncovered options without defined-risk wings ahead of major macro or RBI events.',
    ],
    copilotPrompt:
      'Analyze current NIFTY OI walls, PCR, and suggest a defined-risk option strategy suited to today’s VIX.',
  },

  flows: {
    id: 'flows',
    workspaceId: 'flows',
    workspaceLabel: 'Smart Money',
    title: 'FII / DII & Deals',
    tagline: 'Daily FII/DII cash provisional flows, F&O positioning & NSE/BSE bulk/block deals',
    summary:
      'Follow institutional footprints in Indian equities: track daily FII vs DII net cash flows, FII index/stock futures & options bias, and high-value NSE/BSE bulk and block deals.',
    bestFor: ['Institutional', 'Trader / Swing', 'Investor'],
    recommendedMode: 'ALL',
    bestRegimeHint: 'Crucial at market turning points when FII selling exhaustion meets steady DII SIP absorption.',
    steps: [
      {
        id: 'flw-1',
        title: 'Track Multi-Day FII vs DII Net Cash Trend',
        instruction:
          'Don’t look at one day in isolation—scan the 10–15 session flow bar chart to see whether FIIs are sustained buyers or sellers and whether DIIs are offsetting.',
        targetArea: 'FII / DII Cash Provisional Chart',
      },
      {
        id: 'flw-2',
        title: 'Filter High-Conviction Bulk & Block Deals',
        instruction:
          'Inspect the NSE/BSE Bulk & Block Deals table for % Equity traded, Deal Size (₹ Cr), and known institutional/mutual fund buyers.',
        targetArea: 'Bulk & Block Deals Ledger',
      },
      {
        id: 'flw-3',
        title: 'Cross-Check Deal Tickers in Screener/Charts',
        instruction:
          'Click any ticker with an institutional block buy to verify it sits near a Stage 1B/2 base rather than an exhausted blow-off top.',
        targetArea: 'Deal Ticker Links',
      },
    ],
    keyMetrics: [
      {
        term: 'FII Net vs DII Net (₹ Cr)',
        meaning: 'Net institutional cash buy minus sell in Indian equities; aligned FII+DII buying fuels the strongest rallies.',
      },
      {
        term: '% Equity Traded',
        meaning: 'Deal size relative to company market cap—deals >0.5% of equity often signal meaningful ownership transfer.',
      },
    ],
    proTips: [
      'Look for "clean-up" block deals where a PE fund exits and domestic mutual funds absorb the supply, often followed by a strong re-rating.',
    ],
    commonMistakes: [
      'Assuming every bulk deal is bullish—check whether the buyer is an actual long-only fund vs an intraday prop/arbitrage desk.',
    ],
    copilotPrompt:
      'Summarize the latest FII/DII flow trend and highlight the most significant institutional bulk deals.',
  },

  'mutual-funds': {
    id: 'mutual-funds',
    workspaceId: 'flows',
    workspaceLabel: 'Smart Money',
    title: 'Mutual Funds',
    tagline: 'AMFI/RupeeVest scheme rankings, star ratings, fund overlap & stock ownership',
    summary:
      'Evaluate Indian equity mutual funds using live AMFI NAVs and RupeeVest screener data, compare portfolio overlap between two funds, see which funds hold a stock, and track your MF portfolio.',
    bestFor: ['Investor', 'Institutional'],
    recommendedMode: 'INVESTOR',
    bestRegimeHint: 'SIP allocation reviews, rebalancing, and discovering which smart-money funds own your stock picks.',
    steps: [
      {
        id: 'mf-1',
        title: 'Screen Top-Rated Schemes by Category',
        instruction:
          'Filter by Flexi Cap, Mid Cap, Small Cap, ELSS, or Sectoral, and sort by 1Y/3Y/5Y CAGR, Sharpe Ratio, Alpha, or Expense Ratio.',
        targetArea: 'Mutual Fund Screener Table',
      },
      {
        id: 'mf-2',
        title: 'Check Fund Overlap Before Adding Another Fund',
        instruction:
          'Open the Fund Overlap Compare tab and pick 2+ schemes to see shared holdings % so you avoid paying fees for duplicate portfolios.',
        targetArea: 'Fund Overlap Compare Tab',
      },
      {
        id: 'mf-3',
        title: 'Inspect Stocks Held by MFs & Portfolio Tracker',
        instruction:
          'Use "Stocks Held by MFs" to spot rising institutional ownership, or log your SIPs in the MF Portfolio Tracker.',
        targetArea: 'Stocks Held by MFs & Tracker Tabs',
      },
    ],
    keyMetrics: [
      {
        term: 'Alpha & Sharpe Ratio',
        meaning: 'Alpha measures excess return over benchmark; Sharpe measures return earned per unit of volatility.',
      },
      {
        term: 'Portfolio Overlap %',
        meaning: 'Percentage of equity weight shared between two funds (>50% means minimal diversification benefit).',
      },
    ],
    proTips: [
      'Keep core SIP portfolio overlap under 30% by pairing 1 Flexi Cap with 1 distinct Mid/Small Cap or Index fund.',
    ],
    commonMistakes: [
      'Buying 5 different funds in the same category that all own the exact same top 15 Nifty stocks.',
    ],
    copilotPrompt:
      'Compare top Flexi Cap and Mid Cap mutual funds on 3Y risk-adjusted returns and expense ratio.',
  },

  'reg30-disclosures': {
    id: 'reg30-disclosures',
    workspaceId: 'flows',
    workspaceLabel: 'Smart Money',
    title: 'Reg. 30 & Insider',
    tagline: 'SEBI Reg. 30 material filings & KMP / Promoter insider trading ledger',
    summary:
      'Monitors SEBI Regulation 30 corporate disclosures (order wins, plant commissioning, credit upgrades, board changes) alongside the KMP & Promoter Insider Trading Ledger.',
    bestFor: ['Institutional', 'Investor', 'Trader / Swing'],
    recommendedMode: 'INVESTOR',
    bestRegimeHint: 'Continuous catalyst monitoring and governance red-flag screening.',
    steps: [
      {
        id: 'reg-1',
        title: 'Scan Material Reg. 30 Filings',
        instruction:
          'Filter disclosures by materiality category (Order Win, Expansion, M&A, Regulatory Action) to spot fundamental inflection points early.',
        targetArea: 'Reg. 30 Disclosures Feed',
      },
      {
        id: 'reg-2',
        title: 'Inspect KMP & Promoter Insider Ledger',
        instruction:
          'Check open-market promoter/KMP buys vs sells, transaction value (₹ Cr), and post-trade holding %.',
        targetArea: 'KMP Insider Ledger Table',
      },
      {
        id: 'reg-3',
        title: 'Spot Governance Red Flags',
        instruction:
          'Watch for repeated CFO/auditor resignations or steady KMP open-market selling near peak valuations.',
        targetArea: 'Governance & Alert Badges',
      },
    ],
    keyMetrics: [
      {
        term: 'Open-Market Promoter Buy',
        meaning: 'Direct secondary-market purchase by promoters/KMPs using personal capital—historically a strong value signal.',
      },
      {
        term: 'Reg. 30 Material Event',
        meaning: 'Mandatory exchange filing required within 24 hours of price-sensitive corporate developments.',
      },
    ],
    proTips: [
      'Clustered open-market buying by multiple insiders after a 20–30% stock correction often marks a durable floor.',
    ],
    commonMistakes: [
      'Confusing ESOP allotments or inter-se family transfers with genuine open-market insider purchases.',
    ],
    copilotPrompt:
      'Highlight notable promoter open-market buys and high-impact Reg. 30 disclosures.',
  },

  commodities: {
    id: 'commodities',
    workspaceId: 'flows',
    workspaceLabel: 'Smart Money',
    title: 'Macro & Commodities',
    tagline: 'Crude, Bullion, Base Metals, FX, US 10Y & Indian sector margin transmission',
    summary:
      'Connects global macro drivers (Brent/WTI, Gold, Silver, Copper, Natural Gas, USD/INR, US 10Y, DXY) directly to Indian sector EBITDA tailwinds and headwinds.',
    bestFor: ['Institutional', 'Investor', 'Trader / Swing'],
    recommendedMode: 'ALL',
    bestRegimeHint: 'Inflation/rate-cycle shifts, rupee depreciation moves, and commodity supercycles.',
    steps: [
      {
        id: 'com-1',
        title: 'Check Trend Signals Across Commodities & FX',
        instruction:
          'Scan 1D, 1W, and 1M moves plus 52W range and Trend Signal (Bullish Breakout vs Cost Relief) across Energy, Metals, and FX.',
        targetArea: 'Macro & Commodity Cards',
      },
      {
        id: 'com-2',
        title: 'Inspect Sector Margin Sensitivities',
        instruction:
          'Click any commodity to see exact EBITDA bps sensitivity per 5% move—who benefits (Tailwind) and who suffers margin compression (Headwind).',
        targetArea: 'Tailwind / Headwind Stock Chips',
      },
      {
        id: 'com-3',
        title: 'Translate Macro Moves into Sector Ideas',
        instruction:
          'For example, falling Brent Crude relieves margin pressure for Paints, Tyres, and Aviation while strengthening OMC marketing margins.',
        targetArea: 'Transmission Channel Notes',
      },
    ],
    keyMetrics: [
      {
        term: 'EBITDA bps per 5% Move',
        meaning: 'Estimated operating margin sensitivity (in basis points) for a 5% move in the underlying commodity or FX rate.',
      },
      {
        term: 'DXY & US 10Y Yield',
        meaning: 'Rising US Dollar Index and 10Y yields typically pressure EM/FII equity inflows; easing DXY supports FII risk-on flows.',
      },
    ],
    proTips: [
      'Watch Copper and Aluminum trends as leading global industrial demand barometers for Indian Metals & Capital Goods.',
    ],
    commonMistakes: [
      'Buying commodity-sensitive downstream companies before raw-material inflation peaks.',
    ],
    copilotPrompt:
      'Which Indian sectors and Nifty 500 stocks face tailwinds vs headwinds from today’s Brent Crude, Gold, and USD/INR levels?',
  },

  portfolio: {
    id: 'portfolio',
    workspaceId: 'portfolio',
    workspaceLabel: 'Portfolio',
    title: 'Portfolio & Quant Lab',
    tagline: 'Model portfolios, VGM baskets, Stage exit alerts, quant backtester & trade journal',
    summary:
      'Manage your live/model portfolio alongside institutional risk tools: monitor holdings for Weinstein Stage 3/4 deterioration alerts, build VGM factor baskets, run quant/ORB Strike & Momentum Flow backtests, and log disciplined trade reviews.',
    bestFor: ['Investor', 'Institutional', 'Trader / Swing'],
    recommendedMode: 'ALL',
    bestRegimeHint: 'Weekly portfolio health reviews, risk rebalancing, and post-trade journaling.',
    steps: [
      {
        id: 'prt-1',
        title: 'Audit Portfolio Holdings & Stage Alerts',
        instruction:
          'Check Portfolio Stage Alerts immediately to spot any holding slipping below its 50-DMA/200-DMA or entering Stage 3 Topping / Stage 4 Declining.',
        targetArea: 'Portfolio Summary & Stage Alert Panel',
      },
      {
        id: 'prt-2',
        title: 'Build VGM Baskets & Run Quant Backtests',
        instruction:
          'Explore curated VGM Baskets and test systematic factor, ORB Strike, or Momentum Flow strategies (plus Auto-Pilot Graduation stats) in the Quant Backtester.',
        targetArea: 'VGM Baskets & Quant Backtester Tabs',
      },
      {
        id: 'prt-3',
        title: 'Log Every Trade in the Trade Journal',
        instruction:
          'Record entry thesis, stop-loss, R-multiple, and exit notes in the Trade Journal to audit expectancy and eliminate emotional leaks.',
        targetArea: 'Trade Journal Tab',
      },
    ],
    keyMetrics: [
      {
        term: 'R-Multiple',
        meaning: 'Trade profit or loss expressed as a multiple of initial risk (Entry minus Stop-Loss).',
      },
      {
        term: 'Max Drawdown & Sharpe',
        meaning: 'Peak-to-trough portfolio decline during testing and risk-adjusted return efficiency.',
      },
    ],
    proTips: [
      'Never let a Stage 2 momentum winner turn into a Stage 4 long-term bag-hold—respect Stage Alert exits.',
    ],
    commonMistakes: [
      'Sizing speculative midcaps equally to core compounders without using the Position Size Calculator in Tools.',
    ],
    copilotPrompt:
      'Audit my current portfolio for sector concentration, Stage 3/4 risks, and suggest rebalancing actions.',
  },

  'social-studio': {
    id: 'social-studio',
    workspaceId: 'owner-studio',
    workspaceLabel: 'Admin Studio',
    title: 'Social Content Studio',
    tagline: 'Brand-themed carousels, PDF templates, editorial autopilot & voiceover reels',
    summary:
      `Owner-only publishing suite for turning live ${BRAND.name} research into branded social carousels, custom PDF templates, scheduled editorial queues, and AI-voiced video reels.`,
    bestFor: ['Institutional'],
    recommendedMode: 'ALL',
    bestRegimeHint: 'Daily/weekly research publishing and content production workflows.',
    steps: [
      {
        id: 'soc-1',
        title: 'Configure Brand Identity & Presets',
        instruction:
          'Set brand colors, logo mark, handle, and typography in the Brand Identity Bar before generating slides.',
        targetArea: 'Brand Identity Bar',
      },
      {
        id: 'soc-2',
        title: 'Pick a Blueprint & Fine-Tune Slide Slots',
        instruction:
          'Select a market/stock carousel blueprint, customize slide copy in the Slide Slot Fine-Tuner, or load a custom PDF template.',
        targetArea: 'Slide Fine-Tuner & PDF Template Vault',
      },
      {
        id: 'soc-3',
        title: 'Queue in Editorial Autopilot or Render Reel',
        instruction:
          'Schedule posts in the Editorial Autopilot Bar or generate narrated video reels in the Video & Voiceover Studio.',
        targetArea: 'Editorial Autopilot & Video Studio',
      },
    ],
    keyMetrics: [
      {
        term: 'Carousel Blueprint',
        meaning: 'Multi-slide layout bound to live Nifty 500 market, sector, or forensic data.',
      },
    ],
    proTips: [
      'Preview dark and light theme contrast before exporting PDFs or rendering reels.',
    ],
    commonMistakes: [
      'Overcrowding slide slots with long paragraphs instead of punchy 1-line data takeaways.',
    ],
    copilotPrompt:
      'Draft a crisp 5-slide carousel hook and takeaways based on today’s Market Overview.',
  },

  subscriptions: {
    id: 'subscriptions',
    workspaceId: 'owner-studio',
    workspaceLabel: 'Admin Studio',
    title: 'Subscriptions & MRR',
    tagline: 'Manage SaaS tiers, manual grants, promo codes & revenue',
    summary:
      'Owner-only console for tracking FREE/STARTER/PRO/ELITE subscribers, granting access manually, issuing trial/launch promo codes, and monitoring MRR (excl. 18% GST).',
    bestFor: ['Institutional'],
    recommendedMode: 'ALL',
    bestRegimeHint: 'Client onboarding, renewals, and launch promo management.',
    steps: [
      {
        id: 'sub-1',
        title: 'Grant or Upgrade a Subscriber',
        instruction: 'Enter a client email, select tier and duration days, and click Save Grant.',
        targetArea: 'Grant Form',
      },
      {
        id: 'sub-2',
        title: 'Create Launch Promo Codes',
        instruction: 'Issue single-use trial or discount codes (such as TRIAL7 or FOUNDER30).',
        targetArea: 'Promo Codes',
      },
      {
        id: 'sub-3',
        title: 'Monitor Usage, Anti-Sharing & GST Ledger',
        instruction: 'Inspect active dwell time, geo/OS breakdowns, 1-device lock alerts, and export GSTR-1 CSVs.',
        targetArea: 'Analytics & Revenue Tabs',
      },
    ],
    keyMetrics: [
      {
        term: 'Est. MRR (excl. GST)',
        meaning: 'Monthly recurring revenue normalized across monthly and annual paid plans.',
      },
    ],
    proTips: ['Pre-grant a client email before their first login — access activates automatically when they sign in.'],
    commonMistakes: ['Forgetting to quote +18% GST on manual UPI or bank-transfer invoices.'],
    copilotPrompt: 'Summarize active subscription revenue and renewal priorities.',
  },
  'archive-vault': {
    id: 'archive-vault',
    workspaceId: 'owner-studio',
    workspaceLabel: 'Admin Studio',
    title: 'Archive Vault & Sync',
    tagline: 'Published content archive, ingestion sync controls & Telegram distribution',
    summary:
      'Owner-only operations hub for reviewing archived research posts, triggering manual ingestion syncs, and managing distribution logs.',
    bestFor: ['Institutional'],
    recommendedMode: 'ALL',
    bestRegimeHint: 'Post-publishing archival and scheduled ingestion verification.',
    steps: [
      {
        id: 'arc-1',
        title: 'Inspect Published Archive Vault',
        instruction:
          'Browse previously generated posts, PDFs, and distribution timestamps stored in your vault.',
        targetArea: 'Archive Vault Table',
      },
      {
        id: 'arc-2',
        title: 'Verify Ingestion & Sync Health',
        instruction:
          'Check feed sync timestamps and trigger manual refresh or distribution tests when needed.',
        targetArea: 'Sync & Distribution Controls',
      },
      {
        id: 'arc-3',
        title: 'Re-Export or Dispatch Archived Briefs',
        instruction:
          'Reload any archived research item to copy formatted summaries or dispatch updates to configured Telegram channels.',
        targetArea: 'Archive Item Actions',
      },
    ],
    keyMetrics: [
      {
        term: 'Vault Sync Status',
        meaning: 'Confirms local and Firestore/server archive parity.',
      },
    ],
    proTips: [
      'Use Archive Vault to audit recurring weekly market wrap templates.',
    ],
    commonMistakes: [
      'Publishing duplicate dispatches without checking recent archive timestamps.',
    ],
    copilotPrompt:
      'Summarize recent items and sync status in the Archive Vault.',
  },
  tutorials: {
    id: 'tutorials',
    workspaceId: 'today',
    workspaceLabel: 'Today',
    title: 'Video Tutorial Academy',
    tagline: `Interactive 60fps video walkthroughs for every ${BRAND.name} workflow`,
    summary:
      'Watch 10 step-by-step video lessons covering Market Overview, VGM Screening, ORB Strike & BTST/STBT, Supercharts, Upstox/Fyers Live Streaming, Telegram Automation, Edge Desk (Apex A++), Theta Desk v2 + Broker IV, Auto-Pilot Control Room, and the Zero-429 WebSocket Data Warehouse.',
    bestFor: ['Institutional', 'Trader / Swing', 'Investor'],
    recommendedMode: 'ALL',
    bestRegimeHint: 'Start here anytime to master new features or onboard clients.',
    steps: [
      {
        id: 'tut-1',
        title: 'Pick a Track & Play Video Lesson',
        instruction: 'Choose any of the 10 core video courses (including the Quant & Auto-Pilot track) to watch animated walkthroughs with chapter markers.',
        targetArea: 'Course Playlist & Video Player',
      },
      {
        id: 'tut-2',
        title: 'Attach Custom YouTube / Loom / MP4 (Optional)',
        instruction: 'Paste your own recorded video URL on any lesson to swap in a custom screen recording.',
        targetArea: 'Attach Video URL Bar',
      },
      {
        id: 'tut-3',
        title: 'Jump Straight Into Live Workflows',
        instruction: 'Use the lesson action link and chapter takeaways to apply each setup directly inside Edge Desk, Theta Desk, or Auto-Pilot.',
        targetArea: 'Quick Launch Actions',
      },
    ],
    keyMetrics: [
      { term: 'Chapter Sync', meaning: 'Click any chapter pill to jump directly to that workflow step.' },
    ],
    proTips: ['Click "Try This Feature Live" under any video to jump straight to that workspace.'],
    commonMistakes: ['Skipping the Upstox/Fyers WebSocket setup lesson before running 15m live scans.'],
    copilotPrompt: `Suggest the best ${BRAND.name} learning path for an active Indian F&O and swing trader.`,
  },
  'edge-desk': {
    id: 'edge-desk',
    workspaceId: 'fno',
    workspaceLabel: 'F&O & Strategies',
    title: 'Edge Desk (A+++ & Quant Journal)',
    tagline: 'Zero-lookahead options & futures setups, Crown Jewel grading, and ROC analytics',
    summary: 'Inspect Today’s Edge setups, switch between Options Mode and Futures Mode, analyze Quant Journal ROC/drawdowns, and mirror high-conviction signals straight into Auto-Pilot.',
    bestFor: ['Institutional', 'Trader / Swing'],
    recommendedMode: 'TRADER',
    bestRegimeHint: 'Best used during market hours and post-close EOD review.',
    steps: [
      { id: 'ed-1', title: 'Filter A+++ / A++ Setups', instruction: 'Review Today’s Edge across 15m, 1H, and 1D timeframes in Options or Futures mode.', targetArea: 'Edge Desk Mode Switcher' },
      { id: 'ed-2', title: 'Validate in Quant Journal', instruction: 'Inspect win rate, ROC, and capital required to take all signals per day.', targetArea: 'Quant Journal Tab' },
      { id: 'ed-3', title: 'Compare Options vs Futures', instruction: 'Toggle Options Mode vs Futures Mode and test trailing WHOLE_LOT_TRAIL vs No SL rules.', targetArea: 'Mode & Target Bar' },
    ],
    keyMetrics: [{ term: 'VRP & DTE', meaning: 'Tracks option implied volatility richness and days to expiry.' }],
    proTips: ['Use Futures Mode for cleaner delta-1 R-multiples when option IV is elevated.'],
    commonMistakes: ['Trading prior-day signals without checking same-day freshness.'],
    copilotPrompt: 'Summarize today’s top A+++ Edge Desk setups.',
  },
  'theta-desk': {
    id: 'theta-desk',
    workspaceId: 'fno',
    workspaceLabel: 'F&O & Strategies',
    title: 'Theta Desk (Broker IV & VRP)',
    tagline: 'Broker-verified implied volatility, skew, Calm Zone, and defined-risk credit spreads',
    summary: 'Ranks F&O underlyings strictly on real broker-reported ATM IV (Upstox/Dhan/Fyers), rejects illiquid outliers, and tracks honest Broker IVP building toward 10+ days.',
    bestFor: ['Institutional', 'Trader / Swing'],
    recommendedMode: 'TRADER',
    bestRegimeHint: 'Best for high-VRP defined-risk credit spread planning outside 0–7 DTE gamma traps.',
    steps: [
      { id: 'td-1', title: 'Capture Fresh Broker IV', instruction: 'Click Capture All F&O IV when your broker session is live to refresh all ~214+ F&O tickers.', targetArea: 'Broker IV Bar' },
      { id: 'td-2', title: 'Check Defined-Risk Spreads', instruction: 'Expand any row to review the 2-step wing credit spread blueprint and real broker Greeks.', targetArea: 'Spread Blueprint' },
      { id: 'td-3', title: 'Filter Out Cheap IV Traps', instruction: 'Keep Source on Broker IV so Black-Scholes estimates never trigger false sell signals.', targetArea: 'Source Filter' },
    ],
    keyMetrics: [{ term: 'Broker VRP', meaning: 'Real broker ATM IV minus 20-day realized volatility (HV20).' }],
    proTips: ['Keep the Broker IV toggle selected so Black-Scholes estimates never trigger a sell.'],
    commonMistakes: ['Selling naked options during 0–7 DTE expiry week.'],
    copilotPrompt: 'Which F&O stocks currently have the richest verified Broker VRP?',
  },
  autopilot: {
    id: 'autopilot',
    workspaceId: 'portfolio',
    workspaceLabel: 'Portfolio & Algo',
    title: 'Auto-Pilot & Telegram Alerts',
    tagline: 'Unified paper/live rule engine, kill switch, audit log, and Telegram bot controls',
    summary: 'Manage your unified Auto-Pilot execution rules, daily loss circuit breaker, paper ledger, and Telegram alert routing from one dedicated workspace tab.',
    bestFor: ['Institutional', 'Trader / Swing'],
    recommendedMode: 'TRADER',
    bestRegimeHint: 'Check readiness pre-market (08:30–09:05 IST) and review paper fills post-close.',
    steps: [
      { id: 'ap-1', title: 'Verify Rules & Mode', instruction: 'Confirm PAPER vs SEMI_AUTO vs LIVE mode, kill switch status, and max open positions.', targetArea: 'Auto-Pilot Control Room' },
      { id: 'ap-2', title: 'Check Telegram Delivery', instruction: 'Open the Telegram Bot tab to manage owner group alerts, client invites, and broadcasts.', targetArea: 'Telegram Bot Tab' },
      { id: 'ap-3', title: 'Review EOD Audit & Readiness', instruction: 'Check the Pre-Flight Readiness strip and EOD summary digest after 15:35 IST.', targetArea: 'Readiness Strip' },
    ],
    keyMetrics: [{ term: 'Daily Circuit Breaker', meaning: 'Halts new entries automatically if daily realized drawdown hits the cap.' }],
    proTips: ['Keep client Auto-Pilot broadcast opt-in OFF while testing paper rules.'],
    commonMistakes: ['Running stale broker tokens into the 09:15 IST open.'],
    copilotPrompt: 'Is my Auto-Pilot configuration ready for the next trading session?',
  },
  'no-code-lab': {
    id: 'no-code-lab',
    workspaceId: 'discover',
    workspaceLabel: 'Discover',
    title: 'No-Code Strategy Lab (Chartink Style)',
    tagline: 'Build plain-English technical scans, run instant local screeners, and backtest in 1 click',
    summary: 'Assemble sentence-style filters across 5m/15m/1h/1d/1w bars with crossovers, multipliers, nested AND/OR groups, and Type-in-English parsing — powered locally with 0 API calls.',
    bestFor: ['Institutional', 'Trader / Swing', 'Investor'],
    recommendedMode: 'ALL',
    bestRegimeHint: 'Works across all regimes — test any idea historically before trading.',
    steps: [
      { id: 'ncl-1', title: 'Pick a Template or Type in English', instruction: 'Start from one of the 21 ready-made scans (incl. GFS, Bearish & Range presets) or type a sentence like "macd between -20 and 20".', targetArea: 'Rule Builder' },
      { id: 'ncl-2', title: 'Run Scan & Backtest', instruction: 'Click Run Scan for instant matches with per-filter funnel counts, then click Backtest to check Win %, Profit Factor, and Max Drawdown.', targetArea: 'Action Toolbar' },
      { id: 'ncl-3', title: 'Push to Watchlist & Share Link', instruction: 'Toggle Ethical Only if desired, push matched tickers straight to Charts Watchlist, or click Share Link to send your rule URL.', targetArea: 'Results Bar' },
    ],
    keyMetrics: [{ term: 'Crossed Above / Below', meaning: 'Checks strictly that the previous bar was on the opposite side of the level.' }],
    proTips: ['Combine Daily trend filters with 15m triggers in the same scan for multi-timeframe setups.'],
    commonMistakes: ['Ignoring costs and slippage when evaluating tight intraday backtests.'],
    copilotPrompt: 'Suggest a clean high-probability pullback scan for Nifty F&O stocks.',
  },
};

export type VideoSceneKind =
  | 'MORNING_OVERVIEW'
  | 'VGM_SCREENER'
  | 'ALTRON_ORB_BTST'
  | 'SUPERCHARTS'
  | 'BROKERS_FNO'
  | 'NEWS_VALUATION_TG'
  | 'EDGE_DESK_APEX'
  | 'THETA_DESK_VRP'
  | 'AUTOPILOT_CONTROL'
  | 'WS_WAREHOUSE';

export interface TutorialVideoChapter {
  timeSec: number;
  title: string;
  caption: string;
  narration?: string;
  audioUrl?: string;
  emphasisWords?: string[];
  beatIndex?: 0 | 1 | 2;
  scene: VideoSceneKind;
  highlightLabel: string;
}

export interface TutorialVideoCourse {
  id: string;
  title: string;
  subtitle: string;
  track: 'Intraday & F&O' | 'Swing & VGM' | 'Quant & Auto-Pilot' | 'Setup & Brokers';
  difficulty: 'Beginner' | 'Intermediate' | 'Pro';
  durationSec: number;
  durationLabel: string;
  targetSection: NavSectionId;
  isNew?: boolean;
  chapters: TutorialVideoChapter[];
}

export const TUTORIAL_VIDEO_COURSES: TutorialVideoCourse[] = [
  {
    id: 'course_morning_routine',
    title: '1. Morning Routine in 60 Seconds',
    subtitle: 'Read Market Stage 1–4, Intraday Sector Heatmap & F&O OI Buildup Heatmap before 9:15 AM',
    track: 'Intraday & F&O',
    difficulty: 'Beginner',
    durationSec: 28,
    durationLabel: '0:28',
    targetSection: 'briefing',
    chapters: [
      {
        timeSec: 0,
        beatIndex: 0,
        title: 'Macro & Regime Check',
        caption: 'Start on Today → Market Overview: check India VIX, Nifty 50 PE (21.5x), and Stage 1–4 distribution.',
        narration: 'Don’t guess the open. Sixty seconds on Market Overview tells you everything — VIX, Nifty PE, and how many stocks are actually trending.',
        audioUrl: '/tutorials/audio/course_morning_routine_ch0.mp3',
        emphasisWords: ['Sixty', 'VIX', 'trending'],
        scene: 'MORNING_OVERVIEW',
        highlightLabel: 'Stage 2 % & Regime Compass',
      },
      {
        timeSec: 10,
        beatIndex: 1,
        title: 'Daily Intraday Sector Heatmap',
        caption: 'Toggle between vs Prev Day Close and vs Today’s Open to spot leading/lagging NSE sectors instantly.',
        narration: 'Flip the Sector Heatmap to today’s open. Real institutional money shows up fast — follow the leaders, skip the laggards.',
        audioUrl: '/tutorials/audio/course_morning_routine_ch1.mp3',
        emphasisWords: ['open', 'leaders', 'laggards'],
        scene: 'MORNING_OVERVIEW',
        highlightLabel: 'vs Prev Close / vs Today Open',
      },
      {
        timeSec: 18,
        beatIndex: 2,
        title: 'F&O OI Buildup Heatmap',
        caption: 'Scroll to F&O OI Buildup Heatmap in Discover to isolate S2 + Long Buildup & S4 + Short Buildup setups.',
        narration: 'One last scan: the OI Buildup Heatmap. Stage 2 long buildups for calls. Stage 4 short buildups for puts. Clean.',
        audioUrl: '/tutorials/audio/course_morning_routine_ch2.mp3',
        emphasisWords: ['Stage 2', 'calls', 'Stage 4', 'puts'],
        scene: 'MORNING_OVERVIEW',
        highlightLabel: 'Long / Short Buildup Tiles',
      },
    ],
  },
  {
    id: 'course_vgm_screener',
    title: '2. VGM Screening & Swing Playbooks',
    subtitle: 'Find Grade A/B stocks with F&O Only filter, 55D Turtle Breakout & 20-EMA Pullback',
    track: 'Swing & VGM',
    difficulty: 'Beginner',
    durationSec: 31,
    durationLabel: '0:31',
    targetSection: 'screener',
    chapters: [
      {
        timeSec: 0,
        beatIndex: 0,
        title: 'VGM Conviction Ranking',
        caption: 'Open Discover → Stock Screener. Stocks are ranked 0–100 across Value, Growth & Momentum.',
        narration: 'Five hundred stocks, zero guesswork. Stock Screener ranks every name on Value, Growth, and Momentum — Grade A leaders rise straight to the top.',
        audioUrl: '/tutorials/audio/course_vgm_screener_ch0.mp3',
        emphasisWords: ['Five hundred', 'Grade A', 'top'],
        scene: 'VGM_SCREENER',
        highlightLabel: 'VGM Grade A · Score 90+',
      },
      {
        timeSec: 14,
        beatIndex: 1,
        title: 'F&O Only + 55D Turtle & 20-EMA Pullback',
        caption: 'Toggle F&O Only or open Playbooks for 55-Day Turtle Breakouts and 20-EMA Stage-2 Pullbacks.',
        narration: 'Tap F and O Only to keep it liquid. Then fire a Playbook — like 55-Day Turtle Breakouts or crisp 20-EMA pullbacks.',
        audioUrl: '/tutorials/audio/course_vgm_screener_ch1.mp3',
        emphasisWords: ['liquid', 'Turtle', '20-EMA'],
        scene: 'VGM_SCREENER',
        highlightLabel: 'F&O Only + Playbooks',
      },
      {
        timeSec: 23,
        beatIndex: 2,
        title: '1-Click Push to Telegram',
        caption: 'Click Desk Tools → Push Setups to Telegram to send your top 10 setups straight to your channel.',
        narration: 'Like the list? One tap pushes your top ten setups straight to Telegram. Done before your coffee cools.',
        audioUrl: '/tutorials/audio/course_vgm_screener_ch2.mp3',
        emphasisWords: ['One tap', 'top ten', 'Telegram'],
        scene: 'VGM_SCREENER',
        highlightLabel: 'Push Setups to Telegram',
      },
    ],
  },
  {
    id: 'course_altron_combined',
    title: '3. ORB Strike 15m ORB (5–7★) & BTST/STBT',
    subtitle: 'Auto-scan Nifty F&O/500 for 5–7★ ORB breakouts, <13:30 IST cutoff & BTST Watch promotion',
    track: 'Intraday & F&O',
    difficulty: 'Pro',
    durationSec: 30,
    durationLabel: '0:30',
    targetSection: 'screener',
    chapters: [
      {
        timeSec: 0,
        beatIndex: 0,
        title: 'Launch ORB Strike 15m ORB + BTST',
        caption: 'Inside Discover → Stock Screener, open ORB Strike to scan the 09:15–09:30 opening range.',
        narration: 'First breakout wicks are traps. ORB Strike locks the opening 15-minute range — and waits for two real closes outside.',
        audioUrl: '/tutorials/audio/course_altron_combined_ch0.mp3',
        emphasisWords: ['traps', 'opening', 'two'],
        scene: 'ALTRON_ORB_BTST',
        highlightLabel: 'ORB Strike 15m Tab',
      },
      {
        timeSec: 9,
        beatIndex: 1,
        title: 'Filter 5★, 6★, 7★ Intraday ORB Setups',
        caption: 'Filter by 5★+, 6★+, or 7★ Only and inspect MTF trend, RVOL, gap sanity & T1–T3 targets.',
        narration: 'Aim for six or seven stars. Every setup gets checked for multi-timeframe trend, volume surge, and clean targets T1 to T3.',
        audioUrl: '/tutorials/audio/course_altron_combined_ch1.mp3',
        emphasisWords: ['six', 'seven', 'volume'],
        scene: 'ALTRON_ORB_BTST',
        highlightLabel: '5★ / 6★ / 7★ Checklist',
      },
      {
        timeSec: 19,
        beatIndex: 2,
        title: '13:30 Cutoff & BTST Watch Promotion',
        caption: 'After 13:30 IST, intraday entries stop; 6★+ breakouts promote cleanly to BTST Watch overnight.',
        narration: 'After 1:30 PM, intraday trades run out of clock. Six-star plus signals shift into BTST Watch automatically — protecting your win rate.',
        audioUrl: '/tutorials/audio/course_altron_combined_ch2.mp3',
        emphasisWords: ['1:30 PM', 'BTST Watch', 'win rate'],
        scene: 'ALTRON_ORB_BTST',
        highlightLabel: '<13:30 Cutoff → BTST Watch',
      },
    ],
  },
  {
    id: 'course_supercharts',
    title: '4. Supercharts, Zen Mode & Right-Rail Intel',
    subtitle: 'Master clean default charts, F&O 1+2 Spot + ATM CE/PE, Zen (Shift+Z) & hotkeys',
    track: 'Intraday & F&O',
    difficulty: 'Intermediate',
    durationSec: 26,
    durationLabel: '0:26',
    targetSection: 'charts',
    chapters: [
      {
        timeSec: 0,
        beatIndex: 0,
        title: 'Clean Default & Slim Single-Row Toolbar',
        caption: 'Charts open clean (Candles + VOL). Use 5 pinned timeframes, Tools ▾, Scale (Lin/%/Log) & PNG Snapshot.',
        narration: 'No cluttered rainbow charts here. Supercharts open clean — just candles, volume, and five pinned timeframes on one sleek bar.',
        audioUrl: '/tutorials/audio/course_supercharts_ch0.mp3',
        emphasisWords: ['clean', 'candles', 'five'],
        scene: 'SUPERCHARTS',
        highlightLabel: 'Clean Toolbar & IST Timer',
      },
      {
        timeSec: 9,
        beatIndex: 1,
        title: 'F&O 1+2 Spot + ATM CE/PE Layout',
        caption: 'Click Layout → "F&O Spot/Fut + ATM CE/PE (1+2)" to trade Spot alongside ATM Call & Put charts.',
        narration: 'Trading options? Switch to the one-plus-two layout. Spot on the left. Live ATM Call and Put stacked right beside it.',
        audioUrl: '/tutorials/audio/course_supercharts_ch1.mp3',
        emphasisWords: ['one-plus-two', 'Spot', 'Call', 'Put'],
        scene: 'SUPERCHARTS',
        highlightLabel: '1+2 Options Grid',
      },
      {
        timeSec: 17,
        beatIndex: 2,
        title: 'Zen Mode (Shift+Z) & Right-Rail Quick Card',
        caption: 'Press Shift+Z for pure price-action focus, or open the Right Rail for Scan, Deep Intel & Quick Card.',
        narration: 'Hit Shift plus Z for pure Zen Mode. Zero distractions — just price action, or pull out the Right Rail when you want VGM context.',
        audioUrl: '/tutorials/audio/course_supercharts_ch2.mp3',
        emphasisWords: ['Shift plus Z', 'Zen Mode', 'price action'],
        scene: 'SUPERCHARTS',
        highlightLabel: 'Zen Focus + Right Rail',
      },
    ],
  },
  {
    id: 'course_brokers_fno',
    title: '5. Upstox / Fyers OAuth, Live Ticks & Opstra Desk',
    subtitle: '1-click Upstox OAuth, 499-symbol v3 WebSocket ticks, Live Option Chain & Official F&O Ban List',
    track: 'Setup & Brokers',
    difficulty: 'Intermediate',
    durationSec: 24,
    durationLabel: '0:24',
    targetSection: 'options-opstra',
    chapters: [
      {
        timeSec: 0,
        beatIndex: 0,
        title: '1-Click Upstox OAuth / Fyers Connect',
        caption: 'Open Broker Settings, copy the Redirect URI into your Upstox App, and click Login with Upstox OAuth.',
        narration: 'Forget slow refreshes. Connect Upstox or Fyers with one-click OAuth, and all 500 Nifty symbols go live instantly.',
        audioUrl: '/tutorials/audio/course_brokers_fno_ch0.mp3',
        emphasisWords: ['one-click', '500', 'live'],
        scene: 'BROKERS_FNO',
        highlightLabel: 'WS LIVE · 500 Symbols',
      },
      {
        timeSec: 8,
        beatIndex: 1,
        title: 'Tick-by-Tick Screener & Header Telemetry',
        caption: 'Once connected, WS LIVE streams sub-second ticks across Screener CMP cells and Supercharts.',
        narration: 'Watch WS Live turn green. Every price cell, heatmap tile, and chart ticks sub-second — zero polling lag.',
        audioUrl: '/tutorials/audio/course_brokers_fno_ch1.mp3',
        emphasisWords: ['green', 'sub-second', 'zero'],
        scene: 'BROKERS_FNO',
        highlightLabel: 'Sub-Second Tick Flash',
      },
      {
        timeSec: 15,
        beatIndex: 2,
        title: 'Option Chain, Payoff & Official F&O Ban Radar',
        caption: 'In F&O & Strategies, check live OI, Greeks, Strategy Payoff, and the Official NSE F&O Ban List.',
        narration: 'Then jump into F and O Strategies for live Greeks, OI walls, payoff curves, and the official NSE ban radar.',
        audioUrl: '/tutorials/audio/course_brokers_fno_ch2.mp3',
        emphasisWords: ['Greeks', 'OI', 'ban'],
        scene: 'BROKERS_FNO',
        highlightLabel: 'F&O Ban & Option Payoff',
      },
    ],
  },
  {
    id: 'course_news_valuation',
    title: '6. 15-Source News Wire, Valuation & Telegram Bot',
    subtitle: 'Live SEBI/RBI/Media RSS wire, 1-click Gemini AI Deep Score, DCF/SOTP & automated alerts',
    track: 'Swing & VGM',
    difficulty: 'Beginner',
    durationSec: 26,
    durationLabel: '0:26',
    targetSection: 'news-ai',
    chapters: [
      {
        timeSec: 0,
        beatIndex: 0,
        title: '15-Source Live News Impact Wire',
        caption: 'Filter Today → News Impact Wire across Exchanges/Regulators (SEBI/RBI), Indian Media & Global Macro.',
        narration: 'Stop refreshing ten tabs. Fifteen live feeds — SEBI, RBI, NSE, and Indian media — pour into one clean, filterable wire.',
        audioUrl: '/tutorials/audio/course_news_valuation_ch0.mp3',
        emphasisWords: ['Fifteen', 'SEBI', 'RBI'],
        scene: 'NEWS_VALUATION_TG',
        highlightLabel: '15 Live RSS Sources',
      },
      {
        timeSec: 10,
        beatIndex: 1,
        title: '1-Click AI Deep Score & Forensics',
        caption: 'Click AI Deep Score on any headline for Gemini P&L transmission analysis, or inspect DCF/SOTP.',
        narration: 'See a headline that moves markets? Hit AI Deep Score for instant P and L impact — right next to DCF fair value.',
        audioUrl: '/tutorials/audio/course_news_valuation_ch1.mp3',
        emphasisWords: ['AI Deep Score', 'DCF'],
        scene: 'NEWS_VALUATION_TG',
        highlightLabel: 'AI Deep Score + P&L',
      },
      {
        timeSec: 18,
        beatIndex: 2,
        title: 'Automated Telegram Briefs & Client Bot',
        caption: 'Configure your Telegram Bot + GitHub Actions cron for automated Morning, Intraday & EOD digests.',
        narration: 'Turn on the Telegram Bot, and scheduled morning, midday, and closing briefs hit your phone automatically.',
        audioUrl: '/tutorials/audio/course_news_valuation_ch2.mp3',
        emphasisWords: ['Telegram Bot', 'automatically'],
        scene: 'NEWS_VALUATION_TG',
        highlightLabel: 'Telegram Cron Automation',
      },
    ],
  },
  {
    id: 'course_edge_desk_apex',
    title: '7. Edge Desk & Apex A++ Playbook',
    subtitle: 'Real chronological T1-before-SL edge, zero-lookahead Regime/RVOL/Entry VRP & -20% SL lab',
    track: 'Quant & Auto-Pilot',
    difficulty: 'Pro',
    durationSec: 29,
    durationLabel: '0:29',
    targetSection: 'screener',
    isNew: true,
    chapters: [
      {
        timeSec: 0,
        beatIndex: 0,
        title: 'Touch +10% Illusion vs Real T1-Before-SL',
        caption: 'Edge Desk separates naive peak-touch stats from strict chronological SL-before-T1 reality.',
        narration: 'Most win rates lie. Touching plus ten percent means nothing if you got stopped out first. Edge Desk replays every candle strictly in order.',
        audioUrl: '/tutorials/audio/course_edge_desk_apex_ch0.mp3',
        emphasisWords: ['lie', 'stopped out', 'order'],
        scene: 'EDGE_DESK_APEX',
        highlightLabel: 'Chronological Audit',
      },
      {
        timeSec: 10,
        beatIndex: 1,
        title: 'Zero-Lookahead Apex A++ Scoring',
        caption: 'Combines ORB confluence, live slot breadth (Regime), same-slot RVOL ≥1.5× & Entry VRP.',
        narration: 'Apex A-plus-plus cuts the noise — zero lookahead, market regime aligned, RVOL above 1.5, and fair entry VRP.',
        audioUrl: '/tutorials/audio/course_edge_desk_apex_ch1.mp3',
        emphasisWords: ['zero lookahead', 'RVOL', 'VRP'],
        scene: 'EDGE_DESK_APEX',
        highlightLabel: 'Regime · RVOL · Entry VRP',
      },
      {
        timeSec: 19,
        beatIndex: 2,
        title: 'Stop-Loss Lab & -1.2% Realistic Cost Stress',
        caption: 'Test -12% vs -20% SL, exit splits, and 0.5%–1.5% cost drag — Apex A++ holds 78%+ real WR.',
        narration: 'Stress-test with 1.2 percent slippage. A minus 20 percent stop gives winners room — holding over 78 percent real win rate.',
        audioUrl: '/tutorials/audio/course_edge_desk_apex_ch2.mp3',
        emphasisWords: ['1.2 percent', '20 percent', '78 percent'],
        scene: 'EDGE_DESK_APEX',
        highlightLabel: 'SL -20% · -1.2% Stress',
      },
    ],
  },
  {
    id: 'course_theta_desk_vrp',
    title: '8. Theta Desk v2: VRP, IVP & Real Broker IV',
    subtitle: 'Unbiased option-seller scanner: IV − HV20, DTE gamma curve, credit spreads & Upstox Brk IV',
    track: 'Quant & Auto-Pilot',
    difficulty: 'Intermediate',
    durationSec: 25,
    durationLabel: '0:25',
    targetSection: 'screener',
    isNew: true,
    chapters: [
      {
        timeSec: 0,
        beatIndex: 0,
        title: 'Read Current IV, IVP & VRP (IV − HV20)',
        caption: 'Spot expensive options objectively using VRP ≥ +12% and IVP ≥ 70% — zero buyer bias.',
        narration: 'Never sell cheap options. Theta Desk strips out buyer bias and hunts for fat VRP — IV well above realized volatility.',
        audioUrl: '/tutorials/audio/course_theta_desk_vrp_ch0.mp3',
        emphasisWords: ['cheap', 'fat VRP', 'bias'],
        scene: 'THETA_DESK_VRP',
        highlightLabel: 'VRP ≥ +12% · IVP ≥ 70%',
      },
      {
        timeSec: 8,
        beatIndex: 1,
        title: 'Black-Scholes History + Live Broker IV',
        caption: 'BS IV powers 0-API historical percentiles; Upstox snapshots add real Brk % & PCR badges.',
        narration: 'Black-Scholes powers instant zero-API history. Upstox snapshots layer in real broker IV and PCR every single day.',
        audioUrl: '/tutorials/audio/course_theta_desk_vrp_ch1.mp3',
        emphasisWords: ['zero-API', 'real broker IV', 'PCR'],
        scene: 'THETA_DESK_VRP',
        highlightLabel: 'BS IV + Live Brk %',
      },
      {
        timeSec: 17,
        beatIndex: 2,
        title: 'DTE Gamma-Trap & Credit Spread Blueprints',
        caption: 'Avoid ≤7 DTE gamma spikes; expand any row for defined-risk hedge wings & Copy TG Card.',
        narration: 'Stay above 7 DTE to dodge gamma bombs. Open any row to grab a hedged credit spread blueprint in one click.',
        audioUrl: '/tutorials/audio/course_theta_desk_vrp_ch2.mp3',
        emphasisWords: ['7 DTE', 'gamma', 'hedged'],
        scene: 'THETA_DESK_VRP',
        highlightLabel: '>7 DTE · Hedged Spread',
      },
    ],
  },
  {
    id: 'course_autopilot_control',
    title: '9. Auto-Pilot Control Room & Safety Guards',
    subtitle: 'PAPER / SEMI_AUTO presets, Graduation Meter, F&O Ban/Earnings guards & 1-tap Telegram approvals',
    track: 'Quant & Auto-Pilot',
    difficulty: 'Pro',
    durationSec: 30,
    durationLabel: '0:30',
    targetSection: 'screener',
    isNew: true,
    chapters: [
      {
        timeSec: 0,
        beatIndex: 0,
        title: 'Pre-Flight Strip & Strategy Presets',
        caption: 'Verify WS, Option Legs, TG, F&O Ban & Earnings before picking APEX_PP, SNIPER, THETA or DUAL.',
        narration: 'Think like a pilot. Check the Pre-Flight strip first — WebSocket, option legs, Telegram, F and O ban list, and earnings guard all green.',
        audioUrl: '/tutorials/audio/course_autopilot_control_ch0.mp3',
        emphasisWords: ['Pre-Flight', 'ban', 'green'],
        scene: 'AUTOPILOT_CONTROL',
        highlightLabel: 'Pre-Flight Readiness',
      },
      {
        timeSec: 11,
        beatIndex: 1,
        title: 'Fixed-Rupee Risk & Multi-Regime Graduation',
        caption: 'Size every trade off capital × 1% risk; wait for 30 days, PF > 1.5 & ≥2 profitable regimes.',
        narration: 'No reckless bots. Paper and Semi-Auto prove your edge across Bull, Bear, and Neutral markets for 30 full days before you risk real size.',
        audioUrl: '/tutorials/audio/course_autopilot_control_ch1.mp3',
        emphasisWords: ['Paper', '30', 'real size'],
        scene: 'AUTOPILOT_CONTROL',
        highlightLabel: 'Graduation Meter (30d)',
      },
      {
        timeSec: 21,
        beatIndex: 2,
        title: '2s WS Stops, Spread MTM & Telegram Buttons',
        caption: 'Live OPT ticks trigger SL/T1 inside 2 seconds; approve SEMI_AUTO cards in 1 tap on Telegram.',
        narration: 'Live ticks trigger stops within two seconds. Approve or skip trades in one tap on Telegram — plus a daily closing recap.',
        audioUrl: '/tutorials/audio/course_autopilot_control_ch2.mp3',
        emphasisWords: ['two seconds', 'one tap', 'Telegram'],
        scene: 'AUTOPILOT_CONTROL',
        highlightLabel: '1-Tap TG + 15:35 EOD',
      },
    ],
  },
  {
    id: 'course_ws_warehouse',
    title: '10. Zero-429 Live WebSocket Data Warehouse',
    subtitle: 'Record 15m/1h/1d equity bars + 120 active option legs straight to SQLite with stall watchdog',
    track: 'Setup & Brokers',
    difficulty: 'Intermediate',
    durationSec: 28,
    durationLabel: '0:28',
    targetSection: 'screener',
    isNew: true,
    chapters: [
      {
        timeSec: 0,
        beatIndex: 0,
        title: 'Fyers Volume Priority + Upstox Coverage',
        caption: 'Combines Fyers real-volume ticks with Upstox v3 500-symbol coverage into IST-aligned bars.',
        narration: 'Tired of HTTP 429 bans? The live recorder turns broker WebSocket ticks straight into clean SQLite candles — zero REST calls.',
        audioUrl: '/tutorials/audio/course_ws_warehouse_ch0.mp3',
        emphasisWords: ['429', 'zero REST'],
        scene: 'WS_WAREHOUSE',
        highlightLabel: 'FYERS_WS + UPSTOX_WS',
      },
      {
        timeSec: 10,
        beatIndex: 1,
        title: '120 Active NSE_FO Option Legs Streamed Live',
        caption: 'Auto-subscribes open Momentum Flow & ORB Strike option legs directly into option_contract_bars_cache.',
        narration: 'It even rides the open Upstox socket to record 120 active option legs live. Real 15-minute option bars, completely free.',
        audioUrl: '/tutorials/audio/course_ws_warehouse_ch1.mp3',
        emphasisWords: ['120', 'option bars', 'free'],
        scene: 'WS_WAREHOUSE',
        highlightLabel: '120 Live Option Legs',
      },
      {
        timeSec: 19,
        beatIndex: 2,
        title: 'Stall Watchdog & Health Monitoring',
        caption: 'Amber alert triggers if ticks pause >90s during market hours; use Flush Now or Options WS toggle.',
        narration: 'If ticks stall past 90 seconds during market hours, an amber watchdog fires immediately — so your database never misses a beat.',
        audioUrl: '/tutorials/audio/course_ws_warehouse_ch2.mp3',
        emphasisWords: ['90 seconds', 'watchdog'],
        scene: 'WS_WAREHOUSE',
        highlightLabel: '90s Stall Watchdog',
      },
    ],
  },
];

export const TUTORIAL_LIST: SectionTutorial[] = Object.values(SECTION_TUTORIALS);
