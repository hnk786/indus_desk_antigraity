import React, { useCallback, useEffect, useState } from 'react';
import { Download, Plus, Printer, RefreshCw } from 'lucide-react';
import {
  PLAN_DEFINITIONS,
  formatInrPrice,
  type BillingCycle,
  type PlanTier,
} from '../../../../shared/subscriptionPlans';
import { authFetch } from '../../../lib/authFetch';

interface PaymentRow {
  id: number;
  uid: string;
  email: string;
  tier: PlanTier;
  billingCycle: BillingCycle;
  baseInr: number;
  gstInr: number;
  totalInr: number;
  provider: string;
  referenceId: string | null;
  status: 'PAID' | 'REFUNDED' | 'VOID';
  gstin: string | null;
  companyName: string | null;
  paidAt: string;
}

export function printGstReceipt(p: PaymentRow): void {
  const html = `<!doctype html><html><head><title>GST Receipt #${p.id}</title>
  <style>body{font-family:system-ui,sans-serif;max-width:680px;margin:40px auto;color:#111;padding:20px;border:1px solid #ddd;border-radius:12px}
  h1{margin:0 0 4px}table{width:100%;border-collapse:collapse;margin:20px 0}th,td{padding:10px;border-bottom:1px solid #eee;text-align:left}
  .right{text-align:right}.muted{color:#666;font-size:12px}</style></head><body>
  <h1>VectorEdge Tax Receipt</h1><div class="muted">Invoice #VE-${p.id} · Date: ${p.paidAt.slice(0, 10)} · Status: ${p.status}</div>
  <hr style="margin:16px 0;border:none;border-top:1px solid #ddd"/>
  <p><strong>Billed To:</strong> ${p.companyName || p.email}<br/>Email: ${p.email}${p.gstin ? `<br/>GSTIN: ${p.gstin}` : ''}</p>
  <table><thead><tr><th>Description</th><th class="right">Amount (INR)</th></tr></thead><tbody>
  <tr><td>VectorEdge ${p.tier} Subscription (${p.billingCycle})</td><td class="right">₹${p.baseInr.toLocaleString('en-IN')}</td></tr>
  <tr><td>GST @ 18%</td><td class="right">₹${p.gstInr.toLocaleString('en-IN')}</td></tr>
  <tr><th>Total Paid</th><th class="right">₹${p.totalInr.toLocaleString('en-IN')}</th></tr>
  </tbody></table>
  <p class="muted">Mode: ${p.provider}${p.referenceId ? ` · Ref: ${p.referenceId}` : ''}</p>
  <script>window.print()</script></body></html>`;
  const w = window.open('', '_blank', 'width=760,height=700');
  if (w) {
    w.document.write(html);
    w.document.close();
  }
}

export const AdminRevenueTab: React.FC = () => {
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [totals, setTotals] = useState({ baseInr: 0, gstInr: 0, totalInr: 0, refundsInr: 0, netInr: 0 });
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState({
    email: '',
    tier: 'PRO' as PlanTier,
    billingCycle: 'MONTHLY' as BillingCycle,
    baseInr: 4000,
    referenceId: '',
    gstin: '',
    companyName: '',
    autoExtend: true,
    status: 'PAID' as 'PAID' | 'REFUNDED',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/billing/admin/payments');
      const json = (await res.json()) as {
        ok?: boolean;
        payments?: PaymentRow[];
        totals?: typeof totals;
      };
      if (json.ok) {
        setPayments(json.payments ?? []);
        if (json.totals) setTotals(json.totals);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const res = await authFetch('/api/billing/admin/payments', {
      method: 'POST',
      body: JSON.stringify(form),
    });
    const json = (await res.json()) as { ok?: boolean; error?: string };
    if (!res.ok || !json.ok) {
      setNotice(json.error || 'Failed to record payment.');
      return;
    }
    setNotice(`Recorded ${form.status} entry for ${form.email} (₹${form.baseInr} + 18% GST).`);
    setForm({ ...form, email: '', referenceId: '', gstin: '', companyName: '' });
    await load();
  };

  const exportGstrCsv = () => {
    const rows = [
      ['InvoiceNo', 'Date', 'Email', 'Company', 'GSTIN', 'Tier', 'Cycle', 'TaxableValueINR', 'GST18INR', 'TotalINR', 'Mode', 'Reference', 'Status'],
      ...payments.map((p) => [
        `VE-${p.id}`,
        p.paidAt.slice(0, 10),
        p.email,
        p.companyName ?? '',
        p.gstin ?? '',
        p.tier,
        p.billingCycle,
        p.baseInr,
        p.gstInr,
        p.totalInr,
        p.provider,
        p.referenceId ?? '',
        p.status,
      ]),
    ];
    const blob = new Blob([rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `vectoredge_gstr1_ledger_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  };

  return (
    <div className="space-y-3 text-xs">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
        {[
          { label: 'Taxable (excl. GST)', val: formatInrPrice(totals.baseInr) },
          { label: '18% GST Collected', val: formatInrPrice(totals.gstInr) },
          { label: 'Gross Billed', val: formatInrPrice(totals.totalInr) },
          { label: 'Refunds', val: formatInrPrice(totals.refundsInr) },
          { label: 'Net Revenue', val: formatInrPrice(totals.netInr) },
        ].map((k) => (
          <div key={k.label} className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
            <div className="text-[10px] uppercase text-nv-ink-muted">{k.label}</div>
            <div className="text-base font-bold font-mono text-nv-ink mt-0.5">{k.val}</div>
          </div>
        ))}
      </div>

      {/* Record Manual Payment / Refund */}
      <form onSubmit={handleRecord} className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="font-bold text-nv-ink inline-flex items-center gap-1.5">
            <Plus className="w-3.5 h-3.5 text-nv-accent" />
            Record Manual UPI / Bank Payment or Refund
          </span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={exportGstrCsv} className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-nv-border bg-nv-canvas cursor-pointer">
              <Download className="w-3 h-3" />
              Export GSTR-1 CSV
            </button>
            <button type="button" onClick={() => void load()} className="inline-flex items-center gap-1 h-7 px-2 rounded border border-nv-border bg-nv-canvas cursor-pointer">
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <input type="email" required placeholder="client@email.com" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="h-8 px-2 rounded border border-nv-border bg-nv-canvas" />
          <select
            value={form.tier}
            onChange={(e) => {
              const t = e.target.value as PlanTier;
              setForm({
                ...form,
                tier: t,
                baseInr: form.billingCycle === 'ANNUAL' ? PLAN_DEFINITIONS[t].annualInr : PLAN_DEFINITIONS[t].monthlyInr,
              });
            }}
            className="h-8 px-2 rounded border border-nv-border bg-nv-canvas font-semibold"
          >
            <option value="STARTER">STARTER</option>
            <option value="PRO">PRO</option>
            <option value="ELITE">ELITE</option>
          </select>
          <select
            value={form.billingCycle}
            onChange={(e) => {
              const c = e.target.value as BillingCycle;
              setForm({
                ...form,
                billingCycle: c,
                baseInr: c === 'ANNUAL' ? PLAN_DEFINITIONS[form.tier].annualInr : PLAN_DEFINITIONS[form.tier].monthlyInr,
              });
            }}
            className="h-8 px-2 rounded border border-nv-border bg-nv-canvas"
          >
            <option value="MONTHLY">Monthly</option>
            <option value="ANNUAL">Annual</option>
          </select>
          <input
            type="number"
            min={0}
            value={form.baseInr}
            onChange={(e) => setForm({ ...form, baseInr: Number(e.target.value) || 0 })}
            placeholder="Base INR (excl. GST)"
            className="h-8 px-2 rounded border border-nv-border bg-nv-canvas font-mono"
          />
          <input type="text" placeholder="UPI / Txn Ref" value={form.referenceId} onChange={(e) => setForm({ ...form, referenceId: e.target.value })} className="h-8 px-2 rounded border border-nv-border bg-nv-canvas font-mono" />
          <input type="text" placeholder="Client GSTIN (opt)" value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })} className="h-8 px-2 rounded border border-nv-border bg-nv-canvas font-mono uppercase" />
          <input type="text" placeholder="Company Name (opt)" value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} className="h-8 px-2 rounded border border-nv-border bg-nv-canvas" />
          <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as 'PAID' | 'REFUNDED' })} className="h-8 px-2 rounded border border-nv-border bg-nv-canvas font-semibold">
            <option value="PAID">PAID</option>
            <option value="REFUNDED">REFUNDED</option>
          </select>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer">
            <input type="checkbox" checked={form.autoExtend} onChange={(e) => setForm({ ...form, autoExtend: e.target.checked })} />
            <span>Auto-extend subscription (+30d Monthly / +365d Annual)</span>
          </label>
          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] text-nv-ink-muted">
              Total w/ 18% GST: <strong className="text-nv-ink">{formatInrPrice(form.baseInr + Math.round(form.baseInr * 0.18))}</strong>
            </span>
            <button type="submit" className="h-8 px-4 rounded bg-nv-accent text-white font-bold cursor-pointer hover:opacity-90">
              Record Entry
            </button>
          </div>
        </div>
        {notice && <div className="text-[11px] text-emerald-600 dark:text-emerald-400">{notice}</div>}
      </form>

      {/* Ledger Table */}
      <div className="rounded-lg border border-nv-border bg-nv-surface overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead className="bg-nv-canvas text-[10px] uppercase text-nv-ink-muted border-b border-nv-border">
            <tr>
              <th className="px-3 py-2">Inv #</th>
              <th className="px-2 py-2">Date</th>
              <th className="px-2 py-2">Client</th>
              <th className="px-2 py-2">Plan</th>
              <th className="px-2 py-2 text-right">Base</th>
              <th className="px-2 py-2 text-right">GST 18%</th>
              <th className="px-2 py-2 text-right">Total</th>
              <th className="px-2 py-2">Status</th>
              <th className="px-3 py-2 text-right">Receipt</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-nv-border/50 font-mono text-[11px]">
            {payments.map((p) => (
              <tr key={p.id}>
                <td className="px-3 py-1.5">VE-{p.id}</td>
                <td className="px-2 py-1.5">{p.paidAt.slice(0, 10)}</td>
                <td className="px-2 py-1.5">{p.email}{p.gstin ? ` (${p.gstin})` : ''}</td>
                <td className="px-2 py-1.5">{p.tier} · {p.billingCycle}</td>
                <td className="px-2 py-1.5 text-right">{formatInrPrice(p.baseInr)}</td>
                <td className="px-2 py-1.5 text-right">{formatInrPrice(p.gstInr)}</td>
                <td className="px-2 py-1.5 text-right font-bold">{formatInrPrice(p.totalInr)}</td>
                <td className="px-2 py-1.5">{p.status}</td>
                <td className="px-3 py-1.5 text-right">
                  <button
                    type="button"
                    onClick={() => printGstReceipt(p)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-nv-border bg-nv-canvas cursor-pointer"
                  >
                    <Printer className="w-3 h-3" />
                    Print
                  </button>
                </td>
              </tr>
            ))}
            {payments.length === 0 && (
              <tr>
                <td colSpan={9} className="px-3 py-6 text-center text-nv-ink-muted font-sans">
                  No payment entries logged yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
