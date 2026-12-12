import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { StockForensicProfile } from '../../types/market';

interface AccountingForensicsCardProps {
  ticker: string;
  profile: StockForensicProfile;
  piotroskiScore?: number | null;
  defaultExpanded?: boolean;
}

export const AccountingForensicsCard: React.FC<AccountingForensicsCardProps> = ({
  ticker,
  profile,
  piotroskiScore,
  defaultExpanded = false,
}) => {
  const [showBeneishBreakdown, setShowBeneishBreakdown] = useState(defaultExpanded);
  const { beneish, piotroski, altman, cashGovernance } = profile;

  const resolvedPiotroskiScore =
    piotroskiScore !== undefined ? piotroskiScore : piotroski?.score ?? null;

  if (!beneish || !altman) return null;

  const beneishTone =
    beneish.zone === 'HIGH RISK'
      ? {
          badge: 'bg-nv-negative/15 text-nv-negative border-nv-negative/40',
          value: 'text-nv-negative',
        }
      : beneish.zone === 'GREY ZONE'
      ? {
          badge: 'bg-nv-accent/15 text-nv-accent border-nv-accent/40',
          value: 'text-nv-accent',
        }
      : {
          badge: 'bg-nv-positive/15 text-nv-positive border-nv-positive/40',
          value: 'text-nv-positive',
        };

  const piotroskiTone =
    resolvedPiotroskiScore === null
      ? 'bg-nv-surface-2 text-nv-ink-muted border-nv-border-strong'
      : resolvedPiotroskiScore >= 7
      ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/40'
      : resolvedPiotroskiScore >= 4
      ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
      : 'bg-nv-negative/15 text-nv-negative border-nv-negative/40';

  const profPassed = piotroski
    ? piotroski.signals.filter((s) => s.group === 'Profitability' && s.passed).length
    : 0;
  const levPassed = piotroski
    ? piotroski.signals.filter((s) => s.group === 'Leverage & Liquidity' && s.passed).length
    : 0;
  const effPassed = piotroski
    ? piotroski.signals.filter((s) => s.group === 'Operating Efficiency' && s.passed).length
    : 0;

  const altmanTone =
    altman.zone === 'Safe'
      ? {
          badge: 'bg-nv-positive/15 text-nv-positive border-nv-positive/40',
          text: 'text-nv-positive',
          marker: 'bg-nv-positive',
        }
      : altman.zone === 'Grey'
      ? {
          badge: 'bg-nv-accent/15 text-nv-accent border-nv-accent/40',
          text: 'text-nv-accent',
          marker: 'bg-nv-accent',
        }
      : {
          badge: 'bg-nv-negative/15 text-nv-negative border-nv-negative/40',
          text: 'text-nv-negative',
          marker: 'bg-nv-negative',
        };

  const altmanPct = Math.max(2, Math.min(98, (altman.score / 5.5) * 100));
  const distressSplitPct = (1.81 / 5.5) * 100;
  const safeSplitPct = (2.99 / 5.5) * 100;

  const piotroskiGroups: Array<'Profitability' | 'Leverage & Liquidity' | 'Operating Efficiency'> = [
    'Profitability',
    'Leverage & Liquidity',
    'Operating Efficiency',
  ];

  return (
    <section
      data-testid="accounting-forensics-card"
      className="bg-nv-canvas border border-nv-border rounded-lg p-4 space-y-4"
      aria-label={`Accounting Forensics for ${ticker}`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-nv-border">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-nv-ink font-display">
            Accounting Forensics &amp; Earnings Quality Engine
          </h3>
          <p className="text-[11px] text-nv-ink-subtle mt-0.5">
            Deterministic Beneish M-Score, Piotroski F-Score, Altman Z-Score &amp; Cash Conversion audit for {ticker}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-mono font-semibold ${
              profile.isEstimatedFallback
                ? 'bg-amber-500/12 text-amber-400 border-amber-500/35'
                : 'bg-sky-500/12 text-sky-400 border-sky-500/35'
            }`}
            title={
              profile.isEstimatedFallback
                ? 'Multi-year statement lines incomplete; heuristic estimates applied.'
                : 'Derived from multi-year audited financial statements.'
            }
          >
            {profile.isEstimatedFallback ? 'ESTIMATED FALLBACK' : 'AUDITED STATEMENTS'}
          </span>
          {profile.activeRedFlags.length === 0 ? (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] font-mono font-semibold bg-nv-positive/12 text-nv-positive border-nv-positive/35">
              <ShieldCheck className="w-3.5 h-3.5" />
              CLEAN AUDIT
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] font-mono font-semibold bg-nv-negative/12 text-nv-negative border-nv-negative/35">
              <ShieldAlert className="w-3.5 h-3.5" />
              {profile.activeRedFlags.length} ACTIVE FLAG{profile.activeRedFlags.length > 1 ? 'S' : ''}
            </span>
          )}
        </div>
      </div>

      {/* Top 3-Card Forensic Summary Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {/* Beneish M-Score */}
        <div className="bg-nv-surface border border-nv-border rounded-lg p-3 flex flex-col justify-between space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted">
              Beneish M-Score
            </span>
            <span
              data-testid="beneish-zone-badge"
              className={`px-1.5 py-0.5 rounded border text-[11px] font-mono font-bold whitespace-nowrap ${beneishTone.badge}`}
            >
              {beneish.zone}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span data-testid="beneish-score-val" className={`num text-2xl font-bold ${beneishTone.value}`}>
              {beneish.score.toFixed(2)}
            </span>
            <span className="num text-[11px] text-nv-ink-subtle">
              Cutoff &gt; -1.78
            </span>
          </div>
          <div className="flex items-center justify-between pt-1.5 border-t border-nv-border/80 text-[11px]">
            <span className="text-nv-ink-muted">
              {beneish.flaggedCount}/8 ratios elevated
            </span>
            <button
              type="button"
              data-testid="toggle-beneish-breakdown"
              onClick={() => setShowBeneishBreakdown((v) => !v)}
              className="inline-flex items-center gap-1 text-nv-accent hover:text-nv-accent font-medium cursor-pointer whitespace-nowrap"
            >
              <span>{showBeneishBreakdown ? 'Hide 8 Ratios' : '8 Variables'}</span>
              {showBeneishBreakdown ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Piotroski F-Score */}
        <div className="bg-nv-surface border border-nv-border rounded-lg p-3 flex flex-col justify-between space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted">
              Piotroski F-Score
            </span>
            <span className={`px-1.5 py-0.5 rounded border text-[11px] font-mono font-bold whitespace-nowrap ${piotroskiTone}`}>
              {resolvedPiotroskiScore === null
                ? 'Unavailable'
                : piotroski?.strengthLabel ??
                  (resolvedPiotroskiScore >= 7
                    ? 'Strong'
                    : resolvedPiotroskiScore >= 4
                    ? 'Moderate'
                    : 'Weak')}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span data-testid="piotroski-score-val" className="num text-2xl font-bold text-nv-ink">
              {resolvedPiotroskiScore !== null ? `F ${resolvedPiotroskiScore}/9` : '—'}
            </span>
            <span className="num text-[11px] text-nv-ink-muted">
              {piotroski && resolvedPiotroskiScore !== null
                ? `P:${profPassed}/4 · L:${levPassed}/3 · E:${effPassed}/2`
                : 'Awaiting 2Y statements'}
            </span>
          </div>
          <div className="grid grid-cols-9 gap-1 pt-1.5 border-t border-nv-border/80">
            {piotroski && resolvedPiotroskiScore !== null
              ? piotroski.signals.map((sig) => (
                  <div
                    key={sig.id}
                    title={`${sig.label}: ${sig.passed ? 'PASS' : 'FAIL'} (${sig.metricDetail})`}
                    className={`h-1.5 rounded-sm ${sig.passed ? 'bg-nv-positive' : 'bg-nv-border-strong'}`}
                  />
                ))
              : Array.from({ length: 9 }).map((_, idx) => (
                  <div key={idx} className="h-1.5 rounded-sm bg-nv-surface-2" />
                ))}
          </div>
        </div>

        {/* Altman Z-Score Distress Gauge */}
        <div className="bg-nv-surface border border-nv-border rounded-lg p-3 flex flex-col justify-between space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted">
              Altman Z-Score
            </span>
            <span
              data-testid="altman-zone-badge"
              className={`px-1.5 py-0.5 rounded border text-[11px] font-mono font-bold whitespace-nowrap ${altmanTone.badge}`}
            >
              {altman.label}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span data-testid="altman-score-val" className={`num text-2xl font-bold ${altmanTone.text}`}>
              {altman.score.toFixed(2)}
            </span>
            <span className="num text-[11px] text-nv-ink-subtle">
              Safe &gt; 2.99
            </span>
          </div>
          <div className="space-y-1 pt-1 border-t border-nv-border/80">
            <div className="relative h-2 rounded-full overflow-hidden flex bg-nv-surface-2">
              <div
                className="h-full bg-nv-negative/45"
                style={{ width: `${distressSplitPct}%` }}
                title="Distress Zone (< 1.81)"
              />
              <div
                className="h-full bg-nv-accent/45"
                style={{ width: `${safeSplitPct - distressSplitPct}%` }}
                title="Grey Zone (1.81 - 2.99)"
              />
              <div
                className="h-full bg-nv-positive/45 flex-1"
                title="Safe Zone (> 2.99)"
              />
              <div
                className={`absolute top-0 bottom-0 w-1 rounded-full ring-2 ring-nv-surface ${altmanTone.marker}`}
                style={{ left: `calc(${altmanPct}% - 2px)` }}
              />
            </div>
            <div className="flex items-center justify-between num text-[11px] text-nv-ink-subtle">
              <span>&lt;1.81 Distress</span>
              <span>1.81–2.99 Grey</span>
              <span>&gt;2.99 Safe</span>
            </div>
          </div>
        </div>
      </div>

      {/* Expandable Beneish 8-Variable Breakdown Table */}
      {showBeneishBreakdown && (
        <div
          data-testid="beneish-variables-table"
          className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden"
        >
          <div className="px-3 py-2 bg-nv-chrome border-b border-nv-border flex items-center justify-between text-[11px]">
            <span className="font-semibold uppercase tracking-wider text-nv-ink-2">
              Beneish M-Score 8-Variable Forensic Decomposition
            </span>
            <span className="num text-nv-ink-subtle">
              Clean ≤ -2.22 · Grey -2.22 to -1.78 · High Risk &gt; -1.78
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] border-collapse">
              <thead>
                <tr className="border-b border-nv-border text-[11px] uppercase text-nv-ink-subtle">
                  <th className="text-left px-3 py-1.5 font-medium">Ratio</th>
                  <th className="text-left px-2 py-1.5 font-medium">Definition</th>
                  <th className="text-right px-2 py-1.5 font-medium">Value</th>
                  <th className="text-right px-2 py-1.5 font-medium">Weight</th>
                  <th className="text-right px-2 py-1.5 font-medium">Contrib.</th>
                  <th className="text-right px-3 py-1.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/60">
                {beneish.variables.map((v) => (
                  <tr key={v.code} className={v.flagged ? 'bg-nv-negative/5' : ''}>
                    <td className="num px-3 py-1.5 font-bold text-nv-ink whitespace-nowrap">
                      {v.code}
                    </td>
                    <td className="px-2 py-1.5 text-nv-ink-2">
                      {v.label}{' '}
                      <span className="text-[11px] text-nv-ink-subtle">({v.benchmark})</span>
                    </td>
                    <td
                      className={`num text-right px-2 py-1.5 font-semibold whitespace-nowrap ${
                        v.flagged ? 'text-nv-negative' : 'text-nv-ink'
                      }`}
                    >
                      {v.value.toFixed(3)}
                    </td>
                    <td className="num text-right px-2 py-1.5 text-nv-ink-muted whitespace-nowrap">
                      {v.weight > 0 ? '+' : ''}
                      {v.weight.toFixed(3)}
                    </td>
                    <td className="num text-right px-2 py-1.5 text-nv-ink-2 whitespace-nowrap">
                      {v.contribution > 0 ? '+' : ''}
                      {v.contribution.toFixed(3)}
                    </td>
                    <td className="text-right px-3 py-1.5 whitespace-nowrap">
                      {v.flagged ? (
                        <span className="num text-[11px] font-semibold text-nv-negative">FLAGGED</span>
                      ) : (
                        <span className="num text-[11px] font-medium text-nv-positive">PASS</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Cash Conversion & Governance Checks (4-Tile Audit Grid) */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted">
            Cash Conversion &amp; Corporate Governance Checks
          </h4>
          <span className="num text-[11px] text-nv-ink-subtle">
            Thresholds: CFO/EBITDA ≥70% · Recv Δ ≤+15d · Cont. Liab ≤20% · Pledge ≤15%
          </span>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          {[
            {
              label: '3Y Cum. CFO / EBITDA',
              value: `${cashGovernance.cfoToEbitda3yPct.toFixed(1)}%`,
              sub: cashGovernance.cfoFlagged ? 'Below 70% cash floor' : 'Cash-backed earnings',
              flagged: cashGovernance.cfoFlagged,
            },
            {
              label: 'Receivable Days YoY Δ',
              value: `${cashGovernance.receivableDaysDelta >= 0 ? '+' : ''}${cashGovernance.receivableDaysDelta.toFixed(0)}d`,
              sub: `${cashGovernance.receivableDaysPrior}d → ${cashGovernance.receivableDaysCurrent}d`,
              flagged: cashGovernance.receivableFlagged,
            },
            {
              label: 'Contingent Liab / NW',
              value: `${cashGovernance.contingentLiabilitiesPctNetWorth.toFixed(1)}%`,
              sub: cashGovernance.contingentFlagged ? 'Above 20% audit watch' : 'Within prudent limits',
              flagged: cashGovernance.contingentFlagged,
            },
            {
              label: 'Promoter Pledge %',
              value: `${cashGovernance.promoterPledgePct.toFixed(1)}%`,
              sub: cashGovernance.pledgeFlagged ? 'Breaches 15% governance cap' : 'Low / nil encumbrance',
              flagged: cashGovernance.pledgeFlagged,
            },
          ].map((tile) => (
            <div
              key={tile.label}
              className={`rounded-md p-2.5 border ${
                tile.flagged
                  ? 'bg-nv-negative/8 border-nv-negative/35'
                  : 'bg-nv-surface border-nv-border'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] text-nv-ink-muted truncate">{tile.label}</span>
                {tile.flagged ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-nv-negative shrink-0" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 text-nv-positive shrink-0" />
                )}
              </div>
              <div
                className={`num text-sm font-bold mt-1 ${
                  tile.flagged ? 'text-nv-negative' : 'text-nv-ink'
                }`}
              >
                {tile.value}
              </div>
              <div className="text-[11px] text-nv-ink-subtle mt-0.5 truncate">{tile.sub}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Piotroski 9-Signal Checklist */}
      {piotroski && resolvedPiotroskiScore !== null && (
        <div className="bg-nv-surface border border-nv-border rounded-lg p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <h4 className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-2">
              Piotroski 9-Signal Fundamental Strength Checklist
            </h4>
            <span className="num text-[11px] font-bold text-nv-accent">
              F {resolvedPiotroskiScore}/9 Passed
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {piotroskiGroups.map((group) => {
              const items = piotroski.signals.filter((s) => s.group === group);
              const passedCount = items.filter((s) => s.passed).length;
              return (
                <div key={group} className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] pb-1 border-b border-nv-border">
                    <span className="font-semibold text-nv-ink-muted">{group}</span>
                    <span className="num text-nv-ink-2">
                      {passedCount}/{items.length}
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {items.map((sig) => (
                      <div key={sig.id} className="flex items-start gap-1.5 text-[11px]">
                        {sig.passed ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-nv-positive shrink-0 mt-0.5" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 text-nv-negative/85 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <div className={sig.passed ? 'text-nv-ink' : 'text-nv-ink-muted'}>
                            {sig.label}
                          </div>
                          <div className="num text-[11px] text-nv-ink-subtle">{sig.metricDetail}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};
