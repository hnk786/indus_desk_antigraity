import React, { useCallback, useEffect, useState } from 'react';
import { Globe2, RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';

interface GlobalQuote {
  id: string;
  label: string;
  group: string;
  price: number | null;
  changePct: number | null;
  ok: boolean;
}

interface GlobalPulseResponse {
  ok: boolean;
  riskScore: number;
  riskLabel: string;
  quotes: GlobalQuote[];
  transmission: {
    tailwindSectors: string[];
    headwindSectors: string[];
    openImpactBullets: string[];
  };
}

interface RegimeResponse {
  ok: boolean;
  regime: {
    regime: string;
    label: string;
    score: number;
    sizingMultiplier: number;
    vixZone: string;
    headline: string;
    deskAdvice: { edgeDesk: string; thetaDesk: string; noCodeLab: string };
    drivers: string[];
  };
}

export const GlobalMacroPulseCard: React.FC = () => {
  const [pulse, setPulse] = useState<GlobalPulseResponse | null>(null);
  const [regime, setRegime] = useState<RegimeResponse['regime'] | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (refresh = false) => {
    setLoading(true);
    try {
      const [gRes, rRes] = await Promise.all([
        fetch(`/api/intelligence/global-pulse${refresh ? '?refresh=true' : ''}`),
        fetch('/api/intelligence/regime'),
      ]);
      if (gRes.ok) setPulse((await gRes.json()) as GlobalPulseResponse);
      if (rRes.ok) {
        const rj = (await rRes.json()) as RegimeResponse;
        if (rj.ok) setRegime(rj.regime);
      }
    } catch {
      // non-fatal
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  if (!pulse && !regime) return null;

  const keyIds = ['SPX', 'NASDAQ', 'NIKKEI', 'HSI', 'US10Y', 'DXY', 'USDINR', 'BRENT', 'GOLD', 'COPPER', 'US_VIX', 'INDIA_VIX'];
  const ribbonQuotes = (pulse?.quotes ?? []).filter((q) => keyIds.includes(q.id) && q.ok);

  return (
    <div className="mb-2 rounded-lg border border-nv-border bg-nv-surface px-3 py-2 space-y-2 text-xs">
      {/* Header Row: Market Regime + Global Risk Score + Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 font-bold text-nv-ink">
            <Globe2 className="w-3.5 h-3.5 text-nv-accent" />
            Global &amp; Regime Pulse
          </span>
          {regime && (
            <span
              className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${
                regime.regime === 'STRONG_BULL_TREND' || regime.regime === 'GRINDING_UP'
                  ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/35'
                  : regime.regime === 'SIDEWAYS_CHOP'
                  ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/35'
                  : 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/35'
              }`}
              title={regime.headline}
            >
              {regime.label} · Size {regime.sizingMultiplier}×
            </span>
          )}
          {pulse && (
            <span
              className={`px-2 py-0.5 rounded-full text-[10.5px] font-mono font-bold border ${
                pulse.riskScore >= 12
                  ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/35'
                  : pulse.riskScore <= -12
                  ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/35'
                  : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
              }`}
            >
              Global {pulse.riskLabel.replace('_', ' ')} ({pulse.riskScore >= 0 ? '+' : ''}{pulse.riskScore})
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => void load(true)}
          className="inline-flex items-center gap-1 h-6 px-2 rounded border border-nv-border bg-nv-canvas text-[10.5px] text-nv-ink-muted hover:text-nv-ink cursor-pointer"
          title="Refresh cached global quotes (15m TTL)"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Compact Global Ribbon */}
      {ribbonQuotes.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {ribbonQuotes.map((q) => {
            const up = (q.changePct ?? 0) >= 0;
            return (
              <div
                key={q.id}
                className="shrink-0 px-2 py-1 rounded border border-nv-border/70 bg-nv-canvas font-mono text-[10.5px] flex items-center gap-1.5"
              >
                <span className="text-nv-ink-muted">{q.label}</span>
                <span className="font-bold text-nv-ink">{q.price?.toLocaleString('en-US')}</span>
                {q.changePct !== null && (
                  <span className={up ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-rose-600 dark:text-rose-400 font-bold'}>
                    {up ? '+' : ''}{q.changePct.toFixed(2)}%
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Sector Transmission + Open Impact */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
        {pulse?.transmission.tailwindSectors.length ? (
          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
            <TrendingUp className="w-3 h-3" />
            <strong>Tailwinds:</strong> {pulse.transmission.tailwindSectors.slice(0, 3).join(', ')}
          </span>
        ) : null}
        {pulse?.transmission.headwindSectors.length ? (
          <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300">
            <TrendingDown className="w-3 h-3" />
            <strong>Headwinds:</strong> {pulse.transmission.headwindSectors.slice(0, 3).join(', ')}
          </span>
        ) : null}
        {regime && (
          <span className="text-nv-ink-muted truncate">
            <strong className="text-nv-ink">Edge Desk:</strong> {regime.deskAdvice.edgeDesk}
          </span>
        )}
      </div>
    </div>
  );
};
