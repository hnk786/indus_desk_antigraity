import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Eye,
  PlusSquare,
  Save,
  Trash2,
} from 'lucide-react';
import type {
  CustomPdfTemplate,
  DeskMetricKey,
  MarketDataset,
  PdfFontFamily,
  PdfSlotBindingType,
  PdfTemplateSlot,
} from '../../types/market';
import {
  computeContrastingTextHex,
  DESK_METRIC_CATALOG,
  hydrateTemplatePageCount,
  resolveDeskMetricValue,
} from '../../utils/pdfTemplateEngine';
import { renderTemplateSlidePreviewPng } from '../../utils/pdfCanvasScanner';

interface SlideSlotFineTunerProps {
  template: CustomPdfTemplate;
  templates: CustomPdfTemplate[];
  rawPdfBytes?: Uint8Array;
  dataset: MarketDataset;
  previewTicker?: string;
  onSelectTemplate: (templateId: string) => void;
  onSaveTemplate: (
    updated: CustomPdfTemplate,
    rawPdfBytes?: Uint8Array
  ) => Promise<{ ok: boolean; message?: string }>;
}

const FONT_CSS_MAP: Record<PdfFontFamily, string> = {
  Helvetica: 'ui-sans-serif, system-ui, sans-serif',
  Courier: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  Times: 'ui-serif, Georgia, Cambria, serif',
};

export const SlideSlotFineTuner: React.FC<SlideSlotFineTunerProps> = ({
  template,
  templates,
  rawPdfBytes,
  dataset,
  previewTicker,
  onSelectTemplate,
  onSaveTemplate,
}) => {
  const [draft, setDraft] = useState<CustomPdfTemplate>(template);
  const [pageIdx, setPageIdx] = useState(0);
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(
    template.pages[0]?.slots[0]?.id ?? null
  );
  const [addBoxMode, setAddBoxMode] = useState(false);
  const [showLiveFillPreview, setShowLiveFillPreview] = useState(false);
  const [slidePngUrl, setSlidePngUrl] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [saveBanner, setSaveBanner] = useState<string | null>(null);
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);

  // Sync draft when switching templates
  useEffect(() => {
    setDraft(template);
    setPageIdx(0);
    setSelectedSlotId(template.pages[0]?.slots[0]?.id ?? null);
    setAddBoxMode(false);
    setSaveBanner(null);
  }, [template]);

  const currentPage = draft.pages[pageIdx] ?? draft.pages[0];

  // Render live pdfjs-dist preview image whenever template or slide page changes
  useEffect(() => {
    let active = true;
    renderTemplateSlidePreviewPng(draft, pageIdx, rawPdfBytes, 1.35)
      .then((url) => {
        if (active) setSlidePngUrl(url);
      })
      .catch(() => {
        if (active) setSlidePngUrl('');
      });
    return () => {
      active = false;
    };
  }, [draft.id, draft.updatedAtIso, pageIdx, rawPdfBytes]);

  const selectedSlot = useMemo(
    () => currentPage?.slots.find((s) => s.id === selectedSlotId) ?? currentPage?.slots[0] ?? null,
    [currentPage, selectedSlotId]
  );

  const updateSlot = (slotId: string, patch: Partial<PdfTemplateSlot>) => {
    setDraft((prev) => {
      const nextPages = prev.pages.map((p, idx) =>
        idx !== pageIdx
          ? p
          : {
              ...p,
              slots: p.slots.map((s) => (s.id === slotId ? { ...s, ...patch } : s)),
            }
      );
      return hydrateTemplatePageCount({ ...prev, pages: nextPages });
    });
  };

  const handleDeleteSlot = (slotId: string) => {
    setDraft((prev) => {
      const nextPages = prev.pages.map((p, idx) =>
        idx !== pageIdx ? p : { ...p, slots: p.slots.filter((s) => s.id !== slotId) }
      );
      return hydrateTemplatePageCount({ ...prev, pages: nextPages });
    });
    setSelectedSlotId(null);
  };

  const handleSlideCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!addBoxMode || !currentPage || !canvasWrapRef.current) return;
    const rect = canvasWrapRef.current.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width;
    const relYFromTop = (e.clientY - rect.top) / rect.height;

    const boxW = 190;
    const boxH = 34;
    const pdfX = Math.max(
      8,
      Math.min(currentPage.width - boxW - 8, Math.round(relX * currentPage.width - boxW / 2))
    );
    // Convert top-down click coordinate to PDF bottom-left coordinate
    const pdfY = Math.max(
      8,
      Math.min(
        currentPage.height - boxH - 8,
        Math.round((1 - relYFromTop) * currentPage.height - boxH / 2)
      )
    );

    const bgHex = currentPage.bgHintHex || '#FAF9F6';
    const newSlot: PdfTemplateSlot = {
      id: `custom_p${pageIdx + 1}_${Date.now().toString(36)}`,
      pageIndex: pageIdx,
      rawToken: '[CUSTOM OVERLAY]',
      label: 'Custom Text Overlay',
      x: pdfX,
      y: pdfY,
      width: boxW,
      height: boxH,
      fontSize: 13,
      fontFamily: 'Helvetica',
      bold: true,
      align: 'left',
      maskBgHex: bgHex,
      textColorHex: computeContrastingTextHex(bgHex),
      bindingType: 'AI_NARRATIVE',
      maxChars: 65,
      customOverlay: true,
    };

    setDraft((prev) => {
      const nextPages = prev.pages.map((p, idx) =>
        idx !== pageIdx ? p : { ...p, slots: [...p.slots, newSlot] }
      );
      return hydrateTemplatePageCount({ ...prev, pages: nextPages });
    });
    setSelectedSlotId(newSlot.id);
    setAddBoxMode(false);
  };

  const handleSaveSlotMap = async () => {
    setSaving(true);
    setSaveBanner(null);
    try {
      const toSave: CustomPdfTemplate = {
        ...draft,
        updatedAtIso: new Date().toISOString(),
      };
      const res = await onSaveTemplate(toSave, rawPdfBytes);
      setSaveBanner(res.message || 'Slot map saved to PDF Template Vault.');
    } finally {
      setSaving(false);
    }
  };

  const getSlotLiveSample = (slot: PdfTemplateSlot): string => {
    if (slot.bindingType === 'METRIC' && slot.metricKey) {
      return resolveDeskMetricValue(slot.metricKey, dataset, previewTicker);
    }
    if (slot.bindingType === 'STATIC') {
      return slot.staticValue || slot.rawToken;
    }
    return `AI Copy (${slot.maxChars} chars max)`;
  };

  if (!currentPage) return null;

  return (
    <div className="bg-nv-surface border border-nv-border rounded-lg p-4">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 mb-4 border-b border-nv-border">
        <div className="flex flex-wrap items-center gap-2.5">
          <h3 className="text-sm font-semibold text-nv-ink flex items-center gap-2 whitespace-nowrap">
            <Crosshair className="w-4 h-4 text-nv-positive" />
            Slide Slot Inspector &amp; Fine-Tuner
          </h3>
          <select
            value={draft.id}
            onChange={(e) => onSelectTemplate(e.target.value)}
            className="bg-nv-canvas border border-nv-border rounded px-2.5 py-1 text-xs font-mono text-nv-ink focus:outline-none focus:border-nv-positive"
          >
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.badge} | {t.dayOfWeek} — {t.name} ({t.pageCount}p)
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowLiveFillPreview((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium whitespace-nowrap cursor-pointer border ${
              showLiveFillPreview
                ? 'bg-nv-info/15 border-nv-info/50 text-nv-info'
                : 'bg-nv-canvas border-nv-border text-nv-ink-2 hover:border-nv-border-strong'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            {showLiveFillPreview ? 'Showing Masked Preview' : 'Preview Live Masks'}
          </button>

          <button
            type="button"
            onClick={() => setAddBoxMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium whitespace-nowrap cursor-pointer border ${
              addBoxMode
                ? 'bg-nv-primary border-nv-primary text-nv-on-primary font-semibold'
                : 'bg-nv-canvas border-nv-border text-nv-accent hover:border-nv-accent/60'
            }`}
          >
            <PlusSquare className="w-3.5 h-3.5" />
            {addBoxMode ? 'Click Slide to Drop Box...' : 'Add Custom Overlay Box'}
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveSlotMap()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs whitespace-nowrap cursor-pointer disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving...' : 'Save Slot Map'}
          </button>
        </div>
      </div>

      {saveBanner && (
        <div className="mb-3 px-3 py-2 rounded bg-nv-positive/10 border border-nv-positive/30 text-xs text-nv-positive flex items-center gap-2">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{saveBanner}</span>
        </div>
      )}

      {/* Split Workspace: Left Slide Canvas + Overlays | Right Coordinate & Binding Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: PDF Slide Canvas & Interactive Bounding Boxes */}
        <div className="lg:col-span-6 space-y-3">
          {/* Slide Pagination Bar */}
          <div className="flex items-center justify-between gap-2 bg-nv-canvas border border-nv-border rounded px-3 py-1.5">
            <button
              type="button"
              disabled={pageIdx <= 0}
              onClick={() => {
                const next = Math.max(0, pageIdx - 1);
                setPageIdx(next);
                setSelectedSlotId(draft.pages[next]?.slots[0]?.id ?? null);
              }}
              className="p-1 rounded hover:bg-nv-surface-hover text-nv-ink-2 disabled:opacity-30 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="text-xs font-mono tabular-nums text-nv-ink">
              Slide {pageIdx + 1} / {draft.pages.length}{' '}
              <span className="text-nv-ink-muted">
                ({currentPage.width}×{currentPage.height}pt · {currentPage.slots.length} slots)
              </span>
            </div>
            <button
              type="button"
              disabled={pageIdx >= draft.pages.length - 1}
              onClick={() => {
                const next = Math.min(draft.pages.length - 1, pageIdx + 1);
                setPageIdx(next);
                setSelectedSlotId(draft.pages[next]?.slots[0]?.id ?? null);
              }}
              className="p-1 rounded hover:bg-nv-surface-hover text-nv-ink-2 disabled:opacity-30 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Interactive Slide Preview Container */}
          <div className="flex justify-center bg-nv-canvas border border-nv-border rounded-lg p-3">
            <div
              ref={canvasWrapRef}
              onClick={handleSlideCanvasClick}
              style={{ aspectRatio: `${currentPage.width} / ${currentPage.height}` }}
              className={`relative w-full max-w-[420px] rounded overflow-hidden border border-nv-border-strong select-none ${
                addBoxMode ? 'cursor-crosshair ring-2 ring-nv-accent' : ''
              }`}
            >
              {slidePngUrl ? (
                <img
                  src={slidePngUrl}
                  alt={`Slide ${pageIdx + 1}`}
                  className="w-full h-full object-contain block pointer-events-none"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center bg-nv-chrome text-xs font-mono text-nv-ink-muted">
                  Rendering PDF slide via pdfjs-dist...
                </div>
              )}

              {/* Percentage-mapped interactive slot overlays */}
              {currentPage.slots.map((slot) => {
                const isSelected = selectedSlot?.id === slot.id;
                const leftPct = (slot.x / currentPage.width) * 100;
                const bottomPct = (slot.y / currentPage.height) * 100;
                const widthPct = (slot.width / currentPage.width) * 100;
                const heightPct = (slot.height / currentPage.height) * 100;

                return (
                  <button
                    key={slot.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedSlotId(slot.id);
                    }}
                    style={{
                      left: `${leftPct}%`,
                      bottom: `${bottomPct}%`,
                      width: `${widthPct}%`,
                      height: `${heightPct}%`,
                      backgroundColor: showLiveFillPreview
                        ? slot.maskBgHex === 'transparent'
                          ? 'transparent'
                          : slot.maskBgHex
                        : isSelected
                        ? 'rgba(16, 185, 129, 0.24)'
                        : 'rgba(56, 189, 248, 0.14)',
                      color: showLiveFillPreview ? slot.textColorHex : '#F8FAFC',
                      fontFamily: FONT_CSS_MAP[slot.fontFamily],
                      fontWeight: slot.bold ? 700 : 400,
                      textAlign: slot.align,
                    }}
                    title={`${slot.label} (${slot.x}, ${slot.y})`}
                    className={`absolute rounded-sm transition-all overflow-hidden px-1 flex items-center cursor-pointer ${
                      isSelected
                        ? 'border-2 border-nv-positive shadow-[0_0_0_2px_rgba(16,185,129,0.25)] z-20'
                        : 'border border-dashed border-nv-info/80 hover:border-nv-positive z-10'
                    }`}
                  >
                    {showLiveFillPreview ? (
                      <span className="text-[10px] leading-tight line-clamp-3 w-full">
                        {getSlotLiveSample(slot)}
                      </span>
                    ) : (
                      <span className="text-[11px] font-mono bg-nv-canvas/85 text-nv-positive px-1 py-0.5 rounded truncate">
                        {slot.bindingType === 'METRIC' ? slot.metricKey : slot.label}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quick Slide Strip Pills */}
          <div className="flex flex-wrap gap-1.5">
            {draft.pages.map((p, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  setPageIdx(idx);
                  setSelectedSlotId(p.slots[0]?.id ?? null);
                }}
                className={`px-2 py-1 rounded text-[11px] font-mono tabular-nums cursor-pointer border whitespace-nowrap ${
                  idx === pageIdx
                    ? 'bg-nv-positive/15 border-nv-positive/50 text-nv-positive'
                    : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                S{idx + 1} ({p.slots.length})
              </button>
            ))}
          </div>
        </div>

        {/* Right: Slot List + Coordinate & Binding Fine-Tuner */}
        <div className="lg:col-span-6 space-y-3">
          {/* Detected Slots Selector Chips */}
          <div className="bg-nv-canvas border border-nv-border rounded-lg p-3">
            <div className="text-[10px] font-mono uppercase tracking-wider text-nv-ink-muted mb-2">
              Detected Slots on Slide {pageIdx + 1} ({currentPage.slots.length})
            </div>
            {currentPage.slots.length === 0 ? (
              <p className="text-xs text-nv-ink-subtle">
                No bracketed tokens detected on this slide. Click &ldquo;Add Custom Overlay Box&rdquo; and tap anywhere on the slide to add a slot.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {currentPage.slots.map((slot) => {
                  const active = selectedSlot?.id === slot.id;
                  return (
                    <button
                      key={slot.id}
                      type="button"
                      onClick={() => setSelectedSlotId(slot.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs cursor-pointer border ${
                        active
                          ? 'bg-nv-positive/15 border-nv-positive text-nv-ink'
                          : 'bg-nv-surface border-nv-border text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-sm border border-nv-border-strong shrink-0"
                        style={{ backgroundColor: slot.maskBgHex === 'transparent' ? '#070B14' : slot.maskBgHex }}
                      />
                      <span className="truncate max-w-[160px]">{slot.label}</span>
                      <span className="text-[10px] font-mono text-nv-ink-subtle">
                        {slot.bindingType === 'METRIC' ? 'METRIC' : slot.bindingType === 'STATIC' ? 'STATIC' : 'AI'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Active Slot Properties Form */}
          {selectedSlot && (
            <div className="bg-nv-canvas border border-nv-border rounded-lg p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-nv-border">
                <div>
                  <span className="text-xs font-semibold text-nv-ink">{selectedSlot.label}</span>
                  <span className="ml-2 text-[10px] font-mono text-nv-accent">
                    Token: {selectedSlot.rawToken}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteSlot(selectedSlot.id)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] text-nv-negative hover:bg-nv-negative/10 border border-nv-negative/30 cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="w-3 h-3" />
                  Delete Slot
                </button>
              </div>

              {/* Label + Binding Type */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-mono uppercase text-nv-ink-muted mb-1">
                    Slot Label
                  </label>
                  <input
                    type="text"
                    value={selectedSlot.label}
                    onChange={(e) => updateSlot(selectedSlot.id, { label: e.target.value.slice(0, 60) })}
                    className="w-full bg-nv-surface border border-nv-border rounded px-2.5 py-1.5 text-xs text-nv-ink"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-mono uppercase text-nv-ink-muted mb-1">
                    Data Binding Mode
                  </label>
                  <select
                    value={selectedSlot.bindingType}
                    onChange={(e) => {
                      const nextMode = e.target.value as PdfSlotBindingType;
                      updateSlot(selectedSlot.id, {
                        bindingType: nextMode,
                        metricKey:
                          nextMode === 'METRIC'
                            ? selectedSlot.metricKey ?? 'cmp'
                            : selectedSlot.metricKey,
                      });
                    }}
                    className="w-full bg-nv-surface border border-nv-border rounded px-2.5 py-1.5 text-xs text-nv-ink"
                  >
                    <option value="METRIC">Live Indus Equity Desk Metric</option>
                    <option value="AI_NARRATIVE">AI Narrative Slot (max N chars)</option>
                    <option value="STATIC">Static / Fixed Text</option>
                  </select>
                </div>
              </div>

              {/* Conditional Metric Selector OR Max Chars */}
              {selectedSlot.bindingType === 'METRIC' ? (
                <div>
                  <label className="block text-[10px] font-mono uppercase text-nv-ink-muted mb-1">
                    Bind to Live Indus Metric
                  </label>
                  <select
                    value={selectedSlot.metricKey ?? 'cmp'}
                    onChange={(e) =>
                      updateSlot(selectedSlot.id, { metricKey: e.target.value as DeskMetricKey })
                    }
                    className="w-full bg-nv-surface border border-nv-border rounded px-2.5 py-1.5 text-xs font-mono text-nv-positive"
                  >
                    {DESK_METRIC_CATALOG.map((m) => (
                      <option key={m.key} value={m.key}>
                        [{m.group}] {m.label} — e.g. {m.sample}
                      </option>
                    ))}
                  </select>
                </div>
              ) : selectedSlot.bindingType === 'STATIC' ? (
                <div>
                  <label className="block text-[10px] font-mono uppercase text-nv-ink-muted mb-1">
                    Static Overlay Text
                  </label>
                  <input
                    type="text"
                    value={selectedSlot.staticValue ?? ''}
                    onChange={(e) => updateSlot(selectedSlot.id, { staticValue: e.target.value })}
                    className="w-full bg-nv-surface border border-nv-border rounded px-2.5 py-1.5 text-xs text-nv-ink"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-[10px] font-mono uppercase text-nv-ink-muted mb-1">
                    AI Character Budget (maxChars)
                  </label>
                  <input
                    type="number"
                    min={12}
                    max={260}
                    value={selectedSlot.maxChars}
                    onChange={(e) =>
                      updateSlot(selectedSlot.id, {
                        maxChars: Math.max(12, Math.min(260, Number(e.target.value) || 60)),
                      })
                    }
                    className="w-full bg-nv-surface border border-nv-border rounded px-2.5 py-1.5 text-xs font-mono tabular-nums text-nv-ink"
                  />
                </div>
              )}

              {/* Precision PDF Point Coordinates & Font Size Nudge Controls */}
              <div>
                <div className="text-[10px] font-mono uppercase tracking-wider text-nv-ink-muted mb-1.5">
                  PDF Coordinates (Points · Bottom-Left Origin)
                </div>
                <div className="grid grid-cols-5 gap-2">
                  {(
                    [
                      ['x', 'X (pt)', 2],
                      ['y', 'Y (pt)', 2],
                      ['width', 'W (pt)', 4],
                      ['height', 'H (pt)', 2],
                      ['fontSize', 'Font', 1],
                    ] as const
                  ).map(([field, label, step]) => (
                    <div key={field} className="bg-nv-surface border border-nv-border rounded p-1.5">
                      <div className="text-[11px] font-mono text-nv-ink-muted mb-1">{label}</div>
                      <input
                        type="number"
                        value={selectedSlot[field]}
                        onChange={(e) =>
                          updateSlot(selectedSlot.id, {
                            [field]: Number(e.target.value) || 0,
                          } as Partial<PdfTemplateSlot>)
                        }
                        className="w-full bg-nv-canvas border border-nv-border rounded px-1.5 py-0.5 text-xs font-mono tabular-nums text-nv-ink text-center"
                      />
                      <div className="flex items-center justify-between gap-1 mt-1">
                        <button
                          type="button"
                          onClick={() =>
                            updateSlot(selectedSlot.id, {
                              [field]: Math.max(1, Math.round((selectedSlot[field] - step) * 10) / 10),
                            } as Partial<PdfTemplateSlot>)
                          }
                          className="flex-1 text-[10px] font-mono bg-nv-surface-2 hover:bg-nv-surface-hover rounded text-nv-ink-2 cursor-pointer"
                        >
                          -
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateSlot(selectedSlot.id, {
                              [field]: Math.round((selectedSlot[field] + step) * 10) / 10,
                            } as Partial<PdfTemplateSlot>)
                          }
                          className="flex-1 text-[10px] font-mono bg-nv-surface-2 hover:bg-nv-surface-hover rounded text-nv-ink-2 cursor-pointer"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Typography & Sampled Background Mask Hex */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[10px] font-mono uppercase text-nv-ink-muted mb-1">
                    PDF Font
                  </label>
                  <select
                    value={selectedSlot.fontFamily}
                    onChange={(e) =>
                      updateSlot(selectedSlot.id, { fontFamily: e.target.value as PdfFontFamily })
                    }
                    className="w-full bg-nv-surface border border-nv-border rounded px-2 py-1.5 text-xs text-nv-ink"
                  >
                    <option value="Helvetica">Helvetica</option>
                    <option value="Courier">Courier</option>
                    <option value="Times">Times</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-mono uppercase text-nv-ink-muted mb-1">
                    Weight &amp; Align
                  </label>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => updateSlot(selectedSlot.id, { bold: !selectedSlot.bold })}
                      className={`px-2 py-1.5 rounded text-xs font-bold border cursor-pointer ${
                        selectedSlot.bold
                          ? 'bg-nv-positive/20 border-nv-positive text-nv-positive'
                          : 'bg-nv-surface border-nv-border text-nv-ink-muted'
                      }`}
                    >
                      B
                    </button>
                    <select
                      value={selectedSlot.align}
                      onChange={(e) =>
                        updateSlot(selectedSlot.id, {
                          align: e.target.value as 'left' | 'center' | 'right',
                        })
                      }
                      className="flex-1 bg-nv-surface border border-nv-border rounded px-1.5 py-1 text-xs text-nv-ink"
                    >
                      <option value="left">Left</option>
                      <option value="center">Center</option>
                      <option value="right">Right</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-mono uppercase text-nv-ink-muted mb-1">
                    Mask BG Hex
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      type="color"
                      value={
                        selectedSlot.maskBgHex.startsWith('#')
                          ? selectedSlot.maskBgHex
                          : '#FAF9F6'
                      }
                      onChange={(e) => {
                        const nextBg = e.target.value.toUpperCase();
                        updateSlot(selectedSlot.id, {
                          maskBgHex: nextBg,
                          textColorHex: computeContrastingTextHex(nextBg),
                        });
                      }}
                      className="w-7 h-7 rounded bg-transparent border border-nv-border cursor-pointer shrink-0"
                    />
                    <input
                      type="text"
                      value={selectedSlot.maskBgHex}
                      onChange={(e) => updateSlot(selectedSlot.id, { maskBgHex: e.target.value })}
                      className="w-full bg-nv-surface border border-nv-border rounded px-1.5 py-1 text-[11px] font-mono text-nv-ink"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-mono uppercase text-nv-ink-muted mb-1">
                    Text Color Hex
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      type="color"
                      value={
                        selectedSlot.textColorHex.startsWith('#')
                          ? selectedSlot.textColorHex
                          : '#0F172A'
                      }
                      onChange={(e) =>
                        updateSlot(selectedSlot.id, { textColorHex: e.target.value.toUpperCase() })
                      }
                      className="w-7 h-7 rounded bg-transparent border border-nv-border cursor-pointer shrink-0"
                    />
                    <input
                      type="text"
                      value={selectedSlot.textColorHex}
                      onChange={(e) => updateSlot(selectedSlot.id, { textColorHex: e.target.value })}
                      className="w-full bg-nv-surface border border-nv-border rounded px-1.5 py-1 text-[11px] font-mono text-nv-ink"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
