import type {
  CustomPdfTemplate,
  DeskMetricKey,
  PdfFontFamily,
  PdfTemplatePageData,
  PdfTemplateSlot,
} from '../types/market.ts';
import { hydrateTemplatePageCount } from '../utils/pdfTemplateEngine.ts';

export const MASTER_W = 777.6;
export const MASTER_H = 972;
const SCALE = 0.72; // 1080x1350 px -> 777.6x972 pt

export interface PxSlotSpec {
  id: string;
  pxX: number;
  pxY: number;
  pxW: number;
  pxH: number;
  pxFont: number;
  rawToken: string;
  label: string;
  maskBgHex: string;
  textColorHex: string;
  bindingType?: 'METRIC' | 'AI_NARRATIVE' | 'STATIC';
  metricKey?: DeskMetricKey;
  staticValue?: string;
  fontFamily?: PdfFontFamily;
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
  maxChars?: number;
}

/**
 * Converts a 1080x1350 top-left pixel bounding box into a 777.6x972 bottom-left PDF point PdfTemplateSlot.
 */
export function pxSlot(pageIndex: number, spec: PxSlotSpec): PdfTemplateSlot {
  const x = Math.round(spec.pxX * SCALE * 10) / 10;
  const width = Math.round(spec.pxW * SCALE * 10) / 10;
  const height = Math.round(spec.pxH * SCALE * 10) / 10;
  const y = Math.round((MASTER_H - (spec.pxY + spec.pxH) * SCALE) * 10) / 10;
  const fontSize = Math.round(spec.pxFont * SCALE * 10) / 10;
  return {
    id: spec.id,
    pageIndex,
    rawToken: spec.rawToken,
    label: spec.label,
    x,
    y,
    width,
    height,
    fontSize,
    fontFamily: spec.fontFamily ?? 'Helvetica',
    bold: spec.bold ?? false,
    align: spec.align ?? 'left',
    maskBgHex: spec.maskBgHex,
    textColorHex: spec.textColorHex,
    bindingType: spec.bindingType ?? 'AI_NARRATIVE',
    metricKey: spec.metricKey,
    staticValue: spec.staticValue,
    maxChars: spec.maxChars ?? 80,
  };
}

export function mkPage(
  pageIndex: number,
  slideTitle: string,
  bgHintHex: string,
  specs: PxSlotSpec[]
): PdfTemplatePageData {
  return {
    pageIndex,
    width: MASTER_W,
    height: MASTER_H,
    pagePdfBase64: '',
    bgHintHex,
    slideTitle,
    slots: specs.map((s) => pxSlot(pageIndex, s)),
  };
}

/**
 * Monday — HH | Headline to Holdings (8 pages, exact match to headline_to_holdings_carousel_620d40ab.pdf)
 */
export function buildHhMasterTemplate(syncedAtIso: string): CustomPdfTemplate {
  const BG = '#F7F8FA';
  const CARD = '#FFFFFF';
  const NAVY = '#0B1731';
  const CALLOUT = '#EDF1FA';
  const BLUE_PILL = '#E8F0FE';
  const BLUE_TXT = '#1D4ED8';
  const GREEN_BG = '#E6F7EE';
  const GREEN_TXT = '#15803D';
  const RED_BG = '#FEE2E2';
  const RED_TXT = '#B91C1C';
  const INK = '#0F172A';
  const MUTED = '#475569';

  const pages: PdfTemplatePageData[] = [
    // Slide 1: Cover — Transmission Map
    mkPage(0, 'COVER · TRANSMISSION MAP', BG, [
      { id: 'hh_p1_date', pxX: 870, pxY: 56, pxW: 170, pxH: 26, pxFont: 16, rawToken: '[DD MMM YYYY]', label: 'Edition Date', maskBgHex: NAVY, textColorHex: '#94A3B8', bindingType: 'METRIC', metricKey: 'asOfDate', fontFamily: 'Courier', align: 'right', maxChars: 20 },
      { id: 'hh_p1_theme', pxX: 156, pxY: 144, pxW: 344, pxH: 32, pxFont: 16, rawToken: '[THEME: RATES / FX / CRUDE / FLOWS]', label: 'Macro Theme Pill', maskBgHex: BLUE_PILL, textColorHex: BLUE_TXT, bold: true, maxChars: 34 },
      { id: 'hh_p1_event', pxX: 46, pxY: 228, pxW: 970, pxH: 256, pxFont: 64, rawToken: '[EVENT]: WHAT IT MEANS FOR YOUR HOLDINGS', label: 'Cover Main Headline', maskBgHex: BG, textColorHex: INK, fontFamily: 'Times', bold: true, maxChars: 64 },
      { id: 'hh_p1_sub', pxX: 46, pxY: 492, pxW: 960, pxH: 52, pxFont: 21, rawToken: '[One-sentence summary of what moved and why it matters.]', label: 'Cover One-Line Summary', maskBgHex: BG, textColorHex: MUTED, maxChars: 92 },
      { id: 'hh_p1_hl', pxX: 92, pxY: 682, pxW: 920, pxH: 36, pxFont: 21, rawToken: '[What happened, in one line]', label: 'Step 1 · The Headline', maskBgHex: BG, textColorHex: MUTED, maxChars: 84 },
      { id: 'hh_p1_sec_up1', pxX: 122, pxY: 938, pxW: 102, pxH: 28, pxFont: 16, rawToken: '[SECTOR]', label: 'Beneficiary Sector 1', maskBgHex: GREEN_BG, textColorHex: GREEN_TXT, bold: true, maxChars: 14 },
      { id: 'hh_p1_sec_up2', pxX: 268, pxY: 938, pxW: 102, pxH: 28, pxFont: 16, rawToken: '[SECTOR]', label: 'Beneficiary Sector 2', maskBgHex: GREEN_BG, textColorHex: GREEN_TXT, bold: true, maxChars: 14 },
      { id: 'hh_p1_sec_dn1', pxX: 414, pxY: 938, pxW: 102, pxH: 28, pxFont: 16, rawToken: '[SECTOR]', label: 'Hurt Sector 1', maskBgHex: RED_BG, textColorHex: RED_TXT, bold: true, maxChars: 14 },
      { id: 'hh_p1_sec_dn2', pxX: 556, pxY: 938, pxW: 102, pxH: 28, pxFont: 16, rawToken: '[SECTOR]', label: 'Hurt Sector 2', maskBgHex: RED_BG, textColorHex: RED_TXT, bold: true, maxChars: 14 },
      { id: 'hh_p1_t1', pxX: 98, pxY: 1064, pxW: 108, pxH: 28, pxFont: 16, rawToken: '[TICKER]', label: 'Watch Ticker 1', maskBgHex: BLUE_PILL, textColorHex: BLUE_TXT, bindingType: 'METRIC', metricKey: 'ticker', fontFamily: 'Courier', bold: true, align: 'center', maxChars: 14 },
      { id: 'hh_p1_t2', pxX: 220, pxY: 1064, pxW: 108, pxH: 28, pxFont: 16, rawToken: '[TICKER]', label: 'Watch Ticker 2', maskBgHex: BLUE_PILL, textColorHex: BLUE_TXT, bindingType: 'METRIC', metricKey: 'peerA', fontFamily: 'Courier', bold: true, align: 'center', maxChars: 14 },
      { id: 'hh_p1_t3', pxX: 342, pxY: 1064, pxW: 108, pxH: 28, pxFont: 16, rawToken: '[TICKER]', label: 'Watch Ticker 3', maskBgHex: BLUE_PILL, textColorHex: BLUE_TXT, bindingType: 'METRIC', metricKey: 'peerB', fontFamily: 'Courier', bold: true, align: 'center', maxChars: 14 },
      { id: 'hh_p1_flip', pxX: 72, pxY: 1188, pxW: 940, pxH: 34, pxFont: 20, rawToken: '[One data point or event that would flip the read]', label: 'What Would Change The View', maskBgHex: CALLOUT, textColorHex: INK, maxChars: 86 },
    ]),
    // Slide 2: What Actually Happened
    mkPage(1, 'WHAT ACTUALLY HAPPENED', BG, [
      { id: 'hh_p2_d1', pxX: 78, pxY: 360, pxW: 106, pxH: 28, pxFont: 16, rawToken: '[DD MMM]', label: 'Fact 1 Date', maskBgHex: '#1D4ED8', textColorHex: '#FFFFFF', fontFamily: 'Courier', bold: true, align: 'center', maxChars: 12 },
      { id: 'hh_p2_f1', pxX: 72, pxY: 412, pxW: 940, pxH: 38, pxFont: 23, rawToken: '[What happened: one plain-English line]', label: 'Fact 1 Headline', maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 76 },
      { id: 'hh_p2_s1', pxX: 142, pxY: 454, pxW: 760, pxH: 28, pxFont: 17, rawToken: '[RBI / MoSPI / Fed / exchange data]', label: 'Fact 1 Source', maskBgHex: CARD, textColorHex: MUTED, maxChars: 58 },
      { id: 'hh_p2_d2', pxX: 78, pxY: 548, pxW: 106, pxH: 28, pxFont: 16, rawToken: '[DD MMM]', label: 'Fact 2 Date', maskBgHex: '#1D4ED8', textColorHex: '#FFFFFF', fontFamily: 'Courier', bold: true, align: 'center', maxChars: 12 },
      { id: 'hh_p2_f2', pxX: 72, pxY: 600, pxW: 940, pxH: 38, pxFont: 23, rawToken: '[What happened: one plain-English line]', label: 'Fact 2 Headline', maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 76 },
      { id: 'hh_p2_s2', pxX: 142, pxY: 642, pxW: 760, pxH: 28, pxFont: 17, rawToken: '[RBI / MoSPI / Fed / exchange data]', label: 'Fact 2 Source', maskBgHex: CARD, textColorHex: MUTED, maxChars: 58 },
      { id: 'hh_p2_d3', pxX: 78, pxY: 736, pxW: 106, pxH: 28, pxFont: 16, rawToken: '[DD MMM]', label: 'Fact 3 Date', maskBgHex: '#1D4ED8', textColorHex: '#FFFFFF', fontFamily: 'Courier', bold: true, align: 'center', maxChars: 12 },
      { id: 'hh_p2_f3', pxX: 72, pxY: 788, pxW: 940, pxH: 38, pxFont: 23, rawToken: '[What happened: one plain-English line]', label: 'Fact 3 Headline', maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 76 },
      { id: 'hh_p2_s3', pxX: 142, pxY: 830, pxW: 760, pxH: 28, pxFont: 17, rawToken: '[RBI / MoSPI / Fed / exchange data]', label: 'Fact 3 Source', maskBgHex: CARD, textColorHex: MUTED, maxChars: 58 },
      { id: 'hh_p2_m1_lbl', pxX: 68, pxY: 966, pxW: 270, pxH: 26, pxFont: 15, rawToken: '[METRIC 1]', label: 'Number 1 Label', maskBgHex: CALLOUT, textColorHex: MUTED, fontFamily: 'Courier', bold: true, maxChars: 24 },
      { id: 'hh_p2_m1_val', pxX: 68, pxY: 1020, pxW: 280, pxH: 60, pxFont: 38, rawToken: '[ ]', label: 'Number 1 Value', maskBgHex: CALLOUT, textColorHex: INK, bindingType: 'METRIC', metricKey: 'usdInr', fontFamily: 'Courier', bold: true, maxChars: 18 },
      { id: 'hh_p2_m2_lbl', pxX: 404, pxY: 966, pxW: 270, pxH: 26, pxFont: 15, rawToken: '[METRIC 2]', label: 'Number 2 Label', maskBgHex: CALLOUT, textColorHex: MUTED, fontFamily: 'Courier', bold: true, maxChars: 24 },
      { id: 'hh_p2_m2_val', pxX: 404, pxY: 1020, pxW: 280, pxH: 60, pxFont: 38, rawToken: '[ ]', label: 'Number 2 Value', maskBgHex: CALLOUT, textColorHex: INK, bindingType: 'METRIC', metricKey: 'brentCrude', fontFamily: 'Courier', bold: true, maxChars: 18 },
      { id: 'hh_p2_m3_lbl', pxX: 738, pxY: 966, pxW: 270, pxH: 26, pxFont: 15, rawToken: '[METRIC 3]', label: 'Number 3 Label', maskBgHex: CALLOUT, textColorHex: MUTED, fontFamily: 'Courier', bold: true, maxChars: 24 },
      { id: 'hh_p2_m3_val', pxX: 738, pxY: 1020, pxW: 280, pxH: 60, pxFont: 32, rawToken: '[ ]', label: 'Number 3 Value', maskBgHex: CALLOUT, textColorHex: INK, bindingType: 'METRIC', metricKey: 'fiiNet', fontFamily: 'Courier', bold: true, maxChars: 20 },
    ]),
    // Slide 3: From News to Your P&L (4 Hops)
    mkPage(2, 'FROM NEWS TO YOUR P&L', BG, [
      { id: 'hh_p3_h1', pxX: 74, pxY: 400, pxW: 930, pxH: 36, pxFont: 22, rawToken: '[Event in one line]', label: 'Hop 1 · The News', maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 74 },
      { id: 'hh_p3_w1', pxX: 130, pxY: 442, pxW: 874, pxH: 30, pxFont: 18, rawToken: '[one-line mechanism]', label: 'Hop 1 Mechanism', maskBgHex: CARD, textColorHex: MUTED, maxChars: 78 },
      { id: 'hh_p3_h2', pxX: 74, pxY: 626, pxW: 930, pxH: 36, pxFont: 22, rawToken: '[Rates / INR / crude / FII flows moves by ...]', label: 'Hop 2 · Macro Variable', maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 74 },
      { id: 'hh_p3_w2', pxX: 130, pxY: 668, pxW: 874, pxH: 30, pxFont: 18, rawToken: '[one-line mechanism]', label: 'Hop 2 Mechanism', maskBgHex: CARD, textColorHex: MUTED, maxChars: 78 },
      { id: 'hh_p3_h3', pxX: 74, pxY: 856, pxW: 930, pxH: 36, pxFont: 22, rawToken: '[Bond yields / sector indices react ...]', label: 'Hop 3 · Market Price', maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 74 },
      { id: 'hh_p3_w3', pxX: 130, pxY: 898, pxW: 874, pxH: 30, pxFont: 18, rawToken: '[one-line mechanism]', label: 'Hop 3 Mechanism', maskBgHex: CARD, textColorHex: MUTED, maxChars: 78 },
      { id: 'hh_p3_h4', pxX: 74, pxY: 1084, pxW: 930, pxH: 36, pxFont: 22, rawToken: '[Which line item changes: revenue, margin, interest cost]', label: 'Hop 4 · Company P&L', maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 74 },
      { id: 'hh_p3_w4', pxX: 130, pxY: 1126, pxW: 874, pxH: 30, pxFont: 18, rawToken: '[one-line mechanism]', label: 'Hop 4 Mechanism', maskBgHex: CARD, textColorHex: MUTED, maxChars: 78 },
    ]),
    // Slide 4: Who Wins, Who Loses (4 Benefit + 4 Hurt cards = 32 slots <= 40)
    mkPage(3, 'WHO WINS, WHO LOSES', BG, [
      ...[0, 1, 2, 3].flatMap((idx) => {
        const top = 408 + idx * 200;
        const n = idx + 1;
        return [
          { id: `hh_p4_b${n}_sec`, pxX: 70, pxY: top + 24, pxW: 290, pxH: 34, pxFont: 24, rawToken: '[SECTOR]', label: `Benefit ${n} Sector`, maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 22 } as PxSlotSpec,
          { id: `hh_p4_b${n}_ret`, pxX: 402, pxY: top + 24, pxW: 100, pxH: 30, pxFont: 16, rawToken: '[ ]% 1M', label: `Benefit ${n} 1M %`, maskBgHex: GREEN_BG, textColorHex: GREEN_TXT, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 12 } as PxSlotSpec,
          { id: `hh_p4_b${n}_why`, pxX: 70, pxY: top + 72, pxW: 430, pxH: 60, pxFont: 18, rawToken: '[Why this sector gains or loses, in one line]', label: `Benefit ${n} Reason`, maskBgHex: CARD, textColorHex: MUTED, maxChars: 72 } as PxSlotSpec,
          { id: `hh_p4_b${n}_tk`, pxX: 142, pxY: top + 144, pxW: 340, pxH: 26, pxFont: 16, rawToken: '[ticker]', label: `Benefit ${n} Watch`, maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 28 } as PxSlotSpec,
          { id: `hh_p4_h${n}_sec`, pxX: 576, pxY: top + 24, pxW: 290, pxH: 34, pxFont: 24, rawToken: '[SECTOR]', label: `Hurt ${n} Sector`, maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 22 } as PxSlotSpec,
          { id: `hh_p4_h${n}_ret`, pxX: 908, pxY: top + 24, pxW: 100, pxH: 30, pxFont: 16, rawToken: '[ ]% 1M', label: `Hurt ${n} 1M %`, maskBgHex: RED_BG, textColorHex: RED_TXT, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 12 } as PxSlotSpec,
          { id: `hh_p4_h${n}_why`, pxX: 576, pxY: top + 72, pxW: 430, pxH: 60, pxFont: 18, rawToken: '[Why this sector gains or loses, in one line]', label: `Hurt ${n} Reason`, maskBgHex: CARD, textColorHex: MUTED, maxChars: 72 } as PxSlotSpec,
          { id: `hh_p4_h${n}_tk`, pxX: 648, pxY: top + 144, pxW: 340, pxH: 26, pxFont: 16, rawToken: '[ticker]', label: `Hurt ${n} Watch`, maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 28 } as PxSlotSpec,
        ];
      }),
    ]),
    // Slide 5: Check Your Holdings (6 rows x 4 fields = 24 slots)
    mkPage(4, 'CHECK YOUR HOLDINGS', BG, [
      ...[0, 1, 2, 3, 4, 5].flatMap((idx) => {
        const top = 382 + idx * 124;
        const rowBg = idx % 2 === 0 ? CARD : '#F9FAFC';
        const n = idx + 1;
        return [
          { id: `hh_p5_r${n}_tk`, pxX: 60, pxY: top + 22, pxW: 290, pxH: 32, pxFont: 21, rawToken: '[TICKER]', label: `Row ${n} Ticker`, maskBgHex: rowBg, textColorHex: BLUE_TXT, fontFamily: 'Courier', bold: true, maxChars: 18 } as PxSlotSpec,
          { id: `hh_p5_r${n}_co`, pxX: 60, pxY: top + 64, pxW: 290, pxH: 26, pxFont: 17, rawToken: '[Company]', label: `Row ${n} Company`, maskBgHex: rowBg, textColorHex: MUTED, maxChars: 28 } as PxSlotSpec,
          { id: `hh_p5_r${n}_exp`, pxX: 410, pxY: top + 40, pxW: 250, pxH: 34, pxFont: 19, rawToken: '[% revenue / cost]', label: `Row ${n} Exposure`, maskBgHex: rowBg, textColorHex: INK, maxChars: 28 } as PxSlotSpec,
          { id: `hh_p5_r${n}_chk`, pxX: 848, pxY: top + 40, pxW: 176, pxH: 34, pxFont: 18, rawToken: '[Metric]', label: `Row ${n} Check This`, maskBgHex: rowBg, textColorHex: INK, bold: true, maxChars: 24 } as PxSlotSpec,
        ];
      }),
    ]),
    // Slide 6: Has This Happened Before? (Then vs Now)
    mkPage(5, 'HAS THIS HAPPENED BEFORE?', BG, [
      { id: 'hh_p6_then_dt', pxX: 334, pxY: 348, pxW: 172, pxH: 30, pxFont: 17, rawToken: '[Month YYYY]', label: 'Then Period', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'right', maxChars: 16 },
      { id: 'hh_p6_then_trig', pxX: 70, pxY: 468, pxW: 420, pxH: 44, pxFont: 24, rawToken: '[ ]', label: 'Then Trigger', maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 34 },
      { id: 'hh_p6_then_nfy', pxX: 70, pxY: 590, pxW: 420, pxH: 44, pxFont: 28, rawToken: '[ ]%', label: 'Then Nifty +3M %', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 22 },
      { id: 'hh_p6_then_sec', pxX: 70, pxY: 716, pxW: 420, pxH: 44, pxFont: 24, rawToken: '[ ]', label: 'Then Leading Sector', maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 28 },
      { id: 'hh_p6_then_fx', pxX: 70, pxY: 840, pxW: 420, pxH: 44, pxFont: 24, rawToken: '[ ]', label: 'Then INR / Yields', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 28 },
      { id: 'hh_p6_now_dt', pxX: 840, pxY: 348, pxW: 172, pxH: 30, pxFont: 17, rawToken: '[Month YYYY]', label: 'Now Period', maskBgHex: NAVY, textColorHex: '#CBD5E1', fontFamily: 'Courier', bold: true, align: 'right', maxChars: 16 },
      { id: 'hh_p6_now_trig', pxX: 576, pxY: 468, pxW: 420, pxH: 44, pxFont: 24, rawToken: '[ ]', label: 'Now Trigger', maskBgHex: NAVY, textColorHex: '#FFFFFF', bold: true, maxChars: 34 },
      { id: 'hh_p6_now_nfy', pxX: 576, pxY: 590, pxW: 420, pxH: 44, pxFont: 28, rawToken: '[ ]%', label: 'Now Nifty Implied', maskBgHex: NAVY, textColorHex: '#FFFFFF', fontFamily: 'Courier', bold: true, maxChars: 22 },
      { id: 'hh_p6_now_sec', pxX: 576, pxY: 716, pxW: 420, pxH: 44, pxFont: 24, rawToken: '[ ]', label: 'Now Leading Sector', maskBgHex: NAVY, textColorHex: '#FFFFFF', bold: true, maxChars: 28 },
      { id: 'hh_p6_now_fx', pxX: 576, pxY: 840, pxW: 420, pxH: 44, pxFont: 24, rawToken: '[ ]', label: 'Now INR / Yields', maskBgHex: NAVY, textColorHex: '#FFFFFF', fontFamily: 'Courier', bold: true, maxChars: 28 },
      { id: 'hh_p6_diff', pxX: 68, pxY: 1068, pxW: 944, pxH: 88, pxFont: 22, rawToken: '[One or two lines: starting valuations, flows, policy room. The reason the analogy may fail.]', label: 'What Is Different This Time', maskBgHex: CALLOUT, textColorHex: INK, maxChars: 135 },
    ]),
    // Slide 7: What Would Change The View (3 trigger cards)
    mkPage(6, 'WHAT WOULD CHANGE THE VIEW', BG, [
      ...[0, 1, 2].flatMap((idx) => {
        const top = 324 + idx * 290;
        const n = idx + 1;
        return [
          { id: `hh_p7_t${n}_name`, pxX: 148, pxY: top + 38, pxW: 860, pxH: 42, pxFont: 25, rawToken: '[Trigger: data point or event]', label: `Trigger ${n} Event`, maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 64 } as PxSlotSpec,
          { id: `hh_p7_t${n}_thr`, pxX: 214, pxY: top + 114, pxW: 780, pxH: 30, pxFont: 19, rawToken: '[ ]', label: `Trigger ${n} Threshold`, maskBgHex: CARD, textColorHex: BLUE_TXT, fontFamily: 'Courier', bold: true, maxChars: 52 } as PxSlotSpec,
          { id: `hh_p7_t${n}_flip`, pxX: 146, pxY: top + 162, pxW: 856, pxH: 32, pxFont: 19, rawToken: '[what flips in the transmission map]', label: `Trigger ${n} Transmission Flip`, maskBgHex: CARD, textColorHex: INK, maxChars: 72 } as PxSlotSpec,
          { id: `hh_p7_t${n}_dt`, pxX: 190, pxY: top + 208, pxW: 780, pxH: 28, pxFont: 17, rawToken: '[date, source]', label: `Trigger ${n} Next Print`, maskBgHex: CARD, textColorHex: MUTED, maxChars: 50 } as PxSlotSpec,
        ];
      }),
    ]),
    // Slide 8: The Takeaway
    mkPage(7, 'THE TAKEAWAY', BG, [
      { id: 'hh_p8_takeaway', pxX: 74, pxY: 310, pxW: 930, pxH: 150, pxFont: 36, rawToken: '[One-sentence takeaway: what the reader should do or understand differently now.]', label: 'Final Takeaway Statement', maskBgHex: NAVY, textColorHex: '#FFFFFF', fontFamily: 'Times', bold: true, maxChars: 115 },
    ]),
  ];

  return hydrateTemplatePageCount({
    id: 'tpl_hh_master',
    name: 'Headline to Holdings Master',
    fileName: 'headline_to_holdings_carousel_620d40ab.pdf',
    badge: 'HH',
    dayOfWeek: 'Monday',
    seriesTitle: 'Headline to Holdings',
    brandPresetId: 'indus_equity_desk',
    pageCount: pages.length,
    pageWidth: MASTER_W,
    pageHeight: MASTER_H,
    totalSlots: 0,
    isSeedTemplate: true,
    createdAtIso: syncedAtIso,
    updatedAtIso: syncedAtIso,
    pages,
  });
}

/**
 * Tuesday — BBB | Bull. Base. Bear. (10 pages, exact match to bull_base_bear_carousel_d083ce90.pdf)
 */
export function buildBbbMasterTemplate(syncedAtIso: string): CustomPdfTemplate {
  const BG = '#F7F6F2';
  const CARD = '#FFFFFF';
  const DARK = '#1A1D26';
  const BULL = '#1A874E';
  const BASE = '#787E8A';
  const BEAR = '#C82834';
  const BULL_BG = '#EAF9ED';
  const BASE_BG = '#EBECEF';
  const BEAR_BG = '#FDECEC';
  const INK = '#111827';
  const MUTED = '#4B5563';
  const ROW_ALT = '#F4F3EE';

  const pages: PdfTemplatePageData[] = [
    // Slide 1: Cover — 3 Scenarios
    mkPage(0, 'COVER · THREE CASES ONE FRAME', BG, [
      { id: 'bbb_p1_date', pxX: 874, pxY: 56, pxW: 166, pxH: 26, pxFont: 16, rawToken: '[DD MMM YYYY]', label: 'Edition Date', maskBgHex: DARK, textColorHex: '#9CA3AF', bindingType: 'METRIC', metricKey: 'asOfDate', fontFamily: 'Courier', align: 'right', maxChars: 20 },
      { id: 'bbb_p1_meta', pxX: 46, pxY: 146, pxW: 680, pxH: 30, pxFont: 19, rawToken: '[COMPANY] · [NSE: TICKER] · [SECTOR]', label: 'Company / Ticker / Sector Tag', maskBgHex: BG, textColorHex: MUTED, bold: true, maxChars: 64 },
      { id: 'bbb_p1_title', pxX: 46, pxY: 198, pxW: 970, pxH: 150, pxFont: 62, rawToken: '[COMPANY]: THREE CASES. ONE FRAME.', label: 'Cover Main Title', maskBgHex: BG, textColorHex: INK, fontFamily: 'Times', bold: true, maxChars: 52 },
      { id: 'bbb_p1_thesis', pxX: 46, pxY: 358, pxW: 970, pxH: 48, pxFont: 20, rawToken: '[One-sentence thesis: what the market is pricing vs what you see.]', label: 'Cover Thesis Line', maskBgHex: BG, textColorHex: MUTED, maxChars: 92 },
      { id: 'bbb_p1_bull_p', pxX: 218, pxY: 452, pxW: 136, pxH: 36, pxFont: 19, rawToken: '[ ]% prob.', label: 'Bull Probability', maskBgHex: BULL, textColorHex: '#FFFFFF', bold: true, align: 'right', maxChars: 14 },
      { id: 'bbb_p1_base_p', pxX: 554, pxY: 452, pxW: 136, pxH: 36, pxFont: 19, rawToken: '[ ]% prob.', label: 'Base Probability', maskBgHex: BASE, textColorHex: '#FFFFFF', bold: true, align: 'right', maxChars: 14 },
      { id: 'bbb_p1_bear_p', pxX: 890, pxY: 452, pxW: 136, pxH: 36, pxFont: 19, rawToken: '[ ]% prob.', label: 'Bear Probability', maskBgHex: BEAR, textColorHex: '#FFFFFF', bold: true, align: 'right', maxChars: 14 },
      { id: 'bbb_p1_bull_fv', pxX: 68, pxY: 578, pxW: 274, pxH: 60, pxFont: 42, rawToken: 'Rs [ ]', label: 'Bull Fair Value', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 16 },
      { id: 'bbb_p1_base_fv', pxX: 404, pxY: 578, pxW: 274, pxH: 60, pxFont: 42, rawToken: 'Rs [ ]', label: 'Base Fair Value', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 16 },
      { id: 'bbb_p1_bear_fv', pxX: 740, pxY: 578, pxW: 274, pxH: 60, pxFont: 42, rawToken: 'Rs [ ]', label: 'Bear Fair Value', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 16 },
      { id: 'bbb_p1_bull_up', pxX: 70, pxY: 660, pxW: 266, pxH: 36, pxFont: 18, rawToken: '[+/-]% vs price', label: 'Bull Upside %', maskBgHex: BULL_BG, textColorHex: BULL, bold: true, maxChars: 20 },
      { id: 'bbb_p1_base_up', pxX: 406, pxY: 660, pxW: 266, pxH: 36, pxFont: 18, rawToken: '[+/-]% vs price', label: 'Base Upside %', maskBgHex: BASE_BG, textColorHex: MUTED, bold: true, maxChars: 20 },
      { id: 'bbb_p1_bear_up', pxX: 742, pxY: 660, pxW: 266, pxH: 36, pxFont: 18, rawToken: '[+/-]% vs price', label: 'Bear Downside %', maskBgHex: BEAR_BG, textColorHex: BEAR, bold: true, maxChars: 20 },
      { id: 'bbb_p1_bull_a', pxX: 68, pxY: 766, pxW: 272, pxH: 76, pxFont: 17, rawToken: '> [Assumption 1] > [Assumption 2]', label: 'Bull Assumptions', maskBgHex: CARD, textColorHex: INK, maxChars: 68 },
      { id: 'bbb_p1_base_a', pxX: 404, pxY: 766, pxW: 272, pxH: 76, pxFont: 17, rawToken: '> [Assumption 1] > [Assumption 2]', label: 'Base Assumptions', maskBgHex: CARD, textColorHex: INK, maxChars: 68 },
      { id: 'bbb_p1_bear_a', pxX: 740, pxY: 766, pxW: 272, pxH: 76, pxFont: 17, rawToken: '> [Assumption 1] > [Assumption 2]', label: 'Bear Assumptions', maskBgHex: CARD, textColorHex: INK, maxChars: 68 },
      { id: 'bbb_p1_r_price', pxX: 646, pxY: 952, pxW: 200, pxH: 26, pxFont: 17, rawToken: 'PRICE Rs [ ]', label: 'Current Price Tag', maskBgHex: BG, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 22 },
      { id: 'bbb_p1_r_bear', pxX: 165, pxY: 1034, pxW: 190, pxH: 28, pxFont: 17, rawToken: 'BEAR Rs [ ]', label: 'Range Bear Label', maskBgHex: BG, textColorHex: BEAR, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 18 },
      { id: 'bbb_p1_r_base', pxX: 430, pxY: 1034, pxW: 190, pxH: 28, pxFont: 17, rawToken: 'BASE Rs [ ]', label: 'Range Base Label', maskBgHex: BG, textColorHex: MUTED, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 18 },
      { id: 'bbb_p1_r_bull', pxX: 730, pxY: 1034, pxW: 190, pxH: 28, pxFont: 17, rawToken: 'BULL Rs [ ]', label: 'Range Bull Label', maskBgHex: BG, textColorHex: BULL, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 18 },
      { id: 'bbb_p1_pwv', pxX: 590, pxY: 1106, pxW: 424, pxH: 44, pxFont: 24, rawToken: 'Rs [ ] vs PRICE Rs [ ]', label: 'Probability-Weighted Value', maskBgHex: DARK, textColorHex: '#FFFFFF', fontFamily: 'Courier', bold: true, align: 'right', maxChars: 34 },
    ]),
    // Slide 2: The Business and the Moat
    mkPage(1, 'THE BUSINESS AND THE MOAT', BG, [
      { id: 'bbb_p2_seg1', pxX: 46, pxY: 388, pxW: 196, pxH: 36, pxFont: 20, rawToken: '[Segment A]', label: 'Revenue Segment A', maskBgHex: BG, textColorHex: INK, bold: true, maxChars: 20 },
      { id: 'bbb_p2_seg1_p', pxX: 490, pxY: 390, pxW: 240, pxH: 32, pxFont: 19, rawToken: '[ ]% of revenue', label: 'Segment A Share', maskBgHex: BG, textColorHex: MUTED, maxChars: 24 },
      { id: 'bbb_p2_seg2', pxX: 46, pxY: 484, pxW: 196, pxH: 36, pxFont: 20, rawToken: '[Segment B]', label: 'Revenue Segment B', maskBgHex: BG, textColorHex: INK, bold: true, maxChars: 20 },
      { id: 'bbb_p2_seg2_p', pxX: 386, pxY: 486, pxW: 240, pxH: 32, pxFont: 19, rawToken: '[ ]% of revenue', label: 'Segment B Share', maskBgHex: BG, textColorHex: MUTED, maxChars: 24 },
      { id: 'bbb_p2_seg3', pxX: 46, pxY: 580, pxW: 196, pxH: 36, pxFont: 20, rawToken: '[Segment C]', label: 'Revenue Segment C', maskBgHex: BG, textColorHex: INK, bold: true, maxChars: 20 },
      { id: 'bbb_p2_seg3_p', pxX: 322, pxY: 582, pxW: 240, pxH: 32, pxFont: 19, rawToken: '[ ]% of revenue', label: 'Segment C Share', maskBgHex: BG, textColorHex: MUTED, maxChars: 24 },
      { id: 'bbb_p2_m1', pxX: 954, pxY: 730, pxW: 76, pxH: 32, pxFont: 18, rawToken: '[ ]/5', label: 'Brand Score', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'right', maxChars: 6 },
      { id: 'bbb_p2_m2', pxX: 954, pxY: 798, pxW: 76, pxH: 32, pxFont: 18, rawToken: '[ ]/5', label: 'Switching Cost Score', maskBgHex: BG, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'right', maxChars: 6 },
      { id: 'bbb_p2_m3', pxX: 954, pxY: 868, pxW: 76, pxH: 32, pxFont: 18, rawToken: '[ ]/5', label: 'Scale Advantage Score', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'right', maxChars: 6 },
      { id: 'bbb_p2_m4', pxX: 954, pxY: 938, pxW: 76, pxH: 32, pxFont: 18, rawToken: '[ ]/5', label: 'Network Effects Score', maskBgHex: BG, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'right', maxChars: 6 },
      { id: 'bbb_p2_m5', pxX: 954, pxY: 1008, pxW: 76, pxH: 32, pxFont: 18, rawToken: '[ ]/5', label: 'Regulatory Licence Score', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'right', maxChars: 6 },
      { id: 'bbb_p2_k1', pxX: 66, pxY: 1184, pxW: 204, pxH: 52, pxFont: 38, rawToken: '[ ]%', label: 'Rev CAGR 5Y', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 10 },
      { id: 'bbb_p2_k2', pxX: 318, pxY: 1184, pxW: 204, pxH: 52, pxFont: 38, rawToken: '[ ]%', label: 'EBITDA Margin', maskBgHex: CARD, textColorHex: INK, bindingType: 'METRIC', metricKey: 'opmPct', fontFamily: 'Courier', bold: true, maxChars: 10 },
      { id: 'bbb_p2_k3', pxX: 570, pxY: 1184, pxW: 204, pxH: 52, pxFont: 38, rawToken: '[ ]%', label: 'ROCE %', maskBgHex: CARD, textColorHex: INK, bindingType: 'METRIC', metricKey: 'rocePct', fontFamily: 'Courier', bold: true, maxChars: 10 },
      { id: 'bbb_p2_k4', pxX: 822, pxY: 1184, pxW: 204, pxH: 52, pxFont: 38, rawToken: '[ ]x', label: 'Debt / Equity', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 10 },
    ]),
    // Slide 3: Three Cases Dissected (6 rows x 3 cols + weighted value = 19 slots)
    mkPage(2, 'THREE CASES DISSECTED', BG, [
      ...[0, 1, 2, 3, 4, 5].flatMap((r) => {
        const y = 418 + r * 112;
        const rowBg = r % 2 === 0 ? CARD : ROW_ALT;
        const keys = ['cagr', 'ebitda', 'pe', 'fv', 'up', 'prob'][r];
        const bullColor = r === 4 ? BULL : INK;
        const baseColor = r === 4 ? MUTED : INK;
        const bearColor = r === 4 ? BEAR : INK;
        return [
          { id: `bbb_p3_${keys}_bull`, pxX: 368, pxY: y, pxW: 170, pxH: 40, pxFont: 24, rawToken: '[ ]', label: `Bull ${keys}`, maskBgHex: rowBg, textColorHex: bullColor, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 14 } as PxSlotSpec,
          { id: `bbb_p3_${keys}_base`, pxX: 598, pxY: y, pxW: 170, pxH: 40, pxFont: 24, rawToken: '[ ]', label: `Base ${keys}`, maskBgHex: rowBg, textColorHex: baseColor, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 14 } as PxSlotSpec,
          { id: `bbb_p3_${keys}_bear`, pxX: 830, pxY: y, pxW: 170, pxH: 40, pxFont: 24, rawToken: '[ ]', label: `Bear ${keys}`, maskBgHex: rowBg, textColorHex: bearColor, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 14 } as PxSlotSpec,
        ];
      }),
      { id: 'bbb_p3_pwv', pxX: 618, pxY: 1106, pxW: 260, pxH: 36, pxFont: 22, rawToken: 'Rs [ ]', label: 'Weighted Value Summary', maskBgHex: '#EAEAE6', textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 18 },
    ]),
    // Slide 4: What Can Go Wrong (5 risks + Biggest Risk)
    mkPage(3, 'WHAT CAN GO WRONG', BG, [
      ...[0, 1, 2, 3, 4].flatMap((i) => {
        const y = 340 + i * 112;
        const n = i + 1;
        return [
          { id: `bbb_p4_r${n}_name`, pxX: 676, pxY: y, pxW: 356, pxH: 32, pxFont: 20, rawToken: '[Risk name]', label: `Risk R${n} Name`, maskBgHex: BG, textColorHex: INK, bold: true, maxChars: 36 } as PxSlotSpec,
          { id: `bbb_p4_r${n}_trig`, pxX: 676, pxY: y + 36, pxW: 356, pxH: 30, pxFont: 17, rawToken: '[Trigger to watch]', label: `Risk R${n} Trigger`, maskBgHex: BG, textColorHex: MUTED, maxChars: 44 } as PxSlotSpec,
        ];
      }),
      { id: 'bbb_p4_big', pxX: 70, pxY: 942, pxW: 940, pxH: 40, pxFont: 22, rawToken: '[One line: the single thing that breaks the thesis]', label: 'Biggest Thesis-Break Risk', maskBgHex: '#FBE8E8', textColorHex: INK, bold: true, maxChars: 88 },
    ]),
    // Slide 5: What Is It Worth? (5 Valuation Bars + Assumptions)
    mkPage(4, 'WHAT IS IT WORTH?', BG, [
      { id: 'bbb_p5_price', pxX: 520, pxY: 336, pxW: 160, pxH: 28, pxFont: 18, rawToken: 'PRICE Rs [ ]', label: 'Spot CMP Line', maskBgHex: BG, textColorHex: BEAR, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 18 },
      { id: 'bbb_p5_dcf_lo', pxX: 356, pxY: 412, pxW: 96, pxH: 30, pxFont: 17, rawToken: '[ ]', label: 'DCF Low', maskBgHex: '#ECEBE6', textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'right', maxChars: 10 },
      { id: 'bbb_p5_dcf_hi', pxX: 556, pxY: 412, pxW: 100, pxH: 30, pxFont: 17, rawToken: '[ ]', label: 'DCF High', maskBgHex: '#ECEBE6', textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 10 },
      { id: 'bbb_p5_pe_lo', pxX: 438, pxY: 520, pxW: 96, pxH: 30, pxFont: 17, rawToken: '[ ]', label: 'P/E Band Low', maskBgHex: '#ECEBE6', textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'right', maxChars: 10 },
      { id: 'bbb_p5_pe_hi', pxX: 676, pxY: 520, pxW: 100, pxH: 30, pxFont: 17, rawToken: '[ ]', label: 'P/E Band High', maskBgHex: '#ECEBE6', textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 10 },
      { id: 'bbb_p5_ev_lo', pxX: 386, pxY: 628, pxW: 96, pxH: 30, pxFont: 17, rawToken: '[ ]', label: 'EV/EBITDA Low', maskBgHex: '#ECEBE6', textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'right', maxChars: 10 },
      { id: 'bbb_p5_ev_hi', pxX: 648, pxY: 628, pxW: 100, pxH: 30, pxFont: 17, rawToken: '[ ]', label: 'EV/EBITDA High', maskBgHex: '#ECEBE6', textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 10 },
      { id: 'bbb_p5_pb_lo', pxX: 350, pxY: 736, pxW: 78, pxH: 30, pxFont: 17, rawToken: '[ ]', label: 'P/B Band Low', maskBgHex: '#ECEBE6', textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'right', maxChars: 10 },
      { id: 'bbb_p5_pb_hi', pxX: 598, pxY: 736, pxW: 100, pxH: 30, pxFont: 17, rawToken: '[ ]', label: 'P/B Band High', maskBgHex: '#ECEBE6', textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 10 },
      { id: 'bbb_p5_52_lo', pxX: 344, pxY: 844, pxW: 60, pxH: 30, pxFont: 17, rawToken: '[ ]', label: '52W Low', maskBgHex: '#ECEBE6', textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'right', maxChars: 10 },
      { id: 'bbb_p5_52_hi', pxX: 706, pxY: 844, pxW: 100, pxH: 30, pxFont: 17, rawToken: '[ ]', label: '52W High', maskBgHex: '#ECEBE6', textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 10 },
      { id: 'bbb_p5_wacc', pxX: 140, pxY: 1012, pxW: 110, pxH: 32, pxFont: 20, rawToken: '[ ]%', label: 'WACC %', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 10 },
      { id: 'bbb_p5_tg', pxX: 586, pxY: 1012, pxW: 110, pxH: 32, pxFont: 20, rawToken: '[ ]%', label: 'Terminal Growth %', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 10 },
      { id: 'bbb_p5_exit', pxX: 882, pxY: 1012, pxW: 110, pxH: 32, pxFont: 20, rawToken: '[ ]x', label: 'Exit Multiple', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 10 },
    ]),
    // Slide 6: Sensitivity Grid (5 TG headers + 5 WACC labels + 25 cells = 35 slots <= 40)
    mkPage(5, 'SENSITIVITY · HOW WRONG CAN I BE?', BG, [
      ...[0, 1, 2, 3, 4].map((c): PxSlotSpec => ({
        id: `bbb_p6_tg${c + 1}`,
        pxX: 274 + c * 150,
        pxY: 374,
        pxW: 120,
        pxH: 30,
        pxFont: 19,
        rawToken: `[${c + 1}]%`,
        label: `Terminal Growth Col ${c + 1}`,
        maskBgHex: BG,
        textColorHex: INK,
        fontFamily: 'Courier',
        bold: true,
        align: 'center',
        maxChars: 8,
      })),
      ...[0, 1, 2, 3, 4].map((r): PxSlotSpec => ({
        id: `bbb_p6_w${r + 1}`,
        pxX: 118,
        pxY: 470 + r * 122,
        pxW: 82,
        pxH: 30,
        pxFont: 17,
        rawToken: '[ ]%',
        label: `WACC Row ${r + 1}`,
        maskBgHex: BG,
        textColorHex: INK,
        fontFamily: 'Courier',
        bold: true,
        maxChars: 8,
      })),
      ...[0, 1, 2, 3, 4].flatMap((r) =>
        [0, 1, 2, 3, 4].map((c): PxSlotSpec => {
          const cellBg =
            c - r >= 2 ? '#D9ECE0' : c - r >= 0 ? '#E8EFEA' : c - r === -1 ? '#F2ECEB' : '#F6E5E6';
          return {
            id: `bbb_p6_c_${r}_${c}`,
            pxX: 274 + c * 150,
            pxY: 460 + r * 122,
            pxW: 126,
            pxH: 48,
            pxFont: 21,
            rawToken: '[ ]',
            label: `Cell R${r + 1}C${c + 1}`,
            maskBgHex: cellBg,
            textColorHex: INK,
            fontFamily: 'Courier',
            bold: true,
            align: 'center',
            maxChars: 10,
          };
        })
      ),
    ]),
    // Slide 7: Technicals
    mkPage(6, 'TECHNICALS · WHERE IS THE CROWD?', BG, [
      { id: 'bbb_p7_res', pxX: 182, pxY: 400, pxW: 110, pxH: 26, pxFont: 17, rawToken: 'Rs [ ]', label: 'Resistance Level', maskBgHex: CARD, textColorHex: BEAR, fontFamily: 'Courier', bold: true, maxChars: 14 },
      { id: 'bbb_p7_sup', pxX: 152, pxY: 614, pxW: 110, pxH: 26, pxFont: 17, rawToken: 'Rs [ ]', label: 'Support Level', maskBgHex: CARD, textColorHex: BULL, fontFamily: 'Courier', bold: true, maxChars: 14 },
      { id: 'bbb_p7_trend', pxX: 66, pxY: 1134, pxW: 280, pxH: 34, pxFont: 20, rawToken: '[Above / below 200 DMA]', label: '200-DMA Trend', maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 28 },
      { id: 'bbb_p7_rsi', pxX: 398, pxY: 1134, pxW: 260, pxH: 34, pxFont: 22, rawToken: '[ ]', label: 'RSI (14) Reading', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 18 },
      { id: 'bbb_p7_vol', pxX: 730, pxY: 1134, pxW: 280, pxH: 34, pxFont: 20, rawToken: '[Rising / falling]', label: 'Volume / Delivery', maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 28 },
    ]),
    // Slide 8: What Would Change My Mind (3 Positive + 3 Cautious = 24 slots)
    mkPage(7, 'WHAT WOULD CHANGE MY MIND', BG, [
      ...[0, 1, 2].flatMap((i) => {
        const y = 412 + i * 252;
        const n = i + 1;
        return [
          { id: `bbb_p8_p${n}_ev`, pxX: 132, pxY: y + 36, pxW: 374, pxH: 34, pxFont: 20, rawToken: '[Metric / event]', label: `Positive ${n} Catalyst`, maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 34 } as PxSlotSpec,
          { id: `bbb_p8_p${n}_thr`, pxX: 206, pxY: y + 98, pxW: 298, pxH: 28, pxFont: 17, rawToken: '[ ]', label: `Positive ${n} Threshold`, maskBgHex: CARD, textColorHex: BULL, fontFamily: 'Courier', bold: true, maxChars: 26 } as PxSlotSpec,
          { id: `bbb_p8_p${n}_chk`, pxX: 178, pxY: y + 140, pxW: 326, pxH: 26, pxFont: 16, rawToken: '[date / source]', label: `Positive ${n} Check By`, maskBgHex: CARD, textColorHex: MUTED, maxChars: 30 } as PxSlotSpec,
          { id: `bbb_p8_p${n}_res`, pxX: 138, pxY: y + 180, pxW: 368, pxH: 28, pxFont: 16, rawToken: '[what changes in the case]', label: `Positive ${n} Impact`, maskBgHex: CARD, textColorHex: INK, maxChars: 40 } as PxSlotSpec,
          { id: `bbb_p8_c${n}_ev`, pxX: 638, pxY: y + 36, pxW: 374, pxH: 34, pxFont: 20, rawToken: '[Metric / event]', label: `Cautious ${n} Risk`, maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 34 } as PxSlotSpec,
          { id: `bbb_p8_c${n}_thr`, pxX: 712, pxY: y + 98, pxW: 298, pxH: 28, pxFont: 17, rawToken: '[ ]', label: `Cautious ${n} Threshold`, maskBgHex: CARD, textColorHex: BEAR, fontFamily: 'Courier', bold: true, maxChars: 26 } as PxSlotSpec,
          { id: `bbb_p8_c${n}_chk`, pxX: 684, pxY: y + 140, pxW: 326, pxH: 26, pxFont: 16, rawToken: '[date / source]', label: `Cautious ${n} Check By`, maskBgHex: CARD, textColorHex: MUTED, maxChars: 30 } as PxSlotSpec,
          { id: `bbb_p8_c${n}_res`, pxX: 644, pxY: y + 180, pxW: 368, pxH: 28, pxFont: 16, rawToken: '[what changes in the case]', label: `Cautious ${n} Impact`, maskBgHex: CARD, textColorHex: INK, maxChars: 40 } as PxSlotSpec,
        ];
      }),
    ]),
    // Slide 9: Disclosure (1 dynamic disclosure line)
    mkPage(8, 'READ THIS BEFORE YOU ACT', BG, [
      { id: 'bbb_p9_disc', pxX: 102, pxY: 754, pxW: 896, pxH: 72, pxFont: 21, rawToken: '[I do / do not hold a position in the company discussed. Update before posting.]', label: 'Position Disclosure Line', maskBgHex: CARD, textColorHex: INK, maxChars: 96 },
    ]),
    // Slide 10: Outro CTA (0 required slots; static finished slide)
    mkPage(9, 'WHICH COMPANY NEXT?', BG, []),
  ];

  return hydrateTemplatePageCount({
    id: 'tpl_bbb_master',
    name: 'Bull. Base. Bear. Master',
    fileName: 'bull_base_bear_carousel_d083ce90.pdf',
    badge: 'BBB',
    dayOfWeek: 'Tuesday',
    seriesTitle: 'Bull. Base. Bear.',
    brandPresetId: 'indus_equity_desk',
    pageCount: pages.length,
    pageWidth: MASTER_W,
    pageHeight: MASTER_H,
    totalSlots: 0,
    isSeedTemplate: true,
    createdAtIso: syncedAtIso,
    updatedAtIso: syncedAtIso,
    pages,
  });
}

/**
 * Wednesday — IX | Industry X-Ray (10 pages, exact match to industry_xray_carousel_129adad2.pdf)
 */
export function buildIxMasterTemplate(syncedAtIso: string): CustomPdfTemplate {
  const BG = '#FBF7F4';
  const CARD = '#FFFFFF';
  const BURG = '#801C3E';
  const BLUSH = '#F5E8EC';
  const INK = '#18181B';
  const MUTED = '#52525B';

  const pages: PdfTemplatePageData[] = [
    // Slide 1: Cover
    mkPage(0, 'COVER · INDUSTRY STRUCTURE', BG, [
      { id: 'ix_p1_date', pxX: 874, pxY: 56, pxW: 166, pxH: 26, pxFont: 16, rawToken: '[DD MMM YYYY]', label: 'Edition Date', maskBgHex: BURG, textColorHex: '#F3D2DC', bindingType: 'METRIC', metricKey: 'asOfDate', fontFamily: 'Courier', align: 'right', maxChars: 20 },
      { id: 'ix_p1_tag', pxX: 46, pxY: 146, pxW: 620, pxH: 28, pxFont: 19, rawToken: '[INDUSTRY] · [INDIA / GLOBAL]', label: 'Industry Geography Tag', maskBgHex: BG, textColorHex: MUTED, bold: true, maxChars: 48 },
      { id: 'ix_p1_title', pxX: 46, pxY: 204, pxW: 970, pxH: 224, pxFont: 68, rawToken: '[INDUSTRY]: WHO WINS, AND WHY.', label: 'Cover Title', maskBgHex: BG, textColorHex: INK, fontFamily: 'Times', bold: true, maxChars: 48 },
      { id: 'ix_p1_sub', pxX: 46, pxY: 440, pxW: 960, pxH: 48, pxFont: 20, rawToken: '[One sentence: what the industry structure says about returns.]', label: 'Cover Sub-Thesis', maskBgHex: BG, textColorHex: MUTED, maxChars: 92 },
      { id: 'ix_p1_msize', pxX: 66, pxY: 586, pxW: 210, pxH: 56, pxFont: 30, rawToken: 'Rs [ ] cr', label: 'Market Size', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 14 },
      { id: 'ix_p1_cagr', pxX: 318, pxY: 586, pxW: 204, pxH: 56, pxFont: 32, rawToken: '[ ]%', label: '5Y CAGR', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 10 },
      { id: 'ix_p1_top3', pxX: 570, pxY: 586, pxW: 204, pxH: 56, pxFont: 32, rawToken: '[ ]%', label: 'Top-3 Share', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 10 },
      { id: 'ix_p1_roce', pxX: 822, pxY: 586, pxW: 204, pxH: 56, pxFont: 32, rawToken: '[ ]%', label: 'Avg ROCE', maskBgHex: CARD, textColorHex: INK, bindingType: 'METRIC', metricKey: 'roePct', fontFamily: 'Courier', bold: true, maxChars: 10 },
      { id: 'ix_p1_verdict', pxX: 68, pxY: 1108, pxW: 940, pxH: 46, pxFont: 22, rawToken: '[Attractive / Neutral / Unattractive] industry. [One-line reason.]', label: 'Cover Verdict Banner', maskBgHex: BURG, textColorHex: '#FFFFFF', bold: true, maxChars: 92 },
    ]),
    // Slide 2: Market Growth & 3 Drivers
    mkPage(1, 'MARKET GROWTH & DRIVERS', BG, [
      { id: 'ix_p2_hdr', pxX: 46, pxY: 186, pxW: 660, pxH: 56, pxFont: 44, rawToken: '[GROWING / FLAT]', label: 'Growth Status Headline', maskBgHex: BG, textColorHex: INK, fontFamily: 'Times', bold: true, maxChars: 34 },
      { id: 'ix_p2_cagr', pxX: 856, pxY: 348, pxW: 150, pxH: 30, pxFont: 18, rawToken: '5Y CAGR [ ]%', label: '5Y CAGR Pill', maskBgHex: BURG, textColorHex: '#FFFFFF', fontFamily: 'Courier', bold: true, align: 'center', maxChars: 16 },
      { id: 'ix_p2_fy1', pxX: 80, pxY: 650, pxW: 100, pxH: 30, pxFont: 16, rawToken: '[ ]', label: 'FY21 Bar', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 10 },
      { id: 'ix_p2_fy2', pxX: 212, pxY: 620, pxW: 100, pxH: 30, pxFont: 16, rawToken: '[ ]', label: 'FY22 Bar', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 10 },
      { id: 'ix_p2_fy3', pxX: 342, pxY: 590, pxW: 100, pxH: 30, pxFont: 16, rawToken: '[ ]', label: 'FY23 Bar', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 10 },
      { id: 'ix_p2_fy4', pxX: 472, pxY: 550, pxW: 100, pxH: 30, pxFont: 16, rawToken: '[ ]', label: 'FY24 Bar', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 10 },
      { id: 'ix_p2_fy5', pxX: 602, pxY: 510, pxW: 100, pxH: 30, pxFont: 16, rawToken: '[ ]', label: 'FY25 Bar', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 10 },
      { id: 'ix_p2_fy6', pxX: 734, pxY: 460, pxW: 100, pxH: 30, pxFont: 16, rawToken: '[ ]', label: 'FY26E Bar', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 10 },
      { id: 'ix_p2_fy7', pxX: 864, pxY: 400, pxW: 100, pxH: 30, pxFont: 16, rawToken: '[ ]', label: 'FY27E Bar', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 10 },
      { id: 'ix_p2_d1', pxX: 68, pxY: 988, pxW: 288, pxH: 96, pxFont: 19, rawToken: '[What pushes demand: one plain line]', label: 'Driver 1', maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 64 },
      { id: 'ix_p2_d1_i', pxX: 150, pxY: 1110, pxW: 204, pxH: 26, pxFont: 16, rawToken: '[ ]% of growth', label: 'Driver 1 Impact', maskBgHex: CARD, textColorHex: MUTED, fontFamily: 'Courier', maxChars: 20 },
      { id: 'ix_p2_d2', pxX: 402, pxY: 988, pxW: 288, pxH: 96, pxFont: 19, rawToken: '[What pushes demand: one plain line]', label: 'Driver 2', maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 64 },
      { id: 'ix_p2_d2_i', pxX: 484, pxY: 1110, pxW: 204, pxH: 26, pxFont: 16, rawToken: '[ ]% of growth', label: 'Driver 2 Impact', maskBgHex: CARD, textColorHex: MUTED, fontFamily: 'Courier', maxChars: 20 },
      { id: 'ix_p2_d3', pxX: 734, pxY: 988, pxW: 288, pxH: 96, pxFont: 19, rawToken: '[What pushes demand: one plain line]', label: 'Driver 3', maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 64 },
      { id: 'ix_p2_d3_i', pxX: 816, pxY: 1110, pxW: 204, pxH: 26, pxFont: 16, rawToken: '[ ]% of growth', label: 'Driver 3 Impact', maskBgHex: CARD, textColorHex: MUTED, fontFamily: 'Courier', maxChars: 20 },
      { id: 'ix_p2_src', pxX: 120, pxY: 1180, pxW: 760, pxH: 28, pxFont: 16, rawToken: '[industry body / company filings / ministry data]', label: 'Data Source', maskBgHex: BG, textColorHex: MUTED, maxChars: 62 },
    ]),
    // Slide 3: Stage and Structure
    mkPage(2, 'STAGE AND STRUCTURE', BG, [
      { id: 'ix_p3_ca', pxX: 60, pxY: 804, pxW: 218, pxH: 60, pxFont: 18, rawToken: '[Co. A] [ ]%', label: 'Market Share Leader A', maskBgHex: BURG, textColorHex: '#FFFFFF', bold: true, align: 'center', maxChars: 24 },
      { id: 'ix_p3_cb', pxX: 302, pxY: 804, pxW: 156, pxH: 60, pxFont: 18, rawToken: '[Co. B] [ ]%', label: 'Market Share Peer B', maskBgHex: '#A6546D', textColorHex: '#FFFFFF', bold: true, align: 'center', maxChars: 22 },
      { id: 'ix_p3_cc', pxX: 478, pxY: 804, pxW: 102, pxH: 60, pxFont: 16, rawToken: '[Co. C] [ ]%', label: 'Market Share Peer C', maskBgHex: '#C996A5', textColorHex: INK, bold: true, align: 'center', maxChars: 18 },
      { id: 'ix_p3_oth', pxX: 740, pxY: 836, pxW: 140, pxH: 28, pxFont: 18, rawToken: '[ ]%', label: 'Others Share %', maskBgHex: '#E5DFE0', textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 10 },
      { id: 'ix_p3_top3', pxX: 66, pxY: 974, pxW: 260, pxH: 52, pxFont: 36, rawToken: '[ ]%', label: 'Top-3 Share', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 12 },
      { id: 'ix_p3_hhi', pxX: 400, pxY: 974, pxW: 260, pxH: 52, pxFont: 36, rawToken: '[ ]', label: 'HHI Index', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 14 },
      { id: 'ix_p3_str', pxX: 730, pxY: 982, pxW: 286, pxH: 42, pxFont: 21, rawToken: '[Fragmented / Concentrated]', label: 'Industry Structure', maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 26 },
      { id: 'ix_p3_sowhat', pxX: 68, pxY: 1144, pxW: 944, pxH: 78, pxFont: 21, rawToken: '[Concentrated industries earn higher, steadier returns. Fragmented ones compete away profit. Which one is this?]', label: 'So What Takeaway', maskBgHex: BLUSH, textColorHex: INK, maxChars: 125 },
    ]),
    // Slide 4: Five Forces
    mkPage(3, 'FIVE FORCES · WHO HOLDS POWER?', BG, [
      { id: 'ix_p4_ne', pxX: 388, pxY: 446, pxW: 266, pxH: 62, pxFont: 17, rawToken: '[One-line reason]', label: 'New Entrants Reason', maskBgHex: CARD, textColorHex: MUTED, maxChars: 58 },
      { id: 'ix_p4_sup', pxX: 64, pxY: 696, pxW: 266, pxH: 62, pxFont: 17, rawToken: '[One-line reason]', label: 'Suppliers Reason', maskBgHex: CARD, textColorHex: MUTED, maxChars: 58 },
      { id: 'ix_p4_riv', pxX: 388, pxY: 696, pxW: 266, pxH: 62, pxFont: 17, rawToken: '[One-line reason]', label: 'Rivalry Reason', maskBgHex: BURG, textColorHex: '#FFFFFF', maxChars: 58 },
      { id: 'ix_p4_buy', pxX: 752, pxY: 696, pxW: 266, pxH: 62, pxFont: 17, rawToken: '[One-line reason]', label: 'Buyers Reason', maskBgHex: CARD, textColorHex: MUTED, maxChars: 58 },
      { id: 'ix_p4_sub', pxX: 388, pxY: 944, pxW: 266, pxH: 62, pxFont: 17, rawToken: '[One-line reason]', label: 'Substitutes Reason', maskBgHex: CARD, textColorHex: MUTED, maxChars: 58 },
      { id: 'ix_p4_all', pxX: 68, pxY: 1142, pxW: 944, pxH: 40, pxFont: 22, rawToken: '[Attractive / Neutral / Unattractive]. [Biggest force: ...]', label: 'Overall Five Forces Verdict', maskBgHex: BLUSH, textColorHex: INK, bold: true, maxChars: 86 },
    ]),
    // Slide 5: Tailwinds and Headwinds (4 + 4 cards x 3 slots = 24 slots)
    mkPage(4, 'TAILWINDS AND HEADWINDS', BG, [
      ...[0, 1, 2, 3].flatMap((i) => {
        const top = 408 + i * 200;
        const n = i + 1;
        return [
          { id: `ix_p5_t${n}_drv`, pxX: 132, pxY: top + 28, pxW: 374, pxH: 34, pxFont: 21, rawToken: '[Driver]', label: `Tailwind ${n}`, maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 34 } as PxSlotSpec,
          { id: `ix_p5_t${n}_how`, pxX: 70, pxY: top + 82, pxW: 434, pxH: 48, pxFont: 17, rawToken: '[How it changes volumes or margins]', label: `Tailwind ${n} Mechanism`, maskBgHex: CARD, textColorHex: MUTED, maxChars: 62 } as PxSlotSpec,
          { id: `ix_p5_t${n}_meta`, pxX: 70, pxY: top + 144, pxW: 434, pxH: 26, pxFont: 16, rawToken: 'Timing: [ ] · Size: [ ]%', label: `Tailwind ${n} Timing & Size`, maskBgHex: CARD, textColorHex: MUTED, fontFamily: 'Courier', maxChars: 38 } as PxSlotSpec,
          { id: `ix_p5_h${n}_drv`, pxX: 638, pxY: top + 28, pxW: 374, pxH: 34, pxFont: 21, rawToken: '[Driver]', label: `Headwind ${n}`, maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 34 } as PxSlotSpec,
          { id: `ix_p5_h${n}_how`, pxX: 576, pxY: top + 82, pxW: 434, pxH: 48, pxFont: 17, rawToken: '[How it changes volumes or margins]', label: `Headwind ${n} Mechanism`, maskBgHex: CARD, textColorHex: MUTED, maxChars: 62 } as PxSlotSpec,
          { id: `ix_p5_h${n}_meta`, pxX: 576, pxY: top + 144, pxW: 434, pxH: 26, pxFont: 16, rawToken: 'Timing: [ ] · Size: [ ]%', label: `Headwind ${n} Timing & Size`, maskBgHex: CARD, textColorHex: MUTED, fontFamily: 'Courier', maxChars: 38 } as PxSlotSpec,
        ];
      }),
    ]),
    // Slide 6: Unit Economics Waterfall (8 bars + 3 KPIs = 11 slots)
    mkPage(5, 'WHERE EACH RUPEE GOES', BG, [
      { id: 'ix_p6_rev', pxX: 300, pxY: 350, pxW: 74, pxH: 30, pxFont: 18, rawToken: '[ ]', label: 'Revenue Base', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'right', maxChars: 8 },
      { id: 'ix_p6_rm', pxX: 620, pxY: 440, pxW: 74, pxH: 30, pxFont: 18, rawToken: '[ ]', label: 'Raw Material / Interest', maskBgHex: BG, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'right', maxChars: 8 },
      { id: 'ix_p6_emp', pxX: 708, pxY: 530, pxW: 80, pxH: 30, pxFont: 18, rawToken: '[ ]', label: 'Employees', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 8 },
      { id: 'ix_p6_oth', pxX: 638, pxY: 622, pxW: 80, pxH: 30, pxFont: 18, rawToken: '[ ]', label: 'Other Costs', maskBgHex: BG, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 8 },
      { id: 'ix_p6_ebitda', pxX: 534, pxY: 714, pxW: 80, pxH: 30, pxFont: 18, rawToken: '[ ]', label: 'EBITDA / PPOP', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 8 },
      { id: 'ix_p6_da', pxX: 534, pxY: 804, pxW: 80, pxH: 30, pxFont: 18, rawToken: '[ ]', label: 'Dep + Int / Prov', maskBgHex: BG, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 8 },
      { id: 'ix_p6_tax', pxX: 486, pxY: 896, pxW: 80, pxH: 30, pxFont: 18, rawToken: '[ ]', label: 'Tax', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 8 },
      { id: 'ix_p6_pat', pxX: 462, pxY: 988, pxW: 80, pxH: 30, pxFont: 18, rawToken: '[ ]', label: 'Net Profit', maskBgHex: BG, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 8 },
      { id: 'ix_p6_ebitdam', pxX: 66, pxY: 1146, pxW: 260, pxH: 48, pxFont: 36, rawToken: '[ ]%', label: 'EBITDA Margin / NIM %', maskBgHex: BLUSH, textColorHex: INK, bindingType: 'AI_NARRATIVE', fontFamily: 'Courier', bold: true, maxChars: 10 },
      { id: 'ix_p6_aturn', pxX: 398, pxY: 1146, pxW: 260, pxH: 48, pxFont: 36, rawToken: '[ ]x', label: 'Asset Turns / Cost-to-Income', maskBgHex: BLUSH, textColorHex: INK, bindingType: 'AI_NARRATIVE', fontFamily: 'Courier', bold: true, maxChars: 10 },
      { id: 'ix_p6_roce', pxX: 730, pxY: 1146, pxW: 260, pxH: 48, pxFont: 36, rawToken: '[ ]%', label: 'ROCE / RoA %', maskBgHex: BLUSH, textColorHex: INK, bindingType: 'AI_NARRATIVE', fontFamily: 'Courier', bold: true, maxChars: 10 },
    ]),
    // Slide 7: Competitive Map (5 bubble labels + Read It)
    mkPage(6, 'THE COMPETITIVE MAP', BG, [
      { id: 'ix_p7_ca', pxX: 730, pxY: 466, pxW: 130, pxH: 28, pxFont: 18, rawToken: '[Co. A]', label: 'Scale+Profit Leader', maskBgHex: '#EFF7F1', textColorHex: INK, bindingType: 'METRIC', metricKey: 'ticker', fontFamily: 'Courier', bold: true, align: 'center', maxChars: 14 },
      { id: 'ix_p7_cc', pxX: 376, pxY: 518, pxW: 120, pxH: 28, pxFont: 18, rawToken: '[Co. C]', label: 'Niche High-ROCE', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 14 },
      { id: 'ix_p7_cb', pxX: 594, pxY: 716, pxW: 120, pxH: 28, pxFont: 18, rawToken: '[Co. B]', label: 'Mid-Scale Peer', maskBgHex: CARD, textColorHex: INK, bindingType: 'METRIC', metricKey: 'peerA', fontFamily: 'Courier', bold: true, align: 'center', maxChars: 14 },
      { id: 'ix_p7_cd', pxX: 256, pxY: 774, pxW: 120, pxH: 28, pxFont: 18, rawToken: '[Co. D]', label: 'Subscale Laggard', maskBgHex: '#FAF0F1', textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 14 },
      { id: 'ix_p7_ce', pxX: 804, pxY: 780, pxW: 120, pxH: 28, pxFont: 18, rawToken: '[Co. E]', label: 'Thin-Margin Scale', maskBgHex: CARD, textColorHex: INK, bindingType: 'METRIC', metricKey: 'peerB', fontFamily: 'Courier', bold: true, align: 'center', maxChars: 14 },
      { id: 'ix_p7_read', pxX: 68, pxY: 1152, pxW: 944, pxH: 46, pxFont: 21, rawToken: '[Who sits top-right, and what protects their position]', label: 'Competitive Map Read', maskBgHex: BLUSH, textColorHex: INK, bold: true, maxChars: 92 },
    ]),
    // Slide 8: Policy and Risks (6 rows x 3 + next reg date = 19 slots <= 40)
    mkPage(7, 'POLICY AND RISKS', BG, [
      ...[0, 1, 2, 3, 4, 5].flatMap((i) => {
        const top = 380 + i * 141;
        const rowBg = i % 2 === 0 ? CARD : '#FAF6F3';
        const n = i + 1;
        return [
          { id: `ix_p8_r${n}_name`, pxX: 60, pxY: top + 28, pxW: 480, pxH: 36, pxFont: 21, rawToken: '[Policy / risk name]', label: `Policy/Risk ${n}`, maskBgHex: rowBg, textColorHex: INK, bold: true, maxChars: 42 } as PxSlotSpec,
          { id: `ix_p8_r${n}_hit`, pxX: 60, pxY: top + 72, pxW: 486, pxH: 36, pxFont: 17, rawToken: '[Who it hits, one line]', label: `Policy/Risk ${n} Impact`, maskBgHex: rowBg, textColorHex: MUTED, maxChars: 54 } as PxSlotSpec,
          { id: `ix_p8_r${n}_sev`, pxX: 942, pxY: top + 46, pxW: 66, pxH: 30, pxFont: 17, rawToken: '[ ]/5', label: `Policy/Risk ${n} Severity`, maskBgHex: rowBg, textColorHex: '#991B1B', fontFamily: 'Courier', bold: true, align: 'right', maxChars: 5 } as PxSlotSpec,
        ];
      }),
      { id: 'ix_p8_next', pxX: 252, pxY: 1236, pxW: 760, pxH: 32, pxFont: 18, rawToken: '[DD MMM, body]', label: 'Next Regulatory Date', maskBgHex: BG, textColorHex: BURG, fontFamily: 'Courier', bold: true, maxChars: 48 },
    ]),
    // Slide 9: What A Winner Looks Like (5 traits + 4 KPIs = 14 slots)
    mkPage(8, 'WHAT A WINNER LOOKS LIKE', BG, [
      ...[0, 1, 2, 3, 4].flatMap((i) => {
        const top = 322 + i * 128;
        const n = i + 1;
        return [
          { id: `ix_p9_t${n}_name`, pxX: 142, pxY: top + 22, pxW: 860, pxH: 32, pxFont: 21, rawToken: `[Trait ${n}]`, label: `Winner Trait ${n}`, maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 58 } as PxSlotSpec,
          { id: `ix_p9_t${n}_spot`, pxX: 142, pxY: top + 66, pxW: 860, pxH: 28, pxFont: 17, rawToken: '[How to spot it in the numbers]', label: `Trait ${n} Proof`, maskBgHex: CARD, textColorHex: MUTED, maxChars: 72 } as PxSlotSpec,
        ];
      }),
      { id: 'ix_p9_k1', pxX: 62, pxY: 1094, pxW: 212, pxH: 46, pxFont: 30, rawToken: '[ ]%', label: 'Capacity Utilisation / CD Ratio', maskBgHex: BLUSH, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 14 },
      { id: 'ix_p9_k2', pxX: 314, pxY: 1094, pxW: 212, pxH: 46, pxFont: 28, rawToken: '[ ]', label: 'Pricing / Realisation', maskBgHex: BLUSH, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 14 },
      { id: 'ix_p9_k3', pxX: 564, pxY: 1094, pxW: 212, pxH: 46, pxFont: 28, rawToken: '[ ]', label: 'Input Cost Index', maskBgHex: BLUSH, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 14 },
      { id: 'ix_p9_k4', pxX: 814, pxY: 1094, pxW: 212, pxH: 46, pxFont: 28, rawToken: '[ ]', label: 'Demand Indicator', maskBgHex: BLUSH, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 14 },
    ]),
    // Slide 10: Outro CTA
    mkPage(9, 'WHICH INDUSTRY NEXT?', BG, []),
  ];

  return hydrateTemplatePageCount({
    id: 'tpl_ix_master',
    name: 'Industry X-Ray Master',
    fileName: 'industry_xray_carousel_129adad2.pdf',
    badge: 'IX',
    dayOfWeek: 'Wednesday',
    seriesTitle: 'Industry X-Ray',
    brandPresetId: 'indus_equity_desk',
    pageCount: pages.length,
    pageWidth: MASTER_W,
    pageHeight: MASTER_H,
    totalSlots: 0,
    isSeedTemplate: true,
    createdAtIso: syncedAtIso,
    updatedAtIso: syncedAtIso,
    pages,
  });
}
