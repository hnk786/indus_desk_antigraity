import React, { useEffect, useRef, useState } from 'react';
import { authFetch } from '../../lib/authFetch';
import { FileText, FileUp, Loader2, Sparkles, Upload, X } from 'lucide-react';
import type { CompanyDocType, CompanyDocument } from '../../types/market';
import {
  countWords,
  detectFilingMetadataFromText,
  extractTextFromPdfFile,
} from '../../utils/filingsUtils';

interface AddFilingModalProps {
  open: boolean;
  defaultTicker?: string;
  onClose: () => void;
  onDocumentAdded: (doc: CompanyDocument) => void;
}

const DOC_TYPES: CompanyDocType[] = [
  'Concall Transcript',
  'Investor Presentation',
  'Annual Report',
  'Credit Rating',
  'Exchange Filing',
];

const SAMPLE_PASTE_TRANSCRIPT = `INFOSYS LIMITED — Q2 FY27 EARNINGS CONFERENCE CALL TRANSCRIPT
Date: 17 October 2026 | Management: Salil Parekh (CEO & MD), Jayesh Sanghrajka (CFO)

MANAGEMENT PREPARED REMARKS:
Salil Parekh (CEO): Q2 FY27 constant-currency revenue grew 3.1% QoQ and 5.2% YoY, prompting us to raise FY27 CC revenue growth guidance to 4.25%–5.0% (up from 3.0%–4.0%). Large deal TCV stood at $2.8 billion with 48% net new wins. Topaz generative AI engagements crossed 320 active client programs.
Jayesh Sanghrajka (CFO): Operating margin held steady at 21.1% with Project Maximus delivering 80 bps gross margin lift. FY27 operating margin guidance is maintained at 20%–22%. Free cash flow reached $860M (108% FCF/PAT conversion).

ANALYST Q&A SESSION:
Q1 — Gaurav Rateria (Morgan Stanley): Salil, what drove the 100 bps upward revision in FY27 revenue guidance? Is European BFSI recovering alongside US discretionary spend?
Salil Parekh (CEO): European financial services turned positive sequentially (+2.4% QoQ) on core cloud migration and regulatory AI spending, while US retail discretionary spend remains selective.

Q2 — Abhishek Kumar (JM Financial): On FY28 wage hikes and furlough intensity in Q3, can you quantify the exact Q3 margin impact?
Jayesh Sanghrajka (CFO): We expect seasonal furloughs similar to last year, though exact client shutdown days in December are still being finalized, so we prefer not to provide a specific Q3 point margin forecast.`;

export const AddFilingModal: React.FC<AddFilingModalProps> = ({
  open,
  defaultTicker,
  onClose,
  onDocumentAdded,
}) => {
  const [mode, setMode] = useState<'DIRECT_PASTE' | 'PDF_UPLOAD'>('DIRECT_PASTE');
  const [ticker, setTicker] = useState<string>(defaultTicker || 'TCS');
  const [companyName, setCompanyName] = useState<string>('');
  const [docType, setDocType] = useState<CompanyDocType>('Concall Transcript');
  const [fiscalQuarter, setFiscalQuarter] = useState<string>('Q2 FY27');
  const [filingDate, setFilingDate] = useState<string>('25 Nov 2026');
  const [title, setTitle] = useState<string>('');
  const [extractedText, setExtractedText] = useState<string>('');
  const [fileName, setFileName] = useState<string>('');
  const [extractingPdf, setExtractingPdf] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const applyAutoDetect = (text: string, fname?: string) => {
    const meta = detectFilingMetadataFromText(text, fname);
    setTicker(meta.ticker);
    setCompanyName(meta.companyName);
    setFiscalQuarter(meta.fiscalQuarter);
    setDocType(meta.docType);
    if (!title.trim()) {
      setTitle(`${meta.fiscalQuarter} ${meta.docType} — ${meta.ticker}`);
    }
  };

  const handleTextChange = (val: string) => {
    setExtractedText(val);
    setError(null);
    if (val.trim().length > 40) {
      const meta = detectFilingMetadataFromText(val);
      setTicker(meta.ticker);
      setCompanyName(meta.companyName);
      setFiscalQuarter(meta.fiscalQuarter);
      setDocType(meta.docType);
      setTitle(`${meta.fiscalQuarter} ${meta.docType} — ${meta.ticker}`);
    }
  };

  const handlePdfSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setExtractingPdf(true);
    setFileName(file.name);
    try {
      const text =
        file.type === 'text/plain' || file.name.endsWith('.txt')
          ? await file.text()
          : await extractTextFromPdfFile(file);
      if (!text || text.trim().length < 20) {
        setError(
          'Could not extract selectable text from this PDF (it may be scanned). Switch to Direct Paste or upload a text-selectable filing PDF.'
        );
      } else {
        setExtractedText(text);
        applyAutoDetect(text, file.name);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF extraction failed.');
    } finally {
      setExtractingPdf(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (extractedText.trim().length < 25) {
      setError('Provide at least 25 characters of filing or concall transcript text.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await authFetch('/api/company-documents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticker: ticker.trim().toUpperCase(),
          companyName: companyName.trim() || undefined,
          docType,
          fiscalQuarter: fiscalQuarter.trim() || 'Q2 FY27',
          filingDate: filingDate.trim() || '25 Nov 2026',
          title: title.trim() || `${fiscalQuarter} ${docType} — ${ticker.toUpperCase()}`,
          extractedText: extractedText.trim(),
          ingestionMode: mode,
          fileName: fileName || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.document) {
        throw new Error(data.error || 'Failed to save filing to Document Vault.');
      }
      onDocumentAdded(data.document as CompanyDocument);
      setExtractedText('');
      setFileName('');
      setTitle('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save filing.');
    } finally {
      setSaving(false);
    }
  };

  const words = countWords(extractedText);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Add Filing or Concall Transcript"
      data-testid="add-filing-modal"
    >
      <div
        className="w-full max-w-[740px] max-h-[90vh] bg-nv-surface border border-nv-border rounded-lg overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-nv-chrome border-b border-nv-border flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-nv-ink font-display">
              Add Filing / Concall Transcript to Document Vault
            </h2>
            <p className="text-[11px] text-nv-ink-muted mt-0.5">
              Client-side PDF text extraction or direct paste with auto-detected ticker &amp; fiscal quarter tags
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Add Filing modal"
            className="p-1.5 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="px-5 pt-3.5 flex items-center justify-between gap-3 flex-wrap">
          <div className="inline-flex items-center gap-1 bg-nv-canvas p-1 rounded-md border border-nv-border">
            <button
              type="button"
              onClick={() => setMode('DIRECT_PASTE')}
              data-testid="ingest-mode-paste"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
                mode === 'DIRECT_PASTE'
                  ? 'bg-nv-surface-2 text-nv-ink border border-nv-border-strong'
                  : 'text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              <FileText className="w-3.5 h-3.5 text-nv-accent" />
              Direct Transcript Paste
            </button>
            <button
              type="button"
              onClick={() => setMode('PDF_UPLOAD')}
              data-testid="ingest-mode-pdf"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
                mode === 'PDF_UPLOAD'
                  ? 'bg-nv-surface-2 text-nv-ink border border-nv-border-strong'
                  : 'text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              <FileUp className="w-3.5 h-3.5 text-nv-positive" />
              PDF Upload (pdfjs-dist)
            </button>
          </div>

          {mode === 'DIRECT_PASTE' && (
            <button
              type="button"
              onClick={() => handleTextChange(SAMPLE_PASTE_TRANSCRIPT)}
              className="inline-flex items-center gap-1 text-[11px] text-nv-accent hover:text-nv-accent font-medium cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="w-3 h-3" />
              Load Sample INFY Q2 FY27 Concall
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto flex-1">
          {mode === 'PDF_UPLOAD' && (
            <div className="bg-nv-canvas border border-dashed border-nv-border-strong rounded-lg p-4 text-center space-y-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.txt"
                onChange={handlePdfSelect}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={extractingPdf}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-nv-ink bg-nv-surface-2 hover:bg-nv-surface-hover border border-nv-border-strong rounded-md cursor-pointer"
              >
                {extractingPdf ? (
                  <Loader2 className="w-4 h-4 animate-spin text-nv-accent" />
                ) : (
                  <Upload className="w-4 h-4 text-nv-positive" />
                )}
                {extractingPdf ? 'Extracting PDF text client-side…' : 'Select Concall / Presentation PDF'}
              </button>
              <p className="text-[11px] text-nv-ink-muted">
                {fileName
                  ? `Parsed: ${fileName} (${words.toLocaleString('en-IN')} words extracted)`
                  : 'Parsed locally in browser via pdfjs-dist before saving clean text + metadata to Firestore'}
              </p>
            </div>
          )}

          {/* Auto-Detected Metadata Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div>
              <label className="block text-[11px] uppercase tracking-wider text-nv-ink-muted mb-1">
                Ticker (Auto)
              </label>
              <input
                type="text"
                value={ticker}
                onChange={(e) => setTicker(e.target.value.toUpperCase())}
                required
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-nv-canvas border border-nv-border rounded text-nv-ink focus:outline-none focus:border-nv-accent"
              />
            </div>

            <div>
              <label className="block text-[11px] uppercase tracking-wider text-nv-ink-muted mb-1">
                Doc Type
              </label>
              <select
                value={docType}
                onChange={(e) => setDocType(e.target.value as CompanyDocType)}
                className="w-full px-2.5 py-1.5 text-xs bg-nv-canvas border border-nv-border rounded text-nv-ink focus:outline-none focus:border-nv-accent"
              >
                {DOC_TYPES.map((dt) => (
                  <option key={dt} value={dt}>
                    {dt}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] uppercase tracking-wider text-nv-ink-muted mb-1">
                Quarter (Auto)
              </label>
              <input
                type="text"
                value={fiscalQuarter}
                onChange={(e) => setFiscalQuarter(e.target.value)}
                required
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-nv-canvas border border-nv-border rounded text-nv-ink focus:outline-none focus:border-nv-accent"
              />
            </div>

            <div>
              <label className="block text-[11px] uppercase tracking-wider text-nv-ink-muted mb-1">
                Filing Date
              </label>
              <input
                type="text"
                value={filingDate}
                onChange={(e) => setFilingDate(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-nv-canvas border border-nv-border rounded text-nv-ink focus:outline-none focus:border-nv-accent"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] uppercase tracking-wider text-nv-ink-muted mb-1">
              Document Title
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Q2 FY27 Earnings Conference Call — Verbatim Transcript & Analyst Q&A"
              className="w-full px-3 py-1.5 text-xs bg-nv-canvas border border-nv-border rounded text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] uppercase tracking-wider text-nv-ink-muted">
                {mode === 'PDF_UPLOAD' ? 'Extracted Filing Text Preview' : 'Raw Concall Transcript / Filing Text'}
              </label>
              <span className="num text-[11px] text-nv-ink-muted">
                {words.toLocaleString('en-IN')} words
              </span>
            </div>
            <textarea
              value={extractedText}
              onChange={(e) => handleTextChange(e.target.value)}
              rows={9}
              placeholder="Paste raw concall transcript, investor presentation notes, or NSE/BSE exchange filing text here. Ticker and fiscal quarter tags auto-detect automatically..."
              className="w-full p-3 text-xs font-mono leading-relaxed bg-nv-canvas border border-nv-border rounded text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
            />
          </div>

          {error && (
            <div className="text-xs text-nv-negative bg-nv-negative/10 border border-nv-negative/30 rounded px-3 py-2">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1 border-t border-nv-border">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-medium text-nv-ink-2 bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || words < 5}
              data-testid="save-filing-btn"
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-nv-on-primary bg-nv-primary hover:bg-nv-primary-hover disabled:opacity-50 rounded-md cursor-pointer"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save to Document Vault
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
