import React, { useEffect, useMemo, useState } from 'react';
import { authFetch } from '../../lib/authFetch';
import {
  AlertTriangle,
  Bell,
  CandlestickChart,
  CheckCircle2,
  Eye,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  FiiDiiSession,
  PortfolioHolding,
  Reg30Disclosure,
  StockMfOwnership,
  StockRecord,
  TapeInstrument,
} from '../../types/market';
import { computeSectorRankings, formatInr, formatSignedPct } from '../../utils/analytics';
import { computeUniverseStageAnalyses } from '../../utils/stageAnalysisEngine';
import {
  ALERT_CONDITION_META,
  computeMarketReadinessChecklist,
  computePortfolioStageHealth,
  createDefaultScannerAlerts,
  evaluateScannerAlerts,
  type PortfolioActionVerdict,
  type ScannerAlertCondition,
  type ScannerAlertRule,
} from '../../utils/phase3Engines';

const ALERTS_STORAGE_KEY = 'nv_phase3_scanner_alerts_v1';
const TELEGRAM_CFG_KEY = 'nv_telegram_alert_cfg_v1';

interface TelegramConfig {
  botToken: string;
  chatId: string;
}

function loadTelegramCfg(): TelegramConfig {
  try {
    const raw = localStorage.getItem(TELEGRAM_CFG_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return { botToken: String(p.botToken || ''), chatId: String(p.chatId || '') };
    }
  } catch {}
  return { botToken: '', chatId: '' };
}

interface PortfolioStageAlertPanelProps {
  holdings: PortfolioHolding[];
  watchlistTickers: string[];
  stocks: StockRecord[];
  tape: TapeInstrument[];
  fiiDiiFlows: FiiDiiSession[];
  indiaVix: number | null;
  disclosures?: Reg30Disclosure[];
  ownershipMap?: Record<string, StockMfOwnership>;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
}

function loadStoredAlerts(): ScannerAlertRule[] | null {
  try {
    const raw = localStorage.getItem(ALERTS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function saveStoredAlerts(rules: ScannerAlertRule[]): void {
  try {
    localStorage.setItem(ALERTS_STORAGE_KEY, JSON.stringify(rules.slice(0, 50)));
  } catch {
    // ignore storage quota
  }
}

function formatInrCompact(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)}L`;
  return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
}

const VERDICT_STYLE: Record<PortfolioActionVerdict, string> = {
  'HOLD LEADER': 'text-nv-positive font-semibold',
  'TRAIL TIGHT': 'text-nv-accent font-semibold',
  'WATCH SUPPORT': 'text-nv-info font-medium',
  'TRIM / EXIT': 'text-nv-negative font-bold',
};

export const PortfolioStageAlertPanel: React.FC<PortfolioStageAlertPanelProps> = ({
  holdings,
  watchlistTickers,
  stocks,
  tape,
  fiiDiiFlows,
  indiaVix,
  disclosures,
  ownershipMap,
  onInspectStock,
  onOpenChart,
}) => {
  const [auditScope, setAuditScope] = useState<'HOLDINGS' | 'WATCHLIST'>('HOLDINGS');
  const [alertFilter, setAlertFilter] = useState<'ALL' | 'TRIGGERED' | 'ARMED'>('ALL');
  const [newTicker, setNewTicker] = useState<string>('');
  const [newCondition, setNewCondition] = useState<ScannerAlertCondition>('PRICE_ABOVE');
  const [newThreshold, setNewThreshold] = useState<string>('');
  const [newNote, setNewNote] = useState<string>('');
  const [tgConfig, setTgConfig] = useState<TelegramConfig>(() => loadTelegramCfg());
  const [tgStatus, setTgStatus] = useState<string | null>(null);
  const [tgSending, setTgSending] = useState(false);

  const saveTgConfig = (next: TelegramConfig) => {
    setTgConfig(next);
    try {
      localStorage.setItem(TELEGRAM_CFG_KEY, JSON.stringify(next));
    } catch {}
  };

  const handleSendTelegram = async (testOnly: boolean) => {
    if (!tgConfig.chatId.trim()) {
      setTgStatus('Enter your Telegram Chat ID first.');
      return;
    }
    setTgSending(true);
    setTgStatus(null);
    try {
      const triggered = evaluatedAlerts.filter((a) => a.triggered);
      const message = testOnly
        ? `Indus Equity Desk: Telegram Smart Alerts connected (${evaluatedAlerts.length} active rules, ${triggered.length} currently triggered).`
        : triggered.length === 0
        ? `Indus Equity Desk: 0 triggered alerts right now (${evaluatedAlerts.length} armed).`
        : [
            `Indus Equity Desk Alert (${triggered.length} triggered):`,
            ...triggered
              .slice(0, 10)
              .map(
                (a) =>
                  `• ${a.ticker} (${formatInr(a.cmp)}): ${a.conditionLabel} — ${a.liveValueLabel} [${a.stageShort}, RS ${a.rsRating}]`
              ),
          ].join('\n');

      const res = await authFetch('/api/alerts/telegram-send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          botToken: tgConfig.botToken.trim(),
          chatId: tgConfig.chatId.trim(),
          message,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      setTgStatus(testOnly ? 'Test alert delivered to Telegram.' : `Sent ${triggered.length} triggered alerts to Telegram.`);
    } catch (err) {
      setTgStatus(err instanceof Error ? err.message : 'Telegram send failed.');
    } finally {
      setTgSending(false);
    }
  };

  const analyses = useMemo(() => {
    const sectorRankings = computeSectorRankings(stocks);
    const sectorQuadMap = new Map(sectorRankings.map((s) => [s.sector, s.quadrant]));
    return computeUniverseStageAnalyses(stocks, {
      sectorQuadrantBySector: sectorQuadMap,
      disclosures,
      stockMfOwnership: ownershipMap,
    });
  }, [stocks, disclosures, ownershipMap]);

  const portfolioTickers = useMemo(
    () => Array.from(new Set([...holdings.map((h) => h.ticker), ...watchlistTickers])),
    [holdings, watchlistTickers]
  );

  const [alertRules, setAlertRules] = useState<ScannerAlertRule[]>(() => loadStoredAlerts() ?? []);

  // Seed institutional defaults once live stocks hydrate if user has no saved rules
  useEffect(() => {
    if (stocks.length === 0) return;
    if (alertRules.length > 0) return;
    const stored = loadStoredAlerts();
    if (stored && stored.length > 0) {
      setAlertRules(stored);
      return;
    }
    const defaults = createDefaultScannerAlerts(stocks, analyses, portfolioTickers);
    if (defaults.length > 0) {
      setAlertRules(defaults);
      saveStoredAlerts(defaults);
    }
  }, [stocks, analyses, portfolioTickers, alertRules.length]);

  const healthAudit = useMemo(
    () => computePortfolioStageHealth(holdings, watchlistTickers, stocks, analyses),
    [holdings, watchlistTickers, stocks, analyses]
  );

  const readiness = useMemo(
    () =>
      computeMarketReadinessChecklist({
        stocks,
        tape,
        fiiDiiFlows,
        indiaVix,
        disclosures,
        ownershipMap,
      }),
    [stocks, tape, fiiDiiFlows, indiaVix, disclosures, ownershipMap]
  );

  const evaluatedAlerts = useMemo(
    () => evaluateScannerAlerts(alertRules, stocks, analyses),
    [alertRules, stocks, analyses]
  );

  const visibleAlerts = useMemo(() => {
    if (alertFilter === 'TRIGGERED') return evaluatedAlerts.filter((a) => a.triggered);
    if (alertFilter === 'ARMED') return evaluatedAlerts.filter((a) => !a.triggered);
    return evaluatedAlerts;
  }, [evaluatedAlerts, alertFilter]);

  const triggeredCount = useMemo(
    () => evaluatedAlerts.filter((a) => a.triggered).length,
    [evaluatedAlerts]
  );

  const sortedStockOptions = useMemo(
    () => [...stocks].sort((a, b) => a.ticker.localeCompare(b.ticker)),
    [stocks]
  );

  const conditionMeta = ALERT_CONDITION_META[newCondition];

  const handleSelectAlertTicker = (ticker: string) => {
    setNewTicker(ticker);
    const s = stocks.find((st) => st.ticker === ticker);
    if (!s) return;
    if (newCondition === 'PRICE_ABOVE') {
      setNewThreshold(String(Math.round(s.cmp * 1.03)));
    } else if (newCondition === 'PRICE_BELOW') {
      setNewThreshold(String(Math.round(s.cmp * 0.95)));
    } else if (newCondition === 'RS_ABOVE') {
      setNewThreshold('80');
    } else if (newCondition === 'RVOL_SURGE') {
      setNewThreshold('1.8');
    }
  };

  const handleSelectCondition = (cond: ScannerAlertCondition) => {
    setNewCondition(cond);
    const s = stocks.find((st) => st.ticker === newTicker);
    if (cond === 'PRICE_ABOVE') {
      setNewThreshold(s ? String(Math.round(s.cmp * 1.03)) : '1000');
    } else if (cond === 'PRICE_BELOW') {
      setNewThreshold(s ? String(Math.round(s.cmp * 0.95)) : '900');
    } else if (cond === 'RS_ABOVE') {
      setNewThreshold('80');
    } else if (cond === 'RVOL_SURGE') {
      setNewThreshold('1.8');
    } else {
      setNewThreshold('0');
    }
  };

  const handleAddAlert = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTicker) return;
    const thresholdNum = conditionMeta.needsThreshold
      ? Number(newThreshold) || conditionMeta.defaultThreshold
      : 0;

    const rule: ScannerAlertRule = {
      id: `alert-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      ticker: newTicker.toUpperCase(),
      condition: newCondition,
      threshold: thresholdNum,
      note: newNote.trim() || `${ALERT_CONDITION_META[newCondition].label} radar`,
      enabled: true,
      createdAtIso: new Date().toISOString(),
    };

    const next = [rule, ...alertRules];
    setAlertRules(next);
    saveStoredAlerts(next);
    setNewTicker('');
    setNewThreshold('');
    setNewNote('');
  };

  const handleToggleAlert = (id: string) => {
    const next = alertRules.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r));
    setAlertRules(next);
    saveStoredAlerts(next);
  };

  const handleDeleteAlert = (id: string) => {
    const next = alertRules.filter((r) => r.id !== id);
    setAlertRules(next);
    saveStoredAlerts(next);
  };

  const activeAuditRows =
    auditScope === 'HOLDINGS' ? healthAudit.holdingRows : healthAudit.watchlistRows;

  return (
    <div className="space-y-3.5 pb-14" data-testid="portfolio-stage-alert-panel">
      {/* SECTION 1: Daily Market Readiness & Institutional Execution Playbook */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-nv-accent" />
              <h2 className="text-[13px] font-semibold text-nv-ink font-display">
                Daily Market Readiness &amp; Execution Exposure Playbook
              </h2>
              <span className="num font-mono text-[11px] text-nv-ink-muted">
                · Score {readiness.readinessScore}/100
              </span>
            </div>
            <p className="text-[11px] text-nv-ink-muted mt-0.5">{readiness.actionDirective}</p>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-nv-ink-subtle">Posture</div>
              <div
                className={`font-mono font-bold ${
                  readiness.exposureCapPct >= 75
                    ? 'text-nv-positive'
                    : readiness.exposureCapPct >= 50
                    ? 'text-nv-accent'
                    : 'text-nv-negative'
                }`}
              >
                {readiness.postureLabel}
              </div>
            </div>
            <div className="border-l border-nv-border pl-4">
              <div className="text-[10px] uppercase tracking-wider text-nv-ink-subtle">Exposure Cap</div>
              <div className="num font-mono font-bold text-nv-ink">{readiness.exposureCapPct}%</div>
            </div>
            <div className="border-l border-nv-border pl-4">
              <div className="text-[10px] uppercase tracking-wider text-nv-ink-subtle">Risk / Trade</div>
              <div className="num font-mono font-bold text-nv-info">
                {readiness.suggestedRiskPerTradePct.toFixed(2)}%
              </div>
            </div>
          </div>
        </div>

        {/* 6-Point Auto-Graded Market Readiness Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
          {readiness.checks.map((chk) => (
            <div
              key={chk.id}
              className="bg-nv-canvas border border-nv-border rounded-md px-3 py-2 flex flex-col justify-between gap-1"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-semibold text-nv-ink">{chk.label}</span>
                <span
                  className={`inline-flex items-center gap-1 font-mono text-[10.5px] font-semibold ${
                    chk.status === 'PASS'
                      ? 'text-nv-positive'
                      : chk.status === 'CAUTION'
                      ? 'text-nv-accent'
                      : 'text-nv-negative'
                  }`}
                >
                  {chk.status === 'PASS' ? (
                    <CheckCircle2 className="w-3 h-3" />
                  ) : chk.status === 'CAUTION' ? (
                    <AlertTriangle className="w-3 h-3" />
                  ) : (
                    <XCircle className="w-3 h-3" />
                  )}
                  {chk.status}
                </span>
              </div>
              <div className="num font-mono text-[11px] font-semibold text-nv-ink-2">
                {chk.metric}
              </div>
              <div className="text-[10.5px] text-nv-ink-subtle leading-snug">{chk.note}</div>
            </div>
          ))}
        </div>
      </div>

      {/* SECTION 2: Portfolio & Watchlist Stage Health + Trailing-Stop Audit */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-nv-border flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-[13px] font-semibold text-nv-ink font-display">
              Portfolio &amp; Watchlist Stage Health + Trailing-Stop Audit
            </h3>
            <p className="text-[11px] text-nv-ink-muted mt-0.5">
              Health Score{' '}
              <strong className="num font-mono text-nv-ink">{healthAudit.summary.healthScore}/100</strong>{' '}
              · Stage 2 Wt{' '}
              <strong className="num font-mono text-nv-positive">
                {healthAudit.summary.stage2WeightPct}%
              </strong>{' '}
              · Avg RS{' '}
              <strong className="num font-mono text-nv-accent">
                {healthAudit.summary.avgWeightedRs}
              </strong>{' '}
              · Trim Alerts{' '}
              <strong
                className={`num font-mono ${
                  healthAudit.summary.trimExitCount > 0 ? 'text-nv-negative' : 'text-nv-positive'
                }`}
              >
                {healthAudit.summary.trimExitCount}
              </strong>{' '}
              · Capital at Stop Risk{' '}
              <strong className="num font-mono text-nv-ink">
                {formatInrCompact(healthAudit.summary.totalCapitalAtRiskInr)}
              </strong>
            </p>
          </div>

          <div className="inline-flex items-center gap-1 bg-nv-canvas p-0.5 rounded-md border border-nv-border text-[11px]">
            <button
              type="button"
              data-testid="audit-scope-holdings"
              onClick={() => setAuditScope('HOLDINGS')}
              className={`px-2.5 py-1 rounded font-medium cursor-pointer whitespace-nowrap ${
                auditScope === 'HOLDINGS'
                  ? 'bg-nv-primary text-nv-on-primary'
                  : 'text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              Holdings ({healthAudit.holdingRows.length})
            </button>
            <button
              type="button"
              data-testid="audit-scope-watchlist"
              onClick={() => setAuditScope('WATCHLIST')}
              className={`px-2.5 py-1 rounded font-medium cursor-pointer whitespace-nowrap ${
                auditScope === 'WATCHLIST'
                  ? 'bg-nv-primary text-nv-on-primary'
                  : 'text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              Watchlist ({healthAudit.watchlistRows.length})
            </button>
          </div>
        </div>

        <div className="overflow-x-auto" data-testid="portfolio-stage-audit-table">
          <table className="w-full text-[12px] border-collapse">
            <thead>
              <tr className="bg-nv-chrome border-b border-nv-border text-[10px] uppercase tracking-wider text-nv-ink-subtle">
                <th className="text-left px-3 py-2 font-medium">Ticker</th>
                <th className="text-right px-2 py-2 font-medium">CMP / 1D</th>
                <th className="text-right px-2 py-2 font-medium">
                  {auditScope === 'HOLDINGS' ? 'Curr. Return' : '1M Return'}
                </th>
                <th className="text-left px-2 py-2 font-medium">Stage · RS</th>
                <th className="text-right px-2 py-2 font-medium">50-DMA Δ</th>
                <th className="text-right px-2 py-2 font-medium">Trailing Stop</th>
                <th className="text-right px-2 py-2 font-medium">Stop Risk</th>
                <th className="text-right px-2 py-2 font-medium">Inst</th>
                <th className="text-left px-2 py-2 font-medium">Action Verdict</th>
                <th className="text-right px-3 py-2 font-medium">Act</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/50">
              {activeAuditRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-6 text-center text-xs text-nv-ink-muted">
                    No {auditScope === 'HOLDINGS' ? 'portfolio holdings' : 'watchlist stocks'} tracked yet.
                  </td>
                </tr>
              ) : (
                activeAuditRows.map((row) => (
                  <tr
                    key={`${row.scope}-${row.ticker}`}
                    onClick={() => onInspectStock(row.ticker)}
                    className="hover:bg-nv-surface-hover/70 cursor-pointer transition-colors"
                  >
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-semibold text-nv-ink">{row.ticker}</span>
                        {auditScope === 'HOLDINGS' && (
                          <span className="num font-mono text-[10px] text-nv-ink-subtle">
                            {row.weightPct.toFixed(1)}%
                          </span>
                        )}
                      </div>
                      <div className="text-[10.5px] text-nv-ink-subtle truncate max-w-[140px]">
                        {row.sector}
                      </div>
                    </td>
                    <td className="px-2 py-2 text-right whitespace-nowrap">
                      <div className="num font-mono font-semibold text-nv-ink">{formatInr(row.cmp)}</div>
                      <div
                        className={`num font-mono text-[10.5px] ${
                          row.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                        }`}
                      >
                        {formatSignedPct(row.change1dPct, 1)}
                      </div>
                    </td>
                    <td
                      className={`num font-mono text-right px-2 py-2 font-semibold whitespace-nowrap ${
                        row.currentReturnPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      {formatSignedPct(row.currentReturnPct, 2)}
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap">
                      <div
                        className={`font-mono text-[11px] font-semibold ${
                          row.stage === 'STAGE_2'
                            ? 'text-nv-positive'
                            : row.stage === 'STAGE_1B'
                            ? 'text-nv-info'
                            : row.stage === 'STAGE_3'
                            ? 'text-nv-accent'
                            : row.stage === 'STAGE_4'
                            ? 'text-nv-negative'
                            : 'text-nv-ink-muted'
                        }`}
                      >
                        {row.stageShort}
                      </div>
                      <div className="num font-mono text-[10.5px] text-nv-ink-subtle">
                        RS {row.rsRating}
                      </div>
                    </td>
                    <td
                      className={`num font-mono text-right px-2 py-2 whitespace-nowrap ${
                        row.extensionFrom50DmaPct >= 20
                          ? 'text-nv-accent font-semibold'
                          : row.extensionFrom50DmaPct < 0
                          ? 'text-nv-negative'
                          : 'text-nv-ink-2'
                      }`}
                    >
                      {formatSignedPct(row.extensionFrom50DmaPct, 1)}
                    </td>
                    <td className="px-2 py-2 text-right whitespace-nowrap">
                      <div className="num font-mono font-semibold text-nv-ink">
                        {formatInr(row.trailingStopPrice)}
                      </div>
                      <div className="text-[10px] text-nv-ink-subtle">{row.stopBasis}</div>
                    </td>
                    <td className="px-2 py-2 text-right whitespace-nowrap">
                      <div className="num font-mono text-nv-negative font-semibold">
                        -{row.riskToStopPct.toFixed(1)}%
                      </div>
                      {auditScope === 'HOLDINGS' && row.capitalAtRiskInr > 0 && (
                        <div className="num font-mono text-[10px] text-nv-ink-subtle">
                          {formatInrCompact(row.capitalAtRiskInr)}
                        </div>
                      )}
                    </td>
                    <td className="num font-mono text-right px-2 py-2 text-nv-ink-2 whitespace-nowrap">
                      {row.institutionalScore}/4
                    </td>
                    <td className="px-2 py-2 max-w-[220px]">
                      <div className={`font-mono text-[11px] ${VERDICT_STYLE[row.actionVerdict]}`}>
                        {row.actionVerdict}
                      </div>
                      <div className="text-[10.5px] text-nv-ink-subtle truncate" title={row.verdictReason}>
                        {row.verdictReason}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {onOpenChart && (
                          <button
                            type="button"
                            aria-label={`Chart ${row.ticker}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenChart(row.ticker);
                            }}
                            className="p-1 rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink-2 cursor-pointer"
                          >
                            <CandlestickChart className="w-3.5 h-3.5 text-nv-accent" />
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`Inspect ${row.ticker}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onInspectStock(row.ticker);
                          }}
                          className="p-1 rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink-2 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* SECTION 3: Live Multi-Condition Scanner Alert Center */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-nv-accent" />
            <h3 className="text-[13px] font-semibold text-nv-ink font-display">
              Live Multi-Condition Scanner Alerts
            </h3>
            <span className="num font-mono text-[11px] text-nv-ink-muted">
              · {triggeredCount} Triggered / {evaluatedAlerts.length} Active Rules
            </span>
          </div>

          <div className="inline-flex items-center gap-1 bg-nv-canvas p-0.5 rounded-md border border-nv-border text-[11px]">
            {(
              [
                { id: 'ALL', label: `All (${evaluatedAlerts.length})` },
                { id: 'TRIGGERED', label: `Triggered (${triggeredCount})` },
                { id: 'ARMED', label: `Armed (${evaluatedAlerts.length - triggeredCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setAlertFilter(tab.id)}
                className={`px-2.5 py-1 rounded font-medium cursor-pointer whitespace-nowrap ${
                  alertFilter === tab.id
                    ? 'bg-nv-surface-2 text-nv-ink'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Create Alert Bar */}
        <form
          onSubmit={handleAddAlert}
          data-testid="create-scanner-alert-form"
          className="px-4 py-2.5 bg-nv-chrome border-b border-nv-border flex flex-wrap items-center gap-2"
        >
          <select
            value={newTicker}
            onChange={(e) => handleSelectAlertTicker(e.target.value)}
            aria-label="Select ticker for alert"
            data-testid="alert-ticker-select"
            className="h-8 px-2.5 bg-nv-canvas border border-nv-border rounded-md text-xs text-nv-ink min-w-[175px]"
          >
            <option value="">Select NSE Ticker...</option>
            {sortedStockOptions.map((s) => (
              <option key={s.ticker} value={s.ticker}>
                {s.ticker} ({formatInr(s.cmp, 0)})
              </option>
            ))}
          </select>

          <select
            value={newCondition}
            onChange={(e) => handleSelectCondition(e.target.value as ScannerAlertCondition)}
            aria-label="Alert condition"
            data-testid="alert-condition-select"
            className="h-8 px-2.5 bg-nv-canvas border border-nv-border rounded-md text-xs text-nv-ink"
          >
            {(Object.keys(ALERT_CONDITION_META) as ScannerAlertCondition[]).map((key) => (
              <option key={key} value={key}>
                {ALERT_CONDITION_META[key].label}
              </option>
            ))}
          </select>

          {conditionMeta.needsThreshold && (
            <input
              type="number"
              step="0.1"
              value={newThreshold}
              onChange={(e) => setNewThreshold(e.target.value)}
              placeholder={`Target (${conditionMeta.unit})`}
              aria-label="Alert threshold value"
              data-testid="alert-threshold-input"
              className="num font-mono w-28 h-8 px-2.5 bg-nv-canvas border border-nv-border rounded-md text-xs text-nv-ink"
            />
          )}

          <input
            type="text"
            value={newNote}
            onChange={(e) => setNewNote(e.target.value)}
            placeholder="Thesis note (optional)..."
            aria-label="Alert note"
            data-testid="alert-note-input"
            className="h-8 px-2.5 bg-nv-canvas border border-nv-border rounded-md text-xs text-nv-ink flex-1 min-w-[160px]"
          />

          <button
            type="submit"
            disabled={!newTicker}
            data-testid="alert-add-submit"
            className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-semibold text-nv-on-primary bg-nv-primary hover:bg-nv-primary-hover disabled:opacity-40 rounded-md cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Alert
          </button>
        </form>

        {/* Live Evaluated Alerts Table */}
        <div className="overflow-x-auto" data-testid="scanner-alerts-table">
          <table className="w-full text-[12px] border-collapse">
            <thead>
              <tr className="bg-nv-chrome border-b border-nv-border text-[10px] uppercase tracking-wider text-nv-ink-subtle">
                <th className="text-left px-3 py-2 font-medium">Status</th>
                <th className="text-left px-2 py-2 font-medium">Ticker</th>
                <th className="text-left px-2 py-2 font-medium">Rule Condition</th>
                <th className="text-right px-2 py-2 font-medium">Live Value</th>
                <th className="text-right px-2 py-2 font-medium">Distance</th>
                <th className="text-left px-2 py-2 font-medium">Stage · RS</th>
                <th className="text-left px-2 py-2 font-medium">Note</th>
                <th className="text-right px-3 py-2 font-medium">Manage</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/50">
              {visibleAlerts.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-6 text-center text-xs text-nv-ink-muted">
                    No alerts match this filter. Create a price, RS, breakout, or volume alert above.
                  </td>
                </tr>
              ) : (
                visibleAlerts.map((alert) => (
                  <tr
                    key={alert.id}
                    data-testid={`alert-row-${alert.ticker}`}
                    onClick={() => onInspectStock(alert.ticker)}
                    className={`cursor-pointer transition-colors ${
                      !alert.enabled ? 'opacity-50' : 'hover:bg-nv-surface-hover/70'
                    }`}
                  >
                    <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px] font-semibold">
                      {!alert.enabled ? (
                        <span className="text-nv-ink-subtle">PAUSED</span>
                      ) : alert.triggered ? (
                        <span className="text-nv-positive">TRIGGERED</span>
                      ) : (
                        <span className="text-nv-info">ARMED</span>
                      )}
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap">
                      <div className="font-mono font-semibold text-nv-ink">{alert.ticker}</div>
                      <div className="num font-mono text-[10.5px] text-nv-ink-subtle">
                        {formatInr(alert.cmp)}{' '}
                        <span className={alert.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
                          ({formatSignedPct(alert.change1dPct, 1)})
                        </span>
                      </div>
                    </td>
                    <td className="px-2 py-2 font-medium text-nv-ink whitespace-nowrap">
                      {alert.conditionLabel}
                    </td>
                    <td className="num font-mono text-right px-2 py-2 font-semibold text-nv-ink whitespace-nowrap">
                      {alert.liveValueLabel}
                    </td>
                    <td className="num font-mono text-right px-2 py-2 text-[11px] text-nv-ink-2 whitespace-nowrap">
                      {alert.distanceLabel}
                    </td>
                    <td className="px-2 py-2 font-mono text-[11px] text-nv-ink-2 whitespace-nowrap">
                      {alert.stageShort} · RS {alert.rsRating}
                    </td>
                    <td className="px-2 py-2 text-[11px] text-nv-ink-muted truncate max-w-[200px]">
                      {alert.note}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleAlert(alert.id);
                          }}
                          className="px-2 py-0.5 text-[10.5px] font-mono rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink-2 cursor-pointer"
                        >
                          {alert.enabled ? 'Pause' : 'Resume'}
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete alert for ${alert.ticker}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteAlert(alert.id);
                          }}
                          className="p-1 rounded border border-nv-border bg-nv-canvas hover:text-nv-negative text-nv-ink-muted cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Telegram Bot Smart Alert Delivery */}
        <div
          className="px-4 py-3 bg-nv-chrome border-t border-nv-border flex flex-wrap items-center justify-between gap-2.5"
          data-testid="telegram-alert-config"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-nv-ink">
              <Send className="w-3.5 h-3.5 text-nv-info" />
              <span>Telegram Smart Alerts</span>
            </span>
            <input
              type="password"
              value={tgConfig.botToken}
              onChange={(e) => saveTgConfig({ ...tgConfig, botToken: e.target.value })}
              placeholder="Bot Token (or server env)"
              aria-label="Telegram Bot Token"
              className="h-7.5 px-2.5 w-48 bg-nv-canvas border border-nv-border rounded text-xs font-mono text-nv-ink"
            />
            <input
              type="text"
              value={tgConfig.chatId}
              onChange={(e) => saveTgConfig({ ...tgConfig, chatId: e.target.value })}
              placeholder="Telegram Chat ID"
              aria-label="Telegram Chat ID"
              className="h-7.5 px-2.5 w-36 bg-nv-canvas border border-nv-border rounded text-xs font-mono text-nv-ink"
            />
            <button
              type="button"
              disabled={tgSending}
              onClick={() => void handleSendTelegram(true)}
              className="h-7.5 px-2.5 text-[11px] font-medium bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded text-nv-ink cursor-pointer disabled:opacity-40"
            >
              Test Ping
            </button>
            <button
              type="button"
              disabled={tgSending}
              onClick={() => void handleSendTelegram(false)}
              className="h-7.5 px-3 text-[11px] font-semibold bg-nv-info/15 hover:bg-nv-info/25 border border-nv-info/40 rounded text-nv-info cursor-pointer disabled:opacity-40"
            >
              Send Triggered ({triggeredCount})
            </button>
          </div>
          {tgStatus && <span className="text-[11px] font-mono text-nv-ink-muted">{tgStatus}</span>}
        </div>
      </div>
    </div>
  );
};
