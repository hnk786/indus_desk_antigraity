import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { isSuperAdminEmail } from '../../shared/superAdmins';
import type {
  ArchiveManifestEntry,
  BrandPreset,
  CalendarEvent,
  ChartWorkspaceState,
  CompanyDocument,
  CustomPdfTemplate,
  GeneratedSocialPost,
  MarketDataset,
  MutualFundScheme,
  NewsImpactItem,
  PdfTemplatePageData,
  PortfolioModel,
  Reg30Disclosure,
  ResearchReportRecord,
  RestoredArchiveEntry,
  RrgDailySnapshot,
  ScheduledCarouselDeck,
  StockRecord,
  VgmBasketRecord,
  WatchlistDailySnapshot,
} from '../types/market';
import type { SotpModelRecord } from '../types/sotp';
import type {
  ForwardDeploymentConfig,
  StrategyTradeRecord,
  TradeLedgerMode,
} from '../types/strategy';
import { toFirestoreDocId } from '../utils/analytics';
import { getConfiguredOwnerEmail } from '../utils/ownerAccess';
import {
  getDisplaySector,
  hydrateNormalizedStock,
  mergeNormalizedStocksWithBase,
} from '../utils/stockDisplay';
import { normalizeStockRecord, type NormalizedStockRecord } from './stockNormalizer';
import {
  buildStrategyDeploymentCreatePayload,
  buildStrategyTradeCreatePayload,
  buildStrategyTradeUpdatePatch,
  dedupeStrategyTradesByDocId,
  safeFiniteNum,
  sanitizeIsoStamp,
  sanitizeUniverseMode,
} from '../utils/strategyLedgerSanitizer';

/**
 * Persists all 9 read-optimized Firestore collections from an authenticated desk admin session.
 * Enforces blueprint volumetric boundaries before writing.
 */
export async function syncSeedDatasetToFirestore(dataset: MarketDataset): Promise<{
  syncedCollections: number;
  skippedReason?: string;
}> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    return {
      syncedCollections: 0,
      skippedReason: 'Sign in with a verified desk admin account to persist seed snapshots to Firestore.',
    };
  }

  const uid = user.uid;
  const isVerifiedOwner =
    Boolean(user.emailVerified) &&
    (user.email ?? '').trim().toLowerCase() === getConfiguredOwnerEmail();

  if (!isVerifiedOwner) {
    return {
      syncedCollections: 0,
      skippedReason: 'Public market catalog writes require verified desk admin permissions.',
    };
  }

  let activePath = 'market_indexes/nifty500_shard_1';

  try {
    const MAX_OPS_PER_BATCH = 350;
    let batch = writeBatch(db);
    let opCount = 0;

    const flushBatch = async (nextPath?: string) => {
      if (opCount > 0) {
        await batch.commit();
        batch = writeBatch(db);
        opCount = 0;
      }
      if (nextPath) activePath = nextPath;
    };

    const queueSet = async (
      ref: ReturnType<typeof doc>,
      data: Record<string, unknown>,
      pathLabel: string
    ) => {
      if (opCount >= MAX_OPS_PER_BATCH) {
        await flushBatch(pathLabel);
      }
      activePath = pathLabel;
      batch.set(ref, data);
      opCount += 1;
    };

    const queueUpdate = async (
      ref: ReturnType<typeof doc>,
      data: Record<string, unknown>,
      pathLabel: string
    ) => {
      if (opCount >= MAX_OPS_PER_BATCH) {
        await flushBatch(pathLabel);
      }
      activePath = pathLabel;
      batch.update(ref, data);
      opCount += 1;
    };

    const clampNum = (v: unknown, min = -1e12, max = 1e12, fallback = 0): number => {
      const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
      return Math.max(min, Math.min(max, n));
    };

    const safeNonEmpty = (v: unknown, fallback: string, maxLen: number): string => {
      const s = typeof v === 'string' ? v.trim() : '';
      return (s || fallback).slice(0, maxLen);
    };

    // 1. market_indexes fat-index shards
    await queueSet(
      doc(db, 'market_indexes', 'nifty500_shard_1'),
      {
        shardType: 'nifty500_shard_1',
        visibility: 'public_desk',
        asOfDate: safeNonEmpty(dataset.asOfDate, new Date().toISOString().slice(0, 10), 32),
        syncedAt: safeNonEmpty(dataset.syncedAtIso, new Date().toISOString(), 64),
        itemCount: Math.min(5000, dataset.stocks.length),
        items: dataset.stocks.slice(0, 100).map((s) => ({
          ticker: s.ticker,
          name: s.name,
          macroSector: s.macroSector ?? null,
          sector: getDisplaySector(s),
          group: s.group ?? null,
          industry: s.industry || s.basicIndustry || null,
          cmp: s.cmp,
          change1dPct: s.change1dPct,
          change1mPct: s.change1mPct,
          marketCapCr: s.marketCapCr,
          fwdPe: s.fwdPe,
          roePct: s.roePct,
          deliveryPct: s.deliveryPct,
          vGrade: s.vGrade,
          gGrade: s.gGrade,
          mGrade: s.mGrade,
          vgmGrade: s.vgmGrade,
          vgmScore: s.vgmScore,
          above50Dma: s.above50Dma,
          above200Dma: s.above200Dma,
        })),
        updatedByUid: uid,
      },
      'market_indexes/nifty500_shard_1'
    );

    await queueSet(
      doc(db, 'market_indexes', 'mf_master'),
      {
        shardType: 'mf_master',
        visibility: 'public_desk',
        asOfDate: safeNonEmpty(dataset.asOfDate, new Date().toISOString().slice(0, 10), 32),
        syncedAt: safeNonEmpty(dataset.syncedAtIso, new Date().toISOString(), 64),
        itemCount: Math.min(5000, dataset.mutualFunds.length),
        items: dataset.mutualFunds.slice(0, 100).map((m) => stripUndefinedDeep(m)),
        updatedByUid: uid,
      },
      'market_indexes/mf_master'
    );

    // Commit fat-index shards first so dashboard loads immediately even on large universes.
    // Note: `stocks_detail` holds the 49-field Screener fundamental master populated by the
    // offline ingestion pipeline (`scripts/ingest_indus_desk.py`), while `stock_mf_ownership`
    // is derived deterministically in-memory from `stocks` + `mutualFunds`. Skipping redundant
    // bulk overwrites of 1,200+ docs preserves Screener forensics and cuts sync writes by ~96%.
    await flushBatch('flows_and_events/fii_dii_flows');

    // 5. flows_and_events
    const syncedAtStamp = safeNonEmpty(dataset.syncedAtIso, new Date().toISOString(), 64);
    await queueSet(
      doc(db, 'flows_and_events', 'fii_dii_flows'),
      {
        docType: 'fii_dii_flows',
        visibility: 'public_desk',
        syncedAt: syncedAtStamp,
        records: dataset.fiiDiiFlows.slice(0, 100),
        updatedByUid: uid,
      },
      'flows_and_events/fii_dii_flows'
    );
    await queueSet(
      doc(db, 'flows_and_events', 'institutional_deals'),
      {
        docType: 'institutional_deals',
        visibility: 'public_desk',
        syncedAt: syncedAtStamp,
        records: dataset.deals.slice(0, 100),
        updatedByUid: uid,
      },
      'flows_and_events/institutional_deals'
    );
    await queueSet(
      doc(db, 'flows_and_events', 'desk_alerts'),
      {
        docType: 'desk_alerts',
        visibility: 'public_desk',
        syncedAt: syncedAtStamp,
        records: dataset.alerts.slice(0, 100),
        updatedByUid: uid,
      },
      'flows_and_events/desk_alerts'
    );
    await queueSet(
      doc(db, 'flows_and_events', 'calendars'),
      {
        docType: 'calendars',
        visibility: 'public_desk',
        syncedAt: syncedAtStamp,
        records: dataset.calendars.slice(0, 100),
        updatedByUid: uid,
      },
      'flows_and_events/calendars'
    );
    await queueSet(
      doc(db, 'flows_and_events', 'reg30_disclosures'),
      {
        docType: 'reg30_disclosures',
        visibility: 'public_desk',
        syncedAt: syncedAtStamp,
        records: dataset.reg30Disclosures.slice(0, 100).map((r) => stripUndefinedDeep(r)),
        updatedByUid: uid,
      },
      'flows_and_events/reg30_disclosures'
    );

    // 5b. company_documents (Document Vault filings)
    for (const cdoc of dataset.companyDocuments.slice(0, 40)) {
      const cdocId = toFirestoreDocId(cdoc.id);
      await queueSet(
        doc(db, 'company_documents', cdocId),
        {
          id: cdoc.id.slice(0, 96),
          ticker: safeNonEmpty(cdoc.ticker, 'NSE', 24),
          companyName: safeNonEmpty(cdoc.companyName, cdoc.ticker, 120),
          docType: cdoc.docType,
          fiscalQuarter: safeNonEmpty(cdoc.fiscalQuarter, 'FY26', 24),
          filingDate: safeNonEmpty(cdoc.filingDate, dataset.asOfDate, 32),
          title: safeNonEmpty(cdoc.title, 'Corporate Filing', 180),
          ...(cdoc.sourceExchange ? { sourceExchange: cdoc.sourceExchange.slice(0, 32) } : {}),
          extractedText: safeNonEmpty(cdoc.extractedText, 'Filing summary unavailable.', 180000),
          wordCount: Math.max(1, Math.min(50000, Math.round(cdoc.wordCount || 1))),
          ingestionMode: cdoc.ingestionMode,
          ...(cdoc.fileName ? { fileName: cdoc.fileName.slice(0, 140) } : {}),
          visibility: 'public_desk',
          updatedAtIso: safeNonEmpty(cdoc.updatedAtIso, syncedAtStamp, 64),
          updatedByUid: uid,
        },
        `company_documents/${cdocId}`
      );
    }

    // 6. commodities (10 benchmarks with 90-day historical arrays & Nifty 500 sensitivity links)
    for (const c of dataset.commoditiesExtended) {
      const cid = toFirestoreDocId(c.id);
      await queueSet(
        doc(db, 'commodities', cid),
        {
          symbol: safeNonEmpty(c.symbol, cid, 32),
          name: safeNonEmpty(c.label, c.symbol, 80),
          ...(c.category ? { category: c.category } : {}),
          ...(c.secondaryQuote ? { secondaryQuote: c.secondaryQuote.slice(0, 80) } : {}),
          visibility: 'public_desk',
          lastValue: clampNum(c.lastValue),
          change1dPct: clampNum(c.change1dPct),
          ...(typeof c.change1wPct === 'number' ? { change1wPct: c.change1wPct } : {}),
          change1mPct: clampNum(c.change1mPct),
          ...(typeof c.changeYtdPct === 'number' ? { changeYtdPct: c.changeYtdPct } : {}),
          ...(typeof c.high52w === 'number' ? { high52w: c.high52w } : {}),
          ...(typeof c.low52w === 'number' ? { low52w: c.low52w } : {}),
          ...(c.trendSignal ? { trendSignal: c.trendSignal } : {}),
          unit: safeNonEmpty(c.unit, 'USD', 32),
          sparkline: (c.sparkline ?? []).slice(0, 30),
          ...(Array.isArray(c.history90d)
            ? { history90d: c.history90d.slice(-90).map((p) => ({ date: p.date, close: p.close })) }
            : {}),
          impactSectors: (c.impactSectors ?? []).slice(0, 10),
          ...(Array.isArray(c.marginSensitivities)
            ? {
                marginSensitivities: c.marginSensitivities.slice(0, 24).map((m) => ({
                  ticker: m.ticker,
                  direction: m.direction,
                  ebitdaBpsPer5PctMove: m.ebitdaBpsPer5PctMove,
                  transmissionChannel: m.transmissionChannel.slice(0, 220),
                })),
              }
            : {}),
          ...(c.macroNote ? { macroNote: c.macroNote.slice(0, 360) } : {}),
          updatedByUid: uid,
        },
        `commodities/${cid}`
      );
    }

    // 7. market_news (cap to latest 20 items to stay quota-efficient)
    for (const item of dataset.news.slice(0, 20)) {
      const nid = toFirestoreDocId(item.id);
      const safeHeadline = safeNonEmpty(item.headline, 'Market Update Headline', 240);
      await queueSet(
        doc(db, 'market_news', nid),
        {
          headline: safeHeadline.length >= 5 ? safeHeadline : `${safeHeadline} Update`,
          source: safeNonEmpty(item.source, 'NSE Wire', 80),
          publishedAt: safeNonEmpty(item.publishedAt, syncedAtStamp, 64),
          sentiment: item.sentiment,
          confidencePct: Math.max(0, Math.min(100, Math.round(item.confidencePct || 0))),
          impactHorizon: item.impactHorizon,
          plLineItem: item.plLineItem,
          plTransmissionNote: (item.plTransmissionNote ?? '').slice(0, 320),
          impactSummary: (item.impactSummary ?? '').slice(0, 500),
          affectedSectors: (item.affectedSectors ?? []).slice(0, 10),
          affectedTickers: (item.affectedTickers ?? []).slice(0, 15),
          ...(item.modelUsed ? { modelUsed: item.modelUsed.slice(0, 64) } : {}),
          ...(typeof item.isCustomAnalyzed === 'boolean'
            ? { isCustomAnalyzed: item.isCustomAnalyzed }
            : {}),
          visibility: 'public_desk',
          updatedByUid: uid,
        },
        `market_news/${nid}`
      );
    }

    // 8. research_reports (seed desk reports if not yet present to preserve immutable createdAt)
    for (const rep of dataset.reports) {
      const repId = toFirestoreDocId(rep.id);
      const repRef = doc(db, 'research_reports', repId);
      const existingRep = await getDoc(repRef).catch(() => null);
      if (!existingRep || !existingRep.exists()) {
        await queueSet(
          repRef,
          {
            ticker: safeNonEmpty(rep.ticker, 'NIFTY', 24),
            title: safeNonEmpty(rep.title, 'Research Note', 180),
            rating: rep.rating,
            targetPrice: clampNum(rep.targetPrice, 0),
            thesisSummary: safeNonEmpty(rep.thesisSummary, 'Institutional research note.', 4000),
            keyRisks: (rep.keyRisks ?? '').slice(0, 2000),
            visibility: 'public_desk',
            authorId: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          `research_reports/${repId}`
        );
      }
    }

    // 9. user_portfolios (owner-isolated model portfolio, idempotent)
    const portId = toFirestoreDocId(`${uid}_core_alpha`);
    const portRef = doc(db, 'user_portfolios', portId);
    const existingPort = await getDoc(portRef).catch(() => null);
    const seedHoldings = dataset.defaultPortfolio.holdings
      .slice(0, 60)
      .map((h) => stripUndefinedDeep(h));
    const seedWatchlist = (dataset.defaultPortfolio.watchlist ?? []).slice(0, 40);
    const seedSavedScreens = (dataset.defaultPortfolio.savedScreens ?? [])
      .slice(0, 20)
      .map((s) => stripUndefinedDeep(s));

    if (!existingPort || !existingPort.exists()) {
      await queueSet(
        portRef,
        {
          name: safeNonEmpty(dataset.defaultPortfolio.name, 'Core Portfolio', 100),
          benchmark: safeNonEmpty(dataset.defaultPortfolio.benchmark, 'NIFTY 500', 32),
          ownerId: uid,
          holdings: seedHoldings,
          watchlist: seedWatchlist,
          savedScreens: seedSavedScreens,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        `user_portfolios/${portId}`
      );
    } else {
      await queueUpdate(
        portRef,
        {
          name: safeNonEmpty(dataset.defaultPortfolio.name, 'Core Portfolio', 100),
          benchmark: safeNonEmpty(dataset.defaultPortfolio.benchmark, 'NIFTY 500', 32),
          holdings: seedHoldings,
          watchlist: seedWatchlist,
          savedScreens: seedSavedScreens,
          updatedAt: serverTimestamp(),
        },
        `user_portfolios/${portId}`
      );
    }

    // 10-11. Owner-only brand_presets & generated_posts (strictly when verified platform owner)
    let syncedCount = 7;
    if (isVerifiedOwner) {
      for (const preset of (dataset.brandPresets ?? []).slice(0, 10)) {
        const pid = toFirestoreDocId(preset.id);
        await queueSet(
          doc(db, 'brand_presets', pid),
          stripUndefinedDeep({
            ...preset,
            updatedByUid: uid,
          }),
          `brand_presets/${pid}`
        );
      }
      for (const post of (dataset.generatedPosts ?? []).slice(0, 20)) {
        const gid = toFirestoreDocId(post.id);
        await queueSet(
          doc(db, 'generated_posts', gid),
          stripUndefinedDeep({
            ...post,
            updatedByUid: uid,
          }),
          `generated_posts/${gid}`
        );
      }
      syncedCount = 12;
    }

    await flushBatch();
    return { syncedCollections: syncedCount };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('resource-exhausted') || msg.includes('Quota') || msg.includes('quota')) {
      console.warn('Firestore daily write quota exceeded. Operating on local memory/storage state.');
      return { syncedCollections: 0, skippedReason: 'Firestore daily write quota exceeded. Operating on local state.' };
    }
    handleFirestoreError(error, OperationType.WRITE, activePath);
  }
}

export async function readFatIndexSyncMeta(): Promise<{ asOfDate: string; syncedAt: string } | null> {
  const path = 'market_indexes/nifty500_shard_1';
  try {
    const snap = await getDoc(doc(db, 'market_indexes', 'nifty500_shard_1'));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      asOfDate: String(data.asOfDate ?? ''),
      syncedAt: String(data.syncedAt ?? ''),
    };
  } catch (error) {
    if (error instanceof Error && error.message.includes('Missing or insufficient permissions')) {
      return null;
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

/**
 * Reads `stocks_detail` documents from Firestore and normalizes every document via
 * `normalizeStockRecord` from `./stockNormalizer` (preserving Screener's natural
 * `sector > group > industry > stock` hierarchy and strict `null` forensics/Piotroski
 * values without falling back to 'IT' or 6).
 */
export async function readStocksDetailFromFirestore(
  baseStocks?: StockRecord[]
): Promise<{
  normalized: NormalizedStockRecord[];
  stocks: StockRecord[];
} | null> {
  const path = 'stocks_detail';
  try {
    const q = query(collection(db, 'stocks_detail'), where('visibility', '==', 'public_desk'));
    const snap = await getDocs(q);
    if (snap.empty) return null;

    const normalized: NormalizedStockRecord[] = [];
    for (const d of snap.docs) {
      const rec = normalizeStockRecord({ ticker: d.id, ...d.data() });
      if (rec) normalized.push(rec);
    }
    if (normalized.length === 0) return null;

    const stocks =
      baseStocks && baseStocks.length > 0
        ? mergeNormalizedStocksWithBase(normalized, baseStocks)
        : normalized.map((n) => hydrateNormalizedStock(n));

    return { normalized, stocks };
  } catch (error) {
    if (error instanceof Error && error.message.includes('Missing or insufficient permissions')) {
      return null;
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/**
 * Reads a single `stocks_detail/{ticker}` document through `normalizeStockRecord`.
 */
export async function readSingleStockDetailFromFirestore(
  ticker: string
): Promise<NormalizedStockRecord | null> {
  const docId = toFirestoreDocId(ticker);
  const path = `stocks_detail/${docId}`;
  try {
    const snap = await getDoc(doc(db, 'stocks_detail', docId));
    if (!snap.exists()) return null;
    return normalizeStockRecord({ ticker: snap.id, ...snap.data() });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Missing or insufficient permissions')) {
      return null;
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

/**
 * Reads the consolidated mutual fund universe directly from Firestore `market_indexes/mf_master`.
 * Returns null if the collection has not been seeded yet or lacks complete RupeeVest fields.
 */
export async function readMfMasterFromFirestore(): Promise<{
  schemes: MutualFundScheme[];
  asOfDate: string;
  syncedAt: string;
} | null> {
  const path = 'market_indexes/mf_master';
  try {
    const snap = await getDoc(doc(db, 'market_indexes', 'mf_master'));
    if (!snap.exists()) return null;
    const data = snap.data();
    if (!Array.isArray(data.items) || data.items.length === 0) return null;
    const validSchemes = data.items.filter(
      (item: unknown): item is MutualFundScheme =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as MutualFundScheme).schemeCode === 'string' &&
        Array.isArray((item as MutualFundScheme).navHistory60m) &&
        (item as MutualFundScheme).navHistory60m.length >= 12 &&
        Array.isArray((item as MutualFundScheme).holdings4m) &&
        Array.isArray((item as MutualFundScheme).monthlyAllocations) &&
        (item as MutualFundScheme).monthlyAllocations.length === 4
    );
    if (validSchemes.length === 0) return null;
    return {
      schemes: validSchemes,
      asOfDate: String(data.asOfDate ?? ''),
      syncedAt: String(data.syncedAt ?? ''),
    };
  } catch (error) {
    if (error instanceof Error && error.message.includes('Missing or insufficient permissions')) {
      return null;
    }
    return null;
  }
}

export async function saveUserPortfolioToFirestore(portfolio: PortfolioModel): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const docId = toFirestoreDocId(`${user.uid}_${portfolio.id}`);
  const path = `user_portfolios/${docId}`;
  const ref = doc(db, 'user_portfolios', docId);
  const cleanHoldings = portfolio.holdings.slice(0, 60).map((h) => stripUndefinedDeep(h));
  const cleanWatchlist = (portfolio.watchlist ?? []).slice(0, 40);
  const cleanSavedScreens = (portfolio.savedScreens ?? [])
    .slice(0, 20)
    .map((s) => stripUndefinedDeep(s));

  try {
    const existing = await getDoc(ref).catch(() => null);
    if (existing && existing.exists()) {
      const batch = writeBatch(db);
      batch.update(ref, {
        name: portfolio.name.slice(0, 100),
        benchmark: portfolio.benchmark.slice(0, 32),
        holdings: cleanHoldings,
        watchlist: cleanWatchlist,
        savedScreens: cleanSavedScreens,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } else {
      await setDoc(ref, {
        name: portfolio.name.slice(0, 100),
        benchmark: portfolio.benchmark.slice(0, 32),
        ownerId: user.uid,
        holdings: cleanHoldings,
        watchlist: cleanWatchlist,
        savedScreens: cleanSavedScreens,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('resource-exhausted') || msg.includes('Quota') || msg.includes('quota')) {
      console.warn('Firestore daily write quota exceeded. Portfolio saved in local state.');
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadUserPortfolioFromFirestore(): Promise<PortfolioModel | null> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return null;

  const path = 'user_portfolios';
  try {
    const q = query(collection(db, 'user_portfolios'), where('ownerId', '==', user.uid));
    const snap = await getDocs(q);
    if (snap.empty) return null;
    const first = snap.docs[0];
    const data = first.data();
    return {
      id: first.id,
      name: String(data.name ?? 'My Portfolio'),
      benchmark: String(data.benchmark ?? 'NIFTY 500'),
      holdings: Array.isArray(data.holdings)
        ? data.holdings.map((h: Record<string, unknown>) => ({
            ticker: String(h.ticker ?? ''),
            quantity: typeof h.quantity === 'number' && h.quantity > 0 ? h.quantity : 100,
            weightPct: typeof h.weightPct === 'number' ? h.weightPct : 10,
            avgCost: typeof h.avgCost === 'number' ? h.avgCost : 100,
            buyDateIso: typeof h.buyDateIso === 'string' ? h.buyDateIso : undefined,
          }))
        : [],
      watchlist: Array.isArray(data.watchlist)
        ? data.watchlist.filter((x): x is string => typeof x === 'string')
        : [],
      savedScreens: Array.isArray(data.savedScreens) ? data.savedScreens : [],
      updatedAtIso: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveResearchReportToFirestore(report: ResearchReportRecord): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const docId = toFirestoreDocId(report.id);
  const path = `research_reports/${docId}`;
  try {
    await setDoc(doc(db, 'research_reports', docId), {
      ticker: report.ticker.slice(0, 32),
      title: report.title.slice(0, 220),
      rating: report.rating,
      targetPrice: report.targetPrice,
      thesisSummary: report.thesisSummary.slice(0, 4000),
      keyRisks: (report.keyRisks || 'Monitor earnings and macro risk.').slice(0, 2000),
      visibility: 'private',
      authorId: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('resource-exhausted') || msg.includes('Quota') || msg.includes('quota')) {
      console.warn('Firestore daily write quota exceeded. Research report saved locally.');
      return;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

export async function loadCachedInstitutionalReport(
  cacheKey: string
): Promise<import('../types/research').InstitutionalReport | null> {
  const docId = toFirestoreDocId(cacheKey);
  const path = `research_reports/${docId}`;
  try {
    const snap = await getDoc(doc(db, 'research_reports', docId));
    if (!snap.exists()) return null;
    const data = snap.data();
    if (data && data.reportData && typeof data.reportData === 'object') {
      return data.reportData as import('../types/research').InstitutionalReport;
    }
    return null;
  } catch (error) {
    if (error instanceof Error && error.message.includes('Missing or insufficient permissions')) {
      return null;
    }
    return null;
  }
}

export async function saveCachedInstitutionalReport(
  report: import('../types/research').InstitutionalReport
): Promise<{ persisted: boolean; reason?: string }> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    return {
      persisted: false,
      reason: 'Cached in server session (sign in with verified Google account to persist across devices in Firestore).',
    };
  }

  const docId = toFirestoreDocId(report.cacheKey);
  const path = `research_reports/${docId}`;
  const ref = doc(db, 'research_reports', docId);
  const cleanReportData = stripUndefinedDeep(report);
  const rating =
    report.reportType === 'stock'
      ? report.stockKpis?.recommendation ?? 'MARKET PERFORM / HOLD'
      : report.sectorKpis?.stance ?? 'NEUTRAL';
  const targetPrice =
    report.reportType === 'stock' ? Math.max(0, report.stockKpis?.targetPrice12m ?? 0) : 0;
  const keyRisks = report.section1.bearSummary.join(' | ').slice(0, 2000);

  try {
    const existing = await getDoc(ref).catch(() => null);
    if (existing && existing.exists()) {
      const batch = writeBatch(db);
      batch.update(ref, {
        title: report.headlineThesis.slice(0, 220),
        rating,
        targetPrice,
        thesisSummary: report.section1.executiveSummary.slice(0, 4000),
        keyRisks: keyRisks || 'Monitor macro and execution risk.',
        reportType: report.reportType,
        reportStyle: report.reportStyle,
        cacheKey: docId,
        reportIdCode: report.reportId.slice(0, 48),
        generatedAtIso: report.generatedAtIso.slice(0, 64),
        sourceMode: report.sourceMode,
        reportData: cleanReportData,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } else {
      await setDoc(ref, {
        ticker: report.subjectKey.slice(0, 32),
        title: report.headlineThesis.slice(0, 220),
        rating,
        targetPrice,
        thesisSummary: report.section1.executiveSummary.slice(0, 4000),
        keyRisks: keyRisks || 'Monitor macro and execution risk.',
        reportType: report.reportType,
        reportStyle: report.reportStyle,
        cacheKey: docId,
        reportIdCode: report.reportId.slice(0, 48),
        generatedAtIso: report.generatedAtIso.slice(0, 64),
        sourceMode: report.sourceMode,
        reportData: cleanReportData,
        visibility: 'private',
        authorId: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return { persisted: true };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/**
 * Persists a newly scored custom news headline to Firestore `market_news`.
 * Writes as `private` for verified desk analysts (or `public_desk` when admin) in line with firestore.rules.
 */
export async function saveMarketNewsItemToFirestore(
  item: NewsImpactItem
): Promise<{ persisted: boolean; reason?: string }> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    return {
      persisted: false,
      reason: 'Scored in desk session (sign in with verified Google account to persist to Firestore market_news).',
    };
  }

  const docId = toFirestoreDocId(item.id);
  const path = `market_news/${docId}`;
  const visibility = isSuperAdminEmail(user.email) ? 'public_desk' : 'private';

  try {
    await setDoc(doc(db, 'market_news', docId), {
      headline: item.headline.slice(0, 240),
      source: item.source.slice(0, 80),
      publishedAt: item.publishedAt.slice(0, 64),
      sentiment: item.sentiment,
      confidencePct: Math.max(0, Math.min(100, Math.round(item.confidencePct))),
      impactHorizon: item.impactHorizon,
      plLineItem: item.plLineItem,
      plTransmissionNote: item.plTransmissionNote.slice(0, 320),
      impactSummary: item.impactSummary.slice(0, 500),
      affectedSectors: item.affectedSectors.slice(0, 10),
      affectedTickers: item.affectedTickers.slice(0, 15),
      ...(item.modelUsed ? { modelUsed: item.modelUsed.slice(0, 64) } : {}),
      isCustomAnalyzed: true,
      visibility,
      updatedByUid: user.uid,
    });
    return { persisted: true };
  } catch (error) {
    if (error instanceof Error && error.message.includes('Missing or insufficient permissions')) {
      return {
        persisted: false,
        reason: 'Scored in server session (Firestore write denied by rules for current account).',
      };
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function readMacroCalendarFromFirestore(): Promise<CalendarEvent[] | null> {
  try {
    const snap = await getDoc(doc(db, 'flows_and_events', 'calendars'));
    if (!snap.exists()) return null;
    const data = snap.data();
    if (!Array.isArray(data.records) || data.records.length === 0) return null;
    return data.records as CalendarEvent[];
  } catch {
    return null;
  }
}

export async function readMarketNewsFromFirestore(): Promise<NewsImpactItem[] | null> {
  try {
    const q = query(collection(db, 'market_news'), where('visibility', '==', 'public_desk'));
    const snap = await getDocs(q);
    if (snap.empty) return null;
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        headline: String(data.headline ?? ''),
        source: String(data.source ?? 'Institutional Wire'),
        publishedAt: String(data.publishedAt ?? ''),
        sentiment: (data.sentiment ?? 'NEUTRAL') as NewsImpactItem['sentiment'],
        confidencePct: typeof data.confidencePct === 'number' ? data.confidencePct : 85,
        impactHorizon: (data.impactHorizon ?? 'Tactical (1–5D)') as NewsImpactItem['impactHorizon'],
        plLineItem: (data.plLineItem ?? 'Revenue') as NewsImpactItem['plLineItem'],
        plTransmissionNote: String(data.plTransmissionNote ?? ''),
        impactSummary: String(data.impactSummary ?? ''),
        affectedSectors: Array.isArray(data.affectedSectors) ? data.affectedSectors : [],
        affectedTickers: Array.isArray(data.affectedTickers) ? data.affectedTickers : [],
        modelUsed: typeof data.modelUsed === 'string' ? data.modelUsed : undefined,
        isCustomAnalyzed: Boolean(data.isCustomAnalyzed),
      };
    });
  } catch {
    return null;
  }
}

export async function saveCompanyDocumentToFirestore(
  docRecord: CompanyDocument
): Promise<{ persisted: boolean; reason?: string }> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    return {
      persisted: false,
      reason: 'Saved in server Document Vault (sign in with verified Google account to persist to Firestore).',
    };
  }

  const docId = toFirestoreDocId(docRecord.id);
  const visibility = isSuperAdminEmail(user.email) ? 'public_desk' : 'private';

  try {
    await setDoc(doc(db, 'company_documents', docId), {
      id: docRecord.id.slice(0, 96),
      ticker: docRecord.ticker.slice(0, 24),
      companyName: docRecord.companyName.slice(0, 120),
      docType: docRecord.docType,
      fiscalQuarter: docRecord.fiscalQuarter.slice(0, 24),
      filingDate: docRecord.filingDate.slice(0, 32),
      title: docRecord.title.slice(0, 180),
      ...(docRecord.sourceExchange ? { sourceExchange: docRecord.sourceExchange.slice(0, 32) } : {}),
      extractedText: docRecord.extractedText.slice(0, 180000),
      wordCount: Math.max(1, Math.min(50000, Math.round(docRecord.wordCount))),
      ingestionMode: docRecord.ingestionMode,
      ...(docRecord.fileName ? { fileName: docRecord.fileName.slice(0, 140) } : {}),
      visibility,
      updatedAtIso: docRecord.updatedAtIso.slice(0, 64),
      updatedByUid: user.uid,
    });
    return { persisted: true };
  } catch {
    return {
      persisted: false,
      reason: 'Saved in server Document Vault (Firestore write skipped for current account).',
    };
  }
}

/**
 * Fire-and-forget Firestore persistence for newly parsed Reg. 30 / M&A / Form C announcements
 * so UI updates and HTTP responses are never delayed by database roundtrips.
 */
export function saveReg30DisclosuresFireAndForget(disclosures: Reg30Disclosure[]): void {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !isSuperAdminEmail(user.email)) {
    return;
  }
  void setDoc(doc(db, 'flows_and_events', 'reg30_disclosures'), {
    docType: 'reg30_disclosures',
    visibility: 'public_desk',
    syncedAt: new Date().toISOString(),
    records: disclosures.slice(0, 100).map((r) => stripUndefinedDeep(r)),
    updatedByUid: user.uid,
  }).catch(() => {
    // Intentionally fire-and-forget; never block UI on background persistence
  });
}

function isCurrentUserVerifiedOwner(): boolean {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return false;
  return (user.email ?? '').trim().toLowerCase() === getConfiguredOwnerEmail();
}

export async function loadBrandPresetsFromFirestore(): Promise<BrandPreset[] | null> {
  if (!isCurrentUserVerifiedOwner()) return null;
  try {
    const snap = await getDocs(collection(db, 'brand_presets'));
    if (snap.empty) return null;
    return snap.docs.map((d) => {
      const data = d.data() as BrandPreset;
      return { ...data, id: data.id || d.id };
    });
  } catch {
    return null;
  }
}

export async function saveBrandPresetToFirestore(
  preset: BrandPreset
): Promise<{ persisted: boolean; reason?: string }> {
  const user = auth.currentUser;
  if (!user || !isCurrentUserVerifiedOwner()) {
    return {
      persisted: false,
      reason: 'Updated in local session (sign in with owner Google account to persist to Firestore).',
    };
  }
  try {
    const docId = toFirestoreDocId(preset.id);
    await setDoc(
      doc(db, 'brand_presets', docId),
      stripUndefinedDeep({
        id: preset.id.slice(0, 64),
        brandName: preset.brandName.slice(0, 120),
        tagline: preset.tagline.slice(0, 200),
        channelType: preset.channelType,
        authorName: preset.authorName.slice(0, 120),
        authorCredentials: preset.authorCredentials.slice(0, 200),
        handle: preset.handle.slice(0, 80),
        monogram: preset.monogram.slice(0, 8),
        ...(preset.logoDataUrl ? { logoDataUrl: preset.logoDataUrl.slice(0, 350000) } : {}),
        colors: preset.colors,
        sebiDisclaimerFooter: preset.sebiDisclaimerFooter.slice(0, 1200),
        updatedAtIso: preset.updatedAtIso.slice(0, 64),
        updatedByUid: user.uid,
      })
    );
    return { persisted: true };
  } catch {
    return {
      persisted: false,
      reason: 'Updated in workspace (Firestore owner rule rejected write).',
    };
  }
}

export async function loadGeneratedPostsFromFirestore(): Promise<GeneratedSocialPost[] | null> {
  if (!isCurrentUserVerifiedOwner()) return null;
  try {
    const snap = await getDocs(collection(db, 'generated_posts'));
    if (snap.empty) return null;
    const rows = snap.docs.map((d) => {
      const data = d.data() as GeneratedSocialPost;
      return { ...data, id: data.id || d.id };
    });
    rows.sort((a, b) => (b.updatedAtIso || '').localeCompare(a.updatedAtIso || ''));
    return rows;
  } catch {
    return null;
  }
}

export async function saveGeneratedPostToFirestore(
  post: GeneratedSocialPost
): Promise<{ persisted: boolean; reason?: string }> {
  const user = auth.currentUser;
  if (!user || !isCurrentUserVerifiedOwner()) {
    return {
      persisted: false,
      reason: 'Saved in local session (owner sign-in required for Firestore persistence).',
    };
  }
  try {
    const docId = toFirestoreDocId(post.id);
    await setDoc(
      doc(db, 'generated_posts', docId),
      stripUndefinedDeep({
        ...post,
        id: post.id.slice(0, 96),
        brandPresetId: post.brandPresetId.slice(0, 64),
        brandName: post.brandName.slice(0, 120),
        styleLabel: post.styleLabel.slice(0, 80),
        topic: post.topic.slice(0, 240),
        feedPostBody: post.feedPostBody.slice(0, 12000),
        updatedByUid: user.uid,
      })
    );
    return { persisted: true };
  } catch {
    return {
      persisted: false,
      reason: 'Saved in workspace (Firestore owner write skipped).',
    };
  }
}

export async function deleteGeneratedPostFromFirestore(postId: string): Promise<void> {
  if (!isCurrentUserVerifiedOwner()) return;
  try {
    await deleteDoc(doc(db, 'generated_posts', toFirestoreDocId(postId)));
  } catch {
    // non-fatal cleanup
  }
}

/**
 * Loads owner-only custom PDF templates from `custom_pdf_templates` and rehydrates each
 * template's split `template_pages` subcollection ordered by `pageIndex`.
 */
export async function loadCustomPdfTemplatesFromFirestore(): Promise<CustomPdfTemplate[] | null> {
  if (!isCurrentUserVerifiedOwner()) return null;
  try {
    const snap = await getDocs(collection(db, 'custom_pdf_templates'));
    if (snap.empty) return null;

    const templates = await Promise.all(
      snap.docs.map(async (d) => {
        const meta = d.data() as Omit<CustomPdfTemplate, 'pages'>;
        const pagesSnap = await getDocs(
          collection(db, 'custom_pdf_templates', d.id, 'template_pages')
        ).catch(() => null);

        const pages: PdfTemplatePageData[] = pagesSnap
          ? pagesSnap.docs
              .map((pd) => {
                const pdata = pd.data() as PdfTemplatePageData;
                return {
                  pageIndex: Number(pdata.pageIndex) || 0,
                  width: Number(pdata.width) || meta.pageWidth || 540,
                  height: Number(pdata.height) || meta.pageHeight || 675,
                  pagePdfBase64: typeof pdata.pagePdfBase64 === 'string' ? pdata.pagePdfBase64 : '',
                  bgHintHex: typeof pdata.bgHintHex === 'string' ? pdata.bgHintHex : undefined,
                  slideTitle: typeof pdata.slideTitle === 'string' ? pdata.slideTitle : undefined,
                  slots: Array.isArray(pdata.slots) ? pdata.slots : [],
                };
              })
              .sort((a, b) => a.pageIndex - b.pageIndex)
          : [];

        return {
          ...meta,
          id: meta.id || d.id,
          pages,
        } as CustomPdfTemplate;
      })
    );

    return templates.filter((t) => t.pages.length > 0);
  } catch {
    return null;
  }
}

/**
 * Persists a PDF template by writing lightweight metadata to `custom_pdf_templates/{templateId}`
 * and splitting every page's PDF base64 chunk + slot coordinates into `template_pages/page_{i}`
 * so no individual Firestore document ever approaches the 1 MiB ceiling.
 */
export async function saveCustomPdfTemplateToFirestore(
  template: CustomPdfTemplate
): Promise<{ persisted: boolean; reason?: string }> {
  const user = auth.currentUser;
  if (!user || !isCurrentUserVerifiedOwner()) {
    return {
      persisted: false,
      reason: 'Saved in local workspace (owner Google sign-in required for Firestore persistence).',
    };
  }

  try {
    const docId = toFirestoreDocId(template.id);
    const parentRef = doc(db, 'custom_pdf_templates', docId);
    const nowIso = template.updatedAtIso || new Date().toISOString();

    // 1. Write parent metadata first so the Master Gate exists() check passes for subcollection pages
    await setDoc(
      parentRef,
      stripUndefinedDeep({
        id: template.id.slice(0, 96),
        name: template.name.slice(0, 140),
        fileName: template.fileName.slice(0, 140),
        badge: template.badge.slice(0, 16),
        dayOfWeek: template.dayOfWeek,
        seriesTitle: template.seriesTitle.slice(0, 120),
        brandPresetId: template.brandPresetId.slice(0, 64),
        pageCount: Math.max(1, Math.min(24, template.pages.length)),
        pageWidth: Math.max(100, Math.min(2000, template.pageWidth || 540)),
        pageHeight: Math.max(100, Math.min(2000, template.pageHeight || 675)),
        totalSlots: Math.max(
          0,
          Math.min(
            300,
            template.pages.reduce((acc, p) => acc + p.slots.length, 0)
          )
        ),
        ...(typeof template.isSeedTemplate === 'boolean'
          ? { isSeedTemplate: template.isSeedTemplate }
          : {}),
        createdAtIso: (template.createdAtIso || nowIso).slice(0, 64),
        updatedAtIso: nowIso.slice(0, 64),
        updatedByUid: user.uid,
      })
    );

    // 2. Write each page sequentially/batched into `template_pages/page_{i}` (< 750 KB per doc)
    const batch = writeBatch(db);
    for (let i = 0; i < Math.min(24, template.pages.length); i++) {
      const page = template.pages[i];
      const pageId = `page_${String(i).padStart(2, '0')}`;
      const pageRef = doc(db, 'custom_pdf_templates', docId, 'template_pages', pageId);
      const safeB64 =
        typeof page.pagePdfBase64 === 'string' && page.pagePdfBase64.length <= 740_000
          ? page.pagePdfBase64
          : '';
      batch.set(
        pageRef,
        stripUndefinedDeep({
          pageIndex: i,
          width: Math.max(100, Math.min(2000, page.width || 540)),
          height: Math.max(100, Math.min(2000, page.height || 675)),
          pagePdfBase64: safeB64,
          ...(page.bgHintHex ? { bgHintHex: page.bgHintHex.slice(0, 16) } : {}),
          ...(page.slideTitle ? { slideTitle: page.slideTitle.slice(0, 120) } : {}),
          slots: page.slots.slice(0, 40),
          updatedAtIso: nowIso.slice(0, 64),
          updatedByUid: user.uid,
        })
      );
    }
    await batch.commit();

    return { persisted: true };
  } catch {
    return {
      persisted: false,
      reason: 'Saved in local workspace (Firestore owner write skipped).',
    };
  }
}

export async function deleteCustomPdfTemplateFromFirestore(templateId: string): Promise<void> {
  if (!isCurrentUserVerifiedOwner()) return;
  try {
    const docId = toFirestoreDocId(templateId);
    const pagesSnap = await getDocs(
      collection(db, 'custom_pdf_templates', docId, 'template_pages')
    ).catch(() => null);
    if (pagesSnap && !pagesSnap.empty) {
      const batch = writeBatch(db);
      for (const p of pagesSnap.docs) {
        batch.delete(p.ref);
      }
      await batch.commit();
    }
    await deleteDoc(doc(db, 'custom_pdf_templates', docId));
  } catch {
    // non-fatal cleanup
  }
}

export async function loadScheduledCarouselsFromFirestore(): Promise<ScheduledCarouselDeck[] | null> {
  if (!isCurrentUserVerifiedOwner()) return null;
  try {
    const snap = await getDocs(collection(db, 'scheduled_carousels'));
    if (snap.empty) return null;
    const order = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const decks = snap.docs.map((d) => {
      const data = d.data() as ScheduledCarouselDeck;
      return { ...data, id: data.id || d.id };
    });
    decks.sort((a, b) => order.indexOf(a.dayOfWeek) - order.indexOf(b.dayOfWeek));
    return decks;
  } catch {
    return null;
  }
}

export async function saveScheduledCarouselToFirestore(
  deck: ScheduledCarouselDeck
): Promise<{ persisted: boolean; reason?: string }> {
  const user = auth.currentUser;
  if (!user || !isCurrentUserVerifiedOwner()) {
    return {
      persisted: false,
      reason: 'Updated in local session (owner sign-in required for Firestore persistence).',
    };
  }

  try {
    const docId = toFirestoreDocId(deck.id);
    await setDoc(
      doc(db, 'scheduled_carousels', docId),
      stripUndefinedDeep({
        ...deck,
        id: deck.id.slice(0, 96),
        badge: deck.badge.slice(0, 16),
        seriesTitle: deck.seriesTitle.slice(0, 120),
        templateId: deck.templateId.slice(0, 96),
        templateName: deck.templateName.slice(0, 140),
        brandPresetId: deck.brandPresetId.slice(0, 64),
        topic: deck.topic.slice(0, 240),
        modelUsed: deck.modelUsed.slice(0, 120),
        updatedByUid: user.uid,
      })
    );
    return { persisted: true };
  } catch {
    return {
      persisted: false,
      reason: 'Updated in local session (Firestore write skipped).',
    };
  }
}

export async function loadArchiveManifestFromFirestore(): Promise<ArchiveManifestEntry[] | null> {
  if (!isCurrentUserVerifiedOwner()) return null;
  try {
    const snap = await getDocs(collection(db, 'archive_manifest'));
    if (snap.empty) return null;
    const items: ArchiveManifestEntry[] = [];
    for (const d of snap.docs) {
      const data = d.data();
      const payload = data.payload as Partial<ArchiveManifestEntry> | undefined;
      if (payload && typeof payload.fileName === 'string') {
        items.push({
          id: String(data.id ?? d.id),
          driveFileId: String(payload.driveFileId ?? ''),
          fileName: payload.fileName,
          dateRange: String(payload.dateRange ?? ''),
          monthBucket: String(payload.monthBucket ?? ''),
          collectionsSwept: Array.isArray(payload.collectionsSwept) ? payload.collectionsSwept : [],
          recordCount: Number(payload.recordCount) || 0,
          rawByteSize: Number(payload.rawByteSize) || 0,
          byteSize: Number(payload.byteSize) || 0,
          checksum: String(payload.checksum ?? ''),
          storageMode: payload.storageMode === 'GOOGLE_DRIVE' ? 'GOOGLE_DRIVE' : 'LOCAL_BUNDLE',
          driveWebViewLink: typeof payload.driveWebViewLink === 'string' ? payload.driveWebViewLink : undefined,
          createdAtIso: String(payload.createdAtIso ?? data.updatedAtIso ?? ''),
        });
      }
    }
    items.sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''));
    return items;
  } catch {
    return null;
  }
}

export async function saveArchiveManifestToFirestore(
  entry: ArchiveManifestEntry
): Promise<{ persisted: boolean; reason?: string }> {
  const user = auth.currentUser;
  if (!user || !isCurrentUserVerifiedOwner()) {
    return { persisted: false, reason: 'Owner sign-in required for Firestore manifest sync.' };
  }
  try {
    const docId = toFirestoreDocId(entry.id);
    await setDoc(
      doc(db, 'archive_manifest', docId),
      stripUndefinedDeep({
        id: entry.id.slice(0, 96),
        title: entry.fileName.slice(0, 180),
        status: entry.storageMode,
        payload: entry,
        updatedAtIso: (entry.createdAtIso || new Date().toISOString()).slice(0, 64),
        updatedByUid: user.uid,
      })
    );
    return { persisted: true };
  } catch {
    return { persisted: false, reason: 'Firestore manifest write skipped.' };
  }
}

export async function loadRestoredArchivesFromFirestore(): Promise<RestoredArchiveEntry[] | null> {
  if (!isCurrentUserVerifiedOwner()) return null;
  try {
    const snap = await getDocs(collection(db, 'restored_archives'));
    if (snap.empty) return null;
    const nowMs = Date.now();
    const active: RestoredArchiveEntry[] = [];
    for (const d of snap.docs) {
      const data = d.data();
      const payload = data.payload as Partial<RestoredArchiveEntry> | undefined;
      if (payload && typeof payload.fileName === 'string') {
        const expiresMs = Date.parse(String(payload.expiresAtIso ?? ''));
        if (!Number.isNaN(expiresMs) && expiresMs <= nowMs) {
          void deleteDoc(d.ref).catch(() => {});
          continue;
        }
        active.push({
          id: String(data.id ?? d.id),
          manifestId: String(payload.manifestId ?? ''),
          fileName: payload.fileName,
          dateRange: String(payload.dateRange ?? ''),
          recordCount: Number(payload.recordCount) || 0,
          collectionsRestored: Array.isArray(payload.collectionsRestored)
            ? payload.collectionsRestored
            : [],
          restoredAtIso: String(payload.restoredAtIso ?? data.updatedAtIso ?? ''),
          expiresAtIso: String(payload.expiresAtIso ?? ''),
          checksumVerified: Boolean(payload.checksumVerified),
          sampleRecords: Array.isArray(payload.sampleRecords) ? payload.sampleRecords.slice(0, 25) : [],
        });
      }
    }
    return active;
  } catch {
    return null;
  }
}

export async function saveRestoredArchiveToFirestore(
  entry: RestoredArchiveEntry
): Promise<{ persisted: boolean; reason?: string }> {
  const user = auth.currentUser;
  if (!user || !isCurrentUserVerifiedOwner()) {
    return { persisted: false, reason: 'Owner sign-in required for Firestore restore staging.' };
  }
  try {
    const docId = toFirestoreDocId(entry.id);
    await setDoc(
      doc(db, 'restored_archives', docId),
      stripUndefinedDeep({
        id: entry.id.slice(0, 96),
        title: entry.fileName.slice(0, 180),
        status: 'ACTIVE_7D_TTL',
        payload: {
          ...entry,
          sampleRecords: entry.sampleRecords.slice(0, 25),
        },
        updatedAtIso: (entry.restoredAtIso || new Date().toISOString()).slice(0, 64),
        updatedByUid: user.uid,
      })
    );
    return { persisted: true };
  } catch {
    return { persisted: false, reason: 'Firestore restore write skipped.' };
  }
}

export async function deleteRestoredArchiveFromFirestore(archiveId: string): Promise<void> {
  if (!isCurrentUserVerifiedOwner()) return;
  try {
    await deleteDoc(doc(db, 'restored_archives', toFirestoreDocId(archiveId)));
  } catch {
    // non-fatal
  }
}

export async function loadSotpModelFromFirestore(
  ticker: string
): Promise<SotpModelRecord | null> {
  if (!ticker) return null;
  try {
    const docId = toFirestoreDocId(ticker.toUpperCase());
    const snap = await getDoc(doc(db, 'sotp_models', docId));
    if (!snap.exists()) return null;
    const data = snap.data() as Partial<SotpModelRecord>;
    if (!data || !Array.isArray(data.segments) || data.segments.length === 0) return null;
    return {
      ticker: String(data.ticker || ticker.toUpperCase()),
      companyName: typeof data.companyName === 'string' ? data.companyName : undefined,
      archetype: data.archetype === 'HOLDCO' ? 'HOLDCO' : 'MULTI_SEGMENT',
      fiscalPeriod: typeof data.fiscalPeriod === 'string' ? data.fiscalPeriod : null,
      asOfNote: typeof data.asOfNote === 'string' ? data.asOfNote : '',
      holdcoDiscountPct:
        typeof data.holdcoDiscountPct === 'number' && Number.isFinite(data.holdcoDiscountPct)
          ? data.holdcoDiscountPct
          : 20,
      consolidatedNetDebtCr:
        typeof data.consolidatedNetDebtCr === 'number' && Number.isFinite(data.consolidatedNetDebtCr)
          ? data.consolidatedNetDebtCr
          : null,
      minorityInterestCr:
        typeof data.minorityInterestCr === 'number' && Number.isFinite(data.minorityInterestCr)
          ? data.minorityInterestCr
          : null,
      unallocatedCorporateCr:
        typeof data.unallocatedCorporateCr === 'number' && Number.isFinite(data.unallocatedCorporateCr)
          ? data.unallocatedCorporateCr
          : null,
      segments: data.segments.slice(0, 16),
      sources: Array.isArray(data.sources) ? data.sources.slice(0, 12) : [],
      extractionMode:
        data.extractionMode === 'GEMINI_FILINGS' ||
        data.extractionMode === 'PDF_UPLOAD' ||
        data.extractionMode === 'ANALYST_CUSTOM'
          ? data.extractionMode
          : 'STRUCTURAL_ONLY',
      modelUsed: typeof data.modelUsed === 'string' ? data.modelUsed : undefined,
      updatedAtIso:
        typeof data.updatedAtIso === 'string' ? data.updatedAtIso : new Date().toISOString(),
      visibility: data.visibility === 'private' ? 'private' : 'public_desk',
    };
  } catch {
    return null;
  }
}

export async function saveSotpModelToFirestore(
  model: SotpModelRecord
): Promise<{ persisted: boolean; reason?: string }> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    return {
      persisted: false,
      reason: 'Saved in live server session (sign in with a verified account to persist to Firestore).',
    };
  }

  try {
    const docId = toFirestoreDocId(model.ticker.toUpperCase());
    const nowIso = new Date().toISOString();
    const payload = stripUndefinedDeep({
      ticker: model.ticker.toUpperCase().slice(0, 32),
      ...(model.companyName ? { companyName: model.companyName.slice(0, 160) } : {}),
      archetype: model.archetype === 'HOLDCO' ? 'HOLDCO' : 'MULTI_SEGMENT',
      fiscalPeriod: model.fiscalPeriod ? model.fiscalPeriod.slice(0, 64) : null,
      asOfNote: (model.asOfNote || 'Saved SOTP valuation model.').slice(0, 280),
      holdcoDiscountPct: Math.max(0, Math.min(60, Number(model.holdcoDiscountPct) || 0)),
      consolidatedNetDebtCr:
        model.consolidatedNetDebtCr !== null && Number.isFinite(model.consolidatedNetDebtCr)
          ? Math.max(-10_000_000, Math.min(10_000_000, model.consolidatedNetDebtCr))
          : null,
      minorityInterestCr:
        model.minorityInterestCr !== null && Number.isFinite(model.minorityInterestCr)
          ? Math.max(0, Math.min(10_000_000, model.minorityInterestCr))
          : null,
      unallocatedCorporateCr:
        model.unallocatedCorporateCr !== null && Number.isFinite(model.unallocatedCorporateCr)
          ? Math.max(-5_000_000, Math.min(5_000_000, model.unallocatedCorporateCr))
          : null,
      segments: model.segments.slice(0, 16),
      sources: model.sources.slice(0, 12),
      extractionMode: model.extractionMode,
      ...(model.modelUsed ? { modelUsed: model.modelUsed.slice(0, 80) } : {}),
      visibility: model.visibility === 'private' ? 'private' : 'public_desk',
      updatedAtIso: nowIso.slice(0, 64),
      updatedByUid: user.uid,
    });
    await setDoc(doc(db, 'sotp_models', docId), payload);
    return { persisted: true };
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.WRITE, `sotp_models/${model.ticker.toUpperCase()}`);
    } catch {
      // Fall back gracefully without crashing UI
    }
    return {
      persisted: false,
      reason: 'Saved in live server session (Firestore write skipped).',
    };
  }
}

const ISO_DATE_PATTERN = /^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/;

/**
 * Persists a captured daily RRG snapshot to Firestore (`rrg_snapshots/{YYYY-MM-DD}`)
 * when signed in as a verified desk administrator.
 */
export async function saveRrgSnapshotToFirestore(
  snapshot: RrgDailySnapshot
): Promise<{ persisted: boolean; reason?: string }> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    return {
      persisted: false,
      reason: 'Stored in server snapshot ledger (sign in as desk admin to mirror to Firestore).',
    };
  }
  if (!ISO_DATE_PATTERN.test(snapshot.date)) {
    return { persisted: false, reason: 'Invalid snapshot date format.' };
  }

  try {
    const trimmedSectors = snapshot.sectors.slice(0, 60).map((sec) =>
      stripUndefinedDeep({
        ...sec,
        trail: Array.isArray(sec.trail) ? sec.trail.slice(0, 8) : [],
      })
    );

    const payload = {
      date: snapshot.date,
      capturedAtIso: (snapshot.capturedAtIso || new Date().toISOString()).slice(0, 64),
      source:
        snapshot.source === 'SCHEDULED_CLOSE' ||
        snapshot.source === 'MANUAL_CAPTURE' ||
        snapshot.source === 'HISTORICAL_YAHOO_NSE'
          ? snapshot.source
          : 'MANUAL_CAPTURE',
      benchmark: (snapshot.benchmark || 'NIFTY 500').slice(0, 32),
      visibility: 'public_desk',
      sectorCount: trimmedSectors.length,
      sectors: trimmedSectors,
      updatedByUid: user.uid,
    };

    await setDoc(doc(db, 'rrg_snapshots', snapshot.date), payload);
    return { persisted: true };
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.WRITE, `rrg_snapshots/${snapshot.date}`);
    } catch {
      // Non-fatal fallback; server snapshot store already persisted
    }
    return { persisted: false, reason: 'Firestore mirror skipped.' };
  }
}

export async function readRrgSnapshotsFromFirestore(): Promise<RrgDailySnapshot[]> {
  try {
    const q = query(collection(db, 'rrg_snapshots'), where('visibility', '==', 'public_desk'));
    const snap = await getDocs(q);
    const results: RrgDailySnapshot[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data();
      if (
        typeof data.date === 'string' &&
        ISO_DATE_PATTERN.test(data.date) &&
        Array.isArray(data.sectors)
      ) {
        results.push({
          date: data.date,
          capturedAtIso:
            typeof data.capturedAtIso === 'string' ? data.capturedAtIso : new Date().toISOString(),
          source:
            data.source === 'SCHEDULED_CLOSE' ||
            data.source === 'MANUAL_CAPTURE' ||
            data.source === 'HISTORICAL_YAHOO_NSE'
              ? data.source
              : 'SCHEDULED_CLOSE',
          benchmark: typeof data.benchmark === 'string' ? data.benchmark : 'NIFTY 500',
          sectorCount: typeof data.sectorCount === 'number' ? data.sectorCount : data.sectors.length,
          sectors: data.sectors,
        });
      }
    });
    return results.sort((a, b) => a.date.localeCompare(b.date));
  } catch {
    return [];
  }
}

export async function loadUserVgmBaskets(): Promise<VgmBasketRecord[]> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return [];
  const path = 'vgm_baskets';
  try {
    const q = query(collection(db, 'vgm_baskets'), where('ownerId', '==', user.uid));
    const snap = await getDocs(q);
    const results: VgmBasketRecord[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data();
      if (
        typeof data.id === 'string' &&
        typeof data.name === 'string' &&
        Array.isArray(data.constituents) &&
        data.constituents.length > 0
      ) {
        results.push({
          id: data.id,
          name: data.name,
          description: typeof data.description === 'string' ? data.description : '',
          presetId: typeof data.presetId === 'string' ? data.presetId : undefined,
          gradeRule: data.gradeRule ?? 'A',
          weightMode: data.weightMode ?? 'EQUAL',
          costMode: data.costMode ?? 'GROSS',
          rebalanceMode: data.rebalanceMode ?? 'BUY_AND_HOLD',
          sectorCapPct: typeof data.sectorCapPct === 'number' ? data.sectorCapPct : null,
          vgmWeights:
            data.vgmWeights &&
            typeof data.vgmWeights.value === 'number' &&
            typeof data.vgmWeights.growth === 'number' &&
            typeof data.vgmWeights.momentum === 'number'
              ? {
                  value: data.vgmWeights.value,
                  growth: data.vgmWeights.growth,
                  momentum: data.vgmWeights.momentum,
                }
              : { value: 33.34, growth: 33.33, momentum: 33.33 },
          isCustomVgmWeights: Boolean(data.isCustomVgmWeights),
          benchmark: 'NIFTY 50',
          createdAtIso:
            typeof data.createdAtIso === 'string' ? data.createdAtIso : new Date().toISOString(),
          updatedAtIso:
            typeof data.updatedAtIso === 'string' ? data.updatedAtIso : new Date().toISOString(),
          entryNifty50:
            typeof data.entryNifty50 === 'number' && data.entryNifty50 > 0
              ? data.entryNifty50
              : 24500,
          cumulativeRealizedCostPct:
            typeof data.cumulativeRealizedCostPct === 'number'
              ? data.cumulativeRealizedCostPct
              : 0,
          constituents: data.constituents,
          rebalanceLog: Array.isArray(data.rebalanceLog) ? data.rebalanceLog : [],
        });
      }
    });
    return results.sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveUserVgmBasket(basket: VgmBasketRecord): Promise<{
  persisted: boolean;
  reason?: string;
}> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    return {
      persisted: false,
      reason: 'Saved locally (sign in with a verified account to sync baskets across devices).',
    };
  }

  const basketId = toFirestoreDocId(basket.id);
  const path = `vgm_baskets/${basketId}`;

  try {
    const ref = doc(db, 'vgm_baskets', basketId);
    const existingSnap = await getDoc(ref).catch(() => null);
    const nowIso = new Date().toISOString();

    const trimmedConstituents = basket.constituents.slice(0, 30).map((c) => ({
      ticker: c.ticker.trim().toUpperCase().slice(0, 24),
      companyName: (c.companyName || c.ticker).trim().slice(0, 120),
      sector: (c.sector || 'Unclassified').trim().slice(0, 80),
      weightPct: Number.isFinite(c.weightPct) ? Math.max(0, Math.min(100, Number(c.weightPct.toFixed(2)))) : 0,
      entryPrice: Number.isFinite(c.entryPrice) && c.entryPrice > 0 ? Number(c.entryPrice.toFixed(2)) : 1,
      entryVgmGrade: c.entryVgmGrade,
      entryVgmScore: Number.isFinite(c.entryVgmScore) ? Math.round(c.entryVgmScore) : 50,
      entryCompositeVgm: Number.isFinite(c.entryCompositeVgm) ? Number(c.entryCompositeVgm.toFixed(1)) : 50,
    }));

    if (trimmedConstituents.length === 0) {
      return { persisted: false, reason: 'Basket must have at least one constituent.' };
    }

    const trimmedLog = (basket.rebalanceLog ?? []).slice(0, 50).map((ev) => ({
      dateIso: (ev.dateIso || nowIso).slice(0, 64),
      nifty50Level: Number.isFinite(ev.nifty50Level) ? Number(ev.nifty50Level.toFixed(2)) : 0,
      turnoverPct: Number.isFinite(ev.turnoverPct) ? Number(ev.turnoverPct.toFixed(2)) : 0,
      costAppliedBps: Number.isFinite(ev.costAppliedBps) ? Number(ev.costAppliedBps.toFixed(2)) : 0,
      addedTickers: Array.isArray(ev.addedTickers) ? ev.addedTickers.slice(0, 30) : [],
      removedTickers: Array.isArray(ev.removedTickers) ? ev.removedTickers.slice(0, 30) : [],
      note: (ev.note || '').slice(0, 200),
    }));

    const basePayload: Record<string, unknown> = {
      ownerId: user.uid,
      id: basketId,
      name: (basket.name.trim() || 'Untitled VGM Basket').slice(0, 120),
      description: (basket.description || '').trim().slice(0, 320),
      gradeRule: basket.gradeRule,
      weightMode: basket.weightMode,
      costMode: basket.costMode,
      rebalanceMode: basket.rebalanceMode,
      sectorCapPct:
        typeof basket.sectorCapPct === 'number' && Number.isFinite(basket.sectorCapPct)
          ? Math.max(5, Math.min(100, basket.sectorCapPct))
          : null,
      vgmWeights: {
        value: Math.max(0, Math.min(100, Number((basket.vgmWeights?.value ?? 33.34).toFixed(2)))),
        growth: Math.max(0, Math.min(100, Number((basket.vgmWeights?.growth ?? 33.33).toFixed(2)))),
        momentum: Math.max(0, Math.min(100, Number((basket.vgmWeights?.momentum ?? 33.33).toFixed(2)))),
      },
      isCustomVgmWeights: Boolean(basket.isCustomVgmWeights),
      benchmark: 'NIFTY 50',
      createdAtIso:
        existingSnap && existingSnap.exists()
          ? String(existingSnap.data().createdAtIso || basket.createdAtIso || nowIso).slice(0, 64)
          : (basket.createdAtIso || nowIso).slice(0, 64),
      updatedAtIso: nowIso.slice(0, 64),
      entryNifty50:
        Number.isFinite(basket.entryNifty50) && basket.entryNifty50 > 0
          ? Number(basket.entryNifty50.toFixed(2))
          : 24500,
      cumulativeRealizedCostPct: Number.isFinite(basket.cumulativeRealizedCostPct)
        ? Math.max(0, Math.min(100, Number(basket.cumulativeRealizedCostPct.toFixed(4))))
        : 0,
      constituents: trimmedConstituents,
      rebalanceLog: trimmedLog,
      createdAt: existingSnap && existingSnap.exists() ? existingSnap.data().createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (basket.presetId) {
      basePayload.presetId = basket.presetId.slice(0, 64);
    }

    await setDoc(ref, basePayload);
    return { persisted: true };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteUserVgmBasket(basketId: string): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return false;
  const cleanId = toFirestoreDocId(basketId);
  const path = `vgm_baskets/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'vgm_baskets', cleanId));
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadUserChartWorkspace(): Promise<ChartWorkspaceState | null> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return null;
  const path = `chart_workspaces/${user.uid}`;
  try {
    const snap = await getDoc(doc(db, 'chart_workspaces', user.uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      activeWatchlistId:
        typeof data.activeWatchlistId === 'string' && data.activeWatchlistId
          ? data.activeWatchlistId
          : 'nifty50_core',
      watchlists: Array.isArray(data.watchlists) ? data.watchlists : [],
      flags: data.flags && typeof data.flags === 'object' ? data.flags : {},
      tickerNotes: data.tickerNotes && typeof data.tickerNotes === 'object' ? data.tickerNotes : {},
      alerts: Array.isArray(data.alerts) ? data.alerts : [],
      templates: Array.isArray(data.templates) ? data.templates : [],
      drawingsBySymbol:
        data.drawingsBySymbol && typeof data.drawingsBySymbol === 'object'
          ? data.drawingsBySymbol
          : {},
      visibleColumns: Array.isArray(data.visibleColumns)
        ? data.visibleColumns
        : ['last', 'chgPct', 'vgm'],
      updatedAtIso:
        typeof data.updatedAtIso === 'string' ? data.updatedAtIso : new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveUserChartWorkspace(
  workspace: ChartWorkspaceState
): Promise<{ persisted: boolean; reason?: string }> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    return { persisted: false, reason: 'Saved locally (sign in to sync across devices).' };
  }
  const path = `chart_workspaces/${user.uid}`;
  try {
    const ref = doc(db, 'chart_workspaces', user.uid);
    const existingSnap = await getDoc(ref).catch(() => null);
    const nowIso = new Date().toISOString();

    const trimmedWatchlists = (workspace.watchlists ?? []).slice(0, 20).map((w) => ({
      id: (w.id || 'wl').slice(0, 64),
      name: (w.name || 'Watchlist').slice(0, 80),
      items: (w.items ?? []).slice(0, 150).map((it) =>
        it.kind === 'SECTION'
          ? {
              id: (it.id || 'sec').slice(0, 64),
              kind: 'SECTION',
              sectionTitle: (it.sectionTitle || 'Section').slice(0, 80),
              collapsed: Boolean(it.collapsed),
            }
          : {
              id: (it.id || 'sym').slice(0, 64),
              kind: 'SYMBOL',
              symbol: (it.symbol || '').toUpperCase().slice(0, 32),
            }
      ),
      updatedAtIso: (w.updatedAtIso || nowIso).slice(0, 64),
    }));

    const trimmedFlags: Record<string, string> = {};
    for (const [k, v] of Object.entries(workspace.flags ?? {}).slice(0, 300)) {
      if (k && typeof v === 'string') trimmedFlags[k.toUpperCase().slice(0, 32)] = v.slice(0, 16);
    }

    const trimmedNotes: Record<string, string> = {};
    for (const [k, v] of Object.entries(workspace.tickerNotes ?? {}).slice(0, 150)) {
      if (k && typeof v === 'string' && v.trim()) {
        trimmedNotes[k.toUpperCase().slice(0, 32)] = v.slice(0, 1200);
      }
    }

    const trimmedAlerts = (workspace.alerts ?? []).slice(0, 100).map((a) => ({
      id: (a.id || 'al').slice(0, 64),
      symbol: (a.symbol || '').toUpperCase().slice(0, 32),
      condition: a.condition === 'CROSSING_DOWN' ? 'CROSSING_DOWN' : 'CROSSING_UP',
      targetPrice: Number.isFinite(a.targetPrice) ? Number(a.targetPrice.toFixed(2)) : 0,
      note: (a.note || '').slice(0, 160),
      active: Boolean(a.active),
      createdAtIso: (a.createdAtIso || nowIso).slice(0, 64),
    }));

    const trimmedTemplates = (workspace.templates ?? []).slice(0, 20).map((t) => ({
      id: (t.id || 'tpl').slice(0, 64),
      name: (t.name || 'Template').slice(0, 80),
      ...(t.description ? { description: t.description.slice(0, 140) } : {}),
      mainIndicators: (t.mainIndicators ?? []).slice(0, 10),
      subIndicators: (t.subIndicators ?? []).slice(0, 8),
      ...(Array.isArray(t.mainConfigs)
        ? { mainConfigs: stripUndefinedDeep(t.mainConfigs.slice(0, 10)) }
        : {}),
      ...(Array.isArray(t.subConfigs)
        ? { subConfigs: stripUndefinedDeep(t.subConfigs.slice(0, 8)) }
        : {}),
      createdAtIso: (t.createdAtIso || nowIso).slice(0, 64),
    }));

    const trimmedDrawings: Record<string, unknown[]> = {};
    for (const [sym, list] of Object.entries(workspace.drawingsBySymbol ?? {}).slice(0, 100)) {
      if (sym && Array.isArray(list) && list.length > 0) {
        trimmedDrawings[sym.toUpperCase().slice(0, 32)] = list.slice(0, 40).map((d) => ({
          id: (d.id || 'drw').slice(0, 64),
          name: (d.name || 'segment').slice(0, 48),
          paneId: (d.paneId || 'candle_pane').slice(0, 48),
          points: (d.points ?? []).slice(0, 10).map((p) => ({
            ...(typeof p.timestamp === 'number' ? { timestamp: p.timestamp } : {}),
            ...(typeof p.value === 'number' ? { value: Number(p.value.toFixed(2)) } : {}),
          })),
          ...(typeof d.extendData === 'string' ? { extendData: d.extendData.slice(0, 160) } : {}),
          lock: Boolean(d.lock),
          visible: d.visible !== false,
        }));
      }
    }

    const payload = {
      ownerId: user.uid,
      activeWatchlistId: (workspace.activeWatchlistId || 'nifty50_core').slice(0, 64),
      watchlists: trimmedWatchlists,
      flags: trimmedFlags,
      tickerNotes: trimmedNotes,
      alerts: trimmedAlerts,
      templates: trimmedTemplates,
      drawingsBySymbol: trimmedDrawings,
      visibleColumns: (workspace.visibleColumns ?? ['last', 'chgPct', 'vgm']).slice(0, 12),
      updatedAtIso: nowIso.slice(0, 64),
      createdAt: existingSnap && existingSnap.exists() ? existingSnap.data().createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await setDoc(ref, payload);
    return { persisted: true };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadWatchlistSnapshotsFromFirestore(): Promise<WatchlistDailySnapshot[]> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return [];
  const path = 'watchlist_activity_snapshots';
  try {
    const q = query(collection(db, path), where('ownerId', '==', user.uid));
    const snap = await getDocs(q);
    const results: WatchlistDailySnapshot[] = [];
    for (const docSnap of snap.docs) {
      const d = docSnap.data();
      if (typeof d.date === 'string' && d.lists && typeof d.lists === 'object') {
        results.push({
          date: d.date,
          capturedAtIso: typeof d.capturedAtIso === 'string' ? d.capturedAtIso : new Date().toISOString(),
          source: d.source === 'PRICE_TECH_BACKFILL' ? 'PRICE_TECH_BACKFILL' : 'LIVE_VGM',
          lists: d.lists as WatchlistDailySnapshot['lists'],
        });
      }
    }
    return results.sort((a, b) => a.date.localeCompare(b.date)).slice(-35);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveWatchlistSnapshotToFirestore(
  snapshot: WatchlistDailySnapshot
): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return false;
  const docId = `${user.uid}__${snapshot.date}`;
  const path = `watchlist_activity_snapshots/${docId}`;
  try {
    const ref = doc(db, 'watchlist_activity_snapshots', docId);
    const existingSnap = await getDoc(ref).catch(() => null);

    // Trim strictly within blueprint bounds (<= 80 lists)
    const trimmedLists: Record<string, unknown> = {};
    for (const [k, list] of Object.entries(snapshot.lists ?? {}).slice(0, 80)) {
      trimmedLists[k.slice(0, 64)] = {
        listId: (list.listId || k).slice(0, 64),
        listName: (list.listName || k).slice(0, 80),
        kind: list.kind,
        fnoOnly: Boolean(list.fnoOnly),
        members: (list.members ?? []).slice(0, 45).map((m) => ({
          ticker: String(m.ticker || '').toUpperCase().slice(0, 24),
          cmp: Number.isFinite(m.cmp) ? Number(m.cmp.toFixed(2)) : 0,
          v: m.v !== null && Number.isFinite(m.v) ? Number(m.v.toFixed(1)) : null,
          g: m.g !== null && Number.isFinite(m.g) ? Number(m.g.toFixed(1)) : null,
          m: m.m !== null && Number.isFinite(m.m) ? Number(m.m.toFixed(1)) : null,
          compVgm: m.compVgm !== null && Number.isFinite(m.compVgm) ? Number(m.compVgm.toFixed(1)) : null,
          delivPct: Number.isFinite(m.delivPct) ? Number(m.delivPct.toFixed(1)) : 0,
          above200: Boolean(m.above200),
        })),
      };
    }

    const payload = {
      ownerId: user.uid,
      date: snapshot.date.slice(0, 16),
      capturedAtIso: (snapshot.capturedAtIso || new Date().toISOString()).slice(0, 64),
      source: snapshot.source === 'PRICE_TECH_BACKFILL' ? 'PRICE_TECH_BACKFILL' : 'LIVE_VGM',
      listCount: Object.keys(trimmedLists).length,
      lists: trimmedLists,
      createdAt:
        existingSnap && existingSnap.exists() ? existingSnap.data().createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// =============================================================================
// STRATEGY FORWARD DEPLOYMENTS & TRADE LEDGER (NIFTY 500 + F&O)
// =============================================================================

export async function fetchUserStrategyDeployments(): Promise<ForwardDeploymentConfig[]> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return [];
  const path = 'strategy_deployments';
  try {
    const q = query(collection(db, path), where('ownerId', '==', user.uid));
    const snap = await getDocs(q);
    const out: ForwardDeploymentConfig[] = [];
    for (const d of snap.docs) {
      const data = d.data();
      if (typeof data.strategyId === 'string' && typeof data.status === 'string') {
        out.push({
          deploymentId: String(data.deploymentId || d.id),
          ownerId: String(data.ownerId || user.uid),
          strategyId: String(data.strategyId),
          strategyName: String(data.strategyName || data.strategyId),
          shortName: String(data.shortName || data.strategyId),
          segment: data.segment === 'FNO' ? 'FNO' : 'EQUITY',
          regime:
            data.regime === 'BEARISH' || data.regime === 'NON_DIRECTIONAL'
              ? data.regime
              : 'BULLISH',
          status:
            data.status === 'PAUSED' || data.status === 'STOPPED' ? data.status : 'ACTIVE',
          universeMode:
            data.universeMode === 'FNO_ELIGIBLE' ||
            data.universeMode === 'ACTIVE_WATCHLIST' ||
            data.universeMode === 'CUSTOM'
              ? data.universeMode
              : 'NIFTY_500',
          watchlistId: typeof data.watchlistId === 'string' ? data.watchlistId : undefined,
          watchlistName: typeof data.watchlistName === 'string' ? data.watchlistName : undefined,
          customTickers: Array.isArray(data.customTickers)
            ? data.customTickers.filter((t): t is string => typeof t === 'string')
            : undefined,
          capitalPerTradeInr:
            typeof data.capitalPerTradeInr === 'number' ? data.capitalPerTradeInr : 100000,
          maxConcurrentPositions:
            typeof data.maxConcurrentPositions === 'number' ? data.maxConcurrentPositions : 8,
          maxDailyLossPct:
            typeof data.maxDailyLossPct === 'number' ? data.maxDailyLossPct : 2.5,
          deployedAtIso: String(data.deployedAtIso || new Date().toISOString()),
          lastEvaluatedAtIso: String(data.lastEvaluatedAtIso || new Date().toISOString()),
          createdAtIso: String(data.createdAtIso || new Date().toISOString()),
          updatedAtIso: String(data.updatedAtIso || new Date().toISOString()),
        });
      }
    }
    return out.sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

let deploymentWriteQueue: Promise<unknown> = Promise.resolve();
let tradeLedgerWriteQueue: Promise<unknown> = Promise.resolve();

function isPermissionDeniedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    msg.includes('permission-denied') ||
    msg.includes('Missing or insufficient permissions') ||
    msg.includes('PERMISSION_DENIED')
  );
}

export async function saveStrategyDeployment(
  dep: ForwardDeploymentConfig
): Promise<{ persisted: boolean; reason?: string }> {
  const task = deploymentWriteQueue
    .catch(() => undefined)
    .then(() => saveStrategyDeploymentInternal(dep));
  deploymentWriteQueue = task;
  return task;
}

async function saveStrategyDeploymentInternal(
  dep: ForwardDeploymentConfig
): Promise<{ persisted: boolean; reason?: string }> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    return { persisted: false, reason: 'Sign in with verified Google account to sync deployments.' };
  }
  const nowIso = new Date().toISOString().slice(0, 64);
  const built = buildStrategyDeploymentCreatePayload({
    dep,
    ownerUid: user.uid,
    nowIso,
    createdAtToken: serverTimestamp(),
    updatedAtToken: serverTimestamp(),
  });
  if (!built) {
    return { persisted: false, reason: 'Invalid deployment identifier.' };
  }
  const { cleanId, payload: createPayload } = built;
  const path = `strategy_deployments/${cleanId}`;

  const buildUpdatePatch = (): Record<string, unknown> => {
    const safeTickers = (dep.customTickers ?? [])
      .slice(0, 120)
      .map((t) => String(t).trim().toUpperCase().slice(0, 24))
      .filter(Boolean);
    const patch: Record<string, unknown> = {
      status: dep.status === 'PAUSED' || dep.status === 'STOPPED' ? dep.status : 'ACTIVE',
      universeMode: sanitizeUniverseMode(dep.universeMode),
      capitalPerTradeInr: safeFiniteNum(dep.capitalPerTradeInr, 100000, 1000, 1_000_000_000),
      maxConcurrentPositions: Math.round(safeFiniteNum(dep.maxConcurrentPositions, 8, 1, 100)),
      maxDailyLossPct: safeFiniteNum(dep.maxDailyLossPct, 2.5, 0.1, 50),
      lastEvaluatedAtIso: sanitizeIsoStamp(dep.lastEvaluatedAtIso, nowIso),
      updatedAtIso: nowIso,
      updatedAt: serverTimestamp(),
    };
    if (dep.watchlistId) patch.watchlistId = String(dep.watchlistId).slice(0, 64);
    if (dep.watchlistName) patch.watchlistName = String(dep.watchlistName).slice(0, 80);
    if (safeTickers.length > 0) patch.customTickers = safeTickers;
    return patch;
  };

  try {
    const ref = doc(db, 'strategy_deployments', cleanId);
    let existing;
    try {
      existing = await getDoc(ref);
    } catch (readErr) {
      if (isPermissionDeniedError(readErr)) {
        return { persisted: false, reason: 'Deployment belongs to another account.' };
      }
      throw readErr;
    }

    const isOwnerAdmin =
      (user.email ?? '').trim().toLowerCase() === getConfiguredOwnerEmail();

    if (existing.exists()) {
      const existingData = existing.data();
      if (existingData.ownerId !== user.uid) {
        return { persisted: false, reason: 'Deployment belongs to another account.' };
      }
      if (existingData.status === 'STOPPED' && !isOwnerAdmin) {
        return { persisted: false, reason: 'Stopped deployment is locked.' };
      }
      await updateDoc(ref, buildUpdatePatch());
      return { persisted: true };
    }

    try {
      await setDoc(ref, createPayload);
      return { persisted: true };
    } catch (createErr) {
      // Handle cross-tab race where the deployment doc was created between getDoc and setDoc
      if (isPermissionDeniedError(createErr)) {
        const retrySnap = await getDoc(ref).catch(() => null);
        if (retrySnap && retrySnap.exists() && retrySnap.data().ownerId === user.uid) {
          if (retrySnap.data().status === 'STOPPED' && !isOwnerAdmin) {
            return { persisted: false, reason: 'Stopped deployment is locked.' };
          }
          await updateDoc(ref, buildUpdatePatch());
          return { persisted: true };
        }
      }
      throw createErr;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateStrategyDeployment(
  deploymentId: string,
  patch: Partial<
    Pick<
      ForwardDeploymentConfig,
      | 'status'
      | 'universeMode'
      | 'watchlistId'
      | 'watchlistName'
      | 'customTickers'
      | 'capitalPerTradeInr'
      | 'maxConcurrentPositions'
      | 'maxDailyLossPct'
      | 'lastEvaluatedAtIso'
    >
  >
): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return false;
  const cleanId = toFirestoreDocId(deploymentId).slice(0, 96);
  if (!cleanId) return false;
  const path = `strategy_deployments/${cleanId}`;
  const nowIso = new Date().toISOString().slice(0, 64);

  try {
    const ref = doc(db, 'strategy_deployments', cleanId);
    const snap = await getDoc(ref).catch(() => null);
    if (!snap || !snap.exists()) return false;
    const existingData = snap.data();
    const isOwnerAdmin =
      (user.email ?? '').trim().toLowerCase() === getConfiguredOwnerEmail();
    if (existingData.ownerId !== user.uid) return false;
    if (existingData.status === 'STOPPED' && !isOwnerAdmin) return false;

    const cleanPatch: Record<string, unknown> = {
      updatedAtIso: nowIso,
      updatedAt: serverTimestamp(),
    };
    if (patch.status === 'ACTIVE' || patch.status === 'PAUSED' || patch.status === 'STOPPED') {
      cleanPatch.status = patch.status;
    }
    if (patch.universeMode) cleanPatch.universeMode = sanitizeUniverseMode(patch.universeMode);
    if (patch.watchlistId) cleanPatch.watchlistId = String(patch.watchlistId).slice(0, 64);
    if (patch.watchlistName) cleanPatch.watchlistName = String(patch.watchlistName).slice(0, 80);
    if (Array.isArray(patch.customTickers)) {
      cleanPatch.customTickers = patch.customTickers
        .slice(0, 120)
        .map((t) => String(t).trim().toUpperCase().slice(0, 24))
        .filter(Boolean);
    }
    if (typeof patch.capitalPerTradeInr === 'number' && Number.isFinite(patch.capitalPerTradeInr)) {
      cleanPatch.capitalPerTradeInr = safeFiniteNum(patch.capitalPerTradeInr, 100000, 1000, 1_000_000_000);
    }
    if (typeof patch.maxConcurrentPositions === 'number' && Number.isFinite(patch.maxConcurrentPositions)) {
      cleanPatch.maxConcurrentPositions = Math.round(safeFiniteNum(patch.maxConcurrentPositions, 8, 1, 100));
    }
    if (typeof patch.maxDailyLossPct === 'number' && Number.isFinite(patch.maxDailyLossPct)) {
      cleanPatch.maxDailyLossPct = safeFiniteNum(patch.maxDailyLossPct, 2.5, 0.1, 50);
    }
    if (patch.lastEvaluatedAtIso) {
      cleanPatch.lastEvaluatedAtIso = sanitizeIsoStamp(patch.lastEvaluatedAtIso, nowIso);
    }

    await updateDoc(ref, cleanPatch);
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteStrategyDeployment(deploymentId: string): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return false;
  const cleanId = toFirestoreDocId(deploymentId).slice(0, 96);
  const path = `strategy_deployments/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'strategy_deployments', cleanId));
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchUserStrategyTradeLedger(
  limitMode?: TradeLedgerMode
): Promise<StrategyTradeRecord[]> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return [];
  const path = 'strategy_trade_ledger';
  try {
    const q = limitMode
      ? query(
          collection(db, path),
          where('ownerId', '==', user.uid),
          where('mode', '==', limitMode)
        )
      : query(collection(db, path), where('ownerId', '==', user.uid));
    const snap = await getDocs(q);
    const out: StrategyTradeRecord[] = [];
    for (const d of snap.docs) {
      const data = d.data();
      if (typeof data.strategyId === 'string' && typeof data.symbol === 'string') {
        out.push({
          tradeId: String(data.tradeId || d.id),
          ownerId: String(data.ownerId || user.uid),
          deploymentId: typeof data.deploymentId === 'string' ? data.deploymentId : undefined,
          backtestRunId: typeof data.backtestRunId === 'string' ? data.backtestRunId : undefined,
          mode: data.mode === 'BACKTEST' ? 'BACKTEST' : 'FORWARD',
          strategyId: String(data.strategyId),
          strategyName: String(data.strategyName || data.strategyId),
          segment: data.segment === 'FNO' ? 'FNO' : 'EQUITY',
          regime:
            data.regime === 'BEARISH' || data.regime === 'NON_DIRECTIONAL'
              ? data.regime
              : 'BULLISH',
          instrumentType:
            data.instrumentType === 'FUT' ||
            data.instrumentType === 'OPT' ||
            data.instrumentType === 'PAIR'
              ? data.instrumentType
              : 'CASH',
          symbol: String(data.symbol),
          direction:
            data.direction === 'SHORT' || data.direction === 'NEUTRAL'
              ? data.direction
              : 'LONG',
          lots: Number(data.lots) || 0,
          lotSize: Number(data.lotSize) || 1,
          quantity: Number(data.quantity) || 1,
          allocatedCapitalInr: Number(data.allocatedCapitalInr) || 100000,
          isCreditStrategy: Boolean(data.isCreditStrategy),
          entryTimeIso: String(data.entryTimeIso),
          entryTimestampMs: Number(data.entryTimestampMs) || Date.now(),
          entryPrice: Number(data.entryPrice) || 0,
          stopLossPrice: Number(data.stopLossPrice) || 0,
          targetPrice: Number(data.targetPrice) || 0,
          initialRiskInr: Number(data.initialRiskInr) || 0,
          plannedRiskReward: Number(data.plannedRiskReward) || 0,
          exitTimeIso: typeof data.exitTimeIso === 'string' ? data.exitTimeIso : undefined,
          exitTimestampMs: typeof data.exitTimestampMs === 'number' ? data.exitTimestampMs : undefined,
          exitPrice: typeof data.exitPrice === 'number' ? data.exitPrice : undefined,
          exitReason: (data.exitReason || 'OPEN') as StrategyTradeRecord['exitReason'],
          exitDetail: typeof data.exitDetail === 'string' ? data.exitDetail : undefined,
          status: data.status === 'CLOSED' ? 'CLOSED' : 'OPEN',
          currentPrice: Number(data.currentPrice) || 0,
          highWaterMarkPnlPct: Number(data.highWaterMarkPnlPct) || 0,
          mfePct: Number(data.mfePct) || 0,
          maePct: Number(data.maePct) || 0,
          holdingBars: Number(data.holdingBars) || 0,
          holdingDays: Number(data.holdingDays) || 0,
          grossPnlInr: Number(data.grossPnlInr) || 0,
          estimatedChargesInr: Number(data.estimatedChargesInr) || 0,
          netPnlInr: Number(data.netPnlInr) || 0,
          netPnlPct: Number(data.netPnlPct) || 0,
          realizedRMultiple: Number(data.realizedRMultiple) || 0,
          resolvedLegs: Array.isArray(data.resolvedLegs) ? data.resolvedLegs : [],
          matchedReasons: Array.isArray(data.matchedReasons) ? data.matchedReasons : [],
          updatedAtIso: typeof data.updatedAtIso === 'string' ? data.updatedAtIso : undefined,
        });
      }
    }
    return out.sort((a, b) => b.entryTimestampMs - a.entryTimestampMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function upsertStrategyTradesBatch(
  trades: StrategyTradeRecord[]
): Promise<{ savedCount: number; skippedReason?: string }> {
  const task = tradeLedgerWriteQueue
    .catch(() => undefined)
    .then(() => upsertStrategyTradesBatchInternal(trades));
  tradeLedgerWriteQueue = task;
  return task;
}

async function upsertStrategyTradesBatchInternal(
  trades: StrategyTradeRecord[]
): Promise<{ savedCount: number; skippedReason?: string }> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    return {
      savedCount: 0,
      skippedReason: 'Sign in with a verified Google account to persist trade hits to Firestore.',
    };
  }
  const deduped = dedupeStrategyTradesByDocId(trades);
  if (deduped.length === 0) return { savedCount: 0 };

  const isOwnerAdmin =
    (user.email ?? '').trim().toLowerCase() === getConfiguredOwnerEmail();
  const nowIso = new Date().toISOString().slice(0, 64);

  type QueuedTradeOp = {
    cleanTradeId: string;
    path: string;
    ref: ReturnType<typeof doc>;
    kind: 'create' | 'update';
    payload: Record<string, unknown>;
    trade: StrategyTradeRecord;
  };

  const commitChunk = async (chunk: QueuedTradeOp[]): Promise<number> => {
    if (chunk.length === 0) return 0;
    try {
      const batch = writeBatch(db);
      for (const op of chunk) {
        if (op.kind === 'update') {
          batch.update(op.ref, op.payload);
        } else {
          batch.set(op.ref, op.payload);
        }
      }
      await batch.commit();
      return chunk.length;
    } catch (batchErr) {
      if (!isPermissionDeniedError(batchErr)) {
        const lastPath = chunk[chunk.length - 1]?.path ?? 'strategy_trade_ledger';
        handleFirestoreError(batchErr, OperationType.WRITE, lastPath);
      }
      // Isolate individual trade writes when a batch hits permission-denied (e.g. concurrent tab create race)
      let committed = 0;
      let firstFailure: { err: unknown; path: string } | null = null;
      for (const op of chunk) {
        try {
          if (op.kind === 'update') {
            await updateDoc(op.ref, op.payload);
            committed += 1;
          } else {
            try {
              await setDoc(op.ref, op.payload);
              committed += 1;
            } catch (createErr) {
              if (isPermissionDeniedError(createErr)) {
                // Re-read once in case another tab/tick created this trade concurrently
                const retrySnap = await getDoc(op.ref).catch(() => null);
                if (retrySnap && retrySnap.exists()) {
                  const ex = retrySnap.data();
                  if (ex.ownerId === user.uid && (ex.status !== 'CLOSED' || isOwnerAdmin)) {
                    const retryPatch = buildStrategyTradeUpdatePatch({
                      trade: op.trade,
                      existingEntryTimestampMs: ex.entryTimestampMs,
                      nowIso,
                      updatedAtToken: serverTimestamp(),
                    });
                    await updateDoc(op.ref, retryPatch);
                    committed += 1;
                    continue;
                  }
                }
              }
              throw createErr;
            }
          }
        } catch (singleErr) {
          if (!firstFailure) {
            firstFailure = { err: singleErr, path: op.path };
          }
        }
      }
      if (firstFailure) {
        handleFirestoreError(firstFailure.err, OperationType.WRITE, firstFailure.path);
      }
      return committed;
    }
  };

  let savedCount = 0;
  let pendingOps: QueuedTradeOp[] = [];
  let activePath = 'strategy_trade_ledger';

  try {
    for (const { cleanTradeId, trade: t } of deduped) {
      const ref = doc(db, 'strategy_trade_ledger', cleanTradeId);
      const path = `strategy_trade_ledger/${cleanTradeId}`;
      activePath = path;

      let existingSnap;
      try {
        existingSnap = await getDoc(ref);
      } catch (readErr) {
        // Never blindly fall through to setDoc on a permission error (which would overwrite an existing doc)
        if (isPermissionDeniedError(readErr)) {
          continue;
        }
        throw readErr;
      }

      if (existingSnap.exists()) {
        const ex = existingSnap.data();
        if (ex.ownerId !== user.uid) {
          continue;
        }
        // Enforce terminal-state lock: never mutate already-CLOSED trades unless desk admin
        if (ex.status === 'CLOSED' && (!isOwnerAdmin || t.status === 'CLOSED')) {
          continue;
        }
        const updatePatch = buildStrategyTradeUpdatePatch({
          trade: t,
          existingEntryTimestampMs: ex.entryTimestampMs,
          nowIso,
          updatedAtToken: serverTimestamp(),
        });
        pendingOps.push({
          cleanTradeId,
          path,
          ref,
          kind: 'update',
          payload: updatePatch,
          trade: t,
        });
      } else {
        const built = buildStrategyTradeCreatePayload({
          trade: t,
          ownerUid: user.uid,
          nowIso,
          createdAtToken: serverTimestamp(),
          updatedAtToken: serverTimestamp(),
        });
        if (!built) continue;
        pendingOps.push({
          cleanTradeId,
          path,
          ref,
          kind: 'create',
          payload: built.payload,
          trade: t,
        });
      }

      if (pendingOps.length >= 200) {
        savedCount += await commitChunk(pendingOps);
        pendingOps = [];
      }
    }

    if (pendingOps.length > 0) {
      savedCount += await commitChunk(pendingOps);
    }

    return { savedCount };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('{"error":')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, activePath);
  }
}

export interface HmSavedScanMeta {
  universe: 'NIFTY50' | 'FNO_ALL' | 'NIFTY_500' | 'ALL_NSE' | 'CUSTOM';
  timeframe: '5m' | '15m' | '1h' | '1d' | '1w' | '1M';
  style: 'INTRADAY' | 'SWING' | 'POSITIONAL' | 'INVESTMENT';
  mode: 'STATE_MACHINE' | 'BALANCED_EARLY' | 'AGGRESSIVE_EARLY' | 'CLASSIC_50';
  gateMode: 'STRICT_50' | 'ALLOW_EARLY_TURN';
}

const HM_SCAN_CHUNK_SIZE = 120;

export function buildHmScanKey(meta: HmSavedScanMeta): string {
  return `${meta.universe}_${meta.timeframe}_${meta.style}_${meta.mode}_${meta.gateMode}`
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 80);
}

function compactHmRowForFirestore(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...row };
  // Trim verbose arrays to keep chunk documents comfortably under Firestore's 1 MiB limit
  if (Array.isArray(out.reasons) && out.reasons.length > 2) {
    out.reasons = out.reasons.slice(0, 2);
  }
  if (Array.isArray(out.tbFactors) && out.tbFactors.length > 2) {
    out.tbFactors = out.tbFactors.slice(0, 2);
  }
  if (out.sevenStar && typeof out.sevenStar === 'object') {
    const ss = { ...(out.sevenStar as Record<string, unknown>) };
    if (Array.isArray(ss.stars)) {
      ss.stars = ss.stars.map((st) => {
        if (!st || typeof st !== 'object') return st;
        const sObj = st as Record<string, unknown>;
        return {
          star: sObj.star,
          label: typeof sObj.label === 'string' ? sObj.label.slice(0, 48) : '',
          passed: Boolean(sObj.passed),
          na: Boolean(sObj.na),
          detail: typeof sObj.detail === 'string' ? sObj.detail.slice(0, 120) : '',
        };
      });
    }
    out.sevenStar = ss;
  }
  // Remove undefined values (Firestore rejects undefined fields)
  for (const k of Object.keys(out)) {
    if (out[k] === undefined) delete out[k];
  }
  return out;
}

/**
 * Persists Hilega-Milega scan rows to Firestore in owner-isolated chunks (<= 120 rows/doc)
 * so scans survive browser reloads, container resets, and broker reconnects without API re-scans.
 */
export async function saveHmSavedScanToFirestore(
  meta: HmSavedScanMeta,
  rows: Array<Record<string, unknown>>
): Promise<{ savedChunks: number; savedRows: number; savedAtIso: string; savedAtMs: number }> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || rows.length === 0) {
    return { savedChunks: 0, savedRows: 0, savedAtIso: '', savedAtMs: 0 };
  }
  const scanKey = buildHmScanKey(meta);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const capped = rows.slice(0, 3600).map(compactHmRowForFirestore);
  const totalParts = Math.min(33, Math.max(1, Math.ceil(capped.length / HM_SCAN_CHUNK_SIZE)));

  try {
    const batch = writeBatch(db);
    for (let partIndex = 0; partIndex < totalParts; partIndex++) {
      const items = capped.slice(
        partIndex * HM_SCAN_CHUNK_SIZE,
        (partIndex + 1) * HM_SCAN_CHUNK_SIZE
      );
      const docId = `${user.uid}__${scanKey}__p${partIndex}`;
      const ref = doc(db, 'hm_saved_scans', docId);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        batch.update(ref, {
          totalParts,
          totalRows: capped.length,
          savedAtIso: nowIso,
          savedAtMs: nowMs,
          items,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(ref, {
          ownerId: user.uid,
          scanKey,
          universe: meta.universe,
          timeframe: meta.timeframe,
          style: meta.style,
          mode: meta.mode,
          gateMode: meta.gateMode,
          partIndex,
          totalParts,
          totalRows: capped.length,
          savedAtIso: nowIso,
          savedAtMs: nowMs,
          items,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
    await batch.commit();
    return {
      savedChunks: totalParts,
      savedRows: capped.length,
      savedAtIso: nowIso,
      savedAtMs: nowMs,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `hm_saved_scans/${user.uid}__${scanKey}`);
  }
}

/**
 * Loads previously saved Hilega-Milega scan rows from Firestore for the signed-in owner.
 */
export async function loadHmSavedScanFromFirestore<T extends Record<string, unknown>>(
  meta: HmSavedScanMeta
): Promise<{ rows: T[]; savedAtIso: string | null; savedAtMs: number | null }> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    return { rows: [], savedAtIso: null, savedAtMs: null };
  }
  const scanKey = buildHmScanKey(meta);
  const path = 'hm_saved_scans';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', user.uid),
      where('scanKey', '==', scanKey)
    );
    const snap = await getDocs(q);
    if (snap.empty) {
      return { rows: [], savedAtIso: null, savedAtMs: null };
    }
    const parts: Array<{
      partIndex: number;
      totalParts: number;
      savedAtIso: string;
      savedAtMs: number;
      items: T[];
    }> = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      if (Array.isArray(d.items)) {
        parts.push({
          partIndex: typeof d.partIndex === 'number' ? d.partIndex : 0,
          totalParts: typeof d.totalParts === 'number' ? d.totalParts : 1,
          savedAtIso: typeof d.savedAtIso === 'string' ? d.savedAtIso : '',
          savedAtMs: typeof d.savedAtMs === 'number' ? d.savedAtMs : 0,
          items: d.items as T[],
        });
      }
    });
    const latestMs = parts.reduce((m, p) => Math.max(m, p.savedAtMs), 0);
    const latestMeta = parts.find((p) => p.savedAtMs === latestMs);
    const maxParts = latestMeta ? latestMeta.totalParts : parts.length;
    const validParts = parts
      .filter((p) => p.partIndex < maxParts)
      .sort((a, b) => a.partIndex - b.partIndex);
    const rows = validParts.flatMap((p) => p.items);
    const latestIso = latestMeta?.savedAtIso || null;
    return {
      rows,
      savedAtIso: latestIso,
      savedAtMs: latestMs > 0 ? latestMs : null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}




