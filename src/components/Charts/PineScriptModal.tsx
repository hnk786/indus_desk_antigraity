import React, { useState } from 'react';
import { Code2, Loader2, Play, Plus, Trash2, X } from 'lucide-react';
import type { SavedPineScript } from '../../types/market';

interface PineScriptModalProps {
  open: boolean;
  savedScripts: SavedPineScript[];
  onClose: () => void;
  onRunAndAdd: (source: string) => Promise<{ ok: boolean; error?: string; title?: string }>;
  onDeleteSavedScript: (id: string) => void;
}

const STARTER_SCRIPTS: Array<{ id: string; title: string; source: string }> = [
  {
    id: 'ema-cross',
    title: 'EMA 9/21 Cross (Overlay)',
    source: `//@version=6
indicator("EMA 9/21 Cross", overlay=true)
fastLen = input.int(9, "Fast EMA", minval=2)
slowLen = input.int(21, "Slow EMA", minval=5)
fastEma = ta.ema(close, fastLen)
slowEma = ta.ema(close, slowLen)
plot(fastEma, "Fast EMA", color=color.new(#38BDF8, 0), linewidth=2)
plot(slowEma, "Slow EMA", color=color.new(#F59E0B, 0), linewidth=2)
plotshape(ta.crossover(fastEma, slowEma), title="Bull Cross", style=shape.triangleup, location=location.belowbar, color=#10B981, size=size.small)
plotshape(ta.crossunder(fastEma, slowEma), title="Bear Cross", style=shape.triangledown, location=location.abovebar, color=#EF4444, size=size.small)`,
  },
  {
    id: 'rsi-bands',
    title: 'RSI Momentum (Sub-Pane)',
    source: `//@version=6
indicator("Pine RSI (14)", overlay=false)
len = input.int(14, "RSI Length", minval=2)
r = ta.rsi(close, len)
plot(r, "RSI", color=#A78BFA, linewidth=2)
hline(70, "Overbought", color=#EF4444, linestyle=hline.style_dashed)
hline(50, "Midline", color=#94A3B8, linestyle=hline.style_dotted)
hline(30, "Oversold", color=#10B981, linestyle=hline.style_dashed)`,
  },
  {
    id: 'bb-squeeze',
    title: 'Bollinger Mean-Reversion',
    source: `//@version=6
indicator("Pine Bollinger", overlay=true)
len = input.int(20, "Length", minval=5)
mult = input.float(2.0, "StdDev", minval=0.5, step=0.1)
[basis, upper, lower] = ta.bb(close, len, mult)
p1 = plot(upper, "Upper", color=#38BDF8)
plot(basis, "Basis", color=#F59E0B)
p2 = plot(lower, "Lower", color=#38BDF8)
fill(p1, p2, color=color.new(#38BDF8, 90))`,
  },
  {
    id: 'supertrend-strategy',
    title: 'SuperTrend Strategy',
    source: `//@version=6
strategy("Pine SuperTrend Strategy", overlay=true)
factor = input.float(3.0, "Factor", step=0.1)
atrLen = input.int(10, "ATR Length", minval=2)
[st, dir] = ta.supertrend(factor, atrLen)
plot(st, "SuperTrend", color=dir < 0 ? #10B981 : #EF4444, linewidth=2)
if ta.change(dir) < 0
    strategy.entry("Long", strategy.long)
if ta.change(dir) > 0
    strategy.close("Long")`,
  },
];

export const PineScriptModal: React.FC<PineScriptModalProps> = ({
  open,
  savedScripts,
  onClose,
  onRunAndAdd,
  onDeleteSavedScript,
}) => {
  const [source, setSource] = useState<string>(STARTER_SCRIPTS[0].source);
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  if (!open) return null;

  const handleCompileAndAdd = async () => {
    const trimmed = source.trim();
    if (!trimmed) {
      setErrorMsg('Enter Pine Script v5/v6 code before running.');
      return;
    }
    setRunning(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await onRunAndAdd(trimmed);
      if (!res.ok) {
        setErrorMsg(res.error || 'Pine Script execution failed.');
      } else {
        setStatusMsg(`Added "${res.title || 'Pine Script'}" to active chart.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Pine Script execution failed.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[130] bg-black/65 flex items-start justify-center pt-10 px-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Pine Script Studio"
    >
      <div
        className="w-full max-w-4xl bg-nv-surface border border-nv-border-strong rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-nv-border flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Code2 className="w-4 h-4 text-nv-accent" />
            <span className="text-xs font-semibold text-nv-ink">
              Pine Script® Studio (v5 / v6 · PineTS Worker Engine)
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
            aria-label="Close Pine Script Studio"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-4 overflow-hidden">
          {/* Left Sidebar: Starter Templates & Saved Scripts */}
          <div className="border-b md:border-b-0 md:border-r border-nv-border bg-nv-canvas/60 p-3 overflow-y-auto space-y-4">
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-nv-ink-subtle">
                Starter Templates
              </div>
              {STARTER_SCRIPTS.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => {
                    setSource(tpl.source);
                    setErrorMsg(null);
                    setStatusMsg(null);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-md text-[11px] font-medium text-nv-ink-2 hover:text-nv-ink hover:bg-nv-surface-hover border border-transparent hover:border-nv-border cursor-pointer transition-colors"
                >
                  {tpl.title}
                </button>
              ))}
            </div>

            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-nv-ink-subtle">
                Saved Scripts ({savedScripts.length})
              </div>
              {savedScripts.length === 0 ? (
                <div className="text-[11px] text-nv-ink-muted px-1">
                  Scripts you run are saved here automatically.
                </div>
              ) : (
                savedScripts.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between gap-1 px-2 py-1 rounded-md bg-nv-surface border border-nv-border/70"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSource(s.source);
                        setErrorMsg(null);
                        setStatusMsg(null);
                      }}
                      className="min-w-0 flex-1 text-left text-[11px] font-medium text-nv-ink truncate cursor-pointer hover:text-nv-accent"
                      title={s.title}
                    >
                      {s.title}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteSavedScript(s.id)}
                      className="p-0.5 text-nv-ink-muted hover:text-nv-negative cursor-pointer shrink-0"
                      title="Delete saved script"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Right Editor */}
          <div className="md:col-span-3 flex flex-col min-h-[340px] p-3 gap-2.5">
            <textarea
              value={source}
              onChange={(e) => setSource(e.target.value)}
              spellCheck={false}
              className="flex-1 min-h-[260px] w-full p-3 rounded-lg bg-nv-canvas border border-nv-border focus:border-nv-accent outline-none font-mono text-[12px] leading-relaxed text-nv-ink resize-none"
              placeholder="//@version=6&#10;indicator(&quot;My Indicator&quot;, overlay=true)&#10;plot(ta.ema(close, 20))"
            />

            {errorMsg && (
              <div className="px-3 py-2 rounded-md bg-nv-negative/12 border border-nv-negative/40 text-[11px] font-mono text-nv-negative whitespace-pre-wrap">
                {errorMsg}
              </div>
            )}
            {statusMsg && !errorMsg && (
              <div className="px-3 py-2 rounded-md bg-nv-positive/12 border border-nv-positive/40 text-[11px] font-medium text-nv-positive">
                {statusMsg}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-1">
              <div className="text-[11px] text-nv-ink-subtle">
                Supports Pine Script® v5/v6 (`indicator`, `strategy`, `input.*`, `ta.*`, `plot`, `fill`, `hline`, `plotshape`).
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setSource(
                      `//@version=6\nindicator("Custom Script", overlay=true)\nplot(ta.sma(close, 20), "SMA 20", color=#38BDF8)`
                    );
                    setErrorMsg(null);
                    setStatusMsg(null);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-nv-border text-xs font-medium text-nv-ink-2 hover:text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New
                </button>
                <button
                  type="button"
                  disabled={running}
                  onClick={() => void handleCompileAndAdd()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {running ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  {running ? 'Compiling...' : 'Compile & Add to Chart'}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
