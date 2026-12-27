import React, { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { RefreshCw } from 'lucide-react';
import { authFetch } from '../../../lib/authFetch';

interface BreakdownItem {
  label: string;
  count: number;
  sharePct: number;
}

interface TelemetryPayload {
  pulse: {
    onlineNow: number;
    sessions: number;
    uniqueUsers: number;
    uniqueToday: number;
    sessionsToday: number;
    totalActiveHours: number;
    avgSessionMin: number;
    avgPageLoadMs: number | null;
    topSection: string | null;
  };
  topSections: Array<{
    section: string;
    activeSec: number;
    activeMin: number;
    sharePct: number;
    views: number;
    uniqueUsers: number;
    avgSecPerVisit: number;
  }>;
  hourlyHeatmap: Array<{ hour: number; label: string; activeMin: number; sessions: number }>;
  sessionPhases: Array<{ phase: string; activeMin: number; sharePct: number }>;
  geo: { cities: BreakdownItem[]; regions: BreakdownItem[]; countries: BreakdownItem[]; timezones: BreakdownItem[] };
  tech: {
    os: BreakdownItem[];
    browsers: BreakdownItem[];
    devices: BreakdownItem[];
    screens: BreakdownItem[];
    themes: BreakdownItem[];
    colorSchemes: BreakdownItem[];
    uiModes: BreakdownItem[];
    deskModes: BreakdownItem[];
    brokerTypes: BreakdownItem[];
  };
  pwaCount: number;
  topEvents: Array<{ eventName: string; count: number }>;
  funnel: { pricingViews: number; paywallHits: number; checkoutClicks: number; promoApplied: number };
  recentSessions: Array<{
    sessionId: string;
    email: string;
    tier: string;
    location: string;
    os: string;
    browser: string;
    deviceType: string;
    lastSection: string;
    activeMin: number;
    lastHeartbeatAt: string;
    online: boolean;
    utmSource: string | null;
    isPwa: boolean;
  }>;
}

const MiniBars: React.FC<{ title: string; items: BreakdownItem[] }> = ({ title, items }) => (
  <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
    <div className="font-bold text-nv-ink">{title}</div>
    {items.length === 0 ? (
      <div className="text-[11px] text-nv-ink-muted py-3">No data yet.</div>
    ) : (
      <div className="space-y-1.5">
        {items.slice(0, 7).map((it) => (
          <div key={it.label} className="space-y-0.5">
            <div className="flex justify-between text-[11px] font-mono">
              <span className="truncate max-w-[160px]">{it.label}</span>
              <span className="text-nv-ink-muted">{it.count} ({it.sharePct}%)</span>
            </div>
            <div className="h-1.5 rounded-full bg-nv-canvas overflow-hidden">
              <div className="h-full bg-nv-accent rounded-full" style={{ width: `${Math.max(3, it.sharePct)}%` }} />
            </div>
          </div>
        ))}
      </div>
    )}
  </div>
);

export const AdminUsageTab: React.FC = () => {
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [excludeOwner, setExcludeOwner] = useState(true);
  const [geoTab, setGeoTab] = useState<'cities' | 'regions' | 'countries' | 'timezones'>('cities');
  const [data, setData] = useState<TelemetryPayload | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch(`/api/billing/admin/telemetry?days=${days}&excludeOwner=${excludeOwner}`);
      const json = (await res.json()) as TelemetryPayload & { ok?: boolean };
      if (json.ok) setData(json);
    } finally {
      setLoading(false);
    }
  }, [days, excludeOwner]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!data) {
    return <div className="py-10 text-center text-xs text-nv-ink-muted">{loading ? 'Loading usage telemetry...' : 'No telemetry yet.'}</div>;
  }

  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {([7, 30, 90] as const).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDays(d)}
              className={`h-7 px-2.5 rounded border text-[11px] font-semibold cursor-pointer ${
                days === d ? 'bg-nv-primary text-nv-on-primary border-nv-primary' : 'border-nv-border bg-nv-surface text-nv-ink-muted'
              }`}
            >
              {d}D
            </button>
          ))}
          <label className="ml-2 inline-flex items-center gap-1.5 text-[11px] cursor-pointer">
            <input
              type="checkbox"
              checked={excludeOwner}
              onChange={(e) => setExcludeOwner(e.target.checked)}
            />
            <span>Exclude Super Admins</span>
          </label>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-nv-border bg-nv-surface cursor-pointer"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Live Pulse Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        {[
          { label: 'Online Now (≤5m)', val: data.pulse.onlineNow, hi: data.pulse.onlineNow > 0 },
          { label: 'Unique Users', val: data.pulse.uniqueUsers },
          { label: 'Sessions', val: data.pulse.sessions },
          { label: 'Avg Session', val: `${data.pulse.avgSessionMin}m` },
          { label: 'Total Active Hrs', val: `${data.pulse.totalActiveHours}h` },
          { label: 'Avg Load ms', val: data.pulse.avgPageLoadMs ? `${data.pulse.avgPageLoadMs}ms` : '—' },
        ].map((k) => (
          <div key={k.label} className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
            <div className="text-[10px] uppercase text-nv-ink-muted">{k.label}</div>
            <div className={`text-base font-bold font-mono mt-0.5 ${k.hi ? 'text-emerald-600 dark:text-emerald-400' : 'text-nv-ink'}`}>
              {k.hi ? '● ' : ''}
              {k.val}
            </div>
          </div>
        ))}
      </div>

      {/* Where Clients Spend Most Time */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
          <div className="font-bold text-nv-ink">Where Clients Spend Most Time (Active Min)</div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.topSections.slice(0, 8)} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" opacity={0.18} />
                <XAxis type="number" tick={{ fontSize: 10 }} />
                <YAxis type="category" dataKey="section" tick={{ fontSize: 10 }} width={95} />
                <Tooltip />
                <Bar dataKey="activeMin" name="Active Min" fill="#f05c00" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
          <div className="font-bold text-nv-ink">24-Hour Peak Usage (IST Active Minutes)</div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.hourlyHeatmap}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.18} />
                <XAxis dataKey="label" tick={{ fontSize: 9 }} interval={2} />
                <YAxis tick={{ fontSize: 10 }} />
                <Tooltip />
                <Bar dataKey="activeMin" name="Active Min" fill="#6366f1" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* IST Trading Session Phases & Funnel */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
          <div className="font-bold text-nv-ink">IST Trading Session Phase Split</div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center font-mono">
            {data.sessionPhases.map((p) => (
              <div key={p.phase} className="rounded bg-nv-canvas border border-nv-border/60 p-2">
                <div className="text-[9px] text-nv-ink-muted">{p.phase.replace('_', ' ')}</div>
                <div className="text-sm font-bold text-nv-ink">{p.sharePct}%</div>
                <div className="text-[10px] text-nv-ink-muted">{p.activeMin}m</div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
          <div className="font-bold text-nv-ink">Upgrade Conversion Funnel</div>
          <div className="grid grid-cols-4 gap-2 text-center font-mono">
            {[
              { label: 'Paywall Hits', val: data.funnel.paywallHits },
              { label: 'Pricing Views', val: data.funnel.pricingViews },
              { label: 'Checkout Clicks', val: data.funnel.checkoutClicks },
              { label: 'Promo Applied', val: data.funnel.promoApplied },
            ].map((f) => (
              <div key={f.label} className="rounded bg-nv-canvas border border-nv-border/60 p-2">
                <div className="text-[9px] text-nv-ink-muted">{f.label}</div>
                <div className="text-base font-bold text-nv-ink">{f.val}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Geography + OS + Browser + Device */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
          <div className="flex items-center justify-between gap-1">
            <span className="font-bold text-nv-ink">Where Clients Are From</span>
            <select
              value={geoTab}
              onChange={(e) => setGeoTab(e.target.value as typeof geoTab)}
              className="h-6 px-1 rounded border border-nv-border bg-nv-canvas text-[10px]"
            >
              <option value="cities">Cities</option>
              <option value="regions">States</option>
              <option value="countries">Countries</option>
              <option value="timezones">Timezones</option>
            </select>
          </div>
          {data.geo[geoTab].length === 0 ? (
            <div className="text-[11px] text-nv-ink-muted py-3">No location data yet.</div>
          ) : (
            <div className="space-y-1.5">
              {data.geo[geoTab].slice(0, 6).map((it) => (
                <div key={it.label} className="flex justify-between text-[11px] font-mono">
                  <span className="truncate max-w-[140px]">{it.label}</span>
                  <span className="text-nv-ink-muted">{it.count} ({it.sharePct}%)</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <MiniBars title="Operating Systems" items={data.tech.os} />
        <MiniBars title="Browsers" items={data.tech.browsers} />
        <MiniBars title={`Devices (PWA: ${data.pwaCount})`} items={data.tech.devices} />
      </div>

      {/* Screen & Config Adoption */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <MiniBars title="Screen Sizes" items={data.tech.screens} />
        <MiniBars title="Themes & UI Mode" items={[...data.tech.themes.slice(0, 4), ...data.tech.uiModes.slice(0, 2)]} />
        <MiniBars title="Broker Types (Label Only)" items={data.tech.brokerTypes} />
      </div>

      {/* Live / Recent Sessions */}
      <div className="rounded-lg border border-nv-border bg-nv-surface overflow-x-auto">
        <div className="px-3 py-2 border-b border-nv-border font-bold text-nv-ink">
          Recent &amp; Live Sessions ({data.recentSessions.length})
        </div>
        <table className="w-full text-left border-collapse text-xs">
          <thead className="bg-nv-canvas text-[10px] uppercase text-nv-ink-muted border-b border-nv-border">
            <tr>
              <th className="px-3 py-1.5">User</th>
              <th className="px-2 py-1.5">Location</th>
              <th className="px-2 py-1.5">OS / Browser</th>
              <th className="px-2 py-1.5">Section</th>
              <th className="px-2 py-1.5 text-right">Active</th>
              <th className="px-2 py-1.5">Source</th>
              <th className="px-3 py-1.5">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-nv-border/50 font-mono text-[11px]">
            {data.recentSessions.map((s) => (
              <tr key={s.sessionId}>
                <td className="px-3 py-1.5">{s.email} <span className="text-[10px] text-nv-ink-muted">({s.tier})</span></td>
                <td className="px-2 py-1.5">{s.location}</td>
                <td className="px-2 py-1.5">{s.os} · {s.browser} · {s.deviceType}{s.isPwa ? ' [PWA]' : ''}</td>
                <td className="px-2 py-1.5">{s.lastSection}</td>
                <td className="px-2 py-1.5 text-right">{s.activeMin}m</td>
                <td className="px-2 py-1.5">{s.utmSource || 'Direct'}</td>
                <td className="px-3 py-1.5">
                  {s.online ? (
                    <span className="text-emerald-600 dark:text-emerald-400 font-bold">● Live</span>
                  ) : (
                    <span className="text-nv-ink-muted">{s.lastHeartbeatAt.slice(5, 16).replace('T', ' ')}</span>
                  )}
                </td>
              </tr>
            ))}
            {data.recentSessions.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-nv-ink-muted font-sans">
                  No sessions recorded yet (try toggling &ldquo;Exclude Super Admins&rdquo; OFF to preview your own session!).
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
