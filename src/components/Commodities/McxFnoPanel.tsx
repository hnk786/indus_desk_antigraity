import React, { useEffect, useState } from 'react';
import { Calculator, Calendar, Flame } from 'lucide-react';
import { TONE_CLASSES } from '../../utils/setupDisplayLabels';

interface McxContractRow {
  symbol: string;
  name: string;
  category: 'BULLION' | 'ENERGY' | 'BASE_METALS';
  lotSize: number;
  unitLabel: string;
  quoteUnit: string;
  tickSize: number;
  tickValueInr: number;
  rupeePerUnitMove: number;
  estMarginPct: number;
  hasOptions: boolean;
  expiryPattern: string;
  sessionIst: string;
  globalRefPx: number | null;
  globalChg1dPct: number | null;
  estMcxParityPx: number | null;
  estNotionalInr: number | null;
  estMarginInr: number | null;
  priceSource: 'GLOBAL_PARITY_EST' | 'SPEC_ONLY';
}

interface McxDeskPayload {
  ok: true;
  usdInrAssumption: number;
  feedStatus: string;
  note: string;
  contracts: McxContractRow[];
  weeklyCalendarIst: Array<{ event: string; day: string; timeIst: string; impacts: string }>;
}

export const McxFnoPanel: React.FC = () => {
  const [data, setData] = useState<McxDeskPayload | null>(null);
  const [usdInr, setUsdInr] = useState<string>('84.5');
  const [calcSym, setCalcSym] = useState('GOLDM');
  const [calcSide, setCalcSide] = useState<'LONG' | 'SHORT'>('LONG');
  const [entryPx, setEntryPx] = useState('75000');
  const [exitPx, setExitPx] = useState('75800');
  const [lots, setLots] = useState('1');
  const [calcRes, setCalcRes] = useState<{ grossPnlInr: number; totalChargesInr: number; netPnlInr: number; estMarginInr: number; marginRetPct: number } | null>(null);

  const [strSym, setStrSym] = useState('CRUDEOIL');
  const [futPx, setFutPx] = useState('6000');
  const [ivPct, setIvPct] = useState('34');
  const [dte, setDte] = useState('14');
  const [strRes, setStrRes] = useState<{ callPx: number; putPx: number; straddlePts: number; straddleCostInr: number; lowerBe: number; upperBe: number; impliedMovePct: number } | null>(null);

  useEffect(() => {
    void fetch(`/api/commodities/mcx-fno?usdInr=${encodeURIComponent(usdInr)}`)
      .then((r) => r.json())
      .then((j) => { if (j.ok) setData(j); })
      .catch(() => undefined);
  }, [usdInr]);

  const runPnlCalc = async () => {
    const r = await fetch('/api/commodities/mcx-fno/calc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol: calcSym, side: calcSide, entryPrice: Number(entryPx), exitPrice: Number(exitPx), lots: Number(lots) }),
    });
    setCalcRes(await r.json());
  };

  const runStraddle = async () => {
    const r = await fetch('/api/commodities/mcx-fno/straddle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol: strSym, futuresPrice: Number(futPx), ivPct: Number(ivPct), dteDays: Number(dte) }),
    });
    setStrRes(await r.json());
  };

  return (
    <div className="space-y-3 text-xs">
      <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
            <Flame className="w-4 h-4" /> MCX Commodity F&amp;O Desk (12 Core Contracts)
          </div>
          <p className="text-[11px] text-amber-800 dark:text-amber-300 mt-0.5">{data?.note ?? 'Loading MCX parity desk...'}</p>
        </div>
        <label className="flex items-center gap-1.5 font-mono text-[11px] text-nv-ink">
          USD/INR:
          <input value={usdInr} onChange={(e) => setUsdInr(e.target.value)} className="w-16 px-1.5 py-0.5 rounded border border-nv-border bg-nv-canvas text-right" />
        </label>
      </div>

      {/* 12-Contract Matrix */}
      <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
        <table className="w-full text-left border-collapse font-mono text-[11px]">
          <thead>
            <tr className="border-b border-nv-border bg-nv-canvas text-[10px] uppercase text-nv-ink-muted">
              <th className="px-2 py-2">Contract</th>
              <th className="px-2 py-2">Cat</th>
              <th className="px-2 py-2 text-right">Lot / Unit</th>
              <th className="px-2 py-2 text-right">Tick ₹</th>
              <th className="px-2 py-2 text-right">₹ / 1.0 pt</th>
              <th className="px-2 py-2 text-right">NRML %</th>
              <th className="px-2 py-2 text-right">Est Parity ₹</th>
              <th className="px-2 py-2 text-right">Est Margin ₹</th>
              <th className="px-2 py-2 text-center">Opts</th>
              <th className="px-2 py-2">Expiry / Session</th>
            </tr>
          </thead>
          <tbody>
            {(data?.contracts ?? []).map((c) => (
              <tr key={c.symbol} className="border-b border-nv-border/50 hover:bg-nv-canvas/50">
                <td className="px-2 py-1.5">
                  <div className="font-bold text-nv-ink">{c.symbol}</div>
                  <div className="text-[9.5px] font-sans text-nv-ink-muted">{c.name}</div>
                </td>
                <td className="px-2 py-1.5 text-[10px] text-nv-ink-muted">{c.category}</td>
                <td className="px-2 py-1.5 text-right">{c.unitLabel}</td>
                <td className="px-2 py-1.5 text-right">₹{c.tickValueInr}</td>
                <td className="px-2 py-1.5 text-right font-bold">₹{c.rupeePerUnitMove}</td>
                <td className="px-2 py-1.5 text-right">{c.estMarginPct}%</td>
                <td className="px-2 py-1.5 text-right">
                  {c.estMcxParityPx != null ? (
                    <span title={`GLOBAL_PARITY_EST from $${c.globalRefPx}`}>{c.estMcxParityPx.toLocaleString('en-IN')}</span>
                  ) : '—'}
                </td>
                <td className="px-2 py-1.5 text-right text-amber-700 dark:text-amber-300">
                  {c.estMarginInr != null ? `₹${c.estMarginInr.toLocaleString('en-IN')}` : '—'}
                </td>
                <td className="px-2 py-1.5 text-center">
                  <span className={`px-1.5 py-0.5 rounded border text-[9px] font-bold ${c.hasOptions ? TONE_CLASSES.bull : TONE_CLASSES.neutral}`}>
                    {c.hasOptions ? 'YES' : 'FUT'}
                  </span>
                </td>
                <td className="px-2 py-1.5 text-[10px] text-nv-ink-muted">{c.expiryPattern} · {c.sessionIst}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Calculators + Weekly Calendar */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-2">
          <div className="font-bold text-nv-ink flex items-center gap-1.5"><Calculator className="w-3.5 h-3.5" /> MCX Futures P&amp;L &amp; CTT Calculator</div>
          <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px]">
            <select value={calcSym} onChange={(e) => setCalcSym(e.target.value)} className="px-1.5 py-1 rounded border border-nv-border bg-nv-canvas">
              {(data?.contracts ?? []).map((c) => <option key={c.symbol} value={c.symbol}>{c.symbol}</option>)}
            </select>
            <select value={calcSide} onChange={(e) => setCalcSide(e.target.value as 'LONG' | 'SHORT')} className="px-1.5 py-1 rounded border border-nv-border bg-nv-canvas">
              <option value="LONG">LONG</option>
              <option value="SHORT">SHORT</option>
            </select>
            <input value={entryPx} onChange={(e) => setEntryPx(e.target.value)} placeholder="Entry" className="px-1.5 py-1 rounded border border-nv-border bg-nv-canvas" />
            <input value={exitPx} onChange={(e) => setExitPx(e.target.value)} placeholder="Exit" className="px-1.5 py-1 rounded border border-nv-border bg-nv-canvas" />
            <input value={lots} onChange={(e) => setLots(e.target.value)} placeholder="Lots" className="px-1.5 py-1 rounded border border-nv-border bg-nv-canvas" />
            <button type="button" onClick={() => void runPnlCalc()} className="px-2 py-1 rounded bg-indigo-600 text-white font-bold cursor-pointer">Calculate</button>
          </div>
          {calcRes && (
            <div className="rounded-lg border border-nv-border bg-nv-canvas p-2 font-mono text-[11px] space-y-0.5">
              <div>Gross: <strong>₹{calcRes.grossPnlInr.toLocaleString('en-IN')}</strong> · CTT+Fees: ₹{calcRes.totalChargesInr}</div>
              <div className={calcRes.netPnlInr >= 0 ? 'text-emerald-700 dark:text-emerald-300 font-bold' : 'text-rose-700 dark:text-rose-300 font-bold'}>
                Net: ₹{calcRes.netPnlInr.toLocaleString('en-IN')} ({calcRes.marginRetPct}% on ₹{calcRes.estMarginInr.toLocaleString('en-IN')})
              </div>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-2">
          <div className="font-bold text-nv-ink">Black-76 MCX Option Straddle Pricer</div>
          <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px]">
            <select value={strSym} onChange={(e) => setStrSym(e.target.value)} className="px-1.5 py-1 rounded border border-nv-border bg-nv-canvas">
              {(data?.contracts ?? []).filter((c) => c.hasOptions).map((c) => <option key={c.symbol} value={c.symbol}>{c.symbol}</option>)}
            </select>
            <input value={futPx} onChange={(e) => setFutPx(e.target.value)} placeholder="Fut Px" className="px-1.5 py-1 rounded border border-nv-border bg-nv-canvas" />
            <input value={ivPct} onChange={(e) => setIvPct(e.target.value)} placeholder="IV %" className="px-1.5 py-1 rounded border border-nv-border bg-nv-canvas" />
            <input value={dte} onChange={(e) => setDte(e.target.value)} placeholder="DTE" className="px-1.5 py-1 rounded border border-nv-border bg-nv-canvas" />
          </div>
          <button type="button" onClick={() => void runStraddle()} className="w-full px-2 py-1 rounded bg-emerald-600 text-white font-bold cursor-pointer">Price ATM Straddle</button>
          {strRes && (
            <div className="rounded-lg border border-nv-border bg-nv-canvas p-2 font-mono text-[11px] space-y-0.5">
              <div>CE ₹{strRes.callPx} + PE ₹{strRes.putPx} = <strong>{strRes.straddlePts} pts</strong> (₹{strRes.straddleCostInr.toLocaleString('en-IN')}/lot)</div>
              <div>BE: {strRes.lowerBe} – {strRes.upperBe} (±{strRes.impliedMovePct}%)</div>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-1.5">
          <div className="font-bold text-nv-ink flex items-center gap-1.5"><Calendar className="w-3.5 h-3.5" /> Weekly Global Macro Events (IST)</div>
          {(data?.weeklyCalendarIst ?? []).map((ev) => (
            <div key={ev.event} className="rounded-lg border border-nv-border/60 bg-nv-canvas px-2 py-1.5 text-[10.5px]">
              <div className="font-bold text-nv-ink">{ev.event}</div>
              <div className="font-mono text-nv-ink-muted">{ev.day} · {ev.timeIst} · {ev.impacts}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
