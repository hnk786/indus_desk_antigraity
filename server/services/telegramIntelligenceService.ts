import type { GoogleGenAI } from '@google/genai';
import type {
  MarketDataset,
  RrgQuadrant,
  StockRecord,
} from '../../src/types/market.ts';
import type { TelegramBriefKind } from '../../src/types/telegram.ts';
import type { StrategyTradeRecord } from '../../src/types/strategy.ts';
import {
  computeDerivativesPositioningPulse,
  computeMarketBreadthInternals,
  fetchNseIndexOptionChainPulse,
} from '../engines/breadthAndDerivativesEngine.ts';
import {
  computeHierarchyRankings,
  computeVgmRankings,
} from '../engines/vgmEngine.ts';
import {
  deriveBaseDcfFundamentals,
  runValuationWorkbench,
} from '../engines/valuationEngine.ts';
import { fetchLiveFiiDiiAndDeals } from './fiiDiiService.ts';
import {
  getAltronMtfBundleWithBars,
  scanWatchlistWithAltron,
} from './altronService.ts';
import {
  getGfsAnalysisForSymbol,
  scanWatchlistWithGfs,
} from './gfsService.ts';
import {
  applyNlScreenerPills,
  parseNaturalLanguageScreen,
} from '../ai/nlScreener.ts';
import { runDeskCopilotChat } from '../ai/deskCopilot.ts';

export function escapeTgHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function formatInrCompact(value: number): string {
  if (!Number.isFinite(value)) return '₹0';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)} L`;
  return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
}

export function formatPriceInr(value: number): string {
  if (!Number.isFinite(value)) return '₹--';
  return `₹${value.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatSignedPctStr(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--';
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;
}

function findStock(dataset: MarketDataset, query: string): StockRecord | undefined {
  const clean = query.trim().toUpperCase();
  if (!clean) return undefined;
  return (
    dataset.stocks.find((s) => s.ticker.toUpperCase() === clean) ??
    dataset.stocks.find((s) => s.name.toUpperCase().includes(clean))
  );
}

function getSectorQuadrantMap(dataset: MarketDataset): Map<string, RrgQuadrant> {
  const hierarchy = computeHierarchyRankings(dataset.stocks);
  const map = new Map<string, RrgQuadrant>();
  for (const b of hierarchy.sector) {
    map.set(b.name, b.quadrant);
  }
  return map;
}

export interface SignalDeskIntel {
  vgmLabel: string;
  sectorQuadrant: string;
  forensicLabel: string;
  mfLabel: string;
  inlineLine: string;
}

export function buildSignalDeskIntel(
  ticker: string,
  dataset: MarketDataset
): SignalDeskIntel | null {
  const stock = findStock(dataset, ticker);
  if (!stock) return null;

  const qMap = getSectorQuadrantMap(dataset);
  const sectorQuad = (stock.sector ? qMap.get(stock.sector) : undefined) ?? 'N/A';
  const flagCount = stock.forensicFlags?.length ?? 0;
  const beneishZone = stock.forensicProfile?.beneish?.zone ?? stock.beneishRiskFlag ?? 'CLEAN';
  const forensicLabel =
    flagCount === 0 && beneishZone === 'CLEAN'
      ? 'Clean'
      : `${flagCount} flag(s) · ${beneishZone}`;

  const mf = dataset.stockMfOwnership?.[stock.ticker];
  const mfLabel = mf
    ? `MF ${mf.totalMfHoldingPct.toFixed(1)}% (${mf.momChangeBps >= 0 ? '+' : ''}${Math.round(mf.momChangeBps)} bps)`
    : `MF ${stock.mfHoldingPct.toFixed(1)}%`;

  const vgmLabel = `${stock.vgmGrade} (${Math.round(stock.vgmScore)})`;
  const inlineLine = `VGM ${vgmLabel} · Sector ${sectorQuad} · Forensics: ${forensicLabel} · ${mfLabel}`;

  return {
    vgmLabel,
    sectorQuadrant: sectorQuad,
    forensicLabel,
    mfLabel,
    inlineLine,
  };
}

export function buildStock360Reply(tickerArg: string, dataset: MarketDataset): string {
  const stock = findStock(dataset, tickerArg);
  if (!stock) {
    return `⚠️ Ticker <b>${escapeTgHtml(tickerArg || '(empty)')}</b> not found in the Nifty 500 universe.`;
  }

  const qMap = getSectorQuadrantMap(dataset);
  const quadrant = (stock.sector ? qMap.get(stock.sector) : undefined) ?? '--';
  const mf = dataset.stockMfOwnership?.[stock.ticker];
  const fp = stock.forensicProfile;
  const fScore = fp?.piotroski?.score ?? stock.piotroskiFScore ?? '--';
  const mScore = fp?.beneish?.score ?? stock.beneishMScore;
  const dma50Tag = stock.above50Dma ? 'Above 50DMA' : 'Below 50DMA';
  const dma200Tag = stock.above200Dma ? 'Above 200DMA' : 'Below 200DMA';

  return [
    `📊 <b>${escapeTgHtml(stock.ticker)}</b> — ${escapeTgHtml(stock.name)}`,
    `<i>${escapeTgHtml(stock.sector ?? 'Unclassified')} · ${escapeTgHtml(stock.industry)}</i>`,
    ``,
    `<b>Price & Trend</b>`,
    `• CMP: <b>${formatPriceInr(stock.cmp)}</b> (${formatSignedPctStr(stock.change1dPct)} 1D | ${formatSignedPctStr(stock.change1mPct)} 1M | ${formatSignedPctStr(stock.change3mPct)} 3M)`,
    `• 52W Range: ${formatPriceInr(stock.low52w)} – ${formatPriceInr(stock.high52w)} · ${dma50Tag} · ${dma200Tag}`,
    `• Sector RRG: <b>${escapeTgHtml(quadrant)}</b> · Delivery: ${stock.deliveryPct.toFixed(1)}%`,
    ``,
    `<b>VGM & Fundamentals</b>`,
    `• Composite VGM: <b>${stock.vgmGrade} (${Math.round(stock.vgmScore)}/100)</b> [V:${stock.vGrade} G:${stock.gGrade} M:${stock.mGrade}]`,
    `• MCap: ${formatInrCompact(stock.marketCapCr * 1e7)} · Fwd P/E: ${stock.fwdPe.toFixed(1)}x · EV/EBITDA: ${stock.evEbitda.toFixed(1)}x`,
    `• ROE: ${stock.roePct.toFixed(1)}% · ROCE: ${stock.rocePct.toFixed(1)}% · 3Y PAT CAGR: ${stock.patCagr3yPct.toFixed(1)}%`,
    ...(stock.statementFundamentals && stock.statementFundamentals.annualPeriodsCount > 0
      ? [
          `• TTM Rev: ${stock.statementFundamentals.ttmRevenueCr !== null ? `${Math.round(stock.statementFundamentals.ttmRevenueCr)} Cr` : '--'} · TTM FCF: ${stock.statementFundamentals.ttmFcfCr !== null ? `${Math.round(stock.statementFundamentals.ttmFcfCr)} Cr` : '--'} · Net Debt: ${stock.statementFundamentals.netDebtCr !== null ? `${Math.round(stock.statementFundamentals.netDebtCr)} Cr` : '--'}`,
          `• Qtr YoY: Rev ${formatSignedPctStr(stock.statementFundamentals.quarterlyRevYoYPct)} | PAT ${formatSignedPctStr(stock.statementFundamentals.quarterlyPatYoYPct)}`,
        ]
      : []),
    ``,
    `<b>Forensics & Sponsorship</b>`,
    `• Piotroski F: ${fScore}/9 · Beneish M: ${typeof mScore === 'number' ? mScore.toFixed(2) : '--'} · Flags: ${stock.forensicFlags.length === 0 ? 'None' : escapeTgHtml(stock.forensicFlags.slice(0, 3).join(', '))}`,
    `• Promoter: ${stock.promoterHoldingPct.toFixed(1)}% (Pledge ${stock.promoterPledgePct.toFixed(1)}%) · FII: ${stock.fiiHoldingPct.toFixed(1)}% · MF: ${(mf?.totalMfHoldingPct ?? stock.mfHoldingPct).toFixed(1)}%`,
  ].join('\n');
}

export function buildVgmLeaderboardReply(arg: string, dataset: MarketDataset): string {
  const clean = arg.trim();
  const upper = clean.toUpperCase();
  const isGradeFilter = ['A', 'B', 'C', 'D', 'F'].includes(upper);

  const ranked = computeVgmRankings(dataset.stocks).filter((s) => {
    if (!clean) return s.vgmGrade === 'A' || s.vgmGrade === 'B';
    if (isGradeFilter) return s.vgmGrade === upper;
    return (s.sector ?? '').toUpperCase().includes(upper);
  });

  if (ranked.length === 0) {
    return `No stocks matched VGM filter <b>${escapeTgHtml(clean)}</b>. Try <code>/vgm A</code> or <code>/vgm IT</code>.`;
  }

  const label = clean ? (isGradeFilter ? `Grade ${upper}` : clean) : 'Top A/B Leaders';
  const lines = ranked.slice(0, 12).map(
    (s, idx) =>
      `${idx + 1}. <b>${escapeTgHtml(s.ticker)}</b> (${escapeTgHtml(s.sector ?? '--')}) — VGM <b>${s.vgmGrade}</b> (${Math.round(s.vgmScore)}) · ${formatPriceInr(s.cmp)} (${formatSignedPctStr(s.change1dPct)})`
  );

  return [`🏆 <b>VGM Matrix — ${escapeTgHtml(label)}</b>`, ``, ...lines].join('\n');
}

export function buildRrgSectorReply(dataset: MarketDataset): string {
  const hierarchy = computeHierarchyRankings(dataset.stocks);
  const groups: Record<RrgQuadrant, string[]> = {
    LEADING: [],
    IMPROVING: [],
    WEAKENING: [],
    LAGGING: [],
  };

  for (const b of hierarchy.sector) {
    groups[b.quadrant].push(
      `• <b>${escapeTgHtml(b.name)}</b> (RS ${b.rsRatio.toFixed(1)} / Mom ${b.rsMomentum.toFixed(1)} · 1M ${formatSignedPctStr(b.change1mPct)} · Leader: ${escapeTgHtml(b.leaderTicker)})`
    );
  }

  return [
    `🧭 <b>NSE Sector Rotation (RRG Quadrants)</b>`,
    `<i>Benchmark 1M: ${formatSignedPctStr(hierarchy.benchmark1mPct)} · 3M: ${formatSignedPctStr(hierarchy.benchmark3mPct)}</i>`,
    ``,
    `🟢 <b>LEADING</b>`,
    ...(groups.LEADING.length > 0 ? groups.LEADING : ['• None']),
    ``,
    `🔵 <b>IMPROVING</b>`,
    ...(groups.IMPROVING.length > 0 ? groups.IMPROVING : ['• None']),
    ``,
    `🟡 <b>WEAKENING</b>`,
    ...(groups.WEAKENING.length > 0 ? groups.WEAKENING : ['• None']),
    ``,
    `🔴 <b>LAGGING</b>`,
    ...(groups.LAGGING.length > 0 ? groups.LAGGING : ['• None']),
  ].join('\n');
}

export async function buildFiiDiiReply(dataset: MarketDataset): Promise<string> {
  const live = await fetchLiveFiiDiiAndDeals(dataset.stocks, false).catch(() => null);
  const flows = live?.flows?.length ? live.flows : dataset.fiiDiiFlows;
  const deals = live?.deals?.length ? live.deals : dataset.deals;

  const recentFlows = flows.slice(-5).reverse();
  const flowLines =
    recentFlows.length > 0
      ? recentFlows.map(
          (f) =>
            `• <b>${escapeTgHtml(f.label || f.date)}</b>: FII <b>${f.fiiNetCr >= 0 ? '+' : ''}${Math.round(f.fiiNetCr)} Cr</b> | DII <b>${f.diiNetCr >= 0 ? '+' : ''}${Math.round(f.diiNetCr)} Cr</b> | Net ${f.totalNetCr >= 0 ? '+' : ''}${Math.round(f.totalNetCr)} Cr`
        )
      : ['• No recent FII/DII session data available.'];

  const latest = recentFlows[0];
  const derivPulse = computeDerivativesPositioningPulse(flows);
  const niftyOc = await fetchNseIndexOptionChainPulse('NIFTY');
  const derivLine = derivPulse
    ? `F&O FII (${derivPulse.stance}): IdxFut ${derivPulse.fiiIndexFutCr} Cr · IdxOpt ${derivPulse.fiiIndexOptCr} Cr · StkFut ${derivPulse.fiiStockFutCr} Cr`
    : latest &&
      (typeof latest.fiiIndexFutCr === 'number' || typeof latest.fiiStockFutCr === 'number')
    ? `F&O FII: IdxFut ${Math.round(latest.fiiIndexFutCr ?? 0)} Cr · IdxOpt ${Math.round(latest.fiiIndexOptCr ?? 0)} Cr · StkFut ${Math.round(latest.fiiStockFutCr ?? 0)} Cr`
    : null;
  const ocLine = niftyOc
    ? `NIFTY Option Chain: PCR ${niftyOc.pcrOi?.toFixed(2) ?? '--'} · Max Pain ${niftyOc.maxPainStrike ?? '--'}`
    : null;

  const dealLines = deals
    .slice(0, 5)
    .map(
      (d) =>
        `• <b>${escapeTgHtml(d.ticker)}</b> (${d.side} ${d.dealType}): ₹${d.dealSizeCr.toFixed(1)} Cr @ ${formatPriceInr(d.avgPrice)} — <i>${escapeTgHtml(d.entity.slice(0, 32))}</i>`
    );

  return [
    `🏦 <b>FII / DII Institutional Flows</b>`,
    ...flowLines,
    ...(derivLine ? [`<i>${escapeTgHtml(derivLine)}</i>`] : []),
    ...(ocLine ? [`<i>${escapeTgHtml(ocLine)}</i>`] : []),
    ``,
    `<b>Recent Bulk / Block Deals</b>`,
    ...(dealLines.length > 0 ? dealLines : ['• No recent deals recorded.']),
  ].join('\n');
}

export function buildForensicsReply(tickerArg: string, dataset: MarketDataset): string {
  const stock = findStock(dataset, tickerArg);
  if (!stock) {
    return `⚠️ Ticker <b>${escapeTgHtml(tickerArg || '(empty)')}</b> not found.`;
  }

  const fp = stock.forensicProfile;
  if (!fp) {
    return [
      `🔍 <b>Forensic Summary — ${escapeTgHtml(stock.ticker)}</b>`,
      `• Piotroski F: ${stock.piotroskiFScore ?? '--'}/9 · Beneish M: ${typeof stock.beneishMScore === 'number' ? stock.beneishMScore.toFixed(2) : '--'} (${stock.beneishRiskFlag ?? 'CLEAN'})`,
      `• Promoter Pledge: ${stock.promoterPledgePct.toFixed(1)}%`,
      `• Flags: ${stock.forensicFlags.length ? escapeTgHtml(stock.forensicFlags.join(', ')) : 'None'}`,
    ].join('\n');
  }

  const lines = [
    `🔍 <b>Forensic Audit — ${escapeTgHtml(stock.ticker)}</b> (${escapeTgHtml(stock.name)})`,
    ``,
    `• Beneish M-Score: <b>${fp.beneish ? `${fp.beneish.score.toFixed(2)} (${fp.beneish.zone})` : '--'}</b>`,
    `• Piotroski F-Score: <b>${fp.piotroski ? `${fp.piotroski.score}/9 (${fp.piotroski.strengthLabel})` : '--'}</b>`,
    `• Altman Z-Score: <b>${fp.altman ? `${fp.altman.score.toFixed(2)} (${fp.altman.zone})` : '--'}</b>`,
    `• Cash Conversion (3Y CFO/EBITDA): ${fp.cashGovernance.cfoToEbitda3yPct.toFixed(1)}% ${fp.cashGovernance.cfoFlagged ? '⚠️' : '✅'}`,
    `• Receivable Days: ${fp.cashGovernance.receivableDaysCurrent.toFixed(0)}d (Δ ${fp.cashGovernance.receivableDaysDelta >= 0 ? '+' : ''}${fp.cashGovernance.receivableDaysDelta.toFixed(0)}d) ${fp.cashGovernance.receivableFlagged ? '⚠️' : '✅'}`,
    `• Promoter Pledge: ${fp.cashGovernance.promoterPledgePct.toFixed(1)}% ${fp.cashGovernance.pledgeFlagged ? '⚠️' : '✅'}`,
  ];

  if (fp.isBfsi && fp.bfsiMetrics) {
    lines.push(
      `• BFSI Health (${fp.bfsiMetrics.subType}): NIM ${fp.bfsiMetrics.nimPct.toFixed(2)}% · GNPA ${fp.bfsiMetrics.gnpaPct.toFixed(2)}% · NNPA ${fp.bfsiMetrics.nnpaPct.toFixed(2)}% · CAR ${fp.bfsiMetrics.carPct.toFixed(1)}%`
    );
  }

  if (fp.activeRedFlags.length > 0) {
    lines.push(``);
    lines.push(`<b>Active Red Flags (${fp.activeRedFlags.length})</b>`);
    for (const rf of fp.activeRedFlags.slice(0, 5)) {
      lines.push(`• [${rf.severity}] ${escapeTgHtml(rf.label)}: ${escapeTgHtml(rf.metricValue)}`);
    }
  } else {
    lines.push(`• Red Flags: <b>Clean (0 active)</b> ✅`);
  }

  return lines.join('\n');
}

export function buildDcfValuationReply(tickerArg: string, dataset: MarketDataset): string {
  const stock = findStock(dataset, tickerArg);
  if (!stock) {
    return `⚠️ Ticker <b>${escapeTgHtml(tickerArg || '(empty)')}</b> not found.`;
  }

  if (stock.forensicProfile?.isBfsi && stock.forensicProfile.bfsiValuation) {
    const bv = stock.forensicProfile.bfsiValuation;
    return [
      `💎 <b>BFSI Valuation — ${escapeTgHtml(stock.ticker)}</b> (CMP ${formatPriceInr(stock.cmp)})`,
      `• Current P/B: ${bv.currentPb.toFixed(2)}x · P/ABV: ${bv.currentPAbv.toFixed(2)}x (Peer Median ${bv.peerMedianPAbv.toFixed(2)}x)`,
      `• P/B vs RoE Regression Fair Value: <b>${formatPriceInr(bv.pbRoeRegressionFairValue)}</b> (${formatSignedPctStr(bv.pbRoeUpsidePct)})`,
      `• Excess Return Fair Value: <b>${formatPriceInr(bv.excessReturnFairValue)}</b> (${formatSignedPctStr(bv.excessReturnUpsidePct)})`,
      `• Assumptions: RoE ${bv.sustainableRoePct.toFixed(1)}% · CoE ${bv.costOfEquityPct.toFixed(1)}% · TGR ${bv.terminalGrowthPct.toFixed(1)}%`,
    ].join('\n');
  }

  const base = deriveBaseDcfFundamentals({
    ticker: stock.ticker,
    sector: stock.sector,
    cmp: stock.cmp,
    marketCapCr: stock.marketCapCr,
    trailingPe: stock.trailingPe,
    fwdPe: stock.fwdPe,
    evEbitda: stock.evEbitda,
    opmPct: stock.opmPct,
    revenueCagr3yPct: stock.revenueCagr3yPct,
    revenueCagr5yPct: stock.revenueCagr5yPct,
    patCagr3yPct: stock.patCagr3yPct,
    roePct: stock.roePct,
    vgmScore: stock.vgmScore,
    statementFundamentals: stock.statementFundamentals,
  });

  const val = runValuationWorkbench(base, stock.cmp, base.defaultAssumptions);
  const bear = val.scenarios.find((s) => s.scenario === 'Bear');
  const bull = val.scenarios.find((s) => s.scenario === 'Bull');
  const basisNote =
    val.dataBasis === 'AUDITED_STATEMENTS' ? 'Audited Statements' : 'Sector Heuristic';

  return [
    `💎 <b>DCF Valuation — ${escapeTgHtml(stock.ticker)}</b> (CMP ${formatPriceInr(stock.cmp)})`,
    `• Blended Base Fair Value: <b>${formatPriceInr(val.blendedBaseFairValue)}</b> (<b>${formatSignedPctStr(val.blendedBaseUpsidePct)}</b>) · <i>${basisNote}</i>`,
    `• Scenarios: Bear ${bear ? formatPriceInr(bear.fairValuePerShare) : '--'} | Base ${formatPriceInr(val.blendedBaseFairValue)} | Bull ${bull ? formatPriceInr(bull.fairValuePerShare) : '--'}`,
    `• Reverse DCF Implied Growth: <b>${val.reverseDcf.implied5yFcfCagrPct.toFixed(1)}%</b> vs Hist ${val.reverseDcf.historical5yFcfCagrPct.toFixed(1)}% (<i>${escapeTgHtml(val.reverseDcf.verdict)}</i>)`,
    `• Assumptions: Rev CAGR ${val.assumptions.revenueCagr5yPct.toFixed(1)}% · WACC ${val.assumptions.waccPct.toFixed(1)}% · TGR ${val.assumptions.terminalGrowthPct.toFixed(1)}%`,
  ].join('\n');
}

export function buildNewsAndReg30Reply(tickerArg: string, dataset: MarketDataset): string {
  const clean = tickerArg.trim().toUpperCase();
  const reg30 = (dataset.reg30Disclosures ?? [])
    .filter((r) => !clean || r.ticker.toUpperCase() === clean)
    .slice(0, 6);
  const news = (dataset.news ?? [])
    .filter(
      (n) =>
        !clean ||
        n.affectedTickers.some((t) => t.toUpperCase() === clean) ||
        n.headline.toUpperCase().includes(clean)
    )
    .slice(0, 5);

  const lines: string[] = [
    `📰 <b>${clean ? `${escapeTgHtml(clean)} — ` : ''}Reg 30 & News Impact</b>`,
  ];

  if (reg30.length > 0) {
    lines.push(``, `<b>Reg 30 Filings</b>`);
    for (const r of reg30) {
      lines.push(
        `• <b>${escapeTgHtml(r.ticker)}</b> [${escapeTgHtml(r.impact)}] ${escapeTgHtml(r.headline)} — <i>${escapeTgHtml(r.keyMetricLabel)}: ${escapeTgHtml(r.keyMetricValue)}</i>`
      );
    }
  }

  if (news.length > 0) {
    lines.push(``, `<b>Scored Market News</b>`);
    for (const n of news) {
      lines.push(
        `• [${n.sentiment} ${n.confidencePct}%] ${escapeTgHtml(n.headline)} — <i>${escapeTgHtml(n.impactSummary.slice(0, 120))}</i>`
      );
    }
  }

  if (reg30.length === 0 && news.length === 0) {
    lines.push(`No recent Reg 30 filings or scored news items found${clean ? ` for ${escapeTgHtml(clean)}` : ''}.`);
  }

  return lines.join('\n');
}

export function buildMacroAndActionsReply(dataset: MarketDataset): string {
  const macro = dataset.calendars.filter((c) => c.category === 'MACRO').slice(0, 6);
  const actions = dataset.calendars.filter((c) => c.category === 'CORP_ACTION').slice(0, 6);

  return [
    `🗓️ <b>Macro Calendar & Corporate Actions</b>`,
    ``,
    `<b>Macro Events</b>`,
    ...(macro.length > 0
      ? macro.map(
          (m) =>
            `• ${escapeTgHtml(m.date)} [${m.region}/${m.impact}] <b>${escapeTgHtml(m.title)}</b> (Cons: ${escapeTgHtml(m.consensus)} | Prior: ${escapeTgHtml(m.prior)})`
        )
      : ['• No upcoming macro events.']),
    ``,
    `<b>Corporate Actions</b>`,
    ...(actions.length > 0
      ? actions.map(
          (a) =>
            `• ${escapeTgHtml(a.date)} <b>${escapeTgHtml(a.ticker ?? '--')}</b>: ${escapeTgHtml(a.title)}`
        )
      : ['• No upcoming corporate actions.']),
  ].join('\n');
}

export async function buildScanReply(
  modeRaw: string,
  tickerArg: string,
  dataset: MarketDataset
): Promise<string> {
  const mode = modeRaw.trim().toLowerCase() === 'gfs' ? 'gfs' : 'altron';
  const ticker = tickerArg.trim().toUpperCase();

  if (mode === 'gfs') {
    if (ticker) {
      const gfs = await getGfsAnalysisForSymbol({ symbol: ticker });
      const snap = gfs.snapshot;
      if (!snap) return `⚠️ Unable to compute GFS RSI MTF snapshot for <b>${escapeTgHtml(ticker)}</b>.`;
      return [
        `📐 <b>GFS RSI MTF — ${escapeTgHtml(ticker)}</b> (CMP ${formatPriceInr(snap.cmp)})`,
        `• Stage: <b>${escapeTgHtml(snap.setupStage)}</b> · Bias: <b>${snap.trendBias}</b>`,
        `• Monthly RSI: ${snap.rsiM?.toFixed(1) ?? '--'} · Weekly RSI: ${snap.rsiW?.toFixed(1) ?? '--'} · Daily RSI: ${snap.rsiD?.toFixed(1) ?? '--'}`,
        ...(snap.entryLevel
          ? [
              `• Entry ${formatPriceInr(snap.entryLevel)} · SL ${snap.stopLevel ? formatPriceInr(snap.stopLevel) : '--'} · T1 ${snap.t1Level ? formatPriceInr(snap.t1Level) : '--'} (R:R ${snap.rrRatio?.toFixed(2) ?? '--'})`,
            ]
          : []),
      ].join('\n');
    }

    const topTickers = computeVgmRankings(dataset.stocks)
      .slice(0, 25)
      .map((s) => s.ticker);
    const scan = await scanWatchlistWithGfs({ tickers: topTickers });
    const actionable = scan.items.slice(0, 8);
    return [
      `📐 <b>GFS Multi-Timeframe Scan</b> (Scanned ${scan.scannedCount} leaders)`,
      `• Actionable Bull: ${scan.bullActionableCount} | Bear: ${scan.bearActionableCount}`,
      ``,
      ...(actionable.length > 0
        ? actionable.map(
            (i) =>
              `• <b>${escapeTgHtml(i.symbol)}</b> [${escapeTgHtml(i.setupStage)}] CMP ${formatPriceInr(i.cmp)} · M/W/D RSI: ${i.rsiM?.toFixed(0) ?? '-'}/${i.rsiW?.toFixed(0) ?? '-'}/${i.rsiD?.toFixed(0) ?? '-'}`
          )
        : ['• No setups matched.']),
    ].join('\n');
  }

  // Altron mode
  if (ticker) {
    const stock = findStock(dataset, ticker);
    const { bundle } = await getAltronMtfBundleWithBars({
      symbol: ticker,
      sector: stock?.sector ?? undefined,
    });
    const scanOne = await scanWatchlistWithAltron({
      tickers: [ticker],
      sectorByTicker: stock?.sector ? { [ticker]: stock.sector } : undefined,
    });
    const item = scanOne.items[0];
    if (!item) {
      const latestTrend = (pts: Array<{ val: number }> | undefined) => {
        const last = pts && pts.length > 0 ? pts[pts.length - 1].val : 0;
        return last === 1 ? 'BULL' : last === -1 ? 'BEAR' : 'NEUTRAL';
      };
      return `⚡ <b>Altron 7★ MTF — ${escapeTgHtml(ticker)}</b>\n• 15m: ${latestTrend(bundle.tf15m)} · 1H: ${latestTrend(bundle.tf1h)} · 4H: ${latestTrend(bundle.tf4h)} · 1D: ${latestTrend(bundle.tf1d)}`;
    }
    return [
      `⚡ <b>Altron ${item.stars}/${item.maxStars}★ MTF — ${escapeTgHtml(ticker)}</b> (CMP ${formatPriceInr(item.cmp)})`,
      `• Sector: ${escapeTgHtml(item.sectorName ?? stock?.sector ?? '--')} · 1D Trend: ${item.t1d ?? '--'}`,
      `• RSI: ${item.rsi?.toFixed(1) ?? '--'} · Vol Ratio: ${item.volRatio?.toFixed(2) ?? '--'}x`,
      ...(item.entry
        ? [
            `• ORB Levels — Entry ${formatPriceInr(item.entry)} · SL ${item.sl ? formatPriceInr(item.sl) : '--'} · T1 ${item.tp1 ? formatPriceInr(item.tp1) : '--'} · T2 ${item.tp2 ? formatPriceInr(item.tp2) : '--'}`,
          ]
        : []),
      ...(item.failedStars.length > 0
        ? [`• Missed Stars: ${escapeTgHtml(item.failedStars.join(', '))}`]
        : [`• All ${item.maxStars}★ stars aligned ✅`]),
    ].join('\n');
  }

  const topTickers = computeVgmRankings(dataset.stocks)
    .slice(0, 15)
    .map((s) => s.ticker);
  const sectorByTicker: Record<string, string> = {};
  for (const s of dataset.stocks) {
    if (s.sector) sectorByTicker[s.ticker] = s.sector;
  }
  const scan = await scanWatchlistWithAltron({ tickers: topTickers, sectorByTicker });
  const topHits = [...scan.items].sort((a, b) => b.stars - a.stars).slice(0, 8);
  return [
    `⚡ <b>Altron 7★ ORB MTF Scan</b> (Scanned ${scan.scannedCount} leaders)`,
    ``,
    ...(topHits.length > 0
      ? topHits.map(
          (i) =>
            `• <b>${escapeTgHtml(i.symbol)}</b> — <b>${i.stars}/${i.maxStars}★</b> · CMP ${formatPriceInr(i.cmp)} · RVOL ${i.volRatio?.toFixed(1) ?? '--'}x`
        )
      : ['• No Altron setups found.']),
  ].join('\n');
}

export async function buildNlScreenReply(
  query: string,
  dataset: MarketDataset,
  ai: GoogleGenAI | null
): Promise<string> {
  const parsed = await parseNaturalLanguageScreen(ai, query);
  const matching = applyNlScreenerPills(dataset.stocks, parsed.pills);
  const pillsText = parsed.pills.map((p) => p.label).join(' | ');
  const topRows = matching
    .sort((a, b) => b.vgmScore - a.vgmScore)
    .slice(0, 12)
    .map(
      (s, i) =>
        `${i + 1}. <b>${escapeTgHtml(s.ticker)}</b> (${escapeTgHtml(s.sector ?? '--')}) — VGM ${s.vgmGrade} (${Math.round(s.vgmScore)}) · ${formatPriceInr(s.cmp)} (${formatSignedPctStr(s.change1dPct)})`
    );

  return [
    `🔎 <b>AI Screener</b> (${matching.length} matches)`,
    `<i>Filters: ${escapeTgHtml(pillsText || query)}</i>`,
    ``,
    ...(topRows.length > 0 ? topRows : ['No Nifty 500 stocks matched these criteria.']),
  ].join('\n');
}

export async function buildAiReportReply(
  tickerArg: string,
  dataset: MarketDataset,
  ai: GoogleGenAI | null
): Promise<string> {
  const stock = findStock(dataset, tickerArg);
  if (!stock) {
    return `⚠️ Ticker <b>${escapeTgHtml(tickerArg || '(empty)')}</b> not found.`;
  }
  if (!ai) {
    return `⚠️ Gemini API key is not configured on the server. Showing deterministic snapshot instead:\n\n${buildStock360Reply(stock.ticker, dataset)}`;
  }

  const prompt = [
    `Create a concise, institutional Telegram research memo (plain text with clear section bullets, under 1800 characters, NO markdown # headers) for ${stock.ticker} (${stock.name}, Sector: ${stock.sector ?? 'N/A'}).`,
    `Verified facts: CMP ₹${stock.cmp}, 1D ${stock.change1dPct}%, 1M ${stock.change1mPct}%, Fwd P/E ${stock.fwdPe}x, EV/EBITDA ${stock.evEbitda}x, ROE ${stock.roePct}%, ROCE ${stock.rocePct}%, VGM Grade ${stock.vgmGrade} (${Math.round(stock.vgmScore)}), Delivery ${stock.deliveryPct}%, Promoter Pledge ${stock.promoterPledgePct}%, Forensic Flags: ${stock.forensicFlags.join(', ') || 'None'}.`,
    `Sections: 1) Core Thesis 2) Valuation & Earnings 3) Technical & Flow Setup 4) Key Risks / Forensic Check.`,
  ].join('\n');

  const res = await ai.models.generateContent({
    model: 'gemini-3.5-flash-lite',
    contents: prompt,
  });
  const text = (res.text ?? '').trim();
  return [
    `📑 <b>AI Research Memo — ${escapeTgHtml(stock.ticker)}</b>`,
    ``,
    escapeTgHtml(text || stock.thesisSummary || 'No memo generated.'),
  ].join('\n');
}

export async function buildAiCopilotReply(
  question: string,
  dataset: MarketDataset,
  ai: GoogleGenAI | null,
  isClient: boolean
): Promise<string> {
  if (!ai) {
    return '⚠️ AI Desk Copilot requires GEMINI_API_KEY configured on the server.';
  }

  const result = await runDeskCopilotChat({
    ai,
    messages: [{ role: 'user', content: question }],
    context: {
      activeSection: isClient ? 'CLIENT_TELEGRAM' : 'OWNER_TELEGRAM',
      watchlistTickers: [],
      // Never inject owner portfolio holdings into client queries
      portfolioSummary: undefined,
    },
    dataset,
    depth: 'quick',
    webSearch: false,
  });

  const clean = result.reply
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .trim();
  return [
    `🤖 <b>VectorEdge Desk Copilot</b>`,
    ``,
    escapeTgHtml(clean),
  ].join('\n');
}

export function buildMarketBriefMessage(
  kind: TelegramBriefKind,
  dataset: MarketDataset,
  modelStats?: {
    openCount: number;
    closedTodayCount: number;
    closedTodayWinCount: number;
    closedTodayAvgR: number;
  }
): string {
  const stocks = dataset.stocks ?? [];
  const adv = stocks.filter((s) => s.change1dPct > 0).length;
  const dec = stocks.filter((s) => s.change1dPct < 0).length;
  const above50 = stocks.filter((s) => s.above50Dma).length;
  const above200 = stocks.filter((s) => s.above200Dma).length;

  const niftyTape = dataset.tape?.find((t) => t.symbol.toUpperCase().includes('NIFTY 50'));
  const vixTape = dataset.tape?.find((t) => t.symbol.toUpperCase().includes('VIX'));
  const hierarchy = computeHierarchyRankings(stocks);
  const leadingSectors = hierarchy.sector
    .filter((s) => s.quadrant === 'LEADING' || s.quadrant === 'IMPROVING')
    .slice(0, 5)
    .map((s) => `${escapeTgHtml(s.name)} (${s.quadrant}, ${formatSignedPctStr(s.change1mPct)})`);

  const latestFlow =
    dataset.fiiDiiFlows.length > 0
      ? dataset.fiiDiiFlows[dataset.fiiDiiFlows.length - 1]
      : null;

  const topVgm = computeVgmRankings(stocks)
    .filter((s) => s.vgmGrade === 'A')
    .slice(0, 5)
    .map(
      (s) =>
        `• <b>${escapeTgHtml(s.ticker)}</b> (${escapeTgHtml(s.sector ?? '--')}) — VGM A (${Math.round(s.vgmScore)}) · ${formatPriceInr(s.cmp)} (${formatSignedPctStr(s.change1dPct)})`
    );

  if (kind === 'PRE_MARKET') {
    const todayEvents = dataset.calendars.filter((c) => c.isToday).slice(0, 5);
    const commodities = (dataset.commoditiesExtended ?? []).slice(0, 4);
    const breadth = computeMarketBreadthInternals(stocks);
    const derivPulse = computeDerivativesPositioningPulse(dataset.fiiDiiFlows);
    return [
      `🌅 <b>Indus Desk — Pre-Market Institutional Brief</b>`,
      `<i>As of ${escapeTgHtml(dataset.syncedAtIst || dataset.asOfDate)}</i>`,
      ``,
      `<b>Index & Regime Snapshot</b>`,
      ...(niftyTape
        ? [`• NIFTY 50: <b>${niftyTape.lastValue.toLocaleString('en-IN')}</b> (${formatSignedPctStr(niftyTape.change1dPct)})`]
        : []),
      ...(vixTape ? [`• India VIX: <b>${vixTape.lastValue.toFixed(2)}</b>`] : []),
      `• Breadth (${breadth.regime}): ${breadth.above50DmaPct}% >50DMA · ${breadth.above200DmaPct}% >200DMA · 52W H/L ${breadth.near52wHighCount}/${breadth.near52wLowCount}`,
      ...(derivPulse
        ? [`• FII Derivatives: <b>${derivPulse.stance}</b> (IdxFut ${derivPulse.fiiIndexFutCr >= 0 ? '+' : ''}${derivPulse.fiiIndexFutCr} Cr)`]
        : []),
      ``,
      ...(latestFlow
        ? [
            `<b>Prior Session Institutional Flows (${escapeTgHtml(latestFlow.label || latestFlow.date)})</b>`,
            `• FII Net: <b>${latestFlow.fiiNetCr >= 0 ? '+' : ''}${Math.round(latestFlow.fiiNetCr)} Cr</b> | DII Net: <b>${latestFlow.diiNetCr >= 0 ? '+' : ''}${Math.round(latestFlow.diiNetCr)} Cr</b>`,
            ``,
          ]
        : []),
      `<b>Leading / Improving Sectors (RRG)</b>`,
      `• ${leadingSectors.join(' · ') || 'No leading sectors computed'}`,
      ``,
      ...(commodities.length > 0
        ? [
            `<b>Global / Commodities</b>`,
            ...commodities.map(
              (c) => `• ${escapeTgHtml(c.label)}: ${c.lastValue.toLocaleString('en-IN')} (${formatSignedPctStr(c.change1dPct)})`
            ),
            ``,
          ]
        : []),
      ...(todayEvents.length > 0
        ? [
            `<b>Today's Macro & Corporate Events</b>`,
            ...todayEvents.map((e) => `• [${e.category}] ${escapeTgHtml(e.title)}`),
            ``,
          ]
        : []),
      `<b>Top VGM Grade-A Watchlist</b>`,
      ...(topVgm.length > 0 ? topVgm : ['• Run live market sync to populate VGM leaders.']),
    ].join('\n');
  }

  if (kind === 'MID_DAY') {
    const sorted = [...stocks].sort((a, b) => b.change1dPct - a.change1dPct);
    const movers = sorted
      .slice(0, 5)
      .map(
        (s) =>
          `• <b>${escapeTgHtml(s.ticker)}</b> ${formatPriceInr(s.cmp)} (<b>${formatSignedPctStr(s.change1dPct)}</b>) · VGM ${s.vgmGrade}`
      );
    return [
      `☀️ <b>Indus Desk — Mid-Day Market & Sector Pulse</b>`,
      `<i>${escapeTgHtml(dataset.syncedAtIst || dataset.asOfDate)}</i>`,
      ``,
      ...(niftyTape
        ? [`• NIFTY 50: <b>${niftyTape.lastValue.toLocaleString('en-IN')}</b> (${formatSignedPctStr(niftyTape.change1dPct)})`]
        : []),
      `• Advance / Decline: <b>${adv}</b> Adv / <b>${dec}</b> Dec`,
      `• Leading/Improving Sectors: ${leadingSectors.join(' · ') || '--'}`,
      ``,
      `<b>Top Intraday Momentum Leaders</b>`,
      ...(movers.length > 0 ? movers : ['• No live intraday movers.']),
    ].join('\n');
  }

  // POST_MARKET
  const reg30Top = (dataset.reg30Disclosures ?? []).slice(0, 4);
  return [
    `🌆 <b>Indus Desk — Post-Market EOD Recap</b>`,
    `<i>${escapeTgHtml(dataset.syncedAtIst || dataset.asOfDate)}</i>`,
    ``,
    ...(niftyTape
      ? [`• NIFTY 50 Close: <b>${niftyTape.lastValue.toLocaleString('en-IN')}</b> (${formatSignedPctStr(niftyTape.change1dPct)})`]
      : []),
    `• Market Breadth: ${adv} Adv / ${dec} Dec · ${above50}/${stocks.length} >50DMA`,
    ...(latestFlow
      ? [
          `• Institutional Flows (${escapeTgHtml(latestFlow.label || latestFlow.date)}): FII ${latestFlow.fiiNetCr >= 0 ? '+' : ''}${Math.round(latestFlow.fiiNetCr)} Cr | DII ${latestFlow.diiNetCr >= 0 ? '+' : ''}${Math.round(latestFlow.diiNetCr)} Cr`,
        ]
      : []),
    `• Leading Sectors: ${leadingSectors.join(' · ') || '--'}`,
    ...(modelStats
      ? [
          ``,
          `<b>Model Strategy Signal Summary</b>`,
          `• Active Open Setups: ${modelStats.openCount} · Closed Today: ${modelStats.closedTodayCount} (Wins: ${modelStats.closedTodayWinCount}, Avg R: ${modelStats.closedTodayAvgR >= 0 ? '+' : ''}${modelStats.closedTodayAvgR.toFixed(2)}R)`,
        ]
      : []),
    ...(reg30Top.length > 0
      ? [
          ``,
          `<b>Key Reg 30 Filings</b>`,
          ...reg30Top.map((r) => `• <b>${escapeTgHtml(r.ticker)}</b>: ${escapeTgHtml(r.headline)}`),
        ]
      : []),
  ].join('\n');
}

export function summarizeModelSignalDay(
  openTrades: StrategyTradeRecord[],
  closedToday: StrategyTradeRecord[]
) {
  const closedCount = closedToday.length;
  const winCount = closedToday.filter((t) => t.netPnlInr > 0).length;
  const avgR =
    closedCount > 0
      ? closedToday.reduce((sum, t) => sum + (t.realizedRMultiple || 0), 0) / closedCount
      : 0;
  return {
    openCount: openTrades.filter((t) => t.status === 'OPEN').length,
    closedTodayCount: closedCount,
    closedTodayWinCount: winCount,
    closedTodayAvgR: avgR,
  };
}

export function buildCompareReply(
  tickerARaw: string,
  tickerBRaw: string,
  dataset: MarketDataset
): string {
  const a = findStock(dataset, tickerARaw);
  const b = findStock(dataset, tickerBRaw);
  if (!a || !b) {
    return `⚠️ Usage: <code>/compare TCS INFY</code>\n${!a ? `Could not find <b>${escapeTgHtml(tickerARaw || '(empty)')}</b>.` : ''} ${!b ? `Could not find <b>${escapeTgHtml(tickerBRaw || '(empty)')}</b>.` : ''}`.trim();
  }

  const qMap = getSectorQuadrantMap(dataset);
  const qA = (a.sector ? qMap.get(a.sector) : undefined) ?? '--';
  const qB = (b.sector ? qMap.get(b.sector) : undefined) ?? '--';

  const row = (label: string, valA: string, valB: string) =>
    `• <b>${label}:</b> ${valA}  |  ${valB}`;

  return [
    `⚖️ <b>Peer Comparison — ${escapeTgHtml(a.ticker)} vs ${escapeTgHtml(b.ticker)}</b>`,
    `<i>${escapeTgHtml(a.sector ?? '--')} (${escapeTgHtml(qA)})  vs  ${escapeTgHtml(b.sector ?? '--')} (${escapeTgHtml(qB)})</i>`,
    ``,
    row('CMP', formatPriceInr(a.cmp), formatPriceInr(b.cmp)),
    row('1D / 1M', `${formatSignedPctStr(a.change1dPct)} / ${formatSignedPctStr(a.change1mPct)}`, `${formatSignedPctStr(b.change1dPct)} / ${formatSignedPctStr(b.change1mPct)}`),
    row('3M Return', formatSignedPctStr(a.change3mPct), formatSignedPctStr(b.change3mPct)),
    row('VGM Score', `${a.vgmGrade} (${Math.round(a.vgmScore)})`, `${b.vgmGrade} (${Math.round(b.vgmScore)})`),
    row('V / G / M', `${a.vGrade}/${a.gGrade}/${a.mGrade}`, `${b.vGrade}/${b.gGrade}/${b.mGrade}`),
    row('Fwd P/E', `${a.fwdPe.toFixed(1)}x`, `${b.fwdPe.toFixed(1)}x`),
    row('EV/EBITDA', `${a.evEbitda.toFixed(1)}x`, `${b.evEbitda.toFixed(1)}x`),
    row('ROE / ROCE', `${a.roePct.toFixed(1)}% / ${a.rocePct.toFixed(1)}%`, `${b.roePct.toFixed(1)}% / ${b.rocePct.toFixed(1)}%`),
    row('3Y PAT CAGR', `${a.patCagr3yPct.toFixed(1)}%`, `${b.patCagr3yPct.toFixed(1)}%`),
    row('MCap', formatInrCompact(a.marketCapCr * 1e7), formatInrCompact(b.marketCapCr * 1e7)),
    row('Delivery %', `${a.deliveryPct.toFixed(1)}%`, `${b.deliveryPct.toFixed(1)}%`),
    row('Pledge %', `${a.promoterPledgePct.toFixed(1)}%`, `${b.promoterPledgePct.toFixed(1)}%`),
    row('Forensic Flags', `${a.forensicFlags.length}`, `${b.forensicFlags.length}`),
  ].join('\n');
}

export function buildWatchlistReply(
  tickers: string[],
  dataset: MarketDataset
): string {
  const unique = Array.from(new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean)));
  if (unique.length === 0) {
    return [
      `⭐ <b>Your Watchlist is empty</b>`,
      `Add stocks with <code>/watch add TCS</code> or tap <b>⭐ Watch</b> on any stock card.`,
    ].join('\n');
  }

  const lines = unique.slice(0, 20).map((t) => {
    const s = findStock(dataset, t);
    if (!s) return `• <b>${escapeTgHtml(t)}</b> — <i>not in Nifty 500 cache</i>`;
    const emoji = s.change1dPct >= 0 ? '🟢' : '🔴';
    return `${emoji} <b>${escapeTgHtml(s.ticker)}</b>: ${formatPriceInr(s.cmp)} (${formatSignedPctStr(s.change1dPct)}) · VGM <b>${s.vgmGrade}</b> (${Math.round(s.vgmScore)})`;
  });

  return [
    `⭐ <b>Personal Watchlist (${unique.length})</b>`,
    ``,
    ...lines,
    ``,
    `<i>Manage: <code>/watch add TICKER</code> · <code>/watch remove TICKER</code></i>`,
  ].join('\n');
}

export function detectNewReg30HighImpact(
  dataset: MarketDataset,
  seenIds: Set<string>
): Array<{ id: string; html: string; summary: string }> {
  const out: Array<{ id: string; html: string; summary: string }> = [];
  for (const r of (dataset.reg30Disclosures ?? []).slice(0, 15)) {
    if (!r.id || seenIds.has(r.id)) continue;
    const isHigh = String(r.impact).toUpperCase().includes('HIGH') || String(r.impact).toUpperCase().includes('POSITIVE');
    if (!isHigh) continue;
    out.push({
      id: r.id,
      summary: `Reg 30 ${r.ticker}: ${r.headline.slice(0, 60)}`,
      html: [
        `📢 <b>Reg 30 High-Impact Filing — ${escapeTgHtml(r.ticker)}</b>`,
        `<b>${escapeTgHtml(r.headline)}</b>`,
        `• Impact: <b>${escapeTgHtml(String(r.impact))}</b> · ${escapeTgHtml(r.keyMetricLabel)}: <b>${escapeTgHtml(r.keyMetricValue)}</b>`,
        ...(r.filingSummary ? [`<i>${escapeTgHtml(r.filingSummary.slice(0, 260))}</i>`] : []),
      ].join('\n'),
    });
  }
  return out;
}

export function detectNewLargeDeals(
  dataset: MarketDataset,
  seenIds: Set<string>,
  minSizeCr = 50
): Array<{ id: string; html: string; summary: string }> {
  const out: Array<{ id: string; html: string; summary: string }> = [];
  for (const d of (dataset.deals ?? []).slice(0, 15)) {
    if (!d.id || seenIds.has(d.id)) continue;
    if ((d.dealSizeCr ?? 0) < minSizeCr) continue;
    out.push({
      id: d.id,
      summary: `${d.dealType} ${d.side} ${d.ticker} ₹${d.dealSizeCr.toFixed(1)} Cr`,
      html: [
        `🏦 <b>Institutional ${escapeTgHtml(d.dealType)} Deal — ${escapeTgHtml(d.ticker)}</b>`,
        `• Side: <b>${d.side}</b> · Size: <b>₹${d.dealSizeCr.toFixed(1)} Cr</b> @ ${formatPriceInr(d.avgPrice)} (${d.pctEquity.toFixed(2)}% equity)`,
        `• Entity: <i>${escapeTgHtml(d.entity.slice(0, 80))}</i>`,
      ].join('\n'),
    });
  }
  return out;
}

export function detectNewRrgFlips(
  dataset: MarketDataset,
  prevQuadrants: Record<string, string>
): { flips: Array<{ sector: string; from: string; to: string; html: string }>; nextQuadrants: Record<string, string> } {
  const hierarchy = computeHierarchyRankings(dataset.stocks);
  const nextQuadrants: Record<string, string> = {};
  const flips: Array<{ sector: string; from: string; to: string; html: string }> = [];

  for (const b of hierarchy.sector) {
    nextQuadrants[b.name] = b.quadrant;
    const prev = prevQuadrants[b.name];
    if (prev && prev !== b.quadrant) {
      flips.push({
        sector: b.name,
        from: prev,
        to: b.quadrant,
        html: `🧭 <b>RRG Sector Rotation Flip — ${escapeTgHtml(b.name)}</b>\n• Moved: <b>${escapeTgHtml(prev)}</b> → <b>${escapeTgHtml(b.quadrant)}</b>\n• RS ${b.rsRatio.toFixed(1)} / Mom ${b.rsMomentum.toFixed(1)} · Leader: <b>${escapeTgHtml(b.leaderTicker)}</b>`,
      });
    }
  }

  return { flips, nextQuadrants };
}

export async function buildFiiDiiEveningDrop(dataset: MarketDataset): Promise<string> {
  const body = await buildFiiDiiReply(dataset);
  return `🌙 <b>Evening Institutional Flow Drop</b>\n<i>${escapeTgHtml(dataset.syncedAtIst || dataset.asOfDate)}</i>\n\n${body}`;
}

export function buildWeeklyInstitutionalDigest(
  dataset: MarketDataset,
  modelStats?: {
    openCount: number;
    closedCount: number;
    winCount: number;
    avgR: number;
  }
): string {
  const stocks = dataset.stocks ?? [];
  const hierarchy = computeHierarchyRankings(stocks);
  const leading = hierarchy.sector
    .filter((s) => s.quadrant === 'LEADING' || s.quadrant === 'IMPROVING')
    .slice(0, 5)
    .map((s) => `• ${escapeTgHtml(s.name)} (${s.quadrant}, 1M ${formatSignedPctStr(s.change1mPct)})`);
  const topVgm = computeVgmRankings(stocks)
    .filter((s) => s.vgmGrade === 'A')
    .slice(0, 5)
    .map(
      (s) =>
        `• <b>${escapeTgHtml(s.ticker)}</b> (${escapeTgHtml(s.sector ?? '--')}) — VGM A (${Math.round(s.vgmScore)}) · ${formatPriceInr(s.cmp)}`
    );

  const weeklyFlows = (dataset.fiiDiiFlows ?? []).slice(-5);
  const fiiSum = weeklyFlows.reduce((acc, f) => acc + (f.fiiNetCr || 0), 0);
  const diiSum = weeklyFlows.reduce((acc, f) => acc + (f.diiNetCr || 0), 0);
  const upcomingEvents = (dataset.calendars ?? [])
    .filter((c) => c.impact === 'HIGH' || c.category === 'CORP_ACTION')
    .slice(0, 5)
    .map((e) => `• ${escapeTgHtml(e.date)} [${e.category}] ${escapeTgHtml(e.title)}`);

  return [
    `📅 <b>Indus Desk — Weekly Institutional Digest</b>`,
    `<i>Prepared ${escapeTgHtml(dataset.syncedAtIst || dataset.asOfDate)}</i>`,
    ``,
    `<b>5-Session Institutional Flows</b>`,
    `• FII Net: <b>${fiiSum >= 0 ? '+' : ''}${Math.round(fiiSum)} Cr</b> | DII Net: <b>${diiSum >= 0 ? '+' : ''}${Math.round(diiSum)} Cr</b>`,
    ``,
    `<b>Leading &amp; Improving Sectors</b>`,
    ...(leading.length ? leading : ['• No leading sectors available']),
    ``,
    `<b>Top VGM Grade-A Focus List</b>`,
    ...(topVgm.length ? topVgm : ['• Run live sync to populate VGM leaders']),
    ...(modelStats
      ? [
          ``,
          `<b>Model Strategy Scorecard</b>`,
          `• Open: ${modelStats.openCount} · Closed: ${modelStats.closedCount} (Wins: ${modelStats.winCount}, Avg R: ${modelStats.avgR >= 0 ? '+' : ''}${modelStats.avgR.toFixed(2)}R)`,
        ]
      : []),
    ...(upcomingEvents.length
      ? [``, `<b>Key Upcoming Catalysts</b>`, ...upcomingEvents]
      : []),
  ].join('\n');
}

export function buildWatchlistMorningDigest(
  tickers: string[],
  dataset: MarketDataset
): string | null {
  const unique = Array.from(new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean)));
  if (unique.length === 0) return null;

  const set = new Set(unique);
  const movers = dataset.stocks
    .filter((s) => set.has(s.ticker.toUpperCase()) && Math.abs(s.change1dPct) >= 2.5)
    .sort((a, b) => Math.abs(b.change1dPct) - Math.abs(a.change1dPct))
    .slice(0, 6)
    .map(
      (s) =>
        `• <b>${escapeTgHtml(s.ticker)}</b>: ${formatPriceInr(s.cmp)} (${formatSignedPctStr(s.change1dPct)}) · VGM ${s.vgmGrade}`
    );

  const filings = (dataset.reg30Disclosures ?? [])
    .filter((r) => set.has(r.ticker.toUpperCase()))
    .slice(0, 4)
    .map((r) => `• <b>${escapeTgHtml(r.ticker)}</b>: ${escapeTgHtml(r.headline)}`);

  const eventsToday = (dataset.calendars ?? [])
    .filter((c) => c.ticker && set.has(c.ticker.toUpperCase()) && c.isToday)
    .slice(0, 4)
    .map((e) => `• <b>${escapeTgHtml(e.ticker ?? '')}</b>: ${escapeTgHtml(e.title)}`);

  if (movers.length === 0 && filings.length === 0 && eventsToday.length === 0) {
    return null;
  }

  return [
    `⭐ <b>Watchlist Morning Digest</b>`,
    ...(movers.length ? [``, `<b>Notable Movers (≥2.5%)</b>`, ...movers] : []),
    ...(filings.length ? [``, `<b>Recent Reg 30 Filings</b>`, ...filings] : []),
    ...(eventsToday.length ? [``, `<b>Today's Events</b>`, ...eventsToday] : []),
  ].join('\n');
}

export function buildVolatilitySpikeAlert(params: {
  niftyChangePct?: number | null;
  vixLevel?: number | null;
  vixChangePct?: number | null;
  reasons: string[];
}): string {
  return [
    `⚡ <b>MARKET VOLATILITY / REGIME ALERT</b>`,
    ...params.reasons.map((r) => `• ${escapeTgHtml(r)}`),
    ...(typeof params.niftyChangePct === 'number'
      ? [`• NIFTY 50 1D: <b>${formatSignedPctStr(params.niftyChangePct)}</b>`]
      : []),
    ...(typeof params.vixLevel === 'number'
      ? [
          `• India VIX: <b>${params.vixLevel.toFixed(2)}</b>${typeof params.vixChangePct === 'number' ? ` (${formatSignedPctStr(params.vixChangePct)})` : ''}`,
        ]
      : []),
  ].join('\n');
}

export function buildOwnerWeeklyAnalytics(params: {
  activeClients: number;
  totalClients: number;
  activeInvites: number;
  globalAiCallsToday: number;
  logs: Array<{ kind: string; symbol?: string; summary: string; status: string }>;
}): string {
  const weekLogs = params.logs.slice(0, 200);
  const cmdCount = weekLogs.filter((l) => l.kind === 'COMMAND').length;
  const signalCount = weekLogs.filter((l) => l.kind === 'ENTRY' && l.status === 'SENT').length;
  const blockedCount = weekLogs.filter((l) => l.status === 'BLOCKED').length;

  const symbolCounts = new Map<string, number>();
  for (const l of weekLogs) {
    if (l.symbol) {
      const s = l.symbol.toUpperCase();
      symbolCounts.set(s, (symbolCounts.get(s) ?? 0) + 1);
    }
  }
  const topSymbols = Array.from(symbolCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([sym, n]) => `${escapeTgHtml(sym)} (${n})`);

  return [
    `📊 <b>Weekly Owner Analytics Report</b>`,
    `• Clients: <b>${params.activeClients} active</b> / ${params.totalClients} total · Invites: ${params.activeInvites}`,
    `• Signals Sent: <b>${signalCount}</b> · Blocked by Risk Gates: <b>${blockedCount}</b>`,
    `• Commands Processed (recent): <b>${cmdCount}</b> · AI Calls Today: <b>${params.globalAiCallsToday}</b>`,
    ...(topSymbols.length ? [`• Most Active Tickers: ${topSymbols.join(' · ')}`] : []),
  ].join('\n');
}
