import React, { useRef, useState } from 'react';
import { authFetch } from '../../lib/authFetch';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  FileUp,
  Loader2,
  Sparkles,
  X,
} from 'lucide-react';
import type { GuidanceDeliveryStatus, ManagementGuidanceRow } from '../../types/market';

interface GuidanceDeliveryCardProps {
  ticker: string;
  rows: ManagementGuidanceRow[];
  lastParsedAtIst?: string;
  lastParsedSource?: string;
  preAttachedPdf?: { name: string; base64Data: string };
  onGuidanceUpdated?: (
    ticker: string,
    rows: ManagementGuidanceRow[],
    sourceLabel: string,
    parsedAtIst: string
  ) => void;
  variant?: 'drawer' | 'report';
}

function readPdfBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result || '');
      const idx = s.indexOf(',');
      resolve(idx >= 0 ? s.slice(idx + 1) : s);
    };
    reader.onerror = () => reject(new Error(`Unable to read "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

export function DeliveryStatusBadge({ status }: { status: GuidanceDeliveryStatus }) {
  if (status === 'BEAT') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-mono font-semibold bg-nv-positive/15 text-nv-positive border-nv-positive/40 whitespace-nowrap">
        BEAT
      </span>
    );
  }
  if (status === 'DELAYED / MISSED') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-mono font-semibold bg-nv-negative/15 text-nv-negative border-nv-negative/40 whitespace-nowrap">
        DELAYED / MISSED
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-mono font-semibold bg-teal-500/15 text-[#14B8A6] border-teal-500/40 whitespace-nowrap">
      ON TRACK
    </span>
  );
}

export const GuidanceDeliveryCard: React.FC<GuidanceDeliveryCardProps> = ({
  ticker,
  rows,
  lastParsedAtIst,
  lastParsedSource,
  preAttachedPdf,
  onGuidanceUpdated,
  variant = 'drawer',
}) => {
  const [localRows, setLocalRows] = useState<ManagementGuidanceRow[] | null>(null);
  const [activeTicker, setActiveTicker] = useState<string>(ticker);
  const [attachedPdf, setAttachedPdf] = useState<{ name: string; base64Data: string } | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [parsedMeta, setParsedMeta] = useState<{ at?: string; source?: string }>({});
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (activeTicker !== ticker) {
    setActiveTicker(ticker);
    setLocalRows(null);
    setStatusMsg(null);
    setParsedMeta({});
  }

  const displayedRows = localRows ?? rows;
  const effectivePdf = attachedPdf ?? preAttachedPdf ?? null;

  const beatCount = displayedRows.filter((r) => r.deliveryStatus === 'BEAT').length;
  const onTrackCount = displayedRows.filter((r) => r.deliveryStatus === 'ON TRACK').length;
  const missedCount = displayedRows.filter((r) => r.deliveryStatus === 'DELAYED / MISSED').length;

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    if (!(file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'))) {
      setStatusMsg({ type: 'err', text: 'Please attach a valid PDF concall transcript or exchange filing.' });
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setStatusMsg({ type: 'err', text: `"${file.name}" exceeds the 10 MB upload limit.` });
      return;
    }
    try {
      const base64Data = await readPdfBase64(file);
      setAttachedPdf({ name: file.name, base64Data });
      setStatusMsg(null);
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to read PDF file.',
      });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleParseGuidance = async () => {
    setIsParsing(true);
    setStatusMsg(null);
    try {
      const res = await authFetch('/api/ai/guidance-extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticker,
          pdfBase64: effectivePdf?.base64Data,
          pdfName: effectivePdf?.name,
        }),
      });
      const data = await res.json();
      if (!res.ok || !Array.isArray(data.guidanceRows)) {
        setStatusMsg({
          type: 'err',
          text:
            data.error ||
            'Unable to parse management guidance right now. Existing desk log remains active.',
        });
        return;
      }

      const freshRows = data.guidanceRows as ManagementGuidanceRow[];
      const srcLabel = String(data.sourceLabel ?? `Gemini (${data.modelUsed ?? 'flash'})`);
      const parsedIst = String(data.parsedAtIst ?? 'Just now');
      setLocalRows(freshRows);
      setParsedMeta({ at: parsedIst, source: srcLabel });
      onGuidanceUpdated?.(ticker, freshRows, srcLabel, parsedIst);
      setStatusMsg({
        type: 'ok',
        text: `Parsed ${freshRows.length} guidance commitments via ${data.modelUsed} (${srcLabel}).`,
      });
    } catch {
      setStatusMsg({
        type: 'err',
        text: 'Network error contacting /api/ai/guidance-extract. Existing guidance log remains active.',
      });
    } finally {
      setIsParsing(false);
    }
  };

  const fileInputId = `guidance-pdf-${variant}-${ticker.replace(/[^a-zA-Z0-9]/g, '')}`;

  return (
    <section
      className={`${
        variant === 'report'
          ? 'report-subcard bg-nv-canvas border border-nv-border rounded-lg p-4'
          : 'bg-nv-canvas border border-nv-border rounded-lg p-4'
      } space-y-3`}
      data-testid="management-guidance-tracker"
    >
      {/* Header + Action Toolbar */}
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <ClipboardCheck className="w-3.5 h-3.5 text-nv-accent shrink-0" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-nv-ink">
              Management Guidance &amp; Capex Delivery Tracker
            </h3>
          </div>
          <div className="flex items-center gap-2 flex-wrap mt-1 text-[11px] num">
            <span className="text-nv-positive font-semibold">{beatCount} BEAT</span>
            <span className="text-nv-border-strong">·</span>
            <span className="text-[#14B8A6] font-semibold">{onTrackCount} ON TRACK</span>
            <span className="text-nv-border-strong">·</span>
            <span className="text-nv-negative font-semibold">{missedCount} DELAYED/MISSED</span>
            {(parsedMeta.source || lastParsedSource) && (
              <>
                <span className="text-nv-border-strong">·</span>
                <span className="text-nv-ink-subtle font-sans">
                  {parsedMeta.source ?? lastParsedSource}
                  {parsedMeta.at || lastParsedAtIst ? ` (${parsedMeta.at ?? lastParsedAtIst})` : ''}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="no-print flex flex-wrap items-center gap-1.5 shrink-0">
          <input
            ref={fileInputRef}
            id={fileInputId}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => handleFileChange(e.target.files?.[0])}
          />
          <label
            htmlFor={fileInputId}
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-dashed border-nv-border-strong hover:border-nv-accent bg-nv-surface text-[11px] font-medium text-nv-ink-2 cursor-pointer whitespace-nowrap transition-colors"
            title="Attach earnings concall transcript or exchange filing PDF"
          >
            <FileUp className="w-3 h-3 text-nv-ink-muted" />
            <span>{effectivePdf ? 'Change PDF' : 'Attach Concall PDF'}</span>
          </label>

          {effectivePdf && (
            <span className="inline-flex items-center gap-1 h-7 px-2 rounded bg-nv-surface-2 border border-nv-border-strong text-[11px] text-nv-ink max-w-[140px]">
              <span className="truncate" title={effectivePdf.name}>
                {effectivePdf.name}
              </span>
              {attachedPdf && (
                <button
                  type="button"
                  onClick={() => setAttachedPdf(null)}
                  aria-label="Remove attached PDF"
                  className="text-nv-ink-muted hover:text-nv-negative cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </span>
          )}

          <button
            type="button"
            onClick={handleParseGuidance}
            disabled={isParsing}
            data-testid="parse-guidance-btn"
            className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded bg-nv-primary hover:bg-nv-primary-hover disabled:opacity-60 text-nv-on-primary text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors"
          >
            {isParsing ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Sparkles className="w-3 h-3" />
            )}
            <span>{isParsing ? 'Parsing...' : 'Parse Concall / Filing Guidance'}</span>
          </button>
        </div>
      </div>

      {/* Inline API Status / Error Feedback */}
      {statusMsg && (
        <div
          role="status"
          className={`no-print flex items-center gap-2 px-3 py-2 rounded-md border text-[11px] ${
            statusMsg.type === 'ok'
              ? 'bg-nv-positive/10 border-nv-positive/35 text-nv-positive'
              : 'bg-nv-negative/10 border-nv-negative/35 text-nv-negative'
          }`}
        >
          {statusMsg.type === 'ok' ? (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{statusMsg.text}</span>
        </div>
      )}

      {/* Structured Management Guidance Table */}
      <div className="overflow-x-auto border border-nv-border rounded-md">
        <table className="w-full text-[11px] border-collapse">
          <thead className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase tracking-wider text-nv-ink-muted">
            <tr>
              <th className="text-left font-medium px-3 py-2">Metric / Commitment</th>
              <th className="text-left font-medium px-2.5 py-2">Current Guidance</th>
              <th className="text-left font-medium px-2.5 py-2 whitespace-nowrap">Target Timeline</th>
              <th className="text-left font-medium px-2.5 py-2">Prior-Quarter Promise</th>
              <th className="text-right font-medium px-3 py-2 whitespace-nowrap">Delivery Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-nv-border/60 bg-nv-surface">
            {displayedRows.map((row) => (
              <tr key={row.id} className="align-top hover:bg-nv-surface-hover transition-colors">
                <td className="px-3 py-2.5 min-w-[175px]">
                  <div className="text-nv-ink font-semibold leading-snug">{row.metric}</div>
                  <div className="text-[11px] font-mono text-nv-accent mt-0.5 uppercase">
                    {row.category}
                  </div>
                  {row.evidenceNote && (
                    <div className="text-[11px] text-nv-ink-muted mt-1 leading-snug">
                      {row.evidenceNote}
                    </div>
                  )}
                </td>
                <td className="px-2.5 py-2.5 num font-semibold text-nv-ink min-w-[130px]">
                  {row.currentGuidance}
                </td>
                <td className="px-2.5 py-2.5 num text-nv-ink-2 whitespace-nowrap">
                  {row.targetTimeline}
                </td>
                <td className="px-2.5 py-2.5 text-nv-ink-muted min-w-[125px]">
                  {row.priorQuarterPromise}
                </td>
                <td className="px-3 py-2.5 text-right whitespace-nowrap">
                  <DeliveryStatusBadge status={row.deliveryStatus} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
};
