import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Flame,
  KeyRound,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  Zap,
} from 'lucide-react';

interface ShockAsset {
  id: string;
  symbol: string;
  label: string;
  complex: string;
  unit: string;
  role: string;
  price: number | null;
  chg15mPct: number | null;
  chg30mPct: number | null;
  chg60mPct: number | null;
  chgSessionPct: number | null;
  zScore30m: number | null;
  volRatio: number | null;
  source: 'TV_LIVE' | 'YAHOO_POLL' | 'FX_LIVE';
  feedLagSec: number | null;
  direction: 'UP' | 'DOWN' | 'FLAT';
  isPriceShock: boolean;
  isVolumeSpike: boolean;
  isActiveShock: boolean;
  shockReason: string | null;
  sparkline: number[];
}

interface ClusterIgnition {
  clusterId: string;
  title: string;
  complex: string;
  direction: 'UP' | 'DOWN' | 'FLAT';
  severity: string;
  asiaConfirmation: string;
  asiaNote: string;
  assetMoves: Array<{ id: string; label: string; chg30mPct: number | null; volRatio: number | null; source: string }>;
}

interface ShockApiResponse {
  ok: boolean;
  asOfIso: string;
  windowLabel: string;
  alertsActive: boolean;
  assets: ShockAsset[];
  activeShocks: ShockAsset[];
  clusters: ClusterIgnition[];
  asiaConfirmation: 'CONFIRMED' | 'MIXED' | 'UNCONFIRMED';
  asiaConfirmationNote: string;
  playbook: {
    beneficiaries: Array<{ ticker: string; score: number; drivers: string[] }>;
    headwinds: Array<{ ticker: string; score: number; drivers: string[] }>;
    mcxContracts: Array<{ symbol: string; direction: 'LONG_BIAS' | 'SHORT_BIAS'; reason: string }>;
    gameplanBullets: string[];
  };
  webhook: {
    configured: boolean;
    tokenPreview: string | null;
    webhookPathTemplate: string;
    pineSnippet: string;
    recommendedSymbols: string[];
  };
}

interface ShockHistoryEvent {
  id: string;
  tsMs: number;
  tradeDateIst: string;
  eventKind: string;
  title: string;
  severity: string;
  direction: string;
  asiaConfirmation: string;
  beneficiariesJson: string;
}

const GROUPS: Array<{ id: string; title: string }> = [
  { id: 'BASE_METALS', title: 'Base Metals' },
  { id: 'PRECIOUS', title: 'Precious Metals' },
  { id: 'ENERGY', title: 'Energy' },
  { id: 'FX_RATES', title: 'FX / Carry & Dollar' },
  { id: 'ASIA_MINERS', title: 'Live Asia / ASX Confirmation' },
  { id: 'US_PROXY', title: 'US Metal ETFs (Overnight)' },
];

const fmtPct = (v: number | null) =>
  v === null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;

const MiniSparkline: React.FC<{ data: number[]; positive: boolean }> = ({ data, positive }) => {
  if (data.length < 2) return <div className="h-5 w-16 rounded bg-nv-surface/50" />;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = Math.max(1e-6, max - min);
  const pts = data
    .map((v, i) => {
      const x = (i / (data.length - 1)) * 64;
      const y = 18 - ((v - min) / span) * 16;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg viewBox="0 0 64 20" className="w-16 h-5 shrink-0">
      <polyline
        fill="none"
        stroke={positive ? '#10b981' : '#f43f5e'}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts}
      />
    </svg>
  );
};

interface PremarketShockRadarViewProps {
  onInspectTicker?: (ticker: string) => void;
}

export const PremarketShockRadarView: React.FC<PremarketShockRadarViewProps> = ({
  onInspectTicker,
}) => {
  const [data, setData] = useState<ShockApiResponse | null>(null);
  const [history, setHistory] = useState<ShockHistoryEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const load = useCallback(async (refresh = false) => {
    setLoading(true);
    try {
      const [sRes, hRes] = await Promise.all([
        fetch(`/api/intelligence/premarket-shocks${refresh ? '?refresh=true' : ''}`),
        fetch('/api/intelligence/premarket-shocks/history?limit=25'),
      ]);
      if (sRes.ok) setData((await sRes.json()) as ShockApiResponse);
      if (hRes.ok) {
        const hj = await hRes.json();
        setHistory(hj.events ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
    const id = setInterval(() => void load(false), 60_000);
    return () => clearInterval(id);
  }, [load]);

  const copy = (k: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(k);
      setTimeout(() => setCopiedKey(null), 1600);
    });
  };

  if (!data) {
    return (
      <div className="rounded-lg border border-nv-border bg-nv-surface p-4 text-xs text-nv-ink-muted flex items-center gap-2">
        <Zap className="w-4 h-4 text-nv-accent animate-pulse" />
        Loading Pre-Market Commodity, Metal &amp; FX Shock Radar…
      </div>
    );
  }

  return (
    <div data-testid="premarket-shock-radar-view" className="space-y-3 text-xs">
      {/* Header */}
      <div className="rounded-lg border border-nv-border bg-nv-surface p-3 sm:p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-bold text-[14px] text-nv-ink">
              <Flame className="w-4 h-4 text-nv-accent" />
              Pre-Market Commodity, Metal &amp; Macro Shock Radar
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
                data.alertsActive
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40'
                  : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
              }`}
            >
              {data.windowLabel.replace(/_/g, ' ')}
            </span>
            <span
              title={data.asiaConfirmationNote}
              className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
                data.asiaConfirmation === 'CONFIRMED'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40'
                  : data.asiaConfirmation === 'UNCONFIRMED'
                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40'
                    : 'bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-500/35'
              }`}
            >
              Asia Miners: {data.asiaConfirmation}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void load(true)}
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-nv-border bg-nv-canvas text-[11px] text-nv-ink-2 hover:text-nv-ink cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            Poll Now
          </button>
        </div>

        {/* Cluster Ignition Banner */}
        {data.clusters.length > 0 ? (
          <div className="space-y-1.5">
            {data.clusters.map((c) => (
              <div
                key={c.clusterId}
                className={`rounded-md border px-3 py-2 flex flex-wrap items-center justify-between gap-2 ${
                  c.direction === 'UP'
                    ? 'bg-emerald-500/12 border-emerald-500/40 text-emerald-800 dark:text-emerald-200'
                    : 'bg-rose-500/12 border-rose-500/40 text-rose-800 dark:text-rose-200'
                }`}
              >
                <div className="space-y-0.5">
                  <div className="font-bold flex items-center gap-1.5">
                    <Zap className="w-3.5 h-3.5" />
                    {c.title}
                  </div>
                  <div className="text-[10.5px] font-mono opacity-90">
                    {c.assetMoves
                      .map((m) => `${m.label} ${fmtPct(m.chg30mPct)}${m.volRatio ? ` (${m.volRatio.toFixed(1)}×v)` : ''}`)
                      .join(' · ')}
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded bg-black/10 dark:bg-white/10 font-mono text-[10px] font-bold">
                  {c.severity.replace('_', ' ')} · ASIA {c.asiaConfirmation}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-md border border-nv-border bg-nv-canvas px-3 py-2 text-[11px] text-nv-ink-muted">
            No active Cluster Ignition right now. Polling every 2 min in pre-market (06:00–09:15 IST) &amp; evening MCX/US session (17:00–23:30 IST). Connect TradingView Pro Pine v6 webhook below for 0-second tick + real volume spikes.
          </div>
        )}
      </div>

      {/* 09:00 MCX & 09:15 NSE Sympathy Playbook */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
          <div className="font-bold text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1.5">
            <TrendingUp className="w-3.5 h-3.5" />
            09:15 NSE Beneficiaries
          </div>
          {data.playbook.beneficiaries.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {data.playbook.beneficiaries.map((b) => (
                <button
                  key={b.ticker}
                  type="button"
                  title={b.drivers.join(' · ')}
                  onClick={() => onInspectTicker?.(b.ticker)}
                  className="px-2 py-1 rounded border border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 font-mono text-[10.5px] font-semibold hover:bg-emerald-500/20 cursor-pointer"
                >
                  {b.ticker} <span className="opacity-70">{b.score}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="text-[11px] text-nv-ink-muted">Triggers automatically when any asset breaches 30m shock threshold.</div>
          )}
        </div>

        <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
          <div className="font-bold text-rose-700 dark:text-rose-300 inline-flex items-center gap-1.5">
            <TrendingDown className="w-3.5 h-3.5" />
            09:15 Headwinds / Margin Lag
          </div>
          {data.playbook.headwinds.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {data.playbook.headwinds.map((h) => (
                <button
                  key={h.ticker}
                  type="button"
                  title={h.drivers.join(' · ')}
                  onClick={() => onInspectTicker?.(h.ticker)}
                  className="px-2 py-1 rounded border border-rose-500/35 bg-rose-500/10 text-rose-800 dark:text-rose-200 font-mono text-[10.5px] font-semibold hover:bg-rose-500/20 cursor-pointer"
                >
                  {h.ticker} <span className="opacity-70">{h.score}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="text-[11px] text-nv-ink-muted">No active headwind basket right now.</div>
          )}
        </div>

        <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
          <div className="font-bold text-nv-ink">09:00 IST MCX Contracts</div>
          {data.playbook.mcxContracts.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {data.playbook.mcxContracts.map((m) => (
                <span
                  key={m.symbol}
                  title={m.reason}
                  className={`px-2 py-1 rounded border font-mono text-[10.5px] font-bold ${
                    m.direction === 'LONG_BIAS'
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {m.symbol} {m.direction === 'LONG_BIAS' ? '↑' : '↓'}
                </span>
              ))}
            </div>
          ) : (
            <div className="text-[11px] text-nv-ink-muted">{data.playbook.gameplanBullets[0]}</div>
          )}
        </div>
      </div>

      {/* Grouped Asset Watch Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        {GROUPS.map((g) => {
          const items = data.assets.filter((a) => a.complex === g.id);
          if (items.length === 0) return null;
          return (
            <div key={g.id} className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-nv-ink-muted">{g.title}</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-[10.5px] font-mono">
                  <thead className="text-nv-ink-muted text-[9.5px] uppercase border-b border-nv-border">
                    <tr>
                      <th className="text-left py-1 pr-2">Asset</th>
                      <th className="text-right py-1 px-1.5">Price</th>
                      <th className="text-right py-1 px-1.5">15m</th>
                      <th className="text-right py-1 px-1.5">30m</th>
                      <th className="text-right py-1 px-1.5">60m</th>
                      <th className="text-right py-1 px-1.5">Lag / Vol</th>
                      <th className="text-right py-1 pl-2">Trend</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border/50">
                    {items.map((a) => {
                      const up = (a.chg30mPct ?? a.chgSessionPct ?? 0) >= 0;
                      const lagTxt =
                        a.source === 'TV_LIVE'
                          ? 'TV 0s'
                          : a.feedLagSec !== null
                            ? `${a.source === 'FX_LIVE' ? 'FX' : 'POLL'} ${Math.round(a.feedLagSec / 60)}m`
                            : '—';
                      return (
                        <tr
                          key={a.id}
                          title={a.role}
                          className={a.isActiveShock ? (a.direction === 'UP' ? 'bg-emerald-500/8' : 'bg-rose-500/8') : ''}
                        >
                          <td className="py-1.5 pr-2 font-sans font-semibold text-nv-ink whitespace-nowrap">
                            {a.label}
                            {a.isActiveShock && (
                              <span className="ml-1.5 px-1 py-0.5 rounded bg-nv-accent/15 text-nv-accent font-mono text-[8.5px] font-bold">
                                SHOCK
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-1.5 text-right text-nv-ink">
                            {a.price !== null ? a.price.toLocaleString('en-US', { maximumFractionDigits: 3 }) : '—'}
                          </td>
                          <td className={`py-1.5 px-1.5 text-right ${(a.chg15mPct ?? 0) >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                            {fmtPct(a.chg15mPct)}
                          </td>
                          <td className={`py-1.5 px-1.5 text-right font-bold ${(a.chg30mPct ?? 0) >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                            {fmtPct(a.chg30mPct)}
                          </td>
                          <td className={`py-1.5 px-1.5 text-right ${(a.chg60mPct ?? 0) >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                            {fmtPct(a.chg60mPct)}
                          </td>
                          <td className="py-1.5 px-1.5 text-right text-[9.5px] text-nv-ink-muted whitespace-nowrap">
                            {a.volRatio !== null ? `${a.volRatio.toFixed(1)}×v · ` : ''}
                            <span className={a.source === 'TV_LIVE' ? 'text-emerald-600 dark:text-emerald-400 font-bold' : ''}>
                              {lagTxt}
                            </span>
                          </td>
                          <td className="py-1.5 pl-2 flex justify-end">
                            <MiniSparkline data={a.sparkline} positive={up} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })}
      </div>

      {/* TradingView Pro Multi-Asset Webhook Setup + Journal */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-nv-ink inline-flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-nv-accent" />
              TradingView Pro 5m Shock Webhook (0s Lag + Volume)
            </span>
            <button
              type="button"
              onClick={() => copy('pine', data.webhook.pineSnippet)}
              className="inline-flex items-center gap-1 h-6 px-2 rounded border border-nv-accent/40 bg-nv-accent/10 text-nv-accent text-[10.5px] font-semibold cursor-pointer"
            >
              {copiedKey === 'pine' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              Copy Pine v6
            </button>
          </div>
          <div className="text-[10.5px] text-nv-ink-muted">
            Endpoint: <code className="text-nv-ink">{data.webhook.webhookPathTemplate}</code> ({data.webhook.configured ? `Token active: ${data.webhook.tokenPreview}` : 'Generate token in GIFT Nifty tab first'})
          </div>
          <div className="flex flex-wrap gap-1">
            {data.webhook.recommendedSymbols.map((s) => (
              <span key={s} className="px-1.5 py-0.5 rounded border border-nv-border bg-nv-canvas font-mono text-[9.5px] text-nv-ink-2">
                {s}
              </span>
            ))}
          </div>
          <pre className="rounded border border-nv-border bg-nv-canvas p-2 text-[9.5px] font-mono text-nv-ink-2 overflow-x-auto max-h-40">
            {data.webhook.pineSnippet}
          </pre>
        </div>

        <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
          <h3 className="font-bold text-nv-ink">Logged Shock &amp; Cluster Events Journal</h3>
          {history.length === 0 ? (
            <div className="text-[11px] text-nv-ink-muted">
              No shock events logged yet. Every future breakout and Cluster Ignition is recorded here for NSE follow-through review.
            </div>
          ) : (
            <div className="overflow-x-auto rounded border border-nv-border max-h-56">
              <table className="w-full text-[10px] font-mono">
                <thead className="bg-nv-canvas text-nv-ink-muted">
                  <tr>
                    <th className="text-left px-2 py-1">Date</th>
                    <th className="text-left px-2 py-1">Event</th>
                    <th className="text-left px-2 py-1">Asia</th>
                    <th className="text-left px-2 py-1">Watch</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/50">
                  {history.map((e) => {
                    let bens: string[] = [];
                    try { bens = JSON.parse(e.beneficiariesJson); } catch {}
                    return (
                      <tr key={e.id}>
                        <td className="px-2 py-1 text-nv-ink-muted whitespace-nowrap">{e.tradeDateIst}</td>
                        <td className="px-2 py-1 text-nv-ink font-sans">{e.title}</td>
                        <td className="px-2 py-1 text-nv-ink-2">{e.asiaConfirmation}</td>
                        <td className="px-2 py-1 text-nv-accent">{bens.slice(0, 3).join(', ') || '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
