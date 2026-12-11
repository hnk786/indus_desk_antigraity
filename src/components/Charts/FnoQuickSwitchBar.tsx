import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CandlestickChart, ChevronDown, Columns2, Layers, Loader2 } from 'lucide-react';
import { INDEX_FNO_SET, NIFTY_FNO_SET } from '../../data/nseUniverses';
import {
  extractUnderlyingFromAnySymbol,
  makeNearFuturesSymbol,
  makeNextFuturesSymbol,
  makeOptionContractSymbol,
  makeStraddleSymbol,
  parseVirtualFnoSymbol,
} from '../../utils/liveTickBarUpdater';
import { FloatingPopover } from './FloatingPopover';

interface QuickStrikeEntry {
  strike: number;
  isAtm: boolean;
  ceSymbol: string;
  peSymbol: string;
  straddleSymbol: string;
}

interface QuickContractsSummary {
  isFno: boolean;
  underlying: string;
  nseCode: string;
  lotSize: number;
  strikeStep: number;
  spotPrice: number;
  nearExpiry: string;
  nextExpiry: string;
  nearFuturesSymbol: string;
  nextFuturesSymbol: string;
  selectedOptionExpiry: string;
  optionExpiries: string[];
  atmStrike: number;
  straddleAtmSymbol: string;
  quickStrikes: QuickStrikeEntry[];
}

export interface FnoQuickSwitchBarProps {
  symbol: string;
  spotPriceHint?: number;
  compact?: boolean;
  onSelectSymbol: (nextSymbol: string) => void;
  onEnableSpotSync?: (leftSymbol: string, rightSymbol: string) => void;
  spotSyncActive?: boolean;
  onOpenFullChain?: () => void;
}

function isFnoClientEligible(underlying: string): boolean {
  const u = underlying.trim().toUpperCase();
  return (
    NIFTY_FNO_SET.has(u) ||
    INDEX_FNO_SET.has(u) ||
    u === 'SENSEX' ||
    u === 'BSE SENSEX'
  );
}

export const FnoQuickSwitchBar: React.FC<FnoQuickSwitchBarProps> = ({
  symbol,
  spotPriceHint,
  compact = false,
  onSelectSymbol,
  onEnableSpotSync,
  spotSyncActive = false,
  onOpenFullChain,
}) => {
  const underlying = useMemo(() => extractUnderlyingFromAnySymbol(symbol), [symbol]);
  const parsed = useMemo(() => parseVirtualFnoSymbol(symbol), [symbol]);
  const eligible = useMemo(
    () => Boolean(parsed) || isFnoClientEligible(underlying),
    [parsed, underlying]
  );

  const [selectedExpiry, setSelectedExpiry] = useState<string>('');
  const [summary, setSummary] = useState<QuickContractsSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const optionsBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setSelectedExpiry(
      parsed?.expirySelector && /^\d{4}-\d{2}-\d{2}$/.test(parsed.expirySelector)
        ? parsed.expirySelector
        : ''
    );
  }, [underlying, parsed?.expirySelector]);

  useEffect(() => {
    if (!eligible || !underlying) {
      setSummary(null);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    const params = new URLSearchParams({ symbol: underlying });
    if (selectedExpiry) params.set('expiry', selectedExpiry);
    if (typeof spotPriceHint === 'number' && Number.isFinite(spotPriceHint) && spotPriceHint > 0) {
      params.set('spot', String(spotPriceHint));
    }
    fetch(`/api/fno/contracts?${params.toString()}`, { signal: ctrl.signal })
      .then(async (r) => (r.ok ? ((await r.json()) as QuickContractsSummary) : null))
      .then((data) => {
        if (data && data.isFno) setSummary(data);
      })
      .catch(() => {})
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [eligible, underlying, selectedExpiry, spotPriceHint]);

  if (!eligible) return null;

  const activeMode: 'SPOT' | 'NEAR_FUT' | 'NEXT_FUT' | 'OPT' | 'STRADDLE' = !parsed
    ? 'SPOT'
    : parsed.kind === 'FUT'
    ? parsed.expirySelector === 'NEXT'
      ? 'NEXT_FUT'
      : 'NEAR_FUT'
    : parsed.kind === 'STRADDLE'
    ? 'STRADDLE'
    : 'OPT';

  const nearFutSym = summary?.nearFuturesSymbol ?? makeNearFuturesSymbol(underlying);
  const nextFutSym = summary?.nextFuturesSymbol ?? makeNextFuturesSymbol(underlying);
  const activeExp = summary?.selectedOptionExpiry ?? summary?.nearExpiry ?? '';
  const straddleSym =
    summary?.straddleAtmSymbol ??
    (activeExp && summary?.atmStrike
      ? makeStraddleSymbol(underlying, activeExp, summary.atmStrike)
      : makeStraddleSymbol(underlying, activeExp || 'NEAR', summary?.atmStrike || 100));

  const optionBtnLabel =
    activeMode === 'OPT' && parsed?.strike && parsed.optionType
      ? `${parsed.strike} ${parsed.optionType}`
      : summary?.atmStrike
      ? `Options (${summary.atmStrike})`
      : 'Options';

  const spotSyncRightSym =
    activeMode === 'OPT' || activeMode === 'STRADDLE'
      ? symbol
      : summary?.quickStrikes?.find((q) => q.isAtm)?.ceSymbol ??
        (activeExp && summary?.atmStrike
          ? makeOptionContractSymbol(underlying, activeExp, summary.atmStrike, 'CE')
          : straddleSym);

  return (
    <div
      data-testid="fno-quick-switch-bar"
      className={`flex items-center gap-1.5 flex-wrap ${compact ? 'text-[10.5px]' : 'text-[11px]'}`}
    >
      <div className="inline-flex items-center bg-nv-canvas border border-nv-border rounded-md p-0.5 shrink-0">
        <button
          type="button"
          data-testid="fno-switch-spot"
          onClick={() => onSelectSymbol(underlying)}
          className={`px-2 py-0.5 rounded font-mono whitespace-nowrap cursor-pointer transition-colors ${
            activeMode === 'SPOT'
              ? 'bg-nv-primary text-nv-on-primary font-semibold'
              : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
          }`}
        >
          Spot
        </button>
        <button
          type="button"
          data-testid="fno-switch-near-fut"
          onClick={() => onSelectSymbol(nearFutSym)}
          className={`px-2 py-0.5 rounded font-mono whitespace-nowrap cursor-pointer transition-colors ${
            activeMode === 'NEAR_FUT'
              ? 'bg-amber-500 text-slate-950 font-semibold'
              : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
          }`}
          title={`Near Month Futures${summary?.nearExpiry ? ` (${summary.nearExpiry})` : ''}`}
        >
          Near Fut
        </button>
        <button
          type="button"
          data-testid="fno-switch-next-fut"
          onClick={() => onSelectSymbol(nextFutSym)}
          className={`px-2 py-0.5 rounded font-mono whitespace-nowrap cursor-pointer transition-colors ${
            activeMode === 'NEXT_FUT'
              ? 'bg-amber-500 text-slate-950 font-semibold'
              : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
          }`}
          title={`Next Month Futures${summary?.nextExpiry ? ` (${summary.nextExpiry})` : ''}`}
        >
          Next Fut
        </button>

        <button
          ref={optionsBtnRef}
          type="button"
          data-testid="fno-switch-options"
          onClick={() => setOptionsOpen((v) => !v)}
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono whitespace-nowrap cursor-pointer transition-colors ${
            activeMode === 'OPT'
              ? 'bg-emerald-500 text-slate-950 font-semibold'
              : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
          }`}
          title="Select Call (CE) / Put (PE) Option Chart by Strike"
        >
          <span>{optionBtnLabel}</span>
          <ChevronDown className="w-3 h-3" />
        </button>

        <button
          type="button"
          data-testid="fno-switch-straddle"
          onClick={() => {
            if (summary?.straddleAtmSymbol) onSelectSymbol(summary.straddleAtmSymbol);
            else if (straddleSym) onSelectSymbol(straddleSym);
          }}
          disabled={!summary && !straddleSym}
          className={`px-2 py-0.5 rounded font-mono whitespace-nowrap cursor-pointer transition-colors ${
            activeMode === 'STRADDLE'
              ? 'bg-sky-500 text-slate-950 font-semibold'
              : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
          }`}
          title="Combined ATM Straddle Premium & OI Chart (CE + PE)"
        >
          Straddle
        </button>
      </div>

      {onEnableSpotSync && (
        <button
          type="button"
          data-testid="fno-spot-sync-btn"
          onClick={() => onEnableSpotSync(nearFutSym, spotSyncRightSym)}
          className={`inline-flex items-center gap-1 h-6 px-2 rounded border font-mono whitespace-nowrap cursor-pointer transition-colors ${
            spotSyncActive
              ? 'bg-nv-accent/15 border-nv-accent/45 text-nv-accent font-semibold'
              : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
          }`}
          title="Split 1x2 Synced View: Near Futures on Left + Option / Straddle on Right"
        >
          <Columns2 className="w-3 h-3" />
          <span>Spot Sync</span>
        </button>
      )}

      {onOpenFullChain && (
        <button
          type="button"
          onClick={onOpenFullChain}
          className="inline-flex items-center gap-1 h-6 px-2 rounded border border-nv-border bg-nv-canvas text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover font-mono whitespace-nowrap cursor-pointer"
          title="Open Full Option Chain Strike Picker"
        >
          <Layers className="w-3 h-3 text-amber-400" />
          <span>Chain</span>
        </button>
      )}

      {summary && !compact && (
        <span className="hidden xl:inline text-[10.5px] font-mono text-nv-ink-subtle num whitespace-nowrap">
          Lot {summary.lotSize} · ATM {summary.atmStrike} · Exp {summary.selectedOptionExpiry.slice(5)}
        </span>
      )}

      <FloatingPopover
        open={optionsOpen}
        anchorEl={optionsBtnRef.current}
        onClose={() => setOptionsOpen(false)}
        placement="bottom-start"
        className="w-80 p-2.5 space-y-2"
      >
        <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-nv-border">
          <div className="min-w-0">
            <div className="text-xs font-bold font-mono text-nv-ink truncate">
              {underlying} Options
            </div>
            {summary && (
              <div className="text-[10px] font-mono text-nv-ink-subtle num">
                Spot ₹{summary.spotPrice.toFixed(1)} · Lot {summary.lotSize} · Step {summary.strikeStep}
              </div>
            )}
          </div>
          {summary && summary.optionExpiries.length > 0 && (
            <select
              value={summary.selectedOptionExpiry}
              onChange={(e) => setSelectedExpiry(e.target.value)}
              className="h-6 px-1.5 rounded bg-nv-canvas border border-nv-border text-[10.5px] font-mono text-nv-ink cursor-pointer"
            >
              {summary.optionExpiries.map((exp) => (
                <option key={exp} value={exp}>
                  {exp}
                </option>
              ))}
            </select>
          )}
        </div>

        {loading && !summary ? (
          <div className="py-6 flex items-center justify-center gap-2 text-xs text-nv-ink-muted">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-nv-accent" />
            <span>Loading {underlying} strikes...</span>
          </div>
        ) : summary && summary.quickStrikes.length > 0 ? (
          <div className="max-h-64 overflow-y-auto divide-y divide-nv-border/50 border border-nv-border rounded-md font-mono text-[11px]">
            {summary.quickStrikes.map((row) => (
              <div
                key={row.strike}
                className={`px-2 py-1 flex items-center justify-between gap-1.5 ${
                  row.isAtm ? 'bg-nv-accent/10 font-semibold' : 'hover:bg-nv-surface-hover/60'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectSymbol(row.ceSymbol);
                    setOptionsOpen(false);
                  }}
                  className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/25 cursor-pointer whitespace-nowrap"
                >
                  CE
                </button>
                <span className="num text-nv-ink text-center flex-1">
                  {row.strike}
                  {row.isAtm ? ' ATM' : ''}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onSelectSymbol(row.peSymbol);
                    setOptionsOpen(false);
                  }}
                  className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-400 border border-rose-500/30 hover:bg-rose-500/25 cursor-pointer whitespace-nowrap"
                >
                  PE
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSelectSymbol(row.straddleSymbol);
                    setOptionsOpen(false);
                  }}
                  title={`Open ${row.strike} CE+PE Straddle`}
                  className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-400 border border-sky-500/30 hover:bg-sky-500/25 cursor-pointer whitespace-nowrap"
                >
                  C+P
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="py-4 text-center text-[11px] text-nv-ink-muted">
            No F&amp;O strikes resolved for {underlying}.
          </div>
        )}

        {onOpenFullChain && (
          <button
            type="button"
            onClick={() => {
              setOptionsOpen(false);
              onOpenFullChain();
            }}
            className="w-full h-7 rounded bg-nv-surface hover:bg-nv-surface-hover border border-nv-border text-[11px] font-medium text-nv-ink flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <CandlestickChart className="w-3.5 h-3.5 text-nv-accent" />
            <span>Open Full Option Chain &amp; OI</span>
          </button>
        )}
      </FloatingPopover>
    </div>
  );
};
