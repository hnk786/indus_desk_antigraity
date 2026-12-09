import type {
  CustomPdfTemplate,
  PdfTemplatePageData,
  PublishingDay,
  StockRecord,
  TemplateBadge,
} from '../types/market';
import {
  base64ToUint8,
  buildMasterTemplatePdfBytes,
  computeContrastingTextHex,
  detectBracketTokensInTextItems,
  exportFilledCarouselPdf,
  getDayScheduleConfig,
  getTemplateMasterAssetUrl,
  medianRgbColor,
  splitPdfIntoPageChunks,
  type PdfJsTextItemLike,
} from './pdfTemplateEngine';

let pdfjsReadyPromise: Promise<typeof import('pdfjs-dist')> | null = null;
const masterPdfBytesCache = new Map<string, Uint8Array>();
const masterPdfInflight = new Map<string, Promise<Uint8Array | null>>();

/**
 * Fetches and caches the raw bytes of any bundled official master PDF template
 * from `/assets/aistudio/*.pdf` so previews, fine-tuning, and exports use the exact pixel-for-pixel artwork.
 */
export async function fetchMasterTemplatePdfBytes(
  template: Pick<CustomPdfTemplate, 'id' | 'fileName' | 'badge' | 'isSeedTemplate'>
): Promise<Uint8Array | null> {
  const url = getTemplateMasterAssetUrl(template);
  if (!url) return null;

  const cached = masterPdfBytesCache.get(url);
  if (cached && cached.byteLength > 100) return cached;

  const inflight = masterPdfInflight.get(url);
  if (inflight) return inflight;

  const promise = (async () => {
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const buf = await res.arrayBuffer();
      const bytes = new Uint8Array(buf);
      if (bytes.byteLength > 100) {
        masterPdfBytesCache.set(url, bytes);
        return bytes;
      }
      return null;
    } catch {
      return null;
    } finally {
      masterPdfInflight.delete(url);
    }
  })();

  masterPdfInflight.set(url, promise);
  return promise;
}

/**
 * Resolves the authoritative PDF bytes for any template:
 * 1. Session-uploaded raw bytes (`rawPdfBytes`)
 * 2. Official bundled master PDF asset (`/assets/aistudio/*.pdf`)
 * 3. Returns undefined so callers can fall back to `pagePdfBase64` or synthesized PDF
 */
export async function resolveEffectiveTemplatePdfBytes(
  template: CustomPdfTemplate,
  rawPdfBytes?: Uint8Array
): Promise<Uint8Array | undefined> {
  if (rawPdfBytes && rawPdfBytes.byteLength > 100) {
    return rawPdfBytes;
  }
  const bundled = await fetchMasterTemplatePdfBytes(template);
  if (bundled && bundled.byteLength > 100) {
    return bundled;
  }
  return undefined;
}

async function getPdfJs() {
  if (!pdfjsReadyPromise) {
    pdfjsReadyPromise = import('pdfjs-dist').then((pdfjs) => {
      if (pdfjs.GlobalWorkerOptions && !pdfjs.GlobalWorkerOptions.workerSrc) {
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          'pdfjs-dist/build/pdf.worker.min.mjs',
          import.meta.url
        ).toString();
      }
      return pdfjs;
    });
  }
  return pdfjsReadyPromise;
}

/**
 * Samples 12 perimeter pixels around a detected bracket slot's bounding box on the rendered
 * pdfjs canvas to infer the exact underlying Background Mask Hex (e.g. #FAF9F6, #7C1D38, #15803D, #0A1628).
 */
function sampleMaskBgHexFromCanvas(
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  pageHeightPt: number,
  scale: number,
  slot: { x: number; y: number; width: number; height: number }
): string {
  const cx = Math.round(slot.x * scale);
  const cyTop = Math.round((pageHeightPt - slot.y - slot.height) * scale);
  const cw = Math.max(8, Math.round(slot.width * scale));
  const ch = Math.max(8, Math.round(slot.height * scale));

  const offset = 3;
  const coords: Array<[number, number]> = [
    [cx - offset, cyTop - offset],
    [cx + Math.round(cw * 0.25), cyTop - offset],
    [cx + Math.round(cw * 0.5), cyTop - offset],
    [cx + Math.round(cw * 0.75), cyTop - offset],
    [cx + cw + offset, cyTop - offset],
    [cx - offset, cyTop + Math.round(ch * 0.5)],
    [cx + cw + offset, cyTop + Math.round(ch * 0.5)],
    [cx - offset, cyTop + ch + offset],
    [cx + Math.round(cw * 0.25), cyTop + ch + offset],
    [cx + Math.round(cw * 0.5), cyTop + ch + offset],
    [cx + Math.round(cw * 0.75), cyTop + ch + offset],
    [cx + cw + offset, cyTop + ch + offset],
  ];

  const samples: Array<[number, number, number]> = [];
  for (const [px, py] of coords) {
    const safeX = Math.max(0, Math.min(canvasWidth - 1, px));
    const safeY = Math.max(0, Math.min(canvasHeight - 1, py));
    const data = ctx.getImageData(safeX, safeY, 1, 1).data;
    if (data[3] > 20) {
      samples.push([data[0], data[1], data[2]]);
    }
  }
  return medianRgbColor(samples);
}

/**
 * Parses a flat uploaded multi-page PDF using pdfjs-dist `page.getTextContent()` + offscreen canvas
 * pixel sampling and splits page bytes via pdf-lib so each page stores cleanly under 1 MiB in Firestore.
 * If an uploaded flat PDF is rasterized (0 text items) and matches a known series blueprint, it automatically
 * hydrates the coordinate map and samples live background mask hexes from the rendered canvas.
 */
export async function scanUploadedPdfTemplate(
  file: File,
  options: {
    badge: TemplateBadge;
    dayOfWeek: PublishingDay;
    seriesTitle?: string;
    brandPresetId?: string;
    fallbackBlueprint?: CustomPdfTemplate;
  }
): Promise<{
  template: CustomPdfTemplate;
  rawPdfBytes: Uint8Array;
  pagePreviewUrls: string[];
}> {
  const arrayBuffer = await file.arrayBuffer();
  const rawPdfBytes = new Uint8Array(arrayBuffer);

  // Split pages into individual < 1 MiB single-page PDF chunks via pdf-lib
  const splitChunks = await splitPdfIntoPageChunks(rawPdfBytes);

  // Parse text coordinates & sample underlying background masks via pdfjs-dist
  const pdfjs = await getPdfJs();
  const loadingTask = pdfjs.getDocument({ data: rawPdfBytes.slice() });
  const pdfDoc = await loadingTask.promise;

  const schedule = getDayScheduleConfig(options.dayOfWeek);
  const pages: PdfTemplatePageData[] = [];
  const pagePreviewUrls: string[] = [];

  for (let i = 0; i < pdfDoc.numPages; i++) {
    const page = await pdfDoc.getPage(i + 1);
    const viewport1x = page.getViewport({ scale: 1 });
    const renderScale = 1.4;
    const viewport = page.getViewport({ scale: renderScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    if (ctx) {
      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      pagePreviewUrls.push(canvas.toDataURL('image/png'));
    } else {
      pagePreviewUrls.push('');
    }

    const textContent = await page.getTextContent();
    const rawItems: PdfJsTextItemLike[] = [];
    for (const item of textContent.items) {
      if ('str' in item && typeof item.str === 'string') {
        rawItems.push({
          str: item.str,
          transform: item.transform as number[],
          width: item.width,
          height: item.height,
          fontName: item.fontName,
        });
      }
    }

    let detectedSlots = detectBracketTokensInTextItems(
      rawItems,
      viewport1x.width,
      viewport1x.height,
      i
    ).map((slot) => {
      if (!ctx) return slot;
      const sampledBg = sampleMaskBgHexFromCanvas(
        ctx,
        canvas.width,
        canvas.height,
        viewport1x.height,
        renderScale,
        slot
      );
      return {
        ...slot,
        maskBgHex: sampledBg,
        textColorHex: computeContrastingTextHex(sampledBg),
      };
    });

    // Flat rasterized PDFs (e.g., Canva/Figma flattened exports) have 0 selectable text operators:
    // inherit matching blueprint coordinates & auto-sample exact mask colors if available.
    const blueprintPage = options.fallbackBlueprint?.pages[i];
    if (
      detectedSlots.length === 0 &&
      blueprintPage &&
      Math.abs(blueprintPage.width - viewport1x.width) < 12 &&
      Math.abs(blueprintPage.height - viewport1x.height) < 12
    ) {
      detectedSlots = blueprintPage.slots.map((slot) => {
        if (!ctx) return { ...slot };
        const sampledBg = sampleMaskBgHexFromCanvas(
          ctx,
          canvas.width,
          canvas.height,
          viewport1x.height,
          renderScale,
          slot
        );
        return {
          ...slot,
          maskBgHex: slot.maskBgHex || sampledBg,
        };
      });
    }

    // Respect Firestore 1 MiB ceiling cleanly: cap per-page embedded base64 at 720 KB
    const chunk = splitChunks[i];
    const safePageBase64 =
      chunk && chunk.pagePdfBase64.length <= 720_000 ? chunk.pagePdfBase64 : '';

    pages.push({
      pageIndex: i,
      width: Math.round(viewport1x.width * 10) / 10,
      height: Math.round(viewport1x.height * 10) / 10,
      pagePdfBase64: safePageBase64,
      slideTitle: blueprintPage?.slideTitle || `Slide ${i + 1}`,
      slots: detectedSlots,
    });
  }

  const nowIso = new Date().toISOString();
  const cleanName = file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim();
  const totalSlots = pages.reduce((acc, p) => acc + p.slots.length, 0);

  const template: CustomPdfTemplate = {
    id: `tpl_${options.badge.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now()}`,
    name: cleanName || `${options.badge} Master Template`,
    fileName: file.name.slice(0, 120),
    badge: options.badge,
    dayOfWeek: options.dayOfWeek,
    seriesTitle: options.seriesTitle || schedule.seriesTitle,
    brandPresetId: options.brandPresetId || schedule.brandPresetId,
    pageCount: pages.length,
    pageWidth: pages[0]?.width ?? 777.6,
    pageHeight: pages[0]?.height ?? 972,
    totalSlots,
    pages,
    isSeedTemplate: false,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
  };

  return { template, rawPdfBytes, pagePreviewUrls };
}

/**
 * Renders a single PDF page (from PDF bytes or base64 chunk) onto a crisp PNG data URL via pdfjs-dist.
 */
export async function renderPdfBytesPageToPng(
  pdfBytes: Uint8Array,
  pageIndex = 0,
  scale = 1.6
): Promise<string> {
  const pdfjs = await getPdfJs();
  const loadingTask = pdfjs.getDocument({ data: pdfBytes.slice() });
  const pdfDoc = await loadingTask.promise;
  const safePageNum = Math.max(1, Math.min(pdfDoc.numPages, pageIndex + 1));
  const page = await pdfDoc.getPage(safePageNum);
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  await page.render({ canvasContext: ctx, viewport, canvas }).promise;
  return canvas.toDataURL('image/png');
}

/**
 * Renders a template slide preview (from session raw bytes, saved pagePdfBase64, bundled official master PDF, or synthesized master PDF).
 */
export async function renderTemplateSlidePreviewPng(
  template: CustomPdfTemplate,
  pageIndex: number,
  rawPdfBytes?: Uint8Array,
  scale = 1.15
): Promise<string> {
  const pageMeta = template.pages[pageIndex];
  if (rawPdfBytes && rawPdfBytes.byteLength > 100) {
    return renderPdfBytesPageToPng(rawPdfBytes, pageIndex, scale);
  }
  if (pageMeta?.pagePdfBase64 && pageMeta.pagePdfBase64.length > 40) {
    return renderPdfBytesPageToPng(base64ToUint8(pageMeta.pagePdfBase64), 0, scale);
  }
  const bundledBytes = await fetchMasterTemplatePdfBytes(template);
  if (bundledBytes && bundledBytes.byteLength > 100) {
    return renderPdfBytesPageToPng(bundledBytes, pageIndex, scale);
  }
  const masterBytes = await buildMasterTemplatePdfBytes(template);
  return renderPdfBytesPageToPng(masterBytes, pageIndex, scale);
}

/**
 * Renders a filled slide directly through pdf-lib -> pdfjs-dist at crisp 2x DPI and returns PNG data URL.
 */
export async function exportFilledSlidePngDataUrl(options: {
  template: CustomPdfTemplate;
  filledValues: Record<string, string>;
  pageIndex: number;
  originalPdfBytes?: Uint8Array;
  stock?: StockRecord;
  topic?: string;
}): Promise<string> {
  const effectiveBytes = await resolveEffectiveTemplatePdfBytes(
    options.template,
    options.originalPdfBytes
  );
  const filledBytes = await exportFilledCarouselPdf({
    template: options.template,
    filledValues: options.filledValues,
    originalPdfBytes: effectiveBytes,
    stock: options.stock,
    topic: options.topic,
  });
  return renderPdfBytesPageToPng(filledBytes, options.pageIndex, 2.0);
}

export function triggerBlobDownload(bytes: Uint8Array, fileName: string, mimeType: string): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function triggerDataUrlDownload(dataUrl: string, fileName: string): void {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
