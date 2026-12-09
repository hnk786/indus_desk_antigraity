import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import {
  buildMasterTemplatePdfBytes,
  computeContrastingTextHex,
  detectBracketTokensInTextItems,
  exportFilledCarouselPdf,
  fitTextToCharBudget,
  medianRgbColor,
  resolveDeskMetricValue,
  sanitizePdfText,
  splitPdfIntoPageChunks,
  WEEKLY_EDITORIAL_SCHEDULE,
  type PdfJsTextItemLike,
} from './pdfTemplateEngine';
import { buildCarouselVectorSpec } from './carouselVectorOverlays';
import { getStrictSectorPeers } from '../data/masterCarouselSlotCopy';
import { buildSeedDataset } from '../data/seedDataset';

test('WEEKLY_EDITORIAL_SCHEDULE binds all 6 Mon-Sat badges accurately', () => {
  const mapped = WEEKLY_EDITORIAL_SCHEDULE.map((s) => `${s.dayOfWeek}:${s.badge}`);
  assert.deepEqual(mapped, [
    'Monday:HH',
    'Tuesday:BBB',
    'Wednesday:IX',
    'Thursday:SD',
    'Friday:WT',
    'Saturday:UT',
  ]);
});

test('sanitizePdfText converts Rupee, dashes, arrows, and smart quotes into WinAnsi-safe ASCII', () => {
  const input = '₹4,287 — Bull → ₹5,058 • “ROCE ≥ 25%” × 2…';
  const out = sanitizePdfText(input);
  assert.equal(out.includes('₹'), false);
  assert.equal(out.includes('—'), false);
  assert.equal(out.includes('→'), false);
  assert.match(out, /Rs\. 4,287 - Bull -> Rs\. 5,058 - "ROCE >= 25%" x 2\.\.\./);
});

test('computeContrastingTextHex and medianRgbColor choose legible foregrounds', () => {
  assert.equal(computeContrastingTextHex('#FAF9F6'), '#0F172A');
  assert.equal(computeContrastingTextHex('#0A1628'), '#FAF8F5');
  assert.equal(computeContrastingTextHex('#7C1D38'), '#FAF8F5');
  assert.equal(
    medianRgbColor([
      [250, 249, 246],
      [10, 10, 10],
      [250, 249, 246],
    ]),
    '#FAF9F6'
  );
});

test('detectBracketTokensInTextItems finds single and split bracket placeholders with inferred bindings', () => {
  const items: PdfJsTextItemLike[] = [
    { str: 'Report Date: [DD MMM YYYY]', transform: [11, 0, 0, 11, 36, 610], width: 170, height: 13, fontName: 'Courier-Bold' },
    { str: '[COMPANY]', transform: [20, 0, 0, 20, 36, 540], width: 135, height: 24, fontName: 'Helvetica-Bold' },
    { str: 'FII Net Flow: Rs [ ] cr', transform: [14, 0, 0, 14, 36, 470], width: 185, height: 17, fontName: 'Helvetica' },
    { str: 'ROCE: [ ]%', transform: [14, 0, 0, 14, 36, 420], width: 95, height: 17, fontName: 'Helvetica' },
    // Split PDF text run where '[' and 'One-line reason]' are emitted as two separate operators
    { str: '[', transform: [12, 0, 0, 12, 36, 350], width: 5, height: 14, fontName: 'Helvetica' },
    { str: 'One-line reason]', transform: [12, 0, 0, 12, 41, 350], width: 110, height: 14, fontName: 'Helvetica' },
    { str: 'Peer Leader: [Co. A]', transform: [12, 0, 0, 12, 36, 290], width: 140, height: 14, fontName: 'Helvetica' },
  ];

  const slots = detectBracketTokensInTextItems(items, 540, 675, 0);
  assert.equal(slots.length, 6);

  const byToken = new Map(slots.map((s) => [s.rawToken, s]));
  assert.equal(byToken.get('[DD MMM YYYY]')?.metricKey, 'asOfDate');
  assert.equal(byToken.get('[COMPANY]')?.metricKey, 'companyName');
  assert.equal(byToken.get('Rs [ ] cr')?.metricKey, 'fiiNet');
  assert.equal(byToken.get('[ ]%')?.metricKey, 'rocePct');
  assert.equal(byToken.get('[One-line reason]')?.bindingType, 'AI_NARRATIVE');
  assert.equal(byToken.get('[Co. A]')?.metricKey, 'peerA');

  for (const s of slots) {
    assert.ok(s.x >= 4 && s.x < 540);
    assert.ok(s.y >= 4 && s.y < 675);
    assert.ok(s.width >= 48);
    assert.ok(s.height >= 10);
  }
});

test('resolveDeskMetricValue pulls real live values from dataset', () => {
  const dataset = buildSeedDataset();
  const cmp = resolveDeskMetricValue('cmp', dataset, 'TCS');
  const fii = resolveDeskMetricValue('fiiNet', dataset, 'TCS');
  const brent = resolveDeskMetricValue('brentCrude', dataset, 'TCS');
  const usd = resolveDeskMetricValue('usdInr', dataset, 'TCS');

  assert.match(cmp, /^Rs\. /);
  assert.match(fii, /^[+-]Rs\. .* cr$/);
  assert.match(brent, /^\$\d+\.\d{2}\/bbl$/);
  assert.match(usd, /^\d+\.\d{2}$/);
});

test('all 6 official bundled master PDFs match exact slide counts, Firestore slot caps, and pdf-lib export round-trip', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { getTemplateMasterAssetUrl } = await import('./pdfTemplateEngine');

  const dataset = buildSeedDataset();
  const expectedCounts: Record<string, number> = {
    HH: 8,
    BBB: 10,
    IX: 10,
    SD: 9,
    WT: 8,
    UT: 9,
  };

  for (const [badge, expectedPages] of Object.entries(expectedCounts)) {
    const tpl = dataset.customPdfTemplates.find((t) => t.badge === badge);
    const deck = dataset.scheduledCarousels.find((d) => d.badge === badge);
    assert.ok(tpl, `Master template ${badge} must exist`);
    assert.ok(deck, `Scheduled deck ${badge} must exist`);
    assert.equal(tpl.pageCount, expectedPages, `${badge} pageCount must equal ${expectedPages}`);
    assert.ok(tpl.pageCount <= 24, `${badge} must respect Firestore 24-page rule`);
    assert.ok(tpl.totalSlots <= 300, `${badge} totalSlots (${tpl.totalSlots}) must stay <= 300`);
    for (const p of tpl.pages) {
      assert.ok(
        p.slots.length <= 40,
        `${badge} slide ${p.pageIndex + 1} has ${p.slots.length} slots (must be <= 40)`
      );
      for (const s of p.slots) {
        assert.ok(
          typeof deck.filledSlots[s.id] === 'string' && deck.filledSlots[s.id].trim().length > 0,
          `${badge} slot ${s.id} must have non-empty deterministic default value`
        );
      }
    }

    const assetUrl = getTemplateMasterAssetUrl(tpl);
    assert.ok(assetUrl, `${badge} must resolve an official master PDF asset URL`);
    const diskPath = path.join(process.cwd(), 'public', assetUrl.replace(/^\//, ''));
    assert.ok(fs.existsSync(diskPath), `${badge} master PDF must exist on disk at ${diskPath}`);
    const rawBytes = new Uint8Array(fs.readFileSync(diskPath));
    const srcDoc = await PDFDocument.load(rawBytes, { ignoreEncryption: true });
    assert.equal(srcDoc.getPageCount(), expectedPages, `${badge} real PDF on disk must have ${expectedPages} pages`);

    const exportedBytes = await exportFilledCarouselPdf({
      template: tpl,
      filledValues: deck.filledSlots,
      originalPdfBytes: rawBytes,
    });
    assert.equal(Buffer.from(exportedBytes.slice(0, 5)).toString('ascii'), '%PDF-');
    const parsedOut = await PDFDocument.load(exportedBytes);
    assert.equal(parsedOut.getPageCount(), expectedPages, `${badge} exported PDF must preserve ${expectedPages} pages`);
  }
});

test('buildMasterTemplatePdfBytes and splitPdfIntoPageChunks stay under 1 MiB Firestore ceiling', async () => {
  const dataset = buildSeedDataset();
  const satTemplate = dataset.customPdfTemplates.find((t) => t.badge === 'UT');
  assert.ok(satTemplate);
  const masterBytes = await buildMasterTemplatePdfBytes(satTemplate);
  assert.equal(Buffer.from(masterBytes.slice(0, 5)).toString('ascii'), '%PDF-');

  const chunks = await splitPdfIntoPageChunks(masterBytes);
  assert.equal(chunks.length, 9);
  for (const chunk of chunks) {
    assert.ok(chunk.byteLength > 200);
    assert.ok(chunk.pagePdfBase64.length < 740_000, 'Each Firestore page chunk must stay well under 1 MiB');
  }
});

test('sanitizePdfText strips LaTeX & Markdown delimiters while preserving genuine USD prices', () => {
  const input =
    'Domestic SIPs (> $\\text{Rs. 25,000 cr/mo}$) support **$P/E$** at $\\sim 18\\%$ while Brent trades between $80/bbl and $90.7/bbl (~65 bps impact).';
  const out = sanitizePdfText(input);
  assert.equal(out.includes('\\text'), false);
  assert.equal(out.includes('\\sim'), false);
  assert.equal(out.includes('~'), false);
  assert.equal(out.includes('**'), false);
  assert.ok(out.includes('Rs. 25,000 cr/mo'));
  assert.ok(out.includes('P/E'));
  assert.ok(out.includes('18%'));
  assert.ok(out.includes('$80/bbl and $90.7/bbl'), `Expected USD prices preserved, got: ${out}`);
});

test('fitTextToCharBudget ends on clean sentence or whole-word boundaries with zero ellipsis', () => {
  const twoSentences = 'Institutional delivery rose above 65%. Margin expansion supports a 28x multiple.';
  const fittedSentence = fitTextToCharBudget(twoSentences, 48);
  assert.equal(fittedSentence, 'Institutional delivery rose above 65%.');
  assert.equal(fittedSentence.includes('...'), false);

  const singleLong = 'Premium SUV mix and rural tractor recovery drive strong multi-year ROCE expansion across OEMs';
  const fittedWord = fitTextToCharBudget(singleLong, 54);
  assert.ok(fittedWord.length <= 54);
  assert.equal(fittedWord.includes('...'), false);
  assert.equal(fittedWord.endsWith('roce'), false);
  assert.ok(singleLong.startsWith(fittedWord), `Must not slice mid-word: ${fittedWord}`);
});

test('detectBracketTokensInTextItems merges split bracket/OCR runs with +4pt horizontal and +2pt vertical padding', () => {
  const items: PdfJsTextItemLike[] = [
    { str: '[Company', transform: [14, 0, 0, 14, 60, 500], width: 62, height: 16, fontName: 'Helvetica' },
    { str: 'Name', transform: [14, 0, 0, 14, 126, 500], width: 38, height: 16, fontName: 'Helvetica' },
    { str: ']', transform: [14, 0, 0, 14, 165, 500], width: 6, height: 16, fontName: 'Helvetica' },
    { str: '[Timing:', transform: [12, 0, 0, 12, 60, 420], width: 52, height: 14, fontName: 'Courier' },
    { str: '2 Qtrs', transform: [12, 0, 0, 12, 116, 420], width: 42, height: 14, fontName: 'Courier' },
    { str: '」', transform: [12, 0, 0, 12, 159, 420], width: 8, height: 14, fontName: 'Courier' },
    { str: '[Size:', transform: [12, 0, 0, 12, 60, 360], width: 40, height: 14, fontName: 'Courier' },
    { str: '15%', transform: [12, 0, 0, 12, 102, 360], width: 24, height: 14, fontName: 'Courier' },
    { str: 'LJ', transform: [12, 0, 0, 12, 127, 360], width: 12, height: 14, fontName: 'Courier' },
  ];

  const slots = detectBracketTokensInTextItems(items, 777.6, 972, 0);
  assert.equal(slots.length, 3);
  assert.equal(slots[0].x, 56, 'Horizontal padding should expand left by 4pt');
  assert.ok(slots[0].width >= 119, 'Merged width must cover entire split token + 8pt padding');
  assert.ok(slots[0].height >= 20, 'Vertical padding should add 4pt total height');
  assert.match(slots[1].rawToken, /\[Timing:\s*2 Qtrs\]/);
  assert.match(slots[2].rawToken, /\[Size:\s*15%\]/);
});

test('getStrictSectorPeers enforces strict Auto peer filtering with zero IT or Metals leakage', () => {
  const dataset = buildSeedDataset();
  const autoPeers = getStrictSectorPeers(dataset, 'Auto', 7);
  assert.equal(autoPeers.length, 7);
  const disallowed = new Set(['TCS', 'INFY', 'HCLTECH', 'PERSISTENT', 'HINDALCO', 'TATASTEEL', 'ICICIBANK']);
  for (const peer of autoPeers) {
    assert.equal(peer.sector, 'Auto');
    assert.equal(disallowed.has(peer.ticker), false, `Disallowed cross-sector ticker ${peer.ticker} leaked into Auto`);
  }

  // Also verify Thursday SD deck filledSlots for Slide 8 contain only Auto peers
  const sdDeck = dataset.scheduledCarousels.find((d) => d.badge === 'SD');
  assert.ok(sdDeck);
  for (let i = 1; i <= 7; i++) {
    const tk: string | undefined = sdDeck.filledSlots[`sd_p8_r${i}_co`];
    assert.ok(tk, `SD Slide 8 row ${i} ticker must exist`);
    assert.equal(disallowed.has(tk), false, `SD Slide 8 row ${i} had cross-sector ticker ${tk}`);
  }
});

test('buildCarouselVectorSpec produces synchronized scorecard circles, severity dots, proportional bars, BFSI metrics, real chart, and Slide 1 cleanup', () => {
  const dataset = buildSeedDataset();

  // 1. BBB Slide 2 Moat Scorecard circles & Slide 3 Weighted value offset & Slide 7 real chart
  const bbbTpl = dataset.customPdfTemplates.find((t) => t.badge === 'BBB')!;
  const bbbDeck = dataset.scheduledCarousels.find((d) => d.badge === 'BBB')!;
  const tcsStock = dataset.stocks.find((s) => s.ticker === 'TCS');

  const bbb2 = buildCarouselVectorSpec({
    template: bbbTpl,
    pageIndex: 1,
    filledValues: { ...bbbDeck.filledSlots, bbb_p2_m1: '5/5', bbb_p2_m4: '2/5' },
    stock: tcsStock,
  });
  assert.equal(bbb2.circles.length, 25, 'BBB Slide 2 must render 5 rows x 5 moat circles');
  const row1Filled = bbb2.circles.slice(0, 5).filter((c) => c.fillHex === '#10B981').length;
  const row4Filled = bbb2.circles.slice(15, 20).filter((c) => c.fillHex === '#10B981').length;
  assert.equal(row1Filled, 5);
  assert.equal(row4Filled, 2);

  const bbb3PwvSlot = bbbTpl.pages[2].slots.find((s) => s.id === 'bbb_p3_pwv')!;
  assert.ok(bbb3PwvSlot.x >= 444, `BBB Slide 3 weighted value x (${bbb3PwvSlot.x}) must clear 'Weighted value:' colon`);

  const bbb7 = buildCarouselVectorSpec({
    template: bbbTpl,
    pageIndex: 6,
    filledValues: bbbDeck.filledSlots,
    stock: tcsStock,
  });
  assert.ok(bbb7.polylines.length >= 10, 'BBB Slide 7 must render gridlines, resistance/support, price, 50/200-DMA & RSI(14) curves');
  assert.ok(bbb7.hiddenSlotIds.includes('bbb_p7_res') && bbb7.hiddenSlotIds.includes('bbb_p7_sup'));

  // 2. IX Slide 6 BFSI banking labels + Slide 8 severity dots
  const ixTpl = dataset.customPdfTemplates.find((t) => t.badge === 'IX')!;
  const ixDeck = dataset.scheduledCarousels.find((d) => d.badge === 'IX')!;
  const iciciStock = dataset.stocks.find((s) => s.ticker === 'ICICIBANK');

  const ix6 = buildCarouselVectorSpec({
    template: ixTpl,
    pageIndex: 5,
    filledValues: ixDeck.filledSlots,
    stock: iciciStock,
    topic: ixDeck.topic,
  });
  const ix6Labels = ix6.texts.map((t) => t.text);
  assert.ok(ix6Labels.includes('INTEREST INCOME (100)'));
  assert.ok(ix6Labels.includes('CREDIT PROVISIONS'));
  assert.ok(ix6Labels.includes('NIM %'));
  assert.ok(ix6Labels.includes('COST-TO-INCOME'));
  assert.ok(ix6Labels.includes('ROA %'));

  const ix8 = buildCarouselVectorSpec({
    template: ixTpl,
    pageIndex: 7,
    filledValues: { ...ixDeck.filledSlots, ix_p8_r2_sev: '5/5', ix_p8_r5_sev: '2/5' },
    stock: iciciStock,
  });
  assert.equal(ix8.circles.length, 30, 'IX Slide 8 must render 6 rows x 5 severity dots');
  const r2Crimson = ix8.circles.slice(5, 10).filter((c) => c.fillHex === '#991B1B').length;
  const r5Crimson = ix8.circles.slice(20, 25).filter((c) => c.fillHex === '#991B1B').length;
  assert.equal(r2Crimson, 5);
  assert.equal(r5Crimson, 2);

  // 3. SD Slide 4 proportional bar chart (21% taller than 18% > 14% > 7%)
  const sdTpl = dataset.customPdfTemplates.find((t) => t.badge === 'SD')!;
  const sdDeck = dataset.scheduledCarousels.find((d) => d.badge === 'SD')!;
  const sd4 = buildCarouselVectorSpec({
    template: sdTpl,
    pageIndex: 3,
    filledValues: {
      ...sdDeck.filledSlots,
      sd_p4_b1: '14%',
      sd_p4_b2: '18%',
      sd_p4_b3: '7%',
      sd_p4_b4: '21%',
    },
  });
  // First rect is the white canvas mask; next 4 rects are the 4 teal bars
  const bars = sd4.rects.slice(1, 5);
  assert.equal(bars.length, 4);
  assert.ok(bars[3].height > bars[1].height, '21% bar must be taller than 18% bar');
  assert.ok(bars[1].height > bars[0].height, '18% bar must be taller than 14% bar');
  assert.ok(bars[0].height > bars[2].height, '14% bar must be taller than 7% bar');

  // 4. Slide 1 template-author instruction masks (HH, BBB, IX, SD, WT + UT Swipe)
  for (const badge of ['HH', 'BBB', 'IX', 'SD', 'WT', 'UT']) {
    const tpl = dataset.customPdfTemplates.find((t) => t.badge === badge)!;
    const spec1 = buildCarouselVectorSpec({
      template: tpl,
      pageIndex: 0,
      filledValues: {},
    });
    assert.ok(spec1.rects.length >= 1, `${badge} Slide 1 must include template-author instruction mask`);
  }
});
