import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  Database,
  Download,
  KeyRound,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { authFetch } from '../../lib/authFetch';

type TabId = 'EXPLORER' | 'API_KEYS' | 'ALPHA_LAB';
type ViewName =
  | 'v_client_setup_signals'
  | 'v_client_futures_daily'
  | 'v_client_ohlcv_summary'
  | 'v_client_gift_snapshots';

interface FreshnessEntry {
  dataset: string;
  dbKey: string;
  segment: string;
  timeframe: string;
  rowCount: number;
  latestDateIst: string | null;
  status: 'GREEN' | 'STALE' | 'EMPTY';
  note: string;
}

interface DataStatusResponse {
  ok: boolean;
  checkedAtIso: string;
  totalDiskMb: number;
  totalWalMb: number;
  entries: FreshnessEntry[];
}

interface MeResponse {
  ok: boolean;
  uid: string;
  email: string;
  isOwner: boolean;
  tier: string;
  quota: {
    apiAllowed: boolean;
    reqPerMin: number;
    dailyRowLimit: number;
    maxCsvExportsPerDay: number;
    maxApiKeys: number;
    ohlcvLookbackDays: number;
    setupLookbackDays: number;
    parquetAllowed: boolean;
  };
  usageToday: {
    requestsCount: number;
    rowsReturned: number;
    csvExportsCount: number;
  };
  apiKeys: Array<{
    id: string;
    label: string;
    keyPrefix: string;
    reqPerMin: number;
    dailyRowLimit: number;
    lastUsedAt: string | null;
    createdAt: string;
    revokedAt: string | null;
  }>;
}

interface ExpectancyRow {
  engine: string;
  timeframe: string;
  side: string;
  vgmGrade: string | null;
  rrgQuadrant: string | null;
  evaluatedCount: number;
  winRatePct: number | null;
  avgR: number | null;
  expectancyLabel: string;
}

interface DriftRow {
  engine: string;
  timeframe: string;
  side: string;
  baselineCount: number;
  baselineWinRatePct: number;
  recentCount: number;
  recentWinRatePct: number;
  winRateDeltaPts: number;
  zScore: number;
  status: string;
  recommendation: string;
}

interface SmartMoneyRow {
  ticker: string;
  sector: string;
  deliveryPct: number;
  vgmScore: number;
  futuresBuildup: string | null;
  insiderBuyCount: number;
  score: number;
  badge: string;
  reasons: string[];
}

interface ConvictionResult {
  ticker: string;
  compositeScore: number;
  convictionBand: string;
  alignmentCount: number;
  layers: Record<string, { score: number; weight: number; note: string }>;
}

const VIEW_LABELS: Record<ViewName, string> = {
  v_client_setup_signals: 'Setup Analytics (ALTRON + HILEGA)',
  v_client_futures_daily: 'Futures Warehouse (OI & Basis)',
  v_client_ohlcv_summary: 'Equity OHLCV Candles',
  v_client_gift_snapshots: 'GIFT Nifty Gap-Fill Journal',
};

export const DataExplorerView: React.FC = () => {
  const [tab, setTab] = useState<TabId>('EXPLORER');
  const [sla, setSla] = useState<DataStatusResponse | null>(null);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [authMsg, setAuthMsg] = useState<string | null>(null);

  // Explorer state
  const [viewName, setViewName] = useState<ViewName>('v_client_setup_signals');
  const [symbol, setSymbol] = useState('');
  const [timeframe, setTimeframe] = useState('1h');
  const [nlQuery, setNlQuery] = useState('');
  const [nlNote, setNlNote] = useState<string | null>(null);
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [loadingRows, setLoadingRows] = useState(false);
  const [queryErr, setQueryErr] = useState<string | null>(null);

  // API keys state
  const [newKeyLabel, setNewKeyLabel] = useState('Python Research Key');
  const [createdPlainKey, setCreatedPlainKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [opsMsg, setOpsMsg] = useState<string | null>(null);

  // Alpha Lab state
  const [expectancy, setExpectancy] = useState<{ topEdges: ExpectancyRow[]; avoidEdges: ExpectancyRow[] } | null>(null);
  const [drift, setDrift] = useState<DriftRow[]>([]);
  const [smartMoney, setSmartMoney] = useState<SmartMoneyRow[]>([]);
  const [convTicker, setConvTicker] = useState('HDFCBANK');
  const [conviction, setConviction] = useState<ConvictionResult | null>(null);
  const [alphaLoading, setAlphaLoading] = useState(false);

  const loadSlaAndMe = useCallback(async () => {
    try {
      const [sRes, mRes] = await Promise.all([
        fetch('/api/data-platform/status'),
        authFetch('/api/data-platform/me'),
      ]);
      if (sRes.ok) setSla((await sRes.json()) as DataStatusResponse);
      if (mRes.ok) {
        setMe((await mRes.json()) as MeResponse);
        setAuthMsg(null);
      } else if (mRes.status === 401) {
        setMe(null);
        setAuthMsg('Sign in with Google to query your licensed database tier, save scans, and manage API keys.');
      }
    } catch {
      // non-fatal
    }
  }, []);

  const loadAlphaLab = useCallback(async () => {
    setAlphaLoading(true);
    try {
      const [eRes, dRes, smRes, cRes] = await Promise.all([
        fetch('/api/intelligence/expectancy-matrix'),
        fetch('/api/intelligence/alpha-decay?days=30'),
        fetch('/api/intelligence/smart-money-convergence?limit=20'),
        fetch(`/api/intelligence/conviction/${encodeURIComponent(convTicker.trim() || 'HDFCBANK')}`),
      ]);
      if (eRes.ok) setExpectancy(await eRes.json());
      if (dRes.ok) {
        const dj = await dRes.json();
        setDrift(dj.rows ?? []);
      }
      if (smRes.ok) {
        const sj = await smRes.json();
        setSmartMoney(sj.rows ?? []);
      }
      if (cRes.ok) {
        const cj = await cRes.json();
        setConviction(cj.conviction ?? null);
      }
    } finally {
      setAlphaLoading(false);
    }
  }, [convTicker]);

  useEffect(() => {
    void loadSlaAndMe();
  }, [loadSlaAndMe]);

  useEffect(() => {
    if (tab === 'ALPHA_LAB' && !expectancy) {
      void loadAlphaLab();
    }
  }, [tab, expectancy, loadAlphaLab]);

  const runViewQuery = async (format: 'json' | 'csv' = 'json') => {
    setLoadingRows(true);
    setQueryErr(null);
    setNlNote(null);
    try {
      const qs = new URLSearchParams({ limit: '50', format });
      if (symbol.trim()) {
        if (viewName === 'v_client_futures_daily') qs.set('underlying', symbol.trim().toUpperCase());
        else qs.set('symbol', symbol.trim().toUpperCase());
      }
      if (viewName !== 'v_client_gift_snapshots' && timeframe) {
        if (viewName === 'v_client_ohlcv_summary' || viewName === 'v_client_setup_signals') {
          qs.set('timeframe', timeframe);
          qs.set('interval', timeframe);
        } else if (['15m', '1h', '1d'].includes(timeframe)) {
          qs.set('interval', timeframe);
        }
      }
      const res = await authFetch(`/api/data-platform/views/${viewName}?${qs.toString()}`);
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.error || `HTTP ${res.status}`);
      }
      if (format === 'csv') {
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${viewName}.csv`;
        a.click();
        URL.revokeObjectURL(url);
        void loadSlaAndMe();
        return;
      }
      const json = await res.json();
      setRows(json.rows ?? []);
      void loadSlaAndMe();
    } catch (err) {
      setQueryErr(err instanceof Error ? err.message : 'Query failed.');
    } finally {
      setLoadingRows(false);
    }
  };

  const runNlQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nlQuery.trim()) return;
    setLoadingRows(true);
    setQueryErr(null);
    try {
      const res = await authFetch('/api/data-platform/nl-query', {
        method: 'POST',
        body: JSON.stringify({ query: nlQuery.trim(), limit: 50 }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setViewName(json.viewName as ViewName);
      setRows(json.rows ?? []);
      setNlNote(`${json.explanation} (${json.rowCount} rows returned)`);
      void loadSlaAndMe();
    } catch (err) {
      setQueryErr(err instanceof Error ? err.message : 'NL query failed.');
    } finally {
      setLoadingRows(false);
    }
  };

  const handleCreateKey = async () => {
    setOpsMsg(null);
    try {
      const res = await authFetch('/api/data-platform/keys', {
        method: 'POST',
        body: JSON.stringify({ label: newKeyLabel.trim() || 'API Key' }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json?.error || 'Could not generate key.');
      setCreatedPlainKey(json.plainKey);
      void loadSlaAndMe();
    } catch (err) {
      setOpsMsg(err instanceof Error ? err.message : 'Key generation failed.');
    }
  };

  const handleRevokeKey = async (id: string) => {
    const res = await authFetch(`/api/data-platform/keys/${id}`, { method: 'DELETE' });
    if (res.ok) {
      setOpsMsg('API key revoked.');
      void loadSlaAndMe();
    }
  };

  const runOwnerMaintenance = async (action: 'checkpoint' | 'backup' | 'integrity') => {
    setOpsMsg(`Running ${action}…`);
    try {
      const res = await authFetch(`/api/data-platform/admin/${action}`, {
        method: action === 'integrity' ? 'GET' : 'POST',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Failed');
      setOpsMsg(
        action === 'checkpoint'
          ? `WAL checkpointed across ${json.results?.length ?? 0} DBs.`
          : action === 'backup'
            ? `Online backup saved ${json.backup?.files?.filter((f: { ok: boolean }) => f.ok).length ?? 0} DBs.`
            : `Integrity check: ${json.ok ? 'ALL OK' : 'ISSUE DETECTED'}.`,
      );
      void loadSlaAndMe();
    } catch (err) {
      setOpsMsg(err instanceof Error ? err.message : 'Maintenance failed.');
    }
  };

  const copy = (id: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    });
  };

  const cols = rows.length > 0 ? Object.keys(rows[0]) : [];
  const pythonSnippet = `import requests, pandas as pd\nresp = requests.get(\n    "${window.location.origin}/api/data-platform/views/v_client_setup_signals?timeframe=1h&minStars=5&limit=200",\n    headers={"x-api-key": "ve_live_YOUR_KEY"}\n)\ndf = pd.DataFrame(resp.json()["rows"])\nprint(df.head())`;

  return (
    <div data-testid="data-explorer-view" className="space-y-3 text-xs">
      {/* Header + Sub-tabs */}
      <div className="rounded-lg border border-nv-border bg-nv-surface p-3 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-nv-accent" />
            <h1 className="text-[14px] font-bold text-nv-ink">
              Client Data Warehouse, API Console &amp; Alpha Lab
            </h1>
            {sla && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono border border-nv-border bg-nv-canvas text-nv-ink-muted">
                {sla.totalDiskMb} MB · WAL {sla.totalWalMb} MB
              </span>
            )}
          </div>
          <div className="inline-flex items-center rounded border border-nv-border bg-nv-canvas p-0.5">
            {(
              [
                { id: 'EXPLORER', label: 'Data Explorer', icon: Search },
                { id: 'API_KEYS', label: 'API Keys & SLA', icon: KeyRound },
                { id: 'ALPHA_LAB', label: 'Alpha Intelligence', icon: Sparkles },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  data-testid={`data-tab-${t.id}`}
                  onClick={() => setTab(t.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                    tab === t.id ? 'bg-nv-accent/15 text-nv-accent font-semibold' : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Live Data Freshness SLA Strip */}
        {sla && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {sla.entries.map((e, i) => (
              <div
                key={i}
                title={e.note}
                className="shrink-0 rounded border border-nv-border bg-nv-canvas px-2 py-1 font-mono text-[10px] flex items-center gap-1.5"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    e.status === 'GREEN' ? 'bg-emerald-500' : e.status === 'STALE' ? 'bg-amber-500' : 'bg-slate-400'
                  }`}
                />
                <span className="text-nv-ink font-semibold">{e.dbKey.replace(/_warehouse|_analytics/, '')}</span>
                <span className="text-nv-ink-muted">{e.timeframe}</span>
                <span className="text-nv-ink-2">{e.latestDateIst ?? '—'}</span>
              </div>
            ))}
          </div>
        )}

        {me && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-nv-ink-2 border-t border-nv-border pt-2">
            <span>
              Plan: <strong className="text-nv-accent">{me.tier}</strong>
            </span>
            <span>
              Rows Today: <strong className="text-nv-ink">{me.usageToday.rowsReturned.toLocaleString('en-IN')}</strong> /{' '}
              {me.isOwner ? '∞' : me.quota.dailyRowLimit.toLocaleString('en-IN')}
            </span>
            <span>
              CSV Exports: <strong className="text-nv-ink">{me.usageToday.csvExportsCount}</strong> /{' '}
              {me.isOwner ? '∞' : me.quota.maxCsvExportsPerDay}
            </span>
            <span>
              Rate Limit: <strong className="text-nv-ink">{me.quota.reqPerMin}/min</strong>
            </span>
          </div>
        )}
      </div>

      {/* TAB 1: EXPLORER */}
      {tab === 'EXPLORER' && (
        <div className="rounded-lg border border-nv-border bg-nv-surface p-3 sm:p-4 space-y-3">
          {authMsg && (
            <div className="rounded border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
              {authMsg}
            </div>
          )}

          {/* Natural Language Safe Warehouse Query */}
          <form onSubmit={(e) => void runNlQuery(e)} className="flex gap-2">
            <input
              type="text"
              placeholder='Ask your warehouse: e.g. "F&O long 1h 5 star" or "futures long buildup" or "HDFCBANK 1d candles"'
              value={nlQuery}
              onChange={(e) => setNlQuery(e.target.value)}
              className="flex-1 h-8 rounded border border-nv-border bg-nv-canvas px-2.5 text-nv-ink text-[11px]"
            />
            <button
              type="submit"
              disabled={loadingRows}
              className="h-8 px-3 rounded bg-nv-accent text-white font-semibold text-[11px] cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              Ask DB
            </button>
          </form>
          {nlNote && <div className="text-[11px] text-emerald-700 dark:text-emerald-300">{nlNote}</div>}

          {/* View Picker & Filters */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={viewName}
              onChange={(e) => setViewName(e.target.value as ViewName)}
              className="h-8 rounded border border-nv-border bg-nv-canvas px-2 text-nv-ink text-[11px]"
            >
              {(Object.keys(VIEW_LABELS) as ViewName[]).map((v) => (
                <option key={v} value={v}>
                  {VIEW_LABELS[v]}
                </option>
              ))}
            </select>
            <input
              type="text"
              placeholder="Symbol (opt, e.g. INFY)"
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              className="h-8 w-40 rounded border border-nv-border bg-nv-canvas px-2 text-nv-ink font-mono text-[11px]"
            />
            <select
              value={timeframe}
              onChange={(e) => setTimeframe(e.target.value)}
              className="h-8 rounded border border-nv-border bg-nv-canvas px-2 text-nv-ink font-mono text-[11px]"
            >
              <option value="15m">15m</option>
              <option value="1h">1h</option>
              <option value="4h">4h</option>
              <option value="1d">1d</option>
              <option value="1w">1w</option>
            </select>
            <button
              type="button"
              onClick={() => void runViewQuery('json')}
              disabled={loadingRows}
              className="inline-flex items-center gap-1 h-8 px-3 rounded border border-nv-accent/40 bg-nv-accent/10 text-nv-accent font-semibold text-[11px] cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${loadingRows ? 'animate-spin' : ''}`} />
              Run Query
            </button>
            <button
              type="button"
              onClick={() => void runViewQuery('csv')}
              disabled={loadingRows}
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded border border-nv-border bg-nv-canvas text-nv-ink-2 hover:text-nv-ink text-[11px] cursor-pointer"
            >
              <Download className="w-3 h-3" />
              Export CSV
            </button>
          </div>

          {queryErr && (
            <div className="rounded border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-700 dark:text-rose-300">
              {queryErr}
            </div>
          )}

          {rows.length > 0 && (
            <div className="overflow-x-auto rounded border border-nv-border max-h-[460px]">
              <table className="w-full text-[10.5px] font-mono">
                <thead className="bg-nv-canvas text-nv-ink-muted sticky top-0">
                  <tr>
                    {cols.map((c) => (
                      <th key={c} className="text-left px-2 py-1.5 whitespace-nowrap">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/50">
                  {rows.map((r, i) => (
                    <tr key={i} className="hover:bg-nv-canvas/50">
                      {cols.map((c) => (
                        <td key={c} className="px-2 py-1 whitespace-nowrap text-nv-ink-2">
                          {r[c] === null || r[c] === undefined ? '—' : String(r[c])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: API KEYS & OPS */}
      {tab === 'API_KEYS' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="rounded-lg border border-nv-border bg-nv-surface p-4 space-y-3">
            <h2 className="font-bold text-nv-ink flex items-center gap-1.5">
              <KeyRound className="w-4 h-4 text-nv-accent" />
              Programmatic Read-Only API Keys (PRO / ELITE)
            </h2>
            <div className="flex gap-2">
              <input
                type="text"
                value={newKeyLabel}
                onChange={(e) => setNewKeyLabel(e.target.value)}
                placeholder="Key label"
                className="flex-1 h-8 rounded border border-nv-border bg-nv-canvas px-2 text-nv-ink text-[11px]"
              />
              <button
                type="button"
                onClick={() => void handleCreateKey()}
                className="h-8 px-3 rounded bg-nv-accent text-white font-semibold text-[11px] cursor-pointer"
              >
                Create Key
              </button>
            </div>
            {createdPlainKey && (
              <div className="rounded border border-emerald-500/40 bg-emerald-500/10 p-2.5 space-y-1">
                <div className="text-[10.5px] text-emerald-700 dark:text-emerald-300 font-semibold">
                  Copy now — hashed at rest and never shown again:
                </div>
                <div className="flex items-center gap-2 font-mono text-[11px]">
                  <code className="truncate flex-1 text-nv-ink">{createdPlainKey}</code>
                  <button type="button" onClick={() => copy('newkey', createdPlainKey)} className="cursor-pointer text-nv-accent">
                    {copiedId === 'newkey' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            )}
            <div className="space-y-1.5">
              {(me?.apiKeys ?? []).map((k) => (
                <div
                  key={k.id}
                  className="flex items-center justify-between gap-2 rounded border border-nv-border bg-nv-canvas px-2.5 py-1.5 font-mono text-[10.5px]"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-nv-ink truncate">{k.label}</div>
                    <div className="text-nv-ink-muted">
                      {k.keyPrefix} · {k.reqPerMin}/min · {k.revokedAt ? 'REVOKED' : 'ACTIVE'}
                    </div>
                  </div>
                  {!k.revokedAt && (
                    <button
                      type="button"
                      onClick={() => void handleRevokeKey(k.id)}
                      className="text-rose-600 dark:text-rose-400 hover:opacity-80 cursor-pointer"
                      title="Revoke key"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
            {opsMsg && <div className="text-[11px] text-nv-ink-2">{opsMsg}</div>}
          </div>

          <div className="rounded-lg border border-nv-border bg-nv-surface p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-nv-ink">Python pandas Quickstart</h2>
              <button
                type="button"
                onClick={() => copy('py', pythonSnippet)}
                className="inline-flex items-center gap-1 h-6 px-2 rounded border border-nv-border bg-nv-canvas text-[10.5px] text-nv-ink-2 cursor-pointer"
              >
                {copiedId === 'py' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                Copy
              </button>
            </div>
            <pre className="rounded border border-nv-border bg-nv-canvas p-2.5 text-[10.5px] font-mono text-nv-ink-2 overflow-x-auto">
              {pythonSnippet}
            </pre>

            {me?.isOwner && (
              <div className="pt-2 border-t border-nv-border space-y-2">
                <div className="font-bold text-nv-ink inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                  Owner DBMS Maintenance
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void runOwnerMaintenance('checkpoint')}
                    className="h-7 px-2.5 rounded border border-nv-border bg-nv-canvas text-[11px] text-nv-ink-2 hover:text-nv-ink cursor-pointer"
                  >
                    Checkpoint WALs
                  </button>
                  <button
                    type="button"
                    onClick={() => void runOwnerMaintenance('backup')}
                    className="h-7 px-2.5 rounded border border-nv-border bg-nv-canvas text-[11px] text-nv-ink-2 hover:text-nv-ink cursor-pointer"
                  >
                    Run Online Backup
                  </button>
                  <button
                    type="button"
                    onClick={() => void runOwnerMaintenance('integrity')}
                    className="h-7 px-2.5 rounded border border-nv-border bg-nv-canvas text-[11px] text-nv-ink-2 hover:text-nv-ink cursor-pointer"
                  >
                    Integrity Check
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: ALPHA INTELLIGENCE LAB (Phase C) */}
      {tab === 'ALPHA_LAB' && (
        <div className="space-y-3">
          {/* 4-Layer Conviction Lookup */}
          <div className="rounded-lg border border-nv-border bg-nv-surface p-3 sm:p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-bold text-nv-ink inline-flex items-center gap-1.5">
                <Activity className="w-4 h-4 text-nv-accent" />
                4-Layer Cross-DB Conviction Score
              </h2>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={convTicker}
                  onChange={(e) => setConvTicker(e.target.value.toUpperCase())}
                  className="h-7 w-28 rounded border border-nv-border bg-nv-canvas px-2 font-mono text-[11px] text-nv-ink"
                />
                <button
                  type="button"
                  onClick={() => void loadAlphaLab()}
                  disabled={alphaLoading}
                  className="h-7 px-2.5 rounded bg-nv-accent text-white font-semibold text-[11px] cursor-pointer"
                >
                  {alphaLoading ? 'Scoring…' : 'Score'}
                </button>
              </div>
            </div>
            {conviction && (
              <div className="grid grid-cols-2 md:grid-cols-5 gap-2 font-mono">
                <div className="rounded border border-nv-accent/35 bg-nv-accent/10 p-2">
                  <div className="text-[10px] text-nv-ink-muted">{conviction.ticker} COMPOSITE</div>
                  <div className="text-[16px] font-bold text-nv-ink">{conviction.compositeScore}/100</div>
                  <div className="text-[10px] text-nv-accent font-semibold">{conviction.convictionBand.replace(/_/g, ' ')}</div>
                </div>
                {Object.entries(conviction.layers).map(([k, v]) => (
                  <div key={k} className="rounded border border-nv-border bg-nv-canvas p-2">
                    <div className="text-[10px] uppercase text-nv-ink-muted">
                      {k === 'historicalEdge' ? 'Historical Edge' : k === 'macroGlobal' ? 'Macro & Global' : k}
                    </div>
                    <div className="text-[14px] font-bold text-nv-ink">{v.score}</div>
                    <div className="text-[9.5px] text-nv-ink-muted font-sans line-clamp-2">{v.note}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {/* Expectancy Top Edges */}
            <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
              <h3 className="font-bold text-nv-ink">Top Empirical Setup Edges (208k+ Signals)</h3>
              <div className="overflow-x-auto rounded border border-nv-border">
                <table className="w-full text-[10.5px] font-mono">
                  <thead className="bg-nv-canvas text-nv-ink-muted text-[9.5px] uppercase">
                    <tr>
                      <th className="text-left px-2 py-1">Setup</th>
                      <th className="text-left px-2 py-1">VGM/RRG</th>
                      <th className="text-right px-2 py-1">N</th>
                      <th className="text-right px-2 py-1">Win%</th>
                      <th className="text-right px-2 py-1">Avg R</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border/50">
                    {(expectancy?.topEdges ?? []).map((e, idx) => (
                      <tr key={idx}>
                        <td className="px-2 py-1 text-nv-ink">{e.engine} {e.timeframe} {e.side}</td>
                        <td className="px-2 py-1 text-nv-ink-muted">{e.vgmGrade}/{e.rrgQuadrant}</td>
                        <td className="px-2 py-1 text-right text-nv-ink-2">{e.evaluatedCount}</td>
                        <td className="px-2 py-1 text-right text-emerald-600 dark:text-emerald-400 font-bold">{e.winRatePct}%</td>
                        <td className="px-2 py-1 text-right text-nv-ink">{e.avgR?.toFixed(2) ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Alpha Decay Monitor */}
            <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
              <h3 className="font-bold text-nv-ink">Live Signal Drift &amp; Alpha-Decay (30d vs Base)</h3>
              <div className="overflow-x-auto rounded border border-nv-border max-h-[260px]">
                <table className="w-full text-[10.5px] font-mono">
                  <thead className="bg-nv-canvas text-nv-ink-muted text-[9.5px] uppercase">
                    <tr>
                      <th className="text-left px-2 py-1">Sleeve</th>
                      <th className="text-right px-2 py-1">Base%</th>
                      <th className="text-right px-2 py-1">30d%</th>
                      <th className="text-right px-2 py-1">z</th>
                      <th className="text-left px-2 py-1">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border/50">
                    {drift.slice(0, 14).map((d, idx) => (
                      <tr key={idx}>
                        <td className="px-2 py-1 text-nv-ink">{d.engine} {d.timeframe} {d.side}</td>
                        <td className="px-2 py-1 text-right text-nv-ink-2">{d.baselineWinRatePct}%</td>
                        <td className="px-2 py-1 text-right text-nv-ink">{d.recentWinRatePct}%</td>
                        <td className="px-2 py-1 text-right text-nv-ink-muted">{d.zScore}</td>
                        <td
                          className={`px-2 py-1 font-bold ${
                            d.status === 'HOT'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : d.status === 'DECAYING'
                                ? 'text-rose-600 dark:text-rose-400'
                                : d.status === 'COOLING'
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-nv-ink-muted'
                          }`}
                        >
                          {d.status}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Smart Money Convergence */}
          {smartMoney.length > 0 && (
            <div className="rounded-lg border border-nv-border bg-nv-surface p-3 space-y-2">
              <h3 className="font-bold text-nv-ink">Smart-Money Convergence Index (Top 12)</h3>
              <div className="overflow-x-auto rounded border border-nv-border">
                <table className="w-full text-[10.5px] font-mono">
                  <thead className="bg-nv-canvas text-nv-ink-muted text-[9.5px] uppercase">
                    <tr>
                      <th className="text-left px-2 py-1">Ticker</th>
                      <th className="text-left px-2 py-1">Sector</th>
                      <th className="text-right px-2 py-1">Score</th>
                      <th className="text-left px-2 py-1">Badge</th>
                      <th className="text-right px-2 py-1">Deliv%</th>
                      <th className="text-left px-2 py-1">Futures</th>
                      <th className="text-left px-2 py-1">Drivers</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border/50">
                    {smartMoney.slice(0, 12).map((s) => (
                      <tr key={s.ticker}>
                        <td className="px-2 py-1 font-bold text-nv-ink">{s.ticker}</td>
                        <td className="px-2 py-1 font-sans text-nv-ink-muted">{s.sector}</td>
                        <td className="px-2 py-1 text-right font-bold text-nv-accent">{s.score}</td>
                        <td className="px-2 py-1 text-nv-ink-2">{s.badge.replace(/_/g, ' ')}</td>
                        <td className="px-2 py-1 text-right text-nv-ink-2">
                          {s.deliveryPct > 0 ? `${s.deliveryPct.toFixed(0)}%` : '—'}
                        </td>
                        <td className="px-2 py-1 text-nv-ink-muted">{s.futuresBuildup ?? '—'}</td>
                        <td className="px-2 py-1 font-sans text-nv-ink-muted">{s.reasons.join(' · ') || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
