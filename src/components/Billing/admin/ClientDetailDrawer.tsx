import React, { useCallback, useEffect, useState } from 'react';
import { Copy, Send, Smartphone, Trash2, Unlock, X } from 'lucide-react';
import { formatInrPrice, type PlanTier } from '../../../../shared/subscriptionPlans';
import { authFetch } from '../../../lib/authFetch';

interface ClientDetailPayload {
  client: {
    uid: string;
    email: string;
    displayName: string;
    phone: string | null;
    companyName: string | null;
    gstin: string | null;
    tier: PlanTier;
    status: string;
    currentPeriodEnd: string | null;
    telegramChatId: string | null;
    autoSyncTelegram: boolean;
    notes: string | null;
  };
  boundDevice: { os: string | null; browser: string | null; city: string | null; switches24h: number; lastSeenAt: string } | null;
  payments: Array<{ id: number; baseInr: number; gstInr: number; totalInr: number; status: string; paidAt: string; referenceId: string | null }>;
  auditLogs: Array<{ id: number; action: string; oldTier: string | null; newTier: string | null; reason: string | null; createdAt: string }>;
  telemetry: {
    totalActiveMin: number;
    topSections: Array<{ section: string; activeMin: number; views: number }>;
  };
  renewalReminderText: string;
}

export const ClientDetailDrawer: React.FC<{
  uid: string | null;
  onClose: () => void;
  onUpdated: () => void;
}> = ({ uid, onClose, onUpdated }) => {
  const [data, setData] = useState<ClientDetailPayload | null>(null);
  const [profile, setProfile] = useState({
    displayName: '',
    phone: '',
    companyName: '',
    gstin: '',
    telegramChatId: '',
    autoSyncTelegram: false,
    notes: '',
  });
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!uid) return;
    const res = await authFetch(`/api/billing/admin/clients/${encodeURIComponent(uid)}`);
    const json = (await res.json()) as ClientDetailPayload & { ok?: boolean };
    if (json.ok) {
      setData(json);
      setProfile({
        displayName: json.client.displayName || '',
        phone: json.client.phone || '',
        companyName: json.client.companyName || '',
        gstin: json.client.gstin || '',
        telegramChatId: json.client.telegramChatId || '',
        autoSyncTelegram: Boolean(json.client.autoSyncTelegram),
        notes: json.client.notes || '',
      });
    }
  }, [uid]);

  useEffect(() => {
    setNotice(null);
    void load();
  }, [load]);

  if (!uid) return null;

  const saveProfile = async () => {
    const res = await authFetch(`/api/billing/admin/clients/${encodeURIComponent(uid)}`, {
      method: 'PATCH',
      body: JSON.stringify(profile),
    });
    if (res.ok) {
      setNotice('Profile saved.');
      onUpdated();
      await load();
    }
  };

  const extend = async (days: number) => {
    const res = await authFetch(`/api/billing/admin/clients/${encodeURIComponent(uid)}/extend`, {
      method: 'POST',
      body: JSON.stringify({ days }),
    });
    if (res.ok) {
      setNotice(`Extended +${days} days.`);
      onUpdated();
      await load();
    }
  };

  const resetDevice = async () => {
    const res = await authFetch(`/api/billing/admin/clients/${encodeURIComponent(uid)}/reset-device`, { method: 'POST' });
    const j = (await res.json()) as { message?: string };
    setNotice(j.message || 'Device lock reset.');
    onUpdated();
    await load();
  };

  const syncTg = async () => {
    const res = await authFetch(`/api/billing/admin/clients/${encodeURIComponent(uid)}/sync-telegram`, { method: 'POST' });
    const j = (await res.json()) as { message?: string; error?: string };
    setNotice(j.message || j.error || 'Telegram sync complete.');
    onUpdated();
  };

  const handleDelete = async () => {
    if (!window.confirm('Erase this client PII under DPDP Act 2023? Payment tax records will be anonymized.')) return;
    const res = await authFetch(`/api/billing/admin/clients/${encodeURIComponent(uid)}`, { method: 'DELETE' });
    if (res.ok) {
      onUpdated();
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-[130] flex justify-end bg-black/50 backdrop-blur-xs" onClick={onClose}>
      <div
        className="w-full max-w-lg h-full bg-nv-canvas border-l border-nv-border shadow-2xl flex flex-col overflow-hidden text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-nv-border bg-nv-surface flex items-center justify-between">
          <div>
            <div className="font-bold text-sm text-nv-ink">{data?.client.email || 'Client Details'}</div>
            <div className="text-[11px] font-mono text-nv-ink-muted">
              {data ? `${data.client.tier} · ${data.client.status} · End: ${data.client.currentPeriodEnd?.slice(0, 10) || '—'}` : 'Loading...'}
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-nv-ink-muted hover:text-nv-ink cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {notice && <div className="px-3 py-1.5 rounded bg-emerald-500/10 border border-emerald-500/35 text-emerald-700 dark:text-emerald-300">{notice}</div>}

          {data && (
            <>
              {/* Quick Actions */}
              <div className="flex flex-wrap gap-1.5">
                {[7, 30, 90, 365].map((d) => (
                  <button key={d} type="button" onClick={() => void extend(d)} className="px-2.5 py-1 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold cursor-pointer">
                    +{d}d
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(data.renewalReminderText);
                    setNotice('Renewal reminder copied to clipboard.');
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-nv-border bg-nv-surface cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  Copy Reminder
                </button>
                <button
                  type="button"
                  onClick={() => void syncTg()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300 font-semibold cursor-pointer"
                >
                  <Send className="w-3 h-3" />
                  Sync TG
                </button>
              </div>

              {/* Bound Device */}
              <div className="rounded-lg border border-nv-border bg-nv-surface p-3 flex items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-nv-ink inline-flex items-center gap-1.5">
                    <Smartphone className="w-3.5 h-3.5 text-nv-accent" />
                    Bound Device (1-Device Lock)
                  </div>
                  <div className="font-mono text-[11px] text-nv-ink-muted mt-0.5">
                    {data.boundDevice
                      ? `${data.boundDevice.os || 'Unknown'} · ${data.boundDevice.browser || 'Browser'} · ${data.boundDevice.city || 'Unknown'} · ${data.boundDevice.switches24h} switches/24h`
                      : 'No active device currently bound'}
                  </div>
                </div>
                <button type="button" onClick={() => void resetDevice()} className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-bold cursor-pointer">
                  <Unlock className="w-3 h-3" />
                  Reset
                </button>
              </div>

              {/* Telemetry Summary */}
              <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-1.5">
                <div className="font-bold text-nv-ink">Usage Telemetry ({data.telemetry.totalActiveMin}m total)</div>
                {data.telemetry.topSections.length === 0 ? (
                  <div className="text-[11px] text-nv-ink-muted">No tracked sessions yet.</div>
                ) : (
                  data.telemetry.topSections.slice(0, 5).map((s) => (
                    <div key={s.section} className="flex justify-between font-mono text-[11px]">
                      <span>{s.section}</span>
                      <span className="text-nv-ink-muted">{s.activeMin}m · {s.views} views</span>
                    </div>
                  ))
                )}
              </div>

              {/* Profile Editor */}
              <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
                <div className="font-bold text-nv-ink">Client Profile &amp; GST Details</div>
                <div className="grid grid-cols-2 gap-2">
                  <input placeholder="Display Name" value={profile.displayName} onChange={(e) => setProfile({ ...profile, displayName: e.target.value })} className="h-8 px-2 rounded border border-nv-border bg-nv-canvas" />
                  <input placeholder="Phone / WhatsApp" value={profile.phone} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} className="h-8 px-2 rounded border border-nv-border bg-nv-canvas font-mono" />
                  <input placeholder="Company Name" value={profile.companyName} onChange={(e) => setProfile({ ...profile, companyName: e.target.value })} className="h-8 px-2 rounded border border-nv-border bg-nv-canvas" />
                  <input placeholder="GSTIN" value={profile.gstin} onChange={(e) => setProfile({ ...profile, gstin: e.target.value.toUpperCase() })} className="h-8 px-2 rounded border border-nv-border bg-nv-canvas font-mono uppercase" />
                  <input placeholder="Telegram Chat ID" value={profile.telegramChatId} onChange={(e) => setProfile({ ...profile, telegramChatId: e.target.value })} className="col-span-2 h-8 px-2 rounded border border-nv-border bg-nv-canvas font-mono" />
                  <textarea placeholder="Internal notes..." value={profile.notes} onChange={(e) => setProfile({ ...profile, notes: e.target.value })} className="col-span-2 h-16 p-2 rounded border border-nv-border bg-nv-canvas" />
                </div>
                <div className="flex items-center justify-between">
                  <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer">
                    <input type="checkbox" checked={profile.autoSyncTelegram} onChange={(e) => setProfile({ ...profile, autoSyncTelegram: e.target.checked })} />
                    <span>Auto-sync Telegram on edit</span>
                  </label>
                  <button type="button" onClick={() => void saveProfile()} className="h-7 px-3 rounded bg-nv-primary text-nv-on-primary font-bold cursor-pointer">
                    Save Profile
                  </button>
                </div>
              </div>

              {/* Payment History */}
              <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-1.5">
                <div className="font-bold text-nv-ink">Payment History ({data.payments.length})</div>
                {data.payments.length === 0 ? <div className="text-[11px] text-nv-ink-muted">No payments logged.</div> : data.payments.map((p) => (
                  <div key={p.id} className="flex justify-between font-mono text-[11px]">
                    <span>VE-{p.id} · {p.paidAt.slice(0, 10)} · {p.status}</span>
                    <span>{formatInrPrice(p.totalInr)}</span>
                  </div>
                ))}
              </div>

              {/* DPDP Delete */}
              <div className="pt-2 border-t border-nv-border flex justify-end">
                <button type="button" onClick={() => void handleDelete()} className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-rose-500/40 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 font-semibold cursor-pointer">
                  <Trash2 className="w-3.5 h-3.5" />
                  Erase PII (DPDP)
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
