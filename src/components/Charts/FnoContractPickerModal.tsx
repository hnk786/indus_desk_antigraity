import React, { useEffect, useState } from 'react';
import { Activity, Loader2, Search, TrendingUp, X } from 'lucide-react';
import type { OptionChainResponsePayload } from '../../../server/services/fnoBrokerService';

interface FnoContractPickerModalProps {
  open: boolean;
  initialUnderlying?: string;
  onClose: () => void;
  onSelectContract: (contractSymbol: string) => void;
}

const QUICK_UNDERLYINGS = ['NIFTY 50', 'BANK NIFTY', 'NIFTY FIN SERVICE', 'RELIANCE', 'HDFCBANK', 'TCS', 'INFY', 'ICICIBANK', 'SBIN', 'TATAMOTORS'];

const MONTHS_MMM = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function toFyersUnderlyingRoot(underlying: string): string {
  const u = underlying.trim().toUpperCase();
  if (u === 'NIFTY 50' || u === 'NIFTY50') return 'NIFTY';
  if (u === 'BANK NIFTY' || u === 'NIFTY BANK') return 'BANKNIFTY';
  if (u === 'NIFTY FIN SERVICE') return 'FINNIFTY';
  if (u === 'NIFTY MIDCAP 100') return 'MIDCPNIFTY';
  return u.replace(/[^A-Z0-9]/g, '');
}

function formatFyersMonthlyPrefix(expiryIso: string): string {
  const parts = expiryIso.split('-');
  if (parts.length !== 3) return '26DEC';
  const yy = parts[0].slice(-2);
  const mmIdx = Math.max(0, Math.min(11, Number(parts[1]) - 1));
  return `${yy}${MONTHS_MMM[mmIdx]}`;
}

export const FnoContractPickerModal: React.FC<FnoContractPickerModalProps> = ({
  open,
  initialUnderlying = 'NIFTY 50',
  onClose,
  onSelectContract,
}) => {
  const [underlying, setUnderlying] = useState(initialUnderlying);
  const [queryInput, setQueryInput] = useState(initialUnderlying);
  const [expiry, setExpiry] = useState<string>('');
  const [chain, setChain] = useState<OptionChainResponsePayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setUnderlying(initialUnderlying);
    setQueryInput(initialUnderlying);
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
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        symbol: underlying,
        ...(expiry ? { expiryDate: expiry } : {}),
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

  const root = toFyersUnderlyingRoot(underlying);
  const expPrefix = formatFyersMonthlyPrefix(chain?.selectedExpiry ?? expiry);
  const futSymbol = `NSE:${root}${expPrefix}FUT`;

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
              F&amp;O Contract Charts (Futures, Calls &amp; Puts)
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
                  setUnderlying(queryInput.trim().toUpperCase());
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
                className="h-8 px-3 rounded-md bg-nv-primary text-nv-on-primary text-xs font-semibold cursor-pointer"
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
                onSelectContract(futSymbol);
                onClose();
              }}
              className="h-8 px-3 rounded-md bg-amber-500/15 text-amber-400 border border-amber-500/35 hover:bg-amber-500/25 text-xs font-semibold font-mono cursor-pointer"
            >
              Open {root} FUT Chart
            </button>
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
                className={`px-2 py-0.5 rounded text-[10.5px] font-mono border cursor-pointer ${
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
                  <strong className="text-amber-400 num">{chain.maxPainStrike}</strong>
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
                      <th className="px-2.5 py-1.5 text-center bg-nv-surface">Strike</th>
                      <th className="px-2.5 py-1.5 text-center">Put Chart</th>
                      <th className="px-2.5 py-1.5 text-left">PE LTP</th>
                      <th className="px-2.5 py-1.5 text-right">PE OI</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border/50">
                    {chain.rows.map((row) => {
                      const ceSym = `NSE:${root}${expPrefix}${row.strike}CE`;
                      const peSym = `NSE:${root}${expPrefix}${row.strike}PE`;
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
                              className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/25 cursor-pointer"
                            >
                              {row.strike} CE
                            </button>
                          </td>
                          <td className="px-2.5 py-1.5 text-center font-bold text-nv-ink bg-nv-surface/70 num">
                            {row.strike}
                            {row.isAtm ? ' ★' : ''}
                          </td>
                          <td className="px-2.5 py-1.5 text-center">
                            <button
                              type="button"
                              onClick={() => {
                                onSelectContract(peSym);
                                onClose();
                              }}
                              className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-400 border border-rose-500/30 hover:bg-rose-500/25 cursor-pointer"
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
