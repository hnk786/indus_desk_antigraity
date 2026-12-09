import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileDown,
  Film,
  ImageDown,
  Loader2,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  AutopilotQueueOverride,
  BrandPreset,
  CustomPdfTemplate,
  GeneratedSocialPost,
  MarketDataset,
  PdfFontFamily,
  PublishingDay,
  ScheduledCarouselDeck,
  SocialPostStyleId,
} from '../../types/market';
import { SOCIAL_STYLES } from '../../data/socialStudioSeed';
import {
  exportFilledCarouselPdf,
  getTodayPublishingDay,
  resolveDeskMetricValue,
  sanitizePdfText,
  WEEKLY_EDITORIAL_SCHEDULE,
} from '../../utils/pdfTemplateEngine';
import { buildCarouselVectorSpec } from '../../utils/carouselVectorOverlays';
import {
  exportFilledSlidePngDataUrl,
  renderTemplateSlidePreviewPng,
  resolveEffectiveTemplatePdfBytes,
  triggerBlobDownload,
  triggerDataUrlDownload,
} from '../../utils/pdfCanvasScanner';

interface EditorialAutopilotBarProps {
  dataset: MarketDataset;
  templates: CustomPdfTemplate[];
  carousels: ScheduledCarouselDeck[];
  queueOverrides: AutopilotQueueOverride[];
  brandPresets: BrandPreset[];
  rawPdfBytesMap: Record<string, Uint8Array>;
  userEmail: string | null;
  onSignIn: () => void;
  onSaveQueueOverrides: (queue: AutopilotQueueOverride[]) => Promise<void>;
  onRunAutopilot: (options: {
    mode: 'today' | 'day' | 'week';
    dayOfWeek?: PublishingDay;
    queueOverrides?: AutopilotQueueOverride[];
  }) => Promise<{ ok: boolean; message: string }>;
  onUpdateCarousel: (deck: ScheduledCarouselDeck) => Promise<void>;
  onOpenSyncedPostInWorkbench: (post: GeneratedSocialPost) => void;
  onOpenTemplateInFineTuner: (templateId: string) => void;
  onOpenVideoStudio?: (deckId: string) => void;
}

const FONT_CSS_MAP: Record<PdfFontFamily, string> = {
  Helvetica: 'ui-sans-serif, system-ui, sans-serif',
  Courier: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  Times: 'ui-serif, Georgia, Cambria, serif',
};

export const EditorialAutopilotBar: React.FC<EditorialAutopilotBarProps> = ({
  dataset,
  templates,
  carousels,
  queueOverrides,
  brandPresets,
  rawPdfBytesMap,
  userEmail,
  onSignIn,
  onSaveQueueOverrides,
  onRunAutopilot,
  onUpdateCarousel,
  onOpenSyncedPostInWorkbench,
  onOpenTemplateInFineTuner,
  onOpenVideoStudio,
}) => {
  const [selectedDay, setSelectedDay] = useState<PublishingDay>('Monday');
  const [slideIdx, setSlideIdx] = useState(0);
  const [queueDrawerOpen, setQueueDrawerOpen] = useState(false);
  const [draftQueue, setDraftQueue] = useState<AutopilotQueueOverride[]>(queueOverrides);
  const [runningMode, setRunningMode] = useState<'today' | 'day' | 'week' | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [slideBgUrl, setSlideBgUrl] = useState<string>('');
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportingPng, setExportingPng] = useState(false);
  const previewWrapRef = useRef<HTMLDivElement | null>(null);
  const [previewWidth, setPreviewWidth] = useState<number>(390);

  useEffect(() => {
    const el = previewWrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width;
      if (w && w > 120) setPreviewWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [selectedDay, slideIdx]);

  useEffect(() => {
    setDraftQueue(queueOverrides);
  }, [queueOverrides]);

  const activeDeck = useMemo(
    () => carousels.find((c) => c.dayOfWeek === selectedDay) ?? carousels[0] ?? null,
    [carousels, selectedDay]
  );

  const activeTemplate = useMemo(() => {
    if (!activeDeck) return templates[0] ?? null;
    return (
      templates.find((t) => t.id === activeDeck.templateId) ??
      templates.find((t) => t.dayOfWeek === activeDeck.dayOfWeek) ??
      templates[0] ??
      null
    );
  }, [activeDeck, templates]);

  // Reset slide index when switching days
  useEffect(() => {
    setSlideIdx(0);
  }, [selectedDay, activeTemplate?.id]);

  // Render background slide preview via pdfjs-dist
  useEffect(() => {
    if (!activeTemplate) return;
    let active = true;
    renderTemplateSlidePreviewPng(
      activeTemplate,
      slideIdx,
      rawPdfBytesMap[activeTemplate.id],
      1.35
    )
      .then((url) => {
        if (active) setSlideBgUrl(url);
      })
      .catch(() => {
        if (active) setSlideBgUrl('');
      });
    return () => {
      active = false;
    };
  }, [activeTemplate, slideIdx, rawPdfBytesMap]);

  const activePage = activeTemplate?.pages[slideIdx] ?? activeTemplate?.pages[0] ?? null;

  const activeStock = useMemo(() => {
    if (!activeDeck?.ticker) return undefined;
    return dataset.stocks.find(
      (s) => s.ticker.toUpperCase() === activeDeck.ticker?.toUpperCase()
    );
  }, [activeDeck?.ticker, dataset.stocks]);

  const vectorSpec = useMemo(() => {
    if (!activeTemplate || !activeDeck) return null;
    return buildCarouselVectorSpec({
      template: activeTemplate,
      pageIndex: slideIdx,
      filledValues: activeDeck.filledSlots,
      stock: activeStock,
      topic: activeDeck.topic,
    });
  }, [activeTemplate, slideIdx, activeDeck, activeStock]);

  const hiddenSlotIds = useMemo(
    () => new Set(vectorSpec?.hiddenSlotIds ?? []),
    [vectorSpec]
  );

  const handleRun = async (mode: 'today' | 'day' | 'week', dayOverride?: PublishingDay) => {
    setRunningMode(mode);
    setStatusMsg(null);
    try {
      const targetDay = mode === 'today' ? getTodayPublishingDay() : dayOverride ?? selectedDay;
      const res = await onRunAutopilot({
        mode,
        dayOfWeek: targetDay,
        queueOverrides: draftQueue,
      });
      setStatusMsg({ type: res.ok ? 'ok' : 'err', text: res.message });
      if (mode === 'today') {
        setSelectedDay(targetDay);
      }
    } finally {
      setRunningMode(null);
    }
  };

  const handleInlineSlotChange = (slotId: string, nextValue: string) => {
    if (!activeDeck) return;
    const updated: ScheduledCarouselDeck = {
      ...activeDeck,
      filledSlots: {
        ...activeDeck.filledSlots,
        [slotId]: nextValue,
      },
      updatedAtIso: new Date().toISOString(),
    };
    void onUpdateCarousel(updated);
  };

  const handleResyncMetricSlot = (slotId: string) => {
    if (!activeDeck || !activeTemplate) return;
    const slot = activeTemplate.pages.flatMap((p) => p.slots).find((s) => s.id === slotId);
    if (!slot?.metricKey) return;
    const liveVal = resolveDeskMetricValue(slot.metricKey, dataset, activeDeck.ticker);
    handleInlineSlotChange(slotId, liveVal);
  };

  const handleExportFilledPdf = async () => {
    if (!activeDeck || !activeTemplate) return;
    setExportingPdf(true);
    setStatusMsg(null);
    try {
      const originalPdfBytes = await resolveEffectiveTemplatePdfBytes(
        activeTemplate,
        rawPdfBytesMap[activeTemplate.id]
      );
      const pdfBytes = await exportFilledCarouselPdf({
        template: activeTemplate,
        filledValues: activeDeck.filledSlots,
        originalPdfBytes,
        stock: activeStock,
        topic: activeDeck.topic,
      });
      const safeFile = `${activeDeck.badge.toLowerCase()}_${activeDeck.dayOfWeek.toLowerCase()}_${(
        activeDeck.ticker || 'desk'
      ).toLowerCase()}_filled.pdf`;
      triggerBlobDownload(pdfBytes, safeFile, 'application/pdf');

      await onUpdateCarousel({
        ...activeDeck,
        status: 'EXPORTED',
        updatedAtIso: new Date().toISOString(),
      });
      setStatusMsg({
        type: 'ok',
        text: `Exported filled ${activeTemplate.pageCount}-page PDF (${safeFile}) via pdf-lib with sampled masks & embedded fonts.`,
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'PDF export failed.',
      });
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportCurrentSlidePng = async () => {
    if (!activeDeck || !activeTemplate) return;
    setExportingPng(true);
    setStatusMsg(null);
    try {
      const pngDataUrl = await exportFilledSlidePngDataUrl({
        template: activeTemplate,
        filledValues: activeDeck.filledSlots,
        pageIndex: slideIdx,
        originalPdfBytes: rawPdfBytesMap[activeTemplate.id],
        stock: activeStock,
        topic: activeDeck.topic,
      });
      const safeFile = `${activeDeck.badge.toLowerCase()}_${activeDeck.dayOfWeek.toLowerCase()}_slide_${slideIdx + 1}.png`;
      triggerDataUrlDownload(pngDataUrl, safeFile);
      setStatusMsg({
        type: 'ok',
        text: `Exported Slide ${slideIdx + 1} high-DPI PNG (${safeFile}).`,
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Slide PNG export failed.',
      });
    } finally {
      setExportingPng(false);
    }
  };

  const updateQueueRow = (day: PublishingDay, patch: Partial<AutopilotQueueOverride>) => {
    setDraftQueue((prev) =>
      prev.map((row) => (row.dayOfWeek === day ? { ...row, ...patch } : row))
    );
  };

  return (
    <div className="space-y-4">
      {/* Weekly Editorial Calendar & Autopilot Header */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h2 className="text-sm font-semibold text-nv-ink flex items-center gap-2">
              <Calendar className="w-4 h-4 text-nv-positive" />
              Weekly Editorial Calendar &amp; Autopilot (Monday–Saturday)
            </h2>
            <p className="text-[11px] text-nv-ink-muted mt-0.5">
              Live Indus Equity Desk numbers &amp; editorial copy injection into your master PDF templates, synced with 8-style LinkedIn Posts &amp; Articles.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setQueueDrawerOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium whitespace-nowrap cursor-pointer border ${
                queueDrawerOpen
                  ? 'bg-nv-info/15 border-nv-info/60 text-nv-info'
                  : 'bg-nv-canvas border-nv-border text-nv-ink-2 hover:border-nv-border-strong'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Topic / Ticker Queue Override
            </button>

            <button
              type="button"
              disabled={runningMode !== null}
              onClick={() => void handleRun('today')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs whitespace-nowrap cursor-pointer disabled:opacity-60"
            >
              {runningMode === 'today' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              Run Today&apos;s Autopilot Now
            </button>

            <button
              type="button"
              disabled={runningMode !== null}
              onClick={() => void handleRun('week')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary font-semibold text-xs whitespace-nowrap cursor-pointer disabled:opacity-60"
            >
              {runningMode === 'week' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              Generate Full Week (Mon–Sat)
            </button>
          </div>
        </div>

        {/* 6-Day Mon-Sat Schedule Cards */}
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2.5">
          {WEEKLY_EDITORIAL_SCHEDULE.map((sched) => {
            const deck = carousels.find((c) => c.dayOfWeek === sched.dayOfWeek);
            const active = selectedDay === sched.dayOfWeek;
            const isSat = sched.badge === 'UT';

            return (
              <button
                key={sched.dayOfWeek}
                type="button"
                aria-label={`Select ${sched.dayOfWeek} ${sched.badge} ${sched.seriesTitle}`}
                title={`${sched.dayOfWeek}: ${sched.badge} | ${sched.seriesTitle}`}
                onClick={() => setSelectedDay(sched.dayOfWeek)}
                className={`text-left rounded-lg border p-2.5 transition-colors cursor-pointer ${
                  active
                    ? 'bg-nv-surface-2 border-nv-positive'
                    : 'bg-nv-canvas border-nv-border hover:border-nv-border-strong'
                }`}
              >
                <div className="flex items-center justify-between gap-1 mb-1">
                  <span className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted">
                    {sched.shortDay}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[11px] font-mono font-bold ${
                      isSat
                        ? 'bg-nv-accent/15 text-nv-accent'
                        : 'bg-nv-positive/15 text-nv-positive'
                    }`}
                  >
                    {deck?.badge || sched.badge}
                  </span>
                </div>
                <div className="text-xs font-semibold text-nv-ink truncate">
                  {isSat ? 'Unlearning Technicals' : sched.seriesTitle}
                </div>
                <div className="mt-1 flex items-center justify-between gap-1">
                  <span className="text-[11px] font-mono text-nv-info truncate">
                    {isSat ? '7-Lesson Deck' : deck?.ticker || sched.defaultTicker || 'DESK'}
                  </span>
                  <span
                    className={`text-[11px] font-mono px-1 py-0.5 rounded ${
                      deck?.status === 'EXPORTED'
                        ? 'bg-nv-info/15 text-nv-info'
                        : 'bg-nv-surface-2 text-nv-ink-2'
                    }`}
                  >
                    {deck?.status ?? 'READY'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Status Feedback Banner */}
        {statusMsg && (
          <div
            className={`mt-3 px-3 py-2 rounded text-xs flex items-center justify-between gap-3 border ${
              statusMsg.type === 'ok'
                ? 'bg-nv-positive/10 border-nv-positive/30 text-nv-positive'
                : 'bg-nv-negative/10 border-nv-negative/30 text-nv-negative'
            }`}
          >
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              {statusMsg.text}
            </span>
            {!userEmail && statusMsg.type === 'err' && (
              <button
                type="button"
                onClick={onSignIn}
                className="px-2.5 py-1 rounded bg-nv-positive text-white font-semibold text-[11px] whitespace-nowrap cursor-pointer"
              >
                Sign In as Owner
              </button>
            )}
          </div>
        )}

        {/* Topic / Ticker Queue Override Drawer */}
        {queueDrawerOpen && (
          <div className="mt-3 p-3.5 rounded-lg bg-nv-canvas border border-nv-info/40 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-nv-ink">
                  Monday–Saturday Topic, Ticker &amp; 8-Style Queue Override
                </h3>
                <p className="text-[11px] text-nv-ink-muted">
                  Override the NSE ticker, topic, or companion LinkedIn style for any day before running Autopilot.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    await onSaveQueueOverrides(draftQueue);
                    setQueueDrawerOpen(false);
                    setStatusMsg({
                      type: 'ok',
                      text: 'Saved Monday–Saturday Topic/Ticker queue overrides.',
                    });
                  }}
                  className="px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs whitespace-nowrap cursor-pointer"
                >
                  Save Queue Overrides
                </button>
                <button
                  type="button"
                  onClick={() => setQueueDrawerOpen(false)}
                  className="p-1 rounded text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {draftQueue.map((row) => {
                const sched = WEEKLY_EDITORIAL_SCHEDULE.find((s) => s.dayOfWeek === row.dayOfWeek);
                return (
                  <div
                    key={row.dayOfWeek}
                    className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center bg-nv-surface border border-nv-border rounded p-2"
                  >
                    <div className="md:col-span-2 flex items-center gap-1.5">
                      <span className="px-1.5 py-0.5 rounded bg-nv-surface-2 font-mono text-[11px] text-nv-positive">
                        {sched?.badge}
                      </span>
                      <span className="text-xs font-medium text-nv-ink">{row.dayOfWeek}</span>
                    </div>

                    <div className="md:col-span-2">
                      <select
                        value={row.ticker || ''}
                        onChange={(e) =>
                          updateQueueRow(row.dayOfWeek, { ticker: e.target.value || undefined })
                        }
                        className="w-full bg-nv-canvas border border-nv-border rounded px-2 py-1 text-xs font-mono text-nv-ink"
                      >
                        <option value="">Broad Market</option>
                        {dataset.stocks.map((s) => (
                          <option key={s.ticker} value={s.ticker}>
                            {s.ticker}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="md:col-span-4">
                      <input
                        type="text"
                        value={row.topic}
                        onChange={(e) => updateQueueRow(row.dayOfWeek, { topic: e.target.value })}
                        placeholder="Editorial headline / theme"
                        className="w-full bg-nv-canvas border border-nv-border rounded px-2 py-1 text-xs text-nv-ink"
                      />
                    </div>

                    <div className="md:col-span-2">
                      <select
                        value={row.styleId}
                        onChange={(e) =>
                          updateQueueRow(row.dayOfWeek, {
                            styleId: e.target.value as SocialPostStyleId,
                          })
                        }
                        className="w-full bg-nv-canvas border border-nv-border rounded px-2 py-1 text-[11px] text-nv-ink-2"
                      >
                        {SOCIAL_STYLES.map((st) => (
                          <option key={st.id} value={st.id}>
                            {st.number}. {st.shortLabel}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="md:col-span-2">
                      <select
                        value={row.brandPresetId}
                        onChange={(e) =>
                          updateQueueRow(row.dayOfWeek, { brandPresetId: e.target.value })
                        }
                        className="w-full bg-nv-canvas border border-nv-border rounded px-2 py-1 text-[11px] text-nv-ink-2"
                      >
                        {brandPresets.map((bp) => (
                          <option key={bp.id} value={bp.id}>
                            {bp.brandName}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Active Day Carousel Preview, Inline Slot Editor & Export Workbench */}
      {activeDeck && activeTemplate && activePage && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left: Live Filled Slide Preview + PDF/PNG Export Bar */}
          <div className="lg:col-span-5 bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-nv-positive/15 border border-nv-positive/40 font-mono text-[11px] font-bold text-nv-positive">
                    {activeDeck.badge}
                  </span>
                  <h3 className="text-sm font-semibold text-nv-ink truncate">
                    {activeDeck.dayOfWeek} · {activeDeck.seriesTitle}
                  </h3>
                </div>
                <p className="text-[11px] text-nv-ink-muted truncate mt-0.5">
                  {activeDeck.topic}
                </p>
              </div>
              <button
                type="button"
                disabled={runningMode !== null}
                onClick={() => void handleRun('day', activeDeck.dayOfWeek)}
                title="Regenerate this day's deck & companion post"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-nv-canvas border border-nv-border hover:border-nv-positive text-[11px] text-nv-ink-2 hover:text-nv-positive whitespace-nowrap cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${runningMode === 'day' ? 'animate-spin' : ''}`} />
                Re-Run Day
              </button>
            </div>

            {/* Slide Pagination */}
            <div className="flex items-center justify-between bg-nv-canvas border border-nv-border rounded px-3 py-1.5">
              <button
                type="button"
                disabled={slideIdx <= 0}
                onClick={() => setSlideIdx((s) => Math.max(0, s - 1))}
                className="p-1 rounded hover:bg-nv-surface-hover text-nv-ink-2 disabled:opacity-30 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-xs font-mono tabular-nums text-nv-ink">
                Slide {slideIdx + 1} / {activeTemplate.pages.length}
                {activePage.slideTitle ? ` · ${activePage.slideTitle}` : ''}
              </span>
              <button
                type="button"
                disabled={slideIdx >= activeTemplate.pages.length - 1}
                onClick={() =>
                  setSlideIdx((s) => Math.min(activeTemplate.pages.length - 1, s + 1))
                }
                className="p-1 rounded hover:bg-nv-surface-hover text-nv-ink-2 disabled:opacity-30 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* Live Masked & Filled Slide Preview */}
            <div className="flex justify-center bg-nv-canvas border border-nv-border rounded-lg p-3">
              <div
                ref={previewWrapRef}
                style={{ aspectRatio: `${activePage.width} / ${activePage.height}` }}
                className="relative w-full max-w-[390px] rounded overflow-hidden border border-nv-border-strong"
              >
                {slideBgUrl ? (
                  <img
                    src={slideBgUrl}
                    alt={`Filled Slide ${slideIdx + 1}`}
                    className="w-full h-full object-contain block"
                  />
                ) : (
                  <div className="w-full h-full bg-nv-chrome flex items-center justify-center text-xs font-mono text-nv-ink-muted">
                    Rendering slide...
                  </div>
                )}

                {vectorSpec &&
                  (vectorSpec.rects.length > 0 ||
                    vectorSpec.circles.length > 0 ||
                    vectorSpec.polylines.length > 0 ||
                    vectorSpec.texts.length > 0) && (
                    <svg
                      viewBox={`0 0 ${vectorSpec.pageWidth} ${vectorSpec.pageHeight}`}
                      className="absolute inset-0 w-full h-full pointer-events-none"
                      preserveAspectRatio="none"
                    >
                      {vectorSpec.rects.map((r, idx) => (
                        <rect
                          key={`vr_${idx}`}
                          x={r.x}
                          y={vectorSpec.pageHeight - (r.y + r.height)}
                          width={r.width}
                          height={r.height}
                          fill={r.fillHex}
                          fillOpacity={r.opacity ?? 1}
                          stroke={r.borderHex}
                          strokeWidth={r.borderWidth}
                        />
                      ))}
                      {vectorSpec.polylines.map((pl, idx) => (
                        <polyline
                          key={`vp_${idx}`}
                          fill="none"
                          stroke={pl.strokeHex}
                          strokeWidth={pl.strokeWidth}
                          strokeDasharray={pl.dashed ? '5 4' : undefined}
                          points={pl.points
                            .map((pt) => `${pt.x},${vectorSpec.pageHeight - pt.y}`)
                            .join(' ')}
                        />
                      ))}
                      {vectorSpec.circles.map((c, idx) => (
                        <circle
                          key={`vc_${idx}`}
                          cx={c.cx}
                          cy={vectorSpec.pageHeight - c.cy}
                          r={c.r}
                          fill={c.fillHex}
                          stroke={c.borderHex}
                          strokeWidth={c.borderWidth ?? 0}
                        />
                      ))}
                      {vectorSpec.texts.map((t, idx) => {
                        const anchor =
                          t.align === 'center'
                            ? 'middle'
                            : t.align === 'right'
                            ? 'end'
                            : 'start';
                        const tx =
                          t.align === 'center'
                            ? t.x + t.width / 2
                            : t.align === 'right'
                            ? t.x + t.width
                            : t.x;
                        const ty =
                          vectorSpec.pageHeight - (t.y + t.height * 0.5) + t.fontSize * 0.34;
                        return (
                          <text
                            key={`vt_${idx}`}
                            x={tx}
                            y={ty}
                            fill={t.colorHex}
                            fontSize={t.fontSize}
                            fontFamily={FONT_CSS_MAP[t.fontFamily]}
                            fontWeight={t.bold ? 700 : 400}
                            textAnchor={anchor}
                          >
                            {sanitizePdfText(t.text)}
                          </text>
                        );
                      })}
                    </svg>
                  )}

                {activePage.slots.map((slot) => {
                  if (hiddenSlotIds.has(slot.id)) return null;
                  const val = sanitizePdfText(
                    activeDeck.filledSlots[slot.id] ?? slot.staticValue ?? ''
                  );
                  if (!val) return null;
                  const padX = 0.25;
                  const padY = 0.18;
                  const leftPct = Math.max(0, (slot.x / activePage.width) * 100 - padX);
                  const bottomPct = Math.max(0, (slot.y / activePage.height) * 100 - padY);
                  const widthPct = Math.min(100 - leftPct, (slot.width / activePage.width) * 100 + padX * 2);
                  const heightPct = Math.min(100 - bottomPct, (slot.height / activePage.height) * 100 + padY * 2);
                  const scaleRatio = previewWidth / Math.max(1, activePage.width);
                  const scaledPx = Math.max(5.5, Math.round(slot.fontSize * scaleRatio * 10) / 10);
                  const isMultiLine = slot.height > slot.fontSize * 1.9;

                  return (
                    <div
                      key={slot.id}
                      style={{
                        left: `${leftPct}%`,
                        bottom: `${bottomPct}%`,
                        width: `${widthPct}%`,
                        height: `${heightPct}%`,
                        backgroundColor:
                          slot.maskBgHex === 'transparent' ? 'transparent' : slot.maskBgHex,
                        color: slot.textColorHex,
                        fontFamily: FONT_CSS_MAP[slot.fontFamily],
                        fontWeight: slot.bold ? 700 : 400,
                        fontSize: `${scaledPx}px`,
                        lineHeight: isMultiLine ? 1.18 : 1.08,
                        textAlign: slot.align,
                      }}
                      className={`absolute px-[2px] flex ${
                        isMultiLine ? 'items-start pt-[1px]' : 'items-center'
                      } overflow-hidden`}
                    >
                      <span className="w-full whitespace-pre-line break-words">{val}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Export Action Bar */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={exportingPdf}
                onClick={() => void handleExportFilledPdf()}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                {exportingPdf ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileDown className="w-3.5 h-3.5" />
                )}
                Export Filled Multi-Page PDF
              </button>

              <button
                type="button"
                disabled={exportingPng}
                onClick={() => void handleExportCurrentSlidePng()}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border-strong text-nv-ink font-medium text-xs whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                {exportingPng ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ImageDown className="w-3.5 h-3.5 text-nv-info" />
                )}
                Export Current Slide PNG
              </button>

              {onOpenVideoStudio && (
                <button
                  type="button"
                  onClick={() => onOpenVideoStudio(activeDeck.id)}
                  className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded bg-nv-info/15 hover:bg-nv-info/25 border border-nv-info/50 text-nv-info font-semibold text-xs whitespace-nowrap cursor-pointer"
                >
                  <Film className="w-3.5 h-3.5" />
                  Generate 9:16 Reel / Shorts Video
                </button>
              )}
            </div>

            <div className="flex items-center justify-between text-[11px] font-mono text-nv-ink-subtle pt-1">
              <span>Template: {activeTemplate.fileName}</span>
              <button
                type="button"
                onClick={() => onOpenTemplateInFineTuner(activeTemplate.id)}
                className="text-nv-info hover:underline cursor-pointer"
              >
                Fine-Tune Coordinates →
              </button>
            </div>
          </div>

          {/* Right: Inline Filled Slot Editor + Synced Companion 8-Style Post & Article */}
          <div className="lg:col-span-7 space-y-4">
            <div className="bg-nv-surface border border-nv-border rounded-lg p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-3 border-b border-nv-border">
                <div>
                  <h3 className="text-sm font-semibold text-nv-ink">
                    Inline Slot Editor — Slide {slideIdx + 1} ({activePage.slots.length} fields)
                  </h3>
                  <p className="text-[11px] text-nv-ink-muted">
                    Edit any live metric or AI narrative box inline before exporting PDF/PNG. Visual preview updates instantly.
                  </p>
                </div>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted">
                  {activeDeck.modelUsed}
                </span>
              </div>

              <div className="space-y-3">
                {activePage.slots.map((slot) => {
                  const val = activeDeck.filledSlots[slot.id] ?? '';
                  const overBudget = val.length > slot.maxChars;
                  const isLong = slot.maxChars > 50;

                  return (
                    <div
                      key={slot.id}
                      className="bg-nv-canvas border border-nv-border rounded p-3 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className="w-3 h-3 rounded-sm border border-nv-border-strong shrink-0"
                            style={{ backgroundColor: slot.maskBgHex }}
                            title={`Mask BG: ${slot.maskBgHex}`}
                          />
                          <span className="text-xs font-medium text-nv-ink">{slot.label}</span>
                          <span
                            className={`text-[11px] font-mono px-1.5 py-0.5 rounded ${
                              slot.bindingType === 'METRIC'
                                ? 'bg-nv-positive/15 text-nv-positive'
                                : 'bg-nv-info/15 text-nv-info'
                            }`}
                          >
                            {slot.bindingType === 'METRIC'
                              ? `LIVE METRIC · ${slot.metricKey}`
                              : 'AI NARRATIVE'}
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          {slot.bindingType === 'METRIC' && slot.metricKey && (
                            <button
                              type="button"
                              onClick={() => handleResyncMetricSlot(slot.id)}
                              className="text-[11px] font-mono text-nv-positive hover:underline cursor-pointer"
                            >
                              Re-sync Live
                            </button>
                          )}
                          <span
                            className={`text-[11px] font-mono tabular-nums ${
                              overBudget ? 'text-nv-negative' : 'text-nv-ink-muted'
                            }`}
                          >
                            {val.length} / {slot.maxChars} chars
                          </span>
                        </div>
                      </div>

                      {isLong ? (
                        <textarea
                          rows={2}
                          value={val}
                          onChange={(e) => handleInlineSlotChange(slot.id, e.target.value)}
                          className="w-full bg-nv-surface border border-nv-border focus:border-nv-positive rounded px-2.5 py-1.5 text-xs text-nv-ink focus:outline-none"
                        />
                      ) : (
                        <input
                          type="text"
                          value={val}
                          onChange={(e) => handleInlineSlotChange(slot.id, e.target.value)}
                          className="w-full bg-nv-surface border border-nv-border focus:border-nv-positive rounded px-2.5 py-1.5 text-xs font-mono text-nv-ink focus:outline-none"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Synced Companion 8-Style LinkedIn Post & Article Preview Card */}
            <div className="bg-nv-surface border border-nv-border rounded-lg p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-3 border-b border-nv-border">
                <div>
                  <h3 className="text-sm font-semibold text-nv-ink">
                    Synced Companion LinkedIn Post &amp; Article
                  </h3>
                  <p className="text-[11px] text-nv-ink-muted">
                    Style: <span className="text-nv-positive font-medium">{activeDeck.companionPost.styleLabel}</span> ·{' '}
                    <span className="font-mono tabular-nums">
                      {activeDeck.companionPost.feedPostCharCount} post chars · {activeDeck.companionPost.article.wordCount} article words
                    </span>
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenSyncedPostInWorkbench(activeDeck.companionPost)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-nv-surface-2 hover:bg-nv-surface-hover text-nv-ink text-xs font-medium whitespace-nowrap cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-nv-positive" />
                  Open in 8-Style Post &amp; Article Studio
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="bg-nv-canvas border border-nv-border rounded p-3">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted mb-1.5">
                    Companion Feed Post Hook &amp; Excerpt
                  </div>
                  <p className="text-xs text-nv-ink whitespace-pre-line line-clamp-6 leading-relaxed">
                    {activeDeck.companionPost.feedPostBody}
                  </p>
                </div>

                <div className="bg-nv-canvas border border-nv-border rounded p-3">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted mb-1.5">
                    Companion LinkedIn Article SEO Headline
                  </div>
                  <div className="text-xs font-semibold text-nv-ink mb-2">
                    {activeDeck.companionPost.article.seoHeadline}
                  </div>
                  <ul className="space-y-1 text-[11px] text-nv-ink-2">
                    {activeDeck.companionPost.article.keyTakeaways.slice(0, 3).map((item, idx) => (
                      <li key={idx} className="flex items-start gap-1.5">
                        <Download className="w-3 h-3 text-nv-positive shrink-0 mt-0.5 rotate-[-90deg]" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
