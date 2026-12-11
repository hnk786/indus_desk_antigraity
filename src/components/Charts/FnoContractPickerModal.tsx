import React, { useEffect, useState } from 'react';
import { Activity, Loader2, Search, TrendingUp, X } from 'lucide-react';
import type { OptionChainResponsePayload } from '../../../server/services/fnoBrokerService';
import { buildBrokerRequestHeaders } from '../../utils/brokerHeaders';
import {
  extractUnderlyingFromAnySymbol,
  makeNearFuturesSymbol,
  makeNextFuturesSymbol,
  makeOptionContractSymbol,
  makeStraddleSymbol,
} from '../../utils/liveTickBarUpdater';

interface FnoContractPickerModalProps {
  open: boolean;
  initialUnderlying?: string;
  onClose: () => void;
  onSelectContract: (contractSymbol: string) => void;
}

const QUICK_UNDERLYINGS = [
  'NIFTY 50',
  'BANK NIFTY',
  'NIFTY FIN SERVICE',
  'SENSEX',
  'RELIANCE',
  'HDFCBANK',
  'TCS',
  'INFY',
  'ICICIBANK',
  'SBIN',
];

export const FnoContractPickerModal: React.FC<FnoContractPickerModalProps> = ({
  open,
  initialUnderlying = 'NIFTY 50',
  onClose,
  onSelectContract,
}) => {
  const normalizedInitial = extractUnderlyingFromAnySymbol(initialUnderlying || 'NIFTY 50');
  const [underlying, setUnderlying] = useState(normalizedInitial);
  const [queryInput, setQueryInput] = useState(normalizedInitial);
  const [expiry, setExpiry] = useState<string>('');
  const [chain, setChain] = useState<OptionChainResponsePayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const clean = extractUnderlyingFromAnySymbol(initialUnderlying || 'NIFTY 50');
    setUnderlying(clean);
    setQueryInput(clean);
    setExpiry('');
  }, [open, initialUnderlying]);

  useEffect(() => {
    if (!open || !underlying) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    let brokerConfig: Record<string, unknown> | undefined;
    try {
      const raw = localStorage.getItem('nv_broker_config_v1');
      if (raw) brokerConfig = JSON.parse(raw);
    } catch {}

    fetch('/api/fno/option-chain', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...buildBrokerRequestHeaders(),
      },
      signal: controller.signal,
      body: JSON.stringify({
        symbol: underlying,
        ...(expiry ? { expiry } : {}),
        ...(brokerConfig ? { brokerConfig } : {}),
      }),
    })
      .then(async (r) => {
        const json = await r.json();
        if (!r.ok) throw new Error(json?.error || 'Unable to load option chain.');
        setChain(json as OptionChainResponsePayload);
      })
      .catch((err) => {
        if ((err as Error).name !== 'AbortError') {
          setError(err instanceof Error ? err.message : 'Option chain load failed.');
        }
      })
      .finally(() => setLoading(false));

    return () => controller.abort();
  }, [open, underlying, expiry]);

  if (!open) return null;

  const resolvedCanonical = chain?.canonicalSymbol ?? underlying;
  const nearFutSymbol = chain?.nearFuturesSymbol ?? makeNearFuturesSymbol(resolvedCanonical);
  const nextFutSymbol = chain?.nextFuturesSymbol ?? makeNextFuturesSymbol(resolvedCanonical);
  const selectedExp = chain?.selectedExpiry ?? expiry;
  const atmStraddleSymbol =
    chain && selectedExp
      ? makeStraddleSymbol(resolvedCanonical, selectedExp, chain.atmStrike)
      : '';

  return (
    <div
      className="fixed inset-0 z-[130] bg-black/65 flex items-start justify-center pt-10 px-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="F&O Contract Chart Picker"
    >
      <div
        className="w-full max-w-3xl bg-nv-surface border border-nv-border-strong rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[84vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-nv-border flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-nv-accent" />
            <span className="text-xs font-semibold text-nv-ink">
              F&amp;O Contract Charts (Near/Next Futures, Calls, Puts &amp; Straddle)
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3 border-b border-nv-border space-y-2.5 bg-nv-canvas/50">
          <div className="flex flex-wrap items-center gap-2">
            <form
              className="flex items-center gap-1.5 flex-1 min-w-[200px]"
              onSubmit={(e) => {
                e.preventDefault();
                if (queryInput.trim()) {
                  setExpiry('');
                  setUnderlying(extractUnderlyingFromAnySymbol(queryInput.trim()));
                }
              }}
            >
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={queryInput}
                  onChange={(e) => setQueryInput(e.target.value)}
                  placeholder="Underlying (e.g. NIFTY 50, RELIANCE)"
                  className="w-full h-8 pl-8 pr-2.5 rounded-md bg-nv-surface border border-nv-border text-xs text-nv-ink font-mono uppercase"
                />
              </div>
              <button
                type="submit"
                className="h-8 px-3 rounded-md bg-nv-primary text-nv-on-primary text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                Load
              </button>
            </form>

            {chain?.expiries && chain.expiries.length > 0 && (
              <select
                value={chain.selectedExpiry}
                onChange={(e) => setExpiry(e.target.value)}
                className="h-8 px-2 rounded-md bg-nv-surface border border-nv-border text-xs font-mono text-nv-ink cursor-pointer"
              >
                {chain.expiries.map((ex) => (
                  <option key={ex} value={ex}>
                    Exp: {ex}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => {
                onSelectContract(nearFutSymbol);
                onClose();
              }}
              className="h-8 px-2.5 rounded-md bg-amber-500/15 text-amber-400 border border-amber-500/35 hover:bg-amber-500/25 text-xs font-semibold font-mono cursor-pointer whitespace-nowrap"
            >
              Near Fut
            </button>

            <button
              type="button"
              onClick={() => {
                onSelectContract(nextFutSymbol);
                onClose();
              }}
              className="h-8 px-2.5 rounded-md bg-amber-500/10 text-amber-300 border border-amber-500/25 hover:bg-amber-500/20 text-xs font-semibold font-mono cursor-pointer whitespace-nowrap"
            >
              Next Fut
            </button>

            {atmStraddleSymbol && (
              <button
                type="button"
                onClick={() => {
                  onSelectContract(atmStraddleSymbol);
                  onClose();
                }}
                className="h-8 px-2.5 rounded-md bg-sky-500/15 text-sky-400 border border-sky-500/35 hover:bg-sky-500/25 text-xs font-semibold font-mono cursor-pointer whitespace-nowrap"
              >
                ATM Straddle
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {QUICK_UNDERLYINGS.map((sym) => (
              <button
                key={sym}
                type="button"
                onClick={() => {
                  setQueryInput(sym);
                  setExpiry('');
                  setUnderlying(sym);
                }}
                className={`px-2 py-0.5 rounded text-[10.5px] font-mono border cursor-pointer whitespace-nowrap ${
                  underlying === sym
                    ? 'bg-nv-accent/15 border-nv-accent text-nv-accent font-semibold'
                    : 'bg-nv-surface border-nv-border text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {sym}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-nv-ink-muted">
              <Loader2 className="w-4 h-4 animate-spin text-nv-accent" />
              Loading {underlying} option chain...
            </div>
          ) : error ? (
            <div className="py-10 text-center text-xs text-nv-negative">{error}</div>
          ) : chain ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-nv-ink-muted px-1">
                <span>
                  Spot: <strong className="text-nv-ink num">₹{chain.spotPrice.toFixed(1)}</strong> · ATM:{' '}
                  <strong className="text-nv-accent num">{chain.atmStrike}</strong> · PCR:{' '}
                  <strong className="text-nv-ink num">{chain.pcrOi.toFixed(2)}</strong> · Max Pain:{' '}
                  <strong className="text-amber-400 num">{chain.maxPainStrike}</strong> · Lot:{' '}
                  <strong className="text-nv-ink num">{chain.lotSize}</strong>
                </span>
                <span className="inline-flex items-center gap-1 font-mono text-[10px]">
                  <Activity className="w-3 h-3 text-nv-accent" />
                  {chain.sourceMode}
                </span>
              </div>

              <div className="border border-nv-border rounded-lg overflow-hidden">
                <table className="w-full text-[11px] font-mono">
                  <thead className="bg-nv-canvas text-nv-ink-subtle border-b border-nv-border">
                    <tr>
                      <th className="px-2.5 py-1.5 text-left">CE OI</th>
                      <th className="px-2.5 py-1.5 text-right">CE LTP</th>
                      <th className="px-2.5 py-1.5 text-center">Call Chart</th>
                      <th className="px-2.5 py-1.5 text-center bg-nv-surface">Strike / Straddle</th>
                      <th className="px-2.5 py-1.5 text-center">Put Chart</th>
                      <th className="px-2.5 py-1.5 text-left">PE LTP</th>
                      <th className="px-2.5 py-1.5 text-right">PE OI</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border/50">
                    {chain.rows.map((row) => {
                      const ceSym =
                        row.ce.symbol ||
                        makeOptionContractSymbol(
                          resolvedCanonical,
                          chain.selectedExpiry,
                          row.strike,
                          'CE'
                        );
                      const peSym =
                        row.pe.symbol ||
                        makeOptionContractSymbol(
                          resolvedCanonical,
                          chain.selectedExpiry,
                          row.strike,
                          'PE'
                        );
                      const straddleSym = makeStraddleSymbol(
                        resolvedCanonical,
                        chain.selectedExpiry,
                        row.strike
                      );
                      return (
                        <tr
                          key={row.strike}
                          className={row.isAtm ? 'bg-nv-accent/10' : 'hover:bg-nv-surface-hover/50'}
                        >
                          <td className="px-2.5 py-1.5 text-rose-400 num">
                            {(row.ce.oi / 100_000).toFixed(1)}L
                          </td>
                          <td className="px-2.5 py-1.5 text-right text-nv-ink num">
                            ₹{row.ce.ltp.toFixed(1)}
                          </td>
                          <td className="px-2.5 py-1.5 text-center">
                            <button
                              type="button"
                              onClick={() => {
                                onSelectContract(ceSym);
                                onClose();
                              }}
                              className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/25 cursor-pointer whitespace-nowrap"
                            >
                              {row.strike} CE
                            </button>
                          </td>
                          <td className="px-2.5 py-1.5 text-center font-bold text-nv-ink bg-nv-surface/70 num">
                            <div className="inline-flex items-center gap-1.5">
                              <span>
                                {row.strike}
                                {row.isAtm ? ' ★' : ''}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectContract(straddleSym);
                                  onClose();
                                }}
                                title={`Open ${row.strike} CE+PE Straddle Chart`}
                                className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-400 border border-sky-500/30 hover:bg-sky-500/25 text-[10px] font-semibold cursor-pointer"
                              >
                                C+P
                              </button>
                            </div>
                          </td>
                          <td className="px-2.5 py-1.5 text-center">
                            <button
                              type="button"
                              onClick={() => {
                                onSelectContract(peSym);
                                onClose();
                              }}
                              className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-400 border border-rose-500/30 hover:bg-rose-500/25 cursor-pointer whitespace-nowrap"
                            >
                              {row.strike} PE
                            </button>
                          </td>
                          <td className="px-2.5 py-1.5 text-left text-nv-ink num">
                            ₹{row.pe.ltp.toFixed(1)}
                          </td>
                          <td className="px-2.5 py-1.5 text-right text-emerald-400 num">
                            {(row.pe.oi / 100_000).toFixed(1)}L
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
};
