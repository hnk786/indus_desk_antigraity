import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  RefreshCw,
  Search,
  ShieldAlert,
  TrendingDown,
} from 'lucide-react';
import { BRAND } from '../../../shared/brand';
import { useUiComplexity } from '../../hooks/useUiComplexity';
import { CalmZonePanel } from './CalmZonePanel';
import type { IvScannerRow, VrpCurveBucket } from '../../../server/services/ivScannerService';
import type {
  CreditSpreadBlueprint,
  DteBucketRow,
  SellerVerdict,
  ShortSlSweepRow,
  VrpRegime,
} from '../../../server/engines/ivScannerEngine';
import { TONE_CLASSES } from '../../utils/setupDisplayLabels';
import {
  compareNullable,
  SortableTh,
  toggleSort,
  type SortDir,
  type SortState,
} from '../ui/SortableTh';

interface ThetaDeskViewProps {
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string, preset?: string) => void;
}

type ScannerSortKey =
  | 'ticker'
  | 'latestDte'
  | 'currentIvPct'
  | 'ivpPct'
  | 'hv20Pct'
  | 'vrpPct'
  | 'sellerWinRatePct'
  | 'avgFullDayDecayPct'
  | 'heat30PlusPct'
  | 'verdict';

interface SymbolDetailPayload {
  ticker: string;
  row: IvScannerRow;
  blueprint: CreditSpreadBlueprint;
  history: Array<{
    dateIst: string;
    dte: number;
    optType: 'CE' | 'PE';
    strike: number;
    approxIvPct: number;
    closingIvPct: number;
    hv20Pct: number;
    vrpPct: number;
    sellerFullDayPct: number;
    maxHeatFullDayPct: number;
  }>;
}

const REGIME_STYLE: Record<VrpRegime, string> = {
  VERY_RICH: TONE_CLASSES.bull,
  RICH: TONE_CLASSES.tailwind,
  FAIR: TONE_CLASSES.caution,
  CHEAP: TONE_CLASSES.bear,
};

const VERDICT_STYLE: Record<SellerVerdict, string> = {
  SELL_CANDIDATE: TONE_CLASSES.bull,
  SPREAD_ONLY: TONE_CLASSES.apex,
  WATCH: TONE_CLASSES.neutral,
  AVOID: TONE_CLASSES.bear,
};

const VERDICT_PLAIN_LABEL: Record<SellerVerdict, string> = {
  SELL_CANDIDATE: 'Sell Spread ✓',
  SPREAD_ONLY: 'Hedged Only',
  WATCH: 'Wait / Watch',
  AVOID: 'Skip — Cheap',
};

const IvSparkline: React.FC<{ values: number[]; delta: number }> = ({ values, delta }) => {
  if (!values || values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const w = 52;
  const h = 16;
  const pts = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * w;
      const y = h - 2 - ((v - min) / span) * (h - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const stroke =
    delta < -0.3
      ? 'stroke-emerald-600 dark:stroke-emerald-400'
      : delta > 0.3
      ? 'stroke-rose-600 dark:stroke-rose-400'
      : 'stroke-slate-500 dark:stroke-slate-400';

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="inline-block shrink-0" aria-hidden="true">
      <polyline fill="none" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" points={pts} className={stroke} />
    </svg>
  );
};

export const ThetaDeskView: React.FC<ThetaDeskViewProps> = ({
  onInspectStock,
  onOpenChart,
}) => {
  const { isPro } = useUiComplexity();
  const [subTab, setSubTab] = useState<'SCANNER' | 'CALM_ZONE' | 'CURVE' | 'SWEEP'>('SCANNER');
  const [sourceMode, setSourceMode] = useState<'BROKER_ONLY' | 'ALL' | 'MISSING'>('BROKER_ONLY');
  const [regimeFilter, setRegimeFilter] = useState<VrpRegime | 'ALL'>('ALL');
  const [verdictFilter, setVerdictFilter] = useState<SellerVerdict | 'ALL'>('ALL');
  const [dteFilter, setDteFilter] = useState<'ALL' | 'GT7' | 'GT10' | 'LTE7'>('ALL');
  const [minIvpFilter, setMinIvpFilter] = useState<'ALL' | '50' | '70' | '80'>('ALL');
  const [optTypeFilter, setOptTypeFilter] = useState<'ALL' | 'CE' | 'PE'>('ALL');
  const [minObs, setMinObs] = useState<number>(1);
  const [search, setSearch] = useState<string>('');
  const [sort, setSort] = useState<SortState<ScannerSortKey>>({ key: 'vrpPct', dir: 'desc' });

  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [detailByTicker, setDetailByTicker] = useState<Record<string, SymbolDetailPayload>>({});
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [copiedTicker, setCopiedTicker] = useState<string | null>(null);

  const [minVrpSweep, setMinVrpSweep] = useState<'ALL' | '5' | '12'>('12');
  const [minDteSweep, setMinDteSweep] = useState<'ALL' | '8' | '11'>('ALL');
  const [includeCosts, setIncludeCosts] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(false);
  const [brokerIvStatus, setBrokerIvStatus] = useState<{
    totalRows: number;
    uniqueTickers: number;
    latestDateIst: string | null;
    tokenReady: boolean;
    inFlight: boolean;
  } | null>(null);
  const [brokerIvBusy, setBrokerIvBusy] = useState<boolean>(false);
  const [brokerIvMsg, setBrokerIvMsg] = useState<string | null>(null);

  const [scanData, setScanData] = useState<{
    elapsedMs: number;
    totalObservations: number;
    totalSymbols: number;
    summary: {
      veryRichCount: number;
      richCount: number;
      fairCount: number;
      cheapCount: number;
      sellCandidates: number;
      brokerVerifiedCount?: number;
      brokerIvpReadyCount?: number;
      brokerIvpMinDays?: number;
    };
    rows: IvScannerRow[];
  } | null>(null);

  const [curveData, setCurveData] = useState<{
    elapsedMs: number;
    totalObservations: number;
    buckets: VrpCurveBucket[];
    dteBuckets: DteBucketRow[];
  } | null>(null);

  const [sweepData, setSweepData] = useState<{
    elapsedMs: number;
    totalObservations: number;
    bestSlLabel: string;
    costPct: number;
    includeCosts: boolean;
    rows: ShortSlSweepRow[];
  } | null>(null);

  const onSort = useCallback((key: ScannerSortKey, defaultDir: SortDir = 'desc') => {
    setSort((prev) => toggleSort(prev, key, defaultDir));
  }, []);

  const loadScanner = useCallback(
    async (refresh = false) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams({
          regime: regimeFilter,
          verdict: verdictFilter,
          sourceMode,
          minObs: String(minObs),
          optType: optTypeFilter,
          search,
          refresh: refresh ? 'true' : 'false',
        });
        if (dteFilter === 'GT7') qs.set('minDte', '8');
        else if (dteFilter === 'GT10') qs.set('minDte', '11');
        else if (dteFilter === 'LTE7') qs.set('maxDte', '7');
        if (minIvpFilter !== 'ALL') qs.set('minIvp', minIvpFilter);

        const res = await fetch(`/api/theta/iv-scanner?${qs.toString()}`);
        const json = await res.json();
        if (json.ok) setScanData(json);
        fetch('/api/theta/broker-iv/status')
          .then((r) => r.json())
          .then((j) => {
            if (j?.ok && j.status) setBrokerIvStatus(j.status);
          })
          .catch(() => {});
      } finally {
        setLoading(false);
      }
    },
    [regimeFilter, verdictFilter, sourceMode, dteFilter, minIvpFilter, optTypeFilter, minObs, search]
  );

  const captureBrokerIv = async () => {
    setBrokerIvBusy(true);
    setBrokerIvMsg(null);
    try {
      const res = await fetch('/api/theta/broker-iv/snapshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxTickers: 220 }),
      });
      const json = await res.json();
      if (json.status) setBrokerIvStatus(json.status);
      if (json.ok) {
        setBrokerIvMsg(
          `Saved ${json.saved}/${json.attempted} broker IV snapshot(s)${json.cooldownHit ? ' (paused on 429 cooldown)' : ''}.`
        );
        await loadScanner(true);
      } else {
        setBrokerIvMsg(json.error || 'Connect Upstox in Broker Settings to capture real broker IV.');
      }
    } finally {
      setBrokerIvBusy(false);
    }
  };

  const loadCurve = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/theta/vrp-curve');
      const json = await res.json();
      if (json.ok) setCurveData(json);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadSweep = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        minVrp: minVrpSweep,
        minDte: minDteSweep,
        includeCosts: includeCosts ? 'true' : 'false',
        costPct: '0.5',
      });
      const res = await fetch(`/api/theta/short-sl-sweep?${qs.toString()}`);
      const json = await res.json();
      if (json.ok) setSweepData(json);
    } finally {
      setLoading(false);
    }
  }, [minVrpSweep, minDteSweep, includeCosts]);

  const toggleSpreadDetail = useCallback(
    async (ticker: string) => {
      if (expandedTicker === ticker) {
        setExpandedTicker(null);
        return;
      }
      setExpandedTicker(ticker);
      if (detailByTicker[ticker]) return;
      setDetailLoading(true);
      try {
        const res = await fetch(`/api/theta/symbol-detail?ticker=${encodeURIComponent(ticker)}`);
        const json = await res.json();
        if (json.ok) {
          setDetailByTicker((prev) => ({ ...prev, [ticker]: json }));
        }
      } finally {
        setDetailLoading(false);
      }
    },
    [expandedTicker, detailByTicker]
  );

  useEffect(() => {
    if (subTab === 'SCANNER') void loadScanner(false);
    else if (subTab === 'CURVE') void loadCurve();
    else void loadSweep();
  }, [subTab, loadScanner, loadCurve, loadSweep]);

  const sortedRows = useMemo(() => {
    const list = [...(scanData?.rows ?? [])];
    list.sort((a, b) => compareNullable(a[sort.key], b[sort.key], sort.dir));
    return list;
  }, [scanData?.rows, sort]);

  const exportCsv = () => {
    const headers = [
      'Ticker',
      'Obs',
      'Spot',
      'Strike',
      'Type',
      'Expiry',
      'DTE',
      'CurrentIV',
      'IVP',
      'IVRank',
      'IVTrendDelta',
      'HV20',
      'VRP',
      'Wing2Strike',
      'SellerWinPct',
      'AvgDayDecayPct',
      'Heat30PlusPct',
      'Verdict',
    ];
    const lines = sortedRows.map((r) =>
      [
        r.ticker,
        r.obsCount,
        r.latestSpot,
        r.latestStrike,
        r.latestOptType,
        r.latestExpiry,
        r.latestDte,
        r.currentIvPct,
        r.ivpPct,
        r.ivRankPct,
        r.ivTrendDeltaPct,
        r.hv20Pct,
        r.vrpPct,
        r.suggestedWingStrike,
        r.sellerWinRatePct,
        r.avgFullDayDecayPct,
        r.heat30PlusPct,
        r.verdict,
      ].join(',')
    );
    const blob = new Blob([[headers.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vectoredge_theta_scanner_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-2">
      {/* Compact single-row header + sub-tabs */}
      <div className="rounded-lg border border-nv-border bg-nv-surface px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <TrendingDown className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <h2 className="text-xs font-bold text-nv-ink whitespace-nowrap">
            {BRAND.engines.thetaDesk.name}
          </h2>
          <span className="hidden sm:inline px-1.5 py-0.5 rounded border text-[9.5px] font-mono font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35 whitespace-nowrap">
            BROKER IV · VRP
          </span>
          <span
            className="hidden md:inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[9.5px] font-mono bg-amber-500/10 text-amber-800 dark:text-amber-200 border-amber-600/35 cursor-help whitespace-nowrap"
            title="Short options carry unlimited tail risk when naked. Click Spread on any row for a defined-risk credit spread blueprint (2-step default wing, 3-step alt) and avoid 0–7 DTE gamma traps."
          >
            <ShieldAlert className="w-3 h-3 shrink-0" />
            Defined-risk only
          </span>
        </div>

        <div className="flex items-center gap-1 flex-wrap">
          {(
            (isPro
              ? [
                  { id: 'SCANNER', label: 'IV & VRP', icon: Activity },
                  { id: 'CALM_ZONE', label: 'Calm Zone', icon: ShieldAlert },
                  { id: 'CURVE', label: 'VRP Curves', icon: BarChart3 },
                  { id: 'SWEEP', label: 'SL Sweep', icon: ShieldAlert },
                ]
              : [
                  { id: 'SCANNER', label: 'Broker IV & Richness', icon: Activity },
                  { id: 'CALM_ZONE', label: 'Calm Zone', icon: ShieldAlert },
                ]) as Array<{
              id: 'SCANNER' | 'CALM_ZONE' | 'CURVE' | 'SWEEP';
              label: string;
              icon: React.FC<{ className?: string }>;
            }>
          ).map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-bold border cursor-pointer transition-colors ${
                  active
                    ? 'bg-emerald-600 dark:bg-emerald-500 text-white border-emerald-600'
                    : 'bg-nv-canvas text-nv-ink-2 border-nv-border hover:text-nv-ink'
                }`}
              >
                <Icon className="w-3 h-3" />
                {tab.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => {
              if (subTab === 'SCANNER') void loadScanner(true);
              else if (subTab === 'CURVE') void loadCurve();
              else void loadSweep();
            }}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] border border-nv-border bg-nv-canvas text-nv-ink-2 hover:text-nv-ink cursor-pointer"
            aria-label="Refresh Theta Desk"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* TAB 1: IV & VRP Scanner */}
      {subTab === 'SCANNER' && (
        <div className="space-y-1.5">
          {scanData && (
            <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono">
              {[
                { label: 'Obs', val: scanData.totalObservations.toLocaleString(), tone: TONE_CLASSES.neutral },
                { label: 'Very Rich ≥12%', val: scanData.summary.veryRichCount, tone: TONE_CLASSES.bull },
                { label: 'Sell', val: scanData.summary.sellCandidates, tone: TONE_CLASSES.bull },
                { label: 'Rich 5–12%', val: scanData.summary.richCount, tone: TONE_CLASSES.tailwind },
                { label: 'Cheap <0%', val: scanData.summary.cheapCount, tone: TONE_CLASSES.bear },
              ].map((k) => (
                <span key={k.label} className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border ${k.tone}`}>
                  <span className="uppercase opacity-80">{k.label}</span>
                  <strong className="tabular-nums">{k.val}</strong>
                </span>
              ))}
            </div>
          )}

          {/* Filters */}
          <div className="rounded-lg border border-nv-border bg-nv-surface px-2 py-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ticker..."
                className="pl-7 pr-2.5 py-1 rounded-md border border-nv-border bg-nv-canvas text-nv-ink text-xs w-32"
              />
            </div>

            {(['ALL', 'VERY_RICH', 'RICH', 'FAIR', 'CHEAP'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRegimeFilter(r)}
                className={`px-2 py-1 rounded-md border font-semibold cursor-pointer ${
                  regimeFilter === r
                    ? 'bg-emerald-600 dark:bg-emerald-500 text-white border-emerald-600'
                    : 'bg-nv-canvas text-nv-ink-2 border-nv-border'
                }`}
              >
                {r === 'ALL' ? 'All VRP' : r.replace('_', ' ')}
              </button>
            ))}

            <select
              aria-label="Filter by Verdict"
              value={verdictFilter}
              onChange={(e) => setVerdictFilter(e.target.value as SellerVerdict | 'ALL')}
              className="px-2 py-1 rounded-md border border-nv-border bg-nv-canvas text-nv-ink font-mono cursor-pointer"
            >
              <option value="ALL">All Verdicts</option>
              <option value="SELL_CANDIDATE">Sell Candidate</option>
              <option value="SPREAD_ONLY">Spread Only</option>
              <option value="WATCH">Watch</option>
              <option value="AVOID">Avoid</option>
            </select>

            <select
              aria-label="Filter by DTE"
              value={dteFilter}
              onChange={(e) => setDteFilter(e.target.value as 'ALL' | 'GT7' | 'GT10' | 'LTE7')}
              className="px-2 py-1 rounded-md border border-nv-border bg-nv-canvas text-nv-ink font-mono cursor-pointer"
            >
              <option value="ALL">All DTE</option>
              <option value="GT7">&gt; 7 DTE (Safe)</option>
              <option value="GT10">&gt; 10 DTE</option>
              <option value="LTE7">≤ 7 DTE (Gamma)</option>
            </select>

            <select
              aria-label="Filter by Min IVP"
              value={minIvpFilter}
              onChange={(e) => setMinIvpFilter(e.target.value as 'ALL' | '50' | '70' | '80')}
              className="px-2 py-1 rounded-md border border-nv-border bg-nv-canvas text-nv-ink font-mono cursor-pointer"
            >
              <option value="ALL">All IVP</option>
              <option value="50">IVP ≥ 50%</option>
              <option value="70">IVP ≥ 70%</option>
              <option value="80">IVP ≥ 80%</option>
            </select>

            <select
              aria-label="Filter by Option Type"
              value={optTypeFilter}
              onChange={(e) => setOptTypeFilter(e.target.value as 'ALL' | 'CE' | 'PE')}
              className="px-2 py-1 rounded-md border border-nv-border bg-nv-canvas text-nv-ink font-mono cursor-pointer"
            >
              <option value="ALL">CE &amp; PE</option>
              <option value="CE">CE Only</option>
              <option value="PE">PE Only</option>
            </select>

            <select
              aria-label="Minimum observations"
              value={minObs}
              onChange={(e) => setMinObs(Number(e.target.value))}
              className="px-2 py-1 rounded-md border border-nv-border bg-nv-canvas text-nv-ink font-mono cursor-pointer"
            >
              <option value={1}>Min 1d</option>
              <option value={3}>Min 3d</option>
              <option value={5}>Min 5d</option>
              <option value={10}>Min 10d</option>
            </select>

            <button
              type="button"
              onClick={exportCsv}
              disabled={sortedRows.length === 0}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-nv-border bg-nv-canvas text-nv-ink-2 hover:text-nv-ink cursor-pointer disabled:opacity-40"
              title="Export filtered rows to CSV"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>

            <button
              type="button"
              disabled={brokerIvBusy || brokerIvStatus?.inFlight}
              onClick={() => void captureBrokerIv()}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-sky-600/35 bg-sky-500/10 text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 font-semibold cursor-pointer disabled:opacity-40"
              title="Rate-limited capture of real Broker IV (Upstox/Dhan/Fyers) across all ~200+ F&O tickers"
            >
              <RefreshCw className={`w-3 h-3 ${brokerIvBusy ? 'animate-spin' : ''}`} />
              Capture All F&amp;O IV
              {brokerIvStatus && brokerIvStatus.uniqueTickers > 0
                ? ` (${brokerIvStatus.uniqueTickers})`
                : ''}
            </button>

            <div className="inline-flex items-center rounded-md border border-nv-border bg-nv-canvas p-0.5 text-[10.5px] font-mono">
              {(
                [
                  {
                    id: 'BROKER_ONLY',
                    label: `Broker IV (${scanData?.summary.brokerVerifiedCount ?? 0})`,
                  },
                  { id: 'ALL', label: `All (${scanData?.totalSymbols ?? 0})` },
                  { id: 'MISSING', label: 'BS Est.' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSourceMode(m.id)}
                  className={`px-2 py-0.5 rounded cursor-pointer font-semibold ${
                    sourceMode === m.id
                      ? 'bg-sky-600 text-white'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {scanData && (
              <span className="ml-auto font-mono text-nv-ink-muted">
                {sortedRows.length} stocks · {scanData.elapsedMs}ms
              </span>
            )}
          </div>

          {brokerIvMsg && (
            <div className="rounded-lg border border-sky-600/30 bg-sky-500/10 px-3 py-1.5 text-[11px] font-mono text-sky-800 dark:text-sky-200">
              {brokerIvMsg}
            </div>
          )}

          {/* Scanner Table */}
          <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead className="bg-nv-canvas text-[10px] border-b border-nv-border">
                <tr>
                  <SortableTh label="Ticker" sortKey="ticker" sort={sort} onSort={onSort} defaultDir="asc" className="px-3" />
                  <SortableTh label="ATM / DTE" sortKey="latestDte" sort={sort} onSort={onSort} defaultDir="desc" />
                  <SortableTh label="Broker IV / Skew" sortKey="currentIvPct" sort={sort} onSort={onSort} align="right" />
                  <SortableTh label="Broker IVP" sortKey="ivpPct" sort={sort} onSort={onSort} align="right" />
                  <SortableTh label="HV20" sortKey="hv20Pct" sort={sort} onSort={onSort} align="right" />
                  <SortableTh label="VRP (IV−HV)" sortKey="vrpPct" sort={sort} onSort={onSort} align="right" />
                  <SortableTh label="Win%" sortKey="sellerWinRatePct" sort={sort} onSort={onSort} align="right" />
                  <SortableTh label="Avg Day" sortKey="avgFullDayDecayPct" sort={sort} onSort={onSort} align="right" />
                  <SortableTh label="+30% Heat" sortKey="heat30PlusPct" sort={sort} onSort={onSort} align="right" />
                  <SortableTh label="Verdict" sortKey="verdict" sort={sort} onSort={onSort} defaultDir="asc" />
                  <th className="px-3 py-2 text-right uppercase text-nv-ink-muted">Actions</th>
                </tr>
              </thead>
              <tbody>
                {sortedRows.slice(0, 300).map((row) => {
                  const isOpen = expandedTicker === row.ticker;
                  const detail = detailByTicker[row.ticker];
                  return (
                    <React.Fragment key={row.ticker}>
                      <tr className={`border-b border-nv-border/50 hover:bg-nv-surface-hover/50 ${isOpen ? 'bg-indigo-500/5' : ''}`}>
                        <td className="px-3 py-2">
                          <button
                            type="button"
                            onClick={() => onInspectStock(row.ticker)}
                            className="font-bold text-nv-ink hover:underline cursor-pointer"
                          >
                            {row.ticker}
                          </button>
                          <div className="text-[10px] text-nv-ink-subtle font-mono">
                            n={row.obsCount}d · ₹{row.latestSpot.toFixed(1)}
                          </div>
                        </td>
                        <td className="px-2 py-2 font-mono text-nv-ink-2">
                          {row.latestStrike} {row.latestOptType}{' '}
                          <span className="text-[9.5px] text-nv-ink-subtle">→ wing {row.suggestedWingStrike}</span>
                          <div
                            className={`text-[10px] ${
                              row.latestDte <= 7
                                ? 'text-rose-700 dark:text-rose-300 font-bold'
                                : 'text-nv-ink-subtle'
                            }`}
                          >
                            {row.latestDte} DTE ({row.latestExpiry})
                          </div>
                        </td>
                        <td
                          className="px-2 py-2 text-right font-mono"
                          title={
                            row.ivSource === 'BROKER'
                              ? `Real ${row.brokerIvSourceBadge ?? 'BRK'} ATM IV (${row.brokerIvDateIst ?? ''}, n=${row.brokerIvObsCount ?? 1}d) · BS est: ${row.currentIvPct.toFixed(1)}% (diff ${row.ivDiffFromBsPct != null ? `${row.ivDiffFromBsPct >= 0 ? '+' : ''}${row.ivDiffFromBsPct.toFixed(1)}%` : '—'})${row.brokerIvPcrOi != null ? ` · PCR ${row.brokerIvPcrOi}` : ''}`
                              : 'Black-Scholes estimate (no fresh Broker IV snapshot — SELL blocked)'
                          }
                        >
                          <div className="inline-flex items-center gap-1.5 justify-end">
                            {row.ivSource === 'BROKER' ? (
                              <>
                                <span className="px-1 rounded text-[9px] font-bold border border-emerald-600/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                                  {row.brokerIvSourceBadge ?? 'BRK'}
                                </span>
                                <span className="font-bold text-nv-ink">
                                  {row.brokerIvPct?.toFixed(1)}%
                                </span>
                              </>
                            ) : (
                              <>
                                <span className="px-1 rounded text-[9px] font-bold border border-amber-600/35 bg-amber-500/10 text-amber-700 dark:text-amber-300">
                                  EST
                                </span>
                                <span className="font-semibold text-nv-ink-muted">
                                  {row.currentIvPct.toFixed(1)}%
                                </span>
                              </>
                            )}
                          </div>
                          <div className="text-[9.5px] flex items-center justify-end gap-1.5 text-nv-ink-subtle">
                            {row.ivSource === 'BROKER' && row.brokerIvSkewPct != null ? (
                              <span>
                                Skew {row.brokerIvSkewPct >= 0 ? '+' : ''}
                                {row.brokerIvSkewPct.toFixed(1)}%
                              </span>
                            ) : (
                              <span>
                                {row.ivLowPct.toFixed(0)}–{row.ivHighPct.toFixed(0)}%
                              </span>
                            )}
                            {row.ivSource === 'BROKER' && row.ivDiffFromBsPct != null && Math.abs(row.ivDiffFromBsPct) >= 3 && (
                              <span className="text-amber-700 dark:text-amber-300">
                                BS {row.ivDiffFromBsPct > 0 ? '+' : ''}
                                {row.ivDiffFromBsPct.toFixed(0)}%
                              </span>
                            )}
                          </div>
                        </td>
                        <td
                          className="px-2 py-2 text-right font-mono"
                          title={
                            row.brokerIvpReady && row.brokerIvpPct != null
                              ? `Broker IVP across ${row.brokerIvObsCount}d · IV Rank: ${row.brokerIvRankPct?.toFixed(0) ?? '—'}% (${row.brokerIvLowPct?.toFixed(1)}–${row.brokerIvHighPct?.toFixed(1)}%)`
                              : `Building Broker IVP history (${row.brokerIvObsCount ?? 0}/10 trading days collected)`
                          }
                        >
                          {row.brokerIvpReady && row.brokerIvpPct != null ? (
                            <span
                              className={`px-1.5 py-0.5 rounded border font-bold ${
                                row.brokerIvpPct >= 80
                                  ? TONE_CLASSES.bull
                                  : row.brokerIvpPct >= 50
                                  ? TONE_CLASSES.tailwind
                                  : row.brokerIvpPct >= 25
                                  ? TONE_CLASSES.caution
                                  : TONE_CLASSES.bear
                              }`}
                            >
                              {row.brokerIvpPct.toFixed(0)}%
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded border border-nv-border bg-nv-canvas text-[9.5px] text-nv-ink-muted">
                              n={row.brokerIvObsCount ?? 0}/10d
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-2 text-right font-mono text-nv-ink-muted">
                          {row.hv20Pct.toFixed(1)}%
                        </td>
                        <td className="px-2 py-2 text-right font-mono">
                          <span className={`px-1.5 py-0.5 rounded border font-bold ${REGIME_STYLE[row.vrpRegime]}`}>
                            {row.vrpPct > 0 ? '+' : ''}
                            {row.vrpPct.toFixed(1)}%
                          </span>
                        </td>
                        <td className="px-2 py-2 text-right font-mono font-bold text-nv-ink">
                          {row.sellerWinRatePct.toFixed(0)}%
                        </td>
                        <td
                          className={`px-2 py-2 text-right font-mono font-bold ${
                            row.avgFullDayDecayPct >= 0
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : 'text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {row.avgFullDayDecayPct > 0 ? '+' : ''}
                          {row.avgFullDayDecayPct.toFixed(2)}%
                        </td>
                        <td
                          className={`px-2 py-2 text-right font-mono ${
                            row.heat30PlusPct >= 30
                              ? 'text-rose-700 dark:text-rose-300 font-bold'
                              : 'text-nv-ink-muted'
                          }`}
                        >
                          {row.heat30PlusPct.toFixed(0)}%
                        </td>
                        <td className="px-2 py-2" title={row.verdictReason}>
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] font-bold font-mono whitespace-nowrap ${VERDICT_STYLE[row.verdict]}`}
                          >
                            {VERDICT_PLAIN_LABEL[row.verdict]}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void toggleSpreadDetail(row.ticker)}
                              className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded border text-[10px] font-bold cursor-pointer ${
                                isOpen
                                  ? 'border-indigo-600 bg-indigo-600 text-white'
                                  : 'border-indigo-600/35 bg-indigo-500/10 text-indigo-700 dark:text-indigo-200'
                              }`}
                            >
                              Spread
                              {isOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenChart?.(row.ticker)}
                              className="px-2 py-0.5 rounded border border-nv-border bg-nv-canvas text-[10px] text-nv-ink-2 hover:text-nv-ink cursor-pointer"
                            >
                              Chart
                            </button>
                          </div>
                        </td>
                      </tr>

                      {/* Expandable Credit Spread Blueprint & History Drawer */}
                      {isOpen && (
                        <tr className="border-b border-nv-border bg-nv-canvas/80">
                          <td colSpan={11} className="p-3">
                            {detailLoading && !detail ? (
                              <div className="text-xs text-nv-ink-muted font-mono">Loading Credit Spread Blueprint...</div>
                            ) : detail ? (
                              <div className="grid lg:grid-cols-5 gap-3">
                                {/* Blueprint Card */}
                                <div className="lg:col-span-2 rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-bold text-nv-ink text-xs">
                                      {detail.blueprint.strategyLabel}
                                    </span>
                                    <span
                                      className={`px-1.5 py-0.5 rounded border text-[9.5px] font-mono font-bold ${
                                        detail.blueprint.dteSafe ? TONE_CLASSES.bull : TONE_CLASSES.bear
                                      }`}
                                    >
                                      {detail.blueprint.dte} DTE {detail.blueprint.dteSafe ? 'SAFE' : 'GAMMA WEEK'}
                                    </span>
                                  </div>

                                  <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                                    <div className="rounded border border-rose-600/30 bg-rose-500/10 p-2">
                                      <div className="text-[9.5px] uppercase text-rose-700 dark:text-rose-300 font-bold">SELL (Short Leg)</div>
                                      <div className="font-bold text-nv-ink mt-0.5">
                                        {detail.blueprint.shortStrike} {detail.blueprint.optType}
                                      </div>
                                    </div>
                                    <div className="rounded border border-emerald-600/30 bg-emerald-500/10 p-2">
                                      <div className="text-[9.5px] uppercase text-emerald-700 dark:text-emerald-300 font-bold">BUY (Hedge Wing · 2-step)</div>
                                      <div className="font-bold text-nv-ink mt-0.5">
                                        {detail.blueprint.wing2Strike} {detail.blueprint.optType}
                                      </div>
                                      <div className="text-[9.5px] text-nv-ink-muted">
                                        3-step alt: {detail.blueprint.wing3Strike} {detail.blueprint.optType}
                                      </div>
                                    </div>
                                  </div>

                                  <div className="text-[10.5px] font-mono text-nv-ink-muted">
                                    Short SL: <strong className="text-nv-ink">+{detail.blueprint.shortSlPct}%</strong> · Step: ₹{detail.blueprint.strikeStep} · IV Rank: <strong className="text-nv-ink">{detail.row.ivRankPct.toFixed(0)}%</strong> · IV/HV: <strong className="text-nv-ink">{detail.row.ivHvRatio.toFixed(2)}×</strong>
                                  </div>

                                  <div className="flex items-center gap-1.5 pt-1">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        void navigator.clipboard.writeText(detail.blueprint.telegramText);
                                        setCopiedTicker(detail.ticker);
                                        setTimeout(() => setCopiedTicker(null), 1500);
                                      }}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-indigo-600 dark:bg-indigo-500 text-white text-[11px] font-bold cursor-pointer"
                                    >
                                      {copiedTicker === detail.ticker ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                                      {copiedTicker === detail.ticker ? 'Copied TG Card' : 'Copy TG Spread Card'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onInspectStock(detail.ticker)}
                                      className="px-2.5 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink-2 text-[11px] cursor-pointer"
                                    >
                                      Inspect Stock
                                    </button>
                                  </div>
                                </div>

                                {/* Recent Daily IV / HV20 / VRP History */}
                                <div className="lg:col-span-3 rounded-lg border border-nv-border bg-nv-surface overflow-x-auto max-h-56">
                                  <table className="w-full text-left border-collapse text-[10.5px] font-mono tabular-nums">
                                    <thead className="bg-nv-canvas text-[9.5px] uppercase text-nv-ink-muted border-b border-nv-border sticky top-0">
                                      <tr>
                                        <th className="px-2 py-1.5">Date</th>
                                        <th className="px-2 py-1.5">Contract</th>
                                        <th className="px-2 py-1.5 text-right">DTE</th>
                                        <th className="px-2 py-1.5 text-right">Close IV</th>
                                        <th className="px-2 py-1.5 text-right">HV20</th>
                                        <th className="px-2 py-1.5 text-right">VRP</th>
                                        <th className="px-2 py-1.5 text-right">Day Decay</th>
                                        <th className="px-2 py-1.5 text-right">Max Heat</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {detail.history.slice(0, 10).map((h, i) => (
                                        <tr key={`${h.dateIst}-${i}`} className="border-b border-nv-border/40">
                                          <td className="px-2 py-1 text-nv-ink">{h.dateIst}</td>
                                          <td className="px-2 py-1 text-nv-ink-muted">{h.strike} {h.optType}</td>
                                          <td className="px-2 py-1 text-right text-nv-ink-muted">{h.dte}</td>
                                          <td className="px-2 py-1 text-right font-bold text-nv-ink">{h.closingIvPct.toFixed(1)}%</td>
                                          <td className="px-2 py-1 text-right text-nv-ink-muted">{h.hv20Pct.toFixed(1)}%</td>
                                          <td className={`px-2 py-1 text-right font-bold ${h.vrpPct >= 12 ? 'text-emerald-700 dark:text-emerald-300' : h.vrpPct < 0 ? 'text-rose-700 dark:text-rose-300' : 'text-nv-ink'}`}>
                                            {h.vrpPct > 0 ? '+' : ''}{h.vrpPct.toFixed(1)}%
                                          </td>
                                          <td className={`px-2 py-1 text-right font-bold ${h.sellerFullDayPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                                            {h.sellerFullDayPct > 0 ? '+' : ''}{h.sellerFullDayPct.toFixed(2)}%
                                          </td>
                                          <td className={`px-2 py-1 text-right ${h.maxHeatFullDayPct >= 30 ? 'text-rose-700 dark:text-rose-300 font-bold' : 'text-nv-ink-muted'}`}>
                                            +{h.maxHeatFullDayPct.toFixed(1)}%
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            ) : (
                              <div className="text-xs text-rose-600 dark:text-rose-400">Could not load spread details.</div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: VRP & DTE Alpha Curves */}
      {subTab === 'CURVE' && curveData && (
        <div className="space-y-3">
          <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
            <div className="px-3.5 py-2.5 border-b border-nv-border flex items-center justify-between text-xs">
              <span className="font-bold text-nv-ink">
                Real Unbiased VRP Alpha Curve (Approx ATM IV − Realized HV20)
              </span>
              <span className="font-mono text-nv-ink-muted">
                n={curveData.totalObservations.toLocaleString()} contract×day obs · {curveData.elapsedMs}ms
              </span>
            </div>
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead className="bg-nv-canvas text-[10px] uppercase text-nv-ink-muted border-b border-nv-border">
                <tr>
                  <th className="px-3 py-2">VRP Bucket</th>
                  <th className="px-2 py-2 text-right">Obs</th>
                  <th className="px-2 py-2 text-right">Avg IV</th>
                  <th className="px-2 py-2 text-right">Avg HV20</th>
                  <th className="px-2 py-2 text-right">Full-Day Win%</th>
                  <th className="px-2 py-2 text-right">Avg Full-Day</th>
                  <th className="px-2 py-2 text-right">Noon→Close</th>
                  <th className="px-3 py-2 text-right">+30% Heat Risk</th>
                </tr>
              </thead>
              <tbody>
                {curveData.buckets.map((b) => (
                  <tr
                    key={b.key}
                    className={`border-b border-nv-border/50 ${
                      b.key === 'VERY_RICH' ? 'bg-emerald-500/10' : b.key === 'CHEAP' ? 'bg-rose-500/5' : ''
                    }`}
                  >
                    <td className="px-3 py-2.5 font-bold text-nv-ink">{b.label}</td>
                    <td className="px-2 py-2.5 text-right font-mono text-nv-ink-muted">{b.obs.toLocaleString()}</td>
                    <td className="px-2 py-2.5 text-right font-mono text-nv-ink">{b.avgIvPct.toFixed(1)}%</td>
                    <td className="px-2 py-2.5 text-right font-mono text-nv-ink-muted">{b.avgHv20Pct.toFixed(1)}%</td>
                    <td className="px-2 py-2.5 text-right font-mono font-bold text-nv-ink">{b.fullDayWinPct.toFixed(1)}%</td>
                    <td
                      className={`px-2 py-2.5 text-right font-mono font-bold ${
                        b.avgFullDayPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {b.avgFullDayPct > 0 ? '+' : ''}{b.avgFullDayPct.toFixed(2)}%
                    </td>
                    <td
                      className={`px-2 py-2.5 text-right font-mono ${
                        b.avgNoonPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {b.avgNoonPct > 0 ? '+' : ''}{b.avgNoonPct.toFixed(2)}% ({b.noonWinPct.toFixed(0)}%)
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right font-mono font-bold ${
                        b.heat30PlusPct >= 30 ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-300'
                      }`}
                    >
                      {b.heat30PlusPct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* DTE Gamma-Trap Curve */}
          <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
            <div className="px-3.5 py-2.5 border-b border-nv-border flex items-center justify-between text-xs">
              <span className="font-bold text-nv-ink">
                DTE Gamma-Trap Curve (Why &gt; 7 DTE Protects Option Sellers)
              </span>
              <span className="font-mono text-nv-ink-muted">0 API · Unbiased Warehouse</span>
            </div>
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead className="bg-nv-canvas text-[10px] uppercase text-nv-ink-muted border-b border-nv-border">
                <tr>
                  <th className="px-3 py-2">DTE Band</th>
                  <th className="px-2 py-2 text-right">Obs</th>
                  <th className="px-2 py-2 text-right">Avg IV</th>
                  <th className="px-2 py-2 text-right">Avg VRP</th>
                  <th className="px-2 py-2 text-right">Full-Day Win%</th>
                  <th className="px-2 py-2 text-right">Avg Full-Day</th>
                  <th className="px-3 py-2 text-right">+30% Heat Risk</th>
                </tr>
              </thead>
              <tbody>
                {(curveData.dteBuckets ?? []).map((d) => (
                  <tr
                    key={d.key}
                    className={`border-b border-nv-border/50 ${
                      d.isGammaTrap ? 'bg-rose-500/5' : 'bg-emerald-500/5'
                    }`}
                  >
                    <td className="px-3 py-2.5 font-bold text-nv-ink">
                      {d.label}{' '}
                      <span
                        className={`ml-1.5 px-1.5 py-0.5 rounded border text-[9px] font-mono ${
                          d.isGammaTrap ? TONE_CLASSES.bear : TONE_CLASSES.bull
                        }`}
                      >
                        {d.isGammaTrap ? 'GAMMA RISK' : 'SAFE ZONE'}
                      </span>
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono text-nv-ink-muted">{d.obs.toLocaleString()}</td>
                    <td className="px-2 py-2.5 text-right font-mono text-nv-ink">{d.avgIvPct.toFixed(1)}%</td>
                    <td className="px-2 py-2.5 text-right font-mono text-nv-ink">{d.avgVrpPct > 0 ? '+' : ''}{d.avgVrpPct.toFixed(1)}%</td>
                    <td className="px-2 py-2.5 text-right font-mono font-bold text-nv-ink">{d.fullDayWinPct.toFixed(1)}%</td>
                    <td
                      className={`px-2 py-2.5 text-right font-mono font-bold ${
                        d.avgFullDayPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {d.avgFullDayPct > 0 ? '+' : ''}{d.avgFullDayPct.toFixed(2)}%
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right font-mono font-bold ${
                        d.heat30PlusPct >= 30 ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-300'
                      }`}
                    >
                      {d.heat30PlusPct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: Short-SL Sweep */}
      {subTab === 'SWEEP' && (
        <div className="space-y-3">
          <div className="rounded-xl border border-nv-border bg-nv-surface p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'ALL', label: 'All VRP' },
                  { id: '5', label: 'VRP ≥ +5% (Rich)' },
                  { id: '12', label: 'VRP ≥ +12% (Very Rich)' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setMinVrpSweep(f.id)}
                  className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer ${
                    minVrpSweep === f.id
                      ? 'bg-emerald-600 dark:bg-emerald-500 text-white border-emerald-600'
                      : 'bg-nv-canvas text-nv-ink-2 border-nv-border'
                  }`}
                >
                  {f.label}
                </button>
              ))}

              <span className="h-4 w-px bg-nv-border mx-0.5" />

              {(
                [
                  { id: 'ALL', label: 'All DTE' },
                  { id: '8', label: '> 7 DTE' },
                  { id: '11', label: '> 10 DTE' },
                ] as const
              ).map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setMinDteSweep(d.id)}
                  className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer ${
                    minDteSweep === d.id
                      ? 'bg-indigo-600 dark:bg-indigo-500 text-white border-indigo-600'
                      : 'bg-nv-canvas text-nv-ink-2 border-nv-border'
                  }`}
                >
                  {d.label}
                </button>
              ))}

              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-nv-canvas border border-nv-border text-nv-ink-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeCosts}
                  onChange={(e) => setIncludeCosts(e.target.checked)}
                  className="accent-indigo-500"
                />
                Net of Costs (-0.5% drag)
              </label>
            </div>
            {sweepData && (
              <span className="font-mono text-nv-ink-muted">
                n={sweepData.totalObservations.toLocaleString()} · Best:{' '}
                <strong className="text-emerald-700 dark:text-emerald-300">{sweepData.bestSlLabel}</strong>{' '}
                · {sweepData.elapsedMs}ms
              </span>
            )}
          </div>

          {sweepData && (
            <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead className="bg-nv-canvas text-[10px] uppercase text-nv-ink-muted border-b border-nv-border">
                  <tr>
                    <th className="px-3 py-2">Short Option SL</th>
                    <th className="px-2 py-2 text-right">Win %</th>
                    <th className="px-2 py-2 text-right">Avg Net %</th>
                    <th className="px-2 py-2 text-right">Profit Factor</th>
                    <th className="px-2 py-2 text-right">Worst Loss</th>
                    <th className="px-3 py-2 text-right">Stopped Out</th>
                  </tr>
                </thead>
                <tbody>
                  {sweepData.rows.map((r) => {
                    const isBest = r.slLabel === sweepData.bestSlLabel;
                    return (
                      <tr
                        key={r.slLabel}
                        className={`border-b border-nv-border/50 ${isBest ? 'bg-emerald-500/10' : ''}`}
                      >
                        <td className="px-3 py-2 font-mono font-bold text-nv-ink">
                          {r.slLabel}{' '}
                          {isBest && (
                            <span className="ml-1 px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[9px] border border-emerald-500/40">
                              BEST PF
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-2 text-right font-mono text-nv-ink">{r.winRatePct.toFixed(1)}%</td>
                        <td
                          className={`px-2 py-2 text-right font-mono font-bold ${
                            r.avgNetPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {r.avgNetPct > 0 ? '+' : ''}{r.avgNetPct.toFixed(2)}%
                        </td>
                        <td className="px-2 py-2 text-right font-mono font-bold text-nv-ink">{r.profitFactor.toFixed(2)}</td>
                        <td className="px-2 py-2 text-right font-mono text-rose-700 dark:text-rose-300">{r.worstLossPct.toFixed(2)}%</td>
                        <td className="px-3 py-2 text-right font-mono text-nv-ink-muted">{r.cappedCount.toLocaleString()}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Calm Zone Range-Bound Seller Radar */}
      {subTab === 'CALM_ZONE' && <CalmZonePanel onInspectStock={onInspectStock} />}
    </div>
  );
};
