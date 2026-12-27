import React, { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';

interface TrackRow {
  id: string;
  label: string;
  totalTrades: number;
  tradingDays: number;
  winRatePct: number;
  profitFactor: number;
  totalCompoundedPct: number;
  maxDrawdownPct: number;
  touchT1Pct: number;
}

export const PublicTrackRecordSection: React.FC = () => {
  const [tracks, setTracks] = useState<TrackRow[]>([]);
  const [disclaimer, setDisclaimer] = useState<string>('');

  useEffect(() => {
    let active = true;
    fetch('/api/public/track-record')
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { ok?: boolean; tracks?: TrackRow[]; disclaimer?: string } | null) => {
        if (!active || !j?.ok) return;
        setTracks((j.tracks ?? []).filter((t) => t.totalTrades > 0));
        if (j.disclaimer) setDisclaimer(j.disclaimer);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (tracks.length === 0) return null;

  return (
    <section
      id="track-record"
      className="max-w-[1320px] mx-auto px-6 md:px-14 py-14 md:py-20 space-y-6 border-t border-[#4F4F58]/20"
    >
      <div className="space-y-2 max-w-2xl">
        <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#F05C00]">
          <ShieldCheck className="w-3.5 h-3.5" />
          Live Warehouse Scorecard · Net of Costs
        </div>
        <h2 className="nl-editorial text-[34px] md:text-[44px] leading-[1.08] text-[#1C1C1E]">
          Proof over promises.
        </h2>
        <p className="text-[14.5px] text-[#6C6964]">
          Auditable paper-trade metrics computed directly from our verified local warehouse bars — zero hindsight leakage.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {tracks.map((tr) => (
          <div
            key={tr.id}
            className="rounded-2xl border border-[#4F4F58]/25 bg-white/65 p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[14px] font-bold text-[#1C1C1E]">{tr.label}</span>
              <span className="text-[11px] font-mono text-[#6C6964]">
                {tr.totalTrades} trades · {tr.tradingDays}d
              </span>
            </div>
            <div className="grid grid-cols-4 gap-2 text-center font-mono">
              {[
                { label: 'Win Rate', val: `${tr.winRatePct.toFixed(1)}%` },
                { label: 'Profit Factor', val: tr.profitFactor.toFixed(2) },
                { label: 'Comp. Return', val: `${tr.totalCompoundedPct >= 0 ? '+' : ''}${tr.totalCompoundedPct.toFixed(1)}%` },
                { label: 'Max DD', val: `${tr.maxDrawdownPct.toFixed(1)}%` },
              ].map((m) => (
                <div key={m.label} className="rounded-xl bg-[#F8F3E7] border border-[#4F4F58]/15 py-2.5 px-1">
                  <div className="text-[9.5px] uppercase text-[#6C6964]">{m.label}</div>
                  <div className="text-[15px] font-extrabold text-[#1C1C1E] mt-0.5">{m.val}</div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      <p className="text-[11px] text-[#6C6964]">{disclaimer}</p>
    </section>
  );
};
