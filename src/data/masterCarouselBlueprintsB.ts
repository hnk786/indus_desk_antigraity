import type {
  CustomPdfTemplate,
  PdfTemplatePageData,
  PdfTemplateSlot,
} from '../types/market.ts';
import { hydrateTemplatePageCount } from '../utils/pdfTemplateEngine.ts';
import { MASTER_H, MASTER_W, mkPage, type PxSlotSpec } from './masterCarouselBlueprintsA.ts';

const UT_W = 810;
const UT_H = 1012.5;

function utSlot(
  pageIndex: number,
  spec: Omit<PdfTemplateSlot, 'pageIndex' | 'fontFamily' | 'bold' | 'align'> &
    Partial<Pick<PdfTemplateSlot, 'fontFamily' | 'bold' | 'align'>>
): PdfTemplateSlot {
  return {
    pageIndex,
    fontFamily: 'Helvetica',
    bold: false,
    align: 'left',
    ...spec,
  };
}

/**
 * Thursday — SD | Sectors Decoded (9 pages, exact match to sectors_decoded_carousel_e94e145d.pdf)
 */
export function buildSdMasterTemplate(syncedAtIso: string): CustomPdfTemplate {
  const BG = '#F3F7F6';
  const CARD = '#FFFFFF';
  const TEAL = '#007A6F';
  const SOFT = '#E4F2F0';
  const INK = '#0F172A';
  const MUTED = '#475569';
  const GREEN = '#15803D';
  const RED = '#C82834';

  const pages: PdfTemplatePageData[] = [
    // Slide 1: Cover — Value Chain & Profit Pool
    mkPage(0, 'COVER · VALUE CHAIN & PROFIT POOL', BG, [
      { id: 'sd_p1_hdr', pxX: 742, pxY: 22, pxW: 294, pxH: 26, pxFont: 15, rawToken: '[SECTOR] | [DD MMM YYYY]', label: 'Header Sector & Date', maskBgHex: TEAL, textColorHex: '#D1FAF5', fontFamily: 'Courier', align: 'right', maxChars: 28 },
      { id: 'sd_p1_title', pxX: 146, pxY: 90, pxW: 880, pxH: 52, pxFont: 42, rawToken: 'HOW [SECTOR] MAKES MONEY', label: 'Cover Main Title', maskBgHex: BG, textColorHex: INK, bold: true, maxChars: 42 },
      { id: 'sd_p1_b1', pxX: 120, pxY: 416, pxW: 120, pxH: 30, pxFont: 18, rawToken: '[ ]%', label: 'Inputs Profit Share', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 8 },
      { id: 'sd_p1_b2', pxX: 368, pxY: 296, pxW: 120, pxH: 30, pxFont: 18, rawToken: '[ ]%', label: 'Makers Profit Share', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 8 },
      { id: 'sd_p1_b3', pxX: 616, pxY: 366, pxW: 120, pxH: 30, pxFont: 18, rawToken: '[ ]%', label: 'Distributors Profit Share', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 8 },
      { id: 'sd_p1_b4', pxX: 860, pxY: 438, pxW: 120, pxH: 30, pxFont: 18, rawToken: '[ ]%', label: 'Customers Profit Share', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 8 },
      { id: 'sd_p1_md', pxX: 66, pxY: 654, pxW: 440, pxH: 66, pxFont: 18, rawToken: '> [Driver 1] > [Driver 2]', label: 'Margin Drivers', maskBgHex: CARD, textColorHex: INK, maxChars: 74 },
      { id: 'sd_p1_kr', pxX: 572, pxY: 654, pxW: 440, pxH: 66, pxFont: 18, rawToken: '> [Risk 1] > [Risk 2]', label: 'Key Risks', maskBgHex: CARD, textColorHex: INK, maxChars: 74 },
      { id: 'sd_p1_pol', pxX: 66, pxY: 804, pxW: 440, pxH: 66, pxFont: 18, rawToken: '> [Rule 1] > [Rule 2]', label: 'Policy / Regulation', maskBgHex: CARD, textColorHex: INK, maxChars: 74 },
      { id: 'sd_p1_trk', pxX: 572, pxY: 804, pxW: 440, pxH: 66, pxFont: 18, rawToken: '> [Data point 1] > [Data point 2]', label: 'What To Track', maskBgHex: CARD, textColorHex: INK, maxChars: 74 },
      ...[0, 1, 2].flatMap((r) => {
        const y = 1002 + r * 62;
        const rowBg = r % 2 === 0 ? CARD : BG;
        const n = r + 1;
        const retColor = r < 2 ? GREEN : RED;
        return [
          { id: `sd_p1_l${n}_co`, pxX: 56, pxY: y, pxW: 250, pxH: 30, pxFont: 18, rawToken: `[Company ${n}]`, label: `Leader ${n}`, maskBgHex: rowBg, textColorHex: INK, bold: true, maxChars: 24 } as PxSlotSpec,
          { id: `sd_p1_l${n}_mc`, pxX: 378, pxY: y, pxW: 156, pxH: 30, pxFont: 16, rawToken: '[ ]', label: `Leader ${n} Mkt Cap`, maskBgHex: rowBg, textColorHex: INK, fontFamily: 'Courier', align: 'center', maxChars: 12 } as PxSlotSpec,
          { id: `sd_p1_l${n}_pe`, pxX: 558, pxY: y, pxW: 110, pxH: 30, pxFont: 17, rawToken: '[ ]x', label: `Leader ${n} P/E`, maskBgHex: rowBg, textColorHex: INK, fontFamily: 'Courier', align: 'center', maxChars: 10 } as PxSlotSpec,
          { id: `sd_p1_l${n}_roce`, pxX: 726, pxY: y, pxW: 110, pxH: 30, pxFont: 17, rawToken: '[ ]%', label: `Leader ${n} ROCE`, maskBgHex: rowBg, textColorHex: INK, fontFamily: 'Courier', align: 'center', maxChars: 10 } as PxSlotSpec,
          { id: `sd_p1_l${n}_1y`, pxX: 958, pxY: y, pxW: 76, pxH: 30, pxFont: 17, rawToken: '[ ]%', label: `Leader ${n} 1Y`, maskBgHex: rowBg, textColorHex: retColor, fontFamily: 'Courier', bold: true, align: 'right', maxChars: 10 } as PxSlotSpec,
        ];
      }),
    ]),
    // Slide 2: Sector Snapshot (6 KPI cards + headline)
    mkPage(1, 'SECTOR SNAPSHOT', BG, [
      { id: 'sd_p2_msize', pxX: 70, pxY: 374, pxW: 410, pxH: 60, pxFont: 38, rawToken: 'Rs [ ] cr', label: 'Market Size', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 20 },
      { id: 'sd_p2_msize_s', pxX: 146, pxY: 462, pxW: 320, pxH: 26, pxFont: 15, rawToken: '[ ]', label: 'Market Size Source', maskBgHex: CARD, textColorHex: MUTED, fontFamily: 'Courier', maxChars: 34 },
      { id: 'sd_p2_cagr', pxX: 576, pxY: 374, pxW: 410, pxH: 60, pxFont: 42, rawToken: '[ ]%', label: '5Y CAGR', maskBgHex: CARD, textColorHex: INK, bindingType: 'METRIC', metricKey: 'sectorCagr', fontFamily: 'Courier', bold: true, maxChars: 16 },
      { id: 'sd_p2_cagr_s', pxX: 652, pxY: 462, pxW: 320, pxH: 26, pxFont: 15, rawToken: '[ ]', label: 'CAGR Source', maskBgHex: CARD, textColorHex: MUTED, fontFamily: 'Courier', maxChars: 34 },
      { id: 'sd_p2_wt', pxX: 70, pxY: 636, pxW: 410, pxH: 60, pxFont: 42, rawToken: '[ ]%', label: 'Weight in Nifty', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 14 },
      { id: 'sd_p2_wt_s', pxX: 146, pxY: 724, pxW: 320, pxH: 26, pxFont: 15, rawToken: '[ ]', label: 'Weight Source', maskBgHex: CARD, textColorHex: MUTED, fontFamily: 'Courier', maxChars: 34 },
      { id: 'sd_p2_cnt', pxX: 576, pxY: 636, pxW: 410, pxH: 60, pxFont: 42, rawToken: '[ ]', label: 'Listed Companies', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 14 },
      { id: 'sd_p2_cnt_s', pxX: 652, pxY: 724, pxW: 320, pxH: 26, pxFont: 15, rawToken: '[ ]', label: 'Listed Source', maskBgHex: CARD, textColorHex: MUTED, fontFamily: 'Courier', maxChars: 34 },
      { id: 'sd_p2_spe', pxX: 70, pxY: 896, pxW: 410, pxH: 60, pxFont: 42, rawToken: '[ ]x', label: 'Sector P/E', maskBgHex: CARD, textColorHex: INK, bindingType: 'METRIC', metricKey: 'fwdPe', fontFamily: 'Courier', bold: true, maxChars: 14 },
      { id: 'sd_p2_spe_s', pxX: 146, pxY: 984, pxW: 320, pxH: 26, pxFont: 15, rawToken: '[ ]', label: 'Sector P/E Source', maskBgHex: CARD, textColorHex: MUTED, fontFamily: 'Courier', maxChars: 34 },
      { id: 'sd_p2_npe', pxX: 576, pxY: 896, pxW: 410, pxH: 60, pxFont: 42, rawToken: '[ ]x', label: 'Nifty P/E', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 14 },
      { id: 'sd_p2_npe_s', pxX: 652, pxY: 984, pxW: 320, pxH: 26, pxFont: 15, rawToken: '[ ]', label: 'Nifty P/E Source', maskBgHex: CARD, textColorHex: MUTED, fontFamily: 'Courier', maxChars: 34 },
      { id: 'sd_p2_hl', pxX: 70, pxY: 1134, pxW: 940, pxH: 40, pxFont: 21, rawToken: '[One line: why this sector matters right now]', label: 'Sector Headline', maskBgHex: SOFT, textColorHex: INK, bold: true, maxChars: 88 },
    ]),
    // Slide 3: The Value Chain (4 stages x 3 fields = 12 slots)
    mkPage(2, 'THE VALUE CHAIN', BG, [
      ...[0, 1, 2, 3].flatMap((i) => {
        const top = 264 + i * 250;
        const n = i + 1;
        return [
          { id: `sd_p3_s${n}_role`, pxX: 74, pxY: top + 78, pxW: 720, pxH: 38, pxFont: 23, rawToken: '[Stage role]', label: `Stage ${n} Role`, maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 54 } as PxSlotSpec,
          { id: `sd_p3_s${n}_ex`, pxX: 190, pxY: top + 132, pxW: 600, pxH: 28, pxFont: 17, rawToken: '[Co. A], [Co. B]', label: `Stage ${n} Examples`, maskBgHex: CARD, textColorHex: MUTED, fontFamily: 'Courier', maxChars: 44 } as PxSlotSpec,
          { id: `sd_p3_s${n}_mgn`, pxX: 830, pxY: top + 34, pxW: 180, pxH: 54, pxFont: 38, rawToken: '[ ]%', label: `Stage ${n} Margin`, maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'right', maxChars: 10 } as PxSlotSpec,
        ];
      }),
    ]),
    // Slide 4: Where The Profit Sits
    mkPage(3, 'WHERE THE PROFIT SITS', BG, [
      { id: 'sd_p4_b1', pxX: 120, pxY: 600, pxW: 120, pxH: 32, pxFont: 19, rawToken: '[ ]%', label: 'Inputs Margin', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 8 },
      { id: 'sd_p4_b2', pxX: 368, pxY: 372, pxW: 120, pxH: 32, pxFont: 19, rawToken: '[ ]%', label: 'Makers Margin', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 8 },
      { id: 'sd_p4_b3', pxX: 616, pxY: 542, pxW: 120, pxH: 32, pxFont: 19, rawToken: '[ ]%', label: 'Distributors Margin', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 8 },
      { id: 'sd_p4_b4', pxX: 860, pxY: 692, pxW: 120, pxH: 32, pxFont: 19, rawToken: '[ ]%', label: 'Customers Margin', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 8 },
      { id: 'sd_p4_sowhat', pxX: 68, pxY: 1044, pxW: 944, pxH: 96, pxFont: 22, rawToken: '[Where the money pools and why...]', label: 'Profit Pool Conclusion', maskBgHex: SOFT, textColorHex: INK, maxChars: 135 },
    ]),
    // Slide 5: What Drives Margins (4 quadrants x 2 slots = 8 slots)
    mkPage(4, 'WHAT DRIVES MARGINS', BG, [
      { id: 'sd_p5_q1_txt', pxX: 74, pxY: 422, pxW: 424, pxH: 96, pxFont: 20, rawToken: '[How it works]', label: 'Input Costs Mechanism', maskBgHex: CARD, textColorHex: INK, maxChars: 74 },
      { id: 'sd_p5_q1_sen', pxX: 74, pxY: 656, pxW: 424, pxH: 32, pxFont: 19, rawToken: '1% move = ~[ ]% margin', label: 'Input Cost Sensitivity', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 34 },
      { id: 'sd_p5_q2_txt', pxX: 578, pxY: 422, pxW: 424, pxH: 96, pxFont: 20, rawToken: '[How it works]', label: 'Pricing Power Mechanism', maskBgHex: CARD, textColorHex: INK, maxChars: 74 },
      { id: 'sd_p5_q2_sen', pxX: 578, pxY: 656, pxW: 424, pxH: 32, pxFont: 19, rawToken: '1% move = ~[ ]% margin', label: 'Pricing Power Sensitivity', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 34 },
      { id: 'sd_p5_q3_txt', pxX: 74, pxY: 842, pxW: 424, pxH: 96, pxFont: 20, rawToken: '[How it works]', label: 'Utilisation Mechanism', maskBgHex: CARD, textColorHex: INK, maxChars: 74 },
      { id: 'sd_p5_q3_sen', pxX: 74, pxY: 1074, pxW: 424, pxH: 32, pxFont: 19, rawToken: '1% move = ~[ ]% margin', label: 'Utilisation Sensitivity', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 34 },
      { id: 'sd_p5_q4_txt', pxX: 578, pxY: 842, pxW: 424, pxH: 96, pxFont: 20, rawToken: '[How it works]', label: 'Mix & Scale Mechanism', maskBgHex: CARD, textColorHex: INK, maxChars: 74 },
      { id: 'sd_p5_q4_sen', pxX: 578, pxY: 1074, pxW: 424, pxH: 32, pxFont: 19, rawToken: '1% move = ~[ ]% margin', label: 'Mix & Scale Sensitivity', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 34 },
    ]),
    // Slide 6: Policy and Regulation (5 rows x 3 + next date = 16 slots)
    mkPage(5, 'POLICY AND REGULATION', BG, [
      ...[0, 1, 2, 3, 4].flatMap((i) => {
        const top = 382 + i * 148;
        const rowBg = i % 2 === 0 ? CARD : '#F5F9F8';
        const n = i + 1;
        return [
          { id: `sd_p6_r${n}_name`, pxX: 60, pxY: top + 28, pxW: 460, pxH: 34, pxFont: 21, rawToken: '[Policy / rule name]', label: `Policy ${n}`, maskBgHex: rowBg, textColorHex: INK, bold: true, maxChars: 40 } as PxSlotSpec,
          { id: `sd_p6_r${n}_who`, pxX: 60, pxY: top + 76, pxW: 460, pxH: 28, pxFont: 17, rawToken: '[Who it affects, one line]', label: `Policy ${n} Affected`, maskBgHex: rowBg, textColorHex: MUTED, maxChars: 52 } as PxSlotSpec,
          { id: `sd_p6_r${n}_st`, pxX: 552, pxY: top + 52, pxW: 200, pxH: 30, pxFont: 18, rawToken: '[Draft / live]', label: `Policy ${n} Status`, maskBgHex: rowBg, textColorHex: INK, fontFamily: 'Courier', maxChars: 18 } as PxSlotSpec,
        ];
      }),
      { id: 'sd_p6_next', pxX: 344, pxY: 1152, pxW: 620, pxH: 30, pxFont: 18, rawToken: '[DD MMM, body]', label: 'Next Regulatory Date', maskBgHex: BG, textColorHex: TEAL, fontFamily: 'Courier', bold: true, maxChars: 46 },
    ]),
    // Slide 7: Key Risks (5 rows x 3 = 15 slots)
    mkPage(6, 'KEY RISKS', BG, [
      ...[0, 1, 2, 3, 4].flatMap((i) => {
        const top = 264 + i * 194;
        const n = i + 1;
        return [
          { id: `sd_p7_r${n}_name`, pxX: 136, pxY: top + 24, pxW: 620, pxH: 34, pxFont: 22, rawToken: '[Risk name]', label: `Risk R${n} Name`, maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 48 } as PxSlotSpec,
          { id: `sd_p7_r${n}_trig`, pxX: 136, pxY: top + 74, pxW: 680, pxH: 30, pxFont: 18, rawToken: '[What triggers it, one line]', label: `Risk R${n} Trigger`, maskBgHex: CARD, textColorHex: MUTED, maxChars: 64 } as PxSlotSpec,
          { id: `sd_p7_r${n}_pct`, pxX: 786, pxY: top + 28, pxW: 228, pxH: 30, pxFont: 17, rawToken: '[ ]% profit at risk', label: `Risk R${n} Impact`, maskBgHex: CARD, textColorHex: RED, fontFamily: 'Courier', bold: true, align: 'right', maxChars: 24 } as PxSlotSpec,
        ];
      }),
    ]),
    // Slide 8: Leaders and Laggards (7 rows x 5 = 35 slots <= 40)
    mkPage(7, 'LEADERS AND LAGGARDS', BG, [
      ...[0, 1, 2, 3, 4, 5, 6].flatMap((i) => {
        const top = 382 + Math.round(i * 112.8);
        const rowBg = i % 2 === 0 ? CARD : '#F5F9F8';
        const n = i + 1;
        const retColor = i < 4 ? GREEN : RED;
        return [
          { id: `sd_p8_r${n}_co`, pxX: 58, pxY: top + 18, pxW: 300, pxH: 34, pxFont: 20, rawToken: `[Company ${n}]`, label: `Peer ${n}`, maskBgHex: rowBg, textColorHex: INK, bold: true, maxChars: 24 } as PxSlotSpec,
          { id: `sd_p8_r${n}_mc`, pxX: 394, pxY: top + 32, pxW: 120, pxH: 34, pxFont: 18, rawToken: '[ ]', label: `Peer ${n} Mkt Cap`, maskBgHex: rowBg, textColorHex: INK, fontFamily: 'Courier', align: 'center', maxChars: 12 } as PxSlotSpec,
          { id: `sd_p8_r${n}_pe`, pxX: 556, pxY: top + 32, pxW: 108, pxH: 34, pxFont: 18, rawToken: '[ ]x', label: `Peer ${n} P/E`, maskBgHex: rowBg, textColorHex: INK, fontFamily: 'Courier', align: 'center', maxChars: 10 } as PxSlotSpec,
          { id: `sd_p8_r${n}_roce`, pxX: 722, pxY: top + 32, pxW: 108, pxH: 34, pxFont: 18, rawToken: '[ ]%', label: `Peer ${n} ROCE`, maskBgHex: rowBg, textColorHex: INK, fontFamily: 'Courier', align: 'center', maxChars: 10 } as PxSlotSpec,
          { id: `sd_p8_r${n}_1y`, pxX: 954, pxY: top + 32, pxW: 80, pxH: 34, pxFont: 18, rawToken: '[ ]%', label: `Peer ${n} 1Y`, maskBgHex: rowBg, textColorHex: retColor, fontFamily: 'Courier', bold: true, align: 'right', maxChars: 10 } as PxSlotSpec,
        ];
      }),
    ]),
    // Slide 9: What To Track (4 indicators x 3 = 12 slots)
    mkPage(8, 'WHAT TO TRACK', BG, [
      ...[0, 1, 2, 3].flatMap((i) => {
        const top = 264 + i * 116;
        const n = i + 1;
        return [
          { id: `sd_p9_d${n}_name`, pxX: 72, pxY: top + 16, pxW: 720, pxH: 34, pxFont: 21, rawToken: `[Data point ${n}]`, label: `Track Metric ${n}`, maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 54 } as PxSlotSpec,
          { id: `sd_p9_d${n}_src`, pxX: 72, pxY: top + 62, pxW: 720, pxH: 26, pxFont: 16, rawToken: 'Source: [ ] · Frequency: [monthly]', label: `Track Metric ${n} Source`, maskBgHex: CARD, textColorHex: MUTED, fontFamily: 'Courier', maxChars: 56 } as PxSlotSpec,
          { id: `sd_p9_d${n}_now`, pxX: 896, pxY: top + 30, pxW: 112, pxH: 34, pxFont: 16, rawToken: '[ ] now', label: `Track Metric ${n} Reading`, maskBgHex: SOFT, textColorHex: TEAL, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 14 } as PxSlotSpec,
        ];
      }),
    ]),
  ];

  return hydrateTemplatePageCount({
    id: 'tpl_sd_master',
    name: 'Sectors Decoded Master',
    fileName: 'sectors_decoded_carousel_e94e145d.pdf',
    badge: 'SD',
    dayOfWeek: 'Thursday',
    seriesTitle: 'Sectors Decoded',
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
 * Friday — WT | The Weekly Tape (8 pages, exact match to the_weekly_tape_carousel_d8a4334e.pdf)
 */
export function buildWtMasterTemplate(syncedAtIso: string): CustomPdfTemplate {
  const BG = '#FDFAF3';
  const CARD = '#FFFFFF';
  const BLACK = '#0E0E0E';
  const YELLOW = '#F6BF00';
  const SOFT_Y = '#FEF6D8';
  const GREEN_TILE = '#DCF5E7';
  const RED_TILE = '#FDE5E8';
  const INK = '#111111';
  const MUTED = '#525252';
  const GREEN = '#15803D';
  const RED = '#C82834';

  const pages: PdfTemplatePageData[] = [
    // Slide 1: Cover — Scoreboard & 3 Drivers
    mkPage(0, 'COVER · THE WEEKLY SCOREBOARD', BG, [
      { id: 'wt_p1_date', pxX: 880, pxY: 56, pxW: 160, pxH: 26, pxFont: 16, rawToken: '[DD MMM YYYY]', label: 'Week Ended Date', maskBgHex: BLACK, textColorHex: '#A3A3A3', bindingType: 'METRIC', metricKey: 'asOfDate', fontFamily: 'Courier', align: 'right', maxChars: 20 },
      { id: 'wt_p1_ticker', pxX: 160, pxY: 112, pxW: 760, pxH: 28, pxFont: 18, rawToken: 'NIFTY [ ]% · SENSEX [ ]% · FII Rs [ ] cr · BRENT $[ ]', label: 'Yellow Tape Ticker Strip', maskBgHex: YELLOW, textColorHex: BLACK, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 72 },
      { id: 'wt_p1_hl', pxX: 46, pxY: 180, pxW: 970, pxH: 66, pxFont: 48, rawToken: '[THE WEEK IN ONE LINE.]', label: 'Cover Main Headline', maskBgHex: BG, textColorHex: INK, fontFamily: 'Times', bold: true, maxChars: 44 },
      { id: 'wt_p1_sub', pxX: 46, pxY: 256, pxW: 960, pxH: 36, pxFont: 21, rawToken: '[One-sentence summary: the story behind the numbers.]', label: 'Cover Sub-Summary', maskBgHex: BG, textColorHex: MUTED, maxChars: 86 },
      ...[0, 1, 2, 3, 4, 5].flatMap((r) => {
        const y = 412 + r * 64;
        const rowBg = r % 2 === 0 ? CARD : BG;
        const keys = ['nifty', 'sensex', 'bnk', 'fii', 'dii', 'brent'][r];
        const chgColor = r === 2 || r === 5 ? RED : GREEN;
        return [
          { id: `wt_p1_sb_${keys}_c`, pxX: 526, pxY: y, pxW: 188, pxH: 32, pxFont: 18, rawToken: '[ ]', label: `${keys.toUpperCase()} Close`, maskBgHex: rowBg, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 16 } as PxSlotSpec,
          { id: `wt_p1_sb_${keys}_w`, pxX: 904, pxY: y, pxW: 126, pxH: 32, pxFont: 18, rawToken: '[ ]%', label: `${keys.toUpperCase()} Week Chg`, maskBgHex: rowBg, textColorHex: chgColor, fontFamily: 'Courier', bold: true, align: 'right', maxChars: 12 } as PxSlotSpec,
        ];
      }),
      { id: 'wt_p1_d1_t', pxX: 122, pxY: 904, pxW: 900, pxH: 32, pxFont: 21, rawToken: '[Driver 1: one line]', label: 'Driver 1 Title', maskBgHex: BG, textColorHex: INK, bold: true, maxChars: 68 },
      { id: 'wt_p1_d1_s', pxX: 122, pxY: 938, pxW: 900, pxH: 26, pxFont: 17, rawToken: '[Why it matters, in plain English]', label: 'Driver 1 Detail', maskBgHex: BG, textColorHex: MUTED, maxChars: 80 },
      { id: 'wt_p1_d2_t', pxX: 122, pxY: 982, pxW: 900, pxH: 32, pxFont: 21, rawToken: '[Driver 2: one line]', label: 'Driver 2 Title', maskBgHex: BG, textColorHex: INK, bold: true, maxChars: 68 },
      { id: 'wt_p1_d2_s', pxX: 122, pxY: 1016, pxW: 900, pxH: 26, pxFont: 17, rawToken: '[Why it matters, in plain English]', label: 'Driver 2 Detail', maskBgHex: BG, textColorHex: MUTED, maxChars: 80 },
      { id: 'wt_p1_d3_t', pxX: 122, pxY: 1060, pxW: 900, pxH: 32, pxFont: 21, rawToken: '[Driver 3: one line]', label: 'Driver 3 Title', maskBgHex: BG, textColorHex: INK, bold: true, maxChars: 68 },
      { id: 'wt_p1_d3_s', pxX: 122, pxY: 1094, pxW: 900, pxH: 26, pxFont: 17, rawToken: '[Why it matters, in plain English]', label: 'Driver 3 Detail', maskBgHex: BG, textColorHex: MUTED, maxChars: 80 },
      { id: 'wt_p1_next', pxX: 196, pxY: 1180, pxW: 816, pxH: 30, pxFont: 18, rawToken: '[Key event or data release to watch]', label: 'Next Week Trigger', maskBgHex: SOFT_Y, textColorHex: INK, maxChars: 74 },
    ]),
    // Slide 2: Full Scoreboard (8 rows x 3 = 24 slots)
    mkPage(1, 'THE SCOREBOARD', BG, [
      ...[0, 1, 2, 3, 4, 5, 6, 7].flatMap((r) => {
        const y = 354 + r * 116;
        const rowBg = r % 2 === 0 ? CARD : BG;
        const keys = ['n50', 'snx', 'bnk', 'mid', 'sml', 'vix', 'fx', 'gld'][r];
        const isRed = r === 2 || r === 5 || r === 6;
        const col = isRed ? RED : GREEN;
        return [
          { id: `wt_p2_${keys}_c`, pxX: 460, pxY: y, pxW: 160, pxH: 34, pxFont: 20, rawToken: '[ ]', label: `${keys.toUpperCase()} Close`, maskBgHex: rowBg, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 14 } as PxSlotSpec,
          { id: `wt_p2_${keys}_w`, pxX: 700, pxY: y, pxW: 120, pxH: 34, pxFont: 20, rawToken: '[ ]%', label: `${keys.toUpperCase()} Week`, maskBgHex: rowBg, textColorHex: col, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 12 } as PxSlotSpec,
          { id: `wt_p2_${keys}_m`, pxX: 912, pxY: y, pxW: 114, pxH: 34, pxFont: 20, rawToken: '[ ]%', label: `${keys.toUpperCase()} Month`, maskBgHex: rowBg, textColorHex: col, fontFamily: 'Courier', bold: true, align: 'right', maxChars: 12 } as PxSlotSpec,
        ];
      }),
    ]),
    // Slide 3: Sector Heatmap (12 tiles x 2 = 24 slots)
    mkPage(2, 'SECTOR HEATMAP', BG, [
      ...[
        { id: 'it', r: 0, c: 0, up: true },
        { id: 'bnk', r: 0, c: 1, up: true },
        { id: 'auto', r: 0, c: 2, up: false },
        { id: 'pharma', r: 1, c: 0, up: true },
        { id: 'fmcg', r: 1, c: 1, up: false },
        { id: 'metal', r: 1, c: 2, up: false },
        { id: 'energy', r: 2, c: 0, up: true },
        { id: 'realty', r: 2, c: 1, up: false },
        { id: 'psu', r: 2, c: 2, up: true },
        { id: 'infra', r: 3, c: 0, up: true },
        { id: 'media', r: 3, c: 1, up: false },
        { id: 'fin', r: 3, c: 2, up: true },
      ].flatMap((t) => {
        const x = 66 + t.c * 332;
        const y = 374 + t.r * 234;
        const bg = t.up ? GREEN_TILE : RED_TILE;
        const fg = t.up ? GREEN : RED;
        return [
          { id: `wt_p3_${t.id}_p`, pxX: x, pxY: y, pxW: 200, pxH: 52, pxFont: 38, rawToken: '[ ]%', label: `${t.id.toUpperCase()} %`, maskBgHex: bg, textColorHex: fg, fontFamily: 'Courier', bold: true, maxChars: 10 } as PxSlotSpec,
          { id: `wt_p3_${t.id}_m`, pxX: x, pxY: y + 66, pxW: 260, pxH: 28, pxFont: 17, rawToken: '[Top mover]', label: `${t.id.toUpperCase()} Mover`, maskBgHex: bg, textColorHex: MUTED, maxChars: 24 } as PxSlotSpec,
        ];
      }),
    ]),
    // Slide 4: Who Was Buying (4 bars + What It Means)
    mkPage(3, 'WHO WAS BUYING · FII VS DII', BG, [
      { id: 'wt_p4_fii_w', pxX: 116, pxY: 336, pxW: 160, pxH: 32, pxFont: 20, rawToken: '[ ]', label: 'FII Week Net', maskBgHex: CARD, textColorHex: GREEN, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 16 },
      { id: 'wt_p4_dii_w', pxX: 336, pxY: 650, pxW: 160, pxH: 32, pxFont: 20, rawToken: '[ ]', label: 'DII Week Net', maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 16 },
      { id: 'wt_p4_fii_m', pxX: 556, pxY: 758, pxW: 160, pxH: 32, pxFont: 20, rawToken: '[ ]', label: 'FII Month Net', maskBgHex: CARD, textColorHex: RED, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 16 },
      { id: 'wt_p4_dii_m', pxX: 778, pxY: 286, pxW: 160, pxH: 32, pxFont: 20, rawToken: '[ ]', label: 'DII Month Net', maskBgHex: CARD, textColorHex: GREEN, fontFamily: 'Courier', bold: true, align: 'center', maxChars: 16 },
      { id: 'wt_p4_means', pxX: 70, pxY: 984, pxW: 940, pxH: 96, pxFont: 22, rawToken: '[One or two lines: who absorbed the selling...]', label: 'Flow Read-Through', maskBgHex: SOFT_Y, textColorHex: INK, maxChars: 135 },
    ]),
    // Slide 5: The 3 Stories Unpacked (3 x 4 = 12 slots)
    mkPage(4, 'THE 3 STORIES, UNPACKED', BG, [
      ...[0, 1, 2].flatMap((i) => {
        const top = 322 + i * 314;
        const n = i + 1;
        return [
          { id: `wt_p5_s${n}_hl`, pxX: 136, pxY: top + 28, pxW: 870, pxH: 40, pxFont: 25, rawToken: '[Story headline]', label: `Story ${n} Headline`, maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 62 } as PxSlotSpec,
          { id: `wt_p5_s${n}_wh`, pxX: 136, pxY: top + 116, pxW: 870, pxH: 36, pxFont: 20, rawToken: '[One plain-English line]', label: `Story ${n} What Happened`, maskBgHex: CARD, textColorHex: INK, maxChars: 76 } as PxSlotSpec,
          { id: `wt_p5_s${n}_so`, pxX: 136, pxY: top + 204, pxW: 870, pxH: 34, pxFont: 20, rawToken: '[What it means for a retail investor]', label: `Story ${n} So What`, maskBgHex: CARD, textColorHex: INK, maxChars: 76 } as PxSlotSpec,
          { id: `wt_p5_s${n}_tag`, pxX: 146, pxY: top + 252, pxW: 360, pxH: 26, pxFont: 16, rawToken: '[Sector / stocks affected]', label: `Story ${n} Tag`, maskBgHex: SOFT_Y, textColorHex: INK, bold: true, maxChars: 34 } as PxSlotSpec,
        ];
      }),
    ]),
    // Slide 6: Global Cues (6 cards x 2 + Link = 13 slots)
    mkPage(5, 'GLOBAL CUES', BG, [
      ...[
        { id: 'dow', c: 0, r: 0, up: true },
        { id: 'ndq', c: 1, r: 0, up: true },
        { id: 'brt', c: 0, r: 1, up: false },
        { id: 'gld', c: 1, r: 1, up: true },
        { id: 'dxy', c: 0, r: 2, up: false },
        { id: 'us10', c: 1, r: 2, up: false },
      ].flatMap((g) => {
        const x = 70 + g.c * 508;
        const y = 348 + g.r * 260;
        const col = g.up ? GREEN : RED;
        return [
          { id: `wt_p6_${g.id}_v`, pxX: x, pxY: y, pxW: 410, pxH: 56, pxFont: 38, rawToken: '[ ]', label: `${g.id.toUpperCase()} Level`, maskBgHex: CARD, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 18 } as PxSlotSpec,
          { id: `wt_p6_${g.id}_c`, pxX: x + 36, pxY: y + 84, pxW: 360, pxH: 30, pxFont: 19, rawToken: '[ ]% this week', label: `${g.id.toUpperCase()} Weekly Chg`, maskBgHex: CARD, textColorHex: col, fontFamily: 'Courier', bold: true, maxChars: 24 } as PxSlotSpec,
        ];
      }),
      { id: 'wt_p6_link', pxX: 70, pxY: 1126, pxW: 940, pxH: 38, pxFont: 21, rawToken: '[One line: which global cue matters most for Dalal Street]', label: 'Link to India', maskBgHex: SOFT_Y, textColorHex: INK, bold: true, maxChars: 88 },
    ]),
    // Slide 7: Week Ahead (5 days x 3 + earnings = 16 slots)
    mkPage(6, 'WEEK AHEAD', BG, [
      ...[0, 1, 2, 3, 4].flatMap((i) => {
        const top = 264 + i * 184;
        const n = i + 1;
        return [
          { id: `wt_p7_d${n}_dt`, pxX: 54, pxY: top + 100, pxW: 110, pxH: 26, pxFont: 15, rawToken: '[DD MMM]', label: `Day ${n} Date`, maskBgHex: BLACK, textColorHex: '#D4D4D4', fontFamily: 'Courier', align: 'center', maxChars: 10 } as PxSlotSpec,
          { id: `wt_p7_d${n}_ev`, pxX: 196, pxY: top + 28, pxW: 816, pxH: 36, pxFont: 22, rawToken: '[Event: data release / policy / earnings]', label: `Day ${n} Event`, maskBgHex: CARD, textColorHex: INK, bold: true, maxChars: 64 } as PxSlotSpec,
          { id: `wt_p7_d${n}_wh`, pxX: 358, pxY: top + 82, pxW: 650, pxH: 28, pxFont: 18, rawToken: '[one line]', label: `Day ${n} Why It Matters`, maskBgHex: CARD, textColorHex: MUTED, maxChars: 66 } as PxSlotSpec,
        ];
      }),
      { id: 'wt_p7_earn', pxX: 260, pxY: 1190, pxW: 720, pxH: 30, pxFont: 19, rawToken: '[Co. A] · [Co. B] · [Co. C]', label: 'Earnings To Watch', maskBgHex: BG, textColorHex: INK, fontFamily: 'Courier', bold: true, maxChars: 54 },
    ]),
    // Slide 8: The Takeaway
    mkPage(7, 'THE TAKEAWAY', BG, [
      { id: 'wt_p8_takeaway', pxX: 74, pxY: 318, pxW: 930, pxH: 150, pxFont: 36, rawToken: '[One-sentence takeaway: who is in control of the tape, and what to do with that.]', label: 'Final Weekly Takeaway', maskBgHex: BLACK, textColorHex: '#FFFFFF', fontFamily: 'Times', bold: true, maxChars: 115 },
    ]),
  ];

  return hydrateTemplatePageCount({
    id: 'tpl_wt_master',
    name: 'The Weekly Tape Master',
    fileName: 'the_weekly_tape_carousel_d8a4334e.pdf',
    badge: 'WT',
    dayOfWeek: 'Friday',
    seriesTitle: 'The Weekly Tape',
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
 * Saturday — UT | Unlearning Technicals Masterclass (9 pages, exact 810x1012.5 pt match to Unlearning_Technicals_Template_37160e5f.pdf)
 * Preserves the authentic UT logo, red lesson badges, dark candlestick chart modules & Swipe CTA untouched!
 */
export function buildUtMasterTemplate(syncedAtIso: string): CustomPdfTemplate {
  const WHITE = '#FFFFFF';
  const NAVY = '#1A2234';
  const CORAL = '#E5484D';
  const SLATE = '#334155';
  const MUTED = '#64748B';

  const pages: PdfTemplatePageData[] = [
    // Page 1: Cover
    {
      pageIndex: 0,
      width: UT_W,
      height: UT_H,
      pagePdfBase64: '',
      bgHintHex: WHITE,
      slideTitle: 'COVER · COMPLETE MASTERCLASS',
      slots: [
        utSlot(0, { id: 'ut_p1_topic', rawToken: 'RSI', label: 'Masterclass Indicator / Concept', x: 46, y: 532, width: 320, height: 60, fontSize: 56, fontFamily: 'Times', bold: true, maskBgHex: WHITE, textColorHex: CORAL, bindingType: 'AI_NARRATIVE', maxChars: 18 }),
        utSlot(0, { id: 'ut_p1_sub', rawToken: 'From retail 70/30 traps to institutional momentum execution.', label: 'Cover Subtitle', x: 46, y: 354, width: 520, height: 76, fontSize: 25, maskBgHex: WHITE, textColorHex: SLATE, bindingType: 'AI_NARRATIVE', maxChars: 74 }),
      ],
    },
    // Page 2: Day 01 Lesson 1
    {
      pageIndex: 1,
      width: UT_W,
      height: UT_H,
      pagePdfBase64: '',
      bgHintHex: WHITE,
      slideTitle: 'DAY 01 · THE 70/30 TRAP',
      slots: [
        utSlot(1, { id: 'ut_l1_tag', rawToken: 'DAY 01 · THE 70/30 TRAP', label: 'Lesson 1 Kicker', x: 109, y: 932, width: 420, height: 26, fontSize: 15, bold: true, maskBgHex: WHITE, textColorHex: MUTED, bindingType: 'AI_NARRATIVE', maxChars: 42 }),
        utSlot(1, { id: 'ut_l1_heading', rawToken: 'The 70/30 Trap', label: 'Lesson 1 Headline', x: 46, y: 834, width: 710, height: 74, fontSize: 48, fontFamily: 'Times', bold: true, maskBgHex: WHITE, textColorHex: NAVY, bindingType: 'AI_NARRATIVE', maxChars: 34 }),
        utSlot(1, { id: 'ut_l1_body', rawToken: '[Lesson 1 institutional breakdown]', label: 'Lesson 1 Breakdown', x: 46, y: 644, width: 720, height: 180, fontSize: 22, maskBgHex: WHITE, textColorHex: SLATE, bindingType: 'AI_NARRATIVE', maxChars: 215 }),
      ],
    },
    // Page 3: Day 02 Lesson 2
    {
      pageIndex: 2,
      width: UT_W,
      height: UT_H,
      pagePdfBase64: '',
      bgHintHex: WHITE,
      slideTitle: 'DAY 02 · THE REGIME SHIFT',
      slots: [
        utSlot(2, { id: 'ut_l2_tag', rawToken: 'DAY 02 · THE REGIME SHIFT', label: 'Lesson 2 Kicker', x: 109, y: 932, width: 420, height: 26, fontSize: 15, bold: true, maskBgHex: WHITE, textColorHex: MUTED, bindingType: 'AI_NARRATIVE', maxChars: 42 }),
        utSlot(2, { id: 'ut_l2_heading', rawToken: 'The Regime Shift', label: 'Lesson 2 Headline', x: 46, y: 834, width: 710, height: 74, fontSize: 48, fontFamily: 'Times', bold: true, maskBgHex: WHITE, textColorHex: NAVY, bindingType: 'AI_NARRATIVE', maxChars: 34 }),
        utSlot(2, { id: 'ut_l2_body', rawToken: '[Lesson 2 institutional breakdown]', label: 'Lesson 2 Breakdown', x: 46, y: 644, width: 720, height: 180, fontSize: 22, maskBgHex: WHITE, textColorHex: SLATE, bindingType: 'AI_NARRATIVE', maxChars: 215 }),
      ],
    },
    // Page 4: Day 03 Lesson 3
    {
      pageIndex: 3,
      width: UT_W,
      height: UT_H,
      pagePdfBase64: '',
      bgHintHex: WHITE,
      slideTitle: 'DAY 03 · THE 40-60 NO-TRADE ZONE',
      slots: [
        utSlot(3, { id: 'ut_l3_tag', rawToken: 'DAY 03 · THE 40-60 NO-TRADE ZONE', label: 'Lesson 3 Kicker', x: 109, y: 932, width: 450, height: 26, fontSize: 15, bold: true, maskBgHex: WHITE, textColorHex: MUTED, bindingType: 'AI_NARRATIVE', maxChars: 42 }),
        utSlot(3, { id: 'ut_l3_heading', rawToken: 'The 40-60 No-Trade Zone', label: 'Lesson 3 Headline', x: 46, y: 834, width: 710, height: 74, fontSize: 48, fontFamily: 'Times', bold: true, maskBgHex: WHITE, textColorHex: NAVY, bindingType: 'AI_NARRATIVE', maxChars: 34 }),
        utSlot(3, { id: 'ut_l3_body', rawToken: '[Lesson 3 institutional breakdown]', label: 'Lesson 3 Breakdown', x: 46, y: 676, width: 720, height: 148, fontSize: 22, maskBgHex: WHITE, textColorHex: SLATE, bindingType: 'AI_NARRATIVE', maxChars: 205 }),
      ],
    },
    // Page 5: Day 04 Lesson 4
    {
      pageIndex: 4,
      width: UT_W,
      height: UT_H,
      pagePdfBase64: '',
      bgHintHex: WHITE,
      slideTitle: 'DAY 04 · REGULAR VS HIDDEN DIVERGENCE',
      slots: [
        utSlot(4, { id: 'ut_l4_tag', rawToken: 'DAY 04 · STOP CALLING TOPS', label: 'Lesson 4 Kicker', x: 109, y: 932, width: 420, height: 26, fontSize: 15, bold: true, maskBgHex: WHITE, textColorHex: MUTED, bindingType: 'AI_NARRATIVE', maxChars: 42 }),
        utSlot(4, { id: 'ut_l4_heading', rawToken: 'Regular vs. Hidden Divergence', label: 'Lesson 4 Headline', x: 46, y: 782, width: 716, height: 126, fontSize: 48, fontFamily: 'Times', bold: true, maskBgHex: WHITE, textColorHex: NAVY, bindingType: 'AI_NARRATIVE', maxChars: 42 }),
        utSlot(4, { id: 'ut_l4_body', rawToken: '[Lesson 4 institutional breakdown]', label: 'Lesson 4 Breakdown', x: 46, y: 622, width: 720, height: 148, fontSize: 22, maskBgHex: WHITE, textColorHex: SLATE, bindingType: 'AI_NARRATIVE', maxChars: 205 }),
      ],
    },
    // Page 6: Day 05 Lesson 5
    {
      pageIndex: 5,
      width: UT_W,
      height: UT_H,
      pagePdfBase64: '',
      bgHintHex: WHITE,
      slideTitle: 'DAY 05 · THE FAILURE SWING',
      slots: [
        utSlot(5, { id: 'ut_l5_tag', rawToken: 'DAY 05 · THE FAILURE SWING', label: 'Lesson 5 Kicker', x: 109, y: 932, width: 420, height: 26, fontSize: 15, bold: true, maskBgHex: WHITE, textColorHex: MUTED, bindingType: 'AI_NARRATIVE', maxChars: 42 }),
        utSlot(5, { id: 'ut_l5_heading', rawToken: 'The Failure Swing', label: 'Lesson 5 Headline', x: 46, y: 834, width: 710, height: 74, fontSize: 48, fontFamily: 'Times', bold: true, maskBgHex: WHITE, textColorHex: NAVY, bindingType: 'AI_NARRATIVE', maxChars: 34 }),
        utSlot(5, { id: 'ut_l5_body', rawToken: '[Lesson 5 institutional breakdown]', label: 'Lesson 5 Breakdown', x: 46, y: 660, width: 720, height: 164, fontSize: 21, maskBgHex: WHITE, textColorHex: SLATE, bindingType: 'AI_NARRATIVE', maxChars: 215 }),
      ],
    },
    // Page 7: Day 06 Lesson 6 (Calibration Cards)
    {
      pageIndex: 6,
      width: UT_W,
      height: UT_H,
      pagePdfBase64: '',
      bgHintHex: WHITE,
      slideTitle: 'DAY 06 · LOOKBACK CALIBRATION',
      slots: [
        utSlot(6, { id: 'ut_l6_tag', rawToken: 'DAY 06 · SETTINGS FROM 1978', label: 'Lesson 6 Kicker', x: 109, y: 932, width: 440, height: 26, fontSize: 15, bold: true, maskBgHex: WHITE, textColorHex: MUTED, bindingType: 'AI_NARRATIVE', maxChars: 42 }),
        utSlot(6, { id: 'ut_l6_heading', rawToken: 'Lookback Calibration', label: 'Lesson 6 Headline', x: 46, y: 834, width: 710, height: 74, fontSize: 48, fontFamily: 'Times', bold: true, maskBgHex: WHITE, textColorHex: NAVY, bindingType: 'AI_NARRATIVE', maxChars: 34 }),
        utSlot(6, { id: 'ut_l6_fast', rawToken: 'RSI (2-5)', label: 'Fast Setting', x: 540, y: 756, width: 200, height: 38, fontSize: 28, fontFamily: 'Times', bold: true, align: 'right', maskBgHex: WHITE, textColorHex: CORAL, bindingType: 'AI_NARRATIVE', maxChars: 18 }),
        utSlot(6, { id: 'ut_l6_swing', rawToken: 'RSI (14)', label: 'Swing Setting', x: 540, y: 590, width: 200, height: 38, fontSize: 28, fontFamily: 'Times', bold: true, align: 'right', maskBgHex: WHITE, textColorHex: CORAL, bindingType: 'AI_NARRATIVE', maxChars: 18 }),
        utSlot(6, { id: 'ut_l6_macro', rawToken: 'RSI (21-28)', label: 'Macro Setting', x: 540, y: 424, width: 200, height: 38, fontSize: 28, fontFamily: 'Times', bold: true, align: 'right', maskBgHex: WHITE, textColorHex: CORAL, bindingType: 'AI_NARRATIVE', maxChars: 18 }),
        utSlot(6, { id: 'ut_l6_rule', rawToken: 'The calibration rule...', label: 'Calibration Rule', x: 46, y: 212, width: 720, height: 102, fontSize: 22, maskBgHex: WHITE, textColorHex: SLATE, bindingType: 'AI_NARRATIVE', maxChars: 155 }),
      ],
    },
    // Page 8: Day 07 Lesson 7 (Synthesis)
    {
      pageIndex: 7,
      width: UT_W,
      height: UT_H,
      pagePdfBase64: '',
      bgHintHex: WHITE,
      slideTitle: 'DAY 07 · SYNTHESIS',
      slots: [
        utSlot(7, { id: 'ut_l7_tag', rawToken: 'DAY 07 · SYNTHESIS', label: 'Lesson 7 Kicker', x: 109, y: 932, width: 420, height: 26, fontSize: 15, bold: true, maskBgHex: WHITE, textColorHex: MUTED, bindingType: 'AI_NARRATIVE', maxChars: 42 }),
        utSlot(7, { id: 'ut_l7_heading', rawToken: 'Stop Trading Indicators Like a Slot Machine', label: 'Lesson 7 Headline', x: 46, y: 788, width: 716, height: 120, fontSize: 48, fontFamily: 'Times', bold: true, maskBgHex: WHITE, textColorHex: NAVY, bindingType: 'AI_NARRATIVE', maxChars: 48 }),
        utSlot(7, { id: 'ut_l7_sub', rawToken: 'Align momentum velocity with macro regime structure and strict ATR-based risk limits.', label: 'Synthesis Sub-Thesis', x: 46, y: 688, width: 716, height: 76, fontSize: 23, maskBgHex: WHITE, textColorHex: SLATE, bindingType: 'AI_NARRATIVE', maxChars: 105 }),
        utSlot(7, { id: 'ut_l7_p1', rawToken: '-> Velocity not value', label: 'Principle 1', x: 46, y: 580, width: 716, height: 38, fontSize: 26, bold: true, maskBgHex: WHITE, textColorHex: NAVY, bindingType: 'AI_NARRATIVE', maxChars: 56 }),
        utSlot(7, { id: 'ut_l7_p2', rawToken: '-> Regime over static lines', label: 'Principle 2', x: 46, y: 539, width: 716, height: 38, fontSize: 26, bold: true, maskBgHex: WHITE, textColorHex: NAVY, bindingType: 'AI_NARRATIVE', maxChars: 56 }),
        utSlot(7, { id: 'ut_l7_p3', rawToken: '-> No-trade zone 40-60', label: 'Principle 3', x: 46, y: 498, width: 716, height: 38, fontSize: 26, bold: true, maskBgHex: WHITE, textColorHex: NAVY, bindingType: 'AI_NARRATIVE', maxChars: 56 }),
        utSlot(7, { id: 'ut_l7_p4', rawToken: '-> Divergence as speed bump or springboard', label: 'Principle 4', x: 46, y: 457, width: 716, height: 38, fontSize: 26, bold: true, maskBgHex: WHITE, textColorHex: NAVY, bindingType: 'AI_NARRATIVE', maxChars: 56 }),
        utSlot(7, { id: 'ut_l7_p5', rawToken: '-> Failure swing as the trigger', label: 'Principle 5', x: 46, y: 416, width: 716, height: 38, fontSize: 26, bold: true, maskBgHex: WHITE, textColorHex: NAVY, bindingType: 'AI_NARRATIVE', maxChars: 56 }),
        utSlot(7, { id: 'ut_l7_p6', rawToken: '-> Settings matched to volatility', label: 'Principle 6', x: 46, y: 375, width: 716, height: 38, fontSize: 26, bold: true, maskBgHex: WHITE, textColorHex: NAVY, bindingType: 'AI_NARRATIVE', maxChars: 56 }),
      ],
    },
    // Page 9: Outro CTA
    {
      pageIndex: 8,
      width: UT_W,
      height: UT_H,
      pagePdfBase64: '',
      bgHintHex: WHITE,
      slideTitle: 'OUTRO · FOLLOW FOR MORE INSIGHTS',
      slots: [
        utSlot(8, { id: 'ut_p9_cta', rawToken: 'Which indicator should we dismantle next? Comment below.', label: 'Outro Question CTA', x: 46, y: 410, width: 716, height: 38, fontSize: 23, bold: true, maskBgHex: WHITE, textColorHex: NAVY, bindingType: 'AI_NARRATIVE', maxChars: 72 }),
      ],
    },
  ];

  return hydrateTemplatePageCount({
    id: 'tpl_ut_master',
    name: 'Unlearning Technicals 7-Lesson Master',
    fileName: 'Unlearning_Technicals_Template_37160e5f.pdf',
    badge: 'UT',
    dayOfWeek: 'Saturday',
    seriesTitle: 'Unlearning Technicals Masterclass',
    brandPresetId: 'unlearning_technicals',
    pageCount: pages.length,
    pageWidth: UT_W,
    pageHeight: UT_H,
    totalSlots: 0,
    isSeedTemplate: true,
    createdAtIso: syncedAtIso,
    updatedAtIso: syncedAtIso,
    pages,
  });
}
