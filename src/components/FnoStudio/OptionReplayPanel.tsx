import React, { useEffect, useState } from 'react';
import { Pause, Play, RotateCcw, StepForward } from 'lucide-react';
import { TONE_CLASSES } from '../../utils/setupDisplayLabels';

interface ReplayContract {
  contractKey: string;
  label: string;
  instrumentType: 'OPTION' | 'FUTURES';
  dates: string[];
}

interface ReplayBar {
  tsMs: number;
  dateIst: string;
  timeIst: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface SimTrade {
  side: 'LONG' | 'SHORT';
  entryPx: number;
  entryTime: string;
  exitPx?: number;
  exitTime?: string;
  netPct?: number;
}

export const OptionReplayPanel: React.FC = () => {
  const [contracts, setContracts] = useState<ReplayContract[]>([]);
  const [selectedKey, setSelectedKey] = useState('');
  const [bars, setBars] = useState<ReplayBar[]>([]);
  const [cursor, setCursor] = useState(5);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [slPct, setSlPct] = useState(18);
  const [t1Pct, setT1Pct] = useState(20);
  const [openPos, setOpenPos] = useState<SimTrade | null>(null);
  const [closedTrades, setClosedTrades] = useState<SimTrade[]>([]);

  useEffect(() => {
    void fetch('/api/apex/option-replay/contracts?limit=60')
      .then((r) => r.json())
      .then((j) => {
        if (j.ok && Array.isArray(j.contracts) && j.contracts.length > 0) {
          setContracts(j.contracts);
          setSelectedKey(j.contracts[0].contractKey);
        }
      });
  }, []);

  useEffect(() => {
    if (!selectedKey) return;
    setPlaying(false);
    setOpenPos(null);
    setClosedTrades([]);
    void fetch(`/api/apex/option-replay/bars?contractKey=${encodeURIComponent(selectedKey)}`)
      .then((r) => r.json())
      .then((j) => {
        if (j.ok && Array.isArray(j.bars)) {
          setBars(j.bars);
          setCursor(Math.min(5, Math.max(0, j.bars.length - 1)));
        }
      });
  }, [selectedKey]);

  useEffect(() => {
    if (!playing || cursor >= bars.length - 1) {
      if (cursor >= bars.length - 1) setPlaying(false);
      return;
    }
    const id = setTimeout(() => setCursor((c) => Math.min(bars.length - 1, c + 1)), Math.max(120, Math.round(700 / speed)));
    return () => clearTimeout(id);
  }, [playing, cursor, bars.length, speed]);

  const visible = bars.slice(0, cursor + 1);
  const curBar = visible[visible.length - 1];
  const hi = visible.length ? Math.max(...visible.map((b) => b.high)) : 1;
  const lo = visible.length ? Math.min(...visible.map((b) => b.low)) : 0;
  const span = Math.max(0.01, hi - lo);
  const toY = (px: number) => 160 - ((px - lo) / span) * 140;

  const enterTrade = (side: 'LONG' | 'SHORT') => {
    if (!curBar || openPos) return;
    setOpenPos({ side, entryPx: curBar.close, entryTime: `${curBar.dateIst} ${curBar.timeIst}` });
  };

  const exitTrade = () => {
    if (!curBar || !openPos) return;
    const dir = openPos.side === 'SHORT' ? -1 : 1;
    const gross = ((curBar.close - openPos.entryPx) / openPos.entryPx) * 100 * dir;
    const netPct = Number((gross - 1.2).toFixed(2));
    setClosedTrades((prev) => [{ ...openPos, exitPx: curBar.close, exitTime: `${curBar.dateIst} ${curBar.timeIst}`, netPct }, ...prev]);
    setOpenPos(null);
  };

  const livePnl =
    curBar && openPos
      ? Number((((curBar.close - openPos.entryPx) / openPos.entryPx) * 100 * (openPos.side === 'SHORT' ? -1 : 1) - 1.2).toFixed(2))
      : null;

  return (
    <div className="space-y-3 text-xs">
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <select value={selectedKey} onChange={(e) => setSelectedKey(e.target.value)} className="px-2 py-1 rounded border border-nv-border bg-nv-canvas font-mono text-[11px] max-w-xs">
            {contracts.map((c) => <option key={c.contractKey} value={c.contractKey}>{c.label}</option>)}
          </select>
          <button type="button" onClick={() => setPlaying((p) => !p)} className="px-2.5 py-1 rounded bg-indigo-600 text-white font-bold inline-flex items-center gap-1 cursor-pointer">
            {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />} {playing ? 'Pause' : 'Play'}
          </button>
          <button type="button" onClick={() => setCursor((c) => Math.min(bars.length - 1, c + 1))} className="px-2 py-1 rounded border border-nv-border bg-nv-canvas font-mono cursor-pointer inline-flex items-center gap-1">
            <StepForward className="w-3.5 h-3.5" /> +1
          </button>
          <button type="button" onClick={() => setCursor((c) => Math.min(bars.length - 1, c + 5))} className="px-2 py-1 rounded border border-nv-border bg-nv-canvas font-mono cursor-pointer">+5</button>
          <button type="button" onClick={() => { setPlaying(false); setCursor(Math.min(5, bars.length - 1)); setOpenPos(null); }} className="p-1 rounded border border-nv-border bg-nv-canvas cursor-pointer" title="Reset"><RotateCcw className="w-3.5 h-3.5" /></button>
          <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="px-1.5 py-1 rounded border border-nv-border bg-nv-canvas font-mono text-[10.5px]">
            <option value={1}>1×</option><option value={3}>3×</option><option value={8}>8×</option>
          </select>
        </div>
        <div className="font-mono text-[11px] text-nv-ink-muted">
          Bar {cursor + 1}/{bars.length} {curBar ? `· ${curBar.dateIst} ${curBar.timeIst} IST · ₹${curBar.close}` : ''}
        </div>
      </div>

      {/* Hidden-Future Candle Replay Chart */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3">
        <svg viewBox="0 0 640 180" className="w-full h-56 bg-nv-canvas rounded-lg border border-nv-border/50">
          {openPos && (
            <>
              <line x1="10" x2="630" y1={toY(openPos.entryPx)} y2={toY(openPos.entryPx)} stroke="#6366f1" strokeDasharray="4 2" />
              <line x1="10" x2="630" y1={toY(openPos.entryPx * (1 + (openPos.side === 'LONG' ? -slPct : slPct) / 100))} y2={toY(openPos.entryPx * (1 + (openPos.side === 'LONG' ? -slPct : slPct) / 100))} stroke="#ef4444" strokeDasharray="3 3" />
              <line x1="10" x2="630" y1={toY(openPos.entryPx * (1 + (openPos.side === 'LONG' ? t1Pct : -t1Pct) / 100))} y2={toY(openPos.entryPx * (1 + (openPos.side === 'LONG' ? t1Pct : -t1Pct) / 100))} stroke="#10b981" strokeDasharray="3 3" />
            </>
          )}
          {visible.slice(-80).map((b, idx, arr) => {
            const x = 16 + (idx / Math.max(1, arr.length)) * 608;
            const w = Math.max(3, Math.min(8, 520 / Math.max(1, arr.length)));
            const up = b.close >= b.open;
            const col = up ? '#10b981' : '#ef4444';
            return (
              <g key={b.tsMs}>
                <line x1={x} x2={x} y1={toY(b.high)} y2={toY(b.low)} stroke={col} strokeWidth="1" />
                <rect x={x - w / 2} y={Math.min(toY(b.open), toY(b.close))} width={w} height={Math.max(1.5, Math.abs(toY(b.open) - toY(b.close)))} fill={col} />
              </g>
            );
          })}
        </svg>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={Boolean(openPos)} onClick={() => enterTrade('LONG')} className={`px-3 py-1 rounded font-bold cursor-pointer disabled:opacity-40 ${TONE_CLASSES.bull}`}>BUY 1L</button>
            <button type="button" disabled={Boolean(openPos)} onClick={() => enterTrade('SHORT')} className={`px-3 py-1 rounded font-bold cursor-pointer disabled:opacity-40 ${TONE_CLASSES.bear}`}>SELL 1L</button>
            <button type="button" disabled={!openPos} onClick={exitTrade} className="px-3 py-1 rounded border border-nv-border bg-nv-canvas font-bold cursor-pointer disabled:opacity-40">EXIT</button>
            <label className="text-[10.5px] text-nv-ink-muted">SL% <input type="number" value={slPct} onChange={(e) => setSlPct(Number(e.target.value) || 18)} className="w-12 px-1 py-0.5 rounded border border-nv-border bg-nv-canvas" /></label>
            <label className="text-[10.5px] text-nv-ink-muted">T1% <input type="number" value={t1Pct} onChange={(e) => setT1Pct(Number(e.target.value) || 20)} className="w-12 px-1 py-0.5 rounded border border-nv-border bg-nv-canvas" /></label>
          </div>
          {livePnl != null && (
            <span className={`font-bold ${livePnl >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
              Open {openPos?.side} @ ₹{openPos?.entryPx} · Net {livePnl >= 0 ? '+' : ''}{livePnl}% (after 1.2% cost)
            </span>
          )}
        </div>
      </div>

      {closedTrades.length > 0 && (
        <div className="rounded-xl border border-nv-border bg-nv-surface p-3">
          <div className="font-bold text-nv-ink mb-1">Replay Trade Log ({closedTrades.length})</div>
          <div className="space-y-1 font-mono text-[10.5px]">
            {closedTrades.map((t, i) => (
              <div key={i} className="flex items-center justify-between border-b border-nv-border/40 pb-0.5">
                <span>{t.side} · {t.entryTime} → {t.exitTime} · ₹{t.entryPx} → ₹{t.exitPx}</span>
                <span className={t.netPct! >= 0 ? 'text-emerald-700 dark:text-emerald-300 font-bold' : 'text-rose-700 dark:text-rose-300 font-bold'}>
                  {t.netPct! >= 0 ? '+' : ''}{t.netPct}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
