import React, { useMemo, useState } from 'react';
import { authFetch } from '../../lib/authFetch';
import {
  Building2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Search,
  Sparkles,
  Zap,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  AnnouncementParseResult,
  MaDealStructure,
  Reg30Disclosure,
  Reg30ImpactTag,
  Reg30StreamCategory,
} from '../../types/market';
import { extractKmpTradesFromDisclosures } from '../../utils/filingsUtils';
import { KmpInsiderLedgerTable } from '../Disclosures/KmpInsiderLedgerTable';

interface Reg30DisclosuresViewProps {
  disclosures: Reg30Disclosure[];
  coveredTickers: Set<string>;
  onAddDisclosure: (disclosure: Reg30Disclosure) => void;
  onInspectStock: (ticker: string) => void;
}

const STREAM_TABS: Array<'ALL' | Reg30StreamCategory> = [
  'ALL',
  'Monthly Auto Sales',
  'Store Additions & Retail',
  'Pre-Quarter Business Updates',
  'Order Wins & Capex',
  'USFDA & Regulatory',
  'M&A & Restructuring',
  'KMP & Promoter Trades',
];

const SAMPLE_FILINGS: Array<{ label: string; text: string }> = [
  {
    label: 'Sample Order Win (LT)',
    text: 'NSE Regulation 30 Intimation: Larsen & Toubro Ltd (LT) Heavy Civil Infrastructure vertical has secured a mega ₹8,450 Cr contract from National High Speed Rail Corp for 112 km elevated viaduct & ballastless track works to be executed over 42 months.',
  },
  {
    label: 'Sample M&A Annexure-A',
    text: 'BSE SEBI LODR Reg. 30 Annexure-A: Cipla Ltd (CIPLA) signs binding Share Purchase Agreement for 100% all-cash buyout of RespiraCore Inhalation Labs for ₹2,150 Cr (trailing revenue ₹680 Cr), arm’s length non-RPT transaction subject to CCI clearance with closing expected in Q4 FY27.',
  },
  {
    label: 'Sample Form C KMP Buy',
    text: 'NSE SEBI PIT Reg. 7(2) Form C Disclosure: Infosys Ltd (INFY) CFO Jayesh Sanghrajka executed an open market buy of 32,000 equity shares at ₹1,910.00 per share (₹6.11 Cr) on NSE.',
  },
];

function impactBadgeStyle(impact: Reg30ImpactTag): string {
  switch (impact) {
    case 'BEAT / POSITIVE':
      return 'bg-nv-positive/15 text-nv-positive border-nv-positive/35';
    case 'MISS / CAUTIOUS':
      return 'bg-nv-negative/15 text-nv-negative border-nv-negative/35';
    default:
      return 'bg-nv-surface-2 text-nv-ink-2 border-nv-border-strong/50';
  }
}

function categoryBadgeStyle(category: Reg30StreamCategory): string {
  switch (category) {
    case 'Monthly Auto Sales':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/35';
    case 'Store Additions & Retail':
      return 'bg-pink-500/15 text-pink-300 border-pink-500/35';
    case 'Pre-Quarter Business Updates':
      return 'bg-sky-500/15 text-nv-info border-sky-500/35';
    case 'Order Wins & Capex':
      return 'bg-nv-positive/15 text-nv-positive border-nv-positive/35';
    case 'USFDA & Regulatory':
      return 'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/35';
    case 'M&A & Restructuring':
      return 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/35';
    case 'KMP & Promoter Trades':
      return 'bg-nv-accent/15 text-nv-accent border-nv-accent/35';
  }
}

function dealStructureBadgeStyle(structure: MaDealStructure): string {
  switch (structure) {
    case '100% Buyout':
      return 'bg-nv-positive/15 text-nv-positive border-nv-positive/35';
    case 'Demerger / Scheme':
      return 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/35';
    case 'Strategic Stake':
      return 'bg-sky-500/15 text-nv-info border-sky-500/35';
    case 'Slump Sale':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/35';
    case 'Joint Venture':
      return 'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/35';
  }
}

export const Reg30DisclosuresView: React.FC<Reg30DisclosuresViewProps> = ({
  disclosures,
  coveredTickers,
  onAddDisclosure,
  onInspectStock,
}) => {
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | Reg30StreamCategory>('ALL');
  const [exchangeFilter, setExchangeFilter] = useState<'ALL' | 'NSE' | 'BSE'>('ALL');
  const [impactFilter, setImpactFilter] = useState<'ALL' | Reg30ImpactTag>('ALL');
  const [tickerSearch, setTickerSearch] = useState('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set(['reg30_auto_maruti']));

  // Sub-second AI Exchange Filing Parser state
  const [rawFilingText, setRawFilingText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [parseStatus, setParseStatus] = useState<string | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleTickerClick = (ticker: string) => {
    if (coveredTickers.has(ticker)) {
      onInspectStock(ticker);
    } else {
      setTickerSearch(ticker);
    }
  };

  const handleParseAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = rawFilingText.trim();
    if (cleaned.length < 12) {
      setParseError('Paste at least 12 characters of raw BSE/NSE filing text.');
      return;
    }
    setParsing(true);
    setParseError(null);
    setParseStatus(null);
    try {
      const res = await authFetch('/api/parse-announcement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText: cleaned }),
      });
      const data = await res.json();
      if (!res.ok || !data.disclosure) {
        throw new Error(data.error || 'Failed to parse raw exchange filing.');
      }
      const parsed = data as AnnouncementParseResult;
      onAddDisclosure(parsed.disclosure);
      setExpandedIds((prev) => new Set([parsed.disclosure.id, ...Array.from(prev)]));
      setCategoryFilter(parsed.disclosure.category);
      setRawFilingText('');
      setParseStatus(
        `Parsed ${parsed.disclosure.ticker} -> ${parsed.disclosure.category} (${parsed.disclosure.impact}) in ${parsed.latencyMs}ms via ${parsed.modelUsed}`
      );
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Unable to parse filing.');
    } finally {
      setParsing(false);
    }
  };

  const streamCounts = useMemo(() => {
    const counts: Record<string, number> = { ALL: disclosures.length };
    for (const d of disclosures) {
      counts[d.category] = (counts[d.category] ?? 0) + 1;
    }
    return counts;
  }, [disclosures]);

  const filteredDisclosures = useMemo(() => {
    const q = tickerSearch.trim().toLowerCase();
    return disclosures.filter((d) => {
      if (categoryFilter !== 'ALL' && d.category !== categoryFilter) return false;
      if (exchangeFilter !== 'ALL' && d.exchange !== exchangeFilter) return false;
      if (impactFilter !== 'ALL' && d.impact !== impactFilter) return false;
      if (
        q &&
        !d.ticker.toLowerCase().includes(q) &&
        !d.companyName.toLowerCase().includes(q) &&
        !d.headline.toLowerCase().includes(q) &&
        !d.keyMetricValue.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [disclosures, categoryFilter, exchangeFilter, impactFilter, tickerSearch]);

  const kmpTradesForLedger = useMemo(() => {
    const kmpItems = filteredDisclosures.filter((d) => Boolean(d.insiderTrade));
    return extractKmpTradesFromDisclosures(
      categoryFilter === 'KMP & Promoter Trades'
        ? kmpItems
        : disclosures.filter((d) => {
            if (exchangeFilter !== 'ALL' && d.exchange !== exchangeFilter) return false;
            const q = tickerSearch.trim().toLowerCase();
            if (
              q &&
              !d.ticker.toLowerCase().includes(q) &&
              !d.companyName.toLowerCase().includes(q)
            ) {
              return false;
            }
            return Boolean(d.insiderTrade);
          })
    );
  }, [filteredDisclosures, disclosures, categoryFilter, exchangeFilter, tickerSearch]);

  const nonKmpCards = useMemo(
    () =>
      categoryFilter === 'KMP & Promoter Trades'
        ? []
        : filteredDisclosures.filter((d) => !d.insiderTrade),
    [filteredDisclosures, categoryFilter]
  );

  const streamImpactSeries = useMemo(() => {
    const map = new Map<
      Reg30StreamCategory,
      { stream: Reg30StreamCategory; shortName: string; positive: number; inLine: number; negative: number }
    >();
    const shortLabels: Record<Reg30StreamCategory, string> = {
      'Monthly Auto Sales': 'Auto Sales',
      'Store Additions & Retail': 'Retail Stores',
      'Pre-Quarter Business Updates': 'Pre-Q Updates',
      'Order Wins & Capex': 'Order Wins',
      'USFDA & Regulatory': 'USFDA / Reg',
      'M&A & Restructuring': 'M&A Deals',
      'KMP & Promoter Trades': 'KMP Trades',
    };
    for (const d of disclosures) {
      const entry = map.get(d.category) ?? {
        stream: d.category,
        shortName: shortLabels[d.category] ?? d.category,
        positive: 0,
        inLine: 0,
        negative: 0,
      };
      if (d.impact === 'BEAT / POSITIVE') entry.positive += 1;
      else if (d.impact === 'MISS / CAUTIOUS') entry.negative += 1;
      else entry.inLine += 1;
      map.set(d.category, entry);
    }
    return Array.from(map.values()).sort(
      (a, b) => b.positive + b.inLine + b.negative - (a.positive + a.inLine + a.negative)
    );
  }, [disclosures]);

  const topFilerSeries = useMemo(() => {
    const map = new Map<
      string,
      { ticker: string; positive: number; inLine: number; negative: number; total: number }
    >();
    for (const d of filteredDisclosures) {
      const entry = map.get(d.ticker) ?? {
        ticker: d.ticker,
        positive: 0,
        inLine: 0,
        negative: 0,
        total: 0,
      };
      if (d.impact === 'BEAT / POSITIVE') entry.positive += 1;
      else if (d.impact === 'MISS / CAUTIOUS') entry.negative += 1;
      else entry.inLine += 1;
      entry.total += 1;
      map.set(d.ticker, entry);
    }
    return Array.from(map.values())
      .sort((a, b) => b.total - a.total || b.positive - a.positive)
      .slice(0, 8);
  }, [filteredDisclosures]);

  return (
    <div className="space-y-3.5" data-testid="reg30-disclosures-view">
      {/* Sub-Second AI Exchange Filing Parser Bar */}
      <section
        className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-2.5"
        aria-label="Paste Raw BSE NSE Filing Parser"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Zap className="w-4 h-4 text-nv-accent shrink-0" />
            <h2 className="text-[13px] font-semibold text-nv-ink font-display">
              Paste Raw BSE / NSE Filing — Sub-Second AI Reg. 30 &amp; Form C Parser
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {SAMPLE_FILINGS.map((sample) => (
              <button
                key={sample.label}
                type="button"
                onClick={() => {
                  setRawFilingText(sample.text);
                  setParseError(null);
                }}
                className="px-2 py-0.5 text-[11px] font-mono text-nv-ink-muted hover:text-nv-accent bg-nv-canvas border border-nv-border rounded cursor-pointer whitespace-nowrap"
              >
                + {sample.label}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleParseAnnouncement} className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={rawFilingText}
            onChange={(e) => setRawFilingText(e.target.value)}
            data-testid="raw-filing-input"
            placeholder="Paste raw BSE/NSE SEBI Reg. 30 operational update, M&A Annexure-A deal, or PIT Form C trade..."
            className="flex-1 min-w-0 px-3 py-2 text-xs bg-nv-canvas border border-nv-border rounded-md text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
          />
          <button
            type="submit"
            disabled={parsing || rawFilingText.trim().length < 12}
            data-testid="parse-filing-btn"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-nv-on-primary bg-nv-primary hover:bg-nv-primary-hover disabled:opacity-45 rounded-md cursor-pointer whitespace-nowrap shrink-0"
          >
            {parsing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            Parse &amp; Append
          </button>
        </form>

        {parseStatus && (
          <div
            data-testid="parse-filing-status"
            className="num text-[11px] font-mono text-nv-positive bg-nv-positive/10 border border-nv-positive/30 rounded px-3 py-1.5"
          >
            {parseStatus}
          </div>
        )}
        {parseError && (
          <div className="text-[11px] text-nv-negative bg-nv-negative/10 border border-nv-negative/30 rounded px-3 py-1.5">
            {parseError}
          </div>
        )}
      </section>

      {/* 7-Stream Category Tabs + Exchange / Impact / Ticker Filters */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3 space-y-2.5">
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="tablist"
          aria-label="SEBI Reg. 30 Disclosure Streams"
        >
          {STREAM_TABS.map((tab) => {
            const active = categoryFilter === tab;
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`stream-tab-${tab.replace(/[^a-zA-Z0-9]/g, '_').toLowerCase()}`}
                onClick={() => setCategoryFilter(tab)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                    : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
                }`}
              >
                <span>{tab === 'ALL' ? 'All 7 Streams' : tab}</span>
                <span className="num text-[11px] font-mono opacity-80">
                  {streamCounts[tab] ?? 0}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-nv-border">
          <div className="relative flex-1 min-w-[200px] max-w-[320px]">
            <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={tickerSearch}
              onChange={(e) => setTickerSearch(e.target.value)}
              placeholder="Filter ticker, company, or deal term..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-nv-canvas border border-nv-border rounded-md text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Exchange Filter */}
            <div className="inline-flex items-center gap-0.5 bg-nv-canvas p-0.5 rounded border border-nv-border">
              {(['ALL', 'NSE', 'BSE'] as const).map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => setExchangeFilter(ex)}
                  className={`px-2 py-1 text-[11px] font-mono rounded cursor-pointer whitespace-nowrap ${
                    exchangeFilter === ex
                      ? 'bg-nv-surface-2 text-nv-ink'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {ex === 'ALL' ? 'All Exch' : ex}
                </button>
              ))}
            </div>

            {/* Impact Filter */}
            <div className="inline-flex items-center gap-0.5 bg-nv-canvas p-0.5 rounded border border-nv-border">
              {(
                [
                  { id: 'ALL', label: 'All Impact' },
                  { id: 'BEAT / POSITIVE', label: 'Beat / Positive' },
                  { id: 'IN-LINE', label: 'In-Line' },
                  { id: 'MISS / CAUTIOUS', label: 'Miss / Cautious' },
                ] as { id: 'ALL' | Reg30ImpactTag; label: string }[]
              ).map((imp) => (
                <button
                  key={imp.id}
                  type="button"
                  onClick={() => setImpactFilter(imp.id)}
                  className={`px-2 py-1 text-[11px] font-medium rounded cursor-pointer whitespace-nowrap ${
                    impactFilter === imp.id
                      ? 'bg-nv-surface-2 text-nv-ink'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {imp.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Reg. 30 Stream & Filer Impact Charts */}
      {disclosures.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5" data-testid="reg30-analytics-charts">
          <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div>
                <h3 className="text-[13px] font-semibold text-nv-ink font-display">
                  Filing Volume by Reg. 30 Stream &amp; Signal
                </h3>
                <p className="text-[11px] text-nv-ink-muted">
                  Click any bar to filter disclosures by regulatory stream
                </p>
              </div>
              <span className="num text-[11px] font-mono text-nv-ink-subtle">
                {disclosures.length} total
              </span>
            </div>
            <div className="h-[185px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={streamImpactSeries} margin={{ top: 6, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--nv-chart-grid)" vertical={false} />
                  <XAxis
                    dataKey="shortName"
                    tick={{ fill: 'var(--nv-chart-axis)', fontSize: 9.5, fontFamily: 'JetBrains Mono' }}
                    axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                    tickLine={false}
                    interval={0}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--nv-chart-tooltip-bg)',
                      borderColor: 'var(--nv-chart-tooltip-border)',
                      borderRadius: 6,
                      fontSize: 11,
                      fontFamily: 'JetBrains Mono, monospace',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 10.5, fontFamily: 'Plus Jakarta Sans, sans-serif' }} />
                  <Bar
                    dataKey="positive"
                    name="Beat / Positive"
                    stackId="imp"
                    fill="#10B981"
                    maxBarSize={30}
                    cursor="pointer"
                    onClick={(entry: unknown) => {
                      const s = (entry as { stream?: Reg30StreamCategory })?.stream;
                      if (s) setCategoryFilter((prev) => (prev === s ? 'ALL' : s));
                    }}
                  />
                  <Bar
                    dataKey="inLine"
                    name="In-Line"
                    stackId="imp"
                    fill="#64748B"
                    maxBarSize={30}
                    cursor="pointer"
                    onClick={(entry: unknown) => {
                      const s = (entry as { stream?: Reg30StreamCategory })?.stream;
                      if (s) setCategoryFilter((prev) => (prev === s ? 'ALL' : s));
                    }}
                  />
                  <Bar
                    dataKey="negative"
                    name="Miss / Cautious"
                    stackId="imp"
                    fill="#EF4444"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={30}
                    cursor="pointer"
                    onClick={(entry: unknown) => {
                      const s = (entry as { stream?: Reg30StreamCategory })?.stream;
                      if (s) setCategoryFilter((prev) => (prev === s ? 'ALL' : s));
                    }}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div>
                <h3 className="text-[13px] font-semibold text-nv-ink font-display">
                  Most Active Reporting Companies
                </h3>
                <p className="text-[11px] text-nv-ink-muted">
                  Top tickers in active filter scope · click bar to inspect
                </p>
              </div>
              <span className="num text-[11px] font-mono text-nv-ink-subtle">
                {filteredDisclosures.length} matched
              </span>
            </div>
            {topFilerSeries.length === 0 ? (
              <div className="h-[185px] flex items-center justify-center text-[11px] text-nv-ink-muted">
                No disclosures match active filter scope.
              </div>
            ) : (
              <div className="h-[185px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={topFilerSeries} margin={{ top: 6, right: 8, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--nv-chart-grid)" vertical={false} />
                    <XAxis
                      dataKey="ticker"
                      tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                      axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--nv-chart-tooltip-bg)',
                        borderColor: 'var(--nv-chart-tooltip-border)',
                        borderRadius: 6,
                        fontSize: 11,
                        fontFamily: 'JetBrains Mono, monospace',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 10.5, fontFamily: 'Plus Jakarta Sans, sans-serif' }} />
                    <Bar
                      dataKey="positive"
                      name="Positive"
                      stackId="tk"
                      fill="#10B981"
                      maxBarSize={28}
                      cursor="pointer"
                      onClick={(entry: unknown) => {
                        const tk = (entry as { ticker?: string })?.ticker;
                        if (tk) handleTickerClick(tk);
                      }}
                    />
                    <Bar
                      dataKey="inLine"
                      name="In-Line"
                      stackId="tk"
                      fill="#64748B"
                      maxBarSize={28}
                      cursor="pointer"
                      onClick={(entry: unknown) => {
                        const tk = (entry as { ticker?: string })?.ticker;
                        if (tk) handleTickerClick(tk);
                      }}
                    />
                    <Bar
                      dataKey="negative"
                      name="Cautious"
                      stackId="tk"
                      fill="#EF4444"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={28}
                      cursor="pointer"
                      onClick={(entry: unknown) => {
                        const tk = (entry as { ticker?: string })?.ticker;
                        if (tk) handleTickerClick(tk);
                      }}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>
      )}

      {/* STREAM 7: SEBI PIT Reg. 7(2) Form C KMP & Promoter Insider Ledger */}
      {(categoryFilter === 'KMP & Promoter Trades' ||
        (categoryFilter === 'ALL' && kmpTradesForLedger.length > 0)) && (
        <section className="space-y-2" aria-label="SEBI PIT Form C KMP Insider Ledger">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-nv-accent">
              SEBI PIT Reg. 7(2) Form C — KMP &amp; Promoter Insider Ledger ({kmpTradesForLedger.length})
            </h3>
            <span className="text-[11px] text-nv-ink-muted">
              Synced with FII/DII &amp; Deals · Auto-detects 30D KMP Cluster Buys
            </span>
          </div>
          <KmpInsiderLedgerTable
            trades={kmpTradesForLedger}
            onInspectStock={handleTickerClick}
          />
        </section>
      )}

      {/* STREAMS 1–6: Operational Disclosures & M&A Annexure-A Deal Cards */}
      {categoryFilter !== 'KMP & Promoter Trades' && (
        <section className="space-y-2.5" data-testid="reg30-cards-list">
          {nonKmpCards.length === 0 ? (
            <div className="bg-nv-surface border border-nv-border rounded-lg p-8 text-center text-xs text-nv-ink-subtle">
              No SEBI Reg. 30 operational or M&amp;A disclosures match your active filters.
            </div>
          ) : (
            nonKmpCards.map((item) => {
              const isExpanded = expandedIds.has(item.id);
              const ma = item.maDetails;

              if (ma) {
                return (
                  <article
                    key={item.id}
                    data-testid={`ma-deal-card-${item.ticker}`}
                    className="bg-nv-surface border border-nv-border hover:border-nv-border-strong rounded-lg p-4 space-y-3 transition-colors"
                  >
                    {/* Top Meta Row */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="num text-[11px] font-mono text-nv-ink-muted">
                          {item.timestampIst}
                        </span>
                        <span className="num text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded bg-nv-canvas text-nv-ink-2 border border-nv-border-strong">
                          {item.exchange}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleTickerClick(item.ticker)}
                          className="num text-[11px] font-bold px-2 py-0.5 rounded bg-nv-surface-2 hover:bg-nv-surface-hover text-nv-accent border border-nv-border-strong cursor-pointer"
                        >
                          {item.ticker}
                        </button>
                        <span
                          className={`text-[11px] font-mono font-semibold px-2 py-0.5 rounded border ${dealStructureBadgeStyle(
                            ma.dealStructure
                          )}`}
                        >
                          {ma.dealStructure}
                        </span>
                        <span
                          className={`text-[11px] font-mono font-semibold px-2 py-0.5 rounded border ${
                            ma.relatedPartyFlag.startsWith('RPT')
                              ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/35'
                              : 'bg-nv-positive/10 text-nv-positive border-nv-positive/30'
                          }`}
                        >
                          {ma.relatedPartyFlag}
                        </span>
                      </div>

                      <span
                        className={`num text-[11px] font-mono font-semibold px-2 py-0.5 rounded border whitespace-nowrap ${impactBadgeStyle(
                          item.impact
                        )}`}
                      >
                        {item.impact}
                      </span>
                    </div>

                    {/* Deal Headline & Target */}
                    <div>
                      <h3 className="text-[13px] font-semibold text-nv-ink leading-snug">
                        {item.headline}
                      </h3>
                      <div className="flex items-center gap-2 text-[11px] text-nv-ink-muted mt-1">
                        <Building2 className="w-3.5 h-3.5 text-violet-700 dark:text-violet-400 shrink-0" />
                        <span>
                          Target: <strong className="text-nv-ink">{ma.targetEntity}</strong> ·{' '}
                          {ma.targetSector}
                        </span>
                      </div>
                    </div>

                    {/* Structured SEBI LODR Reg. 30 Annexure-A Metrics Grid */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 bg-nv-canvas border border-nv-border rounded-md p-2.5">
                      <div>
                        <div className="text-[11px] uppercase text-nv-ink-subtle">Consideration</div>
                        <div className="num text-xs font-bold text-nv-accent mt-0.5">
                          {ma.considerationDisplay}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] uppercase text-nv-ink-subtle">Payment / Ratio</div>
                        <div className="num text-xs font-semibold text-nv-ink mt-0.5">
                          {ma.paymentMode}
                        </div>
                        {ma.swapRatio && (
                          <div className="num text-[11px] text-violet-700 dark:text-violet-300 truncate">{ma.swapRatio}</div>
                        )}
                      </div>
                      <div>
                        <div className="text-[11px] uppercase text-nv-ink-subtle">Stake → Post</div>
                        <div className="num text-xs font-semibold text-nv-ink mt-0.5">
                          {ma.stakeAcquiredPct.toFixed(0)}% → {ma.postDealHoldingPct.toFixed(0)}%
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] uppercase text-nv-ink-subtle">Target TTM Rev</div>
                        <div className="num text-xs font-semibold text-nv-ink-2 mt-0.5">
                          {ma.targetTrailingRevenueCr
                            ? `₹${ma.targetTrailingRevenueCr.toLocaleString('en-IN')} Cr`
                            : 'N/A'}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] uppercase text-nv-ink-subtle">Implied EV/Sales</div>
                        <div className="num text-xs font-semibold text-nv-info mt-0.5">
                          {ma.impliedEvSalesMultiple}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] uppercase text-nv-ink-subtle">Closing / Approvals</div>
                        <div className="num text-xs font-semibold text-nv-ink mt-0.5">
                          {ma.indicativeClosingQuarter}
                        </div>
                        <div className="num text-[11px] text-nv-ink-muted">
                          {ma.requiredApprovals.join(' · ')}
                        </div>
                      </div>
                    </div>

                    {/* AI EPS Accretion / Synergy Read-Through */}
                    <div className="bg-nv-chrome border border-nv-border rounded-md px-3 py-2 text-xs text-nv-ink-2 leading-relaxed">
                      <span className="num text-[11px] font-mono font-bold uppercase text-nv-positive mr-2">
                        EPS ACCRETION / SYNERGY READ-THROUGH:
                      </span>
                      {ma.epsAccretionSynergyNote}
                    </div>
                  </article>
                );
              }

              // Operational Disclosure Card (Streams 1–5)
              return (
                <article
                  key={item.id}
                  data-testid={`reg30-op-card-${item.ticker}`}
                  className="bg-nv-surface border border-nv-border hover:border-nv-border-strong rounded-lg overflow-hidden transition-colors"
                >
                  <div className="p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="num text-[11px] font-mono text-nv-ink-muted">
                          {item.timestampIst}
                        </span>
                        <span className="num text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded bg-nv-canvas text-nv-ink-2 border border-nv-border-strong">
                          {item.exchange}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleTickerClick(item.ticker)}
                          className="num text-[11px] font-bold px-2 py-0.5 rounded bg-nv-surface-2 hover:bg-nv-surface-hover text-nv-accent border border-nv-border-strong cursor-pointer"
                        >
                          {item.ticker}
                        </button>
                        <span
                          className={`text-[11px] font-mono font-semibold px-2 py-0.5 rounded border ${categoryBadgeStyle(
                            item.category
                          )}`}
                        >
                          {item.category}
                        </span>
                        {item.isCustomParsed && (
                          <span className="text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded bg-nv-accent/15 text-nv-accent border border-nv-accent/35">
                            LIVE AI PARSED
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="num text-[11px] font-mono font-semibold px-2.5 py-0.5 rounded bg-nv-surface-2 text-nv-ink border border-nv-border-strong whitespace-nowrap">
                          <span className="text-nv-ink-muted mr-1">{item.keyMetricLabel}:</span>
                          {item.keyMetricValue}
                        </span>
                        <span
                          className={`num text-[11px] font-mono font-semibold px-2 py-0.5 rounded border whitespace-nowrap ${impactBadgeStyle(
                            item.impact
                          )}`}
                        >
                          {item.impact}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-start justify-between gap-3">
                      <h3 className="text-[13px] font-semibold text-nv-ink leading-snug">
                        {item.headline}
                      </h3>
                      <button
                        type="button"
                        onClick={() => toggleExpand(item.id)}
                        aria-expanded={isExpanded}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-nv-accent hover:text-nv-accent cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <span>Filing Summary</span>
                        {isExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>

                    {item.secondaryMetrics && item.secondaryMetrics.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        {item.secondaryMetrics.map((m) => (
                          <span
                            key={m.label}
                            className="num text-[11px] font-mono px-2 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-2"
                          >
                            <span className="text-nv-ink-subtle mr-1">{m.label}:</span>
                            {m.value}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Expandable Filing Summary & Earnings Read-Through Drawer */}
                  {isExpanded && (
                    <div className="px-3.5 py-3 bg-nv-canvas border-t border-nv-border grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                      <div className="space-y-1">
                        <div className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted font-semibold">
                          Exchange Filing Summary ({item.filingRef ?? item.exchange})
                        </div>
                        <p className="text-nv-ink-2 leading-relaxed">{item.filingSummary}</p>
                      </div>
                      <div className="space-y-1">
                        <div className="text-[11px] font-mono uppercase tracking-wider text-nv-positive font-semibold">
                          Institutional Earnings Read-Through
                        </div>
                        <p className="text-nv-ink leading-relaxed">{item.earningsReadThrough}</p>
                      </div>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </section>
      )}
    </div>
  );
};
