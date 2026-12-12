import React, { useEffect, useMemo, useRef, useState } from 'react';
import { authFetch } from '../../lib/authFetch';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ExternalLink,
  FileUp,
  Layers,
  Loader2,
  Plus,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { StockRecord } from '../../types/market';
import type {
  SotpModelRecord,
  SotpSegmentInput,
  SotpValuationMethod,
} from '../../types/sotp';
import {
  buildInitialSotpModel,
  getConglomerateProfile,
} from '../../data/conglomerateRegistry';
import { computeSotpValuation } from '../../utils/sotpEngine';
import {
  loadSotpModelFromFirestore,
  saveSotpModelToFirestore,
} from '../../lib/firestoreRepo';
import { formatInr, formatInrCr, formatSignedPct } from '../../utils/analytics';

interface SotpWorkbenchProps {
  stock: StockRecord;
  allStocks: StockRecord[];
  initialModel?: SotpModelRecord | null;
  mode?: 'drawer' | 'report';
  onSelectStock?: (ticker: string) => void;
  onModelUpdated?: (model: SotpModelRecord) => void;
}

const METHOD_OPTIONS: { value: SotpValuationMethod; label: string }[] = [
  { value: 'EV_EBITDA', label: 'EV / EBITDA' },
  { value: 'PE', label: 'P / E' },
  { value: 'PB', label: 'P / B' },
  { value: 'EV_SALES', label: 'EV / Sales' },
  { value: 'LISTED_STAKE', label: 'Listed Stake' },
  { value: 'NAV_BOOK', label: 'NAV / Book' },
];

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Unable to read "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

export const SotpWorkbench: React.FC<SotpWorkbenchProps> = ({
  stock,
  allStocks,
  initialModel,
  mode = 'drawer',
  onSelectStock,
  onModelUpdated,
}) => {
  const ticker = stock.ticker.toUpperCase();
  const profile = useMemo(() => getConglomerateProfile(ticker), [ticker]);

  const [model, setModel] = useState<SotpModelRecord>(() =>
    initialModel && initialModel.ticker.toUpperCase() === ticker
      ? initialModel
      : buildInitialSotpModel(stock, allStocks)
  );
  const [loadingInit, setLoadingInit] = useState<boolean>(false);
  const [extractingMode, setExtractingMode] = useState<'filings' | 'pdf' | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [warningMessage, setWarningMessage] = useState<string | null>(null);
  const [isEditing, setIsEditing] = useState<boolean>(mode === 'drawer');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Hydrate saved SOTP model from Firestore or Server cache when stock changes
  useEffect(() => {
    let cancelled = false;
    setWarningMessage(null);
    setStatusMessage(null);

    const fallback =
      initialModel && initialModel.ticker.toUpperCase() === ticker
        ? initialModel
        : buildInitialSotpModel(stock, allStocks);
    setModel(fallback);

    const hydrate = async () => {
      setLoadingInit(true);
      try {
        // 1. Check server session cache first (fast, zero API cost)
        const serverRes = await fetch(`/api/sotp/${encodeURIComponent(ticker)}`).catch(() => null);
        if (!cancelled && serverRes && serverRes.ok) {
          const serverJson = (await serverRes.json()) as {
            cached?: boolean;
            model?: SotpModelRecord;
          };
          if (serverJson.cached && serverJson.model) {
            setModel(serverJson.model);
            setLoadingInit(false);
            return;
          }
        }

        // 2. Check Firestore persisted SOTP model
        const fsModel = await loadSotpModelFromFirestore(ticker);
        if (!cancelled && fsModel) {
          setModel(fsModel);
          // Sync to server memory so Research Studio also sees it immediately
          void authFetch('/api/sotp/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: fsModel }),
          }).catch(() => {});
        }
      } finally {
        if (!cancelled) setLoadingInit(false);
      }
    };

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [ticker]);

  const computed = useMemo(
    () => computeSotpValuation(stock, model, allStocks.length > 0 ? allStocks : [stock]),
    [stock, model, allStocks]
  );

  const updateSegment = (segId: string, patch: Partial<SotpSegmentInput>) => {
    setModel((prev) => ({
      ...prev,
      extractionMode:
        prev.extractionMode === 'STRUCTURAL_ONLY' ? 'ANALYST_CUSTOM' : prev.extractionMode,
      segments: prev.segments.map((s) => (s.id === segId ? { ...s, ...patch } : s)),
      updatedAtIso: new Date().toISOString(),
    }));
  };

  const handleAddSegment = () => {
    const idx = model.segments.length + 1;
    const newSeg: SotpSegmentInput = {
      id: `custom_seg_${Date.now()}`,
      name: `Business Segment ${idx}`,
      businessType: 'Operating Vertical',
      valuationMethod: 'EV_EBITDA',
      listedTicker: null,
      purePlayPeers: [],
      stakePct: null,
      revenueCr: null,
      ebitdaCr: null,
      patCr: null,
      bookValueCr: null,
      customMultiple: null,
      holdcoDiscountOverridePct: null,
      notes: '',
    };
    setModel((prev) => ({
      ...prev,
      extractionMode: 'ANALYST_CUSTOM',
      segments: [...prev.segments, newSeg],
      updatedAtIso: new Date().toISOString(),
    }));
    setIsEditing(true);
  };

  const handleDeleteSegment = (segId: string) => {
    if (model.segments.length <= 1) return;
    setModel((prev) => ({
      ...prev,
      extractionMode: 'ANALYST_CUSTOM',
      segments: prev.segments.filter((s) => s.id !== segId),
      updatedAtIso: new Date().toISOString(),
    }));
  };

  const persistModel = async (targetModel: SotpModelRecord, showFeedback = true) => {
    setSaving(true);
    try {
      await authFetch('/api/sotp/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: targetModel }),
      });
      const fsRes = await saveSotpModelToFirestore(targetModel);
      onModelUpdated?.(targetModel);
      if (showFeedback) {
        setStatusMessage(
          fsRes.persisted
            ? 'SOTP model saved to Firestore & synced with Research Studio.'
            : fsRes.reason || 'SOTP model synced with live session & Research Studio.'
        );
      }
    } catch {
      if (showFeedback) {
        setWarningMessage('Unable to sync SOTP model to server right now.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleExtractFromFilings = async () => {
    setExtractingMode('filings');
    setWarningMessage(null);
    setStatusMessage(null);
    try {
      const res = await authFetch('/api/sotp/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticker,
          currentModel: model,
        }),
      });
      const json = (await res.json()) as {
        model?: SotpModelRecord;
        warning?: string;
        error?: string;
        usedGemini?: boolean;
      };
      if (!res.ok || !json.model) {
        throw new Error(json.error || 'Segment extraction failed.');
      }
      setModel(json.model);
      onModelUpdated?.(json.model);
      if (json.warning) {
        setWarningMessage(json.warning);
      } else {
        const fsRes = await saveSotpModelToFirestore(json.model);
        setStatusMessage(
          `Extracted segment disclosures${json.model.fiscalPeriod ? ` (${json.model.fiscalPeriod})` : ''}${
            fsRes.persisted ? ' and cached in Firestore.' : ' and cached in live session.'
          }`
        );
      }
    } catch (err) {
      setWarningMessage(
        err instanceof Error ? err.message : 'Unable to extract segment filings right now.'
      );
    } finally {
      setExtractingMode(null);
    }
  };

  const handlePdfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    if (file.size > 10 * 1024 * 1024) {
      setWarningMessage('PDF file exceeds the 10 MB upload limit.');
      return;
    }

    setExtractingMode('pdf');
    setWarningMessage(null);
    setStatusMessage(null);

    try {
      const pdfBase64 = await readFileAsBase64(file);
      const res = await authFetch('/api/sotp/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticker,
          currentModel: model,
          pdfBase64,
          pdfFileName: file.name,
        }),
      });
      const json = (await res.json()) as {
        model?: SotpModelRecord;
        warning?: string;
        error?: string;
      };
      if (!res.ok || !json.model) {
        throw new Error(json.error || 'PDF segment parsing failed.');
      }
      setModel(json.model);
      onModelUpdated?.(json.model);
      if (json.warning) {
        setWarningMessage(json.warning);
      } else {
        const fsRes = await saveSotpModelToFirestore(json.model);
        setStatusMessage(
          `Parsed segment metrics from "${file.name}"${
            fsRes.persisted ? ' and saved to Firestore.' : '.'
          }`
        );
      }
    } catch (err) {
      setWarningMessage(err instanceof Error ? err.message : 'Unable to parse uploaded PDF.');
    } finally {
      setExtractingMode(null);
    }
  };

  const isReport = mode === 'report';

  return (
    <div className="space-y-4" data-testid="sotp-workbench">
      {/* 1. Multi-Segment / Apples-to-Oranges Advisory Banner */}
      <div
        className={`rounded-lg border p-3.5 ${
          profile
            ? 'bg-nv-accent/8 border-nv-accent/35'
            : 'bg-nv-canvas border-nv-border'
        } report-subcard`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <Layers className="w-4 h-4 text-nv-accent shrink-0" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-nv-ink">
                {profile
                  ? profile.archetype === 'HOLDCO'
                    ? 'Holding Company SOTP & Listed Stakes Valuation'
                    : 'Multi-Segment Conglomerate SOTP & Pure-Play Peer Valuation'
                  : 'Custom Sum-of-the-Parts (SOTP) Valuation Builder'}
              </h3>
              {profile && (
                <span className="px-1.5 py-0.5 text-[11px] font-mono font-semibold rounded bg-nv-accent/15 text-nv-accent border border-nv-accent/35">
                  {profile.shortTag}
                </span>
              )}
              {model.fiscalPeriod && (
                <span className="px-1.5 py-0.5 text-[11px] font-mono rounded bg-nv-positive/15 text-nv-positive border border-nv-positive/30">
                  {model.fiscalPeriod}
                </span>
              )}
              {loadingInit && (
                <span className="inline-flex items-center gap-1 text-[11px] text-nv-ink-muted">
                  <Loader2 className="w-3 h-3 animate-spin" /> Syncing saved model...
                </span>
              )}
            </div>
            <p className="text-xs text-nv-ink-2 leading-relaxed print-muted">
              {profile
                ? profile.applesToOrangesNote
                : `${stock.ticker} is classified under ${stock.sector ?? 'Unclassified'} › ${
                    stock.industry ?? '—'
                  }. Break down distinct operating divisions or listed equity stakes below to benchmark each business against its true pure-play Nifty 500 peers.`}
            </p>
          </div>

          {/* Blended Peer Benchmark vs Actual Trading Multiple */}
          {(computed.blendedPeerEvEbitda !== null || computed.blendedPeerPe !== null) && (
            <div className="shrink-0 bg-nv-chrome border border-nv-border rounded-md px-3 py-2 text-right">
              <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted">
                Blended Pure-Play Benchmark
              </div>
              <div className="num text-xs font-semibold text-nv-ink mt-0.5">
                {computed.blendedPeerEvEbitda !== null
                  ? `Peer EV/EB ${computed.blendedPeerEvEbitda.toFixed(1)}x`
                  : `Peer P/E ${computed.blendedPeerPe?.toFixed(1)}x`}
                {computed.actualEvEbitda !== null && computed.blendedPeerEvEbitda !== null && (
                  <span className="text-nv-ink-muted font-normal">
                    {' '}
                    vs Actual {computed.actualEvEbitda.toFixed(1)}x
                  </span>
                )}
              </div>
              {computed.conglomerateDiscountPct !== null && (
                <div
                  className={`num text-[11px] font-semibold mt-0.5 ${
                    computed.conglomerateDiscountPct <= 0
                      ? 'text-nv-positive'
                      : 'text-nv-accent'
                  }`}
                >
                  {computed.conglomerateDiscountPct <= 0
                    ? `${Math.abs(computed.conglomerateDiscountPct).toFixed(1)}% Conglomerate Discount`
                    : `+${computed.conglomerateDiscountPct.toFixed(1)}% Premium to Parts`}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Action Toolbar */}
        <div className="mt-3 pt-2.5 border-t border-nv-border/70 flex flex-wrap items-center justify-between gap-2 print:hidden">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={extractingMode !== null}
              onClick={handleExtractFromFilings}
              data-testid="sotp-extract-filings-btn"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold rounded-md bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary disabled:opacity-60 cursor-pointer transition-colors"
            >
              {extractingMode === 'filings' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              {extractingMode === 'filings'
                ? 'Extracting Filings...'
                : 'Extract Segments (Filings)'}
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf"
              onChange={handlePdfUpload}
              className="hidden"
            />
            <button
              type="button"
              disabled={extractingMode !== null}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-md bg-nv-surface hover:bg-nv-surface-hover text-nv-ink-2 border border-nv-border disabled:opacity-60 cursor-pointer"
            >
              {extractingMode === 'pdf' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-nv-accent" />
              ) : (
                <FileUp className="w-3.5 h-3.5 text-nv-ink-muted" />
              )}
              {extractingMode === 'pdf' ? 'Parsing PDF...' : 'Upload Results / AR PDF'}
            </button>

            {isReport && (
              <button
                type="button"
                onClick={() => setIsEditing((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-md bg-nv-surface hover:bg-nv-surface-hover text-nv-ink-2 border border-nv-border cursor-pointer"
              >
                {isEditing ? 'Done Editing' : 'Edit Segments'}
              </button>
            )}

            {isEditing && (
              <>
                <button
                  type="button"
                  onClick={handleAddSegment}
                  className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium rounded-md bg-nv-surface hover:bg-nv-surface-hover text-nv-ink-2 border border-nv-border cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-nv-positive" />
                  Add Segment
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => persistModel(model, true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-md bg-nv-positive/15 hover:bg-nv-positive/25 text-nv-positive border border-nv-positive/35 disabled:opacity-60 cursor-pointer"
                >
                  {saving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  Save Model
                </button>
              </>
            )}
          </div>

          {/* HoldCo Discount Interactive Slider */}
          {computed.hasListedStakes && (
            <div className="flex items-center gap-2 bg-nv-chrome border border-nv-border rounded-md px-2.5 py-1">
              <span className="text-[11px] text-nv-ink-muted whitespace-nowrap">
                HoldCo Discount
              </span>
              <input
                type="range"
                min={0}
                max={40}
                step={5}
                value={model.holdcoDiscountPct}
                aria-label="HoldCo Discount Percentage"
                onChange={(e) =>
                  setModel((prev) => ({
                    ...prev,
                    holdcoDiscountPct: Number(e.target.value),
                    updatedAtIso: new Date().toISOString(),
                  }))
                }
                className="w-24 accent-nv-accent cursor-pointer"
              />
              <span className="num text-[11px] font-bold text-nv-accent w-8 text-right">
                {model.holdcoDiscountPct}%
              </span>
            </div>
          )}
        </div>

        {(statusMessage || warningMessage) && (
          <div className="mt-2.5 flex items-center gap-1.5 text-[11px]">
            {warningMessage ? (
              <>
                <AlertTriangle className="w-3.5 h-3.5 text-nv-accent shrink-0" />
                <span className="text-nv-accent">{warningMessage}</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-nv-positive shrink-0" />
                <span className="text-nv-positive">{statusMessage}</span>
              </>
            )}
          </div>
        )}
      </div>

      {/* 2. SOTP Valuation Bridge KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="bg-nv-canvas border border-nv-border rounded-lg p-3 report-subcard">
          <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted print-muted">
            SOTP Fair Value / Share
          </div>
          {computed.sotpFairValuePerShare !== null ? (
            <>
              <div className="num text-base font-bold text-nv-accent print-amber mt-0.5">
                {formatInr(computed.sotpFairValuePerShare, 0)}
              </div>
              <div
                className={`num text-[11px] font-semibold ${
                  (computed.upsidePct ?? 0) >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                }`}
              >
                {computed.upsidePct !== null ? formatSignedPct(computed.upsidePct, 1) : '—'} vs CMP{' '}
                {formatInr(computed.cmp, 0)}
              </div>
            </>
          ) : (
            <>
              <div className="num text-sm font-semibold text-nv-ink-subtle mt-1">Awaiting Segment Data</div>
              <div className="text-[11px] text-nv-ink-subtle">
                Click Extract Segments or enter metrics
              </div>
            </>
          )}
        </div>

        <div className="bg-nv-canvas border border-nv-border rounded-lg p-3 report-subcard">
          <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted print-muted">
            Operating Segments EV
          </div>
          <div className="num text-base font-bold text-nv-ink mt-0.5">
            {computed.totalOperatingEvCr > 0 ? formatInrCr(computed.totalOperatingEvCr) : '—'}
          </div>
          <div className="text-[11px] text-nv-ink-subtle num">
            {computed.valuedSegmentsCount}/{computed.totalSegmentsCount} segments valued
          </div>
        </div>

        <div className="bg-nv-canvas border border-nv-border rounded-lg p-3 report-subcard">
          <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted print-muted">
            Listed Stakes (Post-{computed.holdcoDiscountPct}% Disc)
          </div>
          <div className="num text-base font-bold text-nv-info mt-0.5">
            {computed.netListedStakesCr > 0 ? formatInrCr(computed.netListedStakesCr) : '—'}
          </div>
          <div className="text-[11px] text-nv-ink-subtle num">
            {computed.grossListedStakesCr > 0
              ? `Gross MTM ${formatInrCr(computed.grossListedStakesCr)}`
              : computed.hasListedStakes
              ? 'Enter stake % or extract filings'
              : 'No listed subsidiary stakes'}
          </div>
        </div>

        <div className="bg-nv-canvas border border-nv-border rounded-lg p-3 report-subcard">
          <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted print-muted">
            {computed.hasListedStakes ? 'Implied Core Stub Value' : 'Implied SOTP Equity'}
          </div>
          {computed.hasListedStakes && computed.impliedCoreStubCr !== null ? (
            <>
              <div className="num text-base font-bold text-nv-positive mt-0.5">
                {formatInrCr(computed.impliedCoreStubCr)}
              </div>
              <div className="text-[11px] text-nv-ink-muted num">
                {computed.impliedCoreStubPerShare !== null
                  ? `${formatInr(computed.impliedCoreStubPerShare, 0)}/sh`
                  : '—'}{' '}
                ({computed.impliedCoreStubPctOfMcap?.toFixed(0)}% of MCap)
              </div>
            </>
          ) : (
            <>
              <div className="num text-base font-bold text-nv-ink mt-0.5">
                {computed.impliedEquityValueCr !== null
                  ? formatInrCr(computed.impliedEquityValueCr)
                  : '—'}
              </div>
              <div className="text-[11px] text-nv-ink-subtle num">
                Live MCap {formatInrCr(computed.marketCapCr)}
              </div>
            </>
          )}
        </div>
      </div>

      {/* 3. Interactive Segment Breakdown & Equity Bridge Table */}
      <div className="bg-nv-canvas border border-nv-border rounded-lg overflow-hidden report-subcard">
        <div className="px-3.5 py-2 bg-nv-chrome border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted print-muted">
            Segment-Wise Sum-of-the-Parts (SOTP) Valuation Breakdown
          </span>
          <span className="num text-[11px] text-nv-ink-subtle">
            Diluted Shares: {computed.dilutedSharesCr.toFixed(1)} Cr · Live CMP {formatInr(computed.cmp)}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-nv-chrome/80 border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
                <th className="text-left px-3 py-2">Business Vertical / Subsidiary</th>
                <th className="text-left px-2 py-2">Method</th>
                <th className="text-right px-2 py-2">Metric (₹ Cr / Stake %)</th>
                <th className="text-right px-2 py-2">Multiple / Disc</th>
                <th className="text-right px-2 py-2">Implied Value (₹ Cr)</th>
                <th className="text-right px-2 py-2">₹ / Share</th>
                <th className="text-right px-3 py-2">% Share</th>
                {isEditing && <th className="w-8 px-1 py-2 print:hidden" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {computed.segments.map((seg) => {
                const rawSeg = model.segments.find((s) => s.id === seg.id);
                const driverValue =
                  seg.valuationMethod === 'LISTED_STAKE'
                    ? seg.stakePct
                    : seg.valuationMethod === 'EV_EBITDA'
                    ? seg.ebitdaCr
                    : seg.valuationMethod === 'PE'
                    ? seg.patCr
                    : seg.valuationMethod === 'PB' || seg.valuationMethod === 'NAV_BOOK'
                    ? seg.bookValueCr
                    : seg.revenueCr;

                const handleMetricChange = (valStr: string) => {
                  const num = parseOptionalNumber(valStr);
                  if (seg.valuationMethod === 'LISTED_STAKE') {
                    updateSegment(seg.id, { stakePct: num });
                  } else if (seg.valuationMethod === 'EV_EBITDA') {
                    updateSegment(seg.id, { ebitdaCr: num });
                  } else if (seg.valuationMethod === 'PE') {
                    updateSegment(seg.id, { patCr: num });
                  } else if (seg.valuationMethod === 'PB' || seg.valuationMethod === 'NAV_BOOK') {
                    updateSegment(seg.id, { bookValueCr: num });
                  } else {
                    updateSegment(seg.id, { revenueCr: num });
                  }
                };

                return (
                  <tr key={seg.id} className="hover:bg-nv-surface-hover/50">
                    <td className="px-3 py-2 align-top">
                      {isEditing ? (
                        <div className="space-y-1">
                          <input
                            type="text"
                            value={rawSeg?.name ?? seg.name}
                            onChange={(e) => updateSegment(seg.id, { name: e.target.value })}
                            className="w-full min-w-[160px] bg-nv-surface border border-nv-border focus:border-nv-accent rounded px-2 py-0.5 text-xs font-semibold text-nv-ink focus:outline-none"
                          />
                          {seg.valuationMethod === 'LISTED_STAKE' ? (
                            <div className="flex items-center gap-1.5 text-[11px]">
                              <span className="text-nv-ink-muted">NSE Ticker:</span>
                              <input
                                type="text"
                                value={rawSeg?.listedTicker ?? ''}
                                placeholder="e.g. ULTRACEMCO"
                                onChange={(e) =>
                                  updateSegment(seg.id, {
                                    listedTicker: e.target.value.toUpperCase() || null,
                                  })
                                }
                                className="w-28 bg-nv-surface border border-nv-border focus:border-nv-accent rounded px-1.5 py-0.5 font-mono text-[11px] text-nv-info focus:outline-none"
                              />
                              {seg.listedSubMarketCapCr !== null && (
                                <span className="num text-nv-ink-subtle">
                                  MCap {formatInrCr(seg.listedSubMarketCapCr)}
                                </span>
                              )}
                            </div>
                          ) : (
                            <div className="text-[11px] text-nv-ink-subtle">
                              {seg.businessType}
                              {seg.peerBenchmark.peers.length > 0 && (
                                <> · Peers: {seg.peerBenchmark.peers.map((p) => p.ticker).join(', ')}</>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div>
                          <div className="font-semibold text-nv-ink flex items-center gap-1.5">
                            <span>{seg.name}</span>
                            {seg.listedTicker && (
                              <button
                                type="button"
                                onClick={() => onSelectStock?.(seg.listedTicker!)}
                                className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-sky-500/15 text-nv-info border border-sky-500/30 hover:bg-sky-500/25 cursor-pointer"
                              >
                                {seg.listedTicker}
                              </button>
                            )}
                          </div>
                          <div className="text-[11px] text-nv-ink-subtle print-muted">
                            {seg.listedSubMarketCapCr !== null
                              ? `Live MCap ${formatInrCr(seg.listedSubMarketCapCr)} @ ${formatInr(
                                  seg.listedSubCmp ?? 0
                                )}`
                              : seg.businessType}
                          </div>
                        </div>
                      )}
                    </td>

                    <td className="px-2 py-2 align-top whitespace-nowrap">
                      {isEditing ? (
                        <select
                          value={seg.valuationMethod}
                          onChange={(e) =>
                            updateSegment(seg.id, {
                              valuationMethod: e.target.value as SotpValuationMethod,
                            })
                          }
                          className="bg-nv-surface border border-nv-border rounded px-1.5 py-1 text-[11px] text-nv-ink-2 focus:outline-none focus:border-nv-accent"
                        >
                          {METHOD_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="font-mono text-[11px] text-nv-ink-2">
                          {METHOD_OPTIONS.find((m) => m.value === seg.valuationMethod)?.label}
                        </span>
                      )}
                    </td>

                    <td className="px-2 py-2 align-top text-right whitespace-nowrap">
                      {isEditing ? (
                        <div className="inline-flex flex-col items-end">
                          <input
                            type="number"
                            step="any"
                            value={driverValue ?? ''}
                            placeholder={
                              seg.valuationMethod === 'LISTED_STAKE' ? 'Stake %' : `${seg.metricUsedLabel} Cr`
                            }
                            onChange={(e) => handleMetricChange(e.target.value)}
                            className="w-24 text-right num bg-nv-surface border border-nv-border focus:border-nv-accent rounded px-2 py-0.5 text-xs text-nv-ink focus:outline-none"
                          />
                          <span className="text-[11px] text-nv-ink-subtle mt-0.5">
                            {seg.valuationMethod === 'LISTED_STAKE' ? 'Ownership %' : seg.metricUsedLabel}
                          </span>
                        </div>
                      ) : (
                        <div className="num text-nv-ink-2">
                          {driverValue !== null
                            ? seg.valuationMethod === 'LISTED_STAKE'
                              ? `${driverValue.toFixed(2)}%`
                              : formatInrCr(driverValue)
                            : '—'}
                        </div>
                      )}
                    </td>

                    <td className="px-2 py-2 align-top text-right whitespace-nowrap">
                      {seg.valuationMethod === 'LISTED_STAKE' ? (
                        <div className="num text-[11px] text-nv-info">
                          -{seg.appliedDiscountPct}% disc
                          <div className="text-[11px] text-nv-ink-subtle">Live MTM</div>
                        </div>
                      ) : isEditing ? (
                        <div className="inline-flex flex-col items-end">
                          <input
                            type="number"
                            step="0.1"
                            value={rawSeg?.customMultiple ?? ''}
                            placeholder={
                              seg.appliedMultiple !== null ? `${seg.appliedMultiple.toFixed(1)}x` : 'Multiple'
                            }
                            onChange={(e) =>
                              updateSegment(seg.id, {
                                customMultiple: parseOptionalNumber(e.target.value),
                              })
                            }
                            className="w-20 text-right num bg-nv-surface border border-nv-border focus:border-nv-accent rounded px-2 py-0.5 text-xs text-nv-accent focus:outline-none"
                          />
                          <span className="text-[11px] text-nv-ink-subtle mt-0.5">
                            {seg.multipleSource === 'CUSTOM'
                              ? 'Custom'
                              : seg.multipleSource === 'LIVE_PEER_MEDIAN'
                              ? 'Live Peer Med'
                              : seg.multipleSource === 'BOOK_1X'
                              ? '1.0x Book'
                              : seg.peerBenchmark.medianFwdPe !== null
                              ? `Peer P/E ${seg.peerBenchmark.medianFwdPe.toFixed(1)}x`
                              : 'Set Multiple'}
                          </span>
                        </div>
                      ) : (
                        <div className="num text-nv-ink">
                          {seg.appliedMultiple !== null ? `${seg.appliedMultiple.toFixed(1)}x` : '—'}
                          <div className="text-[11px] text-nv-ink-subtle">
                            {seg.multipleSource === 'LIVE_PEER_MEDIAN'
                              ? 'Peer Median'
                              : seg.multipleSource === 'CUSTOM'
                              ? 'Custom'
                              : seg.multipleSource === 'BOOK_1X'
                              ? '1.0x Book'
                              : '—'}
                          </div>
                        </div>
                      )}
                    </td>

                    <td className="num text-right px-2 py-2 align-top font-semibold text-nv-ink whitespace-nowrap">
                      {seg.netValueCr !== null ? formatInrCr(seg.netValueCr) : '—'}
                    </td>

                    <td className="num text-right px-2 py-2 align-top text-nv-ink-2 whitespace-nowrap">
                      {seg.valuePerShare !== null ? formatInr(seg.valuePerShare, 0) : '—'}
                    </td>

                    <td className="num text-right px-3 py-2 align-top text-nv-ink-muted whitespace-nowrap">
                      {seg.pctOfGrossValue !== null ? `${seg.pctOfGrossValue.toFixed(1)}%` : '—'}
                    </td>

                    {isEditing && (
                      <td className="px-1 py-2 align-top text-center print:hidden">
                        <button
                          type="button"
                          onClick={() => handleDeleteSegment(seg.id)}
                          disabled={model.segments.length <= 1}
                          title="Remove segment"
                          className="p-1 text-nv-ink-subtle hover:text-nv-negative disabled:opacity-30 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}

              {/* Equity Bridge Footer Rows */}
              <tr className="bg-nv-chrome/60 border-t border-nv-border-strong">
                <td colSpan={4} className="px-3 py-2 font-semibold text-nv-ink-2">
                  Gross Enterprise &amp; Post-Discount Listed Stakes Value
                </td>
                <td className="num text-right px-2 py-2 font-bold text-nv-ink">
                  {computed.grossEnterpriseAndStakesCr > 0
                    ? formatInrCr(computed.grossEnterpriseAndStakesCr)
                    : '—'}
                </td>
                <td className="num text-right px-2 py-2 text-nv-ink-2">
                  {computed.grossEnterpriseAndStakesCr > 0 && computed.dilutedSharesCr > 0
                    ? formatInr(computed.grossEnterpriseAndStakesCr / computed.dilutedSharesCr, 0)
                    : '—'}
                </td>
                <td className="num text-right px-3 py-2 text-nv-ink-muted">100%</td>
                {isEditing && <td className="print:hidden" />}
              </tr>

              <tr className="bg-nv-canvas">
                <td colSpan={4} className="px-3 py-1.5 text-nv-ink-muted">
                  Less: Consolidated Net Debt (enter negative for Net Cash)
                </td>
                <td className="num text-right px-2 py-1.5">
                  {isEditing ? (
                    <input
                      type="number"
                      step="any"
                      value={model.consolidatedNetDebtCr ?? ''}
                      placeholder="0 Cr"
                      onChange={(e) =>
                        setModel((prev) => ({
                          ...prev,
                          consolidatedNetDebtCr: parseOptionalNumber(e.target.value),
                        }))
                      }
                      className="w-24 text-right num bg-nv-surface border border-nv-border focus:border-nv-accent rounded px-2 py-0.5 text-[11px] text-nv-ink focus:outline-none"
                    />
                  ) : (
                    <span className="text-nv-ink-2">{formatInrCr(computed.consolidatedNetDebtCr)}</span>
                  )}
                </td>
                <td className="num text-right px-2 py-1.5 text-nv-ink-subtle">
                  {computed.dilutedSharesCr > 0
                    ? formatInr(-computed.consolidatedNetDebtCr / computed.dilutedSharesCr, 0)
                    : '—'}
                </td>
                <td />
                {isEditing && <td className="print:hidden" />}
              </tr>

              <tr className="bg-nv-canvas">
                <td colSpan={4} className="px-3 py-1.5 text-nv-ink-muted">
                  Less: Minority Interest / Non-Controlling Interest
                </td>
                <td className="num text-right px-2 py-1.5">
                  {isEditing ? (
                    <input
                      type="number"
                      step="any"
                      value={model.minorityInterestCr ?? ''}
                      placeholder="0 Cr"
                      onChange={(e) =>
                        setModel((prev) => ({
                          ...prev,
                          minorityInterestCr: parseOptionalNumber(e.target.value),
                        }))
                      }
                      className="w-24 text-right num bg-nv-surface border border-nv-border focus:border-nv-accent rounded px-2 py-0.5 text-[11px] text-nv-ink focus:outline-none"
                    />
                  ) : (
                    <span className="text-nv-ink-2">{formatInrCr(computed.minorityInterestCr)}</span>
                  )}
                </td>
                <td className="num text-right px-2 py-1.5 text-nv-ink-subtle">
                  {computed.dilutedSharesCr > 0
                    ? formatInr(-computed.minorityInterestCr / computed.dilutedSharesCr, 0)
                    : '—'}
                </td>
                <td />
                {isEditing && <td className="print:hidden" />}
              </tr>

              <tr className="bg-nv-accent/10 border-t border-nv-accent/35">
                <td colSpan={4} className="px-3 py-2 font-bold text-nv-accent print-amber">
                  Implied SOTP Equity Value &amp; Fair Value / Share
                </td>
                <td className="num text-right px-2 py-2 font-bold text-nv-ink">
                  {computed.impliedEquityValueCr !== null
                    ? formatInrCr(computed.impliedEquityValueCr)
                    : '—'}
                </td>
                <td className="num text-right px-2 py-2 font-bold text-nv-accent print-amber">
                  {computed.sotpFairValuePerShare !== null
                    ? formatInr(computed.sotpFairValuePerShare, 0)
                    : '—'}
                </td>
                <td
                  className={`num text-right px-3 py-2 font-bold ${
                    (computed.upsidePct ?? 0) >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                  }`}
                >
                  {computed.upsidePct !== null ? formatSignedPct(computed.upsidePct, 1) : '—'}
                </td>
                {isEditing && <td className="print:hidden" />}
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* 4. HoldCo Discount x Multiple Sensitivity Grid (when any segment is valued) */}
      {computed.sensitivityGrid.length > 0 && (
        <div className="bg-nv-canvas border border-nv-border rounded-lg p-3.5 space-y-2 overflow-x-auto report-subcard">
          <div className="flex items-center justify-between">
            <h4 className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted print-muted">
              SOTP Sensitivity Matrix — HoldCo Discount vs. Operating Multiple Shift (₹ / Share)
            </h4>
            <span className="num text-[11px] text-nv-ink-subtle">Green ≥ CMP {formatInr(computed.cmp, 0)}</span>
          </div>
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-nv-border text-[11px] text-nv-ink-muted">
                <th className="text-left px-2 py-1.5 font-mono">HoldCo Disc \ Mult Δ</th>
                {computed.sensitivityShifts.map((shift) => (
                  <th key={shift} className="text-right px-2 py-1.5 font-mono">
                    {shift > 0 ? `+${shift}%` : `${shift}%`}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {computed.sensitivityGrid.map((row, rIdx) => {
                const disc = computed.sensitivityDiscounts[rIdx];
                return (
                  <tr key={disc}>
                    <td className="num px-2 py-1.5 font-semibold text-nv-ink-muted">{disc}%</td>
                    {row.map((cell) => {
                      const isActive =
                        cell.multipleShiftPct === 0 &&
                        Math.abs(cell.holdcoDiscountPct - computed.holdcoDiscountPct) <= 2.5;
                      const isUp = cell.fairValuePerShare >= computed.cmp;
                      return (
                        <td
                          key={`${cell.holdcoDiscountPct}-${cell.multipleShiftPct}`}
                          className={`num text-right px-2 py-1.5 ${
                            isActive
                              ? 'bg-nv-accent/20 text-nv-accent font-bold rounded print-amber'
                              : isUp
                              ? 'text-nv-positive'
                              : 'text-nv-ink-2'
                          }`}
                        >
                          {formatInr(cell.fairValuePerShare, 0)}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* 5. Segment-by-Segment Live Pure-Play Peer Comparison (Always Live, 0 Extra API Calls) */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Building2 className="w-3.5 h-3.5 text-nv-accent" />
            <h4 className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted print-muted">
              Segment-Matched Pure-Play Nifty 500 Peer Multiples (Apples-to-Apples)
            </h4>
          </div>
          <span className="text-[11px] font-mono text-nv-positive">Live Market Feed</span>
        </div>

        <div className="grid grid-cols-1 gap-3">
          {computed.segments
            .filter((seg) => seg.peerBenchmark.peers.length > 0)
            .map((seg) => (
              <div
                key={`peers-${seg.id}`}
                className="bg-nv-canvas border border-nv-border rounded-lg overflow-hidden report-subcard"
              >
                <div className="px-3 py-2 bg-nv-chrome border-b border-nv-border flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div>
                    <span className="font-semibold text-nv-ink">{seg.name}</span>
                    <span className="text-nv-ink-subtle ml-2">({seg.businessType})</span>
                  </div>
                  <div className="flex items-center gap-3 num text-[11px]">
                    {seg.peerBenchmark.medianEvEbitda !== null && (
                      <span className="text-nv-accent">
                        Med EV/EB: {seg.peerBenchmark.medianEvEbitda.toFixed(1)}x
                      </span>
                    )}
                    {seg.peerBenchmark.medianFwdPe !== null && (
                      <span className="text-nv-info">
                        Med P/E: {seg.peerBenchmark.medianFwdPe.toFixed(1)}x
                      </span>
                    )}
                    {seg.peerBenchmark.medianPb !== null && (
                      <span className="text-nv-ink-2">
                        Med P/B: {seg.peerBenchmark.medianPb.toFixed(2)}x
                      </span>
                    )}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-[11px] border-collapse">
                    <thead>
                      <tr className="border-b border-nv-border text-[11px] uppercase text-nv-ink-subtle">
                        <th className="text-left px-3 py-1.5">Pure-Play Peer</th>
                        <th className="text-right px-2 py-1.5">CMP</th>
                        <th className="text-right px-2 py-1.5">Mkt Cap</th>
                        <th className="text-right px-2 py-1.5">Fwd P/E</th>
                        <th className="text-right px-2 py-1.5">EV/EBITDA</th>
                        <th className="text-right px-2 py-1.5">P/B</th>
                        <th className="text-right px-2 py-1.5">OPM %</th>
                        <th className="text-right px-3 py-1.5">ROE %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-nv-border/50">
                      {seg.peerBenchmark.peers.map((p) => (
                        <tr key={p.ticker} className="hover:bg-nv-surface-hover/50">
                          <td className="px-3 py-1.5">
                            <button
                              type="button"
                              onClick={() => onSelectStock?.(p.ticker)}
                              className="font-mono font-semibold text-nv-ink hover:text-nv-accent cursor-pointer text-left"
                            >
                              {p.ticker}
                            </button>
                            <span className="text-[11px] text-nv-ink-subtle ml-2 truncate">
                              {p.industry || p.sector || '—'}
                            </span>
                          </td>
                          <td className="num text-right px-2 py-1.5 text-nv-ink">
                            {formatInr(p.cmp)}
                          </td>
                          <td className="num text-right px-2 py-1.5 text-nv-ink-2">
                            {formatInrCr(p.marketCapCr)}
                          </td>
                          <td className="num text-right px-2 py-1.5 text-nv-ink-2">
                            {p.fwdPe !== null ? `${p.fwdPe.toFixed(1)}x` : '—'}
                          </td>
                          <td className="num text-right px-2 py-1.5 text-nv-accent">
                            {p.evEbitda !== null ? `${p.evEbitda.toFixed(1)}x` : '—'}
                          </td>
                          <td className="num text-right px-2 py-1.5 text-nv-ink-2">
                            {p.pbRatio !== null ? `${p.pbRatio.toFixed(2)}x` : '—'}
                          </td>
                          <td className="num text-right px-2 py-1.5 text-nv-ink-2">
                            {p.opmPct !== null ? `${p.opmPct.toFixed(1)}%` : '—'}
                          </td>
                          <td className="num text-right px-3 py-1.5 text-nv-positive">
                            {p.roePct !== null ? `${p.roePct.toFixed(1)}%` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
        </div>
      </div>

      {/* 6. Grounded Extraction Notes & Source Citations */}
      {(model.asOfNote || model.sources.length > 0) && (
        <div className="bg-nv-canvas border border-nv-border rounded-lg p-3 text-[11px] text-nv-ink-muted space-y-1.5 report-subcard">
          {model.asOfNote && (
            <p className="leading-relaxed">
              <span className="font-semibold text-nv-ink-2">SOTP Basis: </span>
              {model.asOfNote}
            </p>
          )}
          {model.sources.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-[11px] uppercase tracking-wider text-nv-ink-subtle">Sources:</span>
              {model.sources.map((src, i) => (
                <a
                  key={`${src.url}-${i}`}
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] text-nv-info hover:text-nv-info underline-offset-2 hover:underline"
                >
                  <span>{src.publisher || src.title}</span>
                  <ExternalLink className="w-2.5 h-2.5" />
                </a>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
