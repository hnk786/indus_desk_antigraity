import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import {
  compareNullable,
  SortableTh,
  toggleSort,
  type SortState,
} from '../ui/SortableTh';
import { GradeBadge } from '../ui/Badges';

interface EarningsBoardRow {
  eventId: string;
  ticker: string;
  companyName: string;
  sector: string;
  dateLabel: string;
  dateIso: string;
  timeIst: string;
  daysUntil: number | null;
  impact: 'HIGH' | 'MEDIUM' | 'LOW';
  consensus: string;
  prior: string;
  cmp: number | null;
  vgmGrade: string | null;
  fwdPe: number | null;
  stage: string | null;
  isFno: boolean;
  expiryTiming: 'BEFORE_EXPIRY' | 'AFTER_EXPIRY' | 'CASH_ONLY';
  calmScore: number | null;
  ivToRvRatio: number | null;
  rv60Pct: number | null;
  janAvgRetPct: number | null;
  janWinRatePct: number | null;
  janAvgRvPct: number | null;
}

interface EarningsBoardPayload {
  ok: true;
  asOfDateIst: string;
  activeExpiryIst: string | null;
  total: number;
  next7Days: number;
  next14Days: number;
  fnoBeforeExpiry: number;
  rows: EarningsBoardRow[];
}

interface ResultSeasonalityRow {
  month: number;
  label: string;
  avgRetPct: number;
  winRatePct: number;
  avgRvPct: number;
  samples: number;
}

type WaveFilter = 'ALL' | 'NEXT_7D' | 'NEXT_14D' | 'BEFORE_EXPIRY' | 'THIS_MONTH';
type SortKey = 'daysUntil' | 'ticker' | 'sector' | 'vgmGrade' | 'janAvgRetPct' | 'janAvgRvPct' | 'calmScore';

interface EarningsCommandCenterProps {
  portfolioTickers?: string[];
  onInspectStock: (ticker: string) => void;
}

export const EarningsCommandCenter: React.FC<EarningsCommandCenterProps> = ({
  portfolioTickers = [],
  onInspectStock,
}) => {
  const [board, setBoard] = useState<EarningsBoardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [wave, setWave] = useState<WaveFilter>('ALL');
  const [search, setSearch] = useState('');
  const [fnoOnly, setFnoOnly] = useState(false);
  const [myBookOnly, setMyBookOnly] = useState(false);
  const [sectorFilter, setSectorFilter] = useState('ALL');
  const [gradeFilter, setGradeFilter] = useState('ALL');
  const [sort, setSort] = useState<SortState<SortKey>>({ key: 'daysUntil', dir: 'asc' });

  const [sendingTg, setSendingTg] = useState(false);
  const [tgBanner, setTgBanner] = useState<{ ok: boolean; text: string } | null>(null);

  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [seasonalityCache, setSeasonalityCache] = useState<Record<string, ResultSeasonalityRow[]>>({});
  const [loadingTicker, setLoadingTicker] = useState<string | null>(null);

  const myBookSet = useMemo(
    () => new Set(portfolioTickers.map((t) => t.trim().toUpperCase())),
    [portfolioTickers]
  );

  const loadBoard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/calendars/earnings-board');
      const json = (await res.json()) as EarningsBoardPayload & { error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setBoard(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load earnings board.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBoard();
  }, [loadBoard]);

  const handleToggleHistory = async (ticker: string) => {
    if (expandedTicker === ticker) {
      setExpandedTicker(null);
      return;
    }
    setExpandedTicker(ticker);
    if (seasonalityCache[ticker]) return;
    setLoadingTicker(ticker);
    try {
      const res = await fetch(`/api/analytics/result-analysis?ticker=${encodeURIComponent(ticker)}`);
      const json = (await res.json()) as { ok?: boolean; seasonality?: ResultSeasonalityRow[] };
      if (json.ok && Array.isArray(json.seasonality)) {
        setSeasonalityCache((prev) => ({ ...prev, [ticker]: json.seasonality! }));
      }
    } catch {
      // non-fatal
    } finally {
      setLoadingTicker(null);
    }
  };

  const handleSendTelegramDigest = async () => {
    setSendingTg(true);
    setTgBanner(null);
    try {
      const token = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      const res = await fetch('/api/calendars/earnings-digest/telegram', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          portfolioTickers: Array.from(myBookSet),
          daysAhead: wave === 'NEXT_7D' ? 7 : 14,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; sentTo?: number; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setTgBanner({
        ok: true,
        text: `Sent Earnings Season Digest to ${json.sentTo ?? 1} Telegram chat(s).`,
      });
    } catch (err) {
      setTgBanner({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to send Telegram digest.',
      });
    } finally {
      setSendingTg(false);
    }
  };

  const sectors = useMemo(() => {
    const s = new Set<string>();
    for (const r of board?.rows ?? []) s.add(r.sector);
    return ['ALL', ...Array.from(s).sort()];
  }, [board]);

  const myBookHits = useMemo(
    () => (board?.rows ?? []).filter((r) => myBookSet.has(r.ticker)).length,
    [board, myBookSet]
  );

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (board?.rows ?? []).filter((r) => {
      if (wave === 'NEXT_7D' && (r.daysUntil === null || r.daysUntil < 0 || r.daysUntil > 7)) return false;
      if (wave === 'NEXT_14D' && (r.daysUntil === null || r.daysUntil < 0 || r.daysUntil > 14)) return false;
      if (wave === 'THIS_MONTH' && (r.daysUntil === null || r.daysUntil < 0 || r.daysUntil > 31)) return false;
      if (wave === 'BEFORE_EXPIRY' && r.expiryTiming !== 'BEFORE_EXPIRY') return false;
      if (fnoOnly && !r.isFno) return false;
      if (myBookOnly && !myBookSet.has(r.ticker)) return false;
      if (sectorFilter !== 'ALL' && r.sector !== sectorFilter) return false;
      if (gradeFilter !== 'ALL') {
        if (gradeFilter === 'C_PLUS' && !['A', 'B', 'C'].includes(r.vgmGrade ?? '')) return false;
        if (gradeFilter !== 'C_PLUS' && r.vgmGrade !== gradeFilter) return false;
      }
      if (q && !r.ticker.toLowerCase().includes(q) && !r.companyName.toLowerCase().includes(q) && !r.sector.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    const mult = sort.dir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sort.key === 'ticker') return a.ticker.localeCompare(b.ticker) * mult;
      if (sort.key === 'sector') return a.sector.localeCompare(b.sector) * mult;
      if (sort.key === 'vgmGrade') return (a.vgmGrade ?? 'Z').localeCompare(b.vgmGrade ?? 'Z') * mult;
      return compareNullable(a[sort.key], b[sort.key], sort.dir);
    });
  }, [board, wave, search, fnoOnly, myBookOnly, myBookSet, sectorFilter, gradeFilter, sort]);

  return (
    <div className="space-y-3" data-testid="earnings-command-center">
      {/* KPI Ribbon */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-medium">
            Scheduled Q3 FY27 Earnings
          </div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="num text-lg font-bold text-nv-ink">{board?.total ?? '—'}</span>
            <span className="text-[11px] text-nv-ink-muted">0 API Cost</span>
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-medium">
            Next 7 / 14 Days
          </div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="num text-lg font-bold text-nv-info">
              {board ? `${board.next7Days} / ${board.next14Days}` : '—'}
            </span>
            <span className="text-[11px] text-nv-ink-muted">Opening Wave</span>
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-medium">
            F&amp;O Before Expiry (IV Risk)
          </div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="num text-lg font-bold text-amber-500">
              {board?.fnoBeforeExpiry ?? '—'}
            </span>
            <span className="text-[11px] font-mono text-nv-ink-muted">
              {board?.activeExpiryIst ? `Exp ${board.activeExpiryIst}` : 'Active Series'}
            </span>
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-medium">
            My Portfolio / Watchlist Hits
          </div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="num text-lg font-bold text-nv-accent">{myBookHits}</span>
            <span className="text-[11px] text-nv-ink-muted">Tracked names</span>
          </div>
        </div>
      </div>

      {/* Wave & Action Bar */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
            {(
              [
                { id: 'ALL', label: `All (${board?.total ?? 0})` },
                { id: 'NEXT_7D', label: `Next 7D (${board?.next7Days ?? 0})` },
                { id: 'NEXT_14D', label: `Next 14D (${board?.next14Days ?? 0})` },
                { id: 'THIS_MONTH', label: 'Next 31D' },
                { id: 'BEFORE_EXPIRY', label: `Before Expiry (${board?.fnoBeforeExpiry ?? 0})` },
              ] as const
            ).map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => setWave(w.id)}
                className={`px-2.5 py-1 text-[11px] rounded cursor-pointer whitespace-nowrap ${
                  wave === w.id
                    ? 'bg-nv-accent/15 text-nv-accent font-semibold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {w.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadBoard()}
              disabled={loading}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-nv-border bg-nv-canvas text-xs text-nv-ink-muted hover:text-nv-ink cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => void handleSendTelegramDigest()}
              disabled={sendingTg || !board}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-emerald-500/40 bg-emerald-500/10 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              {sendingTg ? 'Sending...' : 'Send Digest → Telegram'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="relative flex-1 min-w-[180px] max-w-[280px]">
            <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ticker, company, sector..."
              className="w-full h-8 pl-8 pr-2.5 rounded bg-nv-canvas border border-nv-border text-xs text-nv-ink focus:outline-none focus:border-nv-accent"
            />
          </div>

          <select
            value={sectorFilter}
            onChange={(e) => setSectorFilter(e.target.value)}
            aria-label="Filter earnings by sector"
            className="h-8 px-2 rounded bg-nv-canvas border border-nv-border text-xs text-nv-ink"
          >
            {sectors.map((s) => (
              <option key={s} value={s}>
                {s === 'ALL' ? 'All Sectors' : s}
              </option>
            ))}
          </select>

          <select
            value={gradeFilter}
            onChange={(e) => setGradeFilter(e.target.value)}
            aria-label="Filter earnings by VGM grade"
            className="h-8 px-2 rounded bg-nv-canvas border border-nv-border text-xs text-nv-ink"
          >
            <option value="ALL">All VGM</option>
            <option value="A">VGM A</option>
            <option value="B">VGM B</option>
            <option value="C_PLUS">VGM C+</option>
          </select>

          <label className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded border border-nv-border bg-nv-canvas cursor-pointer">
            <input
              type="checkbox"
              checked={fnoOnly}
              onChange={(e) => setFnoOnly(e.target.checked)}
              className="accent-nv-info"
            />
            <span>F&amp;O Only</span>
          </label>

          {myBookSet.size > 0 && (
            <label className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded border border-nv-border bg-nv-canvas cursor-pointer">
              <input
                type="checkbox"
                checked={myBookOnly}
                onChange={(e) => setMyBookOnly(e.target.checked)}
                className="accent-nv-accent"
              />
              <span>My Book Only</span>
            </label>
          )}
        </div>

        {tgBanner && (
          <div
            className={`px-3 py-1.5 rounded text-[11px] border ${
              tgBanner.ok
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
            }`}
          >
            {tgBanner.text}
          </div>
        )}
      </div>

      {error && (
        <div className="bg-rose-500/10 border border-rose-500/30 rounded-lg p-3 text-xs text-rose-500">
          {error}
        </div>
      )}

      {/* Main Sortable Earnings Board */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-nv-border bg-nv-canvas/70 text-[10.5px] uppercase text-nv-ink-muted font-mono">
                <SortableTh
                  label="Date / Countdown"
                  sortKey="daysUntil"
                  sort={sort}
                  onSort={(k) => setSort((s) => toggleSort(s, k, 'asc'))}
                  className="py-2 px-3"
                />
                <SortableTh
                  label="Company"
                  sortKey="ticker"
                  sort={sort}
                  onSort={(k) => setSort((s) => toggleSort(s, k, 'asc'))}
                  className="py-2 px-2.5"
                />
                <SortableTh
                  label="Sector"
                  sortKey="sector"
                  sort={sort}
                  onSort={(k) => setSort((s) => toggleSort(s, k, 'asc'))}
                  className="py-2 px-2"
                />
                <th className="py-2 px-2">Expiry Risk</th>
                <SortableTh
                  label="VGM"
                  sortKey="vgmGrade"
                  sort={sort}
                  onSort={(k) => setSort((s) => toggleSort(s, k, 'asc'))}
                  className="py-2 px-2 text-center"
                />
                <th className="py-2 px-2 text-right">CMP / Fwd P/E</th>
                <SortableTh
                  label="Jan Ret / Win%"
                  sortKey="janAvgRetPct"
                  sort={sort}
                  onSort={(k) => setSort((s) => toggleSort(s, k, 'desc'))}
                  align="right"
                  className="py-2 px-2"
                />
                <SortableTh
                  label="Jan RV%"
                  sortKey="janAvgRvPct"
                  sort={sort}
                  onSort={(k) => setSort((s) => toggleSort(s, k, 'desc'))}
                  align="right"
                  className="py-2 px-2"
                />
                <SortableTh
                  label="Calm"
                  sortKey="calmScore"
                  sort={sort}
                  onSort={(k) => setSort((s) => toggleSort(s, k, 'desc'))}
                  align="right"
                  className="py-2 px-2"
                />
                <th className="py-2 px-3 text-right">History</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border">
              {loading && !board ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-nv-ink-muted">
                    Loading local Q3 FY27 earnings board...
                  </td>
                </tr>
              ) : filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-nv-ink-muted">
                    No earnings match the active filters.
                  </td>
                </tr>
              ) : (
                filteredRows.map((r) => {
                  const isYours = myBookSet.has(r.ticker);
                  const isExpanded = expandedTicker === r.ticker;
                  const seasonRows = seasonalityCache[r.ticker] ?? [];
                  const countdownBadge =
                    r.daysUntil === null
                      ? r.dateLabel
                      : r.daysUntil === 0
                      ? 'TODAY'
                      : r.daysUntil === 1
                      ? 'TOMORROW'
                      : r.daysUntil < 0
                      ? `${Math.abs(r.daysUntil)}d ago`
                      : `T-${r.daysUntil}d`;

                  return (
                    <React.Fragment key={r.eventId}>
                      <tr className="hover:bg-nv-surface-hover/50">
                        <td className="py-2 px-3 whitespace-nowrap">
                          <div className="font-mono text-nv-ink font-medium">{r.dateLabel}</div>
                          <div className="mt-0.5 flex items-center gap-1">
                            <span
                              className={`inline-flex items-center gap-0.5 px-1.5 py-0 rounded text-[10px] font-mono font-semibold border ${
                                r.daysUntil !== null && r.daysUntil <= 7 && r.daysUntil >= 0
                                  ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/35'
                                  : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
                              }`}
                            >
                              <CalendarClock className="w-2.5 h-2.5" />
                              {countdownBadge}
                            </span>
                          </div>
                        </td>
                        <td className="py-2 px-2.5">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onInspectStock(r.ticker)}
                              className="font-mono font-bold text-nv-ink hover:text-nv-info cursor-pointer"
                            >
                              {r.ticker}
                            </button>
                            {isYours && (
                              <span className="px-1 rounded text-[9.5px] font-mono font-semibold bg-nv-accent/15 text-nv-accent border border-nv-accent/35">
                                Yours
                              </span>
                            )}
                          </div>
                          <div className="text-[10.5px] text-nv-ink-subtle truncate max-w-[175px]">
                            {r.companyName}
                          </div>
                        </td>
                        <td className="py-2 px-2 text-[11px] text-nv-ink-muted whitespace-nowrap">
                          {r.sector}
                        </td>
                        <td className="py-2 px-2 whitespace-nowrap">
                          {r.expiryTiming === 'BEFORE_EXPIRY' ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-rose-500/15 text-rose-600 dark:text-rose-300 border border-rose-500/35">
                              <ShieldAlert className="w-3 h-3" />
                              BEFORE EXP
                            </span>
                          ) : r.isFno ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono bg-sky-500/10 text-sky-600 dark:text-sky-300 border border-sky-500/30">
                              F&amp;O · AFTER
                            </span>
                          ) : (
                            <span className="text-[10px] font-mono text-nv-ink-subtle">Cash</span>
                          )}
                        </td>
                        <td className="py-2 px-2 text-center">
                          {r.vgmGrade ? (
                            <GradeBadge grade={r.vgmGrade as 'A' | 'B' | 'C' | 'D' | 'F'} />
                          ) : (
                            <span className="text-nv-ink-subtle">—</span>
                          )}
                        </td>
                        <td className="py-2 px-2 text-right font-mono whitespace-nowrap">
                          <div className="text-nv-ink">
                            {r.cmp !== null ? `₹${r.cmp.toLocaleString('en-IN')}` : '—'}
                          </div>
                          <div className="text-[10px] text-nv-ink-muted">
                            {r.fwdPe !== null ? `${r.fwdPe.toFixed(1)}x` : r.consensus}
                          </div>
                        </td>
                        <td className="py-2 px-2 text-right font-mono whitespace-nowrap">
                          {r.janAvgRetPct !== null ? (
                            <span className={r.janAvgRetPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
                              {r.janAvgRetPct >= 0 ? '+' : ''}
                              {r.janAvgRetPct.toFixed(1)}%
                              <span className="text-nv-ink-muted text-[10px]">
                                {' '}
                                ({r.janWinRatePct ?? 0}%)
                              </span>
                            </span>
                          ) : (
                            <span className="text-nv-ink-subtle">—</span>
                          )}
                        </td>
                        <td className="py-2 px-2 text-right font-mono whitespace-nowrap">
                          {r.janAvgRvPct !== null ? `${r.janAvgRvPct.toFixed(0)}%` : '—'}
                        </td>
                        <td className="py-2 px-2 text-right font-mono whitespace-nowrap">
                          {r.calmScore !== null ? (
                            <span
                              className={
                                r.calmScore >= 65
                                  ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                  : r.calmScore < 40
                                  ? 'text-rose-500 font-semibold'
                                  : 'text-nv-ink'
                              }
                            >
                              {r.calmScore}
                            </span>
                          ) : (
                            <span className="text-nv-ink-subtle">—</span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => void handleToggleHistory(r.ticker)}
                            className="inline-flex items-center gap-0.5 px-2 py-1 rounded border border-nv-border bg-nv-canvas text-[10.5px] text-nv-ink-2 hover:text-nv-ink cursor-pointer"
                          >
                            <Sparkles className="w-3 h-3 text-nv-accent" />
                            <span>12M</span>
                            {isExpanded ? (
                              <ChevronUp className="w-3 h-3" />
                            ) : (
                              <ChevronDown className="w-3 h-3" />
                            )}
                          </button>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-nv-canvas/50">
                          <td colSpan={10} className="px-4 py-3">
                            <div className="flex items-center justify-between mb-2">
                              <span className="text-[11px] font-semibold text-nv-ink">
                                {r.ticker} — Real 12-Month Return &amp; Realized Volatility Seasonality (Local Warehouse)
                              </span>
                              {r.expiryTiming === 'BEFORE_EXPIRY' && (
                                <span className="inline-flex items-center gap-1 text-[10.5px] text-amber-600 dark:text-amber-300">
                                  <AlertTriangle className="w-3 h-3" />
                                  Binary print falls inside current F&amp;O expiry — expect elevated IV crush.
                                </span>
                              )}
                            </div>
                            {loadingTicker === r.ticker ? (
                              <div className="text-[11px] text-nv-ink-muted py-2">Loading seasonality...</div>
                            ) : seasonRows.length === 0 ? (
                              <div className="text-[11px] text-nv-ink-muted py-2">
                                No daily warehouse bars available for {r.ticker} yet.
                              </div>
                            ) : (
                              <div className="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-12 gap-1.5">
                                {seasonRows.map((m) => (
                                  <div
                                    key={m.month}
                                    className={`rounded border px-2 py-1.5 text-center font-mono ${
                                      m.month === 1
                                        ? 'border-nv-accent/50 bg-nv-accent/10'
                                        : 'border-nv-border bg-nv-surface'
                                    }`}
                                  >
                                    <div className="text-[10px] font-bold text-nv-ink-muted">{m.label}</div>
                                    <div
                                      className={`text-[11px] font-semibold ${
                                        m.avgRetPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                                      }`}
                                    >
                                      {m.avgRetPct >= 0 ? '+' : ''}
                                      {m.avgRetPct.toFixed(1)}%
                                    </div>
                                    <div className="text-[9.5px] text-nv-ink-muted">
                                      RV {m.avgRvPct.toFixed(0)}%
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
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
