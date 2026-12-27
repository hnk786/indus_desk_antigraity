import fs from 'node:fs';
import path from 'node:path';
import type {
  MutualFundScheme,
  StockMfOwnership,
  StockRecord,
} from '../src/types/market.ts';
import {
  computeFundOverlapComparison,
  computeHistoricalSipXirr,
  computeRollingReturns,
} from '../server/engines/mfEngine.ts';
import {
  computeAggregatedDebtHoldings,
  fetchRupeevestManagerFlows,
  fetchRupeevestNavHistory,
  fetchRupeevestPortfolioTracker,
  fetchRupeevestScreenerSchemes,
  fetchRupeevestStockMfOwnership,
  validateRupeevestSchemeCode,
  type RupeevestPortfolioHydration,
} from '../server/services/rupeevestService.ts';
import { computeCategoryAverages } from '../server/engines/mfEngine.ts';

const DATA_DIR = path.resolve(process.cwd(), 'server', 'data');

async function runPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, idx: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

function buildMinimalStockRecords(): StockRecord[] {
  const constRaw = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'nifty500-constituents.json'), 'utf8')
  ) as { constituents: Array<{ ticker: string; name: string }> };
  const quotesRaw = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'nifty500-quotes-fallback.json'), 'utf8')
  ) as { quotes: Record<string, { cmp?: number; marketCapCr?: number }> };

  return (constRaw.constituents ?? []).map((c) => {
    const q = quotesRaw.quotes?.[`${c.ticker}.NS`] ?? {};
    return {
      ticker: c.ticker,
      docId: c.ticker,
      name: c.name,
      sector: null,
      group: null,
      macroSector: 'Unclassified',
      industry: '',
      basicIndustry: '',
      cmp: q.cmp ?? 100,
      change1dPct: 0,
      change1mPct: 0,
      change3mPct: 0,
      change6mPct: 0,
      high52w: q.cmp ?? 100,
      low52w: q.cmp ?? 100,
      marketCapCr: q.marketCapCr ?? 1000,
      trailingPe: 0,
      fwdPe: 0,
      pbRatio: 0,
      evEbitda: 0,
      earningsYieldPct: 0,
      roePct: 0,
      rocePct: 0,
      opmPct: 0,
      revGrowthPct: 0,
      revenueCagr3yPct: 0,
      revenueCagr5yPct: 0,
      patCagr3yPct: 0,
      epsGrowthPct: 0,
      epsRevisionTrendPct: 0,
      dividendYieldPct: 0,
      deliveryPct: 0,
      dma50: q.cmp ?? 100,
      dma200: q.cmp ?? 100,
      above50Dma: false,
      above200Dma: false,
      beta: 1,
      promoterHoldingPct: 0,
      promoterPledgePct: 0,
      fiiHoldingPct: 0,
      diiHoldingPct: 0,
      mfHoldingPct: 0,
      vGrade: 'C',
      gGrade: 'C',
      mGrade: 'C',
      vgmGrade: 'C',
      vgmScore: 50,
      vgmBreakdown: {} as StockRecord['vgmBreakdown'],
      forensics: {} as StockRecord['forensics'],
      piotroskiFScore: null,
      beneishMScore: null,
      beneishRiskFlag: null,
      forensicFlags: [],
      thesisSummary: '',
      priceHistory: [],
      priceHistory12m: [],
      updatedAtIso: new Date().toISOString(),
    } as StockRecord;
  });
}

async function main() {
  const args = process.argv.slice(2);
  const forceAll = args.includes('--force');
  const topHoldingsArg = args.find((a) => a.startsWith('--top-holdings='));
  const topHoldingsLimit = topHoldingsArg
    ? Math.max(50, Math.min(300, Number(topHoldingsArg.split('=')[1]) || 100))
    : 100;

  console.log(
    `[Precompute-MF] Starting (force=${forceAll}, topHoldings=${topHoldingsLimit})...`
  );
  const stocks = buildMinimalStockRecords();
  const rvRes = await fetchRupeevestScreenerSchemes(forceAll);
  const schemes: MutualFundScheme[] = rvRes.schemes;
  console.log(`[Precompute-MF] Loaded ${stocks.length} stocks and ${schemes.length} schemes.`);

  // Save updated bundled rupeevest-screener.json
  const screenerBundlePath = path.join(DATA_DIR, 'rupeevest-screener.json');
  const nowStart = Date.now();
  fs.writeFileSync(
    screenerBundlePath,
    JSON.stringify({ fetchedAt: nowStart, schemes }),
    'utf8'
  );
  console.log(`[Precompute-MF] Saved rupeevest-screener.json (${schemes.length} schemes).`);

  // Refresh Manager Flows (Nov-26 buys/sells)
  try {
    const managerFlows = await fetchRupeevestManagerFlows(true);
    fs.writeFileSync(
      path.join(DATA_DIR, 'mf-manager-flows.json'),
      JSON.stringify({ fetchedAt: Date.now(), payload: managerFlows }),
      'utf8'
    );
    console.log(
      `[Precompute-MF] Saved mf-manager-flows.json (${managerFlows.monthLabel}: ${managerFlows.attracting.length} buys / ${managerFlows.sellingPressure.length} sells).`
    );
  } catch (err) {
    console.warn('[Precompute-MF] Manager flows refresh warning:', err instanceof Error ? err.message : err);
  }

  // -------------------------------------------------------------------------
  // PHASE A: Reverse Stock-to-MF Ownership for ALL Nifty 500 stocks
  // -------------------------------------------------------------------------
  const stockOwnPath = path.join(DATA_DIR, 'mf-stock-ownership.json');
  const existingStockBundle = fs.existsSync(stockOwnPath)
    ? (JSON.parse(fs.readFileSync(stockOwnPath, 'utf8')) as {
        generatedAt?: number;
        entries?: Record<string, StockMfOwnership>;
      })
    : {};
  const stockOwnershipMap: Record<string, StockMfOwnership> = forceAll
    ? {}
    : existingStockBundle.entries ?? {};

  const todoStocks =
    !forceAll && Object.keys(stockOwnershipMap).length >= 440
      ? []
      : stocks.filter((s) => !stockOwnershipMap[s.ticker.toUpperCase()]);
  console.log(
    `[Precompute-MF] Phase A: Fetching MF ownership for ${todoStocks.length} stocks (${Object.keys(stockOwnershipMap).length} already cached)...`
  );

  let stockDone = 0;
  await runPool(todoStocks, 6, async (stock) => {
    try {
      const own = await fetchRupeevestStockMfOwnership(stock.ticker, stock, schemes, forceAll);
      if (own) {
        stockOwnershipMap[stock.ticker.toUpperCase()] = {
          ...own,
          holders: own.holders.slice(0, 25),
        };
      }
    } catch {
      // non-fatal per ticker
    } finally {
      stockDone += 1;
      if (stockDone % 50 === 0 || stockDone === todoStocks.length) {
        console.log(`[Precompute-MF] Phase A progress: ${stockDone}/${todoStocks.length}`);
        fs.writeFileSync(
          stockOwnPath,
          JSON.stringify({ generatedAt: Date.now(), entries: stockOwnershipMap }),
          'utf8'
        );
      }
    }
  });
  fs.writeFileSync(
    stockOwnPath,
    JSON.stringify({ generatedAt: Date.now(), entries: stockOwnershipMap }),
    'utf8'
  );
  console.log(
    `[Precompute-MF] Phase A complete: ${Object.keys(stockOwnershipMap).length} stocks saved.`
  );

  // -------------------------------------------------------------------------
  // PHASE B: 4-Month Portfolio Holdings for Top N Equity/Hybrid MF Schemes
  // -------------------------------------------------------------------------
  const holdingsPath = path.join(DATA_DIR, 'mf-holdings-precomputed.json');
  const holdingsMap: Record<string, RupeevestPortfolioHydration> =
    !forceAll && fs.existsSync(holdingsPath)
      ? (JSON.parse(fs.readFileSync(holdingsPath, 'utf8')).entries ?? {})
      : {};

  const topEquityHybrid = schemes
    .filter(
      (s) =>
        (s.assetClass === 'Equity' || s.assetClass === 'Hybrid') &&
        validateRupeevestSchemeCode(s.schemeCode) !== null
    )
    .sort((a, b) => b.aumCr - a.aumCr)
    .slice(0, topHoldingsLimit);

  const todoSchemes = forceAll
    ? topEquityHybrid
    : topEquityHybrid.filter(
        (s) =>
          !holdingsMap[s.schemeCode] ||
          !(
            holdingsMap[s.schemeCode].debtHoldings4m ||
            holdingsMap[s.schemeCode].miscHoldings4m ||
            holdingsMap[s.schemeCode].cashHoldings4m
          )
      );
  console.log(
    `[Precompute-MF] Phase B: Fetching 4M holdings (+Debt/Misc/Cash) for ${todoSchemes.length} top schemes (${Object.keys(holdingsMap).length} already cached)...`
  );

  let holdDone = 0;
  await runPool(todoSchemes, 2, async (scheme) => {
    const code = validateRupeevestSchemeCode(scheme.schemeCode);
    if (!code) return;
    await new Promise((r) => setTimeout(r, 150));
    try {
      const hydrated = await fetchRupeevestPortfolioTracker(code, stocks, forceAll);
      if (hydrated) {
        holdingsMap[code] = {
          ...hydrated,
          holdings4m: hydrated.holdings4m.slice(0, 30),
          topHoldings: hydrated.topHoldings.slice(0, 15),
        };
      }
    } catch {
      // non-fatal
    } finally {
      holdDone += 1;
      if (holdDone % 25 === 0 || holdDone === todoSchemes.length) {
        console.log(`[Precompute-MF] Phase B progress: ${holdDone}/${todoSchemes.length}`);
        fs.writeFileSync(
          holdingsPath,
          JSON.stringify({ generatedAt: Date.now(), entries: holdingsMap }),
          'utf8'
        );
      }
    }
  });
  fs.writeFileSync(
    holdingsPath,
    JSON.stringify({ generatedAt: Date.now(), entries: holdingsMap }),
    'utf8'
  );
  console.log(
    `[Precompute-MF] Phase B complete: ${Object.keys(holdingsMap).length} scheme portfolios saved.`
  );

  // Hydrate scheme objects in memory with Phase B holdings (+ Debt/Misc/Cash)
  for (const s of schemes) {
    const h = holdingsMap[s.schemeCode];
    if (h) {
      s.disclosureMonths = h.disclosureMonths;
      s.holdings4m = h.holdings4m;
      s.topHoldings = h.topHoldings;
      s.monthlyAllocations = h.monthlyAllocations;
      if (h.debtHoldings4m) s.debtHoldings4m = h.debtHoldings4m;
      if (h.miscHoldings4m) s.miscHoldings4m = h.miscHoldings4m;
      if (h.cashHoldings4m) s.cashHoldings4m = h.cashHoldings4m;
      if (h.monthwiseAumCr) s.monthwiseAumCr = h.monthwiseAumCr;
      if (h.aumCr !== null && h.aumCr > 0) s.aumCr = h.aumCr;
    }
  }

  // Save aggregated Debt / Misc / Cash Holdings bundle
  const debtAgg = computeAggregatedDebtHoldings(schemes);
  fs.writeFileSync(path.join(DATA_DIR, 'mf-debt-holdings.json'), JSON.stringify(debtAgg), 'utf8');
  console.log(
    `[Precompute-MF] Saved mf-debt-holdings.json (${debtAgg.disclosureMonth}: ${debtAgg.debtItems.length} debt, ${debtAgg.miscItems.length} misc, ${debtAgg.cashItems.length} cash).`
  );

  // -------------------------------------------------------------------------
  // PHASE C: Rolling Returns, SIP XIRR & Default Overlap for Top 40 Flagship Funds
  // -------------------------------------------------------------------------
  const topFlagships = schemes
    .filter((s) => s.assetClass === 'Equity' && s.trackRecordYears >= 5)
    .sort((a, b) => b.aumCr - a.aumCr)
    .slice(0, 40);

  console.log(`[Precompute-MF] Phase C: Hydrating NAV history for ${topFlagships.length} flagship schemes...`);
  await runPool(topFlagships, 6, async (scheme) => {
    if (scheme.navHistory60m.length >= 24) return;
    try {
      const nav = await fetchRupeevestNavHistory(scheme.schemeCode, scheme.assetClass);
      if (nav && nav.navHistory.length >= 12) {
        scheme.navHistory60m = nav.navHistory;
        scheme.change1dPct = nav.change1dPct;
      }
    } catch {
      // non-fatal
    }
  });

  const now = Date.now();
  const rolling: Record<string, { fetchedAt: number; data: ReturnType<typeof computeRollingReturns> }> = {};
  const sipXirr: Record<string, { fetchedAt: number; data: ReturnType<typeof computeHistoricalSipXirr> }> = {};
  const overlap: Record<string, { fetchedAt: number; data: ReturnType<typeof computeFundOverlapComparison> }> = {};

  // Default Top-3 rolling returns (1Y, 3Y, 5Y) + individual top 20 flagship rolling
  const defaultTop3Codes = topFlagships.slice(0, 3).map((s) => s.schemeCode);
  for (const win of [1, 3, 5] as const) {
    const k = `${[...defaultTop3Codes].sort().join(',')}|${win}`;
    rolling[k] = { fetchedAt: now, data: computeRollingReturns(topFlagships, defaultTop3Codes, win) };
  }
  for (const s of topFlagships.slice(0, 20)) {
    for (const win of [1, 3, 5] as const) {
      rolling[`${s.schemeCode}|${win}`] = {
        fetchedAt: now,
        data: computeRollingReturns([s], [s.schemeCode], win),
      };
    }
    for (const years of [3, 5, 10]) {
      for (const stepUp of [0, 10]) {
        sipXirr[`${s.schemeCode}|25000|${years}|${stepUp}`] = {
          fetchedAt: now,
          data: computeHistoricalSipXirr(s, 25000, years, stepUp),
        };
      }
    }
  }

  // Default overlap preset (top 3 equity funds)
  const overlapKey = [...defaultTop3Codes].sort().join(',');
  overlap[overlapKey] = {
    fetchedAt: now,
    data: computeFundOverlapComparison(schemes, defaultTop3Codes),
  };

  const analyticsPath = path.join(DATA_DIR, 'mf-analytics-precomputed.json');
  fs.writeFileSync(
    analyticsPath,
    JSON.stringify({ updatedAt: now, rolling, sipXirr, overlap, holdings4m: {} }),
    'utf8'
  );

  // Save refreshed master snapshot bundle so cold boots start straight on latest disclosures
  const masterPath = path.join(DATA_DIR, 'mf-master-snapshot.json');
  const categoryAverages = computeCategoryAverages(schemes);
  const disclosureMonth =
    schemes.find((s) => s.disclosureMonths?.[3] && s.disclosureMonths[3] !== 'Latest')
      ?.disclosureMonths[3] ?? 'Latest';
  const masterPayload = {
    fetchedAt: now,
    lastSyncedIso: new Date(now).toISOString(),
    nextSyncDueIso: new Date(now + 15 * 24 * 60 * 60 * 1000).toISOString(),
    disclosureMonth,
    isStale: false,
    source: 'RupeeVest Precomputed (Bi-Monthly Cache)',
    schemes,
    categoryAverages,
    stockMfOwnership: stockOwnershipMap,
  };
  fs.writeFileSync(masterPath, JSON.stringify(masterPayload), 'utf8');
  // Mirror into runtime .cache/ so running servers serve the refreshed snapshot immediately
  const cacheDir = path.resolve(process.cwd(), '.cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(path.join(cacheDir, 'mf-master-snapshot.json'), JSON.stringify(masterPayload), 'utf8');
  console.log(
    `[Precompute-MF] Saved mf-master-snapshot.json (${schemes.length} schemes, ${disclosureMonth}, ${Object.keys(stockOwnershipMap).length} stock ownership rows).`
  );
  console.log(
    `[Precompute-MF] Phase C complete: ${Object.keys(rolling).length} rolling, ${Object.keys(sipXirr).length} SIP XIRR, ${Object.keys(overlap).length} overlap cached.`
  );
  process.exit(0);
}

main().catch((err) => {
  console.error('[Precompute-MF] Fatal:', err);
  process.exit(1);
});
