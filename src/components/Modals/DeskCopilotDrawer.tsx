import React, { useEffect, useMemo, useRef, useState } from 'react';
import { authFetch } from '../../lib/authFetch';
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  BookmarkPlus,
  Bot,
  CandlestickChart,
  Check,
  Compass,
  Copy,
  Crown,
  Download,
  ExternalLink,
  FileText,
  Filter,
  GitCompare,
  Globe,
  History,
  ListPlus,
  Loader2,
  Maximize2,
  Mic,
  Minimize2,
  Pin,
  Plus,
  Radio,
  RefreshCw,
  Send,
  Slash,
  Sparkles,
  Square,
  Sunrise,
  Trash2,
  Volume2,
  VolumeX,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import type { NavSectionId } from '../../types/market';
import type { BrokerConfig } from './BrokerIntegrationModal';
import { hasBrokerCredentials } from './BrokerIntegrationModal';
import { isLikelyZeroQuotaPrompt } from '../../../shared/copilotFastPathMatcher';
import {
  createEmptyThread,
  deriveThreadTitle,
  exportMarkdownBrief,
  incrementDailyAiUsage,
  loadCopilotLocalOnly,
  loadCopilotThreads,
  loadCopilotTier,
  loadDailyAiUsage,
  loadPinnedNotes,
  SAAS_TIER_SPECS,
  saveCopilotLocalOnly,
  saveCopilotThreads,
  saveCopilotTier,
  savePinnedNotes,
  type CopilotSaasTier,
  type PinnedDeskNote,
  type StoredCopilotThread,
} from '../../utils/copilotStorage';
import { DeskCopilotCards, type CopilotStructuredCard } from './DeskCopilotCards';
import { DeskCopilotLiveVoice } from './DeskCopilotLiveVoice';

export interface CopilotPortfolioHoldingSummary {
  ticker: string;
  quantity: number;
  avgCost: number;
  cmp?: number;
  weightPct?: number;
  pnlPct?: number;
  sector?: string;
}

export interface DeskCopilotContext {
  activeSection: NavSectionId;
  activeTicker?: string | null;
  watchlistName?: string | null;
  watchlistTickers?: string[];
  portfolioSummary?: {
    name?: string;
    holdingsCount: number;
    totalValueInr?: number;
    topHoldings?: CopilotPortfolioHoldingSummary[];
  };
}

export type DeskCopilotAction =
  | { type: 'OPEN_CHART'; label: string; ticker: string }
  | { type: 'OPEN_CHART_ALTRON'; label: string; ticker: string }
  | { type: 'INSPECT_STOCK'; label: string; ticker: string }
  | { type: 'OPEN_RESEARCH_STUDIO'; label: string; ticker: string }
  | { type: 'COMPARE_PEERS'; label: string; tickers: string[] }
  | {
      type: 'PUSH_WATCHLIST_TO_CHARTS';
      label: string;
      name: string;
      tickers: string[];
      strategyId?: string;
    }
  | { type: 'ADD_TO_WATCHLIST'; label: string; tickers: string[] }
  | { type: 'OPEN_SCREENER'; label: string; sector?: string }
  | { type: 'NAVIGATE_SECTION'; label: string; section: string };

type DepthMode = 'quick' | 'deep';

interface CopilotToolTrace {
  name: string;
  label: string;
  summary: string;
}

interface ActiveToolStep {
  name: string;
  label: string;
  status: 'running' | 'done';
  summary?: string;
}

interface CopilotCitation {
  title: string;
  uri: string;
}

interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAtIso: string;
  toolsUsed?: CopilotToolTrace[];
  activeTools?: ActiveToolStep[];
  statusText?: string;
  isStreaming?: boolean;
  actions?: DeskCopilotAction[];
  cards?: CopilotStructuredCard[];
  citations?: CopilotCitation[];
  followUps?: string[];
  detectedTickers?: string[];
  depth?: DepthMode;
  latencyMs?: number;
  fastPath?: boolean;
  cached?: boolean;
  quotaRescue?: boolean;
  modelUsed?: string;
  isVoice?: boolean;
  error?: string;
}

interface SlashCommandItem {
  cmd: string;
  title: string;
  desc: string;
  prompt: (ticker: string | null) => string;
  autoSend: boolean;
}

interface DeskCopilotDrawerProps {
  open: boolean;
  onClose: () => void;
  context: DeskCopilotContext;
  brokerConfig: BrokerConfig;
  onExecuteAction: (action: DeskCopilotAction) => void;
}

const SLASH_COMMANDS: SlashCommandItem[] = [
  {
    cmd: '/apex',
    title: 'Edge Desk Apex A++ (0 Quota)',
    desc: 'Live Apex A++ setups, sizing, quote health & Quant Journal summary',
    prompt: () => '/apex',
    autoSend: true,
  },
  {
    cmd: '/journal',
    title: 'Quant Journal Stats (0 Quota)',
    desc: 'Equal-weight daily basket WR, PF, Expectancy & Max DD (Apex A++ vs All)',
    prompt: () => '/journal',
    autoSend: true,
  },
  {
    cmd: '/theta',
    title: 'Theta Desk v2 IV/VRP (0 Quota)',
    desc: 'Top IVP/VRP option-selling candidates & live Broker IV snapshots',
    prompt: () => '/theta',
    autoSend: true,
  },
  {
    cmd: '/vrp',
    title: 'VRP Scanner & Alpha (0 Quota)',
    desc: 'Implied vs realized volatility spread & seller win-rate regimes',
    prompt: () => '/vrp',
    autoSend: true,
  },
  {
    cmd: '/autopilot',
    title: 'Auto-Pilot Readiness (0 Quota)',
    desc: 'PAPER/SEMI_AUTO mode, kill switch, open positions, TG & graduation',
    prompt: () => '/autopilot',
    autoSend: true,
  },
  {
    cmd: '/warehouse',
    title: 'WS Warehouse & Cache (0 Quota)',
    desc: 'WS candle recorder ticks, option bar cache & pending AWAITING_QUOTE',
    prompt: () => '/warehouse',
    autoSend: true,
  },
  {
    cmd: '/morning',
    title: 'Morning Desk Brief (0 Quota)',
    desc: 'Nifty 50, VIX, breadth, FII/DII, top sectors & ORB picks',
    prompt: () => '/morning',
    autoSend: true,
  },
  {
    cmd: '/conviction',
    title: 'Stage 2 Conviction Leaders (0 Quota)',
    desc: 'Unified 0–100 Conviction Score, RS, Stage 2 maturity & Entry/SL',
    prompt: () => '/conviction',
    autoSend: true,
  },
  {
    cmd: '/readiness',
    title: 'Market Readiness & Themes (0 Quota)',
    desc: '6-point exposure cap %, Nifty PE/BEER & 12-Theme Stage 2 breadth',
    prompt: () => '/readiness',
    autoSend: true,
  },
  {
    cmd: '/fno',
    title: 'F&O OI & Intraday Scorecard (0 Quota)',
    desc: 'OI buildup, PCR, IV Rank & live intraday CMP/Return % scorecard',
    prompt: () => '/fno',
    autoSend: true,
  },
  {
    cmd: '/crossovers',
    title: 'Fresh Technical Crossovers (0 Quota)',
    desc: 'Golden/Death Cross, 20/50 EMA, Supertrend (10,3) & MACD flips',
    prompt: () => '/crossovers',
    autoSend: true,
  },
  {
    cmd: '/orb',
    title: '09:30 ORB Ready Check (0 Quota)',
    desc: 'Pre-market / opening range readiness & Grade-A F&O leaders',
    prompt: () => '09:30 ORB ready check',
    autoSend: true,
  },
  {
    cmd: '/size',
    title: 'Position Sizing Ticket (0 Quota)',
    desc: 'Exact share qty, Sniper SL, T1-T3 & R:R for capital/risk %',
    prompt: (t) => `size ${t || 'RELIANCE'} for 5L at 1% risk`,
    autoSend: false,
  },
  {
    cmd: '/dcf',
    title: 'DCF, SOTP & Forensics',
    desc: 'Fair value, Reverse-DCF growth, Beneish & Piotroski F-Score',
    prompt: (t) =>
      `Run DCF fair value, Reverse-DCF implied growth, SOTP/BFSI valuation, and Beneish/Piotroski forensic checks for ${t || 'HDFCBANK'}.`,
    autoSend: false,
  },
  {
    cmd: '/backtest',
    title: 'Factor Backtester',
    desc: 'Nifty 500 Composite VGM / Momentum CAGR, Alpha & Sharpe',
    prompt: () =>
      'Run a 3Y quarterly Nifty 500 factor backtest for Top 15 COMPOSITE_VGM stocks and summarize CAGR, Alpha, Max Drawdown, and Sharpe.',
    autoSend: true,
  },
  {
    cmd: '/mf',
    title: 'MF Overlap & SIP XIRR',
    desc: 'Compare pairwise mutual fund portfolio overlap or 5Y SIP XIRR',
    prompt: () =>
      'Analyze pairwise portfolio overlap between Parag Parikh Flexi Cap and HDFC Flexi Cap and list top shared stock holdings.',
    autoSend: false,
  },
  {
    cmd: '/macro',
    title: 'Commodities & Calendar',
    desc: 'Crude/Metals margin beneficiaries + upcoming earnings/dividends',
    prompt: () =>
      'Show Brent Crude margin beneficiaries and headwinds in Nifty 500 along with key upcoming earnings and macro calendar events.',
    autoSend: true,
  },
  {
    cmd: '/filings',
    title: 'Concall & Filing Q&A',
    desc: 'Search uploaded transcripts, annual reports & Reg-30 filings',
    prompt: (t) =>
      `Search company filings, concalls, and Reg-30 disclosures for ${t || 'RELIANCE'} and summarize key guidance or margin commentary.`,
    autoSend: false,
  },
  {
    cmd: '/pulse',
    title: 'Live Market Pulse',
    desc: 'Nifty 50, India VIX, breadth (>50/200-DMA) & FII/DII',
    prompt: () => 'Give me the live market pulse: Nifty 50, India VIX, Nifty 500 breadth, top movers, and latest FII/DII flows.',
    autoSend: true,
  },
  {
    cmd: '/altron',
    title: 'Altron 15m ORB Check',
    desc: 'Live 5-Star MTF alignment, ORB range & Sniper Line',
    prompt: (t) =>
      t
        ? `Check ${t} Altron 15m ORB, Sniper Line, 5-Star MTF alignment (15m/1H/4H/1D), and active Entry/SL/T1-T3 levels.`
        : 'Check RELIANCE Altron 15m ORB, Sniper Line, 5-Star MTF alignment, and active Entry/SL/T1-T3 levels.',
    autoSend: false,
  },
  {
    cmd: '/scan',
    title: 'Altron F&O Batch Scan',
    desc: 'Scan liquid F&O movers for live 4★/5★ ORB setups',
    prompt: () => 'Scan top liquid NSE F&O movers with Altron 15m ORB and list the highest-star Long and Short setups with Entry, SL, and T1.',
    autoSend: true,
  },
  {
    cmd: '/gfs',
    title: 'GFS Bearish DWM Scanner (0 Quota)',
    desc: 'Chartink NSE Futures bearish swing screen (D/W/M RSI)',
    prompt: () => '/gfs',
    autoSend: true,
  },
  {
    cmd: '/sectors',
    title: '12-Sector Heatmap & RRG',
    desc: 'Intraday sectoral leaders/laggards + RRG quadrants',
    prompt: () => 'Rank all 12 NSE sectoral indices today vs previous close and summarize RRG Leading and Improving sectors.',
    autoSend: true,
  },
  {
    cmd: '/compare',
    title: 'Peer Comparison Table',
    desc: 'Side-by-side VGM, valuation, ROE, growth & momentum',
    prompt: (t) =>
      t
        ? `Compare ${t} against its top 2 NSE peers side by side on VGM, P/E, ROE, 3Y PAT CAGR, RSI, and 4-horizon momentum.`
        : 'Compare TCS, INFY, and HCLTECH side by side on VGM, P/E, ROE, 3Y PAT CAGR, RSI, and 4-horizon momentum.',
    autoSend: false,
  },
  {
    cmd: '/portfolio',
    title: 'Portfolio Risk Audit',
    desc: 'Below-200DMA holdings, sector concentration & forensics',
    prompt: () => 'Audit my active portfolio: flag holdings below 200-DMA, weak long-term momentum, sector concentration, and any Beneish/pledge risks.',
    autoSend: true,
  },
  {
    cmd: '/options',
    title: 'Option Chain, PCR & Max Pain (0 Quota)',
    desc: 'Spot, ATM IV, Straddle, 1σ range & Call/Put OI walls',
    prompt: (t) => `/options ${t || 'NIFTY'}`,
    autoSend: false,
  },
  {
    cmd: '/tech',
    title: 'Daily Technicals & Patterns (0 Quota)',
    desc: '20/50/200 EMA stack, ADX, Ichimoku, BB Squeeze & Alpha',
    prompt: (t) => `/tech ${t || 'RELIANCE'}`,
    autoSend: false,
  },
  {
    cmd: '/audit',
    title: 'Portfolio Beta & Stress Audit (0 Quota)',
    desc: 'Weighted Beta, VGM, <200-DMA, sector cap & Nifty -5% stress',
    prompt: () => '/audit',
    autoSend: true,
  },
  {
    cmd: '/news',
    title: 'News Impact AI Breakdown',
    desc: 'RSS headline sentiment, P&L channel & affected tickers',
    prompt: (t) =>
      t
        ? `Check News Impact AI headlines and MF institutional ownership for ${t}.`
        : 'Summarize the latest positive and negative News Impact AI headlines across NSE sectors.',
    autoSend: true,
  },
  {
    cmd: '/flows',
    title: 'Flows, Deals & Reg-30',
    desc: 'FII/DII 5-day flows, Bulk/Block deals & Beat/Miss filings',
    prompt: () => 'Summarize 5-day FII/DII flows, notable institutional Bulk/Block deals, and latest Reg-30 Beat/Miss announcements.',
    autoSend: true,
  },
];

const SECTION_LABELS: Record<string, string> = {
  briefing: 'Morning Briefing',
  charts: 'Charts Terminal',
  screener: 'Nifty 500 Screener',
  sectors: 'Sector Heatmap & RRG',
  compare: 'Peer Compare',
  studio: 'Research Studio',
  'mutual-funds': 'Mutual Funds',
  flows: 'Flows & Deals',
  calendars: 'Calendars',
  'news-ai': 'News Impact',
  commodities: 'Commodities',
  portfolio: 'Portfolio Quant',
  'doc-vault': 'Document Vault',
  'reg30-disclosures': 'Reg-30 Disclosures',
  'options-opstra': 'Options & Strategy Lab',
};

function renderInlineMarkdown(
  text: string,
  clickableTickers?: Set<string>,
  onInspectTicker?: (ticker: string) => void
): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      const inner = token.slice(2, -2);
      const upper = inner.trim().toUpperCase();
      if (clickableTickers && onInspectTicker && clickableTickers.has(upper)) {
        nodes.push(
          <button
            key={key++}
            type="button"
            onClick={() => onInspectTicker(upper)}
            title={`Inspect ${upper}`}
            className="font-semibold text-nv-accent hover:underline cursor-pointer inline"
          >
            {inner}
          </button>
        );
      } else {
        nodes.push(
          <strong key={key++} className="font-semibold text-nv-ink">
            {inner}
          </strong>
        );
      }
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key++}
          className="px-1 py-0.5 rounded bg-nv-surface border border-nv-border font-mono text-[11px] text-nv-ink"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function SafeMarkdownBlock({
  content,
  clickableTickers,
  onInspectTicker,
}: {
  content: string;
  clickableTickers?: Set<string>;
  onInspectTicker?: (ticker: string) => void;
}) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const elements: React.ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  const isTableSep = (line: string) =>
    /^\s*\|?(\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(line);

  const parseTableRow = (line: string) =>
    line
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((cell) => cell.trim());

  while (i < lines.length) {
    const rawLine = lines[i];
    const line = rawLine.trim();

    if (!line) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) {
      elements.push(<hr key={blockKey++} className="my-2.5 border-nv-border/70" />);
      i++;
      continue;
    }

    // Markdown table
    if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const headers = parseTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(parseTableRow(lines[i]));
        i++;
      }
      elements.push(
        <div
          key={blockKey++}
          className="my-2 overflow-x-auto rounded-lg border border-nv-border bg-nv-bg/50"
        >
          <table className="w-full text-left border-collapse text-[11px]">
            <thead>
              <tr className="border-b border-nv-border bg-nv-surface-2/80">
                {headers.map((h, hi) => (
                  <th
                    key={hi}
                    className="px-2.5 py-1.5 font-semibold text-nv-ink-2 whitespace-nowrap"
                  >
                    {renderInlineMarkdown(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri} className="border-b last:border-b-0 border-nv-border/60">
                  {headers.map((_, ci) => (
                    <td
                      key={ci}
                      className="px-2.5 py-1.5 text-nv-ink-2 font-mono text-[11px] whitespace-nowrap"
                    >
                      {renderInlineMarkdown(row[ci] ?? '', clickableTickers, onInspectTicker)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      elements.push(
        <div
          key={blockKey++}
          className="text-[13px] font-semibold text-nv-ink tracking-[-0.01em] mt-2.5 first:mt-0 mb-1"
        >
          {renderInlineMarkdown(headingMatch[2], clickableTickers, onInspectTicker)}
        </div>
      );
      i++;
      continue;
    }

    // Bullet list
    if (/^[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i++;
      }
      elements.push(
        <ul key={blockKey++} className="my-1.5 space-y-1 pl-3.5 list-disc marker:text-nv-ink-subtle">
          {items.map((item, idx) => (
            <li key={idx} className="text-[12px] leading-[1.58] text-nv-ink-2">
              {renderInlineMarkdown(item, clickableTickers, onInspectTicker)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Numbered list
    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      elements.push(
        <ol key={blockKey++} className="my-1.5 space-y-1 pl-4 list-decimal marker:text-nv-ink-subtle">
          {items.map((item, idx) => (
            <li key={idx} className="text-[12px] leading-[1.58] text-nv-ink-2">
              {renderInlineMarkdown(item, clickableTickers, onInspectTicker)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Regular paragraph
    elements.push(
      <p key={blockKey++} className="text-[12px] leading-[1.58] text-nv-ink-2 my-1.5 first:mt-0">
        {renderInlineMarkdown(line, clickableTickers, onInspectTicker)}
      </p>
    );
    i++;
  }

  return <div className="space-y-0.5">{elements}</div>;
}

function getActionIcon(type: DeskCopilotAction['type']) {
  switch (type) {
    case 'PUSH_WATCHLIST_TO_CHARTS':
      return <ListPlus className="w-3 h-3 shrink-0" />;
    case 'ADD_TO_WATCHLIST':
      return <BookmarkPlus className="w-3 h-3 shrink-0" />;
    case 'OPEN_CHART_ALTRON':
      return <Activity className="w-3 h-3 shrink-0" />;
    case 'OPEN_CHART':
      return <CandlestickChart className="w-3 h-3 shrink-0" />;
    case 'INSPECT_STOCK':
      return <BarChart3 className="w-3 h-3 shrink-0" />;
    case 'OPEN_RESEARCH_STUDIO':
      return <FileText className="w-3 h-3 shrink-0" />;
    case 'COMPARE_PEERS':
      return <GitCompare className="w-3 h-3 shrink-0" />;
    case 'OPEN_SCREENER':
      return <Filter className="w-3 h-3 shrink-0" />;
    default:
      return <Compass className="w-3 h-3 shrink-0" />;
  }
}

function buildStarterPrompts(ctx: DeskCopilotContext): string[] {
  const ticker = ctx.activeTicker?.trim().toUpperCase();
  if (ctx.activeSection === 'charts' && ticker) {
    return [
      `Check ${ticker} Altron 15m ORB, Sniper Line & 5-Star alignment`,
      'Scan top F&O movers for live Altron 4-star / 5-star ORB setups',
      `Give me ${ticker} VGM grades, 4-horizon momentum & MF ownership`,
      'Run the GFS Bearish DWM swing scanner on F&O stocks',
    ];
  }
  if (ctx.activeSection === 'portfolio') {
    return [
      'Audit my active portfolio for below-200DMA and forensic risks',
      'Give me the live market pulse: Nifty 50, VIX, breadth & FII/DII',
      'Scan top F&O movers for live Altron 4-star / 5-star ORB setups',
      'Find F&O stocks matching Early VGM Ignition',
    ];
  }
  if (ctx.activeSection === 'sectors') {
    return [
      'Rank all 12 NSE sectoral indices today vs prev close & RRG',
      'Show top VGM Grade A stocks in the strongest sector today',
      'Scan top F&O movers for live Altron 4-star / 5-star ORB setups',
      'How is Nifty Media performing intraday vs prev close?',
    ];
  }
  if (ctx.activeSection === 'screener') {
    return [
      'Run the GFS Bearish DWM swing scanner on F&O stocks',
      'Find Nifty 500 stocks with VGM Grade A, ROE > 18% & above 200-DMA',
      'Scan top F&O movers for live Altron 4-star / 5-star ORB setups',
      'Compare HDFCBANK, ICICIBANK, and SBIN side by side',
    ];
  }
  if (ctx.activeSection === 'options-opstra') {
    return [
      '/options NIFTY',
      '/options BANKNIFTY',
      'List all 24 Strategy Lab models and evaluate Iron Condor on NIFTY',
      `Evaluate Short Strangle on ${ticker || 'RELIANCE'}`,
    ];
  }
  if (ctx.activeSection === 'news-ai') {
    return [
      'Aggregate and summarize fresh headlines from Moneycontrol, Economic Times, and Reuters RSS feeds',
      'Summarize the latest positive and negative News Impact AI headlines across NSE sectors',
      'Which IT or Banking stocks have fresh RSS news and institutional MF accumulation?',
      'Give me the live market pulse: Nifty 50, VIX, breadth & FII/DII',
    ];
  }
  if (ctx.activeSection === 'doc-vault' || ctx.activeSection === 'reg30-disclosures') {
    return [
      `Search company filings, concalls, and Reg-30 disclosures for ${ticker || 'RELIANCE'}`,
      'Summarize latest Reg-30 Beat/Miss announcements and institutional bulk deals',
      `Run DCF fair value & Beneish/Piotroski forensic checks for ${ticker || 'TCS'}`,
      'Give me the live market pulse: Nifty 50, VIX, breadth & FII/DII',
    ];
  }
  if (ctx.activeSection === 'flows') {
    return [
      'Show official NSDL Fortnightly FII Sector allocation and AUM reports',
      'Summarize 5-day FII/DII flows, MrChartist heatmap streaks & institutional Bulk/Block deals',
      'Rank all 12 NSE sectoral indices today vs prev close & RRG',
      'Scan top F&O movers for live Altron 4-star / 5-star ORB setups',
    ];
  }
  return [
    'Give me the live market pulse: Nifty 50, VIX, breadth & FII/DII',
    ticker
      ? `Check ${ticker} VGM fundamentals & Altron 15m ORB setup`
      : 'Scan top F&O movers for live Altron 4-star / 5-star ORB setups',
    '/options NIFTY',
    'Compare TCS, INFY, and HCLTECH on VGM, valuation & momentum',
  ];
}

export const DeskCopilotDrawer: React.FC<DeskCopilotDrawerProps> = ({
  open,
  onClose,
  context,
  brokerConfig,
  onExecuteAction,
}) => {
  const [threads, setThreads] = useState<StoredCopilotThread<ChatTurn>[]>(() =>
    loadCopilotThreads<ChatTurn>((m) => ({ ...m, isStreaming: false, activeTools: undefined }))
  );
  const [activeThreadId, setActiveThreadId] = useState<string>(() => threads[0]?.id ?? '');
  const [showThreadsPanel, setShowThreadsPanel] = useState(false);
  const [showNotesPanel, setShowNotesPanel] = useState(false);
  const [pinnedNotes, setPinnedNotes] = useState<PinnedDeskNote[]>(() => loadPinnedNotes());
  const [pinnedToastId, setPinnedToastId] = useState<string | null>(null);

  // SaaS Tier & Daily Usage Metering
  const [saasTier, setSaasTier] = useState<CopilotSaasTier>(() => loadCopilotTier());
  const [dailyAiUsage, setDailyAiUsage] = useState<number>(() => loadDailyAiUsage());
  const [tierUpgradeNotice, setTierUpgradeNotice] = useState<string | null>(null);

  // Real-time Gemini 4 Live Voice Mode
  const [liveVoiceActive, setLiveVoiceActive] = useState(false);

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) ?? threads[0],
    [threads, activeThreadId]
  );
  const messages = activeThread?.messages ?? [];

  const setMessages = (updater: ChatTurn[] | ((prev: ChatTurn[]) => ChatTurn[])) => {
    setThreads((prevThreads) => {
      const targetId = prevThreads.some((t) => t.id === activeThreadId)
        ? activeThreadId
        : prevThreads[0]?.id;
      return prevThreads.map((t) => {
        if (t.id !== targetId) return t;
        const nextMessages = typeof updater === 'function' ? updater(t.messages) : updater;
        const firstUser = nextMessages.find((m) => m.role === 'user');
        const nextTitle =
          t.title === 'New Desk Thread' && firstUser
            ? deriveThreadTitle(firstUser.content)
            : nextMessages.length === 0
            ? 'New Desk Thread'
            : t.title;
        return {
          ...t,
          title: nextTitle,
          updatedAtIso: new Date().toISOString(),
          messages: nextMessages,
        };
      });
    });
  };

  const tierSpec = SAAS_TIER_SPECS[saasTier];

  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [includeContext, setIncludeContext] = useState(true);
  const [depthMode, setDepthMode] = useState<DepthMode>('quick');
  const [webSearch, setWebSearch] = useState(false);
  const [localOnly, setLocalOnly] = useState<boolean>(() => loadCopilotLocalOnly());
  const [quotaStatus, setQuotaStatus] = useState<{
    configured: boolean;
    quickPrimaryModel: string;
    models: Array<{ model: string; cooledDown: boolean; retryInSec: number }>;
    cacheEntries: number;
    stats: {
      geminiCalls: number;
      cacheHits: number;
      fastPathHits: number;
      localOnlyHits: number;
      quotaRescues: number;
      estimatedTokensSaved: number;
    };
  } | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashForceOpen, setSlashForceOpen] = useState(false);

  // Voice commands (recording + Gemini 3.5 transcribe) & Spoken Replies (Gemini 3.8 TTS)
  const [voiceState, setVoiceState] = useState<'idle' | 'recording' | 'transcribing'>('idle');
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [audioLevels, setAudioLevels] = useState<number[]>(() => Array(12).fill(1));
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [autoSendVoice, setAutoSendVoice] = useState(true);
  const [autoSpeakReplies, setAutoSpeakReplies] = useState(false);
  const [speakingTurnId, setSpeakingTurnId] = useState<string | null>(null);
  const [loadingSpeechTurnId, setLoadingSpeechTurnId] = useState<string | null>(null);

  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const recTimerRef = useRef<number | null>(null);
  const cancelRecordingRef = useRef(false);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const ttsCacheRef = useRef<Map<string, string>>(new Map());
  const autoSpeakRef = useRef(false);

  useEffect(() => {
    autoSpeakRef.current = autoSpeakReplies;
  }, [autoSpeakReplies]);

  const activeTicker = context.activeTicker?.trim().toUpperCase() || null;
  const starterPrompts = useMemo(() => buildStarterPrompts(context), [context]);

  const slashQuery = useMemo(() => {
    const trimmed = input.trimStart();
    if (trimmed.startsWith('/')) {
      if (trimmed.includes(' ')) return null;
      return trimmed.toLowerCase();
    }
    return slashForceOpen ? '/' : null;
  }, [input, slashForceOpen]);

  const filteredSlashCommands = useMemo(() => {
    if (slashQuery === null) return [];
    const q = slashQuery.slice(1);
    if (!q) return SLASH_COMMANDS;
    return SLASH_COMMANDS.filter(
      (c) =>
        c.cmd.slice(1).includes(q) ||
        c.title.toLowerCase().includes(q) ||
        c.desc.toLowerCase().includes(q)
    );
  }, [slashQuery]);

  const showSlashMenu = slashQuery !== null && filteredSlashCommands.length > 0 && !isSending;

  useEffect(() => {
    setSlashIndex(0);
  }, [slashQuery]);

  useEffect(() => {
    const cleanedThreads = threads.map((th) => ({
      ...th,
      messages: th.messages
        .filter((m) => !m.isStreaming)
        .slice(-24)
        .map(({ activeTools: _a, statusText: _s, isStreaming: _st, ...rest }) => rest),
    }));
    saveCopilotThreads(cleanedThreads);
  }, [threads]);

  useEffect(() => {
    savePinnedNotes(pinnedNotes);
  }, [pinnedNotes]);

  useEffect(() => {
    saveCopilotTier(saasTier);
    if (!SAAS_TIER_SPECS[saasTier].allowDeepDesk && depthMode === 'deep') {
      setDepthMode('quick');
    }
    if (!SAAS_TIER_SPECS[saasTier].allowLiveVoice && liveVoiceActive) {
      setLiveVoiceActive(false);
    }
  }, [saasTier, depthMode, liveVoiceActive]);

  useEffect(() => {
    if (open) {
      const id = window.setTimeout(() => textareaRef.current?.focus(), 60);
      return () => window.clearTimeout(id);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showSlashMenu) {
          setSlashForceOpen(false);
          if (input.trim() === '/') setInput('');
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, showSlashMenu, input]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, isSending]);

  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setMessages((prev) =>
      prev.map((m) =>
        m.isStreaming
          ? {
              ...m,
              isStreaming: false,
              statusText: undefined,
              content: m.content || 'Response stopped.',
            }
          : m
      )
    );
    setIsSending(false);
  };

  const handleNewThread = () => {
    handleStop();
    const fresh = createEmptyThread<ChatTurn>();
    setThreads((prev) => [fresh, ...prev].slice(0, 18));
    setActiveThreadId(fresh.id);
    setShowThreadsPanel(false);
    setShowNotesPanel(false);
  };

  const handleDeleteThread = (threadId: string) => {
    setThreads((prev) => {
      const remaining = prev.filter((t) => t.id !== threadId);
      if (remaining.length === 0) {
        const fresh = createEmptyThread<ChatTurn>();
        setActiveThreadId(fresh.id);
        return [fresh];
      }
      if (threadId === activeThreadId) {
        setActiveThreadId(remaining[0].id);
      }
      return remaining;
    });
  };

  const handlePinTurn = (turn: ChatTurn) => {
    const ticker = turn.detectedTickers?.[0] ?? activeTicker ?? null;
    const firstLine = turn.content
      .split('\n')
      .map((l) => l.replace(/^#+\s*/, '').replace(/\*\*/g, '').trim())
      .find(Boolean);
    const note: PinnedDeskNote = {
      id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      ticker,
      title: (firstLine || (ticker ? `${ticker} Desk Note` : 'Desk Copilot Insight')).slice(0, 64),
      content: turn.content,
      createdAtIso: new Date().toISOString(),
    };
    setPinnedNotes((prev) => [note, ...prev].slice(0, 40));
    setPinnedToastId(turn.id);
    window.setTimeout(() => setPinnedToastId((prev) => (prev === turn.id ? null : prev)), 1800);
  };

  const handleDeleteNote = (noteId: string) => {
    setPinnedNotes((prev) => prev.filter((n) => n.id !== noteId));
  };

  const refreshQuotaStatus = async () => {
    try {
      const resp = await authFetch('/api/ai/copilot/quota-status');
      const json = await resp.json().catch(() => null);
      if (json?.ok && json.status) {
        setQuotaStatus(json.status);
      }
    } catch {
      // non-fatal status fetch
    }
  };

  useEffect(() => {
    if (open) void refreshQuotaStatus();
  }, [open]);

  const stopAudioPlayback = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.currentTime = 0;
      audioElRef.current = null;
    }
    setSpeakingTurnId(null);
  };

  const cleanupRecordingResources = () => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (recTimerRef.current !== null) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
    setAudioLevels(Array(12).fill(1));
  };

  useEffect(() => {
    if (!open) {
      cancelRecordingRef.current = true;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      cleanupRecordingResources();
      setVoiceState('idle');
      setLiveVoiceActive(false);
      stopAudioPlayback();
    }
    return () => {
      cancelRecordingRef.current = true;
      cleanupRecordingResources();
      stopAudioPlayback();
    };
  }, [open]);

  const handleSpeakTurn = async (turnId: string, text: string) => {
    if (speakingTurnId === turnId) {
      stopAudioPlayback();
      return;
    }
    stopAudioPlayback();
    setVoiceError(null);

    const playDataUrl = (dataUrl: string) => {
      const el = new Audio(dataUrl);
      audioElRef.current = el;
      setSpeakingTurnId(turnId);
      el.onended = () => {
        if (audioElRef.current === el) {
          audioElRef.current = null;
          setSpeakingTurnId(null);
        }
      };
      el.onerror = () => {
        if (audioElRef.current === el) {
          audioElRef.current = null;
          setSpeakingTurnId(null);
        }
      };
      void el.play().catch(() => {
        setSpeakingTurnId(null);
      });
    };

    const cached = ttsCacheRef.current.get(turnId);
    if (cached) {
      playDataUrl(cached);
      return;
    }

    setLoadingSpeechTurnId(turnId);
    try {
      const resp = await authFetch('/api/ai/copilot/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, voiceName: 'Kore' }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || typeof data?.audioBase64 !== 'string') {
        if (resp.status === 429 && typeof window !== 'undefined' && 'speechSynthesis' in window) {
          const clean = text.replace(/[#*`_|>-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 700);
          if (clean) {
            const utter = new SpeechSynthesisUtterance(clean);
            utter.rate = 1.05;
            setSpeakingTurnId(turnId);
            utter.onend = () => setSpeakingTurnId(null);
            utter.onerror = () => setSpeakingTurnId(null);
            window.speechSynthesis.speak(utter);
            setVoiceError('Gemini TTS quota reached — using browser voice (0 quota).');
            return;
          }
        }
        throw new Error(
          typeof data?.error === 'string' ? data.error : `Voice playback failed (HTTP ${resp.status}).`
        );
      }
      const mime = typeof data.mimeType === 'string' ? data.mimeType : 'audio/wav';
      const dataUrl = `data:${mime};base64,${data.audioBase64}`;
      ttsCacheRef.current.set(turnId, dataUrl);
      playDataUrl(dataUrl);
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Unable to synthesize spoken reply.');
    } finally {
      setLoadingSpeechTurnId((prev) => (prev === turnId ? null : prev));
    }
  };

  const blobToBase64 = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const res = typeof reader.result === 'string' ? reader.result : '';
        const idx = res.indexOf(',');
        resolve(idx >= 0 ? res.slice(idx + 1) : res);
      };
      reader.onerror = () => reject(new Error('Failed to read recorded audio.'));
      reader.readAsDataURL(blob);
    });

  const handleStartVoiceRecording = async () => {
    if (voiceState !== 'idle' || isSending) return;
    if (!tierSpec.allowVoicePtt) {
      setTierUpgradeNotice('Push-to-Talk Voice Commands are available on Pro and Pro+ plans.');
      return;
    }
    setTierUpgradeNotice(null);
    setVoiceError(null);
    setLiveVoiceActive(false);
    stopAudioPlayback();

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setVoiceError('Voice recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      cancelRecordingRef.current = false;
      audioChunksRef.current = [];

      const candidateMimes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ];
      const chosenMime =
        candidateMimes.find((m) => typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(m)) ??
        '';

      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const wasCancelled = cancelRecordingRef.current;
        const mime = recorder.mimeType || chosenMime || 'audio/webm';
        const blob = new Blob(audioChunksRef.current, { type: mime });
        cleanupRecordingResources();

        if (wasCancelled) {
          setVoiceState('idle');
          return;
        }
        if (blob.size < 400) {
          setVoiceState('idle');
          setVoiceError('Recording was too short. Hold and speak your question clearly.');
          return;
        }

        setVoiceState('transcribing');
        try {
          const audioBase64 = await blobToBase64(blob);
          const resp = await authFetch('/api/ai/copilot/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              audioBase64,
              mimeType: mime,
              activeTicker,
            }),
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok || typeof data?.transcript !== 'string') {
            if (resp.status === 429) {
              const SR =
                (window as unknown as { SpeechRecognition?: new () => { lang: string; interimResults: boolean; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onerror: () => void; start: () => void }; webkitSpeechRecognition?: new () => { lang: string; interimResults: boolean; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onerror: () => void; start: () => void } }).SpeechRecognition ||
                (window as unknown as { webkitSpeechRecognition?: new () => { lang: string; interimResults: boolean; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onerror: () => void; start: () => void } }).webkitSpeechRecognition;
              if (SR) {
                setVoiceState('idle');
                setVoiceError('Gemini STT quota reached — listening via browser speech (0 quota)...');
                const rec = new SR();
                rec.lang = 'en-IN';
                rec.interimResults = false;
                rec.onresult = (ev) => {
                  const t = ev.results?.[0]?.[0]?.transcript?.trim() ?? '';
                  if (t) {
                    setVoiceError(null);
                    if (autoSendVoice) void sendPrompt(t, undefined, true);
                    else setInput((prev) => (prev.trim() ? `${prev.trim()} ${t}` : t));
                  }
                };
                rec.onerror = () => setVoiceError('Browser speech capture failed. Type your prompt or slash command.');
                rec.start();
                return;
              }
            }
            throw new Error(
              typeof data?.error === 'string' ? data.error : `Transcription failed (HTTP ${resp.status}).`
            );
          }
          const transcript = data.transcript.trim();
          setVoiceState('idle');
          if (!transcript) {
            setVoiceError('No speech detected. Try again.');
            return;
          }
          if (autoSendVoice) {
            void sendPrompt(transcript, undefined, true);
          } else {
            setInput((prev) => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript));
            window.setTimeout(() => textareaRef.current?.focus(), 30);
          }
        } catch (err) {
          setVoiceState('idle');
          setVoiceError(err instanceof Error ? err.message : 'Unable to transcribe voice command.');
        }
      };

      // Live Web Audio level meter (12 bars)
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 64;
          source.connect(analyser);
          const bins = new Uint8Array(analyser.frequencyBinCount);

          const pump = () => {
            if (!audioCtxRef.current) return;
            analyser.getByteFrequencyData(bins);
            const nextLevels: number[] = [];
            for (let b = 0; b < 12; b++) {
              const v = bins[b + 1] ?? 0;
              nextLevels.push(Math.min(7, Math.max(1, Math.round((v / 210) * 7))));
            }
            setAudioLevels(nextLevels);
            rafRef.current = window.requestAnimationFrame(pump);
          };
          rafRef.current = window.requestAnimationFrame(pump);
        }
      } catch {
        // Non-fatal: continue recording without live bars
      }

      setRecordingSeconds(0);
      recTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((sec) => {
          if (sec >= 44) {
            // Auto-stop at 45s to keep audio crisp & fast
            if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
              mediaRecorderRef.current.stop();
            }
            return 45;
          }
          return sec + 1;
        });
      }, 1000);

      recorder.start(250);
      setVoiceState('recording');
    } catch (err) {
      cleanupRecordingResources();
      setVoiceState('idle');
      const msg =
        err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')
          ? 'Microphone permission denied. Allow microphone access in your browser to use voice commands.'
          : err instanceof Error
          ? err.message
          : 'Could not access microphone.';
      setVoiceError(msg);
    }
  };

  const handleFinishVoiceRecording = () => {
    cancelRecordingRef.current = false;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleCancelVoiceRecording = () => {
    cancelRecordingRef.current = true;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      cleanupRecordingResources();
      setVoiceState('idle');
    }
  };

  useEffect(() => {
    if (!open) return;
    const onVoiceShortcut = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        if (voiceState === 'recording') {
          handleFinishVoiceRecording();
        } else if (voiceState === 'idle' && !isSending) {
          void handleStartVoiceRecording();
        }
      }
    };
    window.addEventListener('keydown', onVoiceShortcut);
    return () => window.removeEventListener('keydown', onVoiceShortcut);
  });

  const handleCopy = async (turnId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(turnId);
      window.setTimeout(() => setCopiedId((prev) => (prev === turnId ? null : prev)), 1800);
    } catch {
      // ignore clipboard permission error
    }
  };

  const applySlashCommand = (cmd: SlashCommandItem) => {
    setSlashForceOpen(false);
    const expanded = cmd.prompt(activeTicker);
    if (cmd.autoSend) {
      setInput('');
      void sendPrompt(expanded);
    } else {
      setInput(expanded);
      window.setTimeout(() => textareaRef.current?.focus(), 20);
    }
  };

  const sendPrompt = async (
    rawText: string,
    overrideBaseHistory?: ChatTurn[],
    fromVoice = false
  ) => {
    const text = rawText.trim();
    if (!text || isSending) return;
    setVoiceError(null);
    setTierUpgradeNotice(null);

    // Direct slash command auto-expansion when user presses Enter on exact /cmd
    const exactSlash = SLASH_COMMANDS.find((c) => c.cmd === text.toLowerCase());
    const finalPrompt = exactSlash ? exactSlash.prompt(activeTicker) : text;

    // Allow deterministic zero-quota fast-path commands & Local-Only mode even if daily AI cap is reached
    const looksLikeFastPath = localOnly || isLikelyZeroQuotaPrompt(finalPrompt);
    if (
      tierSpec.dailyAiLimit !== null &&
      dailyAiUsage >= tierSpec.dailyAiLimit &&
      !looksLikeFastPath
    ) {
      setTierUpgradeNotice(
        `${tierSpec.label} tier daily AI limit (${tierSpec.dailyAiLimit}/${tierSpec.dailyAiLimit}) reached. Enable Local (0 Quota) mode or use fast commands (/apex, /journal, /theta, /autopilot, /morning, /gfs, /size).`
      );
      return;
    }

    const baseHistory = overrideBaseHistory ?? messages;
    const userTurn: ChatTurn = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: finalPrompt,
      createdAtIso: new Date().toISOString(),
      isVoice: fromVoice,
    };
    const assistantId = `a_${Date.now() + 1}`;
    const placeholderAssistant: ChatTurn = {
      id: assistantId,
      role: 'assistant',
      content: '',
      createdAtIso: new Date().toISOString(),
      isStreaming: true,
      statusText: 'Routing query to live desk tools...',
      activeTools: [],
      depth: depthMode,
    };

    const nextHistory = [...baseHistory, userTurn];
    setMessages([...nextHistory, placeholderAssistant]);
    setInput('');
    setSlashForceOpen(false);
    setIsSending(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (hasBrokerCredentials(brokerConfig)) {
        headers['x-broker-id'] = brokerConfig.brokerName || 'FYERS';
        headers['x-broker-key'] = brokerConfig.apiKey.trim();
        headers['x-broker-token'] = brokerConfig.accessToken.trim();
      }

      const payloadMessages = nextHistory
        .filter((m) => !m.error)
        .slice(depthMode === 'deep' ? -10 : -6)
        .map((m) => ({ role: m.role, content: m.content }));

      const resp = await authFetch('/api/ai/copilot/stream', {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          messages: payloadMessages,
          depth: depthMode,
          webSearch,
          localOnly,
          context: includeContext ? context : { activeSection: context.activeSection },
        }),
      });

      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        const errMsg =
          typeof data?.error === 'string' && data.error.trim()
            ? data.error.trim()
            : `Desk Copilot returned HTTP ${resp.status}.`;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, isStreaming: false, statusText: undefined, content: errMsg, error: errMsg }
              : m
          )
        );
        return;
      }

      if (!resp.body) {
        throw new Error('Streaming response body unavailable.');
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      const processLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) return;
        const jsonStr = trimmed.slice(5).trim();
        if (!jsonStr) return;

        let evt: Record<string, unknown>;
        try {
          evt = JSON.parse(jsonStr) as Record<string, unknown>;
        } catch {
          return;
        }

        const evtType = evt.type;
        if (evtType === 'status' && typeof evt.text === 'string') {
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, statusText: evt.text as string } : m))
          );
        } else if (evtType === 'tool_start') {
          const toolName = String(evt.name ?? '');
          const label = String(evt.label ?? toolName);
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    statusText: label,
                    activeTools: [...(m.activeTools ?? []), { name: toolName, label, status: 'running' }],
                  }
                : m
            )
          );
        } else if (evtType === 'tool_done' && evt.tool && typeof evt.tool === 'object') {
          const doneTool = evt.tool as CopilotToolTrace;
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== assistantId) return m;
              const existing = m.activeTools ?? [];
              let updated = false;
              const nextTools = existing.map((t) => {
                if (!updated && t.name === doneTool.name && t.status === 'running') {
                  updated = true;
                  return {
                    name: doneTool.name,
                    label: doneTool.label,
                    status: 'done' as const,
                    summary: doneTool.summary,
                  };
                }
                return t;
              });
              if (!updated) {
                nextTools.push({
                  name: doneTool.name,
                  label: doneTool.label,
                  status: 'done',
                  summary: doneTool.summary,
                });
              }
              return { ...m, activeTools: nextTools };
            })
          );
        } else if (evtType === 'token' && typeof evt.text === 'string') {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? { ...m, statusText: undefined, content: m.content + (evt.text as string) }
                : m
            )
          );
        } else if (evtType === 'done' && evt.response && typeof evt.response === 'object') {
          const finalRes = evt.response as {
            reply?: string;
            toolsUsed?: CopilotToolTrace[];
            actions?: DeskCopilotAction[];
            cards?: CopilotStructuredCard[];
            citations?: CopilotCitation[];
            immediateAction?: DeskCopilotAction;
            fastPath?: boolean;
            cached?: boolean;
            quotaRescue?: boolean;
            modelUsed?: string;
            followUps?: string[];
            detectedTickers?: string[];
            depth?: DepthMode;
            latencyMs?: number;
          };
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    isStreaming: false,
                    statusText: undefined,
                    activeTools: undefined,
                    content: finalRes.reply ?? m.content,
                    toolsUsed: Array.isArray(finalRes.toolsUsed) ? finalRes.toolsUsed : [],
                    actions: Array.isArray(finalRes.actions) ? finalRes.actions : [],
                    cards: Array.isArray(finalRes.cards) ? finalRes.cards : undefined,
                    citations: Array.isArray(finalRes.citations) ? finalRes.citations : undefined,
                    followUps: Array.isArray(finalRes.followUps) ? finalRes.followUps : [],
                    detectedTickers: Array.isArray(finalRes.detectedTickers)
                      ? finalRes.detectedTickers
                      : [],
                    depth: finalRes.depth ?? m.depth,
                    latencyMs: finalRes.latencyMs,
                    fastPath: Boolean(finalRes.fastPath),
                    cached: Boolean(finalRes.cached),
                    quotaRescue: Boolean(finalRes.quotaRescue),
                    modelUsed: finalRes.modelUsed,
                  }
                : m
            )
          );
          if (!finalRes.fastPath && !finalRes.cached && !finalRes.quotaRescue) {
            setDailyAiUsage(incrementDailyAiUsage());
          }
          void refreshQuotaStatus();
          if (finalRes.immediateAction) {
            onExecuteAction(finalRes.immediateAction);
          }
          if (fromVoice && autoSpeakRef.current && finalRes.reply) {
            void handleSpeakTurn(assistantId, finalRes.reply);
          }
        } else if (evtType === 'error') {
          const errMsg = typeof evt.error === 'string' ? evt.error : 'AI Desk Copilot failed.';
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    isStreaming: false,
                    statusText: undefined,
                    content: errMsg,
                    error: errMsg,
                  }
                : m
            )
          );
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n');
        buffer = parts.pop() ?? '';
        for (const line of parts) {
          processLine(line);
        }
      }
      if (buffer.trim()) processLine(buffer);

      // Ensure streaming flag cleared even if stream closed cleanly after tokens
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId && m.isStreaming
            ? { ...m, isStreaming: false, statusText: undefined }
            : m
        )
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      const errMsg =
        err instanceof Error ? err.message : 'Unable to reach AI Desk Copilot endpoint.';
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? { ...m, isStreaming: false, statusText: undefined, content: errMsg, error: errMsg }
            : m
        )
      );
    } finally {
      abortRef.current = null;
      setIsSending(false);
    }
  };

  const handleRegenerateLast = () => {
    if (isSending || messages.length < 2) return;
    let lastUserIdx = -1;
    for (let idx = messages.length - 1; idx >= 0; idx--) {
      if (messages[idx].role === 'user') {
        lastUserIdx = idx;
        break;
      }
    }
    if (lastUserIdx === -1) return;
    const promptToRetry = messages[lastUserIdx].content;
    const historyBefore = messages.slice(0, lastUserIdx);
    void sendPrompt(promptToRetry, historyBefore);
  };

  if (!open) return null;

  const sectionLabel = SECTION_LABELS[context.activeSection] ?? context.activeSection;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="VectorEdge Desk AI Copilot"
      data-testid="desk-copilot-drawer"
    >
      {/* Subtle backdrop */}
      <div
        onClick={onClose}
        className="fixed inset-0 bg-black/45 backdrop-blur-[2px] transition-opacity"
        aria-hidden="true"
      />

      {/* Docked / Expandable Slide-Over Panel */}
      <aside
        className={`relative z-10 w-full h-full bg-nv-surface border-l border-nv-border flex flex-col shadow-2xl transition-[max-width] duration-200 ${
          isExpanded ? 'max-w-[760px]' : 'max-w-[480px]'
        }`}
      >
        {/* Header */}
        <div className="h-[54px] px-3.5 border-b border-nv-border flex items-center justify-between gap-2 shrink-0 bg-nv-chrome/90">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-nv-primary text-nv-on-primary flex items-center justify-center shrink-0">
              <Sparkles className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-[13px] font-semibold text-nv-ink tracking-[-0.01em] truncate">
                  Desk Copilot
                </span>
                {/* Interactive SaaS Tier Selector (Free / Pro / Pro+) */}
                <button
                  type="button"
                  onClick={() => {
                    const order: CopilotSaasTier[] = ['free', 'pro', 'pro_plus'];
                    const next = order[(order.indexOf(saasTier) + 1) % order.length];
                    setSaasTier(next);
                    setTierUpgradeNotice(null);
                  }}
                  title="Click to preview Free / Pro / Pro+ tier limits & gating"
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[11px] font-semibold border cursor-pointer transition-colors ${
                    saasTier === 'pro_plus'
                      ? 'bg-amber-500/15 text-nv-warn border-amber-500/35'
                      : saasTier === 'pro'
                      ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/35'
                      : 'bg-nv-surface text-nv-ink-muted border-nv-border'
                  }`}
                >
                  <Crown className="w-2.5 h-2.5" />
                  <span>
                    {tierSpec.label}
                    {tierSpec.dailyAiLimit !== null
                      ? ` · ${dailyAiUsage}/${tierSpec.dailyAiLimit}`
                      : ' · ∞'}
                  </span>
                </button>
              </div>
              <div className="text-[11px] font-mono text-nv-ink-subtle truncate">
                19 Engines · F&amp;O · Tech · Web · Voice
              </div>
            </div>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setShowThreadsPanel((v) => !v);
                setShowNotesPanel(false);
              }}
              title="Saved conversation threads"
              aria-label="Open saved threads"
              className={`inline-flex items-center gap-1 h-7 px-1.5 rounded-md text-[11px] transition-colors cursor-pointer ${
                showThreadsPanel
                  ? 'bg-nv-primary text-nv-on-primary'
                  : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span className="font-mono text-[11px]">{threads.length}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowNotesPanel((v) => !v);
                setShowThreadsPanel(false);
              }}
              title="Pinned research notes"
              aria-label="Open pinned notes"
              className={`inline-flex items-center gap-1 h-7 px-1.5 rounded-md text-[11px] transition-colors cursor-pointer ${
                showNotesPanel
                  ? 'bg-nv-primary text-nv-on-primary'
                  : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
              }`}
            >
              <Pin className="w-3.5 h-3.5" />
              {pinnedNotes.length > 0 && (
                <span className="font-mono text-[11px]">{pinnedNotes.length}</span>
              )}
            </button>
            <button
              type="button"
              onClick={handleNewThread}
              title="Start new thread"
              aria-label="New conversation thread"
              className="inline-flex items-center justify-center w-7 h-7 rounded-md text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setIsExpanded((v) => !v)}
              title={isExpanded ? 'Dock narrow drawer' : 'Expand wide research view'}
              aria-label={isExpanded ? 'Collapse drawer width' : 'Expand drawer width'}
              className="hidden md:inline-flex items-center justify-center w-7 h-7 rounded-md text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover transition-colors cursor-pointer"
            >
              {isExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Ask Desk drawer"
              className="inline-flex items-center justify-center w-7 h-7 rounded-md text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Active Context, Live Voice & Depth Mode Strip */}
        <div className="px-3.5 py-2 border-b border-nv-border/80 bg-nv-surface-2/60 flex items-center justify-between gap-2 text-[11px] shrink-0">
          <div className="flex items-center gap-1.5 min-w-0 truncate">
            {includeContext ? (
              <button
                type="button"
                onClick={() => setIncludeContext(false)}
                title="Click to detach active screen context"
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-nv-surface border border-nv-border hover:border-nv-border-strong text-nv-ink-2 font-mono text-[11px] truncate cursor-pointer"
              >
                {activeTicker && (
                  <>
                    <span className="font-semibold text-nv-ink">{activeTicker}</span>
                    <span className="text-nv-ink-subtle">·</span>
                  </>
                )}
                <span className="truncate">{sectionLabel}</span>
                {context.watchlistTickers && context.watchlistTickers.length > 0 && (
                  <>
                    <span className="text-nv-ink-subtle">·</span>
                    <span>{context.watchlistTickers.length}w</span>
                  </>
                )}
                <X className="w-2.5 h-2.5 text-nv-ink-subtle shrink-0" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setIncludeContext(true)}
                className="text-[11px] text-nv-ink-subtle hover:text-nv-ink font-mono cursor-pointer"
              >
                + Attach {activeTicker ? `${activeTicker} · ` : ''}
                {sectionLabel}
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {/* Real-time Gemini 4 Live Voice Toggle */}
            <button
              type="button"
              onClick={() => {
                if (!tierSpec.allowLiveVoice) {
                  setTierUpgradeNotice('Hands-free Real-Time Live Voice Desk requires Pro+ tier.');
                  return;
                }
                setTierUpgradeNotice(null);
                stopAudioPlayback();
                setLiveVoiceActive((v) => !v);
              }}
              aria-pressed={liveVoiceActive}
              title="Start real-time hands-free two-way voice desk (Gemini 4 Live)"
              className={`inline-flex items-center gap-1 h-6 px-2 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer ${
                liveVoiceActive
                  ? 'bg-nv-positive text-white border-nv-positive'
                  : 'bg-nv-surface text-nv-ink-muted hover:text-nv-ink border-nv-border'
              }`}
            >
              <Radio className={`w-3 h-3 ${liveVoiceActive ? 'animate-pulse' : ''}`} />
              <span>Live</span>
            </button>

            {/* Auto-Speak Voice Reply Toggle */}
            <button
              type="button"
              onClick={() => {
                setAutoSpeakReplies((v) => {
                  const next = !v;
                  if (!next) stopAudioPlayback();
                  return next;
                });
              }}
              aria-pressed={autoSpeakReplies}
              title={
                autoSpeakReplies
                  ? 'Auto-speak ON: voice answers are read aloud automatically'
                  : 'Enable hands-free spoken replies for push-to-talk voice'
              }
              className={`inline-flex items-center gap-1 h-6 px-1.5 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer ${
                autoSpeakReplies
                  ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/40'
                  : 'bg-nv-surface text-nv-ink-muted hover:text-nv-ink border-nv-border'
              }`}
            >
              {autoSpeakReplies ? <Volume2 className="w-3 h-3" /> : <VolumeX className="w-3 h-3" />}
            </button>

            {/* Google Search Grounding Toggle (explicit only — never forces grounding on deep local questions) */}
            <button
              type="button"
              onClick={() => setWebSearch((v) => !v)}
              aria-pressed={webSearch}
              disabled={localOnly}
              title={
                webSearch
                  ? 'Google Search web grounding ON (uses extra search quota)'
                  : 'Enable live Google Search web grounding for breaking news & circulars'
              }
              className={`inline-flex items-center gap-1 h-6 px-2 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-40 ${
                webSearch && !localOnly
                  ? 'bg-nv-accent/12 text-nv-accent border-nv-accent/35'
                  : 'bg-nv-surface text-nv-ink-muted hover:text-nv-ink border-nv-border'
              }`}
            >
              <Globe className="w-3 h-3" />
              <span>Web</span>
            </button>

            {/* Local-Only (0 Quota) Toggle */}
            <button
              type="button"
              onClick={() => {
                setLocalOnly((v) => {
                  const next = !v;
                  saveCopilotLocalOnly(next);
                  return next;
                });
              }}
              aria-pressed={localOnly}
              title="Quota-Saver Local-Only mode: answers purely from live VectorEdge engines & SQLite (0 Gemini API calls)"
              className={`inline-flex items-center gap-1 h-6 px-2 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer ${
                localOnly
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-600/40 dark:border-emerald-500/40'
                  : 'bg-nv-surface text-nv-ink-muted hover:text-nv-ink border-nv-border'
              }`}
            >
              <Zap className="w-3 h-3" />
              <span>0Q</span>
            </button>

            {/* Quick vs Deep Desk Depth Selector */}
            <div
              role="group"
              aria-label="Analysis depth mode"
              className="inline-flex items-center p-0.5 rounded-md bg-nv-surface border border-nv-border shrink-0"
            >
              <button
                type="button"
                onClick={() => setDepthMode('quick')}
                aria-pressed={depthMode === 'quick'}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                  depthMode === 'quick'
                    ? 'bg-nv-primary text-nv-on-primary'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                <Zap className="w-2.5 h-2.5" />
                <span>Quick</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!tierSpec.allowDeepDesk) {
                    setTierUpgradeNotice('Deep Desk multi-engine synthesis requires Pro+ tier.');
                    return;
                  }
                  setTierUpgradeNotice(null);
                  setDepthMode('deep');
                }}
                aria-pressed={depthMode === 'deep'}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                  depthMode === 'deep'
                    ? 'bg-nv-primary text-nv-on-primary'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                <Sparkles className="w-2.5 h-2.5" />
                <span>Deep</span>
              </button>
            </div>
          </div>
        </div>

        {/* Compact Quota & Model Health Strip */}
        {quotaStatus && (
          <div className="px-3.5 py-1 border-b border-nv-border/60 bg-nv-canvas/60 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-nv-ink-muted shrink-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold text-nv-ink-2">
                {localOnly
                  ? 'Local-Only (0 Quota)'
                  : !quotaStatus.configured
                  ? 'No Key · Local Mode'
                  : depthMode === 'deep'
                  ? '4-hydrogen → 3.5-lite'
                  : '3.5-lite → 3.1-lite'}
              </span>
              {quotaStatus.models
                .filter((m) => m.cooledDown)
                .map((m) => (
                  <span
                    key={m.model}
                    className="px-1.5 py-0.5 rounded border border-amber-600/35 dark:border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200"
                    title="Model paused after HTTP 429"
                  >
                    {m.model.replace('gemini-', '')} paused {m.retryInSec >= 60 ? `${Math.ceil(m.retryInSec / 60)}m` : `${m.retryInSec}s`}
                  </span>
                ))}
            </div>
            <span>
              {quotaStatus.stats.cacheHits + quotaStatus.stats.fastPathHits + quotaStatus.stats.localOnlyHits} saved ·{' '}
              {quotaStatus.stats.geminiCalls} API
            </span>
          </div>
        )}

        {/* Real-Time Gemini 4 Live Voice Panel */}
        <DeskCopilotLiveVoice
          active={liveVoiceActive}
          context={context}
          onStop={() => setLiveVoiceActive(false)}
          onExecuteAction={onExecuteAction}
          onTranscriptTurn={(userText, assistantText) => {
            const now = new Date().toISOString();
            setMessages((prev) => [
              ...prev,
              {
                id: `lv_u_${Date.now()}`,
                role: 'user',
                content: userText,
                createdAtIso: now,
                isVoice: true,
              },
              {
                id: `lv_a_${Date.now() + 1}`,
                role: 'assistant',
                content: assistantText,
                createdAtIso: now,
                modelUsed: 'gemini-4-live',
              },
            ]);
          }}
        />

        {/* Tier Gating / Upgrade Notice */}
        {tierUpgradeNotice && (
          <div className="px-3.5 py-2 border-b border-amber-500/30 bg-amber-500/10 flex items-center justify-between gap-2 text-[11px] text-nv-warn shrink-0">
            <span className="leading-snug">{tierUpgradeNotice}</span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setSaasTier('pro_plus');
                  setTierUpgradeNotice(null);
                }}
                className="px-2 py-0.5 rounded bg-amber-500 text-black font-semibold text-[11px] cursor-pointer"
              >
                Switch Pro+
              </button>
              <button
                type="button"
                onClick={() => setTierUpgradeNotice(null)}
                aria-label="Dismiss notice"
                className="p-0.5 hover:opacity-80 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}

        {/* Saved Threads Panel */}
        {showThreadsPanel && (
          <div className="px-3.5 py-2.5 border-b border-nv-border bg-nv-bg/85 max-h-[220px] overflow-y-auto space-y-1.5 shrink-0">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-subtle">
                Saved Desk Threads ({threads.length})
              </span>
              <button
                type="button"
                onClick={handleNewThread}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-nv-positive hover:underline cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                <span>New Thread</span>
              </button>
            </div>
            {threads.map((th) => {
              const isCurrent = th.id === activeThread?.id;
              return (
                <div
                  key={th.id}
                  className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-xs ${
                    isCurrent
                      ? 'bg-nv-surface border-nv-primary/50 text-nv-ink'
                      : 'bg-nv-surface/40 border-nv-border/70 text-nv-ink-2 hover:bg-nv-surface-hover'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActiveThreadId(th.id);
                      setShowThreadsPanel(false);
                    }}
                    className="flex-1 text-left truncate cursor-pointer"
                  >
                    <div className="font-medium truncate">{th.title}</div>
                    <div className="text-[11px] font-mono text-nv-ink-subtle">
                      {th.messages.length} msgs
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteThread(th.id)}
                    aria-label="Delete thread"
                    className="p-1 text-nv-ink-subtle hover:text-nv-negative cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Pinned Desk Research Notes Panel */}
        {showNotesPanel && (
          <div className="px-3.5 py-2.5 border-b border-nv-border bg-nv-bg/85 max-h-[240px] overflow-y-auto space-y-1.5 shrink-0">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-subtle">
                Pinned Desk Notes ({pinnedNotes.length})
              </span>
              <button
                type="button"
                onClick={() => setShowNotesPanel(false)}
                className="text-[11px] text-nv-ink-subtle hover:text-nv-ink cursor-pointer"
              >
                Close
              </button>
            </div>
            {pinnedNotes.length === 0 ? (
              <div className="text-[11px] text-nv-ink-subtle py-2">
                Click the Pin icon on any Copilot insight to save it here or export as Markdown.
              </div>
            ) : (
              pinnedNotes.map((note) => (
                <div
                  key={note.id}
                  className="rounded-lg border border-nv-border bg-nv-surface/70 p-2 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {note.ticker && (
                        <span className="px-1.5 py-0.5 rounded bg-nv-surface-2 font-mono text-[11px] font-bold text-nv-ink">
                          {note.ticker}
                        </span>
                      )}
                      <span className="text-[11px] font-medium text-nv-ink truncate">
                        {note.title}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          exportMarkdownBrief(note.ticker || 'desk_note', note.content)
                        }
                        title="Export Markdown brief"
                        className="p-1 text-nv-ink-subtle hover:text-nv-ink cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteNote(note.id)}
                        title="Delete pinned note"
                        className="p-1 text-nv-ink-subtle hover:text-nv-negative cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  <div className="text-[11px] text-nv-ink-muted line-clamp-2">{note.content}</div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Chat Messages Feed */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          {messages.length === 0 ? (
            <div className="space-y-4 pt-1">
              <div className="rounded-xl border border-nv-border bg-nv-surface-2/50 p-3.5 space-y-1.5">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-nv-ink">
                  <Bot className="w-4 h-4 text-nv-ink-muted" />
                  <span>Institutional Desk Copilot · Live Grounded</span>
                </div>
                <p className="text-xs leading-relaxed text-nv-ink-muted">
                  Streams live analysis directly from your Nifty 500 quotes, Altron 15m ORB scanner,
                  DCF/SOTP & forensics, Nifty 500 factor backtester, MF overlap/XIRR, filings/Reg-30,
                  FII/DII flows, and active portfolio. Type{' '}
                  <code className="px-1 py-0.5 rounded bg-nv-surface border border-nv-border font-mono text-[11px] text-nv-ink">
                    /
                  </code>{' '}
                  for instant desk commands (simple lookups use 0 AI quota).
                </p>
                <div className="grid grid-cols-2 gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => void sendPrompt('/morning')}
                    className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg bg-nv-primary text-nv-on-primary hover:bg-nv-primary-hover text-[11px] font-semibold transition-colors cursor-pointer"
                  >
                    <Sunrise className="w-3.5 h-3.5 shrink-0" />
                    <span>Morning Brief</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void sendPrompt('09:30 ORB ready check')}
                    className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg border border-nv-border bg-nv-surface hover:bg-nv-surface-hover text-nv-ink text-[11px] font-semibold transition-colors cursor-pointer"
                  >
                    <Activity className="w-3.5 h-3.5 text-nv-positive shrink-0" />
                    <span>09:30 ORB Check</span>
                  </button>
                </div>
              </div>

              {/* Quick Command Pills */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-subtle px-0.5">
                  Instant Desk Commands
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {SLASH_COMMANDS.slice(0, 6).map((c) => (
                    <button
                      key={c.cmd}
                      type="button"
                      onClick={() => applySlashCommand(c)}
                      title={c.desc}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-nv-border bg-nv-surface hover:bg-nv-surface-hover hover:border-nv-border-strong text-[11px] font-mono text-nv-ink-2 hover:text-nv-ink transition-colors cursor-pointer"
                    >
                      <span className="text-nv-positive font-semibold">{c.cmd}</span>
                      <span className="font-sans text-nv-ink-muted">{c.title}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Contextual Starter Prompts */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-subtle px-0.5">
                  Suggested for {sectionLabel}
                </div>
                <div className="grid grid-cols-1 gap-1.5">
                  {starterPrompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void sendPrompt(prompt)}
                      className="w-full text-left px-3 py-2.5 rounded-lg border border-nv-border bg-nv-surface hover:bg-nv-surface-hover hover:border-nv-border-strong transition-colors flex items-center justify-between gap-2 group cursor-pointer"
                    >
                      <span className="text-[12px] text-nv-ink-2 group-hover:text-nv-ink leading-snug">
                        {prompt}
                      </span>
                      <ArrowUpRight className="w-3.5 h-3.5 text-nv-ink-subtle group-hover:text-nv-ink shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            messages.map((turn, turnIdx) => {
              const isUser = turn.role === 'user';
              const isLatest = turnIdx === messages.length - 1;

              return (
                <div
                  key={turn.id}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                >
                  {isUser ? (
                    <div className="max-w-[86%] rounded-xl rounded-tr-sm px-3.5 py-2.5 bg-nv-primary text-nv-on-primary text-[13px] leading-relaxed whitespace-pre-wrap">
                      {turn.isVoice && (
                        <div className="inline-flex items-center gap-1 text-[11px] font-mono uppercase tracking-wider opacity-75 mb-1 mr-2">
                          <Mic className="w-2.5 h-2.5" />
                          <span>Voice</span>
                        </div>
                      )}
                      <div>{turn.content}</div>
                    </div>
                  ) : (
                    <div
                      className={`w-full rounded-xl border px-3.5 py-3 space-y-2.5 ${
                        turn.error
                          ? 'bg-nv-negative/10 border-nv-negative/35 text-nv-negative'
                          : 'bg-nv-surface-2/60 border-nv-border text-nv-ink-2'
                      }`}
                    >
                      {/* Live Streaming Tool Execution Progress */}
                      {turn.isStreaming && turn.activeTools && turn.activeTools.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pb-1.5 border-b border-nv-border/70">
                          {turn.activeTools.map((step, idx) => (
                            <span
                              key={`${step.name}_${idx}`}
                              title={step.summary ?? step.label}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-nv-surface border border-nv-border text-[11px] font-mono text-nv-ink-muted"
                            >
                              {step.status === 'running' ? (
                                <Loader2 className="w-2.5 h-2.5 animate-spin text-nv-ink shrink-0" />
                              ) : (
                                <Check className="w-2.5 h-2.5 text-nv-positive shrink-0" />
                              )}
                              <span>{step.label}</span>
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Completed Tool Execution Traces + Zero-Quota / Cache / Rescue Badges */}
                      {!turn.isStreaming &&
                        ((turn.toolsUsed && turn.toolsUsed.length > 0) || turn.fastPath || turn.cached || turn.quotaRescue) && (
                          <div className="flex flex-wrap items-center justify-between gap-1.5 pb-1.5 border-b border-nv-border/70">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {turn.fastPath && !turn.quotaRescue && (
                                <span
                                  title="Answered deterministically by local desk engines — 0 Gemini API quota consumed"
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-nv-positive/12 border border-nv-positive/30 text-[11px] font-mono font-semibold text-nv-positive"
                                >
                                  <Zap className="w-2.5 h-2.5 shrink-0" />
                                  <span>0 Quota</span>
                                </span>
                              )}
                              {turn.cached && (
                                <span
                                  title="Served from TTL response cache — 0 Gemini API quota consumed"
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/12 border border-sky-600/30 dark:border-sky-400/35 text-[11px] font-mono font-semibold text-sky-700 dark:text-sky-300"
                                >
                                  <Zap className="w-2.5 h-2.5 shrink-0" />
                                  <span>Cached</span>
                                </span>
                              )}
                              {turn.quotaRescue && (
                                <span
                                  title="Gemini quota reached — answered with live local VectorEdge data"
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/12 border border-amber-600/30 dark:border-amber-400/35 text-[11px] font-mono font-semibold text-amber-800 dark:text-amber-200"
                                >
                                  <Zap className="w-2.5 h-2.5 shrink-0" />
                                  <span>Quota Rescue</span>
                                </span>
                              )}
                              {(turn.toolsUsed ?? []).map((tool, idx) => (
                                <span
                                  key={`${tool.name}_${idx}`}
                                  title={tool.summary}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-nv-surface border border-nv-border text-[11px] font-mono text-nv-ink-muted"
                                >
                                  <Wrench className="w-2.5 h-2.5 text-nv-positive shrink-0" />
                                  <span>{tool.label}</span>
                                </span>
                              ))}
                            </div>
                            {typeof turn.latencyMs === 'number' && (
                              <span className="font-mono text-[11px] text-nv-ink-subtle shrink-0">
                                {turn.latencyMs < 1000
                                  ? `${turn.latencyMs}ms`
                                  : `${(turn.latencyMs / 1000).toFixed(1)}s`}
                              </span>
                            )}
                          </div>
                        )}

                      {/* Streaming Status When No Tokens Yet */}
                      {turn.isStreaming && !turn.content && (
                        <div className="flex items-center gap-2 text-[12px] text-nv-ink-muted py-0.5">
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-nv-ink shrink-0" />
                          <span>{turn.statusText || 'Querying live desk engines...'}</span>
                        </div>
                      )}

                      {/* Answer Content */}
                      {turn.error ? (
                        <div className="text-[12px] leading-relaxed">{turn.error}</div>
                      ) : turn.content ? (
                        <div>
                          <SafeMarkdownBlock
                            content={turn.content}
                            clickableTickers={
                              turn.detectedTickers && turn.detectedTickers.length > 0
                                ? new Set(turn.detectedTickers.map((t) => t.toUpperCase()))
                                : undefined
                            }
                            onInspectTicker={(sym) =>
                              onExecuteAction({
                                type: 'INSPECT_STOCK',
                                label: `Inspect ${sym}`,
                                ticker: sym,
                              })
                            }
                          />
                          {turn.isStreaming && (
                            <span
                              aria-hidden="true"
                              className="inline-block w-1.5 h-3.5 ml-0.5 align-middle bg-nv-ink animate-pulse rounded-xs"
                            />
                          )}
                        </div>
                      ) : null}

                      {/* Rich Inline Desk Cards (Snapshots, Trade Tickets, Option Chain, Portfolio Audit, Backtest, Morning Brief) */}
                      {!turn.isStreaming && !turn.error && turn.cards && turn.cards.length > 0 && (
                        <DeskCopilotCards cards={turn.cards} onExecuteAction={onExecuteAction} />
                      )}

                      {/* Verified Google Search Grounding Citations */}
                      {!turn.isStreaming && !turn.error && turn.citations && turn.citations.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <span className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-subtle mr-0.5 inline-flex items-center gap-1">
                            <Globe className="w-2.5 h-2.5 text-nv-accent" />
                            <span>Web:</span>
                          </span>
                          {turn.citations.slice(0, 5).map((cite, cIdx) => (
                            <a
                              key={`${cite.uri}_${cIdx}`}
                              href={cite.uri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-nv-bg/70 hover:bg-nv-surface-hover border border-nv-border text-[11px] text-nv-accent hover:underline max-w-[190px]"
                              title={cite.uri}
                            >
                              <span className="truncate">{cite.title}</span>
                              <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                            </a>
                          ))}
                        </div>
                      )}

                      {/* Clickable Detected Tickers Strip */}
                      {!turn.isStreaming &&
                        turn.detectedTickers &&
                        turn.detectedTickers.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1 pt-1">
                            <span className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-subtle mr-1">
                              Tickers:
                            </span>
                            {turn.detectedTickers.map((sym) => (
                              <button
                                key={sym}
                                type="button"
                                onClick={() =>
                                  onExecuteAction({
                                    type: 'INSPECT_STOCK',
                                    label: `Inspect ${sym}`,
                                    ticker: sym,
                                  })
                                }
                                title={`Inspect ${sym}`}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-nv-bg/70 hover:bg-nv-surface-hover border border-nv-border text-[11px] font-mono font-semibold text-nv-ink transition-colors cursor-pointer"
                              >
                                <span>{sym}</span>
                                <ArrowUpRight className="w-2.5 h-2.5 text-nv-ink-subtle" />
                              </button>
                            ))}
                          </div>
                        )}

                      {/* 1-Click Terminal Actions + Copy/Regenerate Toolbar */}
                      {!turn.isStreaming && !turn.error && (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-nv-border/70">
                          <div className="flex flex-wrap gap-1.5">
                            {(turn.actions ?? []).map((action, idx) => {
                              const isPrimaryAction = action.type === 'PUSH_WATCHLIST_TO_CHARTS';
                              return (
                                <button
                                  key={`${action.type}_${idx}`}
                                  type="button"
                                  onClick={() => onExecuteAction(action)}
                                  className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border text-[11px] font-medium transition-colors cursor-pointer ${
                                    isPrimaryAction
                                      ? 'bg-nv-primary text-nv-on-primary border-nv-primary hover:bg-nv-primary-hover'
                                      : 'bg-nv-surface hover:bg-nv-surface-hover border-nv-border hover:border-nv-border-strong text-nv-ink'
                                  }`}
                                >
                                  {getActionIcon(action.type)}
                                  <span>{action.label}</span>
                                  <ArrowUpRight className="w-3 h-3 opacity-70" />
                                </button>
                              );
                            })}
                          </div>

                          <div className="flex items-center gap-1 ml-auto">
                            <button
                              type="button"
                              onClick={() => void handleSpeakTurn(turn.id, turn.content)}
                              disabled={loadingSpeechTurnId === turn.id}
                              title={
                                speakingTurnId === turn.id
                                  ? 'Stop audio playback'
                                  : 'Listen to spoken readout'
                              }
                              aria-label={
                                speakingTurnId === turn.id
                                  ? 'Stop audio playback'
                                  : 'Listen to spoken readout'
                              }
                              className={`inline-flex items-center gap-1 h-6 px-1.5 rounded text-[11px] transition-colors cursor-pointer ${
                                speakingTurnId === turn.id
                                  ? 'text-nv-positive bg-nv-positive/12'
                                  : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
                              }`}
                            >
                              {loadingSpeechTurnId === turn.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : speakingTurnId === turn.id ? (
                                <>
                                  <VolumeX className="w-3 h-3" />
                                  <span>Stop</span>
                                </>
                              ) : (
                                <Volume2 className="w-3 h-3" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePinTurn(turn)}
                              title="Pin insight to Desk Notes"
                              aria-label="Pin insight to Desk Notes"
                              className={`inline-flex items-center gap-1 h-6 px-1.5 rounded text-[11px] transition-colors cursor-pointer ${
                                pinnedToastId === turn.id
                                  ? 'text-nv-positive bg-nv-positive/12'
                                  : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
                              }`}
                            >
                              {pinnedToastId === turn.id ? (
                                <>
                                  <Check className="w-3 h-3" />
                                  <span>Pinned</span>
                                </>
                              ) : (
                                <Pin className="w-3 h-3" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                exportMarkdownBrief(
                                  turn.detectedTickers?.[0] || 'desk_brief',
                                  turn.content
                                )
                              }
                              title="Export response as Markdown (.md)"
                              aria-label="Export response as Markdown"
                              className="inline-flex items-center justify-center w-6 h-6 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover transition-colors cursor-pointer"
                            >
                              <Download className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopy(turn.id, turn.content)}
                              title="Copy response markdown"
                              aria-label="Copy response"
                              className="inline-flex items-center gap-1 h-6 px-1.5 rounded text-[11px] text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover transition-colors cursor-pointer"
                            >
                              {copiedId === turn.id ? (
                                <>
                                  <Check className="w-3 h-3 text-nv-positive" />
                                  <span className="text-nv-positive">Copied</span>
                                </>
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                            {isLatest && !isSending && (
                              <button
                                type="button"
                                onClick={handleRegenerateLast}
                                title="Regenerate response with fresh live data"
                                aria-label="Regenerate response"
                                className="inline-flex items-center justify-center w-6 h-6 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover transition-colors cursor-pointer"
                              >
                                <RefreshCw className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Error Retry Button */}
                      {turn.error && isLatest && !isSending && (
                        <div className="pt-1">
                          <button
                            type="button"
                            onClick={handleRegenerateLast}
                            className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-nv-surface border border-nv-border text-[11px] font-medium text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>Retry</span>
                          </button>
                        </div>
                      )}

                      {/* Follow-Up Prompt Chips */}
                      {isLatest &&
                        !turn.isStreaming &&
                        turn.followUps &&
                        turn.followUps.length > 0 &&
                        !isSending && (
                          <div className="pt-1 flex flex-wrap gap-1.5">
                            {turn.followUps.map((fq) => (
                              <button
                                key={fq}
                                type="button"
                                onClick={() => void sendPrompt(fq)}
                                className="text-left px-2.5 py-1 rounded-md border border-nv-border/80 bg-nv-bg/40 hover:bg-nv-surface-hover text-[11px] text-nv-ink-muted hover:text-nv-ink transition-colors cursor-pointer"
                              >
                                {fq}
                              </button>
                            ))}
                          </div>
                        )}
                    </div>
                  )}
                </div>
              );
            })
          )}

          <div ref={scrollEndRef} />
        </div>

        {/* Composer + Slash Command Popover */}
        <div className="relative p-3 border-t border-nv-border bg-nv-chrome/90 shrink-0 space-y-2">
          {showSlashMenu && (
            <div
              role="listbox"
              aria-label="Desk Copilot slash commands"
              className="absolute bottom-full left-3 right-3 mb-1.5 rounded-xl border border-nv-border bg-nv-surface shadow-2xl overflow-hidden z-20"
            >
              <div className="px-3 py-1.5 border-b border-nv-border bg-nv-surface-2/80 text-[11px] font-mono uppercase tracking-wider text-nv-ink-subtle flex items-center justify-between">
                <span>Desk Slash Commands</span>
                <span>↑↓ Navigate · Enter Select</span>
              </div>
              <div className="max-h-[250px] overflow-y-auto py-1">
                {filteredSlashCommands.map((c, idx) => (
                  <button
                    key={c.cmd}
                    type="button"
                    role="option"
                    aria-selected={idx === slashIndex}
                    onMouseEnter={() => setSlashIndex(idx)}
                    onClick={() => applySlashCommand(c)}
                    className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      idx === slashIndex ? 'bg-nv-surface-hover' : 'hover:bg-nv-surface-hover/60'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-nv-positive">
                          {c.cmd}
                        </span>
                        <span className="text-xs font-medium text-nv-ink truncate">
                          {c.title}
                        </span>
                      </div>
                      <div className="text-[11px] text-nv-ink-subtle truncate">{c.desc}</div>
                    </div>
                    <span className="text-[11px] font-mono text-nv-ink-subtle shrink-0">
                      {c.autoSend ? 'Run' : 'Fill'}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {voiceError && (
            <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-nv-negative/10 border border-nv-negative/30 text-[11px] text-nv-negative">
              <span className="truncate">{voiceError}</span>
              <button
                type="button"
                onClick={() => setVoiceError(null)}
                aria-label="Dismiss voice error"
                className="shrink-0 hover:opacity-80 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {voiceState === 'recording' ? (
            <div
              data-testid="desk-copilot-voice-bar"
              className="rounded-xl border border-nv-negative/45 bg-nv-surface px-3 py-2.5 flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="relative flex h-2.5 w-2.5 shrink-0">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-nv-negative opacity-75" />
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-nv-negative" />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-nv-ink flex items-center gap-2">
                    <span>Listening...</span>
                    <span className="font-mono text-[11px] text-nv-negative">
                      {Math.floor(recordingSeconds / 60)}:
                      {String(recordingSeconds % 60).padStart(2, '0')}
                    </span>
                  </div>
                  <div className="text-[11px] text-nv-ink-subtle truncate">
                    Speak your question or ticker command (e.g. &ldquo;Check RELIANCE Altron&rdquo;)
                  </div>
                </div>
              </div>

              {/* Live 12-Bar Audio Waveform Meter */}
              <div
                aria-hidden="true"
                className="hidden sm:flex items-center gap-0.5 h-7 px-1 shrink-0"
              >
                {audioLevels.map((lvl, idx) => {
                  const heightClass = [
                    'h-1',
                    'h-1.5',
                    'h-2.5',
                    'h-3.5',
                    'h-4',
                    'h-5',
                    'h-6',
                    'h-7',
                  ][lvl] ?? 'h-1.5';
                  return (
                    <span
                      key={idx}
                      className={`w-1 rounded-full bg-nv-positive transition-all duration-75 ${heightClass}`}
                    />
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleCancelVoiceRecording}
                  title="Cancel voice recording"
                  aria-label="Cancel voice recording"
                  className="inline-flex items-center justify-center h-8 px-2.5 rounded-lg border border-nv-border bg-nv-surface-2 hover:bg-nv-surface-hover text-[11px] font-medium text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleFinishVoiceRecording}
                  data-testid="desk-copilot-voice-done-btn"
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-nv-primary text-nv-on-primary hover:bg-nv-primary-hover text-xs font-semibold cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{autoSendVoice ? 'Ask' : 'Transcribe'}</span>
                </button>
              </div>
            </div>
          ) : voiceState === 'transcribing' ? (
            <div className="rounded-xl border border-nv-border bg-nv-surface px-3.5 py-3 flex items-center gap-2.5 text-[12px] text-nv-ink-muted">
              <Loader2 className="w-4 h-4 animate-spin text-nv-ink shrink-0" />
              <span>Transcribing voice command with Gemini Speech...</span>
            </div>
          ) : (
            <div className="flex items-end gap-1.5 rounded-xl border border-nv-border focus-within:border-nv-border-strong bg-nv-surface px-2.5 py-2">
              <button
                type="button"
                onClick={() => {
                  setSlashForceOpen((v) => !v);
                  textareaRef.current?.focus();
                }}
                title="Desk Slash Commands (/)"
                aria-label="Open slash commands"
                className={`inline-flex items-center justify-center w-7 h-7 rounded-md border transition-colors shrink-0 cursor-pointer ${
                  showSlashMenu
                    ? 'bg-nv-primary text-nv-on-primary border-nv-primary'
                    : 'bg-nv-surface-2 text-nv-ink-muted hover:text-nv-ink border-nv-border'
                }`}
              >
                <Slash className="w-3.5 h-3.5" />
              </button>

              <textarea
                ref={textareaRef}
                value={input}
                onChange={(e) => {
                  const val = e.target.value;
                  setInput(val);
                  if (!val.startsWith('/') || val.includes(' ')) setSlashForceOpen(false);
                }}
                onKeyDown={(e) => {
                  if (showSlashMenu) {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setSlashIndex((i) => (i + 1) % filteredSlashCommands.length);
                      return;
                    }
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setSlashIndex(
                        (i) => (i - 1 + filteredSlashCommands.length) % filteredSlashCommands.length
                      );
                      return;
                    }
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      const picked = filteredSlashCommands[slashIndex];
                      if (picked) applySlashCommand(picked);
                      return;
                    }
                  }
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void sendPrompt(input);
                  }
                }}
                rows={2}
                placeholder={
                  activeTicker
                    ? `Ask or speak about ${activeTicker}, or type / for commands...`
                    : 'Ask by text or tap the mic to speak (/pulse, /scan, /gfs)...'
                }
                aria-label="Ask Desk Copilot"
                className="flex-1 bg-transparent resize-none outline-none text-[13px] leading-snug text-nv-ink placeholder:text-nv-ink-subtle max-h-[110px]"
              />

              {/* Voice Command Mic Button */}
              {!isSending && (
                <button
                  type="button"
                  onClick={() => void handleStartVoiceRecording()}
                  title="Ask by voice (Alt+V)"
                  aria-label="Start voice command recording"
                  data-testid="desk-copilot-mic-btn"
                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-nv-surface-2 hover:bg-nv-surface-hover border border-nv-border hover:border-nv-border-strong text-nv-ink-2 hover:text-nv-ink transition-colors shrink-0 cursor-pointer"
                >
                  <Mic className="w-3.5 h-3.5" />
                </button>
              )}

              {isSending ? (
                <button
                  type="button"
                  onClick={handleStop}
                  aria-label="Stop response"
                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-nv-negative/15 text-nv-negative border border-nv-negative/30 hover:bg-nv-negative/25 transition-colors shrink-0 cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void sendPrompt(input)}
                  disabled={!input.trim()}
                  aria-label="Send message"
                  data-testid="desk-copilot-send-btn"
                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-nv-primary text-nv-on-primary hover:bg-nv-primary-hover disabled:opacity-40 transition-colors shrink-0 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 px-0.5 text-[11px] text-nv-ink-subtle">
            <span>Quantitative research &amp; live data synthesis only — not investment advice.</span>
            <div className="hidden sm:flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setAutoSendVoice((v) => !v)}
                title={
                  autoSendVoice
                    ? 'Voice auto-sends immediately after transcription'
                    : 'Voice fills the input box so you can edit before sending'
                }
                className="font-mono text-[11px] text-nv-ink-muted hover:text-nv-ink cursor-pointer"
              >
                Mic: {autoSendVoice ? 'Auto-send' : 'Review'}
              </button>
              <span aria-hidden="true">·</span>
              <kbd className="font-mono px-1.5 py-0.5 rounded bg-nv-surface border border-nv-border text-[11px]">
                Alt+V
              </kbd>
              <kbd className="font-mono px-1.5 py-0.5 rounded bg-nv-surface border border-nv-border text-[11px]">
                Ctrl+J
              </kbd>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
};
