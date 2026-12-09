import React, { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  Calculator,
  CandlestickChart,
  Copy,
  Check,
  Eye,
  Loader2,
  X,
} from 'lucide-react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { StockRecord } from '../../types/market';
import type { StockStageAnalysis } from '../../utils/stageAnalysisEngine';
import { formatInr, formatInrCr, formatSignedPct } from '../../utils/analytics';
import { getDisplaySector } from '../../utils/stockDisplay';
import { GradeBadge, SectorBadge } from '../ui/Badges';

interface QuickChartDrawerProps {
  stock: StockRecord | null;
  stageAnalysis?: StockStageAnalysis | null;
  isWatchlisted?: boolean;
  onClose: () => void;
  onToggleWatchlist?: (ticker: string) => void;
  onOpenSupercharts?: (ticker: string) => void;
  onOpenPositionSizer?: (ticker: string, stopPrice?: number) => void;
  onInspectFull?: (ticker: string) => void;
}

interface OhlcPoint {
  date: string;
  close: number;
  high: number;
  low: number;
  volume: number;
  ma20?: number | null;
  ma50?: number | null;
  ma150?: number | null;
}

function computeRollingSma(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = Math.round((sum / period) * 100) / 100;
  }
  return out;
}

export const QuickChartDrawer: React.FC<QuickChartDrawerProps> = ({
  stock,
  stageAnalysis,
  isWatchlisted = false,
  onClose,
  onToggleWatchlist,
  onOpenSupercharts,
  onOpenPositionSizer,
  onInspectFull,
}) => {
  const [range, setRange] = useState<'3mo' | '6mo' | '1y' | '2y'>('1y');
  const [loading, setLoading] = useState(false);
  const [bars, setBars] = useState<OhlcPoint[]>([]);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const ticker = stock?.ticker;
    if (!ticker) return;
    let cancelled = false;
    async function load(sym: string) {
      setLoading(true);
      try {
        const res = await fetch(
          `/api/market/ohlcv-history?symbol=${encodeURIComponent(sym)}&range=${range}&interval=1d`
        );
        const data = (await res.json()) as { ok?: boolean; bars?: Array<{ date: string; close: number; high: number; low: number; volume: number }> };
        if (cancelled) return;
        if (data.ok && Array.isArray(data.bars) && data.bars.length > 0) {
          const closes = data.bars.map((b) => b.close);
          const ma20 = computeRollingSma(closes, 20);
          const ma50 = computeRollingSma(closes, 50);
          const ma150 = computeRollingSma(closes, 150);
          setBars(
            data.bars.map((b, idx) => ({
              date: b.date,
              close: b.close,
              high: b.high,
              low: b.low,
              volume: b.volume,
              ma20: ma20[idx],
              ma50: ma50[idx],
              ma150: ma150[idx],
            }))
          );
        } else {
          setBars([]);
        }
      } catch {
        if (!cancelled) setBars([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load(ticker);
    return () => {
      cancelled = true;
    };
  }, [stock?.ticker, range]);

  useEffect(() => {
    if (!stock) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stock, onClose]);

  const fallbackBars = useMemo(() => {
    if (!stock) return [];
    if (bars.length > 0) return bars;
    const hist = stock.priceHistory ?? stock.priceHistory12m?.map((m) => ({ date: m.month, close: m.close })) ?? [];
    return hist.map((p) => ({
      date: p.date,
      close: p.close,
      high: p.close,
      low: p.close,
      volume: 0,
    }));
  }, [bars, stock]);

  if (!stock) return null;

  const handleCopy = () => {
    navigator.clipboard?.writeText(stock.ticker).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex justify-end"
      onClick={onClose}
      data-testid="quick-chart-drawer"
    >
      <div
        className="w-full max-w-[680px] h-full bg-nv-surface border-l border-nv-border-strong shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Bar */}
        <div className="px-4 py-3 border-b border-nv-border bg-nv-chrome flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-base font-bold text-nv-ink">{stock.ticker}</span>
              <GradeBadge grade={stock.vgmGrade} />
              <SectorBadge sector={getDisplaySector(stock)} />
              {stageAnalysis && (
                <span className="px-1.5 py-0.5 text-[10.5px] font-mono font-semibold rounded bg-nv-positive/15 text-nv-positive border border-nv-positive/35">
                  {stageAnalysis.stageShortBadge} · RS {stageAnalysis.rsRating}
                </span>
              )}
              <button
                type="button"
                onClick={handleCopy}
                title="Copy NSE ticker"
                className="p-1 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-canvas cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-nv-positive" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
            <div className="text-[11px] text-nv-ink-muted truncate mt-0.5">
              {stock.name} · MCap {formatInrCr(stock.marketCapCr)}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick chart"
            className="p-1.5 rounded-md text-nv-ink-muted hover:text-nv-ink hover:bg-nv-canvas cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Live Price + Key Action Strip */}
        <div className="px-4 py-2.5 border-b border-nv-border bg-nv-canvas/60 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-baseline gap-2.5">
            <span className="font-mono text-xl font-bold text-nv-ink">{formatInr(stock.cmp)}</span>
            <span
              className={`font-mono text-xs font-semibold ${
                stock.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
              }`}
            >
              {formatSignedPct(stock.change1dPct)}
            </span>
            <span className="text-[11px] text-nv-ink-muted font-mono">
              52W: {formatInr(stock.low52w)} – {formatInr(stock.high52w)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {onToggleWatchlist && (
              <button
                type="button"
                onClick={() => onToggleWatchlist(stock.ticker)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border cursor-pointer ${
                  isWatchlisted
                    ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/40'
                    : 'bg-nv-surface text-nv-ink-2 border-nv-border hover:text-nv-ink'
                }`}
              >
                {isWatchlisted ? <BookmarkCheck className="w-3.5 h-3.5" /> : <Bookmark className="w-3.5 h-3.5" />}
                <span>{isWatchlisted ? 'Watchlisted' : 'Watchlist'}</span>
              </button>
            )}
            {onOpenPositionSizer && (
              <button
                type="button"
                onClick={() => onOpenPositionSizer(stock.ticker, stageAnalysis?.setup.stopLoss)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border border-nv-accent/40 bg-nv-accent/15 text-nv-accent hover:bg-nv-accent/25 cursor-pointer"
              >
                <Calculator className="w-3.5 h-3.5" />
                <span>Size It</span>
              </button>
            )}
            {onOpenSupercharts && (
              <button
                type="button"
                onClick={() => {
                  onOpenSupercharts(stock.ticker);
                  onClose();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border border-nv-info/40 bg-nv-info/15 text-nv-info hover:bg-nv-info/25 cursor-pointer"
              >
                <CandlestickChart className="w-3.5 h-3.5" />
                <span>Supercharts</span>
              </button>
            )}
            {onInspectFull && (
              <button
                type="button"
                onClick={() => {
                  onInspectFull(stock.ticker);
                  onClose();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border border-nv-border bg-nv-surface text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Full Dossier</span>
              </button>
            )}
          </div>
        </div>

        {/* Chart Area */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 text-[11px] font-mono text-nv-ink-muted">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-0.5 bg-sky-400 inline-block" /> Close
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-0.5 bg-amber-400 inline-block" /> 20 EMA/MA
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-0.5 bg-emerald-400 inline-block" /> 50 DMA
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-0.5 bg-rose-400 inline-block" /> 150 DMA
              </span>
            </div>

            <div className="inline-flex items-center gap-1 bg-nv-canvas border border-nv-border rounded p-0.5">
              {(['3mo', '6mo', '1y', '2y'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRange(r)}
                  className={`px-2 py-0.5 text-[11px] font-mono rounded cursor-pointer ${
                    range === r
                      ? 'bg-nv-primary text-nv-on-primary font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {r.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <div className="h-[300px] bg-nv-canvas border border-nv-border rounded-lg p-2.5">
            {loading ? (
              <div className="h-full flex items-center justify-center gap-2 text-xs text-nv-ink-muted">
                <Loader2 className="w-4 h-4 animate-spin text-nv-info" />
                <span>Loading daily price &amp; moving averages...</span>
              </div>
            ) : fallbackBars.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-nv-ink-muted">
                No historical OHLCV bars available. Open Supercharts for live intraday feed.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={fallbackBars} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
                  <defs>
                    <linearGradient id="quickChartGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#38bdf8" stopOpacity={0.25} />
                      <stop offset="95%" stopColor="#38bdf8" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 10, fill: '#94a3b8' }}
                    minTickGap={32}
                  />
                  <YAxis
                    domain={['auto', 'auto']}
                    tick={{ fontSize: 10, fill: '#94a3b8' }}
                    width={58}
                    tickFormatter={(v) => `₹${Math.round(Number(v))}`}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--nv-surface, #0f172a)',
                      border: '1px solid var(--nv-border, #334155)',
                      borderRadius: '8px',
                      fontSize: '11px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="close"
                    stroke="#38bdf8"
                    strokeWidth={2}
                    fill="url(#quickChartGrad)"
                    name="Close"
                  />
                  <Line type="monotone" dataKey="ma20" stroke="#f59e0b" dot={false} strokeWidth={1.3} name="20 MA" />
                  <Line type="monotone" dataKey="ma50" stroke="#10b981" dot={false} strokeWidth={1.4} name="50 DMA" />
                  <Line type="monotone" dataKey="ma150" stroke="#f43f5e" dot={false} strokeWidth={1.4} name="150 DMA" />
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </div>

          {/* Moving Average & Actionable Trade Levels */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="bg-nv-canvas border border-nv-border rounded-lg px-3 py-2">
              <div className="text-[10px] uppercase text-nv-ink-subtle">50-DMA</div>
              <div className="font-mono text-xs font-bold text-nv-ink mt-0.5">
                {formatInr(stock.dma50)}
              </div>
              <div className={`text-[10px] font-mono ${stock.above50Dma ? 'text-nv-positive' : 'text-nv-negative'}`}>
                {stock.above50Dma ? 'Above 50D' : 'Below 50D'}
              </div>
            </div>
            <div className="bg-nv-canvas border border-nv-border rounded-lg px-3 py-2">
              <div className="text-[10px] uppercase text-nv-ink-subtle">200-DMA</div>
              <div className="font-mono text-xs font-bold text-nv-ink mt-0.5">
                {formatInr(stock.dma200)}
              </div>
              <div className={`text-[10px] font-mono ${stock.above200Dma ? 'text-nv-positive' : 'text-nv-negative'}`}>
                {stock.above200Dma ? 'Above 200D' : 'Below 200D'}
              </div>
            </div>
            <div className="bg-nv-canvas border border-nv-border rounded-lg px-3 py-2">
              <div className="text-[10px] uppercase text-nv-ink-subtle">Delivery %</div>
              <div className="font-mono text-xs font-bold text-nv-ink mt-0.5">
                {stock.deliveryPct.toFixed(1)}%
              </div>
              <div className="text-[10px] font-mono text-nv-ink-muted">
                RSI {stock.swingRsi14 ? Math.round(stock.swingRsi14) : '—'}
              </div>
            </div>
            <div className="bg-nv-canvas border border-nv-border rounded-lg px-3 py-2">
              <div className="text-[10px] uppercase text-nv-ink-subtle">1M / 3M / 1Y</div>
              <div className="font-mono text-[11px] font-bold text-nv-ink mt-0.5">
                {formatSignedPct(stock.change1mPct)} / {formatSignedPct(stock.change3mPct)}
              </div>
              <div className="text-[10px] font-mono text-nv-ink-muted">
                1Y: {formatSignedPct(stock.change1yPct ?? 0)}
              </div>
            </div>
          </div>

          {stageAnalysis && (
            <div className="bg-nv-canvas border border-nv-border rounded-lg p-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-nv-ink">
                <span>Actionable Execution Levels ({stageAnalysis.setup.pattern ?? 'Structural'})</span>
                <span className="font-mono text-nv-accent">
                  {stageAnalysis.checklistPassed}/{stageAnalysis.checklistTotal} Stage Checks
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2 text-[11px] font-mono">
                <div>
                  <span className="text-nv-ink-subtle block">Trigger</span>
                  <strong className="text-nv-ink">{formatInr(stageAnalysis.setup.triggerPrice)}</strong>
                </div>
                <div>
                  <span className="text-nv-ink-subtle block">Stop Loss</span>
                  <strong className="text-nv-negative">{formatInr(stageAnalysis.setup.stopLoss)}</strong>
                </div>
                <div>
                  <span className="text-nv-ink-subtle block">Risk %</span>
                  <strong className="text-nv-accent">{stageAnalysis.setup.riskPct}%</strong>
                </div>
                <div>
                  <span className="text-nv-ink-subtle block">2R Target</span>
                  <strong className="text-nv-positive">{formatInr(stageAnalysis.setup.target2R)}</strong>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
