import React, { useState } from 'react';
import { authFetch } from '../../lib/authFetch';
import {
  AlertTriangle,
  BookOpenCheck,
  CheckCircle2,
  Loader2,
  MessageSquareText,
  Send,
  ShieldAlert,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type {
  CompanyDocument,
  FilingQaResponse,
  QaAuditPresetId,
} from '../../types/market';

interface FilingQaPanelProps {
  ticker: string;
  documents: CompanyDocument[];
  activeDocId?: string;
  compact?: boolean;
  onOpenAddModal?: () => void;
}

const AUDIT_CHIPS: Array<{
  id: QaAuditPresetId;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'ANALYST_QA_BREAKDOWN', label: 'Full Analyst Q&A Breakdown', icon: MessageSquareText },
  { id: 'CAPEX_GUIDANCE', label: 'Capex & Guidance Commitments', icon: TrendingUp },
  { id: 'RISKS_HEADWINDS', label: 'Disclosed Risks & Headwinds', icon: ShieldAlert },
  { id: 'QOQ_TONE_SHIFT', label: 'QoQ Tone & Red-Flag Shift', icon: Sparkles },
];

export const FilingQaPanel: React.FC<FilingQaPanelProps> = ({
  ticker,
  documents,
  activeDocId,
  compact = false,
  onOpenAddModal,
}) => {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [activePreset, setActivePreset] = useState<QaAuditPresetId | null>(null);
  const [result, setResult] = useState<FilingQaResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runQuery = async (opts: { customQuestion?: string; presetId?: QaAuditPresetId }) => {
    const qText = opts.customQuestion?.trim() ?? '';
    if (!opts.presetId && qText.length < 4) return;
    setLoading(true);
    setError(null);
    setActivePreset(opts.presetId ?? null);

    try {
      const res = await authFetch('/api/company-documents/qa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticker,
          question: qText || undefined,
          presetId: opts.presetId,
          docId: activeDocId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to audit filings.');
      }
      setResult(data as FilingQaResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run filing Q&A.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runQuery({ customQuestion: question });
  };

  return (
    <div
      className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden"
      data-testid="ask-the-filings-panel"
    >
      <div className="px-4 py-2.5 bg-nv-chrome border-b border-nv-border flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <BookOpenCheck className="w-4 h-4 text-nv-accent shrink-0" />
          <div className="min-w-0">
            <h3 className="text-[13px] font-semibold text-nv-ink font-display truncate">
              Ask the Filings — Grounded Concall &amp; Filing Audit ({ticker})
            </h3>
            <p className="text-[11px] text-nv-ink-muted truncate">
              Strictly grounded across {documents.length} archived document(s) · Inline source citations · Zero external hallucination
            </p>
          </div>
        </div>
        {documents.length === 0 && onOpenAddModal && (
          <button
            type="button"
            onClick={onOpenAddModal}
            className="px-2.5 py-1 text-[11px] font-semibold text-nv-on-primary bg-nv-primary hover:bg-nv-primary-hover rounded cursor-pointer whitespace-nowrap"
          >
            + Upload Filing
          </button>
        )}
      </div>

      <div className={compact ? 'p-3 space-y-3' : 'p-4 space-y-3.5'}>
        {/* 4 One-Click Institutional Audit Chips */}
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Institutional Audit Presets">
          {AUDIT_CHIPS.map((chip) => {
            const Icon = chip.icon;
            const isSelected = activePreset === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                disabled={loading || documents.length === 0}
                data-testid={`qa-preset-${chip.id}`}
                onClick={() => void runQuery({ presetId: chip.id })}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap disabled:opacity-45 ${
                  isSelected
                    ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                    : 'bg-nv-canvas text-nv-ink-2 hover:text-nv-ink hover:bg-nv-surface-hover border-nv-border'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0 text-nv-accent" />
                {chip.label}
              </button>
            );
          })}
        </div>

        {/* Custom Analyst Question Bar */}
        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            disabled={loading || documents.length === 0}
            data-testid="qa-question-input"
            placeholder={
              documents.length > 0
                ? `Ask strictly from ${ticker}'s stored filings (e.g. "What FY27 capex & exit margin did management commit to?")`
                : `Upload a PDF or paste a transcript for ${ticker} to activate filing Q&A`
            }
            className="flex-1 min-w-0 px-3 py-2 text-xs bg-nv-canvas border border-nv-border rounded-md text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
          />
          <button
            type="submit"
            disabled={loading || documents.length === 0 || question.trim().length < 4}
            data-testid="qa-submit-btn"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-nv-on-primary bg-nv-primary hover:bg-nv-primary-hover disabled:opacity-45 rounded-md cursor-pointer whitespace-nowrap shrink-0"
          >
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            Ask Filings
          </button>
        </form>

        {error && (
          <div className="text-xs text-nv-negative bg-nv-negative/10 border border-nv-negative/30 rounded px-3 py-2">
            {error}
          </div>
        )}

        {/* Grounded Q&A Audit Result */}
        {result && result.ticker === ticker && (
          <div
            className="bg-nv-canvas border border-nv-border rounded-lg p-3.5 space-y-3"
            data-testid="qa-response-card"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 flex-wrap">
                {result.citations.map((cite) => (
                  <span
                    key={cite}
                    className="num text-[11px] font-mono font-semibold px-2 py-0.5 rounded bg-nv-surface-2 text-nv-accent border border-nv-border-strong"
                  >
                    {cite}
                  </span>
                ))}
              </div>
              <span className="num text-[11px] font-mono text-nv-ink-subtle">
                {result.documentsSearched} filing(s) · {result.modelUsed} · {result.latencyMs}ms
              </span>
            </div>

            <p className="text-xs text-nv-ink leading-relaxed">{result.answer}</p>

            {/* QoQ Tone Shift Banner */}
            {result.toneComparison && (
              <div className="bg-nv-surface border border-nv-border rounded-md p-3 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[11px] font-semibold text-nv-ink-2">
                    Quarter-over-Quarter Tone Audit:{' '}
                    <span className="num text-nv-ink-muted">{result.toneComparison.priorQuarter}</span>
                    {' → '}
                    <span className="num text-nv-ink">{result.toneComparison.currentQuarter}</span>
                  </span>
                  <span
                    className={`num text-[11px] font-mono font-semibold px-2 py-0.5 rounded border ${
                      result.toneComparison.shiftVerdict === 'MORE CONSTRUCTIVE'
                        ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/35'
                        : result.toneComparison.shiftVerdict === 'MORE CAUTIOUS'
                        ? 'bg-nv-negative/15 text-nv-negative border-nv-negative/35'
                        : 'bg-nv-surface-2 text-nv-ink-2 border-nv-border-strong/40'
                    }`}
                  >
                    {result.toneComparison.shiftVerdict}
                  </span>
                </div>
                <ul className="space-y-1.5">
                  {result.toneComparison.highlights.map((h, i) => (
                    <li key={i} className="text-xs text-nv-ink-2 leading-snug flex items-start gap-2">
                      <span className="text-nv-accent font-mono text-[11px] mt-0.5">▸</span>
                      <span>{h}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Full Analyst Q&A Breakdown Table */}
            {result.qaBreakdown && result.qaBreakdown.length > 0 && (
              <div className="space-y-2" data-testid="qa-analyst-breakdown">
                <div className="flex items-center justify-between">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted">
                    Structured Analyst Q&amp;A Breakdown ({result.qaBreakdown.length} Exchanges)
                  </h4>
                  <div className="flex items-center gap-2 text-[11px] font-mono">
                    <span className="text-nv-positive">
                      {result.qaBreakdown.filter((q) => q.clarity === 'DIRECT ANSWER').length} Direct
                    </span>
                    <span className="text-nv-accent">
                      {result.qaBreakdown.filter((q) => q.clarity === 'PARTIAL / DEFLECTED').length} Partial/Deflected
                    </span>
                  </div>
                </div>

                <div className="space-y-2">
                  {result.qaBreakdown.map((item, idx) => {
                    const isDirect = item.clarity === 'DIRECT ANSWER';
                    return (
                      <div
                        key={idx}
                        className="bg-nv-surface border border-nv-border rounded-md p-3 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-xs font-semibold text-nv-ink">
                              {item.analyst}
                            </span>
                            <span className="text-[11px] font-mono text-nv-ink-muted">
                              {item.brokerage}
                            </span>
                            <span className="num text-[11px] font-mono text-nv-ink-subtle">
                              {item.citation}
                            </span>
                          </div>
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono font-semibold rounded border whitespace-nowrap ${
                              isDirect
                                ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/35'
                                : 'bg-nv-accent/15 text-nv-accent border-nv-accent/35'
                            }`}
                          >
                            {isDirect ? (
                              <CheckCircle2 className="w-3 h-3" />
                            ) : (
                              <AlertTriangle className="w-3 h-3" />
                            )}
                            {item.clarity}
                          </span>
                        </div>
                        <p className="text-xs text-nv-ink-muted leading-snug">
                          <strong className="text-nv-ink-2">Q:</strong> {item.question}
                        </p>
                        <p className="text-xs text-nv-ink leading-snug">
                          <strong className="text-nv-accent">Mgmt:</strong> {item.managementResponse}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Key Quantified Bullet Points (for Capex/Guidance, Risks, or Free-Form) */}
            {(!result.qaBreakdown || result.qaBreakdown.length === 0) &&
              !result.toneComparison &&
              result.keyPoints &&
              result.keyPoints.length > 0 && (
                <ul className="space-y-1.5 pt-1 border-t border-nv-border">
                  {result.keyPoints.map((pt, i) => (
                    <li key={i} className="text-xs text-nv-ink-2 leading-snug flex items-start gap-2">
                      <span className="text-nv-accent font-mono text-[11px] mt-0.5">▸</span>
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              )}
          </div>
        )}
      </div>
    </div>
  );
};
