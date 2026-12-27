import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Crown,
  Download,
  Plus,
  RefreshCw,
  Tag,
  Users,
} from 'lucide-react';
import {
  PLAN_ORDER,
  type BillingCycle,
  type PlanTier,
} from '../../../shared/subscriptionPlans';
import { authFetch } from '../../lib/authFetch';
import { AdminAnalyticsTab } from './admin/AdminAnalyticsTab';
import { AdminGrowthHealthTab } from './admin/AdminGrowthHealthTab';
import { AdminRevenueTab } from './admin/AdminRevenueTab';
import { AdminUsageTab } from './admin/AdminUsageTab';
import { ClientDetailDrawer } from './admin/ClientDetailDrawer';

type AdminTab = 'OVERVIEW' | 'USAGE' | 'GROWTH' | 'CLIENTS' | 'REVENUE' | 'PROMOS' | 'AUDIT';

interface CrmClientRow {
  uid: string;
  email: string;
  displayName: string;
  tier: PlanTier;
  billingCycle: BillingCycle;
  status: string;
  provider: string;
  currentPeriodEnd: string | null;
  lastSeenAt: string | null;
  aiQueriesToday: number;
  backtestsToday: number;
  telegramSyncStatus: 'UNLINKED' | 'NOT_FOUND' | 'SYNCED' | 'MISMATCH';
  boundDevice: { os: string; browser: string; city: string; switches24h: number } | null;
}

interface PromoRow {
  code: string;
  grantTier: PlanTier;
  durationDays: number;
  maxRedemptions: number;
  redemptionsCount: number;
  active: boolean;
}

interface AuditRow {
  id: number;
  uid: string;
  actorEmail: string;
  action: string;
  oldTier: string | null;
  newTier: string | null;
  reason: string | null;
  createdAt: string;
}

export const SubscriptionAdminPanel: React.FC = () => {
  const [tab, setTab] = useState<AdminTab>('OVERVIEW');
  const [clients, setClients] = useState<CrmClientRow[]>([]);
  const [promos, setPromos] = useState<PromoRow[]>([]);
  const [audits, setAudits] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedUid, setSelectedUid] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [tierFilter, setTierFilter] = useState<string>('ALL');

  const [grantForm, setGrantForm] = useState({
    email: '',
    tier: 'PRO' as PlanTier,
    billingCycle: 'MONTHLY' as BillingCycle,
    durationDays: 30,
    telegramChatId: '',
    reason: '',
  });
  const [promoForm, setPromoForm] = useState({
    code: '',
    grantTier: 'PRO' as PlanTier,
    durationDays: 7,
    maxRedemptions: 100,
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cRes, oRes] = await Promise.all([
        authFetch('/api/billing/admin/clients'),
        authFetch('/api/billing/admin/overview'),
      ]);
      const cJson = (await cRes.json()) as { ok?: boolean; clients?: CrmClientRow[] };
      const oJson = (await oRes.json()) as { ok?: boolean; promos?: PromoRow[]; auditLogs?: AuditRow[] };
      if (cJson.ok) setClients(cJson.clients ?? []);
      if (oJson.ok) {
        setPromos(oJson.promos ?? []);
        setAudits(oJson.auditLogs ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const filteredClients = useMemo(() => {
    const q = search.trim().toLowerCase();
    return clients.filter((c) => {
      if (tierFilter !== 'ALL' && c.tier !== tierFilter) return false;
      if (!q) return true;
      return (
        c.email.toLowerCase().includes(q) ||
        c.displayName.toLowerCase().includes(q) ||
        c.uid.toLowerCase().includes(q)
      );
    });
  }, [clients, search, tierFilter]);

  const handleGrant = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const res = await authFetch('/api/billing/admin/grant', {
      method: 'POST',
      body: JSON.stringify(grantForm),
    });
    const j = (await res.json()) as { ok?: boolean; error?: string };
    setNotice(j.ok ? `Granted ${grantForm.tier} to ${grantForm.email}.` : j.error || 'Grant failed.');
    if (j.ok) {
      setGrantForm({ ...grantForm, email: '', telegramChatId: '', reason: '' });
      await loadAll();
    }
  };

  const handleExtend = async (uid: string, days: number) => {
    const res = await authFetch(`/api/billing/admin/clients/${encodeURIComponent(uid)}/extend`, {
      method: 'POST',
      body: JSON.stringify({ days }),
    });
    if (res.ok) {
      setNotice(`Extended client by +${days}d.`);
      await loadAll();
    }
  };

  const handleSavePromo = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/billing/admin/promos', {
      method: 'POST',
      body: JSON.stringify({ ...promoForm, active: true }),
    });
    const j = (await res.json()) as { ok?: boolean; promos?: PromoRow[]; error?: string };
    if (j.ok && j.promos) {
      setPromos(j.promos);
      setPromoForm({ code: '', grantTier: 'PRO', durationDays: 7, maxRedemptions: 100 });
      setNotice('Promo code saved.');
    } else setNotice(j.error || 'Promo failed.');
  };

  const togglePromo = async (p: PromoRow) => {
    const res = await authFetch(`/api/billing/admin/promos/${encodeURIComponent(p.code)}`, {
      method: 'PATCH',
      body: JSON.stringify({ active: !p.active }),
    });
    const j = (await res.json()) as { ok?: boolean; promos?: PromoRow[] };
    if (j.ok && j.promos) setPromos(j.promos);
  };

  const exportSubscribersCsv = () => {
    const rows = [
      ['UID', 'Email', 'Name', 'Tier', 'Cycle', 'Status', 'Provider', 'PeriodEnd', 'LastSeen', 'TGStatus', 'Device'],
      ...filteredClients.map((c) => [
        c.uid,
        c.email,
        c.displayName,
        c.tier,
        c.billingCycle,
        c.status,
        c.provider,
        c.currentPeriodEnd?.slice(0, 10) ?? '',
        c.lastSeenAt?.slice(0, 10) ?? '',
        c.telegramSyncStatus,
        c.boundDevice ? `${c.boundDevice.os}/${c.boundDevice.browser}/${c.boundDevice.city}` : '',
      ]),
    ];
    const blob = new Blob([rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `vectoredge_subscribers_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  };

  const TABS: Array<{ id: AdminTab; label: string }> = [
    { id: 'OVERVIEW', label: 'Overview' },
    { id: 'USAGE', label: 'Usage & Audience' },
    { id: 'GROWTH', label: 'Growth & Health' },
    { id: 'CLIENTS', label: `Clients (${clients.length})` },
    { id: 'REVENUE', label: 'Revenue & GST' },
    { id: 'PROMOS', label: 'Promos & Trials' },
    { id: 'AUDIT', label: 'Audit Log' },
  ];

  return (
    <div className="space-y-3 text-xs">
      {/* Header & 7-Tab Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Crown className="w-4 h-4 text-nv-accent" />
          <h3 className="text-sm font-bold text-nv-ink">SaaS Subscriptions, CRM &amp; Analytics</h3>
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted">
            Excl. 18% GST · 1-Device Lock
          </span>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-nv-border bg-nv-surface cursor-pointer"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          Sync
        </button>
      </div>

      <div className="flex items-center gap-1 overflow-x-auto no-scrollbar border-b border-nv-border pb-2">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
              tab === t.id
                ? 'bg-nv-primary text-nv-on-primary'
                : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {notice && (
        <div className="px-3 py-1.5 rounded border border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {tab === 'OVERVIEW' && (
        <AdminAnalyticsTab onOpenClient={setSelectedUid} onExtendClient={handleExtend} />
      )}

      {tab === 'USAGE' && <AdminUsageTab />}

      {tab === 'GROWTH' && <AdminGrowthHealthTab onOpenClient={setSelectedUid} />}

      {tab === 'REVENUE' && <AdminRevenueTab />}

      {tab === 'CLIENTS' && (
        <div className="space-y-3">
          {/* Manual Grant Form */}
          <form onSubmit={handleGrant} className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
            <div className="font-bold text-nv-ink inline-flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-nv-accent" />
              Grant / Add Client
            </div>
            <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
              <input type="email" required placeholder="client@email.com" value={grantForm.email} onChange={(e) => setGrantForm({ ...grantForm, email: e.target.value })} className="col-span-2 h-8 px-2 rounded border border-nv-border bg-nv-canvas" />
              <select value={grantForm.tier} onChange={(e) => setGrantForm({ ...grantForm, tier: e.target.value as PlanTier })} className="h-8 px-2 rounded border border-nv-border bg-nv-canvas font-semibold">
                {PLAN_ORDER.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <input type="number" min={1} max={3650} value={grantForm.durationDays} onChange={(e) => setGrantForm({ ...grantForm, durationDays: Number(e.target.value) || 30 })} placeholder="Days" className="h-8 px-2 rounded border border-nv-border bg-nv-canvas font-mono" />
              <input type="text" placeholder="TG Chat ID (opt)" value={grantForm.telegramChatId} onChange={(e) => setGrantForm({ ...grantForm, telegramChatId: e.target.value })} className="h-8 px-2 rounded border border-nv-border bg-nv-canvas font-mono" />
              <button type="submit" className="h-8 rounded bg-nv-accent text-white font-bold cursor-pointer hover:opacity-90">Save Grant</button>
            </div>
          </form>

          {/* Search & Export */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <input
                type="text"
                placeholder="Search email, name, uid..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-8 px-2.5 rounded border border-nv-border bg-nv-surface w-56"
              />
              <select value={tierFilter} onChange={(e) => setTierFilter(e.target.value)} className="h-8 px-2 rounded border border-nv-border bg-nv-surface">
                <option value="ALL">All Tiers</option>
                {PLAN_ORDER.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
            <button type="button" onClick={exportSubscribersCsv} className="inline-flex items-center gap-1 h-8 px-3 rounded border border-nv-border bg-nv-surface cursor-pointer">
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          </div>

          {/* CRM Table */}
          <div className="rounded-lg border border-nv-border bg-nv-surface overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-nv-canvas text-[10px] uppercase text-nv-ink-muted border-b border-nv-border">
                <tr>
                  <th className="px-3 py-2">Email</th>
                  <th className="px-2 py-2">Tier</th>
                  <th className="px-2 py-2">Status</th>
                  <th className="px-2 py-2">End Date</th>
                  <th className="px-2 py-2">AI / BT</th>
                  <th className="px-2 py-2">Device</th>
                  <th className="px-2 py-2">TG Sync</th>
                  <th className="px-3 py-2 text-right">Manage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/50 font-mono text-[11px]">
                {filteredClients.map((c) => (
                  <tr key={c.uid} className="hover:bg-nv-surface-hover/50">
                    <td className="px-3 py-1.5 font-bold">{c.email}</td>
                    <td className="px-2 py-1.5">{c.tier}</td>
                    <td className="px-2 py-1.5">{c.status}</td>
                    <td className="px-2 py-1.5">{c.currentPeriodEnd?.slice(0, 10) || '—'}</td>
                    <td className="px-2 py-1.5">{c.aiQueriesToday} / {c.backtestsToday}</td>
                    <td className="px-2 py-1.5">{c.boundDevice ? `${c.boundDevice.os} · ${c.boundDevice.city}` : '—'}</td>
                    <td className="px-2 py-1.5">
                      <span className={c.telegramSyncStatus === 'MISMATCH' ? 'text-amber-500 font-bold' : c.telegramSyncStatus === 'SYNCED' ? 'text-emerald-600 dark:text-emerald-400' : 'text-nv-ink-muted'}>
                        {c.telegramSyncStatus}
                      </span>
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      <button type="button" onClick={() => setSelectedUid(c.uid)} className="px-2 py-0.5 rounded border border-nv-border bg-nv-canvas cursor-pointer hover:border-nv-accent">
                        Manage
                      </button>
                    </td>
                  </tr>
                ))}
                {filteredClients.length === 0 && (
                  <tr><td colSpan={8} className="px-3 py-6 text-center text-nv-ink-muted font-sans">No subscribers match your filter.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'PROMOS' && (
        <div className="space-y-3">
          <form onSubmit={handleSavePromo} className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
            <div className="font-bold text-nv-ink inline-flex items-center gap-1.5">
              <Tag className="w-3.5 h-3.5 text-nv-accent" />
              Create / Update Promo Code
            </div>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
              <input type="text" required placeholder="FOUNDER30" value={promoForm.code} onChange={(e) => setPromoForm({ ...promoForm, code: e.target.value.toUpperCase() })} className="h-8 px-2 rounded border border-nv-border bg-nv-canvas font-mono uppercase" />
              <select value={promoForm.grantTier} onChange={(e) => setPromoForm({ ...promoForm, grantTier: e.target.value as PlanTier })} className="h-8 px-2 rounded border border-nv-border bg-nv-canvas font-semibold">
                <option value="STARTER">STARTER</option>
                <option value="PRO">PRO</option>
                <option value="ELITE">ELITE</option>
              </select>
              <input type="number" min={1} max={365} value={promoForm.durationDays} onChange={(e) => setPromoForm({ ...promoForm, durationDays: Number(e.target.value) || 7 })} className="h-8 px-2 rounded border border-nv-border bg-nv-canvas font-mono" />
              <input type="number" min={1} max={100000} value={promoForm.maxRedemptions} onChange={(e) => setPromoForm({ ...promoForm, maxRedemptions: Number(e.target.value) || 100 })} className="h-8 px-2 rounded border border-nv-border bg-nv-canvas font-mono" />
              <button type="submit" className="inline-flex items-center justify-center gap-1 h-8 rounded bg-nv-primary text-nv-on-primary font-bold cursor-pointer">
                <Plus className="w-3.5 h-3.5" />
                Save
              </button>
            </div>
          </form>

          <div className="rounded-lg border border-nv-border bg-nv-surface overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-nv-canvas text-[10px] uppercase text-nv-ink-muted border-b border-nv-border">
                <tr><th className="px-3 py-2">Code</th><th className="px-2 py-2">Tier</th><th className="px-2 py-2">Days</th><th className="px-2 py-2">Uses</th><th className="px-3 py-2 text-right">Status</th></tr>
              </thead>
              <tbody className="divide-y divide-nv-border/50 font-mono text-[11px]">
                {promos.map((p) => (
                  <tr key={p.code}>
                    <td className="px-3 py-1.5 font-bold">{p.code}</td>
                    <td className="px-2 py-1.5">{p.grantTier}</td>
                    <td className="px-2 py-1.5">{p.durationDays}d</td>
                    <td className="px-2 py-1.5">{p.redemptionsCount} / {p.maxRedemptions}</td>
                    <td className="px-3 py-1.5 text-right">
                      <button type="button" onClick={() => void togglePromo(p)} className={`px-2 py-0.5 rounded text-[10.5px] font-bold cursor-pointer ${p.active ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-nv-canvas text-nv-ink-muted border border-nv-border'}`}>
                        {p.active ? 'Active' : 'Paused'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'AUDIT' && (
        <div className="rounded-lg border border-nv-border bg-nv-surface overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-nv-canvas text-[10px] uppercase text-nv-ink-muted border-b border-nv-border">
              <tr><th className="px-3 py-2">Time</th><th className="px-2 py-2">Action</th><th className="px-2 py-2">Actor</th><th className="px-2 py-2">Tier</th><th className="px-3 py-2">Reason</th></tr>
            </thead>
            <tbody className="divide-y divide-nv-border/50 font-mono text-[11px]">
              {audits.map((a) => (
                <tr key={a.id}>
                  <td className="px-3 py-1.5">{a.createdAt.slice(5, 16).replace('T', ' ')}</td>
                  <td className="px-2 py-1.5 font-bold">{a.action}</td>
                  <td className="px-2 py-1.5">{a.actorEmail}</td>
                  <td className="px-2 py-1.5">{a.oldTier || '—'} → {a.newTier || '—'}</td>
                  <td className="px-3 py-1.5">{a.reason || '—'}</td>
                </tr>
              ))}
              {audits.length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-nv-ink-muted font-sans">No audit events yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      <ClientDetailDrawer uid={selectedUid} onClose={() => setSelectedUid(null)} onUpdated={() => void loadAll()} />
    </div>
  );
};
