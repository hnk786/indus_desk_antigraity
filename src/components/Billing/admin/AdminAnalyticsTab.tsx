import React, { useCallback, useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Copy, RefreshCw } from 'lucide-react';
import { formatInrPrice, type PlanTier } from '../../../../shared/subscriptionPlans';
import { authFetch } from '../../../lib/authFetch';

interface AnalyticsPayload {
  kpis: {
    estimatedMrrInr: number;
    estimatedArrInr: number;
    arpuInr: number;
    activePaidCount: number;
    trialingCount: number;
    totalSubscribers: number;
    trialConversionPct: number;
    churned30dCount: number;
    expiringSoon7dCount: number;
    activeUsers7dCount: number;
    collectedThisMonthBaseInr: number;
    collectedThisMonthGstInr: number;
    collectedThisMonthTotalInr: number;
    refundsThisMonthInr: number;
    forecast30dInr: number;
    forecast90dInr: number;
  };
  mrrWaterfall: { newMrr: number; expansionMrr: number; contractionMrr: number; netNewMrr: number };
  monthlyRevenueSeries: Array<{ month: string; baseInr: number; gstInr: number; totalInr: number; refundsInr: number; paymentCount: number }>;
  tierMix: Array<{ tier: PlanTier; count: number; mrrInr: number; sharePct: number }>;
  billingCycleSplit: { monthly: number; annual: number };
  dailyUsageSeries: Array<{ istDate: string; aiQueries: number; backtests: number }>;
  renewalsDue: Array<{
    uid: string;
    email: string;
    tier: PlanTier;
    status: string;
    currentPeriodEnd: string | null;
    daysLeft: number;
    renewalTotalWithGstInr: number;
    reminderText: string;
  }>;
}

export const AdminAnalyticsTab: React.FC<{
  onOpenClient: (uid: string) => void;
  onExtendClient: (uid: string, days: number) => Promise<void>;
}> = ({ onOpenClient, onExtendClient }) => {
  const [months, setMonths] = useState<6 | 12>(6);
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch(`/api/billing/admin/analytics?months=${months}`);
      const json = (await res.json()) as AnalyticsPayload & { ok?: boolean };
      if (json.ok) setData(json);
    } finally {
      setLoading(false);
    }
  }, [months]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!data) {
    return <div className="py-10 text-center text-xs text-nv-ink-muted">{loading ? 'Loading revenue analytics...' : 'No analytics loaded.'}</div>;
  }

  const k = data.kpis;
  const kpiCards = [
    { label: 'MRR (excl. GST)', val: formatInrPrice(k.estimatedMrrInr), sub: `ARR ${formatInrPrice(k.estimatedArrInr)}` },
    { label: 'Active Paid', val: k.activePaidCount, sub: `ARPU ${formatInrPrice(k.arpuInr)}` },
    { label: 'Trialing', val: k.trialingCount, sub: `Conv. ${k.trialConversionPct}%` },
    { label: 'Month Collected', val: formatInrPrice(k.collectedThisMonthBaseInr), sub: `+GST ${formatInrPrice(k.collectedThisMonthGstInr)}` },
    { label: '18% GST (Month)', val: formatInrPrice(k.collectedThisMonthGstInr), sub: `Gross ${formatInrPrice(k.collectedThisMonthTotalInr)}` },
    { label: 'Renewals ≤7d', val: k.expiringSoon7dCount, sub: `30d Fcast ${formatInrPrice(k.forecast30dInr)}` },
    { label: 'Churned (30d)', val: k.churned30dCount, sub: `90d Fcast ${formatInrPrice(k.forecast90dInr)}` },
    { label: 'Active Users (7d)', val: k.activeUsers7dCount, sub: `${k.totalSubscribers} total` },
  ];

  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {([6, 12] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMonths(m)}
              className={`h-7 px-2.5 rounded border text-[11px] font-semibold cursor-pointer ${
                months === m ? 'bg-nv-primary text-nv-on-primary border-nv-primary' : 'border-nv-border bg-nv-surface text-nv-ink-muted'
              }`}
            >
              {m}M Trend
            </button>
          ))}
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

      {/* 8-Card Executive KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        {kpiCards.map((c) => (
          <div key={c.label} className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
            <div className="text-[10px] uppercase text-nv-ink-muted">{c.label}</div>
            <div className="text-lg font-extrabold font-mono text-nv-ink mt-0.5">{c.val}</div>
            <div className="text-[10.5px] font-mono text-nv-ink-muted">{c.sub}</div>
          </div>
        ))}
      </div>

      {/* MRR Waterfall */}
      <div className="rounded-lg border border-nv-border bg-nv-surface px-3 py-2 flex flex-wrap items-center gap-4 text-[11px] font-mono">
        <span className="font-sans font-bold text-nv-ink">30d MRR Movement:</span>
        <span className="text-emerald-600 dark:text-emerald-400">New +{formatInrPrice(data.mrrWaterfall.newMrr)}</span>
        <span className="text-sky-600 dark:text-sky-400">Expansion +{formatInrPrice(data.mrrWaterfall.expansionMrr)}</span>
        <span className="text-rose-600 dark:text-rose-400">Contraction −{formatInrPrice(data.mrrWaterfall.contractionMrr)}</span>
        <span className="ml-auto font-bold text-nv-ink">
          Net New: {data.mrrWaterfall.netNewMrr >= 0 ? '+' : ''}
          {formatInrPrice(data.mrrWaterfall.netNewMrr)}
        </span>
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
          <div className="font-bold text-nv-ink">Monthly Revenue &amp; 18% GST (₹)</div>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.monthlyRevenueSeries}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.18} />
                <XAxis dataKey="month" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} />
                <Tooltip />
                <Bar dataKey="baseInr" stackId="a" name="Base (excl. GST)" fill="#10b981" />
                <Bar dataKey="gstInr" stackId="a" name="18% GST" fill="#6366f1" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
          <div className="font-bold text-nv-ink">Daily AI Copilot &amp; Backtest Usage (14d)</div>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.dailyUsageSeries}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.18} />
                <XAxis dataKey="istDate" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} />
                <Tooltip />
                <Area type="monotone" dataKey="aiQueries" name="AI Queries" stroke="#f05c00" fill="#f05c00" fillOpacity={0.18} />
                <Area type="monotone" dataKey="backtests" name="Backtests" stroke="#6366f1" fill="#6366f1" fillOpacity={0.15} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Tier Mix + Billing Cycle */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
          <div className="font-bold text-nv-ink">Tier Mix &amp; MRR Share</div>
          <div className="space-y-2">
            {data.tierMix.map((t) => (
              <div key={t.tier} className="space-y-1">
                <div className="flex justify-between font-mono text-[11px]">
                  <span className="font-bold">{t.tier} ({t.count})</span>
                  <span>{formatInrPrice(t.mrrInr)} · {t.sharePct}%</span>
                </div>
                <div className="h-2 rounded-full bg-nv-canvas overflow-hidden">
                  <div className="h-full bg-nv-accent rounded-full" style={{ width: `${Math.max(2, t.sharePct)}%` }} />
                </div>
              </div>
            ))}
          </div>
          <div className="pt-2 border-t border-nv-border/60 flex gap-4 font-mono text-[11px] text-nv-ink-muted">
            <span>Annual plans: <strong className="text-nv-ink">{data.billingCycleSplit.annual}</strong></span>
            <span>Monthly plans: <strong className="text-nv-ink">{data.billingCycleSplit.monthly}</strong></span>
          </div>
        </div>

        {/* Renewal Radar */}
        <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
          <div className="font-bold text-nv-ink">Renewal Radar (Expiring ≤7d / Expired ≤14d)</div>
          {data.renewalsDue.length === 0 ? (
            <div className="py-6 text-center text-nv-ink-muted">No urgent renewals right now.</div>
          ) : (
            <div className="space-y-1.5 max-h-52 overflow-y-auto">
              {data.renewalsDue.map((r) => (
                <div key={r.uid} className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-nv-canvas border border-nv-border/70">
                  <div>
                    <button type="button" onClick={() => onOpenClient(r.uid)} className="font-mono font-bold hover:underline cursor-pointer">
                      {r.email}
                    </button>
                    <div className="text-[10.5px] font-mono text-nv-ink-muted">
                      {r.tier} · {r.daysLeft < 0 ? `Expired ${Math.abs(r.daysLeft)}d ago` : `Due in ${r.daysLeft}d`} · {formatInrPrice(r.renewalTotalWithGstInr)} w/GST
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void onExtendClient(r.uid, 30)}
                      className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10.5px] font-bold cursor-pointer"
                    >
                      +30d
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(r.reminderText);
                        setCopiedId(r.uid);
                        setTimeout(() => setCopiedId(null), 1500);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-nv-border bg-nv-surface text-[10.5px] cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      {copiedId === r.uid ? 'Copied' : 'Remind'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
