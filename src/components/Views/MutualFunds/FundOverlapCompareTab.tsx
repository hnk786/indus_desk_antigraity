import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpDown, GitCompareArrows, Loader2, Plus, X } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { computeFundOverlapComparison } from '../../../../server/engines/mfEngine';
import type { FundOverlapComparisonResult, MutualFundScheme } from '../../../types/market';
import { formatInrCr, formatSignedPct } from '../../../utils/analytics';

interface FundOverlapCompareTabProps {
  schemes: MutualFundScheme[];
  onInspectStock: (ticker: string) => void;
  onOpenSchemeInTracker: (schemeCode: string) => void;
}

const COMPARE_COLORS = ['#2563EB', '#10B981', '#F59E0B', '#A78BFA', '#FB7185'] as const;

function shortFundLabel(name: string): string {
  return name
    .replace(/-Reg\(G\)$/i, '')
    .replace(/\s+Fund$/i, '')
    .replace(/\s+Direct$/i, '')
    .slice(0, 22);
}

function overlapCellStyle(pct: number, isDiagonal: boolean): string {
  if (isDiagonal) {
    return 'bg-nv-surface-2 text-nv-ink-muted border-nv-border-strong';
  }
  if (pct >= 50) {
    return 'bg-nv-negative/15 text-nv-negative border-nv-negative/40';
  }
  if (pct >= 30) {
    return 'bg-nv-accent/15 text-nv-accent border-nv-accent/40';
  }
  if (pct >= 12) {
    return 'bg-[#14B8A6]/15 text-teal-700 dark:text-teal-300 border-[#14B8A6]/35';
  }
  return 'bg-nv-canvas text-nv-ink-muted border-nv-border';
}

export const FundOverlapCompareTab: React.FC<FundOverlapCompareTabProps> = ({
  schemes,
  onInspectStock,
  onOpenSchemeInTracker,
}) => {
  const equityAndIndexSchemes = useMemo(
    () =>
      schemes
        .filter((s) => s.assetClass !== 'Debt')
        .sort((a, b) => b.aumCr - a.aumCr),
    [schemes]
  );

  // Build smart dynamic presets from the live RupeeVest universe
  const presetBaskets = useMemo(() => {
    const pickTop = (predicate: (s: MutualFundScheme) => boolean, n: number) =>
      equityAndIndexSchemes.filter(predicate).slice(0, n).map((s) => s.schemeCode);

    const flexiTop = pickTop((s) => s.category === 'Flexi Cap', 2);
    const largeTop = pickTop((s) => s.category === 'Large Cap', 3);
    const midTop = pickTop((s) => s.category === 'Mid Cap', 2);
    const smallTop = pickTop((s) => s.category === 'Small Cap', 2);
    const fallback3 = equityAndIndexSchemes.slice(0, 3).map((s) => s.schemeCode);

    return [
      {
        id: 'flexi-bluechip',
        label: 'Flexi & Large Cap (3)',
        codes:
          flexiTop.length >= 2 && largeTop.length >= 1
            ? [flexiTop[0], flexiTop[1], largeTop[0]]
            : fallback3,
      },
      {
        id: 'large-caps',
        label: 'Top Large Caps (3)',
        codes: largeTop.length >= 3 ? largeTop : fallback3,
      },
      {
        id: 'mid-small',
        label: 'Mid vs Small Cap (4)',
        codes:
          midTop.length >= 2 && smallTop.length >= 2
            ? [...midTop, ...smallTop]
            : equityAndIndexSchemes.slice(0, 4).map((s) => s.schemeCode),
      },
    ];
  }, [equityAndIndexSchemes]);

  const [selectedCodes, setSelectedCodes] = useState<string[]>([]);
  const [sharedOnly, setSharedOnly] = useState<boolean>(true);
  const [sortKey, setSortKey] = useState<string>('minSharedWeight');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [liveComparison, setLiveComparison] = useState<FundOverlapComparisonResult | null>(null);
  const [loading, setLoading] = useState<boolean>(false);

  // Initialize default selection once live schemes are available
  useEffect(() => {
    if (equityAndIndexSchemes.length < 2) return;
    const valid = new Set(schemes.map((s) => s.schemeCode));
    setSelectedCodes((prev) => {
      const kept = prev.filter((c) => valid.has(c));
      if (kept.length >= 2) return kept;
      return presetBaskets[0]?.codes ?? equityAndIndexSchemes.slice(0, 3).map((s) => s.schemeCode);
    });
  }, [schemes, equityAndIndexSchemes, presetBaskets]);

  // Fetch live RupeeVest portfolio overlap whenever selectedCodes changes
  useEffect(() => {
    if (selectedCodes.length < 2) return;
    let active = true;
    setLoading(true);
    fetch('/api/mutual-funds/overlap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schemeCodes: selectedCodes }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data?.matrix) return;
        setLiveComparison(data as FundOverlapComparisonResult);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedCodes]);

  const localComparison = useMemo(
    () => computeFundOverlapComparison(schemes, selectedCodes),
    [schemes, selectedCodes]
  );

  const comparison = liveComparison ?? localComparison;

  const availableToAdd = useMemo(
    () =>
      equityAndIndexSchemes
        .filter((s) => !comparison.schemes.some((c) => c.schemeCode === s.schemeCode))
        .slice(0, 200),
    [equityAndIndexSchemes, comparison.schemes]
  );

  const matrixLookup = useMemo(() => {
    const map = new Map<string, { overlapPct: number; sharedStockCount: number }>();
    for (const cell of comparison.matrix) {
      map.set(`${cell.rowCode}::${cell.colCode}`, {
        overlapPct: cell.overlapPct,
        sharedStockCount: cell.sharedStockCount,
      });
    }
    return map;
  }, [comparison.matrix]);

  const handleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'ticker' ? 'asc' : 'desc');
    }
  };

  const displayedStocks = useMemo(() => {
    const base = sharedOnly
      ? comparison.overlappingStocks.filter((r) => r.heldByCount >= 2)
      : comparison.overlappingStocks;

    return [...base].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'ticker') {
        cmp = a.ticker.localeCompare(b.ticker);
      } else if (sortKey === 'heldByCount') {
        cmp = a.heldByCount - b.heldByCount || a.minSharedWeight - b.minSharedWeight;
      } else if (sortKey === 'minSharedWeight') {
        cmp = a.minSharedWeight - b.minSharedWeight || a.heldByCount - b.heldByCount;
      } else if (sortKey === 'avgWeight') {
        cmp = a.avgWeight - b.avgWeight;
      } else {
        cmp = (a.weights[sortKey] ?? 0) - (b.weights[sortKey] ?? 0);
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [comparison.overlappingStocks, sharedOnly, sortKey, sortDir]);

  const activeSchemes = comparison.schemes;

  return (
    <div className="space-y-3.5" data-testid="mf-overlap-compare-panel">
      {/* Multi-Fund Selector (2 to 5 funds) + One-Click Presets */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <GitCompareArrows className="w-4 h-4 text-nv-accent shrink-0" />
            <div>
              <h2 className="text-[14px] font-semibold text-nv-ink font-display">
                Fund Compare &amp; Weighted Stock Overlap Matrix
              </h2>
              <p className="text-[11px] text-nv-ink-muted">
                Select 2 to 5 mutual funds · Exact weighted overlap = Σ min(Weight A, Weight B) across shared stocks
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {loading && (
              <span className="inline-flex items-center gap-1 text-[11px] font-mono text-nv-accent mr-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Computing live overlap...
              </span>
            )}
            <span className="text-[11px] font-mono uppercase text-nv-ink-subtle mr-1">Presets:</span>
            {presetBaskets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                data-testid={`mf-overlap-preset-${preset.id}`}
                onClick={() => setSelectedCodes(preset.codes)}
                className="px-2 py-1 rounded text-[11px] font-mono bg-nv-canvas border border-nv-border hover:border-nv-accent/40 text-nv-ink-2 hover:text-nv-ink cursor-pointer transition-colors"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        {/* Selected Fund Chips + Add Fund Selector */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-nv-border/80">
          {activeSchemes.map((s, idx) => (
            <div
              key={s.schemeCode}
              className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-nv-canvas border border-nv-border text-xs text-nv-ink"
            >
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: COMPARE_COLORS[idx % COMPARE_COLORS.length] }}
              />
              <button
                type="button"
                onClick={() => onOpenSchemeInTracker(s.schemeCode)}
                className="font-medium hover:text-nv-accent cursor-pointer"
                title="Open in 4M Portfolio Tracker"
              >
                {s.schemeName}
              </button>
              <span className="text-[11px] font-mono text-nv-ink-muted">({s.category})</span>
              {activeSchemes.length > 2 && (
                <button
                  type="button"
                  aria-label={`Remove ${s.schemeName} from overlap compare`}
                  onClick={() =>
                    setSelectedCodes((prev) => prev.filter((c) => c !== s.schemeCode))
                  }
                  className="text-nv-ink-subtle hover:text-nv-negative cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          ))}

          {activeSchemes.length < 5 && availableToAdd.length > 0 && (
            <div className="inline-flex items-center gap-1">
              <Plus className="w-3.5 h-3.5 text-nv-accent" />
              <select
                aria-label="Add mutual fund to overlap comparison"
                data-testid="mf-overlap-add-select"
                value=""
                onChange={(e) => {
                  const code = e.target.value;
                  if (code && activeSchemes.length < 5 && !selectedCodes.includes(code)) {
                    setSelectedCodes((prev) => [...prev, code]);
                  }
                }}
                className="h-7 px-2 bg-nv-canvas border border-nv-border hover:border-nv-accent/40 rounded text-[11px] text-nv-ink focus:outline-none focus:border-nv-accent"
              >
                <option value="">Add Fund ({activeSchemes.length}/5)...</option>
                {availableToAdd.map((s) => (
                  <option key={s.schemeCode} value={s.schemeCode}>
                    {s.schemeName} ({s.category})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Upper Grid: N x N Overlap Matrix + Sector Weight Grouped Bar Chart */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-stretch">
        {/* Left 6 Cols: Pairwise Weighted Overlap Matrix */}
        <div className="xl:col-span-6 bg-nv-surface border border-nv-border rounded-lg p-3.5 flex flex-col justify-between gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[13px] font-semibold text-nv-ink font-display">
                Pairwise Weighted Portfolio Overlap Matrix
              </h3>
              <p className="text-[11px] text-nv-ink-muted">
                High overlap (&gt;50% crimson) signals redundant portfolio diversification
              </p>
            </div>
            <div className="flex items-center gap-2 text-[11px] font-mono text-nv-ink-muted">
              <span className="text-[#5EEAD4]">■ 12–29%</span>
              <span className="text-[#FCD34D]">■ 30–49%</span>
              <span className="text-[#FCA5A5]">■ ≥50%</span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-separate border-spacing-1.5" data-testid="mf-overlap-matrix">
              <thead>
                <tr>
                  <th className="text-left text-[11px] font-mono uppercase text-nv-ink-subtle px-1.5 py-1">
                    Scheme
                  </th>
                  {activeSchemes.map((col, cIdx) => (
                    <th
                      key={col.schemeCode}
                      className="text-center text-[11px] font-mono text-nv-ink-2 px-1.5 py-1 max-w-[105px] truncate"
                      title={col.schemeName}
                    >
                      <span
                        className="inline-block w-2 h-2 rounded-full mr-1 align-middle"
                        style={{ backgroundColor: COMPARE_COLORS[cIdx % COMPARE_COLORS.length] }}
                      />
                      {shortFundLabel(col.schemeName).split(' ').slice(0, 2).join(' ')}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {activeSchemes.map((row, rIdx) => (
                  <tr key={row.schemeCode}>
                    <td
                      className="text-left text-[11px] font-medium text-nv-ink pr-2 whitespace-nowrap max-w-[140px] truncate"
                      title={row.schemeName}
                    >
                      <span
                        className="inline-block w-2 h-2 rounded-full mr-1.5 align-middle"
                        style={{ backgroundColor: COMPARE_COLORS[rIdx % COMPARE_COLORS.length] }}
                      />
                      {shortFundLabel(row.schemeName)}
                    </td>
                    {activeSchemes.map((col) => {
                      const isDiag = row.schemeCode === col.schemeCode;
                      const cell = matrixLookup.get(`${row.schemeCode}::${col.schemeCode}`) ?? {
                        overlapPct: isDiag ? 100 : 0,
                        sharedStockCount: 0,
                      };
                      return (
                        <td
                          key={col.schemeCode}
                          className={`text-center px-2 py-2 rounded border ${overlapCellStyle(
                            cell.overlapPct,
                            isDiag
                          )}`}
                        >
                          <div className="num text-[13px] font-bold leading-tight">
                            {cell.overlapPct.toFixed(1)}%
                          </div>
                          <div className="num text-[11px] opacity-80">
                            {isDiag ? `${cell.sharedStockCount} stocks` : `${cell.sharedStockCount} shared`}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right 6 Cols: Sector Weight Comparison Bar Chart */}
        <div className="xl:col-span-6 bg-nv-surface border border-nv-border rounded-lg p-3.5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-2">
            <div>
              <h3 className="text-[13px] font-semibold text-nv-ink font-display">
                Sector Weight Comparison (% of AUM)
              </h3>
              <p className="text-[11px] text-nv-ink-muted">
                Active Nov 26 AMFI sector tilt across compared schemes
              </p>
            </div>
          </div>

          <div className="h-[235px] w-full bg-nv-canvas border border-nv-border rounded-md p-2.5">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={comparison.sectorComparison}
                margin={{ top: 8, right: 12, left: 0, bottom: 2 }}
              >
                <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="sector"
                  stroke="var(--nv-border-strong)"
                  tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10.5, fontFamily: 'JetBrains Mono, monospace' }}
                />
                <YAxis
                  stroke="var(--nv-border-strong)"
                  tickFormatter={(v) => `${v}%`}
                  tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                  width={38}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--nv-chart-tooltip-bg)',
                    borderColor: 'var(--nv-chart-tooltip-border)',
                    borderRadius: 6,
                    fontSize: 11,
                    fontFamily: 'JetBrains Mono, monospace',
                  }}
                  formatter={(value: unknown, name: unknown) => {
                    const scheme = activeSchemes.find((s) => s.schemeCode === name);
                    return [`${Number(value).toFixed(1)}%`, scheme?.schemeName ?? String(name)];
                  }}
                />
                {activeSchemes.map((s, idx) => (
                  <Bar
                    key={s.schemeCode}
                    dataKey={s.schemeCode}
                    name={s.schemeCode}
                    fill={COMPARE_COLORS[idx % COMPARE_COLORS.length]}
                    radius={[3, 3, 0, 0]}
                    maxBarSize={20}
                    isAnimationActive={false}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Side-by-Side Risk & Style Comparison Table */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="px-3.5 py-2 border-b border-nv-border bg-nv-chrome/60 flex items-center justify-between">
          <span className="text-[11px] font-mono uppercase tracking-wider text-nv-ink">
            Side-by-Side Risk, Cost &amp; Market-Cap Style Comparison
          </span>
          <span className="num text-[11px] text-nv-ink-muted">
            Direct Growth · {activeSchemes.length} schemes
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs" data-testid="mf-risk-style-table">
            <thead className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
              <tr>
                <th className="text-left px-3 py-2 font-medium">Scheme</th>
                <th className="text-left px-2 py-2 font-medium">Rating</th>
                <th className="text-right px-2.5 py-2 font-medium">AUM (Cr)</th>
                <th className="text-right px-2.5 py-2 font-medium">TER %</th>
                <th className="text-right px-2.5 py-2 font-medium">3Y CAGR</th>
                <th className="text-right px-2.5 py-2 font-medium">Alpha</th>
                <th className="text-right px-2.5 py-2 font-medium">Beta</th>
                <th className="text-right px-2.5 py-2 font-medium">Sharpe</th>
                <th className="text-left px-3 py-2 font-medium min-w-[175px]">Large / Mid / Small Split</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {activeSchemes.map((s, idx) => (
                <tr key={s.schemeCode} className="hover:bg-nv-surface-hover/70">
                  <td className="px-3 py-2 max-w-[230px]">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: COMPARE_COLORS[idx % COMPARE_COLORS.length] }}
                      />
                      <span className="font-semibold text-nv-ink truncate">{s.schemeName}</span>
                    </div>
                    <div className="text-[11px] text-nv-ink-muted pl-4">{s.category}</div>
                  </td>
                  <td className="px-2 py-2 whitespace-nowrap">
                    <span className="num font-mono text-[11px] font-semibold text-nv-accent">
                      {s.starRating ? `${s.starRating}★` : 'Unrated'}
                    </span>
                  </td>
                  <td className="num text-right px-2.5 py-2 text-nv-ink whitespace-nowrap">
                    {formatInrCr(s.aumCr)}
                  </td>
                  <td className="num text-right px-2.5 py-2 text-nv-ink-2 whitespace-nowrap">
                    {s.expenseRatio.toFixed(2)}%
                  </td>
                  <td className="num text-right px-2.5 py-2 font-semibold text-nv-positive whitespace-nowrap">
                    {formatSignedPct(s.return3yPct, 1)}
                  </td>
                  <td
                    className={`num text-right px-2.5 py-2 font-semibold whitespace-nowrap ${
                      s.alpha >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    {formatSignedPct(s.alpha, 2)}
                  </td>
                  <td className="num text-right px-2.5 py-2 text-nv-ink-2 whitespace-nowrap">
                    {s.beta.toFixed(2)}
                  </td>
                  <td className="num text-right px-2.5 py-2 font-semibold text-nv-ink whitespace-nowrap">
                    {s.sharpe.toFixed(2)}
                  </td>
                  <td className="px-3 py-2">
                    <div className="space-y-1">
                      <div className="w-full h-1.5 rounded-full bg-nv-canvas overflow-hidden flex">
                        <div style={{ width: `${s.largeCapPct}%` }} className="bg-nv-positive h-full" />
                        <div style={{ width: `${s.midCapPct}%` }} className="bg-nv-accent h-full" />
                        <div style={{ width: `${s.smallCapPct}%` }} className="bg-nv-info h-full" />
                      </div>
                      <div className="num text-[11px] text-nv-ink-muted flex items-center gap-2">
                        <span className="text-nv-positive">L {s.largeCapPct}%</span>
                        <span className="text-nv-accent">M {s.midCapPct}%</span>
                        <span className="text-nv-info">S {s.smallCapPct}%</span>
                      </div>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Sortable Overlapping Stocks Table */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="px-3.5 py-2.5 border-b border-nv-border bg-nv-chrome/60 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-mono uppercase tracking-wider text-nv-ink">
              Overlapping Equity Holdings Breakdown
            </span>
            <span className="num text-[11px] text-nv-ink-muted">
              ({displayedStocks.length} stocks)
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSharedOnly(true)}
              className={`px-2.5 py-1 rounded text-[11px] font-mono border cursor-pointer transition-colors ${
                sharedOnly
                  ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                  : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
              }`}
            >
              Shared Stocks (≥2 Funds)
            </button>
            <button
              type="button"
              onClick={() => setSharedOnly(false)}
              className={`px-2.5 py-1 rounded text-[11px] font-mono border cursor-pointer transition-colors ${
                !sharedOnly
                  ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                  : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
              }`}
            >
              All Union Stocks ({comparison.overlappingStocks.length})
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs" data-testid="mf-overlapping-stocks-table">
            <thead className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
              <tr>
                <th className="text-left px-3 py-2 font-medium">
                  <button
                    type="button"
                    onClick={() => handleSort('ticker')}
                    className={`inline-flex items-center gap-1 cursor-pointer ${
                      sortKey === 'ticker' ? 'text-nv-accent' : 'hover:text-nv-ink'
                    }`}
                  >
                    Stock / Sector <ArrowUpDown className="w-2.5 h-2.5" />
                  </button>
                </th>
                <th className="text-center px-2 py-2 font-medium whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleSort('heldByCount')}
                    className={`inline-flex items-center gap-1 cursor-pointer ${
                      sortKey === 'heldByCount' ? 'text-nv-accent' : 'hover:text-nv-ink'
                    }`}
                  >
                    Held By <ArrowUpDown className="w-2.5 h-2.5" />
                  </button>
                </th>
                {activeSchemes.map((s, idx) => (
                  <th
                    key={s.schemeCode}
                    className="text-right px-2.5 py-2 font-medium whitespace-nowrap"
                    title={s.schemeName}
                  >
                    <button
                      type="button"
                      onClick={() => handleSort(s.schemeCode)}
                      className={`inline-flex items-center gap-1 cursor-pointer ${
                        sortKey === s.schemeCode ? 'text-nv-accent' : 'hover:text-nv-ink'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: COMPARE_COLORS[idx % COMPARE_COLORS.length] }}
                      />
                      {shortFundLabel(s.schemeName).split(' ').slice(0, 2).join(' ')}
                    </button>
                  </th>
                ))}
                <th className="text-right px-2.5 py-2 font-medium whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleSort('minSharedWeight')}
                    className={`inline-flex items-center gap-1 cursor-pointer ${
                      sortKey === 'minSharedWeight' ? 'text-nv-accent' : 'hover:text-nv-ink'
                    }`}
                  >
                    Min Shared Wt <ArrowUpDown className="w-2.5 h-2.5" />
                  </button>
                </th>
                <th className="text-right px-3 py-2 font-medium whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleSort('avgWeight')}
                    className={`inline-flex items-center gap-1 cursor-pointer ${
                      sortKey === 'avgWeight' ? 'text-nv-accent' : 'hover:text-nv-ink'
                    }`}
                  >
                    Avg Wt <ArrowUpDown className="w-2.5 h-2.5" />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {displayedStocks.length === 0 ? (
                <tr>
                  <td
                    colSpan={activeSchemes.length + 4}
                    className="px-4 py-7 text-center text-xs text-nv-ink-muted"
                  >
                    Zero shared stocks among the currently selected schemes (0.0% overlap).
                  </td>
                </tr>
              ) : (
                displayedStocks.map((row) => (
                  <tr key={row.ticker} className="hover:bg-nv-surface-hover/80 transition-colors">
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onInspectStock(row.ticker)}
                          className="num font-semibold text-nv-ink hover:text-nv-accent cursor-pointer"
                        >
                          {row.ticker}
                        </button>
                        <span className="text-[11px] font-mono text-nv-ink-subtle">{row.sector}</span>
                      </div>
                      <div className="text-[11px] text-nv-ink-muted truncate max-w-[200px]">
                        {row.companyName}
                      </div>
                    </td>
                    <td className="text-center px-2 py-2 whitespace-nowrap">
                      <span
                        className={`num inline-flex items-center px-1.5 py-0.5 rounded font-mono text-[11px] font-semibold border ${
                          row.heldByCount === row.totalFunds
                            ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                            : row.heldByCount >= 2
                            ? 'bg-[#14B8A6]/12 text-[#14B8A6] border-[#14B8A6]/35'
                            : 'bg-nv-canvas text-nv-ink-subtle border-nv-border'
                        }`}
                      >
                        {row.heldByCount}/{row.totalFunds}
                      </span>
                    </td>
                    {activeSchemes.map((s) => {
                      const wt = row.weights[s.schemeCode] ?? 0;
                      return (
                        <td
                          key={s.schemeCode}
                          className={`num text-right px-2.5 py-2 whitespace-nowrap ${
                            wt > 0 ? 'text-nv-ink font-medium' : 'text-nv-ink-subtle'
                          }`}
                        >
                          {wt > 0 ? `${wt.toFixed(2)}%` : '—'}
                        </td>
                      );
                    })}
                    <td className="num text-right px-2.5 py-2 font-semibold text-nv-accent whitespace-nowrap">
                      {row.minSharedWeight > 0 ? `${row.minSharedWeight.toFixed(2)}%` : '—'}
                    </td>
                    <td className="num text-right px-3 py-2 text-nv-ink-2 whitespace-nowrap">
                      {row.avgWeight.toFixed(2)}%
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
