import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  Lightbulb,
  Loader2,
  Search,
  TrendingUp,
} from 'lucide-react';
import type {
  EdgeDeskQuantJournalPayload,
} from '../../../server/services/apexDeskService';
import {
  EXIT_MODE_LABELS,
  EXIT_MODE_LOT_COUNT,
  type AttributionRow,
  type EquityPoint,
  type JournalExitMode,
} from '../../../server/engines/apexQuantJournalEngine';
import { normalizeSessionCutoff, SESSION_CUTOFF_OPTIONS, type SessionCutoff } from '../../../shared/sessionWindow';
import { WEIGHTING_MODE_LABELS, type WeightingMode } from '../../../shared/portfolioWeighting';
import {
  DEFAULT_MAX_HOLD_DAYS_BY_TF,
  DEFAULT_SL_BY_TF,
  DEFAULT_TARGETS_BY_TF,
  formatTargetTriple,
  FUT_DEFAULT_SL_BY_TF,
  FUT_DEFAULT_TARGETS_BY_TF,
  FUT_SL_PRESETS_BY_TF,
  FUT_TARGET_PRESETS_BY_TF,
  JOURNAL_TIMEFRAMES,
  SL_PRESETS_BY_TF,
  TARGET_PRESETS_BY_TF,
  TIMEFRAME_META,
  type JournalTimeframe,
  type TargetTriple,
} from '../../../shared/quantTargetPresets';
import { TONE_CLASSES } from '../../utils/setupDisplayLabels';
import {
  compareNullable,
  SortableTh,
  toggleSort,
  type SortDir,
  type SortState,
} from '../ui/SortableTh';

interface EdgeDeskQuantJournalPanelProps {
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string, preset?: string) => void;
}

type MatrixTab = 'GRADE' | 'CONFLUENCE' | 'STARS' | 'SECTOR' | 'SIDE' | 'SESSION' | 'DTE';
type AttrSortKey = 'bucket' | 'trades' | 'winRatePct' | 'avgNetPct' | 'profitFactor' | 'hardSlRatePct' | 'avgMfePct';

const MATRIX_TABS: Array<{ id: MatrixTab; label: string }> = [
  { id: 'GRADE', label: 'Grade' },
  { id: 'CONFLUENCE', label: 'Confluence' },
  { id: 'STARS', label: 'Stars' },
  { id: 'SECTOR', label: 'Sector' },
  { id: 'SIDE', label: 'Side' },
  { id: 'SESSION', label: 'Session' },
  { id: 'DTE', label: 'DTE' },
];

const EXIT_REASON_STYLE: Record<string, string> = {
  T3_COMPLETE: TONE_CLASSES.bull,
  T2_EXIT: TONE_CLASSES.bull,
  T1_EXIT: TONE_CLASSES.bull,
  T1_LOCK: TONE_CLASSES.tailwind,
  BE_STOP: TONE_CLASSES.neutral,
  HARD_SL: TONE_CLASSES.bear,
  EOD_MARK: TONE_CLASSES.caution,
  MAX_HOLD_MARK: TONE_CLASSES.tailwind,
  OPEN_MARK: TONE_CLASSES.apex,
};

const HOLD_OPTIONS_BY_TF: Record<JournalTimeframe, Array<{ value: number; label: string }>> = {
  '15m': [
    { value: 1, label: 'Same Day' },
    { value: 2, label: 'BTST (2d)' },
  ],
  '1h': [
    { value: 3, label: '≤3d' },
    { value: 5, label: '≤5d' },
    { value: 7, label: '≤7d' },
    { value: 10, label: '≤10d' },
  ],
  '1d': [
    { value: 5, label: '≤5d' },
    { value: 10, label: '≤10d' },
    { value: 15, label: '≤15d' },
    { value: 20, label: '≤20d' },
    { value: 30, label: '≤30d' },
  ],
};

const fmtInrSigned = (v: number | null | undefined): string => {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const rounded = Math.round(v);
  return `${rounded >= 0 ? '+' : '-'}₹${Math.abs(rounded).toLocaleString('en-IN')}`;
};

const fmtInrCompact = (v: number | null | undefined): string => {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)}Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)}L`;
  if (abs >= 1e3) return `${sign}₹${(abs / 1e3).toFixed(0)}k`;
  return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
};

const EquityDrawdownChart: React.FC<{ points: EquityPoint[] }> = ({ points }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  if (points.length === 0) {
    return (
      <div className="h-44 flex items-center justify-center text-xs text-nv-ink-muted">
        No daily equity points match the current filters.
      </div>
    );
  }

  const w = 900;
  const h = 190;
  const padL = 48;
  const padR = 16;
  const padT = 16;
  const padB = 26;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  const vals = points.map((p) => p.cumEquityPct);
  const dds = points.map((p) => -Math.abs(p.drawdownPct));
  const minVal = Math.min(0, ...vals, ...dds);
  const maxVal = Math.max(1, ...vals);
  const span = maxVal - minVal || 1;

  const xOf = (i: number) =>
    points.length === 1 ? padL + innerW / 2 : padL + (i / (points.length - 1)) * innerW;
  const yOf = (v: number) => padT + ((maxVal - v) / span) * innerH;
  const zeroY = yOf(0);

  const eqLine = points.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.cumEquityPct).toFixed(1)}`).join(' ');
  const ddArea = [
    `${xOf(0).toFixed(1)},${zeroY.toFixed(1)}`,
    ...points.map((p, i) => `${xOf(i).toFixed(1)},${yOf(-Math.abs(p.drawdownPct)).toFixed(1)}`),
    `${xOf(points.length - 1).toFixed(1)},${zeroY.toFixed(1)}`,
  ].join(' ');
  const eqArea = [
    `${xOf(0).toFixed(1)},${zeroY.toFixed(1)}`,
    ...points.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.cumEquityPct).toFixed(1)}`),
    `${xOf(points.length - 1).toFixed(1)},${zeroY.toFixed(1)}`,
  ].join(' ');

  const hovered = hoverIdx !== null ? points[hoverIdx] : null;
  const last = points[points.length - 1];

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 font-bold">
            <span className="w-2.5 h-0.5 bg-emerald-500 inline-block" /> Cum. Equity %
          </span>
          <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300">
            <span className="w-2.5 h-2 bg-rose-500/30 border border-rose-500/50 inline-block" /> Drawdown %
          </span>
        </div>
        {hovered ? (
          <span className="text-nv-ink font-semibold">
            {hovered.dateIst} · {hovered.trades}tr · Day{' '}
            <span className={hovered.dayNetPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}>
              {hovered.dayNetPct >= 0 ? '+' : ''}{hovered.dayNetPct.toFixed(2)}%
            </span>{' '}
            · Equity{' '}
            <span className={hovered.cumEquityPct >= 0 ? 'text-sky-700 dark:text-sky-300' : 'text-rose-700 dark:text-rose-300'}>
              {hovered.cumEquityPct >= 0 ? '+' : ''}{hovered.cumEquityPct.toFixed(2)}%
            </span>{' '}
            {hovered.dayPnlInr != null && (
              <>
                · Profit{' '}
                <span className={hovered.dayPnlInr >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}>
                  {fmtInrSigned(hovered.dayPnlInr)}
                </span>{' '}
                (Cum{' '}
                <span className={(hovered.cumulativePnlInr ?? 0) >= 0 ? 'text-sky-700 dark:text-sky-300' : 'text-rose-700 dark:text-rose-300'}>
                  {fmtInrSigned(hovered.cumulativePnlInr)}
                </span>
                ){' '}
              </>
            )}
            {hovered.grossCapitalInr != null && (
              <>
                · Cap{' '}
                <span className="text-amber-700 dark:text-amber-300">
                  {fmtInrCompact(hovered.grossCapitalInr)}
                </span>
                {hovered.peakConcurrentCapitalInr != null && (
                  <span className="text-nv-ink-muted"> (Pk {fmtInrCompact(hovered.peakConcurrentCapitalInr)})</span>
                )}{' '}
              </>
            )}
            · DD -{hovered.drawdownPct.toFixed(2)}%
          </span>
        ) : (
          <span className="text-nv-ink-muted">
            Latest ({last.dateIst}): {last.cumEquityPct >= 0 ? '+' : ''}{last.cumEquityPct.toFixed(2)}% · Hover curve for daily breakdown
          </span>
        )}
      </div>
      <div className="w-full overflow-x-auto">
        <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-48 select-none">
          <line x1={padL} y1={zeroY} x2={w - padR} y2={zeroY} className="stroke-slate-400/50" strokeDasharray="4 4" />
          <text x={padL - 6} y={yOf(maxVal) + 4} textAnchor="end" className="fill-slate-500 text-[10px] font-mono">
            {maxVal >= 0 ? '+' : ''}{maxVal.toFixed(0)}%
          </text>
          <text x={padL - 6} y={zeroY + 4} textAnchor="end" className="fill-slate-500 text-[10px] font-mono">
            0%
          </text>
          {minVal < -1 && (
            <text x={padL - 6} y={yOf(minVal) + 3} textAnchor="end" className="fill-slate-500 text-[10px] font-mono">
              {minVal.toFixed(0)}%
            </text>
          )}
          <polygon points={ddArea} className="fill-rose-500/20" />
          <polygon points={eqArea} className="fill-emerald-500/12" />
          <polyline fill="none" points={eqLine} className="stroke-emerald-600 dark:stroke-emerald-400" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
          {points.map((p, i) => {
            const x = xOf(i);
            const y = yOf(p.cumEquityPct);
            const active = hoverIdx === i;
            return (
              <g key={p.dateIst} onMouseEnter={() => setHoverIdx(i)} onMouseLeave={() => setHoverIdx(null)}>
                <rect x={x - 10} y={padT} width={20} height={innerH} fill="transparent" />
                <circle
                  cx={x}
                  cy={y}
                  r={active ? 4.5 : 2.5}
                  className={p.dayNetPct >= 0 ? 'fill-emerald-600 dark:fill-emerald-400' : 'fill-rose-600 dark:fill-rose-400'}
                />
                {(i === 0 || i === points.length - 1 || i === Math.floor(points.length / 2)) && (
                  <text x={x} y={h - 6} textAnchor="middle" className="fill-slate-500 text-[10px] font-mono">
                    {p.dateIst.slice(5)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};

export const EdgeDeskQuantJournalPanel: React.FC<EdgeDeskQuantJournalPanelProps> = ({
  onInspectStock,
  onOpenChart,
}) => {
  const [journalMode, setJournalMode] = useState<'OPTIONS' | 'FUTURES'>(() => {
    try {
      return window.localStorage.getItem('vectoredge_desk_mode') === 'FUTURES' ? 'FUTURES' : 'OPTIONS';
    } catch {
      return 'OPTIONS';
    }
  });
  const [timeframe, setTimeframe] = useState<JournalTimeframe>('15m');
  const [slPct, setSlPct] = useState<number>(() =>
    journalMode === 'FUTURES' ? FUT_DEFAULT_SL_BY_TF['15m'] : DEFAULT_SL_BY_TF['15m']
  );
  const [targets, setTargets] = useState<TargetTriple>(() =>
    journalMode === 'FUTURES' ? [...FUT_DEFAULT_TARGETS_BY_TF['15m']] as TargetTriple : [...DEFAULT_TARGETS_BY_TF['15m']] as TargetTriple
  );
  const [customInputs, setCustomInputs] = useState<[string, string, string]>(() => {
    const t = journalMode === 'FUTURES' ? FUT_DEFAULT_TARGETS_BY_TF['15m'] : DEFAULT_TARGETS_BY_TF['15m'];
    return [String(t[0]), String(t[1]), String(t[2])];
  });
  const [targetErr, setTargetErr] = useState<string | null>(null);
  const [maxHoldDays, setMaxHoldDays] = useState<number>(DEFAULT_MAX_HOLD_DAYS_BY_TF['15m']);
  const [costPct, setCostPct] = useState<number>(() => (journalMode === 'FUTURES' ? 0.08 : 1.2));
  const [marginPctInput, setMarginPctInput] = useState<string>('');
  const [exitSplit, setExitSplit] = useState<JournalExitMode>('WHOLE_LOT_TRAIL');
  const [weightingMode, setWeightingMode] = useState<WeightingMode>('TRADE_WEIGHTED_DAILY');
  const [slotPct, setSlotPct] = useState<number>(10);
  const [riskPct, setRiskPct] = useState<number>(1);
  const [gradeFilter, setGradeFilter] = useState<'ALL' | 'APP' | 'AP_PLUS'>('ALL');
  const [orbOnly, setOrbOnly] = useState<boolean>(false);
  const [regimeOnly, setRegimeOnly] = useState<boolean>(false);
  const [closedOnly, setClosedOnly] = useState<boolean>(false);
  const [crownJewelOnly, setCrownJewelOnly] = useState<boolean>(false);
  const [crownJewelMode, setCrownJewelMode] = useState<'BALANCED' | 'ULTRA_STRICT'>('BALANCED');
  const [rubricVersion, setRubricVersion] = useState<'v1' | 'v2'>('v1');
  const [dedupeMode, setDedupeMode] = useState<'NONE' | 'NO_OVERLAP' | 'FIRST_PER_DAY'>('NONE');
  const [noClimaxRvol, setNoClimaxRvol] = useState<boolean>(false);
  const [maxVrpPct, setMaxVrpPct] = useState<string>('');
  const [tightBasisOnly, setTightBasisOnly] = useState<boolean>(false);
  const [alignedOiOnly, setAlignedOiOnly] = useState<boolean>(false);
  const [maxCapPerTrade, setMaxCapPerTrade] = useState<string>('');
  const [side, setSide] = useState<'ALL' | 'LONG' | 'SHORT'>('ALL');
  const [cutoff, setCutoff] = useState<SessionCutoff>('ALL');
  const [sector, setSector] = useState<string>('ALL');
  const [search, setSearch] = useState<string>('');
  const [matrixTab, setMatrixTab] = useState<MatrixTab>('GRADE');
  const [attrSort, setAttrSort] = useState<SortState<AttrSortKey> | null>(null);
  const [expandedDate, setExpandedDate] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<EdgeDeskQuantJournalPayload | null>(null);

  const handleSelectMode = useCallback((nextMode: 'OPTIONS' | 'FUTURES') => {
    setJournalMode(nextMode);
    try {
      window.localStorage.setItem('vectoredge_desk_mode', nextMode);
    } catch {
      // ignore storage errors
    }
    const nextTargets =
      nextMode === 'FUTURES' ? FUT_DEFAULT_TARGETS_BY_TF[timeframe] : DEFAULT_TARGETS_BY_TF[timeframe];
    setSlPct(nextMode === 'FUTURES' ? FUT_DEFAULT_SL_BY_TF[timeframe] : DEFAULT_SL_BY_TF[timeframe]);
    setTargets([...nextTargets] as TargetTriple);
    setCustomInputs([String(nextTargets[0]), String(nextTargets[1]), String(nextTargets[2])]);
    setCostPct(nextMode === 'FUTURES' ? 0.08 : 1.2);
    setTargetErr(null);
    setExpandedDate(null);
  }, [timeframe]);

  const handleSelectTimeframe = useCallback((nextTf: JournalTimeframe) => {
    setTimeframe(nextTf);
    const nextTargets =
      journalMode === 'FUTURES' ? FUT_DEFAULT_TARGETS_BY_TF[nextTf] : DEFAULT_TARGETS_BY_TF[nextTf];
    setSlPct(journalMode === 'FUTURES' ? FUT_DEFAULT_SL_BY_TF[nextTf] : DEFAULT_SL_BY_TF[nextTf]);
    setTargets([...nextTargets] as TargetTriple);
    setCustomInputs([String(nextTargets[0]), String(nextTargets[1]), String(nextTargets[2])]);
    setMaxHoldDays(DEFAULT_MAX_HOLD_DAYS_BY_TF[nextTf]);
    setTargetErr(null);
    setExpandedDate(null);
    if (nextTf === '1d') setCutoff('ALL');
  }, [journalMode]);

  const applyPresetTargets = useCallback((preset: TargetTriple) => {
    setTargets([...preset] as TargetTriple);
    setCustomInputs([String(preset[0]), String(preset[1]), String(preset[2])]);
    setTargetErr(null);
  }, []);

  const applyCustomTargets = useCallback(() => {
    const nums = customInputs.map((v) => Number(v.trim()));
    const minT1 = journalMode === 'FUTURES' ? 0.1 : 1;
    const maxT3 = journalMode === 'FUTURES' ? 50 : 500;
    if (
      nums.length !== 3 ||
      nums.some((n) => !Number.isFinite(n)) ||
      !(nums[0] >= minT1 && nums[0] < nums[1] && nums[1] < nums[2] && nums[2] <= maxT3)
    ) {
      setTargetErr(`Targets must satisfy ${minT1} ≤ T1 < T2 < T3 ≤ ${maxT3}.`);
      return;
    }
    setTargetErr(null);
    setTargets([
      Math.round(nums[0] * 100) / 100,
      Math.round(nums[1] * 100) / 100,
      Math.round(nums[2] * 100) / 100,
    ]);
  }, [customInputs, journalMode]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        mode: journalMode,
        timeframe,
        targets: targets.join(','),
        maxHoldDays: String(maxHoldDays),
        slPct: String(slPct),
        costPct: String(costPct),
        exitSplit,
        weightingMode,
        slotPct: String(slotPct),
        riskPct: String(riskPct),
        gradeFilter,
        orbOnly: String(orbOnly),
        regimeOnly: String(regimeOnly),
        closedOnly: String(closedOnly),
        crownJewelOnly: String(crownJewelOnly),
        crownJewelMode,
        rubricVersion,
        dedupeMode,
        side,
        cutoff: timeframe === '1d' ? 'ALL' : cutoff,
        sector,
        search,
      });
      if (noClimaxRvol) qs.set('maxRvol', '3.5');
      if (journalMode === 'OPTIONS' && maxVrpPct !== '') qs.set('maxVrpPct', maxVrpPct);
      if (journalMode === 'FUTURES' && tightBasisOnly) qs.set('tightBasisOnly', 'true');
      if (journalMode === 'FUTURES' && alignedOiOnly) qs.set('alignedOiOnly', 'true');
      if (maxCapPerTrade !== '') qs.set('maxCapPerTrade', maxCapPerTrade);
      const marginNum = Number(marginPctInput);
      if (journalMode === 'FUTURES' && marginPctInput.trim() !== '' && Number.isFinite(marginNum) && marginNum >= 5 && marginNum <= 100) {
        qs.set('marginPct', String(marginNum));
      }
      const res = await fetch(`/api/apex/quant-journal?${qs.toString()}`);
      const json = await res.json();
      if (!json.ok) {
        setError(json.error || 'Failed to load Quant Journal.');
      } else {
        setData(json);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error loading Quant Journal.');
    } finally {
      setLoading(false);
    }
  }, [journalMode, timeframe, targets, maxHoldDays, slPct, costPct, marginPctInput, exitSplit, weightingMode, slotPct, riskPct, gradeFilter, orbOnly, regimeOnly, closedOnly, crownJewelOnly, crownJewelMode, rubricVersion, dedupeMode, noClimaxRvol, maxVrpPct, tightBasisOnly, alignedOiOnly, maxCapPerTrade, side, cutoff, sector, search]);

  useEffect(() => {
    void load();
  }, [load]);

  const onSortAttr = useCallback((key: AttrSortKey, defaultDir: SortDir = 'desc') => {
    setAttrSort((prev) => toggleSort(prev, key, defaultDir));
  }, []);

  const matrixRows: AttributionRow[] = useMemo(() => {
    const raw = data?.matrices?.[matrixTab] ?? [];
    if (!attrSort) return raw;
    return [...raw].sort((a, b) => compareNullable(a[attrSort.key], b[attrSort.key], attrSort.dir));
  }, [data, matrixTab, attrSort]);

  const exportCsv = () => {
    if (!data) return;
    const headers = [
      'Timeframe', 'Track', 'Targets', 'ExitMode', 'Lots', 'Date', 'TimeIST', 'Ticker', 'Sector', 'Side', 'Grade', 'CrownJewel', 'Stage', 'ExtATR', 'Prior3dOI', 'Intra3bOI', 'ApexScore', 'Stars',
      'OrbConfluence', 'RegimeAligned', 'HoldDays', 'DTE', 'BarSource', 'LotSize', 'CapitalRequiredInr', 'EntryPx', 'ExitPx', 'ExitReason',
      'NetPct', 'NetPnlInr', 'MfePct', 'MaePct', 'RMultiple',
    ];
    const tLabel = formatTargetTriple(data.targets ?? targets);
    const activeLots = data.lotsPerTrade ?? EXIT_MODE_LOT_COUNT[exitSplit] ?? 1;
    const rows = data.daily.flatMap((d) =>
      d.tradeDetails.map((t) =>
        [
          t.timeframe ?? timeframe, t.qualityTrack ?? data.qualityTrack, tLabel, exitSplit, activeLots,
          t.entryDateIst, t.entryTimeIst, t.ticker, `"${t.sector}"`, t.side, t.grade,
          t.isCrownJewelUltra ? 'ULTRA' : t.isCrownJewel ? 'BALANCED' : '',
          t.stage ?? '', t.extFromEma20Atr ?? '', t.prior3dOiChgPct ?? '', t.intraOiChg3bPct ?? '',
          t.apexScore, t.stars,
          t.orbConfluence ? 1 : 0, t.regimeAligned === null ? '' : t.regimeAligned ? 1 : 0,
          t.holdDays ?? 1, t.dteAtEntry ?? '', t.barResolution ?? 'EXACT', t.lotSize ?? '', t.capitalRequiredInr ?? '',
          t.entryPx, t.exitPx, t.exitReason, t.netPct, t.netPnlInr ?? '', t.mfePct, t.maePct, t.rMultiple,
        ].join(',')
      )
    );
    const blob = new Blob([[headers.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vectoredge_quant_journal_${timeframe}_t${targets.join('-')}_sl${slPct}_c${costPct}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const s = data?.summary;
  const activeTargets = data?.targets ?? targets;
  const tfMeta = TIMEFRAME_META[timeframe];
  const slPresets = journalMode === 'FUTURES' ? FUT_SL_PRESETS_BY_TF[timeframe] : SL_PRESETS_BY_TF[timeframe];
  const targetPresets = journalMode === 'FUTURES' ? FUT_TARGET_PRESETS_BY_TF[timeframe] : TARGET_PRESETS_BY_TF[timeframe];
  const costPresets = journalMode === 'FUTURES' ? [0.05, 0.08, 0.12, 0.2] : [0.5, 1.0, 1.2, 1.5];
  const holdOpts = HOLD_OPTIONS_BY_TF[timeframe];

  return (
    <div className="space-y-3 text-xs">
      {/* Stress & Filter Bar */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Activity className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <span className="font-bold text-sm text-nv-ink">Edge Desk Quant Journal</span>
            <div className="inline-flex rounded-lg border-2 border-indigo-600/40 bg-nv-canvas p-0.5 text-[10.5px] font-bold">
              <button
                type="button"
                data-testid="journal-mode-options"
                onClick={() => handleSelectMode('OPTIONS')}
                className={`px-2.5 py-0.5 rounded cursor-pointer ${
                  journalMode === 'OPTIONS'
                    ? 'bg-emerald-600 dark:bg-emerald-500 text-white'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                Options Mode
              </button>
              <button
                type="button"
                data-testid="journal-mode-futures"
                onClick={() => handleSelectMode('FUTURES')}
                className={`px-2.5 py-0.5 rounded cursor-pointer ${
                  journalMode === 'FUTURES'
                    ? 'bg-sky-600 dark:bg-sky-500 text-white'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                Futures Mode
              </button>
            </div>
            <span className="px-2 py-0.5 rounded border border-emerald-600/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[10px] font-mono font-bold">
              Chronological SL-Before-T1
            </span>
            {journalMode === 'FUTURES' && data && data.excludedSplitCount > 0 && (
              <span
                className="px-2 py-0.5 rounded border border-amber-600/35 bg-amber-500/10 text-amber-800 dark:text-amber-200 text-[10px] font-mono font-bold"
                title="Excluded unadjusted pre-split historical Futures bars (|basis_pct| > 25%, lot notional > ₹35L, or >1.8× price jump — e.g. BOSCHLTD/TECHM)"
              >
                Split Guard: {data.excludedSplitCount} excluded
              </span>
            )}
            <span
              className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold ${
                timeframe === '15m' ? TONE_CLASSES.neutral : TONE_CLASSES.apex
              }`}
              title={tfMeta.hint}
            >
              {tfMeta.track} · {timeframe === '15m' ? 'ORB ✓ Gate' : timeframe === '1h' ? 'ORB Optional +8' : 'ORB Optional +5 · DTE Scored'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[10.5px] text-nv-ink-muted">
            {data && (
              <span>
                {data.filteredCount}/{data.totalEvaluated} trades
                {data.barResolutionStats && data.barResolutionStats.resampledCount > 0 && (
                  <span className="ml-1 text-sky-700 dark:text-sky-300" title="Exact |1h cached bars vs deterministic 15m→1h OHLC resampled bars">
                    ({data.barResolutionStats.exactCount} exact · {data.barResolutionStats.resampledCount} 15m→1h)
                  </span>
                )}{' '}
                · {data.elapsedMs}ms
              </span>
            )}
            <button
              type="button"
              onClick={exportCsv}
              disabled={!data || data.filteredCount === 0}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink-2 hover:text-nv-ink cursor-pointer disabled:opacity-40"
            >
              <Download className="w-3 h-3" /> CSV
            </button>
          </div>
        </div>

        {/* Timeframe + Custom Target Ladder Row */}
        <div className="flex flex-wrap items-center gap-1.5 pb-1.5 border-b border-nv-border/60">
          <div className="inline-flex rounded-lg border border-nv-border bg-nv-canvas p-0.5">
            {JOURNAL_TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                data-testid={`journal-tf-${tf}`}
                onClick={() => handleSelectTimeframe(tf)}
                className={`px-2.5 py-1 rounded text-[11px] font-mono font-bold cursor-pointer ${
                  timeframe === tf
                    ? 'bg-indigo-600 dark:bg-indigo-500 text-white'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {TIMEFRAME_META[tf].label}
              </button>
            ))}
          </div>

          <span className="text-[10px] uppercase font-bold text-nv-ink-muted ml-1">Targets (T1/T2/T3%):</span>
          {targetPresets.map((preset) => {
            const label = formatTargetTriple(preset);
            const active = targets[0] === preset[0] && targets[1] === preset[1] && targets[2] === preset[2];
            return (
              <button
                key={label}
                type="button"
                data-testid={`journal-target-${label.replaceAll('/', '-')}`}
                onClick={() => applyPresetTargets(preset)}
                className={`px-2 py-1 rounded border font-mono font-bold cursor-pointer ${
                  active
                    ? 'border-emerald-600 bg-emerald-600 text-white'
                    : 'border-nv-border bg-nv-canvas text-nv-ink-2 hover:text-nv-ink'
                }`}
              >
                {label}
              </button>
            );
          })}

          <div className="inline-flex items-center gap-1 ml-1">
            {([0, 1, 2] as const).map((idx) => (
              <input
                key={idx}
                type="number"
                step={journalMode === 'FUTURES' ? 0.1 : 1}
                min={journalMode === 'FUTURES' ? 0.1 : 1}
                max={journalMode === 'FUTURES' ? 50 : 500}
                aria-label={`Custom T${idx + 1} target %`}
                value={customInputs[idx]}
                onChange={(e) => {
                  const next: [string, string, string] = [...customInputs];
                  next[idx] = e.target.value;
                  setCustomInputs(next);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') applyCustomTargets();
                }}
                className="w-12 px-1.5 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono text-[11px] text-center"
              />
            ))}
            <button
              type="button"
              onClick={applyCustomTargets}
              className="px-2 py-1 rounded border border-indigo-600/40 bg-indigo-500/10 text-indigo-700 dark:text-indigo-200 font-semibold text-[11px] cursor-pointer"
            >
              Apply
            </button>
          </div>

          <span className="text-[10px] uppercase font-bold text-nv-ink-muted ml-1">Hold:</span>
          <select
            aria-label="Max holding trading days"
            value={maxHoldDays}
            onChange={(e) => setMaxHoldDays(Number(e.target.value))}
            className="px-2 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono text-[11px] cursor-pointer"
          >
            {holdOpts.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>

          {targetErr && (
            <span className="text-[10.5px] font-mono text-rose-700 dark:text-rose-300">{targetErr}</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative">
            <Search className="w-3 h-3 text-nv-ink-subtle absolute left-2 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ticker..."
              className="pl-6 pr-2 py-1 rounded-md border border-nv-border bg-nv-canvas text-nv-ink w-28"
            />
          </div>

          <span className="text-[10px] uppercase font-bold text-nv-ink-muted ml-1">SL:</span>
          {slPresets.map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setSlPct(v)}
              title={v === 0 ? 'Disable initial stop-loss (EOD/max-hold exit or post-T1 trail)' : `Hard stop-loss at -${v}%`}
              className={`px-2 py-1 rounded border font-mono font-bold cursor-pointer ${
                slPct === v
                  ? v === 0
                    ? 'border-amber-600 bg-amber-600 text-white'
                    : 'border-indigo-600 bg-indigo-600 text-white'
                  : 'border-nv-border bg-nv-canvas text-nv-ink-2'
              }`}
            >
              {v === 0 ? 'No SL' : `-${v}%`}
            </button>
          ))}

          <span className="text-[10px] uppercase font-bold text-nv-ink-muted ml-1">Cost:</span>
          {costPresets.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCostPct(c)}
              className={`px-2 py-1 rounded border font-mono font-bold cursor-pointer ${
                costPct === c
                  ? 'border-amber-600 bg-amber-500/20 text-amber-800 dark:text-amber-200'
                  : 'border-nv-border bg-nv-canvas text-nv-ink-2'
              }`}
            >
              {c.toFixed(journalMode === 'FUTURES' ? 2 : 1)}%
            </button>
          ))}

          {journalMode === 'FUTURES' && (
            <label
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-nv-border bg-nv-canvas font-mono text-[10.5px]"
              title="Leave blank for contract default NRML margin (12% Index / 20% Stock), or override 5–100%."
            >
              Margin%
              <input
                type="number"
                min={5}
                max={100}
                step={1}
                placeholder="Auto"
                value={marginPctInput}
                onChange={(e) => setMarginPctInput(e.target.value)}
                className="w-11 bg-transparent text-nv-ink font-bold outline-none text-right"
              />
            </label>
          )}

          <select
            aria-label="Exit mode and minimum lots"
            value={exitSplit}
            onChange={(e) => setExitSplit(e.target.value as JournalExitMode)}
            className="px-2 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono cursor-pointer"
            title="Choose executable 1-lot exit rules, or multi-lot partial booking (automatically scales Capital Required & ₹ Profit by min lots required on NSE F&O)"
          >
            <optgroup label="1 Lot (Executable on NSE F&O)">
              <option value="WHOLE_LOT_TRAIL">{EXIT_MODE_LABELS.WHOLE_LOT_TRAIL}</option>
              <option value="ALL_AT_T1">{EXIT_MODE_LABELS.ALL_AT_T1}</option>
              <option value="WHOLE_LOT_T2">{EXIT_MODE_LABELS.WHOLE_LOT_T2}</option>
              <option value="WHOLE_LOT_T3">{EXIT_MODE_LABELS.WHOLE_LOT_T3}</option>
            </optgroup>
            <optgroup label="Multi-Lot Partial (Cap & ₹ Scaled)">
              <option value="TWO_STEP">{EXIT_MODE_LABELS.TWO_STEP}</option>
              <option value="EVEN_THIRDS">{EXIT_MODE_LABELS.EVEN_THIRDS}</option>
              <option value="FRONT_LOADED">{EXIT_MODE_LABELS.FRONT_LOADED}</option>
            </optgroup>
          </select>
          <span
            className={`px-1.5 py-0.5 rounded border font-mono text-[10px] font-bold ${
              EXIT_MODE_LOT_COUNT[exitSplit] === 1 ? TONE_CLASSES.bull : TONE_CLASSES.caution
            }`}
            title={
              EXIT_MODE_LOT_COUNT[exitSplit] === 1
                ? 'Executable with a single 1-lot F&O order — zero partial booking required.'
                : `Partial booking requires at least ${EXIT_MODE_LOT_COUNT[exitSplit]} lots per trade. Capital Required & ₹ Profit are scaled ×${EXIT_MODE_LOT_COUNT[exitSplit]}.`
            }
          >
            {EXIT_MODE_LOT_COUNT[exitSplit] === 1
              ? '1 Lot'
              : `Min ${EXIT_MODE_LOT_COUNT[exitSplit]}L · ₹×${EXIT_MODE_LOT_COUNT[exitSplit]}`}
          </span>

          <select
            aria-label="Portfolio daily weighting mode"
            value={weightingMode}
            onChange={(e) => setWeightingMode(e.target.value as WeightingMode)}
            className="px-2 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono cursor-pointer"
            title="Trade-Wt Daily (÷maxN) gives every trade equal 1/maxN capital slot so quiet 1-trade days cannot flip the sign!"
          >
            {(Object.keys(WEIGHTING_MODE_LABELS) as WeightingMode[]).map((m) => (
              <option key={m} value={m}>
                {WEIGHTING_MODE_LABELS[m]}
              </option>
            ))}
          </select>
          {weightingMode === 'FIXED_SLOT_PCT' && (
            <label className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-nv-border bg-nv-canvas font-mono text-[10.5px]">
              Slot%
              <input
                type="number"
                min={0.5}
                max={100}
                step={0.5}
                value={slotPct}
                onChange={(e) => setSlotPct(Math.max(0.5, Math.min(100, Number(e.target.value) || 10)))}
                className="w-11 bg-transparent text-nv-ink font-bold outline-none text-right"
              />
            </label>
          )}
          {weightingMode === 'FIXED_RISK_PCT' && (
            <label className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-nv-border bg-nv-canvas font-mono text-[10.5px]">
              Risk%
              <input
                type="number"
                min={0.1}
                max={10}
                step={0.1}
                value={riskPct}
                onChange={(e) => setRiskPct(Math.max(0.1, Math.min(10, Number(e.target.value) || 1)))}
                className="w-10 bg-transparent text-nv-ink font-bold outline-none text-right"
              />
            </label>
          )}

          {(['ALL', 'APP', 'AP_PLUS'] as const).map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setGradeFilter(g)}
              className={`px-2 py-1 rounded border font-mono font-bold cursor-pointer ${
                gradeFilter === g
                  ? 'border-emerald-600 bg-emerald-600 text-white'
                  : 'border-nv-border bg-nv-canvas text-nv-ink-2'
              }`}
            >
              {g === 'ALL' ? 'All Grades' : g === 'APP' ? 'A++ Only' : 'A+ & A++'}
            </button>
          ))}

          <button
            type="button"
            onClick={() => setOrbOnly((v) => !v)}
            className={`px-2 py-1 rounded border font-bold cursor-pointer ${
              orbOnly
                ? 'border-sky-600 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                : 'border-nv-border bg-nv-canvas text-nv-ink-2'
            }`}
          >
            ORB ✓ Only
          </button>
          <button
            type="button"
            onClick={() => setRegimeOnly((v) => !v)}
            className={`px-2 py-1 rounded border font-bold cursor-pointer ${
              regimeOnly
                ? 'border-emerald-600 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'border-nv-border bg-nv-canvas text-nv-ink-2'
            }`}
          >
            Regime ✓
          </button>
          <button
            type="button"
            onClick={() => setClosedOnly((v) => !v)}
            title="Exclude OPEN_MARK trades (still open — dataset ended before T1, SL, expiry, or max hold)"
            className={`px-2 py-1 rounded border font-bold cursor-pointer ${
              closedOnly
                ? 'border-indigo-600 bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                : 'border-nv-border bg-nv-canvas text-nv-ink-2'
            }`}
          >
            Closed Only{data && data.summary.openTrades > 0 && !closedOnly ? ` (${data.summary.openTrades} open)` : ''}
          </button>

          <select
            aria-label="Side filter"
            value={side}
            onChange={(e) => setSide(e.target.value as 'ALL' | 'LONG' | 'SHORT')}
            className="px-2 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono cursor-pointer"
          >
            <option value="ALL">Both Sides</option>
            <option value="LONG">LONG / CE</option>
            <option value="SHORT">SHORT / PE</option>
          </select>

          {timeframe !== '1d' && (
            <select
              aria-label="Cutoff filter"
              value={cutoff}
              onChange={(e) => setCutoff(normalizeSessionCutoff(e.target.value))}
              className="px-2 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono cursor-pointer"
            >
              {SESSION_CUTOFF_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.value === 'ALL' ? 'All Times' : `< ${o.value} IST`}
                </option>
              ))}
            </select>
          )}

          {data && data.sectors.length > 0 && (
            <select
              aria-label="Sector filter"
              value={sector}
              onChange={(e) => setSector(e.target.value)}
              className="px-2 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono cursor-pointer"
            >
              <option value="ALL">All Sectors</option>
              {data.sectors.map((sec) => (
                <option key={sec} value={sec}>
                  {sec}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Quality Rubric v2 & Portfolio Discipline Strip */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-nv-border/60 text-[11px]">
          <span className="text-[10px] uppercase font-bold text-nv-ink-muted">Quality &amp; Discipline:</span>
          <div className="inline-flex rounded border border-nv-border bg-nv-canvas p-0.5 font-mono text-[10px]">
            {(['v1', 'v2'] as const).map((ver) => (
              <button
                key={ver}
                type="button"
                data-testid={`journal-rubric-${ver}`}
                onClick={() => setRubricVersion(ver)}
                title={
                  ver === 'v1'
                    ? 'Original Apex Quality rubric (baseline A/B comparison)'
                    : 'Rubric v2: Climax RVOL ≥3.5× penalty, tighter buyer VRP <8% gate, and Futures tight-basis & OI alignment scoring'
                }
                className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                  rubricVersion === ver ? 'bg-indigo-600 text-white' : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                Rubric {ver}
              </button>
            ))}
          </div>

          <select
            aria-label="Ticker deduplication mode"
            value={dedupeMode}
            onChange={(e) => setDedupeMode(e.target.value as 'NONE' | 'NO_OVERLAP' | 'FIRST_PER_DAY')}
            className="px-2 py-0.5 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono text-[10.5px] cursor-pointer"
          >
            <option value="NONE">All Signals</option>
            <option value="NO_OVERLAP">No Ticker Overlap</option>
            <option value="FIRST_PER_DAY">1st / Ticker / Day</option>
          </select>

          <button
            type="button"
            onClick={() => setNoClimaxRvol((v) => !v)}
            title="Exclude climax exhaustion spikes (RVOL ≥ 3.5×)"
            className={`px-2 py-0.5 rounded border font-mono text-[10.5px] font-bold cursor-pointer ${
              noClimaxRvol ? TONE_CLASSES.bull : 'border-nv-border bg-nv-canvas text-nv-ink-2'
            }`}
          >
            No Climax (&lt;3.5×)
          </button>

          {journalMode === 'OPTIONS' ? (
            <>
              <select
                aria-label="Max option buyer VRP filter"
                value={maxVrpPct}
                onChange={(e) => setMaxVrpPct(e.target.value)}
                className="px-2 py-0.5 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono text-[10.5px] cursor-pointer"
              >
                <option value="">Any VRP</option>
                <option value="8">VRP &lt; 8% (Fair)</option>
                <option value="0">VRP &lt; 0% (Cheap IV)</option>
              </select>
              <select
                aria-label="Max capital per option trade"
                value={maxCapPerTrade}
                onChange={(e) => setMaxCapPerTrade(e.target.value)}
                className="px-2 py-0.5 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono text-[10.5px] cursor-pointer"
              >
                <option value="">Any Ticket ₹</option>
                <option value="15000">≤ ₹15k / trade</option>
                <option value="25000">≤ ₹25k / trade</option>
              </select>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setTightBasisOnly((v) => !v)}
                title="Keep tight-carry Futures only (-0.05% ≤ basis% ≤ +0.30%)"
                className={`px-2 py-0.5 rounded border font-mono text-[10.5px] font-bold cursor-pointer ${
                  tightBasisOnly ? TONE_CLASSES.bull : 'border-nv-border bg-nv-canvas text-nv-ink-2'
                }`}
              >
                Tight Basis
              </button>
              <button
                type="button"
                onClick={() => setAlignedOiOnly((v) => !v)}
                title="Keep Futures aligned with OI buildup/unwinding only"
                className={`px-2 py-0.5 rounded border font-mono text-[10.5px] font-bold cursor-pointer ${
                  alignedOiOnly ? TONE_CLASSES.apex : 'border-nv-border bg-nv-canvas text-nv-ink-2'
                }`}
              >
                Aligned OI
              </button>
              <select
                aria-label="Max NRML margin per Futures trade"
                value={maxCapPerTrade}
                onChange={(e) => setMaxCapPerTrade(e.target.value)}
                className="px-2 py-0.5 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono text-[10.5px] cursor-pointer"
              >
                <option value="">Any Margin ₹</option>
                <option value="150000">≤ ₹1.5L / trade</option>
                <option value="200000">≤ ₹2.0L / trade</option>
              </select>
            </>
          )}

          {(() => {
            const cjCount =
              crownJewelMode === 'ULTRA_STRICT'
                ? data?.summary?.crownJewelUltraCount
                : data?.summary?.crownJewelCount;
            const applyCrownJewelPreset = () => {
              if (crownJewelOnly && dedupeMode === 'NO_OVERLAP') {
                setCrownJewelOnly(false);
                setDedupeMode('NONE');
                return;
              }
              setGradeFilter('ALL');
              setOrbOnly(false);
              setRegimeOnly(false);
              setNoClimaxRvol(false);
              setMaxVrpPct('');
              setTightBasisOnly(false);
              setAlignedOiOnly(false);
              setCrownJewelOnly(true);
              setDedupeMode('NO_OVERLAP');
              if (journalMode === 'OPTIONS') {
                if (timeframe === '1h') {
                  setTargets([20, 40, 60]);
                  setCustomInputs(['20', '40', '60']);
                  setSlPct(18);
                  setMaxHoldDays(3);
                  setExitSplit('WHOLE_LOT_TRAIL');
                } else {
                  setTargets([15, 30, 50]);
                  setCustomInputs(['15', '30', '50']);
                  setSlPct(25);
                  setExitSplit('WHOLE_LOT_TRAIL');
                }
              } else {
                if (timeframe === '1h') {
                  setTargets([2, 4, 6]);
                  setCustomInputs(['2', '4', '6']);
                  setSlPct(2.5);
                  setExitSplit('ALL_AT_T1');
                } else {
                  setTargets([0.8, 1.6, 2.4]);
                  setCustomInputs(['0.8', '1.6', '2.4']);
                  setSlPct(0.8);
                  setExitSplit('WHOLE_LOT_T2');
                }
              }
            };
            const presetActive =
              dedupeMode === 'NO_OVERLAP' &&
              noClimaxRvol &&
              (journalMode === 'OPTIONS' ? maxVrpPct === '8' : tightBasisOnly);
            return (
              <div className="ml-auto flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-testid="journal-crown-jewel-btn"
                  onClick={() => setCrownJewelOnly((v) => !v)}
                  title="Zero-lookahead A+++ Crown Jewel overlay (excludes VGM backfill drift). Balanced uses ORB✓ + VRP<0% + <2 ATR + No Opp OI (Options) or Stage OK + 3d OI≤+2% (Futures)."
                  className={`px-2 py-0.5 rounded border font-mono text-[10.5px] font-bold cursor-pointer ${
                    crownJewelOnly
                      ? 'border-amber-500 bg-amber-500 text-slate-950'
                      : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  👑 A+++ Only{typeof cjCount === 'number' ? ` (${cjCount})` : ''}
                </button>
                <div className="inline-flex rounded border border-nv-border bg-nv-canvas p-0.5 font-mono text-[10px]">
                  {(['BALANCED', 'ULTRA_STRICT'] as const).map((cm) => (
                    <button
                      key={cm}
                      type="button"
                      onClick={() => setCrownJewelMode(cm)}
                      title={
                        cm === 'BALANCED'
                          ? 'Balanced A+++: OPT 1h PF 1.37 / +70.2% ROC (4/4), FUT 1h PF 1.53'
                          : 'Ultra A+++: adds Stage OK + 3d OI≤+2% (OPT 1h PF 1.44) or Stage-Aligned + 3b OI Squeeze (FUT 1h PF 1.91, 4/4)'
                      }
                      className={`px-1.5 py-0.5 rounded font-bold cursor-pointer ${
                        crownJewelMode === cm ? 'bg-amber-500 text-slate-950' : 'text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      {cm === 'BALANCED' ? 'Bal' : 'Ultra'}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={applyCrownJewelPreset}
                  title="Applies best-proven 1-lot executable targets, SL, exit mode, No-Overlap, and A+++ filter for this Mode & Timeframe"
                  className={`px-2 py-0.5 rounded border font-mono text-[10.5px] font-bold cursor-pointer ${
                    crownJewelOnly && dedupeMode === 'NO_OVERLAP'
                      ? 'border-amber-600 bg-amber-600 text-white'
                      : 'border-amber-500/50 bg-amber-500/15 text-amber-900 dark:text-amber-200'
                  }`}
                >
                  {crownJewelOnly && dedupeMode === 'NO_OVERLAP' ? '✓ Crown Jewel ON' : '1-Click Crown Jewel'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (presetActive) {
                      setDedupeMode('NONE');
                      setNoClimaxRvol(false);
                      setMaxVrpPct('');
                      setTightBasisOnly(false);
                      setAlignedOiOnly(false);
                      setMaxCapPerTrade('');
                    } else {
                      setDedupeMode('NO_OVERLAP');
                      setNoClimaxRvol(true);
                      if (journalMode === 'OPTIONS') {
                        setMaxVrpPct('8');
                      } else {
                        setTightBasisOnly(true);
                      }
                    }
                  }}
                  className={`px-2.5 py-0.5 rounded border font-mono text-[10.5px] font-bold cursor-pointer ${
                    presetActive ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {presetActive ? '✓ Discipline ON (Reset)' : '1-Click Discipline'}
                </button>
              </div>
            );
          })()}

          {data && data.droppedByDedupeCount > 0 && (
            <span className="px-1.5 py-0.5 rounded border border-nv-border bg-nv-canvas font-mono text-[10px] text-nv-ink-muted">
              {data.droppedByDedupeCount} overlaps skipped
            </span>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-600/40 bg-rose-500/10 px-3 py-2 text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="rounded-xl border border-nv-border bg-nv-surface p-10 text-center text-nv-ink-muted flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
          Replaying chronological {timeframe.toUpperCase()} option bars ({formatTargetTriple(targets)}%)...
        </div>
      ) : data && s ? (
        <>
          {/* 8-Card Primary Quant Scorecard + 4-Card Secondary Row */}
          <div className="space-y-2 tabular-nums">
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
                <div className="text-[10px] uppercase text-nv-ink-muted">Trades / Days</div>
                <div className="text-base font-mono font-bold text-nv-ink">
                  {s.totalTrades} <span className="text-[10px] font-normal text-nv-ink-muted">({s.tradingDays}d)</span>
                </div>
                <div className="text-[10px] text-nv-ink-muted">
                  {s.wins} T1W · {s.openTrades > 0 ? `${s.openTrades} Open` : `${s.losses} !T1`}
                </div>
              </div>
              <div
                className="rounded-lg border border-nv-border bg-nv-surface p-2.5"
                title={`Net Profit WR% (netPct > 0): ${s.netWinRatePct.toFixed(1)}% (aligns with Profit Factor & Futures Desk) | T1-Hit WR% (strictly hit T1 before SL): ${s.winRatePct.toFixed(1)}% | Closed-only Net WR%: ${s.closedWinRatePct.toFixed(1)}% (${s.closedTrades} closed, ${s.openTrades} open) | Green mark below T1: ${s.greenMarkMissedT1Count} trades | Touch +${activeTargets[0]}%: ${(s.touchT1Pct ?? s.touch10Pct).toFixed(1)}%`}
              >
                <div className="text-[10px] uppercase text-nv-ink-muted">Net Win %</div>
                <div className={`text-base font-mono font-bold ${s.netWinRatePct >= 60 ? 'text-emerald-700 dark:text-emerald-300' : 'text-nv-ink'}`}>
                  {s.netWinRatePct.toFixed(1)}%
                </div>
                <div className="text-[9.5px] text-nv-ink-muted leading-tight">
                  T1 {s.winRatePct.toFixed(1)}% · Touch {(s.touchT1Pct ?? s.touch10Pct).toFixed(1)}%
                  {s.openTrades > 0 ? ` · Clsd ${s.closedWinRatePct.toFixed(0)}%` : ''}
                </div>
              </div>
              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
                <div className="text-[10px] uppercase text-nv-ink-muted">Profit Factor</div>
                <div className={`text-base font-mono font-bold ${s.profitFactor >= 1.5 ? 'text-emerald-700 dark:text-emerald-300' : s.profitFactor < 1 ? 'text-rose-700 dark:text-rose-300' : 'text-amber-700 dark:text-amber-300'}`}>
                  {s.profitFactor.toFixed(2)}
                </div>
                <div className="text-[10px] text-nv-ink-muted">Payoff {s.payoffRatio.toFixed(2)}x</div>
              </div>
              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
                <div className="text-[10px] uppercase text-nv-ink-muted">Expectancy</div>
                <div className={`text-base font-mono font-bold ${s.expectancyPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                  {s.expectancyPct >= 0 ? '+' : ''}{s.expectancyPct.toFixed(2)}%
                </div>
                <div className="text-[10px] text-nv-ink-muted">Avg {s.expectancyR >= 0 ? '+' : ''}{s.expectancyR}R</div>
              </div>
              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
                <div className="text-[10px] uppercase text-nv-ink-muted">Sharpe / Sortino</div>
                <div className="text-base font-mono font-bold text-sky-700 dark:text-sky-300">
                  {s.tradingDays < 10 ? '— (<10d)' : `${s.sharpeRatio.toFixed(1)} / ${s.sortinoRatio.toFixed(1)}`}
                </div>
                <div className="text-[10px] text-nv-ink-muted">{s.tradingDays < 10 ? 'Need ≥10 trading days' : 'Annualized'}</div>
              </div>
              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
                <div className="text-[10px] uppercase text-nv-ink-muted">Calmar / Max DD</div>
                <div className="text-base font-mono font-bold text-nv-ink">
                  {s.calmarRatio.toFixed(1)} / <span className="text-rose-700 dark:text-rose-300">-{s.maxDrawdownPct.toFixed(0)}%</span>
                </div>
                <div className="text-[10px] text-nv-ink-muted">Peak-to-trough</div>
              </div>
              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
                <div className="text-[10px] uppercase text-nv-ink-muted">Compounded</div>
                <div className={`text-base font-mono font-bold ${s.totalCompoundedPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                  {s.totalCompoundedPct >= 0 ? '+' : ''}{s.totalCompoundedPct.toFixed(2)}%
                </div>
                <div className="text-[10px] text-nv-ink-muted">
                  {s.weightingMode === 'EQ_WT_DAILY'
                    ? 'Legacy eq-wt daily'
                    : s.weightingMode === 'FIXED_SLOT_PCT'
                    ? `${s.slotWeightPct ?? slotPct}% slot/trade`
                    : s.weightingMode === 'FIXED_RISK_PCT'
                    ? `${s.slotWeightPct ?? riskPct}% risk/trade`
                    : `Trade-wt (÷${s.maxTradesInDay ?? 1})`}
                </div>
              </div>
              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
                <div className="text-[10px] uppercase text-nv-ink-muted">Streaks (W/L)</div>
                <div className="text-base font-mono font-bold text-nv-ink">
                  <span className="text-emerald-700 dark:text-emerald-300">{s.maxWinStreak}W</span> /{' '}
                  <span className="text-rose-700 dark:text-rose-300">{s.maxLossStreak}L</span>
                </div>
                <div className="text-[10px] text-nv-ink-muted">Max consec.</div>
              </div>
            </div>

            <div className={`grid grid-cols-2 ${s.totalNetPnlInr != null && s.peakConcurrentCapitalInr != null ? 'md:grid-cols-6' : s.totalNetPnlInr != null ? 'md:grid-cols-5' : 'md:grid-cols-4'} gap-2 font-mono text-[11px]`}>
              {s.totalNetPnlInr != null && (
                <div className="rounded-lg border border-nv-border bg-nv-surface px-3 py-1.5 flex items-center justify-between" title={`Sum of ${s.lotsPerTrade ?? EXIT_MODE_LOT_COUNT[exitSplit]}-lot net profit across all filtered trades (using NSE F&O lot sizes)`}>
                  <span className="text-nv-ink-muted">Cum Profit ({s.lotsPerTrade ?? EXIT_MODE_LOT_COUNT[exitSplit]}L)</span>
                  <span className={`font-bold ${s.totalNetPnlInr >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                    {fmtInrSigned(s.totalNetPnlInr)}
                  </span>
                </div>
              )}
              {s.peakConcurrentCapitalInr != null && (
                <div
                  className="rounded-lg border border-nv-border bg-nv-surface px-3 py-1.5 flex flex-col justify-center"
                  title={`Peak simultaneous open capital (${s.lotsPerTrade ?? EXIT_MODE_LOT_COUNT[exitSplit]} lots/trade): ₹${s.peakConcurrentCapitalInr.toLocaleString('en-IN')} (${s.peakConcurrentDateIst ?? '—'} ${s.peakConcurrentAtIst ?? ''} IST · ${s.peakConcurrentTrades} open) | Peak Gross Day (no recycling): ₹${(s.peakDailyGrossCapitalInr ?? 0).toLocaleString('en-IN')} (${s.peakDailyGrossDateIst ?? '—'}) | Avg Gross Day: ₹${(s.avgDailyGrossCapitalInr ?? 0).toLocaleString('en-IN')} | ROC@GrossPeak: ${s.returnOnGrossPeakPct ?? '—'}%`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-nv-ink-muted">Cap Req ({s.lotsPerTrade ?? EXIT_MODE_LOT_COUNT[exitSplit]}L)</span>
                    <span className="font-bold text-amber-700 dark:text-amber-300">
                      {fmtInrCompact(s.peakConcurrentCapitalInr)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[9.5px] text-nv-ink-muted">
                    <span>Gross {fmtInrCompact(s.peakDailyGrossCapitalInr)}</span>
                    <span className={(s.returnOnPeakCapitalPct ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-300 font-bold' : 'text-rose-700 dark:text-rose-300 font-bold'}>
                      ROC {s.returnOnPeakCapitalPct != null ? `${s.returnOnPeakCapitalPct >= 0 ? '+' : ''}${s.returnOnPeakCapitalPct.toFixed(1)}%` : '—'}
                    </span>
                  </div>
                </div>
              )}
              <div className="rounded-lg border border-nv-border bg-nv-surface px-3 py-1.5 flex items-center justify-between">
                <span className="text-nv-ink-muted">MFE Capture</span>
                <span className="font-bold text-sky-700 dark:text-sky-300">{s.mfeCapturePct.toFixed(1)}%</span>
              </div>
              <div className="rounded-lg border border-nv-border bg-nv-surface px-3 py-1.5 flex items-center justify-between">
                <span className="text-nv-ink-muted">Avg MFE / MAE</span>
                <span className="font-bold text-nv-ink">
                  <span className="text-emerald-700 dark:text-emerald-300">+{s.avgMfePct}%</span> /{' '}
                  <span className="text-rose-700 dark:text-rose-300">{s.avgMaePct}%</span>
                </span>
              </div>
              <div className="rounded-lg border border-nv-border bg-nv-surface px-3 py-1.5 flex items-center justify-between">
                <span className="text-nv-ink-muted">Total Net Sum</span>
                <span className={`font-bold ${s.totalNetPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                  {s.totalNetPct >= 0 ? '+' : ''}{s.totalNetPct.toFixed(1)}%
                </span>
              </div>
              <div className="rounded-lg border border-nv-border bg-nv-surface px-3 py-1.5 flex items-center justify-between">
                <span className="text-nv-ink-muted">Hard SL Hit %</span>
                <span className={`font-bold ${s.hardSlRatePct >= 30 ? 'text-rose-700 dark:text-rose-300' : 'text-nv-ink'}`}>
                  {s.hardSlRatePct.toFixed(1)}%
                </span>
              </div>
            </div>
          </div>

          {/* Exit-Reason Breakdown Strip */}
          {s.totalTrades > 0 && s.exitBreakdown && (
            <div className="rounded-lg border border-nv-border bg-nv-surface px-3 py-2 flex flex-wrap items-center gap-1.5 font-mono text-[10.5px]">
              <span className="text-[10px] uppercase font-sans font-bold text-nv-ink-muted mr-1">Exit Mix:</span>
              {(
                [
                  { k: 'T3_COMPLETE', label: 'T3', cls: TONE_CLASSES.bull },
                  { k: 'T2_EXIT', label: 'T2 Exit', cls: TONE_CLASSES.bull },
                  { k: 'T1_EXIT', label: 'T1 Exit', cls: TONE_CLASSES.bull },
                  { k: 'T1_LOCK', label: 'T1 Lock', cls: TONE_CLASSES.tailwind },
                  { k: 'BE_STOP', label: 'BE Stop', cls: TONE_CLASSES.neutral },
                  { k: 'HARD_SL', label: 'Hard SL', cls: TONE_CLASSES.bear },
                  { k: 'OPEN_MARK', label: 'Open', cls: TONE_CLASSES.apex },
                  { k: 'EOD_MARK', label: 'EOD Mark', cls: TONE_CLASSES.caution },
                  { k: 'MAX_HOLD_MARK', label: 'Max Hold', cls: TONE_CLASSES.tailwind },
                ] as const
              )
                .filter((item) => (s.exitBreakdown[item.k] ?? 0) > 0)
                .map((item) => {
                  const cnt = s.exitBreakdown[item.k] ?? 0;
                  const pct = ((cnt / s.totalTrades) * 100).toFixed(1);
                  return (
                    <span key={item.k} className={`px-2 py-0.5 rounded border font-semibold ${item.cls}`}>
                      {item.label}: {cnt} ({pct}%)
                    </span>
                  );
                })}
              {s.greenMarkMissedT1Count > 0 && (
                <span
                  className="ml-auto text-[10px] text-amber-700 dark:text-amber-300 font-semibold"
                  title="Trades ending EOD/MaxHold/Open in profit (netPct > 0) without ever touching T1 — previously counted as losses in Real Win %."
                >
                  {s.greenMarkMissedT1Count} green below T1
                </span>
              )}
            </div>
          )}

          {/* Equity Curve & Drawdown */}
          <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-2">
            <div className="flex items-center gap-1.5 font-bold text-nv-ink">
              <TrendingUp className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              Cumulative Equity &amp; Underwater Drawdown Curve
            </div>
            <EquityDrawdownChart points={data.equityCurve} />
          </div>

          {/* Automated Insights Strip */}
          {data.insights.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
              {data.insights.map((ins, i) => (
                <div
                  key={`${ins.title}_${i}`}
                  className={`rounded-lg border p-2.5 text-[11px] ${
                    ins.tone === 'positive'
                      ? 'border-emerald-600/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                      : ins.tone === 'warning'
                      ? 'border-amber-600/35 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                      : 'border-nv-border bg-nv-surface text-nv-ink-2'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-bold mb-0.5">
                    <Lightbulb className="w-3.5 h-3.5 shrink-0" />
                    {ins.title}
                  </div>
                  <div className="opacity-90">{ins.detail}</div>
                </div>
              ))}
            </div>
          )}

          {/* 15m Time-of-Day Heatmap */}
          {data.timeOfDay.length > 0 && (
            <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-bold text-nv-ink">
                  <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  15-Minute Time-of-Day Heatmap (IST Slots)
                </div>
                <span className="text-[10px] font-mono text-nv-ink-muted">
                  Golden Hour (≥60% WR &amp; +Net) · Chop Zone (&lt;40% WR or negative expectancy)
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2">
                {data.timeOfDay.map((slot) => (
                  <div
                    key={slot.slot15mIst}
                    className={`rounded-lg border p-2 font-mono text-[10.5px] tabular-nums ${
                      slot.tag === 'GOLDEN_HOUR'
                        ? 'border-emerald-600/40 bg-emerald-500/10'
                        : slot.tag === 'CHOP_ZONE'
                        ? 'border-rose-600/35 bg-rose-500/10'
                        : 'border-nv-border bg-nv-canvas'
                    }`}
                  >
                    <div className="flex items-center justify-between font-bold text-nv-ink">
                      <span>{slot.slot15mIst}</span>
                      <span className="text-[9.5px] text-nv-ink-muted">{slot.trades}t</span>
                    </div>
                    <div className={`font-bold mt-0.5 ${slot.avgNetPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                      {slot.winRatePct.toFixed(0)}% · {slot.avgNetPct >= 0 ? '+' : ''}{slot.avgNetPct.toFixed(1)}%
                    </div>
                    <div className="text-[9.5px] text-nv-ink-muted">
                      PF {slot.profitFactor} · SL {slot.hardSlRatePct}%
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 6-Dimension Edge Attribution Matrix */}
          <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-nv-ink">Edge Attribution Matrix</div>
              <div className="inline-flex flex-wrap rounded-lg bg-nv-canvas border border-nv-border p-0.5 text-[10.5px]">
                {MATRIX_TABS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setMatrixTab(t.id)}
                    className={`px-2.5 py-1 rounded font-semibold cursor-pointer ${
                      matrixTab === t.id
                        ? 'bg-indigo-600 dark:bg-indigo-500 text-white font-bold'
                        : 'text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse tabular-nums">
                <thead className="bg-nv-canvas border-b border-nv-border text-[10px]">
                  <tr>
                    <SortableTh label={matrixTab} sortKey="bucket" sort={attrSort} onSort={onSortAttr} defaultDir="asc" className="px-3" />
                    <SortableTh label="Trades" sortKey="trades" sort={attrSort} onSort={onSortAttr} align="right" />
                    <SortableTh label="Real WR%" sortKey="winRatePct" sort={attrSort} onSort={onSortAttr} align="right" />
                    <SortableTh label="Avg Net%" sortKey="avgNetPct" sort={attrSort} onSort={onSortAttr} align="right" />
                    <SortableTh label="PF" sortKey="profitFactor" sort={attrSort} onSort={onSortAttr} align="right" />
                    <SortableTh label="Hard SL%" sortKey="hardSlRatePct" sort={attrSort} onSort={onSortAttr} align="right" />
                    <SortableTh label="Avg MFE%" sortKey="avgMfePct" sort={attrSort} onSort={onSortAttr} align="right" className="px-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/50 font-mono text-[11px]">
                  {matrixRows.map((row) => (
                    <tr key={row.bucket} className="hover:bg-nv-canvas/60">
                      <td className="px-3 py-1.5 font-sans font-semibold text-nv-ink">{row.bucket}</td>
                      <td className="px-2 py-1.5 text-right text-nv-ink-2">{row.trades}</td>
                      <td className="px-2 py-1.5 text-right font-bold text-nv-ink">{row.winRatePct.toFixed(1)}%</td>
                      <td className={`px-2 py-1.5 text-right font-bold ${row.avgNetPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                        {row.avgNetPct >= 0 ? '+' : ''}{row.avgNetPct.toFixed(2)}%
                      </td>
                      <td className="px-2 py-1.5 text-right text-nv-ink-2">{row.profitFactor.toFixed(2)}</td>
                      <td className={`px-2 py-1.5 text-right ${row.hardSlRatePct >= 30 ? 'text-rose-700 dark:text-rose-300 font-bold' : 'text-nv-ink-muted'}`}>
                        {row.hardSlRatePct.toFixed(1)}%
                      </td>
                      <td className="px-3 py-1.5 text-right text-emerald-700 dark:text-emerald-300">+{row.avgMfePct.toFixed(1)}%</td>
                    </tr>
                  ))}
                  {matrixRows.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-3 py-4 text-center text-nv-ink-muted font-sans">
                        No trades match this slice.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Day-by-Day Expandable Trade Log */}
          <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
            <div className="px-3 py-2 border-b border-nv-border font-bold text-nv-ink">
              Day-by-Day Performance &amp; Expandable Trade Log ({data.daily.length} trading days)
            </div>
            <table className="w-full text-left border-collapse tabular-nums">
              <thead className="bg-nv-canvas border-b border-nv-border text-[10px] uppercase text-nv-ink-muted">
                <tr>
                  <th className="px-3 py-2">Date (IST)</th>
                  <th className="px-2 py-2 text-center">Trades (Wt%)</th>
                  <th className="px-2 py-2 text-right">Real WR%</th>
                  <th className="px-2 py-2 text-center">A++ / ORB✓</th>
                  <th className="px-2 py-2 text-right">Avg/Trade%</th>
                  <th className="px-2 py-2 text-right">Wtd Day%</th>
                  <th className="px-2 py-2 text-right">Cum Comp%</th>
                  <th className="px-2 py-2 text-right" title="Gross capital entered on this IST date (1 lot/trade, zero recycling) / simultaneous peak open capital incl. multi-day carry">Day Cap · Peak</th>
                  <th className="px-2 py-2 text-right" title="1-lot net ₹ profit summed across trades entered on this date">Day Profit</th>
                  <th className="px-3 py-2 text-right" title="Running cumulative 1-lot net ₹ profit across sessions">Cum Profit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/50 font-mono text-[11px]">
                {data.daily.map((d) => {
                  const isOpen = expandedDate === d.dateIst;
                  const showTradePnl = journalMode === 'FUTURES' || d.tradeDetails.some((t) => t.netPnlInr != null);
                  return (
                    <React.Fragment key={d.dateIst}>
                      <tr
                        onClick={() => setExpandedDate(isOpen ? null : d.dateIst)}
                        className="hover:bg-nv-canvas/60 cursor-pointer"
                      >
                        <td className="px-3 py-2 font-bold text-nv-ink flex items-center gap-1.5">
                          {isOpen ? (
                            <ChevronDown className="w-3.5 h-3.5 text-indigo-500" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-nv-ink-muted" />
                          )}
                          {d.dateIst}
                        </td>
                        <td className="px-2 py-2 text-center">
                          {d.trades} ({d.wins}W){' '}
                          <span className="text-[9.5px] text-nv-ink-muted">· {d.dayWeightPct?.toFixed(0) ?? 100}%</span>
                        </td>
                        <td className="px-2 py-2 text-right font-bold">{d.winRatePct.toFixed(1)}%</td>
                        <td className="px-2 py-2 text-center text-nv-ink-2">
                          {d.apexPlusPlusCount} / {d.orbCount}
                        </td>
                        <td className={`px-2 py-2 text-right ${(d.avgTradePct ?? d.dayNetPct) >= 0 ? 'text-emerald-700/80 dark:text-emerald-300/80' : 'text-rose-700/80 dark:text-rose-300/80'}`}>
                          {(d.avgTradePct ?? d.dayNetPct) >= 0 ? '+' : ''}{(d.avgTradePct ?? d.dayNetPct).toFixed(2)}%
                        </td>
                        <td className={`px-2 py-2 text-right font-bold ${d.dayNetPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                          {d.dayNetPct >= 0 ? '+' : ''}{d.dayNetPct.toFixed(2)}%
                        </td>
                        <td className={`px-2 py-2 text-right font-bold ${d.cumulativeEquityPct >= 0 ? 'text-sky-700 dark:text-sky-300' : 'text-rose-700 dark:text-rose-300'}`}>
                          {d.cumulativeEquityPct >= 0 ? '+' : ''}{d.cumulativeEquityPct.toFixed(2)}%
                        </td>
                        <td
                          className="px-2 py-2 text-right whitespace-nowrap"
                          title={
                            d.grossCapitalInr != null
                              ? `Gross entries: ₹${d.grossCapitalInr.toLocaleString('en-IN')} | Peak simultaneous open: ₹${(d.peakConcurrentCapitalInr ?? 0).toLocaleString('en-IN')} (${d.peakConcurrentTrades} open${d.carryInTrades > 0 ? `, ${d.carryInTrades} carried in` : ''})`
                              : undefined
                          }
                        >
                          {d.grossCapitalInr != null ? (
                            <div className="leading-tight">
                              <div className="font-bold text-amber-700 dark:text-amber-300">{fmtInrCompact(d.grossCapitalInr)}</div>
                              <div className="text-[9px] text-nv-ink-muted">
                                Pk {fmtInrCompact(d.peakConcurrentCapitalInr)}
                                {d.carryInTrades > 0 ? ` · +${d.carryInTrades}c` : d.peakConcurrentTrades > 0 ? ` · ${d.peakConcurrentTrades}o` : ''}
                              </div>
                            </div>
                          ) : '—'}
                        </td>
                        <td className={`px-2 py-2 text-right font-bold whitespace-nowrap ${d.dayPnlInr == null ? 'text-nv-ink-muted' : d.dayPnlInr >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                          {fmtInrSigned(d.dayPnlInr)}
                        </td>
                        <td className={`px-3 py-2 text-right font-bold whitespace-nowrap ${d.cumulativePnlInr == null ? 'text-nv-ink-muted' : d.cumulativePnlInr >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                          {fmtInrSigned(d.cumulativePnlInr)}
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-nv-canvas/70">
                          <td colSpan={10} className="p-2.5">
                            <div className="overflow-x-auto">
                              <table className="w-full text-[10.5px] font-mono border-collapse">
                                <thead>
                                  <tr className="text-[9.5px] uppercase text-nv-ink-muted border-b border-nv-border">
                                    <th className="py-1 px-2">Time</th>
                                    <th className="py-1 px-2">Ticker</th>
                                    <th className="py-1 px-2">Side</th>
                                    <th className="py-1 px-2">Grade</th>
                                    <th className="py-1 px-2 text-center">Stars</th>
                                    {timeframe !== '15m' && (
                                      <th className="py-1 px-2 text-center">Hold / DTE</th>
                                    )}
                                    <th className="py-1 px-2 text-right">Entry → Exit</th>
                                    {showTradePnl && (
                                      <>
                                        <th className="py-1 px-2 text-right">Lot</th>
                                        <th className="py-1 px-2 text-right">Cap ₹</th>
                                        <th className="py-1 px-2 text-right">Net ₹/Lot</th>
                                      </>
                                    )}
                                    <th className="py-1 px-2">Reason</th>
                                    <th className="py-1 px-2 text-right">Net%</th>
                                    <th className="py-1 px-2 text-right">MFE / MAE</th>
                                    <th className="py-1 px-2 text-right">Actions</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-nv-border/40">
                                  {d.tradeDetails.map((t) => (
                                    <tr key={t.id} className="hover:bg-nv-surface/70">
                                      <td className="py-1 px-2 text-nv-ink-2">{t.entryTimeIst}</td>
                                      <td className="py-1 px-2 font-bold text-nv-ink">
                                        {t.ticker}
                                        {t.orbConfluence && (
                                          <span className="ml-1 text-[9px] text-sky-700 dark:text-sky-300">ORB✓</span>
                                        )}
                                      </td>
                                      <td className={`py-1 px-2 font-bold ${t.side === 'LONG' ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                                        {t.side}
                                      </td>
                                      <td className="py-1 px-2 font-bold text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                                        {t.isCrownJewel ? (
                                          <span
                                            title={`A+++ ${t.isCrownJewelUltra ? 'ULTRA' : 'BALANCED'} (${(t.crownJewelReasons ?? []).join(', ')})\nStage: ${t.stage ?? '—'} · Ext: ${t.extFromEma20Atr ?? '—'} ATR · 3d OI: ${t.prior3dOiChgPct ?? '—'}% · 3b OI: ${t.intraOiChg3bPct ?? '—'}%`}
                                            className="px-1.5 py-0.5 rounded border border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-300"
                                          >
                                            {t.isCrownJewelUltra ? 'A+++U' : 'A+++'}
                                          </span>
                                        ) : (
                                          <span
                                            title={`Stage: ${t.stage ?? '—'} · Ext: ${t.extFromEma20Atr ?? '—'} ATR · 3d OI: ${t.prior3dOiChgPct ?? '—'}% · 3b OI: ${t.intraOiChg3bPct ?? '—'}%`}
                                          >
                                            {t.grade}
                                          </span>
                                        )}
                                        <span className="ml-1 text-[8.5px] px-1 py-0.5 rounded bg-nv-surface border border-nv-border text-nv-ink-muted font-normal">
                                          {TIMEFRAME_META[timeframe].trackShort}
                                        </span>
                                      </td>
                                      <td className="py-1 px-2 text-center text-amber-600 dark:text-amber-300">{t.stars}★</td>
                                      {timeframe !== '15m' && (
                                        <td className="py-1 px-2 text-center text-nv-ink-muted whitespace-nowrap">
                                          {t.holdDays ?? 1}d / {t.dteAtEntry ?? '—'}d
                                        </td>
                                      )}
                                      <td className="py-1 px-2 text-right text-nv-ink-2">
                                        ₹{t.entryPx} → ₹{t.exitPx}
                                      </td>
                                      {showTradePnl && (
                                        <>
                                          <td className="py-1 px-2 text-right text-nv-ink-2">{t.lotSize ?? '—'}</td>
                                          <td className="py-1 px-2 text-right text-amber-700 dark:text-amber-300 whitespace-nowrap" title={t.capitalRequiredInr != null ? `₹${t.capitalRequiredInr.toLocaleString('en-IN')}` : undefined}>
                                            {fmtInrCompact(t.capitalRequiredInr)}
                                          </td>
                                          <td className={`py-1 px-2 text-right font-bold ${(t.netPnlInr ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                                            {fmtInrSigned(t.netPnlInr)}
                                          </td>
                                        </>
                                      )}
                                      <td className="py-1 px-2">
                                        <span className={`px-1.5 py-0.5 rounded border text-[9px] font-bold ${EXIT_REASON_STYLE[t.exitReason] ?? TONE_CLASSES.neutral}`}>
                                          {t.exitReason}
                                        </span>
                                      </td>
                                      <td className={`py-1 px-2 text-right font-bold ${t.netPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                                        {t.netPct >= 0 ? '+' : ''}{t.netPct.toFixed(2)}%
                                      </td>
                                      <td className="py-1 px-2 text-right text-nv-ink-muted">
                                        +{t.mfePct.toFixed(1)}% / {t.maePct.toFixed(1)}%
                                      </td>
                                      <td className="py-1 px-2 text-right whitespace-nowrap space-x-1">
                                        <button
                                          type="button"
                                          onClick={() => onInspectStock(t.ticker)}
                                          className="px-1.5 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink-2 hover:text-nv-ink cursor-pointer"
                                        >
                                          Inspect
                                        </button>
                                        {onOpenChart && (
                                          <button
                                            type="button"
                                            onClick={() => onOpenChart(t.ticker)}
                                            className="px-1.5 py-0.5 rounded border border-indigo-600/35 bg-indigo-500/10 text-indigo-700 dark:text-indigo-200 cursor-pointer"
                                          >
                                            Chart
                                          </button>
                                        )}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </div>
  );
};
