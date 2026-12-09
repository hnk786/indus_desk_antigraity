import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Download,
  OctagonAlert,
  Plus,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import type { StockRecord } from '../../types/market';
import type { JournalPrefillTrade } from '../Modals/QuickToolsModal';
import { formatInr, formatSignedPct } from '../../utils/analytics';

export interface TradeJournalEntry {
  id: string;
  ticker: string;
  side: 'LONG' | 'SHORT';
  quantity: number;
  entryPrice: number;
  stopLoss: number;
  targetPrice: number;
  entryDate: string;
  exitPrice: number | null;
  exitDate: string;
  chargesInr: number;
  setup: string;
  notes: string;
  status: 'OPEN' | 'CLOSED';
}

const JOURNAL_STORAGE_KEY = 'nv_trade_journal_v1';
const RISK_GUARD_STORAGE_KEY = 'nv_paper_risk_guard_v1';

const SETUP_PRESETS = [
  'Stage 2 Breakout',
  '20 EMA Pullback',
  '55D Pivot Breakout',
  'Darvas Box',
  'ORB / Intraday',
  'Results Play',
  'Mean Reversion',
];

function loadJournal(): TradeJournalEntry[] {
  try {
    const raw = localStorage.getItem(JOURNAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveJournal(entries: TradeJournalEntry[]): void {
  try {
    localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(entries.slice(0, 300)));
  } catch {}
}

interface RiskGuardState {
  dailyLossLimitInr: number;
  killSwitchActive: boolean;
}

function loadRiskGuard(): RiskGuardState {
  try {
    const raw = localStorage.getItem(RISK_GUARD_STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        dailyLossLimitInr: Number(p.dailyLossLimitInr) || 5000,
        killSwitchActive: Boolean(p.killSwitchActive),
      };
    }
  } catch {}
  return { dailyLossLimitInr: 5000, killSwitchActive: false };
}

interface TradeJournalPanelProps {
  stocks: StockRecord[];
  prefillTrade?: JournalPrefillTrade | null;
  onConsumedPrefill?: () => void;
  onInspectStock?: (ticker: string) => void;
}

export const TradeJournalPanel: React.FC<TradeJournalPanelProps> = ({
  stocks,
  prefillTrade,
  onConsumedPrefill,
  onInspectStock,
}) => {
  const [entries, setEntries] = useState<TradeJournalEntry[]>(() => loadJournal());
  const [riskGuard, setRiskGuard] = useState<RiskGuardState>(() => loadRiskGuard());
  const [showAddForm, setShowAddForm] = useState(false);

  const [ticker, setTicker] = useState(stocks[0]?.ticker ?? 'RELIANCE');
  const [side, setSide] = useState<'LONG' | 'SHORT'>('LONG');
  const [quantity, setQuantity] = useState<number>(50);
  const [entryPrice, setEntryPrice] = useState<number>(stocks[0]?.cmp ?? 1000);
  const [stopLoss, setStopLoss] = useState<number>(950);
  const [targetPrice, setTargetPrice] = useState<number>(1100);
  const [entryDate, setEntryDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [exitPrice, setExitPrice] = useState<string>('');
  const [exitDate, setExitDate] = useState<string>('');
  const [chargesInr, setChargesInr] = useState<number>(40);
  const [setup, setSetup] = useState<string>(SETUP_PRESETS[0]);
  const [notes, setNotes] = useState<string>('');

  useEffect(() => {
    try {
      localStorage.setItem(RISK_GUARD_STORAGE_KEY, JSON.stringify(riskGuard));
    } catch {}
  }, [riskGuard]);

  useEffect(() => {
    if (!prefillTrade) return;
    setTicker(prefillTrade.ticker);
    setSide(prefillTrade.side);
    setQuantity(prefillTrade.quantity);
    setEntryPrice(prefillTrade.entryPrice);
    setStopLoss(prefillTrade.stopLoss);
    setTargetPrice(prefillTrade.targetPrice);
    setSetup(prefillTrade.setup || SETUP_PRESETS[0]);
    setExitPrice('');
    setExitDate('');
    setShowAddForm(true);
    onConsumedPrefill?.();
  }, [prefillTrade, onConsumedPrefill]);

  const stockMap = useMemo(() => new Map(stocks.map((s) => [s.ticker, s])), [stocks]);

  const computedRows = useMemo(() => {
    return entries.map((e) => {
      const liveCmp = stockMap.get(e.ticker)?.cmp ?? e.entryPrice;
      const mark = e.status === 'CLOSED' && e.exitPrice !== null ? e.exitPrice : liveCmp;
      const dir = e.side === 'LONG' ? 1 : -1;
      const grossPnl = (mark - e.entryPrice) * e.quantity * dir;
      const netPnl = Math.round(grossPnl - (e.chargesInr || 0));
      const riskPerShare = Math.max(0.05, Math.abs(e.entryPrice - e.stopLoss));
      const rMultiple = Math.round(((mark - e.entryPrice) * dir / riskPerShare) * 100) / 100;
      const returnPct =
        e.entryPrice > 0 ? Math.round(((mark - e.entryPrice) * dir / e.entryPrice) * 1000) / 10 : 0;
      return { ...e, liveCmp, netPnl, rMultiple, returnPct };
    });
  }, [entries, stockMap]);

  const kpis = useMemo(() => {
    const closed = computedRows.filter((r) => r.status === 'CLOSED');
    const netProfit = computedRows.reduce((s, r) => s + r.netPnl, 0);
    const totalCharges = computedRows.reduce((s, r) => s + (r.chargesInr || 0), 0);
    const wins = closed.filter((r) => r.netPnl > 0);
    const losses = closed.filter((r) => r.netPnl <= 0);
    const winRatePct = closed.length > 0 ? Math.round((wins.length / closed.length) * 1000) / 10 : 0;
    const grossWin = wins.reduce((s, r) => s + r.netPnl, 0);
    const grossLoss = Math.abs(losses.reduce((s, r) => s + r.netPnl, 0));
    const profitFactor = grossLoss > 0 ? Math.round((grossWin / grossLoss) * 100) / 100 : grossWin > 0 ? 9.99 : 0;
    const avgR =
      closed.length > 0
        ? Math.round((closed.reduce((s, r) => s + r.rMultiple, 0) / closed.length) * 100) / 100
        : 0;

    const todayStr = new Date().toISOString().slice(0, 10);
    const todayLossInr = Math.max(
      0,
      -computedRows
        .filter((r) => (r.exitDate || r.entryDate) === todayStr && r.netPnl < 0)
        .reduce((s, r) => s + r.netPnl, 0)
    );
    const lossLimitBreached = todayLossInr >= riskGuard.dailyLossLimitInr;
    return {
      netProfit,
      totalCharges,
      winRatePct,
      profitFactor,
      avgR,
      closedCount: closed.length,
      openCount: computedRows.length - closed.length,
      todayLossInr,
      lossLimitBreached,
    };
  }, [computedRows, riskGuard.dailyLossLimitInr]);

  const isTradingHalted = riskGuard.killSwitchActive || kpis.lossLimitBreached;

  const handleAddTrade = (e: React.FormEvent) => {
    e.preventDefault();
    if (isTradingHalted && !exitPrice) return;
    const parsedExit = exitPrice.trim() ? Number(exitPrice) : null;
    const nextEntry: TradeJournalEntry = {
      id: `tj-${Date.now().toString(36)}`,
      ticker: ticker.toUpperCase(),
      side,
      quantity: Math.max(1, quantity || 1),
      entryPrice: Math.max(0.1, entryPrice || 1),
      stopLoss: Math.max(0.1, stopLoss || 1),
      targetPrice: Math.max(0.1, targetPrice || 1),
      entryDate,
      exitPrice: parsedExit,
      exitDate: parsedExit !== null ? exitDate || new Date().toISOString().slice(0, 10) : '',
      chargesInr: Math.max(0, chargesInr || 0),
      setup,
      notes: notes.trim(),
      status: parsedExit !== null ? 'CLOSED' : 'OPEN',
    };
    const next = [nextEntry, ...entries];
    setEntries(next);
    saveJournal(next);
    setShowAddForm(false);
    setNotes('');
  };

  const handleClosePosition = (id: string, closeAtCmp: number) => {
    const next = entries.map((e) =>
      e.id === id
        ? {
            ...e,
            exitPrice: Math.round(closeAtCmp * 100) / 100,
            exitDate: new Date().toISOString().slice(0, 10),
            status: 'CLOSED' as const,
          }
        : e
    );
    setEntries(next);
    saveJournal(next);
  };

  const handleDelete = (id: string) => {
    const next = entries.filter((e) => e.id !== id);
    setEntries(next);
    saveJournal(next);
  };

  const handleExportCsv = () => {
    const header = 'Ticker,Side,Qty,Entry,Stop,Target,Exit,Status,NetPnlINR,RMultiple,Charges,Setup,EntryDate,ExitDate,Notes\n';
    const body = computedRows
      .map((r) =>
        [
          r.ticker,
          r.side,
          r.quantity,
          r.entryPrice,
          r.stopLoss,
          r.targetPrice,
          r.exitPrice ?? r.liveCmp,
          r.status,
          r.netPnl,
          r.rMultiple,
          r.chargesInr,
          `"${r.setup.replace(/"/g, '""')}"`,
          r.entryDate,
          r.exitDate,
          `"${r.notes.replace(/"/g, '""')}"`,
        ].join(',')
      )
      .join('\n');
    const blob = new Blob([header + body], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `indus-trade-journal-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-3.5 pb-14" data-testid="trade-journal-panel">
      {/* Paper / Live Risk Guardrail Banner: Daily Loss Limit & Kill Switch */}
      <div
        className={`rounded-lg border p-3.5 flex flex-wrap items-center justify-between gap-3 ${
          isTradingHalted
            ? 'bg-nv-negative/10 border-nv-negative/45'
            : 'bg-nv-surface border-nv-border'
        }`}
      >
        <div className="flex items-start gap-2.5">
          {isTradingHalted ? (
            <OctagonAlert className="w-5 h-5 text-nv-negative shrink-0 mt-0.5" />
          ) : (
            <ShieldAlert className="w-5 h-5 text-nv-accent shrink-0 mt-0.5" />
          )}
          <div>
            <div className="text-xs font-semibold text-nv-ink flex items-center gap-2">
              <span>Paper &amp; Desk Risk Guardrails (Daily Loss Limit + Kill Switch)</span>
              {isTradingHalted && (
                <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold rounded bg-nv-negative text-white">
                  NEW ENTRIES HALTED
                </span>
              )}
            </div>
            <p className="text-[11px] text-nv-ink-muted mt-0.5">
              Today&apos;s realized/open loss:{' '}
              <strong className="font-mono text-nv-ink">₹{kpis.todayLossInr.toLocaleString('en-IN')}</strong> / Limit{' '}
              <strong className="font-mono text-nv-ink">₹{riskGuard.dailyLossLimitInr.toLocaleString('en-IN')}</strong>
              {kpis.lossLimitBreached ? ' — Daily loss cap breached!' : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <label className="inline-flex items-center gap-1.5 text-[11px] text-nv-ink-muted">
            Daily Limit (₹)
            <input
              type="number"
              min={1000}
              step={1000}
              value={riskGuard.dailyLossLimitInr}
              onChange={(e) =>
                setRiskGuard((prev) => ({ ...prev, dailyLossLimitInr: Number(e.target.value) || 5000 }))
              }
              className="w-24 h-7 px-2 bg-nv-canvas border border-nv-border rounded font-mono text-xs text-nv-ink"
            />
          </label>

          <button
            type="button"
            data-testid="paper-kill-switch-btn"
            onClick={() =>
              setRiskGuard((prev) => ({ ...prev, killSwitchActive: !prev.killSwitchActive }))
            }
            className={`inline-flex items-center gap-1.5 h-7 px-2.5 text-[11px] font-semibold rounded border cursor-pointer ${
              riskGuard.killSwitchActive
                ? 'bg-nv-negative text-white border-nv-negative'
                : 'bg-nv-canvas text-nv-ink-2 border-nv-border hover:text-nv-ink'
            }`}
          >
            <OctagonAlert className="w-3.5 h-3.5" />
            <span>{riskGuard.killSwitchActive ? 'Kill Switch: ON' : 'Kill Switch: OFF'}</span>
          </button>
        </div>
      </div>

      {/* Journal KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-2.5">
        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[10px] uppercase text-nv-ink-subtle">Net Journal P&amp;L</div>
          <div className={`font-mono text-lg font-bold mt-0.5 ${kpis.netProfit >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
            {kpis.netProfit >= 0 ? '+' : '-'}₹{Math.abs(kpis.netProfit).toLocaleString('en-IN')}
          </div>
        </div>
        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[10px] uppercase text-nv-ink-subtle">Win Rate</div>
          <div className="font-mono text-lg font-bold text-nv-ink mt-0.5">{kpis.winRatePct}%</div>
          <div className="text-[10px] text-nv-ink-muted">{kpis.closedCount} closed</div>
        </div>
        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[10px] uppercase text-nv-ink-subtle">Profit Factor</div>
          <div className="font-mono text-lg font-bold text-nv-info mt-0.5">{kpis.profitFactor.toFixed(2)}</div>
        </div>
        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[10px] uppercase text-nv-ink-subtle">Avg R-Multiple</div>
          <div className={`font-mono text-lg font-bold mt-0.5 ${kpis.avgR >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
            {kpis.avgR >= 0 ? '+' : ''}{kpis.avgR.toFixed(2)}R
          </div>
        </div>
        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[10px] uppercase text-nv-ink-subtle">Open Positions</div>
          <div className="font-mono text-lg font-bold text-nv-accent mt-0.5">{kpis.openCount}</div>
        </div>
        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[10px] uppercase text-nv-ink-subtle">Total Charges</div>
          <div className="font-mono text-lg font-bold text-nv-ink-2 mt-0.5">
            ₹{kpis.totalCharges.toLocaleString('en-IN')}
          </div>
        </div>
      </div>

      {/* Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-nv-accent" />
          <span className="text-xs font-semibold text-nv-ink">
            Execution &amp; R-Multiple Trade Journal
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={computedRows.length === 0}
            className="inline-flex items-center gap-1.5 h-7.5 px-2.5 text-xs bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded text-nv-ink-2 cursor-pointer disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            data-testid="add-journal-trade-btn"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex items-center gap-1.5 h-7.5 px-3 text-xs font-semibold bg-nv-primary text-nv-on-primary hover:bg-nv-primary-hover rounded cursor-pointer"
          >
            {showAddForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>{showAddForm ? 'Cancel' : 'Add a Trade'}</span>
          </button>
        </div>
      </div>

      {showAddForm && (
        <form
          onSubmit={handleAddTrade}
          className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3"
          data-testid="trade-journal-form"
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 text-[11px]">
            <label className="text-nv-ink-muted">
              Ticker
              <select
                value={ticker}
                onChange={(e) => {
                  const tk = e.target.value;
                  setTicker(tk);
                  const st = stockMap.get(tk);
                  if (st) {
                    setEntryPrice(Math.round(st.cmp * 100) / 100);
                    setStopLoss(Math.round(st.cmp * 0.95 * 100) / 100);
                    setTargetPrice(Math.round(st.cmp * 1.1 * 100) / 100);
                  }
                }}
                className="mt-1 w-full h-8 px-2 bg-nv-canvas border border-nv-border rounded font-mono text-xs text-nv-ink"
              >
                {stocks.slice(0, 300).map((s) => (
                  <option key={s.ticker} value={s.ticker}>{s.ticker}</option>
                ))}
              </select>
            </label>
            <label className="text-nv-ink-muted">
              Side
              <select
                value={side}
                onChange={(e) => setSide(e.target.value as 'LONG' | 'SHORT')}
                className="mt-1 w-full h-8 px-2 bg-nv-canvas border border-nv-border rounded font-mono text-xs text-nv-ink"
              >
                <option value="LONG">LONG</option>
                <option value="SHORT">SHORT</option>
              </select>
            </label>
            <label className="text-nv-ink-muted">
              Quantity
              <input
                type="number"
                min={1}
                value={quantity}
                onChange={(e) => setQuantity(Number(e.target.value))}
                className="mt-1 w-full h-8 px-2 bg-nv-canvas border border-nv-border rounded font-mono text-xs text-nv-ink"
              />
            </label>
            <label className="text-nv-ink-muted">
              Entry (₹)
              <input
                type="number"
                step="0.05"
                value={entryPrice}
                onChange={(e) => setEntryPrice(Number(e.target.value))}
                className="mt-1 w-full h-8 px-2 bg-nv-canvas border border-nv-border rounded font-mono text-xs text-nv-ink"
              />
            </label>
            <label className="text-nv-ink-muted">
              Stop Loss (₹)
              <input
                type="number"
                step="0.05"
                value={stopLoss}
                onChange={(e) => setStopLoss(Number(e.target.value))}
                className="mt-1 w-full h-8 px-2 bg-nv-canvas border border-nv-border rounded font-mono text-xs text-nv-ink"
              />
            </label>
            <label className="text-nv-ink-muted">
              Target (₹)
              <input
                type="number"
                step="0.05"
                value={targetPrice}
                onChange={(e) => setTargetPrice(Number(e.target.value))}
                className="mt-1 w-full h-8 px-2 bg-nv-canvas border border-nv-border rounded font-mono text-xs text-nv-ink"
              />
            </label>
            <label className="text-nv-ink-muted">
              Entry Date
              <input
                type="date"
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
                className="mt-1 w-full h-8 px-2 bg-nv-canvas border border-nv-border rounded font-mono text-xs text-nv-ink"
              />
            </label>
            <label className="text-nv-ink-muted">
              Exit Price (opt.)
              <input
                type="number"
                step="0.05"
                placeholder="Open"
                value={exitPrice}
                onChange={(e) => setExitPrice(e.target.value)}
                className="mt-1 w-full h-8 px-2 bg-nv-canvas border border-nv-border rounded font-mono text-xs text-nv-ink"
              />
            </label>
            <label className="text-nv-ink-muted">
              Exit Date (opt.)
              <input
                type="date"
                value={exitDate}
                onChange={(e) => setExitDate(e.target.value)}
                className="mt-1 w-full h-8 px-2 bg-nv-canvas border border-nv-border rounded font-mono text-xs text-nv-ink"
              />
            </label>
            <label className="text-nv-ink-muted">
              Charges (₹)
              <input
                type="number"
                min={0}
                value={chargesInr}
                onChange={(e) => setChargesInr(Number(e.target.value))}
                className="mt-1 w-full h-8 px-2 bg-nv-canvas border border-nv-border rounded font-mono text-xs text-nv-ink"
              />
            </label>
            <label className="text-nv-ink-muted sm:col-span-2">
              Setup Tag
              <select
                value={setup}
                onChange={(e) => setSetup(e.target.value)}
                className="mt-1 w-full h-8 px-2 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink"
              >
                {SETUP_PRESETS.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Notes, execution quality, or lessons learned..."
              className="flex-1 min-w-[240px] h-8 px-3 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink"
            />
            <button
              type="submit"
              disabled={isTradingHalted && !exitPrice}
              className="h-8 px-4 text-xs font-semibold bg-nv-positive text-white rounded cursor-pointer disabled:opacity-40"
            >
              {isTradingHalted && !exitPrice ? 'Halted by Risk Guard' : 'Save Trade'}
            </button>
          </div>
        </form>
      )}

      {/* Journal Table */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-x-auto">
        <table className="w-full text-xs text-left border-collapse">
          <thead>
            <tr className="border-b border-nv-border bg-nv-canvas/60 text-[10.5px] uppercase text-nv-ink-muted font-mono">
              <th className="py-2 px-3">Ticker · Setup</th>
              <th className="py-2 px-2">Side</th>
              <th className="py-2 px-2 text-right">Qty</th>
              <th className="py-2 px-2 text-right">Entry → Mark/Exit</th>
              <th className="py-2 px-2 text-right">SL / Target</th>
              <th className="py-2 px-2 text-right">Net P&amp;L</th>
              <th className="py-2 px-2 text-right">R-Mult</th>
              <th className="py-2 px-2">Notes</th>
              <th className="py-2 px-3 text-right">Act</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-nv-border/60">
            {computedRows.length === 0 ? (
              <tr>
                <td colSpan={9} className="py-8 text-center text-xs text-nv-ink-muted">
                  No logged trades yet. Click &ldquo;Add a Trade&rdquo; or use &ldquo;Size It → Log Trade&rdquo; from any Screener row.
                </td>
              </tr>
            ) : (
              computedRows.map((r) => (
                <tr key={r.id} className="hover:bg-nv-surface-hover/50">
                  <td className="py-2 px-3">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onInspectStock?.(r.ticker)}
                        className="font-mono font-bold text-nv-ink hover:text-nv-info cursor-pointer"
                      >
                        {r.ticker}
                      </button>
                      <span className={`px-1 py-0 text-[9.5px] font-mono rounded ${r.status === 'OPEN' ? 'bg-nv-info/15 text-nv-info' : 'bg-nv-canvas text-nv-ink-muted'}`}>
                        {r.status}
                      </span>
                    </div>
                    <div className="text-[10.5px] text-nv-ink-subtle">{r.setup} · {r.entryDate}</div>
                  </td>
                  <td className={`py-2 px-2 font-mono font-semibold ${r.side === 'LONG' ? 'text-nv-positive' : 'text-nv-negative'}`}>
                    {r.side}
                  </td>
                  <td className="py-2 px-2 text-right font-mono text-nv-ink">{r.quantity}</td>
                  <td className="py-2 px-2 text-right font-mono text-nv-ink-2">
                    {formatInr(r.entryPrice)} → {formatInr(r.exitPrice ?? r.liveCmp)}
                    <div className={`text-[10px] ${r.returnPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                      {formatSignedPct(r.returnPct)}
                    </div>
                  </td>
                  <td className="py-2 px-2 text-right font-mono text-[11px]">
                    <div className="text-nv-negative">{formatInr(r.stopLoss)}</div>
                    <div className="text-nv-positive">{formatInr(r.targetPrice)}</div>
                  </td>
                  <td className={`py-2 px-2 text-right font-mono font-bold ${r.netPnl >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                    {r.netPnl >= 0 ? '+' : '-'}₹{Math.abs(r.netPnl).toLocaleString('en-IN')}
                  </td>
                  <td className={`py-2 px-2 text-right font-mono font-semibold ${r.rMultiple >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                    {r.rMultiple >= 0 ? '+' : ''}{r.rMultiple.toFixed(2)}R
                  </td>
                  <td className="py-2 px-2 text-[11px] text-nv-ink-muted max-w-[200px] truncate">
                    {r.notes || '—'}
                  </td>
                  <td className="py-2 px-3 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      {r.status === 'OPEN' && (
                        <button
                          type="button"
                          onClick={() => handleClosePosition(r.id, r.liveCmp)}
                          className="px-2 py-0.5 text-[10.5px] font-semibold bg-nv-accent/15 text-nv-accent border border-nv-accent/35 rounded cursor-pointer"
                        >
                          Close
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDelete(r.id)}
                        title="Delete entry"
                        className="p-1 text-nv-ink-muted hover:text-nv-negative cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
