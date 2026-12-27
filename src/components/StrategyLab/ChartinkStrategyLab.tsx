import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  Bookmark,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  ListPlus,
  Play,
  Plus,
  Send,
  Share2,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  buildChartinkShareUrl,
  decodeChartinkShareParam,
} from '../../../shared/chartinkShareLink';
import { evaluateStockEthicalCompliance } from '../../../shared/ethicalScreening';
import { useEthicalMode } from '../../hooks/useEthicalMode';
import { trackClientEvent } from '../../hooks/useClientTracker';
import type { StockRecord } from '../../types/market';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { auth } from '../../lib/firebase';
import {
  CHARTINK_TEMPLATES,
  cloneChartinkNode,
  createDefaultClause,
  formatChartinkGroup,
  isRangeOp,
  isWithinOp,
  moveChildInGroup,
  nextRuleId,
  OPERAND_META,
  parseEnglishToChartinkGroup,
  RULE_OP_LABELS,
  RULE_TIMEFRAMES,
  type ChartinkBacktestResult,
  type ChartinkClause,
  type ChartinkGroup,
  type ChartinkSavedScan,
  type ChartinkScanMatch,
  type ChartinkUniverse,
  type OperandKind,
  type OperandSpec,
  type RuleOp,
  type RuleTimeframe,
} from '../../../shared/chartinkRuleTypes';

interface ChartinkStrategyLabProps {
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
  onSendToChartsWatchlist?: (name: string, tickers: string[]) => void;
  stocks?: StockRecord[];
}

const OPERAND_GROUPS = Array.from(
  Object.entries(OPERAND_META).reduce((acc, [kind, meta]) => {
    const list = acc.get(meta.group) ?? [];
    list.push({ kind: kind as OperandKind, label: meta.label });
    acc.set(meta.group, list);
    return acc;
  }, new Map<string, Array<{ kind: OperandKind; label: string }>>())
);

async function maybeOwnerFetch(url: string, init?: RequestInit): Promise<Response> {
  const token = auth.currentUser ? await auth.currentUser.getIdToken() : '';
  return fetch(url, {
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
}

const OperandEditor: React.FC<{
  value: OperandSpec;
  onChange: (next: OperandSpec) => void;
}> = ({ value, onChange }) => {
  const meta = OPERAND_META[value.kind];
  if (value.kind === 'number') {
    return (
      <span className="inline-flex items-center gap-1">
        <select
          value={value.kind}
          onChange={(e) => {
            const k = e.target.value as OperandKind;
            onChange({
              kind: k,
              timeframe: value.timeframe,
              offset: 0,
              ...(OPERAND_META[k].hasPeriod ? { period: OPERAND_META[k].defaultPeriod } : {}),
              ...(k === 'number' ? { value: 50 } : {}),
            });
          }}
          className="h-7 px-1.5 rounded border border-nv-border bg-nv-surface text-nv-ink text-[11px] font-semibold"
        >
          {OPERAND_GROUPS.map(([grp, items]) => (
            <optgroup key={grp} label={grp}>
              {items.map((it) => (
                <option key={it.kind} value={it.kind}>
                  {it.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <input
          type="number"
          step="any"
          value={value.value ?? 0}
          onChange={(e) => onChange({ ...value, value: Number(e.target.value) })}
          className="w-16 h-7 px-1.5 rounded border border-nv-border bg-nv-canvas text-nv-ink text-[11px] font-mono"
        />
      </span>
    );
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <input
        type="number"
        step="0.1"
        min="0.1"
        max="10"
        title="Multiplier (e.g. 1.5 for 1.5× volume)"
        value={value.mult ?? 1}
        onChange={(e) => onChange({ ...value, mult: Number(e.target.value) || 1 })}
        className="w-11 h-7 px-1 rounded border border-nv-border bg-nv-canvas text-nv-ink text-[10.5px] font-mono text-center"
      />
      <span className="text-[10px] text-nv-ink-muted">×</span>
      <select
        value={value.timeframe}
        onChange={(e) => onChange({ ...value, timeframe: e.target.value as RuleTimeframe })}
        className="h-7 px-1 rounded border border-nv-border bg-nv-surface text-nv-ink text-[11px] font-mono"
      >
        {RULE_TIMEFRAMES.map((tf) => (
          <option key={tf.id} value={tf.id}>
            {tf.shortLabel}
          </option>
        ))}
      </select>
      <select
        value={value.offset}
        onChange={(e) => onChange({ ...value, offset: Number(e.target.value) })}
        className="h-7 px-1 rounded border border-nv-border bg-nv-surface text-nv-ink text-[11px]"
      >
        <option value={0}>Latest</option>
        <option value={1}>1 bar ago</option>
        <option value={2}>2 bars ago</option>
        <option value={3}>3 bars ago</option>
        <option value={5}>5 bars ago</option>
        <option value={10}>10 bars ago</option>
        <option value={20}>20 bars ago</option>
      </select>
      <select
        value={value.kind}
        onChange={(e) => {
          const k = e.target.value as OperandKind;
          onChange({
            kind: k,
            timeframe: value.timeframe,
            offset: value.offset,
            mult: 1,
            ...(OPERAND_META[k].hasPeriod ? { period: OPERAND_META[k].defaultPeriod } : {}),
            ...(k === 'number' ? { value: 50 } : {}),
          });
        }}
        className="h-7 px-1.5 rounded border border-nv-border bg-nv-surface text-nv-ink text-[11px] font-semibold"
      >
        {OPERAND_GROUPS.map(([grp, items]) => (
          <optgroup key={grp} label={grp}>
            {items.map((it) => (
              <option key={it.kind} value={it.kind}>
                {it.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {meta.hasPeriod && (
        <input
          type="number"
          min={2}
          max={250}
          value={value.period ?? meta.defaultPeriod ?? 14}
          onChange={(e) => onChange({ ...value, period: Math.max(2, Number(e.target.value) || 14) })}
          title="Indicator period"
          className="w-12 h-7 px-1 rounded border border-nv-border bg-nv-canvas text-nv-ink text-[11px] font-mono text-center"
        />
      )}
    </span>
  );
};

export const ChartinkStrategyLab: React.FC<ChartinkStrategyLabProps> = ({
  onInspectStock,
  onOpenChart,
  onSendToChartsWatchlist,
  stocks = [],
}) => {
  const { ethicalOnly, toggle: toggleEthical } = useEthicalMode();
  const [sharedCopied, setSharedCopied] = useState(false);
  const [scanName, setScanName] = useState(CHARTINK_TEMPLATES[1].name);
  const [universe, setUniverse] = useState<ChartinkUniverse>('FNO');
  const [group, setGroup] = useState<ChartinkGroup>(CHARTINK_TEMPLATES[1].group);
  const [englishText, setEnglishText] = useState('');
  const [viewMode, setViewMode] = useState<'RESULTS' | 'BACKTEST'>('RESULTS');

  const [scanning, setScanning] = useState(false);
  const [scanMeta, setScanMeta] = useState<{ elapsedMs: number; symbolsScanned: number; matchCount: number } | null>(null);
  const [clausePassCounts, setClausePassCounts] = useState<Record<string, number>>({});
  const [autoRefreshSec, setAutoRefreshSec] = useState<number>(0);
  const [matches, setMatches] = useState<ChartinkScanMatch[]>([]);
  const [copied, setCopied] = useState(false);
  const [copiedRule, setCopiedRule] = useState(false);
  const [banner, setBanner] = useState<{ ok: boolean; text: string } | null>(null);

  const [savedScans, setSavedScans] = useState<ChartinkSavedScan[]>([]);
  const [btParams, setBtParams] = useState({
    timeframe: '1d' as RuleTimeframe,
    direction: 'LONG' as 'LONG' | 'SHORT',
    targetPct: 6,
    slPct: 3,
    maxHoldBars: 10,
    lookbackBars: 120,
    costPct: 0.15,
  });
  const [btLoading, setBtLoading] = useState(false);
  const [btResult, setBtResult] = useState<ChartinkBacktestResult | null>(null);

  const rulePreview = useMemo(() => formatChartinkGroup(group), [group]);

  const stockMetaByTicker = useMemo(() => {
    const map = new Map<string, StockRecord>();
    for (const s of stocks) map.set(s.ticker.toUpperCase(), s);
    return map;
  }, [stocks]);

  const displayedMatches = useMemo(() => {
    if (!ethicalOnly) return matches;
    return matches.filter((m) => {
      const s = stockMetaByTicker.get(m.symbol.toUpperCase());
      const sf = s?.statementFundamentals;
      const grossDebtCr =
        sf && typeof sf.netDebtCr === 'number'
          ? Math.max(0, sf.netDebtCr + (typeof sf.cashCr === 'number' ? sf.cashCr : 0))
          : null;
      return (
        evaluateStockEthicalCompliance({
          ticker: m.symbol,
          name: s?.name,
          sector: s?.sector ?? undefined,
          industry: s?.industry,
          basicIndustry: s?.basicIndustry,
          totalDebtCr: grossDebtCr,
          marketCapCr: s?.marketCapCr,
        }).status !== 'NON_COMPLIANT'
      );
    });
  }, [matches, ethicalOnly, stockMetaByTicker]);

  const loadSaved = useCallback(async () => {
    try {
      const r = await fetch('/api/scanner/chartink/saved');
      const j = (await r.json()) as { ok?: boolean; scans?: ChartinkSavedScan[] };
      if (j.ok && Array.isArray(j.scans)) setSavedScans(j.scans);
    } catch {
      // non-fatal
    }
  }, []);

  const runScan = useCallback(
    async (overrideGroup?: ChartinkGroup, overrideUniverse?: ChartinkUniverse) => {
      setScanning(true);
      setBanner(null);
      try {
        const res = await fetch('/api/scanner/chartink/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            group: overrideGroup ?? group,
            universe: overrideUniverse ?? universe,
          }),
        });
        const j = (await res.json()) as {
          ok?: boolean;
          elapsedMs?: number;
          symbolsScanned?: number;
          matchCount?: number;
          clausePassCounts?: Record<string, number>;
          matches?: ChartinkScanMatch[];
          error?: string;
        };
        if (!res.ok || !j.ok) throw new Error(j.error || `HTTP ${res.status}`);
        setMatches(j.matches ?? []);
        setClausePassCounts(j.clausePassCounts ?? {});
        setScanMeta({
          elapsedMs: j.elapsedMs ?? 0,
          symbolsScanned: j.symbolsScanned ?? 0,
          matchCount: j.matchCount ?? 0,
        });
        setViewMode('RESULTS');
      } catch (err) {
        setBanner({ ok: false, text: err instanceof Error ? err.message : 'Scan failed.' });
      } finally {
        setScanning(false);
      }
    },
    [group, universe]
  );

  const runBacktest = async () => {
    setBtLoading(true);
    setBanner(null);
    setViewMode('BACKTEST');
    try {
      const res = await fetch('/api/scanner/chartink/backtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ group, universe, bt: btParams }),
      });
      const j = (await res.json()) as ChartinkBacktestResult;
      if (!res.ok || !j.ok) throw new Error(j.error || `HTTP ${res.status}`);
      setBtResult(j);
    } catch (err) {
      setBanner({ ok: false, text: err instanceof Error ? err.message : 'Backtest failed.' });
    } finally {
      setBtLoading(false);
    }
  };

  const handlePushToWatchlist = (tickers: string[], labelSuffix?: string) => {
    const clean = Array.from(new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean)));
    if (clean.length === 0) {
      setBanner({ ok: false, text: 'No matched tickers to push to a watchlist.' });
      return;
    }
    const baseName = scanName.trim() || 'No-Code Screen';
    const fullName = labelSuffix ? `${baseName} · ${labelSuffix}` : baseName;
    if (onSendToChartsWatchlist) {
      onSendToChartsWatchlist(fullName, clean);
      setBanner({ ok: true, text: `Pushed ${clean.length} stocks to watchlist "${fullName}".` });
    } else {
      void navigator.clipboard.writeText(clean.join(', '));
      setBanner({ ok: true, text: `Copied ${clean.length} tickers to clipboard.` });
    }
  };

  const handleSaveScan = async () => {
    setBanner(null);
    try {
      const res = await maybeOwnerFetch('/api/scanner/chartink/saved', {
        method: 'POST',
        body: JSON.stringify({
          name: scanName,
          universe,
          group,
          lastMatchCount: scanMeta?.matchCount,
        }),
      });
      const j = (await res.json()) as { ok?: boolean; scans?: ChartinkSavedScan[]; error?: string };
      if (!res.ok || !j.ok) throw new Error(j.error || 'Owner sign-in required to save scans.');
      if (j.scans) setSavedScans(j.scans);
      setBanner({ ok: true, text: `Saved "${scanName}".` });
    } catch (err) {
      setBanner({ ok: false, text: err instanceof Error ? err.message : 'Save failed.' });
    }
  };

  const handleDeleteSaved = async (id: string) => {
    const res = await maybeOwnerFetch(`/api/scanner/chartink/saved/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const j = (await res.json()) as { ok?: boolean; scans?: ChartinkSavedScan[] };
    if (j.ok && j.scans) setSavedScans(j.scans);
  };

  const handleSendTelegram = async () => {
    setBanner(null);
    try {
      const res = await maybeOwnerFetch('/api/scanner/chartink/alert-telegram', {
        method: 'POST',
        body: JSON.stringify({ name: scanName, universe, group }),
      });
      const j = (await res.json()) as { ok?: boolean; sent?: number; matchCount?: number; error?: string };
      if (!res.ok || !j.ok) throw new Error(j.error || 'Owner sign-in required for Telegram alerts.');
      setBanner({ ok: true, text: `Sent ${j.matchCount ?? 0} matches to ${j.sent} Telegram chat(s)!` });
    } catch (err) {
      setBanner({ ok: false, text: err instanceof Error ? err.message : 'Telegram alert failed.' });
    }
  };

  const handleParseEnglish = () => {
    if (!englishText.trim()) return;
    const parsed = parseEnglishToChartinkGroup(englishText, '1d');
    setGroup(parsed);
    setScanName(englishText.trim().slice(0, 48));
    void runScan(parsed, universe);
  };

  const exportCsv = () => {
    const rows = [
      ['Symbol', 'Close', 'ChangePct', 'Volume', 'VolRatio20', 'RSI14', 'Date'],
      ...matches.map((m) => [
        m.symbol,
        m.close,
        m.changePct,
        m.volume,
        m.volRatio20 ?? '',
        m.rsi14 ?? '',
        m.barTimeIso,
      ]),
    ];
    const blob = new Blob([rows.map((r) => r.join(',')).join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `nocode_scan_${scanName.replace(/[^a-z0-9]/gi, '_').toLowerCase()}.csv`;
    a.click();
  };

  const updateGroupNode = (
    node: ChartinkGroup,
    targetId: string,
    updater: (n: ChartinkGroup | ChartinkClause) => ChartinkGroup | ChartinkClause | null
  ): ChartinkGroup => {
    const nextChildren: Array<ChartinkClause | ChartinkGroup> = [];
    for (const ch of node.children) {
      if (ch.id === targetId) {
        const res = updater(ch);
        if (res) nextChildren.push(res);
      } else if (ch.type === 'group') {
        nextChildren.push(updateGroupNode(ch, targetId, updater));
      } else {
        nextChildren.push(ch);
      }
    }
    return { ...node, children: nextChildren };
  };

  const duplicateNodeAfter = (node: ChartinkGroup, targetId: string): ChartinkGroup => {
    const nextChildren: Array<ChartinkClause | ChartinkGroup> = [];
    for (const ch of node.children) {
      if (ch.id === targetId) {
        nextChildren.push(ch);
        nextChildren.push(cloneChartinkNode(ch));
      } else if (ch.type === 'group') {
        nextChildren.push(duplicateNodeAfter(ch, targetId));
      } else {
        nextChildren.push(ch);
      }
    }
    return { ...node, children: nextChildren };
  };

  const renderGroup = (g: ChartinkGroup, isRoot = false) => (
    <div
      key={g.id}
      className={`rounded-lg border p-2 space-y-1.5 transition-opacity ${
        g.disabled ? 'opacity-50' : ''
      } ${
        isRoot ? 'bg-nv-surface border-nv-border' : 'bg-nv-canvas/80 border-nv-accent/35 ml-3'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-nv-ink-muted">{isRoot ? 'Stock passes' : 'Sub-group passes'}</span>
          <select
            value={g.mode}
            onChange={(e) => {
              const mode = e.target.value as 'ALL' | 'ANY' | 'NONE';
              setGroup((prev) =>
                isRoot ? { ...prev, mode } : updateGroupNode(prev, g.id, (n) => ({ ...(n as ChartinkGroup), mode }))
              );
            }}
            className="h-6 px-1.5 rounded border border-nv-accent/45 bg-nv-accent/10 text-nv-accent font-bold text-[11px]"
          >
            <option value="ALL">ALL (AND)</option>
            <option value="ANY">ANY (OR)</option>
            <option value="NONE">NONE (NOT)</option>
          </select>
          <span className="text-nv-ink-muted">of the below filters</span>
          {isRoot && (
            <>
              <span className="text-nv-ink-muted">in</span>
              <select
                value={universe}
                onChange={(e) => setUniverse(e.target.value as ChartinkUniverse)}
                className="h-6 px-1.5 rounded border border-nv-border bg-nv-canvas text-nv-ink font-semibold text-[11px]"
              >
                <option value="FNO">F&amp;O (~217)</option>
                <option value="NIFTY_50">Nifty 50</option>
                <option value="NIFTY_500">Nifty 500</option>
                <option value="ALL">All Cached (579)</option>
              </select>
            </>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              const clause = createDefaultClause('1d');
              setGroup((prev) =>
                isRoot
                  ? { ...prev, children: [...prev.children, clause] }
                  : updateGroupNode(prev, g.id, (n) => ({
                      ...(n as ChartinkGroup),
                      children: [...(n as ChartinkGroup).children, clause],
                    }))
              );
            }}
            className="inline-flex items-center gap-1 h-6 px-2 rounded border border-nv-border bg-nv-canvas text-[10.5px] font-semibold text-nv-ink hover:border-nv-accent cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            Filter
          </button>
          <button
            type="button"
            onClick={() => {
              const sub: ChartinkGroup = {
                type: 'group',
                id: nextRuleId('sub'),
                mode: 'ANY',
                children: [createDefaultClause('1d')],
              };
              setGroup((prev) =>
                isRoot
                  ? { ...prev, children: [...prev.children, sub] }
                  : updateGroupNode(prev, g.id, (n) => ({
                      ...(n as ChartinkGroup),
                      children: [...(n as ChartinkGroup).children, sub],
                    }))
              );
            }}
            className="inline-flex items-center gap-1 h-6 px-2 rounded border border-nv-border bg-nv-canvas text-[10.5px] font-semibold text-nv-ink-2 hover:text-nv-ink cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            Sub-Group
          </button>
          {!isRoot && (
            <>
              <button
                type="button"
                onClick={() =>
                  setGroup((prev) =>
                    updateGroupNode(prev, g.id, (n) => ({ ...(n as ChartinkGroup), disabled: !n.disabled }))
                  )
                }
                className="p-1 text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                title={g.disabled ? 'Enable group' : 'Mute group'}
              >
                {g.disabled ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
              </button>
              <button
                type="button"
                onClick={() => setGroup((prev) => moveChildInGroup(prev, g.id, 'up'))}
                className="p-1 text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                title="Move group up"
              >
                <ArrowUp className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => setGroup((prev) => moveChildInGroup(prev, g.id, 'down'))}
                className="p-1 text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                title="Move group down"
              >
                <ArrowDown className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => setGroup((prev) => duplicateNodeAfter(prev, g.id))}
                className="p-1 text-nv-ink-muted hover:text-nv-accent cursor-pointer"
                title="Duplicate entire sub-group"
              >
                <Copy className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => setGroup((prev) => updateGroupNode(prev, g.id, () => null))}
                className="p-1 text-nv-ink-muted hover:text-rose-500 cursor-pointer"
                title="Remove group"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </>
          )}
        </div>
      </div>

      <div className="space-y-1.5">
        {g.children.map((child) =>
          child.type === 'group' ? (
            renderGroup(child, false)
          ) : (
            <div
              key={child.id}
              className={`flex flex-wrap items-center gap-1.5 px-2 py-1 rounded bg-nv-canvas border border-nv-border/80 ${
                child.disabled ? 'opacity-45 line-through' : ''
              }`}
            >
              <OperandEditor
                value={child.left}
                onChange={(left) =>
                  setGroup((prev) =>
                    updateGroupNode(prev, child.id, (n) => ({ ...(n as ChartinkClause), left }))
                  )
                }
              />
              <select
                value={child.op}
                onChange={(e) => {
                  const op = e.target.value as RuleOp;
                  setGroup((prev) =>
                    updateGroupNode(prev, child.id, (n) => ({
                      ...(n as ChartinkClause),
                      op,
                      ...(isRangeOp(op) ? { rangeMin: (n as ChartinkClause).rangeMin ?? 40, rangeMax: (n as ChartinkClause).rangeMax ?? 60 } : {}),
                      ...(isWithinOp(op) ? { withinBars: (n as ChartinkClause).withinBars ?? 3 } : {}),
                    }))
                  );
                }}
                className="h-7 px-1.5 rounded border border-nv-accent/40 bg-nv-accent/10 text-nv-accent text-[11px] font-bold"
              >
                {(Object.keys(RULE_OP_LABELS) as RuleOp[]).map((op) => (
                  <option key={op} value={op}>
                    {RULE_OP_LABELS[op]}
                  </option>
                ))}
              </select>

              {isRangeOp(child.op) ? (
                <span className="inline-flex items-center gap-1 text-[11px]">
                  <input
                    type="number"
                    step="any"
                    value={child.rangeMin ?? 0}
                    onChange={(e) =>
                      setGroup((prev) =>
                        updateGroupNode(prev, child.id, (n) => ({
                          ...(n as ChartinkClause),
                          rangeMin: Number(e.target.value),
                        }))
                      )
                    }
                    className="w-16 h-7 px-1.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono text-center"
                    title="Range minimum (negatives supported)"
                  />
                  <span className="text-nv-ink-muted font-medium">and</span>
                  <input
                    type="number"
                    step="any"
                    value={child.rangeMax ?? 100}
                    onChange={(e) =>
                      setGroup((prev) =>
                        updateGroupNode(prev, child.id, (n) => ({
                          ...(n as ChartinkClause),
                          rangeMax: Number(e.target.value),
                        }))
                      )
                    }
                    className="w-16 h-7 px-1.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono text-center"
                    title="Range maximum (negatives supported)"
                  />
                </span>
              ) : (
                <>
                  <OperandEditor
                    value={child.right}
                    onChange={(right) =>
                      setGroup((prev) =>
                        updateGroupNode(prev, child.id, (n) => ({ ...(n as ChartinkClause), right }))
                      )
                    }
                  />
                  {isWithinOp(child.op) && (
                    <span className="inline-flex items-center gap-1 text-[11px]">
                      <span className="text-nv-ink-muted">within</span>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={child.withinBars ?? 3}
                        onChange={(e) =>
                          setGroup((prev) =>
                            updateGroupNode(prev, child.id, (n) => ({
                              ...(n as ChartinkClause),
                              withinBars: Math.max(1, Math.min(10, Number(e.target.value) || 3)),
                            }))
                          )
                        }
                        className="w-11 h-7 px-1 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono text-center"
                      />
                      <span className="text-nv-ink-muted">bars</span>
                    </span>
                  )}
                </>
              )}

              <div className="ml-auto flex items-center gap-0.5 shrink-0">
                {scanMeta && !child.disabled && clausePassCounts[child.id] !== undefined && (
                  <span
                    title="Stocks matching this individual filter (debug funnel)"
                    className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono font-bold mr-1 border ${
                      clausePassCounts[child.id] > 0
                        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                        : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30'
                    }`}
                  >
                    {clausePassCounts[child.id]}/{scanMeta.symbolsScanned}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setGroup((prev) =>
                      updateGroupNode(prev, child.id, (n) => ({ ...(n as ChartinkClause), disabled: !n.disabled }))
                    )
                  }
                  className="p-1 text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                  title={child.disabled ? 'Enable filter' : 'Mute filter (keep without deleting)'}
                >
                  {child.disabled ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => setGroup((prev) => moveChildInGroup(prev, child.id, 'up'))}
                  className="p-1 text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                  title="Move filter up"
                >
                  <ArrowUp className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => setGroup((prev) => moveChildInGroup(prev, child.id, 'down'))}
                  className="p-1 text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                  title="Move filter down"
                >
                  <ArrowDown className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => setGroup((prev) => duplicateNodeAfter(prev, child.id))}
                  className="p-1 text-nv-ink-muted hover:text-nv-accent cursor-pointer"
                  title="Duplicate filter"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setGroup((prev) => updateGroupNode(prev, child.id, () => null))}
                  className="p-1 text-nv-ink-muted hover:text-rose-500 cursor-pointer"
                  title="Remove filter"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );

  useEffect(() => {
    if (!autoRefreshSec) return;
    const id = setInterval(() => {
      void runScan();
    }, autoRefreshSec * 1000);
    return () => clearInterval(id);
  }, [autoRefreshSec, runScan]);

  useEffect(() => {
    void loadSaved();
    try {
      const shared = decodeChartinkShareParam(new URLSearchParams(window.location.search).get('scan'));
      if (shared) {
        setScanName(shared.name);
        setUniverse(shared.universe);
        setGroup(shared.group);
        setBanner({ ok: true, text: `Loaded shared scan "${shared.name}".` });
        void runScan(shared.group, shared.universe);
        return;
      }
    } catch {
      // fall through to default template
    }
    void runScan(CHARTINK_TEMPLATES[1].group, 'FNO');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-2" data-testid="chartink-strategy-lab">
      {/* Compact Header + Action Toolbar */}
      <div className="rounded-lg border border-nv-border bg-nv-surface px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="w-4 h-4 text-nv-accent shrink-0" />
          <input
            type="text"
            value={scanName}
            onChange={(e) => setScanName(e.target.value)}
            className="h-7 px-2 rounded border border-nv-border bg-nv-canvas text-xs font-bold text-nv-ink w-56"
            placeholder="Scan name..."
          />
          <span className="hidden md:inline text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
            0 API · LOCAL OHLCV
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={scanning}
            onClick={() => void runScan()}
            className="inline-flex items-center gap-1 h-7 px-3 rounded bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            <Play className="w-3 h-3" />
            {scanning ? 'Scanning...' : 'Run Scan'}
          </button>
          <button
            type="button"
            disabled={btLoading}
            onClick={() => void runBacktest()}
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-indigo-600/40 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <BarChart3 className="w-3.5 h-3.5" />
            {btLoading ? 'Testing...' : 'Backtest'}
          </button>
          <select
            value={autoRefreshSec}
            onChange={(e) => setAutoRefreshSec(Number(e.target.value))}
            title="Auto-refresh scan interval"
            className="h-7 px-1.5 rounded border border-nv-border bg-nv-canvas text-[11px] font-mono text-nv-ink"
          >
            <option value={0}>Auto: OFF</option>
            <option value={60}>Auto: 1m</option>
            <option value={300}>Auto: 5m</option>
            <option value={900}>Auto: 15m</option>
          </select>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(JSON.stringify({ name: scanName, universe, group }, null, 2));
              setCopiedRule(true);
              setTimeout(() => setCopiedRule(false), 1500);
            }}
            title="Copy full rule JSON to clipboard"
            className="inline-flex items-center gap-1 h-7 px-2 rounded border border-nv-border bg-nv-canvas text-[11px] text-nv-ink-2 hover:text-nv-ink cursor-pointer"
          >
            {copiedRule ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
            {copiedRule ? 'Copied' : 'Copy Rule'}
          </button>
          <button
            type="button"
            onClick={() => {
              const raw = window.prompt('Paste exported Chartink rule JSON:');
              if (!raw) return;
              try {
                const parsed = JSON.parse(raw) as { name?: string; universe?: ChartinkUniverse; group?: ChartinkGroup };
                const nextGroup = parsed.group?.type === 'group' ? cloneChartinkNode(parsed.group) : null;
                if (!nextGroup) throw new Error('Invalid rule JSON');
                if (parsed.name) setScanName(parsed.name);
                if (parsed.universe) setUniverse(parsed.universe);
                setGroup(nextGroup);
                setBanner({ ok: true, text: 'Imported rule JSON successfully.' });
              } catch {
                setBanner({ ok: false, text: 'Invalid rule JSON — paste a JSON copied via Copy Rule.' });
              }
            }}
            title="Paste exported rule JSON"
            className="inline-flex items-center gap-1 h-7 px-2 rounded border border-nv-border bg-nv-canvas text-[11px] text-nv-ink-2 hover:text-nv-ink cursor-pointer"
          >
            Paste
          </button>
          <button
            type="button"
            onClick={() => {
              try {
                const url = buildChartinkShareUrl(window.location.origin, { name: scanName, universe, group });
                void navigator.clipboard.writeText(url);
                setSharedCopied(true);
                setTimeout(() => setSharedCopied(false), 1800);
                setBanner({ ok: true, text: 'Copied shareable scan link — anyone opening it loads your exact rule!' });
                trackClientEvent('SCAN_SHARE', 'no-code-lab', { universe });
              } catch (err) {
                setBanner({ ok: false, text: err instanceof Error ? err.message : 'Unable to build share link.' });
              }
            }}
            title="Copy a shareable link that loads this exact scan rule"
            className="inline-flex items-center gap-1 h-7 px-2 rounded border border-nv-border bg-nv-canvas text-[11px] text-nv-ink-2 hover:text-nv-ink cursor-pointer"
          >
            {sharedCopied ? <Check className="w-3 h-3 text-emerald-500" /> : <Share2 className="w-3 h-3" />}
            {sharedCopied ? 'Link Copied' : 'Share Link'}
          </button>
          <button
            type="button"
            onClick={toggleEthical}
            title="Filter matched results with Ethical / Shariah screen"
            className={`inline-flex items-center gap-1 h-7 px-2 rounded border text-[11px] font-semibold cursor-pointer ${
              ethicalOnly
                ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-700 dark:text-emerald-300'
                : 'border-nv-border bg-nv-canvas text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            <ShieldCheck className="w-3 h-3" />
            {ethicalOnly ? 'Ethical ✓' : 'Ethical'}
          </button>
          <button
            type="button"
            onClick={() => void handleSaveScan()}
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-nv-border bg-nv-canvas text-xs text-nv-ink-2 hover:text-nv-ink cursor-pointer"
          >
            <Bookmark className="w-3.5 h-3.5" />
            Save
          </button>
          <button
            type="button"
            onClick={() => void handleSendTelegram()}
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-emerald-600/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs font-semibold cursor-pointer"
          >
            <Send className="w-3 h-3" />
            Telegram
          </button>
        </div>
      </div>

      {/* Type in English + 1-Click Starter Templates */}
      <div className="rounded-lg border border-nv-border bg-nv-surface px-2.5 py-1.5 space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            type="text"
            value={englishText}
            onChange={(e) => setEnglishText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleParseEnglish()}
            placeholder='Type in English: e.g. "15m RSI crossed above 60 with volume 2x avg and close above ema 20"'
            className="flex-1 min-w-[260px] h-7 px-2.5 rounded border border-nv-border bg-nv-canvas text-xs text-nv-ink"
          />
          <button
            type="button"
            onClick={handleParseEnglish}
            className="h-7 px-2.5 rounded bg-nv-accent/15 border border-nv-accent/40 text-nv-accent text-[11px] font-bold cursor-pointer"
          >
            Build Rules
          </button>
        </div>
        <div className="flex items-center gap-1 flex-wrap">
          <span className="text-[10px] uppercase font-mono text-nv-ink-muted shrink-0 mr-1">
            Presets ({CHARTINK_TEMPLATES.length}):
          </span>
          {CHARTINK_TEMPLATES.map((tpl) => {
            const isBear = tpl.badge === 'Short' || tpl.badge === 'GFS Bear';
            const isGfs = tpl.badge.startsWith('GFS');
            const tone = isBear
              ? 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 hover:border-rose-500'
              : isGfs
              ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200 hover:border-amber-500'
              : 'border-nv-border bg-nv-canvas text-nv-ink-2 hover:text-nv-ink hover:border-nv-accent';
            return (
              <button
                key={tpl.id}
                type="button"
                onClick={() => {
                  setScanName(tpl.name);
                  setUniverse(tpl.defaultUniverse);
                  setGroup(tpl.group);
                  void runScan(tpl.group, tpl.defaultUniverse);
                }}
                title={tpl.description}
                className={`px-2 py-0.5 rounded border text-[10.5px] whitespace-nowrap cursor-pointer shrink-0 font-medium ${tone}`}
              >
                {tpl.name}
              </button>
            );
          })}
        </div>
      </div>

      {/* Sentence-Style Visual Rule Builder */}
      {renderGroup(group, true)}

      {/* Live English Summary Strip */}
      <div className="px-2.5 py-1 rounded bg-nv-canvas border border-nv-border/70 text-[11px] font-mono text-nv-ink-muted truncate" title={rulePreview}>
        <strong className="text-nv-ink">Rule:</strong> {rulePreview}
      </div>

      {banner && (
        <div
          className={`px-3 py-1.5 rounded text-xs border ${
            banner.ok
              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/35 text-rose-700 dark:text-rose-300'
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Saved Scans Quick Chips */}
      {savedScans.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar text-[11px]">
          <span className="text-[10px] uppercase font-mono text-nv-ink-muted shrink-0">Saved:</span>
          {savedScans.map((sc) => (
            <span
              key={sc.id}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-nv-border bg-nv-surface shrink-0"
            >
              <button
                type="button"
                onClick={() => {
                  setScanName(sc.name);
                  setUniverse(sc.universe);
                  setGroup(sc.group);
                  void runScan(sc.group, sc.universe);
                }}
                className="text-nv-ink hover:underline cursor-pointer font-medium"
              >
                {sc.name}
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteSaved(sc.id)}
                className="text-nv-ink-muted hover:text-rose-500 cursor-pointer"
                title="Delete saved scan"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Results / Backtest Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded border border-nv-border bg-nv-canvas p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setViewMode('RESULTS')}
            className={`px-2.5 py-1 rounded font-semibold cursor-pointer ${
              viewMode === 'RESULTS' ? 'bg-nv-primary text-nv-on-primary' : 'text-nv-ink-muted'
            }`}
          >
            Screener Matches ({displayedMatches.length}{ethicalOnly && displayedMatches.length !== matches.length ? ` of ${matches.length}` : ''})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('BACKTEST')}
            className={`px-2.5 py-1 rounded font-semibold cursor-pointer ${
              viewMode === 'BACKTEST' ? 'bg-indigo-600 text-white' : 'text-nv-ink-muted'
            }`}
          >
            Backtest Results
          </button>
        </div>

        {viewMode === 'RESULTS' && scanMeta && (
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-nv-ink-muted">
            <span>
              {scanMeta.matchCount} / {scanMeta.symbolsScanned} stocks · {scanMeta.elapsedMs}ms
            </span>
            {onSendToChartsWatchlist && displayedMatches.length > 0 && (
              <button
                type="button"
                onClick={() => handlePushToWatchlist(displayedMatches.map((m) => m.symbol))}
                title="Create a Charts Watchlist with all matched stocks and open it"
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-nv-accent text-white font-semibold cursor-pointer hover:opacity-90"
              >
                <ListPlus className="w-3.5 h-3.5" />
                Push to Watchlist ({displayedMatches.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(matches.map((m) => m.symbol).join(', '));
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink cursor-pointer"
            >
              {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
              {copied ? 'Copied' : 'Copy Tickers'}
            </button>
            <button
              type="button"
              onClick={exportCsv}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink cursor-pointer"
            >
              <Download className="w-3 h-3" />
              CSV
            </button>
          </div>
        )}
      </div>

      {/* Instant Screener Table */}
      {viewMode === 'RESULTS' && (
        <div className="rounded-lg border border-nv-border bg-nv-surface overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs tabular-nums">
            <thead className="bg-nv-canvas text-[10px] uppercase text-nv-ink-muted border-b border-nv-border">
              <tr>
                <th className="px-3 py-2">Symbol</th>
                <th className="px-2 py-2 text-right">Close</th>
                <th className="px-2 py-2 text-right">Chg %</th>
                <th className="px-2 py-2 text-right">Vol Ratio</th>
                <th className="px-2 py-2 text-right">RSI(14)</th>
                <th className="px-2 py-2">Bar Date</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/50">
              {displayedMatches.map((m) => (
                <tr key={m.symbol} className="hover:bg-nv-surface-hover/50">
                  <td className="px-3 py-1.5 font-mono font-bold text-nv-ink">
                    <button
                      type="button"
                      onClick={() => onInspectStock(m.symbol)}
                      className="hover:underline cursor-pointer"
                    >
                      {m.symbol}
                    </button>
                    {m.isFno && (
                      <span className="ml-1.5 px-1 rounded text-[9px] font-normal bg-nv-accent/12 text-nv-accent border border-nv-accent/30">
                        F&amp;O
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono">₹{m.close.toFixed(2)}</td>
                  <td
                    className={`px-2 py-1.5 text-right font-mono font-bold ${
                      m.changePct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {m.changePct >= 0 ? '+' : ''}
                    {m.changePct.toFixed(2)}%
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono text-nv-ink-2">
                    {m.volRatio20 !== null ? `${m.volRatio20.toFixed(2)}×` : '—'}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono text-nv-ink-2">
                    {m.rsi14 !== null ? m.rsi14.toFixed(1) : '—'}
                  </td>
                  <td className="px-2 py-1.5 font-mono text-[11px] text-nv-ink-muted">{m.barTimeIso}</td>
                  <td className="px-3 py-1.5 text-right whitespace-nowrap">
                    {onOpenChart && (
                      <button
                        type="button"
                        onClick={() => onOpenChart(m.symbol)}
                        className="px-2 py-0.5 rounded border border-nv-border bg-nv-canvas text-[10.5px] font-semibold text-nv-ink cursor-pointer hover:border-nv-accent"
                      >
                        Chart
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {!scanning && displayedMatches.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-3 py-8 text-center text-nv-ink-muted">
                    No stocks matched this rule right now. Try switching universe to <strong>All Cached</strong> or relaxing a filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Integrated Backtest View */}
      {viewMode === 'BACKTEST' && (
        <div className="space-y-2">
          <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5 flex flex-wrap items-center gap-2 text-xs">
            <select
              value={btParams.timeframe}
              onChange={(e) => setBtParams({ ...btParams, timeframe: e.target.value as RuleTimeframe })}
              className="h-7 px-2 rounded border border-nv-border bg-nv-canvas font-mono"
            >
              <option value="1d">Daily</option>
              <option value="1w">Weekly</option>
              <option value="1M">Monthly</option>
              <option value="1h">1 Hour</option>
              <option value="15m">15 min</option>
            </select>
            <select
              value={btParams.direction}
              onChange={(e) => setBtParams({ ...btParams, direction: e.target.value as 'LONG' | 'SHORT' })}
              className="h-7 px-2 rounded border border-nv-border bg-nv-canvas font-semibold"
            >
              <option value="LONG">LONG</option>
              <option value="SHORT">SHORT</option>
            </select>
            <label className="inline-flex items-center gap-1">
              <span className="text-nv-ink-muted">Tgt%</span>
              <input
                type="number"
                step="0.5"
                value={btParams.targetPct}
                onChange={(e) => setBtParams({ ...btParams, targetPct: Number(e.target.value) })}
                className="w-14 h-7 px-1 rounded border border-nv-border bg-nv-canvas font-mono"
              />
            </label>
            <label className="inline-flex items-center gap-1">
              <span className="text-nv-ink-muted">SL%</span>
              <input
                type="number"
                step="0.5"
                value={btParams.slPct}
                onChange={(e) => setBtParams({ ...btParams, slPct: Number(e.target.value) })}
                className="w-14 h-7 px-1 rounded border border-nv-border bg-nv-canvas font-mono"
              />
            </label>
            <label className="inline-flex items-center gap-1">
              <span className="text-nv-ink-muted">Max Bars</span>
              <input
                type="number"
                value={btParams.maxHoldBars}
                onChange={(e) => setBtParams({ ...btParams, maxHoldBars: Number(e.target.value) })}
                className="w-14 h-7 px-1 rounded border border-nv-border bg-nv-canvas font-mono"
              />
            </label>
            <button
              type="button"
              disabled={btLoading}
              onClick={() => void runBacktest()}
              className="h-7 px-3 rounded bg-indigo-600 text-white font-bold cursor-pointer disabled:opacity-50"
            >
              {btLoading ? 'Running...' : 'Run Backtest'}
            </button>
            {onSendToChartsWatchlist && btResult && btResult.trades.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  handlePushToWatchlist(
                    btResult.trades.map((t) => t.symbol),
                    'Backtest'
                  )
                }
                title="Push unique symbols from this backtest into a Charts Watchlist"
                className="ml-auto inline-flex items-center gap-1 h-7 px-2.5 rounded bg-nv-accent text-white font-semibold cursor-pointer hover:opacity-90"
              >
                <ListPlus className="w-3.5 h-3.5" />
                Push to Watchlist ({new Set(btResult.trades.map((t) => t.symbol)).size})
              </button>
            )}
          </div>

          {btResult && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs font-mono">
                {[
                  { label: 'Trades', val: btResult.totalTrades },
                  { label: 'Win Rate', val: `${btResult.winRatePct}%` },
                  { label: 'Profit Factor', val: btResult.profitFactor.toFixed(2) },
                  { label: 'Avg Trade', val: `${btResult.avgReturnPct >= 0 ? '+' : ''}${btResult.avgReturnPct}%` },
                  { label: 'Max DD', val: `${btResult.maxDrawdownPct}%` },
                  { label: 'Time', val: `${btResult.elapsedMs}ms` },
                ].map((k) => (
                  <div key={k.label} className="rounded-lg border border-nv-border bg-nv-surface p-2">
                    <div className="text-[10px] uppercase text-nv-ink-muted">{k.label}</div>
                    <div className="text-sm font-bold text-nv-ink mt-0.5">{k.val}</div>
                  </div>
                ))}
              </div>

              {btResult.equityCurve.length > 1 && (
                <div className="rounded-lg border border-nv-border bg-nv-surface p-3 h-48">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={btResult.equityCurve}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                      <XAxis dataKey="label" tick={{ fontSize: 10 }} minTickGap={24} />
                      <YAxis tick={{ fontSize: 10 }} unit="%" />
                      <Tooltip />
                      <Area type="monotone" dataKey="equityPct" stroke="#6366f1" fill="#6366f1" fillOpacity={0.18} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}

              <div className="rounded-lg border border-nv-border bg-nv-surface overflow-x-auto max-h-72">
                <table className="w-full text-left border-collapse text-xs tabular-nums">
                  <thead className="bg-nv-canvas text-[10px] uppercase text-nv-ink-muted border-b border-nv-border sticky top-0">
                    <tr>
                      <th className="px-3 py-1.5">Symbol</th>
                      <th className="px-2 py-1.5">Entry</th>
                      <th className="px-2 py-1.5">Exit</th>
                      <th className="px-2 py-1.5 text-right">Entry ₹</th>
                      <th className="px-2 py-1.5 text-right">Exit ₹</th>
                      <th className="px-2 py-1.5 text-right">Net %</th>
                      <th className="px-3 py-1.5">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border/50">
                    {btResult.trades.slice(0, 80).map((t, i) => (
                      <tr key={`${t.symbol}-${t.entryTimeIso}-${i}`}>
                        <td className="px-3 py-1 font-mono font-bold">{t.symbol}</td>
                        <td className="px-2 py-1 font-mono text-[11px]">{t.entryTimeIso}</td>
                        <td className="px-2 py-1 font-mono text-[11px]">{t.exitTimeIso}</td>
                        <td className="px-2 py-1 text-right font-mono">{t.entryPrice}</td>
                        <td className="px-2 py-1 text-right font-mono">{t.exitPrice}</td>
                        <td
                          className={`px-2 py-1 text-right font-mono font-bold ${
                            t.netPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {t.netPct >= 0 ? '+' : ''}
                          {t.netPct.toFixed(2)}%
                        </td>
                        <td className="px-3 py-1 font-mono text-[10px]">{t.exitReason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
