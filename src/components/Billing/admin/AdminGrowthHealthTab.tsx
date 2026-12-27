import React, { useCallback, useEffect, useState } from 'react';
import { Copy, RefreshCw, Send, ShieldAlert, Unlock } from 'lucide-react';
import { authFetch } from '../../../lib/authFetch';

interface InsightsPayload {
  stickiness: { dau: number; wau: number; mau: number; dauMauPct: number; dauWauPct: number };
  cohorts: Array<{ cohortLabel: string; size: number; w0: number; w1: number; w2: number; w3: number }>;
  atRiskAccounts: Array<{ uid: string; email: string; tier: string; healthScore: number; daysInactive: number | null; daysToRenewal: number | null; reason: string }>;
  hotUpgradeLeads: Array<{ uid: string; email: string; tier: string; score: number; paywallHits: number; pricingViews: number; checkoutClicks: number; activeMin7d: number }>;
  abandonedCheckouts: Array<{ uid: string; email: string; clickedAt: string }>;
  utmSources: Array<{ source: string; sessions: number; signedInUsers: number }>;
  topFlows: Array<{ from: string; to: string; count: number }>;
  topTickers: Array<{ label: string; count: number }>;
  topPresets: Array<{ label: string; count: number }>;
  paywallFriction: Array<{ label: string; count: number }>;
  errors: Array<{ fingerprint: string; message: string; section: string; os: string; browser: string; occurrences: number; lastSeenAt: string }>;
}

interface SharingPayload {
  policy: { enabled: boolean; mode: 'KICK_WITH_COOLDOWN' | 'STRICT_BLOCK'; maxSwitchesPer24h: number; leaseMinutes: number };
  boundDevicesCount: number;
  flaggedAccounts: Array<{
    uid: string;
    email: string;
    blockedCount7d: number;
    takeoverCount7d: number;
    cooldownCount7d: number;
    activeDevice: { os: string | null; browser: string | null; city: string | null; switches24h: number } | null;
    lastEventAt: string;
  }>;
}

export const AdminGrowthHealthTab: React.FC<{ onOpenClient: (uid: string) => void }> = ({ onOpenClient }) => {
  const [excludeOwner, setExcludeOwner] = useState(true);
  const [insights, setInsights] = useState<InsightsPayload | null>(null);
  const [sharing, setSharing] = useState<SharingPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [insRes, shRes] = await Promise.all([
        authFetch(`/api/billing/admin/insights?excludeOwner=${excludeOwner}`),
        authFetch('/api/billing/admin/sharing-alerts'),
      ]);
      const ins = (await insRes.json()) as InsightsPayload & { ok?: boolean };
      const sh = (await shRes.json()) as SharingPayload & { ok?: boolean };
      if (ins.ok) setInsights(ins);
      if (sh.ok) setSharing(sh);
    } finally {
      setLoading(false);
    }
  }, [excludeOwner]);

  useEffect(() => {
    void load();
  }, [load]);

  const updatePolicy = async (patch: Partial<SharingPayload['policy']>) => {
    const res = await authFetch('/api/billing/admin/device-policy', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
    const json = (await res.json()) as { ok?: boolean; policy?: SharingPayload['policy'] };
    if (json.ok && json.policy && sharing) {
      setSharing({ ...sharing, policy: json.policy });
      setNotice('Updated single-device anti-sharing policy.');
    }
  };

  const resetDevice = async (uid: string) => {
    const res = await authFetch(`/api/billing/admin/clients/${encodeURIComponent(uid)}/reset-device`, { method: 'POST' });
    if (res.ok) {
      setNotice('Device lock cleared.');
      await load();
    }
  };

  const sendDigest = async () => {
    setNotice(null);
    const res = await authFetch('/api/billing/admin/send-digest', { method: 'POST' });
    const json = (await res.json()) as { ok?: boolean; sent?: number; error?: string };
    setNotice(json.ok ? `Founder Digest sent to ${json.sent ?? 0} Owner Telegram chat(s).` : json.error || 'Digest failed.');
  };

  if (!insights) {
    return <div className="py-10 text-center text-xs text-nv-ink-muted">{loading ? 'Loading growth & health...' : 'No insights loaded.'}</div>;
  }

  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer">
          <input type="checkbox" checked={excludeOwner} onChange={(e) => setExcludeOwner(e.target.checked)} />
          <span>Exclude Super Admins</span>
        </label>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void sendDigest()}
            className="inline-flex items-center gap-1 h-7 px-3 rounded bg-emerald-600 text-white font-bold cursor-pointer hover:opacity-90"
          >
            <Send className="w-3 h-3" />
            Send Founder Digest
          </button>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-nv-border bg-nv-surface cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {notice && <div className="px-3 py-1.5 rounded border border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">{notice}</div>}

      {/* Stickiness Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {[
          { label: 'DAU', val: insights.stickiness.dau },
          { label: 'WAU', val: insights.stickiness.wau },
          { label: 'MAU', val: insights.stickiness.mau },
          { label: 'DAU / MAU', val: `${insights.stickiness.dauMauPct}%` },
          { label: 'Bound Devices', val: sharing?.boundDevicesCount ?? 0 },
        ].map((k) => (
          <div key={k.label} className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
            <div className="text-[10px] uppercase text-nv-ink-muted">{k.label}</div>
            <div className="text-base font-bold font-mono text-nv-ink mt-0.5">{k.val}</div>
          </div>
        ))}
      </div>

      {/* Single-Device Anti-Sharing Policy + Flagged Accounts */}
      {sharing && (
        <div className="rounded-lg border border-amber-500/35 bg-nv-surface p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-bold text-nv-ink">
              <ShieldAlert className="w-4 h-4 text-amber-500" />
              Single-Device Anti-Sharing Shield (Super Admins Always Exempt)
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sharing.policy.enabled}
                  onChange={(e) => void updatePolicy({ enabled: e.target.checked })}
                />
                <span>Enabled</span>
              </label>
              <select
                value={sharing.policy.mode}
                onChange={(e) => void updatePolicy({ mode: e.target.value as 'KICK_WITH_COOLDOWN' | 'STRICT_BLOCK' })}
                className="h-7 px-1.5 rounded border border-nv-border bg-nv-canvas font-semibold"
              >
                <option value="KICK_WITH_COOLDOWN">Kick Previous + Cooldown</option>
                <option value="STRICT_BLOCK">Strict Block</option>
              </select>
              <label className="inline-flex items-center gap-1">
                <span className="text-nv-ink-muted">Max/24h:</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={sharing.policy.maxSwitchesPer24h}
                  onChange={(e) => void updatePolicy({ maxSwitchesPer24h: Number(e.target.value) || 3 })}
                  className="w-12 h-7 px-1 rounded border border-nv-border bg-nv-canvas font-mono text-center"
                />
              </label>
              <label className="inline-flex items-center gap-1">
                <span className="text-nv-ink-muted">Lease(m):</span>
                <input
                  type="number"
                  min={2}
                  max={240}
                  value={sharing.policy.leaseMinutes}
                  onChange={(e) => void updatePolicy({ leaseMinutes: Number(e.target.value) || 15 })}
                  className="w-14 h-7 px-1 rounded border border-nv-border bg-nv-canvas font-mono text-center"
                />
              </label>
            </div>
          </div>

          {sharing.flaggedAccounts.length === 0 ? (
            <div className="text-[11px] text-nv-ink-muted">No multi-device sharing alerts in the last 7 days.</div>
          ) : (
            <div className="space-y-1.5">
              {sharing.flaggedAccounts.map((a) => (
                <div key={a.uid} className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-nv-canvas border border-nv-border/70">
                  <div className="font-mono text-[11px]">
                    <button type="button" onClick={() => onOpenClient(a.uid)} className="font-bold hover:underline cursor-pointer">{a.email}</button>
                    <span className="ml-2 text-nv-ink-muted">
                      Blocked: {a.blockedCount7d} · Switches: {a.takeoverCount7d} · Cooldowns: {a.cooldownCount7d}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void resetDevice(a.uid)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10.5px] font-bold cursor-pointer"
                  >
                    <Unlock className="w-3 h-3" />
                    Reset Lock
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Action Queues: At-Risk Paid & Hot Leads & Abandoned Checkouts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
          <div className="font-bold text-nv-ink">At-Risk Paid Accounts ({insights.atRiskAccounts.length})</div>
          {insights.atRiskAccounts.length === 0 ? (
            <div className="text-nv-ink-muted text-[11px]">All paid clients look healthy.</div>
          ) : (
            <div className="space-y-1.5 max-h-48 overflow-y-auto">
              {insights.atRiskAccounts.map((a) => (
                <div key={a.uid} className="p-2 rounded bg-nv-canvas border border-nv-border/60 flex justify-between gap-2">
                  <div>
                    <button type="button" onClick={() => onOpenClient(a.uid)} className="font-mono font-bold hover:underline cursor-pointer">{a.email}</button>
                    <div className="text-[10.5px] text-nv-ink-muted">{a.tier} · {a.reason}</div>
                  </div>
                  <span className="px-1.5 py-0.5 h-fit rounded bg-rose-500/15 text-rose-600 dark:text-rose-400 font-mono font-bold">{a.healthScore}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
          <div className="font-bold text-nv-ink">Hot Free Upgrade Leads ({insights.hotUpgradeLeads.length})</div>
          {insights.hotUpgradeLeads.length === 0 ? (
            <div className="text-nv-ink-muted text-[11px]">No high-intent leads yet.</div>
          ) : (
            <div className="space-y-1.5 max-h-48 overflow-y-auto">
              {insights.hotUpgradeLeads.map((l) => (
                <div key={l.uid} className="p-2 rounded bg-nv-canvas border border-nv-border/60 flex justify-between gap-2">
                  <div>
                    <button type="button" onClick={() => onOpenClient(l.uid)} className="font-mono font-bold hover:underline cursor-pointer">{l.email}</button>
                    <div className="text-[10.5px] text-nv-ink-muted">Paywall {l.paywallHits} · Pricing {l.pricingViews} · {l.activeMin7d}m</div>
                  </div>
                  <span className="px-1.5 py-0.5 h-fit rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-mono font-bold">{l.score}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
          <div className="font-bold text-nv-ink">Abandoned Checkouts ({insights.abandonedCheckouts.length})</div>
          {insights.abandonedCheckouts.length === 0 ? (
            <div className="text-nv-ink-muted text-[11px]">Zero abandoned checkouts.</div>
          ) : (
            <div className="space-y-1.5 max-h-48 overflow-y-auto">
              {insights.abandonedCheckouts.map((c) => (
                <div key={c.uid} className="p-2 rounded bg-nv-canvas border border-nv-border/60 flex justify-between items-center gap-2">
                  <button type="button" onClick={() => onOpenClient(c.uid)} className="font-mono font-bold hover:underline cursor-pointer">{c.email}</button>
                  <button
                    type="button"
                    onClick={() => void navigator.clipboard.writeText(`Hi! Saw you checked out VectorEdge plans earlier. Happy to help or share a quick UPI link if you have questions.`)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-nv-border bg-nv-surface text-[10px] cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    Copy
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Cohorts & Acquisition */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
          <div className="font-bold text-nv-ink">Weekly Retention Cohorts</div>
          <table className="w-full text-center font-mono text-[11px]">
            <thead className="text-[10px] text-nv-ink-muted">
              <tr>
                <th className="text-left py-1">Week</th>
                <th>Size</th>
                <th>W0</th>
                <th>W1</th>
                <th>W2</th>
                <th>W3</th>
              </tr>
            </thead>
            <tbody>
              {insights.cohorts.map((c) => (
                <tr key={c.cohortLabel} className="border-t border-nv-border/40">
                  <td className="text-left py-1">{c.cohortLabel}</td>
                  <td>{c.size}</td>
                  {[c.w0, c.w1, c.w2, c.w3].map((pct, idx) => (
                    <td key={idx} className="py-1">
                      <span className={`inline-block w-11 py-0.5 rounded ${pct >= 50 ? 'bg-emerald-500/25' : pct > 0 ? 'bg-amber-500/20' : 'bg-nv-canvas text-nv-ink-muted'}`}>
                        {pct}%
                      </span>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
          <div className="font-bold text-nv-ink">Traffic &amp; UTM Sources (30d)</div>
          <div className="space-y-1.5">
            {insights.utmSources.length === 0 ? (
              <div className="text-nv-ink-muted text-[11px]">No attribution data yet.</div>
            ) : (
              insights.utmSources.map((u) => (
                <div key={u.source} className="flex justify-between font-mono text-[11px]">
                  <span>{u.source}</span>
                  <span className="text-nv-ink-muted">{u.sessions} sess · {u.signedInUsers} signed-in</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Trading & Product Intelligence */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-1.5">
          <div className="font-bold text-nv-ink">Top Inspected Tickers (Reel Ideas)</div>
          {insights.topTickers.length === 0 ? <div className="text-[11px] text-nv-ink-muted">No ticker events yet.</div> : insights.topTickers.map((t) => (
            <div key={t.label} className="flex justify-between font-mono text-[11px]"><span>{t.label}</span><span className="text-nv-ink-muted">{t.count}</span></div>
          ))}
        </div>
        <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-1.5">
          <div className="font-bold text-nv-ink">Paywall Friction (Top Upgrade Triggers)</div>
          {insights.paywallFriction.length === 0 ? <div className="text-[11px] text-nv-ink-muted">No paywall hits yet.</div> : insights.paywallFriction.map((p) => (
            <div key={p.label} className="flex justify-between font-mono text-[11px]"><span>{p.label}</span><span className="text-nv-ink-muted">{p.count}</span></div>
          ))}
        </div>
        <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-1.5">
          <div className="font-bold text-nv-ink">Top Navigation Flows (From → To)</div>
          {insights.topFlows.length === 0 ? <div className="text-[11px] text-nv-ink-muted">No flow data yet.</div> : insights.topFlows.map((f, i) => (
            <div key={`${f.from}-${f.to}-${i}`} className="flex justify-between font-mono text-[11px]"><span>{f.from} → {f.to}</span><span className="text-nv-ink-muted">{f.count}</span></div>
          ))}
        </div>
      </div>

      {/* Client JS Error Log */}
      <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
        <div className="font-bold text-nv-ink">Client JS Errors (30d · Redacted)</div>
        {insights.errors.length === 0 ? (
          <div className="text-[11px] text-emerald-600 dark:text-emerald-400">Zero client JS errors recorded.</div>
        ) : (
          <div className="space-y-1.5 max-h-56 overflow-y-auto font-mono text-[11px]">
            {insights.errors.map((e) => (
              <div key={e.fingerprint} className="p-2 rounded bg-nv-canvas border border-rose-500/25 flex justify-between gap-2">
                <div>
                  <div className="text-rose-600 dark:text-rose-400 font-semibold">{e.message}</div>
                  <div className="text-[10px] text-nv-ink-muted">{e.section} · {e.os} · {e.browser} · last {e.lastSeenAt.slice(5, 16).replace('T', ' ')}</div>
                </div>
                <span className="font-bold shrink-0">×{e.occurrences}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
