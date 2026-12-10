import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, ShieldCheck, TrendingDown, TrendingUp, X } from 'lucide-react';
import type { OptionChainResponsePayload } from '../../../server/services/fnoBrokerService';

export interface ChartOrderTicketSeed {
  symbol: string;
  side: 'BUY' | 'SELL';
  price: number | null;
  stopLoss?: number | null;
  target?: number | null;
}

interface ChartOrderTicketModalProps {
  seed: ChartOrderTicketSeed | null;
  onClose: () => void;
  onOrderSuccess?: (message: string) => void;
}

export const ChartOrderTicketModal: React.FC<ChartOrderTicketModalProps> = ({
  seed,
  onClose,
  onOrderSuccess,
}) => {
  const [side, setSide] = useState<'BUY' | 'SELL'>('BUY');
  const [instrument, setInstrument] = useState<'EQ' | 'FUT' | 'CE' | 'PE'>('EQ');
  const [orderType, setOrderType] = useState<'MARKET' | 'LIMIT' | 'SL'>('LIMIT');
  const [price, setPrice] = useState<string>('');
  const [qty, setQty] = useState<string>('10');
  const [lots, setLots] = useState<string>('1');
  const [stopLoss, setStopLoss] = useState<string>('');
  const [target, setTarget] = useState<string>('');
  const [riskInr, setRiskInr] = useState<string>('5000');
  const [strike, setStrike] = useState<number | undefined>(undefined);
  const [chain, setChain] = useState<OptionChainResponsePayload | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<{ ok: boolean; msg: string } | null>(null);

  const brokerConfig = useMemo(() => {
    try {
      const raw = localStorage.getItem('nv_broker_config_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.brokerId && (parsed?.accessToken || parsed?.apiKey || parsed?.clientId)) {
          return parsed as { brokerId: string; apiKey?: string; accessToken?: string; clientId?: string };
        }
      }
    } catch {}
    return null;
  }, [seed]);

  useEffect(() => {
    if (!seed) return;
    setSide(seed.side);
    setInstrument('EQ');
    setOrderType(seed.price ? 'LIMIT' : 'MARKET');
    setPrice(seed.price ? seed.price.toFixed(2) : '');
    setStopLoss(seed.stopLoss ? seed.stopLoss.toFixed(2) : '');
    setTarget(seed.target ? seed.target.toFixed(2) : '');
    setReceipt(null);
  }, [seed]);

  useEffect(() => {
    if (!seed || instrument === 'EQ') return;
    const controller = new AbortController();
    fetch('/api/fno/option-chain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        symbol: seed.symbol,
        ...(brokerConfig ? { brokerConfig } : {}),
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: OptionChainResponsePayload | null) => {
        if (!data) return;
        setChain(data);
        setStrike((cur) => cur ?? data.atmStrike);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [seed, instrument, brokerConfig]);

  if (!seed) return null;

  const entryNum = Number(price) || seed.price || 0;
  const slNum = Number(stopLoss);
  const tgtNum = Number(target);
  const riskPerShare = entryNum > 0 && slNum > 0 ? Math.abs(entryNum - slNum) : 0;
  const rrRatio =
    riskPerShare > 0 && tgtNum > 0
      ? Math.abs(tgtNum - entryNum) / riskPerShare
      : null;

  const effectivePrice = (() => {
    if (instrument === 'CE' || instrument === 'PE') {
      const row = chain?.rows.find((r) => r.strike === strike);
      const optLtp = instrument === 'CE' ? row?.ce.ltp : row?.pe.ltp;
      if (typeof optLtp === 'number' && optLtp > 0) return optLtp;
    }
    return entryNum > 0 ? entryNum : 100;
  })();

  const handleApplyRiskSizer = () => {
    const r = Number(riskInr);
    if (!Number.isFinite(r) || r <= 0 || riskPerShare <= 0) return;
    if (instrument === 'EQ') {
      setQty(String(Math.max(1, Math.floor(r / riskPerShare))));
    } else {
      const ls = chain?.lotSize ?? 25;
      setLots(String(Math.max(1, Math.floor(r / (riskPerShare * ls)))));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setReceipt(null);
    try {
      const lotSize = instrument === 'EQ' ? 1 : chain?.lotSize ?? 25;
      const numLots =
        instrument === 'EQ'
          ? Math.max(1, Math.round(Number(qty) || 1))
          : Math.max(1, Math.round(Number(lots) || 1));

      const res = await fetch('/api/fno/place-basket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: seed.symbol,
          strategyName: `Chart ${side} ${orderType}`,
          legs: [
            {
              side,
              instrument,
              ...(instrument === 'CE' || instrument === 'PE' ? { strike: strike ?? chain?.atmStrike } : {}),
              ...(instrument !== 'EQ' && chain?.selectedExpiry ? { expiryDate: chain.selectedExpiry } : {}),
              lots: numLots,
              lotSize,
              estimatedPrice: effectivePrice,
            },
          ],
          ...(brokerConfig ? { brokerConfig } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.message || 'Order submission failed.');
      }
      const msg = json.message || `${side} ${numLots * lotSize} ${seed.symbol} (${instrument}) placed.`;
      setReceipt({ ok: true, msg });
      onOrderSuccess?.(msg);
    } catch (err) {
      setReceipt({
        ok: false,
        msg: err instanceof Error ? err.message : 'Order execution failed.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[150] bg-black/65 flex items-center justify-center px-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Order Ticket ${seed.symbol}`}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-nv-surface border border-nv-border-strong rounded-xl shadow-2xl overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-nv-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            {side === 'BUY' ? (
              <TrendingUp className="w-4 h-4 text-emerald-400" />
            ) : (
              <TrendingDown className="w-4 h-4 text-rose-400" />
            )}
            <span className="text-xs font-bold text-nv-ink font-mono">{seed.symbol}</span>
            <span
              className={`px-1.5 py-0.5 rounded text-[9.5px] font-semibold border ${
                brokerConfig
                  ? 'bg-amber-500/15 text-amber-400 border-amber-500/35'
                  : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/35'
              }`}
            >
              {brokerConfig ? `LIVE ${brokerConfig.brokerId}` : 'PAPER MODE'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-nv-ink-muted hover:text-nv-ink cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 text-xs">
          {/* BUY / SELL Switch */}
          <div className="grid grid-cols-2 gap-1.5 bg-nv-canvas p-1 rounded-lg border border-nv-border">
            {(['BUY', 'SELL'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSide(s)}
                className={`py-1.5 rounded-md font-bold cursor-pointer transition-colors ${
                  side === s
                    ? s === 'BUY'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-rose-600 text-white'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {s}
              </button>
            ))}
          </div>

          {/* Instrument & Order Type */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] font-semibold uppercase text-nv-ink-subtle mb-1">
                Instrument
              </label>
              <div className="grid grid-cols-4 gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
                {(['EQ', 'FUT', 'CE', 'PE'] as const).map((inst) => (
                  <button
                    key={inst}
                    type="button"
                    onClick={() => setInstrument(inst)}
                    className={`py-1 rounded text-[10.5px] font-mono font-semibold cursor-pointer ${
                      instrument === inst
                        ? 'bg-nv-primary text-nv-on-primary'
                        : 'text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    {inst}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase text-nv-ink-subtle mb-1">
                Order Type
              </label>
              <div className="grid grid-cols-3 gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
                {(['MARKET', 'LIMIT', 'SL'] as const).map((ot) => (
                  <button
                    key={ot}
                    type="button"
                    onClick={() => setOrderType(ot)}
                    className={`py-1 rounded text-[10px] font-mono font-semibold cursor-pointer ${
                      orderType === ot
                        ? 'bg-nv-accent text-white'
                        : 'text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    {ot}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* F&O Strike Picker when CE / PE */}
          {(instrument === 'CE' || instrument === 'PE') && chain && (
            <div>
              <label className="block text-[10px] font-semibold uppercase text-nv-ink-subtle mb-1">
                Strike ({chain.selectedExpiry} · Lot {chain.lotSize})
              </label>
              <select
                value={strike ?? chain.atmStrike}
                onChange={(e) => setStrike(Number(e.target.value))}
                className="w-full h-8 px-2 rounded bg-nv-canvas border border-nv-border font-mono text-xs text-nv-ink"
              >
                {chain.rows.map((r) => (
                  <option key={r.strike} value={r.strike}>
                    {r.strike} {instrument} — LTP ₹
                    {(instrument === 'CE' ? r.ce.ltp : r.pe.ltp).toFixed(1)}
                    {r.isAtm ? ' (ATM)' : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Qty / Lots + Price */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] font-semibold uppercase text-nv-ink-subtle mb-1">
                {instrument === 'EQ' ? 'Quantity (Shares)' : `Lots (Lot Size ${chain?.lotSize ?? 25})`}
              </label>
              <input
                type="number"
                min={1}
                value={instrument === 'EQ' ? qty : lots}
                onChange={(e) =>
                  instrument === 'EQ' ? setQty(e.target.value) : setLots(e.target.value)
                }
                className="w-full h-8 px-2.5 rounded bg-nv-canvas border border-nv-border font-mono text-xs text-nv-ink num"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase text-nv-ink-subtle mb-1">
                {orderType === 'MARKET' ? 'Est. Price (₹)' : 'Trigger / Limit Price (₹)'}
              </label>
              <input
                type="number"
                step="0.05"
                value={price}
                disabled={orderType === 'MARKET'}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="Market"
                className="w-full h-8 px-2.5 rounded bg-nv-canvas border border-nv-border font-mono text-xs text-nv-ink num disabled:opacity-50"
              />
            </div>
          </div>

          {/* Stop Loss / Target + Risk Sizer */}
          <div className="p-2.5 rounded-lg bg-nv-canvas border border-nv-border space-y-2">
            <div className="flex items-center justify-between text-[10.5px]">
              <span className="font-semibold text-nv-ink-subtle uppercase">
                Risk &amp; Position Sizer
              </span>
              {rrRatio !== null && (
                <span className="font-mono font-semibold text-nv-accent">
                  R:R 1 : {rrRatio.toFixed(2)}
                </span>
              )}
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[10px] text-nv-ink-subtle mb-0.5">Stop Loss</label>
                <input
                  type="number"
                  step="0.05"
                  value={stopLoss}
                  onChange={(e) => setStopLoss(e.target.value)}
                  placeholder="Optional"
                  className="w-full h-7 px-2 rounded bg-nv-surface border border-nv-border font-mono text-[11px] text-nv-ink num"
                />
              </div>
              <div>
                <label className="block text-[10px] text-nv-ink-subtle mb-0.5">Target</label>
                <input
                  type="number"
                  step="0.05"
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  placeholder="Optional"
                  className="w-full h-7 px-2 rounded bg-nv-surface border border-nv-border font-mono text-[11px] text-nv-ink num"
                />
              </div>
              <div>
                <label className="block text-[10px] text-nv-ink-subtle mb-0.5">Risk (₹)</label>
                <div className="flex gap-1">
                  <input
                    type="number"
                    value={riskInr}
                    onChange={(e) => setRiskInr(e.target.value)}
                    className="w-full h-7 px-1.5 rounded bg-nv-surface border border-nv-border font-mono text-[11px] text-nv-ink num"
                  />
                  <button
                    type="button"
                    onClick={handleApplyRiskSizer}
                    disabled={riskPerShare <= 0}
                    className="px-1.5 h-7 rounded bg-nv-accent/15 text-nv-accent border border-nv-accent/30 text-[10px] font-semibold cursor-pointer disabled:opacity-40"
                    title="Auto-size Qty from Risk ₹ ÷ |Entry - SL|"
                  >
                    Size
                  </button>
                </div>
              </div>
            </div>
          </div>

          {receipt && (
            <div
              className={`px-3 py-2 rounded-md border text-[11px] flex items-start gap-2 ${
                receipt.ok
                  ? 'bg-emerald-500/12 border-emerald-500/40 text-emerald-400'
                  : 'bg-rose-500/12 border-rose-500/40 text-rose-400'
              }`}
            >
              {receipt.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{receipt.msg}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className={`w-full py-2 rounded-lg font-bold text-white flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 ${
              side === 'BUY'
                ? 'bg-emerald-600 hover:bg-emerald-500'
                : 'bg-rose-600 hover:bg-rose-500'
            }`}
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ShieldCheck className="w-4 h-4" />
            )}
            {submitting
              ? 'Submitting Order...'
              : `Confirm ${side} ${seed.symbol} (${instrument})`}
          </button>
        </div>
      </form>
    </div>
  );
};
