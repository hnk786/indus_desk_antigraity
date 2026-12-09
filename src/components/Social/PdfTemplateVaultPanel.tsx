import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileText,
  Layers,
  Loader2,
  Sliders,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  BrandPreset,
  CustomPdfTemplate,
  PublishingDay,
  TemplateBadge,
} from '../../types/market';
import {
  buildMasterTemplatePdfBytes,
  getDayScheduleConfig,
  WEEKLY_EDITORIAL_SCHEDULE,
} from '../../utils/pdfTemplateEngine';
import {
  resolveEffectiveTemplatePdfBytes,
  scanUploadedPdfTemplate,
  triggerBlobDownload,
} from '../../utils/pdfCanvasScanner';

interface PdfTemplateVaultPanelProps {
  templates: CustomPdfTemplate[];
  brandPresets: BrandPreset[];
  selectedTemplateId: string;
  onSelectTemplate: (templateId: string) => void;
  onOpenFineTuner: (templateId: string) => void;
  onSaveTemplate: (
    template: CustomPdfTemplate,
    rawPdfBytes?: Uint8Array
  ) => Promise<{ ok: boolean; message?: string }>;
  onDeleteTemplate: (templateId: string) => Promise<void>;
}

const PRESET_BADGES: Array<{ badge: TemplateBadge; day: PublishingDay; label: string }> = [
  { badge: 'HH', day: 'Monday', label: 'HH · Mon Headline to Holdings' },
  { badge: 'BBB', day: 'Tuesday', label: 'BBB · Tue Bull. Base. Bear.' },
  { badge: 'IX', day: 'Wednesday', label: 'IX · Wed Industry X-Ray' },
  { badge: 'SD', day: 'Thursday', label: 'SD · Thu Sectors Decoded' },
  { badge: 'WT', day: 'Friday', label: 'WT · Fri The Weekly Tape' },
  { badge: 'UT', day: 'Saturday', label: 'UT · Sat Unlearning Technicals (7-Lesson)' },
];

export const PdfTemplateVaultPanel: React.FC<PdfTemplateVaultPanelProps> = ({
  templates,
  brandPresets,
  selectedTemplateId,
  onSelectTemplate,
  onOpenFineTuner,
  onSaveTemplate,
  onDeleteTemplate,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadDay, setUploadDay] = useState<PublishingDay>('Monday');
  const [uploadBadge, setUploadBadge] = useState<string>('HH');
  const [uploadBrandId, setUploadBrandId] = useState<string>(
    brandPresets[0]?.id ?? 'indus_equity_desk'
  );
  const [uploadSeriesTitle, setUploadSeriesTitle] = useState<string>('Headline to Holdings');
  const [scanning, setScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [exportingMasterId, setExportingMasterId] = useState<string | null>(null);

  const handleDayPresetChange = (day: PublishingDay) => {
    setUploadDay(day);
    const sched = getDayScheduleConfig(day);
    setUploadBadge(sched.badge);
    setUploadSeriesTitle(sched.seriesTitle);
    setUploadBrandId(sched.brandPresetId);
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setScanError('Upload a valid flat multi-page .pdf carousel template.');
      return;
    }

    setScanning(true);
    setScanError(null);
    setScanStatus(
      `Scanning "${file.name}" text layer via pdfjs-dist, sampling pixel masks & splitting page chunks (<1 MiB/doc)...`
    );

    try {
      const normalizedBadge = uploadBadge.trim().toUpperCase() || 'CUSTOM';
      const fallbackBlueprint =
        templates.find((t) => t.badge === normalizedBadge) ??
        templates.find((t) => t.dayOfWeek === uploadDay);

      const { template, rawPdfBytes } = await scanUploadedPdfTemplate(file, {
        badge: normalizedBadge,
        dayOfWeek: uploadDay,
        seriesTitle: uploadSeriesTitle.trim() || getDayScheduleConfig(uploadDay).seriesTitle,
        brandPresetId: uploadBrandId,
        fallbackBlueprint,
      });

      const res = await onSaveTemplate(template, rawPdfBytes);
      setScanStatus(
        `Scanned ${template.pageCount} slides · detected ${template.totalSlots} bracketed [ ] slots with auto-sampled masks. ${res.message ?? ''}`
      );
      onOpenFineTuner(template.id);
    } catch (err) {
      setScanError(
        err instanceof Error ? err.message : 'Unable to parse uploaded PDF template.'
      );
      setScanStatus(null);
    } finally {
      setScanning(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDownloadBlankMaster = async (tpl: CustomPdfTemplate) => {
    setExportingMasterId(tpl.id);
    try {
      const bytes =
        (await resolveEffectiveTemplatePdfBytes(tpl)) ??
        (await buildMasterTemplatePdfBytes(tpl));
      triggerBlobDownload(bytes, tpl.fileName || `${tpl.badge.toLowerCase()}_master.pdf`, 'application/pdf');
    } finally {
      setExportingMasterId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Direct PDF Template Upload & Auto-Bracket Scanner */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h2 className="text-sm font-semibold text-nv-ink flex items-center gap-2">
              <Upload className="w-4 h-4 text-nv-positive" />
              Upload Master PDF Template (Direct Flat PDF Scanner)
            </h2>
            <p className="text-[11px] text-nv-ink-muted mt-0.5">
              Drop any flat non-form carousel PDF (e.g. <span className="font-mono text-nv-ink-2">industry_xray_carousel.pdf</span>,{' '}
              <span className="font-mono text-nv-ink-2">bull_base_bear_carousel.pdf</span>,{' '}
              <span className="font-mono text-nv-ink-2">Unlearning Technicals Template.pdf</span>). Auto-scans <span className="font-mono text-nv-positive">[ ]</span> coordinates, samples mask hex colors, and splits pages across Firestore <span className="font-mono text-nv-ink-2">template_pages</span> (&lt;1 MiB/doc).
            </p>
          </div>
          <span className="text-[11px] font-mono uppercase tracking-wider px-2 py-1 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted whitespace-nowrap">
            {templates.length} Templates in Vault
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-3">
          <div>
            <label className="block text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted mb-1">
              Publishing Schedule Day
            </label>
            <select
              value={uploadDay}
              onChange={(e) => handleDayPresetChange(e.target.value as PublishingDay)}
              className="w-full bg-nv-canvas border border-nv-border rounded px-2.5 py-1.5 text-xs text-nv-ink focus:outline-none focus:border-nv-positive"
            >
              {PRESET_BADGES.map((p) => (
                <option key={p.day} value={p.day}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted mb-1">
              Template Badge (HH / BBB / IX / SD / WT / UT / Custom)
            </label>
            <input
              type="text"
              value={uploadBadge}
              onChange={(e) => setUploadBadge(e.target.value.toUpperCase().slice(0, 12))}
              placeholder="HH"
              className="w-full bg-nv-canvas border border-nv-border rounded px-2.5 py-1.5 text-xs font-mono text-nv-ink focus:outline-none focus:border-nv-positive"
            />
          </div>

          <div>
            <label className="block text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted mb-1">
              Series Title
            </label>
            <input
              type="text"
              value={uploadSeriesTitle}
              onChange={(e) => setUploadSeriesTitle(e.target.value.slice(0, 100))}
              placeholder="Industry X-Ray"
              className="w-full bg-nv-canvas border border-nv-border rounded px-2.5 py-1.5 text-xs text-nv-ink focus:outline-none focus:border-nv-positive"
            />
          </div>

          <div>
            <label className="block text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted mb-1">
              Channel Brand Preset
            </label>
            <select
              value={uploadBrandId}
              onChange={(e) => setUploadBrandId(e.target.value)}
              className="w-full bg-nv-canvas border border-nv-border rounded px-2.5 py-1.5 text-xs text-nv-ink focus:outline-none focus:border-nv-positive"
            >
              {brandPresets.map((bp) => (
                <option key={bp.id} value={bp.id}>
                  {bp.brandName}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded border border-dashed border-nv-border-strong bg-nv-canvas">
          <div className="flex items-center gap-2.5 text-xs text-nv-ink-2">
            <FileText className="w-4 h-4 text-nv-accent shrink-0" />
            <span>
              Detects <span className="font-mono text-nv-ink">[ ]</span>,{' '}
              <span className="font-mono text-nv-ink">[COMPANY]</span>,{' '}
              <span className="font-mono text-nv-ink">Rs [ ] cr</span>,{' '}
              <span className="font-mono text-nv-ink">[ ]%</span>,{' '}
              <span className="font-mono text-nv-ink">[DD MMM YYYY]</span>,{' '}
              <span className="font-mono text-nv-ink">[Co. A]</span> &amp;{' '}
              <span className="font-mono text-nv-ink">[One-line reason]</span> automatically.
            </span>
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,application/pdf"
              onChange={(e) => void handleFileSelected(e.target.files?.[0])}
              className="hidden"
            />
            <button
              type="button"
              disabled={scanning}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs whitespace-nowrap cursor-pointer disabled:opacity-60"
            >
              {scanning ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Scanning PDF...
                </>
              ) : (
                <>
                  <Upload className="w-3.5 h-3.5" />
                  Upload Master PDF Template
                </>
              )}
            </button>
          </div>
        </div>

        {scanStatus && (
          <div className="mt-2.5 px-3 py-2 rounded bg-nv-positive/10 border border-nv-positive/30 text-[11px] text-nv-positive flex items-center gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>{scanStatus}</span>
          </div>
        )}
        {scanError && (
          <div className="mt-2.5 px-3 py-2 rounded bg-nv-negative/10 border border-nv-negative/30 text-[11px] text-nv-negative">
            {scanError}
          </div>
        )}
      </div>

      {/* Monday-Saturday Bound Master Template Vault Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {WEEKLY_EDITORIAL_SCHEDULE.map((sched) => {
          const dayTemplates = templates.filter((t) => t.dayOfWeek === sched.dayOfWeek);
          const tpl = dayTemplates[0];
          if (!tpl) return null;
          const isSelected = tpl.id === selectedTemplateId;
          const isUtMasterclass = sched.badge === 'UT';

          return (
            <div
              key={sched.dayOfWeek}
              className={`rounded-lg border p-3.5 transition-colors flex flex-col justify-between ${
                isSelected
                  ? 'bg-nv-surface-2 border-nv-positive/70'
                  : 'bg-nv-surface border-nv-border hover:border-nv-border-strong'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`px-2 py-0.5 rounded font-mono text-[11px] font-bold whitespace-nowrap ${
                        isUtMasterclass
                          ? 'bg-nv-accent/15 text-nv-accent border border-nv-accent/40'
                          : 'bg-nv-positive/15 text-nv-positive border border-nv-positive/40'
                      }`}
                    >
                      {tpl.badge}
                    </span>
                    <span className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted whitespace-nowrap">
                      {sched.dayOfWeek}
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-nv-ink-subtle whitespace-nowrap">
                    {tpl.isSeedTemplate ? 'MASTER SEED' : 'CUSTOM PDF'}
                  </span>
                </div>

                <h3 className="text-sm font-semibold text-nv-ink truncate">
                  {tpl.badge} | {tpl.seriesTitle}
                </h3>
                <p className="text-[11px] font-mono text-nv-ink-muted truncate mt-0.5">
                  {tpl.fileName}
                </p>

                <div className="mt-2.5 flex items-center gap-3 text-[11px] font-mono tabular-nums text-nv-ink-2">
                  <span className="inline-flex items-center gap-1">
                    <Layers className="w-3 h-3 text-nv-info" />
                    {tpl.pageCount} slides
                  </span>
                  <span className="text-nv-ink-subtle">·</span>
                  <span className="text-nv-positive">{tpl.totalSlots} mapped slots</span>
                  {isUtMasterclass && (
                    <>
                      <span className="text-nv-ink-subtle">·</span>
                      <span className="text-nv-accent">7-Lesson Deck</span>
                    </>
                  )}
                </div>
              </div>

              <div className="mt-3 pt-2.5 border-t border-nv-border flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onSelectTemplate(tpl.id);
                    onOpenFineTuner(tpl.id);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-nv-surface-2 hover:bg-nv-surface-hover text-nv-ink text-[11px] font-medium whitespace-nowrap cursor-pointer"
                >
                  <Sliders className="w-3 h-3 text-nv-positive" />
                  Inspect &amp; Fine-Tune
                </button>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={exportingMasterId === tpl.id}
                    onClick={() => void handleDownloadBlankMaster(tpl)}
                    title="Download Blank Master PDF Template with [ ] brackets"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-nv-border hover:border-nv-border-strong text-nv-ink-muted hover:text-nv-ink text-[11px] whitespace-nowrap cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    PDF
                  </button>
                  {!tpl.isSeedTemplate && (
                    <button
                      type="button"
                      onClick={() => void onDeleteTemplate(tpl.id)}
                      title="Delete uploaded custom template"
                      className="p-1 rounded border border-nv-border hover:border-nv-negative/50 text-nv-ink-muted hover:text-nv-negative cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
