import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CandlestickChart,
  CheckCircle2,
  Eye,
  Flame,
  Layers,
  Search,
} from 'lucide-react';
import { formatInr, formatSignedPct } from '../../utils/analytics';
import {
  matchesFnoPreset,
  type FnoBuildupQuadrant,
  type FnoMarketPulseSummary,
  type FnoScannerPresetId,
  type FnoScannerRow,
} from '../../utils/fnoScannerEngine';

interface FnoOiScannerPanelProps {
  rows: FnoScannerRow[];
  summary: FnoMarketPulseSummary;
  onSelectChainSymbol: (ticker: string) => void;
  onOpenChart: (ticker: string) => void;
  onInspectStock?: (ticker: string) => void;
}

type SortKey = 'CONVICTION' | 'OI_ABS' | 'PCR_DESC' | 'IVR_DESC' | 'CHG_1D';

const QUADRANT_META: {
  id: FnoBuildupQuadrant;
  label: string;
  formula: string;
  accentText: string;
  activeBorder: string;
}[] = [
  {
    id: 'LONG_BUILDUP',
    label: 'Long Buildup',
    formula: 'Price ↑ · OI ↑',
    accentText: 'text-nv-positive',
    activeBorder: 'border-nv-positive/60 bg-nv-positive/10',
  },
  {
    id: 'SHORT_COVERING',
    label: 'Short Covering',
    formula: 'Price ↑ · OI ↓',
    accentText: 'text-nv-info',
    activeBorder: 'border-nv-info/60 bg-nv-info/10',
  },
  {
    id: 'SHORT_BUILDUP',
    label: 'Short Buildup',
    formula: 'Price ↓ · OI ↑',
    accentText: 'text-nv-negative',
    activeBorder: 'border-nv-negative/60 bg-nv-negative/10',
  },
  {
    id: 'LONG_UNWINDING',
    label: 'Long Unwinding',
    formula: 'Price ↓ · OI ↓',
    accentText: 'text-nv-accent',
    activeBorder: 'border-nv-accent/60 bg-nv-accent/10',
  },
];

const PRESETS: { id: FnoScannerPresetId; label: string }[] = [
  { id: 'ALL', label: 'All F&O' },
  { id: 'STAGE2_LONG_BUILDUP', label: 'Stage 2 + Long Buildup' },
  { id: 'SHORT_SQUEEZE', label: 'Short Squeeze Fuel' },
  { id: 'HIGH_IV_RANK', label: 'High IVR (≥70)' },
  { id: 'PCR_OVERSOLD', label: 'PCR ≥ 1.2' },
  { id: 'GAMMA_SQUEEZE', label: 'Gamma Squeeze (GEX)' },
  { id: 'SMART_MONEY_CONFIRMED', label: 'Smart-Money (Deliv ≥50%)' },
];

export const FnoOiScannerPanel: React.FC<FnoOiScannerPanelProps> = ({
  rows,
  summary,
  onSelectChainSymbol,
  onOpenChart,
  onInspectStock,
}) => {
  const [quadrantFilter, setQuadrantFilter] = useState<'ALL' | FnoBuildupQuadrant>('ALL');
  const [preset, setPreset] = useState<FnoScannerPresetId>('ALL');
  const [sectorFilter, setSectorFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortKey, setSortKey] = useState<SortKey>('CONVICTION');

  const sectors = useMemo(() => {
    const set = new Set<string>();
    for (const r of rows) {
      if (r.sector && r.sector !== 'Unclassified') set.add(r.sector);
    }
    return ['ALL', ...Array.from(set).sort()];
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = rows.filter((r) => {
      if (quadrantFilter !== 'ALL' && r.buildup !== quadrantFilter) return false;
      if (!matchesFnoPreset(r, preset)) return false;
      if (sectorFilter !== 'ALL' && r.sector !== sectorFilter) return false;
      if (q && !r.ticker.toLowerCase().includes(q) && !r.name.toLowerCase().includes(q)) return false;
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortKey === 'OI_ABS') return Math.abs(b.oiChangePct) - Math.abs(a.oiChangePct);
      if (sortKey === 'PCR_DESC') return b.pcrOi - a.pcrOi;
      if (sortKey === 'IVR_DESC') return b.ivRank - a.ivRank;
      if (sortKey === 'CHG_1D') return b.change1dPct - a.change1dPct;
      if (b.convictionScore !== a.convictionScore) return b.convictionScore - a.convictionScore;
      return Math.abs(b.oiChangePct) - Math.abs(a.oiChangePct);
    });
  }, [rows, quadrantFilter, preset, sectorFilter, searchQuery, sortKey]);

  const quadrantCountMap: Record<FnoBuildupQuadrant, number> = {
    LONG_BUILDUP: summary.longBuildupCount,
    SHORT_COVERING: summary.shortCoveringCount,
    SHORT_BUILDUP: summary.shortBuildupCount,
    LONG_UNWINDING: summary.longUnwindingCount,
  };

  return (
    <div className="space-y-3" data-testid="fno-oi-scanner-panel">
      {/* 4-Quadrant Interactive F&O Buildup Matrix */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-nv-ink font-display">
              NSE F&amp;O OI Buildup, PCR &amp; Stage 2 Institutional Confluence Scanner
            </h2>
            <p className="text-[11px] text-nv-ink-muted mt-0.5">
              Live 4-quadrant futures positioning across {summary.totalFno} F&amp;O contracts fused with Option Walls, IV Rank, Delivery % &amp; Stage 2 leadership.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-nv-ink-muted">
            <span>
              Median PCR:{' '}
              <strong className="num font-mono text-nv-ink">{summary.medianPcr.toFixed(2)}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              S2 + Long Buildup:{' '}
              <strong className="num font-mono text-nv-positive">
                {summary.stage2LongBuildupCount}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Short Squeeze:{' '}
              <strong className="num font-mono text-nv-info">{summary.shortSqueezeCount}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Bullish Sector:{' '}
              <strong className="text-nv-ink">{summary.topBullishSector}</strong>
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          {QUADRANT_META.map((q) => {
            const count = quadrantCountMap[q.id];
            const pct = summary.totalFno > 0 ? Math.round((count / summary.totalFno) * 100) : 0;
            const active = quadrantFilter === q.id;
            return (
              <button
                key={q.id}
                type="button"
                data-testid={`fno-quadrant-${q.id.toLowerCase()}`}
                aria-pressed={active}
                onClick={() => setQuadrantFilter((prev) => (prev === q.id ? 'ALL' : q.id))}
                className={`text-left rounded-md border px-3 py-2.5 transition-colors cursor-pointer ${
                  active
                    ? q.activeBorder
                    : 'bg-nv-canvas border-nv-border hover:border-nv-border-strong'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-xs font-semibold ${q.accentText}`}>{q.label}</span>
                  <span className="text-[10px] font-mono text-nv-ink-subtle">{q.formula}</span>
                </div>
                <div className="mt-1 flex items-baseline justify-between">
                  <span className="num font-mono text-lg font-bold text-nv-ink">{count}</span>
                  <span className="num font-mono text-[11px] text-nv-ink-muted">{pct}% of F&amp;O</span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Preset & Filter Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-nv-border/70">
          <div className="flex flex-wrap items-center gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                data-testid={`fno-preset-${p.id.toLowerCase()}`}
                onClick={() => setPreset(p.id)}
                className={`px-2.5 py-1 text-[11px] rounded border transition-colors cursor-pointer whitespace-nowrap ${
                  preset === p.id
                    ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-semibold'
                    : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                }`}
              >
                {p.label}
              </button>
            ))}
            {quadrantFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setQuadrantFilter('ALL')}
                className="px-2 py-1 text-[11px] text-nv-accent hover:underline cursor-pointer whitespace-nowrap"
              >
                Clear Quadrant
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter F&O symbol..."
                aria-label="Filter F&O symbol"
                className="h-7 w-40 pl-7 pr-2.5 text-[11px] bg-nv-canvas border border-nv-border focus:border-nv-accent rounded text-nv-ink placeholder-nv-ink-subtle focus:outline-none"
              />
            </div>

            <select
              value={sectorFilter}
              onChange={(e) => setSectorFilter(e.target.value)}
              aria-label="Filter F&O sector"
              className="h-7 text-[11px] bg-nv-canvas border border-nv-border rounded px-2 text-nv-ink"
            >
              {sectors.map((sec) => (
                <option key={sec} value={sec}>
                  {sec === 'ALL' ? 'All Sectors' : sec}
                </option>
              ))}
            </select>

            <select
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value as SortKey)}
              aria-label="Sort F&O scanner"
              className="h-7 text-[11px] bg-nv-canvas border border-nv-border rounded px-2 text-nv-ink font-mono"
            >
              <option value="CONVICTION">Sort: Conviction</option>
              <option value="OI_ABS">Sort: OI Δ%</option>
              <option value="PCR_DESC">Sort: PCR High→Low</option>
              <option value="IVR_DESC">Sort: IV Rank</option>
              <option value="CHG_1D">Sort: 1D Change</option>
            </select>
          </div>
        </div>
      </div>

      {/* Dense F&O Scanner Table */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="px-3.5 py-2 bg-nv-chrome border-b border-nv-border flex items-center justify-between text-[11px] text-nv-ink-muted">
          <span>
            Showing <strong className="num font-mono text-nv-ink">{filteredRows.length}</strong> of{' '}
            <strong className="num font-mono text-nv-ink">{summary.totalFno}</strong> F&amp;O stocks
          </span>
          <span className="hidden md:inline text-nv-ink-subtle">
            Click &ldquo;Chain&rdquo; to load live Option Chain &amp; Greeks · Click row to inspect fundamentals
          </span>
        </div>

        <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
          <table className="w-full text-[11.5px] border-collapse" data-testid="fno-oi-scanner-table">
            <thead className="sticky top-0 z-10 bg-nv-chrome border-b border-nv-border text-[10px] uppercase tracking-wider text-nv-ink-muted">
              <tr>
                <th className="text-left px-2.5 py-2 font-medium">Ticker</th>
                <th className="text-right px-1.5 py-2 font-medium">CMP / 1D</th>
                <th className="text-left px-1.5 py-2 font-medium">OI Buildup</th>
                <th className="text-right px-1.5 py-2 font-medium">OI Δ%</th>
                <th className="text-right px-1.5 py-2 font-medium">PCR (OI)</th>
                <th className="text-right px-1.5 py-2 font-medium">Max Pain / Walls</th>
                <th className="text-right px-1.5 py-2 font-medium">IV / IVR</th>
                <th className="text-left px-1.5 py-2 font-medium">Stage · RS</th>
                <th className="text-right px-1.5 py-2 font-medium">Deliv</th>
                <th className="text-left px-1.5 py-2 font-medium">Inst. Confluence</th>
                <th className="text-right px-1.5 py-2 font-medium">Score</th>
                <th className="text-right px-2.5 py-2 font-medium">Act</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={12} className="px-4 py-10 text-center text-xs text-nv-ink-muted">
                    No F&amp;O stocks match the active quadrant or preset filter.
                  </td>
                </tr>
              ) : (
                filteredRows.slice(0, 90).map((row) => {
                  const buildupColor =
                    row.buildup === 'LONG_BUILDUP'
                      ? 'text-nv-positive'
                      : row.buildup === 'SHORT_COVERING'
                      ? 'text-nv-info'
                      : row.buildup === 'SHORT_BUILDUP'
                      ? 'text-nv-negative'
                      : 'text-nv-accent';

                  const pcrColor =
                    row.pcrZone === 'OVERSOLD' || row.pcrZone === 'BULLISH'
                      ? 'text-nv-positive'
                      : row.pcrZone === 'BEARISH'
                      ? 'text-nv-negative'
                      : 'text-nv-ink-2';

                  return (
                    <tr
                      key={row.ticker}
                      onClick={() =>
                        onInspectStock ? onInspectStock(row.ticker) : onSelectChainSymbol(row.ticker)
                      }
                      className="hover:bg-nv-surface-hover/65 transition-colors cursor-pointer"
                    >
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        <div className="font-mono font-bold text-nv-ink">{row.ticker}</div>
                        <div className="text-[10px] text-nv-ink-subtle truncate max-w-[118px]">
                          {row.sector}
                        </div>
                      </td>

                      <td className="px-1.5 py-2 text-right num font-mono whitespace-nowrap">
                        <div className="font-semibold text-nv-ink">{formatInr(row.cmp)}</div>
                        <div
                          className={`text-[10px] ${
                            row.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                          }`}
                        >
                          {formatSignedPct(row.change1dPct)}
                        </div>
                      </td>

                      <td className="px-1.5 py-2 whitespace-nowrap">
                        <div className={`font-semibold text-[11px] ${buildupColor}`}>
                          {row.buildupLabel}
                        </div>
                        <div className="text-[10px] font-mono text-nv-ink-subtle">
                          {row.volRatio.toFixed(1)}× vol
                        </div>
                      </td>

                      <td className="px-1.5 py-2 text-right num font-mono font-semibold whitespace-nowrap">
                        <span className={row.oiChangePct >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
                          {row.oiChangePct >= 0 ? '+' : ''}
                          {row.oiChangePct.toFixed(1)}%
                        </span>
                      </td>

                      <td className="px-1.5 py-2 text-right num font-mono whitespace-nowrap">
                        <div className={`font-bold ${pcrColor}`}>{row.pcrOi.toFixed(2)}</div>
                        <div className="text-[10px] text-nv-ink-subtle">{row.pcrZone}</div>
                      </td>

                      <td className="px-1.5 py-2 text-right num font-mono whitespace-nowrap">
                        <div className="text-nv-ink">
                          ₹{row.maxPainStrike.toLocaleString('en-IN')}{' '}
                          <span className="text-[10px] text-nv-ink-subtle">
                            ({row.distToMaxPainPct >= 0 ? '+' : ''}
                            {row.distToMaxPainPct}%)
                          </span>
                        </div>
                        <div className="text-[10px] text-nv-ink-subtle">
                          S {row.putSupportStrike} · R {row.callResistanceStrike}
                        </div>
                      </td>

                      <td className="px-1.5 py-2 text-right num font-mono whitespace-nowrap">
                        <div className="text-nv-ink">{row.atmIvPct.toFixed(1)}%</div>
                        <div
                          className={`text-[10px] ${
                            row.gammaRegime === 'GAMMA_SQUEEZE'
                              ? 'text-nv-negative font-semibold'
                              : row.ivRank >= 70
                              ? 'text-nv-accent font-semibold'
                              : 'text-nv-ink-subtle'
                          }`}
                          title={`Net Gamma Exposure (GEX): ₹${row.netGammaExposureCr} Cr`}
                        >
                          IVR {row.ivRank} · {row.gammaRegime === 'GAMMA_SQUEEZE' ? 'GEX-' : 'GEX+'}
                        </div>
                      </td>

                      <td className="px-1.5 py-2 whitespace-nowrap font-mono">
                        <div
                          className={`font-bold ${
                            row.stage === 'STAGE_2'
                              ? 'text-nv-positive'
                              : row.stage === 'STAGE_1B'
                              ? 'text-nv-info'
                              : row.stage === 'STAGE_4'
                              ? 'text-nv-negative'
                              : 'text-nv-ink-2'
                          }`}
                        >
                          {row.stageShortBadge}
                        </div>
                        <div className="text-[10px] text-nv-ink-subtle">RS {row.rsRating}</div>
                      </td>

                      <td className="px-1.5 py-2 text-right num font-mono whitespace-nowrap">
                        <span
                          className={
                            row.deliveryPct >= 52
                              ? 'text-nv-positive font-semibold'
                              : row.deliveryPct < 34
                              ? 'text-nv-negative'
                              : 'text-nv-ink-2'
                          }
                        >
                          {row.deliveryPct.toFixed(0)}%
                        </span>
                      </td>

                      <td className="px-1.5 py-2 whitespace-nowrap">
                        <div className="flex items-center gap-1 text-[11px]">
                          {row.confluenceTag === 'INST_LONG_BUILDUP' && (
                            <CheckCircle2 className="w-3 h-3 text-nv-positive shrink-0" />
                          )}
                          {row.confluenceTag === 'SHORT_SQUEEZE_FUEL' && (
                            <Flame className="w-3 h-3 text-nv-info shrink-0" />
                          )}
                          {row.confluenceTag === 'FNO_TRAP_RISK' && (
                            <AlertTriangle className="w-3 h-3 text-nv-negative shrink-0" />
                          )}
                          <span
                            className={
                              row.confluenceTag === 'INST_LONG_BUILDUP'
                                ? 'font-semibold text-nv-positive'
                                : row.confluenceTag === 'SHORT_SQUEEZE_FUEL'
                                ? 'font-semibold text-nv-info'
                                : row.confluenceTag === 'FNO_TRAP_RISK' ||
                                  row.confluenceTag === 'BEARISH_BREAKDOWN'
                                ? 'font-semibold text-nv-negative'
                                : 'text-nv-ink-muted'
                            }
                          >
                            {row.confluenceLabel}
                          </span>
                        </div>
                        <div className="text-[10px] font-mono text-nv-ink-subtle">
                          Inst {row.institutionalScore}/4
                        </div>
                      </td>

                      <td className="px-1.5 py-2 text-right num font-mono font-bold whitespace-nowrap">
                        <span
                          className={
                            row.convictionScore >= 75
                              ? 'text-nv-positive'
                              : row.convictionScore >= 55
                              ? 'text-nv-ink'
                              : 'text-nv-ink-muted'
                          }
                        >
                          {row.convictionScore}
                        </span>
                      </td>

                      <td className="px-2.5 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            data-testid={`fno-load-chain-${row.ticker}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectChainSymbol(row.ticker);
                            }}
                            title={`Load ${row.ticker} Option Chain`}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[10.5px] font-semibold text-nv-accent bg-nv-accent/10 hover:bg-nv-accent/20 border border-nv-accent/35 rounded cursor-pointer"
                          >
                            <Layers className="w-3 h-3" />
                            <span>Chain</span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenChart(row.ticker);
                            }}
                            aria-label={`Open ${row.ticker} chart`}
                            title="Open in Charts Terminal"
                            className="p-1 rounded text-nv-ink-muted hover:text-nv-accent hover:bg-nv-canvas cursor-pointer"
                          >
                            <CandlestickChart className="w-3.5 h-3.5" />
                          </button>
                          {onInspectStock && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onInspectStock(row.ticker);
                              }}
                              aria-label={`Inspect ${row.ticker}`}
                              title="Inspect Stock Dossier"
                              className="p-1 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-canvas cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
