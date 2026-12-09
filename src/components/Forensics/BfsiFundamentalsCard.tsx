import React from 'react';
import { Building2, ShieldCheck, ShieldAlert } from 'lucide-react';
import type { BfsiBankingMetrics } from '../../types/market';

interface BfsiFundamentalsCardProps {
  ticker: string;
  companyName: string;
  metrics: BfsiBankingMetrics;
}

export const BfsiFundamentalsCard: React.FC<BfsiFundamentalsCardProps> = ({
  ticker,
  companyName,
  metrics,
}) => {
  const isNbfc = metrics.subType === 'NBFC' || metrics.casaRatioPct === null;
  const highCreditCost = metrics.creditCostPct >= 1.8;
  const strongPcr = metrics.pcrPct >= 70;

  const tiles = [
    {
      label: 'Net Interest Margin (NIM)',
      value: `${metrics.nimPct.toFixed(2)}%`,
      note: isNbfc ? 'Spread on AUM' : 'Core lending spread',
      tone: metrics.nimPct >= 3.8 ? 'text-nv-positive' : 'text-nv-ink',
    },
    {
      label: isNbfc ? 'CASA / Deposit Franchise' : 'CASA Ratio',
      value: metrics.casaRatioPct === null ? 'N/A (NBFC)' : `${metrics.casaRatioPct.toFixed(1)}%`,
      note: isNbfc ? 'Wholesale + retail borrowings' : 'Low-cost sticky deposits',
      tone: metrics.casaRatioPct !== null && metrics.casaRatioPct >= 40 ? 'text-nv-positive' : 'text-nv-ink-2',
    },
    {
      label: 'Gross NPA (GNPA)',
      value: `${metrics.gnpaPct.toFixed(2)}%`,
      note: 'Stage-3 / Gross advances',
      tone: metrics.gnpaPct <= 2.1 ? 'text-nv-positive' : 'text-nv-accent',
    },
    {
      label: 'Net NPA (NNPA)',
      value: `${metrics.nnpaPct.toFixed(2)}%`,
      note: 'Post-provision stress',
      tone: metrics.nnpaPct <= 0.55 ? 'text-nv-positive' : 'text-nv-accent',
    },
    {
      label: 'Provision Coverage (PCR)',
      value: `${metrics.pcrPct.toFixed(1)}%`,
      note: strongPcr ? 'Fortress balance-sheet buffer' : 'Monitor stage-3 provisioning',
      tone: strongPcr ? 'text-nv-positive' : 'text-nv-accent',
    },
    {
      label: 'CRAR / CAR (Basel III)',
      value: `${metrics.carPct.toFixed(2)}%`,
      note: 'RBI regulatory floor 11.5%',
      tone: metrics.carPct >= 15 ? 'text-nv-positive' : 'text-nv-ink',
    },
    {
      label: 'Cost-to-Income Ratio',
      value: `${metrics.costToIncomePct.toFixed(1)}%`,
      note: 'Operating efficiency',
      tone: metrics.costToIncomePct <= 42 ? 'text-nv-positive' : 'text-nv-ink-2',
    },
    {
      label: 'Credit Cost (Annualized)',
      value: `${metrics.creditCostPct.toFixed(2)}%`,
      note: highCreditCost ? 'Elevated retail/unsecured watch' : 'Benign credit cycle',
      tone: highCreditCost ? 'text-nv-negative' : 'text-nv-positive',
    },
    {
      label: 'Return on Assets (RoA)',
      value: `${metrics.roaPct.toFixed(2)}%`,
      note: `P/ABV ${metrics.pAbv.toFixed(2)}x vs Peer ${metrics.peerMedianPAbv.toFixed(2)}x`,
      tone: metrics.roaPct >= 1.7 ? 'text-nv-positive' : 'text-nv-accent',
    },
  ];

  return (
    <section
      data-testid="bfsi-fundamentals-card"
      className="bg-nv-canvas border border-nv-border rounded-lg p-4 space-y-3.5"
      aria-label={`BFSI Asset Quality and Profitability for ${ticker}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2 pb-2.5 border-b border-nv-border">
        <div>
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-nv-accent" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-nv-ink font-display">
              BFSI Asset Quality &amp; Banking Profitability ({metrics.subType})
            </h3>
          </div>
          <p className="text-[11px] text-nv-ink-subtle mt-0.5">
            Polymorphic BFSI lens active for {companyName} — EV/EBITDA, FCF DCF &amp; Beneish M-Score automatically replaced with banking-native metrics
          </p>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] font-mono font-semibold whitespace-nowrap ${
            highCreditCost
              ? 'bg-nv-accent/12 text-nv-accent border-nv-accent/35'
              : 'bg-nv-positive/12 text-nv-positive border-nv-positive/35'
          }`}
        >
          {highCreditCost ? (
            <ShieldAlert className="w-3.5 h-3.5" />
          ) : (
            <ShieldCheck className="w-3.5 h-3.5" />
          )}
          {highCreditCost ? 'CREDIT COST WATCH' : 'CLEAN ASSET QUALITY'}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        {tiles.map((t) => (
          <div
            key={t.label}
            className="bg-nv-surface border border-nv-border rounded-md px-3 py-2.5"
          >
            <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted">
              {t.label}
            </div>
            <div className={`num text-base font-bold mt-1 ${t.tone}`}>
              {t.value}
            </div>
            <div className="text-[11px] text-nv-ink-subtle mt-0.5 truncate">{t.note}</div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-3 gap-2.5 pt-1 text-[11px]">
        <div className="bg-nv-surface border border-nv-border rounded-md px-3 py-2 flex items-center justify-between">
          <span className="text-nv-ink-muted">Book Value / Sh</span>
          <span className="num font-semibold text-nv-ink">
            ₹{metrics.bookValuePerShare.toLocaleString('en-IN', { maximumFractionDigits: 1 })}
          </span>
        </div>
        <div className="bg-nv-surface border border-nv-border rounded-md px-3 py-2 flex items-center justify-between">
          <span className="text-nv-ink-muted">Adjusted BVPS</span>
          <span className="num font-semibold text-nv-accent">
            ₹{metrics.adjustedBookValuePerShare.toLocaleString('en-IN', { maximumFractionDigits: 1 })}
          </span>
        </div>
        <div className="bg-nv-surface border border-nv-border rounded-md px-3 py-2 flex items-center justify-between">
          <span className="text-nv-ink-muted">Current P/ABV</span>
          <span className="num font-semibold text-nv-ink">{metrics.pAbv.toFixed(2)}x</span>
        </div>
      </div>
    </section>
  );
};
