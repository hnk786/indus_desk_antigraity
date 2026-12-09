import React, { useEffect, useRef, useState } from 'react';
import { HelpCircle, X } from 'lucide-react';

interface MethodologyPopoverProps {
  title: string;
  summary: string;
  rules: string[];
  regimeHint?: string;
}

/**
 * Compact plain-English "? How this works" popover explaining screener/tool logic
 * and market regime suitability without cluttering the workspace.
 */
export const MethodologyPopover: React.FC<MethodologyPopoverProps> = ({
  title,
  summary,
  rules,
  regimeHint,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="relative inline-block" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-nv-ink-muted hover:text-nv-ink bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded-md transition-colors cursor-pointer whitespace-nowrap"
      >
        <HelpCircle className="w-3.5 h-3.5 text-nv-info" />
        <span>How this works</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={title}
          className="absolute right-0 mt-1.5 w-[320px] sm:w-[360px] bg-nv-surface border border-nv-border-strong rounded-lg shadow-2xl p-3.5 z-50 space-y-2.5 text-left"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-nv-ink">{title}</div>
              <p className="text-[11px] text-nv-ink-muted mt-0.5 leading-snug">{summary}</p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close methodology guide"
              className="p-0.5 text-nv-ink-muted hover:text-nv-ink cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <ul className="space-y-1 text-[11px] text-nv-ink-2 border-t border-nv-border pt-2">
            {rules.map((rule, idx) => (
              <li key={idx} className="flex items-start gap-1.5 leading-snug">
                <span className="text-nv-accent font-mono font-bold mt-0.5">•</span>
                <span>{rule}</span>
              </li>
            ))}
          </ul>

          {regimeHint && (
            <div className="bg-nv-canvas border border-nv-border rounded px-2.5 py-1.5 text-[10.5px] text-nv-ink-muted leading-snug">
              <strong className="text-nv-info">Best Regime:</strong> {regimeHint}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
