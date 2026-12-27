import type { NavSectionId } from '../types/market';
import type { PlanTier } from '../../shared/subscriptionPlans';

export interface AcademyLesson {
  id: string;
  title: string;
  durationMin: number;
  summary: string;
  actionLabel: string;
  targetSection: NavSectionId;
  keyTakeaways: string[];
}

export interface AcademyQuizQuestion {
  id: string;
  prompt: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface AcademyTrack {
  id: string;
  title: string;
  subtitle: string;
  tier: PlanTier;
  level: 'Beginner' | 'Intermediate' | 'Advanced';
  estMinutes: number;
  badge: string;
  lessons: AcademyLesson[];
  quiz: AcademyQuizQuestion[];
}

export const ACADEMY_TRACKS: AcademyTrack[] = [
  {
    id: 'morning-routine-free',
    title: '9:15 AM Morning Routine in 15 Minutes',
    subtitle: 'Go from scattered tabs to a calm, repeatable pre-market gameplan.',
    tier: 'FREE',
    level: 'Beginner',
    estMinutes: 15,
    badge: 'Start Here',
    lessons: [
      {
        id: 'mr-1',
        title: 'Scan Market Mood & Sector Rotation',
        durationMin: 4,
        summary: 'Read NIFTY breadth, VIX, and RRG Leading quadrants before looking at individual tickers.',
        actionLabel: 'Open Market Overview',
        targetSection: 'briefing',
        keyTakeaways: [
          'Always trade in the direction of broad market breadth and sector momentum.',
          'Avoid chasing breakouts in Lagging RRG sectors during chop.',
        ],
      },
      {
        id: 'mr-2',
        title: 'Check Earnings & Macro Binary Risk',
        durationMin: 4,
        summary: 'Never hold short options or leveraged swings into an unscheduled Q3 result or RBI/Fed print.',
        actionLabel: 'Open Calendars',
        targetSection: 'calendars',
        keyTakeaways: [
          'Flag F&O names reporting results before your expiry date.',
          'Reduce overnight sizing ahead of high-impact macro prints.',
        ],
      },
      {
        id: 'mr-3',
        title: 'Build Your Focus Watchlist for the Day',
        durationMin: 7,
        summary: 'Run one focused scan in No-Code Lab and push only your top 5–8 candidates to Charts Watchlist.',
        actionLabel: 'Try No-Code Lab →',
        targetSection: 'no-code-lab',
        keyTakeaways: [
          'Use the Push to Watchlist button to avoid drowning in 50+ charts.',
          'Set key support/resistance alerts before 09:15 AM IST.',
        ],
      },
    ],
    quiz: [
      {
        id: 'mr-q1',
        prompt: 'What should you check BEFORE scanning individual stock breakouts each morning?',
        options: ['Random social media tips', 'Broad market breadth, VIX & RRG sector leadership', 'Yesterday’s top loser only'],
        correctIndex: 1,
        explanation: 'Trading alongside market breadth and Leading sectors raises probability and cuts whipsaws.',
      },
      {
        id: 'mr-q2',
        prompt: 'Why should you check the Earnings & Macro Calendar before entering an F&O trade?',
        options: ['To avoid surprise binary gap risk before expiry', 'It replaces stop losses', 'Only long-term investors need calendars'],
        correctIndex: 0,
        explanation: 'Earnings and policy events can cause overnight gaps and sharp IV crush that bypass normal stops.',
      },
      {
        id: 'mr-q3',
        prompt: 'How many focused focus-list stocks is ideal to watch at market open?',
        options: ['50–80 stocks', '5–8 high-conviction names', 'Every stock in Nifty 500'],
        correctIndex: 1,
        explanation: 'A compact watchlist prevents decision fatigue and keeps execution disciplined.',
      },
    ],
  },
  {
    id: 'risk-sizing-free',
    title: 'Capital Protection & Position Sizing Basics',
    subtitle: 'Stay in the game long enough for your statistical edge to compound.',
    tier: 'FREE',
    level: 'Beginner',
    estMinutes: 18,
    badge: 'Essential',
    lessons: [
      {
        id: 'rs-1',
        title: 'Fixed-Risk Sizing (1%–2% Rule)',
        durationMin: 6,
        summary: 'Size every position from your stop-loss distance — never by random lot counts or gut feel.',
        actionLabel: 'Open Portfolio & Quant Lab',
        targetSection: 'portfolio',
        keyTakeaways: [
          'Formula: Risk Amount ÷ Stop Distance = Quantity.',
          'Surviving a 6-trade losing streak requires risking ≤1.5% per trade.',
        ],
      },
      {
        id: 'rs-2',
        title: 'Ethical & Fundamental Quality Filtering',
        durationMin: 6,
        summary: 'Toggle Ethical / Shariah mode to skip high-debt leveraged balance sheets and excluded sectors.',
        actionLabel: 'Try Stock Screener →',
        targetSection: 'screener',
        keyTakeaways: [
          'Low-debt businesses (<33% Debt/Mkt Cap) weather rate hikes far better.',
          'VectorEdge marks missing balance-sheet records as Review, never fake-compliant.',
        ],
      },
      {
        id: 'rs-3',
        title: 'Daily Loss Circuit Breakers',
        durationMin: 6,
        summary: 'Define your max daily drawdown BEFORE the opening bell to stop revenge trading.',
        actionLabel: 'Open Auto-Pilot Guards',
        targetSection: 'autopilot',
        keyTakeaways: [
          'Stop trading immediately if your day’s cap hits — tomorrow always opens fresh.',
          'Paper-test new rule changes for 10+ sessions before scaling capital.',
        ],
      },
    ],
    quiz: [
      {
        id: 'rs-q1',
        prompt: 'What determines how many shares/lots you should buy?',
        options: ['How confident you feel', 'Max risk ₹ divided by stop-loss distance', 'The lowest stock price'],
        correctIndex: 1,
        explanation: 'Risk-based sizing ensures one bad trade never damages your account.',
      },
      {
        id: 'rs-q2',
        prompt: 'What does VectorEdge Ethical Mode show when a stock is missing debt data?',
        options: ['Marks it Compliant automatically', 'Marks it Review honestly', 'Deletes the ticker'],
        correctIndex: 1,
        explanation: 'Strict honesty: missing debt data always requires manual verification before treating as compliant.',
      },
    ],
  },
  {
    id: 'nocode-gfs-starter',
    title: 'No-Code Strategy Lab & GFS Swing Mastery',
    subtitle: 'Build, range-filter, backtest, and share Chartink-grade scanners in minutes.',
    tier: 'STARTER',
    level: 'Intermediate',
    estMinutes: 25,
    badge: 'Swing Track',
    lessons: [
      {
        id: 'nc-1',
        title: 'Use Ranges, Negatives & NONE Groups',
        durationMin: 8,
        summary: 'Filter RSI between 40–60, MACD between -20 & +20, and exclude false signals using NONE (NOT).',
        actionLabel: 'Open No-Code Lab →',
        targetSection: 'no-code-lab',
        keyTakeaways: [
          'Read per-filter funnel pills (e.g. 42/217) to spot overly strict clauses instantly.',
          'Mute filters with the Eye icon instead of deleting them while testing.',
        ],
      },
      {
        id: 'nc-2',
        title: 'Multi-Timeframe GFS Pullbacks (Bull & Bear)',
        durationMin: 9,
        summary: 'Combine Monthly/Weekly trend context with Daily & 1H RSI pullbacks for high R:R swings.',
        actionLabel: 'Launch GFS Presets →',
        targetSection: 'no-code-lab',
        keyTakeaways: [
          'Bullish GFS aligns Monthly/Weekly momentum with a shallow Daily/1H dip.',
          'Bearish GFS presets mirror short opportunities when leaders break down.',
        ],
      },
      {
        id: 'nc-3',
        title: 'Share Scans & Build Your Watchlist Loop',
        durationMin: 8,
        summary: 'Generate 1-click shareable scan links for your trading group and push winners straight to Supercharts.',
        actionLabel: 'Open Supercharts →',
        targetSection: 'charts',
        keyTakeaways: [
          'Share links encode your exact rule safely in the URL with zero database clutter.',
          'Always verify chart structure manually before executing.',
        ],
      },
    ],
    quiz: [
      {
        id: 'nc-q1',
        prompt: 'What does a per-clause funnel badge showing "0/217" tell you?',
        options: ['The server crashed', 'That specific filter matched zero stocks and is choking your scan', 'All stocks passed'],
        correctIndex: 1,
        explanation: 'Debug funnel pills pinpoint exactly which clause eliminates every candidate.',
      },
      {
        id: 'nc-q2',
        prompt: 'How do you keep a filter inside your rule while testing without it?',
        options: ['Delete and retype later', 'Toggle the Eye (Mute) icon', 'Clear localStorage'],
        correctIndex: 1,
        explanation: 'Muting disables the clause non-destructively so you can compare match counts immediately.',
      },
    ],
  },
  {
    id: 'broker-iv-theta-pro',
    title: 'Option Selling with Broker IV, VRP & Calm Zone',
    subtitle: 'Stop selling cheap Black-Scholes noise — verify real broker volatility edge first.',
    tier: 'PRO',
    level: 'Advanced',
    estMinutes: 30,
    badge: 'F&O Pro',
    lessons: [
      {
        id: 'iv-1',
        title: 'Why Black-Scholes IV Misleads Option Sellers',
        durationMin: 10,
        summary: 'Learn how synthetic BS estimates can overstate IV by 5%–31% and flip a loser into a fake SELL.',
        actionLabel: 'Open Theta Desk →',
        targetSection: 'theta-desk',
        keyTakeaways: [
          'Always keep Source set to Broker IV (UPX / DHN / FYR) before selling premium.',
          'Check sample depth (n=x/10d) — never treat thin IVP history as mature percentile.',
        ],
      },
      {
        id: 'iv-2',
        title: 'Reading Broker VRP & Calm Zone Verdicts',
        durationMin: 10,
        summary: 'Sell defined-risk spreads only when Broker IV meaningfully exceeds realized 20-day volatility.',
        actionLabel: 'Inspect Calm Zone →',
        targetSection: 'theta-desk',
        keyTakeaways: [
          'Negative Broker VRP means options are cheap — skip selling premium.',
          'Prefer defined-risk credit spreads over naked short legs.',
        ],
      },
      {
        id: 'iv-3',
        title: 'Dual Options & Futures Validation in Edge Desk',
        durationMin: 10,
        summary: 'Audit historical T1/T2/T3 vs SL vs No-SL behavior net of costs in Edge Desk Quant Journal.',
        actionLabel: 'Open Edge Desk →',
        targetSection: 'edge-desk',
        keyTakeaways: [
          'Compare Raw% vs Margin RoM% and check Max Drawdown alongside Profit Factor.',
          'Let winners breathe with trailing WHOLE_LOT_TRAIL presets where appropriate.',
        ],
      },
    ],
    quiz: [
      {
        id: 'iv-q1',
        prompt: 'What does a negative Broker VRP (Broker IV < HV20) indicate?',
        options: ['Options are relatively cheap — poor edge for sellers', 'Guaranteed profit for short straddles', 'Market is closed'],
        correctIndex: 0,
        explanation: 'Option sellers want realized volatility lower than implied volatility (positive VRP).',
      },
      {
        id: 'iv-q2',
        prompt: 'Why does Theta Desk show n=x/10d on Broker IVP?',
        options: ['To be honest until at least 10 trading days of real broker snapshots exist', 'Because IVP is random', 'It measures option volume'],
        correctIndex: 0,
        explanation: 'Honest sample-size badges stop you from trusting premature percentiles.',
      },
    ],
  },
];
