import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Calculator,
  LineChart as LineChartIcon,
  Loader2,
  PiggyBank,
  ShieldAlert,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { StockRecord } from '../../types/market';
import { formatInr, formatSignedPct } from '../../utils/analytics';

export type QuickToolTab = 'POSITION_SIZE' | 'SIP_PLANNER' | 'INVEST_BACKTEST';

export interface JournalPrefillTrade {
  ticker: string;
  side: 'LONG' | 'SHORT';
  quantity: number;
  entryPrice: number;
  stopLoss: number;
  targetPrice: number;
  setup: string;
}

interface QuickToolsModalProps {
  open: boolean;
  initialTab?: QuickToolTab;
  initialTicker?: string;
  initialStopPrice?: number;
  stocks: StockRecord[];
  onClose: () => void;
  onLogTradeToJournal?: (prefill: JournalPrefillTrade) => void;
}

type StopPresetId = 'CUSTOM' | 'EMA20' | 'DMA50' | 'DMA150' | 'DMA200' | 'SWING_LOW';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export const QuickToolsModal: React.FC<QuickToolsModalProps> = ({
  open,
  initialTab = 'POSITION_SIZE',
  initialTicker,
  initialStopPrice,
  stocks,
  onClose,
  onLogTradeToJournal,
}) => {
  const [activeTab, setActiveTab] = useState<QuickToolTab>(initialTab);

  // ── 1. Position Size State ───────────────────────────────────────────────
  const [capitalInr, setCapitalInr] = useState<number>(1000000);
  const [riskPct, setRiskPct] = useState<number>(1.0);
  const [maxPosPct, setMaxPosPct] = useState<number>(20);
  const [includeCharges, setIncludeCharges] = useState<boolean>(true);
  const [selectedTicker, setSelectedTicker] = useState<string>(initialTicker || stocks[0]?.ticker || 'RELIANCE');
  const [entryPrice, setEntryPrice] = useState<number>(0);
  const [stopPrice, setStopPrice] = useState<number>(0);
  const [stopPreset, setStopPreset] = useState<StopPresetId>('CUSTOM');
  const [setupTag, setSetupTag] = useState<string>('Stage 2 Breakout');

  // ── 2. SIP & Goal Planner State ──────────────────────────────────────────
  const [sipMode, setSipMode] = useState<'MONTHLY' | 'GOAL' | 'LUMPSUM'>('MONTHLY');
  const [sipAmount, setSipAmount] = useState<number>(25000);
  const [goalTargetInr, setGoalTargetInr] = useState<number>(10000000);
  const [lumpSumInr, setLumpSumInr] = useState<number>(500000);
  const [expectedReturnPct, setExpectedReturnPct] = useState<number>(14);
  const [years, setYears] = useState<number>(10);
  const [stepUpPct, setStepUpPct] = useState<number>(10);

  // ── 3. Investment Backtest State ─────────────────────────────────────────
  const [btTicker, setBtTicker] = useState<string>(initialTicker || 'RELIANCE');
  const [btAmount, setBtAmount] = useState<number>(100000);
  const [btHorizon, setBtHorizon] = useState<'6mo' | '1y' | '3y' | '5y'>('3y');
  const [btLoading, setBtLoading] = useState(false);
  const [btError, setBtError] = useState<string | null>(null);
  const [btSeries, setBtSeries] = useState<Array<{ date: string; stockVal: number; niftyVal: number }>>([]);
  const [btSummary, setBtSummary] = useState<{
    stockFinal: number;
    niftyFinal: number;
    stockReturnPct: number;
    niftyReturnPct: number;
    stockCagrPct: number;
    maxDrawdownPct: number;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab);
    const targetTick = initialTicker || selectedTicker || stocks[0]?.ticker || 'RELIANCE';
    setSelectedTicker(targetTick);
    setBtTicker(targetTick);
    const st = stocks.find((s) => s.ticker === targetTick);
    if (st) {
      setEntryPrice(round2(st.cmp));
      if (initialStopPrice && initialStopPrice > 0 && initialStopPrice < st.cmp) {
        setStopPrice(round2(initialStopPrice));
        setStopPreset('CUSTOM');
      } else {
        const defaultStop = round2(st.dma50 > 0 && st.dma50 < st.cmp ? st.dma50 * 0.99 : st.cmp * 0.94);
        setStopPrice(defaultStop);
        setStopPreset(st.dma50 > 0 && st.dma50 < st.cmp ? 'DMA50' : 'CUSTOM');
      }
    }
  }, [open, initialTab, initialTicker, initialStopPrice]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const activeStock = useMemo(
    () => stocks.find((s) => s.ticker === selectedTicker) ?? stocks[0] ?? null,
    [stocks, selectedTicker]
  );

  const stopLevels = useMemo(() => {
    if (!activeStock) {
      return { ema20: 0, dma50: 0, dma150: 0, dma200: 0, swingLow: 0 };
    }
    const cmp = activeStock.cmp;
    const c5d = activeStock.change5dPct ?? 0;
    const ema20 = round2(
      activeStock.swingEma20 && activeStock.swingEma20 > 0
        ? activeStock.swingEma20
        : cmp * (1 - c5d * 0.0045)
    );
    const dma50 = round2(activeStock.dma50 > 0 ? activeStock.dma50 : cmp * 0.95);
    const dma200 = round2(activeStock.dma200 > 0 ? activeStock.dma200 : cmp * 0.9);
    const dma150 = round2((dma50 * 0.35 + dma200 * 0.65));
    const swingLow = round2(
      activeStock.intradayLow && activeStock.intradayLow > 0
        ? Math.min(activeStock.intradayLow * 0.99, cmp * 0.95)
        : cmp * 0.945
    );
    return { ema20, dma50, dma150, dma200, swingLow };
  }, [activeStock]);

  const handleSelectStock = (ticker: string) => {
    setSelectedTicker(ticker);
    const st = stocks.find((s) => s.ticker === ticker);
    if (st) {
      setEntryPrice(round2(st.cmp));
      const nextStop = round2(st.dma50 > 0 && st.dma50 < st.cmp ? st.dma50 * 0.99 : st.cmp * 0.94);
      setStopPrice(nextStop);
      setStopPreset(st.dma50 > 0 && st.dma50 < st.cmp ? 'DMA50' : 'CUSTOM');
    }
  };

  const applyStopPreset = (preset: StopPresetId) => {
    setStopPreset(preset);
    if (preset === 'EMA20' && stopLevels.ema20 > 0) setStopPrice(stopLevels.ema20);
    if (preset === 'DMA50' && stopLevels.dma50 > 0) setStopPrice(stopLevels.dma50);
    if (preset === 'DMA150' && stopLevels.dma150 > 0) setStopPrice(stopLevels.dma150);
    if (preset === 'DMA200' && stopLevels.dma200 > 0) setStopPrice(stopLevels.dma200);
    if (preset === 'SWING_LOW' && stopLevels.swingLow > 0) setStopPrice(stopLevels.swingLow);
  };

  const sizing = useMemo(() => {
    const cap = Math.max(1000, capitalInr || 0);
    const rPct = Math.max(0.1, Math.min(10, riskPct || 1));
    const capPct = Math.max(1, Math.min(100, maxPosPct || 25));
    const entry = Math.max(0.05, entryPrice || 0);
    const stop = Math.max(0.05, stopPrice || 0);
    const riskBudget = (cap * rPct) / 100;
    const rawRiskPerShare = Math.abs(entry - stop);
    const slippagePerShare = includeCharges ? entry * 0.0014 : 0; // ~0.14% NSE STT/brokerage/slippage round-trip
    const effectiveRiskPerShare = Math.max(0.05, rawRiskPerShare + slippagePerShare);

    const riskBasedQty = rawRiskPerShare > 0.01 ? Math.floor(riskBudget / effectiveRiskPerShare) : 0;
    const maxCapBudget = (cap * capPct) / 100;
    const capBasedQty = entry > 0 ? Math.floor(maxCapBudget / entry) : 0;
    const finalQty = Math.max(0, Math.min(riskBasedQty, capBasedQty));
    const isCappedByMaxPos = riskBasedQty > capBasedQty && capBasedQty > 0;
    const positionValue = Math.round(finalQty * entry);
    const positionPct = cap > 0 ? round2((positionValue / cap) * 100) : 0;
    const actualRiskInr = Math.round(finalQty * effectiveRiskPerShare);
    const actualRiskPct = cap > 0 ? round2((actualRiskInr / cap) * 100) : 0;
    const stopDistPct = entry > 0 ? round2((rawRiskPerShare / entry) * 100) : 0;
    const dir = entry >= stop ? 1 : -1;

    return {
      finalQty,
      riskBasedQty,
      isCappedByMaxPos,
      positionValue,
      positionPct,
      riskBudget: Math.round(riskBudget),
      actualRiskInr,
      actualRiskPct,
      riskPerShare: round2(rawRiskPerShare),
      stopDistPct,
      target1_5R: round2(entry + dir * rawRiskPerShare * 1.5),
      target2R: round2(entry + dir * rawRiskPerShare * 2),
      target3R: round2(entry + dir * rawRiskPerShare * 3),
    };
  }, [capitalInr, riskPct, maxPosPct, entryPrice, stopPrice, includeCharges]);

  // ── SIP & Goal Calculation ───────────────────────────────────────────────
  const sipComputed = useMemo(() => {
    const yrs = Math.max(1, Math.min(40, years || 10));
    const annualRate = Math.max(1, Math.min(35, expectedReturnPct || 12)) / 100;
    const monthlyRate = Math.pow(1 + annualRate, 1 / 12) - 1;
    const step = Math.max(0, Math.min(50, stepUpPct || 0)) / 100;

    if (sipMode === 'LUMPSUM') {
      const principal = Math.max(1000, lumpSumInr || 100000);
      const rows = [];
      for (let y = 1; y <= yrs; y++) {
        const val = Math.round(principal * Math.pow(1 + annualRate, y));
        rows.push({ year: y, invested: principal, value: val, gain: val - principal });
      }
      const finalVal = rows[rows.length - 1]?.value ?? principal;
      return {
        requiredMonthlySip: 0,
        invested: principal,
        finalValue: finalVal,
        wealthGain: finalVal - principal,
        yearlyRows: rows,
      };
    }

    // Solve required monthly SIP for GOAL mode
    let baseMonthly = Math.max(500, sipAmount || 10000);
    if (sipMode === 'GOAL') {
      const simulateFinal = (m0: number) => {
        let bal = 0;
        let m = m0;
        for (let y = 1; y <= yrs; y++) {
          for (let mo = 0; mo < 12; mo++) {
            bal = (bal + m) * (1 + monthlyRate);
          }
          m *= 1 + step;
        }
        return bal;
      };
      const unitFinal = simulateFinal(1);
      baseMonthly = unitFinal > 0 ? Math.ceil(goalTargetInr / unitFinal) : 10000;
    }

    let balance = 0;
    let totalInvested = 0;
    let curMonthly = baseMonthly;
    const yearlyRows: Array<{ year: number; invested: number; value: number; gain: number }> = [];

    for (let y = 1; y <= yrs; y++) {
      for (let mo = 0; mo < 12; mo++) {
        balance = (balance + curMonthly) * (1 + monthlyRate);
        totalInvested += curMonthly;
      }
      yearlyRows.push({
        year: y,
        invested: Math.round(totalInvested),
        value: Math.round(balance),
        gain: Math.round(balance - totalInvested),
      });
      curMonthly *= 1 + step;
    }

    const finalVal = Math.round(balance);
    const inv = Math.round(totalInvested);
    return {
      requiredMonthlySip: baseMonthly,
      invested: inv,
      finalValue: finalVal,
      wealthGain: finalVal - inv,
      yearlyRows,
    };
  }, [sipMode, sipAmount, goalTargetInr, lumpSumInr, expectedReturnPct, years, stepUpPct]);

  // ── Investment Backtest Runner ───────────────────────────────────────────
  const runInvestmentBacktest = async (symbol = btTicker, range = btHorizon, amount = btAmount) => {
    setBtLoading(true);
    setBtError(null);
    try {
      const [stockRes, niftyRes] = await Promise.all([
        fetch(`/api/market/ohlcv-history?symbol=${encodeURIComponent(symbol)}&range=${range}&interval=1wk`),
        fetch(`/api/market/ohlcv-history?symbol=NIFTY50&range=${range}&interval=1wk`),
      ]);
      const stockJson = (await stockRes.json()) as { ok?: boolean; bars?: Array<{ date: string; close: number }>; error?: string };
      const niftyJson = (await niftyRes.json()) as { ok?: boolean; bars?: Array<{ date: string; close: number }> };

      if (!stockJson.ok || !Array.isArray(stockJson.bars) || stockJson.bars.length < 4) {
        throw new Error(stockJson.error || `Insufficient historical bars for ${symbol}.`);
      }

      const sBars = stockJson.bars;
      const nMap = new Map((niftyJson.bars ?? []).map((b) => [b.date.slice(0, 7), b.close]));
      const sBase = sBars[0].close;
      const nBars = niftyJson.bars ?? [];
      const nBase = nBars[0]?.close ?? 1;
      let lastNifty = nBase;
      let peakVal = amount;
      let maxDd = 0;

      const points = sBars.map((b, idx) => {
        const stockVal = Math.round(amount * (b.close / sBase));
        const nMatch = nMap.get(b.date.slice(0, 7)) ?? nBars[Math.min(idx, nBars.length - 1)]?.close ?? lastNifty;
        if (nMatch > 0) lastNifty = nMatch;
        const niftyVal = Math.round(amount * (lastNifty / nBase));
        if (stockVal > peakVal) peakVal = stockVal;
        const dd = peakVal > 0 ? ((stockVal - peakVal) / peakVal) * 100 : 0;
        if (dd < maxDd) maxDd = dd;
        return { date: b.date, stockVal, niftyVal };
      });

      const last = points[points.length - 1];
      const yrsCount = range === '6mo' ? 0.5 : range === '1y' ? 1 : range === '3y' ? 3 : 5;
      const stockRet = round2(((last.stockVal - amount) / amount) * 100);
      const niftyRet = round2(((last.niftyVal - amount) / amount) * 100);
      const cagr = round2((Math.pow(last.stockVal / amount, 1 / yrsCount) - 1) * 100);

      setBtSeries(points);
      setBtSummary({
        stockFinal: last.stockVal,
        niftyFinal: last.niftyVal,
        stockReturnPct: stockRet,
        niftyReturnPct: niftyRet,
        stockCagrPct: cagr,
        maxDrawdownPct: round2(maxDd),
      });
    } catch (err) {
      setBtError(err instanceof Error ? err.message : 'Backtest failed.');
      setBtSeries([]);
      setBtSummary(null);
    } finally {
      setBtLoading(false);
    }
  };

  useEffect(() => {
    if (open && activeTab === 'INVEST_BACKTEST' && btSeries.length === 0 && !btLoading) {
      void runInvestmentBacktest(btTicker, btHorizon, btAmount);
    }
  }, [open, activeTab]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
      data-testid="quick-tools-modal"
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] bg-nv-surface border border-nv-border-strong rounded-xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header + Mode Switcher */}
        <div className="px-4 py-3 border-b border-nv-border bg-nv-chrome flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Investing and Risk Calculators">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'POSITION_SIZE'}
              data-testid="quick-tool-tab-position"
              onClick={() => setActiveTab('POSITION_SIZE')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                activeTab === 'POSITION_SIZE'
                  ? 'bg-nv-primary text-nv-on-primary'
                  : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface'
              }`}
            >
              <Calculator className="w-3.5 h-3.5" />
              <span>Position Size Calculator</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'SIP_PLANNER'}
              data-testid="quick-tool-tab-sip"
              onClick={() => setActiveTab('SIP_PLANNER')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                activeTab === 'SIP_PLANNER'
                  ? 'bg-nv-primary text-nv-on-primary'
                  : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface'
              }`}
            >
              <PiggyBank className="w-3.5 h-3.5" />
              <span>SIP &amp; Goal Planner</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'INVEST_BACKTEST'}
              data-testid="quick-tool-tab-invest"
              onClick={() => setActiveTab('INVEST_BACKTEST')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                activeTab === 'INVEST_BACKTEST'
                  ? 'bg-nv-primary text-nv-on-primary'
                  : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface'
              }`}
            >
              <LineChartIcon className="w-3.5 h-3.5" />
              <span>Investment Backtest vs Nifty</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close calculators"
            className="p-1.5 rounded-md text-nv-ink-muted hover:text-nv-ink hover:bg-nv-canvas cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {activeTab === 'POSITION_SIZE' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Inputs */}
              <div className="lg:col-span-6 space-y-3 bg-nv-canvas border border-nv-border rounded-lg p-3.5">
                <div className="text-xs font-semibold text-nv-ink">
                  Risk &amp; Stop-Loss Parameters
                </div>
                <p className="text-[11px] text-nv-ink-muted -mt-1.5">
                  Size every trade using fixed portfolio risk (`Shares = Risk ₹ ÷ (Entry − Stop)`) capped by max allocation.
                </p>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="block text-[11px] text-nv-ink-muted">
                    Account Capital (₹)
                    <input
                      type="number"
                      min={10000}
                      step={50000}
                      value={capitalInr}
                      onChange={(e) => setCapitalInr(Number(e.target.value))}
                      className="mt-1 w-full h-8 px-2.5 rounded bg-nv-surface border border-nv-border font-mono text-xs text-nv-ink"
                    />
                  </label>
                  <label className="block text-[11px] text-nv-ink-muted">
                    Risk per Trade (%)
                    <input
                      type="number"
                      min={0.25}
                      max={5}
                      step={0.25}
                      value={riskPct}
                      onChange={(e) => setRiskPct(Number(e.target.value))}
                      className="mt-1 w-full h-8 px-2.5 rounded bg-nv-surface border border-nv-border font-mono text-xs text-nv-ink"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="block text-[11px] text-nv-ink-muted">
                    NSE Stock
                    <select
                      value={selectedTicker}
                      onChange={(e) => handleSelectStock(e.target.value)}
                      className="mt-1 w-full h-8 px-2 rounded bg-nv-surface border border-nv-border font-mono text-xs text-nv-ink"
                    >
                      {stocks.slice(0, 300).map((s) => (
                        <option key={s.ticker} value={s.ticker}>
                          {s.ticker} (₹{s.cmp.toFixed(1)})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-[11px] text-nv-ink-muted">
                    Max Position Cap (%)
                    <input
                      type="number"
                      min={5}
                      max={100}
                      step={5}
                      value={maxPosPct}
                      onChange={(e) => setMaxPosPct(Number(e.target.value))}
                      className="mt-1 w-full h-8 px-2.5 rounded bg-nv-surface border border-nv-border font-mono text-xs text-nv-ink"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="block text-[11px] text-nv-ink-muted">
                    Entry Price (₹)
                    <input
                      type="number"
                      min={0.1}
                      step={0.5}
                      value={entryPrice}
                      onChange={(e) => setEntryPrice(Number(e.target.value))}
                      className="mt-1 w-full h-8 px-2.5 rounded bg-nv-surface border border-nv-border font-mono text-xs text-nv-ink"
                    />
                  </label>
                  <label className="block text-[11px] text-nv-ink-muted">
                    Stop Loss Price (₹)
                    <input
                      type="number"
                      min={0.1}
                      step={0.5}
                      value={stopPrice}
                      onChange={(e) => {
                        setStopPrice(Number(e.target.value));
                        setStopPreset('CUSTOM');
                      }}
                      className="mt-1 w-full h-8 px-2.5 rounded bg-nv-surface border border-nv-border font-mono text-xs text-nv-ink"
                    />
                  </label>
                </div>

                {/* Quick Structural Stop Presets (Phoenix + Indus Edge) */}
                <div className="space-y-1.5">
                  <div className="text-[11px] text-nv-ink-muted">Stop at Structural Level:</div>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { id: 'EMA20', label: `20 EMA (${formatInr(stopLevels.ema20)})` },
                        { id: 'DMA50', label: `50 DMA (${formatInr(stopLevels.dma50)})` },
                        { id: 'DMA150', label: `150 DMA (${formatInr(stopLevels.dma150)})` },
                        { id: 'DMA200', label: `200 DMA (${formatInr(stopLevels.dma200)})` },
                        { id: 'SWING_LOW', label: `Swing Low (${formatInr(stopLevels.swingLow)})` },
                      ] as Array<{ id: StopPresetId; label: string }>
                    ).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => applyStopPreset(p.id)}
                        className={`px-2 py-1 text-[10.5px] font-mono rounded border cursor-pointer ${
                          stopPreset === p.id
                            ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/45 font-semibold'
                            : 'bg-nv-surface text-nv-ink-muted border-nv-border hover:text-nv-ink'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex items-center gap-2 text-[11px] text-nv-ink-2 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeCharges}
                    onChange={(e) => setIncludeCharges(e.target.checked)}
                    className="rounded border-nv-border"
                  />
                  <span>Include ~0.14% NSE STT / brokerage / slippage buffer in risk/share</span>
                </label>
              </div>

              {/* Outputs */}
              <div className="lg:col-span-6 space-y-3 flex flex-col justify-between">
                <div className="bg-nv-canvas border border-nv-border rounded-lg p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-nv-ink">Calculated Position Plan</span>
                    <span className="font-mono text-[11px] text-nv-ink-muted">
                      Stop Distance: <strong className="text-nv-negative">{sizing.stopDistPct}%</strong>
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="bg-nv-surface border border-nv-border rounded-md p-2.5">
                      <div className="text-[10px] uppercase text-nv-ink-subtle">Recommended Shares</div>
                      <div className="font-mono text-2xl font-bold text-nv-positive mt-0.5" data-testid="position-size-qty">
                        {sizing.finalQty.toLocaleString('en-IN')}
                      </div>
                      <div className="text-[10.5px] text-nv-ink-muted">
                        {sizing.isCappedByMaxPos
                          ? `Capped at ${maxPosPct}% max alloc (risk qty: ${sizing.riskBasedQty})`
                          : `Risk/share: ₹${sizing.riskPerShare}`}
                      </div>
                    </div>

                    <div className="bg-nv-surface border border-nv-border rounded-md p-2.5">
                      <div className="text-[10px] uppercase text-nv-ink-subtle">Capital Required</div>
                      <div className="font-mono text-xl font-bold text-nv-ink mt-0.5">
                        ₹{sizing.positionValue.toLocaleString('en-IN')}
                      </div>
                      <div className="text-[10.5px] text-nv-ink-muted">
                        Portfolio Weight: <strong className="text-nv-info">{sizing.positionPct}%</strong>
                      </div>
                    </div>

                    <div className="bg-nv-surface border border-nv-border rounded-md p-2.5">
                      <div className="text-[10px] uppercase text-nv-ink-subtle">Actual Max Loss (1R)</div>
                      <div className="font-mono text-base font-bold text-nv-negative mt-0.5">
                        -₹{sizing.actualRiskInr.toLocaleString('en-IN')}
                      </div>
                      <div className="text-[10.5px] text-nv-ink-muted">
                        Portfolio Heat: {sizing.actualRiskPct}% (budget ₹{sizing.riskBudget.toLocaleString('en-IN')})
                      </div>
                    </div>

                    <div className="bg-nv-surface border border-nv-border rounded-md p-2.5">
                      <div className="text-[10px] uppercase text-nv-ink-subtle">R-Multiple Targets</div>
                      <div className="font-mono text-[11px] space-y-0.5 mt-1">
                        <div className="flex justify-between">
                          <span className="text-nv-ink-muted">1.5R</span>
                          <span className="text-nv-ink font-semibold">{formatInr(sizing.target1_5R)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-nv-ink-muted">2.0R</span>
                          <span className="text-nv-positive font-semibold">{formatInr(sizing.target2R)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-nv-ink-muted">3.0R</span>
                          <span className="text-nv-positive font-bold">{formatInr(sizing.target3R)}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {sizing.stopDistPct > 10 && (
                    <div className="flex items-center gap-2 text-[11px] text-nv-accent bg-nv-accent/10 border border-nv-accent/30 rounded px-2.5 py-1.5">
                      <ShieldAlert className="w-4 h-4 shrink-0" />
                      <span>Wide stop (&gt;10%). Consider waiting for a tighter pullback toward 20 EMA.</span>
                    </div>
                  )}
                </div>

                {onLogTradeToJournal && (
                  <div className="bg-nv-canvas border border-nv-border rounded-lg p-3 flex flex-wrap items-center justify-between gap-2">
                    <select
                      value={setupTag}
                      onChange={(e) => setSetupTag(e.target.value)}
                      className="h-8 px-2 text-xs bg-nv-surface border border-nv-border rounded text-nv-ink"
                    >
                      <option value="Stage 2 Breakout">Setup: Stage 2 Breakout</option>
                      <option value="20 EMA Pullback">Setup: 20 EMA Pullback</option>
                      <option value="55D Pivot">Setup: 55D Pivot</option>
                      <option value="Darvas Box">Setup: Darvas Box</option>
                      <option value="ORB / Intraday">Setup: ORB / Intraday</option>
                      <option value="Results Play">Setup: Results Play</option>
                    </select>
                    <button
                      type="button"
                      disabled={sizing.finalQty <= 0}
                      onClick={() => {
                        onLogTradeToJournal({
                          ticker: selectedTicker,
                          side: entryPrice >= stopPrice ? 'LONG' : 'SHORT',
                          quantity: sizing.finalQty,
                          entryPrice,
                          stopLoss: stopPrice,
                          targetPrice: sizing.target2R,
                          setup: setupTag,
                        });
                        onClose();
                      }}
                      className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-semibold bg-nv-primary text-nv-on-primary hover:bg-nv-primary-hover rounded cursor-pointer disabled:opacity-40"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>Log Trade to Journal</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'SIP_PLANNER' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-nv-ink">SIP, Step-Up &amp; Wealth Goal Planner</h3>
                  <p className="text-[11px] text-nv-ink-muted">
                    Project long-term compounding across Monthly SIP, Target Corpus Goal, or Lump Sum deployment.
                  </p>
                </div>
                <div className="inline-flex items-center gap-1 bg-nv-canvas border border-nv-border rounded p-0.5">
                  {(
                    [
                      { id: 'MONTHLY', label: 'Monthly SIP' },
                      { id: 'GOAL', label: 'Reach a Goal' },
                      { id: 'LUMPSUM', label: 'Lump Sum' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSipMode(m.id)}
                      className={`px-2.5 py-1 text-xs rounded cursor-pointer ${
                        sipMode === m.id
                          ? 'bg-nv-primary text-nv-on-primary font-semibold'
                          : 'text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-nv-canvas border border-nv-border rounded-lg p-3.5">
                {sipMode === 'MONTHLY' && (
                  <label className="text-[11px] text-nv-ink-muted">
                    Monthly SIP (₹)
                    <input
                      type="number"
                      min={500}
                      step={1000}
                      value={sipAmount}
                      onChange={(e) => setSipAmount(Number(e.target.value))}
                      className="mt-1 w-full h-8 px-2.5 rounded bg-nv-surface border border-nv-border font-mono text-xs text-nv-ink"
                    />
                  </label>
                )}
                {sipMode === 'GOAL' && (
                  <label className="text-[11px] text-nv-ink-muted">
                    Target Goal Corpus (₹)
                    <input
                      type="number"
                      min={100000}
                      step={500000}
                      value={goalTargetInr}
                      onChange={(e) => setGoalTargetInr(Number(e.target.value))}
                      className="mt-1 w-full h-8 px-2.5 rounded bg-nv-surface border border-nv-border font-mono text-xs text-nv-ink"
                    />
                  </label>
                )}
                {sipMode === 'LUMPSUM' && (
                  <label className="text-[11px] text-nv-ink-muted">
                    Lump Sum Amount (₹)
                    <input
                      type="number"
                      min={5000}
                      step={25000}
                      value={lumpSumInr}
                      onChange={(e) => setLumpSumInr(Number(e.target.value))}
                      className="mt-1 w-full h-8 px-2.5 rounded bg-nv-surface border border-nv-border font-mono text-xs text-nv-ink"
                    />
                  </label>
                )}
                <label className="text-[11px] text-nv-ink-muted">
                  Expected CAGR (%)
                  <input
                    type="number"
                    min={4}
                    max={30}
                    step={0.5}
                    value={expectedReturnPct}
                    onChange={(e) => setExpectedReturnPct(Number(e.target.value))}
                    className="mt-1 w-full h-8 px-2.5 rounded bg-nv-surface border border-nv-border font-mono text-xs text-nv-ink"
                  />
                </label>
                <label className="text-[11px] text-nv-ink-muted">
                  Horizon (Years)
                  <input
                    type="number"
                    min={1}
                    max={35}
                    value={years}
                    onChange={(e) => setYears(Number(e.target.value))}
                    className="mt-1 w-full h-8 px-2.5 rounded bg-nv-surface border border-nv-border font-mono text-xs text-nv-ink"
                  />
                </label>
                {sipMode !== 'LUMPSUM' && (
                  <label className="text-[11px] text-nv-ink-muted">
                    Annual Step-Up (%)
                    <input
                      type="number"
                      min={0}
                      max={30}
                      step={2}
                      value={stepUpPct}
                      onChange={(e) => setStepUpPct(Number(e.target.value))}
                      className="mt-1 w-full h-8 px-2.5 rounded bg-nv-surface border border-nv-border font-mono text-xs text-nv-ink"
                    />
                  </label>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {sipMode === 'GOAL' ? (
                  <div className="bg-nv-canvas border border-nv-border rounded-lg p-3">
                    <div className="text-[10.5px] uppercase text-nv-ink-subtle">Required Starting SIP / Mo</div>
                    <div className="font-mono text-xl font-bold text-nv-accent mt-0.5">
                      ₹{sipComputed.requiredMonthlySip.toLocaleString('en-IN')}
                    </div>
                  </div>
                ) : (
                  <div className="bg-nv-canvas border border-nv-border rounded-lg p-3">
                    <div className="text-[10.5px] uppercase text-nv-ink-subtle">Total Invested</div>
                    <div className="font-mono text-xl font-bold text-nv-ink mt-0.5">
                      ₹{sipComputed.invested.toLocaleString('en-IN')}
                    </div>
                  </div>
                )}
                <div className="bg-nv-canvas border border-nv-border rounded-lg p-3">
                  <div className="text-[10.5px] uppercase text-nv-ink-subtle">Estimated Wealth Gain</div>
                  <div className="font-mono text-xl font-bold text-nv-positive mt-0.5">
                    +₹{sipComputed.wealthGain.toLocaleString('en-IN')}
                  </div>
                </div>
                <div className="bg-nv-canvas border border-nv-border rounded-lg p-3">
                  <div className="text-[10.5px] uppercase text-nv-ink-subtle">Projected Maturity Value</div>
                  <div className="font-mono text-xl font-bold text-nv-info mt-0.5">
                    ₹{sipComputed.finalValue.toLocaleString('en-IN')}
                  </div>
                </div>
              </div>

              <div className="h-[200px] bg-nv-canvas border border-nv-border rounded-lg p-2.5">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={sipComputed.yearlyRows}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                    <XAxis dataKey="year" tick={{ fontSize: 10, fill: '#94a3b8' }} tickFormatter={(y) => `Yr ${y}`} />
                    <YAxis
                      tick={{ fontSize: 10, fill: '#94a3b8' }}
                      width={64}
                      tickFormatter={(v) => `₹${(Number(v) / 100000).toFixed(0)}L`}
                    />
                    <Tooltip formatter={(val) => `₹${Number(val ?? 0).toLocaleString('en-IN')}`} />
                    <Area type="monotone" dataKey="value" stroke="#10b981" fill="#10b981" fillOpacity={0.2} name="Corpus Value" />
                    <Area type="monotone" dataKey="invested" stroke="#64748b" fill="#64748b" fillOpacity={0.15} name="Total Invested" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {activeTab === 'INVEST_BACKTEST' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3 bg-nv-canvas border border-nv-border rounded-lg p-3.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <label className="text-[11px] text-nv-ink-muted">
                    Stock
                    <select
                      value={btTicker}
                      onChange={(e) => setBtTicker(e.target.value)}
                      className="mt-1 block h-8 px-2 rounded bg-nv-surface border border-nv-border font-mono text-xs text-nv-ink"
                    >
                      {stocks.slice(0, 300).map((s) => (
                        <option key={s.ticker} value={s.ticker}>
                          {s.ticker}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-[11px] text-nv-ink-muted">
                    Amount (₹)
                    <input
                      type="number"
                      min={10000}
                      step={25000}
                      value={btAmount}
                      onChange={(e) => setBtAmount(Number(e.target.value))}
                      className="mt-1 block w-32 h-8 px-2.5 rounded bg-nv-surface border border-nv-border font-mono text-xs text-nv-ink"
                    />
                  </label>
                  <div className="text-[11px] text-nv-ink-muted">
                    Lookback
                    <div className="mt-1 flex items-center gap-1 bg-nv-surface border border-nv-border rounded p-0.5">
                      {(['6mo', '1y', '3y', '5y'] as const).map((h) => (
                        <button
                          key={h}
                          type="button"
                          onClick={() => setBtHorizon(h)}
                          className={`px-2 py-1 text-[11px] font-mono rounded cursor-pointer ${
                            btHorizon === h ? 'bg-nv-primary text-nv-on-primary font-semibold' : 'text-nv-ink-muted'
                          }`}
                        >
                          {h.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void runInvestmentBacktest(btTicker, btHorizon, btAmount)}
                  disabled={btLoading}
                  className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-semibold bg-nv-primary text-nv-on-primary hover:bg-nv-primary-hover rounded cursor-pointer disabled:opacity-50"
                >
                  {btLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <TrendingUp className="w-3.5 h-3.5" />}
                  <span>Simulate vs Nifty 50</span>
                </button>
              </div>

              {btError && (
                <div className="text-xs text-nv-negative bg-nv-negative/10 border border-nv-negative/30 rounded p-3">
                  {btError}
                </div>
              )}

              {btSummary && (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className="bg-nv-canvas border border-nv-border rounded-lg p-2.5">
                      <div className="text-[10px] uppercase text-nv-ink-subtle">{btTicker} Final Value</div>
                      <div className="font-mono text-base font-bold text-nv-ink mt-0.5">
                        ₹{btSummary.stockFinal.toLocaleString('en-IN')}
                      </div>
                      <div className={`text-[10.5px] font-mono ${btSummary.stockReturnPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                        {formatSignedPct(btSummary.stockReturnPct)}
                      </div>
                    </div>
                    <div className="bg-nv-canvas border border-nv-border rounded-lg p-2.5">
                      <div className="text-[10px] uppercase text-nv-ink-subtle">Nifty 50 Benchmark</div>
                      <div className="font-mono text-base font-bold text-nv-info mt-0.5">
                        ₹{btSummary.niftyFinal.toLocaleString('en-IN')}
                      </div>
                      <div className="text-[10.5px] font-mono text-nv-ink-muted">
                        {formatSignedPct(btSummary.niftyReturnPct)}
                      </div>
                    </div>
                    <div className="bg-nv-canvas border border-nv-border rounded-lg p-2.5">
                      <div className="text-[10px] uppercase text-nv-ink-subtle">Stock CAGR</div>
                      <div className={`font-mono text-base font-bold mt-0.5 ${btSummary.stockCagrPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                        {formatSignedPct(btSummary.stockCagrPct)}
                      </div>
                    </div>
                    <div className="bg-nv-canvas border border-nv-border rounded-lg p-2.5">
                      <div className="text-[10px] uppercase text-nv-ink-subtle">Max Drawdown</div>
                      <div className="font-mono text-base font-bold text-nv-negative mt-0.5">
                        {btSummary.maxDrawdownPct.toFixed(1)}%
                      </div>
                    </div>
                  </div>

                  <div className="h-[220px] bg-nv-canvas border border-nv-border rounded-lg p-2.5">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={btSeries}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                        <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#94a3b8' }} minTickGap={30} />
                        <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} width={64} tickFormatter={(v) => `₹${Math.round(Number(v) / 1000)}k`} />
                        <Tooltip formatter={(val) => `₹${Number(val ?? 0).toLocaleString('en-IN')}`} />
                        <Line type="monotone" dataKey="stockVal" stroke="#10b981" strokeWidth={2} dot={false} name={btTicker} />
                        <Line type="monotone" dataKey="niftyVal" stroke="#38bdf8" strokeWidth={1.6} dot={false} name="Nifty 50" />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
