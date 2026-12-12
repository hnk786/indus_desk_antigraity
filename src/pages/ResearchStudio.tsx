import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { authFetch } from '../lib/authFetch';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  FileText,
  FileUp,
  Globe,
  Layers,
  Loader2,
  Printer,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  ManagementGuidanceRow,
  ResearchReportRecord,
  SectorName,
  StockRecord,
} from '../types/market';
import type {
  InstitutionalReport,
  PdfDocCategory,
  ReportStyle,
  ReportType,
  UploadedPdfAttachment,
} from '../types/research';
import {
  loadCachedInstitutionalReport,
  saveCachedInstitutionalReport,
} from '../lib/firestoreRepo';
import { formatInr, toFirestoreDocId } from '../utils/analytics';
import { ReportRenderer } from '../components/ReportRenderer';

interface ResearchStudioProps {
  stocks: StockRecord[];
  reports?: ResearchReportRecord[];
  initialTicker?: string;
  initialSector?: string;
  initialReportType?: ReportType;
  userEmail: string | null;
  onSaveReport?: (report: ResearchReportRecord) => Promise<void>;
  onInspectStock?: (ticker: string) => void;
  onUpdateStockGuidance?: (
    ticker: string,
    rows: ManagementGuidanceRow[],
    sourceLabel: string,
    parsedAtIst: string
  ) => void;
}

const FALLBACK_SECTORS: string[] = [
  'Financial Services',
  'Information Technology',
  'Oil Gas & Consumable Fuels',
  'Automobile and Auto Components',
  'Metals & Mining',
  'Healthcare',
  'Fast Moving Consumer Goods',
];
const PDF_CATEGORIES: PdfDocCategory[] = [
  'Concall Transcript',
  'Annual Report',
  'Credit Rating Note',
];

function makeCacheKey(type: ReportType, target: string, style: ReportStyle): string {
  return `${type}_${toFirestoreDocId(target).toLowerCase()}_${style}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Unable to read PDF "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

export const ResearchStudio: React.FC<ResearchStudioProps> = ({
  stocks,
  initialTicker,
  initialSector,
  initialReportType,
  userEmail,
  onInspectStock,
  onUpdateStockGuidance,
}) => {
  const availableSectors = useMemo(() => {
    const set = new Set<string>();
    for (const s of stocks) {
      if (s.sector) set.add(s.sector);
    }
    const list = Array.from(set).sort((a, b) => a.localeCompare(b));
    return list.length > 0 ? list : FALLBACK_SECTORS;
  }, [stocks]);

  const [reportType, setReportType] = useState<ReportType>(initialReportType ?? 'stock');
  const [selectedTicker, setSelectedTicker] = useState<string>(
    initialTicker || stocks[0]?.ticker || 'RELIANCE'
  );
  const [selectedSector, setSelectedSector] = useState<string>(
    initialSector || availableSectors[0] || 'Financial Services'
  );
  const [reportStyle, setReportStyle] = useState<ReportStyle>('deep_dive');
  const [forceRefresh, setForceRefresh] = useState<boolean>(false);
  const [enableSearchGrounding, setEnableSearchGrounding] = useState<boolean>(false);
  const [analystFocus, setAnalystFocus] = useState<string>('');
  const [pdfCategory, setPdfCategory] = useState<PdfDocCategory>('Concall Transcript');
  const [uploadedPdfs, setUploadedPdfs] = useState<UploadedPdfAttachment[]>([]);

  const [report, setReport] = useState<InstitutionalReport | null>(null);
  const [cacheOrigin, setCacheOrigin] = useState<
    'MEMORY_CACHE' | 'FIRESTORE_CACHE' | 'SERVER_GEMINI_CACHE' | 'DESK_BASELINE' | 'LIVE_GEMINI'
  >('DESK_BASELINE');
  const [isLoadingCache, setIsLoadingCache] = useState<boolean>(false);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [generationStage, setGenerationStage] = useState<string>('');
  const [statusBanner, setStatusBanner] = useState<{ type: 'ok' | 'info' | 'err'; text: string } | null>(
    null
  );

  // Instant client-side memory cache keyed by `${type}_${target}_${style}`
  const memoryCacheRef = useRef<Map<string, InstitutionalReport>>(new Map());
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Sync when user clicks 'Report' on Morning Desk Briefing or Nifty 500 Screener
  useEffect(() => {
    if (initialTicker) {
      setReportType('stock');
      setSelectedTicker(initialTicker);
    }
  }, [initialTicker]);

  useEffect(() => {
    if (initialReportType) {
      setReportType(initialReportType);
    }
  }, [initialReportType]);

  const activeTarget = reportType === 'stock' ? selectedTicker : selectedSector;
  const activeCacheKey = useMemo(
    () => makeCacheKey(reportType, activeTarget, reportStyle),
    [reportType, activeTarget, reportStyle]
  );

  // Instant cache loader: Memory -> Firestore research_reports/{cacheKey} -> Server Desk/Gemini Cache
  useEffect(() => {
    let cancelled = false;

    async function loadInstantReport() {
      setStatusBanner(null);

      // 1. Client memory cache hit
      const memHit = memoryCacheRef.current.get(activeCacheKey);
      if (memHit && !forceRefresh) {
        setReport(memHit);
        setCacheOrigin(memHit.sourceMode === 'GEMINI_GROUNDED' ? 'MEMORY_CACHE' : 'DESK_BASELINE');
        return;
      }

      setIsLoadingCache(true);
      try {
        // 2. Firestore research_reports/{cacheKey} check
        const fsHit = await loadCachedInstitutionalReport(activeCacheKey).catch(() => null);
        if (!cancelled && fsHit) {
          memoryCacheRef.current.set(activeCacheKey, fsHit);
          setReport(fsHit);
          setCacheOrigin('FIRESTORE_CACHE');
          setIsLoadingCache(false);
          return;
        }

        // 3. Server API instant cache / deterministic baseline
        const qs = new URLSearchParams({
          type: reportType,
          target: activeTarget,
          style: reportStyle,
        });
        const res = await fetch(`/api/research/report?${qs.toString()}`);
        const data = await res.json();
        if (!cancelled && res.ok && data.report) {
          memoryCacheRef.current.set(activeCacheKey, data.report as InstitutionalReport);
          setReport(data.report as InstitutionalReport);
          setCacheOrigin(
            data.cacheSource === 'SERVER_GEMINI_CACHE' ? 'SERVER_GEMINI_CACHE' : 'DESK_BASELINE'
          );
        }
      } catch {
        if (!cancelled) {
          setStatusBanner({
            type: 'err',
            text: 'Unable to fetch report baseline from server.',
          });
        }
      } finally {
        if (!cancelled) setIsLoadingCache(false);
      }
    }

    loadInstantReport();
    return () => {
      cancelled = true;
    };
  }, [activeCacheKey, reportType, activeTarget, reportStyle, forceRefresh]);

  const handlePdfFilesSelected = useCallback(
    async (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      setStatusBanner(null);
      const next: UploadedPdfAttachment[] = [...uploadedPdfs];

      for (const file of Array.from(fileList)) {
        if (next.length >= 3) {
          setStatusBanner({
            type: 'info',
            text: 'Maximum of 3 PDF attachments per institutional report.',
          });
          break;
        }
        const isPdf =
          file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
        if (!isPdf) {
          setStatusBanner({
            type: 'err',
            text: `Unsupported file "${file.name}". Please upload PDF documents (.pdf) only.`,
          });
          continue;
        }
        if (file.size > 10 * 1024 * 1024) {
          setStatusBanner({
            type: 'err',
            text: `"${file.name}" exceeds the 10 MB per-file limit.`,
          });
          continue;
        }
        try {
          const base64Data = await readFileAsBase64(file);
          next.push({
            name: file.name,
            category: pdfCategory,
            sizeBytes: file.size,
            base64Data,
          });
        } catch (err) {
          setStatusBanner({
            type: 'err',
            text: err instanceof Error ? err.message : 'Failed to parse PDF file.',
          });
        }
      }

      setUploadedPdfs(next);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    },
    [uploadedPdfs, pdfCategory]
  );

  const handleRemovePdf = (name: string) => {
    setUploadedPdfs((prev) => prev.filter((p) => p.name !== name));
  };

  const handleGenerateWithGemini = async () => {
    setStatusBanner(null);
    setIsGenerating(true);
    setGenerationStage(
      enableSearchGrounding
        ? uploadedPdfs.length > 0
          ? `Parsing ${uploadedPdfs.length} PDF(s) & grounding via Gemini Live Search...`
          : 'Grounding BSE/NSE filings, credit notes & 30D news via Gemini Live Search...'
        : uploadedPdfs.length > 0
        ? `Synthesizing Firestore fundamentals + ${uploadedPdfs.length} PDF(s) via Gemini Flash...`
        : 'Synthesizing Firestore fundamentals, ratios & valuation model via Gemini Flash...'
    );

    try {
      const res = await authFetch('/api/research/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reportType,
          target: activeTarget,
          reportStyle,
          forceRefresh: forceRefresh || uploadedPdfs.length > 0 || cacheOrigin === 'DESK_BASELINE',
          enableSearchGrounding,
          analystFocus,
          pdfs: uploadedPdfs,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.report) {
        // Keep existing Desk Quant Baseline report active & visible below
        setStatusBanner({
          type: res.status === 429 ? 'info' : 'err',
          text:
            data.error ||
            'Gemini synthesis failed after retries. Desk Quant Baseline remains active below.',
        });
        return;
      }

      const generated = data.report as InstitutionalReport;
      memoryCacheRef.current.set(generated.cacheKey, generated);
      setReport(generated);
      setCacheOrigin(data.cacheHit ? 'SERVER_GEMINI_CACHE' : 'LIVE_GEMINI');

      // Persist generated report into Firestore research_reports/{cacheKey}
      const fsSave = await saveCachedInstitutionalReport(generated).catch(() => ({
        persisted: false,
        reason: 'Cached in server session (sign in to persist to Firestore).',
      }));

      const modeTag = enableSearchGrounding ? 'live-grounded' : 'fundamentals-synthesized';
      setStatusBanner({
        type: 'ok',
        text: fsSave.persisted
          ? `Generated ${modeTag} ${reportStyle === 'deep_dive' ? '9-Page Deep Dive' : '2-Page Tear Sheet'} for ${activeTarget} (${generated.modelUsed}) and cached in Firestore.`
          : `Generated ${modeTag} report for ${activeTarget} (${generated.modelUsed}). ${fsSave.reason ?? ''}`,
      });
      setForceRefresh(false);
    } catch {
      setStatusBanner({
        type: 'err',
        text: 'Network error contacting Research Studio API. Desk Quant Baseline remains active below.',
      });
    } finally {
      setIsGenerating(false);
      setGenerationStage('');
    }
  };

  const handlePrintPdf = () => {
    window.print();
  };

  const cacheOriginBadge = useMemo(() => {
    switch (cacheOrigin) {
      case 'FIRESTORE_CACHE':
        return { label: 'Firestore Cache Hit · Instant', cls: 'text-nv-positive border-nv-positive/35 bg-nv-positive/10' };
      case 'LIVE_GEMINI':
        return {
          label: report?.modelUsed?.includes('Google Search')
            ? 'Gemini Flash + Live Search'
            : 'Gemini Flash · Fundamentals',
          cls: 'text-nv-positive border-nv-positive/35 bg-nv-positive/10',
        };
      case 'SERVER_GEMINI_CACHE':
      case 'MEMORY_CACHE':
        return { label: 'AI Cache Hit · Instant', cls: 'text-nv-info border-sky-400/35 bg-sky-500/10' };
      default:
        return { label: 'Desk Quant Baseline · Active Fallback', cls: 'text-nv-accent border-nv-accent/35 bg-nv-accent/10' };
    }
  }, [cacheOrigin, report?.modelUsed]);

  return (
    <div className="space-y-4" data-testid="studio-view">
      {/* ====================================================================
          CONFIGURATION, PDF UPLOAD & CACHING CONTROL CONSOLE (.no-print)
         ==================================================================== */}
      <section className="no-print bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3.5">
        {/* Row 1: Report Type, Target Selector & Report Style */}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-2.5 flex-1">
            {/* Report Type Toggle */}
            <div className="space-y-1 shrink-0">
              <span className="block text-[11px] uppercase tracking-wider text-nv-ink-muted font-semibold">
                Report Type
              </span>
              <div
                className="inline-flex bg-nv-canvas border border-nv-border rounded-md p-0.5"
                role="tablist"
                aria-label="Research Report Type"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={reportType === 'stock'}
                  onClick={() => setReportType('stock')}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    reportType === 'stock'
                      ? 'bg-nv-surface-2 text-nv-ink border border-nv-border-strong'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  Stock Research
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={reportType === 'sector'}
                  onClick={() => setReportType('sector')}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    reportType === 'sector'
                      ? 'bg-nv-surface-2 text-nv-ink border border-nv-border-strong'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  Sector / Industry
                </button>
              </div>
            </div>

            {/* Target Selector */}
            {reportType === 'stock' ? (
              <label className="space-y-1 text-xs min-w-[215px] max-w-[290px] flex-1">
                <span className="block text-[11px] uppercase tracking-wider text-nv-ink-muted font-semibold">
                  Coverage Equity (Nifty 500)
                </span>
                <select
                  aria-label="Select coverage stock"
                  value={selectedTicker}
                  onChange={(e) => setSelectedTicker(e.target.value)}
                  className="w-full h-9 px-2.5 bg-nv-canvas border border-nv-border focus:border-nv-accent rounded-md text-xs text-nv-ink focus:outline-none"
                >
                  {stocks.map((s) => (
                    <option key={s.ticker} value={s.ticker}>
                      {s.ticker} — {s.name} ({s.sector ?? 'Unclassified'} · {formatInr(s.cmp, 0)})
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="space-y-1 text-xs min-w-[190px] max-w-[250px] flex-1">
                <span className="block text-[11px] uppercase tracking-wider text-nv-ink-muted font-semibold">
                  NSE Sector / Industry
                </span>
                <select
                  aria-label="Select coverage sector"
                  value={selectedSector}
                  onChange={(e) => setSelectedSector(e.target.value)}
                  className="w-full h-9 px-2.5 bg-nv-canvas border border-nv-border focus:border-nv-accent rounded-md text-xs text-nv-ink focus:outline-none"
                >
                  {availableSectors.map((sec) => (
                    <option key={sec} value={sec}>
                      NSE {sec}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {/* Report Style Toggle */}
            <div className="space-y-1 shrink-0">
              <span className="block text-[11px] uppercase tracking-wider text-nv-ink-muted font-semibold">
                Report Style
              </span>
              <div
                className="inline-flex bg-nv-canvas border border-nv-border rounded-md p-0.5"
                role="tablist"
                aria-label="Research Report Style"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={reportStyle === 'standard'}
                  onClick={() => setReportStyle('standard')}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    reportStyle === 'standard'
                      ? 'bg-nv-accent/15 text-nv-accent border border-nv-accent/40'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  Standard: 2-Page Tear Sheet
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={reportStyle === 'deep_dive'}
                  onClick={() => setReportStyle('deep_dive')}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    reportStyle === 'deep_dive'
                      ? 'bg-nv-accent/15 text-nv-accent border border-nv-accent/40'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  Deep Dive: 9-Page Note
                </button>
              </div>
            </div>
          </div>

          {/* Primary Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Opt-In Live Google Search Grounding Switch (Default OFF for Free Tier) */}
            <button
              id="toggle-live-search-grounding"
              type="button"
              role="switch"
              aria-checked={enableSearchGrounding}
              aria-label="Live Google Search Grounding"
              onClick={() => setEnableSearchGrounding((prev) => !prev)}
              title="Off by default to synthesize cleanly from Firestore fundamentals & PDFs on Gemini Free Tier. Enable to attach live Google Search web grounding."
              className={`inline-flex items-center gap-2 h-9 px-2.5 rounded-md border text-xs transition-colors cursor-pointer whitespace-nowrap ${
                enableSearchGrounding
                  ? 'bg-sky-500/10 border-sky-400/45 text-nv-info'
                  : 'bg-nv-canvas border-nv-border text-nv-ink-2 hover:border-nv-border-strong'
              }`}
            >
              <Globe className={`w-3.5 h-3.5 ${enableSearchGrounding ? 'text-nv-info' : 'text-nv-ink-subtle'}`} />
              <span>Live Google Search Grounding</span>
              <span
                className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                  enableSearchGrounding ? 'bg-nv-accent' : 'bg-nv-border-strong'
                }`}
              >
                <span
                  className={`inline-block h-3 w-3 transform rounded-full bg-white shadow-xs transition-transform ${
                    enableSearchGrounding ? 'translate-x-3.5' : 'translate-x-0.5'
                  }`}
                />
              </span>
            </button>

            <label className="inline-flex items-center gap-1.5 h-9 px-2.5 bg-nv-canvas border border-nv-border rounded-md text-xs text-nv-ink-2 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={forceRefresh}
                onChange={(e) => setForceRefresh(e.target.checked)}
                className="accent-nv-accent"
              />
              <RefreshCw className="w-3 h-3 text-nv-ink-muted" />
              <span>Force Refresh</span>
            </label>

            <button
              type="button"
              onClick={handleGenerateWithGemini}
              disabled={isGenerating}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-semibold text-nv-on-primary bg-nv-primary hover:bg-nv-primary-hover disabled:opacity-60 rounded-md cursor-pointer whitespace-nowrap transition-colors"
            >
              {isGenerating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>
                {isGenerating
                  ? 'Synthesizing Note...'
                  : enableSearchGrounding
                  ? 'Generate with Live Search'
                  : 'Generate AI Note'}
              </span>
            </button>

            <button
              type="button"
              onClick={handlePrintPdf}
              disabled={!report}
              className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-semibold text-nv-ink bg-nv-surface-2 hover:bg-nv-surface-hover border border-nv-border-strong disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5 text-nv-info" />
              <span>Export PDF / Print</span>
            </button>
          </div>
        </div>

        {/* Row 2: PDF Upload Support + Analyst Focus + Firestore Cache Status */}
        <div className="pt-3 border-t border-nv-border/80 grid grid-cols-1 xl:grid-cols-12 gap-3 items-center">
          {/* PDF Upload Control */}
          <div className="xl:col-span-6 flex flex-wrap items-center gap-2">
            <select
              aria-label="PDF document category"
              value={pdfCategory}
              onChange={(e) => setPdfCategory(e.target.value as PdfDocCategory)}
              className="h-8 px-2 bg-nv-canvas border border-nv-border rounded-md text-[11px] text-nv-ink-2 focus:outline-none focus:border-nv-accent"
            >
              {PDF_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,.pdf"
              multiple
              onChange={(e) => handlePdfFilesSelected(e.target.files)}
              className="hidden"
              id="research-pdf-upload"
            />
            <label
              htmlFor="research-pdf-upload"
              className="inline-flex items-center gap-1.5 h-8 px-3 bg-nv-canvas hover:bg-nv-surface-hover border border-dashed border-nv-border-strong hover:border-nv-accent rounded-md text-[11px] font-medium text-nv-ink-2 cursor-pointer whitespace-nowrap transition-colors"
            >
              <FileUp className="w-3.5 h-3.5 text-nv-accent" />
              <span>Attach PDF (Concall / Annual Report / Credit Note)</span>
            </label>

            {uploadedPdfs.map((pdf) => (
              <span
                key={pdf.name}
                className="inline-flex items-center gap-1.5 h-7 px-2 rounded bg-nv-surface-2 border border-nv-border-strong text-[11px] text-nv-ink"
              >
                <FileText className="w-3 h-3 text-nv-accent" />
                <span className="max-w-[130px] truncate" title={`${pdf.category}: ${pdf.name}`}>
                  {pdf.name}
                </span>
                <span className="num text-[11px] text-nv-ink-muted">{formatBytes(pdf.sizeBytes)}</span>
                <button
                  type="button"
                  onClick={() => handleRemovePdf(pdf.name)}
                  aria-label={`Remove ${pdf.name}`}
                  className="text-nv-ink-muted hover:text-nv-negative cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>

          {/* Optional Focus Input */}
          <div className="xl:col-span-3">
            <input
              type="text"
              value={analystFocus}
              onChange={(e) => setAnalystFocus(e.target.value)}
              placeholder="Optional analyst angle (e.g. margin guide, capex)..."
              aria-label="Optional analyst focus angle"
              className="w-full h-8 px-2.5 bg-nv-canvas border border-nv-border focus:border-nv-accent rounded-md text-xs text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none"
            />
          </div>

          {/* Cache Telemetry */}
          <div className="xl:col-span-3 flex flex-wrap items-center justify-end gap-2 text-[11px]">
            <span className={`inline-flex items-center gap-1 px-2 py-1 rounded border font-mono font-medium ${cacheOriginBadge.cls}`}>
              <Database className="w-3 h-3" />
              {cacheOriginBadge.label}
            </span>
            <span className="num text-nv-ink-subtle hidden 2xl:inline" title="Firestore cache document key">
              key: {activeCacheKey}
            </span>
          </div>
        </div>

        {/* Live Status / Generation / Error Banner */}
        {isGenerating && (
          <div className="flex items-center gap-2.5 px-3 py-2 rounded-md bg-nv-accent/10 border border-nv-accent/35 text-xs text-nv-accent">
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            <span>{generationStage || 'Synthesizing grounded institutional research report...'}</span>
          </div>
        )}

        {statusBanner && (
          <div
            role="status"
            className={`flex items-center gap-2 px-3 py-2 rounded-md border text-xs ${
              statusBanner.type === 'ok'
                ? 'bg-nv-positive/10 border-nv-positive/35 text-nv-positive'
                : statusBanner.type === 'err'
                ? 'bg-nv-negative/10 border-nv-negative/35 text-nv-negative'
                : 'bg-nv-surface-2 border-nv-border-strong text-nv-ink-2'
            }`}
          >
            {statusBanner.type === 'err' ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span>{statusBanner.text}</span>
            {!userEmail && statusBanner.type === 'ok' && (
              <span className="ml-auto text-[11px] text-nv-ink-muted hidden sm:inline">
                Sign in with Google in header for cross-session Firestore persistence.
              </span>
            )}
          </div>
        )}
      </section>

      {/* ====================================================================
          INSTITUTIONAL REPORT VIEWPORT
         ==================================================================== */}
      {isLoadingCache && !report ? (
        <div className="bg-nv-surface border border-nv-border rounded-lg p-12 flex flex-col items-center justify-center gap-3 text-xs text-nv-ink-muted">
          <Loader2 className="w-5 h-5 animate-spin text-nv-accent" />
          <span>Loading institutional research workspace for {activeTarget}...</span>
        </div>
      ) : report ? (
        <ReportRenderer
          report={report}
          stock={reportType === 'stock' ? stocks.find((s) => s.ticker === selectedTicker) : undefined}
          allStocks={stocks}
          uploadedPdfs={uploadedPdfs}
          onInspectStock={onInspectStock}
          onUpdateStockGuidance={onUpdateStockGuidance}
        />
      ) : (
        <div className="bg-nv-surface border border-nv-border rounded-lg p-10 text-center text-xs text-nv-ink-muted space-y-2">
          <Layers className="w-6 h-6 mx-auto text-nv-ink-subtle" />
          <p>Select a Nifty 500 equity or NSE sector above to load its institutional research note.</p>
        </div>
      )}
    </div>
  );
};

export default ResearchStudio;
