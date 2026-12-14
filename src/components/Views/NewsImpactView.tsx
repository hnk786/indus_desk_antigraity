import React, { useEffect, useMemo, useState } from 'react';
import { authFetch } from '../../lib/authFetch';
import {
  Activity,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileSpreadsheet,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { NewsImpactItem, NewsSourceCategory, SectorName, StockRecord } from '../../types/market';
import { SectorBadge, SentimentBadge } from '../ui/Badges';

interface WireSyncMeta {
  activeSourcesCount: number;
  totalSourcesConfigured: number;
  lastSyncedIso: string;
}

interface NewsImpactViewProps {
  news: NewsImpactItem[];
  stocks: StockRecord[];
  userEmail: string | null;
  onAddScoredNews: (item: NewsImpactItem) => Promise<{ persisted: boolean; reason?: string } | void>;
  onSyncLiveWire?: (forceRefresh?: boolean) => Promise<WireSyncMeta | null>;
  onInspectStock: (ticker: string) => void;
}



  const PL_BADGE_STYLES: Record<NewsImpactItem['plLineItem'], string> = {
    Revenue: 'bg-nv-info/15 text-nv-info border-nv-info/35',
    'EBITDA Margin': 'bg-nv-positive/15 text-nv-positive border-nv-positive/35',
    'Order Book': 'bg-nv-accent/15 text-nv-accent border-nv-accent/35',
    'Cost of Funds': 'bg-[#A78BFA]/15 text-[#A78BFA] border-[#A78BFA]/35',
  };

  export const NewsImpactView: React.FC<NewsImpactViewProps> = ({
    news,
    stocks,
    userEmail,
    onAddScoredNews,
    onSyncLiveWire,
    onInspectStock,
  }) => {
    const [sourceCategoryFilter, setSourceCategoryFilter] = useState<'ALL' | NewsSourceCategory>('ALL');
    const [sourceFilter, setSourceFilter] = useState<string>('ALL');
    const [horizonFilter, setHorizonFilter] = useState<'ALL' | 'Tactical (1–5D)' | 'Structural (1–4Q)'>('ALL');
    const [isSyncingWire, setIsSyncingWire] = useState(false);
    const [wireMeta, setWireMeta] = useState<WireSyncMeta | null>(null);
    const [deepScoringId, setDeepScoringId] = useState<string | null>(null);

    const availableSources = useMemo(() => {
      const set = new Set<string>();
      for (const n of news) {
        if (n.source) set.add(n.source);
      }
      return Array.from(set).sort((a, b) => a.localeCompare(b));
    }, [news]);

    useEffect(() => {
      if (!onSyncLiveWire) return;
      let cancelled = false;
      setIsSyncingWire(true);
      onSyncLiveWire(false)
        .then((meta) => {
          if (!cancelled && meta) setWireMeta(meta);
        })
        .finally(() => {
          if (!cancelled) setIsSyncingWire(false);
        });
      return () => {
        cancelled = true;
      };
    }, [onSyncLiveWire]);

    const handleManualSyncWire = async () => {
      if (!onSyncLiveWire || isSyncingWire) return;
      setIsSyncingWire(true);
      try {
        const meta = await onSyncLiveWire(true);
        if (meta) setWireMeta(meta);
      } finally {
        setIsSyncingWire(false);
      }
    };

    const handleDeepScoreItem = async (item: NewsImpactItem) => {
      if (deepScoringId) return;
      setDeepScoringId(item.id);
      setErrorText(null);
      setStatusNote(null);
      try {
        const res = await authFetch('/api/ai/news-impact', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            headline: item.headline,
            source: item.source,
            targetTickers: item.affectedTickers.slice(0, 4),
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setErrorText(data.error || 'Failed to deep-score headline via Gemini AI.');
          return;
        }
        const scoredItem: NewsImpactItem = {
          ...(data as NewsImpactItem),
          url: item.url,
          sourceCategory: 'AI_SCORED',
        };
        await onAddScoredNews(scoredItem);
        setStatusNote(`Deep-scored "${item.headline.slice(0, 56)}..." via ${scoredItem.modelUsed ?? 'Gemini'}.`);
      } catch {
        setErrorText('Network error contacting News Impact AI endpoint.');
      } finally {
        setDeepScoringId(null);
      }
    };
    const availableSectors = useMemo(() => {
      const set = new Set<string>();
      for (const s of stocks) {
        if (s.sector) set.add(s.sector);
      }
      for (const n of news) {
        if (n.affectedSectors) {
          for (const sec of n.affectedSectors) {
            if (sec) set.add(sec);
          }
        }
      }
      const list = Array.from(set).sort((a, b) => a.localeCompare(b));
      return list.length > 0 ? list : ['IT', 'Metals', 'BFSI', 'Auto', 'Pharma', 'FMCG'];
    }, [stocks, news]);
    const [sentimentFilter, setSentimentFilter] = useState<
      'ALL' | 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE'
    >('ALL');
    const [sectorFilter, setSectorFilter] = useState<string>('ALL');
    const [searchQuery, setSearchQuery] = useState('');

    const [headlineInput, setHeadlineInput] = useState('');
    const [sourceInput, setSourceInput] = useState('BSE / NSE Corporate Filing');
    const [selectedTargetTickers, setSelectedTargetTickers] = useState<string[]>([]);
    const [tickerPickerValue, setTickerPickerValue] = useState('');

    const [isScoring, setIsScoring] = useState(false);
    const [errorText, setErrorText] = useState<string | null>(null);
    const [statusNote, setStatusNote] = useState<string | null>(null);

    // Top News Sentiment Pulse Metrics
    const sentimentPulse = useMemo(() => {
      const total = news.length;
      const positive = news.filter((n) => n.sentiment === 'POSITIVE').length;
      const negative = news.filter((n) => n.sentiment === 'NEGATIVE').length;
      const neutral = total - positive - negative;
      const posPct = total > 0 ? Math.round((positive / total) * 100) : 0;
      const negPct = total > 0 ? Math.round((negative / total) * 100) : 0;
      const neuPct = Math.max(0, 100 - posPct - negPct);
      const netTiltPct = total > 0 ? Math.round(((positive - negative) / total) * 100) : 0;
      const avgConfidence =
        total > 0
          ? Math.round(news.reduce((sum, n) => sum + (n.confidencePct || 0), 0) / total)
          : 0;

      const sectorCounts = new Map<
        string,
        { sector: string; total: number; positive: number; negative: number }
      >();
      for (const item of news) {
        for (const sec of item.affectedSectors) {
          const key = sec || 'Unclassified';
          let entry = sectorCounts.get(key);
          if (!entry) {
            entry = { sector: key, total: 0, positive: 0, negative: 0 };
            sectorCounts.set(key, entry);
          }
          entry.total += 1;
          if (item.sentiment === 'POSITIVE') entry.positive += 1;
          if (item.sentiment === 'NEGATIVE') entry.negative += 1;
        }
      }

      const mostImpactedSectors = Array.from(sectorCounts.values())
        .filter((s) => s.total > 0)
        .sort((a, b) => b.total - a.total);

      return {
        total,
        positive,
        neutral,
        negative,
        posPct,
        neuPct,
        negPct,
        netTiltPct,
        avgConfidence,
        mostImpactedSectors,
      };
    }, [news]);

    const sectorChartData = useMemo(() => {
      const map = new Map<
        string,
        { sector: string; positive: number; neutral: number; negative: number; total: number }
      >();
      for (const item of news) {
        for (const sec of item.affectedSectors) {
          const key = sec || 'Other';
          const entry = map.get(key) ?? {
            sector: key,
            positive: 0,
            neutral: 0,
            negative: 0,
            total: 0,
          };
          if (item.sentiment === 'POSITIVE') entry.positive += 1;
          else if (item.sentiment === 'NEGATIVE') entry.negative += 1;
          else entry.neutral += 1;
          entry.total += 1;
          map.set(key, entry);
        }
      }
      return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [news]);

  const plTransmissionSeries = useMemo(() => {
    const map = new Map<
      string,
      { lineItem: string; count: number; confSum: number }
    >();
    for (const item of news) {
      const key = item.plLineItem || 'Revenue';
      const entry = map.get(key) ?? { lineItem: key, count: 0, confSum: 0 };
      entry.count += 1;
      entry.confSum += item.confidencePct || 0;
      map.set(key, entry);
    }
    return Array.from(map.values())
      .map((e) => ({
        lineItem: e.lineItem,
        count: e.count,
        avgConfidence: e.count > 0 ? Math.round(e.confSum / e.count) : 0,
      }))
      .sort((a, b) => b.count - a.count);
  }, [news]);

  const filteredNews = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return news.filter((item) => {
      if (sentimentFilter !== 'ALL' && item.sentiment !== sentimentFilter) {
        return false;
      }
      if (sectorFilter !== 'ALL' && !item.affectedSectors.includes(sectorFilter)) {
        return false;
      }
      if (sourceCategoryFilter !== 'ALL') {
        const itemCat: NewsSourceCategory = item.isCustomAnalyzed
          ? 'AI_SCORED'
          : item.sourceCategory ?? 'INDIA_MEDIA';
        if (itemCat !== sourceCategoryFilter) return false;
      }
      if (sourceFilter !== 'ALL' && item.source !== sourceFilter) {
        return false;
      }
      if (horizonFilter !== 'ALL' && item.impactHorizon !== horizonFilter) {
        return false;
      }
      if (q.length > 0) {
        const hay = [
          item.headline,
          item.impactSummary,
          item.plTransmissionNote,
          item.plLineItem,
          item.source,
          ...item.affectedSectors,
          ...item.affectedTickers,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [news, sentimentFilter, sectorFilter, sourceCategoryFilter, sourceFilter, horizonFilter, searchQuery]);

  const handleAddTargetTicker = (ticker: string) => {
    const clean = ticker.trim().toUpperCase();
    if (!clean) return;
    setSelectedTargetTickers((prev) =>
      prev.includes(clean) || prev.length >= 4 ? prev : [...prev, clean]
    );
    setTickerPickerValue('');
  };

  const handleRemoveTargetTicker = (ticker: string) => {
    setSelectedTargetTickers((prev) => prev.filter((t) => t !== ticker));
  };

  const handleAnalyzeHeadline = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorText(null);
    setStatusNote(null);

    if (headlineInput.trim().length < 10) {
      setErrorText('Enter a headline or exchange filing with at least 10 characters.');
      return;
    }

    setIsScoring(true);
    try {
      const res = await authFetch('/api/ai/news-impact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          headline: headlineInput.trim(),
          source: sourceInput.trim() || 'BSE / NSE Corporate Filing',
          targetTickers: selectedTargetTickers,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorText(data.error || 'Failed to score headline via Gemini AI.');
        return;
      }

      const scoredItem = data as NewsImpactItem;
      const persistRes = await onAddScoredNews(scoredItem);
      setHeadlineInput('');
      setSelectedTargetTickers([]);

      if (persistRes && persistRes.persisted) {
        setStatusNote(
          `Scored via ${scoredItem.modelUsed ?? 'gemini-3.8-flash'} (${scoredItem.sentiment}, ${scoredItem.confidencePct}% conviction) and persisted to Firestore market_news.`
        );
      } else {
        setStatusNote(
          `Scored via ${scoredItem.modelUsed ?? 'gemini-3.8-flash'} (${scoredItem.sentiment}, ${scoredItem.confidencePct}% conviction). ${
            persistRes?.reason ??
            (userEmail
              ? 'Active in desk wire.'
              : 'Sign in with Google to persist custom scores to Firestore market_news.')
          }`
        );
      }
    } catch {
      setErrorText('Network error contacting News Impact AI endpoint.');
    } finally {
      setIsScoring(false);
    }
  };

  return (
    <div className="space-y-3.5" data-testid="news-ai-view">
      {/* Top News Sentiment Pulse Banner */}
      <section
        data-testid="news-sentiment-pulse"
        className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-nv-accent" />
            <h2 className="text-[13px] font-semibold text-nv-ink font-display">
              News Sentiment Pulse
            </h2>
            <span className="num text-[11px] px-2 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted">
              {sentimentPulse.total} Scored Headlines · Avg Conviction {sentimentPulse.avgConfidence}%
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {wireMeta && (
              <span className="num text-[11px] px-2 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted">
                {wireMeta.activeSourcesCount}/{wireMeta.totalSourcesConfigured} Sources Live
              </span>
            )}
            {onSyncLiveWire && (
              <button
                type="button"
                onClick={handleManualSyncWire}
                disabled={isSyncingWire}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-semibold bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-nv-ink cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3 h-3 text-nv-accent ${isSyncingWire ? 'animate-spin' : ''}`} />
                {isSyncingWire ? 'Syncing...' : 'Sync Live Feeds'}
              </button>
            )}
            <span
              className={`num inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded border ${
                sentimentPulse.netTiltPct > 10
                  ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/35'
                  : sentimentPulse.netTiltPct < -10
                  ? 'bg-nv-negative/15 text-nv-negative border-nv-negative/35'
                  : 'bg-nv-surface-2 text-nv-ink-2 border-nv-border-strong'
              }`}
            >
              {sentimentPulse.netTiltPct >= 0 ? (
                <TrendingUp className="w-3.5 h-3.5" />
              ) : (
                <TrendingDown className="w-3.5 h-3.5" />
              )}
              Net Desk Tilt {sentimentPulse.netTiltPct > 0 ? '+' : ''}
              {sentimentPulse.netTiltPct}%
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
          {/* Ratio Bar */}
          <div className="lg:col-span-5 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="num font-semibold text-nv-positive">
                POSITIVE {sentimentPulse.positive} ({sentimentPulse.posPct}%)
              </span>
              <span className="num text-nv-ink-muted">
                NEUTRAL {sentimentPulse.neutral} ({sentimentPulse.neuPct}%)
              </span>
              <span className="num font-semibold text-nv-negative">
                NEGATIVE {sentimentPulse.negative} ({sentimentPulse.negPct}%)
              </span>
            </div>
            <div className="h-2.5 w-full rounded bg-nv-canvas border border-nv-border overflow-hidden flex">
              <div
                style={{ width: `${sentimentPulse.posPct}%` }}
                className="bg-nv-positive h-full transition-all"
              />
              <div
                style={{ width: `${sentimentPulse.neuPct}%` }}
                className="bg-nv-ink-subtle h-full transition-all"
              />
              <div
                style={{ width: `${sentimentPulse.negPct}%` }}
                className="bg-nv-negative h-full transition-all"
              />
            </div>
          </div>

          {/* Most-Impacted Sectors Breakdown */}
          <div className="lg:col-span-7 flex flex-wrap items-center gap-1.5 lg:justify-end">
            <span className="text-[11px] uppercase tracking-wider text-nv-ink-subtle font-semibold mr-1">
              Most-Impacted Sectors:
            </span>
            {sentimentPulse.mostImpactedSectors.map((sec) => {
              const active = sectorFilter === sec.sector;
              const tiltPositive = sec.positive >= sec.negative;
              return (
                <button
                  key={sec.sector}
                  type="button"
                  onClick={() =>
                    setSectorFilter((prev) => (prev === sec.sector ? 'ALL' : sec.sector))
                  }
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] border transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-nv-accent/15 border-nv-accent/50 text-nv-ink'
                      : 'bg-nv-canvas border-nv-border text-nv-ink-2 hover:border-nv-border-strong'
                  }`}
                >
                  <span className="font-semibold">{sec.sector}</span>
                  <span className="num text-[11px] text-nv-ink-muted">{sec.total}</span>
                  <span
                    className={`num text-[11px] font-semibold ${
                      tiltPositive ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    +{sec.positive}/-{sec.negative}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* News Sentiment & P&L Transmission Charts */}
      {news.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5" data-testid="news-analytics-charts">
          <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div>
                <h3 className="text-[13px] font-semibold text-nv-ink font-display">
                  Sector Sentiment Distribution
                </h3>
                <p className="text-[11px] text-nv-ink-muted">
                  Positive vs. Neutral vs. Negative headline tilt by sector · click to filter
                </p>
              </div>
            </div>
            <div className="h-[180px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={sectorChartData} margin={{ top: 6, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--nv-chart-grid)" vertical={false} />
                  <XAxis
                    dataKey="sector"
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
                    stackId="sent"
                    fill="#10B981"
                    maxBarSize={28}
                    cursor="pointer"
                    onClick={(entry: unknown) => {
                      const s = (entry as { sector?: string })?.sector;
                      if (s) setSectorFilter((prev) => (prev === s ? 'ALL' : s));
                    }}
                  />
                  <Bar
                    dataKey="neutral"
                    name="Neutral"
                    stackId="sent"
                    fill="#64748B"
                    maxBarSize={28}
                    cursor="pointer"
                    onClick={(entry: unknown) => {
                      const s = (entry as { sector?: string })?.sector;
                      if (s) setSectorFilter((prev) => (prev === s ? 'ALL' : s));
                    }}
                  />
                  <Bar
                    dataKey="negative"
                    name="Negative"
                    stackId="sent"
                    fill="#EF4444"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={28}
                    cursor="pointer"
                    onClick={(entry: unknown) => {
                      const s = (entry as { sector?: string })?.sector;
                      if (s) setSectorFilter((prev) => (prev === s ? 'ALL' : s));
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
                  P&amp;L Transmission Driver &amp; AI Conviction
                </h3>
                <p className="text-[11px] text-nv-ink-muted">
                  Headline count by affected financial line item vs. mean AI confidence (%)
                </p>
              </div>
            </div>
            <div className="h-[180px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={plTransmissionSeries} margin={{ top: 6, right: 8, left: -14, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--nv-chart-grid)" vertical={false} />
                  <XAxis
                    dataKey="lineItem"
                    tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                    axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                    tickLine={false}
                  />
                  <YAxis
                    yAxisId="left"
                    allowDecimals={false}
                    tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    domain={[0, 100]}
                    tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) => `${v}%`}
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
                    yAxisId="left"
                    dataKey="count"
                    name="Headlines"
                    fill="#38BDF8"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={32}
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="avgConfidence"
                    name="Avg Conviction %"
                    stroke="#F59E0B"
                    strokeWidth={2}
                    dot={{ r: 3.5 }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Live Analyze Custom Headline / Filing Panel */}
      <form
        onSubmit={handleAnalyzeHeadline}
        data-testid="custom-headline-form"
        className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[13px] font-semibold text-nv-ink font-display flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-nv-accent" />
              Analyze Custom Headline / Filing
            </h2>
            <p className="text-[11px] text-nv-ink-muted">
              Paste any breaking headline, BSE/NSE corporate announcement, or macro alert — scored via Gemini 3.8 Flash (with 3.5 Flash-Lite fallback) and mapped to exact P&amp;L line items
            </p>
          </div>
          <span className="num text-[11px] px-2 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted">
            Target: market_news
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5">
          <input
            type="text"
            value={headlineInput}
            onChange={(e) => setHeadlineInput(e.target.value)}
            placeholder="e.g., RBI cuts CRR by 50 bps releasing ₹1.16 lakh Cr durable liquidity; HDFC Bank & ICICI Bank NIM outlook improves..."
            aria-label="Breaking headline or corporate filing"
            className="lg:col-span-6 h-9 px-3 bg-nv-canvas border border-nv-border focus:border-nv-accent rounded-md text-xs text-nv-ink placeholder-nv-ink-subtle focus:outline-none"
          />
          <input
            type="text"
            value={sourceInput}
            onChange={(e) => setSourceInput(e.target.value)}
            placeholder="Wire / Exchange source"
            aria-label="Wire source"
            className="lg:col-span-2 h-9 px-3 bg-nv-canvas border border-nv-border focus:border-nv-accent rounded-md text-xs text-nv-ink focus:outline-none"
          />
          <div className="lg:col-span-2 flex items-center gap-1">
            <select
              value={tickerPickerValue}
              onChange={(e) => handleAddTargetTicker(e.target.value)}
              aria-label="Select optional target Nifty 500 ticker"
              className="w-full h-9 px-2.5 bg-nv-canvas border border-nv-border focus:border-nv-accent rounded-md text-xs text-nv-ink-2 focus:outline-none"
            >
              <option value="">+ Target Ticker (Optional)</option>
              {stocks.map((s) => (
                <option key={s.ticker} value={s.ticker}>
                  {s.ticker} · {s.sector ?? 'Unclassified'}
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            disabled={isScoring}
            className="lg:col-span-2 h-9 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-nv-on-primary bg-nv-primary hover:bg-nv-primary-hover disabled:opacity-60 rounded-md cursor-pointer whitespace-nowrap"
          >
            {isScoring ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>{isScoring ? 'Analyzing...' : 'Analyze Impact'}</span>
          </button>
        </div>

        {/* Selected Target Ticker Chips */}
        {selectedTargetTickers.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-nv-ink-muted">Tagged Target Tickers:</span>
            {selectedTargetTickers.map((t) => (
              <span
                key={t}
                className="num inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-nv-accent bg-nv-accent/10 border border-nv-accent/35 rounded"
              >
                {t}
                <button
                  type="button"
                  onClick={() => handleRemoveTargetTicker(t)}
                  aria-label={`Remove ${t}`}
                  className="hover:text-nv-ink cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
            {selectedTargetTickers.length < 4 && (
              <span className="text-[11px] text-nv-ink-subtle inline-flex items-center gap-0.5">
                <Plus className="w-3 h-3" /> Up to 4 tickers
              </span>
            )}
          </div>
        )}

        {errorText && (
          <div className="text-xs text-nv-negative bg-nv-negative/10 border border-nv-negative/30 rounded px-3 py-1.5">
            {errorText}
          </div>
        )}
        {statusNote && (
          <div className="text-xs text-nv-positive bg-nv-positive/10 border border-nv-positive/30 rounded px-3 py-1.5 flex items-center gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>{statusNote}</span>
          </div>
        )}
      </form>

      {/* Filter Bar + Institutional News Wire */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-nv-border flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {/* Source Category Pills */}
            <div className="flex flex-wrap items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
              {(
                [
                  { id: 'ALL', label: 'All Sources' },
                  { id: 'EXCHANGE_REG', label: 'Exchanges & Regulators' },
                  { id: 'INDIA_MEDIA', label: 'Indian Media' },
                  { id: 'GLOBAL_MACRO', label: 'Global & Macro' },
                  { id: 'AI_SCORED', label: 'AI Scored' },
                ] as const
              ).map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSourceCategoryFilter(cat.id)}
                  className={`px-2 py-1 text-[11px] rounded cursor-pointer whitespace-nowrap ${
                    sourceCategoryFilter === cat.id
                      ? 'bg-nv-accent/15 text-nv-accent font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {/* Specific Source Dropdown */}
            <select
              aria-label="Filter by news publication"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="h-7 px-2 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink cursor-pointer"
            >
              <option value="ALL">All Publications ({availableSources.length})</option>
              {availableSources.map((src) => (
                <option key={src} value={src}>
                  {src}
                </option>
              ))}
            </select>

            {/* Horizon Pills */}
            <div className="flex items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
              {(
                [
                  { id: 'ALL', label: 'All Horizons' },
                  { id: 'Tactical (1–5D)', label: 'Tactical' },
                  { id: 'Structural (1–4Q)', label: 'Structural' },
                ] as const
              ).map((h) => (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => setHorizonFilter(h.id)}
                  className={`px-2 py-1 text-[11px] rounded cursor-pointer whitespace-nowrap ${
                    horizonFilter === h.id
                      ? 'bg-nv-surface-2 text-nv-ink font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {h.label}
                </button>
              ))}
            </div>

            {/* Sentiment Pills */}
            <div className="flex items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
              {(['ALL', 'POSITIVE', 'NEUTRAL', 'NEGATIVE'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  data-testid={`news-sentiment-${s.toLowerCase()}`}
                  onClick={() => setSentimentFilter(s)}
                  className={`px-2.5 py-1 text-[11px] font-mono rounded cursor-pointer whitespace-nowrap ${
                    sentimentFilter === s
                      ? s === 'POSITIVE'
                        ? 'bg-nv-positive/20 text-nv-positive font-semibold'
                        : s === 'NEGATIVE'
                        ? 'bg-nv-negative/20 text-nv-negative font-semibold'
                        : 'bg-nv-surface-2 text-nv-ink font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>

            {/* Sector Pills */}
            <div className="flex flex-wrap items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border max-h-36 overflow-y-auto">
              {(['ALL', ...availableSectors] as const).map((sec) => (
                <button
                  key={sec}
                  type="button"
                  data-testid={`news-sector-${sec.toLowerCase()}`}
                  onClick={() => setSectorFilter(sec)}
                  className={`px-2 py-1 text-[11px] rounded cursor-pointer whitespace-nowrap ${
                    sectorFilter === sec
                      ? 'bg-nv-accent/15 text-nv-accent font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {sec === 'ALL' ? 'All Sectors' : sec}
                </button>
              ))}
            </div>
          </div>

          {/* Ticker / Keyword Search */}
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search ticker, P&L driver, keyword..."
              aria-label="Search scored news by ticker or keyword"
              className="w-full h-8 pl-8 pr-3 bg-nv-canvas border border-nv-border focus:border-nv-accent rounded text-xs text-nv-ink placeholder-nv-ink-subtle focus:outline-none"
            />
          </div>
        </div>

        <div className="px-4 py-2 bg-nv-chrome border-b border-nv-border flex items-center justify-between text-[11px] text-nv-ink-muted">
          <span>
            AI-Scored Institutional Wire ·{' '}
            <strong className="num text-nv-ink">{filteredNews.length}</strong> of{' '}
            <span className="num">{news.length}</span> items
          </span>
          {(sentimentFilter !== 'ALL' ||
            sectorFilter !== 'ALL' ||
            sourceCategoryFilter !== 'ALL' ||
            sourceFilter !== 'ALL' ||
            horizonFilter !== 'ALL' ||
            searchQuery) && (
            <button
              type="button"
              onClick={() => {
                setSentimentFilter('ALL');
                setSectorFilter('ALL');
                setSourceCategoryFilter('ALL');
                setSourceFilter('ALL');
                setHorizonFilter('ALL');
                setSearchQuery('');
              }}
              className="text-nv-accent hover:underline cursor-pointer text-[11px]"
            >
              Reset filters
            </button>
          )}
        </div>

        {/* Scored News Cards */}
        <div className="divide-y divide-nv-border/60">
          {filteredNews.length === 0 ? (
            <div className="p-8 text-center text-xs text-nv-ink-subtle">
              No news headlines match your current Sentiment, Sector, or Ticker filter.
            </div>
          ) : (
            filteredNews.map((item) => {
              const isStructural = item.impactHorizon === 'Structural (1–4Q)';
              return (
                <article
                  key={item.id}
                  data-testid={`news-card-${item.id}`}
                  className="p-4 space-y-2.5 hover:bg-nv-surface-hover/70 transition-colors"
                >
                  {/* Top Metadata Strip */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <SentimentBadge sentiment={item.sentiment} />

                      {/* Conviction Score Pill */}
                      <span className="num inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-semibold bg-nv-canvas border border-nv-border rounded text-nv-ink">
                        <span>Conviction {item.confidencePct}%</span>
                        <span className="w-10 h-1.5 bg-nv-surface-2 rounded-full overflow-hidden inline-block">
                          <span
                            style={{ width: `${Math.min(100, Math.max(0, item.confidencePct))}%` }}
                            className={`block h-full ${
                              item.sentiment === 'POSITIVE'
                                ? 'bg-nv-positive'
                                : item.sentiment === 'NEGATIVE'
                                ? 'bg-nv-negative'
                                : 'bg-nv-ink-muted'
                            }`}
                          />
                        </span>
                      </span>

                      {/* Impact Horizon Pill */}
                      <span
                        className={`num inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border whitespace-nowrap ${
                          isStructural
                            ? 'bg-nv-info/10 text-nv-info border-nv-info/30'
                            : 'bg-nv-accent/10 text-nv-accent border-nv-accent/30'
                        }`}
                      >
                        <Clock className="w-3 h-3" />
                        {item.impactHorizon}
                      </span>

                      {item.isCustomAnalyzed && (
                        <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-[#A78BFA]/15 text-[#A78BFA] border border-[#A78BFA]/35">
                          LIVE AI SCORED
                        </span>
                      )}
                    </div>

                    <span className="num text-[11px] text-nv-ink-muted whitespace-nowrap">
                      {item.publishedAt}
                    </span>
                  </div>

                  {/* Headline & Institutional Summary */}
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      {item.url ? (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-sm font-semibold text-nv-ink hover:text-nv-accent leading-snug inline-flex items-center gap-1.5"
                        >
                          <span>{item.headline}</span>
                          <ExternalLink className="w-3.5 h-3.5 shrink-0 text-nv-ink-subtle" />
                        </a>
                      ) : (
                        <h3 className="text-sm font-semibold text-nv-ink leading-snug">
                          {item.headline}
                        </h3>
                      )}

                      {!item.isCustomAnalyzed && (
                        <button
                          type="button"
                          onClick={() => handleDeepScoreItem(item)}
                          disabled={deepScoringId === item.id}
                          title="Run Gemini Institutional Deep Score on this headline"
                          className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-nv-accent/10 hover:bg-nv-accent/20 border border-nv-accent/30 text-[10.5px] font-semibold text-nv-accent cursor-pointer disabled:opacity-50"
                        >
                          {deepScoringId === item.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Sparkles className="w-3 h-3" />
                          )}
                          AI Deep Score
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-nv-ink-muted leading-relaxed mt-1">
                      {item.impactSummary}
                    </p>
                  </div>

                  {/* P&L Transmission Note Callout */}
                  <div className="bg-nv-canvas border border-nv-border rounded-md px-3 py-2 flex flex-col sm:flex-row sm:items-center gap-2">
                    <span
                      className={`num inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide rounded border shrink-0 whitespace-nowrap ${
                        PL_BADGE_STYLES[item.plLineItem] ?? PL_BADGE_STYLES.Revenue
                      }`}
                    >
                      <FileSpreadsheet className="w-3 h-3" />
                      P&amp;L: {item.plLineItem}
                    </span>
                    <span className="text-xs text-nv-ink-2 leading-snug">
                      {item.plTransmissionNote}
                    </span>
                  </div>

                  {/* Bottom Tags & Wire Source */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {item.affectedSectors.map((sec) => (
                        <SectorBadge key={sec} sector={sec} />
                      ))}
                      {item.affectedTickers.map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => onInspectStock(t)}
                          className="num px-1.5 py-0.5 text-[11px] font-semibold text-nv-accent bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded cursor-pointer"
                        >
                          {t}
                        </button>
                      ))}
                    </div>

                    <div className="text-[11px] text-nv-ink-subtle flex items-center gap-2">
                      <span>Source: {item.source}</span>
                      {item.modelUsed && (
                        <span className="num text-nv-ink-subtle">· {item.modelUsed}</span>
                      )}
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
