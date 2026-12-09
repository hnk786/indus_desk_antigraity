import React, { useEffect, useMemo, useState } from 'react';
import {
  BookmarkPlus,
  CandlestickChart,
  Check,
  Download,
  Eye,
  Plus,
  Save,
  Send,
  SlidersHorizontal,
  Trash2,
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
  Reg30Disclosure,
  StockMfOwnership,
  StockRecord,
} from '../../types/market';
import { formatInr, formatSignedPct } from '../../utils/analytics';
import type { StockStageAnalysis } from '../../utils/stageAnalysisEngine';
import {
  computeConvictionLeaderboard,
  computeTradeJournalMetrics,
  evaluateCustomFormulaScreen,
  exportConvictionRowsToCsv,
  FORMULA_FIELD_META,
  INSTITUTIONAL_FORMULA_PRESETS,
  type ConvictionRow,
  type ConvictionTier,
  type CustomFormulaRule,
  type FormulaFieldKey,
  type FormulaOperator,
  type SavedFormulaSpec,
  type TradeJournalEntry,
  type TradeJournalStatus,
} from '../../utils/phase4Engines';

interface Phase4ConvictionStudioProps {
  stocks: StockRecord[];
  analyses: Map<string, StockStageAnalysis>;
  stockMfOwnership?: Record<string, StockMfOwnership>;
  disclosures?: Reg30Disclosure[];
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
  onSendToChartsWatchlist?: (name: string, tickers: string[]) => void;
}

type StudioSubTab = 'CONVICTION' | 'FORMULA' | 'JOURNAL';

const FORMULA_STORAGE_KEY = 'nv_phase4_custom_formulas_v1';
const JOURNAL_STORAGE_KEY = 'nv_phase4_trade_journal_v1';

const TIER_LABEL: Record<ConvictionTier, { short: string; cls: string }> = {
  TIER_1_CONVICTION: { short: 'Tier-1 Leader', cls: 'text-nv-positive font-semibold' },
  ACTIONABLE_SETUP: { short: 'Actionable', cls: 'text-nv-info font-semibold' },
  WATCHLIST_COIL: { short: 'Watchlist Coil', cls: 'text-nv-accent font-medium' },
  AVOID_WEAK: { short: 'Avoid / Weak', cls: 'text-nv-negative font-medium' },
};

const OP_LABELS: Record<FormulaOperator, string> = {
  gte: '≥',
  lte: '≤',
  eq: '=',
  neq: '≠',
};

function loadJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function triggerCsvDownload(filename: string, csvText: string): void {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const Phase4ConvictionStudio: React.FC<Phase4ConvictionStudioProps> = ({
  stocks,
  analyses,
  stockMfOwnership,
  disclosures,
  onInspectStock,
  onOpenChart,
  onSendToChartsWatchlist,
}) => {
  const [subTab, setSubTab] = useState<StudioSubTab>('CONVICTION');
  const [capitalInr, setCapitalInr] = useState<number>(1000000);
  const [riskPerTradePct, setRiskPerTradePct] = useState<number>(1.0);
  const [tierFilter, setTierFilter] = useState<'ALL' | ConvictionTier>('ALL');
  const [themeFilter, setThemeFilter] = useState<string>('ALL');
  const [fnoOnly, setFnoOnly] = useState<boolean>(false);
  const [instCleanOnly, setInstCleanOnly] = useState<boolean>(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Custom Formula Builder state
  const [savedFormulas, setSavedFormulas] = useState<SavedFormulaSpec[]>(() =>
    loadJsonStorage<SavedFormulaSpec[]>(FORMULA_STORAGE_KEY, [])
  );
  const [activeFormulaName, setActiveFormulaName] = useState<string>(
    INSTITUTIONAL_FORMULA_PRESETS[0].name
  );
  const [combinator, setCombinator] = useState<'AND' | 'OR'>('AND');
  const [formulaRules, setFormulaRules] = useState<CustomFormulaRule[]>(
    INSTITUTIONAL_FORMULA_PRESETS[0].rules
  );
  const [saveNameInput, setSaveNameInput] = useState<string>('');

  // Trade Execution Journal state (persisted in localStorage, zero Firestore writes)
  const [journalEntries, setJournalEntries] = useState<TradeJournalEntry[]>(() =>
    loadJsonStorage<TradeJournalEntry[]>(JOURNAL_STORAGE_KEY, [])
  );
  const [journalStatusFilter, setJournalStatusFilter] = useState<'ALL' | TradeJournalStatus>('ALL');

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg(null), 3200);
  };

  useEffect(() => {
    try {
      window.localStorage.setItem(FORMULA_STORAGE_KEY, JSON.stringify(savedFormulas));
    } catch {
      // ignore storage quota
    }
  }, [savedFormulas]);

  useEffect(() => {
    try {
      window.localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(journalEntries));
    } catch {
      // ignore storage quota
    }
  }, [journalEntries]);

  const { rows: allConvictionRows, summary } = useMemo(
    () =>
      computeConvictionLeaderboard({
        stocks,
        analyses,
        stockMfOwnership,
        disclosures,
        capitalInr,
        riskPerTradePct,
      }),
    [stocks, analyses, stockMfOwnership, disclosures, capitalInr, riskPerTradePct]
  );

  // Seed 2 illustrative live setups on first visit if journal is empty
  useEffect(() => {
    if (journalEntries.length > 0 || allConvictionRows.length < 2) return;
    const seeds = allConvictionRows.slice(0, 2).map((r, idx): TradeJournalEntry => ({
      id: `seed-j-${r.ticker}`,
      ticker: r.ticker,
      companyName: r.name,
      sector: r.sector,
      theme: r.primaryTheme,
      stageAtEntry: r.stageShort,
      rsAtEntry: r.rsRating,
      convictionAtEntry: r.convictionScore,
      entryPrice: Number((r.cmp * (idx === 0 ? 0.972 : 0.988)).toFixed(2)),
      stopLoss: r.stopLoss,
      targetPrice: r.target2R,
      quantity: r.suggestedQty,
      status: idx === 0 ? 'OPEN' : 'PLANNED',
      thesisNote: r.signalTags.join(' · ') || 'High-conviction Stage 2 leader',
      loggedAtIso: new Date().toISOString(),
    }));
    setJournalEntries(seeds);
  }, [allConvictionRows, journalEntries.length]);

  const journalMetrics = useMemo(
    () => computeTradeJournalMetrics(journalEntries, stocks),
    [journalEntries, stocks]
  );

  const pinnedTickerSet = useMemo(
    () => new Set(journalEntries.map((e) => e.ticker.toUpperCase())),
    [journalEntries]
  );

  const themeOptions = useMemo(() => {
    const s = new Set<string>();
    for (const r of allConvictionRows) {
      if (r.primaryTheme) s.add(r.primaryTheme);
    }
    return ['ALL', ...Array.from(s).sort()];
  }, [allConvictionRows]);

  const filteredConvictionRows = useMemo(() => {
    return allConvictionRows.filter((r) => {
      if (tierFilter !== 'ALL' && r.convictionTier !== tierFilter) return false;
      if (themeFilter !== 'ALL' && r.primaryTheme !== themeFilter) return false;
      if (fnoOnly && !r.isFno) return false;
      if (instCleanOnly && !r.isInstitutionalClean) return false;
      return true;
    });
  }, [allConvictionRows, tierFilter, themeFilter, fnoOnly, instCleanOnly]);

  const top10ChartData = useMemo(
    () =>
      filteredConvictionRows.slice(0, 10).map((r) => ({
        ticker: r.ticker,
        StageTrend: r.stageTrendPts,
        RsBreakout: r.rsBreakoutPts,
        InstVgm: r.instVgmPts,
        ThemeFno: r.themeFnoPts,
        total: r.convictionScore,
      })),
    [filteredConvictionRows]
  );

  const formulaMatchedRows = useMemo(
    () => evaluateCustomFormulaScreen(allConvictionRows, formulaRules, combinator),
    [allConvictionRows, formulaRules, combinator]
  );

  const visibleJournalRows = useMemo(() => {
    if (journalStatusFilter === 'ALL') return journalMetrics.rows;
    return journalMetrics.rows.filter((r) => r.status === journalStatusFilter);
  }, [journalMetrics.rows, journalStatusFilter]);

  const handlePinToJournal = (row: ConvictionRow) => {
    if (pinnedTickerSet.has(row.ticker.toUpperCase())) {
      showToast(`${row.ticker} is already logged in your Trade Execution Journal.`);
      return;
    }
    const entry: TradeJournalEntry = {
      id: `j-${row.ticker}-${Date.now()}`,
      ticker: row.ticker,
      companyName: row.name,
      sector: row.sector,
      theme: row.primaryTheme,
      stageAtEntry: row.stageShort,
      rsAtEntry: row.rsRating,
      convictionAtEntry: row.convictionScore,
      entryPrice: row.cmp,
      stopLoss: row.stopLoss,
      targetPrice: row.target2R,
      quantity: row.suggestedQty,
      status: 'PLANNED',
      thesisNote: row.signalTags.join(' · ') || `${row.stageShort} conviction setup`,
      loggedAtIso: new Date().toISOString(),
    };
    setJournalEntries((prev) => [entry, ...prev]);
    showToast(`Logged ${row.ticker} (${row.suggestedQty} qty @ ${formatInr(row.cmp)}) to Trade Journal.`);
  };

  const handleCycleJournalStatus = (id: string) => {
    setJournalEntries((prev) =>
      prev.map((e) => {
        if (e.id !== id) return e;
        const live = stocks.find((s) => s.ticker.toUpperCase() === e.ticker.toUpperCase());
        const nextStatus: TradeJournalStatus =
          e.status === 'PLANNED' ? 'OPEN' : e.status === 'OPEN' ? 'CLOSED' : 'PLANNED';
        return {
          ...e,
          status: nextStatus,
          exitPrice: nextStatus === 'CLOSED' ? live?.cmp ?? e.entryPrice : undefined,
        };
      })
    );
  };

  const handleRemoveJournalEntry = (id: string) => {
    setJournalEntries((prev) => prev.filter((e) => e.id !== id));
  };

  const handleApplyFormulaSpec = (spec: SavedFormulaSpec) => {
    setActiveFormulaName(spec.name);
    setCombinator(spec.combinator);
    setFormulaRules(spec.rules.map((r, i) => ({ ...r, id: `${spec.id}-${i}` })));
  };

  const handleAddRule = () => {
    const nextMeta = FORMULA_FIELD_META[formulaRules.length % FORMULA_FIELD_META.length];
    setFormulaRules((prev) => [
      ...prev,
      {
        id: `rule-${Date.now()}`,
        field: nextMeta.key,
        operator: nextMeta.defaultOp,
        value: nextMeta.defaultValue,
      },
    ]);
  };

  const handleUpdateRule = (id: string, patch: Partial<CustomFormulaRule>) => {
    setFormulaRules((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        if (patch.field && patch.field !== r.field) {
          const meta = FORMULA_FIELD_META.find((m) => m.key === patch.field);
          return {
            ...r,
            field: patch.field,
            operator: meta?.defaultOp ?? 'gte',
            value: meta?.defaultValue ?? 0,
          };
        }
        return { ...r, ...patch };
      })
    );
  };

  const handleSaveCustomFormula = () => {
    const clean = saveNameInput.trim();
    if (!clean || formulaRules.length === 0) return;
    const spec: SavedFormulaSpec = {
      id: `user-formula-${Date.now()}`,
      name: clean,
      tagline: `${formulaRules.length} conditions (${combinator})`,
      combinator,
      rules: formulaRules,
    };
    setSavedFormulas((prev) => [spec, ...prev.slice(0, 11)]);
    setActiveFormulaName(clean);
    setSaveNameInput('');
    showToast(`Saved custom formula "${clean}" locally.`);
  };

  const handlePushList = (label: string, list: ConvictionRow[]) => {
    if (!onSendToChartsWatchlist || list.length === 0) return;
    const tickers = list.slice(0, 40).map((r) => r.ticker);
    onSendToChartsWatchlist(`${label} (${tickers.length})`, tickers);
    showToast(`Pushed ${tickers.length} tickers to Charts Watchlist.`);
  };

  const handleExportCsv = (filename: string, list: ConvictionRow[]) => {
    if (list.length === 0) return;
    triggerCsvDownload(filename, exportConvictionRowsToCsv(list));
    showToast(`Exported ${list.length} setups to ${filename}.`);
  };

  return (
    <div className="space-y-3.5 pb-14" data-testid="phase4-conviction-studio">
      {/* Studio Sub-Navigation + Toast */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
        <div className="inline-flex items-center gap-1 bg-nv-canvas p-0.5 rounded-md border border-nv-border text-[12px]">
          <button
            type="button"
            data-testid="phase4-subtab-conviction"
            onClick={() => setSubTab('CONVICTION')}
            className={`px-3 py-1.5 rounded font-medium cursor-pointer whitespace-nowrap transition-colors ${
              subTab === 'CONVICTION'
                ? 'bg-nv-primary text-nv-on-primary'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            Conviction Leaderboard ({summary.tier1Count + summary.actionableCount})
          </button>
          <button
            type="button"
            data-testid="phase4-subtab-formula"
            onClick={() => setSubTab('FORMULA')}
            className={`px-3 py-1.5 rounded font-medium cursor-pointer whitespace-nowrap transition-colors ${
              subTab === 'FORMULA'
                ? 'bg-nv-primary text-nv-on-primary'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            Custom Formula Studio ({formulaMatchedRows.length})
          </button>
          <button
            type="button"
            data-testid="phase4-subtab-journal"
            onClick={() => setSubTab('JOURNAL')}
            className={`px-3 py-1.5 rounded font-medium cursor-pointer whitespace-nowrap transition-colors ${
              subTab === 'JOURNAL'
                ? 'bg-nv-primary text-nv-on-primary'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            Trade Execution Journal ({journalMetrics.summary.totalIdeas})
          </button>
        </div>

        <div className="text-[11px] text-nv-ink-muted">
          Unified Phases 1–3 Fusion · Stage 2 (30) · RS &amp; Pivot (25) · Inst. Clean &amp; VGM (25) · Theme &amp; F&amp;O (20)
        </div>
      </div>

      {toastMsg && (
        <div className="px-3.5 py-2 rounded-lg border border-nv-positive/35 bg-nv-positive/10 text-[12px] text-nv-positive font-medium">
          {toastMsg}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1: UNIFIED INSTITUTIONAL CONVICTION LEADERBOARD                   */}
      {/* ===================================================================== */}
      {subTab === 'CONVICTION' && (
        <div className="space-y-3.5">
          {/* Top 5 KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[11px] font-medium text-nv-ink-muted">Tier-1 High Conviction</div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="num font-mono text-lg font-bold text-nv-positive">
                  {summary.tier1Count}
                </span>
                <span className="text-[11px] text-nv-ink-subtle">score ≥75 · S2</span>
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[11px] font-medium text-nv-ink-muted">Actionable Setups</div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="num font-mono text-lg font-bold text-nv-info">
                  {summary.actionableCount}
                </span>
                <span className="text-[11px] text-nv-ink-subtle">S2 / S1B coils</span>
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[11px] font-medium text-nv-ink-muted">Leading Theme Overlap</div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="num font-mono text-lg font-bold text-nv-accent">
                  {summary.leadingThemeAlignedCount}
                </span>
                <span className="text-[11px] text-nv-ink-subtle">in ≥50% S2 themes</span>
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[11px] font-medium text-nv-ink-muted">F&amp;O Liquid Leaders</div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="num font-mono text-lg font-bold text-nv-ink">
                  {summary.fnoAlignedCount}
                </span>
                <span className="text-[11px] text-nv-ink-subtle">avg top-20 {summary.avgConvictionTop20}</span>
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5 col-span-2 lg:col-span-1">
              <div className="text-[11px] font-medium text-nv-ink-muted">Journal Live Return</div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span
                  className={`num font-mono text-lg font-bold ${
                    journalMetrics.summary.cumulativeReturnPct >= 0
                      ? 'text-nv-positive'
                      : 'text-nv-negative'
                  }`}
                >
                  {formatSignedPct(journalMetrics.summary.cumulativeReturnPct, 2)}
                </span>
                <span className="num font-mono text-[11px] text-nv-ink-subtle">
                  {journalMetrics.summary.totalIdeas} logged
                </span>
              </div>
            </div>
          </div>

          {/* Top 10 Conviction Pillar Breakdown Visual + Position Sizing Controls */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5">
            <div className="xl:col-span-8 bg-nv-surface border border-nv-border rounded-lg p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div>
                  <h3 className="text-[13px] font-semibold text-nv-ink font-display">
                    Top-10 Institutional Conviction Factor Attribution (0–100)
                  </h3>
                  <p className="text-[11px] text-nv-ink-muted">
                    Decomposed across Stage/Trend (30), RS/55D Pivot (25), Inst. Clean/VGM (25) &amp; Theme/F&amp;O (20)
                  </p>
                </div>
                <span className="num font-mono text-[11px] text-nv-ink-subtle">
                  Showing {top10ChartData.length} of {filteredConvictionRows.length} matches
                </span>
              </div>
              <div className="h-[225px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={top10ChartData}
                    margin={{ top: 6, right: 12, left: -16, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--nv-chart-grid)" vertical={false} />
                    <XAxis
                      dataKey="ticker"
                      tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                      axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                      tickLine={false}
                      interval={0}
                    />
                    <YAxis
                      domain={[0, 100]}
                      tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      cursor={{ fill: 'var(--nv-surface-hover)', opacity: 0.45 }}
                      contentStyle={{
                        backgroundColor: 'var(--nv-chart-tooltip-bg)',
                        borderColor: 'var(--nv-chart-tooltip-border)',
                        borderRadius: 6,
                        fontSize: 11,
                        fontFamily: 'JetBrains Mono, monospace',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 11, paddingTop: 4 }} />
                    <Bar dataKey="StageTrend" name="Stage/Trend" stackId="a" fill="#10B981" isAnimationActive={false} />
                    <Bar dataKey="RsBreakout" name="RS/Pivot" stackId="a" fill="#38BDF8" isAnimationActive={false} />
                    <Bar dataKey="InstVgm" name="Inst/VGM" stackId="a" fill="#F59E0B" isAnimationActive={false} />
                    <Bar dataKey="ThemeFno" name="Theme/F&O" stackId="a" fill="#A78BFA" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="xl:col-span-4 bg-nv-surface border border-nv-border rounded-lg p-3.5 flex flex-col justify-between gap-3">
              <div>
                <h3 className="text-[13px] font-semibold text-nv-ink font-display">
                  Risk-Normalized Position Sizing Desk
                </h3>
                <p className="text-[11px] text-nv-ink-muted mt-0.5">
                  Auto-computes Entry Trigger, Structural Stop, 2.2R Target &amp; Qty (capped at 20% single-name exposure).
                </p>

                <div className="grid grid-cols-2 gap-2.5 mt-3">
                  <div>
                    <label className="block text-[10.5px] font-medium text-nv-ink-muted mb-1">
                      Trading Capital (₹)
                    </label>
                    <input
                      type="number"
                      min={50000}
                      step={50000}
                      value={capitalInr}
                      onChange={(e) => setCapitalInr(Math.max(25000, Number(e.target.value) || 1000000))}
                      className="w-full px-2.5 py-1.5 rounded border border-nv-border bg-nv-canvas text-[12px] font-mono text-nv-ink focus:outline-none focus:border-nv-accent"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-medium text-nv-ink-muted mb-1">
                      Risk / Trade (%)
                    </label>
                    <input
                      type="number"
                      min={0.25}
                      max={3}
                      step={0.25}
                      value={riskPerTradePct}
                      onChange={(e) => setRiskPerTradePct(Math.max(0.25, Math.min(3, Number(e.target.value) || 1)))}
                      className="w-full px-2.5 py-1.5 rounded border border-nv-border bg-nv-canvas text-[12px] font-mono text-nv-ink focus:outline-none focus:border-nv-accent"
                    />
                  </div>
                </div>

                <div className="mt-3 pt-2.5 border-t border-nv-border/70 grid grid-cols-2 gap-2 text-[11px]">
                  <div>
                    <div className="text-nv-ink-subtle">Max Risk / Idea</div>
                    <div className="num font-mono font-semibold text-nv-ink mt-0.5">
                      {formatInr(Math.round((capitalInr * riskPerTradePct) / 100))}
                    </div>
                  </div>
                  <div>
                    <div className="text-nv-ink-subtle">Single-Name Cap (20%)</div>
                    <div className="num font-mono font-semibold text-nv-ink mt-0.5">
                      {formatInr(Math.round(capitalInr * 0.2))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-nv-border/70">
                <button
                  type="button"
                  data-testid="phase4-export-csv-btn"
                  onClick={() => handleExportCsv('indus-conviction-leaders.csv', filteredConvictionRows.slice(0, 100))}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-[11px] font-medium text-nv-ink cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-nv-ink-muted" />
                  <span>Export CSV</span>
                </button>
                {onSendToChartsWatchlist && (
                  <button
                    type="button"
                    onClick={() => handlePushList('Tier-1 Conviction', filteredConvictionRows)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-nv-accent/40 bg-nv-accent/12 hover:bg-nv-accent/20 text-[11px] font-semibold text-nv-accent cursor-pointer whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Push Top 40 to Charts</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Filter Strip + Conviction Matrix Table */}
          <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
            <div className="px-3.5 py-2.5 border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1 text-[11px]">
                {(['ALL', 'TIER_1_CONVICTION', 'ACTIONABLE_SETUP', 'WATCHLIST_COIL', 'AVOID_WEAK'] as const).map(
                  (t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTierFilter(t)}
                      className={`px-2.5 py-1 rounded border font-medium cursor-pointer whitespace-nowrap transition-colors ${
                        tierFilter === t
                          ? 'bg-nv-surface-2 text-nv-ink border-nv-border-strong'
                          : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                      }`}
                    >
                      {t === 'ALL' ? 'All Tiers' : TIER_LABEL[t].short}
                    </button>
                  )
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <select
                  aria-label="Filter by theme"
                  value={themeFilter}
                  onChange={(e) => setThemeFilter(e.target.value)}
                  className="px-2 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink text-[11px] focus:outline-none"
                >
                  {themeOptions.map((th) => (
                    <option key={th} value={th}>
                      {th === 'ALL' ? 'All Themes' : th}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setFnoOnly((v) => !v)}
                  className={`px-2.5 py-1 rounded border font-medium cursor-pointer whitespace-nowrap ${
                    fnoOnly
                      ? 'bg-nv-info/15 text-nv-info border-nv-info/40'
                      : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                  }`}
                >
                  F&amp;O Only
                </button>
                <button
                  type="button"
                  onClick={() => setInstCleanOnly((v) => !v)}
                  className={`px-2.5 py-1 rounded border font-medium cursor-pointer whitespace-nowrap ${
                    instCleanOnly
                      ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/40'
                      : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                  }`}
                >
                  Inst. Clean
                </button>
              </div>
            </div>

            <div className="overflow-x-auto" data-testid="conviction-leaderboard-table">
              <table className="w-full text-[12px] border-collapse">
                <thead>
                  <tr className="bg-nv-chrome border-b border-nv-border text-[10px] uppercase tracking-wider text-nv-ink-subtle">
                    <th className="text-left px-3 py-2 font-medium">Ticker · Theme</th>
                    <th className="text-right px-2 py-2 font-medium">Score</th>
                    <th className="text-left px-2 py-2 font-medium">Tier</th>
                    <th className="text-right px-2 py-2 font-medium">CMP / 1D</th>
                    <th className="text-left px-2 py-2 font-medium">Stage · RS</th>
                    <th className="text-right px-2 py-2 font-medium">Entry</th>
                    <th className="text-right px-2 py-2 font-medium">Stop</th>
                    <th className="text-right px-2 py-2 font-medium">Target 2.2R</th>
                    <th className="text-right px-2 py-2 font-medium">Qty</th>
                    <th className="text-left px-2 py-2 font-medium">Confluence Signals</th>
                    <th className="text-right px-3 py-2 font-medium">Act</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/55">
                  {filteredConvictionRows.slice(0, 40).map((row) => {
                    const tierMeta = TIER_LABEL[row.convictionTier];
                    const isPinned = pinnedTickerSet.has(row.ticker.toUpperCase());
                    return (
                      <tr
                        key={row.ticker}
                        onClick={() => onInspectStock(row.ticker)}
                        className="hover:bg-nv-surface-hover/70 cursor-pointer transition-colors"
                      >
                        <td className="px-3 py-2 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-semibold text-nv-ink">{row.ticker}</span>
                            {row.isFno && <span className="text-[10px] font-mono text-nv-info">F&amp;O</span>}
                          </div>
                          <div className="text-[10.5px] text-nv-ink-subtle truncate max-w-[140px]">
                            {row.primaryTheme}
                          </div>
                        </td>
                        <td className="num font-mono text-right px-2 py-2 font-bold text-nv-accent whitespace-nowrap">
                          {row.convictionScore}
                        </td>
                        <td className={`text-[11px] px-2 py-2 whitespace-nowrap ${tierMeta.cls}`}>
                          {tierMeta.short}
                        </td>
                        <td className="num font-mono text-right px-2 py-2 whitespace-nowrap">
                          <div className="font-semibold text-nv-ink">{formatInr(row.cmp)}</div>
                          <div className={`text-[10.5px] ${row.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                            {formatSignedPct(row.change1dPct, 1)}
                          </div>
                        </td>
                        <td className="font-mono text-[11px] px-2 py-2 whitespace-nowrap">
                          <span
                            className={`font-semibold ${
                              row.stage === 'STAGE_2'
                                ? 'text-nv-positive'
                                : row.stage === 'STAGE_1B'
                                ? 'text-nv-info'
                                : row.stage === 'STAGE_4'
                                ? 'text-nv-negative'
                                : 'text-nv-ink-muted'
                            }`}
                          >
                            {row.stageShort}
                          </span>
                          <span className="text-nv-ink-subtle"> · </span>
                          <span className="num text-nv-ink">RS {row.rsRating}</span>
                        </td>
                        <td className="num font-mono text-right px-2 py-2 text-nv-ink whitespace-nowrap">
                          {formatInr(row.entryTrigger)}
                        </td>
                        <td className="num font-mono text-right px-2 py-2 text-nv-negative whitespace-nowrap">
                          <div>{formatInr(row.stopLoss)}</div>
                          <div className="text-[10px] text-nv-ink-subtle">-{row.riskPctFromEntry.toFixed(1)}%</div>
                        </td>
                        <td className="num font-mono text-right px-2 py-2 text-nv-positive font-semibold whitespace-nowrap">
                          {formatInr(row.target2R)}
                        </td>
                        <td className="num font-mono text-right px-2 py-2 text-nv-ink whitespace-nowrap">
                          {row.suggestedQty}
                        </td>
                        <td className="px-2 py-2 text-[11px] text-nv-ink-muted whitespace-nowrap max-w-[205px] truncate">
                          {row.signalTags.length > 0 ? row.signalTags.join(' · ') : 'Base structure'}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              data-testid={`pin-journal-${row.ticker}`}
                              aria-label={`Log ${row.ticker} to Trade Journal`}
                              title={isPinned ? 'Logged in Journal' : 'Log to Trade Journal'}
                              onClick={(e) => {
                                e.stopPropagation();
                                handlePinToJournal(row);
                              }}
                              className={`p-1 rounded border cursor-pointer ${
                                isPinned
                                  ? 'border-nv-positive/40 bg-nv-positive/15 text-nv-positive'
                                  : 'border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink-2'
                              }`}
                            >
                              {isPinned ? <Check className="w-3.5 h-3.5" /> : <BookmarkPlus className="w-3.5 h-3.5" />}
                            </button>
                            {onOpenChart && (
                              <button
                                type="button"
                                aria-label={`Open ${row.ticker} chart`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenChart(row.ticker);
                                }}
                                className="p-1 rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink-2 cursor-pointer"
                              >
                                <CandlestickChart className="w-3.5 h-3.5 text-nv-accent" />
                              </button>
                            )}
                            <button
                              type="button"
                              aria-label={`Inspect ${row.ticker}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onInspectStock(row.ticker);
                              }}
                              className="p-1 rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink-2 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: CUSTOM MULTI-CONDITION FORMULA STUDIO                          */}
      {/* ===================================================================== */}
      {subTab === 'FORMULA' && (
        <div className="space-y-3.5" data-testid="phase4-formula-studio">
          {/* Presets Bar */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-nv-accent" />
                <h3 className="text-[13px] font-semibold text-nv-ink font-display">
                  Institutional Formula Presets &amp; Custom Screen Builder
                </h3>
                <span className="num font-mono text-[11px] text-nv-ink-subtle">
                  · Active: {activeFormulaName} · {formulaMatchedRows.length} matches
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => handleExportCsv('indus-formula-matches.csv', formulaMatchedRows)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3 h-3" />
                  <span>Export CSV</span>
                </button>
                {onSendToChartsWatchlist && (
                  <button
                    type="button"
                    onClick={() => handlePushList(activeFormulaName, formulaMatchedRows)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-nv-accent/40 bg-nv-accent/12 hover:bg-nv-accent/20 text-nv-accent font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Send className="w-3 h-3" />
                    <span>Push {Math.min(40, formulaMatchedRows.length)} to Charts</span>
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {[...INSTITUTIONAL_FORMULA_PRESETS, ...savedFormulas].map((spec) => (
                <button
                  key={spec.id}
                  type="button"
                  onClick={() => handleApplyFormulaSpec(spec)}
                  className={`px-2.5 py-1.5 rounded border text-[11.5px] font-medium cursor-pointer whitespace-nowrap transition-colors ${
                    activeFormulaName === spec.name
                      ? 'bg-nv-primary text-nv-on-primary border-nv-primary'
                      : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                  }`}
                >
                  {spec.name}
                </button>
              ))}
            </div>

            {/* Active Rules Editor */}
            <div className="pt-2.5 border-t border-nv-border/70 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-2">
                  <span className="text-nv-ink-muted font-medium">Match Logic:</span>
                  <div className="inline-flex rounded border border-nv-border bg-nv-canvas p-0.5">
                    {(['AND', 'OR'] as const).map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setCombinator(c)}
                        className={`px-2 py-0.5 rounded font-mono font-semibold cursor-pointer ${
                          combinator === c
                            ? 'bg-nv-surface-2 text-nv-ink'
                            : 'text-nv-ink-muted hover:text-nv-ink'
                        }`}
                      >
                        {c === 'AND' ? 'ALL (AND)' : 'ANY (OR)'}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  data-testid="formula-add-rule-btn"
                  onClick={handleAddRule}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink font-medium cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5 text-nv-accent" />
                  <span>Add Condition</span>
                </button>
              </div>

              <div className="space-y-1.5">
                {formulaRules.map((rule, idx) => {
                  const meta =
                    FORMULA_FIELD_META.find((m) => m.key === rule.field) ?? FORMULA_FIELD_META[0];
                  return (
                    <div
                      key={rule.id}
                      className="flex flex-wrap items-center gap-2 bg-nv-canvas border border-nv-border/80 rounded-md px-2.5 py-1.5 text-[12px]"
                    >
                      <span className="num font-mono text-[10.5px] text-nv-ink-subtle w-9">
                        {idx === 0 ? 'IF' : combinator}
                      </span>
                      <select
                        aria-label="Rule field"
                        value={rule.field}
                        onChange={(e) =>
                          handleUpdateRule(rule.id, { field: e.target.value as FormulaFieldKey })
                        }
                        className="px-2 py-1 rounded border border-nv-border bg-nv-surface text-nv-ink text-[12px] focus:outline-none"
                      >
                        {FORMULA_FIELD_META.map((m) => (
                          <option key={m.key} value={m.key}>
                            {m.label}
                          </option>
                        ))}
                      </select>

                      <select
                        aria-label="Rule operator"
                        value={rule.operator}
                        onChange={(e) =>
                          handleUpdateRule(rule.id, { operator: e.target.value as FormulaOperator })
                        }
                        className="px-2 py-1 rounded border border-nv-border bg-nv-surface font-mono text-nv-ink text-[12px] focus:outline-none"
                      >
                        {(meta.kind === 'enum'
                          ? (['eq', 'neq'] as FormulaOperator[])
                          : (['gte', 'lte', 'eq', 'neq'] as FormulaOperator[])
                        ).map((op) => (
                          <option key={op} value={op}>
                            {OP_LABELS[op]}
                          </option>
                        ))}
                      </select>

                      {meta.kind === 'enum' && meta.enumOptions ? (
                        <select
                          aria-label="Rule enum value"
                          value={String(rule.value)}
                          onChange={(e) => handleUpdateRule(rule.id, { value: e.target.value })}
                          className="px-2 py-1 rounded border border-nv-border bg-nv-surface text-nv-ink text-[12px] focus:outline-none"
                        >
                          {meta.enumOptions.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div className="inline-flex items-center gap-1">
                          <input
                            type="number"
                            step="any"
                            value={Number(rule.value)}
                            onChange={(e) =>
                              handleUpdateRule(rule.id, { value: Number(e.target.value) })
                            }
                            className="w-24 px-2 py-1 rounded border border-nv-border bg-nv-surface font-mono text-nv-ink text-[12px] focus:outline-none"
                          />
                          {meta.unit && (
                            <span className="text-[11px] font-mono text-nv-ink-subtle">{meta.unit}</span>
                          )}
                        </div>
                      )}

                      <button
                        type="button"
                        aria-label="Remove condition"
                        onClick={() =>
                          setFormulaRules((prev) => prev.filter((r) => r.id !== rule.id))
                        }
                        className="ml-auto p-1 rounded text-nv-ink-muted hover:text-nv-negative cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Save Custom Formula */}
              <div className="flex flex-wrap items-center gap-2 pt-1.5">
                <input
                  type="text"
                  value={saveNameInput}
                  onChange={(e) => setSaveNameInput(e.target.value)}
                  placeholder="Name custom formula (e.g. ES2 Defence Leaders)..."
                  className="flex-1 min-w-[220px] px-2.5 py-1.5 rounded border border-nv-border bg-nv-canvas text-[12px] text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
                />
                <button
                  type="button"
                  data-testid="formula-save-btn"
                  onClick={handleSaveCustomFormula}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-nv-primary text-nv-on-primary text-[12px] font-medium cursor-pointer whitespace-nowrap"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Formula</span>
                </button>
              </div>
            </div>
          </div>

          {/* Formula Results Table */}
          <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-[12px] border-collapse">
                <thead>
                  <tr className="bg-nv-chrome border-b border-nv-border text-[10px] uppercase tracking-wider text-nv-ink-subtle">
                    <th className="text-left px-3 py-2 font-medium">Ticker</th>
                    <th className="text-right px-2 py-2 font-medium">Conviction</th>
                    <th className="text-right px-2 py-2 font-medium">CMP</th>
                    <th className="text-right px-2 py-2 font-medium">1D %</th>
                    <th className="text-right px-2 py-2 font-medium">1M %</th>
                    <th className="text-left px-2 py-2 font-medium">Stage</th>
                    <th className="text-right px-2 py-2 font-medium">RS</th>
                    <th className="text-right px-2 py-2 font-medium">VCP</th>
                    <th className="text-right px-2 py-2 font-medium">RVOL</th>
                    <th className="text-right px-2 py-2 font-medium">ROE %</th>
                    <th className="text-right px-2 py-2 font-medium">Inst</th>
                    <th className="text-right px-3 py-2 font-medium">Act</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/55">
                  {formulaMatchedRows.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="px-4 py-8 text-center text-xs text-nv-ink-muted">
                        No Nifty 500 stocks match all active formula conditions. Relax a threshold or switch to OR logic.
                      </td>
                    </tr>
                  ) : (
                    formulaMatchedRows.slice(0, 45).map((r) => (
                      <tr
                        key={r.ticker}
                        onClick={() => onInspectStock(r.ticker)}
                        className="hover:bg-nv-surface-hover/70 cursor-pointer"
                      >
                        <td className="px-3 py-1.5 whitespace-nowrap">
                          <div className="font-mono font-semibold text-nv-ink">{r.ticker}</div>
                          <div className="text-[10.5px] text-nv-ink-subtle truncate max-w-[140px]">
                            {r.primaryTheme}
                          </div>
                        </td>
                        <td className="num font-mono text-right px-2 py-1.5 font-bold text-nv-accent whitespace-nowrap">
                          {r.convictionScore}
                        </td>
                        <td className="num font-mono text-right px-2 py-1.5 font-semibold text-nv-ink whitespace-nowrap">
                          {formatInr(r.cmp)}
                        </td>
                        <td className={`num font-mono text-right px-2 py-1.5 whitespace-nowrap ${r.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                          {formatSignedPct(r.change1dPct, 1)}
                        </td>
                        <td className={`num font-mono text-right px-2 py-1.5 whitespace-nowrap ${r.change1mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                          {formatSignedPct(r.change1mPct, 1)}
                        </td>
                        <td className="font-mono text-[11px] font-semibold px-2 py-1.5 text-nv-positive whitespace-nowrap">
                          {r.stageShort}
                        </td>
                        <td className="num font-mono text-right px-2 py-1.5 font-semibold text-nv-ink whitespace-nowrap">
                          {r.rsRating}
                        </td>
                        <td className="num font-mono text-right px-2 py-1.5 text-nv-ink-2 whitespace-nowrap">
                          {r.vcpTightnessScore}
                        </td>
                        <td className="num font-mono text-right px-2 py-1.5 text-nv-ink-2 whitespace-nowrap">
                          {r.rvol20d.toFixed(1)}x
                        </td>
                        <td className="num font-mono text-right px-2 py-1.5 text-nv-ink-2 whitespace-nowrap">
                          {r.roePct.toFixed(1)}%
                        </td>
                        <td className="num font-mono text-right px-2 py-1.5 text-nv-ink-2 whitespace-nowrap">
                          {r.institutionalScore}/4
                        </td>
                        <td className="px-3 py-1.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handlePinToJournal(r);
                            }}
                            className="px-2 py-1 rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-[11px] font-medium text-nv-ink cursor-pointer"
                          >
                            Log Idea
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: LIVE TRADE EXECUTION JOURNAL                                   */}
      {/* ===================================================================== */}
      {subTab === 'JOURNAL' && (
        <div className="space-y-3.5" data-testid="phase4-trade-journal">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[11px] font-medium text-nv-ink-muted">Tracked Ideas</div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="num font-mono text-lg font-bold text-nv-ink">
                  {journalMetrics.summary.totalIdeas}
                </span>
                <span className="text-[11px] text-nv-ink-subtle">
                  {journalMetrics.summary.openCount} open · {journalMetrics.summary.plannedCount} plan
                </span>
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[11px] font-medium text-nv-ink-muted">Capital Deployed</div>
              <div className="mt-1 num font-mono text-lg font-bold text-nv-ink">
                {formatInr(journalMetrics.summary.totalInvestedInr)}
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[11px] font-medium text-nv-ink-muted">Cumulative Live P&amp;L</div>
              <div
                className={`mt-1 num font-mono text-lg font-bold ${
                  journalMetrics.summary.totalLivePnlInr >= 0
                    ? 'text-nv-positive'
                    : 'text-nv-negative'
                }`}
              >
                {journalMetrics.summary.totalLivePnlInr >= 0 ? '+' : ''}
                {formatInr(journalMetrics.summary.totalLivePnlInr)}
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[11px] font-medium text-nv-ink-muted">Cumulative Return %</div>
              <div
                className={`mt-1 num font-mono text-lg font-bold ${
                  journalMetrics.summary.cumulativeReturnPct >= 0
                    ? 'text-nv-positive'
                    : 'text-nv-negative'
                }`}
              >
                {formatSignedPct(journalMetrics.summary.cumulativeReturnPct, 2)}
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5 col-span-2 lg:col-span-1">
              <div className="text-[11px] font-medium text-nv-ink-muted">Win Rate · Avg R</div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="num font-mono text-lg font-bold text-nv-accent">
                  {journalMetrics.summary.winRatePct}%
                </span>
                <span className="num font-mono text-xs text-nv-ink-2">
                  {journalMetrics.summary.avgRMultiple >= 0 ? '+' : ''}
                  {journalMetrics.summary.avgRMultiple.toFixed(2)}R
                </span>
              </div>
            </div>
          </div>

          <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
            <div className="px-3.5 py-2.5 border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[13px] font-semibold text-nv-ink font-display">
                  Live Mark-to-Market Trade Execution Journal
                </h3>
                <p className="text-[11px] text-nv-ink-muted">
                  Click status to cycle PLANNED → OPEN → CLOSED · Marked live against current NSE CMP
                </p>
              </div>
              <div className="flex items-center gap-1 text-[11px]">
                {(['ALL', 'PLANNED', 'OPEN', 'CLOSED'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setJournalStatusFilter(st)}
                    className={`px-2.5 py-1 rounded border font-medium cursor-pointer whitespace-nowrap ${
                      journalStatusFilter === st
                        ? 'bg-nv-surface-2 text-nv-ink border-nv-border-strong'
                        : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                    }`}
                  >
                    {st === 'ALL' ? 'All Ideas' : st}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-[12px] border-collapse">
                <thead>
                  <tr className="bg-nv-chrome border-b border-nv-border text-[10px] uppercase tracking-wider text-nv-ink-subtle">
                    <th className="text-left px-3 py-2 font-medium">Ticker · Entry Setup</th>
                    <th className="text-left px-2 py-2 font-medium">Status</th>
                    <th className="text-right px-2 py-2 font-medium">Entry</th>
                    <th className="text-right px-2 py-2 font-medium">Live CMP</th>
                    <th className="text-right px-2 py-2 font-medium">Return %</th>
                    <th className="text-right px-2 py-2 font-medium">Live P&amp;L</th>
                    <th className="text-right px-2 py-2 font-medium">R-Mult</th>
                    <th className="text-right px-2 py-2 font-medium">Stop / Target</th>
                    <th className="text-right px-2 py-2 font-medium">Qty</th>
                    <th className="text-right px-3 py-2 font-medium">Act</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/55">
                  {visibleJournalRows.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-xs text-nv-ink-muted">
                        No ideas logged yet. Click the bookmark icon on any setup in Conviction Leaderboard to track it live.
                      </td>
                    </tr>
                  ) : (
                    visibleJournalRows.map((row) => (
                      <tr
                        key={row.id}
                        onClick={() => onInspectStock(row.ticker)}
                        className="hover:bg-nv-surface-hover/70 cursor-pointer"
                      >
                        <td className="px-3 py-2 whitespace-nowrap">
                          <div className="font-mono font-semibold text-nv-ink">
                            {row.ticker} · <span className="text-nv-accent">{row.convictionAtEntry}</span>
                          </div>
                          <div className="text-[10.5px] text-nv-ink-subtle truncate max-w-[180px]">
                            {row.stageAtEntry} · RS {row.rsAtEntry} · {row.theme}
                          </div>
                        </td>
                        <td className="px-2 py-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleCycleJournalStatus(row.id);
                            }}
                            className={`px-2 py-0.5 rounded border font-mono text-[10.5px] font-semibold cursor-pointer ${
                              row.status === 'OPEN'
                                ? 'border-nv-positive/40 bg-nv-positive/12 text-nv-positive'
                                : row.status === 'CLOSED'
                                ? 'border-nv-border bg-nv-canvas text-nv-ink-muted'
                                : 'border-nv-info/40 bg-nv-info/12 text-nv-info'
                            }`}
                          >
                            {row.status}
                          </button>
                        </td>
                        <td className="num font-mono text-right px-2 py-2 text-nv-ink whitespace-nowrap">
                          {formatInr(row.entryPrice)}
                        </td>
                        <td className="num font-mono text-right px-2 py-2 font-semibold text-nv-ink whitespace-nowrap">
                          {formatInr(row.liveCmp)}
                        </td>
                        <td
                          className={`num font-mono text-right px-2 py-2 font-semibold whitespace-nowrap ${
                            row.liveReturnPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                          }`}
                        >
                          {formatSignedPct(row.liveReturnPct, 2)}
                        </td>
                        <td
                          className={`num font-mono text-right px-2 py-2 font-semibold whitespace-nowrap ${
                            row.livePnlInr >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                          }`}
                        >
                          {row.livePnlInr >= 0 ? '+' : ''}
                          {formatInr(row.livePnlInr)}
                        </td>
                        <td
                          className={`num font-mono text-right px-2 py-2 font-semibold whitespace-nowrap ${
                            row.rMultiple >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                          }`}
                        >
                          {row.rMultiple >= 0 ? '+' : ''}
                          {row.rMultiple.toFixed(2)}R
                        </td>
                        <td className="num font-mono text-right px-2 py-2 whitespace-nowrap text-[11px]">
                          <span className="text-nv-negative">{formatInr(row.stopLoss)}</span>
                          <span className="text-nv-ink-subtle"> / </span>
                          <span className="text-nv-positive">{formatInr(row.targetPrice)}</span>
                        </td>
                        <td className="num font-mono text-right px-2 py-2 text-nv-ink whitespace-nowrap">
                          {row.quantity}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <button
                            type="button"
                            aria-label={`Remove ${row.ticker} from journal`}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveJournalEntry(row.id);
                            }}
                            className="p-1 rounded border border-nv-border bg-nv-canvas hover:text-nv-negative text-nv-ink-muted cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
