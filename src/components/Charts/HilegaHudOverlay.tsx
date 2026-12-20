import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Activity } from 'lucide-react';
import type { HilegaMilegaSnapshot } from '../../../server/engines/hilegaMilegaEngine';
import type { Hm7StarResult } from '../../../server/engines/hilegaStarEngine';
import type { ChartInterval } from '../../types/market';

interface HilegaHudOverlayProps {
  symbol: string;
  interval: ChartInterval;
  snapshot: HilegaMilegaSnapshot | null;
  sevenStar: Hm7StarResult | null;
  isMultichart?: boolean;
}

export const HilegaHudOverlay: React.FC<HilegaHudOverlayProps> = ({
  symbol,
  interval,
  snapshot,
  sevenStar,
  isMultichart = false,
}) => {
  const [collapsed, setCollapsed] = useState(false);

  if (!snapshot) return null;

  const isLong = snapshot.side === 'LONG';
  const isShort = snapshot.side === 'SHORT';

  return (
    <div
      className={`pointer-events-auto absolute z-20 rounded-xl border border-nv-border bg-nv-surface/92 backdrop-blur-md shadow-xl text-nv-ink ${
        isMultichart ? 'bottom-2 left-2 w-[230px]' : 'bottom-3 left-3 w-[270px]'
      }`}
    >
      <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-nv-border/80">
        <div className="flex items-center gap-1.5 text-[11px] font-bold">
          <Activity className="w-3.5 h-3.5 text-emerald-400" />
          <span>Hilega-Milega</span>
          <span className="text-[10px] font-mono text-nv-ink-muted">
            {symbol} · {interval}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="p-0.5 rounded hover:bg-nv-canvas text-nv-ink-muted cursor-pointer"
          aria-label="Toggle Hilega-Milega HUD"
        >
          {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      {!collapsed && (
        <div className="p-2.5 space-y-2 text-[10px] tabular-nums">
          <div className="flex items-center justify-between">
            <span
              className={`px-1.5 py-0.5 rounded border font-bold ${
                isLong
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : isShort
                    ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                    : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
              }`}
            >
              {snapshot.signal}
            </span>
            {sevenStar && (
              <span className="font-bold text-amber-300">
                {sevenStar.finalStars}★ / {sevenStar.activeStarsDenominator || 7} ({sevenStar.style})
              </span>
            )}
          </div>

          <div className="grid grid-cols-3 gap-1.5 bg-nv-canvas/70 rounded-lg p-1.5 border border-nv-border/60">
            <div>
              <div className="text-[9px] text-nv-ink-muted">RSI(9)</div>
              <div className="font-bold text-nv-ink">{snapshot.rsi9.toFixed(1)}</div>
            </div>
            <div>
              <div className="text-[9px] text-nv-ink-muted">EMA(3)</div>
              <div className="font-bold text-emerald-300">{snapshot.ema3.toFixed(1)}</div>
            </div>
            <div>
              <div className="text-[9px] text-nv-ink-muted">WMA(21)</div>
              <div className="font-bold text-amber-300">{snapshot.wma21.toFixed(1)}</div>
            </div>
          </div>

          <div className="flex items-center justify-between text-[10px]">
            <span className="text-nv-ink-muted">
              Entry <strong className="text-nv-ink">₹{snapshot.entryPrice.toFixed(1)}</strong>
            </span>
            <span className="text-nv-ink-muted">
              SL <strong className="text-rose-300">₹{snapshot.stopLoss.toFixed(1)}</strong>
            </span>
            <span className="text-nv-ink-muted">
              Score <strong className="text-sky-300">{snapshot.score}</strong>
            </span>
          </div>

          {sevenStar && sevenStar.stars.length > 0 && (
            <div className="grid grid-cols-7 gap-0.5 pt-0.5">
              {sevenStar.stars.map((s) => (
                <div
                  key={s.star}
                  title={`S${s.star}: ${s.label} — ${s.detail}`}
                  className={`text-center py-0.5 rounded text-[9px] font-bold border ${
                    s.na
                      ? 'bg-nv-canvas text-nv-ink-muted border-nv-border'
                      : s.passed
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                        : 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                  }`}
                >
                  S{s.star}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
