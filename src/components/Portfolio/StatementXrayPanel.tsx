import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  PieChart,
  ShieldAlert,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { PortfolioHolding, PortfolioModel, StockRecord } from '../../types/market';
import type { StageAnalysisMap } from '../../utils/portfolioXrayEngine';
import {
  exportXrayToXlsx,
  parseEquityStatementFile,
  parseEquityStatementText,
  SAMPLE_STATEMENT_CSV,
  type ParsedStatementHolding,
} from '../../utils/statementParser';
import {
  analyzeStatementPortfolio,
  type XrayVerdict,
} from '../../utils/portfolioXrayEngine';

interface StatementXrayPanelProps {
  stocks: StockRecord[];
  stageMap: StageAnalysisMap;
  portfolio: PortfolioModel;
  onImportToPortfolio: (next: PortfolioModel) => void;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
}

const VERDICT_BADGE: Record<XrayVerdict, string> = {
  KEEP: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40',
  HOLD: 'bg-sky-500/15 text-sky-400 border-sky-500/40',
  TRIM: 'bg-amber-500/15 text-amber-400 border-amber-500/40',
  SELL: 'bg-rose-500/15 text-rose-400 border-rose-500/40',
};

function formatInr(val: number): string {
  const sign = val < 0 ? '-' : '';
  return `${sign}₹${Math.round(Math.abs(val)).toLocaleString('en-IN')}`;
}

export const StatementXrayPanel: React.FC<StatementXrayPanelProps> = ({
  stocks,
  stageMap,
  portfolio,
  onImportToPortfolio,
  onInspectStock,
  onOpenChart,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [parsedHoldings, setParsedHoldings] = useState<ParsedStatementHolding[]>([]);
  const [sourceLabel, setSourceLabel] = useState<string>('');
  const [pasteMode, setPasteMode] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [verdictFilter, setVerdictFilter] = useState<'ALL' | XrayVerdict>('ALL');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const report = useMemo(() => {
    if (parsedHoldings.length === 0) return null;
    return analyzeStatementPortfolio(parsedHoldings, stocks, stageMap);
  }, [parsedHoldings, stageMap, stocks]);

  const filteredRows = useMemo(() => {
    if (!report) return [];
    if (verdictFilter === 'ALL') return report.rows;
    return report.rows.filter((r) => r.verdict === verdictFilter);
  }, [report, verdictFilter]);

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setStatusMsg(null);
    const res = await parseEquityStatementFile(file);
    if (res.holdings.length === 0) {
      setStatusMsg(res.warnings[0] || 'No holdings detected in file.');
      return;
    }
    setParsedHoldings(res.holdings);
    setSourceLabel(`${file.name} (${res.detectedBroker})`);
    setStatusMsg(`Parsed ${res.holdings.length} holdings from ${file.name}.`);
  };

  const handleParsePasted = () => {
    const res = parseEquityStatementText(pasteText);
    if (res.holdings.length === 0) {
      setStatusMsg(res.warnings[0] || 'Could not detect holdings from pasted text.');
      return;
    }
    setParsedHoldings(res.holdings);
    setSourceLabel('Pasted Statement');
    setPasteMode(false);
    setStatusMsg(`Parsed ${res.holdings.length} holdings from pasted statement.`);
  };

  const handleLoadSample = () => {
    const res = parseEquityStatementText(SAMPLE_STATEMENT_CSV);
    setParsedHoldings(res.holdings);
    setSourceLabel('Sample Zerodha Holdings.csv');
    setStatusMsg(`Loaded ${res.holdings.length} sample holdings for X-Ray demo.`);
  };

  const handleImportToDesk = () => {
    if (!report) return;
    const imported: PortfolioHolding[] = report.rows.map((r) => ({
      ticker: r.ticker,
      quantity: r.quantity,
      avgCost: r.avgCost > 0 ? r.avgCost : r.ltp,
      weightPct: Number(r.weightPct.toFixed(2)),
    }));
    onImportToPortfolio({
      ...portfolio,
      holdings: imported,
      updatedAtIso: new Date().toISOString(),
    });
    setStatusMsg(`Imported ${imported.length} holdings into your Desk Portfolio.`);
  };

  return (
    <div className="space-y-4">
      {/* Upload & Controls Card */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="p-2 rounded-lg bg-sky-500/15 text-sky-400 border border-sky-400/30">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-nv-ink">
                Equity Statement Upload &amp; Portfolio X-Ray
              </h2>
              <p className="text-xs text-nv-ink-muted">
                Upload your Zerodha Console, Groww, Upstox, Fyers, or Angel One <strong>.xlsx</strong> / <strong>.csv</strong> statement for VGM ratings, Stage 1–4 health, Keep/Hold/Trim/Sell verdicts &amp; tax-harvesting ideas.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => void handleFileSelected(e.target.files?.[0])}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Upload .XLSX / .CSV
            </button>
            <button
              type="button"
              onClick={() => setPasteMode((v) => !v)}
              className="px-3 py-2 rounded-lg border border-nv-border bg-nv-canvas text-xs font-medium text-nv-ink-2 hover:text-nv-ink cursor-pointer"
            >
              Paste CSV
            </button>
            <button
              type="button"
              onClick={handleLoadSample}
              className="px-3 py-2 rounded-lg border border-nv-border bg-nv-canvas text-xs font-medium text-sky-400 hover:border-sky-400/50 cursor-pointer"
            >
              Load Sample
            </button>
          </div>
        </div>

        {pasteMode && (
          <div className="space-y-2 pt-2 border-t border-nv-border">
            <textarea
              rows={5}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="Paste CSV/Excel rows including header (Symbol, Qty, Avg Price)..."
              className="w-full rounded-lg bg-nv-canvas border border-nv-border p-2.5 text-xs font-mono text-nv-ink"
            />
            <button
              type="button"
              onClick={handleParsePasted}
              className="px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs cursor-pointer"
            >
              Analyze Pasted Statement
            </button>
          </div>
        )}

        {statusMsg && (
          <div className="rounded-lg border border-sky-500/35 bg-sky-500/10 px-3 py-2 text-xs text-sky-300 flex items-center justify-between gap-2">
            <span>{statusMsg}</span>
            {sourceLabel && <span className="font-mono text-[11px] opacity-80">{sourceLabel}</span>}
          </div>
        )}
      </div>

      {report && (
        <>
          {/* Executive KPI Strip */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div className="rounded-xl border border-nv-border bg-nv-surface p-3.5">
              <div className="text-[11px] text-nv-ink-muted">Portfolio VGM Health</div>
              <div className="text-xl font-bold font-mono text-sky-400 mt-0.5">
                {report.overallVgmHealth} / 100
              </div>
              <div className="text-[11px] text-nv-ink-subtle">Weighted Conviction</div>
            </div>
            <div className="rounded-xl border border-nv-border bg-nv-surface p-3.5">
              <div className="text-[11px] text-nv-ink-muted">Current Value</div>
              <div className="text-xl font-bold font-mono text-nv-ink mt-0.5">
                {formatInr(report.totalCurrentValueInr)}
              </div>
              <div className="text-[11px] text-nv-ink-subtle">
                Invested {formatInr(report.totalInvestedInr)}
              </div>
            </div>
            <div className="rounded-xl border border-nv-border bg-nv-surface p-3.5">
              <div className="text-[11px] text-nv-ink-muted">Unrealized P&amp;L</div>
              <div
                className={`text-xl font-bold font-mono mt-0.5 ${
                  report.totalPnlInr >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatInr(report.totalPnlInr)}
              </div>
              <div className="text-[11px] font-mono text-nv-ink-subtle">
                {report.totalPnlPct >= 0 ? '+' : ''}
                {report.totalPnlPct.toFixed(2)}%
              </div>
            </div>
            <div className="rounded-xl border border-nv-border bg-nv-surface p-3.5">
              <div className="text-[11px] text-nv-ink-muted">-10% Nifty Stress Test</div>
              <div className="text-xl font-bold font-mono text-amber-400 mt-0.5">
                {formatInr(report.stressNiftyMinus10PctInr)}
              </div>
              <div className="text-[11px] text-nv-ink-subtle">Est. Beta {report.portfolioBeta}</div>
            </div>
            <div className="rounded-xl border border-nv-border bg-nv-surface p-3.5">
              <div className="text-[11px] text-nv-ink-muted">Action Breakdown</div>
              <div className="flex flex-wrap gap-1.5 mt-1.5 text-[10px] font-bold">
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400">
                  KEEP {report.counts.KEEP}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-400">
                  HOLD {report.counts.HOLD}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400">
                  TRIM {report.counts.TRIM}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-400">
                  SELL {report.counts.SELL}
                </span>
              </div>
            </div>
          </div>

          {/* Rebalance Summary + Before vs Post-Action Metrics */}
          <div className="rounded-xl border border-nv-border bg-nv-surface p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Sparkles className="w-4 h-4 text-sky-400 mt-0.5 shrink-0" />
                <div className="text-xs text-nv-ink leading-relaxed">
                  <strong>Desk Verdict:</strong> {report.rebalanceSummary}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleImportToDesk}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Import to Desk Portfolio
                </button>
                <button
                  type="button"
                  onClick={() => exportXrayToXlsx(report)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-nv-border bg-nv-canvas text-xs font-semibold text-nv-ink hover:border-sky-400/50 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export X-Ray .XLSX
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-nv-border text-xs">
              <div className="rounded-lg bg-nv-canvas px-3 py-2 border border-nv-border">
                <div className="text-[10px] text-nv-ink-muted">Post-Action VGM Health</div>
                <div className="font-mono font-bold text-emerald-400">
                  {report.overallVgmHealth} → {report.postAction.projectedVgmHealth}/100
                </div>
              </div>
              <div className="rounded-lg bg-nv-canvas px-3 py-2 border border-nv-border">
                <div className="text-[10px] text-nv-ink-muted">Post-Action Stage 2 %</div>
                <div className="font-mono font-bold text-sky-400">
                  {report.postAction.currentStage2Pct}% → {report.postAction.projectedStage2Pct}%
                </div>
              </div>
              <div className="rounded-lg bg-nv-canvas px-3 py-2 border border-nv-border">
                <div className="text-[10px] text-nv-ink-muted">Post-Action Grade A/B %</div>
                <div className="font-mono font-bold text-emerald-400">
                  {report.postAction.currentGradeAbPct}% → {report.postAction.projectedGradeAbPct}%
                </div>
              </div>
              <div className="rounded-lg bg-nv-canvas px-3 py-2 border border-nv-border">
                <div className="text-[10px] text-nv-ink-muted">Capital Redeployed</div>
                <div className="font-mono font-bold text-nv-ink">
                  {formatInr(report.postAction.redeployedCapitalInr)}
                </div>
              </div>
            </div>
          </div>

          {/* Risk & Opportunity Cards */}
          {(report.overweightSectors.length > 0 ||
            report.taxHarvestCandidates.length > 0 ||
            report.commodityFxRollup.length > 0 ||
            report.tailPositionsCount > 0) && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="rounded-xl border border-nv-border bg-nv-surface p-3.5 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-nv-ink">
                  <PieChart className="w-3.5 h-3.5 text-amber-400" />
                  Concentration &amp; Tail Cleanup
                </div>
                {report.overweightSectors.length > 0 ? (
                  report.overweightSectors.map((sec) => (
                    <div key={sec.sector} className="text-[11px] text-amber-300">
                      • {sec.sector}: <strong>{sec.weightPct.toFixed(1)}%</strong> ({sec.count} stocks)
                    </div>
                  ))
                ) : (
                  <div className="text-[11px] text-emerald-400">✓ No sector exceeds 22% weight.</div>
                )}
                {report.tailPositionsCount > 0 && (
                  <div className="text-[11px] text-nv-ink-muted">
                    • {report.tailPositionsCount} tiny (&lt;1.5%) tail stocks totaling{' '}
                    {formatInr(report.tailCapitalInr)} — consider consolidating.
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-nv-border bg-nv-surface p-3.5 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-nv-ink">
                  <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
                  Tax-Harvesting &amp; LTCG Guard
                </div>
                {report.taxHarvestCandidates.length === 0 && report.almostLtcgGuards.length === 0 ? (
                  <div className="text-[11px] text-nv-ink-muted">
                    No immediate tax-loss harvest or 330–364 day LTCG alerts.
                  </div>
                ) : (
                  <>
                    {report.taxHarvestCandidates.slice(0, 3).map((t) => (
                      <div key={t.ticker} className="text-[11px] text-rose-300">
                        • Harvest <strong>{t.ticker}</strong> ({t.verdict}): {formatInr(t.lossInr)} loss offset
                      </div>
                    ))}
                    {report.almostLtcgGuards.slice(0, 2).map((g) => (
                      <div key={g.ticker} className="text-[11px] text-amber-300">
                        • Hold <strong>{g.ticker}</strong> ({g.daysHeld}d): wait {365 - g.daysHeld}d for 12.5% LTCG
                      </div>
                    ))}
                  </>
                )}
              </div>

              <div className="rounded-xl border border-nv-border bg-nv-surface p-3.5 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-nv-ink">
                  <AlertTriangle className="w-3.5 h-3.5 text-sky-400" />
                  Macro Commodity &amp; FX Exposure
                </div>
                {report.commodityFxRollup.slice(0, 4).map((m) => (
                  <div key={m.theme} className="text-[11px] text-nv-ink-2 flex justify-between">
                    <span className="truncate pr-2">{m.theme}</span>
                    <span className="font-mono font-semibold text-sky-400">
                      {m.weightPct.toFixed(1)}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Filter Pills + Holdings X-Ray Table */}
          <div className="rounded-xl border border-nv-border bg-nv-surface overflow-hidden">
            <div className="px-4 py-2.5 border-b border-nv-border flex flex-wrap items-center justify-between gap-2 bg-nv-chrome">
              <div className="text-xs font-bold text-nv-ink">
                Holdings X-Ray ({filteredRows.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(['ALL', 'KEEP', 'HOLD', 'TRIM', 'SELL'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setVerdictFilter(f)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border cursor-pointer ${
                      verdictFilter === f
                        ? 'bg-sky-500/15 text-sky-400 border-sky-400/50'
                        : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                    }`}
                  >
                    {f === 'ALL' ? `All (${report.rows.length})` : `${f} (${report.counts[f]})`}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-nv-border text-nv-ink-muted text-left">
                    <th className="py-2.5 px-3">Stock</th>
                    <th className="py-2.5 px-2 text-right">Qty / Wt</th>
                    <th className="py-2.5 px-2 text-right">Avg → LTP</th>
                    <th className="py-2.5 px-2 text-right">P&amp;L</th>
                    <th className="py-2.5 px-2 text-center">VGM Rating</th>
                    <th className="py-2.5 px-2">Stage</th>
                    <th className="py-2.5 px-2">Verdict &amp; Rationale</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/60">
                  {filteredRows.map((r) => (
                    <tr key={r.ticker} className="hover:bg-nv-surface-hover">
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-nv-ink">{r.ticker}</div>
                        <div className="text-[10px] text-nv-ink-muted truncate max-w-[140px]">
                          {r.sector}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono">
                        <div>{r.quantity}</div>
                        <div className="text-[10px] text-nv-ink-muted">{r.weightPct.toFixed(1)}%</div>
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono">
                        <div className="text-nv-ink-muted">₹{r.avgCost.toFixed(1)}</div>
                        <div className="text-nv-ink font-semibold">₹{r.ltp.toFixed(1)}</div>
                      </td>
                      <td
                        className={`py-2.5 px-2 text-right font-mono font-semibold ${
                          r.unrealizedPnlInr >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        <div>{formatInr(r.unrealizedPnlInr)}</div>
                        <div className="text-[10px]">
                          {r.unrealizedPnlPct >= 0 ? '+' : ''}
                          {r.unrealizedPnlPct.toFixed(1)}%
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-center">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500/15 text-sky-400 font-mono font-bold">
                          {r.vgmScore} · {r.vgmGrade}
                        </span>
                        <div className="text-[9px] text-nv-ink-muted mt-0.5">
                          V:{r.valueScore} G:{r.growthScore} M:{r.momentumScore}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 font-mono text-[11px]">
                        {r.stage.replace('STAGE_', 'S')}
                      </td>
                      <td className="py-2.5 px-2 max-w-[260px]">
                        <span
                          className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold mb-1 ${
                            VERDICT_BADGE[r.verdict]
                          }`}
                        >
                          {r.verdictLabel}
                        </span>
                        <div className="text-[11px] text-nv-ink-2 leading-snug">
                          {r.reasons[0]}
                        </div>
                        {r.swapCandidate && (
                          <div className="mt-1 inline-flex items-center gap-1 text-[10px] text-emerald-400">
                            <ArrowRightLeft className="w-3 h-3" />
                            Swap → <strong>{r.swapCandidate.ticker}</strong> (VGM{' '}
                            {r.swapCandidate.vgmScore} {r.swapCandidate.vgmGrade})
                          </div>
                        )}
                        {r.taxHint && (
                          <div className="text-[10px] text-amber-300 mt-0.5">{r.taxHint}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right space-x-1">
                        <button
                          type="button"
                          onClick={() => onInspectStock(r.ticker)}
                          className="px-2 py-1 rounded border border-nv-border text-[10px] hover:border-sky-400/50 cursor-pointer"
                        >
                          Inspect
                        </button>
                        {onOpenChart && (
                          <button
                            type="button"
                            onClick={() => onOpenChart(r.ticker)}
                            className="px-2 py-1 rounded bg-sky-500/15 text-sky-400 text-[10px] font-semibold hover:bg-sky-500/25 cursor-pointer"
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
          </div>
        </>
      )}
    </div>
  );
};
